import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { jobSummary } from './web/jobs.js'
import { statements } from './web/statements.js'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'ServiceCo' })
  const send = cmd => post(db, { entityId, ...cmd })
  const part = send({
    type: 'item', sku: 'VALVE-1', name: 'Brass valve', supplier: 'Supply',
    qty: 10, min: 2, target: 8, pack: 1, cost: 1200, price: 2500
  })
  send({ type: 'contact', kind: 'customer', name: 'Harbor Hotel', terms: 30, email: 'ap@harbor.example' })
  return { db, entityId, send, part, read: () => state(db) }
}

test('jobSummary computes materials, labor, other costs, unbilled T&M, margin and budget variance', () => {
  const job = { id: 1, billingMode: 'tm', fixedPrice: 0, budgetCost: 10000 }
  const events = [{ id: 10, amount: 2400 }]
  const materials = [{ jobId: 1, eventId: 10, billable: 1, billAmount: 5000, billedByEventId: null }]
  const entries = [
    { jobId: 1, category: 'labor', costAmount: 4000, billable: 1, billAmount: 9000, billedByEventId: 20 },
    { jobId: 1, category: 'expense', costAmount: 1500, billable: 0, billAmount: 0, billedByEventId: null }
  ]
  const invoices = [{ jobId: 1, subtotal: 9000, tax: 720, total: 9720, collected: 5000 }]
  const s = jobSummary(job, entries, materials, invoices, events)
  assert.deepEqual(s, {
    materialCost: 2400,
    laborCost: 4000,
    otherCost: 1500,
    totalCost: 7900,
    billed: 9000,
    taxBilled: 720,
    collected: 5000,
    openAr: 4720,
    unbilledTm: 5000,
    grossProfit: 1100,
    marginPct: 12.2,
    budgetVariance: 2100
  })
})

test('T&M service job tracks tasks, labor/expense/material costs, reversal guards, billing, collections, cash flow and close', t => {
  const { send, read, entityId, part } = setup(t)
  const reject = cmd => assert.throws(() => send(cmd), { status: 400 })
  const today = new Date().toISOString().slice(0, 10)

  const jobId = send({
    type: 'job', code: 'SVC-101', title: 'Boiler rebuild', customer: 'Harbor Hotel',
    billingMode: 'tm', budgetCost: 50000, startDate: today, dueDate: '2028-01-15',
    site: 'East Wing', department: 'Field', manager: 'Alex', status: 'planned',
    tasks: [{ title: 'Inspect manifold', assignee: 'Sam', plannedMinutes: 45 }]
  })
  assert.equal(read().jobs.find(j => j.id === jobId).terms, 30)

  // Planned jobs cannot receive charges or materials until activated
  reject({ type: 'jobCost', jobId, category: 'labor', description: 'Early work', minutes: 30, costRate: 4000 })
  reject({ type: 'issue', jobId, itemId: part, qty: 1, reason: 'Early issue' })

  send({ type: 'jobStatus', jobId, status: 'active', reason: 'Tech dispatched' })
  const task1 = read().jobTasks.find(x => x.jobId === jobId).id
  const task2 = send({ type: 'jobTask', jobId, title: 'Replace valve', plannedMinutes: 30 })

  // Hourly labor (90 min @ $40/hr = $60.00 cost, @ $100/hr = $150.00 billable)
  const laborEvent = send({
    type: 'jobCost', jobId, taskId: task1, category: 'labor', description: 'Rebuild burner',
    minutes: 90, costRate: 4000, billRate: 10000, billable: true, postingDate: today
  })
  // Direct cash expense & non-billable accrued subcontractor
  send({
    type: 'jobCost', jobId, category: 'expense', description: 'Gasket kit',
    costAmount: 2500, billAmount: 3000, billable: true, paidCash: true, postingDate: today
  })
  send({
    type: 'jobCost', jobId, category: 'subcontractor', description: 'Weld check',
    costAmount: 5000, billable: false, postingDate: today
  })
  // Cannot pay labor directly from cash
  reject({ type: 'jobCost', jobId, category: 'labor', description: 'Bad', costAmount: 100, paidCash: true })

  // Material issue linked to job; unbilled issue can be reversed, deleting its unbilled jobMaterial link
  const badIssue = send({ type: 'issue', jobId, taskId: task2, itemId: part, qty: 2, reason: 'Wrong size', postingDate: today })
  send({ type: 'reverse', eventId: badIssue, reason: 'Swapped for correct size', postingDate: today })
  assert.equal(read().jobMaterials.find(m => m.eventId === badIssue), undefined)

  const matIssue = send({ type: 'issue', jobId, taskId: task2, itemId: part, qty: 2, reason: 'Installed valves', postingDate: today })
  const matRow = read().jobMaterials.find(m => m.eventId === matIssue)
  assert.equal(matRow.billAmount, 5000)

  // Bill all unbilled T&M items ($150 + $30 + $50 = $230) with 10% tax ($23) = $253
  const invId = send({ type: 'jobBill', jobId, ref: 'JOB-INV-1', taxRate: 1000, postingDate: today })
  const inv = read().jobInvoices.find(i => i.eventId === invId)
  assert.equal(inv.subtotal, 23000)
  assert.equal(inv.tax, 2300)
  assert.equal(inv.total, 25300)
  assert.equal(inv.terms, 30)

  // Billed material issue cannot be reversed after billing, and nothing remains to bill
  reject({ type: 'reverse', eventId: matIssue, reason: 'Already billed' })
  reject({ type: 'jobBill', jobId, ref: 'JOB-INV-2' })

  // Cannot close with open tasks or uncollected invoice balance
  reject({ type: 'jobStatus', jobId, status: 'closed', reason: 'Premature close' })
  send({ type: 'jobPay', invoiceId: invId, amount: 15300, postingDate: today })
  reject({ type: 'jobStatus', jobId, status: 'closed', reason: 'Still $100 due & open tasks' })

  send({ type: 'jobTask', jobId, taskId: task1, status: 'done' })
  send({ type: 'jobTask', jobId, taskId: task2, status: 'done' })
  send({ type: 'jobPay', invoiceId: invId, amount: 10000, postingDate: today })
  send({ type: 'jobStatus', jobId, status: 'closed', reason: 'Tasks complete and paid in full' })

  const d = read()
  assert.equal(d.jobs.find(j => j.id === jobId).status, 'closed')
  assert.ok(d.events.find(e => e.id === laborEvent).project === 'SVC-101')

  // Financial & Cash Flow verification (P&L Job revenue $230, Operating cash flow +$253 - $25 = +$228)
  const st = statements(d, entityId, today.slice(0, 7))
  assert.equal(st.revenue, 23000)
  const opFlow = st.flows.find(f => f.key === 'operating')
  assert.equal(opFlow.inflow, 25300)
  assert.equal(opFlow.outflow, 2500)
})

