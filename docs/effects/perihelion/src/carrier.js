// The carrier in the wind behind the shock. The air moves at about 1 km/s and
// pushes on the hull with some 200 psi or more, an estimate from the shock speed. Thirteen
// tonnes leave the road before the fire arrives.
import { mat4Create, mat4FromTRS } from "../scene/math.js";
import { meshHeight } from "../scene/terrain.js";
import { getApcState } from "../scene/scene.js";
import { groundZero, range, shockRadius, timeAt } from "./blast.js";

const speed = 150, response = .12; // m/s and s: about 130 g at first
export function thrown(age) {
  return age <= 0 ? 0 : speed * (age - response * (1 - Math.exp(-age / response)));
}

// One place for picture and sound. Shots without the carrier keep it where the
// shock found it, so no source is thrown for minutes.
const contactAt = timeAt(range(getApcState(1e3).pos), shockRadius);
export function carrierPosition({ carrier, tau, above, after, before }) {
  return above || after || before ? getApcState(carrier).pos : carrierState(carrier, tau).pos;
}
export const engineRuns = ({ tau, above, after }) => !above && !after && tau < contactAt;

// The last shot returns to the vehicle on its side, half bedded in
// the verge. Do not extrapolate the brief tumbling shot through minutes.
export function wreckState() {
  const x = 3.24, z = -37.20, yaw = .78, roll = -1.88, pitch = -.093;
  const pos = [x,meshHeight(x,z)+1.21,z], hullMat = mat4Create();
  mat4FromTRS(hullMat,...pos,yaw,pitch,roll,1,.91,1);
  return { ...getApcState(7.95), pos, yaw, roll, pitch, hullMat,
    leftHeadlight:0, rightHeadlight:0, wheelAngle:0,
    forward:[-hullMat[8],-hullMat[9],-hullMat[10]],
    wheelDrops:Float32Array.from([-.04,-.08,-.13,-.09,-.08,-.21,-.37,-.42]) };
}

export function carrierState(time, tau) {
  const state = getApcState(time);
  const [x, y, z] = state.pos;
  const s = thrown(tau - timeAt(range(state.pos), shockRadius));
  if (!s) return state;
  const away = [x - groundZero[0], z - groundZero[2]], length = Math.hypot(...away);
  const dx = away[0]/length, dz = away[1]/length;
  // Tumble about the level axis across the wind, through the middle of the hull.
  const angle = .24 * s, c = Math.cos(angle), n = Math.sin(angle), ax = dz, az = -dx;
  const turn = ([a, b, d]) => {
    const dot = (ax*a + az*d) * (1-c);
    return [a*c - az*b*n + ax*dot, b*c + (az*a - ax*d)*n, d*c + ax*b*n + az*dot];
  };
  const m = Float32Array.from(state.hullMat);
  for (const i of [0, 4, 8]) m.set(turn([m[i], m[i+1], m[i+2]]), i);
  const middle = 1.25, up = turn([0, -middle, 0]);
  const pos = [x + up[0] + dx*s, y + middle + up[1] + .34*s, z + up[2] + dz*s];
  m.set(pos, 12);
  const slack = Math.min(1, s / .5);
  return { ...state, pos, hullMat: m, forward: turn(state.forward),
    wheelDrops: state.wheelDrops.map(v => v + (-.30 - v)*slack),
    leftHeadlight: s > .02 ? 0 : 1, rightHeadlight: s > .05 ? 0 : 1 };
}
