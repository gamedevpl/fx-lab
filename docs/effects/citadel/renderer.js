// FX Lab: Citadel Choir (v2) — Real-Time WebGL2 70m Gothic Cathedral Cavern + GPU Cloth Simulation.
// Features:
//  - Real-time GPU vertex cloth simulation (multi-wave billowing wind + storm gusts + vocal shockwave
//    whipping the sorcerer's trailing cloak, robe hem, hanging wizard sleeves, and hood edges!)
//  - Procedural 3D world-space obsidian fracture, weathered cathedral stone & woven cloth micro-normals
//  - 6,000 GPU-instanced hooded cultists across 5 sweeping distant cathedral amphitheater tiers
//  - Soaring 70m Gothic vaulted cavern ribs, volumetric god-ray light shafts & 66m vertical lightning bolts
//  - ACES filmic bloom + cold abyssal color grade + film grain post-processing at 60 FPS

import { loadCitadelMeshes } from "./citadel-meshes.js?v=2";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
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
uniform vec2 uSunScreen;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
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

void main() {
  vec2 uv = vUv;
  // Pitch-dark abyssal cathedral void -> stormy cold indigo vault ceiling
  vec3 col = mix(vec3(0.0015, 0.005, 0.011), vec3(0.008, 0.025, 0.048), pow(uv.y, 0.92));

  float m1 = fbm(uv * vec2(3.4, 2.2) + vec2(uTime * 0.028, -uTime * 0.012));
  float m2 = fbm(uv * vec2(7.2, 4.4) - vec2(uTime * 0.048, uTime * 0.018));
  float mist = smoothstep(0.30, 0.86, m1 * 0.65 + m2 * 0.35);

  // Towering cathedral storm skylight shaft & backlit mist glow
  vec2 d = (uv - uSunScreen) * vec2(1.4, 0.95);
  float shaft = exp(-dot(d, d) * 3.0);
  float rays = 0.55 + 0.45 * sin((uv.x - 0.5) * 26.0 + m1 * 4.0);
  float topRift = exp(-pow((uv.x - 0.5) * 2.6, 2.0)) * smoothstep(0.30, 1.0, uv.y) * rays;

  vec3 mistCol = vec3(0.036, 0.132, 0.215);
  col += mistCol * mist * (0.20 + shaft * 0.85 + topRift * 0.68);

  // Lightning flash illuminates the towering cathedral storm clouds!
  float flash = uLightning * (0.45 + 0.55 * mist);
  col += vec3(0.24, 0.58, 0.88) * flash * (0.32 + shaft * 1.15 + topRift * 1.25);
  col += vec3(0.03, 0.11, 0.21) * (uSorc * 0.42 + uCrowd * 0.68) * mist * shaft;

  fragColor = vec4(col, 1.0);
}`;

// --- SHADER 2: Cathedral Obsidian PBR + GPU Cloth Simulation + Micro-Detail Normals ---
const SCENE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec3 aCol;
layout(location=3) in float aMat;
layout(location=6) in float aCloth;
// Instanced cultist attributes (uInstanced > 0.5):
layout(location=4) in vec4 aInst0; // (worldX, worldY, worldZ, scaleY)
layout(location=5) in vec4 aInst1; // (yawRad, phase, tierNorm, activeFrac)

uniform mat4 uViewProj;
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

out vec3 vWorldPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;
out float vWaveGlow;
out float vClothW;

void main() {
  vec3 pos = aPos;
  vec3 norm = aNorm;
  vWaveGlow = 0.0;
  vClothW = aCloth;

  if (uInstanced > 0.5) {
    float vis = step(aInst1.w, max(0.015, uCrowdRatio));
    float phase = aInst1.y;
    float yaw = aInst1.x;

    float dist = length(aInst0.xz);
    float ringDist = abs(dist - uWaveRadius);
    float waveHit = exp(-ringDist * ringDist * 0.022) * uWaveStrength;
    vWaveGlow = waveHit + uCrowdLevel * (0.32 + 0.68 * aInst1.z);

    // Subtle organic swaying + cultists surge & lean as the stadium chant wave hits their tier!
    float sway = sin(uTime * 1.35 + phase) * 0.075;
    float chantRise = (waveHit * 0.18 + uCrowdLevel * 0.09) * smoothstep(0.4, 1.8, pos.y);
    pos.x += sway * smoothstep(0.0, 1.8, pos.y);
    pos.y = pos.y * (aInst0.w + chantRise) * vis;
    pos.z *= vis;
    pos.x *= vis;

    float cy = cos(yaw), sy = sin(yaw);
    vec3 rPos = vec3(cy * pos.x + sy * pos.z, pos.y, -sy * pos.x + cy * pos.z);
    vec3 rNorm = vec3(cy * norm.x + sy * norm.z, norm.y, -sy * norm.x + cy * norm.z);
    vec3 wp = rPos + aInst0.xyz;
    vWorldPos = wp;
    vNorm = normalize(rNorm);
    vCol = aCol;
    vMat = aMat;
    gl_Position = uViewProj * vec4(wp, 1.0);
  } else {
    // REAL-TIME GPU CLOTH SIMULATION (traveling multi-harmonic storm wind + billowing gusts + vocal shockwave!)
    if (aCloth > 0.005) {
      float w = aCloth;
      float gust = 0.72 + 0.28 * sin(uTime * 1.15) + 0.18 * sin(uTime * 2.7 + 1.3);
      float energy = (0.55 + uClothEnergy * 1.45 + uLightning * 0.75 + uCrowdLevel * 0.95) * gust;

      // Primary vertical traveling drape wave + cross-axis flutter (heavy velvet cloak physics!)
      float ph1 = pos.y * 5.2 - uTime * 4.2 + pos.x * 3.4;
      float ph2 = pos.y * 10.8 - uTime * 7.8 - pos.x * 6.2 + pos.z * 4.0;
      float ph3 = pos.x * 8.5 + uTime * 5.4 - pos.y * 3.6;

      float waveZ = (sin(ph1) * 0.085 + cos(ph2) * 0.032) * w * energy;
      float waveX = (cos(ph1 * 0.85 + 0.9) * 0.068 + sin(ph3) * 0.028) * w * energy;
      float billowBack = (-0.065 - uCrowdLevel * 0.14 - uLightning * 0.08) * (w * w);
      float liftY = (abs(sin(ph1 * 0.5)) * 0.035 + (uCrowdLevel + uLightning * 0.5) * 0.045) * (w * w);

      pos.x += waveX;
      pos.y += liftY;
      pos.z += waveZ + billowBack;

      // Analytical normal perturbation so cold cyan rim-light shimmers dynamically across moving folds!
      float dZdy = (cos(ph1) * 5.2 * 0.085 - sin(ph2) * 10.8 * 0.032) * w * energy;
      float dZdx = (cos(ph1) * 3.4 * 0.085 + sin(ph2) * 6.2 * 0.032) * w * energy;
      norm = normalize(norm + vec3(-dZdx * 0.55, -dZdy * 0.35, 0.0));
    }

    vec4 wp = uModel * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vNorm = normalize(mat3(uModel) * norm);
    vCol = aCol;
    vMat = aMat;
    gl_Position = uViewProj * wp;
  }
}`;

