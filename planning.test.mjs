import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, schemaVersion, state } from './ledger.mjs'
import { planSchemaVersion, verifyPlanning } from './planning.mjs'
import { monthSeq, statisticalForecast, buildMpsGrid } from './web/planning.js'

const mem = () => {
  const db = new DatabaseSync(':memory:')
  init(db)
  return db
}

test('statisticalForecast models, best_fit accuracy scoring and buildMpsGrid period consumption/ATP', () => {
  assert.deepEqual(monthSeq('2026-11', 3), ['2026-11', '2026-12', '2027-01'])

  const trendHist = [10, 20, 30, 40]
  const lin = statisticalForecast(trendHist, 'linear_trend', 2)
  assert.deepEqual(lin.forecast, [50, 60])

  const best = statisticalForecast(trendHist, 'best_fit', 2)
  assert.equal(best.modelUsed, 'linear_trend')
  assert.deepEqual(best.forecast, [50, 60])
  assert.equal(best.mad, 0)
  assert.equal(best.mapeBps, 0)

  const grid = buildMpsGrid({
    periods: ['2027-01', '2027-02', '2027-03'],
    onHand: 15,
    safetyStock: 5,
    forecastByPeriod: { '2027-01': 20, '2027-02': 20, '2027-03': 20 },
    actualDemandByPeriod: { '2027-01': 12, '2027-02': 5, '2027-03': 0 },
    scheduledReceiptsByPeriod: { '2027-01': 10 },
    plannedReceiptsByPeriod: { '2027-02': 25 },
    consumptionMode: 'period'
  })
  // Period 1: opening 15 + sched 10 - gross max(20,12)=20 => POH 5; ATP(bucket0) = 15 + 10 - 12 = 13 (next receipt is in period 2)
  assert.equal(grid.rows[0].consumed, 12)
  assert.equal(grid.rows[0].unconsumed, 8)
  assert.equal(grid.rows[0].projectedOnHand, 5)
  assert.equal(grid.rows[0].netShortage, 0)
  assert.equal(grid.rows[0].atp, 13)
  // Period 2: opening 5 + planned 25 - gross max(20,5)=20 => POH 10; ATP = 25 - (5 + 0) = 20
  assert.equal(grid.rows[1].projectedOnHand, 10)
  assert.equal(grid.rows[1].atp, 20)
  // Period 3: opening 10 + 0 - 20 => POH -10; safetyStock 5 => shortage 15
  assert.equal(grid.rows[2].projectedOnHand, -10)
  assert.equal(grid.rows[2].netShortage, 15)
  assert.equal(grid.summary.shortagePeriods, 1)
})

