import { states } from './states2026.mjs'
import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'

// 2026 Pub. 15-T Worksheet 1A, automated payroll systems (annual cent floors).
const federal=[[0,0],[7500,.10],[19900,.12],[57900,.22],[113200,.24],[209275,.32],[263725,.35],[648100,.37]]
const federal2026={
  single:{
    std:[[0,0],[750000,.10],[1990000,.12],[5790000,.22],[11320000,.24],[20927500,.32],[26372500,.35],[64810000,.37]],
    step2:[[0,0],[805000,.10],[1425000,.12],[3325000,.22],[6090000,.24],[10893750,.32],[13616250,.35],[32835000,.37]]
  },
  married:{
    std:[[0,0],[1930000,.10],[4410000,.12],[12010000,.22],[23070000,.24],[42285000,.32],[53175000,.35],[78800000,.37]],
    step2:[[0,0],[1610000,.10],[2850000,.12],[6650000,.22],[12180000,.24],[21787500,.32],[27232500,.35],[40045000,.37]]
  },
  hoh:{
    std:[[0,0],[1555000,.10],[3325000,.12],[8300000,.22],[12125000,.24],[21730000,.32],[27175000,.35],[65615000,.37]],
    step2:[[0,0],[1207500,.10],[2092500,.12],[4580000,.22],[6492500,.24],[11295000,.32],[14017500,.35],[33237500,.37]]
  }
}

function brackets(cents,rates,periods) {
  let tax=0
  for (const [i,[floor,rate]] of rates.entries()) {
    const limit=rates[i+1]?.[0] ?? Infinity
    tax+=Math.max(0,Math.min(cents,limit*100)-floor*100)*Math.round(rate*100000)
  }
  return Math.round(tax/(100000*periods))
}

function bracketsCents(cents,rates,periods) {
  let tax=0
  for (const [i,[floor,rate]] of rates.entries()) {
    const limit=rates[i+1]?.[0] ?? Infinity
    tax+=Math.max(0,Math.min(cents,limit)-floor)*Math.round(rate*100000)
  }
  return Math.round(tax/(100000*periods))
}

export function estimateFederal2026(gross,periods,w4={}) {
  const filingStatus=w4.filingStatus ?? 'single'
  check(Object.hasOwn(federal2026,filingStatus),'Choose single, married, or hoh filing status.')
  const step2=Boolean(w4.step2)
  const step3=integer(w4.step3 ?? 0,'Step 3 dependent credit cents',0,100000000)
  const step4a=integer(w4.step4a ?? 0,'Step 4(a) other income cents',0,1000000000)
  const step4b=integer(w4.step4b ?? 0,'Step 4(b) extra deductions cents',0,1000000000)
  const step4c=integer(w4.step4c ?? 0,'Step 4(c) extra withholding cents',0,100000000)
  const step1g=step2?0:(filingStatus==='married'?1290000:860000)
  const step1h=Math.max(0,gross*periods+step4a-step4b-step1g)
  const schedule=federal2026[filingStatus][step2?'step2':'std']
  const tentative=bracketsCents(step1h,schedule,periods)
  return Math.max(0,tentative-Math.round(step3/periods))+step4c
}

export function estimateTaxes(gross,ytd,code,periods,minutes,w4=null) {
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
  const federalTax=w4===null?brackets(annual-860000,federal,periods):estimateFederal2026(gross,periods,w4)
  return {federal:federalTax,social:Math.round(capped(184500)*62/1000),
    medicare:Math.round(gross*145/10000),additional:Math.round((gross-capped(200000))*9/1000),
    stateIncome,provisional:!!state.provisional,programs}
}

