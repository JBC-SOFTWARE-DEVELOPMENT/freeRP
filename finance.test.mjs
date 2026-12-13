import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init,post,state } from './ledger.mjs'
import { verifyFinance } from './finance.mjs'
import { statements } from './web/statements.js'
import { previewDepreciation } from './web/finance.js'

const journal = (debit,credit,amount)=>[{account:debit,debit:amount},{account:credit,credit:amount}]
const date='2024-01-10'
function setup(t) {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  init(db)
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1)
  const entityId=post(db,{type:'entity',name:'Shop'})
  const send=(type,fields={})=>post(db,{entityId,type,postingDate:date,reason:'Review',...fields})
  const read=()=>state(db)
  const reject=(type,fields)=>{
    const before=read()
    assert.throws(()=>send(type,fields),{status:400})
    assert.deepEqual(read(),before)
  }
  send('account',{kind:'expense',name:'Rent'})
  const opening=send('opening',{lines:journal('Cash','Opening equity',100000)})
  const itemId=send('item',{name:'Bolt',sku:'B',qty:0,cost:200,price:500,min:1,target:2,pack:1,supplier:'Parts'})
  const orderId=send('order',{itemId,qty:10})
  send('receive',{orderId,qty:10})
  send('contact',{name:'Parts',kind:'supplier',terms:12})
  const billId=send('bill',{orderId,qty:10,cost:200,ref:'I-1'})
  return {db,send,read,reject,opening,itemId,orderId,billId}
}

test('known month reconciles cash, stock, tax, payables, receivables, budget, profit and year carry',t=>{
  const {db,send,read,reject,itemId,billId,opening}=setup(t)
  const pay=send('pay',{billId,amount:750})
  assert.equal(read().bills[0].balance,1250)
  assert.equal(read().bills[0].due,'2024-01-22')
  const bill=read().events.find(e=>e.type==='bill')
  reject('reverse',{eventId:bill.id})
  reject('pay',{billId,amount:1251})
  const quote=send('estimate',{itemId,qty:4,party:'Customer',terms:30})
  const order=send('reserve',{eventId:quote})
  const shipment=send('ship',{eventId:order,qty:4})
  const invoice=send('invoice',{eventId:shipment,taxRate:750})
  const payment=send('collect',{eventId:invoice,amount:1000})
  const expense=send('journal',{lines:journal('Rent','Cash',500)})
  send('budget',{month:'2024-01',account:'Rent',amount:700})
  send('budget',{month:'2024-01',account:'Sales',amount:2500})
  send('budget',{month:'2024-01',account:'Sales',amount:2600})
  const january=statements(read(),1,'2024-01')
  assert.deepEqual([january.assets,january.liabilities,january.equity],[102100,1400,100700])
  assert.deepEqual([january.revenue,january.expenses,january.profit,january.planned],[2000,1300,700,1900])
  assert.deepEqual([january.beginning,january.ending,january.forecast],[0,99750,99650])
  assert.deepEqual(january.flows.map(f=>f.net),[250,0,0,-500])
  assert.equal(january.buckets[1].payable,1250)
  assert.equal(january.buckets[0].receivable,1150)
  assert.equal(january.trial.find(a=>a.name==='Inventory').balance,1200)
  assert.equal(january.trial.find(a=>a.name==='Sales tax payable').balance,-150)
  assert.equal(january.trial.reduce((sum,a)=>sum+a.net,0),0)
  const stmt={through:'2024-01-31',account:'Cash',ending:99750,eventIds:[opening,pay,payment,expense]}
  reject('reconcile',{...stmt,ending:99751})
  reject('reconcile',{...stmt,eventIds:[opening,payment,pay,pay]})
  const statementId=send('reconcile',stmt)
  reject('reconcile',{...stmt,through:'2024-02-01'})
  verifyFinance(db)
  send('close',{through:'2024-01-31'})
  reject('undoReconcile',{account:'Cash',statementId})
  for (const [type,fields] of [['pay',{billId}],['reverse',{eventId:expense}],['credit',{eventId:invoice,qty:1}],
    ['sale',{itemId,qty:1,party:'Test'}],['count',{itemId,qty:2}],['journal',{lines:journal('Cash','Sales',100)}]]) reject(type,fields)
  const postingDate='2024-02-02'
  send('pay',{billId,postingDate})
  send('collect',{eventId:invoice,amount:1150,postingDate})
  assert.deepEqual(statements(read(),1,'2024-01'),january)
  assert.equal(statements(read(),1,'2024-02').open.length,0)
  assert.equal(statements(read(),1,'2025').retained,700)
  send('close',{through:'2024-12-31'})
  reject('pay',{billId,postingDate})
  send('reopen')
  send('undoReconcile',{account:'Cash',statementId})
  send('reconcile',stmt)
  verifyFinance(db)
})

