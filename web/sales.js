export const salesLabels = {
  lead:'Opportunity', estimate:'Customer quote', reserve:'Sales order', decline:'Declined offer',
  ship:'Shipment', release:'Released stock', unship:'Shipment reversal', invoice:'Customer invoice',
  collect:'Customer payment', credit:'Credit memo', refund:'Customer refund', undoCash:'Cash correction'
}

export function salesDesk({data,entityId,company,items,directory,btn,table,esc,option,binName,dialog,
  money,number,input,select,dollars,sum,match}) {
  const records = data.sales.filter(r=>r.entityId===entityId).reverse()
  const customers = directory.filter(c=>c.kind==='customer')
  const today = new Date().toISOString().slice(0,10)
  const stock = data.stock.filter(s=>s.qty>s.reserved)
  const title = r=>salesLabels[r.type]+' #'+r.id
  const late = r=>r.balance>0 && r.due<today
  const totals = `<p>Customers owe <b>${money(sum(records,r=>Math.max(0,r.balance)))}</b>
    · Past due <b>${money(sum(records,r=>late(r)?r.balance:0))}</b>
    · Refunds due <b>${money(sum(records,r=>Math.max(0,-r.balance)))}</b></p>`
  const panel = `<section class="proc-panel"><div class="bar"><h2>Orders and collections</h2>
    <div class="actions">${btn('lead','Add opportunity')}${btn('estimate','New quote')}</div></div>
    ${totals}<div id="sales-tasks"></div></section>`
  const actions = {estimate:'Make quote',reserve:'Reserve stock',decline:'Decline',release:'Release',
    ship:'Ship',unship:'Undo shipment',invoice:'Invoice',collect:'Record payment',credit:'Return goods',
    refund:'Record refund',undoCash:'Correct cash'}
  function render() {
    const rows = []
    const history = [], csv = []
    for (const r of records) {
      if (!match(r.description,r.party,r.id,title(r),r.project,r.lot,r.serial,r.due,r.reason)) continue
      csv.push([r.id,r.postingDate,salesLabels[r.type],r.party,r.description,r.lot,r.qty,money(r.amount),
        r.person,r.department,r.reason,r.due,r.type==='invoice'?money(r.balance):'',r.sourceId ?? ''])
      const active = r.remaining>0
      const buttons = (...types)=>types.map(t=>btn(t,actions[t],r.id)).join('')
      let todo = '', status = ''
      if (active && r.type==='lead') todo=buttons('estimate','decline')
      if (active && r.type==='estimate') todo=buttons('reserve','decline')
      if (active && r.type==='reserve') {
        todo=buttons('ship','release')
        status=r.remaining+' reserved'
      }
      if (active && r.type==='ship') {
        todo=buttons('invoice','unship')
        status=r.qty+' shipped'
      }
      if (r.type==='invoice') {
        status = !r.balance ? 'Settled' : r.balance<0 ? 'Refund '+money(-r.balance) :
          money(r.balance)+' · '+(late(r)?'Past due ':'Due ')+r.due
        if (r.balance) todo=buttons(r.balance>0?'collect':'refund')
        if (active) todo+=buttons('credit')
      }
      const doc = btn('paper',title(r),r.id)+'<small class="mobile-sale">'+esc(r.party+' · '+r.description)+'</small>'
      const name = esc(r.party)+'<small>'+esc(r.description)+'</small>'
      if (todo && (r.type!=='invoice' || r.balance)) rows.push([doc,name,status || r.qty+' units',todo])
      history.push([doc,name,money(r.amount),status,btn('trace','Trace',r.id)+
        (r.type==='invoice' && !r.balance && active ? buttons('credit') : '')+
        (['collect','refund'].includes(r.type) && active ? buttons('undoCash') : '')])
    }
    document.querySelector('#sales-tasks').innerHTML =
      table(['Document','Customer','Status',''],rows,'No open steps. Start with New quote or use New sale for an immediate cash purchase.') +
      (history.length ? `<details><summary>All sales documents and corrections (${history.length})</summary>
        ${table(['Document','Customer','#Amount','Status',''],history)}</details>` : '')
    return csv
  }
  function paper(r) {
    const pick = r.type==='reserve', pack = r.type==='ship'
    const name = pick?'Picking list':pack?'Packing slip':salesLabels[r.type]
    const i = items.find(i=>i.id===r.itemId)
    const refs = [r.binId && binName(r.binId),r.lot && 'Lot '+r.lot,r.serial && 'Serial '+r.serial].filter(Boolean)
    const cash = ['collect','refund','undoCash'].includes(r.type)
    const next = records.filter(d=>d.sourceId===r.id)
    dialog(name,`<article class="proc-paper"><h2>${esc(company(entityId))}</h2><h3>${name} #${r.id} · ${r.postingDate}</h3>
      <p>${esc(r.party)}${r.sourceId ? ' · From entry '+r.sourceId:''}</p>
      ${refs.length?'<p>'+esc(refs.join(' · '))+'</p>':''}
      ${cash?'':table(['Item','#Units','Unit',...(pick||pack?[]:['#Price'])],
        [[esc(i.sku+' · '+r.description),pick?r.remaining:r.qty,esc(i.unit),...(pick||pack?[]:[money(r.price)])]])}
      ${r.tax?'<p>Sales tax · '+money(r.tax)+'</p>':''}
      ${pick || pack?'':'<h3>Amount · USD '+money(r.amount)+'</h3>'}
      ${r.due?'<p>Due '+r.due+' · '+(r.balance<0?'Refund owed ':'Balance ')+money(Math.abs(r.balance))+'</p>':''}
      ${r.type==='estimate'?'<p>Payment due in '+r.terms+' days from invoice.</p>':''}
      ${r.reason?'<p>'+esc(r.reason)+'</p>':''}
      ${next.length?'<p>Related documents · '+next.map(title).join(' · ')+'</p>':''}</article>
      <div class="actions">${btn('trace','Trace',r.id)}${btn('print-sale','Print or save PDF','','primary')}</div>`)
  }
  function action(type,id) {
    const r = records.find(r=>r.id===id)
    if (type==='paper') return paper(r)

    if (!items.length) return dialog('Add an item first',btn('item','New item'))
    const start = !r
    const heading = start ? salesLabels[type] : actions[type]
    const notes = {
      reserve:'This holds the whole quantity in one location. Choose a bin with enough free stock.',
      release:'Release all units that have not shipped. Earlier shipments stay on record.',
      ship:'Shipping removes units from stock. Invoice this shipment separately.',
      invoice:'Invoice this shipment in full. Payment terms begin today.',
      credit:'Receive the returned units into their original location. Any excess payment becomes a refund due.',
      undoCash:'This creates an opposite entry for the full cash amount.'
    }
    let fields = start ? select('itemId','Item',items.map(i=>option(i.id,i.name+' · '+i.sku)).join('')) +
      '<label>Customer<input name="party" required maxlength="120" list="buyers"></label><datalist id="buyers">'+
      customers.map(c=>option(c.name,c.name)).join('')+'</datalist>'+number('qty','Quantity',1)+dollars('price','Unit price ($)')+
      number('terms','Payment terms (days)',0,0)+input('project','Project (optional)','',false)+input('department','Department (optional)','',false) :
      `<input name="eventId" type="hidden" value="${r.id}">`
    if (type==='reserve') {
      const choices = stock.filter(s=>s.itemId===r.itemId && s.qty-s.reserved>=r.qty)
      if (!choices.length) return dialog('Not enough available stock','<p>Receive stock or move the required units into one bin and lot. Each serialized unit needs its own quote.</p>'+btn('close','Close'))
      fields += select('place','Reserve from',choices.map(s=>option(stock.indexOf(s),
        [binName(s.binId),s.lot,s.serial,(s.qty-s.reserved)+' free'].filter(Boolean).join(' · '))).join(''))
    }
    if (type==='invoice') fields+=number('taxRate','Sales tax (%)',0,0,0.01)
    if (type==='ship' || type==='credit') fields+=number('qty',type==='ship'?'Units to ship':'Returned units',type==='ship'?r.remaining:1)
    if (type==='collect' || type==='refund') fields+=dollars('amount','Amount ($)',(Math.abs(r.balance)/100).toFixed(2))
    if (['release','decline','unship','undoCash','credit'].includes(type)) fields+=input('reason','Reason')
    fields+=input('person','Person (optional)','',false)
    dialog(heading,`<form data-type="${type}">
      ${r?'<p>'+esc(title(r)+' · '+r.party+' · '+r.description)+'</p>':''}
      ${notes[type]?'<p>'+notes[type]+'</p>':''}
      <div class="fields">${fields}</div><p id="preview" aria-live="polite"></p>
      <p>Local record only. No payment or message is sent.</p><p role="alert"></p>
      <div class="actions">${btn('close','Cancel')}<button class="primary">${start?'Save '+heading.toLowerCase():heading}</button></div></form>`)
    const form = document.querySelector('dialog form'), f = form.elements
    if (start) {
      f.itemId.onchange = ()=>{ f.price.value=(items.find(i=>i.id===+f.itemId.value).price/100).toFixed(2); form.oninput() }
      f.party.onchange = ()=>{ f.terms.value=customers.find(c=>c.name.toLowerCase()===f.party.value.trim().toLowerCase())?.terms ?? 0 }
    } else if (f.qty) f.qty.max=r.remaining
    if (f.amount) f.amount.max=f.amount.value
    form.oninput=()=>{
      const qty = +(f.qty?.value ?? (type==='release'?r.remaining:r?.qty))
      const total = f.amount ? Math.round(+f.amount.value*100) : type==='undoCash'?r.amount:qty*(r?.price ?? Math.round(+f.price.value*100))
      const tax = f.taxRate ? Math.round(total*Math.round(+f.taxRate.value*100)/10000) :
        type==='credit' && qty>0 && Number.isSafeInteger(qty) ?
          Math.round(r.tax*(r.qty-r.remaining+qty)/r.qty)-Math.round(r.tax*(r.qty-r.remaining)/r.qty) : 0
      document.querySelector('#preview').textContent = (qty?qty+' units · ':'')+money(total+tax)+(tax?' including '+money(tax)+' tax':'')
    }
    if (start) f.itemId.onchange()
    else form.oninput()
    form.querySelector('input:not([type=hidden]),select').focus()
  }
  function place(index) {
    const {binId,lot,serial}=stock[index]
    return {binId,lot,serial}
  }
  return {panel,action,render,place}
}
