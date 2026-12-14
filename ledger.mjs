import { initModules, configure, checkEnabled, moduleState } from './modules.mjs'
import { initProcurement, purchasingTypes, initPurchasingV2, poTerms, isOrderOnHold, purchase, purchaseState } from './procurement.mjs'
import { check, text, integer } from './validation.mjs'

import { initWarehouse, initWarehouseV2, warehouseState, warehouse, warehouseTypes, location, take, incoming, removed, restoreStock } from './warehouse.mjs'

import { initSales, initSalesV2, salesState, sales, salesTypes, checkReservations } from './sales.mjs'

import { initFinance, initFinanceV2, finance, financeState, financeTypes, postingDay, dueDate, salesTax, returnedTax } from './finance.mjs'

import { initTeam } from './identity.mjs'
import { initSourcing, sourcingState } from './sourcing.mjs'
import { conversion, unitChoices } from './web/units.js'
import { initProduction, initScheduling, production, productionState, productionTypes } from './production.mjs'
import { initJobs, jobs, jobState, jobTypes, jobIssueContext, linkJobMaterial } from './jobs.mjs'

import { initMaintenance, maintenanceTypes, maintenance, maintenanceState, verifyMaintenance } from './maintenance.mjs'

import { initPayables, payablesTypes, payables, payablesState, isApOnHold } from './payables.mjs'
import { initPeople, initCalendar, verifyCalendar, initPayroll, verifyPayroll, initEmployment, verifyEmployment, initPayrollV2, verifyPayrollV2 } from './people.mjs'
import { initGroup, verifyGroup, groupTypes, group, groupState } from './group.mjs'
import { initContracts, verifyContracts, contractTypes, contracts, contractState } from './contracts.mjs'
import { initEngineering, verifyEngineering, engineeringTypes, engineering, engineeringState } from './engineering.mjs'
import { initExpenses, verifyExpenses, expenseTypes, expenses, expensesState } from './expenses.mjs'
import { initPlanning, verifyPlanning, planningTypes, planning, planningState } from './planning.mjs'
import { initQuality, verifyQuality, qualityTypes, quality, qualityState } from './quality.mjs'
import { initReceivables, verifyReceivables, receivablesTypes, receivables, receivablesState } from './receivables.mjs'
import { initShipping, verifyShipping, shippingTypes, shipping, shippingState } from './shipping.mjs'
import { initTreasury, verifyTreasury, treasuryTypes, treasury, treasuryState } from './treasury.mjs'
import { initAssistant, verifyAssistant, assistantTypes, assistant as assistantPost, assistantState, assistantSchemaVersion } from './assistant.mjs'

import { initCrm, verifyCrm, crmState } from './crm.mjs'
import { initTax, verifyTax, taxTypes, tax as taxPost, taxState, taxSchemaVersion } from './tax.mjs'
export const schemaVersion = assistantSchemaVersion

// Each isolated v22 branch shipped exactly one of these layouts.
const extensions=[
  [initGroup,verifyGroup,'entityCurrencies,fxRates,consolGroups,consolMembers,consolMaps,icEliminations,icEliminationLines'],
  [initContracts,verifyContracts,'installedUnits,serviceContracts,contractUnits,contractBills,warrantyClaims'],
  [initCrm,verifyCrm,'crmHistory'],
  [initEngineering,verifyEngineering,'itemRevisions,engDocuments,ecrs,ecos,ecoBomChanges,ecoApprovals,ecoDocuments'],
  [initExpenses,verifyExpenses,'expensePolicies,cardTransactions,expenseReports,expenseLines,cardSettlements'],
  [initPlanning,verifyPlanning,'forecastPlans,forecastLines,planningParams,plannedOrders'],
  [initQuality,verifyQuality,'qmPlans,qmSpecs,qmLots,qmResults,qmNcrs'],
  [initReceivables,verifyReceivables,'arInvoices,arInvoiceLines,arDisputes,arAdjustments,arReceiptBatches,arReceiptLines,arDunningRuns,arDunningNotices'],
  [initShipping,verifyShipping,'shipments,shipmentLines,handlingUnits,handlingUnitItems,landedCosts,landedCostLines,freightSettlements'],
  [initTreasury,verifyTreasury,'bankTransfers,debtFacilities,debtSchedules,cashForecastItems']
]

