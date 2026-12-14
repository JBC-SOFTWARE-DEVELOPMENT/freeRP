import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { backup, restore } from './recovery.mjs'
import { teamDesk } from './web/team.js'
import { approvedRegister, leaveBalances, payrollReview } from './web/people.js'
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

test('partial leave, last day, locked weekly overtime and private state estimates survive recovery',async t=>{
  const {admin,entityId,staff}=await server(t)
  const employee=await staff('casey','employee')
  const userId=(await admin.read()).users.find(u=>u.login==='casey').id
  const read=async()=> (await admin.read()).people
  const enable={type:'modules',entityId,enabled:['people']}
  await admin.send(enable)
  await admin.send({type:'employee',entityId,userId,name:'Casey',since:'2025-01-01'})
  const plan={type:'setAllowance',entityId,userId,activity:'Vacation',year:2025,days:10.25,reason:'Policy'}
  await admin.send(plan)
  await admin.send({...plan,days:0.1},400)
  await admin.send({...plan,year:2026,days:12.5,carryLimit:2.25,accrual:'monthly'})
  const firstDay='2026-01-05'
  const shift={type:'scheduleShift',entityId,userId,firstDay,lastDay:firstDay,start:'08:00',end:'16:00',weekdays:[1],activity:'Store'}
  await admin.send(shift)
  const request={type:'leaveRequest',entityId,firstDay,lastDay:firstDay,quarters:2,start:'08:00',activity:'Vacation'}
  await employee.send({...request,lastDay:'2026-01-06'},400)
  await employee.send({...request,start:'21:00'},400)
  const approve=async cmd=>{
    const {id}=await employee.send(cmd)
    await admin.send({type:'timeDecision',entityId,entryId:id,outcome:'approved',reason:'Reviewed'})
  }
  await approve(request)
  assert.equal((await read()).shifts[0].status,'Short')
  const time={type:'timeEntry',entityId,firstDay,start:'08:00',end:'16:00',activity:'Stock'}
  await employee.send(time,400)
  await approve({...time,start:'12:00'})
  assert.equal((await read()).shifts[0].status,'Covered')
  for (const d of ['06','07','08','09','10','12']) await approve({...time,firstDay:'2026-01-'+d})
  const end={type:'separate',entityId,userId,lastDay:'2026-01-31',policy:'review',reason:'Contract finished'}
  await employee.send(end,403)
  await admin.send({...end,lastDay:'2026-01-10'},400)
  await admin.send(end)
  const balance=async()=>leaveBalances(await read(),entityId)[0]
  const b=await balance()
  assert.deepEqual([b.earned,b.carried,b.approved,b.final],[1,2.25,0.5,2.75])
  await employee.send({...time,firstDay:'2026-02-01'},400)
  await admin.send({...shift,firstDay:'2026-02-02',lastDay:'2026-02-02'},400)
  await admin.send({...end,policy:'cancel'})
  await admin.send({...end,policy:'forfeit'})
  assert.equal((await balance()).allowed,0.5)
  const {id:periodId}=await admin.send({type:'lockPayroll',entityId,firstDay,lastDay:'2026-01-18',reason:'Final'})
  const wage={type:'estimateWages',entityId,userId,periodId,payDate:'2026-01-20',state:'PA',rate:2500,ytd:0,paid:240,override:null,reason:'Preview'}
  await employee.send(wage,403)
  for (const fields of [{state:'ZZ'},{paid:241},{rate:0},{payDate:'2027-01-01'},{override:-1},{ytd:-1}])
    await admin.send({...wage,...fields},400)
  await admin.send(wage)
  assert.equal((await employee.read()).people.wages,undefined)
  const w=(await read()).wages[0].details
  assert.deepEqual([w.weekly,w.regular,w.overtime,w.gross],[[2640,480],2880,240,145000])
  assert.equal(w.net,w.gross-w.federal-w.social-w.medicare-w.additional-w.stateTotal)
  await admin.send({...wage,override:0})
  assert.equal((await read()).wages[0].details.stateTotal,0)
  await admin.send({...enable,enabled:[]})
  await admin.send(wage,400)
  await admin.send({...plan,year:2026},400)
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','payroll'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    db.exec("UPDATE wageEstimates SET details=json_set(details,'$.net',1)")
    await assert.rejects(backup(copy),/wage history/)
  } finally {db.close()}
  await admin.send({type:'reopenPayroll',entityId,periodId,reason:'Fix'})
  await admin.send(enable)
  await admin.send(wage,400)
})

test('private calendars block missed shifts until reviewed, preserve allowance revisions and recheck voided time',async t=>{
  const {admin,entityId,staff}=await server(t)
  const worker=await staff('jan','employee'),other=await staff('june','employee')
  const {id:south}=await admin.send({type:'entity',name:'South'})
  const users=(await admin.read()).users
  const userId=users.find(u=>u.login==='jan').id
  const enable={entityId,type:'modules',enabled:['people']}
  await admin.send(enable)
  await admin.send({...enable,entityId:south})
  const profile={entityId,type:'employee',userId,name:'Jan',since:'2024-01-01'}
  await admin.send(profile)
  await admin.send({...profile,userId:users.find(u=>u.login==='june').id,name:'June'})
  const before=(await other.call('inbox')).result
  const watching=(await worker.call('inbox')).result
  const schedule={entityId,type:'scheduleShift',userId,firstDay:'2024-12-30',lastDay:'2025-01-02',
    start:'08:00',end:'16:30',breakMinutes:30,weekdays:[1,2,3],activity:'Workshop'}
  await worker.send(schedule,403)
  await admin.send({...schedule,entityId:south},400)
  for (const invalid of [{weekdays:[]},{weekdays:[7]},{firstDay:'2023-12-31'},{end:'08:29'},{lastDay:'2026-01-01'}])
    await admin.send({...schedule,...invalid},400)
  const key=randomUUID(),{etag}=await admin.call('books')
  const saved=await admin.send(schedule,201,etag,key)
  assert.deepEqual(await admin.send(schedule,201,etag,key),saved)
  assert.notEqual((await worker.call('inbox')).result,watching)
  await admin.send({...schedule,firstDay:'2024-12-29',weekdays:[0,1]},400)
  const read=async()=> (await admin.read()).people
  const states=async()=> (await read()).shifts.map(s=>s.status)
  assert.deepEqual(await states(),['Missing','Missing','Missing'])
  await admin.send({...profile,name:'Jan Smith'})
  const grant={entityId,userId,type:'setAllowance',activity:'Vacation',year:2024,days:4,reason:'Annual plan'}
  await worker.send(grant,403)
  await admin.send({...grant,entityId:south},400)
  await admin.send({...grant,year:2025,days:366},400)
  await admin.send({...grant,accrual:'daily'},400)
  await admin.send({...grant,carryLimit:-1},400)
  await admin.send(grant)
  await admin.send({...grant,days:2})
  const request={entityId,type:'leaveRequest',activity:'Vacation',firstDay:'2024-12-31',lastDay:'2025-01-01'}
  const leave=await worker.send(request)
  const balances=async()=>leaveBalances(await read(),entityId).map(b=>[b.year,b.allowed,b.pending,b.approved])
  assert.deepEqual(await balances(),[[2025,null,1,0],[2024,2,1,0]])
  const decide=(entryId,outcome='approved')=>admin.send({entityId,type:'timeDecision',entryId,outcome,reason:'Checked'})
  await decide(leave.id)
  assert.deepEqual(await balances(),[[2025,null,0,1],[2024,2,0,1]])
  assert.deepEqual(await states(),['Missing','On leave','On leave'])
  const review={type:'reviewShift',entityId,shiftId:1,outcome:'reviewed',reason:'Manager review'}
  await worker.send(review,403)
  await admin.send({...review,entityId:south},400)
  await admin.send({...review,shiftId:2},400)
  const payroll=async()=>payrollReview(await read(),entityId,schedule.firstDay,schedule.lastDay)
  assert.equal((await payroll()).csv,null)
  assert.equal((await payroll()).exceptions[0].workDate,'2024-12-30')
  await admin.send(review)
  await admin.send(review,400)
  assert.equal((await payroll()).csv[1][5],0)
  const time={entityId,type:'timeEntry',firstDay:'2024-12-30',start:'08:00',end:'12:00',activity:'Count'}
  const first=await worker.send(time)
  assert.equal((await states())[0],'Pending')
  await decide(first.id)
  assert.equal((await states())[0],'Short')
  assert.equal((await payroll()).csv,null)
  const second=await worker.send({...time,start:'12:30',end:'16:30'})
  await decide(second.id)
  assert.equal((await states())[0],'Covered')
  assert.equal((await payroll()).csv[1][5],480)
  const lock={type:'lockPayroll',entityId,firstDay:'2024-12-30',lastDay:'2024-12-31',reason:'Reviewed'}
  await worker.send(lock,403)
  await admin.send(lock,400)
  await admin.send({...lock,checked:true,lastDay:'9999-01-01'},400)
  const {id:periodId}=await admin.send({...lock,checked:true})
  assert.equal((await worker.read()).people.periods,undefined)
  const savedPeriod=(await read()).periods[0]
  assert.equal(JSON.parse(savedPeriod.snapshot)[1][5],480)
  await admin.send({...lock,checked:true,firstDay:'2024-12-31',lastDay:'2025-01-15'},400)
  await admin.send({...review,outcome:'cancelled'},400)
  await admin.send({...schedule,firstDay:'2024-12-29',weekdays:[0,1],start:'17:00',end:'19:00'},400)
  await worker.send({...time,start:'17:00',end:'19:00'},400)
  await other.send({...request,firstDay:'2024-12-29'},400)
  await admin.send({entityId,type:'timeDecision',entryId:leave.id,outcome:'voided',reason:'Correction'},400)
  const reopen={type:'reopenPayroll',entityId,periodId,reason:'Correct hours'}
  await worker.send(reopen,403)
  await admin.send({...reopen,entityId:south},400)
  await admin.send({...reopen,reason:''},400)
  await admin.send({...enable,enabled:[]})
  await admin.send(reopen)
  await admin.send(reopen,400)
  await admin.send({...lock,checked:true},400)
  await admin.send(enable)
  await decide(second.id,'voided')
  assert.equal((await read()).periods[0].snapshot,savedPeriod.snapshot)
  await admin.send({...lock,checked:true},400)
  assert.equal((await states())[0],'Short')
  await admin.send(review)
  assert.equal((await payroll()).csv[1][5],240)
  await decide(first.id,'voided')
  assert.equal((await states())[0],'Missing')
  await decide(leave.id,'voided')
  assert.deepEqual(await balances(),[[2024,2,0,0]])
  assert.deepEqual(await states(),['Missing','Missing','Missing'])
  assert.equal((await other.call('inbox')).result,before)
  const peer=(await other.read()).people
  for (const k of ['shifts','reviews','allowances']) assert.deepEqual(peer[k],[])
  await admin.send({...enable,enabled:[]})
  await admin.send(grant,400)
  await admin.send({...schedule,weekdays:[4]},400)
  await admin.send(review,400)
  await admin.send({...review,outcome:'cancelled'})
  await admin.send({...review,outcome:'cancelled'},400)
  assert.equal((await states())[0],'Cancelled')
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','restored'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM shiftReviews').get().n,3)
    db.prepare('UPDATE payrollPeriods SET snapshot=?').run('[]')
    await assert.rejects(backup(copy),/Payroll period/)
    db.prepare('UPDATE payrollPeriods SET snapshot=?').run(savedPeriod.snapshot)
    assert.equal(db.prepare('SELECT count(*) AS n FROM leaveAllowances').get().n,2)
    for (const table of ['shifts','shiftReviews','leaveAllowances']) {
      db.exec('UPDATE '+table+' SET actorId='+userId+' WHERE id=1')
      await assert.rejects(backup(copy),/Employee, time/)
      db.exec("UPDATE "+table+" SET actorId=(SELECT id FROM users WHERE role='owner') WHERE id=1")
    }
  } finally { db.close() }
})

