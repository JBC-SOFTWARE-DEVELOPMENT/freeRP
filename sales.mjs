import { check, integer, text } from './validation.mjs'
import { dueDate, returnedTax, salesTax } from './finance.mjs'
import { location, take, removed, restoreStock } from './warehouse.mjs'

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

export function verifySales(db) {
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

export function sales(db,cmd,journal) {
  const { entityId,type } = cmd
  const created = new Date().toISOString()
  const entries = []
  const pair = (debit,credit,amount) => entries.push([debit,amount,0],[credit,0,amount])
  const reason = text(cmd.reason ?? '','reason',['decline','release','credit','unship','undoCash'].includes(type))
  const start = type === 'lead' || (type === 'estimate' && cmd.eventId === undefined)
  const src = start ? null : db.prepare('SELECT * FROM salesFlow WHERE id=? AND entityId=?')
    .get(integer(cmd.eventId,'source entry'),entityId)
  check(start || (src && parents[type]?.includes(src.type)),'Choose a matching sales record in this company.')
  const itemId = src?.itemId ?? integer(cmd.itemId,'item')
  const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(itemId,entityId)
  check(item,'Unknown item for this company.')
  const party = src?.party ?? text(cmd.party,'customer')
  const description = src?.description ?? item.name
  const price = src?.price ?? integer(cmd.price ?? item.price,'unit price in cents',1,1000000000)
  const terms = src?.terms ?? integer(cmd.terms ?? 0,'payment terms',0,3650)
  let qty = src?.qty ?? integer(cmd.qty,'quantity',1,1000000)
  check(!start || !item.serialized || qty===1,'Quote each serialized unit separately.')
  let amount = qty * price, due = '', moves = [], tax=0, taxRate=0
  let lot = src?.lot ?? '', serial = src?.serial ?? '', binId = src?.binId ?? null
  if (src && !['collect','refund'].includes(type)) check(src.remaining>0,'This step is already complete.')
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
      tax = salesTax(amount,taxRate)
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
      const limit = collect ? src.balance : -src.balance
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
      const invoice = db.prepare('SELECT * FROM salesFlow WHERE id=?').get(src.sourceId)
      const net = invoice.amount-db.prepare("SELECT coalesce(sum(amount),0) AS credited FROM events WHERE sourceId=? AND type='credit'").get(invoice.id).credited
      const balance = invoice.balance + (src.type==='collect' ? amount : -amount)
      check(balance<=net && (src.type==='collect' || balance<=0),'Undo later payments or refunds first.')
      if (src.type==='collect') pair('Accounts receivable','Cash',amount)
      else pair('Cash','Accounts receivable',amount)
      break
    }
  }
  const id = journal(db,{ entityId,type,itemId,orderId:null,billId:null,sourceId:src?.id ?? null,
    qty,amount,party,lot,reason,moves,tax,taxRate,person:text(cmd.person ?? '','person',false),
    project:src?.project ?? text(cmd.project ?? '','project',false),
    department:src?.department ?? text(cmd.department ?? '','department',false) },entries,created)
  db.prepare('INSERT INTO salesDetails VALUES(?,?,?,?,?,?,?)').run(id,description,price,terms,due,binId,serial)
  if (type === 'reserve') checkReservations(db,itemId)
  return id
}
