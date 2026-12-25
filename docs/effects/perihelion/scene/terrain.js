// Shared deterministic alpine winter valley terrain, curving rutted road,
// cabin yard terrace, frozen valley river, and multi-plane mountain ridges.
// Mirrored bit-for-bit in tools/terrain_shared.py (Blender/Bullet offline builder)
// and in shaders.js (GLSL) so Camera 1, APC, trees, cabin, and physics align to < 1mm.

export const WORLD = {
  BLAST_X: 18.0,
  BLAST_Z: -780.0,
  CLOUD_DECK_Y: 381.0,
  DET_TIME: 2.8,      // Phase 2 flash begins at t = 2.80s
  DURATION: 22.5,     // Scene clock, including the settling debris
};

export function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
export function mix(a, b, t) { return a + (b - a) * t; }

// Deterministic 2D value noise + fBm (identical in Python & JS)
function fract(x) { return x - Math.floor(x); }
function hash2(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return fract(n);
}
export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uz = fz * fz * (3.0 - 2.0 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uz);
}
export function fbm2(x, z, octaves = 4) {
  let v = 0.0, amp = 0.5, freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    v += amp * noise2(x * freq, z * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return v;
}

// Curving snowy road centerline X(z), running from foreground z=+30 down into valley z=-320
export function roadCenterX(z) {
  const s = -z;
  return 5.4 * Math.sin(s * 0.0125) - 3.2 * (1.0 - Math.cos(s * 0.0075));
}

export function roadTangent(z) {
  const dz = 0.25;
  const dx = roadCenterX(z - dz) - roadCenterX(z + dz);
  const l = Math.hypot(dx, -2.0 * dz);
  return [dx / l, -2.0 * dz / l];
}

// Winding dark frozen valley river centerline X(z) in the mid-far basin
export function riverCenterX(z) {
  return -32.0 + 78.0 * Math.sin((-z - 140.0) * 0.0052) + 28.0 * Math.cos((-z) * 0.009);
}

// Cabin yard terrace center (level flat clearing on left side of road for cabin + barn)
export const CABIN_POS = { x: -13.8, z: -38.5, yaw: 0.22 };
export const BARN_POS  = { x: -20.5, z: -55.0, yaw: 0.14 };

export function baseSlopeY(z) {
  // Smooth descent from foreground overlook ridge (z=0 -> y=22m) into broad valley floor (z<-260 -> y=2m)
  const d = clamp((-z + 24.0) / 270.0, 0.0, 1.0);
  const s = d * d * (3.0 - 2.0 * d);
  return 23.5 - 21.5 * s;
}

// The split tooth and the slanting spur are surveyed in world space.
// Both the relief texture and the ground mesh sample this same ridge.
export function skyline(x,z) {
  if(z > -870 || z < -3530 || Math.abs(x)<265 || Math.abs(x)>2650) return 0;
  const u=x+54*(noise2(x/126,z/179)-.5)+90*(noise2(x/560,z/440)-.5);
  const v=z+66*(noise2(z/370,x/450)-.5);
  const peak=(cx,cz,h,a,b,tilt)=>{
    const dx=u-cx+(v-cz)*tilt,dz=v-cz;
    const slope=dx/(dx<0?a:b);
    return h*Math.max(0,1-Math.hypot(slope,dz/1140))**1.38;
  };
  const crest=Math.max(peak(-1360,-2140,1080,1100,826,.36),peak(-1100,-2180,1008,772,805,.21),
    peak(-1680,-2280,849,861,1060,.21),peak(1350,-2260,970,1095,631,-.28),
    peak(1620,-2140,825,939,978,-.13),peak(960,-2210,539,706,905,-.34));
  const strata=fbm2(u*.0071,v*.004,4);
  return crest*(.491+.275*strata)*smoothstep(265,505,Math.abs(x))*(1-smoothstep(2300,2650,Math.abs(x)));
}
export function terrainH(x, z) {
  const rx = roadCenterX(z);
  const u = x - rx;
  const absU = Math.abs(u);

  // 1) Base valley descent profile
  let y = baseSlopeY(z);

  // 2) Lateral valley hill flanks rising organically outside the road/yard corridor
  const valleyBroaden = smoothstep(-90.0, -340.0, z); // opens wide into alpine basin
  const flankStart = mix(13.0, 195.0, valleyBroaden);
  const sideRise = Math.max(0.0, absU - flankStart);
  const flankSlope = mix(0.24, 0.32, valleyBroaden);
  let hills = Math.pow(sideRise, 1.18) * flankSlope * 0.42;

  // Undulating snowy hills & rocky ridges (suppressed cleanly on road & cabin terrace)
  const microRoll = (fbm2(x * 0.011 + 3.1, z * 0.011 - 1.7, 4) - 0.46) * mix(9.5, 42.0, smoothstep(-80.0, -500.0, z));
  // Smoothly confine the road cut to the road corridor so far flanks never suffer a cliff at z=-320.
  const roadMask = mix(1.0, smoothstep(5.4, 15.0, absU), smoothstep(-350.0, -240.0, z));
  // The cut for the road ends with the road. Behind it the pass is open ground.
  const roadKeep = mix(clamp(roadMask, 0.0, 1.0), 1.0, smoothstep(85.0, 260.0, z));

  // 3) Multi-plane alpine mountain ranges framing the far horizon (z < -950) & high lateral peaks
  //    Balanced so craggy snow-streaked peaks frame the valley while leaving 60% sky open for the
  //    brooding overcast cloud deck & colossal mushroom cap (concepts/c/05-mushroom.jpg)!
  const farMtn = smoothstep(-950.0, -2100.0, z);
  //    A slightly rounded crest. A sharp one falls between the rows of the mesh and turns into cones.
  const ridge1 = Math.hypot(fbm2(x * 0.0018 + 4.2, z * 0.0018 + 1.3, 4) - 0.5, 0.035) * 2.0;
  const ridge2 = fbm2(x * 0.0046 - 2.1, z * 0.0046 + 5.7, 3);
  const peakSharp = Math.pow(1.0 - ridge1, 1.45);
  const mtnPeaks = farMtn * (72.0 + 235.0 * peakSharp + 75.0 * ridge2);
  const flankPeaks = smoothstep(380.0, 1450.0, Math.abs(x)) * smoothstep(-220.0, -860.0, z) * (65.0 + 175.0 * peakSharp + 55.0 * ridge2);

  // 4) Frozen valley river depression (z in -170 .. -1050)
  const rvx = riverCenterX(z);
  const rDist = Math.abs(x - rvx);
  const riverIn = smoothstep(-150.0, -230.0, z) * (1.0 - smoothstep(-940.0, -1100.0, z));
  const riverCut = -3.8 * Math.exp(-Math.pow(rDist / 26.0, 2.0)) * riverIn;

  // Leave a gap between the shoulders and the cloud ceiling.
  hills *= 1.0 - 0.81 * smoothstep(150, 1000, sideRise);
  y += (hills + microRoll) * roadKeep + 0.77 * mtnPeaks + 0.58 * flankPeaks + riverCut + skyline(x,z);

  // The southern pass climbs behind the witness road. Fade out the
  // road marks before they reach the ridge when looking back up the valley.
  y += smoothstep(90,1090,z)*(85+161*peakSharp+69*ridge2);

  // 5) Cabin + Barn cleared yard terrace on left side (guarantees zero floating foundations!)
  const ydDx = (x - (-15.5)) / 13.5;
  const ydDz = (z - (-44.0)) / 18.5;
  const ydDist = Math.hypot(ydDx, ydDz);
  const yardMask = 1.0 - smoothstep(0.62, 1.28, ydDist);
  const yardTargetY = baseSlopeY(-40.0) + 0.35;
  y = mix(y, yardTargetY, yardMask);

  // 6) Sculpted snowy road surface: icy twin wheel ruts + center snow ridge + plowed snowbanks!
  const roadActive = roadWeight(z);
  if (roadActive > 0.001 && absU < 8.5) {
    const roadBaseY = baseSlopeY(z);
    // Twin wheel ruts at u = -1.42m and u = +1.42m (plus subtle secondary inner tracks)
    const rutL = Math.exp(-Math.pow((u + 1.42) / 0.56, 2.0));
    const rutR = Math.exp(-Math.pow((u - 1.42) / 0.56, 2.0));
    const centerCrown = 0.085 * Math.exp(-Math.pow(u / 0.72, 2.0));
    const rutDepth = -0.105 * (rutL + rutR);
    // Raised snowbanks along shoulders (|u| ~ 4.9..6.4m)
    const bank = 0.36 * Math.exp(-Math.pow((absU - 5.3) / 1.15, 2.0)) * (0.75 + 0.45 * noise2(x * 0.25, z * 0.18));
    const roadBlend = (1.0 - smoothstep(4.2, 7.6, absU)) * roadActive;
    // Uneven shoulders, clods from the plough and wind-packed scallops.
    const edge = smoothstep(2.4,4.7,absU);
    const drift = noise2(x*0.67+17,z*0.47);
    const clods = noise2(x*1.52,z*1.36);
    const lip = Math.exp(-(((absU-4.1+0.72*(drift-.5))/.64)**2));
    // Cut shoulders into the actual mesh, independent of the viewing direction.
    const wind = noise2(4.2 + u*2.7,z*.82)-.5;
    const dist = Math.abs(absU-1.42+.09*wind);
    const berm = Math.exp(-(((dist-.47-.072*wind)/.19)**2));
    const grit = noise2(x*4.8,z*3.47);
    const churn = berm*(.036+.052*grit+.035*wind) +
      smoothstep(.16,.42,dist)*(.046*wind+.016*(grit-.5)) -
      .017*(1-smoothstep(.15,.43,dist))*(.5+drift);
    const roadSurfY = roadBaseY + centerCrown + rutDepth + bank + churn
      + edge*(.205*(drift-.36)+.11*(clods-.34)+.18*lip);
    y = mix(y, roadSurfY, roadBlend);
  }

  return y;
}

function roadWeight(z) {
  return (1-smoothstep(-255,-330,z))*(1-smoothstep(72,120,z));
}

// Keep the original close-up samples, then add progressively wider cells
// beyond all four edges. High ceiling lets free flight climb above the full mushroom cap.
export const flightBounds = { x:2600, back:-3100, front:2200, ceiling:11500 };
export const terrainGrid = (() => {
  const x = [], z = [];
  for (let i=-156;i<=156;i++) {
    const u=Math.abs(i/156);
    x.push(Math.sign(i)*(58*u+320*u**2.5+1180*u**5.2));
  }
  for (let j=0;j<=396;j++) {
    const v=j/396;
    z.push(44-(140*v+520*v**2.2+1850*v**4.6));
  }
  for (let i=1;i<=38;i++) {
    const edge=1558+41*i+1.6*i*i;
    x.push(edge);
    x.unshift(-edge);
    z.push(-2466-25*i-1.8*i*i);
  }
  for (let i=1;i<=110;i++) z.unshift(44+.72*i+.012*i*i+4250*(i/110)**4);
  // Subdivide only the long edges on the skyline.
  for(let i=0;i<38;i++) {
    const a=1558+41*i+1.6*i*i, b=-2466-25*i-1.8*i*i;
    if(a<2420) x.push(a+20,-a-20);
    if(b>-3220) z.push(b-13);
  }
  // Keep the hill grid sparse. Refine the road corridor and both verges.
  function refine(a,lo,hi,limit) {
    const ordered=[...a].sort((u,v)=>u-v);
    for(let i=1;i<ordered.length;i++){
      const left=ordered[i-1],len=ordered[i]-left;
      if(left<lo||left>hi)continue;
      const n=Math.ceil(len/limit);
      for(let j=1;j<n;j++)a.push(left+len*j/n);
    }
  }
  refine(x,-6,9,.108);
  refine(z,-65,8,.27);
  x.sort((a,b)=>a-b); z.sort((a,b)=>b-a);
  return {xs:Float32Array.from(x),zs:Float32Array.from(z)};
})();

// The analytic surface can dip below a coarse ridge triangle. Match the
// b-c diagonal used by buildTerrainMesh so a low flying camera stays clear.
export function meshHeight(x,z) {
  const {xs,zs}=terrainGrid;
  function cell(axis,value,ascending) {
    let a=0, b=axis.length-1;
    while(b-a>1) {
      const m=(a+b)>>1;
      if((axis[m]<value)===ascending) a=m;
      else b=m;
    }
    return a;
  }
  const i=cell(xs,x,true), j=cell(zs,z,false);
  const x0=xs[i],x1=xs[i+1],z0=zs[j],z1=zs[j+1];
  const u=(x-x0)/(x1-x0),v=(z-z0)/(z1-z0);
  const b=terrainH(x1,z0), c=terrainH(x0,z1);
  return u+v<=1 ? terrainH(x0,z0)*(1-u-v)+b*u+c*v :
    terrainH(x1,z1)*(u+v-1)+b*(1-v)+c*(1-u);
}

export function terrainNormal(x, z, eps = 0.35) {
  const hL = terrainH(x - eps, z);
  const hR = terrainH(x + eps, z);
  const hD = terrainH(x, z - eps);
  const hU = terrainH(x, z + eps);
  const nx = hL - hR;
  const ny = 2.0 * eps;
  const nz = hD - hU;
  const l = Math.hypot(nx, ny, nz) || 1.0;
  return [nx / l, ny / l, nz / l];
}

// Road surface classification for PBR material blending (rut, slush, snowbank, ice, river)
export function surfaceInfo(x, z) {
  const rx = roadCenterX(z);
  const u = x - rx;
  const absU = Math.abs(u);
  const roadActive = roadWeight(z);
  const onRoad = (1.0 - smoothstep(3.6, 4.9, absU)) * roadActive;
  const rutL = Math.exp(-Math.pow((u + 1.42) / 0.60, 2.0));
  const rutR = Math.exp(-Math.pow((u - 1.42) / 0.60, 2.0));
  const rut = clamp((rutL + rutR) * roadActive, 0.0, 1.0);
  const rvx = riverCenterX(z);
  const riverIn = smoothstep(-150.0, -230.0, z) * (1.0 - smoothstep(-940.0, -1100.0, z));
  const river = (1.0 - smoothstep(14.0, 25.0, Math.abs(x - rvx))) * riverIn;
  return { onRoad, rut, river, u };
}

// A decaying speed excess over sound. These two curves are inverses, so
// a free camera can sample any instant without integrating from frame zero.
// The edit stretches the crossing to match the first baked cabin contact.
export const frontOrigin = [WORLD.BLAST_X, terrainH(WORLD.BLAST_X, WORLD.BLAST_Z), WORLD.BLAST_Z];
export const cabinImpact = 7.93737;
export const apcContact = 7.95; // Start of the baked crate trajectories.
const sound = 330, lead = 96, decay = .32;
export function propagationRadius(seconds) {
  const t = Math.max(0, seconds);
  return t * (sound + lead / (t + decay));
}
function elapsed(r) {
  const b = sound * decay + lead - r;
  return (Math.sqrt(b*b + 4*sound*decay*r) - b) / (2*sound);
}
function range(x,z,y) {
  return Math.hypot(x-frontOrigin[0], z-frontOrigin[2], y-frontOrigin[1]);
}
const cabinRange = range(CABIN_POS.x,CABIN_POS.z,terrainH(CABIN_POS.x,CABIN_POS.z));
export const frontRate = elapsed(cabinRange) / (cabinImpact - WORLD.DET_TIME);
export function waveAge(radius) {
  return elapsed(Math.max(0,radius)) / frontRate;
}
export function waveRadiusAt(t) {
  return propagationRadius((t-WORLD.DET_TIME)*frontRate);
}
// Same inverse in the valley shader for the age of a disturbed patch.
export const waveAgeGLSL = `
float waveAge(float r) {
  float b = ${sound*decay+lead} - r;
  return (sqrt(b*b + ${4*sound*decay}*r)-b) * ${.5/(sound*frontRate)};
}`;

export function waveArrivalTime(x,z,y=terrainH(x,z)) {
  return WORLD.DET_TIME + waveAge(range(x,z,y));
}
export function cameraArrival([x,y,z]) {
  return waveArrivalTime(x,z,y);
}

// The moving edge of the lifted powder trails the pressure jump. Snow
// already airborne travels through the local wind at its own speed.
export function powderRadiusAt(t) {
  return waveRadiusAt(t - .105 - .058*smoothstep(3.1,7.9,t));
}
