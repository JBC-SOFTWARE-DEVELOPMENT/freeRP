import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import tls from 'node:tls'
import { check, integer } from './validation.mjs'

function safeText(value, field, max = 160) {
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/u.test(value),
    `Use up to ${max} safe characters on one line for ${field}.`)
  const trimmed = value.trim()
  check(trimmed.length > 0, `Enter a value for ${field}.`)
  return trimmed
}

function optionalText(value, field, max = 240) {
  if (value == null || value === '') return ''
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/u.test(value),
    `Use up to ${max} safe characters on one line for ${field}.`)
  return value.trim()
}

function isBlockedImapHost(rawHost) {
  const h = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || /\s/.test(h) || h.includes('/') || h.includes(':')) return true
  if (h === '0.0.0.0' || h === '::' || h === 'metadata.google.internal') return true
  if (h.startsWith('169.254.') || h.startsWith('::ffff:169.254.')) return true
  if (/^fe[89ab][0-9a-f]:/i.test(h)) return true
  return false
}

function emailKeysFile(dir) {
  return join(dir, 'email-keys.json')
}

function loadRawVault(dir) {
  if (!dir) return null
  const file = emailKeysFile(dir)
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeRawVault(dir, payload) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = emailKeysFile(dir) + '.tmp'
  if (payload == null) {
    writeFileSync(tmp, '{}', { mode: 0o600 })
  } else {
    writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 })
  }
  try { chmodSync(tmp, 0o600) } catch { /* ignore on non-POSIX filesystems */ }
  renameSync(tmp, emailKeysFile(dir))
}

function maskHint(raw) {
  if (!raw) return ''
  return raw.length >= 4 ? raw.slice(-4) : '••••'
}

export function getEmailStatus(dir) {
  const cfg = loadRawVault(dir)
  const hasPassword = Boolean(cfg?.password)
  const configured = Boolean(cfg?.host && cfg?.user && hasPassword)
  return {
    configured,
    host: cfg?.host || '',
    port: Number.isSafeInteger(cfg?.port) ? cfg.port : 993,
    tls: cfg?.tls !== false,
    user: cfg?.user || '',
    mailbox: cfg?.mailbox || 'INBOX',
    hasPassword,
    passwordHint: hasPassword ? maskHint(cfg.password) : '',
    matchDomains: Array.isArray(cfg?.matchDomains) ? cfg.matchDomains : []
  }
}

export function loadEmailConfig(dir) {
  const cfg = loadRawVault(dir)
  if (!cfg?.host || !cfg?.user || !cfg?.password) return null
  return {
    host: cfg.host,
    port: Number.isSafeInteger(cfg.port) ? cfg.port : 993,
    tls: cfg.tls !== false,
    user: cfg.user,
    password: cfg.password,
    mailbox: cfg.mailbox || 'INBOX',
    matchDomains: Array.isArray(cfg.matchDomains) ? cfg.matchDomains : []
  }
}

export function saveEmailConfig(dir, payload = {}) {
  check(Boolean(dir), 'Email key storage folder is not configured.')
  check(payload && typeof payload === 'object' && !Array.isArray(payload), 'Expected an email configuration object.')
  if (payload.clear) {
    writeRawVault(dir, {})
    return getEmailStatus(dir)
  }

  const prev = loadRawVault(dir) || {}
  const host = safeText(String(payload.host ?? prev.host ?? ''), 'IMAP server host', 160).toLowerCase()
  check(!isBlockedImapHost(host), 'Enter a valid IMAP hostname without protocol, port, or blocked internal IP.')

  const port = payload.port !== undefined && payload.port !== ''
    ? integer(Number(payload.port), 'IMAP port', 1, 65535)
    : (Number.isSafeInteger(prev.port) ? prev.port : 993)

  const tlsEnabled = payload.tls === undefined ? (prev.tls !== false) : Boolean(payload.tls)
  check(tlsEnabled, 'IMAP connector requires TLS encryption (port 993).')

  const user = safeText(String(payload.user ?? prev.user ?? ''), 'email username', 160)
  const rawPass = payload.password !== undefined ? optionalText(String(payload.password ?? ''), 'password or app password', 256) : ''
  const password = rawPass || prev.password || ''
  check(Boolean(password), 'Enter your email app password or IMAP password.')

  const mailboxRaw = optionalText(String(payload.mailbox ?? prev.mailbox ?? 'INBOX'), 'mailbox folder', 80) || 'INBOX'
  check(!/["\\]/.test(mailboxRaw), 'Mailbox folder name cannot contain quotes or backslashes.')

  const domainsInput = Array.isArray(payload.matchDomains)
    ? payload.matchDomains
    : String(payload.matchDomains ?? (Array.isArray(prev.matchDomains) ? prev.matchDomains.join(', ') : ''))
      .split(',')
  const matchDomains = [...new Set(
    domainsInput
      .map(d => String(d || '').trim().toLowerCase().replace(/^@/, ''))
      .filter(d => d && /^[a-z0-9.-]{3,120}$/.test(d) && d.includes('.'))
  )].slice(0, 25)

  writeRawVault(dir, {
    host,
    port,
    tls: true,
    user,
    password,
    mailbox: mailboxRaw,
    matchDomains,
    updated: new Date().toISOString()
  })
  return getEmailStatus(dir)
}

function decodeRfc2047(value) {
  return String(value ?? '').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, _cs, enc, data) => {
    try {
      if (enc.toUpperCase() === 'B') return Buffer.from(data, 'base64').toString('utf8')
      const qp = data.replaceAll('_', ' ').replace(/=([0-9A-Fa-f]{2})/g, (__, hex) => String.fromCharCode(parseInt(hex, 16)))
      return Buffer.from(qp, 'latin1').toString('utf8')
    } catch {
      return data
    }
  })
}

