import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sidePlanes, inView } from "../docs/effects/perihelion/scene/renderer.js";
import { openWheelWells } from "../docs/effects/perihelion/scene/wheel-wells.js";
import { APC_WHEEL_LOCAL, getApcState } from "../docs/effects/perihelion/scene/scene.js";
import { terrainH } from "../docs/effects/perihelion/scene/terrain.js";
import { roadHeat, fencePost } from "../docs/effects/perihelion/scene/thermal.js";
import { cloudTop, deckOpening, fireballRadius, range, secondPeak, shockAtCabin, shockRadius, timeAt } from "../docs/effects/perihelion/src/blast.js";
import { debrisRadius } from "../docs/effects/perihelion/src/runup.js";
import { carrierState, wreckState } from "../docs/effects/perihelion/src/carrier.js";
import { billowWeights, release, resetFields, stepAfter } from "../docs/effects/perihelion/live/gas.js";
import { relief } from "../docs/effects/perihelion/live/relief.js";
import { createPace, valleyPixels } from "../docs/effects/perihelion/src/pace.js";
import { perihelionLesson } from "../docs/effects/perihelion/lesson.js?v=3";
import { getEffect } from "../docs/src/catalog.js";

import { CameraController } from "../docs/effects/perihelion/scene/camera.js";
import { fireState } from "../docs/effects/perihelion/src/renderer.js";
import { advance, arrival, waveTime, limit, place, rates, sample, sliderPosition, sliderTime, updateCamera, views } from "../docs/effects/perihelion/src/sandbox.js";
import { Sound, takes, blowMix } from "../docs/effects/perihelion/src/sound.js";
import { createPlayback } from "../docs/effects/perihelion/src/playback.js";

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