test('private employee time and leave require separate review, survive recovery and exclude voided approvals',async t=>{
  const {admin,entityId,staff}=await server(t)
  const employee=await staff('casey','employee'),other=await staff('alex','seller')
  const {id:south}=await admin.send({type:'entity',name:'South'})
  const users=(await admin.read()).users
  const userId=users.find(u=>u.login==='casey').id
  const alex=users.find(u=>u.login==='alex').id
  const profile={entityId,type:'employee',name:'Casey',userId,title:'Machine operator',since:'2024-01-01'}
  const on={type:'modules',entityId,enabled:['people']}
  await admin.send(profile,400)
  await admin.send(on)
  await admin.send({...on,entityId:south})
  await admin.send({...profile,entityId:south},400)
  await employee.send(profile,403)
  await admin.send(profile)
  await admin.send({...profile,name:'Alex',userId:alex})
  const {etag:sample}=await admin.call('sample')
  await admin.call('sample',profile,403,{'If-Match':sample,'Idempotency-Key':randomUUID()})
  const self=await employee.read()
  assert.deepEqual(self.people.profiles.map(p=>p.name),['Casey'])
  for (const field of ['users','stock','sales','items','orders','bills','lines','disabledWorkflow']) assert.equal(self[field],undefined)
  await employee.send({...item,entityId},403)
  const shift={type:'timeEntry',entityId,firstDay:'2024-01-30',start:'08:00',end:'16:30',breakMinutes:30,activity:'Stocktake',project:'Inventory'}
  await admin.send(shift,403)
  await employee.send({...shift,userId:alex},403)
  await employee.send({...shift,entityId:south},403)
  for (const bad of [{start:'07:99'},{breakMinutes:510},{firstDay:'2023-12-31'},{end:'05:00'},{firstDay:'9999-01-01'}])
    await employee.send({...shift,...bad},400)
  const before=(await other.call('inbox')).result
  assert.equal((await other.call('inbox')).etag,null)
  const prior=(await admin.call('books')).etag
  assert.equal((await admin.call('inbox')).etag,prior)
  const key=randomUUID(),{etag}=await employee.call('books')
  const worked=await employee.send(shift,201,etag,key)
  assert.notEqual((await admin.call('inbox')).etag,prior)
  assert.deepEqual(await employee.send(shift,201,etag,key),worked)
  await employee.send(shift,400)
  const extra=await employee.send({...shift,start:'16:30',end:'17:00',breakMinutes:0})
  const leave={type:'leaveRequest',entityId,firstDay:'2024-01-31',lastDay:'2024-02-02',activity:'Personal'}
  await employee.send({...leave,firstDay:'2024-01-30'},400)
  await employee.send({...leave,lastDay:'2024-01-30'},400)
  const request=await employee.send(leave)
  const review={type:'timeDecision',entityId,entryId:worked.id,outcome:'approved',reason:'Checked against shift list'}
  await employee.send(review,403)
  await other.send({...review,outcome:'withdrawn'},403)
  await admin.send({...review,entityId:south},403)
  await admin.send(review)
  await admin.send(review,400)
  await admin.send({...review,entryId:request.id})
  assert.equal((await other.call('inbox')).result,before)
  assert.doesNotMatch(JSON.stringify(await other.read()),/Casey|Personal|Stocktake|Checked against/)
  const {people}=await employee.read()
  const month=m=>approvedRegister(people.entries,entityId,m)
  assert.deepEqual(month('2024-01').map(r=>[r.work,r.leave]),[[0,1],[480,0]])
  assert.deepEqual(month('2024-02').map(r=>r.leave),[2])
  assert.deepEqual(approvedRegister(people.entries,south,'2024-01'),[])
  assert.doesNotMatch(JSON.stringify(month('2024-01')),/Personal|Checked against|Stocktake/)
  await admin.send({...profile,title:'Senior operator'})
  await admin.send({...profile,since:'2024-01-02'},400)
  await admin.send({...on,enabled:[]})
  await employee.send({...shift,firstDay:'2024-01-29'},400)
  await admin.send({...review,entryId:extra.id},400)
  await employee.send({...review,entryId:extra.id,outcome:'withdrawn'})
  await admin.send({...review,outcome:'voided',reason:'Incorrect date'})
  assert.deepEqual(approvedRegister((await employee.read()).people.entries,entityId,'2024-01').map(r=>r.work),[0])
  await admin.auth({type:'disable',login:'casey'})
  await employee.call('books',null,401)
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','restored'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM timeStatus WHERE status='approved'").get().n,1)
    db.prepare('UPDATE timeEntries SET actorId=? WHERE id=?').run(alex,request.id)
    await assert.rejects(backup(copy),/Employee, time/)
    db.prepare('UPDATE timeEntries SET actorId=? WHERE id=?').run(userId,request.id)
    db.prepare("UPDATE timeDecisions SET actorId=? WHERE outcome='approved'").run(userId)
    await assert.rejects(backup(copy),/Employee, time/)
  } finally {db.close()}
})

test('owner cash labels keep signed reasons, respect module settings and never post another entry',async t=>{
  const {admin,entityId,staff}=await server(t)
  const clerk=await staff('cashier','seller')
  const {id:eventId}=await admin.send({type:'journal',entityId,operator:'Fake',cashClass:'operating',reason:'Deposit',
    lines:[{account:'Cash',debit:500},{account:'Opening equity',credit:500}]})
  const change={type:'classifyCash',entityId,eventId,cashClass:'financing',reason:'Owner contribution',operator:'Fake'}
  await clerk.send(change,403)
  const {etag,result}=await admin.call('books'),key=randomUUID()
  const saved=await admin.send(change,201,etag,key)
  assert.deepEqual(await admin.send(change,201,etag,key),saved)
  await admin.send({type:'modules',entityId,enabled:[]})
  await admin.send({...change,cashClass:'review'},400)
  const after=await admin.read()
  assert.deepEqual(after.cashClasses.map(c=>[c.eventId,c.operator,c.activity,c.reason]),[
    [eventId,'admin','operating','Deposit'],[eventId,'admin','financing','Owner contribution']])
  assert.deepEqual(after.events,result.events)
  assert.deepEqual(after.lines,result.lines)
  assert.equal((await clerk.read()).cashClasses,undefined)
})

test('cashier search keeps the original stock index when several rows share a SKU',()=>{
  const stock=['A','B','C'].map(serial=>({sku:'C1',name:'Part',available:1,binId:1,price:20,serial:'SN-'+serial}))
  const data={stock,bins:[{id:1,name:'Shelf',warehouse:'Main'}],tasks:[],assignments:[]}
  const desk=teamDesk({actor:{role:'seller'},data,esc:String,money:String,btn:(action,label,id)=>id,
    list:(label,names,rows)=>rows.map(r=>r.at(-1))})
  assert.deepEqual(desk.workRows('sn-c'),[2])
  assert.deepEqual(desk.workRows('C1'),[0,1,2])
  assert.deepEqual(desk.workRows('missing'),[])
})

test('signed multi-line quotes enforce permissions, retries, stale records and the sales switch',async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:itemId}=await admin.send({...item,entityId})
  const seller=await staff('cashier','seller')
  const line={itemId,qty:1,operator:'Alias',entityId:99,type:'collect'}
  const cmd={type:'estimate',entityId,party:'Sample',lines:[line,line]}
  await seller.send(cmd,403)
  const key=randomUUID(), {etag}=await admin.call('books')
  const quote=await admin.send(cmd,201,etag,key)
  assert.deepEqual(await admin.send(cmd,201,etag,key),quote)
  await admin.send(cmd,409,etag)
  await admin.send({entityId,type:'modules',enabled:['warehouse']})
  await admin.send(cmd,400)
  const {sales}=await admin.read()
  assert.equal(sales.length,2)
  assert.ok(sales.every(r=>r.entityId===entityId && r.type==='estimate' && r.operator==='admin' && r.documentId===quote.id))
})

