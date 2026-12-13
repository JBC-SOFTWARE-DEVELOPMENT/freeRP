import { check, integer, text } from './validation.mjs'
import { dueDate, returnedTax, salesTax } from './finance.mjs'
import { location, take, removed, restoreStock, checkUnheld } from './warehouse.mjs'

export const salesTypes = ['lead','estimate','reserve','decline','release','ship','unship','invoice','collect','credit','refund','undoCash']

export function initSales(db) {
  db.exec(`CREATE TABLE salesDetails(
      eventId INTEGER PRIMARY KEY REFERENCES events, description TEXT NOT NULL, price INTEGER NOT NULL,
      terms INTEGER NOT NULL, due TEXT NOT NULL, binId INTEGER REFERENCES bins, serial TEXT NOT NULL
    ) STRICT;
    CREATE VIEW salesFlow AS SELECT e.*,d.description,d.price,d.terms,d.due,d.binId,d.serial,
      CASE e.type
        WHEN 'reserve' THEN e.qty - coalesce((SELECT sum(c.qty) FROM events c WHERE c.sourceId=e.id
          AND (c.type='release' OR (c.type='ship' AND NOT EXISTS(SELECT 1 FROM events u WHERE u.sourceId=c.id AND u.type='unship')))),0)
        WHEN 'invoice' THEN e.qty - coalesce((SELECT sum(c.qty) FROM events c WHERE c.sourceId=e.id AND c.type='credit'),0)
        WHEN 'lead' THEN NOT EXISTS(SELECT 1 FROM events c WHERE c.sourceId=e.id)
        WHEN 'estimate' THEN NOT EXISTS(SELECT 1 FROM events c WHERE c.sourceId=e.id)
        WHEN 'ship' THEN NOT EXISTS(SELECT 1 FROM events c WHERE c.sourceId=e.id)
        WHEN 'collect' THEN NOT EXISTS(SELECT 1 FROM events c WHERE c.sourceId=e.id)
        WHEN 'refund' THEN NOT EXISTS(SELECT 1 FROM events c WHERE c.sourceId=e.id)
        ELSE 0 END AS remaining,
      CASE WHEN e.type='invoice' THEN e.amount-coalesce((SELECT sum(CASE WHEN c.type='refund' THEN -c.amount ELSE c.amount END)
        FROM events c WHERE c.sourceId=e.id AND NOT EXISTS(SELECT 1 FROM events u WHERE u.sourceId=c.id AND u.type='undoCash')),0)
        ELSE 0 END AS balance
      FROM events e JOIN salesDetails d ON d.eventId=e.id;
    CREATE VIEW reservations AS SELECT itemId,binId,lot,serial,sum(remaining) AS qty
      FROM salesFlow WHERE type='reserve' GROUP BY itemId,binId,lot,serial HAVING sum(remaining)>0;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=5`)
}

export function verifySales(db,version=10) {
  if (version>=10) {
    const broken=db.prepare(`SELECT documentId FROM salesLines GROUP BY documentId HAVING
      min(id)<>documentId OR min(documentSize)<>count(*) OR max(documentSize)<>count(*) OR
      count(DISTINCT type)>1 OR count(DISTINCT entityId)>1 OR count(DISTINCT party)>1 OR
      count(DISTINCT postingDate)>1 OR count(DISTINCT due)>1 OR count(DISTINCT taxRate)>1 OR
      count(DISTINCT terms)>1 OR count(DISTINCT project)>1 OR count(DISTINCT department)>1 OR
      count(DISTINCT operator)>1 LIMIT 1`).get()
    const allocation=db.prepare(`SELECT q.id FROM salesLines q JOIN salesLines r ON q.id=r.sourceId
      WHERE q.type='estimate' AND r.type='reserve' GROUP BY q.id
      HAVING sum(r.qty)<>q.qty OR count(DISTINCT r.documentId)<>1 LIMIT 1`).get()
    const omitted=db.prepare(`SELECT 1 FROM events e LEFT JOIN salesDetails d ON d.eventId=e.id
      WHERE e.type IN (${salesTypes.map(()=>'?').join(',')}) AND d.eventId IS NULL LIMIT 1`).get(...salesTypes)
    if (broken || allocation || omitted) throw new Error('Incomplete sales document, stock allocation or receivables record.')
  }
  const mismatch = db.prepare(`SELECT b.id FROM entities b WHERE
    coalesce((SELECT sum(balance) FROM salesFlow WHERE entityId=b.id),0) <>
    coalesce((SELECT sum(l.debit-l.credit) FROM lines l JOIN events e ON e.id=l.eventId
      WHERE e.entityId=b.id AND l.account='Accounts receivable'),0) LIMIT 1`).get()
  if (mismatch) throw new Error('Customer balances do not match the receivables journal.')
  for (const r of db.prepare('SELECT DISTINCT itemId FROM reservations').all()) checkReservations(db,r.itemId)
}

