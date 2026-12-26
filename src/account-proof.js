import {validateGear} from './gear.js'

// Bind consent to a room-specific route, gear, maximum cost and the
// discount actually shown at checkout. Peers only receive the proof.
export function approvalText(game,route,gear,round,cost,discount){
  return JSON.stringify([game,route,validateGear(gear),round,cost,discount])
}

export async function approveGear(link,gear,round,cost,discount){
  if(!link.approvalKey||!globalThis.crypto?.subtle)throw Error('请通过中心服务器的 HTTPS 入口确认换装')
  const bytes=s=>new TextEncoder().encode(s)
  const key=await crypto.subtle.importKey('raw',bytes(link.approvalKey),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const message=approvalText(link.mesh.game,link.id,gear,round,cost,discount)
  const mac=await crypto.subtle.sign('HMAC',key,bytes(message))
  return {round,cost,discount,mac:Array.from(new Uint8Array(mac),n=>n.toString(16).padStart(2,'0')).join('')}
}
