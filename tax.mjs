import { check, integer, text } from './validation.mjs'
import { accountKind, day } from './finance.mjs'
import { computeSalesTaxPeriod } from './web/tax.js'

export const taxSchemaVersion = 27
export const taxTypes = [
  'taxCodeSave',
  'taxExemptionSave',
  'vendorTaxSave',
  'taxReturnCreate',
  'taxReturnFile',
  'taxReturnRemit',
  'taxReturnVoid'
]

const validTaxTypes = ['sales_tax', 'use_tax', 'vat', 'gst']
const validExemptionReasons = ['resale', 'nonprofit', 'government', 'manufacturing', 'agriculture', 'other']
const validExemptionStatuses = ['active', 'revoked']
const validVendorForms = ['1099_nec', '1099_misc', 'exempt']
const validReturnStatuses = ['draft', 'filed', 'remitted', 'voided']

export function initTax(db) {
  db.exec(`
    CREATE TABLE taxCodes (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      code TEXT NOT NULL COLLATE NOCASE,
      name TEXT NOT NULL,
      jurisdiction TEXT NOT NULL,
      taxType TEXT NOT NULL CHECK(taxType IN ('sales_tax','use_tax','vat','gst')),
      rateBps INTEGER NOT NULL CHECK(rateBps BETWEEN 0 AND 10000),
      effectiveFrom TEXT NOT NULL,
      effectiveTo TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, code)
    ) STRICT;
    CREATE TABLE taxExemptions (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      customer TEXT NOT NULL COLLATE NOCASE,
      certNumber TEXT NOT NULL COLLATE NOCASE,
      jurisdiction TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(reason IN ('resale','nonprofit','government','manufacturing','agriculture','other')),
      validFrom TEXT NOT NULL,
      validThrough TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, certNumber)
    ) STRICT;
    CREATE TABLE vendorTaxProfiles (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      supplier TEXT NOT NULL COLLATE NOCASE,
      formType TEXT NOT NULL CHECK(formType IN ('1099_nec','1099_misc','exempt')),
      tinLast4 TEXT NOT NULL DEFAULT '',
      thresholdCents INTEGER NOT NULL DEFAULT 60000 CHECK(thresholdCents BETWEEN 0 AND 100000000),
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, supplier)
    ) STRICT;
    CREATE TABLE taxReturns (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      returnCode TEXT NOT NULL COLLATE NOCASE,
      taxCodeId INTEGER REFERENCES taxCodes,
      jurisdiction TEXT NOT NULL,
      periodStart TEXT NOT NULL,
      periodEnd TEXT NOT NULL,
      grossSales INTEGER NOT NULL,
      exemptSales INTEGER NOT NULL,
      taxableSales INTEGER NOT NULL,
      taxCollected INTEGER NOT NULL,
      adjustmentAmount INTEGER NOT NULL DEFAULT 0,
      adjustmentAccount TEXT NOT NULL DEFAULT '',
      netDue INTEGER NOT NULL CHECK(netDue >= 0),
      status TEXT NOT NULL CHECK(status IN ('draft','filed','remitted','voided')),
      filingRef TEXT NOT NULL DEFAULT '',
      bankAccount TEXT NOT NULL DEFAULT '',
      remitDate TEXT NOT NULL DEFAULT '',
      remitEventId INTEGER REFERENCES events,
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, returnCode)
    ) STRICT;
    UPDATE revision SET token = hex(randomblob(16));
    PRAGMA user_version = 27;
  `)
}

export function taxState(db) {
  return {
    taxCodes: db.prepare('SELECT * FROM taxCodes ORDER BY id').all(),
    taxExemptions: db.prepare('SELECT * FROM taxExemptions ORDER BY id').all(),
    vendorTaxProfiles: db.prepare('SELECT * FROM vendorTaxProfiles ORDER BY id').all(),
    taxReturns: db.prepare('SELECT * FROM taxReturns ORDER BY id').all()
  }
}

