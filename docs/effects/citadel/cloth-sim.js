// Real-Time World-Space Verlet Cloth Physics Engine for Citadel Choir (60 FPS).
// Simulates 4 heavy dark ritual cloth panels in world space:
//   1. Colossal trailing outer cape (20 x 15 particles) pinned across shoulders & upper back
//   2. Left hanging wizard bell-sleeve curtain (10 x 9 particles) pinned to live animated left arm
//   3. Right hanging wizard bell-sleeve curtain (10 x 9 particles) pinned to live animated right arm
//   4. Twin front split robe drapes (2 x 7 x 10 particles) pinned to the waist belt
// Features: gravity, aerodynamic wind drag, turbulent storm gusts, vocal shockwave blast,
// structural + shear + bend springs, torso/throne/floor collision, and smooth dynamic normals.

function transformPt(m, x, y, z, out, off) {
  out[off]     = m[0] * x + m[4] * y + m[8]  * z + m[12];
  out[off + 1] = m[1] * x + m[5] * y + m[9]  * z + m[13];
  out[off + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
}

function createClothGrid({ cols, rows, pinFn, initFn, colorFn, clothWeightFn, tearBottom = 0 }) {
  const n = cols * rows;
  const pos = new Float32Array(n * 3);
  const prev = new Float32Array(n * 3);
  const norm = new Float32Array(n * 3);
  const col = new Uint8Array(n * 3);
  const mat = new Uint8Array(n);
  const clothW = new Uint8Array(n);
  const invMass = new Float32Array(n);

  // Build structural, shear & bend distance constraints
  const cA = [];
  const cB = [];
  const cRest = [];
  const cStiff = [];

  const idx = (r, c) => r * cols + c;

  // Populate initial rest positions (in sorcerer local space at t=0)
  const restLocal = new Float32Array(n * 3);
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const i = idx(r, c);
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

      const rgb = colorFn ? colorFn(u, v) : [8, 11, 16];
      col[i * 3]     = rgb[0];
      col[i * 3 + 1] = rgb[1];
      col[i * 3 + 2] = rgb[2];
      mat[i] = 2; // Heavy ritual wool
      clothW[i] = Math.max(0, Math.min(255, Math.round((clothWeightFn ? clothWeightFn(u, v) : v) * 255)));
    }
  }

  function addLink(a, b, stiff) {
    const dx = (restLocal[a * 3] - restLocal[b * 3]) * 1.14;
    const dy = (restLocal[a * 3 + 1] - restLocal[b * 3 + 1]) * 1.14;
    const dz = (restLocal[a * 3 + 2] - restLocal[b * 3 + 2]) * 1.14;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-5) return;
    cA.push(a);
    cB.push(b);
    cRest.push(d);
    cStiff.push(stiff);
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = idx(r, c);
      if (c + 1 < cols) addLink(a, idx(r, c + 1), 0.96);
      if (r + 1 < rows) addLink(a, idx(r + 1, c), 0.98);
      if (r + 1 < rows && c + 1 < cols) {
        addLink(a, idx(r + 1, c + 1), 0.72);
        addLink(idx(r, c + 1), idx(r + 1, c), 0.72);
      }
      if (c + 2 < cols) addLink(a, idx(r, c + 2), 0.35);
      if (r + 2 < rows) addLink(a, idx(r + 2, c), 0.38);
    }
  }

  // Static triangle index buffer
  const triCount = (rows - 1) * (cols - 1) * 2;
  const indices = new Uint16Array(triCount * 3);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = idx(r, c);
      const b = idx(r, c + 1);
      const d = idx(r + 1, c);
      const e = idx(r + 1, c + 1);
      indices[k++] = a; indices[k++] = d; indices[k++] = b;
      indices[k++] = b; indices[k++] = d; indices[k++] = e;
    }
  }

  return {
    cols, rows, n,
    pos, prev, norm, col, mat, clothW, invMass, restLocal,
    cA: new Uint16Array(cA),
    cB: new Uint16Array(cB),
    cRest: new Float32Array(cRest),
    cStiff: new Float32Array(cStiff),
    cLen: cA.length,
    indices,
    tearBottom,
    initialized: false,
  };
}

