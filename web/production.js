export const productionLabels = {
  bom: 'Bill of materials',
  workOrder: 'Work order',
  startWork: 'Work order start',
  buildIssue: 'Build material issue',
  workCost: 'Production cost',
  finishWork: 'Finished build',
  cancelWork: 'Work order cancellation'
}

export function laborCost(minutes, rate) {
  return Number((BigInt(minutes) * BigInt(rate) + 30n) / 60n)
}

export function pickList(parts, qty, stock) {
  const picks = []
  const missing = []
  for (const part of parts) {
    const needed = part.qty * qty
    let remaining = needed
    let available = 0
    for (const s of stock) {
      if (s.itemId !== part.itemId) continue
      const free = s.qty - s.reserved
      if (free <= 0) continue
      available += free
      if (remaining > 0) {
        const take = Math.min(remaining, free)
        picks.push({ itemId: part.itemId, binId: s.binId, lot: s.lot, serial: s.serial, qty: take })
        remaining -= take
      }
    }
    if (remaining > 0) missing.push({ itemId: part.itemId, needed, available, short: remaining })
  }
  return { picks, missing }
}

export function canBuild(parts, stock) {
  if (!parts.length) return 0
  const free = new Map()
  for (const s of stock) {
    const available = s.qty - s.reserved
    if (available > 0) free.set(s.itemId, (free.get(s.itemId) ?? 0) + available)
  }
  return Math.min(...parts.map(p => Math.floor((free.get(p.itemId) ?? 0) / p.qty)))
}

export function workSummary(children) {
  let material = 0
  let added = 0
  let finished = null
  let cancelled = null
  let started = false
  for (const e of children) {
    if (e.type === 'buildIssue') {
      started = true
      material += e.amount
    } else if (e.type === 'workCost') {
      added += e.amount
    } else if (e.type === 'finishWork') {
      finished = e
    } else if (e.type === 'cancelWork') {
      cancelled = e
    }
  }
  const status = cancelled ? 'Cancelled' : finished ? 'Completed' : started ? 'In progress' : 'Planned'
  const wip = status === 'In progress' ? material + added : 0
  const variance = finished ? material + added - finished.amount : 0
  return { material, added, finished, cancelled, status, wip, variance }
}

export function materialPlan(workOrders, bomPartsByBom, stock, items) {
  const free = new Map()
  for (const s of stock) {
    const available = s.qty - s.reserved
    if (available > 0) free.set(s.itemId, (free.get(s.itemId) ?? 0) + available)
  }
  const catalog = new Map(items.map(i => [i.id, i]))
  const planned = workOrders
    .filter(w => !w.status || w.status === 'Planned')
    .sort((a, b) => String(a.due).localeCompare(String(b.due)) || a.id - b.id)
  const needs = new Map()
  for (const wo of planned) {
    const parts = bomPartsByBom.get(wo.bomId ?? wo.sourceId) ?? []
    for (const part of parts) {
      if (!needs.has(part.itemId)) needs.set(part.itemId, { itemId: part.itemId, needed: 0, orders: [] })
      const entry = needs.get(part.itemId)
      const qty = part.qty * wo.qty
      entry.needed += qty
      entry.orders.push({ workOrderId: wo.id, due: wo.due, qty })
    }
  }
  return [...needs.values()].map(entry => {
    const available = free.get(entry.itemId) ?? 0
    const onOrder = catalog.get(entry.itemId)?.onOrder ?? 0
    return { ...entry, available, onOrder, short: Math.max(0, entry.needed - available) }
  }).sort((a, b) => Number(b.short > 0) - Number(a.short > 0) ||
    (catalog.get(a.itemId)?.sku ?? '').localeCompare(catalog.get(b.itemId)?.sku ?? '') || a.itemId - b.itemId)
}

