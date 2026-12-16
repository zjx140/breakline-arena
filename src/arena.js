import * as THREE from 'three';
import { HALF_X, HALF_Z } from './level.js';
import { maps } from './maps.js';
export {batch, stencils, canvas, texture, randomSource}

const PI = Math.PI;
const navy = 0x233c50, ink = 0x172c3f, steel = 0x718993, metal = 0xb7c8c9;
const ivory = 0xfff6dc, wall = 0xe7dfcc, orange = 0xfc6227, gold = 0xffad31;
const teal = 0x13878f, blue = 0x17668a, glass = 0x296583;
const v = (x,y,z) => new THREE.Vector3(x,y,z);
const atlasColumns = 4, atlasRows = 8;

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvas(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el.getContext('2d');
}

function texture(ctx) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// Build one indexed mesh per pass. Individual door ribs, railings, beams, etc.
// cost vertices but never add draw calls or per-frame scene graph traversal.
function batch() {
  const p = [], n = [], c = [], uv = [], index = [];
  const cube = new THREE.BoxGeometry();
  const plane = new THREE.PlaneGeometry();
  const point = v(0,0,0), normal = v(0,0,0);
  const tint = new THREE.Color();
  function stamp(geometry, x,y,z, w,h,d, color, rot, shade = 0.86, tile = -1) {
    const verts = geometry.attributes;
    const offset = p.length / 3;
    tint.set(color);
    for (let i=0; i<verts.position.count; i++) {
      point.fromBufferAttribute(verts.position,i);
      normal.fromBufferAttribute(verts.normal,i);
      point.set(point.x*w,point.y*h,point.z*d);
      if (rot) {
        point.applyQuaternion(rot);
        normal.set(normal.x/w,normal.y/h,normal.z/d).normalize().applyQuaternion(rot);
      }
      p.push(point.x+x,point.y+y,point.z+z);
      n.push(normal.x,normal.y,normal.z);
      const a = point.y < 0 ? shade : 1;
      c.push(tint.r*a,tint.g*a,tint.b*a);
      if (tile >= 0) {
        const u = (tile % atlasColumns + .006 + .988*verts.uv.getX(i))/atlasColumns;
        const t = (Math.floor(tile/atlasColumns) + .025 + .95*(1-verts.uv.getY(i)))/atlasRows;
        uv.push(u,1-t);
      }
    }
    if (geometry.index) {
      for (const i of geometry.index.array) index.push(i+offset);
    } else {
      for (let i=0; i<verts.position.count; i++) index.push(i+offset);
    }
  }
  function block(x,y,z,w,h,d,color,shade) {
    stamp(cube,x,y,z,w,h,d,color,null,shade);
  }
  function bar(x1,y1,z1,x2,y2,z2,width,color,depth = width) {
    const dir = v(x2-x1,y2-y1,z2-z1);
    const len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(v(0,1,0),dir.normalize());
    stamp(cube,(x1+x2)/2,(y1+y2)/2,(z1+z2)/2,width,len,depth,color,q);
  }
  function tube(x,y,z,rt,rb,h,color,sides=12) {
    const geo = new THREE.CylinderGeometry(rt,rb,h,sides).toNonIndexed();
    geo.computeVertexNormals();
    stamp(geo,x,y,z,1,1,1,color);
    geo.dispose();
  }
  function sign(x,y,z,w,h,angle,color,tile,flat=false) {
    const q = new THREE.Quaternion().setFromAxisAngle(v(0,1,0),angle);
    if(flat)q.multiply(new THREE.Quaternion().setFromAxisAngle(v(1,0,0),-PI/2));
    stamp(plane,x,y,z,w,h,1,color,q,1,tile);
  }
  function finish(scene,material,cast=false,receive=false) {
    const geo = new THREE.BufferGeometry();
    for (const [key, values] of [['position',p],['normal',n],['color',c],['uv',uv]]) {
      if (values.length) geo.setAttribute(key,new THREE.Float32BufferAttribute(values,key === 'uv' ? 2 : 3));
    }
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo,material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    scene.add(mesh);
    cube.dispose();
    plane.dispose();
    p.length = n.length = c.length = uv.length = index.length = 0;
    return mesh;
  }
  return {block,bar,tube,sign,finish};
}

