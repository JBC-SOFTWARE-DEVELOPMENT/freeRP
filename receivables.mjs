import { check, integer, text } from './validation.mjs'
import { accountKind, day, dueDate, salesTax } from './finance.mjs'

export const receivablesTypes = [
  'arInvoice', 'arInvoiceVoid', 'arDispute', 'arCredit', 'arWriteOff', 'arReceiptBatch', 'arDunningRun'
]
export const arSchemaVersion = 22

export function initReceivables(db) {
  db.exec(`
    CREATE TABLE arInvoices (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      customer TEXT NOT NULL COLLATE NOCASE,
      ref TEXT NOT NULL COLLATE NOCASE,
      description TEXT NOT NULL,
      subtotal INTEGER NOT NULL CHECK(subtotal BETWEEN 1 AND 100000000000),
      tax INTEGER NOT NULL DEFAULT 0 CHECK(tax >= 0),
      taxRate INTEGER NOT NULL DEFAULT 0 CHECK(taxRate BETWEEN 0 AND 10000),
      amount INTEGER NOT NULL CHECK(amount = subtotal + tax),
      paid INTEGER NOT NULL DEFAULT 0 CHECK(paid BETWEEN 0 AND amount),
      terms INTEGER NOT NULL DEFAULT 0 CHECK(terms BETWEEN 0 AND 3650),
      due TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      project TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','voided')),
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      voidEventId INTEGER REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX arInvoiceRef ON arInvoices(entityId, customer, ref) WHERE status <> 'voided';
    CREATE TABLE arInvoiceLines (
      id INTEGER PRIMARY KEY,
      invoiceId INTEGER NOT NULL REFERENCES arInvoices,
      account TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      memo TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE arDisputes (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      targetType TEXT NOT NULL CHECK(targetType IN ('sales','arInvoice')),
      targetId INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('open','resolve')),
      code TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE arAdjustments (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      kind TEXT NOT NULL CHECK(kind IN ('credit','writeoff')),
      targetType TEXT NOT NULL CHECK(targetType IN ('sales','arInvoice')),
      targetId INTEGER NOT NULL,
      customer TEXT NOT NULL,
      ref TEXT NOT NULL COLLATE NOCASE,
      account TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      reason TEXT NOT NULL,
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, customer, ref)
    ) STRICT;
    CREATE TABLE arReceiptBatches (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      batchCode TEXT NOT NULL COLLATE NOCASE,
      customer TEXT NOT NULL,
      bankAccount TEXT NOT NULL,
      postingDate TEXT NOT NULL,
      totalAmount INTEGER NOT NULL CHECK(totalAmount >= 1),
      count INTEGER NOT NULL CHECK(count >= 1),
      paymentRef TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, batchCode)
    ) STRICT;
    CREATE TABLE arReceiptLines (
      id INTEGER PRIMARY KEY,
      batchId INTEGER NOT NULL REFERENCES arReceiptBatches,
      targetType TEXT NOT NULL CHECK(targetType IN ('sales','arInvoice')),
      targetId INTEGER NOT NULL,
      invoiceRef TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      eventId INTEGER NOT NULL UNIQUE REFERENCES events
    ) STRICT;
    CREATE TABLE arDunningRuns (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      runCode TEXT NOT NULL COLLATE NOCASE,
      asOfDate TEXT NOT NULL,
      graceDays INTEGER NOT NULL DEFAULT 0 CHECK(graceDays BETWEEN 0 AND 365),
      noticeCount INTEGER NOT NULL CHECK(noticeCount >= 1),
      totalOverdue INTEGER NOT NULL CHECK(totalOverdue >= 1),
      excludedDisputed INTEGER NOT NULL DEFAULT 0 CHECK(excludedDisputed >= 0),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, runCode)
    ) STRICT;
    CREATE TABLE arDunningNotices (
      id INTEGER PRIMARY KEY,
      runId INTEGER NOT NULL REFERENCES arDunningRuns,
      entityId INTEGER NOT NULL REFERENCES entities,
      customer TEXT NOT NULL,
      level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 3),
      invoiceCount INTEGER NOT NULL CHECK(invoiceCount >= 1),
      overdueAmount INTEGER NOT NULL CHECK(overdueAmount >= 1),
      maxDaysPastDue INTEGER NOT NULL CHECK(maxDaysPastDue >= 1),
      details TEXT NOT NULL
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = ${arSchemaVersion};
  `)
}

