// Procedural 3D Wasteland Outpost Diorama for Borderlands Graphic-Novel Shader Breakdown.
// 100% original procedural WebGL2 geometry with strict outward CCW triangle winding (for watertight Inverted Hull!)
//   - Yellow-ochre armored industrial watchtower / fuel gatehouse (riveted plates, hazard stripes, radar mast, beacon)
//   - Rugged crimson-rust desert raider buggy (grooved knobby tires, roll cage, V8 exhausts, headlights)
//   - Towering spinning 3-blade patchwork scrap wind turbine silhouetted against the desert sky & giant moon
//   - Steel lattice truss power pylons + sagging overhead catenary power cables crossing the sky
//   - Cracked ochre desert road, half-buried tires, corrugated scrap fences, oil drums, supply crate, boulders & distant canyon spires
//
// Vertex layout (18 floats):
//   pos(3), norm(3), hullNorm(3), uv(2), color(3), meta(4: matId, ao, innerLine, animGrp)
// animGrp:
//   0 = static hero prop (receives Inverted Hull)
//   1 = spinning wind turbine rotor blades around TURBINE_HUB (receives Inverted Hull)
//   2 = swaying dry desert grass tufts (no Inverted Hull)
//   3 = desert terrain & distant hazy canyon mesas (no Inverted Hull)
//   4 = overhead sagging power cables (slim Inverted Hull)

export const TURBINE_HUB = [2.45, 5.55, -2.55];
export const TURBINE_YAW = -0.32; // Rotor shaft faces front-left toward hero camera

function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale3(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}
function fbm2(x, z) {
  return 0.54 * vnoise2(x, z) + 0.28 * vnoise2(x * 2.07 + 4.3, z * 2.07 - 1.9) + 0.18 * vnoise2(x * 4.31 - 2.1, z * 4.31 + 5.7);
}

// Terrain height: flat compacted ochre road & outpost pad transitioning into rocky desert canyon slopes
export function terrainHeight(x, z) {
  const roadCenterX = -0.65 + Math.max(0, z + 1.5) * 0.24 + Math.sin(z * 0.22) * 0.45;
  const distRoad = Math.abs(x - roadCenterX);
  const roadFlat = clamp((distRoad - 1.85) / 2.6, 0, 1);

  const dOutpost = Math.hypot(x + 0.75, z + 1.85);
  const outpostFlat = clamp((dOutpost - 2.7) / 2.2, 0, 1);
  const dTurbine = Math.hypot(x - TURBINE_HUB[0], z - TURBINE_HUB[2]);
  const turbFlat = clamp((dTurbine - 1.4) / 1.8, 0, 1);
  const flatMask = roadFlat * outpostFlat * turbFlat;

  const r = Math.hypot(x, z);
  const undulate = (fbm2(x * 0.14 + 3.2, z * 0.14 - 1.7) - 0.48) * 1.10;
  const micro = (fbm2(x * 0.55 - 2.4, z * 0.55 + 6.1) - 0.5) * 0.15;
  const rimRise = Math.max(0, (r - 11.5) / 14.0) ** 1.75 * 2.5;
  return (undulate + rimRise) * flatMask + micro * (0.25 + 0.75 * flatMask);
}

function roadMaskAt(x, z) {
  const roadCenterX = -0.65 + Math.max(0, z + 1.5) * 0.24 + Math.sin(z * 0.22) * 0.45;
  const d = Math.abs(x - roadCenterX);
  const endFade = clamp((z + 3.2) / 2.0, 0, 1);
  return (1.0 - clamp((d - 1.45) / 1.55, 0, 1)) * endFade;
}

class MeshBuilder {
  constructor() {
    this.verts = [];
    this.indices = [];
    this.groupCounter = 0;
    this.vertGroups = [];
  }
  nextWeldGroup() {
    return ++this.groupCounter;
  }
  pushVert(p, n, uv, col, matId, ao, innerLine, animGrp, weldGrp) {
    const idx = this.verts.length / 18;
    this.verts.push(
      p[0], p[1], p[2],
      n[0], n[1], n[2],
      n[0], n[1], n[2],
      uv[0], uv[1],
      col[0], col[1], col[2],
      matId, ao, innerLine, animGrp
    );
    this.vertGroups.push(weldGrp);
    return idx;
  }
  addTri(a, b, c) {
    this.indices.push(a, b, c);
  }
  addQuad(a, b, c, d) {
    this.indices.push(a, b, c, a, c, d);
  }

  // Oriented box (strictly outward CCW winding!)
  addBox({
    pos = [0, 0, 0], size = [1, 1, 1], rotY = 0, rotX = 0, rotZ = 0,
    topScale = [1, 1], color = [0.8, 0.6, 0.2], topColor = null,
    matId = 0.46, ao = 0.9, innerLine = 0.0, edgeInk = 0.0,
    animGrp = 0, weldGrp = 0,
  }) {
    const hx = size[0] * 0.5, hy = size[1] * 0.5, hz = size[2] * 0.5;
    const tx = hx * topScale[0], tz = hz * topScale[1];
    const cY = Math.cos(rotY), sY = Math.sin(rotY);
    const cX = Math.cos(rotX), sX = Math.sin(rotX);
    const cZ = Math.cos(rotZ), sZ = Math.sin(rotZ);

    const xform = (v) => {
      let x = v[0] * cZ - v[1] * sZ;
      let y = v[0] * sZ + v[1] * cZ;
      let z = v[2];
      let y2 = y * cX - z * sX;
      let z2 = y * sX + z * cX;
      let x3 = x * cY + z2 * sY;
      let z3 = -x * sY + z2 * cY;
      return [x3 + pos[0], y2 + pos[1], z3 + pos[2]];
    };

    const corners = [
      [-hx, -hy,  hz], [ hx, -hy,  hz], [ tx,  hy,  tz], [-tx,  hy,  tz],
      [ hx, -hy, -hz], [-hx, -hy, -hz], [-tx,  hy, -tz], [ tx,  hy, -tz],
    ].map(xform);

    const faces = [
      [0, 1, 2, 3], // front +Z
      [4, 5, 6, 7], // back -Z
      [1, 4, 7, 2], // right +X
      [5, 0, 3, 6], // left -X
      [3, 2, 7, 6], // top +Y
      [5, 4, 1, 0], // bottom -Y
    ];
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];

