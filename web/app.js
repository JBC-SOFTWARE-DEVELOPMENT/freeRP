const $ = selector => document.querySelector(selector)
const main = $('main'), modal = $('dialog')
const pages = { inventory: 'Inventory', purchasing: 'Purchasing', sales: 'Sales', jobs: 'Jobs',
  bills: 'Supplier bills', ledger: 'Ledger', reports: 'Reports' }
const labels = { item: 'Opening stock', order: 'Purchase order', receive: 'Receipt', sale: 'Sale',
  issue: 'Job issue', bill: 'Supplier bill', pay: 'Payment' }
const paths = {
  logo: 'M2 8 12 2 22 8 12 14Z M6 12 2 15 12 21 22 15 18 12',
  inventory: 'M2 7 12 2 22 7 22 17 12 22 2 17Z M2 7 12 12 22 7 M12 12V22',
  purchasing: 'M2 3H5L8 16H20L23 6H6 M9 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2 M19 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  sales: 'M4 2 7 4 10 2 13 4 16 2 20 4V22L16 20 13 22 10 20 7 22 4 20Z M8 9H16 M8 13H13',
  jobs: 'M3 6H21Q23 6 23 8V19Q23 21 21 21H3Q1 21 1 19V8Q1 6 3 6 M8 6V3H16V6 M1 12H23 M12 12V14',
  bills: 'M5 2H14L20 8V22H5Z M14 2V8H20 M9 12H16 M9 16H16',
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
const money = cents => usd.format(cents / 100)
const count = n => n.toLocaleString('en-US')
const sum = (rows, fn) => rows.reduce((s, r) => s + fn(r), 0)
const date = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const btn = (action, label, id = '', cls = '') =>
  `<button type="button" data-do="${action}" data-id="${id}" class="${cls}">${label}</button>`
const badge = (label, color) => `<span class="badge ${color}">${label}</span>`
const sub = (name, note) => `<b>${esc(name)}</b><small>${esc(note)}</small>`
const po = id => 'PO-' + String(id).padStart(4, '0')
const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`

let mode = localStorage.getItem('mode') === 'books' ? 'books' : 'sample'
let entityId = Number(localStorage.getItem('company-' + mode))
let page = 'inventory', filter = 'All items', query = '', group = 'account', all = false
let data, version, items, orders, bills, events, csv, timer
const item = id => data.items.find(i => i.id === id)
const order = id => orders.find(o => o.id === id)
const company = id => data.entities.find(c => c.id === id)?.name
const pending = o => o.received - sum(bills.filter(b => b.orderId === o.id), b => b.qty)
const endpoint = () => '/api/v1/' + mode
const headers = { 'X-freeRP': '1' }

async function load() {
  try {
    const response = await fetch(endpoint(), { headers })
    if (!response.ok) throw Error()
    data = await response.json()
    version = response.headers.get('ETag')
    if (!company(entityId)) entityId = data.entities[0]?.id
    render()
  } catch (e) {
    console.error(e)
    $('aside').innerHTML = ''
    main.innerHTML = '<h1>Unable to load records</h1><p>Check that the local server is running, then reload to verify your last entry.</p>' + btn('reload', 'Reload')
  }
}

function render() {
  const scoped = r => r.entityId === entityId
  items = data.items.filter(scoped)
  orders = data.orders.filter(scoped).reverse()
  bills = data.bills.filter(scoped).reverse()
  events = data.events.filter(scoped).reverse()
  const open = orders.filter(o => o.qty > o.received).length
  const nav = key => `<a href="#${key}" ${page === key ? 'aria-current="page"' : ''}>${icon(key)}${pages[key]}
    ${key === 'purchasing' && open ? '<span>' + open + '</span>' : ''}</a>`
  $('aside').innerHTML = `<div class="brand">${icon('logo')}freeRP</div>
    <div class="company">${icon('company')}<select aria-label="Company" id="company">
    ${data.entities.map(c => option(c.id,c.name,c.id === entityId)).join('')}
    ${option('new','+ New company')}${option('switch',mode === 'sample' ? 'Open my books' : 'Try sample data')}
    </select>${icon('down')}</div>
    <nav><h2>Workspace</h2>${['inventory','purchasing','sales','jobs'].map(nav).join('')}
    <h2>Finance</h2>${['bills','ledger','reports'].map(nav).join('')}</nav>
    <footer>${btn('download',icon('download') + 'Download data')}
    <div><i></i>Local database${mode === 'sample' ? ' · Sample' : ''}</div></footer>`
  document.title = pages[page] + ' · freeRP'
  const actions = { inventory:['item','New item'], purchasing:['order','New order'], sales:['sale','New sale'], jobs:['issue','Issue parts'], bills:['bill','New bill'] }
  const action = actions[page]
  main.innerHTML = `<header>${btn('menu', icon('menu') + '<span class="sr">Menu</span>')}
    <h1>${pages[page]}</h1>${entityId ? btn('csv',icon('download') + 'Export CSV') +
      (action ? btn(action[0],icon('plus') + action[1],'','primary') : '') : ''}</header>
    <div id="body"></div>`
  if (!entityId) {
    $('#body').innerHTML = `<section><h2>Start your books</h2><p>Your companies use a separate database from the sample records.</p>
      ${btn('entity','Create company','','primary')} ${btn('switch','Try sample data')}</section>`
    return
  }
  if (page === 'inventory') inventory()
  else if (page === 'reports') reports()
  else transactions()
}

const stats = entries => `<section class="stats">${entries.map(([label,value]) =>
  `<div><h2>${label}</h2><strong>${value}</strong></div>`).join('')}</section>`
function table(names, rows, empty = 'No records yet.') {
  if (!rows.length) return `<p class="empty">${empty}</p>`
  const row = (cells, tag) => '<tr>' + cells.map((c,n) =>
    `<${tag} class="${names[n].startsWith('#') ? 'num' : ''}">${c}</${tag}>`).join('') + '</tr>'
  return `<div class="scroll"><table><thead>${row(names.map(n => n.replace(/^#/,'') || '<span class="sr">Actions</span>'),'th')}</thead>
    <tbody>${rows.map(c => row(c,'td')).join('')}</tbody></table></div>`
}
const search = placeholder => `<label class="search">${icon('search')}<input type="search" id="search"
  value="${esc(query)}" placeholder="Search ${placeholder}" aria-label="Search ${placeholder}"></label>`
const match = (...values) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
const low = i => i.suggested > 0
const incoming = i => i.onOrder > 0
function inventory() {
  $('#body').innerHTML = stats([
    ['Stock value', money(sum(items,i => i.qty * i.cost))], ['Total items', count(items.length)],
    ['Low stock', '<i class="amber"></i>' + items.filter(low).length], ['On order', count(sum(items,i => i.onOrder))]
  ]) + `<section><div class="bar"><div class="tabs">${[['All items',items],['Low stock',items.filter(low)],['On order',items.filter(incoming)]]
    .map(([label,rows]) => btn('filter',label + ' <span>' + rows.length + '</span>',label,filter === label ? 'active' : '')).join('')}</div>
    ${search('inventory')}</div><div id="results"></div></section>`
  inventoryRows()
}
function inventoryRows() {
  const visible = items.filter(i => (filter === 'All items' || (filter === 'Low stock' ? low(i) : incoming(i))) &&
    match(i.name,i.sku,i.supplier))
  const status = i => low(i) ? ['Low stock','orange'] : incoming(i) ? ['On order','blue'] :
    i.qty ? ['In stock','green'] : ['Out of stock','orange']
  csv = [['Item','SKU','Supplier','On hand','Reorder at','Target','Pack','Unit cost','Price','Status','On order','Suggested'],
    ...visible.map(i => [i.name,i.sku,i.supplier,i.qty,i.min,i.target,i.pack,(i.cost/100).toFixed(2),(i.price/100).toFixed(2),status(i)[0],i.onOrder,i.suggested])]
  $('#results').innerHTML = table(['Item','Supplier','#On hand','#Reorder at','#Unit cost','Status',''],visible.map(i => [
    btn('detail',sub(i.name,'SKU: ' + i.sku),i.id,'link'),esc(i.supplier),count(i.qty),count(i.min),money(i.cost),
    badge(...status(i)),icon('right')
  ]), items.length ? 'No matching items.' : 'Use New item to add your first SKU.')
}

function transactions() {
  const suggestions = items.filter(low)
  const draft = page === 'purchasing' && suggestions.length ? `<section><div class="bar"><h2>Suggested purchases</h2>
    ${btn('draft','Download draft')}</div>` + table(['Supplier','Item','#Stock','#Inbound','#Target','#Buy',''],
      suggestions.sort((a,b) => a.supplier.localeCompare(b.supplier)).map(i => [esc(i.supplier),esc(i.name),i.qty,i.onOrder,i.target,i.suggested,
        btn('order','Order',i.id)])) + '</section>' : ''
  $('#body').innerHTML = draft + `<section><div class="bar"><h2>${page === 'purchasing' ? 'Purchase orders' : page === 'jobs' ? 'Materials issued' :
    page === 'ledger' ? 'Journal entries' : pages[page]}</h2>${search(pages[page].toLowerCase())}</div><div id="results"></div></section>`
  transactionRows()
}
function transactionRows() {
  let names, rows, empty
  if (page === 'purchasing') {
    names = ['Order','Item','Supplier','#Ordered','#Received','#Total','']
    rows = orders.map(o => [po(o.id),item(o.itemId).name,item(o.itemId).supplier,o.qty,o.received,money(o.qty*o.cost),
      (o.qty > o.received ? btn('receive','Receive',o.id) : '') + (pending(o) ? btn('bill','Bill',o.id) : '') ||
      badge('Complete','green')])
    empty = 'Create an order to start receiving.'
  } else if (page === 'bills') {
    names = ['Invoice','Supplier','Order','#Units','#Total','Status','']
    rows = bills.map(b => [b.ref,item(order(b.orderId).itemId).supplier,po(b.orderId),b.qty,money(b.cost*b.qty),
      b.paid ? 'Paid' : 'Matched',b.paid ? '' : btn('pay','Record payment',b.id)])
    empty = 'Receive items in Purchasing, then match a supplier bill.'
  } else if (page === 'ledger') {
    names = ['Entry','Date','Source','Account','#Debit','#Credit','Project','Department','Person']
    const entries = new Map(events.map(e => [e.id,e]))
    rows = data.lines.filter(l => entries.has(l.eventId)).reverse().map(l => {
      const e = entries.get(l.eventId)
      return [e.id,date(e.created),labels[e.type] + ' · ' + item(e.itemId).sku + (e.orderId ? ' · ' + po(e.orderId) : '') +
        (e.billId ? ' · ' + bills.find(b => b.id === e.billId).ref : ''),l.account,money(l.debit),money(l.credit),e.project,e.department,e.person]
    })
  } else {
    const jobs = page === 'jobs'
    names = ['Date',jobs ? 'Job' : 'Customer','Item','Lot','#Units',jobs ? '#Material cost' : '#Total','Person','Department']
    rows = events.filter(e => e.type === (jobs ? 'issue' : 'sale')).map(e =>
      [date(e.created),jobs ? e.project : e.party,item(e.itemId).name,e.lot,e.qty,money(e.amount),e.person,e.department])
  }
  const hasActions = names.at(-1) === ''
  const clean = row => hasActions ? row.slice(0,-1) : row
  const visible = rows.filter(row => match(...clean(row)))
  csv = [clean(names).map(n => n.replace(/^#/,'')), ...visible.map(clean)]
  $('#results').innerHTML = table(names,visible.map(row => row.map((value,n) => names[n] ? esc(value) : value)),
    query ? 'No matching records.' : empty)
}

function reports() {
  const groups = {account:'Account',entityId:'Company',department:'Department',project:'Project',person:'Person'}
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
  const values = r => [...(byGroup ? [r.key || 'Unassigned'] : []), r.account]
  const amounts = r => [r.debit,r.credit,r.debit-r.credit]
  csv = [names.map(n => n.replace(/^#/,'')), ...rows.map(r => [...values(r),...amounts(r).map(v => v/100)])]
  const balance = account => sum(lines,l => l.account === account ? l.debit-l.credit : 0)
  $('#body').innerHTML = stats([['Inventory',money(balance('Inventory'))],['Payables',money(-balance('Accounts payable') || 0)],
    ['Sales',money(-balance('Sales') || 0)],['Job materials',money(balance('Job costs'))]]) +
    `<section><div class="bar"><label>Group by <select id="group">${Object.entries(groups).map(([k,l]) => option(k,l,k === group)).join('')}</select></label>
    <label><input type="checkbox" id="all" ${all ? 'checked' : ''}> All companies</label>
    ${search('balances')}</div><div id="results">${table(names,rows.map(r => [...values(r).map(esc),...amounts(r).map(money)]))}
    <p>Visible debits ${money(sum(rows,r => r.debit))} · Credits ${money(sum(rows,r => r.credit))}
    ${all ? ' · Combined USD figures before eliminations' : ''}</p></div></section>`
}

function dialog(title,content) {
  modal.innerHTML = `<header><h2 id="dialog-title">${esc(title)}</h2>
    ${btn('close',icon('close') + '<span class="sr">Close</span>')}</header>${content}`
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
function detail(i) {
  const history = events.filter(e => e.itemId === i.id)
  dialog(i.name,`<p>${esc(i.sku)} · ${esc(i.supplier)} · Cost ${money(i.cost)} · Price ${money(i.price)}</p>
    ${stats([['On hand',i.qty],['On order',i.onOrder],['Minimum',i.min],['Target',i.target]])}
    <p>${i.suggested ? 'Buy ' + i.suggested + ' units to replenish stock.' : 'No reorder needed.'} Pack size ${i.pack}.</p>
    <div class="actions">${btn('order','Create order',i.id,'primary')}${i.qty ? btn('sale','Sell',i.id) + btn('issue','Issue to job',i.id) : ''}</div>
    <h3>Available stock</h3>${table(['Lot','#Quantity'],data.lots.filter(l => l.itemId === i.id).map(l => [esc(l.lot || 'Unassigned'),l.qty]),'No units available.')}
    <h3>Activity</h3>${table(['Event','Lot','Reference','#Units','#Value'],history.map(e => [
      btn('trace',sub(labels[e.type],date(e.created)),e.id,'link'),esc(e.lot),esc([e.orderId && po(e.orderId),e.project,e.party].filter(Boolean).join(' · ')),e.qty,money(e.amount)
    ]))}`)
}

function trace(id) {
  const e = events.find(row => row.id === id)
  const i = item(e.itemId)
  const entries = data.lines.filter(l => l.eventId === id)
  const refs = [e.orderId && po(e.orderId), e.billId && bills.find(b => b.id === e.billId).ref, e.party,
    e.lot && 'Lot ' + e.lot, e.project, e.department, e.person]
  const movement = r => ['receive','item'].includes(r.type) ? r.qty : ['issue','sale'].includes(r.type) ? -r.qty : 0
  const stock = sum(events.filter(r => r.itemId === i.id && r.id < id), movement)
  const change = movement(e)
  dialog(labels[e.type] + ' · Entry ' + id,`<p>${esc(i.name)} · ${esc(i.sku)} · ${new Date(e.created).toLocaleString()}</p>
    <p>${esc(refs.filter(Boolean).join(' · '))}</p>
    ${stats([['Before',stock],['Change',change],['After',stock+change],['Value',money(e.amount)]])}
    ${table(['Account','#Debit','#Credit'],entries.map(l => [esc(l.account),money(l.debit),money(l.credit)]),'No financial posting for this event.')}
    <p>${btn('detail','Back to item',i.id)}</p>`)
}

const input = (name,label,value='',required=true) => `<label>${label}<input name="${name}" maxlength="120" value="${esc(value)}" ${required ? 'required' : ''}></label>`
const number = (name,label,value='',min=1,step=1) =>
  `<label>${label}<input name="${name}" type="number" required min="${min}" step="${step}" value="${value}"></label>`
const select = (name,label,options) => `<label>${label}<select name="${name}">${options}</select></label>`
const dollars = (name,label,value) => number(name,label,value,0.01,0.01)
function form(type,id) {
  let fields = '', title, submit, context = '', linked
  if (type === 'entity') {
    title = 'New company'
    submit = 'Create company'
    fields = input('name','Company name')
    context = mode === 'sample' ? 'This company will be part of the sample database.' : 'This company starts with empty books in USD.'
  } else if (type === 'item') {
    title = 'New item'
    submit = 'Save item'
    fields = input('name','Item name') + input('sku','SKU') + input('supplier','Supplier') + number('qty','Opening units',0,0) +
      dollars('cost','Unit cost ($)') + dollars('price','Sale price ($)') + number('min','Reorder below',0,0) +
      number('target','Target stock',0,0) + number('pack','Pack size',1)
  } else if (['order','sale','issue'].includes(type)) {
    const buying = type === 'order'
    const available = items.filter(i => buying || i.qty)
    if (!available.length) return dialog('No available items','<p>Add an item or receive stock first.</p>' + btn('item','New item'))
    title = {order:'New purchase order',sale:'New sale',issue:'Issue parts to job'}[type]
    submit = {order:'Create order',sale:'Record cash sale',issue:'Issue parts'}[type]
    fields = select('itemId','Item',available.map(i => option(i.id,i.name + ' · ' + i.sku,i.id === id)).join('')) +
      number('qty','Quantity',1) + (buying ? '' : select('lot','Stock lot','')) +
      (type === 'sale' ? input('party','Customer') : '')
    context = buying ? 'This records a local purchase order. Nothing is sent to the supplier.' : ''
  } else if (type === 'pay') {
    const b = bills.find(b => b.id === id)
    title = 'Record payment'
    submit = 'Record payment'
    linked = b.orderId
    context = `Record ${money(b.qty*b.cost)} paid to ${item(order(b.orderId).itemId).supplier} for ${b.ref}? This entry does not transfer funds.`
    fields = `<input type="hidden" name="billId" value="${id}">`
  } else {
    const receiving = type === 'receive'
    const choices = orders.filter(o => receiving ? o.received < o.qty : pending(o))
    if (!choices.length) return dialog('No receipts to bill','<p>Receive a purchase order first. Each receipt can only be billed once.</p>' + btn('purchasing','Open purchasing'))
    title = receiving ? 'Receive stock' : 'Match supplier bill'
    submit = receiving ? 'Post receipt' : 'Post bill'
    fields = select('orderId','Purchase order',choices.map(o => option(o.id,po(o.id) + ' · ' + item(o.itemId).name,o.id === id)).join('')) +
      number('qty','Quantity') + (receiving ? input('lot','Lot (optional)','',false) : dollars('cost','Invoice unit cost ($)') + input('ref','Invoice reference'))
  }
  if (!['item','entity'].includes(type)) {
    fields += input('project',type === 'issue' ? 'Job or project' : 'Project (optional)','',type === 'issue') +
      input('department','Department (optional)','',false) + input('person','Person (optional)','',false)
  }
  dialog(title,`<form data-type="${type}">${context ? '<p>' + esc(context) + '</p>' : ''}
    <div class="fields">${fields}</div><p id="preview" aria-live="polite"></p>
    <p role="alert"></p><div class="actions">${btn('close','Cancel')}<button class="primary">${submit}</button></div></form>`)
  const f = $('form').elements
  function setup() {
    if (f.itemId) {
      const i = item(+f.itemId.value)
      f.qty.value = type === 'order' ? i.suggested || i.pack : 1
      if (f.lot) f.lot.innerHTML = data.lots.filter(l => l.itemId === i.id).map(l =>
        option(l.lot,(l.lot || 'Unassigned') + ' · ' + l.qty + ' available')).join('')
    }
    if (f.orderId) {
      linked = +f.orderId.value
      const o = order(linked)
      f.qty.value = type === 'bill' ? pending(o) : o.qty-o.received
      if (f.cost) f.cost.value = (o.cost/100).toFixed(2)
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
    const qty = +f.qty.value
    const unit = type === 'sale' ? i.price : i.cost
    let note = `${qty} × ${money(unit)} = ${money(qty*unit)}`
    if (type === 'order') note = `${i.supplier} · ${i.qty} on hand + ${i.onOrder} incoming · Target ${i.target} · Suggested ${i.suggested}. ` + note
    if (type === 'receive') note += ` · ${o.qty-o.received} open · New stock ${i.qty+qty}`
    if (type === 'bill') {
      const difference = (Math.round(f.cost.value*100)-unit)*qty
      note = `${i.supplier} · ${o.qty} ordered · ${o.received} received · ${pending(o)} unbilled. PO value for ${note}.`
      if (qty > pending(o)) note += ` ${qty-pending(o)} units exceed unbilled receipts.`
      if (difference) note += ` Invoice differs by ${money(difference)}.`
    }
    $('#preview').textContent = note
  }
  $('form').oninput = preview
  if (f.itemId || f.orderId) (f.itemId || f.orderId).onchange = setup
  setup()
  $('form').querySelector('input:not([type=hidden]),select,button').focus()
}

modal.onsubmit = async event => {
  event.preventDefault()
  const form = event.target
  const command = { entityId, type:form.dataset.type }
  for (const [key,value] of new FormData(form)) {
    if (['cost','price'].includes(key)) command[key] = Math.round(Number(value)*100)
    else if (['qty','min','target','pack','itemId','orderId','billId'].includes(key)) command[key] = Number(value)
    else command[key] = value
  }
  const submit = form.querySelector('.primary')
  if (submit.disabled) return
  submit.disabled = true
  try {
    const res = await fetch(endpoint(), { method:'POST', headers:{...headers,'Content-Type':'application/json','If-Match':version},
      body:JSON.stringify(command) })
    const result = await res.json()
    if (!res.ok) {
      form.querySelector('[role=alert]').textContent = result
      return
    }
    modal.close()
    if (command.type === 'entity') {
      entityId = result.id
      localStorage.setItem('company-' + mode,entityId)
    }
    filter = 'All items'
    query = ''
    await load()
    clearTimeout(timer)
    $('#notice').textContent = command.type === 'entity' ? 'Company created' : labels[command.type] + ' recorded'
    timer = setTimeout(() => $('#notice').textContent = '',3000)
  } catch {
    form.querySelector('[role=alert]').textContent = 'Connection interrupted. Reload to verify before retrying.'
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
  if (data) render()
  window.scrollTo(0,0)
}
window.onhashchange = navigate
document.onclick = event => {
  const control = event.target.closest('[data-do]')
  if (event.target.closest('nav a')) document.body.classList.remove('menu')
  if (!control && event.target.closest('tbody tr')) {
    event.target.closest('tr').querySelector('.link')?.click()
    return
  }
  if (!control) return
  const action = control.dataset.do, id = +control.dataset.id
  if (action === 'menu') document.body.classList.toggle('menu')
  else if (action === 'close') modal.close()
  else if (action === 'reload') location.reload()
  else if (action === 'switch') switchMode()
  else if (action === 'purchasing') { modal.close(); location.hash = action }
  else if (action === 'filter') { filter = control.dataset.id; inventory() }
  else if (action === 'detail') detail(item(id))
  else if (action === 'trace') trace(id)
  else if (action === 'csv') download(page + '.csv','\ufeff' + csv.map(row => row.map(cell).join(',')).join('\r\n'),'text/csv;charset=utf-8')
  else if (action === 'download') dialog('Download data',`<p>Export all companies, orders, stock, bills and journal entries in ${mode === 'sample' ? 'the sample database' : 'your books'} as JSON. Keep the file private.</p>
    ${btn('json','Download JSON','','primary')}`)
  else if (action === 'json') {
    download('data.json',JSON.stringify(data,null,2),'application/json')
    modal.close()
  } else if (action === 'draft') {
    const draft = Object.groupBy(items.filter(low),i => i.supplier)
    download('draft.json',JSON.stringify(draft,null,2),'application/json')
  } else form(action,id)
}
document.oninput = event => {
  if (event.target.id !== 'search') return
  query = event.target.value
  if (page === 'inventory') inventoryRows()
  else if (page === 'reports') {
    const position = event.target.selectionStart
    reports()
    $('#search').focus()
    $('#search').setSelectionRange(position,position)
  } else transactionRows()
}
document.onchange = event => {
  const {id,value,checked} = event.target
  if (id === 'company') {
    document.body.classList.remove('menu')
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
navigate()
load()

