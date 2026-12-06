// FX Lab #37 (sfxgen v14) — AAA WebGL2 3D Renderer leveraging FX Lab's signature graphics pipeline:
//  - 1024x1024 9-tap PCF Soft Shadow Map pass (real sunlight & key-light shadows for trees, arches, buildings & props)
//  - RGBA16F Linear HDR Scene FBO + 2-Pass Separable Gaussian Bloom + ACES Filmic Composite & Vignette
//  - Procedural Atmospheric Sky Domes (Golden-Hour Forest Glade clouds, Desert Sunset Canyon, Rainy Neon City skyline)
//  - Volumetric God-Ray Sunbeams & Fireflies (Glade), Falling Neon Rain & Wet Asphalt Puddles (City)
//  - Triplanar Procedural PBR Surface Textures & clamped dFdx/dFdy Bump Normals across all 6 Blender 3D worlds
//  - Scissor-split 8-Bit Bayer-dithered wireframe 3D world vs full HDR PBR 3D world

import { linkProgram, FULL_VS, makeLookAt, makePerspective, hexToRgb01, clamp } from "../../src/gl-utils.js";
import { loadFoleyMeshes } from "./foley-meshes.js?v=14";

// ---- 0. Minimal Shadow Map Depth Pass ----
const SHADOW_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main() {
  gl_Position = uLightVP * uModel * vec4(aPos, 1.0);
}
`;
const SHADOW_FS = `#version 300 es
precision highp float;
void main() {}
`;

// ---- 1. Linear HDR Atmospheric Sky Dome Shader (Glade / Canyon / Rainy Neon City!) ----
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
  for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = p * 2.04 + vec2(13.1, 7.7); a *= 0.5; }
  return v;
}

void main() {
  float h = clamp(vUv.y, 0.0, 1.0);
  if (uRetroMode > 0.5) {
    vec3 col = mix(vec3(0.015, 0.012, 0.03), vec3(0.004, 0.006, 0.018), h);
    fragColor = vec4(col, 1.0);
    return;
  }

  if (uRoomId == 3) {
    // Sunlit Forest Glade (Polana): linear HDR sky + glowing golden sun disc + soft sunlit clouds!
    vec3 zenith  = vec3(0.04, 0.19, 0.56);
    vec3 midSky  = vec3(0.22, 0.54, 0.85);
    vec3 horizon = vec3(1.15, 0.78, 0.40);
    vec3 col = mix(horizon, midSky, smoothstep(0.14, 0.55, h));
    col = mix(col, zenith, smoothstep(0.50, 0.96, h));

    vec2 sunPos = vec2(0.76, 0.76);
    float dSun = length((vUv - sunPos) * vec2(1.6, 1.0));
    col += vec3(1.4, 1.0, 0.52) * exp(-dSun * 4.2) * 0.75;
    col += vec3(3.4, 2.8, 1.9) * smoothstep(0.060, 0.020, dSun); // HDR sun disc -> blooms!

    vec2 cuv = vec2(vUv.x * 3.6 + uTime * 0.014, vUv.y * 5.0);
    float cl = fbm(cuv);
    float mask = smoothstep(0.42, 0.76, cl) * smoothstep(0.28, 0.55, h) * smoothstep(0.98, 0.65, h);
    vec3 cloudCol = mix(vec3(0.85, 0.72, 0.60), vec3(1.35, 1.25, 1.12), smoothstep(0.48, 0.75, cl));
    col = mix(col, cloudCol, mask * 0.72);
    fragColor = vec4(col + uAccent * uPulse * 0.05, 1.0);
    return;
  }

  if (uRoomId == 4) {
    // Red Canyon: dramatic Monument Valley desert sunset (linear HDR molten sun -> blooms!)
    vec3 zenith  = vec3(0.025, 0.018, 0.08);
    vec3 midSky  = vec3(0.32, 0.075, 0.16);
    vec3 horizon = vec3(1.25, 0.36, 0.09);
    vec3 col = mix(horizon, midSky, smoothstep(0.18, 0.56, h));
    col = mix(col, zenith, smoothstep(0.54, 0.96, h));

    vec2 sunPos = vec2(0.64, 0.53);
    float dSun = length((vUv - sunPos) * vec2(1.5, 1.0));
    col += vec3(1.5, 0.58, 0.16) * exp(-dSun * 3.5) * 0.85;
    col += vec3(3.6, 2.4, 1.1) * smoothstep(0.068, 0.022, dSun);

    vec2 cuv = vec2(vUv.x * 2.5 + uTime * 0.012, vUv.y * 8.2);
    float cl = fbm(cuv);
    float mask = smoothstep(0.46, 0.78, cl) * smoothstep(0.32, 0.60, h) * smoothstep(0.96, 0.65, h);
    vec3 cloudCol = mix(vec3(0.95, 0.25, 0.12), vec3(1.45, 0.74, 0.30), smoothstep(0.50, 0.78, cl));
    col = mix(col, cloudCol, mask * 0.68);
    fragColor = vec4(col + uAccent * uPulse * 0.06, 1.0);
    return;
  }

  if (uRoomId == 5) {
    // Rainy Neon City Night Sky: deep cyberpunk midnight + glowing magenta/cyan urban haze!
    vec3 zenith  = vec3(0.008, 0.012, 0.036);
    vec3 midSky  = vec3(0.045, 0.025, 0.095);
    vec3 horizon = vec3(0.18, 0.06, 0.20);
    vec3 col = mix(horizon, midSky, smoothstep(0.18, 0.54, h));
    col = mix(col, zenith, smoothstep(0.50, 0.95, h));

    // Urban neon cloud underglow (magenta left, cyan right — Vice City vibe!)
    vec2 cuv = vec2(vUv.x * 3.0 + uTime * 0.02, vUv.y * 5.5);
    float cl = fbm(cuv);
    float mask = smoothstep(0.40, 0.78, cl) * smoothstep(0.24, 0.60, h);
    vec3 neonGlow = mix(vec3(0.42, 0.06, 0.26), vec3(0.05, 0.26, 0.42), smoothstep(0.25, 0.85, vUv.x));
    col += neonGlow * mask * 0.65;
    fragColor = vec4(col + uAccent * uPulse * 0.06, 1.0);
    return;
  }

  fragColor = vec4(0.008, 0.010, 0.022, 1.0);
}
`;

