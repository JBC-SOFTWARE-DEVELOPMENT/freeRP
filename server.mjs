import { createServer } from 'node:http'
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
import { isEnabled } from './modules.mjs'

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

const server = createServer(async (req, res) => {
  if (!auth) return res.writeHead(503,{'Retry-After':'2'}).end('Starting freeRP. Reload in a moment.')
  const host = '127.0.0.1:' + server.address().port
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'")
  if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Use the local freeRP address.')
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
    const db = req.url === '/api/v1/sample' ? demo : req.url === '/api/v1/books' ? books : null
    const aiRoute = ['/api/v1/ai/key', '/api/v1/ai/test', '/api/v1/ai/chat'].includes(req.url) ? req.url : null
    if (!db && !login && !aiRoute) return send(404, 'Unknown route.')
    if (req.method === 'GET' && !aiRoute) {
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
    if (req.method !== 'POST') return send(405, aiRoute ? 'Use POST.' : 'Use GET or POST.')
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
})
// Claim the port before opening or upgrading either database.
server.listen(Number(process.env.PORT ?? 4317), '127.0.0.1')
await once(server,'listening')
try {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  await startupBackup(dir)
  books = new DatabaseSync(join(dir, 'books.sqlite'))
  demo = new DatabaseSync(join(dir, 'sample.sqlite'))
  init(books)
  init(demo)
  demo.exec('BEGIN IMMEDIATE')
  if (!demo.prepare('SELECT 1 FROM entities LIMIT 1').get()) seed(demo)
  demo.exec('COMMIT')
  auth = identity(books,dir)
} catch (error) {
  server.close()
  demo?.close()
  books?.close()
  throw error
}
export const url='http://127.0.0.1:' + server.address().port + '/'
console.log('freeRP  ' + url)
console.log('Local data in ' + dir)
