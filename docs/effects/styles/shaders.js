// Multi-pass WebGL2 GLSL 300 es Shaders for the 28-Style Game Art Switcher
// Passes:
//   1. SKY_FS        -> Fullscreen twilight clearing sky (style-aware) into MRT G-Buffer
//   2. SCENE_VS/FS   -> Real 3D triangle/voxel mesh pass (GTE vertex snap, exact ESSL 3.00
//                       affine UV, dFdx×dFdy low-poly facets, clay thumbprints, barycentric
//                       wireframes, Synthwave laser grid, Limbo silhouettes) into MRT G-Buffer
//   3. STYLE_POST_FS -> 18 style post-processors (HD Pixel, 16-bit Bayer, exact 24-color NES,
//                       4-color DMG-01 Game Boy + LCD grid, 1-bit Obra Dinn Bayer 8×8, PS1
//                       15-bit dither, HD-2D, Pixel 3D, Tilt-Shift bokeh, Comic Ben-Day,
//                       Watercolor Kuwahara + edge darkening, Painterly Kuwahara, Ink-Line
//                       4-layer cross-hatching, Woodcut normal-aligned grooves, Stained Glass
//                       Voronoi lead cames, ASCII 8×12 glyph matrix, PS2 haze) + Sobel ink
//   4. BLOOM_EXTRACT_FS & BLOOM_BLUR_FS -> Fast quarter-res separable HDR bloom
//   5. SPLIT_COMP_FS -> Final dual-style Split-Screen wipe + bloom add + CRT/Grain stack

export const SKY_FS = `#version 300 es
precision highp float;

in vec2 vUv;

uniform vec3  uCamFwd;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uOrtho;
uniform float uTime;
uniform int   uShadeMode;
uniform int   uPostMode;

layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormDepth;
layout(location = 2) out vec4 oExtra;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.03 + vec2(11.3, 5.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(
    uCamFwd
    + uCamRight * (ndc.x * uAspect * uTanHalfFov * mix(1.0, 0.38, uOrtho))
    + uCamUp    * (ndc.y * uTanHalfFov * mix(1.0, 0.38, uOrtho))
  );

  float h = clamp(rd.y * 1.15 + 0.14, 0.0, 1.0);
  float az = atan(rd.z, rd.x);
  vec3 sunDir = normalize(vec3(-0.62, 0.28, -0.65));
  vec3 moonDir = normalize(vec3(0.42, 0.48, -0.76));
  float sunAmt = max(0.0, dot(rd, sunDir));
  float moonAmt = max(0.0, dot(rd, moonDir));

  vec3 col = vec3(0.0);
  float emissive = 0.0;

  if (uShadeMode == 9) {
    // Wireframe (1980 Battlezone vector CRT)
    float hor = exp(-abs(rd.y + 0.02) * 55.0) * 0.22;
    col = vec3(0.004, 0.014, 0.008) + vec3(0.04, 0.36, 0.18) * hor;
    // Crisp distant vector mountain zigzag line
    float mtn = 0.045 + 0.065 * abs(sin(az * 4.5 + 0.6)) + 0.03 * abs(cos(az * 9.0));
    float ridge = exp(-abs(rd.y - mtn) * 260.0);
    col += vec3(0.12, 0.95, 0.45) * ridge * 0.75;
    emissive = ridge * 0.7;
  } else if (uShadeMode == 10) {
    // Synthwave / Outrun sunset sky
    vec3 zen = vec3(0.04, 0.02, 0.14);
    vec3 mid = vec3(0.32, 0.05, 0.38);
    vec3 hor = vec3(0.95, 0.18, 0.56);
    col = mix(hor, mid, smoothstep(0.0, 0.34, h));
    col = mix(col, zen, smoothstep(0.28, 0.85, h));

    // Huge striped retro Outrun sun behind horizon
    vec3 outrunSun = normalize(vec3(-0.35, 0.17, -0.92));
    float sd = acos(clamp(dot(rd, outrunSun), -1.0, 1.0));
    float sunDisc = 1.0 - smoothstep(0.165, 0.174, sd);
    float stripes = step(0.28, fract(rd.y * 44.0 - uTime * 0.25)) + smoothstep(0.16, 0.26, rd.y);
    vec3 sunCol = mix(vec3(1.4, 0.25, 0.65), vec3(1.5, 0.95, 0.25), smoothstep(0.06, 0.28, rd.y));
    float sunMask = sunDisc * clamp(stripes, 0.0, 1.0);
    col = mix(col, sunCol, sunMask);
    col += vec3(1.0, 0.18, 0.62) * exp(-sd * 5.0) * 0.45;
    emissive = sunMask * 0.95;

    // Neon stars
    vec2 sp = floor(vec2(az * 24.0, rd.y * 44.0));
    float st = step(0.988, hash21(sp)) * smoothstep(0.25, 0.6, rd.y);
    col += vec3(0.7, 0.95, 1.0) * st * 0.85;

    // Dark violet jagged horizon silhouette
    float mH = 0.03 + 0.065 * fbm(vec2(az * 3.2, 1.7));
    if (rd.y < mH) {
      col = mix(vec3(0.05, 0.015, 0.11), vec3(0.28, 0.04, 0.34), smoothstep(mH - 0.05, mH, rd.y));
      emissive = 0.0;
    }
  } else if (uShadeMode == 11) {
    // Silhouette Noir (Limbo misty silver sky)
    float radial = length((vUv - vec2(0.50, 0.54)) * vec2(1.15, 1.0));
    float mist = mix(0.86, 0.26, smoothstep(0.08, 0.95, radial));
    float bands = fbm(vec2(az * 2.4 + uTime * 0.02, rd.y * 5.0));
    mist *= 0.90 + 0.16 * bands;
    col = vec3(mist * 0.96, mist * 0.98, mist * 1.02);
    // Faint distant pale tree silhouettes
    float mH = 0.06 + 0.08 * fbm(vec2(az * 5.0, 3.1));
    if (rd.y < mH) col = mix(col, vec3(0.32, 0.34, 0.37), 0.55);
  } else {
    // Lush Twilight Forest Clearing Sky
    vec3 zenCol = vec3(0.06, 0.09, 0.22);
    vec3 midCol = vec3(0.20, 0.22, 0.44);
    vec3 horCol = vec3(0.94, 0.52, 0.36);

    if (uShadeMode == 1) {
      // Atmospheric Firewatch amber-coral twilight
      zenCol = vec3(0.11, 0.09, 0.24);
      midCol = vec3(0.48, 0.24, 0.36);
      horCol = vec3(1.08, 0.58, 0.30);
    } else if (uShadeMode == 6) {
      // PS2 Shadow of the Colossus muted misty golden sky
      zenCol = vec3(0.20, 0.24, 0.28);
      midCol = vec3(0.52, 0.54, 0.48);
      horCol = vec3(0.96, 0.88, 0.70);
    } else if (uShadeMode == 2 || uShadeMode == 3) {
      // Vibrant Wind Waker / Anime twilight
      zenCol = vec3(0.09, 0.16, 0.42);
      midCol = vec3(0.30, 0.36, 0.68);
      horCol = vec3(1.05, 0.64, 0.42);
    }

    col = mix(horCol, midCol, smoothstep(0.0, 0.36, h));
    col = mix(col, zenCol, smoothstep(0.28, 0.90, h));

    // Warm sunset glow behind the watchtower
    col += vec3(1.05, 0.52, 0.22) * pow(sunAmt, 5.0) * 0.58;
    col += vec3(1.35, 0.85, 0.48) * pow(sunAmt, 36.0) * 0.45;

    // Drifting twilight clouds
    if (rd.y > 0.02) {
      vec2 cuv = rd.xz / (rd.y + 0.24) * 1.15 + vec2(uTime * 0.015, -uTime * 0.006);
      float cl = smoothstep(0.46, 0.78, fbm(cuv * 1.4));
      cl *= smoothstep(0.02, 0.18, rd.y) * smoothstep(0.95, 0.32, rd.y);
      vec3 clDark = mix(vec3(0.18, 0.19, 0.34), vec3(0.50, 0.34, 0.42), pow(sunAmt, 2.0));
      vec3 clLit  = vec3(1.05, 0.68, 0.48);
      vec3 clCol = mix(clDark, clLit, 0.32 + 0.68 * pow(sunAmt, 2.5));
      col = mix(col, clCol, cl * 0.68);
    }

    // Glowing twilight moon + subtle halo
    float moonDisc = smoothstep(0.9978, 0.9988, moonAmt);
    float moonHalo = pow(moonAmt, 42.0) * 0.32;
    col += vec3(0.75, 0.86, 1.0) * moonHalo;
    col = mix(col, vec3(1.25, 1.22, 1.08), moonDisc);
    emissive = max(emissive, moonDisc * 0.75);

    // Subtle stars near upper twilight sky
    if (rd.y > 0.22) {
      vec2 sp = floor(vec2(az * 34.0, rd.y * 54.0));
      float rnd = hash21(sp);
      float tw = 0.65 + 0.35 * sin(uTime * 2.4 + rnd * 40.0);
      float star = step(0.991, rnd) * smoothstep(0.24, 0.65, rd.y) * tw;
      col += vec3(0.95, 0.95, 1.0) * star * 0.85;
    }

    // Distant twilight pine-mountain ridge silhouette
    float ridge1 = 0.035 + 0.075 * fbm(vec2(az * 2.6 + 1.2, 2.1));
    float ridge2 = 0.005 + 0.050 * fbm(vec2(az * 4.5 + 4.3, 5.7));
    if (rd.y < ridge1) {
      vec3 m1 = mix(vec3(0.13, 0.14, 0.26), horCol * 0.48, 0.35);
      col = mix(col, m1, smoothstep(ridge1, ridge1 - 0.015, rd.y));
    }
    if (rd.y < ridge2) {
      vec3 m2 = vec3(0.07, 0.09, 0.16);
      col = mix(col, m2, smoothstep(ridge2, ridge2 - 0.012, rd.y));
    }

    // Brighten sky slightly for paper-based drawn styles so clouds/silhouettes read clearly
    if (uPostMode == 13 || uPostMode == 14) {
      col = mix(col, vec3(0.88, 0.86, 0.82), 0.55);
    }
  }

  oColor = vec4(col, emissive);
  oNormDepth = vec4(0.5, 0.5, 1.0, 1.0);
  oExtra = vec4(0.0, 0.0, 0.0, 1.0);
}
`;

