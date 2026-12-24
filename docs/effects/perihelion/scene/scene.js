// World scene builder & deterministic 5-phase simulation kinematics:
// adaptive terrain mesh, 28 hero botanical spruces, instanced valley taiga trees,
// 6 creosote utility poles + 18 snapping catenary power wires, BTR-80 APC driving & skid,
// 60 Hz Bullet rigid-body pose evaluator, and physical lighting/exposure state.

import { uploadValley } from "./valley.js";
import { plumeAge } from "./plume-motion.js";
import {
  WORLD, terrainH, terrainGrid, meshHeight, terrainNormal, roadCenterX, roadTangent,
  surfaceInfo, waveArrivalTime, waveRadiusAt, powderRadiusAt, cabinImpact, apcContact, CABIN_POS, clamp, smoothstep, mix, noise2, fbm2,
} from "./terrain.js";

// Shared world-space bounds for the 512x512 exact baked terrain heightmap texture (sampled by volumetrics!)
export const HMAP_BOUNDS = {
  minX: -920.0, maxX: 920.0,
  minZ: -1420.0, maxZ: 180.0,
  res: 512,
};

export function buildTerrainHeightTex(gl) {
  const N = HMAP_BOUNDS.res;
  const data = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    const v = (j + 0.5) / N;
    const z = mix(HMAP_BOUNDS.minZ, HMAP_BOUNDS.maxZ, v);
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N;
      const x = mix(HMAP_BOUNDS.minX, HMAP_BOUNDS.maxX, u);
      data[j * N + i] = terrainH(x, z);
    }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, N, N, 0, gl.RED, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return { tex, vramBytes: data.byteLength };
}
import { mat4Create, mat4FromTRS, mat4FromQuatPos, quatSlerpInto, vec3Normalize } from "./math.js";

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// =============================================================================
// 1. ADAPTIVE HIGH-RES TERRAIN MESH (0.40m road ruts -> 2.4km alpine mountains)
// =============================================================================
import {refineCorridor} from "./crust.js";
export function buildTerrainMesh(gl,level=0) {
  const {xs,zs}=terrainGrid;
  const NX=xs.length-1, NZ=zs.length-1;

  const numVerts = (NX + 1) * (NZ + 1);
  const vData = new Float32Array(numVerts * 12); // pos(3), norm(3), uv(2), surf(4: onRoad, rut, river, slopeRock)
  let ptr = 0;
  for (let j = 0; j <= NZ; j++) {
    const z = zs[j];
    const eps = z > -150 ? 0.32 : (z > -600 ? 1.2 : 4.0);
    for (let i = 0; i <= NX; i++) {
      const x = xs[i];
      const y = terrainH(x, z);
      const n = terrainNormal(x, z, eps);
      const si = surfaceInfo(x, z);
      // Exposed alpine dark cliff rock on steep mountain slopes
      const rockMask = smoothstep(0.45, 0.80, 1.0 - n[1]) * smoothstep(-140.0, -450.0, z);
      vData[ptr++] = x;
      vData[ptr++] = y;
      vData[ptr++] = z;
      vData[ptr++] = n[0];
      vData[ptr++] = n[1];
      vData[ptr++] = n[2];
      // Road-aligned UVs for crisp rut & snow textures
      vData[ptr++] = si.u * 0.28;
      vData[ptr++] = z * 0.14;
      vData[ptr++] = si.onRoad;
      vData[ptr++] = si.rut;
      vData[ptr++] = si.river;
      vData[ptr++] = rockMask;
    }
  }

  const numIndices = NX * NZ * 6;
  const iData = new Uint32Array(numIndices);
  let ip = 0;
  const rowW = NX + 1;
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const a = j * rowW + i;
      const b = a + 1;
      const c = a + rowW;
      const d = c + 1;
      // Right-handed +Y upward winding: xs increases (+X: a->b), zs decreases (-Z: a->c)
      // cross(b - a, c - a) = cross(+X, -Z) = +Y (upward front-facing!)
      iData[ip++] = a; iData[ip++] = b; iData[ip++] = c;
      iData[ip++] = b; iData[ip++] = d; iData[ip++] = c;
    }
  }

  const refined = refineCorridor(terrainGrid,vData,iData,level);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, refined.vertices, gl.STATIC_DRAW);
  const stride = 12 * 4;
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32);
  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, refined.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  return {
    vao, vbo, ebo, numVerts:refined.vertices.length/12, numIndices:refined.indices.length,
    valley: uploadValley(gl,vData),
    vramBytes: refined.vertices.byteLength + refined.indices.byteLength,
  };
}