test('staff pack prices and quantities are rechecked on approval and receipts disclose no cost', {timeout:45000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:itemId}=await admin.send({...item,entityId,conversions:'Case=24; Box=6'})
  const buyer=await staff('buyer','buyer')
  const receiver=await staff('receiver','receiver')
  const seller=await staff('cashier','seller')
  const cmd={entityId,type:'order',itemId,qty:2,quantityUnit:'Case',unitFactor:99}
  const {id:requestId}=await buyer.send(cmd)
  const task=(await admin.read()).tasks[0]
  assert.equal(task.amount,24000)
  assert.equal(JSON.parse(task.summary).lines[0].entered,'2 × Case (24 each)')
  await admin.send({type:'editItem',itemId,entityId,name:item.name,supplier:item.supplier,min:2,target:5,pack:1,
    price:item.price,conversions:'Case=12; Box=6',reason:'Changed pack'})
  const decision={entityId,type:'decision',requestId,outcome:'approved',reason:'Checked'}
  await admin.send(decision,400)
  await admin.send({...decision,outcome:'rejected'})
  const updated=await buyer.send(cmd)
  const {documentId:orderId}=await admin.send({...decision,requestId:updated.id})
  const data=await receiver.read()
  assert.equal(data.orders[0].open,24)
  assert.equal(data.orders[0].cost,undefined)
  await receiver.send({entityId,type:'receive',orderId,qty:3,quantityUnit:'Box'})
  await seller.send({entityId,type:'sale',itemId,qty:1,quantityUnit:'Case',party:'Shop'})
  const saved=await admin.read()
  assert.equal(saved.events.at(-1).amount,9600)
  assert.equal(saved.items[0].qty,7)
  assert.equal(saved.orders[0].open,6)
})

test('a department request becomes one reviewed PO without disclosing competing offers to requesters', {timeout:45000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:a}=await admin.send({...item,entityId})
  const {id:b}=await admin.send({...item,sku:'B',entityId})
  const {id:other}=await admin.send({type:'entity',name:'South'})
  const {id:foreign}=await admin.send({...item,entityId:other})
  const requester=await staff('stockroom','requester')
  const buyer=await staff('purchaser','buyer')
  const outsider=await staff('otherdesk','buyer','B')
  const reviewer=await staff('manager','approver')
  const lines=[{itemId:a,qty:2},{itemId:b,qty:3}]
  const req={entityId,type:'requisition',reason:'Internal repair',project:'Pump',needed:'2099-10-30',lines,operator:'admin'}
  await requester.send({...req,department:'B'},403)
  await requester.send({...req,lines:[lines[0],{itemId:foreign,qty:1}]},400)
  await requester.send({...req,lines:[lines[0],lines[0]]},400)
  assert.equal((await admin.read()).requisitions.length,0)
  const before=await admin.read()
  const buyerInbox=(await buyer.call('inbox')).result
  const outsideInbox=(await outsider.call('inbox')).result
  const {id:requisitionId}=await requester.send(req)
  assert.notEqual((await buyer.call('inbox')).result,buyerInbox)
  assert.equal((await outsider.call('inbox')).result,outsideInbox)
  const invitation={type:'rfq',entityId,requisitionId,supplier:'First',deadline:'2099-10-10'}
  await requester.send(invitation,403)
  await outsider.send(invitation,403)
  await admin.send({...invitation,entityId:other},403)
  await buyer.send({...invitation,deadline:'2099-11-01'},400)
  const {id:rfqId}=await buyer.send(invitation)
  await buyer.send({...invitation,supplier:'first'},400)
  const {id:second}=await buyer.send({...invitation,supplier:'Second'})
  const bid={type:'offer',entityId,requisitionId,rfqId,ref:'Quote A',promised:'2099-11-01',validThrough:'2099-10-25',
    lines:[{itemId:b,cost:400},{itemId:a,cost:350}]}
  await buyer.send({...bid,lines:bid.lines.slice(1)},400)
  await buyer.send({...bid,lines:[bid.lines[0],bid.lines[0]]},400)
  await buyer.send({...bid,validThrough:'2000-01-01'},400)
  const {id:oldOffer}=await buyer.send(bid)
  await buyer.send({...bid,ref:'Updated A'})
  await buyer.send({type:'purchase',entityId,offerId:oldOffer,reason:'Old bid'},400)
  const {id:offerId}=await buyer.send({...bid,rfqId:second,ref:'B',promised:'2099-10-28',lines:[bid.lines[0],{itemId:a,cost:380}]})
  const personal=await requester.read()
  assert.equal(personal.requisitions[0].operator,'stockroom')
  assert.doesNotMatch(JSON.stringify(personal),/First|Second|cost|supplier|rfqs|offerId/)
  assert.deepEqual((await outsider.read()).requisitions,[])
  const select={type:'purchase',entityId,offerId,reason:'Arrives in time'}
  await requester.send(select,403)
  await outsider.send(select,403)
  await admin.send({...select,entityId:other},403)
  await buyer.send({...select,lines},400)
  await buyer.send({...select,reason:''},400)
  const {id:requestId}=await buyer.send(select)
  await buyer.send(select,400)
  await admin.send(select,400)
  const withdraw={type:'withdraw',entityId,requisitionId,reason:'No longer needed'}
  await requester.send(withdraw,400)
  const review=(await reviewer.read()).tasks[0]
  assert.equal(review.amount,1960)
  assert.equal(JSON.parse(review.summary).selection.ref,'B')
  const decision={type:'decision',entityId,requestId,outcome:'approved',reason:'Dates and prices checked'}
  await admin.send({type:'modules',entityId,enabled:[]})
  await reviewer.send(decision,400)
  await buyer.send(invitation,400)
  assert.equal((await buyer.read()).requisitions[0].pending,requestId)
  await admin.send({type:'modules',entityId,enabled:['purchasing']})
  const open=await admin.read()
  for (const field of ['lines','events','items','orders']) assert.deepEqual(open[field],before[field])
  const {documentId}=await reviewer.send(decision)
  const saved=await admin.read()
  assert.equal(saved.requisitions[0].purchaseId,documentId)
  assert.deepEqual(saved.orders.map(o=>[o.itemId,o.qty,o.cost,o.supplier]),[[a,2,380,'Second'],[b,3,400,'Second']])
  assert.ok(saved.events.slice(-2).every(e=>e.department==='A' && e.project==='Pump' && e.operator==='manager'))
  await buyer.send(select,400)
  await requester.send(withdraw,400)
  const {id:next}=await requester.send(req)
  await buyer.send({...withdraw,requisitionId:next},403)
  await requester.send({...withdraw,requisitionId:next})
  await buyer.send({...invitation,requisitionId:next},400)
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','restored'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    db.prepare('UPDATE offerRates SET cost=cost+1 WHERE offerId=?').run(offerId)
    await assert.rejects(backup(copy),/offer or purchase order/)
    db.prepare('UPDATE offerRates SET cost=cost-1 WHERE offerId=?').run(offerId)
    db.exec('DELETE FROM awards')
    await assert.rejects(backup(copy),/offer or purchase order/)
  } finally {db.close()}
})

test('an owner can order in the sample while review decisions and changed demand remain protected in books',async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:itemId}=await admin.send({...item,entityId})
  const reviewer=await staff('other','approver','')
  await admin.send({type:'rules',entityId,purchases:true,payments:false})
  for (const path of ['sample','books']) {
    const send=async (command,expected=201)=>{
      const {etag}=await admin.call(path)
      return (await admin.call(path,{entityId,...command},expected,{'If-Match':etag,'Idempotency-Key':randomUUID()})).result
    }
    const {id:requisitionId}=await send({type:'requisition',lines:[{itemId,qty:2}],needed:'2099-01-10',reason:'Test'})
    const {id:rfqId}=await send({type:'rfq',requisitionId,supplier:'West',deadline:'2099-01-01'})
    const {id:offerId}=await send({type:'offer',requisitionId,rfqId,lines:[{itemId,cost:700}],
      ref:'W-1',promised:'2099-01-09',validThrough:'2099-01-02'})
    const select={type:'purchase',offerId,reason:'Fits deadline'}
    const result=await send(select)
    if (path==='sample') {
      const data=(await admin.call(path)).result
      assert.equal(data.requisitions[0].purchaseId,result.id)
      assert.equal(data.orders.at(-1).cost,700)
      assert.equal(data.events.at(-1).operator,'admin')
      continue
    }
    assert.equal(result.pending,true)
    const decision={type:'decision',entityId,requestId:result.id,outcome:'approved',reason:'Checked'}
    await reviewer.send({...decision,outcome:'rejected'})
    const retry=await send(select)
    await send({type:'editItem',itemId,name:'New item',supplier:'Depot',min:2,target:5,pack:1,price:800,reason:'Changed'})
    await reviewer.send({...decision,requestId:retry.id},400)
    await send({...decision,requestId:retry.id,outcome:'cancelled'})
    assert.equal((await admin.read()).orders.length,0)
    await send({type:'withdraw',requisitionId,reason:'Changed parts'})
  }
  await admin.call('backup',{},201)
})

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
  const desk=teamDesk({actor:(await reviewer.auth()).actor,data:assigned,entityId,btn:()=>'',table:()=>'',list:()=>'',esc:String,money:String})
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
  assert.match(teamDesk({actor:(await buyer.auth()).actor,data:paused,entityId,btn:()=>'',table:()=>'',list:()=>'',esc:String,money:String}).work(),/turned off purchasing/)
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

test('buyer confirms department PO with operator audit while holds, revisions and blankets enforce roles',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const {id:itemId}=await admin.send({...item,entityId})
  const buyer=await staff('buyer1','buyer','A')
  const otherBuyer=await staff('buyer2','buyer','B')
  const receiver=await staff('recv1','receiver','A')
  const {id:poId}=await admin.send({type:'purchase',entityId,department:'A',promised:'2030-01-10',lines:[{itemId,qty:4}]})

  // Department-matched buyer can record supplier confirmation; foreign dept & restricted actions return 403
  await otherBuyer.send({type:'confirmPO',entityId,purchaseId:poId,confirmedDate:'2030-01-15',vendorRef:'ACK-7'},403)
  await buyer.send({type:'confirmPO',entityId,purchaseId:poId,confirmedDate:'2030-01-15',vendorRef:'ACK-7'})
  await buyer.send({type:'holdPO',entityId,purchaseId:poId,action:'hold',reason:'Blocked'},403)
  await buyer.send({type:'revisePO',entityId,purchaseId:poId,promised:'2030-01-20',reason:'Blocked'},403)
  await buyer.send({type:'blanket',entityId,supplier:'Depot',startDate:'2026-01-01',endDate:'2030-12-31',maxAmount:5000,lines:[{itemId,agreedQty:5,cost:500}]},403)

  const stateAfterAck=await admin.read()
  assert.equal(stateAfterAck.poConfirmations[0].operator,'buyer1')

  // Owner hold prevents receiver from receiving and flags onHold in receiver workspace
  await admin.send({type:'holdPO',entityId,purchaseId:poId,action:'hold',code:'price',reason:'Reviewing tier'})
  const recvWs=await receiver.read()
  const orderId=recvWs.orders[0].id
  assert.equal(recvWs.orders[0].onHold,1)
  const binId=recvWs.bins[0].id
  await receiver.send({type:'receive',entityId,orderId,qty:2,binId},400)

  await admin.send({type:'holdPO',entityId,purchaseId:poId,action:'release',reason:'Tier verified'})
  await receiver.send({type:'receive',entityId,orderId,qty:2,binId})
  assert.equal((await admin.read()).poHolds.map(h=>h.operator).join(','),'admin,admin')
})

