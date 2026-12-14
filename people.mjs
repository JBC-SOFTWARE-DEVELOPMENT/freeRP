import { calculateWages } from './wages.mjs'
import { states } from './states2026.mjs'
import { payrollReview } from './web/people.js'
import { deny } from './identity.mjs'
import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'
import { isEnabled } from './modules.mjs'

export const peopleTypes=['employee','timeEntry','clockIn','clockOut','leaveRequest','timeDecision','scheduleShift','reviewShift','setAllowance','lockPayroll','reopenPayroll','separate','estimateWages','saveComp','recordRegister','voidRegister']

export function initPeople(db) {
  db.exec(`CREATE TABLE employees(
      id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,userId INTEGER NOT NULL REFERENCES users,
      name TEXT NOT NULL,title TEXT NOT NULL,since TEXT NOT NULL,actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX employeeHistory ON employees(userId,id);
    CREATE TABLE timeEntries(
      id INTEGER PRIMARY KEY,profileId INTEGER NOT NULL REFERENCES employees,actorId INTEGER NOT NULL REFERENCES users,
      kind TEXT NOT NULL CHECK(kind IN ('time','clock','leave')),
      firstDay TEXT NOT NULL,lastDay TEXT NOT NULL,startMinute INTEGER NOT NULL,endMinute INTEGER,
      breakMinutes INTEGER NOT NULL,activity TEXT NOT NULL,project TEXT NOT NULL,created TEXT NOT NULL,finished TEXT NOT NULL
    ) STRICT;
    CREATE INDEX employeeTime ON timeEntries(profileId,firstDay,lastDay);
    CREATE TABLE timeDecisions(
      id INTEGER PRIMARY KEY,entryId INTEGER NOT NULL REFERENCES timeEntries,actorId INTEGER NOT NULL REFERENCES users,
      outcome TEXT NOT NULL CHECK(outcome IN ('approved','rejected','withdrawn','voided')),reason TEXT NOT NULL,created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX timeHistory ON timeDecisions(entryId,id);
    CREATE VIEW timeStatus AS SELECT t.*,e.entityId,e.userId,e.name,e.since,
      coalesce((SELECT outcome FROM timeDecisions d WHERE d.entryId=t.id ORDER BY id DESC LIMIT 1),
        CASE WHEN t.endMinute IS NULL THEN 'running' ELSE 'pending' END) AS status
      FROM timeEntries t JOIN employees e ON e.id=t.profileId;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=21`)
}

export function initCalendar(db) {
  db.exec(`CREATE TABLE shifts(
      id INTEGER PRIMARY KEY,profileId INTEGER NOT NULL REFERENCES employees,workDate TEXT NOT NULL,
      startMinute INTEGER NOT NULL,endMinute INTEGER NOT NULL,breakMinutes INTEGER NOT NULL,activity TEXT NOT NULL,
      actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX roster ON shifts(profileId,workDate);
    CREATE TABLE shiftReviews(
      id INTEGER PRIMARY KEY,shiftId INTEGER NOT NULL REFERENCES shifts,
      outcome TEXT NOT NULL CHECK(outcome IN ('cancelled','reviewed')),reason TEXT NOT NULL,
      lastDecisionId INTEGER REFERENCES timeDecisions,actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX shiftHistory ON shiftReviews(shiftId,id);
    CREATE VIEW shiftCalendar AS SELECT s.*,e.entityId,e.userId,e.since,
      EXISTS(SELECT 1 FROM shiftReviews WHERE shiftId=s.id AND outcome='cancelled') AS cancelled
      FROM shifts s JOIN employees e ON e.id=s.profileId;
    CREATE TABLE leaveAllowances(
      id INTEGER PRIMARY KEY,profileId INTEGER NOT NULL REFERENCES employees,year INTEGER NOT NULL,
      activity TEXT NOT NULL,days INTEGER NOT NULL,reason TEXT NOT NULL,actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX allowanceHistory ON leaveAllowances(profileId,id);
  `)
}

export function initPayroll(db) {
  db.exec(`ALTER TABLE leaveAllowances ADD COLUMN accrual TEXT NOT NULL DEFAULT 'annual' CHECK(accrual IN ('annual','monthly'));
    ALTER TABLE leaveAllowances ADD COLUMN carryLimit INTEGER NOT NULL DEFAULT 0 CHECK(carryLimit BETWEEN 0 AND 366);
    CREATE TABLE payrollPeriods(
      id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,firstDay TEXT NOT NULL,lastDay TEXT NOT NULL,
      actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL,reason TEXT NOT NULL,
      snapshot TEXT NOT NULL,decisionThrough INTEGER NOT NULL REFERENCES timeDecisions,profileThrough INTEGER NOT NULL REFERENCES employees,
      reopenedBy INTEGER REFERENCES users,reopened TEXT,reopenReason TEXT,
      CHECK((reopenedBy IS NULL)=(reopened IS NULL) AND (reopened IS NULL)=(reopenReason IS NULL))
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=25`)
}

