// Check camera clearance, time, terrain contacts and plant motion without a browser.
import { settleTimber, winterBrush } from '../src/woodland.js';
import { debrisCues, fallingWood } from '../src/location-audio.js';
import { simulateContacts, settleTime } from '../src/contacts.js';
import { bakeSnow } from '../src/snow.js';
import { bakeWake, brushFires, yard } from '../src/wake.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { heatPulse, bakeHeat, heatBounds } from '../src/thermal.js';
import { refineBodies, refineSpruce } from '../src/fracture.js';
import { measurePlume, plumeBlend, plumeAge } from '../src/plume-motion.js';
import { duration, filmPose, filmTime } from '../src/film.js';
import { APC_WHEEL_LOCAL, getApcState, buildHeroTrees, evalHeroTreeState, getWorldState } from '../src/scene.js';
import { bakeTracks, trackBounds, trackSeconds, tireContact } from '../src/tracks.js';
import { terrainH, WORLD, waveArrivalTime, CABIN_POS } from '../src/terrain.js';

const fps = 60;
const cuts = [];
let previous = -1;
let minHeight = Infinity;
for (let frame = 0; frame < duration * fps; frame++) {
  const centre = filmPose((frame + 0.5) / fps);
  if (centre.shot !== cuts.length - 1) {
    assert.equal(centre.shot, cuts.length);
    cuts.push(frame);
  }
  for (let sample = 0; sample < 4; sample++) {
    const offset = ((sample + 0.5) / 4 - 0.5) * 0.58;
    const pose = filmPose((frame + 0.5 + offset) / fps);
    assert.equal(pose.shot, centre.shot, 'Shutter crosses a camera cut');
    assert(pose.t > previous && pose.t <= WORLD.DURATION, 'Invalid simulation clock');
    assert([pose.fov, pose.pitch, pose.yaw, pose.aperture, pose.focus].every(Number.isFinite));
    assert(Math.abs(filmTime(pose.t) - (frame + 0.5 + offset) / fps) < 1e-10);
    previous = pose.t;
    const [x,y,z] = pose.position;
    minHeight = Math.min(minHeight, y - terrainH(x,z));
  }
}
assert.deepEqual(cuts, [0,66,255,357,447,633,1041]);
for(const key of ['position','yaw','pitch','focus','aperture','fov']) {
  assert.deepEqual(filmPose(.009)[key],filmPose(duration-.009)[key], 'Road lens mismatch '+key);
}
assert(filmPose(duration).t <= yard.start+(yard.frames-1)/yard.hz);
assert(plumeAge(filmPose(duration).t-WORLD.DET_TIME)<13.7);
// A change of lens must not cause a step in simulation speed.
for (const frame of cuts.slice(1)) {
  const x = frame/fps, dt = 1/600;
  const left = (filmPose(x).t - filmPose(x-dt).t)/dt;
  const right = (filmPose(x+dt).t - filmPose(x).t)/dt;
  assert(Math.abs(left-right) < 0.002, 'Rate jump on cut ' + frame);
}
const impact = filmTime(waveArrivalTime(CABIN_POS.x, CABIN_POS.z));
assert(Math.abs(impact - 6.235) < 1 / fps, 'Cabin sound out of sync');
assert(minHeight > 1.4, 'Camera below eye height');
assert(filmPose(0).t < WORLD.DET_TIME && filmPose(0.15).t > WORLD.DET_TIME);
console.log(duration * fps, 'frames,', cuts.length, 'shots, min camera height', minHeight.toFixed(2), 'm');

for(let i=1;i<=duration*fps;i++) {
  const age = x=>plumeAge(filmPose(x/fps).t-WORLD.DET_TIME);
  const rate = (age(i)-age(i-1))*fps;
  assert(rate>.26 && rate<1.6, 'Plume stalled or jumped at frame '+i+' rate '+rate);
}
assert.equal(filmPose(2.1).fov,filmPose(4.2).fov);
const atlas = readFileSync(new URL('../assets/cloud_brickmap.bin', import.meta.url));
const [macro, pad, frameCount, poolX, poolY] = [8, 12, 16, 20, 24].map(offset => atlas.readUInt32LE(offset));
const poolStart = 32 + macro ** 3 * frameCount * 4;
const track = measurePlume(atlas.subarray(32, poolStart), atlas.subarray(poolStart),
  macro, pad, poolX * pad, poolY * pad, frameCount);
