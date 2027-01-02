// The browser sends only STUN binding requests to discover its mapped
// address. Do not accept a TURN URL, even from a stale deployment.
export const protocol='direct-5'
export const defaultStun='stun:stun.cloudflare.com:3478'
export function stunUrl(value){
  if(!value||value==='off')return undefined
  const match=typeof value==='string'&&/^stun:([a-z0-9.-]+|\[[a-f0-9:]+\])(?::(\d{1,5}))?$/i.exec(value)
  if(!match||match[2]&&(+match[2]<1||+match[2]>65535))throw Error('只支持 stun:主机名:端口，或 off')
  return value
}
export function directCandidate(line){
  return typeof line==='string'&&line.length<1600&&!/[\r\n\0]/.test(line)&&
    /^candidate:\S+ \d+ (?:udp|tcp) \d+ \S+ \d+ typ (?:host|srflx|prflx)(?: |$)/i.test(line)&&
    !/\btyp\s+relay\b/i.test(line)
}
export function directDescription(sdp){
  if(typeof sdp!=='string'||sdp.length>=24000||!sdp.startsWith('v=0')||/\btyp\s+relay\b/i.test(sdp))return false
  const lines=sdp.split(/\r\n|\r|\n/)
  const media=lines.filter(l=>l.startsWith('m='))
  return media.length===1&&media[0].startsWith('m=application ')&&
    lines.every(l=>!l.startsWith('a=candidate:')||directCandidate(l.slice(2)))
}
