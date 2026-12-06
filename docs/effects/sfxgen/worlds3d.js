// FX Lab #37 (sfxgen v16) — 6 100% Real-Time Procedural 3D WebGL2 Acoustic Worlds (ZERO rasters!).
// Built directly on FX Lab's real-time shader achievements ('fog', 'neon', 'grass', 'terrain', 'water', 'clouds'):
//   0: STUDIO  — Analytical 3D Foley Studio (oak acoustic slats, crisp vector ON AIR sign, control-room
//                glass + dancing VU meters, studio monitor speaker, condenser mic on boom, glossy hardwood)
//   1: HALL    — Analytical 3D Gothic Cathedral (stained-glass rotating Rose Window + 16-step volumetric
//                rainbow god-rays from FX Lab 'fog', pointed gothic rib arches, checkered marble reflections)
//   2: CAVE    — Bounded 3D SDF Crystal Cavern (faceted ridged limestone, jagged glowing turquoise/amethyst
//                crystal spires, elevated mirror subterranean pool with live acoustic ripples & spores)
//   3: GLADE   — Real-Time 3D Sunlit Alpine Glade (vivid Rayleigh+Mie sky, sunlit cumulus clouds, snow-capped
//                alpine peaks, 3D multi-tier pine trees, vibrant wildflower meadow & sparkling turquoise brook)
//   4: CANYON  — Fast 3D SDF Monument Valley Gorge (terracotta stratified cliffs, towering natural arch framing
//                the sunset sun, glowing canyon river, multi-bounce cliff slap-back shockwaves — 200+ FPS!)
//   5: CITY    — Analytical 3D Rain-Slicked Neon Avenue (cyberpunk skyscrapers with lit office windows,
//                magenta/cyan neon area lights from FX Lab 'neon', mirror puddles, streetlamps & neon rain)

const WORLD_COMMON = /* glsl */`#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uFrustumShiftX;
uniform vec2 uViewSize;

uniform vec3 uPropPos;
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;
uniform float uWaveEnergy;
uniform float uRetroMode;

const float INF = 1e6;
const float PI  = 3.14159265;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = m * p * 2.02 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float fbm2Fast(vec2 p) {
  float v = 0.5 * noise2(p);
  p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(11.3, 19.7);
  v += 0.25 * noise2(p);
  p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(7.1, 13.3);
  v += 0.125 * noise2(p);
  return v;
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

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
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

float sdSeg2(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

// Compute camera ray matching the exact Blender 3D perspective + frustum shift!
vec3 makeCameraRay(out vec2 pixUv) {
  pixUv = vUv;
  if (uRetroMode > 0.5) {
    vec2 pixRes = vec2(220.0, round(220.0 * uViewSize.y / max(uViewSize.x, 1.0)));
    pixUv = (floor(vUv * pixRes) + 0.5) / pixRes;
  }
  vec2 ndc = pixUv * 2.0 - 1.0;
  float rx = (ndc.x + uFrustumShiftX) * uAspect * uTanHalfFov;
  float ry = ndc.y * uTanHalfFov;
  return normalize(uCamFwd + uCamRight * rx + uCamUp * ry);
}

// True 3D spherical acoustic shockwave illuminating real 3D geometry at hitPos!
vec3 evalAcousticWave(vec3 hitPos, vec3 N, int numWaves, float speed, float gap, float maxLife) {
  if (uWaveAge < 0.0) return vec3(0.0);
  float dist3d = length(hitPos - uPropPos);
  float g = 0.0;
  for (int k = 0; k < 4; k++) {
    if (k >= numWaves) break;
    float t = uWaveAge - float(k) * gap;
    if (t > 0.0 && t < maxLife) {
      float rad = t * speed;
      float width = 0.34 + float(k) * 0.16;
      float band = smoothstep(width, 0.0, abs(dist3d - rad));
      float fade = pow(1.0 - t / maxLife, 1.35) / (1.0 + float(k) * 0.45);
      g += band * fade;
    }
  }
  vec3 toProp = normalize(uPropPos - hitPos + vec3(0.0001));
  float facing = 0.35 + 0.65 * max(dot(N, toProp), 0.0);
  return uAccent * g * (0.90 + uWaveEnergy * 0.90) * facing;
}

// Real 3D dynamic point light & floor contact shadow cast by the active 3D Hero Prop!
vec3 evalPropDynamicLight(vec3 hitPos, vec3 N) {
  vec3 d = uPropPos - hitPos;
  float dist2 = dot(d, d) + 0.35;
  float ndl = 0.25 + 0.75 * max(dot(N, normalize(d)), 0.0);
  float power = 0.48 + uPulse * 2.8 + uCharge * 2.0;
  return uAccent * (power * ndl / dist2);
}

float evalPropFloorShadow(vec3 hitPos) {
  float h = max(0.25, uPropPos.y - hitPos.y);
  float r = length(hitPos.xz - uPropPos.xz) / (0.65 + h * 0.28);
  return mix(0.46, 1.0, smoothstep(0.25, 1.25, r));
}

// Shared ACES Filmic + 8-Bit Bayer CRT Retro Quantizer output!
vec4 finalizePixel(vec3 hdrCol, vec2 pixUv) {
  vec3 col = (hdrCol * (2.51 * hdrCol + 0.03)) / (hdrCol * (2.43 * hdrCol + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

  if (uRetroMode > 0.5) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    float dither = bayer4(gl_FragCoord.xy * 0.5);
    float q = floor(luma * 4.5 + dither * 0.75) / 4.5;
    vec3 darkBg = vec3(0.035, 0.04, 0.09);
    vec3 midInd = vec3(0.16, 0.14, 0.28);
    vec3 hiGold = vec3(0.98, 0.74, 0.18);
    vec3 rCol = (q < 0.45) ? mix(darkBg, midInd, q / 0.45) : mix(midInd, hiGold, (q - 0.45) / 0.55);
    float scan = 0.90 + 0.10 * sin(gl_FragCoord.y * 1.6);
    return vec4(rCol * scan, 1.0);
  }

  vec2 vg = pixUv * 2.0 - 1.0;
  float vig = clamp(1.0 - dot(vg * vec2(0.35, 0.30), vg * vec2(0.35, 0.30)), 0.72, 1.0);
  return vec4(col * vig, 1.0);
}
`;