export function inspectExtensions(db,version) {
  const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name))
  const calendarTables=['shifts','shiftReviews','leaveAllowances']
  const count=calendarTables.filter(name=>tables.has(name)).length
  if (count && count!==calendarTables.length) throw Error('Incomplete shift calendar. Restore a verified backup.')
  const calendar=count===calendarTables.length
  const present=extensions.filter(([,,names])=>{
    const keys=names.split(',')
    const count=keys.filter(name=>tables.has(name)).length
    if (count && count!==keys.length) throw Error('Incomplete module tables. Restore a verified backup.')
    return count
  })
  // The isolated scheduling prototype also used version 22.
  if (version===22 ? present.length+Number(calendar)!==1 : present.length!==extensions.length || calendar!==(version>=24))
    throw Error('Unrecognized development database. Keep the original and check the branch with its author.')
  for (const [,verify] of present) verify(db,version)
  if (calendar) verifyCalendar(db)
  if (tables.has('payrollPeriods')!==(version>=25)) throw Error('Unexpected payroll layout. Restore a verified backup.')
  if (version>=25) verifyPayroll(db)
  if (version>=26) verifyEmployment(db)
  if (tables.has('payrollRegisters')!==(version>=27) || tables.has('employeeComp')!==(version>=27))
    throw Error('Unexpected payroll layout. Restore a verified backup.')
  if (version>=27) verifyPayrollV2(db)
  if (tables.has('taxReturns')!==(version>=28) || tables.has('taxCodes')!==(version>=28) ||
      tables.has('taxExemptions')!==(version>=28) || tables.has('vendorTaxProfiles')!==(version>=28))
    throw Error('Unexpected tax layout. Restore a verified backup.')
  if (version>=28) verifyTax(db,version)
  if (tables.has('aiProfiles')!==(version>=29) || tables.has('aiRuns')!==(version>=29)) {
    throw Error('Unexpected AI assistant layout. Restore a verified backup.')
  }
  if (version>=29) verifyAssistant(db, version)
  return present
}

const firstSchema = `
    CREATE TABLE IF NOT EXISTS entities (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      sku TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL, supplier TEXT NOT NULL,
      min INTEGER NOT NULL, target INTEGER NOT NULL,
      pack INTEGER NOT NULL, cost INTEGER NOT NULL, price INTEGER NOT NULL,
      UNIQUE (entityId, sku)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      itemId INTEGER NOT NULL REFERENCES items, qty INTEGER NOT NULL,
      received INTEGER NOT NULL DEFAULT 0 CHECK (received BETWEEN 0 AND qty),
      cost INTEGER NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS bills (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      orderId INTEGER NOT NULL REFERENCES orders, ref TEXT NOT NULL COLLATE NOCASE,
      qty INTEGER NOT NULL, cost INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      type TEXT NOT NULL, itemId INTEGER NOT NULL REFERENCES items,
      orderId INTEGER REFERENCES orders, billId INTEGER REFERENCES bills,
      qty INTEGER NOT NULL, amount INTEGER NOT NULL, party TEXT NOT NULL,
      person TEXT NOT NULL, department TEXT NOT NULL, project TEXT NOT NULL, lot TEXT NOT NULL, created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lines (
      eventId INTEGER NOT NULL REFERENCES events, account TEXT NOT NULL,
      debit INTEGER NOT NULL, credit INTEGER NOT NULL, PRIMARY KEY (eventId, account)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS eventLots ON events(itemId, lot);
    ALTER TABLE events ADD COLUMN sourceId INTEGER REFERENCES events;
    ALTER TABLE events ADD COLUMN reason TEXT NOT NULL DEFAULT '';
    ALTER TABLE orders ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN returned INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE bills ADD COLUMN voided INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX eventSource ON events(sourceId, type);
    CREATE INDEX orderBills ON bills(orderId);
    CREATE VIEW history AS
      SELECT e.*,
        CASE
          WHEN e.type IN ('item','receive') OR src.type IN ('sale','issue') THEN e.qty
          WHEN e.type IN ('sale','issue') OR src.type = 'receive' THEN -e.qty
          ELSE 0
        END AS movement,
        EXISTS(SELECT 1 FROM events r WHERE r.sourceId = e.id AND r.type = 'reverse') AS reversed,
        coalesce((SELECT sum(r.qty) FROM events r WHERE r.sourceId = e.id AND r.type = 'return'),0) AS returned
      FROM events e LEFT JOIN events src ON src.id = e.sourceId;
    DROP VIEW IF EXISTS lots;
    CREATE VIEW lots AS
      SELECT itemId, lot, sum(movement) AS qty FROM history GROUP BY itemId, lot;
    CREATE VIEW orderStatus AS
      SELECT o.*, qty - received - cancelled - returned AS open,
        received - coalesce((SELECT sum(b.qty) FROM bills b WHERE b.orderId = o.id AND NOT b.voided),0) AS unbilled
      FROM orders o;
    PRAGMA user_version = 1;
`

