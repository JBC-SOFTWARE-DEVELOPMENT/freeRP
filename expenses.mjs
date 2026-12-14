import { check, integer, text } from './validation.mjs'
import { accountKind, day } from './finance.mjs'
import { auditExpenseLine, computeMileageCents } from './web/expenses.js'

export const expenseTypes = [
  'expensePolicy',
  'cardImport',
  'expenseSubmit',
  'expenseReview',
  'expensePost',
  'expenseReimburse',
  'cardSettle'
]

export const expSchemaVersion = 22

const validCategories = ['travel', 'lodging', 'meals', 'mileage', 'office', 'software', 'other']

export function initExpenses(db) {
  db.exec(`
    CREATE TABLE expensePolicies (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      category TEXT NOT NULL CHECK(category IN ('travel','lodging','meals','mileage','office','software','other')),
      account TEXT NOT NULL,
      maxLineAmount INTEGER NOT NULL DEFAULT 0 CHECK(maxLineAmount >= 0),
      receiptThreshold INTEGER NOT NULL DEFAULT 0 CHECK(receiptThreshold >= 0),
      mileageRate INTEGER NOT NULL DEFAULT 70 CHECK(mileageRate >= 0),
      operator TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL,
      UNIQUE(entityId, category)
    ) STRICT;
    CREATE TABLE cardTransactions (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      cardRef TEXT NOT NULL COLLATE NOCASE,
      cardholder TEXT NOT NULL,
      last4 TEXT NOT NULL,
      txDate TEXT NOT NULL,
      merchant TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('travel','lodging','meals','mileage','office','software','other')),
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
      status TEXT NOT NULL DEFAULT 'unmatched' CHECK(status IN ('unmatched','matched','settled')),
      matchedReportId INTEGER,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, cardRef)
    ) STRICT;
    CREATE TABLE expenseReports (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      reportNo TEXT NOT NULL COLLATE NOCASE,
      employee TEXT NOT NULL,
      title TEXT NOT NULL,
      reportDate TEXT NOT NULL,
      department TEXT NOT NULL DEFAULT '',
      project TEXT NOT NULL DEFAULT '',
      totalAmount INTEGER NOT NULL CHECK(totalAmount >= 1),
      personalTotal INTEGER NOT NULL DEFAULT 0 CHECK(personalTotal >= 0),
      cardTotal INTEGER NOT NULL DEFAULT 0 CHECK(cardTotal >= 0 AND cardTotal + personalTotal = totalAmount),
      reimbursedAmount INTEGER NOT NULL DEFAULT 0 CHECK(reimbursedAmount >= 0 AND reimbursedAmount <= personalTotal),
      policyFlagCount INTEGER NOT NULL DEFAULT 0 CHECK(policyFlagCount >= 0),
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','approved','rejected','posted','reimbursed')),
      reviewNotes TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      postEventId INTEGER REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      reviewedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, reportNo)
    ) STRICT;
    CREATE TABLE expenseLines (
      id INTEGER PRIMARY KEY,
      reportId INTEGER NOT NULL REFERENCES expenseReports,
      category TEXT NOT NULL CHECK(category IN ('travel','lodging','meals','mileage','office','software','other')),
      txDate TEXT NOT NULL,
      merchant TEXT NOT NULL,
      paymentSource TEXT NOT NULL CHECK(paymentSource IN ('personal','corporate_card')),
      cardTxId INTEGER REFERENCES cardTransactions,
      miles INTEGER NOT NULL DEFAULT 0 CHECK(miles >= 0),
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
      account TEXT NOT NULL,
      receiptRef TEXT NOT NULL DEFAULT '',
      policyWarning TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE cardSettlements (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      bankAccount TEXT NOT NULL,
      statementRef TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      postingDate TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 22;
  `)
}

export function expensesState(db) {
  return {
    expensePolicies: db.prepare('SELECT * FROM expensePolicies ORDER BY id').all(),
    cardTransactions: db.prepare('SELECT * FROM cardTransactions ORDER BY id').all(),
    expenseReports: db.prepare('SELECT * FROM expenseReports ORDER BY id').all(),
    expenseLines: db.prepare('SELECT * FROM expenseLines ORDER BY id').all(),
    cardSettlements: db.prepare('SELECT * FROM cardSettlements ORDER BY id').all()
  }
}