test("the overhead pass preserves the valley floor, and extends past the road", () => {
  for(const z of [-2000,-780,-39,0,640]) for(const x of [-1200,0,18,70,1000])
    assert.equal(relief(x,z),terrainH(x,z));
  const mountains=[];
  for(let z=-10000;z<=14200;z+=320) for(let x=-12200;x<=12200;x+=320)
    mountains.push(relief(x,z));
  assert(mountains.every(h => Number.isFinite(h) && h>=-32 && h<3100));
  assert(Math.max(...mountains)>1500);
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

test("the cloud deck keeps opening as the column rises", () => {
  assert.equal(deckOpening(-1),0);
  assert.equal(deckOpening(0),0);
  assert(deckOpening(2.2) < deckOpening(10)*.6);
  assert(deckOpening(18) > deckOpening(10)+200);
  assert(deckOpening(43) < 2650);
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

test("the burnt carrier stays in the verge with its lights out", () => {
  const m = wreckState(), [x,y,z] = m.pos;
  assert.equal(m.leftHeadlight + m.rightHeadlight, 0);
  assert(m.hullMat[5] < 0 && Math.abs(m.hullMat[1]) > .9);
  assert(y-terrainH(x,z) > .85 && y-terrainH(x,z) < 1.65);
  assert(m.wheelDrops.length === 8 && m.hullMat.every(Number.isFinite));
  assert.deepEqual(m, wreckState());
});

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

test('every sound of the scene ships with its record', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../docs/audio-pack-eleven/perihelion/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.mp3')).sort();
  assert.deepEqual(files, takes.map(t => t + '.mp3').sort());
  const records = JSON.parse(readFileSync(new URL('manifest.json', dir)));
  assert.deepEqual(Object.keys(records).sort(), files);
  assert(Object.values(records).every(r=>r.kind === "sfx"));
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

test("the clock stops at the limit and scrubs reversibly from milliseconds to a minute", () => {
  assert.equal(sliderTime(1),limit);
  for (const t of [0,.0001,.1,.25,.5,1,7,30,limit]) assert(Math.abs(sliderTime(sliderPosition(t))-t)<1e-10);
  for (const rate of rates) {
    assert.equal(advance(limit,.05,rate),limit);
    const small = steps(0,1,999).reduce(t => advance(t,.02,rate),0);
    assert(Math.abs(small-advance(0,20,rate))<1e-9);
  }
  assert.equal(advance(0,.1,1),.1);
});

test("viewpoints share time, carrier and wave. Free flight works even when frozen", () => {
  assert.equal(getEffect("perihelion"), perihelionLesson);
  assert.ok(readFileSync(new URL(perihelionLesson.lessonMusic)).length > 0);
  assert.equal(views.length, 7);
  const c = new CameraController(null), positions = new Set();
  for (const [i,v] of views.entries()) {
    assert.equal(perihelionLesson.steps[i].id, "perihelion-"+v.id);
    place(c,v,1.8);
    updateCamera(c,.24,0,1.8);
    const state = sample(.24,v,c);
    assert.equal(state.tau,.24);
    assert.equal(state.carrier,sample(.24,views[0],c).carrier);
    assert(c.pos.every(Number.isFinite));
    positions.add(c.pos.join(","));
    const t = waveTime(c);
    updateCamera(c,t,0,1.8);
    assert(Math.abs(t-arrival(c.pos))<1e-6);
    updateCamera(c,.24,0,1.8);
    const p = [...c.pos];
    c.enterFreeFromCurrent(); c.keys.add("KeyW");
    updateCamera(c,.24,.05,1.8);
    assert.notDeepEqual(c.pos,p);
    assert.equal(sample(.24,v,c).tau,.24);
  }
  assert.equal(positions.size,views.length);
});

test("the spatial mix includes only effects and hits once at the listener", () => {
  assert(takes.every(name => !/radio|voice|lament/i.test(name)));
  const c = new CameraController(null);
  for (const v of views) {
    place(c,v,1.8); updateCamera(c,0,0,1.8);
    const t = arrival(c.pos);
    assert(t>0 && t<limit);
    const sound = new Sound(silentContext(), {}, {});
    let blows = 0;
    sound.blow = () => blows++;
    for (const dt of [-.01,-.001,0,.001,.02]) {
      sound.update(sample(t+dt,v,c));
      assert.equal(blows,dt < 0 ? 0 : 1,v.id);
    }
    sound.dispose();
  }
  for (const metres of [300,742,1400,3000,6000,14000,40000]) {
    const { near,mid,high,far } = blowMix(metres);
    assert(near+mid+high+far > .6 && Math.max(near,mid,high,far)<=1);
  }
});

test("a gas solver wait preserves tails, pauses and seeks clear stale sounds", () => {
  const playback = createPlayback(), calls = [];
  const sound = { update:()=>calls.push("play"), hush:()=>calls.push("hush"), pause:()=>calls.push("pause") };
  const frame = (ready,audible=true)=>playback.frame(sound,{ ready,audible,dt:.2 });
  frame(true); frame(false); frame(false); frame(false); frame(true);
  playback.jump(); frame(true); frame(true,false); frame(true,false);
  assert.deepEqual(calls,["play","hush","play","pause","play","pause"]);
});

test("no GLSL or WGSL shader in Perihelion uses reversed smoothstep edges", () => {
  const shaderFiles = [
    "../docs/effects/perihelion/live/view.wgsl.js",
    "../docs/effects/perihelion/live/gas.wgsl.js",
    "../docs/effects/perihelion/src/fire.js",
    "../docs/effects/perihelion/src/sky.js",
    "../docs/effects/perihelion/src/runup.js",
    "../docs/effects/perihelion/src/vapour.js",
    "../docs/effects/perihelion/src/combustion.js",
    "../docs/effects/perihelion/scene/shaders.js",
    "../docs/effects/perihelion/scene/post.js",
    "../docs/effects/perihelion/scene/volumetric.js",
    "../docs/effects/perihelion/scene/particles.js",
  ];
  const re = /smoothstep\(\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*,\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*,/g;
  for (const rel of shaderFiles) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    for (const m of src.matchAll(re)) {
      const a = parseFloat(m[1]), b = parseFloat(m[2]);
      assert(a < b, `Reversed smoothstep(${a}, ${b}, ...) in ${rel}`);
    }
  }
});

test("valley fireState evolves continuously across t=3.5s into a rising mushroom cloud", () => {
  const ridge = views[0];
  const c = new CameraController(null);
  place(c, ridge, 16/9);
  updateCamera(c, 0, 0, 16/9);
  const before = fireState(sample(3.49, ridge, c));
  const after = fireState(sample(3.51, ridge, c));
  assert(Math.abs(after.ball[3] - before.ball[3]) < 5, "fireball radius jumped across 3.5s");
  assert(Math.abs(after.light - before.light) < .02, "light jumped across 3.5s");
  assert(Math.abs(after.cloud[2] - before.cloud[2]) < 5, "cloud height jumped across 3.5s");
  assert(Math.abs(after.ridge - before.ridge) < 1e-6, "ridge flag jumped across 3.5s");
  const mid = fireState(sample(20, ridge, c));
  assert(mid.cloud[2] > 1800 && mid.cloud[2] < 3000, `expected rising cap at t=20s, got ${mid.cloud[2]}`);
  assert(mid.cloud[0] > 300, `expected toroidal ring at t=20s, got ${mid.cloud[0]}`);
  assert(mid.glow[0] > .2 && mid.glow[1] > .8, "expected glowing cap and stem at t=20s");
  // Rolling shock-snow blanket stays active through t=5.5s overlook and fades smoothly by t=7.2s.
  const at55 = fireState(sample(5.5, ridge, c));
  const at72 = fireState(sample(7.2, ridge, c));
  assert(at55.snow > .25, `expected rolling shock snow alive at t=5.5s, got ${at55.snow}`);
  assert.equal(at72.snow, 0, "expected shock snow faded out by t=7.2s");
});
