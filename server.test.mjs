import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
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

function rawHttp(port, { method = 'GET', path, headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, method, path, headers }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }))
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

test('reverse-proxy HTTPS sets Secure cookies and HSTS, while non-loopback HTTP fails fast', { timeout: 10000 }, async t => {
  const blockedDir = mkdtempSync(join(tmpdir(), 'freerp-guard-'))
  t.after(() => rmSync(blockedDir, { recursive: true, force: true }))
  const guard = spawnSync(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, FREERP_HOME: blockedDir, FREERP_HOST: '0.0.0.0', PORT: '0' },
    encoding: 'utf8',
    windowsHide: true
  })
  assert.notEqual(guard.status, 0)
  assert.match(guard.stderr, /Refusing plain HTTP on non-loopback host/)

  const dir = mkdtempSync(join(tmpdir(), 'freerp-proxy-'))
  const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: {
      ...process.env,
      FREERP_HOME: dir,
      PORT: '0',
      FREERP_TRUST_PROXY: '1',
      FREERP_PUBLIC_ORIGIN: 'https://erp.example.com'
    },
    windowsHide: true
  })
  t.after(async () => {
    if (server.exitCode === null && server.kill()) await once(server, 'exit')
    rmSync(dir, { recursive: true, force: true })
  })
  const [output] = await once(server.stdout, 'data')
  const port = Number(output.toString().match(/http:\/\/127\.0\.0\.1:(\d+)\//)[1])
  const baseHeaders = {
    Host: 'erp.example.com',
    'X-Forwarded-Proto': 'https',
    Origin: 'https://erp.example.com',
    'X-freeRP': '1'
  }

  const badOrigin = await rawHttp(port, {
    path: '/api/v1/session',
    headers: { ...baseHeaders, Origin: 'https://evil.example' }
  })
  assert.equal(badOrigin.status, 403)

  const sesGet = await rawHttp(port, { path: '/api/v1/session', headers: baseHeaders })
  assert.equal(sesGet.status, 200)
  assert.match(sesGet.headers['strict-transport-security'], /max-age=31536000/)

  const setupRes = await rawHttp(port, {
    method: 'POST',
    path: '/api/v1/session',
    headers: { ...baseHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'setup',
      code: readFileSync(join(dir, 'setup-code.txt'), 'utf8').trim(),
      login: 'owner',
      password: randomUUID()
    })
  })
  assert.equal(setupRes.status, 200)
  const cookieHeader = String(setupRes.headers['set-cookie']?.[0] || '')
  assert.match(cookieHeader, /;\s*HttpOnly/)
  assert.match(cookieHeader, /;\s*Secure/)
})

