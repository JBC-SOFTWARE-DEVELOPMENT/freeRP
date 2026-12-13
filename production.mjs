import { check, integer, text } from './validation.mjs'
import { closedThrough, day } from './finance.mjs'
import { warehouseState, take, removed, incoming, location, restoreStock } from './warehouse.mjs'
import { pickList, workSummary, laborCost } from './web/production.js'

export const productionTypes=['bom','workOrder','startWork','workCost','finishWork','station','rescheduleWork']
const roles={wip:'Work in progress',labor:'Applied labor',overhead:'Applied overhead',variance:'Production variance'}

export function initProduction(db) {
  db.exec(`ALTER TABLE accounts ADD COLUMN productionRole TEXT NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX productionRole ON accounts(entityId,productionRole) WHERE productionRole<>'';
    CREATE TABLE bomParts(bomId INTEGER NOT NULL REFERENCES events,itemId INTEGER NOT NULL REFERENCES items,
      qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 1000000), PRIMARY KEY(bomId,itemId)) STRICT;
    CREATE TABLE workDates(workId INTEGER PRIMARY KEY REFERENCES events,due TEXT NOT NULL) STRICT;
    CREATE TABLE workCosts(eventId INTEGER PRIMARY KEY REFERENCES events,minutes INTEGER NOT NULL,
      rate INTEGER NOT NULL,overhead INTEGER NOT NULL) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=12`)
}

export function initScheduling(db) {
  db.exec(`CREATE TABLE workStations(
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      name TEXT NOT NULL COLLATE NOCASE,
      dailyMinutes INTEGER NOT NULL CHECK(dailyMinutes BETWEEN 1 AND 1440),
      created TEXT NOT NULL, UNIQUE(entityId,name)
    ) STRICT;
    CREATE TABLE workPlans(
      id INTEGER PRIMARY KEY, workId INTEGER NOT NULL REFERENCES events,
      stationId INTEGER REFERENCES workStations,
      plannedStart TEXT NOT NULL, due TEXT NOT NULL,
      plannedMinutes INTEGER NOT NULL CHECK(plannedMinutes BETWEEN 0 AND 1000000),
      reason TEXT NOT NULL, created TEXT NOT NULL, operator TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE INDEX workPlanHistory ON workPlans(workId);
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=13`)
}

export function productionState(db) {
  return {
    bomParts:db.prepare('SELECT * FROM bomParts ORDER BY rowid').all(),
    workDates:db.prepare('SELECT * FROM workDates ORDER BY workId').all(),
    workCosts:db.prepare('SELECT * FROM workCosts ORDER BY eventId').all(),
    workStations:db.prepare('SELECT * FROM workStations ORDER BY id').all(),
    workPlans:db.prepare('SELECT * FROM workPlans ORDER BY id').all()
  }
}

function chart(db,entityId,create=false) {
  const rows=db.prepare('SELECT name,productionRole FROM accounts WHERE entityId=?').all(entityId)
  const names=new Set(rows.map(r=>r.name.toLowerCase()))
  const accounts=Object.fromEntries(rows.filter(r=>r.productionRole).map(r=>[r.productionRole,r.name]))
  for (const [role,label] of Object.entries(roles)) {
    if (accounts[role]) continue
    check(create,'Missing production accounts. Check your backup.')
    let name=label
    for (let n=2;names.has(name.toLowerCase());n++) name=label+' '+n
    db.prepare('INSERT INTO accounts(entityId,name,kind,created,productionRole) VALUES(?,?,?,?,?)')
      .run(entityId,name,role==='wip'?'asset':'expense',new Date().toISOString(),role)
    accounts[role]=name
  }
  return accounts
}

