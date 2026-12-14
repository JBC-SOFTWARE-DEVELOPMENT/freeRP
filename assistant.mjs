import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, integer, text } from './validation.mjs'

export const assistantSchemaVersion = 29
export const assistantTypes = ['aiProfileSave', 'aiProfileDelete']

const validProtocols = ['openai_compat', 'anthropic', 'gemini']
const forbiddenContextKeys = /^(people|users|teamlog|tin|ssn|taxid|password|passphrase|apikey|secret|setupcode|recovery|token)$/i

function longText(value, field, required = true, max = 4000) {
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value),
    `Use up to ${max} safe characters for ${field}.`)
  const trimmed = value.trim()
  check(!required || trimmed.length > 0, `Enter a value for ${field}.`)
  return trimmed
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || /^127\.(?:[0-9]{1,3}\.){2}[0-9]{1,3}$/.test(h)
}

function isBlockedInternalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || h === '0.0.0.0' || h === '::' || h === 'metadata.google.internal') return true
  if (h.startsWith('169.254.') || h.startsWith('::ffff:169.254.')) return true
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true
  return false
}

export function validateAiUrl(rawUrl, allowExternal = false) {
  const value = text(rawUrl, 'endpoint URL')
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    check(false, 'Enter a valid http:// or https:// endpoint URL.')
  }
  check(['http:', 'https:'].includes(parsed.protocol), 'Endpoint URL must start with http:// or https://.')
  check(!parsed.username && !parsed.password, 'Do not embed credentials inside the endpoint URL.')
  check(!/[?&](key|api_key|token|secret)=/i.test(parsed.search), 'Do not place API keys in the endpoint URL query string.')
  check(!isBlockedInternalHost(parsed.hostname), 'Blocked internal metadata or link-local endpoint address.')
  const isLocal = isLoopbackHost(parsed.hostname)
  if (!isLocal) {
    check(Boolean(allowExternal), 'External AI endpoints require enabling "Allow external HTTPS endpoint".')
    check(parsed.protocol === 'https:', 'External AI endpoints must use https://.')
  }
  return { url: parsed.toString().replace(/\/+$/, ''), isLocal }
}

function keysFile(dir) {
  return join(dir, 'ai-keys.json')
}