export function initEmployment(db) {
  db.exec(`ALTER TABLE leaveAllowances ADD COLUMN fraction INTEGER NOT NULL DEFAULT 0 CHECK(fraction BETWEEN 0 AND 3);
    ALTER TABLE leaveAllowances ADD COLUMN carryFraction INTEGER NOT NULL DEFAULT 0 CHECK(carryFraction BETWEEN 0 AND 3);
    ALTER TABLE leaveAllowances ADD COLUMN quarterAccrual INTEGER NOT NULL DEFAULT 0 CHECK(quarterAccrual IN (0,1));
    CREATE TABLE separations(
      id INTEGER PRIMARY KEY,profileId INTEGER NOT NULL REFERENCES employees,lastDay TEXT NOT NULL,
      policy TEXT NOT NULL CHECK(policy IN ('review','forfeit','cancel')),reason TEXT NOT NULL,
      actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE wageEstimates(
      id INTEGER PRIMARY KEY,periodId INTEGER NOT NULL REFERENCES payrollPeriods,actorId INTEGER NOT NULL REFERENCES users,
      created TEXT NOT NULL,details TEXT NOT NULL
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=26`)
}

export function initPayrollV2(db) {
  db.exec(`CREATE TABLE employeeComp(
      id INTEGER PRIMARY KEY,profileId INTEGER NOT NULL REFERENCES employees,
      payBasis TEXT NOT NULL CHECK(payBasis IN ('hourly','salaried')),
      baseRate INTEGER NOT NULL CHECK(baseRate BETWEEN 1 AND 100000000),
      activityRates TEXT NOT NULL DEFAULT '{}',
      filingStatus TEXT NOT NULL CHECK(filingStatus IN ('single','married','hoh')),
      step2 INTEGER NOT NULL CHECK(step2 IN (0,1)),
      step3 INTEGER NOT NULL CHECK(step3 BETWEEN 0 AND 100000000),
      step4a INTEGER NOT NULL CHECK(step4a BETWEEN 0 AND 1000000000),
      step4b INTEGER NOT NULL CHECK(step4b BETWEEN 0 AND 1000000000),
      step4c INTEGER NOT NULL CHECK(step4c BETWEEN 0 AND 100000000),
      state TEXT NOT NULL,reason TEXT NOT NULL,actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL
    ) STRICT;
    CREATE INDEX compHistory ON employeeComp(profileId,id);
    CREATE TABLE payrollRegisters(
      id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      periodId INTEGER NOT NULL REFERENCES payrollPeriods,estimateId INTEGER NOT NULL REFERENCES wageEstimates,
      userId INTEGER NOT NULL REFERENCES users,taxYear INTEGER NOT NULL CHECK(taxYear BETWEEN 2026 AND 9999),
      payDate TEXT NOT NULL,gross INTEGER NOT NULL CHECK(gross >= 0),net INTEGER NOT NULL CHECK(net >= 0),
      reason TEXT NOT NULL,actorId INTEGER NOT NULL REFERENCES users,created TEXT NOT NULL,
      voidedBy INTEGER REFERENCES users,voidedAt TEXT,voidReason TEXT,
      CHECK((voidedBy IS NULL)=(voidedAt IS NULL) AND (voidedAt IS NULL)=(voidReason IS NULL))
    ) STRICT;
    CREATE INDEX registerLookup ON payrollRegisters(entityId,userId,taxYear,payDate);
    CREATE UNIQUE INDEX activeRegister ON payrollRegisters(periodId,userId) WHERE voidedAt IS NULL;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=27`)
}

export function verifyPayrollV2(db) {
  const invalid=()=>{throw Error('Compensation or payroll register history is inconsistent.')}
  db.prepare('SELECT id FROM employeeComp LIMIT 1').get()
  db.prepare('SELECT id FROM payrollRegisters LIMIT 1').get()
  for (const c of db.prepare('SELECT c.*,u.role FROM employeeComp c JOIN users u ON u.id=c.actorId').iterate()) {
    if (c.role!=='owner' || !c.reason.trim() || !Object.hasOwn(states,c.state) ||
        (c.payBasis==='hourly' && c.baseRate>1000000)) invalid()
    let parsed
    try { parsed=JSON.parse(c.activityRates) } catch { invalid() }
    if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) invalid()
    for (const [k,v] of Object.entries(parsed)) {
      if (typeof k!=='string' || !k.trim() || !Number.isSafeInteger(v) || v<1 || v>1000000) invalid()
    }
  }
  for (const r of db.prepare(`SELECT r.*,u.role,v.role AS voider,w.periodId AS estPeriod,w.details,p.entityId AS periodEntity
      FROM payrollRegisters r JOIN users u ON u.id=r.actorId
      LEFT JOIN users v ON v.id=r.voidedBy
      JOIN wageEstimates w ON w.id=r.estimateId
      JOIN payrollPeriods p ON p.id=r.periodId`).iterate()) {
    const d=JSON.parse(r.details)
    if (r.role!=='owner' || !r.reason.trim() || r.estPeriod!==r.periodId || r.periodEntity!==r.entityId ||
        d.userId!==r.userId || d.payDate!==r.payDate || Number(r.payDate.slice(0,4))!==r.taxYear ||
        d.gross!==r.gross || d.net!==r.net ||
        (r.voidedAt!==null && (r.voider!=='owner' || !r.voidReason.trim()))) invalid()
  }
}

function endOfService(db,userId) {
  const end=db.prepare(`SELECT s.* FROM separations s JOIN employees e ON e.id=s.profileId
    WHERE e.userId=? ORDER BY s.id DESC LIMIT 1`).get(userId)
  return end?.policy==='cancel'?undefined:end?.lastDay
}

function checkEnd(db,userId,last) {
  check((endOfService(db,userId) ?? '9999-12-31')>=last,'Choose dates on or before the last employment day.')
}

function clearAfter(db,userId,last) {
  check(!db.prepare(`SELECT id FROM timeStatus WHERE userId=? AND status IN ('running','pending','approved') AND lastDay>?`).get(userId,last) &&
    !db.prepare('SELECT id FROM shiftCalendar WHERE userId=? AND workDate>? AND NOT cancelled').get(userId,last),
    'Finish open time and resolve later shifts, time or leave before ending employment.')
}

