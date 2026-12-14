export const contractLabels = {
  installedUnit: 'Installed base unit',
  serviceContract: 'Service contract',
  contractBill: 'Contract invoice',
  contractCollect: 'Contract collection',
  contractRecognize: 'Deferred revenue recognition',
  contractStatus: 'Contract status update',
  warrantyClaim: 'Warranty claim',
  warrantyClaimUpdate: 'Warranty claim resolution'
}

export function checkEntitlement(unit, contracts = [], contractUnits = [], onDate = new Date().toISOString().slice(0, 10)) {
  if (!unit) return { entitlement: 'out_of_warranty', contract: null, label: 'Out of warranty' }
  if (unit.warrantyEnd && onDate <= unit.warrantyEnd) {
    return { entitlement: 'base_warranty', contract: null, label: `Base manufacturer warranty (through ${unit.warrantyEnd})` }
  }
  const linkedIds = new Set(contractUnits.filter(cu => cu.unitId === unit.id).map(cu => cu.contractId))
  const match = contracts
    .filter(c => linkedIds.has(c.id) && c.status === 'active' && c.startDate <= onDate && c.endDate >= onDate)
    .sort((a, b) => b.id - a.id)[0]
  if (match) {
    return { entitlement: 'service_contract', contract: match, label: `Covered by Service Contract ${match.contractCode}` }
  }
  return { entitlement: 'out_of_warranty', contract: null, label: 'Out of warranty' }
}

export function contractMetrics(contracts = [], bills = [], units = [], claims = [], today = new Date().toISOString().slice(0, 10)) {
  const activeContracts = contracts.filter(c => c.status === 'active' && c.endDate >= today)
  const mrr = activeContracts.reduce((s, c) => {
    const div = c.frequency === 'yearly' ? 12 : c.frequency === 'quarterly' ? 3 : 1
    return s + Math.round(c.periodAmount / div)
  }, 0)
  const openReceivables = bills.reduce((s, b) => s + (b.amount - b.paid), 0)
  const deferredRevenue = bills.reduce((s, b) => s + (b.deferred - b.recognized), 0)
  const activeUnits = units.filter(u => u.status === 'active').length
  const openClaims = claims.filter(w => w.status === 'open' || w.status === 'approved').length
  return { activeCount: activeContracts.length, mrr, openReceivables, deferredRevenue, activeUnits, openClaims }
}

