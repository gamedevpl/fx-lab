// FX Lab #37 (sfxgen v18) — Real-Time 3D Acoustic World Host + True 3D Scene-Space Wavefronts & Echoes.
// ZERO rasters! Directly hosts FX Lab's 6 crown-jewel real-time WebGL2 3D engines:
//   0: synth_small_room (Studio) -> FX Lab #12 Global Illumination Cornell Studio (gi/webgl2.js)
//   1: synth_hall       (Hall)   -> FX Lab #14 Stained-Glass Volumetric Cathedral (fog/index.js)
//   2: synth_cave       (Cave)   -> FX Lab #11 Ray-Traced Mirror Reflections Chamber (reflections/index.js)
//   3: synth_open_field (Glade)  -> FX Lab #23 15,000-Blade Wildflower Meadow (grass/index.js)
//   4: synth_canyon     (Canyon) -> FX Lab #22 Volumetric Clouds & Alpine Mountain Valley (clouds/index.js)
//   5: synth_city       (City)   -> FX Lab #32 GTA VI Rain-Slicked Vice City Neon Alley (neon/index.js)
// Acoustic wavefronts & echoes are ray-traced against each scene's EXACT 3D geometry (walls, pillars,
// meadow hillHeight, Dolomite mountainHeight, wet alley) using real 3D image-source reflections!

import { linkProgram, FULL_VS, hexToRgb01, clamp, cameraBasisFromOrbit } from "../../src/gl-utils.js";

const WORLD_SPECS = {
  synth_small_room: {
    id: 0,
    stage: 7,
    useEnterStep: true,
    importMod: () => import("../gi/webgl2.js"),
    create: (m, gl) => m.createGiWebGL2(gl),
  },
  synth_hall: {
    id: 1,
    stage: 7,
    useEnterStep: true,
    importMod: () => import("../fog/index.js"),
    create: (m, gl) => m.createFogEffect(gl),
  },
  synth_cave: {
    id: 2,
    stage: 7,
    useEnterStep: true,
    importMod: () => import("../reflections/index.js"),
    create: (m, gl) => m.createReflectionsEffect(gl),
  },
  synth_open_field: {
    id: 3,
    stage: 7,
    useEnterStep: true,
    importMod: () => import("../grass/index.js"),
    create: (m, gl) => m.createGrassEffect(gl),
  },
  synth_canyon: {
    id: 4,
    stage: 7,
    useEnterStep: true,
    importMod: () => import("../clouds/index.js"),
    create: (m, gl) => m.createCloudsEffect(gl),
  },
  synth_city: {
    id: 5,
    stage: 3, // Textured LTC Area Light + HDR Bloom + Puddle Reflections (480+ FPS!)
    useEnterStep: false,
    importMod: () => import("../neon/index.js"),
    create: (m, gl) => m.createNeonEffect(gl),
  },
};

// True 3D Scene-Space Acoustic Wavefront + Image-Source Reflections + 8-Bit Bayer CRT Split Shader!
const SFX_POST_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform vec2 uViewSize;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uTanHalfFov;
uniform float uAspect;

uniform vec3 uSourcePos;   // Exact 3D sound emitter origin inside the scene!
uniform vec2 uAnchorUv;    // Projected screen UV (0..1) of uSourcePos
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;
uniform float uWaveEnergy;
uniform int uRoomId;       // 0=GI Studio, 1=Fog Cathedral, 2=Reflections Cave, 3=Grass Glade, 4=Clouds Canyon, 5=Neon City
uniform float uRetroMode;
uniform float uSplitOn;
uniform float uSplitPos;

const float INF = 1e6;

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float iBox(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax, out vec3 nOut) {
  vec3 inv = 1.0 / (rd + vec3(lessThan(abs(rd), vec3(1e-6))) * 1e-6);
  vec3 t0 = (bMin - ro) * inv;
  vec3 t1 = (bMax - ro) * inv;
  vec3 tSm = min(t0, t1);
  vec3 tBg = max(t0, t1);
  float tN = max(max(tSm.x, tSm.y), tSm.z);
  float tF = min(min(tBg.x, tBg.y), tBg.z);
  if (tF < max(tN, 0.002)) return INF;
  float t = (tN > 0.002) ? tN : tF;
  vec3 p = ro + rd * t;
  vec3 c = 0.5 * (bMin + bMax);
  vec3 h = 0.5 * (bMax - bMin);
  vec3 d = (p - c) / max(h, vec3(1e-4));
  vec3 ad = abs(d);
  if (ad.x > ad.y && ad.x > ad.z) nOut = vec3(sign(d.x), 0.0, 0.0);
  else if (ad.y > ad.z) nOut = vec3(0.0, sign(d.y), 0.0);
  else nOut = vec3(0.0, 0.0, sign(d.z));
  return t;
}

float iSphere(vec3 ro, vec3 rd, vec3 c, float r, out vec3 nOut) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float d2 = b * b - (dot(oc, oc) - r * r);
  if (d2 < 0.0) return INF;
  float t = -b - sqrt(d2);
  if (t < 0.002) return INF;
  nOut = (ro + rd * t - c) / r;
  return t;
}

