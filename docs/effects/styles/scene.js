// Procedural 3D twilight forest clearing ("Leśna Polana o Zmierzchu").
// Builds both:
//   1) Smooth 3D triangle mesh (terrain, winding stream, stone arch bridge, watchtower,
//      campfire, signpost lantern, pine/oak perimeter, boulders, wildflowers, dynamic knight/fire).
//   2) Face-culled 3D cubic voxel mesh of the same shared layout, bounds, and props.
//
// Vertex layout (15 floats / 60 bytes, non-indexed for barycentric wireframe and flat facets):
//   aPos (3), aNorm (3), aUv (2), aCol (3), aMeta (4: matId, swayWeight, baryX, baryY)

import { mulberry32, clamp, norm3, cross3 } from "../../src/gl-utils.js";

export const MAT_GRASS    = 0.0;
export const MAT_STONE    = 1.0;
export const MAT_WOOD     = 2.0;
export const MAT_FOLIAGE  = 3.0;
export const MAT_WATER    = 4.0;
export const MAT_EMISSIVE = 5.0;
export const MAT_CLOTH    = 6.0;

export const STRIDE_FLOATS = 15;
export const STRIDE_BYTES  = STRIDE_FLOATS * 4;

export const TERRAIN_HALF = 11.0;
export const WATER_LEVEL  = -0.17;
export const TOWER_POS    = [-2.85, 0.56, -2.55];
export const FIRE_POS     = [2.15, 0.06, 1.35];
export const BRIDGE_Z     = 0.20;
export const BRIDGE_SPAN  = 3.85;
export const LANTERN_POS  = [1.55, -0.82];
export const BENCH_POS    = [FIRE_POS[0] + 1.55, FIRE_POS[2] + 0.65];

// Shared scene prop layouts used identically by both smooth 3D and voxel 3D builders.
// Front southern sector (+Z) stays open so camera orbit stays unobstructed.
const PINES = [
  [-6.6, -5.4, 1.30], [-5.2, -6.6, 1.18], [-1.2, -6.4, 1.35], [1.6, -6.2, 1.25],
  [ 4.6, -5.2, 1.32], [ 6.4, -2.8, 1.22], [ 6.6,  0.4, 1.15], [6.4,  3.6, 1.02],
  [-6.8, -1.2, 1.20], [-6.6,  2.6, 1.08], [-5.8,  5.2, 0.96], [3.5, -3.2, 1.04],
];

const OAKS = [
  [-5.0,  0.6, 1.12, [0.68, 0.34, 0.16]], // Autumn amber oak
  [ 4.4, -1.6, 1.05, [0.22, 0.49, 0.24]], // Emerald oak
  [-0.5, -5.0, 1.16, [0.76, 0.44, 0.15]], // Golden maple behind bridge
  [ 5.0,  2.4, 0.96, [0.26, 0.52, 0.24]], // South-east oak
];

const ROCKS = [
  [-1.45, -1.55, 0.55], [ 1.15,  2.45, 0.48], [-1.85,  2.10, 0.52],
  [ 1.30, -2.85, 0.62], [-3.80,  2.30, 0.68], [ 3.55,  0.45, 0.46],
  [-0.20, -3.50, 0.40], [ 0.72,  3.65, 0.54],
];

const FLOWER_COLS = [
  [0.95, 0.75, 0.22],
  [0.92, 0.35, 0.48],
  [0.55, 0.78, 0.96],
];

export function streamCenterX(z) {
  return 0.65 * Math.sin(z * 0.34 + 0.35) - 0.25;
}

export function terrainHeight(x, z) {
  const sx = streamCenterX(z);
  const dStream = Math.abs(x - sx);
  const riverCut = -0.58 * Math.exp(-(dStream * dStream) / 1.55);
  const dxT = x + 2.85, dzT = z + 2.55;
  const towerKnoll = 0.62 * Math.exp(-(dxT * dxT + dzT * dzT) / 9.5);
  const r2 = x * x + z * z;
  const rimRise = Math.max(0, Math.sqrt(r2) - 5.2) * 0.14;
  const undul = 0.16 * Math.sin(x * 0.42 + 0.7) * Math.cos(z * 0.38 - 0.5)
              + 0.08 * Math.sin(x * 0.95 - z * 0.85);
  const dxF = x - 2.15, dzF = z - 1.35;
  const fireFlat = Math.exp(-(dxF * dxF + dzF * dzF) / 3.2);
  return riverCut + towerKnoll + rimRise + undul * (1.0 - fireFlat * 0.7);
}

// Deterministic wildflower placement shared by both smooth and voxel worlds
function buildFlowerList() {
  const rng = mulberry32(90210);
  const out = [];
  for (let i = 0; i < 24; i++) {
    const a = rng() * Math.PI * 2;
    const rad = 2.0 + rng() * 4.5;
    const fx = Math.cos(a) * rad;
    const fz = Math.sin(a) * rad;
    if (Math.abs(fx - streamCenterX(fz)) < 1.35) continue;
    out.push([fx, fz, i % FLOWER_COLS.length]);
  }
  return out;
}
const FLOWERS = buildFlowerList();

// Smooth closed figure-8 patrol that crosses the arched stone bridge cleanly in both
// directions and stays dry on both riverbanks (0% wading through stream).
const BRIDGE_CX = streamCenterX(BRIDGE_Z);
const KNIGHT_WAYPOINTS = [
  [BRIDGE_CX + 2.05, BRIDGE_Z],        // 0: East abutment (heading West onto bridge)
  [BRIDGE_CX + 0.75, BRIDGE_Z],        // 1: East bridge arch span
  [BRIDGE_CX - 0.75, BRIDGE_Z],        // 2: West bridge arch span
  [BRIDGE_CX - 2.15, BRIDGE_Z],        // 3: West abutment exit
  [-2.65, -0.55],                      // 4: Curve north toward tower doorway
  [-1.75, -1.10],                      // 5: Tower front steps (west of stream)
  [-3.20, -0.55],                      // 6: Outer tower bend
  [-3.35,  0.85],                      // 7: South-west clearing near autumn oak
  [BRIDGE_CX - 2.15, BRIDGE_Z],        // 8: Re-enter West abutment (heading East)
  [BRIDGE_CX - 0.75, BRIDGE_Z],        // 9: West bridge arch span
  [BRIDGE_CX + 0.75, BRIDGE_Z],        // 10: East bridge arch span
  [BRIDGE_CX + 2.05, BRIDGE_Z],        // 11: East abutment exit
  [ 2.95,  0.55],                      // 12: Curve toward campfire
  [ 3.15,  1.95],                      // 13: East of campfire / bench
  [ 2.15,  2.55],                      // 14: South of campfire (well east of stream)
  [ 1.90,  1.50],                      // 15: West side of campfire ring
];