// Every stencil shares the same material and atlas. Only used glyphs are drawn.
function stencils() {
  const ctx = canvas(512*atlasColumns,128*atlasRows);
  const ids = new Map();
  function tile(text) {
    if (ids.has(text)) return ids.get(text);
    const i = ids.size;
    ids.set(text,i);
    ctx.save();
    ctx.translate((i%atlasColumns)*512,Math.floor(i/atlasColumns)*128);
    ctx.fillStyle = '#fff';
    if (text === 'hazard') {
      ctx.beginPath();
      ctx.rect(4,4,504,120);
      ctx.clip();
      for (let k=-100;k<512;k+=100) {
        ctx.beginPath();
        ctx.moveTo(k,124); ctx.lineTo(k+48,124);
        ctx.lineTo(k+138,4); ctx.lineTo(k+90,4); ctx.fill();
      }
    } else if (text === 'mark') {
      for (let j=0;j<3;j++) {
        const x = 8+j*126;
        ctx.beginPath();
        ctx.moveTo(x,117); ctx.lineTo(x+97,117);
        ctx.lineTo(x+235,11); ctx.lineTo(x+138,11); ctx.fill();
      }
    } else {
      ctx.font = '900 116px "Arial Black", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      const metrics = ctx.measureText(text);
      ctx.translate(256,116);
      ctx.scale(484/metrics.width,104/(metrics.actualBoundingBoxAscent || 88));
      ctx.fillText(text,0,0);
    }
    ctx.restore();
    return i;
  }
  return { tile, ctx };
}

