export const warehouseLabels = {
  stockHold: 'Stock hold',
  scrap: 'Stock scrap',
  lotMeta: 'Lot expiry',
  cycleCountCreate: 'Cycle count',
  cycleCountEnter: 'Count entry',
  cycleCountPost: 'Cycle count post',
  cycleCountCancel: 'Cycle count cancel'
}

const binKindLabels = {
  storage: ['Storage', 'blue'],
  receiving: ['Receiving', 'blue'],
  picking: ['Picking', 'green'],
  quarantine: ['Quarantine', 'orange']
}

const countStatusBadges = {
  open: ['Open', 'blue'],
  counted: ['Counted', 'orange'],
  posted: ['Posted', 'green'],
  cancelled: ['Cancelled', 'blue']
}

export function expiryStatus(lotMetaRows = [], stockRows = [], today = new Date().toISOString().slice(0, 10), warnDays = 30) {
  const onHandByLot = new Map()
  for (const s of stockRows) {
    if (!s.lot) continue
    const k = `${s.itemId}/${s.lot}`
    onHandByLot.set(k, (onHandByLot.get(k) ?? 0) + s.qty)
  }
  const todayMs = Date.parse(today + 'T00:00:00Z')
  return lotMetaRows
    .filter(m => m.expiryDate)
    .map(m => {
      const daysLeft = Math.round((Date.parse(m.expiryDate + 'T00:00:00Z') - todayMs) / 86400000)
      const status = daysLeft < 0 ? 'expired' : daysLeft <= warnDays ? 'expiring' : 'ok'
      return {
        ...m,
        onHand: onHandByLot.get(`${m.itemId}/${m.lot}`) ?? 0,
        daysLeft,
        status
      }
    })
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))
}

