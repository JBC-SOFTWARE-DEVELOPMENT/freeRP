import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { verifyPayables } from './payables.mjs'
import { statements } from './web/statements.js'
import { buildPaymentProposal } from './web/payables.js'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'AP Test Co' })
  const send = (type, fields = {}) => post(db, { entityId, type, postingDate: '2026-03-10', ...fields })
  send('account', { kind: 'expense', name: 'Utilities' })
  send('account', { kind: 'expense', name: 'Repairs' })
  send('account', { kind: 'bank', name: 'Operating Bank' })
  send('opening', { postingDate: '2026-01-01', reason: 'Seed', lines: [
    { account: 'Cash', debit: 100000 },
    { account: 'Operating Bank', debit: 80000 },
    { account: 'Opening equity', credit: 180000 }
  ] })
  send('contact', { kind: 'supplier', name: 'City Power', terms: 15 })
  const itemId = send('item', { sku: 'P1', name: 'Filter', supplier: 'Depot', qty: 0, min: 1, target: 4, pack: 1, cost: 500, price: 900 })
  const orderId = send('order', { itemId, qty: 4 })
  send('receive', { orderId, qty: 4 })
  const poBillId = send('bill', { orderId, qty: 4, cost: 500, ref: 'DEP-100' })
  const read = () => state(db)
  const reject = (type, fields) => {
    const before = read()
    assert.throws(() => send(type, fields), { status: 400 })
    assert.deepEqual(read(), before)
  }
  const account = name => read().lines.filter(l => l.account === name).reduce((s, l) => s + l.debit - l.credit, 0)
  return { db, entityId, send, poBillId, read, reject, account }
}

test('buildPaymentProposal separates unheld eligible bills from payment-hold exceptions and respects filters', () => {
  const bills = [
    { id: 1, supplier: 'Depot', ref: 'B-1', due: '2026-03-15', balance: 2000, voided: false, paid: false },
    { id: 2, supplier: 'Depot', ref: 'B-2', due: '2026-04-01', balance: 1500, voided: false, paid: false }
  ]
  const vouchers = [
    { id: 10, supplier: 'City Power', ref: 'U-1', due: '2026-03-12', amount: 1200, paid: 200, status: 'open' },
    { id: 11, supplier: 'City Power', ref: 'U-2', due: '2026-03-20', amount: 800, paid: 0, status: 'open' }
  ]
  const holds = [
    { targetType: 'voucher', targetId: 11, action: 'hold', code: 'dispute', reason: 'Meter mismatch' },
    { targetType: 'bill', targetId: 1, action: 'hold', code: 'qc', reason: 'Check qty' },
    { targetType: 'bill', targetId: 1, action: 'release', code: 'qc', reason: 'Cleared' }
  ]
  const p = buildPaymentProposal(bills, vouchers, holds, { throughDate: '2026-03-25' })
  assert.deepEqual(p.eligible.map(e => [e.targetType, e.targetId, e.balance]), [
    ['voucher', 10, 1000],
    ['bill', 1, 2000]
  ])
  assert.deepEqual(p.held.map(h => [h.targetType, h.targetId, h.code, h.balance]), [
    ['voucher', 11, 'dispute', 800]
  ])
  assert.equal(p.totalEligible, 3000)
  assert.equal(p.totalHeld, 800)

  const filtered = buildPaymentProposal(bills, vouchers, holds, { supplier: 'city power' })
  assert.equal(filtered.eligible.length, 1)
  assert.equal(filtered.held.length, 1)
})

