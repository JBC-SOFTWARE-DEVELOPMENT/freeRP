import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { demandPlan, supplierPerformance } from './web/procurement.js'

test('lead time estimate nets returns and inbound units, excludes old or reversed issues and rounds packs',()=>{
  const item = {id:1,pack:5,qty:5,available:2,onOrder:4,leadDays:8}
  const sale = {itemId:1,postingDate:'2026-12-10',created:'2026-12-11',qty:26,returned:2,type:'sale'}
  const events = [sale,{...sale,type:'issue',qty:5,returned:0},{...sale,reversed:true},
    {...sale,postingDate:'2026-11-10'},{...sale,type:'transfer'}]
  const now = Date.parse('2026-12-12')
  assert.deepEqual(demandPlan([item],events,now,7),[{item,used:29,demand:8,safety:7,buy:10}])
  assert.equal(demandPlan([item],events,now,0)[0].buy,5)
  const shipped=[{...sale,id:3,type:'ship',returned:0},{...sale,id:4,type:'ship',returned:0},
    {type:'unship',sourceId:4},{type:'invoice',sourceId:3,id:6},{type:'credit',sourceId:6,qty:5}]
  assert.equal(demandPlan([item],shipped,now,7)[0].used,21)
  assert.equal(demandPlan([{...item,onOrder:20}],events,now,7)[0].buy,0)
})

test('supplier performance separates late receipts from open lines and ignores reversals', () => {
  const rows = [1,2,3,4].map(id => ({id,open:id===3 ? 2 : 0,cancelled:id===4 ? 1 : 0,returned:id===2 ? 1 : 0}))
  const doc = {supplier:'West',promised:'2026-12-10',rows}
  const events = [1,2,3,4].map(orderId => ({orderId,type:'receive',postingDate:'2026-12-09',created:'2026-12-12T12:00:00'}))
  events.push({...events[1],postingDate:'2026-12-11'},{...events[0],postingDate:'2026-12-12',reversed:true})
  assert.deepEqual(supplierPerformance([doc],events.reverse(),'2026-12-12'),
    [{supplier:'West',onTime:1,late:1,overdue:1,returns:1}])
})

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db, { type: 'entity', name: 'Store' })
  const send = command => post(db, { entityId, ...command })
  const product = { type: 'item', name: 'Coupling', supplier: 'West', qty: 0,
    min: 5, target: 10, pack: 1, cost: 800, price: 1200 }
  const a = send({ ...product, sku: 'A' })
  const b = send({ ...product, sku: 'B' })
  const c = send({ ...product, sku: 'C', supplier: 'East' })
  const quote = { type: 'quote', itemId: c, supplier: 'West', cost: 875, leadDays: 6 }
  const quoteId = send(quote)
  const lines = [{ itemId: a, qty: 2 }, { itemId: b, qty: 3 }, { itemId: c, qty: 4, quoteId }]
  const po = { type: 'purchase', promised: '2028-02-29', lines, person: 'Lee', project: 'Job 2', department: 'Shop' }
  const read = () => state(db)
  function reject(command) {
    const before = read()
    assert.throws(() => send(command), { status: 400 })
    assert.deepEqual(read(), before)
  }
  return { db, send, read, reject, product, quote, po, a, b, c }
}

test('one supplier invoice across received PO lines is atomic and cannot duplicate a reference', t => {
  const {send,read,reject,po} = setup(t)
  const purchaseId = send(po)
  const lines = read().orders.map(o => ({orderId:o.id,qty:o.qty,cost:o.cost}))
  const match = {type:'match',purchaseId,ref:'Vendor-42',lines}
  for (const l of lines.slice(0,2)) send({...l,type:'receive'})
  reject(match)
  reject({...match,lines:[lines[0],lines[0]]})
  reject({...match,lines:[lines[0],{...lines[1],cost:99}]})
  const other = send(po)
  reject({...match,purchaseId:other,lines:[lines[0]]})
  send({...match,lines:lines.slice(0,2)})
  assert.equal(read().bills.length,2)
  assert.equal(read().events.at(-1).project,'Job 2')
  send({...lines[2],type:'receive'})
  reject({...match,lines:lines.slice(2)})
  reject({...lines[2],type:'bill',ref:match.ref,sameInvoice:true})
  send({...match,ref:'Vendor-43',lines:lines.slice(2)})
  assert.equal(read().bills.length,3)
})

