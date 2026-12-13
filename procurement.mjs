import { check, integer, text } from './validation.mjs'
import { offerOrder } from './sourcing.mjs'
import { closedThrough, day } from './finance.mjs'

export const purchasingTypes = ['purchase', 'quote', 'match', 'revisePO', 'confirmPO', 'holdPO', 'blanket', 'releaseBlanket']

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

export function initPurchasingV2(db) {
  db.exec(`
    ALTER TABLE purchaseOrders ADD COLUMN terms INTEGER;
    ALTER TABLE purchaseOrders ADD COLUMN buyer TEXT NOT NULL DEFAULT '';
    ALTER TABLE purchaseOrders ADD COLUMN freight INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE purchaseOrders ADD COLUMN deliveryTerms TEXT NOT NULL DEFAULT '';
    ALTER TABLE purchaseOrders ADD COLUMN shipTo TEXT NOT NULL DEFAULT '';
    ALTER TABLE purchaseOrders ADD COLUMN notes TEXT NOT NULL DEFAULT '';
    ALTER TABLE purchaseOrders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS poRevisions (
      id INTEGER PRIMARY KEY, purchaseId INTEGER NOT NULL REFERENCES purchaseOrders,
      revision INTEGER NOT NULL, promised TEXT NOT NULL, oldPromised TEXT NOT NULL,
      terms INTEGER, oldTerms INTEGER,
      freight INTEGER NOT NULL, oldFreight INTEGER NOT NULL,
      deliveryTerms TEXT NOT NULL DEFAULT '', shipTo TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL, operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
      UNIQUE(purchaseId, revision)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS poLineRevisions (
      id INTEGER PRIMARY KEY, revisionId INTEGER NOT NULL REFERENCES poRevisions,
      orderId INTEGER NOT NULL REFERENCES orders,
      oldQty INTEGER NOT NULL, newQty INTEGER NOT NULL,
      oldCost INTEGER NOT NULL, newCost INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS poConfirmations (
      id INTEGER PRIMARY KEY, purchaseId INTEGER NOT NULL REFERENCES purchaseOrders,
      confirmedDate TEXT NOT NULL, vendorRef TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '', operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS poHolds (
      id INTEGER PRIMARY KEY, purchaseId INTEGER NOT NULL REFERENCES purchaseOrders,
      action TEXT NOT NULL CHECK(action IN ('hold','release')),
      code TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS blankets (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      supplier TEXT NOT NULL, startDate TEXT NOT NULL, endDate TEXT NOT NULL,
      maxAmount INTEGER NOT NULL, terms INTEGER,
      deliveryTerms TEXT NOT NULL DEFAULT '', shipTo TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
      operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS blanketLines (
      id INTEGER PRIMARY KEY, blanketId INTEGER NOT NULL REFERENCES blankets,
      itemId INTEGER NOT NULL REFERENCES items,
      agreedQty INTEGER NOT NULL, releasedQty INTEGER NOT NULL DEFAULT 0,
      cost INTEGER NOT NULL, UNIQUE(blanketId, itemId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS blanketReleases (
      id INTEGER PRIMARY KEY, blanketId INTEGER NOT NULL REFERENCES blankets,
      purchaseId INTEGER NOT NULL UNIQUE REFERENCES purchaseOrders, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS blanketReleaseLines (
      releaseId INTEGER NOT NULL REFERENCES blanketReleases,
      blanketLineId INTEGER NOT NULL REFERENCES blanketLines,
      orderId INTEGER PRIMARY KEY REFERENCES orders,
      qty INTEGER NOT NULL, cost INTEGER NOT NULL
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=14;
  `)
}

export function poTerms(db, orderId) {
  return db.prepare('SELECT p.terms FROM purchaseLines l JOIN purchaseOrders p ON p.id=l.purchaseId WHERE l.orderId=?')
    .get(orderId)?.terms ?? null
}

