// FX Lab: Citadel Choir (v2) — Real-Time WebGL2 70m Gothic Cathedral Cavern + GPU Cloth Simulation.
// Features:
//  - Real-time GPU vertex cloth simulation (multi-wave billowing wind + storm gusts + vocal shockwave
//    whipping the sorcerer's trailing cloak, robe hem, hanging wizard sleeves, and hood edges!)
//  - Procedural 3D world-space obsidian fracture, weathered cathedral stone & woven cloth micro-normals
//  - 6,000 GPU-instanced hooded cultists across 5 sweeping distant cathedral amphitheater tiers
//  - Soaring 70m Gothic vaulted cavern ribs, volumetric god-ray light shafts & 66m vertical lightning bolts
//  - ACES filmic bloom + cold abyssal color grade + film grain post-processing at 60 FPS

import { loadCitadelMeshes } from "./citadel-meshes.js?v=22";
import { createSorcererClothSim } from "./cloth-sim.js?v=24";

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
  // Round pinpoints only (no pixelated '+' diffraction crosses)
  return core * mag * tw;
}

void main() {
  // True 3D world view ray so stars stay anchored overhead as you orbit & tilt up at the parted dome!
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uAspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov));

  // Boiling Exegol storm-teal thunderclouds churning overhead through the parted cathedral rift (matches movie ref!)
  float skyMask = smoothstep(-0.08, 0.30, rd.y);
  vec2 skyUv = rd.xz / (1.0 + max(0.05, rd.y));
  vec3 col = mix(vec3(0.0003, 0.0010, 0.0014), vec3(0.0020, 0.0110, 0.0145), skyMask);

  float clouds1 = fbm(skyUv * 3.4 - vec2(uTime * 0.035, uTime * 0.018));
  float clouds2 = fbm(skyUv * 7.2 + vec2(clouds1 * 1.8 - uTime * 0.052, uTime * 0.026));
  float cloudThick = smoothstep(0.28, 0.78, clouds1 * 0.58 + clouds2 * 0.42);
  float backlitGap = smoothstep(0.62, 0.22, clouds1 * 0.65 + clouds2 * 0.35);

  // Sickly stormy Exegol teal-cyan cloud glow pouring down from the tempest above, broken by dark storm bellies!
  float zenith = smoothstep(0.38, 0.96, rd.y);
  col += vec3(0.014, 0.072, 0.088) * backlitGap * zenith * (0.65 + 0.35 * clouds2);
  col += vec3(0.003, 0.014, 0.018) * cloudThick * skyMask;

  // Blinding sheet-lightning storm clouds exploding overhead when thunder strikes or during cosmic eruption!
  float stormEdge = backlitGap * 0.75 + cloudThick * 0.35;
  float flash = uLightning * (0.28 + 0.95 * stormEdge) * skyMask;
  col += vec3(0.14, 0.56, 0.64) * flash * 1.35;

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
invariant gl_Position; // bit-exact depth between the spirit's depth pre-pass and its LEQUAL colour pass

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
uniform float uBoltAwe;     // Smoothly damped crowd awe reaction to lightning (ZERO 1-frame snap/jumping!)

out vec3 vWorldPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;
out float vWaveGlow;
out float vSoulFlash;
out float vClothW;
out vec4 vShadowPos;
out vec3 vLocal;

