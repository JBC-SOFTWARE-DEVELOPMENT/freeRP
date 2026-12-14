import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init, post, state } from './ledger.mjs'
import { statements } from './web/statements.js'
import { verifyTax } from './tax.mjs'
import { exemptionStatus, computeSalesTaxPeriod, compute1099Summary } from './web/tax.js'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'TaxTestCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  send('opening', {
    postingDate: '2026-01-01', reason: 'Seed',
    lines: [{ account: 'Cash', debit: 500000 }, { account: 'Opening equity', credit: 500000 }]
  })
  return { db, entityId, send, read: () => state(db) }
}

test('pure tax helpers compute exemption status, sales tax summaries net of returns, and 1099 thresholds', () => {
  assert.equal(exemptionStatus({ status: 'active', validFrom: '2026-01-01', validThrough: '2026-12-31' }, '2026-06-01'), 'active')
  assert.equal(exemptionStatus({ status: 'active', validFrom: '2026-01-01', validThrough: '2026-05-01' }, '2026-06-01'), 'expired')
  assert.equal(exemptionStatus({ status: 'active', validFrom: '2026-07-01', validThrough: '2026-12-31' }, '2026-06-01'), 'upcoming')
  assert.equal(exemptionStatus({ status: 'revoked', validFrom: '2026-01-01', validThrough: '2026-12-31' }, '2026-06-01'), 'revoked')

  const evs = [
    { id: 1, type: 'sale', postingDate: '2026-01-10', amount: 106000, tax: 6000, taxRate: 600, reversed: false },
    { id: 2, type: 'return', sourceId: 1, postingDate: '2026-01-12', amount: 10600, tax: 600, taxRate: 600, reversed: false },
    { id: 3, type: 'sale', postingDate: '2026-01-15', amount: 25000, tax: 0, taxRate: 0, reversed: false },
    { id: 4, type: 'sale', postingDate: '2026-01-18', amount: 54000, tax: 4000, taxRate: 800, reversed: false }
  ]
  const lines = [
    { eventId: 1, account: 'Sales tax payable', debit: 0, credit: 6000 },
    { eventId: 2, account: 'Sales tax payable', debit: 600, credit: 0 },
    { eventId: 4, account: 'Sales tax payable', debit: 0, credit: 4000 }
  ]
  const q1All = computeSalesTaxPeriod(evs, lines, { periodStart: '2026-01-01', periodEnd: '2026-03-31' })
  assert.deepEqual(q1All, {
    grossSales: 165000, exemptSales: 25000, taxableSales: 140000, taxCollected: 9400, txCount: 4, glTaxPayable: 9400
  })
  const q1Pa = computeSalesTaxPeriod(evs, lines, { periodStart: '2026-01-01', periodEnd: '2026-03-31', taxRateBps: 600 })
  assert.deepEqual([q1Pa.taxableSales, q1Pa.taxCollected, q1Pa.txCount], [90000, 5400, 2])

  const vendEvs = [
    { type: 'apVoucherPay', party: 'Apex Consulting', postingDate: '2026-02-01', amount: 40000, reversed: false },
    { type: 'pay', party: 'Apex Consulting', postingDate: '2026-05-01', amount: 45000, reversed: false },
    { type: 'apVoucherPay', party: 'Small Vendor', postingDate: '2026-03-01', amount: 20000, reversed: false },
    { type: 'apVoucherPay', party: 'Big Corp Inc', postingDate: '2026-04-01', amount: 500000, reversed: false }
  ]
  const profiles = [
    { id: 1, supplier: 'Apex Consulting', formType: '1099_nec', tinLast4: '4821', thresholdCents: 60000, active: 1 },
    { id: 2, supplier: 'Small Vendor', formType: '1099_nec', tinLast4: '1111', thresholdCents: 60000, active: 1 },
    { id: 3, supplier: 'Big Corp Inc', formType: 'exempt', tinLast4: '', thresholdCents: 60000, active: 1 }
  ]
  const s1099 = compute1099Summary(vendEvs, profiles, '2026')
  assert.equal(s1099.find(r => r.supplier === 'Apex Consulting').reportable, true)
  assert.equal(s1099.find(r => r.supplier === 'Apex Consulting').totalPaid, 85000)
  assert.equal(s1099.find(r => r.supplier === 'Small Vendor').reportable, false)
  assert.equal(s1099.find(r => r.supplier === 'Big Corp Inc').reportable, false)
})

