import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init, post, state } from './ledger.mjs'
import { statements } from './web/statements.js'
import { expiryStatus } from './web/warehouse.js'

function setup(t, costing, serialized=false) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db,{ type:'entity',name:'North' })
  const read = () => state(db)
  const send = cmd => post(db,{ entityId,reason:'Shelf audit',...cmd })
  const spec = { type:'item',sku:'A',name:'Part',supplier:'Supply',qty:0,pack:1,min:1,target:5,
    price:500,cost:100,barcode:'0001',costing,serialized }
  const itemId = send(spec)
  const binId = send({ type:'bin',warehouse:'East',name:'Rack 2' })
  const receive = (qty,cost,freight=0,serial='') => {
    const quoteId = send({ type:'quote',itemId,supplier:'Supply',cost,leadDays:2 })
    send({ type:'purchase',promised:'2027-02-01',lines:[{itemId,quoteId,qty}] })
    return send({ type:'receive',orderId:read().orders.at(-1).id,qty,freight,serial })
  }
  const expect = (qty,value) => {
    const s = read()
    assert.deepEqual([s.items[0].qty,s.items[0].value],[qty,value])
    assert.equal(s.stock.reduce((sum,r)=>sum+r.value,0),value)
    assert.equal(s.lines.filter(l=>l.account==='Inventory').reduce((sum,l)=>sum+l.debit-l.credit,0),value)
    for (const e of s.events) {
      const lines = s.lines.filter(l=>l.eventId===e.id)
      const moves = s.moves.filter(m=>m.eventId===e.id)
      assert.equal(lines.reduce((n,l)=>n+l.debit-l.credit,0),0)
      assert.equal(moves.reduce((n,m)=>n+m.qty,0),e.movement)
      assert.equal(moves.reduce((n,m)=>n+m.value,0),lines.filter(l=>l.account==='Inventory').reduce((n,l)=>n+l.debit-l.credit,0))
    }
  }
  const reject = cmd => {
    const before = read()
    assert.throws(()=>send(cmd),{status:400})
    assert.deepEqual(read(),before)
  }
  return {send,read,expect,receive,itemId,binId,reject,spec}
}

test('stock quantities, active reservations and open orders sum independently by item',t=>{
  const {send,read,receive,itemId,binId,expect,spec}=setup(t,'fifo')
  receive(4,100)
  receive(4,200)
  send({type:'transfer',itemId,toBinId:binId,qty:4})
  for (const qty of [2,3]) {
    send({type:'order',itemId,qty})
    const eventId=send({type:'estimate',itemId,qty,party:'Buyer'})
    send({type:'reserve',eventId,binId:qty===2?binId:read().bins[0].id})
  }
  send({...spec,sku:'B',barcode:'0002'})
  expect(8,1200)
  assert.deepEqual(read().items.map(i=>[i.qty,i.reserved,i.available,i.onOrder,i.suggested]),
    [[8,5,3,5,0],[0,0,0,0,5]])
})

test('FIFO preserves receipt layers through transfer, recount and partial customer refunds',t=>{
  const {send,receive,read,expect,itemId,binId,reject} = setup(t,'fifo')
  const first = receive(3,100,1)
  const second = receive(3,200)
  expect(6,901)
  send({type:'transfer',itemId,toBinId:binId,qty:4})
  assert.deepEqual(read().stock.map(s=>[s.qty,s.value]),[[2,400],[4,501]])
  reject({type:'return',eventId:first,qty:1})
  const sale = send({type:'sale',itemId,binId,party:'Customer',qty:4})
  expect(2,400)
  for (const value of [500,601,701,901]) {
    send({type:'return',eventId:sale,qty:1})
    expect(2+read().events.find(e=>e.id===sale).returned,value)
  }
  send({type:'count',itemId,binId,qty:3})
  expect(5,801)
  send({type:'return',eventId:second,qty:1})
  expect(4,601)
  send({type:'count',itemId,binId,qty:3})
  assert.equal(read().events.at(-1).movement,0)
  send({type:'count',itemId,binId,qty:0})
  expect(1,200)
  send({type:'count',itemId,qty:3})
  expect(3,400)
})

test('moving weighted average includes paid freight, protects reversals and depletes to zero',t=>{
  const {send,receive,read,expect,itemId,reject} = setup(t,'average')
  const first = receive(2,100,1)
  receive(3,200)
  reject({type:'reverse',eventId:first})
  send({type:'return',eventId:first,qty:1})
  expect(4,641)
  assert.equal(read().lines.at(-1).debit,60)
  const issue = send({type:'issue',itemId,project:'Test',qty:2})
  expect(2,320)
  send({type:'reverse',eventId:issue})
  expect(4,641)
  send({type:'sale',itemId,party:'Customer',qty:4})
  expect(0,0)
  assert.deepEqual(read().stock,[])
})