export function checkReservations(db, itemId) {
  check(!db.prepare(`SELECT 1 FROM reservations r WHERE itemId=? AND r.qty>(
    SELECT coalesce(sum(m.qty),0) FROM moves m WHERE m.itemId=r.itemId AND m.binId=r.binId AND m.lot=r.lot AND m.serial=r.serial)
    LIMIT 1`).get(itemId),'Stock is unavailable or reserved for another order. Release the reservation first.')
}

const parents = { estimate:['lead'], decline:['lead','estimate'], reserve:['estimate'], ship:['reserve'], release:['reserve'],
  unship:['ship'], invoice:['ship'], collect:['invoice'], credit:['invoice'], refund:['invoice'], undoCash:['collect','refund'] }

function document(db,entityId,id) {
  const rows=db.prepare('SELECT * FROM salesLines WHERE entityId=? AND documentId=? ORDER BY id')
    .all(entityId,integer(id,'source entry'))
  check(rows.length && rows[0].id===id && rows[0].documentSize===rows.length,'Choose a matching sales document in this company.')
  return rows
}

function invoiceTotals(db,rows,date) {
  let balance=0,net=0
  for (const r of rows) {
    check(r.type==='invoice','Choose an invoice.')
    const history=db.prepare(`SELECT coalesce(sum(CASE WHEN type='credit' THEN amount ELSE 0 END),0) AS credited,
      max(postingDate) AS latest FROM events WHERE sourceId=? OR sourceId IN
      (SELECT id FROM events WHERE sourceId=? AND type IN ('collect','refund'))`).get(r.id,r.id)
    check(!history.latest || date>=history.latest,'A later payment or return is already recorded on this invoice.')
    balance+=r.balance
    net+=r.amount-history.credited
  }
  return {balance,net}
}

export function sales(db,cmd,journal) {
  const {entityId,type,lines,shipmentIds}=cmd
  const created=new Date().toISOString()
  const date=cmd.postingDate ?? created.slice(0,10)
  const start=type==='lead' || (type==='estimate' && cmd.eventId===undefined)
  check(shipmentIds===undefined || type==='invoice','Choose shipments when invoicing.')
  if (lines!==undefined) {
    check((['reserve','ship','credit'].includes(type) || (type==='estimate' && start)) &&
      Array.isArray(lines) && lines.length>0 && lines.every(l=>l && typeof l==='object' && !Array.isArray(l)),
      'Enter at least one line for this step.')
  }
  let sources=start?[]:document(db,entityId,cmd.eventId)
  if (shipmentIds!==undefined) {
    check(Array.isArray(shipmentIds) && shipmentIds.includes(cmd.eventId) &&
      new Set(shipmentIds).size===shipmentIds.length,'Select each shipment once, including the current shipment.')
    sources=shipmentIds.flatMap(id=>document(db,entityId,id))
  }
  const first=sources[0]
  for (const r of sources) {
    check(parents[type].includes(r.type),'Choose a matching sales record in this company.')
    check(['party','terms','department','project'].every(k=>r[k]===first[k]),
      'Combine shipments only for the same customer, payment terms, department and project.')
  }
  let totals
  if (['credit','refund','collect'].includes(type)) totals=invoiceTotals(db,sources,date)
  if (type==='undoCash') totals=invoiceTotals(db,document(db,entityId,first.sourceId),date)
  const work=[]
  if (lines) {
    const used=new Map()
    const locations=new Set()
    for (const l of lines) {
      const qty=integer(l.qty,'line quantity',1,1000000)
      if (start) {
        work.push({itemId:l.itemId,qty,price:l.price})
        continue
      }
      const source=sources.find(r=>r.id===l.eventId)
      check(source?.remaining>0,'Choose an open line from this document.')
      const eventId=source.id
      if (type==='reserve') {
        const key=JSON.stringify([eventId,l.binId,text(l.lot ?? '','lot',false),text(l.serial ?? '','serial',false)])
        check(!locations.has(key),'Enter a stock location only once per item line.')
        locations.add(key)
        work.push({eventId,qty,binId:integer(l.binId,'bin'),lot:l.lot,serial:l.serial})
      } else {
        check(!used.has(eventId),'Enter each document line once.')
        work.push({eventId,qty})
      }
      used.set(eventId,(used.get(eventId) ?? 0)+qty)
    }
    if (type==='reserve') check(sources.every(r=>used.get(r.id)===r.qty),'Reserve the exact quantity of every quote line.')
  } else if (['release','unship','invoice','decline'].includes(type)) {
    for (const r of sources) {
      if (type==='invoice') check(r.remaining,'A shipment is already invoiced or reversed.')
      if (r.remaining) work.push({eventId:r.id})
    }
    check(work.length,'This step is already complete.')
  } else {
    check(sources.length<=1 || ['collect','refund'].includes(type),'Enter quantities for individual document lines.')
    work.push({})
  }
  let root,subtotal=0
  for (const line of work) {
    const id=salesLine(db,{...cmd,...line},journal,created,totals,subtotal,root,work.length)
    root ??= id
    if (type==='invoice') subtotal+=db.prepare('SELECT amount-tax AS net FROM events WHERE id=?').get(id).net
  }
  return root
}