test('multi-line purchase keeps legacy orders separate and each receipt against its own line', t => {
  const { db, send, read, po, a } = setup(t)
  const legacy = send({ type: 'order', itemId: a, qty: 1 })
  const id = send(po)
  const before = read()
  const header = before.purchaseOrders[0]
  assert.equal(header.id, id)
  assert.equal(header.promised, po.promised)
  assert.equal(header.supplier, 'West')
  assert.deepEqual(header.lines, before.orders.filter(o => o.id !== legacy).map(o => o.id))
  assert.deepEqual(before.purchaseLines.map(l => l.quoteId), [null, null, po.lines[2].quoteId])
  assert.deepEqual(before.items.map(i => i.onOrder), [3, 3, 4])
  for (const event of before.events.filter(e => header.lines.includes(e.orderId))) {
    assert.deepEqual([event.party, event.person, event.project, event.department], ['West', 'Lee', 'Job 2', 'Shop'])
  }
  const [first, second, third] = header.lines
  send({ type: 'receive', orderId: first, qty: 1 })
  send({ type: 'receive', orderId: second, qty: 2 })
  send({ type: 'cancel', orderId: first, reason: 'No further need' })
  assert.deepEqual(read().orders.filter(o => header.lines.includes(o.id) && o.open).map(o => [o.id, o.open]),
    [[second, 1], [third, 4]])
  const after = read()
  init(db)
  assert.deepEqual(read(), after)
})

test('quotes fix the supplier and invoice price while stock uses standard cost', t => {
  const { send, read, reject, po, quote } = setup(t)
  send(po)
  const order = read().orders.at(-1)
  assert.equal(order.cost, 875)
  const orderId = order.id
  send({ ...quote, cost: 745, leadDays: 0 })
  const receipt = send({ type: 'receive', orderId, qty: 2 })
  const lines = read().lines.filter(l => l.eventId === receipt)
  assert.equal(lines.find(l => l.account === 'Inventory').debit, 1600)
  assert.equal(lines.find(l => l.account === 'Received not billed').credit, 1750)
  assert.equal(lines.reduce((sum, l) => sum + l.debit - l.credit, 0), 0)
  const bill = { type: 'bill', orderId, qty: 2, ref: 'INV' }
  reject({ ...bill, cost: 800 })
  const billId = send({ ...bill, cost: 875 })
  send({ type: 'pay', billId })
  assert.deepEqual(read().events.filter(e => e.orderId === orderId).map(e => [e.party, e.amount]),
    [['West', 3500], ['West', 1750], ['West', 1750], ['West', 1750]])
  assert.equal(read().orders.at(-1).unbilled, 0)
  assert.equal(read().items.at(-1).cost, 800)
})

test('invalid lines, dates, offers and foreign company references roll back the entire PO', t => {
  const { send, reject, product, po, quote, b, c } = setup(t)
  const other = send({ type: 'entity', name: 'Branch' })
  const itemId = send({ ...product, sku: 'X', entityId: other })
  const foreign = send({ ...quote, entityId: other, itemId })
  const [first, second, third] = po.lines
  for (const line of [first, null, { itemId }, { itemId: c, qty: 1 }, { itemId: b, qty: -1 },
    { ...third, quoteId: foreign }, { ...second, quoteId: third.quoteId }, { ...third, quoteId: '1' }]) {
    reject({ ...po, lines: [first, line] })
  }
  for (const promised of ['2027-02-29', '2028-13-01', '2028-04-31', '2028-1-01', null, '']) reject({ ...po, promised })
  for (const lines of [[], null, 1]) reject({ ...po, lines })
  for (const invalid of [{ cost: 0 }, { cost: 3.4 }, { leadDays: -1 }, { leadDays: 3651 },
    { leadDays: '1' }, { supplier: ' ' }, { itemId }]) reject({ ...quote, ...invalid })
  send({ type: 'modules', enabled: [] })
  reject(po)
  reject(quote)
})