function separate(db,actor,cmd,created,enabled) {
  if (actor.role!=='owner') deny()
  const userId=integer(cmd.userId,'employee')
  const profile=db.prepare('SELECT * FROM employees WHERE userId=? AND entityId=? ORDER BY id DESC LIMIT 1').get(userId,cmd.entityId)
  check(profile,'Choose an employee in this company.')
  const prior=endOfService(db,userId),cancel=cmd.policy==='cancel'
  check(cancel?prior:enabled && !prior && ['review','forfeit'].includes(cmd.policy),'Check the current employment status and People setting.')
  const last=cancel?prior:day(cmd.lastDay)
  check(last>=profile.since,'Choose a last day on or after the hire date.')
  editable(db,cmd.entityId,last,'9999-12-31')
  if (!cancel) {
    check(!db.prepare("SELECT id FROM timeStatus WHERE userId=? AND status='running'").get(userId),'Finish open time first.')
    clearAfter(db,userId,last)
  }
  return db.prepare('INSERT INTO separations(profileId,lastDay,policy,reason,actorId,created) VALUES(?,?,?,?,?,?)')
    .run(profile.id,last,cmd.policy,text(cmd.reason,'employment change reason'),actor.id,created).lastInsertRowid
}

export function verifyEmployment(db) {
  const invalid=()=>{throw Error('Employment or wage history is inconsistent.')}
  const ends=new Map()
  for (const s of db.prepare(`SELECT s.*,u.role,e.userId,e.since FROM separations s JOIN employees e ON e.id=s.profileId
    JOIN users u ON u.id=s.actorId ORDER BY s.id`).iterate()) {
    const prior=ends.get(s.userId)
    if (s.role!=='owner' || !s.reason.trim() || day(s.lastDay)<s.since ||
        (s.policy==='cancel'?prior!==s.lastDay:prior)) invalid()
    if (s.policy==='cancel') ends.delete(s.userId)
    else ends.set(s.userId,s.lastDay)
  }
  for (const [id,last] of ends) clearAfter(db,id,last)
  for (const w of db.prepare('SELECT w.*,u.role FROM wageEstimates w JOIN users u ON u.id=w.actorId').iterate()) {
    const period=db.prepare('SELECT * FROM payrollPeriods WHERE id=?').get(w.periodId)
    if (w.role!=='owner' || JSON.stringify(calculateWages(db,period,JSON.parse(w.details)))!==w.details) invalid()
  }
}

function editable(db,entityId,from,through=from) {
  const locked=db.prepare('SELECT firstDay,lastDay FROM payrollPeriods WHERE entityId=? AND reopened IS NULL AND firstDay<=? AND lastDay>=?')
    .get(entityId,through,from)
  if (locked) check(false,'Payroll time is locked for '+locked.firstDay+' through '+locked.lastDay+'. Ask the owner to reopen it before making changes.')
}

function payroll(db,actor,cmd,created,today,enabled) {
  if (actor.role!=='owner') deny()
  const {entityId}=cmd,reason=text(cmd.reason,'payroll reason')
  if (cmd.type==='reopenPayroll') {
    const id=integer(cmd.periodId,'payroll period')
    const result=db.prepare(`UPDATE payrollPeriods SET reopenedBy=?,reopened=?,reopenReason=?
      WHERE id=? AND entityId=? AND reopened IS NULL`).run(actor.id,created,reason,id,entityId)
    check(result.changes,'Choose a locked period in this company.')
    return id
  }
  check(enabled,'Turn on People in Company setup first.')
  const from=day(cmd.firstDay),through=day(cmd.lastDay)
  check(from<=through && through<today,'Choose a completed period ending before today.')
  editable(db,entityId,from,through)
  const {people}=peopleState(db,actor)
  const {csv,missing}=payrollReview(people,entityId,from,through)
  check(csv,'Resolve open entries and shift exceptions and approve time or leave before locking.')
  check(!missing.length || cmd.checked===true,'Check employees without approved records first.')
  return db.prepare(`INSERT INTO payrollPeriods(entityId,firstDay,lastDay,actorId,created,reason,snapshot,decisionThrough,profileThrough)
    VALUES(?,?,?,?,?,?,?,(SELECT max(id) FROM timeDecisions),?)`).run(entityId,from,through,actor.id,created,reason,JSON.stringify(csv),people.profiles.at(-1).id).lastInsertRowid
}

