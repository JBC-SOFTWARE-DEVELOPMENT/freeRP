import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { init, post, state } from './ledger.mjs'
import { isEnabled } from './modules.mjs'
import { verifyProduction } from './production.mjs'
import { statements } from './web/statements.js'
import { canBuild, effectiveSchedule, laborCost, materialPlan, mrpPlan, pickList, scheduleLoad, shiftDay, workSummary } from './web/production.js'

const ALL_MODULES = ['purchasing', 'warehouse', 'sales', 'jobs', 'finance', 'manufacturing']

function setup(t, name = 'Factory') {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name })
  const send = (type, fields = {}) => post(db, { entityId, type, postingDate: '2025-01-10', reason: 'Build test', ...fields })
  const read = () => state(db)
  const balance = account => read().lines.filter(l => l.account === account).reduce((n, l) => n + l.debit - l.credit, 0)
  return { db, entityId, send, read, balance }
}

test('pure production helpers calculate labor, pick lists, build capacity and material plans', () => {
  assert.equal(laborCost(45, 4000), 3000)
  assert.equal(laborCost(1, 100), 2)
  assert.equal(laborCost(0, 0), 0)
  assert.equal(laborCost(1, 1), 0)
  assert.equal(shiftDay('', 1), '')
  assert.equal(shiftDay('not-a-date', 1), '')

  const stock = [
    { itemId: 10, binId: 1, lot: 'L1', serial: '', qty: 5, reserved: 2 },
    { itemId: 10, binId: 2, lot: 'L2', serial: '', qty: 4, reserved: 0 },
    { itemId: 11, binId: 1, lot: '', serial: 'S1', qty: 1, reserved: 0 },
    { itemId: 11, binId: 1, lot: '', serial: 'S2', qty: 1, reserved: 1 }
  ]
  const parts = [{ itemId: 10, qty: 3 }, { itemId: 11, qty: 1 }]
  assert.equal(canBuild([], stock), 0)
  assert.equal(canBuild(parts, stock), 1)

  const ok = pickList(parts, 1, stock)
  assert.deepEqual(ok, {
    picks: [
      { itemId: 10, binId: 1, lot: 'L1', serial: '', qty: 3 },
      { itemId: 11, binId: 1, lot: '', serial: 'S1', qty: 1 }
    ],
    missing: []
  })
  const short = pickList(parts, 3, stock)
  assert.deepEqual(short.missing, [
    { itemId: 10, needed: 9, available: 7, short: 2 },
    { itemId: 11, needed: 3, available: 1, short: 2 }
  ])

  assert.equal(workSummary([]).status, 'Planned')
  const wipSum = workSummary([{ type: 'buildIssue', amount: 500 }, { type: 'workCost', amount: 250 }])
  assert.deepEqual(wipSum, { material: 500, added: 250, finished: null, cancelled: null, status: 'In progress', wip: 750, variance: 0 })
  const doneSum = workSummary([
    { type: 'buildIssue', amount: 500 }, { type: 'workCost', amount: 250 }, { type: 'finishWork', amount: 700 }
  ])
  assert.equal(doneSum.status, 'Completed')
  assert.equal(doneSum.wip, 0)
  assert.equal(doneSum.variance, 50)

  const items = [{ id: 10, sku: 'B-10', onOrder: 4 }, { id: 11, sku: 'A-11', onOrder: 0 }]
  const plan = materialPlan(
    [
      { id: 2, bomId: 9, qty: 2, due: '2025-01-20', status: 'Planned' },
      { id: 1, bomId: 9, qty: 1, due: '2025-01-12', status: 'Planned' },
      { id: 3, bomId: 9, qty: 5, due: '2025-01-11', status: 'In progress' }
    ],
    new Map([[9, parts]]),
    stock,
    items
  )
  assert.deepEqual(plan.map(r => [r.itemId, r.needed, r.available, r.onOrder, r.short]), [
    [11, 3, 1, 0, 2],
    [10, 9, 7, 4, 2]
  ])
  assert.deepEqual(plan[0].orders.map(o => o.workOrderId), [1, 2])
})

