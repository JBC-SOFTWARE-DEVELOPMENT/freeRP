export const qualityLabels = {
  qmPlan: 'Inspection plan',
  qmLot: 'Inspection lot',
  qmResult: 'Inspection results',
  qmDecide: 'Usage decision',
  qmNcr: 'Non-conformance report',
  qmNcrUpdate: 'NCR / CAPA update'
}

export function formatMeasure(scaledInt, unit = '') {
  if (scaledInt === null || scaledInt === undefined || scaledInt === '') return '—'
  const sign = scaledInt < 0 ? '-' : ''
  const abs = Math.abs(Math.round(scaledInt))
  const whole = Math.floor(abs / 1000)
  const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '')
  const num = sign + whole + (frac ? '.' + frac : '')
  return unit ? `${num} ${unit}` : num
}

export function evaluateSpec(spec, measuredVal, passedBool) {
  if (!spec) return false
  if (spec.kind === 'pass_fail') return Boolean(passedBool)
  if (!Number.isFinite(measuredVal)) return false
  const scaled = Math.round(measuredVal)
  return (spec.minVal == null || scaled >= spec.minVal) && (spec.maxVal == null || scaled <= spec.maxVal)
}

export function supplierQualityScore(lots = [], ncrs = []) {
  const bySup = new Map()
  const row = name => {
    const label = String(name || 'Internal / Unspecified').trim() || 'Internal / Unspecified'
    const key = label.toLowerCase()
    if (!bySup.has(key)) {
      bySup.set(key, { supplier: label, totalLots: 0, decidedLots: 0, accepted: 0, quarantined: 0, scrapped: 0, openNcrs: 0, totalNcrs: 0 })
    }
    return bySup.get(key)
  }
  for (const l of lots) {
    const s = row(l.supplier)
    s.totalLots++
    if (l.status === 'accepted') { s.decidedLots++; s.accepted++ }
    else if (l.status === 'quarantined') { s.decidedLots++; s.quarantined++ }
    else if (l.status === 'scrapped') { s.decidedLots++; s.scrapped++ }
  }
  for (const n of ncrs) {
    const s = row(n.supplier)
    s.totalNcrs++
    if (n.status !== 'closed') s.openNcrs++
  }
  return [...bySup.values()]
    .map(r => ({
      ...r,
      acceptRate: r.decidedLots ? Math.round((r.accepted / r.decidedLots) * 100) : null
    }))
    .sort((a, b) => b.openNcrs - a.openNcrs || a.supplier.localeCompare(b.supplier))
}

export function qualityCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const scale = raw => {
    const s = String(raw ?? '').trim()
    if (!s) return null
    const n = Number(s)
    if (!Number.isFinite(n)) throw new Error('Enter valid numbers for inspection measurements and limits.')
    return Math.round(n * 1000)
  }
  if (type === 'qm-plan') {
    const planIdRaw = fields.get('planId')
    const specsEditable = form.dataset.editableSpecs !== 'false'
    const cmd = {
      type: 'qmPlan',
      name: fields.get('name'),
      itemId: fields.get('itemId') ? Number(fields.get('itemId')) : null,
      triggerType: fields.get('triggerType'),
      sampleSize: Number(fields.get('sampleSize') || 1),
      active: fields.has('active'),
      notes: fields.get('notes') ?? ''
    }
    if (planIdRaw) cmd.planId = Number(planIdRaw)
    else cmd.code = fields.get('code') ?? ''
    if (specsEditable) {
      const specs = form.planSpecs()
      if (!specs.length) throw new Error('Add at least one inspection characteristic.')
      cmd.specs = specs
    }
    return cmd
  }
  if (type === 'qm-lot') {
    return {
      type: 'qmLot',
      lotCode: fields.get('lotCode') ?? '',
      planId: Number(fields.get('planId')),
      itemId: Number(fields.get('itemId')),
      sourceType: fields.get('sourceType'),
      sourceEventId: fields.get('sourceEventId') ? Number(fields.get('sourceEventId')) : null,
      supplier: fields.get('supplier') ?? '',
      binId: Number(fields.get('binId')),
      stockLot: fields.get('stockLot') ?? '',
      serial: fields.get('serial') ?? '',
      qty: Number(fields.get('qty') || 1)
    }
  }
  if (type === 'qm-result') {
    const results = form.lotResults()
    if (!results.length) throw new Error('Enter at least one characteristic test result.')
    return {
      type: 'qmResult',
      lotId: Number(fields.get('lotId')),
      results
    }
  }
  if (type === 'qm-decide') {
    return {
      type: 'qmDecide',
      lotId: Number(fields.get('lotId')),
      decision: fields.get('decision'),
      reason: fields.get('reason'),
      person: fields.get('person') ?? ''
    }
  }
  if (type === 'qm-ncr') {
    return {
      type: 'qmNcr',
      ncrCode: fields.get('ncrCode') ?? '',
      lotId: fields.get('lotId') ? Number(fields.get('lotId')) : null,
      itemId: fields.get('itemId') ? Number(fields.get('itemId')) : null,
      supplier: fields.get('supplier') ?? '',
      severity: fields.get('severity'),
      defectCode: fields.get('defectCode') ?? '',
      summary: fields.get('summary'),
      rootCause: fields.get('rootCause') ?? '',
      containment: fields.get('containment') ?? '',
      correctiveAction: fields.get('correctiveAction') ?? '',
      assignee: fields.get('assignee') ?? ''
    }
  }
  if (type === 'qm-ncr-update') {
    return {
      type: 'qmNcrUpdate',
      ncrId: Number(fields.get('ncrId')),
      status: fields.get('status'),
      severity: fields.get('severity'),
      defectCode: fields.get('defectCode') ?? '',
      rootCause: fields.get('rootCause') ?? '',
      containment: fields.get('containment') ?? '',
      correctiveAction: fields.get('correctiveAction') ?? '',
      assignee: fields.get('assignee') ?? ''
    }
  }
  throw new Error('Unsupported quality form.')
  void scale
}

