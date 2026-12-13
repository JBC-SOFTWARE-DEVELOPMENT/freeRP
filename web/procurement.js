import { bindUnits, conversion, unitOptions } from './units.js'

const dayMs = 86400000
const pad = id => String(id).padStart(4, '0')
const poCode = id => 'PO-M' + pad(id)
const bpoCode = id => 'BPO-' + pad(id)

export const procurementLabels = {
  revisePO: 'PO revision',
  confirmPO: 'Supplier confirmation',
  holdPO: 'PO hold',
  blanket: 'Blanket PO',
  releaseBlanket: 'Blanket release'
}

export function supplierPerformance(documents, events, today = new Date().toISOString().slice(0, 10)) {
  const lastDelivery = new Map()
  for (const event of events) {
    if (event.type !== 'receive' || event.reversed) continue
    const day = event.postingDate
    if (day > (lastDelivery.get(event.orderId) || '')) lastDelivery.set(event.orderId, day)
  }
  const suppliers = new Map()
  for (const p of documents) {
    if (!p.promised) continue
    const key = p.supplier.toLowerCase()
    if (!suppliers.has(key)) suppliers.set(key, { supplier: p.supplier, onTime: 0, late: 0, overdue: 0, returns: 0 })
    const s = suppliers.get(key)
    for (const row of p.rows) {
      s.returns += row.returned
      if (row.open && p.promised < today) s.overdue++
      if (row.open || row.cancelled || !lastDelivery.has(row.id)) continue
      if (lastDelivery.get(row.id) <= p.promised) s.onTime++
      else s.late++
    }
  }
  return [...suppliers.values()]
}

export function demandPlan(items, events, now = Date.now(), bufferDays = 7) {
  const recent = new Map()
  const unshipped = new Set(events.filter(e => e.type === 'unship').map(e => e.sourceId))
  const invoices = new Map(events.filter(e => e.type === 'invoice').map(e => [e.id, e.sourceId]))
  const returns = new Map()
  for (const e of events) {
    if (e.type !== 'credit') continue
    const id = invoices.get(e.sourceId)
    returns.set(id, (returns.get(id) ?? 0) + e.qty)
  }
  for (const e of events) {
    if (e.reversed || unshipped.has(e.id) || !['sale', 'issue', 'ship'].includes(e.type)) continue
    const age = now - Date.parse(e.postingDate)
    if (age < 0 || age >= 30 * dayMs) continue
    recent.set(e.itemId, (recent.get(e.itemId) ?? 0) + e.qty - e.returned - (returns.get(e.id) ?? 0))
  }
  return items.map(i => {
    const used = recent.get(i.id) ?? 0
    const demand = Math.ceil(used * i.leadDays / 30)
    const safety = Math.ceil(used * bufferDays / 30)
    const gap = Math.max(0, demand + safety - i.available - i.onOrder)
    return { item: i, used, demand, safety, buy: Math.ceil(gap / i.pack) * i.pack }
  }).filter(r => r.used).sort((a, b) => b.buy - a.buy)
}

function latestByKey(rows, key = 'purchaseId') {
  const map = new Map()
  for (const row of rows) {
    const prev = map.get(row[key])
    if (!prev || row.id > prev.id) map.set(row[key], row)
  }
  return map
}

