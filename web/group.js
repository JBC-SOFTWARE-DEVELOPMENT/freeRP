import { statements, periodDates } from './statements.js'

export const groupLabels = {
  entityCurrency: 'Company currency',
  fxRate: 'Exchange rate',
  consolGroup: 'Consolidation group',
  consolMap: 'Account mapping',
  icElimination: 'Intercompany elimination',
  icEliminationVoid: 'Elimination void'
}

export function formatRate(microInt) {
  if (microInt == null || !Number.isFinite(microInt)) return '—'
  const sign = microInt < 0 ? '-' : ''
  const abs = Math.abs(Math.round(microInt))
  const whole = Math.floor(abs / 1000000)
  const frac = String(abs % 1000000).padStart(6, '0').replace(/0+$/, '').padEnd(4, '0')
  return sign + whole + '.' + frac
}

export function translateCents(cents, rateMicro, weightPct = 100) {
  if (!cents) return 0
  const scaled = BigInt(Math.round(cents)) * BigInt(rateMicro) * BigInt(weightPct)
  const denom = 100000000n
  return scaled >= 0n
    ? Number((scaled + denom / 2n) / denom)
    : -Number(((-scaled) + denom / 2n) / denom)
}

export function consolidateGroup(data, groupId, period) {
  const grp = (data.consolGroups ?? []).find(g => g.id === groupId)
  if (!grp) return null
  const { through } = periodDates(period)
  const members = (data.consolMembers ?? []).filter(m => m.groupId === grp.id)
  const ccyMap = new Map((data.entityCurrencies ?? []).map(c => [c.entityId, c.currency]))
  const companyName = id => (data.entities ?? []).find(e => e.id === id)?.name ?? ('Company #' + id)
  const rateRows = (data.fxRates ?? [])
    .filter(r => r.entityId === grp.entityId && r.toCurrency === grp.reportingCurrency && r.effectiveDate <= through)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.id - a.id)
  const maps = new Map(
    (data.consolMaps ?? []).filter(m => m.groupId === grp.id).map(m => [`${m.memberEntityId}/${m.sourceAccount.toLowerCase()}`, m.groupAccount])
  )

  const missingRates = []
  const accountMap = new Map()
  const ensureAcct = (name, kind) => {
    const k = `${kind}/${name.toLowerCase()}`
    if (!accountMap.has(k)) {
      accountMap.set(k, { account: name, kind, byMember: new Map(), elimination: 0, consolidated: 0, periodNet: 0 })
    }
    return accountMap.get(k)
  }

  const memberSummaries = []
  for (const m of members) {
    const localCcy = ccyMap.get(m.memberEntityId) ?? 'USD'
    let rate = { closingRate: 1000000, averageRate: 1000000, historicalRate: 1000000 }
    if (localCcy !== grp.reportingCurrency) {
      const found = rateRows.find(r => r.fromCurrency === localCcy)
      if (found) rate = found
      else missingRates.push({ memberEntityId: m.memberEntityId, company: companyName(m.memberEntityId), fromCurrency: localCcy, toCurrency: grp.reportingCurrency })
    }
    const weight = m.method === 'proportional' ? m.ownershipPct : 100
    const stmt = statements(data, m.memberEntityId, period)
    let cumSum = 0, translatedRevenue = 0, translatedExpense = 0, translatedEquity = 0, translatedAssets = 0, translatedLiab = 0

    for (const a of stmt.trial) {
      const mappedName = maps.get(`${m.memberEntityId}/${a.name.toLowerCase()}`) ?? a.name
      const fx = a.kind === 'equity' ? rate.historicalRate : ['income', 'expense'].includes(a.kind) ? rate.averageRate : rate.closingRate
      const bal = translateCents(a.balance, fx, weight)
      const net = ['income', 'expense'].includes(a.kind) ? translateCents(a.net, rate.averageRate, weight) : 0
      cumSum += bal
      const row = ensureAcct(mappedName, a.kind)
      row.byMember.set(m.memberEntityId, (row.byMember.get(m.memberEntityId) ?? 0) + bal)
      row.consolidated += bal
      row.periodNet += net
      if (a.kind === 'income') translatedRevenue += -net
      else if (a.kind === 'expense') translatedExpense += net
      else if (a.kind === 'equity') translatedEquity += -bal
      else if (a.kind === 'liability') translatedLiab += -bal
      else translatedAssets += bal
    }

    const cta = -cumSum
    if (cta !== 0) {
      const ctaRow = ensureAcct('Cumulative translation adjustment (CTA)', 'equity')
      ctaRow.byMember.set(m.memberEntityId, (ctaRow.byMember.get(m.memberEntityId) ?? 0) + cta)
      ctaRow.consolidated += cta
      translatedEquity += -cta
    }

    const netProfit = translatedRevenue - translatedExpense
    const cumProfit = translatedAssets - translatedLiab - translatedEquity
    const nciPct = m.method === 'full' ? (100 - m.ownershipPct) : 0
    const nciEquity = nciPct ? Math.round((translatedEquity + cumProfit) * nciPct / 100) : 0
    const nciProfit = nciPct ? Math.round(netProfit * nciPct / 100) : 0
    memberSummaries.push({
      memberEntityId: m.memberEntityId,
      company: companyName(m.memberEntityId),
      localCurrency: localCcy,
      ownershipPct: m.ownershipPct,
      method: m.method,
      rate,
      assets: translatedAssets,
      liabilities: translatedLiab,
      equity: translatedEquity,
      revenue: translatedRevenue,
      expenses: translatedExpense,
      netProfit,
      cta,
      nciEquity,
      nciProfit
    })
  }

  const postedElims = (data.icEliminations ?? []).filter(e => e.groupId === grp.id && e.status === 'posted' && e.period === period)
  const elimLines = data.icEliminationLines ?? []
  let elimTotal = 0
  for (const e of postedElims) {
    for (const l of elimLines) {
      if (l.eliminationId !== e.id) continue
      const delta = l.debit - l.credit
      elimTotal += l.debit
      const row = ensureAcct(l.account, l.kind)
      row.elimination += delta
      row.consolidated += delta
      if (['income', 'expense'].includes(l.kind)) row.periodNet += delta
    }
  }

  const accounts = [...accountMap.values()].filter(a => a.consolidated !== 0 || a.periodNet !== 0 || a.elimination !== 0 || [...a.byMember.values()].some(Boolean))
  const sumKind = (kind, fn) => accounts.filter(a => a.kind === kind).reduce((s, a) => s + fn(a), 0)
  const assets = sumKind('bank', a => a.consolidated) + sumKind('asset', a => a.consolidated)
  const liabilities = -sumKind('liability', a => a.consolidated) || 0
  const equity = -sumKind('equity', a => a.consolidated) || 0
  const retainedAndProfit = (-sumKind('income', a => a.consolidated) - sumKind('expense', a => a.consolidated)) || 0
  const revenue = -sumKind('income', a => a.periodNet) || 0
  const expenses = sumKind('expense', a => a.periodNet)
  const profit = revenue - expenses
  const ctaTotal = memberSummaries.reduce((s, m) => s + m.cta, 0)
  const nciEquity = memberSummaries.reduce((s, m) => s + m.nciEquity, 0)
  const nciProfit = memberSummaries.reduce((s, m) => s + m.nciProfit, 0)
  const balanceCheck = assets - (liabilities + equity + retainedAndProfit)

  return {
    group: grp, period, through, members: memberSummaries, accounts, eliminations: postedElims, missingRates,
    totals: { assets, liabilities, equity, retainedAndProfit, totalEquityAndProfit: equity + retainedAndProfit, revenue, expenses, profit, cta: ctaTotal, elimTotal, nciEquity, nciProfit, balanceCheck }
  }
}