test('standard, fifo, average and serialized manufacturing lifecycles balance WIP, variances and statements', t => {
  const { db, entityId, send, read, balance } = setup(t)
  send('modules', { enabled: ALL_MODULES })
  const bin2 = send('bin', { warehouse: 'Main', name: 'Assembly' })
  const steel = send('item', { sku: 'STL', name: 'Steel plate', supplier: 'Mill', qty: 10, min: 2, target: 10, pack: 1, cost: 300, price: 600, costing: 'fifo' })
  const bolt = send('item', { sku: 'BLT', name: 'Bolt', supplier: 'Fastener', qty: 10, min: 2, target: 10, pack: 1, cost: 50, price: 100 })
  const motor = send('item', { sku: 'MTR', name: 'Motor', supplier: 'Electro', qty: 0, min: 1, target: 4, pack: 1, cost: 2000, price: 3500, serialized: true })
  const orderM = send('order', { itemId: motor, qty: 2 })
  send('receive', { orderId: orderM, qty: 1, serial: 'M-01' })
  send('receive', { orderId: orderM, qty: 1, serial: 'M-02' })

  const pumpStd = send('item', { sku: 'PMP-S', name: 'Standard pump', supplier: 'In-house', qty: 0, min: 1, target: 5, pack: 1, cost: 1000, price: 2000 })
  const pumpAvg = send('item', { sku: 'PMP-A', name: 'Average pump', supplier: 'In-house', qty: 0, min: 1, target: 5, pack: 1, cost: 1000, price: 2000, costing: 'average' })
  const unitSer = send('item', { sku: 'UNT-Z', name: 'Serialized unit', supplier: 'In-house', qty: 0, min: 1, target: 2, pack: 1, cost: 2500, price: 4000, costing: 'fifo', serialized: true })

  // Standard costing build: 2 units -> unfavorable variance (WIP 1950 vs std 2000? wait: 2*(300+100)=800 + 1500 = 2300 > 2000)
  const bomStd = send('bom', { itemId: pumpStd, lines: [{ itemId: steel, qty: 1 }, { itemId: bolt, qty: 2 }] })
  const wo1 = send('workOrder', { eventId: bomStd, qty: 2, due: '2025-01-15', project: 'Batch 1', department: 'Shop' })
  send('startWork', { eventId: wo1 })
  // Material cost = 2*300 + 4*50 = 800
  assert.equal(balance('Work in progress'), 800)

  assert.throws(() => send('workCost', { eventId: wo1, minutes: 0, rate: 0, overhead: 0 }), { status: 400 })
  assert.throws(() => send('workCost', { eventId: wo1, minutes: 0, rate: 1000, overhead: 0 }), { status: 400 })
  assert.throws(() => send('workCost', { eventId: wo1, minutes: 1, rate: 1, overhead: 0 }), { status: 400 })

  // Labor only (45m @ $20/hr = $15.00), then overhead only ($1.00? Wait: $1500 total -> 1500 + 200 = 1700)
  send('workCost', { eventId: wo1, minutes: 45, rate: 2000, overhead: 0, person: 'Lee' })
  send('workCost', { eventId: wo1, minutes: 0, rate: 0, overhead: 200, person: 'Lee' })
  assert.equal(balance('Work in progress'), 800 + 1500 + 200)

  // Balance Sheet reflects WIP while In progress
  const mid = statements(read(), entityId, '2025-01')
  assert.equal(mid.trial.find(a => a.name === 'Work in progress').balance, 2500)
  assert.equal(mid.assets, mid.liabilities + mid.equity)

  send('finishWork', { eventId: wo1, binId: bin2, lot: 'B1' })
  // Unfavorable variance: WIP 2500 vs std 2000 -> variance +500 debit
  assert.equal(balance('Work in progress'), 0)
  assert.equal(balance('Production variance'), 500)
  assert.equal(balance('Applied labor'), -1500)
  assert.equal(balance('Applied overhead'), -200)

  // Favorable variance build: 1 unit, material 400, no extra cost -> WIP 400 vs std 1000 -> variance -600 credit
  const wo2 = send('workOrder', { eventId: bomStd, qty: 1, due: '2025-01-16' })
  send('startWork', { eventId: wo2 })
  send('finishWork', { eventId: wo2, lot: 'B2' })
  assert.equal(balance('Production variance'), -100)

  // Moving average build + serialized finished unit
  const bomAvg = send('bom', { itemId: pumpAvg, lines: [{ itemId: steel, qty: 1 }, { itemId: bolt, qty: 1 }] })
  const woAvg = send('workOrder', { eventId: bomAvg, qty: 2, due: '2025-01-18' })
  send('startWork', { eventId: woAvg })
  send('workCost', { eventId: woAvg, minutes: 30, rate: 1000, overhead: 100 })
  send('finishWork', { eventId: woAvg, binId: bin2 })
  // Avg WIP = 2*300 + 2*50 + 500 + 100 = 1300
  assert.equal(read().items.find(i => i.id === pumpAvg).value, 1300)

  const bomSer = send('bom', { itemId: unitSer, lines: [{ itemId: motor, qty: 1 }, { itemId: bolt, qty: 1 }] })
  assert.throws(() => send('workOrder', { eventId: bomSer, qty: 2, due: '2025-01-20' }), /serialized/)
  const woSer = send('workOrder', { eventId: bomSer, qty: 1, due: '2025-01-20' })
  send('startWork', { eventId: woSer })
  assert.throws(() => send('finishWork', { eventId: woSer, serial: '' }), /serial/)
  send('finishWork', { eventId: woSer, serial: 'U-100' })
  const woSer2 = send('workOrder', { eventId: bomSer, qty: 1, due: '2025-01-21' })
  send('startWork', { eventId: woSer2 })
  assert.throws(() => send('finishWork', { eventId: woSer2, serial: 'U-100' }), /already in stock/)
  send('finishWork', { eventId: woSer2, serial: 'U-101' })

  const end = statements(read(), entityId, '2025-01')
  assert.equal(end.assets, end.liabilities + end.equity)
  assert.equal(end.trial.reduce((s, a) => s + a.debit - a.credit, 0), 0)
  assert.deepEqual(end.flows, [
    { key: 'operating', inflow: 0, outflow: 0, net: 0 },
    { key: 'investing', inflow: 0, outflow: 0, net: 0 },
    { key: 'financing', inflow: 0, outflow: 0, net: 0 },
    { key: 'review', inflow: 0, outflow: 0, net: 0 }
  ])
  verifyProduction(db)
})

