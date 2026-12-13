import { bindUnits, conversion, unitOptions } from './units.js'

export const jobLabels = {
  job: 'Job order',
  jobTask: 'Job task',
  jobStatus: 'Job status',
  jobCost: 'Job cost',
  jobBill: 'Job invoice',
  jobPay: 'Job payment'
}

const statusBadges = {
  planned: ['Planned', 'blue'],
  active: ['Active', 'green'],
  hold: ['On hold', 'orange'],
  completed: ['Completed', 'blue'],
  closed: ['Closed', 'green']
}

export function jobSummary(job, entries = [], materials = [], invoices = [], events = []) {
  const eventMap = new Map(events.map(e => [e.id, e]))
  const jEntries = entries.filter(e => e.jobId === job.id)
  const jMats = materials.filter(m => m.jobId === job.id)
  const jInvs = invoices.filter(i => i.jobId === job.id)

  const materialCost = jMats.reduce((s, m) => s + (m.costAmount ?? eventMap.get(m.eventId)?.amount ?? 0), 0)
  const laborCost = jEntries.filter(e => e.category === 'labor').reduce((s, e) => s + e.costAmount, 0)
  const otherCost = jEntries.filter(e => e.category !== 'labor').reduce((s, e) => s + e.costAmount, 0)
  const totalCost = materialCost + laborCost + otherCost

  const billed = jInvs.reduce((s, i) => s + i.subtotal, 0)
  const taxBilled = jInvs.reduce((s, i) => s + i.tax, 0)
  const collected = jInvs.reduce((s, i) => s + i.collected, 0)
  const openAr = jInvs.reduce((s, i) => s + (i.total - i.collected), 0)
  const unbilledTm = job.billingMode === 'tm'
    ? jEntries.filter(e => e.billable && !e.billedByEventId).reduce((s, e) => s + e.billAmount, 0) +
      jMats.filter(m => m.billable && !m.billedByEventId).reduce((s, m) => s + m.billAmount, 0)
    : Math.max(0, job.fixedPrice - billed)
  const grossProfit = billed - totalCost
  const marginPct = billed > 0 ? Math.round((grossProfit / billed) * 1000) / 10 : 0
  const budgetVariance = job.budgetCost - totalCost

  return {
    materialCost, laborCost, otherCost, totalCost,
    billed, taxBilled, collected, openAr, unbilledTm,
    grossProfit, marginPct, budgetVariance
  }
}

