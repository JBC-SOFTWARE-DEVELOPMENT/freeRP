import { check, integer, text } from './validation.mjs'
import { accountKind, day, dueDate } from './finance.mjs'

export const contractTypes = [
  'installedUnit', 'serviceContract', 'contractBill', 'contractCollect',
  'contractRecognize', 'contractStatus', 'warrantyClaim', 'warrantyClaimUpdate'
]
export const scSchemaVersion = 22

const contractRoles = {
  receivable: { label: 'Contract receivables', kind: 'asset' },
  deferred: { label: 'Deferred contract revenue', kind: 'liability' },
  revenue: { label: 'Contract service revenue', kind: 'income' },
  warranty: { label: 'Warranty expense', kind: 'expense' }
}

const unitStatuses = ['active', 'inactive', 'retired']
const contractKinds = ['service', 'preventive', 'extended_warranty', 'subscription']
const contractFreqs = { monthly: 1, quarterly: 3, yearly: 12 }
const contractStatuses = ['active', 'frozen', 'expired', 'cancelled']
const coverages = ['parts_labor', 'labor_only', 'parts_only', 'preventive']
const claimStatuses = ['open', 'approved', 'completed', 'rejected']

export function initContracts(db) {
  db.exec(`
    ALTER TABLE accounts ADD COLUMN contractRole TEXT NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX contractRole ON accounts(entityId, contractRole) WHERE contractRole <> '';
    CREATE TABLE installedUnits (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      unitCode TEXT NOT NULL COLLATE NOCASE,
      customer TEXT NOT NULL,
      itemId INTEGER REFERENCES items,
      serial TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL,
      siteLocation TEXT NOT NULL DEFAULT '',
      installDate TEXT NOT NULL,
      warrantyEnd TEXT NOT NULL DEFAULT '',
      meterName TEXT NOT NULL DEFAULT '',
      meterReading INTEGER NOT NULL DEFAULT 0 CHECK(meterReading >= 0),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive','retired')),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, unitCode)
    ) STRICT;
    CREATE TABLE serviceContracts (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      contractCode TEXT NOT NULL COLLATE NOCASE,
      customer TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('service','preventive','extended_warranty','subscription')),
      startDate TEXT NOT NULL,
      endDate TEXT NOT NULL,
      frequency TEXT NOT NULL CHECK(frequency IN ('monthly','quarterly','yearly')),
      periodAmount INTEGER NOT NULL CHECK(periodAmount BETWEEN 1 AND 100000000000),
      terms INTEGER NOT NULL DEFAULT 0 CHECK(terms BETWEEN 0 AND 3650),
      nextBillDate TEXT NOT NULL,
      deferRevenue INTEGER NOT NULL DEFAULT 0 CHECK(deferRevenue IN (0,1)),
      slaResponseHours INTEGER NOT NULL DEFAULT 0 CHECK(slaResponseHours BETWEEN 0 AND 8760),
      slaResolutionHours INTEGER NOT NULL DEFAULT 0 CHECK(slaResolutionHours BETWEEN 0 AND 8760),
      autoRenew INTEGER NOT NULL DEFAULT 0 CHECK(autoRenew IN (0,1)),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','frozen','expired','cancelled')),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, contractCode)
    ) STRICT;
    CREATE TABLE contractUnits (
      id INTEGER PRIMARY KEY,
      contractId INTEGER NOT NULL REFERENCES serviceContracts,
      unitId INTEGER NOT NULL REFERENCES installedUnits,
      coverage TEXT NOT NULL DEFAULT 'parts_labor' CHECK(coverage IN ('parts_labor','labor_only','parts_only','preventive')),
      UNIQUE(contractId, unitId)
    ) STRICT;
    CREATE TABLE contractBills (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      contractId INTEGER NOT NULL REFERENCES serviceContracts,
      billRef TEXT NOT NULL COLLATE NOCASE,
      periodStart TEXT NOT NULL,
      periodEnd TEXT NOT NULL,
      due TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 100000000000),
      paid INTEGER NOT NULL DEFAULT 0 CHECK(paid BETWEEN 0 AND amount),
      deferred INTEGER NOT NULL DEFAULT 0 CHECK(deferred BETWEEN 0 AND amount),
      recognized INTEGER NOT NULL DEFAULT 0 CHECK(recognized BETWEEN 0 AND deferred),
      eventId INTEGER NOT NULL UNIQUE REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, billRef)
    ) STRICT;
    CREATE TABLE warrantyClaims (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      claimCode TEXT NOT NULL COLLATE NOCASE,
      unitId INTEGER NOT NULL REFERENCES installedUnits,
      contractId INTEGER REFERENCES serviceContracts,
      customer TEXT NOT NULL,
      claimDate TEXT NOT NULL,
      entitlement TEXT NOT NULL CHECK(entitlement IN ('base_warranty','service_contract','out_of_warranty')),
      issue TEXT NOT NULL,
      resolution TEXT NOT NULL DEFAULT '',
      costAmount INTEGER NOT NULL DEFAULT 0 CHECK(costAmount >= 0),
      fundingAccount TEXT NOT NULL DEFAULT '',
      costEventId INTEGER REFERENCES events,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','approved','completed','rejected')),
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      closedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, claimCode)
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = ${scSchemaVersion};
  `)
}

