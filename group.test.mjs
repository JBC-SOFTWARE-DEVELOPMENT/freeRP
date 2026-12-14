import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { init, post, state } from './ledger.mjs'
import { consolidateGroup, formatRate, translateCents } from './web/group.js'

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  init(db)
  const parentId = post(db, { type: 'entity', name: 'Parent US' })
  const euSubId = post(db, { type: 'entity', name: 'Euro GmbH' })
  const cadJvId = post(db, { type: 'entity', name: 'Canada JV' })
  const send = (entityId, cmd) => post(db, { entityId, ...cmd })
  const reject = (entityId, cmd, match) => {
    const before = state(db)
    assert.throws(() => send(entityId, cmd), match ? { status: 400, message: match } : { status: 400 })
    assert.deepEqual(state(db), before)
  }
  return { db, parentId, euSubId, cadJvId, send, reject, read: () => state(db) }
}

test('consolidation module gating blocks writes while off and preserves historical math when disabled', t => {
  const { parentId, euSubId, send, reject, read } = setup(t)
  reject(parentId, { type: 'entityCurrency', currency: 'USD' }, /workflow is off/)

  send(parentId, { type: 'modules', enabled: ['purchasing', 'finance', 'consolidation'] })
  send(parentId, { type: 'entityCurrency', targetEntityId: parentId, currency: 'usd' })
  send(parentId, { type: 'entityCurrency', targetEntityId: euSubId, currency: 'EUR' })
  send(parentId, {
    type: 'fxRate', fromCurrency: 'EUR', toCurrency: 'USD', effectiveDate: '2025-01-31',
    closingRate: 1100000, averageRate: 1080000, historicalRate: 1050000
  })
  const groupId = send(parentId, {
    type: 'consolGroup', name: 'Global Group', reportingCurrency: 'USD',
    members: [
      { memberEntityId: parentId, ownershipPct: 100, method: 'full' },
      { memberEntityId: euSubId, ownershipPct: 80, method: 'full' }
    ]
  })

  send(parentId, { type: 'modules', enabled: ['purchasing', 'finance'] })
  reject(parentId, { type: 'fxRate', fromCurrency: 'GBP', toCurrency: 'USD', effectiveDate: '2025-01-31', closingRate: 1250000 }, /workflow is off/)
  assert.equal(read().consolGroups.find(g => g.id === groupId).code, 'GRP-0001')
  assert.equal(read().entityCurrencies.find(c => c.entityId === euSubId).currency, 'EUR')
})

