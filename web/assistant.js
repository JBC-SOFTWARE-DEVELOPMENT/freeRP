export const assistantLabels = {
  aiProfileSave: 'AI provider',
  aiProfileDelete: 'Remove AI provider',
  aiRun: 'AI assistant brief'
}

export const aiPresets = [
  {
    id: 'ollama',
    label: 'Local Ollama',
    protocol: 'openai_compat',
    endpointUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.2',
    allowExternal: false,
    requiresKey: false,
    hint: 'Zero API key needed — runs locally on http://127.0.0.1:11434/v1'
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    protocol: 'openai_compat',
    endpointUrl: 'http://127.0.0.1:1234/v1',
    model: 'local-model',
    allowExternal: false,
    requiresKey: false,
    hint: 'Zero API key needed — runs locally on LM Studio Server'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai_compat',
    endpointUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    allowExternal: true,
    requiresKey: true,
    hint: 'OpenAI Chat Completions (requires external HTTPS + API key)'
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    endpointUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-5-sonnet-latest',
    allowExternal: true,
    requiresKey: true,
    hint: 'Anthropic Messages API (requires external HTTPS + API key)'
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    allowExternal: true,
    requiresKey: true,
    hint: 'Google AI Studio Gemini API (requires external HTTPS + API key)'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai_compat',
    endpointUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    allowExternal: true,
    requiresKey: true,
    hint: 'OpenRouter unified endpoint (requires external HTTPS + API key)'
  },
  {
    id: 'custom',
    label: 'Custom',
    protocol: 'openai_compat',
    endpointUrl: 'http://127.0.0.1:8080/v1',
    model: 'custom-model',
    allowExternal: false,
    requiresKey: false,
    hint: 'Custom vLLM, llama.cpp, Groq, Together, or internal proxy endpoint'
  }
]

export const quickPrompts = [
  {
    id: 'ops-brief',
    label: 'Daily Ops Brief',
    scopes: ['inventory', 'purchasing', 'finance', 'production'],
    prompt: 'Review low-stock items, open purchase orders, open AR/AP balances, cash position, and active work orders. Give me a prioritized action checklist for today.'
  },
  {
    id: 'reorder-plan',
    label: 'Reorder & PO Draft',
    scopes: ['inventory', 'purchasing'],
    prompt: 'Analyze all low-stock items and incoming orders, group recommended reorders by supplier with estimated cost, and draft concise supplier PO notes.'
  },
  {
    id: 'ar-dunning',
    label: 'Collections Follow-Up',
    scopes: ['sales', 'finance'],
    prompt: 'Review overdue and unpaid customer invoices and draft polite, firm collection follow-up emails referencing exact invoice numbers, due dates, and balances.'
  },
  {
    id: 'mfg-qc',
    label: 'Shop Floor & Quality',
    scopes: ['production', 'quality'],
    prompt: 'Summarize open work orders, overdue schedules, and nonconformance reports (NCRs), and recommend the top shop-floor fixes.'
  },
  {
    id: 'email-gaps',
    label: 'Email gap check',
    scopes: ['inventory', 'purchasing', 'sales', 'email'],
    prompt: 'Cross-reference the matched supplier and customer emails against open POs, quotes, bills, and inventory. List missing tracking numbers, delivery slips, price changes, or unlogged orders in a short action table.'
  },
  {
    id: 'close-check',
    label: 'Period Close Check',
    scopes: ['finance', 'purchasing', 'sales'],
    prompt: 'Inspect unbilled receipts, open AP bills, open AR invoices, and debt schedules to list items to clear before closing the accounting period.'
  }
]

const protocolLabels = {
  openai_compat: 'OpenAI-compatible',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini'
}

