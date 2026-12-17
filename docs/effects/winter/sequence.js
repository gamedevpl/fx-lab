import { lerp, smoothstep } from "../../src/gl-utils.js";
import { APC } from "./geometry.js";

export const LENGTH = 24;
export const HIT = 11.6;

// The same clock drives the wheels, the camera and the ground tracks.
// The carrier brakes before the ramp opens. A manual hit stops it early.
export function convoy(time,hit=HIT) {
  const offset=-6.1*Math.max(0,1-Math.min(time,hit)/4.3)**1.62;
  return {offset,x:APC[0]+offset,age:time-hit,ramp:smoothstep(4,4.87,Math.min(time,hit))};
}

// Each take starts at the same instant even when comparing two chapters.
// The shared shell disables this path as soon as the viewer orbits or zooms.
const shots=[
  // time, yaw, elevation, vertical span, height, look offset X, Z
  [0, .39,.66,12.7,1.52,0,0],
  [2.25,.41,.72,14.2,1.5,0,0],
  [4.55,-1.28,.45,8.6,1.26,-3.79,1.05],
  [5.78,-1.49,.31,6.54,1.13,-4.32,1.05],
  [7.23,-1.81,.39,7.53,1.13,-4.68,1.05],
  [8.93,-1.17,.71,11.42,1.04,-3.53,.61],
  [10.8,-.63,.88,15.6,1.25,-1.52,.04],
  [11.7,-.43,.74,13.3,1.8,-.8,0],
  [13.3,.17,.88,21.5,2.1,0,0],
  [15.8,.61,.8,17.4,1.7,.1,-.8],
  [18.3,.93,.62,11.5,1.48,0,0],
  [20.2,1.1,.66,12.2,1.48,.5,0],
  [23.9,1.31,1.05,31,1.35,0,0],
];
// An optional closer view joins the normal path before the hull is hit.
const closeShots=[
  ...shots.slice(0,3),
  [5.4,-1.44,.32,4.08,1.12,-4.38,1.05],
  [6.55,-1.27,.28,3.05,1.12,-6.12,.94],
  [7.23,-1.81,.37,4.27,1.24,-5.75,1.1],
  ...shots.slice(5),
];
export function direct(cam,t,close=false) {
  const path=close?closeShots:shots;
  const b=path.findIndex(s=>s[0]>t);
  const a=b<0?path.at(-1):path[Math.max(0,b-1)], next=path[b]||a;
  const u=next===a?0:smoothstep(a[0],next[0],t);
  const [,yaw,pitch,dist,lookY,pan,focusZ]=a.map((v,i)=>lerp(v,next[i],u));
  Object.assign(cam,{yaw,pitch,dist,lookY,pan,focusZ});
}

// Keep the impact in shot, then push in on the pair at the ramp.
export const aidHit=8.45;
export function aidCamera(cam,time){
  const u=smoothstep(aidHit+.35,aidHit+1.93,time);
  const out=smoothstep(12.14,15.4,time);
  const frame=(wide,close,end)=>lerp(lerp(wide,close,u),end,out);
  Object.assign(cam,{yaw:frame(-1.06,-2.16,-1.18),pitch:frame(.81,.43,.83),
    dist:frame(9.9,3.55,14.4),pan:frame(-6.48,-5.99,-4.4),
    lookY:frame(.79,.86,1.07),focusZ:frame(.34,1.35,.86)});
}
