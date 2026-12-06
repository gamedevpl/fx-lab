// Real-time WebGL2 3D Renderer for FX Lab #37 (sfxgen v13).
// Renders 5 Blender-sculpted 3D acoustic worlds (Small Studio, Concert Hall, Stone Cave,
// Open Alpine Meadow, Red Sandstone Canyon) and 12 sculpted 3D hero props with:
//  - Procedural atmospheric sky dome (golden-hour clouds & sunset sun disc for outdoor terrains)
//  - Triplanar procedural PBR surface textures & dFdx/dFdy bump-mapped normals (wood grain, ashlar stone
//    masonry, veined marble tiles, stratified red sandstone, lush meadow grass, brushed metal, water ripples)
//  - Live 3D spherical acoustic shockwaves sweeping across walls, cliffs & hillsides
//  - Scissor-split 8-Bit Bayer-dithered wireframe 3D view vs lush 3D PBR Foley view

import { linkProgram, FULL_VS, makeLookAt, makePerspective, hexToRgb01, clamp } from "../../src/gl-utils.js";
import { loadFoleyMeshes } from "./foley-meshes.js?v=13";

// ---- 1. Procedural Atmospheric Sky Dome Shader (Open Meadow & Red Canyon outdoor terrains!) ----
const SKY_FS = `#version 300 es
precision highp float;

in vec2 vUv;
uniform int uRoomId;
uniform float uTime;
uniform float uPulse;
uniform float uRetroMode;
uniform vec3 uAccent;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.04 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  if (uRetroMode > 0.5) {
    // Retro 8-bit dark CRT horizon gradient
    float h = clamp(vUv.y, 0.0, 1.0);
    vec3 col = mix(vec3(0.06, 0.05, 0.10), vec3(0.02, 0.03, 0.07), h);
    float scan = 0.94 + 0.06 * sin(gl_FragCoord.y * 1.5);
    fragColor = vec4(col * scan, 1.0);
    return;
  }

  float h = clamp(vUv.y, 0.0, 1.0);
  if (uRoomId == 3) {
    // Open Alpine Meadow: crisp cerulean zenith -> golden-hour warm sunlit sky + drifting soft clouds!
    vec3 zenith  = vec3(0.11, 0.34, 0.68);
    vec3 midSky  = vec3(0.38, 0.68, 0.88);
    vec3 horizon = vec3(1.00, 0.84, 0.58);
    vec3 col = mix(horizon, midSky, smoothstep(0.15, 0.56, h));
    col = mix(col, zenith, smoothstep(0.52, 0.96, h));

    // Warm sun disc & golden atmospheric halo
    vec2 sunPos = vec2(0.76, 0.72);
    float dSun = length((vUv - sunPos) * vec2(1.6, 1.0));
    col += vec3(1.0, 0.90, 0.65) * exp(-dSun * 4.5) * 0.55;
    col += vec3(1.0, 0.97, 0.86) * smoothstep(0.065, 0.025, dSun) * 0.95;

    // Soft drifting sunlit cumulus clouds
    vec2 cuv = vec2(vUv.x * 3.8 + uTime * 0.015, vUv.y * 5.2);
    float cl = fbm(cuv);
    float mask = smoothstep(0.42, 0.76, cl) * smoothstep(0.28, 0.55, h) * smoothstep(0.98, 0.65, h);
    vec3 cloudCol = mix(vec3(0.95, 0.86, 0.78), vec3(1.0, 0.98, 0.94), smoothstep(0.48, 0.75, cl));
    col = mix(col, cloudCol, mask * 0.72);

    // Subtle energy flash tint on loud sounds
    col += uAccent * uPulse * 0.06;
    fragColor = vec4(col, 1.0);
    return;
  }

  if (uRoomId == 4) {
    // Red Canyon: dramatic Monument Valley desert sunset (twilight violet -> fiery coral -> molten gold!)
    vec3 zenith  = vec3(0.10, 0.08, 0.24);
    vec3 midSky  = vec3(0.52, 0.22, 0.34);
    vec3 horizon = vec3(1.00, 0.54, 0.24);
    vec3 col = mix(horizon, midSky, smoothstep(0.18, 0.58, h));
    col = mix(col, zenith, smoothstep(0.54, 0.96, h));

    // Low dramatic desert sun glowing right above the canyon arch
    vec2 sunPos = vec2(0.62, 0.52);
    float dSun = length((vUv - sunPos) * vec2(1.5, 1.0));
    col += vec3(1.0, 0.65, 0.28) * exp(-dSun * 3.8) * 0.65;
    col += vec3(1.0, 0.92, 0.70) * smoothstep(0.07, 0.028, dSun) * 0.95;

    // Streaked sunset desert cirrus clouds
    vec2 cuv = vec2(vUv.x * 2.6 + uTime * 0.012, vUv.y * 8.5);
    float cl = fbm(cuv);
    float mask = smoothstep(0.46, 0.78, cl) * smoothstep(0.32, 0.60, h) * smoothstep(0.96, 0.65, h);
    vec3 cloudCol = mix(vec3(0.96, 0.44, 0.26), vec3(1.0, 0.78, 0.46), smoothstep(0.50, 0.78, cl));
    col = mix(col, cloudCol, mask * 0.68);

    col += uAccent * uPulse * 0.07;
    fragColor = vec4(col, 1.0);
    return;
  }

  // Indoor fallback dark backdrop
  fragColor = vec4(0.03, 0.035, 0.07, 1.0);
}
`;

