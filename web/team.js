import { bindUnits, conversion, unitOptions } from './units.js'

const roles={buyer:'Buyer',requester:'Parts requester',receiver:'Receiver',bookkeeper:'Supplier billing',seller:'Cashier',approver:'Purchase approver',treasurer:'Payment approver'}
export function teamDesk({actor,data,entityId,table,btn,dialog,esc,money,input,number,select,option,stats,labels,requests}) {
  const owner=actor.role==='owner'
  const staff=data.users?.filter(u=>u.entityId===entityId)
  const rules=data.rules?.findLast(r=>r.entityId===entityId)
  const tasks=data.tasks.filter(t=>t.entityId===entityId)
  const assignments=data.assignments.filter(t=>t.entityId===entityId)
  const action=(key,name,id='',cls='')=>btn('team-'+key,name,id,cls)
  const bins=()=>select('binId','Location',data.bins.map(b=>option(b.id,b.warehouse+' / '+b.name)).join(''))
  const summary=t=>JSON.parse(t.summary)
  function queue() {
    const pending=tasks.filter(t=>!t.outcome)
    const rows=list=>list.map(t=>[
      action('review',(t.type==='pay'?'Payment':'Purchase')+' #'+t.id,t.id),
      esc(summary(t).supplier),money(t.amount),esc(t.requester),esc(t.reviewer),esc(t.outcome || 'Pending')])
    const names=['Request','Supplier','#Total','From','Assigned to','State']
    const openTasks=assignments.filter(t=>!t.outcome)
    const taskRows=list=>list.map(t=>[esc(t.title),esc(t.assigned),t.due,
      t.outcome?esc(t.outcome+' · '+t.note):action('resolve',owner?'Cancel task':'Mark done',t.id)])
    const taskNames=['Task','Assigned to','Due','']
    return `<section><div class="bar"><h2>Tasks (${openTasks.length})</h2>${owner?action('assign','Assign task'):''}</div>
      ${table(taskNames,taskRows(openTasks),'No open tasks.')}
      ${assignments.length>openTasks.length?'<details><summary>Completed and cancelled</summary>'+table(taskNames,taskRows(assignments.filter(t=>t.outcome)))+'</details>':''}
      </section><section><div class="bar"><h2>Requests (${pending.length})</h2>${btn('reload','Refresh')}</div>
      ${table(names,rows(pending),'No pending requests.')}
      ${tasks.length>pending.length?'<details><summary>Decision history</summary>'+table(names,rows(tasks.filter(t=>t.outcome)))+'</details>':''}</section>`
  }
  function admin() {
    const people=staff.filter(u=>!u.disabled)
    return stats([['Active staff',people.length],['My approvals',tasks.filter(t=>t.assignee===actor.id && !t.outcome).length],
      ['Purchase review',rules?.purchases?'On':'Staff'],['Payment review',rules?.payments?'On':'Staff']])+
      queue()+`<section><div class="bar"><h2>Staff access</h2>${action('invite','Add staff','','primary')}</div>
      ${table(['Username','Role','Department','Status',''],staff.map(u=>[esc(u.login),roles[u.role],esc(u.department || 'All'),
        u.disabled?'Disabled':u.mustChange?'Invited':'Active',u.disabled?'':action('reset','Reset',u.id)+action('disable','Disable',u.id)]),'No staff accounts in this company yet.')}
      <p>Every staff purchase and supplier payment needs another person’s review. Turn on review for the owner to require it for everyone.</p>
      ${action('rules','Approval rules')}
      <details><summary>Rule history</summary>${table(['Recorded','Owner purchases','Owner payments','Changed by'],
        data.rules.filter(r=>r.entityId===entityId).reverse().map(r=>[new Date(r.created).toLocaleString(),r.purchases?'Review':'Direct',r.payments?'Review':'Direct',esc(r.actor)]))}</details>
      <details><summary>Account history · all companies</summary>${table(['Recorded','By','Action','Account'],
        data.teamLog.map(e=>[new Date(e.created).toLocaleString(),esc(e.actor),esc(e.action),esc(e.target)]))}</details></section>`
  }
  function work() {
    const role=actor.role
    const name=roles[role]
    const receive=role==='receiver'
    let body=data.disabledWorkflow?'<p>Your company has turned off '+esc(data.disabledWorkflow)+'. You can still check your history and tasks.</p>':''
    if (role==='buyer' && data.items) body=table(['Item','Supplier','#Unit cost',''],data.items.map(i=>[esc(i.sku+' · '+i.name),esc(i.supplier),
      money(i.cost),action('order','Request',i.id)]))
    if (data.orders) body=table(['Order','Item','Supplier',receive?'#Open':'#Unbilled',''],data.orders.map(o=>
      ['#'+o.id,esc(o.description),esc(o.supplier),receive?o.open:o.unbilled,action(receive?'receive':'bill',receive?'Receive':'Bill',o.id)]))
    if (data.bills) body+='<h3>Unpaid bills</h3>'+table(['Invoice','Supplier','Due','#Balance',''],data.bills.map(b=>
      [esc(b.ref),esc(b.supplier),b.due,money(b.balance),action('pay','Request payment',b.id)]))
    if (data.stock) body=table(['Item','Location','Lot / serial','#Free','#Price',''],data.stock.map((s,n)=>{
      const b=data.bins.find(b=>b.id===s.binId)
      return [esc(s.sku+' · '+s.name),esc(b.warehouse+' / '+b.name),esc([s.lot,s.serial].filter(Boolean).join(' / ')),
        s.available,money(s.price),action('sale','Sell',n)]
    }))
    return `<header><h1>${esc(data.company)}</h1>${btn('password','Change passphrase')}${btn('logout','Sign out')}</header>
      <p>${esc(actor.login)} · ${name} · ${esc(actor.department || 'All departments')}</p>
      ${queue()}${requests?.panel ?? ''}${body?'<section><div class="bar"><h2>'+name+' workspace</h2></div>'+body+'</section>':''}
      <section><h2>My recent activity</h2>${table(['Date','Entry','Action','#Units'],data.activity.map(r=>
        [r.postingDate,'#'+r.id,esc(labels[r.type]),r.qty]))}</section>`
  }
  const hidden=(name,id)=>`<input type="hidden" name="${name}" value="${esc(id)}">`
  function open(type,id) {
    let title='',hint='',fields='',submit='Save',product
    if (type==='assign') {
      const people=staff.filter(u=>!u.disabled)
      if (!people.length) return dialog('Add staff first',action('invite','Add staff'))
      title='Assign task'
      fields=input('title','What needs doing?')+select('assignee','Assigned to',people.map(u=>option(u.id,u.login)).join(''))+
        '<label>Due date<input type="date" name="due" required></label>'
      submit='Assign'
    } else if (type==='resolve') {
      title=owner?'Cancel task':'Mark done'
      hint=assignments.find(t=>t.id===id).title
      fields=hidden('taskId',id)+input('note',owner?'Cancellation reason':'Completion note')
    } else if (type==='review') {
      const t=tasks.find(t=>t.id===id)
      const s=summary(t)
      const canDecide=t.assignee===actor.id && !t.outcome
      const paused=owner ? data.moduleChanges.findLast(c=>c.entityId===entityId)?.enabled.includes('purchasing')===false :
        data.disabledWorkflow==='purchasing'
      const cancel=!t.outcome && (owner || t.requestedBy===actor.id)
      const review=`<p>${esc(s.supplier)} · ${money(t.amount)} · ${esc(t.department || 'No department')}</p>
        ${s.selection?`<p>REQ-${s.selection.requisitionId} by ${esc(s.selection.operator)} · RFQ-${s.selection.rfqId} · ${esc(s.selection.ref)}</p>
          <p>Needed ${s.selection.needed} · Offer valid through ${s.selection.validThrough} · ${esc(s.selection.reason)}</p>`:''}
        <p>Requested by ${esc(t.requester)} · Assigned to ${esc(t.reviewer)}</p>
        <p>${esc([s.project,s.date && 'Posting date '+s.date,s.promised && 'Promised '+s.promised].filter(Boolean).join(' · '))}</p>
        ${table(['Item','Reference','#Units','#Amount'],s.lines.map(l=>[esc(l.sku+' · '+l.name)+(l.entered?'<small>'+esc(l.entered)+'</small>':''),esc(l.ref || ''),l.qty,money(l.amount)]))}
        ${t.outcome?'<p>'+esc(t.outcome+' by '+t.decidedBy+' · '+t.reason)+'</p>':''}`
      title=(t.type==='pay'?'Payment':'Purchase')+' request #'+id
      if (!canDecide && !cancel) return dialog(title,review)
      if (paused) hint='Purchasing is off. Approval is paused until the owner enables it again.'
      fields=review+hidden('requestId',id)+select('outcome','Decision',canDecide?
        option('','Choose a decision')+(paused?'':option('approved','Approve and post'))+option('rejected','Reject'):option('cancelled','Cancel request'))+
        input('reason','Reason')
      submit='Confirm decision'
      type='decision'
    } else if (type==='rules') {
      title='Approval rules'
      hint='Owner requests need a separate staff reviewer. Add a purchase approver or payment approver first.'
      fields=`<fieldset><legend>Require review for owner actions</legend>
        <label><input type="checkbox" name="purchases" ${rules?.purchases?'checked':''}>Purchase orders</label>
        <label><input type="checkbox" name="payments" ${rules?.payments?'checked':''}>Supplier payments</label></fieldset>`
    } else if (type==='invite') {
      title='Add staff'
      fields=input('login','Username')+select('role','Role',Object.entries(roles).map(([k,v])=>option(k,v)).join(''))+
        input('department','Department (blank for all)','',false)
      hint='Department names must match the order exactly. Catalog and bin stock are shared within the company.'
      submit='Create account'
    } else if (type==='disable' || type==='reset') {
      const u=staff.find(u=>u.id===id)
      title=type==='reset'?'Reset staff access':'Disable staff access'
      hint='This signs '+u.login+' out immediately. Their history stays visible.'
      fields=hidden('login',u.login)
      submit=type==='reset'?'Reset passphrase':'Disable account'
    } else if (type==='order') {
      const i=data.items.find(i=>i.id===id)
      product=i
      title='Purchase request'
      hint=i.name+' · '+i.supplier+' · '+money(i.cost)+' per '+i.unit
      fields=hidden('itemId',id)+number('qty','Units',1)+input('project','Project (optional)','',false)
      submit='Request approval'
    } else if (type==='receive' || type==='bill') {
      const o=data.orders.find(o=>o.id===id)
      if (type==='receive' && !o.serialized) product=o
      title=type==='bill'?'Match bill':'Receive stock'
      hint=o.description+' · '+o.supplier+' · Order #'+id
      fields=hidden('orderId',id)+number('qty','Units',type==='bill'?o.unbilled:o.serialized?1:o.open)+
        (type==='bill'?input('ref','Invoice reference')+number('cost','Invoice unit price ($)',(o.cost/100).toFixed(2),0.01,0.01):
          bins()+input('lot','Lot (optional)','',false)+(o.serialized?input('serial','Serial number'):''))
      submit=type==='bill'?'Post bill':'Post receipt'
    } else if (type==='pay') {
      const b=data.bills.find(b=>b.id===id)
      title='Payment request'
      hint=b.ref+' · '+b.supplier+' · '+money(b.balance)+' due. No funds move.'
      fields=hidden('billId',id)+number('amount','Amount ($)',(b.balance/100).toFixed(2),0.01,0.01)
      submit='Request approval'
    } else if (type==='sale') {
      const s=data.stock[id]
      if (!s.serialized) product=s
      title='Cash sale'
      hint=s.name+' · '+money(s.price)+' per '+s.unit+' · '+s.available+' available'
      fields=['itemId','binId','lot','serial'].map(k=>hidden(k,s[k])).join('')+
        number('qty','Units',1)+input('party','Customer')+number('taxRate','Sales tax (%)',0,0,0.01)
      submit='Record sale'
    }
    const units=product && (product.pack>1 || product.conversions)
    if (units) fields+=select('quantityUnit','Quantity entered in',unitOptions(product,option))+'<output></output>'
    dialog(title,`<form data-type="${type}" data-team="true"><p>${esc(hint)}</p><div class="stack">${fields}</div>
      <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">${submit}</button></div></form>`)
    if (units) {
      const form=document.querySelector('dialog form'), f=form.elements
      form.oninput=()=>{
        const qty=+f.qty.value*conversion(product,f.quantityUnit.value).factor
        form.querySelector('output').textContent=qty+' '+product.unit+(type==='receive'?' · '+product.open+' open':
          ' · '+money(qty*(product.cost ?? product.price))+' before tax')
      }
      bindUnits(product,f.quantityUnit,f.qty,form.oninput)
      form.oninput()
    }
  }
  return {admin,work,open}
}
