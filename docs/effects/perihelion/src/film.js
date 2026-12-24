// Shot one stays beside the road for the whole approach. Shot two returns
// to the same instant above the clouds. Edit time is in seconds.
import { clamp, mix, smoothstep, terrainH, WORLD } from "../scene/terrain.js";
import { getApcState } from "../scene/scene.js";
import { curve, frontTime, sceneTime, shockAtCabin, shockRadius, range, timeAt } from "./blast.js";

// The picture ends at 36. Its sound arrives late and outlasts it.
export const pictureEnd = 36;
export const duration = 38.5;
export const firstLight = 7;
export const cut = 18.6;
export const secondLight = cut + 1.7;
const contact = 7.95; // Carrier pose at the first baked contact.

const near = curve([[firstLight,0],[9,.010],[11,.055],[13,shockAtCabin],[15.2,.237],[17.3,.292],[18.4,.318],[cut,.325]]);
const far = curve([[secondLight,0],[secondLight+1.4,1.8],[secondLight+4.8,10],[secondLight+10.2,44],[pictureEnd,96]]);

// Trial shot: the same instant from the southern pass. Seconds after 100.
export const ridgeStart = 100;
// The viewer knows what is coming, so every repeat waits a little in the dark.
const ridgeWait = 1.8, backWait = 2.2, farWait = 2;
const ridgeEye = [70, terrainH(70, 640) + 34, 640];
const ridgeHit = timeAt(range(ridgeEye), shockRadius);
const ridgeClock = curve([[.6,0],[1.6,.02],[3.4,.16],[5.6,.55*ridgeHit],[7.4,ridgeHit],[8.4,ridgeHit+.35]]);

// Trial shot: close above the clouds. Seconds after 200.
export const closeStart = 200;
// Time runs on from the ridge, where the snow hit the lens.
const closeClock = curve([[0,2.2],[1.5,4.4],[4,10],[6.5,18],[9,29]], 1);
// The crown climbs through a still frame and outgrows it for half a second.
// Then the lens catches up and holds the whole outline while it is still hot.
const closeTilt = curve([[0,-.178],[3,-.122],[5,.006],[5.6,.083],[6.4,.218],[7.5,.378],[9,.595]], .17);
function closePose(p, {tau}) {
  const s = p - closeStart, k = smoothstep(0, 10, s), ahead = smoothstep(3, 11, s);
  const position = [mix(-385, 420, k), mix(1180, 1300, k), mix(3300, 2750, ahead)];
  const late = tau - timeAt(range(position), shockRadius);
  const shake = smoothstep(0,.27,late)*Math.exp(-Math.max(0,late)*.6);
  return { shot:3, position, yaw: Math.atan2(position[0]-WORLD.BLAST_X, position[2]-WORLD.BLAST_Z) + .008*shake*Math.sin(late*7.1),
    pitch: closeTilt(s) - .012*shake*Math.cos(late*9.3), fov: mix(48, 61, smoothstep(3, 8, s)), focus:0, aperture:0 };
}

// Trial shot: the same ridge minutes later. Seconds after 300.
export const afterStart = 300;
function afterPose(p) {
  const k = smoothstep(0, 13, p - afterStart), [x, y, z] = ridgeEye;
  return { shot:4, position:[x - 26, y + 6 - 8*k, z - 40 - 14*k], yaw:.03, pitch: mix(.02, .14, k),
    fov:58, focus:0, aperture:0 };
}

// Trial shot: the same road with the back to the blast. Seconds after 400.
export const backStart = 400;
const backClock = curve([[1,0],[1.8,.004],[3.2,.045],[5.2,shockAtCabin-.010],[6.6,.216],[7.8,.238],[8.4,.288]]);
const backEye = [3.1, terrainH(3.1, -55) + 1.25, -55];
function backPose(p, {tau, carrier}) {
  const s = p - backStart - backWait, k = smoothstep(-backWait, 8, s);
  const {pos} = getApcState(Math.min(carrier, contact));
  const [x, y] = backEye, z = backEye[2] + 1.2*k;
  const d = [pos[0]-x, pos[1]+1.6-y, pos[2]-z];
  const hit = tau - timeAt(range(backEye), shockRadius);
  const jolt = smoothstep(0,.004,hit)*Math.exp(-Math.max(0,hit)*26);
  return { shot:5, position:[x, y, z], yaw: Math.atan2(-d[0], -d[2]) + .062 + .02*jolt*Math.sin(hit*420),
    pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])) + .06 - .03*jolt*Math.cos(hit*530),
    fov: mix(44, 50, k), focus: Math.hypot(...d), aperture:.044 };
}

