import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'
import { checkEnabled } from './modules.mjs'
import { deny } from './identity.mjs'

export function initSourcing(db) {
  db.exec(`CREATE TABLE requisitions(
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities, department TEXT NOT NULL, project TEXT NOT NULL,
      needed TEXT NOT NULL, reason TEXT NOT NULL, operator TEXT NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE requirements(
      requisitionId INTEGER NOT NULL REFERENCES requisitions, itemId INTEGER NOT NULL REFERENCES items,
      sku TEXT NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, qty INTEGER NOT NULL,
      PRIMARY KEY(requisitionId,itemId)
    ) STRICT;
    CREATE TABLE withdrawals(
      requisitionId INTEGER PRIMARY KEY REFERENCES requisitions, reason TEXT NOT NULL, operator TEXT NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE rfqs(
      id INTEGER PRIMARY KEY, requisitionId INTEGER NOT NULL REFERENCES requisitions,
      supplier TEXT NOT NULL COLLATE NOCASE, deadline TEXT NOT NULL, message TEXT NOT NULL, operator TEXT NOT NULL,
      created TEXT NOT NULL, UNIQUE(requisitionId,supplier)
    ) STRICT;
    CREATE TABLE offers(
      id INTEGER PRIMARY KEY, rfqId INTEGER NOT NULL REFERENCES rfqs, ref TEXT NOT NULL COLLATE NOCASE,
      promised TEXT NOT NULL, validThrough TEXT NOT NULL, operator TEXT NOT NULL, created TEXT NOT NULL,
      UNIQUE(rfqId,ref)
    ) STRICT;
    CREATE TABLE offerRates(
      offerId INTEGER NOT NULL REFERENCES offers, itemId INTEGER NOT NULL REFERENCES items, cost INTEGER NOT NULL,
      PRIMARY KEY(offerId,itemId)
    ) STRICT;
    CREATE TABLE awards(
      requisitionId INTEGER PRIMARY KEY REFERENCES requisitions, offerId INTEGER NOT NULL UNIQUE REFERENCES offers,
      purchaseId INTEGER NOT NULL UNIQUE REFERENCES purchaseOrders, reason TEXT NOT NULL
    ) STRICT;
    CREATE VIEW requestStatus AS
      SELECT r.*,w.reason AS withdrawn,w.operator AS withdrawnBy,w.created AS withdrawnAt,
        a.purchaseId,a.offerId,a.reason AS selectionReason,
        (SELECT p.id FROM approvals p LEFT JOIN decisions d ON p.id=d.requestId
          JOIN offers o ON o.id=json_extract(p.payload,'$.offerId') JOIN rfqs q ON o.rfqId=q.id
          WHERE d.requestId IS NULL AND p.entityId=r.entityId AND q.requisitionId=r.id
            AND json_extract(p.payload,'$.type')='purchase' LIMIT 1) AS pending
      FROM requisitions r LEFT JOIN withdrawals w ON w.requisitionId=r.id LEFT JOIN awards a ON a.requisitionId=r.id;
    PRAGMA user_version=8`)
}

const requirements=(db,id)=>db.prepare('SELECT * FROM requirements WHERE requisitionId=? ORDER BY rowid').all(id)
export function sourcingState(db,actor) {
  const owner=!actor || actor.role==='owner'
  const personal=actor?.role==='requester'
  const fields=personal?'id,entityId,project,department,needed,reason,operator,created,withdrawn,withdrawnAt,purchaseId,pending':'*'
  const requisitions=db.prepare(`SELECT ${fields} FROM requestStatus
    WHERE ? OR (entityId=? AND (?='' OR department=?) AND (?='' OR operator=?)) ORDER BY id DESC`)
    .all(Number(owner),actor?.entityId ?? null,actor?.department ?? '',actor?.department ?? '',personal?actor.login:'',actor?.login ?? '')
  const invitations=db.prepare('SELECT * FROM rfqs WHERE requisitionId=? ORDER BY id')
  const replies=db.prepare('SELECT * FROM offers WHERE rfqId=? ORDER BY id DESC')
  const rates=db.prepare('SELECT itemId,cost FROM offerRates WHERE offerId=? ORDER BY rowid')
  for (const r of requisitions) {
    r.lines=requirements(db,r.id)
    if (personal) continue
    r.rfqs=invitations.all(r.id)
    for (const q of r.rfqs) {
      q.offers=replies.all(q.id)
      for (const o of q.offers) o.lines=rates.all(o.id)
    }
  }
  return {requisitions}
}

