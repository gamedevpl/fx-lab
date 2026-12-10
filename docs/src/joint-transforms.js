import { norm3, cross3, clamp, lerp } from "./gl-utils.js";

export function qId() { return [0, 0, 0, 1]; }
export function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0]/l, q[1]/l, q[2]/l, q[3]/l];
}
export function qConj(q) { return [-q[0], -q[1], -q[2], q[3]]; }
export function qMul(a, b) {
  return [
    a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
    a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
    a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
    a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
  ];
}
export function qAxisAngle(ax, ay, az, ang) {
  const l = Math.hypot(ax, ay, az) || 1;
  const h = ang * 0.5, s = Math.sin(h) / l;
  return [ax*s, ay*s, az*s, Math.cos(h)];
}
export function qEulerXYZ(rx, ry, rz) {
  return qMul(qAxisAngle(0, 1, 0, ry), qMul(qAxisAngle(1, 0, 0, rx), qAxisAngle(0, 0, 1, rz)));
}
export function qRotVec(q, v) {
  const tx = 2 * (q[1]*v[2] - q[2]*v[1]);
  const ty = 2 * (q[2]*v[0] - q[0]*v[2]);
  const tz = 2 * (q[0]*v[1] - q[1]*v[0]);
  return [
    v[0] + q[3]*tx + (q[1]*tz - q[2]*ty),
    v[1] + q[3]*ty + (q[2]*tx - q[0]*tz),
    v[2] + q[3]*tz + (q[0]*ty - q[1]*tx),
  ];
}
export function qSlerp(a, b, t) {
  let dot = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (dot > 0.9995) {
    return qNorm([lerp(a[0], bx, t), lerp(a[1], by, t), lerp(a[2], bz, t), lerp(a[3], bw, t)]);
  }
  const th = Math.acos(clamp(dot, -1, 1));
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [wa*a[0]+wb*bx, wa*a[1]+wb*by, wa*a[2]+wb*bz, wa*a[3]+wb*bw];
}
export function qFromTo(fromV, toV) {
  const f = norm3(fromV[0], fromV[1], fromV[2]);
  const t = norm3(toV[0], toV[1], toV[2]);
  const d = f[0]*t[0] + f[1]*t[1] + f[2]*t[2];
  if (d > 0.9999) return qId();
  if (d < -0.9999) {
    const ax = Math.abs(f[0]) < 0.8 ? cross3(f, [1, 0, 0]) : cross3(f, [0, 1, 0]);
    return qAxisAngle(ax[0], ax[1], ax[2], Math.PI);
  }
  const c = cross3(f, t);
  return qNorm([c[0], c[1], c[2], 1.0 + d]);
}

export function mat4FromQT(q, t) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x*x, yy = y*y, zz = z*z, xy = x*y, xz = x*z, yz = y*z, wx = w*x, wy = w*y, wz = w*z;
  return [
    1 - 2*(yy + zz), 2*(xy + wz),     2*(xz - wy),     0,
    2*(xy - wz),     1 - 2*(xx + zz), 2*(yz + wx),     0,
    2*(xz + wy),     2*(yz - wx),     1 - 2*(xx + yy), 0,
    t[0],            t[1],            t[2],            1,
  ];
}