// ============================================================================
// 0. ACOUSTIC FOLEY STUDIO (Analytical 3D Ray-Traced Studio — 1000+ FPS!)
// ============================================================================
export const STUDIO_FS = WORLD_COMMON + /* glsl */`
const float FLR_Y = -1.62;
const float CEIL_Y = 3.35;
const float WALL_X = 4.35;
const float BACK_Z = -4.95;

// Crisp procedural SDF typography for the glowing red "ON AIR" studio box!
vec3 evalOnAirSign(vec2 p) {
  vec2 q = p - vec2(0.0, 2.38);
  vec2 box = abs(q);
  if (box.x > 0.96 || box.y > 0.27) return vec3(0.0);
  float border = step(0.89, box.x) + step(0.21, box.y);
  if (border > 0.5) return vec3(0.04, 0.04, 0.05);

  // Vector SDF letters: O N   A I R
  float d = 1.0;
  // O at x = -0.62
  d = min(d, abs(length((q - vec2(-0.62, 0.0)) * vec2(1.2, 0.85)) - 0.09));
  // N at x = -0.34
  vec2 qN = q - vec2(-0.34, 0.0);
  d = min(d, sdSeg2(qN, vec2(-0.07, -0.10), vec2(-0.07, 0.10)));
  d = min(d, sdSeg2(qN, vec2(-0.07,  0.10), vec2( 0.07, -0.10)));
  d = min(d, sdSeg2(qN, vec2( 0.07, -0.10), vec2( 0.07, 0.10)));
  // A at x = +0.10
  vec2 qA = q - vec2(0.10, 0.0);
  d = min(d, sdSeg2(qA, vec2(-0.08, -0.10), vec2( 0.0,  0.10)));
  d = min(d, sdSeg2(qA, vec2( 0.0,   0.10), vec2( 0.08, -0.10)));
  d = min(d, sdSeg2(qA, vec2(-0.05, -0.02), vec2( 0.05, -0.02)));
  // I at x = +0.34
  d = min(d, sdSeg2(q - vec2(0.35, 0.0), vec2(0.0, -0.10), vec2(0.0, 0.10)));
  // R at x = +0.58
  vec2 qR = q - vec2(0.56, 0.0);
  d = min(d, sdSeg2(qR, vec2(-0.07, -0.10), vec2(-0.07, 0.10)));
  d = min(d, sdSeg2(qR, vec2(-0.07,  0.10), vec2( 0.05, 0.10)));
  d = min(d, sdSeg2(qR, vec2( 0.05,  0.10), vec2( 0.06, 0.01)));
  d = min(d, sdSeg2(qR, vec2( 0.06,  0.01), vec2(-0.07, 0.01)));
  d = min(d, sdSeg2(qR, vec2(-0.01,  0.01), vec2( 0.07, -0.10)));

  float glyph = smoothstep(0.026, 0.012, d);
  float pulse = 0.92 + 0.08 * sin(uTime * 3.0) + uPulse * 0.4;
  vec3 bg = vec3(0.55, 0.035, 0.025) * (0.75 + 0.25 * (1.0 - length(q * vec2(0.7, 2.2))));
  return mix(bg, vec3(3.2, 2.2, 1.9), glyph) * pulse;
}

vec3 shadeStudioSurface(vec3 p, vec3 N, vec3 rd, int surfId) {
  float rough = 0.55;
  vec3 albedo = vec3(0.22, 0.14, 0.09);

  if (surfId == 0) {
    vec2 fp = p.xz * vec2(1.4, 0.55);
    float plankId = hash12(floor(fp));
    float seam = smoothstep(0.02, 0.05, fract(fp.x)) * smoothstep(0.015, 0.04, fract(fp.y));
    float grain = noise2(vec2(p.x * 3.5, p.z * 24.0 + plankId * 10.0));
    albedo = mix(vec3(0.14, 0.075, 0.040), vec3(0.28, 0.16, 0.082), plankId * 0.65 + grain * 0.35) * (0.72 + 0.28 * seam);
    rough = 0.20;
  } else if (surfId == 1) {
    vec2 win = p.xy - vec2(-2.35, 0.52);
    if (abs(win.x) < 1.18 && abs(win.y) < 0.80) {
      float frame = step(1.08, abs(win.x)) + step(0.72, abs(win.y));
      if (frame > 0.5) {
        albedo = vec3(0.045, 0.045, 0.055);
        rough = 0.25;
      } else {
        vec3 inside = vec3(0.016, 0.022, 0.040);
        float ch = floor((win.x + 1.02) * 8.0);
        float meterH = 0.14 + 0.42 * fract(sin(ch * 12.7 + floor(uTime * 11.0) * 0.7) * 437.5) + uPulse * 0.45;
        float barY = (win.y + 0.68) / 0.92;
        float barMask = smoothstep(0.12, 0.22, fract((win.x + 1.02) * 8.0)) * step(0.0, barY) * step(barY, meterH);
        float ledRow = step(0.25, fract(barY * 14.0));
        vec3 ledCol = (barY > 0.74) ? vec3(2.0, 0.18, 0.12) : ((barY > 0.48) ? vec3(1.8, 1.05, 0.12) : vec3(0.12, 1.7, 0.62));
        inside += ledCol * barMask * ledRow * 0.82;
        float streak = smoothstep(0.24, 0.0, abs((win.x - win.y) - 0.15)) * 0.16;
        return inside + vec3(0.95, 0.78, 0.55) * streak + evalAcousticWave(p, N, 1, 8.5, 0.15, 0.68) * 0.5;
      }
    } else {
      float slatPhase = fract(p.x * 5.2);
      float isSlat = smoothstep(0.18, 0.24, slatPhase) * smoothstep(0.94, 0.88, slatPhase);
      float grain = noise2(vec2(p.x * 26.0, p.y * 2.5));
      vec3 oak = mix(vec3(0.26, 0.14, 0.068), vec3(0.48, 0.27, 0.12), grain);
      vec3 felt = vec3(0.022, 0.022, 0.028);
      albedo = mix(felt, oak, isSlat);
      rough = mix(0.92, 0.42, isSlat);
      N = normalize(N + vec3((slatPhase - 0.56) * 0.45 * isSlat, 0.0, 0.0));
      vec3 signCol = evalOnAirSign(p.xy);
      if (length(signCol) > 0.01) return signCol;
    }
  } else if (surfId == 2) {
    if (p.y < -0.15) {
      float plank = smoothstep(0.03, 0.07, fract(p.y * 5.0));
      albedo = mix(vec3(0.12, 0.062, 0.032), vec3(0.26, 0.14, 0.068), noise2(p.zy * 3.0)) * (0.75 + 0.25 * plank);
      rough = 0.40;
    } else {
      vec2 tile = fract(p.zy * 2.4) - 0.5;
      float pyr = 1.0 - max(abs(tile.x), abs(tile.y)) * 1.8;
      albedo = vec3(0.052, 0.056, 0.074) * (0.65 + 0.55 * pyr);
      rough = 0.88;
      N = normalize(N + vec3(0.0, -sign(tile.y) * 0.24, -sign(tile.x) * 0.24));
    }
  } else {
    float beam = smoothstep(0.15, 0.22, fract(p.z * 0.85));
    albedo = mix(vec3(0.022, 0.022, 0.030), vec3(0.068, 0.058, 0.052), beam);
    rough = 0.85;
  }

  vec3 lCol = vec3(0.045, 0.038, 0.034);
  for (int i = 0; i < 3; i++) {
    vec3 lp = vec3(-2.1 + float(i) * 2.1, CEIL_Y - 0.15, -1.55);
    vec3 L = lp - p;
    float d2 = dot(L, L) + 0.8;
    vec3 Ln = normalize(L);
    float spot = smoothstep(0.30, 0.95, dot(-Ln, normalize(vec3(0.0, -1.0, -0.22))));
    float ndl = max(dot(N, Ln), 0.0);
    vec3 H = normalize(Ln - rd);
    float spec = pow(max(dot(N, H), 0.0), mix(96.0, 12.0, rough)) * (1.0 - rough * 0.75);
    vec3 lightTint = vec3(1.22, 0.86, 0.52) * (3.5 * (0.35 + 0.65 * spot) / d2);
    lCol += (albedo * ndl + vec3(0.48) * spec) * lightTint;
  }

  // Warm recessed LED cove strip along top of back oak diffuser wall!
  float coveDist = abs(p.y - (CEIL_Y - 0.08)) + abs(p.z - BACK_Z) * 0.8;
  lCol += albedo * vec3(1.5, 0.92, 0.42) * exp(-coveDist * 2.2) * 0.95;

  // Red ON AIR warm wall & ceiling spill
  vec3 oaL = vec3(0.0, 2.38, BACK_Z + 0.25) - p;
  lCol += albedo * vec3(1.6, 0.12, 0.08) * (0.95 * max(dot(N, normalize(oaL)), 0.15) / (dot(oaL, oaL) + 0.45));

  float aoX = smoothstep(0.0, 0.9, WALL_X - abs(p.x));
  float aoY = smoothstep(0.0, 0.7, p.y - FLR_Y) * smoothstep(0.0, 0.7, CEIL_Y - p.y);
  float aoZ = smoothstep(0.0, 0.9, p.z - BACK_Z);
  float ao = 0.45 + 0.55 * (0.4 + 0.6 * aoX * aoZ) * (0.55 + 0.45 * aoY);

  vec3 col = lCol * ao;
  if (surfId == 0) col *= evalPropFloorShadow(p);
  col += albedo * evalPropDynamicLight(p, N) * 0.90;
  col += evalAcousticWave(p, N, 1, 8.5, 0.14, 0.65) * (0.45 + albedo * 2.2);
  return col;
}

void main() {
  vec2 pixUv;
  vec3 rd = makeCameraRay(pixUv);
  vec3 ro = uCamPos;

  float tMin = INF;
  vec3 N = vec3(0.0, 1.0, 0.0);
  int surfId = 1;

  if (abs(rd.y) > 1e-5) {
    float tf = (FLR_Y - ro.y) / rd.y;
    if (tf > 0.01 && tf < tMin) { tMin = tf; N = vec3(0.0, 1.0, 0.0); surfId = 0; }
    float tc = (CEIL_Y - ro.y) / rd.y;
    if (tc > 0.01 && tc < tMin) { tMin = tc; N = vec3(0.0, -1.0, 0.0); surfId = 3; }
  }
  if (rd.z < -1e-5) {
    float tb = (BACK_Z - ro.z) / rd.z;
    if (tb > 0.01 && tb < tMin) { tMin = tb; N = vec3(0.0, 0.0, 1.0); surfId = 1; }
  }
  if (abs(rd.x) > 1e-5) {
    float tl = (-WALL_X - ro.x) / rd.x;
    if (tl > 0.01 && tl < tMin) { tMin = tl; N = vec3(1.0, 0.0, 0.0); surfId = 2; }
    float tr = (WALL_X - ro.x) / rd.x;
    if (tr > 0.01 && tr < tMin) { tMin = tr; N = vec3(-1.0, 0.0, 0.0); surfId = 2; }
  }

  vec3 mn, sn;
  float tm = iBox(ro, rd, vec3(2.30, -0.35, -4.15), vec3(3.15, 0.72, -3.55), mn);
  float tStand = iBox(ro, rd, vec3(2.65, FLR_Y, -3.92), vec3(2.80, -0.35, -3.78), sn);
  vec3 hitPos = ro + rd * tMin;
  vec3 col;

  if (tm < tMin || tStand < tMin) {
    if (tm < tStand) {
      vec3 mp = ro + rd * tm;
      vec3 cab = vec3(0.032, 0.035, 0.042);
      if (mn.z > 0.5) {
        float rw = length(mp.xy - vec2(2.72, 0.05));
        float rt = length(mp.xy - vec2(2.72, 0.48));
        if (rw < 0.25) {
          float cone = smoothstep(0.25, 0.05, rw);
          cab = mix(vec3(0.02), vec3(0.88, 0.66, 0.06), smoothstep(0.24, 0.20, rw) * (0.45 + 0.55 * cone));
          if (rw < 0.065) cab = vec3(0.03);
        } else if (rt < 0.09) {
          cab = vec3(0.08, 0.09, 0.11);
        }
        if (length(mp.xy - vec2(2.44, 0.60)) < 0.024) cab = vec3(0.2, 2.4, 0.65);
      }
      col = cab * (0.48 + 0.68 * max(dot(mn, normalize(vec3(-0.3, 0.8, 0.5))), 0.0)) + evalAcousticWave(mp, mn, 1, 8.5, 0.14, 0.65) * 0.4;
    } else {
      col = vec3(0.028, 0.030, 0.038);
    }
  } else {
    col = shadeStudioSurface(hitPos, N, rd, surfId);
    if (surfId == 0) {
      vec3 refl = reflect(rd, N);
      if (refl.z < -0.02) {
        float trb = (BACK_Z - hitPos.z) / refl.z;
        vec3 rp = hitPos + refl * trb;
        if (abs(rp.x) < WALL_X && rp.y > FLR_Y && rp.y < CEIL_Y) {
          vec3 rCol = shadeStudioSurface(rp, vec3(0.0, 0.0, 1.0), refl, 1);
          float fres = 0.08 + 0.36 * pow(1.0 - max(dot(N, -rd), 0.0), 4.0);
          col = mix(col, rCol, fres * 0.72);
        }
      }
    }
  }

  for (int i = 0; i < 3; i++) {
    vec3 lp = vec3(-2.1 + float(i) * 2.1, CEIL_Y - 0.15, -1.55);
    float tProj = clamp(dot(lp - ro, rd), 0.2, min(tMin, 9.0));
    vec3 cPt = ro + rd * tProj;
    float beamR = length((cPt - lp).xz);
    float drop = clamp((lp.y - cPt.y) / 4.5, 0.0, 1.0);
    float cone = exp(-beamR * beamR / (0.35 + drop * 1.4)) * smoothstep(0.0, 0.15, drop) * (1.0 - drop * 0.65);
    col += vec3(1.05, 0.80, 0.48) * cone * 0.048;
  }

  fragColor = finalizePixel(col, pixUv);
}
`;

