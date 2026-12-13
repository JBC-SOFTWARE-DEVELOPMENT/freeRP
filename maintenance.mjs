import { check, integer, text } from './validation.mjs'
import { day, dueDate, kindOf } from './finance.mjs'

export const maintenanceTypes=['servicePlan','serviceDone','serviceStop']

export function initMaintenance(db) {
  db.exec(`CREATE TABLE servicePlans (
      id INTEGER PRIMARY KEY REFERENCES events, assetId INTEGER NOT NULL REFERENCES fixedAssets,
      firstDue TEXT NOT NULL, intervalDays INTEGER NOT NULL CHECK(intervalDays BETWEEN 0 AND 3650)
    ) STRICT;
    CREATE INDEX assetTasks ON servicePlans(assetId);
    CREATE TABLE serviceLogs (
      eventId INTEGER PRIMARY KEY REFERENCES events, due TEXT NOT NULL,
      downtime INTEGER NOT NULL CHECK(downtime BETWEEN 0 AND 525600)
    ) STRICT;
    CREATE VIEW serviceSchedule AS
      WITH current AS (SELECT p.*,a.entityId,a.status,
        (SELECT max(e.id) FROM history e WHERE e.sourceId=p.id AND e.type='serviceDone' AND NOT e.reversed) AS lastId,
        (SELECT max(e.id) FROM events e WHERE e.sourceId=p.id AND e.type='serviceStop') AS stopId
        FROM servicePlans p JOIN fixedAssets a ON a.id=p.assetId)
      SELECT c.*,CASE WHEN c.status='disposed' OR stopId IS NOT NULL THEN NULL
        WHEN lastId IS NULL THEN firstDue WHEN intervalDays>0 THEN date(l.postingDate,'+'||intervalDays||' days') END AS due
      FROM current c LEFT JOIN events l ON l.id=lastId;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=19`)
}

export function maintenanceState(db) {
  return {
    servicePlans:db.prepare('SELECT * FROM serviceSchedule ORDER BY id').all(),
    serviceLogs:db.prepare('SELECT * FROM serviceLogs ORDER BY eventId').all()
  }
}

export function maintenance(db,cmd,journal) {
  const {type,entityId}=cmd
  const plan=type==='servicePlan'?null:db.prepare('SELECT * FROM serviceSchedule WHERE id=? AND entityId=?')
    .get(integer(cmd.eventId,'maintenance plan'),entityId)
  check(type==='servicePlan' || plan?.due,'Choose an open maintenance plan in this company.')
  const asset=db.prepare("SELECT * FROM fixedAssets WHERE id=? AND entityId=? AND status<>'disposed'")
    .get(plan?.assetId ?? integer(cmd.assetId,'asset'),entityId)
  check(asset,'Choose an asset still in use in this company.')
  const date=day(cmd.postingDate ?? new Date().toISOString().slice(0,10))
  check(date>=asset.acquiredDate,'Choose a date on or after the asset was acquired.')
  const event={type,entityId,itemId:null,orderId:null,billId:null,sourceId:plan?.id ?? null,lot:'',qty:0,amount:0,
    department:asset.department,project:'',party:asset.code,person:text(cmd.person ?? '','service provider',false),
    reason:text(cmd.reason,'task or service note')}
  if (!plan) {
    const due=day(cmd.due)
    check(due>=date,'First due date must be on or after the plan date.')
    const interval=integer(cmd.intervalDays,'days between visits',0,3650)
    const id=journal(db,event,[],undefined,date)
    db.prepare('INSERT INTO servicePlans VALUES(?,?,?,?)').run(id,asset.id,due,interval)
    return id
  }
  if (type==='serviceStop') return journal(db,event,[],undefined,date)
  const downtime=integer(cmd.downtime ?? 0,'downtime in minutes',0,525600)
  event.amount=integer(cmd.amount ?? 0,'paid amount in cents',0,100000000000)
  const lines=[]
  if (event.amount) {
    const expense=text(cmd.expense,'expense account')
    const bank=text(cmd.bank,'cash or bank account')
    check(kindOf(db,entityId,expense)==='expense' && kindOf(db,entityId,bank)==='bank',
      'Choose a maintenance expense account and a cash or bank account.')
    lines.push([expense,event.amount,0],[bank,0,event.amount])
  }
  const id=journal(db,event,lines,undefined,date)
  db.prepare('INSERT INTO serviceLogs VALUES(?,?,?)').run(id,plan.due,downtime)
  return id
}

