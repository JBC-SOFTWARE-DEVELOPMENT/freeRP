import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init, post, state } from './ledger.mjs'
import { parseCatalog } from './web/import.js'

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
