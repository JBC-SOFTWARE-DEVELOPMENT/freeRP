export const treasuryLabels = {
  treasuryTransfer: 'Bank transfer',
  debtCreate: 'Debt facility draw',
  debtPayment: 'Debt service payment',
  forecastItemSave: 'Cash forecast memo',
  forecastItemDelete: 'Remove forecast memo'
}

const facilityTypes = [
  ['term_loan', 'Term loan'],
  ['credit_line', 'Revolving credit line'],
  ['equipment_note', 'Equipment financing note']
]

const debtStatusBadges = {
  active: ['Active', 'blue'],
  paid_off: ['Paid off', 'green']
}

const certainties = [
  ['committed', 'Committed'],
  ['probable', 'Probable'],
  ['upside', 'Upside / stretch']
]

function addMonths(isoDate, months) {
  const d = new Date(isoDate + 'T00:00:00Z')
  const origDay = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(origDay, lastDay))
  return d.toISOString().slice(0, 10)
}

function addDays(isoDate, days) {
  return new Date(Date.parse(isoDate + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
}

export function buildAmortizationSchedule(principal, annualRateBps, termMonths, startDate) {
  const P = Math.round(Number(principal))
  const n = Math.round(Number(termMonths))
  const bps = Math.round(Number(annualRateBps))
  if (!Number.isInteger(P) || P < 1 || !Number.isInteger(n) || n < 1 || n > 360 || !Number.isInteger(bps) || bps < 0) {
    throw new Error('Enter valid positive loan principal, term (1-360 months) and non-negative rate.')
  }
  const rows = []
  let balance = P
  if (bps === 0) {
    const base = Math.floor(P / n)
    for (let k = 1; k <= n; k++) {
      const principalDue = k === n ? balance : base
      balance -= principalDue
      rows.push({
        installmentNo: k,
        dueDate: addMonths(startDate, k),
        principalDue,
        interestDue: 0,
        totalPayment: principalDue,
        endingBalance: balance
      })
    }
    return rows
  }
  const r = bps / 10000 / 12
  const factor = Math.pow(1 + r, n)
  const fixedPayment = Math.round(P * (r * factor) / (factor - 1))
  for (let k = 1; k <= n; k++) {
    const interestDue = Math.round(balance * r)
    const principalDue = k === n ? balance : Math.min(balance, Math.max(1, fixedPayment - interestDue))
    balance -= principalDue
    rows.push({
      installmentNo: k,
      dueDate: addMonths(startDate, k),
      principalDue,
      interestDue,
      totalPayment: principalDue + interestDue,
      endingBalance: balance
    })
  }
  return rows
}

export function buildCashForecast({
  startDate,
  weeks = 13,
  openingCash = 0,
  minCashBuffer = 0,
  arFlows = [],
  apFlows = [],
  debtFlows = [],
  memoFlows = []
}) {
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const start = addDays(startDate, i * 7)
    const end = addDays(startDate, i * 7 + 6)
    return {
      week: i + 1,
      start,
      end,
      opening: 0,
      arInflow: 0,
      memoInflow: 0,
      apOutflow: 0,
      debtOutflow: 0,
      memoOutflow: 0,
      netFlow: 0,
      ending: 0,
      belowBuffer: false
    }
  })

  const findBucket = iso => {
    if (!buckets.length) return -1
    if (iso <= buckets[0].end) return 0
    for (let i = 1; i < buckets.length; i++) {
      if (iso >= buckets[i].start && iso <= buckets[i].end) return i
    }
    return -1
  }

  for (const f of arFlows) {
    const idx = findBucket(f.dueDate)
    if (idx >= 0) buckets[idx].arInflow += f.amount
  }
  for (const f of apFlows) {
    const idx = findBucket(f.dueDate)
    if (idx >= 0) buckets[idx].apOutflow += f.amount
  }
  for (const f of debtFlows) {
    const idx = findBucket(f.dueDate)
    if (idx >= 0) buckets[idx].debtOutflow += f.amount
  }
  for (const m of memoFlows) {
    const idx = findBucket(m.expectedDate)
    if (idx >= 0) {
      if (m.direction === 'inflow') buckets[idx].memoInflow += m.amount
      else buckets[idx].memoOutflow += m.amount
    }
  }

  let running = openingCash
  let totalInflow = 0, totalOutflow = 0, minCash = Infinity, alertWeeks = 0
  for (const b of buckets) {
    b.opening = running
    const inflows = b.arInflow + b.memoInflow
    const outflows = b.apOutflow + b.debtOutflow + b.memoOutflow
    b.netFlow = inflows - outflows
    b.ending = b.opening + b.netFlow
    b.belowBuffer = b.ending < minCashBuffer
    running = b.ending
    totalInflow += inflows
    totalOutflow += outflows
    if (b.ending < minCash) minCash = b.ending
    if (b.belowBuffer) alertWeeks += 1
  }
  return {
    rows: buckets,
    summary: {
      totalInflow,
      totalOutflow,
      endingCash: running,
      minCash: minCash === Infinity ? openingCash : minCash,
      alertWeeks
    }
  }
}