    faces.forEach((f, fi) => {
      const p0 = corners[f[0]], p1 = corners[f[1]], p2 = corners[f[2]];
      const fn = norm3(cross3(sub3(p1, p0), sub3(p2, p0)));
      const fCol = (fi === 4 && topColor) ? topColor : color;
      const fAo = fi === 5 ? ao * 0.55 : (fi === 4 ? Math.min(1.0, ao * 1.05) : ao);
      const vIdx = f.map((ci, k) => {
        const isBottom = (ci === 0 || ci === 1 || ci === 4 || ci === 5);
        const vAo = isBottom ? fAo * 0.86 : fAo;
        return this.pushVert(corners[ci], fn, uvs[k], fCol, matId, vAo, Math.max(innerLine, edgeInk), animGrp, weldGrp);
      });
      this.addQuad(vIdx[0], vIdx[1], vIdx[2], vIdx[3]);
    });
  }

  // Oriented cylinder / cone along local Y (strictly outward CCW winding!)
  addCylinder({
    pos = [0, 0, 0], rBot = 0.5, rTop = 0.5, height = 1.0, segs = 14,
    rotY = 0, rotX = 0, rotZ = 0,
    color = [0.5, 0.5, 0.5], capColor = null,
    matId = 0.68, ao = 0.9, innerLine = 0.0,
    caps = true, animGrp = 0, weldGrp = 0,
  }) {
    const cY = Math.cos(rotY), sY = Math.sin(rotY);
    const cX = Math.cos(rotX), sX = Math.sin(rotX);
    const cZ = Math.cos(rotZ), sZ = Math.sin(rotZ);
    const xformP = (v) => {
      let x = v[0] * cZ - v[1] * sZ;
      let y = v[0] * sZ + v[1] * cZ;
      let z = v[2];
      let y2 = y * cX - z * sX;
      let z2 = y * sX + z * cX;
      let x3 = x * cY + z2 * sY;
      let z3 = -x * sY + z2 * cY;
      return [x3 + pos[0], y2 + pos[1], z3 + pos[2]];
    };
    const xformN = (v) => {
      let x = v[0] * cZ - v[1] * sZ;
      let y = v[0] * sZ + v[1] * cZ;
      let z = v[2];
      let y2 = y * cX - z * sX;
      let z2 = y * sX + z * cX;
      let x3 = x * cY + z2 * sY;
      let z3 = -x * sY + z2 * cY;
      return norm3([x3, y2, z3]);
    };

    const hy = height * 0.5;
    const slope = (rBot - rTop) / Math.max(height, 1e-4);
    const ringBot = [], ringTop = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const n = xformN([ca, slope, sa]);
      const pB = xformP([ca * rBot, -hy, sa * rBot]);
      const pT = xformP([ca * rTop,  hy, sa * rTop]);
      ringBot.push(this.pushVert(pB, n, [i / segs, 0], color, matId, ao * 0.88, innerLine, animGrp, weldGrp));
      ringTop.push(this.pushVert(pT, n, [i / segs, 1], color, matId, ao, innerLine, animGrp, weldGrp));
    }
    // Strictly outward CCW winding around Y axis!
    for (let i = 0; i < segs; i++) {
      this.addQuad(ringBot[i], ringTop[i], ringTop[i + 1], ringBot[i + 1]);
    }
    if (caps) {
      const cCol = capColor || color;
      const nTop = xformN([0, 1, 0]);
      const nBot = xformN([0, -1, 0]);
      const cT = this.pushVert(xformP([0, hy, 0]), nTop, [0.5, 0.5], cCol, matId, ao, innerLine, animGrp, weldGrp);
      const cB = this.pushVert(xformP([0, -hy, 0]), nBot, [0.5, 0.5], cCol, matId, ao * 0.65, innerLine, animGrp, weldGrp);
      const capT = [], capB = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        capT.push(this.pushVert(xformP([ca * rTop, hy, sa * rTop]), nTop, [ca * 0.5 + 0.5, sa * 0.5 + 0.5], cCol, matId, ao, innerLine, animGrp, weldGrp));
        capB.push(this.pushVert(xformP([ca * rBot, -hy, sa * rBot]), nBot, [ca * 0.5 + 0.5, sa * 0.5 + 0.5], cCol, matId, ao * 0.65, innerLine, animGrp, weldGrp));
      }
      for (let i = 0; i < segs; i++) {
        this.addTri(cT, capT[i + 1], capT[i]);
        this.addTri(cB, capB[i], capB[i + 1]);
      }
    }
  }

  // 3D strut / pipe / roll-cage bar connecting exact 3D points pA -> pB (outward CCW winding!)
  addStrut(pA, pB, radius, color, matId = 0.68, ao = 0.88, segs = 6, animGrp = 0, weldGrp = 0) {
    const d = sub3(pB, pA);
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len < 1e-4) return;
    const dir = scale3(d, 1 / len);
    const up = Math.abs(dir[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
    const side = norm3(cross3(dir, up));
    const bin = norm3(cross3(side, dir));

    const rA = [], rB = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const n = norm3([side[0] * ca + bin[0] * sa, side[1] * ca + bin[1] * sa, side[2] * ca + bin[2] * sa]);
      const off = scale3(n, radius);
      rA.push(this.pushVert(add3(pA, off), n, [i / segs, 0], color, matId, ao, 0.0, animGrp, weldGrp));
      rB.push(this.pushVert(add3(pB, off), n, [i / segs, 1], color, matId, ao, 0.0, animGrp, weldGrp));
    }
    for (let i = 0; i < segs; i++) {
      this.addQuad(rA[i], rB[i], rB[i + 1], rA[i + 1]);
    }
  }

  // Sagging overhead catenary cable from pA -> pB (outward CCW winding!)
  addCable(pA, pB, sag, radius, segs = 18, color = [0.08, 0.08, 0.09]) {
    const wg = this.nextWeldGroup();
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const drop = 4.0 * u * (1.0 - u) * sag;
      pts.push([
        lerp(pA[0], pB[0], u),
        lerp(pA[1], pB[1], u) - drop,
        lerp(pA[2], pB[2], u),
      ]);
    }
    const radial = 5;
    const rings = [];
    for (let i = 0; i <= segs; i++) {
      const t0 = pts[Math.max(0, i - 1)];
      const t1 = pts[Math.min(segs, i + 1)];
      const tan = norm3(sub3(t1, t0));
      const side = norm3(cross3(tan, [0, 1, 0]));
      const bin = norm3(cross3(side, tan));
      const ring = [];
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const n = norm3([side[0] * Math.cos(a) + bin[0] * Math.sin(a), side[1] * Math.cos(a) + bin[1] * Math.sin(a), side[2] * Math.cos(a) + bin[2] * Math.sin(a)]);
        ring.push(this.pushVert(add3(pts[i], scale3(n, radius)), n, [j / radial, i / segs], color, 0.78, 0.85, 0.0, 4, wg));
      }
      rings.push(ring);
    }
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < radial; j++) {
        this.addQuad(rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1]);
      }
    }
  }

  // Faceted sandstone boulder OR tall jagged desert canyon spire (strictly outward CCW winding!)
  addRock({
    pos = [0, 0, 0], scale = [1, 1, 1], rotY = 0, seed = 1,
    color = [0.54, 0.44, 0.31], matId = 0.22, animGrp = 0,
    spire = false, stacks = 7, slices = 14, smoothNorms = false,
  }) {
    const rng = mulberry32(seed);
    const wg = this.nextWeldGroup();
    const cY = Math.cos(rotY), sY = Math.sin(rotY);

    const rings = [];
    for (let iy = 0; iy <= stacks; iy++) {
      const v = iy / stacks;
      const phi = v * Math.PI;
      const ring = [];
      for (let ix = 0; ix < slices; ix++) {
        const u = ix / slices;
        const th = u * Math.PI * 2;
        let r, y;
        if (spire) {
          // Jagged layered Borderlands canyon spire with stepped overhang shelves & notched crag silhouette!
          const terrace = Math.sin(v * Math.PI * 5.0 + seed) * 0.12 + Math.cos(v * Math.PI * 2.5) * 0.08;
          const taper = Math.pow(1.0 - v * 0.80, 0.58) + terrace;
          const ridge = 0.62 + 0.54 * vnoise2(Math.cos(th) * 2.6 + seed * 0.37, Math.sin(th) * 2.6 + v * 3.8);
          const notch = 0.85 + 0.24 * Math.sin(th * 3.0 + v * 4.5 + seed);
          r = Math.max(0.05, taper * ridge * notch * (iy === stacks ? 0.14 : 1.0));
          // Asymmetric jagged summit peaks
          const peakJitter = (iy === stacks) ? (0.14 * Math.sin(th * 2.0 + seed)) : 0.0;
          y = v * 2.15 - 0.14 + peakJitter;
        } else {
          // Bold faceted foreground sandstone boulder with flat mesa shoulder!
          const baseProfile = Math.sin(phi * 0.90 + 0.10);
          const facet = 0.74 + 0.40 * vnoise2(Math.cos(th) * 2.3 + seed * 0.7, Math.sin(th) * 2.3 + v * 3.0);
          r = baseProfile * facet * (iy === stacks ? 0.14 : 1.0);
          y = (1.0 - Math.cos(phi)) * 0.68 - 0.18;
          if (v > 0.72) y = lerp(y, 0.94, (v - 0.72) * 0.55);
        }
        const lx = Math.cos(th) * r * scale[0];
        const ly = y * scale[1] + (rng() - 0.5) * 0.04 * scale[1];
        const lz = Math.sin(th) * r * scale[2];
        const wx = lx * cY + lz * sY + pos[0];
        const wz = -lx * sY + lz * cY + pos[2];
        const wy = ly + pos[1];
        ring.push([wx, wy, wz]);
      }
      rings.push(ring);
    }

    // Optional smooth normal table for distant canyon mesas so Sobel catches ONLY clean outer jagged silhouette!
    let sNorms = null;
    if (smoothNorms) {
      sNorms = Array.from({ length: stacks + 1 }, () => Array.from({ length: slices }, () => [0, 0, 0]));
      for (let iy = 0; iy < stacks; iy++) {
        for (let ix = 0; ix < slices; ix++) {
          const nx = (ix + 1) % slices;
          const p00 = rings[iy][ix], p10 = rings[iy][nx];
          const p01 = rings[iy + 1][ix], p11 = rings[iy + 1][nx];
          const nA = cross3(sub3(p01, p00), sub3(p11, p00));
          const nB = cross3(sub3(p11, p00), sub3(p10, p00));
          for (const [ry, rx, nv] of [
            [iy, ix, nA], [iy + 1, ix, nA], [iy + 1, nx, nA],
            [iy, ix, nB], [iy + 1, nx, nB], [iy, nx, nB],
          ]) {
            sNorms[ry][rx][0] += nv[0];
            sNorms[ry][rx][1] += nv[1];
            sNorms[ry][rx][2] += nv[2];
          }
        }
      }
      for (let iy = 0; iy <= stacks; iy++) {
        for (let ix = 0; ix < slices; ix++) sNorms[iy][ix] = norm3(sNorms[iy][ix]);
      }
    }

    // Emit outward CCW triangles!
    for (let iy = 0; iy < stacks; iy++) {
      const v0 = iy / stacks, v1 = (iy + 1) / stacks;
      for (let ix = 0; ix < slices; ix++) {
        const nx = (ix + 1) % slices;
        const p00 = rings[iy][ix], p10 = rings[iy][nx];
        const p01 = rings[iy + 1][ix], p11 = rings[iy + 1][nx];
        const nA = norm3(cross3(sub3(p01, p00), sub3(p11, p00)));
        const nB = norm3(cross3(sub3(p11, p00), sub3(p10, p00)));

        const band = 0.90 + 0.16 * Math.sin(v0 * 14.0 + seed);
        const col = [clamp(color[0] * band, 0, 1), clamp(color[1] * band, 0, 1), clamp(color[2] * band, 0, 1)];
        const ao0 = lerp(0.56, 0.98, clamp(v0 * 1.4, 0, 1));
        const ao1 = lerp(0.56, 0.98, clamp(v1 * 1.4, 0, 1));

        const a0 = this.pushVert(p00, smoothNorms ? sNorms[iy][ix] : nA, [ix / slices, v0], col, matId, ao0, 0.0, animGrp, wg);
        const a1 = this.pushVert(p01, smoothNorms ? sNorms[iy + 1][ix] : nA, [ix / slices, v1], col, matId, ao1, 0.0, animGrp, wg);
        const a2 = this.pushVert(p11, smoothNorms ? sNorms[iy + 1][nx] : nA, [(ix + 1) / slices, v1], col, matId, ao1, 0.0, animGrp, wg);
        this.addTri(a0, a1, a2);

        const b0 = this.pushVert(p00, smoothNorms ? sNorms[iy][ix] : nB, [ix / slices, v0], col, matId, ao0, 0.0, animGrp, wg);
        const b1 = this.pushVert(p11, smoothNorms ? sNorms[iy + 1][nx] : nB, [(ix + 1) / slices, v1], col, matId, ao1, 0.0, animGrp, wg);
        const b2 = this.pushVert(p10, smoothNorms ? sNorms[iy][nx] : nB, [(ix + 1) / slices, v0], col, matId, ao0, 0.0, animGrp, wg);
        this.addTri(b0, b1, b2);
      }
    }
  }

  // Weld smooth outward extrusion normals per prop group for gap-free watertight Inverted Hull!
  finalize() {
    const nVerts = this.verts.length / 18;
    const acc = new Map();
    const keyOf = (i) => {
      const o = i * 18;
      const qx = Math.round(this.verts[o] * 250);
      const qy = Math.round(this.verts[o + 1] * 250);
      const qz = Math.round(this.verts[o + 2] * 250);
      return `${this.vertGroups[i]}:${qx},${qy},${qz}`;
    };
    for (let i = 0; i < nVerts; i++) {
      const k = keyOf(i);
      const o = i * 18;
      let s = acc.get(k);
      if (!s) { s = [0, 0, 0]; acc.set(k, s); }
      s[0] += this.verts[o + 3];
      s[1] += this.verts[o + 4];
      s[2] += this.verts[o + 5];
    }
    for (let i = 0; i < nVerts; i++) {
      const s = acc.get(keyOf(i));
      const l = Math.hypot(s[0], s[1], s[2]);
      const o = i * 18;
      if (l > 1e-4) {
        this.verts[o + 6] = s[0] / l;
        this.verts[o + 7] = s[1] / l;
        this.verts[o + 8] = s[2] / l;
      }
    }
    return {
      vertices: new Float32Array(this.verts),
      indices: new Uint32Array(this.indices),
    };
  }
}