function salesLine(db,cmd,journal,created,totals,subtotal,root,size) {
  const { entityId,type } = cmd
  const entries = []
  const pair = (debit,credit,amount) => entries.push([debit,amount,0],[credit,0,amount])
  const reason = text(cmd.reason ?? '','reason',['decline','release','credit','unship','undoCash'].includes(type))
  const start = type === 'lead' || (type === 'estimate' && cmd.eventId === undefined)
  const src = start ? null : db.prepare('SELECT * FROM salesFlow WHERE id=? AND entityId=?')
    .get(integer(cmd.eventId,'source entry'),entityId)
  const itemId = src?.itemId ?? integer(cmd.itemId,'item')
  const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(itemId,entityId)
  check(item,'Unknown item for this company.')
  const party = src?.party ?? text(cmd.party,'customer')
  const description = src?.description ?? item.name
  const price = src?.price ?? integer(cmd.price ?? item.price,'unit price in cents',1,1000000000)
  const terms = src?.terms ?? integer(cmd.terms ?? 0,'payment terms',0,3650)
  let qty = src?.qty ?? integer(cmd.qty,'quantity',1,1000000)
  if (type==='reserve' && cmd.lines) qty=cmd.qty
  let amount = qty * price, due = '', moves = [], tax=0, taxRate=0
  let lot = src?.lot ?? '', serial = src?.serial ?? '', binId = src?.binId ?? null
  if (src && !['collect','refund'].includes(type) && !(type==='reserve' && cmd.lines))
    check(src.remaining>0,'This step is already complete.')
  switch (type) {
    case 'reserve':
      lot = text(cmd.lot ?? '','lot',false)
      const at = location(db,item,cmd,lot,qty)
      binId = at.binId
      serial = at.serial
      break
    case 'release':
      qty = src.remaining
      amount = qty * price
      break
    case 'ship':
      qty = integer(cmd.qty,'quantity to ship',1,src.remaining)
      amount = qty * price
      moves = take(db,{itemId,lot,serial,binId},qty)
      pair('Shipped not invoiced','Inventory',removed(moves))
      break
    case 'unship':
      moves = restoreStock(db,{...src,returned:0},qty)
      pair('Inventory','Shipped not invoiced',-removed(moves))
      break
    case 'invoice': {
      const cost = db.prepare('SELECT -sum(value) AS cost FROM moves WHERE eventId=?').get(src.id).cost
      taxRate = cmd.taxRate ?? 0
      tax = salesTax(subtotal+amount,taxRate)-salesTax(subtotal,taxRate)
      entries.push(['Accounts receivable',amount+tax,0],['Sales',0,amount])
      if (tax) entries.push(['Sales tax payable',0,tax])
      amount += tax
      pair('Cost of goods sold','Shipped not invoiced',cost)
      due = dueDate(cmd.postingDate ?? created.slice(0,10),terms)
      break
    }
    case 'credit':
      qty = integer(cmd.qty,'units returned',1,src.remaining)
      amount = qty * price
      moves = restoreStock(db,{id:src.sourceId,returned:src.qty-src.remaining},qty)
      taxRate = src.taxRate
      tax = returnedTax(src,qty,src.qty-src.remaining)
      entries.push(['Sales',amount,0],['Accounts receivable',0,amount+tax])
      if (tax) entries.push(['Sales tax payable',tax,0])
      amount += tax
      pair('Inventory','Cost of goods sold',-removed(moves))
      break
    case 'collect':
    case 'refund': {
      const collect = type === 'collect'
      const limit = collect ? totals.balance : -totals.balance
      check(limit>0,collect?'No payment is due.':'No refund is due.')
      amount = integer(cmd.amount,'cash amount in cents',1,limit)
      qty = 0
      if (collect) pair('Cash','Accounts receivable',amount)
      else pair('Accounts receivable','Cash',amount)
      break
    }
    case 'undoCash': {
      qty = 0
      amount = src.amount
      const balance = totals.balance + (src.type==='collect' ? amount : -amount)
      check(balance<=totals.net && (src.type==='collect' || balance<=0),'Undo later payments or refunds first.')
      if (src.type==='collect') pair('Accounts receivable','Cash',amount)
      else pair('Cash','Accounts receivable',amount)
      break
    }
  }
  const id = journal(db,{ entityId,type,itemId,orderId:null,billId:null,sourceId:src?.id ?? null,
    qty,amount,party,lot,reason,moves,tax,taxRate,person:text(cmd.person ?? '','person',false),
    project:src?.project ?? text(cmd.project ?? '','project',false),
    department:src?.department ?? text(cmd.department ?? '','department',false) },entries,created)
  db.prepare('INSERT INTO salesDetails VALUES(?,?,?,?,?,?,?,?,?)').run(id,description,price,terms,due,binId,serial,root ?? id,size)
  if (type === 'reserve') { checkReservations(db,itemId); checkUnheld(db,itemId) }
  return id
}
