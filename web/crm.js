export const crmLabels = {
  crmOppCreate: 'Sales opportunity',
  crmOppStage: 'Opportunity stage update',
  crmOppConvert: 'Convert opportunity to quote',
  crmActivityCreate: 'CRM activity',
  crmActivityComplete: 'Complete CRM activity',
  crmCaseCreate: 'Customer support case',
  crmCaseUpdate: 'Support case update'
}

const stageProbabilities = {
  prospecting: 10,
  qualified: 25,
  proposal: 50,
  negotiation: 75,
  won: 100,
  lost: 0
}

const stageTitles = {
  prospecting: 'Prospecting',
  qualified: 'Qualified',
  proposal: 'Proposal',
  negotiation: 'Negotiation',
  won: 'Closed won',
  lost: 'Closed lost'
}

const severitySlaDays = {
  critical: 1,
  high: 2,
  medium: 5,
  low: 10
}

const openStages = new Set(['prospecting', 'qualified', 'proposal', 'negotiation'])
const openCaseStatuses = new Set(['new', 'in_progress', 'waiting_customer', 'escalated'])

export function stageDefaultProb(stage) {
  return stageProbabilities[stage] ?? 0
}

export function slaDaysForSeverity(severity) {
  return severitySlaDays[severity] ?? 5
}

export function addDaysIso(isoDate, days) {
  const base = Date.parse(String(isoDate).slice(0, 10) + 'T00:00:00Z')
  if (Number.isNaN(base)) return ''
  return new Date(base + days * 86400000).toISOString().slice(0, 10)
}

export function pipelineSummary(opps = []) {
  const byStage = {}
  for (const stage of Object.keys(stageProbabilities)) {
    byStage[stage] = { count: 0, value: 0, weighted: 0 }
  }
  let openCount = 0, openValue = 0, weightedValue = 0
  let wonCount = 0, wonValue = 0, lostCount = 0, lostValue = 0, convertedCount = 0
  for (const opp of opps) {
    const stage = opp.stage
    const val = opp.estimatedValue ?? 0
    const prob = opp.probability ?? 0
    const weighted = Math.round((val * prob) / 100)
    if (Object.hasOwn(byStage, stage)) {
      byStage[stage].count += 1
      byStage[stage].value += val
      byStage[stage].weighted += weighted
    }
    if (openStages.has(stage)) {
      openCount += 1
      openValue += val
      weightedValue += weighted
    } else if (stage === 'won') {
      wonCount += 1
      wonValue += val
    } else if (stage === 'lost') {
      lostCount += 1
      lostValue += val
    }
    if (opp.quoteEventId != null) convertedCount += 1
  }
  const closedCount = wonCount + lostCount
  const winRateBps = closedCount > 0 ? Math.round((wonCount * 10000) / closedCount) : 0
  return { byStage, openCount, openValue, weightedValue, wonCount, wonValue, lostCount, lostValue, convertedCount, winRateBps }
}

export function caseSlaSummary(cases = [], today = new Date().toISOString().slice(0, 10)) {
  let openCount = 0, escalatedCount = 0, breachedCount = 0, resolvedCount = 0, onTimeCount = 0
  for (const c of cases) {
    if (openCaseStatuses.has(c.status)) {
      openCount += 1
      if (c.status === 'escalated') escalatedCount += 1
      if (c.slaDueDate && c.slaDueDate < today) breachedCount += 1
    } else if (c.status === 'resolved' || c.status === 'closed') {
      resolvedCount += 1
      const resolvedDay = c.resolvedAt ? String(c.resolvedAt).slice(0, 10) : c.slaDueDate
      if (!c.slaDueDate || resolvedDay <= c.slaDueDate) onTimeCount += 1
    }
  }
  const onTimeRateBps = resolvedCount > 0 ? Math.round((onTimeCount * 10000) / resolvedCount) : 10000
  return { openCount, escalatedCount, breachedCount, resolvedCount, onTimeRateBps }
}

