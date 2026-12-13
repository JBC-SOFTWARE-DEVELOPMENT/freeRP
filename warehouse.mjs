import { check, integer, text } from './validation.mjs'
import { closedThrough, day } from './finance.mjs'

export const warehouseTypes = [
  'bin', 'transfer', 'count', 'stockHold', 'scrap', 'lotMeta',
  'cycleCountCreate', 'cycleCountEnter', 'cycleCountPost', 'cycleCountCancel'
]

const validBinKinds = ['receiving', 'storage', 'picking', 'quarantine']

export function initWarehouse(db) {
  db.exec(`
    ALTER TABLE items ADD COLUMN costing TEXT NOT NULL DEFAULT 'standard';
    ALTER TABLE items ADD COLUMN serialized INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE items ADD COLUMN barcode TEXT NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX itemCodes ON items(entityId,barcode) WHERE barcode <> '';
    CREATE TABLE bins(id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      warehouse TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL COLLATE NOCASE, UNIQUE(entityId,warehouse,name)) STRICT;
    INSERT INTO bins(entityId,warehouse,name) SELECT id,'Main','General' FROM entities ORDER BY id;
    CREATE TRIGGER defaultBin AFTER INSERT ON entities BEGIN
      INSERT INTO bins(entityId,warehouse,name) VALUES(new.id,'Main','General');
    END;
    CREATE TABLE moves(eventId INTEGER NOT NULL REFERENCES events, itemId INTEGER NOT NULL REFERENCES items,
      binId INTEGER NOT NULL REFERENCES bins, lot TEXT NOT NULL, serial TEXT NOT NULL,
      layer INTEGER NOT NULL, qty INTEGER NOT NULL, value INTEGER NOT NULL,
      PRIMARY KEY(eventId,binId,layer)) STRICT;
    CREATE INDEX binStock ON moves(itemId,binId,lot,serial,layer);
    INSERT INTO moves SELECT h.id,h.itemId,b.id,h.lot,'',0,h.movement,h.movement*i.cost
      FROM history h JOIN items i ON i.id=h.itemId JOIN bins b ON b.entityId=h.entityId
      WHERE h.movement<>0 ORDER BY h.id;
    DROP VIEW lots;
    DROP VIEW history;
    CREATE VIEW history AS SELECT e.*,
      coalesce((SELECT sum(m.qty) FROM moves m WHERE m.eventId=e.id),0) AS movement,
      EXISTS(SELECT 1 FROM events r WHERE r.sourceId=e.id AND r.type='reverse') AS reversed,
      coalesce((SELECT sum(r.qty) FROM events r WHERE r.sourceId=e.id AND r.type='return'),0) AS returned
      FROM events e;
    CREATE VIEW lots AS SELECT itemId,lot,sum(qty) AS qty FROM moves GROUP BY itemId,lot;
    CREATE VIEW layers AS SELECT itemId,binId,lot,serial,layer,sum(qty) AS qty,sum(value) AS value
      FROM moves GROUP BY itemId,binId,lot,serial,layer HAVING sum(qty)>0;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=4`)
  verifyStock(db)
}

export function initWarehouseV2(db) {
  db.exec(`
    ALTER TABLE bins ADD COLUMN zone TEXT NOT NULL DEFAULT '';
    ALTER TABLE bins ADD COLUMN kind TEXT NOT NULL DEFAULT 'storage' CHECK(kind IN ('receiving','storage','picking','quarantine'));
    CREATE TABLE stockHolds (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      itemId INTEGER NOT NULL REFERENCES items, binId INTEGER NOT NULL REFERENCES bins,
      lot TEXT NOT NULL, serial TEXT NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('hold','release')),
      qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 1000000),
      code TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL,
      operator TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
    ) STRICT;
    CREATE VIEW stockHeld AS SELECT itemId,binId,lot,serial,
      sum(CASE WHEN action='hold' THEN qty ELSE -qty END) AS qty
      FROM stockHolds GROUP BY itemId,binId,lot,serial HAVING sum(CASE WHEN action='hold' THEN qty ELSE -qty END)>0;
    CREATE TABLE lotMeta (
      entityId INTEGER NOT NULL REFERENCES entities,
      itemId INTEGER NOT NULL REFERENCES items,
      lot TEXT NOT NULL,
      expiryDate TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      operator TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL,
      PRIMARY KEY(entityId,itemId,lot)
    ) STRICT;
    CREATE TABLE cycleCounts (
      id INTEGER PRIMARY KEY, entityId INTEGER NOT NULL REFERENCES entities,
      name TEXT NOT NULL, warehouse TEXT NOT NULL DEFAULT '', binId INTEGER REFERENCES bins,
      blind INTEGER NOT NULL DEFAULT 0 CHECK(blind IN (0,1)),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','counted','posted','cancelled')),
      assignee TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '', operator TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL, completedAt TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE cycleCountLines (
      id INTEGER PRIMARY KEY, countId INTEGER NOT NULL REFERENCES cycleCounts,
      itemId INTEGER NOT NULL REFERENCES items, binId INTEGER NOT NULL REFERENCES bins,
      lot TEXT NOT NULL, serial TEXT NOT NULL,
      systemQty INTEGER NOT NULL CHECK(systemQty >= 0),
      countedQty INTEGER CHECK(countedQty IS NULL OR countedQty >= 0),
      variance INTEGER NOT NULL DEFAULT 0,
      eventId INTEGER REFERENCES events,
      UNIQUE(countId,itemId,binId,lot,serial)
    ) STRICT;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=16;
  `)
}

