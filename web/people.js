export const peopleLabels={separate:'Employment end date',estimateWages:'Estimate wages · 2026 US',saveComp:'Compensation & W-4 profile',
  recordRegister:'Payroll register entry',voidRegister:'Void payroll register entry',employee:'Employee profile',timeEntry:'Time entry',clockIn:'Clock-in',
  clockOut:'Clock-out',leaveRequest:'Leave request',timeDecision:'Decision',scheduleShift:'Schedule shifts',
  lockPayroll:'Lock payroll period',reopenPayroll:'Reopen payroll period',
  reviewShift:'Shift decision',setAllowance:'Set leave allowance'}
const filingLabels={single:'Single / MFS',married:'Married Filing Jointly',hoh:'Head of Household'}

function parseActivityRates(raw='') {
  const txt=String(raw ?? '').trim()
  if (!txt) return {}
  const rates={}
  for (const part of txt.split(/[,\n]/)) {
    const trimmed=part.trim()
    if (!trimmed) continue
    const eq=trimmed.indexOf('=')
    if (eq<=0 || eq===trimmed.length-1) throw new Error('Enter activity rates as "Activity=20.00, Field=30.00".')
    const key=trimmed.slice(0,eq).trim()
    const num=Number(trimmed.slice(eq+1).trim())
    if (!key || !Number.isFinite(num) || num<=0) throw new Error(`Enter a positive hourly rate for "${key || 'activity'}".`)
    rates[key]=Math.round(num*100)
  }
  return rates
}

function formatActivityRates(obj={}) {
  return Object.entries(obj ?? {}).map(([k,v])=>`${k}=${(v/100).toFixed(2)}`).join(', ')
}

export function peopleCommand(form) {
  const type=form.dataset.type
  const fields=new FormData(form)
  const cents=key=>Math.round(Number(fields.get(key) || 0)*100)
  if (type==='saveComp') {
    return {
      userId:Number(fields.get('userId')),
      payBasis:fields.get('payBasis'),
      baseRate:cents('baseRate'),
      activityRates:fields.get('payBasis')==='hourly'?parseActivityRates(fields.get('activityRates')):{},
      filingStatus:fields.get('filingStatus'),
      step2:fields.has('step2'),
      step3:cents('step3'),
      step4a:cents('step4a'),
      step4b:cents('step4b'),
      step4c:cents('step4c'),
      state:fields.get('state'),
      reason:fields.get('reason')
    }
  }
  if (type==='estimateWages') {
    const payBasis=fields.get('payBasis') || 'hourly'
    const autoYtd=fields.has('autoYtd')
    const out={
      version:2,
      periodId:Number(fields.get('periodId')),
      userId:Number(fields.get('userId')),
      state:fields.get('state'),
      payDate:fields.get('payDate'),
      payBasis,
      rate:payBasis==='hourly'?cents('baseRate'):0,
      annualSalary:payBasis==='salaried'?cents('baseRate'):0,
      activityRates:payBasis==='hourly'?parseActivityRates(fields.get('activityRates')):{},
      filingStatus:fields.get('filingStatus') || 'single',
      step2:fields.has('step2'),
      step3:cents('step3'),
      step4a:cents('step4a'),
      step4b:cents('step4b'),
      step4c:cents('step4c'),
      useRegisterYtd:autoYtd,
      paid:Number(fields.get('paid') || 0),
      override:fields.get('override')===''?null:cents('override'),
      reason:fields.get('reason')
    }
    if (!autoYtd) out.ytd=cents('ytd')
    return out
  }
  if (type==='recordRegister') return {estimateId:Number(fields.get('estimateId')),reason:fields.get('reason')}
  if (type==='voidRegister') return {registerId:Number(fields.get('registerId')),reason:fields.get('reason')}
  return {}
}
const leaveTypes=['Vacation','Personal','Other']
const hm=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
const duration=n=>Math.floor(n/60)+'h '+n%60+'m'
const days=(first,last)=>(Date.parse(last)-Date.parse(first))/86400000+1
const leaveDays=(e,first=e.firstDay,last=e.lastDay)=>e.firstDay===e.lastDay && e.endMinute-e.startMinute<1440?(e.endMinute-e.startMinute)/480:days(first,last)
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
    result.push({entry:e.id,userId:e.userId,name:e.name,first,last,work:leave?0:minutes(e),leave:leave?leaveDays(e,first,last):0,
      project:leave?'':e.project})
  }
  return result
}