const units=value=>integer(value,'whole units',1,1000000)
function bomChildren(db,entityId) {
  const latest=db.prepare(`SELECT e.itemId,e.id FROM events e WHERE e.entityId=? AND e.type='bom'
    AND e.id=(SELECT max(x.id) FROM events x WHERE x.entityId=e.entityId AND x.type='bom' AND x.itemId=e.itemId)`).all(entityId)
  const map=new Map()
  const parts=db.prepare('SELECT itemId FROM bomParts WHERE bomId=?')
  for (const row of latest) map.set(row.itemId,parts.all(row.id).map(p=>p.itemId))
  return map
}
function hasCycle(children,start,target) {
  const stack=[start],seen=new Set()
  while (stack.length) {
    const id=stack.pop()
    if (id===target) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const next of children.get(id) ?? []) stack.push(next)
  }
  return false
}
export function production(db,cmd,journal) {
  const {entityId,type}=cmd
  if (type==='station') {
    const name=text(cmd.name,'station name')
    const dailyMinutes=integer(cmd.dailyMinutes,'daily capacity in minutes',1,1440)
    return db.prepare('INSERT INTO workStations(entityId,name,dailyMinutes,created) VALUES(?,?,?,?)')
      .run(entityId,name,dailyMinutes,new Date().toISOString()).lastInsertRowid
  }
  const reason=text(cmd.reason,'reason or reference')
  const product=id=>{
    const item=db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(integer(id,'item'),entityId)
    check(item,'Choose an item from this company.')
    return item
  }
  const base={entityId,type,reason,qty:0,amount:0,party:'',person:'',department:'',project:'',lot:'',orderId:null,billId:null}
  const write=(fields,lines=[])=>journal(db,{...base,...fields},lines)
  if (type==='bom') {
    const output=product(cmd.itemId)
    check(Array.isArray(cmd.lines) && cmd.lines.length && cmd.lines.length<=100,'Use 1 to 100 components.')
    const used=new Set([output.id])
    const tree=bomChildren(db,entityId)
    const partIds=[]
    for (const l of cmd.lines) {
      const part=product(l?.itemId)
      check(!used.has(part.id),'Choose each component once and leave out the finished product.')
      check(!hasCycle(tree,part.id,output.id),'A component cannot reference the finished product through another bill of materials.')
      used.add(part.id)
      partIds.push([part.id,units(l.qty)])
    }
    chart(db,entityId,true)
    const bomId=write({itemId:output.id,qty:1})
    const add=db.prepare('INSERT INTO bomParts VALUES(?,?,?)')
    for (const [partId,qty] of partIds) add.run(bomId,partId,qty)
    return bomId
  }
  const source=db.prepare('SELECT * FROM events WHERE id=? AND entityId=?').get(integer(cmd.eventId,'entry'),entityId)
  check(source?.type===(type==='workOrder'?'bom':'workOrder'),'Choose a valid bill of materials or work order for this company.')
  const output=product(source.itemId)
  Object.assign(base,{sourceId:source.id,itemId:output.id,project:source.project,department:source.department})
  const parts=db.prepare('SELECT * FROM bomParts WHERE bomId=? ORDER BY rowid').all(type==='workOrder'?source.id:source.sourceId)
  check(parts.length,'This bill has no components.')
  if (type==='workOrder') {
    const qty=units(cmd.qty)
    check(!output.serialized || qty===1,'Make one serialized product per work order.')
    for (const part of parts) units(part.qty*qty)
    let stationId=null
    if (cmd.stationId!=null && cmd.stationId!=='') {
      stationId=integer(cmd.stationId,'work station')
      check(db.prepare('SELECT 1 FROM workStations WHERE id=? AND entityId=?').get(stationId,entityId),
        'Choose a work station from this company.')
    }
    const plannedMinutes=integer(cmd.plannedMinutes ?? 0,'planned minutes',0,1000000)
    const hasSchedule=(cmd.stationId!=null && cmd.stationId!=='') || cmd.plannedStart!==undefined || cmd.plannedMinutes!==undefined
    const due=day(cmd.due)
    const plannedStart=cmd.plannedStart!==undefined?day(cmd.plannedStart):undefined
    const id=write({qty,project:text(cmd.project ?? '','project',false),department:text(cmd.department ?? '','department',false)})
    const posted=db.prepare('SELECT postingDate FROM events WHERE id=?').get(id).postingDate
    check(due>=posted,'Choose a due date on or after the work order date.')
    const start=plannedStart ?? posted
    check(start>=posted && start<=due,'Choose a planned start date between the work order date and due date.')
    db.prepare('INSERT INTO workDates VALUES(?,?)').run(id,due)
    if (hasSchedule) {
      db.prepare('INSERT INTO workPlans(workId,stationId,plannedStart,due,plannedMinutes,reason,created) VALUES(?,?,?,?,?,?,?)')
        .run(id,stationId,start,due,plannedMinutes,reason,new Date().toISOString())
    }
    return id
  }
  const children=db.prepare('SELECT * FROM history WHERE sourceId=? ORDER BY id').all(source.id)
  const {status,wip}=workSummary(children)
  if (type==='rescheduleWork') {
    check(status==='Planned' || status==='In progress','Only planned or in-progress work orders can be rescheduled.')
    const baseDue=db.prepare('SELECT due FROM workDates WHERE workId=?').get(source.id).due
    const latest=db.prepare('SELECT * FROM workPlans WHERE workId=? ORDER BY id DESC LIMIT 1').get(source.id)
    const current=latest ?? {stationId:null,plannedStart:source.postingDate,due:baseDue,plannedMinutes:0}
    const plannedStart=day(cmd.plannedStart)
    const due=day(cmd.due)
    check(plannedStart>=source.postingDate && plannedStart<=due,'Choose a planned start date between the work order date and due date.')
    const closed=closedThrough(db,entityId)
    check(current.due>closed && plannedStart>closed && due>closed,'This period is closed. Reopen it before rescheduling this work order.')
    let stationId=null
    if (cmd.stationId!=null && cmd.stationId!=='') {
      stationId=integer(cmd.stationId,'work station')
      check(db.prepare('SELECT 1 FROM workStations WHERE id=? AND entityId=?').get(stationId,entityId),
        'Choose a work station from this company.')
    }
    const plannedMinutes=integer(cmd.plannedMinutes ?? 0,'planned minutes',0,1000000)
    check(stationId!==current.stationId || plannedStart!==current.plannedStart || due!==current.due || plannedMinutes!==current.plannedMinutes,
      'Change the station, dates or planned minutes before saving.')
    return db.prepare('INSERT INTO workPlans(workId,stationId,plannedStart,due,plannedMinutes,reason,created) VALUES(?,?,?,?,?,?,?)')
      .run(source.id,stationId,plannedStart,due,plannedMinutes,reason,new Date().toISOString()).lastInsertRowid
  }
  const accounts=chart(db,entityId)
  if (type==='cancelWork') {
    check(status!=='Cancelled','This order is already cancelled.')
    const id=write({})
    for (const e of children.reverse()) {
      let moves=[]
      if (e.type==='finishWork') {
        const original=db.prepare('SELECT * FROM moves WHERE eventId=?').get(e.id)
        check(original && !db.prepare(`SELECT 1 FROM moves WHERE eventId>? AND itemId=? AND binId=? AND lot=?
          AND serial=? AND layer=? AND qty<0 LIMIT 1`).get(e.id,e.itemId,original.binId,e.lot,original.serial,original.layer),
          'Finished stock has moved. Check the linked stock history before correcting this order.')
        moves=[{...original,qty:-original.qty,value:-original.value}]
      } else if (e.type==='buildIssue') moves=restoreStock(db,e,e.qty)
      const lines=db.prepare('SELECT * FROM lines WHERE eventId=?').all(e.id).map(l=>[l.account,l.credit,l.debit])
      write({type:'reverse',sourceId:e.id,itemId:e.itemId,lot:e.lot,qty:e.qty,amount:e.amount,person:e.person,moves},lines)
    }
    return id
  }
  if (type==='startWork') {
    check(status==='Planned','Start a planned work order once.')
    const {picks,missing}=pickList(parts,source.qty,warehouseState(db).stock)
    check(!missing.length,'Not enough unreserved stock. Review the missing materials before starting.')
    let first
    for (const pick of picks) {
      const {itemId,binId,lot,serial,qty}=pick
      const moves=take(db,{itemId,binId,lot,serial},qty)
      const amount=removed(moves)
      const id=write({type:'buildIssue',itemId,lot,qty,moves,amount},[[accounts.wip,amount,0],['Inventory',0,amount]])
      first ??= id
    }
    return first
  }
  check(status==='In progress','Start the work order before adding costs or finishing it.')
  if (type==='workCost') {
    const minutes=integer(cmd.minutes ?? 0,'labor minutes',0,1000000)
    const rate=integer(cmd.rate ?? 0,'hourly cost in cents',0,1000000000)
    const overhead=integer(cmd.overhead ?? 0,'overhead in cents',0,1000000000000)
    const labor=laborCost(minutes,rate)
    check((!minutes && !rate || minutes && labor) && labor+overhead>0,'Enter labor time with a rate, or enter overhead.')
    const amount=labor+overhead
    const lines=[[accounts.wip,amount,0]]
    if (labor) lines.push([accounts.labor,0,labor])
    if (overhead) lines.push([accounts.overhead,0,overhead])
    const id=write({amount,person:text(cmd.person ?? '','person',false)},lines)
    db.prepare('INSERT INTO workCosts VALUES(?,?,?,?)').run(id,minutes,rate,overhead)
    return id
  }
  const qty=source.qty
  const lot=text(cmd.lot ?? '','lot',false)
  const at=location(db,output,cmd,lot,qty)
  const amount=output.costing==='standard'?qty*output.cost:wip
  const lines=[['Inventory',amount,0],[accounts.wip,0,wip]]
  if (amount!==wip) lines.push([accounts.variance,Math.max(wip-amount,0),Math.max(amount-wip,0)])
  return write({qty,lot,amount,moves:[incoming(db,output,at,qty,amount)]},lines)
}

