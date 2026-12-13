import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init,post } from './ledger.mjs'
import { peopleCommand,peopleState,verifyPeople } from './people.mjs'
import { approvedRegister } from './web/people.js'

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
  const start={activity:'Packing',start:'07:00',end:'24:00',firstDay:'2024-01-01'}
  const entryId=send(employee,'clockIn',start)
  assert.equal(read()[0].startMinute,1320)
  assert.equal(read()[0].firstDay,'2025-01-04')
  assert.throws(()=>approve(entryId),/clock out/)
  assert.throws(()=>send(employee,'clockOut',{entryId}),/working minute/)
  assert.throws(()=>send(admin,'clockOut',{entryId}),{status:403})
  assert.throws(()=>send(employee,'clockIn',start),/open shift/)
  t.mock.timers.tick(155*60000)
  send(employee,'clockOut',{entryId,breakMinutes:10})
  assert.equal(read()[0].endMinute,1440)
  assert.throws(()=>send(employee,'clockOut',{entryId}),/running shift/)
  approve(entryId)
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