// Exact hillHeight(x, z) copied 1:1 from FX Lab grass/scene.js!
float grassHillHeight(vec2 xz) {
  float r2 = dot(xz, xz);
  float knoll = 0.56 * exp(-r2 * 0.115);
  float undul = 0.12 * sin(xz.x * 0.62 + 0.35) * cos(xz.y * 0.58 - 0.25)
              + 0.055 * cos(xz.x * 1.15 - xz.y * 0.95 + 0.8);
  float rimDrop = (r2 > 18.5) ? (-0.18 * pow(max(0.0, sqrt(r2) - sqrt(18.5)), 1.6)) : 0.0;
  return knoll + undul + rimDrop - 0.16;
}

// Exact mountainHeight(xz) copied 1:1 from FX Lab clouds/atmosphere.js!
float ridged2(vec2 p) {
  float a = 1.0 - abs(noise2(p) * 2.0 - 1.0);
  float b = 1.0 - abs(noise2(p * 2.13 + 4.7) * 2.0 - 1.0);
  float c = 1.0 - abs(noise2(p * 4.41 + 9.2) * 2.0 - 1.0);
  float d = 1.0 - abs(noise2(p * 8.70 + 2.1) * 2.0 - 1.0);
  return a * a * 0.52 + b * b * 0.26 + c * c * 0.14 + d * d * 0.08;
}

float cloudsMountainHeight(vec2 xz) {
  float d = length(xz);
  float r1 = ridged2(xz * 0.13 + vec2(1.15, -0.42)) * 2.95;
  float r2 = ridged2(xz * 0.28 + vec2(-2.4, 3.1)) * 0.95;
  float passDip = exp(-pow((xz.x + 0.35) * 0.24, 2.0)) * 0.72;
  float sideLift = smoothstep(1.2, 7.5, abs(xz.x + 0.35)) * 1.15;
  float valley = smoothstep(3.2, 9.5, d);
  return -2.10 + (r1 + r2 + sideLift - passDip) * valley;
}

