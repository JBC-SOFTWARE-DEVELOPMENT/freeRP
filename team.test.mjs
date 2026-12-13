import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { backup, restore } from './recovery.mjs'
import { teamDesk } from './web/team.js'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync,mkdtempSync,readFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

async function server(t) {
  const dir=mkdtempSync(join(tmpdir(),'freerp-team-'))
  const child=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url))],{
    env:{...process.env,FREERP_HOME:dir,PORT:'0'},windowsHide:true
  })
  t.after(async()=>{
    if (child.exitCode===null && child.kill()) await once(child,'exit')
    rmSync(dir,{recursive:true,force:true})
  })
  const [output]=await once(child.stdout,'data')
  const base=output.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0]+'api/v1/'
  const setup=join(dir,'setup-code.txt')
  const client=()=>{
    const headers={'X-freeRP':'1','Content-Type':'application/json'}
    async function call(path,body,expected=200,extra={}) {
      const response=await fetch(base+path,{headers:{...headers,...extra},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined})
      const cookie=response.headers.get('set-cookie')
      if (cookie) {
        assert.match(cookie,/HttpOnly; SameSite=Strict/)
        headers.Cookie=cookie.split(';')[0]
      }
      const result=await response.json()
      assert.ok([expected].flat().includes(response.status),typeof result==='string'?result:path)
      if (result?.actor) headers['X-freeRP-Session']=result.actor.nonce
      return {result,etag:response.headers.get('etag')}
    }
    const read=async()=> (await call('books')).result
    const auth=async(cmd,status)=> (await call('session',cmd,status)).result
    async function send(cmd,status=201,etag,key=randomUUID()) {
      const version=etag ?? (await call('books')).etag
      return (await call('books',cmd,status,{'If-Match':version,'Idempotency-Key':key})).result
    }
    return {call,read,auth,send}
  }
  const admin=client()
  const credentials={login:'admin',password:randomUUID()}
  await admin.auth({type:'setup',...credentials,code:'invalid'},403)
  await admin.auth({type:'setup',...credentials,code:readFileSync(setup,'utf8')})
  assert.equal(existsSync(setup),false)
  await admin.auth()
  const {id:entityId}=await admin.send({type:'entity',name:'North'})
  async function staff(login,role,department='A') {
    const user=client()
    const {temporary}=await admin.auth({type:'invite',role,login,entityId,department})
    await user.auth({type:'login',login,password:temporary})
    assert.equal((await user.auth()).actor.mustChange,1)
    await user.call('books',null,403)
    await user.auth({type:'password',previous:temporary,password:randomUUID()})
    await user.auth()
    return user
  }
  return {admin,entityId,staff,credentials}
}

const item={type:'item',name:'Coupling',sku:'C1',qty:1,min:2,target:5,pack:1,cost:500,price:800,supplier:'Depot'}

test('a session needs its nonce and repeated bad passphrases are throttled across forms',async t=>{
  const {admin,credentials}=await server(t)
  await admin.call('books',null,401,{'X-freeRP-Session':'incorrect'})
  for (let i=0;i<6;i++) await admin.auth({type:'password',previous:'short'},400)
  await admin.auth({type:'login',...credentials},429)
})