test('sales reservations block startWork and cancelling planned, in-progress and completed orders restores stock and values', t => {
  const { db, send, read, balance } = setup(t)
  send('modules', { enabled: ALL_MODULES })
  const bin2 = send('bin', { warehouse: 'Main', name: 'Bay 2' })
  const part = send('item', { sku: 'CMP', name: 'Component', supplier: 'V', qty: 0, min: 1, target: 10, pack: 1, cost: 100, price: 200, costing: 'fifo' })
  const ord1 = send('order', { itemId: part, qty: 3 })
  send('receive', { orderId: ord1, qty: 3, lot: 'L1', freight: 30 }) // 3 units @ 110 = 330
  const quote = send('estimate', { itemId: part, qty: 2, party: 'Cust' })
  const res = send('reserve', { eventId: quote, lot: 'L1' })

  const finished = send('item', { sku: 'FIN', name: 'Finished', supplier: 'S', qty: 0, min: 1, target: 5, pack: 1, cost: 500, price: 900, costing: 'average' })
  const bom = send('bom', { itemId: finished, lines: [{ itemId: part, qty: 2 }] })
  const woPlan = send('workOrder', { eventId: bom, qty: 1, due: '2025-01-12' })

  // Only 1 unit unreserved; starting should fail.
  assert.throws(() => send('startWork', { eventId: woPlan }), /Not enough unreserved stock/)
  // Cancel planned work order
  send('cancelWork', { eventId: woPlan, reason: 'Cancelled plan' })
  assert.throws(() => send('startWork', { eventId: woPlan }), /planned work order/)
  assert.throws(() => send('cancelWork', { eventId: woPlan }), /already cancelled/)

  send('release', { eventId: res, reason: 'Released for build' })

  // In-progress cancellation restores FIFO layer and zeroes WIP/labor/overhead
  const woMid = send('workOrder', { eventId: bom, qty: 1, due: '2025-01-15' })
  send('startWork', { eventId: woMid })
  send('workCost', { eventId: woMid, minutes: 30, rate: 2000, overhead: 50, person: 'Sam' })
  assert.equal(balance('Work in progress'), 220 + 1050)
  send('cancelWork', { eventId: woMid, reason: 'Scrapped build' })
  assert.equal(balance('Work in progress'), 0)
  assert.equal(balance('Applied labor'), 0)
  assert.equal(balance('Applied overhead'), 0)
  assert.equal(read().items.find(i => i.id === part).qty, 3)
  assert.equal(read().items.find(i => i.id === part).value, 330)

  // Completed cancellation on moving average even after another receipt into the same bin
  const woDone = send('workOrder', { eventId: bom, qty: 1, due: '2025-01-15' })
  send('startWork', { eventId: woDone })
  send('workCost', { eventId: woDone, minutes: 30, rate: 2000, overhead: 100 })
  send('finishWork', { eventId: woDone, binId: bin2, lot: 'F1' }) // value = 220 + 1100 = 1320
  const poFin = send('order', { itemId: finished, qty: 1 })
  send('receive', { orderId: poFin, qty: 1, binId: bin2, lot: 'F1' }) // +500 -> avg pool 1820 / 2 = 910 each
  // Cancellation succeeds because finished stock hasn't left and restores exact 1320!
  send('cancelWork', { eventId: woDone, reason: 'Undo completed build' })
  assert.equal(balance('Work in progress'), 0)
  assert.equal(balance('Applied labor'), 0)
  assert.equal(balance('Applied overhead'), 0)
  assert.equal(read().items.find(i => i.id === finished).qty, 1)
  assert.equal(read().items.find(i => i.id === finished).value, 500)
  assert.equal(read().items.find(i => i.id === part).value, 330)

  // Completed cancellation is blocked if finished stock is sold, transferred, or reserved
  const woSold = send('workOrder', { eventId: bom, qty: 1, due: '2025-01-15' })
  send('startWork', { eventId: woSold })
  send('finishWork', { eventId: woSold, lot: 'S1' })
  send('sale', { itemId: finished, qty: 1, lot: 'S1', party: 'Buyer' })
  assert.throws(() => send('cancelWork', { eventId: woSold }), /Finished stock has moved/)

  const ord2 = send('order', { itemId: part, qty: 4 })
  send('receive', { orderId: ord2, qty: 4, lot: 'L1' })
  const woXfer = send('workOrder', { eventId: bom, qty: 1, due: '2025-01-15' })
  send('startWork', { eventId: woXfer })
  send('finishWork', { eventId: woXfer, lot: 'X1' })
  send('transfer', { itemId: finished, qty: 1, lot: 'X1', toBinId: bin2, reason: 'Moved' })
  assert.throws(() => send('cancelWork', { eventId: woXfer }), /Finished stock has moved/)

  const woRes = send('workOrder', { eventId: bom, qty: 1, due: '2025-01-15' })
  send('startWork', { eventId: woRes })
  send('finishWork', { eventId: woRes, lot: 'R1' })
  const q2 = send('estimate', { itemId: finished, qty: 1, party: 'Buyer' })
  send('reserve', { eventId: q2, lot: 'R1' })
  assert.throws(() => send('cancelWork', { eventId: woRes }), /reserved/)

  verifyProduction(db)
})

