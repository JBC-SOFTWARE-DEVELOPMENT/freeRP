import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { evaluateSpec, formatMeasure, supplierQualityScore } from './web/quality.js'

function setup(t, enableQuality = true) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'Quality Works' })
  const send = cmd => post(db, { entityId, ...cmd })
  if (enableQuality) {
    send({ type: 'modules', enabled: ['purchasing', 'sales', 'manufacturing', 'warehouse', 'finance', 'quality'] })
  }
  const read = () => state(db)
  const reject = (cmd, match) => {
    const before = read()
    assert.throws(() => send(cmd), match ? { status: 400, message: match } : { status: 400 })
    assert.deepEqual(read(), before)
  }
  const itemId = send({
    type: 'item', sku: 'SHAFT-10', name: 'Precision Shaft', supplier: 'Precision Forge',
    qty: 0, min: 2, target: 12, pack: 1, cost: 1500, price: 2800
  })
  const binId = read().bins[0].id
  const seedPo = send({ type: 'order', itemId, qty: 10 })
  send({ type: 'receive', orderId: seedPo, qty: 10, binId, lot: 'LOT-A' })
  return { db, entityId, send, read, reject, itemId, binId }
}

test('quality module gating blocks writes while off and preserves history when turned off again', t => {
  const { send, reject, itemId } = setup(t, false)
  reject({
    type: 'qmPlan', name: 'Shaft incoming check', triggerType: 'receiving',
    specs: [{ name: 'Diameter', kind: 'numeric', minVal: 9800, targetVal: 10000, maxVal: 10200, unit: 'mm' }]
  }, /workflow is off/)

  send({ type: 'modules', enabled: ['purchasing', 'warehouse', 'quality'] })
  const planId = send({
    type: 'qmPlan', code: 'QP-SHAFT', name: 'Shaft incoming check', itemId, triggerType: 'receiving', sampleSize: 5,
    specs: [{ name: 'Diameter', kind: 'numeric', minVal: 9800, targetVal: 10000, maxVal: 10200, unit: 'mm' }]
  })
  const lotId = send({ type: 'qmLot', planId, itemId, sourceType: 'stock', stockLot: 'LOT-A', qty: 3 })

  send({ type: 'modules', enabled: ['purchasing', 'warehouse'] })
  reject({ type: 'qmResult', lotId, results: [{ specId: 1, measuredVal: 10000 }] }, /workflow is off/)
  reject({ type: 'qmNcr', itemId, summary: 'Blocked while off' }, /workflow is off/)
})