export function contractsCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = val => Math.round(Number(val || 0) * 100)

  if (type === 'sc-unit') {
    const cmd = {
      type: 'installedUnit',
      customer: fields.get('customer'),
      model: fields.get('model'),
      serial: fields.get('serial') ?? '',
      itemId: fields.get('itemId') ? Number(fields.get('itemId')) : null,
      siteLocation: fields.get('siteLocation') ?? '',
      installDate: fields.get('installDate'),
      warrantyEnd: fields.get('warrantyEnd') ?? '',
      meterName: fields.get('meterName') ?? '',
      meterReading: Number(fields.get('meterReading') || 0),
      status: fields.get('status') ?? 'active',
      notes: fields.get('notes') ?? ''
    }
    if (fields.get('unitId')) cmd.unitId = Number(fields.get('unitId'))
    else cmd.unitCode = fields.get('unitCode') ?? ''
    return cmd
  }
  if (type === 'sc-contract') {
    const cmd = {
      type: 'serviceContract',
      customer: fields.get('customer'),
      title: fields.get('title'),
      kind: fields.get('kind'),
      startDate: fields.get('startDate'),
      endDate: fields.get('endDate'),
      frequency: fields.get('frequency'),
      periodAmount: cents(fields.get('periodAmount')),
      terms: Number(fields.get('terms') || 0),
      deferRevenue: fields.has('deferRevenue'),
      slaResponseHours: Number(fields.get('slaResponseHours') || 0),
      slaResolutionHours: Number(fields.get('slaResolutionHours') || 0),
      autoRenew: fields.has('autoRenew'),
      notes: fields.get('notes') ?? '',
      units: fields.getAll('unitIds').map(id => ({ unitId: Number(id), coverage: fields.get('coverage') || 'parts_labor' }))
    }
    if (fields.get('contractId')) cmd.contractId = Number(fields.get('contractId'))
    else cmd.contractCode = fields.get('contractCode') ?? ''
    return cmd
  }
  if (type === 'sc-bill') {
    return {
      type: 'contractBill',
      contractId: Number(fields.get('contractId')),
      postingDate: fields.get('postingDate'),
      billRef: fields.get('billRef') ?? '',
      person: fields.get('person') ?? ''
    }
  }
  if (type === 'sc-collect') {
    return {
      type: 'contractCollect',
      billId: Number(fields.get('billId')),
      bankAccount: fields.get('bankAccount'),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      reason: fields.get('reason') ?? ''
    }
  }
  if (type === 'sc-recognize') {
    return {
      type: 'contractRecognize',
      billId: Number(fields.get('billId')),
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      reason: fields.get('reason') ?? ''
    }
  }
  if (type === 'sc-status') {
    const cmd = {
      type: 'contractStatus',
      contractId: Number(fields.get('contractId')),
      reason: fields.get('reason')
    }
    if (fields.get('extendMonths') && Number(fields.get('extendMonths')) > 0) cmd.extendMonths = Number(fields.get('extendMonths'))
    else cmd.status = fields.get('status')
    return cmd
  }
  if (type === 'sc-claim') {
    return {
      type: 'warrantyClaim',
      claimCode: fields.get('claimCode') ?? '',
      unitId: Number(fields.get('unitId')),
      claimDate: fields.get('claimDate'),
      issue: fields.get('issue')
    }
  }
  if (type === 'sc-claim-update') {
    return {
      type: 'warrantyClaimUpdate',
      claimId: Number(fields.get('claimId')),
      status: fields.get('status'),
      resolution: fields.get('resolution') ?? '',
      costAmount: cents(fields.get('costAmount')),
      fundingAccount: fields.get('fundingAccount') ?? '',
      postingDate: fields.get('postingDate')
    }
  }
  throw new Error('Unsupported contract form.')
}

