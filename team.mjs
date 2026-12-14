import { saveCrm } from './crm.mjs'
import { createHash } from 'node:crypto'
import { check, integer, text } from './validation.mjs'
import { userList, deny } from './identity.mjs'
import { day } from './finance.mjs'
import { isEnabled } from './modules.mjs'
import { entered } from './web/units.js'
import { selectOffer, source, sourcingInbox, sourcingState, sourcingTypes } from './sourcing.mjs'
import { post, state } from './ledger.mjs'
import { peopleCommand, peopleTypes, peopleState, peopleInbox } from './people.mjs'

const now = ()=>new Date().toISOString()
const rule = (db,id)=>db.prepare('SELECT * FROM approvalRules WHERE entityId=? ORDER BY id DESC LIMIT 1').get(id)
const approver = type=>type==='pay'?'treasurer':'approver'
const allowed = {buyer:['order','purchase','confirmPO'],receiver:['receive'],bookkeeper:['bill','pay'],seller:['sale'],approver:[],treasurer:[]}

function tasks(db,actor) {
  return db.prepare(`SELECT a.id,a.entityId,a.department,a.summary,a.amount,a.created,a.assignee,a.requestedBy,
      u.login AS requester,v.login AS reviewer,d.outcome,d.reason,d.documentId,d.created AS decided,w.login AS decidedBy,
      json_extract(a.payload,'$.type') AS type
    FROM approvals a JOIN users u ON u.id=a.requestedBy JOIN users v ON v.id=a.assignee
    LEFT JOIN decisions d ON d.requestId=a.id LEFT JOIN users w ON w.id=d.actorId
    WHERE ? OR (a.entityId=? AND (a.assignee=? OR a.requestedBy=?)) ORDER BY a.id DESC`)
    .all(Number(actor.role==='owner'),actor.entityId,actor.id,actor.id)
}

function assignments(db,actor) {
  return db.prepare(`SELECT a.id,a.entityId,a.assignee,a.title,a.due,a.created,u.login AS assigned,
      t.outcome,t.note,t.created AS resolved,w.login AS resolvedBy FROM assignments a
    JOIN users u ON u.id=a.assignee LEFT JOIN taskUpdates t ON t.taskId=a.id LEFT JOIN users w ON w.id=t.actor
    WHERE ? OR (a.entityId=? AND a.assignee=?) ORDER BY a.due,a.id`)
    .all(Number(actor.role==='owner'),actor.entityId,actor.id)
}

export function inbox(db,actor) {
  const owner=Number(actor.role==='owner')
  const a=db.prepare(`SELECT count(*) AS requests,count(d.requestId) AS decisions FROM approvals a
    LEFT JOIN decisions d ON d.requestId=a.id WHERE ? OR (a.entityId=? AND (a.assignee=? OR a.requestedBy=?))`)
    .get(owner,actor.entityId,actor.id,actor.id)
  const b=db.prepare(`SELECT count(*) AS tasks,count(t.taskId) AS completed FROM assignments a
    LEFT JOIN taskUpdates t ON t.taskId=a.id WHERE ? OR (a.entityId=? AND a.assignee=?)`).get(owner,actor.entityId,actor.id)
  return [a.requests,a.decisions,b.tasks,b.completed,sourcingInbox(db,actor),peopleInbox(db,actor)].join('/')
}