export function contractState(db) {
  return {
    installedUnits: db.prepare('SELECT * FROM installedUnits ORDER BY id').all(),
    serviceContracts: db.prepare('SELECT * FROM serviceContracts ORDER BY id').all(),
    contractUnits: db.prepare('SELECT * FROM contractUnits ORDER BY contractId, id').all(),
    contractBills: db.prepare('SELECT * FROM contractBills ORDER BY id').all(),
    warrantyClaims: db.prepare('SELECT * FROM warrantyClaims ORDER BY id').all()
  }
}

function addMonths(iso, months) {
  const d = new Date(day(iso) + 'T00:00:00Z')
  const dom = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(dom, lastDay))
  return d.toISOString().slice(0, 10)
}

function ensureContractAccounts(db, entityId, created) {
  const existing = new Map(db.prepare("SELECT contractRole,name FROM accounts WHERE entityId=? AND contractRole<>''").all(entityId).map(r => [r.contractRole, r.name]))
  const byName = db.prepare('SELECT contractRole FROM accounts WHERE entityId=? AND name=? COLLATE NOCASE')
  const add = db.prepare("INSERT INTO accounts(entityId,name,kind,created,productionRole,jobRole,assetRole,contractRole) VALUES(?,?,?,?,'','','',?)")
  for (const [role, spec] of Object.entries(contractRoles)) {
    if (existing.has(role)) continue
    let name = spec.label
    for (let n = 2; byName.get(entityId, name); n++) name = `${spec.label} ${n}`
    add.run(entityId, name, spec.kind, created, role)
    existing.set(role, name)
  }
  return Object.fromEntries(existing)
}

