import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { seed } from './sample.mjs'
import { backup, startupBackup } from './recovery.mjs'

const dir = process.env.FREERP_HOME || join(homedir(), '.freerp')
mkdirSync(dir, { recursive: true, mode: 0o700 })
await startupBackup(dir)
const books = new DatabaseSync(join(dir, 'books.sqlite'))
const demo = new DatabaseSync(join(dir, 'sample.sqlite'))
init(books)
init(demo)
demo.exec('BEGIN IMMEDIATE')
if (!demo.prepare('SELECT 1 FROM entities LIMIT 1').get()) seed(demo)
demo.exec('COMMIT')

const files = new Map([['/', 'text/html'], ['/app.js', 'text/javascript'], ['/style.css', 'text/css'],
  ['/statements.js','text/javascript'], ['/finance.js','text/javascript'],
  ['/sales.js','text/javascript'], ['/import.js','text/javascript'], ['/procurement.js','text/javascript'], ['/procurement.css','text/css']])
const revision = db => '"' + db.prepare('SELECT token FROM revision').get().token + '"'

const server = createServer(async (req, res) => {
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
    if (req.url === '/api/v1/backup' && req.method === 'POST') {
      return send(201, { folder: await backup(dir) })
    }
    const db = req.url === '/api/v1/sample' ? demo : req.url === '/api/v1/books' ? books : null
    if (!db) return send(404, 'Unknown route.')
    if (req.method === 'GET') {
      db.exec('BEGIN')
      const data = state(db)
      res.setHeader('ETag', revision(db))
      db.exec('COMMIT')
      return send(200, data)
    }
    if (req.method !== 'POST') return send(405, 'Use GET or POST.')
    if (req.headers['content-type'] !== 'application/json') return send(415, 'JSON required.')
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 2 * 1024 * 1024) return send(413, 'Request too large.')
    }
    let command
    try { command = JSON.parse(body) } catch { return send(400, 'Invalid JSON.') }
    db.exec('BEGIN IMMEDIATE')
    if (req.headers['if-match'] !== revision(db)) {
      db.exec('ROLLBACK')
      return send(409, 'The records changed. Reload before posting again.')
    }
    const id = post(db, command)
    db.exec('COMMIT')
    return send(201, { id })
  } catch (error) {
    if (books.isTransaction) books.exec('ROLLBACK')
    if (demo.isTransaction) demo.exec('ROLLBACK')
    if (error.status === 400) return send(400, error.message)
    console.error(error.code || error.name)
    send(500, 'Database or server error. Reload to verify the last entry.')
  }
})
server.listen(Number(process.env.PORT ?? 4317), '127.0.0.1', () => {
  console.log('freeRP  http://127.0.0.1:' + server.address().port + '/')
  console.log('Local data in ' + dir)
})
