import { states } from './states2026.mjs'
import { estimateTaxes, estimateFederal2026, calculateWages } from './wages.mjs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init,post } from './ledger.mjs'
import { peopleCommand,peopleState,verifyPeople } from './people.mjs'
import { approvedRegister, payrollReview, leaveBalances } from './web/people.js'

test('2026 single wage estimates across all 50 states, federal bands and annual caps',()=>{
  const codes='AK AL AR AZ CA CO CT DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY'.split(' ')
  assert.deepEqual(Object.keys(states).sort(),codes)
  const noIncome='AK FL NH NV SD TN TX WA WY'.split(' ')
  for (const code of codes) {
    const t=estimateTaxes(100000,0,code,52,2400)
    assert.deepEqual([t.federal,t.social,t.medicare,t.additional],[7808,6200,1450,0])
    assert.equal(estimateTaxes(200000,0,code,52,2400).stateIncome===0,noIncome.includes(code),code)
    assert.ok(Number.isSafeInteger(t.stateIncome) && t.stateIncome>=0,code)
    for (const [,value] of t.programs) assert.ok(Number.isSafeInteger(value) && value>0,code)
    for (const p of [26,52]) for (const pay of [12345,90000,155512,330000,650000,2200000]) {
      const tax=estimateTaxes(pay,0,code,p,2100).stateIncome
      assert.ok(Number.isSafeInteger(tax) && tax>=0 && tax<=pay,code)
    }
    for (const [floor] of states[code].rates) {
      const gross=Math.ceil((floor+states[code].deduction)*100/26)
      assert.ok(estimateTaxes(gross+1,0,code,26,0).stateIncome>=estimateTaxes(gross,0,code,26,0).stateIncome,code)
    }
  }
  assert.equal(estimateTaxes(650000,0,'IL',52,2100).stateIncome,32175)
  assert.equal(estimateTaxes(100000,0,'ND',52,2400).stateIncome,0)
  assert.equal(estimateTaxes(100000,0,'PA',52,2400).stateIncome,3070)
  assert.equal(estimateTaxes(100000,0,'CA',52,2400).programs[0][1],1300)
  assert.equal(estimateTaxes(100000,18400000,'FL',52,0).social,3100)
  assert.equal(estimateTaxes(100000,19950000,'FL',52,0).additional,450)
  assert.equal(estimateTaxes(100000,18450000,'AK',52,0).programs[0][1],0)
})

test('whole monthly accrual uses full months, year boundaries, carry caps and approved leave only',()=>{
  const base={entityId:1,userId:7,activity:'Vacation',since:'2023-02-10',accrual:'monthly',days:15,carryLimit:4}
  const people={allowances:[{...base,year:2023},{...base,year:2024},{...base,year:2025}],
    entries:[{...base,kind:'leave',status:'approved',firstDay:'2023-12-23',lastDay:'2024-01-01'}]}
  const at=(today,year=2024)=>leaveBalances({...people,today},1).find(b=>b.year===year)
  assert.equal(at('2023-03-31',2023).earned,0)
  assert.equal(at('2023-04-01',2023).earned,1)
  assert.equal(at('2023-12-31').carried,0)
  assert.equal(at('2024-01-01').carried,3)
  assert.equal(at('2024-02-29').allowed,4)
  assert.equal(at('2024-03-01').allowed,5)
  people.allowances[1].quarterAccrual=1
  assert.equal(at('2024-03-01').allowed,5.5)
  people.allowances[1].quarterAccrual=0
  assert.equal(at('2025-01-01',2025).carried,4)
  people.entries[0].status='pending'
  assert.equal(at('2024-01-01').carried,4)
  people.allowances.push({...base,year:2023,days:0})
  assert.equal(at('2024-01-01').carried,0)
  assert.equal(at('2024-12-31').earned,13)
  assert.equal(at('2025-01-01').earned,15)
})

