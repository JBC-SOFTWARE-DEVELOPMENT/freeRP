export const taxLabels = {
  taxCodeSave: 'Tax code',
  taxExemptionSave: 'Tax exemption certificate',
  vendorTaxSave: '1099 vendor tax profile',
  taxReturnCreate: 'Tax return draft',
  taxReturnFile: 'Tax return filing',
  taxReturnRemit: 'Tax remittance',
  taxReturnVoid: 'Void tax return',
  taxRemit: 'Tax remittance'
}

export function exemptionStatus(cert, today = new Date().toISOString().slice(0, 10)) {
  if (!cert) return 'revoked'
  if (cert.status === 'revoked') return 'revoked'
  if (cert.validThrough && cert.validThrough < today) return 'expired'
  if (cert.validFrom && cert.validFrom > today) return 'upcoming'
  return 'active'
}

export function computeSalesTaxPeriod(events = [], lines = [], { periodStart = '0000-01-01', periodEnd = '9999-12-31', taxRateBps = null } = {}) {
  const byId = new Map(events.map(e => [e.id, e]))
  let grossSales = 0, exemptSales = 0, taxableSales = 0, taxCollected = 0, txCount = 0
  for (const e of events) {
    if (e.reversed || e.type === 'reverse') continue
    if (e.postingDate < periodStart || e.postingDate > periodEnd) continue
    const pos = e.type === 'sale' || e.type === 'invoice'
    const neg = e.type === 'credit' || (e.type === 'return' && byId.get(e.sourceId)?.type === 'sale')
    if (!pos && !neg) continue
    const eTax = e.tax ?? 0
    const eRate = e.taxRate ?? 0
    if (taxRateBps !== null) {
      if (eTax > 0 && eRate !== taxRateBps) continue
      if (eTax === 0 && taxRateBps !== 0 && eRate !== taxRateBps) continue
    }
    const sign = pos ? 1 : -1
    const net = (e.amount ?? 0) - eTax
    grossSales += sign * net
    if (eTax > 0) {
      taxableSales += sign * net
      taxCollected += sign * eTax
    } else {
      exemptSales += sign * net
    }
    txCount += 1
  }
  let glTaxPayable = 0
  for (const l of lines) {
    if (l.account !== 'Sales tax payable') continue
    const e = byId.get(l.eventId)
    if (!e || e.postingDate > periodEnd) continue
    glTaxPayable += (l.credit ?? 0) - (l.debit ?? 0)
  }
  return { grossSales, exemptSales, taxableSales, taxCollected, txCount, glTaxPayable }
}

export function compute1099Summary(events = [], profiles = [], year = new Date().toISOString().slice(0, 4)) {
  const prefix = String(year).slice(0, 4) + '-'
  const paidByVendor = new Map()
  for (const e of events) {
    if (e.reversed || !['pay', 'apVoucherPay'].includes(e.type)) continue
    if (!String(e.postingDate ?? '').startsWith(prefix)) continue
    const key = String(e.party ?? '').trim().toLowerCase()
    if (!key) continue
    const cur = paidByVendor.get(key) ?? { totalPaid: 0, paymentCount: 0 }
    cur.totalPaid += e.amount ?? 0
    cur.paymentCount += 1
    paidByVendor.set(key, cur)
  }
  return profiles.map(p => {
    const agg = paidByVendor.get(String(p.supplier ?? '').trim().toLowerCase()) ?? { totalPaid: 0, paymentCount: 0 }
    const reportable = p.formType !== 'exempt' && Boolean(p.active) && agg.totalPaid >= (p.thresholdCents ?? 0)
    return {
      id: p.id,
      supplier: p.supplier,
      formType: p.formType,
      tinLast4: p.tinLast4,
      thresholdCents: p.thresholdCents,
      active: Boolean(p.active),
      totalPaid: agg.totalPaid,
      paymentCount: agg.paymentCount,
      reportable
    }
  }).sort((a, b) => b.totalPaid - a.totalPaid || a.supplier.localeCompare(b.supplier))
}

