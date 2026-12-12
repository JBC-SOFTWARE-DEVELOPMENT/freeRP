import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { verify } from './recovery.mjs'

test('isolated books, local request checks and stale write protection', { timeout: 10000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-test-'))
  const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, FREERP_HOME: dir, PORT: '0' }, windowsHide: true
  })
  t.after(async () => {
    if (server.exitCode === null && server.kill()) await once(server, 'exit')
    rmSync(dir, { recursive: true, force: true })
  })
  const [output] = await once(server.stdout, 'data')
  const url = output.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0] + 'api/v1/'
  const headers = { 'X-freeRP': '1' }
  assert.equal((await fetch(url + 'books')).status, 403)
  assert.equal((await fetch(url + 'books', { headers: { ...headers, Origin: 'https://example.org' } })).status, 403)
  const books = await fetch(url + 'books', { headers })
  assert.deepEqual((await books.json()).entities, [])
  const request = { method: 'POST', body: JSON.stringify({ type: 'entity', name: 'Pilot' }),
    headers: { ...headers, 'Content-Type': 'application/json', 'If-Match': books.headers.get('etag') } }
  assert.equal((await fetch(url + 'books', request)).status, 201)
  assert.equal((await fetch(url + 'books', request)).status, 409)
  const sample = await (await fetch(url + 'sample', { headers })).json()
  assert.deepEqual(sample.entities.map(c => c.name), ['Atlas Supply'])
  assert.equal(sample.items.find(i => i.sku === 'CPL-12').suggested, 7)
  const current = await fetch(url + 'books', { headers })
  request.headers['If-Match'] = current.headers.get('etag')
  request.body = JSON.stringify({ type:'modules', entityId:1, enabled:[] })
  assert.equal((await fetch(url + 'books', request)).status, 201)
  assert.equal((await fetch(url + 'books', request)).status, 409)
  assert.equal((await fetch(url + 'backup', { method:'POST' })).status, 403)
  const snapshot = await fetch(url + 'backup', { method:'POST', headers })
  assert.equal(snapshot.status, 201)
  await verify((await snapshot.json()).folder)
})
