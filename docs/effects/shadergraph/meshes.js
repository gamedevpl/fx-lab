// Procedural high-resolution 3D meshes (pos + normal + uv) for Shader Graph 3D (#40) & Texture Studio (#42).

function uploadMesh(gl, positions, normals, uvs, indices) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const count = positions.length / 3;
  const interleaved = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    interleaved[i * 8 + 0] = positions[i * 3 + 0];
    interleaved[i * 8 + 1] = positions[i * 3 + 1];
    interleaved[i * 8 + 2] = positions[i * 3 + 2];
    interleaved[i * 8 + 3] = normals[i * 3 + 0];
    interleaved[i * 8 + 4] = normals[i * 3 + 1];
    interleaved[i * 8 + 5] = normals[i * 3 + 2];
    interleaved[i * 8 + 6] = uvs[i * 2 + 0];
    interleaved[i * 8 + 7] = uvs[i * 2 + 1];
  }

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);

  const stride = 8 * 4;
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 3 * 4);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 6 * 4);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  const idxArr = count > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxArr, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return {
    vao,
    count: idxArr.length,
    type: count > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
  };
}

export function buildSphereMesh(gl, segU = 72, segV = 48, radius = 1.05) {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let y = 0; y <= segV; y++) {
    const v = y / segV;
    const phi = v * Math.PI;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    for (let x = 0; x <= segU; x++) {
      const u = x / segU;
      const th = u * Math.PI * 2;
      const nx = Math.cos(th) * sp;
      const ny = cp;
      const nz = Math.sin(th) * sp;
      pos.push(nx * radius, ny * radius, nz * radius);
      nrm.push(nx, ny, nz);
      uv.push(u, 1 - v);
    }
  }
  const stride = segU + 1;
  for (let y = 0; y < segV; y++) {
    for (let x = 0; x < segU; x++) {
      const a = y * stride + x;
      const b = a + stride;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  return uploadMesh(gl, pos, nrm, uv, idx);
}

export function buildTorusKnotMesh(gl, segU = 140, segV = 36, p = 2, q = 3, R = 0.72, tube = 0.27) {
  const pos = [], nrm = [], uv = [], idx = [];
  function knotPos(t) {
    const pt = p * t, qt = q * t;
    const r = R * (0.68 + 0.32 * Math.cos(qt));
    return [r * Math.cos(pt), r * Math.sin(pt), R * 0.48 * Math.sin(qt)];
  }
  const eps = 0.001;
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const t = u * Math.PI * 2;
    const c = knotPos(t);
    const c2 = knotPos(t + eps);
    let tx = c2[0] - c[0], ty = c2[1] - c[1], tz = c2[2] - c[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;

    // Binormal via radial center vector
    let bx = c[0], by = c[1], bz = c[2];
    const dotTB = tx * bx + ty * by + tz * bz;
    bx -= tx * dotTB; by -= ty * dotTB; bz -= tz * dotTB;
    const bl = Math.hypot(bx, by, bz) || 1;
    bx /= bl; by /= bl; bz /= bl;

    const nx = ty * bz - tz * by;
    const ny = tz * bx - tx * bz;
    const nz = tx * by - ty * bx;

    for (let j = 0; j <= segV; j++) {
      const v = j / segV;
      const a = v * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const dnx = bx * ca + nx * sa;
      const dny = by * ca + ny * sa;
      const dnz = bz * ca + nz * sa;
      pos.push(c[0] + dnx * tube, c[1] + dny * tube, c[2] + dnz * tube);
      nrm.push(dnx, dny, dnz);
      uv.push(u * 4.0, v);
    }
  }
  const stride = segV + 1;
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * stride + j;
      const b = a + stride;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return uploadMesh(gl, pos, nrm, uv, idx);
}

export function buildCrystalMesh(gl, segU = 10, segV = 8) {
  // Faceted sci-fi crystal prism with smooth-to-sharp beveled silhouette
  const pos = [], nrm = [], uv = [], idx = [];
  const rings = [
    { y:  1.28, r: 0.001 },
    { y:  0.84, r: 0.58 },
    { y:  0.34, r: 0.92 },
    { y: -0.28, r: 0.88 },
    { y: -0.82, r: 0.56 },
    { y: -1.28, r: 0.001 },
  ];
  const sides = 8;
  for (let ri = 0; ri < rings.length - 1; ri++) {
    const r0 = rings[ri], r1 = rings[ri + 1];
    for (let s = 0; s < sides; s++) {
      const a0 = (s / sides) * Math.PI * 2;
      const a1 = ((s + 1) / sides) * Math.PI * 2;
      const p00 = [Math.cos(a0) * r0.r, r0.y, Math.sin(a0) * r0.r];
      const p10 = [Math.cos(a1) * r0.r, r0.y, Math.sin(a1) * r0.r];
      const p01 = [Math.cos(a0) * r1.r, r1.y, Math.sin(a0) * r1.r];
      const p11 = [Math.cos(a1) * r1.r, r1.y, Math.sin(a1) * r1.r];
      const e1 = [p10[0] - p00[0] + (p11[0] - p01[0]), 0, p10[2] - p00[2] + (p11[2] - p01[2])];
      const e2 = [p01[0] - p00[0], p01[1] - p00[1], p01[2] - p00[2]];
      let nx = e2[1] * e1[2] - e2[2] * e1[1];
      let ny = e2[2] * e1[0] - e2[0] * e1[2];
      let nz = e2[0] * e1[1] - e2[1] * e1[0];
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const base = pos.length / 3;
      const u0 = s / sides, u1 = (s + 1) / sides;
      const v0 = 1 - ri / (rings.length - 1), v1 = 1 - (ri + 1) / (rings.length - 1);
      pos.push(...p00, ...p10, ...p01, ...p11);
      nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      uv.push(u0, v0, u1, v0, u0, v1, u1, v1);
      idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
  }
  return uploadMesh(gl, pos, nrm, uv, idx);
}

export function buildWavyPlaneMesh(gl, seg = 72, size = 2.35) {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let z = 0; z <= seg; z++) {
    const v = z / seg;
    for (let x = 0; x <= seg; x++) {
      const u = x / seg;
      pos.push((u - 0.5) * size, 0.0, (v - 0.5) * size);
      nrm.push(0, 1, 0);
      uv.push(u, v);
    }
  }
  const stride = seg + 1;
  for (let z = 0; z < seg; z++) {
    for (let x = 0; x < seg; x++) {
      const a = z * stride + x;
      const b = a + stride;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return uploadMesh(gl, pos, nrm, uv, idx);
}

export function buildRoundedBoxMesh(gl, seg = 20, size = 1.68, bevel = 0.16) {
  // Cube-sphere morphed rounded box with clean per-face seamless UVs!
  const pos = [], nrm = [], uv = [], idx = [];
  const faces = [
    { d: [ 0,  0,  1], u: [ 1,  0,  0], v: [ 0,  1,  0] },
    { d: [ 0,  0, -1], u: [-1,  0,  0], v: [ 0,  1,  0] },
    { d: [ 1,  0,  0], u: [ 0,  0, -1], v: [ 0,  1,  0] },
    { d: [-1,  0,  0], u: [ 0,  0,  1], v: [ 0,  1,  0] },
    { d: [ 0,  1,  0], u: [ 1,  0,  0], v: [ 0,  0, -1] },
    { d: [ 0, -1,  0], u: [ 1,  0,  0], v: [ 0,  0,  1] },
  ];
  const half = size * 0.5;
  const inner = half - bevel;
  for (const f of faces) {
    const base = pos.length / 3;
    for (let j = 0; j <= seg; j++) {
      const fv = j / seg;
      const sy = (fv * 2 - 1) * half;
      for (let i = 0; i <= seg; i++) {
        const fu = i / seg;
        const sx = (fu * 2 - 1) * half;
        const px = f.d[0] * half + f.u[0] * sx + f.v[0] * sy;
        const py = f.d[1] * half + f.u[1] * sx + f.v[1] * sy;
        const pz = f.d[2] * half + f.u[2] * sx + f.v[2] * sy;
        const cx = Math.max(-inner, Math.min(inner, px));
        const cy = Math.max(-inner, Math.min(inner, py));
        const cz = Math.max(-inner, Math.min(inner, pz));
        let nx = px - cx, ny = py - cy, nz = pz - cz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        pos.push(cx + nx * bevel, cy + ny * bevel, cz + nz * bevel);
        nrm.push(nx, ny, nz);
        uv.push(fu, fv);
      }
    }
    const stride = seg + 1;
    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * stride + i;
        const b = a + stride;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  return uploadMesh(gl, pos, nrm, uv, idx);
}
