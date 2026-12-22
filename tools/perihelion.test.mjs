import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getApcState } from "../docs/effects/perihelion/scene/scene.js";
import { terrainH } from "../docs/effects/perihelion/scene/terrain.js";
import { roadHeat, fencePost } from "../docs/effects/perihelion/scene/thermal.js";
import { cloudTop, deckOpening, fireballRadius, groundZero, range, secondPeak, shockAtCabin, shockRadius, timeAt } from "../docs/effects/perihelion/src/blast.js";
import { debrisRadius } from "../docs/effects/perihelion/src/runup.js";
import { buildRuins } from "../docs/effects/perihelion/src/farm.js";
import { hearths } from "../docs/effects/perihelion/src/combustion.js";
import { carrierPosition, carrierState, engineRuns, wreckState } from "../docs/effects/perihelion/src/carrier.js";
import { cut, duration, filmPose, firstLight, moment, pictureEnd, secondLight } from "../docs/effects/perihelion/src/film.js";
import { cuts, cutAt, duration as whole, filmTime, frameCount, frameRate, frameTime, pictureLength } from "../docs/effects/perihelion/src/edit.js";
import { createPace } from "../docs/effects/perihelion/src/pace.js";
import { perihelionLesson } from "../docs/effects/perihelion/lesson.js";
import { getEffect } from "../docs/src/catalog.js";

const steps = (a, b, n=600) => Array.from({length:n+1}, (_, i) => a+(b-a)*i/n);

test("the fireball stays between the two published maxima and trails the shock", () => {
  const settled = fireballRadius(10);
  assert(settled > 5700*.3048/2 && settled < 1100);
  for (const t of steps(.01, 90)) assert(shockRadius(t) >= fireballRadius(t)-1e-6);
  const gap = shockRadius(1.8)-fireballRadius(1.8);
  assert(Math.abs(gap-805) < 130);
  assert(Math.abs(shockRadius(37)-9.5*1609) < 200);
  assert(Math.abs(secondPeak-.87) < .01);
  assert.equal(cloudTop(18), 3219);
});

test("the rolling earth front separates from the fire but stays behind the first gust", () => {
  let prev = 0;
  for (const t of steps(.042, .30, 250)) {
    const ball = fireballRadius(t), gust = shockRadius(t);
    const lip = debrisRadius(ball, gust);
    assert(lip > prev && lip >= ball && lip <= gust + 1e-6);
    if (t > .15) assert(lip > ball + 5 && lip < gust);
    prev = lip;
  }
});

test("the fire reaches the carrier after the shock and before the cut", () => {
  const carrier = getApcState(moment(cut-.01).carrier).pos;
  const fire = timeAt(range(carrier), fireballRadius);
  assert(fire > shockAtCabin+.05);
  assert(fire < moment(cut-.01).tau);
});

test("heat precedes the wind, vapour disperses, the wet print stays", () => {
  assert.deepEqual(roadHeat(0), [0,0]);
  const early = roadHeat(.05), front = roadHeat(shockAtCabin);
  assert(early[0] > 0 && early[1] > 0 && early[0] < front[0]);
  assert(front[1] > .85 && roadHeat(.25)[1] < .6*front[1]);
  assert.deepEqual(roadHeat(.31), [1,0]);
  let last = 0;
  for (const tau of steps(0,.35)) {
    const [wet, vapour] = roadHeat(tau);
    assert(wet >= last && wet <= 1 && vapour >= 0 && vapour <= 1);
    last = wet;
  }
  for (let i=0; i<8; i++) {
    const [x,y,z] = fencePost(i);
    assert.equal(y, terrainH(x,z));
    assert(Math.abs(range([x,y,z])-range(getApcState(7.95).pos)) < 20);
  }
});

test("the reverse shot reaches the lens in its final fraction of a second", () => {
  const end = cuts[2].start;
  const clearance = time => {
    const m = filmPose(filmTime(time));
    return range(m.position)-fireballRadius(m.tau);
  };
  assert(clearance(end-.5) > 16);
  assert(clearance(end-1/frameRate) < 0);
});

test("late smoke does not jump back to the height of the deck", () => {
  assert.equal(cloudTop(150),16093);
  assert.equal(cloudTop(moment(610).tau),cloudTop(150));
});