function decodeQuotedPrintable(raw) {
  const cleaned = raw.replace(/=\r?\n/g, '')
  const bytes = []
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      bytes.push(cleaned.charCodeAt(i) & 0xff)
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

function stripHtmlTags(html) {
  return String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
}

export function redactEmailText(raw) {
  return String(raw ?? '')
    .replace(/\b(sk_(?:live|test)_[A-Za-z0-9]{6,}|Bearer\s+[A-Za-z0-9._-]{8,}|EAAA[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,})\b/g, '[redacted]')
    .replace(/\b(password|passphrase|api[_-]?key|secret|token)\s*[:=]\s*\S+/gi, '$1=[redacted]')
}

function parseHeaderBlock(headerRaw) {
  const unfolded = headerRaw.replace(/\r?\n[ \t]+/g, ' ')
  const headers = {}
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim().toLowerCase()
    const val = decodeRfc2047(line.slice(idx + 1).trim())
    if (!headers[key]) headers[key] = val
  }
  return headers
}

function decodePartBody(body, contentType = '', encoding = '') {
  const enc = encoding.toLowerCase().trim()
  let decoded = body
  if (enc === 'base64') {
    try { decoded = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8') } catch { decoded = body }
  } else if (enc === 'quoted-printable') {
    decoded = decodeQuotedPrintable(body)
  }
  if (/text\/html/i.test(contentType)) decoded = stripHtmlTags(decoded)
  return decoded
}

function extractBodyText(headers, bodyRaw) {
  const ctype = headers['content-type'] || ''
  const boundaryMatch = ctype.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  if (!boundaryMatch) {
    return decodePartBody(bodyRaw, ctype, headers['content-transfer-encoding'] || '')
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2]
  const parts = bodyRaw.split('--' + boundary)
  let htmlFallback = ''
  for (const part of parts) {
    if (!part || part.startsWith('--')) continue
    const sep = part.search(/\r?\n\r?\n/)
    if (sep < 0) continue
    const pHeaders = parseHeaderBlock(part.slice(0, sep))
    const pBody = part.slice(sep).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '')
    const pType = pHeaders['content-type'] || 'text/plain'
    if (/multipart\//i.test(pType)) {
      const nested = extractBodyText(pHeaders, pBody)
      if (nested) return nested
    } else if (/text\/plain/i.test(pType)) {
      return decodePartBody(pBody, pType, pHeaders['content-transfer-encoding'] || '')
    } else if (/text\/html/i.test(pType) && !htmlFallback) {
      htmlFallback = decodePartBody(pBody, pType, pHeaders['content-transfer-encoding'] || '')
    }
  }
  return htmlFallback || bodyRaw
}

export function parseEmlMessage(rawText) {
  check(typeof rawText === 'string' && rawText.trim().length > 0, 'Email content cannot be empty.')
  check(rawText.length <= 120000, 'Single email input must be 120 KB or smaller.')

  const sep = rawText.search(/\r?\n\r?\n/)
  const firstPart = sep >= 0 ? rawText.slice(0, sep) : rawText
  const looksLikeHeader = /^(from|to|subject|date|return-path|mime-version|received)\s*:/im.test(firstPart)

  let headers = {}
  let bodyRaw = rawText
  if (looksLikeHeader) {
    headers = parseHeaderBlock(firstPart)
    bodyRaw = sep >= 0 ? rawText.slice(sep).replace(/^\r?\n\r?\n/, '') : ''
  }

  const rawBodyText = extractBodyText(headers, bodyRaw)
  const cleanSnippet = redactEmailText(rawBodyText)
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 600)

  return {
    from: redactEmailText(headers.from || '').slice(0, 160),
    to: redactEmailText(headers.to || '').slice(0, 160),
    subject: redactEmailText(headers.subject || '(no subject)').slice(0, 180),
    date: String(headers.date || '').slice(0, 64),
    snippet: cleanSnippet
  }
}

