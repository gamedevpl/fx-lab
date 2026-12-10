// Procedural 3D geometry builders for Living Volcano (v5.1, zero external assets).
// World scale: 1 unit = 1 meter. Cave radius ~64 m, basalt ridge top ~6.2 m, smith ~2.0 m.

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbm2(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise2(x * f, y * f);
    f *= 2.04;
    a *= 0.5;
  }
  return s;
}

function ridgeNoise2(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    const n = 1.0 - Math.abs(vnoise2(x * f, y * f) * 2.0 - 1.0);
    s += a * n * n;
    f *= 2.07;
    a *= 0.5;
  }
  return s;
}

// Shared asymmetric volcanic ridge footprint (matches shaders.js ridgeRadiusAtAngle)
export function ridgeRadiusAtAngle(ang) {
  return 11.4
    + 2.8 * Math.cos(ang * 2.0 - 0.35)
    + 1.5 * Math.sin(ang * 3.0 + 0.85)
    + 0.85 * Math.cos(ang * 5.0 - 1.2);
}

function computeSmoothNormals(verts, indices, stride) {
  const nVerts = verts.length / stride;
  for (let i = 0; i < nVerts; i++) {
    verts[i * stride + 3] = 0;
    verts[i * stride + 4] = 0;
    verts[i * stride + 5] = 0;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * stride;
    const ib = indices[i + 1] * stride;
    const ic = indices[i + 2] * stride;
    const abx = verts[ib] - verts[ia], aby = verts[ib + 1] - verts[ia + 1], abz = verts[ib + 2] - verts[ia + 2];
    const acx = verts[ic] - verts[ia], acy = verts[ic + 1] - verts[ia + 1], acz = verts[ic + 2] - verts[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    verts[ia + 3] += nx; verts[ia + 4] += ny; verts[ia + 5] += nz;
    verts[ib + 3] += nx; verts[ib + 4] += ny; verts[ib + 5] += nz;
    verts[ic + 3] += nx; verts[ic + 4] += ny; verts[ic + 5] += nz;
  }
  for (let i = 0; i < nVerts; i++) {
    const o = i * stride + 3;
    const l = Math.hypot(verts[o], verts[o + 1], verts[o + 2]) || 1;
    verts[o] /= l; verts[o + 1] /= l; verts[o + 2] /= l;
  }
}

// 1) High-resolution radial disc grid for the 3D displaced lava sea.
export function buildLavaSeaMesh(rings = 140, segs = 180, maxR = 66.0) {
  const verts = new Float32Array((rings + 1) * (segs + 1) * 4);
  let v = 0;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const rad = 2.5 + (maxR - 2.5) * Math.pow(t, 1.38);
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      verts[v++] = Math.cos(a) * rad;
      verts[v++] = Math.sin(a) * rad;
      verts[v++] = t;
      verts[v++] = a;
    }
  }
  const indices = new Uint32Array(rings * segs * 6);
  let idx = 0;
  const row = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * row + s;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices[idx++] = a; indices[idx++] = b; indices[idx++] = c;
      indices[idx++] = b; indices[idx++] = d; indices[idx++] = c;
    }
  }
  return { verts, indices };
}