export function groupCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const micro = val => {
    const n = Number(val)
    if (!Number.isFinite(n) || n <= 0) throw new Error('Enter positive exchange rates.')
    return Math.round(n * 1000000)
  }
  const cents = val => Math.round(Number(val || 0) * 100)

  if (type === 'gc-currency') {
    return {
      type: 'entityCurrency',
      targetEntityId: Number(fields.get('targetEntityId')),
      currency: fields.get('currency')
    }
  }
  if (type === 'gc-fx') {
    return {
      type: 'fxRate',
      fromCurrency: fields.get('fromCurrency'),
      toCurrency: fields.get('toCurrency'),
      effectiveDate: fields.get('effectiveDate'),
      closingRate: micro(fields.get('closingRate')),
      averageRate: micro(fields.get('averageRate')),
      historicalRate: micro(fields.get('historicalRate')),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'gc-group') {
    const members = form.groupMembers()
    if (!members.length) throw new Error('Add at least one member company.')
    const cmd = {
      type: 'consolGroup',
      name: fields.get('name'),
      reportingCurrency: fields.get('reportingCurrency'),
      active: fields.has('active'),
      notes: fields.get('notes') ?? '',
      members
    }
    if (fields.get('groupId')) cmd.groupId = Number(fields.get('groupId'))
    else cmd.code = fields.get('code') ?? ''
    return cmd
  }
  if (type === 'gc-map') {
    return {
      type: 'consolMap',
      groupId: Number(fields.get('groupId')),
      memberEntityId: Number(fields.get('memberEntityId')),
      sourceAccount: fields.get('sourceAccount'),
      groupAccount: fields.get('groupAccount')
    }
  }
  if (type === 'gc-map-del') {
    return { type: 'consolMap', delete: true, id: Number(fields.get('id')) }
  }
  if (type === 'gc-elim') {
    const lines = form.elimLines()
    if (lines.length < 2) throw new Error('Add at least two balanced elimination lines.')
    return {
      type: 'icElimination',
      groupId: Number(fields.get('groupId')),
      elimCode: fields.get('elimCode') ?? '',
      period: fields.get('period'),
      category: fields.get('category'),
      description: fields.get('description'),
      lines: lines.map(l => ({ ...l, debit: cents(l.debit), credit: cents(l.credit) }))
    }
  }
  if (type === 'gc-elim-void') {
    return {
      type: 'icEliminationVoid',
      eliminationId: Number(fields.get('eliminationId')),
      reason: fields.get('reason')
    }
  }
  throw new Error('Unsupported consolidation form.')
}