// =============================================================================
// 2. INSTANCED VALLEY TAIGA FOREST (instanced trunk and radial foliage)
//    Folds progressively under the advancing Phase 3 shock wall!
// =============================================================================
export function buildValleyForest(gl) {
  // Separate geometry and placement seeds keep every existing tree in place.
  const verts = [];
  const inds = [];
  const addQuad = (p0, p1, p2, p3, nx, ny, nz, attachment) => {
    const base = verts.length / 9;
    const pts = [
      [p0, [0, 0]], [p1, [1, 0]], [p2, [1, 1]], [p3, [0, 1]],
    ];
    for (const [p, uv] of pts) {
      verts.push(p[0], p[1], p[2], nx, ny, nz, uv[0], uv[1], attachment);
    }
    inds.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (const [x,z] of [[1,0],[0,1]]) {
    // Separate butt and upper shaft leave a short fractured stump.
    for(const [a,b,r,s,k] of [[-.04,.16,.016,.014,-1],[.16,.99,.014,.004,-2]]) {
      addQuad([-r*x,a,-r*z],[r*x,a,r*z],[s*x,b,s*z],[-s*x,b,-s*z],z,0,x,k);
    }
  }
  const trunkIndices = inds.length;
  const sprig = seededRng(9012);
  for (let k=0;k<53;k++) {
    const h = .22 + (k+.87*sprig())*.77/53;
    const a = k*2.39 + .49*sprig();
    const length = (.045+.255*(1-h))*(.77+.53*sprig());
    const drop = length*(.98-.97*h+.27*(sprig()-.5));
    const dx=Math.cos(a), dz=Math.sin(a);
    const roll = sprig()-.5;
    const pos = (t,s) => {
      const w = length*s*(.27+.24*t);
      return [t*dx*length-dz*w,h-t*drop+w*roll,t*dz*length+dx*w];
    };
    addQuad(pos(0,-1),pos(0,1),pos(1,1),pos(1,-1),dx*.72,.76,dz*.72,h);
  }

  // Preserve the original stands and seed the far shore and southern pass
  // from the remaining sequence, so the hero shot keeps its existing canopy.
  const rng = seededRng(90421);
  const instList = [];
  const TARGET_TREES = 16300;
  let attempts = 0;
  while (instList.length < TARGET_TREES * 8 && attempts < 132000) {
    attempts++;
    const u = rng();
    const outer=instList.length>=10200*8;
    const foothills=instList.length>=14000*8;
    const z = foothills ? 126+u*428 : !outer ? 45-Math.pow(u,1.24)*810 :
      u<.54 ? 45+u*720 : -765-(u-.54)*1180;
    if (foothills && rng()<smoothstep(448,563,z)) continue;
    if (!foothills && outer && rng()<Math.max(smoothstep(291,480,z),smoothstep(-1040,-1300,z))) continue;
    // Wide organic lateral sampling (feathered naturally by terrain elevation + noise treeline, NEVER a straight edge!)
    const maxSpread = foothills ? 417. : mix(287.0, 680.0, smoothstep(20.0, -560.0, z));
    const x = (rng() * 2.0 - 1.0) * maxSpread;

    const y = terrainH(x, z);
    // Natural alpine elevation treeline (trees thin organically as mountain flanks climb past y=52..128m!)
    const treeLineNoise = (fbm2(x * 0.0045 + 5.2, z * 0.0045 - 3.1, 3) - 0.5) * 42.0;
    const altProb = 1.0 - smoothstep(64.0 + treeLineNoise, 174.0 + treeLineNoise, y);
    if (rng() > (foothills ? .37+.63*altProb : altProb)) continue;

    // Smooth organic road & foreground hero-grove exclusion (ZERO rectangular z-cutout!)
    const rx = roadCenterX(z);
    const nearCamMask = smoothstep(-135.0, -45.0, z);
    const roadClear = mix(16.5, 36.0, nearCamMask) + 8.5 * noise2(z * 0.032 + 1.4, x * 0.02);
    if (z > -275.0 && Math.abs(x - rx) < roadClear) continue;
    // Keep Overlook Cam 2 vantage hillside [68, 72, 16] organically open (no coarse close-up instanced cards right under lens!)
    const ovNoise = 14.0 * noise2(x * 0.04, z * 0.04);
    if (Math.hypot(x - 68.0, z - 16.0) < 58.0 + ovNoise) continue;
    if (z>45 && Math.abs(x-rx)<11+3*ovNoise) continue;
    if (Math.hypot(x - (-16.5), z - (-44.0)) < 29.0) continue;

    // Exclude winding dark frozen valley river channel & Ground Zero center
    const rDist = Math.abs(x - (-32.0 + 78.0 * Math.sin((-z - 140.0) * 0.0052) + 28.0 * Math.cos((-z) * 0.009)));
    if (z < -150.0 && rDist < 23.0) continue;
    if (Math.hypot(x - WORLD.BLAST_X, z - WORLD.BLAST_Z) < 118.0) continue;

    // Irregular grove clumping + open snowy meadows between forest belts!
    const macroGrove = fbm2(x * 0.0078 + 2.3, z * 0.0078 - 4.1, 3);
    const microGap = noise2(x * 0.024 - 1.9, z * 0.024 + 3.7);
    const density = smoothstep(0.30, 0.62, macroGrove) * (0.45 + 0.55 * smoothstep(0.22, 0.72, microGap));
    if (rng() > density) continue;

    const h = (foothills ? 5.2 : 7.3) + Math.pow(rng(),0.74) * (foothills ? 12.2 : 17.7) * (0.65 + 0.35 * altProb);
    const yaw = rng() * Math.PI * 2.0;
    const delay = rng();
    const seed = rng();
    // Exposed stands break. Only sheltered pockets keep their crowns.
    // Sample the windward slope so even trees on the same contour vary.
    const distance = Math.max(1, Math.hypot(x-WORLD.BLAST_X, z-WORLD.BLAST_Z));
    const ridge = terrainH(x - 48*(x-WORLD.BLAST_X)/distance, z - 48*(z-WORLD.BLAST_Z)/distance) - y;
    // Only deep hollows shield a few stems from the passing front.
    const standing = smoothstep(.69,.85,.67*smoothstep(3,25,ridge)+.15*macroGrove+
      .32*seed+.07*microGap) * smoothstep(650,1160,distance);
    const lee = smoothstep(2,20,ridge);
    const resistance = rng();
    const response = mix(0.97 + 0.03*resistance, 0.13 + 0.34*resistance, standing);
    const hitT = waveArrivalTime(x,z,y+.65*h) + .008 + .056*delay + .125*lee;
    instList.push(x, meshHeight(x,z) - 0.38, z, h, yaw, hitT, seed, response);
  }

  // The road bends into the woods behind the camera of the first shot. The shot
  // with its back to the blast looks there and found an empty slope.
  for (let i = 0; i < 640; i++) {
    const z = 34 + 210*Math.pow(rng(), .8), gap = mix(9.5, -1, smoothstep(74, 112, z));
    const side = rng() < .5 ? -1 : 1, x = roadCenterX(z) + side*(gap + mix(46, 170, smoothstep(80, 230, z))*Math.pow(rng(), 1.2));
    if (noise2(x*.05 + 7, z*.05) < .27 + .3*smoothstep(110, 240, z) || Math.hypot(x - 68, z - 16) < 50) continue;
    const y = terrainH(x, z), h = 8.5 + 11*Math.pow(rng(), .8), seed = rng();
    instList.push(x, meshHeight(x,z) - 0.22, z, h, rng()*Math.PI*2, waveArrivalTime(x, z, y+.65*h) + .02 + .09*rng(), seed, .87 + .13*rng());
  }

  const count = instList.length / 8;
  const vData = new Float32Array(verts);
  const iData = new Uint16Array(inds);
  const instData = new Float32Array(instList);
  // Distant trees extend far beyond the high resolution shadow camera.
  // Red is canopy occlusion, green is the footprint of fallen crowns.
  const footprints = forestFootprints(instData);
  const shadeTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadeTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1536, 1536, 0, gl.RGBA, gl.UNSIGNED_BYTE, footprints);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW);
  const vStride = 9 * 4;
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, vStride, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, vStride, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, vStride, 24);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, vStride, 32);

  const ivbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ivbo);
  gl.bufferData(gl.ARRAY_BUFFER, instData, gl.STATIC_DRAW);
  const iStride = 8 * 4;
  gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, iStride, 0);
  gl.vertexAttribDivisor(4, 1);
  gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, iStride, 16);
  gl.vertexAttribDivisor(5, 1);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, iData, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  return {
    vao, vbo, ivbo, ebo, count, trunkIndices, numIndices: inds.length, instances: instData, shadeTex,
    vramBytes: footprints.byteLength * 4/3 + vData.byteLength + iData.byteLength + instData.byteLength,
  };
}

