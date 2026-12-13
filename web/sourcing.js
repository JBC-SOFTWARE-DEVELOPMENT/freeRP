export function sourcing({actor,data,entityId,btn,esc,table,list,input,money,dialog}) {
  const owner=actor.role==='owner'
  const personal=actor.role==='requester'
  const company=owner?data.entities.find(c=>c.id===entityId)?.name:data.company
  const items=data.items?.filter(i=>!owner || i.entityId===entityId) ?? []
  const requests=data.requisitions.filter(r=>r.entityId===entityId)
  const today=new Date().toISOString().slice(0,10)
  const action=(name,label,id,cls)=>btn('src-'+name,label,id,cls)
  const closed=r=>r.withdrawn || r.purchaseId
  const editable=r=>!data.disabledWorkflow && !closed(r) && !r.pending
  const status=r=>r.withdrawn?'Withdrawn':r.purchaseId?'PO-M'+String(r.purchaseId).padStart(4,'0'):
    r.pending?'Awaiting approval':r.rfqs?.some(q=>q.offers.length)?'Offers received':r.rfqs?.length?'Awaiting offers':'Requested'
  const rows=records=>list(records===open?'open requisitions':'past requisitions',['Request','Needed','From','Department','#Items','Progress'],records.map(r=>[
    action('view','REQ-'+r.id,r.id),r.needed,esc(r.operator),esc(r.department),r.lines.length,status(r)
  ]),'No open requisitions.')
  const open=requests.filter(r=>!closed(r))
  const panel=`<section><div class="bar"><h2>Purchase requisitions (${open.length})</h2>
    ${data.disabledWorkflow?'':action('new','New requisition')}</div>
    <p>List the parts you need before placing an order. ${personal?'Your buyer can ask suppliers for prices.':'Compare replies and choose a supplier when ready.'}</p>
    ${rows(open)}${open.length<requests.length?'<details><summary>Ordered and withdrawn</summary>'+rows(requests.filter(closed))+'</details>':''}
    </section>`
  const date=(key,label,max='')=>`<label>${label}<input type="date" name="${key}" min="${today}" ${max?'max="'+max+'"':''} required></label>`
  const lineTable=r=>table(['SKU','Requested item','#Quantity','Unit'],r.lines.map(l=>[esc(l.sku),esc(l.name),l.qty,esc(l.unit)]))
  const total=(r,o)=>o.lines.reduce((n,l)=>n+l.cost*r.lines.find(i=>i.itemId===l.itemId).qty,0)
  const expired=o=>o.validThrough<today || o.promised<today
  const form=(name,title,r,fields,label)=>dialog(title,`<form data-type="src-${name}" data-request="${r?.id ?? ''}">
    <div class="stack">${fields}</div><p role="alert"></p>
    <div class="actions">${r?action('view','Back',r.id):btn('close','Cancel')}<button class="primary">${label}</button></div></form>`)
  function create() {
    if (!items.length) return dialog('No items yet','<p>Add items to the company catalog first.</p>'+btn('close','Close'))
    form('requisition','New requisition',null,`<p>Enter quantities only for the items you need. This does not order stock.</p>
      ${date('needed','Needed by')}${input('reason','Why do you need these parts? (internal)')}
      <div class="fields">${input('project','Project (optional)','',false)}
      ${actor.department?'':input('department','Department (optional)','',false)}</div>
      <label>Find an item<input type="search" id="find-item" placeholder="Item name or SKU"></label>
      <div id="needed-items">${items.map(i=>`<label>${esc(i.sku+' · '+i.name+' ('+i.unit+')')}
        <input type="number" min="0" max="1000000" placeholder="0" data-item="${i.id}"></label>`).join('')}</div>`,'Submit requisition')
    const search=document.querySelector('#find-item')
    search.oninput=()=>{
      for (const label of document.querySelectorAll('#needed-items label')) {
        label.hidden=!label.textContent.toLowerCase().includes(search.value.trim().toLowerCase()) && !label.querySelector('input').value
      }
    }
  }
  function show(r) {
    const active=editable(r)
    const offers=(r.rfqs ?? []).flatMap(q=>q.offers.map((o,n)=>({...o,replaced:n>0,supplier:q.supplier,total:total(r,o)})))
      .sort((a,b)=>a.total-b.total || a.promised.localeCompare(b.promised))
    dialog('Requisition REQ-'+r.id,`<p><b>${status(r)}</b> · Needed by ${r.needed}</p>
      <p>${esc([r.operator,r.department,r.project].filter(Boolean).join(' · '))} · ${esc(r.reason)}</p>
      ${lineTable(r)}
      ${r.withdrawn?'<p>Withdrawn on '+r.withdrawnAt.slice(0,10)+' · '+esc(r.withdrawn)+'</p>':''}
      ${personal?'':`<div class="bar"><h3>Supplier requests</h3>${active?action('invite','Ask for a quote',r.id):''}</div>
      ${table(['Supplier','Reply by','',''],r.rfqs.map(q=>[esc(q.supplier),q.deadline,action('paper','RFQ-'+q.id,q.id),
        active?action('reply','Record offer',q.id):'']),'Choose a supplier to prepare a printable request.')}
      ${offers.length?'<h3>Compare offers</h3>'+table(['Supplier','#Total','Delivery','Valid through',''],offers.map(o=>[
        esc(o.supplier)+'<small>'+esc(o.ref)+'</small>',money(o.total),o.promised+(o.promised>r.needed?' · Late':''),o.validThrough,
        action('compare',o.id===r.offerId?'Selected':o.replaced?'Earlier':expired(o)?'Expired':'Review',o.id)])):''}
      ${r.selectionReason?'<p>Selection reason · '+esc(r.selectionReason)+'</p>':''}`}
      <div class="actions">${btn('close','Close')}${active && (owner || r.operator===actor.login)?action('withdraw','Withdraw',r.id):''}</div>`)
  }
  function paper(r,q) {
    dialog('Request for quotation',`<article class="proc-paper">
      <h2>${esc(company)}</h2><h3>Request for quotation · RFQ-${q.id}</h3>
      <p>For <b>${esc(q.supplier)}</b></p><p>Reply by ${q.deadline} · Delivery needed by ${r.needed}</p>
      ${lineTable(r)}${q.message?'<p>'+esc(q.message)+'</p>':''}
      <p>Please include your reference, unit prices in USD, delivery date and the date your offer expires.</p>
      <p>For pricing only. Please wait for a purchase order before shipping.</p>
      ${closed(r)?'<p>Historical copy · This request is closed.</p>':''}</article>
      <div class="actions">${action('view','Back',r.id)}${action('print','Print request',q.id,'primary')}</div>`)
  }
  function review(r,q,o) {
    const fields=`<p>${esc(q.supplier)} · ${esc(o.ref)} · RFQ-${q.id}</p>
      <p>Recorded by ${esc(o.operator)} on ${o.created.slice(0,10)} · Valid through ${o.validThrough}</p>
      <p>Delivery ${o.promised} · Needed ${r.needed}${o.promised>r.needed?' · <b>Arrives late</b>':''}</p>
      ${table(['Item','#Quantity','#Price','#Total'],r.lines.map(l=>{
        const cost=o.lines.find(i=>i.itemId===l.itemId).cost
        return [esc(l.sku+' · '+l.name),l.qty,money(cost),money(cost*l.qty)]
      }))}<h3>Order total · ${money(total(r,o))}</h3>`
    if (!editable(r) || expired(o) || q.offers[0].id!==o.id) return dialog('Offer details',fields+action('view','Back',r.id))
    const approval=!owner || data.rules?.findLast(v=>v.entityId===entityId)?.purchases
    form('purchase','Review supplier offer',r,fields+`<input type="hidden" name="offerId" value="${o.id}">`+
      input('reason','Why this offer? (internal)')+'<p>All requested quantities will be included. Nothing is sent to suppliers.</p>',
      approval?'Request approval':'Create purchase order')
  }
  function act(name,id) {
    if (name==='new') return create()
    if (name==='print') return window.print()
    if (['view','invite','withdraw'].includes(name)) {
      const r=requests.find(r=>r.id===id)
      if (name==='view') return show(r)
      if (name==='withdraw') return form('withdraw','Withdraw REQ-'+id,r,input('reason','Reason for withdrawal'),'Withdraw requisition')
      return form('rfq','Ask for a quote',r,`<p>REQ-${id} · Needed by ${r.needed}. Only the supplier note and requested items appear with the dates on the printout.</p>
        ${input('supplier','Supplier')}${date('deadline','Reply by',r.needed)}${input('message','Supplier note (optional)','',false)}
        <p>Save a printable request. Nothing is sent automatically.</p>`,'Prepare request')
    }
    for (const r of requests) for (const q of r.rfqs ?? []) {
      if (name==='compare') {
        const offer=q.offers.find(o=>o.id===id)
        if (offer) return review(r,q,offer)
      } else if (q.id===id) {
        if (name==='paper') return paper(r,q)
        return form('offer','Record offer from '+q.supplier,r,`<input type="hidden" name="rfqId" value="${q.id}">
          ${q.offers.length?'<p>A new offer replaces this supplier’s earlier offer for this request. The earlier version stays in history.</p>':''}
          ${input('ref','Supplier quote reference')}<div class="fields">${date('promised','Delivery date')}${date('validThrough','Offer valid through')}</div>
          ${r.lines.map(l=>`<label>${esc(l.sku+' · '+l.name)} · ${l.qty} × price per ${esc(l.unit)} ($)
            <input type="number" data-item="${l.itemId}" min="0.01" step="0.01" max="10000000" required></label>`).join('')}`,'Save offer')
      }
    }
  }
  function command(form) {
    const type=form.dataset.type.slice(4)
    const fields=Object.fromEntries(new FormData(form))
    if (type==='purchase') return {type,offerId:+fields.offerId,reason:fields.reason}
    if (type==='offer') fields.rfqId=+fields.rfqId
    if (form.dataset.request) fields.requisitionId=+form.dataset.request
    if (['offer','requisition'].includes(type)) fields.lines=Array.from(form.querySelectorAll('[data-item]'))
      .filter(i=>+i.value>0).map(i=>({itemId:+i.dataset.item,...(type==='offer'?{cost:Math.round(+i.value*100)}:{qty:+i.value})}))
    return {type,...fields}
  }
  return {panel,act,command}
}