export function init(db) {
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
  try {
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version === 0) db.exec(firstSchema)
    else if (version < 0 || version > schemaVersion) throw new Error('Unsupported freeRP database version.')
    initModules(db)
    if (version < 2) {
      initProcurement(db)
      db.exec(`ALTER TABLE items ADD COLUMN unit TEXT NOT NULL DEFAULT 'each';
        ALTER TABLE items ADD COLUMN leadDays INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX orderEvents ON events(orderId,type);
        PRAGMA user_version = 2`)
    }
    if (version < 3) db.exec(`
      CREATE TABLE changes(id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
        itemId INTEGER NOT NULL REFERENCES items, previous TEXT NOT NULL, reason TEXT NOT NULL, created TEXT NOT NULL) STRICT;
      CREATE TABLE contacts(id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
        kind TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, contact TEXT NOT NULL, phone TEXT NOT NULL,
        email TEXT NOT NULL, address TEXT NOT NULL, terms INTEGER NOT NULL, created TEXT NOT NULL) STRICT;
      ALTER TABLE orders ADD COLUMN description TEXT NOT NULL DEFAULT '';
      UPDATE orders SET description=(SELECT name FROM items WHERE id=orders.itemId);
      CREATE TABLE revision(token TEXT NOT NULL) STRICT;
      INSERT INTO revision VALUES (hex(randomblob(16)));
      PRAGMA user_version=3`)
    if (version < 4) initWarehouse(db)
    if (version < 5) initSales(db)
    if (version < 6) initFinance(db)
    if (version < 7) initTeam(db)
    if (version < 8) initSourcing(db)
    if (version < 9) db.exec(`ALTER TABLE items ADD COLUMN conversions TEXT NOT NULL DEFAULT '';
      ALTER TABLE events ADD COLUMN enteredUnit TEXT NOT NULL DEFAULT '';
      ALTER TABLE events ADD COLUMN unitFactor INTEGER NOT NULL DEFAULT 1;
      PRAGMA user_version=9`)
    if (version < 10) db.exec(`ALTER TABLE salesDetails ADD COLUMN documentId INTEGER REFERENCES salesDetails(eventId);
      ALTER TABLE salesDetails ADD COLUMN documentSize INTEGER NOT NULL DEFAULT 1;
      CREATE INDEX salesDocument ON salesDetails(documentId);
      CREATE VIEW salesLines AS SELECT f.*,coalesce(d.documentId,f.id) AS documentId,d.documentSize
        FROM salesFlow f JOIN salesDetails d ON d.eventId=f.id;
      UPDATE revision SET token=hex(randomblob(16));
      PRAGMA user_version=10`)
    if (version < 11) db.exec(`CREATE TABLE cashClasses (
      id INTEGER PRIMARY KEY, eventId INTEGER NOT NULL REFERENCES events,
      activity TEXT NOT NULL CHECK(activity IN ('operating','investing','financing','review')),
      reason TEXT NOT NULL, created TEXT NOT NULL, operator TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE INDEX cashHistory ON cashClasses(eventId);
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=11`)
    if (version<12) initProduction(db)
    if (version<13) initScheduling(db)
    if (version<14) initPurchasingV2(db)
    if (version<15) initJobs(db)
    if (version<16) initWarehouseV2(db)
    if (version<17) initSalesV2(db)
    if (version<18) initFinanceV2(db)
    if (version<19) initMaintenance(db)
    if (version<20) initPayables(db)
    if (version<21) initPeople(db)
    const existing=version===22?inspectExtensions(db,version):[]
    if (version<23) {
      const collision=db.prepare(`SELECT name FROM accounts WHERE name COLLATE NOCASE IN (
        'Employee reimbursements payable','Corporate card payable','Freight & duty clearing',
        'Debt & loans payable','Travel & expenses','Interest expense') LIMIT 1`).get()
      if (collision) throw Error('A custom account uses the new built-in name "'+collision.name+
        '". Upgrade stopped. Keep the original and review account mapping on a copy.')
      for (const extension of extensions) if (!existing.includes(extension)) extension[0](db)
    }
    if (version<24) {
      if (version!==22 || existing.length) initCalendar(db)
    }
    if (version<25) initPayroll(db)
    if (version<26) initEmployment(db)
    if (version<27) initPayrollV2(db)
    if (version<28) initTax(db)
    if (version<29) initAssistant(db)
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('A database reference is invalid.')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  } finally {
    db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON')
  }
}

