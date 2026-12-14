import { deny } from './identity.mjs'
import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'
import { isEnabled } from './modules.mjs'

export const peopleTypes=['employee','timeEntry','clockIn','clockOut','leaveRequest','timeDecision','scheduleShift','reviewShift','setAllowance']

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
    coalesce(sum((SELECT count(*) FROM leaveAllowances WHERE profileId=e.id)),0) AS allocated
    FROM employees e WHERE ? OR (entityId=? AND userId=?)`).get(...scope(actor))
  return [profile.n,counts.n,counts.ended,counts.reviewed,calendar.planned,calendar.checked,calendar.allocated,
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
  const allowances=db.prepare(`SELECT a.*,e.userId,e.entityId FROM leaveAllowances a JOIN employees e ON e.id=a.profileId
    WHERE ? OR (e.entityId=? AND e.userId=?) ORDER BY a.id`).all(...scope(actor))
  const coverage=shiftCoverage(db,now)
  for (const s of shifts) Object.assign(s,coverage(s))
  return {people:{profiles,entries,decisions,shifts,reviews,allowances,today:now.date,
    enabled:actor.role==='owner'?undefined:isEnabled(db,actor.entityId,'people')}}
}

function minute(value) {
  check(typeof value==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value),'Enter a valid time in hours and minutes.')
  return +value.slice(0,2)*60 + +value.slice(3)
}

function validSpan(first,last,start,end,rest,leave) {
  day(first)
  day(last)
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
    let worked=0,leave=false,pending=false,lastDecisionId=null
    for (const e of entries.iterate(s.userId,s.workDate,s.workDate,s.endMinute,s.startMinute)) {
      if (e.status==='pending' || e.status==='running') pending=true
      if (e.status!=='approved' && e.status!=='voided') continue
      if (e.decision>lastDecisionId) lastDecisionId=e.decision
      if (e.status==='voided') continue
      if (e.kind==='leave') leave=true
      // A break has no exact time. Count only minutes certain to fall in this shift.
      else worked+=Math.max(0,Math.min(s.endMinute,e.endMinute)-Math.max(s.startMinute,e.startMinute)-e.breakMinutes)
    }
    const future=s.workDate>now.date || s.workDate===now.date && s.endMinute>now.minute
    const status=leave?'On leave':pending?'Pending':worked>=s.endMinute-s.startMinute-s.breakMinutes?'Covered':
      future?'Scheduled':prior.get(s.id)?.lastDecisionId===lastDecisionId?'Reviewed':worked?'Short':'Missing'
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
    const year=integer(cmd.year,'year',1,9999),days=integer(cmd.days,'leave days',0,366)
    check(validAllowance(year,cmd.activity,days,employee.since),'Check the leave type, start year and number of days in that year.')
    return db.prepare(`INSERT INTO leaveAllowances(profileId,year,activity,days,reason,actorId,created)
      VALUES(?,?,?,?,?,?,?)`).run(employee.id,year,cmd.activity,days,text(cmd.reason,'allowance reason'),ownerId,created).lastInsertRowid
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
  if (type==='reviewShift') {
    if (!owner) deny()
    const shift=db.prepare('SELECT * FROM shiftCalendar WHERE id=? AND entityId=?').get(integer(cmd.shiftId,'shift'),entityId)
    check(shift && !shift.cancelled,'Choose a current shift for this company.')
    const {status,lastDecisionId}=shiftCoverage(db,localTime(now))(shift)
    check(cmd.outcome==='cancelled' || (enabled && cmd.outcome==='reviewed' && ['Short','Missing'].includes(status)),
      'Review a missing or short shift with People enabled.')
    return db.prepare('INSERT INTO shiftReviews(shiftId,outcome,reason,lastDecisionId,actorId,created) VALUES(?,?,?,?,?,?)')
      .run(shift.id,cmd.outcome,text(cmd.reason,'shift review reason'),lastDecisionId,actor.id,created).lastInsertRowid
  }
  if (type==='timeDecision' || type==='clockOut') {
    const entry=db.prepare('SELECT * FROM timeStatus WHERE entityId=? AND id=?').get(entityId,integer(cmd.entryId,'time or leave entry'))
    if (!entry || (!owner && entry.userId!==actor.id)) deny()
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
  const start=leave?0:clock?current:minute(cmd.start)
  const end=clock?null:leave || cmd.end==='24:00'?1440:minute(cmd.end)
  const rest=leave || clock?0:integer(cmd.breakMinutes ?? 0,'break minutes',0,1439)
  check(first>=employee.since,'Choose a date on or after your start date.')
  check(validSpan(first,last,start,end,rest,leave),leave?'Choose 1 to 366 calendar days.':'End after the start and allow at least one working minute after breaks.')
  check(leave || clock || first<date || first===date && end<=current,'Enter only time already worked.')
  check(!db.prepare("SELECT 1 FROM timeStatus WHERE userId=? AND status='running'").get(actor.id),
    'Clock out or withdraw your open shift first.')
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
    if (!validAllowance(a.year,a.activity,a.days,a.since) || a.role!=='owner' || !a.reason.trim()) invalid()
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
