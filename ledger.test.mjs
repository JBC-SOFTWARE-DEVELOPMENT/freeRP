import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'

const item = {
  type: 'item', sku: 'FC-3', name: 'Filter', supplier: 'North',
  qty: 3, min: 5, target: 10, pack: 1, cost: 201, price: 399
}

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'Main' })
  const send = command => post(db, { entityId, ...command })
  const itemId = send(item)
  return { db, send, itemId, read: () => state(db) }
}

test('reorder accounts for pending units, partial receipts, minimum and pack rounding', t => {
  const { send, itemId, read } = setup(t)
  assert.equal(read().items[0].suggested, 7)
  const orderId = send({ type: 'order', itemId, qty: 7 })
  assert.equal(read().items[0].suggested, 0)
  send({ type: 'receive', orderId, qty: 3 })
  const stock = read().items[0]
  assert.deepEqual([stock.qty, stock.onOrder, stock.suggested], [6, 4, 0])
  send({ ...item, sku: 'PACK', pack: 4 })
  assert.equal(read().items[1].suggested, 8)
  send({ ...item, sku: 'MIN', qty: 5 })
  assert.equal(read().items[2].suggested, 0)
})

test('three-way match, cash sale, job issue and payment reconcile per event', t => {
  const { send, itemId, read } = setup(t)
  const orderId = send({ type: 'order', itemId, qty: 5 })
  send({ type: 'receive', orderId, qty: 4, lot: ' Batch A ' })
  const billId = send({ type: 'bill', orderId, ref: 'INV-1', qty: 3, cost: 201 })
  send({ type: 'pay', billId })
  send({ type: 'sale', itemId, qty: 3, party: 'Shop' })
  send({ type: 'issue', itemId, qty: 2, project: 'Pump', lot: 'Batch A', person: 'Lee', department: 'Service' })
  const { events, lines, items, bills, lots } = read()
  assert.equal(bills[0].paid, true)
  assert.equal(items[0].qty, 2)
  assert.equal(lots.length, 1)
  assert.deepEqual({ ...lots[0] }, { itemId, lot: 'Batch A', qty: 2 })
  const issue = events.at(-1)
  assert.deepEqual([issue.person, issue.department, issue.project, issue.amount], ['Lee', 'Service', 'Pump', 402])
  const totals = {}
  for (const event of events) {
    const journal = lines.filter(line => line.eventId === event.id)
    assert.equal(journal.length === 0, event.type === 'order')
    assert.equal(journal.reduce((n, line) => n + line.debit - line.credit, 0), 0)
    for (const { account, debit, credit } of journal) totals[account] = (totals[account] ?? 0) + debit - credit
  }
  assert.deepEqual(totals, {
    Inventory: 402, 'Opening equity': -603, 'Received not billed': -201, 'Accounts payable': 0,
    Cash: 594, Sales: -1197, 'Cost of goods sold': 603, 'Job costs': 402
  })
})

test('invalid commands leave documents, lots, journal and company boundaries unchanged', t => {
  const { send, itemId, read } = setup(t)
  const other = send({ type: 'entity', name: 'Branch' })
  send({ ...item, entityId: other, qty: 0 })
  const orderId = send({ type: 'order', itemId, qty: 7 })
  send({ type: 'receive', orderId, qty: 4, lot: 'L1' })
  const bill = { type: 'bill', orderId, qty: 3, ref: 'a', cost: 201 }
  const billId = send(bill)
  send({ type: 'pay', billId })
  const second = send({ type: 'order', itemId, qty: 1 })
  send({ type: 'receive', orderId: second, qty: 1, lot: 'L1' })
  const open = send({ ...bill, ref: 'b', qty: 1 })
  const before = read()
  for (const invalid of [
    { ...item, sku: 'fc-3' }, { ...item, sku: 'D', cost: 10.1 },
    { type: 'order', itemId, qty: -1 }, { type: 'order', itemId, qty: '1' },
    { type: 'order', itemId, qty: 1, entityId: other },
    { type: 'receive', orderId, qty: 1, entityId: other },
    { type: 'receive', orderId, qty: 4 }, { type: 'receive', orderId, qty: 1, person: 0 },
    { ...bill, ref: 'c', qty: 1 }, { ...bill, orderId: second, ref: ' A ', qty: 1 },
    { ...bill, orderId: second, ref: 'd', qty: 1, cost: 200 },
    { type: 'pay', billId }, { type: 'pay', billId: open, entityId: other },
    { type: 'sale', itemId, qty: 4, party: 'Shop' },
    { type: 'sale', itemId, qty: 6, party: 'Shop', lot: 'L1' },
    { type: 'issue', itemId, qty: 1, project: 'Pump', lot: 'l1' },
    { type: 'issue', itemId, qty: 1, project: ' ' }
  ]) assert.throws(() => send(invalid), { status: 400 })
  assert.deepEqual(read(), before)
})

test('nested postings preserve caller transaction, overflow rolls back', t => {
  const { db, send, read } = setup(t)
  db.exec('BEGIN')
  const large = { ...item, qty: 1000000, cost: 1000000000 }
  for (let i = 1; i <= 9; i++) send({ ...large, sku: String(i) })
  assert.throws(() => send({ ...large, sku: '10' }), { status: 400 })
  assert.equal(read().items.length, 10)
  db.exec('ROLLBACK')
  assert.equal(read().items.length, 1)
})
