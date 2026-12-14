export const engineeringLabels = {
  ecrCreate: 'Engineering change request',
  ecrReview: 'Review ECR',
  ecoCreate: 'Engineering change order',
  ecoApprove: 'ECO approval',
  ecoImplement: 'Implement ECO',
  ecoCancel: 'Cancel ECO',
  docSave: 'Controlled document',
  docStatus: 'Document status'
}

const ecrBadges = {
  open: ['Open', 'blue'],
  accepted: ['Accepted', 'green'],
  rejected: ['Rejected', 'orange'],
  converted: ['Converted', 'green']
}

const ecoBadges = {
  draft: ['Draft', 'blue'],
  in_review: ['In review', 'orange'],
  approved: ['Approved', 'green'],
  implemented: ['Implemented', 'green'],
  rejected: ['Rejected', 'orange'],
  cancelled: ['Cancelled', 'blue']
}

const revBadges = {
  draft: ['Draft', 'blue'],
  released: ['Released', 'green'],
  superseded: ['Superseded', 'blue']
}

const docBadges = {
  draft: ['Draft', 'blue'],
  in_review: ['In review', 'orange'],
  released: ['Released', 'green'],
  obsolete: ['Obsolete', 'orange']
}

const priorityOptions = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['critical', 'Critical']
]

const classOptions = [
  ['class_1', 'Class I · Form / Fit / Function'],
  ['class_2', 'Class II · Non-interchangeable / Editorial']
]

const reasonOptions = [
  ['cost', 'Cost reduction'],
  ['quality', 'Quality improvement'],
  ['obsolescence', 'Component obsolescence'],
  ['safety', 'Safety / regulatory'],
  ['feature', 'Product enhancement'],
  ['compliance', 'Compliance'],
  ['other', 'Other']
]

const dispositionOptions = [
  ['use_up', 'Use up existing stock'],
  ['rework', 'Rework existing inventory'],
  ['scrap', 'Scrap obsolete stock'],
  ['none', 'No stock impact']
]

const docTypeOptions = [
  ['drawing', 'Engineering drawing'],
  ['spec', 'Technical specification'],
  ['sop', 'Work instruction / SOP'],
  ['cad', 'CAD model / package'],
  ['datasheet', 'Component datasheet']
]

const redlineActions = [
  ['add', 'Add component'],
  ['change', 'Change quantity'],
  ['remove', 'Remove component'],
  ['replace', 'Replace component']
]

export function applyBomRedline(currentLines = [], redlines = []) {
  const bom = new Map()
  for (const line of currentLines) {
    const itemId = Number(line.itemId)
    const qty = Number(line.qty)
    if (!Number.isInteger(itemId) || itemId < 1 || !Number.isInteger(qty) || qty < 1) {
      throw new Error('BOM lines require valid positive integers.')
    }
    if (bom.has(itemId)) throw new Error('Current BOM has duplicate component items.')
    bom.set(itemId, qty)
  }
  for (const r of redlines) {
    const action = r?.action
    const compId = Number(r?.componentItemId)
    if (!Number.isInteger(compId) || compId < 1) throw new Error('Choose a valid component item on every redline.')
    if (action === 'add') {
      const q = Number(r.newQty)
      if (!Number.isInteger(q) || q < 1) throw new Error('Added component requires a positive new quantity.')
      if (bom.has(compId)) throw new Error('Component already exists in the current BOM; use Change instead of Add.')
      bom.set(compId, q)
    } else if (action === 'change') {
      const q = Number(r.newQty)
      if (!bom.has(compId)) throw new Error('Component to change is not present in the current BOM.')
      if (!Number.isInteger(q) || q < 1) throw new Error('Changed component requires a positive new quantity.')
      bom.set(compId, q)
    } else if (action === 'remove') {
      if (!bom.has(compId)) throw new Error('Component to remove is not present in the current BOM.')
      bom.delete(compId)
    } else if (action === 'replace') {
      const replId = Number(r.replaceWithItemId)
      const q = Number(r.newQty)
      if (!bom.has(compId)) throw new Error('Component to replace is not present in the current BOM.')
      if (!Number.isInteger(replId) || replId < 1 || replId === compId) {
        throw new Error('Choose a different replacement component item.')
      }
      if (bom.has(replId)) throw new Error('Replacement component already exists in the current BOM.')
      if (!Number.isInteger(q) || q < 1) throw new Error('Replacement component requires a positive new quantity.')
      bom.delete(compId)
      bom.set(replId, q)
    } else {
      throw new Error('Choose add, change, remove or replace on each BOM redline.')
    }
  }
  return [...bom.entries()]
    .map(([itemId, qty]) => ({ itemId, qty }))
    .sort((a, b) => a.itemId - b.itemId)
}