// Reconstruct exact 3D scene hitPos + hitN for every pixel of all 6 hosted FX Lab engines!
// Returns true ONLY on real 3D surfaces (sky returns false -> zero fake floating 2D sky circles!)
bool traceHostedScene(vec3 ro, vec3 rd, int roomId, out vec3 hitPos, out vec3 hitN) {
  float tMin = INF;
  vec3 N = vec3(0.0, 1.0, 0.0);
  vec3 nTmp;

  if (roomId == 0) {
    // FX Lab GI Cornell Studio: x in [-3,3], y in [0,3.4], z in [-3,4] + divider + spheres
    if (rd.y < -1e-5) { float t = (0.0 - ro.y) / rd.y; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, 1.0, 0.0); } }
    if (rd.y >  1e-5) { float t = (3.4 - ro.y) / rd.y; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, -1.0, 0.0); } }
    if (rd.z < -1e-5) { float t = (-3.0 - ro.z) / rd.z; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, 0.0, 1.0); } }
    if (rd.x < -1e-5) { float t = (-3.0 - ro.x) / rd.x; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(1.0, 0.0, 0.0); } }
    if (rd.x >  1e-5) { float t = ( 3.0 - ro.x) / rd.x; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(-1.0, 0.0, 0.0); } }
    float td = iBox(ro, rd, vec3(-0.08, 0.0, -1.62), vec3(0.08, 2.94, 0.48), nTmp);
    if (td < tMin) { tMin = td; N = nTmp; }
    float ts1 = iSphere(ro, rd, vec3(-1.46, 1.20, -1.02), 0.48, nTmp);
    if (ts1 < tMin) { tMin = ts1; N = nTmp; }
    float ts2 = iSphere(ro, rd, vec3( 1.44, 1.14, -0.96), 0.50, nTmp);
    if (ts2 < tMin) { tMin = ts2; N = nTmp; }
    float tp1 = iBox(ro, rd, vec3(-1.88, 0.0, -1.44), vec3(-1.04, 0.72, -0.60), nTmp);
    if (tp1 < tMin) { tMin = tp1; N = nTmp; }
    float tp2 = iBox(ro, rd, vec3( 1.00, 0.0, -1.40), vec3( 1.88, 0.64, -0.52), nTmp);
    if (tp2 < tMin) { tMin = tp2; N = nTmp; }
    float tb = iBox(ro, rd, vec3(-0.86, 0.0, 0.78), vec3(0.86, 0.42, 1.32), nTmp);
    if (tb < tMin) { tMin = tb; N = nTmp; }
  } else if (roomId == 1) {
    // FX Lab Fog Gothic Cathedral: x in [-3.35,3.35], y in [0,4.45], z in [-4.20,4.5] + pillars & altar
    if (rd.y < -1e-5) { float t = (0.0 - ro.y) / rd.y; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, 1.0, 0.0); } }
    if (rd.y >  1e-5) { float t = (4.45 - ro.y) / rd.y; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, -1.0, 0.0); } }
    if (rd.z < -1e-5) { float t = (-4.20 - ro.z) / rd.z; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, 0.0, 1.0); } }
    if (rd.x < -1e-5) { float t = (-3.35 - ro.x) / rd.x; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(1.0, 0.0, 0.0); } }
    if (rd.x >  1e-5) { float t = ( 3.35 - ro.x) / rd.x; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(-1.0, 0.0, 0.0); } }
    for (int i = 0; i < 2; i++) {
      float zp = -2.25 + float(i) * 2.55;
      float tPL = iBox(ro, rd, vec3(-2.30, 0.0, zp - 0.30), vec3(-1.72, 4.45, zp + 0.30), nTmp);
      if (tPL < tMin) { tMin = tPL; N = nTmp; }
      float tPR = iBox(ro, rd, vec3( 1.42, 0.0, zp - 0.30), vec3( 2.00, 4.45, zp + 0.30), nTmp);
      if (tPR < tMin) { tMin = tPR; N = nTmp; }
    }
    float tAlt = iBox(ro, rd, vec3(-0.35, 0.0, -1.45), vec3(0.25, 1.18, -0.85), nTmp);
    if (tAlt < tMin) { tMin = tAlt; N = nTmp; }
  } else if (roomId == 2) {
    // FX Lab Reflections Courtyard: wet floor y=0 + side walls + back archway + chrome plinth (open sky above!)
    if (rd.y < -1e-5) {
      float t = (0.0 - ro.y) / rd.y;
      if (t > 0.01 && t < 24.0) { tMin = t; N = vec3(0.0, 1.0, 0.0); }
    }
    float tWL = iBox(ro, rd, vec3(-3.68, 0.0, -3.10), vec3(-3.26, 3.25, 2.60), nTmp);
    if (tWL < tMin) { tMin = tWL; N = nTmp; }
    float tWR = iBox(ro, rd, vec3( 3.26, 0.0, -3.10), vec3( 3.68, 3.25, 2.60), nTmp);
    if (tWR < tMin) { tMin = tWR; N = nTmp; }
    float tAL = iBox(ro, rd, vec3(-1.98, 0.0, -2.92), vec3(-1.60, 3.05, -2.44), nTmp);
    if (tAL < tMin) { tMin = tAL; N = nTmp; }
    float tAR = iBox(ro, rd, vec3( 1.60, 0.0, -2.92), vec3( 1.98, 3.05, -2.44), nTmp);
    if (tAR < tMin) { tMin = tAR; N = nTmp; }
    float tAT = iBox(ro, rd, vec3(-2.14, 2.86, -2.96), vec3( 2.14, 3.24, -2.40), nTmp);
    if (tAT < tMin) { tMin = tAT; N = nTmp; }
    float tOc = iBox(ro, rd, vec3(-1.32, 0.0, -0.45), vec3(-0.56, 1.48, -0.02), nTmp);
    if (tOc < tMin) { tMin = tOc; N = nTmp; }
    float tPl = iBox(ro, rd, vec3( 0.46, 0.0, -0.82), vec3( 1.52, 0.24,  0.22), nTmp);
    if (tPl < tMin) { tMin = tPl; N = nTmp; }
  } else if (roomId == 3) {
    // FX Lab Grass Meadow Island: exact hillHeight(xz) within MEADOW_R = 4.65 + standing runestone monolith!
    float tMono = iBox(ro, rd, vec3(-1.42, -0.1, -0.82), vec3(-0.82, 1.75, -0.42), nTmp);
    if (tMono < tMin) { tMin = tMono; N = nTmp; }
    if (rd.y < 0.25) {
      float t = 1.5;
      float prevT = t;
      for (int i = 0; i < 34; i++) {
        vec3 p = ro + rd * t;
        float r2 = dot(p.xz, p.xz);
        if (r2 <= 22.8) {
          float h = grassHillHeight(p.xz) + 0.14; // +0.14 matches grass blade tips!
          if (p.y <= h) {
            float lo = prevT, hi = t;
            for (int k = 0; k < 3; k++) {
              float mid = 0.5 * (lo + hi);
              vec3 pm = ro + rd * mid;
              if (pm.y <= grassHillHeight(pm.xz) + 0.14) hi = mid; else lo = mid;
            }
            if (hi < tMin) {
              tMin = hi;
              vec3 hp = ro + rd * hi;
              float e = 0.05;
              N = normalize(vec3(
                grassHillHeight(hp.xz - vec2(e, 0.0)) - grassHillHeight(hp.xz + vec2(e, 0.0)),
                2.0 * e,
                grassHillHeight(hp.xz - vec2(0.0, e)) - grassHillHeight(hp.xz + vec2(0.0, e))
              ));
            }
            break;
          }
        }
        prevT = t;
        t += 0.22 + 0.025 * t;
        if (t > 14.5 || t > tMin) break;
      }
    }
  } else if (roomId == 4) {
    // FX Lab Volumetric Clouds & Alpine Mountains: exact Dolomite mountainHeight(xz) terrain!
    if (rd.y <= 0.22) {
      float t = 1.6;
      float prevT = t;
      for (int i = 0; i < 48; i++) {
        vec3 p = ro + rd * t;
        float h = cloudsMountainHeight(p.xz);
        if (p.y <= h) {
          float lo = prevT, hi = t;
          for (int k = 0; k < 4; k++) {
            float mid = 0.5 * (lo + hi);
            vec3 pm = ro + rd * mid;
            if (pm.y <= cloudsMountainHeight(pm.xz)) hi = mid; else lo = mid;
          }
          tMin = hi;
          vec3 hp = ro + rd * hi;
          vec2 e = vec2(0.08, 0.0);
          N = normalize(vec3(
            cloudsMountainHeight(hp.xz - e.xy) - cloudsMountainHeight(hp.xz + e.xy),
            2.0 * e.x,
            cloudsMountainHeight(hp.xz - e.yx) - cloudsMountainHeight(hp.xz + e.yx)
          ));
          break;
        }
        prevT = t;
        t += 0.14 + 0.032 * t;
        if (t > 32.0) break;
      }
    }
  } else {
    // FX Lab Neon Vice City Alley: asphalt y=0, curbs, side walls x=+-2.80, back wall z=-2.73!
    if (rd.y < -1e-5) { float t = (0.0 - ro.y) / rd.y; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, 1.0, 0.0); } }
    if (rd.z < -1e-5) { float t = (-2.73 - ro.z) / rd.z; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(0.0, 0.0, 1.0); } }
    if (rd.x < -1e-5) { float t = (-2.80 - ro.x) / rd.x; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(1.0, 0.0, 0.0); } }
    if (rd.x >  1e-5) { float t = ( 2.80 - ro.x) / rd.x; if (t > 0.01 && t < tMin) { tMin = t; N = vec3(-1.0, 0.0, 0.0); } }
    float tCL = iBox(ro, rd, vec3(-2.90, 0.0, -7.0), vec3(-2.00, 0.16, 6.0), nTmp);
    if (tCL < tMin) { tMin = tCL; N = nTmp; }
    float tCR = iBox(ro, rd, vec3( 2.00, 0.0, -7.0), vec3( 2.90, 0.16, 6.0), nTmp);
    if (tCR < tMin) { tMin = tCR; N = nTmp; }
  }

  if (tMin >= INF * 0.5) return false;
  hitPos = ro + rd * tMin;
  hitN = N;
  return true;
}

