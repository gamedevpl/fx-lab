// FX Lab: Citadel Choir (v2) — Real-Time WebGL2 70m Gothic Cathedral Cavern + GPU Cloth Simulation.
// Features:
//  - Real-time GPU vertex cloth simulation (multi-wave billowing wind + storm gusts + vocal shockwave
//    whipping the sorcerer's trailing cloak, robe hem, hanging wizard sleeves, and hood edges!)
//  - Procedural 3D world-space obsidian fracture, weathered cathedral stone & woven cloth micro-normals
//  - 6,000 GPU-instanced hooded cultists across 5 sweeping distant cathedral amphitheater tiers
//  - Soaring 70m Gothic vaulted cavern ribs, volumetric god-ray light shafts & 66m vertical lightning bolts
//  - ACES filmic bloom + cold abyssal color grade + film grain post-processing at 60 FPS

import { loadCitadelMeshes } from "./citadel-meshes.js?v=17";
import { createSorcererClothSim } from "./cloth-sim.js?v=21";

// --- REAL-TIME 2-BONE ANALYTICAL IK + EUPHORIA SPRING-DAMPER RIG HELPERS ---
function makeSpring(v = 0) { return { v, vel: 0 }; }
function stepSpring(s, target, k, damp, dt, impulse = 0) {
  const h = Math.min(dt, 0.032);
  const acc = (target - s.v) * k - s.vel * damp + impulse;
  s.vel += acc * h;
  s.v += s.vel * h;
  return s.v;
}

function mat4TransformPt(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8]  * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9]  * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

// Analytical 2-Bone IK Solver (law of cosines in 3D with anatomical elbow pole vector!)
function solveTwoBoneIK(shoulder, target, pole, L1, L2) {
  const dx = target[0] - shoulder[0], dy = target[1] - shoulder[1], dz = target[2] - shoulder[2];
  const rawDist = Math.hypot(dx, dy, dz) || 1e-5;
  const maxReach = (L1 + L2) * 0.985;
  const minReach = Math.abs(L1 - L2) + 0.04;
  const d = Math.max(minReach, Math.min(maxReach, rawDist));
  const ux = dx / rawDist, uy = dy / rawDist, uz = dz / rawDist;

  // Project pole vector perpendicular to shoulder->target axis to define natural elbow bend plane
  const px = pole[0] - shoulder[0], py = pole[1] - shoulder[1], pz = pole[2] - shoulder[2];
  const pd = px * ux + py * uy + pz * uz;
  let bx = px - ux * pd, by = py - uy * pd, bz = pz - uz * pd;
  const bl = Math.hypot(bx, by, bz);
  if (bl < 1e-4) { bx = 0; by = -1; bz = 0; } else { bx /= bl; by /= bl; bz /= bl; }

  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const along = L1 * cosA;
  const bend = L1 * sinA;

  const elbow = [
    shoulder[0] + ux * along + bx * bend,
    shoulder[1] + uy * along + by * bend,
    shoulder[2] + uz * along + bz * bend,
  ];
  const wrist = [
    shoulder[0] + ux * d,
    shoulder[1] + uy * d,
    shoulder[2] + uz * d,
  ];
  return { elbow, wrist };
}

// Orthonormal 4x4 bone transform aiming +Z from `from` -> `to`, with +Y aligned toward `upHint` (or world up)
function mat4AimBone(from, to, upHint = [0, 1, 0]) {
  let zx = to[0] - from[0], zy = to[1] - from[1], zz = to[2] - from[2];
  const zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;
  // x = normalize(upHint x z)
  let xx = upHint[1] * zz - upHint[2] * zy;
  let xy = upHint[2] * zx - upHint[0] * zz;
  let xz = upHint[0] * zy - upHint[1] * zx;
  let xl = Math.hypot(xx, xy, xz);
  if (xl < 1e-4) {
    xx = 1; xy = 0; xz = 0;
  } else {
    xx /= xl; xy /= xl; xz /= xl;
  }
  // y = z x x
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m = new Float32Array(16);
  m[0] = xx; m[1] = xy; m[2] = xz; m[3] = 0;
  m[4] = yx; m[5] = yy; m[6] = yz; m[7] = 0;
  m[8] = zx; m[9] = zy; m[10] = zz; m[11] = 0;
  m[12] = from[0]; m[13] = from[1]; m[14] = from[2]; m[15] = 1;
  return m;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function smoothstepJS(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Exact Blender stepped obsidian dais surface height (Steps 4 -> 3 -> 2 -> 1 cliff precipice at z=+3.10!)
function getDaisFloorY(z) {
  if (z <= 1.00) return 1.14;
  if (z <= 1.50) return 0.84;
  if (z <= 2.20) return 0.56;
  return 0.28;
}

function mat4Identity(out = new Float32Array(16)) {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = (2 * far * near) * nf;
  return m;
}

function mat4Ortho(l, r, b, t, n, f) {
  const m = new Float32Array(16);
  const rl = 1.0 / (r - l);
  const tb = 1.0 / (t - b);
  const fn = 1.0 / (f - n);
  m[0] = 2 * rl;
  m[5] = 2 * tb;
  m[10] = -2 * fn;
  m[12] = -(r + l) * rl;
  m[13] = -(t + b) * tb;
  m[14] = -(f + n) * fn;
  m[15] = 1;
  return m;
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[3] = 0;
  m[4] = xy; m[5] = yy; m[6] = zy; m[7] = 0;
  m[8] = xz; m[9] = yz; m[10] = zz; m[11] = 0;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4TRS(tx, ty, tz, rx, ry, rz, sx = 1, sy = 1, sz = 1) {
  const cx = Math.cos(rx), snx = Math.sin(rx);
  const cy = Math.cos(ry), sny = Math.sin(ry);
  const cz = Math.cos(rz), snz = Math.sin(rz);
  const m = new Float32Array(16);
  m[0] = (cy * cz + sny * snx * snz) * sx;
  m[1] = (cx * snz) * sx;
  m[2] = (-sny * cz + cy * snx * snz) * sx;
  m[4] = (-cy * snz + sny * snx * cz) * sy;
  m[5] = (cx * cz) * sy;
  m[6] = (sny * snz + cy * snx * cz) * sy;
  m[8] = (sny * cx) * sz;
  m[9] = (-snx) * sz;
  m[10] = (cy * cx) * sz;
  m[12] = tx; m[13] = ty; m[14] = tz; m[15] = 1;
  return m;
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader error: ${log}`);
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Link error: ${log}`);
  }
  return prog;
}

// --- SHADER 1: Colossal Abyssal Cathedral Storm Vault & Volumetric Mist Backdrop ---
const BG_VS = `#version 300 es
precision highp float;
const vec2 P[3] = vec2[3](vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
out vec2 vUv;
void main() {
  vUv = P[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(P[gl_VertexID], 0.9999, 1.0);
}`;

const BG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform float uTime;
uniform float uLightning;
uniform float uCrowd;
uniform float uSorc;
uniform vec3 uCamFwd;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uAspect;
uniform float uTanHalfFov;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.04 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

// Razor-pinpoint world-locked 3D night sky starfield (authentic astronomical pinpoints + rare diffraction glints!)
float starPinpoint(vec2 p, float density, float sharp) {
  vec2 gv = fract(p) - 0.5;
  vec2 id = floor(p);
  float r = hash21(id);
  if (r < density) return 0.0;
  vec2 offs = (vec2(hash21(id + 17.3), hash21(id + 91.7)) - 0.5) * 0.72;
  vec2 dv = gv - offs;
  float d2 = dot(dv, dv);
  float mag = pow((r - density) / (1.0 - density), 2.4);
  float tw = 0.72 + 0.28 * sin(uTime * (1.2 + r * 3.6) + r * 62.8);
  float core = exp(-d2 * sharp);
  // Delicate 4-point optical diffraction glint on only the rarest brightest 1.5% stars
  float spike = 0.0;
  if (mag > 0.42) {
    float sx = exp(-abs(dv.y) * 58.0 - abs(dv.x) * 9.5);
    float sy = exp(-abs(dv.x) * 58.0 - abs(dv.y) * 9.5);
    spike = (sx + sy) * (mag - 0.42) * 0.55;
  }
  return (core + spike) * mag * tw;
}

void main() {
  // True 3D world view ray so stars stay anchored overhead as you orbit & tilt up at the parted dome!
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uAspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov));

  float skyMask = smoothstep(-0.08, 0.32, rd.y);
  // Stereographic-like dome projection avoids pole stretching straight overhead!
  vec2 skyUv = rd.xz / (1.0 + max(0.05, rd.y));
  vec3 col = mix(vec3(0.0005, 0.0014, 0.0032), vec3(0.0022, 0.0065, 0.015), skyMask);

  // Diagonal cosmic dust / Milky Way band + slow swirling Exegol storm clouds
  float bandAxis = skyUv.x * 0.65 + skyUv.y * 0.76;
  float mwBand = exp(-bandAxis * bandAxis * 4.5);
  float neb = fbm(skyUv * 3.2 + vec2(uTime * 0.004, -uTime * 0.003));
  float clouds = fbm(skyUv * 4.6 - vec2(uTime * 0.018, uTime * 0.009));
  float cloudWisp = fbm(skyUv * 9.2 + vec2(clouds * 1.4 - uTime * 0.025, uTime * 0.012));
  float cloudMask = smoothstep(0.38, 0.78, clouds * 0.65 + cloudWisp * 0.35);
  float clearSky = 0.42 + 0.58 * (1.0 - cloudMask * 0.72);

  col += vec3(0.011, 0.030, 0.062) * mwBand * neb * skyMask * clearSky * 1.15;
  col += vec3(0.005, 0.014, 0.026) * cloudMask * skyMask;

  // 3-tier razor-sharp astronomical pinpoint starfield (crisp sparkling stars — ZERO blurry soap bubbles!)
  float s1 = starPinpoint(skyUv * 62.0,         0.89, 1250.0) * 3.80;
  float s2 = starPinpoint(skyUv * 124.0 + 23.1, 0.88, 1700.0) * 2.40;
  float s3 = starPinpoint(skyUv * 225.0 - 11.7, 0.87, 2200.0) * 1.35;
  float temp = hash21(floor(skyUv * 68.0) + 5.1);
  vec3 starTint = mix(vec3(0.70, 0.86, 1.0), mix(vec3(1.0, 0.98, 0.94), vec3(1.0, 0.86, 0.68), smoothstep(0.65, 1.0, temp)), smoothstep(0.25, 0.75, temp));
  col += starTint * (s1 + s2 + s3) * skyMask * clearSky;

  // Dramatic backlit storm-cloud edges & electric rift glow when lightning or Force Finale surges!
  float stormEdge = cloudMask * (0.45 + 0.55 * cloudWisp);
  float flash = uLightning * (0.28 + 0.92 * stormEdge) * skyMask;
  col += vec3(0.22, 0.56, 0.94) * flash * 1.45;
  col += vec3(0.42, 0.50, 1.0) * uLightning * mwBand * 0.28 * skyMask;

  fragColor = vec4(col, 1.0);
}`;

// --- SHADER 1B: 1024x1024 Hardware PCF Shadow Depth Pass (casts real hood, cloth & spire shadows!) ---
const SHADOW_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=6) in float aCloth;
layout(location=7) in vec3 aMorph;
uniform mat4 uLightViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform float uClothEnergy;
uniform float uUseGpuWave;
uniform float uMorphWeight;
uniform vec4 uRitualState; // (callBow 0..1, chantRaise 0..1, zealotYaw rad, chantPulse 0..1)
void main() {
  vec3 pos = aPos + aMorph * uMorphWeight;
  if (uUseGpuWave > 0.5 && aCloth > 0.005) {
    float w = aCloth;
    float ph1 = pos.y * 5.2 - uTime * 4.2 + pos.x * 3.4;
    pos.x += cos(ph1 * 0.85 + 0.9) * 0.032 * w * uClothEnergy;
    pos.z += sin(ph1) * 0.040 * w * uClothEnergy;
  }
  gl_Position = uLightViewProj * (uModel * vec4(pos, 1.0));
}`;

const SHADOW_FS = `#version 300 es
precision highp float;
void main() {}`;

// --- SHADER 2: Cathedral Obsidian PBR + Real Hardware PCF Shadow Map + Multi-Light Rig + Micro-Detail ---
const SCENE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec3 aCol;
layout(location=3) in float aMat;
layout(location=6) in float aCloth;
layout(location=7) in vec3 aMorph;
// Instanced cultist attributes (uInstanced > 0.5):
layout(location=4) in vec4 aInst0; // (worldX, worldY, worldZ, scaleY)
layout(location=5) in vec4 aInst1; // (yawRad, phase, tierNorm, activeFrac)

uniform mat4 uViewProj;
uniform mat4 uLightViewProj;
uniform mat4 uModel;
uniform float uInstanced;
uniform float uTime;
uniform float uCrowdLevel;
uniform float uSorcLevel;
uniform float uLightning;
uniform float uWaveRadius;
uniform float uWaveStrength;
uniform float uCrowdRatio;
uniform float uClothEnergy;
uniform float uUseGpuWave;
uniform float uMorphWeight;
uniform vec4 uRitualState; // (callBow 0..1, chantRaise 0..1, zealotYaw rad, chantPulse 0..1)
uniform vec4 uHarvestState; // (harvestWave -0.5..1.5, sorcGlow 0..1, vaporFlash 0..1, sorcBaseY)

out vec3 vWorldPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;
out float vWaveGlow;
out float vSoulFlash;
out float vClothW;
out vec4 vShadowPos;