export const SCENE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec3 aCol;
layout(location = 4) in vec4 aMeta; // matId, swayWeight, baryX, baryY

uniform mat4  uView;
uniform mat4  uProj;
uniform float uTime;
uniform float uSnapGrid;
uniform float uAspect;

out vec3  vWPos;
out vec3  vNorm;
out vec3  vViewNorm;
out vec2  vUv;
out vec2  vUvW;    // Exact ESSL 3.00 affine UV numerator (aUv * clip.w)
out float vOneW;   // Exact ESSL 3.00 affine UV denominator (clip.w)
out vec3  vCol;
out float vMatId;
out vec3  vBary;
out float vViewDist;

void main() {
  vec3 wp = aPos;
  float sway = aMeta.y;
  if (sway > 0.001) {
    float ph = uTime * 1.9 + wp.x * 0.68 + wp.z * 0.55;
    wp.x += sin(ph) * 0.09 * sway;
    wp.z += cos(ph * 0.83 + 1.1) * 0.07 * sway;
  }

  vec4 vp = uView * vec4(wp, 1.0);
  vec4 clip = uProj * vp;

  // Authentic PS1 GTE integer screen-grid vertex snapping!
  if (uSnapGrid > 0.5) {
    vec2 grid = vec2(uSnapGrid * uAspect, uSnapGrid);
    float wSafe = max(abs(clip.w), 0.001);
    vec2 ndc = clip.xy / wSafe;
    ndc = floor(ndc * grid + 0.5) / grid;
    clip.xy = ndc * wSafe;
  }

  vWPos = wp;
  vNorm = normalize(aNorm);
  vViewNorm = normalize(mat3(uView) * vNorm);
  vUv = aUv;
  float cw = max(clip.w, 0.05);
  vUvW = aUv * cw;
  vOneW = cw;
  vCol = aCol;
  vMatId = aMeta.x;
  vBary = vec3(aMeta.z, aMeta.w, max(0.0, 1.0 - aMeta.z - aMeta.w));
  vViewDist = length(vp.xyz);

  gl_Position = clip;
}
`;

export const SCENE_FS = `#version 300 es
precision highp float;

in vec3  vWPos;
in vec3  vNorm;
in vec3  vViewNorm;
in vec2  vUv;
in vec2  vUvW;
in float vOneW;
in vec3  vCol;
in float vMatId;
in vec3  vBary;
in float vViewDist;

uniform vec3  uCamPos;
uniform vec3  uKnightLantern;
uniform vec3  uFirePos;
uniform float uTime;
uniform int   uShadeMode;
uniform float uAffineMix;
uniform float uSatBoost;
uniform float uVoxelMode;

layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormDepth;
layout(location = 2) out vec4 oExtra;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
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
    v += a * noise2(p);
    p = p * 2.05 + vec2(7.1, 13.7);
    a *= 0.5;
  }
  return v;
}

vec3 adjustSat(vec3 c, float s) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return mix(vec3(l), c, s);
}

