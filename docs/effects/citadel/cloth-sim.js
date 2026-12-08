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
      if (wrapU || c + 1 < cols) addLink(a, idx(r, c + 1), 0.94);
      if (r + 1 < rows) addLink(a, idx(r + 1, c), 0.98);
      if (r + 1 < rows && (wrapU || c + 1 < cols)) {
        addLink(a, idx(r + 1, c + 1), 0.72);
        addLink(idx(r, c + 1), idx(r + 1, c), 0.72);
      }
      if (wrapU || c + 2 < cols) addLink(a, idx(r, c + 2), 0.34);
      if (r + 2 < rows) addLink(a, idx(r + 2, c), 0.36);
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
  // 1. 360° PLEATED LOWER HABIT SKIRT (28 x 14 = 392 verts) — replaces the old rigid Blender skirt!
  const skirt = createClothGrid({
    cols: 28,
    rows: 14,
    wrapU: true,
    matId: 2,
    pinFn: (r) => r === 0,
    initFn: (u, v, r) => {
      const ang = u * Math.PI * 2.0;
      const flare = Math.pow(v, 1.15);
      const rx = 0.295 + 0.135 * flare;
      const rz = 0.230 + 0.088 * flare;
      const fold = 1.0 + 0.055 * v * (0.65 * Math.sin(ang * 7.0 + v * 0.5) + 0.35 * Math.cos(ang * 11.0));
      const y = 0.895 - v * 0.880 + (r === 13 ? 0.018 * Math.abs(Math.sin(ang * 9.0 + 0.4)) : 0.0);
      const zOff = -0.015 - 0.018 * v;
      return [Math.sin(ang) * rx * fold, y, zOff + Math.cos(ang) * rz * fold];
    },
    colorFn: (u, v) => {
      const ang = u * Math.PI * 2.0;
      const ao = (0.62 + 0.38 * (0.5 + 0.5 * Math.sin(ang * 7.0))) * (0.58 + 0.42 * (1.0 - v * 0.42));
      return [Math.round(7 * ao), Math.round(9 * ao), Math.round(13 * ao)];
    },
    clothWeightFn: (u, v) => Math.pow(v, 1.15),
  });

  // 2. HEAVY MONASTIC OUTER BACK CLOAK (20 x 14 = 280 verts) — drapes heavily down back with aerodynamic waves!
  const cape = createClothGrid({
    cols: 20,
    rows: 14,
    wrapU: false,
    matId: 2,
    pinFn: (r) => r === 0,
    initFn: (u, v, r) => {
      const su = u * 2.0 - 1.0;
      const halfAng = (62 + v * 22) * Math.PI / 180;
      const ang = Math.PI + su * halfAng;
      const rx = 0.36 + v * 0.17;
      const rz = 0.22 + v * 0.12;
      const y = 1.44 - v * 1.42 + (r === 13 ? 0.025 * Math.sin(su * 14.0) * Math.cos(su * 7.0) : 0.0);
      const zSweep = -0.05 - Math.pow(v, 1.3) * 0.09;
      const fold = 1.0 + 0.055 * v * Math.sin(su * 11.0);
      return [Math.sin(ang) * rx * fold, y, zSweep + Math.cos(ang) * rz * fold];
    },
    colorFn: (u, v) => {
      const f = 0.55 + 0.45 * (1.0 - v * 0.45);
      return [Math.round(6 * f), Math.round(8 * f), Math.round(12 * f)];
    },
    clothWeightFn: (u, v) => Math.pow(v, 1.25),
  });

  // 3 & 4. LEFT & RIGHT 360° TUBULAR BELL SLEEVES (2 x 16 x 10 = 320 verts, matId=8: black outside, crimson inside!)
  function makeTubularSleeve(side) {
    const isLeft = side < 0;
    const elbow = [side * 0.14, -0.34, 0.06];
    const wrist = [side * (isLeft ? 0.21 : 0.24), isLeft ? -0.14 : -0.20, isLeft ? 0.32 : 0.30];

    function armCenter(t) {
      const mt = 1.0 - t;
      return [
        2 * mt * t * elbow[0] + t * t * wrist[0],
        2 * mt * t * elbow[1] + t * t * wrist[1],
        2 * mt * t * elbow[2] + t * t * wrist[2],
      ];
    }

    return {
      elbow,
      wrist,
      grid: createClothGrid({
        cols: 16,
        rows: 10,
        wrapU: true,
        matId: 8, // Outer matte black wool, inner !gl_FrontFacing blood-crimson lining!
        pinFn: (r) => r === 0,
        tetherFn: (u, v, r) => {
          // Very light guidance on top ridge near elbow so sleeve stays draped over forearm; lower bell cuff is 100% free!
          const a = u * Math.PI * 2.0;
          const sa = Math.sin(a);
          if (sa > 0.55 && v < 0.72) {
            return 0.075 * ((sa - 0.55) / 0.45) * (1.0 - v * 0.75);
          }
          return 0.0;
        },
        initFn: (u, v) => {
          const t = 0.28 + v * 0.68;
          const c = armCenter(t);
          const cN = armCenter(Math.min(1.0, t + 0.02));
          const cP = armCenter(Math.max(0.0, t - 0.02));
          let tx = cN[0] - cP[0], ty = cN[1] - cP[1], tz = cN[2] - cP[2];
          const tl = Math.hypot(tx, ty, tz) || 1;
          tx /= tl; ty /= tl; tz /= tl;
          // side = tang x worldUp(0,1,0) = (-tz, 0, tx)
          let sx = -tz, sy = 0, sz = tx;
          let sl = Math.hypot(sx, sy, sz);
          if (sl < 1e-4) { sx = 1; sy = 0; sz = 0; } else { sx /= sl; sz /= sl; }
          // up = side x tang
          let ux = sy * tz - sz * ty;
          let uy = sz * tx - sx * tz;
          let uz = sx * ty - sy * tx;
          const ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul; uy /= ul; uz /= ul;
          if (uy < 0) { ux = -ux; uy = -uy; uz = -uz; sx = -sx; sz = -sz; }

          const rSide = 0.118 + v * 0.052;
          const rTop  = 0.112 + v * 0.016;
          const rBot  = 0.128 + Math.sin(v * Math.PI * 0.85) * 0.145 + v * 0.165;
          const a = u * Math.PI * 2.0;
          const ca = Math.cos(a), sa = Math.sin(a);
          const fold = 1.0 + 0.045 * v * Math.sin(a * 5.0 + v * 2.8);
          const rY = sa >= 0 ? rTop : rBot * fold;
          return [
            c[0] + sx * (ca * rSide * fold) + ux * (sa * rY),
            c[1] + sy * (ca * rSide * fold) + uy * (sa * rY),
            c[2] + sz * (ca * rSide * fold) + uz * (sa * rY),
          ];
        },
        colorFn: (u, v) => {
          const sa = Math.sin(u * Math.PI * 2.0);
          const ao = 0.56 + 0.44 * (0.5 + 0.5 * sa) * (1.0 - v * 0.25);
          return [Math.round(6 * ao), Math.round(8 * ao), Math.round(12 * ao)];
        },
        clothWeightFn: (u, v) => Math.pow(v, 1.1),
      }),
    };
  }
  const sleeveLData = makeTubularSleeve(-1);
  const sleeveRData = makeTubularSleeve(1);

  // 5. DRAPED MONASTIC HOOD / COWL (20 x 11 = 220 verts, matId=9: matte wool outside, pitch-black inside!)
  const hood = createClothGrid({
    cols: 20,
    rows: 11,
    wrapU: false,
    matId: 9,
    pinFn: (r) => r === 0,
    tetherFn: (u, v) => {
      // Softly preserve pointed monastic crown arch while sides (au >= 0.42) & shoulder skirts drape 100% freely!
      const au = Math.abs(u * 2.0 - 1.0);
      if (au < 0.44) {
        const crownFactor = Math.pow(1.0 - au / 0.44, 1.35);
        return 0.28 * crownFactor * (1.0 - 0.32 * v * v);
      }
      return 0.0;
    },
    initFn: (u, v) => {
      const suU = u * 2.0 - 1.0; // -1 (left shoulder skirt) -> 0 (pointed crown) -> +1 (right shoulder skirt)
      const au = Math.abs(suU);
      const su = suU < 0 ? -1.0 : 1.0;
      let crownY, crownZ, peakAdd, midX, flareX, dropY, edgeZ;
      if (v < 0.28) {
        const u0 = v / 0.28;
        crownY = 1.54 + Math.sin(u0 * Math.PI * 0.5) * 0.36;
        crownZ = -0.23 + u0 * 0.13;
        peakAdd = 0.008 + u0 * 0.014;
        midX = 0.075 + u0 * 0.105;
        flareX = 0.12 + u0 * 0.18;
        dropY = 1.40 - u0 * 0.02;
        edgeZ = -0.18 + u0 * 0.10;
      } else if (v < 0.68) {
        const u0 = (v - 0.28) / 0.40;
        crownY = 1.91 + Math.sin(u0 * Math.PI) * 0.022;
        crownZ = -0.10 + u0 * 0.18;
        peakAdd = 0.022 + Math.sin(u0 * Math.PI) * 0.010;
        midX = 0.175 + Math.sin(u0 * Math.PI) * 0.010;
        flareX = 0.285 + Math.sin(u0 * Math.PI * 0.6) * 0.03;
        dropY = 1.38 - u0 * 0.02;
        edgeZ = -0.08 + u0 * 0.17;
      } else {
        const u0 = (v - 0.68) / 0.32;
        crownY = 1.91 - Math.pow(u0, 1.35) * 0.135;
        crownZ = 0.08 + u0 * 0.155;
        peakAdd = 0.024 * (1.0 - u0 * 0.30);
        midX = 0.172 - u0 * 0.010;
        flareX = 0.275 - u0 * 0.040;
        dropY = 1.36 + u0 * 0.02;
        edgeZ = 0.09 + u0 * 0.065;
      }
      const apexPoint = peakAdd * Math.pow(1.0 - au, 2.2);
      const yCurve = Math.pow(au, 1.42);
      const y = crownY * (1.0 - yCurve) + dropY * yCurve + apexPoint;
      const templeX = Math.sin(Math.min(1.0, au * 1.32) * Math.PI * 0.5) * midX;
      const shoulderFlare = Math.pow(Math.max(0.0, (au - 0.45) / 0.55), 1.35) * (flareX - midX);
      const fold = 1.0 + 0.024 * au * Math.sin(suU * 8.0 + v * 3.0);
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
    { kind: "skirt",  grid: skirt,              bone: "body" },
    { kind: "cape",   grid: cape,               bone: "body" },
    { kind: "sleeve", grid: sleeveLData.grid,   bone: "armL", elbow: sleeveLData.elbow, wrist: sleeveLData.wrist },
    { kind: "sleeve", grid: sleeveRData.grid,   bone: "armR", elbow: sleeveRData.elbow, wrist: sleeveRData.wrist },
    { kind: "hood",   grid: hood,               bone: "body" },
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
  const tmpHead = new Float32Array(3);
  const tmpCapA = new Float32Array(3);
  const tmpCapB = new Float32Array(3);

  function stepPanel(p, bones, timeSec, dtSub, windStrength, blastStrength, bodyOrigin, headCenter, shL, shR, chestC) {
    const g = p.grid;
    const mat4Bone = bones[p.bone];
    const { pos, prev, norm, invMass, tetherStiff, restLocal, n, cA, cB, cRest, cStiff, cLen } = g;

    // Frame 0 initialization + exact world-space spring rest length calibration (zero initial pop!)
    if (!g.initialized) {
      for (let i = 0; i < n; i++) {
        transformPt(mat4Bone, restLocal[i * 3], restLocal[i * 3 + 1], restLocal[i * 3 + 2], pos, i * 3);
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
    const damping = 0.968;
    const gravity = p.kind === "hood" ? -10.5 : -12.8;
    const bx = bodyOrigin[0], by = bodyOrigin[1], bz = bodyOrigin[2];

    // Live forearm capsule endpoints for tubular bell sleeves
    if (p.kind === "sleeve") {
      transformPt(mat4Bone, p.elbow[0] * 0.72, p.elbow[1] * 0.72, p.elbow[2] * 0.72, tmpCapA, 0);
      transformPt(mat4Bone, p.wrist[0] * 0.96, p.wrist[1] * 0.96, p.wrist[2] * 0.96, tmpCapB, 0);
    }

    // Traveling subterranean cavern air currents + radial vocal shockwave!
    const gust = 0.65 + 0.35 * Math.sin(timeSec * 1.15) + 0.22 * Math.sin(timeSec * 2.6 + 0.8);
    const windAmp = (1.6 + windStrength * 2.2) * gust;
    const dragN = p.kind === "cape" ? 4.4 : p.kind === "skirt" ? 4.2 : p.kind === "sleeve" ? 3.8 : 2.6;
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

      // Multi-frequency traveling spatial eddies (ripples travel visibly DOWN the habit folds!)
      const ph1 = py * 3.1 - timeSec * 4.2 + px * 2.6;
      const ph2 = px * 4.2 + timeSec * 3.3 - pz * 3.4;
      let wx = Math.sin(ph1) * windAmp + Math.cos(timeSec * 0.78) * (0.75 + windStrength * 0.65);
      let wy = Math.cos(ph2 * 0.8) * 0.42 * windAmp;
      let wz = (-0.22 - windStrength * 0.32) * gust + Math.cos(ph1 * 0.92 + 1.1) * windAmp * 0.95;

      // Radial vocal / storm shockwave pulsing outward from the sorcerer when speaking or during lightning!
      if (blastStrength > 0.02) {
        const rdx = px - bx;
        const rdy = py - (by + 1.55);
        const rdz = pz - (bz + 0.15);
        const rd = Math.hypot(rdx, rdy, rdz) || 1.0;
        const pulse = (3.0 + 2.6 * Math.sin(timeSec * 7.5 - rd * 4.2)) * blastStrength;
        wx += (rdx / rd) * pulse;
        wy += (rdy / rd) * pulse * 0.30;
        wz += (rdz / rd) * pulse - blastStrength * 0.75;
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

    // 2. Iterative Constraint Relaxation + Soft Shape Tethers + Live Body/Forearm/Head/Floor Colliders
    const floorY = 1.17;
    const isSkirt = (p.kind === "skirt");
    const isCape = (p.kind === "cape");
    const isSleeve = (p.kind === "sleeve");
    const isHood = (p.kind === "hood");

    for (let iter = 0; iter < 4; iter++) {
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
        const diff = ((dist - cRest[c]) / dist) * cStiff[c] / wSum;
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

      // Soft shape-retention springs (hood crown & light upper-sleeve ridge guidance)
      if (isHood || isSleeve) {
        for (let i = 0; i < n; i++) {
          const ts = tetherStiff[i];
          if (ts <= 0) continue;
          const i3 = i * 3;
          transformPt(mat4Bone, restLocal[i3], restLocal[i3 + 1], restLocal[i3 + 2], tmpPin, 0);
          // For hood crown, softly couple a fraction of live head movement so cowl responds to head turns!
          if (isHood) {
            tmpPin[0] += (headCenter[0] - bx) * 0.45;
            tmpPin[2] += (headCenter[2] - bz - 0.01) * 0.35;
          }
          pos[i3]     += (tmpPin[0] - pos[i3]) * ts;
          pos[i3 + 1] += (tmpPin[1] - pos[i3 + 1]) * ts;
          pos[i3 + 2] += (tmpPin[2] - pos[i3 + 2]) * ts;
        }
      }

      // Physical Colliders
      for (let i = 0; i < n; i++) {
        if (invMass[i] === 0) continue;
        const i3 = i * 3;

        if (isSkirt) {
          if (pos[i3 + 1] < floorY) {
            pos[i3 + 1] = floorY;
            prev[i3]     = prev[i3]     * 0.82 + pos[i3] * 0.18;
            prev[i3 + 2] = prev[i3 + 2] * 0.82 + pos[i3 + 2] * 0.18;
          }
          // Inner leg/hip core cylinder keeps the 360° skirt voluminous while allowing deep ripples
          const relY = Math.max(0, Math.min(1.1, pos[i3 + 1] - by));
          const cylR = 0.29 - relY * 0.035;
          const dx = pos[i3] - bx;
          const dz = pos[i3 + 2] - bz;
          const d2 = dx * dx + dz * dz;
          if (d2 < cylR * cylR && d2 > 1e-6) {
            const push = cylR / Math.sqrt(d2);
            pos[i3]     = bx + dx * push;
            pos[i3 + 2] = bz + dz * push;
          }
        } else if (isCape) {
          if (pos[i3 + 1] < floorY) {
            pos[i3 + 1] = floorY;
            prev[i3]     = prev[i3]     * 0.82 + pos[i3] * 0.18;
            prev[i3 + 2] = prev[i3 + 2] * 0.82 + pos[i3 + 2] * 0.18;
          }
          // Outer envelope keeps cape outside the live 360° skirt with zero Z-fighting
          const relY = Math.max(0, Math.min(1.8, pos[i3 + 1] - by));
          const cylR = relY < 1.05 ? (0.45 - relY * 0.10) : 0.34;
          const dx = pos[i3] - bx;
          const dz = pos[i3 + 2] - bz;
          const d2 = dx * dx + dz * dz;
          if (d2 < cylR * cylR && d2 > 1e-6) {
            const push = cylR / Math.sqrt(d2);
            pos[i3]     = bx + dx * push;
            pos[i3 + 2] = bz + dz * push;
          }
          if (pos[i3 + 2] < -1.55) pos[i3 + 2] = -1.55;
        } else if (isSleeve) {
          // Forearm capsule collider: upper sleeve rests naturally on forearm while bell cuff sags freely below!
          pushOutCapsule(pos, i3, tmpCapA[0], tmpCapA[1], tmpCapA[2], tmpCapB[0], tmpCapB[1], tmpCapB[2], 0.098);
        } else if (isHood) {
          // Head sphere collider + left/right shoulder & chest colliders so hood never clips face & settles onto shoulders!
          pushOutSphere(pos, i3, headCenter[0], headCenter[1], headCenter[2], 0.188);
          pushOutSphere(pos, i3, shL[0], shL[1], shL[2], 0.175);
          pushOutSphere(pos, i3, shR[0], shR[1], shR[2], 0.175);
          pushOutSphere(pos, i3, chestC[0], chestC[1], chestC[2], 0.215);
        }
      }
    }
  }

  function update(bones, timeSec, dt, windStrength = 0.65, blastStrength = 0.0) {
    const bodyOrigin = [bones.body[12], bones.body[13], bones.body[14]];
    // Transform live head & shoulder collider spheres into world space once per frame
    const headMat = bones.head || bones.body;
    if (bones.head) {
      transformPt(headMat, 0.0, 0.095, 0.015, tmpHead, 0);
    } else {
      transformPt(bones.body, 0.0, 1.75, 0.02, tmpHead, 0);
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
        stepPanel(p, bones, tSub, dtSub, windStrength, blastStrength, bodyOrigin, tmpHead, tmpShL, tmpShR, tmpChest);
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
    dispose,
  };
}
