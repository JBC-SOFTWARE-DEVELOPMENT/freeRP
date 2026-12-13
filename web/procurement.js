import { bindUnits, conversion, entered, unitOptions } from './units.js'

function localDay(days = 0, d = new Date()) {
  d.setDate(d.getDate() + days)
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}

export function supplierPerformance(documents,events,today) {
  const lastDelivery = new Map()
  for (const event of events) {
    if (event.type !== 'receive' || event.reversed) continue
    const day = event.postingDate
    if (day > (lastDelivery.get(event.orderId) || '')) lastDelivery.set(event.orderId,day)
  }
  const suppliers = new Map()
  for (const p of documents) {
    if (!p.promised) continue
    const key = p.supplier.toLowerCase()
    if (!suppliers.has(key)) suppliers.set(key,{supplier:p.supplier,onTime:0,late:0,overdue:0,returns:0})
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

export function demandPlan(items, events, now, bufferDays) {
  const recent = new Map()
  const unshipped = new Set(events.filter(e=>e.type==='unship').map(e=>e.sourceId))
  const invoices = new Map(events.filter(e=>e.type==='invoice').map(e=>[e.id,e.sourceId]))
  const returns = new Map()
  for (const e of events) {
    if (e.type !== 'credit') continue
    const id = invoices.get(e.sourceId)
    returns.set(id,(returns.get(id) ?? 0)+e.qty)
  }
  for (const e of events) {
    if (e.reversed || unshipped.has(e.id) || !['sale','issue','ship'].includes(e.type)) continue
    const age = now-Date.parse(e.postingDate)
    if (age < 0 || age >= 30*86400000) continue
    recent.set(e.itemId,(recent.get(e.itemId) ?? 0)+e.qty-e.returned-(returns.get(e.id) ?? 0))
  }
  return items.map(i => {
    const used = recent.get(i.id) ?? 0
    const demand = Math.ceil(used*i.leadDays/30)
    const safety = Math.ceil(used*bufferDays/30)
    const gap = Math.max(0,demand+safety-i.available-i.onOrder)
    return {item:i,used,demand,safety,buy:Math.ceil(gap/i.pack)*i.pack}
  }).filter(r=>r.used).sort((a,b)=>b.buy-a.buy)
}

export function procurement({data,entityId,items,orders,btn,esc,money,table,list,dialog,option,po}) {
  const scoped = r => r.entityId === entityId
  const catalog = new Map(items.map(i => [i.id,i]))
  const quotes = data.quotes.filter(scoped).reverse()
  const lines = new Map(orders.map(o => [o.id,o]))
  const dates = new Map(data.events.filter(e=>scoped(e) && e.type==='order').map(e=>[e.orderId,e.postingDate]))
  const documents = data.purchaseOrders.filter(scoped).reverse().map(p => ({
    ...p, number:'PO-M' + String(p.id).padStart(4,'0'), rows:p.lines.map(id => lines.get(id))
  }))
  const grouped = new Set(documents.flatMap(p => p.lines))
  for (const o of orders) {
    if (!grouped.has(o.id)) documents.push({number:po(o.id),supplier:o.supplier,created:o.created,rows:[o]})
  }
  const today = localDay()
  const late = documents.filter(p => p.promised && p.promised < today).sort((a,b) => a.promised.localeCompare(b.promised))
    .flatMap(p => p.rows.filter(o => o.open).map(o => [p.promised,p.number,esc(p.supplier),esc(o.description),
      o.open,btn('receive','Receive',o.id)]))
  const total = p => p.rows.reduce((sum,o) => sum + o.cost*o.qty,0)
  const ready = documents.filter(p => p.id && p.rows.some(o => o.unbilled))
  const scores = supplierPerformance(documents,data.events.filter(scoped),today)
  const panel = `<section class="proc-panel">
    <div class="bar"><h2>Supplier orders</h2><div class="actions">${btn('proc-quotes','Supplier quotes')}
      ${btn('proc-new','New purchase order','','primary')}</div></div>
    ${ready.length ? '<h3>Ready to bill</h3>' + list('orders to bill',['Order','Supplier','#Unbilled',''],ready.map(p => [
      p.number,esc(p.supplier),money(p.rows.reduce((v,o) => v+o.unbilled*o.cost,0)),btn('proc-match','Match invoice',p.id)
    ])) : ''}
    ${late.length ? '<h3>Overdue lines (' + late.length + ')</h3>' +
      list('overdue orders',['Promised','Order','Supplier','Item','#Open',''],late) : '<p>No overdue lines.</p>'}
    <details><summary>Estimate demand and safety stock</summary>
      <p>Project the last 30 days of sales and job use over each supplier’s lead time. Add extra days of supply for delays. Review recent returns and late orders before buying.</p>
      <label>Extra days of supply <input id="buffer" type="number" min="0" max="365" step="1" value="7"></label>
      <div id="demand"></div></details>
    ${documents.length ? `<details><summary>View and print purchase orders (${documents.length})</summary>
      ${list('purchase orders',['Order','','Supplier','Promised','#Lines','#Original total'],documents.map((p,index) =>
        [p.number,btn('proc-view','Preview',index),esc(p.supplier),p.promised || '—',p.rows.length,money(total(p))]))}</details>` : ''}
    ${scores.length ? `<details><summary>Supplier performance</summary>
      <p>On-time rates use the final receipt posting date for completed lines with a promised date. Cancelled lines are excluded. Overdue counts open lines past their promised date.</p>
      ${list('suppliers',['Supplier','#On time','#Late','#On-time rate','#Overdue','#Returned units'],scores.map(s =>
        [esc(s.supplier),s.onTime,s.late,s.onTime+s.late ? Math.round(100*s.onTime/(s.onTime+s.late))+'%' : '—',s.overdue,s.returns]))}</details>` : ''}
  </section>`

  function forecast() {
    const days = document.querySelector('#buffer').valueAsNumber
    const area = document.querySelector('#demand')
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      area.textContent = 'Enter 0 to 365 whole days.'
      return
    }
    const plan = demandPlan(items,data.events.filter(scoped),Date.now(),days)
    area.innerHTML = list('demand estimates',['Item','#Used in 30 days','#Lead days','#Expected use','#Safety stock','#Free','#Incoming','#Buy'],
      plan.map(({item:i,used,demand,safety,buy})=>[esc(i.name),used,i.leadDays,demand,safety,i.available,i.onOrder,buy]),
      'Record sales or job issues to see an estimate.') +
      '<p>Buy covers the estimated shortage in full packs. This estimate assumes incoming stock arrives in time. It leaves reorder settings unchanged.</p>'
  }

  function preview(p) {
    const buyer = data.entities.find(c => c.id === entityId)
    const adjusted = p.rows.some(o => o.cancelled || o.returned)
    dialog('Purchase order',`<article class="proc-paper">
      <h2>${esc(buyer.name)}</h2><h3>Purchase order ${p.number}</h3>
      <p>Supplier <b>${esc(p.supplier)}</b></p>
      <p>Ordered ${dates.get(p.rows[0].id)} · Promised ${p.promised || 'Unspecified'}</p>
      ${adjusted ? '<p><b>Historical copy</b> · This order has cancellations or returns. Do not reorder from this copy.</p>' : ''}
      ${table(['Item','#Ordered','Unit','#Unit price','#Amount'],p.rows.map(o => {
        const i = catalog.get(o.itemId)
        return [esc(o.description) + '<small>' + esc(i.sku) + '</small>'+(o.enteredUnit?'<small>'+esc(entered(o))+'</small>':''),
          o.qty,esc(i.unit),money(o.cost),money(o.qty*o.cost)]
      }))}
      <h3>Original total · USD ${money(total(p))}</h3>
      ${adjusted ? table(['Item','#Cancelled','#Returned','#Still open'],p.rows.map(o =>
        [esc(catalog.get(o.itemId).sku),o.cancelled,o.returned,o.open])) : ''}
    </article><div class="actions">${btn('close','Close')}${btn('proc-print','Print purchase order','','primary')}</div>`)
  }

  const actions = label => `<p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">${label}</button></div>`
  function matchInvoice(p) {
    dialog('Match supplier invoice',`<form data-type="proc-match" data-purchase="${p.id}">
      <p>${p.number} · ${esc(p.supplier)}. Enter zero to omit a line. Every included line must match the order and receipts.</p>
      <label>Invoice reference <input required name="ref" maxlength="120"></label>
      ${p.rows.filter(o => o.unbilled).map(o => `<fieldset data-order="${o.id}"><legend>${esc(o.description)} · ${o.unbilled} unbilled at ${money(o.cost)}</legend>
        <div class="fields"><label>Units <input type="number" min="0" max="${o.unbilled}" value="${o.unbilled}" required></label>
        <label>Invoice price ($) <input type="number" min="0.01" step="0.01" value="${(o.cost/100).toFixed(2)}" required></label></div>
        </fieldset>`).join('')}
      <p id="invoice-total" aria-live="polite"></p>${actions('Post invoice')}</form>`)
    const form = document.querySelector('dialog form')
    form.oninput = () => {
      const amount = invoiceLines(form).reduce((v,l) => v+l.qty*l.cost,0)
      form.querySelector('#invoice-total').textContent = 'Invoice total ' + money(amount)
    }
    form.oninput()
    form.elements.ref.focus()
  }
  function invoiceLines(form) {
    return Array.from(form.querySelectorAll('[data-order]'),row => {
      const [qty,cost] = row.querySelectorAll('input')
      return {orderId:+row.dataset.order,qty:+qty.value,cost:Math.round(cost.value*100)}
    }).filter(l => l.qty > 0)
  }
  function compare() {
    dialog('Supplier quotes',`<form data-type="proc-quote">
      <div class="fields"><label>Item<select name="itemId">${items.map(i => option(i.id,i.name + ' · ' + i.sku)).join('')}</select></label></div>
      <div id="proc-prices"></div>
      <h3>Record a quote</h3>
      <div class="fields"><label>Supplier<input name="supplier" maxlength="120" required></label>
        <label>Unit cost ($)<input name="cost" type="number" min="0.01" max="10000000" step="0.01" required></label>
        <label>Lead time (days)<input name="leadDays" type="number" min="0" max="3650" required></label></div>
      ${actions('Save quote')}</form>`)
    const f = document.querySelector('dialog form').elements
    function refresh() {
      const i = catalog.get(+f.itemId.value)
      const offers = [i,...quotes.filter(q => q.itemId === i.id)].sort((a,b) => a.cost-b.cost || a.leadDays-b.leadDays)
      document.querySelector('#proc-prices').innerHTML = table(['Supplier','#Unit cost','#Days','Recorded',''],offers.map(q =>
        [esc(q.supplier),money(q.cost),q.leadDays,q === i ? 'Catalog' : new Date(q.created).toLocaleDateString('en-US'),
          q === i ? btn('proc-new','Order',i.id) : btn('proc-offer','Order',q.id)]))
    }
    f.itemId.onchange = refresh
    refresh()
    f.itemId.focus()
  }

  function purchase(initial,quote) {
    const offers = [...items.map(i => ({...i,itemId:i.id,id:0})),...quotes]
    const suppliers = new Map()
    for (const q of offers) {
      const key = q.supplier.toLowerCase()
      if (!suppliers.has(key)) suppliers.set(key,q.supplier)
    }
    const selected = (quote || initial)?.supplier.toLowerCase()
    dialog('New purchase order',`<form data-type="proc-purchase">
      <div class="fields"><label>Supplier<select name="supplier">${[...suppliers].map(([key,name]) => option(key,name,key === selected)).join('')}</select></label>
        <label>Promised date<input name="promised" type="date" required></label></div>
      <p>Enter a quantity for each item to order. Leave other quantities blank.</p>
      <div id="proc-lines"></div>
      <p id="proc-summary" aria-live="polite"></p>
      <details><summary>Project, department and person</summary><div class="fields">
        <label>Project<input name="project" maxlength="120"></label>
        <label>Department<input name="department" maxlength="120"></label>
        <label>Person<input name="person" maxlength="120"></label>
      </div></details>
      <p>Saved locally. Nothing is sent to the supplier.</p>${actions('Create purchase order')}</form>`)
    const form = document.querySelector('dialog form'), f = form.elements
    const list = form.querySelector('#proc-lines')
    let manualDate = false
    function refresh() {
      const choices = Object.groupBy(offers.filter(q => q.supplier.toLowerCase() === f.supplier.value),q => q.itemId)
      list.innerHTML = Object.values(choices).map(group => {
        const i = catalog.get(group[0].itemId)
        const qty = i === initial ? i.suggested || i.pack : ''
        return `<div class="proc-line fields" data-item="${i.id}">
          <label>${esc(i.name)} · ${esc(i.sku)}
            <select aria-label="Price for ${esc(i.sku)}">${group.map(q => option(q.id,
              money(q.cost) + ' · ' + q.leadDays + ' days · ' + (q.id ? 'Quote #' + q.id : 'Catalog'),q.id === quote?.id)).join('')}</select></label>
          <label>Quantity<input type="number" min="0" max="1000000" placeholder="0" value="${qty}"
            aria-label="Quantity for ${esc(i.sku)}"></label>
          <label>Quantity entered in<select class="order-unit" aria-label="Unit for ${esc(i.sku)}">${unitOptions(i,option)}</select></label>
          <output></output>
        </div>`
      }).join('')
      for (const row of list.querySelectorAll('.proc-line')) bindUnits(catalog.get(+row.dataset.item),row.querySelector('.order-unit'),row.querySelector('input'),update)
      update()
    }
    function update() {
      let amount = 0, days = 0
      const rows = selectedLines(form)
      for (const row of rows) {
        const offer = row.quoteId ? quotes.find(q => q.id === row.quoteId) : catalog.get(row.itemId)
        amount += offer.cost * row.qty * conversion(catalog.get(row.itemId),row.quantityUnit).factor
        days = Math.max(days,offer.leadDays)
      }
      f.supplier.disabled = rows.length > 0
      if (!manualDate) f.promised.value = localDay(days)
      form.querySelector('#proc-summary').textContent = `${rows.length} selected · ${money(amount)}` +
        (rows.length ? ' · Clear quantities to change supplier.' : '')
    }
    f.promised.oninput = () => { manualDate = true }
    f.supplier.onchange = refresh
    list.oninput = update
    refresh()
    if (initial) list.querySelector(`[data-item="${initial.id}"] input`).focus()
    else f.supplier.focus()
  }

  function selectedLines(form) {
    const selected = []
    for (const row of form.querySelectorAll('.proc-line')) {
      const qty = +row.querySelector('input').value
      const itemId=+row.dataset.item, i=catalog.get(itemId), quantityUnit=row.querySelector('.order-unit').value
      row.querySelector('output').textContent=qty>0?qty*conversion(i,quantityUnit).factor+' '+i.unit:''
      if (qty > 0) selected.push({itemId,qty,quantityUnit,quoteId:+row.querySelector('select').value || null})
    }
    return selected
  }
  function command(form) {
    const f = form.elements
    if (form.dataset.type === 'proc-match') return {type:'match',purchaseId:+form.dataset.purchase,ref:f.ref.value,lines:invoiceLines(form)}
    if (form.dataset.type === 'proc-quote') return {type:'quote',entityId,itemId:+f.itemId.value,
      supplier:f.supplier.value.trim(),cost:Math.round(f.cost.value*100),leadDays:+f.leadDays.value}
    const lines = selectedLines(form)
    if (!lines.length) throw Error('Enter at least one quantity to order.')
    return {type:'purchase',entityId,promised:f.promised.value,lines,
      project:f.project.value,department:f.department.value,person:f.person.value}
  }
  function action(name,id) {
    if (name === 'proc-match') return matchInvoice(ready.find(p => p.id === id))
    if (name === 'proc-view') return preview(documents[id])
    if (name === 'proc-print') return window.print()
    if (!items.length) return dialog('No items yet','<p>Add an item before ordering or comparing quotes.</p>' + btn('item','New item'))
    if (name === 'proc-quotes') return compare()
    if (name === 'proc-new') return purchase(catalog.get(id))
    if (name === 'proc-offer') {
      const quote = quotes.find(q => q.id === id)
      purchase(catalog.get(quote.itemId),quote)
    }
  }
  return {panel,action,command,forecast}
}