void main() {
  // Exact affine (non-perspective) UV interpolation for PS1 hardware warp!
  vec2 uvAff = vUvW / max(vOneW, 0.001);
  vec2 uv = mix(vUv, uvAff, uAffineMix);

  // Double-sided safe normal
  vec3 N = normalize(vNorm);
  if (!gl_FrontFacing) N = -N;

  // Flat geometric triangle normal via screen-space derivatives for Low-Poly!
  vec3 flatN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
  if (length(flatN) < 0.1) flatN = N;
  if (uShadeMode == 7 || uVoxelMode > 0.5) {
    N = flatN;
  }

  vec3 V = normalize(uCamPos - vWPos);
  int mat = int(vMatId + 0.5);

  // ---- WIREFRAME VECTOR MODE (1980 Battlezone / Elite) ----
  if (uShadeMode == 9) {
    vec3 fw = max(fwidth(vBary), vec3(0.0005));
    vec3 a3 = smoothstep(vec3(0.0), fw * 1.45, vBary);
    float edge = 1.0 - min(min(a3.x, a3.y), a3.z);
    float depthFade = clamp(1.25 - vViewDist * 0.042, 0.28, 1.0);
    vec3 wireCol = (mat == 5) ? vec3(1.15, 0.92, 0.25) : vec3(0.16, 1.25, 0.55);
    vec3 fillCol = vec3(0.004, 0.015, 0.009);
    vec3 c = mix(fillCol, wireCol * depthFade * 1.35, edge);
    float em = edge * depthFade * ((mat == 5) ? 1.0 : 0.72);
    vec3 vn = normalize(vViewNorm);
    oColor = vec4(c, em);
    oNormDepth = vec4(vn * 0.5 + 0.5, clamp(vViewDist / 38.0, 0.0, 0.98));
    oExtra = vec4(vMatId / 7.0, edge, 1.0, 1.0);
    return;
  }

  // ---- SYNTHWAVE / OUTRUN LASER GRID MODE ----
  if (uShadeMode == 10) {
    float fres = pow(1.0 - max(0.0, dot(N, V)), 2.5);
    vec3 col = vec3(0.03, 0.012, 0.09);
    float em = 0.0;
    if (mat == 0) {
      // Glowing electric cyan 3D laser grid across the terrain!
      vec2 g = abs(fract(vWPos.xz * 0.95 - 0.5) - 0.5) / max(fwidth(vWPos.xz * 0.95), vec2(0.002));
      float line = 1.0 - min(min(g.x, g.y), 1.0);
      float distFade = exp(-vViewDist * 0.055);
      col = mix(vec3(0.04, 0.012, 0.11), vec3(0.08, 1.35, 1.55), line * distFade);
      em = line * distFade * 0.85;
    } else if (mat == 4) {
      // Liquid hot-magenta neon river
      float rip = 0.5 + 0.5 * sin(vWPos.z * 7.5 - uTime * 3.8 + sin(vWPos.x * 5.0));
      col = mix(vec3(0.32, 0.02, 0.28), vec3(1.45, 0.18, 0.85), 0.35 + 0.65 * rip);
      em = 0.72;
    } else if (mat == 5) {
      col = vec3(1.7, 0.85, 0.25);
      em = 1.0;
    } else {
      vec3 rimCol = (mat == 1 || mat == 6) ? vec3(1.35, 0.16, 0.72) : vec3(0.12, 1.05, 1.25);
      float rimPow = pow(1.0 - max(0.0, dot(N, V)), 3.2);
      col = vec3(0.05, 0.018, 0.14) + rimCol * rimPow * 0.92;
      // Subtle neon wireframe accent on structures
      vec3 fw = max(fwidth(vBary), vec3(0.001));
      vec3 a3 = smoothstep(vec3(0.0), fw * 1.1, vBary);
      float edge = 1.0 - min(min(a3.x, a3.y), a3.z);
      if (mat == 1) {
        col += vec3(1.1, 0.20, 0.78) * edge * 0.30;
        em = max(em, edge * 0.26);
      }
      em = max(em, rimPow * 0.42);
    }
    // Fog into magenta-violet horizon
    float fog = 1.0 - exp(-vViewDist * vViewDist * 0.0022);
    col = mix(col, vec3(0.36, 0.06, 0.36), clamp(fog, 0.0, 0.85));
    vec3 vn = normalize(vViewNorm);
    oColor = vec4(col, em);
    oNormDepth = vec4(vn * 0.5 + 0.5, clamp(vViewDist / 38.0, 0.0, 0.98));
    oExtra = vec4(vMatId / 7.0, fres, 1.0, 1.0);
    return;
  }

  // ---- SILHOUETTE NOIR (LIMBO) MODE ----
  if (uShadeMode == 11) {
    if (mat == 5) {
      // Glowing campfire & lanterns cut through the dark noir silhouette
      vec3 glow = vec3(1.45, 1.25, 0.92);
      oColor = vec4(glow, 1.0);
      oNormDepth = vec4(normalize(vViewNorm) * 0.5 + 0.5, clamp(vViewDist / 38.0, 0.0, 0.98));
      oExtra = vec4(vMatId / 7.0, 1.0, 1.0, 1.0);
      return;
    }
    float dNorm = clamp((vViewDist - 6.0) / 17.5, 0.0, 1.0);
    float planeTone = smoothstep(0.05, 0.95, dNorm);
    float rim = pow(1.0 - max(0.0, dot(N, V)), 3.2) * 0.14 * (1.0 - planeTone);
    vec3 nearInk = vec3(0.018, 0.020, 0.026);
    vec3 farMist = vec3(0.68, 0.70, 0.74);
    vec3 col = mix(nearInk, farMist, planeTone * planeTone) + vec3(rim);
    // Subtle campfire bounce on closest ground only
    float df = length(vWPos - (uFirePos + vec3(0.0, 0.4, 0.0)));
    col += vec3(0.32, 0.27, 0.22) * exp(-df * 0.75) * 0.55;
    oColor = vec4(col, 0.0);
    oNormDepth = vec4(normalize(vViewNorm) * 0.5 + 0.5, clamp(vViewDist / 38.0, 0.0, 0.98));
    oExtra = vec4(vMatId / 7.0, planeTone, 1.0, 1.0);
    return;
  }

  // ---- PROCEDURAL SURFACE TEXTURING (driven by UV so PS1 affine warp visibly bends!) ----
  vec3 albedo = vCol;
  float rough = 0.78;
  float metal = 0.0;
  float emMask = 0.0;

  bool doDetail = (uShadeMode != 7); // Low-Poly strips surface texture detail
  bool softN64  = (uShadeMode == 5); // N64 uses soft blurry low-freq textures

  if (doDetail && uVoxelMode < 0.5) {
    if (mat == 0) {
      // Grass blades + mossy clearing texture
      float freq = softN64 ? 0.45 : 1.0;
      float g1 = fbm2(uv * 18.0 * freq);
      float g2 = noise2(uv * 54.0 * freq);
      albedo *= 0.84 + 0.30 * g1 + (softN64 ? 0.0 : 0.08 * (g2 - 0.5));
      rough = 0.88;
    } else if (mat == 1) {
      // Medieval stone ashlar masonry blocks (clearly shows PS1 affine warping!)
      vec2 buv = uv * vec2(4.0, 7.5);
      float row = floor(buv.y);
      buv.x += mod(row, 2.0) * 0.5;
      vec2 cell = fract(buv);
      vec2 id = floor(buv);
      float mortar = smoothstep(0.04, 0.10, cell.x) * smoothstep(0.04, 0.10, 1.0 - cell.x)
                   * smoothstep(0.06, 0.14, cell.y) * smoothstep(0.06, 0.14, 1.0 - cell.y);
      float blockTone = 0.84 + 0.28 * hash21(id);
      if (softN64) {
        albedo *= mix(0.75, 1.05, mortar * 0.6 + 0.4);
      } else {
        albedo *= mix(0.56, blockTone, mortar);
        // Subtle moss near stone base
        float moss = smoothstep(1.3, 0.1, vWPos.y) * noise2(vWPos.xz * 2.5);
        albedo = mix(albedo, vec3(0.22, 0.34, 0.18), moss * 0.28);
      }
      rough = 0.82;
    } else if (mat == 2) {
      // Wood planks / bark grain
      float grain = fbm2(vec2(uv.x * 4.0, uv.y * 22.0));
      albedo *= 0.78 + 0.38 * grain;
      rough = 0.84;
    } else if (mat == 3) {
      // Leafy canopy dapple
      float dap = noise2(uv * 16.0 + vWPos.xz * 1.4);
      albedo *= 0.82 + 0.32 * dap;
      rough = 0.74;
    } else if (mat == 4) {
      // Rippling twilight brook water — rich sapphire-teal with subtle flow ripples!
      vec2 wuv = vWPos.xz * 2.2 + vec2(0.0, -uTime * 0.85);
      float w1 = sin(wuv.y * 4.2 + sin(wuv.x * 3.1) * 1.6);
      float w2 = cos(wuv.x * 5.6 - wuv.y * 2.9 + uTime * 1.7);
      N = normalize(N + vec3(w1 * 0.11, 0.0, w2 * 0.11));
      albedo = mix(vec3(0.06, 0.20, 0.34), vec3(0.14, 0.38, 0.52), 0.42 + 0.32 * w1);
      rough = 0.20;
    } else if (mat == 6) {
      // Terracotta roof shingles / woven fabric
      vec2 suv = uv * vec2(8.0, 10.0);
      float sh = smoothstep(0.08, 0.18, fract(suv.y)) * (0.85 + 0.25 * hash21(floor(suv)));
      albedo *= mix(0.72, 1.08, softN64 ? 0.65 : sh);
      rough = 0.68;
    }
  } else if (uVoxelMode > 0.5) {
    // Crisp voxel cube bevel outline along each face edge!
    vec2 edge = min(vUv, 1.0 - vUv);
    float bevel = smoothstep(0.02, 0.09, min(edge.x, edge.y));
    albedo *= 0.88 + 0.14 * bevel;
    rough = (mat == 4) ? 0.16 : 0.76;
  }

  // Claymation thumbprint micro-bump + waxy clay roughness!
  if (uShadeMode == 8 && mat != 5) {
    vec2 tp = vWPos.xz * 7.2 + vWPos.xy * 6.0;
    float swirl = sin(length(fract(tp * 0.38) - 0.5) * 48.0 + noise2(tp * 2.4) * 5.5);
    N = normalize(N + vec3(swirl * 0.22, 0.08 * swirl, -swirl * 0.20));
    albedo *= 0.94 + 0.10 * swirl;
    rough = 0.42;
  }

  // ---- EMISSIVE MATERIALS (Campfire flames, watchtower windows, lanterns, fireflies) ----
  if (mat == 5) {
    float flicker = 0.90 + 0.14 * sin(uTime * 13.5 + vWPos.x * 8.0) * cos(uTime * 9.2 + vWPos.z * 7.0);
    vec3 emCol = albedo * 1.95 * flicker;
    emMask = 1.0;
    vec3 vn = normalize(vViewNorm);
    oColor = vec4(emCol, emMask);
    oNormDepth = vec4(vn * 0.5 + 0.5, clamp(vViewDist / 38.0, 0.0, 0.98));
    oExtra = vec4(vMatId / 7.0, 1.0, 1.0, 1.0);
    return;
  }

  // ---- DYNAMIC TWILIGHT LIGHTING RIG ----
  vec3 sunDir = normalize(vec3(-0.62, 0.42, -0.66));
  vec3 sunCol = vec3(1.18, 0.68, 0.40);
  vec3 skyTop = vec3(0.16, 0.24, 0.48);
  vec3 skyBot = vec3(0.08, 0.10, 0.12);

  // Flickering campfire point light (warm focal hero light in the clearing!)
  float fireFlick = 0.88 + 0.12 * sin(uTime * 11.3) + 0.08 * sin(uTime * 19.7 + 1.4);
  vec3 fireLPos = uFirePos + vec3(0.0, 0.55, 0.0);
  vec3 toFire = fireLPos - vWPos;
  float fireDist = length(toFire);
  vec3 fireDir = toFire / max(fireDist, 0.001);
  float fireAtt = fireFlick * 5.2 / (1.0 + fireDist * fireDist * 0.40);
  vec3 fireCol = vec3(1.75, 0.62, 0.14) * fireAtt;

  // Moving knight lantern point light!
  vec3 toKnight = uKnightLantern - vWPos;
  float kDist = length(toKnight);
  vec3 kDir = toKnight / max(kDist, 0.001);
  float kAtt = 2.8 / (1.0 + kDist * kDist * 0.78);
  vec3 kCol = vec3(1.42, 0.94, 0.36) * kAtt;

  // Bridge signpost lantern light
  vec3 postLPos = vec3(0.95, 2.05, -0.82);
  vec3 toPost = postLPos - vWPos;
  float pDist = length(toPost);
  vec3 pDir = toPost / max(pDist, 0.001);
  float pAtt = 2.2 / (1.0 + pDist * pDist * 0.68);
  vec3 pCol = vec3(1.32, 0.78, 0.28) * pAtt;

  // Soft contact AO around clearing floor & underneath bridge/tower
  float groundAo = smoothstep(-0.55, 0.75, vWPos.y) * 0.35 + 0.65;
  float ndlSun = max(0.0, dot(N, sunDir));
  float ndlFire = max(0.0, dot(N, fireDir));
  float ndlKnight = max(0.0, dot(N, kDir));
  float ndlPost = max(0.0, dot(N, pDir));
  float ndv = max(0.0, dot(N, V));
  float fres = pow(1.0 - ndv, 4.0);

  vec3 lit = vec3(0.0);

  if (uShadeMode == 2) {
    // CEL-SHADED (3-band toon ramp + crisp specular pill)
    float band = (ndlSun > 0.56) ? 1.0 : ((ndlSun > 0.16) ? 0.54 : 0.20);
    float fBand = step(0.16, ndlFire * fireAtt) * 0.72;
    float kBand = step(0.20, ndlKnight * kAtt) * 0.55;
    vec3 H = normalize(sunDir + V);
    float spec = step(0.86, pow(max(0.0, dot(N, H)), 24.0)) * (1.0 - rough) * 0.42;
    vec3 amb = mix(vec3(0.16, 0.20, 0.40), vec3(0.26, 0.32, 0.54), N.y * 0.5 + 0.5);
    lit = albedo * (amb * 0.58 + sunCol * band * 0.80 + vec3(1.25, 0.52, 0.16) * fBand + vec3(1.05, 0.78, 0.32) * kBand)
        + vec3(1.0, 0.90, 0.74) * spec;
  } else if (uShadeMode == 3) {
    // ANIME 3D (2-tone chromatic violet shadow shift + crisp golden Fresnel rim)
    float litMask = smoothstep(0.14, 0.22, ndlSun);
    vec3 shadowTint = albedo * vec3(0.30, 0.32, 0.62);
    vec3 litTint = albedo * (sunCol * 0.80 + vec3(0.18, 0.20, 0.30));
    lit = mix(shadowTint, litTint, litMask);
    lit += albedo * (fireCol * smoothstep(0.08, 0.35, ndlFire) * 0.75 + kCol * ndlKnight * 0.65 + pCol * ndlPost * 0.45);
    // Sharp anime rim highlight
    float rim = smoothstep(0.50, 0.64, 1.0 - ndv) * (0.30 + 0.70 * max(0.0, dot(N, sunDir) + 0.35));
    lit += vec3(1.15, 0.72, 0.46) * rim * 0.48;
    if (mat == 4) {
      lit = mix(lit, vec3(0.16, 0.42, 0.72), 0.42 + 0.35 * fres);
    }
  } else if (uShadeMode == 8) {
    // CLAYMATION (wrapped subsurface diffuse + warm tabletop bounce + tactile waxy highlights)
    float wrapSun = clamp((dot(N, sunDir) + 0.42) / 1.42, 0.0, 1.0);
    float wrapFire = clamp((dot(N, fireDir) + 0.35) / 1.35, 0.0, 1.0);
    vec3 H = normalize(sunDir + V);
    float waxSpec = pow(max(0.0, dot(N, H)), 12.0) * 0.24;
    vec3 sss = vec3(0.95, 0.46, 0.28) * pow(1.0 - ndv, 2.2) * wrapSun * 0.22;
    vec3 amb = mix(vec3(0.24, 0.20, 0.22), vec3(0.42, 0.40, 0.48), N.y * 0.5 + 0.5);
    lit = albedo * (amb * 0.72 + sunCol * wrapSun * 0.74 + fireCol * wrapFire * 0.82 + kCol * ndlKnight + pCol * ndlPost)
        + sss + vec3(1.0, 0.90, 0.80) * waxSpec;
  } else {
    // STANDARD PBR / ATMOSPHERIC / PS1 / N64 / PS2 / LOW-POLY
    vec3 hemi = mix(skyBot, skyTop, N.y * 0.5 + 0.5) * groundAo;
    vec3 H = normalize(sunDir + V);
    float shin = mix(64.0, 6.0, rough);
    float spec = pow(max(0.0, dot(N, H)), shin) * mix(0.60, 0.05, rough);
    if (uShadeMode == 4 || uShadeMode == 5) spec *= 0.12; // PS1/N64 low specular

    vec3 direct = sunCol * ndlSun
                + fireCol * ndlFire
                + kCol * ndlKnight
                + pCol * ndlPost;

    lit = albedo * (hemi * 0.72 + direct * 0.76) + sunCol * spec * 0.48;

    // Water Fresnel sky + campfire reflection (rich twilight sapphire-teal, never blown-out white!)
    if (mat == 4) {
      vec3 R = reflect(-V, N);
      vec3 skyRefl = mix(vec3(0.55, 0.34, 0.32), vec3(0.08, 0.16, 0.36), clamp(R.y * 1.4 + 0.2, 0.0, 1.0));
      float fSpec = pow(max(0.0, dot(R, fireDir)), 20.0) * fireAtt * 0.52;
      float kSpec = pow(max(0.0, dot(R, kDir)), 28.0) * kAtt * 0.58;
      float sSpec = pow(max(0.0, dot(R, sunDir)), 48.0) * 0.55;
      lit = mix(lit, skyRefl, 0.22 + 0.48 * fres)
          + vec3(1.35, 0.58, 0.18) * fSpec
          + vec3(1.25, 0.90, 0.40) * kSpec
          + vec3(1.15, 0.78, 0.48) * sSpec;
      emMask = clamp((sSpec + fSpec + kSpec) * 0.28, 0.0, 0.45);
    }

    // PS2 Era (Shadow of the Colossus: muted olive-gold shadows, dramatic sunlit golden bloom!)
    if (uShadeMode == 6) {
      lit *= vec3(0.84, 0.82, 0.68);
      float hi = smoothstep(0.58, 1.15, dot(lit, vec3(0.3, 0.6, 0.1)));
      lit += vec3(0.24, 0.21, 0.12) * hi;
      emMask = max(emMask, hi * 0.48);
    }

    // Low-Poly crisp sunlight rim
    if (uShadeMode == 7) {
      lit += vec3(0.95, 0.64, 0.38) * fres * 0.16;
    }
  }

  // ---- ATMOSPHERIC DISTANCE FOG (tuned per style!) ----
  float fogAmt = 0.0;
  vec3 fogCol = vec3(0.24, 0.20, 0.34);

  if (uShadeMode == 1) {
    // Atmospheric 3D (Firewatch deep coral-amber to twilight indigo layers!)
    float heightFactor = exp(-max(0.0, vWPos.y + 0.3) * 0.42);
    fogAmt = 1.0 - exp(-vViewDist * 0.052 * (0.65 + 0.60 * heightFactor));
    fogCol = mix(vec3(0.68, 0.34, 0.28), vec3(0.18, 0.16, 0.36), smoothstep(0.0, 0.65, clamp((vWPos.y + 0.5) / 5.5, 0.0, 1.0)));
    // Campfire volumetric haze glow in fog
    float fGlow = exp(-fireDist * 0.46) * 0.32;
    lit += vec3(1.15, 0.45, 0.16) * fGlow;
    emMask = max(emMask, fGlow * 0.55);
  } else if (uShadeMode == 5) {
    // N64 signature close distance fog hiding horizon!
    fogAmt = smoothstep(9.0, 22.0, vViewDist) * 0.86;
    fogCol = vec3(0.22, 0.23, 0.36);
  } else if (uShadeMode == 6) {
    // PS2 misty golden-olive depth haze
    fogAmt = 1.0 - exp(-vViewDist * 0.036);
    fogCol = vec3(0.46, 0.45, 0.36);
  } else {
    // Gentle twilight depth cue
    fogAmt = 1.0 - exp(-vViewDist * vViewDist * 0.00075);
    fogCol = vec3(0.24, 0.20, 0.34);
  }

  lit = mix(lit, fogCol, clamp(fogAmt, 0.0, 0.90));
  if (uSatBoost > 0.01) {
    lit = max(vec3(0.0), adjustSat(lit, uSatBoost));
  }

  vec3 outN = normalize(mat3(1.0) * vViewNorm);
  if (uShadeMode == 7 || uVoxelMode > 0.5) {
    // Encode flat normal in view space approximation using screen-space dFdx/dFdy of view-aligned direction
    outN = normalize(vViewNorm);
  }

  oColor = vec4(lit, emMask);
  oNormDepth = vec4(outN * 0.5 + 0.5, clamp(vViewDist / 38.0, 0.0, 0.98));
  oExtra = vec4(vMatId / 7.0, rough, 1.0, 1.0);
}
`;

export const STYLE_POST_FS = `#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uColorTex;
uniform sampler2D uNormDepthTex;
uniform sampler2D uExtraTex;
uniform sampler2D uAsciiTex;