function catmullRom2D(p0, p1, p2, p3, u) {
  const u2 = u * u, u3 = u2 * u;
  const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * u
    + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2
    + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3);
  const z = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * u
    + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2
    + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3);
  return [x, z];
}

function samplePatrol(phase01) {
  const n = KNIGHT_WAYPOINTS.length;
  const s = ((phase01 % 1) + 1) % 1 * n;
  const i1 = Math.floor(s) % n;
  const u = s - Math.floor(s);
  const p0 = KNIGHT_WAYPOINTS[(i1 - 1 + n) % n];
  const p1 = KNIGHT_WAYPOINTS[i1];
  const p2 = KNIGHT_WAYPOINTS[(i1 + 1) % n];
  const p3 = KNIGHT_WAYPOINTS[(i1 + 2) % n];
  return catmullRom2D(p0, p1, p2, p3, u);
}

export function bridgeDeckHeightAt(x, z) {
  if (Math.abs(z - BRIDGE_Z) > 0.78) return null;
  const halfSpan = BRIDGE_SPAN * 0.5;
  const u = (x - (BRIDGE_CX - halfSpan)) / BRIDGE_SPAN;
  if (u < -0.04 || u > 1.04) return null;
  const uc = clamp(u, 0, 1);
  return 0.04 + 0.52 * Math.sin(uc * Math.PI) + 0.02;
}

export function knightPoseAt(t) {
  // Full patrol takes ~22 seconds; offset phase so t=2.15 places the knight near the bridge/campfire.
  const period = 22.0;
  const phase = (t / period + 0.04) % 1.0;
  const [x, z] = samplePatrol(phase);
  const [xNext, zNext] = samplePatrol(phase + 0.002);
  const dx = xNext - x;
  const dz = zNext - z;
  const yaw = Math.atan2(dx, dz);

  const deckY = bridgeDeckHeightAt(x, z);
  const groundY = terrainHeight(x, z);
  const onBridge = deckY !== null;
  const y = onBridge ? Math.max(groundY, deckY) : groundY;
  const stride = t * 5.2;
  return { x, y, z, yaw, stride, onBridge };
}

// Growable non-indexed triangle mesh builder
export class MeshBuilder {
  constructor(initialCap = 4096) {
    this.data = new Float32Array(initialCap * STRIDE_FLOATS);
    this.verts = 0;
  }

  reset() {
    this.verts = 0;
  }

  ensure(extraVerts) {
    const need = (this.verts + extraVerts) * STRIDE_FLOATS;
    if (need <= this.data.length) return;
    let nextLen = this.data.length * 2;
    while (nextLen < need) nextLen *= 2;
    const next = new Float32Array(nextLen);
    next.set(this.data);
    this.data = next;
  }

  pushVert(p, n, uv, col, matId, sway, bx, by) {
    const o = this.verts * STRIDE_FLOATS;
    this.data[o]      = p[0]; this.data[o + 1]  = p[1]; this.data[o + 2]  = p[2];
    this.data[o + 3]  = n[0]; this.data[o + 4]  = n[1]; this.data[o + 5]  = n[2];
    this.data[o + 6]  = uv[0]; this.data[o + 7] = uv[1];
    this.data[o + 8]  = col[0]; this.data[o + 9] = col[1]; this.data[o + 10] = col[2];
    this.data[o + 11] = matId;
    this.data[o + 12] = sway;
    this.data[o + 13] = bx;
    this.data[o + 14] = by;
    this.verts++;
  }

  tri(p0, p1, p2, n0, n1, n2, uv0, uv1, uv2, col, matId, sway0 = 0, sway1 = 0, sway2 = 0) {
    this.ensure(3);
    this.pushVert(p0, n0, uv0, col, matId, sway0, 1, 0);
    this.pushVert(p1, n1, uv1, col, matId, sway1, 0, 1);
    this.pushVert(p2, n2, uv2, col, matId, sway2, 0, 0);
  }

  flatTri(p0, p1, p2, uv0, uv1, uv2, col, matId, s0 = 0, s1 = 0, s2 = 0) {
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const n = norm3(...cross3(e1, e2));
    this.tri(p0, p1, p2, n, n, n, uv0, uv1, uv2, col, matId, s0, s1, s2);
  }

  quad(p0, p1, p2, p3, uv0, uv1, uv2, uv3, col, matId, s0 = 0, s1 = 0, s2 = 0, s3 = 0) {
    this.flatTri(p0, p1, p2, uv0, uv1, uv2, col, matId, s0, s1, s2);
    this.flatTri(p0, p2, p3, uv0, uv2, uv3, col, matId, s0, s2, s3);
  }

  box(cx, cy, cz, hx, hy, hz, col, matId, ry = 0, sway = 0, uvScale = 1.0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const xf = (x, y, z) => [cx + x * c - z * s, cy + y, cz + x * s + z * c];
    const pts = [
      xf(-hx, -hy,  hz), xf( hx, -hy,  hz), xf( hx,  hy,  hz), xf(-hx,  hy,  hz),
      xf( hx, -hy, -hz), xf(-hx, -hy, -hz), xf(-hx,  hy, -hz), xf( hx,  hy, -hz),
    ];
    const faces = [
      [0, 1, 2, 3, hx * 2, hy * 2],
      [4, 5, 6, 7, hx * 2, hy * 2],
      [1, 4, 7, 2, hz * 2, hy * 2],
      [5, 0, 3, 6, hz * 2, hy * 2],
      [3, 2, 7, 6, hx * 2, hz * 2],
      [5, 4, 1, 0, hx * 2, hz * 2],
    ];
    for (const [a, b, d, e, fw, fh] of faces) {
      const u1 = fw * uvScale, v1 = fh * uvScale;
      const sa = (a === 2 || a === 3 || a === 6 || a === 7) ? sway : sway * 0.4;
      const sb = (b === 2 || b === 3 || b === 6 || b === 7) ? sway : sway * 0.4;
      const sd = (d === 2 || d === 3 || d === 6 || d === 7) ? sway : sway * 0.4;
      const se = (e === 2 || e === 3 || e === 6 || e === 7) ? sway : sway * 0.4;
      this.quad(pts[a], pts[b], pts[d], pts[e], [0, 0], [u1, 0], [u1, v1], [0, v1], col, matId, sa, sb, sd, se);
    }
  }

