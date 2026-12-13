import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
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
  assert.equal((await fetch(url+'books',{headers})).status,401)
  const setup=await fetch(url+'session',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({type:'setup',code:readFileSync(join(dir,'setup-code.txt'),'utf8'),login:'owner',password:randomUUID()})})
  assert.equal(setup.status,200)
  headers.Cookie=setup.headers.get('set-cookie').split(';')[0]
  headers['X-freeRP-Session']=(await (await fetch(url+'session',{headers})).json()).actor.nonce
  const books = await fetch(url + 'books', { headers })
  assert.deepEqual((await books.json()).entities, [])
  const request = { method: 'POST', body: JSON.stringify({ type: 'entity', name: 'Pilot' }),
    headers: { ...headers, 'Idempotency-Key':randomUUID(), 'Content-Type': 'application/json', 'If-Match': books.headers.get('etag') } }
  assert.equal((await fetch(url + 'books', request)).status, 201)
  assert.equal((await fetch(url + 'books', request)).status, 201)
  request.headers['Idempotency-Key']=randomUUID()
  assert.equal((await fetch(url + 'books', request)).status, 409)
  const sample = await (await fetch(url + 'sample', { headers })).json()
  assert.deepEqual(sample.entities.map(c => c.name), ['Atlas Supply'])
  assert.equal(sample.items.find(i => i.sku === 'CPL-12').suggested, 7)
  const postBooks = async fields=>{
    const response=await fetch(url+'books',{headers})
    return fetch(url+'books',{method:'POST',headers:{...request.headers,'Idempotency-Key':randomUUID(),'If-Match':response.headers.get('etag')},
      body:JSON.stringify({entityId:1,reason:'Test close',...fields})})
  }
  const entry={type:'opening',postingDate:'2024-12-31',lines:[{account:'Cash',debit:500},{account:'Opening equity',credit:500}]}
  assert.equal((await postBooks(entry)).status,201)
  assert.equal((await postBooks({type:'close',through:'2024-12-31'})).status,201)
  const rejected=await postBooks(entry)
  assert.equal(rejected.status,400)
  assert.match(await rejected.json(),/closed/)
  const current = await fetch(url + 'books', { headers })
  request.headers['If-Match'] = current.headers.get('etag')
  request.body = JSON.stringify({ type:'modules', entityId:1, enabled:[] })
  assert.equal((await fetch(url + 'books', request)).status, 201)
  request.headers['Idempotency-Key']=randomUUID()
  assert.equal((await fetch(url + 'books', request)).status, 409)
  assert.equal((await fetch(url + 'backup', { method:'POST' })).status, 403)
  const snapshot = await fetch(url + 'backup', { method:'POST', headers })
  assert.equal(snapshot.status, 201)
  await verify((await snapshot.json()).folder)
})
