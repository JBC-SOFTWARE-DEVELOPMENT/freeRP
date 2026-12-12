export function init(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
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
    CREATE VIEW IF NOT EXISTS lots AS
      SELECT itemId, lot, sum(CASE WHEN type IN ('sale','issue') THEN -qty ELSE qty END) AS qty
      FROM events WHERE type IN ('item','receive','sale','issue')
      GROUP BY itemId, lot;
  `)
}

export function state(db) {
  const items = db.prepare(`
    SELECT i.*, coalesce((SELECT sum(qty) FROM lots WHERE itemId = i.id), 0) AS qty,
      coalesce(sum(o.qty - o.received), 0) AS onOrder
    FROM items i LEFT JOIN orders o ON o.itemId = i.id
    GROUP BY i.id ORDER BY i.id
  `).all()
  for (const item of items) {
    const available = item.qty + item.onOrder
    item.suggested = available < item.min ? Math.ceil((item.target - available) / item.pack) * item.pack : 0
  }
  const bills = db.prepare('SELECT * FROM bills ORDER BY id').all()
  for (const bill of bills) bill.paid = Boolean(bill.paid)
  return {
    entities: db.prepare('SELECT * FROM entities ORDER BY id').all(),
    lots: db.prepare('SELECT * FROM lots WHERE qty > 0 ORDER BY itemId, lot').all(),
    items, orders: db.prepare('SELECT * FROM orders ORDER BY id').all(), bills,
    events: db.prepare('SELECT * FROM events ORDER BY id').all(),
    lines: db.prepare('SELECT * FROM lines ORDER BY rowid').all()
  }
}

function check(valid, message) {
  if (!valid) throw Object.assign(new Error(message), { status: 400 })
}

function text(value, field, required = true) {
  check(typeof value === 'string' && value.length <= 120 && !/[\x00-\x1f\x7f]/u.test(value),
    `Use up to 120 characters on one line for ${field}.`)
  check(!required || value.trim(), `Enter a value for ${field}.`)
  return value.trim()
}

function integer(value, field, min = 1, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(value) && value >= min && value <= max,
    `Use a whole number between ${min} and ${max} for ${field}.`)
  return value
}

export function post(db, command) {
  const nested = db.isTransaction
  db.exec(nested ? 'SAVEPOINT posting' : 'BEGIN IMMEDIATE')
  try {
    const id = record(db, command)
    db.exec(nested ? 'RELEASE posting' : 'COMMIT')
    return id
  } catch (error) {
    db.exec(nested ? 'ROLLBACK TO posting; RELEASE posting' : 'ROLLBACK')
    if (error.errcode === 2067) check(false, command.type === 'entity'
      ? 'That company already exists.' : 'This SKU already exists in that company.')
    throw error
  }
}

function record(db, cmd) {
  check(cmd && typeof cmd === 'object' && !Array.isArray(cmd), 'Expected a transaction.')
  const { type, entityId, person = '', department = '', project = '' } = cmd
  if (type === 'entity') {
    return db.prepare('INSERT INTO entities(name) VALUES (?)').run(text(cmd.name, 'company')).lastInsertRowid
  }
  check(db.prepare('SELECT id FROM entities WHERE id = ?').get(integer(entityId, 'company')), 'Unknown company.')
  const created = new Date().toISOString()
  const lot = text(cmd.lot === undefined ? '' : cmd.lot, 'lot', false)
  check(!lot || ['receive', 'sale', 'issue'].includes(type), 'This transaction does not use a lot.')
  let itemId, qty, amount, party = '', orderId = null, billId = null
  const entries = []
  const pair = (debit, credit, cents) => {
    if (cents) entries.push([debit, cents, 0], [credit, 0, cents])
  }
  if (type !== 'pay') qty = integer(cmd.qty, 'quantity', type === 'item' ? 0 : 1, 1000000)
  if (type === 'item') {
    const min = integer(cmd.min, 'minimum', 0, 1000000)
    const target = integer(cmd.target, 'target', min, 1000000)
    const pack = integer(cmd.pack, 'pack size', 1, 1000000)
    check(Math.ceil(target / pack) * pack <= 1000000, 'Target rounded to a full pack exceeds 1,000,000 units.')
    const cost = integer(cmd.cost, 'cost in cents', 1, 1000000000)
    const price = integer(cmd.price, 'price in cents', 1, 1000000000)
    itemId = db.prepare(`INSERT INTO items(entityId,sku,name,supplier,min,target,pack,cost,price)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(entityId, text(cmd.sku, 'SKU'), text(cmd.name, 'item name'),
      text(cmd.supplier, 'supplier'), min, target, pack, cost, price).lastInsertRowid
    amount = qty * cost
    pair('Inventory', 'Opening equity', amount)
  } else if (['order', 'sale', 'issue'].includes(type)) {
    itemId = integer(cmd.itemId, 'item')
    const item = db.prepare('SELECT * FROM items WHERE id = ? AND entityId = ?').get(itemId, entityId)
    check(item, 'Unknown item for this company.')
    amount = qty * item.cost
    if (type === 'order') {
      party = item.supplier
      orderId = db.prepare('INSERT INTO orders(entityId,itemId,qty,cost,created) VALUES (?,?,?,?,?)')
        .run(entityId, itemId, qty, item.cost, created).lastInsertRowid
    } else {
      const stock = db.prepare('SELECT qty FROM lots WHERE itemId = ? AND lot = ?').get(itemId, lot)
      check(stock && qty <= stock.qty, 'Insufficient stock in that lot.')
      if (type === 'sale') {
        party = text(cmd.party, 'customer')
        amount = qty * item.price
        pair('Cash', 'Sales', amount)
        pair('Cost of goods sold', 'Inventory', qty * item.cost)
      } else {
        pair('Job costs', 'Inventory', amount)
      }
    }
  } else {
    check(['receive', 'bill', 'pay'].includes(type), 'Unknown transaction type.')
    if (type === 'pay') {
      billId = integer(cmd.billId, 'bill')
      const bill = db.prepare('SELECT * FROM bills WHERE id = ? AND entityId = ?').get(billId, entityId)
      check(bill, 'Unknown bill for this company.')
      check(!bill.paid, 'This bill was already paid.')
      orderId = bill.orderId
      qty = bill.qty
    } else {
      orderId = integer(cmd.orderId, 'order')
    }
    const order = db.prepare(`SELECT o.*, i.supplier FROM orders o JOIN items i ON i.id = o.itemId
      WHERE o.id = ? AND o.entityId = ?`).get(orderId, entityId)
    check(order, 'Unknown order for this company.')
    itemId = order.itemId
    party = order.supplier
    amount = qty * order.cost
    if (type === 'receive') {
      check(qty <= order.qty - order.received, 'Quantity exceeds the remaining units on this order.')
      db.prepare('UPDATE orders SET received = received + ? WHERE id = ?').run(qty, orderId)
      pair('Inventory', 'Received not billed', amount)
    } else if (type === 'bill') {
      const ref = text(cmd.ref, 'invoice reference')
      check(cmd.cost === order.cost, 'Unit cost does not match the purchase order.')
      check(!db.prepare(`SELECT b.id FROM bills b JOIN orders o ON o.id = b.orderId JOIN items i ON i.id = o.itemId
        WHERE b.entityId = ? AND i.supplier = ? COLLATE NOCASE AND b.ref = ?`).get(entityId, party, ref),
        'That invoice reference already exists for this supplier.')
      const { billed } = db.prepare('SELECT coalesce(sum(qty),0) AS billed FROM bills WHERE orderId = ?').get(orderId)
      check(qty <= order.received - billed, 'Quantity exceeds the units received and still unbilled.')
      billId = db.prepare('INSERT INTO bills(entityId,orderId,ref,qty,cost,created) VALUES (?,?,?,?,?,?)')
        .run(entityId, orderId, ref, qty, order.cost, created).lastInsertRowid
      pair('Received not billed', 'Accounts payable', amount)
    } else {
      db.prepare('UPDATE bills SET paid = 1 WHERE id = ?').run(billId)
      pair('Accounts payable', 'Cash', amount)
    }
  }
  const eventId = db.prepare(`INSERT INTO events(entityId,type,itemId,orderId,billId,qty,amount,party,person,department,project,lot,created)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(entityId, type, itemId, orderId, billId, qty, amount, party,
    text(person, 'person', false), text(department, 'department', false), text(project, 'project', type === 'issue'), lot, created).lastInsertRowid
  const insert = db.prepare('INSERT INTO lines(eventId,account,debit,credit) VALUES (?,?,?,?)')
  for (const entry of entries) insert.run(eventId, ...entry)
  check(db.prepare(`SELECT (SELECT sum(amount) FROM events) <= ? AND
    (SELECT coalesce(sum(debit),0) FROM lines) <= ? AS valid`).get(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER).valid,
    'This transaction would exceed the exact integer range for totals.')
  if (type === 'item') return itemId
  if (type === 'order') return orderId
  if (type === 'bill') return billId
  return eventId
}