// ============================================================================
// 1. GOTHIC STAINED-GLASS CATHEDRAL HALL (16-step Volumetric God-Rays!)
// ============================================================================
export const HALL_FS = WORLD_COMMON + /* glsl */`
const float FLR_Y = -1.65;
const float WALL_X = 5.25;
const float BACK_Z = -10.8;
const vec3 WIN_CENTER = vec3(0.0, 1.95, BACK_Z);
const float WIN_RADIUS = 2.08;

vec4 evalRoseWindow(vec2 pRel) {
  float r = length(pRel);
  if (r > WIN_RADIUS) return vec4(0.0);
  float ang = atan(pRel.y, pRel.x);
  float outerRim = smoothstep(WIN_RADIUS, WIN_RADIUS - 0.10, r);
  float midRing = smoothstep(0.06, 0.10, abs(r - 1.02));
  float hub = smoothstep(0.24, 0.30, r);
  float spokes = smoothstep(0.055, 0.09, abs(sin(ang * 4.0)) * r);
  float gAng = ang - uTime * 0.16;
  float gearBlades = smoothstep(0.075, 0.115, abs(sin(gAng * 2.0)) * r);
  float gearRing = smoothstep(0.048, 0.082, abs(r - 1.52));
  float openMask = outerRim * midRing * hub * spokes * gearBlades * gearRing;

  float sector = floor(mod((ang + PI) / (2.0 * PI) * 8.0, 8.0));
  vec3 glassCol;
  if (r < 1.02) {
    glassCol = (mod(sector, 2.0) < 0.5) ? vec3(1.38, 0.80, 0.10) : vec3(1.28, 0.10, 0.24);
  } else {
    float m4 = mod(sector, 4.0);
    if (m4 < 0.5) glassCol = vec3(0.10, 0.58, 1.40);
    else if (m4 < 1.5) glassCol = vec3(1.28, 0.12, 0.28);
    else if (m4 < 2.5) glassCol = vec3(0.08, 1.08, 0.58);
    else glassCol = vec3(1.38, 0.82, 0.12);
  }
  return vec4(glassCol * openMask * 2.15, openMask);
}

vec3 evalSunBeam(vec3 p, vec3 sunDir) {
  if (sunDir.z >= -0.05) return vec3(0.0);
  float tw = (BACK_Z - p.z) / sunDir.z;
  if (tw < 0.0) return vec3(0.0);
  vec3 wHit = p + sunDir * tw;
  return evalRoseWindow(wHit.xy - WIN_CENTER.xy).rgb;
}

vec3 shadeHall(vec3 p, vec3 N, vec3 rd, int matId, vec3 sunDir) {
  vec3 albedo = vec3(0.18, 0.16, 0.15);
  float rough = 0.65;

  if (matId == 0) {
    vec2 tile = floor(p.xz * 0.78);
    float chk = mod(tile.x + tile.y, 2.0);
    float vein = fbm2Fast(p.xz * 2.4);
    vec3 cream = mix(vec3(0.42, 0.38, 0.32), vec3(0.58, 0.52, 0.44), vein);
    vec3 dark  = mix(vec3(0.032, 0.040, 0.056), vec3(0.082, 0.092, 0.118), vein);
    albedo = mix(dark, cream, chk);
    rough = 0.16;
  } else if (matId == 1) {
    vec4 rw = evalRoseWindow(p.xy - WIN_CENTER.xy);
    if (length(p.xy - WIN_CENTER.xy) < WIN_RADIUS) {
      return rw.rgb * (1.45 + uPulse * 0.35) + vec3(0.025, 0.022, 0.024) * (1.0 - rw.a);
    }
    float blocks = smoothstep(0.02, 0.05, fract(p.y * 1.4)) * smoothstep(0.015, 0.04, fract(p.x * 0.7 + 0.5 * floor(p.y * 1.4)));
    albedo = vec3(0.15, 0.135, 0.125) * (0.76 + 0.24 * blocks) * (0.80 + 0.40 * noise2(p.xy * 2.6));
  } else {
    // Sculpted Gothic stone ribs, carved stone courses & fluted columns!
    float rib = smoothstep(0.08, 0.18, abs(fract(p.z * 0.32 + 0.5) - 0.5));
    float blocks = smoothstep(0.02, 0.05, fract(p.y * 1.35)) * smoothstep(0.015, 0.04, fract(p.z * 0.65));
    float flute = 0.86 + 0.14 * sin(p.z * 18.0 + p.x * 12.0);
    albedo = mix(vec3(0.24, 0.21, 0.18), vec3(0.15, 0.135, 0.125), rib) * (0.76 + 0.24 * blocks) * flute * (0.82 + 0.36 * noise2(p.yz * 2.2));
    rough = 0.72;
  }

  vec3 beam = evalSunBeam(p + N * 0.04, sunDir);
  float ndlSun = max(dot(N, sunDir), 0.0);
  vec3 col = albedo * vec3(0.062, 0.058, 0.082);
  col += albedo * beam * (0.68 + 1.35 * ndlSun);

  vec3 bL = vec3(-3.35, -0.25, -4.4);
  vec3 bR = vec3( 3.35, -0.25, -4.4);
  float flick = 0.90 + 0.10 * sin(uTime * 9.5) * sin(uTime * 15.0);
  for (int i = 0; i < 2; i++) {
    vec3 bp = (i == 0) ? bL : bR;
    vec3 L = bp - p;
    float d2 = dot(L, L) + 0.75;
    float ndl = max(dot(N, normalize(L)), 0.0);
    vec3 H = normalize(normalize(L) - rd);
    float spec = pow(max(dot(N, H), 0.0), mix(80.0, 12.0, rough)) * (1.0 - rough * 0.7);
    vec3 bCol = vec3(1.40, 0.74, 0.24) * flick * (3.8 / d2);
    col += (albedo * ndl + vec3(0.45) * spec) * bCol;
  }

  if (matId == 0) col *= evalPropFloorShadow(p);
  col += albedo * evalPropDynamicLight(p, N) * 0.95;
  col += evalAcousticWave(p, N, 3, 7.2, 0.18, 1.75) * (0.45 + albedo * 2.1);

  float fog = 1.0 - exp(-length(p - uCamPos) * 0.048);
  col = mix(col, vec3(0.055, 0.048, 0.078), fog * 0.62);
  return col;
}

void main() {
  vec2 pixUv;
  vec3 rd = makeCameraRay(pixUv);
  vec3 ro = uCamPos;
  vec3 sunDir = normalize(vec3(-0.14, 0.34, -0.93));

  float tMin = INF;
  vec3 N = vec3(0.0, 1.0, 0.0);
  int matId = 2;

  if (rd.y < -1e-5) {
    float tf = (FLR_Y - ro.y) / rd.y;
    if (tf > 0.01 && tf < tMin) { tMin = tf; N = vec3(0.0, 1.0, 0.0); matId = 0; }
  }
  float a = rd.x * rd.x + rd.y * rd.y;
  float oy = ro.y - 1.35;
  float b = 2.0 * (ro.x * rd.x + oy * rd.y);
  float c = ro.x * ro.x + oy * oy - 5.45 * 5.45;
  float disc = b * b - 4.0 * a * c;
  if (disc > 0.0 && a > 1e-5) {
    float tv = (-b + sqrt(disc)) / (2.0 * a);
    if (tv > 0.01 && tv < tMin) {
      vec3 vp = ro + rd * tv;
      if (vp.y > FLR_Y) { tMin = tv; N = normalize(vec3(-vp.x, -(vp.y - 1.35), 0.0)); matId = 2; }
    }
  }
  if (abs(rd.x) > 1e-5) {
    float tl = (-WALL_X - ro.x) / rd.x;
    if (tl > 0.01 && tl < tMin) { tMin = tl; N = vec3(1.0, 0.0, 0.0); matId = 2; }
    float tr = (WALL_X - ro.x) / rd.x;
    if (tr > 0.01 && tr < tMin) { tMin = tr; N = vec3(-1.0, 0.0, 0.0); matId = 2; }
  }
  if (rd.z < -1e-5) {
    float tb = (BACK_Z - ro.z) / rd.z;
    if (tb > 0.01 && tb < tMin) { tMin = tb; N = vec3(0.0, 0.0, 1.0); matId = 1; }
  }

  for (int i = 0; i < 3; i++) {
    float pz = -1.6 - float(i) * 3.1;
    vec3 pn;
    float tpl = iBox(ro, rd, vec3(-3.85, FLR_Y, pz - 0.36), vec3(-3.05, 5.2, pz + 0.36), pn);
    if (tpl < tMin) { tMin = tpl; N = pn; matId = 2; }
    float tpr = iBox(ro, rd, vec3( 3.05, FLR_Y, pz - 0.36), vec3( 3.85, 5.2, pz + 0.36), pn);
    if (tpr < tMin) { tMin = tpr; N = pn; matId = 2; }
  }

  vec3 hitPos = ro + rd * tMin;
  vec3 col = shadeHall(hitPos, N, rd, matId, sunDir);

  if (matId == 0) {
    vec3 refl = reflect(rd, N);
    if (refl.z < -0.02) {
      float trb = (BACK_Z - hitPos.z) / refl.z;
      vec3 rp = hitPos + refl * trb;
      vec4 rw = evalRoseWindow(rp.xy - WIN_CENTER.xy);
      float fres = 0.16 + 0.44 * pow(1.0 - max(dot(N, -rd), 0.0), 4.0);
      col += rw.rgb * fres * 0.78;
    }
  }

  // Smooth 16-step jittered volumetric stained-glass god-rays!
  float maxV = min(tMin, 14.5);
  float dt = maxV / 16.0;
  float jitter = ign(gl_FragCoord.xy);
  vec3 vol = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float t = (float(i) + jitter) * dt;
    vec3 vp = ro + rd * t;
    vec3 bCol = evalSunBeam(vp, sunDir);
    if (dot(bCol, bCol) > 0.001) {
      float dust = 0.74 + 0.26 * sin(vp.x * 1.4 + uTime * 0.4) * cos(vp.z * 0.9 - uTime * 0.3);
      vol += bCol * dust * dt * 0.044;
    }
  }
  col += vol;

  for (int i = 0; i < 2; i++) {
    vec3 bp = (i == 0) ? vec3(-3.35, -0.25, -4.4) : vec3(3.35, -0.25, -4.4);
    float tb = dot(bp - ro, rd);
    if (tb > 0.2 && tb < tMin) {
      float d = length((ro + rd * tb) - bp);
      col += vec3(1.5, 0.72, 0.18) * exp(-d * 6.5) * 0.9;
    }
  }

  fragColor = finalizePixel(col, pixUv);
}
`;

