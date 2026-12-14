import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { statements } from './web/statements.js'
import { arAgingSummary, buildDunningPreview } from './web/receivables.js'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'Receivables Co' })
  const send = cmd => post(db, { entityId, ...cmd })
  send({ type: 'account', kind: 'income', name: 'Consulting revenue' })
  send({ type: 'account', kind: 'expense', name: 'Bad debt expense' })
  send({ type: 'account', kind: 'bank', name: 'Operating bank' })
  send({
    type: 'opening', postingDate: '2025-01-01', reason: 'Seed',
    lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }]
  })
  const itemId = send({
    type: 'item', sku: 'VALVE-1', name: 'Control valve', supplier: 'Supply Co',
    postingDate: '2025-01-01', qty: 10, min: 2, target: 10, pack: 1, cost: 4000, price: 10000
  })
  send({ type: 'contact', kind: 'customer', name: 'Acme Mfg', terms: 15 })
  const read = () => state(db)
  const reject = (cmd, match) => {
    const before = read()
    assert.throws(() => send(cmd), match ? { status: 400, message: match } : { status: 400 })
    assert.deepEqual(read(), before)
  }
  const balance = acct => read().lines.filter(l => l.account === acct).reduce((n, l) => n + l.debit - l.credit, 0)
  return { db, entityId, send, read, reject, itemId, balance }
}

test('direct multi-line AR invoices, tax, terms default, voids and credit exposure work atomically', t => {
  const { send, read, reject, balance } = setup(t)
  const invId = send({
    type: 'arInvoice',
    customer: 'Acme Mfg',
    ref: 'SVC-100',
    description: 'Retainer & training',
    postingDate: '2025-02-01',
    taxRate: 500,
    lines: [
      { account: 'Sales', amount: 10000 },
      { account: 'Consulting revenue', amount: 20000 }
    ]
  })
  let d = read()
  const inv = d.arInvoices.find(i => i.id === invId)
  assert.equal(inv.terms, 15)
  assert.equal(inv.due, '2025-02-16')
  assert.equal(inv.subtotal, 30000)
  assert.equal(inv.tax, 1500)
  assert.equal(inv.amount, 31500)
  assert.equal(balance('Accounts receivable'), 31500)
  assert.equal(balance('Sales tax payable'), -1500)
  assert.equal(balance('Consulting revenue'), -20000)

  // Duplicate active ref rejected; control/direct tax payable rejected
  reject({ type: 'arInvoice', customer: 'Acme Mfg', ref: 'SVC-100', description: 'Dup', lines: [{ account: 'Sales', amount: 100 }] }, /already exists/)
  reject({ type: 'arInvoice', customer: 'Acme Mfg', ref: 'SVC-BAD', description: 'Bad', lines: [{ account: 'Sales tax payable', amount: 100 }] }, /tax rate field/)

  // Void reverses AR, revenue and tax cleanly and allows reuse of ref
  send({ type: 'arInvoiceVoid', invoiceId: invId, postingDate: '2025-02-02', reason: 'Billed in error' })
  assert.equal(read().arInvoices.find(i => i.id === invId).status, 'voided')
  assert.equal(balance('Accounts receivable'), 0)
  assert.equal(balance('Sales tax payable'), 0)
  assert.equal(balance('Consulting revenue'), 0)
})

