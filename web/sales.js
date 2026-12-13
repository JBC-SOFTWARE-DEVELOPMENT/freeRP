export const salesLabels = {
  lead:'Opportunity', estimate:'Customer quote', reserve:'Sales order', decline:'Declined offer',
  ship:'Shipment', release:'Released stock', unship:'Shipment reversal', invoice:'Customer invoice',
  collect:'Customer payment', credit:'Credit memo', refund:'Customer refund', undoCash:'Cash correction',
  creditLimit:'Credit limit', salesHold:'Sales hold', priceRule:'Price rule',
  rmaCreate:'Return authorization', rmaProcess:'RMA completion', rmaCancel:'RMA cancellation'
}

export function resolveCustomerPrice(priceLists = [], item, customer = '', qty = 1, today = new Date().toISOString().slice(0, 10)) {
  if (!item) return { price: 0, rule: null }
  const target = String(customer ?? '').trim().toLowerCase()
  const matches = priceLists.filter(r =>
    r.itemId === item.id &&
    r.minQty <= qty &&
    (!r.startDate || r.startDate <= today) &&
    (!r.endDate || r.endDate >= today) &&
    (r.customer === '*' || (target && r.customer.toLowerCase() === target))
  )
  if (!matches.length) return { price: item.price, rule: null }
  matches.sort((a, b) => {
    const aSpec = a.customer === '*' ? 0 : 1
    const bSpec = b.customer === '*' ? 0 : 1
    if (aSpec !== bSpec) return bSpec - aSpec
    if (a.minQty !== b.minQty) return b.minQty - a.minQty
    return a.price - b.price
  })
  return { price: matches[0].price, rule: matches[0] }
}

export function creditUsage(salesRows = [], customer = '', creditRow = null) {
  const target = String(customer ?? '').trim().toLowerCase()
  let arRaw = 0, shipped = 0, reserved = 0
  for (const r of salesRows) {
    if (!target || String(r.party ?? '').toLowerCase() !== target) continue
    if (r.type === 'invoice') arRaw += r.balance ?? 0
    else if (r.type === 'ship' && r.remaining > 0) shipped += r.amount ?? 0
    else if (r.type === 'reserve' && r.remaining > 0) reserved += (r.remaining ?? 0) * (r.price ?? 0)
  }
  const ar = Math.max(0, arRaw)
  const exposure = ar + shipped + reserved
  const limit = creditRow?.creditLimit ?? 0
  const stop = Boolean(creditRow?.creditStop)
  const overLimit = stop || (limit > 0 && exposure > limit)
  const available = limit > 0 ? Math.max(0, limit - exposure) : null
  return { ar, shipped, reserved, exposure, limit, stop, overLimit, available }
}