function isPoOnHold(db, purchaseId) {
  return db.prepare('SELECT action FROM poHolds WHERE purchaseId=? ORDER BY id DESC LIMIT 1').get(purchaseId)?.action === 'hold'
}

export function isOrderOnHold(db, orderId) {
  const link = db.prepare('SELECT purchaseId FROM purchaseLines WHERE orderId=?').get(orderId)
  return link ? isPoOnHold(db, link.purchaseId) : false
}

function contactTermsFor(db, entityId, supplier) {
  return db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='supplier' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
    .get(entityId, supplier)?.terms ?? null
}

function checkPromised(promised) {
  check(typeof promised === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(promised) && promised >= '0001-01-01' &&
    Number.isFinite(Date.parse(promised)) && new Date(promised).toISOString().slice(0, 10) === promised,
  'Enter a valid promised date in YYYY-MM-DD format.')
  return promised
}

function optionalTerms(raw, fallback = null) {
  if (raw === undefined || raw === null || raw === '') return fallback
  return integer(raw, 'payment terms', 0, 3650)
}

function poHeaderValues(cmd, fallbackTerms = null) {
  return {
    terms: optionalTerms(cmd.terms, fallbackTerms),
    buyer: text(cmd.buyer ?? cmd.person ?? '', 'buyer', false),
    freight: integer(cmd.freight ?? 0, 'freight in cents', 0, 1000000000),
    deliveryTerms: text(cmd.deliveryTerms ?? '', 'delivery terms', false),
    shipTo: text(cmd.shipTo ?? '', 'ship-to address', false),
    notes: text(cmd.notes ?? '', 'order notes', false)
  }
}

export function purchaseState(db) {
  const purchaseOrders = db.prepare('SELECT * FROM purchaseOrders ORDER BY id').all()
  const purchaseLines = db.prepare('SELECT * FROM purchaseLines ORDER BY orderId').all()
  const headers = new Map(purchaseOrders.map(po => [po.id, po]))
  for (const po of purchaseOrders) po.lines = []
  for (const line of purchaseLines) headers.get(line.purchaseId).lines.push(line.orderId)
  return {
    purchaseOrders,
    purchaseLines,
    quotes: db.prepare('SELECT * FROM quotes ORDER BY id').all(),
    poRevisions: db.prepare('SELECT * FROM poRevisions ORDER BY id').all(),
    poLineRevisions: db.prepare('SELECT * FROM poLineRevisions ORDER BY id').all(),
    poConfirmations: db.prepare('SELECT * FROM poConfirmations ORDER BY id').all(),
    poHolds: db.prepare('SELECT * FROM poHolds ORDER BY id').all(),
    blankets: db.prepare('SELECT * FROM blankets ORDER BY id').all(),
    blanketLines: db.prepare('SELECT * FROM blanketLines ORDER BY id').all(),
    blanketReleases: db.prepare('SELECT * FROM blanketReleases ORDER BY id').all(),
    blanketReleaseLines: db.prepare('SELECT * FROM blanketReleaseLines ORDER BY releaseId, orderId').all()
  }
}

function matchInvoice(db, cmd, record, entityId) {
  const purchaseId = integer(cmd.purchaseId, 'purchase order')
  const { lines, person } = cmd
  check(Array.isArray(lines) && lines.length, 'Select received units to bill.')
  const selected = new Set()
  return lines.map(line => {
    const orderId = integer(line?.orderId, 'line')
    const original = db.prepare(`SELECT e.project,e.department FROM purchaseLines l JOIN purchaseOrders p ON p.id=l.purchaseId
      JOIN events e ON e.orderId=l.orderId AND e.type='order'
      WHERE p.id=? AND p.entityId=? AND l.orderId=?`).get(purchaseId, entityId, orderId)
    check(original, 'Line does not belong to this purchase order.')
    check(!selected.has(orderId), 'A line cannot be billed twice in one invoice.')
    selected.add(orderId)
    // Only the first line needs to check the supplier reference. All lines share one atomic invoice.
    return record(db, {
      type: 'bill', entityId, orderId, ref: cmd.ref, cost: line.cost, qty: line.qty,
      ...original, person, postingDate: cmd.postingDate, terms: cmd.terms
    }, undefined, selected.size > 1)
  })
}

