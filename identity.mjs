import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, text } from './validation.mjs'

export const roles = ['requester','buyer','approver','receiver','bookkeeper','treasurer','seller','employee']
export function initTeam(db) {
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role TEXT NOT NULL,entityId INTEGER REFERENCES entities,department TEXT NOT NULL,
      salt TEXT NOT NULL,digest TEXT NOT NULL,mustChange INTEGER NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL) STRICT;
    CREATE UNIQUE INDEX oneOwner ON users(role) WHERE role='owner';
    CREATE INDEX staffScope ON users(entityId,role,department);
    CREATE TABLE teamLog(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,
      target TEXT NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE approvals(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      department TEXT NOT NULL,requestedBy INTEGER NOT NULL REFERENCES users,assignee INTEGER NOT NULL REFERENCES users,
      payload TEXT NOT NULL,summary TEXT NOT NULL,amount INTEGER NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE decisions(requestId INTEGER PRIMARY KEY REFERENCES approvals,actorId INTEGER NOT NULL REFERENCES users,
      outcome TEXT NOT NULL,reason TEXT NOT NULL,created TEXT NOT NULL,documentId INTEGER) STRICT;
    CREATE TABLE approvalRules(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      purchases INTEGER NOT NULL,payments INTEGER NOT NULL,actor TEXT NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE assignments(id INTEGER PRIMARY KEY,entityId INTEGER NOT NULL REFERENCES entities,
      assignee INTEGER NOT NULL REFERENCES users,creator INTEGER NOT NULL REFERENCES users,
      title TEXT NOT NULL,due TEXT NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE taskUpdates(taskId INTEGER PRIMARY KEY REFERENCES assignments,actor INTEGER NOT NULL REFERENCES users,
      outcome TEXT NOT NULL,note TEXT NOT NULL,created TEXT NOT NULL) STRICT;
    CREATE TABLE companyVersions(entityId INTEGER PRIMARY KEY REFERENCES entities,token TEXT NOT NULL) STRICT;
    INSERT INTO companyVersions SELECT id,hex(randomblob(16)) FROM entities;
    CREATE TRIGGER companyVersion AFTER INSERT ON entities BEGIN
      INSERT INTO companyVersions VALUES(new.id,hex(randomblob(16)));
    END;
    CREATE TABLE operations(id INTEGER PRIMARY KEY,login TEXT NOT NULL,requestKey TEXT NOT NULL,
      fingerprint TEXT NOT NULL,result TEXT NOT NULL,entityId INTEGER REFERENCES entities,action TEXT NOT NULL,
      created TEXT NOT NULL,UNIQUE(login,requestKey)) STRICT;
    CREATE INDEX assignedApprovals ON approvals(assignee,entityId);
    CREATE INDEX createdApprovals ON approvals(requestedBy,entityId);
    CREATE INDEX assignedWork ON assignments(assignee,entityId);
    ALTER TABLE events ADD COLUMN operator TEXT NOT NULL DEFAULT '';
    ALTER TABLE events ADD COLUMN requestId INTEGER REFERENCES approvals;
    UPDATE revision SET token=hex(randomblob(16));
    PRAGMA user_version=7`)
}

export function verifyTeam(db) {
  const badUser=db.prepare(`SELECT id FROM users WHERE
    (role='owner' AND (entityId IS NOT NULL OR disabled)) OR
    (role<>'owner' AND entityId IS NULL) OR length(digest)<>128 OR length(salt)<>43 OR
    NOT EXISTS(SELECT 1 FROM users WHERE role='owner') LIMIT 1`).get()
  const broken=db.prepare(`SELECT a.id FROM approvals a JOIN decisions d ON d.requestId=a.id
    JOIN users u ON u.id=d.actorId WHERE d.outcome='approved' AND (
      a.requestedBy=a.assignee OR d.actorId<>a.assignee OR
      (u.role<>'owner' AND (u.entityId<>a.entityId OR
        u.role<>CASE WHEN json_extract(a.payload,'$.type')='pay' THEN 'treasurer' ELSE 'approver' END)) OR
      a.amount<>coalesce((SELECT sum(e.amount) FROM events e WHERE e.requestId=a.id
        AND e.operator=u.login AND e.entityId=a.entityId),0)) LIMIT 1`).get()
  const unapproved=db.prepare(`SELECT e.id FROM events e LEFT JOIN decisions d ON d.requestId=e.requestId
    LEFT JOIN approvals a ON a.id=e.requestId LEFT JOIN users u ON u.id=d.actorId
    WHERE e.requestId IS NOT NULL AND (d.outcome IS NOT 'approved' OR e.operator IS NOT u.login
      OR e.entityId IS NOT a.entityId OR e.type<>CASE WHEN json_extract(a.payload,'$.type')='pay' THEN 'pay' ELSE 'order' END)
    LIMIT 1`).get()
  if (badUser || broken || unapproved) throw new Error('Account or approval history is inconsistent.')
}

export function deny(message='You do not have access to this action.',status=403) {
  throw Object.assign(new Error(message),{status})
}

const derive = promisify(scrypt)
const token = ()=>randomBytes(32).toString('base64url')
const now = ()=>new Date().toISOString()
const publicFields = 'id,login,role,entityId,department,mustChange,disabled,created'
export const userList = db=>db.prepare('SELECT '+publicFields+' FROM users ORDER BY id').all()

function username(s) {
  const login=text(s,'username').toLowerCase()
  check(/^[a-z0-9][a-z0-9._@-]{1,79}$/.test(login),'Use 2 to 80 letters, digits, dots, @, hyphens or underscores for the username.')
  return login
}

function password(s) {
  check(typeof s==='string' && [...s].length>=15 && s.length<=256 && s.trim().length>0,
    'Use a passphrase of 15 to 256 characters.')
  return s
}

function isSecureRequest(req, trustProxy) {
  if (req.socket?.encrypted) return true
  if (!trustProxy) return false
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
  return proto === 'https'
}

export function identity(db, dir, { trustProxy = false } = {}) {
  const path=join(dir,'setup-code.txt')
  const unclaimed=()=>!db.prepare("SELECT 1 FROM users WHERE role='owner'").get()
  if (unclaimed() && !existsSync(path)) writeFileSync(path,token(),{flag:'wx',mode:0o600})
  const sessions=new Map(),attempts=new Map()
  const byId=db.prepare('SELECT '+publicFields+' FROM users WHERE id=? AND NOT disabled')
  const sessionName=req=>'freerp_'+req.socket.localPort
  const key=req=>(req.headers.cookie || '').split(';').map(c=>c.trim()).find(c=>c.startsWith(sessionName(req)+'='))?.split('=')[1]
  let running=0
  async function hash(value,salt) {
    if (running>=3) deny('Please wait a moment and try again.',429)
    running++
    try {
      return await derive(value,salt,64,{N:65536,r:8,p:2,maxmem:96*1024*1024})
    } finally { running-- }
  }
  function current(req,required=true,refresh=true) {
    const id=key(req),s=sessions.get(id)
    const actor=s && s.expires>Date.now() && s.idle>Date.now() && byId.get(s.userId)
    if (!actor) {
      sessions.delete(id)
      if (required) deny('Please sign in again.',401)
      return null
    }
    if (required && req.headers['x-freerp-session']!==s.nonce) deny('Your session changed. Reload and sign in again.',401)
    if (required && refresh) s.idle=Date.now()+30*60000
    return {...actor,nonce:s.nonce}
  }
  function requireActor(req,refresh=true) {
    const actor=current(req,true,refresh)
    if (actor.mustChange) deny('Choose your own password first.')
    return actor
  }
  function endSessions(userId) {
    for (const [id,s] of sessions) if (s.userId===userId) sessions.delete(id)
  }
  function session(req,res,userId) {
    const id=token(),time=Date.now()
    sessions.delete(key(req))
    for (const [k,s] of sessions) if (s.idle<=time || s.expires<=time) sessions.delete(k)
    sessions.set(id,{userId,nonce:token(),expires:time+8*3600000,idle:time+30*60000})
    const secure = isSecureRequest(req, trustProxy) ? '; Secure' : ''
    res.setHeader('Set-Cookie',sessionName(req)+'='+id+'; Path=/api/v1; HttpOnly; SameSite=Strict'+secure)
    return {signedIn:true}
  }
  function change(actor,action,target,write) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const id=write()
      db.prepare('INSERT INTO teamLog(actor,action,target,created) VALUES(?,?,?,?)').run(actor,action,target,now())
      // Signing in for the first time must not invalidate a colleague's open document.
      if (action!=='password') db.exec('UPDATE revision SET token=hex(randomblob(16))')
      db.exec('COMMIT')
      return id
    } catch(error) {
      db.exec('ROLLBACK')
      if (error.errcode===2067) deny('That username is unavailable.',400)
      throw error
    }
  }
  function attempt(login) {
    const time=Date.now()
    for (const [k,a] of attempts) if (a.until<=time) attempts.delete(k)
    const count=attempts.get(login) ?? {until:time+60000,n:0}
    if (++count.n>6 || attempts.size>500) deny('Too many attempts. Wait a minute and try again.',429)
    attempts.set(login,count)
  }
  async function auth(req,res,cmd) {
    const {type}=cmd
    if (type==='logout') {
      sessions.delete(key(req))
      const secure = isSecureRequest(req, trustProxy) ? '; Secure' : ''
      res.setHeader('Set-Cookie',sessionName(req)+'=; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=0'+secure)
      return {signedIn:false}
    }
    if (type==='login') {
      const login=username(cmd.login)
      attempt(login)
      const row=db.prepare('SELECT * FROM users WHERE login=?').get(login)
      const result=await hash(password(cmd.password),row?.salt ?? token())
      const user=byId.get(row?.id ?? 0)
      if (!user || !timingSafeEqual(result,Buffer.from(row.digest,'hex')) ||
          !db.prepare('SELECT id FROM users WHERE id=? AND digest=?').get(row.id,row.digest)) deny('Check your username and password.',401)
      attempts.delete(login)
      return session(req,res,user.id)
    }
    if (type==='setup') {
      if (!unclaimed() || typeof cmd.code!=='string' || cmd.code.length!==43 ||
          cmd.code!==readFileSync(path,'utf8').trim()) deny('Check the one-time setup code.')
      const login=username(cmd.login), salt=token(), digest=await hash(password(cmd.password),salt)
      const id=change(login,type,login,()=>{
        if (!unclaimed()) deny()
        return db.prepare("INSERT INTO users(login,role,department,salt,digest,mustChange,created) VALUES(?,'owner','',?,?,0,?)")
          .run(login,salt,digest.toString('hex'),now()).lastInsertRowid
      })
      try { unlinkSync(path) } catch { console.warn('The used setup code file could not be removed.') }
      return session(req,res,id)
    }
    const actor=current(req)
    if (type==='password') {
      attempt(actor.login)
      const row=db.prepare('SELECT salt,digest FROM users WHERE id=?').get(actor.id)
      if (!timingSafeEqual(await hash(password(cmd.previous),row.salt),Buffer.from(row.digest,'hex'))) deny('Check your existing passphrase.')
      attempts.delete(actor.login)
      check(cmd.previous!==cmd.password,'Choose a different password.')
      const salt=token(),digest=await hash(password(cmd.password),salt)
      current(req)
      change(actor.login,type,actor.login,()=>db.prepare('UPDATE users SET salt=?,digest=?,mustChange=0 WHERE id=?')
        .run(salt,digest.toString('hex'),actor.id))
      endSessions(actor.id)
      return session(req,res,actor.id)
    }
    if (actor.role!=='owner') deny()
    const login=username(cmd.login)
    if (type==='disable') {
      const target=db.prepare("SELECT id FROM users WHERE login=? AND role<>'owner' AND NOT disabled").get(login)
      check(target,'Choose an active staff account.')
      change(actor.login,type,login,()=>db.prepare('UPDATE users SET disabled=1 WHERE id=?').run(target.id))
      endSessions(target.id)
      return {disabled:true}
    }
    if (type==='reset') {
      const target=db.prepare("SELECT id FROM users WHERE login=? AND role<>'owner' AND NOT disabled").get(login)
      check(target,'Choose an active staff account.')
      const temporary=token(),salt=token(),digest=await hash(temporary,salt)
      requireActor(req)
      change(actor.login,type,login,()=>db.prepare('UPDATE users SET salt=?,digest=?,mustChange=1 WHERE id=?')
        .run(salt,digest.toString('hex'),target.id))
      endSessions(target.id)
      return {temporary}
    }
    check(type==='invite' && roles.includes(cmd.role),'Choose a staff role.')
    const department=text(cmd.department ?? '','department',false)
    check(Number.isSafeInteger(cmd.entityId) && db.prepare('SELECT id FROM entities WHERE id=?').get(cmd.entityId),'Choose a company.')
    const temporary=token(),salt=token(),digest=await hash(temporary,salt)
    requireActor(req)
    change(actor.login,type,login,()=>db.prepare('INSERT INTO users(login,role,entityId,department,salt,digest,mustChange,created) VALUES(?,?,?,?,?,?,1,?)')
      .run(login,cmd.role,cmd.entityId,department,salt,digest.toString('hex'),now()))
    return {temporary}
  }
  return {requireActor,auth,status:req=>({setup:unclaimed(),actor:current(req,false)})}
}