const triggerLabels = { receiving: 'Receiving', production: 'Production', rma: 'RMA return', manual: 'Manual' }
const sourceLabels = { receipt: 'PO receipt', workOrder: 'Work order', rma: 'Customer return', stock: 'Stock check' }
const lotBadges = { open: ['Open', 'blue'], accepted: ['Accepted', 'green'], quarantined: ['Quarantined', 'orange'], scrapped: ['Scrapped', 'orange'] }
const sevBadges = { minor: ['Minor', 'blue'], major: ['Major', 'orange'], critical: ['Critical', 'orange'] }
const ncrBadges = { open: ['Open', 'orange'], investigating: ['Investigating', 'blue'], action_plan: ['CAPA plan', 'blue'], closed: ['Closed', 'green'] }

export function qualityDesk({
  data, entityId, company, items, bins, binName, binOptions, events, orders, enabled,
  btn, badge, stats, table, list, search, esc, option, dialog, number, input, select, match, sub, saveCsv
}) {
  const scoped = r => r.entityId === entityId
  const item = id => items.find(i => i.id === id)
  const plans = (data.qmPlans ?? []).filter(scoped).reverse()
  const specsAll = data.qmSpecs ?? []
  const lots = (data.qmLots ?? []).filter(scoped).reverse()
  const resultsAll = data.qmResults ?? []
  const ncrs = (data.qmNcrs ?? []).filter(scoped).reverse()

  const planById = new Map(plans.map(p => [p.id, p]))
  const specsByPlan = new Map()
  for (const s of specsAll) {
    if (!specsByPlan.has(s.planId)) specsByPlan.set(s.planId, [])
    specsByPlan.get(s.planId).push(s)
  }
  const resultsByLot = new Map()
  for (const r of resultsAll) {
    if (!resultsByLot.has(r.lotId)) resultsByLot.set(r.lotId, [])
    resultsByLot.get(r.lotId).push(r)
  }

  const openLotsCount = lots.filter(l => l.status === 'open').length
  const decidedLots = lots.filter(l => l.status !== 'open')
  const acceptedCount = lots.filter(l => l.status === 'accepted').length
  const passRate = decidedLots.length ? Math.round((acceptedCount / decidedLots.length) * 100) + '%' : '—'
  const openNcrsCount = ncrs.filter(n => n.status !== 'closed').length
  const activePlansCount = plans.filter(p => p.active).length
  const suppliers = supplierQualityScore(lots, ncrs)

  const specSummary = s => s.kind === 'pass_fail'
    ? 'Pass / Fail'
    : `${s.minVal != null ? formatMeasure(s.minVal) : '−∞'} .. ${s.maxVal != null ? formatMeasure(s.maxVal) : '+∞'}${s.unit ? ' ' + s.unit : ''}`

  function filteredLots() {
    return lots.filter(l => {
      const it = item(l.itemId)
      const pl = planById.get(l.planId)
      return match(l.lotCode, l.stockLot, l.serial, l.supplier, it?.sku ?? '', it?.name ?? '', pl?.code ?? '', pl?.name ?? '')
    })
  }

  function lotRows() {
    const shown = filteredLots()
    const body = shown.map(l => {
      const it = item(l.itemId)
      const pl = planById.get(l.planId)
      const pSpecs = specsByPlan.get(l.planId) ?? []
      const lRes = resultsByLot.get(l.id) ?? []
      const passedCount = lRes.filter(r => r.passed).length
      const [lbl, clr] = lotBadges[l.status] ?? ['Open', 'blue']
      const actions = []
      if (enabled && l.status === 'open') {
        actions.push(btn('qm-result', 'Results', l.id, '', l.lotCode))
        actions.push(btn('qm-decide', 'Decide', l.id, '', l.lotCode))
      }
      actions.push(btn('qm-coa', 'CoA', l.id, '', l.lotCode))
      if (enabled) actions.push(btn('qm-ncr', 'NCR', l.id, '', l.lotCode))
      return [
        btn('qm-coa', sub(l.lotCode, sourceLabels[l.sourceType] ?? l.sourceType), l.id, 'link'),
        sub(it ? `${it.sku} · ${it.name}` : 'Unknown', pl ? `${pl.code} · ${pl.name}` : ''),
        esc((l.stockLot || l.serial || 'General') + (l.supplier ? ` · ${l.supplier}` : '')),
        `${l.qty} ${esc(it?.unit ?? '')}`,
        `${lRes.length}/${pSpecs.length} (${passedCount} pass)`,
        badge(lbl, clr),
        actions.join('')
      ]
    })
    saveCsv?.([
      ['Lot', 'Source', 'Item', 'Plan', 'Supplier', 'Stock lot', 'Bin', 'Qty', 'Tests', 'Status', 'Decision notes', 'Operator'],
      ...shown.map(l => {
        const it = item(l.itemId)
        const pl = planById.get(l.planId)
        const pSpecs = specsByPlan.get(l.planId) ?? []
        const lRes = resultsByLot.get(l.id) ?? []
        return [
          l.lotCode, sourceLabels[l.sourceType] ?? l.sourceType, it ? `${it.sku} · ${it.name}` : '',
          pl?.code ?? '', l.supplier, l.stockLot, binName(l.binId), l.qty,
          `${lRes.length}/${pSpecs.length}`, l.status, l.decisionNotes, l.operator
        ]
      })
    ])
    const target = document.querySelector('#results')
    if (target) {
      target.innerHTML = list('inspection lots', ['Inspection lot', 'Item & plan', 'Stock / supplier', '#Qty', 'Checks', 'Status', ''], body, 'No inspection lots match.')
    }
  }

  function render() {
    document.querySelector('#body').innerHTML = (!enabled
      ? '<section class="notice"><p>Quality inspections and CAPA is turned off. Turn it on in Company setup to record new plans, test results, usage decisions or NCRs. Historical certificates and reports stay available.</p></section>'
      : '') +
      stats([
        ['Open lots', (openLotsCount ? '<i class="amber"></i>' : '') + openLotsCount],
        ['Pass rate', passRate + (decidedLots.length ? `<small>${acceptedCount}/${decidedLots.length} lots</small>` : '')],
        ['Open NCRs', (openNcrsCount ? '<i class="amber"></i>' : '') + openNcrsCount],
        ['Active plans', `${activePlansCount}<small>${plans.length} total</small>`]
      ]) +
      `<section><div class="bar"><h2>Inspection lots</h2><div>${enabled ? btn('qm-lot', 'New inspection lot', '', 'primary') : ''}</div>${search('lot, item, plan or supplier')}</div>
      <div id="results"></div></section>
      <section><div class="bar"><h2>Non-conformance reports &amp; CAPA</h2>${enabled ? btn('qm-ncr', 'New NCR') : ''}</div>
      ${list('ncrs', ['NCR', 'Item & lot', 'Severity', 'Summary', 'Assignee', 'Status', ''], ncrs.map(n => {
        const it = n.itemId ? item(n.itemId) : null
        const lot = n.lotId ? lots.find(l => l.id === n.lotId) : null
        const [sLbl, sClr] = sevBadges[n.severity] ?? ['Major', 'orange']
        const [stLbl, stClr] = ncrBadges[n.status] ?? ['Open', 'orange']
        const act = [
          btn('qm-ncr-print', 'Report', n.id, '', n.ncrCode),
          ...(enabled && n.status !== 'closed' ? [btn('qm-ncr-update', 'Update / CAPA', n.id, '', n.ncrCode)] : [])
        ]
        return [
          btn('qm-ncr-print', sub(n.ncrCode, n.defectCode || n.created.slice(0, 10)), n.id, 'link'),
          esc([it?.sku, lot?.lotCode, n.supplier].filter(Boolean).join(' · ') || 'General'),
          badge(sLbl, sClr),
          esc(n.summary),
          esc(n.assignee || 'Unassigned'),
          badge(stLbl, stClr),
          act.join('')
        ]
      }), 'No non-conformance reports recorded.')}</section>
      <section><div class="bar"><h2>Inspection plans</h2>${enabled ? btn('qm-plan', 'New plan') : ''}</div>
      ${list('inspection plans', ['Plan', 'Item / trigger', '#Sample', 'Characteristics', 'Status', ''], plans.map(p => {
        const it = p.itemId ? item(p.itemId) : null
        const pSpecs = specsByPlan.get(p.id) ?? []
        return [
          sub(p.code, p.name),
          esc((it ? `${it.sku} · ${it.name}` : 'All items') + ' · ' + (triggerLabels[p.triggerType] ?? p.triggerType)),
          p.sampleSize,
          esc(pSpecs.map(s => `${s.name} (${specSummary(s)})`).join('; ')),
          badge(p.active ? 'Active' : 'Inactive', p.active ? 'green' : 'blue'),
          enabled ? btn('qm-plan', 'Edit', p.id, '', p.code) : ''
        ]
      }), 'No inspection plans yet.')}</section>
      <section><div class="bar"><h2>Supplier quality scorecard</h2></div>
      ${list('supplier quality', ['Supplier / source', '#Lots', '#Accepted', '#Quarantined', '#Scrapped', '#Pass %', '#Open NCRs'], suppliers.map(s => [
        esc(s.supplier), s.totalLots, s.accepted, s.quarantined, s.scrapped,
        s.acceptRate === null ? '—' : s.acceptRate + '%', s.openNcrs
      ]), 'No inspection history by supplier yet.')}</section>`
    lotRows()
  }

  function openPlanForm(id) {
    const plan = id ? plans.find(p => p.id === id) : null
    const existingSpecs = plan ? (specsByPlan.get(plan.id) ?? []) : [{ name: '', kind: 'numeric', minVal: null, targetVal: null, maxVal: null, unit: '', required: 1, coaPrint: 1 }]
    const hasLots = plan ? lots.some(l => l.planId === plan.id) : false
    const editableSpecs = !hasLots
    const specRow = (s) => `<div class="spec-row qm-spec-row">
      <label>Characteristic<input data-col="name" maxlength="120" required value="${esc(s.name)}" ${editableSpecs ? '' : 'disabled'}></label>
      <label>Type<select data-col="kind" ${editableSpecs ? '' : 'disabled'}>${option('numeric', 'Numeric range', s.kind === 'numeric')}${option('pass_fail', 'Pass / Fail', s.kind === 'pass_fail')}</select></label>
      <label>Min<input data-col="minVal" type="number" step="0.001" value="${s.minVal != null ? formatMeasure(s.minVal) : ''}" ${editableSpecs && s.kind === 'numeric' ? '' : 'disabled'}></label>
      <label>Target<input data-col="targetVal" type="number" step="0.001" value="${s.targetVal != null ? formatMeasure(s.targetVal) : ''}" ${editableSpecs && s.kind === 'numeric' ? '' : 'disabled'}></label>
      <label>Max<input data-col="maxVal" type="number" step="0.001" value="${s.maxVal != null ? formatMeasure(s.maxVal) : ''}" ${editableSpecs && s.kind === 'numeric' ? '' : 'disabled'}></label>
      <label>Unit<input data-col="unit" maxlength="30" value="${esc(s.unit ?? '')}" ${editableSpecs ? '' : 'disabled'}></label>
      <label><input type="checkbox" data-col="required" ${s.required !== 0 ? 'checked' : ''} ${editableSpecs ? '' : 'disabled'}> Req</label>
      <label><input type="checkbox" data-col="coaPrint" ${s.coaPrint !== 0 ? 'checked' : ''} ${editableSpecs ? '' : 'disabled'}> CoA</label>
      ${editableSpecs ? '<button type="button" class="remove-spec" aria-label="Remove characteristic">×</button>' : '<span></span>'}
    </div>`

    dialog(plan ? `Edit ${plan.code}` : 'New inspection plan', `<form data-type="qm-plan" data-editable-specs="${editableSpecs}">
      ${plan ? `<input type="hidden" name="planId" value="${plan.id}"><input type="hidden" name="itemId" value="${plan.itemId ?? ''}">` : ''}
      <div class="fields">
        ${plan ? `<label>Plan code<input readonly value="${esc(plan.code)}"></label>` : input('code', 'Plan code (optional)', '', false)}
        ${input('name', 'Plan name', plan?.name ?? '')}
        ${plan
          ? `<label>Item<input readonly value="${esc(plan.itemId ? (item(plan.itemId)?.sku + ' · ' + item(plan.itemId)?.name) : 'All items')}"></label>`
          : select('itemId', 'Item (optional)', option('', 'Any item', true) + items.map(i => option(i.id, `${i.sku} · ${i.name}`)).join(''))}
        ${select('triggerType', 'Trigger', Object.entries(triggerLabels).map(([k, v]) => option(k, v, (plan?.triggerType ?? 'receiving') === k)).join(''))}
        ${number('sampleSize', 'Sample size', plan?.sampleSize ?? 1, 1)}
        <label><input type="checkbox" name="active" ${!plan || plan.active ? 'checked' : ''}> Active plan</label>
      </div>
      <div class="stack">${input('notes', 'Notes', plan?.notes ?? '', false)}</div>
      <h3>Inspection characteristics</h3>
      ${!editableSpecs ? '<p>This plan already has inspection lots. Characteristics are locked to keep Certificates of Analysis auditable.</p>' : ''}
      <div id="qm-specs">${existingSpecs.map(specRow).join('')}</div>
      ${editableSpecs ? '<p><button type="button" id="add-spec">+ Add characteristic</button></p>' : ''}
      <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save plan</button></div>
    </form>`)

    const form = document.querySelector('form')
    const box = document.querySelector('#qm-specs')
    const scaleOpt = raw => {
      const s = String(raw ?? '').trim()
      if (!s) return null
      const n = Number(s)
      if (!Number.isFinite(n)) throw new Error('Enter valid numbers for inspection limits.')
      return Math.round(n * 1000)
    }
    const syncRowKinds = () => {
      for (const row of box.querySelectorAll('.spec-row')) {
        const isNum = row.querySelector('[data-col=kind]').value === 'numeric'
        for (const col of ['minVal', 'targetVal', 'maxVal']) {
          const el = row.querySelector(`[data-col=${col}]`)
          el.disabled = !editableSpecs || !isNum
          if (!isNum) el.value = ''
        }
      }
    }
    box.onchange = syncRowKinds
    box.onclick = e => {
      if (e.target.classList.contains('remove-spec') && box.querySelectorAll('.spec-row').length > 1) {
        e.target.closest('.spec-row').remove()
      }
    }
    document.querySelector('#add-spec')?.addEventListener('click', () => {
      box.insertAdjacentHTML('beforeend', specRow({ name: '', kind: 'numeric', minVal: null, targetVal: null, maxVal: null, unit: '', required: 1, coaPrint: 1 }, box.children.length))
    })
    form.planSpecs = () => [...box.querySelectorAll('.spec-row')].map(row => {
      const kind = row.querySelector('[data-col=kind]').value
      return {
        name: row.querySelector('[data-col=name]').value.trim(),
        kind,
        minVal: kind === 'numeric' ? scaleOpt(row.querySelector('[data-col=minVal]').value) : null,
        targetVal: kind === 'numeric' ? scaleOpt(row.querySelector('[data-col=targetVal]').value) : null,
        maxVal: kind === 'numeric' ? scaleOpt(row.querySelector('[data-col=maxVal]').value) : null,
        unit: row.querySelector('[data-col=unit]').value.trim(),
        required: row.querySelector('[data-col=required]').checked,
        coaPrint: row.querySelector('[data-col=coaPrint]').checked
      }
    })
  }

  function openLotForm() {
    const activePlans = plans.filter(p => p.active)
    if (!activePlans.length) {
      dialog('New inspection lot', '<p>Create and activate an inspection plan first.</p><div class="actions">' + btn('qm-plan', 'New plan', '', 'primary') + '</div>')
      return
    }
    const recentSources = events.filter(e => ['receive', 'workOrder', 'finishWork', 'return'].includes(e.type)).slice(0, 40)
    dialog('New inspection lot', `<form data-type="qm-lot">
      <div class="fields">
        ${input('lotCode', 'Lot code (optional)', '', false)}
        ${select('planId', 'Inspection plan', activePlans.map(p => option(p.id, `${p.code} · ${p.name}`)).join(''))}
        ${select('itemId', 'Item', items.map(i => option(i.id, `${i.sku} · ${i.name}`)).join(''))}
        ${select('sourceType', 'Source', Object.entries(sourceLabels).map(([k, v]) => option(k, v)).join(''))}
        ${select('sourceEventId', 'Linked transaction (optional)', option('', 'None') + recentSources.map(e => option(e.id, `#${e.id} · ${e.type} · ${item(e.itemId)?.sku ?? ''} (${e.qty})`)).join(''))}
        ${select('binId', 'Storage bin', binOptions())}
        ${input('stockLot', 'Stock lot (optional)', '', false)}
        ${input('serial', 'Serial number (optional)', '', false)}
        ${number('qty', 'Quantity to inspect', 1, 1)}
        ${input('supplier', 'Supplier / source party', '', false)}
      </div>
      <p id="lot-preview" aria-live="polite"></p>
      <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Create inspection lot</button></div>
    </form>`)
    const f = document.querySelector('form').elements
    const syncPlanItem = () => {
      const pl = planById.get(Number(f.planId.value))
      if (pl?.itemId) f.itemId.value = String(pl.itemId)
      const it = item(Number(f.itemId.value))
      if (it && !f.supplier.value) f.supplier.value = it.supplier
      if (pl) f.qty.value = String(Math.max(1, Number(f.qty.value || pl.sampleSize)))
      document.querySelector('#lot-preview').textContent = pl ? `Plan ${pl.code} checks ${(specsByPlan.get(pl.id) ?? []).length} characteristics.` : ''
    }
    f.planId.onchange = syncPlanItem
    syncPlanItem()
  }

  function openResultForm(lotId) {
    const lot = lots.find(l => l.id === lotId)
    const it = item(lot.itemId)
    const pSpecs = specsByPlan.get(lot.planId) ?? []
    const prev = new Map((resultsByLot.get(lot.id) ?? []).map(r => [r.specId, r]))
    dialog(`Test results · ${lot.lotCode}`, `<form data-type="qm-result">
      <input type="hidden" name="lotId" value="${lot.id}">
      <p><b>${esc(it?.sku + ' · ' + it?.name)}</b> · ${lot.qty} ${esc(it?.unit ?? '')} · Bin ${esc(binName(lot.binId))}</p>
      <div class="stack" id="qm-result-rows">
        ${pSpecs.map(s => {
          const r = prev.get(s.id)
          if (s.kind === 'numeric') {
            return `<div class="res-row qm-res-row" data-spec="${s.id}">
              <div><b>${esc(s.name)}</b><small>Limits ${esc(specSummary(s))}${s.required ? ' · Required' : ''}</small></div>
              <label>Measured (${esc(s.unit || 'units')})<input type="number" step="0.001" data-val value="${r?.measuredVal != null ? formatMeasure(r.measuredVal) : ''}"></label>
              <label>Notes<input data-notes maxlength="120" value="${esc(r?.notes ?? '')}"></label>
              <span data-status class="badge blue">Pending</span>
            </div>`
          }
          return `<div class="res-row qm-res-row" data-spec="${s.id}">
            <div><b>${esc(s.name)}</b><small>Pass / Fail${s.required ? ' · Required' : ''}</small></div>
            <label>Result<select data-pass>${option('1', 'Pass', !r || r.passed === 1)}${option('0', 'Fail', r?.passed === 0)}</select></label>
            <label>Notes<input data-notes maxlength="120" value="${esc(r?.notes ?? '')}"></label>
            <span data-status class="badge green">Pass</span>
          </div>`
        }).join('')}
      </div>
      <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save results</button></div>
    </form>`)

    const specMap = new Map(pSpecs.map(s => [s.id, s]))
    const rowsBox = document.querySelector('#qm-result-rows')
    const refreshBadges = () => {
      for (const row of rowsBox.querySelectorAll('.res-row')) {
        const s = specMap.get(Number(row.dataset.spec))
        const pill = row.querySelector('[data-status]')
        if (s.kind === 'numeric') {
          const raw = row.querySelector('[data-val]').value.trim()
          if (!raw) { pill.className = 'badge blue'; pill.textContent = 'Pending'; continue }
          const ok = evaluateSpec(s, Math.round(Number(raw) * 1000))
          pill.className = 'badge ' + (ok ? 'green' : 'orange')
          pill.textContent = ok ? 'Pass' : 'Fail'
        } else {
          const ok = row.querySelector('[data-pass]').value === '1'
          pill.className = 'badge ' + (ok ? 'green' : 'orange')
          pill.textContent = ok ? 'Pass' : 'Fail'
        }
      }
    }
    rowsBox.oninput = refreshBadges
    rowsBox.onchange = refreshBadges
    refreshBadges()

    document.querySelector('form').lotResults = () => [...rowsBox.querySelectorAll('.res-row')].map(row => {
      const specId = Number(row.dataset.spec)
      const s = specMap.get(specId)
      const notes = row.querySelector('[data-notes]').value.trim()
      if (s.kind === 'numeric') {
        const raw = row.querySelector('[data-val]').value.trim()
        if (!raw) throw new Error(`Enter a measurement for ${s.name}.`)
        const num = Number(raw)
        if (!Number.isFinite(num)) throw new Error(`Enter a valid number for ${s.name}.`)
        return { specId, measuredVal: Math.round(num * 1000), notes }
      }
      return { specId, passed: row.querySelector('[data-pass]').value === '1', notes }
    })
  }

  function openDecisionForm(lotId) {
    const lot = lots.find(l => l.id === lotId)
    const it = item(lot.itemId)
    const pSpecs = specsByPlan.get(lot.planId) ?? []
    const resMap = new Map((resultsByLot.get(lot.id) ?? []).map(r => [r.specId, r]))
    const missingReq = pSpecs.filter(s => s.required && !resMap.has(s.id))
    const failedReq = pSpecs.filter(s => s.required && resMap.get(s.id)?.passed !== 1)
    const canAccept = !missingReq.length && !failedReq.length
    const stockCost = (it?.cost ?? 0) * lot.qty
    dialog(`Usage decision · ${lot.lotCode}`, `<form data-type="qm-decide">
      <input type="hidden" name="lotId" value="${lot.id}">
      <p><b>${esc(it?.sku + ' · ' + it?.name)}</b> · ${lot.qty} ${esc(it?.unit ?? '')} in ${esc(binName(lot.binId))}</p>
      ${missingReq.length ? `<p role="status">Missing required test results: ${esc(missingReq.map(s => s.name).join(', '))}. Record results first.</p>` : ''}
      ${!missingReq.length && failedReq.length ? `<p role="status">Failed characteristics: ${esc(failedReq.map(s => s.name).join(', '))}. Accept is blocked; choose Quarantine or Scrap.</p>` : ''}
      <div class="fields">
        ${select('decision', 'Usage decision', option('accept', 'Accept lot (release to available stock)', canAccept) +
          option('quarantine', 'Quarantine stock (place warehouse hold)', !canAccept) +
          option('scrap', 'Scrap stock (remove stock & expense adjustment)', false))}
        ${input('person', 'Inspector', '', false)}
        ${input('reason', 'Decision notes')}
      </div>
      <p id="decide-preview" aria-live="polite"></p>
      <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary" ${missingReq.length ? 'disabled' : ''}>Confirm decision</button></div>
    </form>`)
    const f = document.querySelector('form').elements
    const preview = () => {
      const d = f.decision.value
      const msg = d === 'accept'
        ? `Marks ${lot.lotCode} Accepted and leaves ${lot.qty} units unrestricted in ${binName(lot.binId)}.`
        : d === 'quarantine'
          ? `Places an atomic Warehouse quarantine hold (code qc) on ${lot.qty} units in ${binName(lot.binId)}, blocking sales, reservations and job issues.`
          : `Atomically scraps ${lot.qty} units from ${binName(lot.binId)} and posts DR Stock adjustments / CR Inventory (est. ${(stockCost / 100).toFixed(2)} at standard cost).`
      document.querySelector('#decide-preview').textContent = msg
    }
    f.decision.onchange = preview
    preview()
  }

  function openCoa(lotId) {
    const lot = lots.find(l => l.id === lotId)
    const it = item(lot.itemId)
    const pl = planById.get(lot.planId)
    const pSpecs = (specsByPlan.get(lot.planId) ?? []).filter(s => s.coaPrint)
    const resMap = new Map((resultsByLot.get(lot.id) ?? []).map(r => [r.specId, r]))
    const [lbl, clr] = lotBadges[lot.status] ?? ['Open', 'blue']
    dialog(`Certificate of Analysis · ${lot.lotCode}`, `<article class="proc-paper">
      <h2>${esc(company(entityId))}</h2>
      <h3>Certificate of Analysis · ${esc(lot.lotCode)}</h3>
      <p><b>Item:</b> ${esc(it ? `${it.sku} · ${it.name}` : '')} · <b>Qty inspected:</b> ${lot.qty} ${esc(it?.unit ?? '')}</p>
      <p><b>Inspection plan:</b> ${esc(pl ? `${pl.code} · ${pl.name}` : '')} · <b>Source:</b> ${esc(sourceLabels[lot.sourceType] ?? lot.sourceType)}${lot.supplier ? ` · <b>Supplier:</b> ${esc(lot.supplier)}` : ''}</p>
      <p><b>Location:</b> ${esc(binName(lot.binId))}${lot.stockLot ? ` · <b>Stock lot:</b> ${esc(lot.stockLot)}` : ''}${lot.serial ? ` · <b>Serial:</b> ${esc(lot.serial)}` : ''}</p>
      <p><b>Status:</b> ${badge(lbl, clr)}${lot.decidedAt ? ` · <b>Decided:</b> ${lot.decidedAt.slice(0, 10)}` : ''}${lot.decisionNotes ? ` · ${esc(lot.decisionNotes)}` : ''}</p>
      ${table(['Characteristic', 'Specification', 'Measured / Result', 'Outcome', 'Notes'], pSpecs.map(s => {
        const r = resMap.get(s.id)
        const measured = !r ? 'Pending' : s.kind === 'numeric' ? formatMeasure(r.measuredVal, s.unit) : (r.passed ? 'Pass' : 'Fail')
        const out = !r ? badge('Pending', 'blue') : badge(r.passed ? 'Pass' : 'Fail', r.passed ? 'green' : 'orange')
        return [esc(s.name), esc(specSummary(s)), esc(measured), out, esc(r?.notes || '—')]
      }))}
      <p><small>Lot created by ${esc(lot.operator || 'System')} on ${lot.created.slice(0, 10)}</small></p>
    </article>
    <div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
  }

  function openNcrForm(lotId) {
    const lot = lotId ? lots.find(l => l.id === lotId) : null
    dialog(lot ? `New NCR · ${lot.lotCode}` : 'New non-conformance report', `<form data-type="qm-ncr">
      <div class="fields">
        ${input('ncrCode', 'NCR code (optional)', '', false)}
        ${select('lotId', 'Inspection lot (optional)', option('', 'None') + lots.map(l => option(l.id, `${l.lotCode} · ${item(l.itemId)?.sku ?? ''}`, lot?.id === l.id)).join(''))}
        ${select('itemId', 'Item (optional)', option('', 'General') + items.map(i => option(i.id, `${i.sku} · ${i.name}`, lot?.itemId === i.id)).join(''))}
        ${input('supplier', 'Supplier', lot?.supplier ?? '', false)}
        ${select('severity', 'Severity', option('minor', 'Minor') + option('major', 'Major', true) + option('critical', 'Critical'))}
        ${input('defectCode', 'Defect code', '', false)}
        ${input('assignee', 'Assignee', '', false)}
      </div>
      <div class="stack">
        ${input('summary', 'Non-conformance summary')}
        ${input('containment', 'Immediate containment action', lot?.status === 'quarantined' ? 'Stock placed on quarantine hold' : '', false)}
        ${input('rootCause', 'Root cause (optional)', '', false)}
        ${input('correctiveAction', 'Corrective action (CAPA, optional)', '', false)}
      </div>
      <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Record NCR</button></div>
    </form>`)
  }

  function openNcrUpdateForm(ncrId) {
    const ncr = ncrs.find(n => n.id === ncrId)
    dialog(`Update CAPA · ${ncr.ncrCode}`, `<form data-type="qm-ncr-update">
      <input type="hidden" name="ncrId" value="${ncr.id}">
      <p><b>${esc(ncr.summary)}</b></p>
      <div class="fields">
        ${select('status', 'Status', Object.entries(ncrBadges).map(([k, [lbl]]) => option(k, lbl, ncr.status === k)).join(''))}
        ${select('severity', 'Severity', Object.entries(sevBadges).map(([k, [lbl]]) => option(k, lbl, ncr.severity === k)).join(''))}
        ${input('defectCode', 'Defect code', ncr.defectCode, false)}
        ${input('assignee', 'Assignee', ncr.assignee, false)}
      </div>
      <div class="stack">
        ${input('containment', 'Containment action', ncr.containment, false)}
        ${input('rootCause', 'Root cause (required to close)', ncr.rootCause, false)}
        ${input('correctiveAction', 'Corrective action (CAPA, required to close)', ncr.correctiveAction, false)}
      </div>
      <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save NCR update</button></div>
    </form>`)
  }

  function openNcrPrint(ncrId) {
    const n = ncrs.find(r => r.id === ncrId)
    const it = n.itemId ? item(n.itemId) : null
    const lot = n.lotId ? lots.find(l => l.id === n.lotId) : null
    const [sLbl, sClr] = sevBadges[n.severity] ?? ['Major', 'orange']
    const [stLbl, stClr] = ncrBadges[n.status] ?? ['Open', 'orange']
    dialog(`NCR Report · ${n.ncrCode}`, `<article class="proc-paper">
      <h2>${esc(company(entityId))}</h2>
      <h3>Non-Conformance &amp; CAPA Report · ${esc(n.ncrCode)}</h3>
      <p><b>Severity:</b> ${badge(sLbl, sClr)} · <b>Status:</b> ${badge(stLbl, stClr)} · <b>Defect code:</b> ${esc(n.defectCode || '—')}</p>
      <p><b>Item:</b> ${esc(it ? `${it.sku} · ${it.name}` : 'General')}${lot ? ` · <b>Inspection lot:</b> ${esc(lot.lotCode)}` : ''}${n.supplier ? ` · <b>Supplier:</b> ${esc(n.supplier)}` : ''}</p>
      <p><b>Assignee:</b> ${esc(n.assignee || 'Unassigned')} · <b>Opened:</b> ${n.created.slice(0, 10)}${n.closedAt ? ` · <b>Closed:</b> ${n.closedAt.slice(0, 10)}` : ''}</p>
      <hr>
      <p><b>Summary:</b> ${esc(n.summary)}</p>
      <p><b>Containment action:</b> ${esc(n.containment || 'None recorded')}</p>
      <p><b>Root cause:</b> ${esc(n.rootCause || 'Pending investigation')}</p>
      <p><b>Corrective action (CAPA):</b> ${esc(n.correctiveAction || 'Pending action plan')}</p>
      <p><small>Recorded by ${esc(n.operator || 'System')}</small></p>
    </article>
    <div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
  }

  function action(act, id) {
    if (act === 'qm-plan') openPlanForm(id)
    else if (act === 'qm-lot') openLotForm()
    else if (act === 'qm-result') openResultForm(id)
    else if (act === 'qm-decide') openDecisionForm(id)
    else if (act === 'qm-coa') openCoa(id)
    else if (act === 'qm-ncr') openNcrForm(id)
    else if (act === 'qm-ncr-update') openNcrUpdateForm(id)
    else if (act === 'qm-ncr-print') openNcrPrint(id)
  }

  return { render, rows: lotRows, action }
}
