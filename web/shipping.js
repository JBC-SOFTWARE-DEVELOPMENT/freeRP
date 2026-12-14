export const shippingLabels = {
  shipmentCreate: 'Plan shipment',
  shipmentPack: 'Pack handling units',
  shipmentDispatch: 'Dispatch carrier',
  shipmentDeliver: 'Proof of delivery',
  shipmentCancel: 'Cancel shipment',
  landedCost: 'Landed cost voucher',
  freightSettle: 'Settle freight clearing'
}

const shipmentStatusBadges = {
  planned: ['Planned', 'blue'],
  packed: ['Packed', 'orange'],
  dispatched: ['In transit', 'orange'],
  delivered: ['Delivered', 'green'],
  cancelled: ['Cancelled', 'blue']
}

const landedStatusBadges = {
  open: ['Open', 'orange'],
  settled: ['Settled', 'green']
}

const serviceLevels = [
  ['ground', 'Ground parcel'],
  ['ltl', 'LTL freight'],
  ['ftl', 'FTL truckload'],
  ['express', 'Express air'],
  ['air', 'Air freight'],
  ['ocean', 'Ocean container'],
  ['standard', 'Standard carrier'],
  ['pickup', 'Customer pickup']
]

const freightTermsList = [
  ['prepaid', 'Prepaid'],
  ['collect', 'Collect'],
  ['third_party', 'Third party']
]

const packagingTypes = [
  ['pallet', 'Pallet'],
  ['carton', 'Carton / Box'],
  ['crate', 'Wood crate'],
  ['drum', 'Drum'],
  ['bag', 'Bulk bag'],
  ['container', 'Shipping container']
]

const costTypes = [
  ['freight', 'Inbound freight'],
  ['duty', 'Customs duty'],
  ['brokerage', 'Customs brokerage'],
  ['insurance', 'Cargo insurance'],
  ['handling', 'Port & handling'],
  ['other', 'Other landed charge']
]

const allocationBases = [
  ['value', 'Receipt value'],
  ['qty', 'Quantity'],
  ['weight', 'Weight'],
  ['equal', 'Equal split']
]

export function allocateLandedCost(totalAmount, basis, lines = []) {
  if (!lines.length) return []
  const totalBig = BigInt(totalAmount)
  const drivers = lines.map(l => {
    if (basis === 'value') return BigInt(l.receiptValue ?? 0)
    if (basis === 'qty') return BigInt(l.qty ?? 0)
    if (basis === 'weight') return BigInt(l.weightUsed ?? l.weight ?? 0)
    return 1n
  })
  const totalDriver = drivers.reduce((s, d) => s + d, 0n)
  if (totalDriver <= 0n) throw new Error('Choose lines with a positive allocation basis total.')
  const parts = drivers.map((d, index) => {
    const num = totalBig * d
    return {
      index,
      driver: Number(d),
      allocatedAmount: Number(num / totalDriver),
      remainder: num % totalDriver
    }
  })
  const assigned = parts.reduce((s, p) => s + p.allocatedAmount, 0)
  const leftover = totalAmount - assigned
  const ranked = [...parts].sort((a, b) => (b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index))
  for (let i = 0; i < leftover; i++) ranked[i].allocatedAmount += 1
  return lines.map((line, i) => ({
    ...line,
    driver: parts[i].driver,
    allocatedAmount: parts[i].allocatedAmount
  }))
}

export function shipmentSummary(shipment, lines = [], hus = [], huItems = []) {
  const lineIds = new Set(lines.map(l => l.id))
  const totalQty = lines.reduce((s, l) => s + l.qty, 0)
  const packedQty = huItems.reduce((s, hi) => lineIds.has(hi.shipmentLineId) ? s + hi.qty : s, 0)
  const topHus = hus.filter(h => h.parentHuId == null)
  const effectiveHus = topHus.length ? topHus : hus
  return {
    lineCount: lines.length,
    totalQty,
    packedQty,
    packageCount: shipment?.packageCount ?? effectiveHus.length,
    totalWeight: shipment?.totalWeight ?? effectiveHus.reduce((s, h) => s + h.grossWeight, 0),
    totalVolume: shipment?.totalVolume ?? effectiveHus.reduce((s, h) => s + h.volume, 0),
    fullyPacked: totalQty > 0 && lines.every(l => huItems.reduce((s, hi) => hi.shipmentLineId === l.id ? s + hi.qty : s, 0) === l.qty)
  }
}