export function warehouseDesk({
  data, entityId, items, bins, binName, binOptions, btn, badge, stats, number, input, select, sum, esc, money, table, list, dialog, option, search, match, sub, saveCsv, pagesRender
}) {
  const scoped = r => r.entityId === entityId
  const item = id => items.find(i => i.id === id)
  const entityBins = bins()
  const stock = data.stock.filter(s => item(s.itemId)?.entityId === entityId)
  const events = data.events.filter(scoped)
  const counts = (data.cycleCounts ?? []).filter(scoped).reverse()
  const countLines = data.cycleCountLines ?? []
  const lotMetaRows = (data.lotMeta ?? []).filter(scoped)
  const metaMap = new Map(lotMetaRows.map(m => [`${m.itemId}/${m.lot}`, m]))
  const value = sum(stock, s => s.value)
  const journal = new Set(events.map(e => e.id))
  const difference = value - sum(data.lines, l => l.account === 'Inventory' && journal.has(l.eventId) ? l.debit - l.credit : 0)
  const heldUnits = sum(stock, s => s.held ?? 0)
  const openCountSheets = counts.filter(c => c.status === 'open' || c.status === 'counted').length
  const expiryAlerts = expiryStatus(lotMetaRows, stock)
  const methods = { standard: 'Standard', fifo: 'First in, first out', average: 'Moving average' }

  const countRows = counts.map(c => {
    const lines = countLines.filter(l => l.countId === c.id)
    const variance = sum(lines, l => l.countedQty == null ? 0 : l.variance)
    const [lbl, clr] = countStatusBadges[c.status] ?? ['Open', 'blue']
    const actions = []
    if (c.status === 'open' || c.status === 'counted') {
      actions.push(btn('wh-count-enter', 'Enter counts', c.id, '', c.name))
      if (c.status === 'counted') actions.push(btn('wh-count-post', 'Post adjustments', c.id, '', c.name))
      actions.push(btn('wh-count-cancel', 'Cancel', c.id, '', c.name))
    }
    actions.push(btn('wh-count-print', 'Print sheet', c.id, '', c.name))
    const scope = c.binId ? binName(c.binId) : (c.warehouse || 'All warehouses')
    return [
      btn('wh-count-print', c.name, c.id, 'link'),
      esc(scope),
      c.blind ? 'Blind' : 'Standard',
      lines.length,
      lines.some(l => l.countedQty != null) ? variance : '—',
      badge(lbl, clr),
      actions.join('')
    ]
  })

  const binRows = entityBins.map(b => {
    const bStock = stock.filter(s => s.binId === b.id)
    const [kLabel, kColor] = binKindLabels[b.kind ?? 'storage'] ?? ['Storage', 'blue']
    return [
      esc(b.warehouse),
      esc(b.name),
      esc(b.zone || '—'),
      badge(kLabel, kColor),
      sum(bStock, r => r.qty),
      money(sum(bStock, r => r.value)),
      btn('wh-bin-edit', 'Edit', b.id, '', `${b.warehouse} / ${b.name}`)
    ]
  })

  const expirySection = expiryAlerts.length ? `<section><div class="bar"><h2>Lot expiration watch</h2></div>
    ${list('lot expirations', ['Item', 'Lot', '#On hand', 'Expiry date', 'Status', 'Notes'], expiryAlerts.map(a => {
      const i = item(a.itemId)
      const [lbl, clr] = a.status === 'expired' ? ['Expired', 'orange'] : a.status === 'expiring' ? [`${a.daysLeft}d left`, 'orange'] : ['OK', 'green']
      return [esc((i?.sku ?? '') + ' · ' + (i?.name ?? '')), esc(a.lot), a.onHand, esc(a.expiryDate), badge(lbl, clr), esc(a.notes || '—')]
    }))}</section>` : ''

  function render() {
    document.querySelector('#body').innerHTML = stats([
      ['Warehouses', new Set(entityBins.map(b => b.warehouse.toLowerCase())).size + `<small>${entityBins.length} bins</small>`],
      ['Stock value', money(value) + (difference ? `<small>Diff ${money(difference)}</small>` : '')],
      ['Quarantined / held', (heldUnits ? '<i class="amber"></i>' : '') + heldUnits],
      ['Open cycle counts', openCountSheets]
    ]) + `<section><div class="bar"><h2>Stock by location</h2><div>${btn('wh-count-new', 'New cycle count', '', 'primary')}${btn('count', 'Record count')}</div>${search('barcode, serial, lot or bin')}</div>
      <div id="results"></div></section>
      <section><div class="bar"><h2>Cycle count sheets</h2>${btn('wh-count-new', 'New cycle count')}</div>
        ${list('cycle counts', ['Sheet', 'Scope', 'Mode', '#Lines', '#Net variance', 'Status', ''], countRows, 'Create a cycle count sheet to verify bin quantities cleanly.')}
      </section>
      <section><div class="bar"><h2>Storage bins &amp; zones</h2>${btn('bin', 'New bin')}</div>
        ${list('storage bins', ['Warehouse', 'Bin', 'Zone', 'Role', '#Units', '#Value', ''], binRows)}
      </section>${expirySection}`
    rows()
  }

  function rows() {
    const out = []
    const csvRows = [['Warehouse', 'Bin', 'SKU', 'Item', 'Lot', 'Serial', 'Barcode', 'Units', 'Reserved', 'Held', 'Free', 'Unit', 'Value', 'Method', 'Expiry']]
    data.stock.forEach((s, n) => {
      const i = item(s.itemId)
      if (!i || !match(i.sku, i.name, i.barcode, s.lot, s.serial, binName(s.binId))) return
      const b = entityBins.find(x => x.id === s.binId)
      const held = s.held ?? 0
      const free = Math.max(0, s.qty - s.reserved - held)
      const meta = s.lot ? metaMap.get(`${s.itemId}/${s.lot}`) : null
      const detail = [binName(s.binId), s.lot && 'Lot ' + s.lot, s.serial && 'Serial ' + s.serial, meta?.expiryDate && 'Exp ' + meta.expiryDate, money(s.value)].filter(Boolean)
      const ctx = `${i.sku} · ${detail.join(' · ')}`
      const acts = []
      if (free > 0) acts.push(btn('wh-hold', 'Hold', n + 1, '', ctx))
      if (held > 0) acts.push(btn('wh-release', 'Release hold', n + 1, '', ctx))
      if (entityBins.length > 1 && s.qty - held > 0) acts.push(btn('transfer', 'Move', n + 1, '', ctx))
      if (s.qty - held > 0) acts.push(btn('wh-scrap', 'Scrap', n + 1, '', ctx))
      acts.push(btn('count', 'Count', n + 1, '', ctx))
      if (s.lot) acts.push(btn('wh-lot', 'Expiry', n + 1, '', ctx))
      out.push([
        btn('detail', sub(i.name, i.sku), i.id, 'link') + '<small class="bin-note">' + esc(detail.join(' · ')) + '</small>',
        esc(binName(s.binId)),
        esc(s.lot) + (meta?.expiryDate ? '<small>Exp ' + esc(meta.expiryDate) + '</small>' : ''),
        esc(s.serial),
        `${s.qty} ${esc(i.unit)}` + (s.reserved ? `<small>${s.reserved} res</small>` : ''),
        held ? badge(`${held} held`, 'orange') : '0',
        free,
        money(s.value),
        acts.join('')
      ])
      csvRows.push([b.warehouse, b.name, i.sku, i.name, s.lot, s.serial, i.barcode, s.qty, s.reserved, held, free, i.unit, s.value / 100, i.costing, meta?.expiryDate ?? ''])
    })
    saveCsv(csvRows)
    document.querySelector('#results').innerHTML = pagesRender('stock locations',
      ['Item', 'Location', 'Lot', 'Serial', '#On hand', 'Held', '#Free', '#Value', ''],
      out, 'No stock matches. Receive an order or record a count.') +
      (entityBins.length === 1 ? '<p>Add a second bin to move stock or quarantine items.</p>' : '')
  }

  function openSheet(id) {
    const c = counts.find(x => x.id === id)
    if (!c) return
    const lines = countLines.filter(l => l.countId === c.id)
    const [lbl, clr] = countStatusBadges[c.status] ?? ['Open', 'blue']
    const showSystem = !c.blind || c.status === 'posted'
    const cols = showSystem ? ['Item', 'Location', 'Lot / Serial', '#System', '#Counted', '#Variance'] : ['Item', 'Location', 'Lot / Serial', 'Counted']
    const tRows = lines.map(l => {
      const p = item(l.itemId)
      const ls = [l.lot && 'Lot ' + l.lot, l.serial && 'SN ' + l.serial].filter(Boolean).join(' / ') || '—'
      if (showSystem) return [esc((p?.sku ?? '') + ' · ' + (p?.name ?? '')), esc(binName(l.binId)), esc(ls), l.systemQty, l.countedQty ?? '—', l.countedQty == null ? '—' : l.variance]
      return [esc((p?.sku ?? '') + ' · ' + (p?.name ?? '')), esc(binName(l.binId)), esc(ls), l.countedQty ?? '________']
    })
    dialog(`${c.name} · Cycle count sheet`, `<div class="paper">
      <div class="bar"><div><strong>${esc(c.name)}</strong><p>${c.blind ? 'Blind count (system balances hidden)' : 'Standard count'}</p></div>
        <div>${badge(lbl, clr)}<p><small>${new Date(c.created).toLocaleDateString()}</small></p></div></div>
      <p>${esc([c.assignee && 'Assigned: ' + c.assignee, c.warehouse && 'Warehouse: ' + c.warehouse, c.binId && 'Bin: ' + binName(c.binId), c.reason && 'Reason: ' + c.reason].filter(Boolean).join(' · '))}</p>
      ${table(cols, tRows)}
    </div>
    <div class="actions">${btn('close', 'Close')}<button type="button" class="primary" data-do="print-sale">Print sheet</button></div>`)
  }

  function action(kind, id) {
    if (kind === 'wh-count-print') return openSheet(id)

    if (kind === 'bin' || kind === 'wh-bin-edit') {
      const existing = kind === 'wh-bin-edit' ? entityBins.find(b => b.id === id) : null
      const kindsHtml = Object.entries(binKindLabels).map(([k, [lbl]]) => option(k, lbl, k === (existing?.kind ?? 'storage'))).join('')
      return dialog(existing ? 'Edit storage bin' : 'New bin', `<form data-type="wh-bin">
        ${existing ? `<input type="hidden" name="binId" value="${existing.id}">` : ''}
        <div class="fields">
          ${input('warehouse', 'Warehouse', existing?.warehouse ?? 'Main')}
          ${input('name', 'Bin name', existing?.name ?? '')}
          ${input('zone', 'Zone / aisle (optional)', existing?.zone ?? '', false)}
          ${select('kind', 'Location role', kindsHtml)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">${existing ? 'Update bin' : 'Save bin'}</button></div></form>`)
    }

    if (kind === 'wh-count-new') {
      if (!stock.length) return dialog('No stock on hand', '<p>Receive or count stock before creating a cycle count sheet.</p>')
      const warehouses = [...new Set(entityBins.map(b => b.warehouse))]
      return dialog('New cycle count sheet', `<form data-type="wh-count-create">
        <p>Snapshot current stocked locations into an audited count sheet.</p>
        <div class="fields">
          ${input('name', 'Sheet name (optional)', '', false)}
          ${select('warehouse', 'Warehouse scope', option('', 'All warehouses') + warehouses.map(w => option(w, w)).join(''))}
          ${select('binId', 'Bin scope (optional)', option('', 'All bins') + binOptions())}
          ${input('assignee', 'Counter (optional)', '', false)}
          ${input('notes', 'Notes (optional)', '', false)}
          <label><input type="checkbox" name="blind"> Blind count (hide system quantities when counting/printing)</label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Create count sheet</button></div></form>`)
    }

    if (kind === 'wh-count-enter') {
      const c = counts.find(x => x.id === id)
      if (!c) return
      const lines = countLines.filter(l => l.countId === c.id)
      const lineHtml = lines.map(l => {
        const p = item(l.itemId)
        const ls = [binName(l.binId), l.lot && 'Lot ' + l.lot, l.serial && 'SN ' + l.serial].filter(Boolean).join(' · ')
        const sysHint = c.blind ? '' : ` · System: ${l.systemQty}`
        return `<div class="fields wh-count-line"><input type="hidden" name="lineId" value="${l.id}">
          <span><b>${esc((p?.sku ?? '') + ' · ' + (p?.name ?? ''))}</b><small>${esc(ls + sysHint)}</small></span>
          <label>Counted qty<input name="countedQty" type="number" required min="0" max="1000000" value="${l.countedQty ?? (c.blind ? '' : l.systemQty)}"></label>
        </div>`
      }).join('')
      return dialog(`Enter counts · ${c.name}`, `<form data-type="wh-count-enter">
        <input type="hidden" name="countId" value="${c.id}">
        <div class="stack">${lineHtml}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save counts</button></div></form>`)
    }

    if (kind === 'wh-count-post' || kind === 'wh-count-cancel') {
      const c = counts.find(x => x.id === id)
      if (!c) return
      const post = kind === 'wh-count-post'
      const lines = countLines.filter(l => l.countId === c.id)
      const deltaLines = lines.filter(l => l.countedQty !== null && l.variance !== 0)
      return dialog(post ? `Post adjustments · ${c.name}` : `Cancel ${c.name}`, `<form data-type="${kind}">
        <input type="hidden" name="countId" value="${c.id}">
        <p>${post ? `${lines.length} lines counted (${deltaLines.length} with variances vs. system snapshot).` : 'Cancel this cycle count sheet without posting inventory adjustments.'}</p>
        <div class="fields">${input('reason', post ? 'Approval / adjustment reason' : 'Cancellation reason')}
          ${post ? input('person', 'Approved by (optional)', '', false) : ''}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">${post ? 'Post adjustments' : 'Cancel count sheet'}</button></div></form>`)
    }

    const row = data.stock[id - 1]
    if (!row && (kind === 'wh-hold' || kind === 'wh-release' || kind === 'wh-scrap' || kind === 'wh-lot')) return

    if (kind === 'wh-hold' || kind === 'wh-release') {
      const i = item(row.itemId)
      const hold = kind === 'wh-hold'
      const held = row.held ?? 0
      const max = hold ? row.qty - row.reserved - held : held
      const codes = ['qc', 'damaged', 'expired', 'recall', 'other'].map(c => option(c, c.toUpperCase())).join('')
      return dialog(hold ? 'Place stock on quarantine hold' : 'Release stock hold', `<form data-type="wh-hold">
        <input type="hidden" name="action" value="${hold ? 'hold' : 'release'}">
        <input type="hidden" name="itemId" value="${row.itemId}">
        <input type="hidden" name="binId" value="${row.binId}">
        <input type="hidden" name="lot" value="${esc(row.lot)}">
        <input type="hidden" name="serial" value="${esc(row.serial)}">
        <p>${esc(`${i.sku} · ${i.name} · ${binName(row.binId)}`)}${row.lot ? ' · Lot ' + esc(row.lot) : ''}. ${hold ? `${max} available to hold.` : `${held} currently held.`}</p>
        <div class="fields">
          ${number('qty', hold ? 'Hold quantity' : 'Release quantity', max, 1)}
          ${select('code', 'Hold code', codes)}
          ${input('reason', hold ? 'Hold reason' : 'Release reason')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">${hold ? 'Hold stock' : 'Release hold'}</button></div></form>`)
    }

    if (kind === 'wh-scrap') {
      const i = item(row.itemId)
      const held = row.held ?? 0
      const max = Math.max(0, row.qty - row.reserved - held)
      const codes = ['damaged', 'expired', 'obsolete', 'qc_fail', 'other'].map(c => option(c, c.replace('_', ' ').toUpperCase())).join('')
      return dialog('Scrap damaged or obsolete stock', `<form data-type="wh-scrap">
        <input type="hidden" name="itemId" value="${row.itemId}">
        <input type="hidden" name="binId" value="${row.binId}">
        <input type="hidden" name="lot" value="${esc(row.lot)}">
        <input type="hidden" name="serial" value="${esc(row.serial)}">
        <p>${esc(`${i.sku} · ${i.name} · ${binName(row.binId)}`)}${row.lot ? ' · Lot ' + esc(row.lot) : ''}. ${max} unheld, unreserved available.</p>
        <div class="fields">
          ${number('qty', 'Quantity to scrap', 1, 1)}
          ${select('code', 'Scrap code', codes)}
          ${input('person', 'Recorded by (optional)', '', false)}
          ${input('reason', 'Reason')}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post scrap</button></div></form>`)
    }

    if (kind === 'wh-lot') {
      const i = item(row.itemId)
      const meta = metaMap.get(`${row.itemId}/${row.lot}`)
      return dialog(`Lot expiry · ${esc(row.lot)}`, `<form data-type="wh-lot">
        <input type="hidden" name="itemId" value="${row.itemId}">
        <input type="hidden" name="lot" value="${esc(row.lot)}">
        <p>${esc(`${i.sku} · ${i.name} · Lot ${row.lot}`)}</p>
        <div class="fields">
          <label>Expiration date (optional)<input name="expiryDate" type="date" value="${esc(meta?.expiryDate ?? '')}"></label>
          ${input('notes', 'Lot notes (optional)', meta?.notes ?? '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save lot metadata</button></div></form>`)
    }

    // transfer / count
    const move = kind === 'transfer'
    if (!items.length) return dialog('No items yet', btn('item', 'New item'))
    const fields = select('itemId', 'Item', items.filter(i => !row || i.id === row.itemId).map(i => option(i.id, i.sku + ' · ' + i.name)).join('')) +
      select('binId', move ? 'From' : 'Location', move ? option(row.binId, binName(row.binId)) : binOptions(row?.binId)) +
      (move ? select('toBinId', 'To', binOptions(null, row.binId)) : '') +
      input('lot', 'Lot (optional)', row?.lot ?? '', false) + input('serial', 'Serial number', row?.serial ?? '', false) +
      number('qty', move ? 'Units to move' : 'Actual units counted', move ? 1 : '', move ? 1 : 0) +
      input('person', 'Counted or moved by (optional)', '', false) + input('reason', 'Reason')
    dialog(move ? 'Move stock' : 'Record count', `<form data-type="wh-${kind}"><div class="fields">${fields}</div>
      <p id="preview" aria-live="polite"></p><p role="alert"></p>
      <div class="actions">${btn('close', 'Cancel')}<button class="primary">${move ? 'Move stock' : 'Post count'}</button></div></form>`)
    const form = document.querySelector('dialog form')
    const f = form.elements
    if (row) {
      f.lot.readOnly = f.serial.readOnly = true
      if (!move) f.binId.innerHTML = option(row.binId, binName(row.binId))
    }
    function preview() {
      const i = item(+f.itemId.value)
      f.serial.required = Boolean(i.serialized)
      f.serial.closest('label').hidden = !i.serialized
      if (!i.serialized) f.serial.value = ''
      const slot = data.stock.find(s => s.itemId === i.id && s.binId === +f.binId.value &&
        s.lot === f.lot.value.trim() && s.serial === f.serial.value.trim())
      const current = slot?.qty ?? 0
      const held = slot?.held ?? 0
      const change = +f.qty.value - current
      document.querySelector('#preview').textContent = move
        ? `${current - held} unheld available (${held} held). Total stock and value stay the same.`
        : `${current} on record (${held} held). ` + (f.qty.value === '' ? 'Enter the quantity you found.' :
            change > 0 ? `Add ${change} at ${money(i.cost)} each.` : change < 0 ? `Remove ${-change} at recorded cost.` : 'No adjustment needed.')
    }
    form.oninput = preview
    preview()
  }

  return { render, rows, action }
}