export function taxCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = key => Math.round(Number(fields.get(key) || 0) * 100)
  if (type === 'tax-code-save') {
    return {
      type: 'taxCodeSave',
      code: fields.get('code'),
      name: fields.get('name'),
      jurisdiction: fields.get('jurisdiction'),
      taxType: fields.get('taxType'),
      rateBps: Math.round(Number(fields.get('ratePct') || 0) * 100),
      effectiveFrom: fields.get('effectiveFrom'),
      effectiveTo: fields.get('effectiveTo') ?? '',
      active: fields.has('active'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tax-exemption-save') {
    return {
      type: 'taxExemptionSave',
      customer: fields.get('customer'),
      certNumber: fields.get('certNumber'),
      jurisdiction: fields.get('jurisdiction'),
      reason: fields.get('reason'),
      validFrom: fields.get('validFrom'),
      validThrough: fields.get('validThrough'),
      status: fields.get('status'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tax-vendor-save') {
    return {
      type: 'vendorTaxSave',
      supplier: fields.get('supplier'),
      formType: fields.get('formType'),
      tinLast4: fields.get('tinLast4') ?? '',
      thresholdCents: cents('threshold'),
      active: fields.has('active'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tax-return-create') {
    const rawCodeId = fields.get('taxCodeId')
    return {
      type: 'taxReturnCreate',
      taxCodeId: rawCodeId ? Number(rawCodeId) : null,
      jurisdiction: fields.get('jurisdiction'),
      periodStart: fields.get('periodStart'),
      periodEnd: fields.get('periodEnd'),
      adjustmentAmount: cents('adjustmentAmount'),
      adjustmentAccount: fields.get('adjustmentAccount') ?? '',
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tax-return-file') {
    return {
      type: 'taxReturnFile',
      returnId: Number(fields.get('returnId')),
      filingRef: fields.get('filingRef')
    }
  }
  if (type === 'tax-return-remit') {
    return {
      type: 'taxReturnRemit',
      returnId: Number(fields.get('returnId')),
      bankAccount: fields.get('bankAccount') ?? '',
      remitDate: fields.get('remitDate')
    }
  }
  if (type === 'tax-return-void') {
    return {
      type: 'taxReturnVoid',
      returnId: Number(fields.get('returnId')),
      reason: fields.get('reason')
    }
  }
  throw new Error('Unsupported tax form.')
}

let chosen1099Year
export function taxDesk({
  data, entityId, company, events, directory, accounts, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, sum, match, sub, saveCsv, downloadCsv = null, enabled = true
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const selectedYear = chosen1099Year || today.slice(0, 4)

  const codes = (data.taxCodes ?? []).filter(scoped).slice().reverse()
  const exemptions = (data.taxExemptions ?? []).filter(scoped).slice().reverse()
  const vendorProfiles = (data.vendorTaxProfiles ?? []).filter(scoped)
  const returns = (data.taxReturns ?? []).filter(scoped).slice().reverse()

  const activeCodes = codes.filter(c => c.active && (!c.effectiveTo || c.effectiveTo >= today))
  const activeCerts = exemptions.filter(e => exemptionStatus(e, today) === 'active')
  const expiredCerts = exemptions.filter(e => exemptionStatus(e, today) === 'expired')

  const { glTaxPayable } = computeSalesTaxPeriod(events, data.lines ?? [], { periodEnd: '9999-12-31' })
  const rows1099 = compute1099Summary(events, vendorProfiles, selectedYear)
  const reportable1099 = rows1099.filter(r => r.reportable)
  const reportableTotal = sum(reportable1099, r => r.totalPaid)

  const customers = directory.filter(c => c.kind === 'customer')
  const suppliers = directory.filter(c => c.kind === 'supplier')
  const bankAccts = accounts.filter(a => a.kind === 'bank')
  const adjAccts = accounts.filter(a => !a.controlled && ['expense', 'income'].includes(a.kind))

  const statusColor = s => s === 'remitted' || s === 'active' ? 'green' : s === 'filed' || s === 'upcoming' ? 'blue' : 'orange'

  function rows() {
    const visibleReturns = returns.filter(r => match(r.returnCode, r.jurisdiction, r.periodStart, r.periodEnd, r.status, r.filingRef))
    const visibleCodes = codes.filter(c => match(c.code, c.name, c.jurisdiction, c.taxType))
    const visibleCerts = exemptions.filter(e => match(e.customer, e.certNumber, e.jurisdiction, e.reason, exemptionStatus(e, today)))
    const visible1099 = rows1099.filter(r => match(r.supplier, r.formType, r.tinLast4, r.reportable ? 'reportable' : 'below'))

    saveCsv([
      ['Section', 'Code / ID', 'Party / Jurisdiction', 'Period / Date', 'Status', 'Taxable / Paid', 'Tax / Due'],
      ...visibleReturns.map(r => ['Tax return', r.returnCode, r.jurisdiction, `${r.periodStart}..${r.periodEnd}`, r.status, (r.taxableSales / 100).toFixed(2), (r.netDue / 100).toFixed(2)]),
      ...visible1099.map(r => ['1099', r.formType.toUpperCase(), r.supplier, selectedYear, r.reportable ? 'Reportable' : 'Below/Exempt', (r.totalPaid / 100).toFixed(2), (r.thresholdCents / 100).toFixed(2)])
    ])

    const retTable = visibleReturns.map(r => {
      const acts = [btn('tax-return-paper', 'Worksheet', r.id, '', r.returnCode), btn('tax-return-csv', 'Filing CSV', r.id, '', r.returnCode)]
      if (enabled && r.status === 'draft') acts.push(btn('tax-return-file', 'File', r.id, 'primary', r.returnCode))
      if (enabled && r.status === 'filed') acts.push(btn('tax-return-remit', 'Remit', r.id, 'primary', r.returnCode))
      if (r.status === 'draft' || r.status === 'filed') acts.push(btn('tax-return-void', 'Void', r.id, '', r.returnCode))
      if (r.remitEventId != null) acts.push(btn('trace', '#' + r.remitEventId, r.remitEventId, 'entry'))
      return [
        sub(r.returnCode, r.jurisdiction),
        `${r.periodStart} – ${r.periodEnd}`,
        money(r.taxableSales),
        money(r.taxCollected),
        r.adjustmentAmount ? money(r.adjustmentAmount) : '—',
        money(r.netDue),
        badge(r.status, statusColor(r.status)),
        acts.join('')
      ]
    })

    const codeTable = visibleCodes.map(c => [
      sub(c.code + ' · ' + c.name, c.jurisdiction),
      esc(c.taxType.replaceAll('_', ' ').toUpperCase()),
      `${(c.rateBps / 100).toFixed(2)}%`,
      c.effectiveTo ? `${c.effectiveFrom} – ${c.effectiveTo}` : `From ${c.effectiveFrom}`,
      badge(c.active ? 'active' : 'inactive', c.active ? 'green' : 'orange'),
      enabled ? btn('tax-code-edit', 'Edit', c.id, '', c.code) : ''
    ])

    const certTable = visibleCerts.map(e => {
      const st = exemptionStatus(e, today)
      return [
        sub(e.certNumber, e.customer),
        esc(e.jurisdiction),
        esc(e.reason),
        `${e.validFrom} – ${e.validThrough}`,
        badge(st, statusColor(st)),
        enabled ? btn('tax-exemption-edit', 'Edit / Revoke', e.id, '', e.certNumber) : ''
      ]
    })

    const v1099Table = visible1099.map(r => [
      esc(r.supplier),
      esc(r.formType.replaceAll('_', '-').toUpperCase()),
      r.tinLast4 ? `***-**-${esc(r.tinLast4)}` : '—',
      `${money(r.totalPaid)} (${r.paymentCount})`,
      money(r.thresholdCents),
      badge(r.formType === 'exempt' ? 'exempt' : r.reportable ? 'Reportable' : 'Below threshold',
        r.formType === 'exempt' ? 'blue' : r.reportable ? 'orange' : 'green'),
      enabled ? btn('tax-vendor-edit', 'Edit', r.id, '', r.supplier) : ''
    ])

    const rEl = document.querySelector('#tax-returns-results')
    const cEl = document.querySelector('#tax-codes-results')
    const eEl = document.querySelector('#tax-certs-results')
    const vEl = document.querySelector('#tax-1099-results')
    if (rEl) rEl.innerHTML = list('tax returns', ['Return', 'Period', '#Taxable', '#Collected', '#Adj', '#Net due', 'Status', ''], retTable, 'No tax returns prepared yet.')
    if (cEl) cEl.innerHTML = list('tax codes', ['Code & Name', 'Type', 'Rate', 'Effective', 'Status', ''], codeTable, 'No tax codes configured yet.')
    if (eEl) eEl.innerHTML = list('exemption certificates', ['Certificate & Customer', 'Jurisdiction', 'Reason', 'Valid dates', 'Status', ''], certTable, 'No exemption certificates recorded yet.')
    if (vEl) vEl.innerHTML = list('1099 vendors', ['Supplier', 'Form', 'Masked TIN', '#Paid (' + selectedYear + ')', '#Threshold', 'Status', ''], v1099Table, 'No 1099 vendor tax profiles configured yet.')
  }

  function render() {
    const offNote = enabled ? '' : '<p>Tax &amp; 1099 changes are off in Company setup. Existing returns, certificates, and reports remain available.</p>'
    document.querySelector('#body').innerHTML = stats([
      ['Sales tax payable (GL)', money(glTaxPayable)],
      ['Active tax codes', activeCodes.length],
      ['Exemption certificates', activeCerts.length + `<small>${expiredCerts.length} expired</small>`],
      ['1099 reportable (' + selectedYear + ')', reportable1099.length + `<small>${money(reportableTotal)}</small>`]
    ]) + offNote + `<section><div class="bar"><h2>Periodic sales tax / VAT returns &amp; remittance</h2>
      <div class="actions">${enabled ? btn('tax-return-new', 'Prepare return', '', 'primary') : ''}</div>
      ${search('returns, tax codes, certificates or 1099 vendors')}</div>
      <div id="tax-returns-results"></div></section>
      <section><div class="bar"><h2>Tax jurisdictions &amp; effective-dated codes</h2>
      <div class="actions">${enabled ? btn('tax-code-new', 'New tax code', '', 'primary') : ''}</div></div>
      <div id="tax-codes-results"></div></section>
      <section><div class="bar"><h2>Customer tax exemption certificates</h2>
      <div class="actions">${enabled ? btn('tax-exemption-new', 'New exemption') : ''}</div></div>
      <div id="tax-certs-results"></div></section>
      <section><div class="bar"><h2>1099-NEC / 1099-MISC vendor compliance</h2>
      <label>Tax year<input id="tax-1099-year" type="number" min="2020" max="2099" value="${esc(selectedYear)}"></label>
      <div class="actions">${enabled ? btn('tax-vendor-new', 'Configure 1099 vendor') : ''}${btn('tax-1099-iris-csv', 'Download IRIS 1099 CSV')}${btn('tax-1099-paper', '1099 Summary')}</div></div>
      <div id="tax-1099-results"></div></section>`
    const yrEl = document.querySelector('#tax-1099-year')
    if (yrEl) {
      yrEl.onchange = () => {
        if (/^\d{4}$/.test(yrEl.value)) {
          chosen1099Year = yrEl.value
          render()
        }
      }
    }
    rows()
  }

  function action(type, id) {
    const custList = '<datalist id="tax-customers">' + customers.map(c => option(c.name, c.name)).join('') + '</datalist>'
    const supList = '<datalist id="tax-suppliers">' + suppliers.map(s => option(s.name, s.name)).join('') + '</datalist>'

    if (type === 'tax-code-new' || type === 'tax-code-edit') {
      const existing = type === 'tax-code-edit' ? codes.find(c => c.id === id) : null
      dialog(existing ? `Edit tax code · ${esc(existing.code)}` : 'New tax code', `<form data-type="tax-code-save">
        <div class="fields">
          ${input('code', 'Tax code', existing?.code ?? '')}
          ${input('name', 'Description', existing?.name ?? '')}
          ${input('jurisdiction', 'Jurisdiction / Authority', existing?.jurisdiction ?? '')}
          ${select('taxType', 'Tax type', [['sales_tax', 'Sales tax'], ['vat', 'VAT'], ['gst', 'GST'], ['use_tax', 'Use tax']].map(([v, l]) => option(v, l, v === (existing?.taxType ?? 'sales_tax'))).join(''))}
          ${number('ratePct', 'Rate (%)', existing ? (existing.rateBps / 100).toFixed(2) : '6.00', 0, 0.01)}
          <label>Effective from<input type="date" name="effectiveFrom" required value="${existing?.effectiveFrom ?? today}"></label>
          <label>Effective to (optional)<input type="date" name="effectiveTo" value="${existing?.effectiveTo ?? ''}"></label>
          <label><input type="checkbox" name="active" ${!existing || existing.active ? 'checked' : ''}> Active</label>
          ${input('notes', 'Notes (optional)', existing?.notes ?? '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save tax code</button></div>
      </form>`)
      document.querySelector('dialog form [name=code]').focus()
      return
    }

    if (type === 'tax-exemption-new' || type === 'tax-exemption-edit') {
      const existing = type === 'tax-exemption-edit' ? exemptions.find(e => e.id === id) : null
      dialog(existing ? `Exemption · ${esc(existing.certNumber)}` : 'New customer tax exemption', `<form data-type="tax-exemption-save">
        <div class="fields">
          <label>Customer<input name="customer" required maxlength="120" list="tax-customers" value="${esc(existing?.customer ?? '')}"></label>${custList}
          ${input('certNumber', 'Certificate number', existing?.certNumber ?? '')}
          ${input('jurisdiction', 'Jurisdiction / State', existing?.jurisdiction ?? '')}
          ${select('reason', 'Exemption reason', [['resale', 'Resale'], ['nonprofit', 'Nonprofit / 501(c)(3)'], ['government', 'Government agency'], ['manufacturing', 'Manufacturing machinery/raw'], ['agriculture', 'Agriculture'], ['other', 'Other']].map(([v, l]) => option(v, l, v === (existing?.reason ?? 'resale'))).join(''))}
          <label>Valid from<input type="date" name="validFrom" required value="${existing?.validFrom ?? today}"></label>
          <label>Valid through<input type="date" name="validThrough" required value="${existing?.validThrough ?? (today.slice(0, 4) + '-12-31')}"></label>
          ${select('status', 'Status', option('active', 'Active', !existing || existing.status === 'active') + option('revoked', 'Revoked', existing?.status === 'revoked'))}
          ${input('notes', 'Notes (optional)', existing?.notes ?? '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save certificate</button></div>
      </form>`)
      document.querySelector('dialog form [name=customer]').focus()
      return
    }

    if (type === 'tax-vendor-new' || type === 'tax-vendor-edit') {
      const existing = type === 'tax-vendor-edit' ? vendorProfiles.find(v => v.id === id) : null
      dialog(existing ? `1099 profile · ${esc(existing.supplier)}` : 'Configure 1099 vendor profile', `<form data-type="tax-vendor-save">
        <p>Store only the last 4 digits of a verified TIN/EIN locally. Never enter full SSN/EIN numbers.</p>
        <div class="fields">
          <label>Supplier<input name="supplier" required maxlength="120" list="tax-suppliers" value="${esc(existing?.supplier ?? '')}"></label>${supList}
          ${select('formType', 'Form type', [['1099_nec', '1099-NEC (Nonemployee compensation)'], ['1099_misc', '1099-MISC (Rent / Other)'], ['exempt', 'Exempt (Corp / Foreign W-8)']].map(([v, l]) => option(v, l, v === (existing?.formType ?? '1099_nec'))).join(''))}
          <label>TIN / EIN last 4 digits<input name="tinLast4" maxlength="4" pattern="[0-9]{4}" placeholder="4821" value="${esc(existing?.tinLast4 ?? '')}"></label>
          ${number('threshold', 'Reportable threshold ($)', existing ? (existing.thresholdCents / 100).toFixed(2) : '600.00', 0, 0.01)}
          <label><input type="checkbox" name="active" ${!existing || existing.active ? 'checked' : ''}> Active</label>
          ${input('notes', 'Notes (optional)', existing?.notes ?? '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save vendor profile</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const syncTin = () => {
        const req = f.formType.value !== 'exempt'
        f.tinLast4.required = req
      }
      f.formType.onchange = syncTin
      syncTin()
      f.supplier.focus()
      return
    }

    if (type === 'tax-return-new') {
      const codeOpts = option('', 'All jurisdictions / rates') + codes.map(c => option(c.id, `${c.code} · ${c.jurisdiction} (${(c.rateBps / 100).toFixed(2)}%)`)).join('')
      const acctOpts = option('', 'None') + adjAccts.map(a => option(a.name, `${a.name} (${a.kind})`)).join('')
      dialog('Prepare periodic sales tax / VAT return', `<form data-type="tax-return-create">
        <div class="fields">
          ${select('taxCodeId', 'Tax code filter', codeOpts)}
          ${input('jurisdiction', 'Jurisdiction / Authority')}
          <label>Period start<input type="date" name="periodStart" required value="${today.slice(0, 7) + '-01'}"></label>
          <label>Period end<input type="date" name="periodEnd" required value="${today}"></label>
          ${number('adjustmentAmount', 'Adjustment / timely discount (-/+ $)', '0.00', -1000000, 0.01)}
          ${select('adjustmentAccount', 'Adjustment GL account (if non-zero)', acctOpts)}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Prepare return</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const syncPreview = () => {
        const cid = f.taxCodeId.value ? Number(f.taxCodeId.value) : null
        const cRow = cid ? codes.find(c => c.id === cid) : null
        if (cRow && !f.jurisdiction.value.trim()) f.jurisdiction.value = cRow.jurisdiction
        const calc = computeSalesTaxPeriod(events, data.lines ?? [], {
          periodStart: f.periodStart.value || '0000-01-01',
          periodEnd: f.periodEnd.value || '9999-12-31',
          taxRateBps: cRow ? cRow.rateBps : null
        })
        const adj = Math.round(Number(f.adjustmentAmount.value || 0) * 100)
        const net = calc.taxCollected + adj
        form.querySelector('#preview').textContent = `Gross ${money(calc.grossSales)} · Taxable ${money(calc.taxableSales)} · Exempt ${money(calc.exemptSales)} · Collected ${money(calc.taxCollected)} · Net due ${money(net)}`
      }
      f.taxCodeId.onchange = () => {
        const cRow = f.taxCodeId.value ? codes.find(c => c.id === Number(f.taxCodeId.value)) : null
        if (cRow) f.jurisdiction.value = cRow.jurisdiction
        syncPreview()
      }
      form.oninput = syncPreview
      syncPreview()
      f.jurisdiction.focus()
      return
    }

    if (type === 'tax-return-file') {
      const r = returns.find(x => x.id === id)
      dialog(`File tax return · ${esc(r.returnCode)}`, `<form data-type="tax-return-file">
        <input type="hidden" name="returnId" value="${r.id}">
        <p>${esc(r.jurisdiction)} · ${r.periodStart} – ${r.periodEnd} · Net due <b>${money(r.netDue)}</b></p>
        <div class="fields">${input('filingRef', 'Portal confirmation / filing reference')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Mark filed</button></div>
      </form>`)
      document.querySelector('dialog form [name=filingRef]').focus()
      return
    }

    if (type === 'tax-return-remit') {
      const r = returns.find(x => x.id === id)
      const bankOpts = bankAccts.map(a => option(a.name, a.name)).join('')
      dialog(`Remit tax payment · ${esc(r.returnCode)}`, `<form data-type="tax-return-remit">
        <input type="hidden" name="returnId" value="${r.id}">
        <p>${esc(r.jurisdiction)} · Ref ${esc(r.filingRef)} · Net due <b>${money(r.netDue)}</b></p>
        <div class="fields">
          ${r.netDue > 0 || r.taxCollected > 0 ? select('bankAccount', 'Pay from account', bankOpts) : '<input type="hidden" name="bankAccount" value="">'}
          <label>Payment date<input type="date" name="remitDate" required value="${today}" max="${today}"></label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Post tax remittance</button></div>
      </form>`)
      document.querySelector('dialog form [name=remitDate]').focus()
      return
    }

    if (type === 'tax-return-void') {
      const r = returns.find(x => x.id === id)
      dialog(`Void tax return · ${esc(r.returnCode)}`, `<form data-type="tax-return-void">
        <input type="hidden" name="returnId" value="${r.id}">
        <p>Void ${esc(r.returnCode)} (${r.periodStart} – ${r.periodEnd}) to reopen this period for a corrected return.</p>
        <div class="fields">${input('reason', 'Void reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm void</button></div>
      </form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'tax-return-paper') {
      const r = returns.find(x => x.id === id)
      dialog(`${esc(r.returnCode)} · Tax return worksheet`, `<article class="proc-paper">
        <p>Company: <b>${esc(company(entityId) ?? '')}</b> · Generated ${today}</p>
        <h3>Tax return ${esc(r.returnCode)} · ${esc(r.jurisdiction)}</h3>
        <p>Period: <b>${r.periodStart} – ${r.periodEnd}</b> · Status: <b>${esc(r.status)}</b>${r.filingRef ? ' · Ref: ' + esc(r.filingRef) : ''}</p>
        ${table(['Line item', '#Amount'], [
          ['Gross sales (net of returns & credits)', money(r.grossSales)],
          ['Exempt / non-taxed sales', money(r.exemptSales)],
          ['Taxable sales', money(r.taxableSales)],
          ['Sales tax collected', money(r.taxCollected)],
          ['Adjustment' + (r.adjustmentAccount ? ' (' + esc(r.adjustmentAccount) + ')' : ''), money(r.adjustmentAmount)],
          ['Net tax due', money(r.netDue)]
        ])}
        ${r.remitDate ? `<p>Remitted ${r.remitDate}${r.bankAccount ? ' from ' + esc(r.bankAccount) : ''}</p>` : ''}
      </article><div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
      return
    }

    if (type === 'tax-return-csv') {
      const r = returns.find(x => x.id === id)
      if (!r || !downloadCsv) return
      downloadCsv(`tax-return-${r.returnCode}.csv`, [
        ['ReturnCode', 'Entity', 'Jurisdiction', 'PeriodStart', 'PeriodEnd', 'GrossSales', 'ExemptSales', 'TaxableSales', 'TaxCollected', 'Adjustments', 'NetTaxDue', 'Status', 'FilingRef'],
        [
          r.returnCode, company(entityId) ?? '', r.jurisdiction, r.periodStart, r.periodEnd,
          (r.grossSales / 100).toFixed(2), (r.exemptSales / 100).toFixed(2), (r.taxableSales / 100).toFixed(2),
          (r.taxCollected / 100).toFixed(2), (r.adjustmentAmount / 100).toFixed(2), (r.netDue / 100).toFixed(2),
          r.status, r.filingRef || ''
        ]
      ])
      return
    }

    if (type === 'tax-1099-iris-csv') {
      if (!downloadCsv) return
      downloadCsv(`iris-1099-${selectedYear}.csv`, [
        ['TaxYear', 'FormType', 'PayerName', 'PayerTIN', 'RecipientName', 'RecipientTINLast4', 'Box1NonemployeeComp', 'ThresholdMet', 'Status'],
        ...rows1099.map(r => [
          selectedYear,
          r.formType.replaceAll('_', '-').toUpperCase(),
          company(entityId) ?? '',
          '',
          r.supplier,
          r.tinLast4 || '',
          (r.totalPaid / 100).toFixed(2),
          r.reportable ? 'Yes' : 'No',
          r.formType === 'exempt' ? 'Exempt' : r.reportable ? 'Reportable' : 'Below threshold'
        ])
      ])
      return
    }

    if (type === 'tax-1099-paper') {
      dialog(`1099-NEC / 1099-MISC Summary · ${selectedYear}`, `<article class="proc-paper">
        <p>Company: <b>${esc(company(entityId) ?? '')}</b> · Tax Year ${esc(selectedYear)} · Practice summary</p>
        <h3>Annual contractor &amp; supplier payment summary</h3>
        ${table(['Supplier', 'Form', 'Masked TIN', '#Payments', '#Paid', '#Threshold', 'Reportable'], rows1099.map(r => [
          esc(r.supplier), esc(r.formType.replaceAll('_', '-').toUpperCase()),
          r.tinLast4 ? `***-**-${esc(r.tinLast4)}` : '—',
          r.paymentCount, money(r.totalPaid), money(r.thresholdCents),
          r.formType === 'exempt' ? 'Exempt' : r.reportable ? 'Yes' : 'No'
        ]))}
      </article><div class="actions">${btn('close', 'Close')}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
    }
  }

  return { render, rows, action }
}
