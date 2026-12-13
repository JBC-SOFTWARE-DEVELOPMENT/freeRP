import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init,post,state } from './ledger.mjs'
import { statements } from './web/statements.js'
import { resolveCustomerPrice, creditUsage } from './web/sales.js'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  init(db)
  const entityId = post(db,{type:'entity',name:'Shop'})
  const send = (type,fields={}) => post(db,{type,entityId,...fields})
  const itemId = send('item',{name:'Parts',sku:'P',supplier:'Depot',qty:6,cost:101,price:500,pack:1,min:3,target:8,costing:'fifo'})
  const customer = {itemId,qty:5,party:'Buyer',terms:30,project:'Truck'}
  const read = ()=>state(db)
  const reject = (type,fields) => {
    const before=read()
    assert.throws(()=>send(type,fields),{status:400})
    assert.deepEqual(read(),before)
  }
  const row = id=>read().sales.find(s=>s.id===id)
  const account = name=>read().lines.filter(l=>l.account===name).reduce((s,l)=>s+l.debit-l.credit,0)
  function reconcile() {
    const s=read()
    assert.equal(account('Inventory'),s.items[0].value)
    assert.equal(account('Accounts receivable'),s.sales.reduce((n,r)=>n+r.balance,0))
    assert.equal(s.lines.reduce((n,l)=>n+l.debit-l.credit,0),0)
    assert.equal(s.items[0].available,s.items[0].qty-s.stock.reduce((n,r)=>n+r.reserved,0))
  }
  const doc=id=>read().sales.filter(l=>l.documentId===id)
  return {send,itemId,customer,read,row,account,reject,reconcile,doc}
}

test('a split order holds exactly the quote, rolls back on a bad last bin and rounds invoice tax once',t=>{
  const {itemId,send,reject,read,doc,row,account,reconcile}=setup(t)
  const binId=read().stock[0].binId
  const second=send('bin',{warehouse:'West',name:'B'})
  send('transfer',{itemId,toBinId:second,qty:1,reason:'Stage'})
  const eventId=send('estimate',{party:'Customer',qty:2,itemId,price:5})
  const a={eventId,binId,qty:1},b={...a,binId:second}
  for (const lines of [[],[a],[a,a],[a,b,b],[a,{...b,lot:'missing'}],[{...a,qty:2},b]]) reject('reserve',{eventId,lines})
  const order=send('reserve',{eventId,lines:[a,b]})
  reject('reserve',{eventId,lines:[a,b]})
  reject('ship',{eventId:order,qty:1})
  const lines=doc(order).map(r=>({eventId:r.id,qty:1}))
  reject('ship',{eventId:order,lines:[lines[0],lines[0]]})
  const shipment=send('ship',{eventId:order,lines})
  send('unship',{eventId:shipment,reason:'Wrong route'})
  assert.equal(read().items[0].reserved,2)
  const again=send('ship',{eventId:order,lines})
  const invoice=send('invoice',{eventId:again,taxRate:1000})
  assert.deepEqual(doc(invoice).map(l=>l.amount),[6,5])
  assert.equal(account('Sales tax payable'),-1)
  reject('credit',{eventId:invoice,qty:1,reason:'Choose a line'})
  send('credit',{eventId:invoice,lines:doc(invoice).map(r=>({eventId:r.id,qty:1})),reason:'Returned'})
  assert.equal(account('Sales tax payable'),0)
  assert.equal(row(invoice).remaining,0)
  assert.equal(read().stock.find(s=>s.binId===second).qty,1)
  reconcile()
})

