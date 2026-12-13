export const peopleLabels={employee:'Employee profile',timeEntry:'Time entry',clockIn:'Clock-in',
  clockOut:'Clock-out',leaveRequest:'Leave request',timeDecision:'Decision'}
const hm=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
const duration=n=>Math.floor(n/60)+'h '+n%60+'m'
const days=(first,last)=>(Date.parse(last)-Date.parse(first))/86400000+1
const period=e=>e.firstDay===e.lastDay?e.firstDay:e.firstDay+' – '+e.lastDay
const minutes=e=>e.endMinute-e.startMinute-e.breakMinutes

function monthEnd(month) {
  const from=month+'-01',end=new Date(from)
  end.setUTCMonth(end.getUTCMonth()+1,0)
  return end.toISOString().slice(0,10)
}

export function approvedRegister(entries,entityId,month) {
  return approvedBetween(entries,entityId,month+'-01',monthEnd(month))
}

function approvedBetween(entries,entityId,from,through) {
  const result=[]
  for (const e of entries) {
    if (e.entityId!==entityId || e.status!=='approved' || e.firstDay>through || e.lastDay<from) continue
    const first=e.firstDay<from?from:e.firstDay,last=e.lastDay>through?through:e.lastDay
    const leave=e.kind==='leave'
    result.push({entry:e.id,userId:e.userId,name:e.name,first,last,work:leave?0:minutes(e),leave:leave?days(first,last):0,
      project:leave?'':e.project})
  }
  return result
}

export function payrollReview(people,entityId,from,through) {
  const {profiles,entries,today}=people
  const valid=d=>/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d
  if (!valid(from) || !valid(through) || from>through || through>today)
    return {error:'Choose a start date and an end date in order, up to today.'}
  const staff=new Map()
  for (const p of profiles) if (p.entityId===entityId && p.since<=through)
    staff.set(p.userId,{id:p.userId,name:p.name,work:0,leave:0,approved:[],open:[]})
  for (const r of approvedBetween(entries,entityId,from,through)) {
    const person=staff.get(r.userId)
    person.work+=r.work
    person.leave+=r.leave
    person.approved.push(r.entry)
  }
  for (const e of entries)
    if (e.entityId===entityId && e.firstDay<=through && e.lastDay>=from && ['running','pending'].includes(e.status))
      staff.get(e.userId).open.push(e.id)
  const rows=[...staff.values()]
  const held=rows.some(r=>r.open.length)
  const missing=rows.filter(r=>!r.approved.length)
  const csv=[['Company ID','From','Through','Employee ID','Employee','Worked minutes','Leave calendar days','Approved entries']]
  for (const r of rows) if (r.approved.length)
    csv.push([entityId,from,through,r.id,r.name,r.work,r.leave,r.approved.map(id=>'#'+id).join(' ')])
  return {rows,held,missing,csv:held || csv.length===1?null:csv}
}

