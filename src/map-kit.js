// All footprints are in world coordinates. Top and bottom are absolute y
// coordinates, so a bridge can have a playable lane above and below it.
export const rect=(x,z,w,d)=>({x,z,w,d})
export const item=(kind,x,z,w,d,h,bottom=0)=>({...rect(x,z,w,d),kind,h,bottom})
export const hall=(x,z,w,d,h=7)=>item('hall',x,z,w,d,h)
export const block=(x,z,w,d,h=3.1)=>item('block',x,z,w,d,h)
export const crate=(x,z,s=2.3)=>item('crate',x,z,s,s,s)
export const low=(x,z,w,d)=>item('low',x,z,w,d,.92)
export const deck=(x,z,w,d,h)=>item('deck',x,z,w,d,h)
export const bridge=(x,z,w,d,h)=>item('walk',x,z,w,d,h,h-.55)
export const ladder=(x,z,dx,dz,h)=>({x,z,dx,dz,h})
export const passage=(x,z,axis,width,length,ramp,depth=3.3)=>({x,z,axis,width,length,ramp,depth})
// A pair picks independent entries when the two street fronts are asymmetric.
export const bases=(...xs)=>[1,-1].map((sign,team)=>xs.map((x,i)=>({
  x:Array.isArray(x)?x[team]:x*sign,z:sign*(21.4-(i%2)*.85)
})))


export const wall=(x,z,w,d,h=2.85)=>item('wall',x,z,w,d,h)