export function productionCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  if (type === 'bom') {
    const lines = [...form.querySelectorAll('.bom-line')].map(row => ({
      itemId: Number(row.querySelector('[name=partId]').value),
      qty: Number(row.querySelector('[name=qty]').value)
    }))
    return { itemId: Number(fields.get('itemId')), reason: fields.get('reason'), lines }
  }
  if (type === 'workOrder') {
    return {
      eventId: Number(fields.get('eventId')),
      qty: Number(fields.get('qty')),
      due: fields.get('due'),
      project: fields.get('project') ?? '',
      department: fields.get('department') ?? '',
      reason: fields.get('reason')
    }
  }
  if (type === 'workCost') {
    return {
      eventId: Number(fields.get('eventId')),
      minutes: Number(fields.get('minutes') || 0),
      rate: Math.round(Number(fields.get('rate') || 0) * 100),
      overhead: Math.round(Number(fields.get('overhead') || 0) * 100),
      person: fields.get('person') ?? '',
      reason: fields.get('reason')
    }
  }
  if (type === 'finishWork') {
    return {
      eventId: Number(fields.get('eventId')),
      binId: Number(fields.get('binId')),
      lot: fields.get('lot') ?? '',
      serial: fields.get('serial') ?? '',
      reason: fields.get('reason')
    }
  }
  return { eventId: Number(fields.get('eventId')), reason: fields.get('reason') }
}