export function verifyTax(db, version = taxSchemaVersion) {
  if (version < 27) return
  for (const t of ['taxCodes', 'taxExemptions', 'vendorTaxProfiles', 'taxReturns']) {
    db.prepare(`SELECT id FROM ${t} LIMIT 1`).get()
  }
  for (const c of db.prepare('SELECT * FROM taxCodes').iterate()) {
    if (!validTaxTypes.includes(c.taxType) || !Number.isSafeInteger(c.rateBps) || c.rateBps < 0 || c.rateBps > 10000) {
      throw new Error('Invalid tax code rate or type.')
    }
    day(c.effectiveFrom)
    if (c.effectiveTo && day(c.effectiveTo) < c.effectiveFrom) {
      throw new Error('Tax code effective date range is invalid.')
    }
  }
  for (const e of db.prepare('SELECT * FROM taxExemptions').iterate()) {
    if (!validExemptionReasons.includes(e.reason) || !validExemptionStatuses.includes(e.status) ||
        day(e.validFrom) > day(e.validThrough)) {
      throw new Error('Tax exemption certificate dates or status are invalid.')
    }
  }
  for (const v of db.prepare('SELECT * FROM vendorTaxProfiles').iterate()) {
    if (!validVendorForms.includes(v.formType) ||
        (v.formType !== 'exempt' ? !/^\d{4}$/.test(v.tinLast4) : !/^(\d{4})?$/.test(v.tinLast4))) {
      throw new Error('Vendor 1099 profile TIN last 4 or form type is invalid.')
    }
  }
  const activeReturns = db.prepare("SELECT * FROM taxReturns WHERE status<>'voided' ORDER BY entityId,id").all()
  for (const r of db.prepare('SELECT * FROM taxReturns').iterate()) {
    if (!validReturnStatuses.includes(r.status) || day(r.periodStart) > day(r.periodEnd) ||
        r.taxCollected + r.adjustmentAmount !== r.netDue || r.netDue < 0) {
      throw new Error('Tax return figures or dates are inconsistent.')
    }
    if (r.taxCodeId != null) {
      const code = db.prepare('SELECT entityId FROM taxCodes WHERE id=?').get(r.taxCodeId)
      if (!code || code.entityId !== r.entityId) throw new Error('Tax return tax code belongs to another company.')
    }
    if (r.adjustmentAmount !== 0 && !['income', 'expense'].includes(accountKind(db, r.entityId, r.adjustmentAccount))) {
      throw new Error('Tax return adjustment account must be an income or expense account.')
    }
    if ((r.status === 'filed' || r.status === 'remitted') && !r.filingRef.trim()) {
      throw new Error('Filed or remitted tax return is missing its filing reference.')
    }
    if (r.status === 'remitted') {
      day(r.remitDate)
      if (r.remitEventId != null) {
        const ev = db.prepare('SELECT * FROM events WHERE id=?').get(r.remitEventId)
        if (!ev || ev.entityId !== r.entityId || ev.type !== 'taxRemit' || ev.postingDate !== r.remitDate) {
          throw new Error('Tax remittance journal entry does not match tax return.')
        }
        const debit = db.prepare("SELECT coalesce(debit,0) AS d FROM lines WHERE eventId=? AND account='Sales tax payable'")
          .get(r.remitEventId)?.d ?? 0
        if (debit !== Math.max(0, r.taxCollected)) {
          throw new Error('Tax remittance debit to Sales tax payable does not match return collected tax.')
        }
      }
    } else if (r.remitEventId != null) {
      throw new Error('Unremitted tax return cannot reference a remittance entry.')
    }
  }
  for (let i = 0; i < activeReturns.length; i++) {
    for (let j = i + 1; j < activeReturns.length; j++) {
      const a = activeReturns[i], b = activeReturns[j]
      if (a.entityId === b.entityId && a.taxCodeId === b.taxCodeId &&
          a.periodStart <= b.periodEnd && a.periodEnd >= b.periodStart) {
        throw new Error('Non-voided tax returns cannot cover overlapping periods for the same tax scope.')
      }
    }
  }
}