// =============================================================================
// Match the turn and final lean in FOREST_VS. The volume shader can
// then loft dust from broken stands without filling every meadow.
export function forestFootprints(instances) {
  const pixels = new Uint8Array(1536*1536*4);
  function stamp(x,z,r,channel,value=1) {
    for(let v=Math.max(0,Math.floor(z-r));v<Math.min(1536,z+r);v++) {
      for(let u=Math.max(0,Math.floor(x-r));u<Math.min(1536,x+r);u++) {
        const d2 = ((u+0.5-x)**2+(v+0.5-z)**2)/(r*r);
        if(d2>=1) continue;
        const j=4*(v*1536+u)+channel;
        pixels[j]+=(255-pixels[j])*(1-d2)**2*value;
      }
    }
  }
  for(let i=0;i<instances.length;i+=8) {
    const x=instances[i], z=instances[i+2], h=instances[i+3];
    stamp(x+768,z+864,h*.41,0);
    // Cast a tapered canopy shadow away from the luminous centre.
    // Store it separately so it can fade as the crown breaks.
    const dx=x-WORLD.BLAST_X, dz=z-WORLD.BLAST_Z;
    const span=Math.hypot(dx,dz), length=h*Math.min(2.85,span/241);
    const dirX=dx/Math.max(1,span), dirZ=dz/Math.max(1,span);
    const seed=instances[i+6];
    for(let k=0;k<length;k+=1.02) {
      const along=k/length, wiggle=.34*Math.sin(5.2*k+seed*83);
      const width=(.48+h*(.218-.16*along))*(1.+.16*Math.sin(3.41*k+seed*33));
      stamp(x+768+dirX*k-dirZ*wiggle,z+864+dirZ*k+dirX*wiggle,width,2,.97-.57*along);
    }
    const lean=instances[i+7];
    if(lean<.77) continue;
    const spin=.79*(instances[i+6]-.5);
    const angle=Math.atan2(z-WORLD.BLAST_Z,x-WORLD.BLAST_X)+spin;
    const reach=.65*h*Math.sin(1.558*lean);
    // Resting crowns cast a broken, elongated contact shadow.
    for(let k=0;k<=5;k++) {
      const t=k*.2;
      stamp(x+768+reach*t*Math.cos(angle),z+864+reach*t*Math.sin(angle),
        h*(.127+.22*Math.sin(2.5*t)),1,.31+.34*t);
    }
  }
  return pixels;
}

// 3. HERO FOREGROUND & MIDGROUND BOTANICAL SPRUCES (28 individual trees)
//    Non-synchronous multi-stage physics: wind sway -> crown whip + snow blast ->
//    splintered trunk snap -> gravity fall + ground bounce
// =============================================================================
export function buildHeroTrees() {
  const rng = seededRng(55109);
  // Hand-curated heroic composition matching concepts/a/04-shockwave.jpg sightlines:
  // Frame left edge behind fence/cabin, dense lush conifer grove on right road flank,
  // clear road corridor down to APC + cabin + valley + mountain horizon + Ground Zero!
  const specs = [
    // Right foreground framing sentinel spruces (tall, monumental, snow-draped!)
    // Kept outside Camera 1 lens fall zone so felled trunks land cleanly across the road at z=-18..-28m!
    { x:  9.8, z:  -9.5, h: 19.5, v: 0, roadFall: false, survive: false, dtOff:  0.04 },
    { x: 14.5, z: -15.5, h: 22.8, v: 1, roadFall: false, survive: false, dtOff: -0.05 },
    { x:  9.8, z: -24.5, h: 18.2, v: 2, roadFall: true,  survive: false, dtOff:  0.11 },
    { x: 17.5, z: -26.0, h: 24.0, v: 0, roadFall: false, survive: false, dtOff: -0.08 },
    { x: 12.2, z: -38.0, h: 20.4, v: 1, roadFall: false, survive: false, dtOff:  0.07 },
    { x: 19.2, z: -43.5, h: 23.2, v: 2, roadFall: false, survive: true,  dtOff:  0.02 },
    { x: 13.9, z: -54.7, h: 18.8, v: 0, roadFall: false, survive: false, dtOff: -0.06 },
    { x: 18.8, z: -61.0, h: 21.6, v: 1, roadFall: false, survive: false, dtOff:  0.14 },
    { x: 24.5, z: -18.5, h: 21.0, v: 2, roadFall: false, survive: true,  dtOff:  0.09 },
    { x: 25.0, z: -36.0, h: 22.4, v: 0, roadFall: false, survive: false, dtOff: -0.03 },
    { x: 27.0, z: -55.0, h: 20.0, v: 1, roadFall: false, survive: false, dtOff:  0.05 },
    { x: 14.5, z: -72.0, h: 19.2, v: 2, roadFall: false, survive: false, dtOff: -0.09 },
    { x: 23.5, z: -78.0, h: 22.5, v: 0, roadFall: false, survive: false, dtOff:  0.08 },

    // Left foreground & behind-cabin spruces (never blocking cabin facade!)
    { x: -10.8, z:  -9.0, h: 20.6, v: 1, roadFall: false, survive: false, dtOff: -0.04 },
    { x: -16.5, z: -16.0, h: 23.5, v: 2, roadFall: false, survive: false, dtOff:  0.12 },
    { x: -12.5, z: -22.5, h: 17.8, v: 0, roadFall: false, survive: false, dtOff: -0.07 },
    { x: -25.0, z: -28.0, h: 22.0, v: 1, roadFall: false, survive: true,  dtOff:  0.06 },
    { x: -27.5, z: -41.0, h: 24.2, v: 2, roadFall: false, survive: false, dtOff: -0.02 },
    { x: -24.5, z: -49.5, h: 19.6, v: 0, roadFall: false, survive: false, dtOff:  0.15 },
    { x: -30.0, z: -58.0, h: 22.8, v: 1, roadFall: false, survive: false, dtOff: -0.08 },
    { x: -12.8, z: -67.5, h: 18.5, v: 2, roadFall: false, survive: false, dtOff:  0.03 },
    { x: -22.5, z: -73.0, h: 21.4, v: 0, roadFall: false, survive: false, dtOff: -0.10 },
    { x: -33.5, z: -18.0, h: 21.0, v: 1, roadFall: false, survive: false, dtOff:  0.05 },

    // Mid-corridor flanking pines leading eye down into valley
    { x:  -9.5, z: -84.0, h: 19.0, v: 0, roadFall: false, survive: false, dtOff:  0.06 },
    { x:  12.8, z: -86.0, h: 20.2, v: 1, roadFall: false, survive: false, dtOff: -0.07 },
    { x: -18.5, z: -96.0, h: 21.8, v: 2, roadFall: false, survive: false, dtOff:  0.09 },
    { x:  18.0, z: -98.0, h: 19.5, v: 0, roadFall: false, survive: false, dtOff: -0.04 },
    { x:  -6.5, z: -112.0, h: 18.0, v: 1, roadFall: false, survive: false, dtOff:  0.02 },
  ];

  return specs.map((sp, idx) => {
    const y = terrainH(sp.x, sp.z) - 0.18;
    const yaw = rng() * Math.PI * 2.0;
    const blastDx = sp.x - WORLD.BLAST_X;
    const blastDz = sp.z - WORLD.BLAST_Z;
    const blastAng = Math.atan2(blastDx, blastDz); // direction away from blast (+Z roughly)
    // A sheltered or leaning tree can yaw, but the impulse stays radial.
    const fallYaw = blastAng + (rng()-.5)*.41 - (sp.roadFall ? .17 : 0);
    const arrival = waveArrivalTime(sp.x, sp.z);
    const lee = smoothstep(-39,-30,sp.z)*(1-smoothstep(4,11,Math.abs(sp.x-CABIN_POS.x)));
    const hitT = arrival + (sp.roadFall ? .008 : .022 + .46*(sp.dtOff+.11) + .14*lee);
    return {
      idx,
      x: sp.x, y, z: sp.z,
      height: sp.h,
      scale: sp.h, // spruce_v0/1/2.bin are authored in normalized [0..1] unit height!
      breakH: (sp.v === 0 ? 2 : 3) / 12, // actual split rings of the authored mesh
      variant: sp.v,
      yaw,
      hitT, exposure:1-.53*lee,
      snapDelay: .15 + rng()*.32 + .22*lee + .055*Math.sin(idx*7.),
      fallDuration: .87 + .023*sp.h + rng()*.73 + .33*lee + .21*Math.cos(idx*2.6),
      fallYaw,
      fallDirX: Math.sin(fallYaw),
      fallDirZ: Math.cos(fallYaw),
      survive: sp.survive,
      roadFall: sp.roadFall,
      stiffness: 0.75 + rng() * 0.5,
      phase: rng() * Math.PI * 2.0,
      modelMat: mat4Create(),
    };
  });
}