export function verifyStock(db) {
  const mismatch = db.prepare(`SELECT e.id FROM events e WHERE
    coalesce((SELECT sum(m.value) FROM moves m WHERE m.eventId=e.id),0)
      <> coalesce((SELECT debit-credit FROM lines l WHERE l.eventId=e.id AND l.account='Inventory'),0)
    LIMIT 1`).get()
  const invalid = db.prepare(`SELECT itemId FROM moves GROUP BY itemId,binId,lot,serial,layer
    HAVING sum(qty)<0 OR sum(value)<0 OR (sum(qty)=0 AND sum(value)<>0) LIMIT 1`).get()
  if (mismatch || invalid) throw new Error('Stock valuation or inventory journal check failed.')
}

export function verifyWarehouse(db, version = 16) {
  verifyStock(db)
  if (version < 16) return

  const badBin = db.prepare(`SELECT id FROM bins WHERE kind NOT IN ('receiving','storage','picking','quarantine') LIMIT 1`).get()
  if (badBin) throw new Error('Storage bin type is invalid.')

  const heldMap = new Map()
  for (const h of db.prepare(`SELECT h.*, i.entityId AS itemEntity, b.entityId AS binEntity FROM stockHolds h
    LEFT JOIN items i ON i.id=h.itemId LEFT JOIN bins b ON b.id=h.binId ORDER BY h.itemId,h.binId,h.lot,h.serial,h.id`).iterate()) {
    if (h.itemEntity !== h.entityId || h.binEntity !== h.entityId) throw new Error('Stock hold company reference is invalid.')
    const k = JSON.stringify([h.itemId, h.binId, h.lot, h.serial])
    const prev = heldMap.get(k) ?? 0
    const next = h.action === 'hold' ? prev + h.qty : prev - h.qty
    if (next < 0) throw new Error('Stock hold release exceeds held quantity.')
    heldMap.set(k, next)
  }
  const overHeld = db.prepare(`SELECT h.itemId FROM stockHeld h WHERE h.qty > (
    coalesce((SELECT sum(m.qty) FROM moves m WHERE m.itemId=h.itemId AND m.binId=h.binId AND m.lot=h.lot AND m.serial=h.serial),0) -
    coalesce((SELECT r.qty FROM reservations r WHERE r.itemId=h.itemId AND r.binId=h.binId AND r.lot=h.lot AND r.serial=h.serial),0)
  ) LIMIT 1`).get()
  if (overHeld) throw new Error('Held stock exceeds unreserved on-hand balance.')

  for (const l of db.prepare(`SELECT m.*, i.entityId AS itemEntity FROM lotMeta m
    LEFT JOIN items i ON i.id=m.itemId`).iterate()) {
    if (l.itemEntity !== l.entityId) throw new Error('Lot metadata company reference is invalid.')
    if (l.expiryDate) day(l.expiryDate)
  }

  for (const c of db.prepare('SELECT * FROM cycleCounts').all()) {
    if (c.binId != null && db.prepare('SELECT entityId FROM bins WHERE id=?').get(c.binId)?.entityId !== c.entityId) {
      throw new Error('Cycle count bin does not belong to its company.')
    }
    const lines = db.prepare('SELECT * FROM cycleCountLines WHERE countId=?').all(c.id)
    if (!lines.length) throw new Error('Cycle count sheet has no lines.')
    for (const l of lines) {
      if (l.countedQty !== null && l.variance !== l.countedQty - l.systemQty) {
        throw new Error('Cycle count line variance does not match counted quantity.')
      }
      if (l.eventId != null) {
        const e = db.prepare('SELECT * FROM events WHERE id=?').get(l.eventId)
        if (!e || e.entityId !== c.entityId || e.type !== 'count' || e.itemId !== l.itemId || e.lot !== l.lot) {
          throw new Error('Cycle count adjustment link is inconsistent.')
        }
      }
    }
    if (c.status === 'posted' && lines.some(l => l.countedQty === null)) {
      throw new Error('Posted cycle count is missing counted quantities.')
    }
  }
}

