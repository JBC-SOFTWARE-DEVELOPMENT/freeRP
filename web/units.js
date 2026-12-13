function invalid(message) {
  throw Object.assign(new Error(message),{status:400})
}

// Item settings, imports and the posting service use the same conversion rules.
export function unitChoices({unit,pack,conversions=''}) {
  const choices=[{key:'',label:unit,factor:1}]
  if (pack>1) choices.push({key:'@pack',label:'Standard pack',factor:pack})
  if (!conversions) return choices
  if (typeof conversions!=='string' || conversions.length>120) invalid('Use up to 120 characters for additional units.')
  const names=new Set([unit.toLowerCase(),'standard pack'])
  for (const entry of conversions.split(';')) {
    const match=/^([^=;]+?)\s*=\s*(\d+)$/.exec(entry.trim())
    if (!match || !/^[\p{L}\p{N}]/u.test(match[1]) || +match[2]<2 || +match[2]>1000000)
      invalid('Use a name and 2 to 1,000,000 whole base units for each size. Example — Box=6; Case=24.')
    const label=match[1]
    if (names.has(label.toLowerCase())) invalid('Use different names for the base unit, standard pack and each additional unit.')
    names.add(label.toLowerCase())
    choices.push({key:label,label,factor:+match[2]})
  }
  return choices
}

export function conversion(item,key='') {
  const choice=unitChoices(item).find(c=>c.key===key)
  if (!choice) invalid('Choose a unit configured for this item.')
  return choice
}

export function unitOptions(item,option) {
  return unitChoices(item).map(c=>option(c.key,c.key?c.label+' · '+c.factor+' '+item.unit:c.label)).join('')
}

export function entered(e) {
  return e.enteredUnit ? (e.qty/e.unitFactor)+' × '+e.enteredUnit+' ('+e.unitFactor+' each)' : ''
}

export function bindUnits(item,select,quantity,redraw) {
  const initial=quantity.value
  let changed=false
  quantity.oninput=()=>{changed=true}
  select.onchange=()=>{
    if (!changed && initial) {
      const factor=conversion(item,select.value).factor
      quantity.value=initial%factor ? '' : initial/factor
      if (!quantity.value) quantity.focus()
    }
    redraw()
  }
}