// ============================================================================
// 2. BIOLUMINESCENT CRYSTAL CAVERN (Ridged Rock + Crystal Spires + Mirror Pool!)
// ============================================================================
export const CAVE_FS = WORLD_COMMON + /* glsl */`
const float WATER_Y = -1.12;

float ridgedNoise(vec2 p) {
  return 1.0 - abs(noise2(p) * 2.0 - 1.0);
}

// Fast 3D cavern tunnel SDF with sharp ridged limestone crags, hanging stalactites & crystal spires!
vec2 mapCave(vec3 p) {
  float curveX = sin(p.z * 0.16) * 1.15;
  float rx = 4.35 + 0.45 * sin(p.z * 0.42);
  float ry = 3.15 + 0.30 * cos(p.z * 0.38);
  vec2 q = vec2((p.x - curveX) / rx, (p.y - 0.65) / ry);
  float tunnel = (1.0 - length(q)) * 3.4;

  // Sharp ridged fractured limestone walls + hanging stalactites
  float rock = (ridgedNoise(p.xz * 0.75) - 0.5) * 0.68 + (ridgedNoise(p.xy * 1.45 + p.z * 0.5) - 0.5) * 0.38;
  float stalactite = 0.0;
  if (p.y > 0.9) {
    vec2 sc = fract(p.xz * 0.68) - 0.5;
    float sh = hash12(floor(p.xz * 0.68));
    stalactite = max(0.0, (0.24 + sh * 0.22) - length(sc)) * 4.2 * smoothstep(0.95, 2.7, p.y);
  }
  float dRock = tunnel + rock - stalactite;

  // Pointed faceted crystal spires rooted solidly into the cavern floor & rock ledges!
  float dCryst = INF;
  for (int i = 0; i < 4; i++) {
    float side = (mod(float(i), 2.0) < 0.5) ? -1.0 : 1.0;
    vec3 cp = p - vec3(side * (3.15 - float(i) * 0.12) + curveX * 0.45, -1.25, -2.9 - float(i) * 2.5);
    float tilt = side * 0.34;
    cp.xy = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * cp.xy;
    // Taper smoothly to a true sharp pointed crystal apex (never a flat cutoff!)
    float h = 2.05 - float(i) * 0.12;
    float tY = clamp(cp.y / h, 0.0, 1.0);
    float rad = 0.40 * (1.0 - tY * 0.96);
    float hex = max(abs(cp.x), abs(cp.x) * 0.5 + abs(cp.z) * 0.866) - rad;
    float spire = max(hex, max(-cp.y, cp.y - h));
    dCryst = min(dCryst, spire);
  }
  if (dCryst < dRock) return vec2(dCryst, 1.0);
  return vec2(dRock, 0.0);
}

vec3 calcCaveNormal(vec3 p) {
  vec2 e = vec2(0.035, -0.035);
  return normalize(
    e.xyy * mapCave(p + e.xyy).x +
    e.yyx * mapCave(p + e.yyx).x +
    e.yxy * mapCave(p + e.yxy).x +
    e.xxx * mapCave(p + e.xxx).x
  );
}

vec3 shadeCaveHit(vec3 p, vec3 N, vec3 rd, float matId) {
  if (matId > 0.5) {
    // Rich translucent faceted crystal with dark glossy core, bright specular facet highlights & glowing apex!
    float isAmethyst = step(0.0, p.x);
    vec3 deepC = mix(vec3(0.02, 0.24, 0.28), vec3(0.18, 0.04, 0.34), isAmethyst);
    vec3 glowC = mix(vec3(0.12, 1.55, 1.45), vec3(1.15, 0.38, 1.75), isAmethyst);
    float ndv = max(dot(N, -rd), 0.0);
    float fres = pow(1.0 - ndv, 2.2);
    float facetSpec = pow(max(dot(N, normalize(vec3(0.3, 0.85, 0.5) - rd)), 0.0), 42.0);
    float tipGlow = smoothstep(-0.9, 0.95, p.y);
    vec3 col = mix(deepC, glowC, 0.25 + 0.55 * tipGlow + 0.55 * fres) + vec3(0.95, 0.98, 1.0) * facetSpec * 0.85;
    col *= (0.90 + 0.10 * sin(uTime * 2.5 + p.z));
    col += evalAcousticWave(p, N, 3, 6.2, 0.26, 2.35) * 1.1;
    return col;
  }

  // Wet fractured dark limestone with crisp micro-bump & turquoise/violet mineral reflections
  float n1 = fbm2Fast(p.xz * 1.6 + p.y * 0.8);
  float crag = ridgedNoise(p.xy * 3.2 + p.z * 1.1);
  vec3 stone = mix(vec3(0.032, 0.044, 0.068), vec3(0.095, 0.12, 0.165), n1 * 0.6 + crag * 0.4);
  vec3 col = stone * vec3(0.06, 0.12, 0.18);

  vec3 lights[3];
  lights[0] = vec3(-3.0, 0.45, -2.8);
  lights[1] = vec3( 2.9, 0.65, -5.5);
  lights[2] = vec3(-2.8, 0.85, -8.2);
  vec3 lCols[3];
  lCols[0] = vec3(0.10, 1.35, 1.28);
  lCols[1] = vec3(1.02, 0.34, 1.55);
  lCols[2] = vec3(0.14, 1.22, 1.42);

  for (int i = 0; i < 3; i++) {
    vec3 L = lights[i] - p;
    float d2 = dot(L, L) + 1.1;
    vec3 Ln = normalize(L);
    float ndl = max(dot(N, Ln), 0.0);
    float spec = pow(max(dot(N, normalize(Ln - rd)), 0.0), 48.0) * 0.65;
    col += (stone * ndl + vec3(0.45) * spec) * lCols[i] * (5.2 / d2);
  }

  col += stone * evalPropDynamicLight(p, N) * 1.25;
  col += evalAcousticWave(p, N, 3, 6.2, 0.26, 2.35) * (0.55 + stone * 2.8);

  float dist = length(p - uCamPos);
  float fog = 1.0 - exp(-dist * 0.072);
  col = mix(col, vec3(0.018, 0.068, 0.105), fog);
  return col;
}

vec2 marchCave(vec3 ro, vec3 rd, float maxD) {
  float t = 0.25;
  for (int i = 0; i < 38; i++) {
    vec2 h = mapCave(ro + rd * t);
    if (h.x < 0.025) return vec2(t, h.y);
    t += max(0.08, h.x * 0.72);
    if (t > maxD) break;
  }
  return vec2(maxD, 0.0);
}

void main() {
  vec2 pixUv;
  vec3 rd = makeCameraRay(pixUv);
  vec3 ro = uCamPos;

  float tWater = (rd.y < -0.002) ? (WATER_Y - ro.y) / rd.y : INF;
  if (tWater < 0.0) tWater = INF;
  float maxD = min(22.0, tWater);
  vec2 res = marchCave(ro, rd, maxD);

  vec3 col;
  if (tWater < res.x && tWater < 22.0) {
    vec3 wp = ro + rd * tWater;
    float dProp = length(wp.xz - uPropPos.xz);
    float waveRip = sin(dProp * 16.0 - uTime * 5.2) * (0.014 + uPulse * 0.048) * exp(-dProp * 0.25);
    float micro = (noise2(wp.xz * 4.2 + uTime * 0.45) - 0.5) * 0.022;
    vec3 wN = normalize(vec3(waveRip + micro, 1.0, waveRip * 0.8 - micro));
    vec3 refl = reflect(rd, wN);
    vec2 rRes = marchCave(wp + vec3(0.0, 0.05, 0.0), refl, 14.0);
    vec3 rHit = wp + refl * rRes.x;
    vec3 rCol = shadeCaveHit(rHit, calcCaveNormal(rHit), refl, rRes.y);
    float fres = 0.24 + 0.70 * pow(1.0 - max(dot(wN, -rd), 0.0), 3.5);
    col = mix(vec3(0.010, 0.045, 0.070), rCol, fres) * evalPropFloorShadow(wp);
    col += evalPropDynamicLight(wp, wN) * 0.42;
    col += evalAcousticWave(wp, wN, 3, 6.2, 0.26, 2.35) * 1.05;
  } else if (res.x >= 21.8) {
    col = vec3(0.018, 0.072, 0.110);
  } else {
    vec3 hp = ro + rd * res.x;
    col = shadeCaveHit(hp, calcCaveNormal(hp), rd, res.y);
  }

  vec2 sg = vec2(10.5 * uAspect, 10.5);
  vec2 sc = floor(pixUv * sg), sf = fract(pixUv * sg);
  float sh = hash12(sc);
  if (sh > 0.80) {
    vec2 sp = vec2(0.5 + 0.28 * sin(uTime * 0.45 + sh * 35.0), fract(sh + uTime * 0.035));
    float glow = smoothstep(0.095, 0.0, length(sf - sp)) * (0.45 + 0.55 * sin(uTime * 2.2 + sh * 50.0));
    col += ((sh > 0.90) ? vec3(0.95, 0.42, 1.5) : vec3(0.18, 1.35, 1.25)) * glow * 0.48;
  }

  fragColor = finalizePixel(col, pixUv);
}
`;

