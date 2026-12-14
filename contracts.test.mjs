import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { statements } from './web/statements.js'
import { checkEntitlement, contractMetrics } from './web/contracts.js'

function setup(t, enable = true) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'Service Co' })
  const send = cmd => post(db, { entityId, ...cmd })
  if (enable) send({ type: 'modules', enabled: ['purchasing', 'sales', 'finance', 'contracts'] })
  send({ type: 'account', kind: 'bank', name: 'Service Bank' })
  send({
    type: 'opening', postingDate: '2025-01-01', reason: 'Seed',
    lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }]
  })
  send({ type: 'contact', kind: 'customer', name: 'Northside Plant', terms: 15 })
  const itemId = send({
    type: 'item', sku: 'PUMP-42', name: 'Hydraulic Pump', supplier: 'Pump Co',
    qty: 2, min: 1, target: 4, pack: 1, cost: 20000, price: 45000
  })
  const read = () => state(db)
  const reject = (cmd, match) => {
    const before = read()
    assert.throws(() => send(cmd), match ? { status: 400, message: match } : { status: 400 })
    assert.deepEqual(read(), before)
  }
  const balance = acct => read().lines.filter(l => l.account === acct).reduce((n, l) => n + l.debit - l.credit, 0)
  return { db, entityId, send, read, reject, itemId, balance }
}

test('contracts module gating blocks writes while off and preserves history when turned off', t => {
  const { send, reject, read } = setup(t, false)
  reject({ type: 'installedUnit', customer: 'Northside Plant', model: 'CNC-1', installDate: '2025-01-05' }, /workflow is off/)

  send({ type: 'modules', enabled: ['finance', 'contracts'] })
  const uId = send({ type: 'installedUnit', customer: 'Northside Plant', model: 'CNC-1', installDate: '2025-01-05' })
  send({ type: 'modules', enabled: ['finance'] })
  reject({ type: 'warrantyClaim', unitId: uId, issue: 'Blocked' }, /workflow is off/)
  assert.equal(read().installedUnits.find(u => u.id === uId).unitCode, 'IB-0001')
})

test('deferred-revenue contracts bill, collect, recognize revenue, renew and protect contract accounts', t => {
  const { entityId, send, read, reject, balance } = setup(t)
  const uId = send({
    type: 'installedUnit', customer: 'Northside Plant', model: 'Pump-42', serial: 'SN-100',
    siteLocation: 'Bay 3', installDate: '2025-01-01', warrantyEnd: '2025-03-31', meterName: 'Hours', meterReading: 120
  })
  const scId = send({
    type: 'serviceContract', customer: 'Northside Plant', title: 'Gold SLA', kind: 'service',
    startDate: '2025-01-01', endDate: '2025-06-30', frequency: 'quarterly', periodAmount: 90000,
    deferRevenue: true, slaResponseHours: 4, slaResolutionHours: 24,
    units: [{ unitId: uId, coverage: 'parts_labor' }]
  })
  assert.equal(read().serviceContracts[0].terms, 15)

  // Bill Q1 (2025-01-01 .. 2025-03-31) on 2025-01-05 -> due 2025-01-20
  const b1 = send({ type: 'contractBill', contractId: scId, postingDate: '2025-01-05' })
  let d = read()
  assert.equal(d.contractBills[0].due, '2025-01-20')
  assert.equal(d.contractBills[0].deferred, 90000)
  assert.equal(d.serviceContracts[0].nextBillDate, '2025-04-01')
  assert.equal(balance('Contract receivables'), 90000)
  assert.equal(balance('Deferred contract revenue'), -90000)

  // Protected contract accounts cannot be adjusted via manual journal
  reject({
    type: 'journal', postingDate: '2025-01-06', cashClass: 'operating', reason: 'Illegal',
    lines: [{ account: 'Cash', debit: 100 }, { account: 'Deferred contract revenue', credit: 100 }]
  }, /account/i)

  // Collect $900 into Service Bank & Recognize $300 for Jan
  send({ type: 'contractCollect', billId: b1, bankAccount: 'Service Bank', amount: 90000, postingDate: '2025-01-10' })
  send({ type: 'contractRecognize', billId: b1, amount: 30000, postingDate: '2025-01-31', reason: 'Jan earned' })
  assert.equal(balance('Service Bank'), 90000)
  assert.equal(balance('Contract receivables'), 0)
  assert.equal(balance('Deferred contract revenue'), -60000)
  assert.equal(balance('Contract service revenue'), -30000)

  // Freeze blocks billing; Renewal reactivates & extends endDate
  send({ type: 'contractStatus', contractId: scId, status: 'frozen', reason: 'Pending renewal review' })
  reject({ type: 'contractBill', contractId: scId, postingDate: '2025-04-01' }, /active contracts/)
  send({ type: 'contractStatus', contractId: scId, extendMonths: 6, reason: 'Renewed 6 months' })
  d = read()
  assert.equal(d.serviceContracts[0].status, 'active')
  assert.equal(d.serviceContracts[0].endDate, '2025-12-30')

  const stmt = statements(d, entityId, '2025-01')
  assert.equal(stmt.flows.find(f => f.key === 'operating').inflow, 90000)
})

