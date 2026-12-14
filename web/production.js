export const productionLabels = {
  bom: 'Bill of materials',
  workOrder: 'Work order',
  startWork: 'Work order start',
  buildIssue: 'Build material issue',
  workCost: 'Production cost',
  finishWork: 'Finished build',
  cancelWork: 'Work order cancellation',
  station: 'Work station',
  rescheduleWork: 'Schedule update'
}

export function laborCost(minutes, rate) {
  return Number((BigInt(minutes) * BigInt(rate) + 30n) / 60n)
}

export function shiftDay(isoDate, deltaDays) {
  if (!/^\d{4}-\d\d-\d\d$/.test(isoDate ?? '')) return ''
  const d = new Date(isoDate + 'T00:00:00Z')
  if (!Number.isFinite(d.getTime())) return ''
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}

export function effectiveSchedule(workOrder, workDateDue, workPlans = []) {
  const revisions = workPlans.filter(p => p.workId === workOrder.id)
  if (!revisions.length) {
    return {
      stationId: null,
      plannedStart: workOrder.postingDate,
      due: workDateDue ?? workOrder.postingDate,
      plannedMinutes: 0,
      revisions: []
    }
  }
  const latest = revisions.at(-1)
  return {
    stationId: latest.stationId ?? null,
    plannedStart: latest.plannedStart,
    due: latest.due,
    plannedMinutes: latest.plannedMinutes,
    revisions
  }
}

export function pickList(parts, qty, stock) {
  const picks = []
  const missing = []
  for (const part of parts) {
    const needed = part.qty * qty
    let remaining = needed
    let available = 0
    for (const s of stock) {
      if (s.itemId !== part.itemId) continue
      const free = s.qty - s.reserved - (s.held ?? 0)
      if (free <= 0) continue
      available += free
      if (remaining > 0) {
        const take = Math.min(remaining, free)
        picks.push({ itemId: part.itemId, binId: s.binId, lot: s.lot, serial: s.serial, qty: take })
        remaining -= take
      }
    }
    if (remaining > 0) missing.push({ itemId: part.itemId, needed, available, short: remaining })
  }
  return { picks, missing }
}

export function canBuild(parts, stock) {
  if (!parts.length) return 0
  const free = new Map()
  for (const s of stock) {
    const available = s.qty - s.reserved - (s.held ?? 0)
    if (available > 0) free.set(s.itemId, (free.get(s.itemId) ?? 0) + available)
  }
  return Math.min(...parts.map(p => Math.floor((free.get(p.itemId) ?? 0) / p.qty)))
}

export function workSummary(children) {
  let material = 0
  let added = 0
  let finished = null
  let cancelled = null
  let started = false
  for (const e of children) {
    if (e.type === 'buildIssue') {
      started = true
      material += e.amount
    } else if (e.type === 'workCost') {
      added += e.amount
    } else if (e.type === 'finishWork') {
      finished = e
    } else if (e.type === 'cancelWork') {
      cancelled = e
    }
  }
  const status = cancelled ? 'Cancelled' : finished ? 'Completed' : started ? 'In progress' : 'Planned'
  const wip = status === 'In progress' ? material + added : 0
  const variance = finished ? material + added - finished.amount : 0
  return { material, added, finished, cancelled, status, wip, variance }
}

export function materialPlan(workOrders, bomPartsByBom, stock, items) {
  const free = new Map()
  for (const s of stock) {
    const available = s.qty - s.reserved - (s.held ?? 0)
    if (available > 0) free.set(s.itemId, (free.get(s.itemId) ?? 0) + available)
  }
  const catalog = new Map(items.map(i => [i.id, i]))
  const planned = workOrders
    .filter(w => !w.status || w.status === 'Planned')
    .sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.id - b.id)
  const needs = new Map()
  for (const wo of planned) {
    const parts = bomPartsByBom.get(wo.bomId ?? wo.sourceId) ?? []
    for (const part of parts) {
      if (!needs.has(part.itemId)) needs.set(part.itemId, { itemId: part.itemId, needed: 0, orders: [] })
      const entry = needs.get(part.itemId)
      const qty = part.qty * wo.qty
      entry.needed += qty
      entry.orders.push({ workOrderId: wo.id, due: wo.due, qty })
    }
  }
  return [...needs.values()].map(entry => {
    const available = free.get(entry.itemId) ?? 0
    const onOrder = catalog.get(entry.itemId)?.onOrder ?? 0
    return { ...entry, available, onOrder, short: Math.max(0, entry.needed - available) }
  }).sort((a, b) => Number(b.short > 0) - Number(a.short > 0) ||
    (catalog.get(a.itemId)?.sku ?? '').localeCompare(catalog.get(b.itemId)?.sku ?? '') || a.itemId - b.itemId)
}

