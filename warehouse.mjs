import { check, integer, text } from './validation.mjs'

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

export function verifyStock(db) {
  const mismatch = db.prepare(`SELECT e.id FROM events e WHERE
    coalesce((SELECT sum(m.value) FROM moves m WHERE m.eventId=e.id),0)
      <> coalesce((SELECT debit-credit FROM lines l WHERE l.eventId=e.id AND l.account='Inventory'),0)
    LIMIT 1`).get()
  const invalid = db.prepare(`SELECT itemId FROM moves GROUP BY itemId,binId,lot,serial,layer
    HAVING sum(qty)<0 OR sum(value)<0 OR (sum(qty)=0 AND sum(value)<>0) LIMIT 1`).get()
  if (mismatch || invalid) throw new Error('Stock valuation or inventory journal check failed.')
}

export function warehouseState(db) {
  return {
    bins: db.prepare('SELECT * FROM bins ORDER BY id').all(),
    moves: db.prepare('SELECT * FROM moves ORDER BY rowid').all(),
    stock: db.prepare(`SELECT itemId,binId,lot,serial,sum(l.qty) AS qty,sum(value) AS value,coalesce(r.qty,0) AS reserved
      FROM layers l LEFT JOIN reservations r USING(itemId,binId,lot,serial)
      GROUP BY itemId,binId,lot,serial ORDER BY itemId,binId,lot,serial`).all()
  }
}

export function location(db, item, cmd, lot, qty) {
  const { id:itemId, entityId } = item
  const bin = cmd.binId === undefined
    ? db.prepare('SELECT id FROM bins WHERE entityId=? ORDER BY id LIMIT 1').get(entityId)
    : db.prepare('SELECT id FROM bins WHERE entityId=? AND id=?').get(entityId,integer(cmd.binId,'bin'))
  check(bin,'Choose a storage bin in this company.')
  const serial = text(cmd.serial ?? '', 'serial number', Boolean(item.serialized))
  check(!serial || item.serialized,'This item does not track serial numbers.')
  check(!serial || qty <= 1,'Record one serial number at a time.')
  return { itemId, binId:bin.id, lot, serial }
}

export function incoming(db, item, at, qty, value) {
  if (at.serial) {
    const prior = db.prepare(`SELECT h.type,h.movement FROM moves m JOIN history h ON h.id=m.eventId
      WHERE m.itemId=? AND m.serial=? AND m.qty<>0 ORDER BY m.eventId DESC LIMIT 1`).get(item.id,at.serial)
    check(!prior || (['count','reverse','return'].includes(prior.type) && prior.movement<0),
      'This serial is already in stock or was sold or issued. Check its original transaction.')
  }
  return { ...at, qty, value, layer:item.costing === 'fifo' ? null : 0 }
}

// Round in integer cents. The last units always take the entire remaining value.
function share(value, qty, total) {
  return Number((BigInt(value)*BigInt(qty)+BigInt(total)/2n)/BigInt(total))
}

export function take(db, at, qty, layer) {
  const rows = db.prepare(`SELECT layer,qty,value FROM layers WHERE itemId=? AND binId=? AND lot=? AND serial=?
    ORDER BY layer`).all(at.itemId,at.binId,at.lot,at.serial)
  const moves = []
  for (const r of rows) {
    if (layer !== undefined && layer !== r.layer) continue
    const n = Math.min(qty,r.qty)
    moves.push({ ...at, layer:r.layer, qty:-n, value:-share(r.value,n,r.qty) })
    qty -= n
    if (!qty) break
  }
  check(!qty,'Insufficient stock in this bin, lot or receipt. Check transfers and earlier issues.')
  return moves
}

export const removed = moves => -moves.reduce((sum,m) => sum+m.value,0)

export function restoreStock(db, source, qty) {
  const original = db.prepare('SELECT * FROM moves WHERE eventId=? ORDER BY layer').all(source.id)
  const moves = []
  let skip = source.returned
  for (const m of original) {
    if (skip >= -m.qty) {
      skip += m.qty
      continue
    }
    const n = Math.min(qty,-m.qty-skip)
    const value = share(-m.value,n+skip,-m.qty) - share(-m.value,skip,-m.qty)
    moves.push({ ...m, qty:n, value })
    skip = 0
    qty -= n
    if (!qty) break
  }
  check(!qty,'Could not trace all units to the original stock movement.')
  return moves
}

export function warehouse(db, cmd, journal) {
  const { type,entityId } = cmd
  if (type === 'bin') {
    return db.prepare('INSERT INTO bins(entityId,warehouse,name) VALUES (?,?,?)')
      .run(entityId,text(cmd.warehouse,'warehouse'),text(cmd.name,'bin')).lastInsertRowid
  }
  const itemId = integer(cmd.itemId,'item')
  const item = db.prepare('SELECT * FROM items WHERE id=? AND entityId=?').get(itemId,entityId)
  check(item,'Unknown item for this company.')
  const reason = text(cmd.reason,'reason')
  const lot = text(cmd.lot ?? '','lot',false)
  const qty = integer(cmd.qty,'quantity',type === 'count' ? 0 : 1,1000000)
  const at = location(db,item,cmd,lot,qty)
  let moves = [], amount = 0
  const entries = []
  if (type === 'transfer') {
    const target = location(db,item,{ binId:integer(cmd.toBinId,'destination'),serial:at.serial },lot,qty)
    check(at.binId !== target.binId,'Choose a different destination.')
    moves = take(db,at,qty)
    amount = removed(moves)
    moves.push(...moves.map(m => ({ ...m, binId:target.binId, qty:-m.qty, value:-m.value })))
  } else {
    const current = db.prepare('SELECT coalesce(sum(qty),0) AS qty FROM moves WHERE itemId=? AND binId=? AND lot=? AND serial=?')
      .get(itemId,at.binId,lot,at.serial).qty
    const change = qty - current
    if (change > 0) moves = [incoming(db,item,at,change,change*item.cost)]
    if (change < 0) moves = take(db,at,-change)
    amount = Math.abs(removed(moves))
    if (change) entries.push(['Inventory',change>0 ? amount : 0,change<0 ? amount : 0],
      ['Stock adjustments',change<0 ? amount : 0,change>0 ? amount : 0])
    else moves = [{ ...at, qty:0, value:0, layer:0 }]
  }
  return journal(db,{ type,entityId,itemId,lot,qty,reason,amount,party:'',orderId:null,billId:null,
    person:text(cmd.person ?? '','person',false),department:'',project:'',moves },entries)
}
