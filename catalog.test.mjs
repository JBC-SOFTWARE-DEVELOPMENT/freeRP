import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init, post, state } from './ledger.mjs'
import { parseCatalog } from './web/import.js'
import { entered } from './web/units.js'

const csv = 'Item,SKU,Supplier,On hand,Reorder at,Target,Pack,Unit cost,Price,Unit,Lead days\n' +
  'Filter,F1,West,3,5,8,1,0.18,0.25,box,14\nPump,P2,East,1,2,4,1,10.00,12.00,each,5'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const entityId = post(db,{type:'entity',name:'Store'})
  return { send:command => post(db,{entityId,...command}), read:() => state(db) }
}

test('a failed catalog batch leaves the old stock and journal intact',t => {
  const {send,read} = setup(t)
  const items = parseCatalog(csv)
  const before = read()
  for (const second of [items[0], {...items[1],price:0}, {...items[1],unit:' '}, {...items[1],leadDays:3651}]) {
    assert.throws(() => send({type:'import',items:[items[0],second]}),{status:400})
    assert.deepEqual(read(),before)
  }
  send({type:'import',items})
  assert.equal(read().items[0].leadDays,14)
  assert.equal(read().items[0].unit,'box')
  assert.equal(read().lines.reduce((v,l) => v+l.debit,0),1054)
  assert.throws(() => parseCatalog(csv.replace('box,14','box,3660')),/Lead days/)
})

test('item revisions preserve old documents, valuations and unit identity',t => {
  const {send,read} = setup(t)
  const [itemId] = send({type:'import',items:parseCatalog(csv)})
  const orderId = send({type:'order',itemId,qty:3})
  const change = {type:'editItem',itemId,name:'Air filter',supplier:'North',min:6,target:9,pack:3,
    price:55,leadDays:2,reason:'New supplier'}
  for (const invalid of [{cost:1},{qty:3},{unit:'each'},{sku:'New'},{reason:''},{entityId:42}]) {
    assert.throws(() => send({...change,...invalid}),{status:400})
  }
  send(change)
  send({type:'receive',orderId,qty:1})
  assert.equal(read().changes[0].previous.name,'Filter')
  assert.equal(read().orders[0].description,'Filter')
  assert.equal(read().events.at(-1).party,'West')
  assert.equal(read().lines.at(-1).credit,18)
  send({type:'order',itemId,qty:2})
  assert.equal(read().orders.at(-1).supplier,'North')
})

test('contact revisions retain terms and reject invalid data',t => {
  const {send,read} = setup(t)
  const c = {type:'contact',kind:'supplier',name:'West',email:'orders@example.org',terms:30}
  send(c)
  send({...c,terms:60})
  assert.throws(() => send({...c,email:'bad data'}),{status:400})
  assert.throws(() => send({...c,terms:-1}),{status:400})
  assert.deepEqual(read().contacts.map(r => r.terms),[30,60])
})

test('converted quantities keep their original factor through edits, partial returns and reversals',t=>{
  const {send,read}=setup(t)
  const entries=parseCatalog(csv.split('\n')[0]+',Additional units\n'+csv.split('\n')[1]+',Carton=6; Case=24')
  const [itemId]=send({type:'import',items:entries})
  const line={itemId,qty:2,quantityUnit:'Case'}
  const purchaseId=send({type:'purchase',promised:'2099-03-15',lines:[line]})
  const [orderId]=read().purchaseOrders.find(p=>p.id===purchaseId).lines
  assert.equal(read().orders[0].open,48)
  assert.equal(entered(read().orders[0]),'2 × Case (24 each)')
  const receive={type:'receive',orderId,qty:4,quantityUnit:'Carton',unitFactor:99}
  assert.throws(()=>send({...receive,qty:9}),/remaining/)
  const receipt=send(receive)
  send({type:'match',purchaseId,ref:'I-1',lines:[{orderId,qty:24,cost:18}]})
  assert.equal(read().bills[0].balance,432)
  const sale=send({type:'sale',itemId,qty:2,quantityUnit:'Carton',party:'Shop'})
  send({type:'return',eventId:sale,qty:1,reason:'Spare'})
  assert.equal(read().events.at(-1).enteredUnit,'')
  const issue=send({type:'issue',itemId,qty:1,quantityUnit:'Carton',project:'Workshop'})
  send({type:'editItem',itemId,name:'Filter',supplier:'West',min:5,target:8,pack:4,price:25,conversions:'Carton=9',reason:'New size'})
  send({type:'reverse',eventId:issue,reason:'Unused'})
  send({type:'order',qty:2,itemId,quantityUnit:'@pack'})
  const data=read()
  assert.equal(data.items[0].qty,16)
  assert.equal(data.items[0].value,288)
  assert.equal(data.orders.at(-1).qty,8)
  assert.equal(entered(data.events.find(e=>e.id===receipt)),'4 × Carton (6 each)')
  assert.equal(data.events.find(e=>e.id===sale).amount,300)
  assert.equal(data.lines.reduce((n,l)=>n+l.debit-l.credit,0),0)
  assert.equal(data.lines.filter(l=>l.account==='Inventory').reduce((n,l)=>n+l.debit-l.credit,0),288)
})

test('bad unit definitions, conversions, serial batches and overflowing quantities roll back',t=>{
  const {send,read}=setup(t)
  const item=parseCatalog(csv)[0]
  for (const conversions of ['Pack=1','Case=2.5','box=10','Case=24; case=12','@pack=8','A=0','A=1000001']) {
    assert.throws(()=>send({...item,type:'item',conversions}),{status:400})
  }
  const itemId=send({...item,type:'item',conversions:'Tray=5',serialized:true,qty:0})
  const order={type:'order',itemId,qty:2,quantityUnit:'Tray'}
  const orderId=send(order)
  const before=read()
  for (const cmd of [{...order,quantityUnit:'Pallet'},{...order,qty:200001},{...order,quantityUnit:null},
    {type:'receive',orderId,qty:1,serial:'SN-1',quantityUnit:'Tray'},
    {type:'purchase',promised:'2099-01-01',lines:[order,{itemId:2,qty:1}]},
    {type:'bill',orderId,qty:2,cost:18,ref:'INV',quantityUnit:'Tray'}]) {
    assert.throws(()=>send(cmd),{status:400})
    assert.deepEqual(read(),before)
  }
})