// ============================================================================
// 1. DESERT BASIN TERRAIN + SUN-BAKED OCHRE DIRT ROAD
// ============================================================================
function buildDesertTerrain(mb) {
  const wg = mb.nextWeldGroup();
  const rings = 36;
  const segs = 68;
  const maxR = 42.0;

  const grid = [];
  for (let ir = 0; ir <= rings; ir++) {
    const t = ir / rings;
    const r = Math.pow(t, 1.48) * maxR;
    const row = [];
    for (let is = 0; is <= segs; is++) {
      const a = (is / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      row.push([x, terrainHeight(x, z), z]);
    }
    grid.push(row);
  }

  const tNorm = (x, z) => {
    const e = 0.25;
    return norm3([
      terrainHeight(x - e, z) - terrainHeight(x + e, z),
      2 * e,
      terrainHeight(x, z - e) - terrainHeight(x, z + e),
    ]);
  };

  const idxGrid = [];
  for (let ir = 0; ir <= rings; ir++) {
    const row = [];
    for (let is = 0; is <= segs; is++) {
      const p = grid[ir][is];
      const n = tNorm(p[0], p[2]);
      const road = roadMaskAt(p[0], p[2]);
      const patch = fbm2(p[0] * 0.28 + 1.5, p[2] * 0.28 - 4.2);

      const dirtCol = [lerp(0.54, 0.66, patch), lerp(0.43, 0.52, patch), lerp(0.24, 0.30, patch)];
      const roadCol = [0.80, 0.71, 0.46];
      const col = [
        lerp(dirtCol[0], roadCol[0], road * 0.88),
        lerp(dirtCol[1], roadCol[1], road * 0.88),
        lerp(dirtCol[2], roadCol[2], road * 0.88),
      ];

      let ao = 0.96;
      const dOut = Math.hypot((p[0] + 0.75) * 0.72, (p[2] + 1.85) * 0.78);
      if (dOut < 2.2) ao *= lerp(0.52, 1.0, clamp((dOut - 1.1) / 1.1, 0, 1));
      const dBug = Math.hypot((p[0] - 0.65) * 0.85, (p[2] - 1.65) * 0.72);
      if (dBug < 1.8) ao *= lerp(0.56, 1.0, clamp((dBug - 0.85) / 0.95, 0, 1));
      const dTurb = Math.hypot(p[0] - TURBINE_HUB[0], p[2] - TURBINE_HUB[2]);
      if (dTurb < 1.6) ao *= lerp(0.58, 1.0, clamp((dTurb - 0.65) / 0.95, 0, 1));

      row.push(mb.pushVert(p, n, [p[0] * 0.18, p[2] * 0.18], col, 0.08, ao, 0.0, 3, wg));
    }
    idxGrid.push(row);
  }

  for (let ir = 0; ir < rings; ir++) {
    for (let is = 0; is < segs; is++) {
      mb.addQuad(idxGrid[ir][is], idxGrid[ir][is + 1], idxGrid[ir + 1][is + 1], idxGrid[ir + 1][is]);
    }
  }
}

// ============================================================================
// 2. HERO 1: YELLOW-OCHRE ARMORED INDUSTRIAL WATCHTOWER / FUEL GATEHOUSE
// ============================================================================
function buildArmoredOutpost(mb) {
  const ox = -0.75, oz = -1.85;
  const oy = terrainHeight(ox, oz) - 0.08;
  const yaw = 0.18;
  const cY = Math.cos(yaw), sY = Math.sin(yaw);
  const pt = (lx, ly, lz) => [ox + lx * cY + lz * sY, oy + ly, oz - lx * sY + lz * cY];

  const YEL = [0.93, 0.65, 0.13];
  const YEL_DARK = [0.78, 0.50, 0.10];
  const CREAM = [0.91, 0.88, 0.76];
  const STEEL = [0.28, 0.28, 0.31];
  const DARK_STEEL = [0.16, 0.16, 0.19];
  const RUST = [0.48, 0.23, 0.13];
  const HAZ_DARK = [0.09, 0.08, 0.09];
  const BEACON = [1.0, 0.20, 0.10];
  const GLOW_AMB = [1.0, 0.78, 0.24];

  const wgBase = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.72, 0), size: [3.15, 1.48, 2.65], topScale: [0.86, 0.86], rotY: yaw, color: YEL_DARK, topColor: STEEL, matId: 0.46, ao: 0.86, weldGrp: wgBase });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wgB = mb.nextWeldGroup();
      mb.addBox({ pos: pt(sx * 1.42, 0.68, sz * 1.15), size: [0.44, 1.38, 0.46], topScale: [0.72, 0.72], rotY: yaw, color: STEEL, matId: 0.68, ao: 0.78, weldGrp: wgB });
    }
  }

  // Front armored garage bay + hazard chevrons + work lamp
  const wgDoor = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.70, 1.22), size: [1.32, 1.32, 0.36], topScale: [0.92, 0.96], rotY: yaw, color: STEEL, matId: 0.68, ao: 0.80, weldGrp: wgDoor });
  mb.addBox({ pos: pt(0, 0.64, 1.36), size: [0.94, 1.12, 0.14], rotY: yaw, color: [0.05, 0.05, 0.07], matId: 0.78, ao: 0.48, weldGrp: wgDoor });
  for (let i = -3; i <= 3; i++) {
    mb.addBox({ pos: pt(i * 0.17, 1.34, 1.34), size: [0.16, 0.16, 0.12], rotY: yaw, color: (i & 1) ? YEL : HAZ_DARK, matId: 0.46, ao: 0.94, weldGrp: wgDoor });
  }
  mb.addBox({ pos: pt(0, 1.16, 1.37), size: [0.76, 0.08, 0.08], rotY: yaw, color: GLOW_AMB, matId: 0.95, ao: 1.0, weldGrp: wgDoor });

  // Back service hatch & access ladder
  const wgBack = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.70, -1.22), size: [1.16, 1.24, 0.28], rotY: yaw, color: DARK_STEEL, matId: 0.68, ao: 0.80, weldGrp: wgBack });
  mb.addStrut(pt(-0.86, 0.15, -1.36), pt(-0.86, 3.10, -1.12), 0.036, STEEL, 0.68, 0.82, 6, 0, wgBack);
  mb.addStrut(pt(-0.44, 0.15, -1.36), pt(-0.44, 3.10, -1.12), 0.036, STEEL, 0.68, 0.82, 6, 0, wgBack);
  for (let r = 0; r < 8; r++) {
    const ry = 0.42 + r * 0.36;
    const rz = lerp(-1.34, -1.13, r / 7);
    mb.addStrut(pt(-0.86, ry, rz), pt(-0.44, ry, rz), 0.024, DARK_STEEL, 0.68, 0.82, 5, 0, wgBack);
  }

  // Mid bunker waist + weathered cream stripe + upper sloped yellow crown
  const wgMid = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 1.88, 0), size: [2.68, 0.92, 2.24], topScale: [1.08, 1.06], rotY: yaw, color: YEL, topColor: YEL_DARK, matId: 0.46, ao: 0.94, weldGrp: wgMid });
  const wgBand = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 2.58, 0), size: [2.94, 0.52, 2.44], topScale: [1.0, 1.0], rotY: yaw, color: CREAM, matId: 0.46, ao: 0.97, weldGrp: wgBand });
  const wgTop = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 3.18, 0), size: [2.94, 0.72, 2.44], topScale: [0.90, 0.88], rotY: yaw, color: YEL, topColor: STEEL, matId: 0.46, ao: 0.96, weldGrp: wgTop });

  // Recessed front armored observation window + hazard flank markers + glowing red side lamps
  const wgObs = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 2.72, 1.22), size: [1.54, 0.74, 0.26], rotY: yaw, color: DARK_STEEL, matId: 0.68, ao: 0.76, weldGrp: wgObs });
  mb.addBox({ pos: pt(0, 2.72, 1.31), size: [1.12, 0.42, 0.12], rotY: yaw, color: [0.05, 0.06, 0.08], matId: 0.78, ao: 0.48, weldGrp: wgObs });
  for (let k = 0; k < 4; k++) {
    mb.addBox({ pos: pt(-1.49, 2.70, -0.56 + k * 0.35), size: [0.12, 0.14, 0.16], rotY: yaw, color: BEACON, matId: 0.95, ao: 1.0, weldGrp: wgObs });
  }

  // Twin riveted cylindrical side fuel tanks
  for (const sx of [-1, 1]) {
    const wgTank = mb.nextWeldGroup();
    mb.addCylinder({ pos: pt(sx * 1.64, 1.42, -0.15), rBot: 0.40, rTop: 0.40, height: 1.62, segs: 12, rotY: yaw, color: sx > 0 ? RUST : STEEL, capColor: DARK_STEEL, matId: 0.68, ao: 0.84, weldGrp: wgTank });
    mb.addCylinder({ pos: pt(sx * 1.64, 1.78, -0.15), rBot: 0.43, rTop: 0.43, height: 0.11, segs: 12, rotY: yaw, color: DARK_STEEL, matId: 0.68, ao: 0.86, weldGrp: wgTank });
    mb.addCylinder({ pos: pt(sx * 1.64, 1.04, -0.15), rBot: 0.43, rTop: 0.43, height: 0.11, segs: 12, rotY: yaw, color: DARK_STEEL, matId: 0.68, ao: 0.86, weldGrp: wgTank });
  }

  // Roof armored cupola + glowing red industrial beacon + chimneys + comms/cable mast
  const wgRoof = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 3.84, -0.05), size: [1.50, 0.72, 1.32], topScale: [0.76, 0.82], rotY: yaw, color: YEL, topColor: STEEL, matId: 0.46, ao: 0.96, weldGrp: wgRoof });
  const wgLamp = mb.nextWeldGroup();
  mb.addCylinder({ pos: pt(0, 3.88, 0.62), rBot: 0.37, rTop: 0.33, height: 0.40, segs: 14, rotX: Math.PI * 0.5, rotY: yaw, color: DARK_STEEL, capColor: DARK_STEEL, matId: 0.68, ao: 0.86, weldGrp: wgLamp });
  mb.addCylinder({ pos: pt(0, 3.88, 0.82), rBot: 0.26, rTop: 0.26, height: 0.08, segs: 14, rotX: Math.PI * 0.5, rotY: yaw, color: BEACON, capColor: BEACON, matId: 0.95, ao: 1.0, weldGrp: wgLamp });

  const wgChim = mb.nextWeldGroup();
  mb.addCylinder({ pos: pt(0.92, 4.08, -0.56), rBot: 0.14, rTop: 0.12, height: 1.22, segs: 10, rotY: yaw, color: RUST, matId: 0.68, ao: 0.86, weldGrp: wgChim });
  mb.addCylinder({ pos: pt(0.60, 3.90, -0.66), rBot: 0.10, rTop: 0.09, height: 0.90, segs: 10, rotY: yaw, color: DARK_STEEL, matId: 0.68, ao: 0.86, weldGrp: wgChim });

  const wgMast = mb.nextWeldGroup();
  mb.addStrut(pt(-0.80, 3.50, -0.44), pt(-0.80, 5.15, -0.44), 0.062, DARK_STEEL, 0.68, 0.88, 8, 0, wgMast);
  mb.addStrut(pt(-1.30, 4.88, -0.44), pt(-0.30, 4.88, -0.44), 0.040, STEEL, 0.68, 0.88, 6, 0, wgMast);
  mb.addCylinder({ pos: pt(-0.80, 4.40, 0.10), rBot: 0.10, rTop: 0.42, height: 0.20, segs: 12, rotX: 0.72, rotY: yaw + 0.55, color: CREAM, capColor: STEEL, matId: 0.46, ao: 0.94, weldGrp: wgMast });

  return {
    cableAnchorLeft: pt(-1.24, 4.88, -0.44),
    cableAnchorRight: pt(-0.36, 4.88, -0.44),
  };
}