void main() {
  vec3 pos = aPos + aMorph * uMorphWeight;
  vec3 norm = aNorm;
  vWaveGlow = 0.0;
  vSoulFlash = 0.0;
  vClothW = aCloth;

  if (uInstanced > 0.5) {
    float vis = step(aInst1.w, max(0.015, uCrowdRatio));
    float phase = aInst1.y;
    float yaw = aInst1.x;
    float tierNorm = aInst1.z;

    // Slow-burn Soul-Harvest Wave across all 5 tiers: ALL tiers stay standing & visibly draining through Shot II-A
    // and the first half of Shot II-B before collapsing gradually row-by-row right in front of the lens!
    float drainTrigger = 0.14 + tierNorm * 0.34 + fract(phase * 1.37) * 0.20;
    float drainProg = clamp((uHarvestState.x - drainTrigger) * 1.18, 0.0, 1.0);
    float collapse = smoothstep(0.66, 0.96, drainProg);
    float alive = 1.0 - collapse;
    float soulFlash = smoothstep(0.0, 0.14, drainProg) * (1.0 - smoothstep(0.68, 0.92, drainProg));
    float isFleshMat = step(2.5, aMat) * step(aMat, 3.5);
    // Upgrade #3: Strictly ONLY the small wide-open screaming mouth inside the shadowed hood ignites white-cyan!
    // Upper brow, eyes & cheeks stay ominous in deep cowl shadow (ZERO flat white-egg oval faces!)
    float mouthCore = isFleshMat * step(aCloth, 0.55)
                    * smoothstep(1.55, 1.60, aPos.y) * smoothstep(1.69, 1.64, aPos.y)
                    * smoothstep(0.056, 0.016, abs(aPos.x)) * smoothstep(0.032, 0.092, aPos.z);
    float hoodBounce = smoothstep(1.50, 1.62, aPos.y) * smoothstep(1.80, 1.70, aPos.y)
                     * smoothstep(0.03, 0.11, aPos.z) * smoothstep(0.11, 0.03, abs(aPos.x));
    float innerOpening = clamp(mouthCore * 1.85 + hoodBounce * 0.24, 0.0, 1.85);
    vSoulFlash = soulFlash * (0.008 * smoothstep(1.25, 1.78, aPos.y) + innerOpening);

    float dist = length(aInst0.xz);
    float ringDist = abs(dist - uWaveRadius);
    float waveHit = exp(-ringDist * ringDist * 0.020) * uWaveStrength * alive;
    // Rolling tier-by-tier stadium activation front as the chant sweeps from Tier 1 -> Tier 5!
    float waveFront = smoothstep(dist - 9.0, dist + 3.0, uWaveRadius + 4.0);
    float callBow = uRitualState.x * alive;
    float chantRaise = uRitualState.y * alive;
    float zealotYaw = uRitualState.z;
    float chantPulse = uRitualState.w * alive;

    // Cultists in the sector where the zealot sorcerer is glaring bow even deeper in reverent awe!
    float sectorAng = atan(aInst0.x, aInst0.z);
    float underGaze = exp(-pow(sectorAng - zealotYaw * 1.45, 2.0) * 3.2);

    // 1. ARM ANIMATION (aCloth > 0.70): skyward V-salute during stadium chant; arms drop/part open in helpless
    // surrender during soul extraction (soulFlash) so raised sleeves NEVER obscure the glowing open hood/mouth!
    float isArm = smoothstep(0.65, 0.85, aCloth);
    float armLift = clamp((chantRaise * (0.35 + 0.65 * waveFront) + waveHit * 0.65) * (1.0 - soulFlash * 0.78) * alive, 0.0, 1.0);
    if (isArm > 0.01) {
      float sideSign = (pos.x >= 0.0) ? 1.0 : -1.0;
      vec3 shPivot = vec3(sideSign * 0.245, 1.36, 0.005);
      vec3 rel = pos - shPivot;
      float heave = sin(uTime * 1.45 + phase * 0.30) * 0.075 * chantPulse;
      float liftAng = -(armLift * 2.38 + heave * armLift + soulFlash * 0.32 * alive) * isArm;
      float cl = cos(liftAng), sl = sin(liftAng);
      float ry = rel.y * cl - rel.z * sl;
      float rz = rel.y * sl + rel.z * cl;
      float splay = sideSign * (armLift * 0.14 + soulFlash * 0.18 * alive) * smoothstep(0.0, 0.55, length(rel));
      pos = shPivot + vec3(rel.x + splay, ry, rz);
      float nry = norm.y * cl - norm.z * sl;
      float nrz = norm.y * sl + norm.z * cl;
      norm = vec3(norm.x, nry, nrz);
    }

    // 2. BODY BOWING (when sorcerer speaks) vs SOLEMN SURGE (when 10,000 cultists chant back or surrender souls!)
    float bowAmt = callBow * (0.46 + 0.26 * underGaze) * (1.0 - armLift * 0.88);
    float surgeArch = -(armLift * (0.12 + 0.05 * chantPulse) + soulFlash * 0.26);
    float idleNod = sin(uTime * (0.62 + tierNorm * 0.18) + phase * 1.4) * 0.05 * alive;
    float bendAng = (bowAmt + surgeArch + idleNod) * smoothstep(0.55, 1.45, pos.y);
    if (abs(bendAng) > 0.002) {
      vec3 wPivot = vec3(0.0, 0.72, 0.0);
      vec3 rel = pos - wPivot;
      float cb = cos(bendAng), sb = sin(bendAng);
      pos = wPivot + vec3(rel.x, rel.y * cb - rel.z * sb, rel.y * sb + rel.z * cb);
      norm = vec3(norm.x, norm.y * cb - norm.z * sb, norm.y * sb + norm.z * cb);
    }

    // 3. Heavy, monumental, unified hypnotic sway -> organic slope-hugging empty-robe collapse once drained!
    // Vanish flesh (recessed gaunt face & hands, mat 3) right as the soul finishes tearing out and robe collapses!
    float isFlesh = step(2.5, aMat) * step(aMat, 3.5);
    float fleshKeep = mix(1.0, 1.0 - smoothstep(0.60, 0.84, drainProg), isFlesh);
    float buildX = 0.93 + 0.15 * fract(phase * 3.17);
    float sway = sin(uTime * 0.85 + phase * 0.75) * (0.055 + 0.025 * armLift) * alive;
    float chantRise = (waveHit * 0.10 + armLift * (0.06 + 0.04 * chantPulse)) * smoothstep(0.35, 1.85, pos.y) * alive;
    float crouchDrop = -bowAmt * 0.13 * smoothstep(0.2, 1.5, pos.y);

    pos.x = pos.x * buildX + sway * smoothstep(0.0, 1.75, pos.y);
    float standingY = pos.y * (aInst0.w + chantRise + crouchDrop);

    // Organic empty-cloak slump: each cultist's hollow robe falls in a unique direction, sprawling flat across
    // the exact 25-deg amphitheater stone slope (dy/dr) with crumpled fabric folds (ZERO uniform hexagonal pucks!)
    float hNorm = clamp(aPos.y / 1.92, 0.0, 1.0);
    float fallAng = phase * 4.13 + tierNorm * 2.71;
    vec2 fallDir = vec2(cos(fallAng), sin(fallAng) * 0.75 + 0.25);
    float sprawlDist = (0.48 + 0.28 * fract(phase * 1.91)) * pow(hNorm, 1.15);
    float sideSpread = 1.0 + collapse * (0.32 * smoothstep(0.15, 1.55, aPos.y) + 0.22 * isArm);
    float cx = pos.x * sideSpread + fallDir.x * sprawlDist * collapse;
    float cz = pos.z * (1.0 + collapse * 0.24) + fallDir.y * sprawlDist * collapse;
    // Match exact amphitheater tier ramp slope (local +Z faces downhill toward throne -> floor drops by -cz * slope!)
    float tierSlope = mix(0.46, 0.36, tierNorm);
    float fabricFold = 0.022 + 0.045 * (0.5 + 0.5 * sin(aPos.x * 11.0 + phase * 3.0) * cos(aPos.y * 5.2 + phase))
                     + 0.032 * smoothstep(0.35, 0.95, hNorm) * (1.0 - smoothstep(0.85, 1.0, hNorm));
    float collapsedY = -cz * tierSlope + fabricFold;

    float mVis = vis * fleshKeep;
    pos.x = mix(pos.x, cx, collapse) * mVis;
    pos.z = mix(pos.z, cz, collapse) * mVis;
    pos.y = mix(standingY, collapsedY, collapse) * mVis;
    vec3 foldNorm = normalize(vec3(
      sin(aPos.x * 14.0 + phase) * 0.35,
      1.0,
      tierSlope + cos(aPos.y * 8.0 + phase) * 0.35
    ));
    norm = normalize(mix(norm, foldNorm, collapse * 0.85));

    vWaveGlow = (waveHit * 0.85 + armLift * (0.30 + 0.45 * isArm) + chantPulse * (0.22 + 0.45 * tierNorm)) * alive;

    float cy = cos(yaw), sy = sin(yaw);
    vec3 rPos = vec3(cy * pos.x + sy * pos.z, pos.y, -sy * pos.x + cy * pos.z);
    vec3 rNorm = vec3(cy * norm.x + sy * norm.z, norm.y, -sy * norm.x + cy * norm.z);
    vec3 wp = rPos + aInst0.xyz;
    vWorldPos = wp;
    vNorm = normalize(rNorm);
    vCol = aCol;
    vMat = aMat;
    vShadowPos = uLightViewProj * vec4(wp, 1.0);
    gl_Position = uViewProj * vec4(wp, 1.0);
  } else {
    // Subtle micro-flutter on hood rim & inner tunic (major cape, hanging sleeves & front drapes use real Verlet Cloth Physics!)
    if (uUseGpuWave > 0.5 && aCloth > 0.005) {
      float w = aCloth;
      float gust = 0.72 + 0.28 * sin(uTime * 1.15);
      float energy = (0.45 + uClothEnergy * 0.95 + uLightning * 0.55 + uCrowdLevel * 0.75) * gust;
      float ph1 = pos.y * 5.2 - uTime * 4.2 + pos.x * 3.4;
      float ph2 = pos.y * 10.8 - uTime * 7.8 - pos.x * 6.2;
      float waveZ = (sin(ph1) * 0.042 + cos(ph2) * 0.016) * w * energy;
      float waveX = (cos(ph1 * 0.85 + 0.9) * 0.032) * w * energy;
      pos.x += waveX;
      pos.z += waveZ - 0.025 * (w * w);
      float dZdy = (cos(ph1) * 5.2 * 0.042 - sin(ph2) * 10.8 * 0.016) * w * energy;
      norm = normalize(norm + vec3(0.0, -dZdy * 0.28, 0.0));
    }

    vec4 wp = uModel * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vNorm = normalize(mat3(uModel) * norm);
    vCol = aCol;
    vMat = aMat;
    vShadowPos = uLightViewProj * wp;
    gl_Position = uViewProj * wp;
  }
}`;

const SCENE_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vWorldPos;
in vec3 vNorm;
in vec3 vCol;
in float vMat;
in float vWaveGlow;
in float vSoulFlash;
in float vClothW;
in vec4 vShadowPos;

out vec4 fragColor;

uniform vec3 uCamPos;
uniform float uTime;
uniform float uLightning;
uniform float uSorcLevel;
uniform float uCrowdLevel;
uniform float uWaveRadius;
uniform float uWaveStrength;
uniform float uInstanced;
uniform sampler2DShadow uShadowMap;
uniform sampler2D uBasaltAlbAO;
uniform sampler2D uBasaltNormRough;
uniform vec3 uKeyDir;
uniform vec3 uBoltPos;
uniform vec4 uHarvestState; // (harvestWave, sorcGlow, vaporFlash, sorcBaseY)
uniform vec4 uEnergyLight;  // (xyz = live cyan energy light pos, w = intensity 0..1.8)
uniform float uGhostAscend; // >0 = Act IV-A translucent ascending Sorcerer spirit pass!

// Hardware-mipmapped seamless triplanar sampler for Nano Banana 3 Volcanic Basalt PBR (Albedo+AO + Scharr Normal+WetRoughness)
// Replaces 3-4 nested 3D vnoise3 ALU loops per pixel -> 10x sharper chiseled basalt masonry AND faster GPU frame time!
void sampleBasaltTriplanar(vec3 wp, vec3 N, float scale, out vec3 texAlb, out float texAO, out vec3 outN, out float texRough, out float texH) {
  vec3 w = pow(abs(N), vec3(4.0));
  w /= max(0.0001, w.x + w.y + w.z);
  vec2 uvY = wp.xz * scale;
  vec2 uvX = wp.zy * scale;
  vec2 uvZ = wp.xy * scale;

  vec4 aY = texture(uBasaltAlbAO, uvY);
  vec4 nY = texture(uBasaltNormRough, uvY);
  vec4 aX = texture(uBasaltAlbAO, uvX);
  vec4 nX = texture(uBasaltNormRough, uvX);
  vec4 aZ = texture(uBasaltAlbAO, uvZ);
  vec4 nZ = texture(uBasaltNormRough, uvZ);

  vec4 albAO = aX * w.x + aY * w.y + aZ * w.z;
  vec4 nrH   = nX * w.x + nY * w.y + nZ * w.z;
  texAlb   = albAO.rgb;
  texAO    = albAO.a;
  texRough = nrH.b;
  texH     = nrH.a;

  // Blend Scharr tangent-space normal XY cleanly onto world normal using whiteout-style projection
  vec2 gY = (nY.rg * 2.0 - 1.0) * w.y;
  vec2 gX = (nX.rg * 2.0 - 1.0) * w.x;
  vec2 gZ = (nZ.rg * 2.0 - 1.0) * w.z;
  vec3 bumpW = vec3(gY.x + gZ.x, gX.y + gZ.y, gY.y + gX.x);
  outN = normalize(N + bumpW * 0.58);
}

// Fast 3D procedural value noise + sharp ridge noise for filmic close-up materials (60 FPS!)
float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash3(i);
  float n100 = hash3(i + vec3(1,0,0));
  float n010 = hash3(i + vec3(0,1,0));
  float n110 = hash3(i + vec3(1,1,0));
  float n001 = hash3(i + vec3(0,0,1));
  float n101 = hash3(i + vec3(1,0,1));
  float n011 = hash3(i + vec3(0,1,1));
  float n111 = hash3(i + vec3(1,1,1));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}
// Distance-attenuated, clamped geometric bump mapping via hardware dFdx/dFdy (crisp up close, zero aliasing/blobs!)
vec3 perturbNormal(vec3 N, vec3 wp, float h, float strength, float maxTilt) {
  vec3 dpdx = dFdx(wp);
  vec3 dpdy = dFdy(wp);
  float dhdx = dFdx(h);
  float dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, N);
  vec3 r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  if (abs(det) < 1e-6) return N;
  vec3 grad = (r1 * dhdx + r2 * dhdy) / det;
  // Project onto tangent plane and strictly clamp tilt so normals NEVER invert or spark!
  grad -= N * dot(grad, N);
  vec3 bump = grad * strength;
  float bl = length(bump);
  if (bl > maxTilt) bump *= maxTilt / bl;
  return normalize(N - bump);
}

// 9-Tap Hardware-Accelerated PCF Soft Shadow Sampling (smooth hood-on-face & cloth-on-dais shadows!)
float sampleShadowPCF(vec4 sp, float ndl) {
  vec3 sc = sp.xyz / sp.w * 0.5 + 0.5;
  if (sc.x < 0.01 || sc.x > 0.99 || sc.y < 0.01 || sc.y > 0.99 || sc.z > 0.999) return 1.0;
  float bias = max(0.0012, 0.0042 * (1.0 - ndl));
  float z = sc.z - bias;
  vec2 texel = vec2(1.0 / 1024.0);
  float s = 0.0;
  s += texture(uShadowMap, vec3(sc.xy + vec2(-1.2, -1.2) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy + vec2( 0.0, -1.4) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy + vec2( 1.2, -1.2) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy + vec2(-1.4,  0.0) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy,                           z));
  s += texture(uShadowMap, vec3(sc.xy + vec2( 1.4,  0.0) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy + vec2(-1.2,  1.2) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy + vec2( 0.0,  1.4) * texel, z));
  s += texture(uShadowMap, vec3(sc.xy + vec2( 1.2,  1.2) * texel, z));
  return s / 9.0;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  // Ensure thin double-sided cloth & open meshes ALWAYS orient their normal toward the camera!
  if (!gl_FrontFacing) N = -N;
  if (dot(N, V) < 0.0) N = -N;
  float camDist = length(uCamPos - vWorldPos);
  // Smoothly attenuate high-frequency bump with distance so far pillars & tiers stay filmic & flicker-free!
  float closeFade = clamp(1.0 - smoothstep(6.0, 34.0, camDist), 0.12, 1.0);

  int mid = int(vMat + 0.5);
  vec3 albedo = vCol;
  // Double-sided live Verlet cloth linings (mat 8 = sleeves crimson inside; mat 9 = hood pitch-black inside)
  if (mid == 8) {
    if (!gl_FrontFacing) {
      mid = 7;
      albedo = vec3(0.082, 0.006, 0.009);
    } else {
      mid = 2;
    }
  } else if (mid == 9) {
    if (!gl_FrontFacing) {
      mid = 2;
      albedo = vec3(0.002, 0.003, 0.005);
    } else {
      mid = 2;
    }
  }
  // Act IV-A Final Chord: Translucent Luminous Sorcerer Spirit sucked skyward out of his hollow falling cloak!
  if (uGhostAscend > 0.01) {
    float NdotVG = max(0.001, dot(N, V));
    float fRim = pow(1.0 - NdotVG, 1.35);
    float swirl = vnoise3(vWorldPos * vec3(2.8, 1.9, 2.8) - vec3(0.0, uTime * 5.6, 0.0));
    float wisps = smoothstep(0.14, 0.86, swirl);
    // Smoothly feather the lower waist of the rising ghost into wispy mist (ZERO hard flat waist cutoff!)
    float tailFade = smoothstep(uEnergyLight.y - 0.58, uEnergyLight.y + 0.08, vWorldPos.y);
    vec3 coreCol = mix(vec3(0.18, 0.78, 1.0), vec3(0.88, 0.99, 1.0), clamp(fRim * 1.15 + wisps * 0.38, 0.0, 1.0));
    float alphaG = clamp((0.34 + 0.96 * fRim) * (0.58 + 0.62 * wisps) * tailFade * uGhostAscend, 0.0, 1.0);
    fragColor = vec4(coreCol * alphaG * 1.75, alphaG);
    return;
  }

  float rough = (mid == 0) ? 0.36 : (mid == 4) ? 0.34 : (mid == 2) ? 0.94 : (mid == 7) ? 0.86 : (mid == 3) ? 0.72 : 0.72;
  float metallic = (mid == 4) ? 0.82 : 0.0;
  float sheenAmt = 0.0;
  float surfaceAO = 1.0;

  // Upgrade #1: Nano Banana 3 Seamless Mipmapped Wet Volcanic Basalt Masonry on stairs/parapets/tiers (mid 1) +
  // Monolithic Fractured Black Obsidian Glass on jagged throne blades & obelisks (mid 0 — ZERO brick seams on blades!)
  if (uInstanced < 0.5) {
    if (mid == 0) {
      float strata = vnoise3(vWorldPos * vec3(1.15, 0.42, 1.15));
      float ridge1 = pow(1.0 - abs(vnoise3(vWorldPos * vec3(1.9, 0.85, 1.9) + vec3(3.1, 1.7, 5.2)) * 2.0 - 1.0), 1.75);
      float micro  = vnoise3(vWorldPos * 8.5);
      float h = ridge1 * 0.56 + strata * 0.28 + micro * 0.16;
      N = perturbNormal(N, vWorldPos, h, 0.052 * closeFade, 0.36);
      float glossyFacet = smoothstep(0.36, 0.80, ridge1 * 0.72 + micro * 0.28);
      rough = mix(0.44, 0.14, glossyFacet);
      metallic = mix(0.08, 0.30, glossyFacet);
      surfaceAO = mix(0.55, 1.0, h);
      // Deep neutral volcanic charcoal-obsidian (matches Nano Banana 3 Shot 01 blades — ZERO brick grid, ZERO baby-blue!)
      albedo = vec3(0.024, 0.028, 0.034) * mix(0.65, 1.45, h);
    } else if (mid == 1) {
      // Carved wet volcanic basalt masonry slabs from Nano Banana 3 on dais stairs, stadium parapets, cathedral ribs & dome!
      float tileScale = (length(vWorldPos.xz) < 16.0 && vWorldPos.y < 8.0) ? 0.38 : 0.15;
      vec3 bAlb; float bAO, bRough, bH; vec3 bN;
      sampleBasaltTriplanar(vWorldPos, N, tileScale, bAlb, bAO, bN, bRough, bH);
      N = normalize(mix(N, bN, 0.82 * closeFade + 0.18));
      surfaceAO = mix(0.34, 1.0, bAO);
      float wetHorizontal = smoothstep(0.65, 0.95, N.y);
      rough = clamp(mix(bRough, bRough * 0.54, wetHorizontal), 0.18, 0.94);
      albedo = mix(vec3(0.042, 0.048, 0.056), bAlb * 0.58, 0.86) * surfaceAO;
    } else if (mid == 2 || mid == 7) {
      // Heavy theatrical ritual wool / deep crimson velvet inner lining (charcoal-black, subtle crimson richness!)
      float broad = vnoise3(vWorldPos * 10.0);
      float weave = vnoise3(vWorldPos * 42.0);
      float h = broad * 0.55 + weave * 0.45;
      N = perturbNormal(N, vWorldPos, h, 0.0028 * closeFade, 0.14);
      rough = (mid == 2) ? mix(0.88, 0.97, broad) : mix(0.76, 0.90, broad);
      sheenAmt = (mid == 2) ? 0.50 : 0.44;
      albedo = (mid == 2)
        ? vec3(0.016, 0.018, 0.022) * (0.78 + h * 0.40)
        : vec3(0.115, 0.012, 0.016) * (0.78 + h * 0.42);
    } else if (mid == 3) {
      // Weathered gaunt ancient skin: fine organic wrinkles
      float wr1 = vnoise3(vWorldPos * 24.0);
      N = perturbNormal(N, vWorldPos, wr1, 0.0032 * closeFade, 0.12);
      rough = mix(0.62, 0.82, wr1);
      albedo *= (0.68 + wr1 * 0.34);
    } else if (mid == 4) {
      // Forged brushed dark-steel belt clasp
      float brush = vnoise3(vWorldPos * vec3(70.0, 16.0, 70.0));
      N = perturbNormal(N, vWorldPos, brush, 0.002 * closeFade, 0.10);
      rough = mix(0.24, 0.44, brush);
      albedo = vec3(0.20, 0.23, 0.27) * (0.65 + brush * 0.50);
    }
  }

  float NdotV = max(0.001, dot(N, V));
  float fresnel = pow(1.0 - NdotV, 3.3);

  // REAL MULTI-LIGHT PBR RIG WITH SHADOW MAPPING:
  // Light 1: Shadow-casting Cathedral Storm Rift Key Light (high overhead-front-left -> casts real hood shadow onto brow/eyes & cloak shadows onto dais!)
  vec3 L_key  = normalize(uKeyDir);
  // Light 2: Luminous Exegol Backlight Rim Light streaming from behind the jagged throne crown (-Z, +Y)
  vec3 L_rim  = normalize(vec3(0.16, 0.34, -0.92));
  // Light 3: Localized Chasm Bounce Uplight from the misty amphitheater chasm ahead (+Z, low Y)
  vec3 chasmVec = vec3(0.0, 0.9, 14.0) - vWorldPos;
  float chasmDist = length(chasmVec);
  vec3 L_chasm = chasmVec / max(0.1, chasmDist);
  float chasmAtt = 1.0 / (1.0 + 0.0022 * chasmDist * chasmDist);
  // Light 4: Dynamic 3D Storm Lightning Point Light at the actual bolt position
  vec3 boltVec = uBoltPos - vWorldPos;
  float boltDist = length(boltVec);
  vec3 L_bolt = boltVec / max(0.1, boltDist);
  float boltAtt = 1.0 / (1.0 + 0.0008 * boltDist * boltDist);

  float ndlKey   = max(0.0, dot(N, L_key));
  float ndlRim   = max(0.0, dot(N, L_rim));
  float ndlChasm = max(0.0, dot(N, L_chasm));
  float ndlBolt  = max(0.0, dot(N, L_bolt));

  // Real Hardware PCF Shadow Visibility for Light 1 (skip for distant instanced cultists outside shadow frustum)
  float shadow = (uInstanced > 0.5) ? 1.0 : sampleShadowPCF(vShadowPos, ndlKey);
  // Subtle height-based contact ambient occlusion near the dais floor
  float floorAO = (uInstanced > 0.5) ? 1.0 : mix(0.65, 1.0, smoothstep(1.14, 1.95, vWorldPos.y));

  // Controlled filmic GGX specular (key + rim + dynamic lightning, modulated by real shadows!)
  vec3 H_key  = normalize(L_key + V);
  vec3 H_rim  = normalize(L_rim + V);
  vec3 H_bolt = normalize(L_bolt + V);
  float a2 = max(0.04, rough * rough * rough * rough);
  float dKey  = max(0.0, dot(N, H_key));
  float dRim  = max(0.0, dot(N, H_rim));
  float dBolt = max(0.0, dot(N, H_bolt));
  float ggxKey  = a2 / pow(dKey  * dKey  * (a2 - 1.0) + 1.0, 2.0) * 0.14 * shadow;
  float ggxRim  = a2 / pow(dRim  * dRim  * (a2 - 1.0) + 1.0, 2.0) * 0.13;
  float ggxBolt = a2 / pow(dBolt * dBolt * (a2 - 1.0) + 1.0, 2.0) * (0.06 + uLightning * 0.85) * boltAtt;
  float specMask = (1.0 - rough * 0.90) * (0.35 + 0.65 * closeFade);
  float spec = min(0.90, (ggxKey * ndlKey + ggxRim * (0.20 + 0.80 * ndlRim) + ggxBolt * ndlBolt) * specMask);

  // ZERO AMBIENT LIGHT (true subterranean stone cavern in pitch darkness — ONLY real dome-oculus light shafts, shadows, rim & lightning!)
  vec3 col = vec3(0.0);

  // Spatial falloff of the moonlight/starlight beam pouring down through the parted stone dome roof!
  vec2 domeOff = (vWorldPos.xz - vec2(0.0, 2.0)) / vec2(26.0, 38.0);
  float domeShaft = clamp(1.22 - dot(domeOff, domeOff) * 0.52, 0.16, 1.0);

  // Light 1: Shadow-mapped Cold Moonlight Key Shaft from the parted stone dome overhead (neutral silver-steel, NOT baby-blue!)
  col += albedo * vec3(0.42, 0.54, 0.66) * ndlKey * (0.03 + 0.97 * shadow) * domeShaft * 0.92;

  // Light 3: Localized faint steel-teal chasm mist bounce
  col += albedo * vec3(0.032, 0.088, 0.135) * ndlChasm * chasmAtt * (0.22 + uCrowdLevel * 0.52);

  // Light 2: Backlit cold starlight silhouette rim carving dark hood, cloth folds & wet basalt blades out of darkness!
  float backMask = smoothstep(-0.22, 0.75, dot(N, L_rim) * 0.65 + 0.35);
  float rimAmt = fresnel * (0.09 + 0.78 * backMask + uLightning * 1.75) * (0.45 + 0.55 * domeShaft);
  if (sheenAmt > 0.0) {
    float velvet = pow(1.0 - NdotV, 2.8) * (0.14 + 0.86 * backMask);
    vec3 sheenCol = (mid == 7) ? vec3(0.32, 0.022, 0.032) : vec3(0.14, 0.22, 0.30);
    col += sheenCol * velvet * sheenAmt * (0.55 + vClothW * 0.32 + uLightning * 1.25) * domeShaft;
  } else {
    vec3 rimCol = mix(vec3(0.20, 0.34, 0.48), albedo * 1.7, metallic);
    col += rimCol * rimAmt * 0.62 * surfaceAO;
  }

  // Specular highlights on wet basalt slabs, obsidian cleavage & forged steel + cold wet-stone grazing reflections!
  vec3 specTint = mix(vec3(0.36, 0.56, 0.72), albedo * 2.2 + vec3(0.14, 0.18, 0.22), metallic);
  col += specTint * spec * (0.85 * domeShaft + uLightning * 0.90) * surfaceAO;
  if ((mid == 0 || mid == 1) && uInstanced < 0.5) {
    vec3 R = reflect(-V, N);
    float skyRef = smoothstep(0.02, 0.85, R.y);
    float wetGlint = fresnel * (1.0 - rough) * (0.48 + uLightning * 1.55) * domeShaft * surfaceAO;
    col += vec3(0.24, 0.42, 0.58) * skyRef * wetGlint * (mid == 0 ? 1.15 : 0.78);
  }

  // Light 4: Dynamic 3D Storm Lightning Point Light ripping through the dark cavern
  col += (albedo * 1.25 + vec3(0.012, 0.052, 0.105)) * vec3(0.46, 0.82, 1.0) * ndlBolt * boltAtt * uLightning * 1.45;

  // Light 5 (Upgrade #7): Tight Local Dynamic Cyan Energy Point Light -> illuminates nearby wet basalt steps & monolith edges without washing out far spikes!
  if (uEnergyLight.w > 0.01 && uInstanced < 0.5) {
    vec3 eVec = uEnergyLight.xyz - vWorldPos;
    float eDist = length(eVec);
    vec3 L_en = eVec / max(0.08, eDist);
    float eAtt = uEnergyLight.w / (1.0 + 0.085 * eDist * eDist);
    float ndlEn = max(0.0, dot(N, L_en));
    vec3 H_en = normalize(L_en + V);
    float dEn = max(0.0, dot(N, H_en));
    float ggxEn = a2 / pow(dEn * dEn * (a2 - 1.0) + 1.0, 2.0) * (1.0 - rough * 0.85) * 0.44;
    vec3 enCol = vec3(0.16, 0.82, 1.0);
    col += (albedo * ndlEn * 2.1 + enCol * min(1.3, ggxEn * (0.25 + 0.75 * ndlEn))) * enCol * eAtt * surfaceAO;
  }

  if (mid == 3) {
    // Deeply shrouded ancient face & hands: forehead buried in pitch-black cowl shadow (tracks live stair height uHarvestState.w!),
    // soft cold Exegol moonlight grazing ONLY nose, lower cheekbones, speaking lips & hands
    float browY = uHarvestState.w + 2.12;
    float cowlDark = smoothstep(browY, browY - 0.20, vWorldPos.y);
    float keyHit = smoothstep(0.0, 0.88, ndlKey) * shadow;
    float fillHit = smoothstep(0.05, 0.90, ndlChasm) * 0.18;
    col = (col * 0.35 + albedo * vec3(0.14, 0.34, 0.52) * (keyHit * 0.48 + fillHit + uSorcLevel * 0.10 + uLightning * 0.38)) * (0.06 + 0.94 * cowlDark);
  } else if (mid == 10) {
    // Wet shadowed cornea inside pitch-black hooded eye sockets: near-black eye with subtle haunting cold catchlight glint!
    vec3 H_eye1 = normalize(normalize(vec3(-0.22, 0.45, 0.86)) + V);
    vec3 H_eye2 = normalize(L_chasm + V);
    float glint1 = pow(max(0.0, dot(N, H_eye1)), 110.0) * (0.48 + uLightning * 0.65);
    float glint2 = pow(max(0.0, dot(N, H_eye2)), 75.0) * (0.24 + uSorcLevel * 0.18 + uCrowdLevel * 0.16);
    col = albedo * 0.10 + vec3(0.55, 0.82, 0.98) * (glint1 + glint2);
  } else if (mid == 7) {
    col += vec3(0.042, 0.002, 0.004) * (0.24 + uSorcLevel * 0.26) * (0.25 + 0.75 * shadow);
  } else if (mid == 4) {
    col += vec3(0.16, 0.30, 0.44) * (0.04 + spec * 1.10) * (0.20 + 0.80 * shadow);
  } else if (mid == 5) {
    float pulse = 0.10 + uSorcLevel * 0.8 + uCrowdLevel * 0.65 + uLightning * 0.45;
    col = vec3(0.09, 0.44, 0.72) * pulse;
  } else if (mid == 6) {
    float eyePulse = 0.75 + uSorcLevel * 1.1;
    col = vec3(0.80, 0.20, 0.04) * eyePulse;
  }

  // Acoustic chant shockwave sweeping across the chasm & 6,000 hooded cultists!
  float distFromThrone = length(vWorldPos.xz);
  float ringBand = exp(-pow(distFromThrone - uWaveRadius, 2.0) * 0.045) * uWaveStrength;
  if (uInstanced > 0.5) {
    col *= 0.32;
    // Moody cold cinema rim catching rising hoods & raised arms as the stadium wave sweeps past (ZERO neon glow!)
    col += vec3(0.055, 0.175, 0.285) * (vWaveGlow * 0.16 * (0.25 + 0.75 * fresnel) + fresnel * (0.10 + uLightning * 0.65));
    col += vec3(0.075, 0.240, 0.380) * ringBand * (0.12 + 0.28 * fresnel);
    // Ethereal soul-extraction erupting strictly from INSIDE open hoods & chest V-openings (outer robes stay dark wool!)
    if (vSoulFlash > 0.008) {
      float coreHot = smoothstep(0.08, 0.55, vSoulFlash);
      vec3 soulCol = mix(vec3(0.12, 0.62, 0.86), vec3(0.58, 0.95, 1.0), coreHot);
      col += soulCol * vSoulFlash * (0.45 + 0.85 * coreHot + 0.55 * fresnel);
    }
  } else {
    col += vec3(0.07, 0.34, 0.60) * ringBand * 0.24;
    // Upgrade #4: Crisp pitch-black silhouette preserved + narrow cyan Fresnel rim + fine high-freq plasma veins on upper torso/chest ONLY!
    if (uHarvestState.y > 0.01 && (mid == 2 || mid == 3 || mid == 7 || mid == 10)) {
      float sharpRim = pow(1.0 - NdotV, 3.2);
      float upperMask = smoothstep(0.88, 1.42, vWorldPos.y - uHarvestState.w);
      float veinNoise = 1.0 - abs(vnoise3(vWorldPos * vec3(9.5, 6.2, 9.5) - vec3(0.0, uTime * 5.4, 0.0)) * 2.0 - 1.0);
      float veins = pow(clamp(veinNoise, 0.0, 1.0), 16.0) * upperMask * smoothstep(0.55, 1.18, uHarvestState.y);
      col += vec3(0.24, 0.80, 1.0) * uHarvestState.y * (0.015 + 0.58 * sharpRim)
           + vec3(0.66, 0.96, 1.0) * veins * 1.95;
    }
  }

  // CINEMATIC VOLUMETRIC EXEGOL HAZE (stays dark in unlit cavern recesses, glows cold-teal ONLY inside the parted-dome light shaft!)
  float hazeNoise = vnoise3(vWorldPos * 0.13 + vec3(uTime * 0.14, -uTime * 0.04, uTime * 0.08)) * 0.65
                  + vnoise3(vWorldPos * 0.30 - vec3(uTime * 0.20, uTime * 0.07, -uTime * 0.11)) * 0.35;
  float lowMist = exp(-max(0.0, vWorldPos.y - 0.5) * 0.36);
  float chasmMist = exp(-max(0.0, vWorldPos.y + 8.0) * 0.048);

  float nearHaze = (1.0 - exp(-max(0.0, camDist - 2.2) * (0.052 + lowMist * 0.055))) * (0.60 + hazeNoise * 0.50);
  float farFog   = 1.0 - exp(-camDist * (0.012 + chasmMist * 0.010));
  float fogAmt   = clamp(max(nearHaze * 0.68, farFog), 0.0, 0.88);

  // Mie forward-scattered moonlight & dome shaft glow -> dark smoky cavern haze without flat grey ambient!
  float mie = pow(max(0.0, dot(-V, L_rim)), 2.2);
  vec3 hazeBase = vec3(0.005, 0.011, 0.018);
  vec3 hazeGlow = vec3(0.032, 0.095, 0.148);
  vec3 fogCol = mix(hazeBase, hazeGlow, clamp((mie * 0.70 + hazeNoise * 0.22) * domeShaft + uLightning * 0.85 + uCrowdLevel * 0.18, 0.0, 1.0));
  col = mix(col, fogCol, fogAmt);
  // Fade out deep chasm floor mesh below -8.5m so ONLY the raymarched 3D volumetric chasm fog occupies the abyss!
  col *= smoothstep(-20.5, -8.5, vWorldPos.y);

  fragColor = vec4(col, 1.0);
}`;

// --- SHADER 3: Volumetric Cathedral God-Rays, Rolling Mist Curtains, 66m Lightning & Ectoplasm Siphon Veils ---
const FX_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aUv;
layout(location=2) in vec4 aCol;
uniform mat4 uViewProj;
out vec2 vUv;
out vec4 vCol;
out vec3 vWorldPos;
void main() {
  vUv = aUv;
  vCol = aCol;
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FX_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
in vec3 vWorldPos;
out vec4 fragColor;
uniform float uTime;
uniform float uMode; // 0 = volumetric mist plume, 1 = lightning/wave beam, 2 = soft mote, 3 = god-ray, 4 = ectoplasm siphon veil
uniform vec3 uCamPos;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}

void main() {
  // Smooth camera near-plane feathering so siphon ribbons & mist NEVER hard-clip abruptly against the lens!
  float camDist = length(uCamPos - vWorldPos);
  if (uMode < 0.5) {
    float nearFade = smoothstep(0.85, 3.4, camDist);
    vec2 c = vUv * 2.0 - 1.0;
    float radial = exp(-dot(c, c) * 2.4);
    float n = noise(vUv * 4.5 + vec2(uTime * 0.10, -uTime * 0.04)) * 0.65
            + noise(vUv * 9.0 - vec2(uTime * 0.16, uTime * 0.07)) * 0.35;
    float a = radial * smoothstep(0.18, 0.85, n) * vCol.a * nearFade;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 1.5) {
    float nearFade = smoothstep(0.45, 1.5, camDist);
    float d = abs(vUv.x * 2.0 - 1.0);
    // Physically accurate dual-falloff plasma filament: razor-sharp white-hot core + colored cobalt/cyan corona + tapered tips!
    float tipFade = smoothstep(0.0, 0.035, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
    float core = exp(-d * d * 68.0);
    float inner = exp(-d * d * 13.0);
    float halo = exp(-d * d * 2.2);
    vec3 col = vCol.rgb * (halo * 0.48 + inner * 1.15) + vec3(0.96, 0.99, 1.0) * core * 2.6;
    float a = clamp((halo * 0.52 + inner * 0.85 + core * 1.0) * vCol.a * tipFade * nearFade, 0.0, 1.5);
    fragColor = vec4(col * vCol.a * tipFade * nearFade, a);
  } else if (uMode < 2.5) {
    float nearFade = smoothstep(0.55, 1.8, camDist);
    vec2 c = vUv * 2.0 - 1.0;
    float a = exp(-dot(c, c) * 5.2) * vCol.a * nearFade;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 3.5) {
    // Cathedral volumetric god-ray shaft pouring down from ceiling storm rift!
    float nearFade = smoothstep(1.5, 6.0, camDist);
    float xEdge = exp(-pow((vUv.x * 2.0 - 1.0), 2.0) * 3.2);
    float yFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
    float wisps = 0.62 + 0.38 * noise(vec2(vUv.x * 5.0 + uTime * 0.06, vUv.y * 3.0 - uTime * 0.04));
    float a = xEdge * yFade * wisps * vCol.a * nearFade;
    fragColor = vec4(vCol.rgb * a, a);
  } else {
    // Mode 4 (Upgrade #2): Organic Undulating Silky Ectoplasm Siphon Ribbons + Smooth Lens Feathering!
    // Domain-warped ghostly smoke curls instead of rigid laser stripes; feathers smoothly when camera enters stream path!
    float nearFade = smoothstep(0.95, 3.25, camDist);
    float tipFade = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.95, vUv.y);
    float flow1 = noise(vec2(vUv.x * 6.5, vUv.y * 4.2 - uTime * 3.4));
    float flow2 = noise(vec2(vUv.x * 16.0 + flow1 * 1.8, vUv.y * 8.5 - uTime * 5.8));
    float sway = (flow1 - 0.5) * 0.42 + sin(vUv.y * 12.0 - uTime * 5.2) * 0.14;
    float d = abs((vUv.x * 2.0 - 1.0) + sway * (1.0 - vUv.y * 0.55));
    float strands = smoothstep(0.24, 0.84, flow1 * 0.48 + flow2 * 0.52);
    float needle = exp(-d * d * 34.0) * (0.38 + 0.95 * strands);
    float veil   = exp(-d * d * 2.4)  * (0.24 + 0.76 * flow1) * (0.65 + 0.35 * flow2);
    vec3 tealMist = mix(vec3(0.06, 0.62, 0.80), vCol.rgb, 0.45);
    vec3 cyanCore = vec3(0.72, 0.98, 1.00);
    vec3 col = mix(tealMist, cyanCore, clamp(needle * 1.05 + vUv.y * 0.25, 0.0, 1.0));
    float pinch = 0.68 + 0.68 * smoothstep(0.62, 1.0, vUv.y);
    float intensity = (veil * 0.44 + needle * 0.88) * tipFade * nearFade * vCol.a * pinch;
    fragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.10));
  }
}`;

// --- SHADER 4A: Half-Res Depth-Aware 3D Raymarched Volumetric Chasm Fog (16x faster, silky 60 FPS!) ---
const VOLFOG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uDepth;
uniform float uTime;
uniform float uLightning;
uniform float uCrowd;
uniform float uSorc;
uniform float uWaveRadius;
uniform float uWaveStrength;
uniform vec3 uCamPos;
uniform vec3 uCamFwd;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uAspect;
uniform float uTanHalfFov;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

void main() {
  float depthRaw = texture(uDepth, vUv).r;
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rayVec = uCamFwd + uCamRight * (ndc.x * uAspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov);
  float rayLen = length(rayVec);
  vec3 rd = rayVec / rayLen;

  const float NEAR = 0.25;
  const float FAR  = 280.0;
  float ndcZ = depthRaw * 2.0 - 1.0;
  float linearZ = (2.0 * NEAR * FAR) / (FAR + NEAR - ndcZ * (FAR - NEAR));
  float sceneDist = (depthRaw >= 0.9999) ? 110.0 : (linearZ * rayLen);

  const float FOG_TOP = 3.8;
  const float FOG_BOT = -22.5;
  float tEnter = 0.0;
  float tExit  = -1.0;
  if (abs(rd.y) < 1e-4) {
    if (uCamPos.y < FOG_TOP && uCamPos.y > FOG_BOT) {
      tEnter = 0.25;
      tExit  = min(sceneDist, 92.0);
    }
  } else {
    float t0 = (FOG_TOP - uCamPos.y) / rd.y;
    float t1 = (FOG_BOT - uCamPos.y) / rd.y;
    tEnter = max(0.25, min(t0, t1));
    tExit  = min(min(sceneDist, 92.0), max(t0, t1));
  }

  vec3 fogAccum = vec3(0.0);
  float fogTrans = 1.0;

  if (tExit > tEnter + 0.05) {
    const int STEPS = 16;
    float marchLen = min(tExit - tEnter, 78.0);
    float ds = marchLen / float(STEPS);
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float tCur = tEnter + ds * (0.15 + 0.85 * ign);
    float phaseUp = 0.58 + 0.42 * pow(clamp(dot(rd, normalize(vec3(0.0, 0.72, -0.68))), 0.0, 1.0), 2.0);
    vec3 drift1 = vec3(uTime * 0.14, -uTime * 0.08, -uTime * 0.11);
    vec3 drift2 = vec3(-uTime * 0.24, uTime * 0.12, uTime * 0.18);

    for (int i = 0; i < STEPS; i++) {
      if (tCur >= tExit || fogTrans < 0.02) break;
      vec3 p = uCamPos + rd * tCur;
      float hTop = smoothstep(3.8, -1.5, p.y);
      if (hTop > 0.002) {
        float hDeep = smoothstep(-2.0, -11.5, p.y);
        vec2 rel = p.xz - vec2(0.0, -1.0);
        float rad = length(rel);
        float ang = atan(rel.y, rel.x);

        // Living differential-speed abyssal mist vortex spiraling briskly around the obsidian throne pillar!
        float omega = 0.56 / (1.0 + rad * 0.065) + 0.095;
        float spiralTwist = log(rad + 3.2) * 1.45;
        float swirlAng = -(uTime * omega + spiralTwist);
        float cs = cos(swirlAng), sn = sin(swirlAng);
        vec3 q = vec3(rel.x * cs - rel.y * sn, p.y * 1.30 - uTime * 0.26, rel.x * sn + rel.y * cs);

        // 2-octave vortex-advected storm billows + 3 sweeping logarithmic cyclone arms!
        float f1 = vnoise3(q * 0.088 + drift1);
        float f2 = vnoise3((q + vec3(f1 - 0.5) * 4.8) * 0.24 + drift2);
        float fbm = f1 * 0.56 + f2 * 0.44;
        float armPhase = ang * 3.0 - log(rad + 2.8) * 5.2 - uTime * (0.72 + 0.48 / (1.0 + rad * 0.09)) + f1 * 2.4;
        float armWave = 0.5 + 0.5 * sin(armPhase);
        float secondaryArm = 0.5 + 0.5 * sin(armPhase * 1.65 + p.y * 0.45 + 1.2);
        float vortexArms = mix(0.32, 1.38, armWave * 0.68 + secondaryArm * 0.32);

        float vortexRim = smoothstep(2.2, 7.5, rad) * smoothstep(38.0, 14.0, rad);
        float puffs = smoothstep(0.24 - hDeep * 0.10, 0.74 - hDeep * 0.10, fbm * mix(0.88, vortexArms, 0.35 + 0.65 * vortexRim));
        float daisClear = clamp(smoothstep(2.5, 6.8, rad) + smoothstep(1.2, -2.5, p.y), 0.15, 1.0);
        float dens = (puffs * (0.42 + hDeep * 0.66) + hDeep * 0.22) * hTop * daisClear;

        if (dens > 0.002) {
          float roof = vnoise3(q * 0.088 + vec3(0.0, 0.30, 0.0) + drift1);
          float skyLight = exp(-roof * 2.25 * hTop) * smoothstep(-14.5, 1.2, p.y);
          vec2 domeOff = (p.xz - vec2(0.0, 4.0)) / vec2(28.0, 38.0);
          float domeShaft = clamp(1.25 - dot(domeOff, domeOff) * 0.58, 0.16, 1.0);

          float radThrone = length(p.xz);
          float waveRing = exp(-pow(radThrone - uWaveRadius, 2.0) * 0.035) * uWaveStrength;
          float boltDist = length(p - vec3(0.0, 6.0, -3.6));
          float boltFlash = uLightning * (1.85 / (1.0 + boltDist * 0.045));

          vec3 shadowTint = vec3(0.003, 0.011, 0.022);
          vec3 litTint    = vec3(0.072, 0.235, 0.370) * phaseUp * (0.78 + 0.45 * armWave * vortexRim);
          vec3 scatterCol = mix(shadowTint, litTint, clamp(skyLight * domeShaft * 1.26 + 0.09, 0.0, 1.0));
          scatterCol += vec3(0.16, 0.48, 0.74) * (waveRing * 0.55 + uCrowd * 0.08 * skyLight + uSorc * 0.05 * exp(-radThrone * 0.12));
          scatterCol += vec3(0.36, 0.76, 1.0) * boltFlash * (0.35 + 0.65 * skyLight);

          float stepTrans = exp(-dens * ds * 0.24);
          fogAccum += fogTrans * scatterCol * (1.0 - stepTrans);
          fogTrans *= stepTrans;
        }
      }
      tCur += ds;
    }
  }
  fragColor = vec4(fogAccum, fogTrans);
}`;