const SCENE_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNorm;
in vec3 vCol;
in float vMat;
in float vWaveGlow;
in float vClothW;

out vec4 fragColor;

uniform vec3 uCamPos;
uniform float uTime;
uniform float uLightning;
uniform float uSorcLevel;
uniform float uCrowdLevel;
uniform float uWaveRadius;
uniform float uWaveStrength;
uniform float uInstanced;

// Fast 3D procedural value noise for obsidian rock fractures, ancient stone masonry & cloth weave!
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

void main() {
  vec3 N = normalize(vNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorldPos);

  int mid = int(vMat + 0.5);
  vec3 albedo = vCol;
  float detailAO = 1.0;

  // Procedural world-space micro-detail normal & roughness perturbation (eliminates smooth plastic look!)
  if (uInstanced < 0.5) {
    if (mid == 0 || mid == 1) {
      // Fractured obsidian & weathered cathedral basalt stone grain
      float sc = (mid == 0) ? 1.4 : 0.75;
      float n1 = vnoise3(vWorldPos * sc);
      float n2 = vnoise3(vWorldPos * (sc * 3.1) + 7.3);
      float n3 = vnoise3(vWorldPos * (sc * 8.0) - 3.1);
      float rock = n1 * 0.5 + n2 * 0.35 + n3 * 0.15;
      vec3 bump = vec3(n2 - 0.5, n3 - 0.5, n1 - 0.5) * ((mid == 0) ? 0.28 : 0.38);
      N = normalize(N + bump);
      detailAO = 0.65 + rock * 0.65;
      albedo *= detailAO;
    } else if (mid == 2 || mid == 7) {
      // Heavy coarse dark ritual wool / velvet weave micro-grain
      float weave = vnoise3(vWorldPos * 26.0) * 0.65 + vnoise3(vWorldPos * 62.0) * 0.35;
      vec3 wBump = vec3(weave - 0.5, (weave - 0.5) * 0.7, 0.0) * 0.16;
      N = normalize(N + wBump);
      detailAO = 0.78 + weave * 0.42;
      albedo *= detailAO;
    } else if (mid == 3) {
      // Weathered ancient lined skin texture
      float sk = vnoise3(vWorldPos * 38.0);
      N = normalize(N + vec3(sk - 0.5) * 0.14);
      albedo *= (0.82 + sk * 0.32);
    }
  }

  float NdotV = max(0.0, dot(N, V));
  float fresnel = pow(1.0 - NdotV, 2.9);

  // Key overhead cathedral rift skylight + dramatic cold rim-light from behind throne (-Z, +Y)
  vec3 L_top  = normalize(vec3(0.06, 0.94, -0.34));
  vec3 L_rim  = normalize(vec3(-0.14, 0.38, -0.91));
  vec3 L_bolt = normalize(vec3(0.0, 52.0, -3.6) - vWorldPos);
  vec3 L_face = normalize(vec3(0.18, 0.28, 0.94));

  float ndlTop  = max(0.0, dot(N, L_top));
  float ndlRim  = max(0.0, dot(N, L_rim));
  float ndlBolt = max(0.0, dot(N, L_bolt));
  float ndlFace = max(0.0, dot(N, L_face));

  float rough = (mid == 0) ? 0.24 : (mid == 4) ? 0.20 : (mid == 2) ? 0.88 : (mid == 7) ? 0.72 : (mid == 3) ? 0.62 : 0.68;
  vec3 H_top = normalize(L_top + V);
  vec3 H_bolt = normalize(L_bolt + V);
  float specPow = mix(72.0, 7.0, rough);
  float spec = pow(max(0.0, dot(N, H_top)), specPow) * (1.0 - rough) * 0.48
             + pow(max(0.0, dot(N, H_bolt)), specPow) * (1.0 - rough) * (0.38 + uLightning * 1.65);

  // High-contrast abyssal obsidian cathedral lighting (pitch shadows + sharp cold cyan rim!)
  vec3 col = albedo * vec3(0.018, 0.040, 0.066);
  col += albedo * vec3(0.085, 0.22, 0.35) * ndlTop * 0.52;
  col += albedo * vec3(0.038, 0.10, 0.17) * ndlFace * (0.16 + uCrowdLevel * 0.38);

  // Crisp cold-cyan silhouette rim light (carves cathedral arches, billowing cloth folds & 6,000 cultists!)
  float rimAmt = pow(fresnel, 1.15) * (0.30 + 0.58 * ndlRim + uLightning * 2.05);
  vec3 rimCol = (mid == 7) ? vec3(0.42, 0.06, 0.09) : vec3(0.22, 0.62, 0.90);
  col += rimCol * rimAmt * ((mid == 2) ? (0.48 + vClothW * 0.36) : 0.82);

  // Lightning flash light bounce across the colossal cathedral vault & stadium!
  col += (albedo * 1.25 + vec3(0.035, 0.13, 0.23)) * vec3(0.42, 0.80, 1.0) * ndlBolt * uLightning * 1.40;
  col += vec3(0.32, 0.72, 0.96) * spec * 0.90;

  if (mid == 3) {
    // Deep cowl overhead shadow over upper forehead -> ghostly pale lower face & gnarled hands!
    float faceShade = smoothstep(0.08, 0.86, ndlFace);
    col = col * 0.48 + albedo * vec3(0.16, 0.40, 0.60) * (0.10 + faceShade * 0.46 + uSorcLevel * 0.28 + uLightning * 0.42);
  } else if (mid == 7) {
    col += vec3(0.14, 0.010, 0.015) * (0.42 + uSorcLevel * 0.55);
  } else if (mid == 4) {
    col += vec3(0.38, 0.64, 0.86) * (0.28 + spec * 1.85);
  } else if (mid == 5) {
    float pulse = 0.22 + uSorcLevel * 1.6 + uCrowdLevel * 1.25 + uLightning * 0.8;
    col = vec3(0.14, 0.66, 0.98) * pulse;
  } else if (mid == 6) {
    // Piercing sunken amber-crimson eyes deep inside shadowed sockets!
    float eyePulse = 1.75 + uSorcLevel * 2.5 + 0.25 * sin(uTime * 3.1);
    col = vec3(1.0, 0.30, 0.05) * eyePulse;
  }

  // Acoustic chant shockwave sweeping across the chasm & 6,000 hooded cultists!
  float distFromThrone = length(vWorldPos.xz);
  float ringBand = exp(-pow(distFromThrone - uWaveRadius, 2.0) * 0.045) * uWaveStrength;
  if (uInstanced > 0.5) {
    col *= 0.42;
    col += vec3(0.18, 0.60, 0.90) * (vWaveGlow * 0.42 + fresnel * (0.16 + uLightning * 1.75));
    col += vec3(0.30, 0.84, 1.0) * ringBand * 0.90;
  } else {
    col += vec3(0.12, 0.52, 0.85) * ringBand * 0.42;
  }

  // Vast cathedral-scale volumetric depth + chasm height fog (calibrated for 90m cavern depth!)
  float camDist = length(uCamPos - vWorldPos);
  float heightFog = exp(-max(0.0, vWorldPos.y + 8.0) * 0.045);
  float fogAmt = 1.0 - exp(-camDist * (0.0095 + heightFog * 0.0085));
  fogAmt = clamp(fogAmt, 0.0, 0.86);
  vec3 fogCol = mix(vec3(0.007, 0.024, 0.046), vec3(0.052, 0.175, 0.285), clamp(uLightning * 0.78 + uCrowdLevel * 0.24, 0.0, 1.0));
  float mistMod = 0.88 + 0.12 * sin(vWorldPos.x * 0.09 + uTime * 0.32) * cos(vWorldPos.z * 0.08 - uTime * 0.20);
  col = mix(col, fogCol * mistMod, fogAmt);

  fragColor = vec4(col, 1.0);
}`;

// --- SHADER 3: Volumetric Cathedral God-Rays, Rolling Mist Curtains, 66m Lightning & Ash Motes ---
const FX_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aUv;
layout(location=2) in vec4 aCol;
uniform mat4 uViewProj;
out vec2 vUv;
out vec4 vCol;
void main() {
  vUv = aUv;
  vCol = aCol;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FX_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
out vec4 fragColor;
uniform float uTime;
uniform float uMode; // 0 = volumetric mist plume, 1 = lightning/wave beam, 2 = soft mote, 3 = cathedral god-ray shaft

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}

void main() {
  if (uMode < 0.5) {
    vec2 c = vUv * 2.0 - 1.0;
    float radial = exp(-dot(c, c) * 2.4);
    float n = noise(vUv * 4.5 + vec2(uTime * 0.10, -uTime * 0.04)) * 0.65
            + noise(vUv * 9.0 - vec2(uTime * 0.16, uTime * 0.07)) * 0.35;
    float a = radial * smoothstep(0.18, 0.85, n) * vCol.a;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 1.5) {
    float d = abs(vUv.x * 2.0 - 1.0);
    float core = exp(-d * d * 24.0);
    float glow = exp(-d * d * 3.5);
    vec3 col = mix(vCol.rgb, vec3(0.95, 0.99, 1.0), core) * (glow * 0.85 + core * 1.4);
    fragColor = vec4(col * vCol.a, glow * vCol.a);
  } else if (uMode < 2.5) {
    vec2 c = vUv * 2.0 - 1.0;
    float a = exp(-dot(c, c) * 5.0) * vCol.a;
    fragColor = vec4(vCol.rgb * a, a);
  } else {
    // Cathedral volumetric god-ray shaft pouring down from ceiling storm rift!
    float xEdge = exp(-pow((vUv.x * 2.0 - 1.0), 2.0) * 3.2);
    float yFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
    float wisps = 0.62 + 0.38 * noise(vec2(vUv.x * 5.0 + uTime * 0.06, vUv.y * 3.0 - uTime * 0.04));
    float a = xEdge * yFade * wisps * vCol.a;
    fragColor = vec4(vCol.rgb * a, a);
  }
}`;

