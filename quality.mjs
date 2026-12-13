import { check, integer, text } from './validation.mjs'
import { location, warehouse } from './warehouse.mjs'

export const qualityTypes = ['qmPlan', 'qmLot', 'qmResult', 'qmDecide', 'qmNcr', 'qmNcrUpdate']
export const qmSchemaVersion = 22

const triggerTypes = ['receiving', 'production', 'rma', 'manual']
const specKinds = ['numeric', 'pass_fail']
const sourceTypes = ['receipt', 'workOrder', 'rma', 'stock']
const decisions = ['accept', 'quarantine', 'scrap']
const severities = ['minor', 'major', 'critical']
const ncrStatuses = ['open', 'investigating', 'action_plan', 'closed']

export function initQuality(db) {
  db.exec(`
    CREATE TABLE qmPlans (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      code TEXT NOT NULL COLLATE NOCASE,
      name TEXT NOT NULL,
      itemId INTEGER REFERENCES items,
      triggerType TEXT NOT NULL CHECK(triggerType IN ('receiving','production','rma','manual')),
      sampleSize INTEGER NOT NULL DEFAULT 1 CHECK(sampleSize BETWEEN 1 AND 1000000),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, code)
    ) STRICT;
    CREATE TABLE qmSpecs (
      id INTEGER PRIMARY KEY,
      planId INTEGER NOT NULL REFERENCES qmPlans,
      seq INTEGER NOT NULL CHECK(seq >= 1),
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('numeric','pass_fail')),
      minVal INTEGER,
      targetVal INTEGER,
      maxVal INTEGER,
      unit TEXT NOT NULL DEFAULT '',
      required INTEGER NOT NULL DEFAULT 1 CHECK(required IN (0,1)),
      coaPrint INTEGER NOT NULL DEFAULT 1 CHECK(coaPrint IN (0,1)),
      UNIQUE(planId, seq)
    ) STRICT;
    CREATE TABLE qmLots (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      lotCode TEXT NOT NULL COLLATE NOCASE,
      planId INTEGER NOT NULL REFERENCES qmPlans,
      itemId INTEGER NOT NULL REFERENCES items,
      sourceType TEXT NOT NULL CHECK(sourceType IN ('receipt','workOrder','rma','stock')),
      sourceEventId INTEGER REFERENCES events,
      supplier TEXT NOT NULL DEFAULT '',
      binId INTEGER NOT NULL REFERENCES bins,
      stockLot TEXT NOT NULL DEFAULT '',
      serial TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 1000000),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','accepted','quarantined','scrapped')),
      decisionNotes TEXT NOT NULL DEFAULT '',
      holdId INTEGER REFERENCES stockHolds,
      scrapEventId INTEGER REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      decidedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, lotCode)
    ) STRICT;
    CREATE INDEX qmLotsEntity ON qmLots(entityId, status, id);
    CREATE TABLE qmResults (
      id INTEGER PRIMARY KEY,
      lotId INTEGER NOT NULL REFERENCES qmLots,
      specId INTEGER NOT NULL REFERENCES qmSpecs,
      measuredVal INTEGER,
      passed INTEGER NOT NULL CHECK(passed IN (0,1)),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(lotId, specId)
    ) STRICT;
    CREATE TABLE qmNcrs (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      ncrCode TEXT NOT NULL COLLATE NOCASE,
      lotId INTEGER REFERENCES qmLots,
      itemId INTEGER REFERENCES items,
      supplier TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL CHECK(severity IN ('minor','major','critical')),
      defectCode TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      rootCause TEXT NOT NULL DEFAULT '',
      containment TEXT NOT NULL DEFAULT '',
      correctiveAction TEXT NOT NULL DEFAULT '',
      assignee TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','action_plan','closed')),
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      closedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, ncrCode)
    ) STRICT;
    CREATE INDEX qmNcrsEntity ON qmNcrs(entityId, status, id);
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = ${qmSchemaVersion};
  `)
}