test('warranty claims evaluate base warranty vs active contract vs out-of-warranty and post warranty expense', t => {
  const { send, read, reject, itemId, balance } = setup(t)
  const uId = send({
    type: 'installedUnit', customer: 'Northside Plant', itemId, model: 'Hydraulic Pump', serial: 'P-99',
    installDate: '2025-01-01', warrantyEnd: '2025-03-31'
  })
  const scId = send({
    type: 'serviceContract', customer: 'Northside Plant', title: 'Extended PM', kind: 'preventive',
    startDate: '2025-04-01', endDate: '2025-06-30', frequency: 'monthly', periodAmount: 10000,
    units: [{ unitId: uId, coverage: 'parts_labor' }]
  })

  // 1) Base warranty date (2025-02-15 <= 2025-03-31)
  const w1 = send({ type: 'warrantyClaim', unitId: uId, claimDate: '2025-02-15', issue: 'Seal leak' })
  // 2) Active service contract date (2025-05-10 after warrantyEnd, within contract)
  const w2 = send({ type: 'warrantyClaim', unitId: uId, claimDate: '2025-05-10', issue: 'Pump pressure drop' })
  // 3) Out of warranty (2025-08-01 after both)
  const w3 = send({ type: 'warrantyClaim', unitId: uId, claimDate: '2025-08-01', issue: 'Valve wear' })

  let d = read()
  assert.equal(d.warrantyClaims.find(w => w.id === w1).entitlement, 'base_warranty')
  const claim2 = d.warrantyClaims.find(w => w.id === w2)
  assert.equal(claim2.entitlement, 'service_contract')
  assert.equal(claim2.contractId, scId)
  assert.equal(d.warrantyClaims.find(w => w.id === w3).entitlement, 'out_of_warranty')

  // Settle claim w2 with $85 expense paid from Cash -> closed claims locked
  send({
    type: 'warrantyClaimUpdate', claimId: w2, status: 'completed',
    resolution: 'Replaced valve kit under SLA', costAmount: 8500, fundingAccount: 'Cash', postingDate: '2025-05-11'
  })
  reject({ type: 'warrantyClaimUpdate', claimId: w2, status: 'open', resolution: 'Reopen' }, /cannot be modified/)
  assert.equal(balance('Warranty expense'), 8500)
  assert.equal(balance('Cash'), 91500)

  // Pure helper checks
  d = read()
  assert.equal(checkEntitlement(d.installedUnits[0], d.serviceContracts, d.contractUnits, '2025-02-15').entitlement, 'base_warranty')
  assert.equal(checkEntitlement(d.installedUnits[0], d.serviceContracts, d.contractUnits, '2025-05-10').entitlement, 'service_contract')
  const kpi = contractMetrics(d.serviceContracts, d.contractBills, d.installedUnits, d.warrantyClaims, '2025-05-10')
  assert.equal(kpi.mrr, 10000)
  assert.equal(kpi.openClaims, 2)
})