// ---- 2. Main Linear HDR 3D PBR + PCF Soft Shadows + Triplanar Textured Shader ----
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
uniform mat4 uLightVP;
uniform float uRetroMode;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;
out vec4 vLightPos;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  vNorm = normalize(uNormalMat * aNorm);
  vCol = aCol;
  vMat = aMat;
  vLightPos = uLightVP * wp;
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
in vec4 vLightPos;

uniform sampler2D uShadowMap;
uniform vec3 uCamPos;
uniform vec3 uPropPos;
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;
uniform float uWaveEnergy;
uniform int uRoomId;        // 0=studio, 1=hall, 2=cave, 3=glade, 4=canyon, 5=city
uniform float uIsProp;
uniform float uRetroMode;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm2(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * vnoise2(p); p = p * 2.07 + vec2(9.2, 4.1); a *= 0.5; }
  return v;
}
float triFbm(vec3 p, vec3 n, float scale) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(w.x + w.y + w.z, 0.001);
  return fbm2(p.yz * scale) * w.x + fbm2(p.xz * scale) * w.y + fbm2(p.xy * scale) * w.z;
}

vec3 applyBump(vec3 N, vec3 wp, float h, float strength) {
  vec3 dpdx = dFdx(wp), dpdy = dFdy(wp);
  float dhdx = dFdx(h), dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, N), r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  if (abs(det) < 1e-5) return N;
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2) / max(abs(det), 1e-3);
  float gl = length(grad);
  if (gl > 1.1) grad *= 1.1 / gl;
  return normalize(N - grad * strength);
}

