import { check, text, integer } from './validation.mjs'
import { journalShape, cashLabels } from './web/statements.js'

export const financeTypes = ['account','journal','classifyCash','opening','budget','close','reopen','reconcile','undoReconcile',
  'assetCreate','assetDepreciate','assetDispose','recurringSave','recurringRun']

const defaults = {
  bank:['Cash'],
  asset:['Accounts receivable','Inventory','Shipped not invoiced'],
  liability:['Accounts payable','Received not billed','Sales tax payable','Employee reimbursements payable','Corporate card payable','Freight & duty clearing','Debt & loans payable'],
  equity:['Opening equity'],
  income:['Sales'],
  expense:['Cost of goods sold','Job costs','Purchase price variance','Stock adjustments','Travel & expenses','Interest expense']
}
const assetRoles = {
  cost: { label: 'Fixed assets', kind: 'asset' },
  accum: { label: 'Accumulated depreciation', kind: 'asset' },
  expense: { label: 'Depreciation expense', kind: 'expense' },
  disposal: { label: 'Gain or loss on asset disposal', kind: 'expense' }
}
const protectedAccounts = new Set(['Accounts payable','Accounts receivable','Inventory','Shipped not invoiced','Received not billed','Employee reimbursements payable','Corporate card payable','Freight & duty clearing','Debt & loans payable'])

export function initFinanceV2(db) {
  db.exec(`
    ALTER TABLE accounts ADD COLUMN assetRole TEXT NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX assetRole ON accounts(entityId, assetRole) WHERE assetRole <> '';
    CREATE TABLE fixedAssets (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      code TEXT NOT NULL COLLATE NOCASE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      serial TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      acquiredDate TEXT NOT NULL,
      cost INTEGER NOT NULL CHECK(cost BETWEEN 1 AND 100000000000),
      salvage INTEGER NOT NULL DEFAULT 0 CHECK(salvage >= 0 AND salvage < cost),
      lifeMonths INTEGER NOT NULL CHECK(lifeMonths BETWEEN 1 AND 1200),
      method TEXT NOT NULL DEFAULT 'straight_line' CHECK(method IN ('straight_line')),
      accumulated INTEGER NOT NULL DEFAULT 0 CHECK(accumulated >= 0 AND accumulated <= cost - salvage),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','fully_depreciated','disposed')),
      fundingAccount TEXT NOT NULL,
      acquireEventId INTEGER NOT NULL REFERENCES events,
      disposalDate TEXT NOT NULL DEFAULT '',
      disposalProceeds INTEGER NOT NULL DEFAULT 0 CHECK(disposalProceeds >= 0),
      disposalEventId INTEGER REFERENCES events,
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, code)
    ) STRICT;
    CREATE TABLE assetDepreciations (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      assetId INTEGER NOT NULL REFERENCES fixedAssets,
      period TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 1),
      eventId INTEGER NOT NULL REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(assetId, period)
    ) STRICT;
    CREATE TABLE recurringTemplates (
      id INTEGER PRIMARY KEY,
      entityId INTEGER NOT NULL REFERENCES entities,
      name TEXT NOT NULL COLLATE NOCASE,
      frequency TEXT NOT NULL CHECK(frequency IN ('monthly','quarterly','yearly')),
      nextDate TEXT NOT NULL,
      endDate TEXT NOT NULL DEFAULT '',
      cashClass TEXT NOT NULL DEFAULT 'review',
      department TEXT NOT NULL DEFAULT '',
      project TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      lines TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      lastPostedAt TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(entityId, name)
    ) STRICT;
    CREATE TABLE recurringRuns (
      id INTEGER PRIMARY KEY,
      templateId INTEGER NOT NULL REFERENCES recurringTemplates,
      scheduledDate TEXT NOT NULL,
      eventId INTEGER NOT NULL REFERENCES events,
      operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL,
      UNIQUE(templateId, scheduledDate)
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=18;
  `)
}