export function isArDisputed(db, targetType, targetId) {
  return db.prepare('SELECT action FROM arDisputes WHERE targetType=? AND targetId=? ORDER BY id DESC LIMIT 1')
    .get(targetType, targetId)?.action === 'open'
}

export function receivablesState(db) {
  return {
    arInvoices: db.prepare('SELECT * FROM arInvoices ORDER BY id').all(),
    arInvoiceLines: db.prepare('SELECT * FROM arInvoiceLines ORDER BY id').all(),
    arDisputes: db.prepare('SELECT * FROM arDisputes ORDER BY id').all(),
    arAdjustments: db.prepare('SELECT * FROM arAdjustments ORDER BY id').all(),
    arReceiptBatches: db.prepare('SELECT * FROM arReceiptBatches ORDER BY id').all(),
    arReceiptLines: db.prepare('SELECT * FROM arReceiptLines ORDER BY id').all(),
    arDunningRuns: db.prepare('SELECT * FROM arDunningRuns ORDER BY id').all(),
    arDunningNotices: db.prepare('SELECT * FROM arDunningNotices ORDER BY id').all().map(n => ({ ...n, details: JSON.parse(n.details) }))
  }
}

function salesInvoiceHeader(db, entityId, targetId) {
  const rows = db.prepare(`SELECT id, party, due, postingDate, department, project, balance
    FROM salesLines WHERE entityId=? AND documentId=? AND type='invoice' ORDER BY id`).all(entityId, targetId)
  if (!rows.length || rows[0].id !== targetId) return null
  return {
    targetType: 'sales',
    targetId,
    customer: rows[0].party,
    ref: 'INV-' + String(targetId).padStart(4, '0'),
    due: rows[0].due,
    balance: rows.reduce((s, r) => s + r.balance, 0),
    eventId: targetId,
    department: rows[0].department,
    project: rows[0].project
  }
}

function targetInvoice(db, entityId, targetType, targetId) {
  check(targetType === 'sales' || targetType === 'arInvoice', 'Choose a sales invoice or direct AR invoice.')
  if (targetType === 'sales') {
    const doc = salesInvoiceHeader(db, entityId, targetId)
    check(doc && doc.balance > 0, 'Choose an open customer sales invoice.')
    return doc
  }
  const inv = db.prepare('SELECT * FROM arInvoices WHERE id=? AND entityId=?').get(targetId, entityId)
  check(inv && inv.status === 'open' && inv.amount - inv.paid > 0, 'Choose an open direct AR invoice.')
  return {
    targetType: 'arInvoice',
    targetId: inv.id,
    customer: inv.customer,
    ref: inv.ref,
    due: inv.due,
    balance: inv.amount - inv.paid,
    eventId: inv.eventId,
    department: inv.department,
    project: inv.project
  }
}

function checkPostingChronology(db, eventId, postDate) {
  const latest = db.prepare(`SELECT max(postingDate) AS latest FROM events
    WHERE id=? OR sourceId=? OR sourceId IN (SELECT id FROM events WHERE sourceId=? AND type IN ('collect','refund'))`)
    .get(eventId, eventId, eventId)?.latest
  check(!latest || postDate >= latest, 'A later transaction is already recorded on this invoice.')
}

