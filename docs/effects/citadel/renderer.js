// FX Lab: Citadel Choir — Real-Time WebGL2 Obsidian Throne Stadium Renderer.
// Renders Blender-sculpted obsidian throne & jagged radial spire, articulated hooded dark sorcerer,
// 4,200 GPU-instanced hooded cultists on 5 curved stadium tiers, animated volumetric cold-blue mist,
// vertical branching 3D lightning bolts illuminating the crowd, 3D acoustic chant wavefronts,
// and an ACES filmic bloom + grain post-processing pass at 60 FPS.

import { loadCitadelMeshes } from "./citadel-meshes.js?v=1";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

// Compact column-major 4x4 matrix math (zero dependencies)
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
  // R = Ry * Rx * Rz
  const m00 = (cy * cz + sny * snx * snz) * sx;
  const m01 = (cx * snz) * sx;
  const m02 = (-sny * cz + cy * snx * snz) * sx;
  const m10 = (-cy * snz + sny * snx * cz) * sy;
  const m11 = (cx * cz) * sy;
  const m12 = (sny * snz + cy * snx * cz) * sy;
  const m20 = (sny * cx) * sz;
  const m21 = (-snx) * sz;
  const m22 = (cy * cx) * sz;
  const m = new Float32Array(16);
  m[0] = m00; m[1] = m01; m[2] = m02; m[3] = 0;
  m[4] = m10; m[5] = m11; m[6] = m12; m[7] = 0;
  m[8] = m20; m[9] = m21; m[10] = m22; m[11] = 0;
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