test("the cloud deck keeps opening as the column rises", () => {
  assert.equal(deckOpening(-1),0);
  assert.equal(deckOpening(0),0);
  assert(deckOpening(2.2) < deckOpening(10)*.6);
  assert(deckOpening(18) > deckOpening(10)+200);
  assert(deckOpening(43) < 2650);
});

test("the wide shot holds a growing crown and eases off after the last blow", () => {
  const view = t => filmPose(filmTime(t));
  const rate = t => view(t+.25).tau - view(t).tau;
  assert(rate(58) > 0 && rate(58) < .55*rate(54));
  let previous = 1, start;
  for (const t of steps(54,58.48,80)) {
    const m = view(t);
    const [x,y,z] = m.position;
    const top = Math.atan2(cloudTop(m.tau)-y, Math.hypot(x-groundZero[0],z-groundZero[2]));
    assert(m.fov < 34 && top < m.pitch+m.fov*Math.PI/360);
    if (t < 57) continue;
    const row = .5 - .5*Math.tan(top - m.pitch)/Math.tan(m.fov*Math.PI/360);
    start ??= row;
    assert(row < previous && row > .05);
    previous = row;
  }
  assert(start - previous > .025);
  assert(Math.abs(view(58.48).tau - 42) < .1);
});

test("fire sources follow the edit in both directions and go out in the gust", () => {
  const sources = hearths(buildRuins().smoke);
  const fuel = t => Array.from(sources(moment(filmTime(t)))).filter((_, i) => i % 4 === 3);
  const first = fuel(12.6);
  assert.equal(first.length, 8);
  assert(first.every(x => Number.isFinite(x) && x > 0));
  for (const t of [0,6.99,14.4,19,32,41,57,79]) assert(fuel(t).every(x => x === 0));
  assert(fuel(24).some(x => x > 0));
  assert(fuel(63).every(x => x > 0));
  assert.deepEqual(fuel(12.6),first);
});

test("the burnt carrier stays in the verge with its lights out", () => {
  const m = wreckState(), [x,y,z] = m.pos;
  assert.equal(m.leftHeadlight + m.rightHeadlight, 0);
  assert(m.hullMat[5] < 0 && Math.abs(m.hullMat[1]) > .9);
  assert(y-terrainH(x,z) > .85 && y-terrainH(x,z) < 1.65);
  assert(m.wheelDrops.length === 8 && m.hullMat.every(Number.isFinite));
  assert.deepEqual(m, wreckState());
});

test("the wind throws the carrier before the fire arrives, without a jump", () => {
  let last;
  for (const p of steps(12.5, cut-.01)) {
    const now = moment(p), { pos, hullMat: m } = carrierState(now.carrier, now.tau);
    if (last) assert(Math.hypot(...pos.map((v, i) => v-last[i])) < .12, "jump at "+p);
    assert(Math.abs(Math.hypot(m[0], m[1], m[2])-1) < 1e-4);
    last = pos;
  }
  const start = getApcState(moment(12.5).carrier).pos;
  assert(last[1]-start[1] > 2 && last[2]-start[2] > 3);
});

test("time never runs backwards inside a shot", () => {
  for (const [a, b] of [[0, cut-1e-4], [cut, pictureEnd]]) {
    let last = moment(a);
    for (const p of steps(a, b)) {
      const now = moment(p);
      assert(now.tau >= last.tau && now.scene >= last.scene-1e-9 && now.carrier >= last.carrier-1e-9, "at "+p);
      last = now;
    }
  }
  assert.equal(moment(firstLight-.01).lit, false);
  assert.equal(moment(secondLight-.01).lit, false);
});

test("the road camera clears the hull and the snow", () => {
  for (const p of steps(0, cut-.01)) {
    const pose = filmPose(p), [x, y, z] = pose.position;
    assert(y-terrainH(x, z) > .9);
    const { pos, hullMat: m } = getApcState(pose.carrier);
    const dx = x-pos[0], dz = z-pos[2];
    const across = Math.abs(dx*m[0]+dz*m[2]), along = Math.abs(dx*m[8]+dz*m[10]);
    assert(across > 1.6 || along > 3.9, `hull at ${p}: ${across.toFixed(2)}, ${along.toFixed(2)}`);
  }
});

