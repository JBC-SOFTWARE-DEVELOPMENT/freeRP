import { check, integer, text } from './validation.mjs'
import { offerOrder } from './sourcing.mjs'

export function initProcurement(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      itemId INTEGER NOT NULL REFERENCES items, supplier TEXT NOT NULL,
      cost INTEGER NOT NULL, leadDays INTEGER NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS purchaseOrders (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      supplier TEXT NOT NULL, promised TEXT NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS purchaseLines (
      purchaseId INTEGER NOT NULL REFERENCES purchaseOrders,
      orderId INTEGER PRIMARY KEY REFERENCES orders, quoteId INTEGER REFERENCES quotes
    ) STRICT;
  `)
}

export function purchaseState(db) {
  const purchaseOrders = db.prepare('SELECT * FROM purchaseOrders ORDER BY id').all()
  const purchaseLines = db.prepare('SELECT * FROM purchaseLines ORDER BY orderId').all()
  const headers = new Map(purchaseOrders.map(po => [po.id, po]))
  for (const po of purchaseOrders) po.lines = []
  for (const line of purchaseLines) headers.get(line.purchaseId).lines.push(line.orderId)
  return { purchaseOrders, purchaseLines, quotes: db.prepare('SELECT * FROM quotes ORDER BY id').all() }
}

export function purchase(db, cmd, record) {
  const selected=cmd.type==='purchase' && cmd.offerId!=null ? offerOrder(db,cmd) : null
  const { entityId, lines, promised, person, department, project } = selected ? {...cmd,...selected} : cmd
  const created = new Date().toISOString()
  if (cmd.type === 'match') {
    const purchaseId = integer(cmd.purchaseId,'purchase order')
    check(Array.isArray(lines) && lines.length, 'Select received units to bill.')
    const selected = new Set()
    return lines.map(line => {
      const orderId = integer(line?.orderId,'line')
      const original = db.prepare(`SELECT e.project,e.department FROM purchaseLines l JOIN purchaseOrders p ON p.id=l.purchaseId
        JOIN events e ON e.orderId=l.orderId AND e.type='order'
        WHERE p.id=? AND p.entityId=? AND l.orderId=?`).get(purchaseId,entityId,orderId)
      check(original,'Line does not belong to this purchase order.')
      check(!selected.has(orderId),'A line cannot be billed twice in one invoice.')
      selected.add(orderId)
      // Only the first line needs to check the supplier reference. All lines share one atomic invoice.
      return record(db,{type:'bill',entityId,orderId,ref:cmd.ref,cost:line.cost,qty:line.qty,
        ...original,person,postingDate:cmd.postingDate,terms:cmd.terms},undefined,selected.size > 1)
    })
  }
  const item = db.prepare('SELECT supplier FROM items WHERE entityId = ? AND id = ?')
  if (cmd.type === 'quote') {
    const itemId = integer(cmd.itemId, 'item')
    check(item.get(entityId, itemId), 'Unknown item for this company.')
    return db.prepare('INSERT INTO quotes(entityId,itemId,supplier,cost,leadDays,created) VALUES (?,?,?,?,?,?)')
      .run(entityId, itemId, text(cmd.supplier, 'supplier'), integer(cmd.cost, 'cost in cents', 1, 1000000000),
        integer(cmd.leadDays, 'lead days', 0, 3650), created).lastInsertRowid
  }

  check(Array.isArray(lines) && lines.length > 0, 'Add at least one purchase order line.')
  check(typeof promised === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(promised) && promised >= '0001-01-01' &&
    Number.isFinite(Date.parse(promised)) && new Date(promised).toISOString().slice(0, 10) === promised,
  'Enter a valid promised date in YYYY-MM-DD format.')
  const offer = db.prepare('SELECT * FROM quotes WHERE entityId = ? AND itemId = ? AND id = ?')
  const link = db.prepare('INSERT INTO purchaseLines(purchaseId,orderId,quoteId) VALUES (?,?,?)')
  const lineTotal=db.prepare('SELECT qty*cost AS amount FROM orders WHERE id=?')
  const seen = new Set()
  let purchaseId, supplier, total=0
  for (const line of lines) {
    const itemId = integer(line?.itemId, 'item')
    check(!seen.has(itemId), 'Combine duplicate items into one line.')
    seen.add(itemId)
    const product = item.get(entityId, itemId)
    check(product, 'Unknown item for this company.')
    let quote=selected ? {supplier:selected.supplier,cost:line.cost} : null
    if (line.quoteId != null) {
      quote = offer.get(entityId, itemId, integer(line.quoteId, 'quote'))
      check(quote, 'Unknown quote for this item and company.')
    }
    const vendor = quote?.supplier ?? product.supplier
    if (!purchaseId) {
      supplier = vendor
      purchaseId = db.prepare('INSERT INTO purchaseOrders(entityId,supplier,promised,created) VALUES (?,?,?,?)')
        .run(entityId, supplier, promised, created).lastInsertRowid
    }
    check(vendor.toLowerCase() === supplier.toLowerCase(), 'Use one supplier per purchase order.')
    const orderId = record(db, { type: 'order', entityId, itemId, qty: line.qty, quantityUnit:line.quantityUnit,
      person, department, project, postingDate:cmd.postingDate }, quote)
    total+=lineTotal.get(orderId).amount
    check(Number.isSafeInteger(total),'The order total is too large.')
    link.run(purchaseId, orderId, quote?.id ?? null)
  }
  if (selected) db.prepare('INSERT INTO awards VALUES(?,?,?,?)')
    .run(selected.requisitionId,cmd.offerId,purchaseId,text(cmd.reason,'selection reason'))
  return purchaseId
}