test('fixed-price milestone billing, budget revisions, period locks, protected job accounts and module switch', t => {
  const { send, read, entityId } = setup(t)
  const reject = cmd => assert.throws(() => send(cmd), { status: 400 })
  const today = new Date().toISOString().slice(0, 10)

  const jobId = send({
    type: 'job', code: 'FX-200', title: 'Pump retrofit', customer: 'Harbor Hotel',
    billingMode: 'fixed', fixedPrice: 100000, budgetCost: 60000, startDate: '2026-01-01', dueDate: '2028-02-29',
    status: 'active'
  })
  send({ type: 'jobCost', jobId, category: 'equipment', description: 'Crane rental', costAmount: 12000, billable: false })
  send({ type: 'jobStatus', jobId, budgetCost: 65000, reason: 'Added scaffolding allowance' })
  assert.equal(read().jobStatusLog.length, 1)

  // Milestone billing capped at fixedPrice ($1,000)
  send({ type: 'jobBill', jobId, ref: 'FX-1', amount: 40000, postingDate: today })
  reject({ type: 'jobBill', jobId, ref: 'FX-OVER', amount: 60001, postingDate: today })
  const inv2 = send({ type: 'jobBill', jobId, ref: 'FX-2', amount: 60000, postingDate: today })
  assert.equal(read().jobInvoices.find(i => i.eventId === inv2).total, 60000)

  // Protected job accounts block manual journals and budgets
  reject({
    type: 'journal', reason: 'Direct job entry',
    lines: [{ account: 'Job receivables', debit: 100 }, { account: 'Cash', credit: 100 }]
  })
  reject({ type: 'budget', month: '2028-01', account: 'Job revenue', amount: 5000 })

  // Closed period blocks status/budget change
  send({ type: 'close', through: '2026-06-30', reason: 'Mid-year close' })
  reject({ type: 'jobStatus', jobId, status: 'completed', postingDate: '2026-06-15', reason: 'Backdated close' })

  // Disabling jobs module blocks new job commands while preserving history
  send({ type: 'modules', enabled: ['purchasing', 'warehouse', 'sales', 'finance'] })
  reject({ type: 'job', code: 'FX-201', title: 'Blocked', customer: 'Harbor Hotel' })
  assert.equal(read().jobs.length, 1)
})
