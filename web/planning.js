import { mrpPlan, workSummary, effectiveSchedule } from './production.js'

export const planningLabels = {
  forecastCreate: 'Demand forecast plan',
  forecastGenerate: 'Statistical forecast run',
  forecastOverride: 'Forecast bucket override',
  forecastPublish: 'Activate forecast plan',
  planOrderCreate: 'MPS planned order',
  planOrderFirm: 'Firm planned order',
  planOrderConvert: 'Convert planned order',
  planOrderCancel: 'Cancel planned order'
}

const planStatusBadges = {
  draft: ['Draft', 'blue'],
  active: ['Active', 'green'],
  archived: ['Archived', 'blue']
}

const orderStatusBadges = {
  planned: ['Planned', 'blue'],
  firmed: ['Firmed', 'orange'],
  converted: ['Converted', 'green'],
  cancelled: ['Cancelled', 'blue']
}

const forecastMethods = [
  ['moving_avg', 'Moving average (3-period)'],
  ['weighted_avg', 'Weighted moving average (1-2-3)'],
  ['exp_smooth', 'Exponential smoothing (α = 0.30)'],
  ['linear_trend', 'Linear trend regression'],
  ['best_fit', 'Best-fit competition (lowest MAD/MAPE)']
]

const consumptionModes = [
  ['period', 'Period forecast consumption'],
  ['none', 'No consumption (additive)']
]

export function monthSeq(startMonth, count = 6) {
  const m = /^(\d{4})-(\d\d)$/.exec(String(startMonth ?? ''))
  if (!m) throw new Error('Enter a valid start month (YYYY-MM).')
  const y = Number(m[1]), mo = Number(m[2])
  if (mo < 1 || mo > 12) throw new Error('Enter a valid start month (YYYY-MM).')
  const out = []
  const d = new Date(Date.UTC(y, mo - 1, 1))
  for (let i = 0; i < count; i++) {
    out.push(d.toISOString().slice(0, 7))
    d.setUTCMonth(d.getUTCMonth() + 1)
  }
  return out
}

function projectSingle(history, method, horizon) {
  const n = history.length
  if (!n) return Array(horizon).fill(0)
  if (method === 'moving_avg') {
    const k = Math.min(3, n)
    const mean = history.slice(-k).reduce((s, v) => s + v, 0) / k
    return Array(horizon).fill(Math.max(0, Math.round(mean)))
  }
  if (method === 'weighted_avg') {
    const slice = history.slice(-3)
    const weights = slice.map((_, i) => i + 1)
    const wSum = weights.reduce((s, w) => s + w, 0)
    const val = slice.reduce((s, v, i) => s + v * weights[i], 0) / wSum
    return Array(horizon).fill(Math.max(0, Math.round(val)))
  }
  if (method === 'exp_smooth') {
    let level = history[0]
    for (let i = 1; i < n; i++) level = 0.3 * history[i] + 0.7 * level
    return Array(horizon).fill(Math.max(0, Math.round(level)))
  }
  if (method === 'linear_trend') {
    if (n < 2) return Array(horizon).fill(Math.max(0, Math.round(history[0])))
    const meanX = (n - 1) / 2
    const meanY = history.reduce((s, v) => s + v, 0) / n
    let num = 0, den = 0
    for (let i = 0; i < n; i++) {
      num += (i - meanX) * (history[i] - meanY)
      den += (i - meanX) ** 2
    }
    const slope = den > 0 ? num / den : 0
    const intercept = meanY - slope * meanX
    return Array.from({ length: horizon }, (_, h) => Math.max(0, Math.round(intercept + slope * (n + h))))
  }
  throw new Error('Unsupported forecasting method.')
}

function backtestAccuracy(history, method) {
  const n = history.length
  if (n < 2) return { mad: 0, mapeBps: 0 }
  const start = Math.min(2, n - 1)
  let absSum = 0, pctSum = 0, count = 0, nonZeroCount = 0
  for (let t = start; t < n; t++) {
    const pred = projectSingle(history.slice(0, t), method, 1)[0]
    const err = Math.abs(history[t] - pred)
    absSum += err
    count += 1
    if (history[t] > 0) {
      pctSum += err / history[t]
      nonZeroCount += 1
    }
  }
  return {
    mad: count > 0 ? Math.round((absSum / count) * 10) : 0,
    mapeBps: nonZeroCount > 0 ? Math.round((pctSum / nonZeroCount) * 10000) : 0
  }
}