assert.equal(frameCount, 20);
assert.equal(track.length, frameCount);
function checkRegistration(progress) {
  const {frames, weights, transform, shape} = plumeBlend(track, progress);
  assert.equal(frames.length, 4);
  assert(Math.abs(weights.reduce((a,b) => a+b, 0) - 1) < 1e-12);
  for (const [i,frame] of frames.entries()) {
    assert(frame >= 0 && frame < frameCount && weights[i] >= 0);
    const [r,h,x,z] = track[frame];
    const [sx,sy,dx,dz] = transform.slice(4*i, 4*i+4);
    assert([sx,sy].every(v => v > 0 && Number.isFinite(v)));
    for (const error of [shape[0]*sx-r, shape[1]*sy-h, shape[2]*sx+dx-x, shape[3]*sx+dz-z]) {
      assert(Math.abs(error) < 1e-12, 'Misregistered volume ' + frame);
    }
  }
  // Express weights by source frame to detect discontinuities at window changes.
  const basis = new Array(frameCount).fill(0);
  frames.forEach((frame, i) => { basis[frame] += weights[i]; });
  return [...shape, ...basis];
}
for (let i = 0; i <= 900; i++) checkRegistration(i / 900);
assert.deepEqual(checkRegistration(-1), checkRegistration(0));
assert.deepEqual(checkRegistration(2), checkRegistration(1));
for (let k = 1; k < frameCount - 1; k++) {
  const at = k / (frameCount - 1), d = 1e-6;
  const a = checkRegistration(at-d), b = checkRegistration(at), c = checkRegistration(at+d);
  assert(b.every((v,i) => Math.abs(a[i] + c[i] - 2*v) < 1e-9), 'Discontinuous lift at key ' + k);
}
console.log(frameCount, 'registered cloud samples, smooth knot transitions');

// Validate both contact layers against every axle, including the slide.
// A time-stamped mark should also be identical after a backwards seek.
const {width, height, data} = bakeTracks();
function texel(x,z) {
  const [left,top,w,h] = trackBounds;
  const u = Math.floor((x-left)*width/w);
  const v = Math.floor((z-top)*height/h);
  assert(u >= 0 && u < width && v >= 0 && v < height);
  return 4*(u + v*width);
}
let contacts = 0;
for (let frame = 0; frame < trackSeconds*fps; frame++) {
  const t = frame/fps, state = getApcState(t);
  for (const wheel of APC_WHEEL_LOCAL) {
    const [x,z] = tireContact(state.hullMat, wheel);
    const i = texel(x,z) + (t > state.hitT ? 2 : 0);
    assert(data[i] > 0, 'Missing tyre contact at ' + t);
    assert(data[i+1]*trackSeconds/255 <= t + 0.02, 'Delayed contact at ' + t);
    contacts++;
  }
}
const contactAt = t => tireContact(getApcState(t).hullMat, APC_WHEEL_LOCAL[0]);
const forward = texel(...contactAt(5));
const firstPrint = data[forward+1]*trackSeconds/255;
assert(firstPrint > 4.85 && firstPrint <= 5, 'Tracks appearing ahead of the wheels');
assert.equal(data[texel(3,-43.5)+2], 0, 'Unbounded skid');
assert.equal(data[texel(4,-11)+2], 0, 'Skid extending beyond the road');
assert.deepEqual(bakeTracks().data, data);
console.log(contacts, 'wheel contacts, bounded skid and repeatable track texture');

const trees = buildHeroTrees();
const crossing = trees.find(tree => tree.roadFall);
const landsAt = tree => tree.hitT + tree.snapDelay + tree.fallDuration;
const fracture = crossing.hitT+crossing.snapDelay;
assert.equal(filmPose(filmTime(fracture)).shot,4);
const snowForTree = t=>evalHeroTreeState(crossing,t).snowStrip;
assert(snowForTree(fracture)<.4 && snowForTree(fracture+crossing.fallDuration*.5)>.4);
assert(Math.abs(filmTime(landsAt(crossing))-9.837) < 1/fps);
for (const tree of trees) {
  assert.equal(evalHeroTreeState(tree,tree.hitT-0.1).fallAngle,0);
  const impactAngle = evalHeroTreeState(tree,landsAt(tree)).fallAngle;
  const before = evalHeroTreeState(tree,tree.hitT-0.1);
  assert.equal(before.curvature,0);
  assert.equal(before.shear,0);
  const snapAt = tree.hitT+tree.snapDelay;
  assert(evalHeroTreeState(tree,snapAt).curvature > 0.3);
  assert.deepEqual(evalHeroTreeState(tree,tree.hitT-0.1),before);
  if (tree.survive) {
    assert.equal(impactAngle,0);
    const standing = evalHeroTreeState(tree,landsAt(tree)+.1);
    assert(Math.abs(standing.branchKick)<.2,'Standing spruce reacts to a false contact');
    assert.equal(evalHeroTreeState(tree,landsAt(tree)).shear,0);
  }
  else {
    let angle = -1;
    for (let k=0;k<=120;k++) {
      const state = evalHeroTreeState(tree,snapAt+tree.fallDuration*k/120);
      const centre = state.fallAngle+state.curvature/3;
      assert(Math.abs(state.curvature)<0.46,'Excessive bending of the detached stem');
      assert(centre>=angle-1e-8 && state.fallAngle<Math.PI/2, 'Crown reversed at '+tree.idx);
      angle = centre;
    }
    assert.equal(evalHeroTreeState(tree,landsAt(tree)).crush,1);
    assert(impactAngle > 1.48 && impactAngle < Math.PI/2);
    assert(evalHeroTreeState(tree,landsAt(tree)+0.1).fallAngle < impactAngle);
  }
}
assert.equal(getWorldState(WORLD.DET_TIME).flash1,0);
assert(getWorldState(WORLD.DET_TIME+0.052).flash1 > 0.99);
assert(getWorldState(WORLD.DET_TIME+0.13).flash1 > 0.99);
assert(getWorldState(WORLD.DET_TIME+0.45).flash2 > 0.99);
assert(getWorldState(WORLD.DET_TIME+1).flash1 < 0.005);
console.log(trees.length,'foreground trees, road impact and flash timing');