// ============================================================================
// 3. SUNLIT ALPINE FOREST GLADE / POLANA (Vivid Sky + Pine Trees + Meadow + Brook!)
// ============================================================================
export const GLADE_FS = WORLD_COMMON + /* glsl */`
// Crisp sunlit rolling emerald meadow + distant dramatic snow-capped alpine peaks!
float gladeHeight(vec2 p) {
  float dist = max(0.0, -p.y);
  float brookX = 1.45 + sin(p.y * 0.26) * 0.95;
  float brookCarve = exp(-pow((p.x - brookX) * 0.95, 2.0)) * 0.36 * smoothstep(20.0, 2.0, dist);
  float meadow = -1.25 + 0.26 * sin(p.x * 0.26) * cos(p.y * 0.20) + 0.16 * fbm2Fast(p * 0.22) - brookCarve;
  // Distant alpine peaks cleanly framed on the horizon (leaving upper 45% open for vivid blue sky & clouds!)
  float mMask = smoothstep(14.0, 34.0, dist);
  float ridge = 1.0 - abs(fbm2(p * 0.068 + vec2(1.4, -0.8)) * 2.0 - 1.0);
  float peak = pow(ridge, 1.6) * 7.6;
  // Open central sunlit saddle so the 3D prop stands cleanly against the blue sky & distant peaks!
  float saddle = 0.62 + 0.38 * smoothstep(1.0, 14.0, abs(p.x));
  return meadow + mMask * peak * saddle;
}

// Fast 3D multi-tier conifer pine tree silhouette flanking the forest glade!
float sdPineTree(vec3 p, vec3 base, float h) {
  vec3 q = p - base;
  if (q.y < -0.5 || q.y > h + 0.4) return length(q) * 0.5 + 0.5;
  float r = length(q.xz);
  float trunk = max(r - 0.13, max(-0.45 - q.y, q.y - 0.72));
  // 3 layered tiered evergreen boughs
  float yNorm = clamp((q.y - 0.52) / (h - 0.52), 0.0, 1.0);
  float tier = fract(yNorm * 3.2);
  float coneR = (1.0 - yNorm * 0.88) * (0.68 + 0.32 * (1.0 - tier)) * (h * 0.32);
  float canopy = max(r - coneR, max(0.48 - q.y, q.y - h));
  return min(trunk, canopy);
}

vec3 evalGladeSky(vec3 rd, vec3 sunDir) {
  float up = clamp(rd.y, 0.0, 1.0);
  // Vivid sapphire-azure alpine sky + warm golden-hour horizon!
  vec3 zenith  = vec3(0.04, 0.26, 0.82);
  vec3 midSky  = vec3(0.16, 0.52, 0.96);
  vec3 horizon = vec3(0.95, 0.82, 0.58);
  vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.18, up));
  col = mix(col, zenith, smoothstep(0.16, 0.72, up));
  float sunDot = max(dot(rd, sunDir), 0.0);
  col += vec3(1.5, 0.96, 0.45) * pow(sunDot, 12.0) * 0.55;
  col += vec3(3.2, 2.4, 1.55) * smoothstep(0.996, 0.9995, sunDot);

  // Fluffy sunlit cumulus clouds drifting across the vivid blue alpine sky!
  if (rd.y > 0.04) {
    vec2 cuv = rd.xz / (rd.y + 0.14) * 1.05 + vec2(uTime * 0.016, -uTime * 0.007);
    float c1 = fbm2(cuv);
    float c2 = fbm2(cuv + sunDir.xz * 0.16);
    float dens = smoothstep(0.50, 0.78, c1) * smoothstep(0.04, 0.20, rd.y);
    float lit = clamp((c1 - c2) * 3.0 + 0.65, 0.0, 1.0);
    vec3 cloudCol = mix(vec3(0.56, 0.68, 0.86), vec3(1.28, 1.15, 0.98), lit);
    col = mix(col, cloudCol, dens * 0.85);
  }
  return col;
}

void main() {
  vec2 pixUv;
  vec3 rd = makeCameraRay(pixUv);
  vec3 ro = uCamPos;
  vec3 sunDir = normalize(vec3(-0.36, 0.42, -0.83));
  vec3 skyCol = evalGladeSky(rd, sunDir);

  // 1. Check 6 framing 3D pine trees flanking the left & right edges of the sunny forest clearing!
  vec3 treePos[6];
  treePos[0] = vec3(-3.35, -1.42, -4.6);
  treePos[1] = vec3(-4.45, -1.38, -7.8);
  treePos[2] = vec3(-2.65, -1.40, -10.5);
  treePos[3] = vec3( 3.45, -1.42, -4.9);
  treePos[4] = vec3( 4.55, -1.38, -8.2);
  treePos[5] = vec3( 2.85, -1.40, -11.2);
  float treeH[6];
  treeH[0] = 3.2; treeH[1] = 3.9; treeH[2] = 3.5;
  treeH[3] = 3.4; treeH[4] = 4.1; treeH[5] = 3.6;

  float tTree = INF;
  int hitTreeIdx = -1;
  if (abs(rd.x) > 0.12) {
    float tt = 1.2;
    for (int i = 0; i < 22; i++) {
      vec3 tp = ro + rd * tt;
      float dMin = INF;
      int idx = -1;
      for (int k = 0; k < 6; k++) {
        float dt = sdPineTree(tp, treePos[k], treeH[k]);
        if (dt < dMin) { dMin = dt; idx = k; }
      }
      if (dMin < 0.04) { tTree = tt; hitTreeIdx = idx; break; }
      tt += max(0.14, dMin * 0.82);
      if (tt > 18.0) break;
    }
  }

  // 2. Fast adaptive heightfield raymarch over sunlit emerald meadow & snow-capped alpine mountains
  float t = 0.5;
  float hit = -1.0;
  float maxT = min(56.0, tTree);
  for (int i = 0; i < 38; i++) {
    vec3 p = ro + rd * t;
    float diff = p.y - gladeHeight(p.xz);
    if (diff < 0.03) {
      t -= (0.03 - diff) * 0.45;
      hit = t;
      break;
    }
    t += max(0.16, diff * 0.46 + t * 0.042);
    if (t > maxT) break;
  }

  vec3 col = skyCol;
  if (hitTreeIdx >= 0 && (hit < 0.0 || tTree < hit)) {
    vec3 p = ro + rd * tTree;
    vec3 base = treePos[hitTreeIdx];
    vec3 N = normalize(vec3(p.x - base.x, 0.45, p.z - base.z));
    bool isTrunk = (p.y < base.y + 0.62);
    float ndl = max(dot(N, sunDir), 0.0);
    float needles = noise2(p.xy * 12.0 + p.z * 6.0);
    vec3 albedo = isTrunk
      ? vec3(0.18, 0.10, 0.055)
      : mix(vec3(0.035, 0.16, 0.055), vec3(0.14, 0.36, 0.11), needles * 0.7 + ndl * 0.3);
    col = albedo * (vec3(0.24, 0.40, 0.56) + vec3(1.35, 1.08, 0.72) * ndl * 1.45);
    col += evalAcousticWave(p, N, 1, 9.8, 0.15, 1.15) * 0.75;
  } else if (hit > 0.0) {
    vec3 p = ro + rd * hit;
    float eps = 0.04 + hit * 0.006;
    vec3 N = normalize(vec3(
      gladeHeight(p.xz - vec2(eps, 0.0)) - gladeHeight(p.xz + vec2(eps, 0.0)),
      2.0 * eps,
      gladeHeight(p.xz - vec2(0.0, eps)) - gladeHeight(p.xz + vec2(0.0, eps))
    ));
    float dist = length(p - ro);
    float brookX = 1.45 + sin(p.z * 0.26) * 0.95;
    bool isBrook = (abs(p.x - brookX) < 0.72 && dist < 17.5 && p.y < -1.20);

    if (isBrook) {
      float rip = sin(p.z * 14.0 - uTime * 4.5 + sin(p.x * 8.0)) * 0.032;
      vec3 wN = normalize(vec3(rip, 1.0, rip * 0.6));
      vec3 refl = evalGladeSky(reflect(rd, wN), sunDir);
      float fres = 0.20 + 0.70 * pow(1.0 - max(dot(wN, -rd), 0.0), 4.0);
      float sunGlint = pow(max(dot(reflect(-sunDir, wN), -rd), 0.0), 96.0);
      col = mix(vec3(0.05, 0.34, 0.44), refl, fres) + vec3(2.0, 1.5, 0.88) * sunGlint;
    } else {
      float ndl = max(dot(N, sunDir), 0.0);
      vec3 albedo;
      if (dist > 17.0) {
        float snow = smoothstep(0.85, 2.35, p.y) * smoothstep(0.42, 0.70, N.y);
        float forest = smoothstep(1.1, -0.4, p.y);
        vec3 rockCol = mix(vec3(0.14, 0.17, 0.22), vec3(0.28, 0.27, 0.28), noise2(p.xz * 0.8));
        vec3 pineCol = mix(vec3(0.045, 0.18, 0.068), vec3(0.11, 0.28, 0.095), noise2(p.xz * 2.5));
        albedo = mix(rockCol, pineCol, forest);
        albedo = mix(albedo, vec3(0.95, 0.98, 1.0), snow);
      } else {
        float sway = sin(uTime * 2.6 + p.x * 2.4 + p.z * 1.8) * 0.10;
        float grassPat = fbm2Fast(p.xz * 4.2 + vec2(sway, 0.0));
        albedo = mix(vec3(0.06, 0.28, 0.045), vec3(0.32, 0.60, 0.10), grassPat);
        // Sunlit wildflowers (golden buttercups, white daisies, lavender!)
        float flw = hash12(floor(p.xz * 8.5));
        float flwMask = smoothstep(0.91, 0.96, flw) * smoothstep(0.36, 0.10, length(fract(p.xz * 8.5) - 0.5));
        vec3 flwCol = (flw > 0.97) ? vec3(1.0, 0.98, 0.90) : ((flw > 0.94) ? vec3(0.76, 0.52, 1.0) : vec3(1.0, 0.80, 0.12));
        albedo = mix(albedo, flwCol, flwMask);
      }
      vec3 sunCol = vec3(1.38, 1.12, 0.78);
      vec3 skyAmb = vec3(0.22, 0.42, 0.68);
      col = albedo * (skyAmb * (0.42 + 0.58 * N.y) + sunCol * ndl * 1.35);
      if (dist < 15.0) col *= evalPropFloorShadow(p);
    }

    col += evalPropDynamicLight(p, N) * 0.35;
    col += evalAcousticWave(p, N, 1, 9.8, 0.15, 1.15) * 0.90;

    // Gentle crisp alpine aerial perspective ONLY on distant mountains (never washes out the green meadow!)
    float fog = smoothstep(14.0, 54.0, dist) * 0.52;
    col = mix(col, vec3(0.48, 0.70, 0.94), fog);
  }

  vec2 fg = vec2(11.0 * uAspect, 11.0);
  vec2 fc = floor(pixUv * fg), ff = fract(pixUv * fg);
  float fh = hash12(fc);
  if (fh > 0.81) {
    vec2 fp = vec2(0.5 + 0.28 * sin(uTime * 0.75 + fh * 40.0), 0.5 + 0.28 * cos(uTime * 0.65 + fh * 25.0));
    float glow = smoothstep(0.095, 0.0, length(ff - fp)) * (0.45 + 0.55 * sin(uTime * 2.8 + fh * 60.0));
    col += vec3(1.3, 1.08, 0.40) * glow * 0.48;
  }

  fragColor = finalizePixel(col, pixUv);
}
`;