test('modules, posting dates, period locks, account collisions and cross-company checks enforce boundaries', t => {
  const { db, entityId, send, read } = setup(t)
  const comp = send('item', { sku: 'C1', name: 'Comp', supplier: 'S', qty: 10, min: 1, target: 5, pack: 1, cost: 100, price: 200 })
  const prod = send('item', { sku: 'P1', name: 'Prod', supplier: 'S', qty: 0, min: 1, target: 5, pack: 1, cost: 300, price: 500 })

  // Off by default
  assert.equal(isEnabled(db, entityId, 'manufacturing'), false)
  assert.throws(() => send('bom', { itemId: prod, lines: [{ itemId: comp, qty: 1 }] }), /workflow is off/)

  // Pre-existing 'Work in progress' account forces 'Work in progress 2'
  send('account', { name: 'Work in progress', kind: 'expense' })
  send('modules', { enabled: ALL_MODULES })
  assert.equal(isEnabled(db, entityId, 'manufacturing'), true)

  const bom = send('bom', { itemId: prod, postingDate: '2025-01-05', lines: [{ itemId: comp, qty: 1 }] })
  assert.equal(read().accounts.some(a => a.name === 'Work in progress 2' && a.productionRole === 'wip' && a.controlled), true)

  // Manual journal and budget rejected on production accounts
  assert.throws(() => send('journal', {
    lines: [{ account: 'Work in progress 2', debit: 100 }, { account: 'Cash', credit: 100 }]
  }), /manual account|Account/)
  assert.throws(() => send('budget', { account: 'Applied labor', month: '2025-01', amount: 1000 }), /income or expense/)

  // Independent work orders sharing the same BOM can post in any date order relative to each other,
  // and later stock movements on prod do not block new BOMs or work orders.
  const woLate = send('workOrder', { eventId: bom, postingDate: '2025-01-20', due: '2025-01-25', qty: 1 })
  send('startWork', { eventId: woLate, postingDate: '2025-01-20' })
  send('finishWork', { eventId: woLate, postingDate: '2025-01-21' })
  const woEarly = send('workOrder', { eventId: bom, postingDate: '2025-01-10', due: '2025-01-12', qty: 1 })
  send('bom', { itemId: prod, postingDate: '2025-01-12', lines: [{ itemId: comp, qty: 2 }] })

  // Due < postingDate, future date, out-of-order steps, closed period
  assert.throws(() => send('workOrder', { eventId: bom, postingDate: '2025-01-10', due: '2025-01-09', qty: 1 }), /due date/)
  assert.throws(() => send('workOrder', { eventId: bom, postingDate: '2999-01-01', due: '2999-01-02', qty: 1 }), /today or an earlier/)
  assert.throws(() => send('startWork', { eventId: woEarly, postingDate: '2025-01-09' }), /later posting date/)

  // Cross-company rejection
  const other = post(db, { type: 'entity', name: 'Other' })
  post(db, { entityId: other, type: 'modules', enabled: ALL_MODULES })
  assert.throws(() => post(db, { entityId: other, type: 'bom', itemId: prod, reason: 'X', lines: [{ itemId: comp, qty: 1 }] }), /company/)
  assert.throws(() => post(db, { entityId: other, type: 'workOrder', eventId: bom, qty: 1, due: '2025-01-20', reason: 'X' }), /valid bill/)

  // Disable manufacturing: blocks new work, allows cancelWork and period close
  send('modules', { enabled: ['purchasing', 'warehouse', 'sales', 'jobs', 'finance'] })
  assert.throws(() => send('workOrder', { eventId: bom, qty: 1, due: '2025-01-20' }), /workflow is off/)
  assert.throws(() => send('startWork', { eventId: woEarly }), /workflow is off/)
  send('cancelWork', { eventId: woEarly, postingDate: '2025-01-12', reason: 'Closed down' })

  send('close', { through: '2025-01-31', postingDate: '2025-02-01', reason: 'Month end' })
  send('modules', { enabled: ALL_MODULES })
  assert.throws(() => send('workOrder', { eventId: bom, postingDate: '2025-01-15', due: '2025-01-16', qty: 1 }), /closed/)
  verifyProduction(db)
})

