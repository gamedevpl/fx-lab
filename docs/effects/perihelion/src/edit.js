// The cut: seven looks at one flash. Edit time runs from 0 to `duration`,
// film time (p) is the clock that film.js gives each shot.
import { clamp } from "../scene/terrain.js";

export const cuts = [
  { id:"road",   from:0,   length:17.4 },
  { id:"back",   from:400, length:10.4 },
  { id:"ridge",  from:100, length:9.7 },
  { id:"near",   from:200, length:9 },
  { id:"far",    from:500, length:12 },
  { id:"home",   from:600, length:12.6 },
  { id:"window", from:700, length:11 },
];
let total = 0;
for (const c of cuts) { c.start = total; total += c.length; }
export const pictureLength = total;
export const duration = total + 5.4; // black, with the title

// The film runs at a fixed rate. Every shot starts on a whole frame.
export const frameRate = 60;
export const frameCount = Math.round(duration*frameRate);
export const frameTime = i => i/frameRate;

// The export can include a six second approach outside the interactive loop.
export function cutAt(e) {
  if (e<0) return e < -3.75 ? 4 : e < -2 ? 3 : 2;
  const i = cuts.findIndex(c => e < c.start + c.length - 1e-6);
  return i < 0 ? cuts.length-1 : i;
}
export function filmTime(e) {
  if(e<0) return 806+e;
  const c = cuts[cutAt(e)];
  return c.from + clamp(e - c.start, 0, c.length - 1e-3);
}

// Distance from the flash, shown early in each look.
const captions = [
  ["742 m", 5, 7], ["742 m", 18, 20.5], ["1.4 km", 28.2, 30.1], ["4 km", 37.8, 39.6], ["14 km", 47.4, 49.4], ["742 m", 60.4, 63.6],
];
export function captionAt(e) {
  for (const [text, a, b] of captions) if (e > a && e < b) return { text, level: clamp(Math.min(e-a, b-e)/.5, 0, 1) };
  return null;
}
const leave = e => (duration - .2 - e)/.9;
export const titleLevel = e => clamp(Math.min((e - pictureLength - 1)/.9, leave(e)), 0, 1);
export const subtitleLevel = e => clamp(Math.min((e - pictureLength - 1.73)/.58, leave(e)), 0, 1);
