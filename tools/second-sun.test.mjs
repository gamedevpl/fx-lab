import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EFFECTS, getEffect } from "../docs/src/catalog.js";
import { secondSunLesson as lesson, passEdges } from "../docs/effects/second-sun/lesson.js";
import { lensToTime, timeToLens } from "../docs/effects/second-sun/src/lens-time.js";
import { CameraController } from "../docs/effects/second-sun/src/camera.js";
import { buildHeroTrees, getWorldState, forestFootprints, wirePoint, wireBreak } from "../docs/effects/second-sun/src/scene.js";
import { duration, filmPose } from "../docs/effects/second-sun/src/film.js";
import { settlingCues } from "../docs/effects/second-sun/src/location-audio.js";
import { brushFires, flamePower, yard } from "../docs/effects/second-sun/src/wake.js";
import { bakeFlame, fireSites } from "../docs/effects/second-sun/src/flame.js";
import { plumeAge, plumeBounds, plumeProgress, historySeconds } from "../docs/effects/second-sun/src/plume-motion.js";
import { cloudTracePlan, wilsonEnvelope } from "../docs/effects/second-sun/src/volumetric.js";
import { flowGrid } from "../docs/effects/second-sun/src/flow.js";
import { spraySeeds, spray, windGrid, carryCPU, gust } from "../docs/effects/second-sun/src/drift.js";
import { cabinImpact, CABIN_POS, cameraArrival, waveArrivalTime, propagationRadius, waveRadiusAt, waveAge, powderRadiusAt } from "../docs/effects/second-sun/src/terrain.js";
import { valleyHeights, valleyField } from "../docs/effects/second-sun/src/valley.js";
import { terrainH, flightBounds, terrainGrid, meshHeight, WORLD } from "../docs/effects/second-sun/src/terrain.js";

test("a broken line recoils from one point and rests on the terrain", () => {
  const a = [7,32,-40], b = [7,32,-8];
  const pole = {hitT:8};
  const snap = wireBreak(pole,pole,0,1);
  assert(snap > wireBreak(pole,pole,0,0));
  const point = (u,age,far) => wirePoint(a,b,u,0,1,snap+age,8,age,far);
  assert.deepEqual(point(.5,0,false), point(.5,0,true));
  assert.deepEqual(point(0,3,false), a);
  assert.deepEqual(point(1,3,true), b);
  assert(point(.5,1.4,false)[2] < point(.5,1.4,true)[2]-5);
  for (const far of [false,true]) {
    const [x,y,z] = point(.5,7,far);
    assert(Math.abs(y-terrainH(x,z)-.036)<.001);
  }
});

test("late fire sounds follow the burning wood within the stored history", () => {
  const end = filmPose(duration).t;
  assert(end <= yard.start+(yard.frames-1)/yard.hz);
  const cues = settlingCues();
  const forks = cues.filter(cue => cue.id.startsWith("settle-"));
  assert(forks.length >= 2);
  assert(cues.every(cue => cue.time < end));
  for (const cue of forks) {
    const site = brushFires.find(({x,y,z}) => x===cue.pos[0] && y===cue.pos[1] && z===cue.pos[2]);
    assert(site && cue.time > site.time);
    assert.equal(flamePower(site,site.time-.001),0);
    assert(flamePower(site,cue.time) > 0);
    assert(flamePower(site,end) > 0);
  }
});

test("the crown keeps rising while its base stays planted through the last shot", () => {
  const origin=[WORLD.BLAST_X,5.1,WORLD.BLAST_Z];
  const sample = t => {
    const dt=filmPose(t).t-WORLD.DET_TIME;
    return {...plumeBounds(dt,origin), progress:plumeProgress(plumeAge(dt))};
  };
  const initial=sample(duration-4);
  let prev=initial;
  for(let i=1;i<=240;i++) {
    const next=sample(duration-4+i/60);
    assert.equal(next.lo[1],initial.lo[1]);
    assert(next.hi[0]>prev.hi[0] && next.lo[0]<prev.lo[0]);
    assert(next.hi[1]>prev.hi[1] && next.progress>prev.progress);
    prev=next;
  }
  assert(prev.hi[1]-initial.hi[1]>80);
  assert(Math.abs(plumeAge(WORLD.DURATION-WORLD.DET_TIME)-historySeconds)<1e-8);
});

