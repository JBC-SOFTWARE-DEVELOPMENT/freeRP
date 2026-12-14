import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state, schemaVersion } from './ledger.mjs'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'North' })
  const send = command => post(db, { entityId, reason: 'Wrong shipment', ...command })
  const itemId = send({ type: 'item', sku: 'CPL-12', name: 'Brass coupling', supplier: 'Summit',
    qty: 3, min: 5, target: 10, pack: 1, cost: 801, price: 1207 })
  const orderId = send({ type: 'order', itemId, qty: 7, department: 'Service' })
  const receipt = send({ type: 'receive', orderId, qty: 3, lot: 'A' })
  const read = () => state(db)
  const reject = command => {
    const before = read()
    assert.throws(() => send(command), { status: 400 })
    assert.deepEqual(read(), before)
  }
  const balance = account => read().lines.filter(line => line.account === account)
    .reduce((n, line) => n + line.debit - line.credit, 0)
  return { db, send, itemId, orderId, receipt, read, reject, balance }
}

test('cancel unreceived units, reverse receipt and cancel only reopened units', t => {
  const { send, orderId, receipt, read, reject, balance } = setup(t)
  const cancel = { type: 'cancel', orderId }
  const reverse = { type: 'reverse', eventId: receipt }
  send(cancel)
  const stock = () => {
    const { orders: [o], items: [i] } = read()
    return [i.qty, i.onOrder, i.suggested, o.cancelled, o.open, o.unbilled]
  }
  assert.deepEqual(stock(), [6, 0, 0, 4, 0, 3])
  reject(cancel)
  reject({ type: 'receive', orderId, qty: 1 })
  assert.equal(balance('Received not billed'), -2403)
  send(reverse)
  assert.deepEqual(stock(), [3, 3, 0, 4, 3, 0])
  reject(reverse)
  send(cancel)
  assert.deepEqual(stock(), [3, 0, 7, 7, 0, 0])
  assert.equal(balance('Received not billed'), 0)
  assert.equal(balance('Inventory'), 2403)
  const { events } = read()
  assert.deepEqual(events.map(e => e.movement), [3, 0, 3, 0, -3, 0])
  assert.deepEqual(events.slice(3).map(e => [e.qty, e.sourceId, e.reason]), [
    [4, events[1].id, 'Wrong shipment'], [3, receipt, 'Wrong shipment'], [3, events[1].id, 'Wrong shipment']
  ])
  assert.equal(events[2].reversed, true)
  assert.equal(events.at(-1).department, 'Service')
})

test('payments precede bill reversals, supplier returns never reopen a PO', t => {
  const { send, orderId, receipt, read, reject, balance } = setup(t)
  const bill = { type: 'bill', orderId, ref: 'S-1', qty: 2, cost: 801 }
  const billId = send(bill)
  const billed = read().events.at(-1).id
  const paid = send({ type: 'pay', billId })
  const supplierReturn = { type: 'return', eventId: receipt, qty: 1 }
  reject({ type: 'reverse', eventId: billed })
  reject({ type: 'reverse', eventId: receipt })
  reject({ ...supplierReturn, qty: 2 })
  send(supplierReturn)
  assert.equal(balance('Received not billed'), 0)
  assert.equal(balance('Cash'), -1602)
  send({ type: 'reverse', eventId: paid })
  assert.equal(read().bills[0].paid, false)
  assert.equal(balance('Cash'), 0)
  assert.equal(balance('Accounts payable'), -1602)
  reject({ type: 'reverse', eventId: paid })
  send({ type: 'reverse', eventId: billed })
  assert.equal(read().bills[0].voided, true)
  assert.equal(balance('Accounts payable'), 0)
  assert.equal(balance('Received not billed'), -1602)
  reject({ type: 'pay', billId })
  reject({ type: 'reverse', eventId: billed })
  reject({ type: 'reverse', eventId: receipt })
  send(supplierReturn)
  reject(bill)
  send({ ...bill, qty: 1 })
  assert.equal(balance('Received not billed'), 0)
  const o = read().orders[0]
  assert.deepEqual([o.received, o.returned, o.open, o.unbilled], [1, 2, 4, 0])
  reject({ type: 'receive', orderId, qty: 5 })
})

