import { salesTypes } from './sales.mjs'

import { financeTypes } from './finance.mjs'
import { productionTypes } from './production.mjs'
import { jobTypes } from './jobs.mjs'
import { warehouseTypes } from './warehouse.mjs'
import { maintenanceTypes } from './maintenance.mjs'
import { payablesTypes } from './payables.mjs'
import { groupTypes } from './group.mjs'
import { contractTypes } from './contracts.mjs'
import { engineeringTypes } from './engineering.mjs'
import { expenseTypes } from './expenses.mjs'
import { planningTypes } from './planning.mjs'
import { qualityTypes } from './quality.mjs'
import { receivablesTypes } from './receivables.mjs'
import { shippingTypes } from './shipping.mjs'
import { treasuryTypes } from './treasury.mjs'
import { taxTypes } from './tax.mjs'
import { assistantTypes } from './assistant.mjs'

const workflows = {
  finance: financeTypes,
  engineering: engineeringTypes,
  expenses: expenseTypes,
  planning: planningTypes,
  shipping: shippingTypes,
  treasury: treasuryTypes,
  tax: taxTypes,
  assistant: assistantTypes,
  manufacturing: productionTypes,
  maintenance: maintenanceTypes,
  consolidation: groupTypes,
  contracts: contractTypes,
  crm: [],
  people: [],
  quality: qualityTypes,
  purchasing: ['order','receive','bill','pay','purchase','quote','match','revisePO','confirmPO','holdPO','blanket','releaseBlanket','requisition','withdraw','rfq','offer',...payablesTypes],
  warehouse: warehouseTypes,
  sales: ['sale',...salesTypes,...receivablesTypes],
  jobs: ['issue', ...jobTypes]
}

export function initModules(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS moduleChanges (
    id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
    enabled TEXT NOT NULL, created TEXT NOT NULL
  ) STRICT`)
}

export function moduleState(db) {
  const moduleChanges = db.prepare('SELECT * FROM moduleChanges ORDER BY id').all()
  for (const change of moduleChanges) change.enabled = JSON.parse(change.enabled)
  return { moduleChanges }
}

export function configure(db, { entityId, enabled }) {
  if (!Array.isArray(enabled) || enabled.some(k => typeof k !== 'string' || !Object.hasOwn(workflows,k)) ||
      new Set(enabled).size !== enabled.length) {
    throw Object.assign(new Error('Choose each available module at most once.'), { status: 400 })
  }
  return db.prepare('INSERT INTO moduleChanges(entityId,enabled,created) VALUES (?,?,?)')
    .run(entityId, JSON.stringify(enabled), new Date().toISOString()).lastInsertRowid
}

export function isEnabled(db,entityId,key) {
  const change = db.prepare('SELECT enabled FROM moduleChanges WHERE entityId=? ORDER BY id DESC LIMIT 1').get(entityId)
  return change ? JSON.parse(change.enabled).includes(key) : !['manufacturing','maintenance','people','consolidation','contracts','crm','quality'].includes(key)
}

export function checkEnabled(db, { entityId, type }) {
  const key = Object.keys(workflows).find(k => workflows[k].includes(type))
  if (key && !isEnabled(db,entityId,key)) {
    throw Object.assign(new Error('This workflow is off. Enable it in Company setup first.'), { status: 400 })
  }
}
