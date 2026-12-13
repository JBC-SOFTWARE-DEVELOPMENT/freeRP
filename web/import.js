import { workbook } from './xlsx.js'
import { unitChoices } from './units.js'

const required = ['Item','SKU','Supplier','On hand','Reorder at','Target','Pack','Unit cost','Price']
const maxSize = 1024 * 1024
const previews = new WeakMap()

// Item fields are single-line. Keep physical CSV row numbers in validation errors.
function fields(line, row) {
  const cells = []
  const pattern = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y
  do {
    const match = pattern.exec(line)
    if (!match) throw Error(`Row ${row} has invalid quotes. Use two quotes inside a quoted field and keep each item on one line.`)
    cells.push((match[2] ?? match[1].replaceAll('""','"')).trim())
    if (cells.length > 64) throw Error(`Row ${row} has too many columns. Check commas and quoted fields.`)
    if (!match[0].endsWith(',')) return cells
  } while (true)
}

export function parseCatalog(text, items = []) {
  if (typeof text !== 'string' || text.length > maxSize) throw Error('Choose a CSV file up to 1 MiB.')
  const lines = text.replace(/^\uFEFF/,'').split(/\r\n?|\n/)
  const records=[{number:1,cells:fields(lines[0],1)}]
  for (let n=1;n<lines.length;n++) {
    if (!lines[n].trim()) continue
    if (records.length>500) throw Error('Import up to 500 items at once. Split the file and keep the headers in each copy.')
    records.push({number:n+1,cells:fields(lines[n],n+1)})
  }
  return catalogRows(records,items)
}

