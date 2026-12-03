// 100% Real 3D WebGL2 Twilight Forest Clearing ("Leśna Polana o Zmierzchu")
// Builds BOTH:
//   1) Full sculpted 3D triangle mesh (terrain, winding stream, stone arch bridge, watchtower
//      with red conical roof & glowing window, campfire, swaying pine/oak forest, lantern post,
//      boulders, and animated walking knight + flames + embers + fireflies).
//   2) True 3D face-culled Voxel cube mesh of the exact same scene for the Voxel style!
//
// Vertex layout (15 floats / 60 bytes, non-indexed for exact barycentric wireframe & flat facets):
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

// Shared terrain heightfield & winding stream centerline (used by both smooth 3D and Voxel 3D!)
export function streamCenterX(z) {
  return 0.65 * Math.sin(z * 0.34 + 0.35) - 0.25;
}

export function terrainHeight(x, z) {
  const sx = streamCenterX(z);
  const dStream = Math.abs(x - sx);
  // Smooth carved brook bed
  const riverCut = -0.58 * Math.exp(-(dStream * dStream) / 1.55);
  // Gentle mound behind-left for the medieval watchtower (-2.85, -2.55)
  const dxT = x + 2.85, dzT = z + 2.55;
  const towerKnoll = 0.62 * Math.exp(-(dxT * dxT + dzT * dzT) / 9.5);
  // Soft rolling clearing hills around perimeter
  const r2 = x * x + z * z;
  const rimRise = Math.max(0, (Math.sqrt(r2) - 5.2)) * 0.14;
  const undul = 0.16 * Math.sin(x * 0.42 + 0.7) * Math.cos(z * 0.38 - 0.5)
              + 0.08 * Math.sin(x * 0.95 - z * 0.85);
  // Flatten gently around campfire (2.15, 1.35)
  const dxF = x - 2.15, dzF = z - 1.35;
  const fireFlat = Math.exp(-(dxF * dxF + dzF * dzF) / 3.2);
  const raw = riverCut + towerKnoll + rimRise + undul * (1.0 - fireFlat * 0.7);
  return raw;
}

export const WATER_LEVEL = -0.17;
export const TOWER_POS   = [-2.85, 0.56, -2.55];
export const FIRE_POS    = [2.15, 0.06, 1.35];
export const BRIDGE_Z    = 0.20;

// Dynamic walking path for the 3D Traveler / Knight (scenic closed loop crossing the stone bridge!)
export function knightPoseAt(t) {
  // Smooth closed loop: crosses bridge (-X -> +X), curves past campfire, loops back behind bridge
  const ang = t * 0.36;
  const x = Math.cos(ang) * 3.15 + 0.15;
  const z = Math.sin(ang) * 2.55 + 0.35;
  // Derivative for facing direction
  const dx = -Math.sin(ang) * 3.15 * 0.36;
  const dz =  Math.cos(ang) * 2.55 * 0.36;
  const yaw = Math.atan2(dx, dz);

  let y = terrainHeight(x, z);
  // Walk smoothly over the arched stone bridge when near the stream!
  const sx = streamCenterX(z);
  const dStream = Math.abs(x - sx);
  if (Math.abs(z - BRIDGE_Z) < 1.05 && dStream < 1.95) {
    const u = clamp(1.0 - dStream / 1.95, 0, 1);
    const bridgeDeckY = 0.05 + 0.52 * Math.sin(u * Math.PI * 0.5);
    y = Math.max(y, bridgeDeckY);
  } else {
    y = Math.max(y, WATER_LEVEL + 0.06);
  }
  const stride = t * 5.2;
  return { x, y, z, yaw, stride };
}