export function qualityState(db) {
  return {
    qmPlans: db.prepare('SELECT * FROM qmPlans ORDER BY id').all(),
    qmSpecs: db.prepare('SELECT * FROM qmSpecs ORDER BY planId, seq, id').all(),
    qmLots: db.prepare('SELECT * FROM qmLots ORDER BY id').all(),
    qmResults: db.prepare('SELECT * FROM qmResults ORDER BY id').all(),
    qmNcrs: db.prepare('SELECT * FROM qmNcrs ORDER BY id').all()
  }
}

function numericBound(value, label) {
  if (value === undefined || value === null || value === '') return null
  return integer(value, label, -1000000000, 1000000000)
}

function numericPasses(spec, val) {
  return (spec.minVal === null || val >= spec.minVal) && (spec.maxVal === null || val <= spec.maxVal)
}

function validateSpec(entry, index) {
  check(entry && typeof entry === 'object' && !Array.isArray(entry), 'Enter valid inspection characteristic details.')
  const name = text(entry.name, `characteristic ${index + 1} name`)
  const kind = entry.kind ?? 'numeric'
  check(specKinds.includes(kind), 'Choose numeric or pass/fail for each characteristic.')
  const unit = text(entry.unit ?? '', `characteristic ${index + 1} unit`, false)
  const required = entry.required === undefined ? 1 : (entry.required ? 1 : 0)
  const coaPrint = entry.coaPrint === undefined ? 1 : (entry.coaPrint ? 1 : 0)
  if (kind === 'pass_fail') {
    check(entry.minVal == null && entry.targetVal == null && entry.maxVal == null,
      'Pass/fail characteristics cannot have numeric limits.')
    return { seq: index + 1, name, kind, minVal: null, targetVal: null, maxVal: null, unit, required, coaPrint }
  }
  const minVal = numericBound(entry.minVal, `${name} minimum`)
  const targetVal = numericBound(entry.targetVal, `${name} target`)
  const maxVal = numericBound(entry.maxVal, `${name} maximum`)
  check(minVal !== null || maxVal !== null, `Enter at least a minimum or maximum limit for ${name}.`)
  if (minVal !== null && maxVal !== null) {
    check(minVal <= maxVal, `Minimum cannot exceed maximum for ${name}.`)
  }
  if (targetVal !== null) {
    if (minVal !== null) check(targetVal >= minVal, `Target must be at least the minimum for ${name}.`)
    if (maxVal !== null) check(targetVal <= maxVal, `Target cannot exceed the maximum for ${name}.`)
  }
  return { seq: index + 1, name, kind, minVal, targetVal, maxVal, unit, required, coaPrint }
}