test('forecast generation from sales history, manual override preservation, plan activation and PO/WO conversion', () => {
  const db = mem()
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
  assert.ok(schemaVersion>=planSchemaVersion)
  const entityId = post(db, { type: 'entity', name: 'SummitMpsCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  send('modules', { enabled: ['purchasing', 'sales', 'warehouse', 'finance', 'manufacturing', 'planning'] })

  const rotor = send('item', { sku: 'ROT-1', name: 'Rotor', supplier: 'Mills', qty: 40, min: 5, target: 50, pack: 1, cost: 200, price: 400, leadDays: 7, postingDate: '2026-07-01' })
  const motor = send('item', { sku: 'MOT-1', name: 'Motor', supplier: 'Int', qty: 100, min: 10, target: 120, pack: 1, cost: 800, price: 1800, leadDays: 5, postingDate: '2026-07-01' })
  send('bom', { itemId: motor, postingDate: '2026-07-05', reason: 'Standard Motor', lines: [{ itemId: rotor, qty: 2 }] })

  // Seed increasing monthly historical sales across Aug-Nov 2026
  send('sale', { itemId: motor, qty: 10, party: 'CustA', postingDate: '2026-08-10' })
  send('sale', { itemId: motor, qty: 15, party: 'CustA', postingDate: '2026-09-10' })
  send('sale', { itemId: motor, qty: 20, party: 'CustA', postingDate: '2026-10-10' })
  send('sale', { itemId: motor, qty: 25, party: 'CustA', postingDate: '2026-11-10' })

  const planA = send('forecastCreate', { name: 'Initial 2027 Plan', method: 'linear_trend', startMonth: '2027-01', horizonMonths: 3, consumptionMode: 'period' })
  const planB = send('forecastCreate', { name: 'Revised 2027 Plan', method: 'best_fit', startMonth: '2027-01', horizonMonths: 3, consumptionMode: 'period' })

  send('forecastGenerate', { planId: planB, itemIds: [motor, rotor] })
  // Manual override on 2027-01 should survive subsequent regenerate when overwriteOverrides is false
  send('forecastOverride', { planId: planB, itemId: motor, period: '2027-01', overrideQty: 99, notes: 'Promo launch' })
  send('forecastGenerate', { planId: planB, itemIds: [motor], overwriteOverrides: false })

  const fcLine = state(db).forecastLines.find(l => l.planId === planB && l.itemId === motor && l.period === '2027-01')
  assert.equal(fcLine.statQty, 30) // trend [10,15,20,25] -> 30
  assert.equal(fcLine.overrideQty, 99)
  assert.equal(fcLine.effectiveQty, 99)

  // Activate planA then planB -> planA automatically archived
  send('forecastPublish', { planId: planA, status: 'active' })
  send('forecastPublish', { planId: planB, status: 'active' })
  const plansNow = state(db).forecastPlans
  assert.equal(plansNow.find(p => p.id === planA).status, 'archived')
  assert.equal(plansNow.find(p => p.id === planB).status, 'active')

  // Create, firm & convert planned Work Order + planned Purchase Order
  const pwo = send('planOrderCreate', { planId: planB, itemId: motor, orderKind: 'work', qty: 30, dueDate: '2027-01-20', notes: 'January promo run' })
  const ppo = send('planOrderCreate', { planId: planB, itemId: rotor, orderKind: 'purchase', qty: 60, dueDate: '2027-01-10' })
  send('planOrderFirm', { plannedOrderId: pwo, qty: 35, dueDate: '2027-01-22' })
  send('planOrderConvert', { plannedOrderId: pwo, postingDate: '2026-12-10' })
  send('planOrderConvert', { plannedOrderId: ppo, postingDate: '2026-12-10' })

  // Converted order cannot be cancelled
  assert.throws(() => send('planOrderCancel', { plannedOrderId: pwo, reason: 'No' }), /cannot be cancelled/)

  const d = state(db)
  const relWo = d.plannedOrders.find(o => o.id === pwo)
  const relPo = d.plannedOrders.find(o => o.id === ppo)
  assert.equal(relWo.status, 'converted')
  assert.ok(d.events.some(e => e.id === relWo.targetWorkEventId && e.type === 'workOrder' && e.qty === 35))
  assert.equal(relPo.status, 'converted')
  assert.ok(d.orders.some(o => o.id === relPo.targetOrderId && o.itemId === rotor && o.qty === 60))

  verifyPlanning(db, planSchemaVersion)
})

test('planning module gating blocks writes when disabled in modules configuration', () => {
  const db = mem()
  const entityId = post(db, { type: 'entity', name: 'PlnGateCo' })
  post(db, { entityId, type: 'modules', enabled: ['purchasing', 'sales', 'warehouse', 'finance'] })
  assert.throws(() => post(db, { entityId, type: 'forecastCreate', name: 'Blocked', startMonth: '2027-01' }), /workflow is off/i)
  assert.throws(() => post(db, { entityId, type: 'planOrderCreate', itemId: 1, orderKind: 'purchase', qty: 1, dueDate: '2027-01-05' }), /workflow is off/i)
})