export function heldQty(db, at) {
  return db.prepare('SELECT qty FROM stockHeld WHERE itemId=? AND binId=? AND lot=? AND serial=?')
    .get(at.itemId, at.binId, at.lot, at.serial)?.qty ?? 0
}

export function checkUnheld(db, itemId) {
  check(!db.prepare(`SELECT 1 FROM reservations r WHERE itemId=? AND r.qty > (
    coalesce((SELECT sum(m.qty) FROM moves m WHERE m.itemId=r.itemId AND m.binId=r.binId AND m.lot=r.lot AND m.serial=r.serial),0) -
    coalesce((SELECT h.qty FROM stockHeld h WHERE h.itemId=r.itemId AND h.binId=r.binId AND h.lot=r.lot AND h.serial=r.serial),0)
  ) LIMIT 1`).get(itemId), 'Stock is unavailable or on quarantine hold. Release the hold first.')
}

export function warehouseState(db) {
  return {
    bins: db.prepare('SELECT * FROM bins ORDER BY id').all(),
    moves: db.prepare('SELECT * FROM moves ORDER BY rowid').all(),
    stock: db.prepare(`SELECT itemId,binId,lot,serial,sum(l.qty) AS qty,sum(value) AS value,
      coalesce(r.qty,0) AS reserved, coalesce(h.qty,0) AS held
      FROM layers l LEFT JOIN reservations r USING(itemId,binId,lot,serial)
      LEFT JOIN stockHeld h USING(itemId,binId,lot,serial)
      GROUP BY itemId,binId,lot,serial ORDER BY itemId,binId,lot,serial`).all(),
    stockHolds: db.prepare('SELECT * FROM stockHolds ORDER BY id').all(),
    lotMeta: db.prepare('SELECT * FROM lotMeta ORDER BY entityId,itemId,lot').all(),
    cycleCounts: db.prepare('SELECT * FROM cycleCounts ORDER BY id').all(),
    cycleCountLines: db.prepare('SELECT * FROM cycleCountLines ORDER BY id').all()
  }
}

export function location(db, item, cmd, lot, qty) {
  const { id: itemId, entityId } = item
  const bin = cmd.binId === undefined
    ? db.prepare('SELECT id FROM bins WHERE entityId=? ORDER BY id LIMIT 1').get(entityId)
    : db.prepare('SELECT id FROM bins WHERE entityId=? AND id=?').get(entityId, integer(cmd.binId, 'bin'))
  check(bin, 'Choose a storage bin in this company.')
  const serial = text(cmd.serial ?? '', 'serial number', Boolean(item.serialized))
  check(!serial || item.serialized, 'This item does not track serial numbers.')
  check(!serial || qty <= 1, 'Record one serial number at a time.')
  return { itemId, binId: bin.id, lot, serial }
}

export function incoming(db, item, at, qty, value) {
  if (at.serial) {
    const prior = db.prepare(`SELECT h.type,h.movement FROM moves m JOIN history h ON h.id=m.eventId
      WHERE m.itemId=? AND m.serial=? AND m.qty<>0 ORDER BY m.eventId DESC LIMIT 1`).get(item.id, at.serial)
    check(!prior || (['count', 'reverse', 'return'].includes(prior.type) && prior.movement < 0),
      'This serial is already in stock or was sold or issued. Check its original transaction.')
  }
  return { ...at, qty, value, layer: item.costing === 'fifo' ? null : 0 }
}

// Round in integer cents. The last units always take the entire remaining value.
function share(value, qty, total) {
  return Number((BigInt(value) * BigInt(qty) + BigInt(total) / 2n) / BigInt(total))
}

