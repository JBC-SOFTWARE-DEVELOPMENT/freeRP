import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  decorateProfiles, keyInfo, readAiKey, runAiChat, saveAiKey, testAiProfile, validateAiUrl, verifyAssistant
} from './assistant.mjs'
import { init, post, state } from './ledger.mjs'
import { buildErpContext } from './web/assistant.js'

function setupDb(t) {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-ai-'))
  const db = new DatabaseSync(join(dir, 'books.sqlite'))
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  init(db)
  const entityId = post(db, { type: 'entity', name: 'Nova Parts' })
  return { dir, db, entityId }
}

test('validateAiUrl enforces localhost and HTTPS security boundaries', () => {
  assert.equal(validateAiUrl('http://127.0.0.1:11434/v1/', false).url, 'http://127.0.0.1:11434/v1')
  assert.equal(validateAiUrl('http://localhost:1234/v1', false).isLocal, true)
  assert.equal(validateAiUrl('http://[::1]:8080/v1', false).isLocal, true)

  assert.throws(() => validateAiUrl('https://api.openai.com/v1', false), /Allow external HTTPS/)
  assert.throws(() => validateAiUrl('http://api.openai.com/v1', true), /must use https:\/\//)
  assert.equal(validateAiUrl('https://api.openai.com/v1', true).isLocal, false)

  assert.throws(() => validateAiUrl('https://169.254.169.254/latest', true), /Blocked internal/)
  assert.throws(() => validateAiUrl('http://0.0.0.0:8080/v1', true), /Blocked internal/)
  assert.throws(() => validateAiUrl('http://[fe80::1]/v1', true), /Blocked internal/)
  assert.throws(() => validateAiUrl('https://user:pass@api.openai.com/v1', true), /embed credentials/)
  assert.throws(() => validateAiUrl('https://api.openai.com/v1?api_key=secret123', true), /query string/)
})

test('buildErpContext includes selected ERP scope and strictly excludes HR, users, teamLog, and keys', () => {
  const sampleData = {
    entities: [{ id: 1, name: 'Nova Parts' }],
    items: [
      { id: 10, entityId: 1, sku: 'PUMP-9', name: 'Centrifugal Pump', supplier: 'Apex Supply', qty: 1, available: 1, min: 5, target: 20, onOrder: 0, suggested: 19, cost: 4500, value: 4500, leadDays: 7 }
    ],
    orders: [{ id: 1, entityId: 1, itemId: 10, open: 2, received: 0, unbilled: 0, cost: 4500, supplier: 'Apex Supply' }],
    bills: [],
    arInvoices: [{ id: 1, entityId: 1, invoiceNo: 'INV-101', customer: 'City Water', dueDate: '2026-01-10', balance: 12000, status: 'sent' }],
    events: [{ id: 5, entityId: 1, type: 'opening' }],
    accounts: [{ id: 1, entityId: 1, name: 'Cash', kind: 'bank' }],
    lines: [{ eventId: 5, account: 'Cash', debit: 50000, credit: 0 }],
    debtFacilities: [],
    cashForecastItems: [],
    people: { profiles: [{ name: 'Secret Employee', rate: 9500, tin: '999-00-1111' }] },
    users: [{ id: 1, login: 'owner', salt: 'secretsalt' }],
    teamLog: [{ action: 'sensitive-team-entry' }]
  }

  const ctx = buildErpContext(sampleData, 1, ['inventory', 'purchasing', 'sales', 'finance'])
  const raw = JSON.stringify(ctx)
  assert.match(raw, /PUMP-9/)
  assert.match(raw, /INV-101/)
  assert.equal(ctx.finance.totalCashCents, 50000)
  assert.doesNotMatch(raw, /Secret Employee|999-00-1111|secretsalt|sensitive-team-entry/)
  assert.equal('people' in ctx, false)
  assert.equal('users' in ctx, false)
  assert.equal('teamLog' in ctx, false)
})

test('API keys live exclusively in ai-keys.json and are redacted in decorated profiles and SQLite', t => {
  const { dir, db, entityId } = setupDb(t)
  const profileId = post(db, {
    entityId,
    type: 'aiProfileSave',
    name: 'Local Ollama',
    provider: 'ollama',
    protocol: 'openai_compat',
    endpointUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.2'
  })

  const saved = saveAiKey(dir, profileId, 'sk-super-secret-value-9876')
  assert.deepEqual(saved, { hasKey: true, keyHint: '9876' })
  assert.equal(readAiKey(dir, profileId).apiKey, 'sk-super-secret-value-9876')
  assert.deepEqual(keyInfo(dir, profileId), { hasKey: true, keyHint: '9876' })

  const decorated = decorateProfiles(state(db).aiProfiles, dir)
  assert.equal(decorated[0].hasKey, true)
  assert.equal(decorated[0].keyHint, '9876')
  assert.equal('apiKey' in decorated[0], false)
  assert.doesNotMatch(JSON.stringify(state(db)), /sk-super-secret-value-9876/)
  assert.match(readFileSync(join(dir, 'ai-keys.json'), 'utf8'), /sk-super-secret-value-9876/)

  const cleared = saveAiKey(dir, profileId, '')
  assert.deepEqual(cleared, { hasKey: false, keyHint: '' })
  assert.equal(readAiKey(dir, profileId), null)
})

test('live local HTTP mock verifies openai_compat, anthropic, and gemini transports, audit runs, and clean delete', async t => {
  const { dir, db, entityId } = setupDb(t)
  const seen = []
  const srv = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    seen.push({ url: req.url, headers: req.headers, body: JSON.parse(body) })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url === '/openai/v1/chat/completions') {
      return res.end(JSON.stringify({ choices: [{ message: { content: 'OpenAI-compat OK: Reorder 19 PUMP-9 units.' } }] }))
    }
    if (req.url === '/anthropic/v1/messages') {
      return res.end(JSON.stringify({ content: [{ type: 'text', text: 'Anthropic OK: Cash coverage sufficient.' }] }))
    }
    if (req.url === '/gemini/v1beta/models/gemini-2.5-flash:generateContent') {
      return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini OK: Ready for month close.' }] } }] }))
    }
    res.writeHead(404).end('Unknown mock route')
  })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => srv.close())
  const baseUrl = 'http://127.0.0.1:' + srv.address().port

  const openaiId = post(db, {
    entityId, type: 'aiProfileSave', name: 'OpenAI Mock', provider: 'openai', protocol: 'openai_compat',
    endpointUrl: baseUrl + '/openai/v1', model: 'gpt-4o-mini', systemPrompt: 'Keep answers under 3 bullets.'
  })
  const anthId = post(db, {
    entityId, type: 'aiProfileSave', name: 'Claude Mock', provider: 'anthropic', protocol: 'anthropic',
    endpointUrl: baseUrl + '/anthropic/v1', model: 'claude-3-5-sonnet-latest'
  })
  const gemId = post(db, {
    entityId, type: 'aiProfileSave', name: 'Gemini Mock', provider: 'gemini', protocol: 'gemini',
    endpointUrl: baseUrl + '/gemini/v1beta', model: 'gemini-2.5-flash'
  })

  saveAiKey(dir, openaiId, 'tok-openai-1111')
  saveAiKey(dir, anthId, 'tok-anth-2222')
  saveAiKey(dir, gemId, 'tok-gem-3333')

  const testOut = await testAiProfile(db, dir, { login: 'owner' }, entityId, openaiId)
  assert.equal(testOut.ok, true)
  assert.match(testOut.note, /OpenAI-compat OK/)

  const r1 = await runAiChat(db, dir, { login: 'owner' }, {
    entityId, profileId: openaiId, taskType: 'reorder-plan', prompt: 'What should I reorder?',
    scopes: ['inventory'], context: { company: 'Nova Parts', people: [{ tin: 'LEAK-TIN' }], items: [{ sku: 'PUMP-9' }] }
  })
  const r2 = await runAiChat(db, dir, { login: 'owner' }, {
    entityId, profileId: anthId, taskType: 'ops-brief', prompt: 'Check cash posture',
    scopes: ['finance'], context: { company: 'Nova Parts' }
  })
  const r3 = await runAiChat(db, dir, { login: 'owner' }, {
    entityId, profileId: gemId, taskType: 'close-check', prompt: 'Ready for close?',
    scopes: ['finance'], context: { company: 'Nova Parts' }
  })

  assert.match(r1.response, /Reorder 19 PUMP-9/)
  assert.match(r2.response, /Cash coverage/)
  assert.match(r3.response, /Ready for month close/)

  // Verify protocol headers and redaction of forbidden context keys in actual wire payloads
  const openaiCall = seen.find(s => s.url === '/openai/v1/chat/completions' && s.body.messages.some(m => m.content.includes('What should I reorder?')))
  assert.equal(openaiCall.headers.authorization, 'Bearer tok-openai-1111')
  assert.doesNotMatch(JSON.stringify(openaiCall.body), /LEAK-TIN/)
  assert.equal(seen.find(s => s.url === '/anthropic/v1/messages').headers['x-api-key'], 'tok-anth-2222')
  assert.equal(seen.find(s => s.url === '/gemini/v1beta/models/gemini-2.5-flash:generateContent').headers['x-goog-api-key'], 'tok-gem-3333')

  // Removing default provider promotes next provider and keeps audit runs with NULL profileId
  post(db, { entityId, type: 'aiProfileDelete', profileId: openaiId })
  const st = state(db)
  assert.equal(st.aiProfiles.length, 2)
  assert.equal(st.aiProfiles[0].isDefault, 1)
  assert.equal(st.aiRuns.length, 3)
  assert.equal(st.aiRuns.find(r => r.id === r1.id).profileId, null)
  assert.doesNotMatch(JSON.stringify(st), /tok-openai-1111|tok-anth-2222|tok-gem-3333/)
})

test('module gating and verifyAssistant catch invalid state', t => {
  const { db, entityId } = setupDb(t)
  post(db, { entityId, type: 'modules', enabled: ['purchasing'] })
  assert.throws(() => post(db, {
    entityId, type: 'aiProfileSave', name: 'Blocked AI', provider: 'ollama', protocol: 'openai_compat',
    endpointUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2'
  }), /Turn on|Company setup|disabled/i)

  post(db, { entityId, type: 'modules', enabled: ['purchasing', 'assistant'] })
  const id = post(db, {
    entityId, type: 'aiProfileSave', name: 'Enabled AI', provider: 'ollama', protocol: 'openai_compat',
    endpointUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.2'
  })
  verifyAssistant(db)

  db.prepare("UPDATE aiProfiles SET endpointUrl='https://169.254.169.254/v1', allowExternal=1 WHERE id=?").run(id)
  assert.throws(() => verifyAssistant(db), /Blocked internal/)
})