export function workspace(db,actor,sample) {
  if (actor.role==='owner') {
    const data=state(db)
    if (!sample) Object.assign(data,peopleState(db,actor),{users:userList(db),tasks:tasks(db,actor),assignments:assignments(db,actor),inbox:inbox(db,actor),
      teamLog:db.prepare('SELECT * FROM teamLog ORDER BY id DESC').all(),
      rules:db.prepare('SELECT * FROM approvalRules ORDER BY id').all()})
    return data
  }
  if (sample) deny()
  const {entityId,role,department}=actor
  const data={company:db.prepare('SELECT name FROM entities WHERE id=?').get(entityId).name,tasks:tasks(db,actor),assignments:assignments(db,actor),inbox:inbox(db,actor)}
  data.activity=db.prepare(`SELECT id,type,qty,postingDate,orderId,requestId FROM events WHERE entityId=?
    AND operator=? ORDER BY id DESC LIMIT 50`).all(entityId,actor.login)
  Object.assign(data,peopleState(db,actor))
  if (role==='employee') return data
  const workflow=role==='seller'?'sales':'purchasing'
  if (role==='buyer' || role==='requester') Object.assign(data,sourcingState(db,actor))
  if (!isEnabled(db,entityId,workflow)) return {...data,disabledWorkflow:workflow}
  if (role==='requester') data.items=db.prepare('SELECT id,sku,name,unit FROM items WHERE entityId=? ORDER BY name').all(entityId)
  if (role==='buyer') data.items=db.prepare('SELECT id,sku,name,cost,supplier,unit,pack,conversions FROM items WHERE entityId=? ORDER BY name').all(entityId)
  if (role==='receiver' || role==='bookkeeper') {
    const fields=role==='receiver'
      ? `o.open,i.serialized,i.unit,i.pack,i.conversions,EXISTS(SELECT 1 FROM purchaseLines l JOIN poHolds h ON h.purchaseId=l.purchaseId WHERE l.orderId=o.id AND h.id=(SELECT max(id) FROM poHolds WHERE purchaseId=l.purchaseId) AND h.action='hold') AS onHold`
      : 'o.unbilled,o.cost'
    data.orders=db.prepare(`SELECT o.id,o.description,i.sku,e.party AS supplier,e.department,${fields}
      FROM orderStatus o JOIN events e ON e.orderId=o.id AND e.type='order' JOIN items i ON i.id=o.itemId
      WHERE o.entityId=? AND (?='' OR e.department=?) AND ${role==='receiver'?'o.open':'o.unbilled'}>0 ORDER BY o.id`)
      .all(entityId,department,department)
  }
  if (role==='bookkeeper') data.bills=db.prepare(`SELECT b.id,b.ref,b.due,b.balance,e.party AS supplier,e.department,
      EXISTS(SELECT 1 FROM apHolds h WHERE h.targetType='bill' AND h.targetId=b.id AND h.id=(SELECT max(id) FROM apHolds WHERE targetType='bill' AND targetId=b.id) AND h.action='hold') AS onHold
    FROM billBalances b JOIN events e ON e.billId=b.id AND e.type='bill'
    WHERE b.entityId=? AND (?='' OR e.department=?) AND b.balance>0 ORDER BY b.due`).all(entityId,department,department)
  if (role==='receiver' || role==='seller') data.bins=db.prepare('SELECT id,warehouse,name FROM bins WHERE entityId=?').all(entityId)
  if (role==='seller') data.stock=db.prepare(`SELECT l.itemId,l.binId,l.lot,l.serial,i.name,i.sku,i.price,i.unit,i.pack,i.conversions,i.serialized,
      sum(l.qty)-coalesce(r.qty,0)-coalesce(h.qty,0) AS available FROM layers l JOIN items i ON i.id=l.itemId
      LEFT JOIN reservations r USING(itemId,binId,lot,serial)
      LEFT JOIN stockHeld h USING(itemId,binId,lot,serial)
      WHERE i.entityId=? GROUP BY l.itemId,l.binId,l.lot,l.serial HAVING available>0`).all(entityId)
  return data
}

