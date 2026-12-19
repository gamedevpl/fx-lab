// Time is edit time in seconds. Each shot maps it monotonically onto the same simulation.
import { clamp, mix } from "./terrain.js";

export const duration = 15;
export const firstFrame = 2.69;
const cuts = [
  // end, eye start/end, target start/end, field of view, focus, aperture
  [2.05, [-1.9,24.5,-8], [-0.8,24.1,-15], [2,27,-80], [1,32,-83], 41,46, 34,0.8],
  [4.25, [199,193,23], [158,207,36], [19,111,-730], [18,130,-726], 47,47, 300,0.28],
  [5.95, [-1.9,24.1,-11], [-1.5,23.8,-14], [0,34,-81], [0,32,-82], 53,53, 29,0.62],
  [7.45, [-3.1,38,-15], [-1.1,40,-18], [-5.9,24,-43], [-4.7,23,-39], 48,51, 30,0.95],
  [10.55, [-1.7,25.15,-7], [-1.3,24.25,-8.5], [10,37,-50], [0.5,34.4,-49], 55,55, 24,0.55],
  [13.25, [184,118,61], [89,137,78], [24,248,-723], [22,259,-725], 52,52, 520,0.16],
  [15, [-2.2,25.9,-8.5], [-2.4,25.23,-10.7], [-0.8,28.1,-48], [-1,33.7,-52], 62,62, 28,0.42],
];

// Shared clock for all lenses. Each knot fixes edit time, simulation time
// and playback rate. Hermite interpolation keeps velocity continuous.
const clock = [
  [0, firstFrame, 1], [1.50, 4.19, 1], [4.65, 6.955, 0.84],
  [5.95, 7.825, 0.42], [8.25, 8.72, 0.56],
  [10.55, 10.62, 1.10], [duration, 16.40, 1.24],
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
  const travel = mix(k, k*k*(3-2*k), shot === 1 ? 0.26 : 0.52);
  const position = p.map((v, i) => mix(v, q[i], travel));
  const [x,y,z] = a.map((v, i) => mix(v, b[i], travel) - position[i]);
  const yaw = Math.atan2(-x,-z), pitch = Math.atan2(y, Math.hypot(x,z));
  const hit = Math.max(0, t - 8.025);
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