test('server isolates companies and departments, assigns approvals and separates supplier payments', {timeout:45000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:other}=await admin.send({type:'entity',name:'Private Branch'})
  const {id:otherItem}=await admin.send({...item,entityId:other,name:'Private Item'})
  const {id:otherOrder}=await admin.send({type:'order',entityId:other,itemId:otherItem,qty:1})
  const {id:itemId}=await admin.send({...item,entityId})
  const {id:deptOrder}=await admin.send({type:'order',itemId,entityId,department:'B',qty:1})
  const buyer=await staff('buyer','buyer')
  const receiver=await staff('receiver','receiver')
  const reviewer=await staff('reviewer','approver')
  const accountant=await staff('accounts','bookkeeper')
  const treasury=await staff('cashier','treasurer')
  const inbox=(await receiver.call('inbox')).result
  const assignee=(await admin.read()).users.find(u=>u.login==='receiver').id
  const {id:taskId}=await admin.send({type:'assign',assignee,entityId,title:'Count aisle seven',due:'2027-01-15'})
  assert.notEqual((await receiver.call('inbox')).result,inbox)
  assert.equal((await buyer.read()).assignments.length,0)
  const finish={type:'resolve',entityId,taskId,note:'Count complete'}
  await buyer.send(finish,403)
  await receiver.send(finish)
  await receiver.send(finish,400)
  assert.equal((await admin.read()).assignments[0].outcome,'done')
  const request={type:'order',itemId,entityId,qty:3}
  const {etag}=await buyer.call('books')
  await admin.send({...item,entityId:other,sku:'C2'})
  const pending=await buyer.send(request,201,etag)
  assert.equal(pending.pending,true)
  const assigned=await reviewer.read()
  const desk=teamDesk({actor:(await reviewer.auth()).actor,data:assigned,entityId,btn:()=>'',table:()=>'',esc:String,money:String})
  assert.match(desk.work(),/Requests \(1\)/)
  assert.equal(assigned.tasks[0].requester,'buyer')
  assert.equal(assigned.tasks[0].amount,1500)
  assert.equal((await receiver.read()).orders.length,0)
  const decision={type:'decision',requestId:pending.id,entityId,outcome:'approved',reason:'Checked price'}
  await receiver.send(decision,403)
  await buyer.send(decision,403)
  await treasury.send(decision,403)
  await receiver.call('sample',null,403)
  await receiver.call('backup',{},403)
  await receiver.send({type:'modules',entityId,enabled:[]},403)
  await buyer.send({...request,entityId:other,itemId:otherItem},403)
  await buyer.send({...request,department:'B'},403)
  await admin.send({type:'modules',entityId,enabled:[]})
  const paused=await buyer.read()
  assert.equal(paused.items,undefined)
  assert.equal(paused.tasks[0].id,pending.id)
  assert.match(teamDesk({actor:(await buyer.auth()).actor,data:paused,entityId,btn:()=>'',table:()=>'',esc:String,money:String}).work(),/turned off purchasing/)
  await buyer.send(request,400)
  await reviewer.send(decision,400)
  await admin.send({type:'modules',entityId,enabled:['purchasing']})
  const {documentId:orderId}=await reviewer.send(decision)
  await reviewer.send(decision,400)
  const scoped=await receiver.read()
  assert.deepEqual(scoped.orders.map(o=>o.id),[orderId])
  assert.doesNotMatch(JSON.stringify(scoped),/Private|digest|salt|login|Accounts payable/)
  const receive={type:'receive',entityId,qty:2,orderId,operator:'admin',department:'A'}
  await receiver.send({...receive,orderId:otherOrder},403)
  await receiver.send({...receive,orderId:deptOrder},403)
  await receiver.send(receive)
  const {id:billId}=await accountant.send({type:'bill',ref:'A-1',entityId,orderId,qty:2,cost:500})
  const pay={type:'pay',entityId,billId,amount:300}
  await receiver.send(pay,403)
  await reviewer.send(pay,403)
  const payment=await accountant.send(pay)
  assert.equal((await admin.read()).bills[0].balance,1000)
  const sign={...decision,requestId:payment.id}
  await reviewer.send(sign,403)
  await accountant.send(sign,403)
  await treasury.send(sign)
  const all=await admin.read()
  assert.equal(all.bills[0].balance,700)
  assert.equal(all.events.at(-1).operator,'cashier')
  assert.equal(all.events.at(-1).requestId,payment.id)
  assert.equal(all.events.find(e=>e.type==='receive').operator,'receiver')
  assert.doesNotMatch(JSON.stringify(all),/"(?:salt|digest|password|nonce|temporary)":/)
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','restored'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n,6)
    assert.equal(db.prepare('SELECT count(*) AS n FROM decisions').get().n,2)
    db.prepare('DELETE FROM decisions WHERE requestId=?').run(payment.id)
  } finally {db.close()}
  await assert.rejects(backup(copy),/approval history/)
  await admin.auth({type:'disable',login:'receiver'})
  await receiver.call('books',null,401)
  await admin.auth({type:'logout'})
  await admin.call('books',null,401)
})

test('two cashiers compete for the last unit and a safe retry reuses the receipt', {timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:itemId}=await admin.send({...item,entityId})
  const users=[await staff('cash1','seller'),await staff('cash2','seller')]
  const cmd={type:'sale',entityId,itemId,qty:1,party:'Test'}
  await admin.send({type:'modules',entityId,enabled:[]})
  assert.equal((await users[0].read()).stock,undefined)
  await users[0].send(cmd,400)
  await admin.send({type:'modules',entityId,enabled:['sales']})
  const {etag}=await users[0].call('books')
  assert.equal((await users[1].read()).stock[0].available,1)
  const keys=users.map(()=>randomUUID())
  const outcomes=await Promise.all(users.map((c,n)=>c.send(cmd,[201,409],etag,keys[n])))
  const winner=outcomes.findIndex(r=>r.id)
  assert.ok(winner>=0)
  assert.match(outcomes[1-winner],/Records changed/)
  const retry=await users[winner].send(cmd,201,etag,keys[winner])
  assert.equal(retry.id,outcomes[winner].id)
  await users[winner].send({...cmd,party:'Changed'},409,etag,keys[winner])
  await users[1-winner].send(cmd,400)
  const data=await admin.read()
  assert.equal(data.items[0].qty,0)
  assert.equal(data.events.filter(e=>e.type==='sale').length,1)
})

test('owner approval rules require a separate reviewer and reject changed orders', {timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:itemId}=await admin.send({...item,entityId})
  const reviewer=await staff('reviewer','approver','')
  await admin.send({type:'rules',entityId,purchases:true,payments:true})
  const {id:requestId}=await admin.send({type:'purchase',entityId,lines:[{itemId,qty:2}],promised:'2030-01-10'})
  const decision={type:'decision',entityId,requestId,outcome:'approved',reason:'Checked'}
  await admin.send(decision,403)
  await admin.send({type:'editItem',entityId,itemId,name:'Changed',supplier:'Other',min:2,target:5,pack:1,price:800,reason:'New vendor'})
  await reviewer.send(decision,400)
  await reviewer.send({...decision,outcome:'rejected'})
  assert.equal((await admin.read()).orders.length,0)
})
