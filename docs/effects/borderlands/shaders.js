// GLSL ES 3.00 shaders for Borderlands Graphic-Novel Wasteland Breakdown:
// 1. SKY_FS        — Sulfurous ochre desert sky + giant pale cratered moon + wispy dust clouds
// 2. SHADOW_VS/FS  — 2048x2048 crisp cel cast-shadow map with spinning wind turbine rotor
// 3. SCENE_VS/FS   — MRT G-buffer (Color, NormDepth, Aux):
//                    Stage 0 (+uSolidLeft): Smooth 3D Blinn-Phong baseline vs Flat Cel shading
//                    Stage 1: Flat/graphic cel + real back-face Inverted Hull geometry
//                    Stage 2: Graphic cel + depth-attenuated 3x3 Sobel edges (no surface hatching yet)
//                    Stage 3: Full Borderlands graphic-novel look — modeled 3D volume + surface-anchored
//                             triplanar hand-inked hatching, Voronoi rock fracture cracks, panel rivets & grime!
// 4. HULL_VS/FS    — Authentic gl.cullFace(gl.FRONT) Inverted Hull extrusion along welded smooth normals
//                    with blazing RED shell inspection toggle (uShowHull)!
// 5. FINAL_FS      — Variable-weight depth-attenuated 3x3 Sobel edge detection + drifting sunlit desert dust!

import { TURBINE_HUB, TURBINE_YAW } from "./scene.js";

const HX = TURBINE_HUB[0].toFixed(4);
const HY = TURBINE_HUB[1].toFixed(4);
const HZ = TURBINE_HUB[2].toFixed(4);
const AX = Math.sin(TURBINE_YAW).toFixed(5);
const AZ = Math.cos(TURBINE_YAW).toFixed(5);

const ANIM_GLSL = `
const vec3 TURBINE_HUB = vec3(${HX}, ${HY}, ${HZ});
const vec3 TURBINE_AXIS = normalize(vec3(${AX}, 0.0, ${AZ}));

vec3 rotAxis(vec3 v, vec3 k, float ang) {
  float c = cos(ang), s = sin(ang);
  return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
}

void animateWasteland(inout vec3 p, inout vec3 n, inout vec3 hn, vec2 uv, float grp, float t) {
  if (grp > 0.5 && grp < 1.5) {
    // 1: Spinning patchwork scrap wind turbine rotor (steady desert wind!)
    float ang = -t * 0.78;
    p = TURBINE_HUB + rotAxis(p - TURBINE_HUB, TURBINE_AXIS, ang);
    n = rotAxis(n, TURBINE_AXIS, ang);
    hn = rotAxis(hn, TURBINE_AXIS, ang);
  } else if (grp > 1.5 && grp < 2.5) {
    // 2: Dry wasteland scrub grass blades swaying gently in desert wind
    float tip = uv.y;
    float gust = sin(t * 2.7 + p.x * 1.4 + p.z * 1.1) * 0.09 + sin(t * 5.1 + p.z * 2.3) * 0.03;
    p.x += gust * tip * tip;
    p.z += gust * 0.45 * tip * tip;
  }
}
`;

