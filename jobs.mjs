import { check, integer, text } from './validation.mjs'
import { closedThrough, day, dueDate, salesTax } from './finance.mjs'

export const jobTypes = ['job', 'jobTask', 'jobStatus', 'jobCost', 'jobBill', 'jobPay']

const roles = {
  receivable: { label: 'Job receivables', kind: 'asset' },
  revenue: { label: 'Job revenue', kind: 'income' },
  labor: { label: 'Applied job labor', kind: 'expense' },
  accrued: { label: 'Accrued job costs', kind: 'liability' }
}

const validStatuses = ['planned', 'active', 'hold', 'completed', 'closed']

export function initJobs(db) {
  db.exec(`
    ALTER TABLE accounts ADD COLUMN jobRole TEXT NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX jobRole ON accounts(entityId, jobRole) WHERE jobRole <> '';
    CREATE TABLE jobs (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      code TEXT NOT NULL COLLATE NOCASE, title TEXT NOT NULL, customer TEXT NOT NULL,
      billingMode TEXT NOT NULL CHECK(billingMode IN ('tm','fixed')),
      fixedPrice INTEGER NOT NULL DEFAULT 0 CHECK(fixedPrice >= 0),
      budgetCost INTEGER NOT NULL DEFAULT 0 CHECK(budgetCost >= 0),
      terms INTEGER, startDate TEXT NOT NULL, dueDate TEXT NOT NULL,
      site TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '',
      manager TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','hold','completed','closed')),
      operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
      UNIQUE(entityId, code)
    ) STRICT;
    CREATE TABLE jobTasks (
      id INTEGER PRIMARY KEY, jobId INTEGER NOT NULL REFERENCES jobs,
      title TEXT NOT NULL, assignee TEXT NOT NULL DEFAULT '',
      plannedMinutes INTEGER NOT NULL DEFAULT 0 CHECK(plannedMinutes BETWEEN 0 AND 1000000),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done')),
      completedAt TEXT NOT NULL DEFAULT '', operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE jobStatusLog (
      id INTEGER PRIMARY KEY, jobId INTEGER NOT NULL REFERENCES jobs,
      fromStatus TEXT NOT NULL, toStatus TEXT NOT NULL,
      oldBudget INTEGER NOT NULL, newBudget INTEGER NOT NULL,
      reason TEXT NOT NULL, operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE jobEntries (
      id INTEGER PRIMARY KEY, jobId INTEGER NOT NULL REFERENCES jobs,
      taskId INTEGER REFERENCES jobTasks,
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      category TEXT NOT NULL CHECK(category IN ('labor','subcontractor','expense','equipment')),
      description TEXT NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0 CHECK(minutes BETWEEN 0 AND 1000000),
      costRate INTEGER NOT NULL DEFAULT 0 CHECK(costRate >= 0),
      costAmount INTEGER NOT NULL CHECK(costAmount > 0),
      billRate INTEGER NOT NULL DEFAULT 0 CHECK(billRate >= 0),
      billAmount INTEGER NOT NULL DEFAULT 0 CHECK(billAmount >= 0),
      billable INTEGER NOT NULL DEFAULT 1 CHECK(billable IN (0,1)),
      paidCash INTEGER NOT NULL DEFAULT 0 CHECK(paidCash IN (0,1)),
      billedByEventId INTEGER REFERENCES events,
      operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE jobMaterials (
      eventId INTEGER PRIMARY KEY REFERENCES events,
      jobId INTEGER NOT NULL REFERENCES jobs,
      taskId INTEGER REFERENCES jobTasks,
      billable INTEGER NOT NULL DEFAULT 1 CHECK(billable IN (0,1)),
      billAmount INTEGER NOT NULL DEFAULT 0 CHECK(billAmount >= 0),
      billedByEventId INTEGER REFERENCES events
    ) STRICT;
    CREATE TABLE jobInvoices (
      eventId INTEGER PRIMARY KEY REFERENCES events,
      jobId INTEGER NOT NULL REFERENCES jobs,
      ref TEXT NOT NULL, subtotal INTEGER NOT NULL CHECK(subtotal > 0),
      tax INTEGER NOT NULL DEFAULT 0 CHECK(tax >= 0),
      taxRate INTEGER NOT NULL DEFAULT 0 CHECK(taxRate BETWEEN 0 AND 10000),
      total INTEGER NOT NULL CHECK(total = subtotal + tax),
      due TEXT NOT NULL, terms INTEGER NOT NULL CHECK(terms BETWEEN 0 AND 3650),
      collected INTEGER NOT NULL DEFAULT 0 CHECK(collected BETWEEN 0 AND total)
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=15;
  `)
}