export function statisticalForecast(history = [], method = 'moving_avg', horizon = 6) {
  const clean = history.map(v => Math.max(0, Number(v) || 0))
  const candidates = ['moving_avg', 'weighted_avg', 'exp_smooth', 'linear_trend']
  if (method === 'best_fit') {
    let best = null
    for (const m of candidates) {
      const acc = backtestAccuracy(clean, m)
      if (!best || acc.mad < best.mad || (acc.mad === best.mad && acc.mapeBps < best.mapeBps)) {
        best = { modelUsed: m, ...acc }
      }
    }
    return {
      modelUsed: best.modelUsed,
      forecast: projectSingle(clean, best.modelUsed, horizon),
      mad: best.mad,
      mapeBps: best.mapeBps
    }
  }
  if (!candidates.includes(method)) throw new Error('Choose a valid statistical forecasting method.')
  const acc = backtestAccuracy(clean, method)
  return {
    modelUsed: method,
    forecast: projectSingle(clean, method, horizon),
    mad: acc.mad,
    mapeBps: acc.mapeBps
  }
}

export function buildMpsGrid({
  periods = [],
  onHand = 0,
  safetyStock = 0,
  forecastByPeriod = {},
  actualDemandByPeriod = {},
  scheduledReceiptsByPeriod = {},
  plannedReceiptsByPeriod = {},
  consumptionMode = 'period'
}) {
  let pab = onHand
  const rows = []
  let shortagePeriods = 0
  let minProjectedOnHand = periods.length ? Infinity : onHand
  let totalForecast = 0, totalActual = 0, totalPlannedSupply = 0

  for (let i = 0; i < periods.length; i++) {
    const period = periods[i]
    const forecast = forecastByPeriod[period] ?? 0
    const actualDemand = actualDemandByPeriod[period] ?? 0
    const consumed = consumptionMode === 'none' ? 0 : Math.min(forecast, actualDemand)
    const unconsumed = consumptionMode === 'none' ? forecast : Math.max(0, forecast - actualDemand)
    const grossReq = actualDemand + unconsumed
    const scheduledReceipts = scheduledReceiptsByPeriod[period] ?? 0
    const plannedReceipts = plannedReceiptsByPeriod[period] ?? 0
    const totalSupply = scheduledReceipts + plannedReceipts
    pab = pab + totalSupply - grossReq
    const netShortage = Math.max(0, safetyStock - pab)

    // Discrete ATP: bucket supply (plus onHand at i=0) minus actual orders until next supply bucket
    let atp = 0
    if (i === 0 || totalSupply > 0) {
      let committed = actualDemand
      for (let j = i + 1; j < periods.length; j++) {
        const nextSup = (scheduledReceiptsByPeriod[periods[j]] ?? 0) + (plannedReceiptsByPeriod[periods[j]] ?? 0)
        if (nextSup > 0) break
        committed += actualDemandByPeriod[periods[j]] ?? 0
      }
      atp = (i === 0 ? onHand : 0) + totalSupply - committed
    }

    if (netShortage > 0) shortagePeriods += 1
    if (pab < minProjectedOnHand) minProjectedOnHand = pab
    totalForecast += forecast
    totalActual += actualDemand
    totalPlannedSupply += plannedReceipts

    rows.push({
      period,
      forecast,
      actualDemand,
      consumed,
      unconsumed,
      grossReq,
      scheduledReceipts,
      plannedReceipts,
      totalSupply,
      projectedOnHand: pab,
      netShortage,
      atp
    })
  }
  return {
    rows,
    summary: {
      shortagePeriods,
      minProjectedOnHand: minProjectedOnHand === Infinity ? onHand : minProjectedOnHand,
      totalForecast,
      totalActual,
      totalPlannedSupply
    }
  }
}