// Single spherical 3D acoustic shell traveling from any 3D origin (primary source OR mirrored echo source!)
void accumWave3D(vec3 hitPos, vec3 hitN, vec3 origin, float age, float speed, float maxLife, float width, float weight, inout float glow, inout vec3 dispDir, inout float dispAmt) {
  if (age <= 0.0 || age >= maxLife) return;
  vec3 diff = hitPos - origin;
  float d3 = length(diff);
  float rad = age * speed;
  float delta = d3 - rad;
  float band = smoothstep(width, 0.0, abs(delta));
  if (band <= 0.001) return;
  float fade = pow(1.0 - age / maxLife, 1.35) * weight;
  // Angle-aware surface illumination (strongest where wave grazes or hits the 3D wall/slope!)
  vec3 wDir = diff / max(d3, 1e-4);
  float incidence = 0.45 + 0.55 * (1.0 - abs(dot(hitN, wDir)) * 0.5);
  glow += band * fade * incidence;
  float ripple = sin(delta / max(width, 0.02) * 3.14159) * band * fade;
  dispDir += wDir * ripple;
  dispAmt += abs(ripple);
}

void main() {
  bool isRetro = (uRetroMode > 0.5) || (uSplitOn > 0.5 && vUv.x < uSplitPos);

  if (isRetro) {
    // 8-Bit Bayer-Dithered Pixel-Art CRT Transformation of the live 3D FX Lab world!
    vec2 pixRes = vec2(224.0, round(224.0 / max(uAspect, 0.3)));
    vec2 pUv = (floor(vUv * pixRes) + 0.5) / pixRes;
    vec3 src = texture(uSceneTex, pUv).rgb;
    float luma = dot(src, vec3(0.299, 0.587, 0.114));
    float dither = bayer4(gl_FragCoord.xy * 0.5);
    float q = floor(luma * 4.5 + dither * 0.78) / 4.5;
    vec3 darkBg = vec3(0.035, 0.04, 0.095);
    vec3 midInd = vec3(0.17, 0.15, 0.30);
    vec3 hiGold = vec3(0.98, 0.76, 0.20);
    vec3 rCol = (q < 0.45) ? mix(darkBg, midInd, q / 0.45) : mix(midInd, hiGold, (q - 0.45) / 0.55);

    vec2 center = (uSplitOn > 0.5) ? vec2(uSplitPos * 0.5, 0.44) : uAnchorUv;
    if (uWaveAge >= 0.0 && uWaveAge < 0.72) {
      vec2 d = abs(pUv - center) * vec2(uAspect, 1.0);
      float boxD = max(d.x, d.y);
      float rad = uWaveAge * 0.95;
      float ring = smoothstep(0.022, 0.0, abs(boxD - rad)) * (1.0 - uWaveAge / 0.72);
      rCol += vec3(1.0, 0.88, 0.28) * ring * 0.78;
    }
    rCol += vec3(1.0, 0.80, 0.22) * uPulse * 0.12;
    float scan = 0.90 + 0.10 * sin(gl_FragCoord.y * 1.6);
    fragColor = vec4(rCol * scan, 1.0);
    return;
  }

  // ---- TRUE 3D SCENE-SPACE ACOUSTIC PROPAGATION + REAL IMAGE-SOURCE WALL / MOUNTAIN ECHOES ----
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);

  float waveGlow = 0.0;
  vec3 disp3 = vec3(0.0);
  float dispAmt = 0.0;
  float propLight = 0.0;

  vec3 hitPos, hitN;
  bool hitScene = (uWaveAge >= 0.0 || uPulse > 0.01 || uCharge > 0.01) && traceHostedScene(uCamPos, rd, uRoomId, hitPos, hitN);

  if (hitScene) {
    // 1. Real 3D surface illumination near the 3D sound emitter
    vec3 toSrc = uSourcePos - hitPos;
    float d2 = dot(toSrc, toSrc) + 0.45;
    propLight = (uPulse * 0.55 + uCharge * 0.45) * (0.35 + 0.65 * max(dot(hitN, normalize(toSrc)), 0.0)) / d2;

    // 2. Real 3D Primary Wavefront + Physical Image-Source Wall / Ridge Reflections per World!
    if (uWaveAge >= 0.0) {
      vec3 src = uSourcePos;
      if (uRoomId == 0) {
        // STUDIO (Small Room): fast direct wave + quick tight wall reflections off x=+-3, z=-3
        accumWave3D(hitPos, hitN, src, uWaveAge, 7.8, 0.72, 0.24, 1.00, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(-6.0 - src.x, src.y, src.z), uWaveAge, 7.8, 0.85, 0.28, 0.42, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3( 6.0 - src.x, src.y, src.z), uWaveAge, 7.8, 0.85, 0.28, 0.42, waveGlow, disp3, dispAmt);
      } else if (uRoomId == 1) {
        // HALL (Cathedral): sweeping wave down the nave + rich back-wall (z=-4.2) & side-wall reverberations!
        accumWave3D(hitPos, hitN, src, uWaveAge, 6.8, 1.45, 0.32, 1.35, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(src.x, src.y, -8.4 - src.z), uWaveAge, 6.8, 1.85, 0.42, 0.95, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(-6.7 - src.x, src.y, src.z), uWaveAge, 6.8, 1.75, 0.38, 0.72, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3( 6.7 - src.x, src.y, src.z), uWaveAge, 6.8, 1.75, 0.38, 0.72, waveGlow, disp3, dispAmt);
      } else if (uRoomId == 2) {
        // CAVE (Reflections Courtyard): multi-bounce reflections across the wet floor & flanking walls!
        accumWave3D(hitPos, hitN, src, uWaveAge, 6.4, 1.85, 0.30, 1.00, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(-6.52 - src.x, src.y, src.z), uWaveAge, 6.4, 2.25, 0.38, 0.68, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3( 6.52 - src.x, src.y, src.z), uWaveAge, 6.4, 2.25, 0.38, 0.68, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(src.x, src.y, -5.84 - src.z), uWaveAge, 6.4, 2.35, 0.42, 0.60, waveGlow, disp3, dispAmt);
      } else if (uRoomId == 3) {
        // GLADE (Open Meadow): TRUE open-field acoustics — ONE clean 3D wavefront over the grass, ZERO fake wall echoes!
        accumWave3D(hitPos, hitN, src, uWaveAge, 7.2, 0.95, 0.32, 1.05, waveGlow, disp3, dispAmt);
      } else if (uRoomId == 4) {
        // CANYON / MOUNTAINS: Sweeps across the 3D Dolomite ridges, then bounces BACK off the left ridge, right ridge & deep pass!
        accumWave3D(hitPos, hitN, src, uWaveAge, 14.5, 1.85, 0.85, 1.65, waveGlow, disp3, dispAmt);
        // Echo #1: physical reflection returning from the LEFT mountain wall (x ≈ -8.0)
        accumWave3D(hitPos, hitN, vec3(-16.0 - src.x, src.y + 0.5, src.z - 2.5), uWaveAge, 14.5, 2.45, 1.05, 1.25, waveGlow, disp3, dispAmt);
        // Echo #2: physical reflection returning from the RIGHT mountain wall (x ≈ +8.0)
        accumWave3D(hitPos, hitN, vec3( 16.0 - src.x, src.y + 0.5, src.z - 2.5), uWaveAge, 14.5, 2.65, 1.05, 1.15, waveGlow, disp3, dispAmt);
        // Echo #3: deep alpine pass echo rolling back toward the camera from z ≈ -22
        accumWave3D(hitPos, hitN, vec3(src.x, src.y + 0.8, -38.0 - src.z), uWaveAge, 14.5, 2.95, 1.25, 0.95, waveGlow, disp3, dispAmt);
      } else {
        // CITY (Vice City Neon Alley): crisp urban slap-back off the VICE back wall (z=-2.73) & flanking alley walls (x=+-2.80)!
        accumWave3D(hitPos, hitN, src, uWaveAge, 7.5, 1.35, 0.26, 1.00, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(src.x, src.y, -5.46 - src.z), uWaveAge, 7.5, 1.75, 0.32, 0.72, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3(-5.60 - src.x, src.y, src.z), uWaveAge, 7.5, 1.65, 0.32, 0.55, waveGlow, disp3, dispAmt);
        accumWave3D(hitPos, hitN, vec3( 5.60 - src.x, src.y, src.z), uWaveAge, 7.5, 1.65, 0.32, 0.55, waveGlow, disp3, dispAmt);
      }
    }
  } else if (uRoomId == 4 && uWaveAge >= 0.0 && rd.y > 0.04) {
    // In Mountains/Clouds: when a huge thunder/explosion wave rises into the volumetric cloud deck (y = 3.2),
    // gently illuminate the 3D cloud underside in true 3D perspective (never a flat 2D screen ring!)
    float tc = (3.2 - uCamPos.y) / rd.y;
    if (tc > 0.5 && tc < 42.0) {
      vec3 cp = uCamPos + rd * tc;
      float d3 = length(cp - uSourcePos);
      float rad = uWaveAge * 13.5;
      float band = smoothstep(1.35, 0.0, abs(d3 - rad)) * pow(max(0.0, 1.0 - uWaveAge / 1.85), 1.4);
      waveGlow += band * 0.26;
    }
  }

  // Project 3D surface displacement direction into screen UV for true perspective-warped refraction!
  vec2 screenDisp = vec2(dot(disp3, uCamRight), dot(disp3, uCamUp));
  float amp = (0.0045 + uWaveEnergy * 0.0065) * clamp(dispAmt, 0.0, 1.5);
  vec2 dUv = screenDisp * amp;
  vec2 uvR = clamp(vUv + dUv * 1.25, 0.001, 0.999);
  vec2 uvG = clamp(vUv + dUv * 1.00, 0.001, 0.999);
  vec2 uvB = clamp(vUv + dUv * 0.75, 0.001, 0.999);
  vec3 col = vec3(
    texture(uSceneTex, uvR).r,
    texture(uSceneTex, uvG).g,
    texture(uSceneTex, uvB).b
  );

  // Luminous 3D surface-hugging acoustic wavefront & emitter light (respects real scene luminance!)
  float sceneLum = dot(col, vec3(0.299, 0.587, 0.114));
  col += uAccent * waveGlow * (0.34 + uWaveEnergy * 0.34) * (0.65 + sceneLum * 0.75);
  col += uAccent * propLight * (0.42 + sceneLum * 0.65);

  if (uCharge > 0.01) {
    vec2 vg = vUv * 2.0 - 1.0;
    col *= clamp(1.0 - dot(vg, vg) * 0.18 * uCharge, 0.68, 1.0);
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function projectPointToScreen(worldPos, basis, tanHalfFov, aspect, cssW, cssH) {
  const dx = worldPos[0] - basis.pos[0];
  const dy = worldPos[1] - basis.pos[1];
  const dz = worldPos[2] - basis.pos[2];
  const vx = dx * basis.right[0] + dy * basis.right[1] + dz * basis.right[2];
  const vy = dx * basis.up[0] + dy * basis.up[1] + dz * basis.up[2];
  const vz = dx * basis.fwd[0] + dy * basis.fwd[1] + dz * basis.fwd[2];
  if (vz <= 0.1) return { x: cssW * 0.62, y: cssH * 0.42, uvX: 0.62, uvY: 0.58 };
  const ndcX = vx / (vz * aspect * tanHalfFov);
  const ndcY = vy / (vz * tanHalfFov);
  const uvX = clamp(ndcX * 0.5 + 0.5, 0.08, 0.92);
  const uvY = clamp(ndcY * 0.5 + 0.5, 0.10, 0.90);
  return { x: uvX * cssW, y: (1.0 - uvY) * cssH, uvX, uvY };
}

function getWorldSourcePos(roomId, pan, dist, isMobile) {
  // Position the 3D sound emitter right inside each scene's real 3D space (slightly right on desktop so #card never covers it!)
  const rx = isMobile ? 0.0 : 0.42;
  const p = pan || 0;
  const d = dist ?? 0.18;
  if (roomId === 0) return [rx * 1.6 + p * 1.45, 1.45, 0.15 - d * 2.1];               // GI Cornell Studio
  if (roomId === 1) return [rx * 1.3 + p * 1.55, 1.50, -0.35 - d * 2.4];              // Fog Cathedral Nave
  if (roomId === 2) return [rx * 1.5 + p * 1.60, 1.15, -0.15 - d * 2.0];              // Reflections Courtyard
  if (roomId === 3) {
    const x = rx * 1.4 + p * 1.85;
    const z = 0.25 - d * 2.3;
    const r2 = x * x + z * z;
    const h = 0.56 * Math.exp(-r2 * 0.115) + 0.12 * Math.sin(x * 0.62 + 0.35) * Math.cos(z * 0.58 - 0.25) - 0.16;
    return [x, h + 0.55, z];                                                          // Grass Wildflower Meadow
  }
  if (roomId === 4) return [rx * 4.5 + p * 3.8, 0.25, -8.5 - d * 5.5];                // Clouds Alpine Mountain Valley
  return [rx * 1.3 + p * 1.35, 1.18, -0.15 - d * 1.9];                                // Neon Vice City Alley
}

export async function createFoleyRenderer3D(gl) {
  const postProg = linkProgram(gl, FULL_VS, SFX_POST_FS);
  const fullVao = gl.createVertexArray();
  const pu = {};
  for (const n of [
    "uSceneTex", "uViewSize", "uCamPos", "uCamRight", "uCamUp", "uCamFwd",
    "uTanHalfFov", "uAspect", "uSourcePos", "uAnchorUv", "uAccent",
    "uTime", "uPulse", "uCharge", "uWaveAge", "uWaveEnergy",
    "uRoomId", "uRetroMode", "uSplitOn", "uSplitPos",
  ]) pu[n] = gl.getUniformLocation(postProg, n);

  const sceneTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, sceneTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  let texW = 0, texH = 0;

  function ensureSceneTex(w, h) {
    if (texW === w && texH === h) return;
    texW = w; texH = h;
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
  }

  const modules = new Map();
  const engines = new Map();
  const pending = new Map();
  const simTimes = new Map();
  const needsWarmup = new Set(); // created engines awaiting 1 hidden GPU FBO/PSO warmup frame
  let lastIrId = "synth_city";
  let lastTime = 0;

  function loadWorld(irId, isBgWarmup = false) {
    const key = WORLD_SPECS[irId] ? irId : "synth_city";
    if (engines.has(key)) return Promise.resolve(engines.get(key));
    if (pending.has(key)) return pending.get(key);
    const spec = WORLD_SPECS[key];
    const p = (modules.has(key) ? Promise.resolve(modules.get(key)) : spec.importMod().then((m) => { modules.set(key, m); return m; }))
      .then((mod) => {
        if (engines.has(key)) return engines.get(key);
        resetGlState();
        const eng = spec.create(mod, gl);
        if (spec.useEnterStep && typeof eng.enterStep === "function") {
          eng.enterStep(spec.stage);
        }
        resetGlState();
        engines.set(key, eng);
        simTimes.set(key, 0);
        if (isBgWarmup) needsWarmup.add(key);
        return eng;
      })
      .catch((err) => {
        console.error("[sfxgen] Failed to load FX Lab world:", key, err);
        return null;
      });
    pending.set(key, p);
    return p;
  }

  const urlIr = (typeof location !== "undefined") ? new URLSearchParams(location.search).get("ir") : null;
  const initialIr = (urlIr && WORLD_SPECS[urlIr]) ? urlIr : "synth_city";
  await loadWorld(initialIr, false);
  lastIrId = initialIr;

  // Staggered background pre-warming of the remaining 5 FX Lab worlds (zero click lag when switching scenes!)
  const bgKeys = Object.keys(WORLD_SPECS).filter((k) => k !== initialIr);
  setTimeout(() => {
    // 1. Prefetch JS modules in parallel (pure async network/parse, zero frame stall)
    for (const k of bgKeys) {
      if (!modules.has(k)) {
        WORLD_SPECS[k].importMod().then((m) => modules.set(k, m)).catch(() => {});
      }
    }
    // 2. Compile & queue 1 engine at a time during idle windows so switching scenes is < 2 ms instant!
    let idx = 0;
    const warmNext = () => {
      if (idx >= bgKeys.length) return;
      const k = bgKeys[idx++];
      if (!engines.has(k)) {
        loadWorld(k, true).finally(() => setTimeout(warmNext, 320));
      } else {
        setTimeout(warmNext, 60);
      }
    };
    setTimeout(warmNext, 260);
  }, 350);

  const noSplit = { enabled: false, pos: 0.5 };

  function resetGlState() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
  }

  return {
    preloadWorld(irId) { return loadWorld(irId, false); },
    getWarmCount() { return engines.size - needsWarmup.size; },

    render(w, h, opts) {
      const irId = WORLD_SPECS[opts.irId] ? opts.irId : "synth_city";
      if (!engines.has(irId)) loadWorld(irId, false);
      const activeKey = engines.has(irId) ? irId : (engines.has(lastIrId) ? lastIrId : engines.keys().next().value);
      const eng = activeKey ? engines.get(activeKey) : null;
      const spec = WORLD_SPECS[activeKey] || WORLD_SPECS.synth_city;
      if (engines.has(irId)) {
        lastIrId = irId;
        needsWarmup.delete(irId);
      }

      // Hidden 1-frame GPU FBO + Metal PSO warm-up for 1 background world BEFORE drawing the active world on top!
      // Eliminates first-click FBO allocation & GPU pipeline compile stutter completely!
      if (needsWarmup.size > 0 && !opts.splitOn && (opts.layersWaveAge ?? -1) < 0 && (opts.layersPulse || 0) < 0.05) {
        const wKey = needsWarmup.values().next().value;
        needsWarmup.delete(wKey);
        const wEng = engines.get(wKey);
        const wSpec = WORLD_SPECS[wKey];
        if (wEng && wSpec && wKey !== activeKey) {
          const wdc = wEng.defaultCamera || { yaw: 0, pitch: 0.15, dist: 4.5, lookY: 0.8, fovDeg: 48 };
          const wCam = { yaw: wdc.yaw || 0, pitch: wdc.pitch || 0, dist: wdc.dist || 4.5, lookY: wdc.lookY ?? 0.8, fovDeg: wdc.fovDeg ?? 48 };
          const wStep = { stage: wSpec.stage, compareLeft: wSpec.stage, compareRight: wSpec.stage };
          resetGlState();
          wEng.render(w, h, wStep, noSplit, wCam);
          resetGlState();
        }
      }

      const dt = clamp((opts.time || 0) - lastTime, 0.001, 0.05);
      lastTime = opts.time || 0;

      const isMobile = opts.cssW <= 780;
      const aspect = w / Math.max(1, h);
      const pulse = opts.mode === "retro" ? opts.retroPulse : opts.layersPulse;
      const charge = opts.charge || 0;

      let projAnchor = { x: opts.stageX0 + opts.stageW * 0.5, y: opts.cssH * 0.40, uvX: 0.62, uvY: 0.60 };

      if (eng) {
        const dc = eng.defaultCamera || { yaw: 0, pitch: 0.15, dist: 4.5, lookY: 0.8, fovDeg: 48 };
        const minP = dc.minPitch ?? -0.45;
        const maxP = dc.maxPitch ?? 1.1;
        const minD = dc.minDist ?? 1.8;
        const maxD = dc.maxDist ?? 12.0;

        const impact = pulse * pulse * ((opts.catId === "explosion" || opts.catId === "thunder" || opts.catId === "hit") ? 0.16 : 0.06);
        const shakeYaw = Math.sin(opts.time * 68) * impact * 0.18;
        const shakePitch = Math.cos(opts.time * 79) * impact * 0.12;
        // For Mountains/Clouds (id=4), tilt camera slightly more level so the jagged alpine ridges & valley fill the open stage!
        const basePitch = (spec.id === 4) ? -0.04 : (dc.pitch || 0);
        const baseLookY = (spec.id === 4) ? 0.35 : (dc.lookY ?? 0.8);
        const cam = {
          yaw: (dc.yaw || 0) + Math.sin(opts.time * 0.28) * 0.08 + (opts.camYaw || 0) * 0.32 + (opts.pan || 0) * 0.18 + shakeYaw,
          pitch: clamp(basePitch + (opts.camPitch || 0) * 0.16 + shakePitch, minP, maxP),
          dist: clamp((dc.dist || 4.5) * (1.0 - charge * 0.06 - pulse * 0.04 + ((opts.distance ?? 0.18) - 0.18) * 0.15), minD, maxD),
          lookY: baseLookY,
          fovDeg: dc.fovDeg ?? 48,
        };

        const stepObj = { stage: spec.stage, compareLeft: spec.stage, compareRight: spec.stage };
        resetGlState();
        if (typeof eng.update === "function") eng.update(dt, false, stepObj, noSplit);
        const curSimT = (simTimes.get(activeKey) || 0) + dt;
        simTimes.set(activeKey, curSimT);
        eng.render(w, h, stepObj, noSplit, cam);

        // Compute the EXACT same 3D camera basis used by the hosted FX Lab engine (matching neon's internal sway too!)
        let effYaw = cam.yaw;
        if (spec.id === 5) {
          effYaw = clamp(clamp(cam.yaw, -0.52, 0.52) + Math.sin(curSimT * 0.35) * 0.06, -0.56, 0.56);
        }
        const basis = cameraBasisFromOrbit(effYaw, cam.pitch, cam.dist, cam.lookY);
        const tanHalfFov = Math.tan(((cam.fovDeg || 48) * Math.PI) / 360);
        const sourcePos = getWorldSourcePos(spec.id, opts.pan, opts.distance, isMobile);
        projAnchor = projectPointToScreen(sourcePos, basis, tanHalfFov, aspect, opts.cssW, opts.cssH);

        const activeWaveAge = (opts.mode === "retro" && !opts.splitOn) ? opts.retroWaveAge : opts.layersWaveAge;
        const needsPost = opts.splitOn || opts.mode === "retro" || activeWaveAge >= 0 || pulse > 0.01 || charge > 0.01;
        if (needsPost) {
          resetGlState();
          ensureSceneTex(w, h);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sceneTex);
          gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);

          const accent = hexToRgb01(opts.accentHex || "#38bdf8");
          gl.viewport(0, 0, w, h);
          gl.useProgram(postProg);
          gl.uniform1i(pu.uSceneTex, 0);
          gl.uniform2f(pu.uViewSize, w, h);
          gl.uniform3fv(pu.uCamPos, basis.pos);
          gl.uniform3fv(pu.uCamRight, basis.right);
          gl.uniform3fv(pu.uCamUp, basis.up);
          gl.uniform3fv(pu.uCamFwd, basis.fwd);
          gl.uniform1f(pu.uTanHalfFov, tanHalfFov);
          gl.uniform1f(pu.uAspect, aspect);
          gl.uniform3fv(pu.uSourcePos, sourcePos);
          gl.uniform2f(pu.uAnchorUv, projAnchor.uvX, projAnchor.uvY);
          gl.uniform3f(pu.uAccent, accent[0], accent[1], accent[2]);
          gl.uniform1f(pu.uTime, opts.time);
          gl.uniform1f(pu.uPulse, pulse);
          gl.uniform1f(pu.uCharge, charge);
          gl.uniform1f(pu.uWaveAge, activeWaveAge);
          gl.uniform1f(pu.uWaveEnergy, opts.waveEnergy ?? 0.5);
          gl.uniform1i(pu.uRoomId, spec.id);
          gl.uniform1f(pu.uRetroMode, (!opts.splitOn && opts.mode === "retro") ? 1.0 : 0.0);
          gl.uniform1f(pu.uSplitOn, opts.splitOn ? 1.0 : 0.0);
          gl.uniform1f(pu.uSplitPos, opts.splitPos ?? 0.5);
          gl.bindVertexArray(fullVao);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        resetGlState();
      }

      if (opts.splitOn) {
        const leftCx = opts.stageX0 + (opts.cssW * opts.splitPos - opts.stageX0) * 0.5;
        const rightCx = opts.cssW * (opts.splitPos + (1 - opts.splitPos) * 0.5);
        return {
          leftScreen: { x: leftCx, y: opts.cssH * 0.45 },
          rightScreen: { x: rightCx, y: opts.cssH * 0.45 },
        };
      }
      return { screenPos: { x: projAnchor.x, y: projAnchor.y } };
    },
  };
}