function slotOnHand(db, at) {
  return db.prepare('SELECT coalesce(sum(qty),0) AS qty FROM moves WHERE itemId=? AND binId=? AND lot=? AND serial=?')
    .get(at.itemId, at.binId, at.lot, at.serial).qty
}

export function take(db, at, qty, layer) {
  const held = heldQty(db, at)
  if (held > 0) {
    const onHand = slotOnHand(db, at)
    check(onHand - qty >= held, 'Part of this stock is on quarantine hold. Release the hold first.')
  }
  const rows = db.prepare(`SELECT layer,qty,value FROM layers WHERE itemId=? AND binId=? AND lot=? AND serial=?
    ORDER BY layer`).all(at.itemId, at.binId, at.lot, at.serial)
  const moves = []
  for (const r of rows) {
    if (layer !== undefined && layer !== r.layer) continue
    const n = Math.min(qty, r.qty)
    moves.push({ ...at, layer: r.layer, qty: -n, value: -share(r.value, n, r.qty) })
    qty -= n
    if (!qty) break
  }
  check(!qty, 'Insufficient stock in this bin, lot or receipt. Check transfers and earlier issues.')
  return moves
}

export const removed = moves => -moves.reduce((sum, m) => sum + m.value, 0)

export function restoreStock(db, source, qty) {
  const original = db.prepare('SELECT * FROM moves WHERE eventId=? ORDER BY layer').all(source.id)
  const moves = []
  let skip = source.returned
  for (const m of original) {
    if (skip >= -m.qty) {
      skip += m.qty
      continue
    }
    const n = Math.min(qty, -m.qty - skip)
    const value = share(-m.value, n + skip, -m.qty) - share(-m.value, skip, -m.qty)
    moves.push({ ...m, qty: n, value })
    skip = 0
    qty -= n
    if (!qty) break
  }
  check(!qty, 'Could not trace all units to the original stock movement.')
  return moves
}

function postCountAdjustment(db, item, at, qty, reason, person, journal) {
  const current = slotOnHand(db, at)
  const change = qty - current
  let moves = [], entries = []
  if (change > 0) moves = [incoming(db, item, at, change, change * item.cost)]
  if (change < 0) moves = take(db, at, -change)
  const amount = Math.abs(removed(moves))
  if (change) entries.push(['Inventory', change > 0 ? amount : 0, change < 0 ? amount : 0],
    ['Stock adjustments', change < 0 ? amount : 0, change > 0 ? amount : 0])
  else moves = [{ ...at, qty: 0, value: 0, layer: 0 }]
  return journal(db, {
    type: 'count', entityId: item.entityId, itemId: item.id, lot: at.lot, qty, reason, amount,
    party: '', orderId: null, billId: null, person, department: '', project: '', moves
  }, entries)
}

