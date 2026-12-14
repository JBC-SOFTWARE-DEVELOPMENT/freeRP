import { check, integer, text } from './validation.mjs'
import { accountKind, day, dueDate } from './finance.mjs'
import { allocateLandedCost } from './web/shipping.js'

export const shippingTypes = [
  'shipmentCreate',
  'shipmentPack',
  'shipmentDispatch',
  'shipmentDeliver',
  'shipmentCancel',
  'landedCost',
  'freightSettle'
]

export const tmSchemaVersion = 22

const validServiceLevels = ['ground', 'express', 'ltl', 'ftl', 'air', 'ocean', 'standard', 'pickup']
const validFreightTerms = ['prepaid', 'collect', 'third_party']
const validPkgTypes = ['pallet', 'carton', 'crate', 'drum', 'bag', 'container']
const validCostTypes = ['freight', 'duty', 'brokerage', 'insurance', 'handling', 'other']
const validBases = ['value', 'qty', 'weight', 'equal']

function share(value, qty, total) {
  return Number((BigInt(value) * BigInt(qty) + BigInt(total) / 2n) / BigInt(total))
}

export function initShipping(db) {
  db.exec(`
    CREATE TABLE shipments (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      shipmentNo TEXT NOT NULL COLLATE NOCASE,
      customer TEXT NOT NULL COLLATE NOCASE,
      carrier TEXT NOT NULL DEFAULT '',
      serviceLevel TEXT NOT NULL DEFAULT 'standard' CHECK(serviceLevel IN ('ground','express','ltl','ftl','air','ocean','standard','pickup')),
      tracking TEXT NOT NULL DEFAULT '',
      proNumber TEXT NOT NULL DEFAULT '',
      trailer TEXT NOT NULL DEFAULT '',
      sealNumber TEXT NOT NULL DEFAULT '',
      incoterms TEXT NOT NULL DEFAULT '',
      freightTerms TEXT NOT NULL DEFAULT 'prepaid' CHECK(freightTerms IN ('prepaid','collect','third_party')),
      shipFrom TEXT NOT NULL DEFAULT '',
      shipTo TEXT NOT NULL DEFAULT '',
      estimatedFreight INTEGER NOT NULL DEFAULT 0 CHECK(estimatedFreight >= 0),
      packageCount INTEGER NOT NULL DEFAULT 0 CHECK(packageCount >= 0),
      totalWeight INTEGER NOT NULL DEFAULT 0 CHECK(totalWeight >= 0),
      totalVolume INTEGER NOT NULL DEFAULT 0 CHECK(totalVolume >= 0),
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','packed','dispatched','delivered','cancelled')),
      plannedShipDate TEXT NOT NULL DEFAULT '',
      packedAt TEXT NOT NULL DEFAULT '',
      dispatchedAt TEXT NOT NULL DEFAULT '',
      deliveredAt TEXT NOT NULL DEFAULT '',
      podSigner TEXT NOT NULL DEFAULT '',
      podNotes TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, shipmentNo)
    ) STRICT;
    CREATE TABLE shipmentLines (
      id INTEGER PRIMARY KEY,
      shipmentId INTEGER NOT NULL REFERENCES shipments,
      shipEventId INTEGER NOT NULL REFERENCES events,
      itemId INTEGER NOT NULL REFERENCES items,
      qty INTEGER NOT NULL CHECK(qty >= 1),
      UNIQUE(shipmentId, shipEventId)
    ) STRICT;
    CREATE TABLE handlingUnits (
      id INTEGER PRIMARY KEY,
      shipmentId INTEGER NOT NULL REFERENCES shipments,
      huCode TEXT NOT NULL COLLATE NOCASE,
      packagingType TEXT NOT NULL DEFAULT 'pallet' CHECK(packagingType IN ('pallet','carton','crate','drum','bag','container')),
      parentHuId INTEGER REFERENCES handlingUnits,
      tareWeight INTEGER NOT NULL DEFAULT 0 CHECK(tareWeight >= 0),
      grossWeight INTEGER NOT NULL DEFAULT 0 CHECK(grossWeight >= 0),
      volume INTEGER NOT NULL DEFAULT 0 CHECK(volume >= 0),
      dimensions TEXT NOT NULL DEFAULT '',
      sealNumber TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(shipmentId, huCode)
    ) STRICT;
    CREATE TABLE handlingUnitItems (
      id INTEGER PRIMARY KEY,
      huId INTEGER NOT NULL REFERENCES handlingUnits,
      shipmentLineId INTEGER NOT NULL REFERENCES shipmentLines,
      qty INTEGER NOT NULL CHECK(qty >= 1),
      UNIQUE(huId, shipmentLineId)
    ) STRICT;
    CREATE TABLE landedCosts (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      voucherNo TEXT NOT NULL COLLATE NOCASE,
      carrier TEXT NOT NULL COLLATE NOCASE,
      ref TEXT NOT NULL COLLATE NOCASE,
      costType TEXT NOT NULL CHECK(costType IN ('freight','duty','brokerage','insurance','handling','other')),
      basis TEXT NOT NULL CHECK(basis IN ('value','qty','weight','equal')),
      totalAmount INTEGER NOT NULL CHECK(totalAmount BETWEEN 1 AND 100000000000),
      capitalizedAmount INTEGER NOT NULL DEFAULT 0 CHECK(capitalizedAmount >= 0),
      varianceAmount INTEGER NOT NULL DEFAULT 0 CHECK(varianceAmount >= 0),
      settled INTEGER NOT NULL DEFAULT 0 CHECK(settled BETWEEN 0 AND totalAmount),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','settled')),
      postingDate TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      project TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, voucherNo),
      UNIQUE(entityId, carrier, ref)
    ) STRICT;
    CREATE TABLE landedCostLines (
      id INTEGER PRIMARY KEY,
      landedCostId INTEGER NOT NULL REFERENCES landedCosts,
      receiptEventId INTEGER NOT NULL REFERENCES events,
      orderId INTEGER NOT NULL REFERENCES orders,
      itemId INTEGER NOT NULL REFERENCES items,
      receiptQty INTEGER NOT NULL CHECK(receiptQty >= 1),
      receiptValue INTEGER NOT NULL CHECK(receiptValue >= 0),
      weightUsed INTEGER NOT NULL DEFAULT 0 CHECK(weightUsed >= 0),
      allocatedAmount INTEGER NOT NULL CHECK(allocatedAmount >= 0),
      capitalizedAmount INTEGER NOT NULL CHECK(capitalizedAmount >= 0 AND capitalizedAmount <= allocatedAmount),
      varianceAmount INTEGER NOT NULL CHECK(varianceAmount = allocatedAmount - capitalizedAmount),
      eventId INTEGER UNIQUE REFERENCES events
    ) STRICT;
    CREATE TABLE freightSettlements (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      landedCostId INTEGER NOT NULL REFERENCES landedCosts,
      mode TEXT NOT NULL CHECK(mode IN ('bank','ap')),
      account TEXT NOT NULL,
      supplier TEXT NOT NULL DEFAULT '',
      ref TEXT NOT NULL DEFAULT '',
      amount INTEGER NOT NULL CHECK(amount >= 1),
      voucherId INTEGER REFERENCES apVouchers,
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      postingDate TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 22;
  `)
}