test('job endpoints enforce owner-only access and stamp signed-in operator across job records',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const buyer=await staff('buyer','buyer','A')
  const {id:jobId}=await admin.send({type:'job',entityId,code:'JOB-HTTP',title:'Tune-up',customer:'City',status:'active'})
  await buyer.send({type:'job',entityId,code:'JOB-NO',title:'Denied',customer:'City'},403)
  await buyer.send({type:'jobCost',entityId,jobId,category:'expense',description:'Denied',costAmount:500},403)
  const {id:taskId}=await admin.send({type:'jobTask',entityId,jobId,title:'Check belt',plannedMinutes:20})
  await admin.send({type:'jobStatus',entityId,jobId,budgetCost:5000,reason:'Set initial budget'})
  await admin.send({type:'jobCost',entityId,jobId,taskId,category:'labor',description:'Performed tune-up',minutes:30,costRate:4000,billRate:8000})
  const d=await admin.read()
  assert.equal(d.jobs[0].operator,'admin')
  assert.equal(d.jobTasks[0].operator,'admin')
  assert.equal(d.jobStatusLog[0].operator,'admin')
  assert.equal(d.jobEntries[0].operator,'admin')
})

test('cashier workspace hides held stock, rejects selling held units and owner stamps warehouse operators',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const seller=await staff('cashier','seller','A')
  const {id:itemId}=await admin.send({...item,entityId,qty:4})
  const binId=(await admin.read()).bins[0].id
  await admin.send({type:'stockHold',entityId,action:'hold',itemId,binId,qty:3,code:'qc',reason:'Hold for inspection'})
  await admin.send({type:'lotMeta',entityId,itemId,lot:'L-9',expiryDate:'2028-01-01'})
  const ccId=(await admin.send({type:'cycleCountCreate',entityId,warehouse:'Main'})).id

  const ws=await seller.read()
  assert.equal(ws.stock[0].available,1)
  await seller.send({type:'sale',entityId,itemId,binId,qty:2,party:'Walk-in'},400)
  await seller.send({type:'sale',entityId,itemId,binId,qty:1,party:'Walk-in'})

  const d=await admin.read()
  assert.equal(d.stockHolds[0].operator,'admin')
  assert.equal(d.lotMeta[0].operator,'admin')
  assert.equal(d.cycleCounts.find(c=>c.id===ccId).operator,'admin')
})

test('sales credit limits, holds, price rules and RMAs enforce owner role and stamp operator',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const seller=await staff('cashier','seller','A')
  const {id:itemId}=await admin.send({...item,entityId,qty:6})

  await seller.send({type:'creditLimit',entityId,customer:'Acme',creditLimit:1000},403)
  await seller.send({type:'priceRule',entityId,customer:'Acme',itemId,minQty:2,price:650},403)

  await admin.send({type:'priceRule',entityId,customer:'Acme',itemId,minQty:2,price:650})
  await admin.send({type:'creditLimit',entityId,customer:'Acme',creditLimit:1000,creditStop:false})
  const {id:qId}=await admin.send({type:'estimate',entityId,party:'Acme',itemId,qty:2,price:650})
  const {id:soId}=await admin.send({type:'reserve',entityId,eventId:qId})
  await seller.send({type:'salesHold',entityId,documentId:soId,action:'release',reason:'Unauthorized'},403)
  await admin.send({type:'salesHold',entityId,documentId:soId,action:'release',reason:'Approved'})
  const {id:shipId}=await admin.send({type:'ship',entityId,eventId:soId,qty:2})
  const {id:invId}=await admin.send({type:'invoice',entityId,eventId:shipId})

  await seller.send({type:'rmaCreate',entityId,invoiceId:invId,reason:'Unauthorized',lines:[{eventId:invId,qty:1}]},403)
  const {id:rmaId}=await admin.send({type:'rmaCreate',entityId,invoiceId:invId,reason:'Damaged',lines:[{eventId:invId,qty:1,disposition:'scrap'}]})
  await seller.send({type:'rmaProcess',entityId,rmaId,reason:'Unauthorized'},403)
  await seller.send({type:'rmaCancel',entityId,rmaId,reason:'Unauthorized'},403)
  await admin.send({type:'rmaProcess',entityId,rmaId,reason:'Inspected'})

  const d=await admin.read()
  assert.equal(d.customerCredit[0].operator,'admin')
  assert.equal(d.priceLists[0].operator,'admin')
  assert.deepEqual(d.salesHolds.map(h=>h.operator),['admin','admin'])
  assert.equal(d.rmas[0].operator,'admin')
})

test('fixed assets and recurring templates enforce owner-only access and stamp operator',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const bookkeeper=await staff('bk1','bookkeeper','A')
  await admin.send({type:'account',entityId,kind:'expense',name:'Rent'})
  await admin.send({type:'opening',entityId,postingDate:'2026-01-01',reason:'Seed',lines:[{account:'Cash',debit:100000},{account:'Opening equity',credit:100000}]})

  await bookkeeper.send({type:'assetCreate',entityId,code:'FA-NO',name:'Blocked',acquiredDate:'2026-01-05',cost:1000,lifeMonths:10,fundingAccount:'Cash'},403)
  await bookkeeper.send({type:'recurringSave',entityId,name:'Blocked',frequency:'monthly',nextDate:'2026-01-31',reason:'Rent',lines:[{account:'Rent',debit:100},{account:'Cash',credit:100}]},403)

  const {id:assetId}=await admin.send({type:'assetCreate',entityId,code:'FA-1',name:'Lathe',acquiredDate:'2026-01-05',cost:12000,lifeMonths:12,fundingAccount:'Cash'})
  const plan={type:'servicePlan',entityId,assetId,intervalDays:30,postingDate:'2026-01-05',due:'2026-01-30',reason:'Check',operator:'Fake'}
  await admin.send(plan,400)
  await admin.send({type:'modules',entityId,enabled:['finance','maintenance']})
  await bookkeeper.send(plan,403)
  const {id:eventId}=await admin.send(plan)
  const visit={type:'serviceDone',entityId,eventId,postingDate:'2026-01-29',reason:'Checked',person:'Vendor',operator:'Fake'}
  await bookkeeper.send(visit,403)
  const key=randomUUID(),{etag}=await admin.call('books')
  const done=await admin.send(visit,201,etag,key)
  assert.deepEqual(await admin.send(visit,201,etag,key),done)
  const maintenance=await admin.read()
  assert.equal(maintenance.serviceLogs.length,1)
  assert.equal(maintenance.events.find(e=>e.id===done.id).operator,'admin')
  assert.equal((await bookkeeper.read()).serviceLogs,undefined)
  await bookkeeper.send({type:'assetDepreciate',entityId,period:'2026-01'},403)
  await bookkeeper.send({type:'assetDispose',entityId,assetId,disposalDate:'2026-02-01',proceeds:0,reason:'Blocked'},403)
  await admin.send({type:'assetDepreciate',entityId,period:'2026-01'})

  const {id:tmplId}=await admin.send({type:'recurringSave',entityId,name:'Rent Monthly',frequency:'monthly',nextDate:'2026-01-31',reason:'Rent',lines:[{account:'Rent',debit:500},{account:'Cash',credit:500}]})
  await bookkeeper.send({type:'recurringRun',entityId,templateId:tmplId},403)
  await admin.send({type:'recurringRun',entityId,templateId:tmplId})

  const d=await admin.read()
  assert.equal(d.fixedAssets[0].operator,'admin')
  assert.equal(d.assetDepreciations[0].operator,'admin')
  assert.equal(d.recurringTemplates[0].operator,'admin')
  assert.equal(d.recurringRuns[0].operator,'admin')
})

test('accounts payable vouchers, holds, credits and payment runs enforce owner access and block held bills',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const bookkeeper=await staff('bk2','bookkeeper','A')
  const {id:itemId}=await admin.send({...item,entityId,qty:0})
  const {id:orderId}=await admin.send({type:'order',entityId,itemId,qty:2,department:'A'})
  await admin.send({type:'receive',entityId,orderId,qty:2})
  const {id:billId}=await admin.send({type:'bill',entityId,orderId,qty:2,cost:500,ref:'BK-1',department:'A'})

  await admin.send({type:'apHold',entityId,targetType:'bill',targetId:billId,action:'hold',code:'dispute',reason:'Verify price'})
  const ws=await bookkeeper.read()
  assert.equal(ws.bills[0].onHold,1)
  await bookkeeper.send({type:'pay',entityId,billId},400)

  for (const denied of [
    {type:'apVoucher',entityId,supplier:'Sup',ref:'V-1',description:'Test',lines:[{account:'Stock adjustments',amount:100}]},
    {type:'apHold',entityId,targetType:'bill',targetId:billId,action:'release',reason:'No'},
    {type:'apCredit',entityId,targetType:'bill',targetId:billId,ref:'CM-NO',account:'Purchase price variance',amount:100,reason:'No'},
    {type:'apPaymentRun',entityId,bankAccount:'Cash',items:[{targetType:'bill',targetId:billId}]}
  ]) await bookkeeper.send(denied,403)

  await admin.send({type:'apHold',entityId,targetType:'bill',targetId:billId,action:'release',reason:'Cleared'})
  const {id:vId}=await admin.send({type:'apVoucher',entityId,supplier:'Power',ref:'V-1',description:'Util',lines:[{account:'Stock adjustments',amount:400}]})
  await bookkeeper.send({type:'apVoucherPay',entityId,voucherId:vId,amount:100},403)
  await bookkeeper.send({type:'apVoucherVoid',entityId,voucherId:vId,reason:'No'},403)
  await admin.send({type:'apCredit',entityId,targetType:'voucher',targetId:vId,ref:'CM-1',account:'Stock adjustments',amount:100,reason:'Rebate'})
  await admin.send({type:'apPaymentRun',entityId,bankAccount:'Cash',items:[{targetType:'bill',targetId:billId},{targetType:'voucher',targetId:vId}]})

  const d=await admin.read()
  assert.equal(d.apVouchers[0].operator,'admin')
  assert.deepEqual(d.apHolds.map(h=>h.operator),['admin','admin'])
  assert.equal(d.apCredits[0].operator,'admin')
  assert.equal(d.paymentRuns[0].operator,'admin')
})

