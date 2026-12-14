import { check, integer, text } from './validation.mjs'
import { day } from './finance.mjs'

export const groupTypes = [
  'entityCurrency', 'fxRate', 'consolGroup', 'consolMap', 'icElimination', 'icEliminationVoid'
]
export const gcSchemaVersion = 22

const validMethods = ['full', 'proportional']
const validCategories = ['ic_ar_ap', 'ic_sales_cogs', 'ic_equity', 'ic_profit', 'other']
const validKinds = ['bank', 'asset', 'liability', 'equity', 'income', 'expense']

export function initGroup(db) {
  db.exec(`
    CREATE TABLE entityCurrencies (
      entityId INTEGER PRIMARY KEY REFERENCES entities,
      currency TEXT NOT NULL CHECK(length(currency)=3),
      operator TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL
    ) STRICT;
    CREATE TABLE fxRates (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      fromCurrency TEXT NOT NULL CHECK(length(fromCurrency)=3),
      toCurrency TEXT NOT NULL CHECK(length(toCurrency)=3),
      effectiveDate TEXT NOT NULL,
      closingRate INTEGER NOT NULL CHECK(closingRate BETWEEN 1 AND 1000000000000),
      averageRate INTEGER NOT NULL CHECK(averageRate BETWEEN 1 AND 1000000000000),
      historicalRate INTEGER NOT NULL CHECK(historicalRate BETWEEN 1 AND 1000000000000),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, fromCurrency, toCurrency, effectiveDate),
      CHECK(fromCurrency <> toCurrency)
    ) STRICT;
    CREATE TABLE consolGroups (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      code TEXT NOT NULL COLLATE NOCASE,
      name TEXT NOT NULL,
      reportingCurrency TEXT NOT NULL CHECK(length(reportingCurrency)=3),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, code)
    ) STRICT;
    CREATE TABLE consolMembers (
      id INTEGER PRIMARY KEY,
      groupId INTEGER NOT NULL REFERENCES consolGroups,
      memberEntityId INTEGER NOT NULL REFERENCES entities,
      ownershipPct INTEGER NOT NULL CHECK(ownershipPct BETWEEN 1 AND 100),
      method TEXT NOT NULL CHECK(method IN ('full','proportional')),
      UNIQUE(groupId, memberEntityId)
    ) STRICT;
    CREATE TABLE consolMaps (
      id INTEGER PRIMARY KEY,
      groupId INTEGER NOT NULL REFERENCES consolGroups,
      memberEntityId INTEGER NOT NULL REFERENCES entities,
      sourceAccount TEXT NOT NULL COLLATE NOCASE,
      groupAccount TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL,
      UNIQUE(groupId, memberEntityId, sourceAccount)
    ) STRICT;
    CREATE TABLE icEliminations (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      groupId INTEGER NOT NULL REFERENCES consolGroups,
      elimCode TEXT NOT NULL COLLATE NOCASE,
      period TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('ic_ar_ap','ic_sales_cogs','ic_equity','ic_profit','other')),
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'posted' CHECK(status IN ('posted','voided')),
      voidReason TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      voidedAt TEXT NOT NULL DEFAULT '',
      UNIQUE(entityId, elimCode)
    ) STRICT;
    CREATE TABLE icEliminationLines (
      id INTEGER PRIMARY KEY,
      eliminationId INTEGER NOT NULL REFERENCES icEliminations,
      account TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('bank','asset','liability','equity','income','expense')),
      debit INTEGER NOT NULL DEFAULT 0 CHECK(debit >= 0),
      credit INTEGER NOT NULL DEFAULT 0 CHECK(credit >= 0),
      memo TEXT NOT NULL DEFAULT '',
      CHECK((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = ${gcSchemaVersion};
  `)
}

export function groupState(db) {
  return {
    entityCurrencies: db.prepare('SELECT * FROM entityCurrencies ORDER BY entityId').all(),
    fxRates: db.prepare('SELECT * FROM fxRates ORDER BY entityId, effectiveDate DESC, id DESC').all(),
    consolGroups: db.prepare('SELECT * FROM consolGroups ORDER BY id').all(),
    consolMembers: db.prepare('SELECT * FROM consolMembers ORDER BY groupId, id').all(),
    consolMaps: db.prepare('SELECT * FROM consolMaps ORDER BY id').all(),
    icEliminations: db.prepare('SELECT * FROM icEliminations ORDER BY id').all(),
    icEliminationLines: db.prepare('SELECT * FROM icEliminationLines ORDER BY id').all()
  }
}