  cylinder(cx, y0, cz, rBot, rTop, h, segs, col, matId, swayBot = 0, swayTop = 0, capTop = true, capBot = false) {
    const y1 = y0 + h;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p0 = [cx + c0 * rBot, y0, cz + s0 * rBot];
      const p1 = [cx + c1 * rBot, y0, cz + s1 * rBot];
      const p2 = [cx + c1 * rTop, y1, cz + s1 * rTop];
      const p3 = [cx + c0 * rTop, y1, cz + s0 * rTop];
      const slope = (rBot - rTop) / Math.max(h, 0.01);
      const n0 = norm3(c0, slope, s0);
      const n1 = norm3(c1, slope, s1);
      const u0 = (i / segs) * 2.0, u1 = ((i + 1) / segs) * 2.0;
      const vh = h * 0.65;
      if (rTop > 0.002) {
        this.tri(p0, p2, p1, n0, n1, n1, [u0, 0], [u1, vh], [u1, 0], col, matId, swayBot, swayTop, swayBot);
        this.tri(p0, p3, p2, n0, n0, n1, [u0, 0], [u0, vh], [u1, vh], col, matId, swayBot, swayTop, swayTop);
      } else {
        const apex = [cx, y1, cz];
        const na = norm3((c0 + c1) * 0.5, slope + 0.35, (s0 + s1) * 0.5);
        this.tri(p0, apex, p1, n0, na, n1, [u0, 0], [(u0 + u1) * 0.5, vh], [u1, 0], col, matId, swayBot, swayTop, swayBot);
      }
      if (capTop && rTop > 0.002) {
        const topC = [cx, y1, cz];
        this.tri(topC, p2, p3, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0.5, 0.5], [c1 * 0.5 + 0.5, s1 * 0.5 + 0.5], [c0 * 0.5 + 0.5, s0 * 0.5 + 0.5], col, matId, swayTop, swayTop, swayTop);
      }
      if (capBot && rBot > 0.002) {
        const botC = [cx, y0, cz];
        this.tri(botC, p0, p1, [0, -1, 0], [0, -1, 0], [0, -1, 0], [0.5, 0.5], [c0 * 0.5 + 0.5, s0 * 0.5 + 0.5], [c1 * 0.5 + 0.5, s1 * 0.5 + 0.5], col, matId, swayBot, swayBot, swayBot);
      }
    }
  }

  // Ellipsoid with outward counter-clockwise triangle winding matching vertex normals
  sphere(cx, cy, cz, rx, ry, rz, segU, segV, col, matId, sway = 0, jitter = 0, rng = null) {
    const grid = [];
    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const phi = v * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const row = [];
      for (let i = 0; i <= segU; i++) {
        const u = i / segU;
        const th = u * Math.PI * 2;
        const ct = Math.cos(th), st = Math.sin(th);
        const jit = (jitter > 0 && rng && i < segU && j > 0 && j < segV)
          ? (1.0 + (rng() - 0.5) * jitter) : 1.0;
        const dx = sp * ct, dy = cp, dz = sp * st;
        row.push([cx + dx * rx * jit, cy + dy * ry * jit, cz + dz * rz * jit, norm3(dx / rx, dy / ry, dz / rz)]);
      }
      row[segU] = row[0];
      grid.push(row);
    }
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i + 1], d = grid[j + 1][i];
        const swA = sway * clamp((a[1] - (cy - ry)) / (2 * ry), 0, 1);
        const swB = sway * clamp((b[1] - (cy - ry)) / (2 * ry), 0, 1);
        const swC = sway * clamp((c[1] - (cy - ry)) / (2 * ry), 0, 1);
        const swD = sway * clamp((d[1] - (cy - ry)) / (2 * ry), 0, 1);
        // Outward CCW winding when viewed from outside (+normal)
        if (j > 0) {
          this.tri(a, b, c, a[3], b[3], c[3], [i / segU, j / segV], [(i + 1) / segU, j / segV], [(i + 1) / segU, (j + 1) / segV], col, matId, swA, swB, swC);
        }
        if (j < segV - 1) {
          this.tri(a, c, d, a[3], c[3], d[3], [i / segU, j / segV], [(i + 1) / segU, (j + 1) / segV], [i / segU, (j + 1) / segV], col, matId, swA, swC, swD);
        }
      }
    }
  }

  finish() {
    return { data: this.data.subarray(0, this.verts * STRIDE_FLOATS), vertexCount: this.verts };
  }
}

