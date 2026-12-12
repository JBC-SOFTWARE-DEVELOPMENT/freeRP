import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { init, post, state } from './ledger.mjs'
import { seed } from './sample.mjs'

test('company modules apply to posting, preserve history and can be re-enabled', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  seed(db)
  const before = state(db)
  const entityId = before.entities[0].id
  const set = enabled => post(db, { entityId, type:'modules', enabled })
  const other = post(db, { type:'entity', name:'Branch' })
  post(db, { type:'modules', entityId:other, enabled:['sales'] })
  for (const invalid of [null, 'jobs', ['jobs','jobs'], ['unknown'], [['sales']]]) assert.throws(() => set(invalid))
  set([])
  for (const type of ['order','receive','bill','pay','sale','issue']) {
    assert.throws(() => post(db, { type, entityId }), /workflow is off/)
  }
  const after = state(db)
  assert.deepEqual(after.events, before.events)
  assert.deepEqual(after.lines, before.lines)
  assert.deepEqual(after.moduleChanges.at(-1).enabled, [])
  set(['sales'])
  post(db, { type:'sale', entityId, qty:1, itemId:before.items[0].id, party:'Buyer' })
  assert.equal(state(db).events.length, before.events.length + 1)
  assert.throws(() => post(db, { type:'issue', entityId }), /workflow is off/)
})