function currencyCode(value, label) {
  const c = text(value, label).toUpperCase()
  check(/^[A-Z]{3}$/.test(c), `Use a 3-letter ISO currency code for ${label}.`)
  return c
}

function validPeriod(value) {
  const p = text(value, 'period')
  check(/^\d{4}(-\d{2})?$/.test(p), 'Use YYYY or YYYY-MM for the consolidation period.')
  if (p.length === 7) {
    const m = Number(p.slice(5))
    check(m >= 1 && m <= 12, 'Use month 01 through 12 for the consolidation period.')
  }
  return p
}

export function verifyGroup(db, version = gcSchemaVersion) {
  if (version < gcSchemaVersion) return

  for (const ec of db.prepare('SELECT * FROM entityCurrencies').all()) {
    if (!/^[A-Z]{3}$/.test(ec.currency)) throw new Error('Invalid company currency code.')
  }
  for (const r of db.prepare('SELECT * FROM fxRates').all()) {
    day(r.effectiveDate)
    if (!/^[A-Z]{3}$/.test(r.fromCurrency) || !/^[A-Z]{3}$/.test(r.toCurrency) || r.fromCurrency === r.toCurrency) {
      throw new Error('Exchange rate currency pair is invalid.')
    }
  }
  for (const g of db.prepare('SELECT * FROM consolGroups').all()) {
    if (!/^[A-Z]{3}$/.test(g.reportingCurrency)) throw new Error('Invalid consolidation reporting currency.')
    const members = db.prepare('SELECT * FROM consolMembers WHERE groupId=?').all(g.id)
    if (!members.length) throw new Error('Consolidation group has no member companies.')
  }
  for (const m of db.prepare('SELECT * FROM consolMaps').all()) {
    const member = db.prepare('SELECT 1 FROM consolMembers WHERE groupId=? AND memberEntityId=?').get(m.groupId, m.memberEntityId)
    if (!member) throw new Error('Consolidation account map references a non-member company.')
  }
  for (const e of db.prepare('SELECT * FROM icEliminations').all()) {
    const grp = db.prepare('SELECT entityId FROM consolGroups WHERE id=?').get(e.groupId)
    if (!grp || grp.entityId !== e.entityId) throw new Error('Intercompany elimination group reference is invalid.')
    if (!/^\d{4}(-\d{2})?$/.test(e.period)) throw new Error('Intercompany elimination period is invalid.')
    const lines = db.prepare('SELECT * FROM icEliminationLines WHERE eliminationId=?').all(e.id)
    if (lines.length < 2) throw new Error('Intercompany elimination must have at least two lines.')
    const net = lines.reduce((s, l) => s + l.debit - l.credit, 0)
    const debits = lines.reduce((s, l) => s + l.debit, 0)
    if (net !== 0 || debits <= 0) throw new Error('Intercompany elimination journal does not balance.')
    if (e.status === 'voided' && (!e.voidReason.trim() || !e.voidedAt)) {
      throw new Error('Voided intercompany elimination is missing reason or timestamp.')
    }
  }
}