export function verifyQuality(db, version = qmSchemaVersion) {
  if (version < qmSchemaVersion) return

  for (const p of db.prepare('SELECT * FROM qmPlans').all()) {
    if (p.itemId !== null) {
      const item = db.prepare('SELECT entityId FROM items WHERE id=?').get(p.itemId)
      if (!item || item.entityId !== p.entityId) throw new Error('Inspection plan item does not belong to its company.')
    }
    const specs = db.prepare('SELECT * FROM qmSpecs WHERE planId=? ORDER BY seq').all(p.id)
    if (!specs.length) throw new Error('Inspection plan has no characteristics.')
    for (const s of specs) {
      if (s.kind === 'pass_fail') {
        if (s.minVal !== null || s.targetVal !== null || s.maxVal !== null) {
          throw new Error('Pass/fail inspection characteristic contains numeric limits.')
        }
      } else {
        if ((s.minVal === null && s.maxVal === null) ||
            (s.minVal !== null && s.maxVal !== null && s.minVal > s.maxVal) ||
            (s.targetVal !== null && ((s.minVal !== null && s.targetVal < s.minVal) || (s.maxVal !== null && s.targetVal > s.maxVal)))) {
          throw new Error('Numeric inspection limits are invalid.')
        }
      }
    }
  }

  for (const lot of db.prepare('SELECT * FROM qmLots').all()) {
    const plan = db.prepare('SELECT * FROM qmPlans WHERE id=?').get(lot.planId)
    const item = db.prepare('SELECT entityId FROM items WHERE id=?').get(lot.itemId)
    const bin = db.prepare('SELECT entityId FROM bins WHERE id=?').get(lot.binId)
    if (!plan || plan.entityId !== lot.entityId || !item || item.entityId !== lot.entityId || !bin || bin.entityId !== lot.entityId) {
      throw new Error('Inspection lot references are invalid for its company.')
    }
    if (plan.itemId !== null && plan.itemId !== lot.itemId) {
      throw new Error('Inspection lot item does not match the inspection plan item.')
    }
    if (lot.sourceEventId !== null) {
      const ev = db.prepare('SELECT * FROM events WHERE id=?').get(lot.sourceEventId)
      if (!ev || ev.entityId !== lot.entityId || ev.itemId !== lot.itemId) {
        throw new Error('Inspection lot source event link is invalid.')
      }
    }
    const specs = db.prepare('SELECT * FROM qmSpecs WHERE planId=?').all(lot.planId)
    const specMap = new Map(specs.map(s => [s.id, s]))
    const results = db.prepare('SELECT * FROM qmResults WHERE lotId=?').all(lot.id)
    const resMap = new Map(results.map(r => [r.specId, r]))
    for (const r of results) {
      const spec = specMap.get(r.specId)
      if (!spec) throw new Error('Inspection result references a characteristic from another plan.')
      if (spec.kind === 'pass_fail' && r.measuredVal !== null) {
        throw new Error('Pass/fail inspection result has a numeric measurement.')
      }
      if (spec.kind === 'numeric' && (r.measuredVal === null || r.passed !== (numericPasses(spec, r.measuredVal) ? 1 : 0))) {
        throw new Error('Numeric inspection result pass/fail status does not match limits.')
      }
    }
    if (lot.status === 'open') {
      if (lot.holdId !== null || lot.scrapEventId !== null || lot.decidedAt !== '') {
        throw new Error('Open inspection lot has unexpected decision references.')
      }
    } else if (lot.status === 'accepted') {
      if (lot.holdId !== null || lot.scrapEventId !== null || !lot.decidedAt ||
          specs.some(s => s.required && resMap.get(s.id)?.passed !== 1)) {
        throw new Error('Accepted inspection lot is missing required passing test results.')
      }
    } else if (lot.status === 'quarantined') {
      const h = lot.holdId !== null && db.prepare('SELECT * FROM stockHolds WHERE id=?').get(lot.holdId)
      if (!h || h.entityId !== lot.entityId || h.action !== 'hold' || h.itemId !== lot.itemId ||
          h.binId !== lot.binId || h.lot !== lot.stockLot || h.serial !== lot.serial || h.qty !== lot.qty) {
        throw new Error('Quarantined inspection lot hold link is inconsistent.')
      }
    } else if (lot.status === 'scrapped') {
      const ev = lot.scrapEventId !== null && db.prepare('SELECT * FROM events WHERE id=?').get(lot.scrapEventId)
      if (!ev || ev.entityId !== lot.entityId || ev.type !== 'scrap' || ev.itemId !== lot.itemId ||
          ev.lot !== lot.stockLot || ev.qty !== lot.qty) {
        throw new Error('Scrapped inspection lot event link is inconsistent.')
      }
    }
  }

  for (const n of db.prepare('SELECT * FROM qmNcrs').all()) {
    if (n.lotId !== null) {
      const lot = db.prepare('SELECT entityId,itemId FROM qmLots WHERE id=?').get(n.lotId)
      if (!lot || lot.entityId !== n.entityId) throw new Error('NCR inspection lot does not belong to its company.')
      if (n.itemId !== null && n.itemId !== lot.itemId) throw new Error('NCR item does not match linked inspection lot.')
    }
    if (n.itemId !== null) {
      const item = db.prepare('SELECT entityId FROM items WHERE id=?').get(n.itemId)
      if (!item || item.entityId !== n.entityId) throw new Error('NCR item does not belong to its company.')
    }
    if (n.status === 'closed' && (!n.rootCause.trim() || !n.correctiveAction.trim() || !n.closedAt)) {
      throw new Error('Closed NCR is missing root cause or corrective action.')
    }
  }
}