export const sourcingTypes=['requisition','withdraw','rfq','offer']
export function sourcingInbox(db,actor) {
  if (!['owner','buyer','requester'].includes(actor.role)) return ''
  const counts=db.prepare(`SELECT count(*) AS submitted,count(purchaseId) AS ordered,count(withdrawn) AS withdrawn,
    count(pending) AS pending FROM requestStatus
    WHERE ? OR (entityId=? AND (?='' OR department=?) AND (?='' OR operator=?))`)
    .get(Number(actor.role==='owner'),actor.entityId,actor.department,actor.department,actor.role==='requester'?actor.login:'',actor.login)
  return [counts.submitted,counts.ordered,counts.withdrawn,counts.pending].join('/')
}

function openRequest(db,actor,entityId,id) {
  const r=db.prepare('SELECT * FROM requestStatus WHERE entityId=? AND id=?').get(entityId,integer(id,'requisition'))
  if (!r || (actor.role!=='owner' && (actor.entityId!==entityId || actor.department && actor.department!==r.department ||
      actor.role==='requester' && actor.login!==r.operator))) deny()
  check(!r.withdrawn && !r.purchaseId,'This requisition is closed.')
  check(!r.pending,'This requisition already has an order awaiting approval.')
  return r
}

export function source(db,actor,cmd) {
  const {type,entityId}=cmd
  if (actor.role!=='owner' && (actor.entityId!==entityId ||
      actor.role!=='buyer' && !(actor.role==='requester' && ['requisition','withdraw'].includes(type)))) deny()
  check(db.prepare('SELECT id FROM entities WHERE id=?').get(integer(entityId,'company')),'Choose a company.')
  checkEnabled(db,cmd)
  const created=new Date().toISOString(),today=created.slice(0,10)
  if (type==='requisition') {
    const department=text(cmd.department ?? '','department',false)
    if (actor.department && department && actor.department!==department) deny()
    check(day(cmd.needed)>=today,'Choose a required date of today or later.')
    check(Array.isArray(cmd.lines) && cmd.lines.length,'Choose at least one item.')
    const id=db.prepare(`INSERT INTO requisitions(entityId,department,project,needed,reason,operator,created)
      VALUES(?,?,?,?,?,?,?)`).run(entityId,actor.department || department,text(cmd.project ?? '','project',false),
        cmd.needed,text(cmd.reason,'internal reason'),actor.login,created).lastInsertRowid
    const add=db.prepare(`INSERT INTO requirements SELECT ?,id,sku,name,unit,? FROM items WHERE entityId=? AND id=?`)
    const seen=new Set()
    for (const l of cmd.lines) {
      const item=integer(l?.itemId,'item')
      check(!seen.has(item),'Combine duplicate items into one line.')
      seen.add(item)
      check(add.run(id,integer(l.qty,'quantity',1,1000000),entityId,item).changes,'Choose items from this company.')
    }
    return id
  }
  const r=openRequest(db,actor,entityId,cmd.requisitionId)
  if (type==='withdraw') {
    if (actor.role!=='owner' && actor.login!==r.operator) deny()
    db.prepare('INSERT INTO withdrawals VALUES(?,?,?,?)').run(r.id,text(cmd.reason,'withdrawal reason'),actor.login,created)
    return r.id
  }
  if (type==='rfq') {
    check(day(cmd.deadline)>=today && cmd.deadline<=r.needed,'Choose a reply deadline between today and the required date.')
    const supplier=text(cmd.supplier,'supplier')
    check(!db.prepare('SELECT id FROM rfqs WHERE requisitionId=? AND supplier=?').get(r.id,supplier),'This supplier already has a request.')
    return db.prepare('INSERT INTO rfqs(requisitionId,supplier,deadline,message,operator,created) VALUES(?,?,?,?,?,?)')
      .run(r.id,supplier,cmd.deadline,text(cmd.message ?? '','supplier note',false),actor.login,created).lastInsertRowid
  }
  check(db.prepare('SELECT id FROM rfqs WHERE id=? AND requisitionId=?').get(integer(cmd.rfqId,'quote request'),r.id),
    'Choose an invitation from this requisition.')
  const ref=text(cmd.ref,'supplier reference')
  check(!db.prepare('SELECT id FROM offers WHERE rfqId=? AND ref=?').get(cmd.rfqId,ref),'This offer is already recorded. Use a new reference for a revision.')
  check(day(cmd.promised)>=today && day(cmd.validThrough)>=today,'Delivery and validity dates must be today or later.')
  const lines=new Map(requirements(db,r.id).map(l=>[l.itemId,l.qty]))
  check(Array.isArray(cmd.lines) && cmd.lines.length===lines.size,'Enter a price for every requested item.')
  const id=db.prepare('INSERT INTO offers(rfqId,ref,promised,validThrough,operator,created) VALUES(?,?,?,?,?,?)')
    .run(cmd.rfqId,ref,cmd.promised,cmd.validThrough,actor.login,created).lastInsertRowid
  const add=db.prepare('INSERT INTO offerRates VALUES(?,?,?)')
  let total=0
  for (const l of cmd.lines) {
    const item=integer(l?.itemId,'item')
    check(lines.has(item),'Enter each requested item once.')
    const cost=integer(l.cost,'unit cost in cents',1,1000000000)
    total+=lines.get(item)*cost
    check(Number.isSafeInteger(total),'The offer total is too large.')
    add.run(id,item,cost)
    lines.delete(item)
  }
  return id
}