// Compute analytical continuous multi-stage deformation uniforms for a single hero spruce at time t
export function evalHeroTreeState(tree, t) {
  const dt = t - tree.hitT;
  // Gentle winter wind sway in Phase 1-3
  const windPhase = t * (1.25 + tree.stiffness * 0.35) + tree.phase;
  const calmSway = (Math.sin(windPhase) * 0.018 + Math.sin(windPhase * 2.3) * 0.007) * (1.0 - smoothstep(-0.08, 0.2, dt));

  // Twigs move first. Maximum trunk strain lags the loose tips, then
  // relaxes as the crown tears away. All clocks are local and reversible.
  const rel = dt - tree.snapDelay;
  const u = clamp(rel / tree.fallDuration, 0, 1);
  const landed = Math.max(0, rel - tree.fallDuration);
  const release = tree.survive ? 0 : smoothstep(0, 0.61, u);
  const gust = smoothstep(0, .07+.066/tree.stiffness, dt)*tree.exposure;
  const whipAmt = gust * Math.exp(-Math.max(0, dt-0.18)*2.3);
  const load = smoothstep(0, tree.snapDelay+0.035, dt);
  const recoil = Math.max(0,rel);
  const wave = Math.sin(recoil*(10+tree.stiffness*4))*Math.exp(-recoil*3.4);
  // High stiffness below the first whorls. Keep the centre of mass
  // on one accelerating arc as the stored bend unloads at the break.
  const peak = .255 + .12/tree.stiffness + .063*Math.sin(tree.phase);
  const lag = 0.295*Math.sin(Math.PI*u**1.55)/tree.stiffness;
  const curvature = tree.survive
    ? load * (0.13 + 0.58*Math.exp(-recoil*2.7) + 0.26*wave)
    : peak*load*(1-release) - lag + 0.046*wave*(1-u);
  const strike = tree.survive ? 0 : Math.sin(Math.max(0,landed-0.012)*(13+2*tree.stiffness))*Math.exp(-landed*4.4);
  const arc = tree.survive ? 0 : Math.sin(Math.PI*u);
  const trailing = Math.sin(dt*17 + tree.phase)*Math.sin(dt*7.1)*whipAmt;
  const branchKick = whipAmt + .58*trailing + 0.42*wave + 0.86*strike - 0.32*arc;
  const gustLoss = smoothstep(.018, .22+.18/tree.exposure, dt);
  const snowStrip = tree.survive ? gustLoss : 0.31*gustLoss +
    0.48*smoothstep(.0,.48,u) + 0.21*smoothstep(0.88,1.04,rel/tree.fallDuration);
  const snapped = !tree.survive && rel > 0;
  const shear = snapped ? smoothstep(0,0.27,u) : 0;
  const crush = snapped ? smoothstep(0.78,1,u)*(1-0.24*strike) : 0;
  const rebound = Math.abs(Math.sin(landed*(10+2*tree.stiffness))) * Math.exp(-landed*5.2);
  // Compensate for the relaxing arc at the hinge. Otherwise the top
  // would reverse direction halfway through a fall, then catch up.
  const roll = (1.522-0.5*peak)*u*(0.50+0.50*u) + 0.5*(peak*release+lag);
  const fallAngle = snapped ? roll - rebound*0.069 : 0;
  return {calmSway, whipAmt, snowStrip, fallAngle, snapped: Number(snapped),
    curvature, branchKick, shear, crush, progress:tree.survive ? 0 : u};
}

