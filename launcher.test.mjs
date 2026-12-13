import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const launcher=fileURLToPath(new URL('./launcher.mjs',import.meta.url))

test('local menu isolates practice, verifies restores and refuses a busy port before touching data',{timeout:30000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'freerp menu-'))
  const home=join(dir,'books')
  const copies=home+'-copies'
  const children=new Set()
  t.after(async()=>{
    for (const child of children) if (child.exitCode===null && child.kill()) await once(child,'exit')
    rmSync(dir,{recursive:true,force:true})
  })
  const env={...process.env,FREERP_HOME:home,PORT:'0'}
  function command(input,status=0,settings=env) {
    const result=spawnSync(process.execPath,[launcher],{env:settings,windowsHide:true,input:input+'\n',encoding:'utf8',timeout:7000})
    assert.equal(result.status,status,result.stdout+result.stderr)
    return result.stdout+result.stderr
  }
  async function start(input,label) {
    const child=spawn(process.execPath,[launcher],{env,windowsHide:true})
    children.add(child)
    child.stdin.end(input+'\n')
    let output=''
    for await (const data of child.stdout.iterator({destroyOnReturn:false})) {
      output+=data
      if (output.includes('Press Ctrl+C')) break
    }
    const url=output.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
    assert.ok(url,output)
    const response=await fetch(url+'api/v1/session',{headers:{'X-freeRP':'1'}})
    assert.equal(response.status,200)
    assert.equal((await response.json()).copy,label)
    return new URL(url).port
  }
  const port=await start('1','')
  const unused=join(dir,'unused')
  assert.match(command('1',1,{...env,FREERP_HOME:unused,PORT:port}),/already in use/)
  assert.ok(!existsSync(unused))
  assert.match(command('3'),/passed verification/)
  const root=join(home,'backups')
  const folder=join(root,readdirSync(root)[0])
  assert.match(command('4\nP\n"'+folder+'"'),/passed verification/)
  command('5\n1\nno')
  assert.ok(!existsSync(copies))
  await start('2','Practice workspace')
  assert.equal(readdirSync(copies).length,1)
  await start('5\n1\nYES','Recovered copy')
  assert.equal(readdirSync(copies).length,2)
  appendFileSync(join(folder,'books.sqlite'),'corrupt')
  assert.match(command('5\n1\nYES',1),/Checksum mismatch/)
  assert.equal(readdirSync(copies).length,2)
  assert.match(command('6\n../books',1),/Choose a number/)
})