function createRockBuilder() {
  const pos = [];
  const idx = [];
  const stride = 9;

  function addVert(x, y, z, nx, ny, nz, u, v, matId) {
    const id = pos.length / stride;
    pos.push(x, y, z, nx, ny, nz, u, v, matId);
    return id;
  }
  function addTri(a, b, c) { idx.push(a, b, c); }

  // Fractured basalt rock outcrop / jagged reef slab (craggy flat/stepped volcanic strata, NOT pointy party hats!)
  function addBasaltOutcrop(cx, cy, cz, rx, ry, rz, yaw, seed, matId = 0) {
    const segs = 12, stacks = 7;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const start = pos.length / stride;
    for (let j = 0; j <= stacks; j++) {
      const t = j / stacks;
      // Stepped fractured cliff silhouette: wide irregular base, jagged terraced ledges, fractured flat-ish broken crest
      const stepLedge = 1.0 - 0.18 * Math.floor(t * 4.0) / 4.0;
      const taper = Math.pow(1.0 - t * 0.78, 0.52) * stepLedge;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const n = ridgeNoise2(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3 + t * 2.2 + seed * 2.1, 3);
        const jag = 0.62 + 0.68 * n;
        const lx = Math.cos(a) * rx * taper * jag;
        const lz = Math.sin(a) * rz * taper * jag;
        const ly = t * ry + (hash2(i * 4.3 + seed, j * 6.1) - 0.5) * ry * 0.12 * (t > 0.2 ? 1 : 0);
        const wx = cx + lx * ca - lz * sa;
        const wz = cz + lx * sa + lz * ca;
        addVert(wx, cy + ly, wz, Math.cos(a), 0.3, Math.sin(a), i / segs, t, matId);
      }
    }
    const row = segs + 1;
    for (let j = 0; j < stacks; j++) {
      for (let i = 0; i < segs; i++) {
        const a = start + j * row + i, b = a + 1, c = a + row, d = c + 1;
        addTri(a, c, b); addTri(b, c, d);
      }
    }
    // Fractured broken top cap
    const topCenter = addVert(cx, cy + ry * 0.96, cz, 0, 1, 0, 0.5, 1, matId);
    const topStart = start + stacks * row;
    for (let i = 0; i < segs; i++) {
      addTri(topStart + i, topCenter, topStart + i + 1);
    }
  }

  function finish() {
    const verts = new Float32Array(pos);
    const indices = new Uint32Array(idx);
    computeSmoothNormals(verts, indices, stride);
    return { verts, indices };
  }

  return { addVert, addTri, addBasaltOutcrop, finish, getVertCount: () => pos.length / stride };
}