export function state(db) {
  const items = db.prepare(`
    SELECT i.*, coalesce(m.qty,0) AS qty, coalesce(m.value,0) AS value,
      coalesce(r.reserved,0) AS reserved, coalesce(h.held,0) AS held, coalesce(o.onOrder,0) AS onOrder
    FROM items i
    LEFT JOIN (SELECT itemId,sum(qty) AS qty,sum(value) AS value FROM moves GROUP BY itemId) m ON m.itemId=i.id
    LEFT JOIN (SELECT itemId,sum(qty) AS reserved FROM reservations GROUP BY itemId) r ON r.itemId=i.id
    LEFT JOIN (SELECT itemId,sum(qty) AS held FROM stockHeld GROUP BY itemId) h ON h.itemId=i.id
    LEFT JOIN (SELECT itemId,sum(open) AS onOrder FROM orderStatus GROUP BY itemId) o ON o.itemId=i.id
    ORDER BY i.id
  `).all()
  for (const item of items) {
    item.available = item.qty - item.reserved - item.held
    const available = item.available + item.onOrder
    item.suggested = available < item.min ? Math.ceil((item.target - available) / item.pack) * item.pack : 0
  }
  const bills = db.prepare('SELECT * FROM billBalances ORDER BY id').all()
  for (const bill of bills) {
    bill.paid = Boolean(bill.paid)
    bill.voided = Boolean(bill.voided)
  }
  const events = db.prepare('SELECT * FROM history ORDER BY id').all()
  for (const event of events) event.reversed = Boolean(event.reversed)
  const sales = db.prepare('SELECT * FROM salesLines ORDER BY id').all()
  const invoices = new Map()
  for (const line of sales) {
    if (line.type!=='invoice') continue
    if (line.id===line.documentId) invoices.set(line.id,line)
    else {
      invoices.get(line.documentId).balance+=line.balance
      line.balance=null
    }
  }
  return {
    ...moduleState(db),
    ...financeState(db),
    ...maintenanceState(db),
    ...productionState(db),
    ...jobState(db),
    ...purchaseState(db),
    ...sourcingState(db),
    ...warehouseState(db),
    ...salesState(db),
    ...payablesState(db),
    ...groupState(db),
    ...contractState(db),
    ...crmState(db),
    ...engineeringState(db),
    ...expensesState(db),
    ...planningState(db),
    ...qualityState(db),
    ...receivablesState(db),
    ...shippingState(db),
    ...treasuryState(db),
    ...taxState(db),
    ...assistantState(db),
    sales,
    contacts: db.prepare('SELECT * FROM contacts ORDER BY id').all(),
    changes: db.prepare('SELECT * FROM changes ORDER BY id').all().map(r => ({...r,previous:JSON.parse(r.previous)})),
    entities: db.prepare('SELECT * FROM entities ORDER BY id').all(),
    lots: db.prepare('SELECT * FROM lots WHERE qty > 0 ORDER BY itemId, lot').all(),
    items, orders: db.prepare(`SELECT o.*, e.party AS supplier,e.enteredUnit,e.unitFactor FROM orderStatus o
      JOIN events e ON e.orderId=o.id AND e.type='order' ORDER BY o.id`).all(), bills, events,
    lines: db.prepare('SELECT * FROM lines ORDER BY rowid').all()
  }
}

export function post(db, command) {
  const nested = db.isTransaction
  db.exec(nested ? 'SAVEPOINT posting' : 'BEGIN IMMEDIATE')
  try {
    const id = record(db, command)
    db.exec('UPDATE revision SET token=hex(randomblob(16))')
    db.exec(nested ? 'RELEASE posting' : 'COMMIT')
    return id
  } catch (error) {
    db.exec(nested ? 'ROLLBACK TO posting; RELEASE posting' : 'ROLLBACK')
    if (error.errcode === 2067) check(false, command.type === 'entity'
      ? 'That company already exists.' : command.type === 'bin' ? 'That bin already exists in this warehouse.'
        : command.type === 'station' ? 'That work station already exists in this company.'
        : command.type === 'job' ? 'That job code already exists in this company.'
        : command.type === 'assetCreate' ? 'That asset code already exists in this company.'
        : command.type === 'recurringSave' ? 'That recurring template name already exists in this company.'
        : command.type === 'apVoucher' ? 'That supplier invoice reference already exists.'
        : command.type === 'apCredit' ? 'That credit memo reference already exists for this supplier.'
        : command.type === 'consolGroup' ? 'That consolidation group code already exists.'
        : command.type === 'icElimination' ? 'That elimination reference already exists.'
        : command.type === 'installedUnit' ? 'That installed unit code already exists.'
        : command.type === 'serviceContract' ? 'That service contract code already exists.'
        : command.type === 'contractBill' ? 'That contract bill reference already exists.'
        : command.type === 'warrantyClaim' ? 'That warranty claim code already exists.'
        : command.type === 'ecrCreate' ? 'That ECR number already exists in this company.'
        : command.type === 'ecoCreate' ? 'That ECO number already exists in this company.'
        : command.type === 'docSave' ? 'That document number and revision already exist in this company.'
        : command.type === 'expenseSubmit' ? 'That expense report number already exists in this company.'
        : command.type === 'cardImport' ? 'That corporate card reference already exists in this company.'
        : command.type === 'forecastCreate' ? 'That forecast plan code already exists in this company.'
        : command.type === 'planOrderCreate' ? 'That planned order number already exists in this company.'
        : command.type === 'qmPlan' ? 'That inspection plan code already exists in this company.'
        : command.type === 'qmLot' ? 'That inspection lot code already exists in this company.'
        : command.type === 'qmNcr' ? 'That NCR code already exists in this company.'
        : command.type === 'arInvoice' ? 'That customer invoice reference already exists.'
        : command.type === 'taxCodeSave' ? 'That tax code already exists in this company.'
        : command.type === 'taxExemptionSave' ? 'That exemption certificate number already exists in this company.'
        : command.type === 'vendorTaxSave' ? 'That vendor already has a 1099 profile in this company.'
        : ['arCredit','arWriteOff'].includes(command.type) ? 'That adjustment reference already exists for this customer.'
        : command.type === 'shipmentCreate' ? 'That shipment number already exists in this company.'
        : command.type === 'shipmentPack' ? 'Each handling unit code on a shipment must be unique.'
        : command.type === 'landedCost' ? (error.message.includes('voucherNo') ? 'That landed cost voucher number already exists.' : 'That freight or customs reference already exists for this carrier.')
        : command.type === 'freightSettle' ? 'That invoice reference already exists for this supplier.'
        : command.type === 'treasuryTransfer' ? 'That transfer number already exists in this company.'
        : command.type === 'debtCreate' ? 'That debt facility number already exists in this company.'
        : command.type === 'aiProfileSave' ? 'An AI provider with that name already exists in this company.'
        : error.message.includes('items.barcode') ? 'That barcode already exists.' : 'This SKU already exists in that company.')
    throw error
  }
}

