import { teamDesk } from './team.js'
import { crmDesk, crmCommand, crmLabels } from './crm.js'
import { peopleDesk, peopleLabels, peopleCommand } from './people.js'
import { maintenanceDesk, serviceLabels } from './maintenance.js'
import { lists } from './lists.js'
import { sourcing } from './sourcing.js'
import { bindUnits, conversion, entered, unitOptions } from './units.js'
import { auth, signIn, changeFields, touch } from './access.js'
import { financeDesk, financeLabels, journalLines, financeCommand } from './finance.js'
import { cashLabels } from './statements.js'
import { salesDesk, salesLabels, salesCommand } from './sales.js'
import { payablesDesk, payablesLabels, payablesCommand } from './payables.js'
import { groupDesk, groupLabels, groupCommand } from './group.js'
import { contractsDesk, contractLabels, contractsCommand } from './contracts.js'
import { engineeringDesk, engineeringLabels, engineeringCommand } from './engineering.js'
import { expensesDesk, expenseLabels, expenseCommand } from './expenses.js'
import { planningDesk, planningLabels, planningCommand } from './planning.js'
import { qualityDesk, qualityLabels, qualityCommand } from './quality.js'
import { receivablesDesk, receivablesLabels, receivablesCommand } from './receivables.js'
import { shippingDesk, shippingLabels, shippingCommand } from './shipping.js'
import { treasuryDesk, treasuryLabels, treasuryCommand } from './treasury.js'
import { taxDesk, taxLabels, taxCommand } from './tax.js'
import { assistantDesk, assistantLabels, assistantCommand } from './assistant.js'
import { procurement, procurementLabels } from './procurement.js'
import { jobsDesk, jobLabels, jobCommand } from './jobs.js'
import { warehouseDesk, warehouseLabels, warehouseCommand } from './warehouse.js'
import { importCatalog, catalogCommand } from './import.js'
import { productionDesk, productionLabels, productionCommand, workSummary, effectiveSchedule } from './production.js'

const $ = selector => document.querySelector(selector)
const main = $('main'), modal = $('dialog')
modal.onclose = () => { if (!modal.open) modal.replaceChildren() }
const pages = { inventory: 'Inventory', purchasing: 'Purchasing', sales: 'Sales', engineering: 'Engineering', planning: 'Planning & MRP', shipping: 'Shipping', manufacturing: 'Manufacturing', quality: 'Quality', maintenance: 'Maintenance', jobs: 'Jobs', contracts: 'Contracts', contacts:'Contacts',
  crm:'CRM', assistant:'AI Assistant', team:'Team', people:'People', statements:'Statements', consolidation:'Consolidation', warehouse:'Warehouse', bills: 'Supplier bills', expenses: 'Expenses', receivables: 'Receivables', treasury: 'Treasury', tax: 'Tax & 1099', ledger: 'Ledger', reports: 'Reports' }
const labels = { ...financeLabels,assign:'Task',resolve:'Task update',rules:'Approval rules',decision:'Decision',close:'Period close', ...salesLabels, ...payablesLabels, ...groupLabels, ...contractLabels, ...engineeringLabels, ...expenseLabels, ...planningLabels, ...qualityLabels, ...receivablesLabels, ...shippingLabels, ...treasuryLabels, ...taxLabels, ...assistantLabels, ...productionLabels, ...procurementLabels, ...jobLabels, ...warehouseLabels, import:'Catalog import', match:'Supplier invoice', purchase:'Purchase order', quote:'Supplier quote', modules:'Company setup', item: 'Opening stock', order: 'Purchase order', receive: 'Receipt', sale: 'Sale',
  ...serviceLabels,...peopleLabels,...crmLabels,requisition:'Requisition',rfq:'Quote request',offer:'Offer',withdraw:'Withdrawal',
  bin:'Storage bin',transfer:'Transfer',count:'Stock count',
  contact:'Contact', editItem:'Item update', issue: 'Job issue', bill: 'Supplier bill', pay: 'Payment', cancel: 'Cancellation', reverse: 'Reversal', return: 'Return' }
const paths = {
  people:'M8 11A4 4 0 1 1 8 3A4 4 0 1 1 8 11 M2 21V18A5 5 0 0 1 7 13H9 M17 13V17L20 18 M17 10A6 6 0 1 1 17 22A6 6 0 1 1 17 10',
  crm:'M3 4H21V20H3Z M6 15L10 11L14 14L18 8',
  maintenance:'M4 4H20V21H4Z M9 2V6 M15 2V6 M4 9H20 M8 15L11 18L16 12',
  team:'M9 11a4 4 0 1 1 0-8 4 4 0 1 1 0 8 M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2 M16 4a4 4 0 0 1 0 7 M18 14a5 5 0 0 1 4 5v2',
  statements:'M3 21H21 M3 8L12 3L21 8H3 M5 11V18 M12 11V18 M19 11V18',
  consolidation:'M3 5H9V11H3Z M15 5H21V11H15Z M9 15H15V21H9Z M9 8H15 M12 11V15',
  warehouse:'M2 21V8L12 3L22 8V21H2 M6 21V11H18V21 M6 16H18 M12 16V21',
  contacts: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2Z',
  logo: 'M2 8 12 2 22 8 12 14Z M6 12 2 15 12 21 22 15 18 12',
  inventory: 'M2 7 12 2 22 7 22 17 12 22 2 17Z M2 7 12 12 22 7 M12 12V22',
  purchasing: 'M2 3H5L8 16H20L23 6H6 M9 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2 M19 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  sales: 'M4 2 7 4 10 2 13 4 16 2 20 4V22L16 20 13 22 10 20 7 22 4 20Z M8 9H16 M8 13H13',
  engineering: 'M14 3L21 10L10 21H3V14L14 3Z M11 6L18 13',
  planning: 'M3 17L9 11L13 15L21 7 M16 7H21V12',
  shipping: 'M1 6H15V16H1Z M15 9H19L22 12V16H15Z M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M18 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  manufacturing: 'M3 21V10L9 14V10L15 14V5H21V21H3 M7 17H9 M13 17H15',
  quality: 'M12 2L19 5V11C19 16 15.8 19.8 12 22C8.2 19.8 5 16 5 11V5Z M9 12L11 14L15 10',
  jobs: 'M3 6H21Q23 6 23 8V19Q23 21 21 21H3Q1 21 1 19V8Q1 6 3 6 M8 6V3H16V6 M1 12H23 M12 12V14',
  contracts: 'M6 2H15L20 7V22H6Z M15 2V7H20 M9 13H17 M9 17H14',
  bills: 'M5 2H14L20 8V22H5Z M14 2V8H20 M9 12H16 M9 16H16',
  expenses: 'M2 6H22V18H2Z M2 10H22 M6 14H10',
  receivables: 'M4 4H20V20H4Z M4 9H20 M9 14H15 M12 11V17',
  treasury: 'M3 21H21 M4 17H20 M6 13V17 M12 10V17 M18 7V17 M3 10L12 4L21 10',
  tax: 'M4 3H20V21L16 19L12 21L8 19L4 21Z M9 8L15 14 M9.5 14A.5 .5 0 1 1 8.5 14 M15.5 8A.5 .5 0 1 1 14.5 8',
  assistant: 'M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5Z',
  ledger: 'M2 4Q8 2 12 6Q16 2 22 4V20Q16 18 12 22Q8 18 2 20Z M12 6V22',
  reports: 'M4 21V14 M11 21V8 M18 21V3', down: 'M6 9 12 15 18 9', right: 'M9 5 16 12 9 19',
  download: 'M12 2V15 M7 10 12 15 17 10 M3 15V21H21V15',
  company: 'M2 22H22 M4 22V9L13 4V22 M13 10H20V22 M8 11V12 M8 16V17 M16 14V15',
  plus: 'M12 3V21 M3 12H21', close: 'M5 5 19 19 M5 19 19 5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15 21 21', menu: 'M3 5H21 M3 12H21 M3 19H21'
}
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const money = cents => usd.format(cents / 100 || 0)
const count = n => n.toLocaleString('en-US')
const units = n => count(n) + (n === 1 ? ' unit' : ' units')
const sum = (rows, fn) => rows.reduce((s, r) => s + fn(r), 0)
const date = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const btn = (action, label, id = '', cls = '', description = '') =>
  `<button type="button" data-do="${action}" data-id="${id}" class="${cls}"${description?' aria-description="'+esc(description)+'"':''}>${label}</button>`
