import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { seed } from './sample.mjs'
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