export function mrpPlan({
  workOrders, boms = [], bomParts = [], stock = [], items = [], orders = [], purchaseOrders = [],
  poConfirmations = [], salesOrders = [], includeSafetyStock = false, planningParams = [],
  today = new Date().toISOString().slice(0, 10)
}) {
  const catalog = new Map(items.map(i => [i.id, i]))
  const paramByItem = new Map(planningParams.map(p => [p.itemId, p]))
  const latestBomByItem = new Map()
  for (const b of boms) {
    const cur = latestBomByItem.get(b.itemId)
    if (!cur || b.id > cur.id) latestBomByItem.set(b.itemId, b)
  }
  const partsByBom = bomParts instanceof Map ? bomParts : new Map()
  if (!(bomParts instanceof Map)) {
    for (const row of bomParts) {
      if (!partsByBom.has(row.bomId)) partsByBom.set(row.bomId, [])
      partsByBom.get(row.bomId).push(row)
    }
  }
  const latestConfirmedByPo = new Map()
  for (const c of poConfirmations) {
    const cur = latestConfirmedByPo.get(c.purchaseId)
    if (!cur || c.id > cur.id) latestConfirmedByPo.set(c.purchaseId, c)
  }
  const promisedByOrder = new Map()
  for (const po of purchaseOrders) {
    const arrival = latestConfirmedByPo.get(po.id)?.confirmedDate ?? po.promised
    for (const oid of po.lines ?? []) promisedByOrder.set(oid, arrival)
  }

  const onHandMap = new Map()
  for (const s of stock) {
    const free = s.qty - s.reserved - (s.held ?? 0)
    if (free > 0) onHandMap.set(s.itemId, (onHandMap.get(s.itemId) ?? 0) + free)
  }
  const onOrderMap = new Map()
  const inProdMap = new Map()
  const supplyByItem = new Map()
  const pushSupply = (itemId, date, qty, kind) => {
    if (qty <= 0) return
    if (!supplyByItem.has(itemId)) supplyByItem.set(itemId, [])
    supplyByItem.get(itemId).push({ date, qty, kind })
  }
  for (const [itemId, qty] of onHandMap) pushSupply(itemId, '0000-00-00', qty, 'stock')
  for (const o of orders) {
    if (!o.open) continue
    onOrderMap.set(o.itemId, (onOrderMap.get(o.itemId) ?? 0) + o.open)
    const lead = catalog.get(o.itemId)?.leadDays ?? 0
    pushSupply(o.itemId, promisedByOrder.get(o.id) ?? shiftDay(today, lead), o.open, 'po')
  }
  for (const w of workOrders) {
    if (w.status && w.status !== 'Planned' && w.status !== 'In progress') continue
    inProdMap.set(w.itemId, (inProdMap.get(w.itemId) ?? 0) + w.qty)
    pushSupply(w.itemId, w.due, w.qty, 'wo')
  }
  for (const list of supplyByItem.values()) list.sort((a, b) => a.date.localeCompare(b.date))

  const rowsByItem = new Map()
  function ensureRow(itemId) {
    if (!rowsByItem.has(itemId)) {
      const item = catalog.get(itemId)
      const bom = latestBomByItem.get(itemId)
      rowsByItem.set(itemId, {
        itemId,
        action: bom ? 'make' : 'buy',
        bomId: bom?.id ?? null,
        needed: 0,
        woQty: 0,
        salesQty: 0,
        safetyQty: 0,
        onHand: onHandMap.get(itemId) ?? 0,
        onOrder: onOrderMap.get(itemId) ?? 0,
        inProduction: inProdMap.get(itemId) ?? 0,
        short: 0,
        lateQty: 0,
        lateDate: '',
        earliestNeed: '',
        orderBy: '',
        urgent: false,
        suggestedQty: 0,
        drivers: [],
        leadDays: item?.leadDays ?? 0
      })
    }
    return rowsByItem.get(itemId)
  }

  function consume(itemId, qty, needDate, driver, visited) {
    const row = ensureRow(itemId)
    row.needed += qty
    if (driver?.kind === 'so') row.salesQty += qty
    else if (driver?.kind === 'safety') row.safetyQty += qty
    else row.woQty += qty
    if (!row.earliestNeed || needDate < row.earliestNeed) row.earliestNeed = needDate
    row.drivers.push(driver)

    let remaining = qty
    const supplies = supplyByItem.get(itemId) ?? []
    for (const s of supplies) {
      if (!s.qty) continue
      const take = Math.min(remaining, s.qty)
      s.qty -= take
      remaining -= take
      if (s.date > needDate) {
        row.lateQty += take
        if (!row.lateDate || s.date > row.lateDate) row.lateDate = s.date
      }
      if (!remaining) break
    }
    if (remaining > 0) {
      row.short += remaining
      const bom = latestBomByItem.get(itemId)
      if (bom && !visited.has(itemId)) {
        const nextVisited = new Set(visited)
        nextVisited.add(itemId)
        const subNeed = shiftDay(needDate, -(catalog.get(itemId)?.leadDays ?? 0))
        for (const p of partsByBom.get(bom.id) ?? []) {
          consume(p.itemId, p.qty * remaining, subNeed, { ...driver, viaItemId: itemId }, nextVisited)
        }
      }
    }
  }

  const plannedWos = workOrders
    .filter(w => !w.status || w.status === 'Planned')
    .map(wo => ({
      kind: 'wo',
      needDate: String(wo.plannedStart ?? wo.postingDate ?? wo.due),
      due: String(wo.due ?? ''),
      id: wo.id ?? 0,
      wo
    }))
  const openSales = (salesOrders ?? [])
    .filter(so => so && (so.qty ?? 0) > 0 && catalog.has(so.itemId))
    .map(so => ({
      kind: 'so',
      needDate: String(so.due || today),
      due: String(so.due || today),
      id: so.id ?? 0,
      so
    }))

  const demandQueue = [...plannedWos, ...openSales].sort((a, b) =>
    a.needDate.localeCompare(b.needDate) || a.due.localeCompare(b.due) || a.id - b.id
  )

  for (const d of demandQueue) {
    if (d.kind === 'wo') {
      const wo = d.wo
      const bomId = wo.bomId ?? wo.sourceId
      const visited = new Set([wo.itemId])
      for (const p of partsByBom.get(bomId) ?? []) {
        consume(p.itemId, p.qty * wo.qty, d.needDate, { kind: 'wo', workOrderId: wo.id, due: wo.due, qty: p.qty * wo.qty }, visited)
      }
    } else {
      const so = d.so
      consume(so.itemId, so.qty, d.needDate, { kind: 'so', salesId: so.id, due: so.due || today, qty: so.qty }, new Set())
    }
  }

  if (includeSafetyStock) {
    for (const it of items) {
      const targetSafety = paramByItem.get(it.id)?.safetyStock ?? it.min ?? 0
      if (targetSafety <= 0) continue
      const remainingSupply = (supplyByItem.get(it.id) ?? []).reduce((s, x) => s + x.qty, 0)
      if (remainingSupply < targetSafety) {
        const gap = targetSafety - remainingSupply
        consume(it.id, gap, today, { kind: 'safety', qty: gap }, new Set())
      }
    }
  }

  const rows = [...rowsByItem.values()].map(r => {
    const item = catalog.get(r.itemId)
    const param = paramByItem.get(r.itemId)
    const pack = Math.max(1, item?.pack ?? 1)
    const orderBy = shiftDay(r.earliestNeed, -r.leadDays)
    const urgent = r.short > 0 && orderBy < today
    let suggestedQty = 0
    if (r.short > 0) {
      if (param?.lotPolicy === 'fixed_lot' && param.fixedLotQty > 1) {
        suggestedQty = Math.ceil(r.short / param.fixedLotQty) * param.fixedLotQty
      } else {
        suggestedQty = r.action === 'buy' ? Math.ceil(r.short / pack) * pack : r.short
      }
    }
    return { ...r, orderBy, urgent, suggestedQty }
  }).sort((a, b) =>
    Number(b.short > 0) - Number(a.short > 0) ||
    Number(b.lateQty > 0) - Number(a.lateQty > 0) ||
    a.orderBy.localeCompare(b.orderBy) ||
    (catalog.get(a.itemId)?.sku ?? '').localeCompare(catalog.get(b.itemId)?.sku ?? '') ||
    a.itemId - b.itemId
  )

  return {
    rows,
    buyShortages: rows.filter(r => r.action === 'buy' && r.short > 0),
    makeShortages: rows.filter(r => r.action === 'make' && r.short > 0),
    lateWarnings: rows.filter(r => r.lateQty > 0)
  }
}

