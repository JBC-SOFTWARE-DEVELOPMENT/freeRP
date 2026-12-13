import { createInterface } from 'node:readline'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'

const home=resolve(process.env.FREERP_HOME || join(homedir(),'.freerp'))
const copies=join(dirname(home),basename(home)+'-copies')
const terminal=createInterface({input:process.stdin,output:process.stdout,crlfDelay:Infinity})
const input=terminal[Symbol.asyncIterator]()
const stamp=()=>new Date().toISOString().slice(0,19).replaceAll(':','-')+'Z'

async function ask(prompt) {
  process.stdout.write(prompt+' ')
  const {value,done}=await input.next()
  if (done) return ''
  return value.trim()
}

function folders(root,ready) {
  if (!existsSync(root)) return []
  return readdirSync(root,{withFileTypes:true})
    .filter(d=>d.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(d.name) && ready(join(root,d.name)))
    .map(d=>d.name).sort().reverse()
}

async function select(root,names,allowPath=false) {
  names.forEach((name,n)=>console.log('  '+(n+1)+'  '+name))
  if (allowPath) console.log('  P  Enter the full path to another trusted backup folder')
  else if (!names.length) throw Error('No copies found. Start a practice workspace or restore a backup first.')
  const choice=await ask('Choose a number or press Enter to cancel.')
  if (!choice) return
  if (allowPath && choice.toUpperCase()==='P') {
    const path=(await ask('Paste the folder containing manifest.json.')).replace(/^"(.*)"$/,'$1')
    if (!path) return
    if (!isAbsolute(path)) throw Error('Use the full path to your backup folder.')
    return resolve(path)
  }
  if (!/^[1-9]\d*$/.test(choice) || !names[+choice-1]) throw Error('Choose a number from the list.')
  return join(root,names[+choice-1])
}

async function open(dir) {
  terminal.close()
  process.env.FREERP_HOME=dir
  if (dir!==home) process.env.PORT='0'
  const {url}=await import('./server.mjs')
  if (existsSync(join(dir,'setup-code.txt'))) console.log('Open this file for the private setup code\n'+join(dir,'setup-code.txt'))
  console.log('Open the local address above in your browser. Keep this window open. Press Ctrl+C to stop.')
  if (process.platform==='win32' && process.argv.includes('--browser')) {
    const browser=spawn(join(process.env.SystemRoot,'explorer.exe'),[url],{windowsHide:true,stdio:'ignore'})
    browser.on('error',()=>console.log('Open this address manually instead. '+url))
    browser.unref()
  }
}

async function run() {
  const [major,minor]=process.versions.node.split('.').map(Number)
  if (major<24 || (major===24 && minor<2)) throw Error('Install Node.js 24.2 or later from nodejs.org and start again.')
  console.log(`
freeRP  |  Local preview for fictional records
Regular data folder
${home}

  1  Open freeRP
  2  Start a new practice workspace
  3  Back up the regular data folder
  4  Check a backup
  5  Restore a backup into a separate copy
  6  Reopen a practice or recovered copy
`)
  const choice=await ask('Choose 1 to 6 or press Enter to exit.')
  if (!choice) return
  if (choice==='1') return open(home)
  if (choice==='2') {
    mkdirSync(copies,{recursive:true,mode:0o700})
    const dir=mkdtempSync(join(copies,stamp()+'-practice-'))
    writeFileSync(join(dir,'.freerp-practice'),'',{flag:'wx',mode:0o600})
    return open(dir)
  }
  if (choice==='6') {
    const names=folders(copies,dir=>['.freerp-recovered','.freerp-practice'].some(name=>existsSync(join(dir,name))) &&
      ['books.sqlite','sample.sqlite'].every(name=>existsSync(join(dir,name))) && !existsSync(join(dir,'.restore-in-progress')))
    const dir=await select(copies,names)
    if (dir) return open(dir)
    return
  }
  const {backup,verify,restore}=await import('./recovery.mjs')
  if (choice==='3') {
    const folder=await backup(home)
    await verify(folder)
    console.log('Both databases passed verification. Copy this whole folder to private storage.\n'+folder)
    return
  }
  if (!['4','5'].includes(choice)) throw Error('Choose a number from 1 to 6.')
  const root=join(home,'backups')
  const folder=await select(root,folders(root,path=>existsSync(join(path,'manifest.json'))),true)
  if (!folder) return
  if (choice==='4') {
    const manifest=await verify(folder)
    console.log('Both databases passed verification. Backup created '+manifest.created)
    return
  }
  console.log('This will copy both databases and the accounts saved in the backup. The original will stay unchanged.')
  console.log(folder)
  if ((await ask('Type YES to restore and open a separate copy.')).toUpperCase()!=='YES') return
  mkdirSync(copies,{recursive:true,mode:0o700})
  const dest=join(copies,stamp()+'-recovered-'+randomUUID().slice(0,8))
  await restore(folder,dest)
  console.log('Verified and restored. Use the passphrase from the time of the backup.')
  return open(dest)
}

try {
  await run()
} catch (error) {
  const message=error.code==='EADDRINUSE'?'The port is already in use. Check for another freeRP window before starting again.':
    error.code==='ENOENT'?'A required file is missing. Check the folder or choose another complete backup.':
    ['EACCES','EPERM'].includes(error.code)?'Check that you can read and write the selected data folder.':
    error.code==='ENOSPC'?'There is not enough disk space. Keep your backups safe and free some space.':error.message
  console.error('freeRP could not finish. '+message)
  process.exitCode=1
} finally {
  terminal.close()
}