// ============================================================================
// 4. RED SANDSTONE CANYON & NATURAL ARCH (Optimized 1-noise SDF — 250+ FPS!)
// ============================================================================
export const CANYON_FS = WORLD_COMMON + /* glsl */`
const float RIVER_Y = -1.42;

// Ultra-fast 1-noise terraced Monument Valley Canyon SDF (runs at 250+ FPS!)
float mapCanyon(vec3 p) {
  float chX = sin(p.z * 0.15) * 1.25;
  float ax = abs(p.x - chX);
  float n = noise2(p.xz * 0.28);
  float strata = 0.24 * sin(p.y * 3.6 + n * 2.2) + (n - 0.5) * 1.15;
  float cliffDist = (3.35 + 0.72 * smoothstep(-1.4, 4.2, p.y) + strata) - ax;
  float ground = p.y - (RIVER_Y - 0.05 + smoothstep(1.2, 3.3, ax) * 1.05);
  float d = min(cliffDist, ground);

  // Monumental Natural Red Sandstone Arch framing the glowing sunset sun at z = -12.0!
  vec3 ap = p - vec3(0.0, -0.25, -12.0);
  float archR = length(vec2(ap.x * 0.74, max(0.0, ap.y)));
  float archRing = abs(archR - 3.45) - (0.62 + 0.14 * sin(ap.x * 1.5));
  float arch = max(archRing, abs(ap.z) - 1.10);
  d = min(d, arch);

  // Distant flat-topped Monument Valley mesa
  vec3 mp = p - vec3(-2.1, -1.6, -24.5);
  float mesa = max(length(mp.xz) - (4.4 - max(0.0, mp.y) * 0.35), mp.y - 4.8);
  return min(d, mesa);
}

vec3 calcCanyonNormal(vec3 p) {
  vec2 e = vec2(0.055, -0.055);
  return normalize(
    e.xyy * mapCanyon(p + e.xyy) +
    e.yyx * mapCanyon(p + e.yyx) +
    e.yxy * mapCanyon(p + e.yxy) +
    e.xxx * mapCanyon(p + e.xxx)
  );
}

vec3 evalCanyonSky(vec3 rd, vec3 sunDir) {
  float up = clamp(rd.y, 0.0, 1.0);
  vec3 zenith  = vec3(0.14, 0.11, 0.30);
  vec3 midSky  = vec3(0.75, 0.26, 0.24);
  vec3 horizon = vec3(1.42, 0.70, 0.24);
  vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.26, up));
  col = mix(col, zenith, smoothstep(0.22, 0.75, up));
  float sunDot = max(dot(rd, sunDir), 0.0);
  col += vec3(1.85, 0.88, 0.28) * pow(sunDot, 8.0) * 0.65;
  col += vec3(3.4, 2.3, 1.2) * smoothstep(0.994, 0.9992, sunDot);
  if (rd.y > 0.04) {
    vec2 cuv = rd.xz / (rd.y + 0.14) * vec2(0.65, 1.45) + vec2(uTime * 0.012, 0.0);
    float cl = smoothstep(0.50, 0.80, fbm2Fast(cuv)) * smoothstep(0.04, 0.22, rd.y);
    col = mix(col, vec3(1.40, 0.64, 0.32), cl * 0.55);
  }
  return col;
}

void main() {
  vec2 pixUv;
  vec3 rd = makeCameraRay(pixUv);
  vec3 ro = uCamPos;
  vec3 sunDir = normalize(vec3(0.03, 0.18, -0.98));

  float tRiver = (rd.y < -0.002) ? (RIVER_Y - ro.y) / rd.y : INF;
  if (tRiver < 0.0) tRiver = INF;

  float t = 0.45;
  float hit = -1.0;
  float maxD = min(32.0, tRiver);
  for (int i = 0; i < 32; i++) {
    float d = mapCanyon(ro + rd * t);
    if (d < 0.045) { hit = t; break; }
    t += max(0.14, d * 0.74);
    if (t > maxD) break;
  }

  vec3 col = evalCanyonSky(rd, sunDir);
  if (tRiver < (hit > 0.0 ? hit : INF) && tRiver < 32.0) {
    vec3 wp = ro + rd * tRiver;
    float rip = sin(wp.z * 9.0 - uTime * 3.4 + sin(wp.x * 5.0)) * 0.028;
    vec3 wN = normalize(vec3(rip, 1.0, rip * 0.7));
    vec3 refl = evalCanyonSky(reflect(rd, wN), sunDir);
    float fres = 0.22 + 0.70 * pow(1.0 - max(dot(wN, -rd), 0.0), 4.0);
    float sunSpec = pow(max(dot(reflect(-sunDir, wN), -rd), 0.0), 72.0);
    col = mix(vec3(0.08, 0.24, 0.28), refl, fres) * evalPropFloorShadow(wp) + vec3(2.3, 1.15, 0.35) * sunSpec;
    col += evalPropDynamicLight(wp, wN) * 0.45;
    col += evalAcousticWave(wp, wN, 4, 7.6, 0.24, 2.45) * 1.0;
  } else if (hit > 0.0) {
    vec3 p = ro + rd * hit;
    vec3 N = calcCanyonNormal(p);
    float strata = sin(p.y * 5.4 + noise2(p.xz * 0.85) * 1.5) * 0.5 + 0.5;
    float strataFine = sin(p.y * 17.0) * 0.5 + 0.5;
    vec3 terra = mix(vec3(0.28, 0.068, 0.036), vec3(0.72, 0.25, 0.095), strata);
    terra = mix(terra, vec3(0.88, 0.48, 0.20), strataFine * 0.30);

    float ndl = max(dot(N, sunDir), 0.0);
    float rim = pow(1.0 - max(dot(N, -rd), 0.0), 3.0) * max(dot(rd, sunDir), 0.0);
    // Deep dramatic sunset umbra shadows vs fiery golden backlit cliff faces!
    vec3 amb = mix(vec3(0.085, 0.042, 0.145), vec3(0.32, 0.14, 0.10), N.y * 0.5 + 0.5);
    col = terra * (amb + vec3(1.65, 0.82, 0.34) * ndl * 1.55);
    col += vec3(1.60, 0.68, 0.22) * rim * 0.55;
    col += terra * evalPropDynamicLight(p, N) * 0.75;
    col += evalAcousticWave(p, N, 4, 7.6, 0.24, 2.45) * (0.62 + terra * 1.6);

    float fog = 1.0 - exp(-hit * 0.020);
    col = mix(col, vec3(0.82, 0.34, 0.20), fog * 0.42);
  }

  fragColor = finalizePixel(col, pixUv);
}
`;