// --- SHADER 1: Background Abyssal Storm Cavern + Volumetric Cold-Blue Mist Sky ---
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

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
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
  // Deep abyssal cold indigo-cyan gradient matching the 15 reference photos
  vec3 col = mix(vec3(0.002, 0.007, 0.015), vec3(0.009, 0.028, 0.052), pow(uv.y, 0.9));

  // Rolling cold-blue volumetric storm clouds & backlit throne mist
  float m1 = fbm(uv * vec2(3.2, 2.0) + vec2(uTime * 0.035, -uTime * 0.015));
  float m2 = fbm(uv * vec2(6.5, 4.0) - vec2(uTime * 0.055, uTime * 0.02));
  float mist = smoothstep(0.32, 0.86, m1 * 0.68 + m2 * 0.32);

  // Backlight storm rift glow behind the obsidian throne & overhead abyss
  vec2 d = (uv - uSunScreen) * vec2(1.45, 1.0);
  float shaft = exp(-dot(d, d) * 3.4);
  float topRift = exp(-pow((uv.x - 0.5) * 2.8, 2.0)) * smoothstep(0.36, 1.0, uv.y);

  vec3 mistCol = vec3(0.038, 0.135, 0.215);
  col += mistCol * mist * (0.22 + shaft * 0.92 + topRift * 0.58);

  // Lightning flash illuminates the cavernous storm clouds dramatically!
  float flash = uLightning * (0.45 + 0.55 * mist);
  col += vec3(0.24, 0.58, 0.86) * flash * (0.35 + shaft * 1.25 + topRift * 1.15);

  // Subtle ritual surge glow when sorcerer invokes or crowd roars
  col += vec3(0.03, 0.12, 0.22) * (uSorc * 0.45 + uCrowd * 0.65) * mist * shaft;

  fragColor = vec4(col, 1.0);
}`;

// --- SHADER 2: Hero Obsidian PBR + Rim-Lightning + Volumetric Depth Fog (Static & Instanced) ---
const SCENE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec3 aCol;
layout(location=3) in float aMat;
// Instanced cultist attributes (used when uInstanced > 0.5):
// aInst0 = (worldX, worldY, worldZ, scaleY)
// aInst1 = (yawRad, phase, tierNorm, activeFrac)
layout(location=4) in vec4 aInst0;
layout(location=5) in vec4 aInst1;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uInstanced;
uniform float uTime;
uniform float uCrowdLevel;
uniform float uWaveRadius;
uniform float uWaveStrength;
uniform float uCrowdRatio;

out vec3 vWorldPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;
out float vWaveGlow;

void main() {
  vec3 pos = aPos;
  vec3 norm = aNorm;
  vWaveGlow = 0.0;

  if (uInstanced > 0.5) {
    // Hide excess cultists smoothly when user lowers Crowd Size slider!
    float vis = step(aInst1.w, max(0.015, uCrowdRatio));
    float phase = aInst1.y;
    float yaw = aInst1.x;

    // Distance from throne dais (0, 0, 0) for physical acoustic wave propagation!
    float dist = length(aInst0.xz);
    float ringDist = abs(dist - uWaveRadius);
    float waveHit = exp(-ringDist * ringDist * 0.032) * uWaveStrength;
    vWaveGlow = waveHit + uCrowdLevel * (0.35 + 0.65 * aInst1.z);

    // Subtle sinister swaying + cultists surge upward as the chant wave hits their tier!
    float sway = sin(uTime * 1.45 + phase) * 0.065;
    float chantRise = (waveHit * 0.16 + uCrowdLevel * 0.085) * smoothstep(0.4, 1.7, pos.y);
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

out vec4 fragColor;

uniform vec3 uCamPos;
uniform float uTime;
uniform float uLightning;
uniform float uSorcLevel;
uniform float uCrowdLevel;
uniform float uWaveRadius;
uniform float uWaveStrength;
uniform float uInstanced;

void main() {
  vec3 N = normalize(vNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorldPos);
  float NdotV = max(0.0, dot(N, V));
  float fresnel = pow(1.0 - NdotV, 2.8);

  // Material properties by Blender MatId
  int mid = int(vMat + 0.5);
  vec3 albedo = vCol;

  // Key overhead abyssal cyan-blue skylight + backlit storm rift behind throne (-Z, +Y)
  vec3 L_top = normalize(vec3(0.08, 0.92, -0.38));
  vec3 L_rim = normalize(vec3(-0.15, 0.42, -0.89));
  vec3 L_bolt = normalize(vec3(0.0, 26.0, -3.5) - vWorldPos);
  vec3 L_face = normalize(vec3(0.22, 0.35, 0.90)); // Soft cold mist bounce from stadium chasm

  float ndlTop = max(0.0, dot(N, L_top));
  float ndlRim = max(0.0, dot(N, L_rim));
  float ndlBolt = max(0.0, dot(N, L_bolt));
  float ndlFace = max(0.0, dot(N, L_face));

  // Specular highlights (wet obsidian vs matte robe vs steel clasp)
  float rough = (mid == 0) ? 0.28 : (mid == 4) ? 0.22 : (mid == 2) ? 0.85 : (mid == 3) ? 0.58 : 0.62;
  vec3 H_top = normalize(L_top + V);
  vec3 H_bolt = normalize(L_bolt + V);
  float specPow = mix(64.0, 8.0, rough);
  float spec = pow(max(0.0, dot(N, H_top)), specPow) * (1.0 - rough) * 0.42
             + pow(max(0.0, dot(N, H_bolt)), specPow) * (1.0 - rough) * (0.35 + uLightning * 1.4);

  // High-contrast abyssal obsidian lighting (deep pitch shadows + razor cold-cyan rim lights like the 15 photos!)
  vec3 col = albedo * vec3(0.022, 0.045, 0.072);
  col += albedo * vec3(0.08, 0.21, 0.34) * ndlTop * 0.48;
  col += albedo * vec3(0.04, 0.11, 0.18) * ndlFace * (0.18 + uCrowdLevel * 0.38);

  // Iconic sharp cold-cyan silhouette rim light (carves obsidian spikes, hood, hands & 4,200 cultists out of darkness!)
  float rimAmt = pow(fresnel, 1.15) * (0.28 + 0.55 * ndlRim + uLightning * 1.95);
  vec3 rimCol = (mid == 7) ? vec3(0.45, 0.08, 0.11) : vec3(0.20, 0.58, 0.86);
  col += rimCol * rimAmt * ((mid == 2) ? 0.42 : 0.78);

  // Lightning flash light bounce across the entire stadium & crowd!
  col += (albedo * 1.2 + vec3(0.04, 0.14, 0.24)) * vec3(0.42, 0.80, 1.0) * ndlBolt * uLightning * 1.35;
  col += vec3(0.32, 0.70, 0.95) * spec * 0.85;

  // Special material treatments:
  if (mid == 3) {
    // Pale gaunt blue-lit sorcerer face & gnarled hands emerging eerily from deep hood shadow
    float faceShade = smoothstep(0.05, 0.85, ndlFace);
    col = col * 0.55 + albedo * vec3(0.18, 0.42, 0.62) * (0.12 + faceShade * 0.48 + uSorcLevel * 0.32 + uLightning * 0.45);
  } else if (mid == 7) {
    // Subtle dark blood-crimson inner robe lining (menacing low-key accent!)
    col += vec3(0.14, 0.012, 0.018) * (0.45 + uSorcLevel * 0.55);
  } else if (mid == 4) {
    // Metallic belt clasp catching crisp specular glint
    col += vec3(0.38, 0.64, 0.86) * (0.28 + spec * 1.8);
  } else if (mid == 5) {
    // Arcane obsidian dais inlay ring pulsing subtly with the sorcerer's voice
    float pulse = 0.22 + uSorcLevel * 1.7 + uCrowdLevel * 1.1 + uLightning * 0.8;
    col = vec3(0.14, 0.64, 0.95) * pulse;
  } else if (mid == 6) {
    // Sinister glowing amber-red eyes deep under the cowl (image #10!)
    float eyePulse = 1.65 + uSorcLevel * 2.4 + 0.25 * sin(uTime * 3.1);
    col = vec3(1.0, 0.32, 0.06) * eyePulse;
  }

  // Acoustic chant shockwave sweeping across the stone arena & 4,200 hooded cultists!
  float distFromThrone = length(vWorldPos.xz);
  float ringBand = exp(-pow(distFromThrone - uWaveRadius, 2.0) * 0.07) * uWaveStrength;
  if (uInstanced > 0.5) {
    // Keep cultists brooding dark silhouettes until lightning or vocal response wave illuminates their hoods!
    col *= 0.46;
    col += vec3(0.18, 0.58, 0.88) * (vWaveGlow * 0.38 + fresnel * (0.18 + uLightning * 1.65));
    col += vec3(0.28, 0.82, 1.0) * ringBand * 0.85;
  } else {
    col += vec3(0.12, 0.50, 0.82) * ringBand * 0.45;
  }

  // Exponential volumetric cold-blue chasm fog (depth + height mist matching images #2, #5, #14!)
  float camDist = length(uCamPos - vWorldPos);
  float heightFog = exp(-max(0.0, vWorldPos.y + 4.0) * 0.07);
  float fogAmt = 1.0 - exp(-camDist * (0.0155 + heightFog * 0.011));
  fogAmt = clamp(fogAmt, 0.0, 0.88);
  vec3 fogCol = mix(vec3(0.008, 0.026, 0.048), vec3(0.055, 0.175, 0.28), clamp(uLightning * 0.78 + uCrowdLevel * 0.22, 0.0, 1.0));
  float mistMod = 0.88 + 0.12 * sin(vWorldPos.x * 0.14 + uTime * 0.35) * cos(vWorldPos.z * 0.11 - uTime * 0.22);
  col = mix(col, fogCol * mistMod, fogAmt);

  fragColor = vec4(col, 1.0);
}`;

