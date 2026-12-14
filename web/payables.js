export const payablesLabels = {
  apVoucher: 'Expense bill',
  apVoucherPay: 'Voucher payment',
  apVoucherVoid: 'Voucher void',
  apHold: 'Payment hold',
  apCredit: 'Supplier credit memo',
  apPaymentRun: 'Payment run'
}

export function buildPaymentProposal(bills = [], vouchers = [], holds = [], { throughDate = '', supplier = '' } = {}) {
  const holdMap = new Map()
  for (const h of holds) holdMap.set(`${h.targetType}:${h.targetId}`, h)
  const targetSup = supplier.trim().toLowerCase()
  const eligible = []
  const held = []
  for (const b of bills) {
    if (b.voided || b.paid || !(b.balance > 0)) continue
    if (targetSup && String(b.supplier ?? '').toLowerCase() !== targetSup) continue
    if (throughDate && b.due > throughDate) continue
    const h = holdMap.get(`bill:${b.id}`)
    const entry = { targetType: 'bill', targetId: b.id, supplier: b.supplier, ref: b.ref, due: b.due, balance: b.balance }
    if (h?.action === 'hold') held.push({ ...entry, code: h.code, reason: h.reason })
    else eligible.push(entry)
  }
  for (const v of vouchers) {
    const balance = v.amount - v.paid
    if (v.status !== 'open' || !(balance > 0)) continue
    if (targetSup && String(v.supplier ?? '').toLowerCase() !== targetSup) continue
    if (throughDate && v.due > throughDate) continue
    const h = holdMap.get(`voucher:${v.id}`)
    const entry = { targetType: 'voucher', targetId: v.id, supplier: v.supplier, ref: v.ref, due: v.due, balance }
    if (h?.action === 'hold') held.push({ ...entry, code: h.code, reason: h.reason })
    else eligible.push(entry)
  }
  eligible.sort((a, b) => a.due.localeCompare(b.due) || a.supplier.localeCompare(b.supplier))
  held.sort((a, b) => a.due.localeCompare(b.due) || a.supplier.localeCompare(b.supplier))
  const totalEligible = eligible.reduce((s, r) => s + r.balance, 0)
  const totalHeld = held.reduce((s, r) => s + r.balance, 0)
  return { eligible, held, totalEligible, totalHeld }
}

export function payablesCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = val => Math.round(Number(val || 0) * 100)
  if (type === 'ap-voucher') {
    const lines = form.voucherLines()
    if (!lines.length) throw new Error('Add at least one account distribution line.')
    return {
      type: 'apVoucher',
      supplier: fields.get('supplier'),
      ref: fields.get('ref'),
      description: fields.get('description'),
      postingDate: fields.get('postingDate'),
      terms: Number(fields.get('terms') || 0),
      department: fields.get('department') ?? '',
      project: fields.get('project') ?? '',
      notes: fields.get('notes') ?? '',
      lines
    }
  }
  if (type === 'ap-pay-voucher') {
    return {
      type: 'apVoucherPay',
      voucherId: Number(fields.get('voucherId')),
      bankAccount: fields.get('bankAccount'),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      reason: fields.get('reason') ?? ''
    }
  }
  if (type === 'ap-void-voucher') {
    return {
      type: 'apVoucherVoid',
      voucherId: Number(fields.get('voucherId')),
      reason: fields.get('reason')
    }
  }
  if (type === 'ap-hold') {
    return {
      type: 'apHold',
      targetType: fields.get('targetType'),
      targetId: Number(fields.get('targetId')),
      action: fields.get('holdAction'),
      code: fields.get('code') ?? '',
      reason: fields.get('reason')
    }
  }
  if (type === 'ap-credit') {
    return {
      type: 'apCredit',
      targetType: fields.get('targetType'),
      targetId: Number(fields.get('targetId')),
      ref: fields.get('ref'),
      account: fields.get('account'),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      reason: fields.get('reason')
    }
  }
  if (type === 'ap-run') {
    const items = form.runItems()
    if (!items.length) throw new Error('Select at least one bill or voucher for the payment run.')
    return {
      type: 'apPaymentRun',
      bankAccount: fields.get('bankAccount'),
      postingDate: fields.get('postingDate'),
      ref: fields.get('ref') ?? '',
      notes: fields.get('notes') ?? '',
      items
    }
  }
  throw new Error('Unsupported accounts payable form.')
}