export function matchEmailsToErp(messages = [], refs = {}) {
  const contacts = Array.isArray(refs.contacts) ? refs.contacts : []
  const skus = Array.isArray(refs.skus) ? refs.skus.filter(s => typeof s === 'string' && s.trim().length >= 3) : []
  const poCodes = Array.isArray(refs.poCodes) ? refs.poCodes.filter(s => typeof s === 'string' && s.trim().length >= 3) : []
  const invoiceRefs = Array.isArray(refs.invoiceRefs) ? refs.invoiceRefs.filter(s => typeof s === 'string' && s.trim().length >= 3) : []
  const matchDomains = Array.isArray(refs.matchDomains) ? refs.matchDomains.map(d => d.toLowerCase()) : []

  const enriched = messages.map((msg, idx) => {
    const addrHay = `${msg.from || ''}\n${msg.to || ''}`.toLowerCase()
    const fullHay = `${addrHay}\n${msg.subject || ''}\n${msg.snippet || ''}`.toLowerCase()
    const matchedRefs = new Set()

    for (const dom of matchDomains) {
      if (dom && addrHay.includes('@' + dom)) matchedRefs.add(`Domain: ${dom}`)
    }
    for (const c of contacts) {
      const cEmail = String(c.email || '').trim().toLowerCase()
      const cName = String(c.name || '').trim()
      if (cEmail && addrHay.includes(cEmail)) {
        matchedRefs.add(`Contact: ${cName || cEmail}`)
      } else if (cName.length >= 4 && fullHay.includes(cName.toLowerCase())) {
        matchedRefs.add(`Contact: ${cName}`)
      }
    }
    for (const po of poCodes) {
      if (fullHay.includes(po.toLowerCase())) matchedRefs.add(`PO: ${po}`)
    }
    for (const ref of invoiceRefs) {
      if (fullHay.includes(ref.toLowerCase())) matchedRefs.add(`Ref: ${ref}`)
    }
    for (const sku of skus) {
      if (fullHay.includes(sku.toLowerCase())) matchedRefs.add(`SKU: ${sku}`)
    }

    const list = [...matchedRefs].slice(0, 12)
    return {
      ...msg,
      sourceIndex: idx,
      matchedRefs: list,
      matched: list.length > 0
    }
  })

  return enriched.sort((a, b) => Number(b.matched) - Number(a.matched) || a.sourceIndex - b.sourceIndex)
}