export function verifyProduction(db,version=13) {
  const fail=msg=>{ throw new Error(msg) }
  const badRole=db.prepare(`SELECT id FROM accounts WHERE productionRole<>'' AND
    NOT ((productionRole='wip' AND kind='asset') OR (productionRole IN ('labor','overhead','variance') AND kind='expense')) LIMIT 1`).get()
  if (badRole) fail('Production account roles are inconsistent.')
  const badBom=db.prepare(`SELECT e.id FROM events e WHERE e.type='bom' AND
    (e.itemId IS NULL OR e.qty<>1 OR NOT EXISTS(SELECT 1 FROM bomParts p WHERE p.bomId=e.id)) LIMIT 1`).get()
  const badPart=db.prepare(`SELECT p.bomId FROM bomParts p LEFT JOIN events e ON e.id=p.bomId LEFT JOIN items i ON i.id=p.itemId
    WHERE e.type IS NOT 'bom' OR i.entityId IS NOT e.entityId OR p.itemId=e.itemId OR p.qty<1 LIMIT 1`).get()
  if (badBom || badPart) fail('Bill of materials records are incomplete or invalid.')
  for (const e of db.prepare("SELECT DISTINCT entityId FROM events WHERE type='bom'").all()) {
    const tree=bomChildren(db,e.entityId)
    for (const [itemId,children] of tree) {
      if (children.some(child=>hasCycle(tree,child,itemId))) fail('Bill of materials contains a circular component reference.')
    }
  }
  const workOrders=db.prepare("SELECT e.*,d.due FROM events e LEFT JOIN workDates d ON d.workId=e.id WHERE e.type='workOrder'").all()
  const orphanDate=db.prepare("SELECT d.workId FROM workDates d LEFT JOIN events e ON e.id=d.workId WHERE e.type IS NOT 'workOrder' LIMIT 1").get()
  if (orphanDate) fail('Work order due dates do not match work orders.')
  const woMap=new Map()
  for (const w of workOrders) {
    if (!w.due) fail('Work order is missing a due date.')
    try { day(w.due) } catch { fail('Work order due date is invalid.') }
    if (w.due<w.postingDate) fail('Work order due date precedes its posting date.')
    const bom=db.prepare("SELECT id,entityId,itemId FROM events WHERE id=? AND type='bom'").get(w.sourceId)
    const item=db.prepare('SELECT serialized FROM items WHERE id=?').get(w.itemId)
    if (!bom || bom.entityId!==w.entityId || bom.itemId!==w.itemId || w.qty<1 || (item?.serialized && w.qty!==1)) {
      fail('Work order does not match a valid bill of materials.')
    }
    woMap.set(w.id,w)
  }
  const costs=db.prepare("SELECT e.id,e.amount,c.eventId,c.minutes,c.rate,c.overhead FROM events e LEFT JOIN workCosts c ON c.eventId=e.id WHERE e.type='workCost'").all()
  const orphanCost=db.prepare("SELECT c.eventId FROM workCosts c LEFT JOIN events e ON e.id=c.eventId WHERE e.type IS NOT 'workCost' LIMIT 1").get()
  if (orphanCost) fail('Production cost details do not match journal events.')
  for (const c of costs) {
    if (c.eventId==null || c.minutes<0 || c.rate<0 || c.overhead<0) fail('Production cost record is incomplete.')
    const labor=laborCost(c.minutes,c.rate)
    if ((c.minutes>0 && labor<=0) || (c.minutes===0 && c.rate>0) || labor+c.overhead!==c.amount || c.amount<=0) {
      fail('Production cost amounts do not match recorded labor and overhead.')
    }
  }
  const children=db.prepare(`SELECT h.* FROM history h WHERE h.type IN ('buildIssue','workCost','finishWork','cancelWork') ORDER BY h.id`).all()
  const byWo=new Map()
  for (const c of children) {
    const w=woMap.get(c.sourceId)
    if (!w || w.entityId!==c.entityId) fail('Production entry references an unknown work order.')
    if (!byWo.has(w.id)) byWo.set(w.id,[])
    byWo.get(w.id).push(c)
    if (c.type==='buildIssue') {
      const part=db.prepare('SELECT 1 FROM bomParts WHERE bomId=? AND itemId=?').get(w.sourceId,c.itemId)
      if (!part || c.qty<1 || c.movement!==-c.qty) fail('Build material issue does not match the bill of materials.')
    } else if (c.type==='finishWork') {
      if (c.itemId!==w.itemId || c.qty!==w.qty || c.movement!==c.qty) fail('Finished build does not match the work order.')
    }
  }
  const wipByEntity=new Map()
  for (const w of workOrders) {
    const list=byWo.get(w.id) ?? []
    const finishes=list.filter(c=>c.type==='finishWork')
    const cancels=list.filter(c=>c.type==='cancelWork')
    if (finishes.length>1 || cancels.length>1) fail('Work order has duplicate completion or cancellation entries.')
    const cancelled=cancels.length===1
    for (const c of list) {
      if (c.type!=='cancelWork' && Boolean(c.reversed)!==cancelled) {
        fail('Work order reversal state is inconsistent.')
      }
    }
    wipByEntity.set(w.entityId,(wipByEntity.get(w.entityId) ?? 0)+workSummary(list).wip)
  }
  const wipAccounts=new Map(db.prepare("SELECT entityId,name FROM accounts WHERE productionRole='wip'").all().map(a=>[a.entityId,a.name]))
  for (const [eid,expected] of wipByEntity) {
    if (expected && !wipAccounts.has(eid)) fail('Missing production work in progress account.')
  }
  for (const [eid,name] of wipAccounts) {
    const balance=db.prepare(`SELECT coalesce(sum(l.debit-l.credit),0) AS bal FROM lines l JOIN events e ON e.id=l.eventId
      WHERE e.entityId=? AND l.account=?`).get(eid,name).bal
    if (balance!==(wipByEntity.get(eid) ?? 0)) fail('Production history or work in progress balance check failed.')
  }
  if (version>=13) {
    const badStation=db.prepare(`SELECT s.id FROM workStations s LEFT JOIN entities e ON e.id=s.entityId
      WHERE e.id IS NULL OR s.dailyMinutes NOT BETWEEN 1 AND 1440 LIMIT 1`).get()
    if (badStation) fail('Work station capacity settings are invalid.')
    for (const p of db.prepare('SELECT * FROM workPlans').all()) {
      const w=woMap.get(p.workId)
      if (!w || p.plannedMinutes<0 || p.plannedMinutes>1000000) fail('Work schedule entry references an unknown work order.')
      if (p.stationId!==null && !db.prepare('SELECT 1 FROM workStations WHERE id=? AND entityId=?').get(p.stationId,w.entityId)) {
        fail('Work schedule station does not belong to this company.')
      }
      try { day(p.plannedStart); day(p.due) } catch { fail('Work schedule dates are invalid.') }
      if (p.plannedStart<w.postingDate || p.plannedStart>p.due) fail('Work schedule dates are out of range.')
    }
  }
}