function normalizeActivityRates(raw) {
  if (raw===undefined || raw===null) return {}
  check(typeof raw==='object' && !Array.isArray(raw),'Enter activity rates as activity-to-cents pairs.')
  const out={}
  for (const k of Object.keys(raw).sort()) {
    const label=text(k,'activity rate name')
    out[label]=integer(raw[k],`hourly rate for ${label}`,1,1000000)
  }
  return out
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

  const v2=cmd.version===2 || ['payBasis','annualSalary','activityRates','filingStatus','step2','step3','step4a','step4b','step4c','useRegisterYtd'].some(k=>cmd[k]!==undefined)
  if (!v2) {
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

  const payBasis=cmd.payBasis ?? 'hourly'
  check(['hourly','salaried'].includes(payBasis),'Choose hourly or salaried pay basis.')
  const filingStatus=cmd.filingStatus ?? 'single'
  check(Object.hasOwn(federal2026,filingStatus),'Choose single, married, or hoh filing status.')
  const step2=Boolean(cmd.step2)
  const step3=integer(cmd.step3 ?? 0,'Step 3 dependent credit cents',0,100000000)
  const step4a=integer(cmd.step4a ?? 0,'Step 4(a) other income cents',0,1000000000)
  const step4b=integer(cmd.step4b ?? 0,'Step 4(b) extra deductions cents',0,1000000000)
  const step4c=integer(cmd.step4c ?? 0,'Step 4(c) extra withholding cents',0,100000000)
  const override=cmd.override===null || cmd.override===undefined?null:integer(cmd.override,'reviewed state and local deductions',0,1000000000)

  let registerIds=Array.isArray(cmd.registerIds)?cmd.registerIds:[]
  let resolvedYtd=cmd.ytd
  if (cmd.useRegisterYtd && resolvedYtd===undefined) {
    const prior=db.prepare(`SELECT id,gross FROM payrollRegisters
      WHERE entityId=? AND userId=? AND taxYear=? AND voidedAt IS NULL AND periodId<>? AND payDate<=? ORDER BY id`)
      .all(p.entityId,userId,Number(payDate.slice(0,4)),p.id,payDate)
    registerIds=prior.map(r=>r.id)
    resolvedYtd=prior.reduce((n,r)=>n+r.gross,0)
  }
  const ytd=integer(resolvedYtd ?? 0,'prior taxable cents',0,1000000000)

  const weekly=Array(weeks).fill(0)
  const weeklyActs=Array.from({length:weeks},()=>new Map())
  const totalActs=new Map()
  const entry=db.prepare('SELECT * FROM timeStatus WHERE id=? AND userId=? AND entityId=?')
  for (const id of row[7].split(' ')) {
    const e=entry.get(Number(id.slice(1)),userId,p.entityId)
    check(e,'Missing payroll source.')
    if (e.kind!=='leave') {
      const mins=e.endMinute-e.startMinute-e.breakMinutes
      const wIdx=Math.floor((Date.parse(e.firstDay)-Date.parse(p.firstDay))/604800000)
      weekly[wIdx]+=mins
      weeklyActs[wIdx].set(e.activity,(weeklyActs[wIdx].get(e.activity) ?? 0)+mins)
      totalActs.set(e.activity,(totalActs.get(e.activity) ?? 0)+mins)
    }
  }
  check(weekly.reduce((n,v)=>n+v,0)===row[5],'Check locked time totals.')

  let annualSalary=0,rate=0,activityRates={},rateBreakdown=[],paid=0,regular=row[5],overtime=0,regularPay=0,overtimePay=0,leavePay=0,gross=0
  if (payBasis==='salaried') {
    annualSalary=integer(cmd.annualSalary,'annual salary cents',1,100000000)
    rate=Math.round(annualSalary/2080)
    paid=integer(cmd.paid ?? 0,'paid leave minutes',0,row[6]*480)
    regularPay=Math.round(annualSalary/(52/weeks))
    gross=regularPay
  } else {
    rate=integer(cmd.rate,'hourly cents',1,1000000)
    activityRates=normalizeActivityRates(cmd.activityRates)
    paid=integer(cmd.paid ?? 0,'paid leave minutes',0,row[6]*480)
    for (let w=0;w<weeks;w++) {
      const weekMins=weekly[w]
      if (!weekMins) continue
      let weekStraight=0
      for (const [act,mins] of weeklyActs[w]) {
        const effRate=activityRates[act] ?? rate
        weekStraight+=Math.round(mins*effRate/60)
      }
      if (weekMins<=2400) {
        regularPay+=weekStraight
      } else {
        const otMins=weekMins-2400
        const weekOtPay=Math.round((weekStraight*otMins*3)/(2*weekMins))
        const weekTotal=weekStraight+Math.round((weekStraight*otMins)/(2*weekMins))
        overtime+=otMins
        overtimePay+=weekOtPay
        regularPay+=weekTotal-weekOtPay
      }
    }
    regular=row[5]-overtime
    leavePay=Math.round(paid*rate/60)
    gross=regularPay+overtimePay+leavePay
    rateBreakdown=[...totalActs.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([activity,minutes])=>{
      const effRate=activityRates[activity] ?? rate
      return {activity,minutes,rate:effRate,straightPay:Math.round(minutes*effRate/60)}
    })
  }
  check(gross>0,'Enter paid leave minutes, salary, or choose approved work.')
  const taxes=estimateTaxes(gross,ytd,cmd.state,52/weeks,row[5],{filingStatus,step2,step3,step4a,step4b,step4c})
  const stateTotal=override ?? taxes.programs.reduce((n,[,v])=>n+v,taxes.stateIncome)
  const net=gross-taxes.federal-taxes.social-taxes.medicare-taxes.additional-stateTotal
  check(Number.isSafeInteger(net) && net>=0,'Deductions exceed gross pay. Check the amounts.')
  return {version:2,userId,name:row[4],entries:row[7],payDate,state:cmd.state,payBasis,annualSalary,rate,
    activityRates,rateBreakdown,filingStatus,step2,step3,step4a,step4b,step4c,ytd,registerIds,
    paid,override,weekly,regular,overtime,regularPay,overtimePay,leavePay,gross,...taxes,stateTotal,net,
    reason:text(cmd.reason,'calculation note')}
}
