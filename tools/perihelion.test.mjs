import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sidePlanes, inView } from "../docs/effects/perihelion/scene/renderer.js";
import { openWheelWells } from "../docs/effects/perihelion/scene/wheel-wells.js";
import { APC_WHEEL_LOCAL, getApcState } from "../docs/effects/perihelion/scene/scene.js";
import { terrainH } from "../docs/effects/perihelion/scene/terrain.js";
import { roadHeat, fencePost } from "../docs/effects/perihelion/scene/thermal.js";
import { cloudTop, deckOpening, fireballRadius, groundZero, range, secondPeak, shockAtCabin, shockRadius, timeAt } from "../docs/effects/perihelion/src/blast.js";
import { debrisRadius } from "../docs/effects/perihelion/src/runup.js";
import { buildRuins } from "../docs/effects/perihelion/src/farm.js";
import { hearths } from "../docs/effects/perihelion/src/combustion.js";
import { carrierPosition, carrierState, engineRuns, wreckState } from "../docs/effects/perihelion/src/carrier.js";
import { cut, duration, filmPose, firstLight, moment, pictureEnd, secondLight } from "../docs/effects/perihelion/src/film.js";
import { shutter } from "../docs/effects/perihelion/tools/shutter.js";
import { subtitleLevel, cuts, cutAt, duration as whole, filmTime, frameCount, frameRate, frameTime, pictureLength } from "../docs/effects/perihelion/src/edit.js";
import { billowWeights, release, resetFields, stepAfter } from "../docs/effects/perihelion/live/gas.js";
import { relief } from "../docs/effects/perihelion/live/relief.js";
import { createPace, valleyPixels } from "../docs/effects/perihelion/src/pace.js";
import { perihelionLesson } from "../docs/effects/perihelion/lesson.js";
import { getEffect } from "../docs/src/catalog.js";

const steps = (a, b, n=600) => Array.from({length:n+1}, (_, i) => a+(b-a)*i/n);

test("billow resets are invisible throughout the solver step, including late steps", () => {
  let resets = 0;
  for (let t = release; t < 92;) {
    const next = t + stepAfter(t);
    const fields = resetFields(t, next);
    for (const [k, reset] of fields.entries()) if (reset) {
      assert.equal(k, resets++ % 2);
      for (const sample of steps(t,next,10)) assert.equal(billowWeights(sample)[k],0);
    }
    t = next;
  }
  assert.equal(resets,30);
});

test("neither view of the crown switches billow fields in a few frames", () => {
  for (const cut of cuts.filter(c => c.id === "near" || c.id === "far")) {
    let last, changes=0;
    const start = Math.round(cut.start*frameRate);
    for (let i=start; i<start+cut.length*frameRate; i++) {
      const now = filmPose(filmTime(frameTime(i)));
      const [a,b] = billowWeights(now.tau);
      assert(a >= 0 && b >= 0 && a+b === 1);
      if (last !== undefined) {
        changes += Math.abs(a-last);
        assert(Math.abs(a-last)<.08, "jump at frame "+i);
      }
      last = a;
    }
    assert(changes>7);
  }
});

test("the overhead pass preserves the valley floor, and extends past the road", () => {
  for(const z of [-2000,-780,-39,0,640]) for(const x of [-1200,0,18,70,1000])
    assert.equal(relief(x,z),terrainH(x,z));
  const mountains=[];
  for(let z=-10000;z<=14200;z+=320) for(let x=-12200;x<=12200;x+=320)
    mountains.push(relief(x,z));
  assert(mountains.every(h => Number.isFinite(h) && h>=-32 && h<3100));
  assert(Math.max(...mountains)>1500);
});

test("both exports keep the shutter within one shot at every edit", () => {
  for (const fps of [24,60]) {
    for(let i=0;i<Math.ceil(pictureLength*fps);i++) {
      const t=i/fps, cut=cuts[cutAt(t)], end=cut.start+cut.length;
      const samples=shutter(t,fps,end);
      assert(samples.every((s,j) => s>=t && s<end && s<t+.5/fps && cutAt(s)===cutAt(t)
        && (!j || s>samples[j-1])));
    }
    const fast = shutter(14.4,fps,17.4);
    assert(fast.length >= 9);
    assert(Math.abs((fast[0]+fast.at(-1))*.5-14.4-.25/fps)<1e-6);
  }
  assert.equal(subtitleLevel(84.5),1);
  assert.equal(subtitleLevel(whole),0);
});