let selectedMonth
let payPeriod
export function peopleDesk({data,actor,entityId,enabled,btn,esc,input,number,select,option,stats,list,table,dialog,saveCsv}) {
  const owner=actor.role==='owner'
  const {profiles,entries,decisions,today}=data.people
  const scoped=r=>r.entityId===entityId
  const staff=data.users?.filter(scoped)
  const users=new Map(staff?.map(u=>[u.id,u]))
  const current=new Map(profiles.filter(scoped).map(p=>[p.userId,p]))
  const history=entries.filter(scoped)
  const running=history.find(e=>e.status==='running')
  const pending=history.filter(e=>e.status==='pending')
  const action=(key,name,id='',cls='',desc='')=>btn('people-'+key,name,id,cls,desc)
  const dates=(key,label,value,limit='')=>`<label>${label}<input name="${key}" type="date" required value="${value}" ${limit}></label>`
  const hidden=(key,id)=>`<input type="hidden" name="${key}" value="${id}">`
  const description=e=>e.kind==='leave'?'Leave':e.kind==='clock'?'Clock':'Time'
  const time=e=>e.kind==='leave'?days(e.firstDay,e.lastDay)+' calendar days':
    hm(e.startMinute)+' – '+(e.endMinute===null?'In progress':hm(e.endMinute)+' · '+duration(minutes(e)))
  const title=e=>description(e)+' #'+e.id
  const row=e=>[action('view',title(e),e.id,'',e.name+' · '+period(e)),...(owner?[esc(e.name)]:[]),
    period(e),time(e),esc(e.activity),esc(e.status)]
  const columns=['Entry',...(owner?['Employee']:[]),'Date','Hours or days','Activity','Status']
  const note=enabled?'':'<p>People is off. History and corrections remain available.</p>'
  function review() {
    const {from,through}=payPeriod
    return payrollReview(data.people,entityId,from,through)
  }
  function paySummary() {
    const {error,rows,held,missing,csv}=review()
    if (error) return `<p role="alert">${error}</p>`
    const links=ids=>ids.map(id=>action('view','#'+id,id,'','Review entry '+id)).join(' ')
    return list('pay period',['Employee','Worked','Leave days','Approved entries','Needs review'],rows.map(r=>[
      esc(r.name)+' · '+r.id+(users.get(r.id).disabled?' (disabled)':''),duration(r.work),r.leave,
      links(r.approved) || 'None',links(r.open) || '—']),'No employees in this period.')+
      (held?'<p role="status">Resolve open shifts and pending requests before downloading payroll time.</p>':'')+
      (!held && rows.length && !csv?'<p>No approved records to download for these dates.</p>':'')+
      (csv && missing.length?`<p><label><input type="checkbox" id="pay-checked"> I checked ${missing.length} ${missing.length===1?'employee':'employees'} with no approved records. Leave them out of this file.</label></p>`:'')+
      (csv?action('pay','Download payroll time','','primary')+'<p id="pay-warning" role="alert"></p>':'')
  }
  function payPanel() {
    if (payPeriod?.entityId!==entityId)
      payPeriod={entityId,from:today.slice(0,7)+'-01',through:today}
    return `<section><details ${payPeriod.expanded?'open':''}><summary>Prepare payroll time</summary>
      <p>Check every person against your schedule. This report cannot detect individual missing shifts. Only approved minutes and calendar leave days are included. No pay or tax is calculated.</p>
      <div class="fields" id="pay-period">${dates('from','Pay period start',payPeriod.from,'max="'+today+'"')}
      ${dates('through','Pay period end',payPeriod.through,'max="'+today+'"')}</div>
      <div id="pay-summary">${paySummary()}</div></details></section>`
  }
  function changePeriod(field) {
    payPeriod[field.name]=field.validity.valid && /^\d{4}-\d\d-\d\d$/.test(field.value)?field.value:''
    payPeriod.expanded=true
    document.querySelector('#pay-summary').innerHTML=paySummary()
  }
  function payFile() {
    if (!owner || !enabled) return
    const {csv,missing}=review()
    if (!csv) return
    if (missing.length && !document.querySelector('#pay-checked')?.checked) {
      document.querySelector('#pay-warning').textContent='Check the employees with no approved records first.'
      document.querySelector('#pay-checked')?.focus()
      return
    }
    return {name:`payroll-time-${entityId}-${payPeriod.from}-${payPeriod.through}.csv`,csv}
  }
  function render() {
    if (!owner) {
      const profile=current.get(actor.id)
      if (!profile) return ''
      const buttons=running?action('clockOut','Clock out',running.id,'primary'):
        action('clockIn','Clock in','','primary')+action('timeEntry','Enter time')+action('leaveRequest','Request leave')
      return `<section><div class="bar"><h2>My time and leave</h2><div class="actions">${enabled?buttons:''}</div></div>
        <p>${esc(profile.name)} · ${esc(profile.title || 'Employee')} · Since ${profile.since}</p>${note}
        ${running?'<p>Clocked in '+running.firstDay+' at '+hm(running.startMinute)+' · '+esc(running.activity)+'</p>':''}
        ${list('my time and leave',columns,history.map(row),'No shifts or requests yet.')}</section>`
    }
    const add=staff.some(u=>!u.disabled && !current.has(u.id))
    const month=selectedMonth ?? today.slice(0,7)
    const approved=approvedRegister(history,entityId,month)
    const totals=new Map()
    const csv=[['Month','Entry','Employee ID','Employee','From','Through','Worked minutes','Leave calendar days','Project']]
    for (const r of approved) {
      const total=totals.get(r.userId) ?? {work:0,leave:0,dates:new Set()}
      total.work+=r.work
      total.leave+=r.leave
      if (r.work) total.dates.add(r.first)
      totals.set(r.userId,total)
      csv.push([month,r.entry,r.userId,r.name,r.first,r.last,r.work,r.leave,r.project])
    }
    saveCsv(csv)
    const reviewers=history.filter(e=>e.status==='pending'||e.status==='running')
    const roster=[...current.values()].map(p=>{
      const u=users.get(p.userId)
      return [action('employee',esc(p.name),p.userId),esc(u.login),esc(p.title),esc(u.department),p.since,u.disabled?'Disabled':'Active']
    })
    const past=history.filter(e=>!['pending','running'].includes(e.status))
    return stats([['Employees',roster.length],['Clocked in',reviewers.length-pending.length],['To review',pending.length],
      ['Time approved · '+month,duration(approved.reduce((n,r)=>n+r.work,0))]])+
      `<section><div class="bar"><h2>Time and leave to review</h2>${btn('reload','Refresh')}</div>${note}
      ${list('open shifts and requests',columns,reviewers.map(row),'No open shifts or pending requests.')}
      <details><summary>Review history (${past.length})</summary>${list('time decisions',columns,past.map(row))}</details></section>
      ${enabled && roster.length?payPanel():''}
      <section><div class="bar"><h2>Approved attendance</h2><label>Month <input type="month" id="attendance-month" min="0001-01" max="9998-12" value="${month}"></label></div>
      <p>Export CSV includes this month’s approved minutes and calendar days of leave. It excludes notes and pay calculations.</p>
      ${list('approved attendance',['Employee','#Days worked','#Time worked','#Leave days'],[...totals].map(([id,t])=>
        [esc(current.get(id).name),t.dates.size,duration(t.work),t.leave]),'No approved entries in this month.')}</section>
      <section><div class="bar"><h2>Employees</h2>${enabled && add?action('employee','Add employee','','primary'):''}</div>
      <p>Use <a href="#team">Team → Add staff</a> to create a sign-in. Choose Employee for time and leave only. Link the account here.</p>
      ${list('employees',['Employee','Account','Job title','Department','Start date','Access'],roster,'No employees linked yet.')}</section>`
  }

  function show(type,id) {
    let heading=peopleLabels[type],fields='',hint='',submit='Save'
    if (type==='employee') {
      const p=current.get(id)
      const prior=profiles.filter(r=>scoped(r) && r.userId===id).reverse()
      const audit=p?table(['Saved','Name','Job title','By'],prior.map(r=>[new Date(r.created).toLocaleString(),
        esc(r.name),esc(r.title),esc(actor.login)])):''
      if (p && (!enabled || users.get(id).disabled)) return dialog('Employee history',audit)
      heading=p?'Edit employee':'Add employee'
      hint='Link one person to one staff account. Use a display name and job title. Keep medical, tax and bank details out of these fields.'
      fields=(p?hidden('userId',id):select('userId','Staff account',staff.filter(u=>!u.disabled && !current.has(u.id))
        .map(u=>option(u.id,u.login)).join('')))+input('name','Employee name',p?.name)+input('title','Job title (optional)',p?.title,false)+
        dates('since','Start date',p?.since ?? today,p?'readonly':'')+audit
      submit='Save employee'
    } else if (type==='view') {
      const e=history.find(r=>r.id===id)
      const prior=decisions.filter(d=>d.entryId===e.id)
      heading=title(e)
      const review=`<p>${esc(e.name)} · ${period(e)} · ${time(e)}</p>
        <p>${esc(e.activity)}${e.project?' · '+esc(e.project):''}${e.kind!=='leave'?' · Break '+e.breakMinutes+' min':''}</p>
        <p>Submitted ${new Date(e.created).toLocaleString()}${e.finished?' · Clocked out '+new Date(e.finished).toLocaleString():''}</p>
        ${prior.length?table(['Recorded','By','Decision','Reason'],prior.map(d=>[new Date(d.created).toLocaleString(),
          d.actorId===e.userId?'Employee':'Owner',esc(d.outcome),esc(d.reason)])):''}`
      const choices=owner?e.status==='approved'?[['voided','Void approval']]:
        enabled && e.status==='pending'?[['approved','Approve'],['rejected','Reject']]:
        enabled && e.status==='running'?[['rejected','Cancel open shift']]:[]:
        ['pending','running'].includes(e.status)?[['withdrawn','Withdraw']]:[]
      if (!choices.length) return dialog(heading,review)
      fields=review+hidden('entryId',id)+select('outcome','Decision',option('','Choose a decision')+
        choices.map(([value,label])=>option(value,label)).join(''))+input('reason','Reason visible to employee and owner')
      type='timeDecision'
      submit='Confirm decision'
    } else if (type==='leaveRequest') {
      fields=dates('firstDay','First day',today)+dates('lastDay','Last day',today)+
        select('activity','Leave type',['Vacation','Personal','Other'].map(v=>option(v,v)).join(''))
      hint='Request whole calendar days including the last day. Include weekends only if intended.'
      submit='Submit request'
    } else {
      const rest=number('breakMinutes','Unworked break (minutes)',0,0)
      if (type==='clockOut') {
        fields=hidden('entryId',id)+rest
        hint='Started '+running.firstDay+' at '+hm(running.startMinute)+'. If midnight has passed, this shift ends at midnight. Enter any later hours separately on the next date.'
        submit='Clock out'
      } else {
        const manual=type==='timeEntry'
        fields=(manual?dates('firstDay','Work date',today,'max="'+today+'"')+
          '<div class="fields"><label>Start<input type="time" name="start" required></label><label>End<input type="time" name="end" required></label></div>'+rest:'')+
          input('activity','Activity')+input('project','Project (optional)','',false)
        hint=manual?'Enter a completed shift in local time. Choose 00:00 as the end for midnight. Split overnight work at midnight.':
          'Use the server’s local time. Your open shift stays here if you sign out.'
        submit=manual?'Submit time':'Clock in'
      }
    }
    dialog(heading,`<form data-type="${type}" data-team="true"><p>${esc(hint)}</p><div class="stack">${fields}</div>
      <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">${submit}</button></div></form>`)
    document.querySelector('dialog form :is(input:not([type=hidden]),select)').focus()
  }
  function month(value) {
    selectedMonth=value
    document.querySelector('#body').innerHTML=render()
    document.querySelector('#attendance-month').focus()
  }
  return {render,show,month,changePeriod,payFile}
}