test('pay period clips leave, flags missing or unresolved time, and exports only approved company totals with source IDs',()=>{
  const profile={entityId:1,userId:5,since:'2024-01-01',name:'Ali'}
  const work={entityId:1,userId:5,kind:'time',status:'approved',firstDay:'2024-02-29',lastDay:'2024-02-29',
    startMinute:480,endMinute:900,breakMinutes:20,activity:'Private',id:1}
  const people={profiles:[profile,{...profile,name:'Alison'},{...profile,userId:6},{...profile,userId:7,since:'2024-03-02'},
    {...profile,userId:8,entityId:2}],today:'2024-03-04',entries:[
    work,{...work,id:2,kind:'leave',startMinute:0,endMinute:1440,breakMinutes:0,firstDay:'2024-03-01',lastDay:'2024-03-03'},
    {...work,id:3,status:'voided'},{...work,id:4,entityId:2,userId:8,status:'running'},
    {...work,id:5,status:'pending',firstDay:'2024-02-28',lastDay:'2024-02-28'}]}
  const report=(from='2024-02-29',to='2024-03-01')=>payrollReview(people,1,from,to)
  assert.deepEqual(report().csv.slice(1),[[1,'2024-02-29','2024-03-01',5,'Alison',400,1,'#1 #2']])
  assert.deepEqual(report().missing.map(p=>p.id),[6])
  assert.equal(report('2024-02-28').csv,null)
  assert.equal(report('2024-02-27','2024-02-27').csv,null)
  for (const date of ['','2024-02-30','2024-03-02']) assert.ok(report(date).error)
  assert.ok(report(undefined,'2024-03-05').error)
  people.entries.push({...work,id:6,userId:6,status:'running',endMinute:null})
  assert.deepEqual(report().rows[1].open,[6])
  assert.equal(report().csv,null)
})

test('clock uses host time, ends at midnight, preserves breaks and allows corrections without erasing decisions',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  t.mock.timers.enable({apis:['Date'],now:new Date(2025,0,4,22).getTime()})
  init(db)
  const entityId=post(db,{type:'entity',name:'Shop'})
  post(db,{entityId,type:'modules',enabled:['people']})
  const create=role=>{
    const company=role==='owner'?null:entityId
    const id=db.prepare("INSERT INTO users(login,role,entityId,department,salt,digest,mustChange,created) VALUES(?,?,?,'','','',0,?)")
      .run(role,role,company,new Date().toISOString()).lastInsertRowid
    return {role,id,entityId:company}
  }
  const admin=create('owner'),employee=create('employee')
  const send=(actor,type,fields={})=>peopleCommand(db,actor,{type,entityId,...fields})
  const read=()=>peopleState(db,employee).people.entries
  const approve=entryId=>send(admin,'timeDecision',{entryId,outcome:'approved',reason:'Reviewed'})
  send(admin,'employee',{userId:employee.id,name:'Shop staff',since:'2025-01-01'})
  const shiftId=send(admin,'scheduleShift',{userId:employee.id,firstDay:'2025-01-04',lastDay:'2025-01-04',weekdays:[6],
    start:'22:00',end:'24:00',breakMinutes:10,activity:'Night'})
  const planned=()=>peopleState(db,employee).people.shifts[0]
  assert.equal(planned().status,'Scheduled')
  assert.throws(()=>send(admin,'reviewShift',{shiftId,outcome:'reviewed',reason:'Too early'}),/missing or short/)
  const start={activity:'Packing',start:'07:00',end:'24:00',firstDay:'2024-01-01'}
  const entryId=send(employee,'clockIn',start)
  assert.equal(read()[0].startMinute,1320)
  assert.equal(read()[0].firstDay,'2025-01-04')
  assert.throws(()=>approve(entryId),/clock out/)
  assert.throws(()=>send(employee,'clockOut',{entryId}),/working minute/)
  assert.throws(()=>send(admin,'clockOut',{entryId}),{status:403})
  assert.throws(()=>send(employee,'clockIn',start),/open shift/)
  t.mock.timers.tick(155*60000)
  assert.equal(planned().status,'Pending')
  send(employee,'clockOut',{entryId,breakMinutes:10})
  assert.equal(read()[0].endMinute,1440)
  assert.throws(()=>send(employee,'clockOut',{entryId}),/running shift/)
  approve(entryId)
  assert.equal(planned().status,'Covered')
  assert.equal(planned().worked,110)
  const next=send(employee,'timeEntry',{firstDay:'2025-01-05',start:'00:00',end:'00:35',activity:'Packing'})
  approve(next)
  const normal=send(employee,'clockIn',start)
  t.mock.timers.tick(85*60000)
  send(employee,'clockOut',{entryId:normal,breakMinutes:5})
  approve(normal)
  assert.deepEqual(approvedRegister(read(),entityId,'2025-01').map(e=>e.work),[80,35,110])
  verifyPeople(db)
  db.prepare('UPDATE timeEntries SET startMinute=5 WHERE id=?').run(normal)
  assert.throws(()=>verifyPeople(db),/time or leave/)
})

