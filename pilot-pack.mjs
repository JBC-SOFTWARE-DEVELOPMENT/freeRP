import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { init, post, schemaVersion, state } from './ledger.mjs'
import { backup, restore, verify } from './recovery.mjs'
import { statements } from './web/statements.js'

const argIdx = process.argv.indexOf('--out')
const outDir = argIdx !== -1 && process.argv[argIdx + 1] ? resolve(process.argv[argIdx + 1]) : ''

const workDir = mkdtempSync(join(tmpdir(), 'freerp-pilot-pack-'))
let db, restoredDb
try {
  db = new DatabaseSync(join(workDir, 'books.sqlite'))
  const sampleDb = new DatabaseSync(join(workDir, 'sample.sqlite'))
  init(db)
  init(sampleDb)
  sampleDb.close()

  const entityId = post(db, { type: 'entity', name: 'Harbor Parts & Service LLC' })
  const send = (type, fields = {}) => post(db, { entityId, type, ...fields })

  // Enable core operating workflows for a 30-day parallel month drill
  send('modules', {
    enabled: ['purchasing', 'warehouse', 'sales', 'finance', 'manufacturing', 'treasury', 'tax', 'assistant']
  })

  // Accounts & Opening Balances (Jan 1)
  send('account', { kind: 'expense', name: 'Utilities' })
  send('account', { kind: 'expense', name: 'Contract services' })
  send('account', { kind: 'bank', name: 'Payroll bank' })
  send('opening', {
    postingDate: '2026-01-01',
    reason: 'Opening balance for 30-day parallel month',
    lines: [
      { account: 'Cash', debit: 2500000 },
      { account: 'Opening equity', credit: 2500000 }
    ]
  })

  // Master data: suppliers, customers, leading-zero barcode item, average & standard items
  send('contact', { kind: 'supplier', name: 'Metro Seals Inc', contact: 'Dana', phone: '305-555-0101', terms: 15 })
  send('contact', { kind: 'supplier', name: 'Apex Millwrights', contact: 'Ray', phone: '305-555-0144', terms: 15 })
  send('contact', { kind: 'customer', name: 'Bay Marine Repair', contact: 'Elena', phone: '305-555-0199', terms: 30 })

  const sealId = send('item', {
    sku: 'SEAL-01', name: 'Hydraulic Shaft Seal', barcode: '004120001892',
    supplier: 'Metro Seals Inc', qty: 10, min: 4, target: 20, pack: 1,
    cost: 1200, price: 3000, costing: 'fifo', postingDate: '2026-01-02'
  })
  const pumpId = send('item', {
    sku: 'PUMP-20', name: 'Transfer Pump Assembly', barcode: '008812345601',
    supplier: 'Metro Seals Inc', qty: 4, min: 2, target: 8, pack: 1,
    cost: 4500, price: 9500, costing: 'average', postingDate: '2026-01-02'
  })
  const kitId = send('item', {
    sku: 'KIT-50', name: 'Overhaul Service Kit', barcode: '007700112233',
    supplier: 'In-house', qty: 0, min: 1, target: 5, pack: 1,
    cost: 2000, price: 5000, costing: 'standard', postingDate: '2026-01-02'
  })

  // Tax setup (6% FL state sales tax + 1099-NEC vendor profile with masked last-4 TIN)
  const flCodeId = send('taxCodeSave', {
    code: 'FL-6', name: 'Florida Sales Tax', jurisdiction: 'Florida',
    taxType: 'sales_tax', rateBps: 600, effectiveFrom: '2026-01-01', active: true
  })
  send('taxExemptionSave', {
    customer: 'South Dade School Shop', certNumber: 'FL-GOV-01',
    jurisdiction: 'Florida', reason: 'government', validFrom: '2026-01-01', validThrough: '2027-12-31'
  })
  send('vendorTaxSave', {
    supplier: 'Apex Millwrights', formType: '1099_nec', tinLast4: '4821', thresholdCents: 60000
  })

  // Purchasing, receiving with freight, 3-way bill match, partial/full payments (Jan 4-10)
  const po1 = send('order', { itemId: sealId, qty: 10, postingDate: '2026-01-04', reason: 'Monthly restock' })
  send('receive', { orderId: po1, qty: 6, freight: 300, lot: 'JAN-A', postingDate: '2026-01-06', reason: 'Partial delivery' })
  const bill1 = send('bill', { orderId: po1, qty: 6, cost: 1200, ref: 'MS-1001', postingDate: '2026-01-07' })
  send('pay', { billId: bill1, amount: 7200, postingDate: '2026-01-10', reason: 'Pay Metro Seals MS-1001' })

  // Non-PO expense vouchers (Utilities + 1099-NEC contractor invoice > $600) (Jan 8-14)
  const vUtil = send('apVoucher', {
    supplier: 'City Power Co', ref: 'UTIL-2026-01', description: 'January electricity & water',
    postingDate: '2026-01-08', terms: 10,
    lines: [{ account: 'Utilities', amount: 45000, memo: 'Shop power' }]
  })
  send('apVoucherPay', { voucherId: vUtil, bankAccount: 'Cash', amount: 45000, postingDate: '2026-01-12', reason: 'Utility bill' })

  const vApex = send('apVoucher', {
    supplier: 'Apex Millwrights', ref: 'AM-2026-09', description: 'Bench lathe alignment & calibration',
    postingDate: '2026-01-09', terms: 15,
    lines: [{ account: 'Contract services', amount: 120000, memo: '1099-NEC service' }]
  })
  send('apVoucherPay', { voucherId: vApex, bankAccount: 'Cash', amount: 120000, postingDate: '2026-01-14', reason: 'Contractor payment' })

  // Manufacturing work order consuming raw stock into KIT-50 (Jan 12-16)
  const bomId = send('bom', { itemId: kitId, postingDate: '2026-01-12', reason: 'Standard build spec', lines: [{ itemId: sealId, qty: 1 }] })
  const woId = send('workOrder', { eventId: bomId, qty: 2, due: '2026-01-20', postingDate: '2026-01-13', reason: 'Stock build' })
  send('startWork', { eventId: woId, postingDate: '2026-01-14', reason: 'Issue seals' })
  send('workCost', { eventId: woId, minutes: 30, rate: 2400, overhead: 400, postingDate: '2026-01-15', person: 'Tech', reason: 'Assembly labor' })
  send('finishWork', { eventId: woId, postingDate: '2026-01-16', reason: 'Complete kits' })

  // Sales: counter cash sale (6% tax) + quoted invoice (6% tax), partial collection, return, final settlement (Jan 17-24)
  send('sale', { itemId: sealId, qty: 2, party: 'Counter Walk-In', taxRate: 600, postingDate: '2026-01-17', reason: 'Counter checkout' })

  const stBeforeQuote = state(db)
  const mainBinId = stBeforeQuote.bins.find(b => b.entityId === entityId).id
  const quoteId = send('estimate', {
    party: 'Bay Marine Repair', terms: 30, postingDate: '2026-01-18',
    lines: [{ itemId: pumpId, qty: 2 }, { itemId: kitId, qty: 1 }]
  })
  const quoteLines = state(db).sales.filter(s => s.documentId === quoteId)
  const orderId = send('reserve', {
    eventId: quoteId, postingDate: '2026-01-18',
    lines: quoteLines.map(l => ({ eventId: l.id, qty: l.qty, binId: mainBinId }))
  })
  const orderLines = state(db).sales.filter(s => s.documentId === orderId)
  const shipId = send('ship', {
    eventId: orderId, postingDate: '2026-01-19',
    lines: orderLines.map(l => ({ eventId: l.id, qty: l.qty }))
  })
  const invId = send('invoice', { eventId: shipId, taxRate: 600, postingDate: '2026-01-20' })
  const invLines = state(db).sales.filter(s => s.documentId === invId)
  // Collect $150.00 partial, accept return of 1 kit ($53.00 w/ tax), collect remaining balance
  send('collect', { eventId: invId, amount: 15000, postingDate: '2026-01-22', reason: 'Deposit check' })
  send('credit', { eventId: invId, lines: [{ eventId: invLines[1].id, qty: 1 }], postingDate: '2026-01-23', reason: 'Unused kit return' })
  const remBal = state(db).sales.find(s => s.id === invId).balance
  if (remBal > 0) send('collect', { eventId: invId, amount: remBal, postingDate: '2026-01-24', reason: 'Final settlement' })

  // Inter-bank treasury transfer (Jan 25)
  send('treasuryTransfer', {
    fromBank: 'Cash', toBank: 'Payroll bank', amount: 500000,
    transferDate: '2026-01-25', postingDate: '2026-01-25', reference: 'XFER-JAN', notes: 'Fund payroll bank'
  })

  // Periodic sales tax return -> File -> Remit from Cash clearing Sales tax payable to $0.00 (Jan 30)
  const taxRetId = send('taxReturnCreate', {
    taxCodeId: flCodeId, periodStart: '2026-01-01', periodEnd: '2026-01-31', postingDate: '2026-01-30'
  })
  send('taxReturnFile', { returnId: taxRetId, filingRef: 'FL-DR15-2026-01', postingDate: '2026-01-30' })
  send('taxReturnRemit', { returnId: taxRetId, bankAccount: 'Cash', remitDate: '2026-01-30', postingDate: '2026-01-30' })

  // Reconcile Cash bank statement to exact ledger balance and close January (Jan 31)
  const preRec = statements(state(db), entityId, '2026-01')
  const cashRows = preRec.cash.filter(c => c.account === 'Cash')
  const cashEnding = cashRows.reduce((s, c) => s + c.delta, 0)
  const cashEventIds = [...new Set(cashRows.map(c => c.event.id))]
  send('reconcile', { account: 'Cash', through: '2026-01-31', ending: cashEnding, eventIds: cashEventIds, reason: 'Jan 2026 bank rec' })
  send('close', { through: '2026-01-31', reason: 'Close January 2026 parallel month' })

  // Check backup, restore, and full state equality on restored copy
  const snap = await backup(workDir)
  await verify(snap)
  const restoreDir = join(workDir, 'restored-machine')
  const copied = await restore(snap, restoreDir)
  restoredDb = new DatabaseSync(join(copied, 'books.sqlite'))
  init(restoredDb)

  const liveState = state(db)
  const recState = state(restoredDb)
  assert.equal(restoredDb.prepare('PRAGMA user_version').get().user_version, schemaVersion)
  assert.deepEqual(recState, liveState)

  const stmt = statements(liveState, entityId, '2026-01')
  const totalDebit = stmt.trial.reduce((s, a) => s + a.debit, 0)
  const totalCredit = stmt.trial.reduce((s, a) => s + a.credit, 0)
  const glInv = stmt.trial.find(a => a.name === 'Inventory')?.balance ?? 0
  const subInv = liveState.items.filter(i => i.entityId === entityId).reduce((s, i) => s + i.value, 0)
  const taxPayable = stmt.trial.find(a => a.name === 'Sales tax payable')?.balance ?? 0
  const bsDiff = stmt.assets - (stmt.liabilities + stmt.equity)

  assert.equal(totalDebit, totalCredit, 'Trial balance debits and credits must match')
  assert.equal(bsDiff, 0, 'Balance sheet Assets must equal Liabilities + Equity')
  assert.equal(glInv, subInv, 'Inventory GL must match subledger')
  assert.equal(taxPayable, 0, 'Sales tax payable must clear to zero after remittance')

  const fmt = cents => (cents / 100).toFixed(2)
  const summaryLines = [
    `freeRP 30-Day Parallel Month Drill (Schema ${schemaVersion})`,
    `Company: Harbor Parts & Service LLC | Period: 2026-01 (Closed) | Events: ${liveState.events.length}`,
    `Trial Balance: Debits $${fmt(totalDebit)} == Credits $${fmt(totalCredit)}`,
    `Balance Sheet: Assets $${fmt(stmt.assets)} == Liab+Equity $${fmt(stmt.liabilities + stmt.equity)} (Diff $${fmt(bsDiff)})`,
    `P&L: Revenue $${fmt(stmt.revenue)} | Expenses $${fmt(stmt.expenses)} | Net Profit $${fmt(stmt.profit)}`,
    `Cash Ending (All Bank Accounts): $${fmt(stmt.ending)} | Cash account rec ending: $${fmt(cashEnding)}`,
    `Inventory GL: $${fmt(glInv)} == Subledger $${fmt(subInv)} | Sales tax payable: $${fmt(taxPayable)}`,
    `Backup/Restore Parity: PASSED (PRAGMA user_version=${schemaVersion})`
  ]
  console.log(summaryLines.join('\n'))

  if (outDir) {
    mkdirSync(outDir, { recursive: true })
    const csvCell = v => `"${String(v ?? '').replaceAll('"', '""')}"`
    const toCsv = (headers, rows) => '\ufeff' + [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'

    writeFileSync(join(outDir, 'trial-balance.csv'), toCsv(
      ['Account', 'Kind', 'Debit ($)', 'Credit ($)', 'Ending Balance ($)'],
      stmt.trial.map(a => [a.name, a.kind, fmt(a.debit), fmt(a.credit), fmt(a.balance)])
    ))
    writeFileSync(join(outDir, 'profit-and-loss.csv'), toCsv(
      ['Account', 'Kind', 'Net Period ($)'],
      stmt.trial
        .filter(a => ['income', 'expense'].includes(a.kind) && a.net !== 0)
        .map(a => [a.name, a.kind, fmt(a.kind === 'income' ? -a.net : a.net)])
    ))
    writeFileSync(join(outDir, 'balance-sheet.csv'), toCsv(
      ['Account', 'Kind', 'Balance ($)'],
      stmt.trial
        .filter(a => ['bank', 'asset', 'liability', 'equity'].includes(a.kind) && a.balance !== 0)
        .map(a => [a.name, a.kind, fmt(['liability', 'equity'].includes(a.kind) ? -a.balance : a.balance)])
    ))
    writeFileSync(join(outDir, 'cash-flow.csv'), toCsv(
      ['Activity', 'Inflow ($)', 'Outflow ($)', 'Net ($)'],
      stmt.flows.map(f => [f.key, fmt(f.inflow), fmt(f.outflow), fmt(f.net)])
    ))
    writeFileSync(join(outDir, 'ledger-entries.csv'), toCsv(
      ['Event ID', 'Date', 'Type', 'Party', 'Amount ($)', 'Tax ($)', 'Reason'],
      liveState.events.map(e => [e.id, e.postingDate, e.type, e.party, fmt(e.amount), fmt(e.tax), e.reason])
    ))
    const md = [
      '# freeRP Bookkeeper Review Pack (30-Day Parallel Month Simulation)',
      '',
      '- **Company:** Harbor Parts & Service LLC (fictional fixture)',
      '- **Period:** `2026-01-01` through `2026-01-31` (period closed, bank reconciled, backup/restore verified)',
      `- **Schema Version:** \`${schemaVersion}\``,
      '',
      '## Key Checks',
      `- Trial Balance: Debits \`$${fmt(totalDebit)}\` = Credits \`$${fmt(totalCredit)}\``,
      `- Balance Sheet: Assets \`$${fmt(stmt.assets)}\` = Liabilities \`$${fmt(stmt.liabilities)}\` + Equity \`$${fmt(stmt.equity)}\` (Difference: \`$${fmt(bsDiff)}\`)`,
      `- Profit & Loss: Revenue \`$${fmt(stmt.revenue)}\` - Expenses \`$${fmt(stmt.expenses)}\` = Net \`$${fmt(stmt.profit)}\``,
      `- Inventory Subledger vs GL \`Inventory\`: \`$${fmt(subInv)}\` = \`$${fmt(glInv)}\``,
      `- Sales Tax Payable GL after FL-DR15-2026-01 remittance: \`$${fmt(taxPayable)}\``,
      `- 1099-NEC Reportable Profile: \`Apex Millwrights\` (\`***-**-4821\`, \`$1,200.00\` paid vs \`$600.00\` threshold)`,
      '',
      '## Included CSV Schedules',
      '- `trial-balance.csv`',
      '- `profit-and-loss.csv`',
      '- `balance-sheet.csv`',
      '- `cash-flow.csv`',
      '- `ledger-entries.csv`',
      '',
      '## Reviewer Questions for Bookkeeper / CPA',
      '1. Confirm COA account classification and signed signs match your client expectations.',
      '2. Confirm FIFO / average / standard inventory & COGS treatment matches shop practice.',
      '3. Confirm state/local sales tax filing adjustments and 1099-NEC threshold handling align with local rules.',
      ''
    ].join('\n')
    writeFileSync(join(outDir, 'bookkeeper-review-pack.md'), md)
    console.log('Bookkeeper Review Pack written to ' + outDir)
  }
} finally {
  restoredDb?.close()
  db?.close()
  rmSync(workDir, { recursive: true, force: true })
}