// ---- 2. Main 3D PBR Textured + Bump-Mapped Mesh Shader ----
const VS_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aCol;
layout(location = 3) in float aMat;

uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
uniform mat3 uNormalMat;
uniform float uRetroMode;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  vNorm = normalize(uNormalMat * aNorm);
  vCol = aCol;
  vMat = aMat;
  vec4 clip = uProj * uView * wp;
  if (uRetroMode > 0.5) {
    vec2 snap = vec2(140.0, 90.0);
    clip.xy = floor((clip.xy / clip.w) * snap + 0.5) / snap * clip.w;
  }
  gl_Position = clip;
}
`;

const FS_SRC = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vNorm;
in vec3 vCol;
in float vMat;

uniform vec3 uCamPos;
uniform vec3 uPropPos;
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;
uniform float uWaveEnergy;
uniform int uRoomId;        // 0=studio, 1=hall, 2=cave, 3=meadow, 4=canyon
uniform float uIsProp;
uniform float uRetroMode;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise2(p);
    p = p * 2.07 + vec2(9.2, 4.1);
    a *= 0.5;
  }
  return v;
}

// Triplanar procedural noise sampled cleanly from world-space position & normal
float triFbm(vec3 p, vec3 n, float scale) {
  vec3 w = abs(n);
  w = pow(w, vec3(4.0));
  w /= max(w.x + w.y + w.z, 0.001);
  return fbm2(p.yz * scale) * w.x + fbm2(p.xz * scale) * w.y + fbm2(p.xy * scale) * w.z;
}

// Screen-space derivative bump perturbation from any scalar height h (clamped to prevent quad sparkle!)
vec3 applyBump(vec3 N, vec3 wp, float h, float strength) {
  vec3 dpdx = dFdx(wp);
  vec3 dpdy = dFdy(wp);
  float dhdx = dFdx(h);
  float dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, N);
  vec3 r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  if (abs(det) < 1e-5) return N;
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2) / max(abs(det), 1e-3);
  float gl = length(grad);
  if (gl > 1.2) grad *= 1.2 / gl;
  return normalize(N - grad * strength);
}

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  int mat = int(vMat + 0.5);
  vec3 albedo = pow(max(vCol, vec3(0.001)), vec3(2.2));

  // ---- 8-BIT RETRO MODE ----
  if (uRetroMode > 0.5) {
    vec3 L = normalize(vec3(0.4, 0.9, 0.6));
    float ndl = max(dot(N, L), 0.0);
    float band = floor(ndl * 4.0 + bayer4(gl_FragCoord.xy * 0.5) * 0.6) / 4.0;
    vec3 retroCol;
    if (uIsProp > 0.5) {
      retroCol = mix(vec3(0.16, 0.14, 0.22), vec3(1.0, 0.78, 0.20), 0.28 + band * 0.72);
      if (mat == 5 || mat == 6) retroCol = vec3(1.0, 0.92, 0.35);
      retroCol += vec3(1.0, 0.85, 0.25) * (uPulse * 0.55 + uCharge * 0.35);
    } else {
      vec3 g = abs(fract(vWorldPos * 1.15 - 0.5) - 0.5) / max(fwidth(vWorldPos * 1.15), vec3(0.001));
      float line = 1.0 - min(min(g.x, g.y), g.z);
      float grid = smoothstep(0.0, 0.75, line);
      float distFade = exp(-length(vWorldPos - vec3(0.0, 0.0, -1.5)) * 0.12);
      retroCol = vec3(0.055, 0.06, 0.11) * (0.65 + band * 0.55);
      retroCol += vec3(0.98, 0.74, 0.16) * grid * 0.20 * distFade;
      if (mat == 5 || mat == 6) retroCol += vec3(0.98, 0.74, 0.16) * 0.35;
      if (uWaveAge >= 0.0 && uWaveAge < 0.75) {
        float r = uWaveAge * 8.5;
        float d = max(abs(vWorldPos.x - uPropPos.x), max(abs(vWorldPos.y - uPropPos.y), abs(vWorldPos.z - uPropPos.z)));
        float ring = smoothstep(0.45, 0.0, abs(d - r)) * (1.0 - uWaveAge / 0.75);
        retroCol += vec3(1.0, 0.82, 0.22) * ring * 0.65;
      }
    }
    float scan = 0.92 + 0.08 * sin(gl_FragCoord.y * 1.5);
    fragColor = vec4(retroCol * scan, 1.0);
    return;
  }

  // ---- REAL PROCEDURAL TRIPLANAR PBR TEXTURES & BUMP NORMALS ----
  vec3 tp = (uIsProp > 0.5) ? vLocalPos * 2.2 : vWorldPos;
  float rough = 0.74;
  float metal = 0.0;

  if (mat == 0) {
    // Stone masonry (Hall) / Rugged Cave Rock / Natural Boulder
    if (uRoomId == 1 && uIsProp < 0.5) {
      // Crisp Ashlar Stone Block Masonry + Mortar Seams!
      vec2 uv = (abs(N.x) > 0.6) ? tp.zy : tp.xy;
      float row = floor(uv.y * 2.4);
      float bx = fract(uv.x * 1.15 + mod(row, 2.0) * 0.5);
      float by = fract(uv.y * 2.4);
      float mortar = smoothstep(0.0, 0.045, min(min(bx, 1.0 - bx), min(by, 1.0 - by)));
      float blockTint = 0.90 + 0.18 * hash21(vec2(floor(uv.x * 1.15 + mod(row, 2.0) * 0.5), row));
      float grain = fbm2(uv * 9.0);
      albedo *= blockTint * mix(0.62, 0.95 + grain * 0.18, mortar);
      N = applyBump(N, vWorldPos, mortar * 0.6 + grain * 0.4, 0.22);
      rough = mix(0.92, 0.64, mortar);
    } else if (uRoomId == 2 && uIsProp < 0.5) {
      // Rugged damp cave rock crags + mineral strata
      float r1 = triFbm(tp, N, 1.8);
      float r2 = triFbm(tp * 2.4 + vec3(3.1), N, 2.2);
      float damp = smoothstep(-0.6, -1.65, vWorldPos.y);
      albedo *= (0.76 + r1 * 0.42) * mix(1.0, 0.78, damp);
      N = applyBump(N, vWorldPos, r1 * 0.65 + r2 * 0.35, 0.42);
      rough = mix(0.84, 0.30, damp);
    } else {
      float st = triFbm(tp, N, 3.2);
      albedo *= 0.84 + st * 0.30;
      N = applyBump(N, vWorldPos, st, 0.24);
      rough = 0.78;
    }
  } else if (mat == 1) {
    // Rich Satin Oak Wood Grain + Plank Seams + Varnish Sheen
    float ring = sin((tp.x * 14.0 + tp.z * 8.0) + fbm2(tp.xz * 4.5 + tp.y * 2.0) * 5.2) * 0.5 + 0.5;
    float fiber = fbm2(vec2(tp.x * 3.5 + tp.z * 3.5, tp.y * 24.0));
    float seam = smoothstep(0.0, 0.04, abs(fract(tp.x * 1.8) - 0.5));
    albedo *= (0.84 + ring * 0.22 + fiber * 0.10) * mix(0.76, 1.0, seam);
    N = applyBump(N, vWorldPos, ring * 0.5 + fiber * 0.5, uIsProp > 0.5 ? 0.04 : 0.14);
    rough = mix(0.55, 0.34, ring);
  } else if (mat == 2) {
    // Acoustic Foam Micro-Cell / Woven Rug Textile
    float weave = sin(tp.x * 46.0) * sin(tp.z * 46.0 + tp.y * 46.0) * 0.5 + 0.5;
    float pore = triFbm(tp, N, 14.0);
    albedo *= 0.86 + weave * 0.12 + pore * 0.14;
    N = applyBump(N, vWorldPos, weave * 0.5 + pore * 0.5, 0.18);
    rough = 0.94;
  } else if (mat == 3) {
    // Reflective Veined Marble (Hall) OR Animated Water (Cave / Canyon River) OR Studio Glass
    if (uRoomId == 1 && vWorldPos.y < -1.45) {
      vec2 tile = floor(vWorldPos.xz * 0.90);
      vec2 tf = fract(vWorldPos.xz * 0.90);
      float grout = smoothstep(0.0, 0.03, min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y)));
      float chk = mod(tile.x + tile.y, 2.0);
      float vein = fbm2(vWorldPos.xz * 2.8 + vec2(fbm2(vWorldPos.xz * 1.4) * 2.5));
      float veinLine = smoothstep(0.58, 0.72, vein);
      vec3 darkTile = albedo * 0.65 + vec3(0.06, 0.07, 0.10) * veinLine;
      vec3 lightTile = albedo * 1.65 + vec3(0.18, 0.16, 0.14) * (1.0 - veinLine * 0.5);
      albedo = mix(darkTile, lightTile, chk) * mix(0.45, 1.0, grout);
      N = applyBump(N, vWorldPos, grout * 0.8 + vein * 0.2, 0.10);
      rough = mix(0.55, 0.10, grout);
      metal = 0.22;
    } else if ((uRoomId == 2 || uRoomId == 4) && vWorldPos.y < -1.40) {
      // Shimmering Animated Water Surface with acoustic ripple rings!
      float dPool = length(vWorldPos.xz - uPropPos.xz);
      float flow = (uRoomId == 4) ? uTime * 1.4 : uTime * 0.45;
      float w1 = fbm2(vWorldPos.xz * 2.4 + vec2(0.0, flow));
      float w2 = fbm2(vWorldPos.xz * 5.2 - vec2(flow * 0.6, uTime * 0.8));
      float acRip = sin(dPool * 9.0 - uTime * 5.2) * exp(-dPool * 0.32) * (0.04 + uPulse * 0.20);
      float wh = w1 * 0.6 + w2 * 0.4 + acRip;
      N = applyBump(N, vWorldPos, wh, 0.36);
      albedo *= 0.85 + w1 * 0.32;
      rough = 0.08;
      metal = 0.32;
    } else {
      rough = 0.12;
      metal = 0.28;
    }
  } else if (mat == 4) {
    // Anisotropic Brushed Metal / Chrome / Brass
    float brush = fbm2(vec2(tp.x * 20.0 + tp.z * 20.0, tp.y * 4.0));
    albedo *= 0.90 + brush * 0.18;
    N = applyBump(N, vWorldPos, brush, uIsProp > 0.5 ? 0.03 : 0.08);
    rough = 0.18;
    metal = 0.88;
  } else if (mat == 7) {
    // Stylized Cast-Iron / Satin Hero Prop Finish (silky smooth, zero sparkle aliasing!)
    float pit = triFbm(tp, N, 5.5);
    albedo *= 0.92 + pit * 0.14;
    N = applyBump(N, vWorldPos, pit, 0.03);
    rough = 0.24;
    metal = 0.22;
  } else if (mat == 8) {
    // Lush Open Meadow Grass, Clover, Pine Needles & Drifting Cloud Shadows!
    float blades = fbm2(tp.xz * 7.5 + tp.y * 4.0);
    float fine = vnoise2(tp.xz * 28.0);
    float cloudShad = smoothstep(0.35, 0.72, fbm2(vWorldPos.xz * 0.16 + vec2(uTime * 0.06, 0.0)));
    float flower = smoothstep(0.93, 0.98, hash21(floor(vWorldPos.xz * 6.5)));
    albedo *= (0.76 + blades * 0.42 + fine * 0.12) * mix(0.76, 1.12, cloudShad);
    if (vWorldPos.y < -0.5) albedo = mix(albedo, vec3(0.95, 0.84, 0.28), flower * 0.35);
    N = applyBump(N, vWorldPos, blades * 0.6 + fine * 0.4, 0.32);
    rough = 0.86;
  } else if (mat == 9) {
    // Stratified Red-Ochre Canyon Sandstone Cliffs (Grand Canyon / Monument Valley bands!)
    float warp = triFbm(tp, N, 0.75) * 1.4;
    float bands = sin(vWorldPos.y * 5.8 + warp * 2.8) * 0.5 + 0.5;
    float micro = triFbm(tp, N, 4.2);
    vec3 terracotta = albedo * vec3(1.15, 0.85, 0.72);
    vec3 ochre      = albedo * vec3(1.32, 1.18, 0.86);
    vec3 ironBand   = albedo * vec3(0.62, 0.44, 0.40);
    vec3 rockCol = mix(terracotta, ochre, smoothstep(0.25, 0.80, bands));
    rockCol = mix(rockCol, ironBand, smoothstep(0.84, 0.98, sin(vWorldPos.y * 12.0 + warp * 4.0) * 0.5 + 0.5));
    albedo = rockCol * (0.82 + micro * 0.34);
    N = applyBump(N, vWorldPos, bands * 0.55 + micro * 0.45, 0.40);
    rough = 0.84;
  }

  float shininess = mix(118.0, 12.0, rough);

  // ---- PER-WORLD CINEMATIC LIGHTING SETUP ----
  vec3 keyPos, keyCol, fillPos, fillCol, ambSky, ambGround, fogCol;
  float fogDens = 0.048;
  bool isOutdoor = (uRoomId == 3 || uRoomId == 4);
  if (uRoomId == 0) {
    // Small Foley Studio
    keyPos = vec3(0.2, 2.4, 0.2);     keyCol = vec3(1.65, 1.28, 0.90);
    fillPos = vec3(-3.8, 0.7, -1.6);  fillCol = vec3(0.22, 0.58, 0.95);
    ambSky = vec3(0.11, 0.08, 0.11);  ambGround = vec3(0.04, 0.025, 0.03);
    fogCol = vec3(0.025, 0.02, 0.04); fogDens = 0.046;
  } else if (uRoomId == 1) {
    // Grand Concert Hall
    keyPos = vec3(2.4, 3.8, -1.4);    keyCol = vec3(1.75, 1.32, 0.78);
    fillPos = vec3(-3.8, 2.2, -5.8);  fillCol = vec3(0.38, 0.56, 1.15);
    ambSky = vec3(0.10, 0.11, 0.20);  ambGround = vec3(0.035, 0.035, 0.06);
    fogCol = vec3(0.028, 0.032, 0.075); fogDens = 0.052;
  } else if (uRoomId == 2) {
    // Bioluminescent Stone Cave
    keyPos = vec3(0.4, 2.6, 1.6);     keyCol = vec3(0.62, 0.84, 1.25);
    fillPos = vec3(0.0, -0.5, -5.8);  fillCol = vec3(0.16, 1.15, 1.25);
    ambSky = vec3(0.045, 0.075, 0.15); ambGround = vec3(0.015, 0.045, 0.075);
    fogCol = vec3(0.012, 0.022, 0.055); fogDens = 0.074;
  } else if (uRoomId == 3) {
    // Open Alpine Meadow (Directional Golden-Hour Sun + Crisp Sky Bounce!)
    keyPos = vec3(12.0, 14.0, -8.0);  keyCol = vec3(2.15, 1.76, 1.18);
    fillPos = vec3(-10.0, 6.0, 6.0);  fillCol = vec3(0.45, 0.72, 1.12);
    ambSky = vec3(0.24, 0.36, 0.54);  ambGround = vec3(0.10, 0.14, 0.06);
    fogCol = vec3(0.62, 0.66, 0.70);  fogDens = 0.034;
  } else {
    // Red Sandstone Canyon (Dramatic Desert Sunset Sun + Warm Canyon Wall Bounce!)
    keyPos = vec3(8.0, 8.5, -14.0);   keyCol = vec3(2.35, 1.22, 0.55);
    fillPos = vec3(-8.0, 4.5, 4.0);   fillCol = vec3(0.55, 0.36, 0.68);
    ambSky = vec3(0.22, 0.14, 0.24);  ambGround = vec3(0.20, 0.08, 0.04);
    fogCol = vec3(0.58, 0.28, 0.18);  fogDens = 0.038;
  }

  float cornerAO = 1.0;
  if (uIsProp < 0.5 && !isOutdoor) {
    float floorNear = smoothstep(-1.66, -1.10, vWorldPos.y);
    float wallEdge = 1.0 - 0.28 * smoothstep(2.8, 4.8, abs(vWorldPos.x));
    cornerAO = mix(0.68, 1.0, floorNear) * wallEdge;
  }

  float hemi = N.y * 0.5 + 0.5;
  vec3 col = albedo * mix(ambGround, ambSky, hemi) * cornerAO;

  // Key Light (directional sun outdoors, local point light indoors!)
  vec3 Lk = isOutdoor ? normalize(keyPos) : (keyPos - vWorldPos);
  float dk = isOutdoor ? 1.0 : length(Lk);
  if (!isOutdoor) Lk /= max(dk, 0.001);
  float attK = isOutdoor ? 0.82 : (1.0 / (1.0 + 0.045 * dk * dk));
  float diffK = max(dot(N, Lk), 0.0);
  vec3 Hk = normalize(Lk + V);
  float specK = pow(max(dot(N, Hk), 0.0), shininess) * (0.30 + metal * 1.15);
  col += (albedo * diffK * (1.0 - metal * 0.65) + mix(vec3(1.0), albedo, metal) * specK) * keyCol * attK;

  // Fill Light
  vec3 Lf = isOutdoor ? normalize(fillPos) : (fillPos - vWorldPos);
  float df = isOutdoor ? 1.0 : length(Lf);
  if (!isOutdoor) Lf /= max(df, 0.001);
  float attF = isOutdoor ? 0.42 : (1.0 / (1.0 + 0.055 * df * df));
  float diffF = max(dot(N, Lf), 0.0);
  vec3 Hf = normalize(Lf + V);
  float specF = pow(max(dot(N, Hf), 0.0), shininess * 0.7) * (0.22 + metal * 0.8);
  col += (albedo * diffF + mix(vec3(1.0), albedo, metal) * specF) * fillCol * attF * 0.72;

  // Dynamic Hero Prop Energy Light + Floor Reflection + Live 3D Acoustic Wavefronts!
  if (uIsProp < 0.5) {
    vec3 Lp = uPropPos - vWorldPos;
    float dp = length(Lp);
    Lp /= max(dp, 0.001);
    float propGlow = (isOutdoor ? 0.18 : 0.28) + uPulse * 2.1 + uCharge * 1.5;
    float attP = propGlow / (1.0 + 0.20 * dp * dp);
    float diffP = max(dot(N, Lp), 0.0);
    vec3 Hp = normalize(Lp + V);
    float specP = pow(max(dot(N, Hp), 0.0), shininess) * (mat == 3 ? 1.9 : 0.40);
    col += (albedo * diffP + specP) * uAccent * attP;

    // Soft contact shadow under hero prop
    if (vWorldPos.y < -1.15 && N.y > 0.5) {
      float sd = length(vWorldPos.xz - uPropPos.xz);
      float hAbove = max(0.25, uPropPos.y - vWorldPos.y);
      float shad = smoothstep(0.28 * hAbove, 1.05 * hAbove, sd);
      col *= mix(0.30, 1.0, shad);
    }

    // Reflective water / marble Fresnel reflection
    if (mat == 3) {
      float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      vec3 reflTint = (uRoomId == 2) ? vec3(0.08, 0.48, 0.65) : ((uRoomId == 4) ? vec3(0.95, 0.50, 0.22) : vec3(0.65, 0.52, 0.36));
      col += reflTint * fres * 0.42;
      float refD = length(vWorldPos.xz - uPropPos.xz);
      col += uAccent * exp(-refD * refD * 0.85) * (0.14 + uPulse * 0.52 + uCharge * 0.34);
    }

    // ---- LIVE 3D SPHERICAL ACOUSTIC SHOCKWAVES ACROSS ALL 5 WORLDS! ----
    if (uWaveAge >= 0.0) {
      float maxLife = (uRoomId == 2 || uRoomId == 4) ? 2.45 : ((uRoomId == 1) ? 1.65 : ((uRoomId == 3) ? 1.15 : 0.65));
      float speed   = (uRoomId == 4) ? 8.2 : ((uRoomId == 3) ? 10.5 : ((uRoomId == 2) ? 6.2 : ((uRoomId == 1) ? 7.8 : 9.2)));
      int numWaves  = (uRoomId == 4) ? 4 : ((uRoomId == 2) ? 3 : ((uRoomId == 1) ? 2 : 1));
      float gap     = (uRoomId == 4) ? 0.24 : ((uRoomId == 2) ? 0.28 : 0.18);
      float distToSrc = length(vWorldPos - uPropPos);
      float waveGlow = 0.0;
      for (int k = 0; k < 4; k++) {
        if (k >= numWaves) break;
        float t = uWaveAge - float(k) * gap;
        if (t > 0.0 && t < maxLife) {
          float rad = t * speed;
          float width = 0.48 + float(k) * 0.22;
          float band = smoothstep(width, 0.0, abs(distToSrc - rad));
          float fade = pow(1.0 - t / maxLife, 1.3) / (1.0 + float(k) * 0.45);
          waveGlow += band * fade;
        }
      }
      col += uAccent * waveGlow * (0.95 + uWaveEnergy * 0.68);
    }
  } else {
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    col += mix(uAccent, vec3(1.0), 0.32) * fres * (0.55 + uPulse * 0.85 + uCharge * 0.95);
    col += uAccent * (uPulse * 0.30 + uCharge * uCharge * 0.46);
  }

  // Emissive architectural & prop elements
  if (mat == 5) {
    float flicker = (uIsProp > 0.5) ? (1.0 + 0.35 * sin(uTime * 38.0) + uCharge * 1.1) : 1.0;
    col = albedo * (2.2 * flicker) + albedo * uPulse * 0.45;
  } else if (mat == 6) {
    float breathe = 0.92 + 0.14 * sin(uTime * 3.0 + vWorldPos.x * 1.4);
    col = albedo * (2.0 * breathe + uPulse * 1.2 + uCharge * 0.9);
  }

  // Atmospheric depth fog (warm sunset haze in Canyon, crisp alpine mist in Meadow, deep dark indoors)
  float camDist = length(uCamPos - vWorldPos);
  float fogStart = isOutdoor ? 5.5 : 2.8;
  float fog = 1.0 - exp(-max(0.0, camDist - fogStart) * fogDens);
  col = mix(col, fogCol, clamp(fog, 0.0, isOutdoor ? 0.65 : 0.72));

  // Filmic ACES tone mapping + sRGB gamma
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`;