test('combined shipments settle across item lines including historical aging, corrections and later returns',t=>{
  const {itemId,send,reject,read,doc,account}=setup(t)
  const other=send('item',{name:'Seal',sku:'S',supplier:'Parts',qty:3,cost:100,price:1000,pack:1,min:1,target:3})
  const lines=[{itemId,qty:2},{itemId:other,qty:1}]
  const estimate=send('estimate',{party:'Buyer',lines})
  reject('reserve',{eventId:estimate})
  const allocation=doc(estimate).map(r=>({eventId:r.id,qty:r.qty,binId:read().stock[0].binId}))
  reject('reserve',{eventId:estimate,lines:allocation.slice(0,1)})
  const order=send('reserve',{eventId:estimate,lines:allocation})
  const [a,b]=doc(order).map(r=>send('ship',{eventId:order,lines:[{eventId:r.id,qty:r.qty}]}))
  for (const {party,terms} of [{party:'Buyer',terms:5},{party:'Someone else',terms:0}]) {
    const q=send('estimate',{party,itemId,terms,qty:1})
    const c=send('ship',{eventId:send('reserve',{eventId:q}),qty:1})
    reject('invoice',{eventId:a,shipmentIds:[a,c]})
  }
  reject('invoice',{eventId:a,shipmentIds:[a,a]})
  const eventId=send('invoice',{eventId:a,shipmentIds:[a,b]})
  reject('invoice',{eventId:a})
  const [first,last]=doc(eventId)
  const aging=()=>statements(read(),1,first.postingDate.slice(0,7)).open.map(r=>r.balance)
  assert.deepEqual(aging(),[2000])
  reject('collect',{eventId:last.id,amount:1000})
  const cash=send('collect',{eventId,amount:1000})
  assert.deepEqual(aging(),[1000])
  send('credit',{eventId,lines:[{eventId:first.id,qty:2}],reason:'Return'})
  assert.equal(account('Accounts receivable'),0)
  assert.deepEqual(doc(eventId).map(l=>l.balance),[0,null])
  assert.deepEqual(aging(),[])
  reject('refund',{eventId,amount:1})
  reject('collect',{eventId,amount:1})
  send('credit',{eventId,lines:[{eventId:last.id,qty:1}],reason:'Return'})
  assert.deepEqual(aging(),[-1000])
  const refund=send('refund',{eventId,amount:1000})
  reject('undoCash',{eventId:cash,reason:'Undo refund first'})
  send('undoCash',{eventId:refund,reason:'Incorrect'})
  send('undoCash',{eventId:cash,reason:'Incorrect'})
  assert.deepEqual(aging(),[])
  assert.equal(account('Cash'),0)
  assert.equal(account('Cost of goods sold'),0)
})

test('a later credit on a sibling blocks backdated settlement and aging retains prior balances',t=>{
  const postingDate=new Date().toISOString().slice(0,10)
  const later=postingDate.slice(0,7)+'-01'
  const earlier=new Date(Date.parse(later)-86400000).toISOString().slice(0,10)
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  init(db)
  const entityId=post(db,{type:'entity',name:'Timeline'})
  const add=(type,fields)=>post(db,{entityId,type,postingDate:earlier,...fields})
  const itemId=add('item',{name:'Part',sku:'P',supplier:'Depot',qty:3,cost:100,price:500,pack:1,min:1,target:3})
  const shipment=()=>add('ship',{eventId:add('reserve',{eventId:add('estimate',{itemId,qty:1,party:'Shop'})}),qty:1})
  const first=shipment()
  const eventId=add('invoice',{eventId:first,shipmentIds:[first,shipment()]})
  const last=state(db).sales.at(-1)
  add('credit',{eventId,postingDate:later,reason:'Return',lines:[{eventId:last.id,qty:1}]})
  assert.throws(()=>add('collect',{eventId,amount:500}),/later/)
  assert.deepEqual(statements(state(db),entityId,earlier.slice(0,7)).open.map(d=>d.balance),[1000])
  assert.deepEqual(statements(state(db),entityId,later.slice(0,7)).open.map(d=>d.balance),[500])
})

test('quote and reservation protect stock across all warehouse exits and can be released',t=>{
  const {itemId,customer,send,read,row,reject,reconcile} = setup(t)
  const lead = send('lead',customer)
  const quote = send('estimate',{eventId:lead})
  reject('estimate',{eventId:lead})
  const order = send('reserve',{eventId:quote})
  reject('reserve',{eventId:quote})
  const other = send('estimate',customer)
  reject('reserve',{eventId:other})
  const toBinId = send('bin',{warehouse:'Secondary',name:'B'})
  for(const type of ['sale','issue','transfer','count']) reject(type,{...customer,qty:2,toBinId,reason:'Test'})
  const [i] = read().items
  assert.deepEqual([i.qty,i.reserved,i.available,i.suggested],[6,5,1,7])
  reject('ship',{eventId:order,qty:6})
  reject('invoice',{eventId:order})
  const shipment = send('ship',{eventId:order,qty:3})
  assert.equal(row(order).remaining,2)
  send('unship',{eventId:shipment,reason:'Mistake'})
  assert.equal(row(order).remaining,5)
  reject('invoice',{eventId:shipment})
  const next = send('ship',{eventId:order,qty:2})
  send('release',{eventId:order,reason:'Cancelled'})
  assert.equal(row(order).remaining,0)
  assert.equal(read().items[0].available,4)
  send('invoice',{eventId:next})
  send('decline',{eventId:other,reason:'Lost'})
  reject('reserve',{eventId:other})
  reconcile()
})

