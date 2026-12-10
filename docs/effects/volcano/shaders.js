// Living Volcano (v5.1) — GLSL ES 3.00 shaders for the 3D WebGL2 "Forge in the Volcano" lab.
// Calibrated directly to cinematic dark-volcano look-dev:
//   - Pitch-dark jagged basalt silhouettes with crisp fiery orange rim-light
//   - Brooding dark folded pahoehoe magma sea with blazing golden-amber shockwave crests
//   - Velocity-aligned procedural fluid-erosion ballistic magma splashes & dark cooling droplets
//   - Hero sculpted anvil with granular black volcanic ash Chladni relief & molten-gold beads

const GLSL_NOISE = `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(13.7, 7.9);
    a *= 0.5;
  }
  return s;
}
float ridgeFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    s += a * n * n;
    p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.05 + vec2(9.1, 15.3);
    a *= 0.5;
  }
  return s;
}
// Filmic volcanic blackbody ramp: deep soot -> smoked crimson -> deep molten orange -> fiery amber-gold (ZERO pale cream whiteout!)
vec3 magmaBlackbody(float t) {
  t = clamp(t, 0.0, 1.45);
  vec3 c0 = vec3(0.010, 0.002, 0.001);
  vec3 c1 = vec3(0.24, 0.014, 0.002);
  vec3 c2 = vec3(0.92, 0.10, 0.005);
  vec3 c3 = vec3(2.05, 0.38, 0.018);
  vec3 c4 = vec3(3.15, 0.88, 0.065);
  vec3 c5 = vec3(4.35, 1.65, 0.20);
  vec3 col = mix(c0, c1, smoothstep(0.05, 0.30, t));
  col = mix(col, c2, smoothstep(0.28, 0.58, t));
  col = mix(col, c3, smoothstep(0.56, 0.88, t));
  col = mix(col, c4, smoothstep(0.86, 1.18, t));
  col = mix(col, c5, smoothstep(1.16, 1.44, t));
  return col;
}
// Matches mesh.js ridgeRadiusAtAngle exactly
float ridgeRadiusAtAngle(float ang) {
  return 11.4
    + 2.8 * cos(ang * 2.0 - 0.35)
    + 1.5 * sin(ang * 3.0 + 0.85)
    + 0.85 * cos(ang * 5.0 - 1.2);
}
const float LAKE_DOMAIN = 136.0;
vec2 worldToSimUv(vec2 xz) {
  return xz / LAKE_DOMAIN + 0.5;
}
vec2 flowAt(vec2 p) {
  float r = length(p);
  vec2 tang = vec2(-p.y, p.x) / max(r, 1.0);
  vec2 f = tang * 1.15 * smoothstep(7.5, 16.5, r) / (1.0 + r * 0.022);
  const float e = 0.85;
  float n0 = vnoise(p * 0.065 + 11.3);
  float nx = vnoise((p + vec2(e, 0.0)) * 0.065 + 11.3);
  float ny = vnoise((p + vec2(0.0, e)) * 0.065 + 11.3);
  f += vec2(ny - n0, -(nx - n0)) / e * 5.8;
  return f;
}
// Cinematic volcanic height fog: keeps foreground ridge razor-black (< 22 m), wraps distant abyss in smoky firelight!
vec3 applyVolcanoFog(vec3 col, vec3 wPos, vec3 camPos, float level, float erupt, float cool, int stage) {
  if (stage < 4) return col;
  float dist = length(wPos - camPos);
  float fogDist = max(0.0, dist - 22.0);
  float hAbove = max(wPos.y - level, 0.0);
  float lowDens = exp(-hAbove * 0.14);
  float fogAmt = 1.0 - exp(-fogDist * (0.016 + 0.022 * lowDens));
  fogAmt = clamp(fogAmt, 0.0, 0.90);

  // Smoky dark soot overhead, deep fiery crimson-amber glow hugging the boiling horizon
  float hGlow = exp(-hAbove * 0.22);
  vec3 lowCol = vec3(0.58, 0.095, 0.010) * (1.0 + 0.65 * erupt) * (1.0 - 0.85 * cool);
  vec3 highCol = vec3(0.012, 0.003, 0.002) * (1.0 + 0.25 * erupt);
  vec3 fogCol = mix(highCol, lowCol, clamp(hGlow * 0.82, 0.0, 1.0));
  return mix(col, fogCol, fogAmt);
}
`;

// ---------------------------------------------------------------------------
// 1) 384x384 RGBA16F PING-PONG WAVE + HEAT + CREST FOAM SIMULATION (TUNED!)
// ---------------------------------------------------------------------------
export const SIM_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uPrev;
uniform float uLevel;
uniform float uTime;
uniform vec4 uStrike;   // xy = world xz, z = strength, w = radius
uniform float uRing;    // > 0: ring shockwave radius around xy

${GLSL_NOISE}

bool isRock(vec2 uv) {
  vec2 w = (uv - 0.5) * LAKE_DOMAIN;
  float r = length(w);
  if (r > 58.0) return true;
  float ang = atan(w.y, w.x);
  float isleR = ridgeRadiusAtAngle(ang) * (0.88 - uLevel * 0.065);
  return r < isleR;
}