function mat4Identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

function mat4TRS(tx, ty, tz, rx, ry, rz, sx, sy, sz) {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);
  const m00 = (cy * cz + syr * sxr * szr) * sx;
  const m01 = (cx * szr) * sx;
  const m02 = (-syr * cz + cy * sxr * szr) * sx;
  const m10 = (-cy * szr + syr * sxr * cz) * sy;
  const m11 = (cx * cz) * sy;
  const m12 = (syr * szr + cy * sxr * cz) * sy;
  const m20 = (syr * cx) * sz;
  const m21 = (-sxr) * sz;
  const m22 = (cy * cx) * sz;
  return new Float32Array([m00, m01, m02, 0, m10, m11, m12, 0, m20, m21, m22, 0, tx, ty, tz, 1]);
}

function mat3NormalFromMat4(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const det = a00 * b01 + a01 * b11 + a02 * b21 || 1;
  const inv = 1.0 / det;
  return new Float32Array([
    b01 * inv, (-a22 * a01 + a02 * a21) * inv, (a12 * a01 - a02 * a11) * inv,
    b11 * inv, (a22 * a00 - a02 * a20) * inv, (-a12 * a00 + a02 * a10) * inv,
    b21 * inv, (-a21 * a00 + a01 * a20) * inv, (a11 * a00 - a01 * a10) * inv,
  ]);
}

