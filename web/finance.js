import { statements, journalShape, cashLabels } from './statements.js'

export const financeLabels = {account:'Account',opening:'Opening balance',journal:'Journal entry',budget:'Budget',
  classifyCash:'Cash flow category',
  reconcile:'Bank reconciliation',undoReconcile:'Reconciliation correction',closePeriod:'Period close',reopen:'Reopening',
  assetCreate:'Fixed asset',assetDepreciate:'Depreciation run',assetDispose:'Asset disposal',
  recurringSave:'Recurring template',recurringRun:'Recurring journal'}
const kinds = {bank:'Cash or bank',asset:'Asset',liability:'Liability',equity:'Equity',income:'Income',expense:'Expense'}
const reports = {profit:'Profit and loss',position:'Balance sheet',cash:'Cash flow',aging:'Who owes what',trial:'Trial balance',tax:'Sales tax',bank:'Bank statements',assets:'Fixed assets',recurring:'Recurring journals'}
const today = ()=>new Date().toISOString().slice(0,10)
const defaultCompletedMonth = ()=>{
  const d = new Date()
  const lastOfCur = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
  if (lastOfCur <= today()) return today().slice(0, 7)
  d.setUTCDate(0)
  return d.toISOString().slice(0, 7)
}
let month=today().slice(0,7), annual=false, view='profit'
const cents = n=>Math.round(Number(n)*100)

export function previewDepreciation(assets = [], depreciations = [], period = '') {
  if (!/^\d{4}-\d{2}$/.test(period)) return []
  const [y, m] = period.split('-').map(Number)
  const through = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  return assets
    .filter(a => a.status === 'active' && a.acquiredDate <= through &&
      !depreciations.some(d => d.assetId === a.id && d.period === period))
    .map(a => {
      const depreciable = a.cost - a.salvage
      const remaining = depreciable - a.accumulated
      const priorRuns = depreciations.filter(d => d.assetId === a.id).length
      const monthly = Math.max(1, Number((BigInt(depreciable) + BigInt(a.lifeMonths) / 2n) / BigInt(a.lifeMonths)))
      const amount = priorRuns >= a.lifeMonths - 1 ? remaining : Math.min(remaining, monthly)
      const nextAccumulated = a.accumulated + amount
      return {
        asset: a,
        amount,
        nextAccumulated,
        nextNbv: a.cost - nextAccumulated,
        willFinish: nextAccumulated >= depreciable
      }
    })
}

export function financeCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  if (type === 'fin-asset-create') {
    return {
      type: 'assetCreate',
      code: fields.get('code'),
      name: fields.get('name'),
      category: fields.get('category') ?? '',
      serial: fields.get('serial') ?? '',
      location: fields.get('location') ?? '',
      department: fields.get('department') ?? '',
      acquiredDate: fields.get('acquiredDate'),
      cost: cents(fields.get('cost')),
      salvage: cents(fields.get('salvage') || 0),
      lifeMonths: Number(fields.get('lifeMonths')),
      fundingAccount: fields.get('fundingAccount'),
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'fin-asset-depreciate') {
    return {
      type: 'assetDepreciate',
      period: fields.get('period'),
      person: fields.get('person') ?? ''
    }
  }
  if (type === 'fin-asset-dispose') {
    return {
      type: 'assetDispose',
      assetId: Number(fields.get('assetId')),
      disposalDate: fields.get('disposalDate'),
      proceeds: cents(fields.get('proceeds') || 0),
      proceedsAccount: fields.get('proceedsAccount'),
      reason: fields.get('reason')
    }
  }
  if (type === 'fin-rec-save') {
    const cmd = {
      type: 'recurringSave',
      name: fields.get('name'),
      frequency: fields.get('frequency'),
      nextDate: fields.get('nextDate'),
      endDate: fields.get('endDate') ?? '',
      cashClass: fields.get('cashClass') ?? 'review',
      department: fields.get('department') ?? '',
      project: fields.get('project') ?? '',
      reason: fields.get('reason'),
      lines: journalLines(form)
    }
    if (fields.get('id')) cmd.id = Number(fields.get('id'))
    return cmd
  }
  if (type === 'fin-rec-toggle') {
    return { type: 'recurringSave', toggle: true, id: Number(fields.get('id')) }
  }
  if (type === 'fin-rec-run') {
    return {
      type: 'recurringRun',
      templateId: Number(fields.get('templateId')),
      postingDate: fields.get('postingDate')
    }
  }
  throw new Error('Unsupported finance form action.')
}