export function shippingState(db) {
  return {
    shipments: db.prepare('SELECT * FROM shipments ORDER BY id').all(),
    shipmentLines: db.prepare('SELECT * FROM shipmentLines ORDER BY id').all(),
    handlingUnits: db.prepare('SELECT * FROM handlingUnits ORDER BY id').all(),
    handlingUnitItems: db.prepare('SELECT * FROM handlingUnitItems ORDER BY id').all(),
    landedCosts: db.prepare('SELECT * FROM landedCosts ORDER BY id').all(),
    landedCostLines: db.prepare('SELECT * FROM landedCostLines ORDER BY id').all(),
    freightSettlements: db.prepare('SELECT * FROM freightSettlements ORDER BY id').all()
  }
}

export function shipping(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'shipmentCreate') {
    check(Array.isArray(cmd.shipEventIds) && cmd.shipEventIds.length >= 1 &&
      new Set(cmd.shipEventIds).size === cmd.shipEventIds.length, 'Select each sales dispatch line once.')
    const dispRows = cmd.shipEventIds.map(id => {
      const eid = integer(id, 'sales dispatch line')
      const row = db.prepare(`SELECT e.*,
        EXISTS(SELECT 1 FROM events u WHERE u.sourceId=e.id AND u.type='unship') AS unshipped,
        EXISTS(SELECT 1 FROM shipmentLines sl JOIN shipments s ON s.id=sl.shipmentId
          WHERE sl.shipEventId=e.id AND s.status<>'cancelled') AS alreadyManifested
        FROM events e WHERE e.id=? AND e.entityId=? AND e.type='ship'`).get(eid, entityId)
      check(row, 'Choose valid sales dispatch lines in this company.')
      check(!row.unshipped, 'Cannot add a reversed sales dispatch to a shipment.')
      check(!row.alreadyManifested, 'Dispatch line #' + eid + ' is already manifested on another active shipment.')
      return row
    })
    const customer = text(cmd.customer || dispRows[0].party, 'customer')
    check(dispRows.every(r => r.party.toLowerCase() === customer.toLowerCase()),
      'Combine sales dispatches only for the same customer.')
    const carrier = text(cmd.carrier ?? '', 'carrier', false)
    const serviceLevel = cmd.serviceLevel ?? 'standard'
    check(validServiceLevels.includes(serviceLevel), 'Choose a supported service level.')
    const freightTerms = cmd.freightTerms ?? 'prepaid'
    check(validFreightTerms.includes(freightTerms), 'Choose prepaid, collect or third-party freight terms.')
    const plannedShipDate = day(cmd.plannedShipDate || created.slice(0, 10))
    const estimatedFreight = integer(cmd.estimatedFreight ?? 0, 'estimated freight in cents', 0, 1000000000)
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM shipments WHERE entityId=?').get(entityId).n
    const shipmentNo = text(cmd.shipmentNo ?? '', 'shipment number', false) || ('SHP-' + String(nextNum).padStart(4, '0'))
    const shipmentId = db.prepare(`INSERT INTO shipments(
      entityId,shipmentNo,customer,carrier,serviceLevel,tracking,proNumber,trailer,sealNumber,
      incoterms,freightTerms,shipFrom,shipTo,estimatedFreight,packageCount,totalWeight,totalVolume,
      status,plannedShipDate,notes,operator,created)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,'planned',?,?,?,?)`).run(
      entityId, shipmentNo, dispRows[0].party, carrier, serviceLevel,
      text(cmd.tracking ?? '', 'tracking', false), text(cmd.proNumber ?? '', 'PRO number', false),
      text(cmd.trailer ?? '', 'trailer', false), text(cmd.sealNumber ?? '', 'seal number', false),
      text(cmd.incoterms ?? '', 'incoterms', false), freightTerms,
      text(cmd.shipFrom ?? '', 'ship from', false), text(cmd.shipTo ?? '', 'ship to', false),
      estimatedFreight, plannedShipDate, text(cmd.notes ?? '', 'notes', false), '', created
    ).lastInsertRowid
    const addLine = db.prepare('INSERT INTO shipmentLines(shipmentId,shipEventId,itemId,qty) VALUES(?,?,?,?)')
    for (const r of dispRows) addLine.run(shipmentId, r.id, r.itemId, r.qty)
    return shipmentId
  }

  if (type === 'shipmentPack') {
    const shipmentId = integer(cmd.shipmentId, 'shipment')
    const shp = db.prepare('SELECT * FROM shipments WHERE id=? AND entityId=?').get(shipmentId, entityId)
    check(shp && ['planned', 'packed'].includes(shp.status), 'Only planned or packed shipments can update handling units.')
    const sLines = db.prepare('SELECT * FROM shipmentLines WHERE shipmentId=? ORDER BY id').all(shipmentId)
    check(Array.isArray(cmd.packages) && cmd.packages.length >= 1 && cmd.packages.length <= 200, 'Enter 1 to 200 handling units.')

    db.prepare('DELETE FROM handlingUnitItems WHERE huId IN (SELECT id FROM handlingUnits WHERE shipmentId=?)').run(shipmentId)
    db.prepare('DELETE FROM handlingUnits WHERE shipmentId=?').run(shipmentId)

    const lineById = new Map(sLines.map(l => [l.id, l]))
    const packedTotals = new Map(sLines.map(l => [l.id, 0]))
    const codeToHu = new Map()
    const insHu = db.prepare(`INSERT INTO handlingUnits(
      shipmentId,huCode,packagingType,parentHuId,tareWeight,grossWeight,volume,dimensions,sealNumber,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    const insItem = db.prepare('INSERT INTO handlingUnitItems(huId,shipmentLineId,qty) VALUES(?,?,?)')
    let topCount = 0, topWeight = 0, topVolume = 0

    for (let idx = 0; idx < cmd.packages.length; idx++) {
      const p = cmd.packages[idx]
      check(p && typeof p === 'object' && !Array.isArray(p), 'Invalid handling unit.')
      const huCode = text(p.huCode ?? '', 'handling unit code', false) || ('HU-' + String(idx + 1).padStart(4, '0'))
      const pkgType = p.packagingType ?? 'pallet'
      check(validPkgTypes.includes(pkgType), 'Choose a valid packaging type.')
      const parentCode = text(p.parentHuCode ?? '', 'parent handling unit', false)
      let parentHuId = null
      if (parentCode) {
        parentHuId = codeToHu.get(parentCode.toLowerCase()) ?? null
        check(parentHuId !== null, 'Parent handling unit ' + parentCode + ' must appear earlier in the package list.')
      }
      const tareWeight = integer(p.tareWeight ?? 0, 'tare weight', 0, 100000000)
      const grossWeight = integer(p.grossWeight ?? 0, 'gross weight', 0, 100000000)
      check(grossWeight >= tareWeight, 'Gross weight cannot be less than tare weight.')
      const volume = integer(p.volume ?? 0, 'volume', 0, 100000000)
      const items = Array.isArray(p.items) ? p.items : []
      check(items.length > 0 || !parentCode, 'Packed handling unit requires at least one item.')
      const huId = insHu.run(
        shipmentId, huCode, pkgType, parentHuId, tareWeight, grossWeight, volume,
        text(p.dimensions ?? '', 'dimensions', false), text(p.sealNumber ?? '', 'seal number', false),
        text(p.notes ?? '', 'notes', false), '', created
      ).lastInsertRowid
      codeToHu.set(huCode.toLowerCase(), huId)
      if (parentHuId === null) {
        topCount += 1
        topWeight += grossWeight
        topVolume += volume
      }
      const seenLine = new Set()
      for (const itemRow of items) {
        const lid = integer(itemRow?.shipmentLineId, 'shipment line')
        check(!seenLine.has(lid), 'Combine duplicate items in the same handling unit.')
        seenLine.add(lid)
        check(lineById.has(lid), 'Handling unit line does not belong to this shipment.')
        const q = integer(itemRow.qty, 'packed quantity', 1, 1000000)
        packedTotals.set(lid, (packedTotals.get(lid) ?? 0) + q)
        insItem.run(huId, lid, q)
      }
    }
    for (const l of sLines) {
      check(packedTotals.get(l.id) === l.qty, 'Packed quantities across handling units must match every manifested shipment line.')
    }
    db.prepare(`UPDATE shipments SET status='packed',packedAt=?,packageCount=?,totalWeight=?,totalVolume=? WHERE id=?`)
      .run(created, topCount, topWeight, topVolume, shipmentId)
    return shipmentId
  }

  if (type === 'shipmentDispatch') {
    const shipmentId = integer(cmd.shipmentId, 'shipment')
    const shp = db.prepare('SELECT * FROM shipments WHERE id=? AND entityId=?').get(shipmentId, entityId)
    check(shp && ['planned', 'packed'].includes(shp.status), 'Only planned or packed shipments can be dispatched.')
    const carrier = text(cmd.carrier || shp.carrier, 'carrier')
    const serviceLevel = cmd.serviceLevel ?? shp.serviceLevel
    check(validServiceLevels.includes(serviceLevel), 'Choose a supported service level.')
    const dispatchedDate = day(cmd.dispatchedDate || created.slice(0, 10))
    db.prepare(`UPDATE shipments SET carrier=?,serviceLevel=?,tracking=?,proNumber=?,trailer=?,sealNumber=?,
      notes=?,status='dispatched',dispatchedAt=? WHERE id=?`).run(
      carrier, serviceLevel,
      text(cmd.tracking ?? shp.tracking, 'tracking', false),
      text(cmd.proNumber ?? shp.proNumber, 'PRO number', false),
      text(cmd.trailer ?? shp.trailer, 'trailer', false),
      text(cmd.sealNumber ?? shp.sealNumber, 'seal number', false),
      text(cmd.notes ?? shp.notes, 'notes', false),
      dispatchedDate, shipmentId
    )
    return shipmentId
  }

  if (type === 'shipmentDeliver') {
    const shipmentId = integer(cmd.shipmentId, 'shipment')
    const shp = db.prepare('SELECT * FROM shipments WHERE id=? AND entityId=?').get(shipmentId, entityId)
    check(shp && shp.status === 'dispatched', 'Only in-transit dispatched shipments can record proof of delivery.')
    const deliveredDate = day(cmd.deliveredDate || created.slice(0, 10))
    check(deliveredDate >= shp.dispatchedAt.slice(0, 10), 'Delivery date cannot precede dispatch date.')
    const podSigner = text(cmd.podSigner, 'POD signer')
    const podNotes = text(cmd.podNotes ?? '', 'POD notes', false)
    db.prepare(`UPDATE shipments SET status='delivered',deliveredAt=?,podSigner=?,podNotes=? WHERE id=?`)
      .run(deliveredDate, podSigner, podNotes, shipmentId)
    return shipmentId
  }

  if (type === 'shipmentCancel') {
    const shipmentId = integer(cmd.shipmentId, 'shipment')
    const shp = db.prepare('SELECT * FROM shipments WHERE id=? AND entityId=?').get(shipmentId, entityId)
    check(shp && ['planned', 'packed'].includes(shp.status), 'Dispatched or delivered shipments cannot be cancelled.')
    const reason = text(cmd.reason, 'cancellation reason')
    db.prepare(`UPDATE shipments SET status='cancelled',notes=? WHERE id=?`).run(reason, shipmentId)
    return shipmentId
  }

  if (type === 'landedCost') {
    const carrier = text(cmd.carrier, 'carrier or broker')
    const ref = text(cmd.ref, 'freight or duty reference')
    const costType = cmd.costType ?? 'freight'
    check(validCostTypes.includes(costType), 'Choose a valid landed cost charge type.')
    const basis = cmd.basis ?? 'value'
    check(validBases.includes(basis), 'Choose value, qty, weight or equal allocation.')
    const totalAmount = integer(cmd.totalAmount, 'landed cost in cents', 1, 100000000000)
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const department = text(cmd.department ?? '', 'department', false)
    const project = text(cmd.project ?? '', 'project', false)
    const notes = text(cmd.notes ?? '', 'notes', false)
    const person = text(cmd.person ?? '', 'person', false)
    check(Array.isArray(cmd.lines) && cmd.lines.length >= 1 && cmd.lines.length <= 100, 'Select 1 to 100 stock receipts.')
    const seenRec = new Set()
    const baseLines = cmd.lines.map(l => {
      const eid = integer(l?.receiptEventId, 'receipt event')
      check(!seenRec.has(eid), 'Select each stock receipt once.')
      seenRec.add(eid)
      const rec = db.prepare(`SELECT e.*, i.costing,
        coalesce((SELECT sum(r.qty) FROM events r WHERE r.sourceId=e.id AND r.type='return'),0) AS returned,
        EXISTS(SELECT 1 FROM events r WHERE r.sourceId=e.id AND r.type='reverse') AS reversed
        FROM events e JOIN items i ON i.id=e.itemId WHERE e.id=? AND e.entityId=? AND e.type='receive'`).get(eid, entityId)
      check(rec && !rec.reversed, 'Choose an active purchase order receipt in this company.')
      const effQty = rec.qty - rec.returned
      check(effQty > 0, 'Receipt #' + eid + ' has zero remaining units.')
      const receiptValue = Math.round(rec.amount * effQty / rec.qty)
      const weightUsed = integer(l.weight ?? effQty, 'weight', 0, 1000000000)
      return { rec, effQty, qty: effQty, receiptValue, weightUsed }
    })
    const allocated = allocateLandedCost(totalAmount, basis, baseLines)
    const nextNo = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM landedCosts WHERE entityId=?').get(entityId).n
    const voucherNo = text(cmd.voucherNo ?? '', 'voucher number', false) || ('LC-' + String(nextNo).padStart(4, '0'))
    const landedCostId = db.prepare(`INSERT INTO landedCosts(
      entityId,voucherNo,carrier,ref,costType,basis,totalAmount,capitalizedAmount,varianceAmount,settled,status,postingDate,department,project,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,0,0,0,'open',?,?,?,?,?,?)`).run(
      entityId, voucherNo, carrier, ref, costType, basis, totalAmount, postDate, department, project, notes, '', created
    ).lastInsertRowid

    let capTotal = 0, varTotal = 0
    const insLine = db.prepare(`INSERT INTO landedCostLines(
      landedCostId,receiptEventId,orderId,itemId,receiptQty,receiptValue,weightUsed,allocatedAmount,capitalizedAmount,varianceAmount,eventId)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)

    for (const line of allocated) {
      const { rec, effQty, receiptValue, weightUsed, allocatedAmount } = line
      let capAmt = 0, varAmt = allocatedAmount, moves = [], eventId = null
      if (allocatedAmount > 0) {
        if (rec.costing === 'fifo') {
          const layerRows = db.prepare('SELECT binId,lot,serial,layer,qty FROM layers WHERE itemId=? AND layer=? ORDER BY qty DESC, binId')
            .all(rec.itemId, rec.id)
          const onHand = Math.min(effQty, layerRows.reduce((s, r) => s + r.qty, 0))
          capAmt = onHand > 0 ? share(allocatedAmount, onHand, effQty) : 0
          varAmt = allocatedAmount - capAmt
          if (capAmt > 0) {
            const totalLayerQty = layerRows.reduce((s, r) => s + r.qty, 0)
            let remCap = capAmt
            for (let i = 0; i < layerRows.length; i++) {
              const r = layerRows[i]
              const part = i === layerRows.length - 1 ? remCap : share(capAmt, r.qty, totalLayerQty)
              remCap -= part
              if (part > 0) moves.push({ binId: r.binId, serial: r.serial, layer: r.layer, qty: 0, value: part })
            }
          }
        } else if (rec.costing === 'average') {
          const orig = db.prepare('SELECT binId,lot,serial FROM moves WHERE eventId=?').get(rec.id)
          const layerRows = db.prepare(`SELECT binId,lot,serial,layer,qty FROM layers
            WHERE itemId=? AND lot=? AND layer=0 AND (?='' OR serial=?)
            ORDER BY CASE WHEN binId=? THEN 0 ELSE 1 END, qty DESC, binId`)
            .all(rec.itemId, rec.lot, orig?.serial ?? '', orig?.serial ?? '', orig?.binId ?? -1)
          const onHand = Math.min(effQty, layerRows.reduce((s, r) => s + r.qty, 0))
          capAmt = onHand > 0 ? share(allocatedAmount, onHand, effQty) : 0
          varAmt = allocatedAmount - capAmt
          if (capAmt > 0) {
            const tgt = layerRows[0]
            moves = [{ binId: tgt.binId, serial: tgt.serial, layer: 0, qty: 0, value: capAmt }]
          }
        }
        const entries = []
        if (capAmt > 0) entries.push(['Inventory', capAmt, 0])
        if (varAmt > 0) entries.push(['Purchase price variance', varAmt, 0])
        entries.push(['Freight & duty clearing', 0, allocatedAmount])
        eventId = journal(db, {
          entityId, type: 'landedCost', itemId: rec.itemId, orderId: rec.orderId, billId: null,
          sourceId: rec.id, qty: 0, amount: allocatedAmount, party: carrier, lot: rec.lot,
          reason: `${voucherNo}: ${costType} (${ref})`, person, department, project, moves
        }, entries, created, postDate)
      }
      capTotal += capAmt
      varTotal += varAmt
      insLine.run(landedCostId, rec.id, rec.orderId, rec.itemId, effQty, receiptValue, weightUsed, allocatedAmount, capAmt, varAmt, eventId)
    }
    db.prepare('UPDATE landedCosts SET capitalizedAmount=?,varianceAmount=? WHERE id=?').run(capTotal, varTotal, landedCostId)
    return landedCostId
  }

  if (type === 'freightSettle') {
    const landedCostId = integer(cmd.landedCostId, 'landed cost voucher')
    const lc = db.prepare('SELECT * FROM landedCosts WHERE id=? AND entityId=?').get(landedCostId, entityId)
    check(lc, 'Unknown landed cost voucher for this company.')
    const remaining = lc.totalAmount - lc.settled
    check(remaining > 0, 'This landed cost voucher has already been settled.')
    const amount = integer(cmd.amount ?? remaining, 'settlement amount in cents', 1, remaining)
    const mode = cmd.mode ?? 'bank'
    check(mode === 'bank' || mode === 'ap', 'Choose bank payment or carrier AP voucher.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    check(postDate >= lc.postingDate, 'Settlement date cannot precede landed cost posting date.')
    const notes = text(cmd.notes ?? '', 'notes', false)
    const person = text(cmd.person ?? '', 'person', false)

    let account, supplier = '', ref = lc.ref, voucherId = null, eventId
    if (mode === 'bank') {
      account = text(cmd.bankAccount ?? 'Cash', 'bank account')
      check(accountKind(db, entityId, account) === 'bank', 'Choose a cash or bank account for settlement.')
      eventId = journal(db, {
        entityId, type: 'freightSettle', itemId: null, orderId: null, billId: null,
        qty: 0, amount, party: lc.carrier, lot: '',
        reason: notes || `Settle ${lc.voucherNo} (${lc.ref})`,
        person, department: lc.department, project: lc.project
      }, [['Freight & duty clearing', amount, 0], [account, 0, amount]], created, postDate)
    } else {
      account = 'Accounts payable'
      supplier = text(cmd.supplier || lc.carrier, 'carrier supplier')
      ref = text(cmd.ref || lc.ref, 'carrier invoice reference')
      check(!db.prepare(`SELECT b.id FROM bills b JOIN events e ON e.orderId=b.orderId AND e.type='order'
        WHERE b.entityId=? AND NOT b.voided AND e.party=? COLLATE NOCASE AND b.ref=?`).get(entityId, supplier, ref),
        'That invoice reference already exists on a purchase order bill for this supplier.')
      check(!db.prepare("SELECT id FROM apVouchers WHERE entityId=? AND supplier=? COLLATE NOCASE AND ref=? AND status<>'voided'")
        .get(entityId, supplier, ref), 'That invoice reference already exists for this supplier.')
      const contactTerms = db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='supplier' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
        .get(entityId, supplier)?.terms ?? 0
      const terms = cmd.terms !== undefined ? integer(cmd.terms, 'payment terms', 0, 3650) : contactTerms
      const due = dueDate(postDate, terms)
      eventId = journal(db, {
        entityId, type: 'apVoucher', itemId: null, orderId: null, billId: null,
        qty: 0, amount, party: supplier, lot: '',
        reason: `${ref}: ${lc.voucherNo} freight/duty clearing`,
        person, department: lc.department, project: lc.project
      }, [['Freight & duty clearing', amount, 0], ['Accounts payable', 0, amount]], created, postDate)
      voucherId = db.prepare(`INSERT INTO apVouchers(
        entityId,supplier,ref,description,amount,paid,terms,due,department,project,notes,status,eventId,voidEventId,operator,created)
        VALUES(?,?,?,?,?,0,?,?,?,?,'','open',?,null,'',?)`)
        .run(entityId, supplier, ref, `Landed cost ${lc.voucherNo} (${lc.costType})`, amount, terms, due,
          lc.department, lc.project, eventId, created).lastInsertRowid
      db.prepare('INSERT INTO apVoucherLines(voucherId,account,amount,memo) VALUES(?,?,?,?)')
        .run(voucherId, 'Freight & duty clearing', amount, notes || ('Cleared ' + lc.voucherNo))
    }

    const settlementId = db.prepare(`INSERT INTO freightSettlements(
      entityId,landedCostId,mode,account,supplier,ref,amount,voucherId,eventId,postingDate,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(entityId, landedCostId, mode, account, supplier, ref, amount, voucherId, eventId, postDate, '', created).lastInsertRowid
    db.prepare(`UPDATE landedCosts SET settled=settled+?,status=CASE WHEN settled+?=totalAmount THEN 'settled' ELSE 'open' END WHERE id=?`)
      .run(amount, amount, landedCostId)
    return settlementId
  }

  check(false, 'Unknown transportation transaction type.')
}

export function verifyShipping(db, version = tmSchemaVersion) {
  if (version < tmSchemaVersion) return

  for (const s of db.prepare('SELECT * FROM shipments').all()) {
    if (s.plannedShipDate) day(s.plannedShipDate)
    if (s.dispatchedAt) day(s.dispatchedAt.slice(0, 10))
    if (s.deliveredAt) day(s.deliveredAt.slice(0, 10))
    const lines = db.prepare('SELECT * FROM shipmentLines WHERE shipmentId=?').all(s.id)
    if (!lines.length) throw new Error('Shipment has no manifested dispatch lines.')
    for (const l of lines) {
      const ev = db.prepare('SELECT * FROM events WHERE id=?').get(l.shipEventId)
      if (!ev || ev.entityId !== s.entityId || ev.type !== 'ship' || ev.itemId !== l.itemId || ev.qty !== l.qty) {
        throw new Error('Shipment line does not match a valid sales dispatch.')
      }
      if (s.status !== 'cancelled' && db.prepare("SELECT 1 FROM events WHERE sourceId=? AND type='unship'").get(l.shipEventId)) {
        throw new Error('Active shipment references a reversed sales dispatch.')
      }
    }
    const hus = db.prepare('SELECT * FROM handlingUnits WHERE shipmentId=?').all(s.id)
    const packedByLine = new Map(lines.map(l => [l.id, 0]))
    for (const h of hus) {
      if (h.grossWeight < h.tareWeight) throw new Error('Handling unit gross weight cannot be below tare weight.')
      if (h.parentHuId != null && !hus.some(p => p.id === h.parentHuId)) {
        throw new Error('Handling unit parent does not belong to its shipment.')
      }
      for (const hi of db.prepare('SELECT * FROM handlingUnitItems WHERE huId=?').all(h.id)) {
        if (!packedByLine.has(hi.shipmentLineId)) throw new Error('Handling unit item references a foreign shipment line.')
        packedByLine.set(hi.shipmentLineId, packedByLine.get(hi.shipmentLineId) + hi.qty)
      }
    }
    for (const l of lines) {
      const p = packedByLine.get(l.id) ?? 0
      if (p > l.qty || (s.status === 'packed' && p !== l.qty)) {
        throw new Error('Handling unit packed quantities are inconsistent with manifested shipment lines.')
      }
    }
    const topHus = hus.filter(h => h.parentHuId == null)
    if (s.packageCount !== topHus.length || s.totalWeight !== topHus.reduce((a, h) => a + h.grossWeight, 0)) {
      throw new Error('Shipment package count or gross weight summary does not match handling units.')
    }
    if ((s.status === 'dispatched' || s.status === 'delivered') && (!s.carrier || !s.dispatchedAt)) {
      throw new Error('Dispatched shipment is missing carrier or dispatch date.')
    }
    if (s.status === 'delivered' && (!s.podSigner || !s.deliveredAt || s.deliveredAt < s.dispatchedAt)) {
      throw new Error('Delivered shipment proof of delivery is incomplete or misdated.')
    }
  }

  for (const lc of db.prepare('SELECT * FROM landedCosts').all()) {
    day(lc.postingDate)
    const lines = db.prepare('SELECT * FROM landedCostLines WHERE landedCostId=?').all(lc.id)
    if (!lines.length) throw new Error('Landed cost voucher has no receipt lines.')
    const allocSum = lines.reduce((s, l) => s + l.allocatedAmount, 0)
    const capSum = lines.reduce((s, l) => s + l.capitalizedAmount, 0)
    const varSum = lines.reduce((s, l) => s + l.varianceAmount, 0)
    if (allocSum !== lc.totalAmount || capSum !== lc.capitalizedAmount || varSum !== lc.varianceAmount) {
      throw new Error('Landed cost line totals do not match voucher header.')
    }
    for (const l of lines) {
      if (l.allocatedAmount > 0) {
        const ev = l.eventId != null && db.prepare('SELECT * FROM events WHERE id=?').get(l.eventId)
        if (!ev || ev.entityId !== lc.entityId || ev.type !== 'landedCost' || ev.sourceId !== l.receiptEventId ||
            ev.itemId !== l.itemId || ev.orderId !== l.orderId || ev.amount !== l.allocatedAmount) {
          throw new Error('Landed cost line journal link is invalid.')
        }
      } else if (l.eventId != null) {
        throw new Error('Zero-allocation landed cost line cannot reference a journal entry.')
      }
    }
    const settles = db.prepare('SELECT * FROM freightSettlements WHERE landedCostId=?').all(lc.id)
    const settledSum = settles.reduce((s, x) => s + x.amount, 0)
    if (settledSum !== lc.settled || ((lc.status === 'settled') !== (lc.settled === lc.totalAmount))) {
      throw new Error('Landed cost clearing settlement balance is inconsistent.')
    }
    for (const st of settles) {
      day(st.postingDate)
      const ev = db.prepare('SELECT * FROM events WHERE id=?').get(st.eventId)
      const expectedType = st.mode === 'ap' ? 'apVoucher' : 'freightSettle'
      if (!ev || ev.entityId !== lc.entityId || ev.type !== expectedType || ev.amount !== st.amount) {
        throw new Error('Freight settlement journal reference is invalid.')
      }
      if (st.mode === 'ap') {
        const av = st.voucherId != null && db.prepare('SELECT * FROM apVouchers WHERE id=?').get(st.voucherId)
        if (!av || av.entityId !== lc.entityId || av.status === 'voided' || av.amount !== st.amount) {
          throw new Error('Freight settlement carrier AP voucher is missing or voided.')
        }
      }
    }
  }

  for (const e of db.prepare('SELECT id FROM entities').all()) {
    const openClearing = db.prepare('SELECT coalesce(sum(totalAmount - settled),0) AS s FROM landedCosts WHERE entityId=?').get(e.id).s
    const glClearing = db.prepare(`SELECT coalesce(sum(l.credit - l.debit),0) AS s FROM lines l
      JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account='Freight & duty clearing'`).get(e.id).s
    if (openClearing !== glClearing) {
      throw new Error('Open freight clearing vouchers do not match the Freight & duty clearing journal.')
    }
  }
}