test('server API enforces owner-only manufacturing permissions and records signed-in operator', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-prod-srv-'))
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, FREERP_HOME: dir, PORT: '0' }, windowsHide: true
  })
  t.after(async () => {
    if (child.exitCode === null && child.kill()) await once(child, 'exit')
    rmSync(dir, { recursive: true, force: true })
  })
  const [output] = await once(child.stdout, 'data')
  const base = output.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0] + 'api/v1/'
  const client = () => {
    const headers = { 'X-freeRP': '1', 'Content-Type': 'application/json' }
    async function call(path, body, expected = 200, extra = {}) {
      const response = await fetch(base + path, { headers: { ...headers, ...extra }, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined })
      const cookie = response.headers.get('set-cookie')
      if (cookie) headers.Cookie = cookie.split(';')[0]
      const result = await response.json()
      assert.ok([expected].flat().includes(response.status), typeof result === 'string' ? result : path)
      if (result?.actor) headers['X-freeRP-Session'] = result.actor.nonce
      return { result, etag: response.headers.get('etag') }
    }
    const auth = async (cmd, status) => (await call('session', cmd, status)).result
    const send = async (cmd, status = 201) => {
      const { etag } = await call('books')
      return (await call('books', cmd, status, { 'If-Match': etag, 'Idempotency-Key': randomUUID() })).result
    }
    return { call, auth, send }
  }

  const owner = client()
  await owner.auth({ type: 'setup', login: 'owner', password: randomUUID(), code: readFileSync(join(dir, 'setup-code.txt'), 'utf8') })
  await owner.auth()
  const { id: entityId } = await owner.send({ type: 'entity', name: 'Shop' })
  await owner.send({ type: 'modules', entityId, enabled: ALL_MODULES })
  const { id: cId } = await owner.send({ type: 'item', entityId, sku: 'A', name: 'Part A', supplier: 'S', qty: 5, min: 1, target: 5, pack: 1, cost: 100, price: 200 })
  const { id: pId } = await owner.send({ type: 'item', entityId, sku: 'B', name: 'Assembly B', supplier: 'S', qty: 0, min: 1, target: 5, pack: 1, cost: 300, price: 500 })
  const { id: bomId } = await owner.send({ type: 'bom', entityId, reason: 'Rev 1', lines: [{ itemId: cId, qty: 2 }], itemId: pId })
  const { id: woId } = await owner.send({ type: 'workOrder', entityId, eventId: bomId, qty: 1, due: new Date().toISOString().slice(0, 10), reason: 'WO 1' })

  const buyer = client()
  const { temporary } = await owner.auth({ type: 'invite', role: 'buyer', login: 'buyer1', entityId, department: '' })
  await buyer.auth({ type: 'login', login: 'buyer1', password: temporary })
  await buyer.auth()
  const newPass = randomUUID()
  await buyer.auth({ type: 'password', previous: temporary, password: newPass })
  await buyer.auth()

  for (const cmd of [
    { type: 'bom', entityId, itemId: pId, reason: 'X', lines: [{ itemId: cId, qty: 1 }] },
    { type: 'workOrder', entityId, eventId: bomId, qty: 1, due: '2026-12-20', reason: 'X' },
    { type: 'startWork', entityId, eventId: woId, reason: 'X' },
    { type: 'cancelWork', entityId, eventId: woId, reason: 'X' }
  ]) {
    await buyer.send(cmd, 403)
  }

  await owner.send({ type: 'startWork', entityId, eventId: woId, reason: 'Start' })
  await owner.send({ type: 'workCost', entityId, eventId: woId, minutes: 30, rate: 2000, overhead: 50, reason: 'Labor' })
  await owner.send({ type: 'finishWork', entityId, eventId: woId, reason: 'Done' })
  const books = (await owner.call('books')).result
  assert.ok(books.events.some(e => e.type === 'finishWork' && e.operator === 'owner'))

  // Schema 13 HTTP permissions, operator tracking on workPlans, and MRP requisition
  await buyer.send({ type: 'station', entityId, name: 'Bench', dailyMinutes: 240 }, 403)
  await buyer.send({ type: 'rescheduleWork', entityId, eventId: woId, plannedStart: '2026-12-13', due: '2026-12-14', plannedMinutes: 60, reason: 'X' }, 403)

  const { id: stationId } = await owner.send({ type: 'station', entityId, name: 'Bench', dailyMinutes: 240 })
  const today = new Date().toISOString().slice(0, 10)
  const tomorrow = shiftDay(today, 1)
  const { id: wo2 } = await owner.send({
    type: 'workOrder', entityId, eventId: bomId, qty: 2, due: tomorrow,
    stationId, plannedStart: today, plannedMinutes: 120, reason: 'Scheduled build'
  })
  await owner.send({
    type: 'rescheduleWork', entityId, eventId: wo2, stationId, plannedStart: tomorrow, due: tomorrow, plannedMinutes: 180, reason: 'Move to tomorrow'
  })
  const booksAfter = (await owner.call('books')).result
  const plans = booksAfter.workPlans.filter(p => p.workId === wo2)
  assert.equal(plans.length, 2)
  assert.ok(plans.every(p => p.operator === 'owner'))

  await owner.send({
    type: 'requisition', entityId, needed: tomorrow, reason: 'MRP shortages',
    lines: [{ itemId: cId, qty: 4 }]
  })
  const finalBooks = (await owner.call('books')).result
  assert.equal(finalBooks.requisitions.length, 1)
})

