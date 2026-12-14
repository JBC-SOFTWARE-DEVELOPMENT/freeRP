import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, schemaVersion, state } from './ledger.mjs'
import { expSchemaVersion, verifyExpenses } from './expenses.mjs'
import { auditExpenseLine, computeMileageCents } from './web/expenses.js'
import { statements } from './web/statements.js'

const mem = () => {
  const db = new DatabaseSync(':memory:')
  init(db)
  return db
}

test('auditExpenseLine and computeMileageCents enforce caps, missing receipt warnings and IRS mileage cents', () => {
  assert.equal(computeMileageCents(100, 70), 7000)
  assert.equal(computeMileageCents(0, 70), 0)

  const policy = { maxLineAmount: 7500, receiptThreshold: 2500 }
  const ok = auditExpenseLine({ amount: 2000, receiptRef: '' }, policy)
  assert.equal(ok.flagged, false)

  const noReceipt = auditExpenseLine({ amount: 3000, receiptRef: '' }, policy)
  assert.equal(noReceipt.flagged, true)
  assert.match(noReceipt.warning, /Missing receipt/)

  const overCap = auditExpenseLine({ amount: 9000, receiptRef: '' }, policy)
  assert.equal(overCap.flagged, true)
  assert.match(overCap.warning, /Exceeds limit/)
  assert.match(overCap.warning, /Missing receipt/)
})

test('expense lifecycle: policies, card import/match/release on reject, GL post, reimburse & card clearing', () => {
  const db = mem()
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
  assert.ok(schemaVersion>=expSchemaVersion)
  const entityId = post(db, { type: 'entity', name: 'NorthstarCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  send('opening', { postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 500000 }, { account: 'Opening equity', credit: 500000 }] })
  send('account', { kind: 'expense', name: 'Airfare & Transit' })

  send('expensePolicy', { category: 'meals', account: 'Travel & expenses', maxLineAmount: 7500, receiptThreshold: 2500, mileageRate: 70 })
  send('expensePolicy', { category: 'travel', account: 'Airfare & Transit', maxLineAmount: 0, receiptThreshold: 5000, mileageRate: 70 })

  const cardId = send('cardImport', { cardholder: 'Alex Rivera', last4: '4821', txDate: '2026-02-10', merchant: 'Delta Air', category: 'travel', amount: 42000 })

  // Rejection flow should release matched card charge back to unmatched
  const rejId = send('expenseSubmit', {
    employee: 'Alex Rivera',
    title: 'Cancelled Trip',
    reportDate: '2026-02-11',
    lines: [
      { category: 'meals', txDate: '2026-02-10', merchant: 'Bistro', paymentSource: 'personal', amount: 9000 },
      { category: 'travel', txDate: '2026-02-10', merchant: 'Delta Air', paymentSource: 'corporate_card', cardTxId: cardId, amount: 42000, receiptRef: 'RCP-1' }
    ]
  })
  assert.equal(state(db).expenseReports.find(r => r.id === rejId).policyFlagCount, 1)
  assert.equal(state(db).cardTransactions.find(c => c.id === cardId).status, 'matched')
  send('expenseReview', { reportId: rejId, status: 'rejected', reviewNotes: 'Resubmit with meal receipt' })
  assert.equal(state(db).cardTransactions.find(c => c.id === cardId).status, 'unmatched')

  // Resubmit cleanly with 2 same-account lines (mileage + meals) + corporate card flight (testing same-account aggregation!)
  const repId = send('expenseSubmit', {
    employee: 'Alex Rivera',
    title: 'Client Audit Visit',
    reportDate: '2026-02-12',
    department: 'Advisory',
    lines: [
      { category: 'mileage', txDate: '2026-02-10', merchant: 'Airport RT', paymentSource: 'personal', miles: 100, amount: 1 }, // amount overridden by 100*70 = 7000
      { category: 'meals', txDate: '2026-02-10', merchant: 'Dinner', paymentSource: 'personal', amount: 6000, receiptRef: 'RCP-22' },
      { category: 'travel', txDate: '2026-02-10', merchant: 'Delta Air', paymentSource: 'corporate_card', cardTxId: cardId, amount: 42000, receiptRef: 'RCP-1' }
    ]
  })
  const repBeforePost = state(db).expenseReports.find(r => r.id === repId)
  assert.equal(repBeforePost.personalTotal, 13000) // 7000 + 6000
  assert.equal(repBeforePost.cardTotal, 42000)
  assert.equal(repBeforePost.totalAmount, 55000)

  // Cannot post before approval
  assert.throws(() => send('expensePost', { reportId: repId }), /Only approved/)
  send('expenseReview', { reportId: repId, status: 'approved', reviewNotes: 'Verified' })
  send('expensePost', { reportId: repId, postingDate: '2026-02-13' })

  // Partial then final employee reimbursement
  send('expenseReimburse', { reportId: repId, bankAccount: 'Cash', amount: 5000, postingDate: '2026-02-14' })
  send('expenseReimburse', { reportId: repId, bankAccount: 'Cash', amount: 8000, postingDate: '2026-02-15' })
  assert.equal(state(db).expenseReports.find(r => r.id === repId).status, 'reimbursed')

  // Corporate card statement clearing
  send('cardSettle', { bankAccount: 'Cash', statementRef: 'AMEX-FEB26', amount: 42000, postingDate: '2026-02-20' })
  assert.equal(state(db).cardTransactions.find(c => c.id === cardId).status, 'settled')

  // Both cash disbursements classify as operating cash flow
  const cf = statements(state(db), entityId, '2026-02').cash
  assert.equal(cf.filter(r => ['expenseReimburse', 'cardSettle'].includes(r.event.type)).every(r => r.activity === 'operating'), true)

  verifyExpenses(db, expSchemaVersion)
})

test('expenses module gating blocks writes when disabled in modules configuration', () => {
  const db = mem()
  const entityId = post(db, { type: 'entity', name: 'ExpGateCo' })
  post(db, { entityId, type: 'modules', enabled: ['purchasing', 'sales', 'warehouse', 'finance'] })
  assert.throws(() => post(db, { entityId, type: 'expensePolicy', category: 'meals', account: 'Travel & expenses' }), /workflow is off/i)
  assert.throws(() => post(db, { entityId, type: 'cardImport', cardholder: 'Sam', last4: '1234', merchant: 'Air', amount: 1000 }), /workflow is off/i)
})
