import { check, integer, text } from './validation.mjs'
import { accountKind, day } from './finance.mjs'
import { buildAmortizationSchedule } from './web/treasury.js'

export const treasuryTypes = [
  'treasuryTransfer',
  'debtCreate',
  'debtPayment',
  'forecastItemSave',
  'forecastItemDelete'
]

export const trSchemaVersion = 22

const validFacilityTypes = ['term_loan', 'credit_line', 'equipment_note']
const validCertainty = ['committed', 'probable', 'upside']

export function initTreasury(db) {
  db.exec(`
    CREATE TABLE bankTransfers (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      transferNo TEXT NOT NULL COLLATE NOCASE,
      fromBank TEXT NOT NULL,
      toBank TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
      transferDate TEXT NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, transferNo)
    ) STRICT;
    CREATE TABLE debtFacilities (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      facilityNo TEXT NOT NULL COLLATE NOCASE,
      lender TEXT NOT NULL,
      facilityType TEXT NOT NULL CHECK(facilityType IN ('term_loan','credit_line','equipment_note')),
      bankAccount TEXT NOT NULL,
      originalPrincipal INTEGER NOT NULL CHECK(originalPrincipal BETWEEN 1 AND 100000000000),
      remainingPrincipal INTEGER NOT NULL CHECK(remainingPrincipal BETWEEN 0 AND originalPrincipal),
      annualRateBps INTEGER NOT NULL DEFAULT 0 CHECK(annualRateBps BETWEEN 0 AND 10000),
      termMonths INTEGER NOT NULL CHECK(termMonths BETWEEN 1 AND 360),
      startDate TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paid_off')),
      drawEventId INTEGER NOT NULL UNIQUE REFERENCES events,
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, facilityNo)
    ) STRICT;
    CREATE TABLE debtSchedules (
      id INTEGER PRIMARY KEY,
      facilityId INTEGER NOT NULL REFERENCES debtFacilities,
      installmentNo INTEGER NOT NULL CHECK(installmentNo >= 1),
      dueDate TEXT NOT NULL,
      principalDue INTEGER NOT NULL CHECK(principalDue >= 0),
      interestDue INTEGER NOT NULL CHECK(interestDue >= 0),
      totalPayment INTEGER NOT NULL CHECK(totalPayment = principalDue + interestDue),
      endingBalance INTEGER NOT NULL CHECK(endingBalance >= 0),
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','paid')),
      paidEventId INTEGER REFERENCES events,
      UNIQUE(facilityId, installmentNo)
    ) STRICT;
    CREATE TABLE cashForecastItems (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      direction TEXT NOT NULL CHECK(direction IN ('inflow','outflow')),
      expectedDate TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
      certainty TEXT NOT NULL DEFAULT 'probable' CHECK(certainty IN ('committed','probable','upside')),
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 22;
  `)
}

export function treasuryState(db) {
  return {
    bankTransfers: db.prepare('SELECT * FROM bankTransfers ORDER BY id').all(),
    debtFacilities: db.prepare('SELECT * FROM debtFacilities ORDER BY id').all(),
    debtSchedules: db.prepare('SELECT * FROM debtSchedules ORDER BY id').all(),
    cashForecastItems: db.prepare('SELECT * FROM cashForecastItems ORDER BY id').all()
  }
}