// ============================================================================
// 3. HERO 2: RUGGED CRIMSON-RUST DESERT RAIDER BUGGY (Foreground Hero Vehicle!)
// ============================================================================
function buildDesertBuggy(mb) {
  const bx = 0.62, bz = 1.62;
  const by = terrainHeight(bx, bz);
  const yaw = -0.58; // Dynamic 3/4 diagonal angle along the dusty road!
  const cY = Math.cos(yaw), sY = Math.sin(yaw);
  const pt = (lx, ly, lz) => [bx + lx * cY + lz * sY, by + ly, bz - lx * sY + lz * cY];

  const RED = [0.78, 0.16, 0.11];
  const RED_DARK = [0.52, 0.11, 0.08];
  const CREAM = [0.92, 0.86, 0.70];
  const GUN = [0.22, 0.23, 0.26];
  const CHROME = [0.70, 0.72, 0.75];
  const TIRE = [0.11, 0.11, 0.12];
  const HUB = [0.58, 0.52, 0.38];
  const RUST = [0.46, 0.21, 0.12];
  const HEAD_GLOW = [1.0, 0.90, 0.52];
  const TAIL_GLOW = [1.0, 0.18, 0.10];

  const wheels = [
    [-0.86, 0.43,  0.96, 0.43, 0.34,  0.22],
    [ 0.86, 0.43,  0.96, 0.43, 0.34,  0.22],
    [-0.92, 0.48, -0.94, 0.48, 0.42,  0.00],
    [ 0.92, 0.48, -0.94, 0.48, 0.42,  0.00],
  ];
  for (const [wx, wy, wz, rad, wid, steer] of wheels) {
    const wgW = mb.nextWeldGroup();
    const wYaw = yaw + steer;
    mb.addCylinder({
      pos: pt(wx, wy, wz), rBot: rad, rTop: rad, height: wid, segs: 16,
      rotZ: Math.PI * 0.5, rotY: wYaw, color: TIRE, capColor: TIRE, matId: 0.78, ao: 0.74, weldGrp: wgW,
    });
    mb.addCylinder({
      pos: pt(wx, wy, wz), rBot: rad * 0.54, rTop: rad * 0.54, height: wid + 0.04, segs: 10,
      rotZ: Math.PI * 0.5, rotY: wYaw, color: HUB, capColor: GUN, matId: 0.68, ao: 0.90, weldGrp: wgW,
    });
    const cW = Math.cos(wYaw), sW = Math.sin(wYaw);
    const wCenter = pt(wx, wy, wz);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      const ly = Math.sin(a) * (rad + 0.014);
      const lz = Math.cos(a) * (rad + 0.014);
      mb.addBox({
        pos: [wCenter[0] + lz * sW, wCenter[1] + ly, wCenter[2] + lz * cW],
        size: [wid * 0.88, 0.06, 0.11], rotX: -a, rotY: wYaw,
        color: TIRE, matId: 0.78, ao: 0.70, weldGrp: wgW,
      });
    }
  }

  const wgFrame = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.48, 0.0), size: [1.28, 0.28, 2.55], rotY: yaw, color: GUN, matId: 0.68, ao: 0.65, weldGrp: wgFrame });
  mb.addStrut(pt(-0.82, 0.44, 0.96), pt(0.82, 0.44, 0.96), 0.06, GUN, 0.68, 0.70, 6, 0, wgFrame);
  mb.addStrut(pt(-0.88, 0.48, -0.94), pt(0.88, 0.48, -0.94), 0.07, GUN, 0.68, 0.70, 6, 0, wgFrame);

  const wgBody = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.74, 0.72), size: [1.14, 0.42, 1.38], topScale: [0.80, 0.86], rotX: 0.14, rotY: yaw, color: RED, topColor: RED, matId: 0.58, ao: 0.94, weldGrp: wgBody });
  mb.addBox({ pos: pt(0, 0.94, 0.72), size: [0.28, 0.06, 1.12], rotX: 0.14, rotY: yaw, color: CREAM, matId: 0.46, ao: 0.98, weldGrp: wgBody });
  mb.addBox({ pos: pt(0, 0.78, -0.22), size: [1.38, 0.46, 1.18], topScale: [0.92, 0.95], rotY: yaw, color: RED, topColor: RED_DARK, matId: 0.58, ao: 0.92, weldGrp: wgBody });
  mb.addBox({ pos: pt(0, 0.86, -0.96), size: [1.32, 0.52, 0.78], topScale: [0.88, 0.85], rotY: yaw, color: RED_DARK, topColor: GUN, matId: 0.58, ao: 0.88, weldGrp: wgBody });
  for (const sx of [-1, 1]) {
    mb.addBox({ pos: pt(sx * 0.82, 0.92,  0.92), size: [0.36, 0.09, 0.74], rotZ: sx * -0.18, rotY: yaw, color: RED, matId: 0.58, ao: 0.90, weldGrp: wgBody });
    mb.addBox({ pos: pt(sx * 0.86, 1.00, -0.94), size: [0.44, 0.10, 0.86], rotZ: sx * -0.14, rotY: yaw, color: RED, matId: 0.58, ao: 0.90, weldGrp: wgBody });
  }

  const wgBull = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.62, 1.46), size: [1.08, 0.30, 0.18], rotY: yaw, color: GUN, matId: 0.68, ao: 0.80, weldGrp: wgBull });
  mb.addStrut(pt(-0.66, 0.48, 1.56), pt(0.66, 0.48, 1.56), 0.052, RUST, 0.68, 0.86, 6, 0, wgBull);
  mb.addStrut(pt(-0.56, 0.84, 1.48), pt(0.56, 0.84, 1.48), 0.046, RUST, 0.68, 0.88, 6, 0, wgBull);
  mb.addStrut(pt(-0.62, 0.48, 1.56), pt(-0.54, 0.84, 1.48), 0.044, RUST, 0.68, 0.88, 6, 0, wgBull);
  mb.addStrut(pt( 0.62, 0.48, 1.56), pt( 0.54, 0.84, 1.48), 0.044, RUST, 0.68, 0.88, 6, 0, wgBull);
  for (const sx of [-1, 1]) {
    mb.addCylinder({ pos: pt(sx * 0.44, 0.82, 1.42), rBot: 0.12, rTop: 0.11, height: 0.16, segs: 10, rotX: Math.PI * 0.5, rotY: yaw, color: GUN, matId: 0.68, ao: 0.88, weldGrp: wgBull });
    mb.addCylinder({ pos: pt(sx * 0.44, 0.82, 1.50), rBot: 0.09, rTop: 0.09, height: 0.04, segs: 10, rotX: Math.PI * 0.5, rotY: yaw, color: HEAD_GLOW, matId: 0.95, ao: 1.0, weldGrp: wgBull });
    mb.addCylinder({ pos: pt(sx * 0.46, 0.96, -1.36), rBot: 0.09, rTop: 0.09, height: 0.06, segs: 8, rotX: Math.PI * 0.5, rotY: yaw, color: TAIL_GLOW, matId: 0.95, ao: 1.0, weldGrp: wgBull });
  }

  const wgCage = mb.nextWeldGroup();
  const cFL = pt(-0.56, 0.96,  0.34), cFR = pt(0.56, 0.96,  0.34);
  const cML = pt(-0.48, 1.54,  0.04), cMR = pt(0.48, 1.54,  0.04);
  const cRL = pt(-0.48, 1.50, -0.78), cRR = pt(0.48, 1.50, -0.78);
  const cBL = pt(-0.58, 0.98, -1.16), cBR = pt(0.58, 0.98, -1.16);
  for (const [a, b] of [
    [cFL, cML], [cFR, cMR], [cML, cMR], [cML, cRL], [cMR, cRR],
    [cRL, cRR], [cRL, cBL], [cRR, cBR], [cML, cBL], [cMR, cBR],
  ]) {
    mb.addStrut(a, b, 0.044, GUN, 0.68, 0.88, 6, 0, wgCage);
  }
  mb.addBox({ pos: pt(0, 1.55, -0.36), size: [0.98, 0.06, 0.82], rotY: yaw, color: RUST, matId: 0.68, ao: 0.94, weldGrp: wgCage });
  mb.addBox({ pos: pt(-0.24, 1.08, -0.44), size: [0.42, 0.52, 0.14], rotX: -0.18, rotY: yaw, color: [0.24, 0.17, 0.12], matId: 0.34, ao: 0.74, weldGrp: wgCage });

  const wgEng = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 1.18, -0.96), size: [0.64, 0.38, 0.58], rotY: yaw, color: CHROME, matId: 0.68, ao: 0.90, weldGrp: wgEng });
  mb.addCylinder({ pos: pt(0, 1.40, -0.92), rBot: 0.18, rTop: 0.18, height: 0.44, segs: 10, rotX: Math.PI * 0.5, rotY: yaw, color: GUN, matId: 0.68, ao: 0.90, weldGrp: wgEng });
  mb.addStrut(pt(-0.42, 0.96, -1.18), pt(-0.56, 1.62, -1.52), 0.055, CHROME, 0.68, 0.92, 8, 0, wgEng);
  mb.addStrut(pt( 0.42, 0.96, -1.18), pt( 0.56, 1.62, -1.52), 0.055, CHROME, 0.68, 0.92, 8, 0, wgEng);
  mb.addStrut(pt(0.58, 1.04, -1.24), pt(1.14, 2.34, -2.02), 0.018, GUN, 0.78, 0.90, 5, 0, wgEng);
}