void main() {
  const float invN = 1.0 / 384.0;
  vec2 w = (vUv - 0.5) * LAKE_DOMAIN;
  if (isRock(vUv)) {
    outColor = vec4(0.0);
    return;
  }

  vec4 c = texture(uPrev, vUv);
  vec2 o[4] = vec2[4](vec2(invN, 0.0), vec2(-invN, 0.0), vec2(0.0, invN), vec2(0.0, -invN));
  float hs = 0.0, bs = 0.0, cs = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 u = vUv + o[i];
    bool solid = isRock(u) || u.x <= 0.0 || u.y <= 0.0 || u.x >= 1.0 || u.y >= 1.0;
    vec4 n = solid ? c : texture(uPrev, u);
    hs += n.r;
    bs += n.b;
    cs += n.a;
  }

  // Stable, crisp localized heavy-magma wave solver (distinct travelling rings, never saturates!)
  float lap = hs * 0.25 - c.r;
  float v = (c.g + lap * 0.25) * 0.976;
  float h = (c.r + v) * 0.982;

  // Heat & crest stay razor-focused on the actual moving shockwave ring!
  float heat = mix(c.b, bs * 0.25, 0.05) * 0.942 + smoothstep(0.08, 0.38, abs(v)) * 0.14;
  float crest = mix(c.a, cs * 0.25, 0.08) * 0.875 + smoothstep(0.12, 0.44, abs(v) + max(h, 0.0) * 0.22) * 0.20;

  if (uStrike.z > 0.001) {
    float dist = uRing > 0.0 ? abs(length(w - uStrike.xy) - uRing) : length(w - uStrike.xy);
    float rad = max(uStrike.w, 1.2);
    float k = exp(-(dist * dist) / (rad * rad));
    v += k * uStrike.z * 0.28;
    h += k * uStrike.z * 0.20;
    heat = min(1.05, heat + k * uStrike.z * 0.45);
    crest = min(1.05, crest + k * uStrike.z * 0.52);
  }

  outColor = vec4(clamp(h, -1.2, 1.4), clamp(v, -1.1, 1.1), clamp(heat, 0.0, 1.1), clamp(crest, 0.0, 1.1));
}
`;

// ---------------------------------------------------------------------------
// 2) VOLCANIC ABYSS SKY / BACKDROP PASS (DARK SMOKY SOOT + FIERY HORIZON!)
// ---------------------------------------------------------------------------
export const SKY_BG_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;
uniform vec3 uCamRight, uCamUp, uCamFwd;
uniform float uTanHalfFov, uAspect, uTime, uSplitX, uErupt, uCool, uLevel;
uniform int uStageLeft, uStageRight;

${GLSL_NOISE}

void main() {
  int stage = vUv.x < uSplitX ? uStageLeft : uStageRight;
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uTanHalfFov * uAspect) + uCamUp * (ndc.y * uTanHalfFov));

  float elev = clamp(rd.y, -0.4, 1.0);
  if (stage < 4) {
    vec3 dimBg = mix(vec3(0.035, 0.012, 0.008), vec3(0.008, 0.006, 0.006), smoothstep(-0.1, 0.45, elev));
    outColor = vec4(dimBg, 1.0);
    return;
  }

  // Deep brooding soot-black upper chasm transitioning into smoking fiery crimson-orange horizon glow!
  float az = atan(rd.z, rd.x);
  vec2 smokeUv = vec2(az * 1.9, elev * 3.2 - uTime * 0.04);
  float s1 = fbm(smokeUv + vec2(uTime * 0.015, 0.0));
  float s2 = fbm(smokeUv * 2.2 - vec2(uTime * 0.03, uTime * 0.05));
  float smoke = smoothstep(0.28, 0.88, s1 * 0.62 + s2 * 0.38);

  float horizonGlow = exp(-max(elev + 0.02, 0.0) * 10.5);
  float levelDim = mix(1.0, 0.62, clamp(-uLevel / 4.0, 0.0, 1.0));
  float power = (1.0 + 0.85 * uErupt) * (1.0 - 0.85 * uCool) * levelDim;

  vec3 abyssTop = vec3(0.004, 0.001, 0.001);
  vec3 midSmoke = vec3(0.065, 0.011, 0.002) * power;
  vec3 hotHorizon = vec3(0.68, 0.12, 0.014) * power;

  vec3 col = mix(abyssTop, midSmoke, smoke * smoothstep(0.32, -0.04, elev));
  col += hotHorizon * horizonGlow * (0.48 + 0.65 * smoke);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 3) 3D DISPLACED LAVA SEA (DARK FOLDED PAHOEHOE CRUST + BLAZING 3D WAVES!)
// ---------------------------------------------------------------------------
export const LAVA_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aGrid;

uniform mat4 uViewProj;
uniform sampler2D uSim;
uniform float uLevel, uTime, uSplitX, uSimOn, uErupt, uCool;
uniform int uStageLeft, uStageRight;
uniform vec4 uPulse[4];

out vec3 vWorldPos;
out vec3 vWaveN;
out float vWaveH;
out float vWaveCrest;
out float vSimHeat;
out float vRad;

${GLSL_NOISE}

float sampleWaveH(vec2 xz, float amp) {
  vec2 uv = worldToSimUv(xz);
  vec4 s = texture(uSim, uv);
  float swell = (sin(xz.x * 0.15 + uTime * 0.85) * cos(xz.y * 0.13 - uTime * 0.65) * 0.15
              + (vnoise(xz * 0.11 + uTime * 0.22) - 0.5) * 0.26);
  return s.r * amp + swell * (0.35 + 0.65 * clamp(amp, 0.0, 1.0));
}

void main() {
  vec2 xz = aGrid.xy;
  float r = length(xz);
  vRad = r;

  vec4 flatClip = uViewProj * vec4(xz.x, uLevel, xz.y, 1.0);
  float sx = (flatClip.x / max(abs(flatClip.w), 0.001)) * 0.5 + 0.5;
  int vStage = sx < uSplitX ? uStageLeft : uStageRight;

  float dispAmp = (uSimOn > 0.5 && vStage >= 5) ? 2.45 : (vStage >= 3 ? 0.24 : 0.0);
  vec4 simVal = texture(uSim, worldToSimUv(xz));

  float pulseH = 0.0;
  if (vStage >= 3 && vStage < 5) {
    for (int i = 0; i < 4; i++) {
      if (uPulse[i].w <= 0.0) continue;
      float age = uTime - uPulse[i].z;
      if (age < 0.0 || age > 5.0) continue;
      float d = length(xz - uPulse[i].xy) - age * 9.5;
      pulseH += exp(-d * d * 0.35) * exp(-age * 0.65) * uPulse[i].w * 0.55;
    }
  }

  float h = 0.0;
  vec3 wn = vec3(0.0, 1.0, 0.0);
  if (dispAmp > 0.01) {
    h = sampleWaveH(xz, dispAmp) + pulseH;
    if (vStage >= 5) h += simVal.a * 0.55;
    float edgeFade = smoothstep(64.0, 52.0, r);
    h *= edgeFade;

    float eps = 0.55;
    float hx = sampleWaveH(xz + vec2(eps, 0.0), dispAmp) * edgeFade;
    float hz = sampleWaveH(xz + vec2(0.0, eps), dispAmp) * edgeFade;
    wn = normalize(vec3(h - hx, eps, h - hz));
  }

  vec3 wp = vec3(xz.x, uLevel + h, xz.y);
  vWorldPos = wp;
  vWaveN = wn;
  vWaveH = h;
  vWaveCrest = (vStage >= 5) ? simVal.a : 0.0;
  vSimHeat = (vStage >= 5) ? simVal.b : 0.0;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const LAVA_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vWaveN;
in float vWaveH;
in float vWaveCrest;
in float vSimHeat;
in float vRad;

out vec4 outColor;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform float uTime, uSplitX, uHeatView, uLevel, uSimOn, uErupt;
uniform int uStageLeft, uStageRight;
uniform vec4 uPulse[4];
uniform vec4 uFall[7];
uniform vec4 uGeyser[10];
uniform vec4 uCym;

${GLSL_NOISE}

vec2 warpedVoronoi(vec2 p) {
  vec2 warp = vec2(fbm(p * 0.8 + 2.1), fbm(p * 0.8 + 8.7)) - 0.5;
  p += warp * 1.15;
  vec2 n = floor(p), f = fract(p);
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
  return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
}

float flowFbm(vec2 p, vec2 flow, float speed) {
  float ph0 = fract(uTime * speed);
  float ph1 = fract(ph0 + 0.5);
  float blend = abs(2.0 * ph0 - 1.0);
  return mix(fbm(p - flow * ph0), fbm(p - flow * ph1), blend);
}

vec2 flowVoronoi(vec2 p, vec2 flow, float speed) {
  float ph0 = fract(uTime * speed);
  float ph1 = fract(ph0 + 0.5);
  float blend = abs(2.0 * ph0 - 1.0);
  return mix(warpedVoronoi(p - flow * ph0), warpedVoronoi(p - flow * ph1), blend);
}

void main() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;

  vec2 xz = vWorldPos.xz;
  vec3 V = normalize(uCamPos - vWorldPos);
  float ang = atan(xz.y, xz.x);
  float isleR = ridgeRadiusAtAngle(ang) * (0.90 - uLevel * 0.065);
  float shoreDist = max(0.0, vRad - isleR);

  // ---- STAGE 0 (1996): Scrolling texture ----
  if (stage == 0) {
    vec2 uv1 = xz * 0.085 + vec2(uTime * 0.14, uTime * 0.07);
    vec2 uv2 = xz * 0.135 - vec2(uTime * 0.09, -uTime * 0.12);
    float v = fbm(uv1) * 0.55 + fbm(uv2) * 0.45;
    vec3 col = mix(vec3(0.24, 0.025, 0.0), vec3(0.95, 0.28, 0.02), smoothstep(0.28, 0.66, v));
    col = mix(col, vec3(1.35, 0.78, 0.18), smoothstep(0.66, 0.88, v));
    if (uHeatView > 0.5) col = vec3(v, v * 0.5, 1.0 - v);
    outColor = vec4(col, 1.0);
    return;
  }

  vec2 flow = flowAt(xz);

  // ---- STAGE 1 (2010): Two-phase Valve flow map ----
  if (stage == 1) {
    float v = flowFbm(xz * 0.11, flow * 1.4, 0.11) * 0.65 + flowFbm(xz * 0.24, flow * 1.9, 0.16) * 0.35;
    if (uHeatView > 0.5) {
      float stream = smoothstep(0.65, 0.95, sin(dot(xz, normalize(flow + 1e-4)) * 1.4 - uTime * 3.0) * 0.5 + 0.5);
      outColor = vec4(vec3(v * 0.8 + stream * 0.5, stream * 0.7, 0.35), 1.0);
      return;
    }
    vec3 col = mix(vec3(0.20, 0.015, 0.0), vec3(1.05, 0.30, 0.015), smoothstep(0.26, 0.66, v));
    col = mix(col, vec3(1.45, 0.85, 0.20), smoothstep(0.66, 0.88, v));
    outColor = vec4(col, 1.0);
    return;
  }

  // ---- STAGE 2..7: Brooding Dark Folded Pahoehoe Crust + Blazing Magma Fissures ----
  float cool = (stage >= 7) ? uCym.w : 0.0;
  float erupt = (stage >= 7) ? uErupt : 0.0;

  float conv1 = flowFbm(xz * 0.068, flow * 1.2, 0.075);
  float conv2 = flowFbm(xz * 0.18, flow * 1.6, 0.12);
  float ropy = ridgeFbm(xz * 0.34 - flow * fract(uTime * 0.045) * 0.7);

  // Deep brooding magma baseline (70-80% dark folded crust so blazing waves & cracks have epic film contrast!)
  float temp = 0.16 + 0.42 * conv1 + 0.18 * conv2;

  // Fiery shore line where magma churns against the jagged basalt cliff
  float shoreHot = exp(-shoreDist * 0.45) * (0.36 + 0.22 * ropy);
  if (stage >= 3) temp += shoreHot;

  // Analytic pulses (stages 2..4)
  if (stage < 5) {
    for (int i = 0; i < 4; i++) {
      if (uPulse[i].w <= 0.0) continue;
      float age = uTime - uPulse[i].z;
      if (age < 0.0 || age > 5.0) continue;
      float d = length(xz - uPulse[i].xy) - age * 9.5;
      temp += exp(-d * d * 0.30) * exp(-age * 0.65) * uPulse[i].w * 0.68;
    }
  }

  // Subtle organic gas burblers (Stage >= 3 — NO giant white donuts!)
  float burb = 0.0;
  if (stage >= 3) {
    vec2 bc = floor(xz * 0.17);
    vec2 bh = hash22(bc + 5.7);
    if (bh.x > 0.62) {
      vec2 bp = (bc + 0.25 + bh * 0.5) / 0.17;
      float cycle = fract(uTime * (0.18 + bh.y * 0.14) + bh.x * 7.0);
      float d = length(xz - bp);
      float dome = exp(-d * d * 0.65) * sin(cycle * 3.14159);
      burb = dome * 0.26 * (0.6 + 0.4 * ropy);
      temp += burb;
    }
  }

  // Stage 5+: Textured churning 3D shockwave crests (blazing ridges + dark crimson troughs, NEVER uniform whiteout!)
  float crestOpen = 0.0;
  float waveChurn = 0.30 + 0.70 * (ropy * 0.6 + conv2 * 0.4);
  if (stage >= 5 && uSimOn > 0.5) {
    float waveSlope = clamp(1.0 - vWaveN.y, 0.0, 1.0) * 3.2;
    float wHeat = clamp(vSimHeat * 0.34 + max(vWaveH, 0.0) * 0.22 + waveSlope * 0.28, 0.0, 0.58) * waveChurn;
    crestOpen = smoothstep(0.24, 0.92, vWaveCrest * 0.82 + max(vWaveH, 0.0) * 0.28 + waveSlope * 0.32) * waveChurn;
    temp += wHeat + crestOpen * 0.42;
  }

  // Stage 6+: Hot upwelling craters beneath active lava falls & geysers
  if (stage >= 6) {
    for (int i = 0; i < 7; i++) {
      if (uFall[i].z < 0.95 || uFall[i].w < 0.05) continue;
      float d = length(xz - uFall[i].xy);
      temp += exp(-d * d * 0.075) * uFall[i].w * 0.65;
    }
    for (int i = 0; i < 10; i++) {
      float age = uTime - uGeyser[i].z;
      if (uGeyser[i].w <= 0.0 || age < 0.0 || age > 3.6) continue;
      float d = length(xz - uGeyser[i].xy);
      float env = smoothstep(0.0, 0.18, age) * (1.0 - smoothstep(1.0, 3.6, age));
      temp += exp(-d * d * 0.04) * env * uGeyser[i].w * 0.72;
    }
  }

  // Stage 7: Chladni standing-wave cymatic rings glowing through the dark crust + eruption + cooling
  if (stage >= 7) {
    if (uCym.x > 0.01) {
      float rNorm = max(0.0, vRad - isleR) * 0.25;
      float m = uCym.y, n = uCym.z;
      float pat = cos(rNorm * m * 2.1) * cos(ang * n * 2.0) + 0.5 * sin(rNorm * (m + n) * 1.3);
      float nodal = smoothstep(0.62, 0.96, abs(pat));
      temp += nodal * exp(-shoreDist * 0.04) * uCym.x * 0.52;
    }
    temp += erupt * (0.28 + 0.32 * conv2);
    temp *= (1.0 - 0.85 * cool);
  }

  if (uHeatView > 0.5) {
    vec3 dbg = mix(vec3(0.04, 0.07, 0.25), vec3(0.95, 0.22, 0.05), clamp(temp * 0.85, 0.0, 1.0));
    dbg = mix(dbg, vec3(1.0, 0.96, 0.65), smoothstep(0.85, 1.35, temp));
    float st = smoothstep(0.7, 0.98, sin(dot(xz, normalize(flow + 1e-4)) * 1.6 - uTime * 3.5) * 0.5 + 0.5);
    dbg += vec3(0.15, 0.8, 1.0) * st * 0.35;
    outColor = vec4(dbg, 1.0);
    return;
  }

  // ---- Organic folded dark pahoehoe crust vs. molten braided fissures ----
  vec2 vor = flowVoronoi(xz * 0.16, flow * 0.9, 0.06);
  float fineCrack = ridgeFbm(xz * 0.48 - flow * 0.22);

  float crackWidth = mix(0.02, 0.17, clamp((temp - 0.28) * 0.95, 0.0, 1.0));
  float mainFissure = 1.0 - smoothstep(0.0, crackWidth, vor.y);
  float braidedVein = smoothstep(0.72 - clamp(temp * 0.22, 0.0, 0.30), 0.94, fineCrack);

  // Even on raging shockwave crests, dark shredded basalt crust rides the wave for intense turbulent texture!
  float crustShred = smoothstep(0.22, 0.86, ropy * 0.55 + fineCrack * 0.45);
  float moltenMask = clamp(max(mainFissure * 0.92, braidedVein * 0.72) + crestOpen * (0.24 + 0.72 * crustShred) + smoothstep(0.98, 1.48, temp) * 0.30, 0.0, 1.0);
  moltenMask *= (1.0 - 0.80 * cool);

  // Dark charcoal folded basalt crust with wet grazing firelight reflection
  vec3 N = normalize(vWaveN + vec3((ropy - 0.5) * 0.45, 0.0, (fineCrack - 0.5) * 0.45));
  float ndv = max(dot(N, V), 0.0);
  float fres = pow(1.0 - ndv, 3.8);

  vec3 crustCol = vec3(0.011, 0.007, 0.006) * (0.65 + 0.7 * ropy);
  if (stage >= 3) {
    vec3 envFire = vec3(0.75, 0.16, 0.02) * (0.45 + 0.7 * erupt) * (1.0 - 0.82 * cool);
    crustCol += envFire * fres * (0.55 + 0.45 * ropy);
    crustCol += vec3(0.32, 0.03, 0.003) * smoothstep(0.42, 0.90, temp) * (1.0 - moltenMask) * 0.42;
  }

  // Turbulent crimson troughs + blazing amber peaks across 3D wave faces (00:14-00:15, 00:59!)
  float meltTemp = clamp(temp * (0.68 + 0.46 * ropy) + crestOpen * (0.14 + 0.42 * fineCrack) - (1.0 - ropy) * 0.24 + burb * 0.22, 0.08, 1.32);
  vec3 meltCol = magmaBlackbody(meltTemp);

  vec3 col = mix(crustCol, meltCol, moltenMask);

  // Directional 3D wave slope shading & fire-glint so 3D waves read physically in depth!
  if (stage >= 5) {
    vec3 Lwave = normalize(vec3(0.15, 0.45, -0.88));
    float waveShade = 0.68 + 0.52 * clamp(dot(N, Lwave), 0.0, 1.0);
    col *= mix(1.0, waveShade, smoothstep(0.04, 0.28, abs(vWaveH)));
    vec3 H = normalize(V + Lwave);
    float spec = pow(max(dot(N, H), 0.0), 28.0);
    col += vec3(1.5, 0.45, 0.07) * spec * (0.18 + 0.62 * crestOpen) * (1.0 - 0.75 * cool);
  }

  col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, erupt, cool, stage);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4) PITCH-DARK JAGGED BASALT RIDGE, CRAGS, CAVE WALLS & HOODED SMITH
// ---------------------------------------------------------------------------
export const ROCK_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMat;

uniform mat4 uViewProj;
uniform float uIsSmith;
uniform vec3 uSmithOrigin;
uniform vec3 uPose; // x = armPose, y = kneel, z = strikeImpact
uniform float uTime;

out vec3 vWorldPos;
out vec3 vNorm;
out float vMat;

mat3 rotZ(float a) {
  float c = cos(a), s = sin(a);
  return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
}

void main() {
  vec3 p = aPos;
  vec3 n = aNorm;

  if (uIsSmith > 0.5) {
    float arm = uPose.x;
    float kneel = uPose.y;
    float impact = uPose.z;

    if (aMat > 2.5) {
      vec3 sh = vec3(0.05, 1.46, 0.25);
      float ang = mix(-0.78, 0.85, arm);
      mat3 R = rotZ(ang);
      p = sh + R * (p - sh);
      n = R * n;
    } else if (aMat > 1.5) {
      vec3 shL = vec3(0.05, 1.44, -0.26);
      float angL = mix(-0.12, 0.32, arm * (1.0 - kneel * 0.5));
      mat3 RL = rotZ(angL);
      p = shL + RL * (p - shL);
      n = RL * n;
    }

    float upperW = smoothstep(0.55, 1.55, p.y);
    float lean = mix(-0.18, 0.14, arm) - impact * 0.08 + sin(uTime * 1.9) * 0.015;
    if (upperW > 0.001) {
      vec3 hip = vec3(0.0, 0.85, 0.0);
      mat3 Rt = rotZ(lean * upperW);
      p = hip + Rt * (p - hip);
      n = Rt * n;
    }

    p.y -= kneel * 0.58 * smoothstep(0.0, 0.45, p.y);
    p += uSmithOrigin;
  }

  vWorldPos = p;
  vNorm = normalize(n);
  vMat = aMat;
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const ROCK_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vNorm;
in float vMat;

out vec4 outColor;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform float uTime, uSplitX, uLevel, uWet, uErupt, uFlash, uIsSmith, uHeatView;
uniform int uStageLeft, uStageRight;
uniform vec4 uFall[7];
uniform vec4 uGeyser[10];
uniform vec4 uCym;

${GLSL_NOISE}

void main() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;

  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  float cool = (stage >= 7) ? uCym.w : 0.0;
  float erupt = (stage >= 7) ? uErupt : 0.0;

  float d1 = ridgeFbm(vWorldPos.xz * 0.52 + vWorldPos.y * 0.14);
  float d2 = fbm(vWorldPos.xy * 1.1 + vWorldPos.z * 0.52);
  float d3 = fbm(vWorldPos.zy * 2.1);
  float grain = d1 * 0.52 + d2 * 0.33 + d3 * 0.15;

  if (uIsSmith < 0.5) {
    vec3 bump = vec3(d2 - 0.5, (d1 - 0.5) * 0.45, d3 - 0.5) * 0.55;
    N = normalize(N + bump);
  }

  if (uHeatView > 0.5) {
    float h = clamp((vWorldPos.y - uLevel) * 0.08, 0.0, 1.0);
    outColor = vec4(vec3(0.05, 0.06, 0.10) + vec3(0.07) * (1.0 - h), 1.0);
    return;
  }

  if (stage < 3) {
    float ndl = max(dot(N, normalize(vec3(0.4, 0.85, 0.3))), 0.0);
    outColor = vec4(vec3(0.045, 0.036, 0.034) * (0.4 + 0.65 * ndl) * (0.8 + 0.4 * grain), 1.0);
    return;
  }

  // Deep obsidian-charcoal rock albedo so silhouettes stay pitch-dark & cinematic!
  vec3 albedo = (uIsSmith > 0.5)
    ? vec3(0.014, 0.011, 0.010)
    : mix(vec3(0.010, 0.008, 0.008), vec3(0.032, 0.024, 0.022), grain);

  float levelScale = mix(1.0, 0.58, clamp(-uLevel / 4.0, 0.0, 1.0));
  float lavaPower = (1.0 + 0.95 * erupt + uFlash * 0.85) * (1.0 - 0.82 * cool) * levelScale;

  // 1) Fiery under-lighting from the boiling magma lake
  float hAbove = max(0.0, vWorldPos.y - uLevel);
  float underAtten = 1.0 / (1.0 + hAbove * 0.16 + hAbove * hAbove * 0.006);
  float underDiff = clamp(-N.y * 0.65 + 0.35, 0.0, 1.0);
  vec3 underLight = vec3(2.4, 0.50, 0.055) * underDiff * underAtten * lavaPower;

  // 2) RAZOR-SHARP fiery orange backlight/rim carving the dark jagged rock & smith silhouettes!
  float ndv = max(dot(N, V), 0.0);
  float rim = pow(1.0 - ndv, 4.2);
  float backBias = smoothstep(-0.2, 0.8, dot(N, normalize(vec3(-V.x, 0.3, -V.z))));
  vec3 rimCol = vec3(2.6, 0.62, 0.07) * rim * (0.35 + 0.85 * backBias) * (0.35 + 0.65 * underAtten) * lavaPower;

  // 3) Subtle volcanic basalt specular catchlight
  vec3 Lglow = normalize(vec3(-vWorldPos.x * 0.05, -0.55, -vWorldPos.z * 0.05 - 0.6));
  vec3 H = normalize(V + Lglow);
  float spec = pow(max(dot(N, H), 0.0), 32.0) * (0.3 + 0.7 * grain) * underAtten * lavaPower;
  vec3 specCol = vec3(1.8, 0.48, 0.07) * spec * (uIsSmith > 0.5 ? 0.25 : 0.48);

  // 4) Local flashes from lava falls & geysers
  vec3 localLight = vec3(0.0);
  if (stage >= 6) {
    for (int i = 0; i < 7; i++) {
      if (uFall[i].w < 0.05) continue;
      vec2 d = vWorldPos.xz - uFall[i].xy;
      localLight += vec3(12.0, 2.8, 0.35) * (uFall[i].w / (dot(d, d) + 14.0));
    }
    for (int i = 0; i < 10; i++) {
      float age = uTime - uGeyser[i].z;
      if (uGeyser[i].w <= 0.0 || age < 0.0 || age > 3.2) continue;
      float env = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.7, 3.2, age));
      vec3 gPos = vec3(uGeyser[i].x, uLevel + 5.5, uGeyser[i].y);
      vec3 gd = gPos - vWorldPos;
      localLight += vec3(28.0, 7.5, 0.9) * (env * uGeyser[i].w * max(dot(N, normalize(gd)), 0.12) / (dot(gd, gd) + 20.0));
    }
  }

  // Anvil forging strike spark light bouncing onto the smith & ridge crest
  float anvilD = length(vWorldPos - vec3(0.62, 7.15, 0.0));
  vec3 anvilFlash = vec3(4.2, 1.5, 0.28) * (uCym.x * 0.38 + uFlash * 0.65) / (1.0 + anvilD * anvilD * 0.75);

  vec3 col = albedo * (vec3(0.015, 0.005, 0.004) + underLight + localLight + anvilFlash)
           + rimCol * (uIsSmith > 0.5 ? 0.48 : 0.26)
           + specCol;

  // Shore molten cling + cooling wet basalt glow when lake drains
  if (uIsSmith < 0.5 && vMat < 0.5) {
    float shoreBand = exp(-hAbove * 1.45) * (1.0 - 0.85 * cool);
    col += magmaBlackbody(0.72 * shoreBand + 0.32 * grain * shoreBand) * shoreBand * 0.68;
    if (uWet > 0.01 && vWorldPos.y > uLevel && vWorldPos.y < 0.35) {
      float wetBand = smoothstep(0.35, -0.3, vWorldPos.y) * uWet * (0.45 + 0.55 * d1);
      col += magmaBlackbody(0.82 * wetBand) * wetBand * 0.75;
    }
  }

  col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, erupt, cool, stage);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 5) HERO FORGING ANVIL — BLACK VOLCANIC ASH CHLADNI RELIEF & MOLTEN GOLD BEADS
// ---------------------------------------------------------------------------
export const ANVIL_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aTopMask;

uniform mat4 uViewProj;
uniform vec3 uAnvilOrigin;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vNorm;
out vec2 vUv;
out float vTopMask;

void main() {
  vec3 wp = aPos + uAnvilOrigin;
  vWorldPos = wp;
  vLocalPos = aPos;
  vNorm = normalize(aNorm);
  vUv = aUv;
  vTopMask = aTopMask;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const ANVIL_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vLocalPos;
in vec3 vNorm;
in vec2 vUv;
in float vTopMask;

out vec4 outColor;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform float uTime, uSplitX, uLevel, uErupt, uFlash, uHeatView;
uniform int uStageLeft, uStageRight;
uniform vec4 uCym;

${GLSL_NOISE}

vec2 evalChladni(vec2 p, float m, float n, float energy) {
  float r = length(p);
  float a = atan(p.y, p.x);

  float vib = energy * sin(uTime * 48.0 - r * 32.0) * 0.032;
  float rr = r + vib;

  // 3 signature film Chladni patterns in black volcanic ash:
  //   1) Concentric ripple rings (00:06, 00:36)
  //   2) 6-petal rosette mandala (00:40-00:41)
  //   3) Radial sunburst spokes + central golden ring (00:47, 00:53-00:54)
  float rings = cos(rr * (22.0 + m * 6.5));
  float rosette = cos(rr * (15.0 + m * 3.5) + 0.5 * cos(a * (n + 3.0))) * cos(a * (n + 2.0));
  float spokes = cos(a * (10.0 + n * 2.0) + sin(rr * 10.0) * 0.42) * smoothstep(0.05, 0.22, rr);

  float sel = fract((m * 1.7 + n * 2.3) * 0.37);
  float pat = mix(rings, rosette, smoothstep(0.15, 0.55, sel));
  pat = mix(pat, spokes * 0.72 + rings * 0.42, smoothstep(0.55, 0.90, sel));

  // Fine wind-rippled black volcanic sand texture across the anvil face
  float sandRipple = sin(p.y * 44.0 + fbm(p * 14.0) * 4.2) * 0.28;
  float env = exp(-r * r * 4.2);
  float dune = pat * env + sandRipple * (1.0 - env * 0.55);

  // Molten liquid gold droplets & broken central crescent ring pooled in the Chladni nodes (00:32, 00:40, 00:54)!
  float crescent = smoothstep(-0.25, 0.35, sin(a + m * 1.4));
  float ringCore = exp(-pow((r - 0.056), 2.0) * 2600.0) * crescent;
  float nodalLine = smoothstep(0.72, 0.97, abs(pat)) * exp(-r * r * 6.5);
  float beadBreak = smoothstep(0.44, 0.80, vnoise(vec2(a * 14.0 + m * 3.1, rr * 42.0 - energy * 1.2)));
  float goldMask = clamp(ringCore * 0.95 + nodalLine * beadBreak * 1.15, 0.0, 1.0);
  goldMask *= smoothstep(0.44, 0.12, r);

  return vec2(dune, goldMask);
}

void main() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;

  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  float cool = (stage >= 7) ? uCym.w : 0.0;
  float erupt = (stage >= 7) ? uErupt : 0.0;

  if (uHeatView > 0.5) {
    outColor = vec4(vec3(0.10, 0.09, 0.14), 1.0);
    return;
  }

  vec2 ap = vec2(vLocalPos.x, vLocalPos.z - 0.02);
  float fineGrain = hash12(floor(ap * 280.0));
  float pitted = fbm(vLocalPos.xz * 18.0 + vLocalPos.y * 12.0);

  vec3 col;
  if (vTopMask > 0.5) {
    float cymVis = (stage >= 7) ? max(0.45, uCym.x) : 0.20;
    float m = max(1.0, uCym.y);
    float n = max(2.0, uCym.z);

    vec2 ch0 = evalChladni(ap, m, n, uCym.x);
    float eps = 0.0045;
    float chX = evalChladni(ap + vec2(eps, 0.0), m, n, uCym.x).x;
    float chZ = evalChladni(ap + vec2(0.0, eps), m, n, uCym.x).x;

    vec3 ashN = normalize(vec3((ch0.x - chX) * 7.2 + (fineGrain - 0.5) * 0.28,
                               1.0,
                               (ch0.x - chZ) * 7.2 + (pitted - 0.5) * 0.24));

    vec3 Lfire = normalize(vec3(0.22, 0.30, -0.92));
    vec3 Lfire2 = normalize(vec3(-0.75, 0.26, 0.45));
    float diff1 = max(dot(ashN, Lfire), 0.0);
    float diff2 = max(dot(ashN, Lfire2), 0.0);
    vec3 H1 = normalize(V + Lfire);
    float ashSpec = pow(max(dot(ashN, H1), 0.0), 22.0);

    // Rich charcoal-black volcanic sand catching grazing warm amber firelight on every Chladni ridge!
    vec3 ashAlbedo = vec3(0.018, 0.014, 0.013) * (0.72 + 0.55 * fineGrain);
    float firePow = (1.0 + 0.75 * erupt + uFlash * 0.7) * (1.0 - 0.78 * cool);
    vec3 ashLit = ashAlbedo * (vec3(0.03, 0.012, 0.008) + vec3(2.8, 0.72, 0.10) * diff1 * firePow + vec3(0.85, 0.24, 0.04) * diff2 * firePow)
                + vec3(1.1, 0.36, 0.07) * ashSpec * (0.25 + 0.35 * fineGrain) * firePow;

    // Blazing liquid gold droplets pooled in the Chladni valleys!
    float goldMask = ch0.y * smoothstep(0.08, 0.35, cymVis) * (1.0 - 0.75 * cool);
    float pulse = 0.84 + 0.16 * sin(uTime * 16.0 + length(ap) * 42.0);
    float heatBoost = (0.85 + 0.85 * uCym.x + 0.4 * uFlash) * pulse;
    vec3 goldCol = vec3(5.2, 2.15, 0.28) * heatBoost;
    float halo = smoothstep(0.05, 0.65, goldMask) * (1.0 - goldMask * 0.5);

    col = mix(ashLit + vec3(1.4, 0.35, 0.04) * halo * heatBoost * 0.42, goldCol, smoothstep(0.28, 0.84, goldMask));
  } else {
    vec3 ironN = normalize(N + vec3(pitted - 0.5, 0.0, fineGrain - 0.5) * 0.20);
    float ndv = max(dot(ironN, V), 0.0);
    float rim = pow(1.0 - ndv, 3.4);
    float firePow = (1.0 + 0.85 * erupt + uFlash * 0.6) * (1.0 - 0.78 * cool);
    vec3 under = vec3(2.2, 0.48, 0.06) * clamp(-ironN.y * 0.6 + 0.4, 0.0, 1.0) * firePow;
    vec3 back = vec3(1.9, 0.42, 0.05) * rim * firePow;
    vec3 ironAlb = vec3(0.022, 0.017, 0.016) * (0.75 + 0.5 * pitted);
    col = ironAlb * (vec3(0.025, 0.01, 0.008) + under) + back * 0.34;
  }

  col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, erupt, cool, stage);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 6) VOLUMETRIC 3D LAVA FALL COLUMNS (RICH MOLTEN ORANGE + DARK CRUST STREAKS)
// ---------------------------------------------------------------------------
export const FALL_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aTube;

uniform mat4 uViewProj;
uniform vec4 uFallInfo; // xy = pos, z = headFrac, w = open
uniform float uLevel, uTime, uFallSeed;

out vec3 vWorldPos;
out vec3 vNorm;
out vec2 vUv;
out float vOpen;

void main() {
  float a = aTube.x;
  float v = aTube.y;
  float topY = 36.0;
  float botY = mix(topY, uLevel - 0.5, uFallInfo.z);
  float y = mix(topY, botY, v);

  float pulse = sin(v * 16.0 - uTime * 10.5 + uFallSeed * 7.1) * 0.24
              + sin(v * 31.0 - uTime * 17.0 + a * 2.0) * 0.14;
  float baseRad = mix(0.68, 0.36, v) * (0.35 + 0.65 * uFallInfo.w) * (1.0 + pulse);
  baseRad += smoothstep(0.88, 1.0, v) * uFallInfo.z * 0.55;

  float swayX = sin(v * 4.5 - uTime * 2.8 + uFallSeed * 5.0) * 0.65 * v;
  float swayZ = cos(v * 3.8 - uTime * 2.4 + uFallSeed * 9.0) * 0.65 * v;

  vec3 n = normalize(vec3(aTube.z, 0.0, aTube.w));
  vec3 wp = vec3(uFallInfo.x + swayX + n.x * baseRad, y, uFallInfo.y + swayZ + n.z * baseRad);

  vWorldPos = wp;
  vNorm = n;
  vUv = vec2(a / 6.2831853, v);
  vOpen = uFallInfo.w;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const FALL_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vNorm;
in vec2 vUv;
in float vOpen;

out vec4 outColor;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform float uTime, uSplitX, uLevel, uErupt, uFallSeed;
uniform int uStageLeft, uStageRight;
uniform vec4 uCym;

${GLSL_NOISE}

void main() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;
  if (stage < 6 || vOpen < 0.02) discard;

  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  float ndv = max(dot(N, V), 0.0);

  // Spiraling dark cooling crust streaks over rich molten amber-orange core (NO neon white sticks!)
  vec2 flowUv = vec2(vUv.x * 3.5 + uFallSeed + vUv.y * 0.8, vUv.y * 6.5 - uTime * 2.1);
  float n1 = fbm(flowUv);
  float crustStreak = ridgeFbm(flowUv * 1.9 + vec2(0.0, -uTime * 1.4));

  float temp = 0.55 + 0.42 * ndv + 0.28 * n1 - 0.48 * crustStreak * (1.0 - ndv * 0.55);
  temp += smoothstep(0.86, 1.0, vUv.y) * 0.35;

  vec3 col = magmaBlackbody(clamp(temp, 0.08, 1.32)) * smoothstep(0.0, 0.15, vOpen);
  col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, uErupt, uCym.w, stage);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 7) 5,400 GPU-INSTANCED FLUID-EROSION BALLISTIC MAGMA SPLASHES & DROPLETS
//    Velocity-aligned camera-facing quads with organic liquid splatter cutout!
//    (ZERO polygonal shards — real viscous liquid sheets, heavy droplets & dark cooling clots!)
// ---------------------------------------------------------------------------
export const SPLASH_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aQuad; // xy = -1..1, zw = uv 0..1
// Per-instance attributes (divisor = 1)
layout(location = 1) in vec4 aOrigTime; // xyz = launch pos, w = launch time
layout(location = 2) in vec4 aVelLife;  // xyz = initial velocity, w = life duration
layout(location = 3) in vec4 aMeta;     // x = base size, y = seed, z = kind (0=fluid sheet, 1=droplet, 2=anvil spark), w = heat

uniform mat4 uViewProj;
uniform vec3 uCamPos, uCamRight, uCamUp;
uniform float uTime, uLevel;

out vec3 vWorldPos;
out vec2 vUv;
out float vAge01;
out float vSeed;
out float vKind;
out float vHeat;
out float vCamFade;

void main() {
  float age = uTime - aOrigTime.w;
  float life = aVelLife.w;
  if (life <= 0.001 || age < 0.0 || age > life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float age01 = age / life;
  float kind = aMeta.z;
  float grav = (kind > 1.5) ? -14.5 : -19.5;

  vec3 pos = aOrigTime.xyz + aVelLife.xyz * age + vec3(0.0, 0.5 * grav * age * age, 0.0);
  if (kind < 1.5 && pos.y < uLevel - 1.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Smooth near-camera cull/fade so giant magma sheets & droplets never photobomb the lens!
  float camDist = length(pos - uCamPos);
  float camFade = (kind > 1.5) ? smoothstep(0.35, 0.95, camDist) : smoothstep(7.5, 14.5, camDist);
  if (camFade <= 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Project instantaneous velocity onto screen plane to align viscous streak along trajectory!
  vec3 vel = aVelLife.xyz + vec3(0.0, grav * age, 0.0);
  float spd = length(vel);
  vec3 viewDir = normalize(uCamPos - pos);
  vec3 velProj = vel - viewDir * dot(vel, viewDir);
  float vpLen = length(velProj);
  vec3 axisY = vpLen > 0.15 ? (velProj / vpLen) : uCamUp;
  vec3 axisX = normalize(cross(axisY, viewDir));

  float env = smoothstep(0.0, 0.07, age01) * (1.0 - smoothstep(0.72, 1.0, age01));
  float sz = aMeta.x * env;
  float stretch = (kind > 1.5)
    ? clamp(1.6 + spd * 0.42, 1.6, 5.5)
    : (kind > 0.5
        ? clamp(1.15 + spd * 0.075, 1.15, 2.6)
        : clamp(1.25 + spd * 0.065, 1.25, 2.4));

  vec3 wp = pos + axisX * (aQuad.x * sz) + axisY * (aQuad.y * sz * stretch);

  vWorldPos = wp;
  vUv = aQuad.zw;
  vAge01 = age01;
  vSeed = aMeta.y;
  vKind = kind;
  vHeat = aMeta.w;
  vCamFade = camFade;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const SPLASH_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec2 vUv;
in float vAge01;
in float vSeed;
in float vKind;
in float vHeat;
in float vCamFade;

out vec4 outColor;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform float uTime, uSplitX, uLevel, uErupt;
uniform int uStageLeft, uStageRight;
uniform vec4 uCym;

${GLSL_NOISE}

void main() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;
  if (stage < 5) discard;

  vec2 p = vUv * 2.0 - 1.0;

  // ---- KIND 2: Crisp incandescent anvil forging sparks ----
  if (vKind > 1.5) {
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 5.2);
    float t = mix(1.45, 0.52, vAge01) * vHeat;
    vec3 col = magmaBlackbody(t) * (1.25 * core * vCamFade);
    outColor = vec4(col, core * vCamFade);
    return;
  }

  // ---- KIND 1: Heavy liquid molten droplet / dark cooling volcanic clot ----
  if (vKind > 0.5) {
    vec2 q = p;
    q.x *= 1.1 + 0.35 * q.y;
    float wobble = (fbm(vUv * 5.2 + vSeed * 17.0) - 0.5) * 0.38;
    float d = length(q) + wobble;
    if (d > 0.68) discard;
    float alpha = smoothstep(0.68, 0.36, d) * vCamFade;

    float darkChance = smoothstep(0.32, 0.85, vSeed) * smoothstep(0.14, 0.62, vAge01);
    float edgeDark = smoothstep(0.24, 0.64, d);
    float temp = mix(1.18, 0.14, vAge01 * 0.72 + darkChance * 0.62) * vHeat - edgeDark * 0.36;
    vec3 col = magmaBlackbody(temp);
    float crustMask = smoothstep(0.36, 0.12, temp);
    col = mix(col, vec3(0.020, 0.006, 0.003), crustMask * 0.90);
    col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, uErupt, uCym.w, stage);
    outColor = vec4(col, alpha);
    return;
  }

  // ---- KIND 0: Torn viscous fluid magma curtain / geyser splash plume (00:00-00:03, 00:11-00:13!) ----
  float r = length(p);
  if (r > 0.98) discard;

  // Domain-warped organic viscous liquid splatter texture (fibrous molten webs + torn holes!)
  vec2 nUv = vUv * vec2(3.2, 4.2) + vec2(vSeed * 13.7, -vAge01 * 1.6);
  vec2 warp = vec2(fbm(nUv + 2.3), fbm(nUv + 7.9)) - 0.5;
  float fluid = fbm(nUv * 1.45 + warp * 1.65);
  float strand = ridgeFbm(nUv * 2.1 + warp * 1.3);

  float radialMask = smoothstep(0.96, 0.22, r);
  float density = radialMask * (fluid * 0.62 + strand * 0.48);
  // Erode smoothly into ragged liquid tendrils & droplets as the splash ages!
  float cut = mix(0.28, 0.56, vAge01);
  float alpha = smoothstep(cut, cut + 0.22, density) * vCamFade * (0.85 - 0.35 * vAge01);
  if (alpha < 0.02) discard;

  // Intense amber-orange core filaments + dark smoky cooling edges for massive volumetric depth!
  float coreHeat = smoothstep(cut, cut + 0.38, density) * (1.0 - 0.52 * vAge01) * vHeat;
  float darkRim = smoothstep(0.45, 0.88, r) * (0.35 + 0.55 * vSeed);
  float temp = clamp(coreHeat * 1.28 - darkRim * 0.55, 0.05, 1.42);
  vec3 col = magmaBlackbody(temp);
  float sootEdge = smoothstep(0.32, 0.10, temp);
  col = mix(col, vec3(0.03, 0.009, 0.005), sootEdge * 0.85);

  col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, uErupt, uCym.w, stage);
  outColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// 8) SOFT-PARTICLE VOLUMETRIC VOLCANIC SMOKE PLUMES & RISING EMBERS
// ---------------------------------------------------------------------------
export const SMOKE_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aQuad;
layout(location = 1) in vec4 aData0; // xyz = base pos, w = size
layout(location = 2) in vec4 aData1; // x = seed, y = speed, z = kind (0=smoke, 1=ember), w = riseH

uniform mat4 uViewProj;
uniform vec3 uCamRight, uCamUp;
uniform float uTime, uLevel, uErupt;

out vec2 vUv;
out float vSeed;
out float vKind;
out float vLife;
out float vViewZ;
out float vHeight;

void main() {
  float seed = aData1.x;
  float spd = aData1.y;
  float kind = aData1.z;
  float riseH = aData1.w;

  float t = fract(uTime * spd + seed);
  vec3 wp = aData0.xyz;

  if (kind < 0.5) {
    wp.y = uLevel + 0.8 + t * riseH;
    wp.x += sin(uTime * 0.32 + seed * 19.0 + t * 2.5) * (2.5 + t * 3.0);
    wp.z += cos(uTime * 0.28 + seed * 27.0 + t * 2.1) * (2.5 + t * 3.0);
    float sz = aData0.w * (0.7 + t * 1.1) * (1.0 + 0.22 * uErupt);
    float rot = seed * 6.283 + uTime * (0.07 + fract(seed * 7.3) * 0.1) * (seed > 0.5 ? 1.0 : -1.0);
    float ca = cos(rot), sa = sin(rot);
    vec2 q = vec2(aQuad.x * ca - aQuad.y * sa, aQuad.x * sa + aQuad.y * ca) * sz;
    wp += uCamRight * q.x + uCamUp * q.y;
  } else {
    wp.y = uLevel + 0.5 + t * riseH;
    wp.x += sin(uTime * (1.5 + fract(seed * 5.1)) + seed * 31.0) * 1.5;
    wp.z += cos(uTime * 1.2 + seed * 17.0) * 1.4;
    float sz = aData0.w * (0.65 + 0.55 * sin(uTime * 8.0 + seed * 40.0));
    wp += uCamRight * (aQuad.x * sz) + uCamUp * (aQuad.y * sz * 1.8);
  }

  vec4 clip = uViewProj * vec4(wp, 1.0);
  vUv = aQuad.zw;
  vSeed = seed;
  vKind = kind;
  vLife = t;
  vViewZ = clip.w;
  vHeight = wp.y - uLevel;
  gl_Position = clip;
}
`;