test("the hull reacts during the first shock beat, before its long throw", () => {
  const carrier=7.95, rest=getApcState(carrier);
  const t = timeAt(range(rest.pos),shockRadius);
  assert.deepEqual(carrierState(carrier,t).pos,rest.pos);
  const kick = carrierState(carrier,t+.006);
  assert(kick.pos[1]-rest.pos[1]>.22);
  assert.equal(kick.leftHeadlight+kick.rightHeadlight,0);
  const rise = carrierState(carrier,t+.012);
  assert(rise.pos[1]-rest.pos[1]>.22);
  assert(Math.abs(rise.hullMat[9]-rest.hullMat[9])>.05);
  assert(rise.wheelDrops.some((h,i) => h<rest.wheelDrops[i]-.04));
});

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
  // The return has many embers but only two strong sources.
  assert.equal(fuel(63).filter(x=>x>.40).length,2);
  assert(Math.max(...fuel(63))<1);
  assert.deepEqual(fuel(12.6),first);
});

test("all eight arches clear the winter tyre and leave its moving vertices alone", () => {
  const mesh = readFileSync(new URL("../docs/effects/second-sun/assets/winter-apc.bin",import.meta.url));
  const n = mesh.readUInt32LE(8), m = mesh.readUInt32LE(12);
  const original = new Float32Array(mesh.buffer,mesh.byteOffset+16,12*n);
  const indices = new Uint32Array(mesh.buffer,mesh.byteOffset+16+48*n,m);
  const [v, faces] = openWheelWells(original,indices);
  assert.equal(faces.length%3,0);
  assert(v.every(Number.isFinite));
  assert(faces.every(j=>j*12+11<v.length));
  const wheels = (verts,list) => list.filter(j=>verts[12*j+9]>0);
  assert.deepEqual(wheels(v,faces),wheels(original,indices));
  for (const [x,y,z] of APC_WHEEL_LOCAL) {
    let rim=Infinity;
    for (const j of faces) {
      const k=j*12;
      if (v[k+9]!==0 || v[k]*Math.sign(x)<=.80) continue;
      rim=Math.min(rim, Math.hypot(v[k+1]-y,v[k+2]-z));
    }
    assert(rim>.68 && rim<.69, "arch radius "+rim);
  }
});

test("lamps lose power independently before impact, even on a seek", () => {
  const at=tau=>carrierState(7.7,tau);
  for(const t of [.18,.049,.12,.08]) assert.equal(at(t).leftHeadlight+at(t).rightHeadlight,0);
  assert.equal(at(.036).leftHeadlight,0);
  assert(at(.036).rightHeadlight>.4);
  assert(at(0).rightHeadlight>.99 && at(0).leftHeadlight>.99);
});