function permitted(db,actor,cmd) {
  if (actor.role==='owner') return cmd
  if (cmd.entityId!==actor.entityId || !allowed[actor.role]?.includes(cmd.type)) deny()
  if (cmd.department && actor.department && cmd.department!==actor.department) deny()
  const safe={type:cmd.type,entityId:actor.entityId,department:actor.department || text(cmd.department ?? '','department',false)}
  if (cmd.type==='receive' || cmd.type==='bill' || cmd.type==='pay') {
    const pay=cmd.type==='pay'
    const source=db.prepare(`SELECT department,project FROM events WHERE entityId=? AND
      ${pay?"type='bill' AND billId=?":"type='order' AND orderId=?"}`)
      .get(actor.entityId,integer(pay?cmd.billId:cmd.orderId,'document'))
    if (!source || (actor.department && source.department!==actor.department)) deny()
    Object.assign(safe,source)
  }
  if (cmd.type==='confirmPO') {
    const source=db.prepare(`SELECT e.department FROM purchaseOrders p JOIN purchaseLines l ON l.purchaseId=p.id
      JOIN events e ON e.orderId=l.orderId AND e.type='order' WHERE p.id=? AND p.entityId=? LIMIT 1`)
      .get(integer(cmd.purchaseId,'purchase order'),actor.entityId)
    if (!source || (actor.department && source.department!==actor.department)) deny()
    safe.department=source.department
  }
  const keys={order:['itemId','qty','quantityUnit','project'],
    purchase:['lines','promised','project','terms','freight','deliveryTerms','shipTo','notes','buyer'],
    confirmPO:['purchaseId','confirmedDate','vendorRef','notes'],
    receive:['orderId','qty','quantityUnit','binId','lot','serial'],bill:['orderId','qty','ref','cost'],pay:['billId','amount'],
    sale:['itemId','binId','lot','serial','qty','quantityUnit','party','taxRate']}
  for (const k of keys[cmd.type]) if (Object.hasOwn(cmd,k)) safe[k]=cmd[k]
  return safe
}

function preview(db,cmd) {
  // Use the actual posting validations and prices, then discard every simulated change.
  db.exec('SAVEPOINT preview')
  try {
    const last=db.prepare('SELECT coalesce(max(id),0) AS id FROM events').get().id
    const documentId=post(db,cmd)
    const rows=db.prepare(`SELECT e.party,e.qty,e.amount,i.sku,i.name,b.ref,e.department,e.project,e.enteredUnit,e.unitFactor
      FROM events e JOIN items i ON e.itemId=i.id LEFT JOIN bills b ON b.id=e.billId WHERE e.id>? ORDER BY e.id`).all(last)
    const amount=rows.reduce((n,r)=>n+r.amount,0)
    const selection=cmd.type==='purchase' && cmd.offerId!=null ? db.prepare(`SELECT a.requisitionId,q.id AS rfqId,
      o.ref,o.validThrough,r.needed,r.operator,a.reason FROM awards a JOIN offers o ON o.id=a.offerId
      JOIN rfqs q ON q.id=o.rfqId JOIN requisitions r ON r.id=a.requisitionId WHERE a.purchaseId=?`).get(documentId) : undefined
    const summary=JSON.stringify({supplier:rows[0].party,project:rows[0].project,promised:cmd.promised,selection,
      date:cmd.postingDate,lines:rows.map(r=>({sku:r.sku,name:r.name,qty:r.qty,amount:r.amount,ref:r.ref,entered:entered(r)||undefined}))})
    return {amount,summary,department:rows[0].department}
  } finally {db.exec('ROLLBACK TO preview; RELEASE preview')}
}

function request(db,actor,cmd) {
  const {entityId,type}=cmd
  if (type==='pay') {
    const original=db.prepare("SELECT department,project FROM events WHERE entityId=? AND type='bill' AND billId=?")
      .get(entityId,integer(cmd.billId,'bill'))
    check(original,'Choose a bill from this company.')
    Object.assign(cmd,original)
  }
  const {amount,summary,department}=preview(db,cmd)
  const dest=db.prepare(`SELECT id FROM users WHERE NOT disabled AND id<>? AND
    ((role=? AND entityId=? AND (department='' OR department=?)) OR role='owner')
    ORDER BY role='owner',department='',id LIMIT 1`).get(actor.id,approver(type),entityId,department)
  check(dest,'Add another eligible reviewer in Team before requesting approval.')
  const id=db.prepare(`INSERT INTO approvals(entityId,department,requestedBy,assignee,payload,summary,amount,created)
    VALUES (?,?,?,?,?,?,?,?)`).run(entityId,department,actor.id,dest.id,JSON.stringify(cmd),summary,amount,now()).lastInsertRowid
  return {pending:true,id}
}