test("the soundtrack uses the clock of the film", () => {
  const source = readFileSync(new URL("../docs/effects/perihelion/tools/film_sound.py", import.meta.url), "utf8");
  const [flash, shock, change, late] = source.match(/FLASH, SHOCK, CUT, LATE = ([\d., ]+)/)[1].split(",").map(Number);
  assert.equal(flash, firstLight);
  assert.equal(change, cut);
  assert(Math.abs(moment(shock).tau-shockAtCabin) < 1e-6);
  const pose = filmPose(late);
  assert(Math.abs(pose.tau-timeAt(range(pose.position), shockRadius)) < 1);
  assert.equal(Number(source.match(/SR, END = 48000, ([\d.]+)/)[1]), duration);
});

// A stand-in for Web Audio that only keeps the clock.
function silentContext() {
  globalThis.AudioParam ||= class AudioParam {};
  const param = () => Object.assign(Object.create(globalThis.AudioParam.prototype), { value: 0,
    setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const makeNode = () => new Proxy({ connect: n => n, disconnect() {}, start() {}, stop() {} }, {
    get: (o, k) => k in o ? o[k] : typeof k === 'string' && /^(gain|frequency|Q|playbackRate|positionX|positionY|positionZ)$/.test(k) ? o[k] = param() : undefined,
  });
  const listener = {};
  for (const k of ['position', 'forward', 'up']) for (const a of 'XYZ') listener[k+a] = param();
  return new Proxy({ currentTime: 0, listener }, { get: (o, k) => k in o ? o[k] : makeNode });
}

test('the blow reaches any camera together with the shock', async () => {
  const { Sound, blowMix } = await import('../docs/effects/perihelion/src/sound.js');
  const { filmPose } = await import('../docs/effects/perihelion/src/film.js');
  const { range, shockRadius, timeAt } = await import('../docs/effects/perihelion/src/blast.js');
  // Film time, camera shift, and whether the shock gets there within the shot.
  for (const [from, to, shift, heard] of [[0, 18, [0,0,0], true], [0, 18, [0,0,60], true], [0, 18, [0,0,900], false],
    [500, 510, [0,0,0], true], [500, 510, [2000,0,-6000], true]]) {
    const ctx = silentContext(), sound = new Sound(ctx, {}, {}), blows = [];
    sound.blow = position => blows.push([ctx.now, range(position)]);
    for (let p = from; p < to; p += 1/60) {
      const pose = filmPose(p);
      pose.position = pose.position.map((v, i) => v + shift[i]);
      ctx.now = pose.tau;
      ctx.step = Math.max(1e-6, filmPose(p + 1/60).tau - pose.tau);
      const before = blows.length;
      sound.update(pose);
      if (blows.length > before) {
        const due = timeAt(range(pose.position), shockRadius);
        assert.ok(pose.tau >= due && pose.tau - due <= 1.5*ctx.step, `${from} ${shift} at ${pose.tau}, due ${due}`);
      }
    }
    assert.equal(blows.length, heard ? 1 : 0, `${from} ${shift}`);
  }
  for (const metres of [300, 742, 1400, 3000, 6000, 14000, 40000]) {
    const { near, mid, high, far } = blowMix(metres);
    assert.ok(near + mid + high + far > .6 && Math.max(near, mid, high, far) <= 1, `gap at ${metres} m`);
  }
});

test('every sound of the scene ships with its record', async () => {
  const { takes } = await import('../docs/effects/perihelion/src/sound.js');
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../docs/audio-pack-eleven/perihelion/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.mp3')).sort();
  assert.deepEqual(files, takes.map(t => t + '.mp3').sort());
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(new URL('manifest.json', dir)))).sort(), files);
});

test("the cut covers the whole film without holes and the lesson follows it", () => {
  let at = 0;
  for (const c of cuts) { assert(Math.abs(c.start-at) < 1e-9); at += c.length; }
  assert(Math.abs(at-pictureLength) < 1e-9 && whole > pictureLength);
  assert.equal(perihelionLesson.steps.length, cuts.length);
  cuts.forEach((c, i) => {
    assert.equal(perihelionLesson.steps[i].id, "perihelion-"+c.id);
    assert.equal(cutAt(c.start+.01), i);
    assert(filmTime(c.start+c.length-.001) < c.from+c.length);
    assert.equal(filmPose(filmTime(c.start+2)).above, c.id === "near" || c.id === "far");
  });
  assert.equal(getEffect("perihelion"), perihelionLesson);
});