export function treasuryCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = v => Math.round(Number(v || 0) * 100)
  if (type === 'tr-transfer') {
    return {
      type: 'treasuryTransfer',
      transferNo: fields.get('transferNo') ?? '',
      fromBank: fields.get('fromBank'),
      toBank: fields.get('toBank'),
      amount: cents(fields.get('amount')),
      transferDate: fields.get('transferDate'),
      reference: fields.get('reference') ?? '',
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tr-debt') {
    return {
      type: 'debtCreate',
      facilityNo: fields.get('facilityNo') ?? '',
      lender: fields.get('lender'),
      facilityType: fields.get('facilityType'),
      bankAccount: fields.get('bankAccount'),
      principal: cents(fields.get('principal')),
      annualRateBps: Math.round(Number(fields.get('annualRatePct') || 0) * 100),
      termMonths: Number(fields.get('termMonths')),
      startDate: fields.get('startDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tr-pay') {
    return {
      type: 'debtPayment',
      facilityId: Number(fields.get('facilityId')),
      scheduleId: Number(fields.get('scheduleId')),
      bankAccount: fields.get('bankAccount'),
      principalPaid: cents(fields.get('principalPaid')),
      interestPaid: cents(fields.get('interestPaid')),
      postingDate: fields.get('postingDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tr-memo') {
    return {
      type: 'forecastItemSave',
      direction: fields.get('direction'),
      expectedDate: fields.get('expectedDate'),
      category: fields.get('category'),
      description: fields.get('description'),
      amount: cents(fields.get('amount')),
      certainty: fields.get('certainty')
    }
  }
  if (type === 'tr-memo-del') {
    return {
      type: 'forecastItemDelete',
      memoId: Number(fields.get('memoId'))
    }
  }
  throw new Error('Unsupported treasury form.')
}

export function treasuryDesk({
  data, entityId, company, accounts, events, bills, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, dollars, sum, match, saveCsv, enabled = true
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const day30 = addDays(today, 30)
  const bankAccts = accounts.filter(a => a.kind === 'bank')
  const transfers = (data.bankTransfers ?? []).filter(scoped).reverse()
  const facilities = (data.debtFacilities ?? []).filter(scoped).reverse()
  const schedulesAll = data.debtSchedules ?? []
  const memos = (data.cashForecastItems ?? []).filter(scoped).sort((a, b) => a.expectedDate.localeCompare(b.expectedDate))

  const eventIds = new Set(events.map(e => e.id))
  const bankBalances = bankAccts.map(b => {
    const bal = sum(data.lines, l => eventIds.has(l.eventId) && l.account === b.name ? l.debit - l.credit : 0)
    return { name: b.name, balance: bal }
  })
  const totalCash = sum(bankBalances, b => b.balance)

  const arFlows = (data.sales ?? [])
    .filter(s => s.entityId === entityId && s.type === 'invoice' && s.balance > 0)
    .map(s => ({ dueDate: s.due || today, amount: s.balance }))
  for (const r of [...(data.arInvoices ?? []),...(data.contractBills ?? [])]) {
    if (scoped(r) && r.status !== 'voided' && r.amount > r.paid)
      arFlows.push({dueDate:r.due || today,amount:r.amount-r.paid})
  }
  const apBillFlows = bills
    .filter(b => !b.voided && !b.paid && b.balance > 0)
    .map(b => ({ dueDate: b.due || today, amount: b.balance }))
  const apVoucherFlows = (data.apVouchers ?? [])
    .filter(v => scoped(v) && v.status === 'open' && v.amount > v.paid)
    .map(v => ({ dueDate: v.due || today, amount: v.amount - v.paid }))
  const openDebtScheds = schedulesAll.filter(s => s.status === 'scheduled' && facilities.some(f => f.id === s.facilityId))
  const debtFlows = openDebtScheds.map(s => ({ dueDate: s.dueDate, amount: s.totalPayment }))

  const fc = buildCashForecast({
    startDate: today,
    weeks: 13,
    openingCash: totalCash,
    minCashBuffer: 0,
    arFlows,
    apFlows: [...apBillFlows, ...apVoucherFlows],
    debtFlows,
    memoFlows: memos
  })

  const totalDebtPrincipal = sum(facilities.filter(f => f.status === 'active'), f => f.remainingPrincipal)
  const debtNext30d = sum(openDebtScheds.filter(s => s.dueDate <= day30), s => s.totalPayment)

  function transferRowsHtml() {
    const filtered = transfers.filter(t => match(t.transferNo, t.fromBank, t.toBank, t.reference, t.transferDate))
    const body = filtered.map(t => [
      esc(t.transferNo),
      t.transferDate,
      esc(t.fromBank),
      esc(t.toBank),
      money(t.amount),
      esc(t.reference || '—')
    ])
    document.querySelector('#tr-transfer-list').innerHTML = list('bank transfers',
      ['Transfer #', 'Date', 'From Account', 'To Account', '#Amount', 'Reference'], body,
      'No inter-bank transfers recorded yet.')
    saveCsv([
      ['Section', 'WeekOrRef', 'DetailOrFrom', 'ToOrCategory', 'AmountCents', 'EndingOrBalanceCents', 'Date'],
      ...fc.rows.map(r => ['Forecast', 'Wk ' + r.week, `${r.start}..${r.end}`, 'Net flow', r.netFlow, r.ending, r.start]),
      ...facilities.map(f => ['Facility', f.facilityNo, f.lender, f.facilityType, f.originalPrincipal, f.remainingPrincipal, f.startDate]),
      ...filtered.map(t => ['Transfer', t.transferNo, t.fromBank, t.toBank, t.amount, t.amount, t.transferDate])
    ])
  }

  function facilityRowsHtml() {
    const filtered = facilities.filter(f => match(f.facilityNo, f.lender, f.facilityType, f.status))
    const body = filtered.map(f => {
      const nextSched = schedulesAll.filter(s => s.facilityId === f.id && s.status === 'scheduled').sort((a, b) => a.installmentNo - b.installmentNo)[0]
      const [lbl, clr] = debtStatusBadges[f.status] ?? ['Active', 'blue']
      const actions = []
      if (enabled && f.status === 'active' && nextSched) actions.push(btn('tr-pay', 'Pay installment', f.id, '', f.facilityNo))
      actions.push(btn('tr-loan-paper', 'Amortization', f.id, '', f.facilityNo))
      return [
        btn('tr-loan-paper', f.facilityNo, f.id, 'link'),
        esc(f.lender),
        esc(`${f.facilityType} (${(f.annualRateBps / 100).toFixed(2)}% / ${f.termMonths}m)`),
        money(f.originalPrincipal),
        money(f.remainingPrincipal),
        nextSched ? `${nextSched.dueDate} (${money(nextSched.totalPayment)})` : 'Paid in full',
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#tr-debt-list').innerHTML = list('debt facilities',
      ['Facility #', 'Lender', 'Terms', '#Original', '#Remaining', 'Next Installment', 'Status', ''], body,
      'No debt facilities recorded yet.')
  }

  function memoRowsHtml() {
    const filtered = memos.filter(m => match(m.direction, m.category, m.description, m.expectedDate, m.certainty))
    const body = filtered.map(m => [
      m.expectedDate,
      badge(m.direction === 'inflow' ? 'Inflow' : 'Outflow', m.direction === 'inflow' ? 'green' : 'orange'),
      esc(m.category),
      esc(m.description),
      esc(m.certainty),
      money(m.amount),
      enabled ? btn('tr-memo-del', 'Remove', m.id, '', m.description) : ''
    ])
    document.querySelector('#tr-memo-list').innerHTML = list('forecast memos',
      ['Expected Date', 'Direction', 'Category', 'Description', 'Certainty', '#Amount', ''], body,
      'No manual cash forecast memos added yet.')
  }

  function render() {
    document.querySelector('#body').innerHTML =
      stats([
        ['Total cash position', money(totalCash)],
        ['13-week min cash', (fc.summary.alertWeeks ? '<i class="amber"></i>' : '') + money(fc.summary.minCash)],
        ['Total debt principal', money(totalDebtPrincipal)],
        ['Next 30d debt service', money(debtNext30d)]
      ]) +
      `<section>
        <div class="bar">
          <div>
            <h2>13-Week Direct Liquidity Forecast</h2>
            <p class="empty">${enabled ? 'Combines live bank balances, open AR/AP due dates, debt service schedules &amp; manual treasury memos' : 'Treasury writes disabled in Company setup'}</p>
          </div>
          <div class="actions">
            ${btn('tr-pack-paper', 'Liquidity pack')}
            ${enabled ? btn('tr-new-memo', 'Add forecast memo', '', 'primary') : ''}
          </div>
        </div>
        ${table(
          ['Week', 'Window', '#Opening Cash', '#AR + Memos In', '#AP + Memos Out', '#Debt Service', '#Net Flow', '#Ending Cash'],
          fc.rows.map(r => [
            'Wk ' + r.week,
            `${r.start} → ${r.end}`,
            money(r.opening),
            money(r.arInflow + r.memoInflow),
            money(r.apOutflow + r.memoOutflow),
            money(r.debtOutflow),
            (r.netFlow < 0 ? '-' : '') + money(Math.abs(r.netFlow)),
            money(r.ending)
          ])
        )}
      </section>
      <section>
        <div class="bar">
          <h2>Bank Accounts &amp; Inter-Bank Transfers</h2>
          <div class="actions">
            ${search('transfers, facilities or forecast memos')}
            ${enabled ? btn('tr-new-transfer', 'New bank transfer', '', 'primary') : ''}
          </div>
        </div>
        ${table(['Bank Account', '#Current Balance'], bankBalances.map(b => [esc(b.name), money(b.balance)]))}
        <div id="tr-transfer-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>Debt Facilities &amp; Amortization</h2>
          <div class="actions">${enabled ? btn('tr-new-debt', 'New loan / facility', '', 'primary') : ''}</div>
        </div>
        <div id="tr-debt-list"></div>
      </section>
      <section>
        <div class="bar"><h2>Treasury Cash Forecast Memos</h2></div>
        <div id="tr-memo-list"></div>
      </section>`
    rows()
  }

  function rows() {
    transferRowsHtml()
    facilityRowsHtml()
    memoRowsHtml()
  }

  function openPackPaper() {
    dialog('Treasury & 13-Week Liquidity Pack · ' + esc(company(entityId) ?? ''), `<div class="proc-paper">
      <h2>Treasury &amp; 13-Week Liquidity Pack</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')} · <b>As of:</b> ${today}<br>
      <b>Total Cash Position:</b> ${money(totalCash)} · <b>Total Debt Principal:</b> ${money(totalDebtPrincipal)} · <b>13-Week Ending Cash:</b> ${money(fc.summary.endingCash)}</p>
      <h3>Bank Balances</h3>
      ${table(['Account', '#Balance'], bankBalances.map(b => [esc(b.name), money(b.balance)]))}
      <h3>13-Week Liquidity Schedule</h3>
      ${table(['Week', 'Start', '#Opening', '#Inflows', '#Outflows', '#Debt Service', '#Ending Cash'], fc.rows.map(r => [
        'Wk ' + r.week, r.start, money(r.opening), money(r.arInflow + r.memoInflow), money(r.apOutflow + r.memoOutflow), money(r.debtOutflow), money(r.ending)
      ]))}
      <h3>Active Debt Facilities</h3>
      ${facilities.length ? table(['Facility #', 'Lender', '#Original', '#Remaining', 'Status'], facilities.map(f => [
        esc(f.facilityNo), esc(f.lender), money(f.originalPrincipal), money(f.remainingPrincipal), esc(f.status)
      ])) : '<p class="empty">No active debt facilities.</p>'}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function openLoanPaper(facilityId) {
    const f = facilities.find(x => x.id === facilityId)
    if (!f) return
    const sched = schedulesAll.filter(s => s.facilityId === f.id).sort((a, b) => a.installmentNo - b.installmentNo)
    dialog('Loan Amortization Schedule · ' + esc(f.facilityNo), `<div class="proc-paper">
      <h2>Loan Amortization Schedule · ${esc(f.facilityNo)}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')}<br>
      <b>Lender:</b> ${esc(f.lender)} · <b>Facility:</b> ${esc(f.facilityType)}<br>
      <b>Original Principal:</b> ${money(f.originalPrincipal)} · <b>Remaining Principal:</b> ${money(f.remainingPrincipal)} · <b>Rate:</b> ${(f.annualRateBps / 100).toFixed(2)}% APR · <b>Term:</b> ${f.termMonths} months</p>
      ${table(['#No', 'Due Date', '#Principal', '#Interest', '#Total Payment', '#Ending Balance', 'Status'], sched.map(s => [
        s.installmentNo, s.dueDate, money(s.principalDue), money(s.interestDue), money(s.totalPayment), money(s.endingBalance), esc(s.status)
      ]))}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function action(type, id) {
    if (!enabled && !['tr-pack-paper', 'tr-loan-paper'].includes(type)) {
      return dialog('Module disabled', '<p>Enable the Treasury & Cash Management module in Company setup first.</p>' + btn('close', 'Close'))
    }
    if (type === 'tr-pack-paper') return openPackPaper()
    if (type === 'tr-loan-paper') return openLoanPaper(id)

    if (type === 'tr-new-transfer') {
      if (bankBalances.length < 2) {
        return dialog('Add another bank account first', '<p>Open Statements → Add account and create a second Bank account before transferring funds between accounts.</p>' + btn('close', 'Close'))
      }
      dialog('Inter-Bank Transfer', `<form data-type="tr-transfer">
        <div class="fields">
          ${input('transferNo', 'Transfer # (optional auto)', '', false)}
          ${select('fromBank', 'Transfer from account', bankBalances.map((b, i) => option(b.name, `${b.name} (${money(b.balance)})`, i === 0)).join(''))}
          ${select('toBank', 'Transfer to account', bankBalances.map((b, i) => option(b.name, `${b.name} (${money(b.balance)})`, i === 1)).join(''))}
          ${dollars('amount', 'Transfer amount ($)')}
          <label>Transfer date<input type="date" required name="transferDate" value="${today}" max="${today}"></label>
          ${input('reference', 'Wire / ACH ref (optional)', '', false)}
          ${input('notes', 'Memo (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Post transfer</button></div>
      </form>`)
      document.querySelector('dialog form [name=amount]').focus()
      return
    }

    if (type === 'tr-new-debt') {
      dialog('New Debt Facility & Drawdown', `<form data-type="tr-debt">
        <div class="fields">
          ${input('facilityNo', 'Facility # (optional auto)', '', false)}
          ${input('lender', 'Lender / bank name')}
          ${select('facilityType', 'Facility type', facilityTypes.map(([v, l]) => option(v, l)).join(''))}
          ${select('bankAccount', 'Deposit proceeds to bank', bankBalances.map(b => option(b.name, b.name, b.name === 'Cash')).join(''))}
          ${dollars('principal', 'Principal amount ($)')}
          ${number('annualRatePct', 'Annual interest rate (% · 0 allowed)', 6, 0, 0.01)}
          ${number('termMonths', 'Term (months)', 12, 1, 1)}
          <label>Origination / draw date<input type="date" required name="startDate" value="${today}" max="${today}"></label>
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Draw loan &amp; build schedule</button></div>
      </form>`)
      document.querySelector('dialog form [name=lender]').focus()
      return
    }

    if (type === 'tr-pay') {
      const f = facilities.find(x => x.id === id)
      const next = schedulesAll.filter(s => s.facilityId === f.id && s.status === 'scheduled').sort((a, b) => a.installmentNo - b.installmentNo)[0]
      dialog('Record Debt Service Payment · ' + esc(f.facilityNo), `<form data-type="tr-pay">
        <input type="hidden" name="facilityId" value="${f.id}">
        <input type="hidden" name="scheduleId" value="${next.id}">
        <p><b>${esc(f.lender)}</b> · Installment #${next.installmentNo} (Due ${next.dueDate})</p>
        <div class="fields">
          ${select('bankAccount', 'Pay from account', bankBalances.map(b => option(b.name, b.name, b.name === 'Cash')).join(''))}
          ${dollars('principalPaid', 'Principal portion ($)', (next.principalDue / 100).toFixed(2))}
          ${number('interestPaid', 'Interest portion ($)', (next.interestDue / 100).toFixed(2), 0, 0.01)}
          <label>Payment date<input type="date" required name="postingDate" value="${today}" min="${f.startDate}" max="${today}"></label>
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Post loan payment</button></div>
      </form>`)
      return
    }

    if (type === 'tr-new-memo') {
      dialog('Add Cash Forecast Memo', `<form data-type="tr-memo">
        <div class="fields">
          ${select('direction', 'Direction', option('outflow', 'Cash outflow (-)') + option('inflow', 'Cash inflow (+)'))}
          <label>Expected date<input type="date" required name="expectedDate" value="${addDays(today, 5)}"></label>
          ${input('category', 'Category (e.g. Payroll, Capex, Draw)')}
          ${input('description', 'Description')}
          ${dollars('amount', 'Amount ($)')}
          ${select('certainty', 'Certainty', certainties.map(([v, l]) => option(v, l)).join(''))}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save forecast memo</button></div>
      </form>`)
      document.querySelector('dialog form [name=category]').focus()
      return
    }

    if (type === 'tr-memo-del') {
      const m = memos.find(x => x.id === id)
      dialog('Remove Cash Forecast Memo', `<form data-type="tr-memo-del">
        <input type="hidden" name="memoId" value="${m.id}">
        <p>Remove <b>${esc(m.category)} · ${esc(m.description)}</b> (${money(m.amount)}) from the 13-week forecast?</p>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Remove memo</button></div>
      </form>`)
    }
  }

  return { render, rows, action }
}