export function verifyReceivables(db, version = arSchemaVersion) {
  if (version < arSchemaVersion) return

  for (const inv of db.prepare('SELECT * FROM arInvoices').all()) {
    day(inv.due)
    const lines = db.prepare('SELECT * FROM arInvoiceLines WHERE invoiceId=?').all(inv.id)
    if (!lines.length || lines.reduce((s, l) => s + l.amount, 0) !== inv.subtotal || inv.amount !== inv.subtotal + inv.tax) {
      throw new Error('Customer invoice lines or tax do not match the invoice total.')
    }
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(inv.eventId)
    if (!ev || ev.entityId !== inv.entityId || ev.type !== 'arInvoice') {
      throw new Error('Customer invoice event reference is invalid.')
    }
    if (inv.status === 'voided') {
      const ve = inv.voidEventId != null && db.prepare('SELECT * FROM events WHERE id=?').get(inv.voidEventId)
      if (!ve || ve.entityId !== inv.entityId || ve.type !== 'arInvoiceVoid' || inv.paid !== 0) {
        throw new Error('Voided customer invoice state is inconsistent.')
      }
    } else if (inv.voidEventId != null) {
      throw new Error('Active customer invoice cannot reference a void entry.')
    }
    const settled = db.prepare(`SELECT coalesce(sum(amount),0) AS s FROM events
      WHERE sourceId=? AND type IN ('arReceipt','arCredit','arWriteOff')`).get(inv.eventId).s
    if (settled !== inv.paid || ((inv.status === 'paid') !== (inv.paid === inv.amount) && inv.status !== 'voided')) {
      throw new Error('Customer invoice paid balance does not match journal activity.')
    }
  }

  const dispSeq = new Map()
  for (const d of db.prepare('SELECT * FROM arDisputes ORDER BY targetType,targetId,id').iterate()) {
    const valid = d.targetType === 'sales'
      ? Boolean(salesInvoiceHeader(db, d.entityId, d.targetId))
      : Boolean(db.prepare('SELECT id FROM arInvoices WHERE id=? AND entityId=?').get(d.targetId, d.entityId))
    if (!valid) throw new Error('AR dispute target does not belong to its company.')
    const k = `${d.targetType}:${d.targetId}`
    const prev = dispSeq.get(k) ?? 'resolve'
    if (d.action === prev) throw new Error('AR dispute log has an invalid open or resolve sequence.')
    dispSeq.set(k, d.action)
  }

  for (const a of db.prepare('SELECT * FROM arAdjustments').all()) {
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(a.eventId)
    const expectedType = a.kind === 'credit' ? 'arCredit' : 'arWriteOff'
    if (!ev || ev.entityId !== a.entityId || ev.type !== expectedType || ev.amount !== a.amount) {
      throw new Error('AR adjustment journal link is invalid.')
    }
  }

  for (const b of db.prepare('SELECT * FROM arReceiptBatches').all()) {
    day(b.postingDate)
    const lines = db.prepare('SELECT * FROM arReceiptLines WHERE batchId=?').all(b.id)
    if (lines.length !== b.count || lines.reduce((s, l) => s + l.amount, 0) !== b.totalAmount) {
      throw new Error('Receipt batch totals do not match batch lines.')
    }
    for (const l of lines) {
      const ev = db.prepare('SELECT * FROM events WHERE id=?').get(l.eventId)
      if (!ev || ev.entityId !== b.entityId || ev.type !== 'arReceipt' || ev.amount !== l.amount) {
        throw new Error('Receipt batch line journal reference is invalid.')
      }
    }
  }

  for (const r of db.prepare('SELECT * FROM arDunningRuns').all()) {
    day(r.asOfDate)
    const notices = db.prepare('SELECT * FROM arDunningNotices WHERE runId=?').all(r.id)
    if (notices.length !== r.noticeCount || notices.reduce((s, n) => s + n.overdueAmount, 0) !== r.totalOverdue) {
      throw new Error('Dunning run totals do not match customer notices.')
    }
    for (const n of notices) {
      if (n.entityId !== r.entityId) throw new Error('Dunning notice company reference is invalid.')
      const parsed = JSON.parse(n.details)
      if (!Array.isArray(parsed) || parsed.length !== n.invoiceCount) {
        throw new Error('Dunning notice invoice details are inconsistent.')
      }
    }
  }
}