export function crmCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = val => Math.round(Number(val || 0) * 100)
  if (type === 'crm-opp-create') {
    const lines = typeof form.oppLines === 'function' ? form.oppLines() : []
    const cmd = {
      type: 'crmOppCreate',
      title: fields.get('title'),
      customer: fields.get('customer'),
      stage: fields.get('stage'),
      probability: Number(fields.get('probability')),
      expectedClose: fields.get('expectedClose'),
      source: fields.get('source'),
      ownerRep: fields.get('ownerRep'),
      department: fields.get('department') ?? '',
      project: fields.get('project') ?? '',
      notes: fields.get('notes') ?? ''
    }
    if (lines.length) cmd.lines = lines
    else cmd.estimatedValue = cents(fields.get('estimatedValue'))
    return cmd
  }
  if (type === 'crm-opp-stage') {
    return {
      type: 'crmOppStage',
      opportunityId: Number(fields.get('opportunityId')),
      stage: fields.get('stage'),
      probability: Number(fields.get('probability')),
      expectedClose: fields.get('expectedClose') ?? '',
      lossReason: fields.get('lossReason') ?? '',
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'crm-opp-convert') {
    return {
      type: 'crmOppConvert',
      opportunityId: Number(fields.get('opportunityId')),
      terms: Number(fields.get('terms') || 0),
      postingDate: fields.get('postingDate'),
      person: fields.get('person') ?? ''
    }
  }
  if (type === 'crm-act-create') {
    const cmd = {
      type: 'crmActivityCreate',
      kind: fields.get('kind'),
      subject: fields.get('subject'),
      customer: fields.get('customer'),
      dueDate: fields.get('dueDate'),
      ownerRep: fields.get('ownerRep'),
      notes: fields.get('notes') ?? ''
    }
    if (fields.get('opportunityId')) cmd.opportunityId = Number(fields.get('opportunityId'))
    if (fields.get('caseId')) cmd.caseId = Number(fields.get('caseId'))
    return cmd
  }
  if (type === 'crm-act-complete') {
    return {
      type: 'crmActivityComplete',
      activityId: Number(fields.get('activityId')),
      outcome: fields.get('outcome')
    }
  }
  if (type === 'crm-case-create') {
    const cmd = {
      type: 'crmCaseCreate',
      customer: fields.get('customer'),
      subject: fields.get('subject'),
      category: fields.get('category'),
      severity: fields.get('severity'),
      ownerRep: fields.get('ownerRep'),
      description: fields.get('description')
    }
    if (fields.get('slaDueDate')) cmd.slaDueDate = fields.get('slaDueDate')
    return cmd
  }
  if (type === 'crm-case-update') {
    return {
      type: 'crmCaseUpdate',
      caseId: Number(fields.get('caseId')),
      status: fields.get('status'),
      severity: fields.get('severity'),
      ownerRep: fields.get('ownerRep'),
      rootCause: fields.get('rootCause') ?? '',
      resolution: fields.get('resolution') ?? ''
    }
  }
  throw new Error('Unsupported CRM form.')
}

