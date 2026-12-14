import { check, integer, text } from './validation.mjs'
import { day, dueDate, returnedTax, salesTax } from './finance.mjs'
import { location, take, removed, restoreStock, checkUnheld, warehouse } from './warehouse.mjs'

const salesEventTypes = ['lead','estimate','reserve','decline','release','ship','unship','invoice','collect','credit','refund','undoCash']
export const salesTypes = [...salesEventTypes,'creditLimit','salesHold','priceRule','rmaCreate','rmaProcess','rmaCancel']

export function initSalesV2(db) {
  db.exec(`
    CREATE TABLE customerCredit (
      entityId INTEGER NOT NULL REFERENCES entities,
      customer TEXT NOT NULL COLLATE NOCASE,
      creditLimit INTEGER NOT NULL CHECK(creditLimit >= 0),
      creditStop INTEGER NOT NULL DEFAULT 0 CHECK(creditStop IN (0,1)),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL,
      PRIMARY KEY(entityId, customer)
    ) STRICT;
    CREATE TABLE salesHolds (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      documentId INTEGER NOT NULL REFERENCES events,
      action TEXT NOT NULL CHECK(action IN ('hold','release')),
      code TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE priceLists (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      customer TEXT NOT NULL COLLATE NOCASE,
      itemId INTEGER NOT NULL REFERENCES items,
      minQty INTEGER NOT NULL CHECK(minQty BETWEEN 1 AND 1000000),
      price INTEGER NOT NULL CHECK(price BETWEEN 1 AND 1000000000),
      startDate TEXT NOT NULL DEFAULT '',
      endDate TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, customer, itemId, minQty)
    ) STRICT;
    CREATE TABLE rmas (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      invoiceId INTEGER NOT NULL REFERENCES events,
      customer TEXT NOT NULL,
      reasonCode TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','completed','cancelled')),
      creditEventId INTEGER REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      completedAt TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE rmaLines (
      id INTEGER PRIMARY KEY,
      rmaId INTEGER NOT NULL REFERENCES rmas,
      invoiceLineId INTEGER NOT NULL REFERENCES events,
      itemId INTEGER NOT NULL REFERENCES items,
      qty INTEGER NOT NULL CHECK(qty >= 1),
      disposition TEXT NOT NULL CHECK(disposition IN ('restock','scrap')),
      scrapEventId INTEGER REFERENCES events,
      UNIQUE(rmaId, invoiceLineId)
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=17;
  `)
}

export function salesState(db) {
  return {
    customerCredit: db.prepare('SELECT * FROM customerCredit ORDER BY entityId, customer').all(),
    salesHolds: db.prepare('SELECT * FROM salesHolds ORDER BY id').all(),
    priceLists: db.prepare('SELECT * FROM priceLists ORDER BY entityId, customer, itemId, minQty').all(),
    rmas: db.prepare('SELECT * FROM rmas ORDER BY id').all(),
    rmaLines: db.prepare('SELECT * FROM rmaLines ORDER BY id').all()
  }
}

export function isSalesOrderOnHold(db, documentId) {
  return db.prepare('SELECT action FROM salesHolds WHERE documentId=? ORDER BY id DESC LIMIT 1')
    .get(documentId)?.action === 'hold'
}