// ============================================================================
// 1. STATIC 3D SMOOTH FOREST CLEARING MESH
// ============================================================================
export function buildStaticClearingMesh() {
  const mb = new MeshBuilder(24000);
  const rng = mulberry32(20261203);

  // Terrain + stream bed (38x38 grid over 22x22m)
  const N = 38, HALF = TERRAIN_HALF;
  const step = (HALF * 2) / N;
  const hGrid = [];
  const nGrid = [];
  for (let iz = 0; iz <= N; iz++) {
    const rowH = [], rowN = [];
    const z = -HALF + iz * step;
    for (let ix = 0; ix <= N; ix++) {
      const x = -HALF + ix * step;
      rowH.push(terrainHeight(x, z));
      const e = 0.14;
      const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
      const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
      rowN.push(norm3(-hx, 2 * e, -hz));
    }
    hGrid.push(rowH);
    nGrid.push(rowN);
  }

  for (let iz = 0; iz < N; iz++) {
    const z0 = -HALF + iz * step, z1 = z0 + step;
    for (let ix = 0; ix < N; ix++) {
      const x0 = -HALF + ix * step, x1 = x0 + step;
      const p00 = [x0, hGrid[iz][ix], z0];
      const p10 = [x1, hGrid[iz][ix + 1], z0];
      const p11 = [x1, hGrid[iz + 1][ix + 1], z1];
      const p01 = [x0, hGrid[iz + 1][ix], z1];
      const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
      const avgY = (p00[1] + p10[1] + p11[1] + p01[1]) * 0.25;
      const dStream = Math.abs(cx - streamCenterX(cz));

      const dxF = cx - FIRE_POS[0], dzF = cz - FIRE_POS[2];
      const dFire = Math.hypot(dxF, dzF);
      const onPath = Math.exp(-Math.pow(cz - BRIDGE_Z, 2) / 1.1) * Math.exp(-Math.pow(cx, 2) / 14.0);
      let col = [0.23, 0.44, 0.21];
      if (dStream < 1.35) {
        const t = clamp((1.35 - dStream) / 0.85, 0, 1);
        col = [0.23 * (1 - t) + 0.34 * t, 0.44 * (1 - t) + 0.30 * t, 0.21 * (1 - t) + 0.22 * t];
      } else if (onPath > 0.35 || dFire < 1.45) {
        const t = Math.max(onPath * 0.72, clamp(1.0 - dFire / 1.45, 0, 1) * 0.65);
        col = [0.23 * (1 - t) + 0.42 * t, 0.44 * (1 - t) + 0.33 * t, 0.21 * (1 - t) + 0.23 * t];
      } else {
        const v = (rng() - 0.5) * 0.055 + clamp(avgY * 0.08, -0.04, 0.06);
        col = [clamp(0.22 + v, 0.12, 0.38), clamp(0.45 + v * 1.2, 0.28, 0.58), clamp(0.20 + v * 0.5, 0.12, 0.30)];
      }
      const uvScale = 0.55;
      mb.tri(p00, p01, p11, nGrid[iz][ix], nGrid[iz + 1][ix], nGrid[iz + 1][ix + 1], [x0 * uvScale, z0 * uvScale], [x0 * uvScale, z1 * uvScale], [x1 * uvScale, z1 * uvScale], col, MAT_GRASS);
      mb.tri(p00, p11, p10, nGrid[iz][ix], nGrid[iz + 1][ix + 1], nGrid[iz][ix + 1], [x0 * uvScale, z0 * uvScale], [x1 * uvScale, z1 * uvScale], [x1 * uvScale, z0 * uvScale], col, MAT_GRASS);
    }
  }

  // Stream surface following streamCenterX
  const WSEGS = 44;
  for (let i = 0; i < WSEGS; i++) {
    const z0 = -HALF + (i / WSEGS) * HALF * 2;
    const z1 = -HALF + ((i + 1) / WSEGS) * HALF * 2;
    const x0 = streamCenterX(z0), x1 = streamCenterX(z1);
    const hw = 1.42;
    mb.quad(
      [x0 - hw, WATER_LEVEL, z0], [x0 + hw, WATER_LEVEL, z0],
      [x1 + hw, WATER_LEVEL, z1], [x1 - hw, WATER_LEVEL, z1],
      [0, z0 * 0.4], [1.4, z0 * 0.4], [1.4, z1 * 0.4], [0, z1 * 0.4],
      [0.14, 0.42, 0.58], MAT_WATER
    );
  }

  // Stone arch bridge
  const bSegs = 12;
  const stoneMain = [0.54, 0.52, 0.50];
  const stoneDark = [0.38, 0.37, 0.38];
  const woodPlank = [0.46, 0.30, 0.19];

  for (let i = 0; i < bSegs; i++) {
    const um = (i + 0.5) / bSegs;
    const x = BRIDGE_CX + (um - 0.5) * BRIDGE_SPAN;
    const archY = 0.04 + 0.52 * Math.sin(um * Math.PI);
    const segW = BRIDGE_SPAN / bSegs + 0.04;
    mb.box(x, archY - 0.09, BRIDGE_Z, segW * 0.52, 0.11, 0.86, i % 2 ? stoneMain : woodPlank, i % 2 ? MAT_STONE : MAT_WOOD, 0, 0, 0.8);
    for (const sz of [-0.82, 0.82]) {
      const hWall = (i === 0 || i === bSegs - 1) ? 0.36 : 0.26;
      mb.box(x, archY + hWall * 0.5, BRIDGE_Z + sz, segW * 0.50, hWall * 0.5, 0.11, (i + (sz > 0 ? 1 : 0)) % 2 ? stoneMain : stoneDark, MAT_STONE, 0, 0, 1.0);
    }
    if (i === 1 || i === bSegs - 2) {
      mb.box(x, archY - 0.52, BRIDGE_Z, 0.30, 0.46, 0.88, stoneDark, MAT_STONE, 0, 0, 0.8);
    }
  }

  // Stone watchtower
  const [tx, ty, tz] = TOWER_POS;
  mb.cylinder(tx, ty - 0.45, tz, 1.52, 1.38, 0.85, 14, stoneDark, MAT_STONE, 0, 0, true, false);
  mb.cylinder(tx, ty + 0.38, tz, 1.28, 1.16, 3.65, 16, stoneMain, MAT_STONE, 0, 0, true, false);
  mb.cylinder(tx, ty + 3.95, tz, 1.24, 1.42, 0.34, 16, stoneDark, MAT_STONE, 0, 0, true, true);
  mb.cylinder(tx, ty + 4.29, tz, 1.42, 1.42, 0.36, 16, stoneMain, MAT_STONE, 0, 0, true, false);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    mb.box(tx + Math.cos(a) * 1.30, ty + 4.82, tz + Math.sin(a) * 1.30, 0.24, 0.22, 0.16, stoneMain, MAT_STONE, -a, 0, 1.0);
  }
  mb.cylinder(tx, ty + 4.55, tz, 1.66, 0.0, 2.75, 16, [0.74, 0.24, 0.18], MAT_CLOTH, 0, 0, false, true);
  mb.cylinder(tx, ty + 7.20, tz, 0.04, 0.025, 1.15, 6, [0.32, 0.26, 0.22], MAT_WOOD, 0, 0, true, false);

  const doorA = 0.65;
  const dxD = Math.sin(doorA), dzD = Math.cos(doorA);
  mb.box(tx + dxD * 1.24, ty + 0.95, tz + dzD * 1.24, 0.42, 0.62, 0.16, [0.36, 0.21, 0.13], MAT_WOOD, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.30, ty + 1.62, tz + dzD * 1.30, 0.50, 0.10, 0.20, stoneDark, MAT_STONE, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.48, ty + 0.36, tz + dzD * 1.48, 0.58, 0.12, 0.36, stoneDark, MAT_STONE, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.18, ty + 2.75, tz + dzD * 1.18, 0.30, 0.44, 0.12, [1.0, 0.72, 0.26], MAT_EMISSIVE, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.26, ty + 2.28, tz + dzD * 1.26, 0.38, 0.08, 0.18, stoneDark, MAT_STONE, -doorA, 0, 1.0);
  mb.box(tx + 1.16, ty + 3.15, tz + 0.15, 0.12, 0.38, 0.26, [1.0, 0.68, 0.22], MAT_EMISSIVE, 0, 0, 1.0);

  // Campfire pit, logs, bench, lantern post
  const [fx, fy, fz] = FIRE_POS;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const rx = fx + Math.cos(a) * 0.62, rz = fz + Math.sin(a) * 0.62;
    mb.sphere(rx, terrainHeight(rx, rz) + 0.10, rz, 0.18, 0.13, 0.16, 7, 5, i % 2 ? stoneMain : stoneDark, MAT_STONE, 0, 0.25, rng);
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    mb.box(fx + Math.cos(a) * 0.16, fy + 0.11, fz + Math.sin(a) * 0.16, 0.38, 0.07, 0.08, [0.30, 0.18, 0.12], MAT_WOOD, a, 0, 1.0);
  }
  mb.cylinder(fx, fy + 0.02, fz, 0.42, 0.36, 0.08, 10, [1.0, 0.42, 0.10], MAT_EMISSIVE, 0, 0, true, false);

  const [bx, bz] = BENCH_POS;
  mb.box(bx, terrainHeight(bx, bz) + 0.22, bz, 0.72, 0.18, 0.24, [0.40, 0.25, 0.15], MAT_WOOD, 0.65, 0, 1.0);

  const [lx, lz] = LANTERN_POS;
  const ly = terrainHeight(lx, lz);
  mb.cylinder(lx, ly - 0.1, lz, 0.09, 0.07, 2.35, 8, [0.34, 0.22, 0.14], MAT_WOOD, 0, 0, true, false);
  mb.box(lx - 0.34, ly + 2.15, lz, 0.42, 0.06, 0.06, [0.34, 0.22, 0.14], MAT_WOOD, 0, 0, 1.0);
  mb.box(lx - 0.66, ly + 1.82, lz, 0.14, 0.20, 0.14, [1.0, 0.78, 0.30], MAT_EMISSIVE, 0, 0, 1.0);
  mb.box(lx - 0.66, ly + 2.04, lz, 0.19, 0.05, 0.19, [0.18, 0.18, 0.22], MAT_STONE, 0, 0, 1.0);

  // Pine and oak perimeter
  for (const [px, pz, sc] of PINES) {
    const py = terrainHeight(px, pz) - 0.12;
    mb.cylinder(px, py, pz, 0.22 * sc, 0.13 * sc, 1.45 * sc, 8, [0.34, 0.21, 0.14], MAT_WOOD, 0, 0.08, false, false);
    const tint = (rng() - 0.5) * 0.06;
    const c1 = [0.11 + tint, 0.33 + tint, 0.20 + tint * 0.5];
    const c2 = [0.14 + tint, 0.40 + tint, 0.23 + tint * 0.5];
    const c3 = [0.18 + tint, 0.47 + tint, 0.26 + tint * 0.5];
    mb.cylinder(px, py + 1.05 * sc, pz, 1.48 * sc, 0.0, 1.95 * sc, 9, c1, MAT_FOLIAGE, 0.12, 0.38, false, true);
    mb.cylinder(px, py + 2.15 * sc, pz, 1.18 * sc, 0.0, 1.85 * sc, 9, c2, MAT_FOLIAGE, 0.30, 0.65, false, true);
    mb.cylinder(px, py + 3.15 * sc, pz, 0.84 * sc, 0.0, 1.65 * sc, 9, c3, MAT_FOLIAGE, 0.55, 0.95, false, true);
  }

  for (const [ox, oz, sc, fCol] of OAKS) {
    const oy = terrainHeight(ox, oz) - 0.10;
    mb.cylinder(ox, oy, oz, 0.26 * sc, 0.18 * sc, 2.05 * sc, 8, [0.36, 0.23, 0.16], MAT_WOOD, 0, 0.10, true, false);
    mb.sphere(ox, oy + 2.65 * sc, oz, 1.38 * sc, 1.05 * sc, 1.32 * sc, 10, 7, fCol, MAT_FOLIAGE, 0.72, 0.18, rng);
    mb.sphere(ox + 0.65 * sc, oy + 2.35 * sc, oz + 0.42 * sc, 0.88 * sc, 0.72 * sc, 0.85 * sc, 8, 6, fCol, MAT_FOLIAGE, 0.82, 0.16, rng);
    mb.sphere(ox - 0.58 * sc, oy + 2.42 * sc, oz - 0.35 * sc, 0.82 * sc, 0.68 * sc, 0.80 * sc, 8, 6, fCol, MAT_FOLIAGE, 0.80, 0.16, rng);
  }

  // Boulders and wildflower tufts
  for (const [rx, rz, rs] of ROCKS) {
    const ry = terrainHeight(rx, rz);
    mb.sphere(rx, ry + rs * 0.42, rz, rs * 1.15, rs * 0.72, rs * 0.95, 8, 6, rng() > 0.4 ? stoneMain : stoneDark, MAT_STONE, 0, 0.26, rng);
  }

  for (const [fx2, fz2, cIdx] of FLOWERS) {
    const fy2 = terrainHeight(fx2, fz2);
    mb.sphere(fx2, fy2 + 0.12, fz2, 0.11, 0.08, 0.11, 6, 4, FLOWER_COLS[cIdx], MAT_FOLIAGE, 0.45);
  }

  return mb.finish();
}

