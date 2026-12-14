export const expenseLabels = {
  expensePolicy: 'Expense policy',
  cardImport: 'Corporate card charge',
  expenseSubmit: 'Expense report',
  expenseReview: 'Expense audit review',
  expensePost: 'Post expense voucher',
  expenseReimburse: 'Employee reimbursement',
  cardSettle: 'Corporate card settlement'
}

const reportBadges = {
  submitted: ['Submitted', 'blue'],
  approved: ['Approved', 'orange'],
  posted: ['Posted', 'orange'],
  reimbursed: ['Reimbursed', 'green'],
  rejected: ['Rejected', 'orange']
}

const cardBadges = {
  unmatched: ['Unmatched', 'orange'],
  matched: ['Matched', 'blue'],
  settled: ['Settled', 'green']
}

const expenseCategories = [
  ['travel', 'Air / Rail / Transit'],
  ['lodging', 'Lodging & Hotel'],
  ['meals', 'Meals & Entertainment'],
  ['mileage', 'Personal Vehicle Mileage'],
  ['office', 'Office & Supplies'],
  ['software', 'Software & Subscriptions'],
  ['other', 'Other Business Expense']
]

export function computeMileageCents(miles, rateCents = 70) {
  const m = Number(miles)
  const r = Number(rateCents)
  if (!Number.isFinite(m) || m <= 0 || !Number.isFinite(r) || r < 0) return 0
  return Math.round(m) * Math.round(r)
}

export function auditExpenseLine(line = {}, policy = null) {
  if (!policy) return { flagged: false, warning: '' }
  const reasons = []
  if (policy.maxLineAmount > 0 && Number(line.amount ?? 0) > policy.maxLineAmount) {
    reasons.push(`Exceeds limit ($${(policy.maxLineAmount / 100).toFixed(2)})`)
  }
  if (policy.receiptThreshold > 0 && Number(line.amount ?? 0) >= policy.receiptThreshold && !String(line.receiptRef ?? '').trim()) {
    reasons.push(`Missing receipt (>= $${(policy.receiptThreshold / 100).toFixed(2)})`)
  }
  return { flagged: reasons.length > 0, warning: reasons.join('; ') }
}

