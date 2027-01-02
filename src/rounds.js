export const MAX_ROUNDS=10, ROUND_SECONDS=300, INTERMISSION=180
export const KILL_SHOT_SECONDS=1.75
// Zero always means live play. An expired loadout timer must still block
// input, combat simulation, respawn charges and the next round's clock.
export const AWAITING_READY=-1

export function validBreak({intermission,readyIds=[],breakIntro=0,breakSeconds,players,finished,round,rounds,roundCount}){
  if(!Array.isArray(rounds)||rounds.length!==round-(intermission||finished?0:1))return false
  if(intermission&&(finished||round>=roundCount))return false
  if(intermission!==AWAITING_READY&&(!Number.isFinite(intermission)||intermission<0||intermission>INTERMISSION))return false
  if(breakSeconds!==undefined&&breakSeconds!==Math.max(0,intermission))return false
  if(!Number.isFinite(breakIntro)||breakIntro<0||breakIntro>KILL_SHOT_SECONDS||breakIntro&&intermission!==INTERMISSION)return false
  if(!Array.isArray(readyIds)||readyIds.length>players.length||readyIds.length&&!intermission)return false
  return readyIds.every((id,i)=>Number.isInteger(id)&&(!i||id>readyIds[i-1])&&players[id]?.bot===false)
}

export function roundCount(value){
  return Number.isInteger(value)&&value>=1&&value<=MAX_ROUNDS?value:1
}

export function outcomeFor(score,team){
  const difference=score[team]-score[1-team]
  return difference>0?'win':difference<0?'loss':'draw'
}

// Keep one authoritative list of completed rounds. The same totals work
// for a local match, a room snapshot and a player joining between rounds.
export function tally(rounds){
  const wins=[0,0]
  let draws=0,elapsed=0
  for(const {score,duration} of rounds){
    if(score[0]===score[1])draws++
    else wins[Number(score[1]>score[0])]++
    elapsed+=duration
  }
  return {wins,draws,elapsed:Math.round(elapsed*1000)/1000}
}
