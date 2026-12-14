export const receivablesLabels = {
  arInvoice: 'Direct customer invoice',
  arInvoiceVoid: 'Customer invoice void',
  arDispute: 'Invoice dispute',
  arCredit: 'Customer credit memo',
  arWriteOff: 'Bad-debt write-off',
  arReceiptBatch: 'Batch customer receipt',
  arDunningRun: 'Dunning notice run'
}

export function arAgingSummary(openDocs = [], disputes = [], asOfDate = new Date().toISOString().slice(0, 10)) {
  const dispMap = new Map()
  for (const d of disputes) dispMap.set(`${d.targetType}:${d.targetId}`, d)
  const asOfMs = Date.parse(asOfDate + 'T00:00:00Z')
  const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, totalOpen: 0, totalOverdue: 0, disputedCount: 0, disputedAmount: 0 }
  for (const doc of openDocs) {
    if (!(doc.balance > 0)) continue
    buckets.totalOpen += doc.balance
    const daysPastDue = Math.round((asOfMs - Date.parse(doc.due + 'T00:00:00Z')) / 86400000)
    if (daysPastDue <= 0) buckets.current += doc.balance
    else {
      buckets.totalOverdue += doc.balance
      if (daysPastDue <= 30) buckets.d1_30 += doc.balance
      else if (daysPastDue <= 60) buckets.d31_60 += doc.balance
      else if (daysPastDue <= 90) buckets.d61_90 += doc.balance
      else buckets.d90plus += doc.balance
    }
    if (dispMap.get(`${doc.targetType}:${doc.targetId}`)?.action === 'open') {
      buckets.disputedCount++
      buckets.disputedAmount += doc.balance
    }
  }
  return buckets
}

export function buildDunningPreview(openDocs = [], disputes = [], priorNotices = [], { asOfDate = new Date().toISOString().slice(0, 10), graceDays = 0 } = {}) {
  const dispMap = new Map()
  for (const d of disputes) dispMap.set(`${d.targetType}:${d.targetId}`, d)
  const priorByCust = new Map()
  for (const n of priorNotices) priorByCust.set(String(n.customer ?? '').toLowerCase(), n.level)
  const asOfMs = Date.parse(asOfDate + 'T00:00:00Z')
  let excludedDisputed = 0
  const groups = new Map()
  for (const doc of openDocs) {
    if (!(doc.balance > 0)) continue
    const daysPastDue = Math.round((asOfMs - Date.parse(doc.due + 'T00:00:00Z')) / 86400000)
    if (daysPastDue <= graceDays) continue
    if (dispMap.get(`${doc.targetType}:${doc.targetId}`)?.action === 'open') {
      excludedDisputed++
      continue
    }
    const key = String(doc.customer ?? '').toLowerCase()
    if (!groups.has(key)) groups.set(key, { customer: doc.customer, invoices: [], overdueAmount: 0, maxDaysPastDue: 0 })
    const g = groups.get(key)
    g.invoices.push({ ...doc, daysPastDue })
    g.overdueAmount += doc.balance
    if (daysPastDue > g.maxDaysPastDue) g.maxDaysPastDue = daysPastDue
  }
  const notices = [...groups.values()].map(g => {
    const ageLevel = g.maxDaysPastDue >= 61 ? 3 : g.maxDaysPastDue >= 31 ? 2 : 1
    const prior = priorByCust.get(g.customer.toLowerCase()) ?? 0
    const level = prior ? Math.max(ageLevel, Math.min(3, prior + 1)) : ageLevel
    return { customer: g.customer, level, invoiceCount: g.invoices.length, overdueAmount: g.overdueAmount, maxDaysPastDue: g.maxDaysPastDue, invoices: g.invoices }
  }).sort((a, b) => b.overdueAmount - a.overdueAmount || a.customer.localeCompare(b.customer))
  return { notices, excludedDisputed, totalOverdue: notices.reduce((s, n) => s + n.overdueAmount, 0) }
}

