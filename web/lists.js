const size=100

export function pageRows(rows,page,format) {
  const pages=Math.ceil(rows.length/size)
  const index=Math.max(0,Math.min(page,pages-1))
  const start=index*size
  const visible=rows.slice(start,start+size)
  return {index,pages,start,end:start+visible.length,body:format?visible.map(format):visible}
}

export function lists(table) {
  const views=new Map()
  function render(label,columns,rows,empty,format) {
    views.delete(label)
    if (rows.length<=size) return table(columns,format?rows.map(format):rows,empty)
    function show(page) {
      const {index,pages,start,end,body}=pageRows(rows,page,format)
      const options=Array.from({length:pages},(_,n)=>`<option ${n===index?'selected':''}>${n+1}</option>`)
      return `<div class="pages">
        <span role="status">${start+1}–${end} of ${rows.length} ${label}</span>
        <button type="button" data-step="-1" ${index===0?'disabled':''}>Previous</button>
        <label>Page <select>${options.join('')}</select> of ${pages}</label>
        <button type="button" data-step="1" ${index===pages-1?'disabled':''}>Next</button>
      </div>${table(columns,body,empty)}`
    }
    views.set(label,show)
    return `<div role="region" aria-label="${label}" data-list="${label}">${show(0)}</div>`
  }
  function change(control) {
    const host=control.closest('[data-list]')
    const select=host.querySelector('.pages select')
    const step=Number(control.dataset.step || 0)
    host.innerHTML=views.get(host.dataset.list)(Number(select.value)-1+step)
    const target=host.querySelector(`[data-step="${step}"]:enabled`) ?? host.querySelector('.pages select')
    target.focus({preventScroll:true})
    host.scrollIntoView({block:'start'})
  }
  return {render,change,clear:()=>views.clear()}
}