test('inspection plans, batch measurements, accept decision and plan spec lock after lots exist', t => {
  const { send, read, reject, itemId, binId } = setup(t)
  const orderId = send({ type: 'order', itemId, qty: 6 })
  const receiptId = send({ type: 'receive', orderId, qty: 6, binId, lot: 'LOT-R1' })

  reject({
    type: 'qmPlan', name: 'Bad limits', triggerType: 'receiving',
    specs: [{ name: 'Length', kind: 'numeric', minVal: 5000, maxVal: 4000 }]
  }, /Minimum cannot exceed maximum/)
  reject({
    type: 'qmPlan', name: 'Bad pass/fail', triggerType: 'receiving',
    specs: [{ name: 'Surface', kind: 'pass_fail', minVal: 1000 }]
  }, /Pass\/fail characteristics/)

  const planId = send({
    type: 'qmPlan',
    name: 'Receiving shaft inspection',
    itemId,
    triggerType: 'receiving',
    sampleSize: 2,
    specs: [
      { name: 'Outer diameter', kind: 'numeric', minVal: 9800, targetVal: 10000, maxVal: 10200, unit: 'mm', required: true, coaPrint: true },
      { name: 'Surface finish', kind: 'pass_fail', required: true, coaPrint: true },
      { name: 'Visual notes', kind: 'pass_fail', required: false, coaPrint: false }
    ]
  })
  // Metadata + specs editable before lots exist
  send({
    type: 'qmPlan', planId, name: 'Receiving shaft rev B', itemId, triggerType: 'receiving', sampleSize: 3,
    specs: [
      { name: 'Outer diameter', kind: 'numeric', minVal: 9850, targetVal: 10000, maxVal: 10150, unit: 'mm', required: true, coaPrint: true },
      { name: 'Surface finish', kind: 'pass_fail', required: true, coaPrint: true }
    ]
  })

  const lotId = send({
    type: 'qmLot', planId, itemId, sourceType: 'receipt', sourceEventId: receiptId,
    binId, stockLot: 'LOT-R1', qty: 6
  })
  const specs = read().qmSpecs.filter(s => s.planId === planId)
  assert.equal(specs.length, 2)

  // Cannot replace specs once lots exist, but can update metadata
  reject({
    type: 'qmPlan', planId, name: 'Locked', itemId, triggerType: 'receiving', sampleSize: 3,
    specs: [{ name: 'Surface finish', kind: 'pass_fail' }]
  }, /already has inspection lots/)
  send({ type: 'qmPlan', planId, name: 'Receiving shaft rev B', itemId, triggerType: 'receiving', sampleSize: 4 })

  // Cannot accept before required results exist
  reject({ type: 'qmDecide', lotId, decision: 'accept', reason: 'Too early' }, /required characteristic/)

  // Record out-of-spec value -> server flags passed=0 -> accept blocked
  send({
    type: 'qmResult', lotId,
    results: [
      { specId: specs[0].id, measuredVal: 10300, notes: 'Oversized' },
      { specId: specs[1].id, passed: true }
    ]
  })
  assert.equal(read().qmResults.find(r => r.specId === specs[0].id).passed, 0)
  reject({ type: 'qmDecide', lotId, decision: 'accept', reason: 'Force pass' }, /Cannot accept lot/)

  // Re-test within range -> accept succeeds
  send({
    type: 'qmResult', lotId,
    results: [{ specId: specs[0].id, measuredVal: 10025, notes: 'Re-measured calibrated' }]
  })
  send({ type: 'qmDecide', lotId, decision: 'accept', reason: 'Within tolerance' })
  const d = read()
  const lot = d.qmLots.find(l => l.id === lotId)
  assert.equal(lot.lotCode, 'QL-0001')
  assert.equal(lot.status, 'accepted')
  assert.equal(lot.supplier, 'Precision Forge')
  assert.equal(d.items[0].held, 0)
  assert.equal(d.items[0].available, 16)
})