function uploadMesh(gl, data) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.normals, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.colors, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, 0, 0);

  const matBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, matBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.mats, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 0, 0);

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, count: data.ic };
}

const ROOM_MAP = {
  synth_small_room: { key: "room_studio", id: 0 },
  synth_hall:       { key: "room_hall",   id: 1 },
  synth_cave:       { key: "room_cave",   id: 2 },
  synth_open_field: { key: "room_meadow", id: 3 },
  synth_canyon:     { key: "room_canyon", id: 4 },
};

export async function createFoleyRenderer3D(gl) {
  const prog = linkProgram(gl, VS_SRC, FS_SRC);
  const skyProg = linkProgram(gl, FULL_VS, SKY_FS);
  const skyVao = gl.createVertexArray();

  const u = {};
  for (const name of [
    "uProj", "uView", "uModel", "uNormalMat", "uCamPos", "uPropPos", "uAccent",
    "uTime", "uPulse", "uCharge", "uWaveAge", "uWaveEnergy", "uRoomId", "uIsProp", "uRetroMode",
  ]) u[name] = gl.getUniformLocation(prog, name);

  const su = {};
  for (const name of ["uRoomId", "uTime", "uPulse", "uRetroMode", "uAccent"]) {
    su[name] = gl.getUniformLocation(skyProg, name);
  }

  const rawMeshes = await loadFoleyMeshes();
  const gpuMeshes = {};
  for (const [k, v] of Object.entries(rawMeshes)) gpuMeshes[k] = uploadMesh(gl, v);

  const roomIdentity = mat4Identity();
  const roomNormalId = new Float32Array([1,0,0, 0,1,0, 0,0,1]);

  function projectWorldToScreen(worldPos, proj, view, cssW, cssH) {
    const x = worldPos[0], y = worldPos[1], z = worldPos[2];
    const vx = view[0]*x + view[4]*y + view[8]*z + view[12];
    const vy = view[1]*x + view[5]*y + view[9]*z + view[13];
    const vz = view[2]*x + view[6]*y + view[10]*z + view[14];
    const vw = view[3]*x + view[7]*y + view[11]*z + view[15];
    const cx = proj[0]*vx + proj[4]*vy + proj[8]*vz + proj[12]*vw;
    const cy = proj[1]*vx + proj[5]*vy + proj[9]*vz + proj[13]*vw;
    const cw = proj[3]*vx + proj[7]*vy + proj[11]*vz + proj[15]*vw || 1;
    return { x: (cx / cw * 0.5 + 0.5) * cssW, y: (0.5 - cy / cw * 0.5) * cssH };
  }

  function drawScenePass(w, h, opts, frustumShiftX, isRetro) {
    const aspect = Math.max(0.3, w / Math.max(1, h));
    const fov = (aspect < 0.72) ? (56 * Math.PI / 180) : (46 * Math.PI / 180);
    const proj = makePerspective(fov, aspect, 0.15, 42.0);
    proj[8] = frustumShiftX;

    const rmInfo = ROOM_MAP[opts.irId] || ROOM_MAP.synth_small_room;
    const roomId = rmInfo.id;
    const accent = isRetro ? [0.98, 0.75, 0.14] : hexToRgb01(opts.accentHex || "#fb7185");
    const pulse = isRetro ? opts.retroPulse : opts.layersPulse;

    // 0. Draw Procedural Atmospheric Sky Dome for outdoor terrains (Open Meadow & Red Canyon) or retro CRT!
    if (roomId >= 3 || isRetro) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.useProgram(skyProg);
      gl.uniform1i(su.uRoomId, roomId);
      gl.uniform1f(su.uTime, opts.time);
      gl.uniform1f(su.uPulse, pulse);
      gl.uniform1f(su.uRetroMode, isRetro ? 1.0 : 0.0);
      gl.uniform3f(su.uAccent, accent[0], accent[1], accent[2]);
      gl.bindVertexArray(skyVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
    }

    const camZ = roomId === 0 ? 4.75 : (roomId >= 3 ? 5.6 : 5.3);
    const camX = Math.sin(opts.time * 0.35) * 0.14 + (opts.camYaw || 0) * 1.5;
    const camY = (roomId >= 3 ? 0.96 : 0.72) + Math.cos(opts.time * 0.28) * 0.06 + (opts.camPitch || 0) * 0.9;
    const eye = [camX, camY, camZ];
    const target = [0, roomId >= 3 ? 0.28 : 0.04, -2.0];
    const view = makeLookAt(eye, target, [0, 1, 0]);

    const px = isRetro ? 0 : (opts.pan || 0) * 2.15;
    const pz = isRetro ? -0.45 : (0.35 - (opts.distance ?? 0.18) * 3.15);
    const hover = Math.sin(opts.time * 2.3) * 0.07;
    const charge = isRetro ? 0 : (opts.charge || 0);
    const shake = ((opts.catId === "explosion" || opts.catId === "hit" || opts.catId === "thunder") ? pulse * pulse * 0.16 : pulse * 0.05) + charge * charge * 0.09;
    const shX = Math.sin(opts.time * 72) * shake;
    const shY = Math.cos(opts.time * 84) * shake;
    const elev = opts.splitOn ? 0.18 : (aspect < 0.72 ? 0.62 : 0.48);
    let extraY = 0;
    if (opts.catId === "jump") extraY = Math.sin(pulse * Math.PI) * 0.65;
    else if (opts.catId === "footstep") extraY = -Math.sin(pulse * Math.PI) * 0.42;
    else if (opts.catId === "chest") extraY = Math.sin(pulse * Math.PI) * 0.24;
    const baseY = (opts.catId === "ui_blip" ? elev - 0.18 : elev) + hover + extraY;
    const py = baseY + shY;

    let rx = 0, ry = Math.sin(opts.time * 0.85) * 0.24, rz = 0;
    let sx = 1, sy = 1, sz = 1;
    const bounce = Math.sin(pulse * Math.PI * 2.5) * pulse;
    sx *= (1 + bounce * 0.20) * (1 + charge * 0.15);
    sy *= (1 - bounce * 0.16) * (1 - charge * 0.18);
    sz *= (1 + bounce * 0.18) * (1 + charge * 0.15);

    if (opts.catId === "pickup") ry = opts.time * 1.35 + pulse * 3.2;
    else if (opts.catId === "powerup") { ry = opts.time * 1.1 + pulse * 2.6; rx = Math.sin(opts.time * 1.4) * 0.22; }
    else if (opts.catId === "hit") { rz = Math.sin(pulse * Math.PI * 3.0) * pulse * 0.42 + Math.sin(opts.time * 1.1) * 0.04; rx = Math.cos(pulse * Math.PI * 2.0) * pulse * 0.22; }
    else if (opts.catId === "laser") { ry = -0.35; rz = pulse * 0.26; }
    else if (opts.catId === "whoosh") { rz = -0.55 + Math.sin(pulse * Math.PI) * 1.85; ry = 0.25 + pulse * 0.5; }
    else if (opts.catId === "ui_blip") { ry = 0.28; rx = 0.22; }
    else if (opts.catId === "explosion") { ry = -0.25 + Math.sin(opts.time * 0.9) * 0.22; rz = Math.sin(opts.time * 2.0) * 0.05; }
    else if (opts.catId === "thunder") { ry = Math.sin(opts.time * 0.7) * 0.18; rz = Math.sin(pulse * Math.PI * 4.0) * pulse * 0.16; }
    else if (opts.catId === "footstep") { ry = 0.55; rx = -0.24 + Math.sin(pulse * Math.PI) * 0.36; }
    else if (opts.catId === "portal") { ry = Math.sin(opts.time * 0.65) * 0.28 + pulse * 0.35; }
    else if (opts.catId === "chest") { ry = -0.32 + Math.sin(opts.time * 0.7) * 0.18; rx = -pulse * 0.22; }

    const propScale = opts.splitOn ? 0.88 : ((aspect < 0.72) ? 0.68 : 0.78);
    const propModel = mat4TRS(px + shX, py, pz, rx, ry, rz, sx * propScale, sy * propScale, sz * propScale);
    const propNorm = mat3NormalFromMat4(propModel);

    gl.useProgram(prog);
    gl.uniformMatrix4fv(u.uProj, false, proj);
    gl.uniformMatrix4fv(u.uView, false, view);
    gl.uniform3f(u.uCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uPropPos, px + shX, py, pz);
    gl.uniform3f(u.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(u.uTime, opts.time);
    gl.uniform1f(u.uPulse, pulse);
    gl.uniform1f(u.uCharge, charge);
    gl.uniform1f(u.uWaveAge, isRetro ? opts.retroWaveAge : opts.layersWaveAge);
    gl.uniform1f(u.uWaveEnergy, opts.waveEnergy ?? 0.45);
    gl.uniform1i(u.uRoomId, roomId);
    gl.uniform1f(u.uRetroMode, isRetro ? 1.0 : 0.0);

    // 1. Sculpted 3D Acoustic World / Outdoor Terrain
    const rm = gpuMeshes[rmInfo.key] || gpuMeshes.room_studio;
    gl.uniform1f(u.uIsProp, 0.0);
    gl.uniformMatrix4fv(u.uModel, false, roomIdentity);
    gl.uniformMatrix3fv(u.uNormalMat, false, roomNormalId);
    gl.bindVertexArray(rm.vao);
    gl.drawElements(gl.TRIANGLES, rm.count, gl.UNSIGNED_SHORT, 0);

    // 2. Sculpted 3D Hero Prop
    const pm = gpuMeshes[`prop_${opts.catId}`] || gpuMeshes.prop_explosion;
    gl.uniform1f(u.uIsProp, 1.0);
    gl.uniformMatrix4fv(u.uModel, false, propModel);
    gl.uniformMatrix3fv(u.uNormalMat, false, propNorm);
    gl.bindVertexArray(pm.vao);
    gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);

    gl.bindVertexArray(null);
    return projectWorldToScreen([px + shX, py, pz], proj, view, opts.cssW, opts.cssH);
  }

  return {
    render(w, h, opts) {
      gl.viewport(0, 0, w, h);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);

      if (opts.splitOn) {
        const splitPx = clamp(Math.round(w * opts.splitPos), 2, w - 2);
        const stageLeftPx = Math.round((opts.stageX0 / Math.max(1, opts.cssW)) * w);
        const leftMidNdc = ((stageLeftPx + (splitPx - stageLeftPx) * 0.5) / w) * 2.0 - 1.0;
        const rightMidNdc = ((splitPx + (w - splitPx) * 0.5) / w) * 2.0 - 1.0;

        gl.enable(gl.SCISSOR_TEST);

        gl.scissor(0, 0, splitPx, h);
        gl.clearColor(0.04, 0.045, 0.09, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const leftScreen = drawScenePass(w, h, opts, -leftMidNdc, true);

        gl.scissor(splitPx, 0, w - splitPx, h);
        gl.clearColor(0.05, 0.06, 0.11, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const rightScreen = drawScenePass(w, h, opts, -rightMidNdc, false);

        gl.disable(gl.SCISSOR_TEST);
        return { leftScreen, rightScreen };
      }

      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0.04, 0.045, 0.09, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const centerNdcX = (((opts.stageX0 + opts.stageW * 0.5) / Math.max(1, opts.cssW)) * 2.0 - 1.0);
      const screenPos = drawScenePass(w, h, opts, -centerNdcX, opts.mode === "retro");
      return { screenPos };
    },
  };
}
