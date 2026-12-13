export const serviceLabels={servicePlan:'Maintenance plan',serviceDone:'Service visit',serviceStop:'Maintenance stopped'}

export function maintenanceDesk({data,entityId,events,plans,enabled,today,btn,esc,option,dialog,input,number,select,
  stats,sum,money,badge,list,saveCsv}) {
  const assets=data.fixedAssets.filter(a=>a.entityId===entityId)
  const active=assets.filter(a=>a.status!=='disposed')
  const asset=id=>assets.find(a=>a.id===id)
  const name=a=>a.code+' · '+a.name
  const entries=new Map(events.map(e=>[e.id,e]))
  const planById=new Map(plans.map(p=>[p.id,p]))
  const logs=new Map(data.serviceLogs.map(l=>[l.eventId,l]))
  const trace=id=>btn('trace','Entry '+id,id,'entry')
  const status=p=>p.status==='disposed'?'Retired':p.stopId?'Stopped':!p.due?'Completed':
    p.due<today?'Overdue':p.due===today?'Due today':'Scheduled'
  const visits=events.filter(e=>e.type==='serviceDone')
  const valid=visits.filter(e=>!e.reversed)
  const open=plans.filter(p=>p.due)
  const csv=[['Plan','Asset','Task','Provider tag','Interval days','First due','Next due','Status','Last visit entry','Stop entry']]
  const schedule=[...plans].sort((a,b)=>(a.due || 'x').localeCompare(b.due || 'x')).map(p=>{
    const a=asset(p.assetId),e=entries.get(p.id)
    csv.push([p.id,a.code,e.reason,e.person,p.intervalDays,p.firstDue,p.due ?? '',status(p),p.lastId ?? '',p.stopId ?? ''])
    const actions=enabled && p.due ? btn('serviceDone','Log visit',p.id,'',e.reason)+btn('serviceStop','Stop',p.id,'',e.reason):''
    return [badge(status(p),p.due && p.due<=today?'orange':'blue')+'<small>'+esc(p.due ?? '')+'</small>',
      esc(name(a))+'<small>'+esc(a.location)+'</small>',esc(e.reason)+'<small>'+esc(e.person)+'</small>',
      p.intervalDays?'Every '+p.intervalDays+' days':'Once',actions,trace(p.id)+(p.stopId?trace(p.stopId):'')]
  })
  csv.push(['Visit','Plan','Asset','Due','Completed','Provider tag','Work performed','Downtime minutes','Paid USD','Signed in as','Status'])
  const rows=visits.map(e=>{
    const log=logs.get(e.id),p=planById.get(e.sourceId)
    const state=e.reversed?'Reversed':'Recorded'
    csv.push([e.id,p.id,e.party,log.due,e.postingDate,e.person,e.reason,log.downtime,e.amount/100,e.operator || 'Unverified',state])
    return [trace(e.id),esc(e.party),e.postingDate+'<small>Due '+log.due+'</small>',esc(e.reason)+'<small>'+esc(e.person)+'</small>',
      log.downtime,money(e.amount),state]
  })
  saveCsv(csv)
  document.querySelector('#body').innerHTML=stats([['Due now',open.filter(p=>p.due<=today).length],['Open plans',open.length],
    ['Downtime (min)',sum(valid,e=>logs.get(e.id).downtime)],['Paid for service',money(sum(valid,e=>e.amount))]])+
    `<section><div class="bar"><h2>Service schedule</h2>${enabled && active.length?btn('servicePlan','Schedule service','','primary'):''}</div>
      <p>${!enabled?'Maintenance is off. Turn it on in Company setup to schedule or record visits.':
        active.length?'Due dates use the last completed visit. Totals include all visits except reversals.':
        'Add an asset in Statements → Fixed assets first. You can schedule checks even after it is fully depreciated.'}</p>
      ${list('maintenance schedule',['Next visit','Equipment','Task','Repeat','','History'],schedule,'No service plans yet.')}</section>
    <section><div class="bar"><h2>Service history</h2></div>
      ${list('maintenance history',['Entry','Asset','Completed','Work performed','#Minutes down','#Paid','Status'],rows,'Completed visits will appear here.')}</section>`

  return function show(type,id) {
    if (!enabled) return
    const plan=planById.get(id),task=entries.get(id)
    const planning=type==='servicePlan',visit=type==='serviceDone'
    const date=(key,label,value,limit='')=>`<label>${label}<input type="date" name="${key}" required value="${value}" ${limit}></label>`
    let fields='',hint='',submit=''
    if (planning) {
      fields=select('assetId','Equipment',active.map(a=>option(a.id,name(a))).join(''))+
        input('reason','Task')+input('person','Provider tag (optional)','',false)+
        number('intervalDays','Repeat every (days)',0,0)+date('due','First due date',today)
      hint='Enter 0 for a single visit or 30 for a check every 30 days. The provider is a label. No message is sent.'
      submit='Save plan'
    } else {
      const a=asset(plan.assetId)
      hint=name(a)+' · '+task.reason+' · Due '+plan.due
      fields=`<input type="hidden" name="eventId" value="${id}">`
      if (visit) {
        const accounts=kind=>data.accounts.filter(a=>a.kind===kind && !a.controlled && (!a.entityId || a.entityId===entityId))
          .map(a=>option(a.name,a.name)).join('')
        fields+=input('reason','Work performed')+input('person','Provider tag (optional)',task.person,false)+
          number('downtime','Downtime (minutes)',0,0)+number('amount','Paid now ($)',0,0,0.01)+
          select('expense','Expense account',option('','Choose an expense')+accounts('expense'))+
          select('bank','Paid from',accounts('bank'))
        hint+='. Enter zero if already recorded elsewhere. A payment posts an expense and reduces cash. No funds move.'
        submit='Record visit'
      } else {
        fields+=input('reason','Why stop this plan?')
        hint+='. Future reminders will end. Earlier visits stay in the history.'
        submit='Stop plan'
      }
    }
    dialog(serviceLabels[type],`<form data-type="${type}"><p>${esc(hint)}</p>
      <div class="fields">${fields}${date('postingDate',visit?'Visit date':planning?'Plan date':'Stop date',today,'max="'+today+'"')}</div>
      <p role="status" id="service-preview"></p><p role="alert"></p>
      <div class="actions">${btn('close','Cancel')}<button class="primary">${submit}</button></div></form>`)
    const form=document.querySelector('dialog form'),f=form.elements
    if (visit) {
      form.oninput=()=>{
        const paid=Number(f.amount.value)>0
        f.bank.disabled=f.expense.disabled=!paid
        f.expense.required=paid
        const next=new Date(f.postingDate.value)
        next.setUTCDate(next.getUTCDate()+plan.intervalDays)
        const reminder=plan.intervalDays && Number.isFinite(+next)?'Next due '+next.toISOString().slice(0,10):'One-time visit'
        document.querySelector('#service-preview').textContent=reminder+(paid?' · Add expense accounts in Statements if needed.':'')
      }
      form.oninput()
    }
    form.querySelector('input:not([type=hidden]),select').focus()
  }
}