// ============================================================================
// 1. SULFUROUS DESERT SKY + GIANT CRATERED MOON BACKDROP
// ============================================================================
export const SKY_FS = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uLightDir;
uniform float uTime;
uniform int uStage;
uniform float uSolidLeft;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outNormDepth;
layout(location = 2) out vec4 outAux;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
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
  float v = 0.0, a = 0.52;
  for (int i = 0; i < 4; i++) { v += a * vnoise(p); p *= 2.08; a *= 0.48; }
  return v;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);
  float elev = clamp(rd.y, -0.2, 1.0);
  float sunDot = max(dot(rd, normalize(uLightDir)), 0.0);

  // Iconic dusty yellow-ochre / sulfurous chartreuse desert sky!
  vec3 horizonCol = vec3(0.84, 0.78, 0.40);
  vec3 midSkyCol  = vec3(0.75, 0.73, 0.34);
  vec3 zenithCol  = vec3(0.57, 0.59, 0.29);
  vec3 col = mix(horizonCol, midSkyCol, smoothstep(-0.02, 0.30, elev));
  col = mix(col, zenithCol, smoothstep(0.28, 0.85, elev));

  // Subtle dusty heat-haze clouds drifting across the sky
  vec2 cloudUv = vec2(rd.x * 2.1 + rd.z * 0.85, rd.y * 3.0) + vec2(uTime * 0.014, 0.0);
  float cl = fbm(cloudUv * 1.5);
  col = mix(col, vec3(0.91, 0.88, 0.58), smoothstep(0.50, 0.78, cl) * smoothstep(0.02, 0.32, elev) * 0.30);

  // Giant pale cratered desert moon hovering right above the outpost, cables & spinning wind turbine!
  vec3 moonDir = normalize(vec3(-0.08, 0.30, -0.95));
  vec3 mUp = vec3(0.0, 1.0, 0.0);
  vec3 mRight = normalize(cross(mUp, moonDir));
  vec3 mTop = cross(moonDir, mRight);
  float mCos = dot(rd, moonDir);
  if (mCos > 0.76) {
    vec2 mLocal = vec2(dot(rd, mRight), dot(rd, mTop)) / 0.32;
    float mr = length(mLocal);
    if (mr < 1.18) {
      float disc = 1.0 - smoothstep(0.975, 1.01, mr);
      float halo = exp(-mr * mr * 1.65) * 0.26;
      col += vec3(0.20, 0.19, 0.10) * halo;
      float zSurf = sqrt(max(0.0, 1.0 - mr * mr));
      vec2 sp = mLocal / (0.65 + 0.35 * zSurf);
      float c1 = fbm(sp * 3.4 + vec2(2.4, 1.1));
      float c2 = abs(fbm(sp * 8.2 - vec2(4.1, 3.2)) - 0.5);
      float veins = (1.0 - smoothstep(0.018, 0.085, c2)) * 0.28;
      float maria = smoothstep(0.42, 0.72, c1) * 0.24;
      float hazeMask = smoothstep(0.02, 0.28, elev);
      vec3 moonCol = vec3(0.95, 0.93, 0.65) - vec3(0.15, 0.15, 0.10) * (maria + veins);
      float limbShade = smoothstep(-0.25, 0.65, dot(normalize(vec3(mLocal, zSurf)), normalize(vec3(0.55, 0.45, 0.70))));
      moonCol *= (0.88 + 0.14 * limbShade);
      float alpha = disc * (0.56 + 0.40 * hazeMask);
      col = mix(col, moonCol, alpha);
    }
  }

  // Warm sun bloom haze
  col += vec3(0.22, 0.19, 0.08) * pow(sunDot, 5.0);

  // Keep sky nearly consistent on Smooth 3D baseline so the A|B split spotlights pure 3D lighting contrast!
  if (uStage == 0 && uSolidLeft > 0.5) {
    col = mix(col, vec3(0.68, 0.70, 0.60), 0.14);
  }

  outColor = vec4(col, 1.0);
  outNormDepth = vec4(0.0, 0.0, 1.0, 99.0); // Depth 99 marks sky!
  outAux = vec4(0.85, 0.0, 1.0, 0.0);      // matId 0 = sky
}
`;

// ============================================================================
// 2. 2048x2048 SHADOW MAP PASS (razor-sharp cast shadows across buggy, road & bunker!)
// ============================================================================
export const SHADOW_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aHullNorm;
layout(location = 3) in vec2 aUv;
layout(location = 4) in vec3 aColor;
layout(location = 5) in vec4 aMeta;

uniform mat4 uLightVP;
uniform float uAnimTime;

` + ANIM_GLSL + `

void main() {
  vec3 p = aPos, n = aNorm, hn = aHullNorm;
  animateWasteland(p, n, hn, aUv, aMeta.w, uAnimTime);
  gl_Position = uLightVP * vec4(p, 1.0);
}
`;

export const SHADOW_FS = `#version 300 es
precision highp float;
void main() {}
`;

// ============================================================================
// 3. MAIN MRT SCENE PASS (Color + NormDepth + Aux)
//    Stage 0 (+uSolidLeft): Smooth 3D Blinn-Phong baseline vs Flat Cel shading
//    Stage 1: Graphic Cel + real geometric Inverted Hull (rendered in HULL pass)
//    Stage 2: Graphic Cel + variable-weight Sobel outlines (no surface hatching yet)
//    Stage 3: Full Borderlands Graphic-Novel Look (modeled 3D + surface-anchored hatching & rock cracks!)
// ============================================================================
export const SCENE_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aHullNorm;
layout(location = 3) in vec2 aUv;
layout(location = 4) in vec3 aColor;
layout(location = 5) in vec4 aMeta;

uniform mat4 uViewProj;
uniform mat4 uLightVP;
uniform vec3 uCamPos;
uniform float uAnimTime;

out vec3 vWorldPos;
out vec3 vObjPos;
out vec3 vNorm;
out vec2 vUv;
out vec3 vColor;
out vec4 vMeta;
out vec4 vShadowPos;
out float vCamDist;

` + ANIM_GLSL + `

