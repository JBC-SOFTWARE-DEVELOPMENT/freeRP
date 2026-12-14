import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, integer, text } from './validation.mjs'

function safeText(value, field, max = 120) {
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/u.test(value),
    `Use up to ${max} safe characters for ${field}.`)
  const trimmed = value.trim()
  check(trimmed.length > 0, `Enter a value for ${field}.`)
  return trimmed
}

function optionalText(value, field, max = 120) {
  if (value == null || value === '') return ''
  check(typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/u.test(value),
    `Use up to ${max} safe characters for ${field}.`)
  return value.trim()
}

export function isValidAbaRouting(routing) {
  const s = String(routing ?? '').trim()
  if (!/^\d{9}$/.test(s) || s === '000000000') return false
  const d = [...s].map(Number)
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])
  return sum % 10 === 0
}

function keysFile(dir) {
  return join(dir, 'rails-keys.json')
}

function loadRailsMap(dir) {
  if (!dir) return {}
  const file = keysFile(dir)
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeRailsMap(dir, map) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = keysFile(dir) + '.tmp'
  writeFileSync(tmp, JSON.stringify(map, null, 2), { mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch { /* ignore on filesystems without POSIX modes */ }
  renameSync(tmp, keysFile(dir))
}

function keyHint(raw) {
  return raw.length >= 4 ? raw.slice(-4) : '••••'
}

export function getRailsStatus(dir) {
  const map = loadRailsMap(dir)
  const stripeKey = typeof map.stripe?.apiKey === 'string' ? map.stripe.apiKey : ''
  const squareToken = typeof map.square?.accessToken === 'string' ? map.square.accessToken : ''
  const ach = map.achOriginator && typeof map.achOriginator === 'object' ? map.achOriginator : null
  const achReady = Boolean(ach?.routingNumber && ach?.accountNumber && ach?.companyName && ach?.companyId)
  return {
    stripe: {
      hasKey: Boolean(stripeKey),
      keyHint: stripeKey ? (map.stripe.keyHint || keyHint(stripeKey)) : ''
    },
    square: {
      hasKey: Boolean(squareToken),
      keyHint: squareToken ? (map.square.keyHint || keyHint(squareToken)) : '',
      locationId: typeof map.square?.locationId === 'string' ? map.square.locationId : ''
    },
    achOriginator: achReady ? {
      configured: true,
      companyName: ach.companyName,
      companyId: ach.companyId,
      bankName: ach.bankName || '',
      routingLast4: ach.routingNumber.slice(-4),
      accountLast4: ach.accountNumber.slice(-4),
      accountType: ach.accountType || 'checking'
    } : {
      configured: false,
      companyName: '',
      companyId: '',
      bankName: '',
      routingLast4: '',
      accountLast4: '',
      accountType: 'checking'
    }
  }
}

export function saveRailsConfig(dir, payload = {}) {
  check(Boolean(dir), 'Key storage folder is not configured.')
  check(payload && typeof payload === 'object' && !Array.isArray(payload), 'Expected a configuration object.')
  const map = loadRailsMap(dir)

  if (Object.hasOwn(payload, 'stripeApiKey')) {
    const raw = optionalText(String(payload.stripeApiKey ?? ''), 'Stripe API key', 512)
    if (!raw) delete map.stripe
    else map.stripe = { apiKey: raw, keyHint: keyHint(raw), updated: new Date().toISOString() }
  }

  if (Object.hasOwn(payload, 'squareAccessToken') || Object.hasOwn(payload, 'squareLocationId')) {
    const cur = map.square && typeof map.square === 'object' ? { ...map.square } : {}
    if (Object.hasOwn(payload, 'squareAccessToken')) {
      const raw = optionalText(String(payload.squareAccessToken ?? ''), 'Square access token', 512)
      if (!raw) {
        delete map.square
      } else {
        cur.accessToken = raw
        cur.keyHint = keyHint(raw)
        cur.updated = new Date().toISOString()
        if (Object.hasOwn(payload, 'squareLocationId')) {
          cur.locationId = optionalText(String(payload.squareLocationId ?? ''), 'Square location ID', 64)
        }
        map.square = cur
      }
    } else if (cur.accessToken && Object.hasOwn(payload, 'squareLocationId')) {
      cur.locationId = optionalText(String(payload.squareLocationId ?? ''), 'Square location ID', 64)
      cur.updated = new Date().toISOString()
      map.square = cur
    }
  }

  if (Object.hasOwn(payload, 'achOriginator')) {
    const o = payload.achOriginator
    if (!o || o.clear) {
      delete map.achOriginator
    } else {
      const companyName = safeText(String(o.companyName ?? ''), 'company name', 16)
      const companyId = safeText(String(o.companyId ?? ''), 'company ID', 10)
      const bankName = safeText(String(o.bankName ?? 'Origin Bank'), 'origin bank name', 23)
      const routingNumber = String(o.routingNumber ?? '').trim()
      const accountNumber = String(o.accountNumber ?? '').trim()
      const accountType = (o.accountType || 'checking') === 'savings' ? 'savings' : 'checking'
      check(isValidAbaRouting(routingNumber), 'Enter a valid 9-digit ABA originator routing number.')
      check(/^\d{4,17}$/.test(accountNumber), 'Enter a valid originator bank account number (4 to 17 digits).')
      map.achOriginator = {
        companyName,
        companyId,
        bankName,
        routingNumber,
        accountNumber,
        accountType,
        updated: new Date().toISOString()
      }
    }
  }

  writeRailsMap(dir, map)
  return getRailsStatus(dir)
}

export function getAchOriginator(dir) {
  const ach = loadRailsMap(dir).achOriginator
  if (!ach?.routingNumber || !ach?.accountNumber) return null
  return ach
}

function padRight(value, width) {
  return String(value ?? '').replace(/[\r\n]/g, ' ').slice(0, width).padEnd(width, ' ')
}

function formatYymmdd(dateStr) {
  const cleaned = String(dateStr || new Date().toISOString().slice(0, 10)).replace(/-/g, '')
  check(/^\d{8}$/.test(cleaned), 'Enter a valid YYYY-MM-DD date.')
  return cleaned.slice(2, 8)
}

function normalizeCompanyId10(rawId) {
  const s = String(rawId ?? '').trim().slice(0, 10)
  return s.length === 10 ? s : ('1' + s).slice(0, 10).padEnd(10, ' ')
}

function lookupRecipient(recipients, supplier) {
  if (!recipients) return null
  if (recipients instanceof Map) {
    return recipients.get(supplier) || recipients.get(supplier.toLowerCase()) || null
  }
  if (typeof recipients === 'object') {
    if (recipients[supplier]) return recipients[supplier]
    const target = supplier.toLowerCase()
    for (const [k, v] of Object.entries(recipients)) {
      if (k.toLowerCase() === target) return v
    }
  }
  return null
}

export function buildNachaFile({ run, lines = [], originator, recipients, effectiveDate, secCode = 'CCD' }) {
  check(run && typeof run === 'object', 'Select a payment run.')
  check(Array.isArray(lines) && lines.length > 0, 'Payment run contains no lines to export.')
  check(originator && typeof originator === 'object', 'Configure ACH originator banking details first.')

  const origRouting = String(originator.routingNumber ?? '').trim()
  const origAcct = String(originator.accountNumber ?? '').trim()
  check(isValidAbaRouting(origRouting), 'Invalid originator ABA routing number.')
  check(/^\d{4,17}$/.test(origAcct), 'Invalid originator bank account number.')
  const companyName = safeText(String(originator.companyName ?? ''), 'originator company name', 16)
  const companyId10 = normalizeCompanyId10(safeText(String(originator.companyId ?? ''), 'originator company ID', 10))
  const bankName = safeText(String(originator.bankName || 'ORIGIN BANK'), 'originator bank name', 23).toUpperCase()
  const sec = secCode === 'PPD' ? 'PPD' : 'CCD'

  const now = new Date()
  const fileDate = formatYymmdd(run.postingDate || now.toISOString().slice(0, 10))
  const fileTime = String(now.getUTCHours()).padStart(2, '0') + String(now.getUTCMinutes()).padStart(2, '0')
  const effDate = formatYymmdd(effectiveDate || run.postingDate || now.toISOString().slice(0, 10))
  const odfi8 = origRouting.slice(0, 8)
  const immedOrigin = origRouting.padStart(10, ' ')

  const header1 =
    '1' +
    '01' +
    ' ' + origRouting +
    immedOrigin +
    fileDate +
    fileTime +
    'A' +
    '094' +
    '10' +
    '1' +
    padRight(bankName, 23) +
    padRight(companyName.toUpperCase(), 23) +
    padRight(run.runCode || '', 8)

  const header5 =
    '5' +
    '220' +
    padRight(companyName.toUpperCase(), 16) +
    padRight(run.runCode || '', 20) +
    companyId10 +
    sec +
    padRight('AP PAYMENT', 10) +
    fileDate +
    effDate +
    '   ' +
    '1' +
    odfi8 +
    '0000001'

  const entryRecords = []
  let entryHash = 0
  let totalCents = 0

  lines.forEach((line, index) => {
    const supplier = safeText(String(line.supplier ?? ''), 'supplier', 120)
    const amount = integer(Number(line.amount), `payment amount for ${supplier}`)
    const rec = lookupRecipient(recipients, supplier)
    check(rec && typeof rec === 'object', `Enter ACH routing and account details for ${supplier}.`)
    const recRouting = String(rec.routingNumber ?? '').trim()
    const recAcct = String(rec.accountNumber ?? '').trim()
    check(isValidAbaRouting(recRouting), `Invalid ABA routing number for ${supplier}.`)
    check(/^\d{4,17}$/.test(recAcct), `Enter a valid bank account number (4-17 digits) for ${supplier}.`)
    const txCode = rec.accountType === 'savings' ? '32' : '22'
    const seq = String(index + 1).padStart(7, '0')

    entryHash += Number(recRouting.slice(0, 8))
    totalCents += amount

    const detail6 =
      '6' +
      txCode +
      recRouting.slice(0, 8) +
      recRouting.slice(8, 9) +
      padRight(recAcct, 17) +
      String(amount).padStart(10, '0') +
      padRight(line.invoiceRef || '', 15) +
      padRight((rec.name || supplier).toUpperCase(), 22) +
      '  ' +
      '0' +
      odfi8 +
      seq

    entryRecords.push(detail6)
  })

  const hash10 = String(entryHash % 10000000000).padStart(10, '0')
  const count6 = String(entryRecords.length).padStart(6, '0')
  const credit12 = String(totalCents).padStart(12, '0')
  const debit12 = '0'.repeat(12)

  const control8 =
    '8' +
    '220' +
    count6 +
    hash10 +
    debit12 +
    credit12 +
    companyId10 +
    ' '.repeat(19) +
    ' '.repeat(6) +
    odfi8 +
    '0000001'

  const coreCount = 2 + entryRecords.length + 1 + 1 // 1, 5, 6s, 8, 9
  const blockCount = String(Math.ceil(coreCount / 10)).padStart(6, '0')

  const control9 =
    '9' +
    '000001' +
    blockCount +
    String(entryRecords.length).padStart(8, '0') +
    hash10 +
    debit12 +
    credit12 +
    ' '.repeat(39)

  const records = [header1, header5, ...entryRecords, control8, control9]
  while (records.length % 10 !== 0) records.push('9'.repeat(94))

  for (const r of records) {
    if (r.length !== 94) throw new Error('Internal NACHA record length error: ' + r.length)
  }

  return {
    filename: `${safeText(String(run.runCode || 'payment-run'), 'run code', 40).replace(/[^a-zA-Z0-9._-]+/g, '-')}.ach`,
    content: records.join('\n') + '\n',
    entryCount: entryRecords.length,
    totalCents
  }
}

export function csvCell(value) {
  const s = String(value ?? '')
  const trimmed = s.trim()
  const prefix = /^\s*[=+@\-＝＋＠－]/u.test(s) && !/^-\d+(\.\d+)?$/.test(trimmed) ? "'" : ''
  return '"' + prefix + s.replaceAll('"', '""') + '"'
}

export function buildIris1099Csv({ entityName, taxYear, rows = [], payerTin = '' }) {
  const year = String(taxYear ?? new Date().toISOString().slice(0, 4)).trim()
  check(/^\d{4}$/.test(year), 'Enter a 4-digit tax year.')
  const header = [
    'TaxYear', 'FormType', 'PayerName', 'PayerTIN', 'RecipientName',
    'RecipientTINLast4', 'Box1NonemployeeComp', 'ThresholdMet', 'Status'
  ]
  const outRows = [header]
  for (const r of rows) {
    const form = String(r.formType || '1099_nec').replaceAll('_', '-').toUpperCase()
    const status = r.formType === 'exempt'
      ? 'Exempt'
      : r.active === false
        ? 'Inactive'
        : r.reportable
          ? 'Reportable'
          : 'Below threshold'
    outRows.push([
      year,
      form,
      entityName || '',
      payerTin || '',
      r.supplier || '',
      r.tinLast4 || '',
      ((r.totalPaid ?? 0) / 100).toFixed(2),
      r.reportable ? 'Yes' : 'No',
      status
    ])
  }
  return '\ufeff' + outRows.map(row => row.map(csvCell).join(',')).join('\r\n')
}

export function buildSalesTaxReturnCsv({ entityName, taxReturn }) {
  check(taxReturn && typeof taxReturn === 'object', 'Select a tax return.')
  const header = [
    'ReturnCode', 'Entity', 'Jurisdiction', 'PeriodStart', 'PeriodEnd',
    'GrossSales', 'ExemptSales', 'TaxableSales', 'TaxCollected',
    'Adjustments', 'NetTaxDue', 'Status', 'FilingRef'
  ]
  const row = [
    taxReturn.returnCode || '',
    entityName || '',
    taxReturn.jurisdiction || '',
    taxReturn.periodStart || '',
    taxReturn.periodEnd || '',
    ((taxReturn.grossSales ?? 0) / 100).toFixed(2),
    ((taxReturn.exemptSales ?? 0) / 100).toFixed(2),
    ((taxReturn.taxableSales ?? 0) / 100).toFixed(2),
    ((taxReturn.taxCollected ?? 0) / 100).toFixed(2),
    ((taxReturn.adjustmentAmount ?? 0) / 100).toFixed(2),
    ((taxReturn.netDue ?? 0) / 100).toFixed(2),
    taxReturn.status || '',
    taxReturn.filingRef || ''
  ]
  return '\ufeff' + [header, row].map(r => r.map(csvCell).join(',')).join('\r\n')
}

function safeReturnUrl(raw, fallback) {
  const value = optionalText(String(raw ?? ''), 'redirect URL', 500) || fallback
  let parsed
  try { parsed = new URL(value) } catch { check(false, 'Enter a valid http:// or https:// return URL.') }
  check(['http:', 'https:'].includes(parsed.protocol), 'Return URL must start with http:// or https://.')
  return parsed.toString()
}

export async function createPaymentLink(dir, payload = {}, fetchImpl = fetch) {
  const provider = String(payload.provider || '').trim().toLowerCase()
  check(['stripe', 'square'].includes(provider), 'Choose stripe or square.')
  const amountCents = integer(Number(payload.amountCents), 'amount')
  check(amountCents >= 50 && amountCents <= 100000000, 'Payment link amount must be at least $0.50.')
  const currency = String(payload.currency || 'USD').trim().toUpperCase()
  check(/^[A-Z]{3}$/.test(currency), 'Enter a 3-letter currency code such as USD.')
  const reference = safeText(String(payload.reference ?? ''), 'invoice reference', 80)
  const description = safeText(String(payload.description ?? reference), 'description', 160)
  const map = loadRailsMap(dir)

  if (provider === 'stripe') {
    const apiKey = map.stripe?.apiKey
    check(Boolean(apiKey), 'Save a Stripe secret key in BYO Payment Rails before creating a payment link.')
    const successUrl = safeReturnUrl(payload.successUrl, 'https://example.com/paid')
    const cancelUrl = safeReturnUrl(payload.cancelUrl, 'https://example.com/cancelled')
    const form = new URLSearchParams({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(amountCents),
      'line_items[0][price_data][product_data][name]': description,
      client_reference_id: reference,
      success_url: successUrl,
      cancel_url: cancelUrl
    })
    let res
    try {
      res = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: form.toString()
      })
    } catch (error) {
      throw Object.assign(new Error('Could not reach Stripe API: ' + error.message), { status: 502 })
    }
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data?.url) {
      throw Object.assign(new Error(data?.error?.message || `Stripe returned HTTP ${res.status}.`), { status: 502 })
    }
    return {
      provider: 'stripe',
      externalId: String(data.id || ''),
      url: String(data.url),
      amountCents,
      currency,
      reference
    }
  }

  const accessToken = map.square?.accessToken
  check(Boolean(accessToken), 'Save a Square access token in BYO Payment Rails before creating a payment link.')
  const locationId = optionalText(String(payload.locationId || map.square?.locationId || ''), 'Square location ID', 64)
  check(Boolean(locationId), 'Save or supply a Square location ID.')
  let res
  try {
    res = await fetchImpl('https://connect.squareup.com/v2/online-checkout/payment-links', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Square-Version': '2025-01-23',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        idempotency_key: randomUUID(),
        quick_pay: {
          name: description,
          price_money: { amount: amountCents, currency },
          location_id: locationId
        },
        payment_note: reference
      })
    })
  } catch (error) {
    throw Object.assign(new Error('Could not reach Square API: ' + error.message), { status: 502 })
  }
  const data = await res.json().catch(() => ({}))
  const link = data?.payment_link
  if (!res.ok || !link?.url) {
    const errMsg = data?.errors?.[0]?.detail || `Square returned HTTP ${res.status}.`
    throw Object.assign(new Error(errMsg), { status: 502 })
  }
  return {
    provider: 'square',
    externalId: String(link.id || ''),
    url: String(link.url),
    amountCents,
    currency,
    reference
  }
}