// Trial shot: the whole event from far away. Seconds after 500.
export const farStart = 500;
// Hold the end of the rise. Keep the impact at the original edit point.
const farClock = curve([[1,0],[1.94,1.6],[3.3,8.5],[5.3,21],[7.45,33.25],[8.65,38.14],[10,42]]);
const farTilt = curve([[0,-.013],[2.2,-.01],[4.3,.014],[5.8,.072],[7.5,.116],[10,.119]]);
function farPose(p) {
  const s = p - farStart - farWait, k = smoothstep(-farWait, 10, s);
  const position = [mix(-1500, 300, k), mix(1500, 1750, k), mix(12600, 13600, k)];
  const yaw = Math.atan2(position[0]-WORLD.BLAST_X, position[2]-WORLD.BLAST_Z);
  return { shot:6, position, yaw, pitch: farTilt(s), fov: mix(22.7,27.4,smoothstep(3.2,8.35,s)) - 1.42*smoothstep(7.5,10.8,s), focus:0, aperture:0 };
}

// The same road, minutes later. Seconds after 600.
export const homeStart = 600;
function homePose(p) {
  const s = p - homeStart, turn = smoothstep(3, 11.5, s);
  // Starts on the frame that the fire closed, then looks for the house.
  return { shot:7, position:[eye1[0], terrainH(eye1[0], eye1[2]) + lift[1], eye1[2]],
    yaw: mix(-.082, .78, turn), pitch: mix(.055, .025, turn), fov: mix(50, 42, turn), focus:16, aperture:0 };
}

// The road before the first shot, from the driver's seat. Seconds after 700.
export const beforeStart = 700, beforeLength = 11;
function beforePose(p, {carrier}) {
  const s = p - beforeStart, {pos} = getApcState(carrier), z = pos[2] - 4.6, x = pos[0] - .4;
  const position = [x, pos[1] + 2.15 + .012*Math.sin(s*7.3), z];
  const at = [-13.0, 23.3, -35.4], d = at.map((v, i) => v - position[i]);
  // The eyes leave the road and stay with the window.
  const found = smoothstep(1.5, 6.5, s);
  return { shot:8, position, yaw: mix(-.02, Math.atan2(-d[0], -d[2]) - .06, found) + .004*Math.sin(s*2.1),
    pitch: mix(-.05, Math.atan2(d[1], Math.hypot(d[0], d[2])) + .01, found) + .003*Math.sin(s*5.7),
    fov: mix(46, 27, smoothstep(2.5, 10.5, s)), focus: mix(18, Math.hypot(...d), found), aperture:.7 };
}

export function moment(p) {
  if(p>=800) return { p, survey:true, above:p<804, ridge:p>=804, close:p>=802.25 && p<804,
    lit:false, since:-1, tau:0, scene:1, carrier:p-806+contact-shockAtCabin-firstLight };
  if (p >= beforeStart) {
    const s = p - beforeStart;
    return { p, above:false, before:true, lit:false, tau:0, scene: -4 + .3*s, carrier: .75 - beforeLength + s };
  }
  if (p >= homeStart) return { p, above:false, after:true, home:true, lit:true, tau: 170 + 2*(p - homeStart),
    scene: 20 + .6*(p - homeStart), carrier: contact };
  if (p >= farStart) {
    const s = p - farStart - farWait;
    return { p, above:true, lit: s > 1, since: s - 1, tau: farClock(s), scene:2, carrier:0 };
  }
  if (p >= backStart) {
    const s = p - backStart - backWait, tau = backClock(s), lit = s > 1;
    return { p, above:false, back:true, lit, tau, since: s - 1, scene: lit ? sceneTime(tau) : 2.8 - .4*(1 - s),
      carrier: contact - Math.max(0, shockAtCabin - tau) - Math.max(0, 1 - s) };
  }
  if (p >= afterStart) return { p, above:false, after:true, lit:true, tau: 150 + 4*(p - afterStart), scene: 17 + (p - afterStart)*.5, carrier: contact };
  if (p >= closeStart) {
    const s = p - closeStart, tau = closeClock(s);
    return { p, above:true, close:true, lit:true, since: 9, tau, scene:2, carrier:0 };
  }
  if (p >= ridgeStart) {
    const s = p - ridgeStart - ridgeWait, tau = ridgeClock(s), lit = s > .6;
    return { p, ridge:true, above:false, lit, tau, scene: lit ? frontTime(tau) : 2.8 - .5*(.6 - s),
      carrier: contact - Math.max(0, shockAtCabin - tau) - Math.max(0, .6 - s) };
  }
  p = clamp(p, 0, pictureEnd);
  const above = p >= cut;
  const tau = above ? far(p) : near(p);
  const lit = p > (above ? secondLight : firstLight);
  const scene = lit ? sceneTime(tau) : mix(1, WORLD.DET_TIME, clamp(p / firstLight, 0, 1));
  // Real time on the road, then the same slow motion as the light.
  const carrier = contact - Math.max(0, shockAtCabin - tau) - Math.max(0, firstLight - p);
  return { p, above, lit, since: p - secondLight, tau, scene, carrier };
}

export const carrierAtFlash = contact - shockAtCabin;
const eye0 = [-.9, 0, -27.2], aside = [-2.7, 0, -27.3], eye1 = [-.2, 0, -28.3];
const lift = [1.02, 1.62];

