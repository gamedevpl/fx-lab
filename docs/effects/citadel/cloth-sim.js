// Real-Time Full-Habit Aerodynamic Verlet Cloth Physics Engine for Citadel Choir (v9 — 60 FPS).
// Simulates the sorcerer's ENTIRE draped monastic habit as 5 live colliding cloth meshes in 1 GPU draw call:
//   1. 360° Pleated Lower Habit Skirt (28 x 14 closed cylinder, 392 verts) pinned at the belt
//   2. Heavy Monastic Outer Back Cloak (20 x 14 sheet, 280 verts) pinned across back shoulders
//   3. Left & Right 360° Tubular Bell Sleeves (2 x 16 x 10 closed tubes, 320 verts) with live forearm capsule colliders
//   4. Draped Monastic Hood / Cowl (20 x 11, 220 verts) with soft crown arch & live head + shoulder sphere colliders
// Physics: 2 substeps/frame, normal-projected aerodynamic drag ((v_wind - v)·N)·N for organic traveling fold waves
// without stiff parachute lift, radial vocal shockwaves when speaking, and dynamic smooth normals.

function transformPt(m, x, y, z, out, off) {
  out[off]     = m[0] * x + m[4] * y + m[8]  * z + m[12];
  out[off + 1] = m[1] * x + m[5] * y + m[9]  * z + m[13];
  out[off + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
}

function pushOutSphere(pos, i3, cx, cy, cz, r) {
  const dx = pos[i3] - cx;
  const dy = pos[i3 + 1] - cy;
  const dz = pos[i3 + 2] - cz;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 < r * r && d2 > 1e-8) {
    const inv = r / Math.sqrt(d2);
    pos[i3]     = cx + dx * inv;
    pos[i3 + 1] = cy + dy * inv;
    pos[i3 + 2] = cz + dz * inv;
  }
}

function pushOutCapsule(pos, i3, ax, ay, az, bx, by, bz, r) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const abLen2 = abx * abx + aby * aby + abz * abz || 1e-6;
  let t = ((pos[i3] - ax) * abx + (pos[i3 + 1] - ay) * aby + (pos[i3 + 2] - az) * abz) / abLen2;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  pushOutSphere(pos, i3, ax + abx * t, ay + aby * t, az + abz * t, r);
}

function createClothGrid({
  cols,
  rows,
  wrapU = false,
  matId = 2,
  stiffU = 0.94,
  stiffV = 0.98,
  stiffShear = 0.72,
  stiffBendU = 0.34,
  stiffBendV = 0.36,
  pinFn,
  tetherFn = null,
  initFn,
  colorFn,
  clothWeightFn,
}) {
  const n = cols * rows;
  const pos = new Float32Array(n * 3);
  const prev = new Float32Array(n * 3);
  const norm = new Float32Array(n * 3);
  const col = new Uint8Array(n * 3);
  const mat = new Uint8Array(n);
  const clothW = new Uint8Array(n);
  const invMass = new Float32Array(n);
  const tetherStiff = new Float32Array(n);
  const restLocal = new Float32Array(n * 3);

  const idx = (r, c) => r * cols + (wrapU ? ((c % cols) + cols) % cols : c);

  for (let r = 0; r < rows; r++) {
    const v = rows > 1 ? r / (rows - 1) : 0;
    for (let c = 0; c < cols; c++) {
      const u = wrapU ? (c / cols) : (cols > 1 ? c / (cols - 1) : 0);
      const i = r * cols + c;
      const p = initFn(u, v, r, c);
      restLocal[i * 3]     = p[0];
      restLocal[i * 3 + 1] = p[1];
      restLocal[i * 3 + 2] = p[2];
      pos[i * 3]     = p[0];
      pos[i * 3 + 1] = p[1];
      pos[i * 3 + 2] = p[2];
      prev[i * 3]     = p[0];
      prev[i * 3 + 1] = p[1];
      prev[i * 3 + 2] = p[2];

      const pinned = pinFn(r, c);
      invMass[i] = pinned ? 0.0 : 1.0;
      tetherStiff[i] = (!pinned && tetherFn) ? Math.max(0, Math.min(1, tetherFn(u, v, r, c))) : 0.0;

      const rgb = colorFn ? colorFn(u, v, r, c) : [7, 10, 14];
      col[i * 3]     = rgb[0];
      col[i * 3 + 1] = rgb[1];
      col[i * 3 + 2] = rgb[2];
      mat[i] = matId;
      clothW[i] = Math.max(0, Math.min(255, Math.round((clothWeightFn ? clothWeightFn(u, v) : v) * 255)));
    }
  }

  // Structural, shear & bend springs (rest lengths calibrated in exact world space on frame 0!)
  const cA = [];
  const cB = [];
  const cStiff = [];
  const addLink = (a, b, stiff) => {
    if (a === b) return;
    cA.push(a);
    cB.push(b);
    cStiff.push(stiff);
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = idx(r, c);
      if (wrapU || c + 1 < cols) addLink(a, idx(r, c + 1), stiffU);
      if (r + 1 < rows) addLink(a, idx(r + 1, c), stiffV);
      if (r + 1 < rows && (wrapU || c + 1 < cols)) {
        addLink(a, idx(r + 1, c + 1), stiffShear);
        addLink(idx(r, c + 1), idx(r + 1, c), stiffShear);
      }
      if (wrapU || c + 2 < cols) addLink(a, idx(r, c + 2), stiffBendU);
      if (r + 2 < rows) addLink(a, idx(r + 2, c), stiffBendV);
    }
  }

  // Triangle index buffer (CCW outward winding: (a, d, b), (b, d, e) -> (+r) x (+c))
  const uQuads = wrapU ? cols : (cols - 1);
  const triCount = (rows - 1) * uQuads * 2;
  const indices = new Uint16Array(triCount * 3);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < uQuads; c++) {
      const a = idx(r, c);
      const b = idx(r, c + 1);
      const d = idx(r + 1, c);
      const e = idx(r + 1, c + 1);
      indices[k++] = a; indices[k++] = d; indices[k++] = b;
      indices[k++] = b; indices[k++] = d; indices[k++] = e;
    }
  }

  return {
    cols, rows, wrapU, n,
    pos, prev, norm, col, mat, clothW, invMass, tetherStiff, restLocal,
    cA: new Uint16Array(cA),
    cB: new Uint16Array(cB),
    cRest: new Float32Array(cA.length),
    cStiff: new Float32Array(cStiff),
    cLen: cA.length,
    indices,
    initialized: false,
  };
}