test('multi-currency translation, CTA balancing, proportional JV weighting, account mapping and IC eliminations reconcile', t => {
  const { parentId, euSubId, cadJvId, send, reject, read } = setup(t)
  send(parentId, { type: 'modules', enabled: ['finance', 'consolidation'] })
  send(parentId, { type: 'entityCurrency', targetEntityId: parentId, currency: 'USD' })
  send(parentId, { type: 'entityCurrency', targetEntityId: euSubId, currency: 'EUR' })
  send(parentId, { type: 'entityCurrency', targetEntityId: cadJvId, currency: 'CAD' })

  // Parent US (USD): $1,000 Cash / Equity; $500 Intercompany Sales (Cash DR $500, Sales CR $500)
  send(parentId, { type: 'opening', postingDate: '2025-01-01', reason: 'Capital', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })
  send(parentId, { type: 'journal', postingDate: '2025-01-15', cashClass: 'operating', reason: 'IC Sale', lines: [{ account: 'Cash', debit: 50000 }, { account: 'Sales', credit: 50000 }] })

  // Euro GmbH (EUR, 80% full consolidation): EUR 1,000 Equity + EUR 500 IC COGS Expense + EUR 1,000 Revenue
  // BS Cash: EUR 1,000 - EUR 500 + EUR 1,000 = EUR 1,500 * 1.10 closing = $1,650.00
  // Eq Equity: EUR 1,000 * 1.05 historical = $1,050.00
  // PL Revenue (Local Rev -> mapped to Sales): EUR 1,000 * 1.08 avg = $1,080.00
  // PL Expense (COGS): EUR 500 * 1.08 avg = $540.00 (Net = +$540.00)
  // CTA balances: Assets 165,000 vs Eq 105,000 + Net 54,000 = 159,000 => CTA = -$6,000 (+$6,000 credit in Equity)
  send(euSubId, { type: 'account', kind: 'income', name: 'Local Rev' })
  send(euSubId, { type: 'opening', postingDate: '2025-01-01', reason: 'Capital', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Opening equity', credit: 100000 }] })
  send(euSubId, { type: 'journal', postingDate: '2025-01-15', cashClass: 'operating', reason: 'IC Cost', lines: [{ account: 'Cost of goods sold', debit: 50000 }, { account: 'Cash', credit: 50000 }] })
  send(euSubId, { type: 'journal', postingDate: '2025-01-20', cashClass: 'operating', reason: 'EU Sales', lines: [{ account: 'Cash', debit: 100000 }, { account: 'Local Rev', credit: 100000 }] })

  // Canada JV (CAD, 50% proportional): CAD 200 Cash / Equity (0.75 closing, 0.72 historical -> weighted 50%: Cash $75.00, Equity $72.00, CTA $3.00)
  send(cadJvId, { type: 'opening', postingDate: '2025-01-01', reason: 'JV Capital', lines: [{ account: 'Cash', debit: 20000 }, { account: 'Opening equity', credit: 20000 }] })

  // Group FX rates
  send(parentId, {
    type: 'fxRate', fromCurrency: 'EUR', toCurrency: 'USD', effectiveDate: '2025-01-31',
    closingRate: 1100000, averageRate: 1080000, historicalRate: 1050000, notes: 'Jan close'
  })
  send(parentId, {
    type: 'fxRate', fromCurrency: 'CAD', toCurrency: 'USD', effectiveDate: '2025-01-31',
    closingRate: 750000, averageRate: 740000, historicalRate: 720000
  })

  const groupId = send(parentId, {
    type: 'consolGroup', code: 'GLOBAL', name: 'Global Group', reportingCurrency: 'USD',
    members: [
      { memberEntityId: parentId, ownershipPct: 100, method: 'full' },
      { memberEntityId: euSubId, ownershipPct: 80, method: 'full' },
      { memberEntityId: cadJvId, ownershipPct: 50, method: 'proportional' }
    ]
  })
  send(parentId, { type: 'consolMap', groupId, memberEntityId: euSubId, sourceAccount: 'Local Rev', groupAccount: 'Sales' })

  // Elimination must balance
  reject(parentId, {
    type: 'icElimination', groupId, period: '2025-01', category: 'ic_sales_cogs', description: 'Unbalanced',
    lines: [{ account: 'Sales', kind: 'income', debit: 50000, credit: 0 }, { account: 'Cost of goods sold', kind: 'expense', debit: 0, credit: 40000 }]
  }, /must balance/)

  // Eliminate $500 IC Sale / COGS
  const elimId = send(parentId, {
    type: 'icElimination', groupId, period: '2025-01', category: 'ic_sales_cogs', description: 'Eliminate US->EU IC supply',
    lines: [
      { account: 'Sales', kind: 'income', debit: 50000, credit: 0 },
      { account: 'Cost of goods sold', kind: 'expense', debit: 0, credit: 50000 }
    ]
  })

  const d = read()
  const res = consolidateGroup(d, groupId, '2025-01')
  assert.equal(res.missingRates.length, 0)
  // Consolidated Cash = 150000 (US) + 165000 (EU) + 7500 (CAD 50%) = 322500 ($3,225.00)
  assert.equal(res.totals.assets, 322500)
  // Consolidated Revenue = 50000 (US) + 108000 (EU mapped Local Rev) - 50000 (IC elim) = 108000 ($1,080.00)
  assert.equal(res.totals.revenue, 108000)
  // Consolidated Expenses = 54000 (EU COGS) - 50000 (IC elim) = 4000 ($40.00)
  assert.equal(res.totals.expenses, 4000)
  assert.equal(res.totals.profit, 104000)
  // CTA = -6000 (EU) + -300 (CAD) = -6300 ($63.00 credit in Equity)
  assert.equal(res.totals.cta, -6300)
  // NCI (20% of EU 80%-owned net assets & net profit)
  assert.equal(res.totals.nciProfit, 10800)
  assert.equal(res.totals.balanceCheck, 0)

  // Void elimination -> reverted cleanly
  send(parentId, { type: 'icEliminationVoid', eliminationId: elimId, reason: 'Re-run needed' })
  reject(parentId, { type: 'icEliminationVoid', eliminationId: elimId, reason: 'Twice' }, /already voided/)
  const afterVoid = consolidateGroup(read(), groupId, '2025-01')
  assert.equal(afterVoid.totals.revenue, 158000)
  assert.equal(afterVoid.totals.balanceCheck, 0)

  assert.equal(formatRate(1085000), '1.0850')
  assert.equal(translateCents(10000, 1100000, 50), 5500)
})
