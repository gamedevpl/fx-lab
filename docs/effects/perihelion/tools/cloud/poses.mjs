// node poses.mjs OUT.json FROM TO [FPS]   film seconds as in film.js
// ORBIT=T,DEGREES,FRAMES freezes the first pose at T seconds and circles the cloud.
import { writeFileSync } from 'node:fs';
import { filmPose } from '../../src/film.js';
import { brightness, groundZero } from '../../src/blast.js';
const [,, dest, a, b, rate = 30] = process.argv, fps = +rate;
const frames = [];
const frame = (pose, tau) => ({ tau, position: [...pose.position], yaw: pose.yaw, pitch: pose.pitch, fov: pose.fov,
  light: brightness(tau), open: 1, fade: 1 });
if (process.env.ORBIT) {
  const [tau, degrees, count] = process.env.ORBIT.split(',').map(Number), pose = filmPose(+a);
  const x = pose.position[0]-groundZero[0], z = pose.position[2]-groundZero[2];
  for (let i = 0; i < count; i++) {
    const k = i/(count-1), s = k*k*(3-2*k), q = degrees*Math.PI/180*s, c = Math.cos(q), n = Math.sin(q);
    frames.push(frame({ ...pose, position: [groundZero[0]+c*x+n*z, pose.position[1], groundZero[2]-n*x+c*z], yaw: pose.yaw+q, since: 9 }, tau));
  }
} else for (let i = 0; i < Math.round((b-a)*fps); i++) { const p = +a + (i+.5)/fps, pose = filmPose(p); frames.push(frame(pose, pose.lit ? pose.tau : 0)); }
writeFileSync(dest, JSON.stringify({ fps, frames }));