test("detailed flame fronts keep moving and follow the same sites as the crackle", () => {
  const frames=bakeFlame(), frameSize=32*48*32;
  assert.equal(frames.length,96*frameSize);
  assert.deepEqual(frames,bakeFlame());
  for(let frame=0;frame<96;frame++) {
    const offset=frame*frameSize;
    let base=0, head=0;
    for(let z=0;z<32;z++) for(let x=0;x<32;x++) {
      const row=offset+z*48*32+x;
      base+=frames[row+2*32];
      head+=frames[row+24*32];
    }
    assert(head>0 && head<base);
    if(frame) assert(frames.subarray(offset,offset+frameSize).some((v,i)=>v!==frames[offset-frameSize+i]));
  }
  brushFires.forEach((s,i)=>{
    const start=fireSites(s.time), late=fireSites(s.time+2);
    assert.equal(start[4*i+3],0);
    assert.deepEqual(late.slice(4*i,4*i+4),Float32Array.of(s.x,s.y,s.z,flamePower(s,s.time+2)));
  });
});

test("the complete flow cache fits a 4 by 4 by 4 WebGL2 atlas", () => {
  assert(flowGrid.steps <= 4**3 && flowGrid.size*4 <= 256);
  assert.equal(flowGrid.size%4,0);
});