// ============================================================================
// 4. HERO 3: TOWERING SPINNING 3-BLADE SCRAP WIND TURBINE (strictly outward CCW!)
// ============================================================================
function buildScrapWindTurbine(mb) {
  const [hx, hy, hz] = TURBINE_HUB;
  const baseY = terrainHeight(hx, hz) - 0.10;
  const mastH = hy - baseY;

  const CONC = [0.58, 0.54, 0.44];
  const STEEL = [0.36, 0.35, 0.33];
  const DARK = [0.19, 0.18, 0.18];
  const RUST_BLADE = [0.52, 0.19, 0.12];
  const SCRAP_GREY = [0.42, 0.41, 0.38];

  const wgMast = mb.nextWeldGroup();
  mb.addCylinder({ pos: [hx, baseY + 0.68, hz], rBot: 0.84, rTop: 0.40, height: 1.40, segs: 12, color: CONC, matId: 0.34, ao: 0.82, weldGrp: wgMast });
  mb.addCylinder({ pos: [hx, baseY + 1.38 + (mastH - 1.38) * 0.5, hz], rBot: 0.34, rTop: 0.21, height: mastH - 1.38, segs: 12, color: STEEL, matId: 0.68, ao: 0.88, weldGrp: wgMast });
  for (const fy of [1.45, 2.85, 4.25]) {
    mb.addCylinder({ pos: [hx, baseY + fy, hz], rBot: 0.37 - fy * 0.025, rTop: 0.37 - fy * 0.025, height: 0.12, segs: 12, color: DARK, matId: 0.68, ao: 0.86, weldGrp: wgMast });
  }
  const cT = Math.cos(TURBINE_YAW), sT = Math.sin(TURBINE_YAW);
  const nOff = (lx, ly, lz) => [hx + lx * cT + lz * sT, hy + ly, hz - lx * sT + lz * cT];
  mb.addBox({ pos: nOff(0, 0.05, -0.30), size: [0.64, 0.60, 1.18], topScale: [0.82, 0.88], rotY: TURBINE_YAW, color: STEEL, matId: 0.68, ao: 0.88, weldGrp: wgMast });
  mb.addCylinder({ pos: nOff(0, 0.0, 0.36), rBot: 0.32, rTop: 0.22, height: 0.36, segs: 12, rotX: Math.PI * 0.5, rotY: TURBINE_YAW, color: DARK, matId: 0.68, ao: 0.90, weldGrp: wgMast });

  const hubFront = nOff(0, 0, 0.48);
  const wgRot = mb.nextWeldGroup();
  mb.addCylinder({ pos: hubFront, rBot: 0.24, rTop: 0.10, height: 0.38, segs: 10, rotX: Math.PI * 0.5, rotY: TURBINE_YAW, color: RUST_BLADE, matId: 0.68, ao: 0.92, animGrp: 1, weldGrp: wgRot });

  const rightAxis = [cT, 0, -sT];
  const fwdAxis = [sT, 0, cT];

  for (let b = 0; b < 3; b++) {
    const wgB = mb.nextWeldGroup();
    const ang = b * (Math.PI * 2 / 3) + 0.55;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const radDir = [rightAxis[0] * ca, sa, rightAxis[2] * ca];
    const tanDir = [-rightAxis[0] * sa, ca, -rightAxis[2] * sa];

    const bPt = (rDist, tOff, fOff) => [
      hubFront[0] + radDir[0] * rDist + tanDir[0] * tOff + fwdAxis[0] * fOff,
      hubFront[1] + radDir[1] * rDist + tanDir[1] * tOff + fwdAxis[1] * fOff,
      hubFront[2] + radDir[2] * rDist + tanDir[2] * tOff + fwdAxis[2] * fOff,
    ];

    mb.addStrut(bPt(0.16, 0, 0.0), bPt(2.85, 0.03, 0.04), 0.075, DARK, 0.68, 0.88, 6, 1, wgB);

    const segs = [
      { r0: 0.42, r1: 1.06, wL: -0.22, wR: 0.28, col: RUST_BLADE },
      { r0: 1.00, r1: 1.72, wL: -0.32, wR: 0.32, col: SCRAP_GREY },
      { r0: 1.66, r1: 2.38, wL: -0.29, wR: 0.26, col: RUST_BLADE },
      { r0: 2.32, r1: 2.95, wL: -0.20, wR: 0.18, col: SCRAP_GREY },
    ];
    segs.forEach((s, si) => {
      const pitch = 0.20;
      const thick = 0.055;
      const fShift = 0.03 + (si & 1) * 0.02;
      const p00 = bPt(s.r0, s.wL, fShift - s.wL * pitch);
      const p10 = bPt(s.r0, s.wR, fShift - s.wR * pitch);
      const p11 = bPt(s.r1, s.wR * 0.92, fShift - s.wR * pitch * 0.85);
      const p01 = bPt(s.r1, s.wL * 0.92, fShift - s.wL * pitch * 0.85);
      const q00 = bPt(s.r0, s.wL, fShift - thick - s.wL * pitch);
      const q10 = bPt(s.r0, s.wR, fShift - thick - s.wR * pitch);
      const q11 = bPt(s.r1, s.wR * 0.92, fShift - thick - s.wR * pitch * 0.85);
      const q01 = bPt(s.r1, s.wL * 0.92, fShift - thick - s.wL * pitch * 0.85);

      // Strictly outward CCW winding on all 6 faces of each scrap plate!
      const pushF = (c0, c1, c2, c3, aoVal) => {
        const n = norm3(cross3(sub3(c1, c0), sub3(c2, c0)));
        const i0 = mb.pushVert(c0, n, [0, 0], s.col, 0.68, aoVal, 0.20, 1, wgB);
        const i1 = mb.pushVert(c1, n, [1, 0], s.col, 0.68, aoVal, 0.20, 1, wgB);
        const i2 = mb.pushVert(c2, n, [1, 1], s.col, 0.68, aoVal, 0.20, 1, wgB);
        const i3 = mb.pushVert(c3, n, [0, 1], s.col, 0.68, aoVal, 0.20, 1, wgB);
        mb.addQuad(i0, i1, i2, i3);
      };
      pushF(p00, p01, p11, p10, 0.94); // front (+fwd)
      pushF(q10, q11, q01, q00, 0.78); // back (-fwd)
      pushF(q00, q01, p01, p00, 0.82); // leading edge (-tan)
      pushF(p10, p11, q11, q10, 0.82); // trailing edge (+tan)
      pushF(p01, q01, q11, p11, 0.88); // tip (+rad)
      pushF(q00, p00, p10, q10, 0.76); // root (-rad)
    });
  }
}