test("sharpness falls on a run of missed frames, not on one hitch, and comes back", () => {
  const pace = createPace({ least:.5 });
  for (let i = 0; i < 60; i++) pace.frame(16.7);
  pace.frame(180);
  for (let i = 0; i < 60; i++) pace.frame(16.7);
  assert.equal(pace.value, 1);
  for (let i = 0; i < 400; i++) pace.frame(33.4);
  assert.equal(pace.value, .5);
  for (let i = 0; i < 1500; i++) pace.frame(16.7);
  assert.equal(pace.value, 1);
  // Misses while this page needs little time are somebody else's.
  for (let i = 0; i < 400; i++) pace.frame(33.4, 4);
  assert.equal(pace.value, 1);
});

test("5250 whole frames name every moment of the film", () => {
  assert.equal(frameCount, 5250);
  assert.equal(frameRate, 60);
  for (const c of cuts) assert(Math.abs(c.start*frameRate-Math.round(c.start*frameRate)) < 1e-6);
  let last = null, shot = -1;
  for (let i = 0; i < frameCount; i++) {
    const e = frameTime(i), pose = filmPose(filmTime(e)), now = cutAt(e);
    assert(pose.position.every(Number.isFinite) && [pose.yaw, pose.pitch, pose.fov, pose.tau].every(Number.isFinite));
    assert(now === shot || now === shot+1);
    if (now === shot) assert(pose.tau >= last.tau && (pose.lit || !last.lit), "at frame "+i);
    last = pose; shot = now;
  }
});

test("the same instant puts the carrier in the same place in every look", () => {
  const at = {};
  for (const [name, a, b] of [["road", 0, 17.4], ["back", 400, 410.4], ["ridge", 100, 109.7]]) {
    at[name] = steps(a, b, 3000).map(p => moment(p)).filter(m => m.lit);
    for (const m of at[name]) assert.deepEqual(carrierPosition(m), carrierState(m.carrier, m.tau).pos);
  }
  for (const other of ["back", "ridge"]) for (const m of at[other]) {
    const same = at.road.reduce((a, b) => Math.abs(a.tau-m.tau) < Math.abs(b.tau-m.tau) ? a : b);
    if (Math.abs(same.tau-m.tau) > 1e-3) continue;
    const gap = Math.hypot(...carrierPosition(m).map((v, i) => v-carrierPosition(same)[i]));
    assert(gap < .2, `${other} at ${m.tau}: ${gap}`);
  }
  // Nothing without a carrier in it is thrown for minutes, and the engine stops once.
  for (const p of [205, 508, 610, 709]) assert(Math.hypot(...carrierPosition(moment(p)).map((v, i) => v-getApcState(1e3).pos[i])) < 40);
  let was = true;
  for (const p of steps(0, 17.4, 2000)) { const on = engineRuns(moment(p)); assert(was || !on); was = on; }
  assert.equal(was, false);
});

test("the spatial mix follows the visible embers and keeps local sounds ahead of the blow", async () => {
  const { Sound } = await import("../docs/effects/perihelion/src/sound.js");
  const { roadsideCoals } = await import("../docs/effects/perihelion/src/farm.js");
  const sound = new Sound(silentContext(), {}, {});
  const events = [], positions = new Map();
  sound.shot = (name, level, point, options) => {
    if (options?.group === "before") events.push([name, sound.edit, point]);
  };
  sound.blow = () => events.push(["shock",sound.edit]);
  sound.set = (track, level, point) => { if (level > 0) positions.set(track,point); };
  for (const cut of [cuts[0],cuts[1]]) {
    events.length=0;
    for (let frame=0; frame<cut.length*frameRate; frame++) {
      sound.edit=cut.start+frameTime(frame);
      sound.update(filmPose(filmTime(sound.edit)));
    }
    const local=events.find(e=>e[0]==="embers-2");
    assert(local && local[2].every(Number.isFinite));
    assert(local[1] < events.find(e=>e[0]==="shock")[1]);
  }
  sound.update(filmPose(604));
  roadsideCoals.forEach(({position},i)=>assert.deepEqual(positions.get(sound.embers[i][0]),position));
});