export function productionDesk({
  data, entityId, company, items, events, canOrder, btn, badge, sub, table, list, search,
  esc, option, binName, binOptions, dialog, money, number, input, select, dollars, sum, stats, match, saveCsv
}) {
  const catalog = new Map(items.map(i => [i.id, i]))
  const item = id => catalog.get(id)
  const stock = data.stock.filter(s => item(s.itemId))
  const ascEvents = [...events].reverse()
  const childrenBySource = new Map()
  for (const e of ascEvents) {
    if (!e.sourceId) continue
    if (!childrenBySource.has(e.sourceId)) childrenBySource.set(e.sourceId, [])
    childrenBySource.get(e.sourceId).push(e)
  }
  const partsByBom = new Map()
  for (const row of data.bomParts) {
    if (!partsByBom.has(row.bomId)) partsByBom.set(row.bomId, [])
    partsByBom.get(row.bomId).push(row)
  }
  const dueByWork = new Map(data.workDates.map(d => [d.workId, d.due]))
  const costByEvent = new Map(data.workCosts.map(c => [c.eventId, c]))
  const unitCost = i => (i.qty ? Math.round(i.value / i.qty) : i.cost)

  const boms = events.filter(e => e.type === 'bom').map(b => {
    const parts = partsByBom.get(b.id) ?? []
    const output = item(b.itemId)
    return { ...b, output, parts, buildable: canBuild(parts, stock) }
  })
  const workOrders = events.filter(e => e.type === 'workOrder').map(w => {
    const children = childrenBySource.get(w.id) ?? []
    const summary = workSummary(children)
    const parts = partsByBom.get(w.sourceId) ?? []
    const output = item(w.itemId)
    const due = dueByWork.get(w.id) ?? w.postingDate
    const allocation = summary.status === 'Planned' ? pickList(parts, w.qty, stock) : { picks: [], missing: [] }
    return { ...w, output, parts, children, summary, due, status: summary.status, allocation }
  })

  const woCode = id => 'WO-' + String(id).padStart(4, '0')
  const bomCode = id => 'BOM-' + String(id).padStart(4, '0')
  const statusColors = { Planned: 'blue', 'In progress': 'orange', Completed: 'green', Cancelled: 'blue' }
  const plan = materialPlan(workOrders, partsByBom, stock, items)
  const openOrders = workOrders.filter(w => w.status === 'Planned' || w.status === 'In progress')
  const shortages = plan.filter(r => r.short > 0).length
  const totalWip = sum(workOrders, w => w.summary.wip)

  function render(filtering = false) {
    const requirements = plan.length ? `<section><div class="bar"><h2>Material requirements</h2></div>
      <p>Components needed across planned work orders. Stock is not reserved until a build starts.</p>
      ${list('material requirements', ['Component', '#Needed', '#Free stock', '#On order', '#Short', ''], plan.map(r => {
        const part = item(r.itemId)
        const action = canOrder && r.short > 0
          ? btn('order', 'Order', part.id, '', part.sku + ' · ' + part.name)
          : btn('detail', 'View', part.id, '', part.sku + ' · ' + part.name)
        return [
          btn('detail', sub(part.name, part.sku), part.id, 'link'),
          r.needed + ' ' + esc(part.unit),
          r.available,
          r.onOrder,
          r.short ? badge(r.short + ' short', 'orange') : '0',
          action
        ]
      }))}</section>` : ''

    document.querySelector('#body').innerHTML =
      stats([
        ['Bills of materials', boms.length],
        ['Open work orders', openOrders.length],
        ['Work in progress', money(totalWip)],
        ['Material shortages', (shortages ? '<i class="amber"></i>' : '') + shortages]
      ]) +
      requirements +
      `<section><div class="bar"><h2>Work orders</h2>${search('work orders and bills')}</div>
        <p>Open a work order number to print its pick list, or trace every stock and journal entry.</p>
        <div id="mfg-orders"></div></section>
      <section><div class="bar"><h2>Bills of materials</h2>${btn('bom', 'New bill of materials')}</div>
        <div id="mfg-boms"></div></section>`
    rows(filtering)
  }

  function rows(filtering = false) {
    const visibleOrders = filtering
      ? workOrders.filter(w => match(woCode(w.id), bomCode(w.sourceId), w.output.name, w.output.sku, w.status, w.due, w.project, w.department, w.reason,
        ...w.parts.map(p => item(p.itemId).name + ' ' + item(p.itemId).sku)))
      : workOrders
    const visibleBoms = filtering
      ? boms.filter(b => match(bomCode(b.id), b.output.name, b.output.sku, b.reason,
        ...b.parts.map(p => item(p.itemId).name + ' ' + item(p.itemId).sku)))
      : boms

    saveCsv([
      ['Work order', 'Date', 'Due', 'SKU', 'Product', 'Quantity', 'Status', 'Material cost', 'Labor & overhead', 'WIP / Finished cost', 'Variance', 'Project', 'Department', 'Reason'],
      ...visibleOrders.map(w => [
        woCode(w.id), w.postingDate, w.due, w.output.sku, w.output.name, w.qty, w.status,
        (w.summary.material / 100).toFixed(2), (w.summary.added / 100).toFixed(2),
        ((w.status === 'In progress' ? w.summary.wip : w.status === 'Completed' ? w.summary.finished.amount : 0) / 100).toFixed(2),
        (w.summary.variance / 100).toFixed(2), w.project, w.department, w.reason
      ])
    ])

    const orderRows = visibleOrders.map(w => {
      const ctx = woCode(w.id) + ' · ' + w.output.name
      const actions = []
      if (w.status === 'Planned') {
        actions.push(btn('startWork', 'Start build', w.id, '', ctx), btn('cancelWork', 'Cancel', w.id, '', ctx))
      } else if (w.status === 'In progress') {
        actions.push(btn('workCost', 'Add cost', w.id, '', ctx), btn('finishWork', 'Finish build', w.id, '', ctx),
          btn('cancelWork', 'Cancel', w.id, '', ctx))
      }
      actions.push(btn('trace', 'Trace', w.id, '', ctx))
      const amount = w.status === 'In progress' ? w.summary.wip : w.status === 'Completed' ? w.summary.finished.amount : 0
      const shortNote = w.status === 'Planned' && w.allocation.missing.length
        ? `<small>Short ${w.allocation.missing.length} ${w.allocation.missing.length === 1 ? 'part' : 'parts'}</small>` : ''
      return [
        btn('prod-paper', woCode(w.id), w.id) + '<small class="mobile-sale">' + esc(w.output.name + ' · ' + w.qty + ' ' + w.output.unit) + '</small>',
        esc(w.output.name) + '<small>' + esc(w.output.sku + ' · ' + w.qty + ' ' + w.output.unit) + '</small>',
        esc(w.due),
        badge(w.status, statusColors[w.status]) + shortNote,
        money(amount),
        actions.join('')
      ]
    })
    document.querySelector('#mfg-orders').innerHTML = list(
      'work orders', ['Order', 'Product', 'Due', 'Status', '#WIP / Cost', ''], orderRows,
      filtering ? 'No matching work orders.' : 'Create a bill of materials, then open a work order.'
    )

    const bomRows = visibleBoms.map(b => [
      btn('trace', bomCode(b.id), b.id, 'link'),
      esc(b.output.name) + '<small>' + esc(b.output.sku + ' · 1 ' + b.output.unit) + '</small>',
      esc(b.parts.map(p => `${p.qty} × ${item(p.itemId).name}`).join(', ')),
      b.buildable,
      money(sum(b.parts, p => p.qty * unitCost(item(p.itemId)))),
      btn('workOrder', 'New work order', b.id, '', b.output.sku + ' · ' + b.output.name)
    ])
    document.querySelector('#mfg-boms').innerHTML = list(
      'bills of materials', ['BOM', 'Finished product', 'Components', '#Can make now', '#Est. material cost', ''], bomRows,
      filtering ? 'No matching bills of materials.' : 'Use New bill of materials to define what a finished item uses.'
    )
  }

  function paper(id) {
    const w = workOrders.find(row => row.id === id)
    if (!w) return
    const issued = w.children.filter(e => e.type === 'buildIssue')
    const costs = w.children.filter(e => e.type === 'workCost')
    const pickSection = w.status === 'Planned'
      ? `<h3>Suggested pick list</h3>${w.allocation.picks.length ? table(
          ['Component', 'Location', 'Lot', 'Serial', '#Qty'],
          w.allocation.picks.map(p => {
            const part = item(p.itemId)
            return [esc(part.sku + ' · ' + part.name), esc(binName(p.binId)), esc(p.lot), esc(p.serial), p.qty + ' ' + esc(part.unit)]
          })
        ) : '<p>No unreserved component stock available yet.</p>'}${w.allocation.missing.length ? '<h3>Shortages</h3>' + table(
          ['Component', '#Needed', '#Available', '#Short'],
          w.allocation.missing.map(m => {
            const part = item(m.itemId)
            return [esc(part.sku + ' · ' + part.name), m.needed, m.available, m.short]
          })
        ) : ''}`
      : `<h3>Issued materials</h3>${table(
          ['Component', 'Location', 'Lot', '#Qty', '#Cost'],
          issued.map(e => {
            const part = item(e.itemId)
            const move = data.moves.find(m => m.eventId === e.id)
            return [esc(part.sku + ' · ' + part.name), move ? esc(binName(move.binId)) : '', esc(e.lot), e.qty, money(e.amount)]
          }),
          'No materials issued.'
        )}`
    const costSection = costs.length ? `<h3>Applied labor and overhead</h3>${table(
      ['Date', 'Person', '#Minutes', '#Hourly rate', '#Overhead', '#Total'],
      costs.map(e => {
        const c = costByEvent.get(e.id)
        return [e.postingDate, esc(e.person), c?.minutes ?? 0, money(c?.rate ?? 0), money(c?.overhead ?? 0), money(e.amount)]
      })
    )}` : ''
    const finishSection = w.summary.finished ? `<p>Finished receipt · ${w.summary.finished.qty} ${esc(w.output.unit)} · ${money(w.summary.finished.amount)}${w.summary.variance ? ' · Variance ' + money(w.summary.variance) : ''}</p>` : ''

    dialog('Work order', `<article class="proc-paper"><h2>${esc(company(entityId))}</h2>
      <h3>${woCode(w.id)} · ${w.status}</h3>
      <p>${esc(w.output.sku + ' · ' + w.output.name)} · Quantity ${w.qty} ${esc(w.output.unit)} · From ${bomCode(w.sourceId)}</p>
      <p>Order date ${w.postingDate} · Due ${w.due}${w.project ? ' · ' + esc(w.project) : ''}${w.department ? ' · ' + esc(w.department) : ''}</p>
      ${w.reason ? '<p>' + esc(w.reason) + '</p>' : ''}
      ${pickSection}${costSection}${finishSection}
      <p><b>Total material</b> ${money(w.summary.material)} · <b>Applied cost</b> ${money(w.summary.added)}</p></article>
      <div class="actions">${btn('trace', 'Trace', w.id)}${btn('print-sale', 'Print or save PDF', '', 'primary')}</div>`)
  }

  function open(type, id) {
    const $ = selector => document.querySelector(selector)
    if (type === 'bom') {
      if (items.length < 2) return dialog('Add items first', '<p>Add a finished item and at least one component item before creating a bill of materials.</p>' + btn('item', 'New item'))
      dialog('New bill of materials', `<form data-type="bom">
        <p>Define the components needed to build one base unit of a finished item.</p>
        <div class="fields">${select('itemId', 'Finished product', items.map(i => option(i.id, i.sku + ' · ' + i.name, i.id === id)).join(''))}
          ${input('reason', 'Notes or revision')}</div>
        <div id="bom-parts"></div>
        <button type="button" id="add-part">Add component</button>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Save bill</button></div></form>`)
      const form = $('dialog form')
      const f = form.elements
      const box = $('#bom-parts')
      function partOptions() {
        const out = Number(f.itemId.value)
        return items.filter(i => i.id !== out).map(i => option(i.id, i.sku + ' · ' + i.name + ' (' + i.unit + ')')).join('')
      }
      function addPart() {
        const row = document.createElement('div')
        row.className = 'fields proc-line bom-line'
        row.setAttribute('role', 'group')
        row.innerHTML = select('partId', 'Component', partOptions()) +
          number('qty', 'Qty per unit', 1) +
          (box.children.length ? '<button type="button">Remove</button>' : '')
        box.append(row)
        const sel = row.querySelector('select')
        const picked = new Set([...box.querySelectorAll('select')].filter(s => s !== sel).map(s => s.value))
        const firstUnused = [...sel.options].find(o => !picked.has(o.value))
        if (firstUnused) sel.value = firstUnused.value
        const remove = row.querySelector('button')
        if (remove) remove.onclick = () => { row.remove(); preview(); $('#add-part').focus() }
        preview()
        sel.focus()
      }
      function preview() {
        const parts = [...box.querySelectorAll('.bom-line')].map((row, idx) => {
          row.setAttribute('aria-label', 'Component ' + (idx + 1))
          return { itemId: Number(row.querySelector('[name=partId]').value), qty: Number(row.querySelector('[name=qty]').value) }
        })
        const unique = new Set(parts.map(p => p.itemId))
        const est = sum(parts, p => p.qty * unitCost(item(p.itemId)))
        const make = parts.every(p => Number.isInteger(p.qty) && p.qty > 0) && unique.size === parts.length ? canBuild(parts, stock) : 0
        $('#preview').textContent = unique.size !== parts.length
          ? 'Choose each component once.'
          : `Can make ${make} from unreserved stock · Estimated material cost ${money(est)} per unit.`
      }
      f.itemId.onchange = () => {
        const html = partOptions()
        for (const sel of box.querySelectorAll('select')) {
          const prev = sel.value
          sel.innerHTML = html
          if ([...sel.options].some(o => o.value === prev)) sel.value = prev
        }
        preview()
      }
      $('#add-part').onclick = addPart
      form.oninput = preview
      addPart()
      return
    }

    if (type === 'workOrder') {
      if (!boms.length) return dialog('No bills of materials', '<p>Create a bill of materials first.</p>' + btn('bom', 'New bill of materials'))
      const today = new Date().toISOString().slice(0, 10)
      dialog('New work order', `<form data-type="workOrder">
        <p>Plan a build from a bill of materials. Components stay unreserved until you start the build.</p>
        <div class="fields">${select('eventId', 'Bill of materials', boms.map(b => option(b.id, bomCode(b.id) + ' · ' + b.output.sku + ' · ' + b.output.name, b.id === id)).join(''))}
          ${number('qty', 'Quantity to build', 1)}
          <label>Due date<input type="date" name="due" required min="${today}" value="${today}"></label>
          ${input('project', 'Project (optional)', '', false)}
          ${input('department', 'Department (optional)', '', false)}
          ${input('reason', 'Reason or reference')}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Create work order</button></div></form>`)
      const form = $('dialog form')
      const f = form.elements
      function preview() {
        const b = boms.find(row => row.id === Number(f.eventId.value))
        if (!b) return
        if (f.postingDate && f.due.value < f.postingDate.value) f.due.value = f.postingDate.value
        if (f.postingDate) f.due.min = f.postingDate.value
        if (b.output.serialized) {
          f.qty.value = 1
          f.qty.max = 1
        } else {
          f.qty.max = 1000000
        }
        const qty = Number(f.qty.value)
        const check = Number.isInteger(qty) && qty > 0 ? pickList(b.parts, qty, stock) : { missing: [] }
        const est = qty * sum(b.parts, p => p.qty * unitCost(item(p.itemId)))
        $('#preview').textContent = (b.output.serialized ? 'Serialized item · 1 unit per work order. ' : '') +
          `Est. material ${money(est)}. ` + (check.missing.length
            ? `Short ${check.missing.map(m => `${m.short} × ${item(m.itemId).name}`).join(', ')}.`
            : 'All components are available in stock.')
      }
      form.oninput = preview
      f.eventId.onchange = preview
      preview()
      f.qty.focus()
      return
    }

    const w = workOrders.find(row => row.id === id)
    if (!w) return

    if (type === 'startWork') {
      const { picks, missing } = w.allocation
      const pickHtml = picks.length ? table(['Component', 'Location', 'Lot', 'Serial', '#Qty'],
        picks.map(p => {
          const part = item(p.itemId)
          return [esc(part.sku + ' · ' + part.name), esc(binName(p.binId)), esc(p.lot), esc(p.serial), p.qty + ' ' + esc(part.unit)]
        })) : ''
      const missHtml = missing.length ? `<p role="alert">Not enough unreserved stock to start this work order.</p>` +
        table(['Component', '#Needed', '#Free stock', '#Short'],
          missing.map(m => [esc(item(m.itemId).sku + ' · ' + item(m.itemId).name), m.needed, m.available, m.short])) : ''
      dialog('Start build · ' + woCode(w.id), `<form data-type="startWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · ${w.qty} ${esc(w.output.unit)}</p>
        ${missing.length ? missHtml : '<p>These components will move from Inventory into Work in progress.</p>' + pickHtml}
        <div class="fields">${input('reason', 'Reason or shop note', 'Start build ' + woCode(w.id))}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}${missing.length ? '' : '<button class="primary">Issue materials & start</button>'}</div></form>`)
      if (missing.length) return
      $('dialog form').querySelector('input[name=reason]').focus()
      return
    }

    if (type === 'workCost') {
      dialog('Add production cost · ' + woCode(w.id), `<form data-type="workCost">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · Current WIP ${money(w.summary.wip)}</p>
        <div class="fields">
          ${number('minutes', 'Labor minutes', 0, 0)}
          ${number('rate', 'Hourly labor rate ($)', 0, 0, 0.01)}
          ${number('overhead', 'Overhead ($)', 0, 0, 0.01)}
          ${input('person', 'Worked by (optional)', '', false)}
          ${input('reason', 'Description or operation')}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Post cost</button></div></form>`)
      const form = $('dialog form'), f = form.elements
      function preview() {
        const mins = Number(f.minutes.value || 0)
        const rate = Math.round(Number(f.rate.value || 0) * 100)
        const oh = Math.round(Number(f.overhead.value || 0) * 100)
        const labor = Number.isInteger(mins) && mins >= 0 && rate >= 0 ? laborCost(mins, rate) : 0
        $('#preview').textContent = `Labor ${money(labor)} + Overhead ${money(oh)} = ${money(labor + oh)} added to WIP.`
      }
      form.oninput = preview
      preview()
      f.minutes.focus()
      return
    }

    if (type === 'finishWork') {
      const stdValue = w.qty * w.output.cost
      const variance = w.summary.wip - stdValue
      dialog('Finish build · ' + woCode(w.id), `<form data-type="finishWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>Receive ${w.qty} ${esc(w.output.unit)} of ${esc(w.output.sku + ' · ' + w.output.name)} into inventory.</p>
        <div class="fields">
          ${select('binId', 'Receive into', binOptions())}
          ${input('lot', 'Lot (optional)', '', false)}
          ${input('serial', 'Serial number', '', Boolean(w.output.serialized))}
          ${input('reason', 'Completion note', 'Finished ' + woCode(w.id))}
        </div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Complete build</button></div></form>`)
      const form = $('dialog form'), f = form.elements
      f.serial.closest('label').hidden = !w.output.serialized
      $('#preview').textContent = w.output.costing === 'standard'
        ? `WIP ${money(w.summary.wip)} → Standard inventory value ${money(stdValue)}${variance ? ` · Variance ${money(variance)}` : ''}.`
        : `Transfer full WIP ${money(w.summary.wip)} (${money(Math.round(w.summary.wip / w.qty))} avg per unit) into Inventory.`
      f.binId.focus()
      return
    }

    if (type === 'cancelWork') {
      const explain = w.status === 'Planned'
        ? 'No stock or journal entries have posted yet. Cancelling closes this planned work order.'
        : w.status === 'In progress'
          ? `Reverse ${money(w.summary.wip)} in WIP, restore issued components to their original bins and reverse applied labor/overhead.`
          : 'Reverse the finished stock receipt, variance, applied labor/overhead and restore issued components. Blocked if finished stock has moved.'
      dialog('Cancel work order · ' + woCode(w.id), `<form data-type="cancelWork">
        <input type="hidden" name="eventId" value="${w.id}">
        <p>${esc(w.output.sku + ' · ' + w.output.name)} · ${w.qty} ${esc(w.output.unit)}</p>
        <p>${explain}</p>
        <div class="fields">${input('reason', 'Cancellation reason')}</div>
        <p id="preview" aria-live="polite"></p><p role="alert"></p>
        <div class="actions">${btn('close', 'Cancel')}<button class="primary">Confirm cancellation</button></div></form>`)
      $('dialog form').querySelector('input[name=reason]').focus()
    }
  }

  return { render, rows, paper, open }
}
