import { check, integer, text } from './validation.mjs'
import { accountKind, day, dueDate } from './finance.mjs'

export const payablesTypes = ['apVoucher', 'apVoucherPay', 'apVoucherVoid', 'apHold', 'apCredit', 'apPaymentRun']

export function initPayables(db) {
  db.exec(`
    CREATE TABLE apVouchers (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      supplier TEXT NOT NULL COLLATE NOCASE,
      ref TEXT NOT NULL COLLATE NOCASE,
      description TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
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
    CREATE UNIQUE INDEX apVoucherRef ON apVouchers(entityId, supplier, ref) WHERE status <> 'voided';
    CREATE TABLE apVoucherLines (
      id INTEGER PRIMARY KEY,
      voucherId INTEGER NOT NULL REFERENCES apVouchers,
      account TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      memo TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE apHolds (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      targetType TEXT NOT NULL CHECK(targetType IN ('bill','voucher')),
      targetId INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('hold','release')),
      code TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE apCredits (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      targetType TEXT NOT NULL CHECK(targetType IN ('bill','voucher')),
      targetId INTEGER NOT NULL,
      supplier TEXT NOT NULL,
      ref TEXT NOT NULL COLLATE NOCASE,
      account TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      reason TEXT NOT NULL,
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, supplier, ref)
    ) STRICT;
    CREATE TABLE paymentRuns (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      runCode TEXT NOT NULL COLLATE NOCASE,
      bankAccount TEXT NOT NULL,
      postingDate TEXT NOT NULL,
      totalAmount INTEGER NOT NULL CHECK(totalAmount >= 1),
      count INTEGER NOT NULL CHECK(count >= 1),
      ref TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, runCode)
    ) STRICT;
    CREATE TABLE paymentRunLines (
      id INTEGER PRIMARY KEY,
      runId INTEGER NOT NULL REFERENCES paymentRuns,
      targetType TEXT NOT NULL CHECK(targetType IN ('bill','voucher')),
      targetId INTEGER NOT NULL,
      supplier TEXT NOT NULL,
      invoiceRef TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      eventId INTEGER NOT NULL UNIQUE REFERENCES events
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 20;
  `)
}

export function isApOnHold(db, targetType, targetId) {
  return db.prepare('SELECT action FROM apHolds WHERE targetType=? AND targetId=? ORDER BY id DESC LIMIT 1')
    .get(targetType, targetId)?.action === 'hold'
}

export function payablesState(db) {
  return {
    apVouchers: db.prepare('SELECT * FROM apVouchers ORDER BY id').all(),
    apVoucherLines: db.prepare('SELECT * FROM apVoucherLines ORDER BY id').all(),
    apHolds: db.prepare('SELECT * FROM apHolds ORDER BY id').all(),
    apCredits: db.prepare('SELECT * FROM apCredits ORDER BY id').all(),
    paymentRuns: db.prepare('SELECT * FROM paymentRuns ORDER BY id').all(),
    paymentRunLines: db.prepare('SELECT * FROM paymentRunLines ORDER BY id').all()
  }
}

