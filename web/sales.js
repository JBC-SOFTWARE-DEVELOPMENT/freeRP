export const salesLabels = {
  lead:'Opportunity', estimate:'Customer quote', reserve:'Sales order', decline:'Declined offer',
  ship:'Shipment', release:'Released stock', unship:'Shipment reversal', invoice:'Customer invoice',
  collect:'Customer payment', credit:'Credit memo', refund:'Customer refund', undoCash:'Cash correction'
}

export function salesDesk({data,entityId,company,items,directory,btn,table,list,search,esc,option,binName,dialog,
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
  const stock = data.stock.filter(s=>s.qty>s.reserved)
  const title = r=>salesLabels[r.type]+' #'+r.documentId
  const location = l=>[l.binId && binName(l.binId),l.lot && 'Lot '+l.lot,l.serial && 'Serial '+l.serial].filter(Boolean).join(' · ')
  const catalog=new Map(items.map(i=>[i.id,i]))
  const product = l=>catalog.get(l.itemId).sku+' · '+l.description
  const late = r=>r.balance>0 && r.due<today
  const totals = `<p>Customers owe <b>${money(sum(records,r=>Math.max(0,r.balance)))}</b>
    · Past due <b>${money(sum(records,r=>late(r)?r.balance:0))}</b>
    · Refunds due <b>${money(sum(records,r=>Math.max(0,-r.balance)))}</b></p>`
  const panel = `<section class="proc-panel"><div class="bar"><h2>Orders and collections</h2>
    <div class="actions">${btn('lead','Add opportunity')}${btn('estimate','New quote')}</div></div>
    ${totals}${search('sales and documents')}<div id="sales-tasks"></div></section>`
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
      history.push([doc,name,money(r.amount),status,btn('trace','Trace',r.id,'',context)+
        (r.type==='invoice' && !r.balance && active ? buttons('credit') : '')+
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
  function action(type,id) {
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
      const free=stock.map(s=>s.qty-s.reserved)
      for (const l of r.rows) {
        let needed=l.qty
        extra+=`<fieldset><legend>${esc(product(l))} · ${l.qty} needed</legend><div class="fields">`
        stock.forEach((s,n)=>{
          if (s.itemId!==l.itemId) return
          const suggested=Math.min(free[n],needed)
          needed-=suggested
          free[n]-=suggested
          extra+=quantity(l,s,s.qty-s.reserved,suggested,location(s)+' · '+(s.qty-s.reserved)+' free')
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
        number('qty','Quantity',1)+dollars('price','Unit price ($)')+(products.children.length?'<button type="button">Remove item</button>':'')
      products.append(row)
      const item=row.querySelector('select')
      item.onchange=()=>{
        row.querySelector('[name=price]').value=(items.find(i=>i.id===+item.value).price/100).toFixed(2)
        form.oninput()
      }
      const remove=row.querySelector('button')
      if (remove) remove.onclick=()=>{row.remove(); form.oninput(); form.querySelector('#add-product').focus()}
      item.onchange()
      item.focus()
    }
    if (start) {
      f.party.onchange = ()=>{ f.terms.value=customers.find(c=>c.name.toLowerCase()===f.party.value.trim().toLowerCase())?.terms ?? 0 }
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