export function jobState(db) {
  return {
    jobs: db.prepare('SELECT * FROM jobs ORDER BY id').all(),
    jobTasks: db.prepare('SELECT * FROM jobTasks ORDER BY id').all(),
    jobStatusLog: db.prepare('SELECT * FROM jobStatusLog ORDER BY id').all(),
    jobEntries: db.prepare('SELECT * FROM jobEntries ORDER BY id').all(),
    jobMaterials: db.prepare('SELECT * FROM jobMaterials ORDER BY eventId').all(),
    jobInvoices: db.prepare('SELECT * FROM jobInvoices ORDER BY eventId').all()
  }
}

function jobChart(db, entityId, create = false) {
  const rows = db.prepare('SELECT name,jobRole FROM accounts WHERE entityId=?').all(entityId)
  const names = new Set(rows.map(r => r.name.toLowerCase()))
  const accounts = Object.fromEntries(rows.filter(r => r.jobRole).map(r => [r.jobRole, r.name]))
  for (const [role, spec] of Object.entries(roles)) {
    if (accounts[role]) continue
    check(create, 'Missing job accounting setup. Check your backup.')
    let name = spec.label
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${spec.label} ${n}`
    db.prepare('INSERT INTO accounts(entityId,name,kind,created,jobRole) VALUES(?,?,?,?,?)')
      .run(entityId, name, spec.kind, new Date().toISOString(), role)
    names.add(name.toLowerCase())
    accounts[role] = name
  }
  return accounts
}

function contactCustomerTerms(db, entityId, customer) {
  return db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='customer' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
    .get(entityId, customer)?.terms ?? null
}

function jobRow(db, entityId, jobId) {
  const j = db.prepare('SELECT * FROM jobs WHERE id=? AND entityId=?').get(integer(jobId, 'job'), entityId)
  check(j, 'Unknown job for this company.')
  return j
}

function validTaskForJob(db, jobId, rawTaskId) {
  if (rawTaskId === undefined || rawTaskId === null || rawTaskId === '') return null
  const taskId = integer(rawTaskId, 'job task')
  const task = db.prepare('SELECT id FROM jobTasks WHERE id=? AND jobId=?').get(taskId, jobId)
  check(task, 'Task does not belong to this job.')
  return taskId
}

export function jobIssueContext(db, cmd, qty, item) {
  const j = jobRow(db, cmd.entityId, cmd.jobId)
  check(j.status === 'active', 'Start the job (set status to active) before issuing materials to it.')
  const taskId = validTaskForJob(db, j.id, cmd.taskId)
  const billable = cmd.billable === false || cmd.billable === 0 ? 0 : 1
  const billAmount = billable
    ? (cmd.billAmount !== undefined && cmd.billAmount !== null
      ? integer(cmd.billAmount, 'billable amount in cents', 0, 1000000000)
      : qty * item.price)
    : 0
  return {
    jobId: j.id,
    taskId,
    project: j.code,
    department: text(cmd.department || j.department, 'department', false),
    party: j.customer,
    billable,
    billAmount
  }
}

export function linkJobMaterial(db, eventId, ctx) {
  db.prepare('INSERT INTO jobMaterials(eventId,jobId,taskId,billable,billAmount,billedByEventId) VALUES(?,?,?,?,?,null)')
    .run(eventId, ctx.jobId, ctx.taskId, ctx.billable, ctx.billAmount)
}

function computeHourly(minutes, rate) {
  return Number((BigInt(minutes) * BigInt(rate) + 30n) / 60n)
}

export function jobs(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()
  const today = created.slice(0, 10)

  if (type === 'job') {
    const code = text(cmd.code, 'job code')
    const title = text(cmd.title, 'job title')
    const customer = text(cmd.customer, 'customer')
    const billingMode = cmd.billingMode ?? 'tm'
    check(billingMode === 'tm' || billingMode === 'fixed', 'Choose time and materials or fixed price.')
    const fixedPrice = billingMode === 'fixed'
      ? integer(cmd.fixedPrice, 'fixed contract price in cents', 1, 1000000000)
      : 0
    check(billingMode !== 'tm' || (cmd.fixedPrice ?? 0) === 0, 'Fixed price must be zero for time and materials jobs.')
    const budgetCost = integer(cmd.budgetCost ?? 0, 'cost budget in cents', 0, 1000000000)
    const terms = cmd.terms !== undefined && cmd.terms !== null && cmd.terms !== ''
      ? integer(cmd.terms, 'payment terms', 0, 3650)
      : contactCustomerTerms(db, entityId, customer)
    const startDate = day(cmd.startDate ?? today)
    const dueDateStr = day(cmd.dueDate ?? startDate)
    check(dueDateStr >= startDate, 'Due date must be on or after the start date.')
    const status = cmd.status ?? 'planned'
    check(status === 'planned' || status === 'active', 'Start a new job as planned or active.')
    const id = db.prepare(`INSERT INTO jobs(entityId,code,title,customer,billingMode,fixedPrice,budgetCost,terms,startDate,dueDate,site,department,manager,notes,status,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'',?)`).run(
      entityId, code, title, customer, billingMode, fixedPrice, budgetCost, terms,
      startDate, dueDateStr, text(cmd.site ?? '', 'site', false),
      text(cmd.department ?? '', 'department', false), text(cmd.manager ?? '', 'manager', false),
      text(cmd.notes ?? '', 'job notes', false), status, created
    ).lastInsertRowid
    if (Array.isArray(cmd.tasks) && cmd.tasks.length) {
      const addTask = db.prepare(`INSERT INTO jobTasks(jobId,title,assignee,plannedMinutes,status,completedAt,operator,created)
        VALUES(?,?,?,?,'open','','',?)`)
      for (const t of cmd.tasks) {
        addTask.run(id, text(t?.title, 'task title'), text(t?.assignee ?? '', 'assignee', false),
          integer(t?.plannedMinutes ?? 0, 'planned minutes', 0, 1000000), created)
      }
    }
    return id
  }

  if (type === 'jobTask') {
    const j = jobRow(db, entityId, cmd.jobId)
    check(j.status !== 'closed', 'Cannot change tasks on a closed job.')
    if (cmd.taskId !== undefined && cmd.taskId !== null) {
      const taskId = validTaskForJob(db, j.id, cmd.taskId)
      const nextStatus = cmd.status === 'done' ? 'done' : cmd.status === 'open' ? 'open' : null
      check(nextStatus, 'Choose open or done for task status.')
      db.prepare('UPDATE jobTasks SET status=?,completedAt=? WHERE id=?')
        .run(nextStatus, nextStatus === 'done' ? created : '', taskId)
      return taskId
    }
    return db.prepare(`INSERT INTO jobTasks(jobId,title,assignee,plannedMinutes,status,completedAt,operator,created)
      VALUES(?,?,?,?,'open','','',?)`).run(
      j.id, text(cmd.title, 'task title'), text(cmd.assignee ?? '', 'assignee', false),
      integer(cmd.plannedMinutes ?? 0, 'planned minutes', 0, 1000000), created
    ).lastInsertRowid
  }

  if (type === 'jobStatus') {
    const j = jobRow(db, entityId, cmd.jobId)
    check(j.status !== 'closed', 'This job is already closed.')
    const effectiveDay = day(cmd.postingDate ?? today)
    check(effectiveDay <= today, 'Choose today or an earlier date.')
    check(effectiveDay > closedThrough(db, entityId), 'This period is closed. Use an open posting date.')
    const toStatus = cmd.status ?? j.status
    check(validStatuses.includes(toStatus), 'Choose a valid job status.')
    const newBudget = cmd.budgetCost !== undefined ? integer(cmd.budgetCost, 'cost budget in cents', 0, 1000000000) : j.budgetCost
    check(toStatus !== j.status || newBudget !== j.budgetCost, 'Change the job status or cost budget.')
    if (toStatus === 'closed') {
      check(!db.prepare("SELECT 1 FROM jobTasks WHERE jobId=? AND status='open' LIMIT 1").get(j.id),
        'Complete all open job tasks before closing the job.')
      check(!db.prepare('SELECT 1 FROM jobInvoices WHERE jobId=? AND collected<total LIMIT 1').get(j.id),
        'Collect all open job invoices before closing the job.')
    }
    const reason = text(cmd.reason, 'status or budget reason')
    db.prepare('UPDATE jobs SET status=?,budgetCost=? WHERE id=?').run(toStatus, newBudget, j.id)
    return db.prepare(`INSERT INTO jobStatusLog(jobId,fromStatus,toStatus,oldBudget,newBudget,reason,operator,created)
      VALUES(?,?,?,?,?,?,?,'')`).run(j.id, j.status, toStatus, j.budgetCost, newBudget, reason, created).lastInsertRowid
  }

  if (type === 'jobCost') {
    const j = jobRow(db, entityId, cmd.jobId)
    check(j.status === 'active', 'Start the job (set status to active) before logging costs.')
    const taskId = validTaskForJob(db, j.id, cmd.taskId)
    const category = cmd.category
    check(['labor', 'subcontractor', 'expense', 'equipment'].includes(category),
      'Choose labor, subcontractor, expense or equipment.')
    const description = text(cmd.description, 'cost description')
    const minutes = integer(cmd.minutes ?? 0, 'minutes', 0, 1000000)
    let costRate = 0, costAmount, billRate = 0, billAmount
    if (minutes > 0 && cmd.costRate !== undefined) {
      costRate = integer(cmd.costRate, 'hourly cost rate in cents', 1, 10000000)
      costAmount = computeHourly(minutes, costRate)
      check(costAmount > 0, 'Calculated cost must be at least one cent.')
    } else {
      costAmount = integer(cmd.costAmount, 'cost amount in cents', 1, 1000000000)
    }
    const billable = cmd.billable === false || cmd.billable === 0 ? 0 : 1
    if (!billable) {
      billAmount = 0
    } else if (minutes > 0 && cmd.billRate !== undefined) {
      billRate = integer(cmd.billRate, 'hourly bill rate in cents', 0, 10000000)
      billAmount = computeHourly(minutes, billRate)
    } else if (cmd.billAmount !== undefined) {
      billAmount = integer(cmd.billAmount, 'billable amount in cents', 0, 1000000000)
    } else {
      billAmount = costAmount
    }
    const paidCash = cmd.paidCash ? 1 : 0
    check(!paidCash || category === 'expense' || category === 'subcontractor',
      'Only direct expenses or subcontractor charges can be paid from cash on entry.')
    const acct = jobChart(db, entityId, true)
    const creditAccount = paidCash ? 'Cash' : category === 'labor' ? acct.labor : acct.accrued
    const eventId = journal(db, {
      entityId, type, itemId: null, orderId: null, billId: null,
      qty: minutes > 0 ? minutes : 1, amount: costAmount, party: j.customer,
      person: text(cmd.person ?? '', 'person', false),
      department: text(cmd.department || j.department, 'department', false),
      project: j.code, lot: '', reason: description
    }, [['Job costs', costAmount, 0], [creditAccount, 0, costAmount]], created)
    db.prepare(`INSERT INTO jobEntries(jobId,taskId,eventId,category,description,minutes,costRate,costAmount,billRate,billAmount,billable,paidCash,billedByEventId,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,null,'',?)`).run(
      j.id, taskId, eventId, category, description, minutes, costRate, costAmount, billRate, billAmount, billable, paidCash, created
    )
    return eventId
  }

  if (type === 'jobBill') {
    const j = jobRow(db, entityId, cmd.jobId)
    check(j.status === 'active' || j.status === 'completed', 'Job must be active or completed to bill.')
    const ref = text(cmd.ref, 'invoice reference')
    check(!db.prepare('SELECT 1 FROM jobInvoices i JOIN events e ON e.id=i.eventId WHERE e.entityId=? AND i.ref=? COLLATE NOCASE').get(entityId, ref),
      'That job invoice reference already exists in this company.')
    const billDay = day(cmd.postingDate ?? today)

    let subtotal = 0
    let entryIds = [], materialIds = []
    if (j.billingMode === 'tm') {
      const openEntries = db.prepare(`SELECT je.id,je.billAmount,e.postingDate FROM jobEntries je JOIN events e ON e.id=je.eventId
        WHERE je.jobId=? AND je.billable=1 AND je.billAmount>0 AND je.billedByEventId IS NULL`).all(j.id)
      const openMats = db.prepare(`SELECT jm.eventId,jm.billAmount,e.postingDate FROM jobMaterials jm JOIN events e ON e.id=jm.eventId
        WHERE jm.jobId=? AND jm.billable=1 AND jm.billAmount>0 AND jm.billedByEventId IS NULL`).all(j.id)
      const entryMap = new Map(openEntries.map(r => [r.id, r]))
      const matMap = new Map(openMats.map(r => [r.eventId, r]))
      if (Array.isArray(cmd.entryIds)) {
        for (const eid of cmd.entryIds) {
          const row = entryMap.get(integer(eid, 'job entry'))
          check(row, 'Choose unbilled billable entries for this job.')
          check(!entryIds.includes(row.id), 'List each job entry once.')
          check(row.postingDate <= billDay, 'Cannot date the invoice before a billed job entry.')
          entryIds.push(row.id)
          subtotal += row.billAmount
        }
      } else {
        for (const row of openEntries) {
          check(row.postingDate <= billDay, 'Cannot date the invoice before a billed job entry.')
          entryIds.push(row.id)
          subtotal += row.billAmount
        }
      }
      if (Array.isArray(cmd.materialIds)) {
        for (const mid of cmd.materialIds) {
          const row = matMap.get(integer(mid, 'material issue'))
          check(row, 'Choose unbilled billable materials for this job.')
          check(!materialIds.includes(row.eventId), 'List each material issue once.')
          check(row.postingDate <= billDay, 'Cannot date the invoice before a billed material issue.')
          materialIds.push(row.eventId)
          subtotal += row.billAmount
        }
      } else if (!Array.isArray(cmd.entryIds)) {
        for (const row of openMats) {
          check(row.postingDate <= billDay, 'Cannot date the invoice before a billed material issue.')
          materialIds.push(row.eventId)
          subtotal += row.billAmount
        }
      }
      check(subtotal > 0, 'No billable unbilled charges exist for this job.')
    } else {
      const billedSoFar = db.prepare('SELECT coalesce(sum(subtotal),0) AS s FROM jobInvoices WHERE jobId=?').get(j.id).s
      const remaining = j.fixedPrice - billedSoFar
      check(remaining > 0, 'Fixed contract price is already fully billed.')
      subtotal = cmd.amount !== undefined && cmd.amount !== null
        ? integer(cmd.amount, 'invoice amount in cents', 1, remaining)
        : remaining
    }

    const taxRate = cmd.taxRate ?? 0
    const tax = salesTax(subtotal, taxRate)
    const total = subtotal + tax
    const fallbackTerms = j.terms ?? contactCustomerTerms(db, entityId, j.customer) ?? 0
    const terms = integer(cmd.terms ?? fallbackTerms, 'payment terms', 0, 3650)
    const due = dueDate(billDay, terms)
    const acct = jobChart(db, entityId, true)
    const lines = [[acct.receivable, total, 0], [acct.revenue, 0, subtotal]]
    if (tax) lines.push(['Sales tax payable', 0, tax])
    const eventId = journal(db, {
      entityId, type, itemId: null, orderId: null, billId: null,
      qty: 1, amount: total, tax, taxRate, party: j.customer,
      person: text(cmd.person ?? '', 'person', false),
      department: text(cmd.department || j.department, 'department', false),
      project: j.code, lot: '', reason: ref
    }, lines, created)
    db.prepare('INSERT INTO jobInvoices(eventId,jobId,ref,subtotal,tax,taxRate,total,due,terms,collected) VALUES(?,?,?,?,?,?,?,?,?,0)')
      .run(eventId, j.id, ref, subtotal, tax, taxRate, total, due, terms)
    const markEntry = db.prepare('UPDATE jobEntries SET billedByEventId=? WHERE id=?')
    for (const eid of entryIds) markEntry.run(eventId, eid)
    const markMat = db.prepare('UPDATE jobMaterials SET billedByEventId=? WHERE eventId=?')
    for (const mid of materialIds) markMat.run(eventId, mid)
    return eventId
  }

  // jobPay
  const inv = db.prepare(`SELECT i.*, e.entityId, e.postingDate, j.code, j.customer, j.department
    FROM jobInvoices i JOIN events e ON e.id=i.eventId JOIN jobs j ON j.id=i.jobId
    WHERE i.eventId=? AND e.entityId=?`).get(integer(cmd.invoiceId, 'job invoice'), entityId)
  check(inv, 'Unknown job invoice for this company.')
  const open = inv.total - inv.collected
  check(open > 0, 'This job invoice is already paid in full.')
  const amount = integer(cmd.amount ?? open, 'payment in cents', 1, open)
  const acct = jobChart(db, entityId, true)
  const eventId = journal(db, {
    entityId, type, itemId: null, orderId: null, billId: null,
    qty: 1, amount, party: inv.customer, sourceId: inv.eventId,
    person: text(cmd.person ?? '', 'person', false),
    department: text(cmd.department || inv.department, 'department', false),
    project: inv.code, lot: '', reason: inv.ref
  }, [['Cash', amount, 0], [acct.receivable, 0, amount]], created)
  db.prepare('UPDATE jobInvoices SET collected=collected+? WHERE eventId=?').run(amount, inv.eventId)
  return eventId
}

export function verifyJobs(db, version = 15) {
  if (version < 15) return
  for (const r of db.prepare("SELECT jobRole,kind FROM accounts WHERE jobRole<>''").iterate()) {
    const spec = roles[r.jobRole]
    if (!spec || spec.kind !== r.kind) throw new Error('Job account roles are inconsistent.')
  }
  const jobMap = new Map()
  for (const j of db.prepare('SELECT * FROM jobs').all()) {
    day(j.startDate)
    day(j.dueDate)
    if (j.dueDate < j.startDate) throw new Error('Job due date precedes start date.')
    if ((j.billingMode === 'fixed' && j.fixedPrice <= 0) || (j.billingMode === 'tm' && j.fixedPrice !== 0)) {
      throw new Error('Job billing mode and fixed contract price are inconsistent.')
    }
    jobMap.set(j.id, j)
  }
  const invoiceMap = new Map()
  for (const i of db.prepare(`SELECT i.*, e.entityId, e.type, e.amount FROM jobInvoices i
    LEFT JOIN events e ON e.id=i.eventId`).all()) {
    const j = jobMap.get(i.jobId)
    day(i.due)
    if (!j || i.entityId !== j.entityId || i.type !== 'jobBill' || i.total !== i.subtotal + i.tax ||
      i.amount !== i.total || i.collected < 0 || i.collected > i.total) {
      throw new Error('Job invoice record does not match its accounting entry.')
    }
    invoiceMap.set(i.eventId, i)
  }
  const badOverbill = db.prepare(`SELECT j.id FROM jobs j WHERE j.billingMode='fixed' AND
    coalesce((SELECT sum(i.subtotal) FROM jobInvoices i WHERE i.jobId=j.id),0) > j.fixedPrice LIMIT 1`).get()
  if (badOverbill) throw new Error('Fixed-price job invoices exceed contract price.')

  for (const e of db.prepare(`SELECT je.*, e.entityId, e.type, e.amount FROM jobEntries je
    LEFT JOIN events e ON e.id=je.eventId`).all()) {
    const j = jobMap.get(e.jobId)
    if (!j || e.entityId !== j.entityId || e.type !== 'jobCost' || e.amount !== e.costAmount) {
      throw new Error('Job cost entry does not match its accounting event.')
    }
    if (e.taskId != null && !db.prepare('SELECT 1 FROM jobTasks WHERE id=? AND jobId=?').get(e.taskId, e.jobId)) {
      throw new Error('Job cost task mismatch.')
    }
    if (e.billedByEventId != null && invoiceMap.get(e.billedByEventId)?.jobId !== e.jobId) {
      throw new Error('Job cost billing link is invalid.')
    }
  }
  for (const m of db.prepare(`SELECT jm.*, e.entityId, e.type FROM jobMaterials jm
    LEFT JOIN events e ON e.id=jm.eventId`).all()) {
    const j = jobMap.get(m.jobId)
    if (!j || m.entityId !== j.entityId || m.type !== 'issue') {
      throw new Error('Job material issue link is invalid.')
    }
    if (m.taskId != null && !db.prepare('SELECT 1 FROM jobTasks WHERE id=? AND jobId=?').get(m.taskId, m.jobId)) {
      throw new Error('Job material task mismatch.')
    }
    if (m.billedByEventId != null && invoiceMap.get(m.billedByEventId)?.jobId !== m.jobId) {
      throw new Error('Job material billing link is invalid.')
    }
  }
  for (const row of db.prepare(`SELECT b.id,
    coalesce((SELECT sum(i.total-i.collected) FROM jobInvoices i JOIN jobs j ON j.id=i.jobId WHERE j.entityId=b.id),0) AS openInv,
    coalesce((SELECT sum(l.debit-l.credit) FROM lines l JOIN events e ON e.id=l.eventId
      JOIN accounts a ON a.entityId=e.entityId AND a.name=l.account COLLATE BINARY
      WHERE e.entityId=b.id AND a.jobRole='receivable'),0) AS arBalance
    FROM entities b`).all()) {
    if (row.openInv !== row.arBalance) throw new Error('Job receivables do not match open job invoices.')
  }
}
