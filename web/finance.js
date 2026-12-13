import { statements, journalShape, cashLabels } from './statements.js'

export const financeLabels = {account:'Account',opening:'Opening balance',journal:'Journal entry',budget:'Budget',
  classifyCash:'Cash flow category',
  reconcile:'Bank reconciliation',undoReconcile:'Reconciliation correction',closePeriod:'Period close',reopen:'Reopening'}
const kinds = {bank:'Cash or bank',asset:'Asset',liability:'Liability',equity:'Equity',income:'Income',expense:'Expense'}
const reports = {profit:'Profit and loss',position:'Balance sheet',cash:'Cash flow',aging:'Who owes what',trial:'Trial balance',tax:'Sales tax',bank:'Bank statements'}
const today = ()=>new Date().toISOString().slice(0,10)
let month=today().slice(0,7), annual=false, view='profit'
const cents = n=>Math.round(Number(n)*100)

export function financeDesk({data,entityId,events,labels,enabled,btn,table,list,esc,option,dialog,
  money,number,input,select,sum,stats,saveCsv}) {
  const scoped = r=>r.entityId===entityId
  const history = data.periods.filter(scoped).reverse()
  const locked = history[0]?.through
  const entries = new Map(events.map(e=>[e.id,e]))
  const bank = data.statements.filter(scoped).reverse()
  const active = bank.filter(r=>!r.undoId && !bank.some(s=>s.undoId===r.id))
  const trace = id=>btn('trace','Entry '+id,id,'entry')
  const action = (name,label,id='')=>btn('fin-'+name,label,id)
  const $ = selector=>document.querySelector(selector)
  let report
  function render() {
    report=statements(data,entityId,annual?month.slice(0,4):month)
    const r=report
    const rows=[],csv=[['Period',r.from,r.through],['Report',reports[view]]]
    function grid(names,values,actions=[]) {
      csv.push(names.map(n=>n.replace(/^#/,'')),...values.map(row=>row.map(v=>typeof v==='number'?v/100:v)))
      const body = values.map((row,i)=>[...row.map(v=>typeof v==='number'?money(v):esc(v)),...(actions.length?[actions[i]]:[])])
      return list(reports[view]+' · '+names[0],actions.length?[...names,'']:names,body,'No entries for this period.')
    }
    const totals = (name,value)=>[name,value]
    const accounts = r.trial
    const activity = list=>list.map(a=>a.entries.length?action('activity','View',accounts.indexOf(a)):'')
    let contents=''
    if (view==='profit') {
      const list=accounts.filter(a=>['income','expense'].includes(a.kind))
      for (const a of list) {
        const actual=a.kind==='income'?-a.net:a.net
        rows.push([a.name,kinds[a.kind],actual || 0,a.budget,actual-a.budget])
      }
      rows.push(['Net income','',r.profit,r.planned,r.profit-r.planned])
      contents=grid(['Account','Type','#Actual','#Budget','#Actual − budget'],rows,[...activity(list),''])
    } else if (view==='position') {
      for (const a of accounts.filter(a=>!['income','expense'].includes(a.kind))) {
        rows.push([a.name,kinds[a.kind],(['equity','liability'].includes(a.kind)?-a.balance:a.balance) || 0])
      }
      rows.push(['Prior years’ earnings','Equity',r.retained],['Current year earnings','Equity',r.yearProfit],
        ['Total assets','',r.assets],['Total liabilities and equity','',r.liabilities+r.equity],
        ['Difference','',r.assets-r.liabilities-r.equity])
      contents=grid(['Account','Type','#Closing balance'],rows)
    } else if (view==='cash') {
      const names={...cashLabels,opening:'Opening balance',transfer:'Internal transfer'}
      const needsReview=r.cash.some(c=>c.activity==='review')
      const change=sum(r.flows,f=>f.net)
      function controls({event,journalId,activity}) {
        let links=trace(event.id)
        if (journalId && enabled && (!locked || entries.get(journalId).postingDate>locked)) {
          links+=btn('fin-classifyCash',activity==='review'?'Categorize':'Change category',journalId,'','Journal entry '+journalId)
        }
        return links
      }
      contents='<h3>Where cash came from and where it went</h3>'+
        (needsReview?'<p role="status">Some entries need review. Their amounts are included in the change. Categorize open journals below. Entries with cash moving both ways need separate review.</p>':'')+
        grid(['Activity','#Money in','#Money out','#Net change'],r.flows.filter(f=>f.key!=='review'||needsReview)
          .map(f=>[names[f.key],f.inflow,f.outflow,f.net]))+
        '<p>Opening entries and transfers between your own accounts are separate from business activity.</p>'+
        grid(['Cash and bank accounts','#Amount'],[totals('Opening',r.beginning),totals('Opening entries',r.openingEntries),totals('Change',change),
          totals('Closing',r.ending),totals('Estimated balance in 30 days',r.forecast)])+
        '<p>The estimate applies all open invoices, credits and bills due by 30 days after this period, including overdue amounts. It assumes settlement in full and excludes new business.</p>'+
        '<h3>Cash and bank entries</h3>'
      csv.push(['Date','Entry','Linked entry','Account','Category','Transaction','Change'])
      contents+=list('Cash flow entries',['Entry','Category','#Change','Account','Date','Transaction'],r.cash.map(row=>{
        const {account,event:e,activity,delta}=row
        const description=[labels[e.type],e.party || e.reason].filter(Boolean).join(' · ')
        csv.push([e.postingDate,e.id,e.sourceId ?? '',account,names[activity],description,delta/100])
        return [controls(row),names[activity],money(delta),esc(account),e.postingDate,esc(description)]
      }),'No cash entries for this period.')
    } else if (view==='aging') {
      contents=grid(['Days overdue','#Customers owe','#We owe suppliers'],r.buckets.map(b=>[b.label,b.receivable,b.payable]))+
        '<h3>Open invoices and bills</h3>'+grid(['Record','Reference','Name','Due','Days overdue','#Balance'],
          r.open.map(d=>[d.key,d.ref,d.party,d.due,d.age,d.balance]),r.open.map(d=>trace(d.entry)))+
        '<p>Negative customer amounts are refunds due. Aging uses the last day of the selected period.</p>'
    } else if (view==='tax') {
      const a=accounts.find(row=>row.name==='Sales tax payable')
      const posted=sum(a.entries,row=>row.event.tax?-row.delta:0)
      contents=grid(['Sales tax payable','#Amount'],[
        ['Opening balance',-a.opening],['Net tax on sales after returns',posted],
        ['Other entries, including payments',-a.net-posted],['Closing balance',-a.balance]])+
        grid(['Date','Entry','Rate','#Change'],a.entries.map(({event:e,delta})=>
          [e.postingDate,labels[e.type],e.taxRate?(e.taxRate/100)+'%':'',-delta]),a.entries.map(row=>trace(row.event.id)))+
        '<p>Rates are entered on each cash sale or invoice. To record a remittance, debit Sales tax payable and credit the bank account in Journal entry.</p>'
    } else if (view==='trial') {
      rows.push(...accounts.map(a=>[a.name,kinds[a.kind],a.opening,a.debit,a.credit,a.balance]))
      rows.push(['Totals','',...['opening','debit','credit','balance'].map(k=>sum(accounts,a=>a[k]))])
      contents=grid(['Account','Type','#Opening','#Debit','#Credit','#Closing'],rows,[...activity(accounts),''])+
        '<p>Opening and closing balances use positive debits and negative credits. View shows the selected period’s entries.</p>'
    } else {
      contents='<p>All statement dates. Open a statement to review cleared entries.</p>'+
        grid(['Account','Through','Reference','#Ending balance','Status'],bank.map(b=>[b.account,b.through,b.reason,b.ending,
          b.undoId?'Undo #'+b.undoId:active.includes(b)?'Matched':'Undone']),bank.map(b=>action('statement','Review',b.id)))
    }
    saveCsv(csv)
    $('#body').innerHTML=stats([['Revenue',money(r.revenue)],['Expenses',money(r.expenses)],['Net income',money(r.profit)],['Closing cash',money(r.ending)]])+
      `<section><div class="bar"><label>Report <select id="statement-view">${Object.entries(reports).map(([k,v])=>option(k,v,k===view)).join('')}</select></label>
        <label>Month <input type="month" id="period" min="0001-01" max="9998-12" value="${month}"></label>
        <label><input id="annual" type="checkbox" ${annual?'checked':''}> Full year</label></div>
        <p>${r.from} through ${r.through} · ${locked?'Closed through '+locked:'Books open'}</p>${contents}</section>
      <section><div class="bar"><h2>Bookkeeping</h2></div>
        ${enabled?`<div class="actions">${action('account','Add account')}${action('opening','Opening balances')}
          ${action('journal','Journal entry')}${action('budget','Set budget')}${action('reconcile','Reconcile bank')}
          ${action('closePeriod','Close period')}${locked?action('reopen','Reopen books'):''}</div>`:
          '<p>Turn on bookkeeping in Company setup to post journals and manage closing dates.</p>'}
        ${history.length?'<h3>Period history</h3>'+table(['Recorded','Closed through','Reason'],
          history.map(h=>[new Date(h.created).toLocaleString(),h.through || 'Reopened',esc(h.reason)])):''}</section>`
    $('#period').onchange=e=>{ if (e.target.value && e.target.validity.valid) {month=e.target.value;render();$('#period').focus()} }
    $('#annual').onchange=e=>{annual=e.target.checked;render();$('#annual').focus()}
    $('#statement-view').onchange=e=>{view=e.target.value;render();$('#statement-view').focus()}
  }

  function open(type,id) {
    const accounts=report.trial
    const options=predicate=>accounts.filter(predicate).map(a=>option(a.name,a.name)).join('')
    const bankOptions=options(a=>a.kind==='bank')
    if (type==='activity') {
      const a=accounts[id]
      return dialog(a.name,list('account entries',['Date','Entry','Description','#Net debit'],a.entries.map(({event:e,delta})=>
        [e.postingDate,trace(e.id),esc(e.party || e.reason || labels[e.type]),money(delta)])))
    }
    if (type==='statement') {
      const b=bank.find(r=>r.id===id)
      const entries=data.cleared.filter(c=>c.statementId===id)
      const lines=new Map(data.lines.filter(l=>l.account===b.account).map(l=>[l.eventId,l]))
      return dialog(b.account+' · '+b.through,`<p>${esc(b.reason)} · ${money(b.ending)}</p>`+
        list('cleared entries',['Entry','#Change'],entries.map(c=>{
          const l=lines.get(c.eventId)
          return [trace(c.eventId),money(l.debit-l.credit)]
        }))+(enabled && active.find(r=>r.account===b.account)?.id===id?action('undoReconcile','Undo reconciliation',id):''))
    }
    let title=financeLabels[type],fields='',hint='',button='Save'
    const reason=input('reason','Reason or reference')
    const category=current=>select('cashClass','What was the money for?',[
      ['review','Needs review'],['operating','Operating · day-to-day business'],
      ['investing','Investing · long-term assets'],['financing','Financing · loans or owner funding']
    ].map(([key,label])=>option(key,label,key===current)).join(''))
    const date=`<label>Posting date<input type="date" required name="postingDate" value="${today()}" max="${today()}"></label>`
    const through=`<label>Through<input type="date" name="through" required max="${today()}" value="${report.through>today()?today():report.through}"></label>`
    const line=()=>`<div class="journal-row">${select('account','Account',options(a=>!a.controlled && (type!=='opening'||!['income','expense'].includes(a.kind))))}
      ${number('debit','Debit ($)',0,0,0.01)}${number('credit','Credit ($)',0,0,0.01)}</div>`
    if (type==='account') {
      fields=input('name','Account name')+select('kind','Type',Object.entries(kinds).map(([k,v])=>option(k,v)).join(''))
    } else if (type==='classifyCash') {
      const source=entries.get(id)
      const current=data.cashClasses.findLast(c=>c.eventId===id)?.activity ?? 'review'
      hint='Entry '+id+' · '+source.postingDate+' · '+source.reason+'. This updates the report for the original and any reversal. The journal amounts stay the same.'
      fields=`<input type="hidden" name="eventId" value="${id}">`+category(current)+reason
      button='Save category'
    } else if (type==='opening' || type==='journal') {
      hint=type==='opening'?'For example, debit Cash and credit Opening equity. Enter inventory on the item itself.':
        'For example, debit Rent and credit Cash for rent paid. Stock and invoice accounts use their original documents.'
      fields=`<div class="fields">${date}${reason}${input('department','Department (optional)','',false)}${input('project','Project (optional)','',false)}</div>
        <div id="journal-lines">${line()}${line()}</div><button type="button" id="add-line">Add line</button>`
      if (type==='journal') fields+='<div id="category">'+category('review')+'<small>Use a separate entry for each purpose.</small></div>'
      button='Post entry'
    } else if (type==='budget') {
      fields=`<label>Month<input type="month" required name="month" value="${month}"></label>`+
        select('account','Account',options(a=>!a.controlled && ['income','expense'].includes(a.kind)))+number('amount','Planned amount ($)',0,0,0.01)
      hint='A new amount replaces the previous plan for this account and month. Earlier plans stay in the data export.'
    } else if (type==='reconcile') {
      fields=`<div class="fields">${select('account','Account',bankOptions)}${through}
        <label>Statement ending balance ($)<input type="number" step="0.01" required name="ending"></label>${reason}</div><div id="uncleared"></div>`
      hint='Tick entries you see on the bank statement. Unchecked entries stay open for the next statement.'
      button='Match statement'
    } else if (type==='undoReconcile') {
      const b=bank.find(r=>r.id===id)
      fields=`<input type="hidden" name="statementId" value="${id}"><input type="hidden" name="account" value="${esc(b.account)}">${reason}`
      hint='Release matched entries for '+b.account+' through '+b.through+'. The statement stays in history.'
    } else {
      const closing=type==='closePeriod'
      fields=(closing?through:'')+reason
      hint=closing?'Check the bank, stock, open bills and invoices before locking. Enter the last day of a completed month. A December 31 lock closes a calendar year.':
        'Remove the current lock through '+locked+'. Earlier dates will accept entries again. Close the books again after corrections.'
      button=closing?'Lock through this date':'Reopen books'
    }
    dialog(title,`<form data-type="${type==='closePeriod'?'closeBooks':type}"><p>${esc(hint)}</p>
      <div class="${['reconcile','journal','opening'].includes(type)?'':'fields'}">${fields}</div>
      <p id="preview" aria-live="polite"></p><p role="alert"></p>
      <div class="actions">${btn('close','Cancel')}<button class="primary">${button}</button></div></form>`)
    const form=$('dialog form'), f=form.elements
    if ($('#add-line')) {
      $('#add-line').onclick=()=>{
        $('#journal-lines').insertAdjacentHTML('beforeend',line())
        $('#journal-lines').lastElementChild.querySelector('select').focus()
      }
      form.oninput=()=>{
        const rows=journalLines(form)
        const debit=sum(rows,l=>l.debit),credit=sum(rows,l=>l.credit)
        $('#preview').textContent='Debits '+money(debit)+' · Credits '+money(credit)+' · Difference '+money(debit-credit)
        if (type==='journal') {
          const shape=journalShape(rows,l=>accounts.some(a=>a.name===l.account && a.kind==='bank'))
          $('#category').hidden=f.cashClass.disabled=shape!=='simple'
          if (shape!=='simple') f.cashClass.value='review'
          if (shape==='mixed') $('#preview').textContent+=' · Record transfers separately or this entry will need review.'
        }
      }
      form.oninput()
    }
    if (type==='reconcile') {
      function list() {
        const name=f.account.value
        const ids=new Set(active.filter(s=>s.account===name).map(s=>s.id))
        const cleared=new Set(data.cleared.filter(c=>ids.has(c.statementId)).map(c=>c.eventId))
        const lines=new Map(data.lines.filter(l=>l.account===name).map(l=>[l.eventId,l.debit-l.credit]))
        const open=events.filter(e=>e.postingDate<=f.through.value && lines.has(e.id) && !cleared.has(e.id))
        const previous=active.find(b=>b.account===name)?.ending ?? 0
        $('#uncleared').innerHTML=`<fieldset><legend>Starting balance ${money(previous)}</legend>${open.map(e=>
          `<label><input type="checkbox" name="cleared" value="${e.id}">#${e.id} · ${e.postingDate} · ${esc(e.party || e.reason || labels[e.type])} · ${money(lines.get(e.id))}</label>`).join('')}</fieldset>`
        form.oninput=()=>{
          const checked=new FormData(form).getAll('cleared')
          const balance=previous+sum(checked,id=>lines.get(+id))
          $('#preview').textContent='Cleared balance '+money(balance)+' · Difference '+money(cents(f.ending.value)-balance)
        }
        form.oninput()
      }
      f.account.onchange=f.through.onchange=list
      list()
    }
    form.querySelector('input:not([type=hidden]),select').focus()
  }
  return {render,open}
}

export function journalLines(form) {
  return [...form.querySelectorAll('.journal-row')].map(row=>({
    account:row.querySelector('select').value,
    debit:cents(row.querySelector('[name=debit]').value),credit:cents(row.querySelector('[name=credit]').value)
  })).filter(r=>r.debit || r.credit)
}