export function initFinance(db) {
  // Rebuild to allow journals without an item on every supported SQLite version.
  db.exec(`PRAGMA legacy_alter_table=ON;
    CREATE TABLE events6 (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      type TEXT NOT NULL, itemId INTEGER REFERENCES items,
      orderId INTEGER REFERENCES orders, billId INTEGER REFERENCES bills,
      qty INTEGER NOT NULL, amount INTEGER NOT NULL, party TEXT NOT NULL,
      person TEXT NOT NULL, department TEXT NOT NULL, project TEXT NOT NULL, lot TEXT NOT NULL,
      created TEXT NOT NULL, sourceId INTEGER REFERENCES events, reason TEXT NOT NULL DEFAULT '',
      postingDate TEXT NOT NULL, tax INTEGER NOT NULL DEFAULT 0, taxRate INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    INSERT INTO events6 SELECT id,entityId,type,itemId,orderId,billId,qty,amount,party,person,department,project,lot,
      created,sourceId,reason,substr(created,1,10),0,0 FROM events;
    DROP TABLE events;
    ALTER TABLE events6 RENAME TO events;
    PRAGMA legacy_alter_table=OFF;
    CREATE INDEX eventLots ON events(itemId,lot);
    CREATE INDEX eventSource ON events(sourceId,type);
    CREATE INDEX orderEvents ON events(orderId,type);
    CREATE INDEX billEvents ON events(billId);
    CREATE INDEX eventDates ON events(entityId,postingDate);
    ALTER TABLE bills ADD COLUMN due TEXT NOT NULL DEFAULT '';
    UPDATE bills SET due=substr(created,1,10);
    CREATE VIEW billBalances AS SELECT b.*,coalesce((SELECT sum(l.credit-l.debit)
      FROM events e JOIN lines l ON l.eventId=e.id WHERE e.billId=b.id AND l.account='Accounts payable'),0) AS balance
      FROM bills b;
    CREATE TABLE accounts(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      name TEXT NOT NULL COLLATE NOCASE,kind TEXT NOT NULL,created TEXT NOT NULL,UNIQUE(entityId,name)) STRICT;
    CREATE TABLE budgets(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      month TEXT NOT NULL,account TEXT NOT NULL,amount INTEGER NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE periods(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      through TEXT NOT NULL,reason TEXT NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE statements(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      account TEXT NOT NULL,through TEXT NOT NULL,ending INTEGER NOT NULL,reason TEXT NOT NULL,
      created TEXT NOT NULL,undoId INTEGER UNIQUE REFERENCES statements) STRICT;
    CREATE TABLE cleared(statementId INTEGER NOT NULL REFERENCES statements,eventId INTEGER NOT NULL REFERENCES events,
      PRIMARY KEY(statementId,eventId)) STRICT;
    CREATE VIEW activeStatements AS SELECT s.* FROM statements s WHERE undoId IS NULL
      AND NOT EXISTS(SELECT 1 FROM statements u WHERE u.undoId=s.id);
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=6`)
}

export function financeState(db) {
  return {
    accounts:[...Object.entries(defaults).flatMap(([kind,names])=>names.map(name=>({name,kind,controlled:protectedAccounts.has(name)}))),
      ...db.prepare('SELECT * FROM accounts ORDER BY id').all().map(({productionRole,jobRole,assetRole,contractRole,...a})=>
        (productionRole||jobRole||assetRole||contractRole)?{...a,...(productionRole?{productionRole}:{}),...(jobRole?{jobRole}:{}),...(assetRole?{assetRole}:{}),...(contractRole?{contractRole}:{}),controlled:true}:a)],
    periods:db.prepare('SELECT * FROM periods ORDER BY id').all(),
    cashClasses:db.prepare('SELECT * FROM cashClasses ORDER BY id').all(),
    budgets:db.prepare('SELECT * FROM budgets ORDER BY id').all(),
    statements:db.prepare('SELECT * FROM statements ORDER BY id').all(),
    cleared:db.prepare('SELECT * FROM cleared ORDER BY statementId,eventId').all(),
    fixedAssets:db.prepare('SELECT * FROM fixedAssets ORDER BY id').all(),
    assetDepreciations:db.prepare('SELECT * FROM assetDepreciations ORDER BY id').all(),
    recurringTemplates:db.prepare('SELECT * FROM recurringTemplates ORDER BY id').all().map(t=>({...t,lines:JSON.parse(t.lines)})),
    recurringRuns:db.prepare('SELECT * FROM recurringRuns ORDER BY id').all()
  }
}

function cashJournal(db,eventId) {
  const lines=db.prepare(`SELECT l.*,l.account='Cash' OR a.kind='bank' AS bank FROM lines l
    JOIN events e ON e.id=l.eventId LEFT JOIN accounts a ON a.entityId=e.entityId AND a.name=l.account COLLATE BINARY
    WHERE l.eventId=?`).all(eventId)
  return journalShape(lines,l=>l.bank)==='simple'
}

