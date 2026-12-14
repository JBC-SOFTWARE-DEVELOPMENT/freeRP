import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { seed } from './sample.mjs'
import { statements } from './web/statements.js'
import { backup, restore, startupBackup, verify } from './recovery.mjs'

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-recovery-'))
  const connections = []
  t.after(() => {
    for (const db of connections) db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function open(file, folder = dir) {
    const db = new DatabaseSync(join(folder, file))
    connections.push(db)
    init(db)
    return db
  }
  return { dir, open }
}

test('pilot month closes, restores open multi-line balances and settles in February without changing January',async t=>{
  const {dir,open}=workspace(t)
  open('sample.sqlite')
  const db=open('books.sqlite')
  const entityId=post(db,{type:'entity',name:'Practice shop'})
  const send=(type,fields)=>post(db,{entityId,type,postingDate:'2025-01-10',reason:'Rehearsal',...fields})
  const opening=send('opening',{lines:[{account:'Cash',debit:100000},{account:'Opening equity',credit:100000}]})
  const cash=[opening],bills=[],lines=[]
  for (const [name,cost,price,qty,payment] of [['Bolt',200,500,10,1200],['Cap',300,800,5,500]]) {
    const itemId=send('item',{name,sku:name,supplier:'Supply',qty:0,cost,price,pack:1,min:1,target:5})
    const orderId=send('order',{itemId,qty})
    send('receive',{orderId,qty})
    const billId=send('bill',{orderId,qty,cost,ref:'Jan-'+name})
    cash.push(send('pay',{billId,amount:payment}))
    bills.push(billId)
    lines.push({itemId,qty:name==='Bolt'?4:2})
  }
  const side=send('bin',{warehouse:'Main',name:'Side'})
  send('transfer',{itemId:lines[0].itemId,qty:8,toBinId:side})
  const doc=id=>state(db).sales.filter(l=>l.documentId===id)
  const binId=state(db).bins.find(b=>b.id!==side).id
  const quote=send('estimate',{party:'Buyer',terms:30,lines})
  const [bolt,cap]=doc(quote)
  const order=send('reserve',{eventId:quote,lines:[{eventId:bolt.id,qty:2,binId},
    {eventId:bolt.id,qty:2,binId:side},{eventId:cap.id,qty:2,binId}]})
  const picks=doc(order).map(r=>({eventId:r.id,qty:r.qty}))
  const first=send('ship',{eventId:order,lines:picks.slice(0,2)})
  const second=send('ship',{eventId:order,lines:picks.slice(2)})
  const eventId=send('invoice',{eventId:first,shipmentIds:[first,second],taxRate:1000})
  cash.push(send('collect',{eventId,amount:2000}))
  send('credit',{eventId,lines:[{eventId:doc(eventId)[0].id,qty:1}]})
  const through='2025-01-31'
  send('reconcile',{through,account:'Cash',eventIds:cash,ending:100300})
  send('close',{through})
  const january=statements(state(db),entityId,'2025-01')
  assert.equal(january.openingEntries,100000)
  assert.deepEqual(january.flows[0],{key:'operating',inflow:2000,outflow:1700,net:300})
  assert.deepEqual([january.assets,january.liabilities,january.equity,january.profit],[104010,2110,101900,1900])
  assert.deepEqual(january.open.map(d=>d.balance),[800,1000,1410])
  assert.equal(january.trial.find(a=>a.name==='Inventory').balance,2300)
  const copy=await restore(await backup(dir),join(dir,'copy'))
  const restored=open('books.sqlite',copy)
  assert.deepEqual(state(restored),state(db))
  const collection={type:'collect',entityId,eventId,amount:1410}
  assert.throws(()=>post(restored,{...collection,postingDate:through}),/closed/)
  const postingDate='2025-02-01'
  post(restored,{...collection,postingDate})
  for (const billId of bills) post(restored,{type:'pay',billId,entityId,postingDate})
  assert.deepEqual(statements(state(restored),entityId,'2025-01'),january)
  const february=statements(state(restored),entityId,'2025-02')
  assert.deepEqual(february.flows[0],{key:'operating',inflow:1410,outflow:1800,net:-390})
  assert.deepEqual(february.open,[])
  assert.equal(february.ending,99910)
  assert.equal(doc(eventId)[0].balance,1410)
})

test('online backup, restore and checksum rejection preserve both original databases', async t => {
  const { dir, open } = workspace(t)
  const books = open('books.sqlite')
  const sample = open('sample.sqlite')
  seed(sample)
  books.exec('PRAGMA journal_mode = WAL')
  const entityId = post(books, { type: 'entity', name: 'Pilot' })
  const itemId = post(books, { type: 'item', entityId, name: 'Part', sku: 'P1', supplier: 'Supply',
    qty: 3, min: 5, target: 10, pack: 1, cost: 800, price: 1200 })
  const orderId = post(books, { type: 'order', entityId, itemId, qty: 7 })
  post(books, { type: 'receive', entityId, orderId, qty: 3, lot: 'A' })
  const expected = state(books)
  const folder = await backup(dir)
  post(books, { type: 'receive', entityId, orderId, qty: 1, lot: 'B' })
  const copy = await restore(folder, join(dir, 'copy'))
  await assert.rejects(restore(folder, copy), /already exists/)
  assert.deepEqual(state(open('books.sqlite', copy)), expected)
  assert.deepEqual(state(open('sample.sqlite', copy)), state(sample))
  assert.equal(state(books).orders[0].open, 3)
  await assert.rejects(startupBackup(folder), /Restore the backup/)
  appendFileSync(join(folder, 'sample.sqlite'), 'corrupt')
  await assert.rejects(restore(folder, join(dir, 'bad')), /Checksum/)
  assert.equal(existsSync(join(dir, 'bad')), false)
})

test('startup skips new installs, protects old schemas, takes one daily snapshot and refuses incomplete restores', async t => {
  const { dir, open } = workspace(t)
  assert.equal(await startupBackup(dir), undefined)
  const books = open('books.sqlite')
  await assert.rejects(startupBackup(dir), /missing/)
  open('sample.sqlite')
  assert.match(await startupBackup(dir), /-daily-/)
  assert.equal(await startupBackup(dir), undefined)
  books.exec('PRAGMA user_version = 0')
  const folder = await startupBackup(dir)
  assert.match(folder, /-upgrade-/)
  await verify(folder)
  assert.equal(books.prepare('PRAGMA user_version').get().user_version, 0)
  books.exec('PRAGMA user_version = 9999')
  await assert.rejects(startupBackup(dir), /Unsupported/)
  writeFileSync(join(dir, '.restore-in-progress'), '')
  await assert.rejects(startupBackup(dir), /Incomplete restore/)
})

test('inventory values must agree with the journal before a backup is verified', async t => {
  const { dir, open } = workspace(t)
  open('books.sqlite')
  const sample = open('sample.sqlite')
  seed(sample)
  sample.exec('UPDATE moves SET value=value+1 WHERE rowid=1')
  await assert.rejects(backup(dir),/valuation/)
})

test('backups reject a split quote with corrupt membership even with no journal activity',async t=>{
  const {dir,open}=workspace(t)
  open('books.sqlite')
  const db=open('sample.sqlite')
  seed(db)
  const id=post(db,{type:'estimate',entityId:1,party:'Test',lines:[{itemId:1,qty:2},{itemId:2,qty:1}]})
  await verify(await backup(dir))
  db.prepare('UPDATE salesDetails SET documentId=eventId WHERE documentId=?').run(id)
  await assert.rejects(backup(dir),/Incomplete sales document/)
})

test('a balanced journal with a missing customer invoice fails verification',async t=>{
  const {dir,open}=workspace(t)
  open('books.sqlite')
  const db=open('sample.sqlite')
  seed(db)
  const send=(type,fields)=>post(db,{type,entityId:1,...fields})
  const quote=send('estimate',{itemId:1,qty:2,party:'Shop'})
  const order=send('reserve',{eventId:quote})
  const shipment=send('ship',{eventId:order,qty:1})
  const invoice=send('invoice',{eventId:shipment})
  await verify(await backup(dir))
  db.prepare('DELETE FROM salesDetails WHERE eventId=?').run(invoice)
  await assert.rejects(backup(dir),/receivables/)
})

test('finance backups catch missing manual entries and incorrect reconciled cash',async t=>{
  const {dir,open}=workspace(t)
  open('sample.sqlite')
  const db=open('books.sqlite')
  const entityId=post(db,{type:'entity',name:'Workshop'})
  const id=post(db,{type:'opening',entityId,postingDate:'2024-01-01',reason:'Opening',
    lines:[{account:'Cash',debit:500},{account:'Opening equity',credit:500}]})
  post(db,{type:'reconcile',entityId,account:'Cash',through:'2024-01-31',ending:500,eventIds:[id],reason:'Jan'})
  await verify(await backup(dir))
  db.exec('UPDATE statements SET ending=1')
  await assert.rejects(backup(dir),/reconciliation/)
  db.exec('UPDATE statements SET ending=500; DELETE FROM lines')
  await assert.rejects(backup(dir),/incomplete journal/)
})

test('cash category history survives a restore and invalid classification links fail verification',async t=>{
  const {dir,open}=workspace(t)
  open('sample.sqlite')
  const db=open('books.sqlite')
  const entityId=post(db,{type:'entity',name:'Shop'})
  const lines=[{account:'Cash',debit:300},{account:'Opening equity',credit:300}]
  const id=post(db,{type:'opening',entityId,lines,reason:'Start'})
  const eventId=post(db,{type:'journal',entityId,lines,reason:'Deposit',cashClass:'operating'})
  post(db,{type:'classifyCash',entityId,eventId,cashClass:'financing',reason:'Contribution'})
  const restored=open('books.sqlite',await restore(await backup(dir),join(dir,'copy')))
  assert.deepEqual(state(restored),state(db))
  db.prepare('UPDATE cashClasses SET eventId=?').run(id)
  await assert.rejects(backup(dir),/Cash flow category/)
})

test('a broken journal cannot produce a verified snapshot', async t => {
  const { dir, open } = workspace(t)
  open('books.sqlite')
  const sample = open('sample.sqlite')
  seed(sample)
  sample.exec('UPDATE lines SET debit = debit + 1 WHERE rowid = 1')
  await assert.rejects(backup(dir), /journal balance/)
})

test('restored pack history agrees with base quantities and rejects an inconsistent factor',async t=>{
  const {dir,open}=workspace(t)
  open('sample.sqlite')
  const db=open('books.sqlite')
  const entityId=post(db,{type:'entity',name:'Supply'})
  const itemId=post(db,{type:'item',entityId,sku:'B',name:'Bolt',supplier:'Parts',qty:12,price:50,cost:25,
    min:5,target:10,pack:1,conversions:'Carton=6'})
  const id=post(db,{type:'sale',entityId,itemId,qty:1,quantityUnit:'Carton',party:'Repair'})
  const copy=await restore(await backup(dir),join(dir,'recovered'))
  const restored=open('books.sqlite',copy)
  assert.deepEqual(state(restored),state(db))
  restored.prepare('UPDATE events SET unitFactor=5 WHERE id=?').run(id)
  await assert.rejects(backup(copy),/unit conversion/)
})

test('manufacturing BOMs, work orders and WIP survive backup and restore while tampered records fail verification', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'Works' })
  const send = (type, fields) => post(db, { entityId, type, reason: 'Verify mfg', ...fields })
  send('modules', { enabled: ['purchasing', 'warehouse', 'sales', 'jobs', 'finance', 'manufacturing'] })
  const part = send('item', { sku: 'P', name: 'Part', supplier: 'S', qty: 10, min: 1, target: 5, pack: 1, cost: 100, price: 200 })
  const fin = send('item', { sku: 'F', name: 'Fin', supplier: 'S', qty: 0, min: 1, target: 5, pack: 1, cost: 300, price: 500 })
  const bom = send('bom', { itemId: fin, lines: [{ itemId: part, qty: 2 }] })
  const today = new Date().toISOString().slice(0, 10)
  const woOpen = send('workOrder', { eventId: bom, qty: 1, due: today })
  send('startWork', { eventId: woOpen })
  const costId = send('workCost', { eventId: woOpen, minutes: 30, rate: 1000, overhead: 50 })
  const woDone = send('workOrder', { eventId: bom, qty: 1, due: today })
  send('startWork', { eventId: woDone })
  send('finishWork', { eventId: woDone })
  const woCancelled = send('workOrder', { eventId: bom, qty: 1, due: today })
  send('startWork', { eventId: woCancelled })
  send('cancelWork', { eventId: woCancelled })

  const copy = await restore(await backup(dir), join(dir, 'copy'))
  const restored = open('books.sqlite', copy)
  assert.deepEqual(state(restored), state(db))

  // Tamper bomParts
  restored.prepare('UPDATE bomParts SET qty=2 WHERE bomId=?').run(bom)
  restored.prepare('DELETE FROM bomParts WHERE bomId=?').run(bom)
  await assert.rejects(backup(copy), /Bill of materials/)
  restored.prepare('INSERT INTO bomParts VALUES(?,?,2)').run(bom, part)

  // Tamper workDates
  restored.prepare('UPDATE workDates SET due=? WHERE workId=?').run('1999-01-01', woOpen)
  await assert.rejects(backup(copy), /precedes/)
  restored.prepare('UPDATE workDates SET due=? WHERE workId=?').run(today, woOpen)

  // Tamper workCosts
  restored.prepare('UPDATE workCosts SET minutes=0 WHERE eventId=?').run(costId)
  await assert.rejects(backup(copy), /Production cost/)
  restored.prepare('UPDATE workCosts SET minutes=30 WHERE eventId=?').run(costId)

  // Tamper WIP journal balance (keep journal balanced so verifyProduction catches the WIP mismatch)
  restored.exec(`UPDATE lines SET debit=debit+1 WHERE eventId=${costId} AND account='Work in progress';
    UPDATE lines SET credit=credit+1 WHERE eventId=${costId} AND account='Applied labor'`)
  await assert.rejects(backup(copy), /work in progress balance/)
})