// 2) Hero volcanic environment mesh:
//    - Dramatic craggy jagged black basalt promontory ridge (like the dark rocky ledge in 00:04, 00:11, 00:37, 00:58)
//    - Asymmetric fractured basalt shoulders & distant jagged reefs (zero smooth cones or cupcakes!)
//    - Monumental dark cavern walls far in the smoky abyss
export function buildVolcanoEnvironmentMesh() {
  const b = createRockBuilder();

  // ---- A) Central jagged volcanic basalt promontory ----
  const rings = 56, segs = 96;
  const baseIdx = b.getVertCount();
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const edgeR = ridgeRadiusAtAngle(a);
      const rad = edgeR * 1.45 * Math.pow(t, 1.12);
      const px = Math.cos(a) * rad;
      const pz = Math.sin(a) * rad;

      const rn = rad / edgeR;
      let y;
      if (rn < 0.28) {
        // Forging platform crest at y = 6.20 m (clean flat volcanic ledge around smith & anvil)
        const pNoise = (fbm2(px * 0.6 + 2.3, pz * 0.6 - 1.4, 3) - 0.5) * 0.14;
        const flatMask = Math.min(1, Math.max(0, (rn - 0.15) / 0.13));
        y = 6.20 - flatMask * 0.18 + pNoise * flatMask;
      } else {
        // Steep craggy volcanic basalt cliff with fractured rock terraces & jagged silhouette teeth!
        const sT = (rn - 0.28) / 1.17;
        // Elongated rocky ridge spine running roughly east-west (X axis), steeper drop-off into the magma lake behind (-Z)!
        const spineBoost = Math.pow(Math.abs(Math.cos(a)), 2.2) * (1.0 - sT) * 1.45;
        const cliff = 6.02 - 13.2 * Math.pow(sT, 1.08) + spineBoost;

        // Sharp stepped basalt columns / fractured strata + dramatic jagged rock teeth along silhouette
        const stepH = Math.floor(cliff * 0.85) / 0.85;
        const terraced = cliff * 0.72 + stepH * 0.28;
        const crag1 = (ridgeNoise2(px * 0.26 + 4.1, pz * 0.26 - 2.7, 4) - 0.42) * 2.85;
        const crag2 = (ridgeNoise2(px * 0.72 - 1.9, pz * 0.72 + 5.3, 3) - 0.48) * 1.05;
        const fadeOut = Math.min(1, Math.max(0, (rn - 0.26) / 0.18));
        y = terraced + (crag1 + crag2) * fadeOut;
      }
      b.addVert(px, y, pz, 0, 1, 0, px * 0.08, pz * 0.08, 0);
    }
  }
  const row = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = baseIdx + r * row + s;
      const i1 = i0 + 1;
      const i2 = i0 + row;
      const i3 = i2 + 1;
      b.addTri(i0, i1, i2);
      b.addTri(i1, i3, i2);
    }
  }

  // ---- B) Asymmetric fractured basalt shoulder outcrops flanking the ridge (low & jagged, never blocking the smith!) ----
  const outcrops = [
    // [cx, cy, cz, rx, ry, rz, yaw, seed]
    [-7.8, -1.2,  1.2, 4.2, 6.2, 2.8,  0.35, 1.3],
    [ 8.4, -1.5,  0.8, 4.5, 5.8, 3.0, -0.42, 2.7],
    [-6.2, -1.8, -5.8, 3.4, 5.2, 2.4,  0.90, 4.1],
    [ 6.8, -2.0, -6.2, 3.6, 4.9, 2.6, -0.80, 5.5],
    [-10.4, -3.0, 3.6, 3.2, 4.6, 2.4,  0.15, 6.9],
    [ 10.8, -3.2, 4.0, 3.5, 4.4, 2.5, -0.25, 8.2],
  ];
  for (const o of outcrops) {
    b.addBasaltOutcrop(o[0], o[1], o[2], o[3], o[4], o[5], o[6], o[7], 0);
  }

  // ---- C) Low jagged volcanic reefs / broken obsidian ledges scattered sparsely in the distant lake ----
  const reefs = [
    [-29, -5.2, -16, 6.5, 8.2, 3.2,  0.55, 11.4],
    [ 31, -5.2, -18, 7.2, 8.8, 3.5, -0.60, 14.2],
    [-36, -5.2,  12, 6.0, 7.0, 3.0,  1.15, 17.8],
    [ 37, -5.2,  15, 6.4, 7.4, 3.4, -1.05, 20.6],
    [-19, -5.2, -39, 8.5, 11.2, 4.0,  0.22, 23.9],
    [ 22, -5.2, -41, 9.0, 11.8, 4.2, -0.30, 27.1],
    [  0, -5.2, -47, 10.5, 13.0, 4.6, 0.08, 31.5],
  ];
  for (const r of reefs) {
    b.addBasaltOutcrop(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], 0);
  }

  // ---- D) Monumental dark volcanic cavern walls far in the abyss (radius 56..68 m) ----
  const wRings = 20, wSegs = 76;
  const wBase = b.getVertCount();
  for (let j = 0; j <= wRings; j++) {
    const t = j / wRings;
    const y = -8.0 + t * 50.0;
    const arch = 1.0 - 0.22 * Math.pow(Math.max(0, t - 0.45) / 0.55, 1.8);
    for (let i = 0; i <= wSegs; i++) {
      const a = (i / wSegs) * Math.PI * 2;
      const rib = Math.cos(a * 9.0 + Math.sin(a * 3.0) * 0.9) * 4.5;
      const crag = (ridgeNoise2(a * 2.5, y * 0.07, 3) - 0.5) * 10.0;
      const rad = (60.0 + rib + crag) * arch;
      b.addVert(Math.cos(a) * rad, y, Math.sin(a) * rad, -Math.cos(a), -0.15, -Math.sin(a), a * 2.0, t * 4.0, 1);
    }
  }
  const wRow = wSegs + 1;
  for (let j = 0; j < wRings; j++) {
    for (let i = 0; i < wSegs; i++) {
      const i0 = wBase + j * wRow + i, i1 = i0 + 1, i2 = i0 + wRow, i3 = i2 + 1;
      b.addTri(i0, i2, i1); b.addTri(i1, i2, i3);
    }
  }

  return b.finish();
}