test('2026 IRS Pub. 15-T Worksheet 1A W-4 schedules, FLSA multi-rate overtime, and salaried pay',t=>{
  // Standard deduction adjustments & filing statuses: Single ($8,600), MFJ ($12,900), HOH ($8,600)
  assert.equal(estimateFederal2026(100000,52,{filingStatus:'single'}),7808)
  assert.equal(estimateFederal2026(200000,52,{filingStatus:'married'}),15615)
  assert.equal(estimateFederal2026(150000,52,{filingStatus:'hoh'}),11746)
  // Step 2(c) checkbox uses higher tables (zero Step 1g deduction)
  assert.ok(estimateFederal2026(200000,52,{filingStatus:'married',step2:true})>estimateFederal2026(200000,52,{filingStatus:'married'}))
  assert.ok(estimateFederal2026(150000,52,{filingStatus:'hoh',step2:true})>estimateFederal2026(150000,52,{filingStatus:'hoh'}))
  // Step 3 credits floor at 0; Step 4(a) other income raises tax; Step 4(b) lowers tax; Step 4(c) adds per period
  assert.equal(estimateFederal2026(100000,52,{filingStatus:'single',step3:500000}),0)
  assert.equal(estimateFederal2026(100000,52,{filingStatus:'single',step3:1000000,step4c:2500}),2500)
  assert.ok(estimateFederal2026(200000,52,{filingStatus:'married',step4a:1000000})>estimateFederal2026(200000,52,{filingStatus:'married'}))
  assert.ok(estimateFederal2026(200000,52,{filingStatus:'married',step4b:1000000})<estimateFederal2026(200000,52,{filingStatus:'married'}))

  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  t.mock.timers.enable({apis:['Date'],now:new Date(2026,0,20,12).getTime()})
  init(db)
  const entityId=post(db,{type:'entity',name:'PayrollLab'})
  post(db,{entityId,type:'modules',enabled:['people']})
  const mkUser=(login,role='employee')=>{
    const id=db.prepare("INSERT INTO users(login,role,entityId,department,salt,digest,mustChange,created) VALUES(?,?,?,'','','',0,?)")
      .run(login,role,role==='owner'?null:entityId,new Date().toISOString()).lastInsertRowid
    return {id,role,entityId:role==='owner'?null:entityId}
  }
  const owner=mkUser('owner','owner'),emp=mkUser('alex')
  const send=(actor,type,fields={})=>peopleCommand(db,actor,{type,entityId,...fields})
  send(owner,'employee',{userId:emp.id,name:'Alex Rivera',since:'2026-01-01'})
  for (const [d,start,end,act] of [
    ['2026-01-05','08:00','18:00','Shop'],['2026-01-06','08:00','18:00','Shop'],['2026-01-07','08:00','18:00','Shop'],
    ['2026-01-08','08:00','18:00','Field'],['2026-01-09','08:00','18:00','Field']
  ]) {
    const eid=send(emp,'timeEntry',{firstDay:d,start,end,activity:act})
    send(owner,'timeDecision',{entryId:eid,outcome:'approved',reason:'OK'})
  }
  const pid=send(owner,'lockPayroll',{firstDay:'2026-01-05',lastDay:'2026-01-11',reason:'W2'})
  const p=db.prepare('SELECT * FROM payrollPeriods WHERE id=?').get(pid)
  // FLSA multi-rate: 30h @ $20 + 20h @ $30 = $1,200 straight; weighted $24/hr; 10h half-time premium = $120 => $1,320 gross ($960 reg + $360 OT)
  const mr=calculateWages(db,p,{userId:emp.id,state:'PA',payDate:'2026-01-16',version:2,payBasis:'hourly',rate:2500,
    activityRates:{Shop:2000,Field:3000},filingStatus:'married',step3:200000,step4c:2500,paid:0,reason:'FLSA weighted'})
  assert.equal(mr.regularPay,96000)
  assert.equal(mr.overtimePay,36000)
  assert.equal(mr.gross,132000)
  assert.equal(mr.rateBreakdown.length,2)
  // Salaried exempt: $78,000/yr weekly = $1,500.00 flat, zero overtime
  const sal=calculateWages(db,p,{userId:emp.id,state:'PA',payDate:'2026-01-16',version:2,payBasis:'salaried',annualSalary:7800000,
    filingStatus:'hoh',reason:'Exempt'})
  assert.deepEqual([sal.regularPay,sal.overtimePay,sal.gross],[150000,0,150000])
  // Legacy v0.28.0 call remains intact without version=2 fields
  const leg=calculateWages(db,p,{userId:emp.id,state:'PA',payDate:'2026-01-16',rate:2500,ytd:0,paid:0,override:null,reason:'Legacy'})
  assert.equal(leg.version,undefined)
  assert.equal(leg.gross,137500)
})
