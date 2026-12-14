import { states } from './states2026.mjs'
import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'

// 2026 Pub. 15-T Worksheet 1A, single, standard schedule, no adjustments.
const federal=[[0,0],[7500,.10],[19900,.12],[57900,.22],[113200,.24],[209275,.32],[263725,.35],[648100,.37]]
function brackets(cents,rates,periods) {
  let tax=0
  for (const [i,[floor,rate]] of rates.entries()) {
    const limit=rates[i+1]?.[0] ?? Infinity
    tax+=Math.max(0,Math.min(cents,limit*100)-floor*100)*Math.round(rate*100000)
  }
  return Math.round(tax/(100000*periods))
}

export function estimateTaxes(gross,ytd,code,periods,minutes) {
  const state=states[code]
  const annual=gross*periods
  let deduction=state.deduction
  const f=state.phase
  if (f && annual>f.startIncome*100) deduction=Math.max(f.floor ?? 0,deduction-
    Math.ceil((annual/100-f.startIncome)/f.stepIncome)*f.reductionPerStep)
  const stateIncome=brackets(annual-Math.round(deduction*100),state.rates,periods)
  const capped=dollars=>Math.min(gross,Math.max(0,Math.round(dollars*100)-ytd))
  const programs=(state.programs ?? []).map(([name,percent,cap])=>
    [name,Math.round((cap?capped(cap):gross)*Math.round(percent*1e6)/1e8)])
  if (code==='OR') programs.push(['Workers’ Benefit Fund',Math.round(minutes*9/600)])
  return {federal:brackets(annual-860000,federal,periods),social:Math.round(capped(184500)*62/1000),
    medicare:Math.round(gross*145/10000),additional:Math.round((gross-capped(200000))*9/1000),
    stateIncome,provisional:!!state.provisional,programs}
}

export function calculateWages(db,p,cmd) {
  const userId=integer(cmd.userId,'employee')
  const row=JSON.parse(p.snapshot).slice(1).find(r=>r[3]===userId)
  check(row,'Choose an employee with approved entries in the locked period.')
  const weeks=((Date.parse(p.lastDay)-Date.parse(p.firstDay))/86400000+1)/7
  check(weeks===1 || weeks===2,'Use one or two complete workweeks.')
  const payDate=day(cmd.payDate)
  check(payDate.startsWith('2026-') && payDate>=p.lastDay,'Choose a 2026 payday on or after this period.')
  check(typeof cmd.state==='string' && Object.hasOwn(states,cmd.state),'Choose a US state.')
  const rate=integer(cmd.rate,'hourly cents',1,1000000)
  const ytd=integer(cmd.ytd,'prior taxable cents',0,1000000000)
  const paid=integer(cmd.paid,'paid leave minutes',0,row[6]*480)
  const override=cmd.override===null?null:integer(cmd.override,'reviewed state and local deductions',0,1000000000)
  const weekly=Array(weeks).fill(0)
  const entry=db.prepare('SELECT * FROM timeStatus WHERE id=? AND userId=? AND entityId=?')
  for (const id of row[7].split(' ')) {
    const e=entry.get(Number(id.slice(1)),userId,p.entityId)
    check(e,'Missing payroll source.')
    if (e.kind!=='leave') weekly[Math.floor((Date.parse(e.firstDay)-Date.parse(p.firstDay))/604800000)]+=e.endMinute-e.startMinute-e.breakMinutes
  }
  check(weekly.reduce((n,v)=>n+v,0)===row[5],'Check locked time totals.')
  const overtime=weekly.reduce((n,v)=>n+Math.max(0,v-2400),0)
  const regular=row[5]-overtime
  const regularPay=Math.round(regular*rate/60),overtimePay=Math.round(overtime*rate/40),leavePay=Math.round(paid*rate/60)
  const gross=regularPay+overtimePay+leavePay
  check(gross>0,'Enter paid leave minutes or choose approved work.')
  const taxes=estimateTaxes(gross,ytd,cmd.state,52/weeks,row[5])
  const stateTotal=override ?? taxes.programs.reduce((n,[,v])=>n+v,taxes.stateIncome)
  const net=gross-taxes.federal-taxes.social-taxes.medicare-taxes.additional-stateTotal
  check(Number.isSafeInteger(net) && net>=0,'Deductions exceed gross pay. Check the amounts.')
  return {userId,name:row[4],entries:row[7],payDate,state:cmd.state,rate,ytd,paid,override,weekly,regular,overtime,
    regularPay,overtimePay,leavePay,gross,...taxes,stateTotal,net,reason:text(cmd.reason,'calculation note')}
}