function decide(db,actor,cmd) {
  const {entityId,outcome}=cmd
  const row=db.prepare('SELECT * FROM approvals WHERE id=? AND entityId=?').get(integer(cmd.requestId,'request'),entityId)
  if (!row || actor.role!=='owner' && actor.entityId!==entityId) deny()
  check(['approved','rejected','cancelled'].includes(outcome),'Choose an approval decision.')
  const payload=JSON.parse(row.payload)
  if (outcome==='cancelled') {
    if (actor.id!==row.requestedBy && actor.role!=='owner') deny()
  } else if (actor.id===row.requestedBy || actor.id!==row.assignee ||
      actor.role!=='owner' && (actor.role!==approver(payload.type) || actor.department && actor.department!==row.department)) deny()
  check(!db.prepare('SELECT 1 FROM decisions WHERE requestId=?').get(row.id),'This request has already been decided.')
  const reason=text(cmd.reason,'reason')
  let documentId=null
  if (outcome==='approved') {
    check(db.prepare('SELECT id FROM users WHERE id=? AND NOT disabled').get(row.requestedBy),'Requester disabled. Cancel this request.')
    const current=preview(db,payload)
    check(current.summary===row.summary && current.amount===row.amount,'The requested details have changed. Cancel and resubmit.')
    documentId=post(db,payload)
  }
  db.prepare('INSERT INTO decisions VALUES (?,?,?,?,?,?)').run(row.id,actor.id,outcome,reason,now(),documentId)
  return {id:row.id,documentId}
}

function execute(db,actor,cmd,sample) {
  const {type,entityId}=cmd
  if (sample && type==='modules' && Array.isArray(cmd.enabled) && cmd.enabled.some(k=>['people','crm'].includes(k))) deny('Use a practice books workspace for People or CRM.')
  if (peopleTypes.includes(type)) {
    if (sample) deny()
    return {id:peopleCommand(db,actor,cmd)}
  }
  if (sample && (actor.role!=='owner' || ['rules','decision','assign','resolve'].includes(type))) deny()
  if (type==='assign') {
    if (actor.role!=='owner') deny()
    const user=db.prepare('SELECT id FROM users WHERE id=? AND entityId=? AND NOT disabled')
      .get(integer(cmd.assignee,'assignee'),integer(entityId,'company'))
    check(user,'Choose an active staff member from this company.')
    const id=db.prepare('INSERT INTO assignments(entityId,assignee,creator,title,due,created) VALUES(?,?,?,?,?,?)')
      .run(entityId,user.id,actor.id,text(cmd.title,'task'),day(cmd.due),now()).lastInsertRowid
    return {id}
  }
  if (type==='resolve') {
    const r=db.prepare('SELECT * FROM assignments WHERE id=? AND entityId=?')
      .get(integer(cmd.taskId,'task'),integer(entityId,'company'))
    if (!r || actor.role!=='owner' && (r.assignee!==actor.id || entityId!==actor.entityId)) deny()
    check(!db.prepare('SELECT 1 FROM taskUpdates WHERE taskId=?').get(r.id),'This task is already closed.')
    db.prepare('INSERT INTO taskUpdates VALUES(?,?,?,?,?)')
      .run(r.id,actor.id,actor.role==='owner'?'cancelled':'done',text(cmd.note,'note'),now())
    return {id:r.id}
  }
  if (type==='decision') return decide(db,actor,cmd)
  if (type==='rules') {
    if (actor.role!=='owner') deny()
    check(db.prepare('SELECT 1 FROM entities WHERE id=?').get(integer(entityId,'company')),'Choose a company.')
    check(typeof cmd.purchases==='boolean' && typeof cmd.payments==='boolean','Choose approval rules.')
    const id=db.prepare('INSERT INTO approvalRules(entityId,purchases,payments,actor,created) VALUES (?,?,?,?,?)')
      .run(entityId,Number(cmd.purchases),Number(cmd.payments),actor.login,now()).lastInsertRowid
    return {id}
  }
  if (sourcingTypes.includes(type)) return {id:source(db,actor,cmd)}
  const allowedCommand=permitted(db,actor,cmd)
  if (type.startsWith('crm')) {
    if (sample || actor.role!=='owner') deny()
    check(isEnabled(db,integer(entityId,'company'),'crm'),'Enable CRM in Company setup first.')
    return {id:saveCrm(db,actor.login,cmd,quote=>post(db,quote))}
  }
  const safe=type==='purchase' && cmd.offerId!=null ? selectOffer(db,actor,cmd) : allowedCommand
  if (['purchase','order','pay'].includes(type)) {
    const rules=rule(db,integer(entityId,'company'))
    if (actor.role!=='owner' || (type==='pay'?rules?.payments:rules?.purchases)) return request(db,actor,safe)
  }
  return {id:post(db,safe)}
}

