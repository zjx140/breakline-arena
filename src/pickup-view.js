import * as T from 'three'
import {batch} from './arena.js'
import {modules,equipment} from './gear.js'
import {getMap} from './maps.js'
import {DROP_LIFE} from './supplies.js'
import {along,tunnelAt} from './terrain.js'
import {createLootModel} from './models.js'
import {recoveryMark,drawRecoveryMark} from './recovery-mark.js'

const mint=0x49ffaf, violet=0xd488ff, amber=0xffc44a, coral=0xff779c, pale=0xe7fffb
const ink=0x10182b, navy=0x20324a, metal=0x4f6680
const tau=2*Math.PI

// A dark backing makes the luminous strips visible even on snow.
function ring(b,r,y,color,thickness,split=false){
  for(let i=0;i<48;i++){
    if(split&&i%12>=9)continue
    const a=tau*i/48,c=tau*(i+1)/48
    b.bar(r*Math.cos(a),y,r*Math.sin(a),r*Math.cos(c),y,r*Math.sin(c),thickness,color)
  }
}

function supplyCase(b){
  b.block(0,.235,0,1.16,.37,.68,navy,.65)
  b.block(0,.087,0,1.27,.087,.79,ink)
  b.block(0,.39,0,1.234,.05,.756,mint)
  b.block(0,.45,0,1.26,.081,.78,ink)
  b.block(0,.508,0,1.05,.037,.68,metal)
  for(const s of [-1,1]){
    for(const d of [-1,1]){
      b.block(s*.513,.24,d*.34,.132,.36,.11,ink)
      b.block(s*.513,.256,d*.4,.059,.198,.015,mint)
    }
    b.block(s*.52,.5,0,.131,.127,.82,0x00876c)
    b.block(s*.52,.57,0,.088,.018,.63,mint)
    b.block(s*.596,.24,0,.05,.17,.4,ink)
    b.block(s*.625,.244,0,.02,.065,.265,mint)
    b.block(0,.249,s*.354,.61,.217,.03,ink)
    for(const x of [-.16,0,.16])b.block(x,.25,s*.376,.105,.143,.02,mint)
  }
  b.block(0,.535,0,.718,.021,.445,ink)
  for(const x of [-.18,0,.18]){
    b.block(x,.556,0,.122,.025,.29,mint)
    b.block(x,.561,-.154,.078,.029,.03,pale)
  }
}

function hex(b,r,y,color,line){
  for(let i=0;i<6;i++){
    const a=tau*i/6,c=tau*(i+1)/6
    b.bar(r*Math.sin(a),y,r*Math.cos(a),r*Math.sin(c),y,r*Math.cos(c),line,color)
  }
}

// Raised medallions echo the three module icons in the inventory.
function moduleToken(id,mat){
  const b=batch()
  b.tube(0,0,0,.34,.34,.094,ink,6)
  hex(b,.32,.041,coral,.04)
  hex(b,.264,.05,0x813556,.017)
  if(id==='focus'){
    for(const r of [.10,.206])for(const s of [-1,1])for(const j of [-1,1])
      b.bar(s*r,.064,0,0,.064,r*j,.032,0x61e8ff)
  }else if(id==='steady'){
    hex(b,.208,.064,0xffc66a,.029)
    for(const s of [-1,0,1])b.block(0,.064,s*.065,s===0?.234:.15,.032,.029,0xffdf88)
  }else{
    for(let i=-2;i<=2;i++)
      b.block(.077*i,.064,0,.042,.044,.38-.125*Math.abs(i),0xceafff)
  }
  return b.finish(new T.Group(),mat).geometry
}

