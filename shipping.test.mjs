import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, schemaVersion, state } from './ledger.mjs'
import { tmSchemaVersion, verifyShipping } from './shipping.mjs'
import { verifyPayables } from './payables.mjs'
import { verifyWarehouse } from './warehouse.mjs'
import { allocateLandedCost, shipmentSummary } from './web/shipping.js'
import { statements } from './web/statements.js'

const mem = () => {
  const db = new DatabaseSync(':memory:')
  init(db)
  return db
}

test('allocateLandedCost apportions prime cent remainders exactly and shipmentSummary totals packages', () => {
  const byValue = allocateLandedCost(1000, 'value', [
    { id: 1, qty: 2, receiptValue: 10000 },
    { id: 2, qty: 3, receiptValue: 20000 },
    { id: 3, qty: 1, receiptValue: 30000 }
  ])
  assert.deepEqual(byValue.map(x => x.allocatedAmount), [167, 333, 500])
  assert.equal(byValue.reduce((s, x) => s + x.allocatedAmount, 0), 1000)

  const byEqual = allocateLandedCost(100, 'equal', [{ id: 1 }, { id: 2 }, { id: 3 }])
  assert.deepEqual(byEqual.map(x => x.allocatedAmount), [34, 33, 33])

  const byWeight = allocateLandedCost(1000, 'weight', [
    { id: 1, weight: 25 },
    { id: 2, weight: 75 }
  ])
  assert.deepEqual(byWeight.map(x => x.allocatedAmount), [250, 750])

  const byQty = allocateLandedCost(900, 'qty', [
    { id: 1, qty: 2 },
    { id: 2, qty: 4 }
  ])
  assert.deepEqual(byQty.map(x => x.allocatedAmount), [300, 600])

  const sum = shipmentSummary(null, [{ id: 10, qty: 5 }], [
    { id: 1, parentHuId: null, grossWeight: 120, volume: 12 },
    { id: 2, parentHuId: 1, grossWeight: 50, volume: 5 }
  ], [{ huId: 2, shipmentLineId: 10, qty: 5 }])
  assert.equal(sum.fullyPacked, true)
  assert.equal(sum.packageCount, 1)
  assert.equal(sum.totalWeight, 120)
  assert.equal(sum.totalVolume, 12)
})