export function revision(db,actor) {
  const row=actor.role==='owner' ? db.prepare('SELECT token FROM revision').get() :
    db.prepare('SELECT token FROM companyVersions WHERE entityId=?').get(actor.entityId)
  return '"'+row.token+'"'
}

export function submit(db,actor,cmd,sample,headers) {
  if (sample && actor.role!=='owner') deny()
  check(cmd && typeof cmd==='object' && !Array.isArray(cmd) && typeof cmd.type==='string','Expected a transaction.')
  const key=headers['idempotency-key']
  check(typeof key==='string' && /^[a-zA-Z0-9_-]{16,96}$/.test(key),'Use a unique Idempotency-Key for this command.')
  const fingerprint=createHash('sha256').update(JSON.stringify(cmd)).digest('hex')
  db.exec('BEGIN IMMEDIATE')
  try {
    const previous=db.prepare('SELECT fingerprint,result FROM operations WHERE login=? AND requestKey=?').get(actor.login,key)
    if (previous) {
      if (previous.fingerprint!==fingerprint) deny('This retry key belongs to a different request.',409)
      db.exec('COMMIT')
      return JSON.parse(previous.result)
    }
    if (headers['if-match']!==revision(db,actor)) deny('Records changed. Reload and check your entry before posting again.',409)
    const before=db.prepare('SELECT coalesce(max(id),0) AS id FROM events').get().id
    const result=execute(db,actor,cmd,sample)
    if (cmd.type==='classifyCash') db.prepare('UPDATE cashClasses SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='journal') db.prepare('UPDATE cashClasses SET operator=? WHERE eventId=?').run(actor.login,result.id)
    if (cmd.type==='rescheduleWork') db.prepare('UPDATE workPlans SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='workOrder') db.prepare('UPDATE workPlans SET operator=? WHERE workId=?').run(actor.login,result.id)
    if (cmd.type==='revisePO') db.prepare('UPDATE poRevisions SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='confirmPO') db.prepare('UPDATE poConfirmations SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='holdPO') db.prepare('UPDATE poHolds SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='blanket') db.prepare('UPDATE blankets SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='job') db.prepare('UPDATE jobs SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='jobTask') db.prepare('UPDATE jobTasks SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='jobStatus') db.prepare('UPDATE jobStatusLog SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='jobCost') db.prepare('UPDATE jobEntries SET operator=? WHERE eventId=?').run(actor.login,result.id)
    if (cmd.type==='stockHold') db.prepare('UPDATE stockHolds SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='lotMeta') db.prepare('UPDATE lotMeta SET operator=? WHERE rowid=?').run(actor.login,result.id)
    if (['cycleCountCreate','cycleCountEnter','cycleCountPost','cycleCountCancel'].includes(cmd.type)) {
      db.prepare('UPDATE cycleCounts SET operator=? WHERE id=?').run(actor.login,result.id)
    }
    if (cmd.type==='creditLimit') db.prepare('UPDATE customerCredit SET operator=? WHERE rowid=?').run(actor.login,result.id)
    if (cmd.type==='salesHold') db.prepare('UPDATE salesHolds SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='reserve') db.prepare("UPDATE salesHolds SET operator=? WHERE documentId=? AND operator=''").run(actor.login,result.id)
    if (cmd.type==='priceRule' && !cmd.delete) db.prepare('UPDATE priceLists SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['rmaCreate','rmaProcess','rmaCancel'].includes(cmd.type)) db.prepare('UPDATE rmas SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='assetCreate') db.prepare('UPDATE fixedAssets SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='assetDepreciate') db.prepare('UPDATE assetDepreciations SET operator=? WHERE eventId>?').run(actor.login,before)
    if (cmd.type==='recurringSave') db.prepare('UPDATE recurringTemplates SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='recurringRun') db.prepare('UPDATE recurringRuns SET operator=? WHERE eventId=?').run(actor.login,result.id)
    if (cmd.type==='apVoucher') db.prepare('UPDATE apVouchers SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='apHold') db.prepare('UPDATE apHolds SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='apCredit') db.prepare('UPDATE apCredits SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='apPaymentRun') db.prepare('UPDATE paymentRuns SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='entityCurrency') db.prepare('UPDATE entityCurrencies SET operator=? WHERE entityId=?').run(actor.login,result.id)
    if (cmd.type==='fxRate') db.prepare('UPDATE fxRates SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='consolGroup') db.prepare('UPDATE consolGroups SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='consolMap' && !cmd.delete) db.prepare('UPDATE consolMaps SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='icElimination' || cmd.type==='icEliminationVoid') db.prepare('UPDATE icEliminations SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='installedUnit') db.prepare('UPDATE installedUnits SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='serviceContract' || cmd.type==='contractStatus') db.prepare('UPDATE serviceContracts SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='contractBill') db.prepare('UPDATE contractBills SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='warrantyClaim' || cmd.type==='warrantyClaimUpdate') db.prepare('UPDATE warrantyClaims SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['ecrCreate','ecrReview'].includes(cmd.type)) db.prepare('UPDATE ecrs SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['ecoCreate','ecoCancel'].includes(cmd.type)) db.prepare('UPDATE ecos SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='ecoApprove') {
      db.prepare("UPDATE ecoApprovals SET operator=? WHERE ecoId=? AND decidedAt<>'' AND operator=''").run(actor.login,result.id)
    }
    if (cmd.type==='ecoImplement') {
      db.prepare('UPDATE ecos SET operator=? WHERE id=?').run(actor.login,result.id)
      db.prepare('UPDATE itemRevisions SET operator=? WHERE ecoId=?').run(actor.login,result.id)
    }
    if (['docSave','docStatus'].includes(cmd.type)) db.prepare('UPDATE engDocuments SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='expensePolicy') db.prepare('UPDATE expensePolicies SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='cardImport') db.prepare('UPDATE cardTransactions SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['expenseSubmit','expenseReview','expensePost','expenseReimburse'].includes(cmd.type)) {
      db.prepare('UPDATE expenseReports SET operator=? WHERE id=?').run(actor.login,result.id)
    }
    if (cmd.type==='cardSettle') db.prepare('UPDATE cardSettlements SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['forecastCreate','forecastGenerate','forecastOverride','forecastPublish'].includes(cmd.type)) {
      db.prepare('UPDATE forecastPlans SET operator=? WHERE id=?').run(actor.login,result.id)
    }
    if (['planOrderCreate','planOrderFirm','planOrderConvert','planOrderCancel'].includes(cmd.type)) {
      db.prepare('UPDATE plannedOrders SET operator=? WHERE id=?').run(actor.login,result.id)
    }
    if (cmd.type==='qmPlan') db.prepare('UPDATE qmPlans SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='qmLot') db.prepare('UPDATE qmLots SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='qmResult') db.prepare('UPDATE qmResults SET operator=? WHERE lotId=?').run(actor.login,result.id)
    if (cmd.type==='qmDecide') {
      db.prepare('UPDATE qmLots SET operator=? WHERE id=?').run(actor.login,result.id)
      const qmHold=db.prepare('SELECT holdId FROM qmLots WHERE id=?').get(result.id)?.holdId
      if (qmHold!=null) db.prepare('UPDATE stockHolds SET operator=? WHERE id=?').run(actor.login,qmHold)
    }
    if (cmd.type==='qmNcr' || cmd.type==='qmNcrUpdate') db.prepare('UPDATE qmNcrs SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='arInvoice') db.prepare('UPDATE arInvoices SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='arDispute') db.prepare('UPDATE arDisputes SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='arCredit' || cmd.type==='arWriteOff') db.prepare('UPDATE arAdjustments SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='arReceiptBatch') db.prepare('UPDATE arReceiptBatches SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='arDunningRun') db.prepare('UPDATE arDunningRuns SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['shipmentCreate','shipmentPack','shipmentDispatch','shipmentDeliver','shipmentCancel'].includes(cmd.type)) {
      db.prepare('UPDATE shipments SET operator=? WHERE id=?').run(actor.login,result.id)
    }
    if (cmd.type==='shipmentPack') db.prepare('UPDATE handlingUnits SET operator=? WHERE shipmentId=?').run(actor.login,result.id)
    if (cmd.type==='landedCost') db.prepare('UPDATE landedCosts SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='freightSettle') {
      db.prepare('UPDATE freightSettlements SET operator=? WHERE id=?').run(actor.login,result.id)
      db.prepare('UPDATE apVouchers SET operator=? WHERE id IN (SELECT voucherId FROM freightSettlements WHERE id=? AND voucherId IS NOT NULL)')
        .run(actor.login,result.id)
    }
    if (cmd.type==='treasuryTransfer') db.prepare('UPDATE bankTransfers SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['debtCreate','debtPayment'].includes(cmd.type)) db.prepare('UPDATE debtFacilities SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='forecastItemSave') db.prepare('UPDATE cashForecastItems SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='taxCodeSave') db.prepare('UPDATE taxCodes SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='taxExemptionSave') db.prepare('UPDATE taxExemptions SET operator=? WHERE id=?').run(actor.login,result.id)
    if (cmd.type==='vendorTaxSave') db.prepare('UPDATE vendorTaxProfiles SET operator=? WHERE id=?').run(actor.login,result.id)
    if (['taxReturnCreate','taxReturnFile','taxReturnRemit','taxReturnVoid'].includes(cmd.type)) {
      db.prepare('UPDATE taxReturns SET operator=? WHERE id=?').run(actor.login,result.id)
    }
    if (cmd.type==='aiProfileSave') db.prepare('UPDATE aiProfiles SET operator=? WHERE id=?').run(actor.login,result.id)
    db.prepare('UPDATE events SET operator=?,requestId=? WHERE id>?')
      .run(actor.login,cmd.type==='decision'?cmd.requestId:null,before)
    const company=cmd.type==='entity'?result.id:cmd.entityId
    db.prepare(`INSERT INTO operations(login,requestKey,fingerprint,result,entityId,action,created)
      VALUES (?,?,?,?,?,?,?)`).run(actor.login,key,fingerprint,JSON.stringify(result),company,cmd.type,now())
    db.prepare('UPDATE companyVersions SET token=hex(randomblob(16)) WHERE entityId=?').run(company)
    db.exec('UPDATE revision SET token=hex(randomblob(16)); COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
