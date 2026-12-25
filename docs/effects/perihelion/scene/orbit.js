// Limits of the flight above the clouds. The mountains end at the edge of their
// height map, and valley walls hide the ball from most directions, so both the
// distance and the height of an orbit depend on the bearing.
import { relief } from "../live/relief.js";
import { WORLD, clamp, mix } from "./terrain.js";

// Inside the 24.6 km square of live/relief.js, with room to spare at its edge.
export const sky = { x:11600, back:-9500, front:13700, ceiling:14000, floor:1250 };

const bearings = 96, rings = 36, spacing = 400;
let crests = null;

// Highest ground around each point of a polar grid, then smoothed, so that a
// turning camera glides over the peaks and does not follow every rock.
function survey() {
  const raw = new Float32Array(bearings*rings), wide = new Float32Array(raw.length), out = new Float32Array(raw.length);
  for (let i=0; i<bearings; i++) for (let j=0; j<rings; j++) {
    const a = i/bearings*2*Math.PI, r = (j+1)*spacing;
    raw[i*rings+j] = relief(WORLD.BLAST_X+Math.sin(a)*r, WORLD.BLAST_Z+Math.cos(a)*r);
  }
  const at = (grid, i, j) => grid[(i+bearings)%bearings*rings+clamp(j,0,rings-1)];
  for (let i=0; i<bearings; i++) for (let j=0; j<rings; j++) {
    let top = -1e9;
    for (let a=-1; a<=1; a++) for (let b=-1; b<=1; b++) top = Math.max(top,at(raw,i+a,j+b));
    wide[i*rings+j] = top;
  }
  const env = new Float32Array(raw.length);
  for (let i=0; i<bearings; i++) for (let j=0; j<rings; j++) {
    let top = wide[i*rings+j];
    for (let a=-10; a<=10; a++) top = Math.max(top, at(wide,i+a,j) - 120*Math.abs(a));
    env[i*rings+j] = top;
  }
  for (let i=0; i<bearings; i++) for (let j=0; j<rings; j++) {
    let sum = 0, weight = 0;
    for (let a=-5; a<=5; a++) { const w = Math.exp(-a*a/7); sum += w*at(env,i+a,j); weight += w; }
    out[i*rings+j] = sum/weight;
  }
  return out;
}

function crestAt(i, j) { return crests[(i+bearings)%bearings*rings+j]; }

// Lowest height at which the lens clears the ground below it and sees a point
// at the given height above the source over every crest in between.
export function clearHeight(azimuth, distance, target) {
  crests ||= survey();
  const a = (azimuth/(2*Math.PI)%1+1)%1*bearings, i = Math.floor(a), f = a-i, k = f*f*(3-2*f);
  let height = 0;
  for (let j=1; j<rings; j++) {
    const r = (j+1)*spacing;
    // A crest close to the lens counts fully, and less as the lens passes it.
    const passed = clamp((distance+2*spacing-r)/(2*spacing),0,1);
    if (passed <= 0) break;
    const crest = mix(crestAt(i,j),crestAt(i+1,j),k);
    height = Math.max(height,(crest+140)*passed);
    if (r < distance) {
      const lever = Math.min(distance/r, 1.45);
      height = Math.max(height,target+(crest-target)*lever);
    }
  }
  return height;
}

// Distance to the edge of the mountains along a bearing. The corners are cut.
export function widest(azimuth) {
  const x = Math.abs(Math.sin(azimuth)), z = Math.cos(azimuth);
  const side = sky.x-Math.abs(WORLD.BLAST_X), end = z > 0 ? sky.front-WORLD.BLAST_Z : WORLD.BLAST_Z-sky.back;
  return ((x/side)**4+(Math.abs(z)/end)**4)**-.25;
}

export function groundBelow(x, z) {
  let top = relief(x,z);
  for (const [dx,dz] of [[220,0],[-220,0],[0,220],[0,-220]]) top = Math.max(top,relief(x+dx,z+dz));
  return top;
}