export function verifyMaintenance(db) {
  const invalid=()=>{throw new Error('Maintenance schedule, service log or payment does not match its original entry.')}
  const missing=db.prepare(`SELECT e.id FROM events e WHERE
    (e.type='servicePlan' AND NOT EXISTS(SELECT 1 FROM servicePlans p WHERE p.id=e.id)) OR
    (e.type='serviceDone' AND NOT EXISTS(SELECT 1 FROM serviceLogs l WHERE l.eventId=e.id)) OR
    (e.type IN ('serviceDone','serviceStop') AND NOT EXISTS(SELECT 1 FROM servicePlans p WHERE p.id=e.sourceId)) LIMIT 1`).get()
  if (missing || db.prepare("SELECT 1 FROM serviceLogs l JOIN events e ON e.id=l.eventId WHERE e.type<>'serviceDone' LIMIT 1").get()) invalid()
  const events=db.prepare(`SELECT e.*,l.due FROM events e LEFT JOIN serviceLogs l ON l.eventId=e.id
    WHERE e.sourceId=? OR (e.type='reverse' AND e.sourceId IN (SELECT id FROM events WHERE sourceId=?)) ORDER BY e.id`)
  const lines=db.prepare('SELECT * FROM lines WHERE eventId=? ORDER BY debit DESC')
  for (const p of db.prepare(`SELECT p.*,a.acquiredDate,a.disposalDate,a.code,e.type,e.party,e.entityId AS company,e.postingDate
      FROM serviceSchedule p JOIN fixedAssets a ON a.id=p.assetId JOIN events e ON e.id=p.id`).iterate()) {
    if (p.type!=='servicePlan' || p.company!==p.entityId || p.code!==p.party || p.postingDate<p.acquiredDate ||
      (p.disposalDate && p.postingDate>p.disposalDate) || day(p.firstDue)<p.postingDate || lines.get(p.id)) invalid()
    const visits=[]
    const due=()=>!visits.length?p.firstDue:p.intervalDays?dueDate(visits.at(-1).postingDate,p.intervalDays):null
    let stopped=false,previous=p.postingDate
    for (const e of events.iterate(p.id,p.id)) {
      if (e.entityId!==p.entityId || e.postingDate<previous || e.party!==p.code) invalid()
      const posted=lines.all(e.id)
      if (e.type==='reverse') {
        const visit=visits.pop()
        if (!visit || e.sourceId!==visit.id || e.amount!==visit.amount) invalid()
        const original=lines.all(visit.id)
        if (posted.length!==original.length || posted.some(l=>!original.some(o=>
          o.account===l.account && o.debit===l.credit && o.credit===l.debit))) invalid()
        continue
      }
      previous=e.postingDate
      if (stopped || !due() || p.disposalDate && previous>p.disposalDate) invalid()
      if (e.type==='serviceStop') {
        if (posted.length || e.amount) invalid()
        stopped=true
        continue
      }
      if (e.type!=='serviceDone' || e.due!==due() || e.amount<0) invalid()
      if (e.amount ? posted.length!==2 || posted[0].debit!==e.amount || posted[1].credit!==e.amount ||
        posted[0].credit || posted[1].debit || kindOf(db,p.entityId,posted[0].account)!=='expense' ||
        kindOf(db,p.entityId,posted[1].account)!=='bank' : posted.length) invalid()
      visits.push(e)
    }
  }
}