test('tax codes, exemptions, 1099 validation, return filing, GL remittance and operating cash flow', t => {
  const { db, entityId, send, read } = setup(t)
  const paId = send('taxCodeSave', {
    code: 'PA-6', name: 'PA Sales Tax', jurisdiction: 'Pennsylvania', taxType: 'sales_tax',
    rateBps: 600, effectiveFrom: '2026-01-01', active: true
  })
  send('taxExemptionSave', {
    customer: 'Civic Builders', certNumber: 'RES-9901', jurisdiction: 'Pennsylvania',
    reason: 'resale', validFrom: '2026-01-01', validThrough: '2027-12-31', status: 'active'
  })
  assert.throws(() => send('vendorTaxSave', {
    supplier: 'Apex Consulting', formType: '1099_nec', tinLast4: '123456789'
  }), /120|last 4|4 digits/i)
  send('vendorTaxSave', { supplier: 'Apex Consulting', formType: '1099_nec', tinLast4: '4821', thresholdCents: 60000 })

  const itemId = send('item', { sku: 'BOLT-T', name: 'Bolt', supplier: 'Sup', qty: 20, min: 1, target: 30, pack: 1, cost: 4000, price: 10000, postingDate: '2026-01-02' })
  send('sale', { itemId, qty: 10, party: 'Retail Co', taxRate: 600, postingDate: '2026-01-10' })
  send('sale', { itemId, qty: 2, party: 'Civic Builders', taxRate: 0, postingDate: '2026-01-12' })

  const retId = send('taxReturnCreate', {
    taxCodeId: paId, periodStart: '2026-01-01', periodEnd: '2026-03-31',
    adjustmentAmount: -500, adjustmentAccount: 'Sales', notes: 'Timely vendor discount'
  })
  assert.throws(() => send('taxReturnCreate', {
    taxCodeId: paId, periodStart: '2026-03-01', periodEnd: '2026-04-30'
  }), /overlapping|already covers/i)

  // Cannot remit before filing
  assert.throws(() => send('taxReturnRemit', { returnId: retId, bankAccount: 'Cash', remitDate: '2026-04-05' }), /filed/)
  send('taxReturnFile', { returnId: retId, filingRef: 'PA-2026-Q1' })
  send('taxReturnRemit', { returnId: retId, bankAccount: 'Cash', remitDate: '2026-04-10' })

  const d = read()
  const r = d.taxReturns[0]
  assert.deepEqual([r.taxCollected, r.adjustmentAmount, r.netDue, r.status], [6000, -500, 5500, 'remitted'])
  const st = statements(d, entityId, '2026')
  assert.equal(st.trial.find(a => a.name === 'Sales tax payable').balance, 0)
  const opOutflow = st.flows.find(f => f.key === 'operating').outflow
  assert.equal(opOutflow, 5500)

  // Voiding another draft reopens period cleanly; verifyTax catches tampering
  const q2Id = send('taxReturnCreate', { taxCodeId: paId, periodStart: '2026-04-01', periodEnd: '2026-06-30' })
  send('taxReturnVoid', { returnId: q2Id, reason: 'Superseded' })
  send('taxReturnCreate', { taxCodeId: paId, periodStart: '2026-04-01', periodEnd: '2026-06-30' })
  verifyTax(db, 27)

  db.prepare('UPDATE taxReturns SET netDue=999 WHERE id=?').run(retId)
  assert.throws(() => verifyTax(db, 27), /inconsistent/)
})

test('tax module gating blocks writes while disabled and preserves history', t => {
  const { send, read } = setup(t)
  send('modules', { enabled: ['finance'] })
  assert.throws(() => send('taxCodeSave', { code: 'TX', name: 'TX', jurisdiction: 'TX', rateBps: 625 }), /workflow is off/i)
  send('modules', { enabled: ['finance', 'tax'] })
  send('taxCodeSave', { code: 'TX', name: 'TX', jurisdiction: 'TX', rateBps: 625 })
  send('modules', { enabled: ['finance'] })
  assert.equal(read().taxCodes.length, 1)
})