export function scheduleLoad({ workOrders, stations = [], today = new Date().toISOString().slice(0, 10) }) {
  const stationMap = new Map(stations.map(s => [s.id, s]))
  const buckets = new Map()
  const open = workOrders.filter(w => !w.status || w.status === 'Planned' || w.status === 'In progress')

  for (const wo of open) {
    const sched = wo.schedule ?? {
      stationId: wo.stationId ?? null,
      plannedStart: wo.plannedStart ?? wo.postingDate,
      due: wo.due ?? wo.postingDate,
      plannedMinutes: wo.plannedMinutes ?? 0
    }
    if (!sched.plannedMinutes && sched.stationId == null) continue
    const days = []
    if (sched.plannedStart <= sched.due) {
      for (let d = sched.plannedStart; d && d <= sched.due && days.length < 4000; d = shiftDay(d, 1)) days.push(d)
    } else {
      days.push(sched.due)
    }
    const base = Math.floor(sched.plannedMinutes / days.length)
    const rem = sched.plannedMinutes % days.length
    const station = sched.stationId ? stationMap.get(sched.stationId) : null
    days.forEach((date, idx) => {
      const mins = base + (idx < rem ? 1 : 0)
      const key = (sched.stationId ?? 0) + '|' + date
      if (!buckets.has(key)) {
        buckets.set(key, {
          date,
          stationId: sched.stationId ?? null,
          stationName: station?.name ?? 'Unassigned',
          minutes: 0,
          capacity: station?.dailyMinutes ?? 0,
          overloaded: false,
          workOrderIds: []
        })
      }
      const b = buckets.get(key)
      b.minutes += mins
      b.workOrderIds.push(wo.id)
      b.overloaded = Boolean(station && b.minutes > station.dailyMinutes)
    })
  }

  const daily = [...buckets.values()].sort((a, b) => a.date.localeCompare(b.date) || a.stationName.localeCompare(b.stationName))
  const overloadedWorkIds = new Set()
  for (const row of daily) {
    if (row.overloaded) for (const id of row.workOrderIds) overloadedWorkIds.add(id)
  }

  const alertsByWorkId = new Map()
  let lateCount = 0
  for (const wo of open) {
    const sched = wo.schedule ?? {
      plannedStart: wo.plannedStart ?? wo.postingDate,
      due: wo.due ?? wo.postingDate
    }
    let alert = 'On schedule'
    if (sched.due < today) {
      alert = 'Past due'
      lateCount++
    } else if (wo.status === 'Planned' && sched.plannedStart < today) {
      alert = 'Late start'
      lateCount++
    } else if (overloadedWorkIds.has(wo.id)) {
      alert = 'Overloaded'
    }
    alertsByWorkId.set(wo.id, alert)
  }

  return {
    daily,
    alertsByWorkId,
    overloadedCount: daily.filter(r => r.overloaded).length,
    lateCount
  }
}

export function productionCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  if (type === 'station') {
    return {
      name: fields.get('name'),
      dailyMinutes: Number(fields.get('dailyMinutes'))
    }
  }
  if (type === 'bom') {
    const lines = [...form.querySelectorAll('.bom-line')].map(row => ({
      itemId: Number(row.querySelector('[name=partId]').value),
      qty: Number(row.querySelector('[name=qty]').value)
    }))
    return { itemId: Number(fields.get('itemId')), reason: fields.get('reason'), lines }
  }
  if (type === 'workOrder') {
    const cmd = {
      eventId: Number(fields.get('eventId')),
      qty: Number(fields.get('qty')),
      due: fields.get('due'),
      project: fields.get('project') ?? '',
      department: fields.get('department') ?? '',
      reason: fields.get('reason')
    }
    if (fields.get('stationId')) cmd.stationId = Number(fields.get('stationId'))
    if (fields.get('plannedStart')) cmd.plannedStart = fields.get('plannedStart')
    if (fields.get('plannedMinutes') !== null && fields.get('plannedMinutes') !== '') {
      cmd.plannedMinutes = Number(fields.get('plannedMinutes'))
    }
    return cmd
  }
  if (type === 'rescheduleWork') {
    return {
      eventId: Number(fields.get('eventId')),
      stationId: fields.get('stationId') ? Number(fields.get('stationId')) : null,
      plannedStart: fields.get('plannedStart'),
      due: fields.get('due'),
      plannedMinutes: Number(fields.get('plannedMinutes') || 0),
      reason: fields.get('reason')
    }
  }
  if (type === 'mrp-requisition') {
    const lines = [...form.querySelectorAll('.mrp-req-line')].flatMap(row => {
      const checked = row.querySelector('input[type=checkbox]')
      if (checked && !checked.checked) return []
      const qty = Number(row.querySelector('[name=qty]').value)
      return qty > 0 ? [{ itemId: Number(row.dataset.itemId), qty }] : []
    })
    return {
      type: 'requisition',
      needed: fields.get('needed'),
      project: fields.get('project') ?? '',
      department: fields.get('department') ?? '',
      reason: fields.get('reason'),
      lines
    }
  }
  if (type === 'workCost') {
    return {
      eventId: Number(fields.get('eventId')),
      minutes: Number(fields.get('minutes') || 0),
      rate: Math.round(Number(fields.get('rate') || 0) * 100),
      overhead: Math.round(Number(fields.get('overhead') || 0) * 100),
      person: fields.get('person') ?? '',
      reason: fields.get('reason')
    }
  }
  if (type === 'finishWork') {
    return {
      eventId: Number(fields.get('eventId')),
      binId: Number(fields.get('binId')),
      lot: fields.get('lot') ?? '',
      serial: fields.get('serial') ?? '',
      reason: fields.get('reason')
    }
  }
  return { eventId: Number(fields.get('eventId')), reason: fields.get('reason') }
}

