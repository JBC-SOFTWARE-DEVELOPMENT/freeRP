import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'
import { production } from './production.mjs'
import { monthSeq, statisticalForecast } from './web/planning.js'

export const planningTypes = [
  'forecastCreate',
  'forecastGenerate',
  'forecastOverride',
  'forecastPublish',
  'planOrderCreate',
  'planOrderFirm',
  'planOrderConvert',
  'planOrderCancel'
]

export const planSchemaVersion = 22

const validMethods = ['moving_avg', 'weighted_avg', 'exp_smooth', 'linear_trend', 'best_fit']
const validConsumption = ['period', 'none']

function checkMonth(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d$/.test(value), 'Enter a valid calendar month (YYYY-MM).')
  const m = Number(value.slice(5, 7))
  check(m >= 1 && m <= 12, 'Enter a valid calendar month (YYYY-MM).')
  return value
}

function addDays(isoDate, deltaDays) {
  const d = new Date(Date.parse(day(isoDate) + 'T00:00:00Z') + deltaDays * 86400000)
  return d.toISOString().slice(0, 10)
}

export function initPlanning(db) {
  db.exec(`
    CREATE TABLE forecastPlans (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      planCode TEXT NOT NULL COLLATE NOCASE,
      name TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'best_fit' CHECK(method IN ('moving_avg','weighted_avg','exp_smooth','linear_trend','best_fit')),
      startMonth TEXT NOT NULL,
      horizonMonths INTEGER NOT NULL CHECK(horizonMonths BETWEEN 1 AND 24),
      consumptionMode TEXT NOT NULL DEFAULT 'period' CHECK(consumptionMode IN ('period','none')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','archived')),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, planCode)
    ) STRICT;
    CREATE TABLE forecastLines (
      id INTEGER PRIMARY KEY,
      planId INTEGER NOT NULL REFERENCES forecastPlans,
      itemId INTEGER NOT NULL REFERENCES items,
      period TEXT NOT NULL,
      statQty INTEGER NOT NULL DEFAULT 0 CHECK(statQty >= 0),
      overrideQty INTEGER CHECK(overrideQty IS NULL OR overrideQty >= 0),
      effectiveQty INTEGER NOT NULL CHECK(effectiveQty >= 0),
      modelUsed TEXT NOT NULL DEFAULT '',
      mad INTEGER NOT NULL DEFAULT 0 CHECK(mad >= 0),
      mapeBps INTEGER NOT NULL DEFAULT 0 CHECK(mapeBps >= 0),
      notes TEXT NOT NULL DEFAULT '',
      UNIQUE(planId, itemId, period)
    ) STRICT;
    CREATE TABLE planningParams (
      entityId INTEGER NOT NULL REFERENCES entities,
      itemId INTEGER NOT NULL REFERENCES items,
      safetyStock INTEGER NOT NULL DEFAULT 0 CHECK(safetyStock >= 0),
      lotPolicy TEXT NOT NULL DEFAULT 'lot_for_lot' CHECK(lotPolicy IN ('lot_for_lot','fixed_qty','min_max')),
      fixedLotQty INTEGER NOT NULL DEFAULT 1 CHECK(fixedLotQty >= 1),
      planningFenceDays INTEGER NOT NULL DEFAULT 0 CHECK(planningFenceDays >= 0),
      operator TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL,
      PRIMARY KEY(entityId, itemId)
    ) STRICT;
    CREATE TABLE plannedOrders (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      planNo TEXT NOT NULL COLLATE NOCASE,
      planId INTEGER REFERENCES forecastPlans,
      itemId INTEGER NOT NULL REFERENCES items,
      orderKind TEXT NOT NULL CHECK(orderKind IN ('purchase','work')),
      period TEXT NOT NULL,
      releaseDate TEXT NOT NULL,
      dueDate TEXT NOT NULL,
      qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 1000000),
      department TEXT NOT NULL DEFAULT '',
      project TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','firmed','converted','cancelled')),
      targetOrderId INTEGER REFERENCES orders,
      targetWorkEventId INTEGER REFERENCES events,
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      convertedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, planNo)
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 22;
  `)
}