function computeNormals(g) {
  const { cols, rows, wrapU, pos, norm } = g;
  for (let r = 0; r < rows; r++) {
    const rU = Math.max(0, r - 1);
    const rD = Math.min(rows - 1, r + 1);
    for (let c = 0; c < cols; c++) {
      const cL = wrapU ? (c - 1 + cols) % cols : Math.max(0, c - 1);
      const cR = wrapU ? (c + 1) % cols : Math.min(cols - 1, c + 1);
      const iL = (r * cols + cL) * 3;
      const iR = (r * cols + cR) * 3;
      const iU = (rU * cols + c) * 3;
      const iD = (rD * cols + c) * 3;
      const tx = pos[iR] - pos[iL];
      const ty = pos[iR + 1] - pos[iL + 1];
      const tz = pos[iR + 2] - pos[iL + 2];
      const bxv = pos[iD] - pos[iU];
      const byv = pos[iD + 1] - pos[iU + 1];
      const bzv = pos[iD + 2] - pos[iU + 2];
      // Cross(down, right) matches CCW outward winding (a, d, b)
      const nx = byv * tz - bzv * ty;
      const ny = bzv * tx - bxv * tz;
      const nz = bxv * ty - byv * tx;
      const nl = Math.hypot(nx, ny, nz) || 1.0;
      const i3 = (r * cols + c) * 3;
      norm[i3]     = nx / nl;
      norm[i3 + 1] = ny / nl;
      norm[i3 + 2] = nz / nl;
    }
  }
}

