import { check, text, integer } from './validation.mjs'
import { journalShape, cashLabels } from './web/statements.js'

export const financeTypes = ['account','journal','classifyCash','opening','budget','close','reopen','reconcile','undoReconcile']

const defaults = {
  bank:['Cash'],
  asset:['Accounts receivable','Inventory','Shipped not invoiced'],
  liability:['Accounts payable','Received not billed','Sales tax payable'],
  equity:['Opening equity'],
  income:['Sales'],
  expense:['Cost of goods sold','Job costs','Purchase price variance','Stock adjustments']
}
const protectedAccounts = new Set(['Accounts payable','Accounts receivable','Inventory','Shipped not invoiced','Received not billed'])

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
      ...db.prepare('SELECT * FROM accounts ORDER BY id').all().map(({productionRole,jobRole,...a})=>
        (productionRole||jobRole)?{...a,...(productionRole?{productionRole}:{}),...(jobRole?{jobRole}:{}),controlled:true}:a)],
    periods:db.prepare('SELECT * FROM periods ORDER BY id').all(),
    cashClasses:db.prepare('SELECT * FROM cashClasses ORDER BY id').all(),
    budgets:db.prepare('SELECT * FROM budgets ORDER BY id').all(),
    statements:db.prepare('SELECT * FROM statements ORDER BY id').all(),
    cleared:db.prepare('SELECT * FROM cleared ORDER BY statementId,eventId').all()
  }
}

function cashJournal(db,eventId) {
  const lines=db.prepare(`SELECT l.*,l.account='Cash' OR a.kind='bank' AS bank FROM lines l
    JOIN events e ON e.id=l.eventId LEFT JOIN accounts a ON a.entityId=e.entityId AND a.name=l.account COLLATE BINARY
    WHERE l.eventId=?`).all(eventId)
  return journalShape(lines,l=>l.bank)==='simple'
}

export function verifyFinance(db,version=11) {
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

function kindOf(db,id,name) {
  return Object.keys(defaults).find(k=>defaults[k].includes(name)) ??
    db.prepare("SELECT kind FROM accounts WHERE entityId=? AND name=? COLLATE BINARY AND productionRole='' AND jobRole=''").get(id,name)?.kind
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