export function crmDesk({
  data, entityId, company, items, directory, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, dollars, sum, match, sub, enabled, canQuote, saveCsv
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const opportunities = (data.crmOpportunities ?? []).filter(scoped).slice().reverse()
  const oppLines = data.crmOppLines ?? []
  const activities = (data.crmActivities ?? []).filter(scoped).slice().reverse()
  const cases = (data.crmCases ?? []).filter(scoped).slice().reverse()
  const customers = directory.filter(c => c.kind === 'customer')

  const linesByOpp = new Map()
  for (const l of oppLines) {
    if (!linesByOpp.has(l.opportunityId)) linesByOpp.set(l.opportunityId, [])
    linesByOpp.get(l.opportunityId).push(l)
  }
  const oppById = new Map(opportunities.map(o => [o.id, o]))
  const caseById = new Map(cases.map(c => [c.id, c]))
  const itemById = new Map(items.map(i => [i.id, i]))

  const pipe = pipelineSummary(opportunities)
  const sla = caseSlaSummary(cases, today)
  const openActivities = activities.filter(a => a.status === 'open')
  const overdueActivities = openActivities.filter(a => a.dueDate < today)

  const stageColor = s => s === 'won' ? 'green' : s === 'lost' ? 'orange' : 'blue'
  const caseStatusColor = (s, due) => (s === 'resolved' || s === 'closed') ? 'green'
    : (s === 'escalated' || (due && due < today)) ? 'orange' : 'blue'

  function rows() {
    const visibleOpps = opportunities.filter(o => match(o.code, o.title, o.customer, o.stage, o.ownerRep, o.source))
    const visibleCases = cases.filter(c => match(c.code, c.customer, c.subject, c.category, c.severity, c.status, c.ownerRep))
    const visibleActs = activities.filter(a => match(a.code, a.kind, a.subject, a.customer, a.ownerRep, a.status))

    saveCsv([
      ['Record type', 'Code', 'Customer', 'Title / Subject', 'Stage / Status', 'Amount', 'Due / Close', 'Owner'],
      ...visibleOpps.map(o => ['Opportunity', o.code, o.customer, o.title, `${o.stage} (${o.probability}%)`, (o.estimatedValue / 100).toFixed(2), o.expectedClose, o.ownerRep]),
      ...visibleCases.map(c => ['Support case', c.code, c.customer, c.subject, `${c.status} (${c.severity})`, '', c.slaDueDate, c.ownerRep]),
      ...visibleActs.map(a => ['Activity', a.code, a.customer, a.subject, `${a.kind} · ${a.status}`, '', a.dueDate, a.ownerRep])
    ])

    const oppRows = visibleOpps.map(o => {
      const oLines = linesByOpp.get(o.id) ?? []
      const weighted = Math.round((o.estimatedValue * o.probability) / 100)
      const quoteCell = o.quoteEventId != null
        ? btn('trace', 'Quote #' + o.quoteEventId, o.quoteEventId, 'entry')
        : oLines.length ? `${oLines.length} ${oLines.length === 1 ? 'line' : 'lines'}` : 'Manual total'
      const acts = [btn('crm-opp-stage', 'Stage', o.id, '', o.code + ' · ' + o.title)]
      if (canQuote && o.stage !== 'lost' && o.quoteEventId == null && oLines.length > 0) {
        acts.push(btn('crm-opp-convert', 'Convert to quote', o.id, '', o.code))
      }
      acts.push(btn('crm-act-new-opp', 'Log activity', o.id, '', o.code))
      return [
        sub(o.code + ' · ' + o.title, o.customer),
        badge(`${stageTitles[o.stage] ?? o.stage} · ${o.probability}%`, stageColor(o.stage)),
        sub(money(o.estimatedValue), 'Weighted: ' + money(weighted)),
        sub(o.expectedClose, o.ownerRep),
        quoteCell,
        enabled ? acts.join('') : ''
      ]
    })

    const caseRows = visibleCases.map(c => {
      const isOverdue = openCaseStatuses.has(c.status) && c.slaDueDate < today
      const dueCell = isOverdue ? `${esc(c.slaDueDate)} ${badge('OVERDUE', 'orange')}` : esc(c.slaDueDate)
      return [
        sub(c.code + ' · ' + c.subject, c.customer),
        badge(c.severity + ' · ' + c.category.replaceAll('_', ' '), c.severity === 'critical' || c.severity === 'high' ? 'orange' : 'blue'),
        badge(c.status.replaceAll('_', ' '), caseStatusColor(c.status, c.slaDueDate)),
        dueCell,
        esc(c.ownerRep),
        [
          enabled && btn('crm-case-update', 'Update / Resolve', c.id, '', c.code),
          enabled && btn('crm-act-new-case', 'Log activity', c.id, '', c.code),
          btn('crm-case-doc', 'Print', c.id, '', c.code)
        ].filter(Boolean).join('')
      ]
    })

    const actRows = visibleActs.map(a => {
      const oppRef = a.opportunityId ? oppById.get(a.opportunityId)?.code : ''
      const caseRef = a.caseId ? caseById.get(a.caseId)?.code : ''
      const refText = [oppRef, caseRef].filter(Boolean).join(' · ') || 'Account'
      const actBtn = enabled && a.status === 'open' ? btn('crm-act-complete', 'Complete', a.id, '', a.code) : esc(a.outcome)
      return [
        sub(a.code + ' · ' + a.subject, a.kind.replaceAll('_', ' ')),
        sub(a.customer, refText),
        sub(a.dueDate, a.ownerRep),
        badge(a.status, a.status === 'completed' ? 'green' : a.dueDate < today ? 'orange' : 'blue'),
        actBtn
      ]
    })

    const oppEl = document.querySelector('#crm-opp-results')
    const caseEl = document.querySelector('#crm-case-results')
    const actEl = document.querySelector('#crm-act-results')
    if (oppEl) oppEl.innerHTML = list('sales opportunities', ['Opportunity', 'Stage & Prob', '#Value', 'Close & Owner', 'Quote / Lines', ''], oppRows, 'No opportunities yet. Click New opportunity to build your pipeline.')
    if (caseEl) caseEl.innerHTML = list('support cases', ['Case', 'Severity & Category', 'Status', 'SLA due', 'Owner', ''], caseRows, 'No support cases logged yet.')
    if (actEl) actEl.innerHTML = list('CRM activities', ['Activity', 'Customer & Link', 'Due & Owner', 'Status', ''], actRows, 'No activities scheduled yet.')
  }

  function render() {
    document.querySelector('#body').innerHTML = stats([
      ['Open pipeline', money(pipe.openValue) + `<small>${pipe.openCount} open</small>`],
      ['Weighted pipeline', money(pipe.weightedValue) + `<small>${(pipe.winRateBps / 100).toFixed(1)}% win rate</small>`],
      ['Open support cases', (sla.breachedCount ? '<i class="amber"></i>' : '') + sla.openCount + `<small>${sla.breachedCount} overdue · ${sla.escalatedCount} escalated</small>`],
      ['Open activities', (overdueActivities.length ? '<i class="amber"></i>' : '') + openActivities.length + `<small>${overdueActivities.length} past due</small>`]
    ]) + `<section><div class="bar"><h2>Sales opportunities &amp; weighted pipeline</h2><p>Weighted value uses the chance of winning. Rep and agent names are labels. Change history shows who signed in.</p>
      <div class="actions">${enabled ? btn('crm-opp-new', 'New opportunity', '', 'primary') : 'CRM is off. History remains available.'}${btn('crm-pipeline-print', 'Pipeline report')}</div>
      ${search('opportunities, cases, customers or reps')}<span role="status" id="matches"></span></div>
      <div id="crm-opp-results"></div></section>
      <section><div class="bar"><h2>Customer support cases</h2><p>SLA is the agreed resolution deadline, counted in calendar days.</p>
      <div class="actions">${enabled ? btn('crm-case-new', 'New support case', '', 'primary') : ''}${btn('crm-case-print', 'Case summary')}</div></div>
      <div id="crm-case-results"></div></section>
      <section><div class="bar"><h2>Activities &amp; follow-up log</h2>
      <div class="actions">${enabled ? btn('crm-act-new', 'Log activity') : ''}</div></div>
      <div id="crm-act-results"></div></section>
      <section><details><summary>CRM change history</summary>
      ${list('CRM history',['Record','Change','Signed in as','When','Notes'],data.crmHistory.filter(scoped).reverse().map(e=>[
        esc(e.code),esc(crmLabels[e.type]),esc(e.operator),new Date(e.created).toLocaleString(),
        esc(e.payload.lossReason || e.payload.resolution || e.payload.outcome || e.payload.notes || e.payload.stage || e.payload.status || '')]))}
      </details></section>`
    rows()
  }

  function action(type, id) {
    const custDatalist = '<datalist id="crm-customers">' + customers.map(c => option(c.name, c.name)).join('') + '</datalist>'
    const defaultClose = addDaysIso(today, 30)

    if (type === 'crm-opp-new') {
      const itemOpts = items.map(i => option(i.id, `${i.sku} · ${i.name} (${money(i.price)})`)).join('')
      dialog('New sales opportunity', `<form data-type="crm-opp-create">
        <div class="fields">
          ${input('title', 'Opportunity title')}
          <label>Customer<input name="customer" required maxlength="120" list="crm-customers"></label>${custDatalist}
          ${select('stage', 'Stage', [['prospecting', 'Prospecting (10%)'], ['qualified', 'Qualified (25%)'], ['proposal', 'Proposal (50%)'], ['negotiation', 'Negotiation (75%)']].map(([v, l]) => option(v, l, v === 'qualified')).join(''))}
          ${number('probability', 'Win probability (%)', 25, 0)}
          <label>Expected close date<input type="date" name="expectedClose" required value="${defaultClose}"></label>
          ${select('source', 'Lead source', [['inbound', 'Inbound'], ['outbound', 'Outbound'], ['referral', 'Referral'], ['partner', 'Partner'], ['trade_show', 'Trade show'], ['existing', 'Existing customer']].map(([v, l]) => option(v, l)).join(''))}
          ${input('ownerRep', 'Owner rep')}
          ${input('department', 'Department (optional)', '', false)}
          ${input('project', 'Project (optional)', '', false)}
        </div>
        <fieldset><legend>Catalog items (required to convert to a quote)</legend>
          <div id="crm-opp-lines"></div>
          ${items.length ? '<button type="button" id="crm-add-line">Add item line</button>' : '<p>Add inventory items to attach line items for direct quote conversion.</p>'}
        </fieldset>
        <div id="crm-manual-wrap" class="fields">${dollars('estimatedValue', 'Estimated value ($)', '1000.00')}</div>
        <div class="fields">${input('notes', 'Notes (optional)', '', false)}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save opportunity</button></div>
      </form>`)

      const form = document.querySelector('dialog form'), f = form.elements
      form.querySelector('[name=probability]').max = '100'
      const linesBox = form.querySelector('#crm-opp-lines')
      const manualWrap = form.querySelector('#crm-manual-wrap')
      const manualInput = f.estimatedValue

      function syncManual() {
        const hasLines = linesBox.children.length > 0
        manualWrap.hidden = hasLines
        manualInput.disabled = hasLines
        manualInput.required = !hasLines
        updatePreview()
      }

      function addLine() {
        if (!items.length) return
        const row = document.createElement('div')
        row.className = 'fields proc-line'
        row.innerHTML = select('itemId', 'Item', itemOpts) +
          number('qty', 'Quantity', 1, 1) +
          dollars('unitPrice', 'Unit price ($)', (items[0].price / 100).toFixed(2)) +
          '<button type="button">Remove</button>'
        linesBox.append(row)
        const itemSel = row.querySelector('[name=itemId]')
        const priceEl = row.querySelector('[name=unitPrice]')
        itemSel.onchange = () => {
          const it = itemById.get(Number(itemSel.value))
          if (it) priceEl.value = (it.price / 100).toFixed(2)
          updatePreview()
        }
        row.querySelector('button').onclick = () => { row.remove(); syncManual() }
        syncManual()
      }

      function updatePreview() {
        const lines = form.oppLines()
        const raw = lines.length ? sum(lines, l => l.qty * l.unitPrice) : Math.round(Number(manualInput.value || 0) * 100)
        const prob = Math.max(0, Math.min(100, Number(f.probability.value || 0)))
        const weighted = Math.round((raw * prob) / 100)
        form.querySelector('#preview').textContent = `Estimated value ${money(raw)} · Weighted forecast ${money(weighted)} (${prob}%)`
      }

      form.oppLines = () => [...linesBox.children].map(row => ({
        itemId: Number(row.querySelector('[name=itemId]').value),
        qty: Number(row.querySelector('[name=qty]').value),
        unitPrice: Math.round(Number(row.querySelector('[name=unitPrice]').value || 0) * 100)
      })).filter(l => l.itemId > 0 && l.qty > 0 && l.unitPrice > 0)

      f.stage.onchange = () => {
        f.probability.value = String(stageDefaultProb(f.stage.value))
        updatePreview()
      }
      form.oninput = updatePreview
      form.querySelector('#crm-add-line')?.addEventListener('click', addLine)
      if (items.length) addLine()
      else syncManual()
      f.namedItem('title').focus()
      return
    }

    if (type === 'crm-opp-stage') {
      const opp = oppById.get(id)
      dialog(`Update stage · ${esc(opp.code)}`, `<form data-type="crm-opp-stage">
        <input type="hidden" name="opportunityId" value="${opp.id}">
        <p>${esc(opp.title)} · ${esc(opp.customer)} · Value <b>${money(opp.estimatedValue)}</b></p>
        <div class="fields">
          ${select('stage', 'Stage', Object.entries(stageTitles).map(([v, l]) => option(v, l, v === opp.stage)).join(''))}
          ${number('probability', 'Win probability (%)', opp.probability, 0)}
          <label>Expected close date<input type="date" name="expectedClose" value="${esc(opp.expectedClose)}"></label>
          ${input('lossReason', 'Loss reason (required if Closed lost)', opp.lossReason, false)}
          ${input('notes', 'Notes', opp.notes, false)}
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Update stage</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      f.probability.max = '100'
      const syncLoss = () => { f.lossReason.required = f.stage.value === 'lost' }
      f.stage.onchange = () => {
        f.probability.value = String(stageDefaultProb(f.stage.value))
        syncLoss()
      }
      syncLoss()
      f.stage.focus()
      return
    }

    if (type === 'crm-opp-convert') {
      const opp = oppById.get(id)
      const oLines = linesByOpp.get(opp.id) ?? []
      dialog(`Convert to sales quote · ${esc(opp.code)}`, `<form data-type="crm-opp-convert">
        <input type="hidden" name="opportunityId" value="${opp.id}">
        <p>Create a live Sales Quote for <b>${esc(opp.customer)}</b> totaling <b>${money(opp.estimatedValue)}</b> (${oLines.length} lines).</p>
        ${table(['Item','#Qty','#Price','#Total'],oLines.map(l=>[esc(itemById.get(l.itemId)?.sku),l.qty,money(l.unitPrice),money(l.qty*l.unitPrice)]))}
        <div class="fields">
          ${number('terms', 'Payment terms (days)', 0, 0)}
          <label>Quote date<input type="date" name="postingDate" required value="${today}" max="${today}"></label>
          ${input('person', 'Prepared by label (optional)', opp.ownerRep, false)}
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Create sales quote</button></div>
      </form>`)
      document.querySelector('dialog form [name=terms]').focus()
      return
    }

    if (type === 'crm-pipeline-print') {
      const stageRows = Object.entries(pipe.byStage).map(([stage, row]) => [
        stageTitles[stage] ?? stage,
        row.count,
        money(row.value),
        money(row.weighted)
      ])
      dialog('Sales pipeline & CRM report', `<article class="proc-paper">
        <p>Company: <b>${esc(company(entityId) ?? '')}</b> · Generated ${today}</p>
        <h3>Pipeline summary by stage</h3>
        ${table(['Stage', '#Opportunities', '#Total value', '#Weighted forecast'], stageRows)}
        <p>Open pipeline: <b>${money(pipe.openValue)}</b> (${pipe.openCount}) · Weighted pipeline: <b>${money(pipe.weightedValue)}</b></p>
        <p>Closed won: <b>${money(pipe.wonValue)}</b> (${pipe.wonCount}) · Closed lost: <b>${money(pipe.lostValue)}</b> (${pipe.lostCount}) · Win rate: <b>${(pipe.winRateBps / 100).toFixed(1)}%</b></p>
      </article><div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
      return
    }

    if (type === 'crm-act-new' || type === 'crm-act-new-opp' || type === 'crm-act-new-case') {
      const linkedOpp = type === 'crm-act-new-opp' ? oppById.get(id) : null
      const linkedCase = type === 'crm-act-new-case' ? caseById.get(id) : null
      const defCustomer = linkedOpp?.customer ?? linkedCase?.customer ?? ''
      const oppOpts = '<option value="">None</option>' + opportunities.map(o => option(o.id, `${o.code} · ${o.title}`, o.id === linkedOpp?.id)).join('')
      const caseOpts = '<option value="">None</option>' + cases.map(c => option(c.id, `${c.code} · ${c.subject}`, c.id === linkedCase?.id)).join('')
      dialog('Log CRM activity', `<form data-type="crm-act-create">
        <div class="fields">
          ${select('kind', 'Activity type', [['call', 'Call'], ['email', 'Email'], ['meeting', 'Meeting'], ['demo', 'Product demo'], ['follow_up', 'Follow up'], ['task', 'Task']].map(([v, l]) => option(v, l, v === 'demo')).join(''))}
          ${input('subject', 'Subject')}
          <label>Customer<input name="customer" required maxlength="120" list="crm-customers" value="${esc(defCustomer)}"></label>${custDatalist}
          ${select('opportunityId', 'Opportunity (optional)', oppOpts)}
          ${select('caseId', 'Support case (optional)', caseOpts)}
          <label>Due date<input type="date" name="dueDate" required value="${addDaysIso(today, 2)}"></label>
          ${input('ownerRep', 'Owner rep', linkedOpp?.ownerRep ?? linkedCase?.ownerRep ?? '')}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save activity</button></div>
      </form>`)
      document.querySelector('dialog form [name=subject]').focus()
      return
    }

    if (type === 'crm-act-complete') {
      const act = activities.find(a => a.id === id)
      dialog(`Complete activity · ${esc(act.code)}`, `<form data-type="crm-act-complete">
        <input type="hidden" name="activityId" value="${act.id}">
        <p>${esc(act.subject)} · ${esc(act.customer)}</p>
        <div class="fields">${input('outcome', 'Outcome summary')}</div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Complete activity</button></div>
      </form>`)
      document.querySelector('dialog form [name=outcome]').focus()
      return
    }

    if (type === 'crm-case-new') {
      dialog('New customer support case', `<form data-type="crm-case-create">
        <div class="fields">
          <label>Customer<input name="customer" required maxlength="120" list="crm-customers"></label>${custDatalist}
          ${input('subject', 'Case subject')}
          ${select('category', 'Category', [['technical', 'Technical issue'], ['billing', 'Billing inquiry'], ['delivery', 'Delivery / shipping'], ['product_defect', 'Product defect'], ['warranty', 'Warranty claim'], ['general', 'General inquiry']].map(([v, l]) => option(v, l)).join(''))}
          ${select('severity', 'Severity', [['critical', 'Critical (SLA 1d)'], ['high', 'High (SLA 2d)'], ['medium', 'Medium (SLA 5d)'], ['low', 'Low (SLA 10d)']].map(([v, l]) => option(v, l, v === 'medium')).join(''))}
          <label>SLA due date (auto-calculated if blank)<input type="date" name="slaDueDate" value="${addDaysIso(today, 5)}"></label>
          ${input('ownerRep', 'Assigned agent')}
          ${input('description', 'Issue description')}
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Open support case</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      f.severity.onchange = () => {
        f.slaDueDate.value = addDaysIso(today, slaDaysForSeverity(f.severity.value))
      }
      f.customer.focus()
      return
    }

    if (type === 'crm-case-update') {
      const c = caseById.get(id)
      dialog(`Update support case · ${esc(c.code)}`, `<form data-type="crm-case-update">
        <input type="hidden" name="caseId" value="${c.id}">
        <p>${esc(c.subject)} · ${esc(c.customer)} · SLA due ${esc(c.slaDueDate)}</p>
        <div class="fields">
          ${select('status', 'Status', [['new', 'New'], ['in_progress', 'In progress'], ['waiting_customer', 'Waiting customer'], ['escalated', 'Escalated'], ['resolved', 'Resolved'], ['closed', 'Closed']].map(([v, l]) => option(v, l, v === c.status)).join(''))}
          ${select('severity', 'Severity', [['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']].map(([v, l]) => option(v, l, v === c.severity)).join(''))}
          ${input('ownerRep', 'Assigned agent', c.ownerRep)}
          ${input('rootCause', 'Root cause (optional)', c.rootCause, false)}
          ${input('resolution', 'Resolution (required to resolve/close)', c.resolution, false)}
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save case update</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const syncResolution = () => { f.resolution.required = ['resolved', 'closed'].includes(f.status.value) }
      f.status.onchange = syncResolution
      syncResolution()
      f.status.focus()
      return
    }

    if (type === 'crm-case-doc' || type === 'crm-case-print') {
      const listCases = type === 'crm-case-doc' ? [caseById.get(id)].filter(Boolean) : cases
      const bodyHtml = type === 'crm-case-doc' && listCases.length === 1
        ? (() => {
            const c = listCases[0]
            const linkedActs = activities.filter(a => a.caseId === c.id)
            return `<h3>Support case ${esc(c.code)} · ${esc(c.subject)}</h3>
              <p>Customer: <b>${esc(c.customer)}</b> · Severity: <b>${esc(c.severity)}</b> · Status: <b>${esc(c.status)}</b> · SLA due: <b>${esc(c.slaDueDate)}</b></p>
              <p>Description: ${esc(c.description)}</p>
              ${c.rootCause ? `<p>Root cause: ${esc(c.rootCause)}</p>` : ''}
              ${c.resolution ? `<p>Resolution: ${esc(c.resolution)}</p>` : ''}
              ${linkedActs.length ? table(['Activity', 'Type', 'Due', 'Status', 'Outcome'], linkedActs.map(a => [esc(a.code + ' · ' + a.subject), esc(a.kind), a.dueDate, a.status, esc(a.outcome || '—')])) : ''}`
          })()
        : `<h3>Customer support SLA summary (${cases.length} cases)</h3>
          <p>Open: <b>${sla.openCount}</b> · Escalated: <b>${sla.escalatedCount}</b> · Overdue SLA: <b>${sla.breachedCount}</b> · On-time SLA rate: <b>${sla.resolvedCount?(sla.onTimeRateBps / 100).toFixed(1)+'%':'No resolved cases'}</b></p>
          ${table(['Case', 'Customer', 'Subject', 'Severity', 'Status', 'SLA due', 'Owner'], cases.map(c => [
            esc(c.code), esc(c.customer), esc(c.subject), esc(c.severity), esc(c.status), esc(c.slaDueDate), esc(c.ownerRep)
          ]))}`
      dialog('Customer support case report', `<article class="proc-paper">
        <p>Company: <b>${esc(company(entityId) ?? '')}</b> · Generated ${today}</p>
        ${bodyHtml}</article>
        <div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
    }
  }

  return { render, rows, action }
}
