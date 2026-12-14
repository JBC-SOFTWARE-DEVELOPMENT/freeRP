import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildIris1099Csv,
  buildNachaFile,
  buildSalesTaxReturnCsv,
  createPaymentLink,
  getRailsStatus,
  isValidAbaRouting,
  saveRailsConfig
} from './rails.mjs'

test('isValidAbaRouting validates standard 9-digit ABA checksums', () => {
  assert.equal(isValidAbaRouting('021000021'), true)
  assert.equal(isValidAbaRouting('121000358'), true)
  assert.equal(isValidAbaRouting('021000022'), false)
  assert.equal(isValidAbaRouting('000000000'), false)
  assert.equal(isValidAbaRouting('12345'), false)
  assert.equal(isValidAbaRouting('02100002a'), false)
})

test('buildNachaFile formats 94-char records, entry hash, credit totals, and block padding', () => {
  const result = buildNachaFile({
    run: { id: 1, runCode: 'PAY-0001', postingDate: '2026-12-14', totalAmount: 37550, count: 2 },
    lines: [
      { supplier: 'Apex Industrial', invoiceRef: 'BILL-101', amount: 25000 },
      { supplier: 'Metro Hydraulics', invoiceRef: 'BILL-102', amount: 12550 }
    ],
    originator: {
      companyName: 'JBC PARTS LLC',
      companyId: '987654321',
      bankName: 'FIRST LOCAL BANK',
      routingNumber: '021000021',
      accountNumber: '100200300',
      accountType: 'checking'
    },
    recipients: {
      'Apex Industrial': { routingNumber: '121000358', accountNumber: '44556677', accountType: 'checking' },
      'Metro Hydraulics': { routingNumber: '021000021', accountNumber: '99887766', accountType: 'savings' }
    },
    effectiveDate: '2026-12-15',
    secCode: 'CCD'
  })

  assert.equal(result.filename, 'PAY-0001.ach')
  assert.equal(result.entryCount, 2)
  assert.equal(result.totalCents, 37550)

  const lines = result.content.trimEnd().split('\n')
  assert.equal(lines.length % 10, 0)
  assert.equal(lines.length, 10)
  for (const line of lines) assert.equal(line.length, 94)

  assert.equal(lines[0][0], '1')
  assert.equal(lines[1][0], '5')
  assert.equal(lines[1].slice(50, 53), 'CCD')
  assert.equal(lines[2][0], '6')
  assert.equal(lines[2].slice(1, 3), '22')
  assert.equal(lines[3][0], '6')
  assert.equal(lines[3].slice(1, 3), '32')
  assert.equal(lines[4][0], '8')
  const expectedHash = String(12100035 + 2100002).padStart(10, '0')
  assert.equal(lines[4].slice(10, 20), expectedHash)
  assert.equal(lines[4].slice(32, 44), '000000037550')
  assert.equal(lines[5][0], '9')
  assert.equal(lines[5].slice(21, 31), expectedHash)
  assert.equal(lines[6], '9'.repeat(94))

  assert.throws(() => buildNachaFile({
    run: { id: 1, runCode: 'PAY-0001', postingDate: '2026-12-14' },
    lines: [{ supplier: 'Apex Industrial', invoiceRef: 'BILL-1', amount: 100 }],
    originator: { companyName: 'Test', companyId: '123', routingNumber: '021000022', accountNumber: '12345' },
    recipients: { 'Apex Industrial': { routingNumber: '121000358', accountNumber: '445566' } }
  }), /routing/i)

  assert.throws(() => buildNachaFile({
    run: { id: 1, runCode: 'PAY-0001', postingDate: '2026-12-14' },
    lines: [{ supplier: 'Apex Industrial', invoiceRef: 'BILL-1', amount: 0 }],
    originator: { companyName: 'Test', companyId: '123', routingNumber: '021000021', accountNumber: '12345' },
    recipients: { 'Apex Industrial': { routingNumber: '121000358', accountNumber: '445566' } }
  }), /whole number/i)
})