export function createSorcererClothSim(gl) {
  // 1. Colossal Flowing Outer Cape / Shroud (20 x 15 = 300 particles)
  const cape = createClothGrid({
    cols: 20,
    rows: 15,
    pinFn: (r) => r === 0,
    initFn: (u, v, r, c) => {
      const su = u * 2.0 - 1.0; // -1..+1
      const halfAng = (66 + v * 46) * Math.PI / 180;
      const ang = Math.PI + su * halfAng;
      const rx = 0.44 + v * 0.62;
      const rz = 0.27 + v * 0.44;
      const y = 1.44 - v * 1.42 + (r === 14 ? 0.045 * Math.sin(su * 17.0) * Math.cos(su * 7.0) : 0.0);
      const zSweep = -0.09 - Math.pow(v, 1.3) * 0.36;
      const fold = 1.0 + 0.08 * v * Math.sin(su * 12.0);
      return [Math.sin(ang) * rx * fold, y, zSweep + Math.cos(ang) * rz * fold];
    },
    colorFn: (u, v) => {
      const f = 0.55 + 0.45 * (1.0 - v * 0.45);
      return [Math.round(6 * f), Math.round(8 * f), Math.round(12 * f)];
    },
    clothWeightFn: (u, v) => Math.pow(v, 1.25),
  });

  // 2 & 3. Left & Right Hanging Monastic Bell-Sleeve Cloth Drapes (pinned right along the lower rim of the massive monk sleeves!)
  function makeSleevePanel(side) {
    const isLeft = side < 0;
    const wx = side * (isLeft ? 0.25 : 0.30);
    const wy = isLeft ? -0.05 : -0.14;
    const wz = isLeft ? 0.36 : 0.34;
    return createClothGrid({
      cols: 12,
      rows: 10,
      pinFn: (r) => r === 0,
      initFn: (u, v) => {
        const t = 0.38 + u * 0.60;
        let sx, sy, sz;
        if (t < 0.48) {
          const k = t / 0.48;
          sx = side * (k * 0.16);
          sy = -0.32 * k;
          sz = 0.07 * Math.pow(k, 1.2);
        } else {
          const k = (t - 0.48) / 0.52;
          sx = side * 0.16 * (1 - k) + wx * k;
          sy = -0.32 * (1 - k) + wy * k;
          sz = 0.07 * (1 - k) + wz * k;
        }
        // Attach right along the bottom edge of the wide monk bell-sleeve so flowing cloth continues seamlessly downward!
        const sleeveBot = 0.20 + Math.sin(t * Math.PI * 0.85) * 0.22 + Math.pow(t, 1.3) * 0.12;
        const drop = (0.14 + Math.pow(u, 1.1) * 0.24) * v;
        const flare = (0.02 + 0.06 * v) * Math.sin(u * Math.PI);
        return [sx + side * flare, sy - sleeveBot * 0.72 - drop, sz - flare * 0.4];
      },
      colorFn: (u, v) => {
        const f = 0.50 + 0.50 * (1.0 - v * 0.35);
        return [Math.round(5 * f), Math.round(7 * f), Math.round(10 * f)];
      },
      clothWeightFn: (u, v) => Math.pow(v, 1.15) * (0.35 + 0.65 * u),
    });
  }
  const sleeveL = makeSleevePanel(-1);
  const sleeveR = makeSleevePanel(1);

  // 4. Twin Front Split Robe Over-Skirt Panels (2 x 8 x 10 = 160 particles)
  function makeApronPanel(side) {
    return createClothGrid({
      cols: 8,
      rows: 10,
      pinFn: (r) => r === 0,
      initFn: (u, v) => {
        // Pinned along front-side waist belt (y=0.91), draping over legs to dais floor (y=0.04)
        const angDeg = side * (10 + u * 68);
        const ang = angDeg * Math.PI / 180;
        const rx = 0.32 + v * 0.38;
        const rz = 0.25 + v * 0.26;
        const y = 0.91 - v * 0.87;
        return [Math.sin(ang) * rx, y, -0.01 + Math.cos(ang) * rz];
      },
      colorFn: (u, v) => {
        const f = 0.55 + 0.45 * (1.0 - v * 0.4);
        return [Math.round(5 * f), Math.round(7 * f), Math.round(11 * f)];
      },
      clothWeightFn: (u, v) => Math.pow(v, 1.3),
    });
  }
  const apronL = makeApronPanel(-1);
  const apronR = makeApronPanel(1);

  const panels = [
    { grid: cape,    bone: "body" },
    { grid: sleeveL, bone: "armL" },
    { grid: sleeveR, bone: "armR" },
    { grid: apronL,  bone: "body" },
    { grid: apronR,  bone: "body" },
  ];

  // Merge all panels into one single GPU draw call for maximum 60 FPS efficiency!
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

  // Create WebGL2 VAO matching SCENE_VS attribute layout (0=pos, 1=norm, 2=col, 3=mat, 6=clothW)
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

  function stepPanel(p, mat4Bone, timeSec, dt, windStrength, blastStrength, bodyOrigin) {
    const g = p.grid;
    const { pos, prev, invMass, restLocal, n, cols, rows, cA, cB, cRest, cStiff, cLen } = g;

    // First-frame world-space placement so cloth starts cleanly draped with zero initial pop!
    if (!g.initialized) {
      for (let i = 0; i < n; i++) {
        transformPt(mat4Bone, restLocal[i * 3], restLocal[i * 3 + 1], restLocal[i * 3 + 2], pos, i * 3);
        prev[i * 3]     = pos[i * 3];
        prev[i * 3 + 1] = pos[i * 3 + 1];
        prev[i * 3 + 2] = pos[i * 3 + 2];
      }
      g.initialized = true;
    }

    // Clamp integration step for unconditional Verlet stability
    const h = Math.min(dt, 0.028);
    const dt2 = h * h;
    const damping = 0.968;
    const gravity = -9.4;

    // Turbulent storm wind gusting from front-left chasm -> sweeping cape dramatically backward-right!
    const gust = 0.65 + 0.35 * Math.sin(timeSec * 1.15) + 0.25 * Math.sin(timeSec * 2.85 + 1.1);
    const baseWindZ = (-3.6 - windStrength * 5.8 - blastStrength * 11.5) * gust;
    const baseWindX = (1.2 + Math.sin(timeSec * 0.72) * 2.4) * (0.6 + windStrength * 0.8);

    // 1. Update pinned vertices from LIVE animated sorcerer bone matrices + Verlet integration for free particles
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
      const vx = (px - prev[i3]) * damping;
      const vy = (py - prev[i3 + 1]) * damping;
      const vz = (pz - prev[i3 + 2]) * damping;
      prev[i3] = px; prev[i3 + 1] = py; prev[i3 + 2] = pz;

      // Local spatially-varying curl turbulence so folds ripple organically instead of moving as a stiff board!
      const turb1 = Math.sin(py * 2.7 - timeSec * 4.4 + px * 2.1);
      const turb2 = Math.cos(px * 4.3 + timeSec * 3.6 - pz * 2.9);
      const ax = baseWindX + turb1 * (2.6 + windStrength * 3.4);
      const ay = gravity + (0.65 + turb2 * 0.85) * (windStrength + blastStrength * 1.4);
      const az = baseWindZ + turb2 * (2.2 + windStrength * 3.2);

      pos[i3]     = px + vx + ax * dt2;
      pos[i3 + 1] = py + vy + ay * dt2;
      pos[i3 + 2] = pz + vz + az * dt2;
    }

    // 2. Iterative Constraint Relaxation + Body/Throne/Floor Collision (4 iterations = crisp heavy cloth!)
    const bx = bodyOrigin[0], by = bodyOrigin[1], bz = bodyOrigin[2];
    const floorY = 1.18;
    const isCape = (g === cape);
    const isApron = (g === apronL || g === apronR);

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

      // Physical collision against sorcerer's tapered torso capsule, obsidian throne & dais floor
      for (let i = 0; i < n; i++) {
        if (invMass[i] === 0) continue;
        const i3 = i * 3;
        let x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];

        // Dais stone floor collision (trailing cloak & robe hem sweep naturally across the stone!)
        if (y < floorY) {
          y = floorY;
          // Gentle floor friction
          prev[i3]     = prev[i3]     * 0.85 + x * 0.15;
          prev[i3 + 2] = prev[i3 + 2] * 0.85 + z * 0.15;
        }

        // Tapered sorcerer torso/skirt cylinder collision (prevents cape & front apron from clipping body!)
        if (isCape || isApron) {
          const relY = Math.max(0, Math.min(1.6, y - by));
          const cylR = relY < 0.85 ? (0.62 - relY * 0.24) : 0.42;
          const dx = x - bx;
          const dz = z - bz;
          const d2 = dx * dx + dz * dz;
          if (d2 < cylR * cylR && d2 > 1e-6) {
            const d = Math.sqrt(d2);
            const push = cylR / d;
            x = bx + dx * push;
            z = bz + dz * push;
          }
        }

        // Obsidian throne backrest plane (keep cape in front of the throne seat so it drapes over steps!)
        if (isCape && z < -1.55) {
          z = -1.55;
        }

        pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
      }
    }

    // 3. Recompute smooth per-vertex normals from live simulated cloth surface!
    const norm = g.norm;
    for (let r = 0; r < rows; r++) {
      const rU = Math.max(0, r - 1), rD = Math.min(rows - 1, r + 1);
      for (let c = 0; c < cols; c++) {
        const cL = Math.max(0, c - 1), cR = Math.min(cols - 1, c + 1);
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
        // Cross(down, right) matches triangle winding (a, d, b) so normals face cleanly outward!
        let nx = byv * tz - bzv * ty;
        let ny = bzv * tx - bxv * tz;
        let nz = bxv * ty - byv * tx;
        const nl = Math.hypot(nx, ny, nz) || 1.0;
        const i3 = (r * cols + c) * 3;
        norm[i3]     = nx / nl;
        norm[i3 + 1] = ny / nl;
        norm[i3 + 2] = nz / nl;
      }
    }

    // Copy into merged GPU staging arrays
    allPos.set(pos, p.vOff * 3);
    allNorm.set(norm, p.vOff * 3);
  }

  function update(bones, timeSec, dt, windStrength = 0.65, blastStrength = 0.0) {
    const bodyOrigin = [bones.body[12], bones.body[13], bones.body[14]];
    for (const p of panels) {
      stepPanel(p, bones[p.bone], timeSec, dt, windStrength, blastStrength, bodyOrigin);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, allPos);
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, allNorm);
  }

  function dispose() {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(posBuf);
    gl.deleteBuffer(normBuf);
    gl.deleteBuffer(colBuf);
    gl.deleteBuffer(matBuf);
    gl.deleteBuffer(clothWBuf);
    gl.deleteBuffer(idxBuf);
  }

  return {
    vao,
    ic: totalIndices,
    update,
    dispose,
  };
}
