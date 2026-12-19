// Check camera clearance, time, terrain contacts and plant motion without a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measurePlume, plumeBlend } from '../src/plume-motion.js';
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
assert.deepEqual(cuts, [0,123,279,357,495,633]);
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
assert(Math.abs(filmTime(landsAt(crossing))-9.837) < 1/fps);
for (const tree of trees) {
  assert.equal(evalHeroTreeState(tree,tree.hitT-0.1).fallAngle,0);
  const impactAngle = evalHeroTreeState(tree,landsAt(tree)).fallAngle;
  if (tree.survive) assert.equal(impactAngle,0);
  else {
    assert(impactAngle > 1.48 && impactAngle < Math.PI/2);
    assert(evalHeroTreeState(tree,landsAt(tree)+0.1).fallAngle < impactAngle);
  }
}
assert.equal(getWorldState(WORLD.DET_TIME).flash1,0);
assert(getWorldState(WORLD.DET_TIME+0.052).flash1 > 0.99);
assert(getWorldState(WORLD.DET_TIME+1).flash1 < 0.005);
console.log(trees.length,'foreground trees, road impact and flash timing');