export const SMOKE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
in float vSeed;
in float vKind;
in float vLife;
in float vViewZ;
in float vHeight;

out vec4 outColor;

uniform sampler2D uDepth;
uniform vec2 uRes;
uniform float uNear, uFar, uTime, uSplitX, uErupt;
uniform int uStageLeft, uStageRight;
uniform vec4 uCym;

${GLSL_NOISE}

float linearizeDepth(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}

void main() {
  vec2 screenUv = gl_FragCoord.xy / max(uRes, vec2(1.0));
  int stage = screenUv.x < uSplitX ? uStageLeft : uStageRight;
  if (stage < 4) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  float sceneZ = linearizeDepth(texture(uDepth, screenUv).r);
  float depthFade = clamp((sceneZ - vViewZ) / (vKind < 0.5 ? 5.0 : 0.6), 0.0, 1.0);
  if (depthFade <= 0.001) discard;

  float cool = (stage >= 7) ? uCym.w : 0.0;
  float env = smoothstep(0.0, 0.18, vLife) * (1.0 - smoothstep(0.62, 1.0, vLife));

  if (vKind > 0.5) {
    float core = exp(-r2 * 6.5);
    float alpha = core * env * depthFade * (1.0 - 0.7 * cool);
    vec3 col = magmaBlackbody(1.1 + 0.3 * fract(vSeed * 11.3)) * (1.0 + 0.45 * uErupt);
    outColor = vec4(col * alpha, alpha * 0.25);
    return;
  }

  // Dark volcanic smoke lit warmly from below (adds atmospheric depth without milking out foreground!)
  float n = fbm(vUv * 3.1 + vec2(vSeed * 9.0, -uTime * 0.14));
  float n2 = vnoise(vUv * 6.5 - vec2(uTime * 0.18, vSeed * 13.0));
  float mask = smoothstep(1.0, 0.14, r2) * smoothstep(0.28, 0.84, n * 0.72 + n2 * 0.28);
  float nearFade = smoothstep(6.0, 16.0, vViewZ);
  float alpha = mask * env * depthFade * nearFade * 0.20;
  if (alpha < 0.004) discard;

  float under = smoothstep(0.8, -0.7, p.y) * exp(-max(vHeight, 0.0) * 0.11);
  float power = (1.0 + 0.85 * uErupt) * (1.0 - 0.82 * cool);
  vec3 soot = vec3(0.022, 0.007, 0.005);
  vec3 glow = vec3(0.95, 0.20, 0.024) * power;
  vec3 col = mix(soot, glow, clamp(under * 0.88 + 0.08 * n2, 0.0, 1.0));

  outColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// 9) COMPOSITE POST PASS: HEAT HAZE + 4-LEVEL MIP BLOOM + ACES + SPLIT LINE
// ---------------------------------------------------------------------------
export const POST_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSrc;
uniform float uTime, uSplitX, uHeatView, uFlash, uErupt;
uniform int uStageLeft, uStageRight;

${GLSL_NOISE}

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  int stage = vUv.x < uSplitX ? uStageLeft : uStageRight;
  vec2 uv = vUv;

  if (stage >= 4 && uHeatView < 0.5) {
    float hMask = smoothstep(0.85, 0.15, uv.y);
    float n1 = vnoise(vec2(uv.x * 26.0, uv.y * 16.0 - uTime * 3.8));
    float n2 = vnoise(vec2(uv.x * 48.0 + 7.1, uv.y * 28.0 - uTime * 6.2));
    vec2 shimmer = vec2(n1 - 0.5, (n2 - 0.5) * 0.6) * (0.0026 + 0.0022 * uErupt) * hMask;
    uv = clamp(uv + shimmer, 0.002, 0.998);
  }

  vec3 col = texture(uSrc, uv).rgb;

  // Cleanly thresholded 4-level mip bloom (only HDR molten highlights > 1.15 bleed warmly!)
  if (stage >= 4 && uHeatView < 0.5) {
    vec3 b1 = max(textureLod(uSrc, uv, 1.6).rgb - 1.15, 0.0);
    vec3 b2 = max(textureLod(uSrc, uv, 2.9).rgb - 1.10, 0.0);
    vec3 b3 = max(textureLod(uSrc, uv, 4.3).rgb - 1.05, 0.0);
    vec3 b4 = max(textureLod(uSrc, uv, 5.6).rgb - 1.00, 0.0);
    vec3 bloom = b1 * 0.22 + b2 * 0.26 + b3 * 0.26 + b4 * 0.22;
    col += bloom * (0.45 + 0.22 * uErupt);
  }

  if (uFlash > 0.001) {
    col += vec3(2.2, 0.85, 0.18) * uFlash * uFlash;
  }

  col = (uHeatView > 0.5) ? col : aces(col * 0.92);

  // Filmic warm vignette & fine grain
  vec2 d = vUv - 0.5;
  float vig = 1.0 - dot(d, d) * 0.62;
  col *= clamp(vig, 0.45, 1.0);
  float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 231.0) - 0.5) * 0.018;
  col = pow(max(col + grain, 0.0), vec3(1.0 / 2.2));

  if (uSplitX > 0.01 && uSplitX < 0.99) {
    float px = abs(vUv.x - uSplitX) * 1280.0;
    if (px < 1.2) col = mix(col, vec3(1.0, 0.62, 0.22), 0.85);
  }

  outColor = vec4(col, 1.0);
}
`;
