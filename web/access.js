const url='/api/v1/session'
const channel=new BroadcastChannel('freerp-session')
channel.onmessage=()=>location.reload()
window.addEventListener('pageshow',event=>{ if (event.persisted) location.reload() })
let timeout
export function touch() {
  clearTimeout(timeout)
  timeout=setTimeout(()=>location.reload(),30*60*1000)
}

export async function auth(headers,cmd) {
  const response=await fetch(url,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(cmd)})
  const result=await response.json()
  if (!response.ok) throw Error(result)
  if (['login','password','logout','setup'].includes(cmd.type)) {
    document.body.replaceChildren()
    channel.postMessage('changed')
    location.reload()
  }
  return result
}

const pass=(key,label,existing=false)=>`<label>${label}<input type="password" name="${key}" required
  minlength="15" maxlength="256" autocomplete="${existing?'current-password':'new-password'}"></label>`
export const changeFields=()=>pass('previous','Current or temporary passphrase',true)+
  pass('password','New passphrase')+pass('confirm','Repeat new passphrase')

export async function signIn(headers,logo) {
  const response=await fetch(url,{headers})
  if (!response.ok) throw Error('Unable to reach the local server.')
  const {actor,setup,copy}=await response.json()
  if (copy) {
    const banner=document.createElement('div')
    banner.className='copy-banner'
    banner.textContent=copy+' · Changes stay in this copy'
    document.body.prepend(banner)
  }
  if (actor) {
    headers['X-freeRP-Session']=actor.nonce
    if (!actor.mustChange) {
      touch()
      return actor
    }
  }
  const type=setup?'setup':actor?'password':'login'
  const title=setup?'Create owner account':actor?'Choose a passphrase':'Sign in'
  document.title=title+' · freeRP'
  document.body.className='gate'
  const main=document.querySelector('main')
  main.innerHTML=`<div class="brand">${logo}freeRP</div>
    <section><h1>${title}</h1>
    ${setup?'<p>Open <b>setup-code.txt</b> in the data folder shown in the freeRP startup window. '+(copy?'Use the folder for this copy.':'The default is <b>.freerp</b> inside your home folder.')+' Copy the one-time code here.</p><p>Save your owner passphrase somewhere safe. This preview cannot reset it.</p>':''}
    ${type!=='login'?'<p>Use a private passphrase of at least 15 characters. Your account stays on this computer.</p>':''}
    <form method="post">
      ${setup?'<label>One-time setup code<input name="code" autocomplete="off" type="password" required></label>':''}
      ${actor?changeFields():`<label>Username<input name="login" autocomplete="username" required maxlength="80"></label>
        ${pass('password','Passphrase',!setup)}${setup?pass('confirm','Repeat passphrase'):''}`}
      <p role="alert"></p><button class="primary">${title}</button>
    </form>${actor?'<button id="cancel-access">Sign out</button>':''}</section>
    <p>Self-hosted · No seat limits · No subscription</p>`
  const form=main.querySelector('form')
  form.querySelector('input').focus()
  if (actor) main.querySelector('#cancel-access').onclick=()=>auth(headers,{type:'logout'})
  form.onsubmit=async e=>{
    e.preventDefault()
    const fields=Object.fromEntries(new FormData(form))
    const button=form.querySelector('button')
    if (button.disabled) return
    button.disabled=true
    try {
      if (type!=='login' && fields.confirm!==fields.password) throw Error('Passphrases must match.')
      delete fields.confirm
      await auth(headers,{type,...fields})
    } catch(error) {
      form.querySelector('[role=alert]').textContent=error.message
      button.disabled=false
    }
  }
  return null
}