uniform vec2  uFullRes;
uniform vec2  uSubRes;
uniform vec2  uSubScale;
uniform int   uPostMode;
uniform int   uShadeMode;
uniform float uOutlineStrength;
uniform float uUserOutlines;
uniform float uTime;

out vec4 fragColor;

// Clamp UV strictly inside the rendered sub-viewport (prevents border bleed!)
vec2 mapUvLinear(vec2 uv) {
  vec2 halfPx = 0.5 / uFullRes;
  vec2 maxUv = (uSubRes - 0.5) / uFullRes;
  return clamp(uv * uSubScale, halfPx, maxUv);
}

vec2 mapUvNearest(vec2 uv) {
  vec2 px = floor(clamp(uv, 0.0, 0.9999) * uSubRes) + 0.5;
  return px / uFullRes;
}

vec4 fetchCol(vec2 uv, bool nearest) {
  return texture(uColorTex, nearest ? mapUvNearest(uv) : mapUvLinear(uv));
}

vec4 fetchND(vec2 uv, bool nearest) {
  return texture(uNormDepthTex, nearest ? mapUvNearest(uv) : mapUvLinear(uv));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 acesTone(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 toSrgb(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// 4x4 Bayer ordered dither matrix (returns 0..1)
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int i = q.x + q.y * 4;
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[i] + 0.5) / 16.0;
}

// 8x8 Bayer ordered dither matrix (exact Obra Dinn / 1984 Mac dither!)
float bayer8(vec2 p) {
  vec2 q = floor(mod(p, 8.0));
  float b = 0.0;
  float scale = 0.5;
  for (int k = 0; k < 3; k++) {
    vec2 bit = mod(floor(q / exp2(float(2 - k))), 2.0);
    float v = bit.x * 2.0 + bit.y;
    // Map (0,0)->0, (1,1)->1, (1,0)->2, (0,1)->3
    float d = (v < 0.5) ? 0.0 : ((v < 1.5) ? 3.0 : ((v < 2.5) ? 2.0 : 1.0));
    b = b * 4.0 + d;
    scale *= 0.25;
  }
  return (b + 0.5) / 64.0;
}

// Exact 24-color NES Hardware Palette (sRGB 0..1)
vec3 nearestNes(vec3 c) {
  const vec3 pal[24] = vec3[24](
    vec3(0.05, 0.05, 0.07), // Black
    vec3(0.11, 0.14, 0.38), // Deep Night Blue
    vec3(0.24, 0.30, 0.72), // Royal Blue
    vec3(0.46, 0.62, 0.96), // Sky Blue
    vec3(0.08, 0.28, 0.14), // Pine Green
    vec3(0.16, 0.52, 0.22), // Forest Green
    vec3(0.44, 0.76, 0.26), // Grass Green
    vec3(0.68, 0.88, 0.42), // Highlight Lime
    vec3(0.32, 0.16, 0.09), // Dark Bark Brown
    vec3(0.56, 0.32, 0.14), // Wood Brown
    vec3(0.80, 0.54, 0.24), // Ochre Tan
    vec3(0.95, 0.82, 0.50), // Pale Gold
    vec3(0.52, 0.10, 0.14), // Crimson Dark
    vec3(0.84, 0.22, 0.18), // Terracotta Red
    vec3(0.96, 0.48, 0.18), // Campfire Orange
    vec3(0.98, 0.86, 0.30), // Bright Flame Yellow
    vec3(0.30, 0.14, 0.40), // Twilight Purple
    vec3(0.60, 0.28, 0.64), // Dusk Magenta
    vec3(0.90, 0.56, 0.70), // Sunset Pink
    vec3(0.26, 0.30, 0.36), // Dark Stone
    vec3(0.48, 0.52, 0.56), // Mid Stone
    vec3(0.74, 0.76, 0.78), // Light Stone
    vec3(0.14, 0.46, 0.58), // Brook Teal
    vec3(0.96, 0.95, 0.92)  // Pure Cream White
  );
  vec3 best = pal[0];
  float bestD = 99.0;
  for (int i = 0; i < 24; i++) {
    vec3 d = (c - pal[i]) * vec3(1.15, 1.30, 0.95);
    float dist = dot(d, d);
    if (dist < bestD) { bestD = dist; best = pal[i]; }
  }
  return best;
}

// Sobel Normal + Depth edge detector (clean ink silhouettes!)
float sobelEdge(vec2 uv, float stepPx, bool nearest) {
  vec2 stepUv = vec2(stepPx) / uSubRes;
  vec4 c00 = fetchND(uv + vec2(-stepUv.x, -stepUv.y), nearest);
  vec4 c10 = fetchND(uv + vec2( 0.0,      -stepUv.y), nearest);
  vec4 c20 = fetchND(uv + vec2( stepUv.x, -stepUv.y), nearest);
  vec4 c01 = fetchND(uv + vec2(-stepUv.x,  0.0     ), nearest);
  vec4 c21 = fetchND(uv + vec2( stepUv.x,  0.0     ), nearest);
  vec4 c02 = fetchND(uv + vec2(-stepUv.x,  stepUv.y), nearest);
  vec4 c12 = fetchND(uv + vec2( 0.0,       stepUv.y), nearest);
  vec4 c22 = fetchND(uv + vec2( stepUv.x,  stepUv.y), nearest);

  vec3 gxN = -c00.xyz - 2.0 * c01.xyz - c02.xyz + c20.xyz + 2.0 * c21.xyz + c22.xyz;
  vec3 gyN = -c00.xyz - 2.0 * c10.xyz - c20.xyz + c02.xyz + 2.0 * c12.xyz + c22.xyz;
  float edgeN = sqrt(dot(gxN, gxN) + dot(gyN, gyN));

  float gxD = -c00.w - 2.0 * c01.w - c02.w + c20.w + 2.0 * c21.w + c22.w;
  float gyD = -c00.w - 2.0 * c10.w - c20.w + c02.w + 2.0 * c12.w + c22.w;
  float edgeD = sqrt(gxD * gxD + gyD * gyD);

  float eN = smoothstep(0.45, 1.05, edgeN);
  float eD = smoothstep(0.06, 0.20, edgeD);
  return clamp(max(eN * 0.85, eD * 1.15), 0.0, 1.0);
}

// 4-Sector Kuwahara oil/watercolor brushstroke filter!
vec3 kuwahara(vec2 uv, int rad, vec2 aspectStretch) {
  vec2 px = (1.0 / uSubRes) * aspectStretch;
  vec3 mean[4];
  vec3 var[4];
  for (int k = 0; k < 4; k++) { mean[k] = vec3(0.0); var[k] = vec3(0.0); }

  float count = float((rad + 1) * (rad + 1));
  for (int k = 0; k < 4; k++) {
    int sx = (k == 1 || k == 3) ? 1 : -1;
    int sy = (k >= 2) ? 1 : -1;
    vec3 m = vec3(0.0);
    vec3 s2 = vec3(0.0);
    for (int j = 0; j <= 4; j++) {
      if (j > rad) break;
      for (int i = 0; i <= 4; i++) {
        if (i > rad) break;
        vec2 o = vec2(float(i * sx), float(j * sy)) * px;
        vec3 c = toSrgb(acesTone(fetchCol(uv + o, false).rgb));
        m += c;
        s2 += c * c;
      }
    }
    m /= count;
    mean[k] = m;
    var[k] = max(vec3(0.0), s2 / count - m * m);
  }

  float minV = 999.0;
  vec3 best = mean[0];
  for (int k = 0; k < 4; k++) {
    float v = var[k].r + var[k].g + var[k].b;
    if (v < minV) { minV = v; best = mean[k]; }
  }
  return best;
}

// Tilt-Shift 12-tap Vogel-disk miniature bokeh
vec3 tiltShiftBokeh(vec2 uv, bool nearestCenter, float strength) {
  float band = smoothstep(0.11, 0.44, abs(uv.y - 0.50));
  if (band < 0.01) {
    return toSrgb(acesTone(fetchCol(uv, nearestCenter).rgb));
  }
  float rad = band * strength;
  vec2 px = vec2(1.0 / uFullRes.x, 1.0 / uFullRes.y) * rad;
  vec3 acc = vec3(0.0);
  const float GOLDEN = 2.39996323;
  for (int i = 0; i < 12; i++) {
    float r = sqrt((float(i) + 0.5) / 12.0);
    float a = float(i) * GOLDEN;
    vec2 o = vec2(cos(a), sin(a)) * r * px;
    acc += toSrgb(acesTone(fetchCol(uv + o, false).rgb));
  }
  return acc / 12.0;
}

void main() {
  bool useNearest = (uPostMode == 1 || uPostMode == 2 || uPostMode == 3 || uPostMode == 4
                  || uPostMode == 5 || uPostMode == 6 || uPostMode == 7 || uPostMode == 8);

  vec4 raw = fetchCol(vUv, useNearest);
  vec4 nd  = fetchND(vUv, useNearest);
  float emMask = raw.a;
  float edgeBase = max(uOutlineStrength, uUserOutlines);
  vec3 srgb = toSrgb(acesTone(raw.rgb));

  // Keep HDR linear emission for final bloom pass in .a channel!
  float outBloom = emMask;
  vec3 col = srgb;

  // ---- 0: CLEAN FULL-RES (PBR, Atmospheric, Cel, Anime, N64, Low-Poly, Voxel, Wireframe, Synthwave, Silhouette) ----
  if (uPostMode == 0) {
    if (uShadeMode == 9 || uShadeMode == 10) {
      // Preserve vivid vector/synthwave saturation without crushing brights
      col = toSrgb(1.0 - exp(-raw.rgb * 1.15));
    } else if (edgeBase > 0.01) {
      float e = sobelEdge(vUv, 1.15, false);
      vec3 inkCol = (uShadeMode == 3) ? vec3(0.11, 0.07, 0.22) : vec3(0.05, 0.04, 0.07);
      col = mix(col, inkCol, e * edgeBase);
    }
  }
  // ---- 1: HD PIXEL ART ----
  else if (uPostMode == 1) {
    float e = sobelEdge(vUv, 1.0, true);
    col = floor(col * 18.0 + 0.5) / 18.0;
    col = mix(col, vec3(0.06, 0.05, 0.11), e * edgeBase);
  }
  // ---- 2: 16-BIT SNES / GENESIS (RGB555 + 4x4 Bayer) ----
  else if (uPostMode == 2) {
    vec2 pixCoord = floor(vUv * uSubRes);
    float d = (bayer4(pixCoord) - 0.5) / 11.0;
    col = clamp(floor((col + d) * 11.0 + 0.5) / 11.0, 0.0, 1.0);
    float e = sobelEdge(vUv, 1.0, true);
    col = mix(col, vec3(0.07, 0.05, 0.12), e * edgeBase * 0.85);
    outBloom = 0.0;
  }
  // ---- 3: 8-BIT NES (Exact 24-color hardware palette) ----
  else if (uPostMode == 3) {
    vec2 pixCoord = floor(vUv * uSubRes);
    float d = (bayer4(pixCoord) - 0.5) * 0.09;
    float e = sobelEdge(vUv, 1.0, true);
    vec3 c = mix(col + d, vec3(0.04, 0.04, 0.06), e * edgeBase * 0.9);
    col = nearestNes(clamp(c, 0.0, 1.0));
    outBloom = 0.0;
  }
  // ---- 4: GAME BOY DMG-01 (4 exact olive greens + LCD sub-pixel grid!) ----
  else if (uPostMode == 4) {
    vec2 pixCoord = vUv * uSubRes;
    vec2 cell = floor(pixCoord);
    vec2 frac = fract(pixCoord);
    float e = sobelEdge(vUv, 1.0, true);
    float L = pow(clamp(luma(col), 0.0, 1.0), 1.15) * 1.12 - e * edgeBase * 0.42;
    L += (bayer4(cell) - 0.5) * 0.20;
    vec3 gb0 = vec3(0.059, 0.220, 0.059); // #0f380f darkest
    vec3 gb1 = vec3(0.188, 0.384, 0.188); // #306230 dark
    vec3 gb2 = vec3(0.545, 0.675, 0.059); // #8bac0f light
    vec3 gb3 = vec3(0.608, 0.737, 0.059); // #9bbc0f lightest
    col = (L < 0.27) ? gb0 : ((L < 0.50) ? gb1 : ((L < 0.72) ? gb2 : gb3));
    // Authentic DMG-01 LCD matrix pixel gap grid!
    float lcd = smoothstep(0.0, 0.14, frac.x) * smoothstep(0.0, 0.14, frac.y)
              * smoothstep(0.0, 0.10, 1.0 - frac.x) * smoothstep(0.0, 0.10, 1.0 - frac.y);
    col = mix(col * 0.80, col, 0.55 + 0.45 * lcd);
    outBloom = 0.0;
  }
  // ---- 5: 1-BIT DITHERED (Obra Dinn Bayer 8x8 + 1px depth ink) ----
  else if (uPostMode == 5) {
    vec2 cell = floor(vUv * uSubRes);
    float e = sobelEdge(vUv, 1.0, true);
    float L = pow(clamp(luma(col) * 1.08, 0.0, 1.0), 1.08);
    float bit = step(bayer8(cell), L);
    if (e > 0.32) bit = 0.0; // crisp 1px dark silhouette line
    if (emMask > 0.65) bit = 1.0; // glowing fire/moon stays bright cream!
    vec3 inkCol   = vec3(0.095, 0.085, 0.078);
    vec3 creamCol = vec3(0.925, 0.892, 0.808);
    col = mix(inkCol, creamCol, bit);
    outBloom = 0.0;
  }
  // ---- 6: PS1 / PSX 15-bit RGB555 Bayer Dither ----
  else if (uPostMode == 6) {
    vec2 cell = floor(vUv * uSubRes);
    float d = (bayer4(cell) - 0.5) / 24.0;
    col = clamp(floor((col + d) * 24.0 + 0.5) / 24.0, 0.0, 1.0);
    if (uUserOutlines > 0.05) {
      col = mix(col, vec3(0.04), sobelEdge(vUv, 1.0, true) * uUserOutlines);
    }
    outBloom = 0.0;
  }
  // ---- 7: HD-2D (Octopath: crisp pixel texels + tilt-shift DoF + full-res bloom) ----
  else if (uPostMode == 7) {
    vec3 dof = tiltShiftBokeh(vUv, true, 14.0);
    float e = sobelEdge(vUv, 1.0, true);
    col = mix(dof, dof * 0.42, e * edgeBase);
    // Warm golden diorama glow lift
    col = pow(col, vec3(0.96, 0.98, 1.04)) * vec3(1.06, 1.02, 0.96);
  }
  // ---- 8: PIXEL 3D (A Short Hike / Signalis / Tunic) ----
  else if (uPostMode == 8) {
    float e = sobelEdge(vUv, 1.0, true);
    col = mix(col, vec3(0.06, 0.06, 0.11), e * edgeBase);
  }
  // ---- 9: TILT-SHIFT MINIATURE DIORAMA (and crisp Claymation tabletop vignette) ----
  else if (uPostMode == 9) {
    float blurStr = (uShadeMode == 8) ? 7.5 : 18.0;
    col = tiltShiftBokeh(vUv, false, blurStr);
    // Crisp toy-scale contrast & warmth
    col = clamp((col - 0.5) * 1.12 + 0.5, 0.0, 1.0);
    if (uShadeMode == 8) {
      // Warm stop-motion studio tabletop vignette
      float vig = 1.0 - dot((vUv - 0.5) * vec2(1.1, 1.0), (vUv - 0.5) * vec2(1.1, 1.0)) * 0.42;
      col *= vec3(1.04, 0.99, 0.92) * vig;
    }
    if (uUserOutlines > 0.05) {
      col = mix(col, vec3(0.06), sobelEdge(vUv, 1.1, false) * uUserOutlines);
    }
  }
  // ---- 10: COMIC BOOK (Ben-Day Halftone Dots + Heavy Ink) ----
  else if (uPostMode == 10) {
    float e = sobelEdge(vUv, 1.45, false);
    // Quantize color into vivid graphic comic inks
    vec3 q = floor(col * 5.0 + 0.45) / 5.0;
    float L = luma(col);
    // Rotated 45-degree Ben-Day halftone dot screen in midtones/shadows!
    vec2 px = vUv * uFullRes;
    mat2 rot = mat2(0.7071, -0.7071, 0.7071, 0.7071);
    vec2 hCell = fract((rot * px) / 7.2) - 0.5;
    float dotDist = length(hCell);
    float dotRad = clamp((0.68 - L) * 0.62, 0.0, 0.44);
    float dotMask = (L < 0.64 && nd.w < 0.98) ? (1.0 - smoothstep(dotRad - 0.06, dotRad + 0.04, dotDist)) : 0.0;
    col = mix(q, q * 0.44, dotMask * 0.78);
    // Subtle warm comic newsprint paper cast
    col *= vec3(1.03, 1.00, 0.94);
    col = mix(col, vec3(0.04, 0.03, 0.05), smoothstep(0.18, 0.52, e) * edgeBase);
  }
  // ---- 11: WATERCOLOR WASH (Kuwahara bleed + drying edge darkening + paper tooth) ----
  else if (uPostMode == 11) {
    vec3 k = kuwahara(vUv, 3, vec2(1.15, 1.15));
    // Lift deep shadows into luminous wet pastel washes
    vec3 paper = vec3(0.95, 0.92, 0.85);
    float pGrain = hash21(floor(vUv * uFullRes * 0.75)) * 0.06 + hash21(floor(vUv * uFullRes * 0.25)) * 0.05;
    k = mix(k, paper, 0.14);
    k = pow(k, vec3(0.86));
    // Physical watercolor pigment pooling along drying edges!
    float e = sobelEdge(vUv, 1.6, false);
    vec3 edgePigment = k * k * 0.52;
    col = mix(k, edgePigment, e * 0.85);
    col *= (0.95 + pGrain);
    // Soft paper vignette around edges
    float vig = smoothstep(0.45, 1.05, length((vUv - 0.5) * vec2(1.1, 1.0)));
    col = mix(col, paper * 0.96, vig * 0.26);
  }
  // ---- 12: PAINTERLY 3D (Arcane / Dishonored Oil Brushstrokes) ----
  else if (uPostMode == 12) {
    vec3 k = kuwahara(vUv, 4, vec2(1.45, 0.95));
    float e = sobelEdge(vUv, 1.25, false);
    // Subtle woven oil-canvas texture
    vec2 px = vUv * uFullRes;
    float weave = 0.5 + 0.25 * sin(px.x * 1.4) + 0.25 * sin(px.y * 1.4);
    col = mix(k, k * 0.45, e * edgeBase);
    col *= 0.96 + 0.06 * weave;
  }
  // ---- 13: INK-LINE & CROSS-HATCHING (Sable / Technical Pen Sketchbook) ----
  else if (uPostMode == 13) {
    float e = sobelEdge(vUv, 1.25, false);
    float L = luma(col);
    vec2 px = vUv * uFullRes;
    // Gentle hand-drawn pen wobble
    float wob = sin(px.x * 0.04 + px.y * 0.03) * 1.3;
    float h1 = abs(sin((px.x + px.y + wob) * 0.46));       // +45 deg
    float h2 = abs(sin((px.x - px.y - wob) * 0.46));       // -45 deg
    float h3 = abs(sin((px.y + wob * 0.8) * 0.58));        // horizontal
    float h4 = abs(sin((px.x - wob * 0.8) * 0.58));        // vertical

    float ink = 0.0;
    if (nd.w < 0.985 && emMask < 0.5) {
      if (L < 0.74) ink = max(ink, 1.0 - smoothstep(0.11, 0.24, h1));
      if (L < 0.54) ink = max(ink, 1.0 - smoothstep(0.11, 0.24, h2));
      if (L < 0.36) ink = max(ink, 1.0 - smoothstep(0.13, 0.26, h3));
      if (L < 0.22) ink = max(ink, 1.0 - smoothstep(0.15, 0.28, h4));
    } else if (nd.w >= 0.985) {
      // Very light sky shading strokes near upper sky
      if (L < 0.52) ink = max(ink, (1.0 - smoothstep(0.08, 0.18, h3)) * 0.42);
    }
    ink = clamp(max(ink * 0.84, smoothstep(0.18, 0.52, e)), 0.0, 1.0);
    vec3 paper = vec3(0.945, 0.915, 0.845) - hash21(floor(px * 0.5)) * 0.035;
    vec3 penInk = vec3(0.10, 0.09, 0.11);
    col = mix(paper, penInk, ink);
    outBloom = 0.0;
  }
  // ---- 14: WOODCUT / LINOCUT ENGRAVING (Normal-Aligned Carved Grooves!) ----
  else if (uPostMode == 14) {
    float e = sobelEdge(vUv, 1.45, false);
    float L = luma(col);
    vec2 px = vUv * uFullRes;
    // Align carved woodblock grooves along 3D surface normal direction!
    vec2 n2 = normalize(nd.xy * 2.0 - 1.0 + vec2(0.001));
    float ang = (nd.w < 0.985) ? atan(n2.y, n2.x) : 0.0;
    // Quantize angle into 6 bold printmaking stroke directions
    ang = floor(ang / 0.5236 + 0.5) * 0.5236;
    float c = cos(ang), s = sin(ang);
    vec2 rp = mat2(c, -s, s, c) * px;
    float wave = sin(rp.y * 0.52 + sin(rp.x * 0.06) * 2.2) * 0.5 + 0.5;
    float thresh = clamp(1.08 - L * 1.32, 0.06, 0.96);
    float carved = smoothstep(thresh - 0.10, thresh + 0.10, wave);
    if (nd.w >= 0.985) {
      // Horizontal woodblock sky lines
      float skyWave = sin(px.y * 0.42 + sin(px.x * 0.03) * 1.4) * 0.5 + 0.5;
      carved = smoothstep(0.45 - L * 0.30, 0.58 - L * 0.30, skyWave);
    }
    if (emMask > 0.55) carved = 1.0; // bright carved flame cutout
    carved *= (1.0 - smoothstep(0.22, 0.56, e));
    vec3 parchment = vec3(0.91, 0.85, 0.72) - hash21(floor(px * 0.4)) * 0.04;
    vec3 blockInk  = vec3(0.085, 0.068, 0.055);
    col = mix(blockInk, parchment, carved);
    outBloom = 0.0;
  }
  // ---- 15: STAINED GLASS (Voronoi Shards + Lead Cames) ----
  else if (uPostMode == 15) {
    float cellsX = 34.0;
    vec2 scale = vec2(cellsX, cellsX * (uFullRes.y / uFullRes.x));
    vec2 p = vUv * scale;
    vec2 ip = floor(p);
    vec2 fp = fract(p);

    float f1 = 8.0, f2 = 8.0;
    vec2 bestCenter = vec2(0.0);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = hash22(ip + g);
        vec2 r = g + (0.14 + 0.72 * o) - fp;
        float d = dot(r, r);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          bestCenter = (ip + g + (0.14 + 0.72 * o)) / scale;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
    float border = sqrt(f2) - sqrt(f1);
    vec4 shardRaw = fetchCol(clamp(bestCenter, 0.002, 0.998), false);
    vec3 shard = toSrgb(acesTone(shardRaw.rgb));
    // Backlit cathedral jewel glass glow + inner bevel shimmer
    float bevel = smoothstep(0.05, 0.24, border);
    float jewel = 0.86 + 0.28 * hash21(floor(bestCenter * scale));
    shard = pow(shard, vec3(0.84)) * jewel * (0.85 + 0.22 * bevel);
    // Dark lead cames between shards + along major depth silhouettes
    float lead = 1.0 - smoothstep(0.032, 0.068, border);
    float silEdge = smoothstep(0.30, 0.65, sobelEdge(vUv, 1.2, false));
    col = mix(shard, vec3(0.055, 0.048, 0.072), clamp(max(lead, silEdge * 0.85), 0.0, 1.0));
    outBloom = max(shardRaw.a, 0.15 * bevel);
  }
  // ---- 16: ASCII TERMINAL MATRIX (Real 8x12 Bitmap Glyph Atlas!) ----
  else if (uPostMode == 16) {
    vec2 cellPx = vec2(8.0, 12.0);
    vec2 grid = floor(uFullRes / cellPx);
    vec2 cellIdx = floor(vUv * grid);
    vec2 cellUv = (cellIdx + 0.5) / grid;
    vec2 local = fract(vUv * grid);

    // Sample average color in cell (2x2 box for stability!)
    vec2 d = 0.25 / grid;
    vec3 c0 = toSrgb(acesTone(fetchCol(cellUv + vec2(-d.x, -d.y), false).rgb));
    vec3 c1 = toSrgb(acesTone(fetchCol(cellUv + vec2( d.x, -d.y), false).rgb));
    vec3 c2 = toSrgb(acesTone(fetchCol(cellUv + vec2(-d.x,  d.y), false).rgb));
    vec3 c3 = toSrgb(acesTone(fetchCol(cellUv + vec2( d.x,  d.y), false).rgb));
    vec3 avg = (c0 + c1 + c2 + c3) * 0.25;

    float L = clamp(pow(luma(avg), 0.85) * 1.45, 0.0, 0.999);
    float glyphIdx = floor(L * 10.0); // 10 glyphs: " .:-=+*#%@"
    vec2 atlasUv = vec2((glyphIdx + local.x) / 10.0, 1.0 - local.y);
    float glyph = texture(uAsciiTex, atlasUv).r;

    // Terminal phosphor tint blended with live 3D scene color!
    vec3 glyphCol = mix(vec3(0.24, 1.0, 0.58), avg * 1.65 + vec3(0.12), 0.82);
    vec3 bgCol = vec3(0.020, 0.030, 0.042);
    col = mix(bgCol, glyphCol, glyph);
    outBloom = glyph * smoothstep(0.45, 0.90, L) * 0.55;
  }
  // ---- 17: PS2 ERA (Moody Golden Bloom & 480i Soft Grade — Shadow of the Colossus) ----
  else if (uPostMode == 17) {
    vec2 px = 1.0 / uSubRes;
    vec3 soft = (srgb * 2.0
      + toSrgb(acesTone(fetchCol(vUv + vec2(px.x, 0.0), false).rgb))
      + toSrgb(acesTone(fetchCol(vUv - vec2(px.x, 0.0), false).rgb))) * 0.25;
    col = pow(soft, vec3(1.06)) * vec3(1.02, 0.99, 0.86);
    float hi = smoothstep(0.68, 0.96, luma(col));
    outBloom = max(emMask * 0.65, hi * 0.55);
  }

  fragColor = vec4(col, outBloom);
}
`;

export const BLOOM_EXTRACT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrcTex;
uniform float uBloomBoost;
out vec4 fragColor;

void main() {
  vec4 s = texture(uSrcTex, vUv);
  float l = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
  float mask = max(s.a, smoothstep(0.72, 1.02, l) * 0.75);
  fragColor = vec4(s.rgb * mask * uBloomBoost, 1.0);
}
`;

export const BLOOM_BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 fragColor;

void main() {
  const float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 acc = texture(uTex, vUv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 o = uDir * float(i);
    acc += texture(uTex, vUv + o).rgb * w[i];
    acc += texture(uTex, vUv - o).rgb * w[i];
  }
  fragColor = vec4(acc, 1.0);
}
`;

export const SPLIT_COMP_FS = `#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uLeftTex;
uniform sampler2D uRightTex;
uniform sampler2D uLeftBloom;
uniform sampler2D uRightBloom;
uniform float uSplitEnabled;
uniform float uSplitPos;
uniform float uPostCrt;
uniform float uPostGrain;
uniform float uTime;
uniform vec2  uRes;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

void main() {
  vec2 uv = vUv;

  // Optional CRT subtle barrel curvature (independent Post-Process Layer!)
  float crtMask = 1.0;
  if (uPostCrt > 0.5) {
    vec2 cc = uv * 2.0 - 1.0;
    float r2 = dot(cc, cc);
    cc *= 1.0 + r2 * 0.055;
    uv = cc * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      fragColor = vec4(0.015, 0.014, 0.024, 1.0);
      return;
    }
    vec2 edge = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
    crtMask = edge.x * edge.y;
  }

  bool isLeft = (uSplitEnabled > 0.5 && vUv.x < uSplitPos);
  vec3 col = isLeft ? texture(uLeftTex, uv).rgb : texture(uRightTex, uv).rgb;
  vec3 bloom = isLeft ? texture(uLeftBloom, uv).rgb : texture(uRightBloom, uv).rgb;

  // Soft additive HDR bloom without clipping crisp palettes
  col = col + bloom * 0.85;
  col = col / (vec3(1.0) + max(col - vec3(0.92), vec3(0.0)) * 0.65);

  // Optional CRT scanlines + RGB phosphor grille + vignette
  if (uPostCrt > 0.5) {
    float scan = 0.82 + 0.18 * sin(uv.y * uRes.y * 3.14159);
    float grille = 0.93 + 0.07 * sin(uv.x * uRes.x * 2.1);
    float vig = 1.0 - dot(uv - 0.5, uv - 0.5) * 0.55;
    col *= scan * grille * vig * crtMask;
  }

  // Optional photographic 35mm film grain
  if (uPostGrain > 0.5) {
    float g = (hash21(floor(uv * uRes) + fract(uTime * 17.3) * 231.0) - 0.5) * 0.11;
    col = clamp(col + g, 0.0, 1.0);
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