export function financeDesk({data,entityId,events,labels,enabled,btn,badge,table,list,esc,option,dialog,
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
    const current=['assets','recurring'].includes(view)
    const rows=[],csv=[current?['Current register',today()]:['Period',r.from,r.through],['Report',reports[view]]]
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
    } else if (view==='assets') {
      csv.push(['Code','Asset','Category','Acquired','Cost','Accumulated depreciation','Net book value','Life in months','Status','Acquisition entry','Disposal entry'])
      const assets=(data.fixedAssets ?? []).filter(scoped)
      const deps=(data.assetDepreciations ?? []).filter(scoped).reverse()
      const activeCost=sum(assets.filter(a=>a.status!=='disposed'),a=>a.cost)
      const activeAccum=sum(assets.filter(a=>a.status!=='disposed'),a=>a.accumulated)
      const statusBadge=s=>badge?badge(s==='active'?'Active':s==='fully_depreciated'?'Fully depreciated':'Disposed',s==='active'?'green':s==='disposed'?'orange':'blue'):s
      const assetRows=assets.map(a=>{
        const nbv=a.status==='disposed'?0:a.cost-a.accumulated
        csv.push([a.code,a.name,a.category,a.acquiredDate,a.cost/100,a.accumulated/100,nbv/100,a.lifeMonths,a.status,a.acquireEventId,a.disposalEventId ?? ''])
        return [
          esc(a.code),
          esc(a.name)+(a.location?'<small>'+esc(a.location)+'</small>':''),
          esc(a.category || '—'),
          a.acquiredDate,
          money(a.cost),
          money(a.accumulated),
          money(nbv),
          a.lifeMonths+' mo',
          statusBadge(a.status),
          trace(a.disposalEventId ?? a.acquireEventId)+(enabled && a.status!=='disposed'?action('asset-dispose','Dispose',a.id):'')
        ]
      })
      contents=(enabled?`<div class="actions">${action('asset-create','Add fixed asset')}${action('asset-depreciate','Run depreciation')}</div>`:'')+
        `<p>Active original cost <b>${money(activeCost)}</b> · Accumulated depreciation <b>${money(activeAccum)}</b> · Net book value <b>${money(activeCost-activeAccum)}</b></p>`+
        list('fixed assets',['Code','Asset','Category','Acquired','#Cost','#Accum. depr.','#Net book value','Life','Status',''],assetRows,'No fixed assets recorded yet.')+
        (deps.length?`<details><summary>Depreciation run history (${deps.length})</summary>
          ${table(['Period','Asset','#Amount','Entry','Date'],deps.map(d=>{
            const a=assets.find(x=>x.id===d.assetId)
            return [d.period,esc((a?.code ?? '')+' · '+(a?.name ?? '')),money(d.amount),trace(d.eventId),d.created.slice(0,10)]
          }))}</details>`:'')
    } else if (view==='recurring') {
      csv.push(['Template','Frequency','Next date','End date','Amount','Status','Reason'])
      const templates=(data.recurringTemplates ?? []).filter(scoped)
      const tIds=new Set(templates.map(t=>t.id))
      const runs=(data.recurringRuns ?? []).filter(r=>tIds.has(r.templateId)).reverse()
      const tmplRows=templates.map(t=>{
        const amt=sum(t.lines,l=>l.debit ?? 0)
        csv.push([t.name,t.frequency,t.nextDate,t.endDate,amt/100,t.active?'Active':'Paused',t.reason])
        return [
          esc(t.name),
          esc(t.frequency),
          t.nextDate+(t.endDate?'<small>Until '+t.endDate+'</small>':''),
          money(amt),
          badge?badge(t.active?'Active':'Paused',t.active?'green':'blue'):(t.active?'Active':'Paused'),
          (enabled && t.active?action('rec-run','Post now',t.id):'')+
            (enabled?action('rec-save','Edit',t.id)+action('rec-toggle',t.active?'Pause':'Resume',t.id):'')
        ]
      })
      contents=(enabled?`<div class="actions">${action('rec-save','New recurring template')}</div>`:'')+
        list('recurring templates',['Template','Frequency','Next run','#Amount','Status',''],tmplRows,'No recurring journal templates defined yet.')+
        (runs.length?`<details><summary>Posted recurring runs (${runs.length})</summary>
          ${table(['Scheduled date','Template','Entry','Posted'],runs.map(r=>{
            const t=templates.find(x=>x.id===r.templateId)
            return [r.scheduledDate,esc(t?.name ?? '#'+r.templateId),trace(r.eventId),r.created.slice(0,10)]
          }))}</details>`:'')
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
        <p>${current?'Current register · Month and year apply to the summary above':r.from+' through '+r.through} · ${locked?'Closed through '+locked:'Books open'}</p>${contents}</section>
      <section><div class="bar"><h2>Bookkeeping</h2></div>
        ${enabled?`<div class="actions">${action('account','Add account')}${action('opening','Opening balances')}
          ${action('journal','Journal entry')}${action('rec-save','New recurring template')}
          ${action('asset-create','Add fixed asset')}${action('asset-depreciate','Run depreciation')}
          ${action('budget','Set budget')}${action('reconcile','Reconcile bank')}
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
    if (type==='asset-create') {
      const funders=options(a=>['bank','liability','equity'].includes(a.kind) && !a.controlled)
      dialog('Add fixed asset',`<form data-type="fin-asset-create"><p>Capitalizes an asset onto Fixed assets and credits the chosen funding account.</p>
        <div class="fields">
          ${input('code','Asset code','FA-101')}${input('name','Asset name')}${input('category','Category (optional)','Equipment',false)}
          ${input('serial','Serial number (optional)','',false)}${input('location','Location (optional)','',false)}
          ${input('department','Department (optional)','',false)}
          <label>Acquired date<input type="date" required name="acquiredDate" value="${today()}" max="${today()}"></label>
          ${number('cost','Cost ($)',1000,0.01,0.01)}${number('salvage','Salvage value ($)',0,0,0.01)}
          ${number('lifeMonths','Useful life (months)',12,1,1)}
          ${select('fundingAccount','Funding account',funders)}${input('notes','Notes (optional)','',false)}
        </div><p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Record fixed asset</button></div></form>`)
      const form=$('dialog form'), f=form.elements
      form.oninput=()=>{
        const c=cents(f.cost.value), s=cents(f.salvage.value), m=Math.max(1,+f.lifeMonths.value || 1)
        const dep=Math.max(0,c-s)
        const mo=dep?Math.max(1,Math.round(dep/m)):0
        $('#preview').textContent=`Depreciable base ${money(dep)} over ${m} months (~${money(mo)}/month straight-line).`
      }
      form.oninput()
      f.code.focus()
      return
    }
    if (type==='asset-depreciate') {
      const assets=(data.fixedAssets ?? []).filter(scoped)
      const deps=(data.assetDepreciations ?? []).filter(scoped)
      dialog('Run monthly depreciation',`<form data-type="fin-asset-depreciate">
        <p>Posts Depreciation expense and Accumulated depreciation as of month-end (proof preview shown below).</p>
        <div class="fields">
          <label>Depreciation month<input type="month" required name="period" value="${defaultCompletedMonth()}" max="${today().slice(0,7)}"></label>
          ${input('person','Prepared by (optional)','',false)}
        </div><div id="dep-preview"></div><p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Post depreciation</button></div></form>`)
      const form=$('dialog form'), f=form.elements
      const refresh=()=>{
        const plan=previewDepreciation(assets,deps,f.period.value)
        const total=sum(plan,p=>p.amount)
        $('#dep-preview').innerHTML=table(['Asset','#Depreciation','#Next NBV'],plan.map(p=>[
          esc(p.asset.code+' · '+p.asset.name),money(p.amount),money(p.nextNbv)+(p.willFinish?' (Final)':'')
        ]),'No active assets qualify for depreciation in this month.')
        $('#preview').textContent=`${plan.length} qualifying asset(s) · Total entry ${money(total)}.`
        form.querySelector('.primary').disabled=!plan.length
      }
      f.period.oninput=f.period.onchange=refresh
      refresh()
      f.period.focus()
      return
    }
    if (type==='asset-dispose') {
      const a=(data.fixedAssets ?? []).find(x=>x.id===id && x.entityId===entityId)
      const nbv=a.cost-a.accumulated
      dialog('Dispose asset · '+esc(a.code),`<form data-type="fin-asset-dispose">
        <input type="hidden" name="assetId" value="${a.id}">
        <p>${esc(a.name)} · Cost ${money(a.cost)} · Accum. depr. ${money(a.accumulated)} · Net book value <b>${money(nbv)}</b></p>
        <div class="fields">
          <label>Disposal date<input type="date" required name="disposalDate" value="${today()}" min="${a.acquiredDate}" max="${today()}"></label>
          ${number('proceeds','Sale proceeds ($ · 0 to scrap)',0,0,0.01)}
          ${select('proceedsAccount','Proceeds account',bankOptions)}
          ${input('reason','Disposal reason')}
        </div><p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Post disposal</button></div></form>`)
      const form=$('dialog form'), f=form.elements
      form.oninput=()=>{
        const diff=cents(f.proceeds.value)-nbv
        $('#preview').textContent=diff>0?`Gain on disposal: ${money(diff)} (credited).`:diff<0?`Loss on disposal: ${money(-diff)} (debited).`:'Break-even disposal ($0.00 gain/loss).'
      }
      form.oninput()
      f.reason.focus()
      return
    }
    if (type==='rec-save') {
      const tmpl=id?(data.recurringTemplates ?? []).find(t=>t.id===id && t.entityId===entityId):null
      const lineRow=(l={})=>`<div class="journal-row">${select('account','Account',options(a=>!a.controlled))
        .replace(`value="${esc(l.account ?? '')}"`,`value="${esc(l.account ?? '')}" selected`)}
        ${number('debit','Debit ($)',l.debit?(l.debit/100).toFixed(2):0,0,0.01)}${number('credit','Credit ($)',l.credit?(l.credit/100).toFixed(2):0,0,0.01)}</div>`
      dialog(tmpl?'Edit recurring template':'New recurring template',`<form data-type="fin-rec-save">
        ${tmpl?`<input type="hidden" name="id" value="${tmpl.id}">`:''}
        <p>Save a balanced journal schedule for monthly, quarterly or yearly posting.</p>
        <div class="fields">
          ${input('name','Template name',tmpl?.name ?? '')}
          ${select('frequency','Frequency',[['monthly','Monthly'],['quarterly','Quarterly'],['yearly','Yearly']].map(([v,l])=>option(v,l,v===(tmpl?.frequency ?? 'monthly'))).join(''))}
          <label>Next run date<input type="date" required name="nextDate" value="${tmpl?.nextDate ?? today()}"></label>
          <label>End date (optional)<input type="date" name="endDate" value="${tmpl?.endDate ?? ''}"></label>
          ${input('reason','Journal description',tmpl?.reason ?? '')}
          ${input('department','Department (optional)',tmpl?.department ?? '',false)}
          ${input('project','Project (optional)',tmpl?.project ?? '',false)}
        </div>
        <div id="journal-lines">${(tmpl?.lines?.length?tmpl.lines:[{},{}]).map(lineRow).join('')}</div>
        <button type="button" id="add-rec-line">Add line</button>
        <div id="category">${select('cashClass','Cash flow category',[
          ['review','Needs review'],['operating','Operating · day-to-day business'],
          ['investing','Investing · long-term assets'],['financing','Financing · loans or owner funding']
        ].map(([k,l])=>option(k,l,k===(tmpl?.cashClass ?? 'review'))).join(''))}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close','Cancel')}<button class="primary">Save template</button></div></form>`)
      const form=$('dialog form'), f=form.elements
      $('#add-rec-line').onclick=()=>{
        $('#journal-lines').insertAdjacentHTML('beforeend',lineRow({}))
        $('#journal-lines').lastElementChild.querySelector('select').focus()
      }
      form.oninput=()=>{
        const rows=journalLines(form)
        const debit=sum(rows,l=>l.debit), credit=sum(rows,l=>l.credit)
        $('#preview').textContent='Debits '+money(debit)+' · Credits '+money(credit)+' · Difference '+money(debit-credit)
        const shape=journalShape(rows,l=>accounts.some(a=>a.name===l.account && a.kind==='bank'))
        $('#category').hidden=f.cashClass.disabled=shape!=='simple'
        if (shape!=='simple') f.cashClass.value='review'
      }
      form.oninput()
      f.name.focus()
      return
    }
    if (type==='rec-toggle') {
      const tmpl=(data.recurringTemplates ?? []).find(t=>t.id===id && t.entityId===entityId)
      dialog((tmpl.active?'Pause':'Resume')+' recurring template',`<form data-type="fin-rec-toggle">
        <input type="hidden" name="id" value="${tmpl.id}">
        <p>${tmpl.active?'Pause':'Resume'} <b>${esc(tmpl.name)}</b> (next scheduled date ${tmpl.nextDate})?</p>
        <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">${tmpl.active?'Pause':'Resume'}</button></div></form>`)
      return
    }
    if (type==='rec-run') {
      const tmpl=(data.recurringTemplates ?? []).find(t=>t.id===id && t.entityId===entityId)
      const amt=sum(tmpl.lines,l=>l.debit ?? 0)
      dialog('Post recurring journal · '+esc(tmpl.name),`<form data-type="fin-rec-run">
        <input type="hidden" name="templateId" value="${tmpl.id}">
        <p>${esc(tmpl.frequency)} · ${money(amt)} · Advances next run date automatically after posting.</p>
        <div class="fields">
          <label>Posting date<input type="date" required name="postingDate" value="${tmpl.nextDate <= today() ? tmpl.nextDate : today()}" max="${today()}"></label>
        </div>
        ${table(['Account','#Debit','#Credit'],tmpl.lines.map(l=>[esc(l.account),money(l.debit ?? 0),money(l.credit ?? 0)]))}
        <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">Post journal now</button></div></form>`)
      $('dialog form [name=postingDate]').focus()
      return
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