function loadKeysMap(dir) {
  if (!dir) return {}
  const file = keysFile(dir)
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeKeysMap(dir, map) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = keysFile(dir) + '.tmp'
  writeFileSync(tmp, JSON.stringify(map, null, 2), { mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch { /* ignore on filesystems without POSIX modes */ }
  renameSync(tmp, keysFile(dir))
}

export function readAiKey(dir, profileId) {
  const entry = loadKeysMap(dir)[String(profileId)]
  if (!entry || typeof entry.apiKey !== 'string' || !entry.apiKey) return null
  return entry
}

export function keyInfo(dir, profileId) {
  const entry = readAiKey(dir, profileId)
  return {
    hasKey: Boolean(entry),
    keyHint: entry?.keyHint ?? ''
  }
}

export function saveAiKey(dir, profileId, apiKey) {
  check(Boolean(dir), 'Key storage folder is not configured.')
  const id = integer(Number(profileId), 'provider')
  const map = loadKeysMap(dir)
  const raw = apiKey == null ? '' : longText(String(apiKey), 'API key', false, 512)
  if (!raw) {
    delete map[String(id)]
    writeKeysMap(dir, map)
    return { hasKey: false, keyHint: '' }
  }
  const keyHint = raw.length >= 4 ? raw.slice(-4) : '••••'
  map[String(id)] = { apiKey: raw, keyHint, updated: new Date().toISOString() }
  writeKeysMap(dir, map)
  return { hasKey: true, keyHint }
}

export function decorateProfiles(profiles, dir) {
  return (profiles ?? []).map(p => ({ ...p, ...keyInfo(dir, p.id) }))
}

export function initAssistant(db) {
  db.exec(`
    CREATE TABLE aiProfiles (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      name TEXT NOT NULL COLLATE NOCASE,
      provider TEXT NOT NULL,
      protocol TEXT NOT NULL CHECK(protocol IN ('openai_compat','anthropic','gemini')),
      endpointUrl TEXT NOT NULL,
      model TEXT NOT NULL,
      temperaturePct INTEGER NOT NULL DEFAULT 20 CHECK(temperaturePct BETWEEN 0 AND 200),
      maxTokens INTEGER NOT NULL DEFAULT 1200 CHECK(maxTokens BETWEEN 64 AND 32000),
      systemPrompt TEXT NOT NULL DEFAULT '',
      allowExternal INTEGER NOT NULL DEFAULT 0 CHECK(allowExternal IN (0,1)),
      isDefault INTEGER NOT NULL DEFAULT 0 CHECK(isDefault IN (0,1)),
      lastTestOk INTEGER NOT NULL DEFAULT 0 CHECK(lastTestOk IN (0,1)),
      lastTestNote TEXT NOT NULL DEFAULT '',
      lastTested TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, name)
    ) STRICT;
    CREATE TABLE aiRuns (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      profileId INTEGER REFERENCES aiProfiles ON DELETE SET NULL,
      providerName TEXT NOT NULL,
      model TEXT NOT NULL,
      taskType TEXT NOT NULL,
      scopesJson TEXT NOT NULL DEFAULT '[]',
      prompt TEXT NOT NULL,
      response TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('ok','error')),
      latencyMs INTEGER NOT NULL DEFAULT 0 CHECK(latencyMs >= 0),
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 29;
  `)
}

export function assistantState(db) {
  return {
    aiProfiles: db.prepare('SELECT * FROM aiProfiles ORDER BY isDefault DESC, id').all(),
    aiRuns: db.prepare('SELECT * FROM aiRuns ORDER BY id DESC LIMIT 200').all()
  }
}

export function verifyAssistant(db, version = assistantSchemaVersion) {
  if (version < assistantSchemaVersion) return
  for (const p of db.prepare('SELECT * FROM aiProfiles').all()) {
    if (!validProtocols.includes(p.protocol)) throw new Error('Invalid AI provider protocol stored in database.')
    validateAiUrl(p.endpointUrl, Boolean(p.allowExternal))
    if (p.temperaturePct < 0 || p.temperaturePct > 200 || p.maxTokens < 64 || p.maxTokens > 32000) {
      throw new Error('AI provider generation limits are out of range.')
    }
  }
  for (const r of db.prepare('SELECT * FROM aiRuns').all()) {
    if (!['ok', 'error'].includes(r.status)) throw new Error('Invalid AI run status stored in database.')
    const parsed = JSON.parse(r.scopesJson)
    if (!Array.isArray(parsed)) throw new Error('Invalid AI run scope metadata stored in database.')
  }
}

export function assistant(db, cmd) {
  const { type, entityId } = cmd
  const created = new Date().toISOString()

  if (type === 'aiProfileSave') {
    const name = text(cmd.name, 'provider name')
    const provider = text(cmd.provider ?? 'custom', 'provider')
    const protocol = cmd.protocol
    check(validProtocols.includes(protocol), 'Choose openai_compat, anthropic or gemini protocol.')
    const allowExternal = cmd.allowExternal ? 1 : 0
    const { url } = validateAiUrl(cmd.endpointUrl, Boolean(allowExternal))
    const model = text(cmd.model, 'model')
    const temperaturePct = integer(cmd.temperaturePct ?? 20, 'temperature (x100)', 0, 200)
    const maxTokens = integer(cmd.maxTokens ?? 1200, 'max tokens', 64, 32000)
    const systemPrompt = longText(cmd.systemPrompt ?? '', 'system prompt', false, 2000)
    let isDefault = cmd.isDefault ? 1 : 0

    if (cmd.profileId != null && cmd.profileId !== '') {
      const profileId = integer(Number(cmd.profileId), 'provider')
      const existing = db.prepare('SELECT * FROM aiProfiles WHERE id=? AND entityId=?').get(profileId, entityId)
      check(existing, 'Unknown AI provider for this company.')
      if (isDefault) db.prepare('UPDATE aiProfiles SET isDefault=0 WHERE entityId=?').run(entityId)
      const changedTarget = existing.endpointUrl !== url || existing.model !== model || existing.protocol !== protocol
      db.prepare(`UPDATE aiProfiles
        SET name=?,provider=?,protocol=?,endpointUrl=?,model=?,temperaturePct=?,maxTokens=?,systemPrompt=?,
            allowExternal=?,isDefault=?,lastTestOk=?,lastTestNote=?
        WHERE id=?`)
        .run(
          name, provider, protocol, url, model, temperaturePct, maxTokens, systemPrompt,
          allowExternal, isDefault,
          changedTarget ? 0 : existing.lastTestOk,
          changedTarget ? 'Configuration changed — re-test recommended' : existing.lastTestNote,
          profileId
        )
      return profileId
    }

    const existingCount = db.prepare('SELECT count(*) AS n FROM aiProfiles WHERE entityId=?').get(entityId).n
    if (existingCount === 0) isDefault = 1
    if (isDefault) db.prepare('UPDATE aiProfiles SET isDefault=0 WHERE entityId=?').run(entityId)
    return db.prepare(`INSERT INTO aiProfiles(
        entityId,name,provider,protocol,endpointUrl,model,temperaturePct,maxTokens,systemPrompt,allowExternal,isDefault,operator,created
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, name, provider, protocol, url, model, temperaturePct, maxTokens, systemPrompt, allowExternal, isDefault, created)
      .lastInsertRowid
  }

  if (type === 'aiProfileDelete') {
    const profileId = integer(Number(cmd.profileId), 'provider')
    const existing = db.prepare('SELECT * FROM aiProfiles WHERE id=? AND entityId=?').get(profileId, entityId)
    check(existing, 'Unknown AI provider for this company.')
    db.prepare('UPDATE aiRuns SET profileId=NULL WHERE profileId=?').run(profileId)
    db.prepare('DELETE FROM aiProfiles WHERE id=?').run(profileId)
    if (existing.isDefault) {
      const next = db.prepare('SELECT id FROM aiProfiles WHERE entityId=? ORDER BY id LIMIT 1').get(entityId)
      if (next) db.prepare('UPDATE aiProfiles SET isDefault=1 WHERE id=?').run(next.id)
    }
    return profileId
  }

  check(false, 'Unknown AI assistant command.')
}

function redactErrorText(msg, apiKey) {
  let s = String(msg || 'AI provider request failed.')
  if (apiKey && apiKey.length >= 4) s = s.split(apiKey).join('[redacted]')
  return s.slice(0, 320)
}

export async function invokeAiProvider(profile, apiKey, messages, { fetchImpl = fetch, timeoutMs = 45000 } = {}) {
  const { url } = validateAiUrl(profile.endpointUrl, Boolean(profile.allowExternal))
  const protocol = profile.protocol
  check(validProtocols.includes(protocol), 'Unsupported AI protocol.')

  let targetUrl = url
  const headers = { 'Content-Type': 'application/json' }
  let payload

  const systemMsg = messages.find(m => m.role === 'system')?.content ?? ''
  const chatMsgs = messages.filter(m => m.role !== 'system')

  if (protocol === 'openai_compat') {
    targetUrl = url.endsWith('/chat/completions') ? url : url + '/chat/completions'
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey
    payload = {
      model: profile.model,
      messages,
      temperature: Number((profile.temperaturePct / 100).toFixed(2)),
      max_tokens: profile.maxTokens
    }
  } else if (protocol === 'anthropic') {
    targetUrl = url.endsWith('/messages') ? url : url + '/messages'
    if (apiKey) headers['x-api-key'] = apiKey
    headers['anthropic-version'] = '2023-06-01'
    payload = {
      model: profile.model,
      max_tokens: profile.maxTokens,
      temperature: Math.min(1, Number((profile.temperaturePct / 100).toFixed(2))),
      ...(systemMsg ? { system: systemMsg } : {}),
      messages: chatMsgs.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))
    }
  } else {
    targetUrl = url.includes(':generateContent') ? url : `${url}/models/${encodeURIComponent(profile.model)}:generateContent`
    if (apiKey) headers['x-goog-api-key'] = apiKey
    payload = {
      ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg }] } } : {}),
      contents: chatMsgs.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      })),
      generationConfig: {
        temperature: Number((profile.temperaturePct / 100).toFixed(2)),
        maxOutputTokens: profile.maxTokens
      }
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  let response
  try {
    response = await fetchImpl(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    })
  } catch (err) {
    throw Object.assign(new Error(redactErrorText(err?.name === 'AbortError' ? 'AI provider request timed out.' : err?.message, apiKey)), { status: 502 })
  } finally {
    clearTimeout(timer)
  }

  const latencyMs = Math.max(0, Date.now() - started)
  const rawBody = await response.text()
  let json = null
  try { json = JSON.parse(rawBody) } catch { /* plain text error */ }

  if (!response.ok) {
    const errMsg = json?.error?.message || json?.message || rawBody || `HTTP ${response.status}`
    throw Object.assign(new Error(`Provider returned HTTP ${response.status}: ${redactErrorText(errMsg, apiKey)}`), { status: 400 })
  }

  let textOut = ''
  if (protocol === 'openai_compat') {
    const content = json?.choices?.[0]?.message?.content
    textOut = Array.isArray(content) ? content.map(c => c?.text ?? '').join('') : String(content ?? '')
  } else if (protocol === 'anthropic') {
    textOut = (json?.content ?? []).filter(b => b?.type === 'text').map(b => b.text).join('\n')
  } else {
    textOut = (json?.candidates?.[0]?.content?.parts ?? []).map(p => p?.text ?? '').join('\n')
  }

  textOut = textOut.trim()
  check(textOut.length > 0, 'AI provider returned an empty response.')
  return { text: textOut, latencyMs }
}

export async function testAiProfile(db, dir, actor, entityId, profileId, { fetchImpl = fetch } = {}) {
  const eId = integer(Number(entityId), 'company')
  const pId = integer(Number(profileId), 'provider')
  const profile = db.prepare('SELECT * FROM aiProfiles WHERE id=? AND entityId=?').get(pId, eId)
  check(profile, 'Unknown AI provider for this company.')

  const apiKey = readAiKey(dir, pId)?.apiKey ?? ''
  const tested = new Date().toISOString()
  let ok = false
  let note = ''
  let latencyMs = 0

  try {
    const result = await invokeAiProvider(profile, apiKey, [
      { role: 'system', content: 'You are verifying connectivity for an ERP assistant. Reply briefly.' },
      { role: 'user', content: 'Reply with OK and your model readiness in one short sentence.' }
    ], { fetchImpl, timeoutMs: 20000 })
    ok = true
    latencyMs = result.latencyMs
    note = result.text.replace(/\s+/g, ' ').slice(0, 180)
  } catch (err) {
    ok = false
    note = redactErrorText(err?.message, apiKey).slice(0, 180)
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('UPDATE aiProfiles SET lastTestOk=?,lastTestNote=?,lastTested=?,operator=? WHERE id=?')
      .run(ok ? 1 : 0, note, tested, actor?.login ?? '', pId)
    db.exec('UPDATE revision SET token = hex(randomblob(16))')
    db.exec('COMMIT')
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }

  return { ok, note, latencyMs, tested }
}

function redactContext(value, depth = 0) {
  if (depth > 5 || value == null) return value
  if (Array.isArray(value)) return value.slice(0, 60).map(v => redactContext(v, depth + 1))
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (forbiddenContextKeys.test(k)) continue
      out[k] = redactContext(v, depth + 1)
    }
    return out
  }
  return typeof value === 'string' ? value.slice(0, 400) : value
}

export async function runAiChat(db, dir, actor, body, { fetchImpl = fetch } = {}) {
  const eId = integer(Number(body?.entityId), 'company')
  const entity = db.prepare('SELECT id,name FROM entities WHERE id=?').get(eId)
  check(entity, 'Unknown company.')

  const pId = integer(Number(body?.profileId), 'provider')
  const profile = db.prepare('SELECT * FROM aiProfiles WHERE id=? AND entityId=?').get(pId, eId)
  check(profile, 'Unknown AI provider for this company.')

  const prompt = longText(body?.prompt ?? '', 'prompt', true, 4000)
  const taskType = text(body?.taskType || 'custom', 'task type')
  const scopes = Array.isArray(body?.scopes)
    ? body.scopes.map(s => String(s).trim()).filter(s => ['inventory', 'purchasing', 'sales', 'finance', 'production', 'quality', 'email'].includes(s))
    : []

  const sanitizedContext = redactContext(body?.context && typeof body.context === 'object' ? body.context : { company: entity.name })
  const contextJson = JSON.stringify(sanitizedContext, null, 2).slice(0, 16000)

  const systemParts = [
    `You are freeRP Copilot, an advisory-only productivity assistant inside freeRP for "${entity.name}".`,
    'Be concise, quantitative, and cite exact SKUs, PO numbers, invoice numbers, and dollar figures from the provided ERP snapshot (and cross-reference any attached read-only email snippets if present).',
    'Do NOT claim any ledger entry, PO, payment, or message has been posted or sent automatically — advise the user what to review or post in freeRP.',
    profile.systemPrompt ? `Owner instructions: ${profile.systemPrompt}` : ''
  ].filter(Boolean)

  const userMessage = [
    `Task category: ${taskType}`,
    `Live ERP context (privacy-filtered, excludes HR/payroll/users/TINs/keys):`,
    contextJson,
    '',
    `User request:`,
    prompt
  ].join('\n')

  const apiKey = readAiKey(dir, pId)?.apiKey ?? ''
  const created = new Date().toISOString()
  let replyText = ''
  let latencyMs = 0
  let status = 'ok'
  let errToThrow = null

  try {
    const out = await invokeAiProvider(profile, apiKey, [
      { role: 'system', content: systemParts.join('\n') },
      { role: 'user', content: userMessage }
    ], { fetchImpl })
    replyText = out.text.slice(0, 20000)
    latencyMs = out.latencyMs
  } catch (err) {
    status = 'error'
    replyText = redactErrorText(err?.message, apiKey)
    errToThrow = err
  }

  let runId = 0
  db.exec('BEGIN IMMEDIATE')
  try {
    runId = Number(db.prepare(`INSERT INTO aiRuns(
        entityId,profileId,providerName,model,taskType,scopesJson,prompt,response,status,latencyMs,operator,created
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        eId, pId, profile.name, profile.model, taskType,
        JSON.stringify(scopes), prompt, replyText, status, latencyMs, actor?.login ?? '', created
      ).lastInsertRowid)
    db.exec('UPDATE revision SET token = hex(randomblob(16))')
    db.exec('COMMIT')
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }

  if (errToThrow) {
    throw Object.assign(new Error(replyText), { status: errToThrow.status || 400, runId })
  }

  return {
    id: runId,
    providerName: profile.name,
    model: profile.model,
    taskType,
    scopes,
    response: replyText,
    latencyMs,
    created
  }
}