export function expenses(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'expensePolicy') {
    const category = cmd.category
    check(validCategories.includes(category), 'Choose a supported expense category.')
    const account = text(cmd.account ?? 'Travel & expenses', 'expense account')
    check(accountKind(db, entityId, account) === 'expense', 'Choose an expense GL account in this company.')
    const maxLineAmount = integer(cmd.maxLineAmount ?? 0, 'max line limit in cents', 0, 1000000000)
    const receiptThreshold = integer(cmd.receiptThreshold ?? 2500, 'receipt threshold in cents', 0, 1000000000)
    const mileageRate = integer(cmd.mileageRate ?? 70, 'mileage rate in cents', 0, 10000)
    db.prepare(`INSERT INTO expensePolicies(entityId,category,account,maxLineAmount,receiptThreshold,mileageRate,operator,updated)
      VALUES(?,?,?,?,?,?,'',?)
      ON CONFLICT(entityId,category) DO UPDATE SET
        account=excluded.account, maxLineAmount=excluded.maxLineAmount, receiptThreshold=excluded.receiptThreshold,
        mileageRate=excluded.mileageRate, operator='', updated=excluded.updated`)
      .run(entityId, category, account, maxLineAmount, receiptThreshold, mileageRate, created)
    return db.prepare('SELECT id FROM expensePolicies WHERE entityId=? AND category=?').get(entityId, category).id
  }

  if (type === 'cardImport') {
    const cardholder = text(cmd.cardholder, 'cardholder')
    const last4 = text(cmd.last4, 'last 4 digits')
    check(/^\d{4}$/.test(last4), 'Enter the 4-digit card suffix.')
    const txDate = day(cmd.txDate ?? created.slice(0, 10))
    const merchant = text(cmd.merchant, 'merchant')
    const category = cmd.category ?? 'other'
    check(validCategories.includes(category), 'Choose a valid category.')
    const amount = integer(cmd.amount, 'charge amount in cents', 1, 100000000000)
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM cardTransactions WHERE entityId=?').get(entityId).n
    const cardRef = text(cmd.cardRef ?? '', 'card reference', false) || ('CRD-' + String(nextNum).padStart(4, '0'))
    return db.prepare(`INSERT INTO cardTransactions(
      entityId,cardRef,cardholder,last4,txDate,merchant,category,amount,status,matchedReportId,operator,created)
      VALUES(?,?,?,?,?,?,?,?,'unmatched',null,'',?)`)
      .run(entityId, cardRef, cardholder, last4, txDate, merchant, category, amount, created).lastInsertRowid
  }

  if (type === 'expenseSubmit') {
    const employee = text(cmd.employee, 'employee')
    const title = text(cmd.title, 'report purpose')
    const reportDate = day(cmd.reportDate ?? created.slice(0, 10))
    const department = text(cmd.department ?? '', 'department', false)
    const project = text(cmd.project ?? '', 'project', false)
    const notes = text(cmd.notes ?? '', 'notes', false)
    check(Array.isArray(cmd.lines) && cmd.lines.length >= 1 && cmd.lines.length <= 100, 'Add 1 to 100 expense lines.')

    const policiesByCat = new Map(db.prepare('SELECT * FROM expensePolicies WHERE entityId=?').all(entityId).map(p => [p.category, p]))
    const usedCardIds = new Set()
    const cleanLines = []
    let personalTotal = 0, cardTotal = 0, flagCount = 0

    for (const l of cmd.lines) {
      check(l && typeof l === 'object' && !Array.isArray(l), 'Invalid expense line.')
      const category = l.category
      check(validCategories.includes(category), 'Choose a supported expense category.')
      const txDate = day(l.txDate ?? reportDate)
      const merchant = text(l.merchant, 'merchant')
      const paymentSource = l.paymentSource ?? 'personal'
      check(paymentSource === 'personal' || paymentSource === 'corporate_card', 'Choose personal or corporate_card.')
      const policy = policiesByCat.get(category) ?? null
      const account = text(l.account || policy?.account || 'Travel & expenses', 'expense account')
      check(accountKind(db, entityId, account) === 'expense', 'Choose a valid expense GL account in this company.')
      const miles = category === 'mileage' ? integer(l.miles ?? 0, 'miles', 0, 100000) : 0
      const mileageRate = policy?.mileageRate ?? 70
      let amount = miles > 0 ? computeMileageCents(miles, mileageRate) : integer(l.amount, 'line amount in cents', 1, 100000000000)
      check(amount > 0, 'Line amount must be at least $0.01.')

      let cardTxId = null
      if (paymentSource === 'corporate_card' && l.cardTxId != null && l.cardTxId !== '') {
        cardTxId = integer(l.cardTxId, 'card transaction')
        check(!usedCardIds.has(cardTxId), 'Each corporate card charge can only be matched once.')
        usedCardIds.add(cardTxId)
        const cardRow = db.prepare('SELECT * FROM cardTransactions WHERE id=? AND entityId=?').get(cardTxId, entityId)
        check(cardRow && cardRow.status === 'unmatched', 'Choose an unmatched corporate card charge in this company.')
        check(cardRow.amount === amount, 'Expense line amount must match the corporate card transaction amount.')
      }

      const receiptRef = text(l.receiptRef ?? '', 'receipt reference', false)
      const audit = auditExpenseLine({ amount, receiptRef }, policy)
      if (audit.flagged) flagCount += 1
      if (paymentSource === 'corporate_card') cardTotal += amount
      else personalTotal += amount

      cleanLines.push({
        category, txDate, merchant, paymentSource, cardTxId, miles, amount, account, receiptRef, policyWarning: audit.warning
      })
    }

    const totalAmount = personalTotal + cardTotal
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM expenseReports WHERE entityId=?').get(entityId).n
    const reportNo = text(cmd.reportNo ?? '', 'report number', false) || ('EXP-' + String(nextNum).padStart(4, '0'))

    const reportId = db.prepare(`INSERT INTO expenseReports(
      entityId,reportNo,employee,title,reportDate,department,project,totalAmount,personalTotal,cardTotal,reimbursedAmount,
      policyFlagCount,status,reviewNotes,notes,postEventId,operator,created,reviewedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,0,?,'submitted','',?,null,'',?,'')`)
      .run(entityId, reportNo, employee, title, reportDate, department, project, totalAmount, personalTotal, cardTotal,
        flagCount, notes, created).lastInsertRowid

    const insLine = db.prepare(`INSERT INTO expenseLines(
      reportId,category,txDate,merchant,paymentSource,cardTxId,miles,amount,account,receiptRef,policyWarning)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    const updCard = db.prepare("UPDATE cardTransactions SET status='matched',matchedReportId=? WHERE id=?")
    for (const l of cleanLines) {
      insLine.run(reportId, l.category, l.txDate, l.merchant, l.paymentSource, l.cardTxId, l.miles, l.amount, l.account, l.receiptRef, l.policyWarning)
      if (l.cardTxId != null) updCard.run(reportId, l.cardTxId)
    }
    return reportId
  }

  if (type === 'expenseReview') {
    const reportId = integer(cmd.reportId, 'expense report')
    const rep = db.prepare('SELECT * FROM expenseReports WHERE id=? AND entityId=?').get(reportId, entityId)
    check(rep && rep.status === 'submitted', 'Only submitted expense reports can be reviewed.')
    const status = cmd.status
    check(status === 'approved' || status === 'rejected', 'Choose approved or rejected.')
    const reviewNotes = text(cmd.reviewNotes, 'audit comments')
    db.prepare('UPDATE expenseReports SET status=?,reviewNotes=?,reviewedAt=? WHERE id=?').run(status, reviewNotes, created, reportId)
    if (status === 'rejected') {
      db.prepare("UPDATE cardTransactions SET status='unmatched',matchedReportId=NULL WHERE matchedReportId=?").run(reportId)
    }
    return reportId
  }

  if (type === 'expensePost') {
    const reportId = integer(cmd.reportId, 'expense report')
    const rep = db.prepare('SELECT * FROM expenseReports WHERE id=? AND entityId=?').get(reportId, entityId)
    check(rep && rep.status === 'approved', 'Only approved expense reports can be posted to GL.')
    const postDate = day(cmd.postingDate ?? rep.reportDate)
    check(postDate >= rep.reportDate, 'Posting date cannot precede expense report date.')
    const lines = db.prepare('SELECT * FROM expenseLines WHERE reportId=? ORDER BY id').all(reportId)
    const debitsByAcct = new Map()
    for (const l of lines) debitsByAcct.set(l.account, (debitsByAcct.get(l.account) ?? 0) + l.amount)
    const entries = [...debitsByAcct.entries()].map(([acct, amt]) => [acct, amt, 0])
    if (rep.personalTotal > 0) entries.push(['Employee reimbursements payable', 0, rep.personalTotal])
    if (rep.cardTotal > 0) entries.push(['Corporate card payable', 0, rep.cardTotal])

    const eventId = journal(db, {
      entityId, type: 'expensePost', itemId: null, orderId: null, billId: null,
      qty: 0, amount: rep.totalAmount, party: rep.employee, lot: '',
      reason: `${rep.reportNo}: ${rep.title}`, person: text(cmd.person ?? '', 'person', false),
      department: rep.department, project: rep.project
    }, entries, created, postDate)

    const nextStatus = rep.personalTotal === 0 ? 'reimbursed' : 'posted'
    db.prepare('UPDATE expenseReports SET status=?,postEventId=? WHERE id=?').run(nextStatus, eventId, reportId)
    return reportId
  }

  if (type === 'expenseReimburse') {
    const reportId = integer(cmd.reportId, 'expense report')
    const rep = db.prepare('SELECT * FROM expenseReports WHERE id=? AND entityId=?').get(reportId, entityId)
    check(rep && rep.status === 'posted', 'Only posted expense reports with open personal balance can be reimbursed.')
    const remaining = rep.personalTotal - rep.reimbursedAmount
    check(remaining > 0, 'No reimbursable balance remains on this expense report.')
    const amount = integer(cmd.amount ?? remaining, 'reimbursement in cents', 1, remaining)
    const bankAccount = text(cmd.bankAccount ?? 'Cash', 'bank account')
    check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a cash or bank account for payment.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const notes = text(cmd.notes ?? '', 'notes', false)

    journal(db, {
      entityId, type: 'expenseReimburse', itemId: null, orderId: null, billId: null,
      sourceId: rep.postEventId, qty: 0, amount, party: rep.employee, lot: '',
      reason: notes || `Reimburse ${rep.reportNo}`, person: text(cmd.person ?? '', 'person', false),
      department: rep.department, project: rep.project
    }, [['Employee reimbursements payable', amount, 0], [bankAccount, 0, amount]], created, postDate)

    const nextStatus = rep.reimbursedAmount + amount === rep.personalTotal ? 'reimbursed' : 'posted'
    db.prepare('UPDATE expenseReports SET reimbursedAmount=reimbursedAmount+?,status=? WHERE id=?').run(amount, nextStatus, reportId)
    return reportId
  }

  if (type === 'cardSettle') {
    const bankAccount = text(cmd.bankAccount ?? 'Cash', 'bank account')
    check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a cash or bank account for settlement.')
    const statementRef = text(cmd.statementRef, 'statement reference')
    const postedCard = db.prepare("SELECT coalesce(sum(cardTotal),0) AS s FROM expenseReports WHERE entityId=? AND status IN ('posted','reimbursed')").get(entityId).s
    const settledCard = db.prepare('SELECT coalesce(sum(amount),0) AS s FROM cardSettlements WHERE entityId=?').get(entityId).s
    const openCard = postedCard - settledCard
    check(openCard > 0, 'No open Corporate card payable balance remains to settle.')
    const amount = integer(cmd.amount ?? openCard, 'settlement amount in cents', 1, openCard)
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const notes = text(cmd.notes ?? '', 'notes', false)

    const eventId = journal(db, {
      entityId, type: 'cardSettle', itemId: null, orderId: null, billId: null,
      qty: 0, amount, party: statementRef, lot: '',
      reason: notes || `Settle corporate card (${statementRef})`, person: text(cmd.person ?? '', 'person', false),
      department: '', project: ''
    }, [['Corporate card payable', amount, 0], [bankAccount, 0, amount]], created, postDate)

    const settleId = db.prepare(`INSERT INTO cardSettlements(
      entityId,bankAccount,statementRef,amount,eventId,postingDate,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,'',?)`)
      .run(entityId, bankAccount, statementRef, amount, eventId, postDate, notes, created).lastInsertRowid

    if (settledCard + amount === postedCard) {
      db.prepare(`UPDATE cardTransactions SET status='settled' WHERE entityId=? AND status='matched'
        AND matchedReportId IN (SELECT id FROM expenseReports WHERE entityId=? AND status IN ('posted','reimbursed'))`)
        .run(entityId, entityId)
    }
    return settleId
  }

  check(false, 'Unknown expense management transaction type.')
}

export function verifyExpenses(db, version = expSchemaVersion) {
  if (version < expSchemaVersion) return

  for (const r of db.prepare('SELECT * FROM expenseReports').all()) {
    day(r.reportDate)
    const lines = db.prepare('SELECT * FROM expenseLines WHERE reportId=?').all(r.id)
    if (!lines.length) throw new Error('Expense report has no expense lines.')
    const pSum = lines.filter(l => l.paymentSource === 'personal').reduce((s, l) => s + l.amount, 0)
    const cSum = lines.filter(l => l.paymentSource === 'corporate_card').reduce((s, l) => s + l.amount, 0)
    if (pSum !== r.personalTotal || cSum !== r.cardTotal || pSum + cSum !== r.totalAmount) {
      throw new Error('Expense report lines do not match report totals.')
    }
    if (['posted', 'reimbursed'].includes(r.status)) {
      const ev = r.postEventId != null && db.prepare('SELECT * FROM events WHERE id=?').get(r.postEventId)
      if (!ev || ev.entityId !== r.entityId || ev.type !== 'expensePost' || ev.amount !== r.totalAmount) {
        throw new Error('Posted expense report GL event link is invalid.')
      }
      if ((r.status === 'reimbursed') !== (r.reimbursedAmount === r.personalTotal)) {
        throw new Error('Expense report reimbursed status does not match paid balance.')
      }
    } else if (r.postEventId != null) {
      throw new Error('Unposted expense report cannot reference a GL posting event.')
    }
  }

  for (const c of db.prepare("SELECT * FROM cardTransactions WHERE status IN ('matched','settled')").all()) {
    const rep = c.matchedReportId != null && db.prepare('SELECT entityId, status FROM expenseReports WHERE id=?').get(c.matchedReportId)
    if (!rep || rep.entityId !== c.entityId || rep.status === 'rejected') {
      throw new Error('Matched corporate card charge points to missing or rejected report.')
    }
  }

  for (const e of db.prepare('SELECT id FROM entities').all()) {
    const openEmp = db.prepare("SELECT coalesce(sum(personalTotal - reimbursedAmount),0) AS s FROM expenseReports WHERE entityId=? AND status IN ('posted','reimbursed')").get(e.id).s
    const glEmp = db.prepare(`SELECT coalesce(sum(l.credit-l.debit),0) AS s FROM lines l
      JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account='Employee reimbursements payable'`).get(e.id).s
    if (openEmp !== glEmp) throw new Error('Employee reimbursements payable does not match GL journal.')

    const postedCard = db.prepare("SELECT coalesce(sum(cardTotal),0) AS s FROM expenseReports WHERE entityId=? AND status IN ('posted','reimbursed')").get(e.id).s
    const settledCard = db.prepare('SELECT coalesce(sum(amount),0) AS s FROM cardSettlements WHERE entityId=?').get(e.id).s
    const glCard = db.prepare(`SELECT coalesce(sum(l.credit-l.debit),0) AS s FROM lines l
      JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account='Corporate card payable'`).get(e.id).s
    if (postedCard - settledCard !== glCard) throw new Error('Corporate card payable clearing balance does not match GL journal.')
  }
}
