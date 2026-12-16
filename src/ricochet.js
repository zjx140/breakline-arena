import {HALF_X,HALF_Z} from './level.js'
import {cover} from './terrain.js'

// A short glint at the contact, with no secondary contact or gameplay hit.
export const GLINT_LENGTH=.32
const GAP=.0001

function rim(level,x,y,z,dx,dz){
  // The open sky above a perimeter wall has no contact effect.
  const side=Math.abs(Math.abs(x)-HALF_X)<1e-6
  const height=level.id==='harbor'?(side?1.16:Math.abs(x)<7.5?4.8:3.2):
    level.id==='garden'?3.2:level.id==='canyon'?2.56:1.62
  if(y<0||y>height)return null
  return {nx:side?-Math.sign(dx):0,ny:0,nz:side?0:-Math.sign(dz),
    surface:level.id==='neon'||(level.id==='harbor'&&side)?'metal':'stone'}
}

// Pure presentation data. Only scene geometry is available to this function.
export function reflectionPath(level,first,face,dx,dy,dz,distance,atEdge){
  const path=[first]
  if(!face.surface&&atEdge)face=rim(level,first.x,first.y,first.z,dx,dz)
  if(!face?.surface||distance<GAP)return path
  Object.assign(first,face)
  const {nx,ny,nz}=face
  const dot=dx*nx+dy*ny+dz*nz
  if(dot>=-1e-7)return path
  dx-=2*dot*nx
  dy-=2*dot*ny
  dz-=2*dot*nz
  const x=first.x+dx*GAP,y=first.y+dy*GAP,z=first.z+dz*GAP
  const side=dx?((dx>0?HALF_X:-HALF_X)-x)/dx:Infinity
  const end=dz?((dz>0?HALF_Z:-HALF_Z)-z)/dz:Infinity
  const span=cover(x,y,z,dx,dy,dz,Math.min(GLINT_LENGTH-GAP,side,end),level)
  if(span>GAP)path.push({x:x+dx*span,y:y+dy*span,z:z+dz*span})
  return path
}