test("a fallen stand emits from the crown while a sheltered tree only casts shade", () => {
  const footprints = forestFootprints([
    18, 12, -300, 20, 0, 5, 0.5, 1,
    60, 12, -300, 20, 0, 5, 0.5, 0.3,
  ]);
  const at = (x,z,channel) => footprints[2*((z+864)*1536+x+768)+channel];
  assert(at(18,-300,0)>230);
  assert(at(18,-287,1)>230);
  assert.equal(at(18,-287,0),0);
  assert(at(60,-300,0)>230);
  assert.equal(at(60,-287,1),0);
  assert.equal(at(18,-313,1),0);
});

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("Second Sun uses the shared player under its catalog slug", () => {
  assert.equal(getEffect("second-sun"), lesson);
  assert.equal(lesson.sourcePath, "docs/effects/" + lesson.id);
  assert.equal(EFFECTS.filter(fx => fx.id === lesson.id).length, 1);
  assert.equal(lesson.standalone, undefined);
  const page = read("docs/second-sun/index.html");
  assert.match(page, /data-fx="second-sun"/);
  assert.match(page, /src="\.\.\/src\/app\.js/);
  assert.match(page, /rel="canonical" href="https:\/\/gamedevpl.github.io\/fx-lab\/second-sun\/"/);
  assert.match(read(lesson.sourcePath + "/README.md"), /\/second-sun\/\?step=3&split=1/);
});

test("each bilingual Second Sun chapter is addressable, with a unique id", () => {
  const allIds = EFFECTS.flatMap(fx => fx.steps.map(step => step.id));
  assert.equal(lesson.steps.length, 6);
  assert.equal(lesson.defaultStep, 5);
  for (const step of lesson.steps) {
    assert.equal(allIds.filter(id => id === step.id).length, 1);
    for (const key of ["en", "pl", "tabEn", "tabPl", "noteEn", "notePl", "leftTagEn", "rightTagEn", "leftTagPl", "rightTagPl"]) {
      assert.ok(step[key]?.length, step.id + " " + key);
    }
  }
});

test("split reveals only the new pass until the full-stack comparison", () => {
  for (const [i, step] of lesson.steps.entries()) {
    const edges = active => Object.values(passEdges(step, { enabled: active, pos: 0.37 }));
    assert.deepEqual(edges(false), [0,1,2,3,4].map(pass => pass <= i ? 0 : 1));
    assert.deepEqual(edges(true), [0,1,2,3,4].map(pass =>
      i === 5 || pass === i ? 0.37 : pass < i ? 0 : 1));
  }
});

test("changing scrubber scale preserves the frame across all phases", () => {
  for (let frame = 0; frame <= WORLD.DURATION * 60; frame++) {
    const time = frame / 60;
    assert.ok(Math.abs(lensToTime(timeToLens(time)) - time) < 1e-8);
  }
});

test("pressure leads powder and the same front reaches every camera and prop", () => {
  const {DET_TIME: start} = WORLD;
  assert.equal(waveRadiusAt(start-.1),0);
  let speed = Infinity;
  for(let i=1;i<=240;i++) {
    const t=i/60;
    const ds=(propagationRadius(t)-propagationRadius(t-1/60))*60;
    assert.ok(ds>330 && ds<speed);
    speed=ds;
    const time=start+2*t, r=waveRadiusAt(time);
    assert.ok(Math.abs(start+waveAge(r)-time)<1e-8);
    assert.ok(powderRadiusAt(time)<r);
  }
  assert.ok(Math.abs(waveArrivalTime(CABIN_POS.x,CABIN_POS.z)-cabinImpact)<1e-9);
  assert.ok(cameraArrival([0,200,0]) > cameraArrival([0,24,0]));
  for(const tree of buildHeroTrees()) {
    assert.ok(tree.hitT>=waveArrivalTime(tree.x,tree.z));
  }
});

test("roof, crown and verge spray follow a repeatable, sheltered flow", () => {
  const grid=windGrid(), seeds=spraySeeds();
  const a=carryCPU(grid,seeds), b=carryCPU(grid,spraySeeds());
  assert.deepEqual(a,b);
  assert.equal(a.length,spray.count*spray.steps*4);
  const cell=(x,y,z)=>((z*yard.height+y)*yard.width+x);
  const read=(i,t)=>{const v=[]; gust(grid,i,t,v);return v;};
  const lee=cell(18,7,23), gap=cell(26,7,23);
  assert.ok(read(lee,7.2).every(x=>x===0));
  assert.ok(read(lee,8.26)[2] < .6*read(gap,8.26)[2]);
  assert.ok(read(gap,10)[2] < read(gap,8.26)[2]*.15);
  for(let i=0;i<spray.count;i++) {
    const j=i*4;
    assert.deepEqual(a.subarray(j,j+4),seeds.subarray(i*8,i*8+4));
    assert.ok(a[j+3] >= waveArrivalTime(a[j],a[j+2],a[j+1])-.02);
    assert.ok(a[j+2+spray.count*4*10]>a[j+2]);
  }
});

test("the valley atlas follows the visible triangles on both sides of the source", () => {
  const {xs,zs}=terrainGrid;
  const vertices=new Float32Array(xs.length*zs.length*12);
  for (const [j,z] of zs.entries()) for (const [i,x] of xs.entries())
    vertices[(j*xs.length+i)*12+1]=terrainH(x,z);
  const size=17, pitch=125, centre=(size-1)/2;
  const y=valleyHeights(vertices,size,pitch);
  for (let z=0;z<size;z++) for (let x=0;x<size;x++) {
    const expected=meshHeight(WORLD.BLAST_X+(x-centre)*pitch, WORLD.BLAST_Z+(z-centre)*pitch);
    assert.ok(Math.abs(y[z*size+x]-expected)<.001);
  }
});

test("a ridge shades only its far side and the rising light clears it", () => {
  const size=17, pitch=7;
  const heights=new Float32Array(size*size);
  for(let z=0;z<size;z++) heights[z*size+12]=60;
  const field=valleyField(heights,size,pitch);
  const west=(8*size)*4, east=(8*size+16)*4;
  const first=getWorldState(WORLD.DET_TIME+.1), late=getWorldState(8.5);
  assert.ok(field[west+1]<first.blastCenter[1]-first.disc[1]);
  assert.ok(field[east+1]>first.blastCenter[1]+first.disc[1]);
  assert.ok(field[east+1]<late.blastCenter[1]-late.disc[1]);
  assert.equal(field[east+2],1); // The ridge is halfway to the source.
  assert.deepEqual(field,valleyField(heights,size,pitch));
  const high=valleyField(heights.fill(180),size,pitch);
  assert.ok(high[east+3]<field[east+3]);
});

test("the valley shot covers the formation and opening of the Wilson cloud", () => {
  const phase = seconds => {
    const {shot,t} = filmPose(seconds);
    assert.equal(shot,1);
    return wilsonEnvelope(getWorldState(t).waveRadius);
  };
  const forming = phase(1.1);
  const closed = phase(1.8);
  const torn = phase(2.95);
  assert.ok(forming[3] < .05 && forming[1] < closed[1] * .7);
  assert.ok(closed[1] > 180 && closed[3] > .95 && closed[2] < .03);
  assert.ok(torn[2] > .7 && torn[3] < closed[3] && torn[0] > closed[0]);
  assert.equal(phase(3.95)[3],0);
});

test("the Wilson cloud expands behind the snow, opens and clears before impact", () => {
  const sample = t => wilsonEnvelope(getWorldState(t).waveRadius);
  const closed = sample(4.4);
  const ring = sample(5.55);
  assert.equal(sample(WORLD.DET_TIME)[3], 0);
  assert.ok(closed[2] < .05 && closed[3] > .95);
  assert.ok(ring[2] > .75 && ring[3] > .4);
  assert.ok(ring[1] < closed[1] && ring[0] > closed[0]);
  assert.ok(sample(5.9)[3]<.26);
  assert.equal(sample(6.35)[3], 0);
  let prev = sample(0);
  for (let frame = 1; frame <= 8 * 60; frame++) {
    const t = frame / 60;
    const wave = getWorldState(t).waveRadius;
    const next = wilsonEnvelope(wave);
    const [radius, height, opening, density] = next;
    assert.ok(radius >= prev[0] && height > 0);
    assert.ok(opening >= prev[2] && opening <= 1);
    assert.ok(density >= 0 && density <= 1 && Math.abs(density-prev[3]) < .04);
    if (density > 0) assert.ok(radius * 1.22 < wave);
    prev = next;
  }
  assert.deepEqual(sample(4.4), closed);
});

test("the lens recovers before the underside cools and does not pulse again", () => {
  const { DET_TIME: start, DURATION: end } = WORLD;
  const calm = getWorldState(start);
  assert.equal(calm.whiteCore + calm.underglow + calm.fireballGlow, 0);
  assert(getWorldState(start + 0.05).flash1 > 0.99);
  assert(getWorldState(start + 0.45).exposure < calm.exposure / 2);
  assert(getWorldState(4).whiteCore > 0.9);
  const mid = getWorldState(8);
  assert(mid.exposure > getWorldState(4).exposure);
  assert.equal(mid.whiteCore, 0);
  // The orange band recedes into the folds before the cabin falls.
  assert(getWorldState(5.8).underglow > .95);
  assert(mid.underglow > .45 && mid.underglow < .65);
  assert(getWorldState(10).underglow < .03);
  let prev = mid;
  for (let i = 1; i <= (end-8)*60; ++i) {
    const next = getWorldState(8+i/60);
    for (const key of ["whiteCore", "underglow", "fireballGlow"]) {
      assert(next[key] >= 0 && next[key] <= prev[key], key);
      assert(prev[key]-next[key] < 0.01, key);
    }
    prev = next;
  }
  assert(prev.underglow === 0 && prev.fireballGlow < 1e-6);
  assert.deepEqual(getWorldState(8), mid);
});

test("the valley covers the flight envelope beyond the far clip on all four sides", () => {
  const {xs,zs} = terrainGrid, b = flightBounds;
  const {far} = new CameraController(null);
  assert(xs[0] < -b.x-far && xs.at(-1) > b.x+far);
  assert(zs[0] > b.front+far && zs.at(-1) < b.back-far);
  assert(xs.every((x,i) => !i || x > xs[i-1]));
  assert(zs.every((z,i) => !i || z < zs[i-1]));
  for (const [i,j] of [[4,15],[190,110],[270,342],[359,492]]) {
    const x=(xs[i]+xs[i+1])/2, z=(zs[j]+zs[j+1])/2;
    const edge=(terrainH(xs[i+1],zs[j])+terrainH(xs[i],zs[j+1]))/2;
    assert(Math.abs(meshHeight(x,z)-edge)<1e-6);
  }
});

test("orbit tracks the same rising centre from every bearing, including portrait", () => {
  const cam = new CameraController(null);
  cam.setMode("orbit");
  let previous = -Infinity;
  for (const time of [5,13,18,WORLD.DURATION]) {
    const heights = [];
    for (let i=0; i<24; i++) {
      cam.setOrbit(i*Math.PI/12);
      cam.update(time,0,i%2 ? 16/9 : 390/844);
      const [x,y,z] = cam.pos, [dx,dy,dz] = cam.getForward();
      const depth = Math.hypot(x-WORLD.BLAST_X,z-WORLD.BLAST_Z)/Math.hypot(dx,dz);
      assert(Math.abs(x+dx*depth-WORLD.BLAST_X)<1e-6);
      assert(Math.abs(z+dz*depth-WORLD.BLAST_Z)<1e-6);
      assert(y > meshHeight(x,z));
      heights.push(y+dy*depth);
    }
    assert(Math.max(...heights)-Math.min(...heights)<1e-6);
    assert(heights[0]>previous);
    previous=heights[0];
  }
  cam.dolly(2);
  assert.equal(cam.radius,610);
  cam.dolly(-2);
  assert.equal(cam.radius,1240);
});

test("free flight stays over the mesh, brakes on blur and can reacquire the plume", () => {
  const cam = new CameraController(null);
  cam.setFreePose([1600,-30,-2800],0,0);
  cam.update(12,0,16/9);
  const [x,y,z]=cam.pos;
  assert.equal(x,flightBounds.x);
  assert.equal(z,flightBounds.back);
  assert(y>meshHeight(x,z) && y>terrainH(x,z));
  cam.setFreePose([-4,66,143],2,-.20);
  cam.keys.add("KeyW");
  cam.update(12,.05,16/9);
  const before = [...cam.pos];
  assert(before[2] > 143);
  cam.stop();
  cam.focus(12);
  cam.update(12,.05,16/9);
  assert.deepEqual(cam.pos,before);
  assert(cam.pitch>0 && Math.abs(cam.yaw)<.05);
  cam.pan(.05,.01);
  cam.update(12,.05,16/9);
  assert(cam.pos[0]<before[0]);
});

test("finding the plume from inside the smoke backs out along the same bearing", () => {
  const cam = new CameraController();
  cam.setFreePose([WORLD.BLAST_X+85,360,WORLD.BLAST_Z-70],0,.2);
  cam.keys.add("KeyW");
  cam.focus(12);
  cam.update(12,.05,16/9);
  assert.equal(cam.mode,"orbit");
  assert.equal(cam.keys.size,0);
  assert.equal(cam.radius,1000);
  assert.ok(Math.abs(cam.yaw-Math.atan2(85,-70))<1e-6);
});

test("flight limits live rays and refines paused smoke in complete full-size samples", () => {
  const cam = new CameraController();
  cam.setFreePose([18,53,-520],0,0);
  cam.update(12,0,16/9);
  for (const [w,h] of [[960,540],[390,844],[1920,1080],[320,180]]) {
    const live = cloudTracePlan(cam,12,1,w,h,false);
    assert.ok(live.preview && live.width*live.height<=96000);
    assert.ok(live.width<=w && live.height<=h && live.rows===live.height);
    const paused = cloudTracePlan(cam,12,1,w,h,true);
    assert.deepEqual([paused.width,paused.height,paused.preview],[w,h,false]);
    assert.ok(paused.rows>=1 && paused.rows*w<=36000);
  }
  const full = {width:960,height:540,rows:540,preview:false};
  assert.deepEqual(cloudTracePlan(cam,12,2,960,540,false),full);
  assert.deepEqual(cloudTracePlan(cam,0,1,960,540,false),full);
  for (const mode of ["ground","overlook","film","orbit"]) {
    cam.setMode(mode);
    cam.update(12,0,16/9);
    assert.deepEqual(cloudTracePlan(cam,12,1,960,540,false),full);
  }
  cam.setOrbit(.2,.1,610);
  cam.update(12,0,16/9);
  assert.ok(cloudTracePlan(cam,12,1,960,540,false).preview);
});

test("road and overlook keep the crown and valley floor in view after the impact", () => {
  for (const mode of ["ground", "overlook"]) {
    const cam = new CameraController(null);
    cam.setMode(mode);
    const frame = t => {
      cam.update(t, 0, 16/9);
      const half = cam.fovDeg * Math.PI / 360;
      return [cam.pitch - half, cam.pitch + half];
    };
    const [bottom,top] = frame(WORLD.DURATION);
    // Leave room above the lifted cap as well as below the broken fence.
    assert(top > 1.085);
    // The high camera sees the same cloud at a lower angle. Keep the
    // horizon and an additional 85 m above the cloud deck visible at 9 s.
    const [foot,ceiling]=frame(9);
    const [x,y,z]=cam.pos;
    const distance=Math.hypot(x-WORLD.BLAST_X,z-WORLD.BLAST_Z);
    assert(foot<0 && ceiling>Math.atan2(WORLD.CLOUD_DECK_Y+85-y,distance));
    assert(bottom < -0.15);
    const a = frame(12);
    frame(16);
    assert.deepEqual(frame(12), a);
  }
});