test('group consolidation enforces owner-only access and stamps operator across FX, groups, mappings and eliminations',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const bookkeeper=await staff('bk3','bookkeeper','A')
  const {id:subId}=await admin.send({type:'entity',name:'Euro Unit'})
  await admin.send({type:'modules',entityId,enabled:['finance','consolidation']})

  await bookkeeper.send({type:'entityCurrency',entityId,currency:'USD'},403)
  await admin.send({type:'entityCurrency',entityId,targetEntityId:entityId,currency:'USD'})
  await admin.send({type:'entityCurrency',entityId,targetEntityId:subId,currency:'EUR'})

  await bookkeeper.send({type:'fxRate',entityId,fromCurrency:'EUR',toCurrency:'USD',effectiveDate:'2026-01-31',closingRate:1100000},403)
  await admin.send({type:'fxRate',entityId,fromCurrency:'EUR',toCurrency:'USD',effectiveDate:'2026-01-31',closingRate:1100000})

  const members=[{memberEntityId:entityId,ownershipPct:100,method:'full'},{memberEntityId:subId,ownershipPct:80,method:'full'}]
  await bookkeeper.send({type:'consolGroup',entityId,name:'Blocked',reportingCurrency:'USD',members},403)
  const {id:groupId}=await admin.send({type:'consolGroup',entityId,name:'Euro Group',reportingCurrency:'USD',members})

  await bookkeeper.send({type:'consolMap',entityId,groupId,memberEntityId:subId,sourceAccount:'Sales',groupAccount:'Group Sales'},403)
  await admin.send({type:'consolMap',entityId,groupId,memberEntityId:subId,sourceAccount:'Sales',groupAccount:'Group Sales'})

  const lines=[{account:'Sales',kind:'income',debit:100,credit:0},{account:'Cost of goods sold',kind:'expense',debit:0,credit:100}]
  await bookkeeper.send({type:'icElimination',entityId,groupId,period:'2026-01',category:'ic_sales_cogs',description:'No',lines},403)
  await admin.send({type:'icElimination',entityId,groupId,period:'2026-01',category:'ic_sales_cogs',description:'Elim',lines})

  const d=await admin.read()
  assert.equal(d.entityCurrencies[0].operator,'admin')
  assert.equal(d.fxRates[0].operator,'admin')
  assert.equal(d.consolGroups[0].operator,'admin')
  assert.equal(d.consolMaps[0].operator,'admin')
  assert.equal(d.icEliminations[0].operator,'admin')
})

test('service contracts, installed base and warranty claims enforce owner-only access and stamp operator',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const seller=await staff('sell3','seller','A')
  await admin.send({type:'opening',entityId,postingDate:'2026-01-01',reason:'Seed',lines:[{account:'Cash',debit:50000},{account:'Opening equity',credit:50000}]})
  await admin.send({type:'modules',entityId,enabled:['finance','contracts']})

  await seller.send({type:'installedUnit',entityId,customer:'Acme',model:'Pump-1',installDate:'2026-01-01'},403)
  const {id:unitId}=await admin.send({type:'installedUnit',entityId,customer:'Acme',model:'Pump-1',installDate:'2026-01-01',warrantyEnd:'2026-02-01'})

  await seller.send({type:'serviceContract',entityId,customer:'Acme',title:'No',startDate:'2026-01-01',endDate:'2026-12-31',frequency:'monthly',periodAmount:1000},403)
  const {id:contractId}=await admin.send({type:'serviceContract',entityId,customer:'Acme',title:'Care',startDate:'2026-01-01',endDate:'2026-12-31',frequency:'monthly',periodAmount:5000,deferRevenue:true,units:[{unitId}]})

  await seller.send({type:'contractBill',entityId,contractId},403)
  const {id:billId}=await admin.send({type:'contractBill',entityId,contractId,postingDate:'2026-01-05'})
  await seller.send({type:'contractCollect',entityId,billId},403)
  await admin.send({type:'contractCollect',entityId,billId,postingDate:'2026-01-06'})
  await seller.send({type:'contractRecognize',entityId,billId,amount:5000,reason:'Jan'},403)
  await admin.send({type:'contractRecognize',entityId,billId,amount:5000,postingDate:'2026-01-31',reason:'Jan'})

  await seller.send({type:'warrantyClaim',entityId,unitId,issue:'No'},403)
  const {id:claimId}=await admin.send({type:'warrantyClaim',entityId,unitId,claimDate:'2026-03-01',issue:'Vibration'})
  await seller.send({type:'warrantyClaimUpdate',entityId,claimId,status:'completed',resolution:'No'},403)
  await admin.send({type:'warrantyClaimUpdate',entityId,claimId,status:'completed',resolution:'Replaced mount',costAmount:1200,fundingAccount:'Cash',postingDate:'2026-03-02'})

  const d=await admin.read()
  assert.equal(d.installedUnits[0].operator,'admin')
  assert.equal(d.serviceContracts[0].operator,'admin')
  assert.equal(d.contractBills[0].operator,'admin')
  assert.equal(d.warrantyClaims[0].operator,'admin')
})

test('CRM owner conversion creates one scoped Sales document and restores verified history',async t=>{
  const {admin,entityId,staff}=await server(t)
  const seller=await staff('rep','seller')
  const {id:other}=await admin.send({type:'entity',name:'Other'})
  await admin.send({...item,entityId})
  const itemId=(await admin.read()).items[0].id
  const setup={entityId,type:'modules',enabled:['crm','sales']}
  const opp={entityId,type:'crmOppCreate',title:'Service kit',customer:'Delta',ownerRep:'Lee',
    stage:'proposal',probability:50,source:'partner',expectedClose:'2025-03-01',
    lines:[{itemId,qty:3,unitPrice:605},{itemId,qty:1,unitPrice:401}]}
  await admin.send(opp,400)
  await admin.send({...setup,entityId:other})
  await admin.send({...opp,entityId:other},400)
  await admin.send({...setup,enabled:['crm']})
  await seller.send(opp,403)
  await admin.send({...opp,probability:101},400)
  const {id:opportunityId}=await admin.send(opp)
  const convert={entityId,type:'crmOppConvert',opportunityId,postingDate:new Date().toISOString().slice(0,10),terms:30}
  await admin.send(convert,400)
  await admin.send(setup)
  await admin.send({...convert,entityId:other},400)
  const key=randomUUID(),{etag}=await admin.call('books')
  const result=await admin.send(convert,201,etag,key)
  assert.deepEqual(await admin.send(convert,201,etag,key),result)
  await admin.send(convert,400)
  const close={entityId,type:'crmOppStage',opportunityId,stage:'lost'}
  await admin.send(close,400)
  await admin.send({...close,lossReason:'Deferred'})
  const ticket={entityId,type:'crmCaseCreate',customer:'Delta',subject:'Damage',description:'Split box',
    category:'delivery',severity:'high',ownerRep:'Jo'}
  const {id:caseId}=await admin.send(ticket)
  const contact={entityId,type:'crmActivityCreate',kind:'call',subject:'Check delivery',ownerRep:'Lee',
    customer:'Delta',caseId,opportunityId,dueDate:'2025-02-03'}
  await admin.send({...contact,customer:'Other'},400)
  const {id:activityId}=await admin.send(contact)
  const finish={entityId,type:'crmActivityComplete',activityId,outcome:'Received'}
  await admin.send(finish)
  await admin.send(finish,400)
  const update={entityId,type:'crmCaseUpdate',caseId,status:'resolved',severity:'high',ownerRep:'Jo'}
  await admin.send(update,400)
  await admin.send({...update,resolution:'Replaced'})
  await admin.send({...setup,enabled:[]})
  await admin.send(ticket,400)
  const data=await admin.read()
  assert.equal(data.crmCases[0].status,'resolved')
  assert.equal(data.crmActivities[0].outcome,'Received')
  assert.equal(data.crmHistory.length,7)
  assert.ok(data.crmHistory.every(e=>e.operator==='admin'))
  assert.equal(data.crmOpportunities[0].estimatedValue,2216)
  assert.equal(data.crmOpportunities[0].probability,0)
  assert.equal(data.events.filter(e=>e.type==='estimate').length,2)
  assert.equal((await seller.read()).crmHistory,undefined)
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','restored'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    db.exec("UPDATE salesDetails SET price=100 WHERE eventId="+data.crmOpportunities[0].quoteEventId)
    await assert.rejects(backup(copy),/CRM quote mismatch/)
  } finally {db.close()}
})