export function jobsDesk({
  data, entityId, items, directory = [], binName, btn, badge, stats, number, input, select, sum, esc, money, table, list, dialog, option
}) {
  const today = new Date().toISOString().slice(0, 10)
  const scoped = r => r.entityId === entityId
  const item = id => items.find(i => i.id === id)
  const customerContact = name => directory.find(c => c.kind === 'customer' && c.name.toLowerCase() === name.toLowerCase())
  const events = data.events.filter(scoped)
  const eventMap = new Map(events.map(e => [e.id, e]))

  const allJobs = (data.jobs ?? []).filter(scoped)
  const jobMap = new Map(allJobs.map(j => [j.id, j]))
  const tasks = (data.jobTasks ?? []).filter(t => jobMap.has(t.jobId))
  const entries = (data.jobEntries ?? []).filter(e => jobMap.has(e.jobId))
  const materials = (data.jobMaterials ?? []).filter(m => jobMap.has(m.jobId))
  const invoices = (data.jobInvoices ?? []).filter(i => jobMap.has(i.jobId))
  const logs = (data.jobStatusLog ?? []).filter(l => jobMap.has(l.jobId))

  const docs = [...allJobs].reverse().map(j => ({
    ...j,
    tasks: tasks.filter(t => t.jobId === j.id),
    entries: entries.filter(e => e.jobId === j.id),
    materials: materials.filter(m => m.jobId === j.id),
    invoices: invoices.filter(i => i.jobId === j.id),
    logs: logs.filter(l => l.jobId === j.id),
    summary: jobSummary(j, entries, materials, invoices, events)
  }))

  const activeJobs = docs.filter(j => j.status === 'active').length
  const holdJobs = docs.filter(j => j.status === 'hold').length
  const totalCost = sum(docs, d => d.summary.totalCost)
  const totalAr = sum(docs, d => d.summary.openAr)
  const totalUnbilled = sum(docs, d => d.status === 'closed' ? 0 : d.summary.unbilledTm)
  const totalProfit = sum(docs, d => d.summary.grossProfit)

  const jobRows = docs.map(j => {
    const s = j.summary
    const openTasks = j.tasks.filter(t => t.status === 'open').length
    const [lbl, color] = statusBadges[j.status] ?? ['Open', 'blue']
    const actions = []
    if (j.status === 'active') {
      actions.push(btn('job-cost', 'Log cost', j.id, '', j.code))
      actions.push(btn('job-issue', 'Issue parts', j.id, '', j.code))
    }
    if (j.status !== 'closed') {
      actions.push(btn('job-task', 'Tasks', j.id, '', j.code))
      actions.push(btn('job-status', 'Status', j.id, '', j.code))
    }
    if ((j.status === 'active' || j.status === 'completed') && s.unbilledTm > 0) {
      actions.push(btn('job-bill', 'Bill job', j.id, '', j.code))
    }
    actions.push(btn('job-sheet', 'Job sheet', j.id, '', j.code))

    return [
      btn('job-sheet', j.code, j.id, 'link') + '<small>' + esc(j.title) + '</small>',
      esc(j.customer) + (j.site ? '<small>' + esc(j.site) + '</small>' : ''),
      (j.billingMode === 'fixed' ? 'Fixed · ' + money(j.fixedPrice) : 'Time & materials') +
        (s.unbilledTm > 0 && j.status !== 'closed' ? '<small>' + money(s.unbilledTm) + ' unbilled</small>' : ''),
      esc(j.startDate === j.dueDate ? j.dueDate : j.startDate + ' → ' + j.dueDate) +
        (j.tasks.length ? `<small>${openTasks}/${j.tasks.length} tasks open</small>` : ''),
      money(j.budgetCost),
      money(s.totalCost) + (j.budgetCost > 0 && s.totalCost > j.budgetCost ? '<small>Over budget</small>' : ''),
      money(s.billed) + (s.openAr > 0 ? `<small>${money(s.openAr)} due</small>` : ''),
      badge(lbl, color),
      actions.join('')
    ]
  })

  const invRows = [...invoices].reverse().map(inv => {
    const j = jobMap.get(inv.jobId)
    const bal = inv.total - inv.collected
    return [
      esc(inv.ref),
      btn('job-sheet', j.code, j.id, 'link'),
      esc(j.customer),
      esc(inv.due),
      money(inv.total),
      money(bal),
      bal === 0 ? badge('Paid', 'green') : badge(inv.collected > 0 ? 'Part paid' : 'Open', 'blue'),
      bal > 0 ? btn('job-pay', 'Collect', inv.eventId, '', inv.ref + ' · ' + j.code) : ''
    ]
  })

  const panel = stats([
    ['Active jobs', activeJobs + (holdJobs ? `<small>${holdJobs} on hold</small>` : '')],
    ['Total job costs', money(totalCost)],
    ['Job receivables', money(totalAr) + (totalUnbilled ? `<small>${money(totalUnbilled)} unbilled</small>` : '')],
    ['Job gross profit', money(totalProfit)]
  ]) + `
    <section><div class="bar"><h2>Jobs &amp; service orders</h2><div>${btn('job-new', 'New job', '', 'primary')}</div></div>
      ${list('jobs', ['Job', 'Customer', 'Billing', 'Schedule', '#Budget', '#Actual cost', '#Billed', 'Status', ''], jobRows, 'Create a job or service order to track tasks, labor, parts, and customer billing.')}
    </section>
    <section><div class="bar"><h2>Job invoices &amp; collections</h2></div>
      ${list('job invoices', ['Invoice', 'Job', 'Customer', 'Due', '#Total', '#Balance', 'Status', ''], invRows, 'Bill an active or completed job to post an invoice.')}
    </section>`

  function openSheet(id) {
    const j = docs.find(d => d.id === id)
    if (!j) return
    const s = j.summary
    const contact = customerContact(j.customer)
    const [lbl, color] = statusBadges[j.status] ?? ['Open', 'blue']
    const taskHtml = j.tasks.length
      ? table(['Task', 'Assignee', '#Planned min', 'Status'], j.tasks.map(t => [
        esc(t.title), esc(t.assignee || '—'), t.plannedMinutes, badge(t.status === 'done' ? 'Done' : 'Open', t.status === 'done' ? 'green' : 'blue')
      ])) : ''
    const costHtml = j.entries.length
      ? table(['Category', 'Description', '#Min', '#Cost', '#Billable', 'Invoice', 'Signed in as'], j.entries.map(e => {
        const inv = e.billedByEventId ? j.invoices.find(i => i.eventId === e.billedByEventId) : null
        return [esc(e.category), esc(e.description), e.minutes || '—', money(e.costAmount),
          e.billable ? money(e.billAmount) : 'No', inv ? esc(inv.ref) : '—', esc(e.operator || '—')]
      })) : ''
    const matHtml = j.materials.length
      ? table(['Item', '#Qty', '#Cost', '#Billable', 'Invoice'], j.materials.map(m => {
        const ev = eventMap.get(m.eventId)
        const p = ev ? item(ev.itemId) : null
        const inv = m.billedByEventId ? j.invoices.find(i => i.eventId === m.billedByEventId) : null
        return [esc((p?.sku ?? '') + ' · ' + (p?.name ?? '')), ev?.qty ?? 0, money(ev?.amount ?? 0),
          m.billable ? money(m.billAmount) : 'No', inv ? esc(inv.ref) : '—']
      })) : ''
    const invHtml = j.invoices.length
      ? table(['Invoice', 'Due', '#Subtotal', '#Tax', '#Total', '#Balance'], j.invoices.map(i => [
        esc(i.ref), esc(i.due), money(i.subtotal), money(i.tax), money(i.total), money(i.total - i.collected)
      ])) : ''
    const logHtml = j.logs.length
      ? '<details><summary>Status &amp; budget log (' + j.logs.length + ')</summary>' +
        table(['Change', 'Budget', 'Reason', 'Signed in as'], j.logs.map(l => [
          esc(l.fromStatus + ' → ' + l.toStatus), money(l.oldBudget) + ' → ' + money(l.newBudget), esc(l.reason), esc(l.operator || '—')
        ])) + '</details>' : ''

    dialog(`${j.code} · Job sheet`, `<div class="paper">
      <div class="bar"><div><strong>${esc(j.code)} · ${esc(j.title)}</strong>
        <p>${esc(j.customer)}${contact ? '<small>' + esc([contact.contact, contact.phone, contact.email, contact.address].filter(Boolean).join(' · ')) + '</small>' : ''}</p></div>
        <div>${badge(lbl, color)}<p><small>${esc(j.startDate + ' → ' + j.dueDate)}</small></p></div></div>
      <p>${esc([
        j.billingMode === 'fixed' ? 'Fixed price: ' + money(j.fixedPrice) : 'Time & materials',
        j.terms != null ? 'Terms: Net ' + j.terms : '',
        j.site ? 'Site: ' + j.site : '',
        j.department ? 'Dept: ' + j.department : '',
        j.manager ? 'Manager: ' + j.manager : ''
      ].filter(Boolean).join(' · '))}</p>
      ${j.notes ? '<p>Notes: ' + esc(j.notes) + '</p>' : ''}
      <p><b>Budget:</b> ${money(j.budgetCost)} · <b>Actual cost:</b> ${money(s.totalCost)} (Materials ${money(s.materialCost)}, Labor ${money(s.laborCost)}, Other ${money(s.otherCost)}) · <b>Billed:</b> ${money(s.billed)} · <b>Gross profit:</b> ${money(s.grossProfit)} (${s.marginPct}%)</p>
      ${taskHtml ? '<h3>Tasks</h3>' + taskHtml : ''}
      ${costHtml ? '<h3>Labor &amp; direct charges</h3>' + costHtml : ''}
      ${matHtml ? '<h3>Issued materials</h3>' + matHtml : ''}
      ${invHtml ? '<h3>Invoices &amp; payments</h3>' + invHtml : ''}
      ${logHtml}
    </div>
    <div class="actions">${btn('close', 'Close')}<button type="button" class="primary" data-do="print-sale">Print job sheet</button></div>`)
  }

  function action(kind, id) {
    if (kind === 'job-sheet') return openSheet(id)

    if (kind === 'job-new') {
      const customers = [...new Set(directory.filter(c => c.kind === 'customer').map(c => c.name))]
      const nextCode = 'JOB-' + String(allJobs.length + 1).padStart(3, '0')
      dialog('New job / service order', `<form data-type="job-new">
        <div class="fields">
          ${input('code', 'Job code', nextCode)}
          ${input('title', 'Job or service title')}
          <label>Customer<input name="customer" required list="job-customers"></label>
          <datalist id="job-customers">${customers.map(c => option(c, c)).join('')}</datalist>
          ${select('billingMode', 'Billing mode', option('tm', 'Time & materials', true) + option('fixed', 'Fixed price'))}
          <label class="fixed-only" hidden>Fixed contract price ($)<input name="fixedPrice" type="number" min="0.01" step="0.01" value="1000.00"></label>
          <label>Estimated cost budget ($)<input name="budgetCost" type="number" min="0" step="0.01" value="0.00"></label>
          <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" placeholder="Customer default"></label>
          <label>Start date<input name="startDate" type="date" required value="${today}"></label>
          <label>Due date<input name="dueDate" type="date" required value="${today}"></label>
          ${input('site', 'Job site (optional)', '', false)}
          ${input('department', 'Department (optional)', '', false)}
          ${input('manager', 'Manager / lead (optional)', '', false)}
          ${input('notes', 'Notes (optional)', '', false)}
          ${input('initialTask', 'First task (optional)', '', false)}
          <label><input type="checkbox" name="startActive" checked> Set status to Active right away</label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save job</button></div></form>`)
      const form = document.querySelector('dialog form')
      const f = form.elements
      const fixedBox = form.querySelector('.fixed-only')
      f.billingMode.onchange = () => {
        const isFixed = f.billingMode.value === 'fixed'
        fixedBox.hidden = !isFixed
        f.fixedPrice.required = isFixed
        f.fixedPrice.disabled = !isFixed
      }
      f.billingMode.onchange()
      f.terms.oninput = () => { f.terms.dataset.edited = '1' }
      f.customer.oninput = () => {
        if (f.terms.dataset.edited) return
        const c = customerContact(f.customer.value.trim())
        f.terms.value = c ? String(c.terms) : ''
      }
      return
    }

    const j = docs.find(d => d.id === id)
    if (kind === 'job-status' && j) {
      return dialog(`Update ${j.code}`, `<form data-type="job-status">
        <input type="hidden" name="jobId" value="${j.id}">
        <p>${esc(j.title)} · Current status: ${esc(statusBadges[j.status][0])}. Closing requires all tasks completed and all job invoices collected.</p>
        <div class="fields">
          ${select('status', 'Status', Object.entries(statusBadges).map(([k, [lbl]]) => option(k, lbl, k === j.status)).join(''))}
          <label>Cost budget ($)<input name="budgetCost" type="number" min="0" step="0.01" required value="${(j.budgetCost / 100).toFixed(2)}"></label>
          ${input('reason', 'Reason for change')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Update job</button></div></form>`)
    }

    if (kind === 'job-task' && j) {
      const taskRows = j.tasks.length
        ? table(['Task', 'Assignee', '#Planned min', 'Status', ''], j.tasks.map(t => [
          esc(t.title), esc(t.assignee || '—'), t.plannedMinutes,
          badge(t.status === 'done' ? 'Done' : 'Open', t.status === 'done' ? 'green' : 'blue'),
          `<button type="button" class="toggle-task" data-task-id="${t.id}" data-next="${t.status === 'done' ? 'open' : 'done'}">${t.status === 'done' ? 'Reopen' : 'Mark done'}</button>`
        ])) : '<p class="empty">No tasks added yet.</p>'
      dialog(`Tasks · ${j.code}`, `<form data-type="job-task">
        <input type="hidden" name="jobId" value="${j.id}">
        <input type="hidden" name="toggleTaskId" value="">
        <input type="hidden" name="toggleStatus" value="">
        ${taskRows}
        <h3>Add a task</h3>
        <div class="fields">
          ${input('title', 'Task title')}
          ${input('assignee', 'Assignee (optional)', '', false)}
          ${number('plannedMinutes', 'Planned minutes', 60, 0)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Close')}<button class="primary">Add task</button></div></form>`)
      const form = document.querySelector('dialog form')
      for (const b of form.querySelectorAll('.toggle-task')) {
        b.onclick = () => {
          form.elements.toggleTaskId.value = b.dataset.taskId
          form.elements.toggleStatus.value = b.dataset.next
          form.elements.title.required = false
          form.requestSubmit()
        }
      }
      return
    }

    if (kind === 'job-cost' && j) {
      const taskOpts = option('', 'No specific task') + j.tasks.map(t => option(t.id, t.title)).join('')
      dialog(`Log job cost · ${j.code}`, `<form data-type="job-cost">
        <input type="hidden" name="jobId" value="${j.id}">
        <div class="fields">
          ${select('category', 'Category', option('labor', 'Labor') + option('expense', 'Direct expense') + option('subcontractor', 'Subcontractor') + option('equipment', 'Equipment'))}
          ${select('taskId', 'Task (optional)', taskOpts)}
          ${input('description', 'Work or charge description')}
          ${number('minutes', 'Minutes (hourly if > 0)', 60, 0)}
          <label class="hourly">Cost rate ($/hr)<input name="costRate" type="number" min="0.01" step="0.01" value="40.00"></label>
          <label class="hourly">Bill rate ($/hr)<input name="billRate" type="number" min="0" step="0.01" value="100.00"></label>
          <label class="flat" hidden>Cost amount ($)<input name="costAmount" type="number" min="0.01" step="0.01" value="25.00"></label>
          <label class="flat" hidden>Billable amount ($)<input name="billAmount" type="number" min="0" step="0.01" value="25.00"></label>
          ${input('person', 'Technician / person (optional)', '', false)}
          <label><input type="checkbox" name="billable" checked> Billable to customer</label>
          <label class="cash-opt" hidden><input type="checkbox" name="paidCash"> Paid immediately from Cash</label>
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post job cost</button></div></form>`)
      const form = document.querySelector('dialog form')
      const f = form.elements
      function syncMode() {
        const isHourly = f.category.value === 'labor' && Number(f.minutes.value) > 0
        for (const el of form.querySelectorAll('.hourly')) el.hidden = !isHourly
        for (const el of form.querySelectorAll('.flat')) el.hidden = isHourly
        f.costRate.required = isHourly
        f.costRate.disabled = !isHourly
        f.billRate.disabled = !isHourly
        f.costAmount.required = !isHourly
        f.costAmount.disabled = isHourly
        f.billAmount.disabled = isHourly
        const canCash = f.category.value === 'expense' || f.category.value === 'subcontractor'
        form.querySelector('.cash-opt').hidden = !canCash
        if (!canCash) f.paidCash.checked = false
      }
      f.costAmount.oninput = () => {
        if (!f.billAmount.dataset.edited) f.billAmount.value = f.costAmount.value
        preview()
      }
      f.billAmount.oninput = () => { f.billAmount.dataset.edited = '1'; preview() }
      f.category.onchange = () => {
        if (f.category.value !== 'labor') f.minutes.value = 0
        else if (Number(f.minutes.value) === 0) f.minutes.value = 60
        syncMode()
        preview()
      }
      function preview() {
        syncMode()
        const mins = Number(f.minutes.value || 0)
        const isHourly = f.category.value === 'labor' && mins > 0
        const costCents = isHourly
          ? Math.round(mins * Number(f.costRate.value || 0) * 100 / 60)
          : Math.round(Number(f.costAmount.value || 0) * 100)
        const billCents = !f.billable.checked ? 0
          : isHourly ? Math.round(mins * Number(f.billRate.value || 0) * 100 / 60)
          : Math.round(Number(f.billAmount.value || 0) * 100)
        form.querySelector('#preview').textContent = `Cost ${money(costCents)} · Customer billable ${money(billCents)}`
      }
      form.oninput = preview
      preview()
      return
    }

    if (kind === 'job-issue' && j) {
      const available = data.stock.filter(s => item(s.itemId)?.entityId === entityId && s.qty - s.reserved - (s.held ?? 0) > 0)
      if (!available.length) return dialog('No stock available', '<p>Receive or count stock in Inventory before issuing materials to this job.</p>')
      const taskOpts = option('', 'No specific task') + j.tasks.map(t => option(t.id, t.title)).join('')
      dialog(`Issue parts · ${j.code}`, `<form data-type="job-issue">
        <input type="hidden" name="jobId" value="${j.id}">
        <div class="fields">
          ${select('stockIndex', 'Stock item & bin', available.map((s, idx) => {
            const p = item(s.itemId)
            const free = s.qty - s.reserved - (s.held ?? 0)
            return option(idx, `${p.sku} · ${p.name} · ${binName(s.binId)}${s.lot ? ' · Lot ' + s.lot : ''}${s.serial ? ' · SN ' + s.serial : ''} (${free} free)`)
          }).join(''))}
          ${number('qty', 'Quantity', 1)}
          <label>Quantity entered in<select id="job-unit" name="quantityUnit"></select></label>
          ${select('taskId', 'Task (optional)', taskOpts)}
          <label><input type="checkbox" name="billable" checked> Billable to customer</label>
          <label>Customer charge ($)<input name="billAmount" type="number" min="0" step="0.01" value="0.00"></label>
          ${input('person', 'Issued by (optional)', '', false)}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Issue to job</button></div></form>`)
      const form = document.querySelector('dialog form')
      const f = form.elements
      form._stockRows = available
      f.billAmount.oninput = () => { f.billAmount.dataset.edited = '1'; preview() }
      function syncStock() {
        const s = available[Number(f.stockIndex.value)]
        const p = item(s.itemId)
        f.quantityUnit.innerHTML = unitOptions(p, option)
        f.quantityUnit.closest('label').hidden = f.quantityUnit.length === 1 || Boolean(p.serialized)
        f.qty.max = p.serialized ? 1 : (s.qty - s.reserved - (s.held ?? 0))
        if (p.serialized) f.qty.value = 1
        bindUnits(p, f.quantityUnit, f.qty, preview)
        preview()
      }
      function preview() {
        const s = available[Number(f.stockIndex.value)]
        const p = item(s.itemId)
        const units = Number(f.qty.value || 0) * conversion(p, f.quantityUnit.value).factor
        const unitCost = Math.round(s.value / s.qty)
        if (!f.billAmount.dataset.edited) {
          f.billAmount.value = f.billable.checked ? ((units * p.price) / 100).toFixed(2) : '0.00'
        }
        const billCents = f.billable.checked ? Math.round(Number(f.billAmount.value || 0) * 100) : 0
        form.querySelector('#preview').textContent = `${units} ${p.unit} · Est. cost ${money(units * unitCost)} · Billable ${money(billCents)}`
      }
      f.stockIndex.onchange = () => { delete f.billAmount.dataset.edited; syncStock() }
      form.oninput = preview
      syncStock()
      return
    }

    if (kind === 'job-bill' && j) {
      const nextRef = `JOB-${j.id}-${j.invoices.length + 1}`
      const fallbackTerms = j.terms ?? customerContact(j.customer)?.terms ?? 0
      const unbilledEntries = j.entries.filter(e => e.billable && e.billAmount > 0 && !e.billedByEventId)
      const unbilledMats = j.materials.filter(m => m.billable && m.billAmount > 0 && !m.billedByEventId)
      const tmLines = j.billingMode === 'tm'
        ? `<fieldset><legend>Select charges to invoice</legend>${unbilledEntries.map(e =>
            `<label><input type="checkbox" name="entryIds" value="${e.id}" data-amt="${e.billAmount}" checked>${esc(e.category + ' · ' + e.description)} (${money(e.billAmount)})</label>`).join('') +
            unbilledMats.map(m => {
              const ev = eventMap.get(m.eventId)
              const p = ev ? item(ev.itemId) : null
              return `<label><input type="checkbox" name="materialIds" value="${m.eventId}" data-amt="${m.billAmount}" checked>Material · ${esc((p?.sku ?? '') + ' × ' + (ev?.qty ?? 0))} (${money(m.billAmount)})</label>`
            }).join('')}</fieldset>`
        : `<label>Invoice amount ($ · ${money(j.summary.unbilledTm)} remaining)<input name="amount" type="number" required min="0.01" max="${(j.summary.unbilledTm / 100).toFixed(2)}" step="0.01" value="${(j.summary.unbilledTm / 100).toFixed(2)}"></label>`

      dialog(`Bill ${j.code}`, `<form data-type="job-bill">
        <input type="hidden" name="jobId" value="${j.id}">
        <p>${esc(j.customer)} · ${j.billingMode === 'fixed' ? 'Fixed price contract' : 'Time & materials'}.</p>
        <div class="fields">
          ${input('ref', 'Invoice reference', nextRef)}
          ${tmLines}
          <label>Sales tax (%)<input name="taxRate" type="number" min="0" max="100" step="0.01" value="0"></label>
          <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" value="${fallbackTerms}"></label>
          ${input('person', 'Prepared by (optional)', '', false)}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post job invoice</button></div></form>`)
      const form = document.querySelector('dialog form')
      const preview = () => {
        const subCents = j.billingMode === 'fixed'
          ? Math.round(Number(form.elements.amount.value || 0) * 100)
          : [...form.querySelectorAll('input[type=checkbox]:checked')].reduce((s, c) => s + Number(c.dataset.amt), 0)
        const rateBp = Math.round(Number(form.elements.taxRate.value || 0) * 100)
        const tax = Math.round(subCents * rateBp / 10000)
        form.querySelector('#preview').textContent = `Subtotal ${money(subCents)} + Tax ${money(tax)} = Total ${money(subCents + tax)}`
      }
      form.oninput = preview
      preview()
      return
    }

    if (kind === 'job-pay') {
      const inv = invoices.find(i => i.eventId === id)
      if (!inv) return
      const j = jobMap.get(inv.jobId)
      const open = inv.total - inv.collected
      dialog(`Collect ${inv.ref}`, `<form data-type="job-pay">
        <input type="hidden" name="invoiceId" value="${inv.eventId}">
        <p>${esc(j.code)} · ${esc(j.customer)} · Balance due ${money(open)}.</p>
        <div class="fields">
          <label>Amount collected ($)<input name="amount" type="number" required min="0.01" max="${(open / 100).toFixed(2)}" step="0.01" value="${(open / 100).toFixed(2)}"></label>
          ${input('person', 'Recorded by (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Record collection</button></div></form>`)
    }
  }

  return { panel, action }
}

