import test from 'node:test';
import assert from 'node:assert/strict';
import { botInput } from '../src/bots.js';
import { boxes } from '../src/level.js';
import { Match, STEP, DURATION } from '../src/match.js';
import { TEAM_POINTS } from '../src/rules.js';

function setRandom(t, value) {
  const original = Math.random;
  Math.random = value;
  t.after(() => { Math.random = original; });
}

function duel(difficulty = 1) {
  const { players } = new Match(difficulty);
  const p = Object.assign(players[0], { x: 8.4, z: 5, shield: 0 });
  const q = Object.assign(players[5], { x: 8.4, z: -5, shield: 0 });
  const step = () => botInput(p, [p, q], STEP, difficulty);
  return { p, q, step };
}

test('bots react faster at higher difficulty but never shoot immediately', t => {
  setRandom(t, () => .5);
  const frames = [0, 1, 2].map(difficulty => {
    const { step } = duel(difficulty);
    for (let i = 0; i < 120; i++) if (step().fire) return i;
    assert.fail('No reaction to an opponent in clear view');
  });
  assert.ok(frames[0] > frames[1] && frames[1] > frames[2] && frames[2] > 0);
});

test('bots ignore teammates and shielded opponents and immediately lose sight behind the tower', t => {
  setRandom(t, () => .5);
  const { p, q, step } = duel();
  const silent = () => {
    for (let i = 0; i < 120; i++) assert.equal(step().fire, false);
  };
  q.team = p.team;
  silent();
  q.team = 1;
  q.shield = 1;
  silent();
  q.shield = 0;
  assert.ok(Array.from({ length: 120 }).some(() => step().fire));
  p.x = q.x = 0;
  silent();
});

test('bots use a backup during an encounter and reload safely when alone', () => {
  const { p, step } = duel();
  p.ammo[0] = 0;
  assert.equal(step().slot, 1);
  const alone = botInput(p, [p], STEP, 1);
  assert.equal(alone.slot, 0);
  assert.equal(alone.reload, true);
  p.reserve[0] = 0;
  p.ammo[1] = p.reserve[1] = 0;
  assert.equal(step().slot, 2);
});

test('each team can navigate from every spawn to midfield under the match physics', t => {
  setRandom(t, () => .5);
  const match = new Match();
  for (const team of [0, 1]) {
    const squad = match.players.filter(p => p.team === team);
    const crossed = new Set();
    for (let i = 0; i < 7 / STEP; i++) {
      for (const p of squad) {
        const input = botInput(p, squad, STEP, 1);
        assert.ok(Math.hypot(input.x, input.z) <= 1);
        assert.ok(Number.isFinite(input.yaw + input.pitch));
        match.step(p, input, STEP);
        assert.ok(!boxes.some(b => p.y < b.h && p.y+1.86>b.bottom && Math.abs(p.x - b.x) < b.w / 2 + .349 &&
          Math.abs(p.z - b.z) < b.d / 2 + .349));
        if (Math.abs(p.z) < 5) crossed.add(p.id);
      }
    }
    assert.equal(crossed.size, squad.length);
  }
});

test('a seeded 5v5 match reaches the score target with both teams active', t => {
  let seed = 49342;
  setRandom(t, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  const match = new Match();
  for (let i = 0; !match.finished && i < DURATION / STEP; i++) {
    match.tick();
    match.events.length = 0;
  }
  assert.equal(Math.min(...match.score), 0);
  assert.ok(Math.max(...match.score) <= TEAM_POINTS / 2);
  assert.ok(match.players.every(p => p.kills > 0 && p.deaths > 0));
  const duration = DURATION - match.time;
  assert.ok(duration >= 140 && duration <= 230, 'Unexpected match duration ' + duration);
});