function imapQuote(str) {
  return '"' + String(str ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
}

function extractFetchBodies(rawText) {
  const bytes = Buffer.from(rawText, 'utf8')
  const items = []
  let pos = 0
  while (pos < bytes.length) {
    const chunk = bytes.subarray(pos).toString('latin1')
    const startMatch = chunk.match(/\*\s+(\d+)\s+FETCH\s+\(/i)
    if (!startMatch) break
    const seq = Number(startMatch[1])
    pos += startMatch.index + startMatch[0].length
    let depth = 1
    const parts = []
    while (pos < bytes.length && depth > 0) {
      const b = bytes[pos]
      if (b === 0x28) { // '('
        depth += 1
        pos += 1
        continue
      }
      if (b === 0x29) { // ')'
        depth -= 1
        pos += 1
        continue
      }
      if (b === 0x7b) { // '{'
        const rem = bytes.subarray(pos, Math.min(bytes.length, pos + 40)).toString('latin1')
        const litMatch = rem.match(/^\{(\d+)\}\r?\n/)
        if (litMatch) {
          const len = Number(litMatch[1])
          pos += litMatch[0].length
          parts.push(bytes.subarray(pos, pos + len).toString('utf8'))
          pos += len
          continue
        }
      }
      pos += 1
    }
    if (parts.length) {
      items.push({ seq, raw: parts.join('\r\n\r\n') })
    }
  }
  return items
}

export function fetchImapMessages(config, { limit = 15, timeoutMs = 15000, connectImpl = null } = {}) {
  check(config && config.host && config.user && config.password, 'Configure IMAP credentials first.')
  const cap = integer(Number(limit), 'sync limit', 1, 25)
  const port = Number.isSafeInteger(config.port) ? config.port : 993
  const mailbox = config.mailbox || 'INBOX'

  return new Promise((resolve, reject) => {
    const socket = connectImpl
      ? connectImpl({ host: config.host, port, servername: config.host, rejectUnauthorized: true })
      : tls.connect({ host: config.host, port, servername: config.host, rejectUnauthorized: true })

    let settled = false
    let buf = Buffer.alloc(0)
    let state = 'GREETING'
    let tagNum = 1
    let currentTag = ''
    let existsCount = 0
    let fetchAcc = ''

    const timer = setTimeout(() => {
      finish(Object.assign(new Error('IMAP server connection timed out.'), { status: 502 }))
    }, timeoutMs)

    function finish(err, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { socket.destroy() } catch { /* ignore */ }
      if (err) reject(err)
      else resolve(value)
    }

    function sendCmd(cmd) {
      currentTag = 'A' + String(tagNum++).padStart(4, '0')
      socket.write(`${currentTag} ${cmd}\r\n`)
    }

    function processChunks() {
      const str = buf.toString('utf8')
      if (state === 'FETCH') {
        const endMarker = new RegExp(`^${currentTag}\\s+(OK|NO|BAD)\\b[^\\r\\n]*\\r?\\n`, 'm')
        const m = str.match(endMarker)
        if (!m) return
        fetchAcc = str.slice(0, m.index)
        if (m[1] !== 'OK') return finish(Object.assign(new Error(`IMAP fetch failed (${m[1]}).`), { status: 502 }))
        state = 'DONE'
        sendCmd('LOGOUT')
        const parsed = extractFetchBodies(fetchAcc)
          .sort((a, b) => b.seq - a.seq)
          .map(entry => parseEmlMessage(entry.raw))
        return finish(null, parsed)
      }

      const lineEnd = buf.indexOf('\n')
      if (lineEnd < 0) return
      const lines = str.split('\n')
      const trailingComplete = str.endsWith('\n')
      const completeLines = trailingComplete ? lines : lines.slice(0, -1)
      const leftover = trailingComplete ? '' : lines[lines.length - 1]
      buf = Buffer.from(leftover, 'utf8')

      for (const rawLine of completeLines) {
        const line = rawLine.replace(/\r$/, '')
        if (!line) continue
        if (state === 'GREETING' && /^\*\s+(OK|PREAUTH)\b/i.test(line)) {
          state = 'LOGIN'
          sendCmd(`LOGIN ${imapQuote(config.user)} ${imapQuote(config.password)}`)
          continue
        }
        if (state === 'GREETING' && /^\*\s+(BYE|NO|BAD)\b/i.test(line)) {
          return finish(Object.assign(new Error('IMAP server rejected greeting.'), { status: 502 }))
        }
        if (state === 'EXAMINE') {
          const ex = line.match(/^\*\s+(\d+)\s+EXISTS\b/i)
          if (ex) existsCount = Number(ex[1])
        }
        const tagged = currentTag && line.startsWith(currentTag + ' ')
          ? line.slice(currentTag.length + 1)
          : null
        if (!tagged) continue

        if (!/^OK\b/i.test(tagged)) {
          const safeMsg = state === 'LOGIN'
            ? 'IMAP sign-in failed. Check username and app password.'
            : `IMAP ${state.toLowerCase()} failed.`
          return finish(Object.assign(new Error(safeMsg), { status: 502 }))
        }

        if (state === 'LOGIN') {
          state = 'EXAMINE'
          sendCmd(`EXAMINE ${imapQuote(mailbox)}`)
        } else if (state === 'EXAMINE') {
          if (existsCount <= 0) {
            state = 'DONE'
            sendCmd('LOGOUT')
            return finish(null, [])
          }
          state = 'FETCH'
          const startSeq = Math.max(1, existsCount - cap + 1)
          sendCmd(`FETCH ${startSeq}:${existsCount} (BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)] BODY.PEEK[TEXT]<0.2048>)`)
          if (buf.length) processChunks()
          return
        }
      }
    }

    socket.on('data', chunk => {
      const dataBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
      buf = Buffer.concat([buf, dataBuf])
      if (buf.length > 2 * 1024 * 1024) {
        return finish(Object.assign(new Error('IMAP response exceeded 2 MB safety limit.'), { status: 502 }))
      }
      try {
        processChunks()
      } catch (err) {
        finish(err)
      }
    })

    socket.on('error', err => {
      finish(Object.assign(new Error('IMAP connection error: ' + err.message), { status: 502 }))
    })
  })
}