assert.deepEqual(heatPulse(WORLD.DET_TIME),[0,0]);
assert.deepEqual(heatPulse(4.5),[1,1]);
assert.deepEqual(heatPulse(9),[1,0]);
const print = await bakeHeat(null);
assert.equal(print.backend,'CPU');
function horizon(x,z) {
  const [left,back,w,h] = heatBounds;
  const col = Math.floor(print.width*(x-left)/w);
  const row = Math.floor(print.height*(z-back)/h);
  const i = 4*(row*print.width+col);
  return Array.from(print.data.subarray(i,i+4),byte=>byte/4);
}
assert(horizon(-13,-33).every(y=>y>terrainH(-13,-33)));
assert(horizon(2.75,-19).every(y=>y>terrainH(2.75,-19)));
assert(horizon(0,-19).every(y=>y<terrainH(0,-19)));
assert.deepEqual((await bakeHeat({requestAdapter:async()=>null})).data,print.data);
console.log('Flash print, exposed road, sheltered yard, adapter fallback');

const meshes = {};
for (const name of ['structures_dynamic','spruce_v0','spruce_v1','spruce_v2']) {
  const file = readFileSync(new URL('../assets/'+name+'.bin',import.meta.url));
  const size = file.readUInt32LE(8)*12;
  const vertices = new Float32Array(file.buffer,file.byteOffset+16,size);
  const indices = new Uint32Array(file.buffer,file.byteOffset+16+size*4,file.readUInt32LE(12));
  const loose = [];
  meshes[name==='structures_dynamic' ? 'structDyn' : 'spruce'+name.at(-1)] = {loose};
  const [v,i] = name==='structures_dynamic' ? refineBodies(vertices,loose) : refineSpruce(vertices,indices,loose);
  assert(v.every(Number.isFinite) && v.length%12===0);
  assert(i.length%3===0 && i.length>indices.length && i.every(j=>j<v.length/12));
  if (name==='structures_dynamic') {
    const ids = new Set(vertices.filter((_,k)=>k%12===9));
    assert.deepEqual(new Set(v.filter((_,k)=>k%12===9)),ids);
    assert(v.some((a,k)=>k%12===10 && a>1),'Missing individual planks');
  } else {
    assert(v.some((a,k)=>k%12===11 && a>1.5),'Missing breakaway branches');
  }
}
console.log('Valid triangles, retained body IDs and breakaway sprays');

const bytes = readFileSync(new URL('../assets/bullet_traj.bin',import.meta.url));
const bullet = { numFrames:bytes.readUInt32LE(8), numParts:bytes.readUInt32LE(12),
  tStart:bytes.readFloatLE(16), fps:bytes.readFloatLE(20),
  data:new Float32Array(bytes.buffer,bytes.byteOffset+24,(bytes.length-24)/4) };