export function verifyFinance(db,version=18) {
  if (version>=11) {
    for (const e of db.prepare(`SELECT DISTINCT e.id,e.type FROM cashClasses c JOIN events e ON e.id=c.eventId`).iterate()) {
      if (e.type!=='journal' || !cashJournal(db,e.id)) throw new Error('Cash flow category does not match a manual cash journal.')
    }
  }
  const invalidPosting = db.prepare(`SELECT e.id FROM events e WHERE e.postingDate>substr(e.created,1,10)
    OR (e.type IN ('opening','journal') AND NOT EXISTS(SELECT 1 FROM lines l WHERE l.eventId=e.id))
    OR NOT EXISTS(SELECT 1 FROM entities b WHERE b.id=e.entityId) LIMIT 1`).get()
  if (invalidPosting) throw new Error('Invalid posting date or incomplete journal.')
  const mismatch = db.prepare(`SELECT id FROM billBalances WHERE balance<0 OR balance>qty*cost OR
    (voided AND balance<>0) OR (NOT voided AND (balance=0)<>paid) LIMIT 1`).get()
  if (mismatch) throw new Error('Supplier balances do not match the payable journal.')
  const invalidLink = db.prepare(`SELECT c.eventId FROM cleared c JOIN activeStatements s ON s.id=c.statementId
    JOIN events e ON e.id=c.eventId LEFT JOIN lines l ON l.eventId=c.eventId AND l.account=s.account
    WHERE e.entityId<>s.entityId OR e.postingDate>s.through OR l.eventId IS NULL LIMIT 1`).get()
  if (invalidLink) throw new Error('Bank statement contains an invalid cleared entry.')
  const invalid = db.prepare(`SELECT s.id FROM activeStatements s WHERE ending<>(
    SELECT coalesce(sum(l.debit-l.credit),0) FROM activeStatements a JOIN cleared c ON c.statementId=a.id
    JOIN lines l ON l.eventId=c.eventId AND l.account=a.account
    WHERE a.entityId=s.entityId AND a.account=s.account AND a.id<=s.id) LIMIT 1`).get()
  if (invalid) throw new Error('Bank reconciliation no longer matches the journal.')
  if (version>=18) {
    const badRole=db.prepare(`SELECT id FROM accounts WHERE assetRole<>'' AND
      ((assetRole IN ('cost','accum') AND kind<>'asset') OR (assetRole IN ('expense','disposal') AND kind<>'expense')
        OR assetRole NOT IN ('cost','accum','expense','disposal')) LIMIT 1`).get()
    if (badRole) throw new Error('Fixed asset account roles must keep their system types.')
    for (const a of db.prepare('SELECT * FROM fixedAssets').all()) {
      const acq=db.prepare('SELECT * FROM events WHERE id=?').get(a.acquireEventId)
      if (!acq || acq.entityId!==a.entityId || acq.type!=='assetCreate' || acq.postingDate!==a.acquiredDate ||
        acq.amount!==a.cost) throw new Error('Fixed asset acquisition entry is inconsistent.')
      const depSum=db.prepare('SELECT coalesce(sum(amount),0) AS s FROM assetDepreciations WHERE assetId=?').get(a.id).s
      if (depSum!==a.accumulated) throw new Error('Fixed asset accumulated depreciation does not match posted schedules.')
      if (a.status==='disposed') {
        const disp=a.disposalEventId!=null && db.prepare('SELECT * FROM events WHERE id=?').get(a.disposalEventId)
        if (!disp || disp.entityId!==a.entityId || disp.type!=='assetDispose' || disp.postingDate!==a.disposalDate ||
          a.disposalDate<a.acquiredDate) throw new Error('Disposed asset is missing its matching disposal journal entry.')
        const receipt=db.prepare(`SELECT coalesce(sum(l.debit),0) AS amount FROM lines l LEFT JOIN accounts b
          ON b.entityId=? AND b.name=l.account COLLATE BINARY WHERE l.eventId=? AND (l.account='Cash' OR b.kind='bank')`)
          .get(a.entityId,disp.id)
        if (receipt.amount!==a.disposalProceeds) throw new Error('Asset disposal proceeds do not match the bank entry.')
      } else if (a.disposalEventId!=null) {
        throw new Error('Active asset cannot reference a disposal entry.')
      }
    }
    for (const d of db.prepare('SELECT * FROM assetDepreciations').all()) {
      const ev=db.prepare('SELECT * FROM events WHERE id=?').get(d.eventId)
      if (!ev || ev.entityId!==d.entityId || ev.type!=='assetDepreciate') throw new Error('Asset depreciation link is inconsistent.')
    }
    for (const e of db.prepare('SELECT id FROM entities').all()) {
      const assetBookCost=db.prepare("SELECT coalesce(sum(cost),0) AS s FROM fixedAssets WHERE entityId=? AND status<>'disposed'").get(e.id).s
      const assetBookAccum=db.prepare("SELECT coalesce(sum(accumulated),0) AS s FROM fixedAssets WHERE entityId=? AND status<>'disposed'").get(e.id).s
      const glBalance=role=>{
        const acct=db.prepare('SELECT name FROM accounts WHERE entityId=? AND assetRole=?').get(e.id,role)?.name
        if (!acct) return 0
        return db.prepare(`SELECT coalesce(sum(l.debit-l.credit),0) AS s FROM lines l
          JOIN events ev ON ev.id=l.eventId WHERE ev.entityId=? AND l.account=? COLLATE BINARY`).get(e.id,acct).s
      }
      if (assetBookCost!==glBalance('cost') || assetBookAccum!==-glBalance('accum')) {
        throw new Error('Fixed asset ledger balances do not match the general ledger.')
      }
    }
    for (const t of db.prepare('SELECT * FROM recurringTemplates').all()) {
      day(t.nextDate)
      if (t.endDate) day(t.endDate)
      const parsed=JSON.parse(t.lines)
      if (!Array.isArray(parsed) || parsed.length<2) throw new Error('Recurring template lines are incomplete.')
      const net=parsed.reduce((s,l)=>s+(l.debit??0)-(l.credit??0),0)
      if (net!==0) throw new Error('Recurring template journal lines do not balance.')
    }
    for (const r of db.prepare('SELECT * FROM recurringRuns').all()) {
      const ev=db.prepare('SELECT * FROM events WHERE id=?').get(r.eventId)
      const t=db.prepare('SELECT entityId FROM recurringTemplates WHERE id=?').get(r.templateId)
      if (!ev || !t || ev.entityId!==t.entityId || ev.type!=='journal') throw new Error('Recurring journal history link is invalid.')
    }
  }
}