// --- SHADER 4: Filmic Post-Process (ACES Tone Mapping + Electric Cyan Bloom + Vignette + Grain) ---
const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uScene;
uniform vec2 uTexel;
uniform float uTime;
uniform float uLightning;
uniform float uCrowd;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 base = texture(uScene, vUv).rgb;
  vec3 bloom = vec3(0.0);
  float r = 2.8;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec3 s = texture(uScene, vUv + vec2(float(x), float(y)) * uTexel * r).rgb;
      bloom += max(vec3(0.0), s - vec3(0.40));
    }
  }
  bloom /= 9.0;
  vec3 col = base + bloom * (0.68 + uLightning * 0.58);

  col = aces(col * 0.96);
  col = pow(col, vec3(1.0 / 1.94));

  vec2 q = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(q * vec2(0.80, 0.96), q * vec2(0.80, 0.96)) * 0.50;
  col *= clamp(vig, 0.16, 1.0);
  float grain = (fract(sin(dot(vUv * 950.0 + uTime * 37.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.020;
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

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, ic: mesh.ic, bufs: [posBuf, normBuf, colBuf, matBuf, clothBuf, idxBuf] };
}

// Distribute 6,000 hooded cultist instances densely across the 5 sweeping cathedral amphitheater tiers!
function buildCultistInstances(maxCount = 6000) {
  const tiers = [
    { rIn: 27.0, rOut: 32.3, yBase: -1.75, yRise: 2.65, rows: 5, share: 0.14 },
    { rIn: 34.8, rOut: 40.3, yBase:  3.25, yRise: 2.70, rows: 5, share: 0.18 },
    { rIn: 42.8, rOut: 48.7, yBase:  8.65, yRise: 2.70, rows: 5, share: 0.21 },
    { rIn: 51.2, rOut: 57.5, yBase: 14.45, yRise: 2.75, rows: 5, share: 0.23 },
    { rIn: 60.0, rOut: 66.8, yBase: 20.65, yRise: 2.75, rows: 5, share: 0.24 },
  ];
  const inst0 = new Float32Array(maxCount * 4);
  const inst1 = new Float32Array(maxCount * 4);
  let seed = 918273;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let idx = 0;
  const angMin = -103 * (Math.PI / 180);
  const angMax =  103 * (Math.PI / 180);

  for (let t = 0; t < tiers.length && idx < maxCount; t++) {
    const tr = tiers[t];
    const target = Math.min(maxCount - idx, Math.round(maxCount * tr.share));
    const perRow = Math.max(1, Math.ceil(target / tr.rows));
    for (let r = 0; r < tr.rows && idx < maxCount; r++) {
      const rf = (r + 0.5) / tr.rows;
      const radBase = mix(tr.rIn, tr.rOut, rf);
      const yBase = tr.yBase + rf * tr.yRise;
      for (let c = 0; c < perRow && idx < maxCount; c++) {
        const cf = (c + 0.15 + rng() * 0.7) / perRow;
        const ang = mix(angMin, angMax, cf);
        const rad = radBase + (rng() - 0.5) * 0.65;
        const wx = Math.sin(ang) * rad;
        const wz = 4.0 + Math.cos(ang) * rad;
        const wy = yBase + (rng() - 0.5) * 0.14;
        const scaleY = 0.88 + rng() * 0.30;
        const yaw = Math.atan2(-wx, -0.5 - wz) + (rng() - 0.5) * 0.22;
        const phase = rng() * Math.PI * 2;
        const tierNorm = t / (tiers.length - 1);
        const activeFrac = rng();

        inst0[idx * 4 + 0] = wx;
        inst0[idx * 4 + 1] = wy;
        inst0[idx * 4 + 2] = wz;
        inst0[idx * 4 + 3] = scaleY;

        inst1[idx * 4 + 0] = yaw;
        inst1[idx * 4 + 1] = phase;
        inst1[idx * 4 + 2] = tierNorm;
        inst1[idx * 4 + 3] = activeFrac;
        idx++;
      }
    }
  }
  return { count: idx, inst0, inst1 };
}

// Build vertical branching 66m cathedral storm-rift lightning pillar crashing into the 16m obsidian spire!
function buildLightningRibbons(seed, intensity, targetX = 0, targetZ = -3.6) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const verts = [];

  function addSegment(p0, p1, halfW, alpha, r, g, b) {
    const side1 = [halfW, 0, 0];
    const side2 = [0, 0, halfW];
    for (const side of [side1, side2]) {
      const a = [p0[0] - side[0], p0[1], p0[2] - side[2]];
      const b0 = [p0[0] + side[0], p0[1], p0[2] + side[2]];
      const c = [p1[0] + side[0], p1[1], p1[2] + side[2]];
      const d = [p1[0] - side[0], p1[1], p1[2] - side[2]];
      const quad = [[a, 0, 0], [b0, 1, 0], [c, 1, 1], [a, 0, 0], [c, 1, 1], [d, 0, 1]];
      for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, alpha);
    }
  }

  const steps = 20;
  let prev = [targetX + (rng() - 0.5) * 6.5, 66.0, targetZ + (rng() - 0.5) * 3.5];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const jitter = (1 - t) * 3.0;
    const next = [
      mix(prev[0], targetX, t * 0.5) + (rng() - 0.5) * jitter,
      mix(66.0, 15.5, t),
      mix(prev[2], targetZ, t * 0.5) + (rng() - 0.5) * jitter * 0.6,
    ];
    addSegment(prev, next, 0.48 * (1.25 - t * 0.45), intensity, 0.52, 0.88, 1.0);

    if (i > 2 && i < steps - 2 && rng() > 0.50) {
      let bPrev = next;
      const dirX = (rng() > 0.5 ? 1 : -1) * (2.2 + rng() * 3.6);
      for (let b = 0; b < 4; b++) {
        const bNext = [bPrev[0] + dirX * 0.55 + (rng() - 0.5) * 1.1, bPrev[1] - 3.2, bPrev[2] + (rng() - 0.5) * 1.6];
        addSegment(bPrev, bNext, 0.20 * (1 - b * 0.2), intensity * 0.65, 0.42, 0.82, 1.0);
        bPrev = bNext;
      }
    }
    prev = next;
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

function buildMistBillboards(camRight, camUp, t, lightning, crowdLevel) {
  const plumes = [
    { pos: [-4.0,  5.0, -7.0], sz: 12.0, a: 0.22 },
    { pos: [ 4.5,  5.5, -7.5], sz: 12.5, a: 0.20 },
    { pos: [ 0.0,  7.0, -9.0], sz: 16.0, a: 0.26 },
    { pos: [-14.0, 0.5, 16.0], sz: 20.0, a: 0.19 },
    { pos: [ 14.0, 1.0, 16.5], sz: 20.0, a: 0.19 },
    { pos: [  0.0,-3.5, 18.0], sz: 24.0, a: 0.22 },
    { pos: [-26.0,10.0, 36.0], sz: 28.0, a: 0.14 },
    { pos: [ 26.0,11.0, 36.0], sz: 28.0, a: 0.14 },
    { pos: [  0.0,22.0, 52.0], sz: 36.0, a: 0.13 },
  ];
  const verts = [];
  const boost = 1.0 + lightning * 1.45 + crowdLevel * 0.45;
  for (let i = 0; i < plumes.length; i++) {
    const p = plumes[i];
    const driftX = Math.sin(t * 0.16 + i * 1.7) * 2.2;
    const driftY = Math.cos(t * 0.12 + i * 2.1) * 0.8;
    const cx = p.pos[0] + driftX, cy = p.pos[1] + driftY, cz = p.pos[2];
    const rx = camRight[0] * p.sz, ry = camRight[1] * p.sz, rz = camRight[2] * p.sz;
    const ux = camUp[0] * p.sz * 0.65, uy = camUp[1] * p.sz * 0.65, uz = camUp[2] * p.sz * 0.65;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const r = 0.08 * boost, g = 0.25 * boost, b = 0.39 * boost, a = p.a;
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  }
  return new Float32Array(verts);
}

function buildAshMotes(camRight, camUp, t, sorcLevel, crowdLevel, count = 110) {
  const verts = [];
  for (let i = 0; i < count; i++) {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const f1 = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 78.233 + 1.4) * 43758.5453;
    const f2 = h2 - Math.floor(h2);
    const h3 = Math.sin(i * 39.123 + 3.1) * 43758.5453;
    const f3 = h3 - Math.floor(h3);

    const cx = (f1 - 0.5) * 44.0 + Math.sin(t * 0.35 + i) * 1.1;
    const cy = ((f2 * 24.0 + t * (0.42 + crowdLevel * 0.9)) % 24.0) - 2.0;
    const cz = -8.0 + f3 * 46.0;
    const sz = 0.075 + (i % 4) * 0.03;
    const rx = camRight[0] * sz, ry = camRight[1] * sz, rz = camRight[2] * sz;
    const ux = camUp[0] * sz, uy = camUp[1] * sz, uz = camUp[2] * sz;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const a = 0.24 + sorcLevel * 0.34 + crowdLevel * 0.36;
    const quad = [[p00, 0, 0], [p10, 1, 0], [p11, 1, 1], [p00, 0, 0], [p11, 1, 1], [p01, 0, 1]];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, 0.45, 0.84, 1.0, a);
  }
  return new Float32Array(verts);
}