export function bomImpactSummary(currentLines = [], proposedLines = [], items = [], stock = [], openWorkOrders = [], parentItemId = null) {
  const itemById = new Map(items.map(i => [i.id, i]))
  const oldUnitCost = currentLines.reduce((s, l) => s + (itemById.get(l.itemId)?.cost ?? 0) * l.qty, 0)
  const newUnitCost = proposedLines.reduce((s, l) => s + (itemById.get(l.itemId)?.cost ?? 0) * l.qty, 0)
  const proposedIds = new Set(proposedLines.map(l => l.itemId))
  const removedIds = currentLines.map(l => l.itemId).filter(id => !proposedIds.has(id))
  const removedComponentExposure = removedIds.map(id => {
    const it = itemById.get(id)
    const rows = stock.filter(s => s.itemId === id)
    return {
      itemId: id,
      sku: it?.sku ?? '',
      name: it?.name ?? '',
      onHandQty: rows.reduce((s, r) => s + r.qty, 0),
      onHandValue: rows.reduce((s, r) => s + r.value, 0)
    }
  })
  const parentOnHand = parentItemId == null
    ? 0
    : stock.filter(s => s.itemId === parentItemId).reduce((s, r) => s + r.qty, 0)
  const affectedWorkOrderCount = parentItemId == null
    ? openWorkOrders.length
    : openWorkOrders.filter(w => w.itemId === parentItemId).length
  return {
    oldUnitCost,
    newUnitCost,
    costDelta: newUnitCost - oldUnitCost,
    affectedWorkOrderCount,
    parentOnHand,
    removedComponentExposure
  }
}

export function engineeringCommand(form) {
  const type = form.dataset.type
  const fields = new FormData(form)
  if (type === 'ecm-ecr') {
    const itemIdRaw = fields.get('itemId')
    return {
      type: 'ecrCreate',
      ecrNo: fields.get('ecrNo') ?? '',
      title: fields.get('title'),
      itemId: itemIdRaw ? Number(itemIdRaw) : undefined,
      priority: fields.get('priority'),
      changeClass: fields.get('changeClass'),
      reasonCode: fields.get('reasonCode'),
      description: fields.get('description')
    }
  }
  if (type === 'ecm-ecr-review') {
    return {
      type: 'ecrReview',
      ecrId: Number(fields.get('ecrId')),
      status: fields.get('status'),
      reviewNotes: fields.get('reviewNotes')
    }
  }
  if (type === 'ecm-eco') {
    const ecrIdRaw = fields.get('ecrId')
    return {
      type: 'ecoCreate',
      ecoNo: fields.get('ecoNo') ?? '',
      ecrId: ecrIdRaw ? Number(ecrIdRaw) : undefined,
      title: fields.get('title'),
      parentItemId: Number(fields.get('parentItemId')),
      toRevision: fields.get('toRevision'),
      changeClass: fields.get('changeClass'),
      effectivityType: fields.get('effectivityType'),
      effectiveDate: fields.get('effectiveDate'),
      disposition: fields.get('disposition'),
      reason: fields.get('reason'),
      approvers: String(fields.get('approvers') ?? '').split(',').map(s => s.trim()).filter(Boolean),
      redlines: form.redlines(),
      documentIds: form.documentIds()
    }
  }
  if (type === 'ecm-eco-approve') {
    return {
      type: 'ecoApprove',
      ecoId: Number(fields.get('ecoId')),
      stepOrder: Number(fields.get('stepOrder')),
      decision: fields.get('decision'),
      comments: fields.get('comments') ?? ''
    }
  }
  if (type === 'ecm-eco-implement') {
    return {
      type: 'ecoImplement',
      ecoId: Number(fields.get('ecoId')),
      postingDate: fields.get('postingDate')
    }
  }
  if (type === 'ecm-eco-cancel') {
    return {
      type: 'ecoCancel',
      ecoId: Number(fields.get('ecoId')),
      reason: fields.get('reason')
    }
  }
  if (type === 'ecm-doc') {
    const itemIdRaw = fields.get('itemId')
    return {
      type: 'docSave',
      docNo: fields.get('docNo') ?? '',
      revision: fields.get('revision'),
      docType: fields.get('docType'),
      title: fields.get('title'),
      itemId: itemIdRaw ? Number(itemIdRaw) : undefined,
      externalRef: fields.get('externalRef') ?? '',
      checksum: fields.get('checksum') ?? '',
      status: fields.get('status'),
      effectiveDate: fields.get('effectiveDate') || '',
      notes: fields.get('notes') ?? ''
    }
  }
  if (type === 'ecm-doc-status') {
    return {
      type: 'docStatus',
      documentId: Number(fields.get('documentId')),
      status: fields.get('status'),
      effectiveDate: fields.get('effectiveDate') || ''
    }
  }
  throw new Error('Unsupported engineering form.')
}