function correct(db, cmd, journal) {
  const { type, entityId } = cmd
  const reason = text(cmd.reason, 'reason')
  const source = type === 'cancel'
    ? db.prepare("SELECT * FROM history WHERE entityId = ? AND orderId = ? AND type = 'order'")
      .get(entityId, integer(cmd.orderId, 'order'))
    : db.prepare('SELECT * FROM history WHERE entityId = ? AND id = ?')
      .get(entityId, integer(cmd.eventId, 'transaction'))
  check(source, 'Unknown transaction for this company.')
  check(!source.reversed, 'This transaction was already reversed.')
  const { orderId, billId, itemId, lot } = source
  let qty = source.qty
  if (type === 'cancel') {
    qty = db.prepare('SELECT open FROM orderStatus WHERE id = ?').get(orderId).open
    check(qty > 0, 'No open units remain to cancel.')
    db.prepare('UPDATE orders SET cancelled = cancelled + ? WHERE id = ?').run(qty, orderId)
  } else {
    if (type === 'return') {
      check(['sale', 'receive'].includes(source.type), 'Return units against a sale or receipt.')
      qty = integer(cmd.qty, 'return quantity', 1, 1000000)
      check(qty <= source.qty - source.returned, 'Return exceeds the remaining units on this transaction.')
    } else {
      check(['pay', 'bill', 'receive', 'sale', 'issue','scrap','opening','journal','serviceDone'].includes(source.type), 'This transaction cannot be reversed.')
      if (source.type==='serviceDone') check(db.prepare('SELECT lastId FROM serviceSchedule WHERE id=?').get(source.sourceId)?.lastId===source.id,
        'Reverse the most recent service visit first.')
      check(!source.returned, 'Units have already been returned. Return only the remaining units.')
    }
    if (source.type === 'pay') {
      db.prepare('UPDATE bills SET paid = 0 WHERE id = ?').run(billId)
    } else if (source.type === 'bill') {
      check(db.prepare('SELECT balance=qty*cost AS unpaid FROM billBalances WHERE id=?').get(billId).unpaid, 'Reverse the payments first.')
      db.prepare('UPDATE bills SET voided = 1 WHERE id = ?').run(billId)
    } else if (source.type === 'receive') {
      const { unbilled } = db.prepare('SELECT unbilled FROM orderStatus WHERE id = ?').get(orderId)
      check(qty <= unbilled, 'Reverse the linked bill before removing billed units.')
      db.prepare('UPDATE orders SET received = received - ?, returned = returned + ? WHERE id = ?')
        .run(qty, type === 'return' ? qty : 0, orderId)
    }
  }

  const tax = type==='return' ? returnedTax(source,qty,source.returned) : source.tax
  const amount = qty === source.qty ? source.amount : (source.amount-source.tax) / source.qty * qty + tax
  let moves = []
  let entries = db.prepare('SELECT * FROM lines WHERE eventId = ?').all(source.id)
    .map(line => [line.account, line.credit, line.debit])
  if (source.type === 'receive') {
    const at = db.prepare('SELECT * FROM moves WHERE eventId=?').get(source.id)
    moves = take(db,at,qty,at.layer)
    const cost = removed(moves)
    if (type === 'reverse') {
      check(cost === at.value,'Stock costs have changed. Record a supplier return instead.')
    } else {
      entries = [['Received not billed',amount,0],['Inventory',0,cost]]
      if (cost !== amount) entries.push(['Purchase price variance',Math.max(0,cost-amount),Math.max(0,amount-cost)])
    }
  } else if (['issue','sale','scrap'].includes(source.type)) {
    if (source.type === 'issue') {
      const mat = db.prepare('SELECT billedByEventId FROM jobMaterials WHERE eventId=?').get(source.id)
      if (mat) {
        check(mat.billedByEventId == null, 'This material issue has already been billed on a job invoice.')
        db.prepare('DELETE FROM jobMaterials WHERE eventId=?').run(source.id)
      }
    }
    moves = restoreStock(db,source,qty)
    if (type === 'return') {
      const cost = -removed(moves)
      entries = [['Sales',amount-tax,0],['Cash',0,amount],['Inventory',cost,0],['Cost of goods sold',0,cost]]
      if (tax) entries.push(['Sales tax payable',tax,0])
    }
  }
  return journal(db, { ...source, type, qty, amount, tax, sourceId: source.id, reason, moves }, entries)
}