export function tax(db, cmd, journal) {
  const { entityId, type } = cmd
  const created = new Date().toISOString()

  if (type === 'taxCodeSave') {
    const code = text(cmd.code, 'tax code')
    const name = text(cmd.name, 'description')
    const jurisdiction = text(cmd.jurisdiction, 'jurisdiction')
    const taxType = text(cmd.taxType ?? 'sales_tax', 'tax type')
    check(validTaxTypes.includes(taxType), 'Choose sales_tax, use_tax, vat, or gst.')
    const rateBps = integer(cmd.rateBps, 'tax rate in basis points', 0, 10000)
    const effectiveFrom = day(cmd.effectiveFrom ?? created.slice(0, 10))
    const effectiveTo = cmd.effectiveTo ? day(cmd.effectiveTo) : ''
    check(!effectiveTo || effectiveTo >= effectiveFrom, 'Choose an end date on or after the effective start date.')
    const active = Number(cmd.active === undefined ? true : Boolean(cmd.active))
    const notes = text(cmd.notes ?? '', 'notes', false)
    const existing = db.prepare('SELECT id FROM taxCodes WHERE entityId=? AND code=? COLLATE NOCASE').get(entityId, code)
    if (existing) {
      db.prepare(`UPDATE taxCodes SET code=?,name=?,jurisdiction=?,taxType=?,rateBps=?,effectiveFrom=?,effectiveTo=?,active=?,notes=?
        WHERE id=?`).run(code, name, jurisdiction, taxType, rateBps, effectiveFrom, effectiveTo, active, notes, existing.id)
      return existing.id
    }
    return db.prepare(`INSERT INTO taxCodes(entityId,code,name,jurisdiction,taxType,rateBps,effectiveFrom,effectiveTo,active,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, code, name, jurisdiction, taxType, rateBps, effectiveFrom, effectiveTo, active, notes, created).lastInsertRowid
  }

  if (type === 'taxExemptionSave') {
    const customer = text(cmd.customer, 'customer')
    const certNumber = text(cmd.certNumber, 'certificate number')
    const jurisdiction = text(cmd.jurisdiction, 'jurisdiction')
    const reason = text(cmd.reason ?? 'resale', 'exemption reason')
    check(validExemptionReasons.includes(reason), 'Choose a valid exemption reason.')
    const validFrom = day(cmd.validFrom ?? created.slice(0, 10))
    const validThrough = day(cmd.validThrough)
    check(validThrough >= validFrom, 'Choose a valid-through date on or after valid-from.')
    const status = text(cmd.status ?? 'active', 'certificate status')
    check(validExemptionStatuses.includes(status), 'Choose active or revoked.')
    const notes = text(cmd.notes ?? '', 'notes', false)
    const existing = db.prepare('SELECT id FROM taxExemptions WHERE entityId=? AND certNumber=? COLLATE NOCASE').get(entityId, certNumber)
    if (existing) {
      db.prepare(`UPDATE taxExemptions SET customer=?,certNumber=?,jurisdiction=?,reason=?,validFrom=?,validThrough=?,status=?,notes=?
        WHERE id=?`).run(customer, certNumber, jurisdiction, reason, validFrom, validThrough, status, notes, existing.id)
      return existing.id
    }
    return db.prepare(`INSERT INTO taxExemptions(entityId,customer,certNumber,jurisdiction,reason,validFrom,validThrough,status,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,'',?)`)
      .run(entityId, customer, certNumber, jurisdiction, reason, validFrom, validThrough, status, notes, created).lastInsertRowid
  }

  if (type === 'vendorTaxSave') {
    const supplier = text(cmd.supplier, 'supplier')
    const formType = text(cmd.formType ?? '1099_nec', '1099 form type')
    check(validVendorForms.includes(formType), 'Choose 1099_nec, 1099_misc, or exempt.')
    const tinLast4 = text(cmd.tinLast4 ?? '', 'TIN/EIN last 4 digits', formType !== 'exempt')
    check(formType !== 'exempt' ? /^\d{4}$/.test(tinLast4) : /^(\d{4})?$/.test(tinLast4),
      'Store only the last 4 digits of a TIN/EIN (4 digits, never full SSN/EIN).')
    const thresholdCents = integer(cmd.thresholdCents ?? 60000, 'reportable threshold in cents', 0, 100000000)
    const active = Number(cmd.active === undefined ? true : Boolean(cmd.active))
    const notes = text(cmd.notes ?? '', 'notes', false)
    const existing = db.prepare('SELECT id FROM vendorTaxProfiles WHERE entityId=? AND supplier=? COLLATE NOCASE').get(entityId, supplier)
    if (existing) {
      db.prepare(`UPDATE vendorTaxProfiles SET supplier=?,formType=?,tinLast4=?,thresholdCents=?,active=?,notes=?
        WHERE id=?`).run(supplier, formType, tinLast4, thresholdCents, active, notes, existing.id)
      return existing.id
    }
    return db.prepare(`INSERT INTO vendorTaxProfiles(entityId,supplier,formType,tinLast4,thresholdCents,active,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,'',?)`)
      .run(entityId, supplier, formType, tinLast4, thresholdCents, active, notes, created).lastInsertRowid
  }

  if (type === 'taxReturnCreate') {
    const periodStart = day(cmd.periodStart)
    const periodEnd = day(cmd.periodEnd)
    check(periodStart <= periodEnd, 'Choose a period end on or after the period start.')
    let taxCodeId = null, codeRow = null
    if (cmd.taxCodeId !== undefined && cmd.taxCodeId !== null && cmd.taxCodeId !== '') {
      taxCodeId = integer(cmd.taxCodeId, 'tax code')
      codeRow = db.prepare('SELECT * FROM taxCodes WHERE id=? AND entityId=?').get(taxCodeId, entityId)
      check(codeRow, 'Choose a tax code defined in this company.')
    }
    const jurisdiction = text(cmd.jurisdiction ?? codeRow?.jurisdiction, 'jurisdiction')
    const adjustmentAmount = integer(cmd.adjustmentAmount ?? 0, 'adjustment amount in cents', -100000000, 100000000)
    let adjustmentAccount = ''
    if (adjustmentAmount !== 0) {
      adjustmentAccount = text(cmd.adjustmentAccount, 'adjustment GL account')
      const kind = accountKind(db, entityId, adjustmentAccount)
      check(['income', 'expense'].includes(kind), 'Choose an income or expense account for tax adjustments.')
    }
    const overlap = taxCodeId === null
      ? db.prepare("SELECT 1 FROM taxReturns WHERE entityId=? AND taxCodeId IS NULL AND status<>'voided' AND periodStart<=? AND periodEnd>=?")
        .get(entityId, periodEnd, periodStart)
      : db.prepare("SELECT 1 FROM taxReturns WHERE entityId=? AND taxCodeId=? AND status<>'voided' AND periodStart<=? AND periodEnd>=?")
        .get(entityId, taxCodeId, periodEnd, periodStart)
    check(!overlap, 'An active tax return already covers all or part of this period for this tax scope.')

    const events = db.prepare('SELECT * FROM history WHERE entityId=? ORDER BY id').all(entityId)
    const lines = db.prepare('SELECT l.* FROM lines l JOIN events e ON e.id=l.eventId WHERE e.entityId=?').all(entityId)
    const summary = computeSalesTaxPeriod(events, lines, {
      periodStart, periodEnd, taxRateBps: codeRow ? codeRow.rateBps : null
    })
    check(summary.taxCollected >= 0, 'Collected sales tax cannot be negative for a return period.')
    const netDue = summary.taxCollected + adjustmentAmount
    check(netDue >= 0, 'Adjustment cannot reduce net tax due below $0.00.')
    const notes = text(cmd.notes ?? '', 'notes', false)
    const nextNum = db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM taxReturns WHERE entityId=?').get(entityId).n
    const returnCode = 'TAX-' + String(nextNum).padStart(4, '0')
    return db.prepare(`INSERT INTO taxReturns(
        entityId,returnCode,taxCodeId,jurisdiction,periodStart,periodEnd,
        grossSales,exemptSales,taxableSales,taxCollected,adjustmentAmount,adjustmentAccount,netDue,
        status,filingRef,bankAccount,remitDate,remitEventId,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'draft','','','',NULL,?,'',?)`)
      .run(entityId, returnCode, taxCodeId, jurisdiction, periodStart, periodEnd,
        summary.grossSales, summary.exemptSales, summary.taxableSales, summary.taxCollected,
        adjustmentAmount, adjustmentAccount, netDue, notes, created).lastInsertRowid
  }

  if (type === 'taxReturnFile') {
    const returnId = integer(cmd.returnId, 'tax return')
    const r = db.prepare('SELECT * FROM taxReturns WHERE id=? AND entityId=?').get(returnId, entityId)
    check(r, 'Unknown tax return for this company.')
    check(r.status === 'draft', 'Only draft tax returns can be marked filed.')
    const filingRef = text(cmd.filingRef, 'filing reference')
    db.prepare("UPDATE taxReturns SET status='filed',filingRef=? WHERE id=?").run(filingRef, returnId)
    return returnId
  }

  if (type === 'taxReturnRemit') {
    const returnId = integer(cmd.returnId, 'tax return')
    const r = db.prepare('SELECT * FROM taxReturns WHERE id=? AND entityId=?').get(returnId, entityId)
    check(r, 'Unknown tax return for this company.')
    check(r.status === 'filed', 'Mark this tax return filed before posting remittance.')
    const remitDate = day(cmd.remitDate ?? created.slice(0, 10))
    const needsBank = r.netDue > 0
    const bankAccount = needsBank ? text(cmd.bankAccount ?? 'Cash', 'bank account') : ''
    if (needsBank) check(accountKind(db, entityId, bankAccount) === 'bank', 'Choose a cash or bank account for remittance.')

    let remitEventId = null
    if (r.taxCollected > 0 || r.adjustmentAmount !== 0 || r.netDue > 0) {
      const entries = []
      if (r.taxCollected > 0) entries.push(['Sales tax payable', r.taxCollected, 0])
      if (r.adjustmentAmount > 0) entries.push([r.adjustmentAccount, r.adjustmentAmount, 0])
      if (r.adjustmentAmount < 0) entries.push([r.adjustmentAccount, 0, -r.adjustmentAmount])
      if (r.netDue > 0) entries.push([bankAccount, 0, r.netDue])
      remitEventId = journal(db, {
        entityId, type: 'taxRemit', itemId: null, orderId: null, billId: null,
        qty: 0, amount: r.netDue || r.taxCollected, party: r.jurisdiction,
        person: '', department: '', project: '', lot: '',
        reason: `${r.returnCode} · ${r.filingRef}`
      }, entries, created, remitDate)
    }
    db.prepare("UPDATE taxReturns SET status='remitted',bankAccount=?,remitDate=?,remitEventId=? WHERE id=?")
      .run(bankAccount, remitDate, remitEventId, returnId)
    return returnId
  }

  if (type === 'taxReturnVoid') {
    const returnId = integer(cmd.returnId, 'tax return')
    const r = db.prepare('SELECT * FROM taxReturns WHERE id=? AND entityId=?').get(returnId, entityId)
    check(r, 'Unknown tax return for this company.')
    check(['draft', 'filed'].includes(r.status), 'Only draft or filed tax returns can be voided.')
    const reason = text(cmd.reason, 'void reason')
    db.prepare("UPDATE taxReturns SET status='voided',notes=? WHERE id=?").run(reason, returnId)
    return returnId
  }

  check(false, 'Unsupported tax transaction.')
}