test('standard cost leaves freight in variance, reverses the whole posting and rejects invalid moves',t=>{
  const {send,receive,read,expect,itemId,binId,reject,spec} = setup(t,'standard')
  const receipt = receive(3,90,42)
  expect(3,300)
  assert.equal(read().lines.at(-1).debit,12)
  send({type:'entity',name:'South'})
  const foreign = read().bins.at(-1).id
  const transfer = {type:'transfer',itemId,toBinId:binId,qty:2}
  for (const cmd of [{...spec,sku:'B'},{...transfer,toBinId:foreign},{...transfer,binId:foreign},
    {...transfer,binId},{...transfer,qty:4},{...transfer,reason:' '},{...transfer,lot:'X'},
    {type:'count',itemId,binId,qty:-2},{type:'bin',warehouse:'EAST',name:'Rack 2'}]) reject(cmd)
  send({type:'modules',enabled:[]})
  reject(transfer)
  reject({type:'count',itemId,qty:1})
  send({type:'reverse',eventId:receipt})
  expect(0,0)
  assert.deepEqual(statements(read(),1,read().events.at(-1).postingDate.slice(0,4)).flows[0],
    {key:'operating',inflow:42,outflow:42,net:0})
  assert.equal(read().lines.filter(l=>l.account==='Cash').reduce((sum,l)=>sum+l.debit-l.credit,0),0)
})

test('one quote for two serialized units requires separate serials and restores the selected return',t=>{
  const {send,read,receive,itemId,reject}=setup(t,'fifo',true)
  receive(1,200,0,'SN1')
  receive(1,210,0,'SN2')
  const eventId=send({type:'estimate',itemId,qty:2,party:'Shop'})
  const lines=read().stock.map(({binId,serial})=>({eventId,binId,qty:1,serial}))
  reject({type:'reserve',eventId,lines:[{...lines[0],qty:2}]})
  reject({type:'reserve',eventId,lines:[lines[0],lines[0]]})
  const order=send({type:'reserve',eventId,lines})
  const pick=read().sales.filter(r=>r.documentId===order).map(r=>({eventId:r.id,qty:1}))
  const shipment=send({type:'ship',eventId:order,lines:pick})
  const invoice=send({type:'invoice',eventId:shipment})
  const source=read().sales.find(r=>r.documentId===invoice && r.serial==='SN2')
  send({type:'credit',eventId:invoice,lines:[{eventId:source.id,qty:1}]})
  assert.deepEqual(read().stock.filter(s=>s.qty).map(s=>s.serial),['SN2'])
  assert.equal(read().items[0].value,210)
})

test('serial number follows individual units across locations, issues and their corrections',t=>{
  const {send,read,receive,expect,itemId,binId,reject} = setup(t,'fifo',true)
  receive(1,200,0,'SN1')
  const orderId = send({type:'order',itemId,qty:3})
  const receipt = {type:'receive',orderId,qty:1}
  reject(receipt)
  reject({...receipt,qty:2,serial:'SN2'})
  reject({...receipt,binId,serial:'SN1'})
  send({...receipt,serial:'SN2'})
  send({type:'transfer',itemId,toBinId:binId,qty:1,serial:'SN1'})
  const sale = {type:'sale',itemId,party:'C',qty:1,serial:'SN1'}
  reject(sale)
  const id = send({...sale,binId})
  expect(1,100)
  reject({...receipt,serial:'SN1'})
  send({type:'return',eventId:id,qty:1})
  expect(2,300)
  assert.equal(read().stock.find(s=>s.serial==='SN1').binId,binId)
})

test('expiryStatus classifies expired, expiring-soon and OK lots sorted by expiry date', () => {
  const lots = [
    { itemId: 1, lot: 'L-OK', expiryDate: '2027-03-01', notes: '' },
    { itemId: 1, lot: 'L-EXP', expiryDate: '2026-12-01', notes: 'Expired' },
    { itemId: 1, lot: 'L-SOON', expiryDate: '2026-12-25', notes: 'Use first' }
  ]
  const stock = [{ itemId: 1, lot: 'L-EXP', qty: 4 }, { itemId: 1, lot: 'L-SOON', qty: 2 }, { itemId: 1, lot: 'L-OK', qty: 5 }]
  const res = expiryStatus(lots, stock, '2026-12-13', 30)
  assert.deepEqual(res.map(r => [r.lot, r.status, r.onHand]), [
    ['L-EXP', 'expired', 4],
    ['L-SOON', 'expiring', 2],
    ['L-OK', 'ok', 5]
  ])
})

