import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'
import { production } from './production.mjs'
import { applyBomRedline, bomImpactSummary } from './web/engineering.js'

export const engineeringTypes = [
  'ecrCreate',
  'ecrReview',
  'ecoCreate',
  'ecoApprove',
  'ecoImplement',
  'ecoCancel',
  'docSave',
  'docStatus'
]

export const ecmSchemaVersion = 22

const validPriorities = ['low', 'medium', 'high', 'critical']
const validClasses = ['class_1', 'class_2']
const validReasons = ['cost', 'quality', 'obsolescence', 'safety', 'feature', 'compliance', 'other']
const validEffectivity = ['date', 'immediate']
const validDispositions = ['use_up', 'rework', 'scrap', 'none']
const validDocTypes = ['drawing', 'spec', 'sop', 'cad', 'datasheet']

export function initEngineering(db) {
  db.exec(`
    CREATE TABLE itemRevisions (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      itemId INTEGER NOT NULL REFERENCES items,
      revision TEXT NOT NULL COLLATE NOCASE,
      status TEXT NOT NULL DEFAULT 'released' CHECK(status IN ('draft','released','superseded')),
      effectiveDate TEXT NOT NULL,
      bomEventId INTEGER REFERENCES events,
      ecoId INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, itemId, revision)
    ) STRICT;
    CREATE TABLE engDocuments (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      docNo TEXT NOT NULL COLLATE NOCASE,
      revision TEXT NOT NULL COLLATE NOCASE,
      docType TEXT NOT NULL CHECK(docType IN ('drawing','spec','sop','cad','datasheet')),
      title TEXT NOT NULL,
      itemId INTEGER REFERENCES items,
      ecoId INTEGER,
      externalRef TEXT NOT NULL DEFAULT '',
      checksum TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','in_review','released','obsolete')),
      effectiveDate TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, docNo, revision)
    ) STRICT;
    CREATE TABLE ecrs (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      ecrNo TEXT NOT NULL COLLATE NOCASE,
      title TEXT NOT NULL,
      itemId INTEGER REFERENCES items,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','critical')),
      changeClass TEXT NOT NULL DEFAULT 'class_1' CHECK(changeClass IN ('class_1','class_2')),
      reasonCode TEXT NOT NULL DEFAULT 'other' CHECK(reasonCode IN ('cost','quality','obsolescence','safety','feature','compliance','other')),
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','accepted','rejected','converted')),
      reviewNotes TEXT NOT NULL DEFAULT '',
      ecoId INTEGER,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      reviewedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, ecrNo)
    ) STRICT;
    CREATE TABLE ecos (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      ecoNo TEXT NOT NULL COLLATE NOCASE,
      ecrId INTEGER REFERENCES ecrs,
      title TEXT NOT NULL,
      parentItemId INTEGER NOT NULL REFERENCES items,
      fromRevision TEXT NOT NULL DEFAULT '',
      toRevision TEXT NOT NULL COLLATE NOCASE,
      changeClass TEXT NOT NULL DEFAULT 'class_1' CHECK(changeClass IN ('class_1','class_2')),
      effectivityType TEXT NOT NULL DEFAULT 'date' CHECK(effectivityType IN ('date','immediate')),
      effectiveDate TEXT NOT NULL,
      disposition TEXT NOT NULL DEFAULT 'use_up' CHECK(disposition IN ('use_up','rework','scrap','none')),
      estimatedCostDelta INTEGER NOT NULL DEFAULT 0,
      baseBomEventId INTEGER REFERENCES events,
      newBomEventId INTEGER REFERENCES events,
      status TEXT NOT NULL DEFAULT 'in_review' CHECK(status IN ('draft','in_review','approved','implemented','rejected','cancelled')),
      reason TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      approvedAt TEXT NOT NULL DEFAULT '',
      implementedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, ecoNo)
    ) STRICT;
    CREATE TABLE ecoBomChanges (
      id INTEGER PRIMARY KEY,
      ecoId INTEGER NOT NULL REFERENCES ecos,
      action TEXT NOT NULL CHECK(action IN ('add','remove','change','replace')),
      componentItemId INTEGER NOT NULL REFERENCES items,
      replaceWithItemId INTEGER REFERENCES items,
      oldQty INTEGER NOT NULL DEFAULT 0 CHECK(oldQty >= 0),
      newQty INTEGER NOT NULL DEFAULT 0 CHECK(newQty >= 0),
      notes TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE ecoApprovals (
      id INTEGER PRIMARY KEY,
      ecoId INTEGER NOT NULL REFERENCES ecos,
      stepOrder INTEGER NOT NULL CHECK(stepOrder >= 1),
      roleName TEXT NOT NULL,
      decision TEXT NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','approved','rejected')),
      comments TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      decidedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(ecoId, stepOrder)
    ) STRICT;
    CREATE TABLE ecoDocuments (
      id INTEGER PRIMARY KEY,
      ecoId INTEGER NOT NULL REFERENCES ecos,
      documentId INTEGER NOT NULL REFERENCES engDocuments,
      action TEXT NOT NULL DEFAULT 'release' CHECK(action IN ('attach','release')),
      UNIQUE(ecoId, documentId)
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 22;
  `)
}