function revisePurchaseOrder(db, cmd, entityId, created) {
  const purchaseId = integer(cmd.purchaseId, 'purchase order')
  const po = db.prepare('SELECT * FROM purchaseOrders WHERE id=? AND entityId=?').get(purchaseId, entityId)
  check(po, 'Unknown purchase order for this company.')
  check(db.prepare('SELECT 1 FROM purchaseLines l JOIN orderStatus o ON o.id=l.orderId WHERE l.purchaseId=? AND o.open>0 LIMIT 1').get(purchaseId),
    'This purchase order has no open lines to revise.')
  const revDate = day(cmd.postingDate ?? created.slice(0, 10))
  check(revDate <= created.slice(0, 10), 'Choose today or an earlier revision date.')
  check(revDate > closedThrough(db, entityId), 'This period is closed. Use an open posting date.')
  const reason = text(cmd.reason, 'revision reason')

  const promised = cmd.promised !== undefined ? checkPromised(cmd.promised) : po.promised
  const terms = cmd.terms !== undefined ? (cmd.terms === null || cmd.terms === '' ? null : integer(cmd.terms, 'payment terms', 0, 3650)) : po.terms
  const freight = cmd.freight !== undefined ? integer(cmd.freight, 'freight in cents', 0, 1000000000) : po.freight
  const deliveryTerms = cmd.deliveryTerms !== undefined ? text(cmd.deliveryTerms, 'delivery terms', false) : po.deliveryTerms
  const shipTo = cmd.shipTo !== undefined ? text(cmd.shipTo, 'ship-to address', false) : po.shipTo
  const notes = cmd.notes !== undefined ? text(cmd.notes, 'order notes', false) : po.notes

  const headerChanged = promised !== po.promised || terms !== po.terms || freight !== po.freight ||
    deliveryTerms !== po.deliveryTerms || shipTo !== po.shipTo || notes !== po.notes
  const lineEdits = cmd.lines ?? []
  check(Array.isArray(lineEdits), 'Expected purchase order line updates.')

  // Snapshot original Rev 0 baseline before first revision so award & audit history stay verifiable.
  if (po.revision === 0 && !db.prepare('SELECT 1 FROM poRevisions WHERE purchaseId=? AND revision=0').get(purchaseId)) {
    const baseId = db.prepare(`INSERT INTO poRevisions(purchaseId,revision,promised,oldPromised,terms,oldTerms,freight,oldFreight,deliveryTerms,shipTo,notes,reason,operator,created)
      VALUES (?,0,?,?,?,?,?,?,?,?,?,?,?,?)`).run(purchaseId, po.promised, po.promised, po.terms, po.terms, po.freight, po.freight,
      po.deliveryTerms, po.shipTo, po.notes, 'Original order', po.buyer, po.created).lastInsertRowid
    const baselineLine = db.prepare('INSERT INTO poLineRevisions(revisionId,orderId,oldQty,newQty,oldCost,newCost) VALUES (?,?,?,?,?,?)')
    for (const row of db.prepare('SELECT o.id,o.qty,o.cost FROM purchaseLines l JOIN orders o ON o.id=l.orderId WHERE l.purchaseId=? ORDER BY o.id').all(purchaseId)) {
      baselineLine.run(baseId, row.id, row.qty, row.qty, row.cost, row.cost)
    }
  }

  const seen = new Set()
  const resolvedLines = []
  for (const edit of lineEdits) {
    const orderId = integer(edit?.orderId, 'line')
    check(!seen.has(orderId), 'List each purchase order line once.')
    seen.add(orderId)
    const cur = db.prepare('SELECT o.* FROM orderStatus o JOIN purchaseLines l ON l.orderId=o.id WHERE l.purchaseId=? AND o.id=?').get(purchaseId, orderId)
    check(cur, 'Line does not belong to this purchase order.')
    const newQty = edit.qty !== undefined ? integer(edit.qty, 'quantity', 1, 1000000) : cur.qty
    const newCost = edit.cost !== undefined ? integer(edit.cost, 'cost in cents', 1, 1000000000) : cur.cost
    check(newQty >= cur.received + cur.cancelled, 'Quantity cannot be less than already received or cancelled units.')
    if (newCost !== cur.cost) {
      const hasBill = Boolean(db.prepare('SELECT 1 FROM bills WHERE orderId=? AND NOT voided LIMIT 1').get(orderId))
      check(cur.received === 0 && !hasBill, 'Unit cost cannot change after units are received or billed.')
    }
    if (newQty !== cur.qty || newCost !== cur.cost) {
      resolvedLines.push({ orderId, oldQty: cur.qty, newQty, oldCost: cur.cost, newCost })
    }
  }

  check(headerChanged || resolvedLines.length > 0, 'Make at least one change before saving a revision.')
  const nextRevision = po.revision + 1
  const revisionId = db.prepare(`INSERT INTO poRevisions(purchaseId,revision,promised,oldPromised,terms,oldTerms,freight,oldFreight,deliveryTerms,shipTo,notes,reason,operator,created)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(purchaseId, nextRevision, promised, po.promised, terms, po.terms, freight, po.freight,
    deliveryTerms, shipTo, notes, reason, '', created).lastInsertRowid
  db.prepare('UPDATE purchaseOrders SET promised=?,terms=?,freight=?,deliveryTerms=?,shipTo=?,notes=?,revision=? WHERE id=?')
    .run(promised, terms, freight, deliveryTerms, shipTo, notes, nextRevision, purchaseId)

  const insertLineRev = db.prepare('INSERT INTO poLineRevisions(revisionId,orderId,oldQty,newQty,oldCost,newCost) VALUES (?,?,?,?,?,?)')
  const updateOrder = db.prepare('UPDATE orders SET qty=?,cost=? WHERE id=?')
  for (const line of resolvedLines) {
    insertLineRev.run(revisionId, line.orderId, line.oldQty, line.newQty, line.oldCost, line.newCost)
    updateOrder.run(line.newQty, line.newCost, line.orderId)
    const brl = db.prepare(`SELECT l.blanketLineId,r.blanketId FROM blanketReleaseLines l
      JOIN blanketReleases r ON r.id=l.releaseId WHERE l.orderId=?`).get(line.orderId)
    if (brl) {
      db.prepare('UPDATE blanketLines SET releasedQty=releasedQty+? WHERE id=?').run(line.newQty - line.oldQty, brl.blanketLineId)
      db.prepare('UPDATE blanketReleaseLines SET qty=?,cost=? WHERE orderId=?').run(line.newQty, line.newCost, line.orderId)
      const bl = db.prepare('SELECT agreedQty,releasedQty FROM blanketLines WHERE id=?').get(brl.blanketLineId)
      check(bl.releasedQty <= bl.agreedQty, 'Revised quantity exceeds the remaining blanket agreement quantity.')
      const b = db.prepare('SELECT maxAmount FROM blankets WHERE id=?').get(brl.blanketId)
      const total = db.prepare('SELECT coalesce(sum(l.qty*l.cost),0) AS amount FROM blanketReleases r JOIN blanketReleaseLines l ON l.releaseId=r.id WHERE r.blanketId=?')
        .get(brl.blanketId).amount
      check(total <= b.maxAmount, 'Revised amount exceeds the blanket agreement maximum value.')
    }
  }
  return revisionId
}

function confirmPurchaseOrder(db, cmd, entityId, created) {
  const purchaseId = integer(cmd.purchaseId, 'purchase order')
  const po = db.prepare('SELECT id FROM purchaseOrders WHERE id=? AND entityId=?').get(purchaseId, entityId)
  check(po, 'Unknown purchase order for this company.')
  check(db.prepare('SELECT 1 FROM purchaseLines l JOIN orderStatus o ON o.id=l.orderId WHERE l.purchaseId=? AND o.open>0 LIMIT 1').get(purchaseId),
    'Cannot confirm a closed purchase order.')
  const confirmedDate = day(cmd.confirmedDate)
  return db.prepare('INSERT INTO poConfirmations(purchaseId,confirmedDate,vendorRef,notes,operator,created) VALUES (?,?,?,?,?,?)')
    .run(purchaseId, confirmedDate, text(cmd.vendorRef ?? '', 'supplier confirmation reference', false),
      text(cmd.notes ?? '', 'confirmation notes', false), '', created).lastInsertRowid
}

function holdPurchaseOrder(db, cmd, entityId, created) {
  const purchaseId = integer(cmd.purchaseId, 'purchase order')
  const po = db.prepare('SELECT id FROM purchaseOrders WHERE id=? AND entityId=?').get(purchaseId, entityId)
  check(po, 'Unknown purchase order for this company.')
  check(cmd.action === 'hold' || cmd.action === 'release', 'Choose hold or release.')
  const held = isPoOnHold(db, purchaseId)
  if (cmd.action === 'hold') {
    check(db.prepare('SELECT 1 FROM purchaseLines l JOIN orderStatus o ON o.id=l.orderId WHERE l.purchaseId=? AND o.open>0 LIMIT 1').get(purchaseId),
      'Cannot hold a closed purchase order.')
    check(!held, 'This purchase order is already on hold.')
  } else {
    check(held, 'This purchase order is not currently on hold.')
  }
  return db.prepare('INSERT INTO poHolds(purchaseId,action,code,reason,operator,created) VALUES (?,?,?,?,?,?)')
    .run(purchaseId, cmd.action, text(cmd.code ?? '', 'hold code', false),
      text(cmd.reason, cmd.action === 'hold' ? 'hold reason' : 'release reason'), '', created).lastInsertRowid
}

function createBlanket(db, cmd, entityId, created) {
  const supplier = text(cmd.supplier, 'supplier')
  const startDate = day(cmd.startDate)
  const endDate = day(cmd.endDate)
  check(endDate >= startDate, 'End date must be on or after the start date.')
  const maxAmount = integer(cmd.maxAmount, 'maximum agreement value in cents', 1, 100000000000)
  check(Array.isArray(cmd.lines) && cmd.lines.length > 0, 'Add at least one blanket agreement item line.')
  const terms = optionalTerms(cmd.terms, contactTermsFor(db, entityId, supplier))
  const blanketId = db.prepare(`INSERT INTO blankets(entityId,supplier,startDate,endDate,maxAmount,terms,deliveryTerms,shipTo,notes,status,operator,created)
    VALUES (?,?,?,?,?,?,?,?,?,'open','',?)`).run(entityId, supplier, startDate, endDate, maxAmount, terms,
    text(cmd.deliveryTerms ?? '', 'delivery terms', false), text(cmd.shipTo ?? '', 'ship-to address', false),
    text(cmd.notes ?? '', 'agreement notes', false), created).lastInsertRowid

  const itemQuery = db.prepare('SELECT id FROM items WHERE entityId=? AND id=?')
  const insertLine = db.prepare('INSERT INTO blanketLines(blanketId,itemId,agreedQty,releasedQty,cost) VALUES (?,?,?,0,?)')
  const seen = new Set()
  for (const line of cmd.lines) {
    const itemId = integer(line?.itemId, 'item')
    check(!seen.has(itemId), 'Combine duplicate items into one blanket line.')
    seen.add(itemId)
    check(itemQuery.get(entityId, itemId), 'Unknown item for this company.')
    insertLine.run(blanketId, itemId, integer(line?.agreedQty, 'agreed quantity', 1, 1000000),
      integer(line?.cost, 'unit cost in cents', 1, 1000000000))
  }
  return blanketId
}

function releaseBlanketOrder(db, cmd, record, entityId, created) {
  const blanketId = integer(cmd.blanketId, 'blanket agreement')
  const b = db.prepare('SELECT * FROM blankets WHERE id=? AND entityId=?').get(blanketId, entityId)
  check(b, 'Unknown blanket agreement for this company.')
  check(b.status === 'open', 'This blanket agreement is closed.')
  const releaseDay = day(cmd.postingDate ?? created.slice(0, 10))
  check(releaseDay >= b.startDate && releaseDay <= b.endDate, 'This blanket agreement is outside its effective date range.')
  const promised = checkPromised(cmd.promised)
  check(Array.isArray(cmd.lines) && cmd.lines.length > 0, 'Add at least one call-off line.')

  const hdr = poHeaderValues({
    ...cmd,
    deliveryTerms: cmd.deliveryTerms ?? b.deliveryTerms,
    shipTo: cmd.shipTo ?? b.shipTo,
    notes: cmd.notes ?? b.notes
  }, b.terms)

  const releasedSoFar = db.prepare('SELECT coalesce(sum(l.qty*l.cost),0) AS amount FROM blanketReleases r JOIN blanketReleaseLines l ON l.releaseId=r.id WHERE r.blanketId=?')
    .get(blanketId).amount
  const purchaseId = db.prepare(`INSERT INTO purchaseOrders(entityId,supplier,promised,created,terms,buyer,freight,deliveryTerms,shipTo,notes,revision)
    VALUES (?,?,?,?,?,?,?,?,?,?,0)`).run(entityId, b.supplier, promised, created, hdr.terms, hdr.buyer, hdr.freight, hdr.deliveryTerms, hdr.shipTo, hdr.notes).lastInsertRowid
  const releaseId = db.prepare('INSERT INTO blanketReleases(blanketId,purchaseId,created) VALUES (?,?,?)')
    .run(blanketId, purchaseId, created).lastInsertRowid

  const seen = new Set()
  let callOffTotal = 0
  for (const line of cmd.lines) {
    const itemId = integer(line?.itemId, 'item')
    check(!seen.has(itemId), 'Combine duplicate items into one call-off line.')
    seen.add(itemId)
    const bl = db.prepare('SELECT * FROM blanketLines WHERE blanketId=? AND itemId=?').get(blanketId, itemId)
    check(bl, 'Item is not on this blanket purchase agreement.')
    const orderId = record(db, {
      type: 'order', entityId, itemId, qty: line.qty, quantityUnit: line.quantityUnit,
      person: cmd.person, department: cmd.department, project: cmd.project, postingDate: cmd.postingDate
    }, { supplier: b.supplier, cost: bl.cost })
    const { qty } = db.prepare('SELECT qty FROM orders WHERE id=?').get(orderId)
    check(bl.releasedQty + qty <= bl.agreedQty, 'Call-off quantity exceeds the remaining quantity on this blanket line.')
    callOffTotal += qty * bl.cost
    check(Number.isSafeInteger(releasedSoFar + callOffTotal) && releasedSoFar + callOffTotal <= b.maxAmount,
      'Call-off exceeds the blanket agreement maximum value.')
    db.prepare('UPDATE blanketLines SET releasedQty=releasedQty+? WHERE id=?').run(qty, bl.id)
    db.prepare('INSERT INTO purchaseLines(purchaseId,orderId,quoteId) VALUES (?,?,null)').run(purchaseId, orderId)
    db.prepare('INSERT INTO blanketReleaseLines(releaseId,blanketLineId,orderId,qty,cost) VALUES (?,?,?,?,?)')
      .run(releaseId, bl.id, orderId, qty, bl.cost)
  }
  return purchaseId
}

export function purchase(db, cmd, record) {
  const { entityId } = cmd
  const created = new Date().toISOString()
  if (cmd.type === 'match') return matchInvoice(db, cmd, record, entityId)
  if (cmd.type === 'revisePO') return revisePurchaseOrder(db, cmd, entityId, created)
  if (cmd.type === 'confirmPO') return confirmPurchaseOrder(db, cmd, entityId, created)
  if (cmd.type === 'holdPO') return holdPurchaseOrder(db, cmd, entityId, created)
  if (cmd.type === 'blanket') return createBlanket(db, cmd, entityId, created)
  if (cmd.type === 'releaseBlanket') return releaseBlanketOrder(db, cmd, record, entityId, created)

  const item = db.prepare('SELECT supplier FROM items WHERE entityId = ? AND id = ?')
  if (cmd.type === 'quote') {
    const itemId = integer(cmd.itemId, 'item')
    check(item.get(entityId, itemId), 'Unknown item for this company.')
    return db.prepare('INSERT INTO quotes(entityId,itemId,supplier,cost,leadDays,created) VALUES (?,?,?,?,?,?)')
      .run(entityId, itemId, text(cmd.supplier, 'supplier'), integer(cmd.cost, 'cost in cents', 1, 1000000000),
        integer(cmd.leadDays, 'lead days', 0, 3650), created).lastInsertRowid
  }

  const selected = cmd.type === 'purchase' && cmd.offerId != null ? offerOrder(db, cmd) : null
  const { lines, promised, person, department, project } = selected ? { ...cmd, ...selected } : cmd
  check(Array.isArray(lines) && lines.length > 0, 'Add at least one purchase order line.')
  checkPromised(promised)
  const offer = db.prepare('SELECT * FROM quotes WHERE entityId = ? AND itemId = ? AND id = ?')
  const link = db.prepare('INSERT INTO purchaseLines(purchaseId,orderId,quoteId) VALUES (?,?,?)')
  const lineTotal = db.prepare('SELECT qty*cost AS amount FROM orders WHERE id=?')
  const seen = new Set()
  let purchaseId, supplier, total = 0
  for (const line of lines) {
    const itemId = integer(line?.itemId, 'item')
    check(!seen.has(itemId), 'Combine duplicate items into one line.')
    seen.add(itemId)
    const product = item.get(entityId, itemId)
    check(product, 'Unknown item for this company.')
    let quote = selected ? { supplier: selected.supplier, cost: line.cost } : null
    if (line.quoteId != null) {
      quote = offer.get(entityId, itemId, integer(line.quoteId, 'quote'))
      check(quote, 'Unknown quote for this item and company.')
    }
    const vendor = quote?.supplier ?? product.supplier
    if (!purchaseId) {
      supplier = vendor
      const hdr = poHeaderValues(cmd, contactTermsFor(db, entityId, supplier))
      purchaseId = db.prepare(`INSERT INTO purchaseOrders(entityId,supplier,promised,created,terms,buyer,freight,deliveryTerms,shipTo,notes,revision)
        VALUES (?,?,?,?,?,?,?,?,?,?,0)`).run(entityId, supplier, promised, created, hdr.terms, hdr.buyer,
        hdr.freight, hdr.deliveryTerms, hdr.shipTo, hdr.notes).lastInsertRowid
    }
    check(vendor.toLowerCase() === supplier.toLowerCase(), 'Use one supplier per purchase order.')
    const orderId = record(db, {
      type: 'order', entityId, itemId, qty: line.qty, quantityUnit: line.quantityUnit,
      person, department, project, postingDate: cmd.postingDate
    }, quote)
    total += lineTotal.get(orderId).amount
    check(Number.isSafeInteger(total), 'The order total is too large.')
    link.run(purchaseId, orderId, quote?.id ?? null)
  }
  if (selected) db.prepare('INSERT INTO awards VALUES(?,?,?,?)')
    .run(selected.requisitionId, cmd.offerId, purchaseId, text(cmd.reason, 'selection reason'))
  return purchaseId
}

export function verifyProcurement(db, version = 14) {
  if (version < 14) return
  // Check PO revision continuity & latest header alignment
  for (const po of db.prepare('SELECT * FROM purchaseOrders').all()) {
    if (po.revision < 0) throw new Error('Purchase order revision history is inconsistent.')
    const revs = db.prepare('SELECT * FROM poRevisions WHERE purchaseId=? ORDER BY revision').all(po.id)
    if (po.revision === 0 && revs.length > 0) throw new Error('Purchase order revision history is inconsistent.')
    if (po.revision > 0) {
      if (revs.length !== po.revision + 1 || revs[0].revision !== 0 || revs.at(-1).revision !== po.revision) {
        throw new Error('Purchase order revision history is missing baseline or intermediate revisions.')
      }
      const lineCount = db.prepare('SELECT count(*) AS n FROM purchaseLines WHERE purchaseId=?').get(po.id).n
      const baseLineCount = db.prepare('SELECT count(*) AS n FROM poLineRevisions WHERE revisionId=?').get(revs[0].id).n
      if (lineCount !== baseLineCount) throw new Error('Purchase order revision baseline does not match order lines.')
      const last = revs.at(-1)
      if (last.promised !== po.promised || last.terms !== po.terms || last.freight !== po.freight ||
        last.deliveryTerms !== po.deliveryTerms || last.shipTo !== po.shipTo || last.notes !== po.notes) {
        throw new Error('Purchase order header no longer matches its latest revision.')
      }
    }
  }
  // Check confirmation calendar dates
  for (const c of db.prepare('SELECT confirmedDate FROM poConfirmations').iterate()) day(c.confirmedDate)
  // Check alternating hold/release sequence per PO
  const heldByPo = new Map()
  for (const h of db.prepare('SELECT purchaseId,action FROM poHolds ORDER BY purchaseId,id').iterate()) {
    const held = heldByPo.get(h.purchaseId) ?? false
    if ((h.action === 'hold' && held) || (h.action === 'release' && !held)) {
      throw new Error('Purchase order hold sequence is inconsistent.')
    }
    heldByPo.set(h.purchaseId, h.action === 'hold')
  }
  // Check blanket date windows, released quantities, and spend caps
  for (const b of db.prepare('SELECT * FROM blankets').all()) {
    day(b.startDate)
    day(b.endDate)
    if (b.endDate < b.startDate || b.maxAmount <= 0) throw new Error('Blanket agreement header is invalid.')
    const lines = db.prepare('SELECT * FROM blanketLines WHERE blanketId=?').all(b.id)
    if (lines.length === 0) throw new Error('Blanket agreement has no lines.')
    for (const l of lines) {
      if (l.agreedQty <= 0 || l.cost <= 0 || l.releasedQty < 0 || l.releasedQty > l.agreedQty) {
        throw new Error('Blanket line quantities or cost are out of range.')
      }
      const sumReleased = db.prepare('SELECT coalesce(sum(qty),0) AS q FROM blanketReleaseLines WHERE blanketLineId=?').get(l.id).q
      if (sumReleased !== l.releasedQty) throw new Error('Blanket released quantity does not match call-off lines.')
    }
    const totalValue = db.prepare(`SELECT coalesce(sum(l.qty*l.cost),0) AS v FROM blanketReleases r
      JOIN blanketReleaseLines l ON l.releaseId=r.id WHERE r.blanketId=?`).get(b.id).v
    if (totalValue > b.maxAmount) throw new Error('Blanket call-offs exceed the agreement maximum amount.')
  }
  const badRelease = db.prepare(`SELECT r.id FROM blanketReleases r JOIN blankets b ON b.id=r.blanketId
    JOIN purchaseOrders p ON p.id=r.purchaseId WHERE p.entityId<>b.entityId OR p.supplier<>b.supplier LIMIT 1`).get()
  if (badRelease) throw new Error('Blanket release does not match its agreement supplier or company.')
}