const badge = (label, color) => `<span class="badge ${color}">${label}</span>`
const sub = (name, note) => `<b>${esc(name)}</b><small>${esc(note)}</small>`
const po = id => lineNumbers.get(id) ?? 'PO-' + String(id).padStart(4, '0')
const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`

let mode = localStorage.getItem('mode') === 'books' ? 'books' : 'sample'
let entityId = Number(localStorage.getItem('company-' + mode))
let page = 'inventory', filter = 'All items', query = '', group = 'account', all = false
let actor, team, data, version, items, orders, bills, events, csv, timer, books, buying, selling, paying, consolidating, contracting, plm, expDesk, pln, qc, collecting, dispatching, treas, taxView, aiView, making, workingJobs, storing, lineNumbers, directory, requests
const pagesOf=lists(table)
const itemIndex=new Map()
const item = id => itemIndex.get(id)
const order = id => orders.find(o => o.id === id)
const company = id => data.entities.find(c => c.id === id)?.name
const endpoint = () => '/api/v1/' + mode
const headers = { 'X-freeRP': '1' }
const modules = { crm:'CRM and customer support', people:'People, attendance and leave', purchasing:'Purchasing and supplier bills', sales:'Sales', engineering:'Engineering change orders, revisions and documents', expenses:'Travel & expense reports and card clearing', planning:'Demand planning, forecasting and MPS', shipping:'Transportation, handling units and landed cost', treasury:'Treasury, liquidity forecast and debt', tax:'Tax codes, exemptions, returns and 1099-NEC', assistant:'Bring-Your-Own-AI productivity assistant', manufacturing:'Manufacturing and work orders', consolidation:'Multi-currency & group consolidation', quality:'Quality inspections and CAPA', maintenance:'Equipment maintenance', jobs:'Jobs', contracts:'Service contracts & warranties', warehouse:'Warehouse transfers and counts', finance:'Bookkeeping and period close' }
let showService, attendance, crm
let enabled
const available = key => !Object.hasOwn(modules,key) || enabled.includes(key)

async function load() {
  try {
    const response = await fetch(endpoint(), { headers })
    if (response.status===401) return location.reload()
    if (!response.ok) throw Error()
    touch()
    $('#updates')?.remove()
    data = await response.json()
    itemIndex.clear()
    for (const i of data.items ?? []) itemIndex.set(i.id,i)
    version = response.headers.get('ETag')
    if (actor.role==='owner' && !company(entityId)) entityId = data.entities[0]?.id
    render()
  } catch (e) {
    console.error(e)
    $('aside').innerHTML = ''
    main.innerHTML = '<h1>Unable to load records</h1><p>Check that the local server is running, then reload to verify your last entry.</p>' + btn('reload', 'Reload')
  }
}

const sourcingDesk=()=>sourcing({actor,data,entityId,btn,esc,table,list:pagesOf.render,input,money,dialog})
const makeDesk=()=>productionDesk({data,entityId,company,items,orders,events,canOrder:available('purchasing'),btn,badge,sub,table,list:pagesOf.render,search,esc,option,binName,binOptions,dialog,money,number,input,select,sum,stats,match,saveCsv:rows=>{csv=rows}})
function render() {
  pagesOf.clear()
  making = null
  attendance=null
  requests=data.requisitions && (actor.role!=='owner' || page==='purchasing') ? sourcingDesk() : null
  team=mode==='books' ? teamDesk({actor,data,entityId,table,list:pagesOf.render,btn,dialog,esc,money,input,number,select,option,stats,labels,requests}) : null
  if (actor.role!=='owner') {
    document.body.className='staff'
    document.title='My work · freeRP'
    if (data.people) attendance=peopleDesk({data,actor,entityId,enabled:data.people.enabled,btn,esc,input,number,select,option,stats,list:pagesOf.render,table,dialog})
    main.innerHTML=team.work(attendance?.render())
    return
  }
  if (['team','people'].includes(page) && !team) page='inventory'
  const scoped = r => r.entityId === entityId
  items = data.items.filter(scoped)
  orders = data.orders.filter(scoped).reverse()
  bills = data.bills.filter(scoped).reverse()
  events = data.events.filter(scoped).reverse()
  const people = new Map()
  function include(kind,name,record) {
    const key = kind + '/' + name.toLowerCase()
    if (record || !people.has(key)) people.set(key,record || {kind,name})
  }
  for (const i of items) include('supplier',i.supplier)
  for (const q of data.quotes.filter(scoped)) include('supplier',q.supplier)
  for (const e of events) {
    if (e.type === 'sale' || Object.hasOwn(salesLabels,e.type)) include('customer',e.party)
    if (e.type === 'order') include('supplier',e.party)
  }
  for (const c of data.contacts.filter(scoped)) include(c.kind,c.name,c)
  directory = [...people.values()].sort((a,b) => a.name.localeCompare(b.name))
  lineNumbers = new Map(data.purchaseOrders.filter(scoped).flatMap(p =>
    p.lines.map((id,n) => [id,'PO-M' + String(p.id).padStart(4,'0') + ' / ' + (n+1)])))
  enabled = data.moduleChanges.findLast(scoped)?.enabled ?? Object.keys(modules).filter(k => !['manufacturing','maintenance','people','consolidation','contracts','crm','quality'].includes(k))
  const waiting=data.people?.entries.filter(e=>scoped(e) && e.status==='pending').length
  const plans=data.servicePlans.filter(scoped)
  const today=new Date().toISOString().slice(0,10)
  const due=plans.filter(p=>p.due && p.due<=today).length
  const qmOpen=(data.qmLots ?? []).filter(r => scoped(r) && r.status === 'open').length + (data.qmNcrs ?? []).filter(r => scoped(r) && r.status !== 'closed').length
  const visible=key=>available(key==='bills'?'purchasing':key==='receivables'?'sales':key) || (key==='maintenance' && plans.length) ||
    (key==='receivables' && (data.arInvoices?.some(scoped) || data.sales?.some(s=>scoped(s)&&s.type==='invoice'))) ||
    (key==='consolidation' && (data.consolGroups?.some(scoped) || data.fxRates?.some(scoped))) ||
    (key==='contracts' && (data.serviceContracts?.some(scoped) || data.installedUnits?.some(scoped) || data.warrantyClaims?.some(scoped))) ||
    (key==='engineering' && ((data.ecos ?? []).some(scoped) || (data.ecrs ?? []).some(scoped) || (data.engDocuments ?? []).some(scoped))) ||
    (key==='expenses' && ((data.expensePolicies ?? []).some(scoped) || (data.expenseReports ?? []).some(scoped) || (data.cardTransactions ?? []).some(scoped))) ||
    (key==='planning' && ((data.forecastPlans ?? []).some(scoped) || (data.plannedOrders ?? []).some(scoped))) ||
    (key==='quality' && (data.qmPlans?.some(scoped) || data.qmLots?.some(scoped) || data.qmNcrs?.some(scoped))) ||
    (key==='shipping' && ((data.shipments ?? []).some(scoped) || (data.landedCosts ?? []).some(scoped))) ||
    (key==='treasury' && ((data.debtFacilities ?? []).some(scoped) || (data.bankTransfers ?? []).some(scoped) || (data.cashForecastItems ?? []).some(scoped))) ||
    (key==='tax' && ((data.taxCodes ?? []).some(scoped) || (data.taxReturns ?? []).some(scoped) || (data.vendorTaxProfiles ?? []).some(scoped))) ||
    (key==='assistant' && ((data.aiProfiles ?? []).some(scoped) || (data.aiRuns ?? []).some(scoped))) ||
    (key==='crm' && data.crmHistory.some(scoped)) || (key==='people' && data.people?.profiles.some(scoped))
  if (!visible(page)) {
    page = 'inventory'
    history.replaceState(null,'','#inventory')
  }
  const open = orders.filter(o => o.open).length
  const openWork = events.filter(e => e.type === 'workOrder' && ['Planned','In progress'].includes(workSummary(events.filter(c => c.sourceId === e.id)).status)).length
  const pending = data.tasks?.filter(t=>!t.outcome && t.entityId===entityId && t.assignee===actor.id).length
  const nav = key => !visible(key) ? '' : `<a href="#${key}" ${page === key ? 'aria-current="page"' : ''}>${icon(key)}${pages[key]}
    ${key==='maintenance' && available(key) && due?'<span>'+due+'</span>':''}
    ${key==='people' && available(key) && waiting?'<span>'+waiting+'</span>':''}
    ${key==='quality' && qmOpen ? '<span>'+qmOpen+'</span>' : ''}
    ${key==='team' && pending ? '<span>'+pending+'</span>' : key === 'purchasing' && open ? '<span>' + open + '</span>' : key === 'manufacturing' && openWork ? '<span>' + openWork + '</span>' : ''}</a>`
  $('aside').innerHTML = `<div class="brand">${icon('logo')}freeRP</div>
    <div class="company">${icon('company')}<select aria-label="Company" id="company">
    ${data.entities.map(c => option(c.id,c.name,c.id === entityId)).join('')}
    ${option('new','+ New company')}${option('switch',mode === 'sample' ? 'Open my books' : 'Try sample data')}
    </select>${icon('down')}</div>
    <nav><h2>Workspace</h2>${['inventory','warehouse','purchasing','sales','crm','engineering','planning','shipping','manufacturing','quality','maintenance','jobs','contracts','contacts','assistant'].map(nav).join('')}
    <h2>Finance</h2>${['bills','expenses','receivables','treasury','tax','ledger','reports','statements','consolidation'].map(nav).join('')}
    ${team?nav('people')+nav('team'):''}</nav>
    <footer>${entityId ? btn('setup',icon('company') + 'Company setup') : ''}
    ${btn('download',icon('download') + 'Download data')}
    ${btn('password','Change passphrase')}${btn('logout','Sign out · '+esc(actor.login))}
    <div><i></i>Local database${mode === 'sample' ? ' · Sample' : ''}</div></footer>`
  document.title = pages[page] + ' · freeRP'
  const actions = { inventory:['item','New item'], contacts:['contact','New contact'], sales:['sale','New sale'], manufacturing:['workOrder','New work order'], jobs:['issue','Issue parts'], bills:['bill','New bill'], ...(available('sales') ? { receivables:['ar-invoice','Direct invoice'] } : {}) }
  const action = page === 'warehouse' ? ['bin','New bin'] : actions[page]
  main.innerHTML = `<header><button type="button" data-do="menu" aria-controls="workspace" aria-expanded="false">${icon('menu')}<span class="sr">Menu</span></button>
    <h1 tabindex="-1">${pages[page]}</h1>${entityId && page!=='team' ? btn('csv',icon('download') + 'Export CSV') +
      (page === 'inventory' ? btn('import','Import CSV or Excel') : '') +
      (page === 'manufacturing' ? btn('bom','New bill of materials') : '') +
      (page === 'consolidation' && available('consolidation') ? btn('gc-fx','Add FX rate') + btn('gc-group',icon('plus') + 'New group','','primary') : '') +
      (page === 'contracts' && available('contracts') ? btn('sc-unit','Register unit') + btn('sc-contract',icon('plus') + 'New contract','','primary') : '') +
      (page === 'quality' && available('quality') ? btn('qm-plan','New plan') + btn('qm-lot',icon('plus') + 'New inspection lot','','primary') : '') +
      (page === 'receivables' && available('sales') ? btn('ar-dunning','Run dunning') + btn('ar-receipt','Batch receipt') : '') +
      (action ? btn(action[0],icon('plus') + action[1],'','primary') : '') : ''}</header>
    <div id="body"></div>`
  if (!entityId) {
    $('#body').innerHTML = `<section><h2>Start your books</h2><p>Your companies use a separate database from the sample records.</p>
      ${btn('entity','Create company','','primary')} ${btn('switch','Try sample data')}</section>`
    return
  }
  if (page === 'inventory') inventory()
  else if (page==='people') {
    attendance=peopleDesk({data,actor,entityId,enabled:available('people'),company,btn,esc,input,number,select,option,stats,list:pagesOf.render,table,dialog,saveCsv:rows=>{csv=rows}})
    $('#body').innerHTML=attendance.render()
  }
  else if (page==='crm') {
    crm=crmDesk({data,entityId,company,items,directory,btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,
      money,number,input,select,dollars,sum,match,sub,enabled:available('crm'),canQuote:available('sales'),saveCsv:rows=>{csv=rows}})
    crm.render()
  }
  else if (page==='maintenance') showService=maintenanceDesk({data,entityId,events,plans,enabled:available('maintenance'),today,
    btn,esc,option,dialog,input,number,select,stats,sum,money,badge,list:pagesOf.render,saveCsv:rows=>{csv=rows}})
  else if (page==='team') $('#body').innerHTML=team.admin()
  else if (page === 'warehouse') {
    storing = warehouseDesk({data,entityId,items,bins,binName,binOptions,btn,badge,stats,number,input,select,sum,esc,money,table,list:pagesOf.render,dialog,option,search,match,sub,saveCsv:rows=>{csv=rows},pagesRender:pagesOf.render})
    storing.render()
  }
  else if (page === 'statements') {
    books=financeDesk({data,entityId,events,labels,enabled:available('finance'),btn,badge,table,list:pagesOf.render,esc,option,dialog,
      money,number,input,select,sum,stats,saveCsv:rows=>{csv=rows}})
    books.render()
  }
  else if (page === 'consolidation') {
    consolidating = groupDesk({data,entityId,company,enabled:available('consolidation'),btn,badge,stats,table,list:pagesOf.render,esc,option,dialog,number,input,select,money,sum,sub,saveCsv:rows=>{csv=rows}})
    consolidating.render()
  }
  else if (page === 'contacts') {
    $('#body').innerHTML = `<section><div class="bar"><h2>Suppliers and customers</h2>${search('contacts')}</div><div id="results"></div></section>`
    contactRows()
  }
  else if (page === 'manufacturing') {
    making = makeDesk()
    making.render()
  }
  else if (page === 'quality') {
    qc = qualityDesk({data,entityId,company,items,bins,binName,binOptions,events,orders,enabled:available('quality'),btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,number,input,select,match,sub,saveCsv:rows=>{csv=rows}})
    qc.render()
  }
  else if (page === 'bills') {
    paying = payablesDesk({data,entityId,company,events,orders,bills,directory,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,dollars,sum,match,po,saveCsv:rows=>{csv=rows},download,headers,mode,actor})
    paying.render()
  }
  else if (page === 'contracts') {
    contracting = contractsDesk({data,entityId,company,items,directory,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),enabled:available('contracts'),btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,dollars,match,sub,saveCsv:rows=>{csv=rows}})
    contracting.render()
  }
  else if (page === 'engineering') {
    plm = engineeringDesk({data,entityId,company,items,events,btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,sum,match,saveCsv:rows=>{csv=rows},enabled:available('engineering')})
    plm.render()
  }
  else if (page === 'expenses') {
    expDesk = expensesDesk({data,entityId,company,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),events,btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,dollars,sum,match,saveCsv:rows=>{csv=rows},enabled:available('expenses')})
    expDesk.render()
  }
  else if (page === 'planning') {
    pln = planningDesk({data,entityId,company,items,orders,events,btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,sum,match,sub,canOrder:available('purchasing'),saveCsv:rows=>{csv=rows},enabled:available('planning')})
    pln.render()
  }
  else if (page === 'receivables') {
    collecting = receivablesDesk({enabled:available('sales'),data,entityId,company,events,directory,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,dollars,sum,match,saveCsv:rows=>{csv=rows},headers,mode,actor})
    collecting.render()
  }
  else if (page === 'shipping') {
    dispatching = shippingDesk({data,entityId,company,items,events,orders,directory,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,dollars,sum,match,saveCsv:rows=>{csv=rows},enabled:available('shipping')})
    dispatching.render()
  }
  else if (page === 'treasury') {
    treas = treasuryDesk({data,entityId,company,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),events,bills,btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,dollars,sum,match,saveCsv:rows=>{csv=rows},enabled:available('treasury')})
    treas.render()
  }
  else if (page === 'tax') {
    taxView = taxDesk({data,entityId,company,events,directory,accounts:data.accounts.filter(a=>!a.entityId||a.entityId===entityId),btn,badge,stats,table,list:pagesOf.render,search,esc,option,dialog,money,number,input,select,sum,match,sub,saveCsv:rows=>{csv=rows},downloadCsv,enabled:available('tax')})
    taxView.render()
  }
  else if (page === 'assistant') {
    aiView = assistantDesk({data,entityId,company,enabled:available('assistant'),mode,headers,load,btn,badge,stats,table,search,esc,option,dialog,number,input,select,match})
    aiView.render()
  }
  else if (page === 'reports') reports()
  else transactions()
}

const stats = entries => `<section class="stats">${entries.map(([label,value]) =>
  `<div><h2>${label}</h2><strong>${value}</strong></div>`).join('')}</section>`
function table(names, rows, empty = 'No records yet.') {
  if (!rows.length) return `<p class="empty">${empty}</p>`
  const row = (cells, tag) => '<tr>' + cells.map((c,n) =>
    `<${tag} ${tag==='th'?'scope="col" ':''}class="${names[n].startsWith('#') ? 'num' : ''}">${c}</${tag}>`).join('') + '</tr>'
  const region=names.length>=5?` tabindex="0" role="region" aria-label="${esc(names.filter(Boolean).slice(0,3).join(', ').replaceAll('#',''))} table"`:''
  return `<div class="scroll"${region}><table><thead>${row(names.map(n => n.replace(/^#/,'') || '<span class="sr">Actions</span>'),'th')}</thead>
    <tbody>${rows.map(c => row(c,'td')).join('')}</tbody></table></div>`
}
const search = placeholder => `<label class="search">${icon('search')}<input type="search" id="search"
  value="${esc(query)}" placeholder="Search ${placeholder}" aria-label="Search ${placeholder}"></label>`
const match = (...values) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
const low = i => i.suggested > 0
const incoming = i => i.onOrder > 0
const binName = id => {
  const b = data.bins.find(b => b.id === id)
  return b.warehouse + ' / ' + b.name
}
const bins = () => data.bins.filter(b => b.entityId === entityId)
const binOptions = (selected,exclude) => bins().filter(b => b.id !== exclude)
  .map(b => option(b.id,binName(b.id),b.id === selected)).join('')
const methods = { standard:'Standard',fifo:'First in, first out',average:'Moving average' }

function warehouse() {
  const stock = data.stock.filter(s => item(s.itemId).entityId === entityId)
  const journal = new Set(events.map(e => e.id))
  const value = sum(stock,s => s.value)
  const difference = value - sum(data.lines,l => l.account === 'Inventory' && journal.has(l.eventId) ? l.debit-l.credit : 0)
  $('#body').innerHTML = stats([['Warehouses',new Set(bins().map(b => b.warehouse.toLowerCase())).size],
    ['Storage bins',bins().length],['Stock value',money(value)],['Ledger difference',money(difference)]]) +
    `<section><div class="bar"><h2>Stock by location</h2>${btn('count','Record count')}${search('barcode, serial or bin')}</div>
    <div id="results"></div></section>
    <section><div class="bar"><h2>Bin totals</h2></div>
    ${table(['Warehouse','Bin','#Units','#Value'],bins().map(b => {
      const rows = stock.filter(s => s.binId === b.id)
      return [esc(b.warehouse),esc(b.name),sum(rows,r=>r.qty),money(sum(rows,r=>r.value))]
    }))}</section>`
  warehouseRows()
}

function warehouseRows() {
  const rows = []
  csv = [['Warehouse','Bin','SKU','Item','Lot','Serial','Barcode','Units','Unit','Value','Method','Reserved']]
  data.stock.forEach((s,n) => {
    const i = item(s.itemId)
    if (i.entityId !== entityId || !match(i.sku,i.name,i.barcode,s.lot,s.serial,binName(s.binId))) return
    const b = data.bins.find(b=>b.id===s.binId)
    const detail = [binName(s.binId),s.lot && 'Lot '+s.lot,s.serial && 'Serial '+s.serial,money(s.value)].filter(Boolean)
    rows.push([btn('detail',sub(i.name,i.sku),i.id,'link')+'<small class="bin-note">'+esc(detail.join(' · '))+'</small>',
      esc(binName(s.binId)),esc(s.lot),esc(s.serial),s.qty+' '+esc(i.unit)+(s.reserved?'<small>'+s.reserved+' reserved</small>':''),money(s.value),
      btn('count','Count',n+1,'',i.sku+' · '+detail.join(' · '))+(bins().length>1 ? btn('transfer','Move',n+1,'',i.sku+' · '+detail.join(' · ')) : '')])
    csv.push([b.warehouse,b.name,i.sku,i.name,s.lot,s.serial,i.barcode,s.qty,i.unit,s.value/100,i.costing,s.reserved])
  })
  $('#results').innerHTML = pagesOf.render('stock locations',['Item','Location','Lot','Serial','#On hand','#Value',''],rows,'No stock matches. Receive an order or record a count.') +
    (bins().length===1 ? '<p>Add a second bin to move stock. Use a new warehouse name to open another location.</p>' : '')
}

function warehouseForm(type,id) {
  const row = data.stock[id-1]
  const move = type === 'transfer'
  const add = type === 'bin'
  if (!add && !items.length) return dialog('No items yet',btn('item','New item'))
  const title = add ? 'New bin' : move ? 'Move stock' : 'Record count'
  let fields = input('warehouse','Warehouse','Main') + input('name','Bin name')
  if (!add) {
    fields = select('itemId','Item',items.filter(i=>!row || i.id===row.itemId).map(i=>option(i.id,i.sku+' · '+i.name)).join('')) +
      select('binId',move?'From':'Location',move ? option(row.binId,binName(row.binId)) : binOptions(row?.binId)) +
      (move ? select('toBinId','To',binOptions(null,row.binId)) : '') +
      input('lot','Lot (optional)',row?.lot,false) + input('serial','Serial number',row?.serial,false) +
      number('qty',move?'Units to move':'Actual units counted',move ? 1 : '',move ? 1 : 0) +
      input('person','Counted or moved by (optional)','',false) + input('reason','Reason')
  }
  dialog(title,`<form data-type="${type}"><div class="fields">${fields}</div>
    <p id="preview" aria-live="polite"></p><p role="alert"></p>
    <div class="actions">${btn('close','Cancel')}<button class="primary">${add?'Save bin':move?'Move stock':'Post count'}</button></div></form>`)
  if (add) return
  const f = $('form').elements
  if (row) {
    f.lot.readOnly = f.serial.readOnly = true
    if (!move) f.binId.innerHTML = option(row.binId,binName(row.binId))
  }
  function preview() {
    const i = item(+f.itemId.value)
    f.serial.required = Boolean(i.serialized)
    f.serial.closest('label').hidden = !i.serialized
    if (!i.serialized) f.serial.value = ''
    const current = data.stock.find(s => s.itemId === i.id && s.binId === +f.binId.value &&
      s.lot === f.lot.value.trim() && s.serial === f.serial.value.trim())?.qty ?? 0
    const change = +f.qty.value-current
    $('#preview').textContent = move ? `${current} available. Total stock and value stay the same.` :
      `${current} on record in this bin for this lot and serial. ` + (f.qty.value === '' ? 'Enter the quantity you found.' :
        change > 0 ? `Add ${change} at ${money(i.cost)} each.` : change < 0 ? `Remove ${-change} at recorded cost.` : 'No adjustment needed.')
  }
  $('form').oninput = preview
  preview()
  if (row) f.qty.focus()
}

function inventory() {
  $('#body').innerHTML = stats([
    ['Stock value', money(sum(items,i => i.value))], ['Total items', count(items.length)],
    ['Low stock', '<i class="amber"></i>' + items.filter(low).length], ['On order', count(sum(items,i => i.onOrder))]
  ]) + `<section><div class="bar"><div class="tabs">${[['All items',items],['Low stock',items.filter(low)],['On order',items.filter(incoming)]]
    .map(([label,rows]) => `<button type="button" data-do="filter" data-id="${label}" aria-pressed="${filter===label}">${label} <span>${rows.length}</span></button>`).join('')}</div>
    ${search('inventory')}</div><div id="results"></div></section>`
  inventoryRows()
}
function inventoryRows() {
  const visible = items.filter(i => (filter === 'All items' || (filter === 'Low stock' ? low(i) : incoming(i))) &&
    match(i.name,i.sku,i.supplier,i.barcode))
  const status = i => low(i) ? ['Low stock','orange'] : incoming(i) ? ['On order','blue'] :
    i.qty ? ['In stock','green'] : ['Out of stock','orange']
  csv = [['Item','SKU','Supplier','On hand','Reorder at','Target','Pack','Unit cost','Price','Status','On order','Suggested','Unit','Lead days','Barcode','Costing','Serialized','Stock value','Reserved','Available','Additional units'],
    ...visible.map(i => [i.name,i.sku,i.supplier,i.qty,i.min,i.target,i.pack,(i.cost/100).toFixed(2),(i.price/100).toFixed(2),status(i)[0],i.onOrder,i.suggested,i.unit,i.leadDays,i.barcode,i.costing,i.serialized,i.value/100,i.reserved,i.available,i.conversions])]
  $('#results').innerHTML = pagesOf.render('items',['Item','Supplier','#On hand','#Reorder at','#Stock cost per unit','Status',''],visible,
    items.length ? 'No matching items.' : 'Use New item to add your first SKU.', i => [
    btn('detail',sub(i.name,'SKU: ' + i.sku),i.id,'link'),esc(i.supplier),count(i.qty),count(i.min),money(i.qty ? i.value/i.qty : i.cost),
    badge(...status(i)),icon('right')
  ])
}

function contactRows() {
  const names = ['Name','Type','Contact','Phone','Email','Address','Terms (days)']
  const visible = directory.map((c,index) => ({index,row:[c.name,c.kind,c.contact,c.phone,c.email,c.address,c.terms]}))
    .filter(c => match(...c.row))
  csv = [names,...visible.map(c => c.row.map(v => v ?? ''))]
  $('#results').innerHTML = pagesOf.render('contacts',['Name','','Type','Contact','Phone','Email','Address','Terms (days)'],
    visible,undefined,({index,row}) => [esc(row[0]),btn('contact','Edit',index+1,'',row[0]+' · '+row[1]),...row.slice(1).map(esc)])
}

function transactions() {
  buying = page === 'purchasing' ? procurement({data,entityId,items,orders,directory,btn,badge,stats,number,input,select,sum,esc,money,table,list:pagesOf.render,dialog,option,po}) : null
  selling = page === 'sales' ? salesDesk({data,entityId,company,items,directory,btn,badge,stats,table,list:pagesOf.render,search,esc,option,binName,dialog,
    money,number,input,select,dollars,sum,match}) : null
  workingJobs = page === 'jobs' ? jobsDesk({data,entityId,items,directory,binName,btn,badge,stats,number,input,select,sum,esc,money,table,list:pagesOf.render,dialog,option}) : null
  const suggestions = items.filter(low)
  const draft = page === 'purchasing' && suggestions.length ? `<section><div class="bar"><h2>Suggested purchases</h2>
    ${btn('draft','Download draft')}</div>` + pagesOf.render('purchase suggestions',['Supplier','Item','#Free','#Inbound','#Target','#Buy',''],
      suggestions.sort((a,b) => a.supplier.localeCompare(b.supplier)).map(i => [esc(i.supplier),esc(i.name),i.available,i.onOrder,i.target,i.suggested,
        btn('proc-new','Order',i.id)])) + '</section>' : ''
  $('#body').innerHTML = (buying?.panel || selling?.panel || workingJobs?.panel || '') + (buying?requests.panel:'') + draft + `<section><div class="bar"><h2>${page === 'purchasing' ? 'Order lines' : page === 'jobs' ? 'Materials issued' :
    page === 'ledger' ? 'Journal entries' : 'Cash sales'}</h2>${selling?'':search(pages[page].toLowerCase())}</div>
    <p>Open an entry to see linked records, corrections and returns.</p><div id="results"></div></section>`
  transactionRows()
  if (buying) {
    $('#buffer').oninput = buying.forecast
    buying.forecast()
  }
}
function transactionRows() {
  const salesRows = selling?.render(Boolean(query.trim()))
  let names, rows, empty
  const entries = new Map(events.map(e => [e.id,e]))
  const eventName = e => labels[e.type] + (e.sourceId ? ' of #' + e.sourceId : e.reversed ? ' · Reversed' :
    e.returned ? ' · ' + e.returned + ' returned' : '')
  if (page === 'purchasing') {
    const ids = new Map(events.filter(e => e.type === 'order').map(e => [e.orderId,e.id]))
    const heldPoIds = new Set()
    const holdState = new Map()
    for (const h of data.poHolds ?? []) holdState.set(h.purchaseId, h.action)
    for (const [pid, act] of holdState) if (act === 'hold') heldPoIds.add(pid)
    const heldOrders = new Set((data.purchaseLines ?? []).filter(l => heldPoIds.has(l.purchaseId)).map(l => l.orderId))
    names = ['Entry','Order','Item','Supplier','','#Open','#Ordered','#Received','#Cancelled','#Returned','#Total','#Net total','Entered as']
    rows = orders.map(o => [ids.get(o.id),po(o.id),o.description,o.supplier,
      (o.open ? (heldOrders.has(o.id) ? badge('On hold','orange') : btn('receive','Receive',o.id,'',po(o.id)+' · '+o.description)) : '') + (o.unbilled ? btn('bill','Bill',o.id,'',po(o.id)+' · '+o.description) : '') ||
      (o.cancelled || o.returned ? badge('Closed','blue') : badge('Complete','green')),
      o.open,o.qty,o.received,o.cancelled,o.returned,money(o.qty*o.cost),money((o.open+o.received)*o.cost),entered(o)])
    empty = 'Create an order to start receiving.'
  } else if (page === 'bills') {
    const ids = new Map(events.filter(e => e.type === 'bill').map(e => [e.billId,e.id]))
    names = ['Entry','Invoice','Supplier','Order','#Units','#Total','Due','#Balance','Status','']
    rows = bills.map(b => [ids.get(b.id),b.ref,order(b.orderId).supplier,po(b.orderId),b.qty,money(b.cost*b.qty),b.due,money(b.balance),
      b.voided ? 'Reversed' : b.paid ? 'Paid' : b.balance<b.cost*b.qty?'Part paid':'Matched',b.voided || b.paid ? '' : btn('pay','Record payment',b.id,'',b.ref+' · '+order(b.orderId).supplier)])
    empty = 'Receive items in Purchasing, then match a supplier bill.'
  } else if (page === 'ledger') {
    const references=new Map(bills.map(b=>[b.id,b.ref]))
    names = ['Entry','Date','Source','Account','#Debit','#Credit','Project','Department','Person tag','Reason','Signed in as','Approval','Entered as']
    rows = data.lines.filter(l => entries.has(l.eventId)).reverse().map(l => {
      const e = entries.get(l.eventId)
      return [e.id,e.postingDate,eventName(e) + (e.itemId?' · '+item(e.itemId).sku:'') + (e.orderId ? ' · ' + po(e.orderId) : '') +
        (e.billId ? ' · ' + references.get(e.billId) : ''),l.account,money(l.debit),money(l.credit),
        e.project,e.department,e.person,e.reason,e.operator || 'Unverified',e.requestId ?? '',entered(e)]
    })
  } else {
    const jobs = page === 'jobs'
    names = ['Entry','Date','Event',jobs ? 'Job' : 'Customer','Item','Lot','#Units',jobs ? '#Material cost' : '#Total','Person','Department','Reason']
    rows = events.filter(e => (entries.get(e.sourceId) || e).type === (jobs ? 'issue' : 'sale')).map(e =>
      [e.id,e.postingDate,eventName(e),jobs ? e.project : e.party,item(e.itemId).name,e.lot,-e.movement,
        money(e.sourceId ? -e.amount : e.amount),e.person,e.department,e.reason])
  }
  const clean = row => row.filter((_,n) => names[n])
  const visible = query.trim()?rows.filter(row => match(...clean(row),item(entries.get(row[0])?.itemId)?.sku)):rows
  csv = [clean(names).map(n => n.replace(/^#/,'')), ...visible.map(clean)]
  if (salesRows) {
    for (const row of csv.slice(1)) row.push('','','',row[0],'','')
    csv[0].push('Due','Document balance','Source','Document','Location','Serial')
    csv.push(...salesRows)
  }
  $('#results').innerHTML = pagesOf.render(page==='sales'?'cash sales':'records',names,visible,
    query ? 'No matching records.' : empty,row => row.map((value,n) => n === 0 ?
    btn('trace','<span class="sr">Entry </span>' + value,value,'entry') : names[n] ? esc(value) : value))
}

function reports() {
  const groups = {account:'Account',entityId:'Company',department:'Department',project:'Project',person:'Person tag',operator:'Signed in as'}
  const entries = new Map((all ? data.events : events).map(e => [e.id,e]))
  const lines = data.lines.filter(l => entries.has(l.eventId))
  const totals = new Map()
  for (const l of lines) {
    const e = entries.get(l.eventId)
    const key = group === 'entityId' ? company(e.entityId) : group === 'account' ? '' : e[group]
    if (!match(key,l.account)) continue
    const id = JSON.stringify([key,l.account])
    if (!totals.has(id)) totals.set(id,{ key, account:l.account, debit:0, credit:0 })
    const r = totals.get(id)
    r.debit += l.debit
    r.credit += l.credit
  }
  const byGroup = group !== 'account'
  const names = [...(byGroup ? [groups[group]] : []),'Account','#Debit','#Credit','#Net debit']
  const rows = [...totals.values()].sort((a,b) => a.key.localeCompare(b.key) || a.account.localeCompare(b.account))
  const values = r => [...(byGroup ? [r.key || (group==='operator'?'Unverified':'Unassigned')] : []), r.account]
  const amounts = r => [r.debit,r.credit,r.debit-r.credit]
  csv = [names.map(n => n.replace(/^#/,'')), ...rows.map(r => [...values(r),...amounts(r).map(v => v/100)])]
  const balance = account => sum(lines,l => l.account === account ? l.debit-l.credit : 0)
  if (!$('#group')) $('#body').innerHTML = `<div id="report-stats"></div>
    <section><div class="bar"><label>Group by <select id="group">${Object.entries(groups).map(([k,l]) => option(k,l,k === group)).join('')}</select></label>
    <label><input type="checkbox" id="all" ${all ? 'checked' : ''}> All companies</label>
    ${search('balances')}</div><div id="results"></div></section>`
  $('#report-stats').innerHTML = stats([['Inventory',money(balance('Inventory'))],['Payables',money(-balance('Accounts payable') || 0)],
    ['Sales',money(-balance('Sales') || 0)],['Job materials',money(balance('Job costs'))]])
  $('#results').innerHTML = pagesOf.render('balances',names,rows,undefined,r=>[...values(r).map(esc),...amounts(r).map(money)])+`
    <p>Visible debits ${money(sum(rows,r => r.debit))} · Credits ${money(sum(rows,r => r.credit))}
    ${all ? ' · Combined USD figures before eliminations' : ''}</p>`
}

function dialog(title,content) {
  modal.innerHTML = `<header><h2 id="dialog-title">${esc(title)}</h2>
    ${btn('close',icon('close') + '<span class="sr">Close</span>')}</header>${content}`
  const posting = modal.querySelector('form[data-type]')
  if (posting && !posting.dataset.team && ['item','sale','issue','receive','bill','pay','transfer','count','reverse','return','order','ship',
    'invoice','credit','collect','refund','undoCash','unship','release','decline','proc-match','proc-purchase','reserve','estimate','lead',
    'bom','workOrder','startWork','workCost','finishWork','cancelWork'].includes(posting.dataset.type)) {
    const day = new Date().toISOString().slice(0,10)
    posting.querySelector('[role=alert]').insertAdjacentHTML('beforebegin',
      `<label>Posting date <input type="date" required name="postingDate" max="${day}" value="${day}"></label>`)
  }
  if (!modal.open) modal.showModal()
  else modal.querySelector('button').focus()
  modal.scrollTop = 0
}
function detail(i) {
  const history = events.filter(e => e.itemId === i.id)
  const changes = data.changes.filter(c => c.itemId === i.id).reverse()
  dialog(i.name,`<p>${esc(i.sku)} · ${esc(i.supplier)} · ${i.leadDays} days · Base cost ${money(i.cost)} per ${esc(i.unit)} · Price ${money(i.price)}</p>
    <p>${methods[i.costing]} · Stock value ${money(i.value)}${i.serialized?' · Serial tracking':''}${i.barcode?' · Barcode '+esc(i.barcode):''}</p>
    ${stats([['On hand',i.qty],['Reserved',i.reserved],['Available',i.available],['On order',i.onOrder]])}
    <p>${i.suggested ? 'Buy ' + i.suggested + ' units to replenish stock.' : 'No reorder needed.'} Minimum ${i.min} · Target ${i.target} · Pack size ${i.pack}.</p>
    <div class="actions">${available('purchasing') ? btn('order','Create order',i.id,'primary') : ''}
      ${i.available && available('sales') ? btn('sale','Sell',i.id) : ''}
      ${i.available && available('jobs') ? btn('issue','Issue to job',i.id) : ''}${btn('editItem','Edit item',i.id)}</div>
    ${i.conversions?'<p>Additional units · '+esc(i.conversions)+'</p>':''}
    ${changes.length ? '<details><summary>Previous settings</summary>' + table(['Date','Name','Supplier','Price','Min','Target','Pack','Days','Additional units','Reason'],
      changes.map(({previous:p,created,reason}) => [date(created),esc(p.name),esc(p.supplier),money(p.price),p.min,p.target,p.pack,p.leadDays,esc(p.conversions),esc(reason)])) + '</details>' : ''}
    <h3>Available stock</h3>${pagesOf.render('item locations',['Location','Lot','Serial','#Quantity','#Reserved','#Value'],data.stock.filter(l => l.itemId === i.id).map(l => [esc(binName(l.binId)),esc(l.lot || 'Unassigned'),esc(l.serial),l.qty,l.reserved,money(l.value)]),'No units available.')}
    <h3>Activity</h3><p>Open an event to review its posting, correct it or record a return.</p>
    ${pagesOf.render('item events',['Event','Lot','Reference','#Stock change','#Value'],history.map(e => [
      btn('trace',sub(labels[e.type] + ' #' + e.id,e.postingDate),e.id,'link'),esc(e.lot),
      esc([e.sourceId && 'Entry ' + e.sourceId,e.orderId && po(e.orderId),e.project,e.party].filter(Boolean).join(' · ')),e.movement,money(e.amount)
    ]))}`)
}

function returnLimit(e) {
  const remaining = e.qty - e.returned
  if (e.type === 'sale') return remaining
  const source = data.moves.find(m => m.eventId === e.id)
  const units = sum(data.moves.filter(m => m.itemId === e.itemId && m.lot === e.lot && m.binId === source.binId &&
    m.serial === source.serial && m.layer === source.layer),m => m.qty)
  return Math.min(remaining,order(e.orderId).unbilled,units)
}
function trace(id) {
  const e = events.find(row => row.id === id)
  const i = item(e.itemId)
  const o = order(e.orderId)
  const purchase=o && data.purchaseLines.find(l=>l.orderId===o.id)
  const request=purchase && data.requisitions.find(r=>r.purchaseId===purchase.purchaseId)
  const b = bills.find(b => b.id === e.billId)
  const entries = data.lines.filter(l => l.eventId === id)
  const categories=data.cashClasses.filter(c=>c.eventId===(e.type==='reverse'?e.sourceId:id))
  const plan=data.servicePlans.find(p=>p.id===(e.type==='servicePlan'?e.id:e.sourceId))
  const equipment=plan && data.fixedAssets.find(a=>a.id===plan.assetId)
  const service=data.serviceLogs.find(l=>l.eventId===id)
  const refs = [e.qty && e.type!=='pay' && units(e.qty),o && po(o.id),b?.ref,e.party,
    e.lot && 'Lot ' + e.lot, e.project, e.department, e.person]
  const stock = i ? sum(events.filter(r => r.itemId === i.id && r.id < id), r => r.movement) : 0
  const salesDoc = data.sales.find(r=>r.id===id)?.documentId
  const opportunity=salesDoc && data.crmOpportunities.find(r=>r.quoteEventId===salesDoc)
  if (opportunity) refs.push(opportunity.code+' · '+opportunity.title)
  const siblings = new Set(salesDoc ? data.sales.filter(r=>r.documentId===salesDoc).map(r=>r.id) : [])
  const linked = events.filter(r => r.id !== id && (r.id === e.sourceId || r.sourceId === id ||
    siblings.has(r.id) ||
    (o && r.orderId === o.id && (e.type === 'order' || r.type === 'order')) || (b && r.billId === b.id)))
  let actions = '', note = ''
  if (e.reversed) note = 'Reversed. The original posting is preserved below.'
  else if (e.type === 'order' && o.open) actions = btn('cancel','Cancel open units',id)
  else if (e.type === 'bill' && b.balance<b.cost*b.qty) note = 'Reverse the linked payment before reversing this bill.'
  else if (['bill','pay','issue','journal','opening'].includes(e.type)) actions = btn('reverse','Reverse entry',id)
  else if (service && plan?.lastId===id) actions=btn('reverse','Reverse entry',id)
  else if (['sale','receive'].includes(e.type)) {
    const max = returnLimit(e)
    if (max) actions = btn('return',e.type === 'sale' ? 'Customer return' : 'Return to supplier',id)
    if (max === e.qty) actions += btn('reverse','Reverse entry',id)
    if (e.returned) note = `${e.returned} of ${e.qty} units returned. `
    if (max < e.qty - e.returned) note += 'Only unbilled stock still available in the original bin and lot can be returned. Reverse related payments and bills first if needed.'
  }
  if (e.type==='sale') actions += btn('receipt','Cash receipt',id)
  const bomParts = e.type === 'bom' ? data.bomParts.filter(p => p.bomId === id) : []
  const workDate = e.type === 'workOrder' ? data.workDates.find(d => d.workId === id)?.due : ''
  const workStatus = e.type === 'workOrder' ? workSummary(events.filter(r => r.sourceId === id)).status : ''
  const workSched = e.type === 'workOrder' ? effectiveSchedule(e, workDate, data.workPlans ?? []) : null
  const workStation = workSched?.stationId ? data.workStations?.find(s => s.id === workSched.stationId)?.name : ''
  const workCost = e.type === 'workCost' ? data.workCosts.find(c => c.eventId === id) : null
  if (e.type === 'workOrder' && workStatus !== 'Cancelled') actions += btn('cancelWork', 'Cancel work order', id)
  dialog(labels[e.type] + ' · Entry ' + id,`<p>${i ? esc(i.name)+' · '+esc(i.sku)+' · ' : ''}Posted ${e.postingDate}</p><p>Recorded ${new Date(e.created).toLocaleString()}</p>
    <p>${esc(refs.filter(Boolean).join(' · '))}</p>
    ${workSched ? `<p>Start ${esc(workSched.plannedStart)} · Due ${esc(workSched.due)} · Status ${esc(workStatus)}${workStation ? ' · Station ' + esc(workStation) : ''}${workSched.plannedMinutes ? ' · ' + workSched.plannedMinutes + ' planned min' : ''}</p>` : ''}
    ${workCost ? `<p>Labor ${workCost.minutes} min at ${money(workCost.rate)}/hr · Overhead ${money(workCost.overhead)}</p>` : ''}
    ${siblings.size>1?'<p>Part of '+labels[e.type]+' #'+salesDoc+' · '+siblings.size+' lines</p>':''}
    ${e.enteredUnit?'<p>Entered as '+esc(entered(e))+' = '+e.qty+' '+esc(i.unit)+'</p>':''}
    <p>${e.operator?'Signed in as '+esc(e.operator):'No verified operator · earlier or sample entry'}
      ${e.requestId?btn('team-review','Approval #'+e.requestId,e.requestId):''}
      ${request?btn('src-view','REQ-'+request.id,request.id):''}</p>
    ${e.reason ? '<p><b>Reason</b> ' + esc(e.reason) + '</p>' : ''}
    ${equipment?'<p>'+esc(equipment.name)+' · '+btn('trace','Acquisition '+equipment.acquireEventId,equipment.acquireEventId)+'</p>':''}
    ${service?'<p>Due '+service.due+' · '+service.downtime+' minutes down · Paid '+money(e.amount)+'</p>':''}
    ${workSched?.revisions.length ? '<h3>Schedule history</h3>' + table(['Recorded','Station','Start','Due','#Planned min','Signed in as','Reason'],
      workSched.revisions.map(p => [new Date(p.created).toLocaleString(), esc(data.workStations?.find(s => s.id === p.stationId)?.name ?? 'Unassigned'),
        esc(p.plannedStart), esc(p.due), p.plannedMinutes, esc(p.operator || 'Unverified'), esc(p.reason)])) : ''}
    ${bomParts.length ? '<h3>Bill of materials components</h3>' + table(['Component', '#Qty per unit'],
      bomParts.map(p => { const c = item(p.itemId); return [esc(c.sku + ' · ' + c.name), p.qty + ' ' + esc(c.unit)] })) : ''}
    ${categories.length?'<h3>Cash flow history</h3>'+table(['Recorded','Category','Signed in as','Reason'],
      categories.map(c=>[new Date(c.created).toLocaleString(),cashLabels[c.activity],esc(c.operator || 'Unverified'),esc(c.reason)])):''}
    ${i ? stats([['Before',stock],['Change',e.movement],['After',stock+e.movement],['Value',money(e.amount)]]) : ''}
    ${o ? `<p>${po(o.id)} now · ${o.open} open · ${o.received} received · ${o.unbilled} unbilled · ${o.cancelled} cancelled · ${o.returned} returned</p>` : ''}
    ${note ? '<p>' + note + '</p>' : ''}<div class="actions">${actions}</div>
    ${e.type === 'count' ? '<p>Physical count · '+e.qty+' on hand in this bin for the selected lot and serial.</p>' : ''}
    ${data.moves.some(m=>m.eventId===id) ? '<h3>Stock movements</h3>'+table(['Location','Serial','Cost source','#Change','#Value'],
      data.moves.filter(m=>m.eventId===id).map(m=>[esc(binName(m.binId)),esc(m.serial),
        m.layer && m.layer!==id ? btn('trace','Entry '+m.layer,m.layer,'link') : methods[i.costing],m.qty,money(m.value)])) : ''}
    <h3>Journal</h3>
    ${table(['Account','#Debit','#Credit'],entries.map(l => [esc(l.account),money(l.debit),money(l.credit)]),'No financial posting for this event.')}
    ${linked.length ? '<h3>Linked entries</h3>' + table(['Event','#Units','#Value','Reason'],linked.map(r => [
      btn('trace',sub(labels[r.type] + ' #' + r.id,r.id === e.sourceId ? 'Original entry' :
        r.sourceId ? 'Of entry ' + r.sourceId : r.reversed ? 'Reversed' : r.postingDate),r.id,'link'),
      r.qty,money(r.amount),esc(r.reason)])) : ''}
    ${i?'<p>'+btn('detail','Back to item',i.id)+'</p>':''}`)
}

const input = (name,label,value='',required=true) => `<label>${label}<input name="${name}" maxlength="120" value="${esc(value)}" ${required ? 'required' : ''}></label>`
const number = (name,label,value='',min=1,step=1) =>
  `<label>${label}<input name="${name}" type="number" required min="${min}" step="${step}" value="${value}"></label>`
const select = (name,label,options) => `<label>${label}<select name="${name}">${options}</select></label>`
const dollars = (name,label,value) => number(name,label,value,0.01,0.01)
function receipt(id) {
  const e = events.find(r=>r.id===id)
  const i = item(e.itemId)
  dialog('Cash receipt',`<article class="proc-paper"><h2>${esc(company(entityId))}</h2>
    <h3>Cash receipt #${id} · ${e.postingDate}</h3><p>${esc(e.party)}</p>
    ${table(['SKU','#Units','#Price','#Total'],[[esc(i.sku),e.qty,money((e.amount-e.tax)/e.qty),money(e.amount)]])}
    ${e.tax?'<p>Sales tax included in total · '+money(e.tax)+'</p>':''}
    <p>${e.reversed?'Reversed':e.returned?'Units returned · '+e.returned:'Paid in cash'}</p></article>
    <div class="actions">${btn('trace','Back',id)}${btn('print-sale','Print or save PDF','','primary')}</div>`)
}

function correction(type,id) {
  const e = events.find(row => row.id === id)
  const i = item(e.itemId), o = order(e.orderId)
  const returning = type === 'return', cancelling = type === 'cancel'
  const title = cancelling ? 'Cancel open units' : returning ?
    (e.type === 'sale' ? 'Customer return' : 'Return to supplier') : 'Reverse entry'
  const max = returning ? returnLimit(e) : cancelling ? o.open : e.qty
  const refs = [labels[e.type] + ' #' + id,i?.name,i?.sku,e.party,o && po(o.id),bills.find(b => b.id === e.billId)?.ref,
    e.lot && 'Lot ' + e.lot,e.project]
  dialog(title,`<form data-type="${type}"><p>${esc(refs.filter(Boolean).join(' · '))}</p>
    <input type="hidden" name="${cancelling ? 'orderId' : 'eventId'}" value="${cancelling ? o.id : id}">
    <div class="fields">${returning ? number('qty','Units to return (up to ' + max + ')',1) : ''}${input('reason','Reason')}</div>
    <p id="preview" aria-live="polite"></p>
    <p>This adds a permanent local record. No funds move and no message is sent.</p>
    <p role="alert"></p><div class="actions">${btn('trace','Go back',id)}
      <button class="primary">Confirm ${cancelling ? 'cancellation' : returning ? 'return' : 'reversal'}</button></div></form>`)
  const f = $('form').elements
  function preview() {
    const qty = returning ? Number(f.qty.value) : max
    if (!i) {
      $('#preview').textContent='Reverse debits and credits of '+money(e.amount)+' with a linked journal entry.'
      return
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > max) {
      $('#preview').textContent = `Enter a whole number from 1 to ${max}.`
      return
    }
    const taxAt = n=>Number((BigInt(e.tax)*BigInt(n)+BigInt(e.qty)/2n)/BigInt(e.qty))
    const amount = money(qty===e.qty?e.amount:(e.amount-e.tax)/e.qty*qty+taxAt(qty+e.returned)-taxAt(e.returned))
    const effect = {
      order: 'Close the remaining units. Stock and journal balances stay unchanged.',
      receive: returning ? 'Remove the units and close them on the order. Paid freight stays paid.' : 'Remove the units, reverse any freight payment and reopen the order.',
      sale: 'Restore stock and reduce cash and sales by ' + amount + '.',
      issue: 'Restore stock and reduce job costs by ' + amount + '.',
      bill: 'Void the bill, reduce payables and make these units available to bill again.',
      pay: 'Restore cash and payables. The bill becomes unpaid.'
    }
    $('#preview').textContent = `${units(qty)} · ${amount}. ${effect[e.type]}` +
      (e.movement ? ` Stock changes from ${i.qty} to ${i.qty - Math.sign(e.movement)*qty}.` : '')
  }
  if (returning) {
    f.qty.max = max
    f.qty.oninput = preview
  }
  preview()
  $('form').querySelector('input:not([type=hidden])').focus()
}
function form(type,id) {
  let fields = '', title, submit, context = '', linked
  if (type === 'entity') {
    title = 'New company'
    submit = 'Create company'
    fields = input('name','Company name')
    context = mode === 'sample' ? 'This company will be part of the sample database.' : 'This company starts with empty books in USD.'
  } else if (type === 'contact') {
    const c = directory[id-1]
    title = c ? 'Edit contact' : 'New contact'
    submit = 'Save contact'
    context = c ? 'Name and type identify this contact. Changes keep a history.' : 'Using an existing name and type updates that contact.'
    fields = (c ? `<input type="hidden" name="kind" value="${c.kind}"><input type="hidden" name="name" value="${esc(c.name)}"><b>${esc(c.name)} · ${c.kind}</b>`
      : select('kind','Type',option('supplier','Supplier')+option('customer','Customer')) + input('name','Name')) +
      input('contact','Contact person',c?.contact,false) + input('phone','Phone',c?.phone,false) +
      input('email','Email',c?.email,false) + input('address','Address',c?.address,false) +
      number('terms','Payment terms (days)',c?.terms ?? 0,0)
  } else if (type === 'item' || type === 'editItem') {
    const i = type === 'editItem' ? item(id) : null
    title = i ? 'Edit item' : 'New item'
    submit = 'Save item'
    if (i) context = i.sku + ' · ' + money(i.cost) + ' per ' + i.unit + '. Existing orders and posted values stay unchanged.'
    fields = (i ? `<input type="hidden" name="itemId" value="${id}">` : input('sku','SKU') +
      number('qty','Opening units',0,0) + input('unit','Unit of measure','each') + dollars('cost','Unit cost ($)') +
      select('costing','How to value stock',Object.entries(methods).map(([k,v])=>option(k,v)).join('')) +
      select('serialized','Track each serial number?',option('no','No')+option('yes','Yes · start at zero'))) +
      input('barcode','Barcode (optional)',i?.barcode,false) +
      input('name','Item name',i?.name) + input('supplier','Supplier',i?.supplier) + number('leadDays','Supplier lead time (days)',i?.leadDays ?? 0,0) +
      dollars('price','Sale price ($)',i ? (i.price/100).toFixed(2) : '') + number('min','Reorder below',i?.min ?? 0,0) +
      number('target','Target stock',i?.target ?? 0,0) + number('pack','Pack size',i?.pack ?? 1) +
      input('conversions','Additional units (optional)<small>Example · Box=6; Case=24</small>',i?.conversions,false) +
      (i ? input('reason','Why is this changing?') : '')
  } else if (['order','sale','issue'].includes(type)) {
    const buying = type === 'order'
    const available = items.filter(i => buying || i.available)
    if (!available.length) return dialog('No available items','<p>Add an item or receive stock first.</p>' + btn('item','New item'))
    title = {order:'New purchase order',sale:'New sale',issue:'Issue parts to job'}[type]
    submit = {order:'Create order',sale:'Record cash sale',issue:'Issue parts'}[type]
    fields = select('itemId','Item',available.map(i => option(i.id,i.name + ' · ' + i.sku,i.id === id)).join('')) +
      number('qty','Quantity',1) + (buying ? '' : select('binId','Location','') + select('lot','Stock lot','') + select('serial','Serial number','')) +
      (type === 'sale' ? input('party','Customer') + number('taxRate','Sales tax (%)',0,0,0.01) : '')
    context = buying ? 'This records a local purchase order. Nothing is sent to the supplier.' : ''
  } else if (type === 'pay') {
    const b = bills.find(b => b.id === id)
    title = 'Record payment'
    submit = 'Record payment'
    linked = b.orderId
    context = `Record up to ${money(b.balance)} paid to ${order(b.orderId).supplier} for ${b.ref}? This entry does not transfer funds.`
    fields = `<input type="hidden" name="billId" value="${id}">` + dollars('amount','Payment ($)',(b.balance/100).toFixed(2))
  } else {
    const receiving = type === 'receive'
    const choices = orders.filter(o => receiving ? o.open : o.unbilled)
    if (!choices.length) return dialog('No receipts to bill','<p>Receive a purchase order first. Each receipt can only be billed once.</p>' + btn('purchasing','Open purchasing'))
    title = receiving ? 'Receive stock' : 'Match supplier bill'
    submit = receiving ? 'Post receipt' : 'Post bill'
    fields = select('orderId','Purchase order',choices.map(o => option(o.id,po(o.id) + ' · ' + item(o.itemId).name,o.id === id)).join('')) +
      number('qty','Quantity') + (receiving ? select('binId','Receive into',binOptions()) + input('lot','Lot (optional)','',false) +
        input('serial','Serial number','',false) + number('freight','Freight paid in cash ($)',0,0,0.01) : dollars('cost','Invoice unit cost ($)') + input('ref','Invoice reference'))
  }
  if (['order','receive','sale','issue'].includes(type)) fields += '<label>Quantity entered in<select id="quantity-unit" name="quantityUnit"></select></label>'
  if (!['item','entity','editItem','contact'].includes(type)) {
    fields += input('project',type === 'issue' ? 'Job or project' : 'Project (optional)','',type === 'issue') +
      input('department','Department (optional)','',false) + input('person','Person (optional)','',false)
  }
  dialog(title,`<form data-type="${type}">${context ? '<p>' + esc(context) + '</p>' : ''}
    <div class="fields">${fields}</div><p id="preview" aria-live="polite"></p>
    <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">${submit}</button></div></form>`)
  const f = $('form').elements
  const party = f.party || f.supplier
  if (party) {
    const kind = f.party ? 'customer' : 'supplier'
    party.setAttribute('list','known-parties')
    $('form').insertAdjacentHTML('beforeend','<datalist id="known-parties">' +
      directory.filter(c => c.kind === kind).map(c => option(c.name,c.name)).join('') + '</datalist>')
  }
  if (type === 'editItem') {
    f.namedItem('name').focus()
    return
  }
  function setup() {
    if (f.quantityUnit) f.quantityUnit.value=''
    if (f.itemId) {
      const i = item(+f.itemId.value)
      f.qty.value = type === 'order' ? i.suggested || i.pack : 1
      if (f.lot) {
        const rows = data.stock.filter(s=>s.itemId===i.id && s.qty-s.reserved-(s.held ?? 0)>0)
        f.binId.innerHTML = [...new Set(rows.map(s=>s.binId))].map(b=>option(b,binName(b))).join('')
        f.binId.onchange = () => {
          const here = rows.filter(s=>s.binId===+f.binId.value)
          f.lot.innerHTML = [...new Set(here.map(s=>s.lot))].map(l=>
            option(l,(l || 'Unassigned')+' · '+sum(here,s=>s.lot===l?s.qty-s.reserved-(s.held ?? 0):0)+' available')).join('')
          f.lot.onchange = () => {
            f.serial.innerHTML = here.filter(s=>s.lot===f.lot.value).map(s=>option(s.serial,s.serial)).join('')
            preview()
          }
          f.lot.onchange()
        }
        f.binId.onchange()
      }
    }
    if (f.orderId) {
      linked = +f.orderId.value
      const o = order(linked)
      f.qty.value = type === 'bill' ? o.unbilled : item(o.itemId).serialized ? 1 : o.open
      if (f.serial) f.serial.value = ''
      if (f.cost) f.cost.value = (o.cost/100).toFixed(2)
    }
    const unit = $('#quantity-unit')
    if (unit) {
      const i = item(f.itemId ? +f.itemId.value : order(linked).itemId)
      unit.innerHTML = unitOptions(i,option)
      unit.closest('label').hidden = unit.length===1 || Boolean(i.serialized && type !== 'order')
      bindUnits(i,unit,f.qty,preview)
    }
    if (f.serial) {
      const i = item(f.itemId ? +f.itemId.value : order(linked).itemId)
      f.serial.required = Boolean(i.serialized)
      f.serial.closest('label').hidden = !i.serialized
      f.qty.max = i.serialized ? 1 : 1000000
    }
    if (linked) {
      const source = events.find(e => e.orderId === linked && e.type === 'order')
      f.project.value = source.project
      f.department.value = source.department
    }
    preview()
  }
  function preview() {
    if (!f.itemId && !f.orderId) return
    const o = f.orderId && order(+f.orderId.value)
    const i = item(o ? o.itemId : +f.itemId.value)
    const qty = +f.qty.value * conversion(i,f.quantityUnit?.value).factor
    const unit = type === 'sale' ? i.price : o?.cost ?? i.cost
    let note = `${qty} × ${money(unit)} = ${money(qty*unit)}`
    if (type === 'order') note = `${i.supplier} · ${i.available} available + ${i.onOrder} incoming · Target ${i.target} · Suggested ${i.suggested}. ` + note
    if (type==='sale' && +f.taxRate.value) {
      const tax=Math.round(qty*unit*Math.round(+f.taxRate.value*100)/10000)
      note+=' · Tax '+money(tax)+' · Total '+money(qty*unit+tax)
    }
    if (type === 'issue' && i.costing !== 'standard') note = `${qty} units at ${methods[i.costing].toLowerCase()} cost in the selected bin and lot.`
    if (type === 'receive') {
      note += ` · ${o.supplier} · ${o.open} open · New stock ${i.qty+qty}`
      const freight = Math.round(+f.freight.value*100)
      if (freight) note += ` · Cash decreases by ${money(freight)}. ` + (i.costing==='standard' ?
        'Freight goes to price variance.' : 'Stock value increases by '+money(qty*unit+freight)+'.')
    }
    if (type === 'bill') {
      const difference = (Math.round(f.cost.value*100)-unit)*qty
      note = `${o.supplier} · ${o.qty} ordered · ${o.received} received · ${o.unbilled} unbilled. PO value for ${note}.`
      if (qty > o.unbilled) note += ` ${qty-o.unbilled} units exceed unbilled receipts.`
      if (difference) note += ` Invoice differs by ${money(difference)}.`
    }
    $('#preview').textContent = (f.quantityUnit?.value?qty+' '+i.unit+' · ':'')+note
  }
  $('form').oninput = e=>{ if (e.target!==f.itemId && e.target!==f.orderId) preview() }
  if (f.itemId || f.orderId) (f.itemId || f.orderId).onchange = setup
  setup()
  $('form').querySelector('input:not([type=hidden]),select,button').focus()
}

function setupCompany() {
  const changes = data.moduleChanges.filter(c => c.entityId === entityId).reverse()
  dialog('Company setup',`<form data-type="modules">
    <p><b>${esc(company(entityId))}</b> · ${mode === 'sample' ? 'Sample data' : 'My books'}</p>
    <fieldset><legend>Which workflows do you use?</legend>
      ${Object.entries(modules).filter(([key])=>!['people','crm'].includes(key)||team).map(([key,name]) =>
        `<label><input type="checkbox" name="enabled" value="${key}" ${available(key) ? 'checked' : ''}> ${name}</label>`).join('')}
    </fieldset>
    <p>Turn off a workflow to stop new entries. Stock, history, corrections and reports stay available.${team?'':' People and staff sign-ins are available in My books.'}</p>
    ${changes.length ? '<details><summary>Setup history</summary>' + table(['Date','Enabled'],changes.map(c =>
      [new Date(c.created).toLocaleString(),c.enabled.map(k => modules[k]).join(', ') || 'Core only'])) + '</details>' : ''}
    <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">Save setup</button></div></form>
    <h3>First steps</h3>
    <ol><li>Add an item with its current stock and unit cost.</li>
      <li>Set a minimum and a target to see what to reorder.</li>
      <li>Open an item's activity to check what changed and why.</li></ol>
    <h3>Local backup</h3>
    <p>Save both databases, including every company, in the server's backups folder. Keep a private copy on a separate drive.</p>
    ${btn('backup','Back up now')} <p id="backup-status" role="status"></p>`)
}
async function saveBackup(control) {
  const status = $('#backup-status')
  control.disabled = true
  status.textContent = 'Checking and saving records…'
  try {
    const response = await fetch('/api/v1/backup', { method:'POST', headers })
    if (!response.ok) throw Error()
    status.textContent = 'Saved in ' + (await response.json()).folder
  } catch {
    status.textContent = 'Could not confirm the backup. Check disk space and the server log, then try again.'
  } finally {
    control.disabled = false
  }
}

modal.onsubmit = async event => {
  event.preventDefault()
  const form = event.target
  if (!form.dataset.type) return
  const command = { entityId, type:form.dataset.type }
  const fields = new FormData(form)
  const sourcingForm=command.type.startsWith('src-')
  const prodForm=Object.hasOwn(productionLabels,command.type) || command.type==='mrp-requisition'
  const jobForm=command.type.startsWith('job-')
  const whForm=command.type.startsWith('wh-')
  const salesForm=command.type.startsWith('sales-')
  const finForm=command.type.startsWith('fin-')
  const crmForm=command.type.startsWith('crm-')
  const apForm=command.type.startsWith('ap-')
  const gcForm=command.type.startsWith('gc-')
  const scForm=command.type.startsWith('sc-')
  const ecmForm=command.type.startsWith('ecm-')
  const expForm=command.type.startsWith('exp-')
  const plnForm=command.type.startsWith('pln-')
  const qmForm=command.type.startsWith('qm-')
  const arForm=command.type.startsWith('ar-')
  const tmForm=command.type.startsWith('tm-')
  const trForm=command.type.startsWith('tr-')
  const payrollForm=['estimateWages','saveComp','recordRegister','voidRegister'].includes(command.type)
  const taxForm=command.type.startsWith('tax-')
  const aiForm=['aiProfileSave','aiProfileDelete','ai-key-save'].includes(command.type)
  if (sourcingForm || command.type === 'import' || command.type.startsWith('proc-') || prodForm || jobForm || whForm || salesForm || finForm || apForm || gcForm || scForm || crmForm || ecmForm || expForm || plnForm || qmForm || arForm || tmForm || trForm || payrollForm || taxForm || aiForm) {
    try {
      Object.assign(command,payrollForm?peopleCommand(form):crmForm?crmCommand(form):sourcingForm?requests.command(form):command.type === 'import' ? catalogCommand(form) : prodForm ? productionCommand(form) : jobForm ? jobCommand(form) : whForm ? warehouseCommand(form) : salesForm ? salesCommand(form) : finForm ? financeCommand(form) : apForm ? payablesCommand(form) : gcForm ? groupCommand(form) : scForm ? contractsCommand(form) : ecmForm ? engineeringCommand(form) : expForm ? expenseCommand(form) : plnForm ? planningCommand(form) : qmForm ? qualityCommand(form) : arForm ? receivablesCommand(form) : tmForm ? shippingCommand(form) : trForm ? treasuryCommand(form) : taxForm ? taxCommand(form) : aiForm ? assistantCommand(form) : buying.command(form))
    } catch (error) {
      form.querySelector('[role=alert]').textContent = error.message
      return
    }
  } else if (command.type === 'modules') command.enabled = fields.getAll('enabled')
  else for (const [key,value] of fields) {
    if (['cost','price','freight','amount','taxRate','ending'].includes(key)) command[key] = Math.round(Number(value)*100)
    else if (key==='shipmentIds') command.shipmentIds=fields.getAll(key).map(Number)
    else if (['binId','toBinId','statementId','assignee','taskId','assetId','intervalDays','downtime','userId','entryId','breakMinutes','shiftId','periodId'].includes(key)) command[key] = Number(value)
    else if (key === 'serialized') command.serialized = value === 'yes'
    else if (['qty','min','target','pack','leadDays','terms','itemId','orderId','billId','eventId'].includes(key)) command[key] = Number(value)
    else command[key] = value
  }
  if (command.type==='rules') Object.assign(command,{purchases:fields.has('purchases'),payments:fields.has('payments')})
  if (fields.has('requestId')) command.requestId=Number(fields.get('requestId'))
  if (fields.has('postingDate')) command.postingDate=fields.get('postingDate')
  if (command.type==='scheduleShift') command.weekdays=fields.getAll('weekdays').map(Number)
  if (command.type==='leaveRequest') command.quarters=Number(command.quarters)
  if (command.type==='setAllowance') Object.assign(command,{year:Number(command.year),days:Number(command.days),carryLimit:Number(command.carryLimit)})
  if (command.type==='lockPayroll') command.checked=command.checked==='yes'
  if (['timeEntry','scheduleShift'].includes(command.type) && command.end==='00:00') command.end='24:00'
  if (form.salesLines) command.lines=form.salesLines()
  if (command.type==='journal' || command.type==='opening') command.lines=journalLines(form)
  if (command.type==='reconcile') command.eventIds=fields.getAll('cleared').map(Number)
  if (command.type==='closeBooks') command.type='close'
  const submit = form.querySelector('.primary')
  if (submit.disabled) return
  submit.disabled = true
  try {
    if (['invite','disable','reset','password'].includes(command.type)) {
      if (command.type==='password' && command.confirm!==command.password) throw Error('Passphrases must match.')
      delete command.confirm
      const result=await auth(headers,command)
      if (command.type==='password') return
      modal.close()
      await load()
      if (result.temporary) dialog('Temporary passphrase',`<p>Give this to ${esc(command.login)} privately. They must replace it at first sign-in. It is shown once.</p>
        <label>Temporary passphrase<input class="temporary" readonly value="${esc(result.temporary)}"></label>
        <div class="actions">${btn('close','Done','','primary')}</div>`)
      return
    }
    if (command.type === 'ai-key-save') {
      const keyRes = await fetch('/api/v1/ai/key', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, entityId, profileId: command.profileId, apiKey: command.apiKey })
      })
      const keyResult = await keyRes.json()
      if (!keyRes.ok) {
        form.querySelector('[role=alert]').textContent = keyResult
        return
      }
      modal.close()
      await load()
      clearTimeout(timer)
      $('#notice').textContent = keyResult.hasKey ? 'API key saved locally' : 'API key cleared'
      timer = setTimeout(() => $('#notice').textContent = '', 3000)
      return
    }
    let pendingAiKey = ''
    if (command.type === 'aiProfileSave') {
      pendingAiKey = String(command.apiKey ?? '').trim()
      delete command.apiKey
    }
    const body=JSON.stringify(command)
    if (form.previousBody!==body) {
      form.previousBody=body
      form.retryKey=crypto.randomUUID()
    }
    const res = await fetch(endpoint(), { method:'POST', headers:{...headers,'Content-Type':'application/json','If-Match':version,
      'Idempotency-Key':form.retryKey},body })
    if (res.status===401) return location.reload()
    const result = await res.json()
    if (!res.ok) {
      form.querySelector('[role=alert]').textContent = result
      return
    }
    if (pendingAiKey) {
      const keyRes = await fetch('/api/v1/ai/key', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, entityId, profileId: result.id, apiKey: pendingAiKey })
      })
      if (!keyRes.ok) {
        form.querySelector('[role=alert]').textContent = await keyRes.json()
        return
      }
    }
    modal.close()
    if (command.type==='scheduleShift') attendance?.week(command.firstDay)
    if (command.type === 'entity') {
      entityId = result.id
      localStorage.setItem('company-' + mode,entityId)
    }
    filter = 'All items'
    query = ''
    await load()
    if (sourcingForm && requests) {
      if (command.type==='rfq') requests.act('paper',result.id)
      else requests.act('view',command.type==='requisition'?result.id:+form.dataset.request)
    }
    clearTimeout(timer)
    $('#notice').textContent = result.pending?'Approval requested':command.type === 'entity' ? 'Company created' : labels[command.type] + ' recorded'
    timer = setTimeout(() => $('#notice').textContent = '',3000)
  } catch (error) {
    form.querySelector('[role=alert]').textContent = error instanceof TypeError ? 'Connection interrupted. Check your records before retrying.' : error.message
  } finally {
    submit.disabled = false
  }
}
function download(name,content,type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content],{type}))
  a.download = 'freeRP-' + mode + '-' + name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),5000)
}
function downloadCsv(name,rows) {
  download(name,'\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n'),'text/csv;charset=utf-8')
}
async function payrollTime(control) {
  const file=attendance.payFile()
  if (!file) return
  document.querySelector('#pay-warning').textContent=''
  control.disabled=true
  try {
    const response=await fetch('/api/v1/inbox',{headers,cache:'no-store'})
    if (!control.isConnected || document.querySelector('#pay-checked:not(:checked)')) return
    if (response.ok && response.headers.get('ETag')===version) downloadCsv(file.name,file.csv)
    else document.querySelector('#pay-warning').textContent='Refresh records and review the period again before downloading.'
  } catch {
    if (control.isConnected) document.querySelector('#pay-warning').textContent='Could not check for changes. Reconnect and retry.'
  } finally {
    control.disabled=false
  }
}
function cell(v) {
  const s = String(v)
  const prefix = typeof v === 'string' && /^\s*[=+@\-＝＋＠－]/u.test(s) ? "'" : ''
  return '"' + prefix + s.replaceAll('"','""') + '"'
}
function switchMode() {
  localStorage.setItem('mode', mode === 'sample' ? 'books' : 'sample')
  location.reload()
}
function navigate() {
  const route = location.hash.slice(1)
  page = Object.hasOwn(pages,route) ? route : 'inventory'
  query = ''
  filter = 'All items'
  all = false
  modal.close()
  document.body.classList.remove('menu')
  if (data) {
    render()
    main.querySelector('h1')?.focus({preventScroll:true})
  }
  window.scrollTo(0,0)
}
function showMenu(open) {
  const button=$('[data-do=menu]')
  document.body.classList.toggle('menu',open)
  button.setAttribute('aria-expanded',String(open))
  if (open) $('#company').focus()
  else button.focus()
}
document.addEventListener('keydown',event=>{
  if (event.key==='Escape' && !modal.open && document.body.classList.contains('menu')) showMenu(false)
})
function announceResults() {
  const count=csv.length-1
  $('#matches').textContent=`${count} matching ${count===1?'row':'rows'}`
}
window.onhashchange = navigate
document.onclick = event => {
  const step=event.target.closest('.pages button')
  if (step) return pagesOf.change(step)
  const control = event.target.closest('[data-do]')
  if (event.target.closest('nav a') && document.body.classList.contains('menu')) {
    showMenu(false)
    main.querySelector('h1')?.focus()
  }
  if (!control && event.target.closest('tbody tr')) {
    event.target.closest('tr').querySelector('.link')?.click()
    return
  }
  if (!control) return
  const action = control.dataset.do, id = +control.dataset.id
  if (action === 'menu') showMenu(!document.body.classList.contains('menu'))
  else if (action === 'close') modal.close()
  else if (action === 'reload') location.reload()
  else if (action === 'switch') switchMode()
  else if (action==='logout') auth(headers,{type:'logout'}).catch(()=>location.reload())
  else if (action==='password') dialog('Change passphrase',`<form data-type="password"><div class="stack">${changeFields()}</div>
    <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">Save passphrase</button></div></form>`)
  else if (action.startsWith('team-')) team.open(action.slice(5),id)
  else if (action==='people-pay') payrollTime(control)
  else if (action.startsWith('people-')) attendance.show(action.slice(7),id)
  else if (action.startsWith('src-')) (requests ??= sourcingDesk()).act(action.slice(4),id)
  else if (action === 'setup') setupCompany()
  else if (action === 'import') importCatalog({dialog,items,esc,table,btn})
  else if (action.startsWith('fin-')) books.open(action.slice(4),id)
  else if (Object.hasOwn(serviceLabels,action)) showService(action,id)
  else if (action === 'receipt') receipt(id)
  else if (action === 'print-sale') window.print()
  else if (Object.hasOwn(salesLabels,action) || action==='paper' || action.startsWith('sales-')) selling.action(action,id)
  else if (action === 'prod-paper') (making ?? makeDesk()).paper(id)
  else if (action === 'prod-sub') (making ?? makeDesk()).open('workOrder', id, {
    qty: +control.dataset.qty, plannedStart: control.dataset.start, due: control.dataset.due,
    reason: 'MRP sub-assembly for ' + control.dataset.name
  })
  else if (action === 'mrp-requisition' || Object.hasOwn(productionLabels,action)) (making ?? makeDesk()).open(action,id)
  else if (action.startsWith('job-')) workingJobs.action(action,id)
  else if (action.startsWith('crm-')) crm.action(action,id)
  else if (action.startsWith('ap-')) paying.action(action,id)
  else if (action.startsWith('gc-')) consolidating.action(action,id)
  else if (action.startsWith('sc-')) contracting.action(action,id)
  else if (action.startsWith('ecm-')) plm.action(action,id)
  else if (action.startsWith('exp-')) expDesk.action(action,id)
  else if (action === 'pln-requisition') (making ?? makeDesk()).open('mrp-requisition', 0, { buyShortages: pln.buyShortages() })
  else if (action.startsWith('pln-')) pln.action(action,id,control)
  else if (action.startsWith('qm-')) qc.action(action,id)
  else if (action.startsWith('ar-')) collecting.action(action,id,control.dataset.id)
  else if (action.startsWith('tm-')) dispatching.action(action,id)
  else if (action.startsWith('tr-')) treas.action(action,id)
  else if (action.startsWith('tax-')) taxView.action(action,id)
  else if (action.startsWith('ai-')) aiView.action(action,id,control.dataset.id)
  else if (action.startsWith('proc-')) buying.action(action,id)
  else if (action === 'backup') saveBackup(control)
  else if (action === 'purchasing') { modal.close(); location.hash = action }
  else if (action === 'filter') {
    filter=control.dataset.id
    for (const button of document.querySelectorAll('[data-do=filter]')) button.setAttribute('aria-pressed',String(button===control))
    inventoryRows()
    announceResults()
  }
  else if (action.startsWith('wh-') || ['count','transfer','bin'].includes(action)) (storing ?? warehouseDesk({data,entityId,items,bins,binName,binOptions,btn,badge,stats,number,input,select,sum,esc,money,table,list:pagesOf.render,dialog,option,search,match,sub,saveCsv:rows=>{csv=rows},pagesRender:pagesOf.render})).action(action,id)
  else if (action === 'detail') detail(item(id))
  else if (action === 'trace') trace(id)
  else if (['cancel','return','reverse'].includes(action)) correction(action,id)
  else if (action === 'csv') downloadCsv(page + '.csv',csv)
  else if (action === 'download') dialog('Download data',`<p>Export all companies, orders, stock, bills and journal entries in ${mode === 'sample' ? 'the sample database' : 'your books'} as JSON. Keep the file private.</p>
    ${data.people?.profiles.length?'<label><input type="checkbox" id="include-people"> Include private People profiles, schedules, hours, leave, allowances and decisions for all companies</label>':''}
    ${btn('json','Download JSON','','primary')}`)
  else if (action === 'json') {
    const output=$('#include-people')?.checked?data:{...data,people:undefined}
    download('data.json',JSON.stringify(output,null,2),'application/json')
    modal.close()
  } else if (action === 'draft') {
    const draft = Object.groupBy(items.filter(low),i => i.supplier)
    download('draft.json',JSON.stringify(draft,null,2),'application/json')
  } else form(action,id)
}
document.oninput = event => {
  if (event.target.id==='pay-checked') document.querySelector('#pay-warning').textContent=''
  if (event.target.matches('#pay-period input')) return attendance.changePeriod(event.target)
  if (event.target.id==='staff-search') {
    $('#staff-rows').innerHTML=team.workRows(event.target.value)
    return
  }
  if (event.target.id !== 'search') return
  query = event.target.value
  if (page === 'inventory') inventoryRows()
  else if (page === 'warehouse') storing.rows()
  else if (page === 'contacts') contactRows()
  else if (page === 'reports') reports()
  else if (page === 'manufacturing') making.rows(Boolean(query.trim()))
  else if (page==='crm') crm.rows()
  else if (page === 'bills') paying.rows()
  else if (page === 'contracts') contracting.rows()
  else if (page === 'engineering') plm.rows()
  else if (page === 'expenses') expDesk.rows()
  else if (page === 'planning') pln.rows()
  else if (page === 'quality') qc.rows()
  else if (page === 'receivables') collecting.rows()
  else if (page === 'shipping') dispatching.rows()
  else if (page === 'treasury') treas.rows()
  else if (page === 'tax') taxView.rows()
  else if (page === 'assistant') aiView.rows()
  else transactionRows()
  announceResults()
}
document.onchange = event => {
  if (event.target.matches('.pages select')) return pagesOf.change(event.target)
  const {id,value,checked} = event.target
  if (id==='shift-date' && event.target.validity.valid) attendance.week(value)
  if (id==='attendance-month' && value && event.target.validity.valid) attendance.month(value)
  if (id === 'company') {
    if (document.body.classList.contains('menu')) showMenu(false)
    if (value === 'switch') return switchMode()
    if (value === 'new') {
      event.target.value = entityId
      return form('entity')
    }
    entityId = +value
    localStorage.setItem('company-' + mode,entityId)
    navigate()
  }
  if (id === 'group') { group = value; reports() }
  if (id === 'all') { all = checked; reports() }
}
try {
  actor=await signIn(headers,icon('logo'))
  if (actor) {
    if (actor.role!=='owner') {
      mode='books'
      entityId=actor.entityId
    }
    navigate()
    await load()
    async function checkUpdates() {
      if (document.hidden) return
      try {
        const res=await fetch('/api/v1/inbox',{headers})
        if (res.status===401 || res.status===403) return location.reload()
        if (!res.ok || !data?.inbox) return
        const current=await res.json()
        if (current!==data.inbox && !$('#updates')) main.insertAdjacentHTML('afterbegin',
          `<section id="updates" role="status">Tasks, people records or approvals changed. ${btn('reload','Refresh records')}</section>`)
      } catch { /* The next poll retries when the local server is available. */ }
    }
    setInterval(checkUpdates,15000)
    document.addEventListener('visibilitychange',checkUpdates)
  }
} catch {
  main.innerHTML='<h1>Unable to sign in</h1><p>Check that the local server is running.</p>'+btn('reload','Reload')
}