export function leaveBalances(people,entityId) {
  const totals=new Map()
  function balance(userId,year,activity) {
    const key=[userId,year,activity].join('/')
    if (!totals.has(key)) totals.set(key,{userId,year,activity,allowed:null,approved:0,pending:0})
    return totals.get(key)
  }
  for (const a of people.allowances) if (a.entityId===entityId)
    balance(a.userId,a.year,a.activity).plan=a
  for (const e of people.entries) {
    if (e.entityId!==entityId || e.kind!=='leave' || !['approved','pending'].includes(e.status)) continue
    for (let year=+e.firstDay.slice(0,4);year<=+e.lastDay.slice(0,4);year++) {
      const y=String(year).padStart(4,'0')
      const first=e.firstDay<y+'-01-01'?y+'-01-01':e.firstDay,last=e.lastDay>y+'-12-31'?y+'-12-31':e.lastDay
      balance(e.userId,year,e.activity)[e.status]+=leaveDays(e,first,last)
    }
  }
  const rows=[...totals.values()].sort((a,b)=>a.year-b.year)
  const ends=new Map((people.separations ?? []).filter(s=>s.entityId===entityId).map(s=>[s.userId,s.policy==='cancel'?null:s]))
  const [current,month]=people.today.split('-').map(Number)
  for (const b of rows) {
    const a=b.plan
    if (!a) continue
    const [year,start,date]=a.since.split('-').map(Number)
    const skipped=year===a.year?start-1+Number(date>1):0
    const end=ends.get(b.userId)
    const finalYear=end?Number(end.lastDay.slice(0,4)):Infinity
    const cutoff=a.year===finalYear?Number(end.lastDay.slice(5,7))-Number(end.lastDay!==monthEnd(end.lastDay.slice(0,7))):12
    const completed=Math.min(cutoff,a.year<current?12:a.year===current?month-1:0)
    const unit=a.quarterAccrual?4:1
    b.earned=a.year>finalYear?0:a.accrual==='monthly'?Math.floor(a.days*unit*Math.max(0,completed-skipped)/12)/unit:a.days
    const prior=totals.get([a.userId,a.year-1,a.activity].join('/'))
    b.carried=a.year<=finalYear && a.year<=current && prior?.plan?Math.min(a.carryLimit,Math.max(0,prior.allowed-prior.approved)):0
    b.allowed=b.earned+b.carried
    if (a.year===finalYear && end.lastDay<people.today) {
      b.final=b.allowed-b.approved
      b.policy=end.policy
      if (end.policy==='forfeit') b.allowed=Math.min(b.allowed,b.approved)
    }
  }
  return rows.sort((a,b)=>b.year-a.year || a.userId-b.userId)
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
  const exceptions=(people.shifts ?? []).filter(s=>s.entityId===entityId && s.workDate>=from && s.workDate<=through &&
    ['Missing','Short','Scheduled'].includes(s.status))
  const held=rows.some(r=>r.open.length) || exceptions.length>0
  const ends=new Map((people.separations ?? []).filter(s=>s.entityId===entityId).map(s=>[s.userId,s.policy==='cancel'?null:s.lastDay]))
  const missing=rows.filter(r=>!r.approved.length && (!ends.get(r.id) || ends.get(r.id)>=from))
  const csv=[['Company ID','From','Through','Employee ID','Employee','Worked minutes','Leave calendar days','Approved entries']]
  for (const r of rows) if (r.approved.length)
    csv.push([entityId,from,through,r.id,r.name,r.work,r.leave,r.approved.map(id=>'#'+id).join(' ')])
  return {rows,held,missing,exceptions,csv:held || csv.length===1?null:csv}
}