test('outbound shipment lifecycle: manifest, handling units, carrier dispatch, POD, cancel & unship guard', () => {
  const db = mem()
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
  assert.ok(schemaVersion>=tmSchemaVersion)
  const entityId = post(db, { type: 'entity', name: 'TransitCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  const i1 = send('item', { sku: 'A-1', name: 'Valve', supplier: 'Sup', qty: 20, min: 1, target: 30, pack: 1, cost: 500, price: 1200, postingDate: '2026-01-05' })
  const i2 = send('item', { sku: 'B-1', name: 'Seal', supplier: 'Sup', qty: 10, min: 1, target: 20, pack: 1, cost: 200, price: 600, postingDate: '2026-01-05' })
  const binId = db.prepare('SELECT id FROM bins WHERE entityId=? LIMIT 1').get(entityId).id

  const estA = send('estimate', {
    party: 'Acme Buyers',
    postingDate: '2026-02-20',
    lines: [{ itemId: i1, qty: 6, price: 1200 }, { itemId: i2, qty: 4, price: 600 }]
  })
  const shpBEst = send('estimate', { party: 'Beta Corp', itemId: i1, qty: 2, price: 1200, postingDate: '2026-02-20' })
  const resA = send('reserve', {
    eventId: estA,
    postingDate: '2026-02-25',
    lines: [
      { eventId: estA, qty: 6, binId },
      { eventId: estA + 1, qty: 4, binId }
    ]
  })
  const shpBRes = send('reserve', { eventId: shpBEst, postingDate: '2026-02-25', lines: [{ eventId: shpBEst, qty: 2, binId }] })
  const dispA = send('ship', {
    eventId: resA,
    postingDate: '2026-03-01',
    lines: [
      { eventId: resA, qty: 6 },
      { eventId: resA + 1, qty: 4 }
    ]
  })
  const s1Lines = db.prepare('SELECT id FROM events WHERE entityId=? AND type=\'ship\' ORDER BY id').all(entityId).map(r => r.id)
  const dispB = send('ship', { eventId: shpBRes, postingDate: '2026-03-01', lines: [{ eventId: shpBRes, qty: 2 }] })

  // Cross-customer bundling blocked
  assert.throws(() => send('shipmentCreate', { shipEventIds: [...s1Lines, dispB] }), /same customer/)

  // Cancel & release test
  const tempShp = send('shipmentCreate', {
    shipmentNo: 'SHP-TEMP',
    carrier: 'Regional LTL',
    plannedShipDate: '2026-03-01',
    shipEventIds: [dispB]
  })
  assert.throws(() => send('unship', { eventId: dispB, reason: 'Oops' }), /Cancel the transport shipment/)
  send('shipmentCancel', { shipmentId: tempShp, reason: 'Carrier switched' })
  // Now dispB is released and can be unshipped or re-manifested
  send('unship', { eventId: dispB, reason: 'Cancelled' })

  // Create multi-line outbound shipment & prevent double-manifesting
  const shpId = send('shipmentCreate', {
    shipmentNo: 'SHP-1001',
    carrier: 'FastFreight',
    serviceLevel: 'ltl',
    freightTerms: 'prepaid',
    incoterms: 'FOB Origin',
    shipFrom: 'Main Warehouse',
    shipTo: '100 Harbor Blvd',
    plannedShipDate: '2026-03-02',
    estimatedFreight: 14500,
    shipEventIds: s1Lines
  })
  assert.throws(() => send('shipmentCreate', { shipEventIds: [s1Lines[0]] }), /already manifested/)

  const sl = db.prepare('SELECT * FROM shipmentLines WHERE shipmentId=? ORDER BY id').all(shpId)
  // Mismatched pack quantities rejected
  assert.throws(() => send('shipmentPack', {
    shipmentId: shpId,
    packages: [{ huCode: 'PAL-1', packagingType: 'pallet', tareWeight: 20, grossWeight: 100, items: [{ shipmentLineId: sl[0].id, qty: 5 }] }]
  }), /Packed quantities/)

  // Pack 1 master pallet + 1 nested carton
  send('shipmentPack', {
    shipmentId: shpId,
    packages: [
      { huCode: 'PAL-01', packagingType: 'pallet', tareWeight: 35, grossWeight: 210, volume: 24, sealNumber: 'SL-99', items: [{ shipmentLineId: sl[0].id, qty: 6 }] },
      { huCode: 'CTN-02', packagingType: 'carton', parentHuCode: 'PAL-01', tareWeight: 3, grossWeight: 40, items: [{ shipmentLineId: sl[1].id, qty: 4 }] }
    ]
  })

  // POD before dispatch rejected
  assert.throws(() => send('shipmentDeliver', { shipmentId: shpId, podSigner: 'J. Doe' }), /dispatched/)

  send('shipmentDispatch', {
    shipmentId: shpId,
    carrier: 'FastFreight LTL',
    tracking: 'TRK-8821',
    proNumber: 'PRO-4410',
    trailer: 'TRL-12',
    sealNumber: 'SL-99',
    dispatchedDate: '2026-03-02'
  })
  // Cannot cancel after dispatch
  assert.throws(() => send('shipmentCancel', { shipmentId: shpId, reason: 'Too late' }), /cannot be cancelled/)
  // Delivery date cannot precede dispatch
  assert.throws(() => send('shipmentDeliver', { shipmentId: shpId, deliveredDate: '2026-03-01', podSigner: 'J. Doe' }), /precede dispatch/)

  send('shipmentDeliver', { shipmentId: shpId, deliveredDate: '2026-03-04', podSigner: 'Maria Chen', podNotes: 'Intact dock 3' })

  const d = state(db)
  const shp = d.shipments.find(x => x.id === shpId)
  assert.equal(shp.status, 'delivered')
  assert.equal(shp.packageCount, 1)
  assert.equal(shp.totalWeight, 210)
  assert.equal(shp.podSigner, 'Maria Chen')
  verifyShipping(db, tmSchemaVersion)
})

test('landed cost capitalizes same-bin average & prorated fifo items, expenses standard to PPV, and settles via bank & AP', () => {
  const db = mem()
  const entityId = post(db, { type: 'entity', name: 'LandedCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  send('opening', { postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 500000 }, { account: 'Opening equity', credit: 500000 }] })

  // Two moving-average items in the same default bin + 1 FIFO + 1 standard
  const avg1 = send('item', { sku: 'AVG-1', name: 'Copper Pipe', supplier: 'Mills', qty: 0, min: 1, target: 20, pack: 1, cost: 1000, price: 2000, costing: 'average' })
  const avg2 = send('item', { sku: 'AVG-2', name: 'Brass Tee', supplier: 'Mills', qty: 0, min: 1, target: 20, pack: 1, cost: 1000, price: 2000, costing: 'average' })
  const fifo1 = send('item', { sku: 'FIF-1', name: 'Sensor', supplier: 'Mills', qty: 0, min: 1, target: 20, pack: 1, cost: 1000, price: 2000, costing: 'fifo' })
  const std1 = send('item', { sku: 'STD-1', name: 'Washer', supplier: 'Mills', qty: 0, min: 1, target: 20, pack: 1, cost: 1000, price: 2000, costing: 'standard' })

  const oA1 = send('order', { itemId: avg1, qty: 10, postingDate: '2026-01-15' })
  const oA2 = send('order', { itemId: avg2, qty: 10, postingDate: '2026-01-15' })
  const oF1 = send('order', { itemId: fifo1, qty: 10, postingDate: '2026-01-15' })
  const oS1 = send('order', { itemId: std1, qty: 10, postingDate: '2026-01-15' })

  const rA1 = send('receive', { orderId: oA1, qty: 10, postingDate: '2026-02-01' }) // $100
  const rA2 = send('receive', { orderId: oA2, qty: 10, postingDate: '2026-02-01' }) // $100
  const rF1 = send('receive', { orderId: oF1, qty: 10, postingDate: '2026-02-01' }) // $100
  const rS1 = send('receive', { orderId: oS1, qty: 10, postingDate: '2026-02-01' }) // $100

  // Sell 4 units of FIFO BEFORE landed cost -> 60% remains on hand to capitalize, 40% to PPV!
  send('sale', { itemId: fifo1, qty: 4, party: 'Walk-in', postingDate: '2026-02-05' })

  // Post equal-split landed cost $40.00 ($10.00 each) across all 4 receipts (testing same-bin layer=0 zero PK collision!)
  const lcId = send('landedCost', {
    carrier: 'Oceanic Customs',
    ref: 'BOL-9001',
    costType: 'duty',
    basis: 'equal',
    totalAmount: 4000,
    postingDate: '2026-02-10',
    lines: [
      { receiptEventId: rA1 },
      { receiptEventId: rA2 },
      { receiptEventId: rF1 },
      { receiptEventId: rS1 }
    ]
  })

  const d1 = state(db)
  const lc = d1.landedCosts.find(x => x.id === lcId)
  // avg1: +1000 cap, avg2: +1000 cap, fifo1 (6/10 on hand): +600 cap & +400 ppv, std1: 0 cap & +1000 ppv
  assert.equal(lc.capitalizedAmount, 2600)
  assert.equal(lc.varianceAmount, 1400)
  assert.equal(lc.status, 'open')

  // Verify stock value rose cleanly on avg1 & avg2 ($100 -> $110 each = $11/unit)
  const stAvg1 = d1.stock.find(s => s.itemId === avg1)
  assert.equal(stAvg1.value, 11000)

  // Selling avg1 now relieves Inventory at $11.00/unit ($55.00 COGS for 5 units)
  const saleAvg = send('sale', { itemId: avg1, qty: 5, party: 'Acme', postingDate: '2026-02-12' })
  const cogs = db.prepare("SELECT debit FROM lines WHERE eventId=? AND account='Cost of goods sold'").get(saleAvg).debit
  assert.equal(cogs, 5500)

  // Partial settlement via bank ($15.00) + remaining via Carrier AP voucher ($25.00)
  const st1 = send('freightSettle', { landedCostId: lcId, mode: 'bank', bankAccount: 'Cash', amount: 1500, postingDate: '2026-02-15' })
  const cashEvId = db.prepare('SELECT eventId FROM freightSettlements WHERE id=?').get(st1).eventId
  const stmnts = statements(state(db), entityId, '2026-02')
  assert.equal(stmnts.cash.find(r => r.event.id === cashEvId).activity, 'operating')

  const st2 = send('freightSettle', {
    landedCostId: lcId,
    mode: 'ap',
    supplier: 'Oceanic Customs',
    ref: 'FRT-INV-9001',
    terms: 30,
    amount: 2500,
    postingDate: '2026-02-16'
  })
  const settleRow = db.prepare('SELECT * FROM freightSettlements WHERE id=?').get(st2)
  assert.ok(settleRow.voucherId)

  // Carrier AP voucher linked to landed cost settlement cannot be voided independently
  assert.throws(() => send('apVoucherVoid', { voucherId: settleRow.voucherId, reason: 'Bad void' }), /landed cost settlement/)

  // Pay that carrier AP voucher via AP Payment Run!
  send('apPaymentRun', {
    bankAccount: 'Cash',
    postingDate: '2026-02-20',
    items: [{ targetType: 'voucher', targetId: settleRow.voucherId }]
  })

  verifyWarehouse(db, schemaVersion)
  verifyPayables(db, schemaVersion)
  verifyShipping(db, tmSchemaVersion)

  const glClearing = db.prepare(`SELECT coalesce(sum(l.credit-l.debit),0) AS s FROM lines l
    JOIN events e ON e.id=l.eventId WHERE e.entityId=? AND l.account='Freight & duty clearing'`).get(entityId).s
  assert.equal(glClearing, 0)
})

test('shipping module gating blocks writes when disabled in modules configuration', () => {
  const db = mem()
  const entityId = post(db, { type: 'entity', name: 'ModTestCo' })
  post(db, { entityId, type: 'modules', enabled: ['purchasing', 'sales', 'warehouse', 'finance'] })
  assert.throws(() => post(db, { entityId, type: 'shipmentCreate', shipEventIds: [1] }), /workflow is off/i)
  assert.throws(() => post(db, { entityId, type: 'landedCost', carrier: 'X', ref: '1', totalAmount: 100, lines: [{ receiptEventId: 1 }] }), /workflow is off/i)
})