test('cash categories follow the original journal across periods without counting internal transfers',t=>{
  const {db,send,read,reject,opening}=setup(t)
  send('account',{kind:'bank',name:'Bank'})
  send('account',{kind:'asset',name:'Machine'})
  send('account',{kind:'liability',name:'Loan'})
  const other=send('entity',{name:'Other'})
  send('account',{entityId:other,kind:'expense',name:'Bank'})
  send('journal',{entityId:other,lines:journal('Bank','Cash',123)})
  const report=period=>statements(read(),1,period)
  const transfer=send('journal',{lines:journal('Bank','Cash',80000)})
  const machine=send('journal',{cashClass:'investing',lines:journal('Machine','Bank',42000)})
  const loan=send('journal',{cashClass:'financing',lines:journal('Cash','Loan',70000)})
  const rent=send('journal',{lines:journal('Rent','Cash',3000)})
  const noncash=send('journal',{lines:journal('Machine','Loan',2000)})
  const mixed=send('journal',{lines:[...journal('Bank','Cash',900),...journal('Machine','Loan',20)]})
  const before=report('2024-01')
  assert.deepEqual(before.flows.map(f=>f.net),[0,-42000,70000,-3000])
  assert.equal(before.cash.filter(r=>r.activity==='transfer').length,2)
  assert.equal(before.cash.filter(r=>r.activity==='review').length,3)
  assert.equal(before.openingEntries,100000)
  assert.equal(before.ending,125000)
  assert.equal(statements(read(),other,'2024').ending,-123)
  const edit={eventId:rent,cashClass:'operating'}
  for (const eventId of [transfer,mixed,noncash,opening]) reject('classifyCash',{...edit,eventId})
  reject('classifyCash',{...edit,entityId:other})
  reject('classifyCash',{...edit,reason:''})
  reject('journal',{cashClass:'investing',lines:journal('Cash','Bank',10)})
  reject('journal',{cashClass:'other',lines:journal('Rent','Bank',1)})
  reject('opening',{cashClass:'operating',lines:journal('Cash','Opening equity',1)})
  send('classifyCash',edit)
  reject('classifyCash',edit)
  send('close',{through:'2024-01-31'})
  const postingDate='2024-02-03'
  for (const eventId of [machine,loan,opening,transfer]) send('reverse',{postingDate,eventId})
  reject('classifyCash',{...edit,eventId:machine,postingDate})
  const feb=report('2024-02')
  assert.deepEqual(feb.flows.map(f=>f.net),[0,42000,-70000,0])
  assert.deepEqual([feb.beginning,feb.openingEntries,feb.ending],[125000,-100000,-3000])
  assert.deepEqual(report('2024').flows.map(f=>f.net),[-3000,0,0,0])
  assert.deepEqual(report('2024-01').flows.map(f=>f.net),[-3000,-42000,70000,0])
  verifyFinance(db)
  db.prepare('UPDATE cashClasses SET eventId=? WHERE eventId=?').run(transfer,machine)
  assert.throws(()=>verifyFinance(db),/Cash flow category/)
})

test('journals guard control accounts, invalid dates, cross-company access and preserve reversals',t=>{
  const {send,read,reject}=setup(t)
  const other=send('entity',{name:'Second'})
  const lines=journal('Rent','Cash',200)
  reject('journal',{lines,entityId:other})
  reject('journal',{lines:[lines[0],{account:'Cash',credit:1}]})
  reject('opening',{lines})
  for (const account of ['Inventory','Accounts receivable','Accounts payable','Cash','Unknown']) {
    reject('journal',{lines:journal(account,'Cash',100)})
  }
  for (const postingDate of ['2024-02-31','not a date','2999-01-01']) reject('journal',{lines,postingDate})
  reject('account',{kind:'asset',name:'cash'})
  const eventId=send('journal',{lines})
  send('reverse',{eventId,postingDate:'2024-02-02'})
  reject('reverse',{eventId})
  assert.equal(statements(read(),1,'2024-01').profit,-200)
  assert.equal(statements(read(),1,'2024').profit,0)
  send('modules',{enabled:[]})
  reject('journal',{lines})
  reject('close',{through:'2024-01-31'})
})