export function planningState(db) {
  return {
    forecastPlans: db.prepare('SELECT * FROM forecastPlans ORDER BY id').all(),
    forecastLines: db.prepare('SELECT * FROM forecastLines ORDER BY id').all(),
    planningParams: db.prepare('SELECT * FROM planningParams ORDER BY entityId, itemId').all(),
    plannedOrders: db.prepare('SELECT * FROM plannedOrders ORDER BY id').all()
  }
}

function itemHistorySeries(db, entityId, itemId, beforeMonth) {
  const rows = db.prepare(`SELECT e.type, e.qty, e.postingDate, e.sourceId,
    EXISTS(SELECT 1 FROM events u WHERE u.sourceId=e.id AND u.type='unship') AS unshipped
    FROM events e WHERE e.entityId=? AND e.itemId=? AND substr(e.postingDate,1,7)<? ORDER BY e.postingDate, e.id`)
    .all(entityId, itemId, beforeMonth)
  const monthly = new Map()
  for (const r of rows) {
    const p = r.postingDate.slice(0, 7)
    if (r.type === 'sale' || (r.type === 'ship' && !r.unshipped)) {
      monthly.set(p, (monthly.get(p) ?? 0) + r.qty)
    } else if ((r.type === 'return' || r.type === 'credit') && r.sourceId) {
      const src = db.prepare('SELECT type FROM events WHERE id=?').get(r.sourceId)
      if (src && (src.type === 'sale' || src.type === 'invoice')) {
        monthly.set(p, Math.max(0, (monthly.get(p) ?? 0) - r.qty))
      }
    }
  }
  if (!monthly.size) return []
  const sortedPeriods = [...monthly.keys()].sort()
  const first = sortedPeriods[0]
  const last = sortedPeriods[sortedPeriods.length - 1]
  const span = (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
    (Number(last.slice(5, 7)) - Number(first.slice(5, 7))) + 1
  const densePeriods = monthSeq(first, Math.min(24, span))
  return densePeriods.map(p => monthly.get(p) ?? 0)
}

export function planning(db, cmd, journal, record) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'forecastCreate') {
    const name = text(cmd.name, 'plan name')
    const method = cmd.method ?? 'best_fit'
    check(validMethods.includes(method), 'Choose a supported forecasting method.')
    const startMonth = checkMonth(cmd.startMonth ?? created.slice(0, 7))
    const horizonMonths = integer(cmd.horizonMonths ?? 6, 'horizon months', 1, 24)
    const consumptionMode = cmd.consumptionMode ?? 'period'
    check(validConsumption.includes(consumptionMode), 'Choose period or none consumption mode.')
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM forecastPlans WHERE entityId=?').get(entityId).n
    const planCode = text(cmd.planCode ?? '', 'plan code', false) || ('FC-' + String(nextNum).padStart(4, '0'))
    const planId = db.prepare(`INSERT INTO forecastPlans(
      entityId,planCode,name,method,startMonth,horizonMonths,consumptionMode,status,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,'draft',?,'',?)`)
      .run(entityId, planCode, name, method, startMonth, horizonMonths, consumptionMode,
        text(cmd.notes ?? '', 'notes', false), created).lastInsertRowid

    if (Array.isArray(cmd.lines)) {
      const periods = new Set(monthSeq(startMonth, horizonMonths))
      const insLine = db.prepare(`INSERT INTO forecastLines(
        planId,itemId,period,statQty,overrideQty,effectiveQty,modelUsed,mad,mapeBps,notes)
        VALUES(?,?,?,?,null,?,?,?,?,?)`)
      for (const l of cmd.lines) {
        const itemId = integer(l?.itemId, 'item')
        check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
        const period = checkMonth(l.period)
        check(periods.has(period), 'Forecast line period falls outside plan horizon.')
        const q = integer(l.qty, 'forecast quantity', 0, 10000000)
        insLine.run(planId, itemId, period, q, q, method, 0, 0, text(l.notes ?? '', 'notes', false))
      }
    }
    return planId
  }

  if (type === 'forecastGenerate') {
    const planId = integer(cmd.planId, 'forecast plan')
    const plan = db.prepare('SELECT * FROM forecastPlans WHERE id=? AND entityId=?').get(planId, entityId)
    check(plan && plan.status !== 'archived', 'Archived plans cannot regenerate forecasts.')
    const periods = monthSeq(plan.startMonth, plan.horizonMonths)
    const method = cmd.method ?? plan.method
    check(validMethods.includes(method), 'Choose a supported forecasting method.')
    const overwrite = Boolean(cmd.overwriteOverrides)

    let targetItems
    if (Array.isArray(cmd.itemIds) && cmd.itemIds.length) {
      targetItems = cmd.itemIds.map(id => {
        const iid = integer(id, 'item')
        check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(iid, entityId), 'Unknown item for this company.')
        return iid
      })
    } else {
      targetItems = db.prepare('SELECT id FROM items WHERE entityId=? ORDER BY id').all(entityId).map(r => r.id)
    }
    check(targetItems.length > 0, 'Create at least one item before generating a forecast.')

    const upsert = db.prepare(`INSERT INTO forecastLines(
      planId,itemId,period,statQty,overrideQty,effectiveQty,modelUsed,mad,mapeBps,notes)
      VALUES(?,?,?,?,null,?,?,?,?,'')
      ON CONFLICT(planId,itemId,period) DO UPDATE SET
        statQty=excluded.statQty,
        overrideQty=CASE WHEN ? THEN NULL ELSE forecastLines.overrideQty END,
        effectiveQty=CASE WHEN ? OR forecastLines.overrideQty IS NULL THEN excluded.statQty ELSE forecastLines.overrideQty END,
        modelUsed=excluded.modelUsed,
        mad=excluded.mad,
        mapeBps=excluded.mapeBps`)

    for (const itemId of targetItems) {
      const history = itemHistorySeries(db, entityId, itemId, plan.startMonth)
      const res = statisticalForecast(history, method, plan.horizonMonths)
      for (let i = 0; i < periods.length; i++) {
        upsert.run(planId, itemId, periods[i], res.forecast[i], res.forecast[i],
          res.modelUsed, res.mad, res.mapeBps, Number(overwrite), Number(overwrite))
      }
    }
    return planId
  }

  if (type === 'forecastOverride') {
    const planId = integer(cmd.planId, 'forecast plan')
    const plan = db.prepare('SELECT * FROM forecastPlans WHERE id=? AND entityId=?').get(planId, entityId)
    check(plan && plan.status !== 'archived', 'Archived plans cannot be modified.')
    const itemId = integer(cmd.itemId, 'item')
    check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    const period = checkMonth(cmd.period)
    check(monthSeq(plan.startMonth, plan.horizonMonths).includes(period), 'Period falls outside the plan horizon.')
    const overrideQty = cmd.overrideQty === null || cmd.overrideQty === undefined || cmd.overrideQty === ''
      ? null
      : integer(cmd.overrideQty, 'override quantity', 0, 10000000)
    const notes = text(cmd.notes ?? '', 'notes', false)
    const existing = db.prepare('SELECT * FROM forecastLines WHERE planId=? AND itemId=? AND period=?').get(planId, itemId, period)
    if (existing) {
      const eff = overrideQty ?? existing.statQty
      db.prepare('UPDATE forecastLines SET overrideQty=?,effectiveQty=?,notes=? WHERE id=?').run(overrideQty, eff, notes, existing.id)
    } else {
      const eff = overrideQty ?? 0
      db.prepare(`INSERT INTO forecastLines(planId,itemId,period,statQty,overrideQty,effectiveQty,modelUsed,mad,mapeBps,notes)
        VALUES(?,?,?,0,?,?, 'manual',0,0,?)`).run(planId, itemId, period, overrideQty, eff, notes)
    }
    return planId
  }

  if (type === 'forecastPublish') {
    const planId = integer(cmd.planId, 'forecast plan')
    const plan = db.prepare('SELECT * FROM forecastPlans WHERE id=? AND entityId=?').get(planId, entityId)
    check(plan, 'Unknown forecast plan for this company.')
    const status = cmd.status
    check(status === 'active' || status === 'archived', 'Choose active or archived status.')
    if (status === 'active') {
      db.prepare("UPDATE forecastPlans SET status='archived' WHERE entityId=? AND status='active' AND id<>?").run(entityId, planId)
    }
    db.prepare('UPDATE forecastPlans SET status=? WHERE id=?').run(status, planId)
    return planId
  }

  if (type === 'planOrderCreate') {
    const itemId = integer(cmd.itemId, 'item')
    const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(itemId, entityId)
    check(item, 'Unknown item for this company.')
    const orderKind = cmd.orderKind
    check(orderKind === 'purchase' || orderKind === 'work', 'Choose purchase or work supply order.')
    const dueDate = day(cmd.dueDate)
    const releaseDate = addDays(dueDate, -(item.leadDays ?? 0))
    const qty = integer(cmd.qty, 'planned quantity', 1, 1000000)
    let planId = null
    if (cmd.planId != null && cmd.planId !== '') {
      planId = integer(cmd.planId, 'forecast plan')
      check(db.prepare('SELECT id FROM forecastPlans WHERE id=? AND entityId=?').get(planId, entityId), 'Unknown forecast plan for this company.')
    }
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM plannedOrders WHERE entityId=?').get(entityId).n
    const planNo = text(cmd.planNo ?? '', 'planned order number', false) || ('PL-' + String(nextNum).padStart(4, '0'))
    return db.prepare(`INSERT INTO plannedOrders(
      entityId,planNo,planId,itemId,orderKind,period,releaseDate,dueDate,qty,department,project,status,targetOrderId,targetWorkEventId,notes,operator,created,convertedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'planned',null,null,?,'',?,'')`)
      .run(entityId, planNo, planId, itemId, orderKind, dueDate.slice(0, 7), releaseDate, dueDate, qty,
        text(cmd.department ?? '', 'department', false), text(cmd.project ?? '', 'project', false),
        text(cmd.notes ?? '', 'notes', false), created).lastInsertRowid
  }

  if (type === 'planOrderFirm') {
    const id = integer(cmd.plannedOrderId, 'planned order')
    const po = db.prepare('SELECT * FROM plannedOrders WHERE id=? AND entityId=?').get(id, entityId)
    check(po && ['planned', 'firmed'].includes(po.status), 'Only open planned or firmed orders can be firmed.')
    const item = db.prepare('SELECT leadDays FROM items WHERE id=?').get(po.itemId)
    const qty = cmd.qty !== undefined ? integer(cmd.qty, 'planned quantity', 1, 1000000) : po.qty
    const dueDate = cmd.dueDate !== undefined ? day(cmd.dueDate) : po.dueDate
    const releaseDate = addDays(dueDate, -(item?.leadDays ?? 0))
    const notes = cmd.notes !== undefined ? text(cmd.notes, 'notes', false) : po.notes
    db.prepare(`UPDATE plannedOrders SET status='firmed',qty=?,dueDate=?,period=?,releaseDate=?,notes=? WHERE id=?`)
      .run(qty, dueDate, dueDate.slice(0, 7), releaseDate, notes, id)
    return id
  }

  if (type === 'planOrderConvert') {
    const id = integer(cmd.plannedOrderId, 'planned order')
    const po = db.prepare('SELECT * FROM plannedOrders WHERE id=? AND entityId=?').get(id, entityId)
    check(po && ['planned', 'firmed'].includes(po.status), 'Only open planned or firmed orders can be converted.')
    const cutDate = day(cmd.postingDate ?? created.slice(0, 10))
    const due = day(cmd.dueDate ?? po.dueDate)
    let targetOrderId = null, targetWorkEventId = null

    if (po.orderKind === 'purchase') {
      targetOrderId = record(db, {
        entityId,
        type: 'order',
        itemId: po.itemId,
        qty: po.qty,
        postingDate: cutDate,
        person: text(cmd.person ?? '', 'person', false),
        department: po.department,
        project: po.project
      })
    } else {
      const bom = db.prepare(`SELECT id FROM events WHERE entityId=? AND itemId=? AND type='bom' ORDER BY id DESC LIMIT 1`).get(entityId, po.itemId)
      check(bom, 'Define a bill of materials before converting to a work order.')
      check(due >= cutDate, 'Due date must be on or after the conversion posting date.')
      targetWorkEventId = production(db, {
        entityId,
        type: 'workOrder',
        eventId: bom.id,
        qty: po.qty,
        due,
        reason: `${po.planNo}: ${po.notes || 'MPS conversion'}`,
        postingDate: cutDate,
        department: po.department,
        project: po.project
      }, journal)
    }
    db.prepare(`UPDATE plannedOrders SET status='converted',dueDate=?,period=?,targetOrderId=?,targetWorkEventId=?,convertedAt=? WHERE id=?`)
      .run(due, due.slice(0, 7), targetOrderId, targetWorkEventId, created, id)
    return id
  }

  if (type === 'planOrderCancel') {
    const id = integer(cmd.plannedOrderId, 'planned order')
    const po = db.prepare('SELECT * FROM plannedOrders WHERE id=? AND entityId=?').get(id, entityId)
    check(po && ['planned', 'firmed'].includes(po.status), 'Converted or cancelled orders cannot be cancelled.')
    const reason = text(cmd.reason, 'cancellation reason')
    db.prepare(`UPDATE plannedOrders SET status='cancelled',notes=? WHERE id=?`).run(reason, id)
    return id
  }

  check(false, 'Unknown planning transaction type.')
}