test('quarantine holds gate picking/sales/scrap/reservations, scrap reverses cleanly, and cycle counts post variances', t => {
  const { send, receive, read, expect, itemId, binId, reject } = setup(t, 'fifo')
  const mainBin = read().bins[0].id
  send({ type: 'bin', binId, warehouse: 'East', name: 'QC Cage', zone: 'Zone Q', kind: 'quarantine' })
  assert.equal(read().bins.find(b => b.id === binId).kind, 'quarantine')

  receive(4, 100)
  receive(4, 200)
  const today = new Date().toISOString().slice(0, 10)
  send({ type: 'lotMeta', itemId, lot: 'LOT-A', expiryDate: '2028-06-30', notes: 'Cool dry' })
  reject({ type: 'lotMeta', itemId, lot: '', expiryDate: '2028-06-30' })

  // Hold 5 of 8 in mainBin: only 3 unheld remain
  send({ type: 'stockHold', action: 'hold', itemId, binId: mainBin, qty: 5, code: 'qc', reason: 'Awaiting COA' })
  assert.equal(read().items[0].held, 5)
  assert.equal(read().items[0].available, 3)

  // Cannot sell, issue, transfer, scrap, or reserve more than unheld 3; cannot hold more than free 3
  reject({ type: 'sale', itemId, binId: mainBin, party: 'C', qty: 4 })
  reject({ type: 'issue', itemId, binId: mainBin, project: 'J1', qty: 4 })
  reject({ type: 'transfer', itemId, binId: mainBin, toBinId: binId, qty: 4 })
  reject({ type: 'scrap', itemId, binId: mainBin, qty: 4, reason: 'Blocked' })
  const est = send({ type: 'estimate', itemId, qty: 4, party: 'C' })
  reject({ type: 'reserve', eventId: est, binId: mainBin })
  reject({ type: 'stockHold', action: 'hold', itemId, binId: mainBin, qty: 4, reason: 'Over hold' })

  // Release 2 holds -> 5 available; scrap 1 (FIFO takes oldest $100 unit) -> 7 on hand ($1100 value); reverse scrap restores $100
  send({ type: 'stockHold', action: 'release', itemId, binId: mainBin, qty: 2, code: 'qc', reason: 'Sampled OK' })
  assert.equal(read().items[0].available, 5)
  const scrapEv = send({ type: 'scrap', itemId, binId: mainBin, qty: 1, code: 'damaged', reason: 'Crushed carton' })
  expect(7, 1100)
  send({ type: 'reverse', eventId: scrapEv, reason: 'Actually usable' })
  expect(8, 1200)
  send({ type: 'stockHold', action: 'release', itemId, binId: mainBin, qty: 3, reason: 'Batch cleared' })
  assert.equal(read().items[0].held, 0)

  // Audited Cycle Count workflow: create blind sheet, enter partial/complete counts, post adjustment (-2 @ FIFO = -$200)
  const ccId = send({ type: 'cycleCountCreate', warehouse: 'Main', blind: true, assignee: 'Lee' })
  const lineId = read().cycleCountLines.find(l => l.countId === ccId).id
  reject({ type: 'cycleCountPost', countId: ccId, reason: 'Not counted yet' })
  send({ type: 'cycleCountEnter', countId: ccId, lines: [{ lineId, countedQty: 6 }] })
  assert.equal(read().cycleCounts.find(c => c.id === ccId).status, 'counted')
  send({ type: 'cycleCountPost', countId: ccId, reason: 'Cycle variance approved', postingDate: today })
  const afterCc = read()
  assert.equal(afterCc.cycleCounts.find(c => c.id === ccId).status, 'posted')
  assert.ok(afterCc.cycleCountLines.find(l => l.id === lineId).eventId > 0)
  expect(6, 1000)

  // Open cycle count can be cancelled, and warehouse module switch blocks new warehouse commands
  const cc2 = send({ type: 'cycleCountCreate', warehouse: 'Main' })
  send({ type: 'cycleCountCancel', countId: cc2, reason: 'Duplicate sheet' })
  assert.equal(read().cycleCounts.find(c => c.id === cc2).status, 'cancelled')

  send({ type: 'modules', enabled: ['purchasing', 'sales', 'jobs', 'finance'] })
  reject({ type: 'stockHold', action: 'hold', itemId, binId: mainBin, qty: 1, reason: 'Disabled' })
  reject({ type: 'cycleCountCreate', warehouse: 'Main' })
})