// Lightweight growable triangle mesh builder
class MeshBuilder {
  constructor(initialCap = 4096) {
    this.data = new Float32Array(initialCap * STRIDE_FLOATS);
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

  // Oriented box centered at (cx, cy, cz) with half-extents (hx, hy, hz) and optional Y rotation
  box(cx, cy, cz, hx, hy, hz, col, matId, ry = 0, sway = 0, uvScale = 1.0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const xf = (x, y, z) => [cx + x * c - z * s, cy + y, cz + x * s + z * c];
    const pts = [
      xf(-hx, -hy,  hz), xf( hx, -hy,  hz), xf( hx,  hy,  hz), xf(-hx,  hy,  hz), // front +Z
      xf( hx, -hy, -hz), xf(-hx, -hy, -hz), xf(-hx,  hy, -hz), xf( hx,  hy, -hz), // back -Z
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

  // Tapered cylinder / cone frustum along Y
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
        this.tri(topC, p2, p3, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0.5, 0.5], [0.5 + c1 * 0.5, 0.5 + s1 * 0.5], [0.5 + c0 * 0.5, 0.5 + s0 * 0.5], col, matId, swayTop, swayTop, swayTop);
      }
      if (capBot && rBot > 0.002) {
        const botC = [cx, y0, cz];
        this.tri(botC, p0, p1, [0, -1, 0], [0, -1, 0], [0, -1, 0], [0.5, 0.5], [0.5 + c0 * 0.5, 0.5 + s0 * 0.5], [0.5 + c1 * 0.5, 0.5 + s1 * 0.5], col, matId, swayBot, swayBot, swayBot);
      }
    }
  }

  // Faceted sphere / rocky boulder / leafy crown cluster
  sphere(cx, cy, cz, rx, ry, rz, segU, segV, col, matId, sway = 0, jitter = 0, rng = null) {
    const grid = [];
    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const phi = v * Math.PI;
      const row = [];
      for (let i = 0; i <= segU; i++) {
        const u = i / segU;
        const th = u * Math.PI * 2;
        const sp = Math.sin(phi), cp = Math.cos(phi);
        const dir = [sp * Math.cos(th), cp, sp * Math.sin(th)];
        const jit = (jitter > 0 && rng && j > 0 && j < segV && i < segU) ? (1.0 + (rng() - 0.5) * jitter) : 1.0;
        row.push([cx + dir[0] * rx * jit, cy + dir[1] * ry * jit, cz + dir[2] * rz * jit, dir]);
      }
      if (jitter > 0) row[segU] = row[0]; // Seamless seam wrap
      grid.push(row);
    }
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i + 1], d = grid[j + 1][i];
        const swA = sway * clamp((a[1] - (cy - ry)) / (2 * ry), 0, 1);
        const swB = sway * clamp((b[1] - (cy - ry)) / (2 * ry), 0, 1);
        const swC = sway * clamp((c[1] - (cy - ry)) / (2 * ry), 0, 1);
        const swD = sway * clamp((d[1] - (cy - ry)) / (2 * ry), 0, 1);
        if (j > 0) {
          this.tri(a, c, b, a[3], c[3], b[3], [i / segU, j / segV], [(i + 1) / segU, (j + 1) / segV], [(i + 1) / segU, j / segV], col, matId, swA, swC, swB);
        }
        if (j < segV - 1) {
          this.tri(a, d, c, a[3], d[3], c[3], [i / segU, j / segV], [i / segU, (j + 1) / segV], [(i + 1) / segU, (j + 1) / segV], col, matId, swA, swD, swC);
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

  // --- A. Undulating Grass Clearing Terrain + Stream Bed (38x38 grid over 22x22m) ---
  const N = 38, HALF = 11.0;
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

      // Color blend: mossy emerald meadow -> sandy/pebble riverbank -> worn dirt trail around bridge/fire!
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

  // --- B. Shimmering Twilight Stream Surface (curved strip following streamCenterX) ---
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

  // --- C. Curved Stone Arch Bridge across the Stream ---
  const bCx = streamCenterX(BRIDGE_Z);
  const bSpan = 3.85;
  const bSegs = 12;
  const stoneMain = [0.54, 0.52, 0.50];
  const stoneDark = [0.38, 0.37, 0.38];
  const woodPlank = [0.46, 0.30, 0.19];

  for (let i = 0; i < bSegs; i++) {
    const u0 = i / bSegs, u1 = (i + 1) / bSegs;
    const um = (u0 + u1) * 0.5;
    const x = bCx + (um - 0.5) * bSpan;
    const archY = 0.04 + 0.52 * Math.sin(um * Math.PI);
    const segW = bSpan / bSegs + 0.04;
    // Bridge deck timber/stone plank
    mb.box(x, archY - 0.09, BRIDGE_Z, segW * 0.52, 0.11, 0.86, i % 2 ? stoneMain : woodPlank, i % 2 ? MAT_STONE : MAT_WOOD, 0, 0, 0.8);
    // Low arched stone side parapets (front & back of bridge)
    for (const sz of [-0.82, 0.82]) {
      const hWall = (i === 0 || i === bSegs - 1) ? 0.36 : 0.26;
      mb.box(x, archY + hWall * 0.5, BRIDGE_Z + sz, segW * 0.50, hWall * 0.5, 0.11, (i + (sz > 0 ? 1 : 0)) % 2 ? stoneMain : stoneDark, MAT_STONE, 0, 0, 1.0);
    }
    // Bridge stone piers descending into water on ends
    if (i === 1 || i === bSegs - 2) {
      mb.box(x, archY - 0.52, BRIDGE_Z, 0.30, 0.46, 0.88, stoneDark, MAT_STONE, 0, 0, 0.8);
    }
  }

  // --- D. Picturesque Medieval Stone Watchtower / Forest Shrine ---
  const [tx, ty, tz] = TOWER_POS;
  // Wide stone plinth foundation
  mb.cylinder(tx, ty - 0.45, tz, 1.52, 1.38, 0.85, 14, stoneDark, MAT_STONE, 0, 0, true, false);
  // Main stone turret cylinder
  mb.cylinder(tx, ty + 0.38, tz, 1.28, 1.16, 3.65, 16, stoneMain, MAT_STONE, 0, 0, true, false);
  // Corbel overhang ring + parapet gallery
  mb.cylinder(tx, ty + 3.95, tz, 1.24, 1.42, 0.34, 16, stoneDark, MAT_STONE, 0, 0, true, true);
  mb.cylinder(tx, ty + 4.29, tz, 1.42, 1.42, 0.36, 16, stoneMain, MAT_STONE, 0, 0, true, false);
  // 8 Stone crenellated battlements around gallery top
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    mb.box(tx + Math.cos(a) * 1.30, ty + 4.82, tz + Math.sin(a) * 1.30, 0.24, 0.22, 0.16, stoneMain, MAT_STONE, -a, 0, 1.0);
  }
  // Steep conical terracotta-red shingled roof!
  mb.cylinder(tx, ty + 4.55, tz, 1.66, 0.0, 2.75, 16, [0.74, 0.24, 0.18], MAT_WOOD, 0, 0, false, true);
  // Spire flagpole
  mb.cylinder(tx, ty + 7.20, tz, 0.04, 0.025, 1.15, 6, [0.32, 0.26, 0.22], MAT_WOOD, 0, 0, true, false);
  // Arched wooden front door + stone lintel + doorstep facing clearing (+X, +Z)
  const doorA = 0.65;
  const dxD = Math.sin(doorA), dzD = Math.cos(doorA);
  mb.box(tx + dxD * 1.24, ty + 0.95, tz + dzD * 1.24, 0.42, 0.62, 0.16, [0.36, 0.21, 0.13], MAT_WOOD, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.30, ty + 1.62, tz + dzD * 1.30, 0.50, 0.10, 0.20, stoneDark, MAT_STONE, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.48, ty + 0.36, tz + dzD * 1.48, 0.58, 0.12, 0.36, stoneDark, MAT_STONE, -doorA, 0, 1.0);
  // Glowing warm amber arched watchtower window + dark stone sill!
  mb.box(tx + dxD * 1.18, ty + 2.75, tz + dzD * 1.18, 0.30, 0.44, 0.12, [1.0, 0.72, 0.26], MAT_EMISSIVE, -doorA, 0, 1.0);
  mb.box(tx + dxD * 1.26, ty + 2.28, tz + dzD * 1.26, 0.38, 0.08, 0.18, stoneDark, MAT_STONE, -doorA, 0, 1.0);
  // Second glowing side window facing right (+X)
  mb.box(tx + 1.16, ty + 3.15, tz + 0.15, 0.12, 0.38, 0.26, [1.0, 0.68, 0.22], MAT_EMISSIVE, 0, 0, 1.0);

  // --- E. Cozy Foreground Campfire Pit, Logs, Stump & Glowing Lantern Post ---
  const [fx, fy, fz] = FIRE_POS;
  // Ring of 9 river stones around firepit
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const rx = fx + Math.cos(a) * 0.62, rz = fz + Math.sin(a) * 0.62;
    mb.sphere(rx, terrainHeight(rx, rz) + 0.10, rz, 0.18, 0.13, 0.16, 7, 5, i % 2 ? stoneMain : stoneDark, MAT_STONE, 0, 0.25, rng);
  }
  // 5 crossed firewood logs + glowing coal bed
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    mb.box(fx + Math.cos(a) * 0.16, fy + 0.11, fz + Math.sin(a) * 0.16, 0.38, 0.07, 0.08, [0.30, 0.18, 0.12], MAT_WOOD, a, 0, 1.0);
  }
  mb.cylinder(fx, fy + 0.02, fz, 0.42, 0.36, 0.08, 10, [1.0, 0.42, 0.10], MAT_EMISSIVE, 0, 0, true, false);

  // Sitting log bench next to campfire
  const bx = fx + 1.55, bz = fz + 0.65;
  mb.box(bx, terrainHeight(bx, bz) + 0.22, bz, 0.72, 0.18, 0.24, [0.40, 0.25, 0.15], MAT_WOOD, 0.65, 0, 1.0);

  // Wooden bridge-side signpost with hanging glowing warm lantern!
  const lx = 1.55, lz = -0.82, ly = terrainHeight(lx, lz);
  mb.cylinder(lx, ly - 0.1, lz, 0.09, 0.07, 2.35, 8, [0.34, 0.22, 0.14], MAT_WOOD, 0, 0, true, false);
  mb.box(lx - 0.34, ly + 2.15, lz, 0.42, 0.06, 0.06, [0.34, 0.22, 0.14], MAT_WOOD, 0, 0, 1.0);
  mb.box(lx - 0.66, ly + 1.82, lz, 0.14, 0.20, 0.14, [1.0, 0.78, 0.30], MAT_EMISSIVE, 0, 0, 1.0);
  mb.box(lx - 0.66, ly + 2.04, lz, 0.19, 0.05, 0.19, [0.18, 0.18, 0.22], MAT_STONE, 0, 0, 1.0);

  // --- F. Lush Stylized Pine & Broadleaf Oak Forest Perimeter (with wind sway!) ---
  const pines = [
    [-6.6, -5.4, 1.30], [-5.2, -6.6, 1.18], [-1.2, -6.4, 1.35], [1.6, -6.2, 1.25],
    [4.6, -5.2, 1.32],  [6.4, -2.8, 1.22],  [6.6,  0.4, 1.15],  [5.8,  3.8, 1.08],
    [-6.8, -1.2, 1.20], [-6.4,  2.6, 1.12], [-4.5,  5.6, 1.05], [3.5, -3.2, 1.04],
  ];
  for (const [px, pz, sc] of pines) {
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

  // 4 Autumn-Golden / Emerald Broadleaf Oak Trees for warm twilight color contrast!
  const oaks = [
    [-5.0,  0.6, 1.12, [0.68, 0.34, 0.16]], // Warm sunset-amber autumn oak!
    [ 4.4, -1.6, 1.05, [0.22, 0.49, 0.24]], // Lush emerald oak
    [-0.5, -5.0, 1.16, [0.76, 0.44, 0.15]], // Golden maple behind bridge
    [ 4.8,  2.4, 0.96, [0.26, 0.52, 0.24]],
  ];
  for (const [ox, oz, sc, fCol] of oaks) {
    const oy = terrainHeight(ox, oz) - 0.10;
    mb.cylinder(ox, oy, oz, 0.26 * sc, 0.18 * sc, 2.05 * sc, 8, [0.36, 0.23, 0.16], MAT_WOOD, 0, 0.10, true, false);
    mb.sphere(ox, oy + 2.65 * sc, oz, 1.38 * sc, 1.05 * sc, 1.32 * sc, 10, 7, fCol, MAT_FOLIAGE, 0.72, 0.18, rng);
    mb.sphere(ox + 0.65 * sc, oy + 2.35 * sc, oz + 0.42 * sc, 0.88 * sc, 0.72 * sc, 0.85 * sc, 8, 6, fCol, MAT_FOLIAGE, 0.82, 0.16, rng);
    mb.sphere(ox - 0.58 * sc, oy + 2.42 * sc, oz - 0.35 * sc, 0.82 * sc, 0.68 * sc, 0.80 * sc, 8, 6, fCol, MAT_FOLIAGE, 0.80, 0.16, rng);
  }

  // --- G. Mossy River Boulders & Wildflower Tufts ---
  const rocks = [
    [-1.45, -1.55, 0.55], [1.15, 2.45, 0.48], [-1.85, 2.10, 0.52],
    [ 1.30, -2.85, 0.62], [-3.80, 2.30, 0.68], [3.55, 0.45, 0.46],
    [-0.20, -3.50, 0.40], [ 0.72, 3.65, 0.54],
  ];
  for (const [rx, rz, rs] of rocks) {
    const ry = terrainHeight(rx, rz);
    mb.sphere(rx, ry + rs * 0.42, rz, rs * 1.15, rs * 0.72, rs * 0.95, 8, 6, rng() > 0.4 ? stoneMain : stoneDark, MAT_STONE, 0, 0.26, rng);
  }

  // Scattered wildflower / mushroom accents around clearing
  const flowerCols = [[0.95, 0.75, 0.22], [0.92, 0.35, 0.48], [0.55, 0.78, 0.96]];
  for (let i = 0; i < 24; i++) {
    const a = rng() * Math.PI * 2;
    const rad = 2.0 + rng() * 4.5;
    const fx2 = Math.cos(a) * rad, fz2 = Math.sin(a) * rad;
    if (Math.abs(fx2 - streamCenterX(fz2)) < 1.3) continue;
    const fy2 = terrainHeight(fx2, fz2);
    const fc = flowerCols[i % flowerCols.length];
    mb.sphere(fx2, fy2 + 0.12, fz2, 0.11, 0.08, 0.11, 6, 4, fc, MAT_FOLIAGE, 0.45);
  }

  return mb.finish();
}