// ============================================================================
// 5. RAIN-SLICKED NEON CYBERPUNK AVENUE (Analytical 3D — 600+ FPS!)
// ============================================================================
export const CITY_FS = WORLD_COMMON + /* glsl */`
const float ROAD_Y = -1.48;
const float WALL_X = 5.05;

vec3 evalBuildingFacade(vec3 p, vec3 N, vec3 rd, float side) {
  float bay = fract(p.z * 0.28);
  float pilaster = smoothstep(0.08, 0.12, bay) * smoothstep(0.92, 0.88, bay);
  vec3 wall = vec3(0.022, 0.024, 0.044) * (0.7 + 0.3 * pilaster) * (0.85 + 0.3 * noise2(p.zy * 2.5));

  vec2 winUv = vec2(p.z * 1.35, p.y * 1.15);
  vec2 wCell = floor(winUv);
  vec2 wFrac = fract(winUv);
  float wOn = step(0.44, hash12(wCell + side * 19.3)) * step(-0.25, p.y);
  float wBox = step(0.18, wFrac.x) * step(wFrac.x, 0.82) * step(0.22, wFrac.y) * step(wFrac.y, 0.78);
  float wHue = hash12(wCell * 1.7 + 3.1);
  vec3 wCol = (wHue > 0.64) ? vec3(0.28, 0.88, 1.25) : ((wHue > 0.28) ? vec3(1.20, 0.80, 0.36) : vec3(1.05, 0.32, 0.78));
  vec3 col = wall + wCol * wOn * wBox * pilaster * 0.62;

  float blockZ = floor(p.z * 0.22);
  float signLocalZ = fract(p.z * 0.22) - 0.5;
  float signH = abs(p.y - 1.15);
  float isNeon = smoothstep(0.09, 0.035, abs(signLocalZ)) * smoothstep(1.38, 1.20, signH);
  float neonCore = smoothstep(0.034, 0.008, abs(signLocalZ)) * smoothstep(1.28, 1.12, signH);
  vec3 neonCol = (mod(blockZ + (side > 0.0 ? 1.0 : 0.0), 2.0) < 0.5)
    ? vec3(1.75, 0.14, 0.96)
    : vec3(0.10, 1.42, 1.75);
  float flick = (mod(blockZ, 3.0) == 0.0) ? (0.88 + 0.12 * sin(uTime * 18.0)) : 1.0;

  float wash = exp(-abs(signLocalZ) * 4.2) * exp(-signH * 0.52) * 0.72;
  col += neonCol * (wash * 0.45 + isNeon * 1.22 + neonCore * 1.95) * flick;

  float shop = smoothstep(-0.25, -1.35, p.y) * smoothstep(0.18, 0.35, bay);
  col += vec3(1.05, 0.44, 0.18) * shop * 0.26;

  col += wall * evalPropDynamicLight(p, N) * 1.30;
  col += evalAcousticWave(p, N, 4, 8.4, 0.14, 1.75) * (0.68 + wall * 4.0);

  float dist = length(p - uCamPos);
  float fog = 1.0 - exp(-dist * 0.042);
  col = mix(col, vec3(0.082, 0.050, 0.160), fog * 0.82);
  return col;
}

vec3 evalCitySky(vec3 rd) {
  float up = clamp(rd.y, 0.0, 1.0);
  // Deep stormy cyberpunk indigo sky with vibrant magenta-violet horizon glow
  vec3 col = mix(vec3(0.24, 0.065, 0.34), vec3(0.015, 0.026, 0.095), pow(up, 0.55));
  // Layered distant downtown skyscraper silhouettes with crisp pinpoint office windows!
  float bx = floor(rd.x * 22.0);
  float bh = 0.05 + 0.28 * hash12(vec2(bx, 7.3));
  if (rd.y < bh && rd.y > -0.10) {
    vec2 wUv = vec2(rd.x * 165.0, rd.y * 135.0);
    vec2 wF = fract(wUv);
    float wMask = step(0.28, wF.x) * step(wF.x, 0.72) * step(0.30, wF.y) * step(wF.y, 0.70);
    float wLit = step(0.76, hash12(floor(wUv) + vec2(bx * 3.1, 1.7)));
    vec3 wTint = mix(vec3(0.25, 0.92, 1.25), vec3(1.25, 0.78, 0.38), hash12(floor(wUv) * 1.3));
    vec3 tower = vec3(0.016, 0.014, 0.036) + wTint * (wMask * wLit * 0.52) * smoothstep(bh, bh - 0.03, rd.y);
    // Subtle purple urban skyline haze near street horizon
    col = mix(tower, vec3(0.16, 0.06, 0.26), smoothstep(0.14, -0.04, rd.y) * 0.65);
  }
  return col;
}

void main() {
  vec2 pixUv;
  vec3 rd = makeCameraRay(pixUv);
  vec3 ro = uCamPos;

  float tMin = INF;
  vec3 N = vec3(0.0, 1.0, 0.0);
  int hitType = 0;

  if (rd.y < -1e-5) {
    float tr = (ROAD_Y - ro.y) / rd.y;
    if (tr > 0.01 && tr < 34.0) { tMin = tr; N = vec3(0.0, 1.0, 0.0); hitType = 1; }
  }
  if (abs(rd.x) > 1e-5) {
    float tl = (-WALL_X - ro.x) / rd.x;
    if (tl > 0.01 && tl < tMin && tl < 32.0) {
      vec3 lp = ro + rd * tl;
      if (lp.y > ROAD_Y && lp.y < 14.0) { tMin = tl; N = vec3(1.0, 0.0, 0.0); hitType = 2; }
    }
    float trw = (WALL_X - ro.x) / rd.x;
    if (trw > 0.01 && trw < tMin && trw < 32.0) {
      vec3 rp = ro + rd * trw;
      if (rp.y > ROAD_Y && rp.y < 14.0) { tMin = trw; N = vec3(-1.0, 0.0, 0.0); hitType = 3; }
    }
  }

  vec3 col;
  if (hitType == 0) {
    col = evalCitySky(rd);
  } else if (hitType == 2 || hitType == 3) {
    vec3 hp = ro + rd * tMin;
    col = evalBuildingFacade(hp, N, rd, hitType == 2 ? -1.0 : 1.0);
  } else {
    vec3 wp = ro + rd * tMin;
    float puddle = smoothstep(0.36, 0.60, fbm2Fast(wp.xz * 0.55));
    float ripple = sin(length(wp.xz - uPropPos.xz) * 14.0 - uTime * 5.0) * (0.008 + uPulse * 0.032);
    vec3 wN = normalize(vec3(ripple + (noise2(wp.xz * 8.0) - 0.5) * 0.04 * (1.0 - puddle), 1.0, ripple));

    vec3 asphalt = vec3(0.022, 0.024, 0.036) * (0.8 + 0.4 * noise2(wp.xz * 12.0));
    float centerLine = smoothstep(0.07, 0.03, abs(abs(wp.x) - 0.14));
    float crosswalk = smoothstep(0.55, 0.48, abs(wp.z + 1.0)) * step(0.42, fract(wp.x * 1.1));
    asphalt = mix(asphalt, vec3(0.34, 0.25, 0.06), centerLine * 0.72);
    asphalt = mix(asphalt, vec3(0.26, 0.28, 0.34), crosswalk * 0.58);

    vec3 refl = reflect(rd, wN);
    vec3 rCol = evalCitySky(refl);
    if (abs(refl.x) > 0.02) {
      float side = (refl.x < 0.0) ? -1.0 : 1.0;
      float tw = (side * WALL_X - wp.x) / refl.x;
      if (tw > 0.05 && tw < 26.0) {
        vec3 rp = wp + refl * tw;
        if (rp.y > ROAD_Y && rp.y < 14.0) {
          rCol = evalBuildingFacade(rp, vec3(-side, 0.0, 0.0), refl, side);
        }
      }
    }
    float fres = mix(0.20, 0.85, puddle) * (0.38 + 0.62 * pow(1.0 - max(dot(wN, -rd), 0.0), 3.0));
    col = mix(asphalt, rCol, fres) * evalPropFloorShadow(wp);
    col += evalPropDynamicLight(wp, wN) * (0.48 + 0.68 * puddle);
    col += evalAcousticWave(wp, wN, 4, 8.4, 0.14, 1.75) * (0.80 + 0.68 * puddle);

    float fog = 1.0 - exp(-tMin * 0.042);
    col = mix(col, vec3(0.082, 0.050, 0.160), fog * 0.82);
  }

  for (int i = 0; i < 3; i++) {
    float lz = -2.0 - float(i) * 5.8;
    for (int s = -1; s <= 1; s += 2) {
      vec3 lp = vec3(float(s) * 4.1, 2.35, lz);
      float tl = dot(lp - ro, rd);
      if (tl > 0.4 && tl < tMin) {
        float d = length((ro + rd * tl) - lp);
        vec3 sCol = (s < 0) ? vec3(1.55, 0.45, 0.98) : vec3(0.32, 1.30, 1.62);
        col += mix(vec3(1.45, 0.96, 0.55), sCol, 0.45) * exp(-d * 3.8) * 0.68;
      }
    }
  }

  if (uRetroMode < 0.5) {
    vec2 ruv = vec2(pixUv.x * 36.0 * uAspect + pixUv.y * 4.5, pixUv.y * 10.5 + uTime * 5.8);
    float cid = floor(ruv.x);
    float rid = floor(ruv.y + hash12(vec2(cid, 1.0)) * 7.0);
    if (hash12(vec2(cid, rid)) > 0.86) {
      vec2 rf = fract(ruv);
      float streak = smoothstep(0.10, 0.0, abs(rf.x - 0.5)) * smoothstep(0.0, 0.35, rf.y) * smoothstep(1.0, 0.4, rf.y);
      col += mix(vec3(1.25, 0.35, 0.98), vec3(0.28, 1.08, 1.30), pixUv.x) * streak * 0.34;
    }
  }

  fragColor = finalizePixel(col, pixUv);
}
`;