export function warehouse(db, cmd, journal) {
  const { type, entityId } = cmd
  const created = new Date().toISOString()

  if (type === 'bin') {
    const wh = text(cmd.warehouse, 'warehouse')
    const name = text(cmd.name, 'bin')
    const zone = text(cmd.zone ?? '', 'zone', false)
    const kind = cmd.kind ?? 'storage'
    check(validBinKinds.includes(kind), 'Choose receiving, storage, picking or quarantine.')
    if (cmd.binId != null) {
      const binId = integer(cmd.binId, 'bin')
      check(db.prepare('SELECT id FROM bins WHERE entityId=? AND id=?').get(entityId, binId), 'Unknown bin for this company.')
      db.prepare('UPDATE bins SET warehouse=?,name=?,zone=?,kind=? WHERE id=?').run(wh, name, zone, kind, binId)
      return binId
    }
    return db.prepare('INSERT INTO bins(entityId,warehouse,name,zone,kind) VALUES (?,?,?,?,?)')
      .run(entityId, wh, name, zone, kind).lastInsertRowid
  }

  if (type === 'lotMeta') {
    const itemId = integer(cmd.itemId, 'item')
    check(db.prepare('SELECT id FROM items WHERE id=? AND entityId=?').get(itemId, entityId), 'Unknown item for this company.')
    const lot = text(cmd.lot, 'lot number')
    const expiryDate = cmd.expiryDate ? day(cmd.expiryDate) : ''
    const notes = text(cmd.notes ?? '', 'lot notes', false)
    db.prepare(`INSERT INTO lotMeta(entityId,itemId,lot,expiryDate,notes,operator,updated) VALUES(?,?,?,?,?,'',?)
      ON CONFLICT(entityId,itemId,lot) DO UPDATE SET expiryDate=excluded.expiryDate, notes=excluded.notes, operator='', updated=excluded.updated`)
      .run(entityId, itemId, lot, expiryDate, notes, created)
    return db.prepare('SELECT rowid FROM lotMeta WHERE entityId=? AND itemId=? AND lot=?').get(entityId, itemId, lot).rowid
  }

  if (type === 'cycleCountCreate') {
    const wh = text(cmd.warehouse ?? '', 'warehouse', false)
    const binId = cmd.binId !== undefined && cmd.binId !== null && cmd.binId !== '' ? integer(cmd.binId, 'bin') : null
    if (binId !== null) check(db.prepare('SELECT id FROM bins WHERE entityId=? AND id=?').get(entityId, binId), 'Choose a bin in this company.')
    const rows = db.prepare(`SELECT l.itemId,l.binId,l.lot,l.serial,sum(l.qty) AS qty FROM layers l
      JOIN bins b ON b.id=l.binId JOIN items i ON i.id=l.itemId
      WHERE b.entityId=? AND (? IS NULL OR l.binId=?) AND (?='' OR b.warehouse=? COLLATE NOCASE)
      GROUP BY l.itemId,l.binId,l.lot,l.serial HAVING sum(l.qty)>0 ORDER BY b.warehouse,b.name,i.sku,l.lot,l.serial`)
      .all(entityId, binId, binId, wh, wh)
    check(rows.length > 0, 'No stocked locations match this cycle count.')
    const nextNum = (db.prepare('SELECT coalesce(max(id),0)+1 AS n FROM cycleCounts').get().n)
    const name = text(cmd.name ?? '', 'count sheet name', false) || ('CC-' + String(nextNum).padStart(4, '0'))
    const blind = cmd.blind ? 1 : 0
    const countId = db.prepare(`INSERT INTO cycleCounts(entityId,name,warehouse,binId,blind,status,assignee,notes,reason,operator,created,completedAt)
      VALUES(?,?,?,?,?,'open',?,?,'','',?,'')`).run(entityId, name, wh, binId, blind,
      text(cmd.assignee ?? '', 'assignee', false), text(cmd.notes ?? '', 'notes', false), created).lastInsertRowid
    const addLine = db.prepare('INSERT INTO cycleCountLines(countId,itemId,binId,lot,serial,systemQty,countedQty,variance,eventId) VALUES(?,?,?,?,?,?,null,0,null)')
    for (const r of rows) addLine.run(countId, r.itemId, r.binId, r.lot, r.serial, r.qty)
    return countId
  }

  if (type === 'cycleCountEnter') {
    const countId = integer(cmd.countId, 'cycle count')
    const sheet = db.prepare('SELECT * FROM cycleCounts WHERE id=? AND entityId=?').get(countId, entityId)
    check(sheet, 'Unknown cycle count for this company.')
    check(sheet.status === 'open' || sheet.status === 'counted', 'This cycle count can no longer be edited.')
    check(Array.isArray(cmd.lines) && cmd.lines.length > 0, 'Enter at least one counted quantity.')
    const updateLine = db.prepare('UPDATE cycleCountLines SET countedQty=?,variance=? WHERE id=?')
    const seen = new Set()
    for (const entry of cmd.lines) {
      const lineId = integer(entry?.lineId, 'count line')
      check(!seen.has(lineId), 'List each count line once.')
      seen.add(lineId)
      const line = db.prepare('SELECT * FROM cycleCountLines WHERE id=? AND countId=?').get(lineId, countId)
      check(line, 'Line does not belong to this cycle count.')
      const counted = integer(entry.countedQty, 'counted quantity', 0, 1000000)
      updateLine.run(counted, counted - line.systemQty, lineId)
    }
    const incomplete = db.prepare('SELECT 1 FROM cycleCountLines WHERE countId=? AND countedQty IS NULL LIMIT 1').get(countId)
    db.prepare('UPDATE cycleCounts SET status=? WHERE id=?').run(incomplete ? 'open' : 'counted', countId)
    return countId
  }

  if (type === 'cycleCountPost') {
    const countId = integer(cmd.countId, 'cycle count')
    const sheet = db.prepare('SELECT * FROM cycleCounts WHERE id=? AND entityId=?').get(countId, entityId)
    check(sheet, 'Unknown cycle count for this company.')
    check(sheet.status === 'counted', 'Enter counted quantities for every line before posting.')
    const reason = text(cmd.reason, 'reason')
    const postDay = day(cmd.postingDate ?? created.slice(0, 10))
    check(postDay <= created.slice(0, 10), 'Choose today or an earlier date.')
    check(postDay > closedThrough(db, entityId), 'This period is closed. Use an open posting date.')
    const person = text(cmd.person ?? '', 'person', false)
    const lines = db.prepare('SELECT * FROM cycleCountLines WHERE countId=? ORDER BY id').all(countId)
    const setEv = db.prepare('UPDATE cycleCountLines SET eventId=? WHERE id=?')
    for (const line of lines) {
      const at = { itemId: line.itemId, binId: line.binId, lot: line.lot, serial: line.serial }
      const current = slotOnHand(db, at)
      if (line.countedQty !== current) {
        const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(line.itemId, entityId)
        const eventId = postCountAdjustment(db, item, at, line.countedQty, `${sheet.name}: ${reason}`, person, journal)
        setEv.run(eventId, line.id)
      }
    }
    db.prepare("UPDATE cycleCounts SET status='posted',reason=?,completedAt=? WHERE id=?").run(reason, created, countId)
    return countId
  }

  if (type === 'cycleCountCancel') {
    const countId = integer(cmd.countId, 'cycle count')
    const sheet = db.prepare('SELECT * FROM cycleCounts WHERE id=? AND entityId=?').get(countId, entityId)
    check(sheet, 'Unknown cycle count for this company.')
    check(sheet.status === 'open' || sheet.status === 'counted', 'Only open or counted sheets can be cancelled.')
    const reason = text(cmd.reason, 'cancellation reason')
    db.prepare("UPDATE cycleCounts SET status='cancelled',reason=?,completedAt=? WHERE id=?").run(reason, created, countId)
    return countId
  }

  const itemId = integer(cmd.itemId, 'item')
  const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(itemId, entityId)
  check(item, 'Unknown item for this company.')
  const reason = text(cmd.reason, 'reason')
  const lot = text(cmd.lot ?? '', 'lot', false)
  const qty = integer(cmd.qty, 'quantity', type === 'count' ? 0 : 1, 1000000)
  const at = location(db, item, cmd, lot, qty)

  if (type === 'stockHold') {
    const action = cmd.action
    check(action === 'hold' || action === 'release', 'Choose hold or release.')
    const onHand = slotOnHand(db, at)
    const res = db.prepare('SELECT qty FROM reservations WHERE itemId=? AND binId=? AND lot=? AND serial=?')
      .get(itemId, at.binId, lot, at.serial)?.qty ?? 0
    const curHeld = heldQty(db, at)
    if (action === 'hold') {
      check(qty <= onHand - res - curHeld, 'Hold quantity exceeds available unreserved stock in this location.')
    } else {
      check(qty <= curHeld, 'Release quantity exceeds currently held stock in this location.')
    }
    return db.prepare(`INSERT INTO stockHolds(entityId,itemId,binId,lot,serial,action,qty,code,reason,operator,created)
      VALUES(?,?,?,?,?,?,?,?,?,'',?)`).run(entityId, itemId, at.binId, lot, at.serial, action, qty,
      text(cmd.code ?? '', 'hold code', false), reason, created).lastInsertRowid
  }

  const person = text(cmd.person ?? '', 'person', false)
  if (type === 'count') {
    return postCountAdjustment(db, item, at, qty, reason, person, journal)
  }

  let moves = [], amount = 0
  const entries = []
  let fullReason = reason
  if (type === 'transfer') {
    const target = location(db, item, { binId: integer(cmd.toBinId, 'destination'), serial: at.serial }, lot, qty)
    check(at.binId !== target.binId, 'Choose a different destination.')
    moves = take(db, at, qty)
    amount = removed(moves)
    moves.push(...moves.map(m => ({ ...m, binId: target.binId, qty: -m.qty, value: -m.value })))
  } else {
    // scrap
    const code = text(cmd.code ?? '', 'scrap code', false)
    fullReason = code ? `${code}: ${reason}` : reason
    moves = take(db, at, qty)
    amount = removed(moves)
    entries.push(['Stock adjustments', amount, 0], ['Inventory', 0, amount])
  }
  return journal(db, {
    type, entityId, itemId, lot, qty, reason: fullReason, amount, party: '', orderId: null, billId: null,
    person, department: '', project: '', moves
  }, entries)
}