test('WAL concurrency and owner-only /api/v1/rails endpoints enforce permissions and export NACHA', { timeout: 10000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-rails-srv-'))
  const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, FREERP_HOME: dir, PORT: '0' },
    windowsHide: true
  })
  t.after(async () => {
    if (server.exitCode === null && server.kill()) await once(server, 'exit')
    rmSync(dir, { recursive: true, force: true })
  })
  const [output] = await once(server.stdout, 'data')
  const url = output.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0] + 'api/v1/'
  const h = { 'X-freeRP': '1' }

  assert.equal((await fetch(url + 'rails/status', { headers: h })).status, 401)

  const ownerPass = randomUUID()
  const setup = await fetch(url + 'session', {
    method: 'POST',
    headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'setup',
      code: readFileSync(join(dir, 'setup-code.txt'), 'utf8').trim(),
      login: 'owner',
      password: ownerPass
    })
  })
  assert.equal(setup.status, 200)
  h.Cookie = setup.headers.get('set-cookie').split(';')[0]
  h['X-freeRP-Session'] = (await (await fetch(url + 'session', { headers: h })).json()).actor.nonce

  const postCmd = async cmd => {
    const cur = await fetch(url + 'books', { headers: h })
    const res = await fetch(url + 'books', {
      method: 'POST',
      headers: {
        ...h,
        'Content-Type': 'application/json',
        'If-Match': cur.headers.get('etag'),
        'Idempotency-Key': randomUUID()
      },
      body: JSON.stringify(cmd)
    })
    assert.equal(res.status, 201)
    return res.json()
  }

  await postCmd({ type: 'entity', name: 'WAL Co' })
  // Concurrent WAL reads while running backup
  const [r1, r2, bkp] = await Promise.all([
    fetch(url + 'books', { headers: h }),
    fetch(url + 'sample', { headers: h }),
    fetch(url + 'backup', { method: 'POST', headers: h })
  ])
  assert.equal(r1.status, 200)
  assert.equal(r2.status, 200)
  assert.equal(bkp.status, 201)
  await verify((await bkp.json()).folder)

  const today = new Date().toISOString().slice(0, 10)
  await postCmd({ type: 'opening', entityId: 1, postingDate: today, reason: 'Seed', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })
  await postCmd({ type: 'modules', entityId: 1, enabled: ['purchasing', 'finance'] })
  await postCmd({ type: 'apVoucher', entityId: 1, supplier: 'Acme Bolts', ref: 'INV-88', description: 'Shop supplies', postingDate: today, due: today, lines: [{ account: 'Travel & expenses', amount: 15000 }] })
  await postCmd({ type: 'apPaymentRun', entityId: 1, bankAccount: 'Cash', postingDate: today, ref: 'RUN-88', items: [{ targetType: 'voucher', targetId: 1, amount: 15000 }] })

  const cfgRes = await fetch(url + 'rails/config', {
    method: 'POST',
    headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      achOriginator: {
        companyName: 'WAL CO LLC',
        companyId: '112233445',
        bankName: 'Miami Bank',
        routingNumber: '021000021',
        accountNumber: '12345678'
      }
    })
  })
  assert.equal(cfgRes.status, 200)
  assert.equal((await cfgRes.json()).achOriginator.configured, true)

  const nachaRes = await fetch(url + 'rails/nacha', {
    method: 'POST',
    headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'books',
      entityId: 1,
      runId: 1,
      recipients: { 'Acme Bolts': { routingNumber: '121000358', accountNumber: '98765432', accountType: 'checking' } }
    })
  })
  assert.equal(nachaRes.status, 200)
  const nacha = await nachaRes.json()
  assert.equal(nacha.entryCount, 1)
  assert.equal(nacha.totalCents, 15000)
  const nachaLines = nacha.content.trimEnd().split('\n')
  assert.equal(nachaLines.length % 10, 0)
  for (const line of nachaLines) assert.equal(line.length, 94)

  // Staff role must be rejected from /api/v1/rails/*
  const invRes = await fetch(url + 'session', {
    method: 'POST',
    headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'invite', login: 'clerk1', role: 'bookkeeper', entityId: 1, department: 'AP' })
  })
  const { temporary } = await invRes.json()
  const clerkRes = await fetch(url + 'session', {
    method: 'POST',
    headers: { 'X-freeRP': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'login', login: 'clerk1', password: temporary })
  })
  assert.equal(clerkRes.status, 200)
  const ch = { 'X-freeRP': '1', Cookie: clerkRes.headers.get('set-cookie').split(';')[0] }
  ch['X-freeRP-Session'] = (await (await fetch(url + 'session', { headers: ch })).json()).actor.nonce
  const newClerkPass = randomUUID()
  await fetch(url + 'session', {
    method: 'POST',
    headers: { ...ch, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'password', previous: temporary, password: newClerkPass })
  })
  const clerkHeaders = { ...h } // reuse below
  void clerkHeaders
  const clerkLogin2 = await fetch(url + 'session', {
    method: 'POST',
    headers: { 'X-freeRP': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'login', login: 'clerk1', password: newClerkPass })
  })
  const c2 = { 'X-freeRP': '1', Cookie: clerkLogin2.headers.get('set-cookie').split(';')[0] }
  c2['X-freeRP-Session'] = (await (await fetch(url + 'session', { headers: c2 })).json()).actor.nonce
  assert.equal((await fetch(url + 'rails/status', { headers: c2 })).status, 403)
  assert.equal((await fetch(url + 'rails/config', {
    method: 'POST',
    headers: { ...c2, 'Content-Type': 'application/json' },
    body: JSON.stringify({ stripeApiKey: 'sk_test_x' })
  })).status, 403)

  // Email endpoints enforce owner-only access and match sample/books records
  assert.equal((await fetch(url + 'email/status', { headers: c2 })).status, 403)
  assert.equal((await fetch(url + 'email/parse', {
    method: 'POST',
    headers: { ...c2, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'sample', entityId: 1, rawEmails: ['Subject: hi\n\nbody'] })
  })).status, 403)

  const emCfg = await fetch(url + 'email/config', {
    method: 'POST',
    headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({ host: 'imap.example.com', port: 993, user: 'ops@atlas.local', password: 'app-pass-9876', mailbox: 'INBOX' })
  })
  const emCfgBody = await emCfg.json()
  assert.equal(emCfg.status, 200, JSON.stringify(emCfgBody))
  assert.equal(emCfgBody.passwordHint, '9876')

  const parseRes = await fetch(url + 'email/parse', {
    method: 'POST',
    headers: { ...h, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'sample',
      entityId: 1,
      rawEmails: ['From: vendor@northline.example\r\nSubject: CPL-12 shipment\r\n\r\n7 units of CPL-12 ship Monday.']
    })
  })
  assert.equal(parseRes.status, 200)
  const parsed = await parseRes.json()
  assert.equal(parsed.emails[0].matched, true)
  assert.equal(parsed.emails[0].matchedRefs.includes('SKU: CPL-12'), true)
})
