// Evolution of Metaballs & Implicit Surfaces — CPU simulation & geometry generators:
//  - 10 buoyant convection blobs inside a borosilicate lava-lamp chamber (with live drag attractor & swirl)
//  - Watertight 3D cube-lattice isosurface extractor (Kuhn 6-tetrahedra marching tetrahedra) emitting BOTH flat
//    face normals AND exact analytic field gradients -∇F/||∇F|| on the same coarse polygon mesh
//  - Live 112x128 2D lookup-table field accumulator for the period 1995-97 Demoscene trick

export const BLOB_COUNT = 10;
export const CHAMBER_R = 0.96;
export const CHAMBER_Y0 = -1.10;
export const CHAMBER_Y1 = 1.24;

// Stride for extracted isosurface mesh:
// pos(3) + flatNorm(3) + smoothNorm(3) + bary(3) = 12 floats = 48 bytes/vertex
export const MC_STRIDE_FLOATS = 12;
export const MC_STRIDE_BYTES = MC_STRIDE_FLOATS * 4;

// 2D Demoscene lookup-table resolution
export const DEMO_W = 112;
export const DEMO_H = 128;

// Deterministic seed helper
function fract(x) { return x - Math.floor(x); }
function hash1(n) { return fract(Math.sin(n * 127.1 + 311.7) * 43758.5453); }

// Wyvill & McPheeters (1986) compact cubic polynomial kernel: f(r) = (1 - r^2/R^2)^3 for r < R, 0 outside
function wyvillKernel(d2, R2) {
  if (d2 >= R2) return 0.0;
  const u = 1.0 - d2 / R2;
  return u * u * u;
}

// 6 Kuhn tetrahedra partitioning a unit cube [0..7] along main diagonal (0 -> 6),
// guaranteeing shared faces split identically across neighboring cubes (100% watertight, zero holes).
// Cube corner bit convention:
//   0:(0,0,0)  1:(1,0,0)  2:(1,1,0)  3:(0,1,0)
//   4:(0,0,1)  5:(1,0,1)  6:(1,1,1)  7:(0,1,1)
const CUBE_TETS = [
  [0, 5, 1, 6],
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
];

const CORNER_OFF = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];