test('buildIris1099Csv and buildSalesTaxReturnCsv sanitize formula prefixes', () => {
  const csv1099 = buildIris1099Csv({
    entityName: '=MaliciousCo',
    taxYear: '2026',
    payerTin: '12-3456789',
    rows: [
      { supplier: '+VendorOne', formType: '1099_nec', tinLast4: '4821', totalPaid: 125000, active: true, reportable: true },
      { supplier: 'SmallShop', formType: 'exempt', tinLast4: '', totalPaid: 30000, active: true, reportable: false }
    ]
  })
  assert.match(csv1099, /"TaxYear","FormType","PayerName"/)
  assert.match(csv1099, /"'=MaliciousCo"/)
  assert.match(csv1099, /"'\+VendorOne","4821","1250\.00","Yes","Reportable"/)
  assert.match(csv1099, /"EXEMPT","'=MaliciousCo","12-3456789","SmallShop","","300\.00","No","Exempt"/)

  const taxCsv = buildSalesTaxReturnCsv({
    entityName: 'Atlas Supply',
    taxReturn: {
      returnCode: 'TAX-2026-12',
      jurisdiction: 'FL-6%',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      grossSales: 100000,
      exemptSales: 20000,
      taxableSales: 80000,
      taxCollected: 4800,
      adjustmentAmount: -100,
      netDue: 4700,
      status: 'filed',
      filingRef: '-DR15-001'
    }
  })
  assert.match(taxCsv, /"ReturnCode","Entity","Jurisdiction"/)
  assert.match(taxCsv, /"TAX-2026-12","Atlas Supply","FL-6%","2026-12-01","2026-12-31","1000\.00","200\.00","800\.00","48\.00","-1\.00","47\.00","filed","'-DR15-001"/)
})

test('saveRailsConfig isolates credentials in rails-keys.json and createPaymentLink works for Stripe & Square', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'freerp-rails-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  await assert.rejects(() => createPaymentLink(dir, {
    provider: 'stripe',
    amountCents: 2500,
    reference: 'INV-1'
  }), /Save a Stripe secret key/)

  const initial = saveRailsConfig(dir, {
    stripeApiKey: 'sk_test_1234567890abcd',
    squareAccessToken: 'sq0atp-test-wxyz',
    squareLocationId: 'LOC_MIAMI_1',
    achOriginator: {
      companyName: 'Atlas Supply',
      companyId: '123456789',
      bankName: 'Miami Bank',
      routingNumber: '021000021',
      accountNumber: '555666777'
    }
  })
  assert.equal(initial.stripe.hasKey, true)
  assert.equal(initial.stripe.keyHint, 'abcd')
  assert.equal(initial.square.hasKey, true)
  assert.equal(initial.square.keyHint, 'wxyz')
  assert.equal(initial.square.locationId, 'LOC_MIAMI_1')
  assert.equal(initial.achOriginator.configured, true)
  assert.equal(initial.achOriginator.routingLast4, '0021')

  const rawFile = readFileSync(join(dir, 'rails-keys.json'), 'utf8')
  assert.match(rawFile, /sk_test_1234567890abcd/)

  const stripeCalls = []
  const stripeLink = await createPaymentLink(dir, {
    provider: 'stripe',
    amountCents: 2650,
    currency: 'usd',
    reference: 'INV-0042',
    description: 'Seal kit & labor'
  }, async (endpoint, init) => {
    stripeCalls.push({ endpoint, init })
    return {
      ok: true,
      status: 200,
      async json() { return { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' } }
    }
  })
  assert.equal(stripeCalls[0].endpoint, 'https://api.stripe.com/v1/checkout/sessions')
  assert.equal(stripeCalls[0].init.headers.Authorization, 'Bearer sk_test_1234567890abcd')
  assert.match(stripeCalls[0].init.body, /client_reference_id=INV-0042/)
  assert.equal(stripeLink.url, 'https://checkout.stripe.com/c/pay/cs_test_1')

  const squareCalls = []
  const squareLink = await createPaymentLink(dir, {
    provider: 'square',
    amountCents: 4500,
    reference: 'INV-0043',
    description: 'Shop invoice INV-0043'
  }, async (endpoint, init) => {
    squareCalls.push({ endpoint, init })
    return {
      ok: true,
      status: 200,
      async json() { return { payment_link: { id: 'SQ_LINK_9', url: 'https://square.link/u/abc' } } }
    }
  })
  assert.equal(squareCalls[0].endpoint, 'https://connect.squareup.com/v2/online-checkout/payment-links')
  assert.equal(squareCalls[0].init.headers.Authorization, 'Bearer sq0atp-test-wxyz')
  assert.equal(JSON.parse(squareCalls[0].init.body).quick_pay.location_id, 'LOC_MIAMI_1')
  assert.equal(squareLink.url, 'https://square.link/u/abc')

  const cleared = saveRailsConfig(dir, { stripeApiKey: '' })
  assert.equal(cleared.stripe.hasKey, false)
  assert.equal(getRailsStatus(dir).square.hasKey, true)
})