export function verifyPayables(db, version = 20) {
  if (version < 20) return
  for (const v of db.prepare('SELECT * FROM apVouchers').all()) {
    day(v.due)
    const vLines = db.prepare('SELECT * FROM apVoucherLines WHERE voucherId=?').all(v.id)
    if (!vLines.length || vLines.reduce((s, l) => s + l.amount, 0) !== v.amount) {
      throw new Error('Expense voucher lines do not match the voucher total.')
    }
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(v.eventId)
    if (!ev || ev.entityId !== v.entityId || ev.type !== 'apVoucher') {
      throw new Error('Expense voucher event reference is invalid.')
    }
    if (v.status === 'voided') {
      const ve = v.voidEventId != null && db.prepare('SELECT * FROM events WHERE id=?').get(v.voidEventId)
      if (!ve || ve.entityId !== v.entityId || ve.type !== 'apVoucherVoid' || v.paid !== 0) {
        throw new Error('Voided expense voucher state is inconsistent.')
      }
    } else if (v.voidEventId != null) {
      throw new Error('Active expense voucher cannot reference a void entry.')
    }
    const settled = db.prepare(`SELECT coalesce(sum(amount),0) AS s FROM events
      WHERE sourceId=? AND type IN ('apVoucherPay','apCredit')`).get(v.eventId).s
    if (settled !== v.paid || ((v.status === 'paid') !== (v.paid === v.amount) && v.status !== 'voided')) {
      throw new Error('Expense voucher paid balance does not match journal activity.')
    }
  }
  for (const e of db.prepare('SELECT id FROM entities').all()) {
    const billsAp = db.prepare('SELECT coalesce(sum(balance),0) AS s FROM billBalances WHERE entityId=?').get(e.id).s
    const vouchersAp = db.prepare("SELECT coalesce(sum(amount-paid),0) AS s FROM apVouchers WHERE entityId=? AND status<>'voided'").get(e.id).s
    const glAp = db.prepare(`SELECT coalesce(sum(l.credit-l.debit),0) AS s FROM lines l
      JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account='Accounts payable'`).get(e.id).s
    if (billsAp + vouchersAp !== glAp) {
      throw new Error('Supplier bills and vouchers do not match the Accounts payable journal.')
    }
  }
  const holdSeq = new Map()
  for (const h of db.prepare('SELECT * FROM apHolds ORDER BY targetType,targetId,id').iterate()) {
    const target = h.targetType === 'bill'
      ? db.prepare('SELECT entityId FROM bills WHERE id=?').get(h.targetId)
      : db.prepare('SELECT entityId FROM apVouchers WHERE id=?').get(h.targetId)
    if (!target || target.entityId !== h.entityId) throw new Error('Payment hold target does not belong to its company.')
    const k = `${h.targetType}:${h.targetId}`
    const prev = holdSeq.get(k) ?? 'release'
    if (h.action === prev) throw new Error('Payment hold log has an invalid hold or release sequence.')
    holdSeq.set(k, h.action)
  }
  for (const c of db.prepare('SELECT * FROM apCredits').all()) {
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(c.eventId)
    if (!ev || ev.entityId !== c.entityId || ev.type !== 'apCredit') {
      throw new Error('Supplier credit memo journal link is invalid.')
    }
  }
  for (const r of db.prepare('SELECT * FROM paymentRuns').all()) {
    day(r.postingDate)
    const rLines = db.prepare('SELECT * FROM paymentRunLines WHERE runId=?').all(r.id)
    if (rLines.length !== r.count || rLines.reduce((s, l) => s + l.amount, 0) !== r.totalAmount) {
      throw new Error('Payment run totals do not match payment run lines.')
    }
    for (const l of rLines) {
      const ev = db.prepare('SELECT * FROM events WHERE id=?').get(l.eventId)
      const expectedType = l.targetType === 'bill' ? 'pay' : 'apVoucherPay'
      if (!ev || ev.entityId !== r.entityId || ev.type !== expectedType || ev.amount !== l.amount) {
        throw new Error('Payment run line journal reference is invalid.')
      }
    }
  }
}

function payVoucher(db, entityId, voucherId, amount, bankAccount, postDate, reason, person, journal, created) {
  const v = db.prepare('SELECT * FROM apVouchers WHERE id=? AND entityId=?').get(voucherId, entityId)
  check(v, 'Unknown supplier voucher for this company.')
  check(v.status === 'open', 'This supplier voucher is not open for payment.')
  check(!isApOnHold(db, 'voucher', voucherId), 'This supplier bill is on payment hold. Release the hold before paying.')
  const remaining = v.amount - v.paid
  check(remaining > 0, 'This supplier voucher has already been settled.')
  const paidAmt = integer(amount ?? remaining, 'payment in cents', 1, remaining)
  const bank = text(bankAccount ?? 'Cash', 'bank account')
  check(accountKind(db, entityId, bank) === 'bank', 'Choose a cash or bank account for payment.')
  const eventId = journal(db, {
    entityId, type: 'apVoucherPay', itemId: null, orderId: null, billId: null, sourceId: v.eventId,
    qty: 0, amount: paidAmt, party: v.supplier, lot: '', reason: reason || ('Pay ' + v.ref),
    person: text(person ?? '', 'person', false), department: v.department, project: v.project
  }, [['Accounts payable', paidAmt, 0], [bank, 0, paidAmt]], created, postDate)
  db.prepare("UPDATE apVouchers SET paid=paid+?,status=CASE WHEN paid+?=amount THEN 'paid' ELSE 'open' END WHERE id=?")
    .run(paidAmt, paidAmt, voucherId)
  return { eventId, supplier: v.supplier, invoiceRef: v.ref, amount: paidAmt }
}