export function expenseCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = v => Math.round(Number(v || 0) * 100)
  if (type === 'exp-policy') {
    return {
      type: 'expensePolicy',
      category: fields.get('category'),
      account: fields.get('account'),
      maxLineAmount: cents(fields.get('maxLineAmount')),
      receiptThreshold: cents(fields.get('receiptThreshold')),
      mileageRate: cents(fields.get('mileageRate'))
    }
  }
  if (type === 'exp-card') {
    return {
      type: 'cardImport',
      cardRef: fields.get('cardRef') ?? '',
      cardholder: fields.get('cardholder'),
      last4: fields.get('last4'),
      txDate: fields.get('txDate'),
      merchant: fields.get('merchant'),
      category: fields.get('category'),
      amount: cents(fields.get('amount'))
    }
  }
  if (type === 'exp-submit') {
    const lines = form.expenseLines()
    if (!lines.length) throw new Error('Add at least one expense line.')
    return {
      type: 'expenseSubmit',
      reportNo: fields.get('reportNo') ?? '',
      employee: fields.get('employee'),
      title: fields.get('title'),
      reportDate: fields.get('reportDate'),
      department: fields.get('department') ?? '',
      project: fields.get('project') ?? '',
      notes: fields.get('notes') ?? '',
      lines
    }
  }
  if (type === 'exp-review') {
    return {
      type: 'expenseReview',
      reportId: Number(fields.get('reportId')),
      status: fields.get('status'),
      reviewNotes: fields.get('reviewNotes')
    }
  }
  if (type === 'exp-post') {
    return {
      type: 'expensePost',
      reportId: Number(fields.get('reportId')),
      postingDate: fields.get('postingDate')
    }
  }
  if (type === 'exp-reimburse') {
    return {
      type: 'expenseReimburse',
      reportId: Number(fields.get('reportId')),
      bankAccount: fields.get('bankAccount'),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'exp-card-settle') {
    return {
      type: 'cardSettle',
      bankAccount: fields.get('bankAccount'),
      statementRef: fields.get('statementRef'),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  throw new Error('Unsupported expense form.')
}

export function expensesDesk({
  data, entityId, company, accounts, events, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, dollars, sum, match, saveCsv, enabled = true
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const policies = (data.expensePolicies ?? []).filter(scoped)
  const cardTxs = (data.cardTransactions ?? []).filter(scoped).reverse()
  const reports = (data.expenseReports ?? []).filter(scoped).reverse()
  const linesAll = data.expenseLines ?? []
  const settlements = (data.cardSettlements ?? []).filter(scoped).reverse()
  const bankAccts = accounts.filter(a => a.kind === 'bank')
  const expenseAccts = accounts.filter(a => !a.controlled && a.kind === 'expense')

  const pendingAuditCount = reports.filter(r => r.status === 'submitted').length
  const empPayable = sum(reports.filter(r => ['posted', 'reimbursed'].includes(r.status)), r => r.personalTotal - r.reimbursedAmount)
  const totalPostedCard = sum(reports.filter(r => ['posted', 'reimbursed'].includes(r.status)), r => r.cardTotal)
  const totalSettledCard = sum(settlements, s => s.amount)
  const cardPayable = totalPostedCard - totalSettledCard
  const unmatchedCount = cardTxs.filter(c => c.status === 'unmatched').length

  function reportRowsHtml() {
    const filtered = reports.filter(r => match(r.reportNo, r.employee, r.title, r.status, r.department, r.project))
    const body = filtered.map(r => {
      const [lbl, clr] = reportBadges[r.status] ?? ['Submitted', 'blue']
      const openReimb = ['posted', 'reimbursed'].includes(r.status) ? r.personalTotal - r.reimbursedAmount : 0
      const actions = []
      if (enabled && r.status === 'submitted') actions.push(btn('exp-review', 'Audit / Approve', r.id, '', r.reportNo))
      if (enabled && r.status === 'approved') actions.push(btn('exp-post', 'Post to GL', r.id, '', r.reportNo))
      if (enabled && r.status === 'posted' && openReimb > 0) actions.push(btn('exp-reimburse', 'Reimburse', r.id, '', r.reportNo))
      actions.push(btn('exp-paper', 'Claim statement', r.id, '', r.reportNo))
      return [
        btn('exp-paper', r.reportNo, r.id, 'link'),
        esc(r.employee),
        esc(r.title),
        r.reportDate,
        money(r.personalTotal),
        money(r.cardTotal),
        r.policyFlagCount > 0 ? badge(`${r.policyFlagCount} flag${r.policyFlagCount > 1 ? 's' : ''}`, 'orange') : badge('Clear', 'green'),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#exp-report-list').innerHTML = list('expense reports',
      ['Report #', 'Employee', 'Purpose', 'Date', '#Personal', '#Corp Card', 'Policy Audit', 'Status', ''], body,
      'No expense reports submitted yet.')
    saveCsv([
      ['Record', 'Ref', 'EmployeeOrHolder', 'MerchantOrTitle', 'Date', 'PersonalCents', 'CardCents', 'FlagsOrStatus', 'Status'],
      ...filtered.map(r => ['Report', r.reportNo, r.employee, r.title, r.reportDate, r.personalTotal, r.cardTotal, r.policyFlagCount, r.status]),
      ...cardTxs.map(c => ['CardTx', c.cardRef, c.cardholder, c.merchant, c.txDate, 0, c.amount, c.last4, c.status])
    ])
  }

  function cardRowsHtml() {
    const filtered = cardTxs.filter(c => match(c.cardRef, c.cardholder, c.last4, c.merchant, c.category, c.status))
    const body = filtered.map(c => {
      const [lbl, clr] = cardBadges[c.status] ?? ['Unmatched', 'orange']
      const rep = c.matchedReportId ? reports.find(r => r.id === c.matchedReportId) : null
      return [
        esc(c.cardRef),
        esc(`${c.cardholder} (•••• ${c.last4})`),
        c.txDate,
        esc(c.merchant),
        esc(c.category),
        money(c.amount),
        rep ? btn('exp-paper', rep.reportNo, rep.id, 'link') : '—',
        badge(lbl, clr)
      ]
    })
    document.querySelector('#exp-card-list').innerHTML = list('corporate card transactions',
      ['Card Ref', 'Cardholder', 'Tx Date', 'Merchant', 'Category', '#Amount', 'Matched Report', 'Status'], body,
      'No corporate card charges imported yet.')
  }

  function policyRowsHtml() {
    const body = policies.map(p => [
      esc(p.category),
      esc(p.account),
      p.maxLineAmount > 0 ? money(p.maxLineAmount) : 'No limit',
      p.receiptThreshold > 0 ? money(p.receiptThreshold) : 'Optional',
      p.mileageRate > 0 ? money(p.mileageRate) + '/mi' : '—'
    ])
    document.querySelector('#exp-policy-list').innerHTML = list('expense policies',
      ['Category', 'GL Expense Account', '#Max Line Cap', '#Receipt Threshold', 'Mileage Rate'], body,
      'Default policies active ($0.70/mi IRS standard rate, default GL Travel & expenses).')
  }

  function render() {
    document.querySelector('#body').innerHTML =
      stats([
        ['Pending audit', pendingAuditCount],
        ['Employee payable', money(empPayable)],
        ['Corp card payable', money(cardPayable)],
        ['Unmatched card charges', (unmatchedCount ? '<i class="amber"></i>' : '') + unmatchedCount]
      ]) +
      `<section>
        <div class="bar">
          <div>
            <h2>Expense Reports, Mileage &amp; Reimbursements</h2>
            <p class="empty">${enabled ? 'Automated policy audit, corporate card reconciliation, GL accrual &amp; bank disbursement' : 'Expense writes disabled in Company setup'}</p>
          </div>
          <div class="actions">
            ${search('reports, card charges or policies')}
            ${enabled ? btn('exp-new-report', 'New expense report', '', 'primary') : ''}
          </div>
        </div>
        <div id="exp-report-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>Corporate Credit Card Clearing (${money(cardPayable)} open)</h2>
          <div class="actions">
            ${enabled && cardPayable > 0 ? btn('exp-card-settle', 'Settle card statement') : ''}
            ${enabled ? btn('exp-new-card', 'Log card charge') : ''}
          </div>
        </div>
        <div id="exp-card-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>Category Policies, GL Mapping &amp; Mileage Rates</h2>
          <div class="actions">${enabled ? btn('exp-new-policy', 'Configure policy') : ''}</div>
        </div>
        <div id="exp-policy-list"></div>
      </section>`
    rows()
  }

  function rows() {
    reportRowsHtml()
    cardRowsHtml()
    policyRowsHtml()
  }

  function openPaper(reportId) {
    const r = reports.find(x => x.id === reportId)
    if (!r) return
    const lines = linesAll.filter(l => l.reportId === r.id)
    dialog('Expense Claim & Audit Statement · ' + esc(r.reportNo), `<div class="proc-paper">
      <h2>Expense Claim &amp; Audit Statement · ${esc(r.reportNo)}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')}<br>
      <b>Employee:</b> ${esc(r.employee)} · <b>Purpose:</b> ${esc(r.title)} · <b>Date:</b> ${esc(r.reportDate)}<br>
      <b>Personal Reimbursable:</b> ${money(r.personalTotal)} · <b>Corporate Card:</b> ${money(r.cardTotal)} · <b>Total:</b> ${money(r.totalAmount)}<br>
      <b>Reimbursed:</b> ${money(r.reimbursedAmount)} · <b>Status:</b> ${esc(r.status)} · <b>Policy Exceptions:</b> ${r.policyFlagCount}</p>
      <h3>Itemized Expenses</h3>
      ${table(['Date', 'Category', 'Merchant', 'Funding', 'GL Account', 'Audit Flag', '#Amount'], lines.map(l => [
        l.txDate, esc(l.category + (l.miles > 0 ? ` (${l.miles} mi)` : '')), esc(l.merchant),
        esc(l.paymentSource === 'corporate_card' ? 'Corp Card' : 'Personal'),
        esc(l.account),
        esc(l.policyWarning || 'OK'),
        money(l.amount)
      ]))}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function action(type, id) {
    if (!enabled && type !== 'exp-paper') {
      return dialog('Module disabled', '<p>Enable the Travel & Expense module in Company setup first.</p>' + btn('close', 'Close'))
    }
    if (type === 'exp-paper') return openPaper(id)

    if (type === 'exp-new-policy') {
      const acctOpts = expenseAccts.map(a => option(a.name, a.name, a.name === 'Travel & expenses')).join('')
      dialog('Configure Category Policy', `<form data-type="exp-policy">
        <div class="fields">
          ${select('category', 'Category', expenseCategories.map(([v, l]) => option(v, l)).join(''))}
          ${select('account', 'GL expense account', acctOpts)}
          ${number('maxLineAmount', 'Max per line ($ · 0 unlimited)', 0, 0, 0.01)}
          ${number('receiptThreshold', 'Receipt required at ($ · 0 optional)', 25, 0, 0.01)}
          ${number('mileageRate', 'Mileage rate ($/mile)', 0.7, 0, 0.01)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save policy</button></div>
      </form>`)
      return
    }

    if (type === 'exp-new-card') {
      dialog('Log Corporate Card Charge', `<form data-type="exp-card">
        <div class="fields">
          ${input('cardRef', 'Reference (optional auto)', '', false)}
          ${input('cardholder', 'Cardholder name')}
          ${input('last4', 'Card last 4 digits', '4821')}
          <label>Transaction date<input type="date" required name="txDate" value="${today}" max="${today}"></label>
          ${input('merchant', 'Merchant')}
          ${select('category', 'Category', expenseCategories.map(([v, l]) => option(v, l)).join(''))}
          ${dollars('amount', 'Amount ($)')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Record charge</button></div>
      </form>`)
      document.querySelector('dialog form [name=cardholder]').focus()
      return
    }

    if (type === 'exp-new-report') {
      const openCards = cardTxs.filter(c => c.status === 'unmatched')
      const policyMap = new Map(policies.map(p => [p.category, p]))
      dialog('New Expense Report', `<form data-type="exp-submit">
        <div class="fields">
          ${input('reportNo', 'Report # (optional auto)', '', false)}
          ${input('employee', 'Employee name')}
          ${input('title', 'Trip / expense purpose')}
          <label>Report date<input type="date" required name="reportDate" value="${today}" max="${today}"></label>
          ${input('department', 'Department (optional)', '', false)}
          ${input('project', 'Project (optional)', '', false)}
        </div>
        <fieldset><legend>Expense lines</legend>
          <div id="exp-lines" class="stack"></div>
          <div class="actions">${btn('exp-add-line', 'Add expense line')}</div>
        </fieldset>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Submit report</button></div>
      </form>`)
      const form = document.querySelector('dialog form')
      const box = form.querySelector('#exp-lines')
      let lineSeq = 0
      const addLine = () => {
        const idx = lineSeq++
        const cardOpts = option('', 'None (manual personal entry)') +
          openCards.map(c => option(c.id, `${c.cardRef} · ${c.merchant} (${money(c.amount)})`)).join('')
        box.insertAdjacentHTML('beforeend', `<fieldset data-exp-row="${idx}">
          <legend>Line ${idx + 1}</legend>
          <div class="fields">
            ${select('cat_' + idx, 'Category', expenseCategories.map(([v, l]) => option(v, l)).join(''))}
            <label>Tx date<input type="date" required name="dt_${idx}" value="${today}" max="${today}"></label>
            ${input('merch_' + idx, 'Merchant / route')}
            ${select('src_' + idx, 'Payment source', option('personal', 'Personal out-of-pocket') + option('corporate_card', 'Corporate card charge'))}
            ${select('card_' + idx, 'Match corporate card feed', cardOpts)}
            ${number('miles_' + idx, 'Miles', 0, 0, 1)}
            ${number('amt_' + idx, 'Amount ($)', 0, 0, 0.01)}
            ${input('rcpt_' + idx, 'Receipt reference (optional)', '', false)}
          </div>
          <div class="actions">${btn('exp-del-line', 'Remove line', idx)}</div>
        </fieldset>`)
        syncRows()
      }
      const syncRows = () => {
        for (const fs of box.querySelectorAll('[data-exp-row]')) {
          const idx = fs.dataset.expRow
          const cat = fs.querySelector(`[name=cat_${idx}]`).value
          const src = fs.querySelector(`[name=src_${idx}]`).value
          const cardSel = fs.querySelector(`[name=card_${idx}]`)
          const milesInp = fs.querySelector(`[name=miles_${idx}]`)
          const amtInp = fs.querySelector(`[name=amt_${idx}]`)
          cardSel.closest('label').hidden = src !== 'corporate_card'
          milesInp.closest('label').hidden = cat !== 'mileage'
          if (src === 'corporate_card' && cardSel.value) {
            const matched = openCards.find(c => c.id === +cardSel.value)
            if (matched) {
              amtInp.value = (matched.amount / 100).toFixed(2)
              if (!fs.querySelector(`[name=merch_${idx}]`).value) fs.querySelector(`[name=merch_${idx}]`).value = matched.merchant
              fs.querySelector(`[name=dt_${idx}]`).value = matched.txDate
            }
          } else if (cat === 'mileage') {
            const mi = Math.max(0, Math.round(Number(milesInp.value || 0)))
            const rate = policyMap.get('mileage')?.mileageRate ?? 70
            if (mi > 0) amtInp.value = (computeMileageCents(mi, rate) / 100).toFixed(2)
          }
        }
        const parsed = form.expenseLines()
        let pTot = 0, cTot = 0, flags = 0
        for (const l of parsed) {
          if (l.paymentSource === 'corporate_card') cTot += l.amount
          else pTot += l.amount
          if (auditExpenseLine(l, policyMap.get(l.category)).flagged) flags += 1
        }
        form.querySelector('#preview').textContent =
          `${parsed.length} line(s) · Personal ${money(pTot)} · Corp card ${money(cTot)} · Total ${money(pTot + cTot)}${flags ? ` · ${flags} policy warning(s)` : ''}`
      }
      box.onclick = ev => {
        const b = ev.target.closest('[data-do=exp-del-line]')
        if (!b) return
        ev.preventDefault()
        b.closest('[data-exp-row]').remove()
        syncRows()
      }
      form.querySelector('[data-do=exp-add-line]').onclick = ev => {
        ev.preventDefault()
        addLine()
      }
      form.oninput = form.onchange = syncRows
      form.expenseLines = () => [...box.querySelectorAll('[data-exp-row]')].map(fs => {
        const idx = fs.dataset.expRow
        const src = fs.querySelector(`[name=src_${idx}]`).value
        const cardRaw = fs.querySelector(`[name=card_${idx}]`).value
        const cat = fs.querySelector(`[name=cat_${idx}]`).value
        const miles = cat === 'mileage' ? Math.round(Number(fs.querySelector(`[name=miles_${idx}]`).value || 0)) : 0
        return {
          category: cat,
          txDate: fs.querySelector(`[name=dt_${idx}]`).value,
          merchant: fs.querySelector(`[name=merch_${idx}]`).value,
          paymentSource: src,
          cardTxId: src === 'corporate_card' && cardRaw ? Number(cardRaw) : undefined,
          miles,
          amount: Math.round(Number(fs.querySelector(`[name=amt_${idx}]`).value || 0) * 100),
          receiptRef: fs.querySelector(`[name=rcpt_${idx}]`).value
        }
      })
      addLine()
      form.elements.employee.focus()
      return
    }

    if (type === 'exp-review') {
      const r = reports.find(x => x.id === id)
      dialog('Audit Expense Report · ' + esc(r.reportNo), `<form data-type="exp-review">
        <input type="hidden" name="reportId" value="${r.id}">
        <p>${esc(r.employee)} · Total ${money(r.totalAmount)} · ${r.policyFlagCount} policy exception(s)</p>
        <div class="fields">
          ${select('status', 'Audit decision', option('approved', 'Approve for GL posting') + option('rejected', 'Reject claim'))}
          ${input('reviewNotes', 'Audit comments', 'Policy check complete')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save audit decision</button></div>
      </form>`)
      return
    }

    if (type === 'exp-post') {
      const r = reports.find(x => x.id === id)
      dialog('Post Expense Voucher to GL · ' + esc(r.reportNo), `<form data-type="exp-post">
        <input type="hidden" name="reportId" value="${r.id}">
        <p>Debit expense accounts (${money(r.totalAmount)}) and credit Employee Payable (${money(r.personalTotal)}) / Corp Card Payable (${money(r.cardTotal)}).</p>
        <div class="fields">
          <label>Posting date<input type="date" required name="postingDate" value="${today}" min="${r.reportDate}" max="${today}"></label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Post to GL</button></div>
      </form>`)
      return
    }

    if (type === 'exp-reimburse') {
      const r = reports.find(x => x.id === id)
      const rem = r.personalTotal - r.reimbursedAmount
      dialog('Reimburse Employee · ' + esc(r.reportNo), `<form data-type="exp-reimburse">
        <input type="hidden" name="reportId" value="${r.id}">
        <p>Pay open out-of-pocket reimbursement to <b>${esc(r.employee)}</b> (${money(rem)} remaining).</p>
        <div class="fields">
          ${select('bankAccount', 'Pay from account', bankAccts.map(a => option(a.name, a.name, a.name === 'Cash')).join(''))}
          ${dollars('amount', 'Reimbursement ($)', (rem / 100).toFixed(2))}
          <label>Payment date<input type="date" required name="postingDate" value="${today}" min="${r.reportDate}" max="${today}"></label>
          ${input('notes', 'Payment memo (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Issue reimbursement</button></div>
      </form>`)
      document.querySelector('dialog form [name=amount]').max = (rem / 100).toFixed(2)
      return
    }

    if (type === 'exp-card-settle') {
      dialog('Settle Corporate Card Statement', `<form data-type="exp-card-settle">
        <p>Open Corporate card payable clearing balance: <b>${money(cardPayable)}</b></p>
        <div class="fields">
          ${select('bankAccount', 'Pay from account', bankAccts.map(a => option(a.name, a.name, a.name === 'Cash')).join(''))}
          ${input('statementRef', 'Card statement reference')}
          ${dollars('amount', 'Settlement amount ($)', (cardPayable / 100).toFixed(2))}
          <label>Payment date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Settle card balance</button></div>
      </form>`)
      document.querySelector('dialog form [name=amount]').max = (cardPayable / 100).toFixed(2)
    }
  }

  return { render, rows, action }
}