test('same-lot availability and whole-cent refunds survive partial returns and reversals', t => {
  const { send, itemId, receipt, read, reject, balance } = setup(t)
  const sale = { type: 'sale', itemId, lot: 'A', qty: 3, party: 'Buyer', person: 'Sam', project: 'Job 1' }
  const sold = send(sale)
  reject({ type: 'reverse', eventId: receipt })
  reject({ type: 'return', eventId: receipt, qty: 1 })
  const refund = { type: 'return', eventId: sold, qty: 1 }
  send(refund)
  const e = read().events.at(-1)
  assert.deepEqual([e.movement, e.amount, e.person, e.party, e.project, e.lot], [1, 1207, 'Sam', 'Buyer', 'Job 1', 'A'])
  assert.equal(balance('Cash'), 2414)
  assert.equal(balance('Cost of goods sold'), 1602)
  reject({ ...refund, qty: 3 })
  reject({ type: 'reverse', eventId: sold })
  send({ ...refund, qty: 2 })
  reject(refund)
  const saleId = send(sale)
  send({ type: 'reverse', eventId: saleId })
  const issue = send({ type: 'issue', itemId, qty: 1, project: 'Job 1', lot: 'A' })
  send({ type: 'modules', enabled: [] })
  send({ type: 'reverse', eventId: issue })
  for (const name of ['Cash', 'Sales', 'Cost of goods sold', 'Job costs']) assert.equal(balance(name), 0)
  assert.equal(balance('Inventory'), 4806)
  assert.deepEqual(read().lots.map(l => [l.lot, l.qty]), [['', 3], ['A', 3]])
})

test('reject invalid targets, cross-company references and missing reasons without side effects', t => {
  const { send, orderId, receipt, read, reject } = setup(t)
  const other = send({ type: 'entity', name: 'South' })
  reject({ type: 'cancel', entityId: other, orderId })
  reject({ type: 'reverse', entityId: other, eventId: receipt })
  reject({ type: 'return', entityId: other, eventId: receipt, qty: 1 })
  reject({ type: 'reverse', eventId: receipt, reason: ' ' })
  for (const qty of [0, -1, 1.5, '1']) reject({ type: 'return', eventId: receipt, qty })
  send({ type: 'cancel', orderId })
  for (const e of read().events.filter(e => e.type !== 'receive')) {
    reject({ type: 'reverse', eventId: e.id })
    reject({ type: 'return', eventId: e.id, qty: 1 })
  }
})

