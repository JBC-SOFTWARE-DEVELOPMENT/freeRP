import {check,integer,text} from './validation.mjs'
import {day} from './finance.mjs'
import {addDaysIso,slaDaysForSeverity} from './web/crm.js'

export function initCrm(db) {
  db.exec(`CREATE TABLE crmHistory(
    id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,type TEXT NOT NULL,
    payload TEXT NOT NULL,quoteEventId INTEGER UNIQUE REFERENCES events,operator TEXT NOT NULL,created TEXT NOT NULL
  ) STRICT;
  CREATE INDEX crmCompany ON crmHistory(entityId,id);
  UPDATE revision SET token=hex(randomblob(16));
  PRAGMA user_version=22`)
}

function choice(value,options) {
  check(options.includes(value),'Choose an available CRM option.')
  return value
}
const stages=['prospecting','qualified','proposal','negotiation']
const severity=value=>choice(value,['critical','high','medium','low'])
const optional=v=>text(v ?? '','notes',false)

// Reapply the same rules during recovery. Never issue a second quote on replay.
function apply(db,records,event,c,post) {
  const {id,type,entityId,created}=event
  const find=(key,kind)=>{
    const r=records.get(integer(key,kind))
    check(r && r.entityId===entityId && r.kindCode===kind,'Choose a matching record in this company.')
    return r
  }
  const create=(kindCode,fields)=>{
    const record={entityId,id,kindCode,code:kindCode+'-'+String(id).padStart(4,'0'),customer:text(c.customer,'customer'),
      ownerRep:text(c.ownerRep,'representative'),...fields}
    records.set(id,record)
    return record
  }
  if (type==='crmOppCreate') {
    const lines=c.lines ?? []
    check(Array.isArray(lines),'Enter catalog lines.')
    let total=0
    for (const line of lines) {
      check(line && db.prepare('SELECT 1 FROM items WHERE id=? AND entityId=?').get(integer(line.itemId,'item'),entityId),
        'Choose a catalog item in this company.')
      total+=integer(line.qty,'quantity',1,1000000)*integer(line.unitPrice,'unit price',1,1000000000)
    }
    return create('OPP',{title:text(c.title,'title'),stage:choice(c.stage,stages),probability:integer(c.probability,'probability',0,100),
      source:choice(c.source,['inbound','outbound','referral','partner','trade_show','existing']),expectedClose:day(c.expectedClose),
      lines,estimatedValue:integer(lines.length?total:c.estimatedValue,'estimated cents',1,90000000000000),
      notes:optional(c.notes),project:optional(c.project),department:optional(c.department)})
  }
  if (type==='crmOppStage') {
    const r=find(c.opportunityId,'OPP')
    const stage=choice(c.stage,[...stages,'won','lost'])
    return Object.assign(r,{stage,expectedClose:c.expectedClose?day(c.expectedClose):r.expectedClose,
      probability:stage==='won'?100:stage==='lost'?0:integer(c.probability,'probability',0,100),
      notes:optional(c.notes),lossReason:stage==='lost'?text(c.lossReason,'loss reason'):''})
  }
  if (type==='crmOppConvert') {
    const r=find(c.opportunityId,'OPP')
    check(!r.quoteEventId && r.stage!=='lost' && r.lines.length,'Choose an unconverted opportunity with items that has not been lost.')
    const quote={type:'estimate',entityId,party:r.customer,terms:integer(c.terms,'terms',0,3650),postingDate:day(c.postingDate),
      department:r.department,project:r.project,person:optional(c.person),
      lines:r.lines.map(l=>({itemId:l.itemId,qty:l.qty,price:l.unitPrice}))}
    if (post) event.quoteEventId=post(quote)
    else {
      const rows=db.prepare('SELECT * FROM salesLines WHERE documentId=? ORDER BY id').all(event.quoteEventId)
      check(rows.length===quote.lines.length && rows.every((q,i)=>q.type==='estimate' && q.entityId===entityId &&
        q.party===r.customer && q.itemId===quote.lines[i].itemId && q.qty===quote.lines[i].qty &&
        q.price===quote.lines[i].price && q.terms===quote.terms && q.operator===event.operator &&
        q.postingDate===quote.postingDate && q.project===quote.project && q.department===quote.department),'CRM quote mismatch.')
    }
    r.quoteEventId=event.quoteEventId
    return r
  }
  if (type==='crmActivityCreate') {
    const customer=text(c.customer,'customer')
    for (const [key,kind] of [[c.opportunityId,'OPP'],[c.caseId,'CASE']])
      if (key!==undefined) check(find(key,kind).customer===customer,'Use the same customer for each link.')
    return create('ACT',{kind:choice(c.kind,['call','email','meeting','demo','follow_up','task']),subject:text(c.subject,'subject'),
      dueDate:day(c.dueDate),notes:optional(c.notes),opportunityId:c.opportunityId,caseId:c.caseId,status:'open'})
  }
  if (type==='crmActivityComplete') {
    const r=find(c.activityId,'ACT')
    check(r.status==='open','Activity already completed.')
    return Object.assign(r,{outcome:text(c.outcome,'outcome'),status:'completed',completedAt:created})
  }
  if (type==='crmCaseCreate') {
    const level=severity(c.severity)
    return create('CASE',{subject:text(c.subject,'subject'),description:text(c.description,'description'),severity:level,
      category:choice(c.category,['technical','billing','delivery','product_defect','warranty','general']),
      slaDueDate:day(c.slaDueDate ?? addDaysIso(created,slaDaysForSeverity(level))),status:'new'})
  }
  check(type==='crmCaseUpdate','Unknown CRM action.')
  const r=find(c.caseId,'CASE')
  const status=choice(c.status,['new','in_progress','waiting_customer','escalated','resolved','closed'])
  const done=['resolved','closed'].includes(status)
  return Object.assign(r,{status,severity:severity(c.severity),ownerRep:text(c.ownerRep,'agent'),rootCause:optional(c.rootCause),
    resolution:text(c.resolution ?? '','resolution',done),resolvedAt:done?r.resolvedAt || created:''})
}

