import {armorFor} from './rules.js'

// Abstract game values only. The arena has a shared loadout pool for both sides.
export const kinds = {
  rifle:'步枪', smg:'冲锋枪', sniper:'狙击枪', shotgun:'霰弹枪',
  heavy:'机枪', pistol:'手枪', blade:'近战', orb:'投掷物'
}
// Fictional arena tuning. All three modules work independently.
export const modules = {
  focus:{name:'聚焦镜',short:'聚焦',description:'瞄准散布 −35%',factor:.65},
  steady:{name:'稳定芯片',short:'稳定',description:'后坐力 −40%',factor:.60},
  quiet:{name:'消音器',short:'消音',description:'降低枪声与尾音'}
}
const moduleIds=Object.keys(modules)
// One optional arcade core per item, separate from the three utility slots.
export const cores={
  standard:{name:'标准',speed:1},
  flare:{name:'耀斑',speed:.92},
  drift:{name:'流光',speed:1.08}
}
// Per-hit game point adjustments [flare, drift]. A multi-hit shot uses
// the same adjustment for each of its hits, before armor and region scoring.
const corePoints={
  ak:[4,-4],m4:[4,-3],m4s:[4,-5],aug:[3,-3],sg:[4,-4],galil:[3,-4],famas:[4,-3],
  mp9:[3,-2],mac:[3,-3],mp7:[3,-4],mp5:[3,-3],ump:[4,-4],p90:[2,-3],bizon:[2,-2],
  awp:[9,-12],scout:[8,-9],scar:[6,-7],g3:[7,-7],
  nova:[2,-2],mag:[2,-3],xm:[1,-2],saw:[3,-2],
  negev:[3,-3],m249:[3,-4],
  usp:[4,-4],glock:[3,-3],deagle:[6,-7],p250:[5,-4],p2k:[4,-3],
  five:[4,-4],tec:[3,-4],cz:[3,-3],dual:[3,-4],r8:[7,-9]
}
export function coreOf(mods=[]){
  const flare=mods.includes('flare'),drift=mods.includes('drift')
  return flare===drift?'standard':flare?'flare':'drift'
}
export function damageOf(w,mods=[]) {
  const core=coreOf(mods)
  if(core==='standard'||!w.mode)return w.damage
  return w.damage+corePoints[w.id][core==='flare'?0:1]
}
export function damageText(w,mods=[]) {
  const value=damageOf(w,mods)
  if(w.kind==='orb')return '最高 '+value
  return w.pellets>1?value+'×'+w.pellets:String(value)
}
// Pulse strength, horizontal drift and spring return are independent of fire rate.
const profiles={
  rifle:  {mode:'auto',   lift:.015, drift:.0046, returnRate:5.6},
  smg:    {mode:'auto',   lift:.009, drift:.0030, returnRate:7.5},
  heavy:  {mode:'auto',   lift:.019, drift:.0068, returnRate:4.2},
  sniper: {mode:'single', lift:.041, drift:.0022, returnRate:4.7},
  shotgun:{mode:'single', lift:.036, drift:.0080, returnRate:5.2},
  pistol: {mode:'single', lift:.013, drift:.0036, returnRate:7.1}
}
const variants={
  ak:{power:1.16},m4s:{power:.88},p90:{power:.92},ump:{power:1.22},
  deagle:{power:1.65},r8:{power:1.8},cz:{mode:'auto',power:.84},
  glock:{mode:'auto'},five:{mode:'auto'},tec:{mode:'auto'},dual:{mode:'auto'},
  scar:{mode:'auto',power:.62},g3:{mode:'auto',power:.67},
  xm:{mode:'auto',power:.77},scout:{power:.82}
}
export const weapons = {}
function add(kind, rows) {
  for (const [id,name,clip,reserve,damage,delay,spread,load,zoom=1.26,pellets=1] of rows) {
    const profile=profiles[kind], variant=variants[id], power=variant?.power??1
    weapons[id]={id, name, kind, clip, reserve, damage, delay, spread, load, zoom, pellets,
      mode:variant?.mode??profile?.mode, lift:(profile?.lift??0)*power,
      drift:(profile?.drift??0)*power, returnRate:profile?.returnRate??0}
  }
}
add('rifle', [
 ['ak','AK-47',30,90,36,.10,.014,2.0],
 ['m4','M4A4',30,90,33,.09,.011,1.9],
 ['m4s','M4A1-S',20,80,37,.10,.008,1.8],
 ['aug','AUG',30,90,32,.10,.010,2.3,1.75],
 ['sg','SG 553',30,90,35,.115,.009,2.2,1.75],
 ['galil','Galil AR',35,90,30,.09,.017,2.1],
 ['famas','FAMAS',25,90,31,.087,.013,1.7]
])
add('smg', [
 ['mp9','MP9',30,120,23,.069,.024,1.4],
 ['mac','MAC-10',30,100,25,.075,.026,1.5],
 ['mp7','MP7',30,120,27,.08,.019,1.6],
 ['mp5','MP5-SD',30,120,26,.08,.017,1.7],
 ['ump','UMP-45',25,100,33,.093,.022,1.8],
 ['p90','P90',50,100,24,.068,.028,1.9],
 ['bizon','PP-Bizon',64,120,22,.082,.03,2.0]
])
add('sniper', [
 ['awp','AWP',5,30,112,1.4,.06,4.0,3.4],
 ['scout','SSG 08',10,90,82,1.2,.038,3.4,3],
 ['scar','SCAR-20',20,90,61,.28,.045,3.6,2.6],
 ['g3','G3SG1',20,90,64,.31,.048,3.8,2.6]
])
add('shotgun', [
 ['nova','Nova',8,32,17,.85,.090,3.3,1.14,9],
 ['mag','MAG-7',5,32,21,.82,.079,3.1,1.14,8],
 ['xm','XM1014',7,32,14,.35,.080,3.5,1.14,7],
 ['saw','Sawed-Off',7,32,22,.86,.117,3.7,1.14,8]
])
add('heavy', [
 ['negev','Negev',150,300,28,.079,.035,5.2],
 ['m249','M249',100,200,31,.085,.029,4.8]
])
add('pistol', [
 ['usp','USP-S',12,24,35,.19,.010,1.1],
 ['glock','Glock-18',20,120,29,.15,.018,1.0],
 ['deagle','Desert Eagle',7,35,59,.32,.017,1.6],
 ['p250','P250',13,26,37,.17,.016,1.2],
 ['p2k','P2000',13,52,34,.18,.013,1.3],
 ['five','Five-SeveN',20,100,31,.155,.019,1.4],
 ['tec','Tec-9',18,90,33,.15,.02,1.5],
 ['cz','CZ75-Auto',12,12,29,.10,.026,1.7],
 ['dual','Dual Berettas',30,120,28,.135,.022,1.9],
 ['r8','R8 Revolver',8,8,79,.53,.022,1.8]
])
add('blade',[['blade','光刃',1,0,65,.43,0,0,1]])
add('orb',[['orb','脉冲弹',1,0,70,1,0,0,1]])
// These two non-damaging items only exist inside a round. They never
// enter the armory, the damage table, or a player's saved loadout.
export const limitedIds=['smoke','flash']
const sphere={kind:'orb',limited:true,clip:1,reserve:0,delay:.5,damage:0,zoom:1,returnRate:0}
export const equipment={
  ...weapons,
  smoke:{...sphere,id:'smoke',name:'烟雾弹',slot:4,color:'#50e3ff'},
  flash:{...sphere,id:'flash',name:'闪光弹',slot:5,color:'#fff277'}
}
export const defaults={primary:'ak',secondary:'usp'}
export function cleanMods(raw, ids=Object.keys(weapons)) {
  const out={}
  for(const id of ids) {
    const choices=raw?.[id]
    if(!weapons[id]?.mode||!Array.isArray(choices))continue
    const selected=moduleIds.filter(k=>choices.includes(k))
    const core=coreOf(choices)
    if(core!=='standard')selected.push(core)
    if(selected.length)out[id]=selected
  }
  return out
}
export function validateGear(g) {
  const a=weapons[g?.primary], b=weapons[g?.secondary]
  const primary=['rifle','smg','sniper','heavy','shotgun'].includes(a?.kind)?a.id:defaults.primary
  const secondary=b?.kind==='pistol'?b.id:defaults.secondary
  const mods=cleanMods(g?.mods,[primary,secondary])
  const gear={primary,secondary,armorTier:armorFor(g?.armorTier).tier}
  if(Object.keys(mods).length)gear.mods=mods
  return gear
}
export const gearList = p=>[p.primary,p.secondary,'blade','orb',...limitedIds]
export const EMPTY_SLOT=4+limitedIds.length
const unarmed=Object.freeze({id:'empty',kind:'empty',name:'空手',zoom:1,returnRate:0,damage:0})
export const current = p=>equipment[gearList(p)[p.slot]]??unarmed
export function hasSlot(p,slot){
  if(slot===0)return !!p.primary
  if(slot===1)return !!p.secondary
  return slot>=2&&slot<EMPTY_SLOT&&p.ammo[slot]>0
}
export function firstSlot(p){
  for(let i=0;i<EMPTY_SLOT;i++)if(hasSlot(p,i))return i
  return EMPTY_SLOT
}
const none=Object.freeze([])
export const modsOf = (p,w=current(p))=>p.mods?.[w.id]??none
export const modeOf = (w,single=false)=>w.mode==='auto'&&single?'single':w.mode
export const modeName = mode=>mode==='auto'?'自动':mode==='single'?'单发':''
export const recoilScale = mods=>mods.includes('steady')?modules.steady.factor:1
export const focusScale = (mods,aim)=>aim&&mods.includes('focus')?modules.focus.factor:1
export const nameOf = v=>String(v||'').trim().replace(/[<>\x00-\x1f]/g,'').slice(0,12)||'先锋'