let selectedMonth
let payPeriod
export function peopleDesk({data,actor,entityId,enabled,company,btn,esc,input,number,select,option,stats,list,table,dialog,saveCsv}) {
  const owner=actor.role==='owner'
  const {profiles,entries,decisions,today}=data.people
  const scoped=r=>r.entityId===entityId
  const staff=data.users?.filter(scoped)
  const users=new Map(staff?.map(u=>[u.id,u]))
  const current=new Map(profiles.filter(scoped).map(p=>[p.userId,p]))
  const history=entries.filter(scoped)
  const shifts=data.people.shifts.filter(scoped)
  const allowances=data.people.allowances.filter(scoped)
  const separations=data.people.separations.filter(scoped)
  const ends=new Map(separations.map(s=>[s.userId,s.policy==='cancel'?null:s]))
  const wages=owner?data.people.wages.filter(scoped):[]
  const periods=owner?data.people.periods.filter(scoped):[]
  const compList=owner?(data.people.comp ?? []).filter(scoped):[]
  const registers=owner?(data.people.registers ?? []).filter(scoped):[]
  const latestComp=new Map()
  for (const c of compList) latestComp.set(c.userId,c)
  const locked=(first,last=first)=>periods.some(p=>!p.reopened && p.firstDay<=last && p.lastDay>=first)
  const balances=leaveBalances(data.people,entityId)
  const running=history.find(e=>e.status==='running')
  const pending=history.filter(e=>e.status==='pending')
  const action=(key,name,id='',cls='',desc='')=>btn('people-'+key,name,id,cls,desc)
  const dates=(key,label,value,limit='')=>`<label>${label}<input name="${key}" type="date" required value="${value}" ${limit}></label>`
  const hidden=(key,id)=>`<input type="hidden" name="${key}" value="${id}">`
  const description=e=>e.kind==='leave'?'Leave':e.kind==='clock'?'Clock':'Time'
  const time=e=>e.kind==='leave'?leaveDays(e)+' calendar days'+(leaveDays(e)<1?' · '+hm(e.startMinute)+' – '+hm(e.endMinute):''):
    hm(e.startMinute)+' – '+(e.endMinute===null?'In progress':hm(e.endMinute)+' · '+duration(minutes(e)))
  const title=e=>description(e)+' #'+e.id
  const row=e=>[action('view',title(e),e.id,'',e.name+' · '+period(e)),...(owner?[esc(e.name)]:[]),
    period(e),time(e),esc(e.activity),esc(e.status)]
  const columns=['Entry',...(owner?['Employee']:[]),'Date','Hours or days','Activity','Status']
  const note=enabled?'':'<p>People is off. History and corrections remain available.</p>'
  const active=owner?[...current.values()].filter(p=>!users.get(p.userId).disabled):[]
  const person=id=>esc(current.get(id).name)+' · '+id
  const employeeField=()=>select('userId','Employee',active.map(p=>option(p.userId,p.name+' · '+p.userId)).join(''))
  const shiftLink=s=>action('shift','Shift '+s.id,s.id,'',s.workDate+' · '+current.get(s.userId).name)
  const shiftRow=s=>[shiftLink(s),...(owner?[person(s.userId)]:[]),s.workDate,hm(s.startMinute)+' – '+hm(s.endMinute),
    esc(s.activity),s.status]
  const shiftColumns=['Shift',...(owner?['Employee']:[]),'Date','Local time','Activity','Status']
  const weekKey='calendar-'+entityId+'-'+actor.id
  const stored=sessionStorage.getItem(weekKey)
  const validWeek=d=>/^\d{4}-\d\d-\d\d$/.test(d) && d>='0001-01-01' && d<='9999-12-26' &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d
  let selectedWeek=validWeek(stored)?stored:today
  const weekDay=(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10)
  function weekGrid(date) {
    const monday=weekDay(date,-((new Date(date).getUTCDay()+6)%7))
    const days=Array.from({length:7},(_,n)=>weekDay(monday,n))
    const cells=new Map()
    function add(id,date,html) {
      const key=id+'/'+date
      cells.set(key,(cells.get(key) ?? '')+html)
    }
    for (const s of shifts) if (!s.cancelled && s.workDate>=monday && s.workDate<=days[6])
      add(s.userId,s.workDate,action('shift',hm(s.startMinute)+' – '+hm(s.endMinute),s.id,'',
        current.get(s.userId).name+' · '+s.workDate+' · '+s.activity)+'<small>'+esc(s.activity)+' · '+s.status+'</small>')
    for (const e of history) if (e.kind==='leave' && e.status==='approved')
      for (const day of days) if (e.firstDay<=day && day<=e.lastDay)
        add(e.userId,day,action('view',leaveDays(e)<1?'Leave '+hm(e.startMinute)+' – '+hm(e.endMinute):'Approved leave',e.id,'',current.get(e.userId).name+' · '+day))
    const labels=['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
    return '<p role="status">'+monday+' – '+days[6]+'</p>'+
      list('weekly shifts',['Employee',...days.map((d,i)=>labels[i]+' '+d.slice(5))],
        [...current.values()].filter(p=>p.since<=days[6]),'No employees in this week.',
        p=>[person(p.userId),...days.map(d=>cells.get(p.userId+'/'+d) ?? '—')])
  }
  function week(date) {
    if (!validWeek(date)) return
    sessionStorage.setItem(weekKey,date)
    selectedWeek=date
    document.querySelector('#shift-date').value=date
    document.querySelector('#shift-week').innerHTML=weekGrid(date)
  }
  function calendar() {
    if (!current.size) return ''
    const upcoming=shifts.filter(s=>s.workDate>=today && !s.cancelled)
    const past=shifts.filter(s=>s.workDate<today || s.cancelled).reverse()
    const canPlan=enabled && active.length
    const missing=shifts.filter(s=>s.status==='Short' || s.status==='Missing')
    return `<section><div class="bar"><h2>${owner?'Shift calendar':'My shifts'}</h2>
      ${canPlan?action('scheduleShift','Schedule shifts','','primary'):''}</div>
      <div class="actions">${action('previous','Previous week')}<label>Week containing
        <input type="date" min="0001-01-01" max="9999-12-26" id="shift-date" value="${selectedWeek}"></label>
        ${action('next','Next week')}${action('today','Today')}</div>
      <div id="shift-week">${weekGrid(selectedWeek)}</div>
      ${missing.length?`<p>${missing.length} missing or short. ${owner?'Check with the employee before reviewing a difference.':'Submit any missing time or contact the owner.'}</p>
        ${list('shift exceptions',shiftColumns,missing.map(shiftRow))}`:''}
      <details><summary>Today and upcoming (${upcoming.length})</summary>${list('upcoming shifts',shiftColumns,upcoming.map(shiftRow),'No upcoming shifts.')}</details>
      <details><summary>Past and cancelled shifts (${past.length})</summary>${list('past shifts',shiftColumns,past.map(shiftRow))}</details></section>
      <section><div class="bar"><h2>Leave balances</h2>${canPlan?action('setAllowance','Set leave allowance'):''}</div>
      <p>As of ${today}, days left = available from this year + carried over − approved. Pending requests are shown separately. A negative balance needs review.</p>
      ${list('leave balances',[...(owner?['Employee']:[]),'Year','Leave type','#This year','#Carried','#Approved','#Pending','#Left','At exit'],
        balances.map(b=>[...(owner?[person(b.userId)]:[]),b.year,esc(b.activity),b.earned ?? 'Not set',b.carried ?? '—',b.approved,b.pending,
          b.allowed===null?'—':b.allowed-b.approved,b.policy?b.final+' · '+b.policy:'—']),'No allowances or leave requests yet.')}
      ${separations.length?'<details><summary>Employment end history</summary>'+table(['Employee','Last day','Policy','Reason','Saved'],
        separations.map(s=>[person(s.userId),s.lastDay,s.policy,esc(s.reason),new Date(s.created).toLocaleString()]))+'</details>':''}
      ${allowances.length?`<details><summary>Allowance history</summary>${list('allowances',
        ['Saved',...(owner?['Employee']:[]),'Year','Type','#Annual days','Timing','#Carry-in cap','Reason'],[...allowances].reverse().map(a=>[
          new Date(a.created).toLocaleString(),...(owner?[person(a.userId)]:[]),a.year,esc(a.activity),a.days,a.quarterAccrual?'Monthly, quarter days':a.accrual,a.carryLimit,esc(a.reason)]))}</details>`:''}</section>`
  }
  function review() {
    const {from,through}=payPeriod
    const lock=periods.find(p=>!p.reopened && p.firstDay<=through && p.lastDay>=from)
    if (lock && (lock.firstDay!==from || lock.lastDay!==through))
      return {error:'These dates overlap locked payroll time. Select '+period(lock)+' or choose dates outside that period.'}
    if (lock) return {lock,csv:JSON.parse(lock.snapshot),missing:[]}
    return payrollReview(data.people,entityId,from,through)
  }
  function paySummary() {
    const {error,rows,held,missing,csv,exceptions,lock}=review()
    const download=action('pay','Download payroll time','','primary')+'<p id="pay-warning" role="alert"></p>'
    if (lock) return '<p>Locked period #'+lock.id+'. This file uses the saved totals and names.</p>'+snapshot(lock)+download
    if (error) return `<p role="alert">${error}</p>`
    const links=ids=>ids.map(id=>action('view','#'+id,id,'','Review entry '+id)).join(' ')
    return list('pay period',['Employee','Worked','Leave days','Approved entries','Needs review'],rows.map(r=>[
      esc(r.name)+' · '+r.id+(users.get(r.id).disabled?' (disabled)':''),duration(r.work),r.leave,
      links(r.approved) || 'None',links(r.open) || '—']),'No employees in this period.')+
      (rows.some(r=>r.open.length)?'<p role="status">Resolve open shifts and pending requests before downloading payroll time.</p>':'')+
      (exceptions.length?'<p role="status">Review each missing or short shift. For shifts still scheduled today, refresh after they finish.</p>'+
        list('pay period exceptions',shiftColumns,exceptions.map(shiftRow)):'')+
      (!held && rows.length && !csv?'<p>No approved records to download for these dates.</p>':'')+
      (csv && missing.length?`<p><label><input type="checkbox" id="pay-checked"> I checked ${missing.length} ${missing.length===1?'employee':'employees'} with no approved records. Leave them out of this file.</label></p>`:'')+
      (csv && payPeriod.through<today?action('lockPayroll','Lock payroll period'):'')+
      (csv?download:'')
  }
  function snapshot(p) {
    const [header,...rows]=JSON.parse(p.snapshot)
    return table(header.map(esc),rows.map(row=>row.map(value=>esc(String(value)))))
  }
  function lockHistory() {
    if (!periods.length) return ''
    return '<section><h2>Payroll period history</h2>'+list('payroll locks',['Period','Wages','Status','Locked by','Reason','Reopened by','Reason'],
      periods.map(p=>[action('period','#'+p.id+' · '+period(p),p.id),
        (enabled && !p.reopened && [7,14].includes(days(p.firstDay,p.lastDay)) && p.lastDay<'2027'?
          action('estimateWages','Estimate wages',p.id):''),p.reopened?'Reopened':'Locked',
        '#'+p.actorId+' · '+new Date(p.created).toLocaleString(),esc(p.reason),
        p.reopened?'#'+p.reopenedBy+' · '+new Date(p.reopened).toLocaleString():'—',esc(p.reopenReason || '—')]))+'</section>'
  }
  function wageHistory() {
    if (!wages.length) return ''
    const usd=cents=>'$'+(cents/100).toFixed(2)
    return '<section><h2>Wage estimates · practice only</h2><p>2026 Federal Pub. 15-T W-4 tables and annual state income approximations. Local taxes excluded unless replaced. Save to Reviewed payroll register to accumulate YTD.</p>'+
      wages.map(({id,details:w,periodId,actorId,created},i)=>{
        const p=periods.find(p=>p.id===periodId)
        const hasActiveReg=registers.some(r=>!r.voidedAt && r.periodId===periodId && r.userId===w.userId)
        const rateSummary=w.payBasis==='salaried'
          ? `Salaried ${usd(w.annualSalary)}/yr`
          : `${usd(w.rate)}/hour${Object.keys(w.activityRates ?? {}).length?' + activity rates':''}`
        const w4Summary=w.filingStatus
          ? ` · W-4 ${filingLabels[w.filingStatus] ?? w.filingStatus}${w.step2?' · Step 2':''}`
          : ''
        return `<details ${i?'':'open'}><summary>#${id} · ${esc(w.name)} · ${w.state} · ${w.payDate} · Estimated net ${usd(w.net)}${p.reopened?' · Reopened, historical only':''}</summary>
          <p>Lock #${periodId} · ${period(p)} · Entries ${esc(w.entries)} · ${rateSummary}${w4Summary} · Prior wages ${usd(w.ytd)} · Worked by week ${w.weekly.map(duration).join(', ')}</p>
          ${w.rateBreakdown?.length>1?table(['Activity','Hours','Hourly rate','#Straight-time'],w.rateBreakdown.map(b=>[esc(b.activity),duration(b.minutes),usd(b.rate),usd(b.straightPay)])):''}
          ${table(['Item','Amount'],[['Regular '+duration(w.regular),w.regularPay],['Overtime '+duration(w.overtime),w.overtimePay],
            ['Leave '+duration(w.paid),w.leavePay],['Gross',w.gross],['Federal income',w.federal],['Social Security',w.social],
            ['Medicare',w.medicare],['Additional Medicare',w.additional],...(w.override===null?
              [['State income estimate'+(w.provisional?' (provisional)':''),w.stateIncome],...w.programs]:[['Owner-entered state and local total',w.override]]),
            ['Estimated net',w.net]].map(([name,value])=>[esc(name),usd(value)]))}
          <p>Owner #${actorId} · ${new Date(created).toLocaleString()} · ${esc(w.reason)}</p>
          <div class="actions">${enabled && !p.reopened && !hasActiveReg?action('recordRegister','Record to register',id,'primary'):''}${action('stub','Pay stub',id)}</div></details>`
      }).join('')+'</section>'
  }
  function registerHistory() {
    if (!owner || (!registers.length && !wages.length)) return ''
    const usd=cents=>'$'+(cents/100).toFixed(2)
    return `<section><div class="bar"><h2>Reviewed payroll register · practice only</h2>
      ${registers.length?action('registerPaper','Register report'):''}</div>
      ${list('payroll register',['Register','Employee','Period','Pay date','#Gross','#Net','Status',''],registers.map(r=>{
        const p=periods.find(x=>x.id===r.periodId)
        const name=current.get(r.userId)?.name ?? ('#'+r.userId)
        const status=r.voidedAt?`Voided (${esc(r.voidReason)})`:p?.reopened?'Active · period reopened':'Active'
        return [
          '#'+r.id,
          esc(name)+' · '+r.userId,
          '#'+r.periodId+' · '+(p?period(p):''),
          r.payDate,
          usd(r.gross),
          usd(r.net),
          status,
          action('stub','Pay stub',r.estimateId)+(!r.voidedAt?action('voidRegister','Void',r.id):'')
        ]
      }),'No reviewed register entries yet. Record a saved wage estimate above.')}</section>`
  }
  function payPanel() {
    if (payPeriod?.entityId!==entityId)
      payPeriod={entityId,from:today.slice(0,7)+'-01',through:today}
    return `<section><details ${payPeriod.expanded?'open':''}><summary>Prepare payroll time</summary>
      <p>Lock a completed period ending before today to prevent changes. Only shifts on this calendar are checked for missing time. Compare with your schedule. This file counts approved minutes and calendar leave days. For a US wage estimate, lock one or two complete workweeks and choose Estimate wages in period history.</p>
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
      const end=ends.get(actor.id)
      const buttons=running?action('clockOut','Clock out',running.id,'primary'):
        (end && end.lastDay<today?'':action('clockIn','Clock in','','primary'))+action('timeEntry','Enter time')+action('leaveRequest','Request leave')
      return `<section><div class="bar"><h2>My time and leave</h2><div class="actions">${enabled?buttons:''}</div></div>
        <p>${esc(profile.name)} · ${esc(profile.title || 'Employee')} · Since ${profile.since}${end?' · Last day '+end.lastDay:''}</p>${note}
        ${running?'<p>Clocked in '+running.firstDay+' at '+hm(running.startMinute)+' · '+esc(running.activity)+'</p>':''}
        ${list('my time and leave',columns,history.map(row),'No shifts or requests yet.')}</section>${calendar()}`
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
      const c=latestComp.get(p.userId)
      const usd=cents=>'$'+(cents/100).toFixed(2)
      const compNote=c?(c.payBasis==='salaried'?`Salaried ${usd(c.baseRate)}/yr`:`Hourly ${usd(c.baseRate)}/hr`)+
        ` · ${filingLabels[c.filingStatus] ?? c.filingStatus} · ${c.state}`:'Not set'
      return [action('employee',esc(p.name),p.userId),esc(u.login),esc(p.title),esc(u.department),p.since,u.disabled?'Disabled':'Active',
        esc(compNote)+' '+(enabled?action('saveComp','Pay & W-4',p.userId):''),
        ends.get(p.userId)?action('separate','Undo end '+ends.get(p.userId).lastDay,p.userId):enabled?action('separate','End employment',p.userId):'—']
    })
    const past=history.filter(e=>!['pending','running'].includes(e.status))
    return stats([['Employees',roster.length],['Clocked in',reviewers.length-pending.length],['To review',pending.length],
      ['Time approved · '+month,duration(approved.reduce((n,r)=>n+r.work,0))]])+
      `<section><div class="bar"><h2>Time and leave to review</h2>${btn('reload','Refresh')}</div>${note}
      ${list('open shifts and requests',columns,reviewers.map(row),'No open shifts or pending requests.')}
      <details><summary>Review history (${past.length})</summary>${list('time decisions',columns,past.map(row))}</details></section>
      ${enabled && roster.length?payPanel():''}${lockHistory()}${wageHistory()}${registerHistory()}
      ${calendar()}
      <section><div class="bar"><h2>Approved attendance</h2><label>Month <input type="month" id="attendance-month" min="0001-01" max="9998-12" value="${month}"></label></div>
      <p>Export CSV includes this month’s approved minutes and calendar days of leave. It excludes notes and pay calculations.</p>
      ${list('approved attendance',['Employee','#Days worked','#Time worked','#Leave days'],[...totals].map(([id,t])=>
        [esc(current.get(id).name),t.dates.size,duration(t.work),t.leave]),'No approved entries in this month.')}</section>
      <section><div class="bar"><h2>Employees</h2>${enabled && add?action('employee','Add employee','','primary'):''}</div>
      <p>Use <a href="#team">Team → Add staff</a> to create a sign-in. Choose Employee for time and leave only. Link the account here.</p>
      ${list('employees',['Employee','Account','Job title','Department','Start date','Access','Pay & W-4','Employment'],roster,'No employees linked yet.')}</section>`
  }

  function show(type,id) {
    if (type==='today') return week(today)
    if (type==='previous' || type==='next') return week(weekDay(selectedWeek,type==='previous'?-7:7))
    if (type==='stub') {
      const est=wages.find(x=>x.id===id)
      const w=est.details,p=periods.find(x=>x.id===est.periodId),reg=registers.find(r=>!r.voidedAt && r.estimateId===id)
      const usd=cents=>'$'+(cents/100).toFixed(2)
      const ytdGross=w.ytd+w.gross
      dialog(`Practice pay stub · #${id}`,`<article class="proc-paper">
        <p>Company: <b>${esc(company?.(entityId) ?? '')}</b> · Practice statement (no check/direct deposit)</p>
        <h3>${esc(w.name)} · Pay date ${w.payDate} · ${w.state}</h3>
        <p>Period: ${period(p)} (Lock #${est.periodId}) · ${reg?'Register #'+reg.id:'Estimate only'} · ${w.payBasis==='salaried'?`Salaried ${usd(w.annualSalary)}/yr`:`Hourly ${usd(w.rate)}/hr`}${w.filingStatus?` · W-4 ${filingLabels[w.filingStatus] ?? w.filingStatus}${w.step2?' (Step 2)':''}`:''}</p>
        ${w.rateBreakdown?.length?table(['Activity','Worked','Rate','#Straight-time'],w.rateBreakdown.map(b=>[esc(b.activity),duration(b.minutes),usd(b.rate),usd(b.straightPay)])):''}
        ${table(['Earning / Deduction','#Current period','#YTD Gross basis'],[
          ['Regular '+duration(w.regular),usd(w.regularPay),'—'],
          ['Overtime '+duration(w.overtime),usd(w.overtimePay),'—'],
          ['Paid leave '+duration(w.paid),usd(w.leavePay),'—'],
          ['Gross pay',usd(w.gross),usd(ytdGross)],
          ['Federal income (IRS Pub. 15-T)',usd(w.federal),'—'],
          ['Social Security',usd(w.social),'—'],
          ['Medicare',usd(w.medicare),'—'],
          ['Additional Medicare',usd(w.additional),'—'],
          ...(w.override===null?[['State income'+(w.provisional?' (prov.)':''),usd(w.stateIncome),'—'],...w.programs.map(([n,v])=>[n,usd(v),'—'])]:[['Owner-entered state & local',usd(w.override),'—']]),
          ['Estimated net pay',usd(w.net),'—']
        ])}
        <p>${esc(w.reason)}</p>
      </article><div class="actions">${btn('close','Close')}${btn('print-sale','Print or save PDF','','primary')}</div>`)
      return
    }
    if (type==='registerPaper') {
      const usd=cents=>'$'+(cents/100).toFixed(2)
      const activeRegs=registers.filter(r=>!r.voidedAt)
      const totGross=activeRegs.reduce((s,r)=>s+r.gross,0),totNet=activeRegs.reduce((s,r)=>s+r.net,0)
      dialog('Reviewed payroll register summary',`<article class="proc-paper">
        <p>Company: <b>${esc(company?.(entityId) ?? '')}</b> · Generated ${today}</p>
        <h3>Reviewed payroll register (${activeRegs.length} active · ${registers.length-activeRegs.length} voided)</h3>
        ${table(['Register','Employee','Period','Pay date','#Gross','#Net','Status'],registers.map(r=>{
          const p=periods.find(x=>x.id===r.periodId),name=current.get(r.userId)?.name ?? ('#'+r.userId)
          return ['#'+r.id,esc(name),period(p),r.payDate,usd(r.gross),usd(r.net),r.voidedAt?'Voided':'Active']
        }))}
        <p>Active totals: Gross <b>${usd(totGross)}</b> · Net <b>${usd(totNet)}</b></p>
      </article><div class="actions">${btn('close','Close')}${btn('print-sale','Print or save PDF','','primary')}</div>`)
      return
    }
    let heading=peopleLabels[type],fields='',hint='',submit='Save'
    if (type==='saveComp') {
      const c=latestComp.get(id),name=current.get(id)?.name ?? ''
      hint=`Default pay rate, multi-rate FLSA activity overrides and 2026 IRS Form W-4 elections for ${name}.`
      fields=hidden('userId',id)+
        select('payBasis','Pay basis',option('hourly','Hourly (FLSA weighted overtime >40h/wk)',c?.payBasis!=='salaried')+option('salaried','Salaried (exempt fixed per period)',c?.payBasis==='salaried'))+
        number('baseRate','Hourly wage ($) or annual salary ($)',c?(c.baseRate/100).toFixed(2):'25.00',0.01,0.01)+
        input('activityRates','Activity hourly rates (optional, e.g. Shop=20.00, Field=30.00)',formatActivityRates(c?.activityRates),false)+
        select('filingStatus','W-4 filing status',option('single','Single or Married filing separately',!c || c.filingStatus==='single')+option('married','Married filing jointly',c?.filingStatus==='married')+option('hoh','Head of household',c?.filingStatus==='hoh'))+
        `<label><input type="checkbox" name="step2" ${c?.step2?'checked':''}> Form W-4 Step 2(c): Multiple jobs or spouse works</label>`+
        number('step3','W-4 Step 3 dependent credits ($/yr)',c?(c.step3/100).toFixed(2):'0.00',0,0.01)+
        number('step4a','W-4 Step 4(a) other income ($/yr)',c?(c.step4a/100).toFixed(2):'0.00',0,0.01)+
        number('step4b','W-4 Step 4(b) extra deductions ($/yr)',c?(c.step4b/100).toFixed(2):'0.00',0,0.01)+
        number('step4c','W-4 Step 4(c) extra withholding ($/period)',c?(c.step4c/100).toFixed(2):'0.00',0,0.01)+
        select('state','Default work/residence state',data.people.jurisdictions.map(([code,stName])=>option(code,stName,code===(c?.state ?? 'PA'))).join(''))+
        input('reason','Reason or effective note')
      submit='Save compensation & W-4'
    } else if (type==='recordRegister') {
      const est=wages.find(x=>x.id===id),usd=cents=>'$'+(cents/100).toFixed(2)
      hint=`Record Estimate #${id} (${est.details.name} · Pay date ${est.details.payDate} · Gross ${usd(est.details.gross)} · Net ${usd(est.details.net)}) into the reviewed payroll register for automatic 2026 YTD accumulation.`
      fields=hidden('estimateId',id)+input('reason','Approval / register note')
      submit='Record to register'
    } else if (type==='voidRegister') {
      const reg=registers.find(x=>x.id===id),usd=cents=>'$'+(cents/100).toFixed(2)
      hint=`Void Register #${id} (${reg.payDate} · Gross ${usd(reg.gross)}) and exclude it from YTD totals.`
      fields=hidden('registerId',id)+input('reason','Void reason')
      submit='Confirm void'
    } else if (type==='separate') {
      const end=ends.get(id)
      hint=current.get(id).name+' · '+(end?'Undo the end date and restore accrual. The original stays in history.':
        'Last day counts. Later work and leave stop. Review final pay separately. Only forfeit if permitted. Disable sign-in separately in Team.')
      fields=hidden('userId',id)+(end?hidden('policy','cancel'):dates('lastDay','Last employment day',today)+
        select('policy','Unused leave after last day',option('review','Preserve for final pay review')+option('forfeit','Forfeit unused days')))+
        input('reason','Reason visible to employee and owner')
      submit=end?'Undo end date':'Save end date'
    } else if (type==='estimateWages') {
      const p=periods.find(p=>p.id===id)
      hint='2026 IRS Pub. 15-T W-4 tables and FLSA weighted-average overtime. Pre-filled from employee Compensation & W-4 profile and active register YTD.'
      fields=hidden('periodId',id)+select('userId','Employee',JSON.parse(p.snapshot).slice(1).map(r=>option(r[3],r[4]+' · '+r[3])).join(''))+
        select('state','Work and residence state',option('','Choose a state')+data.people.jurisdictions.map(([code,name])=>option(code,name)).join(''))+
        dates('payDate','Payday',p.lastDay<'2026-01-01'?'2026-01-01':p.lastDay,'min="2026-01-01" max="2026-12-31"')+
        select('payBasis','Pay basis',option('hourly','Hourly (FLSA weighted overtime >40h/wk)')+option('salaried','Salaried (exempt fixed per period)'))+
        number('baseRate','Hourly wage ($) or annual salary ($)','',0.01,0.01)+
        input('activityRates','Activity hourly rates (optional, e.g. Shop=20.00, Field=30.00)','',false)+
        select('filingStatus','W-4 filing status',option('single','Single or Married filing separately')+option('married','Married filing jointly')+option('hoh','Head of household'))+
        '<label><input type="checkbox" name="step2"> Form W-4 Step 2(c): Multiple jobs or spouse works</label>'+
        number('step3','W-4 Step 3 dependent credits ($/yr)','0.00',0,0.01)+
        number('step4a','W-4 Step 4(a) other income ($/yr)','0.00',0,0.01)+
        number('step4b','W-4 Step 4(b) extra deductions ($/yr)','0.00',0,0.01)+
        number('step4c','W-4 Step 4(c) extra withholding ($/period)','0.00',0,0.01)+
        '<label><input type="checkbox" name="autoYtd" checked> Use active 2026 payroll register YTD automatically</label>'+
        '<p id="ytd-note" role="status"></p>'+
        number('ytd','Prior 2026 taxable wages ($)','0.00',0,0.01)+
        number('paid','Approved leave minutes to pay',0,0)+
        '<label>Verified total state and local deductions ($, optional replacement)<input name="override" type="number" min="0" step="0.01"></label>'+
        input('reason','Calculation note or source of replacement')
      submit='Save estimate'
    } else if (type==='lockPayroll') {
      const {csv,missing,lock}=review()
      if (!csv || lock) return
      if (missing.length && !document.querySelector('#pay-checked')?.checked) return payFile()
      payPeriod.expanded=true
      hint='Lock '+payPeriod.from+' through '+payPeriod.through+' for everyone in this company? Time, leave requests and shifts within these dates cannot change until reopened.'
      fields=hidden('firstDay',payPeriod.from)+hidden('lastDay',payPeriod.through)+
        (missing.length?hidden('checked','yes'):'')+input('reason','Reason for locking')
      submit='Confirm lock'
    } else if (type==='period') {
      const p=periods.find(r=>r.id===id)
      heading='Payroll #'+id+' · '+period(p)
      if (p.reopened) return dialog(heading,'<p>Reopened. These totals are historical.</p>'+snapshot(p))
      type='reopenPayroll'
      hint='Reopen only for corrections. Keep the original export for your records. Review, lock again and replace any file used for payroll.'
      fields=snapshot(p)+hidden('periodId',id)+input('reason','Reason for reopening')
      submit='Reopen period'
    } else if (type==='scheduleShift') {
      hint='Choose one day or repeat on selected weekdays for up to 366 days. Use local time and split overnight shifts at midnight. Scheduled time never adds hours to payroll.'
      fields=employeeField()+input('activity','Shift name')+
        `<div class="fields">${dates('firstDay','First day',selectedWeek)}${dates('lastDay','Last day',selectedWeek)}</div>
        <fieldset><legend>Include these days</legend><div class="actions">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d,i)=>
          `<label><input type="checkbox" name="weekdays" value="${(i+1)%7}" checked> ${d}</label>`).join('')}</div></fieldset>
        <div class="fields"><label>Start<input type="time" name="start" required value="08:00"></label>
        <label>End<input type="time" name="end" required value="16:30"></label></div>`+number('breakMinutes','Planned break (minutes)',30,0)
      submit='Save shifts'
    } else if (type==='setAllowance') {
      hint='Set each year separately. Monthly leave earns one twelfth for each full month from the start date, rounded down on the running total. Fractional annual amounts use quarter-day rounding. Carry in unused days from last year up to the cap. Zero means none. Saving replaces this year’s plan and keeps history.'
      fields=employeeField()+select('activity','Leave type',leaveTypes.map(v=>option(v,v)).join(''))+
        number('year','Calendar year',today.slice(0,4))+number('days','Total days for the year','',0,0.25)+
        select('accrual','When days become available',option('annual','All at once')+option('monthly','After each full month')+option('monthlyQuarter','Monthly in quarter days'))+
        number('carryLimit','Maximum days to bring from last year',0,0,0.25)+input('reason','Reason visible to employee and owner')
      submit='Save allowance'
    } else if (type==='shift') {
      const s=shifts.find(r=>r.id===id)
      heading='Shift '+s.id
      const log=data.people.reviews.filter(r=>r.shiftId===id)
      const sameDay=history.filter(e=>e.userId===s.userId && e.firstDay<=s.workDate && e.lastDay>=s.workDate)
      const detail=`<p>${person(s.userId)} · ${esc(s.activity)} · ${s.status}</p>
        <p>${s.workDate} · ${hm(s.startMinute)} – ${hm(s.endMinute)} · ${s.breakMinutes} min break</p>
        <p>Planned ${duration(minutes(s))}${s.cancelled?'':' · Approved within shift '+duration(s.worked)}</p>
        ${sameDay.length?'<p>Time and leave on this date</p>'+table(['Entry','Hours or days','Status'],
          sameDay.map(e=>[action('view',title(e),e.id),time(e),e.status])):'<p>No time or leave on this date.</p>'}
        ${log.length?table(['Saved','Decision','Reason'],log.map(r=>[new Date(r.created).toLocaleString(),r.outcome,esc(r.reason)])):''}`
      if (locked(s.workDate)) return dialog(heading,detail+'<p>Payroll time is locked. Reopen the period before changing this shift.</p>')
      if (!owner || s.cancelled) return dialog(heading,detail)
      const canReview=enabled && ['Missing','Short'].includes(s.status)
      hint='Only approved work goes to payroll. Cancelling removes the plan and keeps actual entries. To reschedule, cancel here and create a new shift.'
      fields=detail+hidden('shiftId',id)+select('outcome','Shift decision',option('','Choose a decision')+
        (canReview?option('reviewed','Accept actual time, including zero'):'')+option('cancelled','Cancel planned shift'))+
        input('reason','Reason visible to employee and owner')
      type='reviewShift'
      submit='Confirm shift decision'
    } else if (type==='employee') {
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
      const balance=e.kind==='leave' && e.status==='pending'?balances.filter(b=>b.userId===e.userId && b.activity===e.activity &&
        b.year>=+e.firstDay.slice(0,4) && b.year<=+e.lastDay.slice(0,4)).map(b=>
          `<p>${b.year} · ${b.allowed===null?'Allowance not set':(b.allowed-b.approved-b.pending)+' days left if all pending requests are approved'}</p>`).join(''):''
      const review=`<p>${esc(e.name)} · ${period(e)} · ${time(e)}</p>${balance}
        <p>${esc(e.activity)}${e.project?' · '+esc(e.project):''}${e.kind!=='leave'?' · Break '+e.breakMinutes+' min':''}</p>
        <p>Submitted ${new Date(e.created).toLocaleString()}${e.finished?' · Clocked out '+new Date(e.finished).toLocaleString():''}</p>
        ${prior.length?table(['Recorded','By','Decision','Reason'],prior.map(d=>[new Date(d.created).toLocaleString(),
          d.actorId===e.userId?'Employee':'Owner',esc(d.outcome),esc(d.reason)])):''}`
      if (locked(e.firstDay,e.lastDay)) return dialog(heading,review+'<p>Payroll time is locked. Reopen the period before changing this entry.</p>')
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
        select('activity','Leave type',leaveTypes.map(v=>option(v,v)).join(''))
      fields+=select('quarters','Length',option(4,'Full calendar days')+option(1,'Quarter day · 2 hours')+
        option(2,'Half day · 4 hours')+option(3,'Three quarters · 6 hours'))+
        '<label>Start for partial leave<input type="time" name="start" value="08:00"></label>'
      hint='For partial leave choose the same date twice. Fractions use an eight-hour day. Whole days include the last date and weekends.'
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
    if (type==='estimateWages') {
      const form=document.querySelector('dialog form'),f=form.elements,usd=cents=>'$'+(cents/100).toFixed(2)
      const syncComp=()=>{
        const uid=Number(f.userId.value)
        const c=latestComp.get(uid)
        if (c) {
          f.state.value=c.state
          f.payBasis.value=c.payBasis
          f.baseRate.value=(c.baseRate/100).toFixed(2)
          f.activityRates.value=formatActivityRates(c.activityRates)
          f.filingStatus.value=c.filingStatus
          f.step2.checked=Boolean(c.step2)
          f.step3.value=(c.step3/100).toFixed(2)
          f.step4a.value=(c.step4a/100).toFixed(2)
          f.step4b.value=(c.step4b/100).toFixed(2)
          f.step4c.value=(c.step4c/100).toFixed(2)
        }
        syncYtd()
      }
      const syncYtd=()=>{
        const uid=Number(f.userId.value),pd=f.payDate.value
        const priors=registers.filter(r=>!r.voidedAt && r.userId===uid && r.periodId!==id && (!pd || r.payDate<=pd))
        const sumYtd=priors.reduce((n,r)=>n+r.gross,0)
        f.ytd.readOnly=f.autoYtd.checked
        if (f.autoYtd.checked) f.ytd.value=(sumYtd/100).toFixed(2)
        const noteEl=form.querySelector('#ytd-note')
        if (noteEl) noteEl.textContent=f.autoYtd.checked
          ? `Auto-filled ${usd(sumYtd)} from ${priors.length} active 2026 register ${priors.length===1?'entry':'entries'}.`
          : 'Manual prior taxable wages entered.'
      }
      f.userId.onchange=syncComp
      f.payDate.onchange=syncYtd
      f.autoYtd.onchange=syncYtd
      syncComp()
    }
    document.querySelector('dialog form :is(input:not([type=hidden]),select)').focus()
  }
  function month(value) {
    selectedMonth=value
    document.querySelector('#body').innerHTML=render()
    document.querySelector('#attendance-month').focus()
  }
  return {render,show,month,changePeriod,payFile,week}
}