// --- SHADER 3: Additive Volumetric Fog Curtains, 3D Lightning Bolts & Acoustic Wave Rings ---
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
uniform float uMode; // 0 = volumetric mist card, 1 = crisp lightning bolt, 2 = soft particle/mote

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}

void main() {
  if (uMode < 0.5) {
    // Soft billowing volumetric mist plume
    vec2 c = vUv * 2.0 - 1.0;
    float radial = exp(-dot(c, c) * 2.4);
    float n = noise(vUv * 4.5 + vec2(uTime * 0.12, -uTime * 0.05)) * 0.65
            + noise(vUv * 9.0 - vec2(uTime * 0.18, uTime * 0.08)) * 0.35;
    float a = radial * smoothstep(0.18, 0.85, n) * vCol.a;
    fragColor = vec4(vCol.rgb * a, a);
  } else if (uMode < 1.5) {
    // High-voltage lightning core + electric cyan halo
    float d = abs(vUv.x * 2.0 - 1.0);
    float core = exp(-d * d * 24.0);
    float glow = exp(-d * d * 3.5);
    vec3 col = mix(vCol.rgb, vec3(0.95, 0.99, 1.0), core) * (glow * 0.85 + core * 1.4);
    fragColor = vec4(col * vCol.a, glow * vCol.a);
  } else {
    // Drifting abyssal ash / arcane dust mote
    vec2 c = vUv * 2.0 - 1.0;
    float a = exp(-dot(c, c) * 5.0) * vCol.a;
    fragColor = vec4(vCol.rgb * a, a);
  }
}`;

// --- SHADER 4: Filmic Post-Process (ACES Tone Mapping + Electric Bloom + Vignette + Film Grain) ---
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

  // Lightweight 9-tap wide cyan bloom around lightning bolts, eyes & energy waves
  vec3 bloom = vec3(0.0);
  float r = 2.8;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec3 s = texture(uScene, vUv + vec2(float(x), float(y)) * uTexel * r).rgb;
      vec3 hi = max(vec3(0.0), s - vec3(0.42));
      bloom += hi;
    }
  }
  bloom /= 9.0;
  vec3 col = base + bloom * (0.65 + uLightning * 0.55);

  // Deep theatrical cold exposure + ACES filmic curve (preserves obsidian blacks!)
  col = aces(col * 0.92);
  col = pow(col, vec3(1.0 / 1.92));

  // Cinematic vignette + ultra-subtle film grain (prevents dark blue banding!)
  vec2 q = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(q * vec2(0.82, 0.98), q * vec2(0.82, 0.98)) * 0.54;
  col *= clamp(vig, 0.14, 1.0);
  float grain = (fract(sin(dot(vUv * 950.0 + uTime * 37.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.022;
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

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, ic: mesh.ic, bufs: [posBuf, normBuf, colBuf, matBuf, idxBuf] };
}

// Distribute 4,200 hooded cultist instances densely across the 5 curved obsidian stadium tiers!
function buildCultistInstances(maxCount = 4200) {
  const tiers = [
    { rIn: 18.4, rOut: 22.8, yBase: -1.55, yRise: 2.25, rows: 4, share: 0.14 },
    { rIn: 25.0, rOut: 29.8, yBase:  2.25, yRise: 2.30, rows: 4, share: 0.18 },
    { rIn: 32.2, rOut: 37.3, yBase:  6.45, yRise: 2.30, rows: 5, share: 0.21 },
    { rIn: 39.8, rOut: 45.3, yBase: 11.25, yRise: 2.35, rows: 5, share: 0.23 },
    { rIn: 47.8, rOut: 53.8, yBase: 16.65, yRise: 2.40, rows: 5, share: 0.24 },
  ];
  const inst0 = new Float32Array(maxCount * 4);
  const inst1 = new Float32Array(maxCount * 4);
  let seed = 918273;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let idx = 0;
  const angMin = -104 * (Math.PI / 180);
  const angMax =  104 * (Math.PI / 180);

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
        const rad = radBase + (rng() - 0.5) * 0.55;
        const wx = Math.sin(ang) * rad;
        const wz = 2.0 + Math.cos(ang) * rad;
        const wy = yBase + (rng() - 0.5) * 0.12;
        const scaleY = 0.88 + rng() * 0.28;
        // Face back toward the obsidian throne at (0, 2, -0.5)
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

// Build a dynamic vertical branching 3D lightning ribbon mesh (pos3 + uv2 + rgba4 per vertex)
function buildLightningRibbons(seed, intensity, targetX = 0, targetZ = -3.4) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const verts = []; // 9 floats per vert

  function addSegment(p0, p1, halfW, alpha, r, g, b) {
    // Camera-facing approximation: cross with view-ish Z/X dual ribbons so visible from ALL angles!
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const side1 = [halfW, 0, 0];
    const side2 = [0, 0, halfW];
    for (const side of [side1, side2]) {
      const a = [p0[0] - side[0], p0[1], p0[2] - side[2]];
      const b0 = [p0[0] + side[0], p0[1], p0[2] + side[2]];
      const c = [p1[0] + side[0], p1[1], p1[2] + side[2]];
      const d = [p1[0] - side[0], p1[1], p1[2] - side[2]];
      const quad = [
        [a, 0, 0], [b0, 1, 0], [c, 1, 1],
        [a, 0, 0], [c, 1, 1], [d, 0, 1],
      ];
      for (const [pt, u, v] of quad) {
        verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, alpha);
      }
    }
  }

  // Main jagged sky-to-spire bolt (exact silhouette of reference image #13!)
  const steps = 16;
  let prev = [targetX + (rng() - 0.5) * 4.5, 42.0, targetZ + (rng() - 0.5) * 2.5];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const jitter = (1 - t) * 2.4;
    const next = [
      mix(prev[0], targetX, t * 0.55) + (rng() - 0.5) * jitter,
      mix(42.0, 11.5, t),
      mix(prev[2], targetZ, t * 0.55) + (rng() - 0.5) * jitter * 0.6,
    ];
    addSegment(prev, next, 0.38 * (1.2 - t * 0.4), intensity, 0.52, 0.88, 1.0);

    // Side fork branches
    if (i > 2 && i < steps - 2 && rng() > 0.52) {
      let bPrev = next;
      const dirX = (rng() > 0.5 ? 1 : -1) * (1.6 + rng() * 2.8);
      for (let b = 0; b < 4; b++) {
        const bNext = [bPrev[0] + dirX * 0.55 + (rng() - 0.5) * 0.9, bPrev[1] - 2.3, bPrev[2] + (rng() - 0.5) * 1.4];
        addSegment(bPrev, bNext, 0.16 * (1 - b * 0.2), intensity * 0.65, 0.42, 0.82, 1.0);
        bPrev = bNext;
      }
    }
    prev = next;
  }
  return new Float32Array(verts);
}

// Build horizontal 3D acoustic shockwave ribbon ring at radius R
function buildWaveRing(radius, y, halfWidth, alpha, r, g, b, segs = 48) {
  const verts = [];
  const r0 = Math.max(0.5, radius - halfWidth);
  const r1 = radius + halfWidth;
  for (let i = 0; i < segs; i++) {
    const a0 = -Math.PI * 0.62 + (i / segs) * Math.PI * 1.24;
    const a1 = -Math.PI * 0.62 + ((i + 1) / segs) * Math.PI * 1.24;
    const p00 = [Math.sin(a0) * r0, y, 2.0 + Math.cos(a0) * r0];
    const p01 = [Math.sin(a0) * r1, y, 2.0 + Math.cos(a0) * r1];
    const p11 = [Math.sin(a1) * r1, y, 2.0 + Math.cos(a1) * r1];
    const p10 = [Math.sin(a1) * r0, y, 2.0 + Math.cos(a1) * r0];
    const quad = [
      [p00, 0, 0], [p01, 1, 0], [p11, 1, 1],
      [p00, 0, 0], [p11, 1, 1], [p10, 0, 1],
    ];
    for (const [pt, u, v] of quad) {
      verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, alpha);
    }
  }
  return new Float32Array(verts);
}

// Build billboarded volumetric mist plumes & floating abyssal motes
function buildMistBillboards(camRight, camUp, t, lightning, crowdLevel) {
  const plumes = [
    // Backlit mist directly behind the sorcerer's jagged throne spikes (images #1, #6, #7, #8!)
    { pos: [-2.8, 3.8, -5.2], sz: 9.5,  a: 0.24 },
    { pos: [ 3.2, 4.4, -5.8], sz: 10.5, a: 0.22 },
    { pos: [ 0.0, 5.5, -7.0], sz: 13.0, a: 0.28 },
    // Abyssal chasm rolling fog between dais and stadium tiers (images #2, #3, #4, #5!)
    { pos: [-9.0, 1.5, 11.5], sz: 14.0, a: 0.20 },
    { pos: [ 9.5, 2.0, 12.0], sz: 14.5, a: 0.20 },
    { pos: [ 0.0, -1.2, 13.5], sz: 16.0, a: 0.24 },
    { pos: [-16.0, 7.5, 26.0], sz: 20.0, a: 0.16 },
    { pos: [ 16.0, 8.0, 26.0], sz: 20.0, a: 0.16 },
    { pos: [ 0.0, 14.0, 38.0], sz: 26.0, a: 0.15 },
  ];
  const verts = [];
  const boost = 1.0 + lightning * 1.45 + crowdLevel * 0.45;
  for (let i = 0; i < plumes.length; i++) {
    const p = plumes[i];
    const driftX = Math.sin(t * 0.18 + i * 1.7) * 1.6;
    const driftY = Math.cos(t * 0.14 + i * 2.1) * 0.6;
    const cx = p.pos[0] + driftX;
    const cy = p.pos[1] + driftY;
    const cz = p.pos[2];
    const rx = camRight[0] * p.sz, ry = camRight[1] * p.sz, rz = camRight[2] * p.sz;
    const ux = camUp[0] * p.sz * 0.68, uy = camUp[1] * p.sz * 0.68, uz = camUp[2] * p.sz * 0.68;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const r = 0.09 * boost, g = 0.26 * boost, b = 0.39 * boost, a = p.a;
    const quad = [
      [p00, 0, 0], [p10, 1, 0], [p11, 1, 1],
      [p00, 0, 0], [p11, 1, 1], [p01, 0, 1],
    ];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, r, g, b, a);
  }
  return new Float32Array(verts);
}

function buildAshMotes(camRight, camUp, t, sorcLevel, crowdLevel, count = 90) {
  const verts = [];
  for (let i = 0; i < count; i++) {
    const h1 = Math.sin(i * 12.9898) * 43758.5453;
    const f1 = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 78.233 + 1.4) * 43758.5453;
    const f2 = h2 - Math.floor(h2);
    const h3 = Math.sin(i * 39.123 + 3.1) * 43758.5453;
    const f3 = h3 - Math.floor(h3);

    const cx = (f1 - 0.5) * 26.0 + Math.sin(t * 0.35 + i) * 0.8;
    const cy = ((f2 * 14.0 + t * (0.35 + crowdLevel * 0.8)) % 14.0) - 0.5;
    const cz = -5.0 + f3 * 28.0;
    const sz = 0.065 + (i % 4) * 0.025;
    const rx = camRight[0] * sz, ry = camRight[1] * sz, rz = camRight[2] * sz;
    const ux = camUp[0] * sz, uy = camUp[1] * sz, uz = camUp[2] * sz;
    const p00 = [cx - rx - ux, cy - ry - uy, cz - rz - uz];
    const p10 = [cx + rx - ux, cy + ry - uy, cz + rz - uz];
    const p11 = [cx + rx + ux, cy + ry + uy, cz + rz + uz];
    const p01 = [cx - rx + ux, cy - ry + uy, cz - rz + uz];
    const a = 0.25 + sorcLevel * 0.35 + crowdLevel * 0.35;
    const quad = [
      [p00, 0, 0], [p10, 1, 0], [p11, 1, 1],
      [p00, 0, 0], [p11, 1, 1], [p01, 0, 1],
    ];
    for (const [pt, u, v] of quad) verts.push(pt[0], pt[1], pt[2], u, v, 0.45, 0.84, 1.0, a);
  }
  return new Float32Array(verts);
}

// Cinematic camera presets matching the 15 reference photos!
const CAMERA_PRESETS = {
  // Dramatic close-up of the hooded sorcerer framed by jagged obsidian throne spikes (images #6, #7, #8, #10!)
  throne:   { yaw: 0.18,  pitch: 0.02,  dist: 4.9,  target: [0.0, 2.75, -0.55] },
  // Over-the-shoulder abyssal view looking past the throne spikes out across the 4,200-cultist stadium (images #2, #3, #4, #12!)
  overlook: { yaw: 3.06,  pitch: 0.11,  dist: 12.2, target: [0.0, 4.8,   10.5] },
  // Grand subterranean spire & vertical lightning pillar establishing shot (image #13!)
  wide:     { yaw: 0.04,  pitch: 0.12,  dist: 24.5, target: [0.0, 6.2,   -2.5] },
  // Low intimidating front hero angle showing throne + flanking cultist wings
  ritual:   { yaw: -0.22, pitch: 0.06,  dist: 8.6,  target: [0.0, 3.0,   -0.6] },
};

export function createCitadelRenderer(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is required for Citadel Choir.");

  const bgProg = createProgram(gl, BG_VS, BG_FS);
  const sceneProg = createProgram(gl, SCENE_VS, SCENE_FS);
  const fxProg = createProgram(gl, FX_VS, FX_FS);
  const postProg = createProgram(gl, BG_VS, POST_FS);

  const emptyVao = gl.createVertexArray();

  // Dynamic FX buffer (mist, lightning bolts, acoustic wave rings, ash motes)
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

  // Offscreen FBO for ACES filmic bloom post-processing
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

  // GPU mesh holders (loaded asynchronously from Blender-exported citadel-meshes.js)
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

    // Attach 4,200 instanced cultist transforms to cultist VAO
    const instData = buildCultistInstances(4200);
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

  // Camera state (supports Auto-Director + 4 presets + smooth user orbit/zoom!)
  let cameraMode = "director"; // "director" | "throne" | "overlook" | "wide" | "ritual"
  const cam = {
    yaw: CAMERA_PRESETS.throne.yaw,
    pitch: CAMERA_PRESETS.throne.pitch,
    dist: CAMERA_PRESETS.throne.dist,
    target: [...CAMERA_PRESETS.throne.target],
    userYawOffset: 0,
    userPitchOffset: 0,
    userDistMult: 1.0,
  };

  // Ambient random storm flashes + manual strike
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
    cam.userDistMult = clamp(cam.userDistMult * (1 + delta * 0.0012), 0.55, 2.2);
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

    // Combine audio-synced lightning flash + ambient distant storm flickers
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

    // Choose target camera preset (Auto-Director cuts smoothly between Sorcerer Call & Stadium Response!)
    let targetPreset = CAMERA_PRESETS[cameraMode] || CAMERA_PRESETS.throne;
    if (cameraMode === "director") {
      if (tel.phase === "response" || tel.phase === "decay") {
        targetPreset = CAMERA_PRESETS.overlook;
      } else if (tel.phase === "wave") {
        targetPreset = CAMERA_PRESETS.wide;
      } else if (tel.phase === "call" || tel.phase === "recording") {
        targetPreset = CAMERA_PRESETS.throne;
      } else {
        // Gentle idle oscillation between throne hero angle and grand ritual vista
        targetPreset = (Math.sin(timeSec * 0.16) > 0.15) ? CAMERA_PRESETS.ritual : CAMERA_PRESETS.throne;
      }
    }

    const lerpRate = Math.min(1, dt * (cameraMode === "director" ? 1.85 : 5.5));
    // Shortest-angle yaw interpolation
    let dYaw = (targetPreset.yaw + cam.userYawOffset) - cam.yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    cam.yaw += dYaw * lerpRate;
    cam.pitch += ((targetPreset.pitch + cam.userPitchOffset) - cam.pitch) * lerpRate;
    cam.dist += ((targetPreset.dist * cam.userDistMult) - cam.dist) * lerpRate;
    for (let i = 0; i < 3; i++) cam.target[i] += (targetPreset.target[i] - cam.target[i]) * lerpRate;

    // Subtle organic breathing drift + seismic camera shake during stadium roar & thunder!
    const shake = (crowdSmooth * 0.085 + lightning * 0.06) * (audioParams?.subWeight ?? 0.6);
    const swayYaw = cam.yaw + Math.sin(timeSec * 0.24) * 0.035;
    const swayPitch = clamp(cam.pitch + Math.cos(timeSec * 0.19) * 0.015, -0.35, 0.85);
    const eye = [
      cam.target[0] + Math.sin(swayYaw) * Math.cos(swayPitch) * cam.dist + Math.sin(timeSec * 41) * shake,
      cam.target[1] + Math.sin(swayPitch) * cam.dist + Math.cos(timeSec * 37) * shake * 0.7,
      cam.target[2] + Math.cos(swayYaw) * Math.cos(swayPitch) * cam.dist,
    ];

    const aspect = w / h;
    const proj = mat4Perspective(46 * Math.PI / 180, aspect, 0.25, 190.0);
    const view = mat4LookAt(eye, cam.target, [0, 1, 0]);
    const viewProj = mat4Mul(proj, view);

    // Extract camera right & up vectors from view matrix for crisp mist/mote billboards
    const camRight = [view[0], view[4], view[8]];
    const camUp    = [view[1], view[5], view[9]];

    // Acoustic wavefront propagation radius across the stadium
    let waveRadius = 0;
    let waveStrength = 0;
    if (tel.phase === "call") {
      waveRadius = 2.0 + sorcSmooth * 10.0;
      waveStrength = sorcSmooth * 0.65;
    } else if (tel.phase === "wave") {
      waveRadius = mix(3.5, 20.0, tel.waveProgress);
      waveStrength = 0.95;
    } else if (tel.phase === "response") {
      waveRadius = mix(17.5, 56.0, tel.waveProgress);
      waveStrength = 0.55 + crowdSmooth * 0.95;
    } else if (tel.phase === "decay") {
      waveRadius = 56.0;
      waveStrength = crowdSmooth * 0.45;
    }

    // --- PASS 1: Render 3D Citadel Scene into Offscreen FBO ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.008, 0.018, 0.032, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1A. Abyssal Volumetric Sky Backdrop
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(bgProg);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uTime"), timeSec);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uLightning"), lightning);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uCrowd"), crowdSmooth);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uSorc"), sorcSmooth);
    gl.uniform2f(gl.getUniformLocation(bgProg, "uSunScreen"), 0.5, 0.62);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 1B. Sculpted Blender 3D Meshes (Throne Spire, Stadium, Articulated Sorcerer, 4,200 Instanced Cultists)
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

      const uModelLoc = gl.getUniformLocation(sceneProg, "uModel");
      const uInstLoc = gl.getUniformLocation(sceneProg, "uInstanced");
      const idMat = mat4Identity();

      // Static monolithic stadium arena & obsidian throne spire
      gl.uniform1f(uInstLoc, 0.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      gl.bindVertexArray(gpuMeshes.stadium.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.stadium.ic, gl.UNSIGNED_SHORT, 0);

      gl.bindVertexArray(gpuMeshes.throne.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.throne.ic, gl.UNSIGNED_SHORT, 0);

      // Articulated Hooded Dark Sorcerer standing on dais (y = 1.15, z = -0.45)
      const targetArmRaise = (tel.phase === "call" || tel.phase === "recording")
        ? 0.65 + sorcSmooth * 0.55
        : (tel.phase === "wave" || tel.phase === "response")
          ? 0.55 + crowdSmooth * 0.45
          : 0.08 + 0.05 * Math.sin(timeSec * 1.1);
      armRaiseSmooth += (targetArmRaise - armRaiseSmooth) * Math.min(1, dt * 4.5);

      const breathY = Math.sin(timeSec * 1.55) * 0.015;
      const bodyPitch = -0.04 - armRaiseSmooth * 0.09; // Slight menacing tilt upward as he decrees!
      const sorcBaseMat = mat4TRS(0.0, 1.15 + breathY, -0.45, bodyPitch, Math.sin(timeSec * 0.4) * 0.04, 0.0, 1.12, 1.12, 1.12);

      // Disable backface culling on sorcerer hood/sleeves so overhanging cowl looks thick & solid
      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(uModelLoc, false, sorcBaseMat);
      gl.bindVertexArray(gpuMeshes.sorcBody.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.sorcBody.ic, gl.UNSIGNED_SHORT, 0);

      // Left & Right articulated arms: elbows bent menacingly, forearms raised forward-outward (images #6, #7, #8!)
      const lArmLocal = mat4TRS(-0.34, 1.38, -0.02, -0.18 - armRaiseSmooth * 0.42,  0.14 + armRaiseSmooth * 0.16, -0.18 - armRaiseSmooth * 0.28, 1, 1, 1);
      const rArmLocal = mat4TRS( 0.34, 1.38, -0.02, -0.14 - armRaiseSmooth * 0.52, -0.14 - armRaiseSmooth * 0.18,  0.18 + armRaiseSmooth * 0.34, 1, 1, 1);

      gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(sorcBaseMat, lArmLocal));
      gl.bindVertexArray(gpuMeshes.sorcArmL.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.sorcArmL.ic, gl.UNSIGNED_SHORT, 0);

      gl.uniformMatrix4fv(uModelLoc, false, mat4Mul(sorcBaseMat, rArmLocal));
      gl.bindVertexArray(gpuMeshes.sorcArmR.vao);
      gl.drawElements(gl.TRIANGLES, gpuMeshes.sorcArmR.ic, gl.UNSIGNED_SHORT, 0);

      // 4,200 GPU-Instanced Hooded Cultists across the 5 stadium tiers!
      gl.enable(gl.CULL_FACE);
      gl.uniform1f(uInstLoc, 1.0);
      gl.uniformMatrix4fv(uModelLoc, false, idMat);
      gl.bindVertexArray(gpuMeshes.cultist.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, gpuMeshes.cultist.ic, gl.UNSIGNED_SHORT, 0, cultistCount);
    }

    // 1C. Additive Volumetric Cold-Blue Mist, Branching 3D Lightning Bolts, Acoustic Wave & Ash Motes
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(fxProg);
    gl.uniform1f(gl.getUniformLocation(fxProg, "uTime"), timeSec);

    // Volumetric mist curtains behind throne & across the abyssal chasm
    const mistData = buildMistBillboards(camRight, camUp, timeSec, lightning, crowdSmooth);
    drawFxBuffer(mistData, 0.0, viewProj);

    // Vertical branching 3D lightning bolt cracking into the obsidian throne spire (image #13!)
    if (lightning > 0.14) {
      const boltSeed = Math.floor(timeSec * 14) ^ manualBoltSeed;
      const boltData = buildLightningRibbons(boltSeed, clamp(lightning * 1.15, 0, 1.2), 0.0, -3.4);
      drawFxBuffer(boltData, 1.0, viewProj);
    }

    // 3D Acoustic Chant Shockwave Ring sweeping outward/inward across the stadium chasm!
    if (waveStrength > 0.08 && waveRadius > 1.5) {
      const ringY = mix(1.4, 15.0, clamp((waveRadius - 12.0) / 44.0, 0, 1));
      const ringData = buildWaveRing(waveRadius, ringY, 1.35 + crowdSmooth * 1.2, waveStrength * 0.42, 0.25, 0.78, 1.0);
      drawFxBuffer(ringData, 1.0, viewProj);
    }

    // Drifting abyssal ash motes catching the cold storm backlight
    const moteData = buildAshMotes(camRight, camUp, timeSec, sorcSmooth, crowdSmooth, 84);
    drawFxBuffer(moteData, 2.0, viewProj);

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // --- PASS 2: ACES Filmic Bloom + Cold Grade + Grain Composite to Screen ---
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