test('engineering ECRs, ECO approvals, revisions and documents restrict non-owners and stamp operator', { timeout: 30000 }, async t => {
  const { admin, entityId, staff } = await server(t)
  const buyer = await staff('buy1', 'buyer', '')
  await admin.send({ type: 'modules', entityId, enabled: ['purchasing', 'sales', 'warehouse', 'finance', 'manufacturing', 'engineering'] })

  const { id: assy } = await admin.send({ type: 'item', entityId, sku: 'E-ASM', name: 'Frame', supplier: 'Int', qty: 0, min: 1, target: 5, pack: 1, cost: 500, price: 1000, postingDate: '2026-01-05' })
  const { id: c1 } = await admin.send({ type: 'item', entityId, sku: 'E-C1', name: 'Bolt M6', supplier: 'Sup', qty: 5, min: 1, target: 10, pack: 1, cost: 50, price: 100, postingDate: '2026-01-05' })
  const { id: c2 } = await admin.send({ type: 'item', entityId, sku: 'E-C2', name: 'Bolt M8', supplier: 'Sup', qty: 5, min: 1, target: 10, pack: 1, cost: 75, price: 150, postingDate: '2026-01-05' })
  await admin.send({ type: 'bom', entityId, itemId: assy, postingDate: '2026-01-10', reason: 'Rev A', lines: [{ itemId: c1, qty: 2 }] })

  for (const denied of [
    { type: 'ecrCreate', entityId, title: 'Blocked', description: 'No' },
    { type: 'docSave', entityId, docNo: 'D-NO', revision: 'A', docType: 'spec', title: 'No' }
  ]) await buyer.send(denied, 403)

  const { id: docId } = await admin.send({ type: 'docSave', entityId, docNo: 'DWG-9', revision: 'B', docType: 'drawing', title: 'Frame Spec', itemId: assy, status: 'in_review' })
  const { id: ecrId } = await admin.send({ type: 'ecrCreate', entityId, title: 'Up-size bolt', itemId: assy, description: 'Use M8 bolts' })
  const { id: ecoId } = await admin.send({
    type: 'ecoCreate', entityId, ecrId, title: 'M8 cutover', parentItemId: assy, toRevision: 'B',
    effectiveDate: '2026-02-01', reason: 'Strength', approvers: ['Engineering'],
    redlines: [{ action: 'replace', componentItemId: c1, replaceWithItemId: c2, newQty: 2 }],
    documentIds: [docId]
  })
  await buyer.send({ type: 'ecoApprove', entityId, ecoId, stepOrder: 1, decision: 'approved' }, 403)
  await admin.send({ type: 'ecoApprove', entityId, ecoId, stepOrder: 1, decision: 'approved', comments: 'OK' })
  await admin.send({ type: 'ecoImplement', entityId, ecoId, postingDate: '2026-02-01' })

  const d = await admin.read()
  assert.equal(d.ecrs[0].operator, 'admin')
  assert.equal(d.ecos[0].operator, 'admin')
  assert.equal(d.ecoApprovals[0].operator, 'admin')
  assert.equal(d.itemRevisions[0].operator, 'admin')
  assert.equal(d.engDocuments[0].operator, 'admin')
})

test('expenses policies, cards, audit, posting, reimbursement and card clearing restrict non-owners and stamp operator', { timeout: 30000 }, async t => {
  const { admin, entityId, staff } = await server(t)
  const buyer = await staff('buy1', 'buyer', '')
  await admin.send({ type: 'opening', entityId, postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })

  for (const denied of [
    { type: 'expensePolicy', entityId, category: 'meals', account: 'Travel & expenses', maxLineAmount: 5000 },
    { type: 'cardImport', entityId, cardholder: 'Sam', last4: '1111', merchant: 'Air', amount: 5000 }
  ]) await buyer.send(denied, 403)

  await admin.send({ type: 'expensePolicy', entityId, category: 'meals', account: 'Travel & expenses', maxLineAmount: 5000 })
  const { id: cId } = await admin.send({ type: 'cardImport', entityId, cardholder: 'Sam', last4: '1111', txDate: '2026-02-01', merchant: 'Air', category: 'travel', amount: 8000 })
  const { id: rId } = await admin.send({
    type: 'expenseSubmit', entityId, employee: 'Sam', title: 'Trip', reportDate: '2026-02-02',
    lines: [
      { category: 'meals', txDate: '2026-02-01', merchant: 'Bistro', paymentSource: 'personal', amount: 2500 },
      { category: 'travel', txDate: '2026-02-01', merchant: 'Air', paymentSource: 'corporate_card', cardTxId: cId, amount: 8000 }
    ]
  })
  await buyer.send({ type: 'expenseReview', entityId, reportId: rId, status: 'approved', reviewNotes: 'No' }, 403)
  await admin.send({ type: 'expenseReview', entityId, reportId: rId, status: 'approved', reviewNotes: 'OK' })
  await admin.send({ type: 'expensePost', entityId, reportId: rId, postingDate: '2026-02-03' })
  await admin.send({ type: 'expenseReimburse', entityId, reportId: rId, bankAccount: 'Cash', amount: 2500, postingDate: '2026-02-04' })
  await admin.send({ type: 'cardSettle', entityId, bankAccount: 'Cash', statementRef: 'ST-1', amount: 8000, postingDate: '2026-02-05' })

  const d = await admin.read()
  assert.equal(d.expensePolicies[0].operator, 'admin')
  assert.equal(d.cardTransactions[0].operator, 'admin')
  assert.equal(d.expenseReports[0].operator, 'admin')
  assert.equal(d.cardSettlements[0].operator, 'admin')
})

test('planning demand forecasts and MPS planned orders enforce owner access and stamp operator', { timeout: 30000 }, async t => {
  const { admin, entityId, staff } = await server(t)
  const buyer = await staff('buy1', 'buyer', '')
  const { id: itemId } = await admin.send({ type: 'item', entityId, sku: 'PLN-RBAC', name: 'Valve', supplier: 'Sup', qty: 10, min: 2, target: 20, pack: 1, cost: 500, price: 1000, postingDate: '2026-08-01' })

  for (const denied of [
    { type: 'forecastCreate', entityId, name: 'Blocked', startMonth: '2027-01' },
    { type: 'planOrderCreate', entityId, itemId, orderKind: 'purchase', qty: 5, dueDate: '2027-01-15' }
  ]) await buyer.send(denied, 403)

  const { id: planId } = await admin.send({ type: 'forecastCreate', entityId, name: 'Auth Plan', method: 'moving_avg', startMonth: '2027-01', horizonMonths: 3 })
  await buyer.send({ type: 'forecastGenerate', entityId, planId }, 403)
  await admin.send({ type: 'forecastGenerate', entityId, planId, itemIds: [itemId] })
  await admin.send({ type: 'forecastPublish', entityId, planId, status: 'active' })

  const { id: plId } = await admin.send({ type: 'planOrderCreate', entityId, planId, itemId, orderKind: 'purchase', qty: 5, dueDate: '2027-01-15' })
  await buyer.send({ type: 'planOrderConvert', entityId, plannedOrderId: plId }, 403)
  await admin.send({ type: 'planOrderConvert', entityId, plannedOrderId: plId, postingDate: '2026-12-10' })

  const d = await admin.read()
  assert.equal(d.forecastPlans[0].operator, 'admin')
  assert.equal(d.plannedOrders[0].operator, 'admin')
})

test('quality management enforces owner-only access and stamps operator across plans, lots, results, holds and NCRs',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const receiver=await staff('recv2','receiver','A')
  const {id:itemId}=await admin.send({...item,entityId,qty:6})
  const binId=(await admin.read()).bins[0].id
  await admin.send({type:'modules',entityId,enabled:['purchasing','warehouse','finance','quality']})

  await receiver.send({type:'qmPlan',entityId,name:'Blocked',triggerType:'receiving',specs:[{name:'Dim',kind:'numeric',minVal:100,maxVal:200}]},403)
  const {id:planId}=await admin.send({type:'qmPlan',entityId,name:'Receiving Dim',itemId,triggerType:'receiving',specs:[{name:'Dim',kind:'numeric',minVal:900,maxVal:1100,unit:'mm'}]})
  const specId=(await admin.read()).qmSpecs.find(s=>s.planId===planId).id

  await receiver.send({type:'qmLot',entityId,planId,itemId,sourceType:'stock',binId,qty:2},403)
  const {id:lotId}=await admin.send({type:'qmLot',entityId,planId,itemId,sourceType:'stock',binId,qty:2})
  await receiver.send({type:'qmResult',entityId,lotId,results:[{specId,measuredVal:1500}]},403)
  await admin.send({type:'qmResult',entityId,lotId,results:[{specId,measuredVal:1500}]})
  await receiver.send({type:'qmDecide',entityId,lotId,decision:'quarantine',reason:'Blocked'},403)
  await admin.send({type:'qmDecide',entityId,lotId,decision:'quarantine',reason:'Out of spec'})

  await receiver.send({type:'qmNcr',entityId,lotId,severity:'major',summary:'Blocked'},403)
  const {id:ncrId}=await admin.send({type:'qmNcr',entityId,lotId,severity:'major',summary:'Oversize batch'})
  await receiver.send({type:'qmNcrUpdate',entityId,ncrId,status:'investigating'},403)
  await admin.send({type:'qmNcrUpdate',entityId,ncrId,status:'closed',rootCause:'Misaligned die',correctiveAction:'Recalibrated'})

  const d=await admin.read()
  assert.equal(d.qmPlans[0].operator,'admin')
  assert.equal(d.qmLots[0].operator,'admin')
  assert.equal(d.qmResults[0].operator,'admin')
  assert.equal(d.stockHolds[0].operator,'admin')
  assert.equal(d.qmNcrs[0].operator,'admin')
})

test('accounts receivable direct invoices, disputes, credits, write-offs, receipts and dunning enforce owner-only access and stamp operator',{timeout:30000},async t=>{
  const {admin,entityId,staff}=await server(t)
  const seller=await staff('sell2','seller','A')
  await admin.send({type:'account',entityId,kind:'expense',name:'Bad debt'})
  await admin.send({type:'opening',entityId,postingDate:'2026-01-01',reason:'Seed',lines:[{account:'Cash',debit:50000},{account:'Opening equity',credit:50000}]})

  for (const denied of [
    {type:'arInvoice',entityId,customer:'Beta',ref:'AR-NO',description:'No',lines:[{account:'Sales',amount:100}]},
    {type:'arDunningRun',entityId,asOfDate:'2026-02-01'}
  ]) await seller.send(denied,403)

  const {id:invId}=await admin.send({type:'arInvoice',entityId,customer:'Beta',ref:'AR-1',description:'Consult',postingDate:'2026-01-05',terms:5,lines:[{account:'Sales',amount:5000}]})
  await seller.send({type:'arDispute',entityId,targetType:'arInvoice',targetId:invId,action:'open',reason:'No'},403)
  await admin.send({type:'arDispute',entityId,targetType:'arInvoice',targetId:invId,action:'open',code:'pricing',reason:'Wait'})
  await admin.send({type:'arDispute',entityId,targetType:'arInvoice',targetId:invId,action:'resolve',reason:'OK'})
  await seller.send({type:'arCredit',entityId,targetType:'arInvoice',targetId:invId,ref:'CM-NO',account:'Sales',amount:100,reason:'No'},403)
  await admin.send({type:'arCredit',entityId,targetType:'arInvoice',targetId:invId,ref:'CM-1',account:'Sales',amount:1000,postingDate:'2026-01-06',reason:'Discount'})
  await seller.send({type:'arWriteOff',entityId,targetType:'arInvoice',targetId:invId,ref:'WO-NO',account:'Bad debt',amount:100,reason:'No'},403)
  await admin.send({type:'arDunningRun',entityId,asOfDate:'2026-02-01'})
  await seller.send({type:'arReceiptBatch',entityId,bankAccount:'Cash',items:[{targetType:'arInvoice',targetId:invId}]},403)
  await admin.send({type:'arReceiptBatch',entityId,bankAccount:'Cash',postingDate:'2026-02-02',items:[{targetType:'arInvoice',targetId:invId}]})

  const d=await admin.read()
  assert.equal(d.arInvoices[0].operator,'admin')
  assert.deepEqual(d.arDisputes.map(x=>x.operator),['admin','admin'])
  assert.equal(d.arAdjustments[0].operator,'admin')
  assert.equal(d.arDunningRuns[0].operator,'admin')
  assert.equal(d.arReceiptBatches[0].operator,'admin')
})