export function productionDesk({
  data, entityId, company, items, orders = [], events, canOrder, btn, badge, sub, table, list, search,
  esc, option, binName, binOptions, dialog, money, number, input, select, sum, stats, match, saveCsv
}) {
  const today = new Date().toISOString().slice(0, 10)
  const catalog = new Map(items.map(i => [i.id, i]))
  const item = id => catalog.get(id)
  const stock = data.stock.filter(s => item(s.itemId))
  const stations = (data.workStations ?? []).filter(s => s.entityId === entityId)
  const stationMap = new Map(stations.map(s => [s.id, s]))
  const purchaseOrders = (data.purchaseOrders ?? []).filter(p => p.entityId === entityId)
  const ascEvents = [...events].reverse()
  const childrenBySource = new Map()
  for (const e of ascEvents) {
    if (!e.sourceId) continue
    if (!childrenBySource.has(e.sourceId)) childrenBySource.set(e.sourceId, [])
    childrenBySource.get(e.sourceId).push(e)
  }
  const partsByBom = new Map()
  for (const row of data.bomParts) {
    if (!partsByBom.has(row.bomId)) partsByBom.set(row.bomId, [])
    partsByBom.get(row.bomId).push(row)
  }
  const dueByWork = new Map(data.workDates.map(d => [d.workId, d.due]))
  const costByEvent = new Map(data.workCosts.map(c => [c.eventId, c]))
  const unitCost = i => (i.qty ? Math.round(i.value / i.qty) : i.cost)

  const boms = events.filter(e => e.type === 'bom').map(b => {
    const parts = partsByBom.get(b.id) ?? []
    const output = item(b.itemId)
    return { ...b, output, parts, buildable: canBuild(parts, stock) }
  })
  const workOrders = events.filter(e => e.type === 'workOrder').map(w => {
    const children = childrenBySource.get(w.id) ?? []
    const summary = workSummary(children)
    const parts = partsByBom.get(w.sourceId) ?? []
    const output = item(w.itemId)
    const schedule = effectiveSchedule(w, dueByWork.get(w.id), data.workPlans ?? [])
    const allocation = summary.status === 'Planned' ? pickList(parts, w.qty, stock) : { picks: [], missing: [] }
    return {
      ...w,
      output,
      parts,
      children,
      summary,
      schedule,
      stationId: schedule.stationId,
      plannedStart: schedule.plannedStart,
      due: schedule.due,
      plannedMinutes: schedule.plannedMinutes,
      status: summary.status,
      allocation
    }
  })

  const woCode = id => 'WO-' + String(id).padStart(4, '0')
  const bomCode = id => 'BOM-' + String(id).padStart(4, '0')
  const statusColors = { Planned: 'blue', 'In progress': 'orange', Completed: 'green', Cancelled: 'blue' }
  const mrp = mrpPlan({
    workOrders, boms, bomParts: partsByBom, stock, items, orders, purchaseOrders,
    poConfirmations: data.poConfirmations ?? [], today
  })
  const sched = scheduleLoad({ workOrders, stations, today })
  const openOrders = workOrders.filter(w => w.status === 'Planned' || w.status === 'In progress')
  const shortages = mrp.rows.filter(r => r.short > 0).length
  const totalWip = sum(workOrders, w => w.summary.wip)

  function render(filtering = false) {
    const reqBar = canOrder && mrp.buyShortages.length
      ? btn('mrp-requisition', 'Create requisition for shortages')
      : ''
    const requirements = mrp.rows.length ? `<section><div class="bar"><h2>Material requirements (MRP)</h2>${reqBar}</div>
      <p>Multi-level component needs across planned work orders, netted against unreserved stock, open purchase orders and open builds.</p>
      ${list('material requirements', ['Item', 'Action', '#Needed', '#Free', '#Incoming', '#Short', 'Need by', 'Order / start by', ''], mrp.rows.map(r => {
        const part = item(r.itemId)
        const incoming = r.onOrder + r.inProduction
        const timing = r.urgent
          ? badge(r.action === 'make' ? 'Start now · ' + r.orderBy : 'Order now · ' + r.orderBy, 'orange')
          : r.lateQty
            ? badge('Arrives late · ' + r.lateDate, 'orange')
            : esc(r.orderBy)
        let action
        if (r.action === 'make' && r.short > 0 && r.bomId) {
          const clampStart = r.orderBy < today ? today : r.orderBy
          const clampDue = r.earliestNeed < today ? today : r.earliestNeed
          action = `<button type="button" data-do="prod-sub" data-id="${r.bomId}" data-qty="${r.suggestedQty}" data-start="${clampStart}" data-due="${clampDue}" data-name="${esc(part.sku)}" aria-description="${esc(part.sku + ' · ' + part.name)}">Plan sub-assembly</button>`
        } else if (canOrder && r.short > 0) {
          action = btn('order', 'Order', part.id, '', part.sku + ' · ' + part.name)
        } else {
          action = btn('detail', 'View', part.id, '', part.sku + ' · ' + part.name)
        }
        return [
          btn('detail', sub(part.name, part.sku), part.id, 'link'),
          badge(r.action === 'make' ? 'Make' : 'Buy', r.action === 'make' ? 'blue' : 'green'),
          r.needed + ' ' + esc(part.unit),
          r.onHand,
          incoming,
          r.short ? badge(r.short + ' short', 'orange') : '0',
          esc(r.earliestNeed),
          timing,
          action
        ]
      }))}</section>` : ''

    const stationText = stations.length
      ? stations.map(s => `${esc(s.name)} (${s.dailyMinutes} min/day)`).join(' · ')
      : 'No work stations defined yet. Add a station to check daily capacity.'
    const scheduleSection = `<section><div class="bar"><h2>Production schedule &amp; station load</h2>${btn('station', 'New work station')}</div>
      <p>${stationText}</p>
      ${list('station load', ['Date', 'Station', '#Scheduled', '#Capacity', 'Status', 'Work orders'], sched.daily.map(d => [
        esc(d.date),
        esc(d.stationName),
        d.minutes + ' min',
        d.capacity ? d.capacity + ' min' : '—',
        d.overloaded ? badge('Overloaded', 'orange') : badge('Within capacity', 'green'),
        esc(d.workOrderIds.map(woCode).join(', '))
      ]), 'No scheduled minutes on open work orders yet.')}</section>`

    document.querySelector('#body').innerHTML =
      stats([
        ['Open work orders', openOrders.length + (sched.lateCount ? '<small>' + sched.lateCount + ' late</small>' : '')],
        ['Work in progress', money(totalWip)],
        ['MRP shortages', (shortages ? '<i class="amber"></i>' : '') + shortages],
        ['Overloaded days', (sched.overloadedCount ? '<i class="amber"></i>' : '') + sched.overloadedCount]
      ]) +
      requirements +
      scheduleSection +
      `<section><div class="bar"><h2>Work orders</h2>${search('work orders and bills')}</div>
        <p>Open a work order number to print its pick list, reschedule dates, or trace every stock and journal entry.</p>
        <div id="mfg-orders"></div></section>
      <section><div class="bar"><h2>Bills of materials</h2>${btn('bom', 'New bill of materials')}</div>
        <div id="mfg-boms"></div></section>`
    rows(filtering)
  }

  function rows(filtering = false) {
    const visibleOrders = filtering
      ? workOrders.filter(w => match(woCode(w.id), bomCode(w.sourceId), w.output.name, w.output.sku, w.status, w.plannedStart, w.due,
        stationMap.get(w.stationId)?.name ?? '', w.project, w.department, w.reason,
        ...w.parts.map(p => item(p.itemId).name + ' ' + item(p.itemId).sku)))
      : workOrders
    const visibleBoms = filtering
      ? boms.filter(b => match(bomCode(b.id), b.output.name, b.output.sku, b.reason,
        ...b.parts.map(p => item(p.itemId).name + ' ' + item(p.itemId).sku)))
      : boms

    saveCsv([
      ['Work order', 'Date', 'Start', 'Due', 'Station', 'Planned min', 'SKU', 'Product', 'Quantity', 'Status', 'Schedule alert', 'Material cost', 'Labor & overhead', 'WIP / Finished cost', 'Variance', 'Project', 'Department', 'Reason'],
      ...visibleOrders.map(w => [
        woCode(w.id), w.postingDate, w.plannedStart, w.due, stationMap.get(w.stationId)?.name ?? '', w.plannedMinutes,
        w.output.sku, w.output.name, w.qty, w.status, sched.alertsByWorkId.get(w.id) ?? '',
        (w.summary.material / 100).toFixed(2), (w.summary.added / 100).toFixed(2),
        ((w.status === 'In progress' ? w.summary.wip : w.status === 'Completed' ? w.summary.finished.amount : 0) / 100).toFixed(2),
        (w.summary.variance / 100).toFixed(2), w.project, w.department, w.reason
      ])
    ])

    const orderRows = visibleOrders.map(w => {
      const ctx = woCode(w.id) + ' · ' + w.output.name
      const actions = []
      if (w.status === 'Planned') {
        actions.push(btn('startWork', 'Start build', w.id, '', ctx), btn('rescheduleWork', 'Reschedule', w.id, '', ctx),
          btn('cancelWork', 'Cancel', w.id, '', ctx))
      } else if (w.status === 'In progress') {
        actions.push(btn('workCost', 'Add cost', w.id, '', ctx), btn('finishWork', 'Finish build', w.id, '', ctx),
          btn('rescheduleWork', 'Reschedule', w.id, '', ctx), btn('cancelWork', 'Cancel', w.id, '', ctx))
      }
      actions.push(btn('trace', 'Trace', w.id, '', ctx))
      const amount = w.status === 'In progress' ? w.summary.wip : w.status === 'Completed' ? w.summary.finished.amount : 0
      const shortNote = w.status === 'Planned' && w.allocation.missing.length
        ? `<small>Short ${w.allocation.missing.length} ${w.allocation.missing.length === 1 ? 'part' : 'parts'}</small>` : ''
      const alert = sched.alertsByWorkId.get(w.id)
      const alertNote = alert && alert !== 'On schedule' ? `<small>${esc(alert)}</small>` : ''
      const st = stationMap.get(w.stationId)?.name
      const schedText = esc(w.plannedStart === w.due ? w.due : w.plannedStart + ' → ' + w.due) +
        (st || w.plannedMinutes ? '<small>' + esc([st, w.plannedMinutes ? w.plannedMinutes + ' min' : ''].filter(Boolean).join(' · ')) + '</small>' : '')
      return [
        btn('prod-paper', woCode(w.id), w.id) + '<small class="mobile-sale">' + esc(w.output.name + ' · ' + w.qty + ' ' + outputUnit(w)) + '</small>',
        esc(w.output.name) + '<small>' + esc(w.output.sku + ' · ' + w.qty + ' ' + outputUnit(w)) + '</small>',
        schedText,
        badge(w.status, statusColors[w.status]) + shortNote + alertNote,
        money(amount),
        actions.join('')
      ]
    })
    document.querySelector('#mfg-orders').innerHTML = list(
      'work orders', ['Order', 'Product', 'Schedule', 'Status', '#WIP / Cost', ''], orderRows,
      filtering ? 'No matching work orders.' : 'Create a bill of materials, then open a work order.'
    )

    const bomRows = visibleBoms.map(b => [
      btn('trace', bomCode(b.id), b.id, 'link'),
      esc(b.output.name) + '<small>' + esc(b.output.sku + ' · 1 ' + b.output.unit) + '</small>',
      esc(b.parts.map(p => `${p.qty} × ${item(p.itemId).name}`).join(', ')),
      b.buildable,
      money(sum(b.parts, p => p.qty * unitCost(item(p.itemId)))),
      btn('workOrder', 'New work order', b.id, '', b.output.sku + ' · ' + b.output.name)
    ])
    document.querySelector('#mfg-boms').innerHTML = list(
      'bills of materials', ['BOM', 'Finished product', 'Components', '#Can make now', '#Est. material cost', ''], bomRows,
      filtering ? 'No matching bills of materials.' : 'Use New bill of materials to define what a finished item uses.'
    )
  }

  function outputUnit(w) {
    return w.output.unit
  }

  function paper(id) {
    const w = workOrders.find(row => row.id === id)
    if (!w) return
    const issued = w.children.filter(e => e.type === 'buildIssue')
    const costs = w.children.filter(e => e.type === 'workCost')
    const station = stationMap.get(w.stationId)
    const pickSection = w.status === 'Planned'
      ? `<h3>Suggested pick list</h3>${w.allocation.picks.length ? table(
          ['Component', 'Location', 'Lot', 'Serial', '#Qty'],
          w.allocation.picks.map(p => {
            const part = item(p.itemId)
            return [esc(part.sku + ' · ' + part.name), esc(binName(p.binId)), esc(p.lot), esc(p.serial), p.qty + ' ' + esc(part.unit)]
          })
        ) : '<p>No unreserved component stock available yet.</p>'}${w.allocation.missing.length ? '<h3>Shortages</h3>' + table(
          ['Component', '#Needed', '#Available', '#Short'],
          w.allocation.missing.map(m => {
            const part = item(m.itemId)
            return [esc(part.sku + ' · ' + part.name), m.needed, m.available, m.short]
          })
        ) : ''}`
      : `<h3>Issued materials</h3>${table(
          ['Component', 'Location', 'Lot', '#Qty', '#Cost'],
          issued.map(e => {
            const part = item(e.itemId)
            const move = data.moves.find(m => m.eventId === e.id)
            return [esc(part.sku + ' · ' + part.name), move ? esc(binName(move.binId)) : '', esc(e.lot), e.qty, money(e.amount)]
          }),
          'No materials issued.'
        )}`
    const costSection = costs.length ? `<h3>Applied labor and overhead</h3>${table(
      ['Date', 'Person', '#Minutes', '#Hourly rate', '#Overhead', '#Total'],
      costs.map(e => {
        const c = costByEvent.get(e.id)
        return [e.postingDate, esc(e.person), c?.minutes ?? 0, money(c?.rate ?? 0), money(c?.overhead ?? 0), money(e.amount)]
      })
    )}` : ''
    const finishSection = w.summary.finished ? `<p>Finished receipt · ${w.summary.finished.qty} ${esc(w.output.unit)} · ${money(w.summary.finished.amount)}${w.summary.variance ? ' · Variance ' + money(w.summary.variance) : ''}</p>` : ''

    dialog('Work order', `<article class="proc-paper"><h2>${esc(company(entityId))}</h2>
      <h3>${woCode(w.id)} · ${w.status}</h3>
      <p>${esc(w.output.sku + ' · ' + w.output.name)} · Quantity ${w.qty} ${esc(w.output.unit)} · From ${bomCode(w.sourceId)}</p>
      <p>Order date ${w.postingDate} · Planned start ${w.plannedStart} · Due ${w.due}${station ? ' · Station ' + esc(station.name) : ''}${w.plannedMinutes ? ' · ' + w.plannedMinutes + ' planned min' : ''}${w.project ? ' · ' + esc(w.project) : ''}${w.department ? ' · ' + esc(w.department) : ''}</p>
      ${w.reason ? '<p>' + esc(w.reason) + '</p>' : ''}
      ${pickSection}${costSection}${finishSection}
      <p><b>Total material</b> ${money(w.summary.material)} · <b>Applied cost</b> ${money(w.summary.added)}</p></article>
      <div class="actions">${btn('trace', 'Trace', w.id)}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
  }

  function open(type, id, prefill = null) {
    const $ = selector => document.querySelector(selector)
    if (type === 'station') {
      dialog('New work station', `<form data-type="station">
        <p>Define a production area or bench and its daily available capacity in minutes.</p>
        <div class="fields">${input('name', 'Station name')}${number('dailyMinutes', 'Daily capacity (minutes)', 480, 1)}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save station</button></div></form>`)
      const form = $('dialog form'), f = form.elements
      f.dailyMinutes.max = 1440
      const preview = () => {
        const mins = Number(f.dailyMinutes.value || 0)
        $('#preview').textContent = `${mins} minutes = ${(mins / 60).toFixed(1)} hours per day.`
      }
      form.oninput = preview
      preview()
      f.name.focus()
      return
    }

    if (type === 'mrp-requisition') {
      const shortList = prefill?.buyShortages ?? mrp.buyShortages
      if (!shortList.length) return dialog('No purchase shortages', '<p>All purchased components are covered by unreserved stock or open purchase orders.</p>' + btn('close', 'Close'))
      const earliestOrderBy = shortList.reduce((min, r) => (!min || r.orderBy < min ? r.orderBy : min), '')
      const needed = earliestOrderBy < today ? today : earliestOrderBy
      dialog('Create requisition for MRP shortages', `<form data-type="mrp-requisition">
        <p>Submit an internal requisition for net-short purchased components. No purchase order is placed until reviewed.</p>
        <div class="fields">
          <label>Required date<input type="date" name="needed" required min="${today}" value="${needed}"></label>
          ${input('reason', 'Internal reason', 'MRP material shortages')}
          ${input('project', 'Project (optional)', '', false)}
          ${input('department', 'Department (optional)', '', false)}
        </div>
        <div id="mrp-req-items">${shortList.map(r => {
          const part = item(r.itemId)
          return `<div class="fields proc-line mrp-req-line" data-item-id="${part.id}">
            <label><input type="checkbox" checked> ${esc(part.sku + ' · ' + part.name)}<small>Short ${r.short} · Need by ${esc(r.earliestNeed)}</small></label>
            ${number('qty', 'Request qty (' + esc(part.unit) + ')', r.suggestedQty, 1)}
          </div>`
        }).join('')}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Create requisition</button></div></form>`)
      const form = $('dialog form')
      const preview = () => {
        const selected = [...form.querySelectorAll('.mrp-req-line')].filter(r => r.querySelector('input[type=checkbox]').checked)
        $('#preview').textContent = `${selected.length} ${selected.length === 1 ? 'component' : 'components'} selected for requisition.`
      }
      form.oninput = preview
      preview()
      form.querySelector('input[name=reason]').focus()
      return
    }

    if (type === 'bom') {
      if (items.length < 2) return dialog('Add items first', '<p>Add a finished item and at least one component item before creating a bill of materials.</p>' + btn('item', 'New item'))
      dialog('New bill of materials', `<form data-type="bom">
        <p>Define the components needed to build one base unit of a finished item. Multi-level sub-assemblies are supported.</p>
        <div class="fields">${select('itemId', 'Finished product', items.map(i => option(i.id, i.sku + ' · ' + i.name, i.id === id)).join(''))}
          ${input('reason', 'Notes or revision')}</div>
        <div id="bom-parts"></div>
        <button type="button" id="add-part">Add component</button>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save bill</button></div></form>`)
      const form = $('dialog form')
      const f = form.elements
      const box = $('#bom-parts')
      function partOptions() {
        const out = Number(f.itemId.value)
        return items.filter(i => i.id !== out).map(i => option(i.id, i.sku + ' · ' + i.name + ' (' + i.unit + ')')).join('')
      }
      function addPart() {
        const row = document.createElement('div')
        row.className = 'fields proc-line bom-line'
        row.setAttribute('role', 'group')
        row.innerHTML = select('partId', 'Component', partOptions()) +
          number('qty', 'Qty per unit', 1) +
          (box.children.length ? '<button type="button">Remove</button>' : '')
        box.append(row)
        const sel = row.querySelector('select')
        const picked = new Set([...box.querySelectorAll('select')].filter(s => s !== sel).map(s => s.value))
        const firstUnused = [...sel.options].find(o => !picked.has(o.value))
        if (firstUnused) sel.value = firstUnused.value
        const remove = row.querySelector('button')
        if (remove) remove.onclick = () => { row.remove(); preview(); $('#add-part').focus() }
        preview()
        sel.focus()
      }
      function preview() {
        const parts = [...box.querySelectorAll('.bom-line')].map((row, idx) => {
          row.setAttribute('aria-label', 'Component ' + (idx + 1))
          return { itemId: Number(row.querySelector('[name=partId]').value), qty: Number(row.querySelector('[name=qty]').value) }
        })
        const unique = new Set(parts.map(p => p.itemId))
        const est = sum(parts, p => p.qty * unitCost(item(p.itemId)))
        const make = parts.every(p => Number.isInteger(p.qty) && p.qty > 0) && unique.size === parts.length ? canBuild(parts, stock) : 0
        $('#preview').textContent = unique.size !== parts.length
          ? 'Choose each component once.'
          : `Can make ${make} from unreserved stock · Estimated material cost ${money(est)} per unit.`
      }
      f.itemId.onchange = () => {
        const html = partOptions()
        for (const sel of box.querySelectorAll('select')) {
          const prev = sel.value
          sel.innerHTML = html
          if ([...sel.options].some(o => o.value === prev)) sel.value = prev
        }
        preview()
      }
      $('#add-part').onclick = addPart
      form.oninput = preview
      addPart()
      return
    }

    if (type === 'workOrder') {
      if (!boms.length) return dialog('No bills of materials', '<p>Create a bill of materials first.</p>' + btn('bom', 'New bill of materials'))
      const initStart = prefill?.plannedStart ?? today
      const initDue = prefill?.due && prefill.due >= initStart ? prefill.due : initStart
      dialog('New work order', `<form data-type="workOrder">
        <p>Plan a build from a bill of materials. Components stay unreserved until you start the build.</p>
        <div class="fields">${select('eventId', 'Bill of materials', boms.map(b => option(b.id, bomCode(b.id) + ' · ' + b.output.sku + ' · ' + b.output.name, b.id === id)).join(''))}
          ${number('qty', 'Quantity to build', prefill?.qty ?? 1)}
          <label>Planned start<input type="date" name="plannedStart" required min="${today}" value="${initStart}"></label>
          <label>Due date<input type="date" name="due" required min="${initStart}" value="${initDue}"></label>
          ${select('stationId', 'Work station (optional)', option('', 'Unassigned', true) + stations.map(s => option(s.id, `${s.name} (${s.dailyMinutes} min/day)`)).join(''))}
          ${number('plannedMinutes', 'Planned minutes (optional)', 0, 0)}
          ${input('project', 'Project (optional)', '', false)}
          ${input('department', 'Department (optional)', '', false)}
          ${input('reason', 'Reason or reference', prefill?.reason ?? '')}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Create work order</button></div></form>`)
      const form = $('dialog form')
      const f = form.elements
      function preview() {
        const b = boms.find(row => row.id === Number(f.eventId.value))
        if (!b) return
        if (f.postingDate) {
          f.plannedStart.min = f.postingDate.value
          if (f.plannedStart.value < f.postingDate.value) f.plannedStart.value = f.postingDate.value
        }
        f.due.min = f.plannedStart.value
        if (f.due.value < f.plannedStart.value) f.due.value = f.plannedStart.value
        if (b.output.serialized) {
          f.qty.value = 1
          f.qty.max = 1
        } else {
          f.qty.max = 1000000
        }
        const qty = Number(f.qty.value)
        const check = Number.isInteger(qty) && qty > 0 ? pickList(b.parts, qty, stock) : { missing: [] }
        const est = qty * sum(b.parts, p => p.qty * unitCost(item(p.itemId)))
        $('#preview').textContent = (b.output.serialized ? 'Serialized item · 1 unit per work order. ' : '') +
          `Est. material ${money(est)}. ` + (check.missing.length
            ? `Short ${check.missing.map(m => `${m.short} × ${item(m.itemId).name}`).join(', ')}.`
            : 'All direct components are available in stock.')
      }
      form.oninput = preview
      f.eventId.onchange = preview
      preview()
      f.qty.focus()
      return
    }

    const w = workOrders.find(row => row.id === id)
    if (!w) return

    if (type === 'rescheduleWork') {
      dialog('Reschedule · ' + woCode(w.id), `<form data-type="rescheduleWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · Posted ${w.postingDate}</p>
        <div class="fields">
          ${select('stationId', 'Work station (optional)', option('', 'Unassigned', !w.stationId) + stations.map(s => option(s.id, `${s.name} (${s.dailyMinutes} min/day)`, s.id === w.stationId)).join(''))}
          <label>Planned start<input type="date" name="plannedStart" required min="${w.postingDate}" value="${w.plannedStart}"></label>
          <label>Due date<input type="date" name="due" required min="${w.plannedStart}" value="${w.due}"></label>
          ${number('plannedMinutes', 'Planned minutes', w.plannedMinutes, 0)}
          ${input('reason', 'Reason for schedule change')}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save schedule</button></div></form>`)
      const form = $('dialog form'), f = form.elements
      function preview() {
        const valid = s => /^\d{4}-\d\d-\d\d$/.test(s)
        if (!valid(f.plannedStart.value) || !valid(f.due.value)) {
          $('#preview').textContent = 'Choose valid start and due dates.'
          return
        }
        f.due.min = f.plannedStart.value
        if (f.due.value < f.plannedStart.value) f.due.value = f.plannedStart.value
        let dayCount = 0
        for (let d = f.plannedStart.value; d && d <= f.due.value && dayCount < 4000; d = shiftDay(d, 1)) dayCount++
        const mins = Number(f.plannedMinutes.value || 0)
        const perDay = dayCount ? Math.ceil(mins / dayCount) : mins
        const st = f.stationId.value ? stationMap.get(Number(f.stationId.value)) : null
        $('#preview').textContent = `${dayCount} ${dayCount === 1 ? 'day' : 'days'} · up to ${perDay} min/day` +
          (st ? ` against ${st.name} capacity (${st.dailyMinutes} min/day).` : '.')
      }
      form.oninput = preview
      preview()
      f.plannedStart.focus()
      return
    }

    if (type === 'startWork') {
      const { picks, missing } = w.allocation
      const pickHtml = picks.length ? table(['Component', 'Location', 'Lot', 'Serial', '#Qty'],
        picks.map(p => {
          const part = item(p.itemId)
          return [esc(part.sku + ' · ' + part.name), esc(binName(p.binId)), esc(p.lot), esc(p.serial), p.qty + ' ' + esc(part.unit)]
        })) : ''
      const missHtml = missing.length ? `<p role="alert">Not enough unreserved stock to start this work order.</p>` +
        table(['Component', '#Needed', '#Free stock', '#Short'],
          missing.map(m => [esc(item(m.itemId).sku + ' · ' + item(m.itemId).name), m.needed, m.available, m.short])) : ''
      dialog('Start build · ' + woCode(w.id), `<form data-type="startWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · ${w.qty} ${esc(w.output.unit)}</p>
        ${missing.length ? missHtml : '<p>These components will move from Inventory into Work in progress.</p>' + pickHtml}
        <div class="fields">${input('reason', 'Reason or shop note', 'Start build ' + woCode(w.id))}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}${missing.length ? '' : '<button class="primary">Issue materials & start</button>'}</div></form>`)
      if (missing.length) return
      $('dialog form').querySelector('input[name=reason]').focus()
      return
    }

    if (type === 'workCost') {
      dialog('Add production cost · ' + woCode(w.id), `<form data-type="workCost">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · Current WIP ${money(w.summary.wip)}</p>
        <div class="fields">
          ${number('minutes', 'Labor minutes', 0, 0)}
          ${number('rate', 'Hourly labor rate ($)', 0, 0, 0.01)}
          ${number('overhead', 'Overhead ($)', 0, 0, 0.01)}
          ${input('person', 'Worked by (optional)', '', false)}
          ${input('reason', 'Description or operation')}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post cost</button></div></form>`)
      const form = $('dialog form'), f = form.elements
      function preview() {
        const mins = Number(f.minutes.value || 0)
        const rate = Math.round(Number(f.rate.value || 0) * 100)
        const oh = Math.round(Number(f.overhead.value || 0) * 100)
        const labor = Number.isInteger(mins) && mins >= 0 && rate >= 0 ? laborCost(mins, rate) : 0
        $('#preview').textContent = `Labor ${money(labor)} + Overhead ${money(oh)} = ${money(labor + oh)} added to WIP.`
      }
      form.oninput = preview
      preview()
      f.minutes.focus()
      return
    }

    if (type === 'finishWork') {
      const stdValue = w.qty * w.output.cost
      const variance = w.summary.wip - stdValue
      dialog('Finish build · ' + woCode(w.id), `<form data-type="finishWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>Receive ${w.qty} ${esc(w.output.unit)} of ${esc(w.output.sku + ' · ' + w.output.name)} into inventory.</p>
        <div class="fields">
          ${select('binId', 'Receive into', binOptions())}
          ${input('lot', 'Lot (optional)', '', false)}
          ${input('serial', 'Serial number', '', Boolean(w.output.serialized))}
          ${input('reason', 'Completion note', 'Finished ' + woCode(w.id))}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Complete build</button></div></form>`)
      const form = $('dialog form'), f = form.elements
      f.serial.closest('label').hidden = !w.output.serialized
      $('#preview').textContent = w.output.costing === 'standard'
        ? `WIP ${money(w.summary.wip)} → Standard inventory value ${money(stdValue)}${variance ? ` · Variance ${money(variance)}` : ''}.`
        : `Transfer full WIP ${money(w.summary.wip)} (${money(Math.round(w.summary.wip / w.qty))} avg per unit) into Inventory.`
      f.binId.focus()
      return
    }

    if (type === 'cancelWork') {
      const explain = w.status === 'Planned'
        ? 'No stock or journal entries have posted yet. Cancelling closes this planned work order.'
        : w.status === 'In progress'
          ? `Reverse ${money(w.summary.wip)} in WIP, restore issued components to their original bins and reverse applied labor/overhead.`
          : 'Reverse the finished stock receipt, variance, applied labor/overhead and restore issued components. Blocked if finished stock has moved.'
      dialog('Cancel work order · ' + woCode(w.id), `<form data-type="cancelWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · ${w.qty} ${esc(w.output.unit)}</p>
        <p>${explain}</p>
        <div class="fields">${input('reason', 'Cancellation reason')}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm cancellation</button></div></form>`)
      $('dialog form').querySelector('input[name=reason]').focus()
    }
  }

  return { render, rows, paper, open }
}
