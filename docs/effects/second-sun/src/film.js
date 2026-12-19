// Time is edit time in seconds. Each shot maps it monotonically onto the same simulation.
import { clamp, mix, cameraArrival } from "./terrain.js";

export const duration = 24;
export const firstFrame = 2.69;
const witness = {eye:[-1.9,24.5,-8], target:[2,27,-80], fov:41};
const cuts = [
  // end, eye start/end, target start/end, field of view, focus, aperture
  // Cut before the dome fills in. Keep the original tracking speed on the road.
  [1.10, witness.eye, [-1.45,24.34,-10.86], witness.target, [1.59,29.04,-81.22], witness.fov,43.04, 34,0.8],
  [4.25, [199,193,23], [158,207,36], [19,111,-730], [18,130,-726], 42,42, 300,0.28],
  [5.95, [-1.9,24.1,-11], [-1.5,23.8,-14], [0,34,-81], [0,32,-82], 53,53, 29,0.62],
  [7.45, [-3.1,38,-15], [-1.1,40,-18], [-5.9,24,-43], [-4.7,23,-39], 48,51, 30,0.95],
  [10.55, [-1.7,25.15,-7], [-1.3,24.25,-8.5], [10,37,-50], [0.5,34.4,-49], 55,55, 24,0.55],
  [17.35, [169,146,69], [107,152,78], [24,251,-723], [32,340,-725], 56,60, 520,0.16],
  [duration, [-3.6,25.1,-12.1], witness.eye, [-1.7,42.4,-53], witness.target, 71,witness.fov, 34,0.8],
];

// Shared clock for all lenses. Each knot fixes edit time, simulation time
// and playback rate. Hermite interpolation keeps velocity continuous.
const clock = [
  [0, firstFrame, 1], [1.50, 4.19, 1], [4.65, 6.955, 0.84],
  [5.95, 7.825, 0.42], [8.25, 8.72, 0.56],
  [10.55, 10.62, 1.10], [17.35, 16.17, 0.82], [duration, 22.40, 1],
];

function clockAt(time) {
  const i = clock.findIndex(([end], j) => j > 0 && end >= time);
  const [a, from, v0] = clock[i-1];
  const [b, to, v1] = clock[i];
  const span = b-a, k = (time-a) / span;
  return mix(from, to, k*k*(3-2*k)) + span*k*(1-k)*((1-k)*v0 - k*v1);
}

export function filmPose(time) {
  time = clamp(time, 0, duration);
  const shot = cuts.findIndex(([end], i) => end > time || i === cuts.length - 1);
  const [end, p, q, a, b, f0, f1, focus, aperture] = cuts[shot];
  const start = shot ? cuts[shot-1][0] : 0;
  const k = (time - start) / (end - start);
  const t = clockAt(time);
  // Hold the original lens for the last beat. Also lock the first
  // shutter interval so the loop registers down to the last sample.
  const exit = Math.min(1,k*1.25);
  const travel = shot === cuts.length-1 ? exit*exit*(3-2*exit) :
    shot === 0 && time <= 0.04 ? 0 :
    shot === 0 ? ((time-.04)/(end-.04))**1.4 : mix(k,k*k*(3-2*k),shot === 1 ? .26 : .52);
  const position = p.map((v, i) => mix(v, q[i], travel));
  const [x,y,z] = a.map((v, i) => mix(v, b[i], travel) - position[i]);
  const yaw = Math.atan2(-x,-z), pitch = Math.atan2(y, Math.hypot(x,z));
  const hit = Math.max(0, t - cameraArrival(position));
  const shake = (shot === 3 || shot === 4) ? 0.036 * Math.sin(hit*22) * Math.exp(-hit*3.0) : 0;
  return {shot, t, position, yaw:yaw+shake*0.4, pitch:pitch-shake, fov:mix(f0,f1,travel), focus, aperture};
}


// Keep the interactive scrubber in simulation seconds, even in a slow motion shot.
export function filmTime(t) {
  if (t <= firstFrame) return 0;
  if (t >= clock.at(-1)[1]) return duration;
  let lo = 0, hi = duration;
  for (let i = 0; i < 38; i++) {
    const mid = (lo + hi) / 2;
    if (clockAt(mid) < t) lo = mid;
    else hi = mid;
  }
  return (lo+hi)/2;
}