export function engineeringState(db) {
  return {
    itemRevisions: db.prepare('SELECT * FROM itemRevisions ORDER BY id').all(),
    engDocuments: db.prepare('SELECT * FROM engDocuments ORDER BY id').all(),
    ecrs: db.prepare('SELECT * FROM ecrs ORDER BY id').all(),
    ecos: db.prepare('SELECT * FROM ecos ORDER BY id').all(),
    ecoBomChanges: db.prepare('SELECT * FROM ecoBomChanges ORDER BY id').all(),
    ecoApprovals: db.prepare('SELECT * FROM ecoApprovals ORDER BY id').all(),
    ecoDocuments: db.prepare('SELECT * FROM ecoDocuments ORDER BY id').all()
  }
}

function latestBomForItem(db, entityId, itemId) {
  const row = db.prepare(`SELECT id FROM events WHERE entityId=? AND itemId=? AND type='bom' ORDER BY id DESC LIMIT 1`).get(entityId, itemId)
  if (!row) return { bomId: null, lines: [] }
  const lines = db.prepare('SELECT itemId, qty FROM bomParts WHERE bomId=? ORDER BY itemId').all(row.id)
  return { bomId: row.id, lines }
}

export function engineering(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'ecrCreate') {
    const title = text(cmd.title, 'ECR title')
    const description = text(cmd.description, 'change description')
    const priority = cmd.priority ?? 'medium'
    check(validPriorities.includes(priority), 'Choose low, medium, high or critical priority.')
    const changeClass = cmd.changeClass ?? 'class_1'
    check(validClasses.includes(changeClass), 'Choose Class I or Class II change classification.')
    const reasonCode = cmd.reasonCode ?? 'other'
    check(validReasons.includes(reasonCode), 'Choose a valid change reason code.')
    let itemId = null
    if (cmd.itemId != null && cmd.itemId !== '') {
      itemId = integer(cmd.itemId, 'affected item')
      check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    }
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM ecrs WHERE entityId=?').get(entityId).n
    const ecrNo = text(cmd.ecrNo ?? '', 'ECR number', false) || ('ECR-' + String(nextNum).padStart(4, '0'))
    return db.prepare(`INSERT INTO ecrs(entityId,ecrNo,title,itemId,priority,changeClass,reasonCode,description,status,reviewNotes,ecoId,operator,created,reviewedAt)
      VALUES(?,?,?,?,?,?,?,?,'open','',null,'',?,'')`)
      .run(entityId, ecrNo, title, itemId, priority, changeClass, reasonCode, description, created).lastInsertRowid
  }

  if (type === 'ecrReview') {
    const ecrId = integer(cmd.ecrId, 'ECR')
    const ecr = db.prepare('SELECT * FROM ecrs WHERE id=? AND entityId=?').get(ecrId, entityId)
    check(ecr && ecr.status === 'open', 'Choose an open engineering change request to review.')
    const status = cmd.status
    check(status === 'accepted' || status === 'rejected', 'Choose accepted or rejected.')
    const reviewNotes = text(cmd.reviewNotes, 'review notes')
    db.prepare('UPDATE ecrs SET status=?,reviewNotes=?,reviewedAt=? WHERE id=?').run(status, reviewNotes, created, ecrId)
    return ecrId
  }

  if (type === 'ecoCreate') {
    const title = text(cmd.title, 'ECO title')
    const parentItemId = integer(cmd.parentItemId, 'parent item')
    check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(parentItemId, entityId), 'Unknown parent item for this company.')
    const toRevision = text(cmd.toRevision, 'target revision')
    check(!db.prepare('SELECT 1 FROM itemRevisions WHERE entityId=? AND itemId=? AND revision=? COLLATE NOCASE').get(entityId, parentItemId, toRevision),
      'That revision already exists for this item.')
    let ecrId = null
    if (cmd.ecrId != null && cmd.ecrId !== '') {
      ecrId = integer(cmd.ecrId, 'ECR')
      const ecr = db.prepare('SELECT * FROM ecrs WHERE id=? AND entityId=?').get(ecrId, entityId)
      check(ecr && (ecr.status === 'open' || ecr.status === 'accepted'), 'Choose an open or accepted ECR for this company.')
    }
    const changeClass = cmd.changeClass ?? 'class_1'
    check(validClasses.includes(changeClass), 'Choose Class I or Class II change classification.')
    const effectivityType = cmd.effectivityType ?? 'date'
    check(validEffectivity.includes(effectivityType), 'Choose date or immediate effectivity.')
    const effectiveDate = day(cmd.effectiveDate || created.slice(0, 10))
    const disposition = cmd.disposition ?? 'use_up'
    check(validDispositions.includes(disposition), 'Choose use_up, rework, scrap or none disposition.')
    const reason = text(cmd.reason, 'engineering justification')

    const { bomId: baseBomEventId, lines: curBomLines } = latestBomForItem(db, entityId, parentItemId)
    const curRev = db.prepare("SELECT revision FROM itemRevisions WHERE entityId=? AND itemId=? AND status='released' ORDER BY id DESC LIMIT 1")
      .get(entityId, parentItemId)?.revision ?? ''

    const redlines = Array.isArray(cmd.redlines) ? cmd.redlines : []
    const curQtyByComp = new Map(curBomLines.map(l => [l.itemId, l.qty]))
    const normalizedRedlines = []
    for (const r of redlines) {
      const compId = integer(r?.componentItemId, 'component item')
      check(compId !== parentItemId && db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(compId, entityId),
        'Component item must belong to this company and cannot be the parent.')
      let replId = null
      if (r.action === 'replace') {
        replId = integer(r.replaceWithItemId, 'replacement component')
        check(replId !== parentItemId && db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(replId, entityId),
          'Replacement item must belong to this company and cannot be the parent.')
      }
      normalizedRedlines.push({
        action: r.action,
        componentItemId: compId,
        replaceWithItemId: replId,
        oldQty: curQtyByComp.get(compId) ?? 0,
        newQty: r.action === 'remove' ? 0 : integer(r.newQty, 'component quantity', 1, 1000000),
        notes: text(r.notes ?? '', 'redline notes', false)
      })
    }
    const proposedLines = normalizedRedlines.length ? applyBomRedline(curBomLines, normalizedRedlines) : curBomLines
    const entityItems = db.prepare('SELECT id, sku, name, cost FROM items WHERE entityId=?').all(entityId)
    const impact = bomImpactSummary(curBomLines, proposedLines, entityItems)

    const approverRoles = Array.isArray(cmd.approvers) && cmd.approvers.length
      ? cmd.approvers.map(a => text(a, 'approver role'))
      : (changeClass === 'class_1' ? ['Engineering', 'Quality'] : ['Engineering'])
    check(approverRoles.length >= 1 && approverRoles.length <= 10, 'Configure 1 to 10 approval steps.')

    const docIds = Array.isArray(cmd.documentIds) ? cmd.documentIds : []
    check(new Set(docIds).size === docIds.length, 'Attach each document once.')
    for (const did of docIds) {
      const doc = db.prepare('SELECT id, entityId, status FROM engDocuments WHERE id=? AND entityId=?').get(integer(did, 'document'), entityId)
      check(doc && doc.status !== 'obsolete', 'Attached controlled documents must be non-obsolete in this company.')
    }

    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM ecos WHERE entityId=?').get(entityId).n
    const ecoNo = text(cmd.ecoNo ?? '', 'ECO number', false) || ('ECO-' + String(nextNum).padStart(4, '0'))
    const ecoId = db.prepare(`INSERT INTO ecos(
      entityId,ecoNo,ecrId,title,parentItemId,fromRevision,toRevision,changeClass,effectivityType,effectiveDate,
      disposition,estimatedCostDelta,baseBomEventId,newBomEventId,status,reason,operator,created,approvedAt,implementedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,null,'in_review',?,'',?,'','')`).run(
      entityId, ecoNo, ecrId, title, parentItemId, curRev, toRevision, changeClass, effectivityType, effectiveDate,
      disposition, impact.costDelta, baseBomEventId, reason, created
    ).lastInsertRowid

    if (ecrId !== null) {
      db.prepare("UPDATE ecrs SET status='converted',ecoId=?,reviewedAt=CASE WHEN reviewedAt='' THEN ? ELSE reviewedAt END WHERE id=?")
        .run(ecoId, created, ecrId)
    }
    const insChange = db.prepare('INSERT INTO ecoBomChanges(ecoId,action,componentItemId,replaceWithItemId,oldQty,newQty,notes) VALUES(?,?,?,?,?,?,?)')
    for (const l of normalizedRedlines) {
      insChange.run(ecoId, l.action, l.componentItemId, l.replaceWithItemId, l.oldQty, l.newQty, l.notes)
    }
    const insApp = db.prepare("INSERT INTO ecoApprovals(ecoId,stepOrder,roleName,decision,comments,operator,decidedAt) VALUES(?,?,?,'pending','','','')")
    for (let i = 0; i < approverRoles.length; i++) insApp.run(ecoId, i + 1, approverRoles[i])
    const insDoc = db.prepare("INSERT INTO ecoDocuments(ecoId,documentId,action) VALUES(?,?,'release')")
    for (const did of docIds) insDoc.run(ecoId, did)
    return ecoId
  }

  if (type === 'ecoApprove') {
    const ecoId = integer(cmd.ecoId, 'ECO')
    const eco = db.prepare('SELECT * FROM ecos WHERE id=? AND entityId=?').get(ecoId, entityId)
    check(eco && eco.status === 'in_review', 'Only in-review ECOs can record approval decisions.')
    const pendingSteps = db.prepare("SELECT * FROM ecoApprovals WHERE ecoId=? AND decision='pending' ORDER BY stepOrder").all(ecoId)
    check(pendingSteps.length > 0, 'No pending approval steps remain on this ECO.')
    const stepOrder = cmd.stepOrder != null ? integer(cmd.stepOrder, 'step order') : pendingSteps[0].stepOrder
    const step = pendingSteps.find(s => s.stepOrder === stepOrder)
    check(step, 'Choose a pending approval step on this ECO.')
    const decision = cmd.decision
    check(decision === 'approved' || decision === 'rejected', 'Choose approved or rejected.')
    const comments = text(cmd.comments ?? '', 'approval comments', false)
    db.prepare('UPDATE ecoApprovals SET decision=?,comments=?,decidedAt=? WHERE id=?').run(decision, comments, created, step.id)
    if (decision === 'rejected') {
      db.prepare("UPDATE ecos SET status='rejected' WHERE id=?").run(ecoId)
    } else {
      const rem = db.prepare("SELECT count(*) AS n FROM ecoApprovals WHERE ecoId=? AND decision='pending'").get(ecoId).n
      if (rem === 0) db.prepare("UPDATE ecos SET status='approved',approvedAt=? WHERE id=?").run(created, ecoId)
    }
    return ecoId
  }

  if (type === 'ecoImplement') {
    const ecoId = integer(cmd.ecoId, 'ECO')
    const eco = db.prepare('SELECT * FROM ecos WHERE id=? AND entityId=?').get(ecoId, entityId)
    check(eco && eco.status === 'approved', 'Only fully approved ECOs can be implemented.')
    check(!db.prepare('SELECT 1 FROM itemRevisions WHERE entityId=? AND itemId=? AND revision=? COLLATE NOCASE')
      .get(entityId, eco.parentItemId, eco.toRevision), 'Target item revision already exists.')
    const cutoverDate = day(cmd.postingDate ?? created.slice(0, 10))
    const changes = db.prepare('SELECT * FROM ecoBomChanges WHERE ecoId=? ORDER BY id').all(ecoId)
    const { bomId: curBomId, lines: curBomLines } = latestBomForItem(db, entityId, eco.parentItemId)

    let newBomEventId = curBomId
    if (changes.length > 0) {
      const nextLines = applyBomRedline(curBomLines, changes)
      check(nextLines.length >= 1 && nextLines.length <= 100, 'Implemented BOM must keep 1 to 100 components.')
      newBomEventId = production(db, {
        entityId,
        type: 'bom',
        itemId: eco.parentItemId,
        lines: nextLines,
        reason: `${eco.ecoNo} Rev ${eco.toRevision}: ${eco.title}`,
        postingDate: cutoverDate
      }, journal)
    }

    db.prepare("UPDATE itemRevisions SET status='superseded' WHERE entityId=? AND itemId=? AND status='released'")
      .run(entityId, eco.parentItemId)
    db.prepare(`INSERT INTO itemRevisions(entityId,itemId,revision,status,effectiveDate,bomEventId,ecoId,notes,operator,created)
      VALUES(?,?,?,'released',?,?,?,?,'',?)`)
      .run(entityId, eco.parentItemId, eco.toRevision, eco.effectiveDate, newBomEventId, ecoId, eco.title, created)

    for (const link of db.prepare('SELECT * FROM ecoDocuments WHERE ecoId=?').all(ecoId)) {
      const doc = db.prepare('SELECT * FROM engDocuments WHERE id=?').get(link.documentId)
      if (!doc || doc.status === 'obsolete') continue
      db.prepare("UPDATE engDocuments SET status='obsolete' WHERE entityId=? AND docNo=? COLLATE NOCASE AND status='released' AND id<>?")
        .run(entityId, doc.docNo, doc.id)
      db.prepare("UPDATE engDocuments SET status='released',effectiveDate=?,ecoId=? WHERE id=?")
        .run(eco.effectiveDate, ecoId, doc.id)
    }

    db.prepare("UPDATE ecos SET status='implemented',newBomEventId=?,implementedAt=? WHERE id=?")
      .run(newBomEventId, created, ecoId)
    return ecoId
  }

  if (type === 'ecoCancel') {
    const ecoId = integer(cmd.ecoId, 'ECO')
    const eco = db.prepare('SELECT * FROM ecos WHERE id=? AND entityId=?').get(ecoId, entityId)
    check(eco && ['draft', 'in_review', 'approved'].includes(eco.status), 'Implemented, rejected or cancelled ECOs cannot be cancelled.')
    const reason = text(cmd.reason, 'cancellation reason')
    db.prepare("UPDATE ecos SET status='cancelled',reason=? WHERE id=?").run(reason, ecoId)
    return ecoId
  }

  if (type === 'docSave') {
    const title = text(cmd.title, 'document title')
    const revision = text(cmd.revision, 'document revision')
    const docType = cmd.docType ?? 'drawing'
    check(validDocTypes.includes(docType), 'Choose drawing, spec, sop, cad or datasheet.')
    const status = cmd.status ?? 'draft'
    check(['draft', 'in_review', 'released'].includes(status), 'Choose draft, in_review or released status.')
    const effectiveDate = cmd.effectiveDate ? day(cmd.effectiveDate) : (status === 'released' ? created.slice(0, 10) : '')
    let itemId = null
    if (cmd.itemId != null && cmd.itemId !== '') {
      itemId = integer(cmd.itemId, 'linked item')
      check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    }
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM engDocuments WHERE entityId=?').get(entityId).n
    const docNo = text(cmd.docNo ?? '', 'document number', false) || ('DOC-' + String(nextNum).padStart(4, '0'))
    if (status === 'released') {
      db.prepare("UPDATE engDocuments SET status='obsolete' WHERE entityId=? AND docNo=? COLLATE NOCASE AND status='released'")
        .run(entityId, docNo)
    }
    return db.prepare(`INSERT INTO engDocuments(
      entityId,docNo,revision,docType,title,itemId,ecoId,externalRef,checksum,status,effectiveDate,notes,operator,created)
      VALUES(?,?,?,?,?,?,null,?,?,?,?,?,'',?)`)
      .run(entityId, docNo, revision, docType, title, itemId, text(cmd.externalRef ?? '', 'external ref', false),
        text(cmd.checksum ?? '', 'checksum', false), status, effectiveDate, text(cmd.notes ?? '', 'notes', false), created).lastInsertRowid
  }

  if (type === 'docStatus') {
    const documentId = integer(cmd.documentId, 'controlled document')
    const doc = db.prepare('SELECT * FROM engDocuments WHERE id=? AND entityId=?').get(documentId, entityId)
    check(doc && doc.status !== 'obsolete', 'Obsolete documents cannot change status.')
    const nextStatus = cmd.status
    check(['in_review', 'released', 'obsolete'].includes(nextStatus) && nextStatus !== doc.status,
      'Choose in_review, released or obsolete status.')
    const effDate = nextStatus === 'released' ? day(cmd.effectiveDate || created.slice(0, 10)) : doc.effectiveDate
    if (nextStatus === 'released') {
      db.prepare("UPDATE engDocuments SET status='obsolete' WHERE entityId=? AND docNo=? COLLATE NOCASE AND status='released' AND id<>?")
        .run(entityId, doc.docNo, documentId)
    }
    db.prepare('UPDATE engDocuments SET status=?,effectiveDate=? WHERE id=?').run(nextStatus, effDate, documentId)
    return documentId
  }

  check(false, 'Unknown engineering change management transaction type.')
}