export function day(value) {
  check(typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) && value>='0001-01-01' &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value,'Choose a valid calendar date.')
  return value
}
export const dueDate = (date,terms)=>new Date(Date.parse(day(date))+terms*86400000).toISOString().slice(0,10)
const lock = (db,id)=>db.prepare('SELECT through FROM periods WHERE entityId=? ORDER BY id DESC LIMIT 1').get(id)?.through ?? ''
export const closedThrough = (db,id)=>lock(db,id)

export function postingDay(db,event,value) {
  const date = day(value)
  const {entityId,itemId,sourceId,orderId,type} = event
  check(date<=new Date().toISOString().slice(0,10),'Choose today or an earlier posting date.')
  check(date>lock(db,entityId),'This period is closed. Use an open posting date.')
  const moveItem = ['bom','workOrder','workCost','cancelWork'].includes(type) ? null : itemId
  const conflict = db.prepare(`SELECT 1 FROM events e WHERE e.entityId=? AND e.postingDate>? AND
    (e.id=? OR e.orderId=? OR (e.itemId=? AND EXISTS(SELECT 1 FROM moves m WHERE m.eventId=e.id))
      OR e.sourceId=(SELECT id FROM events WHERE id=? AND type<>'bom')
      OR e.sourceId=(SELECT p.sourceId FROM events p JOIN events g ON g.id=p.sourceId WHERE p.id=? AND g.type<>'bom')) LIMIT 1`)
    .get(entityId,date,sourceId ?? null,orderId,moveItem,sourceId ?? null,sourceId ?? null)
  check(!conflict,'A linked transaction or stock movement is dated later. Choose a later posting date.')
  return date
}

export function salesTax(net,rate) {
  integer(rate,'tax rate in hundredths of a percent',0,10000)
  return Number((BigInt(net)*BigInt(rate)+5000n)/10000n)
}

export function returnedTax(source,qty,prior) {
  const portion = n=>Number((BigInt(source.tax)*BigInt(n)+BigInt(source.qty)/2n)/BigInt(source.qty))
  return portion(prior+qty)-portion(prior)
}

export function kindOf(db,id,name) {
  return Object.keys(defaults).find(k=>defaults[k].includes(name)) ??
    db.prepare("SELECT kind FROM accounts WHERE entityId=? AND name=? COLLATE BINARY AND productionRole='' AND jobRole='' AND assetRole='' AND contractRole=''").get(id,name)?.kind
}

export function accountKind(db,entityId,name) {
  if (protectedAccounts.has(name)) return null
  return kindOf(db,entityId,name) ?? null
}

function ensureAssetAccounts(db,entityId,created) {
  const existing=new Map(db.prepare("SELECT assetRole,name FROM accounts WHERE entityId=? AND assetRole<>''").all(entityId).map(r=>[r.assetRole,r.name]))
  const byName=db.prepare('SELECT assetRole FROM accounts WHERE entityId=? AND name=? COLLATE NOCASE')
  const add=db.prepare("INSERT INTO accounts(entityId,name,kind,created,productionRole,jobRole,assetRole) VALUES(?,?,?,?,'','',?)")
  for (const [role,spec] of Object.entries(assetRoles)) {
    if (existing.has(role)) continue
    let name=spec.label
    for (let n=2;byName.get(entityId,name);n++) name=spec.label+' '+n
    add.run(entityId,name,spec.kind,created,role)
    existing.set(role,name)
  }
  return Object.fromEntries(existing)
}