// ============================================================================
// 5. HERO 4: STEEL LATTICE TRUSS POWER PYLONS + OVERHEAD SAGGING POWER CABLES
// ============================================================================
function buildPowerPylon(mb, px, pz, height, yaw) {
  const py = terrainHeight(px, pz) - 0.12;
  const cY = Math.cos(yaw), sY = Math.sin(yaw);
  const pt = (lx, ly, lz) => [px + lx * cY + lz * sY, py + ly, pz - lx * sY + lz * cY];

  const CONC = [0.58, 0.54, 0.44];
  const DARK = [0.16, 0.16, 0.18];
  const RUST = [0.36, 0.22, 0.14];

  const wg = mb.nextWeldGroup();
  mb.addBox({ pos: pt(0, 0.42, 0), size: [0.92, 0.90, 0.92], topScale: [0.84, 0.84], rotY: yaw, color: CONC, matId: 0.34, ao: 0.82, weldGrp: wg });

  const yStart = 0.84, yEnd = height;
  const wBot = 0.30, wTop = 0.16;
  const bays = 5;
  const legPt = (sx, sz, u) => {
    const w = lerp(wBot, wTop, u);
    return pt(sx * w, lerp(yStart, yEnd, u), sz * w);
  };

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      mb.addStrut(legPt(sx, sz, 0), legPt(sx, sz, 1), 0.042, DARK, 0.68, 0.86, 5, 0, wg);
    }
  }
  for (let b = 0; b < bays; b++) {
    const u0 = b / bays, u1 = (b + 1) / bays;
    const corners0 = [legPt(-1, 1, u0), legPt(1, 1, u0), legPt(1, -1, u0), legPt(-1, -1, u0)];
    const corners1 = [legPt(-1, 1, u1), legPt(1, 1, u1), legPt(1, -1, u1), legPt(-1, -1, u1)];
    for (let f = 0; f < 4; f++) {
      const nf = (f + 1) % 4;
      mb.addStrut(corners1[f], corners1[nf], 0.025, RUST, 0.68, 0.84, 4, 0, wg);
      mb.addStrut(corners0[f], corners1[nf], 0.022, DARK, 0.68, 0.84, 4, 0, wg);
      mb.addStrut(corners0[nf], corners1[f], 0.022, DARK, 0.68, 0.84, 4, 0, wg);
    }
  }

  const armW = 1.02;
  mb.addBox({ pos: pt(0, yEnd + 0.06, 0), size: [armW * 2.0, 0.14, 0.18], rotY: yaw, color: DARK, matId: 0.68, ao: 0.90, weldGrp: wg });
  for (const sx of [-0.88, 0.88]) {
    mb.addCylinder({ pos: pt(sx * armW, yEnd + 0.22, 0), rBot: 0.07, rTop: 0.05, height: 0.22, segs: 8, color: [0.24, 0.56, 0.62], matId: 0.46, ao: 0.92, weldGrp: wg });
  }

  return {
    leftPin: pt(-0.88 * armW, yEnd + 0.26, 0),
    rightPin: pt( 0.88 * armW, yEnd + 0.26, 0),
  };
}