// The ground lightmap also carries painted guides and concrete expansion
// joints. Paint and contact shadows therefore don't flicker at long distances.
function quay(scene,level) {
  const rand = randomSource(57);
  const size = 2048;
  const ctx = canvas(size,size);
  ctx.fillStyle = '#bab7aa';
  ctx.fillRect(0,0,size,size);
  ctx.save();
  ctx.translate(size/2,size/2);
  ctx.scale(size/(2*HALF_X),size/(2*HALF_Z));
  const rect = (x,z,w,d,color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x,z,w,d);
  };
  // Paved outer aprons and a darker service lane circling the tower.
  rect(-26,-24,52,48,'#9e9e99');
  rect(-23,-19,46,38,'#c3bcaa');
  rect(-9.7,-9.5,19.4,19,'#a1a29c');
  rect(-9.7,-24,19.4,48,'#a9aba5');
  rect(-4.6,-4,9.2,8,'#c0baab');
  for (let x=-26; x<26; x+=4) {
    for (let z=-24; z<24; z+=4) {
      rect(x,z,4,4,`rgba(255,242,216,${rand()*.13})`);
      rect(x,z,.022,4,'#6f797d');
      rect(x+.024,z,.026,4,'#e2dbcd');
      rect(x,z,4,.03,'#717e81');
      rect(x,z+.03,4,.026,'#ded7c9');
      for (const a of [.09,3.91]) for (const b of [.09,3.91]) rect(x+a,z+b,.05,.05,'#73797b');
    }
  }
  const white = '#f9efd4', yellow = '#ffa91b';
  for (let i=0;i<2;i++) {
    const accent = i ? '#df642a' : '#288da4';
    rect(-26,23,52,1,accent);
    rect(-26,22.75,52,.09,white);
    rect(-26,19,52,.08,white);
    rect(-25.65,-23,1,46,'#606e72');
    rect(-24.6,-23,.15,46,yellow);
    rect(-23,-19,.12,38,white);
    rect(-9.6,-19,.1,38,yellow);
    rect(-4.8,-4.2,.09,8.4,white);
    rect(-4.8,4.2,9.7,.09,white);
    for (let z=-22.9;z<23;z+=.55) {
      rect(-25.63,z,.96,.11,'#354651');
    }
    for (let z=-18; z<19; z+=2) {
      rect(-8.9,z,.16,1,white);
    }
    for (let x=-25;x<26;x+=1.25) rect(x,19.25,.73,.12,yellow);
    for (const x of [-17.7,0,16.6]) {
      for (let n=0;n<3;n++) {
        ctx.save();
        ctx.translate(x,17.4+n*.46);
        ctx.rotate(-PI/6);
        rect(-.98,0,1,.16,white);
        ctx.rotate(PI/3);
        rect(0,0,.98,.16,white);
        ctx.restore();
      }
    }
    for (const x of [-4,3,14.5]) {
      rect(x,7,1.4,.08,yellow);
      rect(x,7,.08,1.1,yellow);
    }
    ctx.rotate(PI);
  }
  // Painted shoulder strips follow each ramp without intruding into its opening.
  for (const t of level.tunnels) for(const s of [-1,1]) {
    ctx.save();
    ctx.translate(t.x,t.z);
    if(s<0)ctx.rotate(PI);
    for(const j of [-1,1]){
      const x=j*(t.width/2+.23), z=(t.length/2-t.ramp);
      rect(x-.22,z,.44,t.ramp,'#213647');
      rect(x+j*.16-.02,z,.04,t.ramp,white);
      for(let i=0;i<11;i++){
        ctx.save();
        ctx.translate(x,z+(i+.5)*t.ramp/11);
        ctx.transform(1,j*.68,0,1,0,0);
        rect(-.11,-.09,.22,.18,yellow);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  for (const {x,z,w,d} of level.boxes) {
    // Soft painted AO attenuates direct and indirect light towards the feet.
    for (let i=1;i<=25;i++) {
      const r = i*i*.0021;
      ctx.beginPath();
      ctx.roundRect(x-w/2-r,z-d/2-r,w+2*r,d+2*r,r);
      ctx.fillStyle='rgba(17,38,55,.033)';
      ctx.fill();
    }
  }
  ctx.restore();
  const pixels = ctx.getImageData(0,0,size,size);
  for (let i=0;i<pixels.data.length;i+=4) {
    const offset = (rand()-.5)*19;
    for (let c=0;c<3;c++) pixels.data[i+c]+=offset;
  }
  ctx.putImageData(pixels,0,0);
  // Sample the original continuous dock lightmap across the cut tiles,
  // including the shallow roof directly below the control tower.
  const geometry=new THREE.BufferGeometry(), positions=[],uv=[],indices=[];
  for(const {x,z,w,d} of level.tiles){
    const n=positions.length/3;
    for(const [i,j] of [[-1,-1],[-1,1],[1,1],[1,-1]]){
      const X=x+i*w/2,Z=z+j*d/2;
      positions.push(X,0,Z);
      uv.push(.5+X/(2*HALF_X),.5-Z/(2*HALF_Z));
    }
    indices.push(n,n+1,n+2,n,n+2,n+3);
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const floor = new THREE.Mesh(geometry,new THREE.MeshLambertMaterial({map:texture(ctx)}));
  floor.receiveShadow = true;
  scene.add(floor);
}

function buildings(m, labels, atlas, level) {
  const {block, tube, bar} = m;
  function faces({x,z,w,d,h}, decorate) {
    for (let i=0;i<4;i++) {
      const X = [0,1,0,-1][i], Z = [1,0,-1,0][i];
      const depth = (X ? w : d)/2;
      const width = X ? d : w;
      const panel = (u,y,f,a,b,t,color,shade) =>
        block(x+Z*u+X*(depth+f),y,z-X*u+Z*(depth+f),X?t:a,b,X?a:t,color,shade);
      const sign = (text,u,y,f,a,b,color) =>
        labels.sign(x+Z*u+X*(depth+f),y,z-X*u+Z*(depth+f),a,b,i*PI/2,color,atlas.tile(text));
      decorate(width,panel,sign,i,h);
    }
  }

  function windows(a,y,h,panel) {
    panel(0,y,.04,a,h,.11,ink);
    const panes = Math.ceil(a/1.55);
    for (let k=0;k<panes;k++) {
      const u=a*((k+.5)/panes-.5);
      panel(u,y,.1,a/panes-.12,h-.18,.035,glass,.2);
      panel(u,y+h*.32,.123,a/panes-.15,.045,.025,steel);
    }
    panel(0,y+h/2+.08,.12,a+.25,.16,.54,navy);
  }

  function mast(x,y,z) {
    tube(x,y+.8,z,.18,.24,1.6,navy);
    tube(x,y+2.7,z,.06,.1,3,wall);
    for (const Y of [2.3,3.5]) {
      block(x,y+Y,z,.16,.38,.16,orange);
      block(x,y+Y+.2,z,1.3,.07,.07,ink);
    }
    tube(x,y+4.28,z,.07,.07,.22,orange);
  }

  function workDeck({x,z,w,d,h},id) {
    // Flat inspection panels and a clear central patch for a possible pickup.
    block(x,h+.003,z,w-.19,.006,d-.19,navy);
    const span=(w-.34)/8;
    for(let i=0;i<8;i++){
      block(x+(i-3.5)*span,h+.008,z,span-.021,.006,d-.5,i%2?0x627e8a:0x58727f);
    }
    for(const s of [-1,1]){
      block(x+s*(w/2-.27),h+.014,z,.11,.006,d-.32,gold);
      block(x,h+.014,z+s*(d/2-.2),w-.54,.006,.072,gold);
      labels.sign(x,h+.018,z+s*(d/2-.51),1.85,.31,s>0?0:PI,ivory,atlas.tile('DECK '+id),true);
      labels.sign(x+s*(w/2-.63),h+.018,z,1.19,.35,PI/2,gold,atlas.tile('hazard'),true);
    }
  }

  // Both sides use the same collision shapes. The painted bay numbers and
  // accents reverse across the dock to help players read their location.
  for (const obj of level.boxes) {
    const {x,z,w,d,h,kind} = obj;
    const side = z>0 ? blue : orange;
    const id = z>0 ? '01' : '02';
    const body = (color,shade=.64) => block(x,h/2,z,w,h,d,color,shade);
    const band = (y,b,color,pad=.045) => block(x,y,z,w+pad,b,d+pad,color);
    switch (kind) {
      case 'deck':
      case 'cargo': {
        const deck=kind==='deck';
        const tint = w>d ? (z>0 ? orange : teal) : (z>0 ? teal : orange);
        body(tint);
        if(deck)workDeck(obj,id);
        else for (const y of [.095,h-.095]) band(y,.19,tint,.19);
        faces(obj,(a,panel,sign,i) => {
          for (const s of [-1,1]) {
            panel((a/2-.07)*s,h/2,.04,.16,h,.11,tint);
            for (const y of [.1,h-.1]) panel((a/2-.1)*s,y,.1,.23,.21,.025,ink);
          }
          if (a>4) {
            const face=i===0?1:-1;
            const ladder=deck&&level.ladders.find(l=>l.dz===face&&Math.abs(l.z-z-face*d/2)<.01&&Math.abs(l.x-x)<w/2);
            const bay=ladder?(ladder.x-x)*face:Infinity;
            if(ladder){
              // Keep the rails, rungs and their backing clear of the ribs and logo.
              for(const s of [-1,1]){
                panel(bay+s*.81,h/2,.024,.093,h-.08,.058,navy);
                const span=a/2-s*bay-.85;
                for(const y of [.095,h-.095])panel(bay+s*(.85+span/2),y,.034,span,.16,.082,navy);
              }
            }
            for(let k=-3.48;k<3.7;k+=.41) {
              if(Math.abs(k-bay)<.95)continue;
              panel(k,1.49,.025,.18,2.56,.064,tint);
            }
            const logo=ladder?.85:-.25;
            panel(logo,1.5,.055,4.4,1.05,.025,tint);
            sign('mark',logo-1.57,1.5,.073,.95,.71,ivory);
            sign('BAYLINK',logo+.57,1.5,.073,2.92,.58,ivory);
            if(ladder){
              panel(2.84,2.5,.06,1.55,.43,.025,navy);
              sign('DECK '+id,2.84,2.5,.078,1.32,.24,ivory);
              sign('hazard',2.84,.45,.067,1.53,.21,gold);
            }else sign('BX  41981',3.05,2.51,.069,.93,.17,ivory);
          } else {
            panel(0,1.5,.017,.04,2.7,.06,navy);
            for (const u of [-1.05,-.36,.36,1.05]) {
              panel(u,1.5,.075,.065,2.74,.07,metal);
              for (const y of [.35,1.17,2.62]) panel(u,y,.11,.12,.09,.08,navy);
            }
            sign('BX 19',.7,2.19,.062,.54,.19,ivory);
            panel(-.7,.61,.05,.4,.36,.025,gold);
            sign('!',-.7,.61,.07,.1,.24,ink);
          }
        });
        break;
      }
      case 'case':
        body(steel);
        for (const y of [.1,h-.1]) band(y,.18,navy,.12);
        faces(obj,(a,panel,sign) => {
          panel(0,h/2,.01,a-.36,h-.44,.038,metal);
          for(let k=0;k<4;k++) panel(0,.48+k*.36,.04,a-.61,.12,.03,steel);
          for (const s of [-1,1]) {
            panel(s*(a/2-.1),h/2,.026,.19,h-.3,.11,navy);
            panel(s*(a/2-.1),h-.48,.09,.16,.51,.04,gold);
          }
          panel(-.42,h-.56,.046,.82,.41,.032,navy);
          sign('H-12',-.42,h-.56,.067,.62,.24,ivory);
          sign('mark',.52,h-.56,.067,.5,.25,navy);
        });
        break;
      case 'wall':
        body(wall);
        band(.13,.26,steel);
        band(.72,.29,navy);
        faces(obj,(a,panel,sign) => sign('hazard',0,.72,.032,a-.04,.29,gold));
        break;
      case 'shed':
        body(wall);
        band(.6,1.2,side);
        band(1.35,.12,side);
        band(.19,.38,navy,.14);
        band(h-.18,.38,navy,.44);
        band(h,.12,side,.46);
        faces(obj,(a,panel,sign,i) => {
          for(let u=-a/2+.33;u<a/2;u+=.47) {
            panel(u,3.75,.015,.045,4.49,.032,wall);
          }
          for(const s of [-1,1]) panel((a/2-.15)*s,h/2,.07,.35,h-.26,.19,steel);
          windows(a-.87,5.05,1.02,panel);
          const u = a>8 ? -1.8 : -.98;
          const dw = a>8 ? 5.1 : 3.57;
          panel(u,2,.058,dw+.4,4,.135,navy);
          panel(u,1.89,.13,dw,3.78,.022,steel);
          for(let n=0;n<18;n++) panel(u,.17+n*.21,.145,dw-.04,.035,.022,navy);
          panel(u,4.01,.18,dw+.6,.16,.41,side);
          for(const s of [-1,1]) {
            panel(u+s*(dw/2+.1),.85,.138,.18,1.68,.08,gold);
            panel(u+s*(dw/2+.1),.88,.182,.15,.38,.017,ink);
          }
          const markX=a>8?2.73:1.95;
          sign(id,markX,3.01,.075,a>8?2.6:1.73,1.7,side);
          sign('D O C K',markX,1.85,.075,1.46,.3,navy);
          if (!(i%2)) sign('hazard',u,.53,.169,dw-.18,.23,ivory);
        });
        block(x-1.5,h+.47,z,3,.87,2.3,steel);
        block(x-1.5,h+.9,z,3.15,.085,2.48,wall);
        for(const s of [-1,1]) {
          block(x-1.5,h+.43,z+1.16*s,2.64,.49,.05,navy);
          for(let k=0;k<5;k++) block(x-1.5,h+.2+k*.11,z+1.19*s,2.72,.04,.04,metal);
        }
        mast(x+2.3,h,z+1);
        break;
      case 'power':
        body(ivory);
        band(.31,.62,navy);
        band(h-.25,.39,teal,.19);
        band(h,.1,navy,.23);
        faces(obj,(a,panel,sign) => {
          const vents = a>5?3:1;
          for(let i=0;i<vents;i++) {
            const u=2.16*i-a/2+1.26;
            panel(u,1.92,.035,1.92,1.9,.09,ink);
            for(let k=0;k<10;k++) panel(u,1.12+k*.18,.094,1.88,.073,.08,steel);
          }
          sign('P' + id,a/2-.87,2.26,.044,1.03,.53,navy);
          sign('hazard',a/2-.87,1.81,.05,1.04,.16,orange);
        });
        for(const y of [-2,0,2]) {
          tube(x,h+.13,z+y,.94,.94,.26,steel);
          tube(x,h+.27,z+y,.83,.83,.03,ink);
        }
        break;
      case 'hub':
        body(ivory);
        band(.48,.96,navy,.09);
        band(3.62,.22,ink,.12);
        band(4.06,.67,orange,.17);
        band(4.48,.19,ink,.18);
        band(h-.28,.45,navy,.34);
        band(h,.14,orange,.39);
        faces(obj,(a,panel,sign) => {
          windows(a-.5,5.52,1.62,panel);
          for(const s of [-1,1]) {
            panel(s*(a/2-.25),2.17,.02,.4,4.35,.16,steel);
            panel(s*(a/2-.25),1,.118,.28,1.58,.066,gold);
            panel(s*(a/2-.25),.98,.154,.25,.39,.011,ink);
          }
          sign('03',0,2.31,.05,2.61,1.92,navy);
          sign('C O N T R O L',0,4.07,.1,2.7,.36,ink);
          sign('mark',0,.5,.067,.69,.46,ivory);
          for(const s of [-1,1]) sign('hazard',s*1.11,.51,.067,1.17,.21,gold);
        });
        block(0,h+.42,0,3.1,.85,2.6,wall);
        mast(.8,h+.87,0);
        tube(-1.9,h+.75,.8,.15,.22,1.5,steel);
        bar(-1.9,h+1.5,.8,-1.9,h+2.2,.8,.35,orange);
        break;
    }
  }

  // Open railings keep the horizon visible between the two loading bays.
  // The tunnel supplies its own roof and lining. Leave both clear of the slab.
  for(const {x,z,w,d} of level.ground)block(x,-.56,z,w-.01,1.1,d-.01,navy);
  for (const s of [-1,1]) {
    block(26*s,.1,0,.34,.2,48,steel);
    for(let z=-24;z<=24;z+=2) {
      block(26*s,.55,z,.15,1.1,.15,navy);
      block(26*s,.3,z,.18,.33,.18,gold);
    }
    for(const y of [.65,1.12]) block(26*s,y,0,.1,.09,48,y<1?steel:gold);
    block(0,1.6,24.2*s,52,3.2,.4,wall);
    block(0,.53,24.17*s,51.94,1.06,.43,s>0?blue:orange);
    block(0,3.17,24.16*s,52.06,.19,.61,navy);
    for(let x=-24;x<=24;x+=4) block(x,1.6,24.12*s,.24,3.2,.44,steel);
    block(0,2.4,25.6*s,15,4.8,3.2,wall);
    block(0,2.25,23.94*s,10,4.5,.13,navy);
    for(let k=0;k<20;k++) block(0,.15+.2*k,23.84*s,9.68,.167,.1,steel);
    block(0,4.61,23.89*s,15.4,.42,.84,s>0?blue:orange);
    labels.sign(0,2.43,23.78*s,5,1.1,s>0?PI:0,ivory,atlas.tile('BAYLINK'));
    for (const x of [-13.5,13.5]) {
      labels.sign(x,2.08,23.92*s,1.45,1.3,s>0?PI:0,s>0?blue:orange,atlas.tile(s>0?'01':'02'));
      block(x,4.6,24.23*s,.18,9.2,.18,navy);
      block(x,9.1,24.23*s,2.2,.84,.37,navy);
      for (const r of [-1,0,1]) block(x+r*.65,9.11,24*s,.58,.62,.16,ivory);
    }
  }
}

function surroundings(m) {
  const {block,bar,tube} = m;
  const rand = randomSource(982376);
  const colors = [teal,blue,steel,wall,orange,navy,gold];
  const randomColor = () => colors[Math.floor(rand()*colors.length)];

  function crane(s) {
    const x=29.6*s, z=-14*s;
    block(x,-.5,z,8,1,10,steel);
    for(const i of [-1,1]) {
      const k=z+i*1.34;
      for(const j of [-1,1]) {
        bar(x+j*2.4,0,k,x+j*1.15,15,k,.72,orange);
        bar(x+j*1.8,8,k,x-j*1.1,15,k,.24,orange);
        block(x+j*2.4,.96,k,1.18,2,1.18,navy);
      }
      block(x,7.7,k,3.85,.39,.6,orange);
      block(x,18.93,k,.32,7,.32,navy);
      for (const target of [6,15,40]) bar(x,22.21,k,target*s,16.67,k,.071,navy);
      for (let j=0;j<18;j++) {
        bar((5+2*j)*s,j%2?15.07:16.49,k,(7+2*j)*s,j%2?16.49:15.07,k,.18,orange);
      }
      for (const y of [15,16.5]) block(23*s,y,k,36.3,.39,.38,orange);
      bar(12*s,14.7,k,12*s,10.2,z+i*.63,.057,navy);
    }
    for (let j=0;j<9;j++) block((6+4*j)*s,15,z,.22,.22,2.52,orange);
    block(x,22.22,z,.56,.5,3.15,orange);
    block(x,22.67,z,.27,.39,.27,orange);
    block(x,14.45,z,5,1,4.4,orange);
    block(26*s,13.41,z,2.83,2.46,2.56,wall);
    block(26*s,13.59,z,2.89,1.31,2.65,glass);
    block(39*s,14.01,z,3.74,1.89,3,steel);
    block(12*s,14.87,z,2,.74,3.31,navy);
    block(12*s,10.2,z,.62,.79,1.65,gold);
    block(12*s,9.54,z,.28,.65,.35,ink);
  }

  for(const s of [-1,1]) {
    crane(s);
    // Stacked cargo rows and distant silos behind each team.
    for(let i=-3;i<=3;i++) {
      const count=1+Math.floor(rand()*3);
      for (let k=0;k<count;k++) {
        const x=i*7.5, y=k*2.75+1.36, z=31*s;
        const tint=randomColor();
        block(x,y,z,7.35,2.72,3.15,tint);
        for(const side of [-1,1]) block(x+side*3.53,y,z-1.55*s,.21,2.66,.27,tint);
        block(x,y+1.29,z-1.56*s,7.29,.13,.22,tint);
      }
    }
    for(let k=0;k<3;k++) {
      const x=-26*s+k*6*s, z=-44*s;
      tube(x,5,z,2.85,2.85,14.1,ivory);
      tube(x,12.61,z,.71,2.87,1.12,metal);
      tube(x,9.4,z,2.88,2.88,1.25,orange);
      tube(x,8.34,z,2.88,2.88,.31,orange);
    }
    const x=49*s, z=9*s;
    block(x,-1.72,z,6.5,1.84,24,navy);
    block(x,-.69,z,6.7,.52,23.9,orange);
    block(x,1.04,z+7*s,5,3.39,5,wall);
    block(x,3,z+7*s,5.4,.88,5.63,glass);
    block(x,3.6,z+7*s,5.53,.37,5.8,ivory);
    block(x,5.1,z+7*s,.26,3.36,.26,ink);
    block(x,5.5,z+7*s,.14,.18,1.8,ink);
    for(let k=-1;k<=1;k++) {
      block(x-2.74*s,3,z+(7+k*1.36)*s,.1,.94,.14,wall);
      block(x-2.51*s,1.56,z+(7+k*1.36)*s,.1,.64,.75,glass);
    }
    for(let k=-5;k<=5;k++) block(x-3.27*s,-1.34,z+k*2,.045,.13,.6,ivory);
    for (let i=-1;i<=1;i+=2) {
      for(let j=-1;j<=1;j++) {
        const h=rand()>.5?2:1;
        for(let k=0;k<h;k++) block(x+i*1.37,k*1.97+.54,z+(j*4.9-3)*s,2.51,1.94,4.75,randomColor());
      }
    }
  }

  // Faceted outcrops, scattered green shelves and a lighthouse at the inlet.
  for(let i=0;i<48;i++) {
    const a=2*PI*i/48, r=79+rand()*30;
    const x=Math.cos(a)*r, z=Math.sin(a)*r;
    const h=rand()*17+4+8*Math.cos(6*a);
    if (h<4 || (Math.abs(z)<20 && x>0)) continue;
    const radius=rand()*7+9;
    tube(x,h/2-3,z,radius*.68,radius,h+2,rand()>.5?0x85929a:0xa6a297,7);
    tube(x,h-2,z,radius*.56,radius*.68,1.9,0x768f66,7);
    for(let k=0;k<4;k++) {
      const h2=rand()*4+1.5;
      tube(x+rand()*7-3.5,h-1+h2/2,z+rand()*7-3.5,.18,1.38,h2,0x4e826a,6);
    }
  }
  tube(67,0,-7,7,9,6,0xb7aca0,8);
  tube(67,8,-7,1.54,2.32,11,ivory);
  tube(67,9,-7,1.91,2.1,2.65,orange);
  tube(67,13.5,-7,2.23,2.23,.48,navy);
  tube(67,14.67,-7,1.32,1.32,2,gold);
  tube(67,16.13,-7,.12,1.9,1.2,orange);

  for(let i=0;i<57;i++) {
    const x=rand()*150-75, z=(rand()>.5?1:-1)*(76+rand()*35);
    const h=rand()*rand()*36+12, w=rand()*9+4;
    block(x,h/2-3,z,w,h,6.3,rand()>.5?metal:steel);
    block(x,h-2.1,z,w*.6,2.3,4.7,steel);
    if (h>28) {
      block(x,h+2,z,.4,7,.4,navy);
      for (let y=8;y<h-4;y+=3) block(x,y,z,w+.07,.77,6.45,blue);
    }
  }
}

function skyAndSea(scene) {
  const rand=randomSource(19823);
  // Paint billowed cloud banks in cylindrical sky coordinates. Their angular
  // size is stable at any camera position, including the dock perimeter.
  const ctx=canvas(2048,512);
  ctx.scale(.5,.5);
  for(let i=0;i<31;i++) {
    const x=rand()*4096, y=780+rand()*194;
    const scale=rand()*.92+.45;
    for (let j=0;j<12;j++) {
      const rx=rand()*95+28, ry=rand()*58+18;
      const u=x+(rand()-.5)*429*scale;
      const t=y-ry*scale*.45;
      for (const offset of [-4096,0,4096]) {
        if (u+offset+rx*scale<0 || u+offset-rx*scale>4096) continue;
        const grad=ctx.createLinearGradient(0,t-ry*scale,0,t+ry*scale);
        grad.addColorStop(0,'rgba(255,255,250,.94)');
        grad.addColorStop(.36,'rgba(255,255,254,.85)');
        grad.addColorStop(1,'rgba(205,228,239,.33)');
        ctx.fillStyle=grad;
        ctx.beginPath(); ctx.ellipse(u+offset,t,rx*scale,ry*scale,0,0,2*PI); ctx.fill();
      }
    }
  }
  const clouds=texture(ctx);
  clouds.wrapS = THREE.RepeatWrapping;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1,32,18),new THREE.ShaderMaterial({
    uniforms:{clouds:{value:clouds},drift:{value:0}},
    side:THREE.BackSide, depthWrite:false, fog:false,
    vertexShader:`
      varying vec3 direction;
      void main(){
        direction=position;
        vec4 p=projectionMatrix * vec4(mat3(viewMatrix)*position,1.0);
        gl_Position=p.xyww;
      }
    `,
    fragmentShader:`
      varying vec3 direction;
      uniform sampler2D clouds;
      uniform float drift;
      void main(){
        vec3 d=normalize(direction);
        float alt=max(d.y,0.);
        vec3 c=mix(vec3(.83,.93,.98),vec3(.16,.56,.91),smoothstep(0.,.49,alt));
        c=mix(c,vec3(.032,.21,.61),smoothstep(.3,1.,alt));
        vec4 cloud=texture2D(clouds,vec2(atan(d.z,d.x)*.15915494+.5+drift,alt));
        c=mix(c,cloud.rgb,cloud.a*smoothstep(.025,.15,alt));
        float sun=max(0., dot(d,normalize(vec3(22.,33.,14.))));
        c+=vec3(1.,.81,.52)*(.48*pow(sun,17.)+1.6*pow(sun,240.)+smoothstep(.9975,.998,sun));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }
    `
  }));
  sky.renderOrder=-100;
  sky.frustumCulled=false;
  scene.add(sky);
  // The passage floor sits below sea level. Stop the water at the quay.
  const water=new THREE.Shape();
  water.moveTo(-170,-170).lineTo(-170,170).lineTo(170,170).lineTo(170,-170).closePath();
  const hole=new THREE.Path();
  hole.moveTo(-HALF_X,-HALF_Z).lineTo(HALF_X,-HALF_Z).lineTo(HALF_X,HALF_Z).lineTo(-HALF_X,HALF_Z).closePath();
  water.holes.push(hole);
  const sea = new THREE.Mesh(new THREE.ShapeGeometry(water),new THREE.MeshBasicMaterial({color:0x32aebb}));
  sea.rotation.x=-PI/2;
  sea.position.y=-2.6;
  scene.add(sea);
  const waves=batch();
  for(let i=0;i<550;i++) {
    const x=(rand()>.5?1:-1)*(24+rand()*52);
    const z=rand()*125-62.5,w=.05+rand()*.29,d=rand()*3+.7,foam=rand()>.58;
    waves.block(x,foam?.014:0,z,w,.01,d,foam?0x88dde3:0x279dac);
  }
  const ripples=waves.finish(scene,new THREE.MeshBasicMaterial({vertexColors:true}));
  ripples.position.y=-2.57;
  return seconds => {
    ripples.position.x=Math.sin(seconds*.69)*.51;
    ripples.position.z=Math.cos(seconds*.37)*.85;
    sky.material.uniforms.drift.value=(seconds*.00059)%1;
  };
}

export function buildArena(scene,level=maps[0]) {
  scene.background = new THREE.Color(0x98d6f9);
  scene.fog = new THREE.FogExp2(0xcde6f2,.0095);
  scene.add(new THREE.HemisphereLight(0xedf8ff,0xffe9c9,1.91));
  const sun = new THREE.DirectionalLight(0xffedcd,2.72);
  sun.position.set(22,33,14);
  sun.castShadow=true;
  sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-36,right:36,bottom:-33,top:33,near:.5,far:87});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias=.037;
  sun.shadow.bias=-.00019;
  sun.shadow.radius=1.8;
  scene.add(sun);

  quay(scene,level);
  const near=batch(), far=batch(), labels=batch(), atlas=stencils();
  buildings(near,labels,atlas,level);
  surroundings(far);
  const matte=new THREE.MeshLambertMaterial({vertexColors:true});
  near.finish(scene,matte,true,true);
  far.finish(scene,matte);
  labels.finish(scene,new THREE.MeshLambertMaterial({
    vertexColors:true, map:texture(atlas.ctx), transparent:true, depthWrite:false, alphaTest:.04,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  }),false,true);
  return skyAndSea(scene);
}
