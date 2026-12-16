export const MAX_ROUNDS=10, ROUND_SECONDS=300, INTERMISSION=5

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