export function salesCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  const cents = name => Math.round(Number(fields.get(name) || 0) * 100)
  if (type === 'sales-credit') {
    return {
      type: 'creditLimit',
      customer: fields.get('customer'),
      creditLimit: cents('creditLimit'),
      creditStop: fields.has('creditStop'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'sales-hold') {
    return {
      type: 'salesHold',
      documentId: Number(fields.get('documentId')),
      action: fields.get('holdAction'),
      code: fields.get('code') ?? '',
      reason: fields.get('reason')
    }
  }
  if (type === 'sales-price') {
    if (fields.get('delete') === '1') return { type: 'priceRule', delete: true, id: Number(fields.get('id')) }
    return {
      type: 'priceRule',
      customer: fields.get('customer'),
      itemId: Number(fields.get('itemId')),
      minQty: Number(fields.get('minQty')),
      price: cents('price'),
      startDate: fields.get('startDate') ?? '',
      endDate: fields.get('endDate') ?? '',
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'sales-rma-create') {
    const lines = form.rmaLines()
    if (!lines.length) throw new Error('Enter a quantity for at least one line to return.')
    return {
      type: 'rmaCreate',
      invoiceId: Number(fields.get('invoiceId')),
      reasonCode: fields.get('reasonCode') ?? '',
      reason: fields.get('reason'),
      lines
    }
  }
  if (type === 'sales-rma-process') {
    return {
      type: 'rmaProcess',
      rmaId: Number(fields.get('rmaId')),
      reason: fields.get('reason'),
      person: fields.get('person') ?? '',
      lines: form.rmaLines()
    }
  }
  if (type === 'sales-rma-cancel') {
    return {
      type: 'rmaCancel',
      rmaId: Number(fields.get('rmaId')),
      reason: fields.get('reason')
    }
  }
  throw new Error('Unsupported sales form action.')
}

export function salesDesk({data,entityId,company,items,directory,btn,badge,stats,table,list,search,esc,option,binName,dialog,
  money,number,input,select,dollars,sum,match}) {
  const lines = data.sales.filter(r=>r.entityId===entityId)
  const groups = new Map()
  const byId = new Map()
  for (const line of lines) {
    if (!groups.has(line.documentId)) groups.set(line.documentId,[])
    groups.get(line.documentId).push(line)
    byId.set(line.id,line)
  }
  const records = [...groups.values()].reverse().map(rows=>{
    const doc={...rows[0],rows}
    for (const key of ['qty','amount','tax','balance','remaining']) doc[key]=sum(rows,r=>r[key])
    if (rows.length>1) doc.description=rows[0].description+' + '+(rows.length-1)+' more'
    return doc
  })
  const customers = directory.filter(c=>c.kind==='customer')
  const today = new Date().toISOString().slice(0,10)
  const freeStock = s=>s.qty-s.reserved-(s.held ?? 0)
  const stock = data.stock.filter(s=>freeStock(s)>0)
  const title = r=>salesLabels[r.type]+' #'+r.documentId
  const location = l=>[l.binId && binName(l.binId),l.lot && 'Lot '+l.lot,l.serial && 'Serial '+l.serial].filter(Boolean).join(' · ')
  const catalog=new Map(items.map(i=>[i.id,i]))
  const product = l=>(catalog.get(l.itemId)?.sku ?? '')+' · '+(l.description ?? catalog.get(l.itemId)?.name ?? '')
  const late = r=>r.balance>0 && r.due<today

  const entityHolds = (data.salesHolds ?? []).filter(h=>h.entityId===entityId)
  const holdMap = new Map()
  for (const h of entityHolds) holdMap.set(h.documentId,h)
  const isHeld = docId=>holdMap.get(docId)?.action==='hold'
  const entityCredit = (data.customerCredit ?? []).filter(c=>c.entityId===entityId)
  const creditByName = new Map(entityCredit.map(c=>[c.customer.toLowerCase(),c]))
  const entityPrices = (data.priceLists ?? []).filter(p=>p.entityId===entityId)
  const entityRmas = (data.rmas ?? []).filter(r=>r.entityId===entityId).reverse()
  const rmaLinesAll = data.rmaLines ?? []

  const openAr = sum(records,r=>Math.max(0,r.balance))
  const pastDue = sum(records,r=>late(r)?r.balance:0)
  const heldOrderCount = records.filter(r=>r.type==='reserve' && r.remaining>0 && isHeld(r.id)).length
  const openRmaCount = entityRmas.filter(r=>r.status==='open').length
  const activePriceCount = entityPrices.filter(p=>(!p.startDate || p.startDate<=today) && (!p.endDate || p.endDate>=today)).length

  const kpis = stats ? stats([
    ['Open receivables', money(openAr) + (pastDue ? `<small>Past due ${money(pastDue)}</small>` : '')],
    ['Orders on hold', (heldOrderCount ? '<i class="amber"></i>' : '') + heldOrderCount],
    ['Open RMAs', openRmaCount],
    ['Active price rules', activePriceCount]
  ]) : ''

  const allCustomerNames = new Map()
  for (const c of entityCredit) allCustomerNames.set(c.customer.toLowerCase(),c.customer)
  for (const c of customers) if (!allCustomerNames.has(c.name.toLowerCase())) allCustomerNames.set(c.name.toLowerCase(),c.name)
  for (const r of lines) if (r.party && !allCustomerNames.has(r.party.toLowerCase())) allCustomerNames.set(r.party.toLowerCase(),r.party)

  const creditRows = [...allCustomerNames.entries()].sort((a,b)=>a[1].localeCompare(b[1])).map(([key,name],idx)=>{
    const row = creditByName.get(key) ?? null
    const u = creditUsage(lines,name,row)
    if (!row && u.exposure===0) return null
    const statusBadge = u.stop
      ? (badge ? badge('Credit stop','orange') : 'Credit stop')
      : u.overLimit
        ? (badge ? badge('Over limit','orange') : 'Over limit')
        : u.limit>0
          ? (badge ? badge('Within limit','green') : 'Within limit')
          : (badge ? badge('No limit','blue') : 'No limit')
    return [
      esc(name),
      row?.creditLimit ? money(row.creditLimit) : 'No limit',
      money(u.ar),
      money(u.shipped + u.reserved),
      money(u.exposure),
      statusBadge,
      btn('sales-credit-customer','Edit limit',idx+1,'',name)
    ]
  }).filter(Boolean)
  const creditCustomerIndex = [...allCustomerNames.entries()].sort((a,b)=>a[1].localeCompare(b[1])).map(([,name])=>name)

  const priceRows = entityPrices.map(p=>{
    const it = catalog.get(p.itemId)
    const dates = p.startDate || p.endDate ? `${p.startDate || 'Now'} to ${p.endDate || 'Open'}` : 'Always'
    return [
      esc(p.customer==='*' ? 'All customers (*)' : p.customer),
      esc((it?.sku ?? '') + ' · ' + (it?.name ?? '')),
      p.minQty,
      money(p.price),
      esc(dates),
      esc(p.notes || '—'),
      btn('sales-price-edit','Edit',p.id,'',p.customer) + btn('sales-price-delete','Remove',p.id,'',p.customer)
    ]
  })

  const rmaStatusBadge = {
    open: ['Open','blue'],
    completed: ['Completed','green'],
    cancelled: ['Cancelled','orange']
  }
  const rmaRows = entityRmas.map(r=>{
    const rLines = rmaLinesAll.filter(l=>l.rmaId===r.id)
    const summary = rLines.map(l=>`${l.qty}× ${catalog.get(l.itemId)?.sku ?? '#'+l.itemId} (${l.disposition})`).join(', ')
    const [lbl,clr] = rmaStatusBadge[r.status] ?? ['Open','blue']
    const rmaLabel = 'RMA-' + String(r.id).padStart(4,'0')
    const act = [btn('sales-rma-paper','View / print',r.id,'',rmaLabel)]
    if (r.status==='open') {
      act.push(btn('sales-rma-process','Process RMA',r.id,'',rmaLabel))
      act.push(btn('sales-rma-cancel','Cancel',r.id,'',rmaLabel))
    }
    return [
      btn('sales-rma-paper',rmaLabel,r.id,'link'),
      'Invoice #' + r.invoiceId + (r.creditEventId ? `<small>Credit #${r.creditEventId}</small>` : ''),
      esc(r.customer),
      esc(summary),
      esc((r.reasonCode ? r.reasonCode + ': ' : '') + r.reason),
      badge ? badge(lbl,clr) : lbl,
      act.join('')
    ]
  })

  const totals = `<p>Customers owe <b>${money(openAr)}</b>
    · Past due <b>${money(pastDue)}</b>
    · Refunds due <b>${money(sum(records,r=>Math.max(0,-r.balance)))}</b></p>`

  const creditSection = `<section><div class="bar"><h2>Customer credit &amp; holds</h2>
    <div class="actions">${btn('sales-credit','Set credit limit')}</div></div>
    ${list('customer credit', ['Customer','Limit','#Open AR','#Open orders','#Exposure','Status',''], creditRows, 'No credit limits or open balances recorded yet.')}
    ${entityHolds.length ? `<details><summary>Sales hold history (${entityHolds.length})</summary>
      ${table(['Order','Action','Code','Reason','By','Date'], entityHolds.slice().reverse().map(h=>[
        'Sales order #' + h.documentId, esc(h.action), esc(h.code || '—'), esc(h.reason), esc(h.operator || 'Auto'), esc(h.created.slice(0,10))
      ]))}</details>` : ''}</section>`

  const priceSection = `<section><div class="bar"><h2>Customer &amp; tier price lists</h2>
    <div class="actions">${btn('sales-price','New price rule')}</div></div>
    ${list('price rules', ['Customer','Item','#Min qty','#Unit price','Valid window','Notes',''], priceRows, 'No customer or volume price rules configured yet.')}</section>`

  const rmaSection = `<section><div class="bar"><h2>Returns (RMA)</h2></div>
    ${list('returns', ['RMA','Invoice','Customer','Items','Reason','Status',''], rmaRows, 'No return authorizations yet. Open an invoice in Orders and collections to create an RMA.')}</section>`

  const panel = `${kpis}<section class="proc-panel"><div class="bar"><h2>Orders and collections</h2>
    <div class="actions">${btn('lead','Add opportunity')}${btn('estimate','New quote')}${btn('sales-credit','Set credit limit')}${btn('sales-price','New price rule')}</div></div>
    ${totals}${search('sales and documents')}<div id="sales-tasks"></div></section>${creditSection}${priceSection}${rmaSection}`

  const actions = {estimate:'Make quote',reserve:'Reserve stock',decline:'Decline',release:'Release',
    ship:'Ship',unship:'Undo shipment',invoice:'Invoice',collect:'Record payment',credit:'Return goods',
    refund:'Record refund',undoCash:'Correct cash'}
  function render(filtering) {
    const rows = []
    const history = [], csv = []
    for (const r of records) {
      if (filtering && !r.rows.some(l=>match(product(l),l.party,l.id,title(r),l.postingDate,l.project,l.lot,l.serial,l.due,l.reason,location(l)))) continue
      for (const l of r.rows) csv.push([l.id,l.postingDate,salesLabels[l.type],l.party,l.description,l.lot,l.qty,money(l.amount),
        l.person,l.department,l.reason,l.due,l.type==='invoice' && l.id===r.id?money(r.balance):'',l.sourceId ?? '',
        r.id,l.binId?binName(l.binId):'',l.serial])
      const active = r.remaining>0
      const context=title(r)+' · '+r.party
      const buttons = (...types)=>types.map(t=>btn(t,actions[t],r.id,'',context)).join('')
      let todo = '', status = ''
      if (active && r.type==='lead') todo=buttons('estimate','decline')
      if (active && r.type==='estimate') todo=buttons('reserve','decline')
      if (active && r.type==='reserve') {
        const hold = holdMap.get(r.id)
        if (hold?.action==='hold') {
          status=(badge ? badge('On hold' + (hold.code ? ' · ' + hold.code : ''),'orange') : 'On hold') + ' ' + r.remaining+' reserved'
          todo=btn('sales-release-hold','Release hold',r.id,'',context)+buttons('release')
        } else {
          status=r.remaining+' reserved'
          todo=buttons('ship','release')+btn('sales-hold-new','Hold',r.id,'',context)
        }
      }
      if (active && r.type==='ship') {
        todo=buttons('invoice','unship')
        status=r.qty+' shipped'
      }
      if (r.type==='invoice') {
        status = !r.balance ? 'Settled' : r.balance<0 ? 'Refund '+money(-r.balance) :
          money(r.balance)+' · '+(late(r)?'Past due ':'Due ')+r.due
        if (r.balance) todo=buttons(r.balance>0?'collect':'refund')
        if (active) todo+=buttons('credit')+btn('sales-rma-new','Create RMA',r.id,'',context)
      }
      const doc = btn('paper',title(r),r.id)+'<small class="mobile-sale">'+esc(r.party+' · '+r.description)+'</small>'
      const name = esc(r.party)+'<small>'+esc(r.description)+'</small>'
      if (todo && (r.type!=='invoice' || r.balance)) rows.push([doc,name,status || r.qty+' units',todo])
      history.push([doc,name,money(r.amount),status,btn('trace','Trace',r.id,'',context)+
        (r.type==='invoice' && !r.balance && active ? buttons('credit')+btn('sales-rma-new','Create RMA',r.id,'',context) : '')+
        (['collect','refund'].includes(r.type) && active ? buttons('undoCash') : '')])
    }
    const tasks=document.querySelector('#sales-tasks')
    const expanded=filtering || tasks.querySelector('details')?.open
    tasks.innerHTML = list('open steps',['Document','Customer','Status',''],rows,filtering?
      (history.length?'No open steps match.':'No matching sales documents.'):'No open steps. Start with New quote or use New sale for an immediate cash purchase.') +
      (history.length ? `<details ${expanded?'open':''}><summary>All sales documents and corrections (${history.length})</summary>
        ${list('sales documents',['Document','Customer','#Amount','Status',''],history)}</details>` : '')
    return csv
  }
  function paper(r) {
    const pick = r.type==='reserve', pack = r.type==='ship'
    const name = pick?'Picking list':pack?'Packing slip':salesLabels[r.type]
    const cash = ['collect','refund','undoCash'].includes(r.type)
    const from = [...new Set(r.rows.filter(l=>l.sourceId).map(l=>title(byId.get(l.sourceId))))]
    const next = records.filter(d=>d.rows.some(l=>byId.get(l.sourceId)?.documentId===r.id))
    dialog(name,`<article class="proc-paper"><h2>${esc(company(entityId))}</h2><h3>${name} #${r.id} · ${r.postingDate}</h3>
      <p>${esc(r.party)}${from.length?' · From '+from.join(', '):''}</p>
      ${cash?'':table(['Item','#Units','Unit',...(pick||pack?[]:['#Price','#Subtotal'])],
        r.rows.filter(l=>!pick || l.remaining).map(l=>{
          const i=items.find(i=>i.id===l.itemId)
          return [esc(product(l))+(pick||pack?'<small>'+esc(location(l))+'</small>':''),
            pick?l.remaining:l.qty,esc(i.unit),...(pick||pack?[]:[money(l.price),money(l.price*l.qty)])]
        }),'Nothing left to pick.')}
      ${r.tax?'<p>Sales tax · '+money(r.tax)+'</p>':''}
      ${pick || pack?'':'<h3>Amount · USD '+money(r.amount)+'</h3>'}
      ${r.due?'<p>Due '+r.due+' · '+(r.balance<0?'Refund owed ':'Balance ')+money(Math.abs(r.balance))+'</p>':''}
      ${r.type==='estimate'?'<p>Payment due in '+r.terms+' days from invoice.</p>':''}
      ${r.reason?'<p>'+esc(r.reason)+'</p>':''}
      ${next.length?'<p>Related documents · '+next.map(title).join(' · ')+'</p>':''}</article>
      <div class="actions">${btn('trace','Trace',r.id)}${btn('print-sale','Print or save PDF','','primary')}</div>`)
  }
  function rmaPaper(id) {
    const rma = entityRmas.find(r=>r.id===id)
    if (!rma) return
    const rLines = rmaLinesAll.filter(l=>l.rmaId===id)
    const rmaLabel = 'RMA-' + String(rma.id).padStart(4,'0')
    dialog(rmaLabel,`<article class="proc-paper"><h2>${esc(company(entityId))}</h2>
      <h3>Return authorization ${rmaLabel} · ${rma.created.slice(0,10)}</h3>
      <p>${esc(rma.customer)} · Invoice #${rma.invoiceId} · Status: <b>${esc(rma.status)}</b></p>
      ${table(['Item','#Qty','Disposition','Scrap ref'],rLines.map(l=>{
        const it=catalog.get(l.itemId)
        return [esc((it?.sku ?? '') + ' · ' + (it?.name ?? '')), l.qty, esc(l.disposition), l.scrapEventId ? '#'+l.scrapEventId : '—']
      }))}
      <p>${rma.reasonCode ? esc(rma.reasonCode + ': ') : ''}${esc(rma.reason)}</p>
      ${rma.creditEventId ? `<p>Credit memo posted · Entry #${rma.creditEventId}</p>` : ''}
      ${rma.completedAt ? `<p>Completed · ${rma.completedAt.slice(0,10)}</p>` : ''}</article>
      <div class="actions">${btn('close','Close')}${btn('print-sale','Print or save PDF','','primary')}</div>`)
  }
  function action(type,id) {
    const customerList = '<datalist id="buyers">'+customers.map(c=>option(c.name,c.name)).join('')+'</datalist>'
    if (type==='sales-credit' || type==='sales-credit-customer') {
      const preset = type==='sales-credit-customer' ? creditCustomerIndex[id-1] ?? '' : ''
      const row = preset ? creditByName.get(preset.toLowerCase()) : null
      dialog('Customer credit limit',`<form data-type="sales-credit">
        <div class="fields">
          <label>Customer<input name="customer" required maxlength="120" list="buyers" value="${esc(preset)}" ${preset?'readonly':''}></label>${customerList}
          ${dollars('creditLimit','Credit limit ($ · 0 for unlimited)',((row?.creditLimit ?? 0)/100).toFixed(2))}
          <label><input type="checkbox" name="creditStop" ${row?.creditStop?'checked':''}> Place customer on immediate credit stop</label>
          ${input('notes','Notes (optional)',row?.notes ?? '',false)}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Save credit limit</button></div></form>`)
      const form=document.querySelector('dialog form'), f=form.elements
      f.creditLimit.min = '0'
      const previewCredit = ()=>{
        const u = creditUsage(lines, f.customer.value, { creditLimit: Math.round(+f.creditLimit.value*100), creditStop: f.creditStop.checked })
        document.querySelector('#preview').textContent = `Current exposure ${money(u.exposure)} (AR ${money(u.ar)} + Open orders ${money(u.shipped+u.reserved)}).` +
          (u.overLimit ? ' New sales orders for this customer will be placed on automatic hold.' : '')
      }
      form.oninput = previewCredit
      previewCredit()
      ;(preset ? f.creditLimit : f.customer).focus()
      return
    }
    if (type==='sales-hold-new' || type==='sales-release-hold') {
      const r = records.find(d=>d.id===id)
      const releasing = type==='sales-release-hold'
      dialog(releasing ? 'Release sales hold' : 'Place order on hold',`<form data-type="sales-hold">
        <p>${esc(title(r)+' · '+r.party+' · '+r.description)}</p>
        <input type="hidden" name="documentId" value="${r.id}">
        <input type="hidden" name="holdAction" value="${releasing?'release':'hold'}">
        <div class="fields">
          ${releasing ? `<input type="hidden" name="code" value="${esc(holdMap.get(r.id)?.code ?? '')}">`
            : select('code','Hold code',[['credit','Credit review'],['pricing','Pricing check'],['compliance','Compliance'],['customer','Customer request'],['other','Other']].map(([v,l])=>option(v,l)).join(''))}
          ${input('reason',releasing?'Release reason':'Hold reason')}
        </div><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">${releasing?'Release hold':'Place hold'}</button></div></form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }
    if (type==='sales-price' || type==='sales-price-edit') {
      if (!items.length) return dialog('Add an item first',btn('item','New item'))
      const rule = type==='sales-price-edit' ? entityPrices.find(p=>p.id===id) : null
      dialog(rule ? 'Edit price rule' : 'New price rule',`<form data-type="sales-price">
        <div class="fields">
          <label>Customer (or * for all)<input name="customer" required maxlength="120" list="buyers" value="${esc(rule?.customer ?? '*')}"></label>${customerList}
          ${select('itemId','Item',items.map(i=>option(i.id,i.sku+' · '+i.name,i.id===rule?.itemId)).join(''))}
          ${number('minQty','Minimum quantity',rule?.minQty ?? 1,1)}
          ${dollars('price','Contract unit price ($)',rule ? (rule.price/100).toFixed(2) : (items[0].price/100).toFixed(2))}
          <label>Start date (optional)<input type="date" name="startDate" value="${esc(rule?.startDate ?? '')}"></label>
          <label>End date (optional)<input type="date" name="endDate" value="${esc(rule?.endDate ?? '')}"></label>
          ${input('notes','Notes (optional)',rule?.notes ?? '',false)}
        </div><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Save price rule</button></div></form>`)
      const form=document.querySelector('dialog form'), f=form.elements
      if (!rule) f.itemId.onchange = ()=>{ f.price.value=(items.find(i=>i.id===+f.itemId.value).price/100).toFixed(2) }
      f.customer.focus()
      return
    }
    if (type==='sales-price-delete') {
      const rule = entityPrices.find(p=>p.id===id)
      const it = rule && catalog.get(rule.itemId)
      dialog('Remove price rule',`<form data-type="sales-price">
        <input type="hidden" name="delete" value="1"><input type="hidden" name="id" value="${id}">
        <p>Remove the price rule for <b>${esc(rule?.customer ?? '')}</b> on <b>${esc(it?.sku ?? '')}</b> (${rule?.minQty}+ at ${money(rule?.price ?? 0)})?</p>
        <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">Remove rule</button></div></form>`)
      return
    }
    if (type==='sales-rma-paper') return rmaPaper(id)
    if (type==='sales-rma-new') {
      const r = records.find(d=>d.id===id)
      const invLines = r.rows.filter(l=>l.remaining>0).map(l=>{
        const pending = sum(entityRmas.filter(x=>x.status==='open').flatMap(x=>rmaLinesAll.filter(rl=>rl.rmaId===x.id && rl.invoiceLineId===l.id)),rl=>rl.qty)
        return { ...l, avail: l.remaining - pending }
      }).filter(l=>l.avail>0)
      if (!invLines.length) return dialog('No units left to authorize',`<p>All remaining units on Invoice #${r.id} are already covered by open RMAs.</p>`+btn('close','Close'))
      dialog('Create return authorization (RMA)',`<form data-type="sales-rma-create">
        <p>${esc(title(r)+' · '+r.party+' · '+r.description)}</p>
        <input type="hidden" name="invoiceId" value="${r.id}">
        ${invLines.map((l,n)=>`<div class="fields proc-line">
          <span><b>${esc(product(l))}</b><small>${esc(location(l))} · up to ${l.avail} remaining</small></span>
          ${number('qty_'+n,'Qty to return',l.avail,0)}
          ${select('disp_'+n,'Disposition',option('restock','Restock into bin')+option('scrap','Quarantine / Scrap'))}
        </div>`).join('')}
        <div class="fields">
          ${select('reasonCode','Reason code',[['defective','Defective'],['damaged_transit','Damaged in transit'],['wrong_item','Wrong item shipped'],['excess','Customer excess'],['other','Other']].map(([v,l])=>option(v,l)).join(''))}
          ${input('reason','Reason detail')}
        </div><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Create RMA</button></div></form>`)
      const form=document.querySelector('dialog form')
      invLines.forEach((l,n)=>{ form.elements['qty_'+n].max = l.avail })
      form.rmaLines = ()=>invLines.flatMap((l,n)=>{
        const q = +form.elements['qty_'+n].value
        return q>0 ? [{ eventId: l.id, qty: q, disposition: form.elements['disp_'+n].value }] : []
      })
      form.elements.reason.focus()
      return
    }
    if (type==='sales-rma-process') {
      const rma = entityRmas.find(r=>r.id===id)
      const rLines = rmaLinesAll.filter(l=>l.rmaId===id)
      dialog('Process RMA-' + String(id).padStart(4,'0'),`<form data-type="sales-rma-process">
        <p>${esc(rma.customer)} · Invoice #${rma.invoiceId}</p>
        <input type="hidden" name="rmaId" value="${id}">
        ${rLines.map((l,n)=>{
          const it=catalog.get(l.itemId)
          return `<div class="fields proc-line">
            <span><b>${esc((it?.sku ?? '')+' · '+(it?.name ?? ''))}</b><small>${l.qty} units returning</small></span>
            ${select('disp_'+n,'Final disposition',option('restock','Restock to original bin',l.disposition==='restock')+option('scrap','Scrap (credit customer & write off stock)',l.disposition==='scrap'))}
          </div>`
        }).join('')}
        <div class="fields">
          ${input('reason','Inspection notes')}
          ${input('person','Inspected by (optional)','',false)}
        </div>
        <p>Credits customer invoice and automatically posts inventory scrap adjustments for scrapped lines.</p>
        <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">Complete RMA &amp; issue credit</button></div></form>`)
      const form=document.querySelector('dialog form')
      form.rmaLines = ()=>rLines.map((l,n)=>({ lineId: l.id, disposition: form.elements['disp_'+n].value }))
      form.elements.reason.focus()
      return
    }
    if (type==='sales-rma-cancel') {
      dialog('Cancel RMA-' + String(id).padStart(4,'0'),`<form data-type="sales-rma-cancel">
        <input type="hidden" name="rmaId" value="${id}">
        <div class="fields">${input('reason','Cancellation reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">Confirm cancellation</button></div></form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    const r = records.find(r=>r.id===id)
    if (type==='paper') return paper(r)

    if (!items.length) return dialog('Add an item first',btn('item','New item'))
    const start = !r
    const heading = start ? salesLabels[type] : actions[type]
    const notes = {
      reserve:'We split the order across available stock. Adjust the quantities if needed. Match the required total for each item.',
      release:'Release all units that have not shipped. Earlier shipments stay on record.',
      ship:'Enter the quantities leaving now. Zero keeps that line reserved.',
      invoice:'Select whole shipments to bill together. Payment terms begin on the invoice date.',
      credit:'Enter only the units coming back to their original locations. Any excess payment becomes a refund due.',
      undoCash:'This creates an opposite entry for the full cash amount.',
      unship:'Return this whole shipment to reserved stock.'
    }
    let fields = start ?
      '<label>Customer<input name="party" required maxlength="120" list="buyers"></label><datalist id="buyers">'+
      customers.map(c=>option(c.name,c.name)).join('')+'</datalist>'+
      number('terms','Payment terms (days)',0,0)+input('project','Project (optional)','',false)+input('department','Department (optional)','',false) :
      `<input name="eventId" type="hidden" value="${r.id}">`
    let extra = ''
    const options=[]
    function quantity(line,place,max,value,label) {
      options.push({line,place})
      return `<label>${esc(label)}<input data-pick="${options.length-1}" type="number" required
        min="0" max="${max}" step="1" value="${value}"></label>`
    }
    if (start) extra='<div id="products"></div>'+(type==='estimate'?'<button type="button" id="add-product">Add item</button>':'')
    if (type==='reserve') {
      const free=stock.map(s=>freeStock(s))
      for (const l of r.rows) {
        let needed=l.qty
        extra+=`<fieldset><legend>${esc(product(l))} · ${l.qty} needed</legend><div class="fields">`
        stock.forEach((s,n)=>{
          if (s.itemId!==l.itemId) return
          const suggested=Math.min(free[n],needed)
          needed-=suggested
          free[n]-=suggested
          extra+=quantity(l,s,freeStock(s),suggested,location(s)+' · '+freeStock(s)+' free')
        })
        if (needed) return dialog('Not enough available stock',`<p>${esc(product(l))} needs ${needed} more units.
          Receive stock or release another order before reserving this quote.</p>`+btn('close','Close'))
        extra+='</div></fieldset>'
      }
    }
    if (type==='invoice') {
      fields+=number('taxRate','Sales tax (%)',0,0,0.01)
      const eligible=records.filter(d=>d.type==='ship' && d.remaining && ['party','terms','project','department'].every(k=>r[k]===d[k]))
      extra=`<input type="hidden" name="shipmentIds" value="${id}"><p>Included · ${title(r)} · ${money(r.amount)}</p>`
      if (eligible.length>1) extra+='<fieldset><legend>Other shipments for this customer</legend>'+
        eligible.filter(d=>d.id!==id).map(d=>`<label><input type="checkbox" name="shipmentIds" value="${d.id}">
        ${esc(title(d)+' · '+d.postingDate+' · '+d.description+' · '+money(d.amount))}</label>`).join('')+'</fieldset>'
    }
    if (type==='ship' || type==='credit') {
      extra='<div class="fields">'+r.rows.filter(l=>l.remaining).map(l=>quantity(l,null,l.remaining,
        type==='ship'?l.remaining:r.rows.length===1?1:0,product(l)+' · '+location(l)+' · '+money(l.price)+' each · '+l.remaining+' available')).join('')+'</div>'
    }
    if (type==='collect' || type==='refund') fields+=dollars('amount','Amount ($)',(Math.abs(r.balance)/100).toFixed(2))
    if (['release','decline','unship','undoCash','credit'].includes(type)) fields+=input('reason','Reason')
    fields+=input('person','Person (optional)','',false)
    dialog(heading,`<form data-type="${type}">
      ${r?'<p>'+esc(title(r)+' · '+r.party+' · '+r.description)+'</p>':''}
      ${notes[type]?'<p>'+notes[type]+'</p>':''}
      ${extra}<div class="fields">${fields}</div><p id="preview" aria-live="polite"></p>
      <p>Local record only. No payment or message is sent.</p><p role="alert"></p>
      <div class="actions">${btn('close','Cancel')}<button class="primary">${start?'Save '+heading.toLowerCase():heading}</button></div></form>`)
    const form = document.querySelector('dialog form'), f = form.elements
    const products=form.querySelector('#products')
    const cents=input=>Math.round(+input.value*100)
    function addProduct() {
      const row=document.createElement('div')
      row.className='fields proc-line'
      row.setAttribute('role','group')
      row.innerHTML=select('itemId','Item',items.map(i=>option(i.id,i.name+' · '+i.sku)).join(''))+
        number('qty','Quantity',1)+dollars('price','Unit price ($)')+'<small data-price-note></small>'+
        (products.children.length?'<button type="button">Remove item</button>':'')
      products.append(row)
      const itemSel=row.querySelector('select')
      const qtyIn=row.querySelector('[name=qty]')
      const priceIn=row.querySelector('[name=price]')
      const noteEl=row.querySelector('[data-price-note]')
      function applyPricing() {
        const it=items.find(i=>i.id===+itemSel.value)
        const qty=Math.max(1,+qtyIn.value || 1)
        const res=resolveCustomerPrice(entityPrices,it,f.party.value,qty,today)
        if (!priceIn.dataset.manual) priceIn.value=(res.price/100).toFixed(2)
        noteEl.textContent=res.rule ? ((res.rule.customer==='*'?'Tier':'Contract')+' price · min '+res.rule.minQty) : 'List price'
      }
      row.applyPricing=applyPricing
      priceIn.oninput=()=>{ priceIn.dataset.manual='1'; form.oninput() }
      itemSel.onchange=()=>{
        delete priceIn.dataset.manual
        applyPricing()
        form.oninput()
      }
      qtyIn.addEventListener('input',()=>{ applyPricing() })
      const remove=row.querySelector('button')
      if (remove) remove.onclick=()=>{row.remove(); form.oninput(); form.querySelector('#add-product').focus()}
      applyPricing()
      form.oninput()
      itemSel.focus()
    }
    if (start) {
      f.party.onchange = ()=>{
        f.terms.value=customers.find(c=>c.name.toLowerCase()===f.party.value.trim().toLowerCase())?.terms ?? 0
        for (const row of products.children) row.applyPricing?.()
        form.oninput()
      }
      f.party.addEventListener('input',()=>{
        for (const row of products.children) row.applyPricing?.()
        form.oninput()
      })
      if (type==='estimate') {
        form.querySelector('#add-product').onclick=addProduct
        form.salesLines=()=>[...products.children].map(row=>({itemId:+row.querySelector('select').value,
          qty:+row.querySelector('[name=qty]').value,price:cents(row.querySelector('[name=price]'))}))
      }
    }
    if (options.length) {
      const picks=[...form.querySelectorAll('[data-pick]')]
      if (picks.length===1) picks[0].name='qty'
      form.salesLines=()=>picks.flatMap((input,n)=>{
        const {line,place}=options[n]
        const pick={eventId:line.id,qty:+input.value}
        if (place) Object.assign(pick,{binId:place.binId,lot:place.lot,serial:place.serial})
        return pick.qty?[pick]:[]
      })
    }
    if (f.amount) f.amount.max=f.amount.value
    form.oninput=()=>{
      let qty=0,total=0,tax=0
      if (products) [...products.children].forEach((row,n)=>row.setAttribute('aria-label','Item line '+(n+1)))
      if (form.salesLines) {
        for (const pick of form.salesLines()) {
          const l=byId.get(pick.eventId)
          qty+=pick.qty
          total+=pick.qty*(pick.price ?? l.price)
          if (type==='credit' && Number.isSafeInteger(pick.qty)) {
            const part=n=>Number((BigInt(l.tax)*BigInt(n)+BigInt(l.qty)/2n)/BigInt(l.qty))
            tax+=part(l.qty-l.remaining+pick.qty)-part(l.qty-l.remaining)
          }
        }
      } else if (type==='invoice') {
        for (const key of new FormData(form).getAll('shipmentIds')) {
          const d=records.find(d=>d.id===+key)
          qty+=d.qty
          total+=d.amount
        }
        if (Number.isSafeInteger(cents(f.taxRate))) tax=Number((BigInt(total)*BigInt(cents(f.taxRate))+5000n)/10000n)
      } else if (start) {
        qty=+f.qty.value
        total=qty*cents(f.price)
      } else if (type==='release') {
        qty=r.remaining
        total=sum(r.rows,l=>l.remaining*l.price)
      } else {
        qty=f.amount?0:r.qty
        total=f.amount?cents(f.amount):r.amount
      }
      const preview=document.querySelector('#preview')
      preview.textContent = (qty?qty+' units · ':'')+money(total+tax)+(tax?' including '+money(tax)+' tax':'')
      if (options.length) {
        const first=form.querySelector('[data-pick]')
        let error=qty?'':'Enter a quantity for at least one item.'
        if (type==='reserve') {
          const picks=form.salesLines()
          for (const l of r.rows) {
            const selected=sum(picks,p=>p.eventId===l.id?p.qty:0)
            if (selected!==l.qty) {
              error=product(l)+' needs '+l.qty+' units. You selected '+selected+'.'
              break
            }
          }
        }
        first.setCustomValidity(error)
        if (error) preview.textContent=error
      }
    }
    if (start) addProduct()
    else form.oninput()
    form.querySelector('input:not([type=hidden]),select').focus()
  }
  return {panel,action,render}
}