export function verifyPlanning(db, version = planSchemaVersion) {
  if (version < planSchemaVersion) return

  const activeDup = db.prepare(`SELECT entityId FROM forecastPlans WHERE status='active'
    GROUP BY entityId HAVING count(*) > 1 LIMIT 1`).get()
  if (activeDup) throw new Error('Multiple active demand forecast plans found for one company.')

  for (const p of db.prepare('SELECT * FROM forecastPlans').all()) {
    checkMonth(p.startMonth)
    const allowedPeriods = new Set(monthSeq(p.startMonth, p.horizonMonths))
    for (const l of db.prepare('SELECT * FROM forecastLines WHERE planId=?').all(p.id)) {
      if (!allowedPeriods.has(l.period)) throw new Error('Forecast line falls outside plan horizon.')
      const it = db.prepare('SELECT entityId FROM items WHERE id=?').get(l.itemId)
      if (!it || it.entityId !== p.entityId) throw new Error('Forecast line item belongs to another company.')
      const expectedEff = l.overrideQty ?? l.statQty
      if (l.effectiveQty !== expectedEff) throw new Error('Forecast line effective quantity does not match baseline or override.')
    }
  }

  for (const o of db.prepare('SELECT * FROM plannedOrders').all()) {
    day(o.releaseDate)
    day(o.dueDate)
    const it = db.prepare('SELECT entityId FROM items WHERE id=?').get(o.itemId)
    if (!it || it.entityId !== o.entityId) throw new Error('Planned order item belongs to another company.')
    if (o.status === 'converted') {
      if (o.orderKind === 'purchase') {
        const ord = o.targetOrderId != null && db.prepare('SELECT entityId, itemId FROM orders WHERE id=?').get(o.targetOrderId)
        if (!ord || ord.entityId !== o.entityId || ord.itemId !== o.itemId) {
          throw new Error('Converted purchase planned order is missing a valid purchase order link.')
        }
      } else {
        const wo = o.targetWorkEventId != null && db.prepare('SELECT entityId, type, itemId FROM events WHERE id=?').get(o.targetWorkEventId)
        if (!wo || wo.entityId !== o.entityId || wo.type !== 'workOrder' || wo.itemId !== o.itemId) {
          throw new Error('Converted work planned order is missing a valid work order link.')
        }
      }
    } else if (o.targetOrderId != null || o.targetWorkEventId != null) {
      throw new Error('Non-converted planned order cannot reference a released order.')
    }
  }
}