// ============================================================================
// 2. DYNAMIC ANIMATED 3D MESH (Walking Knight + Campfire Flames + Banner + Embers + Fireflies!)
// Rebuilt smoothly each frame (or stepped at 12fps in Claymation/Woodcut/Comic!)
// ============================================================================
const dynBuilder = new MeshBuilder(2400);

export function buildDynamicClearingMesh(t, voxelMode = false) {
  dynBuilder.verts = 0;

  // --- A. Animated Walking 3D Traveler / Knight ---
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
    // True Cubic Voxel Traveler!
    const vBox = (lx, ly, lz, hx, hy, hz, col, mat) => {
      const p = toW(lx, ly + bob, lz);
      dynBuilder.box(p[0], p[1], p[2], hx, hy, hz, col, mat, -k.yaw, 0, 1.0);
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
    // Smooth sculpted 3D Knight!
    const part = (lx, ly, lz, hx, hy, hz, col, mat) => {
      const p = toW(lx, ly + bob, lz);
      dynBuilder.box(p[0], p[1], p[2], hx, hy, hz, col, mat, -k.yaw, 0, 1.0);
    };
    // Swinging armored legs & boots
    part(-0.14, 0.26,  legSwing, 0.09, 0.26, 0.11, armorDark, MAT_CLOTH);
    part( 0.14, 0.26, -legSwing, 0.09, 0.26, 0.11, armorDark, MAT_CLOTH);
    // Steel cuirass torso + pauldrons
    part( 0.00, 0.80, 0.00, 0.24, 0.30, 0.16, armorCol, MAT_CLOTH);
    part(-0.31, 0.98, 0.00, 0.11, 0.10, 0.14, armorCol, MAT_CLOTH);
    part( 0.31, 0.98, 0.00, 0.11, 0.10, 0.14, armorCol, MAT_CLOTH);
    // Flowing animated crimson cloak behind shoulders
    const capeWave = Math.sin(k.stride * 1.1) * 0.08;
    part( 0.00, 0.72, -0.22 - capeWave * 0.5, 0.25, 0.36, 0.05, cloakCol, MAT_CLOTH);
    part( 0.00, 0.36, -0.30 - capeWave,       0.28, 0.22, 0.05, cloakCol, MAT_CLOTH);
    // Helmet + dark visor + golden plume
    const headP = toW(0.0, 1.30 + bob, 0.02);
    dynBuilder.sphere(headP[0], headP[1], headP[2], 0.20, 0.22, 0.21, 8, 6, armorCol, MAT_CLOTH);
    part( 0.00, 1.30, 0.18, 0.14, 0.04, 0.05, [0.09, 0.10, 0.14], MAT_STONE);
    part( 0.00, 1.54, -0.04, 0.06, 0.11, 0.20, plumeCol, MAT_CLOTH);
    // Swinging left arm + lantern staff in right hand
    part(-0.34, 0.76, armSwing, 0.075, 0.23, 0.085, armorDark, MAT_CLOTH);
    part( 0.34, 0.80, 0.16,     0.075, 0.21, 0.085, armorDark, MAT_CLOTH);
    part( 0.38, 0.84, 0.42,     0.032, 0.68, 0.032, [0.42, 0.26, 0.14], MAT_WOOD);
    const lanP = toW(0.38, 1.54 + bob, 0.42);
    dynBuilder.sphere(lanP[0], lanP[1], lanP[2], 0.13, 0.15, 0.13, 7, 5, lanternCol, MAT_EMISSIVE);
  }

  // --- B. Fluttering Watchtower Crimson Pennant Banner ---
  const [tx, ty, tz] = TOWER_POS;
  for (let i = 0; i < 4; i++) {
    const f0 = i / 4, f1 = (i + 1) / 4;
    const x0 = tx + f0 * 1.15, x1 = tx + f1 * 1.15;
    const z0 = tz + Math.sin(t * 5.2 - f0 * 3.2) * 0.14 * f0;
    const z1 = tz + Math.sin(t * 5.2 - f1 * 3.2) * 0.14 * f1;
    const yTop = ty + 8.22;
    const h0 = 0.36 * (1.0 - f0 * 0.55), h1 = 0.36 * (1.0 - f1 * 0.55);
    dynBuilder.quad(
      [x0, yTop - h0, z0], [x1, yTop - h1, z1],
      [x1, yTop, z1],      [x0, yTop, z0],
      [f0, 0], [f1, 0], [f1, 1], [f0, 1],
      [0.86, 0.20, 0.24], MAT_CLOTH
    );
  }

  // --- C. Animated 3D Campfire Flames & Rising Glowing Ember Sparks ---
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
      dynBuilder.box(fx + ox + leanX, fy + 0.12 + h * flick * 0.42, fz + oz, rad * 0.55, h * flick * 0.45, rad * 0.55, col, MAT_EMISSIVE);
    } else {
      dynBuilder.cylinder(fx + ox + leanX * 0.4, fy + 0.08, fz + oz, rad * 0.78, 0.0, h * flick, 6, col, MAT_EMISSIVE, 0, 0, false, false);
    }
  }

  // 12 Rising glowing ember sparks drifting upward from campfire
  for (let i = 0; i < 12; i++) {
    const p = ((t * 0.52 + i / 12) % 1.0);
    const a = i * 2.399 + t * 1.4;
    const r = 0.14 + p * 0.42;
    const ex = fx + Math.cos(a) * r;
    const ey = fy + 0.35 + p * 2.45;
    const ez = fz + Math.sin(a) * r;
    const sz = 0.042 * (1.0 - p * 0.65);
    dynBuilder.box(ex, ey, ez, sz, sz, sz, [1.0, 0.76 - p * 0.4, 0.22], MAT_EMISSIVE);
  }

  // 14 Gently orbiting twilight fireflies hovering over the brook & clearing!
  for (let i = 0; i < 14; i++) {
    const a = t * (0.28 + (i % 4) * 0.08) + i * 1.9;
    const rad = 1.6 + (i % 5) * 1.15;
    const x = Math.cos(a) * rad + Math.sin(t * 0.7 + i) * 0.4;
    const z = Math.sin(a * 0.85) * rad;
    const y = Math.max(WATER_LEVEL + 0.45, terrainHeight(x, z) + 0.55) + Math.sin(t * 2.2 + i * 2.1) * 0.35;
    const pulse = 0.45 + 0.55 * Math.sin(t * 3.8 + i * 2.7);
    const sz = 0.045 * (0.7 + 0.5 * pulse);
    dynBuilder.box(x, y, z, sz, sz, sz, [0.92 * pulse, 1.0 * pulse, 0.42 * pulse], MAT_EMISSIVE);
  }

  return {
    data: dynBuilder.data.subarray(0, dynBuilder.verts * STRIDE_FLOATS),
    vertexCount: dynBuilder.verts,
    knightLanternPos: toW(0.38, 1.54 + bob, 0.42),
  };
}