test('multi-level BOM cycles, time-phased MRP, station capacity and rescheduling rules', t => {
  const { db, entityId, send, read } = setup(t, 'MRP Works')
  send('modules', { enabled: ALL_MODULES })

  const raw = send('item', { sku: 'RAW', name: 'Raw steel', supplier: 'Mill', qty: 3, min: 1, target: 10, pack: 5, leadDays: 4, cost: 100, price: 200 })
  const bolt = send('item', { sku: 'BLT', name: 'Bolt', supplier: 'Fast', qty: 10, min: 1, target: 10, pack: 1, leadDays: 2, cost: 20, price: 50 })
  const sub = send('item', { sku: 'SUB', name: 'Sub-frame', supplier: 'In-house', qty: 1, min: 0, target: 5, pack: 1, leadDays: 2, cost: 250, price: 400 })
  const mid = send('item', { sku: 'MID', name: 'Mid assembly', supplier: 'In-house', qty: 0, min: 0, target: 5, pack: 1, leadDays: 1, cost: 400, price: 600 })
  const fg = send('item', { sku: 'FG', name: 'Final unit', supplier: 'In-house', qty: 0, min: 0, target: 5, pack: 1, leadDays: 1, cost: 600, price: 1000 })

  const bomSub2 = send('bom', { itemId: sub, lines: [{ itemId: raw, qty: 2 }, { itemId: bolt, qty: 2 }] })
  const bomMid = send('bom', { itemId: mid, lines: [{ itemId: sub, qty: 1 }] })
  send('bom', { itemId: fg, lines: [{ itemId: mid, qty: 1 }] })

  // 2-node and 3-node cycle rejection
  assert.throws(() => send('bom', { itemId: raw, lines: [{ itemId: sub, qty: 1 }] }), /circular|another bill/)
  assert.throws(() => send('bom', { itemId: raw, lines: [{ itemId: fg, qty: 1 }] }), /circular|another bill/)

  // Revising a BOM to drop a link allows the reverse BOM without a false cycle
  const cycA = send('item', { sku: 'CA', name: 'Cyc A', supplier: 'S', qty: 0, min: 0, target: 1, pack: 1, cost: 10, price: 20 })
  const cycB = send('item', { sku: 'CB', name: 'Cyc B', supplier: 'S', qty: 0, min: 0, target: 1, pack: 1, cost: 10, price: 20 })
  send('bom', { itemId: cycA, lines: [{ itemId: cycB, qty: 1 }] })
  assert.throws(() => send('bom', { itemId: cycB, lines: [{ itemId: cycA, qty: 1 }] }), /another bill/)
  send('bom', { itemId: cycA, lines: [{ itemId: bolt, qty: 1 }], reason: 'Drop cycB' })
  send('bom', { itemId: cycB, lines: [{ itemId: cycA, qty: 1 }], reason: 'Now acyclic' })

  const bomFg = send('bom', { itemId: fg, lines: [{ itemId: sub, qty: 2 }] })

  // Work stations & validation
  const s1 = send('station', { name: 'Assembly', dailyMinutes: 120 })
  assert.throws(() => send('station', { name: 'assembly', dailyMinutes: 60 }), /already exists/)
  assert.throws(() => send('station', { name: 'Bad', dailyMinutes: 0 }), /capacity/)
  assert.throws(() => send('station', { name: 'Bad', dailyMinutes: 1441 }), /capacity/)
  const other = post(db, { type: 'entity', name: 'Branch' })
  post(db, { entityId: other, type: 'modules', enabled: ALL_MODULES })
  assert.throws(() => send('workOrder', { eventId: bomFg, qty: 1, due: '2025-01-15', stationId: post(db, { entityId: other, type: 'station', name: 'Assembly', dailyMinutes: 60 }) }), /station/)

  // Plan 2 overlapping WOs on Assembly (120 min/day capacity):
  // wo1: 2 FG (needs 4 Sub, 1 in stock -> 3 short -> 6 Raw, 6 Bolt; 100 min on 2025-01-15)
  // wo2: 1 Sub (needs 2 Raw, 2 Bolt; supplies 1 Sub on 2025-01-18; 100 min across 2025-01-15..2025-01-16 -> 50/day)
  // Total on 2025-01-15 = 100 + 50 = 150 > 120 (Overloaded!)
  const wo1 = send('workOrder', {
    eventId: bomFg, qty: 2, postingDate: '2025-01-10', plannedStart: '2025-01-15', due: '2025-01-15',
    stationId: s1, plannedMinutes: 100, reason: 'FG batch'
  })
  const wo2 = send('workOrder', {
    eventId: bomSub2, qty: 1, postingDate: '2025-01-10', plannedStart: '2025-01-15', due: '2025-01-16',
    stationId: s1, plannedMinutes: 100, reason: 'Sub batch'
  })
  // Purchase order for 4 Raw arriving late (2025-01-20 > 2025-01-13)
  send('purchase', {
    postingDate: '2025-01-10', promised: '2025-01-20',
    lines: [{ itemId: raw, qty: 4 }]
  })

  const snap = read()
  const scoped = r => r.entityId === entityId
  const dueByWork = new Map(snap.workDates.map(d => [d.workId, d.due]))
  const wos = snap.events.filter(e => scoped(e) && e.type === 'workOrder').map(w => {
    const sched = effectiveSchedule(w, dueByWork.get(w.id), snap.workPlans)
    return { ...w, ...sched, status: workSummary(snap.events.filter(c => c.sourceId === w.id)).status, schedule: sched }
  })
  const mrp = mrpPlan({
    workOrders: wos,
    boms: snap.events.filter(e => scoped(e) && e.type === 'bom'),
    bomParts: snap.bomParts,
    stock: snap.stock,
    items: snap.items.filter(scoped),
    orders: snap.orders.filter(scoped),
    purchaseOrders: snap.purchaseOrders.filter(scoped),
    today: '2025-01-14'
  })

  const subRow = mrp.rows.find(r => r.itemId === sub)
  assert.equal(subRow.action, 'make')
  assert.equal(subRow.needed, 4)
  assert.equal(subRow.onHand, 1)
  assert.equal(subRow.inProduction, 1)
  assert.equal(subRow.short, 2) // 4 needed - 1 free - 1 planned wo2 = 2 short
  assert.equal(subRow.lateQty, 1) // wo2 due 2025-01-18? Wait: due is 2025-01-16 > 2025-01-15!
  assert.equal(subRow.lateDate, '2025-01-16')

  const rawRow = mrp.rows.find(r => r.itemId === raw)
  assert.equal(rawRow.action, 'buy')
  // wo1 explodes 2 short Sub -> 4 Raw + wo2 explodes 1 Sub -> 2 Raw = 6 Raw total (zero double counting!)
  assert.equal(rawRow.needed, 6)
  assert.equal(rawRow.onHand, 3)
  assert.equal(rawRow.onOrder, 4)
  assert.equal(rawRow.short, 0)
  assert.equal(rawRow.lateQty, 3) // 3 onHand covered first, 3 from 2025-01-20 PO arrive late for 2025-01-13!
  assert.equal(rawRow.lateDate, '2025-01-20')

  const load = scheduleLoad({ workOrders: wos, stations: snap.workStations.filter(scoped), today: '2025-01-16' })
  assert.equal(load.overloadedCount, 1) // 2025-01-15 has 150 > 120
  assert.equal(load.alertsByWorkId.get(wo1), 'Past due') // due 2025-01-15 < 2025-01-16
  assert.equal(load.alertsByWorkId.get(wo2), 'Late start') // Planned start 2025-01-15 < 2025-01-16

  // Check on-schedule overload alert when today <= 2025-01-15
  const loadEarly = scheduleLoad({ workOrders: wos, stations: snap.workStations.filter(scoped), today: '2025-01-14' })
  assert.equal(loadEarly.alertsByWorkId.get(wo1), 'Overloaded')
  assert.equal(loadEarly.alertsByWorkId.get(wo2), 'Overloaded')

  // Reschedule wo2 to 2025-01-16..2025-01-17 -> clears overload!
  assert.throws(() => send('rescheduleWork', { eventId: wo2, stationId: s1, plannedStart: '2025-01-15', due: '2025-01-16', plannedMinutes: 100 }), /Change/)
  assert.throws(() => send('rescheduleWork', { eventId: wo2, stationId: s1, plannedStart: '2025-01-09', due: '2025-01-16', plannedMinutes: 100 }), /between the work order date/)
  send('rescheduleWork', { eventId: wo2, stationId: s1, plannedStart: '2025-01-16', due: '2025-01-17', plannedMinutes: 100, reason: 'Balance load' })

  const snap2 = read()
  assert.equal(snap2.workDates.find(d => d.workId === wo2).due, '2025-01-16') // original due preserved
  assert.equal(snap2.workPlans.filter(p => p.workId === wo2).length, 2)
  const wos2 = snap2.events.filter(e => scoped(e) && e.type === 'workOrder').map(w => {
    const sched = effectiveSchedule(w, dueByWork.get(w.id), snap2.workPlans)
    return { ...w, ...sched, status: workSummary(snap2.events.filter(c => c.sourceId === w.id)).status, schedule: sched }
  })
  const loadClear = scheduleLoad({ workOrders: wos2, stations: snap2.workStations.filter(scoped), today: '2025-01-14' })
  assert.equal(loadClear.overloadedCount, 0)

  // Period close blocks rescheduling work orders in or into the closed period
  send('close', { through: '2025-01-31', postingDate: '2025-02-01', reason: 'Lock Jan' })
  assert.throws(() => send('rescheduleWork', { eventId: wo2, stationId: s1, plannedStart: '2025-02-02', due: '2025-02-03', plannedMinutes: 100 }), /closed/)

  // Completed / cancelled orders cannot be rescheduled
  send('reopen', { postingDate: '2025-02-01', reason: 'Reopen' })
  send('cancelWork', { eventId: wo2, postingDate: '2025-02-01', reason: 'Drop' })
  assert.throws(() => send('rescheduleWork', { eventId: wo2, stationId: s1, plannedStart: '2025-02-02', due: '2025-02-03', plannedMinutes: 100 }), /planned or in-progress/)
  verifyProduction(db)
})

