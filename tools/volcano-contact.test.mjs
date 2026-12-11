import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildVolcanoEnvironmentMesh,bakeShoreHeight,
} from "../docs/effects/volcano/mesh.js";
import {
  contactGeometry,
  createContactSystem,
  CONTACT_CAPACITY,
} from "../docs/effects/volcano/contact.js";

import { readFile } from "node:fs/promises";
import { decodeForgeMeshes } from "../docs/effects/volcano/forge-mesh.js";
const bytes = await readFile(new URL("../docs/effects/volcano/forge-mesh.bin", import.meta.url));
const {anvil, smith: smithMesh} = decodeForgeMeshes(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
const trace = contactGeometry([
  { mesh: buildVolcanoEnvironmentMesh(), origin: [0, 0, 0] },
  { mesh: anvil, anvil: true, origin: [0.62, 6.2, 0] },
]);

test("forge surface, inclined rock and the drop beyond the anvil lip are distinct", () => {
  const hit = (x, z) => trace([x, 12, z], [x, -8, z]);
  assert.ok(Math.abs(hit(0.66, 0.12).point[1] - 7.122) < 0.001);
  assert.ok(hit(0.66, 0.12).n[1] > 0.99);
  assert.equal(hit(0.66, 0.12).iron, true);
  assert.equal(hit(-4.8, -3.7).iron, false);
  assert.ok(hit(1.12, 0.34).point[1] < 6.3);
  assert.ok(hit(-4.8, -3.7).n[1] < 0.94);
});

test("iron chills a deposited skin while its core is still hot, then both solidify", () => {
  const state = createContactSystem(trace);
  const packedIron = () => {
    const count = state.pack(0);
    const deposits = [];
    for (let i = 0; i < count * 16; i += 16) {
      if (state.data[i + 12] === 4) {
        deposits.push({skin: state.data[i + 4], core: state.data[i + 11]});
      }
    }
    return deposits;
  };
  state.burst(0, 1);
  for (let i = 0; i < 145; i++) state.step(1 / 60, 0);
  assert.ok(packedIron().some(({skin, core}) => core > 0.4 && skin > 0 && skin < core * 0.7));
  for (let i = 0; i < 720; i++) state.step(1 / 60, 0);
  const cold = packedIron();
  assert.ok(cold.length > 0);
  assert.ok(cold.every(({skin, core}) => skin === 0 && core === 0));
});

test("pinch-off, landing, runout, secondary fall and solidification survive a reset and replay", () => {
  const state = createContactSystem(trace);
  function run() {
    state.reset();
    for (let i = 0; i < 4; i++) {
      state.burst(i % 2 ? -4 : 0, 1);
      for (let j = 0; j < 180; j++) state.step(1 / 60, 0);
    }
    const hot = state.getStats();
    for (let j = 0; j < 840; j++) state.step(1 / 60, 0);
    const cold = state.getStats();
    assert.ok(hot.released>=16 && hot.released<=40);
    assert.ok(hot.edgeDrops > 0);
    assert.ok(hot.impacts > hot.released);
    assert.ok(hot.merged > 0);
    assert.ok(hot.runoutSegments > 0);
    assert.equal(hot.emitters,4);
    assert.equal(cold.emitters,0);
    assert.ok(cold.patches > 0);
    assert.equal(cold.solid, cold.patches);
    assert.equal(cold.flows + cold.drops + cold.tongues, 0);
    assert.ok(state.pack(0) <= CONTACT_CAPACITY);
    assert.ok(state.data.every(Number.isFinite));
    return cold;
  }
  assert.deepEqual(run(), run());
});

test("returning melt crosses the lake surface before submerged rock", () => {
  const submerged = (a, b) => a[1] > -1 && b[1] <= -1
    ? { point: [a[0], -1, a[2]], n: [0, 1, 0] } : null;
  const state = createContactSystem(submerged);
  state.burst(0, 1, true);
  const hits = [];
  for (let i = 0; i < 300; i++) state.step(1 / 60, 0, (...hit) => hits.push(hit));
  assert.equal(hits.length,state.getStats().released);
  assert.ok(hits.length>=6);
  assert.equal(state.getStats().lakeReturns, hits.length);
  assert.equal(state.getStats().impacts, 0);
  for (const [point, amount, heat, speed] of hits) {
    assert.ok(Math.abs(point[1]) < 1e-8);
    assert.ok(amount > 0 && heat > 0 && speed > 0);
  }
  assert.ok(hits.some(([p]) => p[0] > 10 && p[2] > 6));
});

import {createLake} from "../docs/effects/volcano/surge.js";
import {createCeiling,outlets,ceilingHeight} from "../docs/effects/volcano/ceiling.js";

test("the bank feeds a sheet only after discharge arrives, then the free end falls",()=>{
  const lake=createLake(bakeShoreHeight(buildVolcanoEnvironmentMesh()));
  const state=createContactSystem(trace,lake),strikes=[], profiles=new Map();
  state.burst(-4,1,false,s=>strikes.push(s));
  for(let i=0;i<8;i++){lake.step(-4,null,1/60);state.step(1/60,-4);}
  assert.equal(state.pack(-4),0);
  let broken=0;
  for(let i=0;i<170;i++){
    lake.step(-4,strikes.shift(),1/60);state.step(1/60,-4,null,null,()=>broken++);
    const count=state.pack(-4);
    for(let n=0;n<count*16;n+=16)if(state.data[n+12]===0){
      const seed=state.data[n+13], heights=profiles.get(seed) || [];
      heights.push(state.data[n+9]);
      profiles.set(seed,heights);
    }
  }
  assert.equal(broken,2);
  const arcs=[...profiles.values()];
  assert.equal(arcs.length,6); // main rim and two shoulders at each of two breaks
  assert.ok(arcs.some(y=>Math.max(...y)>7));
  assert.ok(arcs.some(y=>Math.max(...y)-y.at(-1)>1));
  for (const heights of arcs) {
    const apex=heights.indexOf(Math.max(...heights));
    assert.ok(apex>0 && apex<heights.length-2);
    for(let i=2;i<heights.length;i++) {
      const acceleration=(heights[i]-2*heights[i-1]+heights[i-2])*3600;
      assert.ok(Math.abs(acceleration+12)<.02);
    }
  }
  assert.ok(state.getStats().anvilDeposits>0);
});

test("the first heavy bead occupies the moving sheet tip on its release frame",()=>{
  const state=createContactSystem(trace);
  state.burst(0,1);
  for(let i=0;i<120;i++){
    state.step(1/60,0);
    if(!state.getStats().released)continue;
    const count=state.pack(0), tips=[], beads=[];
    for(let o=0;o<count*16;o+=16){
      if(state.data[o+12]===0)tips.push(state.data.slice(o+8,o+11));
      if(state.data[o+12]===1)beads.push(state.data.slice(o+4,o+7));
    }
    assert.ok(beads.length);
    for(const bead of beads)assert.ok(tips.some(p=>Math.hypot(...p.map((v,k)=>v-bead[k]))<1e-4));
    return;
  }
  assert.fail("no release");
});

test("melt hangs from a supported edge before its neck releases",()=>{
  const state=createContactSystem(trace);
  state.burst(0,1);
  let largestExtension=0, sawBulb=false;
  for(let i=0;i<240;i++){
    state.step(1/60,0);
    const count=state.pack(0);
    for(let o=0;o<count*16;o+=16)if(state.data[o+12]===5){
      const extension=state.data[o+1]-state.data[o+9];
      largestExtension=Math.max(largestExtension,extension);
      if(extension>.01 && state.data[o+14]>.65)sawBulb=true;
    }
  }
  assert.ok(sawBulb && largestExtension>.02 && state.getStats().edgeDrops>0);
});

test("roof parcels accelerate, leave a gap and displace the lake only on arrival",()=>{
  const roof=createCeiling(),hits=[];
  for(let i=0;i<260;i++)roof.step(1/60,true,-4,()=>.13,(p,m,h,v)=>hits.push({p,m,v}));
  assert.ok(hits.length>=1);
  for(const {p,m,v} of hits){assert.ok(Math.abs(p[1]+3.87)<.0001 && m>0 && v>24);}
  roof.reset();
  for(let i=0;i<130;i++)roof.step(1/60,true,-4,()=>0);
  assert.equal(roof.landings,0);
  assert.ok(roof.sections.subarray(0,roof.count*4).some((y,i)=>i%4===2 && y<ceilingHeight(...outlets[0])-2));
  for(let i=0;i<300;i++)roof.step(1/60,false,-4,()=>0);
  assert.equal(roof.count,0);
});

import { createSmith, hammerStroke, SMITH_ORIGIN } from "../docs/effects/volcano/smith.js";

test("the hammer meets the blank on the Blender face and the left boot stays planted during a heat reflex", () => {
  const smith=createSmith(), sounds=[];
  smith.evaluate(26,0,0);
  const {hammer,billet,feet}=smith.state();
  const hit=trace([hammer[0],8,hammer[2]],[hammer[0],7,hammer[2]]);
  assert.ok(Math.abs(hit.point[1]+.024-hammer[1])<.001);
  assert.ok(Math.hypot(...billet.map((p,i)=>p-hammer[i]))<.004);
  const verts=smithMesh.verts.slice();
  const indices=smithMesh.indices.filter(i=>verts[i*9+8]===10);
  for(const i of new Set(indices)) {
    const o=i*9, b=16*verts[o+6], [x,y,z]=verts.slice(o,o+3);
    for(let k=0;k<3;k++) {
      const m=smith.palette;
      verts[o+k]=m[b+k]*x+m[b+4+k]*y+m[b+8+k]*z+m[b+12+k];
    }
  }
  const blank=contactGeometry([{mesh:{verts,indices},origin:SMITH_ORIGIN}]);
  const steel=blank([hammer[0],8,hammer[2]],[hammer[0],7,hammer[2]]);
  assert.ok(steel && Math.abs(steel.point[1]-hammer[1])<.001);
  for(let i=0;i<50;i++) smith.tick(1/60,i/60,.72,0,
    ()=>({touch:i===0,radiance:i<25?.95:0}),(name)=>sounds.push(name));
  const hot=smith.state();
  assert.equal(hot.contacts,1);
  assert.ok(hot.burn>.4 && hot.step>.10);
  assert.ok(sounds.includes("step") && sounds.includes("recoil"));
  assert.ok(Math.hypot(...feet[0].map((n,i)=>n-hot.feet[0][i]))<.002);
  assert.ok(smith.palette.every(Number.isFinite));
  smith.reset();
  assert.equal(smith.state().burn,0);
});

test("the smith carries the hammer low, winds up, makes contact, rebounds and settles", () => {
  const smith=createSmith();
  function height(age) {
    const pose=hammerStroke(age);
    smith.evaluate(26+age,pose.lift,0,pose.work);
    return smith.state().hammer[1];
  }
  assert.ok(height(-3)<7 && height(1.2)<7);
  assert.ok(height(-.20)>8.15);
  assert.ok(Math.abs(height(0)-7.146)<.001);
  assert.ok(height(.12)>height(0)+.16);
  const positions=[];
  for(let t=42;t<=46;t+=.1) {
    smith.evaluate(t,0,0,0);
    const pose=smith.state();
    positions.push(pose.billet[0]);
    assert.ok(pose.hammer[1]<7 && pose.grip[1]<7.4);
  }
  assert.ok(Math.max(...positions)-Math.min(...positions)>.08);
});

test("a hot drop reaching a glove during its heat reflex produces one breath", () => {
  const smith=createSmith(), sounds=[];
  function tick(touch) {
    smith.tick(1/60,0,0,0,()=>({touch,radiance:1.1}),(name)=>sounds.push(name),0);
  }
  for(let i=0;i<20 && !smith.state().flinches;i++) tick(false);
  assert.equal(smith.state().flinches,1);
  tick(true);
  assert.equal(smith.state().contacts,1);
  assert.equal(sounds.filter(name=>name==="recoil").length,1);
});

test("returning drops collide with the current sampled surface",()=>{
  const lake={bank:()=>[13,8],incoming:()=>1,sample:(x,z)=>.62+.04*x-.03*z};
  const state=createContactSystem(()=>null,lake),hits=[];
  state.burst(0,1,true);
  for(let i=0;i<280;i++)state.step(1/60,0,p=>hits.push(p));
  assert.ok(hits.length>0);
  for(const p of hits)assert.ok(Math.abs(p[1]-lake.sample(p[0],p[2]))<.001);
});

test("shoulders, sleeves and apron have paired weights while the workpiece stays rigid",()=>{
  const pairs=new Set();
  for(let i=0;i<smithMesh.verts.length;i+=9){
    const v=smithMesh.verts,primary=v[i+6],secondary=Math.floor(v[i+7]);
    const weight=(v[i+7]-secondary)*256/255;
    assert.ok(primary<15 && secondary<15 && weight>=0 && weight<=.51);
    if(v[i+8]===10)assert.equal(weight,0);
    if(weight>.08)pairs.add([primary,secondary].sort((a,b)=>a-b).join("/"));
  }
  for(const pair of ["1/3","3/4","1/6","6/7","0/9","0/12","0/1"])assert.ok(pairs.has(pair),pair);
});

import {acousticPath} from "../docs/effects/volcano/acoustics.js";
test("camera orbit swaps stereo sides and basalt attenuates and filters a source",()=>{
  const terrain=new Uint8Array(192*192), ear=[-6,1,0], source=[6,1,0];
  const direct=acousticPath(ear,[1,0,0],source,terrain,4);
  assert.equal(direct.pan,1);
  assert.equal(acousticPath(ear,[-1,0,0],source,terrain,4).pan,-1);
  assert.ok(acousticPath([-30,1,0],[1,0,0],source,terrain,4).gain<direct.gain);
  for(let z=0;z<192;z++)terrain.fill(135,z*192+93,z*192+99);
  const shaded=acousticPath(ear,[1,0,0],source,terrain,4);
  assert.ok(shaded.cutoff<1100 && shaded.gain<direct.gain*.34);
});