test('expense vouchers, holds, credit memos, batch payment runs and voids reconcile AP and Cash Flow', t => {
  const { db, entityId, send, poBillId, read, reject, account } = setup(t)

  // Non-PO multi-line voucher inheriting Net 15 terms from City Power contact
  const v1 = send('apVoucher', {
    supplier: 'City Power', ref: 'CP-01', description: 'March power & repair',
    lines: [{ account: 'Utilities', amount: 1200, memo: 'Electric' }, { account: 'Repairs', amount: 800, memo: 'Service' }]
  })
  const v2 = send('apVoucher', {
    supplier: 'City Power', ref: 'CP-02', description: 'Water', terms: 5,
    lines: [{ account: 'Utilities', amount: 900 }]
  })
  // Duplicate invoice ref blocked against both voucher and PO bill
  reject('apVoucher', { supplier: 'City Power', ref: 'CP-01', description: 'Dup', lines: [{ account: 'Utilities', amount: 100 }] })
  reject('apVoucher', { supplier: 'Depot', ref: 'DEP-100', description: 'Dup PO', lines: [{ account: 'Utilities', amount: 100 }] })
  reject('apVoucher', { supplier: 'X', ref: 'BAD', description: 'Protected', lines: [{ account: 'Accounts payable', amount: 100 }] })

  assert.equal(read().apVouchers.find(v => v.id === v1).due, '2026-03-25')
  assert.equal(account('Accounts payable'), -4900)

  // Aging statement includes both PO bill and non-PO vouchers
  let stmt = statements(read(), entityId, '2026-03')
  assert.equal(stmt.open.filter(d => d.payable).length, 3)

  // Hold blocks single pay and batch payment runs; alternating hold/release enforced
  send('apHold', { targetType: 'bill', targetId: poBillId, action: 'hold', code: 'price', reason: 'Verify surcharge' })
  reject('apHold', { targetType: 'bill', targetId: poBillId, action: 'hold', reason: 'Already held' })
  reject('pay', { billId: poBillId })
  send('apHold', { targetType: 'voucher', targetId: v2, action: 'hold', code: 'dispute', reason: 'Disputed meter' })
  reject('apVoucherPay', { voucherId: v2, bankAccount: 'Operating Bank', amount: 900 })
  reject('apPaymentRun', { bankAccount: 'Operating Bank', items: [{ targetType: 'bill', targetId: poBillId }] })

  // Apply supplier credit memos to both PO bill ($500) and voucher CP-01 ($300)
  send('apCredit', { targetType: 'bill', targetId: poBillId, ref: 'CM-PO', account: 'Purchase price variance', amount: 500, reason: 'Overcharge' })
  send('apCredit', { targetType: 'voucher', targetId: v1, ref: 'CM-V1', account: 'Repairs', amount: 300, reason: 'Service rebate' })
  reject('apVoucherVoid', { voucherId: v1, reason: 'Cannot void after credit' })
  assert.equal(read().bills[0].balance, 1500)
  assert.equal(read().apVouchers.find(v => v.id === v1).paid, 300)

  // Release hold on PO bill, pay partial on v1 via apVoucherPay, then settle both remaining balances in apPaymentRun
  send('apHold', { targetType: 'bill', targetId: poBillId, action: 'release', reason: 'Resolved' })
  reject('apHold', { targetType: 'bill', targetId: poBillId, action: 'release', reason: 'Not held' })
  send('apVoucherPay', { voucherId: v1, bankAccount: 'Cash', amount: 500, reason: 'Partial check' })
  const runId = send('apPaymentRun', {
    bankAccount: 'Operating Bank', ref: 'ACH-MAR',
    items: [{ targetType: 'bill', targetId: poBillId, amount: 1500 }, { targetType: 'voucher', targetId: v1, amount: 1200 }]
  })

  // Release hold on CP-02 and void it cleanly
  send('apHold', { targetType: 'voucher', targetId: v2, action: 'release', reason: 'Cancelled invoice' })
  send('apVoucherVoid', { voucherId: v2, reason: 'Duplicate billing from vendor' })

  const after = read()
  assert.equal(after.bills[0].paid, true)
  assert.equal(after.apVouchers.find(v => v.id === v1).status, 'paid')
  assert.equal(after.apVouchers.find(v => v.id === v2).status, 'voided')
  assert.equal(after.paymentRuns.find(r => r.id === runId).totalAmount, 2700)
  assert.equal(account('Accounts payable'), 0)
  assert.equal(account('Utilities'), 1200)
  assert.equal(account('Repairs'), 500)
  assert.equal(account('Purchase price variance'), -500)
  assert.equal(account('Operating Bank'), 80000 - 2700)
  assert.equal(account('Cash'), 100000 - 500)
  verifyPayables(db)

  stmt = statements(after, entityId, '2026-03')
  assert.equal(stmt.flows.find(f => f.key === 'operating').outflow, 3200)
  assert.equal(stmt.assets - stmt.liabilities - stmt.equity, 0)

  // Purchasing module switch blocks all 6 AP commands when turned off
  send('modules', { enabled: ['finance'] })
  reject('apVoucher', { supplier: 'City Power', ref: 'OFF-1', description: 'Off', lines: [{ account: 'Utilities', amount: 100 }] })
  reject('apVoucherPay', { voucherId: v1, amount: 100 })
  reject('apVoucherVoid', { voucherId: v1, reason: 'Off' })
  reject('apHold', { targetType: 'bill', targetId: poBillId, action: 'hold', reason: 'Off' })
  reject('apCredit', { targetType: 'bill', targetId: poBillId, ref: 'OFF-CM', account: 'Utilities', amount: 100, reason: 'Off' })
  reject('apPaymentRun', { bankAccount: 'Cash', items: [{ targetType: 'bill', targetId: poBillId }] })
})
