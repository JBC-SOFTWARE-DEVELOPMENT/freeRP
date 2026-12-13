import test from 'node:test'
import assert from 'node:assert/strict'
import { lists, pageRows } from './web/lists.js'

test('every matching row appears once across pages while the full export stays intact',()=>{
  for (const length of [0,1,99,100,101,200,201,13100]) {
    const rows=Array.from({length},(_,n)=>[n+1,'Item '+(n+1)])
    const original=structuredClone(rows)
    const shown=[]
    const pages=Math.ceil(length/100)
    for (let n=0;n<pages;n++) {
      const view=pageRows(rows,n,r=>r[0])
      assert.equal(view.start,shown.length)
      assert.equal(view.pages,pages)
      assert.ok(view.body.length<=100)
      shown.push(...view.body)
      assert.equal(view.end,shown.length)
    }
    assert.deepEqual(shown,original.map(r=>r[0]))
    assert.deepEqual(rows,original)
  }
})

test('paging is independent across tables, search resets to page one and the last page keeps keyboard focus',()=>{
  const pages=lists((columns,rows)=>rows.map(row=>row[0]).join(' '))
  const rows=Array.from({length:101},(_,n)=>[n+1])
  assert.match(pages.render('items',['SKU'],rows),/1–100 of 101 items/)
  assert.equal(pages.render('bills',['Bill'],[[7]]),'7')
  const focus=[]
  const host={dataset:{list:'items'},scrollIntoView(){},querySelector(selector){
    if (selector==='.pages select') return {value:'1',focus:()=>focus.push('select')}
    return null
  }}
  pages.change({dataset:{step:'1'},closest:()=>host})
  assert.match(host.innerHTML,/101–101 of 101 items/)
  assert.deepEqual(focus,['select'])
  assert.equal(pages.render('items',['SKU'],rows.slice(0,2)),'1 2')
})