export function selectOffer(db,actor,cmd) {
  const {entityId,offerId}=cmd
  const offer=db.prepare(`SELECT q.requisitionId,o.promised FROM offers o JOIN rfqs q ON o.rfqId=q.id WHERE o.id=?`)
    .get(integer(offerId,'offer'))
  if (!offer) deny()
  const r=openRequest(db,actor,integer(entityId,'company'),offer.requisitionId)
  check(cmd.lines==null && cmd.promised==null,'The supplier offer sets the items, prices and delivery date.')
  return {type:'purchase',entityId,offerId,department:r.department,project:r.project,promised:offer.promised,
    reason:text(cmd.reason,'selection reason')}
}

export function offerOrder(db,cmd) {
  const offer=db.prepare(`SELECT q.supplier,q.requisitionId,o.promised,o.validThrough,r.department,r.project
    FROM offers o JOIN rfqs q ON q.id=o.rfqId JOIN requestStatus r ON r.id=q.requisitionId
    WHERE o.id=? AND r.entityId=? AND r.withdrawn IS NULL AND r.purchaseId IS NULL`)
    .get(integer(cmd.offerId,'offer'),cmd.entityId)
  check(offer,'Choose an offer from an open requisition in this company.')
  check(!db.prepare(`SELECT 1 FROM offers newer JOIN offers old ON newer.rfqId=old.rfqId
    WHERE old.id=? AND newer.id>old.id`).get(cmd.offerId),'Choose the latest offer from this supplier.')
  const today=new Date().toISOString().slice(0,10)
  check(offer.promised>=today && offer.validThrough>=today,'This offer has expired or its delivery date has passed. Ask for a new offer.')
  const lines=db.prepare(`SELECT r.itemId,r.qty,c.cost,i.name=r.name AS unchanged FROM requirements r
    JOIN items i ON i.id=r.itemId JOIN offerRates c ON c.itemId=r.itemId AND c.offerId=?
    WHERE r.requisitionId=? ORDER BY r.rowid`).all(cmd.offerId,offer.requisitionId)
  check(lines.length===requirements(db,offer.requisitionId).length && lines.every(l=>l.unchanged),
    'The requested items have changed. Review the requisition before ordering.')
  return {...offer,lines}
}