// ============================================================================
// 6. JUNKYARD PROPS: HALF-BURIED TIRES, CORRUGATED FENCES, OIL DRUMS, CRATE & GRASS
// ============================================================================
function buildJunkyardProps(mb) {
  const rng = mulberry32(4217);

  const TIRE = [0.12, 0.12, 0.13];
  const tireSpots = [
    [-2.25,  0.35, 0.28], [-1.92,  0.90, 0.45], [-1.62,  1.45, 0.15],
    [ 2.68,  0.25, -0.35], [ 2.92,  0.88, -0.10],
  ];
  for (const [tx, tz, ry] of tireSpots) {
    const wg = mb.nextWeldGroup();
    const ty = terrainHeight(tx, tz) + 0.10;
    mb.addCylinder({ pos: [tx, ty, tz], rBot: 0.35, rTop: 0.35, height: 0.25, segs: 14, rotZ: Math.PI * 0.5, rotY: ry, color: TIRE, capColor: [0.06, 0.06, 0.07], matId: 0.78, ao: 0.74, weldGrp: wg });
  }

  const DRUM_RED = [0.76, 0.19, 0.14];
  const DRUM_TEAL = [0.18, 0.52, 0.56];
  const DRUM_YEL = [0.84, 0.60, 0.14];
  const drums = [
    [-2.05, -0.52, DRUM_RED, false, 0.0],
    [-2.52, -0.92, DRUM_TEAL, false, 0.2],
    [-2.25, -1.35, DRUM_YEL, false, -0.3],
    [ 1.98, -0.68, DRUM_RED, false, 0.4],
    [ 2.52, -1.05, DRUM_TEAL, true, 0.65],
    [-1.25, -3.65, DRUM_YEL, false, 0.1],
  ];
  for (const [dx, dz, col, tipped, ry] of drums) {
    const wg = mb.nextWeldGroup();
    const dy = terrainHeight(dx, dz) + (tipped ? 0.28 : 0.47);
    mb.addCylinder({
      pos: [dx, dy, dz], rBot: 0.28, rTop: 0.28, height: 0.94, segs: 12,
      rotZ: tipped ? Math.PI * 0.5 : 0, rotY: ry, color: col, capColor: [0.22, 0.22, 0.24], matId: 0.58, ao: 0.86, weldGrp: wg,
    });
    for (const off of [-0.18, 0.18]) {
      const pOff = tipped ? [dx + Math.cos(ry) * off, dy, dz - Math.sin(ry) * off] : [dx, dy + off, dz];
      mb.addCylinder({
        pos: pOff, rBot: 0.30, rTop: 0.30, height: 0.055, segs: 12,
        rotZ: tipped ? Math.PI * 0.5 : 0, rotY: ry, color: [0.18, 0.18, 0.20], matId: 0.68, ao: 0.84, weldGrp: wg,
      });
    }
  }

  // Bolted steel supply chest (left foreground beside buggy!)
  {
    const cx = -1.78, cz = 2.08;
    const cy = terrainHeight(cx, cz) + 0.31;
    const wg = mb.nextWeldGroup();
    mb.addBox({ pos: [cx, cy, cz], size: [1.14, 0.60, 0.66], topScale: [0.95, 0.94], rotY: 0.42, color: [0.24, 0.25, 0.28], topColor: [0.34, 0.35, 0.38], matId: 0.68, ao: 0.88, weldGrp: wg });
    mb.addBox({ pos: [cx, cy + 0.33, cz], size: [1.06, 0.12, 0.60], rotY: 0.42, color: [0.88, 0.62, 0.14], matId: 0.46, ao: 0.96, weldGrp: wg });
    mb.addBox({ pos: [cx + 0.14, cy + 0.15, cz + 0.31], size: [0.16, 0.08, 0.08], rotY: 0.42, color: [0.24, 1.0, 0.42], matId: 0.95, ao: 1.0, weldGrp: wg });
  }

  // Corrugated scrap-metal barricade fences
  const fences = [
    { x: -3.75, z: -2.25, yaw: 0.40, panels: 4 },
    { x:  1.75, z: -3.75, yaw: -0.44, panels: 3 },
    { x: -0.95, z: -4.45, yaw: 0.08, panels: 3 },
  ];
  const SCRAP_COLS = [[0.52, 0.24, 0.15], [0.44, 0.40, 0.34], [0.66, 0.45, 0.18], [0.34, 0.36, 0.38]];
  for (const fn of fences) {
    const cF = Math.cos(fn.yaw), sF = Math.sin(fn.yaw);
    for (let i = 0; i < fn.panels; i++) {
      const wg = mb.nextWeldGroup();
      const ox = (i - (fn.panels - 1) * 0.5) * 1.04;
      const fx = fn.x + ox * cF, fz = fn.z - ox * sF;
      const fy = terrainHeight(fx, fz);
      const pH = 1.45 + (rng() - 0.5) * 0.25;
      const tilt = (rng() - 0.5) * 0.08;
      mb.addBox({ pos: [fx - 0.47 * cF, fy + pH * 0.52, fz + 0.47 * sF], size: [0.11, pH + 0.20, 0.11], rotY: fn.yaw, color: [0.20, 0.19, 0.19], matId: 0.68, ao: 0.80, weldGrp: wg });
      const col = SCRAP_COLS[(i + Math.floor(rng() * 4)) % SCRAP_COLS.length];
      for (let r = -1; r <= 1; r++) {
        const rx = fx + r * 0.30 * cF, rz = fz - r * 0.30 * sF;
        mb.addBox({ pos: [rx, fy + pH * 0.50, rz], size: [0.32, pH, 0.09 + (r === 0 ? 0.04 : 0.0)], rotZ: tilt, rotY: fn.yaw, color: col, matId: 0.68, ao: 0.86, weldGrp: wg });
      }
    }
  }

  // Crooked weathered yellow roadside warning signpost
  {
    const sx = -2.35, sz = 2.75;
    const sy = terrainHeight(sx, sz);
    const wg = mb.nextWeldGroup();
    mb.addStrut([sx, sy - 0.1, sz], [sx + 0.10, sy + 2.18, sz - 0.08], 0.040, [0.36, 0.22, 0.15], 0.68, 0.86, 6, 0, wg);
    mb.addBox({ pos: [sx + 0.09, sy + 1.92, sz - 0.06], size: [0.56, 0.56, 0.05], rotZ: Math.PI * 0.25 + 0.06, rotY: 0.48, color: [0.92, 0.68, 0.14], matId: 0.46, ao: 0.96, weldGrp: wg });
    mb.addBox({ pos: [sx + 0.11, sy + 1.96, sz - 0.02], size: [0.09, 0.25, 0.06], rotZ: 0.06, rotY: 0.48, color: [0.08, 0.08, 0.09], matId: 0.78, ao: 0.90, weldGrp: wg });
    mb.addBox({ pos: [sx + 0.10, sy + 1.76, sz - 0.02], size: [0.09, 0.09, 0.06], rotZ: 0.06, rotY: 0.48, color: [0.08, 0.08, 0.09], matId: 0.78, ao: 0.90, weldGrp: wg });
  }

  // Clustered dry desert scrub grass tufts (animGrp = 2 -> subtle breeze sway, no red hull!)
  const wgGrass = mb.nextWeldGroup();
  for (let i = 0; i < 48; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = 2.5 + rng() * 6.4;
    const gx = Math.cos(ang) * rad;
    const gz = Math.sin(ang) * rad;
    if (roadMaskAt(gx, gz) > 0.62) continue;
    if (Math.hypot(gx + 0.75, gz + 1.85) < 2.3) continue;
    const gy = terrainHeight(gx, gz) - 0.03;
    const blades = 5 + Math.floor(rng() * 3);
    for (let b = 0; b < blades; b++) {
      const ba = (b / blades) * Math.PI * 2 + rng() * 0.5;
      const bh = 0.26 + rng() * 0.34;
      const lean = 0.12 + rng() * 0.18;
      const bw = 0.055;
      const dx = Math.cos(ba), dz = Math.sin(ba);
      const sx = -dz * bw, sz = dx * bw;
      const p0 = [gx - sx, gy, gz - sz];
      const p1 = [gx + sx, gy, gz + sz];
      const p2 = [gx + dx * lean, gy + bh, gz + dz * lean];
      const n = norm3([dx, 0.55, dz]);
      const colB = [0.34, 0.31, 0.16];
      const colT = [0.58, 0.53, 0.26];
      const i0 = mb.pushVert(p0, n, [0, 0], colB, 0.86, 0.65, 0.0, 2, wgGrass);
      const i1 = mb.pushVert(p1, n, [1, 0], colB, 0.86, 0.65, 0.0, 2, wgGrass);
      const i2 = mb.pushVert(p2, n, [0.5, 1], colT, 0.86, 0.95, 0.0, 2, wgGrass);
      mb.addTri(i0, i1, i2);
    }
  }
}