export function payables(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'apVoucher') {
    const supplier = text(cmd.supplier, 'supplier')
    const ref = text(cmd.ref, 'invoice reference')
    const description = text(cmd.description, 'description')
    check(!db.prepare(`SELECT b.id FROM bills b JOIN events e ON e.orderId=b.orderId AND e.type='order'
      WHERE b.entityId=? AND NOT b.voided AND e.party=? COLLATE NOCASE AND b.ref=?`).get(entityId, supplier, ref),
      'That invoice reference already exists on a purchase order bill for this supplier.')
    check(!db.prepare("SELECT id FROM apVouchers WHERE entityId=? AND supplier=? COLLATE NOCASE AND ref=? AND status<>'voided'")
      .get(entityId, supplier, ref), 'That invoice reference already exists for this supplier.')
    check(Array.isArray(cmd.lines) && cmd.lines.length >= 1 && cmd.lines.length <= 50, 'Enter 1 to 50 expense distribution lines.')
    const seen = new Set()
    const cleanLines = []
    let total = 0
    for (const l of cmd.lines) {
      check(l && typeof l === 'object' && !Array.isArray(l), 'Enter valid distribution lines.')
      const account = text(l.account, 'account')
      check(!seen.has(account), 'Combine amounts using the same account.')
      seen.add(account)
      const kind = accountKind(db, entityId, account)
      check(['expense', 'asset'].includes(kind), 'Choose an expense or asset account for voucher lines.')
      const amount = integer(l.amount, 'line amount in cents', 1, 100000000000)
      cleanLines.push({ account, amount, memo: text(l.memo ?? '', 'memo', false) })
      total += amount
    }
    const contactTerms = db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='supplier' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
      .get(entityId, supplier)?.terms ?? 0
    const terms = cmd.terms !== undefined ? integer(cmd.terms, 'payment terms', 0, 3650) : contactTerms
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const due = dueDate(postDate, terms)
    const department = text(cmd.department ?? '', 'department', false)
    const project = text(cmd.project ?? '', 'project', false)
    const entries = [...cleanLines.map(l => [l.account, l.amount, 0]), ['Accounts payable', 0, total]]
    const eventId = journal(db, {
      entityId, type: 'apVoucher', itemId: null, orderId: null, billId: null,
      qty: 0, amount: total, party: supplier, lot: '', reason: `${ref}: ${description}`,
      person: text(cmd.person ?? '', 'person', false), department, project
    }, entries, created, postDate)
    const voucherId = db.prepare(`INSERT INTO apVouchers(entityId,supplier,ref,description,amount,paid,terms,due,department,project,notes,status,eventId,voidEventId,operator,created)
      VALUES(?,?,?,?,?,0,?,?,?,?,'','open',?,null,'',?)`)
      .run(entityId, supplier, ref, description, total, terms, due, department, project, eventId, created).lastInsertRowid
    if (cmd.notes) db.prepare('UPDATE apVouchers SET notes=? WHERE id=?').run(text(cmd.notes, 'notes', false), voucherId)
    const addLine = db.prepare('INSERT INTO apVoucherLines(voucherId,account,amount,memo) VALUES(?,?,?,?)')
    for (const l of cleanLines) addLine.run(voucherId, l.account, l.amount, l.memo)
    return voucherId
  }

  if (type === 'apVoucherPay') {
    const voucherId = integer(cmd.voucherId, 'supplier voucher')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const reason = text(cmd.reason ?? '', 'reference', false)
    return payVoucher(db, entityId, voucherId, cmd.amount, cmd.bankAccount, postDate, reason, cmd.person, journal, created).eventId
  }

  if (type === 'apVoucherVoid') {
    const voucherId = integer(cmd.voucherId, 'supplier voucher')
    const v = db.prepare('SELECT * FROM apVouchers WHERE id=? AND entityId=?').get(voucherId, entityId)
    check(v, 'Unknown supplier voucher for this company.')
    check(v.status === 'open' && v.paid === 0, 'Only unpaid, uncredited vouchers can be voided.')
    check(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='freightSettlements'").get() ||
      !db.prepare('SELECT 1 FROM freightSettlements WHERE voucherId=?').get(voucherId),
      'Cannot void a carrier invoice linked to a landed cost settlement.')
    const reason = text(cmd.reason, 'void reason')
    const vLines = db.prepare('SELECT * FROM apVoucherLines WHERE voucherId=? ORDER BY id').all(voucherId)
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const entries = [['Accounts payable', v.amount, 0], ...vLines.map(l => [l.account, 0, l.amount])]
    const voidEventId = journal(db, {
      entityId, type: 'apVoucherVoid', itemId: null, orderId: null, billId: null, sourceId: v.eventId,
      qty: 0, amount: v.amount, party: v.supplier, lot: '', reason,
      person: text(cmd.person ?? '', 'person', false), department: v.department, project: v.project
    }, entries, created, postDate)
    db.prepare("UPDATE apVouchers SET status='voided',voidEventId=? WHERE id=?").run(voidEventId, voucherId)
    return voidEventId
  }

  if (type === 'apHold') {
    const targetType = cmd.targetType
    check(targetType === 'bill' || targetType === 'voucher', 'Choose a supplier bill or voucher.')
    const targetId = integer(cmd.targetId, 'bill')
    const action = cmd.action
    check(action === 'hold' || action === 'release', 'Choose hold or release.')
    const code = text(cmd.code ?? '', 'hold code', false)
    const reason = text(cmd.reason, 'reason')
    if (targetType === 'bill') {
      const b = db.prepare('SELECT * FROM billBalances WHERE id=? AND entityId=?').get(targetId, entityId)
      check(b && !b.voided && !b.paid && b.balance > 0, 'Choose an open unpaid supplier bill.')
    } else {
      const v = db.prepare('SELECT * FROM apVouchers WHERE id=? AND entityId=?').get(targetId, entityId)
      check(v && v.status === 'open' && v.amount - v.paid > 0, 'Choose an open unpaid expense voucher.')
    }
    const held = isApOnHold(db, targetType, targetId)
    if (action === 'hold') check(!held, 'This supplier bill is already on payment hold.')
    else check(held, 'This supplier bill is not on payment hold.')
    return db.prepare('INSERT INTO apHolds(entityId,targetType,targetId,action,code,reason,operator,created) VALUES(?,?,?,?,?,?,?,?)')
      .run(entityId, targetType, targetId, action, code, reason, '', created).lastInsertRowid
  }

  if (type === 'apCredit') {
    const targetType = cmd.targetType
    check(targetType === 'bill' || targetType === 'voucher', 'Choose a supplier bill or voucher.')
    const targetId = integer(cmd.targetId, 'bill')
    const ref = text(cmd.ref, 'credit memo reference')
    const account = text(cmd.account, 'offset account')
    const reason = text(cmd.reason, 'reason')
    const kind = accountKind(db, entityId, account)
    check(['expense', 'asset'].includes(kind), 'Choose an expense or asset offset account.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    let supplier, amount, eventId
    if (targetType === 'bill') {
      const bill = db.prepare('SELECT * FROM billBalances WHERE id=? AND entityId=?').get(targetId, entityId)
      check(bill && !bill.voided && !bill.paid && bill.balance > 0, 'Choose an open unpaid supplier bill.')
      const orig = db.prepare("SELECT * FROM events WHERE entityId=? AND type='bill' AND billId=?").get(entityId, targetId)
      supplier = orig.party
      amount = integer(cmd.amount, 'credit amount in cents', 1, bill.balance)
      eventId = journal(db, {
        entityId, type: 'apCredit', itemId: orig.itemId, orderId: bill.orderId, billId: bill.id,
        qty: 0, amount, party: supplier, lot: '', reason: `${ref}: ${reason}`,
        person: text(cmd.person ?? '', 'person', false), department: orig.department, project: orig.project
      }, [['Accounts payable', amount, 0], [account, 0, amount]], created, postDate)
      if (amount === bill.balance) db.prepare('UPDATE bills SET paid=1 WHERE id=?').run(bill.id)
    } else {
      const v = db.prepare('SELECT * FROM apVouchers WHERE id=? AND entityId=?').get(targetId, entityId)
      check(v && v.status === 'open', 'Choose an open expense voucher.')
      const rem = v.amount - v.paid
      check(rem > 0, 'This supplier voucher has already been settled.')
      supplier = v.supplier
      amount = integer(cmd.amount, 'credit amount in cents', 1, rem)
      eventId = journal(db, {
        entityId, type: 'apCredit', itemId: null, orderId: null, billId: null, sourceId: v.eventId,
        qty: 0, amount, party: supplier, lot: '', reason: `${ref}: ${reason}`,
        person: text(cmd.person ?? '', 'person', false), department: v.department, project: v.project
      }, [['Accounts payable', amount, 0], [account, 0, amount]], created, postDate)
      db.prepare("UPDATE apVouchers SET paid=paid+?,status=CASE WHEN paid+?=amount THEN 'paid' ELSE 'open' END WHERE id=?")
        .run(amount, amount, targetId)
    }
    return db.prepare(`INSERT INTO apCredits(entityId,targetType,targetId,supplier,ref,account,amount,reason,eventId,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,'',?)`).run(entityId, targetType, targetId, supplier, ref, account, amount, reason, eventId, created).lastInsertRowid
  }

  // apPaymentRun
  const bankAccount = text(cmd.bankAccount ?? 'Cash', 'bank account')
  check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a cash or bank account for this payment run.')
  const postDate = day(cmd.postingDate ?? created.slice(0, 10))
  const ref = text(cmd.ref ?? '', 'payment run reference', false)
  const notes = text(cmd.notes ?? '', 'notes', false)
  check(Array.isArray(cmd.items) && cmd.items.length >= 1 && cmd.items.length <= 200, 'Select 1 to 200 bills for this payment run.')
  const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM paymentRuns').get().n
  const runCode = 'RUN-' + String(nextNum).padStart(4, '0')
  const lineReason = ref ? `${runCode} · ${ref}` : runCode
  const seen = new Set()
  const posted = []
  let totalAmount = 0
  for (const item of cmd.items) {
    check(item && typeof item === 'object' && !Array.isArray(item), 'Choose valid bills for the payment run.')
    const targetType = item.targetType
    check(targetType === 'bill' || targetType === 'voucher', 'Choose a supplier bill or voucher.')
    const targetId = integer(item.targetId, 'bill')
    const key = `${targetType}:${targetId}`
    check(!seen.has(key), 'List each supplier bill once per payment run.')
    seen.add(key)
    if (targetType === 'bill') {
      const bill = db.prepare('SELECT * FROM billBalances WHERE id=? AND entityId=?').get(targetId, entityId)
      check(bill && !bill.voided && !bill.paid && bill.balance > 0, 'Choose open unpaid bills for the payment run.')
      check(!isApOnHold(db, 'bill', targetId), 'One or more selected bills are on payment hold.')
      const payAmt = integer(item.amount ?? bill.balance, 'payment in cents', 1, bill.balance)
      const orig = db.prepare("SELECT * FROM events WHERE entityId=? AND type='bill' AND billId=?").get(entityId, targetId)
      db.prepare('UPDATE bills SET paid=? WHERE id=?').run(Number(payAmt === bill.balance), targetId)
      const eventId = journal(db, {
        entityId, type: 'pay', itemId: orig.itemId, orderId: bill.orderId, billId: bill.id,
        qty: bill.qty, amount: payAmt, party: orig.party, lot: '', reason: lineReason,
        person: text(cmd.person ?? '', 'person', false), department: orig.department, project: orig.project
      }, [['Accounts payable', payAmt, 0], [bankAccount, 0, payAmt]], created, postDate)
      posted.push({ targetType, targetId, supplier: orig.party, invoiceRef: bill.ref, amount: payAmt, eventId })
      totalAmount += payAmt
    } else {
      const res = payVoucher(db, entityId, targetId, item.amount, bankAccount, postDate, lineReason, cmd.person, journal, created)
      posted.push({ targetType, targetId, supplier: res.supplier, invoiceRef: res.invoiceRef, amount: res.amount, eventId: res.eventId })
      totalAmount += res.amount
    }
  }
  const runId = db.prepare(`INSERT INTO paymentRuns(entityId,runCode,bankAccount,postingDate,totalAmount,count,ref,notes,operator,created)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(entityId, runCode, bankAccount, postDate, totalAmount, posted.length, ref, notes, '', created).lastInsertRowid
  const addLine = db.prepare('INSERT INTO paymentRunLines(runId,targetType,targetId,supplier,invoiceRef,amount,eventId) VALUES(?,?,?,?,?,?,?)')
  for (const p of posted) addLine.run(runId, p.targetType, p.targetId, p.supplier, p.invoiceRef, p.amount, p.eventId)
  return runId
}
