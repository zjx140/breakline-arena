// The anchor is the high edge of a stair or ramp. dx,dz point uphill.
// Keep the walking surface, individual treads and collision faces together.
export function ascent(kind,x,z,dx,dz,h,length,width=3.2,material='metal'){
  const steps=kind==='stairs'?Math.ceil(h/.20):0
  return {kind,x:x-dx*length/2,z:z-dz*length/2,dx,dz,h,length,width,material,steps,
    w:dx?length:width,d:dz?length:width,bottom:0}
}
export const runAt=(a,x,z)=>(x-a.x)*a.dx+(z-a.z)*a.dz+a.length/2
export const pointOn=(a,run)=>({x:a.x+(run-a.length/2)*a.dx,z:a.z+(run-a.length/2)*a.dz})
const clamp=(n,max)=>Math.max(0,Math.min(n,max))

export function treads(a){
  const span=a.length/a.steps
  return Array.from({length:a.steps},(_,i)=>({
    ...pointOn(a,span*(i+.5)),kind:'step',material:a.material,bottom:a.bottom,h:a.bottom+(i+1)*a.h/a.steps,
    w:a.dx?span:a.width,d:a.dx?a.width:span
  }))
}

// Characters glide over the stair nosings. A point (e.g. dropped equipment)
// rests on the actual tread. Blend into the landing within one foot radius.
export function ascentHeight(a,x,z,r=0){
  let u=runAt(a,x,z)
  if(!r&&a.steps)return a.bottom+Math.ceil(clamp(u,a.length)*a.steps/a.length)*a.h/a.steps
  if(r>0)u+=a.steps?r:clamp((u-a.length+4*r)/3,r)
  return a.bottom+clamp(u,a.length)*a.h/a.length
}

// A solid wedge is its bounding box clipped by the inclined top plane.
// The box entry already accounts for rays through the sides and high face.
export function rampEntry(a,entry,x,y,z,dx,dy,dz){
  const k=a.h/a.length
  const rate=(dx*a.dx+dz*a.dz)*k-dy
  const gap=y-runAt(a,x,z)*k
  if(gap-entry*rate<=1e-8)return entry
  if(rate<=0)return Infinity
  const hit=gap/rate
  return Math.abs(x+dx*hit-a.x)<=a.w/2+1e-8&&Math.abs(z+dz*hit-a.z)<=a.d/2+1e-8?hit:Infinity
}

// Nearest point in the longitudinal/vertical section of a wedge. Retain
// the lateral distance from the box so a glancing edge hit has a 3D normal.
export function rampDistance(a,x,y,z){
  const u=runAt(a,x,z),s=a.h/a.length
  let v=clamp(u,a.length),h=clamp(y,a.h)
  if(h>v*s){
    v=clamp((u+y*s)/(1+s*s),a.length)
    h=s*v
  }
  return [(u-v)*(a.dx||a.dz),y-h]
}