void main() {
  vec3 pos = aPos + aMorph * uMorphWeight;
  vec3 norm = aNorm;
  vWaveGlow = 0.0;
  vSoulFlash = 0.0;
  vClothW = aCloth;
  vLocal = aPos;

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
    // Soul extraction amount only: the tiny open-mouth oval & lower hood-rim masks are evaluated PER FRAGMENT
    // in SCENE_FS from vLocal (the low-poly face triangles used to smear the glow over the whole hood opening).
    vSoulFlash = soulFlash;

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

    // LIVING FANATICAL ZEALOT PERSONALITIES (ZERO wooden stakes when idle or illuminated by lightning!)
    float zType = fract(phase * 1.731);
    float zRate = 0.78 + fract(phase * 3.917) * 1.18;
    float zBias = fract(phase * 7.133) * 2.0 - 1.0; // left/right asymmetry & neighbor-whisper side
    float fervorWave = 0.45 + 0.55 * sin(sectorAng * 3.0 - uTime * 0.42 + tierNorm * 2.4);
    float aliveTight = alive * alive;
    float idleWeight = aliveTight * (1.0 - clamp(max(callBow, chantRaise) * 0.85, 0.0, 0.85)) * (1.0 - soulFlash);
    float boltAwe = clamp(uBoltAwe, 0.0, 1.0) * aliveTight * (1.0 - soulFlash);

    // Per-archetype idle gestures: rocking prayer, supplicating raised arms, whispering to neighbor, bowed penitents, sky-gazing fanatics
    float isRocker   = step(zType, 0.28);
    float isSupplic  = step(0.28, zType) * step(zType, 0.54);
    float isWhisper  = step(0.54, zType) * step(zType, 0.76);
    float isPenitent = step(0.76, zType) * step(zType, 0.90);
    float isFanatic  = step(0.90, zType);

    // 1. ARM ANIMATION (aCloth > 0.70): fervent idle supplication/prayer + lightning awe surge + chant V-salute + limp collapse!
    float isArm = smoothstep(0.65, 0.85, aCloth);
    float armLift = clamp((chantRaise * (0.35 + 0.65 * waveFront) + waveHit * 0.65) * (1.0 - soulFlash * 0.78) * aliveTight, 0.0, 1.0);
    float armCollapseDrop = smoothstep(0.0, 0.42, collapse);
    if (isArm > 0.01) {
      float sideSign = (pos.x >= 0.0) ? 1.0 : -1.0;
      vec3 shPivot = vec3(sideSign * 0.245, 1.36, 0.005);
      vec3 rel = pos - shPivot;
      // Asymmetric fervent idle arm motion: trembling supplication, clasped chest-prayer, or gesturing while whispering!
      float sideMatch = (sideSign * zBias > -0.25) ? 1.0 : 0.42;
      float supWave = 0.5 + 0.5 * sin(uTime * (0.55 + zRate * 0.45) + phase * 2.1 + sideSign * 0.7);
      float tremor = sin(uTime * (6.8 + zRate * 3.2) + phase * 5.0 + sideSign) * 0.055;
      float idleArmAng = (
        isSupplic * (0.58 + 0.78 * supWave * fervorWave + tremor) * sideMatch
        + isRocker * (0.28 + 0.24 * sin(uTime * zRate * 1.65 + phase))
        + isWhisper * (0.22 + 0.26 * max(0.0, sin(uTime * 0.85 + phase * 1.9)) * sideMatch)
        + isFanatic * (0.72 + 0.58 * supWave + tremor * 1.5)
      ) * idleWeight;
      float boltArmAng = boltAwe * (0.24 + 0.42 * fract(phase * 5.31)) * sideMatch;
      float heave = sin(uTime * 1.45 + phase * 0.30) * 0.075 * chantPulse;
      float liftAng = (-(armLift * 2.38 + heave * armLift + idleArmAng + boltArmAng + soulFlash * 0.30 * aliveTight) + armCollapseDrop * 0.38) * isArm;
      float cl = cos(liftAng), sl = sin(liftAng);
      float ry = rel.y * cl - rel.z * sl;
      float rz = rel.y * sl + rel.z * cl;
      float splay = sideSign * ((armLift * 0.14 + soulFlash * 0.16 * aliveTight + (idleArmAng + boltArmAng) * 0.07) - armCollapseDrop * 0.14) * smoothstep(0.0, 0.55, length(rel));
      pos = shPivot + vec3(rel.x + splay, ry, rz);
      float nry = norm.y * cl - norm.z * sl;
      float nrz = norm.y * sl + norm.z * cl;
      norm = vec3(norm.x, nry, nrz);
    }

    // 1B. INDEPENDENT HOOD / HEAD ARTICULATION (whispering sideways to neighbors, fervent muttering nods, snapping up at lightning!)
    float headMask = smoothstep(1.44, 1.62, aPos.y) * alive;
    if (headMask > 0.01) {
      vec3 nPivot = vec3(0.0, 1.48, 0.0);
      vec3 hRel = pos - nPivot;
      // Whispering cultists periodically turn their hood sharply toward a neighbor to mutter occult oaths
      float whCycle = sin(uTime * (0.42 + zRate * 0.22) + phase * 2.7);
      float whTurn = smoothstep(0.15, 0.78, abs(whCycle)) * sign(whCycle);
      float headYaw = (
        isWhisper * whTurn * 0.54
        + (1.0 - isWhisper) * sin(uTime * (0.35 + zRate * 0.18) + phase * 3.1) * 0.18
        + isFanatic * sin(uTime * 2.4 + phase * 4.2) * 0.22
      ) * idleWeight * headMask;
      // Fervent prayer muttering nods, skyward gazes, and sudden upward awe snap when lightning flashes!
      float mutterNod = sin(uTime * (2.6 + zRate * 2.1) + phase * 4.5) * (0.065 + 0.045 * isRocker);
      float headPitch = (
        (mutterNod + isPenitent * 0.20 - isFanatic * 0.30 - isSupplic * 0.14 * fervorWave) * idleWeight
        - boltAwe * (0.20 + 0.10 * fract(phase * 2.9))
      ) * headMask;
      // Apply pitch then yaw around neck pivot
      float cp = cos(headPitch), sp = sin(headPitch);
      vec3 hp = vec3(hRel.x, hRel.y * cp - hRel.z * sp, hRel.y * sp + hRel.z * cp);
      vec3 hn = vec3(norm.x, norm.y * cp - norm.z * sp, norm.y * sp + norm.z * cp);
      float chy = cos(headYaw), shy = sin(headYaw);
      pos = nPivot + vec3(hp.x * chy + hp.z * shy, hp.y, -hp.x * shy + hp.z * chy);
      norm = vec3(hn.x * chy + hn.z * shy, hn.y, -hn.x * shy + hn.z * chy);
    }

    // 2. BODY BOWING & ZEALOT DEVOTIONAL ROCKING (living fervent crowd even between sorcerer invocations!)
    float bowAmt = callBow * (0.46 + 0.26 * underGaze) * (1.0 - armLift * 0.88);
    float surgeArch = -(armLift * (0.12 + 0.05 * chantPulse) + soulFlash * 0.26 + boltAwe * 0.08) * alive;
    float zealotRock = (
      isRocker * (0.14 + 0.18 * (0.5 + 0.5 * sin(uTime * zRate * 1.65 + phase)))
      + isPenitent * (0.26 + 0.10 * sin(uTime * zRate * 1.2 + phase * 1.7))
      + isWhisper * (0.08 + 0.08 * abs(sin(uTime * 0.65 + phase * 2.3)))
      + isSupplic * (-0.06 + 0.07 * sin(uTime * zRate * 1.1 + phase))
      + isFanatic * (-0.10 + 0.10 * sin(uTime * 2.1 + phase * 3.3))
    ) * idleWeight;
    float bendAng = (bowAmt + surgeArch + zealotRock) * smoothstep(0.55, 1.45, pos.y);
    if (abs(bendAng) > 0.002) {
      vec3 wPivot = vec3(0.0, 0.72, 0.0);
      vec3 rel = pos - wPivot;
      float cb = cos(bendAng), sb = sin(bendAng);
      pos = wPivot + vec3(rel.x, rel.y * cb - rel.z * sb, rel.y * sb + rel.z * cb);
      norm = vec3(norm.x, norm.y * cb - norm.z * sb, norm.y * sb + norm.z * cb);
    }

    // 3. Heavy hypnotic sway + conspiratorial neighbor lean -> ORGANIC EMPTY-CLOAK TOPPLE & DRAPE
    // Vanish recessed gaunt face (mat 3) right as the soul finishes tearing out and empty cloak collapses!
    float isFlesh = step(2.5, aMat) * step(aMat, 3.5);
    float fleshKeep = mix(1.0, 1.0 - smoothstep(0.54, 0.76, drainProg), isFlesh);
    float buildX = 0.93 + 0.15 * fract(phase * 3.17);
    float whisperLean = isWhisper * sin(uTime * (0.42 + zRate * 0.22) + phase * 2.7) * 0.11 * idleWeight;
    float sway = (sin(uTime * (0.72 + zRate * 0.35) + phase * 0.95) * (0.085 + 0.045 * fervorWave + 0.03 * armLift) + whisperLean) * alive;
    float chantRise = (waveHit * 0.10 + armLift * (0.06 + 0.04 * chantPulse)) * smoothstep(0.35, 1.85, pos.y) * alive;
    float crouchDrop = -(bowAmt * 0.13 + zealotRock * 0.10) * smoothstep(0.2, 1.5, pos.y);

    pos.x = pos.x * buildX + sway * smoothstep(0.0, 1.75, pos.y);
    float standingY = pos.y * (aInst0.w + chantRise + crouchDrop);

    // Organic empty-cloak slump: upper hood/shoulders buckle and pitch sideways-forward along the stone step FIRST,
    // folding down top-to-bottom into an asymmetric crumpled wool heap cleanly above the horizontal tread (y >= +0.028m)!
    float hNorm = clamp(aPos.y / 1.92, 0.0, 1.0);
    float fallAng = phase * 4.13 + tierNorm * 2.71;
    // Lateral-biased fall direction so fallen cloaks drape naturally along each horizontal stone step!
    vec2 fallDir = normalize(vec2(cos(fallAng) * 0.96, sin(fallAng) * 0.34));
    // Stage A (collapse 0..0.7): topple & fold upper cloak around knee/shin hinge so monk NEVER shrinks vertically upright!
    float slumpAng = smoothstep(0.0, 0.68, collapse) * 1.28 * smoothstep(0.08, 0.52, hNorm);
    vec3 slumpPos = vec3(pos.x, standingY, pos.z);
    if (slumpAng > 0.002) {
      float hAbove = max(0.0, standingY - 0.18);
      float cs = cos(slumpAng), ss = sin(slumpAng);
      // Fold upper body over along fallDir (lateral X + gentle Z) + drop knees organically
      float along = slumpPos.x * fallDir.x + slumpPos.z * fallDir.y;
      float perp  = -slumpPos.x * fallDir.y + slumpPos.z * fallDir.x;
      float newAlong = along * cs + hAbove * ss * 0.56;
      float newY = 0.18 * (1.0 - smoothstep(0.0, 0.75, collapse) * 0.68) + max(0.0, hAbove * cs - along * ss * 0.25);
      slumpPos.x = fallDir.x * newAlong - fallDir.y * perp;
      slumpPos.z = fallDir.y * newAlong + fallDir.x * perp;
      slumpPos.y = max(0.032, newY);
    }
    // Stage B (collapse -> 1.0): settle into varied asymmetric folded wool drape cleanly above the flat stone step!
    float localCol = smoothstep(0.0, 0.90, collapse * 1.18 - (1.0 - hNorm) * 0.20);
    float sprawlDist = (0.40 + 0.32 * fract(phase * 1.91)) * pow(hNorm, 1.06);
    float sideSpread = 1.0 + localCol * (0.28 * smoothstep(0.10, 1.45, aPos.y) + 0.18 * isArm);
    float cx = pos.x * sideSpread + fallDir.x * sprawlDist;
    float cz = pos.z * (1.0 + localCol * 0.12) + fallDir.y * (sprawlDist * 0.55);
    float fabricFold = 0.028 + 0.056 * (0.5 + 0.5 * sin(aPos.x * 10.5 + phase * 3.1) * cos(aPos.y * 4.8 + phase))
                     + 0.048 * smoothstep(0.32, 0.88, hNorm) * (1.0 - smoothstep(0.84, 1.0, hNorm));
    float collapsedY = fabricFold + 0.016 * (1.0 - hNorm);

    float settleMix = smoothstep(0.28, 0.96, localCol);
    float mVis = vis * fleshKeep;
    pos.x = mix(slumpPos.x, cx, settleMix) * mVis;
    pos.z = mix(slumpPos.z, cz, settleMix) * mVis;
    pos.y = mix(slumpPos.y, collapsedY, settleMix) * mVis;
    vec3 foldNorm = normalize(vec3(
      sin(aPos.x * 13.0 + phase) * 0.36 + fallDir.x * 0.18,
      1.0,
      cos(aPos.y * 7.5 + phase) * 0.36 + fallDir.y * 0.18
    ));
    norm = normalize(mix(norm, foldNorm, localCol * 0.86));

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
in vec3 vLocal;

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
uniform vec3 uKeyDir;
uniform vec3 uBoltPos;
uniform vec4 uHarvestState; // (harvestWave, sorcGlow, vaporFlash, sorcBaseY)
uniform vec4 uEnergyLight;  // (xyz = live cyan energy light pos, w = intensity 0..1.8)
uniform float uGhostAscend; // >0 = Act IV-A translucent ascending Sorcerer spirit pass!
uniform vec4 uGhostParams;  // (dissolve line world Y, ascendAge, 0, 0)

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

// --- Raw fractured volcanic cave rock helpers (irregular Voronoi fracture + 2-octave ridge + cavity AO) ---
vec2 hash22(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// Baked 512x512 seamless raw fractured volcanic basalt PBR textures (albedo+AO, tangent normal+height+roughness)
uniform sampler2D uRockCells;
uniform sampler2D uBasaltAlb;
uniform sampler2D uBasaltNorm;
vec3 voronoi2(vec2 x) {
  vec4 t = texture(uRockCells, x * 0.125);
  return vec3(t.b, t.r * 0.5, t.g);
}
vec2 rockUV(vec3 wp, vec3 N) {
  vec3 a = abs(N);
  return (a.y > a.x && a.y > a.z) ? wp.xz : ((a.x > a.z) ? wp.zy : wp.xy);
}
// Focused cold volumetric light cone pouring down from the parted dome opening onto the throne spire & Sorcerer
float domeCone(vec3 p) {
  const vec3 CT = vec3(0.0, 64.0, -2.0);
  const vec3 CB = vec3(0.0, 0.0, 0.6);
  float along = clamp((CT.y - p.y) / (CT.y - CB.y), 0.0, 1.3);
  vec2 c = mix(CT.xz, CB.xz, along);
  float r = mix(2.2, 5.6, along);
  float d = length(p.xz - c);
  return 1.0 - smoothstep(r * 0.36, r, d);
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  // Ensure thin double-sided cloth & open meshes ALWAYS orient their normal toward the camera!
  if (!gl_FrontFacing) N = -N;
  if (dot(N, V) < 0.0) N = -N;
  vec3 Ngeo = N;
  float camDist = length(uCamPos - vWorldPos);
  // Smoothly attenuate high-frequency bump with distance so far pillars & tiers stay filmic & flicker-free!
  float closeFade = clamp(1.0 - smoothstep(6.0, 34.0, camDist), 0.12, 1.0);

  int mid = int(vMat + 0.5);
  vec3 albedo = vCol;
  // Double-sided live Verlet cloth linings (mat 8 = sleeves crimson inside; mat 9 = hood pitch-black inside)
  if (mid == 8) {
    if (!gl_FrontFacing) {
      mid = 7;
      albedo = vec3(0.045, 0.004, 0.006);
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
  // Act IV-A Final Chord: luminous Fresnel spirit (drawn after an opaque depth pre-pass -> ZERO see-through inner seams)
  // dissolving from the hips down into scrolling smoke that feeds the energy vortex.
  if (uGhostAscend > 0.01) {
    float NdotVG = max(0.001, dot(N, V));
    float fRim = pow(1.0 - NdotVG, 2.4);
    vec3 sp = vWorldPos * vec3(3.1, 2.2, 3.1) - vec3(0.0, uTime * 2.6, 0.0);
    float n1 = vnoise3(sp);
    float n2 = vnoise3(sp * 2.3 + 7.1);
    float smoke = n1 * 0.62 + n2 * 0.38;
    // Vertical noise-driven dissolve below the hips (uGhostParams.x = dissolve line world Y)
    float big = vnoise3(vWorldPos * vec3(1.3, 0.8, 1.3) - vec3(0.0, uTime * 0.9, 0.0));
    float dLine = vWorldPos.y - uGhostParams.x + (smoke - 0.5) * 0.9 + (big - 0.5) * 1.6;
    float keep = smoothstep(-0.10, 0.95, dLine);
    if (keep < 0.015) discard;
    // Depth pre-pass (uGhostParams.z = 1): write continuous depth for the solid core (ZERO chest-patch holes!)
    if (uGhostParams.z > 0.5) {
      if (keep < 0.45) discard;
      fragColor = vec4(0.0);
      return;
    }
    float edgeGlow = (1.0 - smoothstep(0.0, 0.48, dLine)) * keep * smoke;
    // Crisp anatomical translucent spirit interior + smooth radiant cyan-white Fresnel contour
    float inner = (0.18 + 0.24 * smoothstep(0.18, 0.85, smoke)) * (0.45 + 0.55 * NdotVG);
    vec3 coreCol = mix(vec3(0.22, 0.70, 0.98), vec3(0.72, 0.95, 1.0), smoothstep(0.30, 0.85, smoke));
    vec3 rimCol = mix(vec3(0.20, 0.64, 1.0), vec3(0.84, 0.98, 1.0), clamp(fRim * 1.35, 0.0, 1.0));
    vec3 gcol = coreCol * inner + rimCol * pow(fRim, 1.85) * 2.25 + vec3(0.48, 0.90, 1.0) * edgeGlow * 0.85;
    float alphaG = keep * uGhostAscend * (0.76 + 0.24 * smoothstep(0.20, 0.78, n1));
    fragColor = vec4(gcol * alphaG, alphaG);
    return;
  }

  // Crowd LOD: crimson chest panel reads as a dark slab at distance -> plain robe wool
  if (uInstanced > 0.5 && mid == 7) { mid = 2; albedo = vec3(0.016, 0.018, 0.022); }

  float rough = (mid == 0) ? 0.68 : (mid == 4) ? 0.34 : (mid == 2) ? 0.95 : (mid == 7) ? 0.88 : (mid == 3) ? 0.78 : 0.88;
  float metallic = (mid == 4) ? 0.84 : 0.0;
  float sheenAmt = 0.0;
  float surfaceAO = 1.0;
  float crackLine = 0.0;

  // AUTHENTIC RAW MATTE FRACTURED VOLCANIC BASALT PBR (dual-scale anti-tiling baked textures — ZERO marble veins, ZERO bricks!)
  if (uInstanced < 0.5) {
    if (mid == 0 || mid == 1) {
      bool isBlade = (mid == 0);
      vec2 ruv = rockUV(vWorldPos, Ngeo);
      float sc1 = isBlade ? 0.26 : 0.38;
      float sc2 = isBlade ? 0.11 : 0.14;
      float sc3 = 1.18; // High-frequency pitted volcanic basalt micro-grit up close!
      vec2 uv1 = ruv * sc1;
      vec2 uv2 = vec2(ruv.x * 0.80 - ruv.y * 0.60, ruv.x * 0.60 + ruv.y * 0.80) * sc2 + vec2(0.37, 0.61);
      vec2 uv3 = vec2(ruv.x * 0.60 + ruv.y * 0.80, -ruv.x * 0.80 + ruv.y * 0.60) * sc3 + vec2(0.19, 0.73);

      vec4 alb1 = texture(uBasaltAlb, uv1);
      vec4 alb2 = texture(uBasaltAlb, uv2);
      vec4 nrm1 = texture(uBasaltNorm, uv1);
      vec4 nrm2 = texture(uBasaltNorm, uv2);
      vec4 nrm3 = texture(uBasaltNorm, uv3);

      // Blend macro, medium & crisp micro volcanic grit so dais, parapet & spikes look like real wet carved basalt!
      vec3 texAlb = mix(alb1.rgb, alb2.rgb, 0.42);
      float texAO = mix(alb1.a, alb2.a, 0.45);
      float texRough = mix(nrm1.a, nrm2.a, 0.42);
      float texH = mix(nrm1.b, nrm2.b, 0.40);

      // Ancient grime, broken monolithic strata & weathered volcanic dust (ZERO rectangular bathroom tiles on the dais!)
      float slabCrevice = 0.0;
      float rXZ = length(vWorldPos.xz - vec2(0.0, 4.0));
      float dustGrime = vnoise3(vWorldPos * vec3(0.35, 0.85, 0.35)) * 0.65 + vnoise3(vWorldPos * 1.45) * 0.35;
      if (!isBlade) {
        if (length(vWorldPos.xz) < 11.5) {
          // Organic broken volcanic dust & irregular ancient basalt erosion (NO straight bathroom-tile grid!)
          float irregCrack = abs(vnoise3(vWorldPos * vec3(0.55, 0.9, 0.55) + vec3(dustGrime * 0.7)) - 0.5);
          slabCrevice = (1.0 - smoothstep(0.015, 0.085, irregCrack)) * closeFade * 0.52;
        } else if (rXZ > 22.0 && rXZ < 69.5 && vWorldPos.y < 26.5) {
          float arcLen = atan(vWorldPos.x, vWorldPos.z - 4.0) * rXZ;
          float rowId = floor((abs(Ngeo.y) > 0.65 ? rXZ * 0.82 : vWorldPos.y * 1.15));
          float wob = sin(arcLen * 0.45 + vWorldPos.y * 0.9) * 0.14;
          float fArc = abs(fract((arcLen + rowId * 1.13 + wob) * 0.42 + 0.5) - 0.5);
          float fCourse = abs(fract((abs(Ngeo.y) > 0.65 ? rXZ * 0.82 : vWorldPos.y * 1.15) + wob * 0.5 + 0.5) - 0.5);
          float jDist = min(fArc, fCourse);
          slabCrevice = (1.0 - smoothstep(0.010, 0.044, jDist)) * (0.28 + 0.44 * closeFade) * 0.58;
        } else {
          float strataN = vnoise3(vWorldPos * vec3(0.09, 0.34, 0.09));
          float fissure = abs(fract(vWorldPos.y * 0.22 + strataN * 0.85) - 0.5);
          slabCrevice = (1.0 - smoothstep(0.02, 0.11, fissure)) * 0.50;
        }
      }

      // Tangent-space normal blend projected onto world-space triplanar basis (crisp 1024px dusty cracked volcanic stone!)
      vec2 tn = (nrm1.rg * 2.0 - 1.0) * 0.92 + (nrm2.rg * 2.0 - 1.0) * 0.56 + (nrm3.rg * 2.0 - 1.0) * 0.64 * closeFade;
      vec3 aN = abs(Ngeo);
      vec3 T = (aN.y > aN.x && aN.y > aN.z) ? vec3(1.0, 0.0, 0.0) : ((aN.x > aN.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0));
      T = normalize(T - Ngeo * dot(T, Ngeo));
      vec3 B = cross(Ngeo, T);
      float bumpAmt = (isBlade ? 1.22 : 1.92) * (0.50 + 0.50 * closeFade);
      N = normalize(N + (T * tn.x + B * tn.y) * bumpAmt);

      // Deep filthy ancient stone weathering + dust accumulation (breaks up sterile CG look completely!)
      float macroVar = (0.52 + 0.62 * vnoise3(vWorldPos * 0.22)) * (0.72 + 0.44 * vnoise3(vWorldPos * 0.065 + 4.3));
      float bakedVAO = isBlade ? 1.0 : clamp(dot(vCol, vec3(0.28, 0.38, 0.34)) * 10.5, 0.32, 1.10);
      if (isBlade) {
        vec3 hv = voronoi2(ruv * 0.95 + 3.1);
        vec3 fr = fract(hv.z * vec3(13.17, 71.31, 39.73)) - 0.5;
        vec3 facet = fr - Ngeo * dot(fr, Ngeo);
        N = normalize(N + facet * 0.34 * (0.45 + 0.55 * closeFade));
      }
      surfaceAO = mix(0.22, 1.0, texAO) * (1.0 - slabCrevice * 0.80) * bakedVAO * (0.62 + 0.42 * dustGrime);
      crackLine = clamp((1.0 - texAO) * 1.65 + slabCrevice, 0.0, 1.0);
      // Gritty ancient stone: dusty matte (0.86-0.96) in rubble/hollows, subtle damp glint ONLY on broken stone edges!
      float ridgePolish = smoothstep(0.58, 0.90, texH) * (1.0 - slabCrevice) * smoothstep(0.30, 0.72, dustGrime);
      rough = isBlade
        ? clamp(texRough * 0.70 - ridgePolish * 0.14, 0.42, 0.80)
        : clamp(texRough * 0.94 - ridgePolish * 0.20, 0.48, 0.96);
      metallic = isBlade ? 0.22 : 0.0;
      vec3 linAlb = pow(max(texAlb, vec3(0.01)), vec3(2.2)) * 0.86 * macroVar;
      albedo = linAlb * (isBlade ? 0.46 : 0.84) * mix(0.62, 1.24, texH) * (1.0 - slabCrevice * 0.68) * mix(0.58, 1.06, clamp(bakedVAO, 0.0, 1.0));
    } else if (mid == 2 || mid == 7) {
      // Exegol pitch-black ritual wool & deep blood-crimson chest lining (swallows light like real dark cinema velvet!)
      float broad = vnoise3(vWorldPos * 10.0);
      float weave = vnoise3(vWorldPos * 42.0);
      float h = broad * 0.55 + weave * 0.45;
      N = perturbNormal(N, vWorldPos, h, 0.0028 * closeFade, 0.14);
      rough = (mid == 2) ? mix(0.92, 0.98, broad) : mix(0.80, 0.94, broad);
      sheenAmt = (mid == 2) ? 0.24 : 0.26;
      albedo = (mid == 2)
        ? vec3(0.0045, 0.0055, 0.0068) * (0.76 + h * 0.42)
        : vec3(0.042, 0.0025, 0.0040) * (0.76 + h * 0.44);
    } else if (mid == 3) {
      // Weathered gaunt ancient skin: fine organic wrinkles
      float wr1 = vnoise3(vWorldPos * 24.0);
      N = perturbNormal(N, vWorldPos, wr1, 0.0032 * closeFade, 0.12);
      rough = mix(0.66, 0.84, wr1);
      albedo *= (0.58 + wr1 * 0.30);
    } else if (mid == 4) {
      // Forged pitch-black dark-iron throne & belt clasp: near-black flat faces, razor moonlit steel edges!
      float brush = vnoise3(vWorldPos * vec3(70.0, 16.0, 70.0));
      N = perturbNormal(N, vWorldPos, brush, 0.002 * closeFade, 0.10);
      rough = mix(0.26, 0.44, brush);
      albedo = vec3(0.008, 0.010, 0.013) * (0.75 + brush * 0.40);
    }
  } else if (camDist < 20.0 && mid == 2) {
    // Close-up instanced monk heavy rough-woven wool micro-grain (ZERO smooth plastic capsule look in Shot II-B!)
    float wFade = 1.0 - smoothstep(10.0, 20.0, camDist);
    float w1 = vnoise3(vWorldPos * 14.0);
    float w2 = vnoise3(vWorldPos * 46.0);
    float wh = w1 * 0.55 + w2 * 0.45;
    N = perturbNormal(N, vWorldPos, wh, 0.0055 * wFade, 0.22);
    rough = mix(0.86, 0.97, w1);
    sheenAmt = 0.42;
    albedo *= (0.72 + wh * 0.52);
  }

  float NdotV = max(0.001, dot(N, V));
  float fresnel = pow(1.0 - NdotV, 3.3);
  bool isRock = (uInstanced < 0.5) && (mid == 0 || mid == 1);

  vec3 L_key  = normalize(uKeyDir);
  vec3 L_rim  = normalize(vec3(0.16, 0.34, -0.92));
  vec3 chasmVec = vec3(0.0, 0.9, 14.0) - vWorldPos;
  float chasmDist = length(chasmVec);
  vec3 L_chasm = chasmVec / max(0.1, chasmDist);
  float chasmAtt = 1.0 / (1.0 + 0.0022 * chasmDist * chasmDist);
  vec3 boltVec = uBoltPos - vWorldPos;
  float boltDist = length(boltVec);
  vec3 L_bolt = boltVec / max(0.1, boltDist);
  float boltAtt = 1.0 / (1.0 + 0.0008 * boltDist * boltDist);

  float ndlKey   = max(0.0, dot(N, L_key));
  float ndlRim   = max(0.0, dot(N, L_rim));
  float ndlChasm = max(0.0, dot(N, L_chasm));
  float ndlBolt  = max(0.0, dot(N, L_bolt));

  float shadow = (uInstanced > 0.5) ? 1.0 : sampleShadowPCF(vShadowPos, ndlKey);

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
  // Forged iron throne: faces stay near-black, only grazing edges flash
  if (mid == 4 && uInstanced < 0.5) spec *= mix(0.18, 1.0, fresnel);

  vec3 col = vec3(0.0);

  // Broad dome falloff + focused cold cathedral moonbeam cone sculpting dais, obsidian spikes & Sorcerer!
  vec2 domeOff = (vWorldPos.xz - vec2(0.0, 2.0)) / vec2(26.0, 38.0);
  float domeShaft = clamp(1.22 - dot(domeOff, domeOff) * 0.52, 0.16, 1.0);
  float cone = domeCone(vWorldPos);
  // Stadium tiers, parapet, foreground obelisks & background cavern cliffs catch 10-18% cold moonlight so full 3D space reads cleanly!
  float xzDist = length(vWorldPos.xz);
  float tierLit = smoothstep(7.0, 20.0, xzDist) * (0.35 + 0.65 * domeShaft) * 0.82;
  bool isRockPre = (uInstanced < 0.5) && (mid == 1);
  // Oppressive Exegol lighting ratio: 80% ink-black cavern darkness pierced by sickly storm-teal oculus light!
  float keyMask = (uInstanced > 0.5) ? domeShaft * 0.62 : max(mix(0.24, 1.38, cone * cone) * (0.48 + 0.52 * domeShaft), tierLit);
  if (isRockPre) keyMask *= 0.86;
  if (uInstanced < 0.5 && mid == 0) keyMask = max(keyMask, 0.96 * (0.42 + 0.58 * domeShaft));

  // Light 1: sickly Exegol storm-teal moonlight cutting through the storm rift (ZERO sterile neutral showroom grey!)
  float tierTreadTemper = (isRockPre && xzDist > 22.0) ? mix(1.0, 0.42, smoothstep(0.55, 0.92, Ngeo.y)) : 1.0;
  col += albedo * mix(vec3(0.18, 0.46, 0.54), vec3(0.22, 0.60, 0.70), cone) * ndlKey * (0.02 + 0.98 * shadow) * keyMask * tierTreadTemper * 1.05;
  // Whisper-quiet abyssal teal fill so shadows drop into terrifying cinema blackness!
  if (isRock) {
    float wallFill = smoothstep(8.0, 26.0, xzDist) * 0.026 + 0.008;
    float wrapUp = 0.45 + 0.55 * max(0.0, N.y * 0.50 + 0.50);
    col += albedo * vec3(0.18, 0.54, 0.64) * wallFill * wrapUp * surfaceAO;
  }
  // Subtle damp storm-teal edge catchlight strictly on broken stone ridges under the rift
  if (isRock) {
    float upGlint = pow(max(0.0, dot(N, normalize(vec3(0.0, 1.0, 0.14)))), 20.0) * (1.0 - crackLine * 0.85);
    float glintZone = max(cone * 0.95, smoothstep(24.0, 10.0, xzDist) * 0.28 + tierLit * 0.14 * (1.0 - rough));
    col += vec3(0.032, 0.095, 0.112) * upGlint * glintZone * (0.14 + 0.86 * shadow) * surfaceAO;
  }

  // Light 3: Localized misty abyssal teal bounce
  col += albedo * vec3(0.012, 0.058, 0.072) * ndlChasm * chasmAtt * (0.16 + uCrowdLevel * 0.40);

  // Light 2: cold storm-teal silhouette rim (spikes, throne & hood edges cut sharply out of darkness!)
  float backMask = smoothstep(-0.22, 0.75, dot(N, L_rim) * 0.65 + 0.35);
  float rimAmt = fresnel * (0.05 + 0.76 * backMask + uLightning * 1.45) * (0.38 + 0.62 * domeShaft);
  if (sheenAmt > 0.0) {
    float velvet = pow(1.0 - NdotV, 3.0) * (0.18 + 0.82 * backMask);
    vec3 sheenCol = (mid == 7) ? vec3(0.28, 0.014, 0.020) : vec3(0.09, 0.32, 0.38);
    col += sheenCol * velvet * sheenAmt * (0.55 + vClothW * 0.35 + uLightning * 1.25) * mix(domeShaft, max(domeShaft, cone * 1.25), 0.7);
  } else if (isRock) {
    float edgeRim = pow(1.0 - max(0.001, dot(Ngeo, V)), 4.6) * (0.20 + 0.80 * backMask);
    col += vec3(0.09, 0.30, 0.36) * edgeRim * (0.35 + 0.65 * max(cone, tierLit * 0.55) + uLightning * 0.95) * 0.62 * surfaceAO;
  } else {
    vec3 rimCol = mix(vec3(0.09, 0.34, 0.42), albedo * 1.5, metallic);
    col += rimCol * rimAmt * 0.44 * surfaceAO;
  }

  // Restrained storm-teal specular catchlights
  vec3 specTint = mix(vec3(0.16, 0.44, 0.52), albedo * 2.0 + vec3(0.08, 0.22, 0.26), metallic);
  col += specTint * spec * ((isRock ? 0.42 + 0.58 * max(cone, tierLit * 0.55) : 0.42 * domeShaft) + uLightning * 0.85) * surfaceAO;

  // Light 4: Dramatic high-contrast Exegol storm-teal lightning flash strobing the entire cavern!
  col += (albedo * 1.35 + vec3(0.006, 0.036, 0.044)) * vec3(0.28, 0.90, 0.98) * ndlBolt * boltAtt * uLightning * (isRock ? (mid == 0 ? 0.65 : 1.55) : 0.42);

  // Light 5: Dynamic electric mint-cyan / storm-teal eruption light
  if (uEnergyLight.w > 0.01 && uInstanced < 0.5) {
    vec3 eVec = uEnergyLight.xyz - vWorldPos;
    float eDist = length(eVec);
    vec3 L_en = eVec / max(0.08, eDist);
    float eAttNear = uEnergyLight.w / (1.0 + 0.30 * eDist * eDist);
    float eAttWide = uEnergyLight.w / (1.0 + 0.010 * eDist * eDist);
    float ndlEn = max(0.0, dot(N, L_en));
    float wrapEn = clamp(dot(N, L_en) * 0.55 + 0.45, 0.0, 1.0);
    vec3 H_en = normalize(L_en + V);
    float dEn = max(0.0, dot(N, H_en));
    float ggxEn = a2 / pow(dEn * dEn * (a2 - 1.0) + 1.0, 2.0) * (1.0 - rough * 0.85) * 0.30;
    vec3 enCol = vec3(0.20, 0.88, 0.94);
    float diffK = (mid == 0) ? 0.76 : (isRock ? 1.55 : 0.70);
    col += (albedo * ndlEn * diffK + enCol * min(0.70, ggxEn * (0.25 + 0.75 * ndlEn))) * enCol * eAttNear * surfaceAO;
    if (isRock) {
      col += albedo * enCol * wrapEn * eAttWide * (mid == 0 ? 0.30 : 0.46) * surfaceAO;
    } else if (mid == 2 || mid == 3 || mid == 7) {
      col += (albedo * 0.9 + vec3(0.006, 0.032, 0.042)) * enCol * (ndlEn * 0.75 + 0.25 * wrapEn) * eAttNear * 0.22;
    }
  }

  if (mid == 3) {
    float browY = uHarvestState.w + 2.12;
    float cowlDark = smoothstep(browY, browY - 0.22, vWorldPos.y);
    float keyHit = smoothstep(0.0, 0.88, ndlKey) * shadow;
    float fillHit = smoothstep(0.05, 0.90, ndlChasm) * 0.12;
    col = (col * 0.26 + albedo * vec3(0.12, 0.28, 0.44) * (keyHit * 0.34 + fillHit + uSorcLevel * 0.08 + uLightning * 0.22)) * (0.03 + 0.97 * cowlDark);
  } else if (mid == 10) {
    vec3 H_eye1 = normalize(normalize(vec3(-0.22, 0.45, 0.86)) + V);
    vec3 H_eye2 = normalize(L_chasm + V);
    float glint1 = pow(max(0.0, dot(N, H_eye1)), 110.0) * (0.48 + uLightning * 0.65);
    float glint2 = pow(max(0.0, dot(N, H_eye2)), 75.0) * (0.24 + uSorcLevel * 0.18 + uCrowdLevel * 0.16);
    col = albedo * 0.10 + vec3(0.55, 0.82, 0.98) * (glint1 + glint2);
  } else if (mid == 7) {
    col += vec3(0.022, 0.0015, 0.0025) * (0.20 + uSorcLevel * 0.20) * (0.25 + 0.75 * shadow);
  } else if (mid == 4) {
    // Iron Throne & belt clasp: pitch-black forged steel faces with crisp cold moonlit edge glint (NO stray bright seat pixels!)
    float swordRim = pow(1.0 - NdotV, 3.4) * (0.30 + 0.70 * max(0.0, N.y * 0.5 + 0.5));
    col = col * 0.42 + vec3(0.24, 0.40, 0.56) * (swordRim * 0.44 + min(0.28, spec) * 0.55) * (0.28 + 0.72 * shadow);
  } else if (mid == 5) {
    // Throne runes: barely-there ember of cold light (no neon backrest)
    float pulse = 0.10 + uSorcLevel * 0.35 + uCrowdLevel * 0.25 + uLightning * 0.12;
    col = albedo * 0.2 + vec3(0.010, 0.050, 0.085) * pulse;
  } else if (mid == 6) {
    float eyePulse = 0.75 + uSorcLevel * 1.1;
    col = vec3(0.80, 0.20, 0.04) * eyePulse;
  }

  // Acoustic chant shockwave sweeping across the chasm & 6,000 hooded cultists!
  float distFromThrone = length(vWorldPos.xz);
  float ringBand = exp(-pow(distFromThrone - uWaveRadius, 2.0) * 0.045) * uWaveStrength;
  if (uInstanced > 0.5) {
    // Grounded chiaroscuro dark monastic wool (deep inky cowl shadows + crisp top-lit capelet/pleat readability, NO flat blue ambient wash!)
    col *= 0.48;
    float topDir = pow(max(0.0, N.y * 0.78 + 0.22), 1.6);
    if (mid == 3) {
      // Recessed gaunt face stays buried in pitch-black cowl shadow until lit by the cyan screaming mouth!
      col *= 0.16;
    } else {
      col += albedo * vec3(0.11, 0.18, 0.28) * topDir * (0.30 + 0.70 * fresnel);
      col += vec3(0.042, 0.130, 0.220) * (vWaveGlow * 0.16 * (0.25 + 0.75 * fresnel) + pow(fresnel, 1.5) * (0.09 + uLightning * 0.55));
      col += vec3(0.055, 0.190, 0.320) * ringBand * (0.10 + 0.24 * fresnel);
    }
    if (vSoulFlash > 0.004) {
      // Open screaming vertical O-mouth deep inside the hollowed Gothic cowl (tight crisp core + eerie gaunt cheek/nose bounce!)
      float mouthR = clamp(camDist * 0.00072, 0.022, 0.042);
      vec2 mo = vec2(vLocal.x / (mouthR * 0.85), (vLocal.y - 1.578) / (mouthR * 1.22));
      float mouth = (1.0 - smoothstep(0.42, 1.0, dot(mo, mo))) * smoothstep(0.028, 0.068, vLocal.z);
      if (mid == 3) {
        // Sculpted gaunt horror face inside dark cowl — cyan mouth glow catches cheekbones, nose bridge & hollow jaw!
        float faceBounce = exp(-length(vec2(vLocal.x * 1.65, (vLocal.y - 1.60) * 1.45)) * 14.0) * smoothstep(0.025, 0.072, vLocal.z);
        col = col * 0.20 + vec3(0.12, 0.36, 0.52) * faceBounce * (0.35 + 0.65 * max(0.0, N.z)) * vSoulFlash * 0.62;
        float core = 1.0 - smoothstep(0.0, 0.46, dot(mo, mo));
        col += mix(vec3(0.22, 0.78, 1.0), vec3(1.65, 2.15, 2.35), core) * mouth * vSoulFlash * 1.45;
      } else if (mid == 2) {
        // Subtle cyan catchlight strictly along the thin lower inner cowl lip right beside the screaming mouth
        float hoodLip = smoothstep(1.48, 1.56, vLocal.y) * (1.0 - smoothstep(1.64, 1.72, vLocal.y))
                      * smoothstep(0.105, 0.162, vLocal.z) * (1.0 - smoothstep(0.085, 0.145, abs(vLocal.x)));
        col += vec3(0.10, 0.42, 0.66) * hoodLip * vSoulFlash * (0.25 + 0.75 * fresnel) * 0.30;
      }
    }
  } else {
    col += vec3(0.07, 0.34, 0.60) * ringBand * 0.24;
    // Charged sorcerer: dramatic dark hooded silhouette with restrained subtle cyan Fresnel rim (NO cartoon outline!)
    if (uHarvestState.y > 0.01 && (mid == 2 || mid == 3 || mid == 7 || mid == 10)) {
      float sharpRim = pow(1.0 - NdotV, 4.8);
      col += vec3(0.22, 0.72, 1.0) * uHarvestState.y * sharpRim * 0.16;
    }
  }

  // Dense, oppressive Exegol storm-teal atmospheric haze (turns distant tiers & crowd into ghostly silhouettes!)
  float lowMist = exp(-max(0.0, vWorldPos.y + 0.2) * 0.32);
  float nearHaze = 1.0 - exp(-max(0.0, camDist - 1.8) * (0.024 + lowMist * 0.064));
  float farFog   = 1.0 - exp(-camDist * 0.016);
  float fogAmt   = clamp(max(nearHaze * 0.72, farFog), 0.0, 0.93);
  float mie = pow(max(0.0, dot(-V, normalize(vec3(0.0, 1.0, -0.15)))), 5.0);
  vec3 hazeBase = vec3(0.0010, 0.0038, 0.0046);
  vec3 hazeGlow = vec3(0.012, 0.056, 0.068);
  vec3 fogCol = mix(hazeBase, hazeGlow, clamp(cone * 0.62 + mie * 0.35 * cone + uLightning * 0.95 + uCrowdLevel * 0.08, 0.0, 1.0));
  col = mix(col, fogCol, fogAmt);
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
uniform float uMode; // 0 = mist plume, 1 = lightning/wave beam, 2 = soft mote, 3 = god-ray, 4 = smoky ectoplasm, 5 = hot spark streak, 6 = smoky ring (no tip fade)
uniform vec3 uCamPos;
uniform sampler2D uSceneDepth;
uniform vec2 uInvRes;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float linearizeDepth(float d) {
  const float NEAR = 0.25;
  const float FAR  = 280.0;
  float ndcZ = d * 2.0 - 1.0;
  return (2.0 * NEAR * FAR) / (FAR + NEAR - ndcZ * (FAR - NEAR));
}
float softParticleFade(float range) {
  float sceneD = texture(uSceneDepth, gl_FragCoord.xy * uInvRes).r;
  if (sceneD >= 0.9999) return 1.0;
  float diff = linearizeDepth(sceneD) - linearizeDepth(gl_FragCoord.z);
  return smoothstep(0.0, range, diff);
}

void main() {
  // Smooth camera near-plane feathering + depth-based soft particles so mist/smoke NEVER hard-clip stone or stairs!
  float camDist = length(uCamPos - vWorldPos);
  if (uMode < 0.5) {
    float nearFade = smoothstep(0.85, 3.4, camDist) * softParticleFade(1.35);
    vec2 c = vUv * 2.0 - 1.0;
    float radial = exp(-dot(c, c) * 2.4);
    float n = noise(vUv * 4.5 + vec2(uTime * 0.10, -uTime * 0.04)) * 0.65
            + noise(vUv * 9.0 - vec2(uTime * 0.16, uTime * 0.07)) * 0.35;
    float a = radial * smoothstep(0.18, 0.85, n) * vCol.a * nearFade;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 1.5) {
    float nearFade = smoothstep(0.45, 1.5, camDist);
    // Living high-voltage Force Lightning: rapid upward-racing ionized surges + per-pixel fractal micro-crackle!
    float nJag = noise(vec2(vUv.y * 44.0 - uTime * 26.0, vWorldPos.x * 2.1 + vWorldPos.z * 1.7));
    float nFlow = noise(vec2(vUv.y * 16.0 - uTime * 32.0, vWorldPos.y * 0.45));
    float microShift = (nJag - 0.5) * 0.28 * smoothstep(0.0, 0.08, vUv.y);
    float d = abs((vUv.x * 2.0 - 1.0) + microShift);
    float surge = 0.68 + 0.56 * sin(vUv.y * 26.0 - uTime * 38.0 + vWorldPos.x * 2.4) * (0.55 + 0.45 * nFlow);
    float tipFade = smoothstep(0.0, 0.025, vUv.y) * smoothstep(1.0, 0.91, vUv.y);
    float edge = 1.0 - smoothstep(0.48, 1.0, d);
    float core = exp(-d * d * 92.0) * (0.78 + 0.45 * nFlow);
    float inner = exp(-d * d * 13.5) * edge;
    float halo = exp(-d * d * 2.6) * edge * edge;
    vec3 coreTint = mix(vec3(0.96, 0.99, 1.0), vec3(0.84, 0.78, 1.0), clamp((vCol.r - vCol.g) * 1.7, 0.0, 1.0));
    vec3 col = (vCol.rgb * (halo * 0.52 + inner * 1.48) + coreTint * core * 3.15) * clamp(surge, 0.55, 1.45);
    float a = clamp((halo * 0.48 + inner * 0.92 + core * 1.15) * vCol.a * tipFade * nearFade, 0.0, 1.8);
    fragColor = vec4(col * vCol.a * tipFade * nearFade, a);
  } else if (uMode < 2.5) {
    float nearFade = smoothstep(0.55, 1.8, camDist) * softParticleFade(0.45);
    vec2 c = vUv * 2.0 - 1.0;
    float a = exp(-dot(c, c) * 5.2) * vCol.a * nearFade;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 3.5) {
    // Cathedral volumetric god-ray shaft pouring down from ceiling storm rift!
    float nearFade = smoothstep(1.5, 6.0, camDist) * softParticleFade(2.2);
    float xEdge = exp(-pow((vUv.x * 2.0 - 1.0), 2.0) * 3.4);
    float yFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
    float wisps = 0.62 + 0.38 * noise(vec2(vUv.x * 5.0 + uTime * 0.06, vUv.y * 3.0 - uTime * 0.04));
    float a = xEdge * yFade * wisps * vCol.a * nearFade;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 4.5 || (uMode > 5.5 && uMode < 6.5)) {
    // Mode 4 / 6: SILKY WOVEN SMOKY ECTOPLASM FILAMENTS (translucent gossamer tendrils — ZERO overexposed neon wash!)
    float nearFade = smoothstep(0.45, 1.6, camDist) * softParticleFade(0.50);
    float tipFade = (uMode < 4.5) ? smoothstep(0.0, 0.09, vUv.y) * smoothstep(1.0, 0.92, vUv.y) : 1.0;
    if (tipFade * nearFade * vCol.a < 0.003) discard;
    float x = vUv.x * 2.0 - 1.0;
    vec2 q = vec2(vUv.x * 3.2 + vWorldPos.y * 0.08, vUv.y * 10.5 - uTime * 1.65);
    float n1 = noise(q + vec2(vWorldPos.x * 0.12, 0.0));
    float n2 = noise(q * 2.4 + vec2(n1 * 2.2, -uTime * 2.2));
    float n3 = noise(q * 5.6 + vec2(n2 * 1.6, -uTime * 3.1));
    float fbm = n1 * 0.45 + n2 * 0.35 + n3 * 0.20;
    float sway = (n1 - 0.5) * 0.46 + (n2 - 0.5) * 0.20;
    float d = abs(x + sway * (1.0 - vUv.y * 0.38));
    // Multi-strand silk filament modulation across width so each ribbon reads as delicate braided smoke fibers!
    float strands = 0.55 + 0.45 * sin((x + sway) * 14.0 + n2 * 4.2);
    float erosion = smoothstep(0.30, 0.80, fbm) * strands;
    float haze = exp(-d * d * 3.2) * erosion * (1.0 - smoothstep(0.48, 0.96, d));
    float core = exp(-d * d * 24.0) * (0.30 + 0.70 * smoothstep(0.30, 0.82, n2 * 0.6 + n3 * 0.4));
    vec3 mistCol = mix(vec3(0.025, 0.22, 0.36), vCol.rgb * 0.58, 0.45);
    vec3 coreCol = mix(vec3(0.22, 0.70, 0.92), vCol.rgb, 0.35);
    float k = tipFade * nearFade * vCol.a;
    float coreSharp = exp(-d * d * 95.0) * erosion;
    vec3 col = (uMode > 5.5)
      ? mix(mistCol, vCol.rgb, 0.55) * haze * 0.44 + mix(coreCol, vCol.rgb, 0.45) * core * 0.44 + vec3(0.75, 0.92, 1.0) * coreSharp * 0.26
      : mistCol * haze * 0.28 + coreCol * core * 0.42 + vec3(0.72, 0.95, 1.0) * coreSharp * 0.44;
    fragColor = vec4(col * k, 1.0);
  } else if (uMode > 6.5) {
    // Mode 7: Small convex angular volcanic rock pebbles & ash grit silhouetted across the Exegol storm (vid1_06 ref!)
    vec2 c = vUv * 2.0 - 1.0;
    float ang = atan(c.y, c.x);
    float jag = 0.72 + 0.12 * sin(ang * 2.0 + vCol.r * 19.0) + 0.09 * cos(ang * 3.0 - vCol.g * 17.0) + 0.05 * sin(ang * 5.0 + vCol.b * 13.0);
    float d = length(c) / jag;
    if (d > 1.0) discard;
    float edgeSoft = 1.0 - smoothstep(0.72, 1.0, d);
    float rim = smoothstep(0.62, 0.94, d);
    vec3 col = mix(vec3(0.002, 0.006, 0.008), vec3(0.028, 0.12, 0.14), rim * 0.55);
    fragColor = vec4(col, edgeSoft * vCol.a);
  } else {
    // Mode 5: sharp, small, hot gold-orange (#ff9933) spark streaks at bolt impact points
    float nearFade = smoothstep(0.30, 1.0, camDist) * softParticleFade(0.25);
    float d = abs(vUv.x * 2.0 - 1.0);
    float along = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
    float core = exp(-d * d * 7.0) * along;
    vec3 col = vCol.rgb * core * 2.1 + vec3(1.0, 0.86, 0.62) * pow(core, 3.0) * 1.6;
    fragColor = vec4(col * vCol.a * nearFade, 1.0);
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
uniform vec4 uEruptCenter; // (sorcX, sorcY, sorcZ, eruptPower 0..1.3)
uniform vec4 uEruptExtra;  // (prepPower, ascendAge, climbFrac, harvestAmt)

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

float domeConeF(vec3 p) {
  const vec3 CT = vec3(0.0, 64.0, -2.2);
  const vec3 CB = vec3(0.0, 0.0, 0.2);
  float along = clamp((CT.y - p.y) / (CT.y - CB.y), 0.0, 1.3);
  vec2 c = mix(CT.xz, CB.xz, along);
  float r = mix(3.4, 7.2, along);
  float d = length(p.xz - c);
  return 1.0 - smoothstep(r * 0.28, r, d);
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

  // Full living swirling abyssal chasm vortex (visible vividly both from above in Free Fly & from dais level, zero flat horizon on tiers!)
  const float FOG_TOP = 5.2;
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
    const int STEPS = 24;
    float marchLen = min(tExit - tEnter, 78.0);
    float ds = marchLen / float(STEPS);
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float tCur = tEnter + ds * ign;
    float phaseUp = 0.62 + 0.38 * pow(clamp(dot(rd, normalize(vec3(0.0, 0.72, -0.68))), 0.0, 1.0), 2.0);
    vec3 drift1 = vec3(uTime * 0.14, -uTime * 0.08, -uTime * 0.11);
    vec3 drift2 = vec3(-uTime * 0.24, uTime * 0.12, uTime * 0.18);

    for (int i = 0; i < STEPS; i++) {
      if (tCur >= tExit || fogTrans < 0.16) break;
      vec3 p = uCamPos + rd * tCur;
      // Stormy Exegol floor-hugging mist rolling RIGHT across the dais steps & swirling through the chasm!
      float topN = vnoise3(p * vec3(0.065, 0.0, 0.065) + vec3(uTime * 0.05, 0.0, -uTime * 0.04));
      float hTop = smoothstep(3.2 + topN * 2.0, -2.8 + topN * 0.8, p.y);
      if (hTop > 0.002) {
        float hDeep = smoothstep(-2.0, -12.0, p.y);
        vec2 rel = p.xz - vec2(0.0, -1.0);
        float rad = length(rel);
        float ang = atan(rel.y, rel.x);

        float omega = 0.52 / (1.0 + rad * 0.065) + 0.09;
        float spiralTwist = log(rad + 3.6) * 1.25;
        float swirlAng = -(uTime * omega + spiralTwist);
        float cs = cos(swirlAng), sn = sin(swirlAng);
        vec3 q = vec3(rel.x * cs - rel.y * sn, p.y * 1.15 - uTime * 0.24, rel.x * sn + rel.y * cs);

        float f1 = vnoise3(q * 0.088 + drift1);
        float f2 = vnoise3((q + vec3(f1 - 0.5) * 4.8) * 0.24 + drift2);
        float fbm = f1 * 0.56 + f2 * 0.44;
        float armPhase = ang * 3.0 - log(rad + 3.2) * 3.8 - uTime * (0.66 + 0.40 / (1.0 + rad * 0.09)) + f1 * 2.8;
        float armWave = 0.5 + 0.5 * sin(armPhase);
        float vortexArms = mix(0.42, 1.42, armWave);

        float vortexRim = smoothstep(2.0, 7.6, rad) * smoothstep(40.0, 14.0, rad);
        float puffs = smoothstep(0.22 - hDeep * 0.10, 0.74 - hDeep * 0.10, fbm * mix(0.86, vortexArms, 0.35 + 0.55 * vortexRim));
        // Allow thin misty wisps to drift RIGHT across the dais floor & steps (matching vid1_03!) instead of sterile dry air
        float daisClear = clamp(smoothstep(1.2, 5.4, rad) + smoothstep(1.5, -1.2, p.y) * 0.45, 0.26, 1.0);
        float chasmSpan = smoothstep(46.0, 14.0, rad + (f1 - 0.5) * 11.0);
        float dens = (puffs * (0.44 + hDeep * 0.58) + hDeep * 0.16) * hTop * daisClear * (0.14 + 0.86 * chasmSpan);

        if (dens > 0.002) {
          float roof = vnoise3(q * 0.088 + vec3(0.0, 0.30, 0.0) + drift1);
          float skyLight = exp(-roof * 2.05 * hTop) * smoothstep(-14.5, 1.6, p.y);
          vec2 domeOff = (p.xz - vec2(0.0, 2.0)) / vec2(28.0, 36.0);
          float domeShaft = clamp(1.24 - dot(domeOff, domeOff) * 0.54, 0.16, 1.0);

          float radThrone = length(p.xz);
          float waveRing = exp(-pow(radThrone - uWaveRadius, 2.0) * 0.035) * uWaveStrength;
          float boltDist = length(p - vec3(0.0, 6.0, -3.6));
          float boltFlash = uLightning * (2.35 / (1.0 + boltDist * 0.040));

          // Authentic Exegol sickly storm-teal chasm mist (deep ink shadow -> turbulent stormy teal -> blinding mint-cyan flash!)
          vec3 shadowTint = vec3(0.001, 0.005, 0.006);
          vec3 litTint    = vec3(0.024, 0.125, 0.148) * phaseUp * (0.68 + 0.56 * armWave * vortexRim);
          vec3 scatterCol = mix(shadowTint, litTint, clamp(skyLight * domeShaft * 1.18 + 0.08, 0.0, 1.0));
          scatterCol += vec3(0.08, 0.38, 0.46) * (waveRing * 0.48 + uCrowd * 0.06 * skyLight + uSorc * 0.035 * exp(-radThrone * 0.12));
          scatterCol += vec3(0.28, 0.86, 0.92) * boltFlash * (0.35 + 0.65 * skyLight);

          float stepTrans = exp(-dens * ds * 0.22);
          fogAccum += fogTrans * scatterCol * (1.0 - stepTrans);
          fogTrans *= stepTrans;
        }
      }
      tCur += ds;
    }
  }

  // Soft side-viewed volumetric light shaft from the dome opening:
  // Clamped span + angular fade (1 - |rd.y|) so it looks dramatic from horizontal/low angles & NEVER creates a bright vertical tube from top-down Free Fly!
  float sideView = 1.0 - smoothstep(0.28, 0.68, abs(rd.y));
  if (sideView > 0.01) {
    const float CYL_R = 7.6;
    vec2 oc = uCamPos.xz - vec2(0.0, -0.8);
    float a = dot(rd.xz, rd.xz);
    float b = dot(oc, rd.xz);
    float c = dot(oc, oc) - CYL_R * CYL_R;
    float disc = b * b - a * c;
    if (a > 1e-5 && disc > 0.0) {
      float sq = sqrt(disc);
      float t0 = max(0.25, (-b - sq) / a);
      float t1 = min(min(sceneDist, 120.0), (-b + sq) / a);
      float span = min(t1 - t0, 14.0);
      if (span > 0.1) {
        const int CSTEPS = 10;
        float cds = span / float(CSTEPS);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + 0.37);
        float ct = t0 + cds * jit;
        vec3 shaft = vec3(0.0);
        float phaseC = 0.55 + 0.45 * pow(max(0.0, dot(rd, vec3(0.0, 1.0, -0.06))), 2.8);
        for (int i = 0; i < CSTEPS; i++) {
          vec3 p = uCamPos + rd * ct;
          if (p.y > 0.0 && p.y < 64.0) {
            float m = domeConeF(p);
            if (m > 0.001) {
              float wisp = vnoise3(p * vec3(0.45, 0.04, 0.45) + vec3(uTime * 0.04, -uTime * 0.16, 0.0));
              float hFade = smoothstep(0.0, 5.0, p.y) * (1.0 - smoothstep(34.0, 64.0, p.y) * 0.35);
              shaft += pow(m, 2.2) * (0.48 + 0.80 * wisp) * hFade;
            }
          }
          ct += cds;
        }
        vec3 coneCol = vec3(0.026, 0.095, 0.115) * (1.0 + uLightning * 1.15);
        fogAccum += coneCol * shaft * cds * 0.13 * phaseC * sideView * fogTrans;
      }
    }
  }

  // --- TRUE 3D RAYMARCHED VOLUMETRIC COSMIC PLASMA COLUMN, CYCLONE VORTEX RINGS & SPIRIT FUNNEL (Acts II-D, III & IV-A) ---
  // 100% volumetric from EVERY camera angle (low Director or top-down Free Fly), physically depth-occluded by throne spikes & sorcerer!
  float eruptPow = uEruptCenter.w;
  float prepPow  = uEruptExtra.x;
  float ascAge   = uEruptExtra.y;
  float climbF   = uEruptExtra.z;
  float ascFade  = (ascAge > 0.005 && ascAge < 0.995)
    ? sin(min(1.0, ascAge / 0.14) * 1.5708) * pow(1.0 - ascAge, 1.15)
    : 0.0;
  float volEnergy = max(eruptPow, max(prepPow * 0.85, ascFade));
  if (volEnergy > 0.01) {
    float ECYL_R = (eruptPow > 0.05) ? 9.2 : 5.6;
    vec2 eCenter = uEruptCenter.xz - vec2(0.0, 0.25);
    vec2 eoc = uCamPos.xz - eCenter;
    float ea = dot(rd.xz, rd.xz);
    float eb = dot(eoc, rd.xz);
    float ec = dot(eoc, eoc) - ECYL_R * ECYL_R;
    float edisc = eb * eb - ea * ec;
    if (ea > 1e-5 && edisc > 0.0) {
      float esq = sqrt(edisc);
      float et0 = max(0.25, (-eb - esq) / ea);
      float et1 = min(min(sceneDist, 120.0), (-eb + esq) / ea);
      float espan = min(et1 - et0, 22.0);
      if (espan > 0.05) {
        const int ESTEPS = 24;
        float eds = espan / float(ESTEPS);
        float ejit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + 0.61);
        float et = et0 + eds * ejit;
        vec3 plasmaAccum = vec3(0.0);
        float baseY = uEruptCenter.y + 1.55;
        float maxH = mix(13.0, 64.0, climbF);
        for (int i = 0; i < ESTEPS; i++) {
          vec3 p = uCamPos + rd * et;
          float yRel = p.y - baseY;
          if (yRel > -1.4 && yRel < maxH + 2.0) {
            vec2 rel = p.xz - eCenter;
            float r = length(rel);
            float ang = atan(rel.y, rel.x);

            if (eruptPow > 0.01 && yRel > -0.8) {
              // Fast upward-roaring helical 3D turbulent plasma field!
              float tw = yRel * 0.44 - uTime * 5.6;
              float ct = cos(tw), st = sin(tw);
              vec3 q = vec3(rel.x * ct - rel.y * st, yRel * 0.26 - uTime * 13.5, rel.x * st + rel.y * ct);
              float n1 = vnoise3(q * 0.48);
              float n2 = vnoise3(q * 1.25 + vec3(n1 * 1.8, -uTime * 4.5, n1 * 1.4));
              float turb = n1 * 0.58 + n2 * 0.42;

              // Roaring upward-surging plasma column (pinched above raised palms, expanding organically up through the spikes!)
              float hMask = smoothstep(-0.5, 1.4, yRel) * smoothstep(maxH + 1.5, maxH - 4.0, yRel);
              float coreR = mix(0.65, 1.55, smoothstep(0.0, 14.0, yRel)) * (0.78 + 0.44 * turb);
              float helixWob = 0.22 * sin(yRel * 0.62 - uTime * 9.5 + ang);
              float rEff = max(0.0, r + helixWob);
              float surgeWave = 0.62 + 0.58 * sin(yRel * 0.72 - uTime * 23.0 + n1 * 3.8);

              // Blazing white-cyan roaring ionized core + turbulent electric cobalt sheath + wide volumetric spike-scattering aura!
              float coreVol = exp(-(rEff * rEff) / max(0.18, coreR * coreR * 0.48)) * (0.45 + 0.85 * turb) * surgeWave;
              float sheathVol = exp(-rEff * 0.68) * smoothstep(0.24, 0.80, turb) * (0.55 + 0.45 * surgeWave);
              float auraVol = exp(-r * 0.24) * (0.28 + 0.72 * n1) * smoothstep(26.0, 0.0, yRel);

              // Radial palm-merge energy burst flooding light right between the obsidian throne spikes!
              float dBurst = length(vec3(rel.x, (yRel - 1.35) * 1.15, rel.y));
              float palmBurst = exp(-dBurst * dBurst * 0.16) * (0.65 + 0.45 * n2);

              // Twin TRUE 3D RAYMARCHED swirling plasma cyclone rings at yRel=4.4m & 9.6m (ZERO flat 2D hula-hoops!)
              float dRing1 = length(vec2(r - (2.15 + (n1 - 0.5) * 0.55), (yRel - 4.35) * 2.1));
              float dRing2 = length(vec2(r - (3.10 + (n2 - 0.5) * 0.70), (yRel - 9.40) * 1.8));
              float sw1 = 0.5 + 0.5 * sin(ang * 3.0 - uTime * 4.8 + n1 * 3.2);
              float sw2 = 0.5 + 0.5 * sin(ang * 2.0 + uTime * 3.6 + n2 * 3.0);
              float ringVol = (exp(-dRing1 * dRing1 * 1.55) * (0.45 + 0.75 * sw1)
                             + exp(-dRing2 * dRing2 * 1.15) * (0.35 + 0.65 * sw2) * 0.78) * smoothstep(0.22, 0.78, turb);

              // Raw Exegol blinding mint-cyan / storm-teal cataclysm column (matches vid1_01 & vid2_full_06!)
              vec3 colCore  = vec3(0.72, 1.0, 0.96);
              vec3 colCyan  = vec3(0.12, 0.78, 0.84);
              vec3 colTeal  = vec3(0.06, 0.40, 0.58);
              // Billowing storm-cloud explosion overhead as the beam hits the cavern clouds
              float cloudExplode = smoothstep(10.0, 32.0, yRel) * exp(-r * 0.16) * (0.4 + 0.8 * turb);
              vec3 sampleCol = colCore * (coreVol * 0.46 + palmBurst * 0.28)
                             + colCyan * (sheathVol * 0.30 + ringVol * 0.18 + auraVol * 0.095 + cloudExplode * 0.26)
                             + colTeal * (sheathVol * 0.16 * (1.0 - n2) + auraVol * 0.075);
              plasmaAccum += sampleCol * hMask * eruptPow * eds * 0.38;
            }

            if (prepPow > 0.01 && yRel > -0.6 && yRel < 6.5) {
              float dPrep = length(vec3(rel.x, (yRel - 0.85) * 1.1, rel.y));
              float nP = vnoise3(p * 0.85 - vec3(0.0, uTime * 5.2, 0.0));
              float pVol = exp(-dPrep * dPrep * 0.28) * (0.42 + 0.78 * nP);
              plasmaAccum += mix(vec3(0.16, 0.55, 1.0), vec3(0.50, 0.88, 1.0), pVol) * pVol * prepPow * eds * 0.24;
            }

            if (ascFade > 0.01 && yRel > -0.4 && yRel < 16.0) {
              // True 3D volumetric swirling turquoise-cobalt spirit ascension funnel (Act IV-A!)
              float twA = yRel * 0.62 - uTime * 3.4;
              float cta = cos(twA), sta = sin(twA);
              vec3 qA = vec3(rel.x * cta - rel.y * sta, yRel * 0.38 - uTime * 5.5, rel.x * sta + rel.y * cta);
              float nA = vnoise3(qA * 0.65) * 0.6 + vnoise3(qA * 1.55) * 0.4;
              float rFunnel = mix(0.45, 2.35, smoothstep(0.0, 12.0, yRel));
              float dFunnel = abs(r - rFunnel * (0.65 + 0.45 * nA));
              float fMask = smoothstep(-0.3, 1.2, yRel) * smoothstep(15.5, 4.0, yRel);
              float funVol = (exp(-dFunnel * dFunnel * 1.4) * 0.72 + exp(-r * r * 0.45) * 0.45) * smoothstep(0.26, 0.80, nA);
              plasmaAccum += mix(vec3(0.14, 0.70, 0.92), vec3(0.42, 0.86, 1.0), nA) * funVol * fMask * ascFade * eds * 0.30;
            }
          }
          et += eds;
        }
        fogAccum += plasmaAccum;
      }
    }
  }
  fragColor = vec4(fogAccum, fogTrans);
}`;

// --- SHADER 4A-COMP: Joint-Bilateral Volumetric Fog Composite onto Opaque Scene BEFORE Emissive FX ---
// Blending with (ONE, SRC_ALPHA) computes dst = dst * vf.a + vf.rgb so opaque stone gets full swirling chasm fog
// while soul siphon streams, lightning & plasma vortex drawn AFTERWARD glow cleanly over the mist (ZERO circular cutoff!)
const FOG_COMP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVolFog;
uniform sampler2D uDepth;
void main() {
  vec2 fsz = vec2(textureSize(uVolFog, 0));
  vec2 fp = vUv * fsz - 0.5;
  vec2 ff = fract(fp);
  ivec2 fi = ivec2(floor(fp));
  float zc = 1.0 / max(1.0 - texture(uDepth, vUv).r, 1e-6);
  vec4 vf = vec4(0.0);
  float wsum = 0.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      ivec2 c = clamp(fi + ivec2(i, j), ivec2(0), ivec2(fsz) - 1);
      vec2 cuv = (vec2(c) + 0.5) / fsz;
      float zi = 1.0 / max(1.0 - texture(uDepth, cuv).r, 1e-6);
      float bw = (i == 0 ? 1.0 - ff.x : ff.x) * (j == 0 ? 1.0 - ff.y : ff.y);
      float w = (bw + 1e-3) / (0.02 + abs(zi - zc) / zc);
      vf += texelFetch(uVolFog, c, 0) * w;
      wsum += w;
    }
  }
  vf /= wsum;
  fragColor = vec4(vf.rgb, clamp(vf.a, 0.16, 1.0));
}`;

// --- SHADER 4B: Filmic Post-Process (HDR Mip-Pyramid Bloom + ACES + Cold Exegol Grade + Grain) ---
const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uScene;
uniform vec2 uTexel;
uniform float uTime;
uniform float uLightning;
uniform float uCrowd;
uniform float uFinaleSurge;
uniform float uBloomThresh; // 1.0 on HDR RGBA16F targets -> ONLY HDR cores (bolts, spirit) bloom

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 sceneVol = textureLod(uScene, vUv, 0.0).rgb;

  // HDR-only bloom + subtle anamorphic horizontal Exegol cinema lens streak on blinding lightning cores!
  vec3 th = vec3(uBloomThresh);
  vec3 bloom = max(vec3(0.0), textureLod(uScene, vUv, 1.5).rgb - th * 0.56) * 0.50;
  bloom += max(vec3(0.0), textureLod(uScene, vUv, 3.0).rgb - th * 0.32) * 0.42;
  bloom += max(vec3(0.0), textureLod(uScene, vUv, 4.5).rgb - th * 0.20) * 0.38;
  // Horizontal anamorphic teal halation streak (classic cinema lens flare on blinding storm lightning!)
  vec3 streak = vec3(0.0);
  for (int k = -3; k <= 3; k++) {
    float off = float(k) * uTexel.x * 18.0;
    vec3 sp = textureLod(uScene, vec2(clamp(vUv.x + off, 0.002, 0.998), vUv.y), 2.5).rgb;
    streak += max(vec3(0.0), sp - th * 0.72) * (1.0 - abs(float(k)) * 0.22);
  }
  bloom += streak * 0.055 * vec3(0.45, 0.95, 1.0);

  vec3 col = sceneVol + bloom * vec3(0.42, 0.94, 0.98) * (0.86 + uFinaleSurge * 0.36);

  // Authentic Exegol Cinema Grade: crushed ink-black shadows (#010304) + sickly storm-teal midtones + mint-cyan highlights!
  col = aces(col * 1.12);
  col = pow(col, vec3(1.0 / 2.02));
  // Crush deep shadow toe for heavy oppressive cinema contrast (kills sterile grey bathroom look!)
  col = max(vec3(0.0), col - vec3(0.016)) / 0.984;
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.36);
  col *= vec3(0.84, 1.01, 1.03);

  vec2 q = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(q * vec2(0.92, 1.08), q * vec2(0.92, 1.08)) * 0.68;
  col *= clamp(vig, 0.05, 1.0);
  // Gritty 35mm cinema film grain (eliminates sterile clean CG look!)
  float grain = (fract(sin(dot(vUv * 1020.0 + uTime * 37.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.036;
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

// Distribute 6,000 hooded cultist instances across 5 tiers split into Near LOD (Tiers 1-2, 1070-tri Blender Monk) & Far LOD (Tiers 3-5, 280-tri Blender Hollow-Cowl Monk)!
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
    const stepDr = (tr.rFloor1 - tr.rFloor0) / tr.rows;
    const stepDy = tr.yRise / tr.rows;
    for (let r = 0; r < tr.rows && total < maxCount; r++) {
      // Seat each row squarely on the flat center of its horizontal basalt step!
      const stepMidR = tr.rFloor0 + (r + 0.52) * stepDr;
      const stepY = tr.yFloor0 + r * stepDy;
      for (let c = 0; c < perRow && total < maxCount; c++) {
        const cf = (c + 0.15 + rng() * 0.7) / perRow;
        let ang = mix(angMin, angMax, cf);
        const rad = clamp(stepMidR + (rng() - 0.5) * (stepDr * 0.36), tr.rFloor0 + r * stepDr + 0.28, tr.rFloor0 + (r + 1) * stepDr - 0.28);
        // Keep a clean 1.25m personal foreground clearing around Tier 2 Hero Monk #0 (ang=0.460, row=0) so no neighbor clips into him!
        if (t === 1 && Math.abs(ang - 0.460) < 0.036 && r === 0) {
          ang += (ang >= 0.460 ? 0.042 : -0.042);
        }
        const wx = Math.sin(ang) * rad;
        const wz = 4.0 + Math.cos(ang) * rad;
        const wy = stepY;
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
  // Designate 3 exact Hero Cultists in Near LOD (Tier 2 front horizontal step 0 & step 1, clear of buttresses)
  const heroSpecs = [
    { ang: 0.460, row: 0, scaleY: 1.12, phase: 0.25 },
    { ang: 0.415, row: 1, scaleY: 1.04, phase: 0.42 },
    { ang: 0.508, row: 1, scaleY: 1.05, phase: 0.18 },
  ];
  const heroCultists = [];
  const trHero = tiers[1];
  const hStepDr = (trHero.rFloor1 - trHero.rFloor0) / trHero.rows;
  const hStepDy = trHero.yRise / trHero.rows;
  const nearCount = near0.length / 4;
  for (let h = 0; h < heroSpecs.length && h < nearCount; h++) {
    const hs = heroSpecs[h];
    const slot = nearCount - 1 - h;
    const hRad = trHero.rFloor0 + (hs.row + 0.48) * hStepDr;
    const wx = Math.sin(hs.ang) * hRad;
    const wz = 4.0 + Math.cos(hs.ang) * hRad;
    const wy = trHero.yFloor0 + hs.row * hStepDy;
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

// 6-ACT FORCE-LIGHTNING ENGINE (jagged fractal discharge, re-struck 16x per second):
//   - Act I   (0.000..0.221): stair descent -> faint static between the palms near the precipice
//   - Act II  (0.221..0.597): soul harvest -> short crackling arcs between the palms (siphon veils = Mode 4)
//   - Act II-D(0.597..0.696): compression + beast-roar wind-up -> arcs, grounding strikes, rising whips
//   - Act III (0.696..0.873): twin jagged discharges erupting from BOTH palms, braiding into a column that feeds a
//                             swirling plasma disk overhead (disk = Mode 4 smoke) + violet/cobalt branches
//                             + grounding strikes onto the stairs (warm sparks drawn separately)
//   - Act IV-A(0.873..0.960): a few short cobalt crackles around the ascending spirit (no long vertical strings)
// Synchronized intermittent high-voltage grounding strike gate (replaces static planted "zimne ognie" sparklers!)
function groundingStrikeGate(timeSec, idx) {
  const rate = 2.6 + (idx % 3) * 0.75;
  const phase = (timeSec * rate + idx * 1.618) % 1.0;
  // Brief violent crackle bursts (~38% duty cycle) with rapid high-voltage re-strike flicker
  const burst = smoothstepJS(0.0, 0.04, phase) * (1.0 - smoothstepJS(0.28, 0.42, phase));
  const flick = 0.55 + 0.45 * Math.sin(timeSec * (52.0 + idx * 11.0));
  return burst * flick;
}

function buildHandForceLightning(timeSec, palmL, palmR, intensity, finaleProgress, camPos, sorcOrigin = [0, 0.28, 2.68], harvestWave = 0) {
  let s = (Math.floor(timeSec * 24) * 2654435761) >>> 0;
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
      const minW = dCam * 0.0020;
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

  // Stepped-leader midpoint displacement: crisp multi-scale fractal kinks (NEVER coarse 3-meter triangles!)
  function jagged(p0, p1, depth, rough = 0.19) {
    let pts = [p0, p1];
    for (let d = 0; d < depth; d++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const amp = len * rough;
        next.push([
          (a[0] + b[0]) * 0.5 + (rng() - 0.5) * 2.0 * amp,
          (a[1] + b[1]) * 0.5 + (rng() - 0.5) * 0.7 * amp,
          (a[2] + b[2]) * 0.5 + (rng() - 0.5) * 2.0 * amp,
        ], b);
      }
      pts = next;
    }
    return pts;
  }
  function strand(points, depth, rough) {
    const out = [];
    for (let i = 0; i < points.length - 1; i++) {
      const leg = jagged(points[i], points[i + 1], depth, rough);
      for (let k = (i === 0 ? 0 : 1); k < leg.length; k++) out.push(leg[k]);
    }
    return out;
  }
  // Vivid blinding Exegol mint-cyan plasma core + raw electric storm-teal/cobalt corona (matches movie ref!)
  function emitBolt(pts, w0, w1, alpha, violet = 0.0) {
    emitRibbon(pts, w0 * 5.6, w1 * 5.6, alpha * 0.26, mix(0.10, 0.22, violet), mix(0.82, 0.62, violet), mix(0.88, 1.0, violet));
    emitRibbon(pts, w0 * 0.82, w1 * 0.82, alpha * 1.65, mix(0.76, 0.68, violet), mix(1.00, 0.94, violet), mix(0.96, 1.0, violet));
  }
  function emitBranches(pts, side, count, reach, alpha, violet) {
    for (let k = 0; k < count; k++) {
      const i = 2 + Math.floor(rng() * Math.max(1, pts.length - 4));
      const o = pts[i];
      const len = reach * (0.45 + rng() * 0.80);
      const e = [
        o[0] + side * len * (0.55 + rng() * 0.65) + (rng() - 0.5) * len * 0.55,
        o[1] + len * (rng() * 0.95 - 0.28),
        o[2] + (rng() - 0.5) * len * 0.95,
      ];
      const b = jagged(o, e, 4, 0.24);
      emitBolt(b, 0.011, 0.0025, alpha * (0.55 + rng() * 0.45), violet);
      if (rng() < 0.52) {
        const j = 3 + Math.floor(rng() * (b.length - 5));
        const o2 = b[Math.min(b.length - 1, j)];
        const e2 = [o2[0] + side * len * 0.48 * rng(), o2[1] + (rng() - 0.4) * len * 0.5, o2[2] + (rng() - 0.5) * len * 0.45];
        emitBolt(jagged(o2, e2, 3, 0.26), 0.006, 0.0018, alpha * 0.58, Math.min(1, violet + 0.22));
      }
    }
  }

  const sx = sorcOrigin[0], sy = sorcOrigin[1], sz = sorcOrigin[2];
  const palms = [{ pos: palmL, side: -1 }, { pos: palmR, side: 1 }];

  // --- ACT I: faint static between palms near the cliff edge ---
  if (finaleProgress < 0.221) {
    const pre = smoothstepJS(0.14, 0.221, finaleProgress);
    if (pre < 0.02) return new Float32Array(0);
    if (rng() < 0.6) emitBolt(jagged(palmL, palmR, 4, 0.22), 0.006, 0.006, intensity * pre * 0.5, 0.3);
    return new Float32Array(verts);
  }

  // --- ACT II: crackling arcs between the palms while the souls pour in ---
  if (finaleProgress < 0.597) {
    const chg = clamp((finaleProgress - 0.221) / 0.376, 0, 1);
    if (chg > 0.14) {
      const kPow = smoothstepJS(0.14, 0.95, chg);
      for (let k = 0; k < 2; k++) emitBolt(jagged(palmL, palmR, 5, 0.24), 0.008 + kPow * 0.008, 0.008 + kPow * 0.008, intensity * kPow * 0.8, 0.2 + k * 0.4);
    }
    return new Float32Array(verts);
  }

  // Grounding strike points on the stair lips (synchronized with intermittent electrical arc bursts!)
  const strikes = (side) => [
    { pt: [sx + side * 2.25, sy + 0.04, sz + 0.22], id: side < 0 ? 0 : 1 },
    { pt: [sx + side * 1.65, 0.86, 1.30],           id: side < 0 ? 2 : 3 },
  ];

  // --- ACT II-D: compression + beast-roar wind-up ---
  if (finaleProgress < 0.696) {
    const prepU = clamp((finaleProgress - 0.597) / 0.099, 0, 1);
    const roarU = smoothstepJS(0.42, 1.0, prepU);
    for (let k = 0; k < 3; k++) emitBolt(jagged(palmL, palmR, 5, 0.26), 0.011 + prepU * 0.010, 0.011, intensity * (0.85 + prepU * 0.45), 0.25 + k * 0.3);
    for (const pm of palms) {
      for (const st of strikes(pm.side)) {
        const gate = groundingStrikeGate(timeSec, st.id);
        if (gate < 0.06) continue;
        const tgt = st.pt;
        const mid = [mix(pm.pos[0], tgt[0], 0.5) + pm.side * 0.42, mix(pm.pos[1], tgt[1], 0.45) + 0.28, mix(pm.pos[2], tgt[2], 0.5)];
        const g = strand([pm.pos, mid, tgt], 4, 0.24);
        emitBolt(g, 0.015, 0.006, intensity * (0.65 + prepU * 0.5) * gate, 0.50);
        emitBranches(g, pm.side, 2, 1.1, intensity * 0.55 * gate, 0.85);
      }
      if (roarU > 0.02) {
        const tip = [sx + pm.side * mix(0.5, 1.8, roarU), mix(sy + 3.0, sy + 14.0, roarU), sz - 0.3 * roarU];
        const mid = [sx + pm.side * 0.4, mix(pm.pos[1] + 1.2, sy + 6.0, roarU), sz];
        const w = strand([pm.pos, mid, tip], 5, 0.20);
        emitBolt(w, 0.024 + roarU * 0.016, 0.012, intensity * roarU * 1.2, 0.25);
        emitBranches(w, pm.side, 4, 2.0, intensity * roarU * 0.78, 0.88);
      }
    }
    return new Float32Array(verts);
  }

  // --- ACT IV-A: electric cobalt-violet lightning tendrils weaving violently up the ascending spirit vortex! ---
  if (finaleProgress >= 0.873) {
    const vAge = clamp((finaleProgress - 0.873) / 0.082, 0, 1);
    if (vAge >= 0.98) return new Float32Array(0);
    const fade = Math.sin(Math.min(1, vAge / 0.12) * Math.PI * 0.5) * Math.pow(1.0 - vAge, 1.15);
    const lift = 0.35 + Math.pow(vAge, 0.78) * 3.45;
    const cy = sy + 1.45 + lift;
    for (let k = 0; k < 8; k++) {
      if (rng() < 0.18) continue;
      const a0 = k * 0.95 + timeSec * 2.4 + rng() * 0.35;
      const r0 = 0.75 + rng() * 0.85;
      const p0 = [sx + Math.cos(a0) * r0, cy - 1.1 + rng() * 2.8, sz + Math.sin(a0) * r0];
      const a1 = a0 + (rng() - 0.5) * 1.4;
      const r1 = r0 + 0.35 + rng() * 0.75;
      const p1 = [sx + Math.cos(a1) * r1, p0[1] + 1.4 + rng() * 2.4, sz + Math.sin(a1) * r1];
      emitBolt(jagged(p0, p1, 4, 0.27), 0.010, 0.003, fade * 1.05, k % 3 === 0 ? 0.35 : 0.96);
    }
    return new Float32Array(verts);
  }

  // --- ACT III: LIVING, VIOLENT, UPWARD-SURGING BRAIDED FORCE LIGHTNING STORM FROM BOTH PALMS (matches Nano Banana!) ---
  const eruptAge = (finaleProgress - 0.696) / 0.177;
  const climbFrac = clamp(0.32 + ((finaleProgress - 0.696) / 0.028) * 0.68, 0.32, 1.0);
  const pulse = 0.90 + 0.20 * Math.sin(timeSec * 36.0);
  const power = intensity * pulse * (1.05 + eruptAge * 0.25);
  const conv = [sx, sy + 3.45, sz - 0.14];
  const diskC = [sx, sy + 5.72, sz - 0.4];
  const topY = mix(sy + 14.0, 64.0, climbFrac);
  const top = [sx + Math.sin(timeSec * 1.6) * 0.55, topY, mix(sz - 0.4, 0.4, climbFrac)];

  // Smoothly writhing, upward-advecting high-density fractal plasma trunk (18 waypoints x depth 3 = 144 crisp segments!)
  function buildLivingTrunk(startPos, side, phaseOff, radiusScale, rough, freqMul = 1.0) {
    const waypoints = [startPos];
    const nWay = 18;
    for (let wi = 1; wi <= nWay; wi++) {
      const f = wi / nWay;
      const y = mix(startPos[1], top[1], Math.pow(f, 1.24));
      const merge = smoothstepJS(0.0, 0.22, f);
      const baseX = mix(mix(startPos[0], conv[0], merge), top[0], Math.pow(f, 1.32));
      const baseZ = mix(mix(startPos[2], conv[2], merge), top[2], Math.pow(f, 1.32));
      // Bow naturally outward from palms, slam violently together above head, then braid turbulently skyward!
      const palmBow = Math.sin(Math.min(1.0, f / 0.16) * Math.PI) * 0.36 * side;
      const pinch = 0.18 + 0.62 * Math.sin(f * Math.PI) + 0.35 * f;
      const ang = f * 15.0 * side * freqMul + phaseOff - timeSec * 11.5 * side;
      const rHelix = radiusScale * pinch;
      const wave = Math.sin(f * 22.0 - timeSec * 18.0 + phaseOff) * 0.18 * pinch;
      waypoints.push([
        baseX + palmBow + Math.cos(ang) * rHelix + wave + (rng() - 0.5) * 0.16 * pinch,
        y,
        baseZ + Math.sin(ang) * rHelix - wave * 0.7 + (rng() - 0.5) * 0.16 * pinch,
      ]);
    }
    return strand(waypoints, 3, rough);
  }

  for (const pm of palms) {
    // 1. Blazing thick white-cyan primary palm discharge braiding violently upward (2 intertwined trunks per hand!)
    const mainA = buildLivingTrunk(pm.pos, pm.side, 0.0, 0.46, 0.20, 1.0);
    emitBolt(mainA, 0.036, 0.048, power * 1.65, 0.06);
    emitBranches(mainA.slice(0, Math.floor(mainA.length * 0.72)), pm.side, 9, 2.6, power * 0.90, 0.92);

    const mainB = buildLivingTrunk(pm.pos, -pm.side, Math.PI * 0.85, 0.34, 0.23, 1.18);
    emitBolt(mainB, 0.024, 0.032, power * 1.35, 0.16);

    // 2. Electric violet-cobalt (#5c2eff) whip-arcs coiling widely & crackling around the volumetric plasma column!
    const vioA = buildLivingTrunk(pm.pos, pm.side, 1.85, 0.92, 0.26, 0.85);
    emitBolt(vioA, 0.014, 0.018, power * 1.15, 0.98);
    emitBranches(vioA.slice(0, Math.floor(vioA.length * 0.65)), pm.side, 6, 3.0, power * 0.72, 1.0);

    // 3. Palm-fan micro-lightning arcing directly out of his fingers into the air!
    for (let f = 0; f < 3; f++) {
      const fEnd = [
        pm.pos[0] + pm.side * (0.65 + rng() * 1.15),
        pm.pos[1] + (rng() - 0.25) * 1.45,
        pm.pos[2] + (rng() - 0.5) * 1.1,
      ];
      emitBolt(jagged(pm.pos, fEnd, 4, 0.28), 0.008, 0.002, power * 0.78, 0.75);
    }

    // 4. Intermittent violent grounding arcs snapping onto the wet basalt steps (synchronized with arc-spatter sparks!)
    for (const st of strikes(pm.side)) {
      const gate = groundingStrikeGate(timeSec, st.id);
      if (gate < 0.06) continue;
      const tgt = st.pt;
      const mid = [mix(pm.pos[0], tgt[0], 0.48) + pm.side * (0.48 + rng() * 0.45), mix(pm.pos[1], tgt[1], 0.44) + 0.35, mix(pm.pos[2], tgt[2], 0.5)];
      const g = strand([pm.pos, mid, tgt], 5, 0.25);
      emitBolt(g, 0.020, 0.008, power * 1.25 * gate, 0.55);
      emitBranches(g, pm.side, 3, 1.5, power * 0.72 * gate, 0.90);
    }
  }

  // Erratic electric crackles skimming the twin 3D volumetric cyclone vortex rings
  for (let k = 0; k < 8; k++) {
    const ringY = (k < 4) ? (sy + 5.85) : (sy + 10.90);
    const rr = (k < 4) ? (2.05 + (k % 2) * 0.32) : (3.05 + (k % 2) * 0.42);
    const a0 = timeSec * (k % 2 ? -2.9 : 3.5) + k * 1.57;
    const span = 1.6 + rng() * 1.4;
    const arc = [];
    for (let i = 0; i <= 9; i++) {
      const a = a0 + span * (i / 9);
      const tiltY = Math.sin(a) * 0.24;
      arc.push([diskC[0] + Math.cos(a) * rr, ringY + tiltY + (rng() - 0.5) * 0.14, diskC[2] + Math.sin(a) * rr]);
    }
    emitBolt(strand(arc, 2, 0.22), 0.011, 0.006, power * 0.82, k < 4 ? 0.28 : 0.96);
  }

  // Dome spiderweb once the braided storm slams into the parted cavern roof
  if (climbFrac > 0.80) {
    const domePow = clamp((climbFrac - 0.80) / 0.20, 0, 1) * power;
    for (let k = 0; k < 10; k++) {
      const ang = (k / 10.0) * Math.PI * 2 + rng() * 0.4;
      const reach = 18.0 + rng() * 22.0;
      const dEnd = [Math.cos(ang) * reach, 44.0 + rng() * 14.0, 4.0 + Math.sin(ang) * reach];
      emitBolt(jagged(top, dEnd, 5, 0.23), 0.042, 0.010, domePow * 0.90, 0.82);
    }
  }
  return new Float32Array(verts);
}

// Delicate fragmented smoky ionization tendrils riding the 3D volumetric cyclone rings (NO flat 2D glowing hula-hoops!)
function buildPlasmaDisk(timeSec, sorcOrigin, power, camPos) {
  if (power < 0.04) return new Float32Array(0);
  const [sx, sy, sz] = sorcOrigin;
  const c = [sx, sy + 5.85, sz - 0.35];
  const verts = [];
  // Soft feathery turbulent wisps gently augmenting the 3D raymarched volumetric vortex tori
  const rings = [
    { rIn: 1.55, rOut: 2.65, yOff: 0.0,  spd:  2.4, alpha: 0.32, col: [0.36, 0.82, 1.0] },
    { rIn: 2.45, rOut: 3.75, yOff: 5.05, spd: -1.8, alpha: 0.26, col: [0.38, 0.42, 1.0] },
  ];
  const segs = 36;
  for (let ri = 0; ri < rings.length; ri++) {
    const rg = rings[ri];
    const aRot = timeSec * rg.spd;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const a0 = t0 * Math.PI * 2 + aRot;
      const a1 = t1 * Math.PI * 2 + aRot;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const y0 = c[1] + rg.yOff + s0 * 0.24 + Math.sin(a0 * 3.0 - timeSec * 3.2) * 0.14;
      const y1 = c[1] + rg.yOff + s1 * 0.24 + Math.sin(a1 * 3.0 - timeSec * 3.2) * 0.14;
      const pIn0  = [c[0] + c0 * rg.rIn,  y0, c[2] + s0 * rg.rIn];
      const pOut0 = [c[0] + c0 * rg.rOut, y0, c[2] + s0 * rg.rOut];
      const pOut1 = [c[0] + c1 * rg.rOut, y1, c[2] + s1 * rg.rOut];
      const pIn1  = [c[0] + c1 * rg.rIn,  y1, c[2] + s1 * rg.rIn];
      const w0 = Math.pow(0.5 + 0.5 * Math.sin(a0 * 2.0 - timeSec * 4.5 + ri * 2.1), 1.6) * power * rg.alpha;
      const w1 = Math.pow(0.5 + 0.5 * Math.sin(a1 * 2.0 - timeSec * 4.5 + ri * 2.1), 1.6) * power * rg.alpha;
      const quad = [
        [pIn0,  0.15, t0 * 5.0, w0],
        [pOut0, 0.95, t0 * 5.0, w0],
        [pOut1, 0.95, t1 * 5.0, w1],
        [pIn0,  0.15, t0 * 5.0, w0],
        [pOut1, 0.95, t1 * 5.0, w1],
        [pIn1,  0.15, t1 * 5.0, w1],
      ];
      for (const [pt, u, v, al] of quad) verts.push(pt[0], pt[1], pt[2], u, v, rg.col[0], rg.col[1], rg.col[2], al);
    }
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
          const grow = Math.sin(Math.min(1.0, t / 0.07) * Math.PI * 0.5);
          return 0.035 + (wStart - 0.035) * grow * Math.pow(1.0 - t, 0.6) + wEnd * t;
        }
        const bloom = Math.sin(Math.min(1.0, t / 0.20) * Math.PI * 0.5);
        const taper = Math.pow(1.0 - t, 0.82);
        return wEnd + (wStart - wEnd) * (0.14 + 0.86 * bloom) * taper;
      };
      const d0 = Math.hypot(camPos[0] - p0[0], camPos[1] - p0[1], camPos[2] - p0[2]);
      const d1 = Math.hypot(camPos[0] - p1[0], camPos[1] - p1[1], camPos[2] - p1[2]);
      const w0 = Math.min(prof(t0), Math.max(0.03, d0 * 0.09));
      const w1 = Math.min(prof(t1), Math.max(0.03, d1 * 0.09));
      const s0 = sides[i], s1 = sides[i + 1];
      const a  = [p0[0] - s0[0] * w0, p0[1] - s0[1] * w0, p0[2] - s0[2] * w0];
      const b0 = [p0[0] + s0[0] * w0, p0[1] + s0[1] * w0, p0[2] + s0[2] * w0];
      const c  = [p1[0] + s1[0] * w1, p1[1] + s1[1] * w1, p1[2] + s1[2] * w1];
      const d  = [p1[0] - s1[0] * w1, p1[1] - s1[1] * w1, p1[2] - s1[2] * w1];
      const nf0 = closeUpBloom ? 1.0 : smoothstepJS(3.0, 11.0, d0), nf1 = closeUpBloom ? 1.0 : smoothstepJS(3.0, 11.0, d1);
      // Fully faded segments next to the lens cover huge screen areas for nothing: skip them (fill-rate!)
      if (alpha * Math.max(nf0, nf1) < 0.004) continue;
      const quad = [[a, 0, t0, nf0], [b0, 1, t0, nf0], [c, 1, t1, nf1], [a, 0, t0, nf0], [c, 1, t1, nf1], [d, 0, t1, nf1]];
      for (const [pt, u, v, nf] of quad) verts.push(pt[0], pt[1], pt[2], u, v, tint[0], tint[1], tint[2], alpha * nf);
    }
  }

  // Upgrade #2: Silky non-linearly sampled S-Curved Ectoplasm Rivers (dense near mouth/camera -> ZERO angular 90° kinks!)
  function makeTautThread(srcPt, dstPt, bowY, spreadX, spreadY, phase, segs = 32, denseStart = false) {
    const pts = [];
    const dist = Math.hypot(dstPt[0] - srcPt[0], dstPt[1] - srcPt[1], dstPt[2] - srcPt[2]);
    const waveScale = clamp(dist * 0.044, 0.28, 1.55);
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      // Non-linear parameterization puts ~18 buttery-smooth segments right near the monk's mouth & close-up camera!
      const f = denseStart ? Math.pow(u, 1.85) : (u * u * 0.55 + u * 0.45);
      const fan = Math.pow(1.0 - f, 1.35);
      const env = Math.sin(f * Math.PI);
      const sCurveY = (Math.sin(f * 5.2 - timeSec * 3.6 + phase) * 0.72 + Math.cos(f * 9.4 - timeSec * 5.4 + phase * 1.7) * 0.28) * waveScale * env;
      const sCurveX = (Math.cos(f * 4.6 - timeSec * 3.2 + phase * 1.3) * 0.68 + Math.sin(f * 8.2 - timeSec * 4.8 - phase) * 0.32) * waveScale * 0.72 * env;
      const sCurveZ = Math.sin(f * 5.8 - timeSec * 4.2 + phase * 0.8) * waveScale * 0.38 * env;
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

      // Skip coarse sector ribbons whose origin is right next to the close-up camera (hero mouthMonks replace them smoothly!)
      const dCamSrc = Math.hypot(srcPt[0] - camPos[0], srcPt[1] - camPos[1], srcPt[2] - camPos[2]);
      if (dCamSrc < 11.5) continue;

      // 1. Silky translucent smoky soul river across the chasm (restrained alpha so overdraw NEVER blows out!)
      const veilPts = makeTautThread(srcPt, dstPt, 1.8 + ph * 1.4, 0, 0, idx * 1.7, 24, false);
      emitTautVeil(veilPts, 0.95, 0.10, a * 0.20);

      // 2. One narrower silky wisp weaving off the main river
      const s = idx % threadOffsets.length;
      const fPts = makeTautThread(srcPt, dstPt, 1.5 + ph * 1.3 + s * 0.25, threadOffsets[s][0], threadOffsets[s][1], idx * 2.3 + s * 1.3, 24, false);
      if (ti < 2) emitTautVeil(fPts, 0.52, 0.12, a * 0.14);
    }
  }

  // DEDICATED HERO MONK CLOSE-UP DYAD STREAMS: anchored MILLIMETER-EXACT to the live SCENE_VS arched-back mouth!
  // Uses exact waist-pivot rotation (bendAng = -0.26 * soulFlash around y=0.72) + denseStart=true -> ZERO chest offset, ZERO 90° kinks!
  for (let h = 0; h < heroCultists.length; h++) {
    const hc = heroCultists[h];
    const age = harvestWave - hc.drainTrigger;
    const drainProg = clamp(age * 1.18, 0, 1);
    const env = smoothstepJS(0.0, 0.14, drainProg) * (1.0 - smoothstepJS(0.76, 0.98, drainProg));
    if (env < 0.02) continue;
    const fx = Math.sin(hc.yaw), fz = Math.cos(hc.yaw);
    const rx = fz, rz = -fx;
    // Exact match to SCENE_VS surgeArch = -soulFlash * 0.26 rotating local mouth (0, 1.578, 0.088) around wPivot=(0, 0.72, 0)!
    const soulFlash = smoothstepJS(0.0, 0.14, drainProg) * (1.0 - smoothstepJS(0.72, 0.95, drainProg));
    const bend = -0.26 * soulFlash;
    const relY = 1.578 - 0.72, relZ = 0.088;
    const mLocalY = 0.72 + relY * Math.cos(bend) - relZ * Math.sin(bend);
    const mLocalZ = relY * Math.sin(bend) + relZ * Math.cos(bend);
    const collapseDrop = smoothstepJS(0.76, 1.0, drainProg) * 0.82;
    const mouthPt = [hc.x + fx * mLocalZ, hc.y + mLocalY * hc.scaleY - collapseDrop, hc.z + fz * mLocalZ];
    const a = env * harvestAmt;
    // Silky, buttery-smooth S-curved curl leaving the exact open mouth (dense near mouth via denseStart=true!)
    const riseOut = (pts, k) => {
      const n = pts.length - 1;
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        const f = Math.pow(u, 1.85);
        // Smooth exit forward & upward from mouth before sweeping gracefully across the amphitheater!
        const exitFwd = smoothstepJS(0.0, 0.04, f) * (1.0 - smoothstepJS(0.08, 0.26, f)) * 0.28;
        const r = smoothstepJS(0.0, 0.14, f) * Math.pow(1.0 - f, 0.85);
        const curl = smoothstepJS(0.0, 0.05, f) * (1.0 - smoothstepJS(0.28, 0.72, f)) * 1.45;
        pts[i][0] += fx * exitFwd;
        pts[i][2] += fz * exitFwd;
        pts[i][1] += r * (1.45 + k * 0.24) + Math.sin(f * 4.8 - timeSec * 1.9 + k * 1.8 + h) * 0.20 * curl;
        const sw = Math.cos(f * 4.0 - timeSec * 1.6 + k * 1.5 + h * 1.3) * 0.30 * curl;
        pts[i][0] += sw * fz;
        pts[i][2] -= sw * fx;
        pts[i][0] += rx * r * (0.65 - k * 0.45);
        pts[i][2] += rz * r * (0.65 - k * 0.45);
      }
      return pts;
    };
    const funnelPts = riseOut(makeTautThread(mouthPt, palmR, 0.75 + h * 0.12, 0, 0, 11.3 + h * 3.1, 34, true), 0);
    // Delicate silky braided ectoplasm filaments pouring out of each monk's screaming mouth (ZERO blown-out cyan wash!)
    emitTautVeil(funnelPts, 0.115, 0.036, a * 0.42, true);
    const sp = [mouthPt[0] + rx * 0.012, mouthPt[1] + 0.010, mouthPt[2] + rz * 0.012];
    const fPts = riseOut(makeTautThread(sp, palmR, 0.66 + (h % 3) * 0.16, 0, 0, 23.0 + h * 5.0, 34, true), 1);
    emitTautVeil(fPts, 0.048, 0.018, a * 0.48, true);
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
  // Tight, silky VERTICALLY rising flame-like spirit vortex wrapping the ascending anatomical soul (ZERO horizontal hula-hoops!)
  const lift = 0.35 + Math.pow(ascendAge, 0.78) * 3.45;
  const chestY = sy + 1.45 + lift;
  const botY = sy + 1.45;
  const topY = chestY + 9.5 + ascendAge * 3.5;
  const segs = 36;
  const ribbonCount = 9;
  const twists = [4.4, -3.8, 5.2, -4.5, 3.4, -4.9, 4.0, -3.5, 4.8];
  const radii  = [0.55, 0.78, 0.42, 0.92, 0.66, 0.48, 0.85, 0.60, 0.72];
  for (let r = 0; r < ribbonCount; r++) {
    const ph = r * 1.92;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const y = mix(botY, topY, f);
      const ang = ph + f * twists[r] - timeSec * (2.2 + r * 0.35) * Math.sign(twists[r]);
      // Tight vertical flame column: narrow at the empty hood, hugging the spirit's waist & ribs, streaming high into the dome!
      const body = Math.exp(-Math.pow((y - chestY) / 2.6, 2.0));
      const swirlR = (0.14 + radii[r] * body + 0.65 * Math.pow(f, 1.5)) * (1.0 + 0.24 * Math.sin(f * 6.5 + timeSec * 2.2 + r * 1.7));
      const yJ = Math.sin(f * 9.0 + r * 2.3 + timeSec * 1.4) * 0.14;
      pts.push([sx + Math.cos(ang) * swirlR, y + yJ, sz + Math.sin(ang) * swirlR]);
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
    const isCobalt = (r % 3 === 1);
    const cr = isCobalt ? 0.32 : 0.20;
    const cg = isCobalt ? 0.56 : 0.90;
    const cb = 1.0;
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = i / (pts.length - 1), t1 = (i + 1) / (pts.length - 1);
      const p0 = pts[i], p1 = pts[i + 1];
      const w0 = (0.045 + Math.sin(t0 * Math.PI) * 0.14 + t0 * 0.12) * (0.45 + 0.55 * fade);
      const w1 = (0.045 + Math.sin(t1 * Math.PI) * 0.14 + t1 * 0.12) * (0.45 + 0.55 * fade);
      const s0 = sides[i], s1 = sides[i + 1];
      const a  = [p0[0] - s0[0] * w0, p0[1] - s0[1] * w0, p0[2] - s0[2] * w0];
      const b0 = [p0[0] + s0[0] * w0, p0[1] + s0[1] * w0, p0[2] + s0[2] * w0];
      const c  = [p1[0] + s1[0] * w1, p1[1] + s1[1] * w1, p1[2] + s1[2] * w1];
      const d  = [p1[0] - s1[0] * w1, p1[1] - s1[1] * w1, p1[2] - s1[2] * w1];
      const baseA = fade * (isCobalt ? 0.85 : 1.05);
      const vf = (t) => baseA * smoothstepJS(0.0, 0.10, t) * Math.pow(1.0 - t, 1.35);
      const al0 = vf(t0), al1 = vf(t1);
      const quad = [[a, 0, t0, al0], [b0, 1, t0, al0], [c, 1, t1, al1], [a, 0, t0, al0], [c, 1, t1, al1], [d, 0, t1, al1]];
      for (const [pt, u, v, al] of quad) verts.push(pt[0], pt[1], pt[2], u, v * 3.0, cr, cg, cb, al);
    }
  }
  // Soft spirit tether: a wide hazy column rising from the fallen body on the dais into the ghost's hips,
  // filling the vortex core so the dissolving spirit visibly pours out of the body (no empty dark slab)
  const tSegs = 20;
  const tPts = [];
  for (let i = 0; i <= tSegs; i++) {
    const f = i / tSegs;
    const sw = Math.sin(f * 5.0 - timeSec * 2.4) * 0.22 * Math.sin(f * Math.PI);
    tPts.push([sx + sw, mix(sy + 0.35, chestY + 0.6, f), sz + Math.cos(f * 4.0 - timeSec * 1.9) * 0.12 * Math.sin(f * Math.PI)]);
  }
  for (let i = 0; i < tSegs; i++) {
    const t0 = i / tSegs, t1 = (i + 1) / tSegs;
    const p0 = tPts[i], p1 = tPts[i + 1];
    const side = (p) => {
      const dy = p1[1] - p0[1];
      const vx = camPos[0] - p[0], vz = camPos[2] - p[2];
      const ex = dy * vz, ez = -dy * vx;
      const el = Math.hypot(ex, ez) || 1e-5;
      return [ex / el, 0, ez / el];
    };
    const wf = (t) => 0.22 + 0.55 * Math.sin(t * Math.PI) + 0.25 * t;
    const s0 = side(p0), s1 = side(p1), w0 = wf(t0), w1 = wf(t1);
    const a  = [p0[0] - s0[0] * w0, p0[1], p0[2] - s0[2] * w0];
    const b0 = [p0[0] + s0[0] * w0, p0[1], p0[2] + s0[2] * w0];
    const c  = [p1[0] + s1[0] * w1, p1[1], p1[2] + s1[2] * w1];
    const d  = [p1[0] - s1[0] * w1, p1[1], p1[2] - s1[2] * w1];
    const af = (t) => fade * 1.3 * smoothstepJS(0.0, 0.12, t) * (1.0 - smoothstepJS(0.88, 1.0, t));
    const al0 = af(t0), al1 = af(t1);
    const quad = [[a, 0, t0, al0], [b0, 1, t0, al0], [c, 1, t1, al1], [a, 0, t0, al0], [c, 1, t1, al1], [d, 0, t1, al1]];
    for (const [pt, u, v, al] of quad) verts.push(pt[0], pt[1], pt[2], u, v * 2.0, 0.22, 0.72, 1.0, al);
  }
  return new Float32Array(verts);
}

// Sharp small hot gold-orange (#ff9933) spark streaks bursting where grounding bolts strike the stair lips (Mode 5)
function buildStoneImpactSparks(camPos, timeSec, sorcOrigin, intensity) {
  if (intensity < 0.04) return new Float32Array(0);
  const [sx, sy, sz] = sorcOrigin;
  const strikePts = [
    [sx - 2.25, sy + 0.04, sz + 0.22],
    [sx + 2.25, sy + 0.04, sz + 0.22],
    [sx - 1.65, 0.86, 1.30],
    [sx + 1.65, 0.86, 1.30],
  ];
  const verts = [];
  const emitStreak = (head, tail, w, r, g, b, a) => {
    const dx = head[0] - tail[0], dy = head[1] - tail[1], dz = head[2] - tail[2];
    const vx = camPos[0] - head[0], vy = camPos[1] - head[1], vz = camPos[2] - head[2];
    let ex = dy * vz - dz * vy, ey = dz * vx - dx * vz, ez = dx * vy - dy * vx;
    const el = Math.hypot(ex, ey, ez) || 1e-5;
    const dCam = Math.hypot(vx, vy, vz);
    const ww = Math.max(w, dCam * 0.0012);
    ex = ex / el * ww; ey = ey / el * ww; ez = ez / el * ww;
    const p00 = [tail[0] - ex, tail[1] - ey, tail[2] - ez];
    const p10 = [tail[0] + ex, tail[1] + ey, tail[2] + ez];
    const p11 = [head[0] + ex, head[1] + ey, head[2] + ez];
    const p01 = [head[0] - ex, head[1] - ey, head[2] - ez];
    const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of q) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  };
  for (let p = 0; p < strikePts.length; p++) {
    // Sparks ONLY burst when a real grounding lightning arc is striking this basalt step (ZERO continuous "zimne ognie" sparklers!)
    const gate = groundingStrikeGate(timeSec, p);
    if (gate < 0.05) continue;
    const [bx, by, bz] = strikePts[p];
    for (let k = 0; k < 20; k++) {
      const id = p * 37 + k;
      const rate = 2.6 + (k % 4) * 0.65;
      const life = ((timeSec * rate + id * 0.377) % 1.0);
      const ang = id * 2.39996 + Math.floor(timeSec * rate + id * 0.377) * 2.3;
      const spd = 1.6 + (k % 5) * 0.62;
      const up = 0.8 + (k % 4) * 0.65;
      const tt = life * 0.44;
      const pos = (t) => [bx + Math.cos(ang) * spd * t, by + up * t - 6.2 * t * t, bz + Math.sin(ang) * spd * t];
      const head = pos(tt);
      if (head[1] < by - 0.02) continue;
      const tail = pos(Math.max(0, tt - 0.042));
      const heat = 1.0 - life;
      // Chaotic electrical basalt-shatter micro-sparks (hot white-amber core cooling to ember orange, NO spinning star asterisk!)
      emitStreak(head, tail, 0.006, 1.0, mix(0.42, 0.78, heat), mix(0.08, 0.35, heat), heat * intensity * gate * 2.2);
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

// Volumetric cathedral god-ray light shafts pouring down from the 65m ceiling rift (fade smoothly when viewed top-down!)
function buildCathedralGodRays(camRight, t, lightning, crowdLevel, camFwdY = 0) {
  const sideView = 1.0 - smoothstepJS(0.28, 0.65, Math.abs(camFwdY));
  if (sideView < 0.01) return new Float32Array(0);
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
    // Natural cold cathedral shafts when viewed from eye/low angles, zero flat billboard sheet from above!
    const r = 0.044 * boost, g = 0.074 * boost, b = 0.108 * boost, a = s.a * (i === 1 ? 0.85 : 0.36) * sideView;
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  }
  return new Float32Array(verts);
}

// Dark tumbling volcanic rock debris & rubble silhouettes torn loose during the Exegol storm (matches vid1_06!)
function buildDebrisChunks(camRight, camUp, t, power, sorcOrigin) {
  if (power < 0.05) return new Float32Array(0);
  const [sx, sy, sz] = sorcOrigin;
  const verts = [];
  const count = 95;
  for (let i = 0; i < count; i++) {
    const h1 = Math.sin(i * 12.9898) * 43758.5453; const f1 = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 78.233 + 1.7) * 43758.5453; const f2 = h2 - Math.floor(h2);
    const h3 = Math.sin(i * 39.123 + 3.1) * 43758.5453; const f3 = h3 - Math.floor(h3);
    const prog = (f2 + t * (0.28 + f3 * 0.34)) % 1.0;
    const ang = f1 * Math.PI * 2 + t * (0.85 + f3 * 1.2) * (i % 2 ? 1 : -1) + prog * 3.5;
    const rad = mix(1.6, 11.5, Math.pow(f1, 0.7)) * (0.7 + 0.5 * prog);
    const cx = sx + Math.cos(ang) * rad;
    const cy = sy + mix(0.4, 24.0, prog) + Math.sin(t * 2.2 + i) * 0.8;
    const cz = sz + Math.sin(ang) * rad;
    const szC = (0.028 + Math.pow(f3, 2.6) * 0.13) * (0.65 + 0.55 * power);
    const spin = t * (2.5 + f2 * 4.5) * (i % 2 ? 1 : -1) + i;
    const cs = Math.cos(spin), sn = Math.sin(spin);
    const r0 = [camRight[0] * cs + camUp[0] * sn, camRight[1] * cs + camUp[1] * sn, camRight[2] * cs + camUp[2] * sn];
    const u0 = [-camRight[0] * sn + camUp[0] * cs, -camRight[1] * sn + camUp[1] * cs, -camRight[2] * sn + camUp[2] * cs];
    const rx = [r0[0] * szC, r0[1] * szC, r0[2] * szC];
    const ux = [u0[0] * szC * (0.65 + f1 * 0.6), u0[1] * szC * (0.65 + f1 * 0.6), u0[2] * szC * (0.65 + f1 * 0.6)];
    const a = Math.sin(prog * Math.PI) * clamp(power * 1.15, 0, 0.94);
    const p00 = [cx - rx[0] - ux[0], cy - rx[1] - ux[1], cz - rx[2] - ux[2]];
    const p10 = [cx + rx[0] - ux[0], cy + rx[1] - ux[1], cz + rx[2] - ux[2]];
    const p11 = [cx + rx[0] + ux[0], cy + rx[1] + ux[1], cz + rx[2] + ux[2]];
    const p01 = [cx - rx[0] + ux[0], cy - rx[1] + ux[1], cz - rx[2] + ux[2]];
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, f1, f2, f3, a);
  }
  return new Float32Array(verts);
}

function buildMistBillboards(camRight, camUp, t, lightning, crowdLevel, harvestAmt = 0, sorcOrigin = [0, 0.28, 2.68]) {
  const plumes = [
    // Heavy billowing Exegol storm-teal haze behind throne spikes & rolling RIGHT across the dais floor and stairs (vid1_03!)
    { pos: [-2.4,  2.8, -2.6], sz:  6.4, a: 0.16, teal: 0.2 },
    { pos: [ 2.6,  3.0, -2.7], sz:  6.6, a: 0.15, teal: 0.2 },
    { pos: [ 0.0,  3.6, -4.4], sz:  9.2, a: 0.18, teal: 0.2 },
    { pos: [-4.8,  5.2, -6.2], sz: 13.5, a: 0.14, teal: 0.2 },
    { pos: [ 5.0,  5.6, -6.5], sz: 14.0, a: 0.14, teal: 0.2 },
    { pos: [ 0.0,  7.6, -8.5], sz: 18.0, a: 0.14, teal: 0.2 },
    // Drifting smoky floor-hugging mist curling right across the altar stairs & sorcerer's hem (kills sterile floor look!)
    { pos: [-1.8,  0.9,  1.6], sz:  4.2, a: 0.34, teal: 0.3, ground: true },
    { pos: [ 2.1,  0.8,  2.2], sz:  4.6, a: 0.34, teal: 0.3, ground: true },
    { pos: [ 0.2,  1.2, -0.4], sz:  5.0, a: 0.28, teal: 0.3, ground: true },
    // High upper-stadium atmospheric storm veil
    { pos: [-26.0,12.0, 36.0], sz: 30.0, a: 0.18, teal: 0.5 },
    { pos: [ 26.0,13.0, 36.0], sz: 30.0, a: 0.18, teal: 0.5 },
    { pos: [  0.0,22.0, 52.0], sz: 38.0, a: 0.18, teal: 0.5 },
    // Low rolling ground mist hugging the foot of the dais & foreground crags!
    { pos: [-5.6,  0.5, 3.4], sz: 6.0, a: 0.48, teal: 0.2, ground: true },
    { pos: [ 5.8,  0.4, 3.2], sz: 6.2, a: 0.48, teal: 0.2, ground: true },
    { pos: [-3.4,  0.3, 6.4], sz: 6.6, a: 0.44, teal: 0.2, ground: true },
    { pos: [ 3.6,  0.3, 6.6], sz: 6.6, a: 0.44, teal: 0.2, ground: true },
    { pos: [ 0.0,  0.2, 8.8], sz: 7.8, a: 0.40, teal: 0.2, ground: true },
    { pos: [-9.2,  1.0,-1.6], sz: 8.6, a: 0.46, teal: 0.2, ground: true },
    { pos: [ 9.2,  1.0,-1.6], sz: 8.6, a: 0.46, teal: 0.2, ground: true },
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
    const uS = p.ground ? 0.28 : 0.65;
    const ux = camUp[0] * p.sz * uS, uy = camUp[1] * p.sz * uS, uz = camUp[2] * p.sz * uS;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const tMix = p.teal * harvestAmt;
    // Sickly Exegol storm-teal rolling mist plumes (NEVER clean baby-blue!)
    const gm = p.ground ? 3.2 : 1.0;
    const r = mix(0.005 * boost * gm, 0.016 * (1.0 + harvestAmt * 0.6), tMix);
    const g = mix(0.024 * boost * gm, 0.115 * (1.0 + harvestAmt * 0.6), tMix);
    const b = mix(0.029 * boost * gm, 0.135 * (1.0 + harvestAmt * 0.6), tMix);
    const a = p.a;
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  }
  return new Float32Array(verts);
}

function buildAshMotes(camRight, camUp, t, sorcLevel, crowdLevel, count = 64, finalePower = 0, sparkZ = -0.5, harvestAmt = 0, vaporBurst = 0) {
  const verts = [];
  // Subtle micro atmospheric embers & drifting dust ONLY — ZERO giant white Christmas snowballs!
  const total = (finalePower > 0.05 || harvestAmt > 0.04 || vaporBurst > 0.02) ? Math.max(count, 130) : count;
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
      const vp = 1.0 - vaporBurst;
      const ang = f1 * Math.PI * 2 + vp * (2.5 + f3 * 3.0);
      const rad = mix(0.20, 4.8 + f2 * 4.5, Math.pow(vp, 0.65));
      cx = Math.cos(ang) * rad;
      cy = mix(0.6 + f3 * 1.8, 28.0 + f2 * 18.0, Math.pow(vp, 0.72));
      cz = sparkZ + Math.sin(ang) * rad;
      sz = (0.028 + (i % 4) * 0.014) * vaporBurst;
      rCol = 0.45; gCol = 0.80; bCol = 1.0;
      a = vaporBurst * 0.48;
    } else if (isExtra && harvestAmt > 0.04) {
      // Fine subtle micro-sparks drifting along the soul harvest currents (3.5x smaller & 65% dimmer -> ZERO snow!)
      const prog = (f2 + t * (0.52 + f3 * 0.34)) % 1.0;
      const ease = Math.pow(prog, 1.55);
      const tierR = mix(27.5, 58.0, f3);
      const tierY = mix(-0.2, 20.8, f3) + 1.55;
      const ang = mix(-1.76, 1.76, f1);
      const sx0 = Math.sin(ang) * tierR;
      const sz0 = 4.0 + Math.cos(ang) * tierR;
      const hoodBurstY = Math.sin(Math.min(1.0, prog * 2.6) * Math.PI * 0.5) * (1.0 - prog) * (3.2 + f2 * 2.4);
      cx = mix(sx0, 0.0, ease) + Math.sin(prog * 9.0 + f1 * 6.28) * (1.0 - prog) * 1.0;
      cy = mix(tierY, 1.95, ease) + hoodBurstY;
      cz = mix(sz0, sparkZ + 0.35, ease);
      sz = (0.036 + (i % 4) * 0.016) * (0.55 + 0.65 * Math.sin(prog * Math.PI));
      rCol = 0.24; gCol = 0.72; bCol = 0.94;
      a = Math.sin(prog * Math.PI) * harvestAmt * 0.36;
    } else if (isExtra && finalePower > 0.05) {
      // Fine crackling cobalt-cyan micro-sparks swirling tightly around the braided storm pillar
      const spFrac = (f2 + t * (0.48 + f3 * 0.35)) % 1.0;
      const rad = mix(0.6, 5.8, Math.pow(spFrac, 0.65)) * (0.45 + f1 * 0.85);
      const ang = f1 * Math.PI * 2 + t * (2.0 + f3 * 1.4) + spFrac * 5.0;
      cx = Math.cos(ang) * rad;
      cy = mix(0.6, 48.0, spFrac);
      cz = mix(sparkZ, 0.8, spFrac * 0.7) + Math.sin(ang) * rad;
      sz = (0.026 + (i % 4) * 0.012) * (0.6 + 0.5 * Math.sin(spFrac * Math.PI));
      rCol = 0.34; gCol = 0.72; bCol = 1.0;
      a = Math.sin(spFrac * Math.PI) * finalePower * 0.38;
    } else {
      cx = (f1 - 0.5) * 34.0 + Math.sin(t * 0.35 + i) * 1.1;
      cy = ((f2 * 20.0 + t * (0.34 + crowdLevel * 0.6)) % 20.0) - 1.5;
      cz = -6.0 + f3 * 34.0;
      sz = 0.024 + (i % 4) * 0.009;
      rCol = 0.28; gCol = 0.56; bCol = 0.78;
      a = 0.10 + sorcLevel * 0.14 + crowdLevel * 0.16;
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
  const fogCompProg = createProgram(gl, BG_VS, FOG_COMP_FS);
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
      "uRitualState", "uHarvestState", "uBoltAwe", "uEnergyLight", "uGhostAscend", "uGhostParams",
      "uShadowMap", "uRockCells", "uBasaltAlb", "uBasaltNorm", "uModel", "uInstanced", "uUseGpuWave", "uMorphWeight",
    ]),
    fx: getLocs(fxProg, ["uViewProj", "uTime", "uMode", "uCamPos", "uSceneDepth", "uInvRes"]),
    volFog: getLocs(volFogProg, [
      "uDepth", "uTime", "uLightning", "uCrowd", "uSorc", "uWaveRadius", "uWaveStrength",
      "uCamPos", "uCamFwd", "uCamRight", "uCamUp", "uAspect", "uTanHalfFov",
      "uEruptCenter", "uEruptExtra",
    ]),
    fogComp: getLocs(fogCompProg, ["uVolFog", "uDepth"]),
    post: getLocs(postProg, ["uScene", "uTexel", "uTime", "uLightning", "uCrowd", "uFinaleSurge", "uBloomThresh"]),
  };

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

  // Bake the tileable Voronoi fracture texture (8x8 jittered cells, periodic, ~10 ms once at init)
  const rockCellTex = (() => {
    const N = 256, C = 8, cs = N / C;
    let seed = 1337;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pts = [], ids = [];
    for (let i = 0; i < C * C; i++) { pts.push([0.07 + rnd() * 0.86, 0.07 + rnd() * 0.86]); ids.push(rnd()); }
    const data = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const fx = x / cs, fy = y / cs;
        const cx = Math.floor(fx), cy = Math.floor(fy);
        let f1 = 9, f2 = 9, id = 0;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const gx = cx + i, gy = cy + j;
            const wx = ((gx % C) + C) % C, wy = ((gy % C) + C) % C;
            const pt = pts[wy * C + wx];
            const dx = gx + pt[0] - fx, dy = gy + pt[1] - fy;
            const d = Math.hypot(dx, dy);
            if (d < f1) { f2 = f1; f1 = d; id = ids[wy * C + wx]; } else if (d < f2) { f2 = d; }
          }
        }
        const o = (y * N + x) * 4;
        data[o] = Math.min(255, Math.round((f2 - f1) * 2.0 * 255));
        data[o + 1] = Math.round(id * 255);
        data[o + 2] = Math.min(255, Math.round(f1 * 255));
        data[o + 3] = 255;
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return tex;
  })();

  // Async loader for our 512x512 seamless raw fractured volcanic basalt PBR maps (albedo+AO, normal+height+roughness)
  const anisoExt = gl.getExtension("EXT_texture_filter_anisotropic") || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
  const maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;
  function loadPbrTex(url, fallbackRgba) {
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
      if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    };
    img.src = new URL(url, import.meta.url).href;
    return tex;
  }
  const basaltAlbTex  = loadPbrTex("./textures/basalt_rock_albedo_ao.webp?v=2", [48, 52, 58, 220]);
  const basaltNormTex = loadPbrTex("./textures/basalt_rock_normal_rough.webp?v=2", [128, 128, 128, 224]);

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

  let depthCopyFbo = null, depthCopyTex = null, depthCopyW = 0, depthCopyH = 0;
  // Copy of scene depth taken BEFORE the spirit's depth pre-pass, so the fog never treats the translucent ghost as an opaque surface
  function snapshotDepth() {
    if (!depthCopyFbo || depthCopyW !== fboW || depthCopyH !== fboH) {
      if (depthCopyFbo) { gl.deleteFramebuffer(depthCopyFbo); gl.deleteTexture(depthCopyTex); }
      depthCopyW = fboW; depthCopyH = fboH;
      depthCopyTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, depthCopyTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, fboW, fboH, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      depthCopyFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, depthCopyFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthCopyTex, 0);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, depthCopyFbo);
    gl.blitFramebuffer(0, 0, fboW, fboH, 0, 0, fboW, fboH, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    return depthCopyTex;
  }
  let fbo = null, fboTex = null, fboDepthTex = null, fogFbo = null, fogTex = null, fboW = 0, fboH = 0, fogW = 0, fogH = 0;
  // HDR RGBA16F scene + fog targets (bloom only above 1.0, no 8-bit banding in the near-black cavern mist)
  const hdrTargets = !!gl.getExtension("EXT_color_buffer_float");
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
    if (hdrTargets) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, fboW, fboH, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fboW, fboH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    // Mip chain = cheap smooth bloom pyramid (no offset-tap ghost copies of thin bolts)
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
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
    if (hdrTargets) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, fogW, fogH, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fogW, fogH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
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
  let nearInstCpu0 = null, nearInstCpu1 = null;
  let cultistNearBuf0 = null, cultistNearBuf1 = null;
  let cultistFarBuf0 = null, cultistFarBuf1 = null;
  let ready = false;

  const loadPromise = loadCitadelMeshes().then((meshes) => {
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
      sorcSpirit:  uploadMesh(gl, meshes.sorcerer_spirit),
      stadium:     uploadMesh(gl, meshes.stadium_arena),
      cultistNear: uploadMesh(gl, meshes.cultist_lod),
      cultistFar:  uploadMesh(gl, meshes.cultist_far_lod),
    };

    const instData = buildCultistInstances(6000);
    cultistNearCount = instData.nearCount;
    cultistFarCount = instData.farCount;
    perfStats.nearCultists = cultistNearCount;
    perfStats.farCultists = cultistFarCount;
    heroCultists = instData.heroCultists || [];
    nearInstCpu0 = instData.nearInst0; nearInstCpu1 = instData.nearInst1;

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
  let cultistBoltAwe = 0;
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
    // Generous full-cathedral free exploration bounds (zero boundary bounce jitter!)
    freeCam.pos[1] = clamp(freeCam.pos[1], -3.0, 56.0);
    const dx = freeCam.pos[0], dz = freeCam.pos[2] - 4.0;
    const rad = Math.hypot(dx, dz);
    const maxR = mix(72.0, 32.0, Math.pow(clamp((freeCam.pos[1] - 28.0) / 36.0, 0, 1), 1.25));
    if (rad > maxR) {
      const s = maxR / rad;
      freeCam.pos[0] = dx * s;
      freeCam.pos[2] = 4.0 + dz * s;
      // Zero outward velocity & scroll momentum on wall contact so camera never vibrates against bounds!
      const nx = dx / rad, nz = dz / rad;
      const vn = freeCam.vel[0] * nx + freeCam.vel[2] * nz;
      if (vn > 0) {
        freeCam.vel[0] -= nx * vn;
        freeCam.vel[2] -= nz * vn;
      }
      freeCam.scrollVel *= 0.2;
    }
  }

  function setFreeFlyPose(pos, target) {
    cameraMode = "freeform";
    freeCam.active = true;
    freeCam.pos[0] = pos[0]; freeCam.pos[1] = pos[1]; freeCam.pos[2] = pos[2];
    freeCam.vel[0] = 0; freeCam.vel[1] = 0; freeCam.vel[2] = 0;
    freeCam.scrollVel = 0;
    const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
    freeCam.yaw = Math.atan2(dx, dz);
    freeCam.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.48, 1.48);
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
    // Act IV-A two-beat ascension:
    //   0.873..0.912 (spiritRipping): hollow dark robe reels/arches backward with arms flung open as the spirit rips UP out of the hood!
    //   >= 0.912 & aftermath (clothCollapsed): empty robes collapse flat onto the cold obsidian steps!
    const spiritRipping    = isFinale && fProg >= 0.873 && fProg < 0.912;
    const clothCollapsed   = isAftermath || (isFinale && fProg >= 0.912);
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
    // Global ambient flash for sky/fog/scene rim: during the Finale the bolts light the scene LOCALLY (uEnergyLight),
    // so the whole cavern no longer washes out into flat blue plastic.
    const ambientFlash = isFinale
      ? clamp(Math.max(telFlash, manualFlash, finaleEruptAmt * (0.22 + 0.08 * Math.sin(timeSec * 33.0)), finaleChargeAmt * 0.05, vaporFlash * 0.35), 0, 1.2)
      : lightning;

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
          yaw: mix(-2.08, -2.28, ue),
          pitch: mix(0.18, 0.28, ue),
          dist: mix(4.15, 5.20, ue),
          target: [h0.x - 0.55 * (1.0 - ue * 0.20), h0.y + mix(1.42, 0.90, smoothstepJS(0.58, 1.0, ue)), h0.z - 0.55 * (1.0 - ue * 0.20)],
        };
        directorLerp = 2.2;
        dynFovDeg = mix(42.0, 46.0, ue);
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
      // Rock-steady tripod camera in Free Fly (ZERO 41Hz ambient shake when positioning close to cultists or throne!)
      eye = [freeCam.pos[0], freeCam.pos[1], freeCam.pos[2]];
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
    // During Act IV-A spiritRipping, the hollow dark hooded robe reels dramatically backward as the spirit rips out!
    const ripProg = spiritRipping ? clamp((fProg - 0.873) / (0.912 - 0.873), 0, 1) : 0;
    const ripEase = ripProg * ripProg * (3.0 - 2.0 * ripProg);
    const ripPitch = spiritRipping ? (-0.30 * ripEase) : 0.0;
    const ripDropY = spiritRipping ? (0.26 * (1.0 - ripEase * 0.45)) : 0.0;
    const ripBackZ = spiritRipping ? (0.12 * ripEase) : 0.0;
    const sorcBaseMat = mat4TRS(sorcPosX + stepShiftX, sorcPosY + breathY + stepBobY + ripDropY, sorcPosZ + ripBackZ, bodyPitch + ripPitch, zealotBodyYaw, bodyRoll, 1.06, 1.18, 1.06);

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
      } else if (spiritRipping) {
        // ACT IV-A SPIRIT RIP: Hollow dark robe throws arms wide outward as the luminous spirit tears skyward out of the hood!
        tLX = -0.64; tLY = 1.48; tLZ = 0.08;
        tRX =  0.64; tRY = 1.48; tRZ = 0.08;
        tLWP = -0.20; tLWR = -0.45;
        tRWP = -0.20; tRWR =  0.45;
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
    const targetBoltAwe = isFinale ? 0.0 : clamp(lightning * 1.1, 0, 1);
    cultistBoltAwe     += (targetBoltAwe - cultistBoltAwe) * Math.min(1, dt * (targetBoltAwe > cultistBoltAwe ? 3.8 : 0.85));

    // Step full-habit aerodynamic Verlet cloth physics — with live 2-bone Leg IK knee colliders & Vaporization collapse!
    clothSim.update(
      { body: sorcBaseMat, head: headWorldMat, ikL, ikR, legL, legR },
      timeSec,
      Math.max(0.004, dt),
      isAftermath ? 0.28 : (storm + finaleChargeAmt * 0.55 + finaleEruptAmt * 1.05 + (spiritRipping ? 0.95 : 0.0)),
      isAftermath ? 0.0 : (crowdSmooth * 1.15 + sorcSmooth * 0.65 + lightning * 0.55 + finaleEruptAmt * 1.55),
      clothCollapsed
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

      if (!clothCollapsed) {
        gl.uniform1f(sWaveLoc, 1.0);
        gl.uniformMatrix4fv(sModelLoc, false, sorcBaseMat);
        drawMesh(gpuMeshes.sorcBody);

        gl.uniform1f(sWaveLoc, 0.0);
        gl.uniformMatrix4fv(sModelLoc, false, bootLWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(sModelLoc, false, bootRWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(sModelLoc, false, shinLWorld); drawMesh(gpuMeshes.sorcShin);
        gl.uniformMatrix4fv(sModelLoc, false, shinRWorld); drawMesh(gpuMeshes.sorcShin);

        if (!spiritRipping) {
          gl.uniform1f(sMorphLoc, jawOpenSmooth);
          gl.uniformMatrix4fv(sModelLoc, false, headWorldMat); drawMesh(gpuMeshes.sorcHead);
          gl.uniform1f(sMorphLoc, 0.0);
          gl.uniformMatrix4fv(sModelLoc, false, handLWorld);    drawMesh(gpuMeshes.sorcHandL);
          gl.uniformMatrix4fv(sModelLoc, false, handRWorld);    drawMesh(gpuMeshes.sorcHandR);
        }

        gl.uniform1f(sMorphLoc, 0.0);
        gl.uniformMatrix4fv(sModelLoc, false, upperLWorld);   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(sModelLoc, false, upperRWorld);   drawMesh(gpuMeshes.sorcUpper);
        gl.uniformMatrix4fv(sModelLoc, false, forearmLWorld); drawMesh(gpuMeshes.sorcForearm);
        gl.uniformMatrix4fv(sModelLoc, false, forearmRWorld); drawMesh(gpuMeshes.sorcForearm);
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
    gl.uniform1f(U.bg.uLightning, ambientFlash);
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
        energyLightPos = [sorcPosX, sorcPosY + 2.8, sorcPosZ + 0.35];
        energyLightPower = 2.85 + 0.35 * Math.sin(timeSec * 33.0);
      } else if (ascendAlpha > 0.02) {
        energyLightPos = [sorcPosX, sorcPosY + 1.85 + ascendLiftY, sorcPosZ];
        energyLightPower = ascendAlpha * 1.65;
      }
    }

    let pendingGhost = null;
    let fogDepthTex = fboDepthTex;
    if (ready && gpuMeshes) {
      gl.useProgram(sceneProg);
      gl.uniformMatrix4fv(U.scene.uViewProj, false, viewProj);
      gl.uniformMatrix4fv(U.scene.uLightViewProj, false, lightViewProj);
      gl.uniform3fv(U.scene.uCamPos, eye);
      gl.uniform3fv(U.scene.uKeyDir, KEY_DIR);
      const liveBoltPos = isFinale ? [sorcPosX, sorcPosY + 4.8, sorcPosZ] : [activeBoltPos[0], activeBoltPos[1] + 6.0, activeBoltPos[2]];
      gl.uniform3f(U.scene.uBoltPos, liveBoltPos[0], liveBoltPos[1], liveBoltPos[2]);
      gl.uniform1f(U.scene.uTime, timeSec);
      gl.uniform1f(U.scene.uLightning, ambientFlash);
      gl.uniform1f(U.scene.uSorcLevel, sorcSmooth);
      gl.uniform1f(U.scene.uCrowdLevel, crowdSmooth);
      gl.uniform1f(U.scene.uWaveRadius, waveRadius);
      gl.uniform1f(U.scene.uWaveStrength, waveStrength);
      gl.uniform1f(U.scene.uCrowdRatio, crowdRatio);
      gl.uniform1f(U.scene.uClothEnergy, clothEnergy);
      gl.uniform4f(U.scene.uRitualState, cultistBowSmooth, cultistChantSmooth, zealotHeadYaw, clamp(cultistSwellSmooth * 1.35, 0, 1));
      gl.uniform4f(U.scene.uHarvestState, harvestWave, sorcGlow, vaporFlash, sorcPosY);
      gl.uniform1f(U.scene.uBoltAwe, cultistBoltAwe);
      gl.uniform4f(U.scene.uEnergyLight, energyLightPos[0], energyLightPos[1], energyLightPos[2], energyLightPower);
      gl.uniform1f(U.scene.uGhostAscend, 0.0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(U.scene.uShadowMap, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, rockCellTex);
      gl.uniform1i(U.scene.uRockCells, 2);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, basaltAlbTex);
      gl.uniform1i(U.scene.uBasaltAlb, 4);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, basaltNormTex);
      gl.uniform1i(U.scene.uBasaltNorm, 5);
      gl.activeTexture(gl.TEXTURE0);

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
      if (!clothCollapsed) {
        gl.uniform1f(uWaveLoc, 1.0);
        gl.uniformMatrix4fv(uModelLoc, false, sorcBaseMat);
        drawMesh(gpuMeshes.sorcBody);

        gl.uniform1f(uWaveLoc, 0.0);
        gl.uniformMatrix4fv(uModelLoc, false, bootLWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(uModelLoc, false, bootRWorld); drawMesh(gpuMeshes.sorcBoot);
        gl.uniformMatrix4fv(uModelLoc, false, shinLWorld); drawMesh(gpuMeshes.sorcShin);
        gl.uniformMatrix4fv(uModelLoc, false, shinRWorld); drawMesh(gpuMeshes.sorcShin);

        if (!spiritRipping) {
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

      // Act IV-A Final Chord: luminous spirit ripped skyward out of the falling cloak.
      // Ecstatic pose (arched back, arms flung wide, head thrown back) + 2-pass render:
      //   pass 1 = depth-only pre-pass (colorMask off, depthMask on) -> pass 2 = Fresnel colour with LEQUAL, depthMask off,
      // so only the nearest spirit surface is shaded (no see-through inner arm/torso seams).
      if (ascendAlpha > 0.02) {
        // Unified bare anatomical ethereal humanoid spirit mesh (true 1:1 human proportions, ZERO chest hole or lapels!)
        const spreadU = smoothstepJS(0.0, 0.40, ascendAge);
        const gScale = 1.48 + ascendAge * 0.18;
        const gBase = mat4TRS(sorcPosX, sorcPosY + ascendLiftY - 0.10, sorcPosZ, -0.14 * spreadU, zealotBodyYaw, 0, 1.06 * gScale, 1.04 * gScale, 1.06 * gScale);
        const gMats = [[gpuMeshes.sorcSpirit, gBase, 0.0]];
        const hipY = sorcPosY + ascendLiftY + 0.80 * 1.04 * gScale + ascendAge * 0.18;
        // Deferred until after the additive vortex FX: the depth pre-pass must not hide the smoke behind the spirit
        pendingGhost = () => {
        gl.useProgram(sceneProg);
        gl.disable(gl.CULL_FACE);
        gl.uniform1f(uInstLoc, 0.0);
        gl.uniform1f(uWaveLoc, 0.0);
        gl.uniform1f(U.scene.uGhostAscend, ascendAlpha);
        gl.uniform4f(U.scene.uGhostParams, hipY, ascendAge, 0, 0);
        const drawGhost = () => {
          for (const [mesh, mtx, morph] of gMats) {
            gl.uniform1f(uMorphLoc, morph);
            gl.uniformMatrix4fv(uModelLoc, false, mtx);
            drawMesh(mesh);
          }
        };
        // Pass 1: depth pre-pass
        gl.disable(gl.BLEND);
        gl.colorMask(false, false, false, false);
        gl.depthMask(true);
        gl.depthFunc(gl.LEQUAL);
        gl.uniform4f(U.scene.uGhostParams, hipY, ascendAge, 1, 0);
        drawGhost();
        gl.uniform4f(U.scene.uGhostParams, hipY, ascendAge, 0, 0);
        // Pass 2: Fresnel spirit colour on the nearest surface only
        gl.colorMask(true, true, true, true);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        drawGhost();
        gl.uniform1f(uMorphLoc, 0.0);
        gl.uniform1f(U.scene.uGhostAscend, 0.0);
        gl.depthFunc(gl.LEQUAL);
        };
      }
    }

    // 1C. PASS 2A: Half-Res Volumetric Chasm Fog -> Composite onto Opaque Scene BEFORE Emissive Energy FX!
    // Compositing fog BEFORE siphon/lightning/vortex ensures glowing soul streams & lightning soar cleanly OVER the chasm mist (ZERO circular cutoff!)
    fogDepthTex = snapshotDepth();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fogFbo);
    gl.viewport(0, 0, fogW, fogH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(volFogProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fogDepthTex);
    gl.uniform1i(U.volFog.uDepth, 1);
    gl.uniform1f(U.volFog.uTime, timeSec);
    gl.uniform1f(U.volFog.uLightning, ambientFlash);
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
    const eruptVolPow = finaleErupting ? clamp(finaleEruptAmt * (0.95 + 0.20 * Math.sin(timeSec * 29.0)), 0, 1.35) : 0.0;
    const prepVolPow = finalePreparing ? clamp(prepProg * 1.15, 0, 1.15) : 0.0;
    const eruptClimb = finaleErupting ? clamp(0.32 + ((fProg - 0.696) / 0.028) * 0.68, 0.32, 1.0) : 0.0;
    gl.uniform4f(U.volFog.uEruptCenter, sorcPosX, sorcPosY, sorcPosZ, eruptVolPow);
    gl.uniform4f(U.volFog.uEruptExtra, prepVolPow, ascendAge, eruptClimb, harvestAmt);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perfStats.drawCalls++;

    // Blend half-res volumetric fog onto main HDR fbo (dst = dst * vf.a + vf.rgb) with joint-bilateral depth preservation!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.useProgram(fogCompProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fogTex);
    gl.uniform1i(U.fogComp.uVolFog, 1);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, fogDepthTex);
    gl.uniform1i(U.fogComp.uDepth, 3);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    perfStats.drawCalls++;

    // 1D. Additive Emissive FX (God-Rays, Mist, Silky Soul Siphon, Braided Force Lightning, Plasma Vortex, Sparks) ON TOP OF Fog!
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(fxProg);
    gl.uniform1f(U.fx.uTime, timeSec);
    gl.uniform3fv(U.fx.uCamPos, eye);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, fogDepthTex);
    gl.uniform1i(U.fx.uSceneDepth, 3);
    gl.uniform2f(U.fx.uInvRes, 1.0 / w, 1.0 / h);
    gl.activeTexture(gl.TEXTURE0);

    drawFxBuffer(buildCathedralGodRays(camRight, timeSec, ambientFlash, crowdSmooth, camFwd[1]), 3.0, viewProj, eye);
    drawFxBuffer(buildMistBillboards(camRight, camUp, timeSec, ambientFlash, crowdSmooth, harvestAmt, [sorcPosX, sorcPosY, sorcPosZ]), 0.0, viewProj, eye);

    // GRAND FINALE: Organic S-Curved Ectoplasm Siphon Veils (Mode 4) + Twin-Palm Double-Helix + Ascension Vortex + Warm Amber Stone Sparks!
    if (isFinale && (finaleAmt > 0.02 || vaporBurst > 0.02)) {
      const palmLW = mat4TransformPt(handLWorld, [0.0, 0.02, 0.14]);
      const palmRW = mat4TransformPt(handRWorld, [0.0, 0.02, 0.14]);
      if (finaleHarvesting && harvestAmt > 0.02) {
        // Mouth streams from the draining monks nearest the lens (close-ups always show souls leaving real mouths)
        const mouthMonks = heroCultists.slice();
        if (nearInstCpu0) {
          const cand = [];
          for (let i = 0; i < cultistNearCount; i++) {
            if (nearInstCpu1[i * 4 + 3] > Math.max(0.015, crowdRatio)) continue;
            const x = nearInstCpu0[i * 4], y = nearInstCpu0[i * 4 + 1], z = nearInstCpu0[i * 4 + 2];
            const dx = x - eye[0], dy = y + 1.5 - eye[1], dz = z - eye[2];
            const d = Math.hypot(dx, dy, dz);
            if (d > 20.0 || d < 1.0) continue;
            if ((dx * camFwd[0] + dy * camFwd[1] + dz * camFwd[2]) / d < 0.68) continue;
            const ph = nearInstCpu1[i * 4 + 1];
            const trig = 0.14 + nearInstCpu1[i * 4 + 2] * 0.34 + ((ph * 1.37) % 1.0) * 0.20;
            const dp = clamp((harvestWave - trig) * 1.18, 0, 1);
            if (dp < 0.005 || dp > 0.95) continue;
            cand.push({ d, x, y, z, scaleY: nearInstCpu0[i * 4 + 3], yaw: nearInstCpu1[i * 4], drainTrigger: trig });
          }
          cand.sort((a, b) => a.d - b.d);
          for (let k = 0; k < Math.min(20, cand.length); k++) mouthMonks.push(cand[k]);
        }
        drawFxBuffer(buildExegolSoulSiphonVeils(timeSec, palmLW, palmRW, [sorcPosX, sorcPosY, sorcPosZ], harvestWave, harvestAmt, eye, mouthMonks), 4.0, viewProj, eye);
      }
      if (ascendAge > 0.0 && ascendAge < 1.0) {
        drawFxBuffer(buildSorcererAscensionVortex(timeSec, [sorcPosX, sorcPosY, sorcPosZ], ascendAge, eye), 6.0, viewProj, eye);
      }
      if (pendingGhost) {
        pendingGhost();
        pendingGhost = null;
        gl.useProgram(fxProg);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, fogDepthTex);
        gl.uniform1i(U.fx.uSceneDepth, 3);
        gl.uniform2f(U.fx.uInvRes, 1.0 / w, 1.0 / h);
        gl.activeTexture(gl.TEXTURE0);
      }
      drawFxBuffer(buildHandForceLightning(timeSec, palmLW, palmRW, clamp(finaleAmt * 1.25, 0, 1.45), fProg, eye, [sorcPosX, sorcPosY, sorcPosZ], harvestWave), 1.0, viewProj, eye);
      if (finaleErupting) {
        drawFxBuffer(buildPlasmaDisk(timeSec, [sorcPosX, sorcPosY, sorcPosZ], clamp(finaleEruptAmt, 0, 1), eye), 6.0, viewProj, eye);
      }

      // Warm amber-gold stone sparks spraying where grounding bolts hit wet basalt steps in Acts II-D & III!
      const sparkPow = finalePreparing ? (0.55 + prepProg * 0.55) : (finaleErupting ? 1.15 : 0.0);
      if (sparkPow > 0.04) {
        drawFxBuffer(buildStoneImpactSparks(eye, timeSec, [sorcPosX, sorcPosY, sorcPosZ], sparkPow), 5.0, viewProj, eye);
      }

      const orbVerts = [];
      if (!sorcererVaporized) {
        // Crisp compact glowing plasma cores at BOTH raised palms (never washes out silhouette!)
        const palmGlowAmt = clamp(finaleChargeAmt * 0.95 + finaleEruptAmt * 1.15, 0, 1.25);
        if (palmGlowAmt > 0.04) {
          const orbSz = 0.10 + palmGlowAmt * 0.12 + Math.sin(timeSec * 36.0) * 0.015;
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
      if (vaporFlash > 0.9) {
        // Brief compact vaporization flash only (a big soft quad got clipped by the foreground rocks into a white blob)
        const vSz = 0.6 + (1.85 - vaporFlash) * 0.8;
        const rxV = [camRight[0] * vSz, camRight[1] * vSz, camRight[2] * vSz];
        const uxV = [camUp[0] * vSz, camUp[1] * vSz, camUp[2] * vSz];
        const vp = [sorcPosX, sorcPosY + 1.45 + ascendLiftY * 0.6, sorcPosZ];
        const p00 = [vp[0] - rxV[0] - uxV[0], vp[1] - rxV[1] - uxV[1], vp[2] - rxV[2] - uxV[2]];
        const p10 = [vp[0] + rxV[0] - uxV[0], vp[1] + rxV[1] - uxV[1], vp[2] + rxV[2] - uxV[2]];
        const p11 = [vp[0] + rxV[0] + uxV[0], vp[1] + rxV[1] + uxV[1], vp[2] + rxV[2] + uxV[2]];
        const p01 = [vp[0] - rxV[0] + uxV[0], vp[1] - rxV[1] + uxV[1], vp[2] - rxV[2] + uxV[2]];
        const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
        for (const [pt, u, v] of q) orbVerts.push(pt[0], pt[1], pt[2], u, v, 0.72, 0.95, 1.0, Math.min(0.9, (vaporFlash - 0.9) * 0.9));
      }
      if (finaleEruptAmt > 0.15) {
        // Small soft glow where the column meets the dome (no giant blue wash quad)
        const rSz = 4.0 + finaleEruptAmt * 3.0;
        const rxR = [camRight[0] * rSz, camRight[1] * rSz, camRight[2] * rSz];
        const uxR = [camUp[0] * rSz, camUp[1] * rSz, camUp[2] * rSz];
        const hub = [0.0, 63.5, 0.8];
        const p00 = [hub[0] - rxR[0] - uxR[0], hub[1] - rxR[1] - uxR[1], hub[2] - rxR[2] - uxR[2]];
        const p10 = [hub[0] + rxR[0] - uxR[0], hub[1] + rxR[1] - uxR[1], hub[2] + rxR[2] - uxR[2]];
        const p11 = [hub[0] + rxR[0] + uxR[0], hub[1] + rxR[1] + uxR[1], hub[2] + rxR[2] + uxR[2]];
        const p01 = [hub[0] - rxR[0] + uxR[0], hub[1] - rxR[1] + uxR[1], hub[2] - rxR[2] + uxR[2]];
        const ra = clamp(finaleEruptAmt * 0.45, 0, 0.6);
        const q = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
        for (const [pt, u, v] of q) orbVerts.push(pt[0], pt[1], pt[2], u, v, 0.36, 0.68, 1.0, ra);
      }
      // Dark tumbling volcanic rock debris silhouettes torn loose in the storm (alpha-blended OVER the blinding glow!)
      const debrisPow = finaleErupting ? clamp(finaleEruptAmt * 1.15, 0, 1.15) : (finalePreparing ? prepProg * 0.65 : 0.0);
      if (debrisPow > 0.05) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        drawFxBuffer(buildDebrisChunks(camRight, camUp, timeSec, debrisPow, [sorcPosX, sorcPosY, sorcPosZ]), 7.0, viewProj, eye);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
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

    drawFxBuffer(buildAshMotes(camRight, camUp, timeSec, sorcSmooth, crowdSmooth, 64, finaleEruptAmt, sorcPosZ, harvestAmt, vaporBurst), 2.0, viewProj, eye);

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    if (pendingGhost) { pendingGhost(); pendingGhost = null; gl.depthMask(true); gl.disable(gl.BLEND); }

    // --- PASS 2B: Crisp HDR Mip-Pyramid Bloom + Exegol Noir Grade (volumetric fog already composited under emissive FX!) ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(postProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(U.post.uScene, 0);
    gl.uniform2f(U.post.uTexel, 1.0 / w, 1.0 / h);
    gl.uniform1f(U.post.uTime, timeSec);
    gl.uniform1f(U.post.uLightning, ambientFlash);
    gl.uniform1f(U.post.uCrowd, crowdSmooth);
    gl.uniform1f(U.post.uFinaleSurge, clamp(finaleSurge, 0, 1.3));
    gl.uniform1f(U.post.uBloomThresh, hdrTargets ? 1.0 : 0.82);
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
    if (depthCopyFbo) { gl.deleteFramebuffer(depthCopyFbo); gl.deleteTexture(depthCopyTex); }
    gl.deleteFramebuffer(shadowFbo);
    gl.deleteTexture(shadowTex);
    gl.deleteTexture(rockCellTex);
    gl.deleteTexture(basaltAlbTex);
    gl.deleteTexture(basaltNormTex);
    gl.deleteProgram(bgProg);
    gl.deleteProgram(shadowProg);
    gl.deleteProgram(sceneProg);
    gl.deleteProgram(fxProg);
    gl.deleteProgram(volFogProg);
    gl.deleteProgram(fogCompProg);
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
    setFreeFlyPose,
    triggerVisualBolt,
    dispose,
  };
}