// 3) Hero Forging Anvil Mesh (heavy sculpted volcanic iron anvil with wide flat Chladni top face).
export function buildAnvilMesh() {
  const pos = [];
  const idx = [];
  const stride = 9;
  function addV(x, y, z, nx, ny, nz, u, v, topMask) {
    const id = pos.length / stride;
    pos.push(x, y, z, nx, ny, nz, u, v, topMask);
    return id;
  }

  const layers = [
    [0.00, 0.46, -0.60, 0.64, 1.0],
    [0.15, 0.42, -0.52, 0.56, 1.0],
    [0.36, 0.27, -0.35, 0.38, 1.0],
    [0.54, 0.30, -0.40, 0.44, 0.9],
    [0.74, 0.42, -0.80, 0.74, 0.44],
    [0.89, 0.44, -0.98, 0.80, 0.24],
    [0.92, 0.41, -0.94, 0.76, 0.26],
  ];
  const segs = 28;
  const bodyStart = pos.length / stride;
  for (let j = 0; j < layers.length; j++) {
    const [y, hw, zb, zf, hn] = layers[j];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const z = sa >= 0 ? Math.pow(sa, 0.65) * zf : -Math.pow(-sa, 0.65) * (-zb);
      const hornT = Math.max(0, Math.min(1, (-z - 0.15) / 0.85));
      const localW = hw * (1.0 - hornT * (1.0 - hn));
      const x = Math.sign(ca) * Math.pow(Math.abs(ca), 0.55) * localW;
      const rough = (j > 0 && j < layers.length - 1) ? (fbm2(x * 5.0 + y * 4.0, z * 5.0, 2) - 0.5) * 0.025 : 0;
      addV(x + rough, y, z + rough, ca, 0.05, sa, i / segs, y, 0.0);
    }
  }
  const row = segs + 1;
  for (let j = 0; j < layers.length - 1; j++) {
    for (let i = 0; i < segs; i++) {
      const a = bodyStart + j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  // High-resolution top forging face for ultra-crisp Chladni volcanic ash relief & molten gold beads
  const topY = 0.922;
  const gx = 28, gz = 38;
  const topStart = pos.length / stride;
  for (let j = 0; j <= gz; j++) {
    const vz = j / gz;
    const z = -0.94 + vz * (0.76 - (-0.94));
    const hornT = Math.max(0, Math.min(1, (-z - 0.15) / 0.85));
    const halfW = 0.41 * (1.0 - hornT * (1.0 - 0.26));
    for (let i = 0; i <= gx; i++) {
      const vx = i / gx;
      const x = (vx * 2 - 1) * halfW;
      const edgeX = Math.abs(vx * 2 - 1);
      const edgeZ = Math.abs(vz * 2 - 1);
      const bevel = Math.max(0, Math.max(edgeX, edgeZ) - 0.92) * 0.04;
      addV(x, topY - bevel, z, 0, 1, 0, vx, vz, 1.0);
    }
  }
  const tRow = gx + 1;
  for (let j = 0; j < gz; j++) {
    for (let i = 0; i < gx; i++) {
      const a = topStart + j * tRow + i, b = a + 1, c = a + tRow, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const verts = new Float32Array(pos);
  const indices = new Uint32Array(idx);
  const sideEndIdx = (layers.length - 1) * segs * 6;
  computeSmoothNormals(verts, indices.subarray(0, sideEndIdx), stride);
  for (let k = topStart; k < verts.length / stride; k++) {
    verts[k * stride + 3] = 0;
    verts[k * stride + 4] = 1;
    verts[k * stride + 5] = 0;
  }
  return { verts, indices };
}

// 4) Articulated Hooded Smith + Heavy Forging Hammer.
export function buildSmithMesh() {
  const pos = [];
  const idx = [];
  const stride = 9;
  function addV(x, y, z, nx, ny, nz, u, v, partId) {
    const id = pos.length / stride;
    pos.push(x, y, z, nx, ny, nz, u, v, partId);
    return id;
  }
  function addLathe(profile, segs, ox, oy, oz, partId, foldAmp = 0.0, opening = null) {
    const start = pos.length / stride;
    for (let j = 0; j < profile.length; j++) {
      const [y, rx, rz, offZ = 0] = profile[j];
      for (let i = 0; i <= segs; i++) {
        const gap=opening?opening[j]:0;
        const a = gap+(i/segs)*(Math.PI*2-2*gap);
        const folds = 1.0 + foldAmp * Math.sin(a * 7.0 + y * 2.2) * (1.0 - j / profile.length);
        addV(ox + Math.cos(a) * rx * folds, oy + y, oz + offZ + Math.sin(a) * rz * folds,
             Math.cos(a), 0.1, Math.sin(a), i / segs, j / (profile.length - 1), partId);
      }
    }
    const row = segs + 1;
    for (let j = 0; j < profile.length - 1; j++) {
      for (let i = 0; i < segs; i++) {
        const a = start + j * row + i, b = a + 1, c = a + row, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  // Cap both ends cleanly with rounded hemisphere rings so arms/handles never show open cylinder ends up close!
  function addCapsule(p0, p1, r0, r1, segs, partId) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const fx = dx / len, fy = dy / len, fz = dz / len;
    const up = Math.abs(fy) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let rx = fy * up[2] - fz * up[1], ry = fz * up[0] - fx * up[2], rz = fx * up[1] - fy * up[0];
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;
    const ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    const start = pos.length / stride;
    const rings = 7;
    for (let j = 0; j <= rings; j++) {
      let t = j / rings;
      let rad, ext = 0;
      if (j === 0) { rad = 0.002; ext = -r0 * 0.7; t = 0; }
      else if (j === rings) { rad = 0.002; ext = r1 * 0.7; t = 1; }
      else {
        const s = (j - 1) / (rings - 2);
        rad = r0 + (r1 - r0) * s;
        t = s;
      }
      const cx = p0[0] + dx * t + fx * ext, cy = p0[1] + dy * t + fy * ext, cz = p0[2] + dz * t + fz * ext;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const nx = rx * ca + ux * sa, ny = ry * ca + uy * sa, nz = rz * ca + uz * sa;
        addV(cx + nx * rad, cy + ny * rad, cz + nz * rad, nx, ny, nz, i / segs, t, partId);
      }
    }
    const row = segs + 1;
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < segs; i++) {
        const a = start + j * row + i, b = a + 1, c = a + row, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  function addBox(cx, cy, cz, hx, hy, hz, partId) {
    const faces = [
      [[ 1,0,0], [[1,-1,-1],[1,1,-1],[1,1,1],[1,-1,1]]],
      [[-1,0,0], [[-1,-1,1],[-1,1,1],[-1,1,-1],[-1,-1,-1]]],
      [[ 0,1,0], [[-1,1,-1],[-1,1,1],[1,1,1],[1,1,-1]]],
      [[ 0,-1,0],[[-1,-1,1],[-1,-1,-1],[1,-1,-1],[1,-1,1]]],
      [[ 0,0,1], [[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]]],
      [[ 0,0,-1],[[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,1,-1]]],
    ];
    for (const [n, cs] of faces) {
      const s = pos.length / stride;
      for (let i = 0; i < 4; i++) {
        addV(cx + cs[i][0] * hx, cy + cs[i][1] * hy, cz + cs[i][2] * hz, n[0], n[1], n[2], i & 1, i >> 1, partId);
      }
      idx.push(s, s + 1, s + 2, s, s + 2, s + 3);
    }
  }

  addLathe([
    [0.00, 0.44, 0.48, -0.05],
    [0.36, 0.36, 0.40, -0.04],
    [0.78, 0.25, 0.28, -0.02],
    [1.14, 0.23, 0.26,  0.00],
    [1.42, 0.30, 0.34,  0.02],
    [1.56, 0.22, 0.24,  0.02],
    [1.64, 0.12, 0.12,  0.01],
  ], 18, 0, 0, 0, 0.0, 0.09);

  // Cut the cowl around a recessed face. The rolled edge and inner lining
  // keep their silhouettes from the side and in the anvil close-up.
  const hood = [
    [1.51, 0.19, 0.215, -0.015],
    [1.6, 0.206, 0.238, 0.0],
    [1.72, 0.24, 0.254, 0.0],
    [1.85, 0.245, 0.242, -0.008],
    [1.94, 0.204, 0.212, -0.018],
    [2.015, 0.145, 0.154, -0.031],
    [2.07, 0.024, 0.044, -0.054],
  ];
  const opening = [0.1, 0.74, 1.17, 1.04, 0.64, 0.2, 0];
  addLathe(hood, 32, -0.007, 0, 0, 1.0, 0.045, opening);
  for (const sign of [-1, 1]) {
    let prev = null;
    for (let i = 0; i < hood.length; i++) {
      const [y, rx, rz, z] = hood[i],
        angle = opening[i] * sign;
      const pt = [Math.cos(angle) * rx - 0.007, y, z + Math.sin(angle) * rz];
      if (prev) addCapsule(prev, pt, 0.013, 0.012, 6, 1);
      prev = pt;
    }
  }
  addLathe(
    [
      [1.59, 0.055, 0.052],
      [1.64, 0.106, 0.085],
      [1.7, 0.127, 0.123],
      [1.8, 0.151, 0.136],
      [1.88, 0.141, 0.129],
      [1.925, 0.083, 0.086],
    ],
    20,
    0.034,
    0,
    0,
    4,
    0.015,
  );
  addCapsule([0.174, 1.827, 0], [0.213, 1.742, 0.002], 0.02, 0.025, 8, 4);
  for (const side of [-1, 1]) {
    addCapsule([0.166, 1.825, 0.027 * side], [0.142, 1.819, 0.09 * side], 0.016, 0.009, 8, 4);
    addCapsule([0.1, 1.71, 0.095 * side], [0.132, 1.656, 0.055 * side], 0.024, 0.018, 8, 4);
  }
  addLathe(
    [
      [0.77, 0.274, 0.312],
      [0.795, 0.278, 0.315],
      [0.86, 0.267, 0.3],
      [0.88, 0.253, 0.288],
    ],
    28,
    0,
    0,
    -0.013,
    5,
    0.025,
  );
  addBox(0.261, 0.83, 0, 0.018, 0.036, 0.049, 5);
  addLathe(
    [
      [1.22, 0.25, 0.305],
      [1.38, 0.316, 0.38],
      [1.48, 0.285, 0.37],
      [1.55, 0.18, 0.23],
    ],
    28,
    0,
    0,
    0.006,
    1,
    0.09,
  );
  addCapsule([0.3, 1.25, -0.22], [0.38, 1.14, -0.2], 0.094, 0.075, 10, 2);
  addCapsule([0.66, 1.46, 0.13], [0.8, 1.46, 0.08], 0.086, 0.072, 12, 3);
  addCapsule([0.8, 1.46, 0.07], [0.86, 1.43, 0.04], 0.073, 0.063, 10, 3);

  addCapsule([0.05, 1.44, -0.26], [0.36, 1.16, -0.22], 0.09, 0.07, 10, 2.0);
  addCapsule([0.36, 1.16, -0.22], [0.64, 1.08, -0.08], 0.07, 0.06, 10, 2.0);

  addCapsule([0.05, 1.46, 0.25], [0.46, 1.46, 0.20], 0.095, 0.075, 10, 3.0);
  addCapsule([0.46, 1.46, 0.20], [0.84, 1.46, 0.06], 0.075, 0.06, 10, 3.0);
  addCapsule([0.80, 1.32, 0.06], [1.14, 1.88, 0.02], 0.028, 0.026, 8, 3.0);
  addBox(1.18, 1.94, 0.02, 0.14, 0.085, 0.087, 6.0);
  addBox(1.31,1.94,.02,.027,.077,.077,6.0);
  addBox(1.06,1.94,.02,.033,.075,.069,6.0);

  const verts = new Float32Array(pos);
  const indices = new Uint32Array(idx);
  computeSmoothNormals(verts, indices, stride);
  return { verts, indices };
}

// 5) Volumetric 3D molten lava fall column mesh (unit tube: angle, v=0..1, nx, nz).
export function buildLavaFallTubeGeo(segs = 14, stacks = 34) {
  const verts = new Float32Array((stacks + 1) * (segs + 1) * 4);
  let p = 0;
  for (let j = 0; j <= stacks; j++) {
    const v = j / stacks;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      verts[p++] = a; verts[p++] = v;
      verts[p++] = Math.cos(a); verts[p++] = Math.sin(a);
    }
  }
  const indices = new Uint16Array(stacks * segs * 6);
  let k = 0;
  const row = segs + 1;
  for (let j = 0; j < stacks; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  return { verts, indices };
}

// 6) Unit billboard quad for fluid ballistic magma splashes, droplets, smoke plumes, and embers.
export function buildBillboardQuadGeo() {
  const verts = new Float32Array([
    -1, -1, 0, 0,
     1, -1, 1, 0,
    -1,  1, 0, 1,
     1,  1, 1, 1,
  ]);
  const indices = new Uint16Array([0, 1, 2, 1, 3, 2]);
  return { verts, indices };
}

// Highest rock surface in each lake cell, shared by wave reflection and gas lighting.
export function bakeShoreHeight(mesh, size = 192) {
  const values = new Uint8Array(size * size);
  const { verts, indices } = mesh;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 9,
      b = indices[i + 1] * 9,
      c = indices[i + 2] * 9;
    const ax = verts[a],
      az = verts[a + 2],
      bx = verts[b],
      bz = verts[b + 2],
      cx = verts[c],
      cz = verts[c + 2];
    const det = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(det) < 0.00001) continue;
    const grid = (v) => (v / 136 + 0.5) * size - 0.5;
    const x0 = Math.max(0, Math.ceil(grid(Math.min(ax, bx, cx)))),
      x1 = Math.min(size - 1, Math.floor(grid(Math.max(ax, bx, cx))));
    const z0 = Math.max(0, Math.ceil(grid(Math.min(az, bz, cz)))),
      z1 = Math.min(size - 1, Math.floor(grid(Math.max(az, bz, cz))));
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const dx = ((x + 0.5) / size - 0.5) * 136 - ax,
          dz = ((z + 0.5) / size - 0.5) * 136 - az;
        const u = (dx * (cz - az) - dz * (cx - ax)) / det,
          v = ((bx - ax) * dz - (bz - az) * dx) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const height =
          verts[a + 1] + u * (verts[b + 1] - verts[a + 1]) + v * (verts[c + 1] - verts[a + 1]);
        values[z * size + x] = Math.max(
          values[z * size + x],
          Math.min(255, Math.round(((height + 12) * 255) / 40)),
        );
      }
  }
  return values;
}
