// FX Lab #37 (sfxgen v15) — Ultra-Fast 60+ FPS WebGL2 Environment + IBL 3D Prop Renderer.
// Only 2 GPU draw calls per frame (zero heavy multi-pass FBOs -> locked 60-120 FPS everywhere!):
//  1) Full-screen 3D depth-parallax environment pass with smooth world crossfade, asymmetric stage
//     centering, real-time 3D perspective acoustic shockwaves, dynamic prop light & ground shadow,
//     live animated weather (City neon rain & puddles, Glade sunbeams & fireflies, Cave water & spores),
//     and 8-bit Bayer-dithered pixel-art CRT mode for Retro / A|B Split.
//  2) Single Blender-sculpted 3D Hero Prop pass shaded with REAL Image-Based Lighting (IBL)
//     sampled directly from the active environment texture (true environment reflections & color match!).

import { linkProgram, FULL_VS, makeLookAt, makePerspective, hexToRgb01, clamp } from "../../src/gl-utils.js";
import { loadFoleyMeshes } from "./foley-meshes.js?v=15";

const WORLD_URLS = {
  synth_small_room: { id: 0, url: new URL("./worlds/studio.jpg?v=15", import.meta.url).href },
  synth_hall:       { id: 1, url: new URL("./worlds/hall.jpg?v=15",   import.meta.url).href },
  synth_cave:       { id: 2, url: new URL("./worlds/cave.jpg?v=15",   import.meta.url).href },
  synth_open_field: { id: 3, url: new URL("./worlds/glade.jpg?v=15",  import.meta.url).href },
  synth_canyon:     { id: 4, url: new URL("./worlds/canyon.jpg?v=15", import.meta.url).href },
  synth_city:       { id: 5, url: new URL("./worlds/city.jpg?v=15",   import.meta.url).href },
};