export function verifyPayroll(db) {
  const invalid=()=>{throw Error('Payroll period or leave policy is inconsistent.')}
  if (db.prepare("SELECT id FROM leaveAllowances WHERE accrual NOT IN ('annual','monthly') OR carryLimit NOT BETWEEN 0 AND 366").get()) invalid()
  let records
  for (const p of db.prepare(`SELECT p.*,u.role,r.role AS reviewer FROM payrollPeriods p JOIN users u ON u.id=p.actorId
    LEFT JOIN users r ON r.id=p.reopenedBy ORDER BY p.id`).iterate()) {
    if (p.role!=='owner' || !p.reason.trim() || day(p.firstDay)>day(p.lastDay) ||
        p.reopened!==null && (p.reviewer!=='owner' || !p.reopenReason.trim())) invalid()
    records??=peopleState(db,{role:'owner',entityId:null,id:p.actorId}).people
    const people={...records,profiles:records.profiles.filter(e=>e.id<=p.profileThrough),today:p.lastDay}
    // Replay approvals at lock time even if the period was later reopened and corrected.
    const status=new Map()
    for (const d of records.decisions) if (d.id<=p.decisionThrough) status.set(d.entryId,d.outcome)
    const entries=records.entries.filter(e=>status.get(e.id)==='approved').map(e=>({...e,status:'approved'}))
    const saved=payrollReview({...people,entries,shifts:[]},p.entityId,p.firstDay,p.lastDay).csv
    if (!saved || JSON.stringify(saved)!==p.snapshot) invalid()
    if (p.reopened!==null) continue
    if (db.prepare(`SELECT id FROM payrollPeriods WHERE entityId=? AND id<? AND reopened IS NULL AND firstDay<=? AND lastDay>=?`)
      .get(p.entityId,p.id,p.lastDay,p.firstDay)) invalid()
    if (JSON.stringify(payrollReview(people,p.entityId,p.firstDay,p.lastDay).csv)!==p.snapshot) invalid()
  }
}

function scope(actor) {
  return [Number(actor.role==='owner'),actor.entityId,actor.id]
}

export function peopleInbox(db,actor) {
  const profile=db.prepare('SELECT count(*) AS n FROM employees WHERE ? OR (entityId=? AND userId=?)').get(...scope(actor))
  if (!profile.n) return ''
  const counts=db.prepare(`SELECT count(*) AS n,count(t.endMinute) AS ended,
    coalesce(sum((SELECT count(*) FROM timeDecisions d WHERE d.entryId=t.id)),0) AS reviewed
    FROM timeEntries t JOIN employees e ON e.id=t.profileId WHERE ? OR (e.entityId=? AND e.userId=?)`).get(...scope(actor))
  const calendar=db.prepare(`SELECT
    coalesce(sum((SELECT count(*) FROM shifts WHERE profileId=e.id)),0) AS planned,
    coalesce(sum((SELECT count(*) FROM shiftReviews r JOIN shifts s ON s.id=r.shiftId WHERE s.profileId=e.id)),0) AS checked,
    coalesce(sum((SELECT count(*) FROM separations WHERE profileId=e.id)),0) AS ended,
    coalesce(sum((SELECT count(*) FROM leaveAllowances WHERE profileId=e.id)),0) AS allocated
    FROM employees e WHERE ? OR (entityId=? AND userId=?)`).get(...scope(actor))
  return [profile.n,counts.n,counts.ended,counts.reviewed,calendar.planned,calendar.checked,calendar.allocated,calendar.ended,
    actor.role==='owner'?'':+isEnabled(db,actor.entityId,'people')].join('/')
}

// Use the host's local workday. Keep absolute timestamps separately for the audit trail.
function localTime(now) {
  const stamp=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString()
  return {date:stamp.slice(0,10),minute:now.getHours()*60+now.getMinutes()}
}

export function peopleState(db,actor) {
  const profiles=db.prepare('SELECT * FROM employees WHERE ? OR (entityId=? AND userId=?) ORDER BY id').all(...scope(actor))
  if (!profiles.length && actor.role!=='owner') return {}
  const entries=db.prepare('SELECT * FROM timeStatus WHERE ? OR (entityId=? AND userId=?) ORDER BY id DESC').all(...scope(actor))
  const decisions=db.prepare(`SELECT d.* FROM timeDecisions d JOIN timeEntries t ON t.id=d.entryId
    JOIN employees e ON e.id=t.profileId WHERE ? OR (e.entityId=? AND e.userId=?) ORDER BY d.id`).all(...scope(actor))
  const now=localTime(new Date())
  const shifts=db.prepare('SELECT * FROM shiftCalendar WHERE ? OR (entityId=? AND userId=?) ORDER BY workDate,startMinute,id').all(...scope(actor))
  const reviews=db.prepare(`SELECT r.*,s.entityId FROM shiftReviews r JOIN shiftCalendar s ON s.id=r.shiftId
    WHERE ? OR (s.entityId=? AND s.userId=?) ORDER BY r.id`).all(...scope(actor))
  const allowances=db.prepare(`SELECT a.*,e.userId,e.entityId,e.since FROM leaveAllowances a JOIN employees e ON e.id=a.profileId
    WHERE ? OR (e.entityId=? AND e.userId=?) ORDER BY a.id`).all(...scope(actor))
  const periods=actor.role==='owner'?db.prepare('SELECT * FROM payrollPeriods ORDER BY id DESC').all():undefined
  const modern=db.prepare('PRAGMA user_version').get().user_version>=26
  const v27=db.prepare('PRAGMA user_version').get().user_version>=27
  const separations=modern?db.prepare(`SELECT s.*,e.userId,e.entityId FROM separations s JOIN employees e ON e.id=s.profileId
    WHERE ? OR (e.entityId=? AND e.userId=?) ORDER BY s.id`).all(...scope(actor)):[]
  for (const a of allowances) {
    a.days+=(a.fraction ?? 0)/4
    a.carryLimit+=(a.carryFraction ?? 0)/4
  }
  const wages=modern && periods?db.prepare(`SELECT w.*,p.entityId FROM wageEstimates w JOIN payrollPeriods p ON p.id=w.periodId
    ORDER BY w.id DESC`).all().map(w=>({...w,details:JSON.parse(w.details)})):undefined
  const comp=v27 && periods?db.prepare(`SELECT c.*,e.userId,e.entityId FROM employeeComp c JOIN employees e ON e.id=c.profileId
    ORDER BY c.id`).all().map(c=>({...c,step2:Boolean(c.step2),activityRates:JSON.parse(c.activityRates)})):undefined
  const registers=v27 && periods?db.prepare('SELECT * FROM payrollRegisters ORDER BY id DESC').all():undefined
  const jurisdictions=periods?Object.entries(states).map(([code,s])=>[code,s.name]):undefined
  const coverage=shiftCoverage(db,now)
  for (const s of shifts) Object.assign(s,coverage(s))
  return {people:{profiles,entries,decisions,shifts,reviews,allowances,periods,separations,wages,comp,registers,jurisdictions,today:now.date,
    enabled:actor.role==='owner'?undefined:isEnabled(db,actor.entityId,'people')}}
}