export function group(db, cmd) {
  const { type, entityId } = cmd
  const created = new Date().toISOString()

  if (type === 'entityCurrency') {
    const targetId = cmd.targetEntityId !== undefined && cmd.targetEntityId !== null && cmd.targetEntityId !== ''
      ? integer(cmd.targetEntityId, 'company') : entityId
    check(db.prepare('SELECT id FROM entities WHERE id=?').get(targetId), 'Unknown company.')
    const currency = currencyCode(cmd.currency, 'company currency')
    db.prepare(`INSERT INTO entityCurrencies(entityId,currency,operator,updated) VALUES(?,?,'',?)
      ON CONFLICT(entityId) DO UPDATE SET currency=excluded.currency, operator='', updated=excluded.updated`)
      .run(targetId, currency, created)
    return targetId
  }

  if (type === 'fxRate') {
    const fromCurrency = currencyCode(cmd.fromCurrency, 'from currency')
    const toCurrency = currencyCode(cmd.toCurrency, 'to currency')
    check(fromCurrency !== toCurrency, 'Choose two different currencies for an exchange rate.')
    const effectiveDate = day(cmd.effectiveDate ?? created.slice(0, 10))
    const closingRate = integer(cmd.closingRate, 'closing exchange rate', 1, 1000000000000)
    const averageRate = integer(cmd.averageRate ?? closingRate, 'average exchange rate', 1, 1000000000000)
    const historicalRate = integer(cmd.historicalRate ?? closingRate, 'historical exchange rate', 1, 1000000000000)
    const notes = text(cmd.notes ?? '', 'notes', false)
    db.prepare(`INSERT INTO fxRates(entityId,fromCurrency,toCurrency,effectiveDate,closingRate,averageRate,historicalRate,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(entityId,fromCurrency,toCurrency,effectiveDate) DO UPDATE SET
      closingRate=excluded.closingRate, averageRate=excluded.averageRate, historicalRate=excluded.historicalRate,
      notes=excluded.notes, operator='', created=excluded.created`)
      .run(entityId, fromCurrency, toCurrency, effectiveDate, closingRate, averageRate, historicalRate, notes, '', created)
    return db.prepare('SELECT id FROM fxRates WHERE entityId=? AND fromCurrency=? AND toCurrency=? AND effectiveDate=?')
      .get(entityId, fromCurrency, toCurrency, effectiveDate).id
  }

  if (type === 'consolGroup') {
    const name = text(cmd.name, 'group name')
    const reportingCurrency = currencyCode(cmd.reportingCurrency, 'reporting currency')
    const active = cmd.active === undefined ? 1 : (cmd.active ? 1 : 0)
    const notes = text(cmd.notes ?? '', 'notes', false)
    check(Array.isArray(cmd.members) && cmd.members.length >= 1 && cmd.members.length <= 50,
      'Add 1 to 50 member companies to the consolidation group.')
    const seen = new Set()
    const cleanMembers = []
    for (const m of cmd.members) {
      check(m && typeof m === 'object' && !Array.isArray(m), 'Enter valid member company rows.')
      const memberEntityId = integer(m.memberEntityId, 'member company')
      check(db.prepare('SELECT id FROM entities WHERE id=?').get(memberEntityId), 'Unknown member company.')
      check(!seen.has(memberEntityId), 'List each member company at most once per group.')
      seen.add(memberEntityId)
      const ownershipPct = integer(m.ownershipPct ?? 100, 'ownership percentage', 1, 100)
      const method = m.method ?? 'full'
      check(validMethods.includes(method), 'Choose full or proportional consolidation method.')
      cleanMembers.push({ memberEntityId, ownershipPct, method })
    }

    if (cmd.groupId !== undefined && cmd.groupId !== null && cmd.groupId !== '') {
      const groupId = integer(cmd.groupId, 'consolidation group')
      check(db.prepare('SELECT id FROM consolGroups WHERE id=? AND entityId=?').get(groupId, entityId),
        'Unknown consolidation group for this company.')
      db.prepare('UPDATE consolGroups SET name=?,reportingCurrency=?,active=?,notes=? WHERE id=?')
        .run(name, reportingCurrency, active, notes, groupId)
      db.prepare('DELETE FROM consolMembers WHERE groupId=?').run(groupId)
      const insMem = db.prepare('INSERT INTO consolMembers(groupId,memberEntityId,ownershipPct,method) VALUES(?,?,?,?)')
      for (const m of cleanMembers) insMem.run(groupId, m.memberEntityId, m.ownershipPct, m.method)
      return groupId
    }

    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM consolGroups').get().n
    const code = text(cmd.code ?? '', 'group code', false) || ('GRP-' + String(nextNum).padStart(4, '0'))
    const groupId = db.prepare(`INSERT INTO consolGroups(entityId,code,name,reportingCurrency,active,notes,operator,created)
      VALUES(?,?,?,?,?,?,'',?)`).run(entityId, code, name, reportingCurrency, active, notes, created).lastInsertRowid
    const insMem = db.prepare('INSERT INTO consolMembers(groupId,memberEntityId,ownershipPct,method) VALUES(?,?,?,?)')
    for (const m of cleanMembers) insMem.run(groupId, m.memberEntityId, m.ownershipPct, m.method)
    return groupId
  }

  if (type === 'consolMap') {
    if (cmd.delete) {
      const id = integer(cmd.id, 'account mapping')
      const row = db.prepare(`SELECT m.id FROM consolMaps m JOIN consolGroups g ON g.id=m.groupId WHERE m.id=? AND g.entityId=?`)
        .get(id, entityId)
      check(row, 'Unknown consolidation account mapping for this company.')
      db.prepare('DELETE FROM consolMaps WHERE id=?').run(id)
      return id
    }
    const groupId = integer(cmd.groupId, 'consolidation group')
    check(db.prepare('SELECT id FROM consolGroups WHERE id=? AND entityId=?').get(groupId, entityId),
      'Unknown consolidation group for this company.')
    const memberEntityId = integer(cmd.memberEntityId, 'member company')
    check(db.prepare('SELECT 1 FROM consolMembers WHERE groupId=? AND memberEntityId=?').get(groupId, memberEntityId),
      'Selected company is not a member of this consolidation group.')
    const sourceAccount = text(cmd.sourceAccount, 'subsidiary account')
    const groupAccount = text(cmd.groupAccount, 'consolidated account')
    db.prepare(`INSERT INTO consolMaps(groupId,memberEntityId,sourceAccount,groupAccount,operator,updated)
      VALUES(?,?,?,?,'',?) ON CONFLICT(groupId,memberEntityId,sourceAccount) DO UPDATE SET
      groupAccount=excluded.groupAccount, operator='', updated=excluded.updated`)
      .run(groupId, memberEntityId, sourceAccount, groupAccount, created)
    return db.prepare('SELECT id FROM consolMaps WHERE groupId=? AND memberEntityId=? AND sourceAccount=? COLLATE NOCASE')
      .get(groupId, memberEntityId, sourceAccount).id
  }

  if (type === 'icElimination') {
    const groupId = integer(cmd.groupId, 'consolidation group')
    const grp = db.prepare('SELECT * FROM consolGroups WHERE id=? AND entityId=?').get(groupId, entityId)
    check(grp, 'Unknown consolidation group for this company.')
    const period = validPeriod(cmd.period)
    const category = cmd.category ?? 'ic_ar_ap'
    check(validCategories.includes(category), 'Choose a valid elimination category.')
    const description = text(cmd.description, 'description')
    check(Array.isArray(cmd.lines) && cmd.lines.length >= 2 && cmd.lines.length <= 50,
      'Enter 2 to 50 balanced elimination journal lines.')
    const cleanLines = []
    let sumDebit = 0, sumCredit = 0
    for (const l of cmd.lines) {
      check(l && typeof l === 'object' && !Array.isArray(l), 'Enter valid elimination lines.')
      const account = text(l.account, 'account')
      const kind = l.kind
      check(validKinds.includes(kind), 'Choose bank, asset, liability, equity, income or expense for each line.')
      const debit = integer(l.debit ?? 0, 'debit in cents', 0, 100000000000)
      const credit = integer(l.credit ?? 0, 'credit in cents', 0, 100000000000)
      check((debit > 0 && credit === 0) || (credit > 0 && debit === 0), 'Enter either a debit or a credit per line.')
      sumDebit += debit
      sumCredit += credit
      cleanLines.push({ account, kind, debit, credit, memo: text(l.memo ?? '', 'memo', false) })
    }
    check(sumDebit > 0 && sumDebit === sumCredit, 'Intercompany elimination debits and credits must balance.')
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM icEliminations').get().n
    const elimCode = text(cmd.elimCode ?? '', 'elimination code', false) || ('ELIM-' + String(nextNum).padStart(4, '0'))
    const elimId = db.prepare(`INSERT INTO icEliminations(entityId,groupId,elimCode,period,category,description,status,voidReason,operator,created,voidedAt)
      VALUES(?,?,?,?,?,?,'posted','','',?,'')`)
      .run(entityId, groupId, elimCode, period, category, description, created).lastInsertRowid
    const addLine = db.prepare('INSERT INTO icEliminationLines(eliminationId,account,kind,debit,credit,memo) VALUES(?,?,?,?,?,?)')
    for (const l of cleanLines) addLine.run(elimId, l.account, l.kind, l.debit, l.credit, l.memo)
    return elimId
  }

  // icEliminationVoid
  const eliminationId = integer(cmd.eliminationId, 'elimination')
  const elim = db.prepare('SELECT * FROM icEliminations WHERE id=? AND entityId=?').get(eliminationId, entityId)
  check(elim, 'Unknown intercompany elimination for this company.')
  check(elim.status === 'posted', 'This elimination is already voided.')
  const reason = text(cmd.reason, 'void reason')
  db.prepare("UPDATE icEliminations SET status='voided',voidReason=?,voidedAt=? WHERE id=?").run(reason, created, eliminationId)
  return eliminationId
}