// ============================================================================
// 2. DYNAMIC ANIMATED 3D MESH (Knight, banner, campfire flames, embers, fireflies)
// Accepts a reusable MeshBuilder so smooth and voxel sides cache independently.
// ============================================================================
const fallbackDynBuilder = new MeshBuilder(2400);

export function buildDynamicClearingMesh(t, voxelMode = false, targetBuilder = fallbackDynBuilder) {
  targetBuilder.reset();

  const k = knightPoseAt(t);
  const c = Math.cos(k.yaw), s = Math.sin(k.yaw);
  const toW = (lx, ly, lz) => [k.x + lx * c + lz * s, k.y + ly, k.z - lx * s + lz * c];

  const bob = Math.abs(Math.sin(k.stride)) * 0.055;
  const legSwing = Math.sin(k.stride) * 0.24;
  const armSwing = -Math.sin(k.stride) * 0.20;

  const armorCol  = [0.68, 0.73, 0.82];
  const armorDark = [0.28, 0.32, 0.40];
  const cloakCol  = [0.80, 0.18, 0.22];
  const plumeCol  = [0.96, 0.76, 0.22];
  const lanternCol = [1.0, 0.80, 0.34];

  if (voxelMode) {
    const vBox = (lx, ly, lz, hx, hy, hz, col, mat) => {
      const p = toW(lx, ly + bob, lz);
      targetBuilder.box(p[0], p[1], p[2], hx, hy, hz, col, mat, -k.yaw, 0, 1.0);
    };
    vBox(-0.15, 0.26,  legSwing, 0.11, 0.26, 0.11, armorDark, MAT_CLOTH);
    vBox( 0.15, 0.26, -legSwing, 0.11, 0.26, 0.11, armorDark, MAT_CLOTH);
    vBox( 0.00, 0.80, 0.00, 0.26, 0.30, 0.18, armorCol, MAT_CLOTH);
    vBox( 0.00, 0.76, -0.24 - Math.sin(t * 6.0) * 0.04, 0.26, 0.34, 0.07, cloakCol, MAT_CLOTH);
    vBox( 0.00, 1.32, 0.00, 0.22, 0.22, 0.22, armorCol, MAT_CLOTH);
    vBox( 0.00, 1.56, -0.04, 0.07, 0.12, 0.18, plumeCol, MAT_CLOTH);
    vBox(-0.34, 0.82, armSwing, 0.09, 0.24, 0.09, armorCol, MAT_CLOTH);
    vBox( 0.34, 0.86, 0.16, 0.09, 0.22, 0.09, armorCol, MAT_CLOTH);
    vBox( 0.38, 0.86, 0.42, 0.04, 0.62, 0.04, [0.42, 0.26, 0.14], MAT_WOOD);
    vBox( 0.38, 1.52, 0.42, 0.13, 0.14, 0.13, lanternCol, MAT_EMISSIVE);
  } else {
    const part = (lx, ly, lz, hx, hy, hz, col, mat) => {
      const p = toW(lx, ly + bob, lz);
      targetBuilder.box(p[0], p[1], p[2], hx, hy, hz, col, mat, -k.yaw, 0, 1.0);
    };
    part(-0.14, 0.26,  legSwing, 0.09, 0.26, 0.11, armorDark, MAT_CLOTH);
    part( 0.14, 0.26, -legSwing, 0.09, 0.26, 0.11, armorDark, MAT_CLOTH);
    part( 0.00, 0.80, 0.00, 0.24, 0.30, 0.16, armorCol, MAT_CLOTH);
    part(-0.31, 0.98, 0.00, 0.11, 0.10, 0.14, armorCol, MAT_CLOTH);
    part( 0.31, 0.98, 0.00, 0.11, 0.10, 0.14, armorCol, MAT_CLOTH);
    const capeWave = Math.sin(k.stride * 1.1) * 0.08;
    part( 0.00, 0.72, -0.22 - capeWave * 0.5, 0.25, 0.36, 0.05, cloakCol, MAT_CLOTH);
    part( 0.00, 0.36, -0.30 - capeWave,       0.28, 0.22, 0.05, cloakCol, MAT_CLOTH);
    const headP = toW(0.0, 1.30 + bob, 0.02);
    targetBuilder.sphere(headP[0], headP[1], headP[2], 0.20, 0.22, 0.21, 8, 6, armorCol, MAT_CLOTH);
    part( 0.00, 1.30, 0.18, 0.14, 0.04, 0.05, [0.09, 0.10, 0.14], MAT_STONE);
    part( 0.00, 1.54, -0.04, 0.06, 0.11, 0.20, plumeCol, MAT_CLOTH);
    part(-0.34, 0.76, armSwing, 0.075, 0.23, 0.085, armorDark, MAT_CLOTH);
    part( 0.34, 0.80, 0.16,     0.075, 0.21, 0.085, armorDark, MAT_CLOTH);
    part( 0.38, 0.84, 0.42,     0.032, 0.68, 0.032, [0.42, 0.26, 0.14], MAT_WOOD);
    const lanP = toW(0.38, 1.54 + bob, 0.42);
    targetBuilder.sphere(lanP[0], lanP[1], lanP[2], 0.13, 0.15, 0.13, 7, 5, lanternCol, MAT_EMISSIVE);
  }

  // Watchtower pennant banner
  const [tx, ty, tz] = TOWER_POS;
  for (let i = 0; i < 4; i++) {
    const f0 = i / 4, f1 = (i + 1) / 4;
    const x0 = tx + f0 * 1.15, x1 = tx + f1 * 1.15;
    const z0 = tz + Math.sin(t * 5.2 - f0 * 3.2) * 0.14 * f0;
    const z1 = tz + Math.sin(t * 5.2 - f1 * 3.2) * 0.14 * f1;
    const yTop = ty + 8.22;
    const h0 = 0.36 * (1.0 - f0 * 0.55), h1 = 0.36 * (1.0 - f1 * 0.55);
    targetBuilder.quad(
      [x0, yTop - h0, z0], [x1, yTop - h1, z1],
      [x1, yTop, z1],      [x0, yTop, z0],
      [f0, 0], [f1, 0], [f1, 1], [f0, 1],
      [0.86, 0.20, 0.24], MAT_CLOTH
    );
  }

  // Campfire flames and rising embers
  const [fx, fy, fz] = FIRE_POS;
  const tongues = [
    [ 0.00,  0.00, 0.34, 0.88, [1.0, 0.72, 0.18], 0.0],
    [-0.14,  0.08, 0.24, 0.64, [1.0, 0.42, 0.08], 1.7],
    [ 0.14, -0.06, 0.23, 0.60, [1.0, 0.50, 0.10], 3.1],
    [ 0.02,  0.13, 0.20, 0.52, [1.0, 0.90, 0.45], 4.6],
  ];
  for (const [ox, oz, rad, h, col, ph] of tongues) {
    const flick = 0.82 + 0.26 * Math.sin(t * 9.5 + ph) + 0.12 * Math.cos(t * 17.0 + ph * 2.1);
    const leanX = Math.sin(t * 6.5 + ph) * 0.07;
    if (voxelMode) {
      targetBuilder.box(fx + ox + leanX, fy + 0.12 + h * flick * 0.42, fz + oz, rad * 0.55, h * flick * 0.45, rad * 0.55, col, MAT_EMISSIVE);
    } else {
      targetBuilder.cylinder(fx + ox + leanX * 0.4, fy + 0.08, fz + oz, rad * 0.78, 0.0, h * flick, 6, col, MAT_EMISSIVE, 0, 0, false, false);
    }
  }

  for (let i = 0; i < 12; i++) {
    const p = ((t * 0.52 + i / 12) % 1.0);
    const a = i * 2.399 + t * 1.4;
    const r = 0.14 + p * 0.42;
    const ex = fx + Math.cos(a) * r;
    const ey = fy + 0.35 + p * 2.45;
    const ez = fz + Math.sin(a) * r;
    const sz = 0.042 * (1.0 - p * 0.65);
    targetBuilder.box(ex, ey, ez, sz, sz, sz, [1.0, 0.76 - p * 0.4, 0.22], MAT_EMISSIVE);
  }

  for (let i = 0; i < 14; i++) {
    const a = t * (0.28 + (i % 4) * 0.08) + i * 1.9;
    const rad = 1.6 + (i % 5) * 1.15;
    const x = Math.cos(a) * rad + Math.sin(t * 0.7 + i) * 0.4;
    const z = Math.sin(a * 0.85) * rad;
    const y = Math.max(WATER_LEVEL + 0.45, terrainHeight(x, z) + 0.55) + Math.sin(t * 2.2 + i * 2.1) * 0.35;
    const pulse = 0.45 + 0.55 * Math.sin(t * 3.8 + i * 2.7);
    const sz = 0.045 * (0.7 + 0.5 * pulse);
    targetBuilder.box(x, y, z, sz, sz, sz, [0.92 * pulse, 1.0 * pulse, 0.42 * pulse], MAT_EMISSIVE);
  }

  return {
    data: targetBuilder.data.subarray(0, targetBuilder.verts * STRIDE_FLOATS),
    vertexCount: targetBuilder.verts,
    knightLanternPos: toW(0.38, 1.54 + bob, 0.42),
  };
}