export function engineeringDesk({
  data, entityId, company, items, events, btn, badge, stats, table, list, search, esc, option, dialog,
  money, number, input, select, sum, match, saveCsv, enabled = true
}) {
  const scoped = r => r.entityId === entityId
  const item = id => items.find(i => i.id === id)
  const today = new Date().toISOString().slice(0, 10)
  const ecrs = (data.ecrs ?? []).filter(scoped).reverse()
  const ecos = (data.ecos ?? []).filter(scoped).reverse()
  const ecoBomChanges = data.ecoBomChanges ?? []
  const ecoApprovals = data.ecoApprovals ?? []
  const ecoDocuments = data.ecoDocuments ?? []
  const itemRevisions = (data.itemRevisions ?? []).filter(scoped).reverse()
  const engDocuments = (data.engDocuments ?? []).filter(scoped).reverse()
  const stock = (data.stock ?? []).filter(s => item(s.itemId)?.entityId === entityId)

  const latestBomMap = new Map()
  for (const e of events) {
    if (e.type === 'bom') latestBomMap.set(e.itemId, e.id)
  }
  const bomParts = data.bomParts ?? []
  const liveBomLines = parentItemId => {
    const bomId = latestBomMap.get(parentItemId)
    return bomId ? bomParts.filter(p => p.bomId === bomId).map(p => ({ itemId: p.itemId, qty: p.qty })) : []
  }
  const openWorkOrders = events.filter(e =>
    e.type === 'workOrder' && !events.some(x => x.sourceId === e.id && (x.type === 'finishWork' || x.type === 'cancelWork'))
  )

  const openEcrCount = ecrs.filter(r => ['open', 'accepted'].includes(r.status)).length
  const pendingEcoCount = ecos.filter(o => ['draft', 'in_review', 'approved'].includes(o.status)).length
  const releasedRevCount = itemRevisions.filter(r => r.status === 'released').length
  const releasedDocCount = engDocuments.filter(d => d.status === 'released').length

  function ecoRowsHtml() {
    const filtered = ecos.filter(o => {
      const parent = item(o.parentItemId)
      return match(o.ecoNo, o.title, parent?.sku ?? '', parent?.name ?? '', o.toRevision, o.changeClass, o.status)
    })
    const headers = ['ECO #', 'Item & Revision', 'Title & Class', 'Effectivity', '#Cost Delta', 'Approvals', 'Status', '']
    const body = filtered.map(o => {
      const parent = item(o.parentItemId)
      const apps = ecoApprovals.filter(a => a.ecoId === o.id).sort((a, b) => a.stepOrder - b.stepOrder)
      const doneCount = apps.filter(a => a.decision === 'approved').length
      const nextStep = apps.find(a => a.decision === 'pending')
      const [lbl, clr] = ecoBadges[o.status] ?? ['Draft', 'blue']
      const deltaPrefix = o.estimatedCostDelta > 0 ? '+' : o.estimatedCostDelta < 0 ? '-' : ''
      const deltaLabel = deltaPrefix + money(Math.abs(o.estimatedCostDelta))
      const actions = []
      if (enabled && o.status === 'in_review' && nextStep) {
        actions.push(btn('ecm-eco-approve', 'Sign off', o.id, '', o.ecoNo))
      }
      if (enabled && o.status === 'approved') {
        actions.push(btn('ecm-eco-implement', 'Implement', o.id, '', o.ecoNo))
      }
      if (enabled && ['draft', 'in_review', 'approved'].includes(o.status)) {
        actions.push(btn('ecm-eco-cancel', 'Cancel', o.id, '', o.ecoNo))
      }
      actions.push(btn('ecm-eco-paper', 'ECN package', o.id, '', o.ecoNo))
      return [
        btn('ecm-eco-paper', o.ecoNo, o.id, 'link'),
        esc(`${parent?.sku ?? ''} (${o.fromRevision || '—'} → ${o.toRevision})`),
        esc(`${o.title} · ${o.changeClass === 'class_1' ? 'Class I' : 'Class II'}`),
        esc(`${o.effectiveDate} (${o.effectivityType})`),
        deltaLabel,
        `${doneCount}/${apps.length}`,
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#ecm-eco-list').innerHTML = list('engineering change orders', headers, body,
      'No engineering change orders created yet.')
    saveCsv([
      ['Record', 'Number', 'Item', 'Revision', 'Title', 'Status', 'Date'],
      ...filtered.map(o => ['ECO', o.ecoNo, item(o.parentItemId)?.sku ?? '', `${o.fromRevision}->${o.toRevision}`, o.title, o.status, o.effectiveDate]),
      ...ecrs.map(r => ['ECR', r.ecrNo, item(r.itemId)?.sku ?? '', r.priority, r.title, r.status, r.created.slice(0, 10)]),
      ...engDocuments.map(d => ['DOC', d.docNo, item(d.itemId)?.sku ?? '', d.revision, d.title, d.status, d.effectiveDate || d.created.slice(0, 10)])
    ])
  }

  function ecrRowsHtml() {
    const filtered = ecrs.filter(r => {
      const it = item(r.itemId)
      return match(r.ecrNo, r.title, it?.sku ?? '', it?.name ?? '', r.priority, r.reasonCode, r.status)
    })
    const body = filtered.map(r => {
      const it = item(r.itemId)
      const [lbl, clr] = ecrBadges[r.status] ?? ['Open', 'blue']
      const actions = []
      if (enabled && r.status === 'open') actions.push(btn('ecm-ecr-review', 'Review', r.id, '', r.ecrNo))
      if (enabled && (r.status === 'open' || r.status === 'accepted')) actions.push(btn('ecm-ecr-convert', 'Convert to ECO', r.id, '', r.ecrNo))
      return [
        esc(r.ecrNo),
        esc(it ? `${it.sku} · ${it.name}` : 'General'),
        esc(`${r.priority} · ${r.reasonCode}`),
        esc(r.title),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#ecm-ecr-list').innerHTML = list('engineering change requests',
      ['ECR #', 'Item', 'Priority & Reason', 'Title', 'Status', ''], body, 'No engineering change requests logged yet.')
  }

  function revRowsHtml() {
    const filtered = itemRevisions.filter(r => {
      const it = item(r.itemId)
      return match(it?.sku ?? '', it?.name ?? '', r.revision, r.status, r.effectiveDate)
    })
    const body = filtered.map(r => {
      const it = item(r.itemId)
      const eco = ecos.find(o => o.id === r.ecoId)
      const [lbl, clr] = revBadges[r.status] ?? ['Released', 'green']
      return [
        esc(it?.sku ?? ''),
        esc(it?.name ?? ''),
        esc('Rev ' + r.revision),
        esc(r.effectiveDate),
        r.bomEventId ? '#' + r.bomEventId : '—',
        eco ? btn('ecm-eco-paper', eco.ecoNo, eco.id, 'link') : '—',
        badge(lbl, clr)
      ]
    })
    document.querySelector('#ecm-rev-list').innerHTML = list('item revisions',
      ['SKU', 'Item', 'Revision', 'Effective date', 'BOM ref', 'ECO', 'Status'], body, 'No released item revisions recorded yet.')
  }

  function docRowsHtml() {
    const filtered = engDocuments.filter(d => {
      const it = item(d.itemId)
      return match(d.docNo, d.revision, d.docType, d.title, it?.sku ?? '', d.status)
    })
    const body = filtered.map(d => {
      const it = item(d.itemId)
      const [lbl, clr] = docBadges[d.status] ?? ['Draft', 'blue']
      const actions = []
      if (enabled && d.status !== 'obsolete') actions.push(btn('ecm-doc-status', 'Change status', d.id, '', d.docNo))
      return [
        esc(d.docNo),
        esc('Rev ' + d.revision),
        esc(d.docType),
        esc(d.title),
        esc(it ? `${it.sku}` : 'General'),
        esc(d.externalRef || '—'),
        badge(lbl, clr),
        actions.join('')
      ]
    })
    document.querySelector('#ecm-doc-list').innerHTML = list('controlled documents',
      ['Doc #', 'Rev', 'Type', 'Title', 'Item', 'Reference', 'Status', ''], body, 'No controlled documents registered yet.')
  }

  function render() {
    document.querySelector('#body').innerHTML =
      stats([
        ['Open ECRs', openEcrCount],
        ['Pending ECOs', pendingEcoCount],
        ['Released revisions', releasedRevCount],
        ['Controlled docs', releasedDocCount]
      ]) +
      `<section>
        <div class="bar">
          <div>
            <h2>Engineering Change Orders &amp; BOM Revisions</h2>
            <p class="empty">${enabled ? 'Formal BOM redlines, multi-role sign-off, effectivity cutover &amp; document promotion' : 'Engineering writes disabled in Company setup'}</p>
          </div>
          <div class="actions">
            ${search('ECRs, ECOs, revisions or documents')}
            ${enabled ? btn('ecm-new-ecr', 'New ECR') + btn('ecm-new-eco', 'New ECO', '', 'primary') : ''}
          </div>
        </div>
        <div id="ecm-eco-list"></div>
      </section>
      <section>
        <div class="bar"><h2>Engineering Change Requests (ECRs)</h2></div>
        <div id="ecm-ecr-list"></div>
      </section>
      <section>
        <div class="bar"><h2>Released Item Revisions</h2></div>
        <div id="ecm-rev-list"></div>
      </section>
      <section>
        <div class="bar">
          <h2>Controlled Documents &amp; Drawings</h2>
          <div class="actions">${enabled ? btn('ecm-new-doc', 'New document / rev') : ''}</div>
        </div>
        <div id="ecm-doc-list"></div>
      </section>`
    rows()
  }

  function rows() {
    ecoRowsHtml()
    ecrRowsHtml()
    revRowsHtml()
    docRowsHtml()
  }

  function openPaper(ecoId) {
    const o = ecos.find(x => x.id === ecoId)
    if (!o) return
    const parent = item(o.parentItemId)
    const changes = ecoBomChanges.filter(c => c.ecoId === o.id)
    const apps = ecoApprovals.filter(a => a.ecoId === o.id).sort((a, b) => a.stepOrder - b.stepOrder)
    const links = ecoDocuments.filter(l => l.ecoId === o.id).map(l => engDocuments.find(d => d.id === l.documentId)).filter(Boolean)
    const deltaPrefix = o.estimatedCostDelta > 0 ? '+' : o.estimatedCostDelta < 0 ? '-' : ''
    dialog('Engineering Change Notice · ' + esc(o.ecoNo), `<div class="proc-paper">
      <h2>Engineering Change Notice · ${esc(o.ecoNo)}</h2>
      <p><b>Company:</b> ${esc(company(entityId) ?? '')}<br>
      <b>Title:</b> ${esc(o.title)} · <b>Class:</b> ${esc(o.changeClass === 'class_1' ? 'Class I (Form/Fit/Function)' : 'Class II')}<br>
      <b>Parent Item:</b> ${esc(parent ? `${parent.sku} · ${parent.name}` : '')} · <b>Revision Transition:</b> ${esc(o.fromRevision || 'Initial')} → ${esc(o.toRevision)}<br>
      <b>Effectivity:</b> ${esc(o.effectiveDate)} (${esc(o.effectivityType)}) · <b>Disposition:</b> ${esc(o.disposition)} · <b>Unit BOM Cost Delta:</b> ${deltaPrefix + money(Math.abs(o.estimatedCostDelta))}<br>
      <b>Status:</b> ${esc(o.status)}${o.newBomEventId ? ' · <b>Live BOM Cutover:</b> #' + o.newBomEventId : ''}</p>
      <h3>Proposed / Implemented BOM Redlines</h3>
      ${changes.length ? table(['Action', 'Component', 'Replaced With', '#Old Qty', '#New Qty'], changes.map(c => {
        const comp = item(c.componentItemId)
        const repl = c.replaceWithItemId ? item(c.replaceWithItemId) : null
        return [esc(c.action), esc(comp ? `${comp.sku} ${comp.name}` : ''), esc(repl ? `${repl.sku} ${repl.name}` : '—'), c.oldQty, c.newQty]
      })) : '<p class="empty">No BOM structure redlines (revision / document release only).</p>'}
      <h3>Approval Routing Sign-Off</h3>
      ${table(['Step', 'Role', 'Decision', 'Operator', 'Comments'], apps.map(a => [
        a.stepOrder, esc(a.roleName), esc(a.decision), esc(a.operator || '—'), esc(a.comments || '—')
      ]))}
      <h3>Controlled Documents (${links.length})</h3>
      ${links.length ? table(['Doc #', 'Rev', 'Type', 'Title', 'Status'], links.map(d => [
        esc(d.docNo), esc('Rev ' + d.revision), esc(d.docType), esc(d.title), esc(d.status)
      ])) : '<p class="empty">No controlled documents attached.</p>'}
      <div class="actions">${btn('close', 'Close')}${btn('print', 'Print', '', 'primary')}</div>
    </div>`)
  }

  function openEcoModal(presetEcr = null) {
    if (!items.length) return dialog('No items', '<p>Create parent and component items in Inventory first.</p>' + btn('close', 'Close'))
    const defParentId = presetEcr?.itemId || items[0].id
    const itemOpts = items.map(i => option(i.id, `${i.sku} · ${i.name}`, i.id === defParentId)).join('')
    const unlinkedDocs = engDocuments.filter(d => d.status !== 'obsolete')
    dialog(presetEcr ? 'Convert ' + esc(presetEcr.ecrNo) + ' to ECO' : 'Create Engineering Change Order', `<form data-type="ecm-eco">
      ${presetEcr ? `<input type="hidden" name="ecrId" value="${presetEcr.id}">` : ''}
      <div class="fields">
        ${input('ecoNo', 'ECO no. (optional auto)', '', false)}
        ${select('parentItemId', 'Parent assembly item', itemOpts)}
        ${input('title', 'Change title', presetEcr?.title ?? '')}
        ${input('toRevision', 'Target revision (e.g. B)', 'B')}
        ${select('changeClass', 'Change class', classOptions.map(([v, l]) => option(v, l, v === presetEcr?.changeClass)).join(''))}
        ${select('effectivityType', 'Effectivity mode', option('date', 'Effective date') + option('immediate', 'Immediate cutover'))}
        <label>Effective date<input type="date" required name="effectiveDate" value="${today}"></label>
        ${select('disposition', 'Inventory disposition', dispositionOptions.map(([v, l]) => option(v, l)).join(''))}
        ${input('approvers', 'Approval chain (comma-separated roles)', 'Engineering, Quality')}
        ${input('reason', 'Engineering justification', presetEcr?.description ?? '')}
      </div>
      <fieldset><legend>BOM redlines (optional)</legend>
        <div id="ecm-redlines" class="stack"></div>
        <div class="actions">${btn('ecm-add-redline', 'Add BOM redline')}</div>
      </fieldset>
      ${unlinkedDocs.length ? `<fieldset id="ecm-doc-picks"><legend>Attach &amp; promote controlled documents</legend>
        ${unlinkedDocs.map(d => `<label><input type="checkbox" data-eco-doc="${d.id}"> ${esc(d.docNo)} Rev ${esc(d.revision)} · ${esc(d.title)} (${esc(d.status)})</label>`).join('')}
      </fieldset>` : ''}
      <p id="preview" aria-live="polite"></p><p role="alert"></p>
      <div class="actions">${btn('close', 'Cancel')}<button class="primary">Create ECO</button></div>
    </form>`)
    const form = document.querySelector('dialog form'), f = form.elements
    const box = form.querySelector('#ecm-redlines')
    let idxCounter = 0
    const compOpts = items.map(i => option(i.id, `${i.sku} · ${i.name}`)).join('')
    const addRedlineRow = () => {
      const idx = idxCounter++
      box.insertAdjacentHTML('beforeend', `<div class="fields proc-line" data-redline-row="${idx}">
        ${select('rlAct_' + idx, 'Action', redlineActions.map(([v, l]) => option(v, l)).join(''))}
        ${select('rlComp_' + idx, 'Component', compOpts)}
        ${select('rlRepl_' + idx, 'Replace with', compOpts)}
        ${number('rlQty_' + idx, 'New qty', 1, 0, 1)}
        ${btn('ecm-del-redline', 'Remove', idx)}
      </div>`)
      refresh()
    }
    box.onclick = ev => {
      const b = ev.target.closest('[data-do=ecm-del-redline]')
      if (!b) return
      ev.preventDefault()
      b.closest('[data-redline-row]').remove()
      refresh()
    }
    form.querySelector('[data-do=ecm-add-redline]').onclick = ev => {
      ev.preventDefault()
      addRedlineRow()
    }
    form.redlines = () => [...box.querySelectorAll('[data-redline-row]')].map(row => {
      const idx = row.dataset.redlineRow
      const act = row.querySelector(`[name=rlAct_${idx}]`).value
      const compId = +row.querySelector(`[name=rlComp_${idx}]`).value
      const replId = +row.querySelector(`[name=rlRepl_${idx}]`).value
      const qty = Math.round(Number(row.querySelector(`[name=rlQty_${idx}]`).value || 0))
      return {
        action: act,
        componentItemId: compId,
        replaceWithItemId: act === 'replace' ? replId : undefined,
        newQty: act === 'remove' ? 0 : qty
      }
    })
    form.documentIds = () => [...form.querySelectorAll('[data-eco-doc]:checked')].map(c => +c.dataset.ecoDoc)
    const refresh = () => {
      for (const row of box.querySelectorAll('[data-redline-row]')) {
        const idx = row.dataset.redlineRow
        const act = row.querySelector(`[name=rlAct_${idx}]`).value
        row.querySelector(`[name=rlRepl_${idx}]`).closest('label').hidden = act !== 'replace'
        row.querySelector(`[name=rlQty_${idx}]`).closest('label').hidden = act === 'remove'
      }
      const parentId = +f.parentItemId.value
      const curBom = liveBomLines(parentId)
      const rls = form.redlines()
      if (!rls.length) {
        form.querySelector('#preview').textContent = `Current BOM has ${curBom.length} component line(s). Revision-only or document release ECO.`
        form.querySelector('.primary').disabled = false
        return
      }
      try {
        const proposed = applyBomRedline(curBom, rls)
        const impact = bomImpactSummary(curBom, proposed, items, stock, openWorkOrders, parentId)
        const deltaPrefix = impact.costDelta > 0 ? '+' : impact.costDelta < 0 ? '-' : ''
        form.querySelector('#preview').textContent =
          `Proposed BOM: ${proposed.length} line(s) · Cost ${money(impact.oldUnitCost)} → ${money(impact.newUnitCost)} (${deltaPrefix + money(Math.abs(impact.costDelta))}) · Open WOs: ${impact.affectedWorkOrderCount}`
        form.querySelector('.primary').disabled = false
      } catch (err) {
        form.querySelector('#preview').textContent = err.message
        form.querySelector('.primary').disabled = true
      }
    }
    form.oninput = form.onchange = refresh
    refresh()
    f.title.focus()
  }

  function action(type, id) {
    if (!enabled && type !== 'ecm-eco-paper') {
      return dialog('Module disabled', '<p>Enable the Engineering Change Management module in Company setup first.</p>' + btn('close', 'Close'))
    }
    if (type === 'ecm-eco-paper') return openPaper(id)
    if (type === 'ecm-new-eco') return openEcoModal(null)
    if (type === 'ecm-ecr-convert') return openEcoModal(ecrs.find(r => r.id === id))

    if (type === 'ecm-new-ecr') {
      const itemOpts = option('', 'General (no specific item)') + items.map(i => option(i.id, `${i.sku} · ${i.name}`)).join('')
      dialog('Log Engineering Change Request', `<form data-type="ecm-ecr">
        <div class="fields">
          ${input('ecrNo', 'ECR no. (optional auto)', '', false)}
          ${input('title', 'Change summary')}
          ${select('itemId', 'Affected item (optional)', itemOpts)}
          ${select('priority', 'Priority', priorityOptions.map(([v, l]) => option(v, l, v === 'medium')).join(''))}
          ${select('changeClass', 'Change class', classOptions.map(([v, l]) => option(v, l)).join(''))}
          ${select('reasonCode', 'Reason code', reasonOptions.map(([v, l]) => option(v, l)).join(''))}
          ${input('description', 'Problem statement & proposed fix')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Submit ECR</button></div>
      </form>`)
      document.querySelector('dialog form [name=title]').focus()
      return
    }

    if (type === 'ecm-ecr-review') {
      const r = ecrs.find(x => x.id === id)
      dialog('Review ECR · ' + esc(r.ecrNo), `<form data-type="ecm-ecr-review">
        <input type="hidden" name="ecrId" value="${r.id}">
        <p>${esc(r.title)}</p>
        <div class="fields">
          ${select('status', 'Disposition', option('accepted', 'Accept for ECO') + option('rejected', 'Reject request'))}
          ${input('reviewNotes', 'Review comments')}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save review</button></div>
      </form>`)
      document.querySelector('dialog form [name=reviewNotes]').focus()
      return
    }

    if (type === 'ecm-eco-approve') {
      const o = ecos.find(x => x.id === id)
      const nextStep = ecoApprovals.filter(a => a.ecoId === o.id && a.decision === 'pending').sort((a, b) => a.stepOrder - b.stepOrder)[0]
      dialog('ECO Approval Sign-Off · ' + esc(o.ecoNo), `<form data-type="ecm-eco-approve">
        <input type="hidden" name="ecoId" value="${o.id}">
        <input type="hidden" name="stepOrder" value="${nextStep.stepOrder}">
        <p>Step ${nextStep.stepOrder}: <b>${esc(nextStep.roleName)}</b> · ${esc(o.title)} (Rev ${esc(o.toRevision)})</p>
        <div class="fields">
          ${select('decision', 'Decision', option('approved', 'Approve') + option('rejected', 'Reject'))}
          ${input('comments', 'Comments (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Record decision</button></div>
      </form>`)
      document.querySelector('dialog form [name=decision]').focus()
      return
    }

    if (type === 'ecm-eco-implement') {
      const o = ecos.find(x => x.id === id)
      const parent = item(o.parentItemId)
      const changes = ecoBomChanges.filter(c => c.ecoId === o.id)
      dialog('Implement ECO Cutover · ' + esc(o.ecoNo), `<form data-type="ecm-eco-implement">
        <input type="hidden" name="ecoId" value="${o.id}">
        <p>Cut over <b>${esc(parent?.sku ?? '')}</b> to Revision <b>${esc(o.toRevision)}</b> (${changes.length} BOM redline(s)) and release linked documents.</p>
        <div class="fields">
          <label>Cutover posting date<input type="date" required name="postingDate" value="${today}" max="${today}"></label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Implement ECO</button></div>
      </form>`)
      document.querySelector('dialog form [name=postingDate]').focus()
      return
    }

    if (type === 'ecm-eco-cancel') {
      const o = ecos.find(x => x.id === id)
      dialog('Cancel ECO · ' + esc(o.ecoNo), `<form data-type="ecm-eco-cancel">
        <input type="hidden" name="ecoId" value="${o.id}">
        <div class="fields">${input('reason', 'Cancellation reason')}</div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Cancel ECO</button></div>
      </form>`)
      document.querySelector('dialog form [name=reason]').focus()
      return
    }

    if (type === 'ecm-new-doc') {
      const itemOpts = option('', 'General (no linked item)') + items.map(i => option(i.id, `${i.sku} · ${i.name}`)).join('')
      dialog('Register Controlled Document', `<form data-type="ecm-doc">
        <div class="fields">
          ${input('docNo', 'Document no. (optional auto)', '', false)}
          ${input('revision', 'Revision (e.g. A)', 'A')}
          ${select('docType', 'Document type', docTypeOptions.map(([v, l]) => option(v, l)).join(''))}
          ${input('title', 'Document title')}
          ${select('itemId', 'Linked item (optional)', itemOpts)}
          ${input('externalRef', 'File path / Vault URL (optional)', '', false)}
          ${input('checksum', 'SHA-256 / Hash (optional)', '', false)}
          ${select('status', 'Initial status', option('draft', 'Draft') + option('in_review', 'In review') + option('released', 'Released'))}
          <label>Effective date (optional)<input type="date" name="effectiveDate" value="${today}"></label>
          ${input('notes', 'Notes (optional)', '', false)}
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Save document</button></div>
      </form>`)
      document.querySelector('dialog form [name=title]').focus()
      return
    }

    if (type === 'ecm-doc-status') {
      const d = engDocuments.find(x => x.id === id)
      dialog('Update Document Status · ' + esc(d.docNo) + ' Rev ' + esc(d.revision), `<form data-type="ecm-doc-status">
        <input type="hidden" name="documentId" value="${d.id}">
        <p>${esc(d.title)} · Current status: ${esc(d.status)}</p>
        <div class="fields">
          ${select('status', 'New status', option('in_review', 'In review') + option('released', 'Released') + option('obsolete', 'Obsolete'))}
          <label>Effective date<input type="date" name="effectiveDate" value="${today}"></label>
        </div>
        <p role="alert"></p><div class="actions">${btn('close', 'Cancel')}<button class="primary">Update status</button></div>
      </form>`)
    }
  }

  return { render, rows, action }
}