export function warehouseCommand(form) {
  const f = form.elements
  const kind = form.dataset.type
  if (kind === 'wh-bin') {
    const cmd = { type: 'bin', warehouse: f.warehouse.value, name: f.name.value, zone: f.zone.value, kind: f.kind.value }
    if (f.binId) cmd.binId = Number(f.binId.value)
    return cmd
  }
  if (kind === 'wh-hold') {
    return {
      type: 'stockHold', action: f.action.value, itemId: Number(f.itemId.value), binId: Number(f.binId.value),
      lot: f.lot.value, serial: f.serial.value, qty: Number(f.qty.value), code: f.code.value, reason: f.reason.value
    }
  }
  if (kind === 'wh-scrap') {
    return {
      type: 'scrap', itemId: Number(f.itemId.value), binId: Number(f.binId.value),
      lot: f.lot.value, serial: f.serial.value, qty: Number(f.qty.value),
      code: f.code.value, person: f.person.value, reason: f.reason.value
    }
  }
  if (kind === 'wh-lot') {
    return { type: 'lotMeta', itemId: Number(f.itemId.value), lot: f.lot.value, expiryDate: f.expiryDate.value, notes: f.notes.value }
  }
  if (kind === 'wh-count-create') {
    return {
      type: 'cycleCountCreate', name: f.name.value, warehouse: f.warehouse.value,
      binId: f.binId.value === '' ? null : Number(f.binId.value),
      blind: f.blind.checked, assignee: f.assignee.value, notes: f.notes.value
    }
  }
  if (kind === 'wh-count-enter') {
    const lines = [...form.querySelectorAll('.wh-count-line')].map(r => ({
      lineId: Number(r.querySelector('[name=lineId]').value),
      countedQty: Number(r.querySelector('[name=countedQty]').value)
    }))
    return { type: 'cycleCountEnter', countId: Number(f.countId.value), lines }
  }
  if (kind === 'wh-count-post') return { type: 'cycleCountPost', countId: Number(f.countId.value), reason: f.reason.value, person: f.person.value }
  if (kind === 'wh-count-cancel') return { type: 'cycleCountCancel', countId: Number(f.countId.value), reason: f.reason.value }
  if (kind === 'wh-transfer') {
    return {
      type: 'transfer', itemId: Number(f.itemId.value), binId: Number(f.binId.value), toBinId: Number(f.toBinId.value),
      lot: f.lot.value, serial: f.serial.value, qty: Number(f.qty.value), person: f.person.value, reason: f.reason.value
    }
  }
  return {
    type: 'count', itemId: Number(f.itemId.value), binId: Number(f.binId.value),
    lot: f.lot.value, serial: f.serial.value, qty: Number(f.qty.value), person: f.person.value, reason: f.reason.value
  }
}