function read(db,company) {
  const records=new Map(),history=[]
  const events=company?db.prepare('SELECT * FROM crmHistory WHERE entityId=? ORDER BY id').iterate(company)
    :db.prepare('SELECT * FROM crmHistory ORDER BY id').iterate()
  for (const e of events) {
    const payload=JSON.parse(e.payload)
    const r=apply(db,records,e,payload)
    history.push({...e,payload,code:r.code})
  }
  return {records,history}
}

export function saveCrm(db,operator,cmd,post) {
  const {entityId,type,...payload}=cmd
  check(db.prepare('SELECT id FROM entities WHERE id=?').get(entityId),'Choose a company.')
  const {records}=read(db,entityId)
  const id=db.prepare('SELECT coalesce(max(id),0)+1 AS id FROM crmHistory').get().id
  const event={id,entityId,type,operator,created:new Date().toISOString()}
  const record=apply(db,records,event,payload,post)
  db.prepare('INSERT INTO crmHistory VALUES(?,?,?,?,?,?,?)').run(id,entityId,type,JSON.stringify(payload),event.quoteEventId ?? null,operator,event.created)
  return record.id
}

export function crmState(db) {
  const {records,history}=read(db)
  const all=[...records.values()]
  const crmOpportunities=all.filter(r=>r.kindCode==='OPP')
  return {crmHistory:history,crmOpportunities,crmCases:all.filter(r=>r.kindCode==='CASE'),crmActivities:all.filter(r=>r.kindCode==='ACT'),
    crmOppLines:crmOpportunities.flatMap(r=>r.lines.map(l=>({...l,opportunityId:r.id})))}
}

export function verifyCrm(db) {
  check(!db.prepare(`SELECT 1 FROM crmHistory WHERE (type='crmOppConvert')<>(quoteEventId IS NOT NULL)
    OR NOT EXISTS(SELECT 1 FROM users WHERE role='owner' AND login=crmHistory.operator)`).get(),'Invalid CRM history.')
  read(db)
}