export function buildErpContext(data, entityId, scopes = ['inventory', 'purchasing', 'finance'], emails = []) {
  const scoped = r => r.entityId === entityId
  const active = [...new Set(scopes)].filter(s =>
    ['inventory', 'purchasing', 'sales', 'finance', 'production', 'quality', 'email'].includes(s)
  )
  const entity = (data.entities ?? []).find(e => e.id === entityId)
  const ctx = {
    company: entity?.name ?? '',
    asOf: new Date().toISOString().slice(0, 10),
    privacyNotice: 'Never includes People/HR, Payroll wages/TINs, User accounts, Team logs, or API keys.',
    scopes: active
  }

  const items = (data.items ?? []).filter(scoped)
  const orders = (data.orders ?? []).filter(scoped)
  const bills = (data.bills ?? []).filter(scoped)
  const events = (data.events ?? []).filter(scoped)

  if (active.includes('inventory')) {
    const lowStock = items
      .filter(i => i.suggested > 0 || i.qty <= i.min)
      .sort((a, b) => (b.suggested - a.suggested) || a.sku.localeCompare(b.sku))
      .slice(0, 25)
      .map(i => ({
        sku: i.sku,
        name: i.name,
        supplier: i.supplier,
        onHand: i.qty,
        available: i.available,
        min: i.min,
        target: i.target,
        onOrder: i.onOrder,
        suggestedBuy: i.suggested,
        unitCostCents: i.cost,
        leadDays: i.leadDays
      }))
    ctx.inventory = {
      itemCount: items.length,
      lowStockCount: items.filter(i => i.suggested > 0 || i.qty <= i.min).length,
      totalStockValueCents: items.reduce((s, i) => s + (i.value ?? 0), 0),
      lowStockItems: lowStock
    }
  }

  if (active.includes('purchasing')) {
    const itemById = new Map(items.map(i => [i.id, i]))
    ctx.purchasing = {
      openOrderCount: orders.filter(o => o.open > 0).length,
      unbilledOrderCount: orders.filter(o => o.unbilled > 0).length,
      openOrders: orders.filter(o => o.open > 0 || o.unbilled > 0).slice(0, 25).map(o => ({
        orderId: o.id,
        sku: itemById.get(o.itemId)?.sku ?? '',
        supplier: o.supplier ?? itemById.get(o.itemId)?.supplier ?? '',
        open: o.open,
        received: o.received,
        unbilled: o.unbilled,
        unitCostCents: o.cost
      })),
      unpaidBills: bills.filter(b => !b.voided && !b.paid && b.balance > 0).slice(0, 25).map(b => ({
        billId: b.id,
        ref: b.ref,
        due: b.due,
        balanceCents: b.balance
      }))
    }
  }

  if (active.includes('sales')) {
    const arInvoices = (data.arInvoices ?? []).filter(scoped)
    ctx.sales = {
      openInvoiceCount: arInvoices.filter(i => i.status !== 'paid' && i.status !== 'void' && (i.balance ?? i.total ?? 0) > 0).length,
      openInvoices: arInvoices
        .filter(i => i.status !== 'paid' && i.status !== 'void')
        .slice(0, 25)
        .map(i => ({
          invoiceNo: i.invoiceNo,
          customer: i.customer,
          dueDate: i.dueDate,
          balanceCents: i.balance ?? i.total ?? 0,
          status: i.status
        }))
    }
  }

  if (active.includes('finance')) {
    const entityEventIds = new Set(events.map(e => e.id))
    const accounts = (data.accounts ?? []).filter(a => !a.entityId || a.entityId === entityId)
    const bankNames = new Set(accounts.filter(a => a.kind === 'bank' || a.name === 'Cash').map(a => a.name))
    const balances = new Map([...bankNames].map(n => [n, 0]))
    for (const l of data.lines ?? []) {
      if (!entityEventIds.has(l.eventId) || !balances.has(l.account)) continue
      balances.set(l.account, balances.get(l.account) + (l.debit ?? 0) - (l.credit ?? 0))
    }
    const apOpen = bills.filter(b => !b.voided && !b.paid).reduce((s, b) => s + (b.balance ?? 0), 0)
    const arOpen = (data.arInvoices ?? [])
      .filter(i => scoped(i) && i.status !== 'paid' && i.status !== 'void')
      .reduce((s, i) => s + (i.balance ?? 0), 0)
    const debtRemaining = (data.debtFacilities ?? [])
      .filter(scoped)
      .reduce((s, d) => s + (d.remainingPrincipal ?? 0), 0)
    ctx.finance = {
      cashAccounts: [...balances.entries()].map(([account, balanceCents]) => ({ account, balanceCents })),
      totalCashCents: [...balances.values()].reduce((s, v) => s + v, 0),
      accountsPayableCents: apOpen,
      accountsReceivableCents: arOpen,
      debtPrincipalCents: debtRemaining,
      forecastMemos: (data.cashForecastItems ?? []).filter(scoped).slice(0, 15).map(m => ({
        direction: m.direction,
        expectedDate: m.expectedDate,
        category: m.category,
        amountCents: m.amount
      }))
    }
  }

  if (active.includes('production')) {
    const workOrders = events.filter(e => e.type === 'workOrder')
    const dueByWork = new Map((data.workDates ?? []).filter(scoped).map(d => [d.workId, d.due]))
    ctx.production = {
      workOrderCount: workOrders.length,
      workOrders: workOrders.slice(0, 25).map(w => {
        const children = events.filter(c => c.sourceId === w.id)
        const cancelled = children.some(c => c.type === 'cancelWork')
        const finished = children.reduce((s, c) => s + (c.type === 'finish' ? c.qty : 0), 0)
        return {
          workOrderId: w.id,
          itemId: w.itemId,
          qty: w.qty,
          finished,
          due: dueByWork.get(w.id) ?? '',
          status: cancelled ? 'Cancelled' : finished >= w.qty ? 'Completed' : 'Open'
        }
      })
    }
  }

  if (active.includes('quality')) {
    const lots = (data.qmLots ?? []).filter(scoped)
    const ncrs = (data.qmNcrs ?? []).filter(scoped)
    ctx.quality = {
      openInspectionLots: lots.filter(l => l.status === 'open').length,
      openNcrCount: ncrs.filter(n => n.status !== 'closed').length,
      openNcrs: ncrs.filter(n => n.status !== 'closed').slice(0, 20).map(n => ({
        id: n.id,
        severity: n.severity,
        title: n.title,
        status: n.status
      }))
    }
  }

  if (active.includes('email') && Array.isArray(emails) && emails.length) {
    ctx.emails = emails.slice(0, 15).map(e => ({
      from: e.from,
      to: e.to,
      subject: e.subject,
      date: e.date,
      matchedRefs: e.matchedRefs ?? [],
      snippet: e.snippet
    }))
  }

  return ctx
}

