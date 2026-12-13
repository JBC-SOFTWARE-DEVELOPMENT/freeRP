// Read only workbook metadata, shared strings, styles and the chosen sheet. Never follow external targets.
const decoder=new TextDecoder('utf-8',{fatal:true})
const limit=8*1024*1024
function requireValue(valid,message='The Excel file is incomplete or unsupported. Save a new .xlsx copy with values only.') {
  if (!valid) throw Error(message)
}

function crc32(bytes) {
  let n=-1
  for (const b of bytes) {
    n^=b
    for (let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0)
  }
  return ~n>>>0
}

export function workbookParts(buffer) {
  const data=new DataView(buffer), bytes=new Uint8Array(buffer)
  const word=p=>data.getUint16(p,true), long=p=>data.getUint32(p,true)
  const end=bytes.length-22
  requireValue(end>=0 && bytes.length<=1024*1024 && long(end)===0x06054b50 && !long(end+4))
  const count=word(end+10),files=new Map()
  let offset=long(end+16),sum=0
  requireValue(count<=512 && offset+long(end+12)===end)
  for (let i=0;i<count;i++) {
    requireValue(offset+46<=end && long(offset)===0x02014b50)
    const method=word(offset+10),size=long(offset+24),packed=long(offset+20),crc=long(offset+16)
    const start=long(offset+42),n=word(offset+28)
    const name=decoder.decode(bytes.subarray(offset+46,offset+46+n))
    sum+=size
    requireValue(sum<=limit,'The Excel file expands beyond 8 MiB. Copy only your catalog into a new workbook.')
    requireValue(!(word(offset+8)&1) && (method===0 || method===8) && start+30<=end &&
      long(start)===0x04034b50 && !files.has(name))
    const pos=start+30+word(start+26)+word(start+28)
    requireValue(pos+packed<=long(end+16) && word(start+8)===method &&
      decoder.decode(bytes.subarray(start+30,start+30+word(start+26)))===name)
    files.set(name,{method,size,crc,part:bytes.subarray(pos,pos+packed)})
    offset+=46+n+word(offset+30)+word(offset+32)
  }
  requireValue(offset===end)
  return async function read(path,optional=false) {
    const file=files.get(path)
    if (!file && optional) return null
    requireValue(file)
    const {method,size,crc,part}=file
    let result=part
    if (method===8) {
      const stream=new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      const reader=stream.getReader()
      result=new Uint8Array(size)
      let written=0
      try {
        for (;;) {
          const {value,done}=await reader.read()
          if (done) break
          requireValue(written+value.length<=size)
          result.set(value,written)
          written+=value.length
        }
        requireValue(written===size)
      } finally {await reader.cancel()}
    }
    requireValue(result.length===size && crc32(result)===crc,'Excel file integrity check failed. Try a fresh copy.')
    return decoder.decode(result)
  }
}

const tags=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name))
const content=node=>tags(node,'t').filter(t=>t.parentNode.localName!=='rPh').map(t=>t.textContent).join('').trim()
const visible=node=>!['1','true'].includes(node.getAttribute('hidden'))
export async function workbook(buffer) {
  const read=workbookParts(buffer)
  async function xml(path,optional=false) {
    const source=await read(path,optional)
    if (source===null) return null
    requireValue(!/<!DOCTYPE|<!ENTITY/i.test(source))
    const doc=new DOMParser().parseFromString(source,'application/xml')
    requireValue(!tags(doc,'parsererror').length)
    return doc
  }
  const book=await xml('xl/workbook.xml'), links=await xml('xl/_rels/workbook.xml.rels')
  const relations=tags(links,'Relationship')
  const sheets=tags(book,'sheet').filter(s=>!s.hasAttribute('state') || s.getAttribute('state')==='visible').map(s=>{
    const id=Array.from(s.attributes).find(a=>a.localName==='id')?.value
    const link=relations.find(r=>r.getAttribute('Id')===id)
    const target=link?.getAttribute('Target')?.replace(/^\/xl\//,'')
    requireValue(link && (!link.hasAttribute('TargetMode') || link.getAttribute('TargetMode')==='Internal') &&
      /^worksheets\/[\w.-]+\.xml$/.test(target),
      'Use a workbook containing only ordinary worksheets.')
    return {name:s.getAttribute('name'),path:'xl/'+target}
  })
  requireValue(sheets.length,'Show at least one worksheet before importing.')
  const shared=await xml('xl/sharedStrings.xml',true), styles=await xml('xl/styles.xml',true)
  const strings=shared?tags(shared,'si').map(content):[]
  const formats=styles?Array.from(tags(styles,'cellXfs')[0]?.children ?? [],f=>Number(f.getAttribute('numFmtId'))):[]
  async function rows(index) {
    const doc=await xml(sheets[index].path)
    requireValue(!tags(doc,'mergeCell').length && tags(doc,'col').every(visible),
      'Unmerge cells and show hidden columns before importing.')
    const result=[]
    let headers, previous=0
    for (const row of tags(doc,'row')) {
      const number=Number(row.getAttribute('r'))
      requireValue(Number.isInteger(number) && number>previous && visible(row),'Show all rows and clear filters before importing.')
      previous=number
      const values=[],numeric=[]
      for (const cell of tags(row,'c')) {
        const ref=cell.getAttribute('r')
        const address=/^([A-Z]{1,2})(\d+)$/.exec(ref)
        requireValue(address && +address[2]===number,'Keep catalog data within the first 64 columns.')
        const col=Array.from(address[1]).reduce((n,c)=>26*n+c.charCodeAt(0)-64,0)-1
        requireValue(col<64 && values[col]===undefined,'Keep each value in a separate cell within the first 64 columns.')
        const type=cell.getAttribute('t') || 'n'
        requireValue(!tags(cell,'f').length,`Cell ${ref} contains a formula. Copy and paste values before importing.`)
        const v=tags(cell,'v')[0]?.textContent.trim() ?? ''
        if (type==='inlineStr') values[col]=content(cell)
        else if (type==='s') {
          requireValue(/^\d+$/.test(v) && strings[+v]!==undefined)
          values[col]=strings[+v]
        } else {
          requireValue(['n','str'].includes(type),`Cell ${ref} needs plain text or a number.`)
          if (type==='n' && v) {
            const style=Number(cell.getAttribute('s'))
            const format=formats[style] ?? (style===0?0:null)
            requireValue(format!==null && (format<=8 || (format>=37 && format<=44) || format===49),
              `Cell ${ref} uses a date or special format. Use General, Number, Currency or Text.`)
            numeric.push([col,ref])
          }
          values[col]=v
        }
        requireValue(values[col].length<=512,`Cell ${ref} is too long. Keep catalog values short.`)
      }
      if (!values.some(Boolean)) continue
      if (!headers) {
        requireValue(number===1,'Put catalog column names in row 1.')
        headers=Array.from(values,v=>(v ?? '').toLowerCase())
      }
      for (const [col,ref] of numeric) requireValue(!['sku','barcode'].includes(headers[col]),
        `Cell ${ref} needs a text SKU or barcode. Format it as Text and re-enter the full code, including leading zeros.`)
      requireValue(values.slice(headers.length).every(v=>!v),'Remove extra data beyond the header columns on row '+number+'.')
      result.push({number,cells:headers.map((_,i)=>values[i] ?? '')})
      requireValue(result.length<=501,'Import up to 500 items at once.')
    }
    requireValue(result.length,'Choose a worksheet with catalog data.')
    return result
  }
  return {names:sheets.map(s=>s.name),rows}
}
