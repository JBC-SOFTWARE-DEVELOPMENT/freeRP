import { post } from './ledger.mjs'

export function seed(db) {
  const entityId = post(db, { type: 'entity', name: 'Atlas Supply' })
  const add = command => post(db, { entityId, ...command })
  const north = 'Northline Parts', apex = 'Apex Industrial', summit = 'Summit Metals'
  const items = [
    ['BRG-6204', 'Ball bearing 6204', north, 50, 20, 60, 10, 420, 750],
    ['BELT-A42', 'Drive belt A42', apex, 6, 10, 25, 5, 1250, 2100],
    ['TUBE-CU-1/2', 'Copper tubing', summit, 120, 50, 160, 10, 580, 950],
    ['BOLT-M8', 'Hex bolt M8', north, 200, 100, 300, 50, 18, 40],
    ['FILT-AIR-01', 'Air filter', apex, 8, 12, 24, 4, 975, 1500],
    ['WASH-M8', 'Steel washer', north, 1500, 500, 2000, 100, 4, 10],
    ['HOSE-HYD-3/8', 'Hydraulic hose', apex, 0, 10, 20, 1, 2800, 4600],
    ['SEAL-OIL-25', 'Oil seal', summit, 14, 20, 26, 1, 360, 550],
    ['CPL-12', 'Brass coupling', summit, 3, 5, 10, 1, 800, 1200],
    ['MOT-24', 'Motor 24 V', apex, 41, 8, 40, 1, 25000, 36500],
    ['PMP-04', 'Coolant pump', north, 24, 6, 24, 1, 20000, 29900],
    ['ALT-24', 'Alternator 24 V', north, 20, 8, 24, 1, 11995, 19000]
  ].map(([sku, name, supplier, qty, min, target, pack, cost, price]) =>
    add({ type: 'item', sku, name, supplier, qty, min, target, pack, cost, price }))
  add({ type: 'order', itemId: items[6], qty: 20, person: 'Sam', department: 'Service' })
  add({ type: 'order', itemId: items[7], qty: 12, person: 'Sam' })
  add({ type: 'issue', itemId: items[0], qty: 2, person: 'Ali', project: 'Pump rebuild', department: 'Service' })
  add({ type: 'sale', itemId: items[9], qty: 1, party: 'Alpine Fleet', person: 'Sam', department: 'Counter' })
}