function recoveryModel(type,mat){
  const b=batch(),accent=recoveryMark(type).color
  if(type==='health'){
    // Hinged trauma case with a raised handle and a high-contrast cross.
    b.block(0,-.04,0,.82,.45,.34,ink)
    b.block(0,-.04,0,.74,.51,.29,0x137957)
    b.block(0,-.04,0,.77,.40,.36,0x20b966)
    b.block(0,.304,0,.32,.057,.086,navy)
    for(const s of [-1,1]){
      b.block(s*.14,.253,0,.055,.11,.08,navy)
      b.block(s*.285,.162,0,.084,.12,.39,metal)
      b.block(s*.285,.17,.201,.062,.038,.022,accent)
      b.block(s*.375,-.224,0,.10,.102,.375,navy)
      b.block(s*.413,-.02,0,.028,.163,.19,accent)
    }
    b.block(0,-.035,.188,.418,.376,.04,0x093c37)
    b.block(0,-.035,.214,.108,.310,.022,pale)
    b.block(0,-.035,.214,.31,.108,.024,pale)
    for(const x of [-.275,.275])b.block(x,-.067,.191,.065,.146,.025,accent)
  }else{
    // Shoulder loops, side buckles and overlapping ballistic plates.
    b.block(0,-.06,0,.59,.52,.258,ink)
    b.block(0,-.055,.087,.50,.47,.18,0x3269b8)
    for(const s of [-1,1]){
      b.bar(s*.15,.088,0,s*.226,.33,0,.134,navy,.27)
      b.block(s*.221,.306,0,.145,.095,.286,accent)
      b.block(s*.178,.191,.132,.109,.094,.043,metal)
      b.block(s*.305,-.126,0,.103,.279,.23,metal)
      for(const h of [-.054,-.191])b.block(s*.326,h,.02,.089,.064,.246,ink)
      b.bar(s*.227,.099,.19,0,-.047,.19,.083,accent,.04)
      b.bar(s*.216,-.012,.194,0,-.149,.194,.058,pale,.04)
      b.bar(s*.204,-.124,.193,0,-.25,.193,.046,accent,.04)
      b.block(s*.205,-.27,.156,.095,.089,.086,navy)
    }
  }
  return b.finish(new T.Group(),mat).geometry
}

// Batch the rim, casing, side details and indicators once per style.
function buildBase(type,mat){
  const b=batch(), color=type==='station'?mint:type==='map'?violet:amber
  const mark=recoveryMark(type)
  if(mark){
    b.tube(0,.06,0,.47,.55,.104,ink,8)
    b.tube(0,.116,0,.42,.47,.034,mark.color,8)
    b.tube(0,.15,0,.35,.42,.038,navy,8)
    ring(b,.644,.036,ink,.079)
    ring(b,.644,.074,mark.color,.044,true)
  }else if(equipment[type]?.limited){
    const hue=equipment[type].color
    b.tube(0,.061,0,.55,.59,.109,ink,16)
    b.tube(0,.133,0,.483,.543,.047,hue,16)
    b.tube(0,.167,0,.43,.48,.03,navy,16)
    ring(b,.294,.19,hue,.024,true)
    ring(b,.713,.041,ink,.076)
    ring(b,.713,.082,hue,.04)
    for(let i=0;i<8;i++){
      const a=i*tau/8, x=Math.sin(a),z=Math.cos(a)
      b.bar(.5*x,.16,.5*z,.625*x,.16,.625*z,.062,hue)
    }
  }else if(type==='mod'){
    b.tube(0,.066,0,.49,.55,.126,ink,6)
    b.tube(0,.146,0,.404,.502,.045,coral,6)
    b.tube(0,.18,0,.384,.404,.039,navy,6)
    hex(b,.264,.207,pale,.025)
    hex(b,.724,.04,ink,.078)
    hex(b,.724,.082,coral,.046)
  }else{
    const radius=type==='drop'?.56:.9
    ring(b,radius,.038,ink,.075)
    ring(b,radius,.072,color,.047,true)
  }
  if(type==='station')supplyCase(b)
  if(type==='map'){
    b.tube(0,.071,0,.687,.73,.126,ink)
    b.tube(0,.142,0,.605,.67,.036,violet)
    b.tube(0,.177,0,.535,.61,.052,navy)
    b.tube(0,.21,0,.429,.48,.024,0x7333c7)
    ring(b,.355,.228,pale,.018,true)
    for(const s of [-1,1])for(const z of [-1,1]){
      b.bar(s*.28,.231,0,0,.231,z*.28,.036,violet)
      b.block(s*.47,.142,z*.47,.148,.245,.148,ink)
      b.block(s*.47,.271,z*.47,.119,.023,.119,violet)
    }
  }
  return b.finish(new T.Group(),mat).geometry
}