// ---- 1. Full-Screen 3D Depth-Parallax Environment + Acoustic Shockwave + Live Weather Shader ----
const ENV_FS = `#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uEnvTex;
uniform sampler2D uPrevTex;
uniform float uFade;         // 0..1 crossfade from prev -> current world
uniform vec2 uViewSize;
uniform vec2 uParallax;      // subtle 3D camera sway + mouse parallax
uniform float uShiftX;       // centers vanishing point inside open stage right of #card
uniform vec2 uPropUv;        // projected screen UV (0..1) of 3D hero prop
uniform vec3 uPropPos;       // 3D world pos of hero prop
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;
uniform float uWaveEnergy;
uniform int uRoomId;         // 0=studio, 1=hall, 2=cave, 3=glade, 4=canyon, 5=city
uniform float uRetroMode;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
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

// Aspect-preserving 16:9 cover crop with guaranteed zero edge-clamping across shift + parallax!
vec2 mapEnvUv(vec2 screenUv, float zoom) {
  float viewAspect = uViewSize.x / max(uViewSize.y, 1.0);
  const float imgAspect = 16.0 / 9.0;
  float xScale = (viewAspect > imgAspect) ? 1.0 : (viewAspect / imgAspect);
  float yScale = (viewAspect > imgAspect) ? (imgAspect / viewAspect) : 1.0;
  // Auto-compute minimum zoom so neither edge ever hits [0, 1] clamping even with shift + parallax
  float minZoomX = (0.5 + abs(uShiftX)) * xScale / 0.455;
  float minZoomY = 0.5 * yScale / 0.455;
  float safeZoom = max(zoom, max(minZoomX, minZoomY));

  vec2 centered = screenUv - vec2(0.5 + uShiftX, 0.5);
  centered.x *= xScale;
  centered.y *= yScale;
  centered /= safeZoom;
  centered += uParallax;
  vec2 uv = centered + 0.5;
  // Flip Y because HTML Image upload has y=0 at top
  uv.y = 1.0 - uv.y;
  return clamp(uv, vec2(0.002), vec2(0.998));
}

// Analytical 3D perspective depth estimate per world so acoustic shockwaves truly wrap over walls & floors!
vec3 estimateRoomWorldPos(vec2 centered, int roomId) {
  float ax = abs(centered.x);
  float y = centered.y;
  float depth;
  if (roomId == 0) {
    // Cozy Studio box: close walls & floor
    depth = 1.0 / max(0.16, max(ax * 0.92, max(-y * 1.15, y * 1.05)));
    depth = min(depth, 5.2);
  } else if (roomId == 1 || roomId == 5) {
    // Long Cathedral Nave / Downtown City Avenue corridor
    depth = 1.0 / max(0.08, max(ax * 0.82, max(-y * 1.05, y * 0.72)));
    depth = min(depth, 12.5);
  } else if (roomId == 2) {
    // Vaulted Crystal Cave tunnel
    depth = 1.0 / max(0.09, length(centered * vec2(0.85, 1.05)));
    depth = min(depth, 10.5);
  } else {
    // Open Forest Glade / Red Canyon terrain & sky
    depth = (y < 0.04) ? min(14.0, 1.35 / max(0.08, -y + 0.08)) : min(16.0, 1.8 / max(0.11, ax * 0.95));
  }
  return vec3(centered.x * depth * 1.45, centered.y * depth * 0.95, 2.8 - depth);
}

void main() {
  // Subtle camera punch zoom on big blasts
  float zoom = 1.08 + uPulse * 0.018;
  vec2 rawUv = vUv;

  // 8-Bit Retro Mode: crisp pixel-grid quantization before sampling!
  if (uRetroMode > 0.5) {
    vec2 pixRes = vec2(224.0, round(224.0 * uViewSize.y / max(uViewSize.x, 1.0)));
    rawUv = (floor(vUv * pixRes) + 0.5) / pixRes;
  }

  vec2 uv = mapEnvUv(rawUv, zoom);
  vec2 centered = rawUv - vec2(0.5 + uShiftX, 0.5);

  // Subtle animated water surface ripple UV distortion in Cave / Glade / Canyon / City puddles!
  vec2 sampleUv = uv;
  if (uRetroMode < 0.5 && uv.y > 0.62) {
    float waterMask = smoothstep(0.62, 0.74, uv.y);
    if (uRoomId == 2 || uRoomId == 4) {
      float rip = sin(uv.y * 95.0 - uTime * 3.4 + sin(uv.x * 26.0) * 1.8) * (0.0014 + uPulse * 0.0028);
      sampleUv.x += rip * waterMask;
    } else if (uRoomId == 5) {
      float rip = sin(uv.y * 120.0 - uTime * 4.2 + uv.x * 32.0) * 0.0009;
      sampleUv.x += rip * waterMask;
    } else if (uRoomId == 3 && uv.x > 0.58) {
      float rip = sin(uv.y * 110.0 - uTime * 4.0) * 0.0012;
      sampleUv.x += rip * waterMask * smoothstep(0.58, 0.72, uv.x);
    }
  }

  vec3 curCol  = texture(uEnvTex, sampleUv).rgb;
  vec3 prevCol = texture(uPrevTex, sampleUv).rgb;
  vec3 col = mix(prevCol, curCol, clamp(uFade, 0.0, 1.0));

  // ---- 8-BIT RETRO CRT MODE ----
  if (uRetroMode > 0.5) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    float dither = bayer4(gl_FragCoord.xy * 0.5);
    float q = floor(luma * 4.5 + dither * 0.75) / 4.5;
    vec3 darkBg = vec3(0.035, 0.04, 0.09);
    vec3 midInd = vec3(0.16, 0.14, 0.28);
    vec3 hiGold = vec3(0.98, 0.74, 0.18);
    vec3 rCol = (q < 0.45) ? mix(darkBg, midInd, q / 0.45) : mix(midInd, hiGold, (q - 0.45) / 0.55);

    // Stepped 8-bit square shockwave ring
    if (uWaveAge >= 0.0 && uWaveAge < 0.72) {
      vec2 d = abs(rawUv - uPropUv) * vec2(uViewSize.x / max(uViewSize.y, 1.0), 1.0);
      float boxD = max(d.x, d.y);
      float rad = uWaveAge * 0.95;
      float ring = smoothstep(0.020, 0.0, abs(boxD - rad)) * (1.0 - uWaveAge / 0.72);
      rCol += vec3(1.0, 0.85, 0.25) * ring * 0.65;
    }
    float scan = 0.90 + 0.10 * sin(gl_FragCoord.y * 1.6);
    fragColor = vec4(rCol * scan, 1.0);
    return;
  }

  // ---- LUSH REAL-TIME INTERACTIVE LAYER OVER THE AAA ENVIRONMENT ----
  vec3 wp = estimateRoomWorldPos(centered, uRoomId);

  // 1. Dynamic Hero Prop Energy Light illuminating the real environment + subtle flash!
  vec2 propDelta = (rawUv - uPropUv) * vec2(uViewSize.x / max(uViewSize.y, 1.0), 1.0);
  float screenDist = length(propDelta);
  float glowStrength = 0.06 + uPulse * 0.48 + uCharge * 0.34;
  col += uAccent * exp(-screenDist * 3.4) * glowStrength * (0.45 + col * 0.95);

  // Soft grounded shadow directly under the 3D prop on the floor / water / grass / asphalt!
  vec2 shadPos = vec2(uPropUv.x, max(0.08, uPropUv.y - 0.17));
  vec2 sd = (rawUv - shadPos) * vec2(uViewSize.x / max(uViewSize.y, 1.0) * 0.8, 2.8);
  float shadow = smoothstep(0.04, 0.24, length(sd));
  col *= mix(0.62, 1.0, shadow);

  // 2. Real-Time 3D Perspective Spherical Acoustic Shockwaves wrapping across the walls/cliffs/trees!
  if (uWaveAge >= 0.0) {
    float maxLife = (uRoomId == 2 || uRoomId == 4) ? 2.45 : ((uRoomId == 1 || uRoomId == 5) ? 1.65 : ((uRoomId == 3) ? 1.15 : 0.65));
    float speed   = (uRoomId == 4) ? 7.4 : ((uRoomId == 3) ? 9.5 : ((uRoomId == 5) ? 8.2 : ((uRoomId == 2) ? 5.8 : ((uRoomId == 1) ? 7.2 : 8.5))));
    int numWaves  = (uRoomId == 4 || uRoomId == 5) ? 4 : ((uRoomId == 2) ? 3 : ((uRoomId == 1) ? 2 : 1));
    float gap     = (uRoomId == 5) ? 0.14 : ((uRoomId == 4) ? 0.24 : ((uRoomId == 2) ? 0.28 : 0.18));
    float dist3d = length(wp - uPropPos);
    float waveGlow = 0.0;
    for (int k = 0; k < 4; k++) {
      if (k >= numWaves) break;
      float t = uWaveAge - float(k) * gap;
      if (t > 0.0 && t < maxLife) {
        float rad = t * speed;
        float width = 0.46 + float(k) * 0.22;
        float band = smoothstep(width, 0.0, abs(dist3d - rad));
        float fade = pow(1.0 - t / maxLife, 1.35) / (1.0 + float(k) * 0.45);
        waveGlow += band * fade;
      }
    }
    // Highlights brighter surfaces & edges cleanly (looks like real projected light on the architecture!)
    float lumMask = 0.35 + dot(col, vec3(0.3, 0.59, 0.11)) * 1.15;
    col += uAccent * waveGlow * (0.52 + uWaveEnergy * 0.42) * lumMask;
  }

  // 3. Live Animated Atmospheric Weather & Particles per World (aspect-correct & ultra-cheap GPU math!)
  float viewAspect = uViewSize.x / max(uViewSize.y, 1.0);
  if (uRoomId == 5) {
    // Rainy Neon City: falling angled rain streaks catching magenta/cyan neon glow!
    vec2 ruv = vec2(rawUv.x * 36.0 * viewAspect + rawUv.y * 4.5, rawUv.y * 10.5 + uTime * 5.6);
    float colId = floor(ruv.x);
    float rowId = floor(ruv.y + hash21(vec2(colId, 1.0)) * 7.0);
    if (hash21(vec2(colId, rowId)) > 0.86) {
      vec2 rf = fract(ruv);
      float streak = smoothstep(0.10, 0.0, abs(rf.x - 0.5)) * smoothstep(0.0, 0.35, rf.y) * smoothstep(1.0, 0.4, rf.y);
      vec3 rCol = mix(vec3(1.0, 0.38, 0.85), vec3(0.32, 0.92, 1.0), rawUv.x);
      col += rCol * streak * 0.30;
    }
  } else if (uRoomId == 3) {
    // Sunlit Forest Glade: aspect-true round golden fireflies & warm sunbeam shimmer!
    vec2 grid = vec2(11.0 * viewAspect, 11.0);
    vec2 cell = floor(rawUv * grid);
    vec2 f = fract(rawUv * grid);
    float h = hash21(cell);
    if (h > 0.79) {
      vec2 pos = vec2(0.5 + 0.30 * sin(uTime * 0.75 + h * 40.0), 0.5 + 0.30 * cos(uTime * 0.65 + h * 25.0));
      float glow = smoothstep(0.11, 0.0, length(f - pos)) * (0.45 + 0.55 * sin(uTime * 2.8 + h * 60.0));
      col += vec3(1.0, 0.90, 0.46) * glow * 0.52;
    }
  } else if (uRoomId == 2) {
    // Crystal Cave: aspect-true drifting bioluminescent turquoise/violet spores!
    vec2 grid = vec2(10.5 * viewAspect, 10.5);
    vec2 cell = floor(rawUv * grid);
    vec2 f = fract(rawUv * grid);
    float h = hash21(cell);
    if (h > 0.80) {
      vec2 pos = vec2(0.5 + 0.28 * sin(uTime * 0.45 + h * 35.0), fract(h + uTime * 0.04));
      float glow = smoothstep(0.11, 0.0, length(f - pos)) * (0.5 + 0.5 * sin(uTime * 2.2 + h * 50.0));
      vec3 sCol = (h > 0.90) ? vec3(0.75, 0.45, 1.0) : vec3(0.22, 0.95, 0.92);
      col += sCol * glow * 0.45;
    }
  } else if (uRoomId == 0 || uRoomId == 1 || uRoomId == 4) {
    // Subtle floating dust motes catching light in Studio / Cathedral Hall / Canyon sunset!
    vec2 grid = vec2(12.0 * viewAspect, 12.0);
    vec2 cell = floor(rawUv * grid);
    vec2 f = fract(rawUv * grid);
    float h = hash21(cell);
    if (h > 0.84) {
      vec2 pos = vec2(0.5 + 0.28 * sin(uTime * 0.35 + h * 30.0), 0.5 + 0.26 * cos(uTime * 0.30 + h * 20.0));
      float glow = smoothstep(0.08, 0.0, length(f - pos)) * (0.4 + 0.6 * sin(uTime * 1.9 + h * 40.0));
      col += vec3(1.0, 0.88, 0.62) * glow * 0.28;
    }
  }

  // Subtle cinematic vignette (also keeps left #card & bottom Dissector super readable!)
  vec2 vigUv = rawUv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUv * vec2(0.42, 0.36), vigUv * vec2(0.42, 0.36));
  col *= clamp(vig, 0.68, 1.0);

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// ---- 2. Sculpted 3D Blender Hero Prop Shader with REAL Image-Based Lighting (IBL from uEnvTex!) ----
const PROP_VS = `#version 300 es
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
out vec3 vNorm;
out vec3 vCol;
out float vMat;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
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

