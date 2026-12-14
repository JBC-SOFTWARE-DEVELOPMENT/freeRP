import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, schemaVersion, state } from './ledger.mjs'
import { ecmSchemaVersion, verifyEngineering } from './engineering.mjs'
import { applyBomRedline, bomImpactSummary } from './web/engineering.js'

const mem = () => {
  const db = new DatabaseSync(':memory:')
  init(db)
  return db
}

test('applyBomRedline and bomImpactSummary compute structural deltas, cost impact and obsolete stock exposure', () => {
  const cur = [{ itemId: 10, qty: 2 }, { itemId: 11, qty: 1 }]
  const items = [
    { id: 10, sku: 'C-1', name: 'Housing', cost: 500 },
    { id: 11, sku: 'C-2', name: 'Switch', cost: 200 },
    { id: 12, sku: 'C-3', name: 'Switch Pro', cost: 350 },
    { id: 13, sku: 'C-4', name: 'Label', cost: 50 }
  ]
  const stock = [{ itemId: 11, qty: 15, value: 3000 }]
  const openWOs = [{ id: 1, itemId: 99 }, { id: 2, itemId: 99 }]

  // Reject duplicate add or replacing with existing item
  assert.throws(() => applyBomRedline(cur, [{ action: 'add', componentItemId: 10, newQty: 1 }]), /already exists/)
  assert.throws(() => applyBomRedline(cur, [{ action: 'replace', componentItemId: 11, replaceWithItemId: 10, newQty: 1 }]), /already exists/)
  assert.throws(() => applyBomRedline(cur, [{ action: 'remove', componentItemId: 999 }]), /not present/)

  const proposed = applyBomRedline(cur, [
    { action: 'replace', componentItemId: 11, replaceWithItemId: 12, newQty: 2 },
    { action: 'change', componentItemId: 10, newQty: 1 },
    { action: 'add', componentItemId: 13, newQty: 4 }
  ])
  assert.deepEqual(proposed, [{ itemId: 10, qty: 1 }, { itemId: 12, qty: 2 }, { itemId: 13, qty: 4 }])

  const impact = bomImpactSummary(cur, proposed, items, stock, openWOs, 99)
  assert.equal(impact.oldUnitCost, 1200) // 2*500 + 1*200
  assert.equal(impact.newUnitCost, 1400) // 1*500 + 2*350 + 4*50
  assert.equal(impact.costDelta, 200)
  assert.equal(impact.affectedWorkOrderCount, 2)
  assert.equal(impact.removedComponentExposure.length, 1)
  assert.equal(impact.removedComponentExposure[0].sku, 'C-2')
  assert.equal(impact.removedComponentExposure[0].onHandQty, 15)
})