test('transportation shipments, handling units, landed costs and clearing settlements stamp operator and restrict non-owners', { timeout: 30000 }, async t => {
  const { admin, entityId, staff } = await server(t)
  const seller = await staff('sel1', 'seller', '')
  await admin.send({ type: 'opening', entityId, postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 200000 }, { account: 'Opening equity', credit: 200000 }] })

  const { id: itemId } = await admin.send({ type: 'item', entityId, sku: 'TM-AUTH', name: 'Module', supplier: 'Sup', qty: 0, min: 1, target: 10, pack: 1, cost: 1000, price: 2000, costing: 'average', postingDate: '2026-01-05' })
  const { id: orderId } = await admin.send({ type: 'order', entityId, itemId, qty: 10, postingDate: '2026-01-10' })
  const { id: recId } = await admin.send({ type: 'receive', entityId, orderId, qty: 10, postingDate: '2026-02-01' })
  const { id: estId } = await admin.send({ type: 'estimate', entityId, party: 'Client', itemId, qty: 4, price: 2000, postingDate: '2026-02-01' })
  const { bins } = await admin.read()
  const binId = bins.find(b => b.entityId === entityId).id
  const { id: resId } = await admin.send({ type: 'reserve', entityId, eventId: estId, postingDate: '2026-02-01', lines: [{ eventId: estId, qty: 4, binId }] })
  const { id: shipEv } = await admin.send({ type: 'ship', entityId, eventId: resId, postingDate: '2026-02-02', lines: [{ eventId: resId, qty: 4 }] })

  for (const denied of [
    { type: 'shipmentCreate', entityId, shipEventIds: [shipEv] },
    { type: 'landedCost', entityId, carrier: 'Broker', ref: 'LC-DENY', costType: 'duty', basis: 'equal', totalAmount: 500, lines: [{ receiptEventId: recId }] }
  ]) await seller.send(denied, 403)

  const { id: shpId } = await admin.send({ type: 'shipmentCreate', entityId, carrier: 'Speedy', plannedShipDate: '2026-02-02', shipEventIds: [shipEv] })
  await seller.send({ type: 'shipmentDispatch', entityId, shipmentId: shpId, carrier: 'No' }, 403)

  const beforeState = await admin.read()
  const slId = beforeState.shipmentLines.find(l => l.shipmentId === shpId).id
  await admin.send({ type: 'shipmentPack', entityId, shipmentId: shpId, packages: [{ huCode: 'HU-AUTH', packagingType: 'carton', tareWeight: 2, grossWeight: 20, items: [{ shipmentLineId: slId, qty: 4 }] }] })
  await admin.send({ type: 'shipmentDispatch', entityId, shipmentId: shpId, carrier: 'Speedy', tracking: 'TRK-1', dispatchedDate: '2026-02-02' })
  await admin.send({ type: 'shipmentDeliver', entityId, shipmentId: shpId, deliveredDate: '2026-02-03', podSigner: 'Receiver' })

  const { id: lcId } = await admin.send({ type: 'landedCost', entityId, carrier: 'Broker', ref: 'LC-OK', costType: 'duty', basis: 'equal', totalAmount: 800, postingDate: '2026-02-03', lines: [{ receiptEventId: recId }] })
  await seller.send({ type: 'freightSettle', entityId, landedCostId: lcId, mode: 'bank', bankAccount: 'Cash', amount: 800 }, 403)
  await admin.send({ type: 'freightSettle', entityId, landedCostId: lcId, mode: 'ap', supplier: 'Broker', ref: 'BRK-99', amount: 800, postingDate: '2026-02-04' })

  const d = await admin.read()
  assert.equal(d.shipments[0].operator, 'admin')
  assert.equal(d.handlingUnits[0].operator, 'admin')
  assert.equal(d.landedCosts[0].operator, 'admin')
  assert.equal(d.freightSettlements[0].operator, 'admin')
  assert.equal(d.apVouchers[0].operator, 'admin')
})

test('treasury transfers, debt facilities and forecast memos restrict non-owners and stamp operator', { timeout: 30000 }, async t => {
  const { admin, entityId, staff } = await server(t)
  const bookkeeper = await staff('bk2', 'bookkeeper', 'A')
  await admin.send({ type: 'account', entityId, kind: 'bank', name: 'Reserve' })
  await admin.send({ type: 'opening', entityId, postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })

  for (const denied of [
    { type: 'treasuryTransfer', entityId, fromBank: 'Cash', toBank: 'Reserve', amount: 1000 },
    { type: 'debtCreate', entityId, lender: 'Bank', facilityType: 'term_loan', bankAccount: 'Cash', principal: 50000, annualRateBps: 500, termMonths: 3, startDate: '2026-01-02' },
    { type: 'forecastItemSave', entityId, direction: 'outflow', expectedDate: '2026-03-01', category: 'Rent', description: 'Q1', amount: 5000 }
  ]) await bookkeeper.send(denied, 403)

  await admin.send({ type: 'treasuryTransfer', entityId, fromBank: 'Cash', toBank: 'Reserve', amount: 25000, transferDate: '2026-01-02' })
  const { id: facId } = await admin.send({ type: 'debtCreate', entityId, lender: 'Bank', facilityType: 'term_loan', bankAccount: 'Cash', principal: 60000, annualRateBps: 0, termMonths: 3, startDate: '2026-01-05' })
  await bookkeeper.send({ type: 'debtPayment', entityId, facilityId: facId, postingDate: '2026-02-05' }, 403)
  await admin.send({ type: 'debtPayment', entityId, facilityId: facId, postingDate: '2026-02-05' })
  await admin.send({ type: 'forecastItemSave', entityId, direction: 'inflow', expectedDate: '2026-03-01', category: 'Tax', description: 'Rebate', amount: 2000 })

  const d = await admin.read()
  assert.equal(d.bankTransfers[0].operator, 'admin')
  assert.equal(d.debtFacilities[0].operator, 'admin')
  assert.equal(d.cashForecastItems[0].operator, 'admin')
})

test('all ten extensions share one company, trace a CRM shipment and restore the same books',async t=>{
  const {admin,entityId,staff}=await server(t)
  const enabled=['people','purchasing','warehouse','finance','sales','manufacturing','quality','contracts','crm',
    'shipping','treasury','consolidation','expenses','engineering','planning','assistant']
  const postingDate='2026-01-10'
  const send=async(type,fields)=> (await admin.send({entityId,type,...fields})).id
  await send('modules',{enabled})
  const worker=await staff('crew','employee')
  const userId=(await admin.read()).users.find(u=>u.login==='crew').id
  await send('employee',{userId,name:'Pat',since:'2026-01-01'})
  await send('scheduleShift',{userId,firstDay:postingDate,lastDay:postingDate,weekdays:[6],
    start:'08:00',end:'16:00',breakMinutes:0,activity:'Warehouse'})
  await send('setAllowance',{userId,year:2026,activity:'Vacation',days:10,reason:'Annual plan'})
  const leave=await worker.send({entityId,type:'leaveRequest',activity:'Vacation',firstDay:postingDate,lastDay:postingDate})
  await send('timeDecision',{entryId:leave.id,outcome:'approved',reason:'Covered'})
  await send('lockPayroll',{firstDay:postingDate,lastDay:postingDate,reason:'Final'})
  await send('employee',{userId,name:'New name',since:'2026-01-01'})
  await send('opening',{postingDate,reason:'Seed',lines:[{account:'Cash',debit:100000},{account:'Opening equity',credit:100000}]})
  const customer='City Shop'
  const {id:sub}=await admin.send({type:'entity',name:'South'})
  await send('consolGroup',{name:'Group',reportingCurrency:'USD',members:[entityId,sub].map(memberEntityId=>
    ({memberEntityId,ownershipPct:100,method:'full'}))})
  await send('item',{...item,qty:10,postingDate})
  const start=await admin.read(),itemId=start.items[0].id,binId=start.bins.find(b=>b.entityId===entityId).id
  await send('docSave',{docNo:'D1',revision:'A',docType:'drawing',title:'Coupling',itemId,status:'in_review'})
  await send('qmPlan',{name:'Inspect',itemId,triggerType:'receiving',specs:[{name:'Width',kind:'numeric',minVal:5,maxVal:10,unit:'mm',required:true}]})
  const opportunityId=await send('crmOppCreate',{customer,title:'Parts',ownerRep:'Lee',stage:'proposal',source:'partner',
    expectedClose:postingDate,probability:50,lines:[{itemId,qty:4,unitPrice:800}]})
  await send('crmOppConvert',{opportunityId,terms:10,postingDate})
  const quote=(await admin.read()).crmOpportunities[0].quoteEventId
  const reserve=await send('reserve',{eventId:quote,postingDate,lines:[{eventId:quote,qty:4,binId}]})
  const ship=await send('ship',{eventId:reserve,postingDate,lines:[{eventId:reserve,qty:4}]})
  await send('shipmentCreate',{carrier:'Local',plannedShipDate:postingDate,shipEventIds:[ship]})
  await send('invoice',{eventId:ship,postingDate})
  const planId=await send('forecastCreate',{name:'Plan',method:'moving_avg',startMonth:'2026-02',horizonMonths:3})
  await send('forecastGenerate',{planId,itemIds:[itemId]})
  await send('arInvoice',{customer,ref:'A1',description:'Service',postingDate,terms:10,lines:[{account:'Sales',amount:5000}]})
  const unitId=await send('installedUnit',{customer,model:'M',installDate:postingDate,warrantyEnd:'2026-12-31'})
  const contractId=await send('serviceContract',{customer,title:'Care',kind:'service',startDate:postingDate,endDate:'2026-12-31',
    frequency:'quarterly',periodAmount:30000,deferRevenue:true,units:[{unitId}]})
  const billId=await send('contractBill',{contractId,postingDate})
  await send('contractCollect',{billId,bankAccount:'Cash',amount:15000,postingDate})
  const reportId=await send('expenseSubmit',{employee:'Pat',title:'Trip',reportDate:postingDate,
    lines:[{category:'meals',txDate:postingDate,merchant:'Cafe',paymentSource:'personal',amount:3000}]})
  await send('expenseReview',{reportId,status:'approved',reviewNotes:'OK'})
  await send('expensePost',{reportId,postingDate})
  await send('expenseReimburse',{reportId,bankAccount:'Cash',amount:3000,postingDate})
  await send('account',{name:'Payroll bank',kind:'bank'})
  await send('treasuryTransfer',{fromBank:'Cash',toBank:'Payroll bank',amount:20000,transferDate:postingDate})
  const aiProfileId=await send('aiProfileSave',{name:'Local Ollama',provider:'ollama',protocol:'openai_compat',endpointUrl:'http://127.0.0.1:11434/v1',model:'llama3.2'})
  await admin.call('ai/key',{mode:'books',entityId,profileId:aiProfileId,apiKey:'sk-team-test-4321'},200)
  await worker.call('ai/key',{mode:'books',entityId,profileId:aiProfileId,apiKey:'sk-hijack'},403)
  await worker.call('ai/test',{mode:'books',entityId,profileId:aiProfileId},403)
  await worker.call('ai/chat',{mode:'books',entityId,profileId:aiProfileId,prompt:'Hi'},403)
  await worker.send({entityId,type:'aiProfileSave',name:'Evil',provider:'custom',protocol:'openai_compat',endpointUrl:'http://127.0.0.1:11434/v1',model:'m'},403)
  const data=await admin.read()
  assert.equal(data.lines.reduce((n,l)=>n+l.debit-l.credit,0),0)
  assert.equal(data.items.find(i=>i.id===itemId).qty,6)
  assert.equal(data.shipments.length,1)
  assert.equal(data.lines.filter(l=>l.account==='Cash').reduce((n,l)=>n+l.debit-l.credit,0),92000)
  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','combined'))
  const db=new DatabaseSync(join(copy,'books.sqlite'),{readOnly:true})
  try {
    const {state}=await import('./ledger.mjs')
    const recovered=state(db)
    const {peopleState}=await import('./people.mjs')
    const owner=db.prepare("SELECT * FROM users WHERE role='owner'").get()
    assert.equal(data.people.shifts[0].status,'On leave')
    assert.deepEqual(JSON.parse(JSON.stringify(peopleState(db,owner).people)),data.people)
    assert.equal(data.aiProfiles[0].operator,'admin')
    assert.equal(data.aiProfiles[0].hasKey,true)
    assert.equal(data.aiProfiles[0].keyHint,'4321')
    assert.deepEqual(JSON.parse(JSON.stringify(recovered.aiProfiles)),data.aiProfiles.map(({hasKey:_,keyHint:__,...rest})=>rest))
    for (const key of ['lines','items','events','crmHistory','shipments','qmPlans','arInvoices','engDocuments',
      'bankTransfers','expenseReports','contractBills','consolGroups','forecastPlans']) {
      assert.ok(data[key].length,key)
      assert.deepEqual(JSON.parse(JSON.stringify(recovered[key])),data[key],key)
    }
  } finally {db.close()}
})