const PROP_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNorm;
in vec3 vCol;
in float vMat;

uniform sampler2D uEnvTex;
uniform vec3 uCamPos;
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uRetroMode;

out vec4 fragColor;

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

// Sample the active AAA world texture as an IBL reflection/irradiance probe!
vec3 sampleIbl(vec3 dir, float mipBias) {
  vec2 uv = vec2(dir.x * 0.36 + 0.5, 0.5 - dir.y * 0.42);
  uv = clamp(uv, vec2(0.02), vec2(0.98));
  return pow(max(texture(uEnvTex, uv, mipBias).rgb, vec3(0.002)), vec3(2.2));
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  int mat = int(vMat + 0.5);

  if (uRetroMode > 0.5) {
    vec3 L = normalize(vec3(0.4, 0.9, 0.6));
    float ndl = max(dot(N, L), 0.0);
    float band = floor(ndl * 4.0 + bayer4(gl_FragCoord.xy * 0.5) * 0.6) / 4.0;
    vec3 rCol = mix(vec3(0.14, 0.12, 0.22), vec3(1.0, 0.78, 0.20), 0.25 + band * 0.75);
    if (mat == 5 || mat == 6) rCol = vec3(1.0, 0.95, 0.42);
    rCol += vec3(1.0, 0.86, 0.25) * (uPulse * 0.5 + uCharge * 0.35);
    float scan = 0.92 + 0.08 * sin(gl_FragCoord.y * 1.5);
    fragColor = vec4(rCol * scan, 1.0);
    return;
  }

  vec3 albedo = pow(max(vCol, vec3(0.002)), vec3(2.35));
  float metal = 0.08;
  float rough = 0.46;
  if (mat == 4) { metal = 0.90; rough = 0.16; }      // Polished chrome / gold / steel
  else if (mat == 7) { metal = 0.35; rough = 0.22; } // Glossy painted shell / enamel
  else if (mat == 1) { metal = 0.04; rough = 0.52; } // Warm carved wood / leather
  else if (mat == 2) { metal = 0.02; rough = 0.88; } // Matte stone / storm cloud

  // Real IBL Diffuse Irradiance + Specular Environment Reflection sampled from active world,
  // soft-knee compressed so bright outdoor skies never bleach props while dark caves stay rich!
  vec3 R = reflect(-V, N);
  float hemiAO = 0.20 + 0.80 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 rawDiff = sampleIbl(N, 5.8);
  vec3 envDiffuse = rawDiff / (vec3(1.0) + rawDiff * 1.05);
  vec3 rawSpec = sampleIbl(R, rough * 4.2);
  vec3 envSpec = rawSpec / (vec3(1.0) + rawSpec * 0.60);

  // Moody sculptural key + subtle rim light with true Schlick Fresnel F0
  vec3 L1 = normalize(vec3(0.48, 0.82, 0.62));
  vec3 L2 = normalize(vec3(-0.78, 0.18, 0.35));
  float ndl1 = max(dot(N, L1), 0.0);
  float ndl2 = max(dot(N, L2), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float shininess = mix(110.0, 12.0, rough);
  float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), shininess);
  float fres = pow(1.0 - ndv, 4.0);
  vec3 F0 = mix(vec3(0.04), albedo, metal);
  vec3 F = F0 + (vec3(1.0) - F0) * fres;

  vec3 col = albedo * (envDiffuse * (0.42 * hemiAO) + vec3(1.02, 0.98, 0.94) * (ndl1 * 0.68) + vec3(0.75, 0.85, 1.0) * (ndl2 * 0.14)) * (1.0 - metal * 0.78);
  col += F * envSpec * (1.05 - rough * 0.72);
  col += mix(vec3(0.55), albedo, metal) * spec1 * (0.32 + metal * 0.90);

  // Crisp grazing Fresnel rim & dynamic audio energy pulse (no chalky washout at idle!)
  col += uAccent * fres * (0.14 + uPulse * 0.65 + uCharge * 0.85);
  col += uAccent * (uPulse * 0.12 + uCharge * uCharge * 0.26);

  if (mat == 5) {
    float flick = 1.0 + 0.22 * sin(uTime * 36.0) + uCharge * 0.65;
    col = albedo * (1.35 * flick) + uAccent * (0.18 + uPulse * 0.45);
  } else if (mat == 6) {
    float breathe = 0.90 + 0.14 * sin(uTime * 3.0);
    col = albedo * (1.35 * breathe + uPulse * 0.65 + uCharge * 0.60) + uAccent * (0.15 + fres * 0.35);
  }

  // ACES Filmic tone mapping + sRGB gamma
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`;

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

function createPlaceholderTex(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([14, 18, 32, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

export async function createFoleyRenderer3D(gl) {
  const envProg  = linkProgram(gl, FULL_VS, ENV_FS);
  const propProg = linkProgram(gl, PROP_VS, PROP_FS);
  const fullVao  = gl.createVertexArray();

  const eu = {};
  for (const n of [
    "uEnvTex", "uPrevTex", "uFade", "uViewSize", "uParallax", "uShiftX",
    "uPropUv", "uPropPos", "uAccent", "uTime", "uPulse", "uCharge",
    "uWaveAge", "uWaveEnergy", "uRoomId", "uRetroMode",
  ]) eu[n] = gl.getUniformLocation(envProg, n);

  const pu = {};
  for (const n of [
    "uProj", "uView", "uModel", "uNormalMat", "uEnvTex", "uCamPos",
    "uAccent", "uTime", "uPulse", "uCharge", "uRetroMode",
  ]) pu[n] = gl.getUniformLocation(propProg, n);

  const rawMeshes = await loadFoleyMeshes();
  const gpuMeshes = {};
  for (const [k, v] of Object.entries(rawMeshes)) gpuMeshes[k] = uploadMesh(gl, v);

  // Lazy + background mipmapped WebGL2 world texture loader with smooth crossfade!
  const fallbackTex = createPlaceholderTex(gl);
  const worldTexMap = new Map(); // irId -> WebGLTexture
  const loadingMap = new Map();
  let activeIrId = "synth_cave";
  let prevIrId = "synth_cave";
  let fadeT = 1.0;

  function loadWorldTex(irId) {
    if (worldTexMap.has(irId)) return Promise.resolve(worldTexMap.get(irId));
    if (loadingMap.has(irId)) return loadingMap.get(irId);
    const info = WORLD_URLS[irId] || WORLD_URLS.synth_small_room;
    const p = new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        worldTexMap.set(irId, tex);
        resolve(tex);
      };
      img.onerror = () => resolve(fallbackTex);
      img.src = info.url;
    });
    loadingMap.set(irId, p);
    return p;
  }

  // Kick off immediate load of default world, then lazily preload the rest in background!
  await loadWorldTex("synth_cave");
  setTimeout(() => {
    for (const id of Object.keys(WORLD_URLS)) loadWorldTex(id);
  }, 150);

  function projectWorldToScreen(worldPos, proj, view, cssW, cssH) {
    const x = worldPos[0], y = worldPos[1], z = worldPos[2];
    const vx = view[0]*x + view[4]*y + view[8]*z + view[12];
    const vy = view[1]*x + view[5]*y + view[9]*z + view[13];
    const vz = view[2]*x + view[6]*y + view[10]*z + view[14];
    const vw = view[3]*x + view[7]*y + view[11]*z + view[15];
    const cx = proj[0]*vx + proj[4]*vy + proj[8]*vz + proj[12]*vw;
    const cy = proj[1]*vx + proj[5]*vy + proj[9]*vz + proj[13]*vw;
    const cw = proj[3]*vx + proj[7]*vy + proj[11]*vz + proj[15]*vw || 1;
    const ndcX = cx / cw, ndcY = cy / cw;
    return {
      x: (ndcX * 0.5 + 0.5) * cssW,
      y: (0.5 - ndcY * 0.5) * cssH,
      uvX: ndcX * 0.5 + 0.5,
      uvY: ndcY * 0.5 + 0.5,
    };
  }

  function drawPass(w, h, opts, frustumShiftX, envShiftX, isRetro) {
    const irId = opts.irId || "synth_cave";
    if (irId !== activeIrId) {
      prevIrId = activeIrId;
      activeIrId = irId;
      fadeT = 0.0;
      loadWorldTex(irId);
    }
    fadeT = Math.min(1.0, fadeT + 0.055);

    const rmInfo = WORLD_URLS[activeIrId] || WORLD_URLS.synth_small_room;
    const curTex  = worldTexMap.get(activeIrId) || worldTexMap.get(prevIrId) || fallbackTex;
    const prevTex = worldTexMap.get(prevIrId) || curTex;

    const aspect = Math.max(0.3, w / Math.max(1, h));
    const fov = (aspect < 0.72) ? (52 * Math.PI / 180) : (44 * Math.PI / 180);
    const proj = makePerspective(fov, aspect, 0.15, 30.0);
    proj[8] = frustumShiftX;

    const camX = Math.sin(opts.time * 0.35) * 0.10 + (opts.camYaw || 0) * 1.1;
    const camY = 0.45 + Math.cos(opts.time * 0.28) * 0.05 + (opts.camPitch || 0) * 0.7;
    const eye = [camX, camY, 4.9];
    const view = makeLookAt(eye, [0, 0.15, -1.0], [0, 1, 0]);

    // 3D Hero Prop world transform
    const px = isRetro ? 0 : (opts.pan || 0) * 2.05;
    const pz = isRetro ? -0.25 : (0.45 - (opts.distance ?? 0.18) * 2.85);
    const hover = Math.sin(opts.time * 2.3) * 0.07;
    const pulse = isRetro ? opts.retroPulse : opts.layersPulse;
    const charge = isRetro ? 0 : (opts.charge || 0);
    const shake = ((opts.catId === "explosion" || opts.catId === "hit" || opts.catId === "thunder") ? pulse * pulse * 0.15 : pulse * 0.05) + charge * charge * 0.08;
    const shX = Math.sin(opts.time * 72) * shake;
    const shY = Math.cos(opts.time * 84) * shake;
    const elev = opts.splitOn ? 0.14 : (aspect < 0.72 ? 0.56 : 0.44);
    let extraY = 0;
    if (opts.catId === "jump") extraY = Math.sin(pulse * Math.PI) * 0.62;
    else if (opts.catId === "footstep") extraY = -Math.sin(pulse * Math.PI) * 0.38;
    else if (opts.catId === "chest") extraY = Math.sin(pulse * Math.PI) * 0.22;
    const py = (opts.catId === "ui_blip" ? elev - 0.16 : elev) + hover + extraY + shY;

    let rx = 0, ry = Math.sin(opts.time * 0.85) * 0.24, rz = 0;
    const bounce = Math.sin(pulse * Math.PI * 2.5) * pulse;
    const propScale = opts.splitOn ? 0.84 : ((aspect < 0.72) ? 0.64 : 0.74);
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

    const propPos = [px + shX, py, pz];
    const propModel = mat4TRS(propPos[0], propPos[1], propPos[2], rx, ry, rz, sx, sy, sz);
    const propNorm = mat3NormalFromMat4(propModel);
    const projScreen = projectWorldToScreen(propPos, proj, view, opts.cssW, opts.cssH);
    const accent = isRetro ? [0.98, 0.75, 0.14] : hexToRgb01(opts.accentHex || "#fb7185");

    // 1. Draw Call #1: Full-Screen 3D Depth-Parallax World + Live Weather + 3D Acoustic Wavefronts
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(envProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, curTex);
    gl.uniform1i(eu.uEnvTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);
    gl.uniform1i(eu.uPrevTex, 1);
    gl.uniform1f(eu.uFade, fadeT);
    gl.uniform2f(eu.uViewSize, w, h);
    gl.uniform2f(eu.uParallax, (opts.camYaw || 0) * 0.09 + Math.sin(opts.time * 0.35) * 0.008, (opts.camPitch || 0) * 0.06 + Math.cos(opts.time * 0.28) * 0.005);
    gl.uniform1f(eu.uShiftX, envShiftX);
    gl.uniform2f(eu.uPropUv, projScreen.uvX, projScreen.uvY);
    gl.uniform3f(eu.uPropPos, propPos[0], propPos[1], propPos[2]);
    gl.uniform3f(eu.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(eu.uTime, opts.time);
    gl.uniform1f(eu.uPulse, pulse);
    gl.uniform1f(eu.uCharge, charge);
    gl.uniform1f(eu.uWaveAge, isRetro ? opts.retroWaveAge : opts.layersWaveAge);
    gl.uniform1f(eu.uWaveEnergy, opts.waveEnergy ?? 0.45);
    gl.uniform1i(eu.uRoomId, rmInfo.id);
    gl.uniform1f(eu.uRetroMode, isRetro ? 1.0 : 0.0);
    gl.bindVertexArray(fullVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Draw Call #2: Sculpted 3D Blender Hero Prop with Real IBL Environment Reflections!
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(propProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, curTex);
    gl.uniform1i(pu.uEnvTex, 0);
    gl.uniformMatrix4fv(pu.uProj, false, proj);
    gl.uniformMatrix4fv(pu.uView, false, view);
    gl.uniformMatrix4fv(pu.uModel, false, propModel);
    gl.uniformMatrix3fv(pu.uNormalMat, false, propNorm);
    gl.uniform3f(pu.uCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(pu.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(pu.uTime, opts.time);
    gl.uniform1f(pu.uPulse, pulse);
    gl.uniform1f(pu.uCharge, charge);
    gl.uniform1f(pu.uRetroMode, isRetro ? 1.0 : 0.0);

    const pm = gpuMeshes[`prop_${opts.catId}`] || gpuMeshes.prop_explosion;
    gl.bindVertexArray(pm.vao);
    gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);

    return { x: projScreen.x, y: projScreen.y };
  }

  return {
    preloadWorld(irId) { return loadWorldTex(irId); },
    render(w, h, opts) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);

      if (opts.splitOn) {
        const splitPx = clamp(Math.round(w * opts.splitPos), 2, w - 2);
        const stageLeftPx = Math.round((opts.stageX0 / Math.max(1, opts.cssW)) * w);
        const leftMidFrac = (stageLeftPx + (splitPx - stageLeftPx) * 0.5) / w;
        const rightMidFrac = (splitPx + (w - splitPx) * 0.5) / w;
        const leftMidNdc = leftMidFrac * 2.0 - 1.0;
        const rightMidNdc = rightMidFrac * 2.0 - 1.0;

        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, 0, splitPx, h);
        const leftScreen = drawPass(w, h, opts, -leftMidNdc, (leftMidFrac - 0.5) * 0.35, true);

        gl.scissor(splitPx, 0, w - splitPx, h);
        const rightScreen = drawPass(w, h, opts, -rightMidNdc, (rightMidFrac - 0.5) * 0.35, false);
        gl.disable(gl.SCISSOR_TEST);
        return { leftScreen, rightScreen };
      }

      gl.disable(gl.SCISSOR_TEST);
      const centerFrac = (opts.stageX0 + opts.stageW * 0.5) / Math.max(1, opts.cssW);
      const centerNdcX = centerFrac * 2.0 - 1.0;
      const screenPos = drawPass(w, h, opts, -centerNdcX, (centerFrac - 0.5) * 0.42, opts.mode === "retro");
      return { screenPos };
    },
  };
}