void main() {
  vec3 p = aPos, n = aNorm, hn = aHullNorm;
  animateWasteland(p, n, hn, aUv, aMeta.w, uAnimTime);
  vWorldPos = p;
  vObjPos = aPos; // Locked to rest object coordinates -> ZERO hatching/crack swimming!
  vNorm = normalize(n);
  vUv = aUv;
  vColor = aColor;
  vMeta = aMeta;
  vShadowPos = uLightVP * vec4(p + normalize(n) * 0.045, 1.0);
  vCamDist = length(p - uCamPos);
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const SCENE_FS = `#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vObjPos;
in vec3 vNorm;
in vec2 vUv;
in vec3 vColor;
in vec4 vMeta;
in vec4 vShadowPos;
in float vCamDist;

uniform sampler2D uShadowMap;
uniform vec3 uLightDir;
uniform vec3 uCamPos;
uniform int uStage;
uniform float uSolidLeft;
uniform float uHatchOn; // Toggleable in Stage 3 (FX Lab interactive breakdown!)

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outNormDepth;
layout(location = 2) out vec4 outAux;

float sampleShadow(vec4 sp, float bias) {
  vec3 p = sp.xyz / max(sp.w, 1e-4) * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float sum = 0.0;
  vec2 tx = vec2(1.0 / 2048.0);
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      float d = texture(uShadowMap, p.xy + vec2(float(dx), float(dy)) * tx * 1.15).r;
      sum += (p.z - bias <= d) ? 1.0 : 0.0;
    }
  }
  return sum / 9.0;
}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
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
  return 0.58 * vnoise2(p) + 0.28 * vnoise2(p * 2.13 + vec2(5.2, 1.3)) + 0.14 * vnoise2(p * 4.37 - vec2(2.7, 4.1));
}

// Jagged Voronoi fracture cracks for Borderlands sandstone boulders, cliffs & dry earth!
float evalVoronoiCrack(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  float edgeDist = sqrt(d2) - sqrt(d1);
  // Subtle hand-inked wobble along fracture fissure
  float wob = (vnoise2(p * 4.5) - 0.5) * 0.032;
  float fw = clamp(fwidth(edgeDist) * 1.4, 0.012, 0.08);
  return 1.0 - smoothstep(0.042 - fw, 0.056 + fw, edgeDist + wob);
}

// Surface-anchored Borderlands hand-inked hatch clusters on one 2D triplanar projection plane
float evalInkPlane(vec2 p, float freqScale, float shadowMask, float deepMask, float termBand, float wearMask) {
  vec2 d1 = vec2(p.x * 0.79 + p.y * 0.61, -p.x * 0.61 + p.y * 0.79);
  vec2 d2 = vec2(p.x * 0.57 - p.y * 0.82,  p.x * 0.82 + p.y * 0.57);
  float wob1 = (fbm2(d1 * 1.4 * freqScale) - 0.5) * 0.34;
  float wob2 = (fbm2(d2 * 1.5 * freqScale + vec2(7.1, 3.3)) - 0.5) * 0.34;

  // 1. Primary short hand-inked nib strokes (clustered in shadow, creases & shadow terminator)
  float f1 = 5.4 * freqScale;
  float u1 = d1.x * f1 + wob1 * 2.5;
  float fw1 = clamp(fwidth(u1) * 1.15, 0.025, 0.30);
  float dist1 = abs(fract(u1) - 0.5);
  float id1 = floor(u1);
  float burst1 = vnoise2(vec2(d1.x * 0.9 * freqScale, d1.y * 2.3 * freqScale + hash21(vec2(id1, 3.0)) * 2.4));
  float sCov1 = clamp(shadowMask + termBand * 0.68, 0.0, 1.0);
  float strokeActive1 = smoothstep(0.62 - sCov1 * 0.48, 0.74 - sCov1 * 0.45, burst1) * smoothstep(0.09, 0.30, sCov1);
  float w1 = mix(0.055, 0.16, sCov1) * (0.72 + 0.28 * hash21(vec2(id1, 9.1)));
  float stroke1 = (1.0 - smoothstep(w1 - fw1, w1 + fw1, dist1)) * strokeActive1;

  // 2. Secondary cross-hatch tucked into deep occluded crevices
  float f2 = 6.2 * freqScale;
  float u2 = d2.x * f2 + wob2 * 2.6;
  float fw2 = clamp(fwidth(u2) * 1.15, 0.025, 0.30);
  float dist2 = abs(fract(u2) - 0.5);
  float id2 = floor(u2);
  float burst2 = vnoise2(vec2(d2.x * 1.0 * freqScale + 4.1, d2.y * 2.5 * freqScale + hash21(vec2(id2, 5.0)) * 2.1));
  float strokeActive2 = smoothstep(0.63 - deepMask * 0.50, 0.75 - deepMask * 0.46, burst2) * step(0.14, deepMask);
  float w2 = mix(0.05, 0.14, deepMask);
  float stroke2 = (1.0 - smoothstep(w2 - fw2, w2 + fw2, dist2)) * strokeActive2;

  // 3. Sparse sharp comic wear scuffs / scratch ticks on sunlit metal & armor
  float f3 = 3.9 * freqScale;
  float u3 = d1.y * f3 + wob2 * 2.1;
  float fw3 = clamp(fwidth(u3) * 1.15, 0.025, 0.30);
  float scuffPatch = smoothstep(0.76, 0.87, fbm2(p * 2.0 * freqScale + vec2(11.3, 4.7)));
  float scuff = (1.0 - smoothstep(0.048 - fw3 * 0.5, 0.048 + fw3, abs(fract(u3) - 0.5))) * scuffPatch * wearMask;

  return clamp(max(max(stroke1, stroke2), scuff * 0.88), 0.0, 1.0);
}

float evalTriplanarInk(vec3 objP, vec3 N, float freqScale, float shadowMask, float deepMask, float termBand, float wearMask) {
  vec3 w = pow(abs(N), vec3(6.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  float ix = evalInkPlane(objP.zy, freqScale, shadowMask, deepMask, termBand, wearMask);
  float iy = evalInkPlane(objP.xz, freqScale, shadowMask, deepMask, termBand, wearMask);
  float iz = evalInkPlane(objP.xy, freqScale, shadowMask, deepMask, termBand, wearMask);
  return smoothstep(0.24, 0.54, ix * w.x + iy * w.y + iz * w.z);
}

// Triplanar angular Voronoi rock cracks (attenuates cleanly at long range to prevent aliasing!)
float evalTriplanarRockCracks(vec3 objP, vec3 N, float scale, float distFade) {
  if (distFade <= 0.01) return 0.0;
  vec3 w = pow(abs(N), vec3(6.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec3 warp = vec3(fbm2(objP.xy * scale * 1.4), fbm2(objP.yz * scale * 1.4), fbm2(objP.zx * scale * 1.4)) * 0.25;
  vec3 p = objP * scale + warp;
  float cx = evalVoronoiCrack(p.zy);
  float cy = evalVoronoiCrack(p.xz);
  float cz = evalVoronoiCrack(p.xy);
  return smoothstep(0.32, 0.65, cx * w.x + cy * w.y + cz * w.z) * distFade;
}

// Hand-painted metal armor panel seams & rivets (for yellow outpost & crimson buggy!)
// FIXED: f = abs(fract(g) - 0.5) is 0.5 AT seam and 0.0 at panel center!
float evalArmorPanels(vec3 objP, vec3 N, float scale) {
  vec3 w = pow(abs(N), vec3(6.0));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec2 uvP = (w.y > 0.5) ? objP.xz : ((w.x > w.z) ? objP.zy : objP.xy);
  vec2 g = uvP * scale;
  float wob = (vnoise2(g * 4.2) - 0.5) * 0.035;
  vec2 f = abs(fract(g + wob) - 0.5);
  float fw = clamp((fwidth(g.x) + fwidth(g.y)) * 0.85, 0.010, 0.08);
  // Crisp thin black ink ONLY right on the welded panel joints (f near 0.5)!
  float seam = smoothstep(0.468 - fw, 0.486 + fw, max(f.x, f.y));
  float seamBreak = step(0.24, vnoise2(floor(g * 2.0) * 1.7 + vec2(3.1, 7.4)));
  // Small crisp dark bolt/rivet dots tucked along panel borders!
  vec2 rCell = fract(g * 4.0) - 0.5;
  float nearSeam = smoothstep(0.32, 0.43, max(f.x, f.y)) * (1.0 - seam);
  float rivet = (1.0 - smoothstep(0.09, 0.16, length(rCell))) * nearSeam * step(0.42, hash21(floor(g * 4.0)));
  return clamp(max(seam * seamBreak * 0.88, rivet * 0.86), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 H = normalize(L + V);

  float ndl = dot(N, L);
  float ndh = max(dot(N, H), 0.0);
  float sh = sampleShadow(vShadowPos, 0.0038);

  vec3 alb = vColor;
  float matId = vMeta.x;
  float ao = vMeta.y;
  float innerLine = vMeta.z;

  bool isGround   = matId < 0.11;
  bool isFarRock  = matId >= 0.11 && matId < 0.18;
  bool isFgRock   = matId >= 0.18 && matId < 0.28;
  bool isArmor    = matId >= 0.42 && matId < 0.64; // Yellow outpost + crimson buggy + oil drums
  bool isScrap    = matId >= 0.64 && matId < 0.74; // Turbine blades, pylon, fences, steel
  bool isGrass    = matId >= 0.82 && matId < 0.90;
  bool isEmissive = matId >= 0.92;

  vec3 col = alb;
  float shadeTone = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);

  // Subtle hand-painted desert texture patina (used on stylized stages)
  float patina = (fbm2(vObjPos.xz * 2.6 + vObjPos.y * 1.9) - 0.5) * 0.16;

  if (uStage == 0 && uSolidLeft > 0.5) {
    // SMOOTH 3D BASELINE: classic continuous Blinn-Phong 3D lighting (soft curved gradients + broad smooth specular!)
    float diff = clamp(ndl * 0.72 + 0.28, 0.0, 1.0);
    float specPow = isArmor ? 18.0 : (isScrap ? 14.0 : 8.0);
    float specAmt = isArmor ? 0.52 : (isScrap ? 0.34 : 0.08);
    float spec = pow(ndh, specPow) * specAmt * (0.35 + 0.65 * sh);
    vec3 hemi = mix(vec3(0.20, 0.20, 0.24), vec3(0.42, 0.40, 0.34), N.y * 0.5 + 0.5);
    col = alb * (hemi * ao * 0.85 + vec3(0.92, 0.88, 0.78) * diff * (0.28 + 0.72 * sh)) + vec3(spec);
    shadeTone = diff;
  } else if (uStage == 0) {
    // STEP 1 (FLAT CEL): razor-sharp 2-tone posterized cel planes (instant visual contrast against Smooth 3D!)
    float val = ndl * (0.24 + 0.76 * sh) * mix(0.72, 1.0, ao);
    float lit = smoothstep(0.22, 0.25, val);
    float hi = smoothstep(0.66, 0.69, val);
    vec3 darkCol = alb * vec3(0.36, 0.33, 0.42);
    vec3 midCol  = alb * vec3(1.06, 1.02, 0.90);
    vec3 hiCol   = alb * vec3(1.22, 1.16, 1.00);
    col = mix(darkCol, mix(midCol, hiCol, hi * 0.60), lit);
    shadeTone = lit;
  } else if (uStage == 1 || uStage == 2) {
    // STEP 2 (INVERTED HULL) & STEP 3 (SOBEL ONLY): crisp graphic 3-band desert cel shading
    float val = ndl * (0.26 + 0.74 * sh) * mix(0.66, 1.0, ao);
    float lit = smoothstep(0.02, 0.08, val);
    float hi = smoothstep(0.54, 0.60, val);
    vec3 darkCol = alb * vec3(0.40, 0.36, 0.38) * mix(0.76, 1.0, ao);
    vec3 midCol  = alb * vec3(1.00, 0.96, 0.88);
    vec3 hiCol   = alb * vec3(1.15, 1.08, 0.94);
    col = mix(darkCol, mix(midCol, hiCol, hi * 0.70), lit);
    if (isArmor || isScrap) {
      col = mix(col, vec3(1.0, 0.96, 0.84), smoothstep(0.91, 0.94, ndh) * lit * sh * 0.55);
    }
    shadeTone = lit;
  } else {
    // STEP 4 (FULL BORDERLANDS GRAPHIC-NOVEL LOOK):
    // Modeled 3D graphic volume + gritty hand-painted patina + crisp comic specular ticks
    // + surface-anchored Voronoi rock fractures, armor seams/rivets & hand-inked hatching!
    float wrapVol = clamp(ndl * 0.56 + 0.44, 0.0, 1.0);
    float rawLit = ndl * (0.24 + 0.76 * sh) * mix(0.62, 1.0, ao);
    float term = smoothstep(-0.07, 0.13, rawLit);
    float hiBand = smoothstep(0.46, 0.64, rawLit);

    // Gritty weathered hand-painted patina & subtle edge rust on painted armor (keeps sunlit yellow/cream punchy!)
    vec3 paintedAlb = alb * (1.0 + vec3(patina * 0.68, patina * 0.60, patina * 0.52));
    if (isArmor) {
      float chip = smoothstep(0.62, 0.82, fbm2(vObjPos.xy * 6.4 + vObjPos.z * 5.2)) * (1.0 - ao * 0.84);
      paintedAlb = mix(paintedAlb, vec3(0.38, 0.22, 0.13), chip * 0.36);
    } else if (isGround) {
      float grit = (fbm2(vObjPos.xz * 2.2) - 0.5) * 0.18;
      paintedAlb *= (1.0 + grit);
    }

    vec3 shadowMass = paintedAlb * vec3(0.37, 0.34, 0.34) * mix(0.68, 1.0, ao) * (0.80 + 0.25 * wrapVol);
    vec3 litMass    = paintedAlb * mix(vec3(0.92, 0.88, 0.80), vec3(1.14, 1.08, 0.95), hiBand) * (0.86 + 0.20 * wrapVol);
    col = mix(shadowMass, litMass, term);
    // Gritty ochre-charcoal grime tucked into crevices
    col = mix(col, col * vec3(0.50, 0.44, 0.40), (1.0 - ao) * 0.42);

    // Sharp sleek comic specular gleam on metal / armor (tight threshold so sloped plates never blotch!)
    if (isArmor || isScrap) {
      float specStreak = smoothstep(0.35, 0.65, vnoise2(vec2(vObjPos.x * 14.0 + vObjPos.y * 10.0, vObjPos.z * 7.0)));
      float comicSpec = smoothstep(0.945, 0.978, ndh) * term * sh * (0.40 + 0.60 * specStreak);
      col = mix(col, vec3(1.0, 0.97, 0.88), comicSpec * (isArmor ? 0.52 : 0.40));
    }

    // Surface-anchored hand-inked hatching, rock fracture cracks & armor panel ink!
    float litMetric = clamp(rawLit * 0.55 + 0.45, 0.0, 1.0) * mix(0.64, 1.0, ao);
    float distAtten = clamp(1.0 - smoothstep(13.0, 24.0, vCamDist), 0.0, 1.0);
    if (uHatchOn > 0.5 && !isGrass && !isEmissive) {
      float shadowMask = clamp(smoothstep(0.50, 0.14, litMetric) * 0.95 + (1.0 - ao) * 0.80, 0.0, 1.0);
      float deepMask   = clamp(smoothstep(0.32, 0.08, litMetric) * (0.48 + 0.52 * (1.0 - ao)), 0.0, 1.0);
      float termBand   = exp(-pow((rawLit - 0.02) / 0.11, 2.0)) * (0.48 + 0.46 * sh);
      float wearMask   = (isGround || isFarRock) ? 0.0 : smoothstep(0.34, 0.82, litMetric) * 0.68;

      float freq = isGround ? 1.85 : (isFgRock ? 0.95 : (isFarRock ? 0.45 : 1.24));
      float handInk = evalTriplanarInk(vObjPos, N, freq, shadowMask, deepMask, termBand, wearMask);
      if (isGround) handInk *= 0.44 * clamp(1.0 - smoothstep(8.5, 16.5, vCamDist), 0.0, 1.0);

      // Angular black Voronoi rock fracture cracks on foreground boulders, cliffs & dry cracked desert earth!
      float rockCrack = 0.0;
      if (isFgRock) {
        rockCrack = evalTriplanarRockCracks(vObjPos, N, 1.28, distAtten) * 0.98;
      } else if (isFarRock) {
        rockCrack = evalTriplanarRockCracks(vObjPos, N, 0.42, clamp(1.0 - smoothstep(18.0, 30.0, vCamDist), 0.0, 1.0)) * 0.36;
      } else if (isGround) {
        // Subtle cracked sun-baked earth fissures near foreground road shoulders
        float gFade = clamp(1.0 - smoothstep(5.5, 13.5, vCamDist), 0.0, 1.0);
        rockCrack = evalVoronoiCrack(vObjPos.xz * 0.85) * gFade * 0.46 * (0.45 + 0.55 * (1.0 - sh * 0.5));
      }

      // Painted riveted steel armor seams on yellow watchtower, crimson buggy & oil drums!
      float panelInk = 0.0;
      if (isArmor) {
        panelInk = evalArmorPanels(vObjPos, N, 0.88) * distAtten * 0.92;
      } else if (isScrap) {
        panelInk = evalArmorPanels(vObjPos, N, 1.22) * distAtten * 0.68;
      }

      float seamInk = smoothstep(0.15, 0.45, innerLine);
      float totalInk = clamp(max(max(handInk * 0.94, rockCrack), max(panelInk, seamInk)), 0.0, 1.0);
      vec3 inkCol = vec3(0.036, 0.031, 0.032);
      col = mix(col, inkCol, totalInk * (0.38 + 0.62 * distAtten));
    }
    shadeTone = litMetric;
  }

  // Glowing industrial beacons, headlights, tail lights & crate LEDs punch bright across every stage!
  if (isEmissive) {
    col = alb * 1.32 + vec3(0.10, 0.06, 0.02);
    shadeTone = 1.0;
  }

  // Sulfurous dusty desert atmospheric fog (turns distant jagged canyon spires into hazy yellow-olive silhouettes!)
  vec3 fogCol = (uStage == 0 && uSolidLeft > 0.5) ? vec3(0.73, 0.72, 0.52) : vec3(0.78, 0.74, 0.37);
  float fogStart = 12.5;
  float fogEnd   = 35.0;
  float fogAmt = smoothstep(fogStart, fogEnd, vCamDist);
  fogAmt = clamp(fogAmt * 0.84, 0.0, 0.84);
  if (isFarRock) fogAmt = clamp(fogAmt * 1.08, 0.0, 0.88);
  col = mix(col, fogCol, fogAmt);

  outColor = vec4(col, 1.0);
  outNormDepth = vec4(N, vCamDist);
  outAux = vec4(shadeTone, matId, sh, vMeta.w * 0.2);
}
`;

// ============================================================================
// 4. AUTHENTIC GEOMETRIC INVERTED HULL PASS (gl.cullFace(gl.FRONT))
//    Extrudes back-faces along welded smooth normals so corners NEVER crack open!
//    Skips terrain & distant mesas (grp == 3) and grass (grp == 2) so hero assets POP!
// ============================================================================
export const HULL_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aHullNorm;
layout(location = 3) in vec2 aUv;
layout(location = 4) in vec3 aColor;
layout(location = 5) in vec4 aMeta;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uAnimTime;
uniform float uHullScale;

out float vCamDist;

` + ANIM_GLSL + `

void main() {
  float grp = aMeta.w;
  // Skip grass tufts (2) and terrain/distant canyon mesas (3) so Inverted Hull cleanly outlines hero 3D models!
  if (grp > 1.5 && grp < 3.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vCamDist = 99.0;
    return;
  }
  vec3 p = aPos, n = aNorm, hn = aHullNorm;
  animateWasteland(p, n, hn, aUv, grp, uAnimTime);

  float dist = length(p - uCamPos);
  float cableFactor = (grp > 3.5) ? 0.38 : 1.0;
  // Distance-compensated extrusion along smooth welded vertex normal!
  vec3 exDir = normalize(hn);
  p += exDir * (uHullScale * cableFactor * clamp(dist * 0.11, 0.58, 1.85));
  vCamDist = length(p - uCamPos);
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const HULL_FS = `#version 300 es
precision highp float;
precision highp int;

in float vCamDist;
uniform float uShowHull; // Toggle: blazing electric RED extruded back-face shell!

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outNormDepth;
layout(location = 2) out vec4 outAux;

void main() {
  vec3 col = (uShowHull > 0.5) ? vec3(1.0, 0.14, 0.22) : vec3(0.04, 0.036, 0.04);
  outColor = vec4(col, 1.0);
  outNormDepth = vec4(0.0, 0.0, 1.0, vCamDist);
  outAux = vec4(0.0, 0.99, 0.0, 1.0);
}
`;

// ============================================================================
// 5. FINAL POST-PROCESS COMPOSITE: VARIABLE-WEIGHT DEPTH-ATTENUATED 3x3 SOBEL + DUST MOTES!
// ============================================================================
export const FINAL_FS = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uNormDepth;
uniform sampler2D uAux;
uniform vec2 uTexel;
uniform vec2 uRes;
uniform float uTime;
uniform int uStageLeft;
uniform int uStageRight;
uniform float uSplitX;
uniform float uSolidLeft;
uniform float uSobelOn;
out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}

// Variable-weight hand-inked 3x3 Sobel edge detector (Depth + World Normal + Material ID):
// Bold ink on near hero silhouettes & shadowed undersides, crisp thinner ink on interior features,
// and graceful depth attenuation so distant canyon mesas stay atmospheric in desert haze!
float detectBorderlandsEdge(vec2 uv, float centerDepth, float tone, bool useLeft) {
  vec4 cND = texture(uNormDepth, uv);
  float cMat = texture(uAux, uv).g;
  bool cSky = cND.a > 50.0;

  // Depth attenuation: bold up close (~2.0px), thinning cleanly across midground, soft on distant spires!
  float dRef = cSky ? 14.0 : centerDepth;
  float distScale = clamp(10.5 / max(dRef, 4.2), 0.42, 1.38);
  float penVar = 0.90 + 0.20 * sin(uv.x * 54.0 + sin(uv.y * 37.0) * 1.6);
  float underBoost = mix(1.18, 0.96, smoothstep(0.22, 0.62, tone));

  vec2 tOuter = uTexel * (1.92 * distScale * penVar * underBoost);
  vec2 tInner = uTexel * (1.05 * distScale * penVar);

  // Pass A: Depth discontinuities (outer silhouettes, overlapping limbs/buggy/pylon/turbine against sky & desert!)
  float dMax = 0.0;
  float minNeighborDepth = centerDepth;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      if (dx == 0 && dy == 0) continue;
      vec2 suv = uv + vec2(float(dx), float(dy)) * tOuter;
      if (uSplitX > 0.005 && uSplitX < 0.995 && ((suv.x < uSplitX) != useLeft)) continue;
      vec4 sND = texture(uNormDepth, suv);
      minNeighborDepth = min(minNeighborDepth, sND.a);
      float w = (dx == 0 || dy == 0) ? 1.0 : 0.72;
      float minD = min(cND.a, sND.a);
      float dRel = abs(cND.a - sND.a) / max(0.45, minD * 0.16);
      dMax = max(dMax, dRel * w);
    }
  }

  // Pass B: Internal geometric creases (normal angle jumps + material ID breaks at crisper thinner weight!)
  float nMax = 0.0;
  float mJump = 0.0;
  if (!cSky && centerDepth < 26.0) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        if (dx == 0 && dy == 0) continue;
        vec2 suv = uv + vec2(float(dx), float(dy)) * tInner;
        if (uSplitX > 0.005 && uSplitX < 0.995 && ((suv.x < uSplitX) != useLeft)) continue;
        vec4 sND = texture(uNormDepth, suv);
        float sMat = texture(uAux, suv).g;
        float w = (dx == 0 || dy == 0) ? 1.0 : 0.72;
        if (sND.a < 50.0) {
          float ndot = dot(normalize(cND.rgb), normalize(sND.rgb));
          nMax = max(nMax, (1.0 - max(0.0, ndot)) * w);
          // Skip material jump between ground & grass/rocks? No — keeping mat breaks makes props pop off dirt!
          if (abs(cMat - sMat) > 0.045) mJump = 1.0;
        }
      }
    }
  }

  // Fade Sobel intensity gracefully on very distant hazy canyon mesas (never turn far horizon into noisy ink!)
  float farFade = 1.0 - smoothstep(14.0, 32.0, minNeighborDepth) * 0.62;
  float outerInk = smoothstep(0.24, 0.56, dMax);
  // Suppress noisy interior normal creases on flat undulating desert terrain floor (matId ~ 0.08)
  float isGround = step(cMat, 0.11);
  float nThreshLo = mix(0.26, 0.56, isGround);
  float nThreshHi = mix(0.54, 0.82, isGround);
  float innerInk = max(smoothstep(nThreshLo, nThreshHi, nMax) * 0.90, mJump * 0.85) * (1.0 - smoothstep(13.0, 24.0, centerDepth));
  return clamp(max(outerInk, innerInk) * farFade, 0.0, 1.0);
}