test('workStations, schedule revisions and circular BOM checks enforce backup verification', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'SchedWorks' })
  const send = (type, fields) => post(db, { entityId, type, reason: 'Sched verify', ...fields })
  send('modules', { enabled: ['purchasing', 'warehouse', 'sales', 'jobs', 'finance', 'manufacturing'] })
  const raw = send('item', { sku: 'R', name: 'Raw', supplier: 'S', qty: 5, min: 1, target: 5, pack: 1, cost: 50, price: 100 })
  const sub = send('item', { sku: 'S', name: 'Sub', supplier: 'S', qty: 0, min: 1, target: 5, pack: 1, cost: 150, price: 250 })
  const bomSub = send('bom', { itemId: sub, lines: [{ itemId: raw, qty: 1 }] })
  const stationId = send('station', { name: 'Cell 1', dailyMinutes: 240 })
  const today = new Date().toISOString().slice(0, 10)
  const wo = send('workOrder', { eventId: bomSub, qty: 1, due: today, stationId, plannedStart: today, plannedMinutes: 90 })
  send('rescheduleWork', { eventId: wo, stationId, plannedStart: today, due: today, plannedMinutes: 120, reason: 'Adjust time' })

  const copy = await restore(await backup(dir), join(dir, 'copy'))
  const restored = open('books.sqlite', copy)
  assert.deepEqual(state(restored), state(db))

  // Tamper workPlans dates out of range
  restored.prepare('UPDATE workPlans SET plannedStart=? WHERE workId=?').run('1999-01-01', wo)
  await assert.rejects(backup(copy), /Work schedule dates are out of range/)
  restored.prepare('UPDATE workPlans SET plannedStart=? WHERE workId=?').run(today, wo)

  // Tamper circular BOM directly in SQL: make raw depend on sub when sub depends on raw
  const otherItem = send('item', { sku: 'X', name: 'X', supplier: 'S', qty: 1, min: 0, target: 1, pack: 1, cost: 10, price: 20 })
  const copy2 = await restore(await backup(dir), join(dir, 'copy2'))
  const r2 = open('books.sqlite', copy2)
  const bomRawId = post(r2, { entityId, type: 'bom', itemId: raw, reason: 'Temp', lines: [{ itemId: otherItem, qty: 1 }] })
  r2.prepare('UPDATE bomParts SET itemId=? WHERE bomId=?').run(sub, bomRawId)
  await assert.rejects(backup(copy2), /circular/)

  // Verify foreign station on workPlans fails backup verification
  const otherEntity = post(restored, { type: 'entity', name: 'Other' })
  post(restored, { entityId: otherEntity, type: 'modules', enabled: ['manufacturing'] })
  const foreignStation = post(restored, { entityId: otherEntity, type: 'station', name: 'Foreign', dailyMinutes: 60 })
  restored.prepare('UPDATE workPlans SET stationId=? WHERE workId=?').run(foreignStation, wo)
  await assert.rejects(backup(copy), /station does not belong/)
})