export function createSorcererClothSim(gl) {
  // 1. 360° FULL PLEATED LOWER HABIT SKIRT (36 x 16 = 576 verts):
  // Generous A-line pleated bell drape with supple horizontal pleat compliance so advancing knees & stair strides
  // glide effortlessly inside the robe (ZERO leg/boot clipping!), while sides & back pool richly onto the stone dais!
  const skirt = createClothGrid({
    cols: 36,
    rows: 16,
    wrapU: true,
    matId: 2,
    stiffU: 0.66,
    stiffV: 0.98,
    stiffShear: 0.50,
    stiffBendU: 0.16,
    stiffBendV: 0.36,
    pinFn: (r) => r === 0,
    initFn: (u, v) => {
      const ang = u * Math.PI * 2.0;
      const frontMask = Math.pow(Math.max(0.0, Math.cos(ang)), 2.5); // 1.0 straight ahead over boot toes
      const backMask  = Math.max(0.0, -Math.cos(ang));               // 1.0 behind heels
      const flare = Math.pow(v, 1.05);
      // Clean tailored monastic bell drape: moves smoothly down every obsidian step with his legs
      // (while the separate outer cape creates the dramatic 0.55m trailing stair train behind him!)
      const poolV = Math.max(0.0, (v - 0.82) / 0.18);
      const rx = 0.295 + 0.175 * flare + poolV * (0.04 + 0.05 * backMask);
      const rz = 0.235 + 0.165 * flare + poolV * (0.03 + 0.06 * backMask);
      const fold = 1.0 + 0.058 * v * (0.65 * Math.sin(ang * 8.0 + v * 0.4) + 0.35 * Math.cos(ang * 13.0));
      // Full floor-length hem (front clears boot toes cleanly at +0.032, sides/back brush the step at +0.012)
      const floorH = 0.012 + frontMask * 0.022;
      const y = Math.max(floorH, 0.895 - v * (0.895 - floorH + 0.05 * (1.0 - frontMask)));
      const zOff = -0.008 + frontMask * 0.016 * v - poolV * 0.05 * backMask;
      return [Math.sin(ang) * rx * fold, y, zOff + Math.cos(ang) * rz * fold];
    },
    colorFn: (u, v) => {
      const ang = u * Math.PI * 2.0;
      const ao = (0.62 + 0.38 * (0.5 + 0.5 * Math.sin(ang * 8.0))) * (0.58 + 0.42 * (1.0 - v * 0.42));
      return [Math.round(7 * ao), Math.round(9 * ao), Math.round(13 * ao)];
    },
    clothWeightFn: (u, v) => Math.pow(v, 1.15),
  });

  // 2. OVER-LONG TRAILING MONASTIC OUTER CLOAK (20 x 16 = 320 verts):
  // Pinned tightly INTO the hood nape & shoulder line (ZERO back shelf/hump!), sweeping down and trailing ~0.55m across the dais!
  const cape = createClothGrid({
    cols: 20,
    rows: 16,
    wrapU: false,
    matId: 2,
    pinFn: (r) => r === 0,
    initFn: (u, v, r) => {
      const su = u * 2.0 - 1.0;
      const halfAng = (58 + v * 22) * Math.PI / 180;
      const ang = Math.PI + su * halfAng;
      const trainV = Math.max(0.0, (v - 0.72) / 0.28); // final 28% pools & drags along the dais floor!
      // Smoothly widens from snug hood nape (rx=0.25, rz=0.14) over shoulders down to flowing hem & train (NO shoulder shelf!)
      const shoulderEase = Math.pow(Math.min(1.0, v / 0.24), 0.75);
      const rx = 0.25 + shoulderEase * 0.13 + v * 0.16 + trainV * 0.10;
      const rz = 0.14 + shoulderEase * 0.08 + v * 0.10;
      const topY = 1.49 - (su * su) * 0.10; // arched collar: highest tucked cleanly under back of hood, sloping over shoulders!
      const y = Math.max(0.014, topY - v * 1.92) + (r === 15 ? 0.008 * Math.sin(su * 12.0) : 0.0);
      const zSweep = -0.025 - Math.pow(v, 1.30) * 0.11 - Math.pow(trainV, 1.15) * 0.54;
      const fold = 1.0 + 0.05 * v * Math.sin(su * 11.0);
      return [Math.sin(ang) * rx * fold, y, zSweep + Math.cos(ang) * rz * fold];
    },
    colorFn: (u, v) => {
      const f = 0.55 + 0.45 * (1.0 - v * 0.45);
      return [Math.round(6 * f), Math.round(8 * f), Math.round(12 * f)];
    },
    clothWeightFn: (u, v) => Math.pow(v, 1.25),
  });

  // 3 & 4. LEFT & RIGHT 360° TUBULAR BELL SLEEVES (2 x 16 x 10 = 320 verts, matId=8: black outside, crimson inside!)
  // Bound LIVE to the 2-bone IK skeleton (bones.ikL / bones.ikR): upper ring pinned to upper-arm bone,
  // upper/forearm capsules collide live as the elbows bend, drop low, gesture, or fling skyward!
  function makeTubularSleeve(side) {
    const L1 = 0.36;
    const L2 = 0.32;
    return {
      side,
      L1,
      L2,
      grid: createClothGrid({
        cols: 16,
        rows: 10,
        wrapU: true,
        matId: 8, // Outer matte black wool, inner !gl_FrontFacing blood-crimson lining!
        pinFn: (r) => r === 0,
        tetherFn: (u, v) => {
          // Firm anatomical tracking along the upper & lateral sleeve perimeter all the way to the cuff
          // so when BOTH arms shoot skyward in Act III, the bell sleeves rise cleanly WITH the arms (ZERO "four arms"!),
          // while the lower hanging bell fold (sa < -0.15) drapes organically under gravity!
          const a = -u * Math.PI * 2.0;
          const sa = Math.sin(a);
          if (sa > 0.15 && v < 0.96) {
            return (0.28 + 0.16 * ((sa - 0.15) / 0.85)) * (1.0 - v * 0.28);
          }
          return 0.08 * (1.0 - v * 0.45);
        },
        initFn: (u, v) => {
          // Canonical bone-local sleeve tube along +Z: v=0 -> z=0.08 (upper arm), v=0.45 -> elbow (0.36), v=1.0 -> wrist (0.64)
          const zTotal = 0.08 + v * (L1 + L2 - 0.12);
          const rSide = 0.106 + v * 0.044;
          const rTop  = 0.100 + v * 0.016;
          const rBot  = 0.108 + Math.sin(v * Math.PI * 0.85) * 0.095 + v * 0.115;
          // Negative angle makes (+r_dir) x (+c_dir) = (+Z) x (-Y) = +X -> exact CCW outward front faces!
          const a = -u * Math.PI * 2.0;
          const ca = Math.cos(a), sa = Math.sin(a);
          const fold = 1.0 + 0.042 * v * Math.sin(a * 5.0 + v * 2.8);
          const rY = sa >= 0 ? rTop : rBot * fold;
          return [ca * rSide * fold, sa * rY, zTotal];
        },
        colorFn: (u, v) => {
          const sa = Math.sin(-u * Math.PI * 2.0);
          const ao = 0.56 + 0.44 * (0.5 + 0.5 * sa) * (1.0 - v * 0.25);
          return [Math.round(6 * ao), Math.round(8 * ao), Math.round(12 * ao)];
        },
        clothWeightFn: (u, v) => Math.pow(v, 1.1),
      }),
    };
  }
  const sleeveLData = makeTubularSleeve(-1);
  const sleeveRData = makeTubularSleeve(1);

  // 5. POINTED GOTHIC MONK HOOD / COWL (20 x 11 = 220 verts, matId=9: matte wool outside, pitch-black inside!)
  // Crisp monastic pointed A-frame top crease (ZERO round Vader helmet dome!), with free-draping cheeks & shoulder skirts!
  const hood = createClothGrid({
    cols: 20,
    rows: 11,
    wrapU: false,
    matId: 9,
    pinFn: (r) => r === 0,
    tetherFn: (u, v) => {
      const au = Math.abs(u * 2.0 - 1.0);
      // 1. Support the Gothic top ridge & front brow arch (au < 0.34, all the way to v=1.0) so the brow
      //    NEVER sags or clips down across the eyes/nose.
      if (au < 0.34 && v > 0.08) {
        const edgeFade = Math.cos((au / 0.34) * Math.PI * 0.5);
        const browBoost = v > 0.72 ? 1.35 : 1.0;
        return Math.min(0.32, 0.20 * edgeFade * browBoost);
      }
      // 2. Stitch the lower shoulder-collar edge of the hood (au > 0.76) softly onto the robe shoulders
      //    so the cowl NEVER flares out sideways like stiff bat-wings during wind gusts!
      if (au > 0.76) {
        return 0.36 * ((au - 0.76) / 0.24);
      }
      return 0.0;
    },
    initFn: (u, v) => {
      const suU = u * 2.0 - 1.0;
      const au = Math.abs(suU);
      const su = suU < 0 ? -1.0 : 1.0;
      let crownY, crownZ, peakAdd, midX, flareX, dropY, edgeZ;
      if (v < 0.28) {
        const u0 = v / 0.28;
        crownY = 1.54 + Math.sin(u0 * Math.PI * 0.5) * 0.37;
        crownZ = -0.23 + u0 * 0.13;
        peakAdd = 0.025 + u0 * 0.045;
        midX = 0.068 + u0 * 0.078;
        flareX = 0.12 + u0 * 0.15;
        dropY = 1.39 - u0 * 0.02;
        edgeZ = -0.17 + u0 * 0.09;
      } else if (v < 0.68) {
        const u0 = (v - 0.28) / 0.40;
        const sPi = Math.sin(u0 * Math.PI);
        crownY = 1.92 + sPi * 0.018;
        crownZ = -0.10 + u0 * 0.17;
        peakAdd = 0.074 + sPi * 0.016;
        midX = 0.146 + sPi * 0.008;
        flareX = 0.275 + Math.sin(u0 * Math.PI * 0.6) * 0.025;
        dropY = 1.37 - u0 * 0.02;
        edgeZ = -0.08 + u0 * 0.15;
      } else {
        const u0 = (v - 0.68) / 0.32;
        // Clean Gothic monk brow arch clearing eyes/nose cleanly (NO sagging triangular fold across eyes!)
        crownY = 1.92 - Math.pow(u0, 1.35) * 0.115;
        crownZ = 0.07 + u0 * 0.145;
        peakAdd = 0.076 * (1.0 - u0 * 0.25);
        midX = 0.146 - u0 * 0.008;
        flareX = 0.268 - u0 * 0.028;
        dropY = 1.36 + u0 * 0.02;
        edgeZ = 0.07 + u0 * 0.065;
      }
      // Sharp Gothic triangular A-frame fold at crown -> natural straight-sloping monk cheeks -> shoulder drape!
      const apexPoint = peakAdd * Math.pow(1.0 - au, 1.85);
      const yCurve = Math.pow(au, 1.18);
      const y = crownY * (1.0 - yCurve) + dropY * yCurve + apexPoint;
      const templeX = Math.pow(au, 0.88) * midX;
      const shoulderFlare = Math.pow(Math.max(0.0, (au - 0.42) / 0.58), 1.25) * (flareX - midX);
      const fold = 1.0 + 0.022 * au * Math.sin(suU * 8.0 + v * 3.0);
      const x = su * (templeX + shoulderFlare) * fold;
      const z = crownZ * (1.0 - au * 0.42) + edgeZ * (au * 0.42);
      return [x, y, z];
    },
    colorFn: (u, v) => {
      const au = Math.abs(u * 2.0 - 1.0);
      const h = 1.0 - au * 0.42;
      const k = 0.55 + 0.45 * h * (0.85 + 0.15 * v);
      return [Math.round(7 * k), Math.round(9 * k), Math.round(13 * k)];
    },
    clothWeightFn: (u, v) => Math.abs(u * 2.0 - 1.0) * (0.35 + 0.65 * v),
  });

  const panels = [
    { kind: "skirt",  grid: skirt,            bone: "body" },
    { kind: "cape",   grid: cape,             bone: "body" },
    { kind: "sleeve", grid: sleeveLData.grid, bone: "ikL", L1: sleeveLData.L1, L2: sleeveLData.L2 },
    { kind: "sleeve", grid: sleeveRData.grid, bone: "ikR", L1: sleeveRData.L1, L2: sleeveRData.L2 },
    { kind: "hood",   grid: hood,             bone: "body" },
  ];

  // Merge all 5 simulated cloth meshes into 1 single GPU draw call!
  let totalVerts = 0;
  let totalIndices = 0;
  for (const p of panels) {
    p.vOff = totalVerts;
    p.iOff = totalIndices;
    totalVerts += p.grid.n;
    totalIndices += p.grid.indices.length;
  }

  const allPos = new Float32Array(totalVerts * 3);
  const allNorm = new Float32Array(totalVerts * 3);
  const allCol = new Uint8Array(totalVerts * 3);
  const allMat = new Uint8Array(totalVerts);
  const allClothW = new Uint8Array(totalVerts);
  const allIdx = new Uint16Array(totalIndices);

  for (const p of panels) {
    allCol.set(p.grid.col, p.vOff * 3);
    allMat.set(p.grid.mat, p.vOff);
    allClothW.set(p.grid.clothW, p.vOff);
    for (let i = 0; i < p.grid.indices.length; i++) {
      allIdx[p.iOff + i] = p.grid.indices[i] + p.vOff;
    }
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, allPos.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, allNorm.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, allCol, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, 0, 0);

  const matBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, matBuf);
  gl.bufferData(gl.ARRAY_BUFFER, allMat, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 0, 0);

  const clothWBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, clothWBuf);
  gl.bufferData(gl.ARRAY_BUFFER, allClothW, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 1, gl.UNSIGNED_BYTE, true, 0, 0);

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, allIdx, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  const tmpPin = new Float32Array(3);
  const tmpShL = new Float32Array(3);
  const tmpShR = new Float32Array(3);
  const tmpChest = new Float32Array(3);
  const tmpHeadFront = new Float32Array(3);
  const tmpHeadBack = new Float32Array(3);
  const tmpFace = new Float32Array(3);
  const tmpPinHead = new Float32Array(3);
  const tmpCapA = new Float32Array(3);
  const tmpCapB = new Float32Array(3);

  // Save original pin masks so we can release ALL pins when the sorcerer vaporizes & restore cleanly on Reset!
  const origInvMassList = panels.map((p) => new Float32Array(p.grid.invMass));
  let isCollapsed = false;
  let isSettled = false;
  let collapseTime = 0.0;
  let collapseAnchor = [0, 0.28, 2.55];
  let prevBodyPos = null;

  function setCollapsed(flag, bodyOrigin) {
    const next = !!flag;
    if (next === isCollapsed) return;
    isCollapsed = next;
    isSettled = false;
    if (isCollapsed) {
      collapseTime = 0.0;
      const bx = bodyOrigin ? bodyOrigin[0] : 0;
      const by = bodyOrigin ? bodyOrigin[1] : 0.28;
      const bz = bodyOrigin ? bodyOrigin[2] : 2.62;
      collapseAnchor = [bx, by, Math.min(2.68, bz)];
      for (const p of panels) {
        const g = p.grid;
        const { pos, prev, invMass, n } = g;
        for (let i = 0; i < n; i++) {
          invMass[i] = 1.0; // Unpin all panels — unified shoulder-stitching keeps the entire habit together as ONE garment!
          const i3 = i * 3;
          const relH = Math.max(0.0, pos[i3 + 1] - by);
          // Calm unified settle straight down onto the lower step (NO flying apart onto different stairs!)
          const backEase = relH * (p.kind === "skirt" ? 0.010 : p.kind === "hood" ? 0.008 : 0.006);
          prev[i3]     = pos[i3];
          prev[i3 + 1] = pos[i3 + 1] + 0.004;
          prev[i3 + 2] = pos[i3 + 2] + backEase;
        }
      }
    } else {
      resetCloth();
    }
  }

  function resetCloth() {
    isCollapsed = false;
    isSettled = false;
    collapseTime = 0.0;
    prevBodyPos = null;
    for (let pi = 0; pi < panels.length; pi++) {
      const g = panels[pi].grid;
      g.invMass.set(origInvMassList[pi]);
      g.initialized = false;
    }
  }

  function transformSleevePt(ik, L1, lx, ly, lz, out, off) {
    if (lz <= L1) {
      transformPt(ik.upperMat, lx, ly, lz, out, off);
    } else {
      transformPt(ik.forearmMat, lx, ly, lz - L1, out, off);
    }
  }

  function stepPanel(p, bones, timeSec, dtSub, windStrength, blastStrength, bodyOrigin, headFront, headBack, faceShield, shL, shR, chestC, collapsed) {
    const g = p.grid;
    const isSleeve = (p.kind === "sleeve");
    const ik = isSleeve ? bones[p.bone] : null;
    const mat4Bone = isSleeve ? ik.upperMat : bones[p.bone];
    const { pos, prev, norm, invMass, tetherStiff, restLocal, n, cA, cB, cRest, cStiff, cLen } = g;

    // Frame 0 initialization + exact world-space spring rest length calibration (zero initial pop!)
    if (!g.initialized) {
      for (let i = 0; i < n; i++) {
        if (isSleeve) {
          transformSleevePt(ik, p.L1, restLocal[i * 3], restLocal[i * 3 + 1], restLocal[i * 3 + 2], pos, i * 3);
        } else {
          transformPt(mat4Bone, restLocal[i * 3], restLocal[i * 3 + 1], restLocal[i * 3 + 2], pos, i * 3);
        }
        prev[i * 3]     = pos[i * 3];
        prev[i * 3 + 1] = pos[i * 3 + 1];
        prev[i * 3 + 2] = pos[i * 3 + 2];
      }
      for (let c = 0; c < cLen; c++) {
        const a3 = cA[c] * 3, b3 = cB[c] * 3;
        cRest[c] = Math.hypot(pos[b3] - pos[a3], pos[b3 + 1] - pos[a3 + 1], pos[b3 + 2] - pos[a3 + 2]) || 1e-4;
      }
      computeNormals(g);
      g.initialized = true;
    }

    const dt2 = dtSub * dtSub;
    const invDt = 1.0 / Math.max(dtSub, 1e-4);
    // Live arm elevation factor (0 = resting down, 1 = raised skyward in Act III) so sleeves follow raised arms cleanly!
    const sleeveUpness = (isSleeve && !collapsed)
      ? Math.max(0.0, Math.min(1.0, ((ik.wristW[1] - ik.shoulderW[1]) + 0.05) * 1.6))
      : 0.0;
    const settleFade = collapsed ? Math.max(0.0, 1.0 - Math.max(0.0, collapseTime - 2.15) / 1.25) : 1.0;
    const damping = collapsed
      ? (0.34 + 0.56 * settleFade)
      : (p.kind === "hood" ? 0.945 : isSleeve ? (0.968 - sleeveUpness * 0.035) : 0.968);
    const gravity = collapsed
      ? (p.kind === "skirt" ? -18.5 : -16.5) * settleFade
      : (p.kind === "hood" ? -6.4 : isSleeve ? (-12.4 + sleeveUpness * 6.8) : -12.8);
    const bx = bodyOrigin[0], by = bodyOrigin[1], bz = bodyOrigin[2];

    // Live 2-bone IK upper-arm & forearm capsule endpoints in world space!
    const shW = isSleeve ? ik.shoulderW : null;
    const elW = isSleeve ? ik.elbowW : null;
    const wrW = isSleeve ? ik.wristW : null;

    // Traveling subterranean cavern air currents + radial vocal shockwave (EXACT zero wind once collapsed!)
    const gust = 0.65 + 0.35 * Math.sin(timeSec * 1.15) + 0.22 * Math.sin(timeSec * 2.6 + 0.8);
    const windAmp = collapsed ? 0.0 : (1.6 + windStrength * 2.2) * gust;
    const dragN = p.kind === "cape" ? 4.4 : p.kind === "skirt" ? 4.2 : p.kind === "sleeve" ? 3.8 : 2.3;
    const dragT = 0.28;

    // 1. Pinned vertices + Verlet integration with true normal-projected aerodynamic drag!
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      if (invMass[i] === 0.0) {
        transformPt(mat4Bone, restLocal[i3], restLocal[i3 + 1], restLocal[i3 + 2], tmpPin, 0);
        prev[i3]     = pos[i3];
        prev[i3 + 1] = pos[i3 + 1];
        prev[i3 + 2] = pos[i3 + 2];
        pos[i3]     = tmpPin[0];
        pos[i3 + 1] = tmpPin[1];
        pos[i3 + 2] = tmpPin[2];
        continue;
      }

      const px = pos[i3], py = pos[i3 + 1], pz = pos[i3 + 2];
      const dxv = (px - prev[i3]) * damping;
      const dyv = (py - prev[i3 + 1]) * damping;
      const dzv = (pz - prev[i3 + 2]) * damping;
      const vx = dxv * invDt;
      const vy = dyv * invDt;
      const vz = dzv * invDt;
      prev[i3] = px; prev[i3 + 1] = py; prev[i3 + 2] = pz;

      // Multi-frequency traveling spatial eddies (gentle on heavy skirt so front pleats never blow behind shins!)
      const ph1 = py * 3.1 - timeSec * 4.2 + px * 2.6;
      const ph2 = px * 4.2 + timeSec * 3.3 - pz * 3.4;
      const skirtWindScale = (p.kind === "skirt") ? 0.45 : 1.0;
      let wx = collapsed ? 0.0 : (Math.sin(ph1) * windAmp + Math.cos(timeSec * 0.78) * (0.75 + windStrength * 0.65)) * skirtWindScale;
      let wy = collapsed ? 0.0 : (Math.cos(ph2 * 0.8) * 0.42 * windAmp) * skirtWindScale;
      let wz = collapsed ? 0.0 : (((p.kind === "skirt") ? 0.04 : (-0.22 - windStrength * 0.32)) * gust + Math.cos(ph1 * 0.92 + 1.1) * windAmp * 0.95 * skirtWindScale);

      // Radial vocal / storm shockwave pulsing outward (heavy floor skirt stays grounded while cape/sleeves/hood whip wildly!)
      if (!collapsed && blastStrength > 0.02) {
        const rdx = px - bx;
        const rdy = py - (by + 1.55);
        const rdz = pz - (bz + 0.15);
        const rd = Math.hypot(rdx, rdy, rdz) || 1.0;
        const blastScale = (p.kind === "skirt") ? 0.22 : 1.0;
        const pulse = (3.0 + 2.6 * Math.sin(timeSec * 7.5 - rd * 4.2)) * blastStrength * blastScale;
        wx += (rdx / rd) * pulse;
        wy += (p.kind === "skirt") ? 0.0 : ((rdy / rd) * pulse * 0.30);
        wz += (rdz / rd) * pulse - blastStrength * 0.75 * blastScale;
      }

      // Relative wind velocity & normal-projected aerodynamic force: F_aero = N * ((w - v) · N) * dragN + (w - v) * dragT
      const rvx = wx - vx, rvy = wy - vy, rvz = wz - vz;
      const nx = norm[i3], ny = norm[i3 + 1], nz = norm[i3 + 2];
      const vn = rvx * nx + rvy * ny + rvz * nz;

      const ax = nx * vn * dragN + rvx * dragT;
      const ay = gravity + ny * vn * dragN + rvy * dragT;
      const az = nz * vn * dragN + rvz * dragT;

      pos[i3]     = px + dxv + ax * dt2;
      pos[i3 + 1] = py + dyv + ay * dt2;
      pos[i3 + 2] = pz + dzv + az * dt2;
    }

    // 2. Iterative Constraint Relaxation + Soft Shape Tethers + Live Body/IK-Arm/Head/Stair-Aware Floor Colliders
    // Smoothly chamfered obsidian altar stair surface matching Blender's 4 steps (+0.026m cloth clearance -> ZERO stair clipping!)
    function daisStepFloorY(z) {
      const ramp = (z0, z1, y0, y1) => {
        const t = Math.max(0, Math.min(1, (z - z0) / (z1 - z0)));
        return y0 + (y1 - y0) * t * t * (3 - 2 * t);
      };
      if (z <= 0.96) return 1.168;
      if (z <= 1.08) return ramp(0.96, 1.08, 1.168, 0.868);
      if (z <= 1.46) return 0.868;
      if (z <= 1.58) return ramp(1.46, 1.58, 0.868, 0.588);
      if (z <= 2.16) return 0.588;
      if (z <= 2.28) return ramp(2.16, 2.28, 0.588, 0.308);
      if (z <= 3.08) return 0.308;
      return -0.20;
    }
    const isSkirt = (p.kind === "skirt");
    const isCape = (p.kind === "cape");
    const isHood = (p.kind === "hood");
    const iters = isSkirt ? 6 : 4;

    // Precompute world-space body forward/right basis & boot instep shields so front skirt pleats ALWAYS drape
    // strictly IN FRONT of advancing knees & shins (NEVER slipping behind the leg collider!)
    const ll = isSkirt ? bones.legL : null;
    const lr = isSkirt ? bones.legR : null;
    let bFwdX = mat4Bone[8], bFwdZ = mat4Bone[10];
    const bFwdLen = Math.hypot(bFwdX, bFwdZ) || 1.0;
    bFwdX /= bFwdLen; bFwdZ /= bFwdLen;
    let bRightX = mat4Bone[0], bRightZ = mat4Bone[2];
    const bRightLen = Math.hypot(bRightX, bRightZ) || 1.0;
    bRightX /= bRightLen; bRightZ /= bRightLen;

    const instepL = ll && ll.foot ? [
      ll.foot.x + Math.sin(ll.foot.yaw) * 0.085,
      ll.foot.y + 0.088,
      ll.foot.z + Math.cos(ll.foot.yaw) * 0.085,
      ll.foot.y + 0.052,
    ] : null;
    const instepR = lr && lr.foot ? [
      lr.foot.x + Math.sin(lr.foot.yaw) * 0.085,
      lr.foot.y + 0.088,
      lr.foot.z + Math.cos(lr.foot.yaw) * 0.085,
      lr.foot.y + 0.052,
    ] : null;

    // One-sided directional capsule push: front skirt vertices can NEVER get trapped behind an advancing knee/shin!
    function pushSkirtCapsule(i3, ax, ay, az, bxC, byC, bzC, r, outX, outZ, isFront) {
      const abx = bxC - ax, aby = byC - ay, abz = bzC - az;
      const abLen2 = abx * abx + aby * aby + abz * abz || 1e-6;
      let t = ((pos[i3] - ax) * abx + (pos[i3 + 1] - ay) * aby + (pos[i3 + 2] - az) * abz) / abLen2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const cx = ax + abx * t, cy = ay + aby * t, cz = az + abz * t;
      const dx = pos[i3] - cx, dy = pos[i3 + 1] - cy, dz = pos[i3 + 2] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      // Front-side tunneling guard: if a front-skirt vertex fell behind the leg center within leg corridor, snap it forward!
      if (isFront) {
        const fwdDot = dx * bFwdX + dz * bFwdZ;
        const sideDist = Math.abs(dx * bRightX + dz * bRightZ);
        if (fwdDot < r * 0.86 && sideDist < r * 1.28 && Math.abs(dy) < 0.24) {
          // Push smoothly onto the front cylindrical surface of the leg along +bodyFwd + outward pleat direction
          const pushNeed = Math.sqrt(Math.max(0.0, r * r - sideDist * sideDist * 0.38));
          const targetDot = Math.max(fwdDot, pushNeed);
          const delta = targetDot - fwdDot;
          pos[i3]     += bFwdX * delta + outX * delta * 0.14;
          pos[i3 + 2] += bFwdZ * delta + outZ * delta * 0.14;
          return;
        }
      }
      if (d2 < r * r && d2 > 1e-8) {
        // Bias push outward along vertex's canonical skirt normal so cloth always wraps outside the leg
        let px = dx + outX * 0.04;
        let py = dy * 0.35;
        let pz = dz + outZ * 0.04;
        const pl = Math.hypot(px, py, pz) || 1e-5;
        pos[i3]     = cx + (px / pl) * r;
        pos[i3 + 1] = cy + (py / pl) * r;
        pos[i3 + 2] = cz + (pz / pl) * r;
      }
    }

    function collideSkirtVertex(i3, applyFriction) {
      // Skirt floor tracks current stance step height cleanly (prevents hem from snagging on higher upper risers behind him!)
      const stepFy = daisStepFloorY(pos[i3 + 2]);
      const fy = Math.min(stepFy, by + 0.16);
      if (pos[i3 + 1] < fy) {
        pos[i3 + 1] = fy;
        if (applyFriction) {
          prev[i3]     = prev[i3]     * 0.94 + pos[i3] * 0.06;
          prev[i3 + 2] = prev[i3 + 2] * 0.94 + pos[i3 + 2] * 0.06;
        }
      }
      const lx = restLocal[i3], lz = restLocal[i3 + 2];
      const lLen = Math.hypot(lx, lz) || 1.0;
      const ux = lx / lLen, uz = lz / lLen;
      const outX = bRightX * ux + bFwdX * uz;
      const outZ = bRightZ * ux + bFwdZ * uz;
      const isFrontL = (uz > 0.12 && lx <= 0.18);
      const isFrontR = (uz > 0.12 && lx >= -0.18);

      // Live 2-bone Leg IK thigh, shin, ankle-cuff & boot-instep colliders keep the pleated wool cleanly outside both legs!
      if (ll && lr) {
        pushSkirtCapsule(i3, ll.hipW[0], ll.hipW[1], ll.hipW[2], ll.kneeW[0], ll.kneeW[1], ll.kneeW[2], 0.134, outX, outZ, isFrontL);
        pushSkirtCapsule(i3, ll.kneeW[0], ll.kneeW[1], ll.kneeW[2], ll.ankleW[0], ll.ankleW[1], ll.ankleW[2], 0.122, outX, outZ, isFrontL);
        pushOutSphere(pos, i3, ll.ankleW[0], ll.ankleW[1] + 0.04, ll.ankleW[2], 0.116);
        if (instepL && pos[i3 + 1] > instepL[3]) {
          pushOutSphere(pos, i3, instepL[0], instepL[1], instepL[2], 0.102);
        }
        pushSkirtCapsule(i3, lr.hipW[0], lr.hipW[1], lr.hipW[2], lr.kneeW[0], lr.kneeW[1], lr.kneeW[2], 0.134, outX, outZ, isFrontR);
        pushSkirtCapsule(i3, lr.kneeW[0], lr.kneeW[1], lr.kneeW[2], lr.ankleW[0], lr.ankleW[1], lr.ankleW[2], 0.122, outX, outZ, isFrontR);
        pushOutSphere(pos, i3, lr.ankleW[0], lr.ankleW[1] + 0.04, lr.ankleW[2], 0.116);
        if (instepR && pos[i3 + 1] > instepR[3]) {
          pushOutSphere(pos, i3, instepR[0], instepR[1], instepR[2], 0.102);
        }
      }
      // Upper-pelvis cylinder tapers smoothly below mid-thigh so it never pinches cloth between striding legs
      const relY = Math.max(0, Math.min(1.1, pos[i3 + 1] - by));
      const hipT = Math.min(1.0, relY / 0.55);
      const cylR = 0.125 + hipT * 0.115;
      const dx = pos[i3] - bx;
      const dz = pos[i3 + 2] - bz;
      const d2 = dx * dx + dz * dz;
      if (d2 < cylR * cylR && d2 > 1e-6) {
        const push = cylR / Math.sqrt(d2);
        pos[i3]     = bx + dx * push;
        pos[i3 + 2] = bz + dz * push;
      }
    }

    const anchorPull = collapsed ? Math.max(0.0, 1.0 - collapseTime / 1.15) * 0.045 : 0.0;
    for (let iter = 0; iter < iters; iter++) {
      const stiffScale = collapsed ? ((isSkirt ? 0.24 : 0.52) * settleFade) : 1.0;
      for (let c = 0; c < cLen; c++) {
        const a = cA[c], b = cB[c];
        const wA = invMass[a], wB = invMass[b];
        const wSum = wA + wB;
        if (wSum === 0) continue;
        const a3 = a * 3, b3 = b * 3;
        const dx = pos[b3] - pos[a3];
        const dy = pos[b3 + 1] - pos[a3 + 1];
        const dz = pos[b3 + 2] - pos[a3 + 2];
        const dist = Math.hypot(dx, dy, dz) || 1e-6;
        const diff = ((dist - cRest[c]) / dist) * (cStiff[c] * stiffScale) / wSum;
        if (wA > 0) {
          pos[a3]     += dx * diff * wA;
          pos[a3 + 1] += dy * diff * wA;
          pos[a3 + 2] += dz * diff * wA;
        }
        if (wB > 0) {
          pos[b3]     -= dx * diff * wB;
          pos[b3 + 1] -= dy * diff * wB;
          pos[b3 + 2] -= dz * diff * wB;
        }
      }

      // Soft shape-retention springs (disabled when collapsed so empty hood & sleeves deflate limp onto the stone!)
      if (!collapsed && (isHood || isSleeve)) {
        const headMat = bones.head || mat4Bone;
        for (let i = 0; i < n; i++) {
          let ts = tetherStiff[i];
          if (isSleeve && sleeveUpness > 0.05) {
            // Tighten sleeve tracking smoothly as arms lift overhead in Act III -> single clean sleeve silhouette!
            const vRow = Math.floor(i / g.cols) / Math.max(1, g.rows - 1);
            ts = Math.max(ts, sleeveUpness * (0.48 - 0.18 * vRow));
          }
          if (ts <= 0) continue;
          const i3 = i * 3;
          if (isSleeve) {
            transformSleevePt(ik, p.L1, restLocal[i3], restLocal[i3 + 1], restLocal[i3 + 2], tmpPin, 0);
          } else {
            transformPt(mat4Bone, restLocal[i3], restLocal[i3 + 1], restLocal[i3 + 2], tmpPin, 0);
            // Upper crown/brow (y > 1.60) follows head gaze smoothly; lower shoulder collar (y <= 1.52) stays stitched to shoulders!
            const headFollow = Math.max(0.0, Math.min(1.0, (restLocal[i3 + 1] - 1.52) / 0.24)) * 0.55;
            if (headFollow > 0.01) {
              transformPt(headMat, restLocal[i3], restLocal[i3 + 1] - 1.65, restLocal[i3 + 2] - 0.005, tmpPinHead, 0);
              tmpPin[0] = tmpPin[0] * (1.0 - headFollow) + tmpPinHead[0] * headFollow;
              tmpPin[1] = tmpPin[1] * (1.0 - headFollow * 0.8) + tmpPinHead[1] * (headFollow * 0.8);
              tmpPin[2] = tmpPin[2] * (1.0 - headFollow) + tmpPinHead[2] * headFollow;
            }
          }
          pos[i3]     += (tmpPin[0] - pos[i3]) * ts;
          pos[i3 + 1] += (tmpPin[1] - pos[i3 + 1]) * ts;
          pos[i3 + 2] += (tmpPin[2] - pos[i3 + 2]) * ts;
        }
      }

      // Physical Colliders (when collapsed, ALL 5 panels stay stitched together around collapseAnchor as ONE unified empty robe!)
      const layerLift = p.kind === "hood" ? 0.044 : p.kind === "sleeve" ? 0.028 : p.kind === "cape" ? 0.016 : 0.004;
      for (let i = 0; i < n; i++) {
        if (invMass[i] === 0) continue;
        const i3 = i * 3;

        if (collapsed) {
          // Gently keep seams united ONLY during initial drop (fades to 0 by 1.15s -> NEVER fights distance springs after landing!)
          if (iter === 0 && anchorPull > 0.001 && i < g.cols) {
            const sideOff = (p.bone === "ikL") ? -0.24 : (p.bone === "ikR") ? 0.24 : 0.0;
            const zOff = isHood ? -0.26 : isCape ? -0.20 : isSleeve ? -0.14 : 0.0;
            const tx = collapseAnchor[0] + sideOff;
            const tz = collapseAnchor[2] + zOff;
            pos[i3]     += (tx - pos[i3]) * anchorPull;
            pos[i3 + 2] += (tz - pos[i3 + 2]) * anchorPull;
          }
          if (pos[i3 + 2] > 2.98) pos[i3 + 2] = 2.98;
          if (pos[i3 + 2] < 1.12) pos[i3 + 2] = 1.12;
          if (isSkirt && settleFade > 0.05) {
            const fyBase = daisStepFloorY(pos[i3 + 2]) + layerLift;
            if (pos[i3 + 1] > fyBase + 0.06) {
              pos[i3 + 2] -= 0.003 * settleFade;
              pos[i3 + 1] -= 0.010 * settleFade;
            }
          }
          const fy = daisStepFloorY(pos[i3 + 2]) + layerLift;
          if (pos[i3 + 1] < fy) {
            pos[i3 + 1] = fy;
            const fric = 0.65 + 0.34 * (1.0 - settleFade);
            prev[i3]     = prev[i3]     * (1.0 - fric) + pos[i3]     * fric;
            prev[i3 + 1] = prev[i3 + 1] * (1.0 - fric) + pos[i3 + 1] * fric;
            prev[i3 + 2] = prev[i3 + 2] * (1.0 - fric) + pos[i3 + 2] * fric;
          }
          if (collapseTime > 1.8) {
            const md = Math.abs(pos[i3] - prev[i3]) + Math.abs(pos[i3 + 1] - prev[i3 + 1]) + Math.abs(pos[i3 + 2] - prev[i3 + 2]);
            if (md < 0.0035) {
              prev[i3] = pos[i3]; prev[i3 + 1] = pos[i3 + 1]; prev[i3 + 2] = pos[i3 + 2];
            }
          }
          continue;
        }

        if (isSkirt) {
          collideSkirtVertex(i3, iter === 0);
        } else if (isCape) {
          const fy = daisStepFloorY(pos[i3 + 2]);
          if (pos[i3 + 1] < fy) {
            pos[i3 + 1] = fy;
            // Gentle stone drag only once per substep so the long cloak train glides down every step without snagging!
            if (iter === 0) {
              prev[i3]     = prev[i3]     * 0.88 + pos[i3] * 0.12;
              prev[i3 + 2] = prev[i3 + 2] * 0.88 + pos[i3 + 2] * 0.12;
            }
          }
          // Tapered back collider hugs nape/shoulders smoothly (NO upper-back hump!) while staying outside the skirt
          const relY = Math.max(0, Math.min(1.8, pos[i3 + 1] - by));
          const cylR = relY < 1.05 ? (0.43 - relY * 0.11) : Math.max(0.18, 0.31 - (relY - 1.05) * 0.22);
          const dx = pos[i3] - bx;
          const dz = pos[i3 + 2] - bz;
          const d2 = dx * dx + dz * dz;
          if (d2 < cylR * cylR && d2 > 1e-6) {
            const push = cylR / Math.sqrt(d2);
            pos[i3]     = bx + dx * push;
            pos[i3 + 2] = bz + dz * push;
          }
          if (pos[i3 + 2] < -1.62) pos[i3 + 2] = -1.62;
        } else if (isSleeve) {
          // Live 2-bone IK upper-arm + forearm capsule colliders!
          pushOutCapsule(pos, i3, shW[0], shW[1], shW[2], elW[0], elW[1], elW[2], 0.102);
          pushOutCapsule(pos, i3, elW[0], elW[1], elW[2], wrW[0], wrW[1], wrW[2], 0.092);
        } else if (isHood) {
          // 3-sphere anatomical skull + front face/brow/nose shield (keeps pointed Gothic hood sleek, ZERO clipping over eyes/nose!)
          pushOutSphere(pos, i3, headFront[0],  headFront[1],  headFront[2],  0.160);
          pushOutSphere(pos, i3, headBack[0],   headBack[1],   headBack[2],   0.154);
          pushOutSphere(pos, i3, faceShield[0], faceShield[1], faceShield[2], 0.146);
          pushOutSphere(pos, i3, shL[0], shL[1], shL[2], 0.175);
          pushOutSphere(pos, i3, shR[0], shR[1], shR[2], 0.175);
          pushOutSphere(pos, i3, chestC[0], chestC[1], chestC[2], 0.212);
        }
      }
    }
  }

  function update(bones, timeSec, dt, windStrength = 0.65, blastStrength = 0.0, collapsed = false) {
    const bodyOrigin = [bones.body[12], bones.body[13], bones.body[14]];
    setCollapsed(collapsed, bodyOrigin);
    // Once the empty robe has come to rest in the aftermath silence, freeze completely (0 jitter, 0 CPU/GPU cost!)
    if (isCollapsed && isSettled) return;
    if (isCollapsed) collapseTime += Math.min(Math.max(dt, 0.004), 0.05);

    // AAA Inertial Body-Frame Advection: when the sorcerer walks down stairs, carry free cloth vertices
    // along with his body translation (leaving ~15-30% organic inertia lag) so a 16-row Verlet skirt NEVER
    // lags behind his legs or floats above Step 1 even under heavy frame-rate dips!
    if (!isCollapsed && prevBodyPos) {
      const dBx = bodyOrigin[0] - prevBodyPos[0];
      const dBy = bodyOrigin[1] - prevBodyPos[1];
      const dBz = bodyOrigin[2] - prevBodyPos[2];
      if (Math.abs(dBx) + Math.abs(dBy) + Math.abs(dBz) > 1e-5) {
        for (const p of panels) {
          const g = p.grid;
          if (!g.initialized) continue;
          const carry = p.kind === "hood" ? 0.92 : p.kind === "skirt" ? 0.86 : p.kind === "sleeve" ? 0.84 : 0.70;
          const sx = dBx * carry, sy = dBy * carry, sz = dBz * carry;
          const { pos, prev, invMass, n } = g;
          for (let i = 0; i < n; i++) {
            if (invMass[i] === 0) continue;
            const i3 = i * 3;
            pos[i3]      += sx; pos[i3 + 1]  += sy; pos[i3 + 2]  += sz;
            prev[i3]     += sx; prev[i3 + 1] += sy; prev[i3 + 2] += sz;
          }
        }
      }
    }
    prevBodyPos = [bodyOrigin[0], bodyOrigin[1], bodyOrigin[2]];
    // Transform live 2-sphere skull & shoulder colliders into world space once per frame
    const headMat = bones.head || bones.body;
    if (bones.head) {
      transformPt(headMat, 0.0, 0.155,  0.012, tmpHeadFront, 0);
      transformPt(headMat, 0.0, 0.115, -0.056, tmpHeadBack,  0);
      transformPt(headMat, 0.0, 0.068,  0.064, tmpFace,      0);
    } else {
      transformPt(bones.body, 0.0, 1.80,  0.015, tmpHeadFront, 0);
      transformPt(bones.body, 0.0, 1.76, -0.052, tmpHeadBack,  0);
      transformPt(bones.body, 0.0, 1.72,  0.066, tmpFace,      0);
    }
    transformPt(bones.body, -0.23, 1.34, -0.01, tmpShL, 0);
    transformPt(bones.body,  0.23, 1.34, -0.01, tmpShR, 0);
    transformPt(bones.body,  0.00, 1.31,  0.04, tmpChest, 0);

    // 2 Verlet substeps per frame for silky, responsive aerodynamic waves at 60 FPS!
    const clampedDt = Math.min(Math.max(dt, 0.004), 0.028);
    const dtSub = clampedDt * 0.5;
    for (let s = 0; s < 2; s++) {
      const tSub = timeSec + s * dtSub;
      for (const p of panels) {
        stepPanel(p, bones, tSub, dtSub, windStrength, blastStrength, bodyOrigin, tmpHeadFront, tmpHeadBack, tmpFace, tmpShL, tmpShR, tmpChest, isCollapsed);
      }
    }

    for (const p of panels) {
      computeNormals(p.grid);
      allPos.set(p.grid.pos, p.vOff * 3);
      allNorm.set(p.grid.norm, p.vOff * 3);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, allPos);
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, allNorm);
    if (isCollapsed && collapseTime >= 3.45) {
      isSettled = true;
    }
  }

  function dispose() {
    gl.deleteBuffer(posBuf);
    gl.deleteBuffer(normBuf);
    gl.deleteBuffer(colBuf);
    gl.deleteBuffer(matBuf);
    gl.deleteBuffer(clothWBuf);
    gl.deleteBuffer(idxBuf);
    gl.deleteVertexArray(vao);
  }

  return {
    vao,
    ic: totalIndices,
    update,
    resetCloth,
    dispose,
  };
}
