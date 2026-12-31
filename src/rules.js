// Shared simulation clock for match rules and trajectory previews.
export const STEP=1/60
export const TEAM_POINTS=3600
export const MAX_HP=100, RESPAWN=3, SPAWN_PROTECTION=2, LOW_HP=25
export const REJOIN_SECONDS=60
export const ROOM_WAIT_MS=3*60*1000
export const ROOM_SIZE=10
export const STREAK_START=3, STREAK_CAP=10
export const DEFAULT_BONUS=Object.freeze({base:10,step:5})
export const BONUS_LIMITS={base:100,step:50}
export function bonusSettings(value) {
  const valid=k=>Number.isInteger(value?.[k])&&value[k]>=1&&value[k]<=BONUS_LIMITS[k]
    ? value[k] : DEFAULT_BONUS[k]
  return {base:valid('base'),step:valid('step')}
}
export function streakBonus(count,rule=DEFAULT_BONUS) {
  if(count<STREAK_START)return 0
  return rule.base+(Math.min(count,STREAK_CAP)-STREAK_START)*rule.step
}
// Percentages are integer game stats. The middle tier preserves legacy saves.
export const armorTypes=[
  {tier:1,name:'超轻甲',capacity:20,absorb:30,speed:116},
  {tier:2,name:'轻型甲',capacity:35,absorb:40,speed:108},
  {tier:3,name:'标准甲',capacity:50,absorb:50,speed:100},
  {tier:4,name:'重型甲',capacity:65,absorb:60,speed:92},
  {tier:5,name:'堡垒甲',capacity:80,absorb:70,speed:84}
]
export const DEFAULT_TIER=3
export function armorFor(tier){
  return Number.isInteger(tier)&&tier>=1&&tier<=armorTypes.length
    ? armorTypes[tier-1] : armorTypes[DEFAULT_TIER-1]
}
export const DEFAULT_ARMOR=armorFor(DEFAULT_TIER).capacity
export const absorbedDamage=(raw,remaining,tier)=>
  Math.min(remaining,Math.floor(raw*armorFor(tier).absorb/100))
export const regions={
  head: {label:'头部',factor:2.1},
  chest:{label:'胸部',factor:1.15},
  core: {label:'腹部',factor:1},
  arms: {label:'手臂',factor:.8},
  legs: {label:'腿部',factor:.65},
  blade:{label:'近战',factor:1},
  orb:  {label:'脉冲',factor:1}
}

// Apply the armor split once per target, including simultaneous pellet hits.
export function resolveDamage(target,hits) {
  let total=0,most=0,part
  for(const [id,base] of Object.entries(hits)){
    const weighted=base*regions[id].factor
    total+=weighted
    if(weighted>most){most=weighted;part=id}
  }
  const raw=Math.round(total)
  const absorbed=absorbedDamage(raw,target.armor,target.armorTier)
  const amount=Math.min(target.hp,raw-absorbed)
  target.armor-=absorbed
  target.hp-=amount
  return {part,amount,absorbed,critical:part==='head',kill:target.hp===0}
}