export function shippingCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = v => Math.round(Number(v || 0) * 100)
  if (type === 'tm-shipment') {
    const shipEventIds = form.selectedLines()
    if (!shipEventIds.length) throw new Error('Select at least one open sales dispatch line.')
    return {
      type: 'shipmentCreate',
      shipmentNo: fields.get('shipmentNo') ?? '',
      customer: fields.get('customer') ?? '',
      carrier: fields.get('carrier') ?? '',
      serviceLevel: fields.get('serviceLevel'),
      freightTerms: fields.get('freightTerms'),
      incoterms: fields.get('incoterms') ?? '',
      shipFrom: fields.get('shipFrom') ?? '',
      shipTo: fields.get('shipTo') ?? '',
      plannedShipDate: fields.get('plannedShipDate'),
      estimatedFreight: cents(fields.get('estimatedFreight')),
      tracking: fields.get('tracking') ?? '',
      proNumber: fields.get('proNumber') ?? '',
      trailer: fields.get('trailer') ?? '',
      sealNumber: fields.get('sealNumber') ?? '',
      notes: fields.get('notes') ?? '',
      shipEventIds
    }
  }
  if (type === 'tm-pack') {
    const packages = form.packages()
    if (!packages.length) throw new Error('Add at least one handling unit.')
    return {
      type: 'shipmentPack',
      shipmentId: Number(fields.get('shipmentId')),
      packages
    }
  }
  if (type === 'tm-dispatch') {
    return {
      type: 'shipmentDispatch',
      shipmentId: Number(fields.get('shipmentId')),
      carrier: fields.get('carrier'),
      serviceLevel: fields.get('serviceLevel'),
      tracking: fields.get('tracking') ?? '',
      proNumber: fields.get('proNumber') ?? '',
      trailer: fields.get('trailer') ?? '',
      sealNumber: fields.get('sealNumber') ?? '',
      dispatchedDate: fields.get('dispatchedDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'tm-deliver') {
    return {
      type: 'shipmentDeliver',
      shipmentId: Number(fields.get('shipmentId')),
      deliveredDate: fields.get('deliveredDate'),
      podSigner: fields.get('podSigner'),
      podNotes: fields.get('podNotes') ?? ''
    }
  }
  if (type === 'tm-cancel') {
    return {
      type: 'shipmentCancel',
      shipmentId: Number(fields.get('shipmentId')),
      reason: fields.get('reason')
    }
  }
  if (type === 'tm-landed') {
    const lines = form.landedLines()
    if (!lines.length) throw new Error('Select at least one stock receipt to apportion.')
    return {
      type: 'landedCost',
      carrier: fields.get('carrier'),
      ref: fields.get('ref'),
      costType: fields.get('costType'),
      basis: fields.get('basis'),
      totalAmount: cents(fields.get('totalAmount')),
      postingDate: fields.get('postingDate'),
      department: fields.get('department') ?? '',
      project: fields.get('project') ?? '',
      notes: fields.get('notes') ?? '',
      lines
    }
  }
  if (type === 'tm-settle') {
    const mode = fields.get('mode')
    return {
      type: 'freightSettle',
      landedCostId: Number(fields.get('landedCostId')),
      mode,
      bankAccount: mode === 'bank' ? fields.get('bankAccount') : undefined,
      supplier: mode === 'ap' ? fields.get('supplier') : undefined,
      ref: mode === 'ap' ? fields.get('ref') : undefined,
      terms: mode === 'ap' ? Number(fields.get('terms') || 0) : undefined,
      amount: cents(fields.get('amount')),
      postingDate: fields.get('postingDate'),
      notes: fields.get('notes') ?? ''
    }
  }
  throw new Error('Unsupported transportation form.')
}

export function shippingDesk({
  data, entityId, company, items, events, orders, directory, accounts, btn, badge, stats, table, list,
  search, esc, option, dialog, money, number, input, select, dollars, sum, match, saveCsv, enabled = true
}) {
  const scoped = r => r.entityId === entityId
  const item = id => items.find(i => i.id === id)
  const today = new Date().toISOString().slice(0, 10)
  const customers = directory.filter(c => c.kind === 'customer')
  const suppliers = directory.filter(c => c.kind === 'supplier')
  const shipments = (data.shipments ?? []).filter(scoped).reverse()
  const shipmentLines = data.shipmentLines ?? []
  const handlingUnits = data.handlingUnits ?? []
  const handlingUnitItems = data.handlingUnitItems ?? []
  const landedCosts = (data.landedCosts ?? []).filter(scoped).reverse()
  const landedCostLines = data.landedCostLines ?? []
  const settlements = (data.freightSettlements ?? []).filter(scoped)
  const bins = (data.bins ?? []).filter(scoped)
  const bankAccts = accounts.filter(a => a.kind === 'bank')

  const unshippedIds = new Set(events.filter(e => e.type === 'unship' && e.sourceId).map(e => e.sourceId))
  const reversedIds = new Set(events.filter(e => e.type === 'reverse' && e.sourceId).map(e => e.sourceId))
  const manifestedShipIds = new Set(
    shipmentLines.filter(sl => shipments.some(s => s.id === sl.shipmentId && s.status !== 'cancelled')).map(sl => sl.shipEventId)
  )
  const openDispatches = events
    .filter(s => s.type === 'ship' && !unshippedIds.has(s.id) && !manifestedShipIds.has(s.id))
    .map(s => ({ ...s, itemName: item(s.itemId)?.name ?? '', sku: item(s.itemId)?.sku ?? '' }))
  const returnedByReceipt = new Map()
  for (const e of events) {
    if (e.type === 'return' && e.sourceId) returnedByReceipt.set(e.sourceId, (returnedByReceipt.get(e.sourceId) ?? 0) + e.qty)
  }
  const eligibleReceipts = events
    .filter(e => e.type === 'receive' && !reversedIds.has(e.id) && e.qty - (returnedByReceipt.get(e.id) ?? 0) > 0)
    .map(e => {
      const it = item(e.itemId)
      const ord = orders.find(o => o.id === e.orderId)
      const returned = returnedByReceipt.get(e.id) ?? 0
      const effectiveQty = e.qty - returned
      const effectiveValue = Math.round(e.amount * effectiveQty / e.qty)
      return {
        ...e,
        sku: it?.sku ?? '',
        itemName: it?.name ?? '',
        costing: it?.costing ?? 'standard',
        unit: it?.unit ?? 'each',
        effectiveQty,
        effectiveValue,
        poRef: ord ? 'PO-' + ord.id : ''
      }
    })
    .reverse()

  const activeShipments = shipments.filter(s => ['planned', 'packed'].includes(s.status)).length
  const transitCount = shipments.filter(s => s.status === 'dispatched').length
  const openClearing = sum(landedCosts, l => l.totalAmount - l.settled)
  const totalCapitalized = sum(landedCosts, l => l.capitalizedAmount)

  function shipmentRowsHtml() {
    const filtered = shipments.filter(s => match(s.shipmentNo, s.customer, s.carrier, s.tracking, s.proNumber, s.status))
    const headers = ['Shipment', 'Customer', 'Carrier & Service', 'Tracking / PRO', 'Load & Weight', '#Est. Freight', 'Status', '']
    const body = filtered.map(s => {
      const lines = shipmentLines.filter(l => l.shipmentId === s.id)
      const hus = handlingUnits.filter(h => h.shipmentId === s.id)
      const huItems = handlingUnitItems.filter(hi => hus.some(h => h.id === hi.huId))
      const summary = shipmentSummary(s, lines, hus, huItems)
      const [lbl, clr] = shipmentStatusBadges[s.status] ?? ['Planned', 'blue']
      const actions = []
      if (enabled && ['planned', 'packed'].includes(s.status)) {
        actions.push(btn('tm-pack', hus.length ? 'Repack HUs' : 'Pack HUs', s.id, '', s.shipmentNo))
        actions.push(btn('tm-dispatch', 'Dispatch', s.id, '', s.shipmentNo))
        actions.push(btn('tm-cancel', 'Cancel', s.id, '', s.shipmentNo))
      }
      if (enabled && s.status === 'dispatched') {
        actions.push(btn('tm-deliver', 'Deliver (POD)', s.id, '', s.shipmentNo))
      }
      actions.push(btn('tm-paper', 'BOL / Packing list', s.id, '', s.shipmentNo))
      return [
        btn('tm-paper', s.shipmentNo, s.id, 'link'),
        esc(s.customer),
        esc((s.carrier || 'Unassigned') + ' · ' + s.serviceLevel),
        esc([s.tracking, s.proNumber].filter(Boolean).join(' / ') || '—'),
        `${summary.totalQty} units · ${summary.packageCount} HUs · ${summary.totalWeight} lbs`,
        money(s.estimatedFreight),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#tm-ship-list').innerHTML = list('shipments', headers, body,
      'No outbound shipments planned yet. Use Plan shipment to load sales dispatches.')
    saveCsv([
      ['Record', 'Number', 'Party', 'TypeOrService', 'RefOrTracking', 'TotalOrFreightCents', 'OpenOrWeight', 'Status', 'Date'],
      ...filtered.map(s => ['Shipment', s.shipmentNo, s.customer, s.serviceLevel, s.tracking || s.proNumber, s.estimatedFreight, s.totalWeight, s.status, s.dispatchedAt || s.plannedShipDate]),
      ...landedCosts.map(l => ['LandedCost', l.voucherNo, l.carrier, l.costType, l.ref, l.totalAmount, l.totalAmount - l.settled, l.status, l.postingDate])
    ])
  }

  function huRowsHtml() {
    const body = []
    for (const h of [...handlingUnits].reverse()) {
      const shp = shipments.find(s => s.id === h.shipmentId)
      if (!shp) continue
      const contents = handlingUnitItems.filter(hi => hi.huId === h.id).map(hi => {
        const sl = shipmentLines.find(l => l.id === hi.shipmentLineId)
        const it = item(sl?.itemId)
        return `${it?.sku ?? 'Item'} × ${hi.qty}`
      }).join(', ')
      if (!match(h.huCode, shp.shipmentNo, h.packagingType, contents, h.sealNumber)) continue
      body.push([
        esc(h.huCode),
        btn('tm-paper', shp.shipmentNo, shp.id, 'link'),
        esc(h.packagingType),
        esc(contents || 'Nested container'),
        `${h.tareWeight} / ${h.grossWeight} lbs`,
        h.volume ? `${h.volume} cu ft` : '—',
        esc(h.sealNumber || '—')
      ])
    }
    document.querySelector('#tm-hu-list').innerHTML = list('handling units',
      ['Handling unit', 'Shipment', 'Type', 'Contents', 'Tare / Gross weight', 'Volume', 'Seal'], body,
      'No handling units packed yet.')
  }

  function landedRowsHtml() {
    const filtered = landedCosts.filter(l => match(l.voucherNo, l.carrier, l.ref, l.costType, l.basis, l.status))
    const headers = ['Voucher', 'Carrier & Ref', 'Charge / Basis', '#Total', '#Capitalized', '#PPV', '#Open Clearing', 'Status', '']
    const body = filtered.map(l => {
      const [lbl, clr] = landedStatusBadges[l.status] ?? ['Open', 'orange']
      const openBal = l.totalAmount - l.settled
      const actions = []
      if (enabled && openBal > 0) actions.push(btn('tm-settle', 'Settle', l.id, '', l.voucherNo))
      actions.push(btn('tm-landed-paper', 'Voucher', l.id, '', l.voucherNo))
      return [
        btn('tm-landed-paper', l.voucherNo, l.id, 'link'),
        esc(`${l.carrier} · ${l.ref}`),
        esc(`${l.costType} (${l.basis})`),
        money(l.totalAmount),
        money(l.capitalizedAmount),
        money(l.varianceAmount),
        money(openBal),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#tm-landed-list').innerHTML = list('landed cost vouchers', headers, body,
      'No landed cost vouchers posted yet.')
  }

  function render() {
    document.querySelector('#body').innerHTML =
      stats([
        ['Open shipments', activeShipments],
        ['In transit', transitCount],
        ['Freight clearing open', money(openClearing)],
        ['Capitalized landed cost', money(totalCapitalized)]
      ]) +
      `<section>
        <div class="bar">
          <div>
            <h2>Outbound Shipments, Handling Units &amp; Proof of Delivery</h2>
            <p class="empty">${openDispatches.length} unmanifested sales dispatch${openDispatches.length === 1 ? '' : 'es'} ready to manifest${enabled ? '' : ' · Transportation writes disabled in Company setup'}</p>
          </div>
          <div class="actions">
            ${search('shipments, carriers, tracking or landed costs')}
            ${enabled ? btn('tm-new-shipment', 'Plan shipment', '', 'primary') : ''}
          </div>
        </div>
        <div id="tm-ship-list"></div>
      </section>
      <section>
        <div class="bar"><h2>Handling Units &amp; Packaging Register</h2></div>
        <div id="tm-hu-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>Inbound Landed Costs &amp; Freight Clearing</h2>
          <div class="actions">
            ${enabled ? btn('tm-new-landed', 'Post landed cost', '', 'primary') : ''}
          </div>
        </div>
        <div id="tm-landed-list"></div>
      </section>`
    rows()
  }

  function rows() {
    shipmentRowsHtml()
    huRowsHtml()
    landedRowsHtml()
  }

  function openPaper(shipmentId) {
    const s = shipments.find(x => x.id === shipmentId)
    if (!s) return
    const lines = shipmentLines.filter(l => l.shipmentId === s.id)
    const hus = handlingUnits.filter(h => h.shipmentId === s.id)
    const huItems = handlingUnitItems.filter(hi => hus.some(h => h.id === hi.huId))
    const summary = shipmentSummary(s, lines, hus, huItems)
    const cust = customers.find(c => c.name.toLowerCase() === s.customer.toLowerCase())
    dialog('Bill of Lading & Packing List · ' + esc(s.shipmentNo), `<div class="proc-paper">
      <h2>Bill of Lading & Packing List · ${esc(s.shipmentNo)}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')}<br>
      <b>Customer:</b> ${esc(s.customer)}${cust?.address ? ' · ' + esc(cust.address) : ''}<br>
      <b>Carrier / Service:</b> ${esc(s.carrier || 'Unassigned')} (${esc(s.serviceLevel)}) · <b>Freight Terms:</b> ${esc(s.freightTerms)}${s.incoterms ? ' · <b>Incoterms:</b> ' + esc(s.incoterms) : ''}<br>
      <b>Route:</b> ${esc(s.shipFrom || bins[0]?.warehouse || 'Main warehouse')} → ${esc(s.shipTo || cust?.address || 'Customer destination')}<br>
      <b>Tracking / PRO / Trailer / Seal:</b> ${esc([s.tracking, s.proNumber, s.trailer, s.sealNumber].filter(Boolean).join(' · ') || '—')}<br>
      <b>Status:</b> ${esc(s.status)} · <b>Planned Ship:</b> ${esc(s.plannedShipDate || '—')}${s.dispatchedAt ? ' · <b>Dispatched:</b> ' + esc(s.dispatchedAt) : ''}${s.deliveredAt ? ' · <b>Delivered:</b> ' + esc(s.deliveredAt) + ' (Signed by ' + esc(s.podSigner) + ')' : ''}</p>
      <h3>Manifested Lines (${summary.totalQty} units)</h3>
      ${table(['Sales Dispatch', 'SKU', 'Item', '#Qty'], lines.map(l => {
        const it = item(l.itemId)
        return ['#' + l.shipEventId, esc(it?.sku ?? ''), esc(it?.name ?? ''), l.qty]
      }))}
      <h3>Handling Units (${summary.packageCount} top-level · ${summary.totalWeight} lbs gross · ${summary.totalVolume} cu ft)</h3>
      ${hus.length ? table(['HU Code', 'Type', 'Tare', 'Gross', 'Contents', 'Seal'], hus.map(h => {
        const cont = huItems.filter(hi => hi.huId === h.id).map(hi => {
          const sl = lines.find(l => l.id === hi.shipmentLineId)
          return `${item(sl?.itemId)?.sku ?? ''} × ${hi.qty}`
        }).join(', ')
        return [esc(h.huCode), esc(h.packagingType), `${h.tareWeight} lbs`, `${h.grossWeight} lbs`, esc(cont || 'Nested'), esc(h.sealNumber || '—')]
      })) : '<p class="empty">No handling units recorded yet.</p>'}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function openLandedPaper(landedId) {
    const l = landedCosts.find(x => x.id === landedId)
    if (!l) return
    const lLines = landedCostLines.filter(x => x.landedCostId === l.id)
    const lSettles = settlements.filter(x => x.landedCostId === l.id)
    dialog('Landed Cost Voucher · ' + esc(l.voucherNo), `<div class="proc-paper">
      <h2>Landed Cost Voucher · ${esc(l.voucherNo)}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')}<br>
      <b>Carrier / Broker:</b> ${esc(l.carrier)} · <b>Reference:</b> ${esc(l.ref)}<br>
      <b>Charge Type:</b> ${esc(l.costType)} · <b>Allocation Basis:</b> ${esc(l.basis)} · <b>Posting Date:</b> ${esc(l.postingDate)}<br>
      <b>Total:</b> ${money(l.totalAmount)} · <b>Capitalized to Stock:</b> ${money(l.capitalizedAmount)} · <b>Purchase Price Variance:</b> ${money(l.varianceAmount)} · <b>Settled:</b> ${money(l.settled)}</p>
      <h3>Receipt Apportionment</h3>
      ${table(['Receipt', 'SKU', 'Item', '#Qty', '#Receipt Value', '#Allocated', '#Capitalized', '#PPV'], lLines.map(x => {
        const it = item(x.itemId)
        return ['#' + x.receiptEventId, esc(it?.sku ?? ''), esc(it?.name ?? ''), x.receiptQty, money(x.receiptValue), money(x.allocatedAmount), money(x.capitalizedAmount), money(x.varianceAmount)]
      }))}
      <h3>Clearing Settlements</h3>
      ${lSettles.length ? table(['Date', 'Mode', 'Account / Supplier', 'Ref', '#Amount'], lSettles.map(s => [
        s.postingDate, esc(s.mode === 'ap' ? 'Carrier AP' : 'Bank'), esc(s.mode === 'ap' ? s.supplier : s.account), esc(s.ref || '—'), money(s.amount)
      ])) : '<p class="empty">Clearing balance remains open.</p>'}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function action(type, id) {
    if (!enabled && !['tm-paper', 'tm-landed-paper'].includes(type)) {
      return dialog('Module disabled', '<p>Enable the Transportation module in Company setup first.</p>' + btn('close', 'Close'))
    }

    if (type === 'tm-paper') return openPaper(id)
    if (type === 'tm-landed-paper') return openLandedPaper(id)

    if (type === 'tm-new-shipment') {
      if (!openDispatches.length) {
        return dialog('No open sales dispatches', '<p>Dispatch stock from a Sales order first, then assign it to a transport shipment here.</p>' + btn('close', 'Close'))
      }
      dialog('Plan outbound shipment', `<form data-type="tm-shipment">
        <div class="fields">
          ${input('shipmentNo', 'Shipment no. (optional auto)', '', false)}
          ${input('carrier', 'Carrier (optional)', '', false)}
          ${select('serviceLevel', 'Service level', serviceLevels.map(([v, l]) => option(v, l)).join(''))}
          ${select('freightTerms', 'Freight terms', freightTermsList.map(([v, l]) => option(v, l)).join(''))}
          ${input('incoterms', 'Incoterms (optional, e.g. FOB Origin)', '', false)}
          ${input('shipFrom', 'Ship from (optional)', bins[0]?.warehouse ?? '', false)}
          ${input('shipTo', 'Ship to address (optional)', '', false)}
          <label>Planned ship date<input type="date" required name="plannedShipDate" value="${today}"></label>
          ${number('estimatedFreight', 'Estimated freight ($)', 0, 0, 0.01)}
          ${input('tracking', 'Tracking / Waybill (optional)', '', false)}
          ${input('proNumber', 'PRO number (optional)', '', false)}
          ${input('trailer', 'Trailer / Container (optional)', '', false)}
          ${input('sealNumber', 'Seal number (optional)', '', false)}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <fieldset id="tm-ship-lines"><legend>Select sales dispatch lines (same customer)</legend>
          ${openDispatches.map(d => `<label><input type="checkbox" data-ship-event="${d.id}" data-customer="${esc(d.party)}"> #${d.id} · ${esc(d.party)} · ${esc(d.sku)} ${esc(d.itemName)} × ${d.qty}</label>`).join('')}
        </fieldset>
        <input type="hidden" name="customer" value="">
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Create shipment</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const refresh = () => {
        const picked = [...form.querySelectorAll('[data-ship-event]:checked')]
        const custs = [...new Set(picked.map(c => c.dataset.customer))]
        f.customer.value = custs[0] ?? ''
        if (!f.shipTo.value && custs.length === 1) {
          const matchCust = customers.find(c => c.name.toLowerCase() === custs[0].toLowerCase())
          if (matchCust?.address) f.shipTo.value = matchCust.address
        }
        const ok = picked.length > 0 && custs.length === 1
        form.querySelector('#preview').textContent = !picked.length
          ? 'Select one or more dispatch lines for the same customer.'
          : custs.length > 1
            ? 'Combine lines only from a single customer.'
            : `${picked.length} dispatch line(s) for ${custs[0]}`
        form.querySelector('.primary').disabled = !ok
      }
      form.selectedLines = () => [...form.querySelectorAll('[data-ship-event]:checked')].map(c => +c.dataset.shipEvent)
      form.querySelector('#tm-ship-lines').onchange = refresh
      refresh()
      f.carrier.focus()
      return
    }

    if (type === 'tm-pack') {
      const s = shipments.find(x => x.id === id)
      const lines = shipmentLines.filter(l => l.shipmentId === s.id)
      const existingHus = handlingUnits.filter(h => h.shipmentId === s.id)
      const nextCode = n => 'HU-' + String((handlingUnits.length ? Math.max(...handlingUnits.map(h => h.id)) : 0) + n).padStart(4, '0')
      const pkgHtml = (idx, prefillFirst) => `<fieldset data-hu-row="${idx}">
        <legend>Handling unit ${idx + 1}</legend>
        <div class="fields">
          ${input('huCode_' + idx, 'HU / SSCC code', nextCode(idx + 1))}
          ${select('pkg_' + idx, 'Packaging type', packagingTypes.map(([v, l]) => option(v, l)).join(''))}
          ${number('tare_' + idx, 'Tare weight (lbs)', 5, 0, 1)}
          ${number('gross_' + idx, 'Gross weight (lbs)', 50, 0, 1)}
          ${number('vol_' + idx, 'Volume (cu ft)', 0, 0, 1)}
          ${input('seal_' + idx, 'Seal (optional)', '', false)}
        </div>
        <div class="fields">
          ${lines.map(l => {
            const it = item(l.itemId)
            return `<label>${esc(it?.sku ?? 'Item')} ${esc(it?.name ?? '')} (Need ${l.qty})<input type="number" min="0" max="${l.qty}" step="1" data-hu-line="${idx}:${l.id}" value="${prefillFirst ? l.qty : 0}"></label>`
          }).join('')}
        </div>
      </fieldset>`
      dialog('Pack handling units · ' + esc(s.shipmentNo), `<form data-type="tm-pack">
        <input type="hidden" name="shipmentId" value="${s.id}">
        <p>${esc(s.customer)} · ${existingHus.length ? 'Repacking replaces the existing handling units for this shipment.' : 'Assign every manifested unit into one or more handling units.'}</p>
        <div id="tm-pack-list" class="stack">${pkgHtml(0, true)}</div>
        <div class="actions">${btn('tm-add-hu', 'Add handling unit')}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save handling units</button></div>
      </form>`)
      const form = document.querySelector('dialog form')
      const box = form.querySelector('#tm-pack-list')
      let count = 1
      form.querySelector('[data-do=tm-add-hu]').onclick = ev => {
        ev.preventDefault()
        box.insertAdjacentHTML('beforeend', pkgHtml(count++, false))
        refresh()
      }
      const refresh = () => {
        const totals = new Map(lines.map(l => [l.id, 0]))
        for (const el of box.querySelectorAll('[data-hu-line]')) {
          const [, lid] = el.dataset.huLine.split(':')
          totals.set(+lid, (totals.get(+lid) ?? 0) + Math.max(0, Math.round(Number(el.value || 0))))
        }
        const mismatched = lines.filter(l => totals.get(l.id) !== l.qty)
        form.querySelector('#preview').textContent = mismatched.length
          ? `Remaining qty mismatch on ${mismatched.length} line(s) — packed total must match manifested qty.`
          : `All ${lines.reduce((a, l) => a + l.qty, 0)} unit(s) packed across ${box.querySelectorAll('[data-hu-row]').length} handling unit(s).`
        form.querySelector('.primary').disabled = mismatched.length > 0
      }
      box.oninput = refresh
      form.packages = () => [...box.querySelectorAll('[data-hu-row]')].map(fs => {
        const idx = fs.dataset.huRow
        const itemRows = [...fs.querySelectorAll('[data-hu-line]')].flatMap(inp => {
          const [, lid] = inp.dataset.huLine.split(':')
          const q = Math.round(Number(inp.value || 0))
          return q > 0 ? [{ shipmentLineId: +lid, qty: q }] : []
        })
        return {
          huCode: fs.querySelector(`[name=huCode_${idx}]`).value,
          packagingType: fs.querySelector(`[name=pkg_${idx}]`).value,
          tareWeight: Math.round(Number(fs.querySelector(`[name=tare_${idx}]`).value || 0)),
          grossWeight: Math.round(Number(fs.querySelector(`[name=gross_${idx}]`).value || 0)),
          volume: Math.round(Number(fs.querySelector(`[name=vol_${idx}]`).value || 0)),
          sealNumber: fs.querySelector(`[name=seal_${idx}]`).value,
          items: itemRows
        }
      })
      refresh()
      return
    }

    if (type === 'tm-dispatch') {
      const s = shipments.find(x => x.id === id)
      dialog('Dispatch carrier · ' + esc(s.shipmentNo), `<form data-type="tm-dispatch">
        <input type="hidden" name="shipmentId" value="${s.id}">
        <p>${esc(s.customer)} · Current status: ${esc(s.status)}</p>
        <div class="fields">
          ${input('carrier', 'Carrier', s.carrier || '')}
          ${select('serviceLevel', 'Service level', serviceLevels.map(([v, l]) => option(v, l, v === s.serviceLevel)).join(''))}
          ${input('tracking', 'Tracking / Waybill (optional)', s.tracking, false)}
          ${input('proNumber', 'PRO number (optional)', s.proNumber, false)}
          ${input('trailer', 'Trailer / Container (optional)', s.trailer, false)}
          ${input('sealNumber', 'Seal number (optional)', s.sealNumber, false)}
          <label>Dispatch date<input type="date" required name="dispatchedDate" value="${today}" max="${today}"></label>
          ${input('notes', 'Dispatch notes (optional)', s.notes, false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm dispatch</button></div>
      </form>`)
      document.querySelector('dialog form [name=carrier]').focus()
      return
    }

    if (type === 'tm-deliver') {
      const s = shipments.find(x => x.id === id)
      dialog('Proof of delivery · ' + esc(s.shipmentNo), `<form data-type="tm-deliver">
        <input type="hidden" name="shipmentId" value="${s.id}">
        <p>${esc(s.customer)} · Carrier: ${esc(s.carrier)} · Dispatched ${esc(s.dispatchedAt)}</p>
        <div class="fields">
          <label>Delivery date<input type="date" required name="deliveredDate" value="${today}" min="${s.dispatchedAt}" max="${today}"></label>
          ${input('podSigner', 'Signed by (POD)')}
          ${input('podNotes', 'POD condition / notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm delivery</button></div>
      </form>`)
      document.querySelector('dialog form [name=podSigner]').focus()
      return
    }

    if (type === 'tm-cancel') {
      const s = shipments.find(x => x.id === id)
      dialog('Cancel shipment · ' + esc(s.shipmentNo), `<form data-type="tm-cancel">
        <input type="hidden" name="shipmentId" value="${s.id}">
        <p>Cancel shipment ${esc(s.shipmentNo)} for ${esc(s.customer)} and release its sales dispatch lines.</p>
        <div class="fields">${input('reason', 'Cancellation reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Cancel shipment</button></div>
      </form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'tm-new-landed') {
      if (!eligibleReceipts.length) {
        return dialog('No stock receipts', '<p>Receive inventory against a purchase order before apportioning landed freight or customs charges.</p>' + btn('close', 'Close'))
      }
      dialog('Post landed cost voucher', `<form data-type="tm-landed">
        <div class="fields">
          <label>Carrier / Broker<input required name="carrier" list="tm-suppliers"></label>
          ${input('ref', 'Waybill / Customs ref')}
          ${select('costType', 'Charge type', costTypes.map(([v, l]) => option(v, l)).join(''))}
          ${select('basis', 'Allocation basis', allocationBases.map(([v, l]) => option(v, l)).join(''))}
          ${dollars('totalAmount', 'Total charge ($)')}
          <label>Posting date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
          ${input('department', 'Department (optional)', '', false)}
          ${input('project', 'Project (optional)', '', false)}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <datalist id="tm-suppliers">${suppliers.map(s => option(s.name, s.name)).join('')}</datalist>
        <fieldset id="tm-landed-lines"><legend>Select stock receipts to apportion</legend>
          ${eligibleReceipts.map((r, i) => `<div class="fields proc-line">
            <label><input type="checkbox" data-lc-check="${i}" ${i === 0 ? 'checked' : ''}> #${r.id} · ${esc(r.poRef)} · ${esc(r.sku)} ${esc(r.itemName)} · ${r.effectiveQty} ${esc(r.unit)} (${money(r.effectiveValue)} · ${esc(r.costing)})</label>
            <input type="number" min="0" step="1" data-lc-weight="${i}" value="${r.effectiveQty}" aria-label="Weight for receipt #${r.id}">
          </div>`).join('')}
        </fieldset>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post landed cost</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const refresh = () => {
        const chosen = form.landedLines()
        const cents = Math.round(Number(f.totalAmount.value || 0) * 100)
        if (!chosen.length || !(cents > 0)) {
          form.querySelector('#preview').textContent = 'Enter a positive charge and select at least one stock receipt.'
          form.querySelector('.primary').disabled = true
          return
        }
        try {
          const split = allocateLandedCost(cents, f.basis.value, chosen.map(c => {
            const rec = eligibleReceipts.find(r => r.id === c.receiptEventId)
            return { ...c, qty: rec.effectiveQty, receiptValue: rec.effectiveValue, weightUsed: c.weight }
          }))
          form.querySelector('#preview').textContent = `Apportioned ${money(cents)} across ${split.length} receipt(s): ` +
            split.map(s => `#${s.receiptEventId} → ${money(s.allocatedAmount)}`).join(', ')
          form.querySelector('.primary').disabled = false
        } catch (err) {
          form.querySelector('#preview').textContent = err.message
          form.querySelector('.primary').disabled = true
        }
      }
      form.landedLines = () => [...form.querySelectorAll('[data-lc-check]:checked')].map(cb => {
        const idx = +cb.dataset.lcCheck
        const rec = eligibleReceipts[idx]
        const weight = Math.max(0, Math.round(Number(form.querySelector(`[data-lc-weight="${idx}"]`).value || 0)))
        return { receiptEventId: rec.id, weight }
      })
      form.oninput = form.onchange = refresh
      refresh()
      f.carrier.focus()
      return
    }

    if (type === 'tm-settle') {
      const l = landedCosts.find(x => x.id === id)
      const openBal = l.totalAmount - l.settled
      dialog('Settle freight clearing · ' + esc(l.voucherNo), `<form data-type="tm-settle">
        <input type="hidden" name="landedCostId" value="${l.id}">
        <p>${esc(l.carrier)} · ${esc(l.ref)} · Open clearing balance <b>${money(openBal)}</b></p>
        <div class="fields">
          ${select('mode', 'Settlement method', option('bank', 'Pay directly from bank account') + option('ap', 'Record carrier bill on Accounts payable'))}
          ${select('bankAccount', 'Bank account', bankAccts.map(a => option(a.name, a.name, a.name === 'Cash')).join(''))}
          ${input('supplier', 'Carrier supplier', l.carrier, false)}
          ${input('ref', 'Carrier invoice reference', l.ref, false)}
          ${number('terms', 'Payment terms (days)', 0, 0, 1)}
          ${dollars('amount', 'Settlement amount ($)', (openBal / 100).toFixed(2))}
          <label>Posting date<input type="date" required name="postingDate" value="${today}" min="${l.postingDate}" max="${today}"></label>
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post settlement</button></div>
      </form>`)
      const form = document.querySelector('dialog form'), f = form.elements
      const syncMode = () => {
        const isAp = f.mode.value === 'ap'
        f.bankAccount.closest('label').hidden = isAp
        f.supplier.closest('label').hidden = !isAp
        f.ref.closest('label').hidden = !isAp
        f.terms.closest('label').hidden = !isAp
        f.supplier.required = isAp
        f.ref.required = isAp
        form.querySelector('#preview').textContent = isAp
          ? 'Debits Freight & duty clearing and creates an open carrier bill in Supplier bills.'
          : 'Debits Freight & duty clearing and pays directly from ' + f.bankAccount.value + '.'
      }
      f.mode.onchange = f.bankAccount.onchange = syncMode
      f.amount.max = (openBal / 100).toFixed(2)
      syncMode()
      f.amount.focus()
    }
  }

  return { render, rows, action }
}
