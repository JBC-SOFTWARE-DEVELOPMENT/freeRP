import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init,post,state } from './ledger.mjs'
import { verifyMaintenance } from './maintenance.mjs'
import { verifyFinance } from './finance.mjs'
import { statements } from './web/statements.js'

function setup(t) {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  init(db)
  const entityId=post(db,{type:'entity',name:'North'})
  const send=(type,fields={})=>post(db,{type,entityId,reason:'Inspection',postingDate:'2024-01-01',...fields})
  const reject=(type,fields)=>{
    const before=state(db)
    assert.throws(()=>send(type,fields),{status:400})
    assert.deepEqual(state(db),before)
  }
  send('account',{name:'Service expense',kind:'expense'})
  send('account',{name:'Fixed assets',kind:'asset'})
  send('account',{name:'Checking',kind:'bank'})
  const assetId=send('assetCreate',{name:'Lathe',code:'FA-1',cost:40000,lifeMonths:1})
  const plan={assetId,due:'2024-01-31',intervalDays:30}
  reject('servicePlan',plan)
  send('modules',{enabled:['finance','maintenance']})
  const eventId=send('servicePlan',plan)
  const visit={eventId,person:'Shop',postingDate:'2024-01-30',amount:1500,expense:'Service expense',bank:'Checking',downtime:90}
  const schedule=()=>state(db).servicePlans[0]
  return {db,send,reject,assetId,plan,visit,schedule}
}

test('ongoing service follows actual completion dates, paid visits reverse in order and survive module shutdown',t=>{
  const {db,send,reject,visit,schedule}=setup(t)
  const id=send('serviceDone',visit)
  const jan=statements(state(db),1,'2024-01')
  assert.equal(jan.flows[0].net,-1500)
  assert.equal(jan.expenses,1500)
  assert.equal(jan.assets,jan.equity+jan.liabilities)
  assert.equal(schedule().due,'2024-02-29')
  assert.equal(state(db).serviceLogs[0].due,'2024-01-31')
  const postingDate='2024-02-25'
  const second=send('serviceDone',{eventId:visit.eventId,postingDate})
  assert.equal(schedule().due,'2024-03-26')
  reject('reverse',{eventId:id,postingDate})
  send('close',{through:'2024-01-31'})
  send('modules',{enabled:[]})
  reject('serviceDone',{...visit,postingDate})
  reject('serviceStop',{eventId:visit.eventId,postingDate})
  send('reverse',{eventId:second,postingDate})
  assert.equal(schedule().due,'2024-02-29')
  reject('reverse',{eventId:id,postingDate:'2024-01-31'})
  send('reverse',{eventId:id,postingDate})
  assert.equal(schedule().due,'2024-01-31')
  assert.equal(statements(state(db),1,'2024-01').flows[0].net,-1500)
  assert.equal(statements(state(db),1,'2024-02').flows[0].net,1500)
  assert.equal(statements(state(db),1,'2024').profit,0)
  verifyMaintenance(db)
  verifyFinance(db)
})

test('manual names stay intact, fully depreciated assets remain serviceable and retirement ends reminders',t=>{
  const {db,send,reject,assetId,visit,schedule}=setup(t)
  assert.equal(state(db).accounts.find(a=>a.assetRole==='cost').name,'Fixed assets 2')
  send('assetDepreciate',{period:'2024-01'})
  assert.equal(schedule().status,'fully_depreciated')
  send('serviceDone',{...visit,postingDate:'2024-02-10'})
  const disposal={assetId,disposalDate:'2024-02-09',proceeds:3000}
  reject('assetDispose',disposal)
  send('assetDispose',{...disposal,disposalDate:'2024-02-11'})
  assert.equal(state(db).events.at(-1).amount,43000)
  assert.equal(schedule().due,null)
  reject('serviceDone',{...visit,postingDate:'2024-02-12'})
  verifyMaintenance(db)
  verifyFinance(db)
  db.exec('UPDATE fixedAssets SET disposalProceeds=1')
  assert.throws(()=>verifyFinance(db),/proceeds/)
  db.exec("UPDATE fixedAssets SET disposalProceeds=3000,disposalDate='2023-12-31'")
  assert.throws(()=>verifyFinance(db),/disposal/)
})

test('one-time maintenance, stopping plans and company, date and account controls',t=>{
  const {db,send,reject,visit,plan,schedule}=setup(t)
  const entityId=send('entity',{name:'South'})
  send('modules',{entityId,enabled:['maintenance']})
  reject('servicePlan',{...plan,entityId})
  reject('serviceDone',{...visit,entityId})
  reject('servicePlan',{...plan,intervalDays:-1})
  reject('servicePlan',{...plan,due:'2024-02-31'})
  reject('servicePlan',{...plan,postingDate:'2023-10-03'})
  for (const bad of [{bank:'Sales'},{expense:'Depreciation expense'},{downtime:0.1},{amount:-1},{reason:' '}]) {
    reject('serviceDone',{...visit,...bad})
  }
  const eventId=send('servicePlan',{...plan,intervalDays:0})
  send('serviceDone',{eventId})
  assert.equal(state(db).servicePlans[1].due,null)
  reject('serviceDone',{eventId})
  send('serviceStop',{eventId:visit.eventId})
  assert.equal(schedule().due,null)
  reject('serviceDone',visit)
  verifyMaintenance(db)
})
