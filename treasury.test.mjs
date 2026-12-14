import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, schemaVersion, state } from './ledger.mjs'
import { trSchemaVersion, verifyTreasury } from './treasury.mjs'
import { buildAmortizationSchedule, buildCashForecast } from './web/treasury.js'
import { statements } from './web/statements.js'

const mem = () => {
  const db = new DatabaseSync(':memory:')
  init(db)
  return db
}

test('buildAmortizationSchedule conserves principal to exact zero balance and buildCashForecast rolls 13 weeks', () => {
  const zeroRate = buildAmortizationSchedule(10000, 0, 3, '2026-01-01')
  assert.equal(zeroRate.reduce((s, r) => s + r.principalDue, 0), 10000)
  assert.equal(zeroRate[2].endingBalance, 0)

  const amort = buildAmortizationSchedule(1200000, 600, 12, '2026-01-15')
  assert.equal(amort.length, 12)
  assert.equal(amort.reduce((s, r) => s + r.principalDue, 0), 1200000)
  assert.equal(amort[11].endingBalance, 0)
  assert.ok(amort[0].interestDue === 6000) // 12000 * 0.06 / 12 = $60.00 = 6000 cents

  const fc = buildCashForecast({
    startDate: '2026-02-01',
    weeks: 4,
    openingCash: 100000,
    minCashBuffer: 50000,
    arFlows: [{ dueDate: '2026-01-25', amount: 20000 }], // overdue folded into Wk 1
    apFlows: [{ dueDate: '2026-02-10', amount: 90000 }], // Wk 2
    debtFlows: [{ dueDate: '2026-02-16', amount: 15000 }], // Wk 3
    memoFlows: [{ direction: 'inflow', expectedDate: '2026-02-25', amount: 25000 }] // Wk 4
  })
  assert.equal(fc.rows[0].ending, 120000)
  assert.equal(fc.rows[1].ending, 30000)
  assert.equal(fc.rows[1].belowBuffer, true)
  assert.equal(fc.summary.minCash, 15000) // Wk 3: 30000 - 15000
  assert.equal(fc.summary.alertWeeks, 3) // Wk 2 (30k), Wk 3 (15k) and Wk 4 (40k) below 50000
})

test('bank transfers, debt draw/amortization payoff, cash flow classification and forecast memos', () => {
  const db = mem()
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
  assert.ok(schemaVersion>=trSchemaVersion)
  const entityId = post(db, { type: 'entity', name: 'MeridianCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  send('account', { kind: 'bank', name: 'Operating Checking' })
  send('opening', { postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 500000 }, { account: 'Opening equity', credit: 500000 }] })

  // Same-account transfer rejected
  assert.throws(() => send('treasuryTransfer', { fromBank: 'Cash', toBank: 'Cash', amount: 1000 }), /different bank/)

  // Valid bank transfer ($2,000) -> net Cash Flow skips internal transfers!
  send('treasuryTransfer', { fromBank: 'Cash', toBank: 'Operating Checking', amount: 200000, transferDate: '2026-01-05', reference: 'WIRE-1' })

  // Debt facility draw ($1,000, 12% APR = 1200 bps, 2 months) into Operating Checking
  const facId = send('debtCreate', {
    lender: 'First Bank',
    facilityType: 'term_loan',
    bankAccount: 'Operating Checking',
    principal: 100000,
    annualRateBps: 1200,
    termMonths: 2,
    startDate: '2026-01-10'
  })

  // Service both installments to full payoff
  const scheds = state(db).debtSchedules.filter(s => s.facilityId === facId)
  send('debtPayment', { facilityId: facId, scheduleId: scheds[0].id, bankAccount: 'Operating Checking', postingDate: '2026-02-10' })
  send('debtPayment', { facilityId: facId, scheduleId: scheds[1].id, bankAccount: 'Operating Checking', postingDate: '2026-03-10' })

  const fac = state(db).debtFacilities.find(f => f.id === facId)
  assert.equal(fac.status, 'paid_off')
  assert.equal(fac.remainingPrincipal, 0)

  // Cannot pay an already paid-off loan
  assert.throws(() => send('debtPayment', { facilityId: facId, postingDate: '2026-03-15' }), /active debt facility/)

  // Add & remove forecast memo
  const memoId = send('forecastItemSave', { direction: 'outflow', expectedDate: '2026-04-01', category: 'Tax', description: 'Est Q1', amount: 50000, certainty: 'committed' })
  assert.equal(state(db).cashForecastItems.length, 1)
  send('forecastItemDelete', { memoId })
  assert.equal(state(db).cashForecastItems.length, 0)

  // Verify Cash Flow Statement activities (transfer omitted from net flows; draw/payments -> financing!)
  const janStmnt = statements(state(db), entityId, '2026-01')
  assert.equal(janStmnt.cash.find(r => r.event.type === 'treasuryTransfer').activity, 'transfer')
  assert.equal(janStmnt.cash.find(r => r.event.type === 'debtDraw').activity, 'financing')
  const marStmnt = statements(state(db), entityId, '2026-03')
  assert.equal(marStmnt.cash.filter(r => r.event.type === 'debtPayment').every(r => r.activity === 'financing'), true)

  verifyTreasury(db, trSchemaVersion)
})

test('treasury module gating blocks writes when disabled in modules configuration', () => {
  const db = mem()
  const entityId = post(db, { type: 'entity', name: 'TrGateCo' })
  post(db, { entityId, type: 'account', kind: 'bank', name: 'Savings' })
  post(db, { entityId, type: 'modules', enabled: ['purchasing', 'sales', 'warehouse', 'finance'] })
  assert.throws(() => post(db, { entityId, type: 'treasuryTransfer', fromBank: 'Cash', toBank: 'Savings', amount: 100 }), /workflow is off/i)
  assert.throws(() => post(db, { entityId, type: 'forecastItemSave', direction: 'inflow', expectedDate: '2026-06-01', category: 'A', description: 'B', amount: 100 }), /workflow is off/i)
})