function roadPose(p, {tau, carrier}) {
  // Step back while the hull passes, then return to the middle of the road.
  const back = smoothstep(.3, 2.5, p), k = smoothstep(3.1, 6.8, p);
  const x = mix(mix(eye0[0], aside[0], back), eye1[0], k);
  const z = mix(mix(eye0[2], aside[2], back), eye1[2], k);
  const position = [x, terrainH(x, z) + mix(lift[0], lift[1], k), z];
  const {pos} = getApcState(Math.min(carrier, contact));
  // Hold the bow as it closes in, then let the hull pass and find the valley.
  const bow = mix(-3.1, .4, smoothstep(.2, 4, p));
  const d = [pos[0]-x, pos[1]+1.25-position[1], pos[2]+bow-z];
  const follow = Math.atan2(-d[0], -d[2]);
  const settle = smoothstep(3.9, 6.7, p);
  let yaw = mix(follow, -.082, settle);
  let pitch = mix(Math.atan2(d[1], Math.hypot(d[0], d[2])), .062, settle);
  // The eye climbs with the wall of light.
  pitch += .125 * smoothstep(8.4, 14.6, p);
  const hit = tau - timeAt(range(position), shockRadius);
  if (hit > 0) {
    const jolt = Math.exp(-hit * 30);
    yaw += .016 * Math.sin(hit*420) * jolt;
    pitch -= .021 * Math.cos(hit*530) * jolt;
  }
  return { shot:0, position, yaw, pitch,
    fov: mix(36, 50, smoothstep(1.5, 6.8, p)),
    focus: mix(5.4, 11.5, smoothstep(1, 5.8, p)), aperture: mix(.76, .31, smoothstep(3, 7, p)) };
}

function abovePose(p, {tau}) {
  const k = smoothstep(cut, pictureEnd, p);
  const climb = smoothstep(secondLight + 3, pictureEnd - 1, p);
  const position = [mix(-700, 700, k), mix(1500, 2500, k), mix(6900, 13600, k)];
  // Half a minute after the light, the shock reaches this height too.
  const late = tau - timeAt(range(position), shockRadius);
  const shake = late > 0 ? Math.exp(-late*.30) : 0;
  return { shot:1, position,
    yaw: mix(-.09, .05, k) + .005*shake*Math.sin(late*7.1),
    pitch: mix(-.075, .20, climb) - .008*shake*Math.cos(late*9.3),
    fov: mix(40, 60, climb), focus:0, aperture:0 };
}

function ridgePose(p, {tau}) {
  const s = p - ridgeStart - ridgeWait, k = smoothstep(-ridgeWait, 8, s);
  const late = tau - ridgeHit;
  const jolt = late > 0 ? Math.exp(-late*9) : 0;
  const [x, y, z] = ridgeEye;
  return { shot:2, position:[x - 26*k, y + 10*k, z - 40*k],
    yaw: .02 + .02*jolt*Math.sin(late*90), pitch: mix(-.038, .016, smoothstep(2, 7, s)) - .03*jolt,
    fov: mix(46, 58, k), focus:0, aperture:0 };
}

export function filmPose(p) {
  const now = moment(p);
  if(now.survey) {
    const wide=p<802.25, mid=p<804 && !wide;
    const k=wide?(p-800)/2.25:mid?(p-802.25)/1.75:(p-804)*.5;
    // Descend along the road. Carry one direction of movement through both cuts.
    // The last tilt transfers attention from the ridge to the carrier lamps.
    const d=wide?k*(.8+.2*k):mid?k:(.59*k+.41*smoothstep(0,1,k));
    const position=wide?[-1410+113*d,1770-75*d,12650-510*d]:
      mid?[-500+132*d,1140-121*d,3380-422*d]:[73-26*d,ridgeEye[1]+22-48*d,656-106*d];
    const axis=Math.atan2(position[0]-18,position[2]+780);
    const road=Math.atan2(position[0]-1,position[2]+12);
    const angle=Math.atan2(26-position[1],Math.hypot(position[0]-1,position[2]+12));
    return { ...now, shot:wide?6:mid?3:2, position, focus:0, aperture:0,
      yaw:mix(axis,road,wide?.24:mid?.64:.42+.46*d),
      pitch:wide?-.081-.023*d:mid?-.206-.046*d:mix(-.112,angle+.023,d),
      fov:wide?24.4-1.6*d:mid?44-3.1*d:46-6.2*d };
  }
  if (now.before) return { ...now, ...beforePose(p, now) };
  if (now.home) return { ...now, ...homePose(p) };
  if (p >= farStart) return { ...now, ...farPose(p) };
  if (now.back) return { ...now, ...backPose(p, now) };
  if (now.after) return { ...now, ...afterPose(p) };
  if (now.close) return { ...now, ...closePose(p, now) };
  if (now.ridge) return { ...now, ...ridgePose(p, now) };
  return { ...now, ...(now.above ? abovePose(now.p, now) : roadPose(now.p, now)) };
}

// Film fades through black between the last cloud and the next approach.
export function fade(p) {
  if (p >= ridgeStart) return 1;
  return (1 - smoothstep(pictureEnd-1.3, pictureEnd-.05, p));
}
