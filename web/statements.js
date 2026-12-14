export const cashLabels = {operating:'Operating',investing:'Investing',financing:'Financing',review:'Needs review'}

export function journalShape(lines,isBank) {
  const bank=lines.filter(isBank)
  if (!bank.length) return 'none'
  if (bank.length===lines.length) return 'transfer'
  return bank.some(l=>l.debit) && bank.some(l=>l.credit) ? 'mixed' : 'simple'
}

export function periodDates(period) {
  const year = period.slice(0,4)
  const from = period.length===4 ? year+'-01-01' : period+'-01'
  const end = new Date(from)
  end.setUTCMonth(end.getUTCMonth()+(period.length===4?12:1),0)
  return {from,through:end.toISOString().slice(0,10),year}
}

export function statements(data,entityId,period) {
  const {from,through,year} = periodDates(period)
  const scoped = r=>r.entityId===entityId
  const events = new Map(data.events.filter(e=>scoped(e) && e.postingDate<=through).map(e=>[e.id,e]))
  const accounts = new Map(data.accounts.filter(a=>!a.entityId || scoped(a)).map(a=>
    [a.name,{...a,opening:0,debit:0,credit:0,net:0,balance:0,prior:0,budget:0,entries:[]}]))
  const plans = new Map()
  for (const b of data.budgets.filter(scoped)) {
    if (b.month.startsWith(period)) plans.set(b.month+'/'+b.account,b)
  }
  for (const b of plans.values()) accounts.get(b.account).budget+=b.amount
  const bills = new Map(data.bills.filter(scoped).map(b=>[b.id,b]))
  const vouchers = new Map((data.apVouchers ?? []).filter(scoped).map(v=>[v.eventId,v]))
  const arInvs = new Map((data.arInvoices ?? []).filter(scoped).map(i=>[i.eventId,i]))
  const invoices = new Map(data.sales.filter(s=>scoped(s) && s.type==='invoice').map(i=>[i.id,i]))
  const balances = new Map(), cash = [], journals = new Map()
  const categories = new Map(data.cashClasses.map(c=>[c.eventId,c.activity]))
  for (const line of data.lines) {
    const e = events.get(line.eventId)
    if (!e) continue
    const a = accounts.get(line.account)
    const delta = line.debit-line.credit
    a.balance += delta
    if (e.postingDate.slice(0,4)<year) a.prior+=delta
    if (e.postingDate<from) a.opening+=delta
    else {
      a.debit+=line.debit
      a.credit+=line.credit
      a.net+=delta
      a.entries.push({event:e,delta})
      if (e.type==='journal' || (e.type==='reverse' && events.get(e.sourceId)?.type==='journal')) {
        if (!journals.has(e.id)) journals.set(e.id,[])
        journals.get(e.id).push(line)
      }
      if (a.kind==='bank') cash.push({event:e,account:a.name,delta})
    }
    const payable = a.name==='Accounts payable'
    if (!payable && a.name!=='Accounts receivable') continue
    if (payable && e.billId==null) {
      const v=vouchers.get(e.type==='apVoucher'?e.id:e.sourceId)
      const key='Voucher '+v.id
      if (!balances.has(key)) balances.set(key,{key,ref:v.ref,party:v.supplier,due:v.due,payable:true,entry:v.eventId,balance:0})
      balances.get(key).balance+=-delta
      continue
    }
    if (!payable) {
      const arInv=arInvs.get(e.type==='arInvoice'?e.id:e.sourceId)
      if (arInv) {
        const key='AR Invoice '+arInv.id
        if (!balances.has(key)) balances.set(key,{key,ref:arInv.ref,party:arInv.customer,due:arInv.due,payable:false,entry:arInv.eventId,balance:0})
        balances.get(key).balance+=delta
        continue
      }
    }
    const source = e.type==='undoCash'?events.get(e.sourceId):e
    const id = payable ? e.billId : source.type==='invoice' ? source.id : source.sourceId
    const doc = payable ? bills.get(id) : invoices.get(id)
    const number = doc.documentId ?? id
    const key = (payable?'Bill ':'Invoice ')+number
    if (!balances.has(key)) balances.set(key,{key,ref:doc.ref ?? '#'+number,party:e.party,due:doc.due,payable,entry:e.id,balance:0})
    balances.get(key).balance += payable ? -delta : delta
  }
  const flows=Object.keys(cashLabels).map(key=>({key,inflow:0,outflow:0,net:0}))
  let openingEntries=0
  for (const row of cash) {
    const {event:e,delta}=row
    const source=['reverse','return','undoCash'].includes(e.type)?events.get(e.sourceId):e
    if (source.type==='opening') {
      row.activity='opening'
      openingEntries+=delta
      continue
    }
    if (source.type==='treasuryTransfer') {
      row.activity='transfer'
      continue
    }
    if (source.type==='journal') {
      const shape=journalShape(journals.get(e.id),l=>accounts.get(l.account).kind==='bank')
      if (shape==='transfer') {
        row.activity='transfer'
        continue
      }
      if (shape==='simple') row.journalId=source.id
      row.activity=categories.get(row.journalId) ?? 'review'
    } else row.activity=['assetCreate','assetDispose'].includes(source.type)?'investing':['debtDraw','debtPayment'].includes(source.type)?'financing':['sale','collect','arReceipt','refund','receive','pay','apVoucherPay','expenseReimburse','cardSettle','freightSettle','jobPay','jobCost','serviceDone','contractCollect','warrantyCost','taxRemit'].includes(source.type)?'operating':'review'
    const flow=flows.find(f=>f.key===row.activity)
    if (delta>0) flow.inflow+=delta
    else flow.outflow-=delta
    flow.net+=delta
  }
  const trial = [...accounts.values()]
  const byKind = (kind,key)=>trial.reduce((n,a)=>a.kind===kind?n+a[key]:n,0)
  const profit = key=>-byKind('income',key)-byKind('expense',key) || 0
  const assets = byKind('asset','balance')+byKind('bank','balance')
  const liabilities = -byKind('liability','balance') || 0
  const equity = -byKind('equity','balance')+profit('balance')
  const open = [...balances.values()].filter(d=>d.balance).sort((a,b)=>a.due.localeCompare(b.due))
  const buckets = ['Current','1–30','31–60','61–90','91+'].map(label=>({label,receivable:0,payable:0}))
  const ending = byKind('bank','balance')
  let forecast = ending
  for (const d of open) {
    const days = (Date.parse(through)-Date.parse(d.due))/86400000
    const bucket = days<=0?0:Math.min(Math.ceil(days/30),4)
    d.age=buckets[bucket].label
    buckets[bucket][d.payable?'payable':'receivable']+=d.balance
    if (days>=-30) forecast+=d.payable?-d.balance:d.balance
  }
  return {from,through,trial,open,buckets,cash,flows,openingEntries,forecast,ending,beginning:byKind('bank','opening'),
    assets,liabilities,equity,retained:profit('prior'),yearProfit:profit('balance')-profit('prior'),
    revenue:-byKind('income','net') || 0,expenses:byKind('expense','net'),profit:profit('net'),
    planned:byKind('income','budget')-byKind('expense','budget')}
}