test("the whole edit is heard with five blows and radio cut by the light", async () => {
  const { Sound, radio } = await import("../docs/effects/perihelion/src/sound.js");
  const sound = new Sound(silentContext(), {}, {}), blows = [];
  sound.blow = () => blows.push(cutAt(sound.edit));
  for (let i = 0; i < Math.round(pictureLength*frameRate); i++) {
    sound.edit = frameTime(i);
    sound.update(filmPose(filmTime(sound.edit)));
  }
  assert.deepEqual(blows, [0, 1, 2, 3, 4]);
  for (const c of cuts.slice(0, 3)) {
    const talk = radio.filter(r => r[0] >= c.from && r[0] < c.from+c.length).at(-1);
    const flash = steps(c.from, c.from+c.length-.01, 6000).find(p => moment(p).lit);
    assert(Math.abs(talk[0]+talk[3]-talk[2]-flash) <= 1.01/frameRate, c.id);
  }
});

// Plays edit seconds with their readiness through the same code as the lesson.
async function listen(frames, { audible = () => true, jumps = [] } = {}) {
  const { Sound } = await import("../docs/effects/perihelion/src/sound.js");
  const { createPlayback } = await import("../docs/effects/perihelion/src/playback.js");
  const sound = new Sound(silentContext(), {}, {}), playback = createPlayback(), blows = [], did = [];
  const pause = sound.pause.bind(sound); let pauses = 0, now = 0;
  sound.pause = () => { pauses++; pause(); };
  sound.blow = () => blows.push(now);
  frames.forEach(([ms, e, ready], i) => {
    now = e;
    if (jumps.includes(i)) playback.jump();
    did.push(playback.frame(sound, { audible: audible(i), ready: !!ready, dt: ms/1000 }, filmPose(filmTime(e))));
  });
  return { blows, pauses, did, sound };
}
// Recorded on a busy graphics card: gap in ms, edit second, picture ready.
const waits = [[16.7, 55.9142, 1], [16.7, 55.9309, 1], [33.3, 55.9642, 0], [16.6, 55.9642, 1], [33.3, 55.9975, 0], [16.7, 55.9975, 1]];

test("a picture that waits for the gas keeps the last blow and its tail", async () => {
  const { blows, pauses, did } = await listen(waits);
  assert.deepEqual(blows, [55.9642]);
  assert.equal(pauses, 0);
  assert.deepEqual(did, ["play", "play", "hold", "play", "hold", "play"]);
});

test("a jump, a pause and a cut are not mistaken for a wait", async () => {
  // A jump over the blow, also a short one and one that lands on a waiting picture.
  for (const to of [55.99, 57]) for (const ready of [1, 0]) {
    const jumped = await listen([[16.7, 55.9142, 1], [16.7, to, ready], [16.7, to+.0167, 1]], { jumps:[1] });
    assert.deepEqual(jumped.blows, []);
    assert.equal(jumped.pauses, 1);
  }
  // The viewer pauses while the picture waits. The blow was not reached, so it comes after.
  const early = [[16.7, 55.9, 1], [33.3, 55.9142, 0], [16.7, 55.9142, 0], [16.7, 55.9142, 1], ...waits.slice(1)];
  const paused = await listen(early, { audible: i => i !== 2 });
  assert.equal(paused.pauses, 1);
  assert.deepEqual(paused.blows, [55.9642]);
  // A pause after the clock has passed it says nothing late.
  const late = await listen(waits, { audible: i => i !== 2 });
  assert.deepEqual(late.blows, []);
  // The far shot ends in the ruins. The tail lives on and nothing strikes again.
  const over = await listen([...waits, [16.7, 58.49, 1], [16.7, 58.5067, 0], [16.7, 58.5067, 1], [16.7, 58.5234, 1]]);
  assert.deepEqual(over.blows, [55.9642]);
  assert.equal(over.pauses, 0);
});

test("loops stop when the picture is gone for long, and the place is kept", async () => {
  const gone = Array.from({ length:40 }, () => [16.7, 55.9475, 0]);
  const { blows, pauses, did } = await listen([waits[0], waits[1], ...gone, [16.7, 55.9642, 1]]);
  assert.equal(did[3], "hold");
  assert.equal(did.at(-2), "hush");
  assert.equal(pauses, 0);
  assert.deepEqual(blows, [55.9642]);
});