test("camera recoil starts continuously on the climb through the deck", () => {
  const near=cuts.find(c=>c.id==="near");
  let previous=filmPose(near.from);
  for(let i=1;i<near.length*frameRate;i++) {
    const pose=filmPose(near.from+frameTime(i));
    assert(Math.abs(pose.pitch-previous.pitch)<.0042, "step at "+i);
    previous=pose;
  }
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

test("the forest keeps entire swept crowns at the edges of a shifted view", () => {
  // Looking down -Z from X=5 with unit focal length.
  const sides=sidePlanes([1,0,0,0, 0,1,0,0, 0,0,-1,-1, -5,0,-.2,0]);
  assert(inView(sides,5,0,-10,0));
  for (const sign of [-1,1]) {
    assert(!inView(sides,5+sign*20,0,-10,1));
    assert(inView(sides,5+sign*11,0,-10,1));
  }
  assert(!inView(sides,5,0,10,1));
});

test("adaptive rendering actually reduces 720p on the first step", () => {
  const cap=1920*1080;
  assert.equal(valleyPixels(1280,720,1,.9,cap),1152*648);
  assert.equal(valleyPixels(2560,1440,2,1,cap),cap);
  assert.equal(valleyPixels(320,480,1,.6,cap),320*480);
  assert.equal(valleyPixels(800,600,2,1,cap),1200*900);
});

test("the valley reacts quickly to sustained overload after a cut", () => {
  const pace = createPace({ least:.6 });
  pace.rest();
  for(let i=0;i<60;i++) pace.frame(23);
  assert(pace.value >= .6 && pace.value < .7);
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

test("near flames and wood crackle build before both blows and return in the ruins", async () => {
  const { Sound }=await import("../docs/effects/perihelion/src/sound.js");
  const sound=new Sound(silentContext(),{},{}), levels=new Map();
  sound.set=(track,level,point)=>levels.set(track,{level,point});
  const read=t=>{
    sound.update(filmPose(filmTime(t)));
    return ["flame","crack"].map(kind=>sound.localFire.reduce((sum,pair)=>{
      const {level,point}=levels.get(pair[kind]);
      assert(point.every(Number.isFinite));
      return sum+level;
    },0));
  };
  for (const [start,rise,peak,wind] of [[6,10.6,12.4,14],[19,22.9,24.3,25.4]]) {
    assert.deepEqual(read(start),[0,0]);
    const a=read(rise), b=read(peak);
    assert(a.every((v,i)=>v>0 && b[i]>v));
    assert.deepEqual(read(wind),[0,0]);
  }
  assert(read(66).every(level=>level>0));
  assert.deepEqual(read(78),[0,0]);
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
// Retain the recorded stalls and spacing around the far shot's impact.
// The extended climb shifts the cue 225 ms later in this edit.
// Columns are gap in ms, edit second and picture readiness.
const waits = [[16.7, 56.1392, 1], [16.7, 56.1559, 1], [33.3, 56.1892, 0], [16.6, 56.1892, 1], [33.3, 56.2225, 0], [16.7, 56.2225, 1]];

test("a picture that waits for the gas keeps the last blow and its tail", async () => {
  for (const [t,passed] of [[56.1725,false],[56.1892,true]]) {
    const pose=filmPose(filmTime(t));
    assert.equal(shockRadius(pose.tau)>=range(pose.position),passed);
  }
  const { blows, pauses, did } = await listen(waits);
  assert.deepEqual(blows, [56.1892]);
  assert.equal(pauses, 0);
  assert.deepEqual(did, ["play", "play", "hold", "play", "hold", "play"]);
});

test("a jump, a pause and a cut are not mistaken for a wait", async () => {
  // A jump over the blow, also a short one and one that lands on a waiting picture.
  for (const to of [56.215, 57]) for (const ready of [1, 0]) {
    const jumped = await listen([[16.7, 56.1392, 1], [16.7, to, ready], [16.7, to+.0167, 1]], { jumps:[1] });
    assert.deepEqual(jumped.blows, []);
    assert.equal(jumped.pauses, 1);
  }
  // The viewer pauses while the picture waits. The blow was not reached, so it comes after.
  const early = [[16.7, 56.125, 1], [33.3, 56.1392, 0], [16.7, 56.1392, 0], [16.7, 56.1392, 1], ...waits.slice(1)];
  const paused = await listen(early, { audible: i => i !== 2 });
  assert.equal(paused.pauses, 1);
  assert.deepEqual(paused.blows, [56.1892]);
  // A pause after the clock has passed it says nothing late.
  const late = await listen(waits, { audible: i => i !== 2 });
  assert.deepEqual(late.blows, []);
  // The far shot ends in the ruins. The tail lives on and nothing strikes again.
  const over = await listen([...waits, [16.7, 58.49, 1], [16.7, 58.5067, 0], [16.7, 58.5067, 1], [16.7, 58.5234, 1]]);
  assert.deepEqual(over.blows, [56.1892]);
  assert.equal(over.pauses, 0);
});

test("loops stop when the picture is gone for long, and the place is kept", async () => {
  const gone = Array.from({ length:40 }, () => [16.7, 56.1725, 0]);
  const { blows, pauses, did } = await listen([waits[0], waits[1], ...gone, [16.7, 56.1892, 1]]);
  assert.equal(did[3], "hold");
  assert.equal(did.at(-2), "hush");
  assert.equal(pauses, 0);
  assert.deepEqual(blows, [56.1892]);
});

test("relief bounds cover bilinear neighbours at tile corners without leaking across the range", async () => {
  const { tileHeights } = await import("../docs/effects/perihelion/live/relief.js");
  const size=24, a=new Uint8Array(size*size*4);
  a.set([137,191,0,0],4*(7*size+7));
  a.set([137,16,0,0],4*(8*size+8));
  a.set([172,225,0,0],4*(23*size+23));
  const top=tileHeights(a,size);
  assert.equal(top.length,3*3*4);
  const height=(x,y)=>top[(x+y*3)*4]*256+top[(x+y*3)*4+1];
  for (const [x,y] of [[0,0],[0,1],[1,0],[1,1]]) assert.equal(height(x,y),137*256+191);
  assert.equal(height(2,2),172*256+225);
  assert.equal(height(1,2),0);
  assert.equal(height(2,1),0);
});

test("spruce atlas preserves gaps, directional needles and patchy snow between captures", async () => {
  const { spruceSpray } = await import("../docs/effects/perihelion/scene/needles.js");
  const atlas=spruceSpray();
  const {width,height,spruceAlbedo:rgba,spruceNormSnow:n}=atlas;
  assert.equal(rgba.length,width*height*4);
  assert.equal(n.length,rgba.length);
  assert.deepEqual(spruceSpray(),atlas);
  let gaps=0, needles=0, frost=0, slopes=0;
  for(let i=0;i<rgba.length;i+=4) {
    if(rgba[i+3]<=100) continue;
    needles++;
    if(n[i+3]>120) frost++;
    if(n[i+2]<220) slopes++;
    if((i/4)%width && rgba[i-1]<=100) gaps++;
  }
  assert.ok(needles>width*height*.2 && needles<width*height*.7);
  assert.ok(gaps>height*6);
  assert.ok(frost>needles*.08 && frost<needles*.75);
  assert.ok(slopes>needles*.12);
});