export function verifySourcing(db, version = 14) {
  const bad=db.prepare(`SELECT r.id FROM requisitions r WHERE
    NOT EXISTS (SELECT 1 FROM requirements l WHERE l.requisitionId=r.id) OR
    EXISTS (SELECT 1 FROM requirements l JOIN items i ON i.id=l.itemId
      WHERE l.requisitionId=r.id AND (i.entityId<>r.entityId OR l.qty<=0)) LIMIT 1`).get()
  const incomplete=db.prepare(`SELECT o.id FROM offers o JOIN rfqs q ON q.id=o.rfqId
    WHERE (SELECT count(*) FROM requirements WHERE requisitionId=q.requisitionId)<>
      (SELECT count(*) FROM offerRates c JOIN requirements l ON l.itemId=c.itemId
        WHERE c.offerId=o.id AND l.requisitionId=q.requisitionId AND c.cost>0)
      OR (SELECT count(*) FROM offerRates WHERE offerId=o.id)<>(SELECT count(*) FROM requirements WHERE requisitionId=q.requisitionId)
    LIMIT 1`).get()
  const broken=version>=14
    ? db.prepare(`SELECT a.purchaseId FROM awards a JOIN requestStatus r ON r.id=a.requisitionId
        JOIN purchaseOrders p ON p.id=a.purchaseId JOIN offers o ON o.id=a.offerId JOIN rfqs q ON q.id=o.rfqId
        LEFT JOIN poRevisions r0 ON r0.purchaseId=p.id AND r0.revision=0
        WHERE r.withdrawn IS NOT NULL OR p.entityId<>r.entityId OR q.requisitionId<>r.id OR p.supplier<>q.supplier
          OR (CASE WHEN p.revision>0 THEN coalesce(r0.oldPromised,'') ELSE p.promised END)<>o.promised
          OR (SELECT count(*) FROM purchaseLines WHERE purchaseId=p.id)<>(SELECT count(*) FROM requirements WHERE requisitionId=r.id)
          OR EXISTS (SELECT 1 FROM requirements l JOIN offerRates c ON c.itemId=l.itemId AND c.offerId=o.id
            WHERE l.requisitionId=r.id AND NOT EXISTS (SELECT 1 FROM purchaseLines x JOIN orders b ON b.id=x.orderId
              JOIN events e ON e.orderId=b.id AND e.type='order'
              LEFT JOIN poLineRevisions rl ON rl.revisionId=r0.id AND rl.orderId=b.id
              WHERE x.purchaseId=p.id AND b.itemId=l.itemId
              AND (CASE WHEN p.revision>0 THEN rl.oldQty ELSE b.qty END)=l.qty
              AND (CASE WHEN p.revision>0 THEN rl.oldCost ELSE b.cost END)=c.cost
              AND e.project=r.project AND e.department=r.department AND e.party=p.supplier))
        LIMIT 1`).get()
    : db.prepare(`SELECT a.purchaseId FROM awards a JOIN requestStatus r ON r.id=a.requisitionId
        JOIN purchaseOrders p ON p.id=a.purchaseId JOIN offers o ON o.id=a.offerId JOIN rfqs q ON q.id=o.rfqId
        WHERE r.withdrawn IS NOT NULL OR p.entityId<>r.entityId OR q.requisitionId<>r.id OR p.supplier<>q.supplier OR p.promised<>o.promised
          OR (SELECT count(*) FROM purchaseLines WHERE purchaseId=p.id)<>(SELECT count(*) FROM requirements WHERE requisitionId=r.id)
          OR EXISTS (SELECT 1 FROM requirements l JOIN offerRates c ON c.itemId=l.itemId AND c.offerId=o.id
            WHERE l.requisitionId=r.id AND NOT EXISTS (SELECT 1 FROM purchaseLines x JOIN orders b ON b.id=x.orderId
              JOIN events e ON e.orderId=b.id AND e.type='order' WHERE x.purchaseId=p.id AND b.itemId=l.itemId
              AND b.qty=l.qty AND b.cost=c.cost AND e.project=r.project AND e.department=r.department AND e.party=p.supplier))
        LIMIT 1`).get()
  const missing=db.prepare(`SELECT p.id FROM approvals p JOIN decisions d ON d.requestId=p.id
    LEFT JOIN awards a ON a.purchaseId=d.documentId
    WHERE d.outcome='approved' AND json_extract(p.summary,'$.selection') IS NOT NULL AND
      (a.offerId IS NOT json_extract(p.payload,'$.offerId') OR
       a.requisitionId IS NOT json_extract(p.summary,'$.selection.requisitionId')) LIMIT 1`).get()
  if (bad || incomplete || broken || missing) throw new Error('Requisition, offer or purchase order history is inconsistent.')
}