// Shaft centreline and tangent shared by released wood, powder and audio.
// Match the hinge in MESH_DEFORM_GLSL before high-frequency twig flutter.
export function branchPoint(tree, h, local, t) {
  const {fallAngle,curvature,shear,branchKick} = evalHeroTreeState(tree,t);
  const f = tree.fallDirX, g = tree.fallDirZ, size = tree.height;
  const stem = Math.max(0,h-tree.breakH), s = stem/(1-tree.breakH);
  const bend = curvature*s*s, tilt = fallAngle+bend/3;
  const chord = stem*(1-bend*bend*2/45);
  const drop = smoothstep(.69,1.51,fallAngle);
  const c = Math.cos(tree.yaw), a = Math.sin(tree.yaw);
  const x = c*local[0]+a*local[2], z = c*local[2]-a*local[0];
  const along = x*f+z*g, dy = local[1]-h;
  const ca = Math.cos(fallAngle+bend), sa = Math.sin(fallAngle+bend);
  const lateral = .026*Math.sin(tree.phase*3)*shear+.036*s*s*branchKick*Math.sin(tree.phase);
  const forward = chord*Math.sin(tilt)+shear*.052+along*(ca-1)+dy*sa;
  const wx = tree.x+size*(x+f*forward-g*lateral);
  const wz = tree.z+size*(z+g*forward+f*lateral);
  const slope = (terrainH(wx,wz)-terrainH(tree.x,tree.z))*smoothstep(.38,1.48,fallAngle);
  const y = mix(tree.breakH,.032,drop)+chord*Math.cos(tilt)-.023*shear*(1-drop);
  return [wx,tree.y+size*(y+dy*ca-along*sa)+slope,wz];
}

export function treeContactTime(tree,fraction) {
  return tree.hitT+tree.snapDelay+tree.fallDuration*(0.89+0.11*fraction);
}

// =============================================================================
// 4. ROADSIDE UTILITY POLES + LIVE PHYSICAL CATENARY SNAPPING POWER WIRES
// =============================================================================
export function wireBreak(a,b,span,line) {
  return .5*(a.hitT+b.hitT)+.11+line*.055+(span%2)*.04;
}

// Two independent free ends start at the same sagged point. A travelling
// kink reaches the insulator after the cut. The loose tip then strikes snow.
export function wirePoint(a,b,u,s,w,t,hit,age,far) {
  const phase=s*1.3+w*.9;
  const sag=4*u*(1-u);
  const impulse=(t-hit)+.06;
  const gust=smoothstep(0,.16,impulse)*Math.exp(-Math.max(0,impulse-.19)*2.1);
  const x=mix(a[0],b[0],u)+sag*(.14*Math.sin(t*2.1+phase)+.85*gust*Math.sin(impulse*28+u*5));
  const y=mix(a[1],b[1],u)-sag*(1.15+.18*Math.sin(t*1.4+s));
  const z=mix(a[2],b[2],u)+sag*smoothstep(0,.25,impulse)*1.8;
  if(age<=0) return [x,y,z];
  const anchor=far?b:a;
  const f=2*(far?1-u:u);
  const dt=Math.max(0,age-.093*(1-f));
  const run=Math.hypot(a[0]-b[0],a[2]-b[2])*.5*f;
  // Release of tension drives a curl down each loose tip.
  const recoil = f*f*f*(1.-Math.exp(-dt*12))*Math.exp(-dt*1.65);
  const droop=4.905*dt*dt+3.1*recoil;
  const turn=Math.min(1.0,droop/Math.max(.15,run));
  const swing=Math.sin(dt*3.1+phase)*Math.exp(-dt*.77)*f;
  const arc=Math.sin(dt*8.6+phase+4.4*f)*Math.exp(-dt*1.6)*f;
  const kick=smoothstep(0,.094,dt);
  const lash=kick*f*Math.sin(10*f-17*dt+phase)*Math.exp(-1.85*dt);
  const slide=smoothstep(.16,1.18,dt);
  const side=(w-1)*1.04+Math.sin(phase*5.7+f*2.8);
  const px=mix(x,anchor[0]+f*side,slide)+kick*(1.7*arc+1.35*swing)+recoil*Math.cos(phase)*1.6+lash*.78;
  const pz=mix(z,anchor[2]+f*(far?4.7:-3.8),slide)+kick*(2.9*swing+arc);
  const bottom=terrainH(px,pz)+.036;
  const bounce=Math.max(0,age-1.22)*6.7;
  const py=mix(y,anchor[1]-run,turn)+kick*arc*.98+lash*1.22;
  return [px,Math.max(bottom+Math.abs(Math.sin(bounce))*Math.exp(-bounce*.65)*.63*f,py),pz];
}

