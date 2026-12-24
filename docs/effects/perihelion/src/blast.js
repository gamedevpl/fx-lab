// One megaton at the far end of the Second Sun valley, 742 m from the carrier.
// Physical time (tau) is in seconds after the first light.
//
// Fits for the shot, not a hydrodynamic solution. Anchors, all for 1 Mt:
// - breakaway near 0.07 s, about 490 m (Glasstone & Dolan 2.120, 2.127)
// - fireball 5,700 ft (2.05) to 2,200 m across (FM 8-9, 303a)
// - shock half a mile ahead of the fire at 1.8 s, 9.5 miles out at 37 s
// - early shock from the strong-blast law, r = (E t^2 / rho)^(1/5)
import { WORLD, CABIN_POS, terrainH, waveAge, smoothstep, clamp, mix } from "../scene/terrain.js";

// Monotone cubic through sorted points. No overshoot, so nothing it drives
// ever runs backwards.
export function curve(points, start = .4) {
  const n = points.length;
  const d = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const m = points.map((_, i) => i === 0 ? d[0] * start : i === n-1 ? d[n-2] :
    d[i-1] * d[i] <= 0 ? 0 : 2 * d[i-1] * d[i] / (d[i-1] + d[i]));
  return x => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n-1][0]) return points[n-1][1];
    const i = points.findIndex(([end], j) => j > 0 && end >= x) - 1;
    const [a, p] = points[i], [b, q] = points[i+1], h = b-a, k = (x-a)/h;
    return p*(1+2*k)*(1-k)**2 + q*k*k*(3-2*k) + h*k*(1-k)*((1-k)*m[i] - k*m[i+1]);
  };
}

const front = curve([[.0001,31],[.01,225],[.07,490],[.2,742],[1.8,1820],[4.6,3100],[37,15300],[120,43600]]
  .map(v => v.map(Math.log)), 1);
export function shockRadius(tau) {
  return tau <= 0 ? 0 : Math.exp(front(Math.log(tau)));
}

// The shock is the visible surface until breakaway. Then the fire falls behind.
export const largest = 1100;
export function fireballRadius(tau) {
  return tau <= 0 ? 0 : Math.min(shockRadius(tau), largest * (1 - Math.exp(-((tau / .222) ** .457))));
}

export function timeAt(radius, curve) {
  let lo = 0, hi = 600;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (curve(mid) < radius) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Radius of the thinning overcast. Keep opening after the front has gone by.
export function deckOpening(tau) {
  return tau <= 0 ? 0 : -900*Math.expm1(-tau/1.5)-1750*Math.expm1(-tau/9);
}

export const groundZero = [WORLD.BLAST_X, terrainH(WORLD.BLAST_X, WORLD.BLAST_Z), WORLD.BLAST_Z];
export const range = ([x, y, z]) => Math.hypot(x-groundZero[0], y-groundZero[1], z-groundZero[2]);
export const cabinRange = range([CABIN_POS.x, terrainH(CABIN_POS.x, CABIN_POS.z), CABIN_POS.z]);
export const shockAtCabin = timeAt(cabinRange, shockRadius);

// Second Sun derives snow, trees and wreckage from one clock. Choose the
// reading at which its front has the same radius as this shock. Once the
// front has passed the cabin, everything there breaks within a tenth of a second.
const frontAge = tau => waveAge(shockRadius(tau));
// Seen from afar, the front never slows for the cabin.
export const frontTime = tau => WORLD.DET_TIME + frontAge(tau);
const wreck = (waveAge(1230) - waveAge(cabinRange)) / .13;
export function sceneTime(tau) {
  return WORLD.DET_TIME + frontAge(Math.min(tau, shockAtCabin)) + wreck * Math.max(0, tau - shockAtCabin);
}

// Two pulses of light. The opaque shock dims the fireball for an instant,
// then the hot interior shows through. The second pulse peaks at 0.0417 W^.44
// seconds and has given 80% of its energy after ten times that (7.85, 7.86).
// Values are compressed for the lens.
export const secondPeak = .0417 * 1000 ** .44;
export function brightness(tau) {
  if (tau <= 0) return 0;
  const first = smoothstep(0, .0008, tau) * Math.exp(-tau / .014);
  const s = (tau / secondPeak) ** 2;
  const second = (2*s / (1 + s*s)) ** .3 * smoothstep(.03, .2, tau);
  return first + (second + .05*smoothstep(0, .005, tau)) * (1 - smoothstep(20, 64, tau));
}

// Height of the cloud top after Glasstone & Dolan, table 2.12, in metres.
const rise = [[0,0],[4,950],[10,1950],[18,3219],[42,6437],[66,9656],[150,16093]];
export function cloudTop(tau) {
  if (tau >= rise.at(-1)[0]) return rise.at(-1)[1];
  const i = clamp(rise.findIndex(([t]) => t >= tau), 1, rise.length-1);
  const [a, p] = rise[i-1], [b, q] = rise[i];
  return mix(p, q, clamp((tau-a)/(b-a), 0, 1));
}
