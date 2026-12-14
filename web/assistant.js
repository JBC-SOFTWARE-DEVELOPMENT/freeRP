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

export function buildErpContext(data, entityId, scopes = ['inventory', 'purchasing', 'finance']) {
  const scoped = r => r.entityId === entityId
  const active = [...new Set(scopes)].filter(s =>
    ['inventory', 'purchasing', 'sales', 'finance', 'production', 'quality'].includes(s)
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

  let selectedScopes = new Set(['inventory', 'purchasing', 'finance'])
  let selectedTaskType = 'ops-brief'
  let latestReply = runs[0] ?? null

  const root = () => document.querySelector('#body')

  function currentScopes() {
    const boxes = [...document.querySelectorAll('.ai-scope-box:checked')]
    return boxes.length ? boxes.map(b => b.value) : [...selectedScopes]
  }

  function refreshContextPreview() {
    const pre = document.querySelector('#ai-ctx-preview')
    if (!pre) return
    const scopes = currentScopes()
    selectedScopes = new Set(scopes)
    pre.textContent = JSON.stringify(buildErpContext(data, entityId, scopes), null, 2)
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

    const initialCtx = JSON.stringify(buildErpContext(data, entityId, [...selectedScopes]), null, 2)

    body.innerHTML = stats([
      ['AI providers', String(profiles.length)],
      ['Default model', defaultProfile ? esc(defaultProfile.model) : 'Not set'],
      ['Low-stock alerts', String(lowItems.length)],
      ['Saved AI briefs', String(runs.length)]
    ]) + `
      <section>
        <div class="bar">
          <div>
            <h2>Bring Your Own AI (1-Click Setup)</h2>
            <p class="empty">${enabled
              ? 'Connect local Ollama / LM Studio (zero key) or bring your own OpenAI, Claude, Gemini, or OpenRouter key. Keys stay in local ai-keys.json, never SQLite or backups.'
              : 'AI Assistant writes are disabled in Company setup.'}</p>
          </div>
          <div class="actions">
            ${enabled ? btn('ai-new', 'Connect AI provider', '', 'primary') : ''}
          </div>
        </div>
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
          <div>
            <h2>ERP Productivity Copilot</h2>
            <p class="empty">Advisory only — review figures before posting transactions in freeRP. Privacy lock: People/HR, payroll TINs, user accounts, and API keys are never shared.</p>
          </div>
        </div>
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
              ['quality', 'Quality inspection lots & NCRs']
            ].map(([k, label]) =>
              `<label><input type="checkbox" class="ai-scope-box" value="${k}" ${selectedScopes.has(k) ? 'checked' : ''}> ${label}</label>`
            ).join('')}
          </fieldset>
          <details class="ai-preview-wrap">
            <summary>Inspect exact JSON context sent to AI</summary>
            <pre id="ai-ctx-preview" class="ai-pre">${esc(initialCtx)}</pre>
          </details>
          <label class="ai-prompt-label">Ask about your operations, reorder needs, cash flow, or draft supplier/customer communications
            <textarea id="ai-prompt-input" name="prompt" rows="4" required placeholder="Example: Which low-stock items need urgent POs today and how much cash is available?">${esc(quickPrompts[0].prompt)}</textarea>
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
      const context = buildErpContext(data, entityId, scopes)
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
    if (type === 'ai-quick') {
      const q = quickPrompts.find(x => x.id === strId)
      if (!q) return
      selectedTaskType = q.id
      selectedScopes = new Set(q.scopes)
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
