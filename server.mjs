import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { init } from './ledger.mjs'
import { identity, deny } from './identity.mjs'
import { submit, revision, workspace, inbox } from './team.mjs'
import { seed } from './sample.mjs'
import { backup, startupBackup } from './recovery.mjs'
import { decorateProfiles, runAiChat, saveAiKey, testAiProfile } from './assistant.mjs'
import { fetchImapMessages, getEmailStatus, loadEmailConfig, matchEmailsToErp, parseEmlMessage, saveEmailConfig } from './email.mjs'
import { buildNachaFile, createPaymentLink, getAchOriginator, getRailsStatus, saveRailsConfig } from './rails.mjs'
import { isEnabled } from './modules.mjs'

const flag = v => v === '1' || v === 'true'
const bindHost = (process.env.FREERP_HOST || '127.0.0.1').trim()
const tlsCert = (process.env.FREERP_TLS_CERT || '').trim()
const tlsKey = (process.env.FREERP_TLS_KEY || '').trim()
const trustProxy = flag((process.env.FREERP_TRUST_PROXY || '').trim().toLowerCase())
const allowInsecureLan = flag((process.env.FREERP_ALLOW_INSECURE_LAN || '').trim().toLowerCase())
const rawPublicOrigins = (process.env.FREERP_PUBLIC_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean)

function isLoopbackBindHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  return h === 'localhost' || h === '::1' || /^127\.(?:[0-9]{1,3}\.){2}[0-9]{1,3}$/.test(h)
}

if (Boolean(tlsCert) !== Boolean(tlsKey)) {
  console.error('Set both FREERP_TLS_CERT and FREERP_TLS_KEY together for direct HTTPS.')
  process.exit(1)
}
const directTls = Boolean(tlsCert && tlsKey)
if (!isLoopbackBindHost(bindHost) && !directTls && !trustProxy && !allowInsecureLan) {
  console.error('Refusing plain HTTP on non-loopback host ' + bindHost + '. Provide FREERP_TLS_CERT + FREERP_TLS_KEY, set FREERP_TRUST_PROXY=1 behind TLS proxy, or explicitly set FREERP_ALLOW_INSECURE_LAN=1.')
  process.exit(1)
}

const publicOriginUrls = rawPublicOrigins.map(raw => {
  try {
    const parsed = new URL(raw)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol')
    return parsed
  } catch {
    console.error('Invalid FREERP_PUBLIC_ORIGIN URL: ' + raw)
    process.exit(1)
  }
})
const publicHosts = new Set(publicOriginUrls.map(u => u.host.toLowerCase()))
const publicOrigins = new Set(publicOriginUrls.map(u => u.origin.toLowerCase()))

const dir = process.env.FREERP_HOME || join(homedir(), '.freerp')
const copy = existsSync(join(dir,'.freerp-recovered')) ? 'Recovered copy' :
  existsSync(join(dir,'.freerp-practice')) ? 'Practice workspace' : ''

