import { WORLD, clamp, terrainH } from "../scene/terrain.js";
import { cloudTop, fireballRadius, frontTime, range, sceneTime, shockAtCabin, shockRadius, timeAt } from "./blast.js";
import { smoothstep } from "../scene/terrain.js";
import { house, toHouse, toWorld } from "./farm.js";

// One elapsed time in simulated seconds. Camera changes never advance this clock.
export const limit = 60;
export const carrierAtFlash = 7.95 - shockAtCabin;
export const rates = [0, .01, .1, .25, 1, 2];
export const views = [
  { id:"ridge", x:56, z:490, height:118, yaw:.028, pitch:-.074, fov:57, ridge:true },
  { id:"road", x:-.35, z:-28.3, height:1.75, yaw:-.072, pitch:.085, fov:61 },
  { id:"back", x:3.1, z:-55, height:1.8, yaw:3.02, pitch:.025, fov:64 },
  { id:"cabin", x:-1.6, z:-29, height:1.92, yaw:.89, pitch:.04, fov:65 },
  { id:"near", orbit:[-.09,.09,4000] },
  { id:"far", orbit:[.018,.052,14000] },
  { id:"top", orbit:[.35,1.31,10600] },
];
export const arrival = position => timeAt(range(position), shockRadius);
// Orbit follows the rising cloud. Solve for the moving eye, not its starting height.
export function waveTime(camera) {
  if (camera.mode !== "orbit" || !camera.high) return arrival(camera.pos);
  let lo = 0, hi = limit;
  for (let i=0; i<36; i++) {
    const t = (lo+hi)/2;
    if (shockRadius(t) < range(camera.orbitPosition(cloudTop(t)))) lo = t;
    else hi = t;
  }
  return hi;
}

export const sliderTime = fraction => fraction >= 1 ? limit : Math.expm1(Math.max(0,fraction)*Math.log1p(limit*25))/25;
export const sliderPosition = seconds => Math.log1p(clamp(seconds,0,limit)*25)/Math.log1p(limit*25);

// Spend more of the slider and the default clock on the fast initial expansion.
// Slow motion is for watching. A lens lost in the fire or the dust skips ahead.
export function advance(t, dt, rate, blind = false) {
  if (rate || blind) return Math.min(limit, t + dt*(rate || 1.3));
  for (const [end, speed] of [[.32,.04],[2,.25],[limit,1]]) {
    if (t >= end) continue;
    const remaining = (end-t)/speed;
    if (dt <= remaining) return t + speed*dt;
    dt -= remaining;
    t = end;
  }
  return limit;
}

// Inside the ball, or in the dust that hides the valley until about six seconds.
export function blinded(t, view, camera) {
  if (view.orbit || t <= 0) return false;
  return t > 2 ? t < 6 : range(camera.pos) < fireballRadius(t)-30;
}

const degrees = 360/Math.PI;
const widened = (fov, aspect) => Math.min(96, degrees*Math.atan(Math.tan(fov/degrees)*Math.max(1,1/aspect)));

// A turned phone or a resized window keeps the framing of the viewpoint.
export function refit(camera, view, aspect) {
  if (!view.orbit && camera.fovDeg === camera.placedFov) camera.fovDeg = camera.placedFov = widened(view.fov, aspect);
}

// The house is solid while it stands. Slide along the nearest face.
export function keepOutside(p) {
  const [x, z] = toHouse(p[0], p[2]), y = p[1]-house.yard, margin = .55;
  const a = house.half[0]+margin+.4, b = house.half[1]+margin+.4;
  const roof = house.ridge+margin - (house.ridge-house.eave)/house.roof[1]*Math.abs(z);
  const gaps = [a-Math.abs(x), b-Math.abs(z), roof-y];
  if (Math.min(...gaps) <= 0) return false;
  const side = gaps.indexOf(Math.min(...gaps));
  if (side === 2) { p[1] = house.yard+roof; return true; }
  const [wx, , wz] = side === 0 ? toWorld(x < 0 ? -a : a, 0, z) : toWorld(x, 0, z < 0 ? -b : b);
  p[0] = wx; p[2] = wz;
  return true;
}

export function place(camera, view, aspect) {
  camera.high = !!view.orbit;
  if (view.orbit) {
    camera.setOrbit(...view.orbit);
    camera.setMode("orbit");
  } else {
    const { x, z, height, yaw, pitch, fov } = view;
    camera.placedFov = widened(fov, aspect);
    camera.setFreePose([x,terrainH(x,z)+height,z],yaw,pitch,camera.placedFov);
  }
}

// How much the lens sees the valley from outside: 0 on the road, 1 high above it
// or behind the pass. The fire has a close and a distant drawing. A free camera
// crosses a wide band between them, so neither may switch on a threshold.
export function overlook([x, y, z]) {
  return 1 - (1 - smoothstep(60, 190, y-terrainH(x,z))) * (1 - smoothstep(130, 380, z));
}

// The land, carrier and wreckage depend on time alone. Turning the head or
// climbing must not move a tree. Only sound and the drawing of the fire ask
// where the camera is.
export function sample(tau, view, camera) {
  const { pos:position, yaw, pitch } = camera;
  const above = !!view.orbit;
  const ridge = above ? 0 : overlook(position);
  const back = !above && ridge < .5 && Math.cos(yaw)*(position[2]-WORLD.BLAST_Z)
    + Math.sin(yaw)*(position[0]-WORLD.BLAST_X) < 0;
  const home = !above && tau >= 3.5;
  const scene = home ? 20 + .3*tau : frontTime(tau);
  // The house comes apart faster than the front crosses the valley.
  const house = home ? scene : sceneTime(Math.min(tau, .65));
  return { position, yaw, pitch, view:view.id, tau, since:tau, lit:tau>0, above, ridge, back,
    home, after:home, scene, house, carrier:carrierAtFlash+Math.min(tau,shockAtCabin) };
}

export function updateCamera(camera, tau, dt, aspect) {
  camera.cloud = cloudTop(tau);
  camera.solid = !camera.high && tau < shockAtCabin ? keepOutside : null;
  camera.update(0,dt,aspect);
}
