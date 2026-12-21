import { getMap } from './maps.js';
import { clearView } from './terrain.js';
import { navigation, followRoute } from './navigation.js';
import {indoorMove} from './indoor-navigation.js'
import { weapons } from './gear.js';
import {smokeBetween} from './utility.js'

const brains = new WeakMap();
export const forgetBot=p=>brains.delete(p)
const skills = [
  { reaction: .95, error: 3.00, turn: 2.2, rest: 1.61 },
  { reaction: .71, error: 2.52, turn: 3.3, rest: 1.30 },
  { reaction: .39, error: 1.72, turn: 4.8, rest: .87 }
];
const random = (a, b) => a + Math.random() * (b - a);
const distance = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));

function visible(p,q,b) {
  if(p.blind>0||smokeBetween(b.clouds,p.x,p.y+1.58,p.z,q.x,q.y+1.5,q.z))return false
  return clearView(p.x,p.y+1.58,p.z,q.x,q.y+1.15,q.z,b.level)
}

function acquire(p, players, b) {
  let bestScore = Infinity, target = null;
  for (const q of players) {
    if (q.team === p.team || q.hp <= 0 || q.shield > 0) continue;
    const d = distance(p, q);
    const angle = wrap(Math.atan2(p.x - q.x, p.z - q.z) - p.yaw);
    if (b.alert <= 0 && d > 6 && Math.abs(angle) > 1.55) continue;
    const score = d + Math.abs(angle) * 4 - (q === b.target ? 5 : 0);
    if (score < bestScore && visible(p,q,b)) {
      bestScore = score;
      target = q;
    }
  }
  return target;
}

function steer(p, players, b, dt, kind, ranged) {
  if(b.level.floors)return indoorMove(p,b,dt)
  const {clear}=b.nav
  // A narrow alley can force the strafe direction to alternate every tick.
  // Commit to a street waypoint briefly instead of jittering in place.
  b.detour=Math.max(0,(b.detour||0)-dt)
  if(!b.anchor||distance(p,b.anchor)>.45||p.y!==0){
    b.anchor={x:p.x,z:p.z}
    b.still=0
  }else if((b.still+=dt)>1.35){
    b.detour=1.5
    b.still=0
  }
  if(!b.target||b.detour>0||b.route?.length>1||p.climbing||p.y!==0)
    return followRoute(p,b,dt)
  let x, z, jump = false;
  if (b.target) {
    const d = Math.max(.01, distance(p, b.target));
    const dx = (b.target.x - p.x) / d, dz = (b.target.z - p.z) / d;
    const preferred = !ranged ? 0 : kind === 'sniper' ? 16 :
      kind === 'shotgun' ? 4 : kind === 'smg' ? 8 : 11;
    const forward = ranged ? clamp((d - preferred) * .12, .7) : 1;
    if ((b.strafeTime -= dt) <= 0) {
      b.strafeTime = random(.55, 1.45);
      b.strafe = -b.strafe;
    }
    const side = ranged ? b.strafe * (kind === 'sniper' ? .22 : .52) : 0;
    x = dx * forward + dz * side;
    z = dz * forward - dx * side;
    if (!ranged) {
      // Out of ammunition, don't pace against a low barrier in sight of a rival.
      jump = p.grounded && p.y < .01 && !clear(p, { x: p.x + dx * 2, z: p.z + dz * 2 }, .35);
    } else if (!clear(p, { x: p.x + x, z: p.z + z }, .349, p.y >= .95)) {
      b.strafe = -b.strafe;
      x = dx * forward - dz * side;
      z = dz * forward + dx * side;
      if (!clear(p, { x: p.x + x, z: p.z + z }, .349, p.y >= .95)) {
        x = -dx * forward * .35 - dz * side;
        z = -dz * forward * .35 + dx * side;
        b.strafe = -b.strafe;
      }
    }
    b.plan = 0;
  }
  let sx = 0, sz = 0;
  for (const q of players) {
    if (q === p || q.hp <= 0 || p.team !== q.team) continue;
    const d = distance(p, q);
    if (d >= 1.55 || d < .001) continue;
    const strength = (1.55 - d) * .65 / d;
    sx += (p.x - q.x) * strength;
    sz += (p.z - q.z) * strength;
  }
  if (clear(p, { x: p.x + x + sx, z: p.z + z + sz }, .43, jump || p.y > .95)) {
    x += sx;
    z += sz;
  }
  if(!clear(p,{x:p.x+x*.4,z:p.z+z*.4},.349))
    return followRoute(p,b,dt)
  const speed = .72 / Math.max(1, Math.hypot(x, z));
  return { x: x * speed, z: z * speed, jump };
}