const files = new Map([['/', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css'],
  ['/team.js','text/javascript'], ['/access.js','text/javascript'],
  ['/lists.js','text/javascript'],
  ['/maintenance.js','text/javascript'],
  ['/people.js','text/javascript'], ['/crm.js','text/javascript'],
  ['/production.js','text/javascript'],
  ['/jobs.js','text/javascript'], ['/warehouse.js','text/javascript'],
  ['/sourcing.js','text/javascript'],
  ['/units.js','text/javascript'],
  ['/xlsx.js','text/javascript'],
  ['/statements.js','text/javascript'], ['/finance.js','text/javascript'],
  ['/sales.js','text/javascript'], ['/payables.js','text/javascript'], ['/group.js','text/javascript'], ['/contracts.js','text/javascript'], ['/engineering.js','text/javascript'], ['/expenses.js','text/javascript'], ['/planning.js','text/javascript'], ['/quality.js','text/javascript'], ['/receivables.js','text/javascript'], ['/shipping.js','text/javascript'], ['/treasury.js','text/javascript'], ['/tax.js','text/javascript'], ['/assistant.js','text/javascript'], ['/import.js','text/javascript'], ['/procurement.js','text/javascript'], ['/procurement.css','text/css']])
let books, demo, auth

const handler = async (req, res) => {
  if (!auth) return res.writeHead(503,{'Retry-After':'2'}).end('Starting freeRP. Reload in a moment.')
  const port = server.address().port
  const bracketedHost = bindHost.includes(':') && !bindHost.startsWith('[') ? `[${bindHost}]` : bindHost
  const wildcard = bindHost === '0.0.0.0' || bindHost === '::'
  const allowedHosts = new Set(publicHosts)
  if (wildcard) {
    allowedHosts.add(`127.0.0.1:${port}`)
    allowedHosts.add(`localhost:${port}`)
    allowedHosts.add(`[::1]:${port}`)
  } else {
    allowedHosts.add(`${bracketedHost}:${port}`.toLowerCase())
    if ((directTls && port === 443) || (!directTls && port === 80)) allowedHosts.add(bracketedHost.toLowerCase())
  }
  const forwardedProto = trustProxy
    ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
    : ''
  const isHttps = Boolean(req.socket?.encrypted || forwardedProto === 'https')
  const proto = isHttps ? 'https' : 'http'
  const reqHost = String(req.headers.host || '').trim().toLowerCase()
  const reqOrigin = req.headers.origin ? String(req.headers.origin).trim().toLowerCase() : ''
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'")
  if (isHttps) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  const originValid = !reqOrigin || (allowedHosts.has(reqHost) && reqOrigin === `${proto}://${reqHost}`) || publicOrigins.has(reqOrigin)
  if (!allowedHosts.has(reqHost) || !originValid || req.headers['sec-fetch-site'] === 'cross-site') {
    return send(403, 'Use the configured freeRP address.')
  }
  try {
    if (req.method === 'GET' && files.has(req.url)) {
      const path = req.url === '/' ? '/index.html' : req.url
      const bytes = readFileSync(new URL('./web' + path, import.meta.url))
      res.writeHead(200, { 'Content-Type': files.get(req.url) + '; charset=utf-8' })
      return res.end(bytes)
    }
    if (req.url === '/favicon.ico') return res.writeHead(204).end()
    if (req.headers['x-freerp'] !== '1') return send(403, 'Missing X-freeRP header.')
    const login=req.url==='/api/v1/session'
    if (login && req.method==='GET') return send(200,{...auth.status(req),copy})
    if (req.url==='/api/v1/inbox' && req.method==='GET') {
      const actor=auth.requireActor(req,false)
      if (actor.role==='owner') res.setHeader('ETag',revision(books,actor))
      return send(200,inbox(books,actor))
    }
    if (req.url === '/api/v1/backup' && req.method === 'POST') {
      if (auth.requireActor(req).role!=='owner') deny()
      return send(201, { folder: await backup(dir) })
    }
    if (req.url === '/api/v1/rails/status' && req.method === 'GET') {
      if (auth.requireActor(req).role !== 'owner') deny()
      return send(200, getRailsStatus(dir))
    }
    if (req.url === '/api/v1/email/status' && req.method === 'GET') {
      if (auth.requireActor(req).role !== 'owner') deny()
      return send(200, getEmailStatus(dir))
    }
    const db = req.url === '/api/v1/sample' ? demo : req.url === '/api/v1/books' ? books : null
    const aiRoute = ['/api/v1/ai/key', '/api/v1/ai/test', '/api/v1/ai/chat'].includes(req.url) ? req.url : null
    const railsRoute = ['/api/v1/rails/config', '/api/v1/rails/nacha', '/api/v1/rails/payment-link'].includes(req.url) ? req.url : null
    const emailRoute = ['/api/v1/email/config', '/api/v1/email/sync', '/api/v1/email/parse'].includes(req.url) ? req.url : null
    if (!db && !login && !aiRoute && !railsRoute && !emailRoute) return send(404, 'Unknown route.')
    if (req.method === 'GET' && !aiRoute && !railsRoute && !emailRoute) {
      const actor=auth.requireActor(req)
      db.exec('BEGIN')
      const data = workspace(db,actor,db===demo)
      if (actor.role === 'owner' && Array.isArray(data.aiProfiles)) {
        data.aiProfiles = decorateProfiles(data.aiProfiles, dir)
      }
      res.setHeader('ETag', revision(db,actor))
      db.exec('COMMIT')
      return send(200, data)
    }
    if (req.method !== 'POST') return send(405, aiRoute || railsRoute || emailRoute ? 'Use POST.' : 'Use GET or POST.')
    if (req.headers['content-type'] !== 'application/json') return send(415, 'JSON required.')
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 2 * 1024 * 1024) return send(413, 'Request too large.')
    }
    let command
    try { command = JSON.parse(body) } catch { return send(400, 'Invalid JSON.') }
    if (login) {
      if (!command || typeof command.type!=='string') return send(400,'Expected a sign-in action.')
      return send(200,await auth.auth(req,res,command))
    }
    const actor=auth.requireActor(req)
    if (emailRoute) {
      if (actor.role !== 'owner') deny()
      if (emailRoute === '/api/v1/email/config') {
        return send(200, saveEmailConfig(dir, command))
      }
      const eid = Number(command?.entityId)
      const targetDb = command?.mode === 'sample' ? demo : books
      const entity = Number.isSafeInteger(eid) ? targetDb.prepare('SELECT id FROM entities WHERE id=?').get(eid) : null
      if (!entity) return send(404, 'Unknown company.')
      const buildRefs = matchDomains => {
        const contacts = targetDb.prepare('SELECT name,email FROM contacts WHERE entityId=?').all(eid)
        const skus = targetDb.prepare('SELECT sku FROM items WHERE entityId=?').all(eid).map(r => r.sku)
        const poSet = new Set([
          ...targetDb.prepare('SELECT id FROM orders WHERE entityId=?').all(eid).map(r => 'PO-' + String(r.id).padStart(4, '0')),
          ...targetDb.prepare('SELECT id FROM purchaseOrders WHERE entityId=?').all(eid).map(r => 'PO-' + String(r.id).padStart(4, '0'))
        ])
        const invoiceRefs = [
          ...targetDb.prepare("SELECT ref FROM bills WHERE entityId=? AND ref<>''").all(eid).map(r => r.ref),
          ...targetDb.prepare("SELECT ref FROM apVouchers WHERE entityId=? AND ref<>''").all(eid).map(r => r.ref),
          ...targetDb.prepare("SELECT ref FROM arInvoices WHERE entityId=? AND ref<>''").all(eid).map(r => r.ref)
        ]
        return { contacts, skus, poCodes: [...poSet], invoiceRefs, matchDomains }
      }
      if (emailRoute === '/api/v1/email/parse') {
        const rawList = Array.isArray(command?.rawEmails) ? command.rawEmails : []
        if (!rawList.length || rawList.length > 10) return send(400, 'Provide 1 to 10 emails to parse.')
        const parsed = rawList.map(parseEmlMessage)
        const status = getEmailStatus(dir)
        return send(200, { emails: matchEmailsToErp(parsed, buildRefs(status.matchDomains)) })
      }
      const cfg = loadEmailConfig(dir)
      if (!cfg) return send(400, 'Configure IMAP credentials first or import .eml files.')
      const limit = Number.isSafeInteger(Number(command?.limit)) ? Number(command.limit) : 15
      const rawMessages = await fetchImapMessages(cfg, { limit })
      return send(200, {
        mailbox: cfg.mailbox,
        fetchedAt: new Date().toISOString(),
        emails: matchEmailsToErp(rawMessages, buildRefs(cfg.matchDomains))
      })
    }
    if (railsRoute) {
      if (actor.role !== 'owner') deny()
      if (railsRoute === '/api/v1/rails/config') {
        return send(200, saveRailsConfig(dir, command))
      }
      if (railsRoute === '/api/v1/rails/nacha') {
        const targetDb = command?.mode === 'sample' ? demo : books
        const runId = Number(command?.runId)
        const entityId = Number(command?.entityId)
        const run = Number.isSafeInteger(runId) && Number.isSafeInteger(entityId)
          ? targetDb.prepare('SELECT * FROM paymentRuns WHERE id=? AND entityId=?').get(runId, entityId)
          : null
        if (!run) return send(404, 'Unknown payment run for this company.')
        const runLines = targetDb.prepare('SELECT * FROM paymentRunLines WHERE runId=? ORDER BY id').all(run.id)
        const originator = command?.originator || getAchOriginator(dir)
        return send(200, buildNachaFile({
          run,
          lines: runLines,
          originator,
          recipients: command?.recipients,
          effectiveDate: command?.effectiveDate,
          secCode: command?.secCode
        }))
      }
      return send(200, await createPaymentLink(dir, command))
    }
    if (aiRoute) {
      if (actor.role !== 'owner') deny()
      const targetDb = command?.mode === 'sample' ? demo : books
      if (aiRoute === '/api/v1/ai/key') {
        const profileId = Number(command?.profileId)
        const entityId = Number(command?.entityId ?? -1)
        const existing = Number.isSafeInteger(profileId) && Number.isSafeInteger(entityId)
          ? targetDb.prepare('SELECT id FROM aiProfiles WHERE id=? AND entityId=?').get(profileId, entityId)
          : null
        if (!existing) return send(404, 'Unknown AI provider for this company.')
        const info = saveAiKey(dir, profileId, command?.apiKey ?? '')
        targetDb.exec('BEGIN IMMEDIATE')
        targetDb.exec('UPDATE revision SET token = hex(randomblob(16))')
        targetDb.exec('COMMIT')
        return send(200, info)
      }
      const eid = Number(command?.entityId)
      if (!Number.isSafeInteger(eid) || !isEnabled(targetDb, eid, 'assistant')) {
        return send(400, 'Turn on the AI Assistant module in Company setup first.')
      }
      if (aiRoute === '/api/v1/ai/test') {
        return send(200, await testAiProfile(targetDb, dir, actor, command?.entityId, command?.profileId))
      }
      return send(200, await runAiChat(targetDb, dir, actor, command))
    }
    const result = submit(db,actor,command,db===demo,req.headers)
    if (command?.type === 'aiProfileDelete' && command?.profileId) saveAiKey(dir, command.profileId, '')
    return send(201, result)
  } catch (error) {
    if (books.isTransaction) books.exec('ROLLBACK')
    if (demo.isTransaction) demo.exec('ROLLBACK')
    if ([400,401,403,409,429,502].includes(error.status)) return send(error.status, error.message)
    console.error(error.code || error.name)
    send(500, 'Database or server error. Reload to verify the last entry.')
  }
}
const server = directTls
  ? createHttpsServer({ cert: readFileSync(tlsCert), key: readFileSync(tlsKey) }, handler)
  : createHttpServer(handler)