test('partial shipping, collections, returns, overpayment refunds and cash corrections reconcile',t=>{
  const {send,customer,account,read,reject,row,reconcile}=setup(t)
  const quote = send('estimate',customer)
  const order = send('reserve',{eventId:quote})
  const shipment = send('ship',{eventId:order,qty:3})
  assert.equal(account('Shipped not invoiced'),303)
  assert.equal(account('Sales'),0)
  const eventId = send('invoice',{eventId:shipment})
  assert.equal(row(eventId).amount,1500)
  assert.equal(row(eventId).project,'Truck')
  assert.equal(Date.parse(row(eventId).due)-Date.parse(row(eventId).created.slice(0,10)),30*86400000)
  assert.equal(account('Shipped not invoiced'),0)
  assert.equal(account('Cost of goods sold'),303)
  reject('invoice',{eventId:shipment})
  reject('unship',{eventId:shipment,reason:'No'})
  reject('collect',{eventId,amount:1501})
  reject('credit',{eventId,qty:4,reason:'No'})
  const paid = send('collect',{eventId,amount:1200})
  assert.equal(row(eventId).balance,300)
  send('credit',{eventId,qty:1,reason:'Damaged'})
  assert.equal(row(eventId).balance,-200)
  reject('collect',{eventId,amount:10})
  reject('refund',{eventId,amount:201})
  const refund = send('refund',{eventId,amount:200})
  reconcile()
  assert.equal(row(eventId).balance,0)
  assert.equal(account('Cash'),1000)
  assert.equal(account('Sales'),-1000)
  assert.equal(account('Cost of goods sold'),202)
  reject('undoCash',{eventId:paid,reason:'Test'})
  send('undoCash',{eventId:refund,reason:'Wrong cash'})
  reject('undoCash',{eventId:refund,reason:'Repeat'})
  send('undoCash',{eventId:paid,reason:'Wrong cash'})
  assert.deepEqual(statements(read(),1,row(eventId).postingDate.slice(0,4)).flows[0],
    {key:'operating',inflow:1400,outflow:1400,net:0})
  assert.equal(row(eventId).balance,1000)
  send('credit',{eventId,qty:2,reason:'Rest returned'})
  reject('credit',{eventId,qty:1,reason:'Again'})
  assert.equal(account('Cost of goods sold'),0)
  assert.equal(account('Cash'),0)
  assert.equal(read().items[0].qty,6)
  reconcile()
})

test('sales respect company, module, source type and quantity boundaries',t=>{
  const {customer,send,reject,reconcile}=setup(t)
  const eventId = send('estimate',customer)
  const entityId=send('entity',{name:'Branch'})
  reject('reserve',{entityId,eventId})
  reject('estimate',{...customer,entityId})
  reject('estimate',{...customer,terms:-1})
  reject('invoice',{eventId})
  reject('ship',{eventId,qty:1})
  reject('decline',{eventId})
  send('modules',{enabled:['warehouse']})
  reject('reserve',{eventId})
  reject('lead',customer)
  for (const extra of [
    {type:'creditLimit',customer:'Buyer',creditLimit:100},
    {type:'salesHold',documentId:1,action:'hold',reason:'Off'},
    {type:'priceRule',customer:'*',itemId:customer.itemId,minQty:2,price:400},
    {type:'rmaCreate',invoiceId:1,reason:'Off',lines:[{eventId:1,qty:1}]},
    {type:'rmaProcess',rmaId:1,reason:'Off'},
    {type:'rmaCancel',rmaId:1,reason:'Off'}
  ]) {
    assert.throws(()=>send(extra.type,extra),{status:400})
  }
  reconcile()
})