export function catalogRows(records,items=[]) {
  const headers = records[0].cells.map(h => h.toLowerCase())
  if (new Set(headers).size !== headers.length) throw Error('Row 1 has duplicate column names. Use each header once.')
  const missing = required.filter(h => !headers.includes(h.toLowerCase()))
  if (missing.length) throw Error('Row 1 needs these headers — ' + missing.join(', ') + '. Use the CSV template.')
  const seen = new Map(items.map(i => [i.sku.toLowerCase(),'this company']))
  const barcodes = new Set(items.map(i=>i.barcode))
  const rows = []
  let total = 0
  for (const {number:row,cells} of records.slice(1)) {
    const fail = msg => { throw Error(`Row ${row} — ${msg}`) }
    if (cells.length !== headers.length) fail(`Expected ${headers.length} columns, found ${cells.length}. Check for missing or extra commas.`)
    const get = key => cells[headers.indexOf(key.toLowerCase())]
    function label(key) {
      const value = (get(key) || (key === 'Unit' ? 'each' : '')).replace(/^'(?=[=+@\-＝＋＠－])/u,'')
      if (!value || value.length > 120 || /[\x00-\x1f\x7f]/.test(value)) fail(`${key} needs 1 to 120 characters on one line.`)
      return value
    }
    function whole(key, min = 0) {
      const value = get(key)
      if (!/^\d+$/.test(value) || +value < min || +value > 1000000) fail(`${key} must be a whole number from ${min} to 1,000,000.`)
      return +value
    }
    function cents(key) {
      const value = get(key)
      if (!/^(?:\d+|\d*\.\d{1,2})$/.test(value)) fail(`Enter ${key} in dollars, for example 12.50.`)
      const [dollars, fraction = ''] = value.split('.')
      const amount = Number(dollars + fraction.padEnd(2,'0'))
      if (amount < 1 || amount > 1000000000) fail(`${key} must be between $0.01 and $10,000,000.`)
      return amount
    }
    const sku = label('SKU')
    const duplicate = seen.get(sku.toLowerCase())
    if (duplicate) fail(`SKU “${sku}” already exists in ${duplicate}. Use a unique SKU.`)
    seen.set(sku.toLowerCase(),'row ' + row)
    const min = whole('Reorder at'), target = whole('Target'), pack = whole('Pack',1)
    if (target < min) fail('Target must be at least the reorder level.')
    if (Math.ceil(target / pack) * pack > 1000000) fail('Target rounded to a full pack exceeds 1,000,000.')
    const qty = whole('On hand'), cost = cents('Unit cost')
    total += qty * cost
    if (!Number.isSafeInteger(total)) fail('Opening stock value exceeds the supported total.')
    const item = { sku, name:label('Item'), supplier:label('Supplier'), qty, min, target, pack, cost, price:cents('Price'), unit:label('Unit') }
    if (get('Additional units')) {
      item.conversions=label('Additional units')
      try { unitChoices(item) } catch(error) { fail(error.message) }
    }
    if (get('Lead days')) {
      item.leadDays = whole('Lead days')
      if (item.leadDays > 3650) fail('Lead days cannot exceed 3,650.')
    }
    if (get('Barcode')) {
      item.barcode = label('Barcode')
      if (barcodes.has(item.barcode)) fail('This barcode is already used.')
      barcodes.add(item.barcode)
    }
    if (get('Costing')) {
      item.costing = get('Costing')
      if (!['standard','fifo','average'].includes(item.costing)) fail('Costing must be standard, fifo or average.')
      if (item.costing !== 'standard' && qty && get('Stock value')) fail('Use zero opening units and enter each cost layer separately.')
    }
    if (get('Serialized')) {
      if (!['0','1'].includes(get('Serialized'))) fail('Use 1 to track serial numbers or 0 to turn tracking off.')
      item.serialized = get('Serialized') === '1'
      if (item.serialized && qty) fail('Use zero opening units and count each serial separately.')
    }
    rows.push(item)
  }
  if (!rows.length) throw Error('Add at least one item below the header row.')
  return rows
}

export function catalogCommand(form) {
  const items = previews.get(form)
  if (!items) throw Error('Choose a file and review the items first.')
  return { type:'import', items }
}

export function importCatalog({dialog,items,esc,table,btn}) {
  const template = '\ufeff' + [...required,'Unit','Lead days','Barcode','Costing','Serialized','Additional units'].join(',') + '\r\n'
  dialog('Import items',`<form data-type="import">
    <p>Add up to 500 new items from .xlsx or UTF-8 CSV (1 MiB). Use the template headers in row 1.</p>
    <details><summary>How to prepare your file</summary>
    <p>Use text for SKUs and barcodes, whole quantities and prices like 12.50. Paste values in place of formulas. For additional units try <b>Box=6; Case=24</b>. Leave extra columns out.</p></details>
    <p><a href="data:text/csv;charset=utf-8,${encodeURIComponent(template)}" download="freeRP-items.csv">Download CSV template</a></p>
    <div class="fields"><label>Choose CSV or Excel file <input type="file" accept=".csv,text/csv,.xlsx" required></label>
    <label hidden>Worksheet <select id="worksheet"></select></label></div>
    <p role="alert"></p><p role="status">Check the preview before posting opening stock.</p>
    <div id="catalog-preview"></div>
    <div class="actions">${btn('close','Cancel')}<button class="primary" disabled>Import items</button></div>
  </form>`)
  const form = document.querySelector('dialog form[data-type="import"]')
  const input = form.querySelector('input')
  const submit = form.querySelector('.primary')
  const preview = form.querySelector('#catalog-preview')
  const status = form.querySelector('[role=status]')
  const alert = form.querySelector('[role=alert]')
  const usd = new Intl.NumberFormat('en-US',{ style:'currency', currency:'USD' })
  const sheet=form.querySelector('#worksheet')
  let book,revision=0
  async function refresh(changeFile) {
    const file=input.files[0],current=++revision
    submit.disabled = true
    previews.delete(form)
    preview.textContent = alert.textContent = status.textContent = ''
    if (changeFile) {
      book=null
      sheet.replaceChildren()
      sheet.parentNode.hidden=true
    }
    if (!file) return
    try {
      if (file.size>maxSize || !/\.(csv|xlsx)$/i.test(file.name)) throw Error('Choose a CSV or .xlsx file up to 1 MiB.')
      let rows
      if (changeFile) {
        const bytes=await file.arrayBuffer()
        if (current!==revision) return
        if (/\.xlsx$/i.test(file.name)) {
          const parsed=await workbook(bytes)
          if (current!==revision) return
          book=parsed
          if (book.names.length>1) sheet.add(new Option('Choose a worksheet',''))
          book.names.forEach((name,i)=>sheet.add(new Option(name,String(i))))
          sheet.parentNode.hidden=false
        } else rows=parseCatalog(new TextDecoder('utf-8',{fatal:true}).decode(bytes),items)
      }
      if (book) {
        if (!sheet.value) {
          status.textContent='Choose the worksheet that contains your items.'
          return
        }
        rows=catalogRows(await book.rows(+sheet.value),items)
        if (current!==revision) return
      }
      const total = rows.reduce((sum,i) => sum + i.qty*i.cost,0)
      preview.innerHTML = table(['Item','Supplier','#On hand','#Unit cost','#Price','Additional units','#Reorder at','#Target','#Pack','Barcode','Costing','Serials'],rows.map(i => [
        '<b>' + esc(i.name) + '</b><small>' + esc(i.sku) + '</small>',esc(i.supplier),i.qty + ' ' + esc(i.unit),
        usd.format(i.cost/100),usd.format(i.price/100),esc(i.conversions),i.min,i.target,i.pack,esc(i.barcode || ''),esc(i.costing || 'standard'),i.serialized?'Yes':'No'
      ]))
      const area=preview.querySelector('.scroll')
      area.tabIndex=0
      area.setAttribute('role','region')
      area.setAttribute('aria-label','Catalog import preview')
      status.textContent = `${rows.length} new ${rows.length === 1 ? 'item' : 'items'} · Opening stock value ${usd.format(total/100)}. Review the rows below before importing.`+
        (area.scrollWidth>area.clientWidth?' Scroll right for more columns.':'')
      previews.set(form,rows)
      submit.disabled = false
    } catch (error) {
      if (current===revision) alert.textContent = error instanceof TypeError || error instanceof DOMException || error instanceof RangeError ?
        'Cannot read this file. Save a new .xlsx or UTF-8 CSV and try again.' : error.message
    }
  }
  input.onchange=()=>refresh(true)
  sheet.onchange=()=>refresh(false)
  input.focus()
}