export function payablesDesk({
  data, entityId, company, events, orders, bills, directory, accounts, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, dollars, sum, match, po, saveCsv, download = null, headers = null, mode = 'books', actor = null
}) {
  const scoped = r => r.entityId === entityId
  const order = id => orders.find(o => o.id === id)
  const today = new Date().toISOString().slice(0, 10)
  const soon = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10)
  const suppliers = directory.filter(c => c.kind === 'supplier')
  const entityVouchers = (data.apVouchers ?? []).filter(scoped)
  const voucherLines = data.apVoucherLines ?? []
  const entityHolds = (data.apHolds ?? []).filter(scoped)
  const entityCredits = (data.apCredits ?? []).filter(scoped).reverse()
  const entityRuns = (data.paymentRuns ?? []).filter(scoped).reverse()
  const runLinesAll = data.paymentRunLines ?? []

  const holdMap = new Map()
  for (const h of entityHolds) holdMap.set(`${h.targetType}:${h.targetId}`, h)
  const isHeld = (t, id) => holdMap.get(`${t}:${id}`)?.action === 'hold'

  const billEvents = new Map(events.filter(e => e.type === 'bill').map(e => [e.billId, e.id]))
  const poBillItems = bills.map(b => {
    const ord = order(b.orderId)
    return {
      kind: 'bill', id: b.id, eventId: billEvents.get(b.id), ref: b.ref, supplier: ord?.supplier ?? '',
      source: po(b.orderId), due: b.due, total: b.cost * b.qty, balance: b.balance,
      voided: Boolean(b.voided), paid: Boolean(b.paid),
      status: b.voided ? 'Reversed' : b.paid ? 'Paid' : b.balance < b.cost * b.qty ? 'Part paid' : 'Matched'
    }
  })
  const voucherItems = entityVouchers.map(v => {
    const ls = voucherLines.filter(l => l.voucherId === v.id)
    const accts = ls.map(l => l.account).join(', ')
    return {
      kind: 'voucher', id: v.id, eventId: v.eventId, ref: v.ref, supplier: v.supplier,
      source: accts + (v.description ? ' · ' + v.description : ''), due: v.due, total: v.amount,
      balance: v.status === 'voided' ? 0 : v.amount - v.paid,
      voided: v.status === 'voided', paid: v.status === 'paid',
      paidAmount: v.paid,
      status: v.status === 'voided' ? 'Voided' : v.status === 'paid' ? 'Paid' : v.paid > 0 ? 'Part paid' : 'Open'
    }
  })
  const allRows = [...poBillItems, ...voucherItems].sort((a, b) => a.due.localeCompare(b.due) || (b.eventId ?? 0) - (a.eventId ?? 0))

  const openRows = allRows.filter(r => !r.voided && r.balance > 0)
  const openTotal = sum(openRows, r => r.balance)
  const pastDueTotal = sum(openRows.filter(r => r.due < today), r => r.balance)
  const heldRows = openRows.filter(r => isHeld(r.kind, r.id))
  const heldTotal = sum(heldRows, r => r.balance)
  const dueSoonTotal = sum(openRows.filter(r => r.due >= today && r.due <= soon), r => r.balance)

  const runRows = entityRuns.map(r => [
    btn('ap-run-paper', r.runCode, r.id, 'link'),
    r.postingDate,
    esc(r.bankAccount),
    r.count,
    money(r.totalAmount),
    esc(r.ref || '—'),
    btn('ap-run-paper', 'Remittance', r.id, '', r.runCode) + (actor?.role === 'owner' ? btn('ap-run-nacha', 'Export .ach', r.id, '', r.runCode) : '')
  ])

  function rows() {
    const visible = allRows.filter(r => match(r.eventId, r.kind === 'bill' ? 'PO bill' : 'Expense bill', r.ref, r.supplier, r.source, r.due, r.status))
    saveCsv([['Entry', 'Type', 'Invoice', 'Supplier', 'Source / Account', 'Due', 'Total', 'Balance', 'Status', 'Payment hold'],
      ...visible.map(r => [r.eventId, r.kind === 'bill' ? 'PO bill' : 'Expense bill', r.ref, r.supplier, r.source, r.due, (r.total / 100).toFixed(2), (r.balance / 100).toFixed(2), r.status, isHeld(r.kind, r.id) ? 'Held' : ''])])
    const names = ['Entry', 'Type', 'Invoice', 'Supplier', 'Source / Account', 'Due', '#Total', '#Balance', 'Status', '']
    const tableRows = visible.map(r => {
      const hold = holdMap.get(`${r.kind}:${r.id}`)
      const held = hold?.action === 'hold'
      const badgeEl = held
        ? badge('On hold' + (hold.code ? ' · ' + hold.code : ''), 'orange')
        : badge(r.status, r.voided ? 'orange' : r.paid ? 'green' : r.due < today ? 'orange' : 'blue')
      const act = []
      if (!r.voided && !r.paid && r.balance > 0) {
        if (r.kind === 'bill') {
          act.push(held ? btn('ap-release-bill', 'Release hold', r.id, '', r.ref) : btn('pay', 'Record payment', r.id, '', r.ref + ' · ' + r.supplier))
          act.push(btn('ap-credit-bill', 'Credit memo', r.id, '', r.ref))
          if (!held) act.push(btn('ap-hold-bill', 'Hold', r.id, '', r.ref))
        } else {
          act.push(held ? btn('ap-release-voucher', 'Release hold', r.id, '', r.ref) : btn('ap-pay-voucher', 'Pay', r.id, '', r.ref + ' · ' + r.supplier))
          act.push(btn('ap-credit-voucher', 'Credit memo', r.id, '', r.ref))
          if (!held) act.push(btn('ap-hold-voucher', 'Hold', r.id, '', r.ref))
          if (!r.paidAmount) act.push(btn('ap-void-voucher', 'Void', r.id, '', r.ref))
        }
      }
      return [
        btn('trace', '<span class="sr">Entry </span>' + r.eventId, r.eventId, 'entry'),
        r.kind === 'bill' ? 'PO bill' : 'Expense',
        esc(r.ref),
        esc(r.supplier),
        esc(r.source),
        r.due,
        money(r.total),
        money(r.balance),
        badgeEl,
        act.join('')
      ]
    })
    document.querySelector('#results').innerHTML = list('supplier bills and vouchers', names, tableRows,
      'Receive PO items in Purchasing to match a bill, or click New expense bill for utilities and services.')
  }

  function render() {
    const creditSection = entityCredits.length ? `<details><summary>Supplier credit memos (${entityCredits.length})</summary>
      ${table(['Entry', 'Ref', 'Supplier', 'Account', '#Amount', 'Reason', 'Date'], entityCredits.map(c => [
        btn('trace', '#' + c.eventId, c.eventId, 'entry'), esc(c.ref), esc(c.supplier), esc(c.account), money(c.amount), esc(c.reason), c.created.slice(0, 10)
      ]))}</details>` : ''
    const holdSection = entityHolds.length ? `<details><summary>Payment hold log (${entityHolds.length})</summary>
      ${table(['Target', 'Action', 'Code', 'Reason', 'By', 'Date'], entityHolds.slice().reverse().map(h => [
        esc((h.targetType === 'bill' ? 'PO bill #' : 'Voucher #') + h.targetId), esc(h.action), esc(h.code || '—'), esc(h.reason), esc(h.operator || 'Owner'), h.created.slice(0, 10)
      ]))}</details>` : ''

    document.querySelector('#body').innerHTML = stats([
      ['Open payables', money(openTotal)],
      ['Past due', (pastDueTotal ? '<i class="amber"></i>' : '') + money(pastDueTotal)],
      ['Bills on hold', heldRows.length + `<small>${money(heldTotal)}</small>`],
      ['Due within 7 days', money(dueSoonTotal)]
    ]) + `<section><div class="bar"><h2>Supplier bills &amp; expense vouchers</h2>
      <div class="actions">${btn('ap-voucher', 'New expense bill', '', 'primary')}${btn('ap-run', 'Payment run')}${btn('bill', 'Match PO bill')}</div>
      ${search('invoices, suppliers or accounts')}</div>
      <div id="results"></div>${creditSection}${holdSection}</section>
      <section><div class="bar"><h2>Batch payment runs</h2><div class="actions">${btn('ap-run', 'New payment run')}</div></div>
      ${list('payment runs', ['Run', 'Date', 'Bank account', '#Bills', '#Total', 'Reference', ''], runRows, 'No batch payment runs posted yet.')}</section>`
    rows()
  }

  function action(type, id) {
    const bankAccts = accounts.filter(a => a.kind === 'bank')
    const bankOpts = bankAccts.map(a => option(a.name, a.name)).join('')
    const distAccts = accounts.filter(a => !a.controlled && ['expense', 'asset'].includes(a.kind))
    const distOpts = distAccts.map(a => option(a.name, a.name)).join('')
    const supplierList = '<datalist id="ap-suppliers">' + suppliers.map(s => option(s.name, s.name)).join('') + '</datalist>'

    if (type === 'ap-voucher') {
      if (!distAccts.length) return dialog('Add an expense account first', '<p>Open Statements → Add account to add an expense or asset account.</p>' + btn('close', 'Close'))
      dialog('New expense supplier bill', `<form data-type="ap-voucher">
        <p>Record a non-PO supplier invoice (utilities, rent, repairs or services) into Accounts payable.</p>
        <div class="fields">
          <label>Supplier<input name="supplier" required maxlength="120" list="ap-suppliers"></label>${supplierList}
          ${input('ref', 'Invoice reference')}${input('description', 'Description')}
          <label>Invoice date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${number('terms', 'Payment terms (days)', 0, 0)}
          ${input('department', 'Department (optional)', '', false)}${input('project', 'Project (optional)', '', false)}
        </div>
        <div id="ap-lines"></div>
        <button type="button" id="add-ap-line">Add distribution line</button>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save expense bill</button></div></form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const linesBox = form.querySelector('#ap-lines')
      function addLine() {
        const row = document.createElement('div')
        row.className = 'fields proc-line'
        row.innerHTML = select('account', 'Account', distOpts) + dollars('lineAmount', 'Amount ($)') +
          input('memo', 'Memo (optional)', '', false) + (linesBox.children.length ? '<button type="button">Remove</button>' : '')
        linesBox.append(row)
        const rm = row.querySelector('button')
        if (rm) rm.onclick = () => { row.remove(); form.oninput() }
        form.oninput()
      }
      form.voucherLines = () => [...linesBox.children].map(row => ({
        account: row.querySelector('select').value,
        amount: Math.round(Number(row.querySelector('[name=lineAmount]').value || 0) * 100),
        memo: row.querySelector('[name=memo]').value
      })).filter(l => l.amount > 0)
      f.supplier.onchange = () => {
        f.terms.value = suppliers.find(s => s.name.toLowerCase() === f.supplier.value.trim().toLowerCase())?.terms ?? 0
        form.oninput()
      }
      form.oninput = () => {
        const total = sum(form.voucherLines(), l => l.amount)
        const due = f.postingDate.value ? new Date(Date.parse(f.postingDate.value) + (+f.terms.value || 0) * 86400000).toISOString().slice(0, 10) : today
        document.querySelector('#preview').textContent = `Total ${money(total)} · Due ${due}`
      }
      form.querySelector('#add-ap-line').onclick = addLine
      addLine()
      f.supplier.focus()
      return
    }

    if (type === 'ap-pay-voucher') {
      const v = entityVouchers.find(x => x.id === id)
      const rem = v.amount - v.paid
      dialog('Pay expense bill · ' + esc(v.ref), `<form data-type="ap-pay-voucher">
        <input type="hidden" name="voucherId" value="${v.id}">
        <p>${esc(v.supplier)} · Remaining balance <b>${money(rem)}</b></p>
        <div class="fields">
          ${select('bankAccount', 'Pay from account', bankOpts)}
          ${dollars('amount', 'Payment ($)', (rem / 100).toFixed(2))}
          <label>Payment date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('reason', 'Payment reference (optional)', '', false)}
        </div><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Record payment</button></div></form>`)
      document.querySelector('dialog form [name=amount]').max = (rem / 100).toFixed(2)
      document.querySelector('dialog form [name=amount]').focus()
      return
    }

    if (type === 'ap-void-voucher') {
      const v = entityVouchers.find(x => x.id === id)
      dialog('Void expense bill · ' + esc(v.ref), `<form data-type="ap-void-voucher">
        <input type="hidden" name="voucherId" value="${v.id}">
        <p>Reverse ${esc(v.supplier)} (${money(v.amount)}) from Accounts payable and its expense accounts.</p>
        <div class="fields">${input('reason', 'Void reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm void</button></div></form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'ap-hold-bill' || type === 'ap-release-bill' || type === 'ap-hold-voucher' || type === 'ap-release-voucher') {
      const targetType = type.endsWith('-bill') ? 'bill' : 'voucher'
      const releasing = type.startsWith('ap-release-')
      const row = allRows.find(r => r.kind === targetType && r.id === id)
      dialog(releasing ? 'Release payment hold' : 'Place bill on payment hold', `<form data-type="ap-hold">
        <input type="hidden" name="targetType" value="${targetType}">
        <input type="hidden" name="targetId" value="${id}">
        <input type="hidden" name="holdAction" value="${releasing ? 'release' : 'hold'}">
        <p>${esc(row.supplier)} · Invoice ${esc(row.ref)} · Balance ${money(row.balance)}</p>
        <div class="fields">
          ${releasing ? `<input type="hidden" name="code" value="${esc(holdMap.get(`${targetType}:${id}`)?.code ?? '')}">`
            : select('code', 'Hold code', [['dispute', 'Invoice dispute'], ['price', 'Price variance'], ['quality', 'Quality review'], ['approval', 'Pending approval'], ['other', 'Other']].map(([v, l]) => option(v, l)).join(''))}
          ${input('reason', releasing ? 'Release reason' : 'Hold reason')}
        </div><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">${releasing ? 'Release hold' : 'Place hold'}</button></div></form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'ap-credit-bill' || type === 'ap-credit-voucher') {
      const targetType = type === 'ap-credit-bill' ? 'bill' : 'voucher'
      const row = allRows.find(r => r.kind === targetType && r.id === id)
      const defAcct = targetType === 'voucher'
        ? (voucherLines.find(l => l.voucherId === id)?.account ?? distAccts[0]?.name)
        : (distAccts.find(a => a.name === 'Purchase price variance')?.name ?? distAccts[0]?.name)
      const creditOpts = distAccts.map(a => option(a.name, a.name, a.name === defAcct)).join('')
      dialog('Apply supplier credit memo', `<form data-type="ap-credit">
        <input type="hidden" name="targetType" value="${targetType}">
        <input type="hidden" name="targetId" value="${id}">
        <p>${esc(row.supplier)} · Invoice ${esc(row.ref)} · Open balance <b>${money(row.balance)}</b></p>
        <div class="fields">
          ${input('ref', 'Credit memo reference')}
          ${select('account', 'Credit offset account', creditOpts)}
          ${dollars('amount', 'Credit amount ($)', (row.balance / 100).toFixed(2))}
          <label>Posting date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('reason', 'Reason')}
        </div><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Apply credit memo</button></div></form>`)
      document.querySelector('dialog form [name=amount]').max = (row.balance / 100).toFixed(2)
      document.querySelector('dialog form [name=ref]').focus()
      return
    }

    if (type === 'ap-run-nacha') {
      const run = entityRuns.find(r => r.id === id)
      const rLines = runLinesAll.filter(l => l.runId === id)
      const uniqueSuppliers = [...new Set(rLines.map(l => l.supplier))]
      dialog(`Export NACHA .ach · ${esc(run.runCode)}`, `<form id="ap-nacha-form">
        <p>${esc(run.runCode)} · ${run.postingDate} · ${rLines.length} lines · <b>${money(run.totalAmount)}</b>. Nothing is transmitted automatically; upload the downloaded .ach file to your bank.</p>
        <p id="ap-orig-status" role="status">Checking saved ACH originator…</p>
        <div class="fields">
          <label>Effective entry date<input type="date" name="effectiveDate" required value="${esc(run.postingDate)}"></label>
          ${select('secCode', 'SEC class code', option('CCD', 'CCD · Corporate vendor payments', true) + option('PPD', 'PPD · Individual / contractor payments'))}
        </div>
        <details id="ap-orig-box">
          <summary>Originator bank details (saved locally outside SQLite)</summary>
          <div class="fields">
            <label>Company name (max 16)<input name="origName" maxlength="16" value="${esc((company(entityId) ?? '').slice(0, 16))}"></label>
            <label>Company / IRS ID (max 10)<input name="origCompanyId" maxlength="10" placeholder="123456789"></label>
            <label>Origin bank name<input name="origBank" maxlength="23" value="${esc(run.bankAccount.slice(0, 23))}"></label>
            <label>Originator 9-digit ABA routing<input name="origRouting" maxlength="9" inputmode="numeric" pattern="[0-9]{9}"></label>
            <label>Originator account number<input name="origAccount" maxlength="17" inputmode="numeric" pattern="[0-9]{4,17}"></label>
          </div>
        </details>
        <fieldset><legend>Receiving supplier bank details</legend>
          ${uniqueSuppliers.map((sup, idx) => `<div class="fields proc-line">
            <label>${esc(sup)} · Routing (9 digits)<input name="recRouting_${idx}" required maxlength="9" inputmode="numeric" pattern="[0-9]{9}"></label>
            <label>Account number<input name="recAccount_${idx}" required maxlength="17" inputmode="numeric" pattern="[0-9]{4,17}"></label>
            ${select(`recType_${idx}`, 'Type', option('checking', 'Checking', true) + option('savings', 'Savings'))}
          </div>`).join('')}
        </fieldset>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Download .ach file</button></div>
      </form>`)
      const form = document.querySelector('#ap-nacha-form'), alertEl = form.querySelector('[role=alert]'), origStatus = form.querySelector('#ap-orig-status')
      let origConfigured = false
      fetch('/api/v1/rails/status', { headers }).then(r => r.json()).then(st => {
        origConfigured = Boolean(st?.achOriginator?.configured)
        origStatus.textContent = origConfigured
          ? `Originator configured: ${st.achOriginator.companyName} (routing ••••${st.achOriginator.routingLast4}, acct ••••${st.achOriginator.accountLast4}).`
          : 'Enter your company originator routing & account below to save locally.'
        if (!origConfigured) form.querySelector('#ap-orig-box').open = true
      }).catch(() => { origStatus.textContent = 'Enter originator details below if not saved yet.' })
      form.onsubmit = async ev => {
        ev.preventDefault()
        alertEl.textContent = ''
        const f = form.elements
        const submitBtn = form.querySelector('.primary')
        submitBtn.disabled = true
        try {
          const origRouting = f.origRouting.value.trim()
          const origAccount = f.origAccount.value.trim()
          if (origRouting || origAccount || !origConfigured) {
            const cfgRes = await fetch('/api/v1/rails/config', {
              method: 'POST',
              headers: { ...headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                achOriginator: {
                  companyName: f.origName.value.trim(),
                  companyId: f.origCompanyId.value.trim(),
                  bankName: f.origBank.value.trim(),
                  routingNumber: origRouting,
                  accountNumber: origAccount,
                  accountType: 'checking'
                }
              })
            })
            const cfgOut = await cfgRes.json()
            if (!cfgRes.ok) throw new Error(cfgOut)
            origConfigured = Boolean(cfgOut?.achOriginator?.configured)
          }
          const recipients = {}
          uniqueSuppliers.forEach((sup, idx) => {
            recipients[sup] = {
              routingNumber: f[`recRouting_${idx}`].value.trim(),
              accountNumber: f[`recAccount_${idx}`].value.trim(),
              accountType: f[`recType_${idx}`].value
            }
          })
          const res = await fetch('/api/v1/rails/nacha', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode, entityId, runId: run.id,
              effectiveDate: f.effectiveDate.value,
              secCode: f.secCode.value,
              recipients
            })
          })
          const out = await res.json()
          if (!res.ok) throw new Error(out)
          download?.(out.filename, out.content, 'text/plain;charset=utf-8')
          document.querySelector('dialog').close()
        } catch (err) {
          alertEl.textContent = err.message
        } finally {
          submitBtn.disabled = false
        }
      }
      return
    }

    if (type === 'ap-run-paper') {
      const run = entityRuns.find(r => r.id === id)
      const rLines = runLinesAll.filter(l => l.runId === id)
      dialog(run.runCode + ' · Remittance register', `<article class="proc-paper"><h2>${esc(company(entityId))}</h2>
        <h3>Payment run ${esc(run.runCode)} · ${run.postingDate}</h3>
        <p>Bank account: <b>${esc(run.bankAccount)}</b>${run.ref ? ' · Ref: ' + esc(run.ref) : ''}</p>
        ${table(['Supplier', 'Invoice', 'Type', 'Entry', '#Paid'], rLines.map(l => [
          esc(l.supplier), esc(l.invoiceRef), l.targetType === 'bill' ? 'PO bill' : 'Expense bill', '#' + l.eventId, money(l.amount)
        ]))}
        <h3>Total paid · ${money(run.totalAmount)} (${run.count} bills)</h3>
        ${run.notes ? '<p>' + esc(run.notes) + '</p>' : ''}</article>
        <div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
      return
    }

    if (type === 'ap-run') {
      dialog('Batch payment proposal & run', `<form data-type="ap-run">
        <p>Select open unheld bills due on or before the cutoff date to pay in one batch.</p>
        <div class="fields">
          <label>Pay bills due through (optional)<input type="date" name="throughDate" value=""></label>
          <label>Filter supplier (optional)<input name="supplier" list="ap-suppliers"></label>${supplierList}
          ${select('bankAccount', 'Pay from account', bankOpts)}
          <label>Payment date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('ref', 'Batch reference (optional)', '', false)}
        </div>
        <div id="ap-proposal"></div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post payment run</button></div></form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const proposalBox = form.querySelector('#ap-proposal')
      const refreshProposal = () => {
        const prop = buildPaymentProposal(bills.filter(scoped).map(b => ({ ...b, supplier: order(b.orderId)?.supplier ?? '' })),
          entityVouchers, entityHolds, { throughDate: f.throughDate.value, supplier: f.supplier.value })
        const eligibleHtml = prop.eligible.length
          ? `<fieldset><legend>Eligible for payment (${prop.eligible.length} · ${money(prop.totalEligible)})</legend>` +
            prop.eligible.map((item, idx) => `<div class="fields proc-line">
              <label><input type="checkbox" data-run-check="${idx}" checked> ${esc(item.supplier)} · ${esc(item.ref)} (Due ${item.due})</label>
              <input type="number" step="0.01" min="0.01" max="${(item.balance / 100).toFixed(2)}" data-run-amt="${idx}" value="${(item.balance / 100).toFixed(2)}">
            </div>`).join('') + '</fieldset>'
          : '<p class="empty">No unheld open bills match the filter.</p>'
        const heldHtml = prop.held.length
          ? `<details open><summary>Excluded · On payment hold (${prop.held.length} · ${money(prop.totalHeld)})</summary>` +
            table(['Supplier', 'Invoice', 'Due', '#Balance', 'Hold reason'], prop.held.map(h => [
              esc(h.supplier), esc(h.ref), h.due, money(h.balance), esc((h.code ? h.code + ': ' : '') + h.reason)
            ])) + '</details>'
          : ''
        proposalBox.innerHTML = eligibleHtml + heldHtml
        form._eligible = prop.eligible
        for (const el of proposalBox.querySelectorAll('[data-run-check],[data-run-amt]')) {
          el.addEventListener('input', updatePreview)
          el.addEventListener('change', updatePreview)
        }
        updatePreview()
      }
      const updatePreview = () => {
        const items = form.runItems()
        const tot = sum(items, i => i.amount)
        document.querySelector('#preview').textContent = `${items.length} bill(s) selected · Total payment ${money(tot)}`
        form.querySelector('.primary').disabled = !items.length
      }
      form.runItems = () => {
        const listItems = form._eligible ?? []
        return [...proposalBox.querySelectorAll('[data-run-check]')].flatMap(cb => {
          if (!cb.checked) return []
          const idx = +cb.dataset.runCheck
          const item = listItems[idx]
          const amt = Math.round(Number(proposalBox.querySelector(`[data-run-amt="${idx}"]`).value || 0) * 100)
          return amt > 0 ? [{ targetType: item.targetType, targetId: item.targetId, amount: amt }] : []
        })
      }
      f.throughDate.onchange = f.supplier.oninput = refreshProposal
      refreshProposal()
      f.postingDate.focus()
    }
  }

  return { render, rows, action }
}