export function verifyContracts(db, version = scSchemaVersion) {
  if (version < scSchemaVersion) return

  const badRole = db.prepare(`SELECT id FROM accounts WHERE contractRole<>'' AND
    ((contractRole='receivable' AND kind<>'asset') OR (contractRole='deferred' AND kind<>'liability') OR
     (contractRole='revenue' AND kind<>'income') OR (contractRole='warranty' AND kind<>'expense') OR
     contractRole NOT IN ('receivable','deferred','revenue','warranty')) LIMIT 1`).get()
  if (badRole) throw new Error('Contract account roles must keep their system types.')

  for (const u of db.prepare('SELECT * FROM installedUnits').all()) {
    day(u.installDate)
    if (u.warrantyEnd) {
      day(u.warrantyEnd)
      if (u.warrantyEnd < u.installDate) throw new Error('Installed unit warranty end predates installation date.')
    }
    if (u.itemId !== null) {
      const it = db.prepare('SELECT entityId FROM items WHERE id=?').get(u.itemId)
      if (!it || it.entityId !== u.entityId) throw new Error('Installed unit item does not belong to its company.')
    }
  }

  for (const c of db.prepare('SELECT * FROM serviceContracts').all()) {
    day(c.startDate); day(c.endDate); day(c.nextBillDate)
    if (c.endDate < c.startDate) throw new Error('Service contract end date precedes start date.')
    if (c.slaResolutionHours > 0 && c.slaResponseHours > c.slaResolutionHours) {
      throw new Error('Service contract SLA response hours exceed resolution hours.')
    }
    for (const cu of db.prepare('SELECT * FROM contractUnits WHERE contractId=?').all(c.id)) {
      const u = db.prepare('SELECT entityId FROM installedUnits WHERE id=?').get(cu.unitId)
      if (!u || u.entityId !== c.entityId) throw new Error('Contract unit link crosses company boundaries.')
    }
  }

  for (const b of db.prepare('SELECT * FROM contractBills').all()) {
    day(b.periodStart); day(b.periodEnd); day(b.due)
    const c = db.prepare('SELECT entityId FROM serviceContracts WHERE id=?').get(b.contractId)
    const ev = db.prepare('SELECT * FROM events WHERE id=?').get(b.eventId)
    if (!c || c.entityId !== b.entityId || !ev || ev.entityId !== b.entityId || ev.type !== 'contractBill' || ev.amount !== b.amount) {
      throw new Error('Contract billing event reference is invalid.')
    }
    const colSum = db.prepare("SELECT coalesce(sum(amount),0) AS s FROM events WHERE sourceId=? AND type='contractCollect'").get(b.eventId).s
    const recSum = db.prepare("SELECT coalesce(sum(amount),0) AS s FROM events WHERE sourceId=? AND type='contractRecognize'").get(b.eventId).s
    if (colSum !== b.paid || recSum !== b.recognized) {
      throw new Error('Contract bill collection or revenue recognition totals do not match the journal.')
    }
  }

  for (const e of db.prepare('SELECT id FROM entities').all()) {
    const subAr = db.prepare('SELECT coalesce(sum(amount-paid),0) AS s FROM contractBills WHERE entityId=?').get(e.id).s
    const subDef = db.prepare('SELECT coalesce(sum(deferred-recognized),0) AS s FROM contractBills WHERE entityId=?').get(e.id).s
    const glBal = role => {
      const acct = db.prepare('SELECT name FROM accounts WHERE entityId=? AND contractRole=?').get(e.id, role)?.name
      if (!acct) return 0
      return db.prepare(`SELECT coalesce(sum(l.debit-l.credit),0) AS s FROM lines l
        JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account=? COLLATE BINARY`).get(e.id, acct).s
    }
    if (subAr !== glBal('receivable') || subDef !== -glBal('deferred')) {
      throw new Error('Contract receivables or deferred revenue subledger disagrees with general ledger.')
    }
  }

  for (const w of db.prepare('SELECT * FROM warrantyClaims').all()) {
    day(w.claimDate)
    const u = db.prepare('SELECT entityId FROM installedUnits WHERE id=?').get(w.unitId)
    if (!u || u.entityId !== w.entityId) throw new Error('Warranty claim installed unit reference is invalid.')
    if (w.contractId !== null) {
      const c = db.prepare('SELECT entityId FROM serviceContracts WHERE id=?').get(w.contractId)
      if (!c || c.entityId !== w.entityId) throw new Error('Warranty claim contract reference is invalid.')
    }
    if (w.costEventId !== null) {
      const ev = db.prepare('SELECT * FROM events WHERE id=?').get(w.costEventId)
      if (!ev || ev.entityId !== w.entityId || ev.type !== 'warrantyCost' || ev.amount !== w.costAmount) {
        throw new Error('Warranty claim expense journal link is invalid.')
      }
    }
  }
}

function nextSeq(db, table, prefix) {
  const n = db.prepare(`SELECT coalesce(max(id),0)+1 AS n FROM ${table}`).get().n
  return prefix + '-' + String(n).padStart(4, '0')
}