test('resolveCustomerPrice and creditUsage calculate contract tiers and live credit exposure',()=>{
  const item = { id: 1, price: 1000 }
  const rules = [
    { id: 1, itemId: 1, customer: '*', minQty: 5, price: 900, startDate: '', endDate: '' },
    { id: 2, itemId: 1, customer: '*', minQty: 20, price: 800, startDate: '2026-01-01', endDate: '2026-12-31' },
    { id: 3, itemId: 1, customer: 'Acme', minQty: 1, price: 850, startDate: '', endDate: '' },
    { id: 4, itemId: 1, customer: 'Acme', minQty: 10, price: 750, startDate: '2026-06-01', endDate: '' }
  ]
  assert.equal(resolveCustomerPrice(rules, item, 'Walk-in', 3, '2026-06-15').price, 1000)
  assert.equal(resolveCustomerPrice(rules, item, 'Walk-in', 5, '2026-06-15').price, 900)
  assert.equal(resolveCustomerPrice(rules, item, 'Walk-in', 20, '2026-06-15').price, 800)
  assert.equal(resolveCustomerPrice(rules, item, 'Walk-in', 20, '2027-01-01').price, 900)
  assert.equal(resolveCustomerPrice(rules, item, 'acme', 12, '2026-05-01').price, 850)
  assert.equal(resolveCustomerPrice(rules, item, 'acme', 12, '2026-06-15').price, 750)

  const usage = creditUsage([
    { type: 'invoice', party: 'Acme', balance: 2500 },
    { type: 'invoice', party: 'Acme', balance: null },
    { type: 'ship', party: 'Acme', remaining: 1, amount: 1200 },
    { type: 'reserve', party: 'Acme', remaining: 2, price: 500 },
    { type: 'reserve', party: 'Other', remaining: 10, price: 500 }
  ], 'acme', { creditLimit: 4000, creditStop: 0 })
  assert.deepEqual(usage, { ar: 2500, shipped: 1200, reserved: 1000, exposure: 4700, limit: 4000, stop: false, overLimit: true, available: 0 })
})

