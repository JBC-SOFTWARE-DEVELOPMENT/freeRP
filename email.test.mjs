import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fetchImapMessages,
  getEmailStatus,
  loadEmailConfig,
  matchEmailsToErp,
  parseEmlMessage,
  saveEmailConfig
} from './email.mjs'

test('saveEmailConfig stores IMAP secrets in email-keys.json, blocks internal hosts, and clears cleanly', t => {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-email-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  assert.equal(getEmailStatus(dir).configured, false)

  assert.throws(() => saveEmailConfig(dir, {
    host: '169.254.169.254',
    port: 993,
    user: 'ops@shop.com',
    password: 'app-password-9999'
  }), /blocked internal IP/i)

  assert.throws(() => saveEmailConfig(dir, {
    host: 'imap.gmail.com',
    port: 143,
    tls: false,
    user: 'ops@shop.com',
    password: 'app-password-9999'
  }), /requires TLS/)

  const st = saveEmailConfig(dir, {
    host: 'imap.gmail.com',
    port: 993,
    user: 'purchasing@atlas.example',
    password: 'xxxx-yyyy-zzzz-4821',
    mailbox: 'Suppliers',
    matchDomains: 'northlineparts.com, @summitmetals.com'
  })
  assert.equal(st.configured, true)
  assert.equal(st.host, 'imap.gmail.com')
  assert.equal(st.mailbox, 'Suppliers')
  assert.equal(st.hasPassword, true)
  assert.equal(st.passwordHint, '4821')
  assert.deepEqual(st.matchDomains, ['northlineparts.com', 'summitmetals.com'])

  // Update folder without re-entering password preserves stored secret
  const st2 = saveEmailConfig(dir, { mailbox: 'INBOX' })
  assert.equal(st2.mailbox, 'INBOX')
  assert.equal(loadEmailConfig(dir).password, 'xxxx-yyyy-zzzz-4821')

  const raw = readFileSync(join(dir, 'email-keys.json'), 'utf8')
  assert.match(raw, /xxxx-yyyy-zzzz-4821/)

  const cleared = saveEmailConfig(dir, { clear: true })
  assert.equal(cleared.configured, false)
  assert.equal(cleared.hasPassword, false)
})

test('parseEmlMessage handles multipart RFC-5322, quoted-printable, folded headers, and secret redaction', () => {
  const raw = [
    'From: "Northline Orders" <orders@northlineparts.com>',
    'To: purchasing@atlas.example',
    'Date: Mon, 14 Dec 2026 09:30:00 -0500',
    'Subject: =?UTF-8?B?UmU6IFBPLTAwMDEgQmVsdCBkZWxpdmVyeQ==?=',
    ' updated ETAs',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="bnd123"',
    '',
    '--bnd123',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hi team,=0D=0ABELT-A42 unit cost moved to $19.25.=0D=0ATracking: 1Z999=3DTEST',
    'Bearer supersecrettoken1234',
    '--bnd123',
    'Content-Type: text/html; charset="utf-8"',
    '',
    '<html><body>Ignored HTML</body></html>',
    '--bnd123--'
  ].join('\r\n')

  const msg = parseEmlMessage(raw)
  assert.equal(msg.from, '"Northline Orders" <orders@northlineparts.com>')
  assert.equal(msg.subject, 'Re: PO-0001 Belt delivery updated ETAs')
  assert.match(msg.snippet, /BELT-A42 unit cost moved to \$19\.25/)
  assert.match(msg.snippet, /\[redacted\]/)
  assert.doesNotMatch(msg.snippet, /supersecrettoken1234/)
})

test('matchEmailsToErp cross-references domains, contacts, POs, invoices, and SKUs and sorts matched first', () => {
  const msgs = [
    { from: 'newsletter@random.example', to: 'me@shop.com', subject: 'Weekly news', date: '', snippet: 'Nothing relevant' },
    { from: 'billing@northlineparts.com', to: 'me@shop.com', subject: 'Re: PO-0001', date: '', snippet: 'BELT-A42 delayed 2 days, ref BILL-99' }
  ]
  const matched = matchEmailsToErp(msgs, {
    contacts: [{ name: 'Northline Parts', email: 'sales@northlineparts.com' }],
    skus: ['BELT-A42', 'CPL-12'],
    poCodes: ['PO-0001'],
    invoiceRefs: ['BILL-99'],
    matchDomains: ['northlineparts.com']
  })
  assert.equal(matched[0].matched, true)
  assert.equal(matched[1].matched, false)
  assert.deepEqual(matched[0].matchedRefs, [
    'Domain: northlineparts.com',
    'PO: PO-0001',
    'Ref: BILL-99',
    'SKU: BELT-A42'
  ])
})

test('fetchImapMessages uses strictly read-only EXAMINE + BODY.PEEK and parses UTF-8 literals', async () => {
  const sentCommands = []
  const msg1Hdr = Buffer.from('From: orders@northlineparts.com\r\nSubject: PO-0001 — Café & Belt\r\nDate: Mon, 14 Dec 2026 10:00:00 +0000\r\n')
  const msg1Txt = Buffer.from('BELT-A42 ETA confirmed for Dec 18.\r\n')

  const connectImpl = () => {
    const sock = new EventEmitter()
    sock.destroyed = false
    sock.destroy = () => { sock.destroyed = true }
    sock.write = raw => {
      const cmd = String(raw).trim()
      sentCommands.push(cmd)
      const tag = cmd.split(' ')[0]
      queueMicrotask(() => {
        if (/\bLOGIN\b/.test(cmd)) {
          sock.emit('data', Buffer.from(`${tag} OK LOGIN completed\r\n`))
        } else if (/\bEXAMINE\b/.test(cmd)) {
          sock.emit('data', Buffer.from(`* 1 EXISTS\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`))
        } else if (/\bFETCH\b/.test(cmd)) {
          const payload = Buffer.concat([
            Buffer.from(`* 1 FETCH (BODY[HEADER.FIELDS (FROM TO SUBJECT DATE)] {${msg1Hdr.length}}\r\n`),
            msg1Hdr,
            Buffer.from(` BODY[TEXT]<0> {${msg1Txt.length}}\r\n`),
            msg1Txt,
            Buffer.from(`)\r\n${tag} OK FETCH completed\r\n`)
          ])
          sock.emit('data', payload)
        } else if (/\bLOGOUT\b/.test(cmd)) {
          sock.emit('data', Buffer.from(`* BYE Logging out\r\n${tag} OK LOGOUT completed\r\n`))
        }
      })
    }
    queueMicrotask(() => sock.emit('data', Buffer.from('* OK IMAP4rev1 ready\r\n')))
    return sock
  }

  const emails = await fetchImapMessages({
    host: 'imap.example.com',
    port: 993,
    user: 'ops@example.com',
    password: 'secret-app-password',
    mailbox: 'INBOX'
  }, { limit: 10, connectImpl })

  assert.equal(emails.length, 1)
  assert.equal(emails[0].from, 'orders@northlineparts.com')
  assert.equal(emails[0].subject, 'PO-0001 — Café & Belt')
  assert.match(emails[0].snippet, /BELT-A42 ETA confirmed/)

  assert.equal(sentCommands.some(c => /\bSELECT\b/i.test(c)), false)
  assert.equal(sentCommands.some(c => /\bSTORE\b/i.test(c)), false)
  assert.equal(sentCommands.some(c => /\bEXAMINE\s+"INBOX"/.test(c)), true)
  assert.equal(sentCommands.some(c => /BODY\.PEEK\[HEADER\.FIELDS/.test(c)), true)
})