// Sign sprites are world-sized and depth-tested like the platforms. No labels
// are projected through walls or from a tunnel onto the surface above it.
function signTexture(label,type){
  const canvas=document.createElement('canvas')
  canvas.width=384;canvas.height=120
  const c=canvas.getContext('2d')
  const text=label||'弹药补给'
  const mark=recoveryMark(type)
  const color=mark?.color||equipment[type]?.color||(type==='station'?'#49ffaf':type==='mod'?'#ff779c':'#d488ff')
  c.beginPath()
  c.moveTo(9,6);c.lineTo(379,6);c.lineTo(360,89);c.lineTo(25,89);c.closePath()
  c.fillStyle='#091526';c.fill()
  c.lineWidth=6;c.strokeStyle=color;c.stroke()
  c.fillStyle=color
  c.beginPath();c.moveTo(166,94);c.lineTo(218,94);c.lineTo(192,118);c.fill()
  if(mark){
    drawRecoveryMark(c,mark,66,47,29)
  }else if(type==='station'){
    for(let i=0;i<3;i++) c.fillRect(39+19*i,26,12,42)
  }else if(type==='smoke'){
    for(const y of [31,46,61]){
      c.beginPath();c.moveTo(39,y);c.bezierCurveTo(54,y-15,78,y+15,93,y);c.stroke()
    }
  }else if(type==='flash'){
    c.beginPath()
    for(let i=0;i<16;i++){
      const r=i%2?11:30
      c.lineTo(66+Math.sin(tau*i/16)*r,46+Math.cos(tau*i/16)*r)
    }
    c.closePath();c.fill()
  }else if(type==='mod'){
    c.beginPath()
    for(let i=0;i<6;i++) c.lineTo(66+27*Math.sin(i*tau/6),46+27*Math.cos(i*tau/6))
    c.closePath();c.stroke()
    c.fillRect(55,43,22,6);c.fillRect(63,35,6,22)
  }else{
    c.beginPath();c.moveTo(66,19);c.lineTo(93,46);c.lineTo(66,73);c.lineTo(39,46);c.closePath();c.stroke()
    c.fillRect(59,39,14,14)
  }
  c.fillStyle='#f2fdff'
  c.font='bold 51px "Segoe UI", "Microsoft YaHei", sans-serif'
  c.textAlign='center';c.textBaseline='middle'
  c.fillText(text,221,47,238)
  const texture=new T.CanvasTexture(canvas)
  texture.colorSpace=T.SRGBColorSpace
  return texture
}

function slope(root,state,item){
  if(item.y>=0)return
  const t=tunnelAt(getMap(state.mapId),item.x,item.z)
  if(!t)return
  const v=along(t,item.x,item.z)
  if(Math.abs(v)<=t.length/2-t.ramp)return
  const angle=Math.sign(v)*Math.atan(t.depth/t.ramp)
  if(t.axis==='x')root.rotation.z=angle
  else root.rotation.x=-angle
}