export function jobCommand(form) {
  const f = form.elements
  const kind = form.dataset.type
  if (kind === 'job-new') {
    const cmd = {
      type: 'job',
      code: f.code.value,
      title: f.title.value,
      customer: f.customer.value,
      billingMode: f.billingMode.value,
      budgetCost: Math.round(Number(f.budgetCost.value || 0) * 100),
      startDate: f.startDate.value,
      dueDate: f.dueDate.value,
      site: f.site.value,
      department: f.department.value,
      manager: f.manager.value,
      notes: f.notes.value,
      status: f.startActive.checked ? 'active' : 'planned'
    }
    if (f.billingMode.value === 'fixed') cmd.fixedPrice = Math.round(Number(f.fixedPrice.value) * 100)
    if (f.terms.value !== '') cmd.terms = Number(f.terms.value)
    if (f.initialTask.value.trim()) cmd.tasks = [{ title: f.initialTask.value.trim() }]
    return cmd
  }
  if (kind === 'job-status') {
    return {
      type: 'jobStatus',
      jobId: Number(f.jobId.value),
      status: f.status.value,
      budgetCost: Math.round(Number(f.budgetCost.value || 0) * 100),
      reason: f.reason.value
    }
  }
  if (kind === 'job-task') {
    if (f.toggleTaskId.value) {
      return {
        type: 'jobTask',
        jobId: Number(f.jobId.value),
        taskId: Number(f.toggleTaskId.value),
        status: f.toggleStatus.value
      }
    }
    return {
      type: 'jobTask',
      jobId: Number(f.jobId.value),
      title: f.title.value,
      assignee: f.assignee.value,
      plannedMinutes: Number(f.plannedMinutes.value || 0)
    }
  }
  if (kind === 'job-cost') {
    const minutes = Number(f.minutes.value || 0)
    const isHourly = f.category.value === 'labor' && minutes > 0
    const cmd = {
      type: 'jobCost',
      jobId: Number(f.jobId.value),
      category: f.category.value,
      description: f.description.value,
      minutes,
      billable: f.billable.checked,
      paidCash: f.paidCash.checked,
      person: f.person.value
    }
    if (f.taskId.value) cmd.taskId = Number(f.taskId.value)
    if (isHourly) {
      cmd.costRate = Math.round(Number(f.costRate.value) * 100)
      cmd.billRate = Math.round(Number(f.billRate.value || 0) * 100)
    } else {
      cmd.costAmount = Math.round(Number(f.costAmount.value) * 100)
      cmd.billAmount = Math.round(Number(f.billAmount.value || 0) * 100)
    }
    return cmd
  }
  if (kind === 'job-issue') {
    const s = form._stockRows[Number(f.stockIndex.value)]
    const cmd = {
      type: 'issue',
      jobId: Number(f.jobId.value),
      itemId: s.itemId,
      binId: s.binId,
      lot: s.lot,
      serial: s.serial,
      qty: Number(f.qty.value),
      billable: f.billable.checked,
      billAmount: f.billable.checked ? Math.round(Number(f.billAmount.value || 0) * 100) : 0,
      person: f.person.value,
      reason: 'Issued to job'
    }
    if (f.quantityUnit.value) cmd.quantityUnit = f.quantityUnit.value
    if (f.taskId.value) cmd.taskId = Number(f.taskId.value)
    return cmd
  }
  if (kind === 'job-bill') {
    const fields = new FormData(form)
    const cmd = {
      type: 'jobBill',
      jobId: Number(f.jobId.value),
      ref: f.ref.value,
      taxRate: Math.round(Number(f.taxRate.value || 0) * 100),
      terms: Number(f.terms.value || 0),
      person: f.person.value
    }
    if (f.amount && !f.amount.disabled) cmd.amount = Math.round(Number(f.amount.value) * 100)
    else {
      cmd.entryIds = fields.getAll('entryIds').map(Number)
      cmd.materialIds = fields.getAll('materialIds').map(Number)
    }
    return cmd
  }
  return {
    type: 'jobPay',
    invoiceId: Number(f.invoiceId.value),
    amount: Math.round(Number(f.amount.value) * 100),
    person: f.person.value
  }
}
