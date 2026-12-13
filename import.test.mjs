import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCatalog, catalogCommand, catalogRows } from './web/import.js'
import { deflateRawSync, crc32 } from 'node:zlib'
import { workbookParts } from './web/xlsx.js'

const header = 'Item,SKU,Supplier,On hand,Reorder at,Target,Pack,Unit cost,Price'
const row = 'Filter,001,Apex,3,5,10,1,8.05,12'

test('Excel rows and CSV share unit settings, row diagnostics and leading zero checks',()=>{
  const headers=header+',Additional units,Barcode'
  const data=row+',Box=6; Case=24,000018'
  const records=[{number:1,cells:headers.split(',')},{number:3,cells:data.split(',')}]
  assert.deepEqual(catalogRows(records),parseCatalog(headers+'\n'+data))
  assert.deepEqual([catalogRows(records)[0].sku,catalogRows(records)[0].barcode],['001','000018'])
  assert.throws(()=>catalogRows([...records,{number:8,cells:data.split(',')}]),/Row 8 .*row 3/)
  assert.throws(()=>parseCatalog(headers+'\n'+data.replace('Case=24','box=2')),/Row 2 .*different names/)
})

test('a compressed workbook part is bounded and checked before its XML is parsed',async()=>{
  const name=Buffer.from('xl/workbook.xml')
  const text='<workbook/>',deflated=deflateRawSync(text)
  const local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(8,8)
  local.writeUInt32LE(crc32(text),14)
  local.writeUInt32LE(deflated.length,18)
  local.writeUInt32LE(text.length,22)
  local.writeUInt16LE(name.length,26)
  central.writeUInt32LE(0x02014b50)
  local.copy(central,6,4,30)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8)
  end.writeUInt16LE(1,10)
  end.writeUInt32LE(central.length+name.length,12)
  end.writeUInt32LE(local.length+name.length+deflated.length,16)
  const open=()=>workbookParts(Uint8Array.from(Buffer.concat([local,name,deflated,central,name,end])).buffer)
  assert.equal(await open()(name.toString()),text)
  central.writeUInt32LE(0,16)
  await assert.rejects(open()(name.toString()),/integrity/)
  central.writeUInt32LE(2,24)
  await assert.rejects(open()(name.toString()),/incomplete/)
  central.writeUInt32LE(9000000,24)
  assert.throws(open,/8 MiB/)
  assert.throws(()=>workbookParts(new ArrayBuffer(10)),/incomplete/)
})

test('CSV accepts inventory exports, quoted text, optional units and exact cents', () => {
  const csv = '\ufeff' + header + ',Status,On order,Suggested\r\n' +
    '"Filter, 2""","001","Apex, Inc.",3,5,10,1,8.05,12,Low stock,0,7\r\n'
  assert.deepEqual(parseCatalog(csv),[{sku:'001',name:'Filter, 2"',supplier:'Apex, Inc.',qty:3,min:5,target:10,
    pack:1,cost:805,price:1200,unit:'each'}])
  const [item] = parseCatalog('Unit,SKU,Item,Supplier,Price,UNIT COST,Pack,Target,On hand,Reorder at\nbox,A2,Nut,Parts,.99,0.01,4,20,0,5')
  assert.equal(item.unit,'box')
  assert.equal(item.cost,1)
  assert.equal(item.price,99)
  assert.equal(parseCatalog(header + ',Unit\n' + row + ',')[0].unit,'each')
})

test('duplicate SKUs identify the CSV row and the conflict before import', () => {
  const csv = header + '\n' + row.replace('001','ALT')
  assert.throws(() => parseCatalog(csv,[{sku:'alt'}]), /Row 2 .*this company/)
  assert.throws(() => parseCatalog(csv + '\n\n' + row.replace('001',' alt ')), /Row 4 .*row 2/)
  assert.throws(() => catalogCommand({}), /review/)
})

test('catalog retains barcodes and costing settings and stops lossy opening stock imports', () => {
  const csv = header + ',Barcode,Costing,Serialized,Stock value\n' + row + ',0007,fifo,1,24.15'
  assert.throws(()=>parseCatalog(csv),/cost layer/)
  const zero = csv.replace(',3,',',0,')
  const [item] = parseCatalog(zero)
  assert.deepEqual([item.barcode,item.costing,item.serialized],['0007','fifo',true])
  assert.throws(()=>parseCatalog(zero,[{sku:'xx',barcode:'0007'}]),/barcode/)
  assert.throws(()=>parseCatalog(zero.replace('fifo','unknown')),/Costing/)
})

test('catalog rejects malformed CSV, incomplete rows and invalid opening values', () => {
  assert.throws(() => parseCatalog('Name,SKU'), /headers/)
  assert.throws(() => parseCatalog(header + ',sku'), /duplicate/)
  assert.throws(() => parseCatalog(header), /at least one/)
  for (const bad of ['"unclosed',row + ',',row.replace('Apex',''),row.replace('001',''),row.replace('Apex','A'.repeat(121)),
    row.replace('3,5','-3,5'),row.replace('5,10','11,10'),row.replace(',1,8',',0,8'),row.replace('3,5','1.5,5'),
    ...['0','-1','1e2','8.004','10000000.01','$8',''].map(price => row.replace('8.05',price))]) {
    assert.throws(() => parseCatalog(header + '\n' + bad), /Row 2/)
  }
})

test('import accepts 500 rows and rejects larger batches', () => {
  const csv = [header,...Array.from({length:500},(_,n) => row.replace('001','SKU-' + n))].join('\n')
  assert.equal(parseCatalog(csv).length,500)
  assert.throws(() => parseCatalog(csv + '\n' + row), /500/)
})