export class PickupView {
  constructor(scene){
    this.root=new T.Group()
    this.root.name='pickups'
    scene.add(this.root)
    this.mat=new T.MeshBasicMaterial({vertexColors:true})
    this.bases=new Map()
    this.signs=new Map()
    this.items=new Map()
    this.frame=0
  }
  create(type,item){
    const group=new T.Group()
    const w=equipment[item.weapon]
    const base=type==='limited'?w.id:type
    if(!this.bases.has(base))this.bases.set(base,buildBase(base,this.mat))
    group.add(new T.Mesh(this.bases.get(base),this.mat))
    let model,sign
    const mark=recoveryMark(type)
    if(mark||type==='mod'){
      const key=mark?'recovery:'+type:'token:'+item.mod
      if(!this.bases.has(key))this.bases.set(key,mark?recoveryModel(type,this.mat):moduleToken(item.mod,this.mat))
      model=new T.Mesh(this.bases.get(key),this.mat)
      group.add(model)
    }else if(w){
      model=createLootModel(w.kind,w.id,item.mods)
      model.rotation.order='YXZ'
      if(type==='drop')model.scale.setScalar(w.limited?.70:.83)
      group.add(model)
    }
    if((type!=='drop'||w?.limited)&&typeof document!=='undefined'){
      const key=type==='mod'?modules[item.mod].name:mark?.name??w?.name
      if(!this.signs.has(key)){
        const map=signTexture(key,w?.limited?w.id:type)
        this.signs.set(key,new T.SpriteMaterial({map,depthWrite:false,transparent:true,fog:false}))
      }
      sign=new T.Sprite(this.signs.get(key))
      group.add(sign)
    }
    this.root.add(group)
    return {group,model,sign,limited:w?.limited,recovery:!!mark}
  }
  update(state,me,seconds){
    this.frame++
    const add=(type,item)=>{
      const key=type+':'+item.id
      const signature=type==='mod'?item.mod:item.weapon?item.weapon+':'+(item.mods||[]).join(','):type
      let entry=this.items.get(key)
      if(!entry||entry.signature!==signature){
        entry?.group.removeFromParent()
        entry=this.create(type,item)
        entry.signature=signature
        this.items.set(key,entry)
      }
      const {group,model,sign}=entry
      entry.frame=this.frame
      group.position.set(item.x,item.y,item.z)
      const d=Math.hypot(me.x-item.x,me.z-item.z)
      const phase=seconds*2.35+item.x*.3+item.z*.15
      if(type==='drop'){
        group.rotation.set(0,0,0)
        slope(group,state,item)
      }
      if(entry.recovery){
        model.position.y=.668+.045*Math.sin(phase)
        const facing=Math.atan2(me.x-item.x,me.z-item.z)
        model.rotation.set(-.18,facing+.32*Math.sin(phase),.045*Math.cos(phase),'YXZ')
      }else if(type==='mod'){
        model.position.y=.67+.053*Math.sin(phase)
        const facing=Math.atan2(me.x-item.x,me.z-item.z)
        model.rotation.set(Math.PI/2-.12,facing+.25*Math.sin(phase),.06*Math.sin(phase),'YXZ')
      }else if(type==='drop'&&model){
        // Derive travel from the match clock. Late joins see settled loot.
        const u=T.MathUtils.clamp((DROP_LIFE-(item.remaining??0))/.34,0,1)
        model.position.y=.2+.78*(1-u*u)
        if(!entry.limited)model.rotation.set(0,1.17,Math.PI*(.12+.38*u),'YXZ')
      }else if(entry.limited){
        model.position.y=.69+.052*Math.sin(phase)
      }else if(model){
        model.position.y=.78+.056*Math.sin(phase)
        model.rotation.set(.14,seconds*.78+item.x,-.09,'YXZ')
      }
      if(entry.limited){
        const facing=Math.atan2(me.x-item.x,me.z-item.z)
        model.rotation.set(-.17,facing+.38*Math.sin(phase),.13*Math.cos(phase),'YXZ')
      }
      if(sign){
        // Keep the centre clear at close range and during the death shot.
        sign.visible=d>2.2&&me.hp!==0
        const size=Math.min(2.25,type==='station'?.88+d*.04:1.08+d*.024)
        sign.scale.set(size,size*.3125,1)
        sign.position.y=(type==='station'?.94:type==='drop'?.68:entry.recovery?1.36:1.24)+.023*Math.sin(phase)
      }
    }
    for(const s of state.stations||[])add('station',s)
    for(const item of state.loot||[])add(item.source,item)
    for(const [key,entry] of this.items)if(entry.frame!==this.frame){
      entry.group.removeFromParent()
      this.items.delete(key)
    }
  }
  clear(){
    this.root.clear()
    this.items.clear()
  }
  dispose(){
    // Loot shells and their module meshes are owned by the shared model cache.
    this.root.removeFromParent()
    this.clear()
    this.mat.dispose()
    for(const g of this.bases.values())g.dispose()
    this.bases.clear()
    for(const mat of this.signs.values()){mat.map.dispose();mat.dispose()}
    this.signs.clear()
  }
}
