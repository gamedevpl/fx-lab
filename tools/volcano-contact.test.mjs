import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildVolcanoEnvironmentMesh,buildLavaSeaMesh,bakeShoreHeight,
} from "../docs/effects/volcano/mesh.js";
import {
  contactGeometry,
  createContactSystem,
  CONTACT_CAPACITY,SHEET_CAPACITY,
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

import {eruptionBranch,fissures} from "../docs/effects/volcano/eruption.js";
import {createLake,forgeVents} from "../docs/effects/volcano/surge.js";
import {createCeiling,outlets,ceilingHeight} from "../docs/effects/volcano/ceiling.js";

test("the forge stands on the shelf and all authored vent mouths stay submerged at low water",()=>{
  const mesh=buildVolcanoEnvironmentMesh(), shore=bakeShoreHeight(mesh);
  const ground=contactGeometry([{mesh,origin:[0,0,0]}]);
  const lake=createLake(shore);
  const height=(x,z)=>ground([x,12,z],[x,-12,z])?.point[1] ?? -12;
  for(const [x,z] of [[-.34,-.24],[-.47,.235],[.62,0]])
    assert.ok(Math.abs(height(x,z)-6.2)<.01);
  assert.ok(height(2.5,1.8)<4 && height(.9,3.8)<3);
  for(const [x,z] of forgeVents){
    for(const [dx,dz] of [[0,0],[.8,0],[-.8,0],[0,.8],[0,-.8]]){
      assert.ok(lake.isOpenWater(x+dx,z+dz,-4));
      assert.ok(height(x+dx,z+dz)<-4.7);
    }
  }
});

test("each eruption branch starts over water and the five vents open in sequence",()=>{
  const lake=createLake(bakeShoreHeight(buildVolcanoEnvironmentMesh()));
  const branches=Array.from({length:24},(_,i)=>eruptionBranch(i));
  for(const [i,b] of branches.entries()){
    const m=fissures[i%fissures.length];
    assert.deepEqual(b,eruptionBranch(i));
    assert.ok(lake.isOpenWater(b.x,b.z,-4),"land at branch "+i);
    assert.ok(Math.hypot(m.x-b.x,m.z-b.z)<=m.radius);
    assert.ok(b.vertical>0 && b.outward>0 && b.delay>=m.delay && b.delay<m.delay+.5);
  }
  assert.equal(fissures.length,5);
  for(let i=1;i<fissures.length;i++)assert.ok(branches[i].delay>branches[i-1].delay);
});

test("live sheet edges retain their own solver slots as earlier sheets drain",()=>{
  const state=createContactSystem(trace),seen=new Map();
  let shifted=0;
  for(let i=0;i<210;i++){
    if(i%24===0)state.burst(-4,1,true);
    state.step(1/60,-4);
    const count=state.pack(-4), slots=new Set();
    assert.ok(state.sheetCount<=SHEET_CAPACITY && state.sheetCount<=count);
    for(let j=0;j<count;j++){
      const offset=16*j;
      assert.equal(state.data[offset+12]===0,j<state.sheetCount);
      if(j>=state.sheetCount)continue;
      const id=state.data[offset+15],slot=id&31;
      const seed=state.data[offset+13],key=[id>>>5,seed].join("/");
      assert.ok(Number.isInteger(id) && id>=0 && id<2**24);
      assert.ok(Number.isInteger(slot) && slot>=0 && slot<SHEET_CAPACITY && !slots.has(slot));
      slots.add(slot);
      if(seen.has(key)){
        assert.equal(slot,seen.get(key).slot);
        if(j!==seen.get(key).j)shifted++;
      }
      seen.set(key,{slot,j});
    }
  }
  assert.ok(shifted>0);
});

test("the hammer pulse crosses the dry shelf before it reaches progressively more distant liquid",async()=>{
  const {rockArrival,coastRadius}=await import("../docs/effects/volcano/impact-wave.js");
  const shore=bakeShoreHeight(buildVolcanoEnvironmentMesh()),dx=Math.cos(.70),dz=Math.sin(.70);
  for(const level of [0,-4]){
    const lake=createLake(shore),quiet=createLake(shore);
    const edge=coastRadius(lake.coast,.70,level),shoreTime=rockArrival(dx*edge,level,dz*edge);
    const probes=[1,4,9,17].map(s=>[.62+dx*(edge+s),dz*(edge+s)]);
    const arrival=probes.map(()=>Infinity),sources=[];
    createContactSystem(trace,lake).burst(level,1,false,s=>sources.push(s));
    assert.deepEqual(sources,[]);
    for(let frame=1;frame<=240;frame++){
      lake.step(level,null,1/60);quiet.step(level,null,1/60);
      probes.forEach(([x,z],i)=>{
        if(lake.sample(x,z)-quiet.sample(x,z)>.12)arrival[i]=Math.min(arrival[i],frame/60);
      });
    }
    assert.ok(rockArrival(2,5,0)<shoreTime && arrival[0]>=shoreTime-.06);
    assert.ok(arrival.every(Number.isFinite));
    assert.ok(arrival[1]>arrival[0]+.10 && arrival[2]>arrival[1]+.28 && arrival[3]>arrival[2]+.5);
    lake.reset();assert.deepEqual(Array.from(lake.wave),[0,0,0,0]);
  }
});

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

test("a rendered ballistic clot hands off at the exact distant rock triangle, then sticks and freezes",()=>{
  // Sloped 4 m slab beyond the original 18 m forge collision index.
  const verts=new Float32Array(4*9);
  for(const [i,p] of [[0,[28,3,0]],[1,[32,1,0]],[2,[28,3,4]],[3,[32,1,4]]])verts.set(p,i*9);
  const trace=contactGeometry([{mesh:{verts,indices:[0,2,1,1,2,3]},origin:[0,0,0]}]);
  const p=[28,6,2],v=[2,2,0];
  const hit=trace.flight(p,v,12,-4);
  assert.ok(hit && Math.abs(6+2*hit.time-6*hit.time**2-hit.point[1])<1e-8);
  assert.ok(Math.abs(hit.point[1]-(3-.5*(hit.point[0]-28)))<1e-8);
  const state=createContactSystem(trace),stamps=new Float32Array(48);
  const time=state.schedule(7,p,v,12,-4,1,.29,1.14);
  state.arrive(1+time-.00001,-4);
  assert.equal(state.getStats().patches,0);
  state.arrive(1+time,-4);
  assert.equal(state.getStats().fragmentLandings,1);
  assert.equal(state.getStats().flows,1);
  assert.ok(state.takeStamps(stamps)>0 && Math.abs(stamps[0]-hit.point[0])<1e-5);
  for(let n=0;n<6;n++)state.step(1/60,-4);
  assert.equal(state.getStats().runoutSegments,0);
  for(let n=0;n<120;n++)state.step(1/60,-4);
  assert.ok(state.getStats().runoutSegments>0);
  for(let n=0;n<720;n++)state.step(1/60,-4);
  assert.equal(state.getStats().flows,0);
  assert.ok(state.getStats().solid>0);
  assert.ok(state.pack(-4)>0);
  state.reset();assert.equal(state.getStats().patches,0);
  state.schedule(1,p,v,12,-4,0,.2,1);
  state.cancel(1);state.arrive(5,-4);
  assert.equal(state.getStats().fragmentLandings,0);
});

test("wet bank grows a rock-supported overhang and drives outward return discharge",()=>{
  const lake=createLake(bakeShoreHeight(buildVolcanoEnvironmentMesh())), queue=[],sent=[];
  const state=createContactSystem(trace,lake);
  state.burst(-4,1,false,s=>{queue.push(s);sent.push(s);});
  let previous=0,advances=0,retreats=0;
  for(let i=0;i<220;i++){
    lake.step(-4,queue.shift(),1/60);state.step(1/60,-4);
    const count=state.pack(-4);let length=0;
    for(let o=0;o<count*16;o+=16)if(state.data[o+12]===6)length+=state.data[o+15]-state.data[o+14];
    if(length>previous+.0001)advances++;
    if(length<previous-.0001)retreats++;
    previous=length;
  }
  assert.ok(advances>5 && retreats>5);
  assert.ok(sent.some(s=>s[4]===-1) && state.getStats().shelfLandings>=1);
});

test("the fissure keeps a residual neck at separation and stays within the 16 tube slots",()=>{
  const roof=createCeiling();
  let emissions=0,landings=0,legs=0;
  for(let i=0;i<2400;i++){
    const earlier=emissions;
    roof.step(1/60,i<1500||i%152<118,-4,()=>0,()=>landings++,()=>emissions++);
    assert.ok(roof.count<=16);
    const types=Array.from({length:roof.count},(_,j)=>roof.shapes[j*4+1]);
    if(emissions>earlier){
      assert.ok(types.includes(2) && types.includes(0));
      legs=Math.max(legs,types.filter(n=>n===0).length);
    }
    for(let n=0;n<roof.count*4;n+=4){
      assert.ok(roof.sections[n+2]>roof.sections[n+3]);
      assert.ok(roof.shapes[n]>0);
    }
  }
  assert.ok(emissions>20 && landings>emissions && legs>=4);
  roof.reset();
  assert.equal(roof.count,0);
  assert.ok(roof.lamp.every(v=>v===0));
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

import { createSmith, hammerStroke, forgeStroke, BLOWS, BLOW_POWER, SMITH_ORIGIN } from "../docs/effects/volcano/smith.js";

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

test("a blow triggers a squint, glance and exhale in order, and a reset clears them",()=>{
  const smith=createSmith(), pose=()=>({radiance:0,touch:false});
  const run=()=>{
    smith.impact(.94);
    const samples=[];
    for(let i=1;i<=100;i++){
      const t=i/60,s=hammerStroke(t,1,3);
      smith.tick(1/60,4+t,s.lift,0,pose,undefined,s.work,s);
      const {glance,release}=smith.state();
      samples.push([glance,release,smith.detail[0],smith.detail[1]]);
    }
    assert.ok(samples[4][2]>.75 && samples[4][0]===0);
    assert.ok(samples[49][0]>.8 && samples[49][1]<.05);
    assert.ok(samples[67][0]<.3 && samples[67][1]>.5 && samples[67][3]>.3);
    assert.deepEqual(samples.at(-1).slice(0,2),[0,0]);
    return samples;
  };
  const initial=run();
  smith.reset();
  assert.deepEqual(run(),initial);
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

test("the working elbow and glove remain continuous across all six blows and hot recoveries",()=>{
  for(const heated of [false,true]){
    const smith=createSmith();
    let previous,hit=0;
    for(let k=24*60;k<40*60;k++){
      const t=k/60,stroke=forgeStroke(t,(k-1)/60);
      if(t>=BLOWS[hit])smith.impact(BLOW_POWER[hit++]);
      const touch=heated && BLOWS.some(b=>Math.abs(t+.31-b)<.009);
      smith.tick(1/60,t,stroke.lift,0,()=>({touch,radiance:0}),undefined,stroke.work,stroke);
      const now=smith.joints;
      if(previous){
        for(const [joint,limit] of [[3,30],[4,21],[5,30]]){
          const q=joint*8;
          let dot=0;
          for(let j=q;j<q+4;j++)dot+=previous[j]*now[j];
          const degrees=360*Math.acos(Math.min(1,Math.abs(dot)))/Math.PI;
          assert.ok(degrees<limit,"joint "+joint+" at "+t+": "+degrees);
        }
      }
      previous=now.slice();
    }
    assert.equal(hit,6);
  }
});

test("all six strikes land on the billet and the hammer clears the iron on the return", () => {
  const smith=createSmith(), cold=()=>({radiance:0,touch:false});
  const table=contactGeometry([{mesh:anvil,anvil:true,origin:[.62,6.2,0]}]);
  let blows=0;
  for(let i=24*60;i<=40*60;i++){
    const t=i/60,prev=(i-1)/60,stroke=forgeStroke(t,prev);
    const strike=prev<BLOWS[blows] && BLOWS[blows]<=t;
    if(strike)smith.impact(BLOW_POWER[blows++]);
    smith.tick(1/60,t,stroke.lift,0,cold,undefined,stroke.work,stroke);
    const {hammer,billet}=smith.state();
    if(strike)assert.ok(Math.hypot(...hammer.map((v,k)=>v-billet[k]))<.004);
    // Transform the centre and the four corners of the striking face by
    // the same rotation as the model, including roll on the backswing.
    const m=smith.palette, b=16*5;
    for(const [x,z] of [[0,0],[.073,.065],[.073,-.065],[-.073,.065],[-.073,-.065]]){
      const [px,py,pz]=hammer.map((v,k)=>v+x*m[b+k]+z*m[b+8+k]);
      if(py>7.123 || Math.abs(px-.62)>1.1 || Math.abs(pz)>1.1)continue;
      const hit=table([px,8,pz],[px,py+.001,pz]);
      assert.ok(!hit,`hammer below anvil surface at ${t}s by ${hit?.point[1]-py}m`);
    }
  }
  assert.equal(blows,6);
});

test("the three swings take distinct paths and hit the held blank with planted feet",()=>{
  const backswing=[];
  for(const kind of [0,1,2]){
    const smith=createSmith();
    function pose(age){
      const p=hammerStroke(age,1,kind);
      smith.evaluate(26+age,p.lift,0,p.work,p);
      return smith.state();
    }
    const cocked=pose(-.30),contact=pose(0);
    backswing.push(cocked.hammer);
    assert.ok(Math.hypot(...contact.hammer.map((x,i)=>x-contact.billet[i]))<.004);
    assert.ok(Math.abs(contact.hammer[1]-7.146)<.001);
    for(let i=0;i<2;i++)assert.ok(Math.hypot(...contact.feet[i].map((x,j)=>x-cocked.feet[i][j]))<.004);
  }
  assert.ok(backswing[0][1]>backswing[1][1]+.3 && backswing[0][2]>backswing[1][2]+.20);
  assert.ok(Math.hypot(...backswing[0].map((x,i)=>x-backswing[2][i]))>.07);
});

test("a heavy swing shifts support before contact, keeps the billet on the face and lifts it to inspect afterwards",()=>{
  const smith=createSmith(), frames=new Map(),quiet=()=>({radiance:0,touch:false});
  for(let i=-90;i<=150;i++){
    const pose=hammerStroke(i/60,1,2);
    if(i===0)smith.impact(1.12);
    smith.tick(1/60,30.85+i/60,pose.lift,0,quiet,undefined,pose.work,pose);
    frames.set(i,smith.state());
  }
  for(const i of [-24,-17,-7,0]){
    const {billet,workpiece}=frames.get(i);
    const top=trace([billet[0],8,billet[2]],[billet[0],7,billet[2]]);
    assert.ok(top && Math.abs(billet[1]-top.point[1]-.024*(1-workpiece[0]))<.001);
  }
  const apex=frames.get(-24),contact=frames.get(0),inspect=frames.get(85);
  assert.ok(apex.balance.frontLoad<.35 && contact.balance.frontLoad>.70);
  assert.ok(Math.hypot(...contact.hammer.map((x,i)=>x-contact.billet[i]))<.004);
  assert.ok(inspect.billet[1]>contact.billet[1]+.18 && inspect.billet[0]<contact.billet[0]-.2);
});

test("a recovery step lifts, plants with a single footfall, holds its ground, then steps home",()=>{
  const smith=createSmith(), atRest=smith.state().feet, landings=[];
  let peak=0,firstPlant;
  for(let i=0;i<600;i++){
    smith.tick(1/60,i/60,0,0,()=>({touch:i===0,radiance:0}),(name,power,where)=>{
      if(name==="step")landings.push(where);
    },0);
    const {feet,balance}=smith.state();
    peak=Math.max(peak,feet[1][1]-atRest[1][1]);
    assert.ok(Math.hypot(...feet[0].map((n,k)=>n-atRest[0][k]))<.0001);
    if(i===60)firstPlant=feet[1];
    if(i===85)assert.deepEqual(feet[1],firstPlant);
    if(i===599)assert.ok(Math.abs(balance.hip)<.002 && Math.abs(balance.lean)<.002);
  }
  assert.ok(peak>.09 && firstPlant[0]<atRest[1][0]-.15);
  assert.equal(landings.length,2);
  for(const boot of landings)assert.ok(Math.abs(boot[1]-atRest[1][1])<.0001);
  assert.ok(Math.hypot(...smith.state().feet[1].map((v,i)=>v-atRest[1][i]))<.0001);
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

test("the breath emitter follows the mouth after a recoil",()=>{
  const smith=createSmith();
  let point;
  smith.tick(1/60,1,0,0,()=>({touch:true,radiance:1}),(name,_,p)=>{if(name==="recoil")point=p;},0);
  assert.ok(point[1]>7.6 && point[1]<8);
  const a=point.slice();
  for(let i=0;i<12;i++)smith.tick(1/60,1+i/60,0,0,()=>({touch:false,radiance:0}),null,0);
  assert.ok(Math.hypot(...point.map((n,k)=>n-a[k]))>.025);
});

test("returning drops collide with the current sampled surface",()=>{
  const lake={bank:()=>[13,8],incoming:()=>1,sample:(x,z)=>.62+.04*x-.03*z};
  const state=createContactSystem(()=>null,lake),hits=[];
  state.burst(0,1,true);
  for(let i=0;i<280;i++)state.step(1/60,0,p=>hits.push(p));
  assert.ok(hits.length>0);
  for(const p of hits)assert.ok(Math.abs(p[1]-lake.sample(p[0],p[2]))<.001);
});

test("the rolled hammer sleeve shares its entire elbow seam with the forearm",()=>{
  const v=smithMesh.verts, seam=new Map();
  for(let i=0;i<v.length;i+=9){
    const material=v[i+8];
    if(material!==0 && material!==12)continue;
    const pos=v.slice(i,i+3).join();
    if(!seam.has(pos))seam.set(pos,new Map());
    seam.get(pos).set(material,[v[i+6],v[i+7]]);
  }
  const shared=[...seam.values()].filter(s=>s.size===2);
  assert.equal(shared.length,26);
  for(const s of shared)assert.deepEqual(s.get(0),s.get(12));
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

test("all six powered strokes keep both tools seated during a hot-hand reflex",()=>{
  const smith=createSmith();
  let previous=0;
  for(let kind=0;kind<6;kind++){
    for(let i=-85;i<=0;i++){
      const pose=hammerStroke(i/60,1,kind);
      if(!i)smith.impact(1);
      const touch=i===-18 && kind===1;
      smith.tick(1/60,26+kind*2+i/60,pose.lift,0,
        ()=>({radiance:touch?1:0,touch}),undefined,pose.work,pose);
    }
    const {workpiece,hammer,billet,balance}=smith.state();
    assert.ok(workpiece[0]>previous && workpiece[0]<=.46);
    previous=workpiece[0];
    assert.ok(Math.hypot(...hammer.map((v,k)=>v-billet[k]))<.001);
    assert.ok(Math.abs(hammer[1]-7.122-.024*(1-previous))<.001);
    assert.ok(balance.elbow>=-.49 && balance.elbow<=.72);
    assert.ok(balance.scapula>=-.24 && balance.scapula<=.39);
  }
  assert.ok(smith.state().contacts>0);
  smith.renewBillet();
  assert.equal(smith.state().workpiece[0],0);
});

test("last blow through the eruption is a continuous camera move that closes the loop",async()=>{
  const {getForgeCameraTarget}=await import("../docs/effects/volcano/cinematography.js");
  let previous=getForgeCameraTarget(36.28);
  for(let tick=2177;tick<=2820;tick++){
    const shot=getForgeCameraTarget(tick/60);
    assert.ok(Math.abs(shot.dist-previous.dist)<.45);
    assert.ok(Math.abs(shot.yaw-previous.yaw)<.02);
    assert.ok(Math.hypot(...shot.pivot.map((v,k)=>v-previous.pivot[k]))<.11);
    previous=shot;
  }
  assert.deepEqual(previous,getForgeCameraTarget(0));
});

test("the light follows the hot end through impact, cooling, inspection and reset",()=>{
  const smith=createSmith();
  const rest=Array.from(smith.ironGlow);
  let impact,minimum=Infinity,highest=-Infinity;
  for(let i=0;i<145;i++){
    const pose=hammerStroke(i/60,1,2);
    if(!i)smith.impact(1.12);
    smith.tick(1/60,30.85+i/60,pose.lift,0,()=>({touch:false,radiance:0}),undefined,pose.work,pose);
    const {billet}=smith.state();
    const [x,y,z,flux]=smith.ironGlow;
    assert.ok(Math.hypot(x-billet[0],y-billet[1],z-billet[2])<1e-5);
    assert.ok(smith.joints.every(Number.isFinite));
    if(!i)impact=flux;
    highest=Math.max(highest,y);minimum=Math.min(minimum,flux);
  }
  assert.ok(highest>7.30 && minimum<impact && minimum>0);
  smith.reset();assert.deepEqual(Array.from(smith.ironGlow),rest);
});


test("two discontinuous ranks of basalt sit inside the continuous outer caldera",()=>{
  const {verts,indices,shelfIndices,shoreIndices}=buildVolcanoEnvironmentMesh();
  assert.ok(0<shelfIndices && shelfIndices<shoreIndices && shoreIndices<indices.length);
  assert.ok(verts.every(Number.isFinite));
  const sectors=Array.from({length:3},()=>new Set());
  let radius=0;
  for(let i=0;i<verts.length;i+=9){
    const x=verts[i],y=verts[i+1],z=verts[i+2];
    if(verts[i+8]!==1 || y<1 || y>24)continue;
    const r=Math.hypot(x,z);
    radius=Math.max(radius,r);
    sectors[r<59?0:r<94?1:2].add(Math.floor((Math.atan2(x,z)+Math.PI)*36/Math.PI)%72);
  }
  for(const band of sectors.slice(0,2))assert.ok(band.size>16 && band.size<72);
  assert.equal(sectors[2].size,72);
  assert.ok(radius>110);
  const sea=buildLavaSeaMesh();
  assert.equal(sea.verts[140*181*4],66);
  assert.ok(sea.verts.at(-4)>radius);
  assert.equal(sea.indices.length,(140+12)*180*6);
  assert.ok(sea.indices.every(i=>i<sea.verts.length/4));
});

test("overhead triangles can never fill the lake height field",()=>{
  const env=buildVolcanoEnvironmentMesh();
  const floor=bakeShoreHeight(env,96);
  const trimmed={verts:env.verts,indices:env.indices.subarray(0,env.shoreIndices)};
  assert.deepEqual(floor,bakeShoreHeight(trimmed,96));
  assert.ok(floor[48*96+48]>100);
  assert.ok(floor[20*96+48]<50);
  // An extra ceiling across an otherwise empty basin must stay invisible.
  const verts=new Float32Array(27);
  verts.set([-25,35,-25]);verts.set([25,35,-25],9);verts.set([0,35,25],18);
  assert.deepEqual(bakeShoreHeight({verts,indices:[0,1,2],shoreIndices:0},32),
                   bakeShoreHeight({verts,indices:[]},32));
});

test("a full and a crowded outlet conserve released volume through separate landings",()=>{
  const roof=createCeiling(),hits=[];
  let released=0,events=0,peak=0;
  for(let i=0;i<1200;i++){
    roof.step(1/60,i<925,-4,()=>0,
      (at,mass)=>hits.push({at,mass,i}),
      (x,y,z,r)=>{released+=1.9*(.83*r)**3;events++;});
    peak=Math.max(peak,roof.count);
  }
  const total=hits.reduce((s,h)=>s+h.mass,0);
  assert.ok(peak>=14 && peak<=16 && events>10 && hits.length>events);
  assert.ok(Math.abs(total-released)<1e-8);
  assert.ok(hits[0].i!==hits[1].i && Math.abs(hits[0].at[0]-hits[1].at[0])>.2);
  assert.equal(roof.count,0);
});

test("a loaded swing reverses lateral support and the jaw settles independently of the hammer",()=>{
  const actor=createSmith(), rest=()=>({radiance:0,touch:false}),samples=[];
  for(let k=-90;k<=120;k++){
    const s=hammerStroke(k/60,1,2);
    if(k===0)actor.impact(1.08);
    actor.tick(1/60,30.85+k/60,s.lift,0,rest,null,s.work,s);
    samples.push({sway:actor.state().balance.sway,mouth:actor.detail[1]});
  }
  assert.ok(samples[60].sway>.05 && samples[102].sway<-.05);
  assert.ok(Math.abs(samples.at(-1).sway)<.005);
  assert.ok(samples[102].mouth>samples[90].mouth+.23);
  assert.ok(samples[128].mouth<samples[102].mouth*.5);
  assert.ok(samples.every(p=>Math.abs(p.sway)<=.137 && p.mouth>=0 && p.mouth<=1.151));
});