export function buildPolesAndWires(gl, poleInsulators) {
  const poleZs = [-5.5, -31.5, -60.5, -92.5, -126.0, -162.0];
  const poles = poleZs.map((z, idx) => {
    const x = roadCenterX(z) + 5.75;
    const y = terrainH(x, z) - 0.12;
    const tang = roadTangent(z);
    const yaw = Math.atan2(tang[0], tang[1]);
    const hitT = waveArrivalTime(x, z) + (idx % 2 === 0 ? 0.015 : 0.05);
    return { idx, x, y, z, yaw, hitT, maxLean: idx === 1 ? 0.42 : (0.16 + (idx % 3) * 0.08), mat: mat4Create() };
  });

  // Duplicate the cut point so both severed halves retain a full tip.
  const SEGS = 32;
  const numSpans = poles.length - 1;
  const numWires = numSpans * 3;
  const maxVerts = numWires * SEGS * 6;
  const vBuf = new Float32Array(maxVerts * 12);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vBuf.byteLength, gl.DYNAMIC_DRAW);
  const stride = 12 * 4;
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32);
  gl.bindVertexArray(null);

  const insLocal = poleInsulators || [[-0.98, 9.1, 0], [0.0, 9.1, 0], [0.98, 9.1, 0]];

  function updatePoleMats(t) {
    for (const p of poles) {
      const dt = t - p.hitT;
      const lean = smoothstep(0.0, 0.72, dt) * p.maxLean +
                   Math.sin(Math.max(0, dt) * 11.0) * Math.exp(-Math.max(0, dt) * 2.6) * 0.08 * smoothstep(0, 0.08, dt);
      // Road tangent points -Z (yaw ~ PI), so -lean tilts pole cleanly forward (+Z away from blast!)
      mat4FromTRS(p.mat, p.x, p.y, p.z, p.yaw, -lean, 0.0);
    }
  }

  function poleAnchorWorld(pole, insIdx) {
    // Transform insulator point by EXACT pole.mat so wires stay 0.000mm welded to ceramic insulators!
    const [lx, ly, lz] = insLocal[insIdx];
    const m = pole.mat;
    return [
      m[0] * lx + m[4] * ly + m[8]  * lz + m[12],
      m[1] * lx + m[5] * ly + m[9]  * lz + m[13],
      m[2] * lx + m[6] * ly + m[10] * lz + m[14],
    ];
  }

  function updateWires(t, camPos) {
    updatePoleMats(t);
    let ptr = 0;
    const sparks = []; // active electrical arc points when wires snap!

    for (let s = 0; s < numSpans; s++) {
      const pA = poles[s];
      const pB = poles[s + 1];
      const midHit = 0.5 * (pA.hitT + pB.hitT);

      for (let w = 0; w < 3; w++) {
        const a = poleAnchorWorld(pA, w);
        const b = poleAnchorWorld(pB, w);
        const snapT = wireBreak(pA,pB,s,w);
        const snapped = t > snapT;
        const dtSnap = Math.max(0.0, t - snapT);

        // Emit bright crackling spark position right when wire breaks!
        if (snapped && dtSnap < 0.75) {
          const sx = mix(a[0], b[0], 0.48);
          const sy = mix(a[1], b[1], 0.48) - 1.1;
          const sz = mix(a[2], b[2], 0.48);
          sparks.push({ pos: [sx, sy, sz], intensity: (1.0 - dtSnap / 0.75) * (0.5 + 0.5 * Math.sin(t * 78.0 + w * 5.0)) });
        }

        const pts = [];
        for (let i=0;i<=SEGS;i++) {
          pts.push(wirePoint(a,b,i/SEGS,s,w,t,midHit,snapped ? dtSnap : 0,i>=SEGS/2));
        }
        const looseEnd = snapped ? wirePoint(a,b,.5,s,w,t,midHit,dtSnap,false) : null;
        // Share ribbon edges through each knot except at a torn span.
        let prior=null;
        const halfThick = .026;
        for (let i=0;i<SEGS;i++) {
          const p0=pts[i], p1=looseEnd && i===SEGS/2-1 ? looseEnd : pts[i+1];
          const tx = p1[0] - p0[0], ty = p1[1] - p0[1], tz = p1[2] - p0[2];
          const vx = camPos[0] - p0[0], vy = camPos[1] - p0[1], vz = camPos[2] - p0[2];
          // Side = normalize(cross(tangent, viewDir))
          let sx = ty * vz - tz * vy;
          let sy = tz * vx - tx * vz;
          let sz = tx * vy - ty * vx;
          const sl = Math.hypot(sx, sy, sz) || 1.0;
          sx = (sx / sl) * halfThick;
          sy = (sy / sl) * halfThick;
          sz = (sz / sl) * halfThick;
          const end=[sx,sy,sz];
          if(prior && !(looseEnd && i===SEGS/2)) [sx,sy,sz]=prior;
          prior=end;

          const q = [
            [p0[0] - sx, p0[1] - sy, p0[2] - sz, 0, 0],
            [p0[0] + sx, p0[1] + sy, p0[2] + sz, 1, 0],
            [p1[0] + end[0], p1[1] + end[1], p1[2] + end[2], 1, 1],
            [p0[0] - sx, p0[1] - sy, p0[2] - sz, 0, 0],
            [p1[0] + end[0], p1[1] + end[1], p1[2] + end[2], 1, 1],
            [p1[0] - end[0], p1[1] - end[1], p1[2] - end[2], 0, 1],
          ];
          for (const v of q) {
            vBuf[ptr++] = v[0]; vBuf[ptr++] = v[1]; vBuf[ptr++] = v[2];
            vBuf[ptr++] = 0.0;  vBuf[ptr++] = 1.0;  vBuf[ptr++] = 0.0;
            vBuf[ptr++] = v[3]; vBuf[ptr++] = v[4];
            vBuf[ptr++] = 19.0; vBuf[ptr++] = 0.0; vBuf[ptr++] = 1.0; vBuf[ptr++] = 0.0; // Insulated span
          }
        }
      }
    }

    const vertCount = ptr / 12;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vBuf.subarray(0, ptr));
    return { vertCount, sparks };
  }

  return {
    poles, vao, vbo,
    vramBytes: vBuf.byteLength,
    updateWires,
  };
}

// =============================================================================
// 5. BTR-80 8-WHEELED APC KINEMATICS WITH EXACT 8-WHEEL TERRAIN SUPPORT &
//    INDEPENDENT TORSION-BAR SUSPENSION (ZERO FLOATING WHEELS AT ANY TIME!)
// =============================================================================
export const APC_WHEEL_LOCAL = [-2.18, -0.76, 0.77, 2.26].flatMap(
  z => [[-1.14, 0.603, z], [1.14, 0.603, z]]
);