export function assistantCommand(form) {
  const fd = new FormData(form)
  const type = form.dataset.type
  if (type === 'aiProfileSave') {
    const profileId = fd.get('profileId')
    return {
      ...(profileId ? { profileId: Number(profileId) } : {}),
      name: String(fd.get('name') ?? ''),
      provider: String(fd.get('provider') ?? 'custom'),
      protocol: String(fd.get('protocol') ?? 'openai_compat'),
      endpointUrl: String(fd.get('endpointUrl') ?? ''),
      model: String(fd.get('model') ?? ''),
      temperaturePct: Math.round(Number(fd.get('temperature') ?? 0.2) * 100),
      maxTokens: Number(fd.get('maxTokens') ?? 1200),
      systemPrompt: String(fd.get('systemPrompt') ?? ''),
      allowExternal: fd.has('allowExternal'),
      isDefault: fd.has('isDefault'),
      apiKey: String(fd.get('apiKey') ?? '')
    }
  }
  if (type === 'aiProfileDelete') {
    return { profileId: Number(fd.get('profileId')) }
  }
  if (type === 'ai-key-save') {
    return {
      profileId: Number(fd.get('profileId')),
      apiKey: String(fd.get('apiKey') ?? '')
    }
  }
  throw new Error('Unknown AI assistant action.')
}

let loadedEmails = []
let loadedEmailMeta = ''
let chosenScopes = new Set(['inventory', 'purchasing', 'finance'])
let chosenTaskType = 'ops-brief'
let chosenPrompt = quickPrompts[0].prompt