const catLabels = { ic_ar_ap: 'IC Receivables / Payables', ic_sales_cogs: 'IC Sales / COGS', ic_equity: 'IC Equity & Investment', ic_profit: 'Unrealized Inventory Profit', other: 'Other Elimination' }
const kindLabels = { bank: 'Cash & bank', asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses' }

export function groupDesk({
  data, entityId, company, enabled, btn, badge, stats, table, list, esc, option, dialog, number, input, select, money, sum, sub, saveCsv
}) {
  const scoped = r => r.entityId === entityId
  const entities = data.entities ?? []
  const ccyMap = new Map((data.entityCurrencies ?? []).map(c => [c.entityId, c.currency]))
  const companyCcy = id => ccyMap.get(id) ?? 'USD'
  const groups = (data.consolGroups ?? []).filter(scoped)
  const rates = (data.fxRates ?? []).filter(scoped)
  const maps = data.consolMaps ?? []
  const elims = (data.icEliminations ?? []).filter(scoped).reverse()
  const elimLinesAll = data.icEliminationLines ?? []

  let selectedGroupId = groups.find(g => g.active)?.id ?? groups[0]?.id ?? null
  let selectedPeriod = new Date().toISOString().slice(0, 7)

  function render() {
    const view = selectedGroupId ? consolidateGroup(data, selectedGroupId, selectedPeriod) : null
    const t = view?.totals
    if (view) {
      saveCsv?.([
        ['Kind', 'Account', ...view.members.map(m => `${m.company} (${m.method} ${m.ownershipPct}%)`), 'Eliminations', `Consolidated (${view.group.reportingCurrency})`],
        ...view.accounts.map(a => [
          kindLabels[a.kind] ?? a.kind, a.account,
          ...view.members.map(m => ((a.byMember.get(m.memberEntityId) ?? 0) / 100).toFixed(2)),
          (a.elimination / 100).toFixed(2), (a.consolidated / 100).toFixed(2)
        ])
      ])
    }

    const kpis = t ? stats([
      ['Consolidated assets', `${money(t.assets)}<small>${view.group.reportingCurrency}</small>`],
      ['Consolidated revenue', `${money(t.revenue)}<small>Expenses ${money(t.expenses)}</small>`],
      ['Net profit', `${money(t.profit)}${t.nciProfit ? `<small>NCI share ${money(t.nciProfit)}</small>` : ''}`],
      ['CTA & eliminations', `${money(t.cta)}<small>Elims ${money(t.elimTotal)} · Diff ${money(t.balanceCheck)}</small>`]
    ]) : stats([
      ['Reporting currency', companyCcy(entityId)],
      ['Exchange rates', rates.length],
      ['Consolidation groups', groups.length],
      ['Eliminations', elims.filter(e => e.status === 'posted').length]
    ])

    const selectorBar = `<section><div class="bar"><h2>Consolidated statements (${esc(company(entityId))})</h2>
      <div class="actions">
        ${groups.length ? `<label>Group <select id="gc-group-pick">${groups.map(g => option(g.id, `${g.code} · ${g.name} (${g.reportingCurrency})`, g.id === selectedGroupId)).join('')}</select></label>` : ''}
        <label>Period <input id="gc-period-pick" value="${esc(selectedPeriod)}" placeholder="YYYY-MM" maxlength="7"></label>
        ${view ? btn('gc-pack', 'Print Consolidated Pack', view.group.id) : ''}
        ${enabled && view ? btn('gc-elim', 'Post elimination', view.group.id, 'primary') : ''}
      </div></div>
      ${view?.missingRates.length ? `<p role="status">Missing FX rates through ${view.through} for: ${esc(view.missingRates.map(r => `${r.company} (${r.fromCurrency}→${r.toCurrency})`).join(', '))}. Using 1.0000 fallback until a rate is added.</p>` : ''}
      ${view ? `<p>Through <b>${view.through}</b> · Reporting in <b>${view.group.reportingCurrency}</b>${t.nciEquity ? ` · Non-controlling interest in Equity: <b>${money(t.nciEquity)}</b>` : ''} · Trial check <b>${money(t.balanceCheck)}</b></p>
        ${table(['Type', 'Account', ...view.members.map(m => `#${esc(m.company)} (${m.localCurrency})`), '#Eliminations', `#Consolidated (${view.group.reportingCurrency})`],
          view.accounts.map(a => [
            kindLabels[a.kind] ?? a.kind,
            esc(a.account),
            ...view.members.map(m => money(a.byMember.get(m.memberEntityId) ?? 0)),
            a.elimination ? money(a.elimination) : '—',
            `<b>${money(a.consolidated)}</b>`
          ]), 'No posted transactions in this period for the selected members.')}`
      : '<p>Create a consolidation group with one or more member companies to translate currencies and generate consolidated statements.</p>'}</section>`

    const groupRows = groups.map(g => {
      const mems = (data.consolMembers ?? []).filter(m => m.groupId === g.id)
      const act = [
        ...(enabled ? [btn('gc-group', 'Edit', g.id, '', g.code), btn('gc-map', 'Map accounts', g.id, '', g.code), btn('gc-elim', 'Eliminate', g.id, '', g.code)] : []),
        btn('gc-pack', 'Pack', g.id, '', g.code)
      ]
      return [
        sub(g.code, g.name),
        esc(g.reportingCurrency),
        esc(mems.map(m => `${company(m.memberEntityId)} (${m.ownershipPct}% ${m.method})`).join(', ')),
        badge(g.active ? 'Active' : 'Inactive', g.active ? 'green' : 'blue'),
        act.join('')
      ]
    })

    const mapRows = view ? maps.filter(m => m.groupId === view.group.id) : []

    document.querySelector('#body').innerHTML = (!enabled
      ? '<section class="notice"><p>Multi-currency &amp; group consolidation is turned off. Turn it on in Company setup to edit FX rates, groups, mappings or eliminations.</p></section>'
      : '') + kpis + selectorBar +
      `<section><div class="bar"><h2>Consolidation groups &amp; company currencies</h2>
        <div class="actions">${enabled ? btn('gc-currency', 'Set company currency') + btn('gc-group', 'New group', '', 'primary') : ''}</div></div>
        ${table(['Company', 'Functional currency', ''], entities.map(e => [
          esc(e.name), badge(companyCcy(e.id), 'blue'),
          enabled ? btn('gc-currency', 'Change currency', e.id, '', e.name) : ''
        ]))}
        ${list('consolidation groups', ['Group', 'Currency', 'Members', 'Status', ''], groupRows, 'No consolidation groups yet.')}
        ${mapRows.length ? `<details><summary>Account mappings for ${esc(view.group.code)} (${mapRows.length})</summary>
          ${table(['Subsidiary', 'Local account', 'Group account', ''], mapRows.map(m => [
            esc(company(m.memberEntityId)), esc(m.sourceAccount), esc(m.groupAccount),
            enabled ? btn('gc-map-del', 'Remove', m.id, '', m.sourceAccount) : ''
          ]))}</details>` : ''}</section>
      <section><div class="bar"><h2>Exchange rates (FX)</h2>${enabled ? btn('gc-fx', 'Add FX rate') : ''}</div>
        ${list('exchange rates', ['Pair', 'Effective date', '#Closing (BS)', '#Average (P&L)', '#Historical (EQ)', 'Notes'], rates.map(r => [
          esc(`${r.fromCurrency} → ${r.toCurrency}`), r.effectiveDate, formatRate(r.closingRate), formatRate(r.averageRate), formatRate(r.historicalRate), esc(r.notes || '—')
        ]), 'No exchange rates recorded yet.')}</section>
      <section><div class="bar"><h2>Intercompany eliminations</h2>${enabled && groups.length ? btn('gc-elim', 'New elimination', selectedGroupId ?? '') : ''}</div>
        ${list('eliminations', ['Code', 'Period', 'Category', 'Description', '#Amount', 'Status', ''], elims.map(e => {
          const ls = elimLinesAll.filter(l => l.eliminationId === e.id)
          const amt = sum(ls, l => l.debit)
          return [
            esc(e.elimCode), esc(e.period), esc(catLabels[e.category] ?? e.category), esc(e.description),
            money(amt), badge(e.status === 'posted' ? 'Posted' : 'Voided', e.status === 'posted' ? 'green' : 'orange'),
            enabled && e.status === 'posted' ? btn('gc-elim-void', 'Void', e.id, '', e.elimCode) : ''
          ]
        }), 'No intercompany eliminations posted yet.')}</section>`

    document.querySelector('#gc-group-pick')?.addEventListener('change', e => { selectedGroupId = Number(e.target.value); render() })
    document.querySelector('#gc-period-pick')?.addEventListener('change', e => {
      if (/^\d{4}(-\d{2})?$/.test(e.target.value.trim())) { selectedPeriod = e.target.value.trim(); render() }
    })
  }

  function action(act, id) {
    if (act === 'gc-currency') {
      const targetId = id || entityId
      dialog('Set company functional currency', `<form data-type="gc-currency">
        <div class="fields">
          ${select('targetEntityId', 'Company', entities.map(e => option(e.id, e.name, e.id === targetId)).join(''))}
          ${input('currency', 'ISO currency code (e.g. USD, EUR, GBP)', companyCcy(targetId))}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save currency</button></div>
      </form>`)
      return
    }
    if (act === 'gc-fx') {
      const today = new Date().toISOString().slice(0, 10)
      dialog('Add exchange rate', `<form data-type="gc-fx">
        <div class="fields">
          ${input('fromCurrency', 'From currency (e.g. EUR)', 'EUR')}
          ${input('toCurrency', 'To currency (e.g. USD)', companyCcy(entityId))}
          <label>Effective date<input type="date" required name="effectiveDate" value="${today}"></label>
          <label>Closing rate (BS)<input type="number" required min="0.000001" step="0.000001" name="closingRate" value="1.10"></label>
          <label>Average rate (P&amp;L)<input type="number" required min="0.000001" step="0.000001" name="averageRate" value="1.08"></label>
          <label>Historical rate (Equity)<input type="number" required min="0.000001" step="0.000001" name="historicalRate" value="1.05"></label>
        </div>
        <div class="stack">${input('notes', 'Notes', '', false)}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save FX rate</button></div>
      </form>`)
      return
    }
    if (act === 'gc-group') {
      const g = id ? groups.find(x => x.id === id) : null
      const mems = g ? (data.consolMembers ?? []).filter(m => m.groupId === g.id) : [{ memberEntityId: entityId, ownershipPct: 100, method: 'full' }]
      dialog(g ? `Edit ${g.code}` : 'New consolidation group', `<form data-type="gc-group">
        ${g ? `<input type="hidden" name="groupId" value="${g.id}">` : ''}
        <div class="fields">
          ${g ? `<label>Code<input readonly value="${esc(g.code)}"></label>` : input('code', 'Group code (optional)', '', false)}
          ${input('name', 'Group name', g?.name ?? '')}
          ${input('reportingCurrency', 'Reporting currency (ISO)', g?.reportingCurrency ?? companyCcy(entityId))}
          <label><input type="checkbox" name="active" ${!g || g.active ? 'checked' : ''}> Active group</label>
        </div>
        <div class="stack">${input('notes', 'Notes', g?.notes ?? '', false)}</div>
        <h3>Member companies</h3>
        <div id="gc-members"></div>
        <p><button type="button" id="add-gc-mem">+ Add member company</button></p>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save group</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), box = form.querySelector('#gc-members')
      function addRow(m = { memberEntityId: entities[0]?.id, ownershipPct: 100, method: 'full' }) {
        const row = document.createElement('div')
        row.className = 'fields proc-line'
        row.innerHTML = `<label>Company<select data-col="memberEntityId">${entities.map(e => option(e.id, `${e.name} (${companyCcy(e.id)})`, e.id === m.memberEntityId)).join('')}</select></label>
          <label>Ownership (%)<input type="number" min="1" max="100" required data-col="ownershipPct" value="${m.ownershipPct}"></label>
          <label>Method<select data-col="method">${option('full', 'Full (100% + NCI)', m.method === 'full')}${option('proportional', 'Proportional (%)', m.method === 'proportional')}</select></label>
          ${box.children.length ? '<button type="button">Remove</button>' : '<span></span>'}`
        box.append(row)
        row.querySelector('button')?.addEventListener('click', () => row.remove())
      }
      for (const m of mems) addRow(m)
      form.querySelector('#add-gc-mem').onclick = () => addRow()
      form.groupMembers = () => [...box.children].map(r => ({
        memberEntityId: Number(r.querySelector('[data-col=memberEntityId]').value),
        ownershipPct: Number(r.querySelector('[data-col=ownershipPct]').value),
        method: r.querySelector('[data-col=method]').value
      }))
      return
    }
    if (act === 'gc-map') {
      const grp = groups.find(g => g.id === id)
      const mems = (data.consolMembers ?? []).filter(m => m.groupId === grp.id)
      dialog(`Map subsidiary accounts · ${grp.code}`, `<form data-type="gc-map">
        <input type="hidden" name="groupId" value="${grp.id}">
        <div class="fields">
          ${select('memberEntityId', 'Subsidiary', mems.map(m => option(m.memberEntityId, company(m.memberEntityId))).join(''))}
          ${input('sourceAccount', 'Subsidiary account name')}
          ${input('groupAccount', 'Consolidated group account name')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save mapping</button></div>
      </form>`)
      return
    }
    if (act === 'gc-map-del') {
      const m = maps.find(x => x.id === id)
      dialog('Remove account mapping', `<form data-type="gc-map-del">
        <input type="hidden" name="id" value="${m.id}">
        <p>Remove mapping from <b>${esc(m.sourceAccount)}</b> to <b>${esc(m.groupAccount)}</b>?</p>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Remove mapping</button></div>
      </form>`)
      return
    }
    if (act === 'gc-elim') {
      const gId = id || selectedGroupId || groups[0]?.id
      dialog('Post intercompany elimination', `<form data-type="gc-elim">
        <div class="fields">
          ${select('groupId', 'Group', groups.map(g => option(g.id, `${g.code} · ${g.name}`, g.id === gId)).join(''))}
          ${input('elimCode', 'Elimination code (optional)', '', false)}
          ${input('period', 'Period (YYYY-MM or YYYY)', selectedPeriod)}
          ${select('category', 'Category', Object.entries(catLabels).map(([k, v]) => option(k, v)).join(''))}
        </div>
        <div class="stack">${input('description', 'Description')}</div>
        <div id="gc-elim-lines"></div>
        <button type="button" id="add-gc-elim">+ Add line</button>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post elimination</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), box = form.querySelector('#gc-elim-lines')
      function addLine(def = { account: 'Sales', kind: 'income', debit: '', credit: '' }) {
        const row = document.createElement('div')
        row.className = 'fields proc-line'
        row.innerHTML = `<label>Account<input data-col="account" maxlength="120" required value="${esc(def.account)}"></label>
          <label>Type<select data-col="kind">${Object.entries(kindLabels).map(([k, v]) => option(k, v, k === def.kind)).join('')}</select></label>
          <label>Debit ($)<input type="number" step="0.01" min="0" data-col="debit" value="${def.debit}"></label>
          <label>Credit ($)<input type="number" step="0.01" min="0" data-col="credit" value="${def.credit}"></label>
          ${box.children.length >= 2 ? '<button type="button">Remove</button>' : '<span></span>'}`
        box.append(row)
        row.querySelector('button')?.addEventListener('click', () => { row.remove(); preview() })
      }
      function preview() {
        const ls = form.elimLines()
        const dr = sum(ls, l => Math.round(l.debit * 100)), cr = sum(ls, l => Math.round(l.credit * 100))
        document.querySelector('#preview').textContent = `Debits ${money(dr)} · Credits ${money(cr)}${dr !== cr ? ` · Out of balance by ${money(Math.abs(dr - cr))}` : dr > 0 ? ' · Balanced' : ''}`
      }
      addLine({ account: 'Sales', kind: 'income', debit: '', credit: '' })
      addLine({ account: 'Cost of goods sold', kind: 'expense', debit: '', credit: '' })
      form.querySelector('#add-gc-elim').onclick = () => addLine({ account: '', kind: 'asset', debit: '', credit: '' })
      form.elimLines = () => [...box.children].map(r => ({
        account: r.querySelector('[data-col=account]').value.trim(),
        kind: r.querySelector('[data-col=kind]').value,
        debit: Number(r.querySelector('[data-col=debit]').value || 0),
        credit: Number(r.querySelector('[data-col=credit]').value || 0),
        memo: ''
      })).filter(l => l.debit > 0 || l.credit > 0)
      box.oninput = preview
      preview()
      return
    }
    if (act === 'gc-elim-void') {
      const e = elims.find(x => x.id === id)
      dialog(`Void ${e.elimCode}`, `<form data-type="gc-elim-void">
        <input type="hidden" name="eliminationId" value="${e.id}">
        <p>${esc(e.description)} (${esc(e.period)})</p>
        <div class="fields">${input('reason', 'Void reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm void</button></div>
      </form>`)
      return
    }
    if (act === 'gc-pack') {
      const v = consolidateGroup(data, id || selectedGroupId, selectedPeriod)
      if (!v) return
      const vt = v.totals
      dialog(`Consolidated Pack · ${v.group.code}`, `<article class="proc-paper">
        <h2>${esc(v.group.name)} (${esc(v.group.reportingCurrency)})</h2>
        <h3>Consolidated Financial Statements · ${esc(v.period)} (through ${v.through})</h3>
        <p><b>Members:</b> ${esc(v.members.map(m => `${m.company} [${m.localCurrency}, ${m.ownershipPct}% ${m.method}]`).join('; '))}</p>
        <p><b>Consolidated Assets:</b> ${money(vt.assets)} · <b>Liabilities:</b> ${money(vt.liabilities)} · <b>Equity &amp; Profit:</b> ${money(vt.totalEquityAndProfit)}${vt.nciEquity ? ` · <b>NCI:</b> ${money(vt.nciEquity)}` : ''}</p>
        ${table(['Type', 'Account', ...v.members.map(m => '#' + esc(m.company)), '#Eliminations', `#Consolidated (${v.group.reportingCurrency})`],
          v.accounts.map(a => [
            kindLabels[a.kind] ?? a.kind, esc(a.account),
            ...v.members.map(m => money(a.byMember.get(m.memberEntityId) ?? 0)),
            a.elimination ? money(a.elimination) : '—', money(a.consolidated)
          ]))}
        <p><b>Consolidated Revenue:</b> ${money(vt.revenue)} · <b>Expenses:</b> ${money(vt.expenses)} · <b>Net Profit:</b> ${money(vt.profit)} · <b>Balance Check:</b> ${money(vt.balanceCheck)}</p>
      </article>
      <div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
    }
  }

  return { render, action }
}