test('compensation profiles, reviewed payroll register, automatic YTD caps, voids and privacy enforce owner boundaries',async t=>{
  const {admin,entityId,staff}=await server(t)
  const worker=await staff('alex','employee')
  await admin.send({type:'modules',entityId,enabled:['people']})
  const userId=(await admin.read()).users.find(u=>u.login==='alex').id
  await admin.send({type:'employee',entityId,userId,name:'Alex Rivera',since:'2026-01-01'})

  const compCmd={type:'saveComp',entityId,userId,payBasis:'hourly',baseRate:2500,activityRates:{Shop:2000,Field:3000},
    filingStatus:'married',step2:false,step3:200000,step4a:0,step4b:0,step4c:2500,state:'PA',reason:'2026 W-4'}
  await worker.send(compCmd,403)
  await admin.send(compCmd)

  const addWork=async(day,start,end,act)=>{
    const {id}=await worker.send({type:'timeEntry',entityId,firstDay:day,start,end,activity:act})
    await admin.send({type:'timeDecision',entityId,entryId:id,outcome:'approved',reason:'OK'})
  }
  await addWork('2026-01-05','08:00','18:00','Shop')
  await addWork('2026-01-06','08:00','18:00','Shop')
  await addWork('2026-01-07','08:00','18:00','Shop')
  await addWork('2026-01-08','08:00','18:00','Field')
  await addWork('2026-01-09','08:00','18:00','Field')
  const {id:p1}=await admin.send({type:'lockPayroll',entityId,firstDay:'2026-01-05',lastDay:'2026-01-11',reason:'Wk 1'})

  await addWork('2026-01-12','08:00','16:00','Shop')
  const {id:p2}=await admin.send({type:'lockPayroll',entityId,firstDay:'2026-01-12',lastDay:'2026-01-18',reason:'Wk 2'})

  const {id:est1}=await admin.send({type:'estimateWages',entityId,periodId:p1,userId,payDate:'2026-01-16',state:'PA',
    version:2,payBasis:'hourly',rate:2500,activityRates:{Shop:2000,Field:3000},filingStatus:'married',step3:200000,step4c:2500,
    useRegisterYtd:true,paid:0,override:null,reason:'Wk 1 multi-rate'})
  await worker.send({type:'recordRegister',entityId,estimateId:est1,reason:'Denied'},403)
  const {id:reg1}=await admin.send({type:'recordRegister',entityId,estimateId:est1,reason:'Approved Wk 1'})
  await admin.send({type:'recordRegister',entityId,estimateId:est1,reason:'Dup'},400)

  const {id:est2}=await admin.send({type:'estimateWages',entityId,periodId:p2,userId,payDate:'2026-01-23',state:'PA',
    version:2,payBasis:'hourly',rate:2500,activityRates:{Shop:2000,Field:3000},filingStatus:'married',step3:200000,step4c:2500,
    useRegisterYtd:true,paid:0,override:null,reason:'Wk 2 auto YTD'})
  const ws=(await admin.read()).people
  assert.equal(ws.wages[0].id,est2)
  assert.equal(ws.wages[0].details.ytd,132000)
  assert.deepEqual(ws.wages[0].details.registerIds,[reg1])
  assert.equal(ws.comp.length,1)
  assert.equal(ws.registers.length,1)
  const staffRead=(await worker.read()).people
  assert.equal(staffRead.comp,undefined)
  assert.equal(staffRead.registers,undefined)

  // Void works even when People module is turned off (preserves audit corrections)
  await admin.send({type:'modules',entityId,enabled:[]})
  await worker.send({type:'voidRegister',entityId,registerId:reg1,reason:'No'},403)
  await admin.send({type:'voidRegister',entityId,registerId:reg1,reason:'Recalculate'})
  assert.equal((await admin.read()).people.registers[0].voidReason,'Recalculate')

  const {result:{folder}}=await admin.call('backup',{},201)
  const copy=await restore(folder,join(folder,'..','reg-tamper'))
  const db=new DatabaseSync(join(copy,'books.sqlite'))
  try {
    db.exec('UPDATE payrollRegisters SET net=1 WHERE id='+reg1)
    await assert.rejects(backup(copy),/Compensation or payroll register/)
  } finally {db.close()}
})

test('tax codes, exemptions, 1099 profiles and tax returns enforce owner-only access and stamp operator', { timeout: 30000 }, async t => {
  const { admin, entityId, staff } = await server(t)
  const bookkeeper = await staff('bk-tax', 'bookkeeper', 'A')
  await admin.send({ type: 'opening', entityId, postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })
  await admin.send({ ...item, entityId, qty: 10, postingDate: '2026-01-02' })
  const itemId = (await admin.read()).items[0].id
  await admin.send({ type: 'sale', entityId, itemId, qty: 5, party: 'Walk-in', taxRate: 600, postingDate: '2026-01-05' })

  for (const denied of [
    { type: 'taxCodeSave', entityId, code: 'PA-6', name: 'PA Sales', jurisdiction: 'PA', rateBps: 600 },
    { type: 'taxExemptionSave', entityId, customer: 'City', certNumber: 'EX-1', jurisdiction: 'PA', validFrom: '2026-01-01', validThrough: '2026-12-31' },
    { type: 'vendorTaxSave', entityId, supplier: 'Sup', formType: '1099_nec', tinLast4: '1234' }
  ]) await bookkeeper.send(denied, 403)

  const { id: codeId } = await admin.send({ type: 'taxCodeSave', entityId, code: 'PA-6', name: 'PA Sales', jurisdiction: 'PA', rateBps: 600, effectiveFrom: '2026-01-01' })
  await admin.send({ type: 'taxExemptionSave', entityId, customer: 'City', certNumber: 'EX-1', jurisdiction: 'PA', reason: 'government', validFrom: '2026-01-01', validThrough: '2026-12-31' })
  await admin.send({ type: 'vendorTaxSave', entityId, supplier: 'Sup', formType: '1099_nec', tinLast4: '1234', thresholdCents: 60000 })
  const { id: retId } = await admin.send({ type: 'taxReturnCreate', entityId, taxCodeId: codeId, periodStart: '2026-01-01', periodEnd: '2026-01-31' })
  await bookkeeper.send({ type: 'taxReturnFile', entityId, returnId: retId, filingRef: 'NO' }, 403)
  await admin.send({ type: 'taxReturnFile', entityId, returnId: retId, filingRef: 'PA-OK' })
  await bookkeeper.send({ type: 'taxReturnRemit', entityId, returnId: retId, bankAccount: 'Cash', remitDate: '2026-02-05' }, 403)
  await admin.send({ type: 'taxReturnRemit', entityId, returnId: retId, bankAccount: 'Cash', remitDate: '2026-02-05' })

  const d = await admin.read()
  assert.equal(d.taxCodes[0].operator, 'admin')
  assert.equal(d.taxExemptions[0].operator, 'admin')
  assert.equal(d.vendorTaxProfiles[0].operator, 'admin')
  assert.equal(d.taxReturns[0].operator, 'admin')
})