test('three one-unit returns recover every cent of tax on cash and invoiced sales',t=>{
  const {send,read,reject,itemId}=setup(t)
  const sale={itemId,party:'Buyer',qty:3}
  reject('sale',{...sale,taxRate:5.1})
  const eventId=send('sale',{...sale,taxRate:825})
  assert.equal(read().events.at(-1).tax,124)
  for (const tax of [41,42,41]) {
    send('return',{eventId,qty:1})
    assert.equal(read().events.at(-1).tax,tax)
  }
  const estimate=send('estimate',sale)
  const reserve=send('reserve',{eventId:estimate})
  const shipment=send('ship',{eventId:reserve,qty:3})
  const invoice=send('invoice',{eventId:shipment,taxRate:825})
  for (const tax of [41,42,41]) {
    send('credit',{eventId:invoice,qty:1})
    assert.equal(read().events.at(-1).tax,tax)
  }
  const s=statements(read(),1,'2024')
  assert.deepEqual(s.flows[0],{key:'operating',inflow:1624,outflow:1624,net:0})
  assert.equal(s.trial.find(a=>a.name==='Sales tax payable').balance,0)
  assert.equal(s.profit,0)
  assert.equal(read().items[0].qty,10)
})

test('partial supplier payments reverse independently and block premature bill reversal',t=>{
  const {send,read,reject,billId,db}=setup(t)
  const bill=read().events.at(-1).id
  const a=send('pay',{billId,amount:800})
  const b=send('pay',{billId})
  assert.equal(read().bills[0].paid,true)
  send('reverse',{eventId:a})
  assert.equal(read().bills[0].balance,800)
  reject('reverse',{eventId:bill})
  send('reverse',{eventId:b})
  send('reverse',{eventId:bill})
  assert.equal(read().bills[0].balance,0)
  verifyFinance(db)
})

test('previewDepreciation calculates straight-line amounts and final-month salvage rounding',()=>{
  const assets=[
    {id:1,code:'A1',name:'Lathe',acquiredDate:'2026-01-01',cost:10000,salvage:0,lifeMonths:3,accumulated:6666,status:'active'},
    {id:2,code:'A2',name:'Truck',acquiredDate:'2026-04-05',cost:12000,salvage:0,lifeMonths:12,accumulated:0,status:'active'},
    {id:3,code:'A3',name:'Sold',acquiredDate:'2025-01-01',cost:5000,salvage:0,lifeMonths:5,accumulated:1000,status:'disposed'}
  ]
  const deps=[{assetId:1,period:'2026-01'},{assetId:1,period:'2026-02'},{assetId:2,period:'2026-04'}]
  const march=previewDepreciation(assets,deps,'2026-03')
  assert.equal(march.length,1)
  assert.deepEqual({amt:march[0].amount,finish:march[0].willFinish,nbv:march[0].nextNbv},{amt:3334,finish:true,nbv:0})
  assert.equal(previewDepreciation(assets,deps,'2026-04').length,1)
})