export function getApcState(t) {
  // Aligns EXACTLY to Bullet ApcCrate start position at t=7.95s: z=-39.5, x=roadCenterX(-39.5)+1.15!
  const hitT = apcContact;
  const speed = 2.85;
  const driveT = Math.min(t, hitT);
  const hitZ = -39.5;

  let z = hitZ + (hitT - driveT) * speed;
  let x = roadCenterX(z) + 1.15;
  const tang = roadTangent(z);
  let yaw = Math.atan2(-tang[0], -tang[1]);
  let wheelAngle = -driveT * speed / 0.61;
  let leftHeadlight = 1.0;
  let rightHeadlight = 1.0;

  let shockRoll = 0.0;
  let shockPitch = 0.0;
  let skidProgress = 0.0;

  // Phase 4 Shockwave impact at t = 7.95s: violent suspension jolt -> icy skid sideways onto snowbank!
  const dt = t - hitT;
  if (dt > 0.0) {
    const skid = smoothstep(0.0, 1.85, dt);
    skidProgress = 1.0 - Math.pow(1.0 - skid, 2.2);
    x += skidProgress * 3.15;
    z += skidProgress * 4.40;
    yaw += skidProgress * 0.56;
    wheelAngle += skidProgress * 2.8;

    // Violent transient shockwave rock that decays cleanly onto grounded terrain plane!
    shockRoll = Math.sin(dt * 7.2) * Math.exp(-dt * 1.9) * 0.26 * smoothstep(0.0, 0.07, dt);
    shockPitch = -Math.sin(dt * 8.8) * Math.exp(-dt * 2.1) * 0.11 * smoothstep(0.0, 0.06, dt);

    leftHeadlight = 1.0 - smoothstep(0.155, 0.212, dt);
    const flick = Math.sin(t * 23.0) * Math.sin(t * 7.3 + 1.1);
    rightHeadlight = mix(1.0, 0.08 + 0.7 * smoothstep(-0.55,-0.16,flick), smoothstep(0.24,0.31,dt));
    rightHeadlight *= 1-smoothstep(16.6,19.5,t);
  }

  // Fit exact ground plane under ALL 8 tire contact patches!
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const wheelGround = new Float32Array(8);
  let sumY = 0, sumFrontY = 0, sumRearY = 0, sumLeftY = 0, sumRightY = 0;
  for (let i = 0; i < 8; i++) {
    const [lx, , lz] = APC_WHEEL_LOCAL[i];
    const wx = x + lx * cy + lz * sy;
    const wz = z - lx * sy + lz * cy;
    const gh = terrainH(wx, wz);
    wheelGround[i] = gh;
    sumY += gh;
    if (lz < 0) sumFrontY += gh; else sumRearY += gh;
    if (lx < 0) sumLeftY += gh; else sumRightY += gh;
  }
  const avgGroundY = sumY / 8.0;
  // Exact terrain pitch (front -Z higher -> +pitch) and terrain roll (right +X higher -> +roll)!
  const groundPitch = Math.atan2((sumFrontY - sumRearY) * 0.25, 2.985);
  const groundRoll  = Math.atan2((sumRightY - sumLeftY) * 0.25, 2.28);
  const driveBounce = dt <= 0 ? (Math.sin(t * 14.5) * 0.012 + Math.sin(t * 9.2) * 0.008) : 0.0;

  // Hull sits slightly pressed (-0.03m snow impression) on fitted 8-wheel terrain plane + damped shock rock!
  const pitch = groundPitch + shockPitch;
  const roll  = groundRoll + shockRoll;
  const y = avgGroundY - 0.025 + driveBounce;

  const hullMat = mat4Create();
  mat4FromTRS(hullMat, x, y, z, yaw, pitch, roll);

  // Compute independent torsion-bar suspension vertical travel uWheelDrop[8] so EVERY tire's lowest point
  // rests solidly in the snow (-0.01..-0.03m snow sink, ZERO floating gaps!) even on sloped snowbanks!
  const wheelDrops = new Float32Array(8);
  const tireRadius = 0.61;
  for (let i = 0; i < 8; i++) {
    const [lx, ly, lz] = APC_WHEEL_LOCAL[i];
    // World Y of un-dropped axle center from hullMat
    const axleWorldY = hullMat[1] * lx + hullMat[5] * ly + hullMat[9] * lz + hullMat[13];
    const targetAxleY = wheelGround[i] + tireRadius - 0.022;
    const neededDrop = targetAxleY - axleWorldY;
    // Realistic BTR-80 torsion-bar suspension travel (+/- 0.34m) keeps all 8 tires firmly planted on terrain!
    wheelDrops[i] = clamp(neededDrop, -0.34, 0.34);
  }

  return {
    pos: [x, y, z],
    yaw, pitch, roll,
    wheelAngle,
    wheelDrops,
    hullMat,
    leftHeadlight,
    rightHeadlight,
    forward: [-Math.sin(yaw), Math.sin(pitch), -Math.cos(yaw)],
    hitT,
    skidProgress,
  };
}

// =============================================================================
// 6. ROADSIDE WINTER SHRUBS (24 bare twig clusters along road snowbanks)
// =============================================================================
export function buildShrubs() {
  const rng = seededRng(77312);
  const shrubs = [];
  for (let i = 0; i < 24; i++) {
    const z = -6.0 - i * 4.6 - rng() * 2.0;
    const side = (i % 2 === 0 ? -1 : 1);
    const x = roadCenterX(z) + side * (5.2 + rng() * 2.8);
    if (Math.hypot(x - CABIN_POS.x, z - CABIN_POS.z) < 6.5) continue;
    const y = terrainH(x, z) - 0.08;
    const sc = 0.75 + rng() * 0.85;
    const yaw = rng() * Math.PI * 2.0;
    const hitT = waveArrivalTime(x, z) + rng() * .08;
    shrubs.push({ x, y, z, sc, yaw, hitT, phase: rng() * 6.28, mat: mat4Create() });
  }
  return shrubs;
}

// =============================================================================
// 7. 60 Hz BULLET RIGID-BODY TRAJECTORY EVALUATOR (with smooth quatSlerp for 0.25x!)
// =============================================================================
export class BulletPoseSampler {
  constructor(bullet, apcCratePartIds = [135, 136]) {
    this.bullet = bullet;
    this.apcCratePartIds = new Set(apcCratePartIds);
    this.matrices = [];
    for (let i = 0; i < bullet.numParts; i++) this.matrices.push(mat4Create());
    this._q = new Float32Array(4);
  }

  update(t, apcState) {
    const b = this.bullet;
    const fFloat = clamp((t - b.tStart) * b.fps, 0.0, b.numFrames - 1.0001);
    const f0 = Math.floor(fFloat);
    const f1 = Math.min(b.numFrames - 1, f0 + 1);
    const frac = fFloat - f0;
    const stride = b.numParts * 7;
    const off0 = f0 * stride;
    const off1 = f1 * stride;
    const d = b.data;

    // Before t=7.95s, the two stowage crates ride along cleanly on top of the moving BTR-80 APC!
    const apcHitZ = -39.5;
    const apcHitX = roadCenterX(apcHitZ) + 1.15;
    const apcHitY = terrainH(apcHitX, apcHitZ);

    for (let p = 0; p < b.numParts; p++) {
      const i0 = off0 + p * 7;
      const i1 = off1 + p * 7;
      let px = mix(d[i0], d[i1], frac);
      let py = mix(d[i0 + 1], d[i1 + 1], frac);
      let pz = mix(d[i0 + 2], d[i1 + 2], frac);
      quatSlerpInto(
        this._q,
        d[i0 + 3], d[i0 + 4], d[i0 + 5], d[i0 + 6],
        d[i1 + 3], d[i1 + 4], d[i1 + 5], d[i1 + 6],
        frac
      );

      if (this.apcCratePartIds.has(p) && t < apcState.hitT) {
        px += apcState.pos[0] - apcHitX;
        py += apcState.pos[1] - apcHitY;
        pz += apcState.pos[2] - apcHitZ;
      }

      mat4FromQuatPos(this.matrices[p], this._q[0], this._q[1], this._q[2], this._q[3], px, py, pz);
    }
  }
}