// ============================================================================
// 3. FACE-CULLED 3D VOXEL MESH MATCHING THE FULL SMOOTH CLEARING 1:1
// ============================================================================
export function buildVoxelClearingMesh() {
  const VS = 0.30;
  const GX = 74, GY = 34, GZ = 74; // Covers [-11.1 .. +11.1] XZ, matching TERRAIN_HALF = 11.0
  const OX = -GX * 0.5 * VS, OY = -1.2, OZ = -GZ * 0.5 * VS;

  const PAL = [
    null,
    { col: [0.22, 0.46, 0.21], mat: MAT_GRASS },    // 1: Meadow grass
    { col: [0.36, 0.26, 0.18], mat: MAT_GRASS },    // 2: Dirt / bank
    { col: [0.14, 0.44, 0.62], mat: MAT_WATER },    // 3: Stream water
    { col: [0.54, 0.52, 0.50], mat: MAT_STONE },    // 4: Dressed stone
    { col: [0.38, 0.37, 0.38], mat: MAT_STONE },    // 5: Dark stone
    { col: [0.76, 0.24, 0.18], mat: MAT_CLOTH },    // 6: Red terracotta roof
    { col: [0.36, 0.22, 0.14], mat: MAT_WOOD },     // 7: Timber / bark
    { col: [0.14, 0.38, 0.22], mat: MAT_FOLIAGE },  // 8: Pine emerald
    { col: [0.20, 0.48, 0.26], mat: MAT_FOLIAGE },  // 9: Bright oak / pine
    { col: [0.74, 0.39, 0.16], mat: MAT_FOLIAGE },  // 10: Autumn amber oak
    { col: [1.00, 0.72, 0.24], mat: MAT_EMISSIVE }, // 11: Glowing lantern / window
    { col: [1.00, 0.44, 0.10], mat: MAT_EMISSIVE }, // 12: Campfire coals
    { col: [0.95, 0.75, 0.22], mat: MAT_FOLIAGE },  // 13: Yellow flower
    { col: [0.92, 0.35, 0.48], mat: MAT_FOLIAGE },  // 14: Rose flower
    { col: [0.55, 0.78, 0.96], mat: MAT_FOLIAGE },  // 15: Blue flower
  ];

  const grid = new Uint8Array(GX * GY * GZ);
  const idx = (ix, iy, iz) => (iy * GZ + iz) * GX + ix;
  const setV = (ix, iy, iz, v) => {
    if (ix >= 0 && ix < GX && iy >= 0 && iy < GY && iz >= 0 && iz < GZ) grid[idx(ix, iy, iz)] = v;
  };
  const setWorld = (wx, wy, wz, v) => {
    setV(Math.floor((wx - OX) / VS), Math.floor((wy - OY) / VS), Math.floor((wz - OZ) / VS), v);
  };

  // A. Terrain & stream voxels across the full clearing footprint
  for (let iz = 0; iz < GZ; iz++) {
    const wz = OZ + (iz + 0.5) * VS;
    for (let ix = 0; ix < GX; ix++) {
      const wx = OX + (ix + 0.5) * VS;
      const h = terrainHeight(wx, wz);
      const topIy = Math.floor((h - OY) / VS);
      const waterIy = Math.floor((WATER_LEVEL - OY) / VS);
      const dStream = Math.abs(wx - streamCenterX(wz));
      const topMat = dStream < 1.35 ? 2 : 1;
      for (let iy = 0; iy <= Math.min(topIy, GY - 1); iy++) {
        setV(ix, iy, iz, iy === topIy ? topMat : 2);
      }
      if (topIy < waterIy) {
        for (let iy = Math.max(0, topIy + 1); iy <= waterIy; iy++) setV(ix, iy, iz, 3);
      }
    }
  }

  // B. Stone arch bridge
  for (let dx = -1.95; dx <= 1.95; dx += VS * 0.75) {
    const u = (dx + 1.95) / 3.90;
    const archY = 0.04 + 0.52 * Math.sin(u * Math.PI);
    for (let dz = -0.82; dz <= 0.82; dz += VS * 0.8) {
      setWorld(BRIDGE_CX + dx, archY - 0.10, BRIDGE_Z + dz, Math.abs(dz) > 0.62 ? 5 : 4);
      if (Math.abs(dz) > 0.62) setWorld(BRIDGE_CX + dx, archY + 0.16, BRIDGE_Z + dz, 4);
    }
  }

  // C. Watchtower
  const [tx, ty, tz] = TOWER_POS;
  for (let h = -0.4; h <= 4.6; h += VS) {
    const r = h > 4.0 ? 1.42 : (h < 0.4 ? 1.48 : 1.24);
    for (let dz = -r; dz <= r; dz += VS * 0.75) {
      for (let dx = -r; dx <= r; dx += VS * 0.75) {
        const d = Math.hypot(dx, dz);
        if (d <= r && d >= r - 0.45) setWorld(tx + dx, ty + h, tz + dz, (Math.floor(h / VS) % 2) ? 4 : 5);
      }
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    setWorld(tx + Math.cos(a) * 1.30, ty + 4.82, tz + Math.sin(a) * 1.30, 4);
  }
  for (let h = 0; h < 2.85; h += VS) {
    const r = Math.max(0.15, 1.66 * (1.0 - h / 2.85));
    for (let dz = -r; dz <= r; dz += VS * 0.75) {
      for (let dx = -r; dx <= r; dx += VS * 0.75) {
        if (Math.hypot(dx, dz) <= r) setWorld(tx + dx, ty + 4.60 + h, tz + dz, 6);
      }
    }
  }
  for (let h = 0; h < 1.15; h += VS) setWorld(tx, ty + 7.20 + h, tz, 7);
  setWorld(tx + 0.76, ty + 2.72, tz + 0.94, 11);
  setWorld(tx + 0.76, ty + 3.00, tz + 0.94, 11);
  setWorld(tx + 1.15, ty + 3.12, tz + 0.15, 11);
  setWorld(tx + 0.78, ty + 0.75, tz + 0.96, 7);
  setWorld(tx + 0.78, ty + 1.05, tz + 0.96, 7);

  // D. Campfire stone ring, coals, log bench, and bridge lantern post
  const [fx, fy, fz] = FIRE_POS;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    setWorld(fx + Math.cos(a) * 0.62, fy + 0.08, fz + Math.sin(a) * 0.62, 5);
  }
  setWorld(fx, fy + 0.05, fz, 12);

  const [bx, bz] = BENCH_POS;
  const by = terrainHeight(bx, bz);
  const bc = Math.cos(0.65), bs = Math.sin(0.65);
  for (let dl = -0.60; dl <= 0.60; dl += VS * 0.8) {
    setWorld(bx + dl * bc, by + 0.18, bz + dl * bs, 7);
  }

  const [lx, lz] = LANTERN_POS;
  const ly = terrainHeight(lx, lz);
  for (let h = 0; h < 2.2; h += VS) setWorld(lx, ly + h, lz, 7);
  setWorld(lx - 0.3, ly + 2.1, lz, 7);
  setWorld(lx - 0.6, ly + 2.1, lz, 7);
  setWorld(lx - 0.6, ly + 1.8, lz, 11);

  // E. All 12 pines from shared PINES list
  PINES.forEach(([px, pz, sc], idxP) => {
    const py = terrainHeight(px, pz);
    const trunkH = 1.45 * sc;
    const colId = idxP % 2 === 0 ? 8 : 9;
    for (let h = 0; h < trunkH; h += VS) setWorld(px, py + h, pz, 7);
    for (let h = 0; h < 3.6 * sc; h += VS) {
      const r = Math.max(0.15, (1.42 * sc) * (1.0 - h / (3.8 * sc)));
      for (let dz = -r; dz <= r; dz += VS) {
        for (let dx = -r; dx <= r; dx += VS) {
          if (Math.hypot(dx, dz) <= r) setWorld(px + dx, py + trunkH * 0.72 + h, pz + dz, colId);
        }
      }
    }
  });

  // F. All 4 broadleaf oaks from shared OAKS list
  for (const [ox, oz, sc, fCol] of OAKS) {
    const oy = terrainHeight(ox, oz);
    const trunkH = 2.0 * sc;
    const colId = fCol[0] > 0.5 ? 10 : 9;
    for (let h = 0; h < trunkH; h += VS) setWorld(ox, oy + h, oz, 7);
    for (let dy = -0.95 * sc; dy <= 1.05 * sc; dy += VS) {
      for (let dz = -1.35 * sc; dz <= 1.35 * sc; dz += VS) {
        for (let dx = -1.35 * sc; dx <= 1.35 * sc; dx += VS) {
          if (dx * dx + dy * dy * 1.45 + dz * dz <= 1.55 * sc * sc) {
            setWorld(ox + dx, oy + trunkH + 0.65 * sc + dy, oz + dz, colId);
          }
        }
      }
    }
  }

  // G. All 8 mossy boulders from shared ROCKS list + wildflowers
  ROCKS.forEach(([rx, rz, rs], i) => {
    const ry = terrainHeight(rx, rz);
    const matIdx = i % 2 === 0 ? 4 : 5;
    for (let dy = 0; dy <= rs * 0.9; dy += VS * 0.8) {
      for (let dz = -rs; dz <= rs; dz += VS * 0.8) {
        for (let dx = -rs; dx <= rs; dx += VS * 0.8) {
          if (dx * dx + dy * dy * 1.8 + dz * dz <= rs * rs) {
            setWorld(rx + dx, ry + dy + 0.08, rz + dz, matIdx);
          }
        }
      }
    }
  });

  for (const [fx2, fz2, cIdx] of FLOWERS) {
    setWorld(fx2, terrainHeight(fx2, fz2) + 0.16, fz2, 13 + cIdx);
  }

  // Emit only exposed voxel faces
  const mb = new MeshBuilder(36000);
  const dirs = [
    [ 1, 0, 0, [[1,0,1],[1,0,0],[1,1,0],[1,1,1]], 0.92],
    [-1, 0, 0, [[0,0,0],[0,0,1],[0,1,1],[0,1,0]], 0.86],
    [ 0, 1, 0, [[0,1,1],[1,1,1],[1,1,0],[0,1,0]], 1.00],
    [ 0,-1, 0, [[0,0,0],[1,0,0],[1,0,1],[0,0,1]], 0.65],
    [ 0, 0, 1, [[0,0,1],[1,0,1],[1,1,1],[0,1,1]], 0.96],
    [ 0, 0,-1, [[1,0,0],[0,0,0],[0,1,0],[1,1,0]], 0.84],
  ];

  for (let iy = 0; iy < GY; iy++) {
    const wy = OY + iy * VS;
    for (let iz = 0; iz < GZ; iz++) {
      const wz = OZ + iz * VS;
      for (let ix = 0; ix < GX; ix++) {
        const v = grid[idx(ix, iy, iz)];
        if (!v) continue;
        const wx = OX + ix * VS;
        const pal = PAL[v];
        const shadeVar = 0.95 + (((ix * 13 + iy * 7 + iz * 17) & 7) / 7) * 0.10;
        for (const [dx, dy, dz, corners, faceAo] of dirs) {
          const nx = ix + dx, ny = iy + dy, nz = iz + dz;
          const occ = (nx >= 0 && nx < GX && ny >= 0 && ny < GY && nz >= 0 && nz < GZ) ? grid[idx(nx, ny, nz)] : 0;
          if (occ && !(v !== 3 && occ === 3)) continue;
          const col = [pal.col[0] * faceAo * shadeVar, pal.col[1] * faceAo * shadeVar, pal.col[2] * faceAo * shadeVar];
          const p0 = [wx + corners[0][0] * VS, wy + corners[0][1] * VS, wz + corners[0][2] * VS];
          const p1 = [wx + corners[1][0] * VS, wy + corners[1][1] * VS, wz + corners[1][2] * VS];
          const p2 = [wx + corners[2][0] * VS, wy + corners[2][1] * VS, wz + corners[2][2] * VS];
          const p3 = [wx + corners[3][0] * VS, wy + corners[3][1] * VS, wz + corners[3][2] * VS];
          const n = [dx, dy, dz];
          const sw = pal.mat === MAT_FOLIAGE ? 0.35 : 0.0;
          mb.tri(p0, p1, p2, n, n, n, [0, 0], [1, 0], [1, 1], col, pal.mat, sw, sw, sw);
          mb.tri(p0, p2, p3, n, n, n, [0, 0], [1, 1], [0, 1], col, pal.mat, sw, sw, sw);
        }
      }
    }
  }
  return mb.finish();
}