export function botInput(p, players, dt, difficulty, level=getMap('harbor'), clouds=[]) {
  const skill = skills[difficulty] || skills[1];
  let b = brains.get(p);
  if (!b || p.life !== b.life || b.level!==level) {
    b = { life: p.life, level, nav:navigation(level), turn:0, scan: 0, alert: 0, plan: 0, strafeTime: 0, strafe: Math.random() < .5 ? -1 : 1 };
    brains.set(p, b);
  }
  b.clouds=clouds
  b.alert = p.hp < b.hp ? .9 : b.alert - dt;
  b.hp = p.hp;
  const lost = b.target && (b.target.hp <= 0 || b.target.shield > 0 ||
    !players.includes(b.target) || !visible(p,b.target,b));
  if ((b.scan -= dt) <= 0 || lost) {
    b.scan = random(.08, .14);
    const q = acquire(p, players, b);
    if (q && q !== b.target) {
      b.react = skill.reaction * random(.8, 1.25);
      b.burst = random(.19, .46);
      b.errorTime = 0;
    }
    b.target = q;
  }

  const q = b.target;
  const primary = weapons[p.primary];
  const empty = !p.ammo[0] && !p.reserve[0];
  const backup = p.ammo[1] || p.reserve[1];
  let slot = 0;
  if (p.reload > 0) slot = p.slot;
  else if (empty || (q && !p.ammo[0] && p.ammo[1])) slot = backup ? 1 : 2;
  // A disconnected human may already have dropped both guns and the
  // blade. Don't spend their last throwable trying to make a melee attack.
  const kind = slot === 0 ? primary?.kind : slot === 1 ? 'pistol' : 'blade';
  const reload = !!(p.reserve[slot] && (!p.ammo[slot] ||
    (!q && slot === 0 && p.ammo[slot] < primary?.clip * .45)));
  const move = steer(p, players, b, dt, kind, slot !== 2);
  let yaw = Math.atan2(-move.x, -move.z), pitch = 0, fire = false, aim = false;
  if (q) {
    const d = Math.max(.1, distance(p, q));
    if ((b.errorTime -= dt) <= 0) {
      b.errorTime = random(.23, .39);
      b.horizontal = random(-1, 1);
      b.vertical = random(-1, 1);
    }
    const error = Math.min(.36 * d, skill.error * (.50 + .04 * d) * (kind === 'sniper' ? .76 : 1));
    yaw = Math.atan2(p.x - q.x, p.z - q.z) + Math.atan2(b.horizontal * error, d);
    pitch = Math.atan2(q.y - p.y - .55 + b.vertical * error * .49, d);
    b.react -= dt;
    if (b.react <= 0) b.burst -= dt;
    if (b.burst < -skill.rest) b.burst = random(.19, .46);
    aim = d > 10 && (kind === 'sniper' || kind === 'rifle');
    fire = b.react <= 0 && b.burst > 0 && Math.abs(wrap(yaw - p.yaw)) < .18 &&
      (slot !== 2 || d < 2);
    const equipped=slot===0?primary:weapons[p.secondary]
    if(slot<2&&equipped?.mode==='single'){
      fire=fire&&!p.held&&slot===p.slot&&!p.reload&&!(p.swap>dt)&&!(p.cooldown>dt)
    }
  }
  const maxTurn = skill.turn * dt;
  yaw = p.yaw + clamp(wrap(yaw - p.yaw), maxTurn);
  pitch = p.pitch + clamp(pitch - p.pitch, maxTurn);
  if(slot===2&&!p.ammo[2])fire=false
  return { ...move, yaw, pitch, fire, reload, aim, slot };
}