// --- SHADER 4B: Filmic Post-Process (Bilinear Volumetric Fog Composite + ACES Bloom + Cold Grade + Grain) ---
const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uScene;
uniform sampler2D uVolFog;
uniform vec2 uTexel;
uniform float uTime;
uniform float uLightning;
uniform float uCrowd;
uniform float uFinaleSurge;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  // Subtle radial dark-side Force chromatic surge when the twin beams erupt skyward!
  vec2 radDir = vUv - 0.5;
  float caAmt = uFinaleSurge * 0.0085 * dot(radDir, radDir);
  vec3 base = (caAmt > 0.00005)
    ? vec3(
        texture(uScene, vUv + radDir * caAmt).r,
        texture(uScene, vUv).g,
        texture(uScene, vUv - radDir * caAmt * 1.35).b
      )
    : texture(uScene, vUv).rgb;
  // Hardware-bilinear upsample of half-res 3D raymarched volumetric chasm fog!
  vec4 vf = texture(uVolFog, vUv);
  vec3 sceneVol = base * vf.a + vf.rgb;

  // Controlled crisp bloom (higher threshold 0.30 preserves dark charcoal silhouettes in Act II-D / III without milky wash!)
  vec3 bloom = vec3(0.0);
  vec3 anam = vec3(0.0);
  for (int i = -2; i <= 2; i++) {
    vec3 sh = texture(uScene, vUv + vec2(float(i) * (4.2 + uFinaleSurge * 4.5), 0.0) * uTexel).rgb;
    anam += max(vec3(0.0), sh - vec3(0.30));
  }
  anam /= 5.0;
  float r = 3.0 + uFinaleSurge * 2.2;
  bloom += max(vec3(0.0), texture(uScene, vUv + vec2(-r, -r) * uTexel).rgb - vec3(0.32));
  bloom += max(vec3(0.0), texture(uScene, vUv + vec2( r, -r) * uTexel).rgb - vec3(0.32));
  bloom += max(vec3(0.0), texture(uScene, vUv + vec2(-r,  r) * uTexel).rgb - vec3(0.32));
  bloom += max(vec3(0.0), texture(uScene, vUv + vec2( r,  r) * uTexel).rgb - vec3(0.32));
  bloom *= 0.25;

  vec3 col = sceneVol + bloom * (0.55 + uLightning * 0.48 + uFinaleSurge * 0.55)
           + anam * vec3(0.30, 0.54, 0.88) * (0.28 + uLightning * 0.40 + uFinaleSurge * 0.72);

  // Crisp Exegol noir chiaroscuro grade (neutral charcoal blacks + vivid cyan/cobalt energy pops!)
  col = aces(col * 0.96);
  col = pow(col, vec3(1.0 / 2.06));
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.28);
  col *= vec3(0.92, 0.97, 1.03);

  vec2 q = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(q * vec2(0.86, 1.02), q * vec2(0.86, 1.02)) * 0.58;
  col *= clamp(vig, 0.10, 1.0);
  float grain = (fract(sin(dot(vUv * 980.0 + uTime * 37.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.024;
  col = clamp(col + grain, 0.0, 1.0);
  fragColor = vec4(col, 1.0);
}`;

function uploadMesh(gl, mesh) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.colors, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, 0, 0);

  const matBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, matBuf);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.mats, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 0, 0);

  const clothBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, clothBuf);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.cloth || new Uint8Array(mesh.vc), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 1, gl.UNSIGNED_BYTE, true, 0, 0);

  const bufs = [posBuf, normBuf, colBuf, matBuf, clothBuf];
  if (mesh.morphs) {
    const morphBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, morphBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.morphs, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 3, gl.FLOAT, false, 0, 0);
    bufs.push(morphBuf);
  } else {
    gl.disableVertexAttribArray(7);
  }

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  bufs.push(idxBuf);

  gl.bindVertexArray(null);
  return { vao, ic: mesh.ic, bufs };
}

// Lightweight 96-triangle hooded monk LOD for distant Tiers 3-5 (43-67m away across the chasm):
// Identical silhouette, pointed Gothic hood, open glowing mouth point, raised arms (aCloth=1) & slope collapse,
// slashing GPU vertex/triangle load from 4.85M -> 1.94M triangles/frame (2.6x fewer tris with ZERO close-up loss!)
function buildFarCultistLodMesh() {
  const pos = [], norm = [], col = [], mat = [], cloth = [], idx = [];
  const pushV = (x, y, z, nx, ny, nz, r, g, b, m, c) => {
    const id = pos.length / 3;
    pos.push(x, y, z);
    const nl = Math.hypot(nx, ny, nz) || 1;
    norm.push(nx / nl, ny / nl, nz / nl);
    col.push(r, g, b);
    mat.push(m);
    cloth.push(Math.round(c * 255));
    return id;
  };
  const addTube = (rings, segs, m, cVals, rgbCol) => {
    const base = pos.length / 3;
    for (let r = 0; r < rings.length; r++) {
      const [y, rx, rz, z0] = rings[r];
      const cw = cVals[r];
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const sa = Math.sin(a), ca = Math.cos(a);
        pushV(sa * rx, y, z0 + ca * rz, sa, 0.15, ca, rgbCol[0], rgbCol[1], rgbCol[2], m, cw);
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const sn = (s + 1) % segs;
        const a = base + r * segs + s, b = base + r * segs + sn;
        const c = base + (r + 1) * segs + sn, d = base + (r + 1) * segs + s;
        idx.push(a, b, c, a, c, d);
      }
    }
  };
  // 1. Draped robe & pointed Gothic hood silhouette (6-sided, 48 tris)
  addTube(
    [
      [0.00, 0.34, 0.28, 0.0],
      [0.78, 0.25, 0.20, 0.0],
      [1.36, 0.31, 0.22, -0.01],
      [1.58, 0.17, 0.16, 0.0],
      [1.86, 0.12, 0.14, 0.02],
    ],
    6, 2, [0.02, 0.12, 0.26, 0.36, 0.42], [11, 14, 18]
  );
  // Pointed hood peak cap (6 tris)
  const apex = pushV(0, 1.98, 0.03, 0, 1, 0.2, 12, 16, 21, 2, 0.44);
  const topRingStart = 4 * 6;
  for (let s = 0; s < 6; s++) {
    idx.push(topRingStart + s, topRingStart + ((s + 1) % 6), apex);
  }
  // 2. Open mouth glow diamond recessed inside hood front (y=1.62, z=0.09, mat=3, aCloth=0.38 -> 4 tris)
  const mC = pushV(0.0, 1.62, 0.095, 0, 0, 1, 10, 12, 16, 3, 0.38);
  const mL = pushV(-0.042, 1.62, 0.075, -0.3, 0, 0.95, 8, 10, 14, 3, 0.38);
  const mR = pushV( 0.042, 1.62, 0.075,  0.3, 0, 0.95, 8, 10, 14, 3, 0.38);
  const mT = pushV(0.0, 1.675, 0.075, 0, 0.3, 0.95, 8, 10, 14, 3, 0.38);
  const mB = pushV(0.0, 1.565, 0.075, 0, -0.3, 0.95, 8, 10, 14, 3, 0.38);
  idx.push(mC, mR, mT, mC, mT, mL, mC, mL, mB, mC, mB, mR);
  // 3. Twin raised monastic sleeves (aCloth=1.0 -> animates identically in SCENE_VS! 2 x 16 = 32 tris)
  for (const side of [-1, 1]) {
    const aBase = pos.length / 3;
    const armR = [
      [side * 0.24, 1.36, 0.01, 0.075],
      [side * 0.30, 1.06, 0.06, 0.085],
      [side * 0.28, 0.80, 0.14, 0.060],
    ];
    for (let r = 0; r < armR.length; r++) {
      const [ax, ay, az, ar] = armR[r];
      for (let s = 0; s < 4; s++) {
        const a = (s / 4) * Math.PI * 2;
        pushV(ax + Math.cos(a) * ar, ay, az + Math.sin(a) * ar, Math.cos(a), 0, Math.sin(a), 11, 14, 18, 2, r === 0 ? 0.86 : 1.0);
      }
    }
    for (let r = 0; r < 2; r++) {
      for (let s = 0; s < 4; s++) {
        const sn = (s + 1) % 4;
        const a = aBase + r * 4 + s, b = aBase + r * 4 + sn;
        const c = aBase + (r + 1) * 4 + sn, d = aBase + (r + 1) * 4 + s;
        idx.push(a, b, c, a, c, d);
      }
    }
  }
  return {
    vc: pos.length / 3,
    ic: idx.length,
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    colors: new Uint8Array(col),
    mats: new Uint8Array(mat),
    cloth: new Uint8Array(cloth),
    indices: new Uint16Array(idx),
  };
}

// Distribute 6,000 hooded cultist instances across 5 tiers split into Near LOD (Tiers 1-2, 808 tris) & Far LOD (Tiers 3-5, 90 tris)!
function buildCultistInstances(maxCount = 6000) {
  const tiers = [
    { rIn: 27.1, rOut: 32.3, rFloor0: 26.75, rFloor1: 32.8, yFloor0: -1.8, yRise: 2.8, rows: 5, share: 0.14 },
    { rIn: 34.9, rOut: 40.3, rFloor0: 34.55, rFloor1: 40.8, yFloor0:  3.2, yRise: 2.8, rows: 5, share: 0.18 },
    { rIn: 42.9, rOut: 48.7, rFloor0: 42.55, rFloor1: 49.2, yFloor0:  8.6, yRise: 2.8, rows: 5, share: 0.21 },
    { rIn: 51.3, rOut: 57.5, rFloor0: 50.95, rFloor1: 58.0, yFloor0: 14.4, yRise: 2.8, rows: 5, share: 0.23 },
    { rIn: 60.1, rOut: 66.8, rFloor0: 59.75, rFloor1: 67.5, yFloor0: 20.6, yRise: 2.8, rows: 5, share: 0.24 },
  ];
  const near0 = [], near1 = [], far0 = [], far1 = [];
  let seed = 918273;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let total = 0;
  const angMin = -103 * (Math.PI / 180);
  const angMax =  103 * (Math.PI / 180);

  for (let t = 0; t < tiers.length && total < maxCount; t++) {
    const tr = tiers[t];
    const target = Math.min(maxCount - total, Math.round(maxCount * tr.share));
    const perRow = Math.max(1, Math.ceil(target / tr.rows));
    const dst0 = (t <= 1) ? near0 : far0;
    const dst1 = (t <= 1) ? near1 : far1;
    for (let r = 0; r < tr.rows && total < maxCount; r++) {
      const rf = (r + 0.5) / tr.rows;
      const radBase = mix(tr.rIn, tr.rOut, rf);
      for (let c = 0; c < perRow && total < maxCount; c++) {
        const cf = (c + 0.15 + rng() * 0.7) / perRow;
        let ang = mix(angMin, angMax, cf);
        const rad = clamp(radBase + (rng() - 0.5) * 0.65, tr.rFloor0 + 0.25, tr.rFloor1 - 0.35);
        // Keep a clean 1.25m personal foreground clearing around Tier 2 Hero Monk #0 (ang=0.460, rad=34.90) so no neighbor clips into him!
        if (t === 1 && Math.abs(ang - 0.460) < 0.036 && rad < 36.15) {
          ang += (ang >= 0.460 ? 0.042 : -0.042);
        }
        const wx = Math.sin(ang) * rad;
        const wz = 4.0 + Math.cos(ang) * rad;
        const rfSlope = clamp((rad - tr.rFloor0) / (tr.rFloor1 - tr.rFloor0), 0, 1);
        const wy = tr.yFloor0 + rfSlope * tr.yRise - 0.05;
        const scaleY = 0.88 + rng() * 0.30;
        const yaw = Math.atan2(-wx, -0.5 - wz) + (rng() - 0.5) * 0.22;
        const phase = rng() * Math.PI * 2;
        const tierNorm = t / (tiers.length - 1);
        const activeFrac = rng();

        dst0.push(wx, wy, wz, scaleY);
        dst1.push(yaw, phase, tierNorm, activeFrac);
        total++;
      }
    }
  }
  // Designate 3 exact Hero Cultists in Near LOD (Tier 2 front row, ang = +0.460 rad, clear of buttresses)
  const heroSpecs = [
    { ang: 0.460, rad: 34.90, scaleY: 1.12, phase: 0.25 },
    { ang: 0.415, rad: 36.15, scaleY: 1.04, phase: 0.42 },
    { ang: 0.508, rad: 36.05, scaleY: 1.05, phase: 0.18 },
  ];
  const heroCultists = [];
  const trHero = tiers[1];
  const nearCount = near0.length / 4;
  for (let h = 0; h < heroSpecs.length && h < nearCount; h++) {
    const hs = heroSpecs[h];
    const slot = nearCount - 1 - h;
    const wx = Math.sin(hs.ang) * hs.rad;
    const wz = 4.0 + Math.cos(hs.ang) * hs.rad;
    const rfSlope = clamp((hs.rad - trHero.rFloor0) / (trHero.rFloor1 - trHero.rFloor0), 0, 1);
    const wy = trHero.yFloor0 + rfSlope * trHero.yRise - 0.05;
    const yaw = Math.atan2(-wx, 2.68 - wz);
    const tierNorm = 1 / (tiers.length - 1);
    near0[slot * 4 + 0] = wx;
    near0[slot * 4 + 1] = wy;
    near0[slot * 4 + 2] = wz;
    near0[slot * 4 + 3] = hs.scaleY;
    near1[slot * 4 + 0] = yaw;
    near1[slot * 4 + 1] = hs.phase;
    near1[slot * 4 + 2] = tierNorm;
    near1[slot * 4 + 3] = 0.0;
    const fracPh = (hs.phase * 1.37) % 1.0;
    const drainTrigger = 0.14 + tierNorm * 0.34 + fracPh * 0.20;
    heroCultists.push({ x: wx, y: wy, z: wz, scaleY: hs.scaleY, yaw, phase: hs.phase, drainTrigger });
  }
  return {
    nearCount,
    farCount: far0.length / 4,
    nearInst0: new Float32Array(near0),
    nearInst1: new Float32Array(near1),
    farInst0: new Float32Array(far0),
    farInst1: new Float32Array(far1),
    heroCultists,
  };
}

// Photorealistic Mitered Dual-Pass Fractal Lightning (razor-thin jagged 64-segment plasma filament + soft wide corona + fine branching tree!)
function buildLightningRibbons(seed, intensity, camPos, strikePos = [0, 14.5, -5.2]) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const verts = [];

  // Continuous mitered camera-facing ribbon strip (ZERO cracked polygon joints at bends!)
  function emitRibbon(pts, wStart, wEnd, alpha, r, g, b) {
    const n = pts.length;
    if (n < 2) return;
    const sides = new Array(n);
    for (let i = 0; i < n; i++) {
      const pPrev = pts[Math.max(0, i - 1)];
      const pNext = pts[Math.min(n - 1, i + 1)];
      const dx = pNext[0] - pPrev[0], dy = pNext[1] - pPrev[1], dz = pNext[2] - pPrev[2];
      const vx = camPos[0] - pts[i][0], vy = camPos[1] - pts[i][1], vz = camPos[2] - pts[i][2];
      let sx = dy * vz - dz * vy;
      let sy = dz * vx - dx * vz;
      let sz = dx * vy - dy * vx;
      const sl = Math.hypot(sx, sy, sz) || 1e-5;
      sides[i] = [sx / sl, sy / sl, sz / sl];
    }
    for (let i = 0; i < n - 1; i++) {
      const t0 = i / (n - 1), t1 = (i + 1) / (n - 1);
      const p0 = pts[i], p1 = pts[i + 1];
      // Prevent sub-pixel dotted breakup on distant hairline branches while dimming ultra-thin filaments naturally!
      const dCam = Math.hypot(camPos[0] - p0[0], camPos[1] - p0[1], camPos[2] - p0[2]);
      const minW = dCam * 0.0026;
      const rawW0 = mix(wStart, wEnd, t0), rawW1 = mix(wStart, wEnd, t1);
      const w0 = Math.max(rawW0, minW), w1 = Math.max(rawW1, minW);
      const aaAlpha = alpha * Math.min(1.0, ((rawW0 + rawW1) * 0.5) / minW);
      const s0 = sides[i], s1 = sides[i + 1];
      const a  = [p0[0] - s0[0] * w0, p0[1] - s0[1] * w0, p0[2] - s0[2] * w0];
      const b0 = [p0[0] + s0[0] * w0, p0[1] + s0[1] * w0, p0[2] + s0[2] * w0];
      const c  = [p1[0] + s1[0] * w1, p1[1] + s1[1] * w1, p1[2] + s1[2] * w1];
      const d  = [p1[0] - s1[0] * w1, p1[1] - s1[1] * w1, p1[2] - s1[2] * w1];
      const quad = [[a, 0, t0], [b0, 1, t0], [c, 1, t1], [a, 0, t0], [c, 1, t1], [d, 0, t1]];
      for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, aaAlpha);
    }
  }

  // Stepped-leader fractal displacement (crisp realistic jagged kinks, never stiff geometric sticks!)
  function makeFractalPath(pStart, pEnd, depth, dispAmt) {
    let pts = [pStart, pEnd];
    let disp = dispAmt;
    for (let d = 0; d < depth; d++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        // Slight asymmetric skew gives authentic stepped-leader sharp zig-zags
        const rx = (rng() - 0.5) * 2.0;
        const rz = (rng() - 0.5) * 2.0;
        const mid = [
          (a[0] + b[0]) * 0.5 + rx * disp * 0.56,
          (a[1] + b[1]) * 0.5 + (rng() - 0.5) * disp * 0.22,
          (a[2] + b[2]) * 0.5 + rz * disp * 0.44,
        ];
        next.push(mid, b);
      }
      pts = next;
      disp *= 0.56;
    }
    return pts;
  }

  // Emit both wide soft atmospheric bloom halo + razor-thin blinding white plasma filament!
  function emitDualPassBolt(pts, coreW0, coreW1, haloScale, alpha) {
    // 1. Wide soft atmospheric violet-cyan scatter halo
    emitRibbon(pts, coreW0 * haloScale, coreW1 * haloScale, alpha * 0.24, 0.34, 0.62, 1.0);
    // 2. Razor-thin high-voltage blinding plasma core
    emitRibbon(pts, coreW0, coreW1, alpha * 1.25, 0.72, 0.93, 1.0);
  }

  // 1. Primary 64-segment stepped-leader lightning bolt tearing from the 66m storm rift down to strikePos
  const skyStart = [strikePos[0] + (rng() - 0.5) * 18.0, 66.0, strikePos[2] + (rng() - 0.5) * 10.0];
  const mainPts = makeFractalPath(skyStart, strikePos, 6, 12.0); // 64 fine crisp segments!
  emitDualPassBolt(mainPts, 0.21, 0.09, 9.5, intensity);

  // 2. Organic cascading lightning branches (delicate hairline forks + tertiary crackles!)
  for (let i = 6; i < mainPts.length - 6; i += 5) {
    if (rng() < 0.22) continue;
    const orig = mainPts[i];
    const fracDown = i / (mainPts.length - 1);
    const side = (rng() > 0.5 ? 1 : -1);
    const spanX = side * (5.5 + rng() * 14.5) * (1.15 - fracDown * 0.45);
    const dropY = -(6.0 + rng() * 16.0) * (1.1 - fracDown * 0.35);
    const spanZ = (rng() - 0.45) * 10.0;
    const forkEnd = [orig[0] + spanX, Math.max(3.5, orig[1] + dropY), orig[2] + spanZ];
    const forkPts = makeFractalPath(orig, forkEnd, 4, 4.4);
    emitDualPassBolt(forkPts, 0.068 * (1.1 - fracDown * 0.35), 0.014, 6.5, intensity * 0.76);

    // Fine hairline tertiary sub-forks
    for (let sf = 0; sf < 2; sf++) {
      if (rng() > 0.52) {
        const subIdx = Math.floor(forkPts.length * (0.28 + sf * 0.32));
        const subOrig = forkPts[subIdx];
        const subEnd = [
          subOrig[0] + side * (2.2 + rng() * 6.5),
          Math.max(2.5, subOrig[1] - (2.8 + rng() * 6.5)),
          subOrig[2] + (rng() - 0.5) * 5.0,
        ];
        const subPts = makeFractalPath(subOrig, subEnd, 3, 2.2);
        emitRibbon(subPts, 0.032, 0.008, intensity * 0.62, 0.62, 0.88, 1.0);
      }
    }
  }

  // 3. Distant overhead spider-lightning sheet arc crawling across the parted starry dome rift
  const arcSide = rng() > 0.5 ? 1 : -1;
  const arc0 = [skyStart[0] + arcSide * 2.0, 56.0 + rng() * 7.0, skyStart[2]];
  const arc1 = [arc0[0] + arcSide * (18.0 + rng() * 14.0), 46.0 + rng() * 10.0, arc0[2] + 8.0 + (rng() - 0.5) * 16.0];
  const arcPts = makeFractalPath(arc0, arc1, 4, 6.5);
  emitDualPassBolt(arcPts, 0.075, 0.015, 7.5, intensity * 0.62);

  return new Float32Array(verts);
}

// 5-ACT SOUL-HARVEST & COSMIC ASCENSION ENGINE:
//   - Act I   (0.00..0.20): Descent down the 4 obsidian steps -> subtle rising fingertip static near precipice edge!
//   - Act II  (0.20..0.56): SOUL HARVEST — 48 glowing ethereal soul-rivers rip out of all 5 cultist stadium tiers
//                           across the abyss directly into his raised palms & chest while tiers collapse into empty robes!
//   - Act III (0.56..0.82): COSMIC DISCHARGE — Braided triple-core plasma pillar blasts 65m into outer space + 6 ascending
//                           shockwave torus rings + 12-river cathedral dome spiderweb + grounding arcs!
//   - Act IV  (0.82..0.94): VAPORIZATION BURST — Beam recoils upward into outer space as sorcerer vaporizes in pure light
//                           and a luminous shockwave ring expands over the empty collapsing robes!
function buildHandForceLightning(timeSec, palmL, palmR, intensity, finaleProgress, camPos, sorcOrigin = [0, 0.28, 2.68], harvestWave = 0) {
  let s = (Math.floor(timeSec * 16) * 2654435761) >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const verts = [];

  function emitRibbon(pts, wStart, wEnd, alpha, r, g, b) {
    const n = pts.length;
    if (n < 2) return;
    const sides = new Array(n);
    for (let i = 0; i < n; i++) {
      const pPrev = pts[Math.max(0, i - 1)];
      const pNext = pts[Math.min(n - 1, i + 1)];
      const dx = pNext[0] - pPrev[0], dy = pNext[1] - pPrev[1], dz = pNext[2] - pPrev[2];
      const vx = camPos[0] - pts[i][0], vy = camPos[1] - pts[i][1], vz = camPos[2] - pts[i][2];
      let sx = dy * vz - dz * vy, sy = dz * vx - dx * vz, sz = dx * vy - dy * vx;
      const sl = Math.hypot(sx, sy, sz) || 1e-5;
      sides[i] = [sx / sl, sy / sl, sz / sl];
    }
    for (let i = 0; i < n - 1; i++) {
      const t0 = i / (n - 1), t1 = (i + 1) / (n - 1);
      const p0 = pts[i], p1 = pts[i + 1];
      const dCam = Math.hypot(camPos[0] - p0[0], camPos[1] - p0[1], camPos[2] - p0[2]);
      const minW = dCam * 0.0024;
      const rawW0 = mix(wStart, wEnd, t0), rawW1 = mix(wStart, wEnd, t1);
      const w0 = Math.max(rawW0, minW), w1 = Math.max(rawW1, minW);
      const aa = alpha * Math.min(1.0, ((rawW0 + rawW1) * 0.5) / minW);
      const s0 = sides[i], s1 = sides[i + 1];
      const a  = [p0[0] - s0[0] * w0, p0[1] - s0[1] * w0, p0[2] - s0[2] * w0];
      const b0 = [p0[0] + s0[0] * w0, p0[1] + s0[1] * w0, p0[2] + s0[2] * w0];
      const c  = [p1[0] + s1[0] * w1, p1[1] + s1[1] * w1, p1[2] + s1[2] * w1];
      const d  = [p1[0] - s1[0] * w1, p1[1] - s1[1] * w1, p1[2] - s1[2] * w1];
      const quad = [[a, 0, t0], [b0, 1, t0], [c, 1, t1], [a, 0, t0], [c, 1, t1], [d, 0, t1]];
      for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, aa);
    }
  }

  // Smoothly animated living helix-fractal bolt (coherent motion across frames + crackling plasma kinks!)
  function makeLivingBolt(p0, p1, segs, helixR, helixFreq, dispAmp, phase) {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const env = Math.sin(f * Math.PI);
      const bx = mix(p0[0], p1[0], f);
      const by = mix(p0[1], p1[1], f);
      const bz = mix(p0[2], p1[2], f);
      // Coherent traveling helix wave racing upward + high-frequency jagged electric kink!
      const ang = f * helixFreq - timeSec * 15.0 + phase;
      const kink1 = Math.sin(f * 37.0 - timeSec * 28.0 + phase * 1.9) * 0.55 + Math.cos(f * 71.0 + timeSec * 41.0) * 0.45;
      const kink2 = Math.cos(f * 43.0 - timeSec * 31.0 - phase * 1.4) * 0.55 + Math.sin(f * 67.0 - timeSec * 36.0) * 0.45;
      const jx = (Math.cos(ang) * helixR + kink1 * dispAmp + (rng() - 0.5) * dispAmp * 0.65) * env;
      const jz = (Math.sin(ang) * helixR + kink2 * dispAmp + (rng() - 0.5) * dispAmp * 0.65) * env;
      const jy = (rng() - 0.5) * dispAmp * 0.22 * env;
      pts.push([bx + jx, by + jy, bz + jz]);
    }
    return pts;
  }

  function emitForceBolt(pts, w0, w1, alpha, violet = 0.0) {
    emitRibbon(pts, w0 * 4.8, w1 * 5.6, alpha * 0.24, mix(0.20, 0.56, violet), mix(0.56, 0.30, violet), 1.0);
    emitRibbon(pts, w0, w1, alpha * 1.32, 0.80, 0.95, 1.0);
  }

  function emitPlasmaRing(cx, cy, cz, rad, thick, alpha, r, g, b, segs = 28) {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const wobb = 1.0 + 0.14 * Math.sin(a * 7.0 + timeSec * 22.0);
      pts.push([cx + Math.cos(a) * rad * wobb, cy + Math.sin(a * 3.0 + timeSec * 16.0) * 0.12, cz + Math.sin(a) * rad * wobb]);
    }
    emitRibbon(pts, thick, thick, alpha, r, g, b);
  }

  const palms = [
    { pos: palmL, side: -1 },
    { pos: palmR, side:  1 },
  ];

  const sx = sorcOrigin[0], sy = sorcOrigin[1], sz = sorcOrigin[2];
  const chestW = [sx, sy + 1.48, sz + 0.14];

  // --- ACT I: FLUID IMPERIAL STAIR DESCENT (0.00 -> 0.221) — Restraint; faint turquoise static only near cliff edge ---
  if (finaleProgress < 0.221) {
    const pre = smoothstepJS(0.14, 0.221, finaleProgress);
    if (pre < 0.02) return new Float32Array(0);
    const br = makeLivingBolt(palmL, palmR, 12, 0.06, 12.0, 0.07, 1.2);
    emitForceBolt(br, 0.008, 0.008, intensity * pre * 0.45, 0.25);
    return new Float32Array(verts);
  }

  // --- ACT II: SLOW-BURN 14.5s SOUL HARVEST (0.221 -> 0.597) — Local turquoise palm arcs + tightening energy vortex ---
  // (Main converging 70-sector turquoise-cyan gossamer siphon cones are drawn in dedicated Mode 4 shader!)
  if (finaleProgress < 0.597) {
    const chg = clamp((finaleProgress - 0.221) / 0.376, 0, 1);
    if (chg > 0.14) {
      const kPow = smoothstepJS(0.14, 0.95, chg);
      for (let k = 0; k < 2; k++) {
        const br = makeLivingBolt(palmL, palmR, 14, 0.09 + kPow * 0.08, 15.0, 0.08 + kPow * 0.09, k * 2.4);
        emitForceBolt(br, 0.012 + kPow * 0.018, 0.012 + kPow * 0.018, intensity * kPow * 0.85, 0.22);
      }
      const vortexR = mix(3.4, 1.05, kPow);
      emitPlasmaRing(sx, sy + 0.12, sz, vortexR, 0.04 + kPow * 0.05, intensity * kPow * 0.65, 0.12, 0.78, 0.94, 28);
    }
    return new Float32Array(verts);
  }

  // --- ACT II-D: COMPACT SINGULARITY COMPRESSION & PRIMAL BEAST-ROAR WIND-UP (0.597 -> 0.696) ---
  // Upgrade #4: NO thick polygon floor ring! Compact blazing plasma arcs between palms + 4 razor-sharp fractal grounding
  // bolts cracking onto wet basalt stairs + rising sky whips as he roars!
  if (finaleProgress < 0.696) {
    const prepU = clamp((finaleProgress - 0.597) / 0.099, 0, 1);
    const roarU = smoothstepJS(0.42, 1.0, prepU);
    for (let k = 0; k < 3; k++) {
      const br = makeLivingBolt(palmL, palmR, 14, 0.07 + prepU * 0.06, 20.0 + k * 5.0, 0.09, k * 2.1);
      emitForceBolt(br, 0.012 + prepU * 0.010, 0.012 + prepU * 0.010, intensity * (0.85 + prepU * 0.50), 0.35 + k * 0.25);
    }
    // 4 crisp razor-thin fractal grounding bolts cracking from hands onto the wet basalt stairs!
    const groundPts = [
      [sx - 2.05, sy + 0.04, sz + 0.16, palmL],
      [sx + 2.05, sy + 0.04, sz + 0.16, palmR],
      [sx - 1.55, 0.86, 1.32, palmL],
      [sx + 1.55, 0.86, 1.32, palmR],
    ];
    for (let g = 0; g < groundPts.length; g++) {
      const [gx, gy, gz, srcP] = groundPts[g];
      const gPts = makeLivingBolt(srcP, [gx, gy, gz], 16, 0.16, 14.0, 0.26, g * 2.1 + 0.7);
      emitForceBolt(gPts, 0.015, 0.008, intensity * (0.62 + prepU * 0.45), 0.55);
    }
    if (roarU > 0.02) {
      const preTopY = mix(sy + 3.2, 26.0, roarU * roarU);
      for (const pm of palms) {
        const tip = [
          sx + pm.side * mix(0.6, 2.4, roarU) + Math.sin(timeSec * 11.0 + pm.side) * 0.85,
          preTopY,
          mix(sz, 1.6, roarU * 0.5) + Math.cos(timeSec * 9.0) * 0.75,
        ];
        const whip = makeLivingBolt(pm.pos, tip, 24, 0.38 + roarU * 0.50, 16.0, 0.62, pm.side * 1.4);
        emitForceBolt(whip, 0.018 + roarU * 0.016, 0.012 + roarU * 0.028, intensity * roarU * 1.25, 0.55);
      }
    }
    return new Float32Array(verts);
  }

  // --- ACT IV-A: FINAL CHORD — DELICATE COBALT ASCENSION LIGHTNING WISPS & DYING RIPPLE (0.873 -> 0.960) ---
  if (finaleProgress >= 0.873) {
    const vAge = clamp((finaleProgress - 0.873) / 0.088, 0, 1);
    if (vAge >= 0.99) return new Float32Array(0);
    const fade = Math.pow(1.0 - vAge, 1.35);
    for (let k = 0; k < 3; k++) {
      const a0 = timeSec * 4.5 + k * 2.094;
      const p0 = [sx + Math.cos(a0) * 0.35, sy + 0.6 + vAge * 2.2, sz + Math.sin(a0) * 0.35];
      const p1 = [sx + Math.cos(a0 + 3.0) * 1.6, mix(14.0, 48.0, Math.min(1, vAge * 1.6)), mix(sz, 1.4, vAge)];
      const pts = makeLivingBolt(p0, p1, 22, 0.65 * fade + 0.25, 16.0, 0.75 * fade, k * 2.1);
      emitForceBolt(pts, 0.018 * fade, 0.008 * fade, fade * 1.15, 0.82);
    }
    emitPlasmaRing(sx, sy + 0.14, sz, mix(0.6, 13.5, Math.pow(vAge, 0.65)), 0.08 * fade, fade * 0.72, 0.18, 0.82, 0.96, 32);
    return new Float32Array(verts);
  }

  // --- ACT III: CONTINUOUS UNBROKEN TWIN-PALM DOUBLE-HELIX COSMIC DISCHARGE INTO OUTER SPACE (0.696 -> 0.873) ---
  // Upgrade #4: Two continuous unbroken white-cyan lightning torrents erupt DIRECTLY out of palmL & palmR, smoothly
  // converging into an overhead double-helix all the way to 66m (ZERO mid-air seam/gap!) with cobalt-indigo forks!
  const eruptAge = (finaleProgress - 0.696) / 0.177;
  const climbFrac = clamp(0.32 + ((finaleProgress - 0.696) / 0.028) * 0.68, 0.32, 1.0);
  const beamTopY = mix(sy + 3.6, 66.0, climbFrac);
  const pulse = 0.90 + 0.20 * Math.sin(timeSec * 33.0);
  const power = intensity * pulse * (1.05 + eruptAge * 0.25);

  const braidTop = [sx, beamTopY, mix(sz, 0.8, climbFrac)];

  for (const pm of palms) {
    // Continuous 48-segment palm-to-cosmos double-helix torrent (zero seam at overhead hub!)
    for (let h = 0; h < 2; h++) {
      const targetEnd = [
        braidTop[0] + pm.side * (1.4 + h * 1.1 + Math.sin(timeSec * 2.4 + pm.side) * 1.0),
        beamTopY,
        braidTop[2] + Math.cos(timeSec * 1.9 + h) * 1.4,
      ];
      const segs = 46;
      const pts = [];
      const phaseH = h * Math.PI + (pm.side < 0 ? 0.0 : Math.PI);
      for (let i = 0; i <= segs; i++) {
        const f = i / segs;
        // Pull both palm streams smoothly inward into the braided axis over f=0..0.09 (sy+2m -> sy+5m), then double-helix!
        const braidIn = smoothstepJS(0.0, 0.09, f);
        const helixEnv = smoothstepJS(0.05, 0.16, f) * Math.sin(Math.min(1.0, f * 0.96) * Math.PI);
        const bx = mix(mix(pm.pos[0], sx, braidIn), targetEnd[0], f);
        const by = mix(pm.pos[1], targetEnd[1], f);
        const bz = mix(mix(pm.pos[2], sz, braidIn), targetEnd[2], f);
        const ang = f * (15.0 + h * 5.0) - timeSec * 16.0 + phaseH;
        const hR = (0.48 + h * 0.65) * helixEnv;
        const kinkAmp = (0.14 + 0.85 * helixEnv) * (h === 0 ? 0.82 : 1.15);
        const kink1 = Math.sin(f * 39.0 - timeSec * 29.0 + phaseH) * 0.55 + Math.cos(f * 73.0 + timeSec * 41.0) * 0.45;
        const kink2 = Math.cos(f * 45.0 - timeSec * 31.0 - phaseH) * 0.55 + Math.sin(f * 69.0 - timeSec * 36.0) * 0.45;
        const tipPin = smoothstepJS(0.0, 0.03, f);
        pts.push([
          bx + (Math.cos(ang) * hR + kink1 * kinkAmp + (rng() - 0.5) * kinkAmp * 0.45) * tipPin,
          by,
          bz + (Math.sin(ang) * hR + kink2 * kinkAmp + (rng() - 0.5) * kinkAmp * 0.45) * tipPin,
        ]);
      }
      emitForceBolt(pts, h === 0 ? 0.034 : 0.018, h === 0 ? 0.088 : 0.052, power * (h === 0 ? 1.36 : 0.96), h === 0 ? 0.24 : 0.88);

      for (let i = 7; i < pts.length - 5; i += 6) {
        if (rng() < 0.22) continue;
        const orig = pts[i];
        const fEnd = [
          orig[0] + pm.side * (4.5 + rng() * 13.5) + (rng() - 0.5) * 5.0,
          Math.min(65.0, orig[1] + 2.5 + rng() * 11.0),
          orig[2] + (rng() - 0.5) * 12.0,
        ];
        const fPts = makeLivingBolt(orig, fEnd, 12, 0.36, 9.0, 1.25, i + h * 2.1);
        emitForceBolt(fPts, 0.022, 0.008, power * 0.86, 0.84);
      }
    }

    // 2. Razor-sharp Grounding Discharge Bolts cracking down from wrists/elbows onto wet basalt steps & obsidian spikes!
    const bladeTips = [
      [sx + pm.side * 2.25, sy + 0.04, sz + 0.22],
      [sx + pm.side * 1.65, 0.86, 1.30],
      [sx + pm.side * 3.8, 4.6, -3.4],
    ];
    for (let g = 0; g < bladeTips.length; g++) {
      if (g === 2 && rng() < 0.28) continue;
      const gPts = makeLivingBolt(pm.pos, bladeTips[g], 14, 0.16, 12.0, 0.30, g * 2.3 + pm.side);
      emitForceBolt(gPts, 0.016, 0.008, power * 0.85, g === 2 ? 0.84 : 0.45);
    }
  }

  // 3. 5 ASCENDING ELECTRIC COBALT-CYAN SHOCKWAVE RINGS ROCKETING UP THE COSMIC PILLAR!
  for (let r = 0; r < 5; r++) {
    const cyc = (timeSec * 1.38 + r * 0.20) % 1.0;
    const ry = mix(sy + 3.2, beamTopY - 2.0, cyc);
    const rz = mix(sz, 0.8, cyc);
    const rRad = mix(1.1, 7.6, Math.pow(cyc, 0.85));
    const rAlpha = Math.sin(cyc * Math.PI) * power * 0.72;
    if (rAlpha > 0.04) {
      const colMix = (r % 2 === 0);
      emitPlasmaRing(sx, ry, rz, rRad, mix(0.06, 0.20, cyc), rAlpha, colMix ? 0.30 : 0.38, colMix ? 0.72 : 0.42, 1.0, 26);
    }
  }

  // 4. CATHEDRAL DOME CEILING SPIDERWEB EXPLOSION (10 radial cobalt-cyan plasma rivers across the 64m dome!)
  if (climbFrac > 0.80) {
    const domePow = clamp((climbFrac - 0.80) / 0.20, 0, 1) * power;
    const hub = [0.0, 63.5, 0.8];
    for (let k = 0; k < 10; k++) {
      const ang = (k / 10.0) * Math.PI * 2 + Math.sin(timeSec * 1.4 + k) * 0.18;
      const reach = 28.0 + (k % 3) * 11.5;
      const endY = 42.0 + (k % 2) * 12.0 + Math.cos(timeSec * 4.0 + k) * 4.0;
      const dEnd = [Math.cos(ang) * reach, endY, 4.0 + Math.sin(ang) * reach];
      const dPts = makeLivingBolt(hub, dEnd, 16, 1.1, 8.0, 2.6, k * 1.3);
      emitForceBolt(dPts, 0.085, 0.018, domePow * 0.90, 0.72);
    }
    emitPlasmaRing(0.0, 62.5, 0.8, 15.0 + Math.sin(timeSec * 8.0) * 1.5, 0.38, domePow * 0.58, 0.36, 0.54, 1.0, 30);
  }

  return new Float32Array(verts);
}

// EXEGOL DYAD LIFE-FORCE SIPHON VEILS (Rendered with Mode 4 Shader!):
// Taut converging cones of silky translucent turquoise-cyan gossamer filaments fanning gently out of
// draining cultists across the amphitheater and pinching razor-taut straight into the Sorcerer's fingertips!
function buildExegolSoulSiphonVeils(timeSec, palmL, palmR, sorcOrigin, harvestWave, harvestAmt, camPos, heroCultists = []) {
  if (harvestAmt < 0.02) return new Float32Array(0);
  const verts = [];

  function emitTautVeil(pts, wStart, wEnd, alpha, closeUpBloom = false, tint = [0.18, 0.86, 0.98]) {
    const n = pts.length;
    if (n < 2) return;
    const sides = new Array(n);
    for (let i = 0; i < n; i++) {
      const pPrev = pts[Math.max(0, i - 1)];
      const pNext = pts[Math.min(n - 1, i + 1)];
      const dx = pNext[0] - pPrev[0], dy = pNext[1] - pPrev[1], dz = pNext[2] - pPrev[2];
      const tLen = Math.hypot(dx, dy, dz) || 1e-5;
      const tx = dx / tLen, ty = dy / tLen, tz = dz / tLen;
      const vx0 = camPos[0] - pts[i][0], vy0 = camPos[1] - pts[i][1], vz0 = camPos[2] - pts[i][2];
      const vLen = Math.hypot(vx0, vy0, vz0) || 1e-5;
      const vx = vx0 / vLen, vy = vy0 / vLen, vz = vz0 / vLen;
      // Anti-bowtie stabilizer: when a siphon ribbon flies almost straight at the camera lens, blend smoothly to world-up!
      let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
      let sl = Math.hypot(sx, sy, sz);
      if (sl < 0.22) {
        const ux = -tz, uy = 0.0, uz = tx;
        const ul = Math.hypot(ux, uz) || 1.0;
        const b = clamp((0.22 - sl) / 0.22, 0, 1);
        sx = mix(sx / (sl || 1e-5), ux / ul, b);
        sy = mix(sy / (sl || 1e-5), uy, b);
        sz = mix(sz / (sl || 1e-5), uz / ul, b);
        sl = Math.hypot(sx, sy, sz) || 1e-5;
      }
      sides[i] = [sx / sl, sy / sl, sz / sl];
    }
    for (let i = 0; i < n - 1; i++) {
      const t0 = i / (n - 1), t1 = (i + 1) / (n - 1);
      const p0 = pts[i], p1 = pts[i + 1];
      const prof = (t) => {
        if (closeUpBloom) {
          const bloom = Math.sin(Math.min(1.0, t / 0.065) * Math.PI * 0.5);
          const taper = Math.pow(1.0 - t, 0.75);
          return wEnd + (wStart - wEnd) * (0.22 + 0.78 * bloom) * taper;
        }
        const bloom = Math.sin(Math.min(1.0, t / 0.20) * Math.PI * 0.5);
        const taper = Math.pow(1.0 - t, 0.82);
        return wEnd + (wStart - wEnd) * (0.14 + 0.86 * bloom) * taper;
      };
      const d0 = Math.hypot(camPos[0] - p0[0], camPos[1] - p0[1], camPos[2] - p0[2]);
      const d1 = Math.hypot(camPos[0] - p1[0], camPos[1] - p1[1], camPos[2] - p1[2]);
      const w0 = Math.min(prof(t0), Math.max(0.06, d0 * 0.26));
      const w1 = Math.min(prof(t1), Math.max(0.06, d1 * 0.26));
      const s0 = sides[i], s1 = sides[i + 1];
      const a  = [p0[0] - s0[0] * w0, p0[1] - s0[1] * w0, p0[2] - s0[2] * w0];
      const b0 = [p0[0] + s0[0] * w0, p0[1] + s0[1] * w0, p0[2] + s0[2] * w0];
      const c  = [p1[0] + s1[0] * w1, p1[1] + s1[1] * w1, p1[2] + s1[2] * w1];
      const d  = [p1[0] - s1[0] * w1, p1[1] - s1[1] * w1, p1[2] - s1[2] * w1];
      const quad = [[a, 0, t0], [b0, 1, t0], [c, 1, t1], [a, 0, t0], [c, 1, t1], [d, 0, t1]];
      for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, tint[0], tint[1], tint[2], alpha);
    }
  }

  // Upgrade #2: Organic S-Curved Ectoplasm Rivers (dual-frequency traveling waves instead of rigid laser lines!)
  function makeTautThread(srcPt, dstPt, bowY, spreadX, spreadY, phase) {
    const segs = 16;
    const pts = [];
    const dist = Math.hypot(dstPt[0] - srcPt[0], dstPt[1] - srcPt[1], dstPt[2] - srcPt[2]);
    const waveScale = clamp(dist * 0.052, 0.32, 1.85);
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const fan = Math.pow(1.0 - f, 1.35);
      const env = Math.sin(f * Math.PI);
      const sCurveY = (Math.sin(f * 6.8 - timeSec * 4.4 + phase) * 0.72 + Math.cos(f * 12.2 - timeSec * 6.9 + phase * 1.7) * 0.28) * waveScale * env;
      const sCurveX = (Math.cos(f * 5.6 - timeSec * 3.8 + phase * 1.3) * 0.68 + Math.sin(f * 10.5 - timeSec * 5.8 - phase) * 0.32) * waveScale * 0.78 * env;
      const sCurveZ = Math.sin(f * 7.4 - timeSec * 5.1 + phase * 0.8) * waveScale * 0.45 * env;
      const bx = mix(srcPt[0], dstPt[0], f) + spreadX * fan + sCurveX;
      const by = mix(srcPt[1], dstPt[1], f) + spreadY * fan + bowY * env + sCurveY;
      const bz = mix(srcPt[2], dstPt[2], f) + sCurveZ;
      pts.push([bx, by, bz]);
    }
    return pts;
  }

  // Full 212-degree stadium amphitheater coverage: 5 tiers x 14 sectors = 70 converging soul-siphon clusters
  // so EVERY single wing and tier across all 6,000 cultists visibly drains into the sorcerer's raised palms!
  const tierSpecs = [
    { rIn: 27.2, rOut: 32.1, y0: -1.6, y1:  1.0 },
    { rIn: 35.0, rOut: 40.1, y0:  3.4, y1:  6.0 },
    { rIn: 43.0, rOut: 48.5, y0:  8.8, y1: 11.4 },
    { rIn: 51.4, rOut: 57.3, y0: 14.6, y1: 17.2 },
    { rIn: 60.2, rOut: 66.6, y0: 20.8, y1: 23.4 },
  ];
  const sectorsPerTier = 14;
  const threadOffsets = [
    [-1.65,  0.45],
    [ 1.65,  0.30],
    [ 0.00, -0.55],
  ];
  for (let ti = 0; ti < tierSpecs.length; ti++) {
    const ts = tierSpecs[ti];
    const tierNorm = ti / 4.0;
    for (let si = 0; si < sectorsPerTier; si++) {
      const idx = ti * sectorsPerTier + si;
      const ph = ((idx * 0.6180339887) % 1.0);
      const trigger = 0.14 + tierNorm * 0.34 + ph * 0.20;
      const drainP = clamp((harvestWave - trigger) * 1.18, 0, 1);
      const env = smoothstepJS(0.0, 0.14, drainP) * (1.0 - smoothstepJS(0.72, 0.96, drainP));
      if (env < 0.02) continue;

      const uSect = (si + 0.5 + (ph - 0.5) * 0.42) / sectorsPerTier;
      const ang = mix(-1.78, 1.78, clamp(uSect, 0.01, 0.99));
      const rFrac = 0.20 + 0.65 * (((idx * 0.381966) % 1.0));
      const rad = mix(ts.rIn, ts.rOut, rFrac);
      const yBase = mix(ts.y0, ts.y1, rFrac);
      // Anchored directly inside the cultist's open hood/chest cavity (yBase + 1.52m) so energy pours OUT of the hollow habit!
      const srcPt = [Math.sin(ang) * rad, yBase + 1.52, 4.0 + Math.cos(ang) * rad];
      const dstPt = (ang < 0) ? palmL : palmR;
      const a = env * harvestAmt;

      // 1. Ethereal turquoise gossamer veil erupting tight from inside the hood/chest -> blooming -> pinching taut into his palms!
      const veilPts = makeTautThread(srcPt, dstPt, 1.8 + ph * 1.4, 0, 0, idx * 1.7);
      emitTautVeil(veilPts, 1.85, 0.075, a * 0.46);

      // 2. 3 crisp taut silky cyan soul filaments ripping out of individual cultist hoods in this rank straight into his hands!
      for (let s = 0; s < threadOffsets.length; s++) {
        const fPts = makeTautThread(srcPt, dstPt, 1.5 + ph * 1.3 + s * 0.25, threadOffsets[s][0], threadOffsets[s][1], idx * 2.3 + s * 1.3);
        emitTautVeil(fPts, 0.18, 0.022, a * 0.80);
      }
    }
  }

  // DEDICATED HERO MONK CLOSE-UP DYAD STREAMS: anchored millimeter-exact inside the arched-back open hood/mouth & chest
  // of the 3 foreground hero cultists on Tier 2 so Shot II-B shows luminous Exegol gossamer streams RIPPING OUT OF HIS MOUTH!
  for (let h = 0; h < heroCultists.length; h++) {
    const hc = heroCultists[h];
    const age = harvestWave - hc.drainTrigger;
    const drainProg = clamp(age * 1.18, 0, 1);
    const env = smoothstepJS(0.0, 0.14, drainProg) * (1.0 - smoothstepJS(0.76, 0.98, drainProg));
    if (env < 0.02) continue;
    const fx = Math.sin(hc.yaw), fz = Math.cos(hc.yaw);
    const rx = fz, rz = -fx;
    // Account for torso arching backward (~0.16m along -forward) during soul extraction so streams anchor INSIDE his dark hood!
    const collapseDrop = smoothstepJS(0.74, 1.0, drainProg) * 0.85;
    const mouthPt = [hc.x - fx * 0.08, hc.y + 1.62 * hc.scaleY - collapseDrop, hc.z - fz * 0.08];
    const chestPt = [hc.x - fx * 0.02, hc.y + 1.35 * hc.scaleY - collapseDrop * 0.8, hc.z - fz * 0.02];
    const a = env * harvestAmt;
    // Translucent smoky turquoise cones erupting straight out of his open hood & chest across the close-up frame!
    const funnelPts = makeTautThread(mouthPt, palmR, 0.85 + h * 0.22, 0, 0, 11.3 + h * 3.1);
    emitTautVeil(funnelPts, 0.56, 0.065, a * 0.82, true);
    const chestFunnel = makeTautThread(chestPt, palmR, 0.65 + h * 0.18, 0, 0, 17.7 + h * 2.3);
    emitTautVeil(chestFunnel, 0.42, 0.055, a * 0.58, true);
    // 8 crisp taut Exegol gossamer filaments ripping directly out of his open mouth, brow-shadow & chest!
    const heroOffsets = [
      [ 0.00,  0.00, mouthPt],
      [ 0.03,  0.04, mouthPt],
      [-0.03,  0.04, mouthPt],
      [ 0.04, -0.04, mouthPt],
      [-0.04, -0.03, mouthPt],
      [ 0.00,  0.07, mouthPt],
      [ 0.06,  0.03, chestPt],
      [-0.06, -0.03, chestPt],
    ];
    for (let s = 0; s < heroOffsets.length; s++) {
      const [ox, oy, basePt] = heroOffsets[s];
      const sp = [basePt[0] + rx * ox, basePt[1] + oy, basePt[2] + rz * ox];
      const fPts = makeTautThread(sp, palmR, 0.72 + (s % 3) * 0.22, rx * ox * 1.8, oy * 1.8, 23.0 + h * 5.0 + s * 1.7);
      emitTautVeil(fPts, 0.068, 0.014, a * 1.18, true);
    }
  }
  return new Float32Array(verts);
}

// Upgrade #5 (Act IV-A Final Chord): 6 Spiraling Silky Turquoise-Cobalt Ectoplasm Ribbons ripping straight UPWARD
// out of the Sorcerer's hollow falling hood around his ascending translucent spirit into the cathedral dome!
function buildSorcererAscensionVortex(timeSec, sorcOrigin, ascendAge, camPos) {
  if (ascendAge <= 0.0 || ascendAge >= 1.0) return new Float32Array(0);
  const verts = [];
  const fade = Math.sin(Math.min(1.0, ascendAge / 0.14) * Math.PI * 0.5) * Math.pow(1.0 - ascendAge, 1.15);
  if (fade < 0.02) return new Float32Array(0);
  const [sx, sy, sz] = sorcOrigin;
  const topY = mix(10.0, 48.0, Math.min(1.0, ascendAge * 1.45));
  const segs = 26;
  const ribbonCount = 6;
  for (let r = 0; r < ribbonCount; r++) {
    const ph = (r / ribbonCount) * Math.PI * 2;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const ang = ph + f * 7.8 - timeSec * 5.4;
      const swirlR = (0.14 + Math.sin(Math.min(1.0, f * 2.2) * Math.PI * 0.5) * (0.72 + (r % 2) * 0.45)) * (1.0 + f * 0.55);
      pts.push([sx + Math.cos(ang) * swirlR, mix(sy + 0.55, topY, f), sz + Math.sin(ang) * swirlR]);
    }
    const sides = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const pPrev = pts[Math.max(0, i - 1)];
      const pNext = pts[Math.min(pts.length - 1, i + 1)];
      const dx = pNext[0] - pPrev[0], dy = pNext[1] - pPrev[1], dz = pNext[2] - pPrev[2];
      const vx = camPos[0] - pts[i][0], vy = camPos[1] - pts[i][1], vz = camPos[2] - pts[i][2];
      let ex = dy * vz - dz * vy, ey = dz * vx - dx * vz, ez = dx * vy - dy * vx;
      const el = Math.hypot(ex, ey, ez) || 1e-5;
      sides[i] = [ex / el, ey / el, ez / el];
    }
    const isCobalt = (r % 2 === 1);
    const cr = isCobalt ? 0.24 : 0.18;
    const cg = isCobalt ? 0.58 : 0.88;
    const cb = 1.0;
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = i / (pts.length - 1), t1 = (i + 1) / (pts.length - 1);
      const p0 = pts[i], p1 = pts[i + 1];
      const w0 = (0.24 + Math.sin(t0 * Math.PI) * 0.54) * (0.45 + 0.55 * fade);
      const w1 = (0.24 + Math.sin(t1 * Math.PI) * 0.54) * (0.45 + 0.55 * fade);
      const s0 = sides[i], s1 = sides[i + 1];
      const a  = [p0[0] - s0[0] * w0, p0[1] - s0[1] * w0, p0[2] - s0[2] * w0];
      const b0 = [p0[0] + s0[0] * w0, p0[1] + s0[1] * w0, p0[2] + s0[2] * w0];
      const c  = [p1[0] + s1[0] * w1, p1[1] + s1[1] * w1, p1[2] + s1[2] * w1];
      const d  = [p1[0] - s1[0] * w1, p1[1] - s1[1] * w1, p1[2] - s1[2] * w1];
      const alpha = fade * (isCobalt ? 1.05 : 1.35);
      const quad = [[a, 0, t0], [b0, 1, t0], [c, 1, t1], [a, 0, t0], [c, 1, t1], [d, 0, t1]];
      for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, cr, cg, cb, alpha);
    }
  }
  return new Float32Array(verts);
}

// Upgrade #4: Warm Amber-Gold Hot Stone Impact Sparks bursting where grounding lightning strikes wet basalt stairs!
function buildStoneImpactSparks(camRight, camUp, timeSec, sorcOrigin, intensity) {
  if (intensity < 0.04) return new Float32Array(0);
  const [sx, sy, sz] = sorcOrigin;
  const strikePts = [
    [sx - 2.15, sy + 0.06, sz + 0.18],
    [sx + 2.15, sy + 0.06, sz + 0.18],
    [sx - 1.60, 0.88, 1.32],
    [sx + 1.60, 0.88, 1.32],
  ];
  const verts = [];
  for (let p = 0; p < strikePts.length; p++) {
    const [bx, by, bz] = strikePts[p];
    const fSz = (0.20 + 0.08 * Math.sin(timeSec * 31.0 + p * 2.1)) * intensity;
    const frx = [camRight[0] * fSz, camRight[1] * fSz, camRight[2] * fSz];
    const fux = [camUp[0] * fSz, camUp[1] * fSz, camUp[2] * fSz];
    const fq = [
      [[bx - frx[0] - fux[0], by - frx[1] - fux[1], bz - frx[2] - fux[2]], 0, 0],
      [[bx + frx[0] - fux[0], by + frx[1] - fux[1], bz + frx[2] - fux[2]], 1, 0],
      [[bx + frx[0] + fux[0], by + frx[1] + fux[1], bz + frx[2] + fux[2]], 1, 1],
      [[bx - frx[0] - fux[0], by - frx[1] - fux[1], bz - frx[2] - fux[2]], 0, 0],
      [[bx + frx[0] + fux[0], by + frx[1] + fux[1], bz + frx[2] + fux[2]], 1, 1],
      [[bx - frx[0] + fux[0], by - frx[1] + fux[1], bz - frx[2] + fux[2]], 0, 1],
    ];
    for (const [pt, u, v] of fq) verts.push(pt[0], pt[1], pt[2], u, v, 1.0, 0.82, 0.48, intensity * 1.15);

    for (let k = 0; k < 10; k++) {
      const id = p * 17 + k;
      const life = ((timeSec * (1.8 + (k % 3) * 0.45) + id * 0.37) % 1.0);
      const ang = id * 2.39996;
      const spd = 0.65 + (k % 4) * 0.35;
      const px = bx + Math.cos(ang) * spd * life;
      const py = by + (0.95 + (k % 3) * 0.35) * life - 1.35 * life * life;
      const pz = bz + Math.sin(ang) * spd * life;
      if (py < by - 0.05) continue;
      const szS = (0.045 + (k % 3) * 0.018) * (1.0 - life * 0.7);
      const rx = [camRight[0] * szS, camRight[1] * szS, camRight[2] * szS];
      const ux = [camUp[0] * szS, camUp[1] * szS, camUp[2] * szS];
      const a = (1.0 - life) * intensity * 1.35;
      const q = [
        [[px - rx[0] - ux[0], py - rx[1] - ux[1], pz - rx[2] - ux[2]], 0, 0],
        [[px + rx[0] - ux[0], py + rx[1] - ux[1], pz + rx[2] - ux[2]], 1, 0],
        [[px + rx[0] + ux[0], py + rx[1] + ux[1], pz + rx[2] + ux[2]], 1, 1],
        [[px - rx[0] - ux[0], py - rx[1] - ux[1], pz - rx[2] - ux[2]], 0, 0],
        [[px + rx[0] + ux[0], py + rx[1] + ux[1], pz + rx[2] + ux[2]], 1, 1],
        [[px - rx[0] + ux[0], py - rx[1] + ux[1], pz - rx[2] + ux[2]], 0, 1],
      ];
      for (const [pt, u, v] of q) verts.push(pt[0], pt[1], pt[2], u, v, 1.0, 0.56, 0.16, a);
    }
  }
  return new Float32Array(verts);
}

function buildWaveRing(radius, y, halfWidth, alpha, r, g, b, segs = 56) {
  const verts = [];
  const r0 = Math.max(0.5, radius - halfWidth);
  const r1 = radius + halfWidth;
  for (let i = 0; i < segs; i++) {
    const a0 = -Math.PI * 0.62 + (i / segs) * Math.PI * 1.24;
    const a1 = -Math.PI * 0.62 + ((i + 1) / segs) * Math.PI * 1.24;
    const p00 = [Math.sin(a0) * r0, y, 4.0 + Math.cos(a0) * r0];
    const p01 = [Math.sin(a0) * r1, y, 4.0 + Math.cos(a0) * r1];
    const p11 = [Math.sin(a1) * r1, y, 4.0 + Math.cos(a1) * r1];
    const p10 = [Math.sin(a1) * r0, y, 4.0 + Math.cos(a1) * r0];
    const quad = [[p00, 0, 0], [p01, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p10, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, alpha);
  }
  return new Float32Array(verts);
}

// Volumetric cathedral god-ray light shafts pouring down from the 65m ceiling rift!
function buildCathedralGodRays(camRight, t, lightning, crowdLevel) {
  const shafts = [
    { top: [-6.0, 62.0, -5.0], bot: [-11.0, -6.0,  2.0], wTop: 7.5, wBot: 16.0, a: 0.10 },
    { top: [ 0.0, 65.0, -3.5], bot: [  0.0, -4.0,  0.5], wTop: 9.0, wBot: 19.0, a: 0.13 },
    { top: [ 7.0, 62.0, -4.0], bot: [ 13.0, -6.0,  3.5], wTop: 7.5, wBot: 16.0, a: 0.10 },
    { top: [-12.0, 60.0, 18.0], bot: [-22.0, 2.0, 32.0], wTop: 11.0, wBot: 26.0, a: 0.085 },
    { top: [ 12.0, 60.0, 18.0], bot: [ 22.0, 2.0, 32.0], wTop: 11.0, wBot: 26.0, a: 0.085 },
  ];
  const verts = [];
  const boost = 1.0 + lightning * 1.65 + crowdLevel * 0.45;
  for (let i = 0; i < shafts.length; i++) {
    const s = shafts[i];
    const sway = Math.sin(t * 0.22 + i * 1.4) * 1.4;
    const rxT = [camRight[0] * s.wTop, camRight[1] * s.wTop, camRight[2] * s.wTop];
    const rxB = [camRight[0] * s.wBot, camRight[1] * s.wBot, camRight[2] * s.wBot];
    const p00 = [s.bot[0] + sway - rxB[0], s.bot[1] - rxB[1], s.bot[2] - rxB[2]];
    const p10 = [s.bot[0] + sway + rxB[0], s.bot[1] + rxB[1], s.bot[2] + rxB[2]];
    const p11 = [s.top[0] + rxT[0], s.top[1] + rxT[1], s.top[2] + rxT[2]];
    const p01 = [s.top[0] - rxT[0], s.top[1] - rxT[1], s.top[2] - rxT[2]];
    const r = 0.09 * boost, g = 0.28 * boost, b = 0.44 * boost, a = s.a;
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  }
  return new Float32Array(verts);
}

function buildMistBillboards(camRight, camUp, t, lightning, crowdLevel, harvestAmt = 0, sorcOrigin = [0, 0.28, 2.68]) {
  const plumes = [
    // Luminous backlit haze behind the sorcerer & wrapping the curved obsidian throne spikes (chasm floor is now true 3D raymarched volumetric fog!)
    { pos: [-2.2,  3.4, -2.8], sz:  5.6, a: 0.28, teal: 0.0 },
    { pos: [ 2.4,  3.6, -2.9], sz:  5.8, a: 0.26, teal: 0.0 },
    { pos: [ 0.0,  4.0, -4.4], sz:  7.8, a: 0.32, teal: 0.0 },
    { pos: [-4.5,  5.4, -6.2], sz: 12.0, a: 0.26, teal: 0.0 },
    { pos: [ 4.8,  5.8, -6.5], sz: 12.5, a: 0.24, teal: 0.0 },
    { pos: [ 0.0,  7.6, -8.5], sz: 16.5, a: 0.28, teal: 0.0 },
    // High upper-stadium atmospheric veil
    { pos: [-26.0,12.0, 36.0], sz: 28.0, a: 0.14, teal: 0.5 },
    { pos: [ 26.0,13.0, 36.0], sz: 28.0, a: 0.14, teal: 0.5 },
    { pos: [  0.0,22.0, 52.0], sz: 36.0, a: 0.14, teal: 0.5 },
  ];
  // Exegol volumetric turquoise-cyan mist blooms wrapping the Sorcerer & chasm during Soul Harvest (matching reference!)
  if (harvestAmt > 0.03) {
    const sx = sorcOrigin[0], sy = sorcOrigin[1], sz = sorcOrigin[2];
    plumes.push(
      { pos: [sx - 1.8, sy + 1.6, sz + 1.8], sz:  4.6, a: 0.44 * harvestAmt, teal: 1.0 },
      { pos: [sx + 1.9, sy + 1.8, sz + 1.6], sz:  4.8, a: 0.42 * harvestAmt, teal: 1.0 },
      { pos: [sx,       sy + 2.2, sz + 3.2], sz:  6.4, a: 0.38 * harvestAmt, teal: 1.0 },
      { pos: [sx - 9.0, sy + 4.5, sz + 14.0], sz: 14.0, a: 0.30 * harvestAmt, teal: 1.0 },
      { pos: [sx + 9.0, sy + 4.5, sz + 14.0], sz: 14.0, a: 0.30 * harvestAmt, teal: 1.0 },
      { pos: [sx,       sy + 6.5, sz + 24.0], sz: 18.0, a: 0.28 * harvestAmt, teal: 1.0 }
    );
  }
  const verts = [];
  const boost = 1.0 + lightning * 1.50 + crowdLevel * 0.45 + harvestAmt * 0.85;
  for (let i = 0; i < plumes.length; i++) {
    const p = plumes[i];
    const driftScale = p.sz < 8.0 ? 0.9 : 2.2;
    const driftX = Math.sin(t * 0.20 + i * 1.7) * driftScale;
    const driftY = Math.cos(t * 0.14 + i * 2.1) * (driftScale * 0.35);
    const cx = p.pos[0] + driftX, cy = p.pos[1] + driftY, cz = p.pos[2];
    const rx = camRight[0] * p.sz, ry = camRight[1] * p.sz, rz = camRight[2] * p.sz;
    const ux = camUp[0] * p.sz * 0.65, uy = camUp[1] * p.sz * 0.65, uz = camUp[2] * p.sz * 0.65;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const tMix = p.teal * harvestAmt;
    const r = mix(0.065 * boost, 0.055 * (1.2 + harvestAmt * 0.8), tMix);
    const g = mix(0.225 * boost, 0.560 * (1.1 + harvestAmt * 0.8), tMix);
    const b = mix(0.345 * boost, 0.680 * (1.1 + harvestAmt * 0.8), tMix);
    const a = p.a;
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  }
  return new Float32Array(verts);
}

function buildAshMotes(camRight, camUp, t, sorcLevel, crowdLevel, count = 110, finalePower = 0, sparkZ = -0.5, harvestAmt = 0, vaporBurst = 0) {
  const verts = [];
  const total = (finalePower > 0.05 || harvestAmt > 0.04 || vaporBurst > 0.02) ? Math.max(count, 320) : count;
  for (let i = 0; i < total; i++) {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const f1 = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 78.233 + 1.4) * 43758.5453;
    const f2 = h2 - Math.floor(h2);
    const h3 = Math.sin(i * 39.123 + 3.1) * 43758.5453;
    const f3 = h3 - Math.floor(h3);

    const isExtra = (i >= count);
    let cx, cy, cz, sz, rCol, gCol, bCol, a;
    if (isExtra && vaporBurst > 0.02) {
      // Ascending blinding spirit-sparks rising into the starry heavens right where the sorcerer just vaporized!
      const vp = 1.0 - vaporBurst;
      const ang = f1 * Math.PI * 2 + vp * (2.5 + f3 * 3.0);
      const rad = mix(0.25, 7.5 + f2 * 7.5, Math.pow(vp, 0.65));
      cx = Math.cos(ang) * rad;
      cy = mix(0.6 + f3 * 1.8, 36.0 + f2 * 24.0, Math.pow(vp, 0.72));
      cz = sparkZ + Math.sin(ang) * rad;
      sz = (0.10 + (i % 4) * 0.055) * vaporBurst;
      rCol = 0.72; gCol = 0.94; bCol = 1.0;
      a = vaporBurst * 1.15;
    } else if (isExtra && harvestAmt > 0.04) {
      // 210 luminous soul-wisps bursting straight OUT of the open hoods of dark-robed cultists & streaming into his hands!
      const prog = (f2 + t * (0.48 + f3 * 0.34)) % 1.0;
      const ease = Math.pow(prog, 1.55);
      const tierR = mix(27.5, 63.0, f3);
      const tierY = mix(-0.2, 22.8, f3) + 1.55;
      const ang = mix(-1.76, 1.76, f1);
      const sx0 = Math.sin(ang) * tierR;
      const sz0 = 4.0 + Math.cos(ang) * tierR;
      // Sharp initial upward burst out of the open hood cavity, then smooth pull straight across chasm into his outstretched palms!
      const hoodBurstY = Math.sin(Math.min(1.0, prog * 2.6) * Math.PI * 0.5) * (1.0 - prog) * (4.2 + f2 * 3.5);
      cx = mix(sx0, 0.0, ease) + Math.sin(prog * 9.0 + f1 * 6.28) * (1.0 - prog) * 1.2;
      cy = mix(tierY, 1.95, ease) + hoodBurstY;
      cz = mix(sz0, sparkZ + 0.35, ease);
      sz = (0.16 + (i % 4) * 0.075) * (0.55 + 0.75 * Math.sin(prog * Math.PI));
      rCol = mix(0.38, 0.80, f1); gCol = mix(0.88, 0.97, f2); bCol = 1.0;
      a = Math.sin(prog * Math.PI) * harvestAmt * 1.20;
    } else if (isExtra && finalePower > 0.05) {
      // Swirling electric blue-violet plasma embers rocketing skyward around the cosmic pillar during Act III!
      const spFrac = (f2 + t * (0.42 + f3 * 0.35)) % 1.0;
      const rad = mix(1.0, 10.2, Math.pow(spFrac, 0.65)) * (0.45 + f1 * 0.9);
      const ang = f1 * Math.PI * 2 + t * (1.8 + f3 * 1.4) + spFrac * 5.0;
      cx = Math.cos(ang) * rad;
      cy = mix(0.6, 56.0, spFrac);
      cz = mix(sparkZ, 0.8, spFrac * 0.7) + Math.sin(ang) * rad;
      sz = (0.09 + (i % 4) * 0.045) * (0.6 + 0.6 * Math.sin(spFrac * Math.PI));
      rCol = 0.56; gCol = 0.88; bCol = 1.0;
      a = Math.sin(spFrac * Math.PI) * finalePower * 0.95;
    } else {
      cx = (f1 - 0.5) * 44.0 + Math.sin(t * 0.35 + i) * 1.1;
      cy = ((f2 * 24.0 + t * (0.42 + crowdLevel * 0.9 + finalePower * 3.2)) % 24.0) - 2.0;
      cz = -8.0 + f3 * 46.0;
      sz = 0.075 + (i % 4) * 0.03;
      rCol = 0.45; gCol = 0.84; bCol = 1.0;
      a = 0.24 + sorcLevel * 0.34 + crowdLevel * 0.36 + finalePower * 0.35;
    }
    const rx = camRight[0] * sz, ry = camRight[1] * sz, rz = camRight[2] * sz;
    const ux = camUp[0] * sz, uy = camUp[1] * sz, uz = camUp[2] * sz;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, rCol, gCol, bCol, a);
  }
  return new Float32Array(verts);
}

// Cinematic camera presets framed for the 70m Gothic Cathedral Cavern!
const CAMERA_PRESETS = {
  // Grand dramatic opening establishing shot: full obsidian fan-spire crown, swirling chasm vortex & monumental hooded silhouette!
  opening:  { yaw: 0.34,  pitch: 0.05,  dist: 12.6, target: [0.0, 3.35, -0.55] },
  // Theatrical monastic hero shot framing the full sorcerer + obsidian blade crown (never cramped on mesh seams!)
  throne:   { yaw: 0.24,  pitch: -0.06, dist: 7.8,  target: [0.0, 3.05, -0.45] },
  // Over-the-shoulder abyssal view looking past the sorcerer's hooded silhouette across the 6,000-cultist cathedral amphitheater
  overlook: { yaw: 3.04,  pitch: 0.12,  dist: 14.5, target: [0.0, 7.2,  14.0] },
  // Grand 50m Stone Cathedral Cavern establishing shot tilted UP to frame the parted stone dome & starry night sky!
  wide:     { yaw: 0.14,  pitch: -0.36, dist: 23.0, target: [0.0, 21.5, 0.0] },
  // Sweeping three-quarter cathedral shot balancing monastic habit, obsidian blades & swirling chasm depth
  ritual:   { yaw: -0.38, pitch: 0.03,  dist: 10.6, target: [0.0, 3.20, -0.50] },
  // Epic low-angle upward Grand Finale shot framing BOTH the sorcerer's raised hands AND the lightning erupting into the dome!
  finale:   { yaw: 0.08,  pitch: -0.18, dist: 9.2,  target: [0.0, 3.55, -0.45] },
};

export function createCitadelRenderer(canvas, { onAmbientBolt = null } = {}) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is required for Citadel Choir.");

  const bgProg = createProgram(gl, BG_VS, BG_FS);
  const shadowProg = createProgram(gl, SHADOW_VS, SHADOW_FS);
  const sceneProg = createProgram(gl, SCENE_VS, SCENE_FS);
  const fxProg = createProgram(gl, FX_VS, FX_FS);
  const volFogProg = createProgram(gl, BG_VS, VOLFOG_FS);
  const postProg = createProgram(gl, BG_VS, POST_FS);

  // Cache EVERY uniform location once at init -> ZERO per-frame driver string-hash lookups!
  const getLocs = (prog, names) => {
    const out = {};
    for (const nm of names) out[nm] = gl.getUniformLocation(prog, nm);
    return out;
  };
  const U = {
    bg: getLocs(bgProg, ["uTime", "uLightning", "uCrowd", "uSorc", "uCamFwd", "uCamRight", "uCamUp", "uAspect", "uTanHalfFov"]),
    shadow: getLocs(shadowProg, ["uLightViewProj", "uTime", "uClothEnergy", "uModel", "uUseGpuWave", "uMorphWeight"]),
    scene: getLocs(sceneProg, [
      "uViewProj", "uLightViewProj", "uCamPos", "uKeyDir", "uBoltPos", "uTime", "uLightning",
      "uSorcLevel", "uCrowdLevel", "uWaveRadius", "uWaveStrength", "uCrowdRatio", "uClothEnergy",
      "uRitualState", "uHarvestState", "uEnergyLight", "uGhostAscend",
      "uShadowMap", "uBasaltAlbAO", "uBasaltNormRough",
      "uModel", "uInstanced", "uUseGpuWave", "uMorphWeight",
    ]),
    fx: getLocs(fxProg, ["uViewProj", "uTime", "uMode", "uCamPos"]),
    volFog: getLocs(volFogProg, [
      "uDepth", "uTime", "uLightning", "uCrowd", "uSorc", "uWaveRadius", "uWaveStrength",
      "uCamPos", "uCamFwd", "uCamRight", "uCamUp", "uAspect", "uTanHalfFov",
    ]),
    post: getLocs(postProg, ["uScene", "uVolFog", "uTexel", "uTime", "uLightning", "uCrowd", "uFinaleSurge"]),
  };

  // Load Nano Banana 3 Seamless 512x512 Volcanic Basalt PBR Maps (Albedo+AO & Scharr Normal+WetRoughness+Height)
  const anisoExt = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
  const maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4) : 1;
  function createPbrTexture(url, fallbackRgba) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(fallbackRgba));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (anisoExt && maxAniso > 1) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    };
    img.src = new URL(url, import.meta.url).href;
    return tex;
  }
  const basaltAlbTex = createPbrTexture("./textures/basalt_albedo_ao.webp", [44, 48, 54, 240]);
  const basaltNrTex  = createPbrTexture("./textures/basalt_normal_rough.webp", [128, 128, 140, 180]);

  // Real-Time World-Space Verlet Cloth Physics Engine (trailing cape, twin wizard sleeves & front split drapes!)
  const clothSim = createSorcererClothSim(gl);

  // 1024x1024 Hardware PCF Depth Shadow Map FBO (high-res focus on sorcerer, hood, cloth & obsidian throne dais!)
  const SHADOW_SIZE = 1024;
  const shadowFbo = gl.createFramebuffer();
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // Key shadow-casting skylight direction from overhead-front-left cathedral rift -> casts real hood shadow onto brow!
  const KEY_DIR_RAW = [-0.30, 0.86, 0.41];
  const kLen = Math.hypot(...KEY_DIR_RAW);
  const KEY_DIR = [KEY_DIR_RAW[0] / kLen, KEY_DIR_RAW[1] / kLen, KEY_DIR_RAW[2] / kLen];
  const shadowLightPos = [KEY_DIR[0] * 20.0, 2.5 + KEY_DIR[1] * 20.0, -1.0 + KEY_DIR[2] * 20.0];
  const lightView = mat4LookAt(shadowLightPos, [0.0, 2.5, -1.0], [0, 1, 0]);
  const lightProj = mat4Ortho(-10.5, 10.5, -6.5, 12.5, 2.0, 44.0);
  const lightViewProj = mat4Mul(lightProj, lightView);

  // Live camera pose exported to 3D HRTF Spatial Audio every frame!
  const liveCameraPose = {
    pos: [0, 2.8, 4.0],
    fwd: [0, 0, -1],
    up:  [0, 1, 0],
  };

  const emptyVao = gl.createVertexArray();

  const fxVao = gl.createVertexArray();
  const fxVbo = gl.createBuffer();
  let fxVboCapacityBytes = 1024 * 1024; // Preallocated 1MB STREAM_DRAW GPU buffer -> ZERO per-frame bufferData reallocations!
  gl.bindVertexArray(fxVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, fxVbo);
  gl.bufferData(gl.ARRAY_BUFFER, fxVboCapacityBytes, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 36, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 36, 20);
  gl.bindVertexArray(null);

  // Live GPU/CPU performance telemetry (for live profiling & benchmarking!)
  const perfStats = { drawCalls: 0, triangles: 0, fxBytesUploaded: 0, nearCultists: 0, farCultists: 0 };

  let fbo = null, fboTex = null, fboDepthTex = null, fogFbo = null, fogTex = null, fboW = 0, fboH = 0, fogW = 0, fogH = 0;
  function ensureFbo(w, h) {
    if (fbo && fboW === w && fboH === h) return;
    if (fbo) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(fboTex);
      gl.deleteTexture(fboDepthTex);
      gl.deleteFramebuffer(fogFbo);
      gl.deleteTexture(fogTex);
    }
    fboW = Math.max(1, w);
    fboH = Math.max(1, h);
    fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);

    fboTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fboW, fboH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);

    // Sampleable 24-bit hardware depth texture for exact 3D depth-aware raymarched volumetric chasm fog!
    fboDepthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, fboDepthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, fboW, fboH, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, fboDepthTex, 0);

    // Half-resolution Volumetric Chasm Fog FBO (4x fewer pixels + hardware bilinear smoothing -> locked 60 FPS!)
    fogW = Math.max(1, fboW >> 1);
    fogH = Math.max(1, fboH >> 1);
    fogFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fogFbo);
    fogTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, fogTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fogW, fogH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fogTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  let gpuMeshes = null;
  let cultistNearCount = 0;
  let cultistFarCount = 0;
  let heroCultists = [];
  let cultistNearBuf0 = null, cultistNearBuf1 = null;
  let cultistFarBuf0 = null, cultistFarBuf1 = null;
  let ready = false;

  const loadPromise = loadCitadelMeshes().then((meshes) => {
    const farLodMesh = buildFarCultistLodMesh();
    gpuMeshes = {
      throne:      uploadMesh(gl, meshes.throne_spire),
      sorcBody:    uploadMesh(gl, meshes.sorcerer_body),
      sorcBoot:    uploadMesh(gl, meshes.sorcerer_boot),
      sorcShin:    uploadMesh(gl, meshes.sorcerer_shin),
      sorcHead:    uploadMesh(gl, meshes.sorcerer_head),
      sorcUpper:   uploadMesh(gl, meshes.sorcerer_upper),
      sorcForearm: uploadMesh(gl, meshes.sorcerer_forearm),
      sorcHandL:   uploadMesh(gl, meshes.sorcerer_hand_l),
      sorcHandR:   uploadMesh(gl, meshes.sorcerer_hand_r),
      stadium:     uploadMesh(gl, meshes.stadium_arena),
      cultistNear: uploadMesh(gl, meshes.cultist_lod),
      cultistFar:  uploadMesh(gl, farLodMesh),
    };

    const instData = buildCultistInstances(6000);
    cultistNearCount = instData.nearCount;
    cultistFarCount = instData.farCount;
    perfStats.nearCultists = cultistNearCount;
    perfStats.farCultists = cultistFarCount;
    heroCultists = instData.heroCultists || [];

    const bindInstPair = (vao, d0, d1) => {
      gl.bindVertexArray(vao);
      const b0 = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b0);
      gl.bufferData(gl.ARRAY_BUFFER, d0, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(4, 1);

      const b1 = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b1);
      gl.bufferData(gl.ARRAY_BUFFER, d1, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(5, 1);
      gl.bindVertexArray(null);
      return [b0, b1];
    };
    [cultistNearBuf0, cultistNearBuf1] = bindInstPair(gpuMeshes.cultistNear.vao, instData.nearInst0, instData.nearInst1);
    [cultistFarBuf0,  cultistFarBuf1]  = bindInstPair(gpuMeshes.cultistFar.vao,  instData.farInst0,  instData.farInst1);
    ready = true;
  });

  let cameraMode = "director";
  let lastCutTag = "idle";
  const cam = {
    yaw: CAMERA_PRESETS.opening.yaw,
    pitch: CAMERA_PRESETS.opening.pitch,
    dist: CAMERA_PRESETS.opening.dist,
    target: [...CAMERA_PRESETS.opening.target],
    userYawOffset: 0,
    userPitchOffset: 0,
    userDistMult: 1.0,
  };
  const freeCam = {
    pos: [0.0, 3.0, 5.2],
    vel: [0.0, 0.0, 0.0],
    yaw: Math.PI,
    pitch: -0.05,
    scrollVel: 0.0,
  };

  const BOLT_TARGETS = [
    [-22.0, 18.0, -14.0], // Distant left cathedral rift spire
    [ 22.0, 18.0, -14.0], // Distant right cathedral rift spire
    [-16.0, 14.0,  -8.0], // Far left chasm crag
    [ 16.0, 14.0,  -8.0], // Far right chasm crag
    [  0.0, 15.2,  -5.4], // Obsidian monolith peak behind throne
  ];
  let nextAmbientBolt = 9.5;
  let manualBoltTime = -10;
  let manualBoltSeed = 101;
  let activeBoltPos = [0.0, 15.2, -5.4];
  let prevTelLightning = 0;
  let armRaiseSmooth = 0;
  let sorcSmooth = 0;
  let crowdSmooth = 0;
  let jawOpenSmooth = 0;
  let headEmphSmooth = 0;
  // Zealot / Fanatic Preacher gaze & torso state machine (periodically snaps left/right surveying the 10,000 cultists!)
  let zealotHeadYaw = 0;
  let zealotBodyYaw = 0;
  let zealotTargetYaw = 0;
  let zealotTargetPitch = -0.10;
  let zealotHeadPitch = -0.10;
  let zealotNextSwitch = 1.6;
  let zealotStepIdx = 0;
  let cultistBowSmooth = 0;
  let cultistChantSmooth = 0;
  let cultistSwellSmooth = 0;
  let prevLightning = 0;
  // Euphoria-style second-order spring-damper physics states for spine, stance, head & 2-bone IK hand targets!
  const rigSprings = {
    bodyX: makeSpring(0), bodyY: makeSpring(1.14), bodyZ: makeSpring(-0.45),
    pelvisBounce: makeSpring(0),
    bodyYaw: makeSpring(0), bodyPitch: makeSpring(0.04), bodyRoll: makeSpring(0),
    headYaw: makeSpring(0), headPitch: makeSpring(-0.10), headRoll: makeSpring(0),
    lHandX: makeSpring(-0.34), lHandY: makeSpring(1.06), lHandZ: makeSpring(0.24),
    rHandX: makeSpring( 0.34), rHandY: makeSpring(1.02), rHandZ: makeSpring(0.22),
    lWristPitch: makeSpring(-0.12), lWristRoll: makeSpring(-1.25),
    rWristPitch: makeSpring(-0.12), rWristRoll: makeSpring( 1.25),
  };

  // World-locked planted-foot turn-in-place & stepping controller (ZERO floor skating: boots stay bolted to y=1.14 until stepping!)
  function wrapAng(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  function idealFootPose(side, headingYaw, cx = 0.0, cz = -0.45, halfStance = 0.145) {
    const lx = side * halfStance * 1.06;
    const lz = 0.052 * 1.06;
    const cy = Math.cos(headingYaw), sy = Math.sin(headingYaw);
    return {
      x: cx + lx * cy + lz * sy,
      z: cz - lx * sy + lz * cy,
      yaw: headingYaw + side * 0.14,
    };
  }
  const initFootL = idealFootPose(-1, 0, 0.0, -0.45);
  const initFootR = idealFootPose( 1, 0, 0.0, -0.45);
  const sorcFeet = [
    { side: -1, x: initFootL.x, z: initFootL.z, worldY: 1.14, yaw: initFootL.yaw, liftY: 0, pitch: 0, stepping: false, startTime: 0, dur: 0.38, fromX: initFootL.x, fromZ: initFootL.z, fromY: 1.14, fromYaw: initFootL.yaw, toX: initFootL.x, toZ: initFootL.z, toY: 1.14, toYaw: initFootL.yaw },
    { side:  1, x: initFootR.x, z: initFootR.z, worldY: 1.14, yaw: initFootR.yaw, liftY: 0, pitch: 0, stepping: false, startTime: 0, dur: 0.38, fromX: initFootR.x, fromZ: initFootR.z, fromY: 1.14, fromYaw: initFootR.yaw, toX: initFootR.x, toZ: initFootR.z, toY: 1.14, toYaw: initFootR.yaw },
  ];
  // Exact 7-step biomechanical biped stair descent plan down all 4 obsidian risers (Steps 4 -> 3 -> 2 -> 1 cliff edge)!
  const STAIR_DESCENT_STEPS = [
    { side:  1, u0: 0.000, u1: 0.142, toX:  0.165, toY: 1.14, toZ:  0.16, toYaw:  0.12 },
    { side: -1, u0: 0.142, u1: 0.285, toX: -0.165, toY: 1.14, toZ:  0.74, toYaw: -0.12 },
    { side:  1, u0: 0.285, u1: 0.440, toX:  0.175, toY: 0.84, toZ:  1.26, toYaw:  0.13 },
    { side: -1, u0: 0.440, u1: 0.595, toX: -0.180, toY: 0.56, toZ:  1.86, toYaw: -0.13 },
    { side:  1, u0: 0.595, u1: 0.750, toX:  0.200, toY: 0.28, toZ:  2.46, toYaw:  0.15 },
    { side: -1, u0: 0.750, u1: 0.885, toX: -0.220, toY: 0.28, toZ:  2.68, toYaw: -0.16 },
    { side:  1, u0: 0.885, u1: 1.000, toX:  0.220, toY: 0.28, toZ:  2.68, toYaw:  0.16 },
  ];

  // Regal, Gliding Imperial Stair Descent Evaluator (Palpatine / Darth Vader gravitas!):
  // Smooth continuous forward & downward COM glide (ZERO waddling duck-roll, ZERO jogging arm-swing, ZERO stop-lunge-stop!),
  // rock-steady level shoulders & chin-up imperial poise as feet stride gracefully underneath the flowing black wool robe!
  function evaluateStairDescentPose(uNorm) {
    const fL = { x: -0.155, y: 1.14, z: -0.45, yaw: -0.14, pitch: 0 };
    const fR = { x:  0.155, y: 1.14, z: -0.45, yaw:  0.14, pitch: 0 };
    // Smooth continuous regal forward progression (ease-in at start, gentle deceleration into cliff-edge halt!)
    const uSmooth = uNorm * uNorm * (3.0 - 2.0 * uNorm);
    const uGlide = mix(uNorm, uSmooth, 0.45);
    const comZ = mix(-0.45, 2.68, uGlide);
    // Smooth continuous sloped stair-glide height matching all 4 obsidian risers (zero abrupt stair-drop jerks!)
    let comY;
    if (comZ <= 0.72) comY = 1.14;
    else if (comZ <= 2.48) {
      const s = clamp((comZ - 0.72) / (2.48 - 0.72), 0, 1);
      comY = mix(1.14, 0.28, s * s * (3.0 - 2.0 * s));
    } else {
      comY = 0.28;
    }

    let comX = 0.0;
    let stepYaw = 0.0;
    let stepRoll = 0.0;
    let stepPitch = 0.018;
    let armSwing = 0.0;
    let bounceGoal = 0.0;

    for (let i = 0; i < STAIR_DESCENT_STEPS.length; i++) {
      const st = STAIR_DESCENT_STEPS[i];
      const moving = st.side < 0 ? fL : fR;
      const stance = st.side < 0 ? fR : fL;
      if (uNorm >= st.u1) {
        moving.x = st.toX; moving.y = st.toY; moving.z = st.toZ; moving.yaw = st.toYaw; moving.pitch = 0;
        continue;
      }
      if (uNorm >= st.u0) {
        const lt = clamp((uNorm - st.u0) / Math.max(1e-4, st.u1 - st.u0), 0, 1);
        const fromX = moving.x, fromY = moving.y, fromZ = moving.z, fromYaw = moving.yaw;
        const dropH = Math.max(0, fromY - st.toY);
        const su = lt * lt * (3.0 - 2.0 * lt);
        const arc = Math.sin(Math.PI * lt);
        moving.x = mix(fromX, st.toX, su);
        moving.z = mix(fromZ, st.toZ, su);
        moving.yaw = mix(fromYaw, st.toYaw, su);
        const yDesc = mix(fromY, st.toY, smoothstepJS(0.18, 0.94, lt));
        moving.y = yDesc + arc * (0.062 + dropH * 0.08);
        moving.pitch = arc * 0.14 - clamp(dropH * 0.55, 0, 0.16) * Math.sin(Math.PI * clamp((lt - 0.15) / 0.85, 0, 1));

        // Imperceptible, dignified imperial weight breath (NO side-to-side duck waddle, NO heavy bobbing!)
        comX = stance.x * 0.14 * arc;
        stepRoll = -st.side * 0.016 * arc;
        stepYaw = -st.side * 0.032 * arc;
        stepPitch = 0.016 + dropH * 0.055 * arc;
        armSwing = st.side * 0.35 * arc;
        bounceGoal = -0.010 * Math.exp(-Math.pow((lt - 0.88) / 0.14, 2));
        break;
      }
    }
    return { fL, fR, comX, comY, comZ, stepYaw, stepRoll, stepPitch, armSwing, bounceGoal };
  }

  let lastSteppedSide = 0;
  let nextFootStepTime = 0;
  let walkPosZ = -0.45;
  let prevVaporized = false;

  function setCameraMode(mode) {
    if (mode === "freeform" && cameraMode !== "freeform") {
      // Seamless handoff from current camera pose — ZERO jump when entering Free Fly!
      freeCam.pos[0] = liveCameraPose.pos[0];
      freeCam.pos[1] = liveCameraPose.pos[1];
      freeCam.pos[2] = liveCameraPose.pos[2];
      freeCam.yaw = Math.atan2(liveCameraPose.fwd[0], liveCameraPose.fwd[2]);
      freeCam.pitch = clamp(Math.asin(clamp(liveCameraPose.fwd[1], -0.99, 0.99)), -1.44, 1.44);
      freeCam.vel[0] = freeCam.vel[1] = freeCam.vel[2] = 0;
      freeCam.scrollVel = 0;
    } else if (mode === "freeform" && cameraMode === "freeform") {
      // Resetting while already in freeform drops you back to a grand central overlook
      freeCam.pos[0] = 0.0; freeCam.pos[1] = 3.2; freeCam.pos[2] = 5.4;
      freeCam.yaw = Math.PI; freeCam.pitch = -0.04;
      freeCam.vel[0] = freeCam.vel[1] = freeCam.vel[2] = 0;
      freeCam.scrollVel = 0;
    }
    cameraMode = mode;
    cam.userYawOffset = 0;
    cam.userPitchOffset = 0;
    cam.userDistMult = 1.0;
  }

  function orbitBy(dx, dy) {
    if (cameraMode === "freeform") {
      freeCam.yaw -= dx * 0.0052;
      freeCam.pitch = clamp(freeCam.pitch - dy * 0.0046, -1.44, 1.44);
      return;
    }
    cam.userYawOffset += dx * 0.0065;
    // Allow tilting down low to gaze straight UP through the parted starry stone dome!
    cam.userPitchOffset = clamp(cam.userPitchOffset + dy * 0.005, -0.78, 0.68);
  }

  function zoomBy(delta) {
    if (cameraMode === "freeform") {
      freeCam.scrollVel = clamp(freeCam.scrollVel - delta * 0.022, -26.0, 26.0);
      return;
    }
    // Strictly bounded zoom: prevent extreme close-ups into face polygons AND prevent escaping outside the stone cathedral!
    cam.userDistMult = clamp(cam.userDistMult * (1 + delta * 0.0012), 0.90, 1.58);
  }

  function nudgeCamera(dYaw, dPitch, dZoom = 0) {
    cam.userYawOffset += dYaw;
    cam.userPitchOffset = clamp(cam.userPitchOffset + dPitch, -0.78, 0.68);
    if (dZoom !== 0) cam.userDistMult = clamp(cam.userDistMult * (1 + dZoom), 0.90, 1.58);
  }

  function flyFreeCamera(fwdIn, rightIn, upIn, dt, boost = false) {
    if (cameraMode !== "freeform") return;
    const cp = Math.cos(freeCam.pitch), sp = Math.sin(freeCam.pitch);
    const sy = Math.sin(freeCam.yaw), cy = Math.cos(freeCam.yaw);
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const rx = -cy, rz = sy;
    const spd = boost ? 26.0 : 11.5;
    const fSpd = fwdIn * spd + freeCam.scrollVel;
    const tx = fx * fSpd + rx * (rightIn * spd);
    const ty = fy * fSpd + upIn * spd;
    const tz = fz * fSpd + rz * (rightIn * spd);
    const k = Math.min(1, dt * 10.0);
    freeCam.vel[0] += (tx - freeCam.vel[0]) * k;
    freeCam.vel[1] += (ty - freeCam.vel[1]) * k;
    freeCam.vel[2] += (tz - freeCam.vel[2]) * k;
    freeCam.pos[0] += freeCam.vel[0] * dt;
    freeCam.pos[1] += freeCam.vel[1] * dt;
    freeCam.pos[2] += freeCam.vel[2] * dt;
    freeCam.scrollVel *= Math.exp(-dt * 8.5);
    // Generous full-cathedral free exploration bounds (right up to sorcerer OR out among all 6,000 cultist tiers!)
    freeCam.pos[1] = clamp(freeCam.pos[1], -3.0, 56.0);
    const dx = freeCam.pos[0], dz = freeCam.pos[2] - 4.0;
    const rad = Math.hypot(dx, dz);
    const maxR = mix(70.0, 30.0, Math.pow(clamp((freeCam.pos[1] - 26.0) / 36.0, 0, 1), 1.25));
    if (rad > maxR) {
      const s = maxR / rad;
      freeCam.pos[0] = dx * s;
      freeCam.pos[2] = 4.0 + dz * s;
    }
  }

  function pickBoltPos(seed) {
    const base = BOLT_TARGETS[Math.abs(seed) % BOLT_TARGETS.length];
    return [
      base[0] + Math.sin(seed * 0.73) * 1.4,
      base[1] + Math.cos(seed * 0.41) * 0.9,
      base[2] + Math.sin(seed * 1.17) * 0.8,
    ];
  }

  function triggerVisualBolt(tNow, inView = false) {
    manualBoltTime = tNow;
    manualBoltSeed = ((manualBoltSeed * 1664525 + 1013904223) ^ Math.floor(tNow * 1000)) >>> 0;
    if (inView && liveCameraPose?.pos && liveCameraPose?.fwd) {
      const p = liveCameraPose.pos;
      const f = liveCameraPose.fwd;
      // Check if the central obsidian throne spire is in front of the viewer -> strike dramatically onto the spire!
      const tx = 0.0 - p[0], ty = 7.5 - p[1], tz = -3.2 - p[2];
      const tLen = Math.hypot(tx, ty, tz) || 1.0;
      const dotThrone = (f[0] * tx + f[1] * ty + f[2] * tz) / tLen;
      if (dotThrone > 0.52 && tLen > 6.5 && tLen < 75.0) {
        activeBoltPos = [
          Math.sin(manualBoltSeed * 0.73) * 4.2,
          5.8 + Math.cos(manualBoltSeed * 0.41) * 2.2,
          -3.6 + Math.sin(manualBoltSeed * 1.17) * 2.0,
        ];
      } else {
        // Strike visibly 22..32m ahead along the camera's live view ray inside the cathedral!
        let hx = f[0], hz = f[2];
        const hLen = Math.hypot(hx, hz);
        if (hLen < 0.15) { hx = 0; hz = -1; } else { hx /= hLen; hz /= hLen; }
        const rx = -hz, rz = hx;
        const dist = 22.0 + (manualBoltSeed % 11);
        const sideOff = Math.sin(manualBoltSeed * 0.67) * 5.5;
        let bx = p[0] + hx * dist + rx * sideOff;
        let bz = p[2] + hz * dist + rz * sideOff;
        const rPlan = Math.hypot(bx, bz - 4.0);
        if (rPlan > 58.0) {
          const sc = 58.0 / rPlan;
          bx *= sc;
          bz = 4.0 + (bz - 4.0) * sc;
        }
        const by = clamp(p[1] + f[1] * dist - 4.0, 1.8, 14.0);
        activeBoltPos = [bx, by, bz];
      }
    } else {
      activeBoltPos = pickBoltPos(manualBoltSeed);
    }
    return [...activeBoltPos];
  }

  function drawFxBuffer(data, mode, viewProj, camPos) {
    if (!data || !data.length) return;
    gl.useProgram(fxProg);
    gl.uniformMatrix4fv(U.fx.uViewProj, false, viewProj);
    gl.uniform1f(U.fx.uMode, mode);
    if (camPos) gl.uniform3fv(U.fx.uCamPos, camPos);
    gl.bindVertexArray(fxVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fxVbo);
    const bytes = data.byteLength;
    if (bytes > fxVboCapacityBytes) {
      fxVboCapacityBytes = Math.ceil(bytes * 1.5);
      gl.bufferData(gl.ARRAY_BUFFER, fxVboCapacityBytes, gl.STREAM_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    const vc = data.length / 9;
    gl.drawArrays(gl.TRIANGLES, 0, vc);
    perfStats.drawCalls++;
    perfStats.triangles += vc / 3;
    perfStats.fxBytesUploaded += bytes;
  }

  function render(timeSec, dt, telemetry, audioParams) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ensureFbo(w, h);

    const tel = telemetry || { phase: "idle", sorcLevel: 0, crowdLevel: 0, waveProgress: 0, lightningFlash: 0, cultistCount: 10000 };
    const storm = audioParams?.storm ?? 0.65;
    const crowdRatio = audioParams?.soloCompare ? 0.001 : clamp(audioParams?.crowdSize ?? 1.0, 0.02, 1.0);

    sorcSmooth += (tel.sorcLevel - sorcSmooth) * Math.min(1, dt * 11);
    crowdSmooth += (tel.crowdLevel - crowdSmooth) * Math.min(1, dt * 8);

    const isFinale = (tel.phase === "finale");
    const isAftermath = (tel.phase === "aftermath");
    const finaleAmt = isFinale ? clamp(tel.finaleStrength ?? 1.0, 0, 1) : 0;
    const fProg = isFinale ? clamp(tel.finaleProgress ?? 0, 0, 1) : (isAftermath ? 1.0 : 0);

    // 6-Act 38.5s Slow-Burn Soul-Harvest -> Chest Gathering & Beast-Roar Wind-Up -> Cosmic Ascension phase flags!
    const finaleWalking    = isFinale && fProg < 0.221;
    const finaleHarvesting = isFinale && fProg >= 0.221 && fProg < 0.597;
    const finalePreparing  = isFinale && fProg >= 0.597 && fProg < 0.696;
    const finaleRoaring    = isFinale && fProg >= 0.642 && fProg < 0.725;
    const finaleErupting   = isFinale && fProg >= 0.696 && fProg < 0.873;
    const finaleVaporizing = isFinale && fProg >= 0.873;
    const sorcererVaporized = isAftermath || finaleVaporizing;

    // Clean restoration when exiting silent aftermath back to active ritual!
    if (prevVaporized && !sorcererVaporized) {
      walkPosZ = -0.45;
      rigSprings.bodyX.v = 0; rigSprings.bodyX.vel = 0;
      rigSprings.bodyY.v = 1.14; rigSprings.bodyY.vel = 0;
      rigSprings.bodyZ.v = -0.45; rigSprings.bodyZ.vel = 0;
      for (const f of sorcFeet) {
        const ip = idealFootPose(f.side, 0, 0, -0.45);
        f.x = ip.x; f.z = ip.z; f.worldY = 1.14; f.yaw = ip.yaw;
        f.stepping = false; f.liftY = 0; f.pitch = 0;
      }
      clothSim.resetCloth();
    }
    prevVaporized = sorcererVaporized;

    // Suppress random ambient storm bolts once the hall enters silent aftermath!
    if (!isAftermath && timeSec > nextAmbientBolt) {
      nextAmbientBolt = timeSec + (storm > 0.15 ? 11.5 + Math.random() * 12.5 / Math.max(0.35, storm) : 99);
      if (storm > 0.15) {
        const bPos = triggerVisualBolt(timeSec);
        if (typeof onAmbientBolt === "function") {
          onAmbientBolt(bPos, 0.55 + Math.random() * 0.25);
        }
      }
    }
    const telFlash = tel.lightningFlash || 0;
    if (!isAftermath && telFlash > 0.45 && prevTelLightning <= 0.12 && (timeSec - manualBoltTime) > 0.45) {
      triggerVisualBolt(timeSec);
    }
    prevTelLightning = telFlash;

    const manualAge = timeSec - manualBoltTime;
    let manualFlash = 0;
    if (manualAge >= 0 && manualAge < 0.95) {
      const s1 = Math.exp(-Math.pow((manualAge - 0.015) / 0.042, 2));
      const s2 = 0.86 * Math.exp(-Math.pow((manualAge - 0.125) / 0.048, 2));
      const s3 = 0.52 * Math.exp(-Math.pow((manualAge - 0.255) / 0.055, 2));
      const glow = 0.34 * Math.exp(-manualAge * 3.8);
      manualFlash = Math.max(0.45, storm) * 1.25 * Math.min(1.45, Math.max(s1, s2, s3) + glow);
    }

    // Harvest wave sweeps -0.04 -> 1.48 smoothly across 14.5s Act II (0.221 -> 0.585):
    // ALL 5 tiers stay standing & visibly siphoning through Shot II-A and the start of Shot II-B, then collapse
    // right in front of the lens during the second half of Shot II-B & Shot II-C!
    const harvestWave = isAftermath
      ? 1.62
      : finaleHarvesting
        ? mix(0.0, 1.56, clamp((fProg - 0.221) / 0.376, 0, 1))
        : (finalePreparing || finaleErupting || finaleVaporizing) ? 1.62 : -0.5;
    const harvestAmt = finaleHarvesting
      ? smoothstepJS(0.221, 0.270, fProg) * (1.0 - smoothstepJS(0.555, 0.597, fProg))
      : 0;
    const prepProg = finalePreparing ? clamp((fProg - 0.597) / 0.099, 0, 1) : 0;
    const finaleChargeAmt = finalePreparing
      ? 1.0 + prepProg * 0.32
      : finaleHarvesting
        ? smoothstepJS(0.221, 0.597, fProg)
        : (finaleWalking ? smoothstepJS(0.14, 0.221, fProg) * 0.18 : 0);
    const finaleEruptAmt = finaleErupting
      ? clamp(0.28 + ((fProg - 0.696) / 0.028) * 0.72, 0.28, 1)
      : (finalePreparing ? smoothstepJS(0.642, 0.696, fProg) * 0.28 : 0);
    const vaporFlash = finaleVaporizing
      ? Math.exp(-Math.max(0, fProg - 0.873) * 26.0) * 1.85
      : 0;
    const vaporBurst = finaleVaporizing
      ? clamp(1.0 - (fProg - 0.873) / 0.10, 0, 1)
      : 0;
    const sorcGlow = sorcererVaporized
      ? 0.0
      : clamp(finaleChargeAmt * 1.05 + finaleEruptAmt * 1.30, 0, 1.45);

    // Slow, suspenseful crowd ecstasy ramp across 8.5s Descent -> 14.5s Soul Harvest -> ghostly silence before Beast Roar!
    const finaleEcstasy = isFinale
      ? (fProg < 0.221
        ? mix(0.02, 0.28, smoothstepJS(0.0, 0.221, fProg))
        : fProg < 0.597
          ? mix(0.28, 1.00, smoothstepJS(0.221, 0.440, fProg)) * (1.0 - smoothstepJS(0.545, 0.597, fProg))
          : 0.0)
      : 0;
    const finaleSurge = finaleVaporizing
      ? vaporFlash
      : finaleErupting
        ? Math.exp(-Math.max(0, fProg - 0.696) * 5.0) * 1.25 + finaleEruptAmt * 0.44
        : finaleChargeAmt * 0.32;
    // Random ambient bolts stay silent during Aftermath, but manual ⚡ Bolt / L strikes ALWAYS render!
    const lightning = isAftermath
      ? clamp(manualFlash, 0, 1.65)
      : clamp(Math.max(
        telFlash,
        manualFlash,
        finaleEruptAmt * (1.05 + 0.42 * Math.sin(timeSec * 33.0)),
        finaleChargeAmt * (0.34 + 0.16 * Math.sin(timeSec * 18.0)),
        vaporFlash
      ), 0, 1.65);

    // --- PER-SEQUENCE CINEMATIC DIRECTOR CAMERAS + HARD CINEMA CUTS + 38.5s 6-ACT CHOREOGRAPHY ---
    let targetPreset = CAMERA_PRESETS[cameraMode] || CAMERA_PRESETS.opening;
    let directorLerp = (cameraMode === "director" ? 1.85 : 5.5);
    let dynFovDeg = 52.0;
    let cutTag = lastCutTag;
    let hardCut = false;

    if ((isFinale || isAftermath) && cameraMode === "director") {
      const liveSY = rigSprings.bodyY.v;
      const liveSZ = rigSprings.bodyZ.v;
      if (isAftermath) {
        cutTag = "finale_aftermath";
        targetPreset = {
          yaw: 0.58 + Math.sin(timeSec * 0.11) * 0.42,
          pitch: 0.34 + Math.cos(timeSec * 0.09) * 0.04,
          dist: 5.4 + Math.sin(timeSec * 0.08) * 0.55,
          target: [0.0, 0.40, 2.62],
        };
        directorLerp = 1.1;
        dynFovDeg = 46.0;
      } else if (fProg < 0.221) {
        cutTag = "finale_walk";
        // ACT I (0.0 -> 8.5s): Heroic low upward side-3/4 dolly framing his tall regal silhouette gliding down the obsidian stairs!
        const u = clamp(fProg / 0.221, 0, 1);
        const ue = u * u * (3 - 2 * u);
        targetPreset = {
          yaw: mix(0.82, 0.44, ue),
          pitch: mix(-0.07, -0.10, ue),
          dist: mix(7.6, 6.8, ue),
          target: [0.0, liveSY + 1.55, liveSZ + 0.15],
        };
        directorLerp = 2.0;
        dynFovDeg = mix(48.0, 46.0, ue);
      } else if (fProg < 0.340) {
        cutTag = "finale_harvest_wide";
        // ACT II-A (8.5 -> 13.1s): Wide Exegol side-diagonal chasm profile framing Sorcerer's palms (right) & ALL standing tiers waking (left)!
        const u = clamp((fProg - 0.221) / 0.119, 0, 1);
        const ue = u * u * (3 - 2 * u);
        targetPreset = {
          yaw: mix(1.10, 1.98, ue),
          pitch: mix(0.01, 0.09, ue),
          dist: mix(8.6, 14.4, ue),
          target: [0.0, mix(liveSY + 1.55, 3.65, ue), mix(liveSZ + 1.2, 9.8, ue)],
        };
        directorLerp = 2.6;
        dynFovDeg = mix(50.0, 56.0, ue);
      } else if (fProg < 0.505) {
        cutTag = "finale_tier_profile";
        // ACT II-B (13.1 -> 19.4s, 6.3 FULL SECONDS!): HARD CINEMA CUT OUT OVER THE CHASM TO A 2.85m 30-DEG FRONT-3/4
        // EXEGOL CLOSE-UP OF HERO MONK #0 ON TIER 2 (ZERO PARAPET OBSTRUCTION!):
        // Hero Monk #0 stands in the right third as luminous turquoise streams rip STRAIGHT OUT OF HIS OPEN DARK HOOD/MOUTH
        // across the frame, then his face dissolves and his empty dark habit crumples live before the lens!
        if (lastCutTag !== "finale_tier_profile") hardCut = true;
        const u = clamp((fProg - 0.340) / 0.165, 0, 1);
        const ue = u * u * (3 - 2 * u);
        const h0 = heroCultists[0] || { x: 15.50, y: 3.29, z: 35.28, scaleY: 1.12 };
        targetPreset = {
          yaw: mix(-2.06, -2.26, ue),
          pitch: mix(0.11, 0.24, ue),
          dist: mix(2.90, 3.85, ue),
          target: [h0.x - 0.38 * (1.0 - ue * 0.25), h0.y + mix(1.56, 0.86, smoothstepJS(0.58, 1.0, ue)), h0.z - 0.62 * (1.0 - ue * 0.25)],
        };
        directorLerp = 2.2;
        dynFovDeg = mix(44.0, 48.0, ue);
      } else if (fProg < 0.597) {
        cutTag = "finale_harvest_sorc";
        // ACT II-C (19.4 -> 23.0s): HARD CUT back behind the Sorcerer's glowing shoulder as the last upper tiers pour into his hands!
        if (lastCutTag === "finale_tier_profile") hardCut = true;
        const u = clamp((fProg - 0.505) / 0.092, 0, 1);
        const ue = u * u * (3 - 2 * u);
        targetPreset = {
          yaw: mix(2.14, 2.48, ue),
          pitch: mix(0.09, 0.11, ue),
          dist: mix(13.2, 11.6, ue),
          target: [0.0, mix(3.75, 3.85, ue), mix(9.6, 8.8, ue)],
        };
        directorLerp = 2.0;
        dynFovDeg = 56.0;
      } else if (fProg < 0.696) {
        cutTag = "finale_prep";
        // ACT II-D (23.0 -> 26.8s): HARD CUT to heroic low front-3/4 shot as siphoning finishes, he compresses 10,000 souls
        // at his chest, throws his head back ROARING LIKE A BEAST and thrusts his electrified hands skyward!
        if (lastCutTag !== "finale_prep") hardCut = true;
        const u = clamp((fProg - 0.597) / 0.099, 0, 1);
        const ue = u * u * (3 - 2 * u);
        targetPreset = {
          yaw: mix(-0.38, -0.08, ue),
          pitch: mix(-0.10, -0.26, ue),
          dist: mix(6.4, 5.4, ue),
          target: [0.0, mix(liveSY + 1.52, liveSY + 1.88, ue), liveSZ],
        };
        directorLerp = 2.8;
        dynFovDeg = mix(46.0, 52.0, ue);
      } else if (fProg < 0.873) {
        cutTag = "finale_erupt";
        // ACT III (26.8 -> 33.6s): Tighter monumental low-angle crane framing BOTH the Sorcerer's silhouetted raised palms
        // erupting twin lightning torrents AND the double-helix cosmic pillar tearing into the dome!
        const u = clamp((fProg - 0.696) / 0.177, 0, 1);
        const ue = u * u * (3 - 2 * u);
        targetPreset = {
          yaw: mix(-0.08, 1.38, ue),
          pitch: mix(-0.22, -0.38, Math.sin(u * Math.PI)),
          dist: mix(6.4, 13.8, ue),
          target: [0.0, mix(liveSY + 2.45, 11.2, ue), mix(liveSZ, 1.4, ue)],
        };
        directorLerp = 2.4;
        dynFovDeg = mix(52.0, 64.0, Math.sin(u * Math.PI * 0.85));
      } else {
        cutTag = "finale_vapor";
        // ACT IV (33.6 -> 38.5s): Two smooth beats — first frames his glowing spirit sucked skyward out of his hollow
        // falling cloak (0.873 -> 0.945), then gently cranes down onto the flat crumpled robes on the silent wet basalt!
        const u = clamp((fProg - 0.873) / 0.127, 0, 1);
        const uAsc = clamp(u / 0.56, 0, 1);
        const uSettle = smoothstepJS(0.48, 1.0, u);
        targetPreset = {
          yaw: mix(0.96, 0.58, u * u * (3 - 2 * u)),
          pitch: mix(0.06, 0.34, uSettle),
          dist: mix(7.6, 5.1, uSettle),
          target: [0.0, mix(2.35 + uAsc * 0.55, 0.42, uSettle), 2.62],
        };
        directorLerp = mix(3.2, 1.6, uSettle);
        dynFovDeg = mix(50.0, 45.0, uSettle);
      }
    } else if (cameraMode === "director") {
      const pid = tel.phraseId || "umbra";
      const cp = clamp(tel.callProgress ?? 0, 0, 1);
      const wp = clamp(tel.waveProgress ?? 0, 0, 1);
      if (tel.phase === "call" || tel.phase === "recording") {
        // Right before the Sorcerer finishes his final syllable & vowel (cp >= 0.76), HARD CUT behind his back so the
        // seemingly empty pitch-dark amphitheater ahead suddenly AWAKENS with 10,000 roaring hooded cultists!
        if (tel.phase === "call" && cp >= 0.76) {
          cutTag = "stadium_reveal";
          if (lastCutTag !== "stadium_reveal") hardCut = true;
          const revU = clamp((cp - 0.76) / 0.24, 0, 1);
          const sideSign = (pid === "sanguis" || pid === "mors") ? -1.0 : 1.0;
          // Tight over-the-shoulder right behind his hooded back (eye.z ~ -3.8, x ~ +-0.95) so his dark hood & shoulder
          // sit in the foreground third looking straight out into the pitch-dark stadium right before it erupts!
          targetPreset = {
            yaw: Math.PI + sideSign * mix(0.048, 0.040, revU),
            pitch: -0.025,
            dist: mix(21.4, 20.8, revU),
            target: [0.0, 3.85, 17.5],
          };
          directorLerp = 2.6;
          dynFovDeg = 54.0;
        } else {
          cutTag = "call_front";
          if (lastCutTag === "stadium_reveal") hardCut = true;
          // Distinct theatrical mid-wide Director shots (7.4..9.8m — grand obsidian blades & dramatic silhouette, ZERO cramped seams!)
          if (pid === "sanguis") {
            targetPreset = { yaw: mix(-0.56, -0.26, cp), pitch: -0.06, dist: mix(8.6, 7.6, cp), target: [0.0, 3.05, -0.40] };
          } else if (pid === "ignis") {
            targetPreset = { yaw: mix(0.20, -0.14, cp), pitch: mix(-0.18, -0.28, cp), dist: mix(9.4, 8.4, cp), target: [0.0, 3.45, -0.45] };
          } else if (pid === "dominus") {
            targetPreset = { yaw: mix(-0.62, 0.48, cp), pitch: 0.03, dist: 9.8, target: [0.0, 3.15, -0.45] };
          } else if (pid === "mors") {
            targetPreset = { yaw: mix(0.12, -0.08, cp), pitch: -0.04, dist: mix(9.2, 7.6, cp), target: [0.0, 3.05, -0.45] };
          } else {
            targetPreset = { yaw: mix(0.42, 0.18, cp), pitch: -0.02, dist: mix(9.6, 8.2, cp), target: [0.0, 3.15, -0.45] };
          }
          directorLerp = 2.1;
        }
      } else if (tel.phase === "wave") {
        // Hold smoothly behind his hooded silhouette as the shockwave ripples out across the dark chasm & wakes the tiers!
        cutTag = "stadium_reveal";
        if (lastCutTag !== "stadium_reveal") hardCut = true;
        const sideSign = (pid === "sanguis" || pid === "mors") ? -1.0 : 1.0;
        targetPreset = {
          yaw: Math.PI + sideSign * 0.040,
          pitch: -0.015,
          dist: 20.0,
          target: [0.0, 4.35, 17.5],
        };
        directorLerp = 2.0;
        dynFovDeg = 54.0;
      } else if (tel.phase === "response" || tel.phase === "decay") {
        cutTag = "stadium_reveal";
        // Seamless sweeping motion continuing right out of the behind-the-back reveal across the awakening 10,000-cultist stadium!
        if (pid === "sanguis") {
          targetPreset = { yaw: mix(2.96, 3.36, wp), pitch: mix(0.06, 0.12, wp), dist: mix(17.5, 12.6, wp), target: [0.0, 6.6, 16.0] };
        } else if (pid === "ignis") {
          targetPreset = { yaw: mix(3.18, 2.86, wp), pitch: mix(-0.04, -0.18, wp), dist: mix(18.5, 15.0, wp), target: [0.0, 12.5, 18.0] };
        } else if (pid === "dominus") {
          targetPreset = { yaw: Math.PI, pitch: mix(-0.02, 0.08, wp), dist: mix(18.2, 13.5, wp), target: [0.0, 5.2, 16.5] };
        } else if (pid === "mors") {
          targetPreset = { yaw: mix(3.04, 3.48, wp), pitch: mix(0.04, 0.22, wp), dist: mix(17.8, 22.5, wp), target: [0.0, 8.8, 15.5] };
        } else {
          targetPreset = { yaw: mix(3.22, 2.94, wp), pitch: mix(-0.01, 0.11, wp), dist: mix(18.2, 14.5, wp), target: [0.0, 6.8, 15.5] };
        }
        directorLerp = 1.65;
      } else {
        // Grand dramatic cathedral establishing idle shot (10.6..12.6m) framing full obsidian fan, chasm vortex & dark silhouette!
        cutTag = "idle";
        if (lastCutTag === "stadium_reveal") hardCut = true;
        targetPreset = (Math.sin(timeSec * 0.14) > 0.20) ? CAMERA_PRESETS.ritual : CAMERA_PRESETS.opening;
        directorLerp = 1.25;
      }
    }
    lastCutTag = cutTag;

    let eye;
    let lookTarget;
    if (cameraMode === "freeform") {
      // Decay residual scroll-dolly momentum even when no WASD keys are held
      if (Math.abs(freeCam.scrollVel) > 0.02 || Math.hypot(...freeCam.vel) > 0.02) {
        flyFreeCamera(0, 0, 0, dt, false);
      }
      const cp = Math.cos(freeCam.pitch), sp = Math.sin(freeCam.pitch);
      const sy = Math.sin(freeCam.yaw), cy = Math.cos(freeCam.yaw);
      const fx = sy * cp, fy = sp, fz = cy * cp;
      const shake = (crowdSmooth * 0.06 + lightning * 0.045 + finaleEruptAmt * 0.10) * (audioParams?.subWeight ?? 0.6);
      eye = [
        freeCam.pos[0] + Math.sin(timeSec * 41) * shake,
        freeCam.pos[1] + Math.cos(timeSec * 37) * shake * 0.7,
        freeCam.pos[2],
      ];
      lookTarget = [eye[0] + fx, eye[1] + fy, eye[2] + fz];
      dynFovDeg = 54.0;
    } else {
      if (hardCut) {
        // Instant cinematic camera cut (no dizzying 180-degree spin across the throne spikes!)
        cam.userYawOffset = 0;
        cam.userPitchOffset = 0;
        cam.userDistMult = 1.0;
        cam.yaw = targetPreset.yaw;
        cam.pitch = targetPreset.pitch;
        cam.dist = targetPreset.dist;
        cam.target[0] = targetPreset.target[0];
        cam.target[1] = targetPreset.target[1];
        cam.target[2] = targetPreset.target[2];
      } else {
        const lerpRate = Math.min(1, dt * directorLerp);
        let dYaw = (targetPreset.yaw + cam.userYawOffset) - cam.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        cam.yaw += dYaw * lerpRate;
        cam.pitch += ((targetPreset.pitch + cam.userPitchOffset) - cam.pitch) * lerpRate;
        cam.dist += ((targetPreset.dist * cam.userDistMult) - cam.dist) * lerpRate;
        for (let i = 0; i < 3; i++) cam.target[i] += (targetPreset.target[i] - cam.target[i]) * lerpRate;
      }

      const shake = (crowdSmooth * 0.095 + lightning * 0.065 + finaleEruptAmt * 0.15) * (audioParams?.subWeight ?? 0.6);
      const swayYaw = cam.yaw + Math.sin(timeSec * 0.24) * 0.032;
      const swayPitch = clamp(cam.pitch + Math.cos(timeSec * 0.19) * 0.015, -0.82, 0.72);
      // Allow close Hero Monk Shot II-B (3.3m) while preventing clipping on Sorcerer shots (>= 4.4m)!
      const minCamDist = (cutTag === "finale_tier_profile") ? 2.8 : 4.4;
      const clampedDist = clamp(cam.dist, minCamDist, 44.0);
      eye = [
        cam.target[0] + Math.sin(swayYaw) * Math.cos(swayPitch) * clampedDist + Math.sin(timeSec * 41) * shake,
        cam.target[1] + Math.sin(swayPitch) * clampedDist + Math.cos(timeSec * 37) * shake * 0.7,
        cam.target[2] + Math.cos(swayYaw) * Math.cos(swayPitch) * clampedDist,
      ];

      // HARD INDOOR CAVERN + MIN-PROXIMITY CONTAINMENT: never escape cathedral walls/dome AND never clip closer than 4.1m to sorcerer's live face!
      if (!sorcererVaporized) {
        const sdx = eye[0] - rigSprings.bodyX.v;
        const sdy = eye[1] - (rigSprings.bodyY.v + 1.80);
        const sdz = eye[2] - rigSprings.bodyZ.v;
        const sDist = Math.hypot(sdx, sdy, sdz);
        if (sDist < 4.15 && sDist > 1e-4) {
          const push = 4.15 / sDist;
          eye[0] = rigSprings.bodyX.v + sdx * push;
          eye[1] = (rigSprings.bodyY.v + 1.80) + sdy * push;
          eye[2] = rigSprings.bodyZ.v + sdz * push;
        }
      }
      // 1) Clamp vertical bounds: above dais/chasm floor (>= 1.75m) and below the overarching stone vault ceiling (<= 44m)
      eye[1] = clamp(eye[1], 1.75, 44.0);
      // 2) Clamp radial distance inside the dome shell (tapers inward as eye climbs toward the vaulted roof!)
      const domeHeightFrac = clamp((eye[1] - 24.0) / 40.0, 0.0, 1.0);
      const maxCavernR = mix(58.0, 24.0, Math.pow(domeHeightFrac, 1.25));
      const cdx = eye[0];
      const cdz = eye[2] - 4.0;
      const cRad = Math.hypot(cdx, cdz);
      if (cRad > maxCavernR) {
        const s = maxCavernR / cRad;
        eye[0] = cdx * s;
        eye[2] = 4.0 + cdz * s;
      }
      lookTarget = cam.target;
    }

    const aspect = w / h;
    const fovRad = dynFovDeg * Math.PI / 180;
    const proj = mat4Perspective(fovRad, aspect, 0.25, 280.0);
    const view = mat4LookAt(eye, lookTarget, [0, 1, 0]);
    const viewProj = mat4Mul(proj, view);
    const camRight = [view[0], view[4], view[8]];
    const camUp    = [view[1], view[5], view[9]];
    const camFwd   = [-view[2], -view[6], -view[10]];
    liveCameraPose.pos[0] = eye[0]; liveCameraPose.pos[1] = eye[1]; liveCameraPose.pos[2] = eye[2];
    liveCameraPose.fwd[0] = camFwd[0]; liveCameraPose.fwd[1] = camFwd[1]; liveCameraPose.fwd[2] = camFwd[2];
    liveCameraPose.up[0] = camUp[0]; liveCameraPose.up[1] = camUp[1]; liveCameraPose.up[2] = camUp[2];
    liveCameraPose.sorcPos = [rigSprings.bodyX.v, rigSprings.bodyY.v + 1.65, rigSprings.bodyZ.v];

    let waveRadius = 0;
    let waveStrength = 0;
    if (tel.phase === "call") {
      waveRadius = 2.5 + sorcSmooth * 12.0;
      waveStrength = sorcSmooth * 0.65;
    } else if (tel.phase === "wave") {
      waveRadius = mix(4.0, 28.0, tel.waveProgress);
      waveStrength = 0.95;
    } else if (tel.phase === "response") {
      waveRadius = mix(26.0, 68.0, tel.waveProgress);
      waveStrength = 0.55 + crowdSmooth * 0.98;
    } else if (tel.phase === "decay") {
      waveRadius = 68.0;
      waveStrength = crowdSmooth * 0.48;
    }

    // Update Sorcerer Bone Transforms & Step Real-Time World-Space Verlet Cloth Physics!
    const targetArmRaise = (tel.phase === "call" || tel.phase === "recording")
      ? 0.58 + sorcSmooth * 0.55
      : (tel.phase === "wave" || tel.phase === "response")
        ? 0.48 + crowdSmooth * 0.45
        : 0.08 + 0.06 * Math.sin(timeSec * 1.05);
    armRaiseSmooth += (targetArmRaise - armRaiseSmooth) * Math.min(1, dt * 4.2);

    // LIVE VOICE-DRIVEN BLENDSHAPE FACIAL ANIMATION (seamless CC0 human head morph target + expressive declamation!)
    let peakSyllable = tel.sorcLevel || 0;
    if (tel.sorcWave && tel.sorcWave.length) {
      let pk = 0;
      for (let i = 0; i < tel.sorcWave.length; i += 4) {
        const a = Math.abs(tel.sorcWave[i]);
        if (a > pk) pk = a;
      }
      peakSyllable = Math.max(peakSyllable, clamp(pk * 3.6, 0, 1));
    }
    const isSpeaking = (tel.phase === "call" || tel.phase === "recording" || (isFinale && fProg < 0.597));
    // 0..1 morph weight driving the anatomical lower-jaw blendshape smoothly on the real CC0 human head!
    // Opens WIDE roaring like an ancient beast during Act II-B wind-up & launch (0.595 -> 0.690)!
    const targetJaw = finaleRoaring
      ? clamp(0.84 + 0.16 * Math.sin(timeSec * 21.0), 0.72, 1.0)
      : isSpeaking
        ? clamp(0.10 + peakSyllable * 0.90 + Math.sin(timeSec * 17.0) * 0.12 * peakSyllable, 0.04, 1.0)
        : 0.0;
    jawOpenSmooth += (targetJaw - jawOpenSmooth) * Math.min(1, dt * (targetJaw > jawOpenSmooth ? 22.0 : 11.0));
    const targetEmph = isSpeaking ? (0.35 + sorcSmooth * 0.65) : 0.0;
    headEmphSmooth += (targetEmph - headEmphSmooth) * Math.min(1, dt * 6.5);

    // CALM, REGAL IMPERIAL SORCERER POISE (glacial commanding gaze, critically damped — ZERO nervous trembling!)
    if (timeSec >= zealotNextSwitch) {
      zealotStepIdx++;
      const pat = zealotStepIdx % 5;
      if (pat === 1) {
        zealotTargetYaw = -0.36;
        zealotTargetPitch = -0.06;
        zealotNextSwitch = timeSec + (isSpeaking ? 3.2 : 5.6);
      } else if (pat === 2) {
        zealotTargetYaw = 0.0;
        zealotTargetPitch = -0.10;
        zealotNextSwitch = timeSec + (isSpeaking ? 2.8 : 4.8);
      } else if (pat === 3) {
        zealotTargetYaw = 0.38;
        zealotTargetPitch = -0.06;
        zealotNextSwitch = timeSec + (isSpeaking ? 3.2 : 5.8);
      } else if (pat === 4) {
        zealotTargetYaw = -0.22;
        zealotTargetPitch = -0.11;
        zealotNextSwitch = timeSec + (isSpeaking ? 2.6 : 5.2);
      } else {
        zealotTargetYaw = 0.0;
        zealotTargetPitch = -0.08;
        zealotNextSwitch = timeSec + (isSpeaking ? 3.0 : 6.4);
      }
    }

    const isRoaring = (tel.phase === "wave" || tel.phase === "response");
    const activePid = tel.phraseId || "umbra";
    const callP = clamp(tel.callProgress ?? 0, 0, 1);

    // --- PER-SEQUENCE SORCERER BLOCKING: UNIQUE STEPS, STANCE & POSTURE FOR EACH OF THE 5 RITUALS + 3-ACT FINALE! ---
    let goalX = 0.0;
    let goalZ = -0.45;
    let stanceW = 0.145;
    let bodyYawT = zealotTargetYaw * 0.50;
    let bodyPitchT = 0.025 + (isSpeaking ? 0.035 : 0.0) - (isRoaring ? 0.055 : 0.0);
    let headYawGoal = zealotTargetYaw;
    let headPitchGoal = zealotTargetPitch - headEmphSmooth * 0.05;

    let stairPose = null;
    if (isFinale || isAftermath) {
      if (finaleWalking) {
        // ACT I (0.000 -> 0.221, 8.5s): Tall, regal chin-up imperial descent (Palpatine / Vader gravitas — ZERO staring at shoes!)
        const walkU = clamp(fProg / 0.221, 0, 1);
        stairPose = evaluateStairDescentPose(walkU);
        goalX = stairPose.comX;
        goalZ = stairPose.comZ;
        stanceW = mix(0.155, 0.215, walkU);
        bodyYawT = stairPose.stepYaw;
        headYawGoal = Math.sin(walkU * Math.PI * 1.5) * 0.14;
        bodyPitchT = stairPose.stepPitch;
        headPitchGoal = -0.05; // Chin held high, cold commanding gaze locked straight ahead across the legion!
      } else if (finaleHarvesting) {
        // ACT II (0.221 -> 0.597, 14.5s): Planted wide at cliff precipice (z = +2.68, y = 0.28) draining ALL 10,000 souls!
        stairPose = evaluateStairDescentPose(1.0);
        const chU = clamp((fProg - 0.221) / 0.376, 0, 1);
        goalX = 0.0;
        goalZ = 2.68;
        stanceW = 0.22;
        bodyYawT = Math.sin(timeSec * 0.72) * 0.12 * (1.0 - chU * 0.75);
        headYawGoal = bodyYawT * 1.35;
        bodyPitchT = mix(0.08, 0.04, chU);
        headPitchGoal = mix(0.04, -0.06, chU);
      } else if (finalePreparing) {
        // ACT II-B (0.597 -> 0.696, 3.8s): Siphoning finished -> coils forward compressing power into chest (0.597..0.642),
        // then throws head way back ROARING LIKE A BEAST while aiming skyward for the lightning eruption (0.642..0.696)!
        stairPose = evaluateStairDescentPose(1.0);
        const pU = clamp((fProg - 0.597) / 0.099, 0, 1);
        const coilU = smoothstepJS(0.0, 0.42, pU);
        const roarU = smoothstepJS(0.45, 0.96, pU);
        goalX = 0.0;
        goalZ = 2.68;
        stanceW = 0.22;
        bodyYawT = 0.0;
        headYawGoal = Math.sin(timeSec * 14.0) * 0.025 * roarU;
        bodyPitchT = mix(0.04, mix(0.14, -0.10, roarU), coilU);
        headPitchGoal = mix(-0.04, mix(0.18, -0.46, roarU), coilU);
      } else {
        // ACT III & IV (0.696 -> 1.000): Head thrown back at cliff edge discharging everything into space -> robes stay at z = 2.68!
        stairPose = evaluateStairDescentPose(1.0);
        goalX = 0.0;
        goalZ = 2.68;
        stanceW = 0.22;
        bodyYawT = 0.0;
        headYawGoal = 0.0;
        bodyPitchT = -0.10;
        headPitchGoal = -0.44;
      }
    } else if (isSpeaking || isRoaring) {
      if (activePid === "umbra") {
        // Umbra: steps deliberately forward (+0.26m) toward the abyssal chasm edge!
        goalZ = -0.19;
        bodyYawT = -0.14;
        headYawGoal = -0.22;
      } else if (activePid === "sanguis") {
        // Sanguis (Haka): wide commanding warrior stance, leaning into the primal roar!
        goalZ = -0.26;
        stanceW = 0.205;
        bodyYawT = 0.12;
        bodyPitchT = isSpeaking ? (callP < 0.65 ? 0.10 : -0.06) : -0.10;
      } else if (activePid === "ignis") {
        // Ex Tenebris (Storm): pivots sideways & gazes high toward the ceiling storm rift!
        goalX = -0.10;
        goalZ = -0.34;
        bodyYawT = 0.34;
        headYawGoal = 0.44;
        headPitchGoal = -0.32;
        bodyPitchT = -0.08;
      } else if (activePid === "dominus") {
        // Veni Dominus: imperial left-to-right surveying turn across the saluting legion!
        goalZ = -0.30;
        const sweep = isSpeaking ? mix(-0.46, 0.46, callP) : 0.0;
        bodyYawT = sweep;
        headYawGoal = sweep * 1.25;
      } else if (activePid === "mors") {
        // Mors Invicta: deep solemn bow inward during call -> majestic rise during response!
        goalZ = -0.40;
        bodyYawT = 0.0;
        headYawGoal = 0.0;
        bodyPitchT = isSpeaking ? 0.13 : -0.09;
        headPitchGoal = isSpeaking ? 0.14 : -0.22;
      }
    }
    const bodyRollT = stairPose ? stairPose.stepRoll : (-bodyYawT * 0.08);

    // Deterministic audio-clock stair walk during Finale (always matches 7-step biomechanical foot plan!),
    // with dignified rate-limited walking speed on normal rituals & returns!
    if (isFinale || isAftermath) {
      walkPosZ = goalZ;
    } else {
      const dzWalk = goalZ - walkPosZ;
      const maxDz = 0.98 * dt;
      walkPosZ += clamp(dzWalk, -maxDz, maxDz);
    }

    // During stairPose (Finale), lock pelvis X/Y/Z directly to the smooth biomechanical stair COM so torso & skirt
    // can NEVER lag behind or separate from the planted feet/shins even during low-FPS frames!
    let sorcPosX, sorcPosZ;
    if (stairPose) {
      sorcPosX = stairPose.comX;
      sorcPosZ = stairPose.comZ;
      rigSprings.bodyX.v = sorcPosX; rigSprings.bodyX.vel = 0;
      rigSprings.bodyZ.v = sorcPosZ; rigSprings.bodyZ.vel = 0;
    } else {
      sorcPosX = stepSpring(rigSprings.bodyX, goalX, 8.0, 5.8, dt);
      sorcPosZ = stepSpring(rigSprings.bodyZ, walkPosZ, 16.0, 8.2, dt);
    }
    // Loose, weighty Euphoria under-damped joint springs while walking down stairs (soft follow-through, ZERO robotic stiffness!)
    const walkLoose = finaleWalking;
    zealotBodyYaw   = stepSpring(rigSprings.bodyYaw,   bodyYawT,      walkLoose ? 6.4 : 10.5, walkLoose ? 3.4 : 6.5, dt);
    const bodyPitch = stepSpring(rigSprings.bodyPitch, bodyPitchT,    walkLoose ? 6.8 : 11.0, walkLoose ? 3.6 : 6.6, dt);
    const bodyRoll  = stepSpring(rigSprings.bodyRoll,  bodyRollT,     walkLoose ? 6.2 : 11.5, walkLoose ? 3.2 : 6.8, dt);

    zealotHeadYaw   = stepSpring(rigSprings.headYaw,   headYawGoal,   walkLoose ? 5.6 : 11.5, walkLoose ? 3.0 : 6.8, dt);
    zealotHeadPitch = stepSpring(rigSprings.headPitch, headPitchGoal, walkLoose ? 5.8 : 10.5, walkLoose ? 3.1 : 6.5, dt);
    // Vestibular head stabilization: head gently counter-levels against body roll while descending steps!
    const headRollT = walkLoose ? (-bodyRoll * 0.68 - zealotBodyYaw * 0.08) : (-zealotBodyYaw * 0.10);
    const headRoll  = stepSpring(rigSprings.headRoll,  headRollT,     walkLoose ? 5.5 : 9.0,  walkLoose ? 3.0 : 6.0, dt);

    // --- BIOMECHANICAL PLANTED-FOOT & STAIR-DESCENT CONTROLLER ---
    let stepShiftX = 0;
    let stepBobY = 0;
    let sorcPosY;

    if (stairPose) {
      // Exact foot-driven stair descent + soft gravity-absorption pelvis spring bounce (weighty knee cushion, ZERO separation!)
      sorcFeet[0].x = stairPose.fL.x; sorcFeet[0].z = stairPose.fL.z; sorcFeet[0].worldY = stairPose.fL.y;
      sorcFeet[0].yaw = stairPose.fL.yaw; sorcFeet[0].pitch = stairPose.fL.pitch; sorcFeet[0].stepping = false;
      sorcFeet[1].x = stairPose.fR.x; sorcFeet[1].z = stairPose.fR.z; sorcFeet[1].worldY = stairPose.fR.y;
      sorcFeet[1].yaw = stairPose.fR.yaw; sorcFeet[1].pitch = stairPose.fR.pitch; sorcFeet[1].stepping = false;
      const bounceY = stepSpring(rigSprings.pelvisBounce, stairPose.bounceGoal || 0, 22.0, 5.2, dt);
      sorcPosY = stairPose.comY + clamp(bounceY, -0.065, 0.035);
      rigSprings.bodyY.v = sorcPosY; rigSprings.bodyY.vel = 0;
    } else {
      const isWalkingLong = Math.abs(goalZ - sorcPosZ) > 0.22 || Math.abs(sorcFeet[0].z - sorcPosZ) > 0.24 || Math.abs(sorcFeet[1].z - sorcPosZ) > 0.24;
      const anyStepping = sorcFeet[0].stepping || sorcFeet[1].stepping;
      if (!anyStepping && timeSec >= nextFootStepTime) {
        let bestIdx = -1;
        let bestScore = 0;
        for (let i = 0; i < 2; i++) {
          const f = sorcFeet[i];
          const targetPose = idealFootPose(f.side, zealotBodyYaw, sorcPosX, sorcPosZ, stanceW);
          const angErr = Math.abs(wrapAng(targetPose.yaw - f.yaw));
          const posErr = Math.hypot(targetPose.x - f.x, targetPose.z - f.z);
          const isTrailing = (lastSteppedSide !== 0 && f.side !== lastSteppedSide);
          const trigAng = isTrailing ? 0.065 : 0.135;
          const trigPos = isWalkingLong ? 0.035 : (isTrailing ? 0.025 : 0.055);
          if (angErr > trigAng || posErr > trigPos) {
            const score = angErr + posErr * 2.1 + (isTrailing ? 0.16 : 0.0);
            if (score > bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
        }
        if (bestIdx >= 0) {
          const f = sorcFeet[bestIdx];
          const targetPose = idealFootPose(f.side, zealotBodyYaw, sorcPosX, sorcPosZ, stanceW);
          const walkDirZ = Math.sign(goalZ - sorcPosZ);
          let destX = targetPose.x;
          let destZ = targetPose.z + (isWalkingLong ? walkDirZ * 0.22 : 0.0);
          const dStep = Math.hypot(destX - f.x, destZ - f.z);
          if (dStep > 0.62) {
            const sc = 0.62 / dStep;
            destX = f.x + (destX - f.x) * sc;
            destZ = f.z + (destZ - f.z) * sc;
          }
          f.stepping = true;
          f.startTime = timeSec;
          f.dur = isWalkingLong ? 0.24 : 0.36;
          f.fromX = f.x; f.fromZ = f.z; f.fromY = getDaisFloorY(f.z); f.fromYaw = f.yaw;
          f.toX = destX; f.toZ = destZ; f.toY = getDaisFloorY(destZ); f.toYaw = targetPose.yaw;
        }
      }
      for (let i = 0; i < 2; i++) {
        const f = sorcFeet[i];
        if (f.stepping) {
          const p = clamp((timeSec - f.startTime) / f.dur, 0, 1);
          const u = p * p * (3 - 2 * p);
          f.x = mix(f.fromX, f.toX, u);
          f.z = mix(f.fromZ, f.toZ, u);
          f.yaw = f.fromYaw + wrapAng(f.toYaw - f.fromYaw) * u;
          const arc = Math.sin(Math.PI * p);
          const baseY = mix(f.fromY, f.toY, u);
          const clearY = Math.max(f.fromY, f.toY) + 0.095;
          f.worldY = mix(baseY, clearY, arc);
          f.liftY = Math.max(0, f.worldY - baseY);
          f.pitch = arc * 0.26 - Math.sin(Math.PI * 2 * p) * 0.06;
          stepShiftX = -f.side * arc * 0.028;
          stepBobY = arc * 0.016;
          if (p >= 1) {
            f.x = f.toX; f.z = f.toZ; f.yaw = f.toYaw;
            f.worldY = f.toY; f.liftY = 0; f.pitch = 0; f.stepping = false;
            lastSteppedSide = f.side;
            nextFootStepTime = timeSec + (isWalkingLong ? 0.03 : 0.14);
          }
        } else {
          const tp = idealFootPose(f.side, zealotBodyYaw, sorcPosX, sorcPosZ, stanceW);
          const dzFoot = tp.z - f.z;
          if (Math.abs(dzFoot) > 0.42) {
            f.z = tp.z - Math.sign(dzFoot) * 0.42;
            f.x = mix(f.x, tp.x, 0.35);
          }
          f.worldY = getDaisFloorY(f.z);
        }
      }
      const feetAvgY = (sorcFeet[0].worldY + sorcFeet[1].worldY) * 0.5;
      const targetBodyY = mix(getDaisFloorY(sorcPosZ), feetAvgY, 0.60);
      sorcPosY = stepSpring(rigSprings.bodyY, targetBodyY, 26.0, 9.6, dt);
    }
    const bootLWorld = mat4TRS(sorcFeet[0].x, sorcFeet[0].worldY, sorcFeet[0].z, sorcFeet[0].pitch, sorcFeet[0].yaw, 0, 1.06, 1.18, 1.06);
    const bootRWorld = mat4TRS(sorcFeet[1].x, sorcFeet[1].worldY, sorcFeet[1].z, sorcFeet[1].pitch, sorcFeet[1].yaw, 0, 1.06, 1.18, 1.06);

    const breathY = Math.sin(timeSec * 0.72) * 0.007;
    const sorcBaseMat = mat4TRS(sorcPosX + stepShiftX, sorcPosY + breathY + stepBobY, sorcPosZ, bodyPitch, zealotBodyYaw, bodyRoll, 1.06, 1.18, 1.06);

    // Live Analytical 2-Bone Leg IK (exact standing hip->ankle = 0.94m vs L1=0.485 + L2=0.475 = 0.96m -> tall straight
    // imperial stance at rest, natural knee flex on steps!) driving both draped trouser shin bones & skirt colliders!
    const fwdX = Math.sin(zealotBodyYaw);
    const fwdZ = Math.cos(zealotBodyYaw);
    const hipLW = mat4TransformPt(sorcBaseMat, [-0.14, 0.88, -0.01]);
    const hipRW = mat4TransformPt(sorcBaseMat, [ 0.14, 0.88, -0.01]);
    const ankleLW = [
      sorcFeet[0].x - Math.sin(sorcFeet[0].yaw) * 0.016,
      sorcFeet[0].worldY + 0.10,
      sorcFeet[0].z - Math.cos(sorcFeet[0].yaw) * 0.016,
    ];
    const ankleRW = [
      sorcFeet[1].x - Math.sin(sorcFeet[1].yaw) * 0.016,
      sorcFeet[1].worldY + 0.10,
      sorcFeet[1].z - Math.cos(sorcFeet[1].yaw) * 0.016,
    ];
    const kneePoleL = [hipLW[0] + fwdX * 0.85 - fwdZ * 0.08, hipLW[1] - 0.30, hipLW[2] + fwdZ * 0.85 + fwdX * 0.08];
    const kneePoleR = [hipRW[0] + fwdX * 0.85 + fwdZ * 0.08, hipRW[1] - 0.30, hipRW[2] + fwdZ * 0.85 - fwdX * 0.08];
    const solLegL = solveTwoBoneIK(hipLW, ankleLW, kneePoleL, 0.485, 0.475);
    const solLegR = solveTwoBoneIK(hipRW, ankleRW, kneePoleR, 0.485, 0.475);
    const shinLWorld = mat4AimBone(ankleLW, solLegL.elbow, [fwdX, 0.18, fwdZ]);
    const shinRWorld = mat4AimBone(ankleRW, solLegR.elbow, [fwdX, 0.18, fwdZ]);
    const legL = {
      hipW: hipLW, kneeW: solLegL.elbow, ankleW: ankleLW,
      foot: { x: sorcFeet[0].x, y: sorcFeet[0].worldY, z: sorcFeet[0].z, yaw: sorcFeet[0].yaw },
    };
    const legR = {
      hipW: hipRW, kneeW: solLegR.elbow, ankleW: ankleRW,
      foot: { x: sorcFeet[1].x, y: sorcFeet[1].worldY, z: sorcFeet[1].z, yaw: sorcFeet[1].yaw },
    };

    const headLocal = mat4TRS(0.0, 1.65, 0.005, zealotHeadPitch, zealotHeadYaw - zealotBodyYaw, headRoll, 1, 1, 1);
    const headWorldMat = mat4Mul(sorcBaseMat, headLocal);

    // --- DISTINCT PER-RITUAL 2-BONE IK HAND CHOREOGRAPHY + 3-ACT FINALE GESTURES! ---
    const lookL = clamp(-zealotHeadYaw * 1.3, 0, 1);
    const lookR = clamp( zealotHeadYaw * 1.3, 0, 1);
    let tLX, tLY, tLZ, tRX, tRY, tRZ;
    let tLWP, tLWR, tRWP, tRWR;

    if (isFinale) {
      if (finaleWalking) {
        // ACT I DESCENT: Regal, commanding imperial preaching poise (slow rising ceremonial hands as he glides down the stairs —
        // ZERO jogging arm-swing!)
        const walkU = clamp(fProg / 0.221, 0, 1);
        const preach = smoothstepJS(0.15, 0.95, walkU);
        const surge = clamp(sorcSmooth * 0.65, 0, 1);
        const breath = Math.sin(timeSec * 1.2) * 0.018;
        tLX = mix(-0.30, -0.40, preach) - surge * 0.05;
        tLY = mix( 1.02,  1.24, preach) + surge * 0.11 + breath;
        tLZ = mix( 0.24,  0.40, preach) + surge * 0.04;
        tRX = mix( 0.30,  0.40, preach) + surge * 0.05;
        tRY = mix( 1.00,  1.22, preach) + surge * 0.11 - breath;
        tRZ = mix( 0.24,  0.40, preach) + surge * 0.04;
        tLWP = mix(-0.14, -0.32, preach); tLWR = mix(-1.26, -0.58, preach);
        tRWP = mix(-0.14, -0.32, preach); tRWR = mix( 1.26,  0.58, preach);
      } else if (finaleHarvesting) {
        // ACT II SOUL HARVEST (0.221 -> 0.597): Outstretched forward palms siphoning Exegol turquoise life-force cones
        // from all 70 sectors across 5 tiers until the very last soul drains in!
        const chg = clamp((fProg - 0.221) / 0.376, 0, 1);
        const reachOut = smoothstepJS(0.0, 0.14, chg);
        tLX = mix(-0.36, -0.48, reachOut);
        tLY = mix( 1.00,  1.45, reachOut) + Math.sin(timeSec * 2.0) * 0.025;
        tLZ = mix( 0.22,  0.56, reachOut);
        tRX = mix( 0.36,  0.48, reachOut);
        tRY = mix( 1.00,  1.45, reachOut) + Math.cos(timeSec * 1.9) * 0.025;
        tRZ = mix( 0.22,  0.56, reachOut);
        tLWP = -0.36; tLWR = mix(-1.10, -0.35, reachOut);
        tRWP = -0.36; tRWR = mix( 1.10,  0.35, reachOut);
      } else if (finalePreparing) {
        // ACT II-B GATHERING & PRIMAL BEAST ROAR (0.597 -> 0.696):
        // Draws both palms tightly inward over his chest compressing 10,000 souls (0.597..0.642),
        // then thrusts BOTH trembling electrified arms powerfully skyward while roaring like a beast (0.642..0.696)!
        const pU = clamp((fProg - 0.597) / 0.099, 0, 1);
        const pullU = smoothstepJS(0.0, 0.40, pU);
        const liftU = smoothstepJS(0.45, 0.98, pU);
        const tremor = Math.sin(timeSec * 28.0) * 0.016 * (0.4 + liftU * 0.6);
        tLX = mix(-0.48, mix(-0.18, -0.42, liftU), pullU) + tremor;
        tLY = mix( 1.45, mix( 1.22,  1.98, liftU), pullU);
        tLZ = mix( 0.56, mix( 0.34,  0.24, liftU), pullU);
        tRX = mix( 0.48, mix( 0.18,  0.42, liftU), pullU) - tremor;
        tRY = mix( 1.45, mix( 1.22,  1.98, liftU), pullU);
        tRZ = mix( 0.56, mix( 0.34,  0.24, liftU), pullU);
        tLWP = mix(-0.36, mix(-0.22, -0.68, liftU), pullU);
        tLWR = mix(-0.35, mix(-1.35, -0.25, liftU), pullU);
        tRWP = mix(-0.36, mix(-0.22, -0.68, liftU), pullU);
        tRWR = mix( 0.35, mix( 1.35,  0.25, liftU), pullU);
      } else {
        // ACT III COSMIC DISCHARGE: BOTH ARMS THROWN HIGH ABOVE HEAD BLASTING ALL 10,000 SOULS INTO OUTER SPACE!
        const surge = 0.6 + finaleEruptAmt * 0.4;
        tLX = -0.40 - surge * 0.08;
        tLY =  1.98 + surge * 0.06 + Math.sin(timeSec * 2.6) * 0.02;
        tLZ =  0.24;
        tRX =  0.40 + surge * 0.08;
        tRY =  1.98 + surge * 0.06 + Math.cos(timeSec * 2.4) * 0.02;
        tRZ =  0.24;
        tLWP = -0.68; tLWR = -0.25;
        tRWP = -0.68; tRWR =  0.25;
      }
    } else if (isSpeaking) {
      const surge = clamp(sorcSmooth * 0.85, 0, 1);
      if (activePid === "sanguis") {
        // Sanguis (Haka): draws both fists tightly to chest, then FLINGS ARMS WIDE OPEN on climax!
        const fling = smoothstepJS(0.52, 0.82, callP);
        tLX = mix(-0.16, -0.60, fling); tLY = mix(1.18, 1.46, fling); tLZ = mix(0.32, 0.24, fling);
        tRX = mix( 0.16,  0.60, fling); tRY = mix(1.18, 1.46, fling); tRZ = mix(0.32, 0.24, fling);
        tLWP = -0.18; tLWR = mix(-1.40, -0.50, fling);
        tRWP = -0.18; tRWR = mix( 1.40,  0.50, fling);
      } else if (activePid === "ignis") {
        // Ex Tenebris: RIGHT ARM REACHES HIGH TO SUMMON THE STORM while left hand stays low & poised!
        tLX = -0.32; tLY = 0.98; tLZ = 0.22;
        tRX =  0.34 + surge * 0.10; tRY = 1.88 + surge * 0.08; tRZ = 0.26;
        tLWP = -0.10; tLWR = -1.30;
        tRWP = -0.58; tRWR =  0.35;
      } else if (activePid === "dominus") {
        // Veni Dominus: alternates majestic imperial left-hand -> right-hand salute matching his sweeping gaze!
        const leftUp = 1.0 - callP;
        const rightUp = callP;
        tLX = -0.32 - leftUp * 0.26;  tLY = 0.98 + leftUp * 0.44;  tLZ = 0.22 + leftUp * 0.24;
        tRX =  0.32 + rightUp * 0.26; tRY = 0.98 + rightUp * 0.44; tRZ = 0.22 + rightUp * 0.24;
        tLWP = -0.14 - leftUp * 0.20;  tLWR = -1.20 + leftUp * 0.55;
        tRWP = -0.14 - rightUp * 0.20; tRWR =  1.20 - rightUp * 0.55;
      } else if (activePid === "mors") {
        // Mors Invicta: solemn inward clasp low over silver belt clasp before rising!
        tLX = -0.17; tLY = 1.02 + surge * 0.12; tLZ = 0.34;
        tRX =  0.17; tRY = 1.02 + surge * 0.12; tRZ = 0.34;
        tLWP = -0.12; tLWR = -1.35;
        tRWP = -0.12; tRWR =  1.35;
      } else {
        // Umbra Aeterna: regal left-hand outward sweep commanding silence over the abyss!
        tLX = -0.44 - surge * 0.16; tLY = 1.24 + surge * 0.18; tLZ = 0.34 + surge * 0.10;
        tRX =  0.30 + surge * 0.08; tRY = 1.04 + surge * 0.12; tRZ = 0.24 + surge * 0.08;
        tLWP = -0.18 - surge * 0.14; tLWR = -0.88 + surge * 0.30;
        tRWP = -0.12; tRWR = 1.25;
      }
    } else if (isRoaring) {
      // Calm triumphant dominion welcoming the 10,000-voice stadium roar (higher crucifix open arms on Mors & Sanguis!)
      const swell = 0.45 + crowdSmooth * 0.55;
      const highBonus = (activePid === "mors" || activePid === "sanguis") ? 0.24 : 0.0;
      tLX = -0.52 - swell * 0.10;
      tLY =  1.38 + highBonus + swell * 0.18;
      tLZ =  0.26 + swell * 0.06;
      tRX =  0.52 + swell * 0.10;
      tRY =  1.38 + highBonus + swell * 0.18;
      tRZ =  0.26 + swell * 0.06;
      tLWP = -0.22 - highBonus * 0.5; tLWR = -0.52;
      tRWP = -0.22 - highBonus * 0.5; tRWR =  0.52;
    } else {
      // Relaxed, composed ancient monastic stance (calm slow breathing, steady poised hands!)
      const slowSway = Math.sin(timeSec * 0.55) * 0.014;
      tLX = -0.29 - lookL * 0.12 + slowSway;
      tLY =  0.96 + lookL * 0.14;
      tLZ =  0.19 + lookL * 0.12;
      tRX =  0.29 + lookR * 0.12 - slowSway;
      tRY =  0.95 + lookR * 0.14;
      tRZ =  0.19 + lookR * 0.12;
      tLWP = -0.10 - lookL * 0.10; tLWR = -1.32 + lookL * 0.30;
      tRWP = -0.10 - lookR * 0.10; tRWR =  1.32 - lookR * 0.30;
    }

    // Loose pendulum springs during stair walk (organic follow-through!), tight commanding springs during channeling!
    const hK = finaleWalking ? 7.0 : (isFinale ? 14.0 : 9.5);
    const hC = finaleWalking ? 3.5 : (isFinale ? 6.8  : 6.2);
    const lTarget = [
      stepSpring(rigSprings.lHandX, tLX, hK, hC, dt),
      stepSpring(rigSprings.lHandY, tLY, hK, hC, dt),
      stepSpring(rigSprings.lHandZ, tLZ, hK, hC, dt),
    ];
    const rTarget = [
      stepSpring(rigSprings.rHandX, tRX, hK, hC, dt),
      stepSpring(rigSprings.rHandY, tRY, hK, hC, dt),
      stepSpring(rigSprings.rHandZ, tRZ, hK, hC, dt),
    ];
    const wK = finaleWalking ? 5.4 : 12.0;
    const wC = finaleWalking ? 2.8 : 6.4;
    const lWP = stepSpring(rigSprings.lWristPitch, tLWP, wK, wC, dt);
    const lWR = stepSpring(rigSprings.lWristRoll,  tLWR, wK, wC, dt);
    const rWP = stepSpring(rigSprings.rWristPitch, tRWP, wK, wC, dt);
    const rWR = stepSpring(rigSprings.rWristRoll,  tRWR, wK, wC, dt);

    const L1 = 0.36, L2 = 0.32;
    const shL = [-0.23, 1.38, -0.01];
    const shR = [ 0.23, 1.38, -0.01];
    const poleL = [-0.62, 0.92, -0.22]; // natural outward-downward-back elbow pole!
    const poleR = [ 0.62, 0.92, -0.22];

    const solL = solveTwoBoneIK(shL, lTarget, poleL, L1, L2);
    const solR = solveTwoBoneIK(shR, rTarget, poleR, L1, L2);

    const aimForeL = mat4AimBone(solL.elbow, solL.wrist, [0, 1, 0]);
    const aimForeR = mat4AimBone(solR.elbow, solR.wrist, [0, 1, 0]);
    const upperLWorld   = mat4Mul(sorcBaseMat, mat4AimBone(shL, solL.elbow, [0, 1, 0]));
    const forearmLWorld = mat4Mul(sorcBaseMat, aimForeL);
    // Apply anatomical forearm pronation/supination roll FIRST around +Z, then flexion/extension pitch around local palm X!
    const handLWorld    = mat4Mul(sorcBaseMat, mat4Mul(aimForeL, mat4Mul(mat4TRS(0, 0, L2 - 0.02, 0, 0, lWR, 1, 1, 1), mat4TRS(0, 0, 0, lWP, 0, 0, 1, 1, 1))));

    const upperRWorld   = mat4Mul(sorcBaseMat, mat4AimBone(shR, solR.elbow, [0, 1, 0]));
    const forearmRWorld = mat4Mul(sorcBaseMat, aimForeR);
    const handRWorld    = mat4Mul(sorcBaseMat, mat4Mul(aimForeR, mat4Mul(mat4TRS(0, 0, L2 - 0.02, 0, 0, rWR, 1, 1, 1), mat4TRS(0, 0, 0, rWP, 0, 0, 1, 1, 1))));

    const ikL = {
      upperMat: upperLWorld,
      forearmMat: forearmLWorld,
      shoulderW: mat4TransformPt(sorcBaseMat, shL),
      elbowW:    mat4TransformPt(sorcBaseMat, solL.elbow),
      wristW:    mat4TransformPt(sorcBaseMat, solL.wrist),
    };
    const ikR = {
      upperMat: upperRWorld,
      forearmMat: forearmRWorld,
      shoulderW: mat4TransformPt(sorcBaseMat, shR),
      elbowW:    mat4TransformPt(sorcBaseMat, solR.elbow),
      wristW:    mat4TransformPt(sorcBaseMat, solR.wrist),
    };

    const idMat = mat4Identity();
    const clothEnergy = 0.35 + storm * 0.45 + sorcSmooth * 0.55;

    // Heavily smoothed cultist stadium wave envelopes (GRADUAL build from hushed awe -> tension -> full ecstatic frenzy!)
    const targetCallBow = (tel.phase === "call" || tel.phase === "recording")
      ? 0.85
      : (finaleWalking ? 0.55 * (1.0 - fProg / 0.221) : 0.0);
    const targetChantRaise = isFinale
      ? finaleEcstasy
      : ((tel.phase === "wave" || tel.phase === "response") ? 1.0 : (tel.phase === "decay" ? 0.25 : 0.0));
    cultistBowSmooth   += (targetCallBow - cultistBowSmooth) * Math.min(1, dt * 2.1);
    cultistChantSmooth += (targetChantRaise - cultistChantSmooth) * Math.min(1, dt * (targetChantRaise > cultistChantSmooth ? 1.75 : 1.25));
    cultistSwellSmooth += (Math.max(crowdSmooth, finaleEcstasy) - cultistSwellSmooth) * Math.min(1, dt * 1.55);

    // Step full-habit aerodynamic Verlet cloth physics — with live 2-bone Leg IK knee colliders & Vaporization collapse!
    clothSim.update(
      { body: sorcBaseMat, head: headWorldMat, ikL, ikR, legL, legR },
      timeSec,
      Math.max(0.004, dt),
      isAftermath ? 0.28 : (storm + finaleChargeAmt * 0.55 + finaleEruptAmt * 1.05),
      isAftermath ? 0.0 : (crowdSmooth * 1.15 + sorcSmooth * 0.65 + lightning * 0.55 + finaleEruptAmt * 1.55),
      sorcererVaporized
    );

    // Reset per-frame perf counters
    perfStats.drawCalls = 0;
    perfStats.triangles = 0;
    perfStats.fxBytesUploaded = 0;
    const drawMesh = (m) => {
      gl.bindVertexArray(m.vao);
      gl.drawElements(gl.TRIANGLES, m.ic, gl.UNSIGNED_SHORT, 0);
      perfStats.drawCalls++;
      perfStats.triangles += m.ic / 3;
    };

    // --- PASS 0: 1024x1024 Hardware PCF Shadow Depth Pass (cached uniforms — ZERO driver lookups!) ---
    if (ready && gpuMeshes) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.colorMask(false, false, false, false);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      gl.useProgram(shadowProg);
      gl.vertexAttrib3f(7, 0, 0, 0);
      gl.uniformMatrix4fv(U.shadow.uLightViewProj, false, lightViewProj);
      gl.uniform1f(U.shadow.uTime, timeSec);
      gl.uniform1f(U.shadow.uClothEnergy, clothEnergy);
      const sModelLoc = U.shadow.uModel;
      const sWaveLoc = U.shadow.uUseGpuWave;
      const sMorphLoc = U.shadow.uMorphWeight;

      gl.uniform1f(sWaveLoc, 0.0);
      gl.uniform1f(sMorphLoc, 0.0);
      gl.uniformMatrix4fv(sModelLoc, false, idMat);
      drawMesh(gpuMeshes.throne);

      if (!sorcererVaporized) {
        gl.uniform1f(sWaveLoc, 1.0);
        gl.uniformMatrix4fv(sModelLoc, false, sorcBaseMat);
        drawMesh(gpuMeshes.sorcBody);

        gl.uniform1f(sWaveLoc, 0.0);
        gl.uniformMatrix4fv(sModelLoc, false, bootLWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(sModelLoc, false, bootRWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(sModelLoc, false, shinLWorld); drawMesh(gpuMeshes.sorcShin);
        gl.uniformMatrix4fv(sModelLoc, false, shinRWorld); drawMesh(gpuMeshes.sorcShin);

        gl.uniform1f(sMorphLoc, jawOpenSmooth);
        gl.uniformMatrix4fv(sModelLoc, false, headWorldMat); drawMesh(gpuMeshes.sorcHead);

        gl.uniform1f(sMorphLoc, 0.0);
        gl.uniformMatrix4fv(sModelLoc, false, upperLWorld);   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(sModelLoc, false, upperRWorld);   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(sModelLoc, false, forearmLWorld); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(sModelLoc, false, forearmRWorld); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(sModelLoc, false, handLWorld);    drawMesh(gpuMeshes.sorcHandL);
        gl.uniformMatrix4fv(sModelLoc, false, handRWorld);    drawMesh(gpuMeshes.sorcHandR);
      }

      gl.uniform1f(sWaveLoc, 0.0);
      gl.uniform1f(sMorphLoc, 0.0);
      gl.uniformMatrix4fv(sModelLoc, false, idMat);
      drawMesh(clothSim);

      gl.colorMask(true, true, true, true);
    }

    // --- PASS 1: Render 3D Cathedral Scene to Offscreen FBO ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.002, 0.004, 0.008, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1A. World-Locked Nocturnal Starry Sky visible through the parted stone cathedral dome!
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(bgProg);
    gl.uniform1f(U.bg.uTime, timeSec);
    gl.uniform1f(U.bg.uLightning, lightning);
    gl.uniform1f(U.bg.uCrowd, crowdSmooth);
    gl.uniform1f(U.bg.uSorc, sorcSmooth);
    gl.uniform3fv(U.bg.uCamFwd, camFwd);
    gl.uniform3fv(U.bg.uCamRight, camRight);
    gl.uniform3fv(U.bg.uCamUp, camUp);
    gl.uniform1f(U.bg.uAspect, aspect);
    gl.uniform1f(U.bg.uTanHalfFov, Math.tan(fovRad * 0.5));
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perfStats.drawCalls++;

    // 1B. Sculpted Blender 3D Meshes + Nano Banana 3 Basalt PBR + Real PCF Shadows + 2-Tier Cultist LOD!
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);

    // Act IV-A Sorcerer Spirit Ascension progress (0.873 -> 0.955, ~3.1s final chord!)
    const ascendAge = finaleVaporizing ? clamp((fProg - 0.873) / 0.082, 0, 1) : -1.0;
    const ascendAlpha = (ascendAge > 0.0 && ascendAge < 1.0)
      ? Math.sin(Math.min(1.0, ascendAge / 0.14) * Math.PI * 0.5) * Math.pow(1.0 - ascendAge, 1.15)
      : 0.0;
    const ascendLiftY = (ascendAge > 0.0) ? (0.35 + Math.pow(ascendAge, 0.78) * 3.45) : 0.0;

    // Upgrade #7: Live Dynamic Cyan Energy Point Light at Sorcerer's palms / singularity / ascending spirit!
    let energyLightPos = [sorcPosX, sorcPosY + 1.55, sorcPosZ + 0.25];
    let energyLightPower = 0.0;
    if (isFinale) {
      if (finaleHarvesting) energyLightPower = harvestAmt * 1.15;
      else if (finalePreparing) energyLightPower = 1.10 + prepProg * 0.65;
      else if (finaleErupting) {
        energyLightPos = [sorcPosX, sorcPosY + 2.6, sorcPosZ + 0.15];
        energyLightPower = 1.65 + 0.25 * Math.sin(timeSec * 33.0);
      } else if (ascendAlpha > 0.02) {
        energyLightPos = [sorcPosX, sorcPosY + 1.45 + ascendLiftY, sorcPosZ];
        energyLightPower = ascendAlpha * 1.55;
      }
    }

    if (ready && gpuMeshes) {
      gl.useProgram(sceneProg);
      gl.uniformMatrix4fv(U.scene.uViewProj, false, viewProj);
      gl.uniformMatrix4fv(U.scene.uLightViewProj, false, lightViewProj);
      gl.uniform3fv(U.scene.uCamPos, eye);
      gl.uniform3fv(U.scene.uKeyDir, KEY_DIR);
      const liveBoltPos = isFinale ? [sorcPosX, sorcPosY + 4.8, sorcPosZ] : [activeBoltPos[0], activeBoltPos[1] + 6.0, activeBoltPos[2]];
      gl.uniform3f(U.scene.uBoltPos, liveBoltPos[0], liveBoltPos[1], liveBoltPos[2]);
      gl.uniform1f(U.scene.uTime, timeSec);
      gl.uniform1f(U.scene.uLightning, lightning);
      gl.uniform1f(U.scene.uSorcLevel, sorcSmooth);
      gl.uniform1f(U.scene.uCrowdLevel, crowdSmooth);
      gl.uniform1f(U.scene.uWaveRadius, waveRadius);
      gl.uniform1f(U.scene.uWaveStrength, waveStrength);
      gl.uniform1f(U.scene.uCrowdRatio, crowdRatio);
      gl.uniform1f(U.scene.uClothEnergy, clothEnergy);
      gl.uniform4f(U.scene.uRitualState, cultistBowSmooth, cultistChantSmooth, zealotHeadYaw, clamp(cultistSwellSmooth * 1.35, 0, 1));
      gl.uniform4f(U.scene.uHarvestState, harvestWave, sorcGlow, vaporFlash, sorcPosY);
      gl.uniform4f(U.scene.uEnergyLight, energyLightPos[0], energyLightPos[1], energyLightPos[2], energyLightPower);
      gl.uniform1f(U.scene.uGhostAscend, 0.0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(U.scene.uShadowMap, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, basaltAlbTex);
      gl.uniform1i(U.scene.uBasaltAlbAO, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, basaltNrTex);
      gl.uniform1i(U.scene.uBasaltNormRough, 3);

      const uModelLoc = U.scene.uModel;
      const uInstLoc = U.scene.uInstanced;
      const uWaveLoc = U.scene.uUseGpuWave;
      const uMorphLoc = U.scene.uMorphWeight;
      gl.vertexAttrib3f(7, 0, 0, 0);
      gl.uniform1f(uMorphLoc, 0.0);

      gl.disable(gl.CULL_FACE);
      gl.uniform1f(uInstLoc, 0.0);
      gl.uniform1f(uWaveLoc, 0.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      drawMesh(gpuMeshes.stadium);

      gl.enable(gl.CULL_FACE);
      drawMesh(gpuMeshes.throne);

      gl.disable(gl.CULL_FACE);
      if (!sorcererVaporized) {
        gl.uniform1f(uWaveLoc, 1.0);
        gl.uniformMatrix4fv(uModelLoc, false, sorcBaseMat);
        drawMesh(gpuMeshes.sorcBody);

        gl.uniform1f(uWaveLoc, 0.0);
        gl.uniformMatrix4fv(uModelLoc, false, bootLWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(uModelLoc, false, bootRWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(uModelLoc, false, shinLWorld); drawMesh(gpuMeshes.sorcShin);
        gl.uniformMatrix4fv(uModelLoc, false, shinRWorld); drawMesh(gpuMeshes.sorcShin);

        gl.uniform1f(uMorphLoc, jawOpenSmooth);
        gl.uniformMatrix4fv(uModelLoc, false, headWorldMat); drawMesh(gpuMeshes.sorcHead);

        gl.uniform1f(uMorphLoc, 0.0);
        gl.uniformMatrix4fv(uModelLoc, false, upperLWorld);   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(uModelLoc, false, upperRWorld);   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(uModelLoc, false, forearmLWorld); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(uModelLoc, false, forearmRWorld); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(uModelLoc, false, handLWorld);    drawMesh(gpuMeshes.sorcHandL);
        gl.uniformMatrix4fv(uModelLoc, false, handRWorld);    drawMesh(gpuMeshes.sorcHandR);
      }

      // Live World-Space Verlet Cloth (collapses flat onto wet basalt steps after Vaporization!)
      gl.uniform1f(uWaveLoc, 0.0);
      gl.uniform1f(uMorphLoc, 0.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      drawMesh(clothSim);

      // 2-TIER DISTANCE CULTIST LOD (Tiers 1-2 = 808-tri Sculpted Monks; Tiers 3-5 = 90-tri Far LOD -> SAVES 2.9M TRIS/FRAME!)
      gl.enable(gl.CULL_FACE);
      gl.uniform1f(uInstLoc, 1.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      gl.bindVertexArray(gpuMeshes.cultistNear.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, gpuMeshes.cultistNear.ic, gl.UNSIGNED_SHORT, 0, cultistNearCount);
      perfStats.drawCalls++;
      perfStats.triangles += (gpuMeshes.cultistNear.ic / 3) * cultistNearCount;

      gl.bindVertexArray(gpuMeshes.cultistFar.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, gpuMeshes.cultistFar.ic, gl.UNSIGNED_SHORT, 0, cultistFarCount);
      perfStats.drawCalls++;
      perfStats.triangles += (gpuMeshes.cultistFar.ic / 3) * cultistFarCount;

      // Upgrade #5 (Act IV-A Final Chord): Luminous Translucent Ghostly Sorcerer Spirit Ascending Skyward Out of His Falling Cloak!
      if (ascendAlpha > 0.02) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.uniform1f(uInstLoc, 0.0);
        gl.uniform1f(uWaveLoc, 0.0);
        gl.uniform1f(U.scene.uGhostAscend, ascendAlpha);
        const ghostScale = 1.0 + ascendAge * 0.14;
        const ghostLiftMat = mat4TRS(0, ascendLiftY, 0, -0.18 * ascendAge, ascendAge * 0.35, 0, ghostScale, ghostScale, ghostScale);
        const gBase = mat4Mul(ghostLiftMat, sorcBaseMat);
        gl.uniformMatrix4fv(uModelLoc, false, gBase); drawMesh(gpuMeshes.sorcBody);
        gl.uniform1f(uMorphLoc, 0.85);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, headWorldMat)); drawMesh(gpuMeshes.sorcHead);
        gl.uniform1f(uMorphLoc, 0.0);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, upperLWorld));   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, upperRWorld));   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, forearmLWorld)); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, forearmRWorld)); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, handLWorld));    drawMesh(gpuMeshes.sorcHandL);
        gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(ghostLiftMat, handRWorld));    drawMesh(gpuMeshes.sorcHandR);
        gl.uniform1f(U.scene.uGhostAscend, 0.0);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
    }

    // 1C. Additive Cathedral God-Rays, Volumetric Mist, Organic Siphon Ectoplasm, Twin-Palm Helix & Ascension Vortex
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(fxProg);
    gl.uniform1f(U.fx.uTime, timeSec);
    gl.uniform3fv(U.fx.uCamPos, eye);

    drawFxBuffer(buildCathedralGodRays(camRight, timeSec, lightning, crowdSmooth), 3.0, viewProj, eye);
    drawFxBuffer(buildMistBillboards(camRight, camUp, timeSec, lightning, crowdSmooth, harvestAmt, [sorcPosX, sorcPosY, sorcPosZ]), 0.0, viewProj, eye);

    // GRAND FINALE: Organic S-Curved Ectoplasm Siphon Veils (Mode 4) + Twin-Palm Double-Helix + Ascension Vortex + Warm Amber Stone Sparks!
    if (isFinale && (finaleAmt > 0.02 || vaporBurst > 0.02)) {
      const palmLW = mat4TransformPt(handLWorld, [0.0, 0.02, 0.14]);
      const palmRW = mat4TransformPt(handRWorld, [0.0, 0.02, 0.14]);
      if (finaleHarvesting && harvestAmt > 0.02) {
        drawFxBuffer(buildExegolSoulSiphonVeils(timeSec, palmLW, palmRW, [sorcPosX, sorcPosY, sorcPosZ], harvestWave, harvestAmt, eye, heroCultists), 4.0, viewProj, eye);
      }
      if (ascendAge > 0.0 && ascendAge < 1.0) {
        drawFxBuffer(buildSorcererAscensionVortex(timeSec, [sorcPosX, sorcPosY, sorcPosZ], ascendAge, eye), 4.0, viewProj, eye);
      }
      drawFxBuffer(buildHandForceLightning(timeSec, palmLW, palmRW, clamp(finaleAmt * 1.25, 0, 1.45), fProg, eye, [sorcPosX, sorcPosY, sorcPosZ], harvestWave), 1.0, viewProj, eye);

      // Warm amber-gold stone sparks spraying where grounding bolts hit wet basalt steps in Acts II-D & III!
      const sparkPow = finalePreparing ? (0.55 + prepProg * 0.55) : (finaleErupting ? 1.15 : 0.0);
      if (sparkPow > 0.04) {
        drawFxBuffer(buildStoneImpactSparks(camRight, camUp, timeSec, [sorcPosX, sorcPosY, sorcPosZ], sparkPow), 2.0, viewProj, eye);
      }

      const orbVerts = [];
      if (!sorcererVaporized) {
        // Crisp compact glowing plasma cores at BOTH raised palms (never washes out silhouette!)
        const palmGlowAmt = clamp(finaleChargeAmt * 0.95 + finaleEruptAmt * 1.15, 0, 1.25);
        if (palmGlowAmt > 0.04) {
          const orbSz = 0.14 + palmGlowAmt * 0.18 + Math.sin(timeSec * 36.0) * 0.02;
          const rxO = [camRight[0] * orbSz, camRight[1] * orbSz, camRight[2] * orbSz];
          const uxO = [camUp[0] * orbSz, camUp[1] * orbSz, camUp[2] * orbSz];
          for (const pm of [palmLW, palmRW]) {
            const p00 = [pm[0] - rxO[0] - uxO[0], pm[1] - rxO[1] - uxO[1], pm[2] - rxO[2] - uxO[2]];
            const p10 = [pm[0] + rxO[0] - uxO[0], pm[1] + rxO[1] - uxO[1], pm[2] + rxO[2] - uxO[2]];
            const p11 = [pm[0] + rxO[0] + uxO[0], pm[1] + rxO[1] + uxO[1], pm[2] + rxO[2] + uxO[2]];
            const p01 = [pm[0] - rxO[0] + uxO[0], pm[1] - rxO[1] + uxO[1], pm[2] - rxO[2] + uxO[2]];
            const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
            for (const [pt, u, v] of q) orbVerts.push(pt[0], pt[1], pt[2], u, v, 0.72, 0.94, 1.0, palmGlowAmt);
          }
        }
        // Upgrade #4: Compact intense white-hot singularity orb between his hands in Act II-D (NO giant milky torso blob!)
        if (finalePreparing && finaleChargeAmt > 0.12) {
          const pulseC = 1.0 + 0.14 * Math.sin(timeSec * 28.0);
          const cSz = (0.34 + prepProg * 0.24) * pulseC;
          const rxC = [camRight[0] * cSz, camRight[1] * cSz, camRight[2] * cSz];
          const uxC = [camUp[0] * cSz, camUp[1] * cSz, camUp[2] * cSz];
          const ch = [(palmLW[0] + palmRW[0]) * 0.5, (palmLW[1] + palmRW[1]) * 0.5, (palmLW[2] + palmRW[2]) * 0.5 + 0.08];
          const p00 = [ch[0] - rxC[0] - uxC[0], ch[1] - rxC[1] - uxC[1], ch[2] - rxC[2] - uxC[2]];
          const p10 = [ch[0] + rxC[0] - uxC[0], ch[1] + rxC[1] - uxC[1], ch[2] + rxC[2] - uxC[2]];
          const p11 = [ch[0] + rxC[0] + uxC[0], ch[1] + rxC[1] + uxC[1], ch[2] + rxC[2] + uxC[2]];
          const p01 = [ch[0] - rxC[0] + uxC[0], ch[1] - rxC[1] + uxC[1], ch[2] - rxC[2] + uxC[2]];
          const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
          for (const [pt, u, v] of q) orbVerts.push(pt[0], pt[1], pt[2], u, v, 0.78, 0.96, 1.0, 1.25);
        }
      }
      if (vaporFlash > 0.06) {
        const vSz = 1.2 + (1.85 - vaporFlash) * 2.4;
        const rxV = [camRight[0] * vSz, camRight[1] * vSz, camRight[2] * vSz];
        const uxV = [camUp[0] * vSz, camUp[1] * vSz, camUp[2] * vSz];
        const vp = [sorcPosX, sorcPosY + 1.45 + ascendLiftY * 0.6, sorcPosZ];
        const p00 = [vp[0] - rxV[0] - uxV[0], vp[1] - rxV[1] - uxV[1], vp[2] - rxV[2] - uxV[2]];
        const p10 = [vp[0] + rxV[0] - uxV[0], vp[1] + rxV[1] - uxV[1], vp[2] + rxV[2] - uxV[2]];
        const p11 = [vp[0] + rxV[0] + uxV[0], vp[1] + rxV[1] + uxV[1], vp[2] + rxV[2] + uxV[2]];
        const p01 = [vp[0] - rxV[0] + uxV[0], vp[1] - rxV[1] + uxV[1], vp[2] - rxV[2] + uxV[2]];
        const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
        for (const [pt, u, v] of q) orbVerts.push(pt[0], pt[1], pt[2], u, v, 0.72, 0.95, 1.0, Math.min(1.25, vaporFlash * 0.85));
      }
      if (finaleEruptAmt > 0.15) {
        const rSz = 16.0 + finaleEruptAmt * 10.0;
        const rxR = [camRight[0] * rSz, camRight[1] * rSz, camRight[2] * rSz];
        const uxR = [camUp[0] * rSz, camUp[1] * rSz, camUp[2] * rSz];
        const hub = [0.0, 63.5, 0.8];
        const p00 = [hub[0] - rxR[0] - uxR[0], hub[1] - rxR[1] - uxR[1], hub[2] - rxR[2] - uxR[2]];
        const p10 = [hub[0] + rxR[0] - uxR[0], hub[1] + rxR[1] - uxR[1], hub[2] + rxR[2] - uxR[2]];
        const p11 = [hub[0] + rxR[0] + uxR[0], hub[1] + rxR[1] + uxR[1], hub[2] + rxR[2] + uxR[2]];
        const p01 = [hub[0] - rxR[0] + uxR[0], hub[1] - rxR[1] + uxR[1], hub[2] - rxR[2] + uxR[2]];
        const ra = clamp(finaleEruptAmt * 0.95, 0, 1.10);
        const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
        for (const [pt, u, v] of q) orbVerts.push(pt[0], pt[1], pt[2], u, v, 0.36, 0.68, 1.0, ra);
      }
      if (orbVerts.length) drawFxBuffer(new Float32Array(orbVerts), 2.0, viewProj, eye);
    }

    // Subtle rising spirit-smoke wisps curling off the empty crumpled robes during Aftermath (matches Shot 10!)
    if (isAftermath) {
      const wispVerts = [];
      for (let i = 0; i < 6; i++) {
        const life = ((timeSec * 0.24 + i / 6.0) % 1.0);
        const cx = Math.sin(timeSec * 0.8 + i * 2.1) * (0.14 + life * 0.32);
        const cy = 0.42 + life * 2.15;
        const cz = 2.48 + Math.cos(timeSec * 0.6 + i * 1.7) * (0.12 + life * 0.25);
        const szW = 0.28 + life * 0.42;
        const rx = [camRight[0] * szW, camRight[1] * szW, camRight[2] * szW];
        const ux = [camUp[0] * szW, camUp[1] * szW, camUp[2] * szW];
        const a = Math.sin(life * Math.PI) * 0.16;
        const q = [
          [[cx - rx[0] - ux[0], cy - rx[1] - ux[1], cz - rx[2] - ux[2]], 0, 0],
          [[cx + rx[0] - ux[0], cy + rx[1] - ux[1], cz + rx[2] - ux[2]], 1, 0],
          [[cx + rx[0] + ux[0], cy + rx[1] + ux[1], cz + rx[2] + ux[2]], 1, 1],
          [[cx - rx[0] - ux[0], cy - rx[1] - ux[1], cz - rx[2] - ux[2]], 0, 0],
          [[cx + rx[0] + ux[0], cy + rx[1] + ux[1], cz + rx[2] + ux[2]], 1, 1],
          [[cx - rx[0] + ux[0], cy - rx[1] + ux[1], cz - rx[2] + ux[2]], 0, 1],
        ];
        for (const [pt, u, v] of q) wispVerts.push(pt[0], pt[1], pt[2], u, v, 0.28, 0.72, 0.88, a);
      }
      drawFxBuffer(new Float32Array(wispVerts), 0.0, viewProj, eye);
    }

    if (!isFinale && lightning > 0.08) {
      drawFxBuffer(buildLightningRibbons(manualBoltSeed, clamp(lightning * 1.15, 0, 1.45), eye, activeBoltPos), 1.0, viewProj, eye);
      const fSz = 3.2 + lightning * 4.8;
      const rx = [camRight[0] * fSz, camRight[1] * fSz, camRight[2] * fSz];
      const ux = [camUp[0] * fSz, camUp[1] * fSz, camUp[2] * fSz];
      const cx = activeBoltPos[0], cy = activeBoltPos[1], cz = activeBoltPos[2];
      const p00 = [cx - rx[0] - ux[0], cy - rx[1] - ux[1], cz - rx[2] - ux[2]];
      const p10 = [cx + rx[0] - ux[0], cy + rx[1] - ux[1], cz + rx[2] - ux[2]];
      const p11 = [cx + rx[0] + ux[0], cy + rx[1] + ux[1], cz + rx[2] + ux[2]];
      const p01 = [cx - rx[0] + ux[0], cy - rx[1] + ux[1], cz - rx[2] + ux[2]];
      const fa = clamp(lightning * 0.95, 0, 1.2);
      const flare = new Float32Array([
        ...p00, 0, 0, 0.72, 0.92, 1.0, fa,
        ...p10, 1, 0, 0.72, 0.92, 1.0, fa,
        ...p11, 1, 1, 0.72, 0.92, 1.0, fa,
        ...p00, 0, 0, 0.72, 0.92, 1.0, fa,
        ...p11, 1, 1, 0.72, 0.92, 1.0, fa,
        ...p01, 0, 1, 0.72, 0.92, 1.0, fa,
      ]);
      drawFxBuffer(flare, 2.0, viewProj, eye);
    }

    if (waveStrength > 0.08 && waveRadius > 1.5) {
      const ringY = mix(1.4, 21.0, clamp((waveRadius - 18.0) / 50.0, 0, 1));
      drawFxBuffer(buildWaveRing(waveRadius, ringY, 1.65 + crowdSmooth * 1.5, waveStrength * 0.42, 0.25, 0.78, 1.0), 1.0, viewProj, eye);
    }

    drawFxBuffer(buildAshMotes(camRight, camUp, timeSec, sorcSmooth, crowdSmooth, 110, finaleEruptAmt, sorcPosZ, harvestAmt, vaporBurst), 2.0, viewProj, eye);

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // --- PASS 2A: Half-Res Depth-Aware 3D Raymarched Volumetric Chasm Fog (cached uniforms!) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, fogFbo);
    gl.viewport(0, 0, fogW, fogH);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(volFogProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fboDepthTex);
    gl.uniform1i(U.volFog.uDepth, 1);
    gl.uniform1f(U.volFog.uTime, timeSec);
    gl.uniform1f(U.volFog.uLightning, lightning);
    gl.uniform1f(U.volFog.uCrowd, crowdSmooth);
    gl.uniform1f(U.volFog.uSorc, sorcSmooth);
    gl.uniform1f(U.volFog.uWaveRadius, waveRadius);
    gl.uniform1f(U.volFog.uWaveStrength, waveStrength);
    gl.uniform3fv(U.volFog.uCamPos, eye);
    gl.uniform3fv(U.volFog.uCamFwd, camFwd);
    gl.uniform3fv(U.volFog.uCamRight, camRight);
    gl.uniform3fv(U.volFog.uCamUp, camUp);
    gl.uniform1f(U.volFog.uAspect, aspect);
    gl.uniform1f(U.volFog.uTanHalfFov, Math.tan(fovRad * 0.5));
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perfStats.drawCalls++;

    // --- PASS 2B: Bilinear Volumetric Fog Composite + Crisp Exegol Noir Bloom + Grade (cached uniforms!) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(postProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.uniform1i(U.post.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fogTex);
    gl.uniform1i(U.post.uVolFog, 1);
    gl.uniform2f(U.post.uTexel, 1.0 / w, 1.0 / h);
    gl.uniform1f(U.post.uTime, timeSec);
    gl.uniform1f(U.post.uLightning, lightning);
    gl.uniform1f(U.post.uCrowd, crowdSmooth);
    gl.uniform1f(U.post.uFinaleSurge, clamp(finaleSurge, 0, 1.3));
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perfStats.drawCalls++;
  }

  function dispose() {
    if (fbo) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(fboTex);
      gl.deleteTexture(fboDepthTex);
      gl.deleteFramebuffer(fogFbo);
      gl.deleteTexture(fogTex);
    }
    gl.deleteFramebuffer(shadowFbo);
    gl.deleteTexture(shadowTex);
    gl.deleteTexture(basaltAlbTex);
    gl.deleteTexture(basaltNrTex);
    gl.deleteProgram(bgProg);
    gl.deleteProgram(shadowProg);
    gl.deleteProgram(sceneProg);
    gl.deleteProgram(fxProg);
    gl.deleteProgram(volFogProg);
    gl.deleteProgram(postProg);
    clothSim.dispose();
    gl.deleteVertexArray(emptyVao);
    gl.deleteVertexArray(fxVao);
    gl.deleteBuffer(fxVbo);
    if (cultistNearBuf0) gl.deleteBuffer(cultistNearBuf0);
    if (cultistNearBuf1) gl.deleteBuffer(cultistNearBuf1);
    if (cultistFarBuf0) gl.deleteBuffer(cultistFarBuf0);
    if (cultistFarBuf1) gl.deleteBuffer(cultistFarBuf1);
    if (gpuMeshes) {
      for (const m of Object.values(gpuMeshes)) {
        gl.deleteVertexArray(m.vao);
        for (const b of m.bufs) gl.deleteBuffer(b);
      }
    }
  }

  return {
    readyPromise: loadPromise,
    isReady: () => ready,
    render,
    setCameraMode,
    getCameraMode: () => cameraMode,
    getCameraPose: () => liveCameraPose,
    getPerfStats: () => ({ ...perfStats }),
    orbitBy,
    zoomBy,
    nudgeCamera,
    flyFreeCamera,
    triggerVisualBolt,
    dispose,
  };
}
