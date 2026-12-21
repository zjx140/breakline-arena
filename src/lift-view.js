import * as T from 'three'
import {batch,stencils,texture,canvas} from './arena.js'
import {FLOOR,DOOR,CLEAR,THRESHOLD,liftName,panelY,freshLifts} from './lifts.js'

const sides=[-1,1],ink=0x0d2032,chrome=0xbacbd3,amber=0xffb850,aqua=0x6bf5ff
const matte=()=>new T.MeshLambertMaterial({vertexColors:true})
const lit=()=>new T.MeshBasicMaterial({vertexColors:true})

// Geometry uses the same local axes as the collision model. A door splits
// into two telescoping leaves. The back panel and selected buttons travel
// with the car, the call switches and door frames stay on their floors.
export function buildLifts(scene,level,c){
  const atlas=stencils()
  const text=new T.MeshBasicMaterial({vertexColors:true,map:texture(atlas.ctx),alphaTest:.25})
  const rigs=level.shafts.map((s,i)=>{
    const shell=new T.Group(),cabin=new T.Group()
    shell.name='lift-'+liftName(i)
    cabin.name='cabin-'+liftName(i)
    shell.position.set(s.x,0,s.z)
    shell.rotation.y=Math.atan2(s.dx,s.dz)
    scene.add(shell)
    shell.add(cabin)
    const m=batch(),e=batch(),labels=batch()
    const label=(u,y,v,w,h,name,color=0xffffff)=>labels.sign(u,y,v,w,h,0,color,atlas.tile(name))
    const display=canvas(384,96),led=texture(display)
    led.generateMipmaps=false
    led.minFilter=T.LinearFilter
    const displayMat=new T.MeshBasicMaterial({map:led})
    function screen(parent,x,y,z,width){
      const panel=new T.Mesh(new T.PlaneGeometry(width,width/4),displayMat)
      panel.position.set(x,y,z)
      parent.add(panel)
    }
    function button(parent,x,y,z,w,h){
      const led=new T.Mesh(new T.BoxGeometry(w,h,.041),new T.MeshBasicMaterial({color:aqua}))
      led.position.set(x,y,z)
      parent.add(led)
      return led
    }
    // Clad all four faces, except the clear 2.68 m opening at each stop.
    const H=FLOOR*level.floors.length
    m.block(0,H/2,-THRESHOLD,4.4,H,.24,c.wall)
    for(const side of sides){
      m.block(side*THRESHOLD,H/2,0,.24,H,3.92,c.wall)
      m.block(side*1.77,H/2,THRESHOLD,.86,H,.24,c.trim)
      m.block(side*1.375,H/2,2.213,.074,H,.084,chrome)
      m.block(side*2.12,H/2,2.213,.102,H,.062,c.accent)
    }
    const stops=level.floors.map((name,floor)=>{
      const y=floor*FLOOR
      m.block(0,y+CLEAR+(FLOOR-CLEAR)/2,THRESHOLD,DOOR*2,FLOOR-CLEAR,.24,c.trim)
      m.block(0,y+3.57,2.223,4.16,1.02,.088,ink)
      m.block(0,y+3.09,2.28,2.82,.12,.184,chrome)
      e.block(0,y+3.02,2.37,2.53,.056,.055,0xffefce)
      e.block(0,y+4.056,2.29,4.13,.036,.063,c.light)
      screen(shell,0,y+3.59,2.277,2.35)
      // Wayfinding on the back of the core is visible across the atrium.
      m.block(0,y+2.14,-2.228,3.16,3.76,.087,c.trim)
      labels.sign(0,y+2.43,-2.281,1.64,1.34,Math.PI,c.light,atlas.tile((floor+1)+'F'))
      labels.sign(0,y+1.34,-2.287,2.14,.33,Math.PI,0xfff6d9,atlas.tile(name))
      for(const side of sides){
        e.block(side*1.62,y+2.15,-2.221,.073,3.83,.079,c.light)
        m.block(side*1.94,y+2.15,-2.24,.218,4.22,.103,c.accent)
      }
      label(-1.72,y+3.57,2.279,.46,.58,liftName(i),c.light)
      label(1.72,y+3.57,2.279,.52,.36,(floor+1)+'F')
      label(-1.76,y+1.9,2.22,.42,.47,'↕',c.light)
      label(-1.76,y+1.43,2.22,.52,.23,'电梯')
      m.block(1.72,y+1.33,2.24,.58,1.09,.073,ink)
      const call=button(shell,1.72,y+1.26,2.288,.427,.45)
      label(1.72,y+1.26,2.321,.245,.29,'↕',ink)
      label(1.72,y+1.67,2.30,.36,.136,'呼叫')
      for(const side of sides){
        m.block(side*2.23,y+2.55,0,.092,.89,2.54,c.trim)
        m.block(side*2.23,y+.16,0,.09,.32,4.3,c.trim)
        e.block(side*2.272,y+2.96,0,.021,.076,2.47,c.light)
        labels.sign(side*2.284,y+2.5,0,1.78,.47,side*Math.PI/2,c.light,atlas.tile('LIFT  '+liftName(i)))
        m.block(side*1.32,y+.02,2.67,.09,.03,.85,ink)
      }
      m.block(0,y+.013,2.34,2.68,.025,.34,chrome)
      e.block(0,y+.034,2.455,2.55,.016,.06,c.light)
      const panels=sides.map(side=>{
        const b=batch()
        b.block(0,0,0,DOOR,CLEAR-.008,.212,chrome)
        for(const f of sides){
          b.block(0,.13,f*.11,DOOR-.085,2.38,.017,c.metal)
          b.block(-side*(DOOR/2-.034),0,f*.115,.047,CLEAR-.012,.021,ink)
          b.block(-side*.55,0,f*.122,.038,CLEAR-.085,.025,c.accent)
          b.block(0,-.98,f*.128,DOOR-.22,.055,.022,ink)
          b.block(0,.53,f*.126,.66,.27,.018,ink)
          b.block(0,.53,f*.141,.55,.156,.019,0x377492)
          for(let k=-2;k<=2;k++)b.block(k*.118,-1.17,f*.121,.082,.025,.029,ink)
        }
        const leaf=b.finish(shell,matte(),true,true)
        leaf.position.set(side*DOOR*.5,y+CLEAR/2,THRESHOLD)
        return leaf
      })
      return {panels,call}
    })
    m.finish(shell,matte(),true,true)
    e.finish(shell,lit());labels.finish(shell,text)
    const walls=batch(),trim=batch(),mark=batch()
    walls.block(0,-.11,0,4.08,.22,4.08,ink)
    walls.block(0,.006,0,3.7,.012,3.7,c.tile)
    walls.block(0,CLEAR+.09,0,4.08,.18,4.08,ink)
    trim.block(0,CLEAR-.023,0,2.74,.052,2.56,0xfff4dd)
    walls.block(0,CLEAR-.054,0,.075,.035,2.62,ink)
    walls.block(0,1.52,-1.943,3.91,3.04,.034,c.metal)
    for(const side of sides){
      walls.block(1.944*side,1.52,0,.035,3.041,3.92,c.metal)
      walls.block(side*1.864,1,0,.073,.08,3.5,chrome)
      for(let j=-1;j<=1;j++)walls.block(side*1.922,1.47,j*1.27,.028,2.97,.055,c.trim)
      trim.block(side*1.913,2.81,0,.016,.065,3.76,c.light)
      walls.block(side*1.02,1.5,-1.912,.67,2.97,.041,c.trim)
      trim.block(side*1.35,1.48,-1.886,.041,2.94,.032,c.light)
      walls.block(side*1.78,.018,0,.058,.019,3.56,c.accent)
    }
    walls.block(0,1.55,-1.904,1.3,2.54,.069,ink)
    screen(cabin,0,2.51,-1.858,1.14)
    mark.sign(-1.02,1.68,-1.853,.37,.6,0,c.light,atlas.tile(liftName(i)))
    mark.sign(1.02,1.68,-1.853,.4,.48,0,c.light,atlas.tile('↕'))
    mark.sign(0,.48,-1.847,.84,.18,0,chrome,atlas.tile('选择楼层'))
    const keys=level.floors.map((_,n)=>{
      const y=panelY(n,level.floors.length)
      const key=button(cabin,0,y,-1.85,.98,.298)
      mark.sign(0,y,-1.815,.33,.184,0,ink,atlas.tile((n+1)+'F'))
      return key
    })
    walls.finish(cabin,matte(),false,true);trim.finish(cabin,lit());mark.finish(cabin,text)
    let last
    return car=>{
      cabin.position.y=car.y
      const current=Math.round(car.y/FLOOR)
      const dir=car.phase==='moving'?(car.to>car.at?'▲':'▼'):car.door>0?'◀ ▶':'◆'
      const key=dir+current
      if(last!==key){
        display.fillStyle='#091723';display.fillRect(0,0,384,96)
        display.font='900 76px Arial';display.textAlign='center'
        display.fillStyle=car.door>0?'#8dffbe':'#83f6ff'
        display.fillText(dir+'  0'+(current+1),192,75)
        led.needsUpdate=true;last=key
      }
      for(const [n,stop] of stops.entries()){
        const open=car.at===n?car.door:0
        const color=car.queue.includes(n)||car.phase==='moving'&&car.to===n?amber:open>0?0x78ffab:aqua
        keys[n].material.color.setHex(color)
        stop.call.material.color.setHex(color)
        for(let j=0;j<2;j++){
          const leaf=stop.panels[j]
          leaf.position.x=sides[j]*DOOR*(1+open)*.5
          leaf.scale.x=Math.max(.001,1-open)
          leaf.visible=open<.999
        }
      }
    }
  })
  const idle=freshLifts(level)
  return cars=>rigs.forEach((draw,i)=>draw((cars??idle)[i]))
}