test('fixed assets track acquisition, straight-line depreciation, gain/loss disposal and recurring journals',t=>{
  const {db,send,read,reject}=setup(t)
  const a1=send('assetCreate',{code:'FA-101',name:'Forklift',category:'Warehouse',acquiredDate:'2024-01-05',
    cost:12000,salvage:0,lifeMonths:12,fundingAccount:'Cash',department:'Ops'})
  const a2=send('assetCreate',{code:'FA-102',name:'Scanner',category:'IT',acquiredDate:'2024-01-15',
    cost:1000,salvage:100,lifeMonths:2,fundingAccount:'Cash'})
  const rejectAcq={code:'FA-103',name:'Bad',acquiredDate:'2024-01-10',cost:500,salvage:600,lifeMonths:12,fundingAccount:'Cash'}
  reject('assetCreate',rejectAcq)
  reject('assetCreate',{...rejectAcq,salvage:0,fundingAccount:'Sales'})

  // Verify investing cash flow and protected asset control accounts
  let jan=statements(read(),1,'2024-01')
  assert.equal(jan.flows.find(f=>f.key==='investing').outflow,13000)
  for (const protectedAcct of ['Fixed assets','Accumulated depreciation','Depreciation expense','Gain or loss on asset disposal']) {
    reject('journal',{lines:journal(protectedAcct,'Cash',100)})
  }

  // Monthly depreciation runs across active assets and prevents duplicate month posting
  send('assetDepreciate',{period:'2024-01',person:'Controller'})
  reject('assetDepreciate',{period:'2024-01'})
  const afterJanDep=read()
  assert.equal(afterJanDep.fixedAssets.find(a=>a.id===a1).accumulated,1000)
  assert.equal(afterJanDep.fixedAssets.find(a=>a.id===a2).accumulated,450)
  assert.equal(afterJanDep.fixedAssets.find(a=>a.id===a2).status,'active')

  send('assetDepreciate',{period:'2024-02'})
  assert.equal(read().fixedAssets.find(a=>a.id===a2).accumulated,900)
  assert.equal(read().fixedAssets.find(a=>a.id===a2).status,'fully_depreciated')

  // Dispose a1 at a gain ($10,500 proceeds vs $10,000 NBV = $500 gain) and scrap a2 (NBV $100 loss)
  reject('assetDispose',{assetId:a1,disposalDate:'2024-02-15',proceeds:500,reason:'Before Feb dep'})
  send('assetDispose',{assetId:a1,disposalDate:'2024-03-01',proceeds:10500,proceedsAccount:'Cash',reason:'Sold upgrade'})
  reject('assetDispose',{assetId:a1,disposalDate:'2024-03-02',proceeds:0,reason:'Already gone'})
  send('assetDispose',{assetId:a2,disposalDate:'2024-03-01',proceeds:0,proceedsAccount:'Cash',reason:'Scrapped'})

  const ytd=statements(read(),1,'2024')
  assert.equal(ytd.trial.find(a=>a.name==='Fixed assets').balance,0)
  assert.equal(ytd.trial.find(a=>a.name==='Accumulated depreciation').balance,0)
  assert.equal(ytd.trial.find(a=>a.name==='Depreciation expense').balance,2900)
  assert.equal(ytd.trial.find(a=>a.name==='Gain or loss on asset disposal').balance,-400) // -$500 gain + $100 loss = -$400 net gain
  assert.deepEqual(ytd.flows.find(f=>f.key==='investing'),{key:'investing',inflow:10500,outflow:13000,net:-2500})

  // Recurring journal templates: month-end day clamping, duplicate date block, pause/resume & endDate
  const tmplId=send('recurringSave',{name:'Monthly Rent',frequency:'monthly',nextDate:'2024-01-31',endDate:'2024-03-15',
    cashClass:'operating',reason:'Warehouse lease',lines:journal('Rent','Cash',400)})
  reject('recurringSave',{name:'Bad dates',frequency:'monthly',nextDate:'2024-05-01',endDate:'2024-04-01',reason:'Invalid',lines:journal('Rent','Cash',100)})
  post(db,{entityId:1,type:'recurringRun',templateId:tmplId})
  reject('recurringRun',{templateId:tmplId,postingDate:'2024-01-31'})
  assert.equal(read().recurringTemplates[0].nextDate,'2024-02-29')
  send('recurringSave',{toggle:true,id:tmplId})
  assert.throws(()=>post(db,{entityId:1,type:'recurringRun',templateId:tmplId}),{status:400})
  send('recurringSave',{toggle:true,id:tmplId})
  post(db,{entityId:1,type:'recurringRun',templateId:tmplId})
  assert.equal(read().recurringTemplates[0].active,0) // 2024-03-29 > 2024-03-15 endDate
  verifyFinance(db)

  // Finance module switch blocks all 5 new commands
  send('modules',{enabled:[]})
  reject('assetCreate',{code:'FA-X',name:'Blocked',acquiredDate:'2024-03-01',cost:500,lifeMonths:5,fundingAccount:'Cash'})
  reject('assetDepreciate',{period:'2024-03'})
  reject('recurringSave',{name:'Blocked',frequency:'monthly',nextDate:'2024-03-01',reason:'No',lines:journal('Rent','Cash',10)})
  reject('recurringRun',{templateId:tmplId})
})