function nextCode(db, table, prefix) {
  const n = db.prepare(`SELECT coalesce(max(id), 0) + 1 AS n FROM ${table}`).get().n
  return prefix + '-' + String(n).padStart(4, '0')
}

export function quality(db, cmd, journal) {
  const { type, entityId } = cmd
  const created = new Date().toISOString()

  if (type === 'qmPlan') {
    const name = text(cmd.name, 'plan name')
    const triggerType = cmd.triggerType ?? 'receiving'
    check(triggerTypes.includes(triggerType), 'Choose receiving, production, rma or manual trigger.')
    const sampleSize = integer(cmd.sampleSize ?? 1, 'sample size', 1, 1000000)
    const active = cmd.active === undefined ? 1 : (cmd.active ? 1 : 0)
    const notes = text(cmd.notes ?? '', 'notes', false)
    const itemId = cmd.itemId !== undefined && cmd.itemId !== null && cmd.itemId !== '' ? integer(cmd.itemId, 'item') : null
    if (itemId !== null) {
      check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    }

    if (cmd.planId !== undefined && cmd.planId !== null && cmd.planId !== '') {
      const planId = integer(cmd.planId, 'inspection plan')
      const existing = db.prepare('SELECT * FROM qmPlans WHERE id=? AND entityId=?').get(planId, entityId)
      check(existing, 'Unknown inspection plan for this company.')
      const hasLots = Boolean(db.prepare('SELECT 1 FROM qmLots WHERE planId=? LIMIT 1').get(planId))
      if (cmd.specs !== undefined) {
        check(!hasLots, 'This inspection plan already has inspection lots. Create a new plan revision instead.')
        check(existing.itemId === itemId, 'Create a new plan to change the linked item.')
        check(Array.isArray(cmd.specs) && cmd.specs.length >= 1 && cmd.specs.length <= 30, 'Add 1 to 30 characteristics.')
        const specs = cmd.specs.map(validateSpec)
        db.prepare('UPDATE qmPlans SET name=?,triggerType=?,sampleSize=?,active=?,notes=? WHERE id=?')
          .run(name, triggerType, sampleSize, active, notes, planId)
        db.prepare('DELETE FROM qmSpecs WHERE planId=?').run(planId)
        const ins = db.prepare(`INSERT INTO qmSpecs(planId,seq,name,kind,minVal,targetVal,maxVal,unit,required,coaPrint)
          VALUES(?,?,?,?,?,?,?,?,?,?)`)
        for (const s of specs) ins.run(planId, s.seq, s.name, s.kind, s.minVal, s.targetVal, s.maxVal, s.unit, s.required, s.coaPrint)
      } else {
        check(existing.itemId === itemId, 'Create a new plan to change the linked item.')
        db.prepare('UPDATE qmPlans SET name=?,triggerType=?,sampleSize=?,active=?,notes=? WHERE id=?')
          .run(name, triggerType, sampleSize, active, notes, planId)
      }
      return planId
    }

    const code = text(cmd.code ?? '', 'plan code', false) || nextCode(db, 'qmPlans', 'QP')
    check(Array.isArray(cmd.specs) && cmd.specs.length >= 1 && cmd.specs.length <= 30, 'Add 1 to 30 inspection characteristics.')
    const specs = cmd.specs.map(validateSpec)
    const planId = db.prepare(`INSERT INTO qmPlans(entityId,code,name,itemId,triggerType,sampleSize,active,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,'',?)`).run(entityId, code, name, itemId, triggerType, sampleSize, active, notes, created).lastInsertRowid
    const ins = db.prepare(`INSERT INTO qmSpecs(planId,seq,name,kind,minVal,targetVal,maxVal,unit,required,coaPrint)
      VALUES(?,?,?,?,?,?,?,?,?,?)`)
    for (const s of specs) ins.run(planId, s.seq, s.name, s.kind, s.minVal, s.targetVal, s.maxVal, s.unit, s.required, s.coaPrint)
    return planId
  }

  if (type === 'qmLot') {
    const planId = integer(cmd.planId, 'inspection plan')
    const plan = db.prepare('SELECT * FROM qmPlans WHERE id=? AND entityId=?').get(planId, entityId)
    check(plan, 'Unknown inspection plan for this company.')
    check(plan.active, 'Activate this inspection plan before creating inspection lots.')
    const itemId = integer(cmd.itemId ?? plan.itemId, 'item')
    const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(itemId, entityId)
    check(item, 'Unknown item for this company.')
    check(plan.itemId === null || plan.itemId === itemId, 'Selected item does not match this inspection plan.')
    const sourceType = cmd.sourceType ?? 'stock'
    check(sourceTypes.includes(sourceType), 'Choose receipt, work order, RMA or stock source.')
    const sourceEventId = cmd.sourceEventId !== undefined && cmd.sourceEventId !== null && cmd.sourceEventId !== ''
      ? integer(cmd.sourceEventId, 'source transaction') : null
    let defaultSupplier = item.supplier
    if (sourceEventId !== null) {
      check(sourceType !== 'stock', 'Choose receipt, work order or RMA when linking a source transaction.')
      const ev = db.prepare('SELECT * FROM events WHERE id=? AND entityId=?').get(sourceEventId, entityId)
      check(ev && ev.itemId === itemId, 'Source transaction must belong to this company and item.')
      if (sourceType === 'receipt') check(ev.type === 'receive', 'Source transaction must be a purchase receipt.')
      else if (sourceType === 'workOrder') check(['workOrder', 'finishWork'].includes(ev.type), 'Source transaction must be a work order entry.')
      else if (sourceType === 'rma') check(ev.type === 'return', 'Source transaction must be a return event.')
      if (ev.party) defaultSupplier = ev.party
    }
    const qty = integer(cmd.qty, 'inspection quantity', 1, 1000000)
    const stockLot = text(cmd.stockLot ?? '', 'stock lot', false)
    const at = location(db, item, cmd, stockLot, qty)
    const supplier = text(cmd.supplier ?? defaultSupplier, 'supplier or source party', false)
    const lotCode = text(cmd.lotCode ?? '', 'inspection lot code', false) || nextCode(db, 'qmLots', 'QL')
    return db.prepare(`INSERT INTO qmLots(entityId,lotCode,planId,itemId,sourceType,sourceEventId,supplier,binId,stockLot,serial,qty,status,decisionNotes,holdId,scrapEventId,operator,created,decidedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'open','',null,null,'',?,'')`)
      .run(entityId, lotCode, planId, itemId, sourceType, sourceEventId, supplier, at.binId, at.lot, at.serial, qty, created).lastInsertRowid
  }

  if (type === 'qmResult') {
    const lotId = integer(cmd.lotId, 'inspection lot')
    const lot = db.prepare('SELECT * FROM qmLots WHERE id=? AND entityId=?').get(lotId, entityId)
    check(lot, 'Unknown inspection lot for this company.')
    check(lot.status === 'open', 'Usage decision has already been recorded for this inspection lot.')
    check(Array.isArray(cmd.results) && cmd.results.length >= 1 && cmd.results.length <= 30, 'Enter 1 to 30 characteristic results.')
    const specs = new Map(db.prepare('SELECT * FROM qmSpecs WHERE planId=?').all(lot.planId).map(s => [s.id, s]))
    const seen = new Set()
    const upsert = db.prepare(`INSERT INTO qmResults(lotId,specId,measuredVal,passed,notes,operator,created)
      VALUES(?,?,?,?,?,'',?) ON CONFLICT(lotId,specId) DO UPDATE SET
      measuredVal=excluded.measuredVal, passed=excluded.passed, notes=excluded.notes, operator='', created=excluded.created`)
    for (const entry of cmd.results) {
      check(entry && typeof entry === 'object' && !Array.isArray(entry), 'Enter valid test result rows.')
      const specId = integer(entry.specId, 'characteristic')
      check(!seen.has(specId), 'List each characteristic at most once.')
      seen.add(specId)
      const spec = specs.get(specId)
      check(spec, 'Characteristic does not belong to this inspection lot plan.')
      const notes = text(entry.notes ?? '', 'result notes', false)
      let measuredVal = null, passed = 0
      if (spec.kind === 'numeric') {
        measuredVal = numericBound(entry.measuredVal, `${spec.name} measurement`)
        check(measuredVal !== null, `Enter a measurement for ${spec.name}.`)
        passed = numericPasses(spec, measuredVal) ? 1 : 0
      } else {
        check(typeof entry.passed === 'boolean', `Choose pass or fail for ${spec.name}.`)
        passed = entry.passed ? 1 : 0
      }
      upsert.run(lotId, specId, measuredVal, passed, notes, created)
    }
    return lotId
  }

  if (type === 'qmDecide') {
    const lotId = integer(cmd.lotId, 'inspection lot')
    const lot = db.prepare('SELECT * FROM qmLots WHERE id=? AND entityId=?').get(lotId, entityId)
    check(lot, 'Unknown inspection lot for this company.')
    check(lot.status === 'open', 'Usage decision has already been recorded for this inspection lot.')
    const decision = cmd.decision
    check(decisions.includes(decision), 'Choose accept, quarantine or scrap.')
    const reason = text(cmd.reason, 'decision notes')
    const specs = db.prepare('SELECT * FROM qmSpecs WHERE planId=? ORDER BY seq').all(lot.planId)
    const resMap = new Map(db.prepare('SELECT * FROM qmResults WHERE lotId=?').all(lotId).map(r => [r.specId, r]))
    for (const spec of specs) {
      if (spec.required) {
        check(resMap.has(spec.id), `Record a test result for required characteristic ${spec.name} first.`)
      }
    }
    if (decision === 'accept') {
      const failed = specs.find(s => s.required && resMap.get(s.id)?.passed !== 1)
      check(!failed, `Cannot accept lot while required characteristic ${failed?.name} failed. Quarantine or scrap instead.`)
      db.prepare("UPDATE qmLots SET status='accepted', decisionNotes=?, decidedAt=? WHERE id=?")
        .run(reason, created, lotId)
      return lotId
    }
    if (decision === 'quarantine') {
      const holdId = warehouse(db, {
        type: 'stockHold',
        entityId,
        itemId: lot.itemId,
        binId: lot.binId,
        lot: lot.stockLot,
        serial: lot.serial,
        action: 'hold',
        qty: lot.qty,
        code: 'qc',
        reason: `${lot.lotCode}: ${reason}`
      }, journal)
      db.prepare("UPDATE qmLots SET status='quarantined', decisionNotes=?, holdId=?, decidedAt=? WHERE id=?")
        .run(reason, holdId, created, lotId)
      return lotId
    }
    const scrapEventId = warehouse(db, {
      type: 'scrap',
      entityId,
      itemId: lot.itemId,
      binId: lot.binId,
      lot: lot.stockLot,
      serial: lot.serial,
      qty: lot.qty,
      code: 'qc',
      reason: `${lot.lotCode}: ${reason}`,
      person: text(cmd.person ?? '', 'person', false)
    }, journal)
    db.prepare("UPDATE qmLots SET status='scrapped', decisionNotes=?, scrapEventId=?, decidedAt=? WHERE id=?")
      .run(reason, scrapEventId, created, lotId)
    return lotId
  }

  if (type === 'qmNcr') {
    const lotId = cmd.lotId !== undefined && cmd.lotId !== null && cmd.lotId !== '' ? integer(cmd.lotId, 'inspection lot') : null
    const lot = lotId !== null ? db.prepare('SELECT * FROM qmLots WHERE id=? AND entityId=?').get(lotId, entityId) : null
    check(lotId === null || lot, 'Unknown inspection lot for this company.')
    const rawItemId = cmd.itemId !== undefined && cmd.itemId !== null && cmd.itemId !== '' ? integer(cmd.itemId, 'item') : null
    if (lot && rawItemId !== null) check(lot.itemId === rawItemId, 'NCR item must match the linked inspection lot.')
    const itemId = lot ? lot.itemId : rawItemId
    if (itemId !== null) {
      check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    }
    const severity = cmd.severity ?? 'major'
    check(severities.includes(severity), 'Choose minor, major or critical severity.')
    const ncrCode = text(cmd.ncrCode ?? '', 'NCR code', false) || nextCode(db, 'qmNcrs', 'NCR')
    const supplier = text(cmd.supplier ?? (lot?.supplier || ''), 'supplier', false)
    const defectCode = text(cmd.defectCode ?? '', 'defect code', false)
    const summary = text(cmd.summary, 'non-conformance summary')
    const rootCause = text(cmd.rootCause ?? '', 'root cause', false)
    const containment = text(cmd.containment ?? '', 'containment action', false)
    const correctiveAction = text(cmd.correctiveAction ?? '', 'corrective action', false)
    const assignee = text(cmd.assignee ?? '', 'assignee', false)
    return db.prepare(`INSERT INTO qmNcrs(entityId,ncrCode,lotId,itemId,supplier,severity,defectCode,summary,rootCause,containment,correctiveAction,assignee,status,operator,created,closedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'open','',?,'')`)
      .run(entityId, ncrCode, lotId, itemId, supplier, severity, defectCode, summary, rootCause, containment, correctiveAction, assignee, created).lastInsertRowid
  }

  if (type === 'qmNcrUpdate') {
    const ncrId = integer(cmd.ncrId, 'NCR')
    const ncr = db.prepare('SELECT * FROM qmNcrs WHERE id=? AND entityId=?').get(ncrId, entityId)
    check(ncr, 'Unknown NCR for this company.')
    check(ncr.status !== 'closed', 'Closed NCRs cannot be modified.')
    const status = cmd.status ?? ncr.status
    check(ncrStatuses.includes(status), 'Choose open, investigating, action_plan or closed.')
    const severity = cmd.severity ?? ncr.severity
    check(severities.includes(severity), 'Choose minor, major or critical severity.')
    const defectCode = text(cmd.defectCode ?? ncr.defectCode, 'defect code', false)
    const rootCause = text(cmd.rootCause ?? ncr.rootCause, 'root cause', false)
    const containment = text(cmd.containment ?? ncr.containment, 'containment action', false)
    const correctiveAction = text(cmd.correctiveAction ?? ncr.correctiveAction, 'corrective action', false)
    const assignee = text(cmd.assignee ?? ncr.assignee, 'assignee', false)
    if (status === 'closed') {
      check(rootCause.length > 0 && correctiveAction.length > 0,
        'Enter both root cause and corrective action before closing an NCR.')
    }
    const closedAt = status === 'closed' ? created : ''
    db.prepare(`UPDATE qmNcrs SET severity=?,defectCode=?,rootCause=?,containment=?,correctiveAction=?,assignee=?,status=?,closedAt=? WHERE id=?`)
      .run(severity, defectCode, rootCause, containment, correctiveAction, assignee, status, closedAt, ncrId)
    return ncrId
  }

  check(false, 'Unsupported quality transaction.')
}