export function contracts(db, cmd, journal) {
  const { type, entityId } = cmd
  const created = new Date().toISOString()

  if (type === 'installedUnit') {
    const customer = text(cmd.customer, 'customer')
    const model = text(cmd.model, 'equipment model')
    const serial = text(cmd.serial ?? '', 'serial number', false)
    const siteLocation = text(cmd.siteLocation ?? '', 'site location', false)
    const installDate = day(cmd.installDate ?? created.slice(0, 10))
    const warrantyEnd = cmd.warrantyEnd ? day(cmd.warrantyEnd) : ''
    check(!warrantyEnd || warrantyEnd >= installDate, 'Warranty expiration cannot be earlier than the installation date.')
    const itemId = cmd.itemId !== undefined && cmd.itemId !== null && cmd.itemId !== '' ? integer(cmd.itemId, 'item') : null
    if (itemId !== null) {
      check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    }
    const meterName = text(cmd.meterName ?? '', 'meter label', false)
    const meterReading = integer(cmd.meterReading ?? 0, 'meter reading', 0, 1000000000)
    const status = cmd.status ?? 'active'
    check(unitStatuses.includes(status), 'Choose active, inactive or retired.')
    const notes = text(cmd.notes ?? '', 'notes', false)

    if (cmd.unitId !== undefined && cmd.unitId !== null && cmd.unitId !== '') {
      const unitId = integer(cmd.unitId, 'installed unit')
      check(db.prepare('SELECT id FROM installedUnits WHERE id=? AND entityId=?').get(unitId, entityId),
        'Unknown installed unit for this company.')
      db.prepare(`UPDATE installedUnits SET customer=?,itemId=?,serial=?,model=?,siteLocation=?,installDate=?,warrantyEnd=?,meterName=?,meterReading=?,status=?,notes=?
        WHERE id=?`).run(customer, itemId, serial, model, siteLocation, installDate, warrantyEnd, meterName, meterReading, status, notes, unitId)
      return unitId
    }

    const unitCode = text(cmd.unitCode ?? '', 'unit code', false) || nextSeq(db, 'installedUnits', 'IB')
    return db.prepare(`INSERT INTO installedUnits(entityId,unitCode,customer,itemId,serial,model,siteLocation,installDate,warrantyEnd,meterName,meterReading,status,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, unitCode, customer, itemId, serial, model, siteLocation, installDate, warrantyEnd, meterName, meterReading, status, notes, created).lastInsertRowid
  }

  if (type === 'serviceContract') {
    const customer = text(cmd.customer, 'customer')
    const title = text(cmd.title, 'contract title')
    const kind = cmd.kind ?? 'service'
    check(contractKinds.includes(kind), 'Choose service, preventive, extended warranty or subscription contract.')
    const startDate = day(cmd.startDate ?? created.slice(0, 10))
    const endDate = day(cmd.endDate)
    check(endDate >= startDate, 'Contract end date must be on or after the start date.')
    const frequency = cmd.frequency ?? 'monthly'
    check(Object.hasOwn(contractFreqs, frequency), 'Choose monthly, quarterly or yearly billing.')
    const periodAmount = integer(cmd.periodAmount, 'periodic billing amount in cents', 1, 100000000000)
    const contactTerms = db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='customer' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
      .get(entityId, customer)?.terms ?? 0
    const terms = cmd.terms !== undefined ? integer(cmd.terms, 'payment terms', 0, 3650) : contactTerms
    const deferRevenue = cmd.deferRevenue ? 1 : 0
    const slaResponseHours = integer(cmd.slaResponseHours ?? 0, 'SLA response hours', 0, 8760)
    const slaResolutionHours = integer(cmd.slaResolutionHours ?? 0, 'SLA resolution hours', 0, 8760)
    check(slaResolutionHours === 0 || slaResponseHours <= slaResolutionHours, 'SLA response hours cannot exceed resolution hours.')
    const autoRenew = cmd.autoRenew ? 1 : 0
    const notes = text(cmd.notes ?? '', 'notes', false)

    const cleanUnits = []
    if (cmd.units !== undefined) {
      check(Array.isArray(cmd.units), 'Provide a list of covered units.')
      const seen = new Set()
      for (const u of cmd.units) {
        check(u && typeof u === 'object' && !Array.isArray(u), 'Enter valid covered unit rows.')
        const unitId = integer(u.unitId, 'installed unit')
        check(!seen.has(unitId), 'List each installed unit once per contract.')
        seen.add(unitId)
        check(db.prepare('SELECT id FROM installedUnits WHERE id=? AND entityId=?').get(unitId, entityId),
          'Covered unit must belong to this company.')
        const coverage = u.coverage ?? 'parts_labor'
        check(coverages.includes(coverage), 'Choose a valid unit coverage type.')
        cleanUnits.push({ unitId, coverage })
      }
    }

    if (cmd.contractId !== undefined && cmd.contractId !== null && cmd.contractId !== '') {
      const contractId = integer(cmd.contractId, 'service contract')
      check(db.prepare('SELECT id FROM serviceContracts WHERE id=? AND entityId=?').get(contractId, entityId),
        'Unknown service contract for this company.')
      db.prepare(`UPDATE serviceContracts SET customer=?,title=?,kind=?,startDate=?,endDate=?,frequency=?,periodAmount=?,terms=?,deferRevenue=?,slaResponseHours=?,slaResolutionHours=?,autoRenew=?,notes=?
        WHERE id=?`).run(customer, title, kind, startDate, endDate, frequency, periodAmount, terms, deferRevenue, slaResponseHours, slaResolutionHours, autoRenew, notes, contractId)
      if (cmd.units !== undefined) {
        db.prepare('DELETE FROM contractUnits WHERE contractId=?').run(contractId)
        const insU = db.prepare('INSERT INTO contractUnits(contractId,unitId,coverage) VALUES(?,?,?)')
        for (const u of cleanUnits) insU.run(contractId, u.unitId, u.coverage)
      }
      return contractId
    }

    const nextBillDate = day(cmd.nextBillDate ?? startDate)
    const contractCode = text(cmd.contractCode ?? '', 'contract code', false) || nextSeq(db, 'serviceContracts', 'SC')
    const contractId = db.prepare(`INSERT INTO serviceContracts(entityId,contractCode,customer,title,kind,startDate,endDate,frequency,periodAmount,terms,nextBillDate,deferRevenue,slaResponseHours,slaResolutionHours,autoRenew,status,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,'',?)`)
      .run(entityId, contractCode, customer, title, kind, startDate, endDate, frequency, periodAmount, terms, nextBillDate, deferRevenue, slaResponseHours, slaResolutionHours, autoRenew, notes, created).lastInsertRowid
    const insU = db.prepare('INSERT INTO contractUnits(contractId,unitId,coverage) VALUES(?,?,?)')
    for (const u of cleanUnits) insU.run(contractId, u.unitId, u.coverage)
    return contractId
  }

  if (type === 'contractBill') {
    const contractId = integer(cmd.contractId, 'service contract')
    const c = db.prepare('SELECT * FROM serviceContracts WHERE id=? AND entityId=?').get(contractId, entityId)
    check(c, 'Unknown service contract for this company.')
    check(c.status === 'active', 'Only active contracts can be billed.')
    check(c.nextBillDate <= c.endDate, 'All scheduled billing periods through the contract end date are already billed.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const months = contractFreqs[c.frequency]
    const periodStart = c.nextBillDate
    const nextDate = addMonths(periodStart, months)
    const rawEnd = dueDate(nextDate, -1)
    const periodEnd = rawEnd > c.endDate ? c.endDate : rawEnd
    const due = dueDate(postDate, c.terms)
    const billRef = text(cmd.billRef ?? '', 'bill reference', false) || nextSeq(db, 'contractBills', 'CB')
    const accts = ensureContractAccounts(db, entityId, created)
    const creditAccount = c.deferRevenue ? accts.deferred : accts.revenue
    const eventId = journal(db, {
      entityId, type: 'contractBill', itemId: null, orderId: null, billId: null,
      qty: 0, amount: c.periodAmount, party: c.customer, lot: '',
      reason: `${c.contractCode} (${periodStart}..${periodEnd})`,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, [[accts.receivable, c.periodAmount, 0], [creditAccount, 0, c.periodAmount]], created, postDate)
    const billId = db.prepare(`INSERT INTO contractBills(entityId,contractId,billRef,periodStart,periodEnd,due,amount,paid,deferred,recognized,eventId,operator,created)
      VALUES(?,?,?,?,?,?,?,0,?,0,?,'',?)`)
      .run(entityId, contractId, billRef, periodStart, periodEnd, due, c.periodAmount, c.deferRevenue ? c.periodAmount : 0, eventId, created).lastInsertRowid
    db.prepare('UPDATE serviceContracts SET nextBillDate=? WHERE id=?').run(nextDate, contractId)
    return billId
  }

  if (type === 'contractCollect') {
    const billId = integer(cmd.billId, 'contract bill')
    const b = db.prepare(`SELECT b.*, c.customer, c.contractCode FROM contractBills b
      JOIN serviceContracts c ON c.id=b.contractId WHERE b.id=? AND b.entityId=?`).get(billId, entityId)
    check(b, 'Unknown contract bill for this company.')
    const rem = b.amount - b.paid
    check(rem > 0, 'This contract bill has already been paid in full.')
    const amount = integer(cmd.amount ?? rem, 'collection in cents', 1, rem)
    const bankAccount = text(cmd.bankAccount ?? 'Cash', 'bank account')
    check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a cash or bank account for collection.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const accts = ensureContractAccounts(db, entityId, created)
    const reason = text(cmd.reason ?? '', 'reference', false) || `Collect ${b.billRef} (${b.contractCode})`
    const eventId = journal(db, {
      entityId, type: 'contractCollect', itemId: null, orderId: null, billId: null, sourceId: b.eventId,
      qty: 0, amount, party: b.customer, lot: '', reason,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, [[bankAccount, amount, 0], [accts.receivable, 0, amount]], created, postDate)
    db.prepare('UPDATE contractBills SET paid=paid+? WHERE id=?').run(amount, billId)
    return eventId
  }

  if (type === 'contractRecognize') {
    const billId = integer(cmd.billId, 'contract bill')
    const b = db.prepare(`SELECT b.*, c.customer, c.contractCode FROM contractBills b
      JOIN serviceContracts c ON c.id=b.contractId WHERE b.id=? AND b.entityId=?`).get(billId, entityId)
    check(b, 'Unknown contract bill for this company.')
    const unrec = b.deferred - b.recognized
    check(unrec > 0, 'No deferred revenue remains to recognize on this contract bill.')
    const amount = integer(cmd.amount ?? unrec, 'recognized amount in cents', 1, unrec)
    const reason = text(cmd.reason ?? '', 'reason', false) || `Recognize ${b.billRef} (${b.contractCode})`
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const accts = ensureContractAccounts(db, entityId, created)
    const eventId = journal(db, {
      entityId, type: 'contractRecognize', itemId: null, orderId: null, billId: null, sourceId: b.eventId,
      qty: 0, amount, party: b.customer, lot: '', reason,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, [[accts.deferred, amount, 0], [accts.revenue, 0, amount]], created, postDate)
    db.prepare('UPDATE contractBills SET recognized=recognized+? WHERE id=?').run(amount, billId)
    return eventId
  }

  if (type === 'contractStatus') {
    const contractId = integer(cmd.contractId, 'service contract')
    const c = db.prepare('SELECT * FROM serviceContracts WHERE id=? AND entityId=?').get(contractId, entityId)
    check(c, 'Unknown service contract for this company.')
    const reason = text(cmd.reason, 'status change reason')
    void reason
    if (cmd.extendMonths !== undefined && cmd.extendMonths !== null && cmd.extendMonths !== '') {
      const ext = integer(cmd.extendMonths, 'extension months', 1, 60)
      const nextEnd = addMonths(c.endDate, ext)
      db.prepare("UPDATE serviceContracts SET endDate=?,status='active' WHERE id=?").run(nextEnd, contractId)
      return contractId
    }
    const status = cmd.status
    check(contractStatuses.includes(status), 'Choose active, frozen, expired or cancelled status.')
    db.prepare('UPDATE serviceContracts SET status=? WHERE id=?').run(status, contractId)
    return contractId
  }

  if (type === 'warrantyClaim') {
    const unitId = integer(cmd.unitId, 'installed unit')
    const u = db.prepare('SELECT * FROM installedUnits WHERE id=? AND entityId=?').get(unitId, entityId)
    check(u, 'Unknown installed unit for this company.')
    const claimDate = day(cmd.claimDate ?? created.slice(0, 10))
    const issue = text(cmd.issue, 'issue description')
    let entitlement = 'out_of_warranty', contractId = null
    if (u.warrantyEnd && claimDate <= u.warrantyEnd) {
      entitlement = 'base_warranty'
    } else {
      const activeContract = db.prepare(`SELECT c.id FROM contractUnits cu
        JOIN serviceContracts c ON c.id=cu.contractId
        WHERE cu.unitId=? AND c.entityId=? AND c.status='active' AND c.startDate<=? AND c.endDate>=?
        ORDER BY c.id DESC LIMIT 1`).get(unitId, entityId, claimDate, claimDate)
      if (activeContract) {
        entitlement = 'service_contract'
        contractId = activeContract.id
      }
    }
    const claimCode = text(cmd.claimCode ?? '', 'claim code', false) || nextSeq(db, 'warrantyClaims', 'WC')
    return db.prepare(`INSERT INTO warrantyClaims(entityId,claimCode,unitId,contractId,customer,claimDate,entitlement,issue,resolution,costAmount,fundingAccount,costEventId,status,operator,created,closedAt)
      VALUES(?,?,?,?,?,?,?,?,'',0,'',null,'open','',?,'')`)
      .run(entityId, claimCode, unitId, contractId, u.customer, claimDate, entitlement, issue, created).lastInsertRowid
  }

  // warrantyClaimUpdate
  const claimId = integer(cmd.claimId, 'warranty claim')
  const w = db.prepare('SELECT * FROM warrantyClaims WHERE id=? AND entityId=?').get(claimId, entityId)
  check(w, 'Unknown warranty claim for this company.')
  check(w.status === 'open' || w.status === 'approved', 'Completed or rejected warranty claims cannot be modified.')
  const status = cmd.status ?? w.status
  check(claimStatuses.includes(status), 'Choose open, approved, completed or rejected.')
  const resolution = text(cmd.resolution ?? w.resolution, 'resolution', status === 'completed' || status === 'rejected')
  let costAmount = w.costAmount, fundingAccount = w.fundingAccount, costEventId = w.costEventId
  if (status === 'completed' && cmd.costAmount !== undefined && Number(cmd.costAmount) > 0) {
    costAmount = integer(cmd.costAmount, 'warranty cost in cents', 1, 100000000000)
    fundingAccount = text(cmd.fundingAccount ?? 'Cash', 'funding account')
    const kind = accountKind(db, entityId, fundingAccount)
    check(['bank', 'liability'].includes(kind), 'Choose a bank or liability account to fund warranty cost.')
    const postDate = day(cmd.postingDate ?? created.slice(0, 10))
    const accts = ensureContractAccounts(db, entityId, created)
    costEventId = journal(db, {
      entityId, type: 'warrantyCost', itemId: null, orderId: null, billId: null,
      qty: 0, amount: costAmount, party: w.customer, lot: '',
      reason: `${w.claimCode}: ${resolution}`,
      person: text(cmd.person ?? '', 'person', false), department: '', project: ''
    }, [[accts.warranty, costAmount, 0], [fundingAccount, 0, costAmount]], created, postDate)
  }
  const closedAt = (status === 'completed' || status === 'rejected') ? created : ''
  db.prepare(`UPDATE warrantyClaims SET status=?,resolution=?,costAmount=?,fundingAccount=?,costEventId=?,closedAt=? WHERE id=?`)
    .run(status, resolution, costAmount, fundingAccount, costEventId, closedAt, claimId)
  return claimId
}
