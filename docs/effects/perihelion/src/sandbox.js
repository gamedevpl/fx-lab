import { WORLD, clamp, terrainH } from "../scene/terrain.js";
import { cloudTop, frontTime, range, sceneTime, shockAtCabin, shockRadius, timeAt } from "./blast.js";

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
  { id:"top", orbit:[.35,1.31,8500] },
];
export const arrival = position => timeAt(range(position), shockRadius);
// Orbit follows the rising cloud. Solve for the moving eye, not its starting height.
export function waveTime(camera) {
  if (camera.mode !== "orbit") return arrival(camera.pos);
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
export function advance(t, dt, rate) {
  if (rate) return Math.min(limit, t + dt*rate);
  for (const [end, speed] of [[.32,.04],[2,.25],[limit,1]]) {
    if (t >= end) continue;
    const remaining = (end-t)/speed;
    if (dt <= remaining) return t + speed*dt;
    dt -= remaining;
    t = end;
  }
  return limit;
}

export function place(camera, view, aspect) {
  camera.high = !!view.orbit;
  if (view.orbit) {
    camera.setOrbit(...view.orbit);
    camera.setMode("orbit");
  } else {
    const { x, z, height, yaw, pitch, fov } = view;
    const degrees = 360/Math.PI;
    const wide = degrees*Math.atan(Math.tan(fov/degrees)*Math.max(1,1/aspect));
    camera.setFreePose([x,terrainH(x,z)+height,z],yaw,pitch,Math.min(96,wide));
  }
}

// The surrounding land, light, carrier and spatial mix sample the same event.
// Run the close debris solver only until the wreck settles under the dust.
export function sample(tau, view, camera) {
  const { pos:position, yaw, pitch } = camera;
  const above = !!view.orbit;
  const ridge = !above && (position[1]-terrainH(position[0],position[2])>105 || position[2]>240);
  const back = !above && !ridge && Math.cos(yaw)*(position[2]-WORLD.BLAST_Z)
    + Math.sin(yaw)*(position[0]-WORLD.BLAST_X) < 0;
  const home = !above && tau >= 3.5;
  const scene = home ? 20 + .3*tau : ridge ? frontTime(tau) : sceneTime(Math.min(tau, .65));
  return { position, yaw, pitch, view:view.id, tau, since:tau, lit:tau>0, above, ridge, back,
    home, after:home, scene, carrier:carrierAtFlash+Math.min(tau,shockAtCabin) };
}

export function updateCamera(camera, tau, dt, aspect) {
  camera.cloud = cloudTop(tau);
  camera.update(0,dt,aspect);
}