export function procurement({
  data, entityId, items, orders, directory = [], btn, badge = (l, c) => `<span class="badge ${c}">${l}</span>`,
  stats = e => `<section class="stats">${e.map(([k, v]) => `<div><h2>${k}</h2><strong>${v}</strong></div>`).join('')}</section>`,
  number = (n, l, v = 1, m = 1, s = 1) => `<label>${l}<input name="${n}" type="number" required min="${m}" step="${s}" value="${v}"></label>`,
  input = (n, l, v = '', r = true) => `<label>${l}<input name="${n}" ${r ? 'required' : ''} value="${esc(v)}"></label>`,
  select = (n, l, c) => `<label>${l}<select name="${n}">${c}</select></label>`,
  sum = (rows, fn) => rows.reduce((a, r) => a + fn(r), 0),
  esc, money, table, list, dialog, option, po
}) {
  const scoped = r => r.entityId === entityId
  const today = new Date().toISOString().slice(0, 10)
  const item = id => items.find(i => i.id === id)
  const supplierContact = name => directory.find(c => c.kind === 'supplier' && c.name.toLowerCase() === name.toLowerCase())
  const quotes = data.quotes.filter(scoped).reverse()
  const events = data.events.filter(scoped)
  const billByOrder = new Map(data.bills.filter(b => b.entityId === entityId && !b.voided).map(b => [b.orderId, b]))

  const latestAck = latestByKey(data.poConfirmations ?? [])
  const latestHold = latestByKey(data.poHolds ?? [])
  const revisionsByPo = new Map()
  for (const r of data.poRevisions ?? []) {
    if (!revisionsByPo.has(r.purchaseId)) revisionsByPo.set(r.purchaseId, [])
    revisionsByPo.get(r.purchaseId).push(r)
  }
  const lineRevsByRev = new Map()
  for (const lr of data.poLineRevisions ?? []) {
    if (!lineRevsByRev.has(lr.revisionId)) lineRevsByRev.set(lr.revisionId, [])
    lineRevsByRev.get(lr.revisionId).push(lr)
  }
  const releaseByPo = new Map((data.blanketReleases ?? []).map(r => [r.purchaseId, r]))
  const releasesByBlanket = new Map()
  for (const r of data.blanketReleases ?? []) {
    if (!releasesByBlanket.has(r.blanketId)) releasesByBlanket.set(r.blanketId, [])
    releasesByBlanket.get(r.blanketId).push(r)
  }
  const releaseLinesByRelease = new Map()
  for (const rl of data.blanketReleaseLines ?? []) {
    if (!releaseLinesByRelease.has(rl.releaseId)) releaseLinesByRelease.set(rl.releaseId, [])
    releaseLinesByRelease.get(rl.releaseId).push(rl)
  }
  const blanketLinesByBlanket = new Map()
  for (const bl of data.blanketLines ?? []) {
    if (!blanketLinesByBlanket.has(bl.blanketId)) blanketLinesByBlanket.set(bl.blanketId, [])
    blanketLinesByBlanket.get(bl.blanketId).push(bl)
  }

  const docs = data.purchaseOrders.filter(scoped).reverse().map(doc => {
    const rows = doc.lines.map(id => orders.find(o => o.id === id)).filter(Boolean)
    const open = sum(rows, r => r.open)
    const unbilled = sum(rows, r => r.unbilled)
    const subtotal = sum(rows, r => r.qty * r.cost)
    const ack = latestAck.get(doc.id)
    const hold = latestHold.get(doc.id)
    const onHold = hold?.action === 'hold'
    const slipped = Boolean(ack && ack.confirmedDate > doc.promised)
    const revs = revisionsByPo.get(doc.id) ?? []
    const blanketRelease = releaseByPo.get(doc.id)
    return {
      ...doc, rows, open, unbilled, subtotal, ack, hold, onHold, slipped, revs, blanketRelease
    }
  })

  const blankets = (data.blankets ?? []).filter(scoped).reverse().map(b => {
    const lines = blanketLinesByBlanket.get(b.id) ?? []
    const releases = releasesByBlanket.get(b.id) ?? []
    const releasedAmount = sum(releases, r => sum(releaseLinesByRelease.get(r.id) ?? [], l => l.qty * l.cost))
    return { ...b, lines, releases, releasedAmount, remainingAmount: Math.max(0, b.maxAmount - releasedAmount) }
  })

  function poStatus(p) {
    if (p.open === 0 && p.rows.some(r => r.cancelled || r.returned)) return badge('Closed', 'blue')
    if (p.open === 0) return badge('Complete', 'green')
    if (p.onHold) return badge('On hold' + (p.hold?.code ? ' · ' + esc(p.hold.code) : ''), 'orange')
    if (p.slipped) return badge('Slipped · ' + esc(p.ack.confirmedDate), 'orange')
    if (p.ack) return badge('Confirmed · ' + esc(p.ack.confirmedDate), 'green')
    return badge('Awaiting ACK', 'blue')
  }

  const scores = supplierPerformance(docs, events)
  const openPos = docs.filter(p => p.open > 0)
  const awaitingAck = openPos.filter(p => !p.ack).length
  const heldPos = openPos.filter(p => p.onHold).length
  const activeBlankets = blankets.filter(b => b.status === 'open').length

  const poRows = docs.map(p => {
    const actions = []
    if (p.open > 0) {
      actions.push(btn('proc-confirm', p.ack ? 'Update ACK' : 'Confirm ACK', p.id, '', poCode(p.id)))
      actions.push(btn('proc-revise', 'Revise', p.id, '', poCode(p.id)))
      actions.push(btn('proc-hold', p.onHold ? 'Release hold' : 'Hold', p.id, '', poCode(p.id)))
    }
    if (p.unbilled > 0) actions.push(btn('proc-match', 'Match invoice', p.id, '', poCode(p.id)))
    actions.push(btn('proc-preview', 'Preview', p.id, '', poCode(p.id)))
    const meta = [
      p.blanketRelease ? 'Call-off · ' + bpoCode(p.blanketRelease.blanketId) : '',
      p.deliveryTerms || ''
    ].filter(Boolean).join(' · ')
    return [
      btn('proc-preview', poCode(p.id), p.id, 'link') + (meta ? '<small>' + esc(meta) + '</small>' : ''),
      esc(p.supplier),
      p.terms != null ? 'Net ' + p.terms : 'Default',
      esc(p.promised) + (p.ack ? '<small>ACK ' + esc(p.ack.confirmedDate) + '</small>' : ''),
      'Rev ' + (p.revision ?? 0),
      p.open,
      money(p.subtotal + (p.freight ?? 0)),
      poStatus(p),
      actions.join('')
    ]
  })

  const blanketRows = blankets.map(b => {
    const canRelease = b.status === 'open' && b.remainingAmount > 0 && b.lines.some(l => l.releasedQty < l.agreedQty)
    const itemSummary = b.lines.map(l => `${item(l.itemId)?.sku ?? l.itemId}: ${l.releasedQty}/${l.agreedQty}`).join(', ')
    return [
      bpoCode(b.id),
      esc(b.supplier),
      esc(b.startDate + ' → ' + b.endDate),
      money(b.maxAmount),
      money(b.releasedAmount),
      money(b.remainingAmount),
      b.lines.length + ' items<small>' + esc(itemSummary) + '</small>',
      badge(b.status === 'open' ? 'Open' : 'Closed', b.status === 'open' ? 'green' : 'blue'),
      canRelease ? btn('proc-release', 'Release call-off', b.id, '', bpoCode(b.id) + ' · ' + b.supplier) : ''
    ]
  })

  const panel = stats([
    ['Open POs', openPos.length],
    ['Awaiting ACK', awaitingAck],
    ['On hold', (heldPos ? '<i class="amber"></i>' : '') + heldPos],
    ['Active blankets', activeBlankets]
  ]) + `
    <section><div class="bar"><h2>Purchase orders</h2><div>${btn('proc-new', 'New purchase order', '', 'primary')}${btn('proc-blanket', 'New blanket PO')}${btn('proc-quote', 'Add quote')}</div></div>
      ${list('purchase orders', ['PO', 'Supplier', 'Terms', 'Promised / ACK', 'Revision', '#Open', '#Total', 'Status', ''], poRows, 'Create a purchase order to order one or more items from the same supplier.')}
    </section>
    <section><div class="bar"><h2>Blanket purchase agreements</h2>${btn('proc-blanket', 'New blanket PO')}</div>
      ${list('blanket agreements', ['Agreement', 'Supplier', 'Effective', '#Agreed', '#Released', '#Remaining', 'Items', 'Status', ''], blanketRows, 'Use a blanket agreement to lock contract pricing across recurring call-offs.')}
    </section>
    <section><div class="bar"><h2>Supplier delivery</h2></div>
      ${list('supplier delivery', ['Supplier', '#On time', '#Late receipts', '#Overdue open', '#With returns'],
        scores.map(s => [esc(s.supplier), s.onTime, s.late, s.overdue, s.returns]),
        'Complete or follow up purchase orders to track supplier delivery.')}
      <details><summary>Supplier quotes (${quotes.length})</summary>
        ${list('supplier quotes', ['Item', 'Supplier', '#Unit cost', '#Lead days'], quotes.map(q => {
          const product = item(q.itemId)
          return [esc(product.sku + ' · ' + product.name), esc(q.supplier), money(q.cost), q.leadDays]
        }), 'Add a supplier quote to lock an order price.')}
      </details></section>
    <section><div class="bar"><h2>Reorder forecast</h2><label class="inline">Safety buffer (days)
      <input id="buffer" type="number" min="0" max="90" value="7"></label></div><div id="forecast"></div></section>`

  function forecast() {
    const buffer = Math.min(90, Math.max(0, Number(document.querySelector('#buffer')?.value ?? 7) || 0))
    const rows = demandPlan(items, events, Date.now(), buffer).map(row => [
      esc(row.item.sku + ' · ' + row.item.name), row.used, row.item.available, row.item.onOrder,
      row.demand, row.safety, row.buy ? `<b>${row.buy}</b>` : 0, row.buy ? btn('proc-new', 'Order', row.item.id) : ''
    ])
    document.querySelector('#forecast').innerHTML = list('reorder forecast', ['Item', '#30-day use', '#Free', '#Inbound', '#Lead need', '#Safety', '#Suggested', ''], rows)
  }

  function addLine(itemId, box, addButton, onUpdate, allowBlank = false) {
    const row = document.createElement('div')
    row.className = 'fields proc-line'
    row.innerHTML = `<label>Item<select name="itemId">${items.map(i => option(i.id, i.sku + ' · ' + i.name + ' (' + i.supplier + ')', i.id === itemId)).join('')}</select></label>
      <label>Quantity<input name="qty" type="number" required min="1" value="1"></label>
      <label>Quantity entered in<select name="quantityUnit"></select></label>
      <label>Quote<select name="quoteId"></select></label>
      ${box.children.length ? '<button type="button" class="remove">Remove</button>' : ''}`
    box.append(row)
    const productSelect = row.querySelector('[name=itemId]')
    const quoteSelect = row.querySelector('[name=quoteId]')
    const unitSelect = row.querySelector('[name=quantityUnit]')
    const qtyInput = row.querySelector('[name=qty]')
    function syncQuotes(initial) {
      const product = item(Number(productSelect.value))
      const matches = quotes.filter(q => q.itemId === product.id)
      quoteSelect.innerHTML = option('', 'Catalog price · ' + money(product.cost) + ' (' + product.supplier + ')') +
        matches.map(q => option(q.id, q.supplier + ' · ' + money(q.cost) + ' (' + q.leadDays + 'd)')).join('')
      unitSelect.innerHTML = unitOptions(product, option)
      unitSelect.closest('label').hidden = unitSelect.length === 1
      if (initial) qtyInput.value = product.suggested || product.pack
      onUpdate()
    }
    productSelect.onchange = () => syncQuotes(true)
    unitSelect.onchange = () => {
      const product = item(Number(productSelect.value))
      qtyInput.step = conversion(product, unitSelect.value).step
      onUpdate()
    }
    quoteSelect.onchange = onUpdate
    qtyInput.oninput = onUpdate
    row.querySelector('.remove')?.addEventListener('click', () => { row.remove(); onUpdate(); addButton.focus() })
    syncQuotes(true)
  }

  function wireTermsAuto(form, getSupplier) {
    const termsInput = form.elements.terms
    if (!termsInput) return
    termsInput.oninput = () => { termsInput.dataset.edited = '1' }
    return () => {
      if (termsInput.dataset.edited) return
      const contact = supplierContact(getSupplier())
      termsInput.value = contact ? String(contact.terms) : ''
    }
  }

  function matchInvoice(id) {
    const doc = docs.find(d => d.id === id)
    if (!doc) return
    const unbilled = doc.rows.filter(r => r.unbilled)
    if (!unbilled.length) return dialog('Nothing to bill', '<p>Receive units before matching an invoice.</p>')
    const lines = unbilled.map(r => {
      const product = item(r.itemId)
      return `<div class="fields proc-match-line"><input type="hidden" name="orderId" value="${r.id}">
        <span><b>${esc(po(r.id))}</b><small>${esc(product.sku + ' · ' + product.name + ' · ' + r.unbilled + ' unbilled')}</small></span>
        <label>Bill qty<input name="qty" type="number" min="0" max="${r.unbilled}" value="${r.unbilled}"></label>
        <label>Unit cost ($)<input name="cost" type="number" min="0.01" step="0.01" value="${(r.cost / 100).toFixed(2)}"></label></div>`
    }).join('')
    dialog('Match supplier invoice', `<form data-type="proc-match"><input type="hidden" name="purchaseId" value="${id}">
      <p>${poCode(id)} · ${esc(doc.supplier)}. Selected lines must match the PO unit cost and cannot repeat an invoice number.</p>
      <div class="fields"><label>Invoice reference<input name="ref" required></label>
        <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" value="${doc.terms ?? ''}"></label>
        <label>Person (optional)<input name="person"></label></div>
      <div class="stack">${lines}</div><p id="preview" aria-live="polite"></p><p role="alert"></p>
      <div class="actions">${btn('close', 'Cancel')}<button class="primary">Match invoice</button></div></form>`)
    const form = document.querySelector('dialog form')
    const preview = () => {
      const rows = [...form.querySelectorAll('.proc-match-line')].map(line => ({
        qty: Number(line.querySelector('[name=qty]').value),
        cost: Math.round(Number(line.querySelector('[name=cost]').value) * 100)
      }))
      const total = rows.reduce((s, r) => s + r.qty * r.cost, 0)
      form.querySelector('#preview').textContent = `Selected lines total ${money(total)}.`
    }
    form.oninput = preview
    preview()
  }

  function previewDocument(id) {
    const p = docs.find(d => d.id === id)
    if (!p) return
    const contact = supplierContact(p.supplier)
    const holds = (data.poHolds ?? []).filter(h => h.purchaseId === id)
    const confirms = (data.poConfirmations ?? []).filter(c => c.purchaseId === id)
    const revHtml = p.revs.length
      ? table(['Rev', 'Promised', 'Terms', 'Freight', 'Reason', 'Signed in as', 'Recorded'],
        p.revs.map(r => {
          const lineNotes = (lineRevsByRev.get(r.id) ?? []).map(lr => `#${lr.orderId}: qty ${lr.oldQty}→${lr.newQty}, cost ${money(lr.oldCost)}→${money(lr.newCost)}`).join('; ')
          return [
            'Rev ' + r.revision,
            esc(r.promised),
            r.terms != null ? 'Net ' + r.terms : 'Default',
            money(r.freight),
            esc(r.reason) + (lineNotes ? '<small>' + esc(lineNotes) + '</small>' : ''),
            esc(r.operator || p.buyer || '—'),
            new Date(r.created).toLocaleDateString()
          ]
        }))
      : ''
    const docBody = `<div class="paper">
      <div class="bar"><div><strong>${poCode(id)} · Revision ${p.revision ?? 0}</strong>${p.blanketRelease ? ' <span class="badge blue">Call-off · ' + bpoCode(p.blanketRelease.blanketId) + '</span>' : ''}
        <p>${esc(p.supplier)}${contact ? '<small>' + esc([contact.contact, contact.phone, contact.email, contact.address].filter(Boolean).join(' · ')) + '</small>' : ''}</p></div>
        <div>${poStatus(p)}<p><small>Promised ${esc(p.promised)}${p.ack ? ' · Confirmed ' + esc(p.ack.confirmedDate) + (p.ack.vendorRef ? ' (' + esc(p.ack.vendorRef) + ')' : '') : ''}</small></p></div></div>
      <p>${esc([
        p.terms != null ? 'Payment terms: Net ' + p.terms + ' days' : 'Payment terms: Supplier default',
        p.deliveryTerms ? 'Delivery: ' + p.deliveryTerms : '',
        p.shipTo ? 'Ship to: ' + p.shipTo : '',
        p.buyer ? 'Buyer: ' + p.buyer : ''
      ].filter(Boolean).join(' · '))}</p>
      ${p.notes ? '<p>Notes: ' + esc(p.notes) + '</p>' : ''}
      ${p.onHold ? '<p class="badge orange">On hold: ' + esc([p.hold.code, p.hold.reason].filter(Boolean).join(' · ')) + '</p>' : ''}
      ${table(['Line', 'SKU / Item', '#Ordered', '#Open', '#Unit cost', '#Line total', 'Billed'],
        p.rows.map(o => {
          const i = item(o.itemId)
          const b = billByOrder.get(o.id)
          return ['#' + o.id, esc((i?.sku ?? '') + ' · ' + o.description), o.qty, o.open, money(o.cost), money(o.qty * o.cost), b ? esc(b.ref) : '—']
        }))}
      <p><b>Subtotal:</b> ${money(p.subtotal)} · <b>Est. freight:</b> ${money(p.freight ?? 0)} · <b>Order total:</b> ${money(p.subtotal + (p.freight ?? 0))}</p>
      ${revHtml ? '<h3>Revision history</h3>' + revHtml : ''}
      ${confirms.length ? '<details><summary>Supplier confirmations (' + confirms.length + ')</summary>' +
        table(['Confirmed delivery', 'Supplier ref', 'Notes', 'Signed in as'],
          confirms.map(c => [esc(c.confirmedDate), esc(c.vendorRef || '—'), esc(c.notes || '—'), esc(c.operator || '—')])) + '</details>' : ''}
      ${holds.length ? '<details><summary>Hold log (' + holds.length + ')</summary>' +
        table(['Action', 'Code', 'Reason', 'Signed in as'],
          holds.map(h => [esc(h.action), esc(h.code || '—'), esc(h.reason), esc(h.operator || '—')])) + '</details>' : ''}
    </div>
    <div class="actions">${btn('close', 'Close')}<button type="button" class="primary" data-do="print-sale">Print PO</button></div>`
    dialog(`${poCode(id)} · Purchase order`, docBody)
  }

  function action(kind, id) {
    const defaultItem = items.find(i => i.id === id)?.id ?? items[0]?.id
    if (kind === 'proc-match') return matchInvoice(id)
    if (kind === 'proc-preview') return previewDocument(id)

    if (kind === 'proc-quote') {
      if (!items.length) return dialog('Add an item first', '<p>Create an inventory item before recording a supplier quote.</p>')
      return dialog('Add supplier quote', `<form data-type="proc-quote"><div class="fields">
        <label>Item<select name="itemId">${items.map(i => option(i.id, i.sku + ' · ' + i.name, i.id === defaultItem)).join('')}</select></label>
        <label>Supplier<input name="supplier" required></label>
        <label>Quoted unit cost ($)<input name="cost" type="number" min="0.01" step="0.01" required></label>
        <label>Lead days<input name="leadDays" type="number" min="0" max="3650" required value="7"></label></div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save quote</button></div></form>`)
    }

    if (kind === 'proc-confirm') {
      const p = docs.find(d => d.id === id)
      if (!p) return
      return dialog(`Confirm ${poCode(id)}`, `<form data-type="proc-confirm">
        <input type="hidden" name="purchaseId" value="${id}">
        <p>${esc(p.supplier)} · Promised ${esc(p.promised)}. Record the supplier's confirmed delivery date so MRP alerts update automatically.</p>
        <div class="fields">
          <label>Confirmed delivery date<input type="date" name="confirmedDate" required value="${p.ack?.confirmedDate ?? p.promised}"></label>
          ${input('vendorRef', 'Supplier ACK reference (optional)', p.ack?.vendorRef ?? '', false)}
          ${input('notes', 'Confirmation notes (optional)', '', false)}
        </div><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save confirmation</button></div></form>`)
    }

    if (kind === 'proc-hold') {
      const p = docs.find(d => d.id === id)
      if (!p) return
      const nextAction = p.onHold ? 'release' : 'hold'
      const codes = ['price', 'quality', 'budget', 'compliance', 'other'].map(c => option(c, c[0].toUpperCase() + c.slice(1))).join('')
      return dialog(`${p.onHold ? 'Release hold on' : 'Hold'} ${poCode(id)}`, `<form data-type="proc-hold">
        <input type="hidden" name="purchaseId" value="${id}">
        <input type="hidden" name="action" value="${nextAction}">
        <p>${p.onHold ? 'Releasing the hold allows warehouse receipts again.' : 'Putting a PO on hold blocks new receipts until released.'}</p>
        <div class="fields">
          ${select('code', 'Hold code', codes)}
          ${input('reason', nextAction === 'hold' ? 'Reason for hold' : 'Reason for release')}
        </div><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">${p.onHold ? 'Release hold' : 'Place on hold'}</button></div></form>`)
    }

    if (kind === 'proc-revise') {
      const p = docs.find(d => d.id === id)
      if (!p) return
      const lineRows = p.rows.map(o => {
        const i = item(o.itemId)
        const minQty = Math.max(1, o.received + o.cancelled)
        const lockedCost = o.received > 0 || billByOrder.has(o.id)
        return `<div class="fields proc-rev-line">
          <input type="hidden" name="orderId" value="${o.id}">
          <span><b>#${o.id} · ${esc(i?.sku ?? '')}</b><small>${esc(o.description)} · ${o.received} rec, ${o.cancelled} canc</small></span>
          <label>Order qty<input name="qty" type="number" required min="${minQty}" max="1000000" value="${o.qty}"></label>
          <label>Unit cost ($)<input name="cost" type="number" required min="0.01" step="0.01" value="${(o.cost / 100).toFixed(2)}" ${lockedCost ? 'disabled title="Unit cost locked after receipt or bill"' : ''}></label>
        </div>`
      }).join('')
      return dialog(`Revise ${poCode(id)} (Rev ${(p.revision ?? 0) + 1})`, `<form data-type="proc-revise">
        <input type="hidden" name="purchaseId" value="${id}">
        <p>${esc(p.supplier)} · Original baseline and prior revisions stay in the audit trail.</p>
        <div class="fields">
          <label>Promised date<input name="promised" type="date" required value="${esc(p.promised)}"></label>
          <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" value="${p.terms ?? ''}"></label>
          <label>Est. freight ($)<input name="freight" type="number" min="0" step="0.01" value="${((p.freight ?? 0) / 100).toFixed(2)}"></label>
          ${input('deliveryTerms', 'Delivery terms', p.deliveryTerms ?? '', false)}
          ${input('shipTo', 'Ship-to', p.shipTo ?? '', false)}
          ${input('notes', 'Order notes', p.notes ?? '', false)}
          ${input('reason', 'Reason for change order')}
        </div>
        <div class="stack">${lineRows}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save revision</button></div></form>`)
    }

    if (kind === 'proc-blanket') {
      if (!items.length) return dialog('Add an item first', '<p>Create an inventory item before creating a blanket PO.</p>')
      const suppliers = [...new Set([...directory.filter(c => c.kind === 'supplier').map(c => c.name), ...items.map(i => i.supplier)])]
      const endDefault = new Date(Date.now() + 180 * dayMs).toISOString().slice(0, 10)
      dialog('New blanket purchase agreement', `<form data-type="proc-blanket">
        <p>Lock contract pricing and agreed limits for recurring call-off purchase orders.</p>
        <div class="fields">
          <label>Supplier<input name="supplier" required list="blanket-suppliers" value="${esc(items[0]?.supplier ?? '')}"></label>
          <datalist id="blanket-suppliers">${suppliers.map(s => option(s, s)).join('')}</datalist>
          <label>Start date<input name="startDate" type="date" required value="${today}"></label>
          <label>End date<input name="endDate" type="date" required value="${endDefault}"></label>
          <label>Maximum value ($)<input name="maxAmount" type="number" required min="0.01" step="0.01" value="5000.00"></label>
          <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" placeholder="Supplier default"></label>
          ${input('deliveryTerms', 'Delivery terms (optional)', '', false)}
          ${input('shipTo', 'Ship-to (optional)', '', false)}
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <div id="blanket-lines"></div>
        <p><button type="button" id="add-blanket-line">Add item line</button></p>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save agreement</button></div></form>`)
      const form = document.querySelector('dialog form')
      const box = form.querySelector('#blanket-lines')
      const addBtn = form.querySelector('#add-blanket-line')
      const syncTerms = wireTermsAuto(form, () => form.elements.supplier.value.trim())
      form.elements.supplier.oninput = syncTerms
      syncTerms()
      function addBLine() {
        const row = document.createElement('div')
        row.className = 'fields proc-line blanket-line'
        const pick = items[box.children.length % items.length]
        row.innerHTML = `<label>Item<select name="itemId">${items.map(i => option(i.id, i.sku + ' · ' + i.name, i.id === pick.id)).join('')}</select></label>
          ${number('agreedQty', 'Agreed qty', 10)}
          <label>Contract cost ($)<input name="cost" type="number" required min="0.01" step="0.01" value="${(pick.cost / 100).toFixed(2)}"></label>
          ${box.children.length ? '<button type="button" class="remove">Remove</button>' : ''}`
        box.append(row)
        const sel = row.querySelector('[name=itemId]')
        const costEl = row.querySelector('[name=cost]')
        sel.onchange = () => {
          const p = item(Number(sel.value))
          if (p) costEl.value = (p.cost / 100).toFixed(2)
        }
        row.querySelector('.remove')?.addEventListener('click', () => { row.remove(); addBtn.focus() })
      }
      addBtn.onclick = addBLine
      addBLine()
      return
    }

    if (kind === 'proc-release') {
      const b = blankets.find(row => row.id === id)
      if (!b) return
      const openLines = b.lines.filter(l => l.releasedQty < l.agreedQty)
      const lineHtml = openLines.map(l => {
        const i = item(l.itemId)
        const rem = l.agreedQty - l.releasedQty
        return `<div class="fields proc-release-line">
          <input type="hidden" name="itemId" value="${l.itemId}">
          <span><b>${esc(i?.sku + ' · ' + i?.name)}</b><small>${rem} of ${l.agreedQty} left · Contract ${money(l.cost)}</small></span>
          <label>Release qty<input name="qty" type="number" min="0" max="${rem}" value="${rem}"></label>
        </div>`
      }).join('')
      return dialog(`Release call-off · ${bpoCode(id)}`, `<form data-type="proc-release">
        <input type="hidden" name="blanketId" value="${id}">
        <p>${esc(b.supplier)} · Remaining cap ${money(b.remainingAmount)} · Valid ${esc(b.startDate)} → ${esc(b.endDate)}</p>
        <div class="fields">
          <label>Promised date<input name="promised" type="date" required value="${today}"></label>
          <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" value="${b.terms ?? ''}"></label>
          ${input('deliveryTerms', 'Delivery terms', b.deliveryTerms ?? '', false)}
          ${input('shipTo', 'Ship-to', b.shipTo ?? '', false)}
          ${input('project', 'Project (optional)', '', false)}
          ${input('department', 'Department (optional)', '', false)}
        </div>
        <div class="stack">${lineHtml}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Release purchase order</button></div></form>`)
    }

    if (!items.length) return dialog('Add an item first', '<p>Create an inventory item before opening a purchase order.</p>')
    dialog('New purchase order', `<form data-type="proc-purchase">
      <p>All lines on one purchase order use the same supplier.</p>
      <div class="fields">
        <label>Promised date<input name="promised" type="date" required value="${today}"></label>
        <label>Payment terms (days)<input name="terms" type="number" min="0" max="3650" placeholder="Supplier default"></label>
        <label>Est. freight ($)<input name="freight" type="number" min="0" step="0.01" value="0.00"></label>
        ${input('deliveryTerms', 'Delivery terms (optional)', '', false)}
        ${input('shipTo', 'Ship-to (optional)', '', false)}
        ${input('notes', 'Notes (optional)', '', false)}
        ${input('project', 'Project (optional)', '', false)}
        ${input('department', 'Department (optional)', '', false)}
        ${input('person', 'Buyer / person (optional)', '', false)}
      </div>
      <div id="proc-lines"></div>
      <p><button type="button" id="add-line">Add item line</button></p>
      <p id="preview" aria-live="polite"></p><p role="alert"></p>
      <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save purchase order</button></div></form>`)
    const form = document.querySelector('dialog form')
    const box = document.querySelector('#proc-lines')
    const add = document.querySelector('#add-line')
    const syncTerms = wireTermsAuto(form, () => {
      const first = box.querySelector('.proc-line')
      if (!first) return ''
      const qid = Number(first.querySelector('[name=quoteId]').value)
      const q = qid ? quotes.find(x => x.id === qid) : null
      return q ? q.supplier : (item(Number(first.querySelector('[name=itemId]').value))?.supplier ?? '')
    })
    const preview = () => {
      syncTerms()
      const lines = [...box.querySelectorAll('.proc-line')]
      const suppliers = new Set()
      let total = 0
      for (const line of lines) {
        const product = item(Number(line.querySelector('[name=itemId]').value))
        const quote = quotes.find(q => q.id === Number(line.querySelector('[name=quoteId]').value))
        suppliers.add((quote?.supplier ?? product.supplier).toLowerCase())
        const factor = conversion(product, line.querySelector('[name=quantityUnit]').value).factor
        total += Number(line.querySelector('[name=qty]').value) * factor * (quote?.cost ?? product.cost)
      }
      const freightCents = Math.round(Number(form.elements.freight.value || 0) * 100)
      document.querySelector('#preview').textContent = suppliers.size > 1 ? 'Use one supplier per purchase order.' :
        `${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · Est. total ${money(total + freightCents)}`
    }
    form.elements.freight.oninput = preview
    add.onclick = () => addLine(defaultItem, box, add, preview)
    addLine(defaultItem, box, add, preview)
  }

  function command(form) {
    const f = form.elements
    const optionalNum = el => (el && el.value !== '' ? Number(el.value) : undefined)
    if (form.dataset.type === 'proc-quote') {
      return {
        type: 'quote',
        itemId: Number(f.itemId.value),
        supplier: f.supplier.value,
        cost: Math.round(Number(f.cost.value) * 100),
        leadDays: Number(f.leadDays.value)
      }
    }
    if (form.dataset.type === 'proc-confirm') {
      return {
        type: 'confirmPO',
        purchaseId: Number(f.purchaseId.value),
        confirmedDate: f.confirmedDate.value,
        vendorRef: f.vendorRef.value,
        notes: f.notes.value
      }
    }
    if (form.dataset.type === 'proc-hold') {
      return {
        type: 'holdPO',
        purchaseId: Number(f.purchaseId.value),
        action: f.action.value,
        code: f.code.value,
        reason: f.reason.value
      }
    }
    if (form.dataset.type === 'proc-revise') {
      const lines = [...form.querySelectorAll('.proc-rev-line')].map(row => {
        const costEl = row.querySelector('[name=cost]')
        const entry = {
          orderId: Number(row.querySelector('[name=orderId]').value),
          qty: Number(row.querySelector('[name=qty]').value)
        }
        if (!costEl.disabled) entry.cost = Math.round(Number(costEl.value) * 100)
        return entry
      })
      return {
        type: 'revisePO',
        purchaseId: Number(f.purchaseId.value),
        promised: f.promised.value,
        terms: f.terms.value === '' ? null : Number(f.terms.value),
        freight: Math.round(Number(f.freight.value || 0) * 100),
        deliveryTerms: f.deliveryTerms.value,
        shipTo: f.shipTo.value,
        notes: f.notes.value,
        reason: f.reason.value,
        lines
      }
    }
    if (form.dataset.type === 'proc-blanket') {
      const lines = [...form.querySelectorAll('.blanket-line')].map(row => ({
        itemId: Number(row.querySelector('[name=itemId]').value),
        agreedQty: Number(row.querySelector('[name=agreedQty]').value),
        cost: Math.round(Number(row.querySelector('[name=cost]').value) * 100)
      }))
      return {
        type: 'blanket',
        supplier: f.supplier.value,
        startDate: f.startDate.value,
        endDate: f.endDate.value,
        maxAmount: Math.round(Number(f.maxAmount.value) * 100),
        terms: optionalNum(f.terms),
        deliveryTerms: f.deliveryTerms.value,
        shipTo: f.shipTo.value,
        notes: f.notes.value,
        lines
      }
    }
    if (form.dataset.type === 'proc-release') {
      const lines = [...form.querySelectorAll('.proc-release-line')]
        .map(row => ({
          itemId: Number(row.querySelector('[name=itemId]').value),
          qty: Number(row.querySelector('[name=qty]').value)
        }))
        .filter(l => l.qty > 0)
      return {
        type: 'releaseBlanket',
        blanketId: Number(f.blanketId.value),
        promised: f.promised.value,
        terms: optionalNum(f.terms),
        deliveryTerms: f.deliveryTerms.value,
        shipTo: f.shipTo.value,
        project: f.project.value,
        department: f.department.value,
        lines
      }
    }
    if (form.dataset.type === 'proc-match') {
      const lines = [...form.querySelectorAll('.proc-match-line')].flatMap(line => {
        const qty = Number(line.querySelector('[name=qty]').value)
        return qty ? [{
          orderId: Number(line.querySelector('[name=orderId]').value),
          qty,
          cost: Math.round(Number(line.querySelector('[name=cost]').value) * 100)
        }] : []
      })
      return {
        type: 'match',
        purchaseId: Number(f.purchaseId.value),
        ref: f.ref.value,
        terms: optionalNum(f.terms),
        person: f.person.value,
        lines
      }
    }
    const lines = [...form.querySelectorAll('.proc-line')].map(line => {
      const entry = {
        itemId: Number(line.querySelector('[name=itemId]').value),
        qty: Number(line.querySelector('[name=qty]').value),
        quantityUnit: line.querySelector('[name=quantityUnit]').value
      }
      const quoteId = line.querySelector('[name=quoteId]').value
      if (quoteId) entry.quoteId = Number(quoteId)
      return entry
    })
    return {
      type: 'purchase',
      promised: f.promised.value,
      terms: optionalNum(f.terms),
      freight: Math.round(Number(f.freight.value || 0) * 100),
      deliveryTerms: f.deliveryTerms.value,
      shipTo: f.shipTo.value,
      notes: f.notes.value,
      project: f.project.value,
      department: f.department.value,
      person: f.person.value,
      buyer: f.person.value,
      lines
    }
  }

  return { panel, forecast, command, action }
}