// Claim the port before opening or upgrading either database.
server.listen(Number(process.env.PORT ?? 4317), bindHost)
await once(server,'listening')
try {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  await startupBackup(dir)
  books = new DatabaseSync(join(dir, 'books.sqlite'))
  demo = new DatabaseSync(join(dir, 'sample.sqlite'))
  for (const db of [books, demo]) {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
  }
  init(books)
  init(demo)
  demo.exec('BEGIN IMMEDIATE')
  if (!demo.prepare('SELECT 1 FROM entities LIMIT 1').get()) seed(demo)
  demo.exec('COMMIT')
  auth = identity(books, dir, { trustProxy })
} catch (error) {
  server.close()
  demo?.close()
  books?.close()
  throw error
}
const scheme = directTls ? 'https://' : 'http://'
const displayHost = bindHost === '0.0.0.0' || bindHost === '::'
  ? '127.0.0.1'
  : (bindHost.includes(':') && !bindHost.startsWith('[') ? `[${bindHost}]` : bindHost)
export const url = scheme + displayHost + ':' + server.address().port + '/'
const modeLabel = directTls ? 'Direct TLS' : trustProxy ? 'Reverse proxy' : isLoopbackBindHost(bindHost) ? 'Local loopback' : 'LAN HTTP'
console.log('freeRP  ' + url + ' (' + modeLabel + ')')
console.log('Local data in ' + dir)