export function verifyEngineering(db, version = ecmSchemaVersion) {
  if (version < ecmSchemaVersion) return

  const relRevDup = db.prepare(`SELECT entityId, itemId FROM itemRevisions WHERE status='released'
    GROUP BY entityId, itemId HAVING count(*) > 1 LIMIT 1`).get()
  if (relRevDup) throw new Error('Item has multiple concurrently released revisions.')

  const relDocDup = db.prepare(`SELECT entityId, docNo FROM engDocuments WHERE status='released'
    GROUP BY entityId, lower(docNo) HAVING count(*) > 1 LIMIT 1`).get()
  if (relDocDup) throw new Error('Controlled document has multiple concurrently released revisions.')

  for (const r of db.prepare('SELECT * FROM itemRevisions').all()) {
    day(r.effectiveDate)
    const it = db.prepare('SELECT entityId FROM items WHERE id=?').get(r.itemId)
    if (!it || it.entityId !== r.entityId) throw new Error('Item revision references a foreign item.')
    if (r.bomEventId != null) {
      const ev = db.prepare('SELECT entityId, type, itemId FROM events WHERE id=?').get(r.bomEventId)
      if (!ev || ev.entityId !== r.entityId || ev.type !== 'bom' || ev.itemId !== r.itemId) {
        throw new Error('Item revision BOM reference is invalid.')
      }
    }
  }

  for (const d of db.prepare('SELECT * FROM engDocuments').all()) {
    if (d.effectiveDate) day(d.effectiveDate)
    if (d.itemId != null && db.prepare('SELECT entityId FROM items WHERE id=?').get(d.itemId)?.entityId !== d.entityId) {
      throw new Error('Controlled document item reference belongs to another company.')
    }
  }

  for (const r of db.prepare('SELECT * FROM ecrs').all()) {
    if (r.itemId != null && db.prepare('SELECT entityId FROM items WHERE id=?').get(r.itemId)?.entityId !== r.entityId) {
      throw new Error('ECR item reference belongs to another company.')
    }
    if (r.status === 'converted') {
      const eco = r.ecoId != null && db.prepare('SELECT entityId, ecrId FROM ecos WHERE id=?').get(r.ecoId)
      if (!eco || eco.entityId !== r.entityId || eco.ecrId !== r.id) {
        throw new Error('Converted ECR does not match its ECO link.')
      }
    }
  }

  for (const o of db.prepare('SELECT * FROM ecos').all()) {
    day(o.effectiveDate)
    if (db.prepare('SELECT entityId FROM items WHERE id=?').get(o.parentItemId)?.entityId !== o.entityId) {
      throw new Error('ECO parent item belongs to another company.')
    }
    const apps = db.prepare('SELECT * FROM ecoApprovals WHERE ecoId=? ORDER BY stepOrder').all(o.id)
    if (!apps.length) throw new Error('ECO has no approval routing steps.')
    if ((o.status === 'approved' || o.status === 'implemented') && apps.some(a => a.decision !== 'approved')) {
      throw new Error('Approved or implemented ECO is missing required sign-offs.')
    }
    if (o.status === 'rejected' && !apps.some(a => a.decision === 'rejected')) {
      throw new Error('Rejected ECO is missing a rejected approval step.')
    }
    for (const c of db.prepare('SELECT * FROM ecoBomChanges WHERE ecoId=?').all(o.id)) {
      if (db.prepare('SELECT entityId FROM items WHERE id=?').get(c.componentItemId)?.entityId !== o.entityId) {
        throw new Error('ECO BOM redline component belongs to another company.')
      }
      if (c.replaceWithItemId != null && db.prepare('SELECT entityId FROM items WHERE id=?').get(c.replaceWithItemId)?.entityId !== o.entityId) {
        throw new Error('ECO replacement component belongs to another company.')
      }
    }
    for (const l of db.prepare('SELECT * FROM ecoDocuments WHERE ecoId=?').all(o.id)) {
      if (db.prepare('SELECT entityId FROM engDocuments WHERE id=?').get(l.documentId)?.entityId !== o.entityId) {
        throw new Error('ECO document link belongs to another company.')
      }
    }
    if (o.status === 'implemented') {
      const rev = db.prepare('SELECT * FROM itemRevisions WHERE ecoId=? AND entityId=? AND itemId=?').get(o.id, o.entityId, o.parentItemId)
      if (!rev || rev.revision.toLowerCase() !== o.toRevision.toLowerCase()) {
        throw new Error('Implemented ECO is missing its item revision record.')
      }
      if (o.newBomEventId != null) {
        const bev = db.prepare('SELECT entityId, type, itemId FROM events WHERE id=?').get(o.newBomEventId)
        if (!bev || bev.entityId !== o.entityId || bev.type !== 'bom' || bev.itemId !== o.parentItemId) {
          throw new Error('Implemented ECO BOM cutover journal link is invalid.')
        }
      }
    }
  }
}