export function planningCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  if (type === 'pln-plan') {
    return {
      type: 'forecastCreate',
      planCode: fields.get('planCode') ?? '',
      name: fields.get('name'),
      method: fields.get('method'),
      startMonth: fields.get('startMonth'),
      horizonMonths: Number(fields.get('horizonMonths')),
      consumptionMode: fields.get('consumptionMode'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'pln-generate') {
    const itemIdRaw = fields.get('itemId')
    return {
      type: 'forecastGenerate',
      planId: Number(fields.get('planId')),
      itemIds: itemIdRaw ? [Number(itemIdRaw)] : undefined,
      overwriteOverrides: Boolean(fields.get('overwriteOverrides'))
    }
  }
  if (type === 'pln-override') {
    const raw = fields.get('overrideQty')
    return {
      type: 'forecastOverride',
      planId: Number(fields.get('planId')),
      itemId: Number(fields.get('itemId')),
      period: fields.get('period'),
      overrideQty: raw === '' ? null : Number(raw),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'pln-publish') {
    return {
      type: 'forecastPublish',
      planId: Number(fields.get('planId')),
      status: fields.get('status')
    }
  }
  if (type === 'pln-order') {
    const planIdRaw = fields.get('planId')
    return {
      type: 'planOrderCreate',
      planNo: fields.get('planNo') ?? '',
      planId: planIdRaw ? Number(planIdRaw) : undefined,
      itemId: Number(fields.get('itemId')),
      orderKind: fields.get('orderKind'),
      qty: Number(fields.get('qty')),
      dueDate: fields.get('dueDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'pln-firm') {
    return {
      type: 'planOrderFirm',
      plannedOrderId: Number(fields.get('plannedOrderId')),
      qty: Number(fields.get('qty')),
      dueDate: fields.get('dueDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'pln-convert') {
    return {
      type: 'planOrderConvert',
      plannedOrderId: Number(fields.get('plannedOrderId')),
      postingDate: fields.get('postingDate'),
      dueDate: fields.get('dueDate')
    }
  }
  if (type === 'pln-cancel') {
    return {
      type: 'planOrderCancel',
      plannedOrderId: Number(fields.get('plannedOrderId')),
      reason: fields.get('reason')
    }
  }
  throw new Error('Unsupported planning form.')
}

let chosenIncludeSafety = true
let chosenShortagesOnly = false

export function planningDesk({
  data, entityId, company, items, orders, events, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, sum, match, sub = null, canOrder = false, saveCsv, enabled = true
}) {
  const scoped = r => r.entityId === entityId
  const catalog = new Map(items.map(i => [i.id, i]))
  const item = id => catalog.get(id)
  const subCell = sub || ((n, d) => `<b>${esc(n)}</b><small>${esc(d)}</small>`)
  const today = new Date().toISOString().slice(0, 10)
  const nextMonthDate = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 7)

  const plans = (data.forecastPlans ?? []).filter(scoped).reverse()
  const forecastLines = data.forecastLines ?? []
  const plannedOrders = (data.plannedOrders ?? []).filter(scoped).reverse()
  const stock = (data.stock ?? []).filter(s => item(s.itemId)?.entityId === entityId)
  const planningParams = (data.planningParams ?? []).filter(scoped)
  const purchaseOrders = (data.purchaseOrders ?? []).filter(scoped)

  const boms = events.filter(e => e.type === 'bom')
  const dueByWork = new Map((data.workDates ?? []).map(d => [d.workId, d.due]))
  const childrenBySource = new Map()
  for (const e of [...events].reverse()) {
    if (!e.sourceId) continue
    if (!childrenBySource.has(e.sourceId)) childrenBySource.set(e.sourceId, [])
    childrenBySource.get(e.sourceId).push(e)
  }
  const workOrders = events.filter(e => e.type === 'workOrder').map(w => {
    const summary = workSummary(childrenBySource.get(w.id) ?? [])
    const sched = effectiveSchedule(w, dueByWork.get(w.id), data.workPlans ?? [])
    return { ...w, status: summary.status, plannedStart: sched.plannedStart, due: sched.due }
  })
  const openSalesOrders = (data.sales ?? [])
    .filter(s => scoped(s) && s.type === 'estimate' && (s.remaining ?? 0) > 0 && (s.qty ?? 0) > 0)
    .map(s => ({ id: s.id, itemId: s.itemId, qty: s.qty, due: s.due || today }))

  const computeMrp = () => mrpPlan({
    workOrders,
    boms,
    bomParts: data.bomParts ?? [],
    stock,
    items,
    orders,
    purchaseOrders,
    poConfirmations: data.poConfirmations ?? [],
    salesOrders: openSalesOrders,
    planningParams,
    includeSafetyStock: chosenIncludeSafety,
    today
  })
  let mrp = computeMrp()

  let selectedPlanId = plans.find(p => p.status === 'active')?.id ?? plans[0]?.id ?? null
  let selectedItemId = items[0]?.id ?? null

  const activePlanCount = plans.filter(p => p.status === 'active').length
  const totalForecastUnits = selectedPlanId
    ? sum(forecastLines.filter(l => l.planId === selectedPlanId), l => l.effectiveQty)
    : 0
  const openPlanned = plannedOrders.filter(o => ['planned', 'firmed'].includes(o.status))

  function actualDemandMap(itemId) {
    const map = {}
    const unshipped = new Set(events.filter(e => e.type === 'unship' && e.sourceId).map(e => e.sourceId))
    for (const e of events) {
      if (e.itemId !== itemId) continue
      const p = e.postingDate.slice(0, 7)
      if (e.type === 'sale' || (e.type === 'ship' && !unshipped.has(e.id))) {
        map[p] = (map[p] ?? 0) + e.qty
      } else if (e.type === 'return' || e.type === 'credit') {
        const src = events.find(x => x.id === e.sourceId)
        if (src && (src.type === 'sale' || src.type === 'invoice')) map[p] = Math.max(0, (map[p] ?? 0) - e.qty)
      }
    }
    return map
  }

  function scheduledReceiptsMap(itemId) {
    const map = {}
    const poOrderEvents = new Map(events.filter(e => e.type === 'order').map(e => [e.orderId, e]))
    for (const o of orders) {
      if (o.itemId !== itemId || o.open <= 0) continue
      const ev = poOrderEvents.get(o.id)
      const baseDate = ev?.postingDate ?? o.created.slice(0, 10)
      const lead = item(itemId)?.leadDays ?? 0
      const eta = new Date(Date.parse(baseDate + 'T00:00:00Z') + lead * 86400000).toISOString().slice(0, 7)
      map[eta] = (map[eta] ?? 0) + o.open
    }
    const woDates = new Map((data.workDates ?? []).map(d => [d.workId, d.due]))
    const finished = new Set(events.filter(e => e.type === 'finishWork' || e.type === 'cancelWork').map(e => e.sourceId))
    for (const e of events) {
      if (e.type === 'workOrder' && e.itemId === itemId && !finished.has(e.id)) {
        const dueP = (woDates.get(e.id) ?? e.postingDate).slice(0, 7)
        map[dueP] = (map[dueP] ?? 0) + e.qty
      }
    }
    return map
  }

  function mpsGridHtml() {
    const container = document.querySelector('#pln-mps-grid')
    if (!container) return
    if (!items.length) {
      container.innerHTML = '<p class="empty">Create items in Inventory to inspect time-phased MPS schedules.</p>'
      return
    }
    const plan = plans.find(p => p.id === selectedPlanId)
    const it = item(selectedItemId) ?? items[0]
    const periods = plan ? monthSeq(plan.startMonth, plan.horizonMonths) : monthSeq(nextMonthDate, 6)
    const onHand = sum(stock.filter(s => s.itemId === it.id), s => s.qty)
    const fcMap = {}
    if (plan) {
      for (const l of forecastLines) {
        if (l.planId === plan.id && l.itemId === it.id) fcMap[l.period] = l.effectiveQty
      }
    }
    const planRecMap = {}
    for (const po of openPlanned) {
      if (po.itemId === it.id) planRecMap[po.period] = (planRecMap[po.period] ?? 0) + po.qty
    }
    const grid = buildMpsGrid({
      periods,
      onHand,
      safetyStock: it.min ?? 0,
      forecastByPeriod: fcMap,
      actualDemandByPeriod: actualDemandMap(it.id),
      scheduledReceiptsByPeriod: scheduledReceiptsMap(it.id),
      plannedReceiptsByPeriod: planRecMap,
      consumptionMode: plan?.consumptionMode ?? 'period'
    })
    container.innerHTML = `<p>Item <b>${esc(it.sku)} · ${esc(it.name)}</b> · On hand: <b>${onHand}</b> · Safety stock: <b>${it.min}</b> · Lead time: <b>${it.leadDays}d</b> · Min POH: <b>${grid.summary.minProjectedOnHand}</b></p>` +
      table(
        ['Period', '#Fcst', '#Sales', '#Open Fcst', '#Gross', '#Sched', '#Planned', '#Proj OH', '#Short', '#ATP', ''],
        grid.rows.map(r => [
          r.period, r.forecast, r.actualDemand, r.unconsumed, r.grossReq, r.scheduledReceipts, r.plannedReceipts,
          r.projectedOnHand,
          r.netShortage > 0 ? badge(String(r.netShortage), 'orange') : '0',
          r.atp,
          enabled && plan ? btn('pln-override', 'Override', `${plan.id}:${it.id}:${r.period}`, '', r.period) : ''
        ])
      )
  }

  function mrpRowsHtml() {
    const el = document.querySelector('#pln-mrp-results')
    if (!el) return
    const visible = mrp.rows.filter(r => {
      if (chosenShortagesOnly && r.short <= 0 && r.lateQty <= 0) return false
      const part = item(r.itemId)
      return match(part?.sku ?? '', part?.name ?? '', r.action, r.earliestNeed, r.orderBy)
    })
    const rowsData = visible.map(r => {
      const part = item(r.itemId)
      const incoming = r.onOrder + r.inProduction
      const driverParts = []
      if (r.woQty) driverParts.push(`WO ${r.woQty}`)
      if (r.salesQty) driverParts.push(`Quote ${r.salesQty}`)
      if (r.safetyQty) driverParts.push(`Safety ${r.safetyQty}`)
      const timing = r.urgent
        ? badge((r.action === 'make' ? 'Start now · ' : 'Order now · ') + r.orderBy, 'orange')
        : r.lateQty
          ? badge('Arrives late · ' + r.lateDate, 'orange')
          : esc(r.orderBy)
      const acts = []
      if (r.action === 'make' && r.short > 0 && r.bomId) {
        const clampStart = r.orderBy < today ? today : r.orderBy
        const clampDue = r.earliestNeed < today ? today : r.earliestNeed
        acts.push(`<button type="button" data-do="prod-sub" data-id="${r.bomId}" data-qty="${r.suggestedQty}" data-start="${clampStart}" data-due="${clampDue}" data-name="${esc(part.sku)}" aria-description="${esc(part.sku + ' · ' + part.name)}">Plan WO</button>`)
      } else if (canOrder && r.short > 0) {
        acts.push(btn('order', 'Order', part.id, '', part.sku + ' · ' + part.name))
      }
      acts.push(btn('pln-focus-mps', 'MPS', part.id, '', part.sku))
      return [
        btn('detail', subCell(part.name, part.sku), part.id, 'link'),
        badge(r.action === 'make' ? 'Make' : 'Buy', r.action === 'make' ? 'blue' : 'green'),
        esc(driverParts.join(' · ') || '—'),
        `${r.needed} ${esc(part.unit)}`,
        incoming ? subCell(String(r.onHand), `+${incoming} incoming`) : r.onHand,
        r.short ? badge(r.short + ' short', 'orange') : '0',
        `${timing}<small>Need ${esc(r.earliestNeed)}</small>`,
        acts.join('')
      ]
    })
    el.innerHTML = list('MRP action board',
      ['Item', 'Action', 'Drivers', '#Needed', '#Available', '#Short', 'Order / Start by', ''],
      rowsData,
      'No open work-order, customer quote, or safety-stock requirements right now.')
  }

  function planRowsHtml() {
    const filtered = plans.filter(p => match(p.planCode, p.name, p.method, p.startMonth, p.status))
    const body = filtered.map(p => {
      const lines = forecastLines.filter(l => l.planId === p.id)
      const [lbl, clr] = planStatusBadges[p.status] ?? ['Draft', 'blue']
      const actions = []
      if (enabled && p.status !== 'archived') {
        actions.push(btn('pln-generate', 'Generate forecast', p.id, '', p.planCode))
        if (p.status === 'draft') actions.push(btn('pln-publish', 'Activate plan', p.id, '', p.planCode))
      }
      actions.push(btn('pln-paper', 'S&OP report', p.id, '', p.planCode))
      return [
        btn('pln-paper', p.planCode, p.id, 'link'),
        esc(p.name),
        esc(`${p.method} · ${p.consumptionMode}`),
        esc(`${p.startMonth} (${p.horizonMonths} mo)`),
        sum(lines, l => l.effectiveQty),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#pln-plan-list').innerHTML = list('demand forecast plans',
      ['Plan #', 'Name', 'Method & Consumption', 'Horizon', '#Total Units', 'Status', ''], body,
      'No demand forecast plans created yet.')
    saveCsv([
      ['Record', 'Number', 'Item', 'KindOrMethod', 'PeriodOrDue', 'Qty', 'Status'],
      ...mrp.rows.map(r => ['MRP', r.action, item(r.itemId)?.sku ?? '', `WO:${r.woQty}/SO:${r.salesQty}/Safety:${r.safetyQty}`, r.orderBy, r.short, r.urgent ? 'Urgent' : 'Open']),
      ...filtered.map(p => ['ForecastPlan', p.planCode, p.name, p.method, p.startMonth, sum(forecastLines.filter(l => l.planId === p.id), l => l.effectiveQty), p.status]),
      ...plannedOrders.map(o => ['PlannedOrder', o.planNo, item(o.itemId)?.sku ?? '', o.orderKind, o.dueDate, o.qty, o.status])
    ])
  }

  function orderRowsHtml() {
    const filtered = plannedOrders.filter(o => {
      const it = item(o.itemId)
      return match(o.planNo, it?.sku ?? '', it?.name ?? '', o.orderKind, o.dueDate, o.status)
    })
    const body = filtered.map(o => {
      const it = item(o.itemId)
      const [lbl, clr] = orderStatusBadges[o.status] ?? ['Planned', 'blue']
      const actions = []
      if (enabled && o.status === 'planned') actions.push(btn('pln-firm', 'Firm', o.id, '', o.planNo))
      if (enabled && (o.status === 'planned' || o.status === 'firmed')) {
        actions.push(btn('pln-convert', o.orderKind === 'work' ? 'Convert to WO' : 'Convert to PO', o.id, '', o.planNo))
        actions.push(btn('pln-cancel', 'Cancel', o.id, '', o.planNo))
      }
      const convertedRef = o.targetOrderId ? 'PO-' + o.targetOrderId : o.targetWorkEventId ? 'WO #' + o.targetWorkEventId : '—'
      return [
        esc(o.planNo),
        esc(it ? `${it.sku} · ${it.name}` : ''),
        esc(o.orderKind === 'work' ? 'Work order' : 'Purchase order'),
        o.qty,
        `${o.releaseDate} → ${o.dueDate}`,
        esc(convertedRef),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#pln-order-list').innerHTML = list('planned supply orders',
      ['Planned #', 'Item', 'Supply Type', '#Qty', 'Release → Due', 'Released Doc', 'Status', ''], body,
      'No planned supply orders created yet.')
  }

  function render() {
    mrp = computeMrp()
    const mrpShortCount = mrp.rows.filter(r => r.short > 0).length
    const urgentLateCount = mrp.rows.filter(r => r.urgent || r.lateQty > 0).length
    const reqBtn = canOrder && mrp.buyShortages.length
      ? btn('pln-requisition', 'Create requisition for shortages', '', 'primary')
      : ''

    document.querySelector('#body').innerHTML =
      stats([
        ['MRP shortages', (mrpShortCount ? '<i class="amber"></i>' : '') + mrpShortCount],
        ['Urgent / late', (urgentLateCount ? '<i class="amber"></i>' : '') + urgentLateCount],
        ['Open planned orders', openPlanned.length],
        ['Active demand plans', activePlanCount + `<small>${totalForecastUnits} units</small>`]
      ]) +
      `<section>
        <div class="bar">
          <h2>Unified MRP action board</h2>
          <div class="actions">
            ${reqBtn}
            ${enabled ? btn('pln-new-order', 'New planned order') : ''}
            ${search('SKU, item, plans or planned orders')}
          </div>
        </div>
        <p>Live multi-level netting across work orders, open quotes, open POs, and safety stock. No batch run required.</p>
        <div class="actions" style="margin-bottom:12px">
          <label><input type="checkbox" id="pln-toggle-safety" ${chosenIncludeSafety ? 'checked' : ''}> Include safety stock</label>
          <label><input type="checkbox" id="pln-toggle-short" ${chosenShortagesOnly ? 'checked' : ''}> Shortages &amp; late only</label>
        </div>
        <div id="pln-mrp-results"></div>
      </section>
      <section id="pln-mps-section">
        <div class="bar">
          <h2>Master Production Schedule (MPS) &amp; Projected Available Balance</h2>
          <div class="actions">
            ${plans.length ? `<label>Plan<select id="pln-plan-select">${plans.map(p => option(p.id, `${p.planCode} · ${p.name} (${p.status})`, p.id === selectedPlanId)).join('')}</select></label>` : ''}
            ${items.length ? `<label>Item<select id="pln-item-select">${items.map(i => option(i.id, `${i.sku} · ${i.name}`, i.id === selectedItemId)).join('')}</select></label>` : ''}
          </div>
        </div>
        <p>${enabled ? 'Statistical demand planning, forecast consumption, net requirements, and ATP.' : 'Planning writes disabled in Company setup.'}</p>
        <div id="pln-mps-grid"></div>
      </section>
      <section>
        <div class="bar"><h2>MPS Planned Purchase &amp; Work Orders</h2></div>
        <div id="pln-order-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>Demand Forecast Plans</h2>
          <div class="actions">
            ${enabled ? btn('pln-new-plan', 'New forecast plan', '', 'primary') : ''}
          </div>
        </div>
        <div id="pln-plan-list"></div>
      </section>`

    const sToggle = document.querySelector('#pln-toggle-safety')
    if (sToggle) sToggle.onchange = () => { chosenIncludeSafety = sToggle.checked; render() }
    const shToggle = document.querySelector('#pln-toggle-short')
    if (shToggle) shToggle.onchange = () => { chosenShortagesOnly = shToggle.checked; mrpRowsHtml() }
    const pSel = document.querySelector('#pln-plan-select')
    if (pSel) pSel.onchange = () => { selectedPlanId = +pSel.value; mpsGridHtml() }
    const iSel = document.querySelector('#pln-item-select')
    if (iSel) iSel.onchange = () => { selectedItemId = +iSel.value; mpsGridHtml() }
    rows()
  }

  function rows() {
    mrpRowsHtml()
    mpsGridHtml()
    planRowsHtml()
    orderRowsHtml()
  }

  function openPaper(planId) {
    const p = plans.find(x => x.id === planId)
    if (!p) return
    const periods = monthSeq(p.startMonth, p.horizonMonths)
    const pLines = forecastLines.filter(l => l.planId === p.id)
    const itemIds = [...new Set(pLines.map(l => l.itemId))]
    const rowsData = itemIds.map(id => {
      const it = item(id)
      const byPeriod = new Map(pLines.filter(l => l.itemId === id).map(l => [l.period, l]))
      const firstLine = pLines.find(l => l.itemId === id)
      return [
        esc(it?.sku ?? ''),
        esc(it?.name ?? ''),
        esc(firstLine?.modelUsed ?? p.method),
        firstLine?.mapeBps ? `${(firstLine.mapeBps / 100).toFixed(1)}%` : '—',
        ...periods.map(per => byPeriod.get(per)?.effectiveQty ?? 0)
      ]
    })
    dialog('S&OP Demand Plan & MPS Report · ' + esc(p.planCode), `<div class="proc-paper">
      <h2>S&amp;OP Demand Plan &amp; MPS Report · ${esc(p.planCode)}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')}<br>
      <b>Plan Name:</b> ${esc(p.name)} · <b>Status:</b> ${esc(p.status)}<br>
      <b>Method:</b> ${esc(p.method)} · <b>Consumption Mode:</b> ${esc(p.consumptionMode)} · <b>Horizon:</b> ${esc(p.startMonth)} (${p.horizonMonths} months)</p>
      <h3>Forecast Quantities by Period</h3>
      ${rowsData.length ? table(['SKU', 'Item', 'Model Used', 'MAPE', ...periods.map(x => '#' + x)], rowsData) : '<p class="empty">No forecast lines generated yet.</p>'}
      <h3>Planned Supply Orders (${plannedOrders.length})</h3>
      ${plannedOrders.length ? table(['Planned #', 'Item', 'Kind', '#Qty', 'Release', 'Due', 'Status'], plannedOrders.map(o => [
        esc(o.planNo), esc(item(o.itemId)?.sku ?? ''), esc(o.orderKind), o.qty, o.releaseDate, o.dueDate, esc(o.status)
      ])) : '<p class="empty">No planned orders.</p>'}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function action(type, id, control) {
    if (type === 'pln-focus-mps') {
      selectedItemId = id
      const iSel = document.querySelector('#pln-item-select')
      if (iSel) iSel.value = String(id)
      mpsGridHtml()
      document.querySelector('#pln-mps-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    if (!enabled && type !== 'pln-paper') {
      return dialog('Module disabled', '<p>Enable the Demand Planning module in Company setup first.</p>' + btn('close', 'Close'))
    }
    if (type === 'pln-paper') return openPaper(id)

    if (type === 'pln-new-plan') {
      dialog('Create Demand Forecast Plan', `<form data-type="pln-plan">
        <div class="fields">
          ${input('planCode', 'Plan code (optional auto)', '', false)}
          ${input('name', 'Plan name')}
          ${select('method', 'Forecasting method', forecastMethods.map(([v, l]) => option(v, l, v === 'best_fit')).join(''))}
          <label>Start month<input type="month" required name="startMonth" value="${nextMonthDate}"></label>
          ${number('horizonMonths', 'Horizon (months)', 6, 1, 1)}
          ${select('consumptionMode', 'Forecast consumption', consumptionModes.map(([v, l]) => option(v, l)).join(''))}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Create plan</button></div>
      </form>`)
      document.querySelector('dialog form [name=name]').focus()
      return
    }

    if (type === 'pln-generate') {
      const p = plans.find(x => x.id === id)
      dialog('Generate Statistical Forecast · ' + esc(p.planCode), `<form data-type="pln-generate">
        <input type="hidden" name="planId" value="${p.id}">
        <p>Run <b>${esc(p.method)}</b> across historical sales and dispatches before ${esc(p.startMonth)}.</p>
        <div class="fields">
          ${select('itemId', 'Scope', option('', 'All stocked/catalog items') + items.map(i => option(i.id, `${i.sku} · ${i.name}`)).join(''))}
          <label><input type="checkbox" name="overwriteOverrides" value="1"> Reset manual bucket overrides</label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Run forecast</button></div>
      </form>`)
      return
    }

    if (type === 'pln-override') {
      const rawKey = control?.dataset?.id ?? String(id)
      const [pid, iid, period] = String(rawKey).split(':')
      const existing = forecastLines.find(l => l.planId === +pid && l.itemId === +iid && l.period === period)
      const it = item(+iid)
      dialog('Override Forecast Bucket · ' + esc(it?.sku ?? '') + ' · ' + esc(period), `<form data-type="pln-override">
        <input type="hidden" name="planId" value="${+pid}">
        <input type="hidden" name="itemId" value="${+iid}">
        <input type="hidden" name="period" value="${esc(period)}">
        <p>Statistical baseline: <b>${existing?.statQty ?? 0}</b> · Current effective: <b>${existing?.effectiveQty ?? 0}</b></p>
        <div class="fields">
          ${number('overrideQty', 'Override quantity (blank clears override)', existing?.effectiveQty ?? 0, 0, 1)}
          ${input('notes', 'Override reason / S&OP notes (optional)', existing?.notes ?? '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save override</button></div>
      </form>`)
      const inp = document.querySelector('dialog form [name=overrideQty]')
      inp.required = false
      inp.focus()
      return
    }

    if (type === 'pln-publish') {
      const p = plans.find(x => x.id === id)
      dialog('Activate Demand Plan · ' + esc(p.planCode), `<form data-type="pln-publish">
        <input type="hidden" name="planId" value="${p.id}">
        <p>Set <b>${esc(p.name)}</b> as Active (supersedes any prior active plan) or Archive it.</p>
        <div class="fields">
          ${select('status', 'Plan status', option('active', 'Active S&OP plan') + option('archived', 'Archived'))}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save status</button></div>
      </form>`)
      return
    }

    if (type === 'pln-new-order') {
      if (!items.length) return dialog('No items', '<p>Add items in Inventory first.</p>' + btn('close', 'Close'))
      dialog('New MPS Planned Supply Order', `<form data-type="pln-order">
        <div class="fields">
          ${input('planNo', 'Planned order # (optional auto)', '', false)}
          ${select('itemId', 'Item', items.map(i => option(i.id, `${i.sku} · ${i.name}`, i.id === selectedItemId)).join(''))}
          ${select('orderKind', 'Supply type', option('purchase', 'Planned Purchase Order') + option('work', 'Planned Work Order (requires BOM)'))}
          ${number('qty', 'Planned quantity', 10, 1, 1)}
          <label>Due date<input type="date" required name="dueDate" value="${today}" min="${today}"></label>
          ${plans.length ? select('planId', 'Link demand plan (optional)', option('', 'None') + plans.map(p => option(p.id, `${p.planCode} · ${p.name}`, p.id === selectedPlanId)).join('')) : ''}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Create planned order</button></div>
      </form>`)
      return
    }

    if (type === 'pln-firm') {
      const o = plannedOrders.find(x => x.id === id)
      dialog('Firm Planned Order · ' + esc(o.planNo), `<form data-type="pln-firm">
        <input type="hidden" name="plannedOrderId" value="${o.id}">
        <div class="fields">
          ${number('qty', 'Firmed quantity', o.qty, 1, 1)}
          <label>Due date<input type="date" required name="dueDate" value="${o.dueDate}" min="${today}"></label>
          ${input('notes', 'Notes (optional)', o.notes, false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Firm order</button></div>
      </form>`)
      return
    }

    if (type === 'pln-convert') {
      const o = plannedOrders.find(x => x.id === id)
      const it = item(o.itemId)
      const safeDue = o.dueDate >= today ? o.dueDate : today
      dialog('Convert Planned Order · ' + esc(o.planNo), `<form data-type="pln-convert">
        <input type="hidden" name="plannedOrderId" value="${o.id}">
        <p>Convert <b>${esc(o.planNo)}</b> (${esc(it?.sku ?? '')} × ${o.qty}) into a live <b>${o.orderKind === 'work' ? 'Manufacturing Work Order' : 'Purchase Order'}</b>.</p>
        <div class="fields">
          <label>Order posting date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          <label>Due date<input type="date" required name="dueDate" value="${safeDue}" min="${today}"></label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Convert now</button></div>
      </form>`)
      return
    }

    if (type === 'pln-cancel') {
      const o = plannedOrders.find(x => x.id === id)
      dialog('Cancel Planned Order · ' + esc(o.planNo), `<form data-type="pln-cancel">
        <input type="hidden" name="plannedOrderId" value="${o.id}">
        <div class="fields">${input('reason', 'Cancellation reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Cancel order</button></div>
      </form>`)
    }
  }

  return { render, rows, action, buyShortages: () => mrp.buyShortages }
}