test('upgrade populated 0.1 tables, retain journal and lots, then reopen without changing data', t => {
  const { db, send, orderId, receipt, read } = setup(t)
  send({ type: 'bill', orderId, ref: 'S-2', qty: 1, cost: 801 })
  const expected = read()
  // Recreate the 0.1 schema around the same posted documents.
  db.exec(`
    DROP TABLE jobInvoices; DROP TABLE jobMaterials; DROP TABLE jobEntries; DROP TABLE jobStatusLog; DROP TABLE jobTasks; DROP TABLE jobs;
    DROP INDEX jobRole; ALTER TABLE accounts DROP COLUMN jobRole;
    DROP INDEX workPlanHistory; DROP TABLE workPlans; DROP TABLE workStations;
    DROP TABLE bomParts; DROP TABLE workDates; DROP TABLE workCosts;
    DROP INDEX productionRole; ALTER TABLE accounts DROP COLUMN productionRole;
    DROP TABLE cashClasses;
    ALTER TABLE events DROP COLUMN unitFactor; ALTER TABLE events DROP COLUMN enteredUnit;
    ALTER TABLE items DROP COLUMN conversions;
    DROP VIEW requestStatus; DROP TABLE awards; DROP TABLE offerRates; DROP TABLE offers;
    DROP TABLE rfqs; DROP TABLE withdrawals; DROP TABLE requirements; DROP TABLE requisitions;
    DROP TRIGGER companyVersion; DROP TABLE companyVersions;
    DROP TABLE ecoDocuments; DROP TABLE ecoApprovals; DROP TABLE ecoBomChanges; DROP TABLE ecos; DROP TABLE ecrs; DROP TABLE engDocuments; DROP TABLE itemRevisions;
    DROP TABLE cardSettlements; DROP TABLE expenseLines; DROP TABLE expenseReports; DROP TABLE cardTransactions; DROP TABLE expensePolicies;
    DROP TABLE plannedOrders; DROP TABLE planningParams; DROP TABLE forecastLines; DROP TABLE forecastPlans;
    DROP TABLE freightSettlements; DROP TABLE landedCostLines; DROP TABLE landedCosts; DROP TABLE handlingUnitItems; DROP TABLE handlingUnits; DROP TABLE shipmentLines; DROP TABLE shipments;
    DROP TABLE cashForecastItems; DROP TABLE debtSchedules; DROP TABLE debtFacilities; DROP TABLE bankTransfers;
    DROP TABLE aiRuns; DROP TABLE aiProfiles;
    DROP TABLE taxReturns; DROP TABLE vendorTaxProfiles; DROP TABLE taxExemptions; DROP TABLE taxCodes;
    DROP TABLE crmHistory; DROP TABLE payrollRegisters; DROP TABLE employeeComp; DROP TABLE wageEstimates; DROP TABLE separations; DROP TABLE payrollPeriods; DROP VIEW shiftCalendar; DROP TABLE shiftReviews; DROP TABLE shifts; DROP TABLE leaveAllowances; DROP VIEW timeStatus; DROP TABLE timeDecisions; DROP TABLE timeEntries; DROP TABLE employees;
    DROP TABLE decisions; DROP TABLE operations; DROP TABLE approvalRules; DROP TABLE teamLog;
    DROP VIEW activeStatements; DROP TABLE cleared; DROP TABLE statements;
    DROP TABLE qmNcrs; DROP TABLE qmResults; DROP TABLE qmLots; DROP TABLE qmSpecs; DROP TABLE qmPlans;
    DROP VIEW serviceSchedule; DROP TABLE serviceLogs; DROP TABLE servicePlans;
    DROP TABLE recurringRuns; DROP TABLE recurringTemplates; DROP TABLE assetDepreciations; DROP TABLE fixedAssets;
    DROP TABLE warrantyClaims; DROP TABLE contractBills; DROP TABLE contractUnits; DROP TABLE serviceContracts; DROP TABLE installedUnits;
    DROP INDEX contractRole; ALTER TABLE accounts DROP COLUMN contractRole;
    DROP INDEX assetRole; ALTER TABLE accounts DROP COLUMN assetRole;
    DROP TABLE periods; DROP TABLE accounts; DROP TABLE budgets;
    DROP VIEW billBalances; ALTER TABLE bills DROP COLUMN due;
    DROP TABLE paymentRunLines; DROP TABLE paymentRuns; DROP TABLE apCredits; DROP TABLE apHolds;
    DROP TABLE apVoucherLines; DROP INDEX apVoucherRef; DROP TABLE apVouchers;
    DROP TABLE icEliminationLines; DROP TABLE icEliminations; DROP TABLE consolMaps; DROP TABLE consolMembers; DROP TABLE consolGroups;
    DROP TABLE fxRates; DROP TABLE entityCurrencies;
    DROP TABLE arDunningNotices; DROP TABLE arDunningRuns; DROP TABLE arReceiptLines; DROP TABLE arReceiptBatches;
    DROP TABLE arAdjustments; DROP TABLE arDisputes; DROP TABLE arInvoiceLines; DROP INDEX arInvoiceRef; DROP TABLE arInvoices;
    DROP VIEW lots; DROP VIEW history; DROP VIEW orderStatus;
    DROP TABLE rmaLines; DROP TABLE rmas; DROP TABLE priceLists; DROP TABLE salesHolds; DROP TABLE customerCredit;
    DROP VIEW salesLines; DROP VIEW reservations; DROP VIEW salesFlow; DROP TABLE salesDetails;
    DROP VIEW layers; DROP TABLE moves; DROP TRIGGER defaultBin;
    DROP TABLE cycleCountLines; DROP TABLE cycleCounts; DROP TABLE lotMeta; DROP VIEW stockHeld; DROP TABLE stockHolds;
    ALTER TABLE bins DROP COLUMN kind; ALTER TABLE bins DROP COLUMN zone; DROP TABLE bins;
    DROP INDEX itemCodes; ALTER TABLE items DROP COLUMN barcode;
    ALTER TABLE items DROP COLUMN costing; ALTER TABLE items DROP COLUMN serialized;
    ALTER TABLE events DROP COLUMN requestId; ALTER TABLE events DROP COLUMN operator;
    DROP TABLE taskUpdates; DROP TABLE assignments; DROP TABLE approvals; DROP TABLE users;
    DROP INDEX eventSource; DROP INDEX orderBills;
    ALTER TABLE events DROP COLUMN sourceId;
    ALTER TABLE events DROP COLUMN reason;
    ALTER TABLE orders DROP COLUMN cancelled;
    ALTER TABLE orders DROP COLUMN returned;
    ALTER TABLE bills DROP COLUMN voided;
    DROP TABLE moduleChanges;
    DROP TABLE changes; DROP TABLE contacts; DROP TABLE revision;
    ALTER TABLE orders DROP COLUMN description;
    DROP TABLE blanketReleaseLines; DROP TABLE blanketReleases; DROP TABLE blanketLines; DROP TABLE blankets;
    DROP TABLE poHolds; DROP TABLE poConfirmations; DROP TABLE poLineRevisions; DROP TABLE poRevisions;
    DROP TABLE purchaseLines; DROP TABLE purchaseOrders; DROP TABLE quotes;
    DROP INDEX orderEvents;
    ALTER TABLE items DROP COLUMN unit;
    ALTER TABLE items DROP COLUMN leadDays;
    CREATE VIEW lots AS SELECT itemId,lot,sum(CASE WHEN type IN ('sale','issue') THEN -qty ELSE qty END) AS qty
      FROM events WHERE type IN ('item','receive','sale','issue') GROUP BY itemId, lot;
    PRAGMA user_version = 0;
  `)
  init(db)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, schemaVersion)
  assert.deepEqual(read(), expected)
  send({ type: 'return', eventId: receipt, qty: 2 })
  const after = read()
  init(db)
  assert.deepEqual(read(), after)
  assert.equal(after.orders[0].unbilled, 0)
  assert.equal(after.items[0].qty, 4)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  db.exec('PRAGMA user_version = 9999')
  assert.throws(() => init(db), /Unsupported/)
  assert.deepEqual(read(), after)
})