// 9-tap PCF Soft Shadow lookup from our 1024x1024 depth shadow map!
float sampleShadow(vec4 lp, vec3 N, vec3 L) {
  vec3 proj = lp.xyz / max(lp.w, 0.0001) * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.995) return 1.0;
  float bias = max(0.0022 * (1.0 - max(dot(N, L), 0.0)), 0.0009);
  vec2 texel = vec2(1.0 / 1024.0);
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float d = texture(uShadowMap, proj.xy + vec2(float(x), float(y)) * texel * 1.45).r;
      lit += (proj.z - bias <= d) ? 1.0 : 0.0;
    }
  }
  return mix(0.28, 1.0, lit / 9.0);
}

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  int mat = int(vMat + 0.5);
  vec3 albedo = pow(max(vCol, vec3(0.001)), vec3(2.2));

  // ---- 8-BIT RETRO MODE (output directly in linear space for composite!) ----
  if (uRetroMode > 0.5) {
    vec3 L = normalize(vec3(0.4, 0.9, 0.6));
    float ndl = max(dot(N, L), 0.0);
    float band = floor(ndl * 4.0 + bayer4(gl_FragCoord.xy * 0.5) * 0.6) / 4.0;
    vec3 retroCol;
    if (uIsProp > 0.5) {
      retroCol = mix(vec3(0.04, 0.03, 0.07), vec3(1.15, 0.66, 0.05), 0.25 + band * 0.75);
      if (mat == 5 || mat == 6) retroCol = vec3(1.8, 1.4, 0.22);
      retroCol += vec3(1.2, 0.85, 0.14) * (uPulse * 0.6 + uCharge * 0.35);
    } else {
      vec3 g = abs(fract(vWorldPos * 1.15 - 0.5) - 0.5) / max(fwidth(vWorldPos * 1.15), vec3(0.001));
      float line = 1.0 - min(min(g.x, g.y), g.z);
      float grid = smoothstep(0.0, 0.75, line);
      float distFade = exp(-length(vWorldPos - vec3(0.0, 0.0, -1.5)) * 0.11);
      retroCol = vec3(0.008, 0.010, 0.022) * (0.65 + band * 0.55);
      retroCol += vec3(1.05, 0.60, 0.06) * grid * 0.28 * distFade;
      if (mat == 5 || mat == 6) retroCol += vec3(1.2, 0.75, 0.10) * 0.45;
      if (uWaveAge >= 0.0 && uWaveAge < 0.75) {
        float r = uWaveAge * 8.5;
        float d = max(abs(vWorldPos.x - uPropPos.x), max(abs(vWorldPos.y - uPropPos.y), abs(vWorldPos.z - uPropPos.z)));
        float ring = smoothstep(0.45, 0.0, abs(d - r)) * (1.0 - uWaveAge / 0.75);
        retroCol += vec3(1.6, 1.05, 0.15) * ring * 0.85;
      }
    }
    float scan = 0.92 + 0.08 * sin(gl_FragCoord.y * 1.5);
    fragColor = vec4(retroCol * scan, 1.0);
    return;
  }

  // ---- TRIPLANAR PROCEDURAL PBR SURFACE TEXTURES + BUMP NORMALS ----
  vec3 tp = (uIsProp > 0.5) ? vLocalPos * 2.2 : vWorldPos;
  float rough = 0.74;
  float metal = 0.0;

  if (mat == 0) {
    if ((uRoomId == 1 || uRoomId == 5) && uIsProp < 0.5) {
      // Ashlar Stone Masonry (Hall) / Downtown Brick Facade (City)!
      vec2 uv = (abs(N.x) > 0.6) ? tp.zy : tp.xy;
      float scY = (uRoomId == 5) ? 4.2 : 2.4;
      float scX = (uRoomId == 5) ? 2.1 : 1.15;
      float row = floor(uv.y * scY);
      float bx = fract(uv.x * scX + mod(row, 2.0) * 0.5);
      float by = fract(uv.y * scY);
      float mortar = smoothstep(0.0, 0.05, min(min(bx, 1.0 - bx), min(by, 1.0 - by)));
      float blockTint = 0.88 + 0.22 * hash21(vec2(floor(uv.x * scX + mod(row, 2.0) * 0.5), row));
      float grain = fbm2(uv * 9.0);
      albedo *= blockTint * mix(0.55, 0.96 + grain * 0.18, mortar);
      N = applyBump(N, vWorldPos, mortar * 0.6 + grain * 0.4, 0.20);
      rough = mix(0.92, (uRoomId == 5 ? 0.52 : 0.64), mortar);
    } else if (uRoomId == 2 && uIsProp < 0.5) {
      float r1 = triFbm(tp, N, 1.8);
      float r2 = triFbm(tp * 2.4 + vec3(3.1), N, 2.2);
      float damp = smoothstep(-0.6, -1.65, vWorldPos.y);
      albedo *= (0.76 + r1 * 0.42) * mix(1.0, 0.78, damp);
      N = applyBump(N, vWorldPos, r1 * 0.65 + r2 * 0.35, 0.36);
      rough = mix(0.84, 0.28, damp);
    } else {
      float st = triFbm(tp, N, 3.2);
      albedo *= 0.84 + st * 0.30;
      N = applyBump(N, vWorldPos, st, uIsProp > 0.5 ? 0.04 : 0.22);
      rough = 0.78;
    }
  } else if (mat == 1) {
    float ring = sin((tp.x * 14.0 + tp.z * 8.0) + fbm2(tp.xz * 4.5 + tp.y * 2.0) * 5.2) * 0.5 + 0.5;
    float fiber = fbm2(vec2(tp.x * 3.5 + tp.z * 3.5, tp.y * 24.0));
    float seam = smoothstep(0.0, 0.04, abs(fract(tp.x * 1.8) - 0.5));
    albedo *= (0.84 + ring * 0.22 + fiber * 0.10) * mix(0.76, 1.0, seam);
    N = applyBump(N, vWorldPos, ring * 0.5 + fiber * 0.5, uIsProp > 0.5 ? 0.035 : 0.14);
    rough = mix(0.55, 0.34, ring);
  } else if (mat == 2) {
    float weave = sin(tp.x * 46.0) * sin(tp.z * 46.0 + tp.y * 46.0) * 0.5 + 0.5;
    float pore = triFbm(tp, N, 14.0);
    albedo *= 0.86 + weave * 0.12 + pore * 0.14;
    N = applyBump(N, vWorldPos, weave * 0.5 + pore * 0.5, uIsProp > 0.5 ? 0.04 : 0.16);
    rough = 0.94;
  } else if (mat == 3) {
    if (uRoomId == 1 && vWorldPos.y < -1.45) {
      vec2 tile = floor(vWorldPos.xz * 0.90), tf = fract(vWorldPos.xz * 0.90);
      float grout = smoothstep(0.0, 0.03, min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y)));
      float chk = mod(tile.x + tile.y, 2.0);
      float vein = fbm2(vWorldPos.xz * 2.8 + vec2(fbm2(vWorldPos.xz * 1.4) * 2.5));
      float veinLine = smoothstep(0.58, 0.72, vein);
      vec3 darkTile = albedo * 0.65 + vec3(0.06, 0.07, 0.10) * veinLine;
      vec3 lightTile = albedo * 1.65 + vec3(0.18, 0.16, 0.14) * (1.0 - veinLine * 0.5);
      albedo = mix(darkTile, lightTile, chk) * mix(0.45, 1.0, grout);
      N = applyBump(N, vWorldPos, grout * 0.8 + vein * 0.2, 0.09);
      rough = mix(0.55, 0.09, grout);
      metal = 0.24;
    } else if (uRoomId == 5 && vWorldPos.y < -1.45) {
      // Rain-slicked wet asphalt with glossy neon-reflecting puddles & raindrop ripples (FX Lab Neon vibe!)
      float puddle = smoothstep(0.36, 0.62, fbm2(vWorldPos.xz * 0.55 + vec2(1.7, 3.3)));
      float aspGrain = vnoise2(vWorldPos.xz * 32.0);
      // Animated raindrop ripple rings on wet puddles
      vec2 rCell = floor(vWorldPos.xz * 2.4);
      vec2 rUv = fract(vWorldPos.xz * 2.4) - 0.5;
      float rPhase = fract(uTime * 1.35 + hash21(rCell));
      float dropRip = sin(length(rUv) * 28.0 - rPhase * 12.0) * smoothstep(0.45, 0.0, length(rUv)) * (1.0 - rPhase) * puddle;
      albedo *= mix(0.82 + aspGrain * 0.26, 0.58, puddle);
      N = applyBump(N, vWorldPos, mix(aspGrain * 0.5, dropRip * 1.4, puddle), mix(0.14, 0.26, puddle));
      rough = mix(0.68, 0.05, puddle);
      metal = mix(0.05, 0.42, puddle);
    } else if ((uRoomId == 2 || uRoomId == 3 || uRoomId == 4) && vWorldPos.y < -1.35) {
      // Animated reflective water (Cave pool / Forest Glade brook / Canyon river)
      float dPool = length(vWorldPos.xz - uPropPos.xz);
      float flow = (uRoomId == 3 || uRoomId == 4) ? uTime * 1.5 : uTime * 0.45;
      float w1 = fbm2(vWorldPos.xz * 2.6 + vec2(0.0, flow));
      float w2 = fbm2(vWorldPos.xz * 5.4 - vec2(flow * 0.6, uTime * 0.8));
      float acRip = sin(dPool * 9.0 - uTime * 5.2) * exp(-dPool * 0.32) * (0.04 + uPulse * 0.20);
      N = applyBump(N, vWorldPos, w1 * 0.6 + w2 * 0.4 + acRip, 0.30);
      albedo *= 0.85 + w1 * 0.32;
      rough = 0.07;
      metal = 0.35;
    } else {
      rough = 0.12;
      metal = 0.28;
    }
  } else if (mat == 4) {
    float brush = fbm2(vec2(tp.x * 20.0 + tp.z * 20.0, tp.y * 4.0));
    albedo *= 0.90 + brush * 0.18;
    N = applyBump(N, vWorldPos, brush, uIsProp > 0.5 ? 0.03 : 0.08);
    rough = 0.18;
    metal = 0.88;
  } else if (mat == 7) {
    float pit = triFbm(tp, N, 5.5);
    albedo *= 0.92 + pit * 0.14;
    N = applyBump(N, vWorldPos, pit, 0.03);
    rough = 0.24;
    metal = 0.22;
  } else if (mat == 8) {
    // Lush Forest Glade grass, clover, golden wildflowers & drifting dappled cloud shadows!
    float blades = fbm2(tp.xz * 8.0 + tp.y * 4.0);
    float fine = vnoise2(tp.xz * 28.0);
    float cloudShad = smoothstep(0.32, 0.72, fbm2(vWorldPos.xz * 0.16 + vec2(uTime * 0.06, 0.0)));
    float flower = smoothstep(0.92, 0.98, hash21(floor(vWorldPos.xz * 6.5)));
    albedo *= (0.76 + blades * 0.42 + fine * 0.12) * mix(0.76, 1.14, cloudShad);
    if (vWorldPos.y < -0.7) albedo = mix(albedo, vec3(1.0, 0.84, 0.24), flower * 0.42);
    N = applyBump(N, vWorldPos, blades * 0.6 + fine * 0.4, 0.28);
    rough = 0.86;
  } else if (mat == 9) {
    float warp = triFbm(tp, N, 0.75) * 1.4;
    float bands = sin(vWorldPos.y * 5.8 + warp * 2.8) * 0.5 + 0.5;
    float micro = triFbm(tp, N, 4.2);
    vec3 terracotta = albedo * vec3(1.15, 0.85, 0.72);
    vec3 ochre      = albedo * vec3(1.32, 1.18, 0.86);
    vec3 ironBand   = albedo * vec3(0.62, 0.44, 0.40);
    vec3 rockCol = mix(terracotta, ochre, smoothstep(0.25, 0.80, bands));
    rockCol = mix(rockCol, ironBand, smoothstep(0.84, 0.98, sin(vWorldPos.y * 12.0 + warp * 4.0) * 0.5 + 0.5));
    albedo = rockCol * (0.82 + micro * 0.34);
    N = applyBump(N, vWorldPos, bands * 0.55 + micro * 0.45, 0.34);
    rough = 0.84;
  }

  float shininess = mix(128.0, 12.0, rough);

  // ---- PER-WORLD CINEMATIC HDR LIGHTING ----
  vec3 keyPos, keyCol, fillPos, fillCol, ambSky, ambGround, fogCol;
  float fogDens = 0.048;
  bool isOutdoor = (uRoomId >= 3);
  if (uRoomId == 0) {
    keyPos = vec3(0.4, 2.5, 0.6);     keyCol = vec3(1.75, 1.32, 0.92);
    fillPos = vec3(-3.8, 0.7, -1.6);  fillCol = vec3(0.24, 0.62, 1.05);
    ambSky = vec3(0.11, 0.08, 0.11);  ambGround = vec3(0.04, 0.025, 0.03);
    fogCol = vec3(0.020, 0.016, 0.035); fogDens = 0.046;
  } else if (uRoomId == 1) {
    keyPos = vec3(2.8, 4.2, -1.2);    keyCol = vec3(1.85, 1.38, 0.80);
    fillPos = vec3(-3.8, 2.2, -5.8);  fillCol = vec3(0.38, 0.58, 1.22);
    ambSky = vec3(0.10, 0.11, 0.20);  ambGround = vec3(0.035, 0.035, 0.06);
    fogCol = vec3(0.022, 0.028, 0.072); fogDens = 0.050;
  } else if (uRoomId == 2) {
    keyPos = vec3(0.6, 2.8, 1.8);     keyCol = vec3(0.66, 0.88, 1.32);
    fillPos = vec3(0.0, -0.5, -5.8);  fillCol = vec3(0.16, 1.22, 1.32);
    ambSky = vec3(0.045, 0.075, 0.15); ambGround = vec3(0.015, 0.045, 0.075);
    fogCol = vec3(0.010, 0.020, 0.050); fogDens = 0.072;
  } else if (uRoomId == 3) {
    // Golden-Hour Sunlit Forest Glade (Polana)
    keyPos = vec3(11.0, 12.5, -6.5);  keyCol = vec3(2.30, 1.82, 1.15);
    fillPos = vec3(-9.0, 5.5, 5.0);   fillCol = vec3(0.42, 0.72, 1.18);
    ambSky = vec3(0.24, 0.36, 0.56);  ambGround = vec3(0.10, 0.15, 0.06);
    fogCol = vec3(0.55, 0.64, 0.72);  fogDens = 0.032;
  } else if (uRoomId == 4) {
    // Monument Valley Sunset Red Canyon
    keyPos = vec3(8.5, 8.2, -12.0);   keyCol = vec3(2.45, 1.24, 0.52);
    fillPos = vec3(-8.0, 4.5, 4.0);   fillCol = vec3(0.52, 0.34, 0.72);
    ambSky = vec3(0.20, 0.12, 0.24);  ambGround = vec3(0.20, 0.08, 0.04);
    fogCol = vec3(0.56, 0.24, 0.15);  fogDens = 0.036;
  } else {
    // Rainy Neon City Avenue: hot magenta left neon bounce + electric cyan right neon bounce!
    keyPos = vec3(-4.5, 5.5, -2.0);   keyCol = vec3(1.75, 0.26, 0.92);
    fillPos = vec3(4.5, 4.2, -4.5);   fillCol = vec3(0.16, 1.28, 1.65);
    ambSky = vec3(0.06, 0.05, 0.13);  ambGround = vec3(0.04, 0.03, 0.08);
    fogCol = vec3(0.06, 0.03, 0.11);  fogDens = 0.045;
  }

  float cornerAO = 1.0;
  if (uIsProp < 0.5 && !isOutdoor) {
    float floorNear = smoothstep(-1.66, -1.10, vWorldPos.y);
    float wallEdge = 1.0 - 0.28 * smoothstep(2.8, 4.8, abs(vWorldPos.x));
    cornerAO = mix(0.68, 1.0, floorNear) * wallEdge;
  }

  float hemi = N.y * 0.5 + 0.5;
  vec3 col = albedo * mix(ambGround, ambSky, hemi) * cornerAO;

  // Key Light + Real 1024x1024 9-Tap PCF Soft Shadows!
  vec3 Lk = isOutdoor ? normalize(keyPos) : (keyPos - vWorldPos);
  float dk = isOutdoor ? 1.0 : length(Lk);
  if (!isOutdoor) Lk /= max(dk, 0.001);
  float attK = isOutdoor ? 0.86 : (1.0 / (1.0 + 0.042 * dk * dk));
  float shadow = sampleShadow(vLightPos, N, Lk);
  float diffK = max(dot(N, Lk), 0.0);
  vec3 Hk = normalize(Lk + V);
  float specK = pow(max(dot(N, Hk), 0.0), shininess) * (0.30 + metal * 1.2);
  col += (albedo * diffK * (1.0 - metal * 0.65) + mix(vec3(1.0), albedo, metal) * specK) * keyCol * attK * shadow;

  // Fill Light
  vec3 Lf = isOutdoor ? normalize(fillPos) : (fillPos - vWorldPos);
  float df = isOutdoor ? 1.0 : length(Lf);
  if (!isOutdoor) Lf /= max(df, 0.001);
  float attF = isOutdoor ? (uRoomId == 5 ? 0.78 : 0.42) : (1.0 / (1.0 + 0.055 * df * df));
  float diffF = max(dot(N, Lf), 0.0);
  vec3 Hf = normalize(Lf + V);
  float specF = pow(max(dot(N, Hf), 0.0), shininess * 0.7) * (0.24 + metal * 0.85);
  col += (albedo * diffF + mix(vec3(1.0), albedo, metal) * specF) * fillCol * attF * 0.76;

  // Glade campfire warm orange bounce light!
  if (uRoomId == 3 && uIsProp < 0.5) {
    vec3 Lfire = vec3(-2.2, -1.2, -2.6) - vWorldPos;
    float dfire = length(Lfire);
    float flick = 0.85 + 0.15 * sin(uTime * 15.0) * sin(uTime * 23.0);
    col += albedo * max(dot(N, normalize(Lfire)), 0.0) * vec3(1.8, 0.68, 0.14) * flick / (1.0 + 0.65 * dfire * dfire);
  }

  // Dynamic Hero Prop Energy Light + Reflections + 3D Spherical Acoustic Wall Shockwaves!
  if (uIsProp < 0.5) {
    vec3 Lp = uPropPos - vWorldPos;
    float dp = length(Lp);
    Lp /= max(dp, 0.001);
    float propGlow = (isOutdoor ? 0.22 : 0.30) + uPulse * 2.4 + uCharge * 1.65;
    float attP = propGlow / (1.0 + 0.20 * dp * dp);
    float diffP = max(dot(N, Lp), 0.0);
    vec3 Hp = normalize(Lp + V);
    float specP = pow(max(dot(N, Hp), 0.0), shininess) * (mat == 3 ? 2.2 : 0.42);
    col += (albedo * diffP + specP) * uAccent * attP;

    // Wet neon street / water / marble Fresnel reflection!
    if (mat == 3) {
      float fres = pow(1.0 - max(dot(N, V), 0.0), 2.8);
      vec3 reflTint = vec3(0.65, 0.52, 0.36);
      if (uRoomId == 2) reflTint = vec3(0.08, 0.52, 0.72);
      else if (uRoomId == 3) reflTint = vec3(0.42, 0.76, 1.0);
      else if (uRoomId == 4) reflTint = vec3(1.10, 0.52, 0.20);
      else if (uRoomId == 5) {
        // City wet neon puddle reflections mirroring magenta left & cyan right signs + warm streetlamps!
        float xNorm = clamp(vWorldPos.x * 0.22 + 0.5, 0.0, 1.0);
        vec3 neonSide = mix(vec3(1.8, 0.18, 0.95), vec3(0.12, 1.45, 1.85), xNorm);
        float zStreaks = 0.55 + 0.45 * sin(vWorldPos.z * 1.8 + 0.8);
        reflTint = neonSide * zStreaks + vec3(0.95, 0.62, 0.18) * 0.35;
      }
      col += reflTint * fres * (uRoomId == 5 ? 0.72 : 0.42);
      float refD = length(vWorldPos.xz - uPropPos.xz);
      col += uAccent * exp(-refD * refD * 0.85) * (0.16 + uPulse * 0.58 + uCharge * 0.38);
    }

    // ---- LIVE 3D SPHERICAL ACOUSTIC SHOCKWAVES SWEEPING ACROSS ALL 6 WORLDS! ----
    if (uWaveAge >= 0.0) {
      float maxLife = (uRoomId == 2 || uRoomId == 4) ? 2.45 : ((uRoomId == 1 || uRoomId == 5) ? 1.65 : ((uRoomId == 3) ? 1.15 : 0.65));
      float speed   = (uRoomId == 4) ? 8.2 : ((uRoomId == 3) ? 10.5 : ((uRoomId == 5) ? 8.8 : ((uRoomId == 2) ? 6.2 : ((uRoomId == 1) ? 7.8 : 9.2))));
      int numWaves  = (uRoomId == 4 || uRoomId == 5) ? 4 : ((uRoomId == 2) ? 3 : ((uRoomId == 1) ? 2 : 1));
      float gap     = (uRoomId == 5) ? 0.14 : ((uRoomId == 4) ? 0.24 : ((uRoomId == 2) ? 0.28 : 0.18));
      float distToSrc = length(vWorldPos - uPropPos);
      float waveGlow = 0.0;
      for (int k = 0; k < 4; k++) {
        if (k >= numWaves) break;
        float t = uWaveAge - float(k) * gap;
        if (t > 0.0 && t < maxLife) {
          float rad = t * speed;
          float width = 0.48 + float(k) * 0.20;
          float band = smoothstep(width, 0.0, abs(distToSrc - rad));
          float fade = pow(1.0 - t / maxLife, 1.3) / (1.0 + float(k) * 0.45);
          waveGlow += band * fade;
        }
      }
      // Radiance > 1.0 feeds straight into real HDR Bloom!
      col += uAccent * waveGlow * (1.25 + uWaveEnergy * 0.85);
    }
  } else {
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    col += mix(uAccent, vec3(1.0), 0.30) * fres * (0.58 + uPulse * 0.95 + uCharge * 1.10);
    col += uAccent * (uPulse * 0.34 + uCharge * uCharge * 0.56);
  }

  // HDR Emissive architectural & prop materials (radiance 2.4-3.8 triggers lush real HDR Bloom!)
  if (mat == 5) {
    float flicker = (uIsProp > 0.5) ? (1.0 + 0.35 * sin(uTime * 38.0) + uCharge * 1.2) : 1.0;
    col = albedo * (2.8 * flicker) + albedo * uPulse * 0.65;
  } else if (mat == 6) {
    float breathe = 0.92 + 0.15 * sin(uTime * 3.0 + vWorldPos.x * 1.4);
    col = albedo * (3.1 * breathe + uPulse * 1.6 + uCharge * 1.1);
  }

  // Atmospheric aerial perspective fog
  float camDist = length(uCamPos - vWorldPos);
  float fogStart = isOutdoor ? 5.2 : 2.8;
  float fog = 1.0 - exp(-max(0.0, camDist - fogStart) * fogDens);
  col = mix(col, fogCol, clamp(fog, 0.0, isOutdoor ? 0.62 : 0.72));

  // Output UNCLIPPED Linear HDR to RGBA16F Scene FBO!
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