// ============================================================================
// 7. FOREGROUND FACETED SANDSTONE BOULDERS + DISTANT JAGGED CANYON SPIRES (360°!)
// ============================================================================
function buildRocksAndCanyon(mb) {
  const ROCK_FG = [0.56, 0.45, 0.30];
  const ROCK_FG2 = [0.49, 0.39, 0.26];
  const ROCK_FAR = [0.46, 0.38, 0.24];

  const fgRocks = [
    { x:  4.25, z:  2.35, s: [2.10, 1.42, 1.72], ry: 0.4, seed: 101, col: ROCK_FG },
    { x:  5.10, z: -0.20, s: [1.65, 1.15, 1.45], ry: 1.2, seed: 102, col: ROCK_FG2 },
    { x: -4.65, z:  2.25, s: [1.85, 1.28, 1.60], ry: 2.1, seed: 103, col: ROCK_FG },
    { x: -5.15, z: -0.65, s: [2.05, 1.65, 1.70], ry: 0.8, seed: 104, col: ROCK_FG2 },
    { x: -4.25, z: -4.75, s: [2.35, 1.95, 1.85], ry: 1.7, seed: 105, col: ROCK_FG },
    { x:  4.55, z: -4.95, s: [2.20, 1.80, 1.90], ry: 2.8, seed: 106, col: ROCK_FG2 },
    { x:  0.65, z: -5.95, s: [1.95, 1.35, 1.60], ry: 0.5, seed: 107, col: ROCK_FG },
    { x: -2.65, z:  4.85, s: [1.28, 0.78, 1.10], ry: 1.9, seed: 108, col: ROCK_FG2 },
    { x:  3.05, z:  4.65, s: [1.14, 0.68, 0.98], ry: 0.2, seed: 109, col: ROCK_FG },
  ];
  for (const r of fgRocks) {
    mb.addRock({
      pos: [r.x, terrainHeight(r.x, r.z) - 0.16, r.z],
      scale: r.s, rotY: r.ry, seed: r.seed, color: r.col, matId: 0.22, animGrp: 0,
      spire: false, stacks: 7, slices: 14, smoothNorms: false,
    });
  }

  // Towering jagged distant canyon spires (smoothNorms:true so Sobel draws ONLY crisp jagged silhouettes in haze!)
  const spires = [
    { ang: -1.16, r: 24.0, s: [4.6,  7.4, 4.2], seed: 201 }, // Jagged spire right behind the spinning wind turbine!
    { ang: -1.78, r: 27.5, s: [5.4,  6.8, 4.8], seed: 202 }, // Central-left dramatic mesa peak flanking the moon!
    { ang: -2.35, r: 22.5, s: [6.0,  5.8, 5.2], seed: 203 },
    { ang: -2.92, r: 24.5, s: [5.8,  5.2, 5.0], seed: 204 },
    { ang:  2.75, r: 25.0, s: [5.5,  5.8, 4.8], seed: 205 },
    { ang:  2.15, r: 26.5, s: [6.0,  6.4, 5.2], seed: 206 },
    { ang:  1.52, r: 28.0, s: [5.2,  5.4, 4.6], seed: 207 },
    { ang:  0.88, r: 25.5, s: [5.8,  6.2, 5.0], seed: 208 },
    { ang:  0.30, r: 23.0, s: [5.6,  5.5, 4.8], seed: 209 },
    { ang: -0.28, r: 22.5, s: [5.4,  6.0, 4.5], seed: 210 },
    { ang: -0.74, r: 26.0, s: [4.5,  5.0, 4.2], seed: 211 },
    { ang: -1.48, r: 16.0, s: [3.6,  2.7, 3.2], seed: 221 },
    { ang: -2.08, r: 15.0, s: [3.8,  3.0, 3.3], seed: 222 },
    { ang: -0.52, r: 15.2, s: [3.5,  2.5, 3.0], seed: 223 },
    { ang:  1.12, r: 16.5, s: [3.8,  2.9, 3.4], seed: 224 },
    { ang:  2.42, r: 16.0, s: [4.0,  3.0, 3.2], seed: 225 },
  ];
  for (const sp of spires) {
    const sx = Math.cos(sp.ang) * sp.r;
    const sz = Math.sin(sp.ang) * sp.r;
    mb.addRock({
      pos: [sx, terrainHeight(sx, sz) - 0.85, sz],
      scale: sp.s, rotY: sp.ang + 0.6, seed: sp.seed, color: ROCK_FAR,
      matId: 0.14, animGrp: 3, spire: true, stacks: 10, slices: 18, smoothNorms: true,
    });
  }
}

export function buildWastelandDiorama() {
  const mb = new MeshBuilder();
  buildDesertTerrain(mb);
  const outpost = buildArmoredOutpost(mb);
  buildDesertBuggy(mb);
  buildScrapWindTurbine(mb);

  const pylonL = buildPowerPylon(mb, -3.15, 1.15, 5.15, 0.42);
  const pylonR = buildPowerPylon(mb,  4.85, 1.35, 4.95, -0.35);

  mb.addCable(pylonL.rightPin, outpost.cableAnchorLeft, 0.46, 0.025, 18);
  mb.addCable(pylonL.leftPin,  outpost.cableAnchorRight, 0.56, 0.023, 18);
  mb.addCable(pylonL.rightPin, pylonR.leftPin, 0.78, 0.027, 22);
  mb.addCable(outpost.cableAnchorRight, pylonR.rightPin, 0.54, 0.023, 18);

  buildJunkyardProps(mb);
  buildRocksAndCanyon(mb);
  return mb.finalize();
}