test('usage decision quarantine creates atomic hold blocking sales and scrap posts GL & respects closed period', t => {
  const { send, read, reject, itemId, binId } = setup(t)
  const planId = send({
    type: 'qmPlan', name: 'In-process check', triggerType: 'production',
    specs: [{ name: 'Hardness', kind: 'numeric', minVal: 40000, maxVal: 50000, unit: 'HRC', required: true }]
  })
  const specs = read().qmSpecs.filter(s => s.planId === planId)

  // Quarantine lot 4 units from LOT-A
  const qLotId = send({ type: 'qmLot', planId, itemId, sourceType: 'stock', binId, stockLot: 'LOT-A', qty: 4, supplier: 'Forge West' })
  send({ type: 'qmResult', lotId: qLotId, results: [{ specId: specs[0].id, measuredVal: 35000, notes: 'Too soft' }] })
  send({ type: 'qmDecide', lotId: qLotId, decision: 'quarantine', reason: 'Soft lot held for MRB' })

  let d = read()
  const qLot = d.qmLots.find(l => l.id === qLotId)
  assert.equal(qLot.status, 'quarantined')
  assert.ok(qLot.holdId > 0)
  assert.equal(d.items[0].held, 4)
  assert.equal(d.items[0].available, 6)
  // Selling more than unheld (6) is blocked by warehouse hold!
  reject({ type: 'sale', itemId, binId, lot: 'LOT-A', qty: 7, party: 'Customer' }, /quarantine hold/)

  // Scrap lot 2 units from remaining available stock -> posts Stock adjustments / Inventory
  const sLotId = send({ type: 'qmLot', planId, itemId, sourceType: 'stock', binId, stockLot: 'LOT-A', qty: 2, supplier: 'Forge West' })
  send({ type: 'qmResult', lotId: sLotId, results: [{ specId: specs[0].id, measuredVal: 31000, notes: 'Brittle' }] })

  const closedMonth = '2024-01-31'
  send({ type: 'opening', postingDate: '2024-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 5000 }, { account: 'Opening equity', credit: 5000 }] })
  send({ type: 'close', through: closedMonth, reason: 'Month-end close' })
  reject({ type: 'qmDecide', lotId: sLotId, decision: 'scrap', reason: 'Closed period test', postingDate: closedMonth }, /closed/i)
})

test('usage decision scrap reduces stock and posts inventory adjustment before period close', t => {
  const { send, read, itemId, binId } = setup(t)
  const planId = send({
    type: 'qmPlan', name: 'Scrap check', triggerType: 'manual',
    specs: [{ name: 'Coating', kind: 'pass_fail', required: true }]
  })
  const specId = read().qmSpecs.find(s => s.planId === planId).id
  const lotId = send({ type: 'qmLot', planId, itemId, sourceType: 'stock', binId, stockLot: 'LOT-A', qty: 3 })
  send({ type: 'qmResult', lotId, results: [{ specId, passed: false, notes: 'Peeling coat' }] })
  send({ type: 'qmDecide', lotId, decision: 'scrap', reason: 'Irrecoverable coating defect', person: 'Inspector Lee' })

  const d = read()
  const lot = d.qmLots.find(l => l.id === lotId)
  assert.equal(lot.status, 'scrapped')
  assert.ok(lot.scrapEventId > 0)
  assert.equal(d.items[0].qty, 7)
  const scrapEvent = d.events.find(e => e.id === lot.scrapEventId)
  assert.equal(scrapEvent.type, 'scrap')
  assert.equal(scrapEvent.amount, 4500)
  const scrapLines = d.lines.filter(l => l.eventId === lot.scrapEventId)
  assert.deepEqual(scrapLines.map(l => [l.account, l.debit, l.credit]), [
    ['Stock adjustments', 4500, 0],
    ['Inventory', 0, 4500]
  ])
})

test('NCR and CAPA lifecycle enforces root cause and corrective action before close and computes scorecard', t => {
  const { send, read, reject, itemId, binId } = setup(t)
  const planId = send({
    type: 'qmPlan', name: 'Incoming', triggerType: 'receiving',
    specs: [{ name: 'Thread fit', kind: 'pass_fail', required: true }]
  })
  const specId = read().qmSpecs.find(s => s.planId === planId).id
  const l1 = send({ type: 'qmLot', planId, itemId, sourceType: 'stock', binId, stockLot: 'LOT-A', qty: 2, supplier: 'Forge Alpha' })
  send({ type: 'qmResult', lotId: l1, results: [{ specId, passed: false }] })
  send({ type: 'qmDecide', lotId: l1, decision: 'quarantine', reason: 'Bad thread' })

  const l2 = send({ type: 'qmLot', planId, itemId, sourceType: 'stock', binId, stockLot: 'LOT-A', qty: 2, supplier: 'Forge Alpha' })
  send({ type: 'qmResult', lotId: l2, results: [{ specId, passed: true }] })
  send({ type: 'qmDecide', lotId: l2, decision: 'accept', reason: 'Clean batch' })

  const ncrId = send({
    type: 'qmNcr', lotId: l1, severity: 'critical', defectCode: 'THREAD-01',
    summary: 'Cross-threaded collars from Forge Alpha', containment: '2 units held', assignee: 'QA Lead'
  })
  reject({ type: 'qmNcrUpdate', ncrId, status: 'closed', rootCause: 'Tool wear', correctiveAction: '' }, /root cause and corrective action/)
  send({ type: 'qmNcrUpdate', ncrId, status: 'investigating', rootCause: 'Worn die on lathe #3' })
  send({
    type: 'qmNcrUpdate', ncrId, status: 'closed',
    rootCause: 'Worn die on lathe #3',
    correctiveAction: 'Die replaced and gauge checked every 50 parts'
  })
  reject({ type: 'qmNcrUpdate', ncrId, status: 'open', rootCause: 'Reopen' }, /Closed NCRs cannot be modified/)

  const d = read()
  assert.equal(d.qmNcrs[0].ncrCode, 'NCR-0001')
  assert.equal(d.qmNcrs[0].status, 'closed')
  assert.ok(d.qmNcrs[0].closedAt)

  const scores = supplierQualityScore(d.qmLots, d.qmNcrs)
  assert.equal(scores.length, 1)
  assert.equal(scores[0].supplier, 'Forge Alpha')
  assert.equal(scores[0].acceptRate, 50)
  assert.equal(scores[0].openNcrs, 0)

  assert.equal(formatMeasure(10250, 'mm'), '10.25 mm')
  assert.equal(formatMeasure(10000), '10')
  assert.equal(evaluateSpec({ kind: 'numeric', minVal: 9800, maxVal: 10200 }, 10050), true)
  assert.equal(evaluateSpec({ kind: 'numeric', minVal: 9800, maxVal: 10200 }, 10300), false)
  assert.equal(evaluateSpec({ kind: 'pass_fail' }, null, true), true)
})