export function assistantDesk({
  data, entityId, company, enabled, mode, headers, load,
  btn, badge, stats, table, search, esc, option, dialog, number, input, select, match
}) {
  const scoped = r => r.entityId === entityId
  const profiles = (data.aiProfiles ?? []).filter(scoped)
  const runs = (data.aiRuns ?? []).filter(scoped)
  const items = (data.items ?? []).filter(scoped)
  const lowItems = items.filter(i => i.suggested > 0 || i.qty <= i.min)
  const defaultProfile = profiles.find(p => p.isDefault) ?? profiles[0] ?? null

  let selectedScopes = chosenScopes
  let selectedTaskType = chosenTaskType
  let latestReply = runs[0] ?? null

  const root = () => document.querySelector('#body')

  function currentScopes() {
    const boxes = [...document.querySelectorAll('.ai-scope-box:checked')]
    return boxes.length ? boxes.map(b => b.value) : [...selectedScopes]
  }

  function activeEmails() {
    return loadedEmails.filter(e => e.selected)
  }

  function refreshContextPreview() {
    const pre = document.querySelector('#ai-ctx-preview')
    if (!pre) return
    const scopes = currentScopes()
    selectedScopes = chosenScopes = new Set(scopes)
    pre.textContent = JSON.stringify(buildErpContext(data, entityId, scopes, activeEmails()), null, 2)
  }

  function renderEmailList() {
    const box = document.querySelector('#ai-email-list')
    if (!box) return
    if (!loadedEmails.length) {
      box.innerHTML = '<p class="empty">No emails loaded yet. Click Sync inbox (read-only) or Import .eml / paste thread to cross-reference supplier and customer messages.</p>'
      return
    }
    box.innerHTML = table(
      ['Include', 'Date', 'From', 'Subject', 'Matched ERP', 'Snippet'],
      loadedEmails.map((e, i) => [
        `<input type="checkbox" class="ai-email-pick" data-email-idx="${i}" aria-label="Include email ${esc(e.subject)}" ${e.selected ? 'checked' : ''}>`,
        esc((e.date || '').slice(0, 16) || '—'),
        esc(e.from || '—'),
        esc(e.subject || '(no subject)'),
        (e.matchedRefs?.length ? e.matchedRefs.map(r => badge(esc(r), 'blue')).join(' ') : badge('No direct match', 'orange')),
        esc((e.snippet || '').slice(0, 120) + ((e.snippet || '').length > 120 ? '…' : ''))
      ])
    )
    for (const cb of box.querySelectorAll('.ai-email-pick')) {
      cb.onchange = () => {
        const idx = +cb.dataset.emailIdx
        if (loadedEmails[idx]) loadedEmails[idx].selected = cb.checked
        refreshContextPreview()
      }
    }
  }

  function presetButtonHtml() {
    return `<div class="actions">${aiPresets.map(p =>
      `<button type="button" data-do="ai-preset" data-id="${p.id}">${esc(p.label)}</button>`
    ).join('')}</div>`
  }

  function render() {
    const body = root()
    if (!body) return
    const statusBadge = p => p.lastTested
      ? (p.lastTestOk ? badge('Verified · ' + p.lastTested.slice(0, 10), 'green') : badge('Failed', 'orange'))
      : badge('Not tested', 'blue')
    const keyBadge = p => p.hasKey
      ? badge('Stored (••••' + esc(p.keyHint) + ')', 'green')
      : (p.allowExternal ? badge('Missing key', 'orange') : badge('Local · no key', 'blue'))

    const initialCtx = JSON.stringify(buildErpContext(data, entityId, [...selectedScopes], activeEmails()), null, 2)

    body.innerHTML = stats([
      ['AI providers', String(profiles.length)],
      ['Default model', defaultProfile ? esc(defaultProfile.model) : 'Not set'],
      ['Low-stock alerts', String(lowItems.length)],
      ['Saved AI briefs', String(runs.length)]
    ]) + `
      <section>
        <div class="bar">
          <h2>Bring Your Own AI (1-Click Setup)</h2>
          <div class="actions">
            ${enabled ? btn('ai-new', 'Connect AI provider', '', 'primary') : ''}
          </div>
        </div>
        <p>${enabled
          ? 'Connect local Ollama / LM Studio (zero key) or bring your own OpenAI, Claude, Gemini, or OpenRouter key. Keys stay in local ai-keys.json, never SQLite or backups.'
          : 'AI Assistant writes are disabled in Company setup.'}</p>
        ${enabled ? `<div class="ai-presets"><p><b>1-click presets:</b></p>${presetButtonHtml()}</div>` : ''}
        <div id="ai-provider-msg" role="status"></div>
        ${table(
          ['Provider', 'Protocol', 'Endpoint', 'Model', 'API Key', 'Last Check', ''],
          profiles.map(p => [
            `${esc(p.name)}${p.isDefault ? ' ' + badge('Default', 'green') : ''}`,
            esc(protocolLabels[p.protocol] ?? p.protocol),
            esc(p.endpointUrl),
            esc(p.model),
            keyBadge(p),
            statusBadge(p) + (p.lastTestNote ? `<small>${esc(p.lastTestNote)}</small>` : ''),
            enabled
              ? btn('ai-test', 'Test', p.id) +
                btn('ai-key', 'API key', p.id) +
                btn('ai-edit', 'Edit', p.id) +
                btn('ai-del', 'Remove', p.id)
              : ''
          ]),
          'No AI providers configured yet. Click Local Ollama above or Connect AI provider to add one in seconds.'
        )}
      </section>
      <section>
        <div class="bar">
          <h2>Read-Only Email Cross-Reference</h2>
          <div class="actions">
            ${enabled ? btn('ai-email-config', 'Configure IMAP') + btn('ai-email-sync', 'Sync inbox (read-only)') + btn('ai-email-import', 'Import .eml / paste thread', '', 'primary') : ''}
          </div>
        </div>
        <p>Read-only IMAP uses TLS <code>EXAMINE</code> + <code>BODY.PEEK</code> (never modifies or sends mail). Credentials stay in <code>email-keys.json</code> outside SQLite.</p>
        <p id="ai-email-status" role="status">Checking IMAP setup…</p>
        <div id="ai-email-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>ERP Productivity Copilot</h2>
        </div>
        <p>Advisory only: review figures before posting transactions in freeRP. Privacy lock: People/HR, payroll TINs, user accounts, and API keys are never shared.</p>
        <div class="ai-quick">
          <span><b>Quick tasks:</b></span>
          <div class="actions">${quickPrompts.map(q =>
            `<button type="button" data-do="ai-quick" data-id="${q.id}">${esc(q.label)}</button>`
          ).join('')}</div>
        </div>
        <form id="ai-chat-form">
          <div class="fields">
            ${select(
              'profileId',
              'AI provider',
              profiles.length
                ? profiles.map(p => option(p.id, `${p.name} (${p.model})`, defaultProfile?.id === p.id)).join('')
                : option('', 'Add an AI provider above first', true)
            )}
            <label>Task label<input name="taskType" id="ai-task-type" maxlength="60" value="${esc(selectedTaskType)}"></label>
          </div>
          <fieldset class="ai-scopes">
            <legend>Include live ERP context sections (scoped to ${esc(company(entityId) ?? '')})</legend>
            ${[
              ['inventory', 'Inventory & low-stock alerts'],
              ['purchasing', 'Purchasing & unpaid supplier bills'],
              ['sales', 'Open AR invoices & collections'],
              ['finance', 'Cash, AP/AR totals & treasury forecast'],
              ['production', 'Manufacturing work orders'],
              ['quality', 'Quality inspection lots & NCRs'],
              ['email', 'Matched supplier/customer emails (read-only)']
            ].map(([k, label]) =>
              `<label><input type="checkbox" class="ai-scope-box" value="${k}" ${selectedScopes.has(k) ? 'checked' : ''}> ${label}</label>`
            ).join('')}
          </fieldset>
          <details class="ai-preview-wrap">
            <summary>Inspect exact JSON context sent to AI</summary>
            <pre id="ai-ctx-preview" class="ai-pre">${esc(initialCtx)}</pre>
          </details>
          <label class="ai-prompt-label">Ask about your operations, reorder needs, cash flow, or draft supplier/customer communications
            <textarea id="ai-prompt-input" name="prompt" rows="4" required placeholder="Example: Which low-stock items need urgent POs today and how much cash is available?">${esc(chosenPrompt)}</textarea>
          </label>
          <p id="ai-chat-alert" role="alert"></p>
          <p id="ai-chat-status" role="status"></p>
          <div class="actions">
            <button class="primary" ${enabled && profiles.length ? '' : 'disabled'}>Ask AI</button>
          </div>
        </form>
        ${latestReply ? `
          <article class="ai-reply">
            <div class="bar">
              <h3>Latest brief · ${esc(latestReply.taskType)} (${esc(latestReply.providerName)} · ${esc(latestReply.model)})</h3>
              ${btn('ai-paper', 'View / Print', latestReply.id)}
            </div>
            <pre class="ai-pre">${esc(latestReply.response)}</pre>
          </article>
        ` : ''}
      </section>
      <section>
        <div class="bar">
          <h2>Saved AI Briefs &amp; Audit History</h2>
          ${search('AI briefs')}
        </div>
        <div id="ai-runs-list"></div>
      </section>`

    renderEmailList()
    if (headers) {
      fetch('/api/v1/email/status', { headers }).then(r => r.ok ? r.json() : null).then(st => {
        const el = document.querySelector('#ai-email-status')
        if (!el || !st) return
        el.textContent = loadedEmailMeta || (st.configured
          ? `IMAP connected (read-only): ${st.user} on ${st.host}:${st.port} · Folder ${st.mailbox}${st.matchDomains?.length ? ' · Domains: ' + st.matchDomains.join(', ') : ''}`
          : 'IMAP not configured yet — click Configure IMAP for Gmail/Outlook, or import .eml files directly.')
      }).catch(() => {})
    }
    rows()
    wireForm()
  }

  function wireForm() {
    for (const box of document.querySelectorAll('.ai-scope-box')) {
      box.onchange = refreshContextPreview
    }
    const chatForm = document.querySelector('#ai-chat-form')
    if (!chatForm) return
    chatForm.onsubmit = async event => {
      event.preventDefault()
      const alertEl = document.querySelector('#ai-chat-alert')
      const statusEl = document.querySelector('#ai-chat-status')
      const submitBtn = chatForm.querySelector('button.primary')
      alertEl.textContent = ''
      if (!profiles.length) {
        alertEl.textContent = 'Connect an AI provider first.'
        return
      }
      const scopes = currentScopes()
      chosenScopes = selectedScopes = new Set(scopes)
      chosenTaskType = chatForm.elements.taskType.value.trim() || 'custom'
      chosenPrompt = chatForm.elements.prompt.value.trim() || chosenPrompt
      const context = buildErpContext(data, entityId, scopes, activeEmails())
      const payload = {
        mode,
        entityId,
        profileId: Number(chatForm.elements.profileId.value),
        taskType: chatForm.elements.taskType.value.trim() || 'custom',
        prompt: chatForm.elements.prompt.value.trim(),
        scopes,
        context
      }
      submitBtn.disabled = true
      statusEl.textContent = 'Querying AI provider…'
      try {
        const res = await fetch('/api/v1/ai/chat', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
        const out = await res.json()
        if (!res.ok) {
          alertEl.textContent = typeof out === 'string' ? out : 'AI request failed.'
          statusEl.textContent = ''
          return
        }
        statusEl.textContent = `Brief #${out.id} saved (${out.latencyMs} ms). Advisory only.`
        await load()
      } catch {
        alertEl.textContent = 'Connection error while contacting local AI gateway.'
        statusEl.textContent = ''
      } finally {
        submitBtn.disabled = false
      }
    }
  }

  function rows() {
    const target = document.querySelector('#ai-runs-list')
    if (!target) return
    const filtered = runs.filter(r => match(r.taskType, r.providerName, r.model, r.prompt, r.response, r.status))
    target.innerHTML = table(
      ['Recorded', 'Task', 'Provider / Model', 'Status', 'Brief preview', ''],
      filtered.map(r => [
        esc(r.created.slice(0, 16).replace('T', ' ')),
        esc(r.taskType),
        esc(`${r.providerName} · ${r.model}`),
        badge(r.status === 'ok' ? 'OK' : 'Error', r.status === 'ok' ? 'green' : 'orange'),
        esc(r.response.slice(0, 110) + (r.response.length > 110 ? '…' : '')),
        btn('ai-paper', 'View / Print', r.id)
      ]),
      'No AI briefs saved yet. Pick a Quick task or type a question above.'
    )
  }

  function openProfileModal(presetOrProfile, isEdit = false) {
    const p = presetOrProfile ?? aiPresets[0]
    const profileId = isEdit ? p.id : ''
    const title = isEdit ? 'Edit AI Provider · ' + esc(p.name) : 'Connect AI Provider'
    dialog(title, `<form data-type="aiProfileSave">
      ${profileId ? `<input type="hidden" name="profileId" value="${profileId}">` : ''}
      <input type="hidden" name="provider" value="${esc(isEdit ? p.provider : p.id)}">
      <div class="fields">
        ${input('name', 'Provider display name', isEdit ? p.name : p.label)}
        ${select('protocol', 'API protocol', [
          ['openai_compat', 'OpenAI-compatible (Ollama, LM Studio, OpenAI, OpenRouter)'],
          ['anthropic', 'Anthropic Claude (/messages)'],
          ['gemini', 'Google Gemini (:generateContent)']
        ].map(([v, l]) => option(v, l, p.protocol === v)).join(''))}
        ${input('endpointUrl', 'Endpoint base URL', p.endpointUrl)}
        ${input('model', 'Model name / ID', p.model)}
        ${number('temperature', 'Temperature (0.0 – 2.0)', isEdit ? (p.temperaturePct / 100).toFixed(2) : '0.20', 0, 0.05)}
        ${number('maxTokens', 'Max output tokens', isEdit ? p.maxTokens : 1200, 64, 1)}
      </div>
      <div class="stack">
        ${isEdit ? '' : `<label>API key (optional for local Ollama / LM Studio — saved only in ai-keys.json)<input type="password" name="apiKey" autocomplete="off" placeholder="${p.requiresKey ? 'Paste your API key' : 'Leave empty for local AI'}"></label>`}
        <label>System instructions (optional)<textarea name="systemPrompt" rows="2" placeholder="Optional domain guidelines (for example: Always convert quantities to case packs.)">${esc(isEdit ? (p.systemPrompt ?? '') : '')}</textarea></label>
        <fieldset>
          <legend>Access &amp; default routing</legend>
          <label><input type="checkbox" name="allowExternal" ${p.allowExternal ? 'checked' : ''}> Allow external HTTPS endpoint (keep unchecked for localhost-only AI)</label>
          <label><input type="checkbox" name="isDefault" ${(isEdit ? p.isDefault : profiles.length === 0) ? 'checked' : ''}> Set as default provider for this company</label>
        </fieldset>
      </div>
      <p role="alert"></p>
      <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save AI provider</button></div>
    </form>`)
    document.querySelector('dialog form [name=name]')?.focus()
  }

  async function runTest(profileId) {
    const msg = document.querySelector('#ai-provider-msg')
    if (msg) msg.textContent = 'Testing AI provider connection…'
    try {
      const res = await fetch('/api/v1/ai/test', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, entityId, profileId })
      })
      const out = await res.json()
      if (msg) {
        msg.textContent = out?.ok
          ? `Connected OK (${out.latencyMs} ms): ${out.note}`
          : `Test failed: ${out?.note ?? out}`
      }
      await load()
    } catch {
      if (msg) msg.textContent = 'Failed to reach local server for AI connection test.'
    }
  }

  function openPaper(runId) {
    const r = runs.find(x => x.id === runId)
    if (!r) return
    let scopesList = []
    try { scopesList = JSON.parse(r.scopesJson) } catch { scopesList = [] }
    dialog('AI Brief #' + r.id + ' · ' + esc(r.taskType), `<div class="proc-paper">
      <h2>freeRP AI Productivity Brief #${r.id}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')} · <b>Recorded:</b> ${esc(r.created.slice(0, 19).replace('T', ' '))}<br>
      <b>Provider:</b> ${esc(r.providerName)} · <b>Model:</b> ${esc(r.model)} · <b>Scopes shared:</b> ${esc(scopesList.join(', ') || 'Company header only')} · <b>Latency:</b> ${r.latencyMs} ms</p>
      <p><b>Advisory notice:</b> Generated by your configured AI provider. Verify numbers and post any orders, receipts, or journal entries manually through freeRP workflows.</p>
      <h3>Prompt</h3>
      <pre class="ai-pre">${esc(r.prompt)}</pre>
      <h3>AI Response</h3>
      <pre class="ai-pre">${esc(r.response)}</pre>
      <div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>
    </div>`)
  }

  function action(type, id, strId) {
    if (type === 'ai-paper') return openPaper(id)
    if (!enabled) {
      return dialog('Module disabled', '<p>Enable the AI Assistant module in Company setup first.</p>' + btn('close', 'Close'))
    }
    if (type === 'ai-new') return openProfileModal(aiPresets[0], false)
    if (type === 'ai-preset') {
      const preset = aiPresets.find(x => x.id === strId) ?? aiPresets[0]
      return openProfileModal(preset, false)
    }
    if (type === 'ai-edit') {
      const p = profiles.find(x => x.id === id)
      if (p) return openProfileModal(p, true)
    }
    if (type === 'ai-test') return runTest(id)
    if (type === 'ai-key') {
      const p = profiles.find(x => x.id === id)
      if (!p) return
      dialog('API Key · ' + esc(p.name), `<form data-type="ai-key-save">
        <input type="hidden" name="profileId" value="${p.id}">
        <p>API keys are stored only in <code>ai-keys.json</code> (never inside SQLite or backups). Leave empty and save to clear the stored key.</p>
        <div class="stack">
          <label>New API key<input type="password" name="apiKey" autocomplete="off" placeholder="${p.hasKey ? 'Currently ••••' + esc(p.keyHint) + ' — enter new key or leave empty to clear' : 'Paste API key'}"></label>
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save API key</button></div>
      </form>`)
      document.querySelector('dialog form [name=apiKey]')?.focus()
      return
    }
    if (type === 'ai-del') {
      const p = profiles.find(x => x.id === id)
      if (!p) return
      dialog('Remove AI Provider', `<form data-type="aiProfileDelete">
        <input type="hidden" name="profileId" value="${p.id}">
        <p>Remove <b>${esc(p.name)}</b> (${esc(p.model)})? Stored API key for this provider will also be deleted. Past saved briefs remain in audit history.</p>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Remove provider</button></div>
      </form>`)
      return
    }
    if (type === 'ai-email-config') {
      dialog('Read-Only IMAP Connector', `<form id="ai-email-config-form">
        <p>Read-only IMAP opens mailboxes with <code>EXAMINE</code> and <code>BODY.PEEK</code>. For Gmail/Outlook/Fastmail, use an App Password. Credentials save only to <code>email-keys.json</code>.</p>
        <div class="actions" style="margin-bottom:10px">
          <button type="button" data-imap-preset="gmail">Gmail (imap.gmail.com)</button>
          <button type="button" data-imap-preset="outlook">Outlook (outlook.office365.com)</button>
          <button type="button" data-imap-preset="fastmail">Fastmail (imap.fastmail.com)</button>
        </div>
        <div class="fields">
          <label>IMAP server host<input name="host" required placeholder="imap.gmail.com"></label>
          <label>TLS port<input name="port" type="number" min="1" max="65535" required value="993"></label>
          <label>Email username<input name="user" required placeholder="purchasing@yourshop.com"></label>
          <label>App password (leave blank to keep stored password)<input name="password" type="password" autocomplete="off" placeholder="xxxx xxxx xxxx xxxx"></label>
          <label>Mailbox folder (read-only)<input name="mailbox" required value="INBOX"></label>
          <label>Optional vendor/customer domains<input name="matchDomains" placeholder="northlineparts.com, summitmetals.com"></label>
        </div>
        <label><input type="checkbox" name="clear"> Remove saved IMAP credentials</label>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save IMAP settings</button></div>
      </form>`)
      const form = document.querySelector('#ai-email-config-form'), alertEl = form.querySelector('[role=alert]')
      const presets = {
        gmail: ['imap.gmail.com', '993'],
        outlook: ['outlook.office365.com', '993'],
        fastmail: ['imap.fastmail.com', '993']
      }
      for (const b of form.querySelectorAll('[data-imap-preset]')) {
        b.onclick = () => {
          const [h, p] = presets[b.dataset.imapPreset] || []
          if (h) form.elements.host.value = h
          if (p) form.elements.port.value = p
        }
      }
      fetch('/api/v1/email/status', { headers }).then(r => r.ok ? r.json() : null).then(st => {
        if (!st) return
        if (st.host) form.elements.host.value = st.host
        if (st.port) form.elements.port.value = String(st.port)
        if (st.user) form.elements.user.value = st.user
        if (st.mailbox) form.elements.mailbox.value = st.mailbox
        if (st.matchDomains?.length) form.elements.matchDomains.value = st.matchDomains.join(', ')
      }).catch(() => {})
      form.onsubmit = async ev => {
        ev.preventDefault()
        alertEl.textContent = ''
        const f = form.elements, submitBtn = form.querySelector('.primary')
        submitBtn.disabled = true
        try {
          const body = f.clear.checked
            ? { clear: true }
            : {
                host: f.host.value.trim(),
                port: Number(f.port.value),
                user: f.user.value.trim(),
                password: f.password.value.trim() || undefined,
                mailbox: f.mailbox.value.trim() || 'INBOX',
                matchDomains: f.matchDomains.value.trim()
              }
          const res = await fetch('/api/v1/email/config', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          })
          const out = await res.json()
          if (!res.ok) throw new Error(out)
          document.querySelector('dialog').close()
          const stEl = document.querySelector('#ai-email-status')
          if (stEl) {
            stEl.textContent = out.configured
              ? `IMAP saved (read-only): ${out.user} on ${out.host}:${out.port} · Folder ${out.mailbox}`
              : 'Saved IMAP credentials removed.'
          }
        } catch (err) {
          alertEl.textContent = err.message
        } finally {
          submitBtn.disabled = false
        }
      }
      return
    }

    if (type === 'ai-email-sync') {
      const stEl = document.querySelector('#ai-email-status')
      if (stEl) stEl.textContent = 'Reading latest inbox headers & snippets (read-only)…'
      fetch('/api/v1/email/sync', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, entityId, limit: 15 })
      }).then(async res => {
        const out = await res.json()
        if (!res.ok) throw new Error(out)
        loadedEmails = (out.emails ?? []).map(e => ({ ...e, selected: e.matched || loadedEmails.length === 0 }))
        const matchedCount = loadedEmails.filter(e => e.matched).length
        loadedEmailMeta = `Synced ${loadedEmails.length} recent messages from ${out.mailbox} · ${matchedCount} matched to ERP contacts/POs/SKUs`
        selectedScopes.add('email')
        const emailBox = document.querySelector('.ai-scope-box[value="email"]')
        if (emailBox) emailBox.checked = true
        renderEmailList()
        refreshContextPreview()
        if (stEl) stEl.textContent = loadedEmailMeta
      }).catch(err => {
        if (stEl) stEl.textContent = err.message || 'IMAP sync failed.'
      })
      return
    }

    if (type === 'ai-email-import') {
      dialog('Import .eml Files or Paste Email Thread', `<form id="ai-email-import-form">
        <p>Drop one or more exported <code>.eml</code> files or paste an email below. freeRP matches senders, POs, invoices, and SKUs locally without storing credentials.</p>
        <div class="stack">
          <label>Select .eml or .txt files (optional, up to 10)<input type="file" name="files" accept=".eml,.txt" multiple></label>
          <label>Or paste raw email / supplier thread<textarea name="pasted" rows="6" placeholder="From: orders@northlineparts.com&#10;Subject: Re: PO-0001 Belt delivery update&#10;&#10;BELT-A42 units ship Friday via UPS..."></textarea></label>
        </div>
        <p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Match against freeRP</button></div>
      </form>`)
      const form = document.querySelector('#ai-email-import-form'), alertEl = form.querySelector('[role=alert]')
      form.onsubmit = async ev => {
        ev.preventDefault()
        alertEl.textContent = ''
        const f = form.elements, submitBtn = form.querySelector('.primary')
        submitBtn.disabled = true
        try {
          const rawEmails = []
          for (const file of [...(f.files.files || [])].slice(0, 10)) {
            rawEmails.push(await file.text())
          }
          const pasted = f.pasted.value.trim()
          if (pasted && rawEmails.length < 10) rawEmails.push(pasted)
          if (!rawEmails.length) throw new Error('Choose at least one .eml file or paste an email thread.')
          const res = await fetch('/api/v1/email/parse', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode, entityId, rawEmails })
          })
          const out = await res.json()
          if (!res.ok) throw new Error(out)
          loadedEmails = (out.emails ?? []).map(e => ({ ...e, selected: true }))
          const matchedCount = loadedEmails.filter(e => e.matched).length
          loadedEmailMeta = `Loaded ${loadedEmails.length} imported message(s) · ${matchedCount} matched to ERP records`
          selectedScopes.add('email')
          const emailBox = document.querySelector('.ai-scope-box[value="email"]')
          if (emailBox) emailBox.checked = true
          document.querySelector('dialog').close()
          renderEmailList()
          refreshContextPreview()
          const stEl = document.querySelector('#ai-email-status')
          if (stEl) stEl.textContent = loadedEmailMeta
        } catch (err) {
          alertEl.textContent = err.message
        } finally {
          submitBtn.disabled = false
        }
      }
      return
    }

    if (type === 'ai-quick') {
      const q = quickPrompts.find(x => x.id === strId)
      if (!q) return
      selectedTaskType = chosenTaskType = q.id
      chosenPrompt = q.prompt
      selectedScopes = chosenScopes = new Set(q.scopes)
      const taskInput = document.querySelector('#ai-task-type')
      const promptInput = document.querySelector('#ai-prompt-input')
      if (taskInput) taskInput.value = q.id
      if (promptInput) promptInput.value = q.prompt
      for (const box of document.querySelectorAll('.ai-scope-box')) {
        box.checked = selectedScopes.has(box.value)
      }
      refreshContextPreview()
    }
  }

  return { render, rows, action }
}