export function receivablesCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = val => Math.round(Number(val || 0) * 100)
  if (type === 'ar-invoice') {
    const lines = form.arLines()
    if (!lines.length) throw new Error('Add at least one revenue line.')
    return {
      type: 'arInvoice',
      customer: fields.get('customer'),
      ref: fields.get('ref'),
      description: fields.get('description'),
      postingDate: fields.get('postingDate'),
      terms: Number(fields.get('terms') || 0),
      taxRate: cents(fields.get('taxRate')),
      department: fields.get('department') ?? '',
      project: fields.get('project') ?? '',
      notes: fields.get('notes') ?? '',
      lines
    }
  }
  if (type === 'ar-void') {
    return {
      type: 'arInvoiceVoid',
      invoiceId: Number(fields.get('invoiceId')),
      postingDate: fields.get('postingDate'),
      reason: fields.get('reason')
    }
  }
  if (type === 'ar-dispute') {
    return {
      type: 'arDispute',
      targetType: fields.get('targetType'),
      targetId: Number(fields.get('targetId')),
      action: fields.get('disputeAction'),
      code: fields.get('code') ?? '',
      reason: fields.get('reason')
    }
  }
  if (type === 'ar-adjust') {
    return {
      type: fields.get('kind'),
      targetType: fields.get('targetType'),
      targetId: Number(fields.get('targetId')),
      ref: fields.get('ref'),
      account: fields.get('account'),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      reason: fields.get('reason')
    }
  }
  if (type === 'ar-receipt') {
    const items = form.receiptItems()
    if (!items.length) throw new Error('Select at least one open invoice for this customer receipt.')
    return {
      type: 'arReceiptBatch',
      bankAccount: fields.get('bankAccount'),
      postingDate: fields.get('postingDate'),
      paymentRef: fields.get('paymentRef') ?? '',
      notes: fields.get('notes') ?? '',
      items
    }
  }
  if (type === 'ar-dunning') {
    return {
      type: 'arDunningRun',
      asOfDate: fields.get('asOfDate'),
      graceDays: Number(fields.get('graceDays') || 0),
      notes: fields.get('notes') ?? ''
    }
  }
  throw new Error('Unsupported accounts receivable form.')
}

const dunningText = {
  1: 'Friendly reminder: please remit payment for the past-due invoices listed below.',
  2: 'Second overdue notice: your balance remains past due. Contact our receivables desk immediately.',
  3: 'Final collection notice: remit payment promptly to avoid credit hold escalation.'
}