test('mrpPlan explodes unbuilt salesOrders alongside workOrders and computes safety stock + fixed-lot sizing', () => {
  const items = [
    { id: 1, sku: 'ASM-1', name: 'Pump Assembly', unit: 'each', pack: 1, leadDays: 2, min: 0 },
    { id: 2, sku: 'SEAL-1', name: 'Rubber Seal', unit: 'each', pack: 5, leadDays: 3, min: 2 },
    { id: 3, sku: 'BOLT-1', name: 'Steel Bolt', unit: 'each', pack: 1, leadDays: 1, min: 0 }
  ]
  const boms = [{ id: 10, itemId: 1 }]
  const bomParts = [
    { bomId: 10, itemId: 2, qty: 2 },
    { bomId: 10, itemId: 3, qty: 4 }
  ]
  const stock = [
    { itemId: 1, qty: 1, reserved: 0, held: 0 },
    { itemId: 2, qty: 3, reserved: 0, held: 0 },
    { itemId: 3, qty: 2, reserved: 0, held: 0 }
  ]
  const workOrders = [
    { id: 20, itemId: 1, bomId: 10, status: 'Planned', qty: 1, plannedStart: '2026-12-18', due: '2026-12-20' }
  ]
  const salesOrders = [
    { id: 30, itemId: 1, qty: 3, due: '2026-12-19' }
  ]
  const planningParams = [
    { itemId: 2, safetyStock: 6, lotPolicy: 'fixed_lot', fixedLotQty: 10 }
  ]

  const res = mrpPlan({
    workOrders, boms, bomParts, stock, items,
    salesOrders, includeSafetyStock: true, planningParams, today: '2026-12-14'
  })

  // ASM-1: quote qty 3 -> 1 on hand free -> 1 open Planned WO -> net short 1
  const asmRow = res.rows.find(r => r.itemId === 1)
  assert.equal(asmRow.salesQty, 3)
  assert.equal(asmRow.short, 1)
  assert.equal(asmRow.action, 'make')

  // SEAL-1 needs: 2 (from WO-20) + 2 (from ASM-1 short=1 explosion) + 6 safetyStock = 10 total needed; free=3 -> short=7 -> fixed_lot(10) suggests 10
  const sealRow = res.rows.find(r => r.itemId === 2)
  assert.equal(sealRow.woQty, 2)
  assert.equal(sealRow.salesQty, 2)
  assert.equal(sealRow.safetyQty, 6)
  assert.equal(sealRow.short, 7)
  assert.equal(sealRow.suggestedQty, 10)
})