test('batch cash receipts, disputes, credit memos, write-offs and dunning reconcile sales, direct AR and cash flow', t => {
  const { send, read, reject, itemId, balance, entityId } = setup(t)

  // 1) Order -> Reserve -> Ship -> Invoice Sales Order ($100.00, due 2025-02-16 via Acme terms 15)
  const qId = send({ type: 'estimate', party: 'Acme Mfg', itemId, qty: 1, price: 10000, terms: 15, postingDate: '2025-02-01' })
  const soId = send({ type: 'reserve', eventId: qId, postingDate: '2025-02-01' })
  const shipId = send({ type: 'ship', eventId: soId, qty: 1, postingDate: '2025-02-01' })
  const salesInvId = send({ type: 'invoice', eventId: shipId, postingDate: '2025-02-01' })

  // 2) Two Direct AR Invoices for Acme Mfg ($200.00 due 2025-02-01 -> 45d overdue by 2025-03-18; $50.00 due 2025-02-20)
  const ar1 = send({
    type: 'arInvoice', customer: 'Acme Mfg', ref: 'AR-201', description: 'Setup fee',
    postingDate: '2025-01-17', terms: 15, lines: [{ account: 'Consulting revenue', amount: 20000 }]
  })
  const ar2 = send({
    type: 'arInvoice', customer: 'Acme Mfg', ref: 'AR-202', description: 'Field check',
    postingDate: '2025-02-05', terms: 15, lines: [{ account: 'Consulting revenue', amount: 5000 }]
  })
  assert.equal(balance('Accounts receivable'), 35000)

  // 3) Dispute AR-201 -> excluded from Dunning Run -> Sales Invoice + AR-202 get Level 2 notice (maxDays = 30 vs 45)
  send({ type: 'arDispute', targetType: 'arInvoice', targetId: ar1, action: 'open', code: 'pricing', reason: 'Disputing rate' })
  reject({ type: 'arDispute', targetType: 'arInvoice', targetId: ar1, action: 'open', reason: 'Double' }, /already has an open dispute/)

  const dun1 = send({ type: 'arDunningRun', asOfDate: '2025-03-18', graceDays: 0, notes: 'Mid-March run' })
  let d = read()
  const run1 = d.arDunningRuns.find(r => r.id === dun1)
  assert.equal(run1.excludedDisputed, 1)
  assert.equal(run1.totalOverdue, 15000)
  const n1 = d.arDunningNotices.find(n => n.runId === dun1)
  assert.equal(n1.level, 1) // Sales INV max 30d + AR-202 26d -> ageLevel 1

  // Resolve dispute -> next dunning run includes AR-201 (45d -> ageLevel 2) and escalates!
  send({ type: 'arDispute', targetType: 'arInvoice', targetId: ar1, action: 'resolve', reason: 'Customer accepted rate' })
  const dun2 = send({ type: 'arDunningRun', asOfDate: '2025-03-18', graceDays: 0 })
  d = read()
  assert.equal(d.arDunningRuns.find(r => r.id === dun2).totalOverdue, 35000)
  assert.equal(d.arDunningNotices.find(n => n.runId === dun2).level, 2)

  // 4) Batch Receipt into Operating bank settling Sales Inv ($60.00 partial) + AR-202 ($50.00 full) = $110.00
  const batchId = send({
    type: 'arReceiptBatch', bankAccount: 'Operating bank', postingDate: '2025-03-20', paymentRef: 'WIRE-778',
    items: [
      { targetType: 'sales', targetId: salesInvId, amount: 6000 },
      { targetType: 'arInvoice', targetId: ar2, amount: 5000 }
    ]
  })
  assert.equal(balance('Operating bank'), 11000)
  assert.equal(balance('Accounts receivable'), 24000)
  assert.equal(read().arInvoices.find(i => i.id === ar2).status, 'paid')

  // 5) Credit memo on Sales Inv ($40.00 remaining -> $0) + Write-off remaining AR-201 ($200.00 -> $0)
  send({ type: 'arCredit', targetType: 'sales', targetId: salesInvId, ref: 'CM-901', account: 'Sales', amount: 4000, postingDate: '2025-03-21', reason: 'Price allowance' })
  reject({ type: 'arWriteOff', targetType: 'arInvoice', targetId: ar1, ref: 'WO-BAD', account: 'Sales', amount: 1000, reason: 'Income blocked' }, /expense account/)
  send({ type: 'arWriteOff', targetType: 'arInvoice', targetId: ar1, ref: 'WO-901', account: 'Bad debt expense', amount: 20000, postingDate: '2025-03-22', reason: 'Uncollectible bankruptcy' })

  d = read()
  assert.equal(balance('Accounts receivable'), 0)
  assert.equal(balance('Bad debt expense'), 20000)
  assert.equal(d.arInvoices.find(i => i.id === ar1).status, 'paid')
  assert.equal(d.arReceiptBatches.find(b => b.id === batchId).totalAmount, 11000)

  // Statements & Operating Cash Flow reconciliation check
  const stmt = statements(d, entityId, '2025-03')
  assert.equal(stmt.open.filter(r => !r.payable).length, 0)
  assert.equal(stmt.flows.find(f => f.key === 'operating').inflow, 11000)

  // Customer credit stop triggers if a direct AR invoice exceeds credit cap
  send({ type: 'creditLimit', customer: 'Acme Mfg', creditLimit: 5000, creditStop: false })
  send({ type: 'arInvoice', customer: 'Acme Mfg', ref: 'AR-203', description: 'Large fee', postingDate: '2025-03-25', lines: [{ account: 'Sales', amount: 6000 }] })
  const q2 = send({ type: 'estimate', party: 'Acme Mfg', itemId, qty: 1, price: 1000, postingDate: '2025-03-25' })
  const so2 = send({ type: 'reserve', eventId: q2, postingDate: '2025-03-25' })
  assert.equal(read().salesHolds.at(-1).documentId, so2)
  assert.equal(read().salesHolds.at(-1).action, 'hold')

  // Disable sales module blocks new AR actions while keeping history
  send({ type: 'modules', enabled: ['purchasing', 'finance'] })
  reject({ type: 'arDispute', targetType: 'arInvoice', targetId: ar1, action: 'open', reason: 'Module off' }, /workflow is off/)

  // Pure helper unit checks
  const openDocs = [
    { targetType: 'sales', targetId: 1, customer: 'A', ref: 'I1', due: '2025-03-01', balance: 1000 },
    { targetType: 'arInvoice', targetId: 2, customer: 'A', ref: 'I2', due: '2025-01-01', balance: 2000 },
    { targetType: 'arInvoice', targetId: 3, customer: 'B', ref: 'I3', due: '2025-04-01', balance: 500 }
  ]
  const disps = [{ targetType: 'arInvoice', targetId: 2, action: 'open' }]
  const aging = arAgingSummary(openDocs, disps, '2025-03-18')
  assert.deepEqual([aging.current, aging.d1_30, aging.d61_90, aging.totalOpen, aging.disputedCount], [500, 1000, 2000, 3500, 1])
  const dunPrev = buildDunningPreview(openDocs, disps, [{ customer: 'A', level: 1 }], { asOfDate: '2025-03-18', graceDays: 0 })
  assert.equal(dunPrev.excludedDisputed, 1)
  assert.equal(dunPrev.notices.length, 1)
  assert.equal(dunPrev.notices[0].level, 2)
})