function minute(value) {
  check(typeof value==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value),'Enter a valid time in hours and minutes.')
  return +value.slice(0,2)*60 + +value.slice(3)
}

function validSpan(first,last,start,end,rest,leave) {
  day(first)
  day(last)
  if (leave && (start!==0 || end!==1440))
    return first===last && start>=0 && end<=1440 && [120,240,360].includes(end-start) && !rest
  if (leave) return last>=first && Date.parse(last)-Date.parse(first)<366*86400000 && start===0 && end===1440 && !rest
  return last===first && start>=0 && start<1440 && rest>=0 && (end===null?!rest:end<=1440 && end-start>rest)
}

function overlap(db,userId,first,last,start,end,skip=0) {
  return db.prepare(`SELECT 1 FROM timeStatus WHERE userId=? AND id<>? AND status IN ('approved','pending','running')
    AND firstDay<=? AND lastDay>=? AND startMinute<? AND coalesce(endMinute,1440)>? LIMIT 1`)
    .get(userId,skip,last,first,end ?? 1440,start)
}

function shiftCoverage(db,now) {
  const entries=db.prepare(`SELECT t.*, (SELECT max(id) FROM timeDecisions WHERE entryId=t.id) AS decision
    FROM timeStatus t WHERE t.userId=? AND firstDay<=? AND lastDay>=? AND startMinute<? AND coalesce(endMinute,1440)>?`)
  const prior=db.prepare('SELECT lastDecisionId FROM shiftReviews WHERE shiftId=? ORDER BY id DESC LIMIT 1')
  return s=>{
    if (s.cancelled) return {status:'Cancelled'}
    let worked=0,leave=0,pending=false,lastDecisionId=null
    for (const e of entries.iterate(s.userId,s.workDate,s.workDate,s.endMinute,s.startMinute)) {
      if (e.status==='pending' || e.status==='running') pending=true
      if (e.status!=='approved' && e.status!=='voided') continue
      if (e.decision>lastDecisionId) lastDecisionId=e.decision
      if (e.status==='voided') continue
      if (e.kind==='leave') leave+=Math.min(s.endMinute,e.endMinute)-Math.max(s.startMinute,e.startMinute)
      // A break has no exact time. Count only minutes certain to fall in this shift.
      else worked+=Math.max(0,Math.min(s.endMinute,e.endMinute)-Math.max(s.startMinute,e.startMinute)-e.breakMinutes)
    }
    const future=s.workDate>now.date || s.workDate===now.date && s.endMinute>now.minute
    const required=s.endMinute-s.startMinute-s.breakMinutes
    const status=pending?'Pending':leave>=required?'On leave':worked+leave>=required?'Covered':
      future?'Scheduled':prior.get(s.id)?.lastDecisionId===lastDecisionId?'Reviewed':worked+leave?'Short':'Missing'
    return {status,worked,lastDecisionId}
  }
}

function conflict(db,userId,date,start,end,skip=0) {
  return db.prepare(`SELECT 1 FROM shiftCalendar WHERE userId=? AND workDate=? AND NOT cancelled
    AND startMinute<? AND endMinute>? AND id<>? LIMIT 1`).get(userId,date,end,start,skip)
}

function validAllowance(year,activity,days,since) {
  const leap=year%4===0 && (year%100!==0 || year%400===0)
  return year>=Number(since.slice(0,4)) && year<=9999 && ['Vacation','Personal','Other'].includes(activity) &&
    days>=0 && days<=(leap?366:365)
}