// =============================================================================
// 8. UNIFIED 5-PHASE LIGHTING, SECOND SUN, CLOUD SHADOW & AUTO-EXPOSURE STATE
// =============================================================================
export function getWorldState(t) {
  const dt = t - WORLD.DET_TIME; // detonation starts at t = 2.80s
  const blastY = terrainH(WORLD.BLAST_X, WORLD.BLAST_Z);

  // The cut compresses the change from white glare to a shaded crown.
  // Keep the lens, light on the snow and glow inside the plume on separate
  // envelopes. Evaluating by scene time keeps a backward seek identical.
  const flash1 = smoothstep(0, 0.038, dt) * Math.exp(-Math.max(0, dt - 0.136) * 7.8);
  const flash2 = smoothstep(0.095, 0.415, dt) * Math.exp(-Math.max(0, dt - 0.55) * 0.85);
  const fireballGlow = smoothstep(0.09, 0.57, dt) *
    (1 - 0.68 * smoothstep(1.6, 6.8, dt)) * (1 - smoothstep(6.8, 12.6, dt));
  const whiteCore = smoothstep(0.0, 0.10, dt) * (1 - smoothstep(0.95, 4.65, dt));
  const underglow = smoothstep(0.62, 2.8, dt) * (1 - smoothstep(3.24, 7.59, dt));

  // Rising fireball / mushroom incandescent core altitude
  const riseU = clamp(plumeAge(dt) / 13.7, 0.0, 1.0);
  const fireballHeight = 28.0 + 305.0 * Math.pow(riseU, 0.72);
  const blastCenter = [WORLD.BLAST_X, blastY + fireballHeight, WORLD.BLAST_Z];

  const waveRadius = waveRadiusAt(t);

  // Dominant directional light (smoothly pivots from calm polar twilight moon to blazing Second Sun!)
  const moonDir = vec3Normalize([-0.58, 0.63, -0.43]);
  const blastDir = vec3Normalize([
    blastCenter[0] - (-4.0),
    Math.max(38.0, blastCenter[1] - 20.0),
    blastCenter[2] - (-28.0),
  ]);
  const blastLightStrength = flash1 * 37.0 + flash2 * 33.0 + fireballGlow * 5.8;
  const sunBlend = smoothstep(0.15, 0.96, blastLightStrength);

  const keyDir = vec3Normalize([
    mix(moonDir[0], blastDir[0], sunBlend),
    mix(moonDir[1], blastDir[1], sunBlend),
    mix(moonDir[2], blastDir[2], sunBlend),
  ]);

  // A larger luminous surface softens the transition over a crest.
  const disc = [sunBlend, 4 + 39*smoothstep(.04,2.7,dt) + 32*smoothstep(2.7,7.2,dt)];

  const colMoon = [1.10, 1.36, 1.75];
  const colFlash1 = [.985, 1.0, 1.035];
  const colFlash2 = [1.0, 0.89, 0.72];
  const colMagma = [1.0, 0.43, 0.155];

  const cBlast = [
    mix(mix(colMagma[0], colFlash2[0], clamp(flash2 * 1.4, 0, 1)), colFlash1[0], clamp(flash1, 0, 1)),
    mix(mix(colMagma[1], colFlash2[1], clamp(flash2 * 1.4, 0, 1)), colFlash1[1], clamp(flash1, 0, 1)),
    mix(mix(colMagma[2], colFlash2[2], clamp(flash2 * 1.4, 0, 1)), colFlash1[2], clamp(flash1, 0, 1)),
  ];

  const keyColor = [
    mix(colMoon[0] * 1.15, cBlast[0] * (1.1 + blastLightStrength * 0.92), sunBlend),
    mix(colMoon[1] * 1.15, cBlast[1] * (1.1 + blastLightStrength * 0.92), sunBlend),
    mix(colMoon[2] * 1.15, cBlast[2] * (1.1 + blastLightStrength * 0.92), sunBlend),
  ];

  // Sweeping mushroom cap shadow darkening the snowy valley in Phase 5 (concepts/c/05-mushroom.jpg!)
  const cloudShadow = smoothstep(7.8, 13.5, t) * 0.62;

  // Deep brooding polar blue-hour ambient (concepts/c/05-mushroom.jpg contrast!) -> golden flash bounce -> dark smoky twilight
  const cloudBounce = clamp(flash1 * 1.52 + flash2 * 1.76 + fireballGlow * 0.38, 0.0, 2.4);
  const skylight = 1.0 - smoothstep(0.0, 0.65, dt);
  const ambientSky = [
    (0.12 + 0.17 * skylight + cloudBounce * 0.30) * (1.0 - cloudShadow * 0.45),
    (0.173 + 0.19 * skylight + cloudBounce * 0.19) * (1.0 - cloudShadow * 0.50),
    (0.25 + 0.21 * skylight + cloudBounce * 0.08) * (1.0 - cloudShadow * 0.35),
  ];
  const ambientGround = [
    (0.022 + cloudBounce * 0.14) * (1.0 - cloudShadow * 0.55),
    (0.036 + cloudBounce * 0.09) * (1.0 - cloudShadow * 0.58),
    (0.072 + cloudBounce * 0.045) * (1.0 - cloudShadow * 0.42),
  ];

  // Let the horizon come back through the bloom while the valley stays dim.
  const irisSignal = smoothstep(0.145, 0.54, dt) *
    (1.36 * Math.exp(-Math.max(0, dt - 0.43) * 0.98) +
     0.68 * (1 - smoothstep(1.1, 6.25, dt)) + 0.225);
  const exposure = 1.55 / (1.0 + irisSignal * 1.45);

  // The impact chapter starts on the first cabin contact.
  const phaseLabel =
    t < 2.8 ? "Phase 1 — Calm" :
    t < 4.2 ? "Phase 2 — Flash" :
    t < cabinImpact ? "Phase 3 — Approach" :
    t < 11.8 ? "Phase 4 — Impact" :
    "Phase 5 — Aftermath";

  return {
    t, dt,
    blastY,
    blastCenter,
    fireballHeight,
    waveRadius, powderRadius:powderRadiusAt(t),
    flash1,
    flash2,
    fireballGlow,
    whiteCore,
    underglow,
    blastLightStrength, disc,
    cloudShadow,
    keyDir,
    keyColor,
    ambientSky,
    ambientGround,
    exposure,
    phaseLabel,
  };
}