const [brush,twigs] = winterBrush();
assert(brush.every(Number.isFinite) && twigs.every(i=>i<brush.length/12));
assert.deepEqual(winterBrush()[0],brush);
const rest = bullet.data.slice();
settleTimber(bullet);
assert(bullet.data[66*7+1] < rest[66*7+1]);
for (let i=0;i<bullet.numParts;i++) {
  const a=i*7, d=bullet.data;
  const arrival=waveArrivalTime(d[a],d[a+2],d[a+1]);
  const stop=Math.floor((arrival-bullet.tStart)*bullet.fps);
  for(let f=1;f<=stop;f++) {
    const row=a+f*7*bullet.numParts;
    assert.ok(d.subarray(row,row+7).every((v,k)=>Math.abs(v-d[a+k])<.0002),
      "Structure moved before the gust at part "+i);
  }
}
const airborne = 7*bullet.numParts*Math.ceil((8.46-bullet.tStart)*bullet.fps);
assert(bullet.data.subarray(airborne).every((v,i)=>v===rest[airborne+i]),'Airborne plank poses changed');
assert(meshes.structDyn.loose.some(board=>board.rail && board.local[2]>0));
const rods = simulateContacts(trees,meshes,bullet);
assert(rods.count>meshes.structDyn.loose.length && meshes.structDyn.loose.length>0);
assert(rods.contacts>0 && rods.marks.length>0);
const cues=debrisCues(rods.marks);
assert(cues.length>3 && cues.length<50);
assert.equal(new Set(cues.map(c=>c.id)).size,cues.length);
for (const cue of cues) {
  assert(rods.marks.some(m=>m.t===cue.time && m.x===cue.pos[0] && m.z===cue.pos[2]));
}
const crossingCues=fallingWood().filter(c=>c.id.startsWith('spruce-'+crossing.idx+'-'));
assert.equal(crossingCues[0].time,fracture);
assert(crossingCues[0].pos[0]>8 && crossingCues.at(-1).pos[0]<0);
assert(crossingCues.every((c,i)=>!i || c.time>crossingCues[i-1].time));
console.log(cues.length,'debris contacts, moving branch and crown cues');
const samples = new Float32Array(rods.count*16);
rods.sample(6.5,samples,0);
assert(samples.every(v=>v===0));
rods.sample(WORLD.DURATION,samples,0);
const end = samples.slice();
for (let i=0;i<end.length;i+=16) {
  assert.equal(end[i+3],1);
  for (const j of [i,i+4]) assert(end[j+1]>=terrainH(end[j],end[j+2])-0.001);
}
for (let frame=420;frame<fps*WORLD.DURATION;frame++) {
  rods.sample(frame/60,samples,0);
  assert(samples.every(Number.isFinite));
}
rods.sample(settleTime,samples,0);
assert.deepEqual(samples,end);
rods.sample(settleTime-.1,samples,0);
assert(end.every((v,i)=>Math.abs(samples[i]-v)<0.02), 'Loose pieces still sliding at the cache boundary');
const snow = bakeSnow(rods.marks);
assert(snow.data.some((v,i)=>i%4===0 && v>120));
assert(snow.data.some((v,i)=>i%4===2 && v>120));
console.log(rods.count,'pieces including',meshes.structDyn.loose.length,'boards, snow depressions, lips and reverse seek');

const wake = await bakeWake(null);
assert.equal(wake.backend,'CPU');
const stride = wake.data.length/yard.frames;
assert.equal(stride,4*yard.width*yard.height*yard.depth);
function cell({x,y,z},frame,channel) {
  const [col,row,layer] = [x,y,z].map((p,j)=>Math.floor((p-yard.origin[j])/yard.pitch[j]));
  assert(col>=0 && col<yard.width && row>=0 && row<yard.height && layer>=0 && layer<yard.depth);
  return wake.data[frame*stride+4*((layer*yard.height+row)*yard.width+col)+channel];
}
assert(brushFires.some(site=>site.x>8), 'Missing the grove east of the old volume');
assert(brushFires.some(site=>site.x<0), 'Missing the western edge of the road');
for (const site of brushFires) {
  const frame = Math.floor((site.time-yard.start)*yard.hz);
  assert(site.y-terrainH(site.x,site.z)<1);
  // A later spot can receive weak transported heat from a neighbour.
  assert(cell(site,frame-1,1)<8,'Heat before the branch has caught');
  assert.equal(cell(site,16,1),0,'Heat before the tree has fallen');
  assert(cell(site,yard.frames-1,1)>45,'Brush fire died too early');
  assert(cell(site,yard.frames-1,0)>24,'Burning branch without smoke');
}
assert(cell(brushFires[0],22,2)>35,'No powder at the crown crossing the road');
console.log(brushFires.length,'smouldering branches at ground level after impact');
const maximum = (frame,channel) => {
  let m = 0;
  for (let i=frame*stride+channel;i<(frame+1)*stride;i+=4) m=Math.max(m,wake.data[i]);
  return m;
};
assert.equal(maximum(0,0),0);
assert(maximum(9,1)>128 && maximum(9,2)===0);
assert(maximum(15,2)>100 && maximum(yard.frames-1,2)<20);
assert(maximum(yard.frames-1,0)>100 && maximum(yard.frames-1,1)>128);
console.log('Smoke, heat and transient powder in the fallback volume');