// ============================================================================
// 3. TRUE 3D VOXELIZED MESH OF THE EXACT SAME CLEARING (Face-Culled Cubic Voxels!)
// ============================================================================
export function buildVoxelClearingMesh() {
  const VS = 0.30; // 30 cm voxel cubes -> super readable Minecraft / Cube World look!
  const GX = 58, GY = 34, GZ = 58; // Covers [-8.7 .. +8.7] XZ, [-1.2 .. +9.0] Y
  const OX = -GX * 0.5 * VS, OY = -1.2, OZ = -GZ * 0.5 * VS;

  // Palette table: index 0 = empty, 1..N = { col, mat }
  const PAL = [
    null,
    { col: [0.22, 0.46, 0.21], mat: MAT_GRASS },   // 1: Meadow grass
    { col: [0.36, 0.26, 0.18], mat: MAT_GRASS },   // 2: Dirt / bank
    { col: [0.14, 0.44, 0.62], mat: MAT_WATER },   // 3: Stream water
    { col: [0.54, 0.52, 0.50], mat: MAT_STONE },   // 4: Dressed stone
    { col: [0.38, 0.37, 0.38], mat: MAT_STONE },   // 5: Dark stone
    { col: [0.76, 0.24, 0.18], mat: MAT_WOOD },    // 6: Red terracotta roof
    { col: [0.36, 0.22, 0.14], mat: MAT_WOOD },    // 7: Timber / bark
    { col: [0.14, 0.38, 0.22], mat: MAT_FOLIAGE }, // 8: Pine emerald
    { col: [0.20, 0.48, 0.26], mat: MAT_FOLIAGE }, // 9: Bright pine / oak
    { col: [0.74, 0.39, 0.16], mat: MAT_FOLIAGE }, // 10: Autumn amber oak
    { col: [1.00, 0.72, 0.24], mat: MAT_EMISSIVE },// 11: Glowing lantern / window
    { col: [1.00, 0.44, 0.10], mat: MAT_EMISSIVE },// 12: Campfire coals
  ];

  const grid = new Uint8Array(GX * GY * GZ);
  const idx = (ix, iy, iz) => (iy * GZ + iz) * GX + ix;
  const setV = (ix, iy, iz, v) => {
    if (ix >= 0 && ix < GX && iy >= 0 && iy < GY && iz >= 0 && iz < GZ) grid[idx(ix, iy, iz)] = v;
  };
  const setWorld = (wx, wy, wz, v) => {
    setV(Math.floor((wx - OX) / VS), Math.floor((wy - OY) / VS), Math.floor((wz - OZ) / VS), v);
  };

  // A. Terrain & stream voxels
  for (let iz = 0; iz < GZ; iz++) {
    const wz = OZ + (iz + 0.5) * VS;
    for (let ix = 0; ix < GX; ix++) {
      const wx = OX + (ix + 0.5) * VS;
      const th = terrainHeight(wx, wz);
      const topIy = Math.floor((th - OY) / VS);
      const waterIy = Math.floor((WATER_LEVEL - OY) / VS);
      const dStream = Math.abs(wx - streamCenterX(wz));
      const dFire = Math.hypot(wx - FIRE_POS[0], wz - FIRE_POS[2]);
      const onPath = Math.abs(wz - BRIDGE_Z) < 0.75 && Math.abs(wx) < 3.6;

      for (let iy = Math.max(0, topIy - 2); iy <= topIy; iy++) {
        const isTop = iy === topIy;
        const v = !isTop ? 2 : (dStream < 1.25 || dFire < 1.15 || onPath ? 2 : 1);
        setV(ix, iy, iz, v);
      }
      if (topIy < waterIy && dStream < 1.45) {
        for (let iy = topIy + 1; iy <= waterIy; iy++) setV(ix, iy, iz, 3);
      }
    }
  }

  // B. Arched stone bridge voxels
  const bCx = streamCenterX(BRIDGE_Z);
  for (let wx = bCx - 2.0; wx <= bCx + 2.0; wx += VS * 0.55) {
    const u = clamp((wx - (bCx - 2.0)) / 4.0, 0, 1);
    const ay = 0.04 + 0.52 * Math.sin(u * Math.PI);
    for (let wz = BRIDGE_Z - 0.75; wz <= BRIDGE_Z + 0.75; wz += VS * 0.7) {
      setWorld(wx, ay, wz, Math.abs(wz - BRIDGE_Z) > 0.55 ? 4 : 7);
      if (Math.abs(wz - BRIDGE_Z) > 0.55) setWorld(wx, ay + VS, wz, 5);
    }
  }

  // C. Watchtower + Red Conical Roof + Glowing Window voxels
  const [tx, ty, tz] = TOWER_POS;
  for (let iy = 0; iy < 26; iy++) {
    const wy = ty - 0.2 + iy * VS;
    const h = wy - ty;
    if (h < 4.35) {
      const r = h < 0.4 ? 1.45 : (h > 3.95 ? 1.42 : 1.24);
      for (let dz = -1.6; dz <= 1.6; dz += VS * 0.65) {
        for (let dx = -1.6; dx <= 1.6; dx += VS * 0.65) {
          const d = Math.hypot(dx, dz);
          if (d <= r && d >= r - 0.45) {
            setWorld(tx + dx, wy, tz + dz, ((Math.floor(dx / VS) + iy) & 1) ? 4 : 5);
          }
        }
      }
    } else if (h < 7.2) {
      const r = Math.max(0.12, 1.68 * (1.0 - (h - 4.35) / 2.85));
      for (let dz = -1.8; dz <= 1.8; dz += VS * 0.65) {
        for (let dx = -1.8; dx <= 1.8; dx += VS * 0.65) {
          if (Math.hypot(dx, dz) <= r) setWorld(tx + dx, wy, tz + dz, 6);
        }
      }
    }
  }
  // Glowing tower windows & wooden doorway
  setWorld(tx + 0.78, ty + 2.65, tz + 0.96, 11);
  setWorld(tx + 0.78, ty + 2.95, tz + 0.96, 11);
  setWorld(tx + 1.15, ty + 3.05, tz + 0.12, 11);
  setWorld(tx + 0.78, ty + 0.75, tz + 0.96, 7);
  setWorld(tx + 0.78, ty + 1.05, tz + 0.96, 7);

  // D. Campfire stone ring & coals + bridge lantern post
  const [fx, fy, fz] = FIRE_POS;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    setWorld(fx + Math.cos(a) * 0.62, fy + 0.08, fz + Math.sin(a) * 0.62, 5);
  }
  setWorld(fx, fy + 0.05, fz, 12);
  const lx = 1.55, lz = -0.82, ly = terrainHeight(lx, lz);
  for (let h = 0; h < 2.2; h += VS) setWorld(lx, ly + h, lz, 7);
  setWorld(lx - 0.3, ly + 2.1, lz, 7);
  setWorld(lx - 0.6, ly + 2.1, lz, 7);
  setWorld(lx - 0.6, ly + 1.8, lz, 11);

  // E. Voxel Pine & Autumn Oak Trees
  const vTrees = [
    [-6.6, -5.4, 1.25, 8], [-5.2, -6.6, 1.12, 9], [-1.2, -6.4, 1.28, 8], [1.6, -6.2, 1.20, 9],
    [ 4.6, -5.2, 1.24, 8], [ 6.4, -2.8, 1.15, 9], [ 6.6,  0.4, 1.10, 8], [5.8,  3.8, 1.02, 8],
    [-6.8, -1.2, 1.15, 9], [-6.4,  2.6, 1.06, 8], [ 3.5, -3.2, 1.00, 9],
    [-5.0,  0.6, 1.05, 10], [-0.5, -5.0, 1.12, 10], [4.4, -1.6, 1.02, 9],
  ];
  for (const [px, pz, sc, colId] of vTrees) {
    const py = terrainHeight(px, pz);
    const trunkH = 1.6 * sc;
    for (let h = 0; h < trunkH; h += VS) setWorld(px, py + h, pz, 7);
    if (colId === 10) {
      // Rounded voxel oak crown
      for (let dy = -0.9; dy <= 1.1; dy += VS) {
        for (let dz = -1.2; dz <= 1.2; dz += VS) {
          for (let dx = -1.2; dx <= 1.2; dx += VS) {
            if (dx * dx + dy * dy * 1.4 + dz * dz <= 1.25 * sc * sc) setWorld(px + dx, py + trunkH + 0.8 + dy, pz + dz, 10);
          }
        }
      }
    } else {
      // Stepped voxel pine cone
      for (let h = 0; h < 3.4 * sc; h += VS) {
        const r = Math.max(0.15, (1.35 * sc) * (1.0 - h / (3.6 * sc)));
        for (let dz = -r; dz <= r; dz += VS) {
          for (let dx = -r; dx <= r; dx += VS) {
            if (Math.hypot(dx, dz) <= r) setWorld(px + dx, py + trunkH * 0.75 + h, pz + dz, colId);
          }
        }
      }
    }
  }

  // Emit ONLY exposed faces (face culling keeps triangle count super fast & clean!)
  const mb = new MeshBuilder(28000);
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