export function treasury(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'treasuryTransfer') {
    const fromBank = text(cmd.fromBank, 'source bank account')
    const toBank = text(cmd.toBank, 'destination bank account')
    check(fromBank !== toBank, 'Choose two different bank accounts.')
    check(accountKind(db, entityId, fromBank) === 'bank' && accountKind(db, entityId, toBank) === 'bank',
      'Choose bank accounts defined for this company.')
    const amount = integer(cmd.amount, 'transfer amount in cents', 1, 100000000000)
    const transferDate = day(cmd.transferDate ?? created.slice(0, 10))
    const reference = text(cmd.reference ?? '', 'transfer reference', false)
    const notes = text(cmd.notes ?? '', 'notes', false)
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM bankTransfers WHERE entityId=?').get(entityId).n
    const transferNo = text(cmd.transferNo ?? '', 'transfer number', false) || ('TRF-' + String(nextNum).padStart(4, '0'))
    const eventId = journal(db, {
      entityId, type: 'treasuryTransfer', itemId: null, orderId: null, billId: null,
      qty: 0, amount, party: `${fromBank} -> ${toBank}`, lot: '',
      reason: `${transferNo}: ${notes || reference || 'Bank transfer'}`,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, [[toBank, amount, 0], [fromBank, 0, amount]], created, transferDate)

    return db.prepare(`INSERT INTO bankTransfers(
      entityId,transferNo,fromBank,toBank,amount,transferDate,reference,notes,eventId,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, transferNo, fromBank, toBank, amount, transferDate, reference, notes, eventId, created).lastInsertRowid
  }

  if (type === 'debtCreate') {
    const lender = text(cmd.lender, 'lender name')
    const facilityType = cmd.facilityType ?? 'term_loan'
    check(validFacilityTypes.includes(facilityType), 'Choose a valid debt facility type.')
    const bankAccount = text(cmd.bankAccount ?? 'Cash', 'deposit bank account')
    check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a bank account in this company.')
    const principal = integer(cmd.principal, 'principal in cents', 1, 100000000000)
    const annualRateBps = integer(cmd.annualRateBps ?? 0, 'annual rate in basis points', 0, 10000)
    const termMonths = integer(cmd.termMonths, 'term in months', 1, 360)
    const startDate = day(cmd.startDate ?? created.slice(0, 10))
    const notes = text(cmd.notes ?? '', 'notes', false)
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM debtFacilities WHERE entityId=?').get(entityId).n
    const facilityNo = text(cmd.facilityNo ?? '', 'facility number', false) || ('LOAN-' + String(nextNum).padStart(4, '0'))

    const schedule = buildAmortizationSchedule(principal, annualRateBps, termMonths, startDate)
    const drawEventId = journal(db, {
      entityId, type: 'debtDraw', itemId: null, orderId: null, billId: null,
      qty: 0, amount: principal, party: lender, lot: '',
      reason: `${facilityNo}: ${facilityType} proceeds`,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, [[bankAccount, principal, 0], ['Debt & loans payable', 0, principal]], created, startDate)

    const facilityId = db.prepare(`INSERT INTO debtFacilities(
      entityId,facilityNo,lender,facilityType,bankAccount,originalPrincipal,remainingPrincipal,annualRateBps,termMonths,startDate,status,drawEventId,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,'active',?,?,'',?)`)
      .run(entityId, facilityNo, lender, facilityType, bankAccount, principal, principal, annualRateBps, termMonths, startDate, drawEventId, notes, created).lastInsertRowid

    const insSched = db.prepare(`INSERT INTO debtSchedules(
      facilityId,installmentNo,dueDate,principalDue,interestDue,totalPayment,endingBalance,status,paidEventId)
      VALUES(?,?,?,?,?,?,?,'scheduled',null)`)
    for (const row of schedule) {
      insSched.run(facilityId, row.installmentNo, row.dueDate, row.principalDue, row.interestDue, row.totalPayment, row.endingBalance)
    }
    return facilityId
  }

  if (type === 'debtPayment') {
    const facilityId = integer(cmd.facilityId, 'debt facility')
    const fac = db.prepare('SELECT * FROM debtFacilities WHERE id=? AND entityId=?').get(facilityId, entityId)
    check(fac && fac.status === 'active' && fac.remainingPrincipal > 0, 'Choose an active debt facility with remaining principal.')
    const bankAccount = text(cmd.bankAccount ?? fac.bankAccount, 'bank account')
    check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a bank account in this company.')
    const sched = cmd.scheduleId != null
      ? db.prepare("SELECT * FROM debtSchedules WHERE id=? AND facilityId=? AND status='scheduled'").get(integer(cmd.scheduleId, 'installment'), facilityId)
      : db.prepare("SELECT * FROM debtSchedules WHERE facilityId=? AND status='scheduled' ORDER BY installmentNo LIMIT 1").get(facilityId)
    check(sched, 'No unpaid scheduled installments remain on this facility.')

    const principalPaid = integer(cmd.principalPaid ?? sched.principalDue, 'principal payment in cents', 1, fac.remainingPrincipal)
    const interestPaid = integer(cmd.interestPaid ?? sched.interestDue, 'interest payment in cents', 0, 10000000000)
    const totalPaid = principalPaid + interestPaid
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const notes = text(cmd.notes ?? '', 'notes', false)

    const entries = [['Debt & loans payable', principalPaid, 0]]
    if (interestPaid > 0) entries.push(['Interest expense', interestPaid, 0])
    entries.push([bankAccount, 0, totalPaid])

    const eventId = journal(db, {
      entityId, type: 'debtPayment', itemId: null, orderId: null, billId: null,
      sourceId: fac.drawEventId, qty: 0, amount: totalPaid, party: fac.lender, lot: '',
      reason: notes || `${fac.facilityNo} Installment #${sched.installmentNo}`,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, entries, created, postDate)

    db.prepare("UPDATE debtSchedules SET status='paid',paidEventId=? WHERE id=?").run(eventId, sched.id)
    db.prepare(`UPDATE debtFacilities SET remainingPrincipal=remainingPrincipal-?,
      status=CASE WHEN remainingPrincipal-?=0 THEN 'paid_off' ELSE 'active' END WHERE id=?`)
      .run(principalPaid, principalPaid, facilityId)
    return facilityId
  }

  if (type === 'forecastItemSave') {
    const direction = cmd.direction
    check(direction === 'inflow' || direction === 'outflow', 'Choose cash inflow or cash outflow.')
    const expectedDate = day(cmd.expectedDate)
    const category = text(cmd.category, 'category')
    const description = text(cmd.description, 'description')
    const amount = integer(cmd.amount, 'amount in cents', 1, 100000000000)
    const certainty = cmd.certainty ?? 'probable'
    check(validCertainty.includes(certainty), 'Choose committed, probable or upside certainty.')
    return db.prepare(`INSERT INTO cashForecastItems(entityId,direction,expectedDate,category,description,amount,certainty,operator,created)
      VALUES(?,?,?,?,?,?,?,'',?)`)
      .run(entityId, direction, expectedDate, category, description, amount, certainty, created).lastInsertRowid
  }

  if (type === 'forecastItemDelete') {
    const memoId = integer(cmd.memoId, 'forecast memo')
    const row = db.prepare('SELECT id FROM cashForecastItems WHERE id=? AND entityId=?').get(memoId, entityId)
    check(row, 'Unknown forecast memo for this company.')
    db.prepare('DELETE FROM cashForecastItems WHERE id=?').run(memoId)
    return memoId
  }

  check(false, 'Unknown treasury transaction type.')
}

export function verifyTreasury(db, version = trSchemaVersion) {
  if (version < trSchemaVersion) return

  for (const t of db.prepare('SELECT * FROM bankTransfers').all()) {
    day(t.transferDate)
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(t.eventId)
    if (!ev || ev.entityId !== t.entityId || ev.type !== 'treasuryTransfer' || ev.amount !== t.amount) {
      throw new Error('Bank transfer journal link is invalid.')
    }
  }

  for (const f of db.prepare('SELECT * FROM debtFacilities').all()) {
    day(f.startDate)
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(f.drawEventId)
    if (!ev || ev.entityId !== f.entityId || ev.type !== 'debtDraw' || ev.amount !== f.originalPrincipal) {
      throw new Error('Debt facility drawdown journal link is invalid.')
    }
    const scheds = db.prepare('SELECT * FROM debtSchedules WHERE facilityId=?').all(f.id)
    if (scheds.length !== f.termMonths) throw new Error('Debt schedule term count does not match facility.')
    const paidPrincipalGL = db.prepare(`SELECT coalesce(sum(l.debit),0) AS s FROM lines l
      JOIN events e ON e.id=l.eventId WHERE e.sourceId=? AND e.type='debtPayment' AND l.account='Debt & loans payable'`).get(f.drawEventId).s
    if (f.originalPrincipal - f.remainingPrincipal !== paidPrincipalGL) {
      throw new Error('Debt facility principal balance does not match payment journal entries.')
    }
    if ((f.status === 'paid_off') !== (f.remainingPrincipal === 0)) {
      throw new Error('Debt facility status is inconsistent with remaining principal.')
    }
  }

  for (const e of db.prepare('SELECT id FROM entities').all()) {
    const subDebt = db.prepare('SELECT coalesce(sum(remainingPrincipal),0) AS s FROM debtFacilities WHERE entityId=?').get(e.id).s
    const glDebt = db.prepare(`SELECT coalesce(sum(l.credit-l.debit),0) AS s FROM lines l
      JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account='Debt & loans payable'`).get(e.id).s
    if (subDebt !== glDebt) throw new Error('Debt facility balances do not match Debt & loans payable journal.')
  }

  for (const m of db.prepare('SELECT * FROM cashForecastItems').all()) day(m.expectedDate)
}