export function customerExposure(db, entityId, customer) {
  const ar = Math.max(0, db.prepare(`SELECT coalesce(sum(balance),0) AS v FROM salesFlow
    WHERE entityId=? AND party=? COLLATE NOCASE AND type='invoice'`).get(entityId, customer).v)
  const directAr = Math.max(0, db.prepare(`SELECT coalesce(sum(amount-paid),0) AS v FROM arInvoices
    WHERE entityId=? AND customer=? COLLATE NOCASE AND status='open'`).get(entityId, customer).v)
  const shipped = db.prepare(`SELECT coalesce(sum(amount),0) AS v FROM salesFlow
    WHERE entityId=? AND party=? COLLATE NOCASE AND type='ship' AND remaining>0`).get(entityId, customer).v
  const reserved = db.prepare(`SELECT coalesce(sum(remaining*price),0) AS v FROM salesFlow
    WHERE entityId=? AND party=? COLLATE NOCASE AND type='reserve' AND remaining>0`).get(entityId, customer).v
  return ar + directAr + shipped + reserved
}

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
      WHERE e.type IN (${salesEventTypes.map(()=>'?').join(',')}) AND d.eventId IS NULL LIMIT 1`).get(...salesEventTypes)
    if (broken || allocation || omitted) throw new Error('Incomplete sales document, stock allocation or receivables record.')
  }
  const mismatch = db.prepare(`SELECT b.id FROM entities b WHERE
    coalesce((SELECT sum(balance) FROM salesFlow WHERE entityId=b.id),0)
      ${version >= 22 && db.prepare("SELECT 1 FROM sqlite_schema WHERE name='arInvoices'").get() ? "+ coalesce((SELECT sum(amount-paid) FROM arInvoices WHERE entityId=b.id AND status<>'voided'),0)" : ''} <>
    coalesce((SELECT sum(l.debit-l.credit) FROM lines l JOIN events e ON e.id=l.eventId
      WHERE e.entityId=b.id AND l.account='Accounts receivable'),0) LIMIT 1`).get()
  if (mismatch) throw new Error('Customer balances do not match the receivables journal.')
  for (const r of db.prepare('SELECT DISTINCT itemId FROM reservations').all()) checkReservations(db,r.itemId)
  if (version>=17) {
    const holdSeq=new Map()
    for (const h of db.prepare(`SELECT h.*,e.type AS docType,e.entityId AS docEntity,d.documentId AS docRoot
      FROM salesHolds h LEFT JOIN events e ON e.id=h.documentId LEFT JOIN salesDetails d ON d.eventId=h.documentId
      ORDER BY h.documentId,h.id`).iterate()) {
      if (h.docType!=='reserve' || h.docEntity!==h.entityId || h.docRoot!==h.documentId) {
        throw new Error('Sales hold does not reference a matching sales order in this company.')
      }
      const prev=holdSeq.get(h.documentId) ?? 'release'
      if (h.action===prev) throw new Error('Sales hold log has an invalid hold or release sequence.')
      holdSeq.set(h.documentId,h.action)
    }
    for (const p of db.prepare(`SELECT p.*,i.entityId AS itemEntity FROM priceLists p
      LEFT JOIN items i ON i.id=p.itemId`).iterate()) {
      if (p.itemEntity!==p.entityId) throw new Error('Price rule item does not belong to its company.')
      if (p.startDate) day(p.startDate)
      if (p.endDate) day(p.endDate)
      if (p.startDate && p.endDate && p.startDate>p.endDate) throw new Error('Price rule date window is invalid.')
    }
    for (const rma of db.prepare(`SELECT r.*,e.type AS invType,e.entityId AS invEntity,d.documentId AS invRoot
      FROM rmas r LEFT JOIN events e ON e.id=r.invoiceId LEFT JOIN salesDetails d ON d.eventId=r.invoiceId`).all()) {
      if (rma.invType!=='invoice' || rma.invEntity!==rma.entityId || rma.invRoot!==rma.invoiceId) {
        throw new Error('RMA does not reference a valid invoice in this company.')
      }
      const rLines=db.prepare(`SELECT l.*,e.type AS lineType,e.itemId AS lineItem,d.documentId AS lineDoc
        FROM rmaLines l LEFT JOIN events e ON e.id=l.invoiceLineId LEFT JOIN salesDetails d ON d.eventId=l.invoiceLineId
        WHERE l.rmaId=?`).all(rma.id)
      if (!rLines.length) throw new Error('RMA has no return lines.')
      for (const l of rLines) {
        if (l.lineType!=='invoice' || l.lineDoc!==rma.invoiceId || l.lineItem!==l.itemId) {
          throw new Error('RMA line does not match an item on the referenced invoice.')
        }
        if (rma.status!=='completed' && l.scrapEventId!=null) {
          throw new Error('Uncompleted RMA cannot reference a scrap adjustment.')
        }
        if (rma.status==='completed' && l.disposition==='scrap') {
          const se=l.scrapEventId!=null && db.prepare('SELECT * FROM events WHERE id=?').get(l.scrapEventId)
          if (!se || se.entityId!==rma.entityId || se.type!=='scrap' || se.itemId!==l.itemId) {
            throw new Error('Completed RMA scrap line is missing a valid scrap adjustment.')
          }
        }
      }
      if (rma.status==='completed') {
        const ce=rma.creditEventId!=null && db.prepare(`SELECT e.type,e.entityId,d.documentId
          FROM events e JOIN salesDetails d ON d.eventId=e.id WHERE e.id=?`).get(rma.creditEventId)
        if (!ce || ce.type!=='credit' || ce.entityId!==rma.entityId || ce.documentId!==rma.creditEventId) {
          throw new Error('Completed RMA is missing a valid credit memo.')
        }
      } else if (rma.creditEventId!=null) {
        throw new Error('Open or cancelled RMA cannot reference a credit memo.')
      }
    }
  }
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
    const history=db.prepare(`SELECT coalesce(sum(CASE WHEN type IN ('credit','arCredit','arWriteOff') THEN amount ELSE 0 END),0) AS credited,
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
  if (type==='creditLimit') {
    const customer=text(cmd.customer,'customer')
    const creditLimit=integer(cmd.creditLimit ?? 0,'credit limit in cents',0,100000000000)
    const creditStop=cmd.creditStop?1:0
    const notes=text(cmd.notes ?? '','notes',false)
    db.prepare(`INSERT INTO customerCredit(entityId,customer,creditLimit,creditStop,notes,operator,updated)
      VALUES(?,?,?,?,?,'',?) ON CONFLICT(entityId,customer) DO UPDATE SET
      creditLimit=excluded.creditLimit, creditStop=excluded.creditStop, notes=excluded.notes, operator='', updated=excluded.updated`)
      .run(entityId,customer,creditLimit,creditStop,notes,created)
    return db.prepare('SELECT rowid AS id FROM customerCredit WHERE entityId=? AND customer=? COLLATE NOCASE')
      .get(entityId,customer).id
  }
  if (type==='salesHold') {
    const documentId=integer(cmd.documentId,'sales order')
    const action=cmd.action
    check(action==='hold' || action==='release','Choose hold or release.')
    const code=text(cmd.code ?? '','hold code',false)
    const reason=text(cmd.reason,'reason')
    const docRows=document(db,entityId,documentId)
    check(docRows[0].type==='reserve' && docRows.some(r=>r.remaining>0),'Choose an open sales order.')
    const held=isSalesOrderOnHold(db,documentId)
    if (action==='hold') check(!held,'This sales order is already on hold.')
    else check(held,'This sales order is not on hold.')
    return db.prepare(`INSERT INTO salesHolds(entityId,documentId,action,code,reason,operator,created)
      VALUES(?,?,?,?,?,'',?)`).run(entityId,documentId,action,code,reason,created).lastInsertRowid
  }
  if (type==='priceRule') {
    if (cmd.delete) {
      const id=integer(cmd.id,'price rule')
      check(db.prepare('SELECT id FROM priceLists WHERE id=? AND entityId=?').get(id,entityId),'Unknown price rule for this company.')
      db.prepare('DELETE FROM priceLists WHERE id=? AND entityId=?').run(id,entityId)
      return id
    }
    const customer=text(cmd.customer,'customer or *')
    const itemId=integer(cmd.itemId,'item')
    check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId,entityId),'Unknown item for this company.')
    const minQty=integer(cmd.minQty ?? 1,'minimum quantity',1,1000000)
    const price=integer(cmd.price,'unit price in cents',1,1000000000)
    const startDate=cmd.startDate ? day(cmd.startDate) : ''
    const endDate=cmd.endDate ? day(cmd.endDate) : ''
    check(!startDate || !endDate || startDate<=endDate,'End date must be on or after the start date.')
    const notes=text(cmd.notes ?? '','notes',false)
    db.prepare(`INSERT INTO priceLists(entityId,customer,itemId,minQty,price,startDate,endDate,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(entityId,customer,itemId,minQty) DO UPDATE SET
      price=excluded.price, startDate=excluded.startDate, endDate=excluded.endDate, notes=excluded.notes, operator='', created=excluded.created`)
      .run(entityId,customer,itemId,minQty,price,startDate,endDate,notes,'',created)
    return db.prepare('SELECT id FROM priceLists WHERE entityId=? AND customer=? COLLATE NOCASE AND itemId=? AND minQty=?')
      .get(entityId,customer,itemId,minQty).id
  }
  if (type==='rmaCreate') {
    const invoiceId=integer(cmd.invoiceId,'invoice')
    const invRows=document(db,entityId,invoiceId)
    check(invRows[0].type==='invoice','Choose an invoice.')
    const reasonCode=text(cmd.reasonCode ?? '','return reason code',false)
    const reason=text(cmd.reason,'reason')
    check(Array.isArray(cmd.lines) && cmd.lines.length>0,'Enter at least one return line.')
    const seen=new Set()
    const cleanLines=[]
    for (const l of cmd.lines) {
      check(l && typeof l==='object' && !Array.isArray(l),'Enter valid return lines.')
      const lineId=integer(l.eventId,'invoice line')
      check(!seen.has(lineId),'Enter each invoice line once.')
      seen.add(lineId)
      const inv=invRows.find(r=>r.id===lineId)
      check(inv,'Choose an invoice line from this document.')
      const disposition=l.disposition ?? 'restock'
      check(disposition==='restock' || disposition==='scrap','Choose restock or scrap disposition.')
      const qty=integer(l.qty,'return quantity',1,1000000)
      const openRma=db.prepare(`SELECT coalesce(sum(rl.qty),0) AS q FROM rmaLines rl
        JOIN rmas r ON r.id=rl.rmaId WHERE rl.invoiceLineId=? AND r.status='open'`).get(inv.id).q
      check(qty<=inv.remaining-openRma,'Return quantity exceeds the remaining unreturned units on this invoice line.')
      cleanLines.push({invoiceLineId:inv.id,itemId:inv.itemId,qty,disposition})
    }
    const rmaId=db.prepare(`INSERT INTO rmas(entityId,invoiceId,customer,reasonCode,reason,status,creditEventId,operator,created,completedAt)
      VALUES(?,?,?,?,?,'open',null,'',?,'')`).run(entityId,invoiceId,invRows[0].party,reasonCode,reason,created).lastInsertRowid
    const addLine=db.prepare('INSERT INTO rmaLines(rmaId,invoiceLineId,itemId,qty,disposition,scrapEventId) VALUES(?,?,?,?,?,null)')
    for (const l of cleanLines) addLine.run(rmaId,l.invoiceLineId,l.itemId,l.qty,l.disposition)
    return rmaId
  }
  if (type==='rmaProcess') {
    const rmaId=integer(cmd.rmaId,'RMA')
    const rma=db.prepare('SELECT * FROM rmas WHERE id=? AND entityId=?').get(rmaId,entityId)
    check(rma && rma.status==='open','Choose an open return authorization.')
    const reason=text(cmd.reason,'inspection reason')
    const rLines=db.prepare('SELECT * FROM rmaLines WHERE rmaId=? ORDER BY id').all(rmaId)
    if (cmd.lines!==undefined) {
      check(Array.isArray(cmd.lines) && cmd.lines.length>0,'Enter valid disposition updates.')
      const updateDisp=db.prepare('UPDATE rmaLines SET disposition=? WHERE id=?')
      for (const upd of cmd.lines) {
        const lineId=integer(upd?.lineId,'RMA line')
        const row=rLines.find(r=>r.id===lineId)
        check(row,'Line does not belong to this RMA.')
        check(upd.disposition==='restock' || upd.disposition==='scrap','Choose restock or scrap disposition.')
        updateDisp.run(upd.disposition,lineId)
        row.disposition=upd.disposition
      }
    }
    const label='RMA-'+String(rmaId).padStart(4,'0')+': '+reason
    const creditEventId=sales(db,{entityId,type:'credit',eventId:rma.invoiceId,postingDate:cmd.postingDate,
      reason:label,person:cmd.person,lines:rLines.map(l=>({eventId:l.invoiceLineId,qty:l.qty}))},journal)
    const setScrap=db.prepare('UPDATE rmaLines SET scrapEventId=? WHERE id=?')
    for (const l of rLines) {
      if (l.disposition!=='scrap') continue
      const srcLine=db.prepare(`SELECT e.itemId,e.lot,d.binId,d.serial FROM events e
        JOIN salesDetails d ON d.eventId=e.id WHERE e.id=?`).get(l.invoiceLineId)
      const scrapEventId=warehouse(db,{entityId,type:'scrap',itemId:srcLine.itemId,binId:srcLine.binId,
        lot:srcLine.lot,serial:srcLine.serial,qty:l.qty,code:rma.reasonCode || 'rma',reason:label,
        person:cmd.person,postingDate:cmd.postingDate},journal)
      setScrap.run(scrapEventId,l.id)
    }
    db.prepare("UPDATE rmas SET status='completed',creditEventId=?,completedAt=? WHERE id=?").run(creditEventId,created,rmaId)
    return rmaId
  }
  if (type==='rmaCancel') {
    const rmaId=integer(cmd.rmaId,'RMA')
    const rma=db.prepare('SELECT * FROM rmas WHERE id=? AND entityId=?').get(rmaId,entityId)
    check(rma && rma.status==='open','Only open return authorizations can be cancelled.')
    const reason=text(cmd.reason,'cancellation reason')
    db.prepare("UPDATE rmas SET status='cancelled',reason=?,completedAt=? WHERE id=?").run(reason,created,rmaId)
    return rmaId
  }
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
  if (type==='ship') check(!isSalesOrderOnHold(db,first.documentId),'This sales order is on hold. Release the hold before shipping.')
  if (type==='unship' && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shipmentLines'").get()) {
    for (const r of sources) check(!db.prepare("SELECT 1 FROM shipmentLines l JOIN shipments s ON s.id=l.shipmentId WHERE l.shipEventId=? AND s.status<>'cancelled'").get(r.id),
      'Cancel the transport shipment before unshipping this dispatch.')
  }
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
  if (type==='reserve') {
    const credit=db.prepare('SELECT * FROM customerCredit WHERE entityId=? AND customer=? COLLATE NOCASE').get(entityId,first.party)
    if (credit && (credit.creditStop || (credit.creditLimit>0 && customerExposure(db,entityId,first.party)>credit.creditLimit))) {
      db.prepare(`INSERT INTO salesHolds(entityId,documentId,action,code,reason,operator,created)
        VALUES(?,?,?,?,?,'',?)`).run(entityId,root,'hold','credit',
        credit.creditStop ? 'Automatic hold: customer is on credit stop.' : 'Automatic hold: credit exposure exceeds credit limit.',
        created)
    }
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