function record(db, cmd, quote, sameInvoice = false) {
  check(cmd && typeof cmd === 'object' && !Array.isArray(cmd), 'Expected a transaction.')
  const { type, entityId, person = '', department = '', project = '' } = cmd
  check(cmd.cashClass===undefined || ['journal','classifyCash','recurringSave'].includes(type),'Only a manual cash journal needs a cash flow category.')
  if (type === 'entity') {
    return db.prepare('INSERT INTO entities(name) VALUES (?)').run(text(cmd.name, 'company')).lastInsertRowid
  }
  check(db.prepare('SELECT id FROM entities WHERE id = ?').get(integer(entityId, 'company')), 'Unknown company.')
  if (type === 'modules') return configure(db, cmd)
  checkEnabled(db, cmd)
  check(cmd.quantityUnit===undefined || ['order','receive','sale','issue'].includes(type),'Enter this quantity in base units.')
  const journal = (db,event,entries,created,requested)=>writeJournal(db,event,entries,created,requested ?? cmd.postingDate)
  if (maintenanceTypes.includes(type)) return maintenance(db,cmd,journal)
  if (type==='close') verifyMaintenance(db)
  if (financeTypes.includes(type)) return finance(db,cmd,journal)
  if (payablesTypes.includes(type)) return payables(db,cmd,journal)
  if (groupTypes.includes(type)) return group(db,cmd)
  if (contractTypes.includes(type)) return contracts(db,cmd,journal)
  if (engineeringTypes.includes(type)) return engineering(db,cmd,journal)
  if (expenseTypes.includes(type)) return expenses(db,cmd,journal)
  if (planningTypes.includes(type)) return planning(db,cmd,journal,record)
  if (qualityTypes.includes(type)) return quality(db,cmd,journal)
  if (receivablesTypes.includes(type)) return receivables(db,cmd,journal)
  if (shippingTypes.includes(type)) return shipping(db,cmd,journal)
  if (treasuryTypes.includes(type)) return treasury(db,cmd,journal)
  if (taxTypes.includes(type)) return taxPost(db,cmd,journal)
  if (assistantTypes.includes(type)) return assistantPost(db,cmd)
  if (productionTypes.includes(type) || type==='cancelWork') return production(db,cmd,journal)
  if (jobTypes.includes(type)) return jobs(db,cmd,journal)
  if (salesTypes.includes(type)) return sales(db,cmd,journal)
  if (warehouseTypes.includes(type)) return warehouse(db,cmd,journal)
  const created = new Date().toISOString()
  if (type === 'contact') {
    check(['supplier','customer'].includes(cmd.kind),'Choose supplier or customer.')
    const email = text(cmd.email ?? '', 'email', false)
    check(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Enter an email address or leave it blank.')
    return db.prepare(`INSERT INTO contacts(entityId,kind,name,contact,phone,email,address,terms,created)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(entityId,cmd.kind,text(cmd.name,'name'),text(cmd.contact ?? '','contact',false),
      text(cmd.phone ?? '','phone',false),email,text(cmd.address ?? '','address',false),
      integer(cmd.terms ?? 0,'payment terms',0,3650),created).lastInsertRowid
  }
  if (type === 'import') {
    check(Array.isArray(cmd.items) && cmd.items.length && cmd.items.length <= 500, 'Import 1 to 500 items at once.')
    return cmd.items.map(row => record(db, { ...row, type:'item', entityId }))
  }
  if (purchasingTypes.includes(type)) return purchase(db,cmd,record)
  if (['cancel', 'reverse', 'return'].includes(type)) return correct(db, cmd, journal)
  const lot = text(cmd.lot === undefined ? '' : cmd.lot, 'lot', false)
  check(!lot || ['receive', 'sale', 'issue'].includes(type), 'This transaction does not use a lot.')
  let tax = 0, taxRate = 0
  let itemId, qty, amount, party = '', orderId = null, billId = null, moves = [], enteredUnit, jobCtx = null, effectiveProject = project, effectiveDept = department
  function convert(item) {
    if (cmd.quantityUnit===undefined || cmd.quantityUnit==='') return
    enteredUnit=conversion(item,cmd.quantityUnit)
    qty=integer(qty*enteredUnit.factor,'converted quantity',1,1000000)
  }
  const entries = []
  const pair = (debit, credit, cents) => {
    if (cents) entries.push([debit, cents, 0], [credit, 0, cents])
  }
  if (!['pay','editItem'].includes(type)) qty = integer(cmd.qty, 'quantity', type === 'item' ? 0 : 1, 1000000)
  if (type === 'item' || type === 'editItem') {
    const min = integer(cmd.min, 'minimum', 0, 1000000)
    const target = integer(cmd.target, 'target', min, 1000000)
    const pack = integer(cmd.pack, 'pack size', 1, 1000000)
    check(Math.ceil(target / pack) * pack <= 1000000, 'Target rounded to a full pack exceeds 1,000,000 units.')
    const price = integer(cmd.price, 'price in cents', 1, 1000000000)
    const values = [text(cmd.name,'item name'),text(cmd.supplier,'supplier'),min,target,pack,price,
      integer(cmd.leadDays ?? 0,'lead time',0,3650)]
    if (type === 'editItem') {
      itemId = integer(cmd.itemId,'item')
      const previous = db.prepare('SELECT * FROM items WHERE entityId=? AND id=?').get(entityId,itemId)
      check(previous,'Unknown item for this company.')
      const conversions=text(cmd.conversions ?? previous.conversions,'additional units',false)
      unitChoices({unit:previous.unit,pack,conversions})
      check(['sku','unit','qty','cost','costing','serialized'].every(key => !(key in cmd)),'Stock, tracking, cost, SKU and unit cannot be edited here.')
      db.prepare('INSERT INTO changes(entityId,itemId,previous,reason,created) VALUES (?,?,?,?,?)')
        .run(entityId,itemId,JSON.stringify(previous),text(cmd.reason,'reason'),created)
      db.prepare('UPDATE items SET name=?,supplier=?,min=?,target=?,pack=?,price=?,leadDays=?,barcode=?,conversions=? WHERE id=?')
        .run(...values,text(cmd.barcode ?? previous.barcode,'barcode',false),conversions,itemId)
      return itemId
    }
    const cost = integer(cmd.cost, 'cost in cents', 1, 1000000000)
    const { costing = 'standard', serialized = false } = cmd
    check(['standard','fifo','average'].includes(costing),'Choose a supported costing method.')
    check(typeof serialized === 'boolean','Choose whether to track serial numbers.')
    check(!serialized || !qty,'Start serialized items at zero and count or receive each serial separately.')
    const unit=text(cmd.unit ?? 'each','unit'), conversions=text(cmd.conversions ?? '','additional units',false)
    unitChoices({unit,pack,conversions})
    itemId = db.prepare(`INSERT INTO items(entityId,sku,name,supplier,min,target,pack,price,leadDays,cost,unit,costing,serialized,barcode,conversions)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(entityId,text(cmd.sku,'SKU'),...values,cost,unit,
      costing,Number(serialized),text(cmd.barcode ?? '','barcode',false),conversions).lastInsertRowid
    amount = qty * cost
    const item = { id:itemId,entityId,costing }
    if (qty) moves = [incoming(db,item,location(db,item,cmd,lot,qty),qty,amount)]
    pair('Inventory', 'Opening equity', amount)
  } else if (['order', 'sale', 'issue'].includes(type)) {
    itemId = integer(cmd.itemId, 'item')
    const item = db.prepare('SELECT * FROM items WHERE id = ? AND entityId = ?').get(itemId, entityId)
    check(item, 'Unknown item for this company.')
    convert(item)
    amount = qty * item.cost
    if (type === 'order') {
      party = quote?.supplier ?? item.supplier
      const cost = quote?.cost ?? item.cost
      amount = qty * cost
      orderId = db.prepare('INSERT INTO orders(entityId,itemId,qty,cost,created,description) VALUES (?,?,?,?,?,?)')
        .run(entityId, itemId, qty, cost, created,item.name).lastInsertRowid
    } else {
      moves = take(db,location(db,item,cmd,lot,qty),qty)
      amount = removed(moves)
      if (type === 'sale') {
        party = text(cmd.party, 'customer')
        amount = qty * item.price
        taxRate = cmd.taxRate ?? 0
        tax = salesTax(amount,taxRate)
        entries.push(['Cash',amount+tax,0],['Sales',0,amount])
        if (tax) entries.push(['Sales tax payable',0,tax])
        amount += tax
        pair('Cost of goods sold', 'Inventory', removed(moves))
      } else {
        if (cmd.jobId != null) {
          jobCtx = jobIssueContext(db, cmd, qty, item)
          effectiveProject = jobCtx.project
          effectiveDept = jobCtx.department
          party = jobCtx.party
        }
        pair('Job costs', 'Inventory', amount)
      }
    }
  } else {
    check(['receive', 'bill', 'pay'].includes(type), 'Unknown transaction type.')
    if (type === 'pay') {
      billId = integer(cmd.billId, 'bill')
      const bill = db.prepare('SELECT * FROM billBalances WHERE id = ? AND entityId = ?').get(billId, entityId)
      check(bill, 'Unknown bill for this company.')
      check(!bill.voided, 'This bill was reversed.')
      check(!bill.paid, 'This bill was already paid.')
      check(!isApOnHold(db, 'bill', billId), 'This supplier bill is on payment hold. Release the hold before paying.')
      orderId = bill.orderId
      qty = bill.qty
      amount = integer(cmd.amount ?? bill.balance,'payment in cents',1,bill.balance)
      db.prepare('UPDATE bills SET paid=? WHERE id=?').run(Number(amount===bill.balance),billId)
    } else {
      orderId = integer(cmd.orderId, 'order')
    }
    const order = db.prepare(`SELECT o.*, e.party AS supplier, i.cost AS standardCost,i.costing,i.serialized,i.unit,i.pack,i.conversions FROM orderStatus o
      JOIN items i ON i.id = o.itemId JOIN events e ON e.orderId=o.id AND e.type='order'
      WHERE o.id = ? AND o.entityId = ?`).get(orderId, entityId)
    check(order, 'Unknown order for this company.')
    itemId = order.itemId
    party = order.supplier
    if (type==='receive') convert(order)
    if (type!=='pay') amount = qty * order.cost
    if (type === 'receive') {
      check(!isOrderOnHold(db, orderId), 'This purchase order is on hold. Release the hold before receiving.')
      check(qty <= order.open, 'Quantity exceeds the remaining units on this order.')
      db.prepare('UPDATE orders SET received = received + ? WHERE id = ?').run(qty, orderId)
      const freight = integer(cmd.freight ?? 0,'paid freight in cents',0,1000000000)
      const landed = amount + freight
      const value = order.costing === 'standard' ? qty * order.standardCost : landed
      const item = { ...order, id:itemId }
      moves = [incoming(db,item,location(db,item,cmd,lot,qty),qty,value)]
      entries.push(['Inventory',value,0], ['Received not billed',0,amount])
      if (freight) entries.push(['Cash',0,freight])
      if (landed !== value) entries.push(['Purchase price variance',Math.max(0,landed-value),Math.max(0,value-landed)])
    } else if (type === 'bill') {
      const ref = text(cmd.ref, 'invoice reference')
      check(cmd.cost === order.cost, 'Unit cost does not match the purchase order.')
      check(sameInvoice || !db.prepare(`SELECT b.id FROM bills b JOIN events e ON e.orderId=b.orderId AND e.type='order'
        WHERE b.entityId = ? AND NOT b.voided AND e.party = ? COLLATE NOCASE AND b.ref = ?`).get(entityId, party, ref),
        'That invoice reference already exists for this supplier.')
      check(qty <= order.unbilled, 'Quantity exceeds the units received and still unbilled.')
      const contactTerms = db.prepare("SELECT terms FROM contacts WHERE entityId=? AND kind='supplier' AND name=? COLLATE NOCASE ORDER BY id DESC LIMIT 1")
        .get(entityId,party)?.terms ?? 0
      const terms = cmd.terms ?? poTerms(db, orderId) ?? contactTerms
      const due = dueDate(cmd.postingDate ?? created.slice(0,10),integer(terms,'payment terms',0,3650))
      billId = db.prepare('INSERT INTO bills(entityId,orderId,ref,qty,cost,created,due) VALUES (?,?,?,?,?,?,?)')
        .run(entityId, orderId, ref, qty, order.cost, created,due).lastInsertRowid
      pair('Received not billed', 'Accounts payable', amount)
    } else {
      pair('Accounts payable', 'Cash', amount)
    }
  }
  const eventId = journal(db, { entityId, type, itemId, orderId, billId, qty, amount, party, lot, moves, tax, taxRate,
    person: text(person, 'person', false), department: text(effectiveDept, 'department', false),
    project: text(effectiveProject, 'project', type === 'issue') }, entries, created)
  if (jobCtx) linkJobMaterial(db, eventId, jobCtx)
  if (enteredUnit) db.prepare('UPDATE events SET enteredUnit=?,unitFactor=? WHERE id=?')
    .run(enteredUnit.label,enteredUnit.factor,eventId)
  if (type === 'item') return itemId
  if (type === 'order') return orderId
  if (type === 'bill') return billId
  return eventId
}

function writeJournal(db, event, entries, created = new Date().toISOString(), requested) {
  const postingDate = postingDay(db,event,requested ?? created.slice(0,10))
  const { entityId, type, itemId, orderId, billId, qty, amount, party, person, department, project, lot,
    sourceId = null, reason = '' } = event
  const eventId = db.prepare(`INSERT INTO events(entityId,type,itemId,orderId,billId,qty,amount,party,person,department,project,lot,created,sourceId,reason,postingDate,tax,taxRate)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(entityId, type, itemId, orderId, billId, qty, amount, party,
    person, department, project, lot, created, sourceId, reason, postingDate,event.tax ?? 0,event.taxRate ?? 0).lastInsertRowid
  const moves = event.moves ?? []
  const move = db.prepare('INSERT INTO moves(eventId,itemId,binId,lot,serial,layer,qty,value) VALUES (?,?,?,?,?,?,?,?)')
  for (const m of moves) move.run(eventId,itemId,m.binId,lot,m.serial,m.layer ?? eventId,m.qty,m.value)
  if (moves.some(m=>m.qty<0)) checkReservations(db,itemId)
  check(entries.reduce((sum,[,d,c]) => sum+d-c,0) === 0, 'Journal does not balance.')
  check(entries.reduce((n,[a,d,c]) => a === 'Inventory' ? n+d-c : n,0) === -removed(moves),
    'Stock value must match the inventory journal.')
  const insert = db.prepare('INSERT INTO lines(eventId,account,debit,credit) VALUES (?,?,?,?)')
  for (const entry of entries) insert.run(eventId, ...entry)
  check(db.prepare(`SELECT (SELECT sum(amount) FROM events) <= ? AND
    (SELECT coalesce(sum(debit),0) FROM lines) <= ? AS valid`).get(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER).valid,
    'This transaction would exceed the exact integer range for totals.')
  return eventId
}
