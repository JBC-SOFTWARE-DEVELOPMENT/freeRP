import { createHash } from 'node:crypto'
import { constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync, backup as snapshot } from 'node:sqlite'
import { schemaVersion, inspectExtensions } from './ledger.mjs'
import { verifyWarehouse } from './warehouse.mjs'
import { verifySales } from './sales.mjs'
import { verifyFinance } from './finance.mjs'
import { verifyMaintenance } from './maintenance.mjs'
import { verifyPeople } from './people.mjs'
import { verifyProduction } from './production.mjs'
import { verifyTeam } from './identity.mjs'
import { verifySourcing } from './sourcing.mjs'
import { verifyProcurement } from './procurement.mjs'
import { verifyJobs } from './jobs.mjs'
import { verifyPayables } from './payables.mjs'
import { unitChoices } from './web/units.js'

const files = ['books.sqlite', 'sample.sqlite']
const incomplete = '.restore-in-progress'
const day = () => new Date().toISOString().slice(0, 10)

function inspect(path, full) {
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular database file.')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version < 0 || version > schemaVersion) throw new Error('Unsupported freeRP version. Check your app version.')
    const { count } = db.prepare(`SELECT count(*) AS count FROM sqlite_schema
      WHERE type='table' AND name IN ('entities','items','orders','bills','events','lines')`).get()
    if (count !== 6) throw new Error('Missing freeRP tables. Check the data folder.')
    if (full && (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get() ||
        db.prepare('SELECT eventId FROM lines GROUP BY eventId HAVING sum(debit-credit) <> 0 LIMIT 1').get())) {
      throw new Error('Database integrity, reference or journal balance check failed.')
    }
    if (full && version >= 4) verifyWarehouse(db, version)
    if (full && version >= 5) verifySales(db,version)
    if (full && version >= 6) verifyFinance(db,version)
    if (full && version >= 7) verifyTeam(db)
    if (full && version >= 8) verifySourcing(db, version)
    if (full && version >= 12) verifyProduction(db, version)
    if (full && version >= 14) verifyProcurement(db, version)
    if (full && version >= 15) verifyJobs(db, version)
    if (full && version >= 20) verifyPayables(db, version)
    if (full && version >= 19) verifyMaintenance(db)
    if (full && version >= 21) verifyPeople(db)
    if (full && version >= 22) inspectExtensions(db,version)
    if (full && version >= 9) {
      for (const item of db.prepare("SELECT unit,pack,conversions FROM items WHERE conversions<>''").iterate()) unitChoices(item)
      if (db.prepare(`SELECT 1 FROM events WHERE (enteredUnit='' AND unitFactor<>1) OR
        (enteredUnit<>'' AND (type NOT IN ('order','receive','sale','issue') OR unitFactor NOT BETWEEN 2 AND 1000000
          OR qty<=0 OR qty%unitFactor<>0)) LIMIT 1`).get()) throw new Error('Invalid unit conversion in transaction history.')
    }
    return version
  } finally {
    db.close()
  }
}

async function hash(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}

export async function backup(dir, kind = 'manual') {
  if (!['manual', 'upgrade', 'daily'].includes(kind)) throw new Error('Unknown backup type.')
  if (!files.every(name => existsSync(join(dir, name)))) throw new Error('Check the data folder. Both databases are required.')
  const root = join(dir, 'backups')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const folder = mkdtempSync(join(root, day() + '-' + kind + '-'))
  const manifest = { format: 'freeRP-1', created: new Date().toISOString(), sha256: {} }
  for (const name of files) {
    const db = new DatabaseSync(join(dir, name), { readOnly: true })
    const path = join(folder, name)
    try {
      await snapshot(db, path)
    } finally {
      db.close()
    }
    inspect(path, true)
    manifest.sha256[name] = await hash(path)
  }
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600 })
  return folder
}

export async function startupBackup(dir) {
  if (existsSync(join(dir, incomplete))) throw new Error('Incomplete restore. Restore again into a new folder.')
  if (existsSync(join(dir, 'manifest.json'))) throw new Error('Restore the backup to a new folder before starting freeRP.')
  const paths = files.map(name => join(dir, name))
  if (!paths.some(existsSync)) return
  if (!paths.every(existsSync)) throw new Error('One freeRP database is missing. Check your data folder before starting.')
  const versions = paths.map(path => inspect(path, false))
  if (versions.some(v => v < schemaVersion)) return backup(dir, 'upgrade')
  const root = join(dir, 'backups')
  const prefix = day() + '-daily-'
  if (existsSync(root) && readdirSync(root).some(name =>
    name.startsWith(prefix) && existsSync(join(root, name, 'manifest.json')))) return
  return backup(dir, 'daily')
}

export async function verify(folder) {
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
  if (manifest?.format !== 'freeRP-1') throw new Error('Unrecognized freeRP backup.')
  for (const name of files) {
    const path = join(folder, name)
    if (!lstatSync(path).isFile() || await hash(path) !== manifest.sha256?.[name]) {
      throw new Error('Checksum mismatch for ' + name + '. Try another backup.')
    }
    inspect(path, true)
  }
  return manifest
}

export async function restore(folder, dest) {
  const manifest = await verify(folder)
  if (existsSync(dest)) throw new Error('Choose a new folder. The destination already exists.')
  mkdirSync(dest, { mode: 0o700 })
  const marker = join(dest, incomplete)
  writeFileSync(marker, '', { flag: 'wx' })
  for (const name of files) {
    const path = join(dest, name)
    for (const suffix of ['-wal', '-shm']) {
      try { unlinkSync(path + suffix) } catch {}
    }
    copyFileSync(join(folder, name), path, constants.COPYFILE_EXCL)
    if (await hash(path) !== manifest.sha256[name]) throw new Error('Restored file does not match backup.')
    inspect(path, true)
  }
  writeFileSync(join(dest,'.freerp-recovered'),'',{flag:'wx',mode:0o600})
  unlinkSync(marker)
  return dest
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (command === 'backup' && args.length <= 1) {
      const dir = resolve(args[0] || process.env.FREERP_HOME || join(homedir(), '.freerp'))
      console.log('Saved backup in ' + await backup(dir))
    } else if (command === 'verify' && args.length === 1) {
      await verify(args[0])
      console.log('Both databases passed verification.')
    } else if (command === 'restore' && args.length === 2) {
      console.log('Restored and verified ' + await restore(args[0], resolve(args[1])))
    } else {
      throw new Error('Use node recovery.mjs backup [data-folder], verify <backup-folder> or restore <backup-folder> <new-folder>.')
    }
  } catch (error) {
    console.error('freeRP recovery failed. ' + error.message)
    process.exitCode = 1
  }
}