const kindLabels = { service: 'Service SLA', preventive: 'Preventive PM', extended_warranty: 'Extended warranty', subscription: 'Subscription' }
const freqLabels = { monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' }
const entLabels = { base_warranty: ['Base warranty', 'green'], service_contract: ['Service contract', 'blue'], out_of_warranty: ['Out of warranty', 'orange'] }
const statusColors = { active: 'green', frozen: 'orange', expired: 'blue', cancelled: 'orange', open: 'orange', approved: 'blue', completed: 'green', rejected: 'orange' }

export function contractsDesk({
  data, entityId, company, items, directory, accounts, enabled, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, dollars, match, sub, saveCsv
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const units = (data.installedUnits ?? []).filter(scoped).reverse()
  const contracts = (data.serviceContracts ?? []).filter(scoped).reverse()
  const cUnits = data.contractUnits ?? []
  const bills = (data.contractBills ?? []).filter(scoped).reverse()
  const claims = (data.warrantyClaims ?? []).filter(scoped).reverse()
  const customers = directory.filter(c => c.kind === 'customer')
  const kpi = contractMetrics(contracts, bills, units, claims, today)

  function rows() {
    const shown = contracts.filter(c => match(c.contractCode, c.title, c.customer, c.kind, c.status))
    saveCsv?.([
      ['Contract', 'Customer', 'Title', 'Kind', 'Start', 'End', 'Frequency', 'Period amount', 'Next bill', 'Defer revenue', 'SLA Resp/Res', 'Status'],
      ...shown.map(c => [
        c.contractCode, c.customer, c.title, kindLabels[c.kind] ?? c.kind, c.startDate, c.endDate,
        c.frequency, (c.periodAmount / 100).toFixed(2), c.nextBillDate, c.deferRevenue ? 'Yes' : 'No',
        `${c.slaResponseHours}h/${c.slaResolutionHours}h`, c.status
      ])
    ])
    const body = shown.map(c => {
      const covered = cUnits.filter(u => u.contractId === c.id).length
      const act = [
        ...(enabled && c.status === 'active' && c.nextBillDate <= c.endDate ? [btn('sc-bill', 'Bill next', c.id, '', c.contractCode)] : []),
        ...(enabled ? [btn('sc-contract', 'Edit', c.id, '', c.contractCode), btn('sc-status', 'Status / Renew', c.id, '', c.contractCode)] : []),
        btn('sc-cert', 'Certificate', c.id, '', c.contractCode)
      ]
      return [
        btn('sc-cert', sub(c.contractCode, c.title), c.id, 'link'),
        esc(c.customer),
        `${esc(kindLabels[c.kind] ?? c.kind)} · ${c.slaResponseHours}h / ${c.slaResolutionHours}h (${covered} units)`,
        `${money(c.periodAmount)} / ${freqLabels[c.frequency] ?? c.frequency}`,
        c.nextBillDate <= c.endDate ? c.nextBillDate : 'Completed',
        badge(c.status, statusColors[c.status] ?? 'blue'),
        act.join('')
      ]
    })
    document.querySelector('#results').innerHTML = list(
      'service contracts',
      ['Contract', 'Customer', 'Type & SLA', 'Billing', 'Next bill', 'Status', ''],
      body,
      'No service contracts yet. Register an installed unit or create a contract.'
    )
  }

  function render() {
    document.querySelector('#body').innerHTML = (!enabled
      ? '<section class="notice"><p>Service contracts &amp; warranties is turned off. Turn it on in Company setup to register units, bill contracts or settle claims.</p></section>'
      : '') +
      stats([
        ['Active MRR', `${money(kpi.mrr)}<small>${kpi.activeCount} active</small>`],
        ['Contract receivables', money(kpi.openReceivables)],
        ['Deferred revenue', money(kpi.deferredRevenue)],
        ['Installed base & claims', `${kpi.activeUnits}<small>${kpi.openClaims} open claims</small>`]
      ]) +
      `<section><div class="bar"><h2>Service contracts</h2><div>${enabled ? btn('sc-contract', 'New contract', '', 'primary') : ''}</div>${search('contract, customer or title')}</div>
      <div id="results"></div></section>
      <section><div class="bar"><h2>Contract billing &amp; deferred revenue</h2></div>
      ${list('contract bills', ['Bill', 'Contract & customer', 'Period', 'Due', '#Total', '#Open AR', '#Deferred left', ''], bills.map(b => {
        const c = contracts.find(x => x.id === b.contractId)
        const openAr = b.amount - b.paid
        const remDef = b.deferred - b.recognized
        const act = [
          btn('sc-bill-print', 'Invoice', b.id, '', b.billRef),
          ...(enabled && openAr > 0 ? [btn('sc-collect', 'Collect', b.id, '', b.billRef)] : []),
          ...(enabled && remDef > 0 ? [btn('sc-recognize', 'Recognize', b.id, '', b.billRef)] : [])
        ]
        return [
          btn('sc-bill-print', b.billRef, b.id, 'link'),
          sub(c?.contractCode ?? ('#' + b.contractId), c?.customer ?? ''),
          `${b.periodStart} .. ${b.periodEnd}`,
          b.due, money(b.amount), money(openAr), money(remDef),
          act.join('')
        ]
      }), 'No contract bills generated yet.')}</section>
      <section><div class="bar"><h2>Installed base &amp; base warranties</h2>${enabled ? btn('sc-unit', 'Register unit') : ''}</div>
      ${list('installed units', ['Unit', 'Customer', 'Model & serial', 'Site & meter', 'Warranty end', ''], units.map(u => {
        const wOk = u.warrantyEnd && u.warrantyEnd >= today
        const wBadge = !u.warrantyEnd ? badge('None', 'blue') : badge(wOk ? 'Active: ' + u.warrantyEnd : 'Expired: ' + u.warrantyEnd, wOk ? 'green' : 'orange')
        const act = enabled ? [btn('sc-unit', 'Edit', u.id, '', u.unitCode), btn('sc-claim', 'New claim', u.id, '', u.unitCode)] : []
        return [
          sub(u.unitCode, u.installDate),
          esc(u.customer),
          sub(u.model, u.serial ? 'S/N ' + u.serial : 'No serial'),
          esc([u.siteLocation, u.meterName ? `${u.meterName}: ${u.meterReading}` : ''].filter(Boolean).join(' · ') || '—'),
          wBadge,
          act.join('')
        ]
      }), 'No installed customer units registered yet.')}</section>
      <section><div class="bar"><h2>Warranty &amp; SLA claims</h2>${enabled && units.length ? btn('sc-claim', 'New claim') : ''}</div>
      ${list('warranty claims', ['Claim', 'Unit & customer', 'Entitlement', 'Issue', '#Cost', 'Status', ''], claims.map(w => {
        const u = units.find(x => x.id === w.unitId)
        const [eLbl, eClr] = entLabels[w.entitlement] ?? ['Out of warranty', 'orange']
        const act = [
          btn('sc-claim-print', 'Report', w.id, '', w.claimCode),
          ...(enabled && (w.status === 'open' || w.status === 'approved') ? [btn('sc-claim-update', 'Update / Settle', w.id, '', w.claimCode)] : [])
        ]
        return [
          btn('sc-claim-print', sub(w.claimCode, w.claimDate), w.id, 'link'),
          sub(u?.unitCode ?? ('#' + w.unitId), w.customer),
          badge(eLbl, eClr),
          esc(w.issue),
          money(w.costAmount),
          badge(w.status, statusColors[w.status] ?? 'blue'),
          act.join('')
        ]
      }), 'No warranty claims logged yet.')}</section>`
    rows()
  }

  function action(act, id) {
    const custList = '<datalist id="sc-customers">' + customers.map(c => option(c.name, c.name)).join('') + '</datalist>'
    const bankOpts = accounts.filter(a => a.kind === 'bank').map(a => option(a.name, a.name)).join('')
    const fundOpts = accounts.filter(a => !a.controlled && ['bank', 'liability'].includes(a.kind)).map(a => option(a.name, a.name)).join('')

    if (act === 'sc-unit') {
      const u = id ? units.find(x => x.id === id) : null
      dialog(u ? `Edit ${u.unitCode}` : 'Register installed unit', `<form data-type="sc-unit">
        ${u ? `<input type="hidden" name="unitId" value="${u.id}">` : ''}
        <div class="fields">
          ${u ? `<label>Unit code<input readonly value="${esc(u.unitCode)}"></label>` : input('unitCode', 'Unit code (optional)', '', false)}
          <label>Customer<input name="customer" required maxlength="120" list="sc-customers" value="${esc(u?.customer ?? '')}"></label>${custList}
          ${input('model', 'Equipment model', u?.model ?? '')}
          ${input('serial', 'Serial number', u?.serial ?? '', false)}
          ${select('itemId', 'Catalog item (optional)', option('', 'Custom / External', !u?.itemId) + items.map(i => option(i.id, `${i.sku} · ${i.name}`, u?.itemId === i.id)).join(''))}
          ${input('siteLocation', 'Site location', u?.siteLocation ?? '', false)}
          <label>Install date<input type="date" required name="installDate" value="${u?.installDate ?? today}"></label>
          <label>Base warranty end<input type="date" name="warrantyEnd" value="${u?.warrantyEnd ?? ''}"></label>
          ${input('meterName', 'Meter label (e.g. Hours)', u?.meterName ?? '', false)}
          ${number('meterReading', 'Meter reading', u?.meterReading ?? 0, 0)}
          ${select('status', 'Status', ['active', 'inactive', 'retired'].map(s => option(s, s, (u?.status ?? 'active') === s)).join(''))}
        </div>
        <div class="stack">${input('notes', 'Notes', u?.notes ?? '', false)}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save unit</button></div>
      </form>`)
      return
    }

    if (act === 'sc-contract') {
      const c = id ? contracts.find(x => x.id === id) : null
      const selectedUnits = new Set(c ? cUnits.filter(u => u.contractId === c.id).map(u => u.unitId) : [])
      const nextYear = new Date(Date.parse(today + 'T00:00:00Z') + 365 * 86400000).toISOString().slice(0, 10)
      dialog(c ? `Edit ${c.contractCode}` : 'New service contract', `<form data-type="sc-contract">
        ${c ? `<input type="hidden" name="contractId" value="${c.id}">` : ''}
        <div class="fields">
          ${c ? `<label>Code<input readonly value="${esc(c.contractCode)}"></label>` : input('contractCode', 'Contract code (optional)', '', false)}
          <label>Customer<input name="customer" required maxlength="120" list="sc-customers" value="${esc(c?.customer ?? '')}"></label>${custList}
          ${input('title', 'Contract title', c?.title ?? '')}
          ${select('kind', 'Contract type', Object.entries(kindLabels).map(([k, v]) => option(k, v, (c?.kind ?? 'service') === k)).join(''))}
          <label>Start date<input type="date" required name="startDate" value="${c?.startDate ?? today}"></label>
          <label>End date<input type="date" required name="endDate" value="${c?.endDate ?? nextYear}"></label>
          ${select('frequency', 'Billing frequency', Object.entries(freqLabels).map(([k, v]) => option(k, v, (c?.frequency ?? 'monthly') === k)).join(''))}
          ${dollars('periodAmount', 'Amount per period ($)', c ? (c.periodAmount / 100).toFixed(2) : '')}
          ${number('terms', 'Payment terms (days)', c?.terms ?? 0, 0)}
          ${number('slaResponseHours', 'SLA response (hours)', c?.slaResponseHours ?? 4, 0)}
          ${number('slaResolutionHours', 'SLA resolution (hours)', c?.slaResolutionHours ?? 24, 0)}
          <label><input type="checkbox" name="deferRevenue" ${c?.deferRevenue ? 'checked' : ''}> Defer revenue (recognize over time)</label>
        </div>
        ${units.length ? `<fieldset><legend>Covered installed units</legend>${units.map(u =>
          `<label><input type="checkbox" name="unitIds" value="${u.id}" ${selectedUnits.has(u.id) ? 'checked' : ''}> ${esc(u.unitCode)} · ${esc(u.model)} (${esc(u.customer)})</label>`
        ).join('')}</fieldset>` : ''}
        <div class="stack">${input('notes', 'Notes', c?.notes ?? '', false)}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save contract</button></div>
      </form>`)
      const f = document.querySelector('dialog form').elements
      if (!c) {
        f.customer.onchange = () => {
          f.terms.value = customers.find(x => x.name.toLowerCase() === f.customer.value.trim().toLowerCase())?.terms ?? 0
        }
      }
      return
    }

    if (act === 'sc-bill') {
      const c = contracts.find(x => x.id === id)
      dialog(`Bill contract · ${c.contractCode}`, `<form data-type="sc-bill">
        <input type="hidden" name="contractId" value="${c.id}">
        <p><b>${esc(c.customer)}</b> · Next period starting <b>${c.nextBillDate}</b> · Amount <b>${money(c.periodAmount)}</b> (${c.deferRevenue ? 'Deferred contract revenue' : 'Immediate Contract service revenue'})</p>
        <div class="fields">
          <label>Posting date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('billRef', 'Bill reference (optional)', '', false)}
          ${input('person', 'Prepared by (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Post contract invoice</button></div>
      </form>`)
      return
    }

    if (act === 'sc-collect') {
      const b = bills.find(x => x.id === id)
      const rem = b.amount - b.paid
      dialog(`Collect contract bill · ${b.billRef}`, `<form data-type="sc-collect">
        <input type="hidden" name="billId" value="${b.id}">
        <p>Remaining balance: <b>${money(rem)}</b></p>
        <div class="fields">
          ${select('bankAccount', 'Deposit account', bankOpts)}
          ${dollars('amount', 'Amount ($)', (rem / 100).toFixed(2))}
          <label>Collection date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('reason', 'Payment reference', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Record collection</button></div>
      </form>`)
      return
    }

    if (act === 'sc-recognize') {
      const b = bills.find(x => x.id === id)
      const remDef = b.deferred - b.recognized
      dialog(`Recognize revenue · ${b.billRef}`, `<form data-type="sc-recognize">
        <input type="hidden" name="billId" value="${b.id}">
        <p>Remaining Deferred revenue: <b>${money(remDef)}</b> (DR Deferred contract revenue / CR Contract service revenue)</p>
        <div class="fields">
          ${dollars('amount', 'Recognize amount ($)', (remDef / 100).toFixed(2))}
          <label>Recognition date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('reason', 'Period earned note', `Earned ${b.periodStart}..${b.periodEnd}`)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Recognize revenue</button></div>
      </form>`)
      return
    }

    if (act === 'sc-status') {
      const c = contracts.find(x => x.id === id)
      dialog(`Contract status & renewal · ${c.contractCode}`, `<form data-type="sc-status">
        <input type="hidden" name="contractId" value="${c.id}">
        <p>Current status: <b>${c.status}</b> · Ends <b>${c.endDate}</b></p>
        <div class="fields">
          ${select('status', 'New status', ['active', 'frozen', 'expired', 'cancelled'].map(s => option(s, s, c.status === s)).join(''))}
          ${number('extendMonths', 'Or extend / renew by months (0 = status change only)', 0, 0)}
          ${input('reason', 'Reason')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Apply update</button></div>
      </form>`)
      return
    }

    if (act === 'sc-claim') {
      const preUnit = id ? units.find(u => u.id === id) : units[0]
      dialog('New warranty / SLA claim', `<form data-type="sc-claim">
        <div class="fields">
          ${input('claimCode', 'Claim code (optional)', '', false)}
          ${select('unitId', 'Installed unit', units.map(u => option(u.id, `${u.unitCode} · ${u.model} (${u.customer})`, u.id === preUnit?.id)).join(''))}
          <label>Claim date<input type="date" required name="claimDate" value="${today}" max="${today}"></label>
        </div>
        <p id="claim-entitlement" aria-live="polite"></p>
        <div class="stack">${input('issue', 'Reported issue')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Submit claim</button></div>
      </form>`)
      const f = document.querySelector('dialog form').elements
      const refreshEnt = () => {
        const u = units.find(x => x.id === Number(f.unitId.value))
        const ent = checkEntitlement(u, contracts, cUnits, f.claimDate.value || today)
        document.querySelector('#claim-entitlement').textContent = `Entitlement: ${ent.label}`
      }
      f.unitId.onchange = refreshEnt
      f.claimDate.onchange = refreshEnt
      refreshEnt()
      return
    }

    if (act === 'sc-claim-update') {
      const w = claims.find(x => x.id === id)
      dialog(`Settle warranty claim · ${w.claimCode}`, `<form data-type="sc-claim-update">
        <input type="hidden" name="claimId" value="${w.id}">
        <p><b>${esc(w.issue)}</b> · Entitlement: <b>${esc(entLabels[w.entitlement]?.[0] ?? w.entitlement)}</b></p>
        <div class="fields">
          ${select('status', 'Status', ['open', 'approved', 'completed', 'rejected'].map(s => option(s, s, w.status === s)).join(''))}
          ${number('costAmount', 'Warranty cost ($)', 0, 0, 0.01)}
          ${select('fundingAccount', 'Funding account (if cost > 0)', fundOpts)}
          <label>Date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
        </div>
        <div class="stack">${input('resolution', 'Resolution notes', w.resolution, false)}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save claim</button></div>
      </form>`)
      return
    }

    if (act === 'sc-cert' || act === 'sc-bill-print' || act === 'sc-claim-print') {
      let paper = '', title = ''
      if (act === 'sc-cert') {
        const c = contracts.find(x => x.id === id)
        const covered = cUnits.filter(u => u.contractId === c.id).map(cu => units.find(u => u.id === cu.unitId)).filter(Boolean)
        title = `Contract Certificate · ${c.contractCode}`
        paper = `<article class="proc-paper"><h2>${esc(company(entityId))}</h2><h3>Service Contract · ${esc(c.contractCode)}</h3>
          <p><b>Customer:</b> ${esc(c.customer)} · <b>Agreement:</b> ${esc(c.title)} (${esc(kindLabels[c.kind] ?? c.kind)})</p>
          <p><b>Term:</b> ${c.startDate} to ${c.endDate} · <b>Billing:</b> ${money(c.periodAmount)} / ${freqLabels[c.frequency] ?? c.frequency} · <b>SLA:</b> ${c.slaResponseHours}h resp / ${c.slaResolutionHours}h res</p>
          ${table(['Unit code', 'Model', 'Serial', 'Site'], covered.map(u => [esc(u.unitCode), esc(u.model), esc(u.serial || '—'), esc(u.siteLocation || '—')]), 'Contract applies at customer level.')}
        </article>`
      } else if (act === 'sc-bill-print') {
        const b = bills.find(x => x.id === id), c = contracts.find(x => x.id === b.contractId)
        title = `Contract Invoice · ${b.billRef}`
        paper = `<article class="proc-paper"><h2>${esc(company(entityId))}</h2><h3>Contract Invoice · ${esc(b.billRef)}</h3>
          <p><b>Customer:</b> ${esc(c?.customer ?? '')} · <b>Contract:</b> ${esc(c?.contractCode ?? '')} · <b>Due:</b> ${b.due}</p>
          ${table(['Coverage period', '#Amount', '#Paid', '#Open'], [[`${b.periodStart} .. ${b.periodEnd}`, money(b.amount), money(b.paid), money(b.amount - b.paid)]])}
          ${b.deferred ? `<p>Deferred revenue: ${money(b.deferred)} · Recognized to date: ${money(b.recognized)}</p>` : ''}
        </article>`
      } else {
        const w = claims.find(x => x.id === id), u = units.find(x => x.id === w.unitId)
        title = `Warranty Report · ${w.claimCode}`
        paper = `<article class="proc-paper"><h2>${esc(company(entityId))}</h2><h3>Warranty &amp; Service Claim · ${esc(w.claimCode)}</h3>
          <p><b>Customer:</b> ${esc(w.customer)} · <b>Unit:</b> ${esc(u?.unitCode ?? '')} (${esc(u?.model ?? '')}) · <b>Entitlement:</b> ${esc(entLabels[w.entitlement]?.[0] ?? w.entitlement)}</p>
          <p><b>Claim date:</b> ${w.claimDate} · <b>Status:</b> ${esc(w.status)} · <b>Cost:</b> ${money(w.costAmount)}</p>
          <p><b>Issue:</b> ${esc(w.issue)}</p><p><b>Resolution:</b> ${esc(w.resolution || 'Pending')}</p>
        </article>`
      }
      dialog(title, `${paper}<div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
    }
  }

  return { render, rows, action }
}