test('PO revisions, holds, confirmations and blanket agreements survive backup and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'ProcureCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  const itemA = send('item', { sku: 'A', name: 'Bolt', supplier: 'Acme', qty: 0, min: 1, target: 5, pack: 1, cost: 100, price: 200 })
  send('contact', { kind: 'supplier', name: 'Acme', terms: 30 })
  const poId = send('purchase', { promised: '2026-12-20', lines: [{ itemId: itemA, qty: 5 }] })
  const orderId = state(db).purchaseOrders.find(p => p.id === poId).lines[0]
  const confId = send('confirmPO', { purchaseId: poId, confirmedDate: '2026-12-22', vendorRef: 'AC-1' })
  send('holdPO', { purchaseId: poId, action: 'hold', code: 'price', reason: 'Verify discount' })
  send('holdPO', { purchaseId: poId, action: 'release', code: 'price', reason: 'Discount matched' })
  send('revisePO', { purchaseId: poId, promised: '2026-12-23', reason: 'Updated dock', lines: [{ orderId, qty: 6 }] })
  const blanketId = send('blanket', {
    supplier: 'Acme', startDate: '2026-01-01', endDate: '2028-12-31', maxAmount: 5000,
    lines: [{ itemId: itemA, agreedQty: 10, cost: 90 }]
  })
  send('releaseBlanket', { blanketId, promised: '2026-12-29', lines: [{ itemId: itemA, qty: 4 }] })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'copy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: missing Rev 0 baseline fails verification
  r1.prepare('DELETE FROM poLineRevisions WHERE revisionId=(SELECT id FROM poRevisions WHERE purchaseId=? AND revision=0)').run(poId)
  r1.prepare('DELETE FROM poRevisions WHERE purchaseId=? AND revision=0').run(poId)
  await assert.rejects(backup(copy1), /revision history/)

  // Tamper 2: consecutive hold without intervening release
  const copy2 = await restore(snap, join(dir, 'copy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare("INSERT INTO poHolds(purchaseId,action,code,reason,operator,created) VALUES (?,'hold','quality','Tamper','',?)")
    .run(poId, new Date().toISOString())
  r2.prepare("INSERT INTO poHolds(purchaseId,action,code,reason,operator,created) VALUES (?,'hold','quality','Double','',?)")
    .run(poId, new Date().toISOString())
  await assert.rejects(backup(copy2), /hold sequence/)

  // Tamper 3: blanket releasedQty out of sync with release lines
  const copy3 = await restore(snap, join(dir, 'copy3'))
  const r3 = open('books.sqlite', copy3)
  r3.prepare('UPDATE blanketLines SET releasedQty=9 WHERE blanketId=?').run(blanketId)
  await assert.rejects(backup(copy3), /released quantity/)

  // Tamper 4: invalid calendar confirmation date
  const copy4 = await restore(snap, join(dir, 'copy4'))
  const r4 = open('books.sqlite', copy4)
  r4.prepare('UPDATE poConfirmations SET confirmedDate=? WHERE id=?').run('2026-02-30', confId)
  await assert.rejects(backup(copy4), /calendar date/)
})

test('startupBackup verifies a pre-upgrade schema 13 database without schema 14 PO tables', async t => {
  const { dir, open } = workspace(t)
  for (const name of ['books.sqlite', 'sample.sqlite']) {
    const db = open(name)
    db.exec(`
      DROP TABLE blanketReleaseLines; DROP TABLE blanketReleases; DROP TABLE blanketLines; DROP TABLE blankets;
      DROP TABLE poHolds; DROP TABLE poConfirmations; DROP TABLE poLineRevisions; DROP TABLE poRevisions;
      ALTER TABLE purchaseOrders DROP COLUMN revision; ALTER TABLE purchaseOrders DROP COLUMN notes;
      ALTER TABLE purchaseOrders DROP COLUMN shipTo; ALTER TABLE purchaseOrders DROP COLUMN deliveryTerms;
      ALTER TABLE purchaseOrders DROP COLUMN freight; ALTER TABLE purchaseOrders DROP COLUMN buyer;
      ALTER TABLE purchaseOrders DROP COLUMN terms;
      PRAGMA user_version = 13;
    `)
  }
  const folder = await startupBackup(dir)
  assert.ok(folder)
  await verify(folder)
})

test('jobs, tasks, labor, materials, invoices and pre-15 startupBackup survive backup and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'JobRecoveryCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  const part = send('item', { sku: 'P1', name: 'Gasket', supplier: 'Sup', qty: 10, min: 1, target: 5, pack: 1, cost: 200, price: 500 })
  const jobId = send('job', { code: 'J-900', title: 'Overhaul', customer: 'Port Authority', billingMode: 'tm', budgetCost: 10000, status: 'active' })
  const taskId = send('jobTask', { jobId, title: 'Replace seals', plannedMinutes: 60 })
  send('jobCost', { jobId, taskId, category: 'labor', description: 'Tech work', minutes: 60, costRate: 3000, billRate: 8000 })
  send('issue', { jobId, taskId, itemId: part, qty: 2, reason: 'Parts fitted' })
  const invId = send('jobBill', { jobId, ref: 'JR-1' })
  send('jobPay', { invoiceId: invId, amount: 3000 })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'jcopy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: mismatched collected vs GL Job receivables
  r1.prepare('UPDATE jobInvoices SET collected=0 WHERE eventId=?').run(invId)
  await assert.rejects(backup(copy1), /Job receivables do not match/)

  // Tamper 2: wrong jobRole kind
  const copy2 = await restore(snap, join(dir, 'jcopy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare("UPDATE accounts SET kind='liability' WHERE entityId=? AND jobRole='receivable'").run(entityId)
  await assert.rejects(backup(copy2), /Job account roles/)

  // Tamper 3: pre-upgrade schema 14 database succeeds under startupBackup before schema 15 migration
  const copy3 = await restore(snap, join(dir, 'jcopy3'))
  for (const file of ['books.sqlite', 'sample.sqlite']) {
    const d = open(file, copy3)
    d.exec(`
      DROP TABLE jobInvoices; DROP TABLE jobMaterials; DROP TABLE jobEntries; DROP TABLE jobStatusLog; DROP TABLE jobTasks; DROP TABLE jobs;
      DROP INDEX jobRole; ALTER TABLE accounts DROP COLUMN jobRole;
      PRAGMA user_version = 14;
    `)
    if (file === 'books.sqlite') {
      d.prepare("DELETE FROM lines WHERE eventId IN (SELECT id FROM events WHERE type IN ('jobCost','jobBill','jobPay'))").run()
      d.prepare("DELETE FROM events WHERE type IN ('jobCost','jobBill','jobPay')").run()
      d.prepare("DELETE FROM accounts WHERE name LIKE 'Job %' OR name LIKE 'Applied job %' OR name LIKE 'Accrued job %'").run()
    }
  }
  const pre15Snap = await startupBackup(copy3)
  assert.ok(pre15Snap)
  await verify(pre15Snap)
})

test('warehouse holds, lot metadata, cycle counts, scrap and pre-16 startupBackup verify and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'WhRecoveryCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  const itemId = send('item', { sku: 'WH-1', name: 'Filter', supplier: 'Sup', qty: 10, min: 2, target: 8, pack: 1, cost: 400, price: 900 })
  const binId = state(db).bins[0].id
  send('bin', { binId, warehouse: 'Main', name: 'General', zone: 'A1', kind: 'picking' })
  send('lotMeta', { itemId, lot: 'L1', expiryDate: '2028-05-01', notes: 'Dry storage' })
  send('stockHold', { action: 'hold', itemId, binId, qty: 3, code: 'qc', reason: 'Inspect' })
  send('scrap', { itemId, binId, qty: 1, code: 'damaged', reason: 'Torn box' })
  const ccId = send('cycleCountCreate', { warehouse: 'Main', blind: false })
  const lineId = state(db).cycleCountLines.find(l => l.countId === ccId).id
  send('cycleCountEnter', { countId: ccId, lines: [{ lineId, countedQty: 8 }] })
  send('cycleCountPost', { countId: ccId, reason: 'Verified shelf' })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'whcopy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: release exceeds held qty
  r1.prepare("INSERT INTO stockHolds(entityId,itemId,binId,lot,serial,action,qty,code,reason,operator,created) VALUES(?,?,?,'','','release',5,'qc','Tamper','',?)")
    .run(entityId, itemId, binId, new Date().toISOString())
  await assert.rejects(backup(copy1), /hold release exceeds/)

  // Tamper 2: invalid lotMeta calendar date
  const copy2 = await restore(snap, join(dir, 'whcopy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare('UPDATE lotMeta SET expiryDate=? WHERE entityId=?').run('2026-02-30', entityId)
  await assert.rejects(backup(copy2), /calendar date/)

  // Tamper 3: pre-upgrade schema 15 database passes startupBackup before schema 16 migration
  const copy3 = await restore(snap, join(dir, 'whcopy3'))
  for (const file of ['books.sqlite', 'sample.sqlite']) {
    const d = open(file, copy3)
    d.exec(`
      DROP TABLE cycleCountLines; DROP TABLE cycleCounts; DROP TABLE lotMeta; DROP VIEW stockHeld; DROP TABLE stockHolds;
      ALTER TABLE bins DROP COLUMN kind; ALTER TABLE bins DROP COLUMN zone;
      PRAGMA user_version = 15;
    `)
  }
  const pre16Snap = await startupBackup(copy3)
  assert.ok(pre16Snap)
  await verify(pre16Snap)
})

test('sales credit, holds, price rules, RMAs and pre-17 startupBackup verify and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'SalesRecoveryCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  const itemId = send('item', { sku: 'SR-1', name: 'Valve', supplier: 'Sup', qty: 6, min: 1, target: 4, pack: 1, cost: 300, price: 800 })
  send('priceRule', { customer: 'Acme', itemId, minQty: 2, price: 700, startDate: '2025-01-01', endDate: '2035-12-31' })
  send('creditLimit', { customer: 'Acme', creditLimit: 1000, creditStop: false })
  const qId = send('estimate', { party: 'Acme', itemId, qty: 2, price: 700 })
  const soId = send('reserve', { eventId: qId })
  send('salesHold', { documentId: soId, action: 'release', reason: 'Cleared' })
  const shipId = send('ship', { eventId: soId, qty: 2 })
  const invId = send('invoice', { eventId: shipId })
  const rmaId = send('rmaCreate', { invoiceId: invId, reasonCode: 'defective', reason: 'Bad seal', lines: [{ eventId: invId, qty: 1, disposition: 'scrap' }] })
  send('rmaProcess', { rmaId, reason: 'Confirmed leak' })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'scopy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: duplicate release in salesHolds
  r1.prepare("INSERT INTO salesHolds(entityId,documentId,action,code,reason,operator,created) VALUES(?,?,'release','','Tamper','',?)")
    .run(entityId, soId, new Date().toISOString())
  await assert.rejects(backup(copy1), /hold or release sequence/)

  // Tamper 2: invalid priceLists date window
  const copy2 = await restore(snap, join(dir, 'scopy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare('UPDATE priceLists SET startDate=?, endDate=? WHERE entityId=?').run('2028-05-01', '2027-01-01', entityId)
  await assert.rejects(backup(copy2), /date window/)

  // Tamper 3: completed RMA missing scrap link
  const copy3 = await restore(snap, join(dir, 'scopy3'))
  const r3 = open('books.sqlite', copy3)
  r3.prepare('UPDATE rmaLines SET scrapEventId=NULL WHERE rmaId=?').run(rmaId)
  await assert.rejects(backup(copy3), /scrap adjustment/)

  // Tamper 4: pre-upgrade schema 16 database passes startupBackup before schema 17 migration
  const copy4 = await restore(snap, join(dir, 'scopy4'))
  for (const file of ['books.sqlite', 'sample.sqlite']) {
    const d = open(file, copy4)
    d.exec(`
      DROP TABLE rmaLines; DROP TABLE rmas; DROP TABLE priceLists; DROP TABLE salesHolds; DROP TABLE customerCredit;
      PRAGMA user_version = 16;
    `)
  }
  const pre17Snap = await startupBackup(copy4)
  assert.ok(pre17Snap)
  await verify(pre17Snap)
})

test('upgrade a pre-maintenance register, restore a service payment and reject damaged links or amounts',async t=>{
  const {dir,open}=workspace(t)
  const db=open('books.sqlite')
  const entityId=post(db,{type:'entity',name:'Practice'})
  const send=(type,fields)=>post(db,{type,entityId,postingDate:'2024-01-05',reason:'Inspection',...fields})
  const assetId=send('assetCreate',{name:'Van',code:'FA-V',cost:150000,lifeMonths:48})
  for (const d of [db,open('sample.sqlite')]) d.exec(`DROP TABLE freightSettlements; DROP TABLE landedCostLines; DROP TABLE landedCosts; DROP TABLE handlingUnitItems; DROP TABLE handlingUnits; DROP TABLE shipmentLines; DROP TABLE shipments;
    DROP VIEW timeStatus; DROP TABLE timeDecisions; DROP TABLE timeEntries; DROP TABLE employees;
    DROP TABLE paymentRunLines; DROP TABLE paymentRuns; DROP TABLE apCredits; DROP TABLE apHolds; DROP TABLE apVoucherLines; DROP INDEX apVoucherRef; DROP TABLE apVouchers; DROP VIEW serviceSchedule; DROP TABLE serviceLogs; DROP TABLE servicePlans; PRAGMA user_version=18`)
  await verify(await startupBackup(dir))
  init(db)
  send('modules',{enabled:['maintenance','finance']})
  send('account',{kind:'expense',name:'Repairs'})
  const eventId=send('servicePlan',{assetId,intervalDays:30,due:'2024-01-12'})
  const id=send('serviceDone',{eventId,expense:'Repairs',bank:'Cash',amount:2222,downtime:10})
  const restored=await restore(await backup(dir),join(dir,'restored'))
  const copy=open('books.sqlite',restored)
  assert.deepEqual(state(copy),state(db))
  copy.prepare('UPDATE lines SET debit=credit,credit=debit WHERE eventId=?').run(id)
  await assert.rejects(backup(restored),/Maintenance/)
  db.exec('DELETE FROM serviceLogs')
  await assert.rejects(backup(dir),/Maintenance/)
})

test('fixed assets, depreciation, recurring journals and pre-18 startupBackup verify and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'FinRecoveryCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  send('account', { kind: 'expense', name: 'Rent' })
  send('opening', { postingDate: '2025-01-01', reason: 'Start', lines: [{ account: 'Cash', debit: 200000 }, { account: 'Opening equity', credit: 200000 }] })
  const a1 = send('assetCreate', { code: 'FA-1', name: 'Van', acquiredDate: '2025-01-05', cost: 24000, salvage: 0, lifeMonths: 12, fundingAccount: 'Cash' })
  send('assetDepreciate', { period: '2025-01' })
  const tmpl = send('recurringSave', { name: 'Lease', frequency: 'monthly', nextDate: '2025-01-31', cashClass: 'operating', reason: 'Rent', lines: [{ account: 'Rent', debit: 1000 }, { account: 'Cash', credit: 1000 }] })
  send('recurringRun', { templateId: tmpl })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'fcopy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: mismatched fixed asset accumulated vs depreciation log
  r1.prepare('UPDATE fixedAssets SET accumulated=500 WHERE id=?').run(a1)
  await assert.rejects(backup(copy1), /accumulated depreciation/)

  // Tamper 2: invalid assetRole account kind
  const copy2 = await restore(snap, join(dir, 'fcopy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare("UPDATE accounts SET kind='liability' WHERE entityId=? AND assetRole='cost'").run(entityId)
  await assert.rejects(backup(copy2), /asset account roles/)

  // Tamper 3: pre-upgrade schema 17 database passes startupBackup before schema 18 migration
  const copy3 = await restore(snap, join(dir, 'fcopy3'))
  for (const file of ['books.sqlite', 'sample.sqlite']) {
    const d = open(file, copy3)
    d.exec(`
      DROP TABLE freightSettlements; DROP TABLE landedCostLines; DROP TABLE landedCosts; DROP TABLE handlingUnitItems; DROP TABLE handlingUnits; DROP TABLE shipmentLines; DROP TABLE shipments;
      DROP VIEW timeStatus; DROP TABLE timeDecisions; DROP TABLE timeEntries; DROP TABLE employees;
      DROP VIEW serviceSchedule; DROP TABLE serviceLogs; DROP TABLE servicePlans;
      DROP TABLE recurringRuns; DROP TABLE recurringTemplates; DROP TABLE assetDepreciations; DROP TABLE fixedAssets;
      DROP INDEX assetRole; ALTER TABLE accounts DROP COLUMN assetRole;
      PRAGMA user_version = 17;
    `)
    if (file === 'books.sqlite') {
      d.prepare("DELETE FROM lines WHERE eventId IN (SELECT id FROM events WHERE type IN ('assetCreate','assetDepreciate','assetDispose'))").run()
      d.prepare("DELETE FROM events WHERE type IN ('assetCreate','assetDepreciate','assetDispose')").run()
      d.prepare("DELETE FROM accounts WHERE name IN ('Fixed assets','Accumulated depreciation','Depreciation expense','Gain or loss on asset disposal')").run()
    }
  }
  const pre18Snap = await startupBackup(copy3)
  assert.ok(pre18Snap)
  await verify(pre18Snap)
})

test('accounts payable vouchers, holds, credits, payment runs and pre-20 startupBackup verify and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'ApRecoveryCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  send('account', { kind: 'expense', name: 'Utilities' })
  send('opening', { postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })
  const itemId = send('item', { sku: 'AP-1', name: 'Bolt', supplier: 'Sup', qty: 0, min: 1, target: 4, pack: 1, cost: 500, price: 900 })
  const orderId = send('order', { itemId, qty: 2 })
  send('receive', { orderId, qty: 2 })
  const billId = send('bill', { orderId, qty: 2, cost: 500, ref: 'REC-1' })
  const v1 = send('apVoucher', { supplier: 'Power', ref: 'P-1', description: 'Elec', lines: [{ account: 'Utilities', amount: 600 }] })
  send('apHold', { targetType: 'bill', targetId: billId, action: 'hold', code: 'qc', reason: 'Check' })
  send('apHold', { targetType: 'bill', targetId: billId, action: 'release', reason: 'OK' })
  send('apCredit', { targetType: 'voucher', targetId: v1, ref: 'CM-1', account: 'Utilities', amount: 100, reason: 'Adj' })
  const runId = send('apPaymentRun', { bankAccount: 'Cash', items: [{ targetType: 'bill', targetId: billId }, { targetType: 'voucher', targetId: v1 }] })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'apcopy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: corrupted voucher paid balance
  r1.prepare('UPDATE apVouchers SET paid=0 WHERE id=?').run(v1)
  await assert.rejects(backup(copy1), /Accounts payable journal|paid balance/)

  // Tamper 2: duplicate hold action in apHolds sequence
  const copy2 = await restore(snap, join(dir, 'apcopy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare("INSERT INTO apHolds(entityId,targetType,targetId,action,code,reason,operator,created) VALUES(?,'bill',?,'release','','Tamper','',?)")
    .run(entityId, billId, new Date().toISOString())
  await assert.rejects(backup(copy2), /hold or release sequence/)

  // Tamper 3: mismatched payment run total
  const copy3 = await restore(snap, join(dir, 'apcopy3'))
  const r3 = open('books.sqlite', copy3)
  r3.prepare('UPDATE paymentRuns SET totalAmount=totalAmount+1 WHERE id=?').run(runId)
  await assert.rejects(backup(copy3), /Payment run totals/)

  // Tamper 4: pre-upgrade schema 19 database passes startupBackup before schema 20 migration
  const copy4 = await restore(snap, join(dir, 'apcopy4'))
  for (const file of ['books.sqlite', 'sample.sqlite']) {
    const d = open(file, copy4)
    d.exec(`
      DROP TABLE freightSettlements; DROP TABLE landedCostLines; DROP TABLE landedCosts; DROP TABLE handlingUnitItems; DROP TABLE handlingUnits; DROP TABLE shipmentLines; DROP TABLE shipments;
      DROP VIEW timeStatus; DROP TABLE timeDecisions; DROP TABLE timeEntries; DROP TABLE employees;
      DROP TABLE paymentRunLines; DROP TABLE paymentRuns; DROP TABLE apCredits; DROP TABLE apHolds;
      DROP TABLE apVoucherLines; DROP INDEX apVoucherRef; DROP TABLE apVouchers;
      PRAGMA user_version = 19;
    `)
    if (file === 'books.sqlite') {
      d.prepare("DELETE FROM lines WHERE eventId IN (SELECT id FROM events WHERE type IN ('apVoucher','apVoucherPay','apVoucherVoid','apCredit'))").run()
      d.prepare("DELETE FROM events WHERE type IN ('apVoucher','apVoucherPay','apVoucherVoid','apCredit')").run()
    }
  }
  const pre20Snap = await startupBackup(copy4)
  assert.ok(pre20Snap)
  await verify(pre20Snap)
})

test('transportation shipments, handling units, landed costs and pre-22 startupBackup verify and catch tampering', async t => {
  const { dir, open } = workspace(t)
  open('sample.sqlite')
  const db = open('books.sqlite')
  const entityId = post(db, { type: 'entity', name: 'TmRecoveryCo' })
  const send = (type, fields) => post(db, { entityId, type, ...fields })
  send('opening', { postingDate: '2026-01-01', reason: 'Seed', lines: [{ account: 'Cash', debit: 200000 }, { account: 'Opening equity', credit: 200000 }] })
  const itemId = send('item', { sku: 'TM-1', name: 'Pump', supplier: 'Sup', qty: 0, min: 1, target: 10, pack: 1, cost: 1000, price: 2000, costing: 'average', postingDate: '2026-01-05' })
  const ord = send('order', { itemId, qty: 10, postingDate: '2026-01-10' })
  const rec = send('receive', { orderId: ord, qty: 10, postingDate: '2026-02-01' })
  const binId = db.prepare('SELECT id FROM bins WHERE entityId=? LIMIT 1').get(entityId).id
  const est = send('estimate', { party: 'Metro', itemId, qty: 4, price: 2000, postingDate: '2026-02-01' })
  const res = send('reserve', { eventId: est, postingDate: '2026-02-01', lines: [{ eventId: est, qty: 4, binId }] })
  const shpEv = send('ship', { eventId: res, postingDate: '2026-02-02', lines: [{ eventId: res, qty: 4 }] })
  const shpId = send('shipmentCreate', { carrier: 'FastCo', plannedShipDate: '2026-02-02', shipEventIds: [shpEv] })
  const slId = db.prepare('SELECT id FROM shipmentLines WHERE shipmentId=?').get(shpId).id
  send('shipmentPack', { shipmentId: shpId, packages: [{ huCode: 'HU-1', packagingType: 'pallet', tareWeight: 10, grossWeight: 60, items: [{ shipmentLineId: slId, qty: 4 }] }] })
  send('shipmentDispatch', { shipmentId: shpId, carrier: 'FastCo', tracking: 'T1', dispatchedDate: '2026-02-02' })
  send('shipmentDeliver', { shipmentId: shpId, deliveredDate: '2026-02-03', podSigner: 'A. Buyer' })
  const lcId = send('landedCost', { carrier: 'PortCo', ref: 'LC-9', costType: 'freight', basis: 'equal', totalAmount: 1000, postingDate: '2026-02-03', lines: [{ receiptEventId: rec }] })
  send('freightSettle', { landedCostId: lcId, mode: 'bank', bankAccount: 'Cash', amount: 1000, postingDate: '2026-02-04' })

  const snap = await backup(dir)
  const copy1 = await restore(snap, join(dir, 'tmcopy1'))
  const r1 = open('books.sqlite', copy1)
  assert.deepEqual(state(r1), state(db))

  // Tamper 1: corrupt shipment packageCount
  r1.prepare('UPDATE shipments SET packageCount=9 WHERE id=?').run(shpId)
  await assert.rejects(backup(copy1), /package count or gross weight/)

  // Tamper 2: corrupt landed cost settled balance
  const copy2 = await restore(snap, join(dir, 'tmcopy2'))
  const r2 = open('books.sqlite', copy2)
  r2.prepare('UPDATE landedCosts SET settled=0 WHERE id=?').run(lcId)
  await assert.rejects(backup(copy2), /clearing settlement balance|Freight & duty clearing/)

  // Tamper 3: pre-upgrade schema 21 database passes startupBackup before schema 22 migration
  const copy3 = await restore(snap, join(dir, 'tmcopy3'))
  for (const file of ['books.sqlite', 'sample.sqlite']) {
    const d = open(file, copy3)
    d.exec(`
      DROP TABLE freightSettlements; DROP TABLE landedCostLines; DROP TABLE landedCosts;
      DROP TABLE handlingUnitItems; DROP TABLE handlingUnits; DROP TABLE shipmentLines; DROP TABLE shipments;
      PRAGMA user_version = 21;
    `)
    if (file === 'books.sqlite') {
      d.prepare("DELETE FROM moves WHERE eventId IN (SELECT id FROM events WHERE type='landedCost')").run()
      d.prepare("DELETE FROM lines WHERE eventId IN (SELECT id FROM events WHERE type IN ('landedCost','freightSettle'))").run()
      d.prepare("DELETE FROM events WHERE type IN ('landedCost','freightSettle')").run()
    }
  }
  const pre22Snap = await startupBackup(copy3)
  assert.ok(pre22Snap)
  await verify(pre22Snap)
})