// ---- 3. HDR Bloom Extract + Separable 9-Tap Gaussian Blur + ACES Filmic Composite ----
const BLOOM_EXTRACT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
out vec4 fragColor;
void main() {
  vec3 c = texture(uScene, vUv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = smoothstep(0.82, 1.65, luma);
  fragColor = vec4(c * soft, 1.0);
}
`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 fragColor;
void main() {
  const float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 sum = texture(uTex, vUv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i) * 1.75;
    sum += texture(uTex, vUv + off).rgb * w[i];
    sum += texture(uTex, vUv - off).rgb * w[i];
  }
  fragColor = vec4(sum, 1.0);
}
`;

const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform int uRoomId;
uniform float uTime;
uniform float uSplitOn;
uniform float uSplitPos;
uniform float uRetroMode;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

void main() {
  vec3 hdr = texture(uScene, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb;

  bool isRightSide = (uSplitOn < 0.5) ? (uRetroMode < 0.5) : (vUv.x >= uSplitPos);
  float bloomAmt = isRightSide ? ((uRoomId == 5) ? 0.58 : 0.42) : 0.18;
  vec3 col = hdr + bloom * bloomAmt;

  // FX Lab Volumetric Atmosphere Accents (God-Ray Sunbeams in Forest Glade + Falling Rain in Neon City!)
  if (isRightSide && uRoomId == 3) {
    // Diagonal golden-hour sunbeams piercing through the forest glade!
    vec2 sunUv = vec2(0.76, 0.78);
    vec2 d = vUv - sunUv;
    float ang = atan(d.y, d.x);
    float rays = pow(0.5 + 0.5 * sin(ang * 14.0 + uTime * 0.25), 3.0) * 0.55
               + pow(0.5 + 0.5 * sin(ang * 23.0 - uTime * 0.18), 4.0) * 0.45;
    float falloff = exp(-length(d * vec2(1.1, 1.0)) * 2.1) * smoothstep(0.05, 0.45, vUv.y);
    col += vec3(1.0, 0.84, 0.46) * rays * falloff * 0.22;

    // Drifting sunlit golden firefly / pollen motes across the glade
    vec2 cell = floor(vUv * vec2(22.0, 14.0));
    vec2 f = fract(vUv * vec2(22.0, 14.0));
    float h = hash21(cell);
    if (h > 0.76) {
      vec2 pos = vec2(0.5 + 0.3 * sin(uTime * 0.8 + h * 40.0), 0.5 + 0.3 * cos(uTime * 0.7 + h * 25.0));
      float glow = smoothstep(0.14, 0.0, length(f - pos)) * (0.5 + 0.5 * sin(uTime * 3.0 + h * 60.0));
      col += vec3(1.1, 0.92, 0.42) * glow * 0.42;
    }
  } else if (isRightSide && uRoomId == 5) {
    // Subtle angled rain streaks catching magenta/cyan neon glow in Neon City!
    vec2 ruv = vec2(vUv.x * 58.0 + vUv.y * 5.0, vUv.y * 12.0 + uTime * 5.6);
    float colId = floor(ruv.x);
    float rowId = floor(ruv.y + hash21(vec2(colId, 1.0)) * 7.0);
    float h = hash21(vec2(colId, rowId));
    if (h > 0.86) {
      vec2 rf = fract(ruv);
      float streak = smoothstep(0.10, 0.0, abs(rf.x - 0.5)) * smoothstep(0.0, 0.35, rf.y) * smoothstep(1.0, 0.4, rf.y);
      vec3 rCol = mix(vec3(0.95, 0.42, 0.82), vec3(0.42, 0.90, 1.0), vUv.x);
      col += rCol * streak * 0.26;
    }
  }

  // ACES Filmic Tone Mapping + subtle cinematic lens vignette + sRGB gamma
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  vec2 vigUv = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUv * vec2(0.42, 0.36), vigUv * vec2(0.42, 0.36));
  col *= clamp(vig, 0.72, 1.0);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`;

function mat4Identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}
function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}
function makeOrtho(l, r, b, t, n, f) {
  return new Float32Array([
    2 / (r - l), 0, 0, 0,
    0, 2 / (t - b), 0, 0,
    0, 0, -2 / (f - n), 0,
    -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1,
  ]);
}
function mat4TRS(tx, ty, tz, rx, ry, rz, sx, sy, sz) {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);
  return new Float32Array([
    (cy * cz + syr * sxr * szr) * sx, (cx * szr) * sx, (-syr * cz + cy * sxr * szr) * sx, 0,
    (-cy * szr + syr * sxr * cz) * sy, (cx * cz) * sy, (syr * szr + cy * sxr * cz) * sy, 0,
    (syr * cx) * sz, (-sxr) * sz, (cy * cx) * sz, 0,
    tx, ty, tz, 1,
  ]);
}
function mat3NormalFromMat4(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const inv = 1.0 / (a00 * b01 + a01 * b11 + a02 * b21 || 1);
  return new Float32Array([
    b01 * inv, (-a22 * a01 + a02 * a21) * inv, (a12 * a01 - a02 * a11) * inv,
    b11 * inv, (a22 * a00 - a02 * a20) * inv, (-a12 * a00 + a02 * a10) * inv,
    b21 * inv, (-a21 * a00 + a01 * a20) * inv, (a11 * a00 - a01 * a10) * inv,
  ]);
}

function makeColorFbo(gl, w, h, useFloat, withDepth) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, useFloat ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  let rbo = null;
  if (withDepth) {
    rbo = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rbo);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rbo);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, rbo, w, h };
}

function makeShadowFbo(gl, size) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, size };
}

function uploadMesh(gl, data) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const addBuf = (arr, loc, sz, type, norm) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, sz, type, norm, 0, 0);
  };
  addBuf(data.positions, 0, 3, gl.FLOAT, false);
  addBuf(data.normals,   1, 3, gl.FLOAT, false);
  addBuf(data.colors,    2, 3, gl.UNSIGNED_BYTE, true);
  addBuf(data.mats,      3, 1, gl.UNSIGNED_BYTE, false);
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
  synth_city:       { key: "room_city",   id: 5 },
};

export async function createFoleyRenderer3D(gl) {
  const useFloat = !!gl.getExtension("EXT_color_buffer_float");
  const shadowProg = linkProgram(gl, SHADOW_VS, SHADOW_FS);
  const skyProg    = linkProgram(gl, FULL_VS, SKY_FS);
  const prog       = linkProgram(gl, VS_SRC, FS_SRC);
  const extractProg = linkProgram(gl, FULL_VS, BLOOM_EXTRACT_FS);
  const blurProg    = linkProgram(gl, FULL_VS, BLUR_FS);
  const compProg    = linkProgram(gl, FULL_VS, COMPOSITE_FS);
  const fullVao = gl.createVertexArray();

  const shU = { uLightVP: gl.getUniformLocation(shadowProg, "uLightVP"), uModel: gl.getUniformLocation(shadowProg, "uModel") };
  const su = {};
  for (const n of ["uRoomId", "uTime", "uPulse", "uRetroMode", "uAccent"]) su[n] = gl.getUniformLocation(skyProg, n);
  const u = {};
  for (const n of [
    "uProj", "uView", "uModel", "uNormalMat", "uLightVP", "uShadowMap", "uCamPos", "uPropPos", "uAccent",
    "uTime", "uPulse", "uCharge", "uWaveAge", "uWaveEnergy", "uRoomId", "uIsProp", "uRetroMode",
  ]) u[n] = gl.getUniformLocation(prog, n);
  const exU = { uScene: gl.getUniformLocation(extractProg, "uScene") };
  const blU = { uTex: gl.getUniformLocation(blurProg, "uTex"), uDir: gl.getUniformLocation(blurProg, "uDir") };
  const cpU = {};
  for (const n of ["uScene", "uBloom", "uRoomId", "uTime", "uSplitOn", "uSplitPos", "uRetroMode"]) cpU[n] = gl.getUniformLocation(compProg, n);

  const shadowFbo = makeShadowFbo(gl, 1024);
  let sceneFbo = null, bloomA = null, bloomB = null;

  function ensureFbos(w, h) {
    if (sceneFbo && sceneFbo.w === w && sceneFbo.h === h) return;
    for (const f of [sceneFbo, bloomA, bloomB]) {
      if (!f) continue;
      gl.deleteFramebuffer(f.fbo);
      gl.deleteTexture(f.tex);
      if (f.rbo) gl.deleteRenderbuffer(f.rbo);
    }
    const bw = Math.max(2, w >> 1), bh = Math.max(2, h >> 1);
    sceneFbo = makeColorFbo(gl, w, h, useFloat, true);
    bloomA   = makeColorFbo(gl, bw, bh, useFloat, false);
    bloomB   = makeColorFbo(gl, bw, bh, useFloat, false);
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

  function computePropTransform(opts, aspect, isRetro) {
    const px = isRetro ? 0 : (opts.pan || 0) * 2.15;
    const pz = isRetro ? -0.45 : (0.35 - (opts.distance ?? 0.18) * 3.15);
    const hover = Math.sin(opts.time * 2.3) * 0.07;
    const pulse = isRetro ? opts.retroPulse : opts.layersPulse;
    const charge = isRetro ? 0 : (opts.charge || 0);
    const shake = ((opts.catId === "explosion" || opts.catId === "hit" || opts.catId === "thunder") ? pulse * pulse * 0.16 : pulse * 0.05) + charge * charge * 0.09;
    const shX = Math.sin(opts.time * 72) * shake;
    const shY = Math.cos(opts.time * 84) * shake;
    const elev = opts.splitOn ? 0.18 : (aspect < 0.72 ? 0.62 : 0.48);
    let extraY = 0;
    if (opts.catId === "jump") extraY = Math.sin(pulse * Math.PI) * 0.65;
    else if (opts.catId === "footstep") extraY = -Math.sin(pulse * Math.PI) * 0.42;
    else if (opts.catId === "chest") extraY = Math.sin(pulse * Math.PI) * 0.24;
    const py = (opts.catId === "ui_blip" ? elev - 0.18 : elev) + hover + extraY + shY;

    let rx = 0, ry = Math.sin(opts.time * 0.85) * 0.24, rz = 0;
    const bounce = Math.sin(pulse * Math.PI * 2.5) * pulse;
    const propScale = opts.splitOn ? 0.88 : ((aspect < 0.72) ? 0.68 : 0.78);
    const sx = (1 + bounce * 0.20) * (1 + charge * 0.15) * propScale;
    const sy = (1 - bounce * 0.16) * (1 - charge * 0.18) * propScale;
    const sz = (1 + bounce * 0.18) * (1 + charge * 0.15) * propScale;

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

    const model = mat4TRS(px + shX, py, pz, rx, ry, rz, sx, sy, sz);
    return { pos: [px + shX, py, pz], model, norm: mat3NormalFromMat4(model), pulse, charge };
  }

  function buildLightVP(roomId) {
    let eye = [1.5, 5.5, 2.5], tgt = [0, -0.5, -2.0], ext = 7.5;
    if (roomId === 1) { eye = [4.2, 6.2, -1.0]; tgt = [0, -0.5, -4.0]; ext = 9.5; }
    else if (roomId === 2) { eye = [1.0, 5.5, 2.5]; tgt = [0, -0.5, -3.0]; ext = 8.5; }
    else if (roomId === 3) { eye = [9.5, 11.0, -5.5]; tgt = [0, -0.8, -3.2]; ext = 11.5; }
    else if (roomId === 4) { eye = [7.5, 7.5, -10.5]; tgt = [0, -0.8, -3.5]; ext = 11.5; }
    else if (roomId === 5) { eye = [-5.5, 8.5, -1.5]; tgt = [0, -0.8, -4.5]; ext = 10.5; }
    return mat4Mul(makeOrtho(-ext, ext, -ext, ext, 0.5, 32.0), makeLookAt(eye, tgt, [0, 1, 0]));
  }

  function renderShadowPass(roomKey, propKey, propModel, lightVP) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo.fbo);
    gl.viewport(0, 0, shadowFbo.size, shadowFbo.size);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(shadowProg);
    gl.uniformMatrix4fv(shU.uLightVP, false, lightVP);

    const rm = gpuMeshes[roomKey] || gpuMeshes.room_studio;
    gl.uniformMatrix4fv(shU.uModel, false, roomIdentity);
    gl.bindVertexArray(rm.vao);
    gl.drawElements(gl.TRIANGLES, rm.count, gl.UNSIGNED_SHORT, 0);

    const pm = gpuMeshes[propKey] || gpuMeshes.prop_explosion;
    gl.uniformMatrix4fv(shU.uModel, false, propModel);
    gl.bindVertexArray(pm.vao);
    gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  function drawScenePass(w, h, opts, frustumShiftX, isRetro, lightVP) {
    const aspect = Math.max(0.3, w / Math.max(1, h));
    const fov = (aspect < 0.72) ? (56 * Math.PI / 180) : (46 * Math.PI / 180);
    const proj = makePerspective(fov, aspect, 0.15, 46.0);
    proj[8] = frustumShiftX;

    const rmInfo = ROOM_MAP[opts.irId] || ROOM_MAP.synth_small_room;
    const roomId = rmInfo.id;
    const accent = isRetro ? [0.98, 0.75, 0.14] : hexToRgb01(opts.accentHex || "#fb7185");
    const pt = computePropTransform(opts, aspect, isRetro);

    // 1. Atmospheric Linear HDR Sky Dome
    if (roomId >= 3 || isRetro) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.useProgram(skyProg);
      gl.uniform1i(su.uRoomId, roomId);
      gl.uniform1f(su.uTime, opts.time);
      gl.uniform1f(su.uPulse, pt.pulse);
      gl.uniform1f(su.uRetroMode, isRetro ? 1.0 : 0.0);
      gl.uniform3f(su.uAccent, accent[0], accent[1], accent[2]);
      gl.bindVertexArray(fullVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
    }

    const camZ = roomId === 0 ? 4.75 : (roomId >= 3 ? 5.6 : 5.3);
    const camX = Math.sin(opts.time * 0.35) * 0.14 + (opts.camYaw || 0) * 1.5;
    const camY = (roomId >= 3 ? 0.98 : 0.72) + Math.cos(opts.time * 0.28) * 0.06 + (opts.camPitch || 0) * 0.9;
    const eye = [camX, camY, camZ];
    const target = [0, roomId >= 3 ? 0.30 : 0.04, -2.0];
    const view = makeLookAt(eye, target, [0, 1, 0]);

    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, shadowFbo.tex);
    gl.uniform1i(u.uShadowMap, 0);
    gl.uniformMatrix4fv(u.uProj, false, proj);
    gl.uniformMatrix4fv(u.uView, false, view);
    gl.uniformMatrix4fv(u.uLightVP, false, lightVP);
    gl.uniform3f(u.uCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uPropPos, pt.pos[0], pt.pos[1], pt.pos[2]);
    gl.uniform3f(u.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(u.uTime, opts.time);
    gl.uniform1f(u.uPulse, pt.pulse);
    gl.uniform1f(u.uCharge, pt.charge);
    gl.uniform1f(u.uWaveAge, isRetro ? opts.retroWaveAge : opts.layersWaveAge);
    gl.uniform1f(u.uWaveEnergy, opts.waveEnergy ?? 0.45);
    gl.uniform1i(u.uRoomId, roomId);
    gl.uniform1f(u.uRetroMode, isRetro ? 1.0 : 0.0);

    const rm = gpuMeshes[rmInfo.key] || gpuMeshes.room_studio;
    gl.uniform1f(u.uIsProp, 0.0);
    gl.uniformMatrix4fv(u.uModel, false, roomIdentity);
    gl.uniformMatrix3fv(u.uNormalMat, false, roomNormalId);
    gl.bindVertexArray(rm.vao);
    gl.drawElements(gl.TRIANGLES, rm.count, gl.UNSIGNED_SHORT, 0);

    const pm = gpuMeshes[`prop_${opts.catId}`] || gpuMeshes.prop_explosion;
    gl.uniform1f(u.uIsProp, 1.0);
    gl.uniformMatrix4fv(u.uModel, false, pt.model);
    gl.uniformMatrix3fv(u.uNormalMat, false, pt.norm);
    gl.bindVertexArray(pm.vao);
    gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);

    gl.bindVertexArray(null);
    return projectWorldToScreen(pt.pos, proj, view, opts.cssW, opts.cssH);
  }

  return {
    render(w, h, opts) {
      ensureFbos(w, h);
      const rmInfo = ROOM_MAP[opts.irId] || ROOM_MAP.synth_small_room;
      const aspect = Math.max(0.3, w / Math.max(1, h));
      const lightVP = buildLightVP(rmInfo.id);

      // 1. 1024x1024 Shadow Map Depth Pass (only 2 draw calls!)
      const mainPt = computePropTransform(opts, aspect, false);
      renderShadowPass(rmInfo.key, `prop_${opts.catId}`, mainPt.model, lightVP);

      // 2. Render Linear HDR 3D Scene into sceneFbo (with scissor split if active!)
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo.fbo);
      gl.viewport(0, 0, w, h);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);

      let outPos;
      if (opts.splitOn) {
        const splitPx = clamp(Math.round(w * opts.splitPos), 2, w - 2);
        const stageLeftPx = Math.round((opts.stageX0 / Math.max(1, opts.cssW)) * w);
        const leftMidNdc = ((stageLeftPx + (splitPx - stageLeftPx) * 0.5) / w) * 2.0 - 1.0;
        const rightMidNdc = ((splitPx + (w - splitPx) * 0.5) / w) * 2.0 - 1.0;

        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, 0, splitPx, h);
        gl.clearColor(0.01, 0.012, 0.025, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const leftScreen = drawScenePass(w, h, opts, -leftMidNdc, true, lightVP);

        gl.scissor(splitPx, 0, w - splitPx, h);
        gl.clearColor(0.01, 0.012, 0.028, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const rightScreen = drawScenePass(w, h, opts, -rightMidNdc, false, lightVP);
        gl.disable(gl.SCISSOR_TEST);
        outPos = { leftScreen, rightScreen };
      } else {
        gl.disable(gl.SCISSOR_TEST);
        gl.clearColor(0.01, 0.012, 0.025, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const centerNdcX = (((opts.stageX0 + opts.stageW * 0.5) / Math.max(1, opts.cssW)) * 2.0 - 1.0);
        const screenPos = drawScenePass(w, h, opts, -centerNdcX, opts.mode === "retro", lightVP);
        outPos = { screenPos };
      }

      // 3. Half-Res HDR Bloom Extract + 2-Pass Separable Gaussian Blur
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(fullVao);

      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
      gl.viewport(0, 0, bloomA.w, bloomA.h);
      gl.useProgram(extractProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
      gl.uniform1i(exU.uScene, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB.fbo);
      gl.useProgram(blurProg);
      gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
      gl.uniform1i(blU.uTex, 0);
      gl.uniform2f(blU.uDir, 1.0 / bloomA.w, 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, bloomB.tex);
      gl.uniform2f(blU.uDir, 0.0, 1.0 / bloomA.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 4. Final ACES Filmic Composite + God-Rays / Rain + Vignette to Screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
      gl.uniform1i(cpU.uScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
      gl.uniform1i(cpU.uBloom, 1);
      gl.uniform1i(cpU.uRoomId, rmInfo.id);
      gl.uniform1f(cpU.uTime, opts.time);
      gl.uniform1f(cpU.uSplitOn, opts.splitOn ? 1.0 : 0.0);
      gl.uniform1f(cpU.uSplitPos, opts.splitPos ?? 0.5);
      gl.uniform1f(cpU.uRetroMode, opts.mode === "retro" ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindVertexArray(null);
      return outPos;
    },
  };
}