function plan(db,employee,cmd,ownerId,created) {
  if (cmd.type==='setAllowance') {
    const year=integer(cmd.year,'year',1,9999),days=cmd.days
    const limit=cmd.carryLimit===undefined?0:cmd.carryLimit
    for (const n of [days,limit]) check(typeof n==='number' && Number.isInteger(n*4) && n>=0 && n<=366,'Use whole or quarter days, up to 366.')
    checkEnd(db,employee.userId,String(year).padStart(4,'0')+'-01-01')
    check(validAllowance(year,cmd.activity,days,employee.since),'Check the leave type, start year and number of days in that year.')
    const accrual=cmd.accrual===undefined?'annual':cmd.accrual
    check(['monthly','annual','monthlyQuarter'].includes(accrual),'Choose monthly or annual leave.')
    const quarters=accrual==='monthlyQuarter' || (accrual==='monthly' && !Number.isInteger(days))
    return db.prepare(`INSERT INTO leaveAllowances(profileId,year,activity,days,reason,actorId,created,accrual,carryLimit,fraction,carryFraction,quarterAccrual)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(employee.id,year,cmd.activity,Math.floor(days),text(cmd.reason,'allowance reason'),ownerId,
        created,quarters?'monthly':accrual,Math.floor(limit),days*4%4,limit*4%4,Number(quarters)).lastInsertRowid
  }
  const first=day(cmd.firstDay),last=day(cmd.lastDay)
  const start=minute(cmd.start),end=cmd.end==='24:00'?1440:minute(cmd.end)
  const rest=integer(cmd.breakMinutes ?? 0,'break minutes',0,1439)
  check(first>=employee.since && validSpan(first,last,0,1440,0,true),'Choose 1 to 366 days on or after the employee start date.')
  check(validSpan(first,first,start,end,rest,false),'End after the start and allow at least one working minute after breaks.')
  check(Array.isArray(cmd.weekdays) && cmd.weekdays.every(n=>Number.isInteger(n) && n>=0 && n<=6),'Select valid weekdays.')
  const dates=[]
  for (let time=Date.parse(first);time<=Date.parse(last);time+=86400000) {
    const d=new Date(time)
    if (!cmd.weekdays.includes(d.getUTCDay())) continue
    const date=d.toISOString().slice(0,10)
    checkEnd(db,employee.userId,date)
    editable(db,employee.entityId,date)
    check(!conflict(db,employee.userId,date,start,end),'Another shift overlaps on '+date+'. No dates were added.')
    dates.push(date)
  }
  check(dates.length,'Select at least one weekday inside this date range.')
  const save=db.prepare(`INSERT INTO shifts(profileId,workDate,startMinute,endMinute,breakMinutes,activity,actorId,created)
    VALUES(?,?,?,?,?,?,?,?)`)
  const activity=text(cmd.activity,'shift name')
  let id
  for (const date of dates) id=save.run(employee.id,date,start,end,rest,activity,ownerId,created).lastInsertRowid
  return id
}

export function peopleCommand(db,actor,cmd) {
  const {type,entityId}=cmd,owner=actor.role==='owner'
  if (!owner && (actor.entityId!==entityId || cmd.userId!==undefined && cmd.userId!==actor.id)) deny()
  check(db.prepare('SELECT id FROM entities WHERE id=?').get(integer(entityId,'company')),'Choose a company.')
  const enabled=isEnabled(db,entityId,'people')
  const now=new Date(),created=now.toISOString(),{date,minute:current}=localTime(now)
  if (type==='separate') return separate(db,actor,cmd,created,enabled)
  if (type==='estimateWages') {
    if (!owner) deny()
    check(enabled,'Turn on People first.')
    const p=db.prepare('SELECT * FROM payrollPeriods WHERE id=? AND entityId=? AND reopened IS NULL')
      .get(integer(cmd.periodId,'period'),entityId)
    check(p,'Choose a locked period in this company.')
    const details=calculateWages(db,p,cmd)
    return db.prepare('INSERT INTO wageEstimates(periodId,actorId,created,details) VALUES(?,?,?,?)')
      .run(p.id,actor.id,created,JSON.stringify(details)).lastInsertRowid
  }
  if (type==='saveComp') {
    if (!owner) deny()
    check(enabled,'Turn on People first.')
    const userId=integer(cmd.userId,'employee')
    const profile=db.prepare('SELECT * FROM employees WHERE userId=? AND entityId=? ORDER BY id DESC LIMIT 1').get(userId,entityId)
    check(profile,'Choose an employee in this company.')
    const payBasis=cmd.payBasis ?? 'hourly'
    check(['hourly','salaried'].includes(payBasis),'Choose hourly or salaried pay basis.')
    const baseRate=integer(cmd.baseRate,payBasis==='hourly'?'hourly cents':'annual salary cents',1,payBasis==='hourly'?1000000:100000000)
    const rawRates=cmd.activityRates ?? {}
    check(rawRates && typeof rawRates==='object' && !Array.isArray(rawRates),'Enter activity rates as activity-to-cents pairs.')
    const normRates={}
    for (const k of Object.keys(rawRates).sort()) {
      const label=text(k,'activity rate name')
      normRates[label]=integer(rawRates[k],`hourly rate for ${label}`,1,1000000)
    }
    const filingStatus=cmd.filingStatus ?? 'single'
    check(['single','married','hoh'].includes(filingStatus),'Choose single, married, or hoh filing status.')
    const step2=Number(Boolean(cmd.step2))
    const step3=integer(cmd.step3 ?? 0,'Step 3 dependent credit cents',0,100000000)
    const step4a=integer(cmd.step4a ?? 0,'Step 4(a) other income cents',0,1000000000)
    const step4b=integer(cmd.step4b ?? 0,'Step 4(b) extra deductions cents',0,1000000000)
    const step4c=integer(cmd.step4c ?? 0,'Step 4(c) extra withholding cents',0,100000000)
    check(typeof cmd.state==='string' && Object.hasOwn(states,cmd.state),'Choose a US state.')
    const reason=text(cmd.reason,'compensation reason')
    return db.prepare(`INSERT INTO employeeComp(profileId,payBasis,baseRate,activityRates,filingStatus,step2,step3,step4a,step4b,step4c,state,reason,actorId,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(profile.id,payBasis,baseRate,JSON.stringify(normRates),filingStatus,step2,step3,step4a,step4b,step4c,cmd.state,reason,actor.id,created).lastInsertRowid
  }
  if (type==='recordRegister') {
    if (!owner) deny()
    check(enabled,'Turn on People first.')
    const est=db.prepare(`SELECT w.*,p.entityId,p.reopened FROM wageEstimates w JOIN payrollPeriods p ON p.id=w.periodId
      WHERE w.id=? AND p.entityId=?`).get(integer(cmd.estimateId,'wage estimate'),entityId)
    check(est && est.reopened===null,'Choose a wage estimate for a locked period in this company.')
    const d=JSON.parse(est.details)
    check(!db.prepare('SELECT 1 FROM payrollRegisters WHERE periodId=? AND userId=? AND voidedAt IS NULL').get(est.periodId,d.userId),
      'This employee already has an active register entry for this period. Void the earlier entry first.')
    const reason=text(cmd.reason,'register reason')
    return db.prepare(`INSERT INTO payrollRegisters(entityId,periodId,estimateId,userId,taxYear,payDate,gross,net,reason,actorId,created,voidedBy,voidedAt,voidReason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)`)
      .run(entityId,est.periodId,est.id,d.userId,Number(d.payDate.slice(0,4)),d.payDate,d.gross,d.net,reason,actor.id,created).lastInsertRowid
  }
  if (type==='voidRegister') {
    if (!owner) deny()
    const reg=db.prepare('SELECT * FROM payrollRegisters WHERE id=? AND entityId=? AND voidedAt IS NULL')
      .get(integer(cmd.registerId,'register entry'),entityId)
    check(reg,'Choose an active payroll register entry in this company.')
    const reason=text(cmd.reason,'void reason')
    db.prepare('UPDATE payrollRegisters SET voidedBy=?,voidedAt=?,voidReason=? WHERE id=?').run(actor.id,created,reason,reg.id)
    return reg.id
  }
  if (type==='lockPayroll' || type==='reopenPayroll') return payroll(db,actor,cmd,created,date,enabled)
  if (type==='reviewShift') {
    if (!owner) deny()
    const shift=db.prepare('SELECT * FROM shiftCalendar WHERE id=? AND entityId=?').get(integer(cmd.shiftId,'shift'),entityId)
    check(shift && !shift.cancelled,'Choose a current shift for this company.')
    editable(db,entityId,shift.workDate)
    const {status,lastDecisionId}=shiftCoverage(db,localTime(now))(shift)
    check(cmd.outcome==='cancelled' || (enabled && cmd.outcome==='reviewed' && ['Short','Missing'].includes(status)),
      'Review a missing or short shift with People enabled.')
    return db.prepare('INSERT INTO shiftReviews(shiftId,outcome,reason,lastDecisionId,actorId,created) VALUES(?,?,?,?,?,?)')
      .run(shift.id,cmd.outcome,text(cmd.reason,'shift review reason'),lastDecisionId,actor.id,created).lastInsertRowid
  }
  if (type==='timeDecision' || type==='clockOut') {
    const entry=db.prepare('SELECT * FROM timeStatus WHERE entityId=? AND id=?').get(entityId,integer(cmd.entryId,'time or leave entry'))
    if (!entry || (!owner && entry.userId!==actor.id)) deny()
    editable(db,entityId,entry.firstDay,entry.lastDay)
    if (type==='timeDecision') {
      const {outcome}=cmd
      if (owner ? !['approved','rejected','voided'].includes(outcome) : outcome!=='withdrawn') deny()
      check(enabled || ['withdrawn','voided'].includes(outcome),'People is off. Only withdrawals and corrections are available.')
      check(outcome==='voided'?entry.status==='approved':['pending','running'].includes(entry.status),'This entry has already changed.')
      check(outcome!=='approved' || entry.status==='pending','Wait for the employee to clock out first.')
      return db.prepare('INSERT INTO timeDecisions(entryId,actorId,outcome,reason,created) VALUES(?,?,?,?,?)')
        .run(entry.id,actor.id,outcome,text(cmd.reason,'decision reason'),created).lastInsertRowid
    }
    if (owner) deny()
    check(enabled && entry.status==='running','Choose a running shift with People enabled.')
    const end=date>entry.firstDay?1440:current
    const rest=integer(cmd.breakMinutes ?? 0,'break minutes',0,1439)
    check(date>=entry.firstDay && validSpan(entry.firstDay,entry.lastDay,entry.startMinute,end,rest,false),
      'Record at least one working minute after breaks. Withdraw an incorrect start.')
    db.prepare('UPDATE timeEntries SET endMinute=?,breakMinutes=?,finished=? WHERE id=?').run(end,rest,created,entry.id)
    return entry.id
  }
  check(enabled,'Turn on People in Company setup first.')
  if (['employee','scheduleShift','setAllowance'].includes(type)) {
    if (!owner) deny()
    const userId=integer(cmd.userId,'staff member')
    check(db.prepare('SELECT id FROM users WHERE id=? AND entityId=? AND NOT disabled').get(userId,entityId),
      'Choose an active staff account from this company.')
    const previous=db.prepare('SELECT * FROM employees WHERE userId=? ORDER BY id DESC LIMIT 1').get(userId)
    if (type!=='employee') {
      check(previous,'Set up the employee profile first.')
      return plan(db,previous,cmd,actor.id,created)
    }
    const since=day(cmd.since)
    check(!previous || previous.since===since,'The original start date stays with the employee.')
    return db.prepare('INSERT INTO employees(entityId,userId,name,title,since,actorId,created) VALUES(?,?,?,?,?,?,?)')
      .run(entityId,userId,text(cmd.name,'employee name'),text(cmd.title ?? '','job title',false),since,actor.id,created).lastInsertRowid
  }
  if (owner) deny()
  const employee=db.prepare('SELECT * FROM employees WHERE userId=? AND entityId=? ORDER BY id DESC LIMIT 1').get(actor.id,entityId)
  check(employee,'Ask the owner to set up your employee profile.')
  const leave=type==='leaveRequest',clock=type==='clockIn'
  const first=clock?date:day(cmd.firstDay)
  const last=leave?day(cmd.lastDay):first
  const quarters=leave && cmd.quarters!==undefined?integer(cmd.quarters,'quarters of a day',1,4):4
  const start=leave && quarters===4?0:clock?current:minute(cmd.start)
  const end=clock?null:leave?(quarters===4?1440:start+120*quarters):cmd.end==='24:00'?1440:minute(cmd.end)
  checkEnd(db,actor.id,last)
  const rest=leave || clock?0:integer(cmd.breakMinutes ?? 0,'break minutes',0,1439)
  check(first>=employee.since,'Choose a date on or after your start date.')
  check(validSpan(first,last,start,end,rest,leave),leave?'Use one date for partial leave ending by midnight, or 1 to 366 full days.':'End after the start and allow at least one working minute after breaks.')
  check(leave || clock || first<date || first===date && end<=current,'Enter only time already worked.')
  check(!db.prepare("SELECT 1 FROM timeStatus WHERE userId=? AND status='running'").get(actor.id),
    'Clock out or withdraw your open shift first.')
  editable(db,entityId,first,last)
  check(!overlap(db,actor.id,first,last,start,end),'These dates or hours overlap an existing shift or leave request.')
  return db.prepare(`INSERT INTO timeEntries(profileId,actorId,kind,firstDay,lastDay,startMinute,endMinute,breakMinutes,activity,project,created,finished)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(employee.id,actor.id,leave?'leave':clock?'clock':'time',first,last,start,end,rest,
      text(cmd.activity,leave?'leave type':'activity'),leave?'':text(cmd.project ?? '','project',false),created,'').lastInsertRowid
}

export function verifyPeople(db) {
  const invalid=()=>{throw new Error('Employee, time or leave history is inconsistent.')}
  if (db.prepare(`SELECT e.id FROM employees e JOIN users u ON u.id=e.userId JOIN users a ON a.id=e.actorId
    WHERE u.entityId IS NOT e.entityId OR a.role<>'owner' OR u.role='owner' OR trim(e.name)=''
    OR e.since<>(SELECT since FROM employees WHERE userId=e.userId ORDER BY id LIMIT 1) LIMIT 1`).get()) invalid()
  for (const e of db.prepare('SELECT since FROM employees').iterate()) day(e.since)
  const decisions=db.prepare(`SELECT d.*,u.role FROM timeDecisions d JOIN users u ON u.id=d.actorId WHERE entryId=? ORDER BY d.id`)
  for (const t of db.prepare('SELECT * FROM timeStatus').iterate()) {
    const running=t.endMinute===null
    if (t.actorId!==t.userId || !validSpan(t.firstDay,t.lastDay,t.startMinute,t.endMinute,t.breakMinutes,t.kind==='leave') || t.firstDay<t.since ||
      (t.kind==='clock'?running===Boolean(t.finished):running || t.finished) || !t.activity.trim()) invalid()
    let status=running?'running':'pending'
    for (const d of decisions.iterate(t.id)) {
      if (!d.reason.trim() || (d.outcome==='withdrawn'?d.actorId!==t.userId:d.role!=='owner') ||
        (d.outcome==='voided'?status!=='approved':!['pending','running'].includes(status)) ||
        (d.outcome==='approved' && running)) invalid()
      status=d.outcome
    }
    if (['pending','running','approved'].includes(status) && overlap(db,t.userId,t.firstDay,t.lastDay,t.startMinute,t.endMinute,t.id)) invalid()
  }
}

export function verifyCalendar(db) {
  const invalid=()=>{throw new Error('Employee, time or leave calendar is inconsistent.')}
  db.prepare('SELECT id FROM shiftCalendar LIMIT 1').get()
  for (const a of db.prepare(`SELECT a.*,u.role,e.since FROM leaveAllowances a JOIN users u ON u.id=a.actorId
    JOIN employees e ON e.id=a.profileId`).iterate())
    if (!validAllowance(a.year,a.activity,a.days+(a.fraction ?? 0)/4,a.since) || a.carryLimit+(a.carryFraction ?? 0)/4>366 || a.role!=='owner' || !a.reason.trim()) invalid()
  for (const s of db.prepare('SELECT s.*,u.role FROM shiftCalendar s JOIN users u ON s.actorId=u.id').iterate())
    if (s.role!=='owner' || s.workDate<s.since || !s.activity.trim() ||
      !validSpan(s.workDate,s.workDate,s.startMinute,s.endMinute,s.breakMinutes,false) ||
      !s.cancelled && conflict(db,s.userId,s.workDate,s.startMinute,s.endMinute,s.id)) invalid()
  if (db.prepare(`SELECT r.id FROM shiftReviews r JOIN users u ON u.id=r.actorId JOIN shiftCalendar s ON s.id=r.shiftId
    LEFT JOIN timeDecisions d ON d.id=r.lastDecisionId LEFT JOIN timeStatus t ON t.id=d.entryId
    WHERE u.role<>'owner' OR trim(r.reason)='' OR EXISTS(SELECT 1 FROM shiftReviews earlier
      WHERE earlier.shiftId=r.shiftId AND earlier.id<r.id AND earlier.outcome='cancelled')
    OR (r.lastDecisionId IS NOT NULL AND (t.userId<>s.userId OR d.outcome NOT IN ('approved','voided')
      OR t.firstDay>s.workDate OR t.lastDay<s.workDate OR t.startMinute>=s.endMinute OR t.endMinute<=s.startMinute)) LIMIT 1`).get()) invalid()
}