export function receivables(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'arInvoice') {
    const customer = text(cmd.customer, 'customer')
    const ref = text(cmd.ref, 'invoice reference')
    const description = text(cmd.description, 'description')
    check(!db.prepare("SELECT id FROM arInvoices WHERE entityId=? AND customer=? COLLATE NOCASE AND ref=? AND status<>'voided'")
      .get(entityId, customer, ref), 'That customer invoice reference already exists.')
    check(Array.isArray(cmd.lines) && cmd.lines.length >= 1 && cmd.lines.length <= 50, 'Enter 1 to 50 revenue distribution lines.')
    const grouped = new Map()
    const cleanLines = []
    let subtotal = 0
    for (const l of cmd.lines) {
      check(l && typeof l === 'object' && !Array.isArray(l), 'Enter valid invoice lines.')
      const account = text(l.account, 'account')
      check(account !== 'Sales tax payable', 'Use the tax rate field instead of billing Sales tax payable directly.')
      const kind = accountKind(db, entityId, account)
      check(['income', 'liability'].includes(kind), 'Choose an income or non-control liability account for invoice lines.')
      const amount = integer(l.amount, 'line amount in cents', 1, 100000000000)
      cleanLines.push({ account, amount, memo: text(l.memo ?? '', 'memo', false) })
      grouped.set(account, (grouped.get(account) ?? 0) + amount)
      subtotal += amount
    }
    const taxRate = integer(cmd.taxRate ?? 0, 'tax rate in hundredths of a percent', 0, 10000)
    const tax = salesTax(subtotal, taxRate)
    const total = subtotal + tax
    const contactTerms = db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='customer' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
      .get(entityId, customer)?.terms ?? 0
    const terms = cmd.terms !== undefined ? integer(cmd.terms, 'payment terms', 0, 3650) : contactTerms
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const due = dueDate(postDate, terms)
    const department = text(cmd.department ?? '', 'department', false)
    const project = text(cmd.project ?? '', 'project', false)
    const notes = text(cmd.notes ?? '', 'notes', false)
    const entries = [
      ['Accounts receivable', total, 0],
      ...[...grouped.entries()].map(([acct, amt]) => [acct, 0, amt])
    ]
    if (tax > 0) entries.push(['Sales tax payable', 0, tax])
    const eventId = journal(db, {
      entityId, type: 'arInvoice', itemId: null, orderId: null, billId: null,
      qty: 0, amount: total, party: customer, lot: '', reason: `${ref}: ${description}`,
      tax, taxRate, person: text(cmd.person ?? '', 'person', false), department, project
    }, entries, created, postDate)
    const invoiceId = db.prepare(`INSERT INTO arInvoices(entityId,customer,ref,description,subtotal,tax,taxRate,amount,paid,terms,due,department,project,notes,status,eventId,voidEventId,operator,created)
      VALUES(?,?,?,?,?,?,?,?,0,?,?,?,?,?,'open',?,null,'',?)`)
      .run(entityId, customer, ref, description, subtotal, tax, taxRate, total, terms, due, department, project, notes, eventId, created).lastInsertRowid
    const addLine = db.prepare('INSERT INTO arInvoiceLines(invoiceId,account,amount,memo) VALUES(?,?,?,?)')
    for (const l of cleanLines) addLine.run(invoiceId, l.account, l.amount, l.memo)
    return invoiceId
  }

  if (type === 'arInvoiceVoid') {
    const invoiceId = integer(cmd.invoiceId, 'customer invoice')
    const inv = db.prepare('SELECT * FROM arInvoices WHERE id=? AND entityId=?').get(invoiceId, entityId)
    check(inv, 'Unknown customer invoice for this company.')
    check(inv.status === 'open' && inv.paid === 0, 'Only unpaid, uncredited customer invoices can be voided.')
    const reason = text(cmd.reason, 'void reason')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    checkPostingChronology(db, inv.eventId, postDate)
    const origLines = db.prepare('SELECT * FROM lines WHERE eventId=? ORDER BY rowid').all(inv.eventId)
    const reversedEntries = origLines.map(l => [l.account, l.credit, l.debit])
    const voidEventId = journal(db, {
      entityId, type: 'arInvoiceVoid', itemId: null, orderId: null, billId: null, sourceId: inv.eventId,
      qty: 0, amount: inv.amount, tax: inv.tax, party: inv.customer, lot: '', reason,
      person: text(cmd.person ?? '', 'person', false), department: inv.department, project: inv.project
    }, reversedEntries, created, postDate)
    db.prepare("UPDATE arInvoices SET status='voided',voidEventId=? WHERE id=?").run(voidEventId, invoiceId)
    return inv.id
  }

  if (type === 'arDispute') {
    const targetType = cmd.targetType
    const targetId = integer(cmd.targetId, 'invoice')
    const action = cmd.action
    check(action === 'open' || action === 'resolve', 'Choose open or resolve dispute.')
    const code = text(cmd.code ?? '', 'dispute code', false)
    const reason = text(cmd.reason, 'reason')
    targetInvoice(db, entityId, targetType, targetId)
    const disputed = isArDisputed(db, targetType, targetId)
    if (action === 'open') check(!disputed, 'This invoice already has an open dispute.')
    else check(disputed, 'This invoice does not have an open dispute.')
    return db.prepare(`INSERT INTO arDisputes(entityId,targetType,targetId,action,code,reason,operator,created)
      VALUES(?,?,?,?,?,?,'',?)`).run(entityId, targetType, targetId, action, code, reason, created).lastInsertRowid
  }

  if (type === 'arCredit' || type === 'arWriteOff') {
    const kind = type === 'arCredit' ? 'credit' : 'writeoff'
    const targetType = cmd.targetType
    const targetId = integer(cmd.targetId, 'invoice')
    const doc = targetInvoice(db, entityId, targetType, targetId)
    const ref = text(cmd.ref, kind === 'credit' ? 'credit memo reference' : 'write-off reference')
    const defaultAcct = kind === 'credit' ? 'Sales' : ''
    const account = text(cmd.account ?? defaultAcct, 'offset account')
    const acctKind = accountKind(db, entityId, account)
    if (kind === 'credit') {
      check(['income', 'expense'].includes(acctKind), 'Choose an income or expense account for a customer credit memo.')
    } else {
      check(acctKind === 'expense', 'Choose an expense account (such as Bad debt expense) for a write-off.')
    }
    const reason = text(cmd.reason, 'reason')
    const amount = integer(cmd.amount, 'adjustment amount in cents', 1, doc.balance)
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    checkPostingChronology(db, doc.eventId, postDate)
    const eventId = journal(db, {
      entityId, type, itemId: null, orderId: null, billId: null, sourceId: doc.eventId,
      qty: 0, amount, party: doc.customer, lot: '', reason: `${ref}: ${reason}`,
      person: text(cmd.person ?? '', 'person', false), department: doc.department, project: doc.project
    }, [[account, amount, 0], ['Accounts receivable', 0, amount]], created, postDate)
    if (targetType === 'arInvoice') {
      db.prepare("UPDATE arInvoices SET paid=paid+?,status=CASE WHEN paid+?=amount THEN 'paid' ELSE 'open' END WHERE id=?")
        .run(amount, amount, targetId)
    }
    return db.prepare(`INSERT INTO arAdjustments(entityId,kind,targetType,targetId,customer,ref,account,amount,reason,eventId,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, kind, targetType, targetId, doc.customer, ref, account, amount, reason, eventId, created).lastInsertRowid
  }

  if (type === 'arReceiptBatch') {
    const bankAccount = text(cmd.bankAccount ?? 'Cash', 'bank account')
    check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a cash or bank account for this customer receipt.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const paymentRef = text(cmd.paymentRef ?? '', 'payment reference', false)
    const notes = text(cmd.notes ?? '', 'notes', false)
    check(Array.isArray(cmd.items) && cmd.items.length >= 1 && cmd.items.length <= 50, 'Select 1 to 50 invoices for this receipt batch.')
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM arReceiptBatches').get().n
    const batchCode = 'RCPT-' + String(nextNum).padStart(4, '0')
    const lineReason = paymentRef ? `${batchCode} · ${paymentRef}` : batchCode
    const seen = new Set()
    const posted = []
    let batchCustomer = null
    let totalAmount = 0
    for (const item of cmd.items) {
      check(item && typeof item === 'object' && !Array.isArray(item), 'Choose valid invoices for the receipt batch.')
      const targetType = item.targetType
      const targetId = integer(item.targetId, 'invoice')
      const key = `${targetType}:${targetId}`
      check(!seen.has(key), 'List each customer invoice once per receipt batch.')
      seen.add(key)
      const doc = targetInvoice(db, entityId, targetType, targetId)
      if (batchCustomer === null) batchCustomer = doc.customer
      else check(doc.customer.toLowerCase() === batchCustomer.toLowerCase(), 'Combine invoices for the same customer in one receipt batch.')
      checkPostingChronology(db, doc.eventId, postDate)
      const applyAmt = integer(item.amount ?? doc.balance, 'receipt amount in cents', 1, doc.balance)
      const eventId = journal(db, {
        entityId, type: 'arReceipt', itemId: null, orderId: null, billId: null, sourceId: doc.eventId,
        qty: 0, amount: applyAmt, party: doc.customer, lot: '', reason: `${lineReason} (${doc.ref})`,
        person: text(cmd.person ?? '', 'person', false), department: doc.department, project: doc.project
      }, [[bankAccount, applyAmt, 0], ['Accounts receivable', 0, applyAmt]], created, postDate)
      if (targetType === 'arInvoice') {
        db.prepare("UPDATE arInvoices SET paid=paid+?,status=CASE WHEN paid+?=amount THEN 'paid' ELSE 'open' END WHERE id=?")
          .run(applyAmt, applyAmt, targetId)
      }
      posted.push({ targetType, targetId, invoiceRef: doc.ref, amount: applyAmt, eventId })
      totalAmount += applyAmt
    }
    const batchId = db.prepare(`INSERT INTO arReceiptBatches(entityId,batchCode,customer,bankAccount,postingDate,totalAmount,count,paymentRef,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, batchCode, batchCustomer, bankAccount, postDate, totalAmount, posted.length, paymentRef, notes, created).lastInsertRowid
    const addLine = db.prepare('INSERT INTO arReceiptLines(batchId,targetType,targetId,invoiceRef,amount,eventId) VALUES(?,?,?,?,?,?)')
    for (const p of posted) addLine.run(batchId, p.targetType, p.targetId, p.invoiceRef, p.amount, p.eventId)
    return batchId
  }

  // arDunningRun
  const asOfDate = day(cmd.asOfDate ?? created.slice(0, 10))
  const graceDays = integer(cmd.graceDays ?? 0, 'grace days', 0, 365)
  const notes = text(cmd.notes ?? '', 'dunning notes', false)
  const asOfMs = Date.parse(asOfDate + 'T00:00:00Z')
  const openDocs = []

  for (const s of db.prepare(`SELECT min(id) AS id, party, due, sum(balance) AS balance
    FROM salesLines WHERE entityId=? AND type='invoice' GROUP BY documentId HAVING sum(balance)>0`).all(entityId)) {
    openDocs.push({
      targetType: 'sales', targetId: s.id, customer: s.party,
      ref: 'INV-' + String(s.id).padStart(4, '0'), due: s.due, balance: s.balance
    })
  }
  for (const a of db.prepare("SELECT * FROM arInvoices WHERE entityId=? AND status='open' AND amount>paid").all(entityId)) {
    openDocs.push({
      targetType: 'arInvoice', targetId: a.id, customer: a.customer,
      ref: a.ref, due: a.due, balance: a.amount - a.paid
    })
  }

  let excludedDisputed = 0
  const groups = new Map()
  for (const d of openDocs) {
    const daysPastDue = Math.round((asOfMs - Date.parse(d.due + 'T00:00:00Z')) / 86400000)
    if (daysPastDue <= graceDays) continue
    if (isArDisputed(db, d.targetType, d.targetId)) {
      excludedDisputed++
      continue
    }
    const key = d.customer.toLowerCase()
    if (!groups.has(key)) groups.set(key, { customer: d.customer, invoices: [], overdueAmount: 0, maxDaysPastDue: 0 })
    const g = groups.get(key)
    g.invoices.push({
      targetType: d.targetType, targetId: d.targetId, ref: d.ref,
      due: d.due, daysPastDue, balance: d.balance
    })
    g.overdueAmount += d.balance
    if (daysPastDue > g.maxDaysPastDue) g.maxDaysPastDue = daysPastDue
  }
  check(groups.size > 0, 'No overdue undisputed invoices qualify for dunning.')

  const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM arDunningRuns').get().n
  const runCode = 'DUN-' + String(nextNum).padStart(4, '0')
  const notices = [...groups.values()].map(g => {
    const ageLevel = g.maxDaysPastDue >= 61 ? 3 : g.maxDaysPastDue >= 31 ? 2 : 1
    const prior = db.prepare('SELECT level FROM arDunningNotices WHERE entityId=? AND customer=? COLLATE NOCASE ORDER BY id DESC LIMIT 1')
      .get(entityId, g.customer)?.level ?? 0
    const level = prior ? Math.max(ageLevel, Math.min(3, prior + 1)) : ageLevel
    return {
      customer: g.customer,
      level,
      invoiceCount: g.invoices.length,
      overdueAmount: g.overdueAmount,
      maxDaysPastDue: g.maxDaysPastDue,
      details: JSON.stringify(g.invoices)
    }
  })
  const totalOverdue = notices.reduce((s, n) => s + n.overdueAmount, 0)
  const runId = db.prepare(`INSERT INTO arDunningRuns(entityId,runCode,asOfDate,graceDays,noticeCount,totalOverdue,excludedDisputed,notes,operator,created)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(entityId, runCode, asOfDate, graceDays, notices.length, totalOverdue, excludedDisputed, notes, '', created).lastInsertRowid
  const addNotice = db.prepare(`INSERT INTO arDunningNotices(runId,entityId,customer,level,invoiceCount,overdueAmount,maxDaysPastDue,details)
    VALUES(?,?,?,?,?,?,?,?)`)
  for (const n of notices) addNotice.run(runId, entityId, n.customer, n.level, n.invoiceCount, n.overdueAmount, n.maxDaysPastDue, n.details)
  return runId
}
