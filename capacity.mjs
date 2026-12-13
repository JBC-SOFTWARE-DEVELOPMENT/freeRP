import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { init, post, state } from './ledger.mjs'
import { backup, restore } from './recovery.mjs'

const dir=mkdtempSync(join(tmpdir(),'freerp-capacity-'))
const keep=process.argv.includes('--keep')
const db=new DatabaseSync(join(dir,'sample.sqlite'))
try {
  const books=new DatabaseSync(join(dir,'books.sqlite'))
  init(books)
  books.close()
  init(db)
  const entityId=post(db,{type:'entity',name:'Practice Parts'})
  const add=(type,fields)=>post(db,{entityId,type,...fields})
  console.time('Create 5,000 events in one fixture transaction')
  db.exec('BEGIN IMMEDIATE')
  for (let n=1;n<=1000;n++) {
    const sku='S-'+String(n).padStart(4,'0')
    const itemId=add('item',{name:'Fitting '+n,sku,supplier:'Supply '+n%20,qty:20,cost:200,price:500,
      min:5,target:25,pack:1,barcode:'900000'+sku.slice(2)})
    if (n<=250) {
      const orderId=add('order',{itemId,qty:10})
      add('receive',{orderId,qty:10})
      const billId=add('bill',{orderId,qty:10,cost:200,ref:'B-'+sku})
      add('pay',{billId})
    }
    for (let sale=1;sale<=2;sale++) add('sale',{itemId,qty:1,party:'Retail '+n})
    if (n<=200) {
      const quote=add('estimate',{itemId,party:'Trade '+n,qty:1,terms:30})
      const order=add('reserve',{eventId:quote})
      const shipment=add('ship',{eventId:order,qty:1})
      const invoice=add('invoice',{eventId:shipment})
      add('collect',{eventId:invoice,amount:500})
    }
  }
  db.exec('COMMIT')
  console.timeEnd('Create 5,000 events in one fixture transaction')
  const times=[]
  let data,json
  for (let n=0;n<5;n++) {
    const start=performance.now()
    data=state(db)
    json=JSON.stringify(data)
    times.push(Math.round(performance.now()-start))
  }
  const balance=name=>data.lines.reduce((v,l)=>l.account===name?v+l.debit-l.credit:v,0)
  assert.deepEqual([data.items.length,data.events.length,data.sales.length],[1000,5000,1000])
  assert.equal(data.items.reduce((s,i)=>s+i.available,0),20300)
  assert.deepEqual([balance('Inventory'),balance('Cash'),balance('Accounts receivable'),balance('Accounts payable')],
    [4060000,600000,0,0])
  assert.equal(data.lines.reduce((s,l)=>s+l.debit-l.credit,0),0)
  console.log(data.lines.length,'journal lines,',Buffer.byteLength(json),'bytes, median state plus JSON',times.sort((a,b)=>a-b)[2],'ms')
  console.time('Backup and checked restore')
  const copy=await restore(await backup(dir),join(dir,'restored'))
  const restored=new DatabaseSync(join(copy,'sample.sqlite'),{readOnly:true})
  try { assert.deepEqual(state(restored),data) } finally { restored.close() }
  console.timeEnd('Backup and checked restore')
  if (keep) console.log('Fictional data folder',dir)
} finally {
  db.close()
  if (!keep) rmSync(dir,{recursive:true,force:true})
}