void main() {
  bool useLeft = (uSplitX >= 0.995) || ((uSplitX > 0.005) && (vUv.x < uSplitX));
  int st = useLeft ? uStageLeft : uStageRight;
  bool isSmoothBase = (st == 0) && useLeft && (uSolidLeft > 0.5);

  vec3 col = texture(uColor, vUv).rgb;
  vec4 nd = texture(uNormDepth, vUv);
  vec4 aux = texture(uAux, vUv);
  float tone = aux.r;

  if (!isSmoothBase && (st == 2 || (st == 3 && uSobelOn > 0.5))) {
    float edge = detectBorderlandsEdge(vUv, nd.a, tone, useLeft);
    // Warm near-black comic ink (blends softly into olive-charcoal on far hazy mesas!)
    float farMix = smoothstep(14.0, 32.0, nd.a) * 0.55;
    vec3 inkCol = mix(vec3(0.036, 0.031, 0.034), vec3(0.22, 0.21, 0.13), farMix);
    col = mix(col, inkCol, smoothstep(0.18, 0.56, edge));
  }

  // Subtle sunlit drifting desert dust motes on the full Borderlands look (Stage 3)!
  if (st == 3) {
    vec2 pM = vUv * vec2(uRes.x / max(uRes.y, 1.0), 1.0);
    for (int k = 0; k < 2; k++) {
      float fk = float(k);
      vec2 grid = (pM + vec2(-uTime * (0.045 + fk * 0.025), -uTime * 0.012 + fk * 0.37)) * (7.5 + fk * 4.5);
      vec2 cid = floor(grid);
      vec2 cf = fract(grid) - 0.5;
      float r = hash21(cid + fk * 19.3);
      if (r > 0.78) {
        vec2 off = (vec2(hash21(cid + 1.7), hash21(cid + 5.3)) - 0.5) * 0.55;
        float d = length(cf - off);
        float mote = (1.0 - smoothstep(0.015, 0.055, d)) * 0.26;
        col += vec3(0.98, 0.88, 0.52) * mote;
      }
    }
  }

  // Graphic-novel subtle edge vignette (stronger depth framing on stylized stages!)
  vec2 q = vUv - 0.5;
  float vig = (isSmoothBase) ? 0.06 : 0.16;
  col *= 1.0 - dot(q, q) * vig;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