export function receivablesDesk({
  enabled,
  data, entityId, company, events, directory, accounts, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, dollars, sum, match, saveCsv, headers = null, mode = 'books', actor = null
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const customers = directory.filter(c => c.kind === 'customer')
  const entityArInvs = (data.arInvoices ?? []).filter(scoped)
  const arLinesAll = data.arInvoiceLines ?? []
  const disputes = (data.arDisputes ?? []).filter(scoped)
  const adjustments = (data.arAdjustments ?? []).filter(scoped).reverse()
  const receiptBatches = (data.arReceiptBatches ?? []).filter(scoped).reverse()
  const receiptLines = data.arReceiptLines ?? []
  const dunningRuns = (data.arDunningRuns ?? []).filter(scoped).reverse()
  const dunningNotices = (data.arDunningNotices ?? []).filter(scoped).reverse()

  const dispMap = new Map()
  for (const d of disputes) dispMap.set(`${d.targetType}:${d.targetId}`, d)
  const isDisputed = (t, id) => dispMap.get(`${t}:${id}`)?.action === 'open'

  // Group sales invoices by documentId (single source of truth for shipped/invoiced orders)
  const salesInvGroups = new Map()
  for (const s of (data.sales ?? []).filter(r => scoped(r) && r.type === 'invoice')) {
    const docId = s.documentId
    if (!salesInvGroups.has(docId)) {
      salesInvGroups.set(docId, {
        targetType: 'sales', targetId: docId, eventId: docId,
        ref: 'INV-' + String(docId).padStart(4, '0'),
        customer: s.party, source: s.description, due: s.due,
        total: s.amount, balance: 0
      })
    }
    const g = salesInvGroups.get(docId)
    if (s.id !== docId) g.total += s.amount
    if (s.balance != null) g.balance += s.balance
  }
  const salesRows = [...salesInvGroups.values()].map(r => ({
    ...r,
    voided: false,
    paid: r.balance === 0,
    paidAmount: r.total - r.balance,
    status: r.balance <= 0 ? 'Paid' : 'Open'
  }))
  const directRows = entityArInvs.map(i => {
    const ls = arLinesAll.filter(l => l.invoiceId === i.id).map(l => l.account).join(', ')
    return {
      targetType: 'arInvoice', targetId: i.id, eventId: i.eventId,
      ref: i.ref, customer: i.customer,
      source: ls + (i.description ? ' · ' + i.description : ''),
      due: i.due, total: i.amount,
      balance: i.status === 'voided' ? 0 : i.amount - i.paid,
      voided: i.status === 'voided', paid: i.status === 'paid',
      paidAmount: i.paid,
      status: i.status === 'voided' ? 'Voided' : i.status === 'paid' ? 'Paid' : i.paid > 0 ? 'Part paid' : 'Open'
    }
  })

  const allDocs = [...salesRows, ...directRows].sort((a, b) => a.due.localeCompare(b.due) || (b.eventId ?? 0) - (a.eventId ?? 0))
  const openDocs = allDocs.filter(d => !d.voided && d.balance > 0)
  const aging = arAgingSummary(openDocs, disputes, today)
  const totalCollected = sum(receiptBatches, b => b.totalAmount)

  function rows() {
    const shown = allDocs.filter(r => match(r.eventId, r.ref, r.customer, r.source, r.due, r.status))
    saveCsv?.([
      ['Entry', 'Type', 'Invoice', 'Customer', 'Account / Description', 'Due', 'Total', 'Open balance', 'Status', 'Dispute'],
      ...shown.map(r => [
        r.eventId, r.targetType === 'sales' ? 'Sales invoice' : 'Direct AR',
        r.ref, r.customer, r.source, r.due, (r.total / 100).toFixed(2), (r.balance / 100).toFixed(2),
        r.status, isDisputed(r.targetType, r.targetId) ? 'Disputed' : ''
      ])
    ])
    const body = shown.map(r => {
      const disp = dispMap.get(`${r.targetType}:${r.targetId}`)
      const inDispute = disp?.action === 'open'
      const daysOver = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(r.due + 'T00:00:00Z')) / 86400000)
      const statusBadge = inDispute
        ? badge('Disputed' + (disp.code ? ' · ' + disp.code : ''), 'orange')
        : badge(r.status + (!r.paid && !r.voided && daysOver > 0 ? ` (${daysOver}d late)` : ''), r.voided ? 'orange' : r.paid ? 'green' : daysOver > 0 ? 'orange' : 'blue')
      const act = []
      if (enabled && !r.voided && r.balance > 0) {
        const enc = encodeURIComponent(`${r.targetType}:${r.targetId}`)
        act.push(btn(inDispute ? 'ar-resolve' : 'ar-dispute', inDispute ? 'Resolve' : 'Dispute', enc, '', r.ref))
        act.push(btn('ar-credit', 'Credit', enc, '', r.ref))
        act.push(btn('ar-writeoff', 'Write-off', enc, '', r.ref))
        if (actor?.role === 'owner') act.push(btn('ar-pay-link', 'Pay link', enc, '', r.ref))
        if (r.targetType === 'arInvoice' && r.paidAmount === 0) act.push(btn('ar-void', 'Void', r.targetId, '', r.ref))
      }
      act.push(btn('ar-statement', 'Statement', encodeURIComponent(r.customer), '', r.customer))
      return [
        btn('trace', '#' + r.eventId, r.eventId, 'entry'),
        r.targetType === 'sales' ? 'Sales' : 'Direct AR',
        esc(r.ref),
        esc(r.customer),
        esc(r.source),
        r.due,
        money(r.total),
        money(r.balance),
        statusBadge,
        act.join('')
      ]
    })
    document.querySelector('#results').innerHTML = list(
      'customer invoices',
      ['Entry', 'Type', 'Invoice', 'Customer', 'Source / Account', 'Due', '#Total', '#Balance', 'Status', ''],
      body,
      'No customer invoices yet. Ship and invoice a sales order or click Direct invoice.'
    )
  }

  function render() {
    document.querySelector('#body').innerHTML = stats([
      ['Open receivables', money(aging.totalOpen)],
      ['Overdue (>0d)', (aging.totalOverdue ? '<i class="amber"></i>' : '') + money(aging.totalOverdue)],
      ['In dispute', aging.disputedCount + `<small>${money(aging.disputedAmount)}</small>`],
      ['Batch collections', money(totalCollected) + `<small>${receiptBatches.length} batches</small>`]
    ]) + `<section><div class="bar"><h2>Aging summary (as of ${today})</h2></div>
      ${table(['Current', '1–30 days', '31–60 days', '61–90 days', '90+ days'], [[
        money(aging.current), money(aging.d1_30), money(aging.d31_60), money(aging.d61_90), money(aging.d90plus)
      ]])}</section>
      <section><div class="bar"><h2>Customer invoices &amp; disputes</h2>
        <div class="actions">${actor?.role === 'owner' ? btn('ar-rails-setup', 'BYO Stripe / Square') : ''}${enabled ? '' : 'Sales is off. Statements and receipts remain available.'}</div>
        ${search('invoices, customers or accounts')}</div>
      <div id="results"></div></section>
      <section><div class="bar"><h2>Batch receipts</h2><div class="actions">${enabled?btn('ar-receipt', 'New batch receipt'):''}</div></div>
      ${list('batch receipts', ['Batch', 'Date', 'Customer', 'Bank account', '#Invoices', '#Total', 'Ref', ''], receiptBatches.map(b => [
        btn('ar-receipt-print', b.batchCode, b.id, 'link'), b.postingDate, esc(b.customer), esc(b.bankAccount),
        b.count, money(b.totalAmount), esc(b.paymentRef || '—'), btn('ar-receipt-print', 'Receipt', b.id, '', b.batchCode)
      ]), 'No batch receipts recorded yet.')}</section>
      <section><div class="bar"><h2>Dunning &amp; overdue notices</h2><div class="actions">${enabled?btn('ar-dunning', 'Run dunning'):''}</div></div>
      ${list('dunning notices', ['Run', 'As of', 'Customer', 'Level', '#Invoices', '#Overdue', '#Max days', ''], dunningNotices.map(n => {
        const run = dunningRuns.find(r => r.id === n.runId)
        return [
          btn('ar-dunning-print', run?.runCode ?? ('#' + n.runId), n.id, 'link'),
          run?.asOfDate ?? '', esc(n.customer),
          badge('Level ' + n.level, n.level >= 3 ? 'orange' : n.level === 2 ? 'orange' : 'blue'),
          n.invoiceCount, money(n.overdueAmount), n.maxDaysPastDue,
          btn('ar-dunning-print', 'Letter', n.id, '', n.customer)
        ]
      }), 'No dunning notices generated yet.')}</section>` +
      (adjustments.length ? `<section><details><summary>Credits &amp; bad-debt write-offs (${adjustments.length})</summary>
        ${table(['Entry', 'Kind', 'Ref', 'Customer', 'Account', '#Amount', 'Reason', 'Date'], adjustments.map(a => [
          btn('trace', '#' + a.eventId, a.eventId, 'entry'), a.kind === 'credit' ? 'Credit' : 'Write-off',
          esc(a.ref), esc(a.customer), esc(a.account), money(a.amount), esc(a.reason), a.created.slice(0, 10)
        ]))}</details></section>` : '')
    rows()
  }

  function decodeRef(raw) {
    const [targetType, rawId] = decodeURIComponent(String(raw)).split(':')
    return { targetType, targetId: Number(rawId) }
  }

  function action(type, id, rawId) {
    if (type === 'ar-rails-setup' && actor?.role === 'owner') {
      dialog('BYO Stripe / Square payment links', `<form id="ar-rails-form">
        <p>Keys save to <code>rails-keys.json</code> outside SQLite and backups. Payment links go directly to Stripe or Square so freeRP never touches card numbers.</p>
        <p id="ar-rails-status" role="status">Checking saved keys…</p>
        <div class="fields">
          <label>Stripe secret key (blank to leave unchanged; clear below to remove)<input name="stripeApiKey" type="password" autocomplete="off" placeholder="sk_live_... or sk_test_..."></label>
          <label><input type="checkbox" name="clearStripe"> Clear saved Stripe key</label>
          <label>Square access token<input name="squareAccessToken" type="password" autocomplete="off" placeholder="EAAA..."></label>
          <label>Square location ID<input name="squareLocationId" maxlength="64" placeholder="L..."></label>
          <label><input type="checkbox" name="clearSquare"> Clear saved Square token</label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save keys</button></div>
      </form>`)
      const form = document.querySelector('#ar-rails-form'), statusEl = form.querySelector('#ar-rails-status'), alertEl = form.querySelector('[role=alert]')
      fetch('/api/v1/rails/status', { headers }).then(r => r.json()).then(st => {
        statusEl.textContent = `Stripe: ${st.stripe?.hasKey ? 'saved (••••' + st.stripe.keyHint + ')' : 'not configured'} · Square: ${st.square?.hasKey ? 'saved (••••' + st.square.keyHint + ')' : 'not configured'}`
        if (st.square?.locationId) form.elements.squareLocationId.value = st.square.locationId
      }).catch(() => { statusEl.textContent = 'Enter credentials below.' })
      form.onsubmit = async ev => {
        ev.preventDefault()
        alertEl.textContent = ''
        const f = form.elements, payload = {}
        if (f.clearStripe.checked) payload.stripeApiKey = ''
        else if (f.stripeApiKey.value.trim()) payload.stripeApiKey = f.stripeApiKey.value.trim()
        if (f.clearSquare.checked) payload.squareAccessToken = ''
        else if (f.squareAccessToken.value.trim()) payload.squareAccessToken = f.squareAccessToken.value.trim()
        if (f.squareLocationId.value.trim() && !f.clearSquare.checked) payload.squareLocationId = f.squareLocationId.value.trim()
        const submitBtn = form.querySelector('.primary')
        submitBtn.disabled = true
        try {
          const res = await fetch('/api/v1/rails/config', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          })
          const out = await res.json()
          if (!res.ok) throw new Error(out)
          document.querySelector('dialog').close()
        } catch (err) {
          alertEl.textContent = err.message
        } finally {
          submitBtn.disabled = false
        }
      }
      return
    }

    if (type === 'ar-pay-link' && actor?.role === 'owner') {
      const { targetType, targetId } = decodeRef(rawId)
      const doc = allDocs.find(d => d.targetType === targetType && d.targetId === targetId)
      if (!doc) return
      dialog(`Create payment link · ${esc(doc.ref)}`, `<form id="ar-link-form">
        <p>${esc(doc.customer)} · Open balance <b>${money(doc.balance)}</b></p>
        <div class="fields">
          ${select('provider', 'Provider', option('stripe', 'Stripe Checkout', true) + option('square', 'Square Payment Link'))}
          ${dollars('amount', 'Amount ($)', (doc.balance / 100).toFixed(2))}
          ${input('reference', 'Reference', doc.ref)}
          ${input('description', 'Description', `${company(entityId) ?? 'Invoice'} · ${doc.ref}`)}
          <label>Stripe success URL (optional)<input name="successUrl" placeholder="https://jbcdevelopment.dev/paid"></label>
          <label>Stripe cancel URL (optional)<input name="cancelUrl" placeholder="https://jbcdevelopment.dev/cancelled"></label>
        </div>
        <div id="ar-link-result"></div>
        <p role="alert"></p><div class="actions">${btn('close', 'Close')}<button class="primary">Generate link</button></div>
      </form>`)
      const form = document.querySelector('#ar-link-form'), alertEl = form.querySelector('[role=alert]'), resBox = form.querySelector('#ar-link-result')
      form.onsubmit = async ev => {
        ev.preventDefault()
        alertEl.textContent = ''
        resBox.replaceChildren()
        const f = form.elements, submitBtn = form.querySelector('.primary')
        submitBtn.disabled = true
        try {
          const res = await fetch('/api/v1/rails/payment-link', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: f.provider.value,
              amountCents: Math.round(Number(f.amount.value || 0) * 100),
              currency: 'USD',
              reference: f.reference.value.trim(),
              description: f.description.value.trim(),
              successUrl: f.successUrl.value.trim(),
              cancelUrl: f.cancelUrl.value.trim()
            })
          })
          const out = await res.json()
          if (!res.ok) throw new Error(out)
          resBox.innerHTML = `<p><b>Hosted URL (${esc(out.provider)}):</b> <a href="${esc(out.url)}" target="_blank" rel="noopener noreferrer">${esc(out.url)}</a></p>`
        } catch (err) {
          alertEl.textContent = err.message
        } finally {
          submitBtn.disabled = false
        }
      }
      return
    }

    if (!enabled && !['ar-statement','ar-receipt-print','ar-dunning-print'].includes(type)) return
    const bankOpts = accounts.filter(a => a.kind === 'bank').map(a => option(a.name, a.name)).join('')
    const revAccts = accounts.filter(a => !a.controlled && ['income', 'liability'].includes(a.kind) && a.name !== 'Sales tax payable')
    const revOpts = revAccts.map(a => option(a.name, a.name)).join('')
    const adjAccts = accounts.filter(a => !a.controlled && ['income', 'expense'].includes(a.kind))
    const expAccts = accounts.filter(a => !a.controlled && a.kind === 'expense')
    const custList = '<datalist id="ar-customers">' + customers.map(c => option(c.name, c.name)).join('') + '</datalist>'

    if (type === 'ar-invoice') {
      dialog('Direct customer invoice', `<form data-type="ar-invoice">
        <p>Bill a customer directly for services, retainers or misc charges (updates Accounts receivable &amp; Sales tax payable).</p>
        <div class="fields">
          <label>Customer<input name="customer" required maxlength="120" list="ar-customers"></label>${custList}
          ${input('ref', 'Invoice reference')}${input('description', 'Description')}
          <label>Invoice date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${number('terms', 'Payment terms (days)', 0, 0)}
          ${number('taxRate', 'Tax rate (%)', 0, 0, 0.01)}
          ${input('department', 'Department (optional)', '', false)}${input('project', 'Project (optional)', '', false)}
        </div>
        <div id="ar-lines"></div>
        <button type="button" id="add-ar-line">Add revenue line</button>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post customer invoice</button></div></form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const box = form.querySelector('#ar-lines')
      function addLine() {
        const row = document.createElement('div')
        row.className = 'fields proc-line'
        row.innerHTML = select('account', 'Account', revOpts) + dollars('lineAmount', 'Amount ($)') +
          input('memo', 'Memo (optional)', '', false) + (box.children.length ? '<button type="button">Remove</button>' : '')
        box.append(row)
        const rm = row.querySelector('button')
        if (rm) rm.onclick = () => { row.remove(); form.oninput() }
        form.oninput()
      }
      form.arLines = () => [...box.children].map(r => ({
        account: r.querySelector('select').value,
        amount: Math.round(Number(r.querySelector('[name=lineAmount]').value || 0) * 100),
        memo: r.querySelector('[name=memo]').value
      })).filter(l => l.amount > 0)
      f.customer.onchange = () => {
        f.terms.value = customers.find(c => c.name.toLowerCase() === f.customer.value.trim().toLowerCase())?.terms ?? 0
        form.oninput()
      }
      form.oninput = () => {
        const sub = sum(form.arLines(), l => l.amount)
        const rate = Math.round(Number(f.taxRate.value || 0) * 100)
        const tax = Math.round((sub * rate) / 10000)
        const due = f.postingDate.value ? new Date(Date.parse(f.postingDate.value) + (+f.terms.value || 0) * 86400000).toISOString().slice(0, 10) : today
        document.querySelector('#preview').textContent = `Subtotal ${money(sub)} · Tax ${money(tax)} · Total ${money(sub + tax)} · Due ${due}`
      }
      form.querySelector('#add-ar-line').onclick = addLine
      addLine()
      f.customer.focus()
      return
    }

    if (type === 'ar-void') {
      const inv = entityArInvs.find(i => i.id === id)
      dialog('Void customer invoice · ' + esc(inv.ref), `<form data-type="ar-void">
        <input type="hidden" name="invoiceId" value="${inv.id}">
        <p>Reverse ${esc(inv.customer)} (${money(inv.amount)}) from Accounts receivable and revenue accounts.</p>
        <div class="fields"><label>Void date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>${input('reason', 'Void reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm void</button></div></form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'ar-dispute' || type === 'ar-resolve') {
      const { targetType, targetId } = decodeRef(rawId)
      const doc = openDocs.find(d => d.targetType === targetType && d.targetId === targetId)
      const resolving = type === 'ar-resolve'
      dialog(resolving ? 'Resolve invoice dispute' : 'Open invoice dispute', `<form data-type="ar-dispute">
        <input type="hidden" name="targetType" value="${targetType}">
        <input type="hidden" name="targetId" value="${targetId}">
        <input type="hidden" name="disputeAction" value="${resolving ? 'resolve' : 'open'}">
        <p>${esc(doc.customer)} · ${esc(doc.ref)} · Open balance ${money(doc.balance)}</p>
        <div class="fields">
          ${resolving ? `<input type="hidden" name="code" value="${esc(dispMap.get(`${targetType}:${targetId}`)?.code ?? '')}">`
            : select('code', 'Dispute reason code', [['pricing', 'Pricing variance'], ['damage', 'Damaged delivery'], ['shortage', 'Short shipment'], ['quality', 'Quality claim'], ['other', 'Other']].map(([v, l]) => option(v, l)).join(''))}
          ${input('reason', resolving ? 'Resolution notes' : 'Dispute details')}
        </div>
        <p>${resolving ? 'Invoice re-enters normal overdue dunning.' : 'Disputed invoices are automatically excluded from dunning runs until resolved.'}</p>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">${resolving ? 'Resolve dispute' : 'Flag dispute'}</button></div></form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'ar-credit' || type === 'ar-writeoff') {
      const writeoff = type === 'ar-writeoff'
      const { targetType, targetId } = decodeRef(rawId)
      const doc = openDocs.find(d => d.targetType === targetType && d.targetId === targetId)
      const listAccts = writeoff ? expAccts : adjAccts
      if (!listAccts.length) return dialog('Add an expense account first', '<p>Open Statements → Add account to create an expense account (e.g. Bad debt expense).</p>' + btn('close', 'Close'))
      dialog((writeoff ? 'Bad-debt write-off · ' : 'Customer credit memo · ') + esc(doc.ref), `<form data-type="ar-adjust">
        <input type="hidden" name="kind" value="${writeoff ? 'arWriteOff' : 'arCredit'}">
        <input type="hidden" name="targetType" value="${targetType}">
        <input type="hidden" name="targetId" value="${targetId}">
        <p>${esc(doc.customer)} · Open balance <b>${money(doc.balance)}</b></p>
        <div class="fields">
          ${input('ref', writeoff ? 'Write-off reference' : 'Credit memo ref')}
          ${select('account', writeoff ? 'Bad-debt expense account' : 'Offset account', listAccts.map(a => option(a.name, a.name, !writeoff && a.name === 'Sales')).join(''))}
          ${dollars('amount', 'Amount ($)', (doc.balance / 100).toFixed(2))}
          <label>Posting date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('reason', 'Reason')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">${writeoff ? 'Post write-off' : 'Post credit memo'}</button></div></form>`)
      document.querySelector('dialog form [name=amount]').max = (doc.balance / 100).toFixed(2)
      document.querySelector('dialog form [name=ref]').focus()
      return
    }

    if (type === 'ar-receipt') {
      const custNames = [...new Set(openDocs.map(d => d.customer))].sort((a, b) => a.localeCompare(b))
      if (!custNames.length) return dialog('Batch customer receipt', '<p>No open customer invoices require payment.</p>' + btn('close', 'Close'))
      dialog('Batch customer receipt', `<form data-type="ar-receipt">
        <div class="fields">
          ${select('customerPick', 'Customer', custNames.map(c => option(c, c)).join(''))}
          ${select('bankAccount', 'Deposit into account', bankOpts)}
          <label>Receipt date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('paymentRef', 'Check / wire ref (optional)', '', false)}
        </div>
        <div id="ar-batch-list"></div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post batch receipt</button></div></form>`)
      const form = document.querySelector('dialog form'), listBox = form.querySelector('#ar-batch-list')
      function renderCustomerDocs() {
        const cust = form.elements.customerPick.value
        const cDocs = openDocs.filter(d => d.customer.toLowerCase() === cust.toLowerCase())
        listBox.innerHTML = table(['Apply', 'Invoice', 'Due', '#Open', 'Apply ($)'], cDocs.map(d => [
          `<input type="checkbox" class="ar-pick" data-type="${d.targetType}" data-id="${d.targetId}" checked>`,
          esc(d.ref), d.due, money(d.balance),
          `<input type="number" class="ar-amt" step="0.01" min="0.01" max="${(d.balance / 100).toFixed(2)}" value="${(d.balance / 100).toFixed(2)}" aria-label="Apply to ${esc(d.ref)}">`
        ]))
        updateTotal()
      }
      function updateTotal() {
        const total = sum(form.receiptItems(), i => i.amount)
        document.querySelector('#preview').textContent = `Total deposit into ${form.elements.bankAccount.value}: ${money(total)}`
      }
      form.receiptItems = () => [...listBox.querySelectorAll('tbody tr')].flatMap(tr => {
        const cb = tr.querySelector('.ar-pick')
        if (!cb?.checked) return []
        const amt = Math.round(Number(tr.querySelector('.ar-amt').value || 0) * 100)
        return amt > 0 ? [{ targetType: cb.dataset.type, targetId: Number(cb.dataset.id), amount: amt }] : []
      })
      form.elements.customerPick.onchange = renderCustomerDocs
      listBox.oninput = updateTotal
      form.elements.bankAccount.onchange = updateTotal
      renderCustomerDocs()
      return
    }

    if (type === 'ar-dunning') {
      dialog('Run dunning & overdue notices', `<form data-type="ar-dunning">
        <div class="fields">
          <label>As-of date<input type="date" required name="asOfDate" value="${today}"></label>
          ${number('graceDays', 'Grace period (days past due)', 0, 0)}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <div id="ar-dun-preview"></div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Generate dunning notices</button></div></form>`)
      const form = document.querySelector('dialog form'), prevBox = form.querySelector('#ar-dun-preview')
      function refreshPreview() {
        const res = buildDunningPreview(openDocs, disputes, dunningNotices, {
          asOfDate: form.elements.asOfDate.value || today,
          graceDays: Number(form.elements.graceDays.value || 0)
        })
        prevBox.innerHTML = `<p><b>${res.notices.length}</b> customer notices · Total overdue <b>${money(res.totalOverdue)}</b>${res.excludedDisputed ? ` · <b>${res.excludedDisputed}</b> disputed invoices excluded` : ''}</p>` +
          (res.notices.length ? table(['Customer', 'Level', '#Invoices', '#Overdue', '#Max days'], res.notices.map(n => [
            esc(n.customer), badge('Level ' + n.level, n.level >= 2 ? 'orange' : 'blue'), n.invoiceCount, money(n.overdueAmount), n.maxDaysPastDue
          ])) : '<p>No undisputed overdue invoices match this date and grace window.</p>')
      }
      form.oninput = refreshPreview
      refreshPreview()
      return
    }

    if (type === 'ar-receipt-print') {
      const b = receiptBatches.find(x => x.id === id)
      const bLines = receiptLines.filter(l => l.batchId === b.id)
      dialogOfficial('Payment Receipt · ' + b.batchCode, `<article class="proc-paper">
        <h2>${esc(company(entityId))}</h2><h3>Official Payment Receipt · ${esc(b.batchCode)}</h3>
        <p><b>Received from:</b> ${esc(b.customer)} · <b>Date:</b> ${b.postingDate} · <b>Account:</b> ${esc(b.bankAccount)}</p>
        ${b.paymentRef ? `<p><b>Payment reference:</b> ${esc(b.paymentRef)}</p>` : ''}
        ${table(['Invoice', '#Applied'], bLines.map(l => [esc(l.invoiceRef), money(l.amount)]))}
        <p><b>Total received:</b> ${money(b.totalAmount)}</p>
        ${b.operator ? `<p><small>Recorded by ${esc(b.operator)}</small></p>` : ''}
      </article>`, dialog, btn)
      return
    }

    if (type === 'ar-dunning-print') {
      const n = dunningNotices.find(x => x.id === id)
      const run = dunningRuns.find(r => r.id === n.runId)
      dialogOfficial(`Dunning Notice · Level ${n.level}`, `<article class="proc-paper">
        <h2>${esc(company(entityId))}</h2><h3>Overdue Payment Notice · Level ${n.level} (${esc(run?.runCode ?? '')})</h3>
        <p><b>Customer:</b> ${esc(n.customer)} · <b>As of:</b> ${run?.asOfDate ?? today}</p>
        <p>${esc(dunningText[n.level] ?? dunningText[1])}</p>
        ${table(['Invoice', 'Due date', '#Days overdue', '#Balance due'], n.details.map(d => [
          esc(d.ref), d.due, d.daysPastDue, money(d.balance)
        ]))}
        <p><b>Total overdue balance:</b> ${money(n.overdueAmount)}</p>
      </article>`, dialog, btn)
      return
    }

    if (type === 'ar-statement') {
      const customer = decodeURIComponent(String(rawId))
      const cDocs = openDocs.filter(d => d.customer.toLowerCase() === customer.toLowerCase())
      const cAging = arAgingSummary(cDocs, disputes, today)
      dialogOfficial('Customer Statement · ' + customer, `<article class="proc-paper">
        <h2>${esc(company(entityId))}</h2><h3>Customer Account Statement · ${today}</h3>
        <p><b>Customer:</b> ${esc(customer)}</p>
        ${table(['Invoice', 'Due date', '#Original', '#Open balance', 'Status'], cDocs.map(d => [
          esc(d.ref), d.due, money(d.total), money(d.balance), isDisputed(d.targetType, d.targetId) ? 'Disputed' : (d.due < today ? 'Overdue' : 'Current')
        ]), 'No open balance due.')}
        ${table(['Current', '1–30 days', '31–60 days', '61–90 days', '90+ days', '#Total Due'], [[
          money(cAging.current), money(cAging.d1_30), money(cAging.d31_60), money(cAging.d61_90), money(cAging.d90plus), money(cAging.totalOpen)
        ]])}
      </article>`, dialog, btn)
    }
  }

  function dialogOfficial(title, paperHtml, openDialog, mkBtn) {
    openDialog(title, `${paperHtml}<div class="actions">${mkBtn('close', 'Close')}${mkBtn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
  }

  return { render, rows, action }
}