export function createMetaballSim() {
  const blobs = [];
  // Spread initial positions vertically & radially so distinct droplets + stretching liquid bridges appear immediately!
  const INIT_LAYOUT = [
    [-0.22, -0.76,  0.12, 0.28, 0.94],
    [ 0.16, -0.52,  0.08, 0.25, 0.88],
    [ 0.36, -0.10, -0.18, 0.26, 0.64],
    [ 0.06,  0.14,  0.20, 0.27, 0.56],
    [-0.34,  0.36, -0.12, 0.25, 0.38],
    [ 0.24,  0.66, -0.06, 0.27, 0.18],
    [-0.16,  0.90,  0.14, 0.23, 0.10],
    [-0.48, -0.26, -0.22, 0.22, 0.74],
    [ 0.46,  0.34,  0.22, 0.21, 0.32],
    [-0.08, -0.30, -0.36, 0.22, 0.78],
  ];
  for (let i = 0; i < BLOB_COUNT; i++) {
    const [ix, iy, iz, size, temp] = INIT_LAYOUT[i];
    blobs.push({
      x: ix,
      y: iy,
      z: iz,
      vx: (hash1(i * 7.3) - 0.5) * 0.26,
      vy: (temp - 0.5) * 0.35,
      vz: (hash1(i * 17.9) - 0.5) * 0.26,
      r: size,          // visual core radius
      R: size * 1.56,   // finite Wyvill influence radius (matches 1982 Blinn d_surface ≈ 0.67r)
      temp,
      phase: i * 1.17 + 0.4,
    });
  }

  // Interactive user attractor (drag inside chamber to stretch/pull liquid bridges)
  const attractor = { active: false, x: 0, y: 0.1, z: 0, strength: 0 };
  let swirlEnergy = 0;
  let simTime = 0;

  const posBuf = new Float32Array(BLOB_COUNT * 4);
  const velBuf = new Float32Array(BLOB_COUNT * 4);

  // Reusable 3D grid buffers for live Marching Cubes / Cube-Tet extraction
  const NX = 22, NY = 28, NZ = 22;
  const MIN_X = -1.04, MAX_X = 1.04;
  const MIN_Y = -1.14, MAX_Y = 1.28;
  const MIN_Z = -1.04, MAX_Z = 1.04;
  const DX = (MAX_X - MIN_X) / (NX - 1);
  const DY = (MAX_Y - MIN_Y) / (NY - 1);
  const DZ = (MAX_Z - MIN_Z) / (NZ - 1);

  const gridF = new Float32Array(NX * NY * NZ);
  const MAX_MC_VERTS = 42000;
  const mcVerts = new Float32Array(MAX_MC_VERTS * MC_STRIDE_FLOATS);
  let lastMcTime = -999;
  let lastMcCount = 0;

  // 2D Demoscene lookup-table field (1995-97 style: precomputed radial falloff LUT + integer summation)
  const LUT_R = 64;
  const demoLut = new Uint16Array(LUT_R * LUT_R);
  for (let dy = 0; dy < LUT_R; dy++) {
    for (let dx = 0; dx < LUT_R; dx++) {
      const d2 = dx * dx + dy * dy;
      const r2 = (LUT_R - 1) * (LUT_R - 1);
      if (d2 < r2) {
        const u = 1.0 - d2 / r2;
        demoLut[dy * LUT_R + dx] = Math.round(u * u * u * 1850);
      }
    }
  }
  const demoField = new Uint16Array(DEMO_W * DEMO_H);
  const demoTex = new Uint8Array(DEMO_W * DEMO_H * 4);

  function reset() {
    simTime = 0;
    swirlEnergy = 0;
    attractor.active = false;
    attractor.strength = 0;
    for (let i = 0; i < BLOB_COUNT; i++) {
      const [ix, iy, iz, , temp] = INIT_LAYOUT[i];
      blobs[i].x = ix;
      blobs[i].y = iy;
      blobs[i].z = iz;
      blobs[i].vx = (hash1(i * 7.3) - 0.5) * 0.26;
      blobs[i].vy = (temp - 0.5) * 0.35;
      blobs[i].vz = (hash1(i * 17.9) - 0.5) * 0.26;
      blobs[i].temp = temp;
    }
    lastMcTime = -999;
  }

  function triggerPulse(wx, wy, wz) {
    swirlEnergy = 1.0;
    for (let i = 0; i < BLOB_COUNT; i++) {
      const b = blobs[i];
      const dx = b.x - wx, dy = b.y - wy, dz = b.z - wz;
      const d = Math.hypot(dx, dy, dz) + 0.12;
      const push = 0.72 / (d * d + 0.25);
      // Tangential swirl + gentle outward splash
      b.vx += (-dz * 0.55 + dx * 0.35) * push * 0.55;
      b.vy += (0.45 + dy * 0.25) * push * 0.45;
      b.vz += (dx * 0.55 + dz * 0.35) * push * 0.55;
      b.temp = Math.min(1.0, b.temp + 0.22);
    }
  }

  function setAttractor(active, x, y, z) {
    attractor.active = active;
    if (active) {
      attractor.x = Math.max(-CHAMBER_R * 0.72, Math.min(CHAMBER_R * 0.72, x));
      attractor.y = Math.max(CHAMBER_Y0 + 0.18, Math.min(CHAMBER_Y1 - 0.18, y));
      attractor.z = Math.max(-CHAMBER_R * 0.72, Math.min(CHAMBER_R * 0.72, z));
    }
  }

  function step(dt) {
    const h = Math.min(dt, 0.04);
    simTime += h;
    swirlEnergy = Math.max(0, swirlEnergy - h * 0.65);
    attractor.strength += ((attractor.active ? 1.0 : 0.0) - attractor.strength) * Math.min(1.0, h * 10.0);

    // Pairwise soft cohesion (surface tension) + core repulsion so blobs constantly merge & split
    for (let i = 0; i < BLOB_COUNT; i++) {
      const a = blobs[i];
      for (let j = i + 1; j < BLOB_COUNT; j++) {
        const b = blobs[j];
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const d2 = dx * dx + dy * dy + dz * dz + 1e-4;
        const d = Math.sqrt(d2);
        const minSep = (a.r + b.r) * 1.38;
        const attRange = (a.r + b.r) * 2.45;
        let f = 0;
        if (d < minSep) {
          // Elastic core spacing keeps distinct droplets & dramatic thin liquid necks visible!
          f = -2.45 * (minSep - d) / minSep;
        } else if (d < attRange) {
          const u = (d - minSep) / (attRange - minSep);
          f = 0.10 * Math.sin(u * Math.PI);
        }
        const fx = (dx / d) * f * h;
        const fy = (dy / d) * f * h;
        const fz = (dz / d) * f * h;
        a.vx += fx; a.vy += fy; a.vz += fz;
        b.vx -= fx; b.vy -= fy; b.vz -= fz;
      }
    }

    for (let i = 0; i < BLOB_COUNT; i++) {
      const b = blobs[i];
      // Thermal convection: warm near base -> rise, cool near cap -> sink
      const yNorm = (b.y - CHAMBER_Y0) / (CHAMBER_Y1 - CHAMBER_Y0);
      if (yNorm < 0.22) b.temp = Math.min(1.0, b.temp + h * 0.42);
      else if (yNorm > 0.78) b.temp = Math.max(0.0, b.temp - h * 0.40);
      else b.temp += (0.5 - yNorm) * h * 0.08;

      const buoyancy = (b.temp - 0.48) * 1.15;
      // Gentle orbital convection current keeps blobs crossing paths organically
      const orbitA = simTime * (0.38 + (i % 3) * 0.10) + b.phase;
      const targetR = 0.36 + 0.28 * (0.5 + 0.5 * Math.sin(simTime * 0.29 + b.phase * 1.7));
      const tx = Math.cos(orbitA) * targetR;
      const tz = Math.sin(orbitA) * targetR;

      b.vx += (tx - b.x) * 0.58 * h;
      b.vz += (tz - b.z) * 0.58 * h;
      b.vy += (buoyancy + Math.sin(simTime * 0.65 + b.phase) * 0.28) * h;

      // User magnetic attractor (when dragging inside chamber)
      if (attractor.strength > 0.02) {
        const ax = attractor.x - b.x;
        const ay = attractor.y - b.y;
        const az = attractor.z - b.z;
        const ad = Math.hypot(ax, ay, az) + 0.15;
        const pull = (i === 0 ? 5.8 : 2.1 / (ad + 0.35)) * attractor.strength * h;
        b.vx += (ax / ad) * pull;
        b.vy += (ay / ad) * pull;
        b.vz += (az / ad) * pull;
      }

      // Viscous fluid damping
      const damp = Math.exp(-1.15 * h);
      b.vx *= damp; b.vy *= damp; b.vz *= damp;

      b.x += b.vx * h;
      b.y += b.vy * h;
      b.z += b.vz * h;

      // Soft borosilicate cylinder containment (tapers slightly like a classic lava lamp!)
      const taper = 1.0 - 0.16 * Math.max(0, yNorm - 0.35);
      const maxR = CHAMBER_R * taper - b.r * 0.62;
      const rr = Math.hypot(b.x, b.z);
      if (rr > maxR && rr > 1e-4) {
        const s = maxR / rr;
        b.x *= s; b.z *= s;
        // Reflect outward radial velocity softly
        const nx = b.x / maxR, nz = b.z / maxR;
        const vn = b.vx * nx + b.vz * nz;
        if (vn > 0) {
          b.vx -= 1.55 * vn * nx;
          b.vz -= 1.55 * vn * nz;
        }
      }
      const yMin = CHAMBER_Y0 + b.r * 0.65;
      const yMax = CHAMBER_Y1 - b.r * 0.65;
      if (b.y < yMin) { b.y = yMin; b.vy = Math.abs(b.vy) * 0.55 + 0.10; b.temp = Math.min(1, b.temp + 0.18); }
      if (b.y > yMax) { b.y = yMax; b.vy = -Math.abs(b.vy) * 0.55 - 0.08; b.temp = Math.max(0, b.temp - 0.18); }
    }
  }

  function packUniforms() {
    for (let i = 0; i < BLOB_COUNT; i++) {
      const b = blobs[i];
      const o = i * 4;
      posBuf[o] = b.x; posBuf[o + 1] = b.y; posBuf[o + 2] = b.z; posBuf[o + 3] = b.r;
      velBuf[o] = b.vx; velBuf[o + 1] = b.vy; velBuf[o + 2] = b.vz; velBuf[o + 3] = b.temp;
    }
    return { posBuf, velBuf };
  }

  // Exact analytic field value F(p) and gradient ∇F(p) using compact Wyvill polynomial
  function evalFieldAndGrad(x, y, z, outGrad) {
    let f = 0.0, gx = 0.0, gy = 0.0, gz = 0.0;
    for (let i = 0; i < BLOB_COUNT; i++) {
      const b = blobs[i];
      const dx = x - b.x, dy = y - b.y, dz = z - b.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const R2 = b.R * b.R;
      if (d2 < R2) {
        const u = 1.0 - d2 / R2;
        const u2 = u * u;
        f += u2 * u;
        // d/dx [(1 - d2/R2)^3] = -6 * (1 - d2/R2)^2 * dx / R2
        const c = -6.0 * u2 / R2;
        gx += c * dx;
        gy += c * dy;
        gz += c * dz;
      }
    }
    const len = Math.hypot(gx, gy, gz) || 1.0;
    // Outward normal is -∇F / ||∇F|| (field decreases moving outward)
    outGrad[0] = -gx / len;
    outGrad[1] = -gy / len;
    outGrad[2] = -gz / len;
    return f;
  }

  // Watertight 3D cube-lattice isosurface extraction (Marching Cubes / Kuhn 6-tets per cube)
  function extractIsosurface(threshold = 0.42) {
    if (Math.abs(simTime - lastMcTime) < 1e-5 && lastMcCount > 0) {
      return { data: mcVerts.subarray(0, lastMcCount * MC_STRIDE_FLOATS), vertexCount: lastMcCount };
    }
    lastMcTime = simTime;

    // 1. Sample compact scalar field onto 3D voxel lattice
    const strideY = NX;
    const strideZ = NX * NY;
    gridF.fill(0);
    for (let i = 0; i < BLOB_COUNT; i++) {
      const b = blobs[i];
      const R = b.R;
      const R2 = R * R;
      const ix0 = Math.max(0, Math.floor((b.x - R - MIN_X) / DX));
      const ix1 = Math.min(NX - 1, Math.ceil((b.x + R - MIN_X) / DX));
      const iy0 = Math.max(0, Math.floor((b.y - R - MIN_Y) / DY));
      const iy1 = Math.min(NY - 1, Math.ceil((b.y + R - MIN_Y) / DY));
      const iz0 = Math.max(0, Math.floor((b.z - R - MIN_Z) / DZ));
      const iz1 = Math.min(NZ - 1, Math.ceil((b.z + R - MIN_Z) / DZ));
      for (let iz = iz0; iz <= iz1; iz++) {
        const dz = (MIN_Z + iz * DZ) - b.z;
        const dz2 = dz * dz;
        const zOff = iz * strideZ;
        for (let iy = iy0; iy <= iy1; iy++) {
          const dy = (MIN_Y + iy * DY) - b.y;
          const dyz2 = dy * dy + dz2;
          if (dyz2 >= R2) continue;
          const yzOff = zOff + iy * strideY;
          for (let ix = ix0; ix <= ix1; ix++) {
            const dx = (MIN_X + ix * DX) - b.x;
            const d2 = dx * dx + dyz2;
            if (d2 < R2) {
              gridF[yzOff + ix] += wyvillKernel(d2, R2);
            }
          }
        }
      }
    }

    // 2. Polygonize active cubes via 6 Kuhn tetrahedra (watertight, zero ambiguous cracks)
    let vCount = 0;
    const cPos = Array.from({ length: 8 }, () => [0, 0, 0]);
    const cVal = new Float32Array(8);
    const ins = [0, 0, 0, 0];
    const outs = [0, 0, 0, 0];
    const pA = [0, 0, 0], pB = [0, 0, 0], pC = [0, 0, 0], pD = [0, 0, 0];
    const gA = [0, 0, 0], gB = [0, 0, 0], gC = [0, 0, 0], gD = [0, 0, 0];

    function interp(ia, ib, out) {
      const va = cVal[ia], vb = cVal[ib];
      const denom = vb - va;
      const t = Math.abs(denom) > 1e-6 ? Math.max(0, Math.min(1, (threshold - va) / denom)) : 0.5;
      const a = cPos[ia], b = cPos[ib];
      out[0] = a[0] + (b[0] - a[0]) * t;
      out[1] = a[1] + (b[1] - a[1]) * t;
      out[2] = a[2] + (b[2] - a[2]) * t;
    }

    function emitTri(a, b, c, na, nb, nc) {
      if (vCount + 3 > MAX_MC_VERTS) return;
      // Compute flat face normal & orient CCW outward against average analytic gradient!
      const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
      const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
      let fnx = e1y * e2z - e1z * e2y;
      let fny = e1z * e2x - e1x * e2z;
      let fnz = e1x * e2y - e1y * e2x;
      const flen = Math.hypot(fnx, fny, fnz);
      if (flen < 1e-8) return;
      fnx /= flen; fny /= flen; fnz /= flen;

      const avgGx = na[0] + nb[0] + nc[0];
      const avgGy = na[1] + nb[1] + nc[1];
      const avgGz = na[2] + nb[2] + nc[2];
      let v1 = b, v2 = c, n1 = nb, n2 = nc;
      if (fnx * avgGx + fny * avgGy + fnz * avgGz < 0) {
        fnx = -fnx; fny = -fny; fnz = -fnz;
        v1 = c; v2 = b; n1 = nc; n2 = nb;
      }

      const o0 = vCount * MC_STRIDE_FLOATS;
      mcVerts[o0]     = a[0];  mcVerts[o0 + 1]  = a[1];  mcVerts[o0 + 2]  = a[2];
      mcVerts[o0 + 3] = fnx;   mcVerts[o0 + 4]  = fny;   mcVerts[o0 + 5]  = fnz;
      mcVerts[o0 + 6] = na[0]; mcVerts[o0 + 7]  = na[1]; mcVerts[o0 + 8]  = na[2];
      mcVerts[o0 + 9] = 1;     mcVerts[o0 + 10] = 0;     mcVerts[o0 + 11] = 0;

      const o1 = o0 + MC_STRIDE_FLOATS;
      mcVerts[o1]     = v1[0]; mcVerts[o1 + 1]  = v1[1]; mcVerts[o1 + 2]  = v1[2];
      mcVerts[o1 + 3] = fnx;   mcVerts[o1 + 4]  = fny;   mcVerts[o1 + 5]  = fnz;
      mcVerts[o1 + 6] = n1[0]; mcVerts[o1 + 7]  = n1[1]; mcVerts[o1 + 8]  = n1[2];
      mcVerts[o1 + 9] = 0;     mcVerts[o1 + 10] = 1;     mcVerts[o1 + 11] = 0;

      const o2 = o1 + MC_STRIDE_FLOATS;
      mcVerts[o2]     = v2[0]; mcVerts[o2 + 1]  = v2[1]; mcVerts[o2 + 2]  = v2[2];
      mcVerts[o2 + 3] = fnx;   mcVerts[o2 + 4]  = fny;   mcVerts[o2 + 5]  = fnz;
      mcVerts[o2 + 6] = n2[0]; mcVerts[o2 + 7]  = n2[1]; mcVerts[o2 + 8]  = n2[2];
      mcVerts[o2 + 9] = 0;     mcVerts[o2 + 10] = 0;     mcVerts[o2 + 11] = 1;

      vCount += 3;
    }

    for (let iz = 0; iz < NZ - 1; iz++) {
      const z0 = MIN_Z + iz * DZ;
      const zOff0 = iz * strideZ;
      const zOff1 = zOff0 + strideZ;
      for (let iy = 0; iy < NY - 1; iy++) {
        const y0 = MIN_Y + iy * DY;
        const yOff0 = iy * strideY;
        const yOff1 = yOff0 + strideY;
        for (let ix = 0; ix < NX - 1; ix++) {
          cVal[0] = gridF[zOff0 + yOff0 + ix];
          cVal[1] = gridF[zOff0 + yOff0 + ix + 1];
          cVal[2] = gridF[zOff0 + yOff1 + ix + 1];
          cVal[3] = gridF[zOff0 + yOff1 + ix];
          cVal[4] = gridF[zOff1 + yOff0 + ix];
          cVal[5] = gridF[zOff1 + yOff0 + ix + 1];
          cVal[6] = gridF[zOff1 + yOff1 + ix + 1];
          cVal[7] = gridF[zOff1 + yOff1 + ix];

          // Fast reject empty / fully solid cubes
          let mask = 0;
          for (let c = 0; c < 8; c++) if (cVal[c] >= threshold) mask |= (1 << c);
          if (mask === 0 || mask === 255) continue;

          const x0 = MIN_X + ix * DX;
          for (let c = 0; c < 8; c++) {
            const off = CORNER_OFF[c];
            cPos[c][0] = x0 + off[0] * DX;
            cPos[c][1] = y0 + off[1] * DY;
            cPos[c][2] = z0 + off[2] * DZ;
          }

          for (let ti = 0; ti < 6; ti++) {
            const tet = CUBE_TETS[ti];
            let ni = 0, no = 0;
            for (let k = 0; k < 4; k++) {
              const ci = tet[k];
              if (cVal[ci] >= threshold) ins[ni++] = ci;
              else outs[no++] = ci;
            }
            if (ni === 0 || ni === 4) continue;
            if (ni === 1) {
              interp(ins[0], outs[0], pA);
              interp(ins[0], outs[1], pB);
              interp(ins[0], outs[2], pC);
              evalFieldAndGrad(pA[0], pA[1], pA[2], gA);
              evalFieldAndGrad(pB[0], pB[1], pB[2], gB);
              evalFieldAndGrad(pC[0], pC[1], pC[2], gC);
              emitTri(pA, pB, pC, gA, gB, gC);
            } else if (ni === 3) {
              interp(outs[0], ins[0], pA);
              interp(outs[0], ins[1], pB);
              interp(outs[0], ins[2], pC);
              evalFieldAndGrad(pA[0], pA[1], pA[2], gA);
              evalFieldAndGrad(pB[0], pB[1], pB[2], gB);
              evalFieldAndGrad(pC[0], pC[1], pC[2], gC);
              emitTri(pA, pB, pC, gA, gB, gC);
            } else {
              // ni === 2, no === 2 -> quad split into 2 triangles
              interp(ins[0], outs[0], pA);
              interp(ins[0], outs[1], pB);
              interp(ins[1], outs[1], pC);
              interp(ins[1], outs[0], pD);
              evalFieldAndGrad(pA[0], pA[1], pA[2], gA);
              evalFieldAndGrad(pB[0], pB[1], pB[2], gB);
              evalFieldAndGrad(pC[0], pC[1], pC[2], gC);
              evalFieldAndGrad(pD[0], pD[1], pD[2], gD);
              emitTri(pA, pB, pC, gA, gB, gC);
              emitTri(pA, pC, pD, gA, gC, gD);
            }
          }
        }
      }
    }

    lastMcCount = vCount;
    return { data: mcVerts.subarray(0, vCount * MC_STRIDE_FLOATS), vertexCount: vCount };
  }

  // 1995-97 Demoscene CPU 2D field-table accumulator (projected along camera right/up plane)
  function packDemosceneField(camRight, camUp) {
    demoField.fill(0);
    for (let i = 0; i < BLOB_COUNT; i++) {
      const b = blobs[i];
      const u = b.x * camRight[0] + b.y * camRight[1] + b.z * camRight[2];
      const v = b.x * camUp[0] + b.y * camUp[1] + b.z * camUp[2];
      const cx = Math.round(((u / 1.15) * 0.5 + 0.5) * DEMO_W);
      const cy = Math.round((((v - 0.06) / 1.32) * 0.5 + 0.5) * DEMO_H);
      const radPx = Math.round(b.r * 62);
      const scale = (LUT_R - 1) / Math.max(1, radPx);

      const x0 = Math.max(0, cx - radPx);
      const x1 = Math.min(DEMO_W - 1, cx + radPx);
      const y0 = Math.max(0, cy - radPx);
      const y1 = Math.min(DEMO_H - 1, cy + radPx);
      for (let py = y0; py <= y1; py++) {
        const dy = Math.min(LUT_R - 1, Math.round(Math.abs(py - cy) * scale));
        const lutRow = dy * LUT_R;
        const row = py * DEMO_W;
        for (let px = x0; px <= x1; px++) {
          const dx = Math.min(LUT_R - 1, Math.round(Math.abs(px - cx) * scale));
          demoField[row + px] = Math.min(65535, demoField[row + px] + demoLut[lutRow + dx]);
        }
      }
    }

    // Pack field density + central-difference 2D gradient into RGBA8 for crisp retro env-map / palette shader!
    for (let y = 0; y < DEMO_H; y++) {
      const ym = Math.max(0, y - 1) * DEMO_W;
      const yp = Math.min(DEMO_H - 1, y + 1) * DEMO_W;
      const row = y * DEMO_W;
      for (let x = 0; x < DEMO_W; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(DEMO_W - 1, x + 1);
        const f = demoField[row + x];
        const gx = (demoField[row + xp] - demoField[row + xm]) * 0.08;
        const gy = (demoField[yp + x] - demoField[ym + x]) * 0.08;
        const o = (row + x) * 4;
        demoTex[o]     = Math.min(255, Math.round(f / 9.5));
        demoTex[o + 1] = Math.max(0, Math.min(255, Math.round(128 + gx)));
        demoTex[o + 2] = Math.max(0, Math.min(255, Math.round(128 + gy)));
        demoTex[o + 3] = 255;
      }
    }
    return demoTex;
  }

  return {
    blobs,
    attractor,
    get time() { return simTime; },
    step,
    reset,
    triggerPulse,
    setAttractor,
    packUniforms,
    extractIsosurface,
    packDemosceneField,
  };
}