test('ECR -> ECO lifecycle, multi-stage approvals, BOM cutover, item revisions and document promotion', () => {
  const db = mem()
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
  assert.ok(schemaVersion>=ecmSchemaVersion)
  const entityId = post(db, { type: 'entity', name: 'ApexEcmCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })
  send('modules', { enabled: ['purchasing', 'sales', 'warehouse', 'finance', 'manufacturing', 'engineering'] })

  const assy = send('item', { sku: 'ASSY-1', name: 'Pump Assembly', supplier: 'Int', qty: 0, min: 1, target: 10, pack: 1, cost: 2000, price: 5000, postingDate: '2026-01-05' })
  const cA = send('item', { sku: 'COMP-A', name: 'Rotor', supplier: 'Sup', qty: 10, min: 1, target: 20, pack: 1, cost: 600, price: 1000, postingDate: '2026-01-05' })
  const cB = send('item', { sku: 'COMP-B', name: 'Old Gasket', supplier: 'Sup', qty: 10, min: 1, target: 20, pack: 1, cost: 150, price: 300, postingDate: '2026-01-05' })
  const cC = send('item', { sku: 'COMP-C', name: 'Viton Gasket', supplier: 'Sup', qty: 10, min: 1, target: 20, pack: 1, cost: 250, price: 500, postingDate: '2026-01-05' })

  send('bom', { itemId: assy, postingDate: '2026-01-10', reason: 'Initial Rev A', lines: [{ itemId: cA, qty: 1 }, { itemId: cB, qty: 2 }] })

  // Register Doc Rev A (released) and Draft Rev B linked to ECO
  const docA = send('docSave', { docNo: 'DWG-100', revision: 'A', docType: 'drawing', title: 'Pump GA Drawing', itemId: assy, status: 'released', effectiveDate: '2026-01-10' })
  const docB = send('docSave', { docNo: 'DWG-100', revision: 'B', docType: 'drawing', title: 'Pump GA Drawing (Viton)', itemId: assy, status: 'in_review' })

  const ecrId = send('ecrCreate', {
    title: 'Upgrade to Viton Gasket',
    itemId: assy,
    priority: 'high',
    changeClass: 'class_1',
    reasonCode: 'quality',
    description: 'Old gasket swells with synthetic oil.'
  })
  send('ecrReview', { ecrId, status: 'accepted', reviewNotes: 'Approved for ECO engineering study' })

  // Create rejected ECO first to confirm rejection blocks implementation & leaves BOM intact
  const rejEco = send('ecoCreate', {
    ecoNo: 'ECO-REJ',
    title: 'Rejected Trial',
    parentItemId: assy,
    toRevision: 'X',
    effectiveDate: '2026-02-01',
    reason: 'Trial change',
    approvers: ['Engineering'],
    redlines: [{ action: 'change', componentItemId: cA, newQty: 3 }]
  })
  send('ecoApprove', { ecoId: rejEco, stepOrder: 1, decision: 'rejected', comments: 'Too heavy' })
  assert.throws(() => send('ecoImplement', { ecoId: rejEco, postingDate: '2026-02-02' }), /fully approved/)

  // Convert ECR -> real ECO Rev B with 2-step approval & document promotion
  const ecoId = send('ecoCreate', {
    ecrId,
    title: 'Viton Seal Cutover',
    parentItemId: assy,
    toRevision: 'B',
    changeClass: 'class_1',
    effectivityType: 'date',
    effectiveDate: '2026-02-15',
    disposition: 'use_up',
    reason: 'Cut over BOM from COMP-B to COMP-C',
    approvers: ['Engineering', 'Quality'],
    redlines: [
      { action: 'replace', componentItemId: cB, replaceWithItemId: cC, newQty: 2 },
      { action: 'change', componentItemId: cA, newQty: 2 }
    ],
    documentIds: [docB]
  })

  // Partially approved ECO cannot implement
  send('ecoApprove', { ecoId, stepOrder: 1, decision: 'approved', comments: 'CAD verified' })
  assert.throws(() => send('ecoImplement', { ecoId, postingDate: '2026-02-15' }), /fully approved/)

  // Final approval unlocks implement
  send('ecoApprove', { ecoId, stepOrder: 2, decision: 'approved', comments: 'QA signed off' })
  send('ecoImplement', { ecoId, postingDate: '2026-02-15' })

  // Cannot cancel already implemented ECO
  assert.throws(() => send('ecoCancel', { ecoId, reason: 'Too late' }), /cannot be cancelled/)

  const d = state(db)
  const eco = d.ecos.find(x => x.id === ecoId)
  assert.equal(eco.status, 'implemented')
  assert.equal(eco.estimatedCostDelta, 800) // (2*600 + 2*250) - (1*600 + 2*150) = 1700 - 900 = +800

  // Verify live BOM cutover written to bomParts!
  const newParts = d.bomParts.filter(p => p.bomId === eco.newBomEventId).map(p => ({ ...p }))
  assert.deepEqual(newParts, [{ bomId: eco.newBomEventId, itemId: cA, qty: 2 }, { bomId: eco.newBomEventId, itemId: cC, qty: 2 }])

  // Verify Item Revision released and Doc A obsoleted + Doc B released
  const revB = d.itemRevisions.find(r => r.ecoId === ecoId)
  assert.equal(revB.revision, 'B')
  assert.equal(revB.status, 'released')
  assert.equal(d.engDocuments.find(x => x.id === docA).status, 'obsolete')
  assert.equal(d.engDocuments.find(x => x.id === docB).status, 'released')
  assert.equal(d.ecrs.find(x => x.id === ecrId).status, 'converted')

  verifyEngineering(db, ecmSchemaVersion)
})

test('engineering module gating and direct document transitions preserve single released revision invariant', () => {
  const db = mem()
  const entityId = post(db, { type: 'entity', name: 'EcmGateCo' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })

  const d1 = send('docSave', { docNo: 'SOP-10', revision: '01', docType: 'sop', title: 'Torque Spec', status: 'draft' })
  send('docStatus', { documentId: d1, status: 'in_review' })
  send('docStatus', { documentId: d1, status: 'released', effectiveDate: '2026-03-01' })
  const d2 = send('docSave', { docNo: 'SOP-10', revision: '02', docType: 'sop', title: 'Torque Spec Rev 2', status: 'released', effectiveDate: '2026-04-01' })
  assert.equal(state(db).engDocuments.find(d => d.id === d1).status, 'obsolete')
  assert.equal(state(db).engDocuments.find(d => d.id === d2).status, 'released')
  verifyEngineering(db, ecmSchemaVersion)

  send('modules', { enabled: ['purchasing', 'sales', 'warehouse', 'finance'] })
  assert.throws(() => send('ecrCreate', { title: 'Test', description: 'Blocked' }), /workflow is off/i)
  assert.throws(() => send('docSave', { docNo: 'X', revision: 'A', docType: 'spec', title: 'Blocked' }), /workflow is off/i)
})