test('credit limits trigger auto-holds, price rules manage contract tiers, and RMAs handle restock and scrap',t=>{
  const {itemId,send,reject,read,doc,row,account}=setup(t)
  const secondItem=send('item',{name:'Gasket',sku:'G',supplier:'Depot',qty:4,cost:200,price:600,pack:1,min:1,target:5})
  const checkTotals=()=>{
    const s=read()
    assert.equal(s.lines.reduce((n,l)=>n+l.debit-l.credit,0),0)
    assert.equal(account('Inventory'),s.items.reduce((n,i)=>n+i.value,0))
    assert.equal(account('Accounts receivable'),s.sales.reduce((n,r)=>n+(r.balance ?? 0),0))
  }

  // Price rules: wildcard, customer override, upsert, validation and delete
  const wild=send('priceRule',{customer:'*',itemId,minQty:2,price:450,startDate:'2025-01-01',endDate:'2035-12-31',notes:'Bulk tier'})
  const custom=send('priceRule',{customer:'Buyer',itemId,minQty:2,price:420,notes:'Contract rate'})
  send('priceRule',{customer:'Buyer',itemId,minQty:2,price:410,notes:'Renewed rate'})
  assert.equal(read().priceLists.find(p=>p.id===custom).price,410)
  reject('priceRule',{customer:'Buyer',itemId,minQty:1,price:300,startDate:'2026-05-10',endDate:'2026-05-01'})
  send('priceRule',{delete:true,id:wild})
  assert.equal(read().priceLists.some(p=>p.id===wild),false)

  // Credit limit triggers automatic hold when reserving beyond $10.00
  send('creditLimit',{customer:'Buyer',creditLimit:1000,creditStop:false,notes:'Net 30 tier'})
  const q1=send('estimate',{party:'Buyer',lines:[{itemId,qty:2,price:410},{itemId:secondItem,qty:1,price:600}]})
  const binId=read().stock[0].binId
  const so1=send('reserve',{eventId:q1,lines:doc(q1).map(l=>({eventId:l.id,qty:l.qty,binId}))})
  assert.equal(read().salesHolds.at(-1).documentId,so1)
  assert.equal(read().salesHolds.at(-1).action,'hold')
  assert.equal(read().salesHolds.at(-1).code,'credit')
  reject('ship',{eventId:so1,lines:doc(so1).map(l=>({eventId:l.id,qty:l.qty}))})
  reject('salesHold',{documentId:so1,action:'hold',reason:'Already held'})

  // Releasing hold permits shipping and invoicing; manual hold/release sequence enforced
  send('salesHold',{documentId:so1,action:'release',reason:'Approved temporary limit increase'})
  reject('salesHold',{documentId:so1,action:'release',reason:'Not held'})
  send('salesHold',{documentId:so1,action:'hold',code:'pricing',reason:'Verify discount'})
  reject('ship',{eventId:so1,lines:doc(so1).map(l=>({eventId:l.id,qty:l.qty}))})
  send('salesHold',{documentId:so1,action:'release',reason:'Discount verified'})
  const ship1=send('ship',{eventId:so1,lines:doc(so1).map(l=>({eventId:l.id,qty:l.qty}))})
  const inv1=send('invoice',{eventId:ship1,taxRate:1000})

  // Credit stop places any new reserved sales order on hold; releasing stock cancels reservation even when held
  send('creditLimit',{customer:'StopCo',creditLimit:0,creditStop:true,notes:'Hold pending deposit'})
  const q2=send('estimate',{party:'StopCo',itemId,qty:1})
  const so2=send('reserve',{eventId:q2})
  assert.equal(read().salesHolds.at(-1).code,'credit')
  reject('ship',{eventId:so2,qty:1})
  send('release',{eventId:so2,reason:'Customer cancelled'})
  reject('salesHold',{documentId:so2,action:'release',reason:'Closed order'})

  // RMA create, over-return guard across open RMAs, cancel freeing qty, process with restock + scrap
  const invLines=doc(inv1)
  const rmaCancelTest=send('rmaCreate',{invoiceId:inv1,reasonCode:'excess',reason:'Duplicate request',
    lines:[{eventId:invLines[0].id,qty:2,disposition:'restock'}]})
  reject('rmaCreate',{invoiceId:inv1,reasonCode:'defective',reason:'Exceeds open',
    lines:[{eventId:invLines[0].id,qty:1,disposition:'restock'}]})
  send('rmaCancel',{rmaId:rmaCancelTest,reason:'Customer revised return'})
  reject('rmaProcess',{rmaId:rmaCancelTest,reason:'Cannot process cancelled'})

  const qtyBeforeRma = [read().items.find(i=>i.id===itemId).qty, read().items.find(i=>i.id===secondItem).qty]
  const rmaId=send('rmaCreate',{invoiceId:inv1,reasonCode:'damaged_transit',reason:'One crushed, one spare',
    lines:[{eventId:invLines[0].id,qty:1,disposition:'restock'},{eventId:invLines[1].id,qty:1,disposition:'restock'}]})
  send('rmaProcess',{rmaId,reason:'Inspected at dock',person:'QA Lead',
    lines:[{lineId:read().rmaLines.find(l=>l.rmaId===rmaId && l.itemId===secondItem).id,disposition:'scrap'}]})

  const after=read()
  const completedRma=after.rmas.find(r=>r.id===rmaId)
  assert.equal(completedRma.status,'completed')
  assert.ok(completedRma.creditEventId>0)
  const scrappedLine=after.rmaLines.find(l=>l.rmaId===rmaId && l.itemId===secondItem)
  assert.ok(scrappedLine.scrapEventId>0)
  // Restocked item increased by 1; scrapped item returned +1 then scrapped -1 = unchanged
  assert.equal(after.items.find(i=>i.id===itemId).qty,qtyBeforeRma[0]+1)
  assert.equal(after.items.find(i=>i.id===secondItem).qty,qtyBeforeRma[1])
  assert.equal(row(invLines[0].id).remaining,1)
  assert.equal(row(invLines[1].id).remaining,0)
  assert.ok(account('Stock adjustments')>0)
  checkTotals()
})