function periodEnd(period) {
  const start=day(period+'-01')
  const d=new Date(start+'T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth()+1,0)
  return d.toISOString().slice(0,10)
}

function nextRecurringDate(iso,frequency) {
  const d=new Date(day(iso)+'T00:00:00Z')
  const targetDay=d.getUTCDate()
  const months=frequency==='yearly'?12:frequency==='quarterly'?3:1
  const targetMonth=d.getUTCMonth()+months
  d.setUTCDate(1)
  d.setUTCMonth(targetMonth)
  const lastDay=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()
  d.setUTCDate(Math.min(targetDay,lastDay))
  return d.toISOString().slice(0,10)
}

function reconcile(db,cmd,created) {
  const {entityId,type} = cmd
  const account = text(cmd.account,'bank account')
  check(kindOf(db,entityId,account)==='bank','Choose a bank account for this company.')
  const previous = db.prepare('SELECT * FROM activeStatements WHERE entityId=? AND account=? ORDER BY id DESC LIMIT 1')
    .get(entityId,account)
  const reason = text(cmd.reason,'statement reference or reason')
  const insert = db.prepare('INSERT INTO statements(entityId,account,through,ending,reason,created,undoId) VALUES(?,?,?,?,?,?,?)')
  const closed = lock(db,entityId)
  if (type==='undoReconcile') {
    check(previous && previous.id===cmd.statementId,'Undo the latest active statement first.')
    check(previous.through>closed,'Reopen the period before undoing this statement.')
    return insert.run(entityId,account,previous.through,previous.ending,reason,created,previous.id).lastInsertRowid
  }
  const {eventIds} = cmd
  const through = day(cmd.through)
  check(through>closed && through>(previous?.through ?? '') && through<=created.slice(0,10),'Use a later, open statement date through today.')
  const ending = integer(cmd.ending,'statement ending balance',Number.MIN_SAFE_INTEGER)
  check(Array.isArray(eventIds) && new Set(eventIds).size===eventIds.length,'Select each cleared entry once.')
  const line = db.prepare(`SELECT l.debit-l.credit AS amount FROM lines l JOIN events e ON e.id=l.eventId
    WHERE e.entityId=? AND e.postingDate<=? AND l.account=? AND e.id=?
    AND NOT EXISTS(SELECT 1 FROM cleared c JOIN activeStatements s ON s.id=c.statementId
      WHERE c.eventId=e.id AND s.account=l.account)`)
  const id = insert.run(entityId,account,through,ending,reason,created,null).lastInsertRowid
  const add = db.prepare('INSERT INTO cleared VALUES(?,?)')
  let balance = previous?.ending ?? 0
  for (const eventId of eventIds) {
    const row = line.get(entityId,through,account,integer(eventId,'entry'))
    check(row,'Choose uncleared entries for this account through the statement date.')
    balance += row.amount
    add.run(id,eventId)
  }
  check(balance===ending,'Statement difference must be zero. Check the balance and cleared entries.')
  return id
}

export function finance(db,cmd,journal) {
  const {entityId,type} = cmd
  const created = new Date().toISOString()
  if (type==='account') {
    const name = text(cmd.name,'account name')
    check(typeof cmd.kind==='string' && Object.hasOwn(defaults,cmd.kind),'Choose an account type.')
    check(![...Object.values(defaults).flat(),...db.prepare('SELECT name FROM accounts WHERE entityId=?').all(entityId).map(r=>r.name)]
      .some(n=>n.toLowerCase()===name.toLowerCase()),'This account already exists.')
    return db.prepare('INSERT INTO accounts(entityId,name,kind,created) VALUES(?,?,?,?)').run(entityId,name,cmd.kind,created).lastInsertRowid
  }
  if (type==='budget') {
    const account = text(cmd.account,'account')
    check(['income','expense'].includes(kindOf(db,entityId,account)),'Choose an income or expense account.')
    const month = day(text(cmd.month,'month')+'-01').slice(0,7)
    check(month>lock(db,entityId).slice(0,7),'That month is closed.')
    return db.prepare('INSERT INTO budgets(entityId,month,account,amount,created) VALUES(?,?,?,?,?)')
      .run(entityId,month,account,integer(cmd.amount,'budget in cents',0,1000000000000),created).lastInsertRowid
  }
  if (type==='reconcile' || type==='undoReconcile') return reconcile(db,cmd,created)
  if (type==='assetCreate') {
    const code=text(cmd.code,'asset code')
    const name=text(cmd.name,'asset name')
    const category=text(cmd.category ?? '','category',false)
    const serial=text(cmd.serial ?? '','serial',false)
    const location=text(cmd.location ?? '','location',false)
    const department=text(cmd.department ?? '','department',false)
    const notes=text(cmd.notes ?? '','notes',false)
    const acquiredDate=day(cmd.acquiredDate ?? cmd.postingDate ?? created.slice(0,10))
    const cost=integer(cmd.cost,'asset cost in cents',1,100000000000)
    const salvage=integer(cmd.salvage ?? 0,'salvage value in cents',0,cost-1)
    const lifeMonths=integer(cmd.lifeMonths,'useful life in months',1,1200)
    const fundingAccount=text(cmd.fundingAccount ?? 'Cash','funding account')
    const fk=kindOf(db,entityId,fundingAccount)
    check(['bank','equity','liability'].includes(fk) && !protectedAccounts.has(fundingAccount),
      'Choose a bank, liability or equity funding account for this asset.')
    const accts=ensureAssetAccounts(db,entityId,created)
    const acquireEventId=journal(db,{entityId,type:'assetCreate',reason:`Acquire ${code} · ${name}`,itemId:null,orderId:null,billId:null,
      qty:0,amount:cost,party:'',lot:'',project:text(cmd.project ?? '','project',false),department,
      person:text(cmd.person ?? '','person',false)},[[accts.cost,cost,0],[fundingAccount,0,cost]],created,acquiredDate)
    return db.prepare(`INSERT INTO fixedAssets(entityId,code,name,category,serial,location,department,acquiredDate,
      cost,salvage,lifeMonths,method,accumulated,status,fundingAccount,acquireEventId,disposalDate,disposalProceeds,disposalEventId,notes,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'straight_line',0,'active',?,?,'',0,null,?,'',?)`)
      .run(entityId,code,name,category,serial,location,department,acquiredDate,cost,salvage,lifeMonths,fundingAccount,acquireEventId,notes,created).lastInsertRowid
  }
  if (type==='assetDepreciate') {
    const period=day(text(cmd.period,'depreciation month')+'-01').slice(0,7)
    const through=periodEnd(period)
    check(through<=created.slice(0,10),'Depreciation month must end on or before today.')
    check(through>lock(db,entityId),'This period is closed. Choose an open depreciation month.')
    const assetFilter=cmd.assetId!==undefined && cmd.assetId!==null && cmd.assetId!=='' ? integer(cmd.assetId,'asset') : null
    const eligible=db.prepare(`SELECT * FROM fixedAssets f WHERE f.entityId=? AND f.status='active' AND f.acquiredDate<=?
      AND (? IS NULL OR f.id=?) AND NOT EXISTS(SELECT 1 FROM assetDepreciations d WHERE d.assetId=f.id AND d.period=?)
      ORDER BY f.id`).all(entityId,through,assetFilter,assetFilter,period)
    check(eligible.length>0,'No active assets are eligible for depreciation in this period.')
    const accts=ensureAssetAccounts(db,entityId,created)
    let lastId=0
    const addDep=db.prepare('INSERT INTO assetDepreciations(entityId,assetId,period,amount,eventId,operator,created) VALUES(?,?,?,?,?,?,?)')
    const updAsset=db.prepare("UPDATE fixedAssets SET accumulated=?,status=? WHERE id=?")
    for (const a of eligible) {
      const depreciable=a.cost-a.salvage
      const remaining=depreciable-a.accumulated
      const priorRuns=db.prepare('SELECT count(*) AS n FROM assetDepreciations WHERE assetId=?').get(a.id).n
      const monthly=Math.max(1,Number((BigInt(depreciable)+BigInt(a.lifeMonths)/2n)/BigInt(a.lifeMonths)))
      const amount=priorRuns>=a.lifeMonths-1?remaining:Math.min(remaining,monthly)
      const eventId=journal(db,{entityId,type:'assetDepreciate',reason:`Depreciation ${period} · ${a.code}`,itemId:null,orderId:null,billId:null,
        qty:0,amount,party:'',lot:'',project:'',department:a.department,person:text(cmd.person ?? '','person',false)},
        [[accts.expense,amount,0],[accts.accum,0,amount]],created,through)
      lastId=addDep.run(entityId,a.id,period,amount,eventId,'',created).lastInsertRowid
      const nextAccum=a.accumulated+amount
      updAsset.run(nextAccum,nextAccum>=depreciable?'fully_depreciated':'active',a.id)
    }
    return lastId
  }
  if (type==='assetDispose') {
    const assetId=integer(cmd.assetId,'asset')
    const asset=db.prepare('SELECT * FROM fixedAssets WHERE id=? AND entityId=?').get(assetId,entityId)
    check(asset,'Unknown asset for this company.')
    check(asset.status!=='disposed','This asset has already been disposed.')
    const disposalDate=day(cmd.disposalDate ?? cmd.postingDate ?? created.slice(0,10))
    check(disposalDate>=asset.acquiredDate,'Disposal date must be on or after the acquisition date.')
    check(!db.prepare(`SELECT 1 FROM servicePlans p JOIN events e ON e.id=p.id OR e.sourceId=p.id
      WHERE p.assetId=? AND e.postingDate>? LIMIT 1`).get(assetId,disposalDate),
      'This asset has a later maintenance record. Check the disposal date.')
    for (const d of db.prepare('SELECT period FROM assetDepreciations WHERE assetId=?').iterate(assetId)) {
      check(periodEnd(d.period)<=disposalDate,'A depreciation run is dated after this disposal date.')
    }
    const proceeds=integer(cmd.proceeds ?? 0,'proceeds in cents',0,100000000000)
    const proceedsAccount=text(cmd.proceedsAccount ?? 'Cash','proceeds account')
    const reason=text(cmd.reason,'disposal reason')
    if (proceeds>0) check(kindOf(db,entityId,proceedsAccount)==='bank','Choose a bank or cash account for disposal proceeds.')
    const accts=ensureAssetAccounts(db,entityId,created)
    const nbv=asset.cost-asset.accumulated
    const diff=proceeds-nbv
    const entries=[]
    if (proceeds>0) entries.push([proceedsAccount,proceeds,0])
    if (asset.accumulated>0) entries.push([accts.accum,asset.accumulated,0])
    entries.push([accts.cost,0,asset.cost])
    if (diff<0) entries.push([accts.disposal,-diff,0])
    if (diff>0) entries.push([accts.disposal,0,diff])
    const disposalEventId=journal(db,{entityId,type:'assetDispose',reason:`Dispose ${asset.code}: ${reason}`,itemId:null,orderId:null,billId:null,
      qty:0,amount:Math.max(asset.cost,asset.accumulated+proceeds),party:'',lot:'',project:text(cmd.project ?? '','project',false),
      department:asset.department,person:text(cmd.person ?? '','person',false)},entries,created,disposalDate)
    db.prepare("UPDATE fixedAssets SET status='disposed',disposalDate=?,disposalProceeds=?,disposalEventId=? WHERE id=?")
      .run(disposalDate,proceeds,disposalEventId,assetId)
    return assetId
  }
  if (type==='recurringSave') {
    if (cmd.toggle) {
      const id=integer(cmd.id,'recurring template')
      const row=db.prepare('SELECT active FROM recurringTemplates WHERE id=? AND entityId=?').get(id,entityId)
      check(row,'Unknown recurring template for this company.')
      db.prepare("UPDATE recurringTemplates SET active=?,operator='' WHERE id=?").run(row.active?0:1,id)
      return id
    }
    const name=text(cmd.name,'template name')
    const frequency=cmd.frequency
    check(['monthly','quarterly','yearly'].includes(frequency),'Choose monthly, quarterly or yearly.')
    const nextDate=day(cmd.nextDate)
    const endDate=cmd.endDate ? day(cmd.endDate) : ''
    check(!endDate || endDate>=nextDate,'End date must be on or after the next run date.')
    const reason=text(cmd.reason,'reason')
    const cashClass=cmd.cashClass ?? 'review'
    check(typeof cashClass==='string' && Object.hasOwn(cashLabels,cashClass),'Choose a cash flow category.')
    const department=text(cmd.department ?? '','department',false)
    const project=text(cmd.project ?? '','project',false)
    check(Array.isArray(cmd.lines) && cmd.lines.length>=2 && cmd.lines.length<=100,'Use 2 to 100 journal lines.')
    const used=new Set()
    let totalDebit=0,totalCredit=0
    const cleanLines=cmd.lines.map(l=>{
      const acc=text(l?.account,'account')
      const k=kindOf(db,entityId,acc)
      check(k && !protectedAccounts.has(acc),'Choose a manual account for recurring journals.')
      check(!used.has(acc),'Combine amounts for the same account.')
      used.add(acc)
      const d=integer(l.debit ?? 0,'debit in cents',0,1000000000000)
      const c=integer(l.credit ?? 0,'credit in cents',0,1000000000000)
      check(Boolean(d)!==Boolean(c),'Enter a debit or credit on each line.')
      totalDebit+=d; totalCredit+=c
      return d?{account:acc,debit:d}:{account:acc,credit:c}
    })
    check(totalDebit===totalCredit && totalDebit>0,'Recurring journal debits and credits must balance.')
    if (cmd.id!=null) {
      const id=integer(cmd.id,'recurring template')
      check(db.prepare('SELECT id FROM recurringTemplates WHERE id=? AND entityId=?').get(id,entityId),'Unknown recurring template for this company.')
      db.prepare(`UPDATE recurringTemplates SET name=?,frequency=?,nextDate=?,endDate=?,cashClass=?,department=?,project=?,reason=?,lines=?,operator='' WHERE id=?`)
        .run(name,frequency,nextDate,endDate,cashClass,department,project,reason,JSON.stringify(cleanLines),id)
      return id
    }
    return db.prepare(`INSERT INTO recurringTemplates(entityId,name,frequency,nextDate,endDate,cashClass,department,project,reason,lines,active,lastPostedAt,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,?,1,'','',?)`).run(entityId,name,frequency,nextDate,endDate,cashClass,department,project,reason,JSON.stringify(cleanLines),created).lastInsertRowid
  }
  if (type==='recurringRun') {
    const templateId=integer(cmd.templateId,'recurring template')
    const t=db.prepare('SELECT * FROM recurringTemplates WHERE id=? AND entityId=?').get(templateId,entityId)
    check(t,'Unknown recurring template for this company.')
    check(t.active,'Resume this recurring template before posting.')
    const scheduledDate=cmd.postingDate ? day(cmd.postingDate) : t.nextDate
    check(!t.endDate || scheduledDate<=t.endDate,'This template has passed its end date.')
    check(!db.prepare('SELECT 1 FROM recurringRuns WHERE templateId=? AND scheduledDate=?').get(templateId,scheduledDate),
      'This recurring journal has already been posted for that date.')
    const runJournal=(d,ev,en,c)=>journal(d,ev,en,c,scheduledDate)
    const eventId=finance(db,{entityId,type:'journal',postingDate:scheduledDate,reason:`${t.name}: ${t.reason}`,
      department:t.department,project:t.project,cashClass:t.cashClass,lines:JSON.parse(t.lines)},runJournal)
    db.prepare('INSERT INTO recurringRuns(templateId,scheduledDate,eventId,operator,created) VALUES(?,?,?,?,?)')
      .run(templateId,scheduledDate,eventId,'',created)
    const next=nextRecurringDate(scheduledDate,t.frequency)
    const stillActive=!t.endDate || next<=t.endDate ? 1 : 0
    db.prepare('UPDATE recurringTemplates SET nextDate=?,active=?,lastPostedAt=? WHERE id=?').run(next,stillActive,created,templateId)
    return eventId
  }
  const reason = text(cmd.reason,'reason')
  function classify(eventId) {
    const activity=cmd.cashClass
    check(typeof activity==='string' && Object.hasOwn(cashLabels,activity),'Choose a cash flow category.')
    check(cashJournal(db,eventId),'Choose a journal with a cash receipt or payment. Record transfers separately.')
    const previous=db.prepare('SELECT activity FROM cashClasses WHERE eventId=? ORDER BY id DESC LIMIT 1').get(eventId)
    check((previous?.activity ?? 'review')!==activity,'Choose a different cash flow category.')
    return db.prepare('INSERT INTO cashClasses(eventId,activity,reason,created) VALUES(?,?,?,?)')
      .run(eventId,activity,reason,created).lastInsertRowid
  }
  if (type==='classifyCash') {
    const source=db.prepare("SELECT id,postingDate FROM events WHERE entityId=? AND id=? AND type='journal'")
      .get(entityId,integer(cmd.eventId,'journal entry'))
    check(source,'Choose a manual journal in this company.')
    check(source.postingDate>lock(db,entityId),'This period is closed. Reopen it before changing a cash flow category.')
    return classify(source.id)
  }
  if (type==='close' || type==='reopen') {
    const previous = lock(db,entityId)
    const through = type==='close' ? day(cmd.through) : ''
    if (type==='close') {
      check(through>previous && through<created.slice(0,10) && dueDate(through,1).endsWith('-01'),'Choose a completed month end after the current lock.')
      verifyFinance(db)
    } else check(previous,'There is no closed period.')
    return db.prepare('INSERT INTO periods(entityId,through,reason,created) VALUES(?,?,?,?)')
      .run(entityId,through,reason,created).lastInsertRowid
  }
  check(Array.isArray(cmd.lines) && cmd.lines.length>=2 && cmd.lines.length<=100,'Use 2 to 100 journal lines.')
  const used = new Set()
  let amount = 0
  const entries = cmd.lines.map(l=>{
    const name = text(l?.account,'account')
    const kind = kindOf(db,entityId,name)
    check(kind && !protectedAccounts.has(name),'Choose a manual account. Stock and invoice accounts update through their original documents.')
    check(type!=='opening' || !['income','expense'].includes(kind),'Use only balance sheet accounts for opening balances.')
    check(!used.has(name),'Combine amounts for the same account.')
    used.add(name)
    const d = integer(l.debit ?? 0,'debit in cents',0,1000000000000)
    const c = integer(l.credit ?? 0,'credit in cents',0,1000000000000)
    check(Boolean(d)!==Boolean(c),'Enter a debit or credit on each line.')
    amount += d
    return [name,d,c]
  })
  const eventId=journal(db,{entityId,type,reason,itemId:null,orderId:null,billId:null,qty:0,amount,party:'',lot:'',
    project:text(cmd.project ?? '','project',false),department:text(cmd.department ?? '','department',false),
    person:text(cmd.person ?? '','person',false)},entries,created)
  if (cmd.cashClass!==undefined && cmd.cashClass!=='review') classify(eventId)
  return eventId
}
