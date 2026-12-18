import {weapons, kinds, modules, cores, coreOf, modsOf, damageOf, damageText} from './gear.js'

const sign=value=>value>0?'+'+value:String(value).replace('-','−')

export function damageLabel(w,kit) {
  return `<b class="damage-label ${coreOf(kit)}">伤害 ${damageText(w,kit)}</b>`
}

export function coreControls(w,kit,actions,change,price=()=>{}) {
  const current=coreOf(kit)
  const delta=damageOf(w,kit)-w.damage
  const total=w.pellets>1?`<small>全中 ${damageOf(w,kit)*w.pellets}</small>`:''
  const options=Object.entries(cores).map(([id,core])=>{
    actions[id]=()=>change([...kit.filter(k=>Object.hasOwn(modules,k)),...(id==='standard'?[]:[id])])
    const changeInDamage=damageOf(w,[id])-w.damage
    const speed=Math.round((core.speed-1)*100)
    return `<button class="core-choice ${id}" data-action="${id}" aria-pressed="${id===current}">
      <strong>${core.name} ${changeInDamage?sign(changeInDamage):'±0'}</strong>
      <small>${speed?'移速 '+sign(speed)+'%':'原始移速'}</small>
      ${price(id)??''}
    </button>`
  }).join('')
  return `<div class="core-config">
    <div class="damage-stat ${current}" aria-live="polite">
      <span>${w.pellets>1?'单颗伤害 × 数量':'核心伤害'}</span>
      ${delta?'<del>'+damageText(w)+'</del> → ':''}<strong>${damageText(w,kit)}</strong>${total}
    </div>
    <div class="core-grid" role="group" aria-label="伤害核心，三选一">${options}</div>
  </div>`
}

export function damageTable(gear) {
  const rows=Object.values(weapons).map(w=>{
    const kit=modsOf(gear,w)
    const values=Object.keys(cores).map(id=>`<td>${id==='standard'||w.mode?damageText(w,[id]):'—'}</td>`).join('')
    return `<tr data-weapon="${w.id}">
      <th scope="row">${w.name}<small>${kinds[w.kind]}</small></th>
      ${values}<td class="${coreOf(kit)}"><b>${damageText(w,kit)}</b></td>
    </tr>`
  }).join('')
  return `<p class="damage-note">当前列跟随本次配装。霰弹显示单颗伤害 × 数量，脉冲弹显示最高值。实战还会计算命中部位和护甲。</p>
    <div class="damage-scroll" tabindex="0"><table class="damage-table">
    <thead><tr><th>装备</th><th>标准</th><th class="flare">耀斑</th><th class="drift">流光</th><th>当前</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`
}