// Cinematic camera presets framed for the 70m Gothic Cathedral Cavern!
const CAMERA_PRESETS = {
  // Dramatic low-angle close-up on the ancient hooded sorcerer & billowing cloak framed by curved obsidian spikes
  throne:   { yaw: 0.22,  pitch: 0.01,  dist: 4.5,  target: [0.0, 2.72, -0.50] },
  // Over-the-shoulder abyssal view looking past the throne spikes across the 6,000-cultist cathedral amphitheater
  overlook: { yaw: 3.04,  pitch: 0.14,  dist: 14.5, target: [0.0, 7.2,  14.0] },
  // Grand 70m Cathedral Cavern & Spire establishing shot (vaulted ribs + storm rift + lightning + stadium wings!)
  wide:     { yaw: 0.16,  pitch: 0.09,  dist: 30.0, target: [0.0, 9.5,  -2.5] },
  // Atmospheric low three-quarter hero shot showing billowing cloak, fractured steps & cathedral depth
  ritual:   { yaw: -0.34, pitch: 0.05,  dist: 8.2,  target: [0.0, 3.0,  -0.6] },
};

export function createCitadelRenderer(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is required for Citadel Choir.");

  const bgProg = createProgram(gl, BG_VS, BG_FS);
  const sceneProg = createProgram(gl, SCENE_VS, SCENE_FS);
  const fxProg = createProgram(gl, FX_VS, FX_FS);
  const postProg = createProgram(gl, BG_VS, POST_FS);

  const emptyVao = gl.createVertexArray();

  const fxVao = gl.createVertexArray();
  const fxVbo = gl.createBuffer();
  gl.bindVertexArray(fxVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, fxVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 36, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 36, 20);
  gl.bindVertexArray(null);

  let fbo = null, fboTex = null, fboDepth = null, fboW = 0, fboH = 0;
  function ensureFbo(w, h) {
    if (fbo && fboW === w && fboH === h) return;
    if (fbo) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(fboTex);
      gl.deleteRenderbuffer(fboDepth);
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

    fboDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, fboDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, fboW, fboH);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, fboDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  let gpuMeshes = null;
  let cultistCount = 0;
  let cultistInstBuf0 = null, cultistInstBuf1 = null;
  let ready = false;

  const loadPromise = loadCitadelMeshes().then((meshes) => {
    gpuMeshes = {
      throne: uploadMesh(gl, meshes.throne_spire),
      sorcBody: uploadMesh(gl, meshes.sorcerer_body),
      sorcArmL: uploadMesh(gl, meshes.sorcerer_arm_l),
      sorcArmR: uploadMesh(gl, meshes.sorcerer_arm_r),
      stadium: uploadMesh(gl, meshes.stadium_arena),
      cultist: uploadMesh(gl, meshes.cultist_lod),
    };

    const instData = buildCultistInstances(6000);
    cultistCount = instData.count;
    gl.bindVertexArray(gpuMeshes.cultist.vao);

    cultistInstBuf0 = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cultistInstBuf0);
    gl.bufferData(gl.ARRAY_BUFFER, instData.inst0, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(4, 1);

    cultistInstBuf1 = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cultistInstBuf1);
    gl.bufferData(gl.ARRAY_BUFFER, instData.inst1, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(5, 1);

    gl.bindVertexArray(null);
    ready = true;
  });

  let cameraMode = "director";
  const cam = {
    yaw: CAMERA_PRESETS.throne.yaw,
    pitch: CAMERA_PRESETS.throne.pitch,
    dist: CAMERA_PRESETS.throne.dist,
    target: [...CAMERA_PRESETS.throne.target],
    userYawOffset: 0,
    userPitchOffset: 0,
    userDistMult: 1.0,
  };

  let nextAmbientBolt = 3.5;
  let manualBoltTime = -10;
  let manualBoltSeed = 101;
  let armRaiseSmooth = 0;
  let sorcSmooth = 0;
  let crowdSmooth = 0;

  function setCameraMode(mode) {
    cameraMode = mode;
    cam.userYawOffset = 0;
    cam.userPitchOffset = 0;
    cam.userDistMult = 1.0;
  }

  function orbitBy(dx, dy) {
    cam.userYawOffset += dx * 0.0065;
    cam.userPitchOffset = clamp(cam.userPitchOffset + dy * 0.005, -0.42, 0.72);
  }

  function zoomBy(delta) {
    cam.userDistMult = clamp(cam.userDistMult * (1 + delta * 0.0012), 0.50, 2.3);
  }

  function triggerVisualBolt(tNow) {
    manualBoltTime = tNow;
    manualBoltSeed = (manualBoltSeed * 1664525 + 1013904223) >>> 0;
  }

  function drawFxBuffer(data, mode, viewProj) {
    if (!data || !data.length) return;
    gl.useProgram(fxProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(fxProg, "uViewProj"), false, viewProj);
    gl.uniform1f(gl.getUniformLocation(fxProg, "uMode"), mode);
    gl.bindVertexArray(fxVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fxVbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 9);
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

    if (timeSec > nextAmbientBolt) {
      nextAmbientBolt = timeSec + (storm > 0.15 ? 4.2 + Math.random() * 5.8 / Math.max(0.25, storm) : 99);
      if (storm > 0.15) {
        manualBoltTime = timeSec;
        manualBoltSeed = ((timeSec * 1000) ^ 0x5bd1e995) >>> 0;
      }
    }
    const manualAge = timeSec - manualBoltTime;
    const manualFlash = (manualAge >= 0 && manualAge < 0.85)
      ? storm * 1.15 * Math.exp(-manualAge * 4.2) * (0.68 + 0.32 * Math.sin(manualAge * 85))
      : 0;
    const lightning = clamp(Math.max(tel.lightningFlash || 0, manualFlash), 0, 1.35);

    let targetPreset = CAMERA_PRESETS[cameraMode] || CAMERA_PRESETS.throne;
    if (cameraMode === "director") {
      if (tel.phase === "response" || tel.phase === "decay") {
        targetPreset = CAMERA_PRESETS.overlook;
      } else if (tel.phase === "wave") {
        targetPreset = CAMERA_PRESETS.wide;
      } else if (tel.phase === "call" || tel.phase === "recording") {
        targetPreset = CAMERA_PRESETS.throne;
      } else {
        targetPreset = (Math.sin(timeSec * 0.16) > 0.15) ? CAMERA_PRESETS.ritual : CAMERA_PRESETS.throne;
      }
    }

    const lerpRate = Math.min(1, dt * (cameraMode === "director" ? 1.85 : 5.5));
    let dYaw = (targetPreset.yaw + cam.userYawOffset) - cam.yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    cam.yaw += dYaw * lerpRate;
    cam.pitch += ((targetPreset.pitch + cam.userPitchOffset) - cam.pitch) * lerpRate;
    cam.dist += ((targetPreset.dist * cam.userDistMult) - cam.dist) * lerpRate;
    for (let i = 0; i < 3; i++) cam.target[i] += (targetPreset.target[i] - cam.target[i]) * lerpRate;

    const shake = (crowdSmooth * 0.095 + lightning * 0.065) * (audioParams?.subWeight ?? 0.6);
    const swayYaw = cam.yaw + Math.sin(timeSec * 0.24) * 0.032;
    const swayPitch = clamp(cam.pitch + Math.cos(timeSec * 0.19) * 0.015, -0.35, 0.85);
    const eye = [
      cam.target[0] + Math.sin(swayYaw) * Math.cos(swayPitch) * cam.dist + Math.sin(timeSec * 41) * shake,
      cam.target[1] + Math.sin(swayPitch) * cam.dist + Math.cos(timeSec * 37) * shake * 0.7,
      cam.target[2] + Math.cos(swayYaw) * Math.cos(swayPitch) * cam.dist,
    ];

    const aspect = w / h;
    const proj = mat4Perspective(50 * Math.PI / 180, aspect, 0.25, 280.0);
    const view = mat4LookAt(eye, cam.target, [0, 1, 0]);
    const viewProj = mat4Mul(proj, view);
    const camRight = [view[0], view[4], view[8]];
    const camUp    = [view[1], view[5], view[9]];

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

    // --- PASS 1: Render 3D Cathedral Scene to Offscreen FBO ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.002, 0.006, 0.012, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1A. Abyssal Cathedral Storm Vault Sky
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(bgProg);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uTime"), timeSec);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uLightning"), lightning);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uCrowd"), crowdSmooth);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uSorc"), sorcSmooth);
    gl.uniform2f(gl.getUniformLocation(bgProg, "uSunScreen"), 0.5, 0.66);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 1B. Sculpted Blender 3D Meshes + GPU Cloth Simulation + 6,000 Instanced Cultists
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);

    if (ready && gpuMeshes) {
      gl.useProgram(sceneProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(sceneProg, "uViewProj"), false, viewProj);
      gl.uniform3fv(gl.getUniformLocation(sceneProg, "uCamPos"), eye);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uTime"), timeSec);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uLightning"), lightning);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uSorcLevel"), sorcSmooth);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uCrowdLevel"), crowdSmooth);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uWaveRadius"), waveRadius);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uWaveStrength"), waveStrength);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uCrowdRatio"), crowdRatio);
      gl.uniform1f(gl.getUniformLocation(sceneProg, "uClothEnergy"), 0.35 + storm * 0.45 + sorcSmooth * 0.55);

      const uModelLoc = gl.getUniformLocation(sceneProg, "uModel");
      const uInstLoc = gl.getUniformLocation(sceneProg, "uInstanced");
      const idMat = mat4Identity();

      // Colossal 70m Cathedral Cavern & Fractured Obsidian Throne Spire
      gl.uniform1f(uInstLoc, 0.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      gl.bindVertexArray(gpuMeshes.stadium.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.stadium.ic, gl.UNSIGNED_SHORT, 0);

      gl.bindVertexArray(gpuMeshes.throne.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.throne.ic, gl.UNSIGNED_SHORT, 0);

      // Articulated Ancient Sorcerer with Live GPU Cloth Physics on cape, cloak hem, hood & sleeves!
      const targetArmRaise = (tel.phase === "call" || tel.phase === "recording")
        ? 0.58 + sorcSmooth * 0.55
        : (tel.phase === "wave" || tel.phase === "response")
          ? 0.48 + crowdSmooth * 0.45
          : 0.06 + 0.05 * Math.sin(timeSec * 1.05);
      armRaiseSmooth += (targetArmRaise - armRaiseSmooth) * Math.min(1, dt * 4.2);

      const breathY = Math.sin(timeSec * 1.45) * 0.014;
      const bodyPitch = 0.05 - armRaiseSmooth * 0.11; // Slightly hunched ancient posture -> tilts back when shouting!
      const sorcBaseMat = mat4TRS(0.0, 1.15 + breathY, -0.45, bodyPitch, Math.sin(timeSec * 0.35) * 0.04, 0.0, 1.14, 1.14, 1.14);

      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(uModelLoc, false, sorcBaseMat);
      gl.bindVertexArray(gpuMeshes.sorcBody.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.sorcBody.ic, gl.UNSIGNED_SHORT, 0);

      // Articulated arms: gnarled hands forward-outward clutching the abyss as he shouts!
      const lArmLocal = mat4TRS(-0.34, 1.38, -0.02, -0.14 - armRaiseSmooth * 0.45,  0.14 + armRaiseSmooth * 0.18, -0.15 - armRaiseSmooth * 0.25, 1, 1, 1);
      const rArmLocal = mat4TRS( 0.34, 1.38, -0.02, -0.10 - armRaiseSmooth * 0.52, -0.14 - armRaiseSmooth * 0.20,  0.15 + armRaiseSmooth * 0.32, 1, 1, 1);

      gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(sorcBaseMat, lArmLocal));
      gl.bindVertexArray(gpuMeshes.sorcArmL.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.sorcArmL.ic, gl.UNSIGNED_SHORT, 0);

      gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(sorcBaseMat, rArmLocal));
      gl.bindVertexArray(gpuMeshes.sorcArmR.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.sorcArmR.ic, gl.UNSIGNED_SHORT, 0);

      // 6,000 GPU-Instanced Hooded Cultists across the 5 sweeping cathedral tiers!
      gl.enable(gl.CULL_FACE);
      gl.uniform1f(uInstLoc, 1.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      gl.bindVertexArray(gpuMeshes.cultist.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, gpuMeshes.cultist.ic, gl.UNSIGNED_SHORT, 0, cultistCount);
    }

    // 1C. Additive Cathedral God-Rays, Volumetric Cold-Blue Mist, 66m Lightning & Acoustic Shockwave
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(fxProg);
    gl.uniform1f(gl.getUniformLocation(fxProg, "uTime"), timeSec);

    // Towering volumetric cathedral light shafts streaming from the 65m ceiling storm rift
    drawFxBuffer(buildCathedralGodRays(camRight, timeSec, lightning, crowdSmooth), 3.0, viewProj);

    // Rolling cold-blue volumetric mist curtains
    drawFxBuffer(buildMistBillboards(camRight, camUp, timeSec, lightning, crowdSmooth), 0.0, viewProj);

    // 66m vertical branching lightning bolt cracking into the obsidian throne spire!
    if (lightning > 0.14) {
      const boltSeed = Math.floor(timeSec * 14) ^ manualBoltSeed;
      drawFxBuffer(buildLightningRibbons(boltSeed, clamp(lightning * 1.2, 0, 1.25), 0.0, -3.6), 1.0, viewProj);
    }

    // 3D Acoustic Chant Shockwave Ring
    if (waveStrength > 0.08 && waveRadius > 1.5) {
      const ringY = mix(1.4, 21.0, clamp((waveRadius - 18.0) / 50.0, 0, 1));
      drawFxBuffer(buildWaveRing(waveRadius, ringY, 1.65 + crowdSmooth * 1.5, waveStrength * 0.42, 0.25, 0.78, 1.0), 1.0, viewProj);
    }

    // Drifting abyssal ash motes
    drawFxBuffer(buildAshMotes(camRight, camUp, timeSec, sorcSmooth, crowdSmooth, 110), 2.0, viewProj);

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // --- PASS 2: ACES Filmic Bloom + Cold Grade + Grain Composite ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(postProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fboTex);
    gl.uniform1i(gl.getUniformLocation(postProg, "uScene"), 0);
    gl.uniform2f(gl.getUniformLocation(postProg, "uTexel"), 1.0 / w, 1.0 / h);
    gl.uniform1f(gl.getUniformLocation(postProg, "uTime"), timeSec);
    gl.uniform1f(gl.getUniformLocation(postProg, "uLightning"), lightning);
    gl.uniform1f(gl.getUniformLocation(postProg, "uCrowd"), crowdSmooth);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function dispose() {
    if (fbo) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(fboTex);
      gl.deleteRenderbuffer(fboDepth);
    }
    gl.deleteProgram(bgProg);
    gl.deleteProgram(sceneProg);
    gl.deleteProgram(fxProg);
    gl.deleteProgram(postProg);
    gl.deleteVertexArray(emptyVao);
    gl.deleteVertexArray(fxVao);
    gl.deleteBuffer(fxVbo);
    if (cultistInstBuf0) gl.deleteBuffer(cultistInstBuf0);
    if (cultistInstBuf1) gl.deleteBuffer(cultistInstBuf1);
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
    orbitBy,
    zoomBy,
    triggerVisualBolt,
    dispose,
  };
}
