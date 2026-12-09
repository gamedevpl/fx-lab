// Evolution of Force Lightning — GLSL ES 3.00 shaders.
// Scene: raymarched SDF throne hall (hooded figure, armoured sentinel on a dais, columns, braziers).
// Bolts: instanced screen-space quads (one per polyline segment), MAX-blended into their own HDR target.

export const NL = 5; // bolt light points per split side: handL, handR, midL, midR, impact
export const FAR = 40.0;

// World-space anchors shared with the CPU bolt generator.
export const HAND_L = [-0.63, 1.765, 1.39];
export const HAND_R = [0.63, 1.765, 1.39];
export const STATUE = { x: 0.0, z: -3.0, y0: 0.9, r: 0.34, k: 1.55 };

const CAMERA_UNIFORMS = `
uniform vec3 uCamPos, uCamRight, uCamUp, uCamFwd;
uniform float uTanHalfFov, uAspect, uTime;
uniform float uCast; // 0 = arms hanging, 1 = arms thrown forward
`;

export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oCol;
${CAMERA_UNIFORMS}
uniform int uStageLeft, uStageRight;
uniform float uWipeX;
uniform vec4 uLightsL[${NL}];
uniform vec4 uLightsR[${NL}];
uniform vec2 uHeat; // statue impact heat glow (left, right)
uniform float uFogGain;

const float FAR = ${FAR.toFixed(1)};
const vec3 BOLT_COL = vec3(0.42, 0.58, 1.0);
const vec3 BRAZ_COL = vec3(1.0, 0.46, 0.14);
const vec3 BRAZ_A = vec3(-2.35, 1.42, -5.5);
const vec3 BRAZ_B = vec3( 2.35, 1.42, -5.5);

const float STATUE_K = 1.55;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
float sdCylY(vec3 p, float r, float h) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}
float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}
float sdRoundCone(vec3 p, float r1, float r2, float h) {
  float b = (r1 - r2) / h;
  float a = sqrt(1.0 - b * b);
  vec2 q = vec2(length(p.xz), p.y);
  float k = dot(q, vec2(-b, a));
  if (k < 0.0) return length(q) - r1;
  if (k > a * h) return length(q - vec2(0.0, h)) - r2;
  return dot(q, vec2(a, b)) - r1;
}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Hooded sorcerer at z = 2.3, stooped, both arms thrust towards -Z. skin = distance to hands and chin.
float sdFigure(vec3 p, out float skin) {
  vec3 q = p - vec3(0.0, 0.0, 2.3);
  skin = 1e3;
  float bound = length(q - vec3(0.0, 0.95, -0.30)) - 1.35;
  if (bound > 0.4) return bound;
  // stoop: the upper body slides forward
  vec3 b = vec3(q.x, q.y, q.z + 0.16 * smoothstep(0.7, 1.8, q.y));
  float ang = atan(b.x, b.z);
  // floor-length robe hanging from square shoulders, folds deepen towards the hem
  float fold = (0.008 + 0.034 * smoothstep(1.0, 0.0, b.y)) * sin(ang * 10.0 + sin(b.y * 5.0) * 0.7);
  float robe = sdRoundCone(b * vec3(1.0, 1.0, 1.15), 0.42 + fold, 0.25, 1.02) * 0.87;
  float torso = sdBox(b - vec3(0.0, 1.24, 0.0), vec3(0.205, 0.22, 0.075)) - 0.095;
  float d = smin(robe, torso, 0.10);
  // hood: shell around the head, a pointed peak behind the crown, cloth draped onto the back
  float hood = length((b - vec3(0.0, 1.74, -0.04)) * vec3(1.0, 0.90, 0.88)) - 0.180;
  hood = smin(hood, length(b - vec3(0.0, 1.91, 0.13)) - 0.035, 0.17);
  hood = smin(hood, sdCapsule(b, vec3(0.0, 1.66, 0.10), vec3(0.0, 1.46, 0.14), 0.125), 0.10);
  hood = max(hood, -(length(b - vec3(0.0, 1.71, -0.21)) - 0.130));
  d = smin(d, hood, 0.04);
  skin = length(b - vec3(0.0, 1.685, -0.075)) - 0.092;
  // arms thrown forward and apart; bell sleeves widen to the wrist and droop to a point below it
  vec3 a = vec3(abs(b.x), b.y, b.z);
  // the pose blends from arms hanging in front of the robe to arms thrown forward and apart
  float ck = uCast * uCast * (3.0 - 2.0 * uCast);
  const vec3 S = vec3(0.29, 1.46, -0.02);
  vec3 E = mix(vec3(0.37, 1.13, -0.10), vec3(0.56, 1.42, -0.26), ck);
  vec3 W = mix(vec3(0.27, 0.86, -0.27), vec3(0.62, 1.68, -0.52), ck);
  float arm = sdCapsule(a, S, E, 0.090);
  vec3 ew = W - E;
  float tw = clamp(dot(a - E, ew) / dot(ew, ew), 0.0, 1.0);
  float sleeve = length(a - E - ew * tw) - mix(0.082, 0.105, tw);
  vec3 sa = vec3((a.x - W.x) * 2.2, a.y - (W.y - 0.08), a.z - (W.z + 0.06));
  float droop = clamp(-sa.y / 0.46, 0.0, 1.0);
  float cuff = (length(sa - vec3(0.0, -0.46 * droop, 0.10 * droop)) - mix(0.095, 0.012, droop)) * 0.42;
  sleeve = smin(sleeve, cuff, 0.05);
  d = smin(d, smin(arm, sleeve, 0.05), 0.05);
  // hands: palm, four splayed fingers, thumb
  vec3 P = W + mix(vec3(0.0, -0.10, -0.03), vec3(0.01, 0.045, -0.09), ck);
  vec3 fd = mix(vec3(0.0, -1.0, -0.25), vec3(0.0, 0.0, -1.0), ck); // finger direction
  float hand = (length((a - P) * vec3(1.0, 1.7, 1.0)) - 0.050) * 0.6;
  for (int i = 0; i < 4; i++) {
    float f = float(i) - 1.5;
    hand = min(hand, sdCapsule(a, P + vec3(f * 0.022, 0.0, 0.0) + fd * 0.03, P + vec3(f * 0.042, (0.05 - 0.015 * abs(f)) * ck, 0.0) + fd * 0.14, 0.013));
  }
  hand = min(hand, sdCapsule(a, P + vec3(-0.035, 0.0, 0.0), P + vec3(-0.095, 0.035 * ck, 0.0) + fd * 0.06, 0.0135));
  skin = min(skin, hand);
  return d;
}

// Armoured sentinel statue: crested helmet with a T visor, pauldrons, shield and a tall spear.
float sdStatueUnit(vec3 q) {
  vec3 qa = vec3(abs(q.x), q.y, q.z);
  float d = sdCapsule(qa, vec3(0.13, 0.10, 0.0), vec3(0.12, 0.74, 0.0), 0.098);            // greaves
  d = min(d, sdBox(qa - vec3(0.13, 0.05, 0.07), vec3(0.075, 0.045, 0.13)) - 0.02);          // boots
  d = smin(d, sdRoundCone(q - vec3(0.0, 0.66, 0.0), 0.30, 0.215, 0.30), 0.05);              // tassets
  float chest = sdCapsule(q * vec3(1.0, 1.0, 1.25), vec3(0.0, 1.06, 0.0), vec3(0.0, 1.30, 0.0), 0.275) * 0.8;
  d = smin(d, chest, 0.07);
  d = smin(d, length(qa - vec3(0.40, 1.43, 0.0)) - 0.175, 0.05);                            // pauldrons
  d = min(d, sdCapsule(q, vec3(0.0, 1.50, 0.0), vec3(0.0, 1.66, 0.0), 0.085));              // gorget
  float helm = length((q - vec3(0.0, 1.84, 0.0)) * vec3(1.0, 0.92, 0.95)) - 0.165;
  helm = max(helm, -sdBox(q - vec3(0.0, 1.86, 0.17), vec3(0.085, 0.014, 0.08)));            // visor slit
  helm = max(helm, -sdBox(q - vec3(0.0, 1.79, 0.17), vec3(0.014, 0.075, 0.08)));
  d = min(d, helm);
  d = min(d, sdBox(q - vec3(0.0, 2.03, -0.02), vec3(0.016, 0.13, 0.19)) - 0.012);           // crest
  // spear arm and spear
  d = min(d, sdCapsule(q, vec3(0.42, 1.32, 0.04), vec3(0.62, 1.05, 0.12), 0.075));
  d = min(d, sdCapsule(q, vec3(0.62, 0.0, 0.12), vec3(0.62, 2.75, 0.12), 0.026));
  d = min(d, sdRoundCone(q - vec3(0.62, 2.75, 0.12), 0.055, 0.004, 0.36));
  // shield arm, round shield with a boss, facing the hall
  d = min(d, sdCapsule(q, vec3(-0.42, 1.32, 0.04), vec3(-0.48, 1.05, 0.24), 0.075));
  vec3 qs = q - vec3(-0.50, 1.02, 0.30);
  float r2 = dot(qs.xy, qs.xy);
  d = min(d, max(length(qs.xy) - 0.36, abs(qs.z + 0.10 * r2) - 0.022));
  d = min(d, length(qs - vec3(0.0, 0.0, 0.03)) - 0.06);
  return d;
}
float sdStatue(vec3 p) {
  vec3 q = (p - vec3(0.0, 0.9, -3.0)) / STATUE_K;
  float bound = length(q - vec3(0.05, 1.5, 0.05)) - 1.75;
  if (bound > 0.3) return bound * STATUE_K;
  return sdStatueUnit(q) * STATUE_K;
}

float sdBrazier(vec3 p, out float emissive) {
  vec3 q = vec3(abs(p.x) - 2.35, p.y, p.z + 5.5);
  float stand = sdCapsule(q, vec3(0.0, 0.0, 0.0), vec3(0.0, 1.1, 0.0), 0.05);
  float bowl = max(length(q - vec3(0.0, 1.32, 0.0)) - 0.27, q.y - 1.34);
  bowl = max(bowl, -(length(q - vec3(0.0, 1.40, 0.0)) - 0.24));
  float coal = length((q - vec3(0.0, 1.31, 0.0)) * vec3(1.0, 2.4, 1.0)) - 0.20;
  emissive = coal;
  return min(min(stand, bowl), coal);
}

// x = distance, y = material (0 floor, 1 stone, 2 metal, 3 cloth, 4 embers, 5 wall, 6 skin)
vec2 map(vec3 p) {
  vec2 res = vec2(p.y, 0.0);
  // stepped dais
  vec3 pd = p - vec3(0.0, 0.0, -3.0);
  float dais = sdCylY(pd - vec3(0.0, 0.15, 0.0), 2.75, 0.15) - 0.012;
  dais = min(dais, sdCylY(pd - vec3(0.0, 0.45, 0.0), 2.12, 0.15) - 0.012);
  dais = min(dais, sdCylY(pd - vec3(0.0, 0.75, 0.0), 1.50, 0.15) - 0.012);
  if (dais < res.x) res = vec2(dais, 1.0);
  // two rows of fluted columns
  vec3 pc = vec3(abs(p.x) - 3.35, p.y, p.z - 3.6 * clamp(round(p.z / 3.6), -2.0, 1.0));
  float ang = atan(pc.z, pc.x);
  float col = length(pc.xz) - 0.36 - 0.012 * cos(ang * 14.0);
  col = min(col, sdBox(pc - vec3(0.0, 0.16, 0.0), vec3(0.50, 0.16, 0.50)) - 0.02);
  col = min(col, sdCylY(pc - vec3(0.0, 0.40, 0.0), 0.44, 0.07) - 0.02);
  if (col < res.x) res = vec2(col, 1.0);
  // back wall with a shallow arched niche, side walls
  float wall = p.z + 8.4;
  wall = max(wall, -(sdBox(p - vec3(0.0, 2.6, -8.4), vec3(1.35, 2.6, 0.5)) - 0.0));
  wall = min(wall, p.z + 8.9);
  wall = min(wall, 6.6 - abs(p.x));
  if (wall < res.x) res = vec2(wall, 5.0);
  float st = sdStatue(p);
  if (st < res.x) res = vec2(st, 2.0);
  float skin;
  float fg = sdFigure(p, skin);
  if (fg < res.x) res = vec2(fg, 3.0);
  if (skin < res.x) res = vec2(skin, 6.0);
  float em;
  float br = sdBrazier(p, em);
  if (br < res.x) res = vec2(br, em <= br + 0.0005 ? 4.0 : 2.0);
  return res;
}

// Cheap occluder proxies for fog shadow rays: columns, the figure (body, hood, both arms with
// their hanging sleeves) and the statue (body, head, shield). Full SDFs here cost 15 fps.
float mapOcc(vec3 p) {
  vec3 pc = vec3(abs(p.x) - 3.35, p.y, p.z - 3.6 * clamp(round(p.z / 3.6), -2.0, 1.0));
  float d = length(pc.xz) - 0.36;
  vec3 f = vec3(abs(p.x), p.y, p.z - 2.3);
  d = min(d, sdCapsule(f, vec3(0.0, 0.25, 0.0), vec3(0.0, 1.35, -0.10), 0.30));
  d = min(d, length(f - vec3(0.0, 1.74, -0.19)) - 0.19);
  float ck = uCast * uCast * (3.0 - 2.0 * uCast);
  vec3 oe = mix(vec3(0.37, 1.13, -0.22), vec3(0.56, 1.42, -0.40), ck);
  vec3 ow = mix(vec3(0.27, 0.86, -0.30), vec3(0.62, 1.68, -0.67), ck);
  d = min(d, sdCapsule(f, vec3(0.29, 1.46, -0.15), oe, 0.09));
  d = min(d, sdCapsule(f, oe, ow, 0.10));
  d = min(d, sdCapsule(f, ow + vec3(0.0, -0.13, 0.05), ow + vec3(0.0, -0.48, 0.13), 0.05));
  vec3 q = (p - vec3(0.0, 0.9, -3.0)) / STATUE_K;
  float st = sdCapsule(q, vec3(0.0, 0.2, 0.0), vec3(0.0, 1.35, 0.0), 0.30);
  st = min(st, length(q - vec3(0.0, 1.84, 0.0)) - 0.17);
  vec3 qs = q - vec3(-0.50, 1.02, 0.30);
  st = min(st, max(length(qs.xy) - 0.36, abs(qs.z) - 0.03));
  return min(d, st * STATUE_K);
}

vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(1.0, -1.0) * 0.0015;
  return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x +
                   e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x);
}

float softShadow(vec3 ro, vec3 lp) {
  vec3 d = lp - ro;
  float dist = length(d);
  vec3 rd = d / dist;
  float res = 1.0, t = 0.05;
  for (int i = 0; i < 20; i++) {
    float h = map(ro + rd * t).x;
    res = min(res, 9.0 * h / t);
    t += clamp(h, 0.04, 0.5);
    if (res < 0.01 || t > dist - 0.12) break;
  }
  return clamp(res, 0.0, 1.0);
}

float fogShadow(vec3 ro, vec3 lp) {
  vec3 d = lp - ro;
  float dist = length(d);
  vec3 rd = d / dist;
  float res = 1.0, t = 0.10;
  for (int i = 0; i < 7; i++) {
    float h = mapOcc(ro + rd * t);
    res = min(res, 16.0 * h / t);
    t += clamp(h, dist * 0.06, dist * 0.25);
    if (t > dist) break;
  }
  return clamp(res, 0.0, 1.0);
}

float calcAO(vec3 p, vec3 n) {
  float a = 0.0, s = 1.0;
  for (int i = 1; i <= 3; i++) {
    float h = 0.07 * float(i);
    a += (h - map(p + n * h).x) * s;
    s *= 0.6;
  }
  return clamp(1.0 - 2.4 * a, 0.0, 1.0);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fogNoise(vec3 p) {
  return 0.65 * vnoise3(p) + 0.35 * vnoise3(p * 2.3 + 7.1);
}

float raySegDist(vec3 ro, vec3 rd, vec3 a, vec3 b) {
  vec3 ab = b - a, ao = ro - a;
  float A = dot(ab, ab), B = dot(ab, rd), C = dot(ab, ao), D = dot(rd, ao);
  float s = clamp((C - B * D) / max(A - B * B, 1e-5), 0.0, 1.0);
  float t = max(B * s - D, 0.0);
  return length(ao + rd * t - ab * s);
}

void main() {
  bool left = vUv.x < uWipeX;
  int stage = left ? uStageLeft : uStageRight;
  vec4 L[${NL}];
  if (left) L = uLightsL; else L = uLightsR;
  float heat = left ? uHeat.x : uHeat.y;

  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamFwd + uCamRight * ndc.x * uAspect * uTanHalfFov + uCamUp * ndc.y * uTanHalfFov);

  float t = 0.05;
  float mat = -1.0;
  for (int i = 0; i < 96; i++) {
    vec2 h = map(ro + rd * t);
    if (h.x < 0.0012 * t) { mat = h.y; break; }
    t += h.x * 0.92;
    if (t > FAR) break;
  }
  if (mat < 0.0) t = FAR;

  vec3 bg = vec3(0.012, 0.017, 0.032);
  vec3 col = bg;
  vec3 boltMid = (L[2].xyz + L[3].xyz) * 0.5;
  float boltPower = L[2].w + L[3].w + L[4].w;

  if (mat >= 0.0) {
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p);
    vec3 alb = vec3(0.30, 0.32, 0.36);
    float rough = 0.8, metal = 0.0, emis = 0.0;
    if (mat < 0.5) {
      // polished slab floor: per-tile tint + grooves
      vec2 g = p.xz / 1.3;
      vec2 id = floor(g), f = fract(g);
      float groove = smoothstep(0.0, 0.035, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
      float tint = hash12(id);
      alb = mix(vec3(0.050, 0.055, 0.068), vec3(0.11, 0.115, 0.135), tint) * (0.35 + 0.65 * groove);
      rough = mix(0.10, 0.32, tint) + (1.0 - groove) * 0.5;
    } else if (mat < 1.5) {
      float band = 0.9 + 0.1 * sin(p.y * 9.0 + hash12(floor(p.xz * 2.0)) * 6.0);
      alb = vec3(0.33, 0.345, 0.38) * band;
    } else if (mat < 2.5) {
      alb = vec3(0.44, 0.35, 0.23) * (0.85 + 0.15 * hash12(floor(p.xy * 9.0)));
      rough = 0.34; metal = 1.0;
    } else if (mat < 3.5) {
      alb = vec3(0.050, 0.043, 0.055);
      rough = 0.9;
    } else if (mat < 4.5) {
      alb = vec3(0.05);
      emis = 1.0;
    } else if (mat > 5.5) {
      alb = vec3(0.46, 0.40, 0.38);
      rough = 0.6;
    } else {
      // wall: big blocks + two crimson banners flanking the niche
      vec2 g = vec2(p.x + p.z, p.y) * vec2(0.55, 0.9);
      g.x += 0.5 * mod(floor(g.y), 2.0);
      vec2 f = fract(g);
      float mortar = smoothstep(0.0, 0.04, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
      alb = vec3(0.22, 0.23, 0.26) * (0.55 + 0.45 * mortar) * (0.8 + 0.2 * hash12(floor(g)));
      float banner = step(abs(abs(p.x) - 2.3), 0.52) * step(1.1, p.y) * step(p.y, 6.4) * step(p.z, -8.3);
      float fold = 0.8 + 0.2 * sin(p.x * 22.0);
      alb = mix(alb, vec3(0.52, 0.035, 0.03) * fold, banner);
    }

    float ao = stage >= 2 ? calcAO(p, n) : 1.0;
    vec3 amb = vec3(0.050, 0.064, 0.095) * (0.55 + 0.45 * n.y) * ao;
    vec3 lit = alb * amb * (metal > 0.5 ? 1.6 : 1.0);

    // static warm braziers (unshadowed in every era)
    for (int i = 0; i < 2; i++) {
      vec3 lp = i == 0 ? BRAZ_A : BRAZ_B;
      vec3 d = lp - p;
      float r2 = dot(d, d);
      vec3 l = d * inversesqrt(r2);
      float flick = 0.86 + 0.14 * sin(uTime * (9.0 + float(i) * 2.3) + float(i) * 1.7);
      lit += alb * BRAZ_COL * (2.6 * flick) * max(dot(n, l), 0.0) / (r2 + 0.35);
    }

    // bolt light: none before ~2008, unshadowed point lights, then shadowed + specular
    if (stage >= 2) {
      float sh = stage >= 3 ? softShadow(p + n * 0.02, boltMid) : 1.0;
      vec3 v = -rd;
      for (int i = 0; i < ${NL}; i++) {
        vec3 d = L[i].xyz - p;
        float r2 = dot(d, d);
        vec3 l = d * inversesqrt(r2);
        float att = L[i].w / (r2 + 0.20);
        float ndl = max(dot(n, l), 0.0);
        vec3 c = alb * ndl * (1.0 - 0.7 * metal);
        if (stage >= 3) {
          vec3 hv = normalize(l + v);
          float gloss = mix(260.0, 14.0, rough);
          float spec = pow(max(dot(n, hv), 0.0), gloss) * (gloss + 8.0) * 0.012;
          c += mix(vec3(0.05), alb, metal) * spec * ndl;
        }
        // cloth gets a thin rim so the silhouette reads against the dark hall
        if (mat > 2.5 && mat < 3.5) c += vec3(0.16) * pow(1.0 - max(dot(n, v), 0.0), 2.5) * max(dot(n, l) + 0.5, 0.0);
        lit += BOLT_COL * att * c * (i >= 2 ? sh : mix(1.0, sh, 0.6));
      }
    }

    // polished floor mirrors the bolt chain as glossy streaks
    if (stage >= 3 && mat < 0.5) {
      vec3 r = reflect(rd, n);
      vec3 pr = p + n * 0.02;
      float w = 0.035 + rough * 0.55;
      float g = 0.0;
      g += L[2].w / (1.0 + pow(raySegDist(pr, r, L[0].xyz, L[2].xyz) / w, 2.0));
      g += L[2].w / (1.0 + pow(raySegDist(pr, r, L[2].xyz, L[4].xyz) / w, 2.0));
      g += L[3].w / (1.0 + pow(raySegDist(pr, r, L[1].xyz, L[3].xyz) / w, 2.0));
      g += L[3].w / (1.0 + pow(raySegDist(pr, r, L[3].xyz, L[4].xyz) / w, 2.0));
      float fres = 0.05 + 0.95 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
      lit += BOLT_COL * g * fres * (0.55 - rough * 0.8) * 0.9;
    }

    // armour heats up where the bolt lands
    if (mat > 1.5 && mat < 2.5 && stage >= 3) {
      float hd = length(p - L[4].xyz);
      lit += vec3(1.0, 0.42, 0.12) * heat * 2.2 * exp(-hd * hd * 9.0);
    }
    lit += BRAZ_COL * emis * (5.0 + 2.0 * sin(uTime * 11.0 + p.x * 3.0));

    col = mix(bg, lit, exp(-t * 0.028));
  }

  // 2026: shadowed single-scattering fog. Thin haze everywhere plus mist rolling over the floor,
  // lit by the bolt (with shadow rays, so columns and bodies carve shafts) and by the braziers.
  if (stage >= 4) {
    const int STEPS = 16;
    float tEnd = min(t, 24.0);
    float dt = tEnd / float(STEPS);
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 acc = vec3(0.0);
    float trans = 1.0;
    float midPower = L[2].w + L[3].w;
    for (int i = 0; i < STEPS; i++) {
      vec3 p = ro + rd * (float(i) + jit) * dt;
      float n = fogNoise(p * vec3(0.55, 1.3, 0.55) + vec3(uTime * 0.13, -uTime * 0.04, uTime * 0.08));
      float dens = 0.011 + 0.50 * exp(-max(p.y, 0.0) * 1.7) * (0.05 + 1.25 * n * n);
      vec3 dm = boltMid - p;
      vec3 di = L[4].xyz - p;
      vec3 ins = BOLT_COL * (midPower * 1.7 * fogShadow(p, boltMid) / (dot(dm, dm) + 0.9)
                           + L[4].w * 0.35 / (dot(di, di) + 0.6));
      vec3 da = BRAZ_A - p, db = BRAZ_B - p;
      ins += BRAZ_COL * 0.55 * (1.0 / (dot(da, da) + 0.3) + 1.0 / (dot(db, db) + 0.3));
      ins += vec3(0.004, 0.006, 0.010);
      acc += ins * dens * trans * dt;
      trans *= exp(-dens * dt * 1.1);
    }
    col = col * trans + acc * uFogGain;
  }

  oCol = vec4(col, t / FAR);
}
`;

// One instanced quad per bolt segment. aA/aB = world endpoints, aP = (half width m, intensity, kind, unused).
// kind: 0 = bolt, 1 = glow sprite (zero-length), 2 = spark.
export const BOLT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aA;
layout(location = 1) in vec3 aB;
layout(location = 2) in vec4 aP;
${CAMERA_UNIFORMS}
uniform vec2 uRes;
uniform highp int uStyle;
uniform float uPixelBlock;
out vec2 vLocal;
out float vLen;
out float vHalf;
out float vCore;
out float vDist;
out vec3 vParams;

vec3 proj(vec3 p, out float z) {
  vec3 v = p - uCamPos;
  z = max(dot(v, uCamFwd), 0.05);
  return vec3(dot(v, uCamRight) / (z * uAspect * uTanHalfFov), dot(v, uCamUp) / (z * uTanHalfFov), length(v));
}

void main() {
  float za, zb;
  vec3 na = proj(aA, za), nb = proj(aB, zb);
  vec2 pa = na.xy * uRes * 0.5, pb = nb.xy * uRes * 0.5;
  vec2 d = pb - pa;
  float len = length(d);
  vec2 dir = len > 1e-3 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float along = float(gl_VertexID & 1);
  float side = float((gl_VertexID >> 1) & 1) * 2.0 - 1.0;
  float z = mix(za, zb, along);
  float pxPerM = uRes.y * 0.5 / (z * uTanHalfFov);
  float core = aP.x * pxPerM;
  float halfW;
  if (aP.z > 0.5 && aP.z < 1.5) { core = max(core, 2.0); halfW = core; }
  else if (uStyle == 0) { core = max(uPixelBlock * 0.8, 1.0); halfW = core; }
  else if (uStyle == 1) { core = max(core * 1.5, 1.2); halfW = core * 3.2 + 2.0; }
  else { core = clamp(core, 0.8, uRes.y / 330.0); halfW = core * 9.0 + 5.0; }
  vec2 pos = mix(pa, pb, along) + dir * (along * 2.0 - 1.0) * halfW + nrm * side * halfW;
  vLocal = vec2(dot(pos - pa, dir), side * halfW);
  vLen = len;
  vHalf = halfW;
  vCore = core;
  vDist = mix(na.z, nb.z, along);
  vParams = aP.yzw;
  gl_Position = vec4(pos / (uRes * 0.5), 0.0, 1.0);
}
`;

export const BOLT_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in float vLen;
in float vHalf;
in float vCore;
in float vDist;
in vec3 vParams;
out vec4 oCol;
uniform sampler2D uTexScene;
uniform highp int uStyle;
const float FAR = ${FAR.toFixed(1)};

void main() {
  float d = length(vec2(vLocal.x - clamp(vLocal.x, 0.0, vLen), vLocal.y));
  float inten = vParams.x;
  float kind = vParams.y;
  float sceneT = texelFetch(uTexScene, ivec2(gl_FragCoord.xy), 0).a * FAR;
  vec3 col;
  if (kind > 0.5 && kind < 1.5) {
    // camera-facing glow sprite; before HDR it ignores depth and bleeds through geometry
    float x = clamp(1.0 - d / vHalf, 0.0, 1.0);
    float g = x * x * (uStyle >= 2 ? x : 1.0);
    if (uStyle >= 2) g *= clamp((sceneT - vDist + 0.35) * 2.5, 0.0, 1.0);
    col = vec3(0.45, 0.62, 1.0) * g * inten;
  } else {
    if (vDist > sceneT + 0.03) discard;
    if (uStyle == 0) {
      if (d > vCore) discard;
      col = vec3(0.72, 0.86, 1.0) * (0.75 + 0.25 * step(0.5, fract(inten * 3.7)));
    } else if (uStyle == 1) {
      float c = smoothstep(vCore, vCore * 0.45, d);
      float g = pow(clamp(1.0 - d / vHalf, 0.0, 1.0), 2.0);
      col = (vec3(0.92, 0.96, 1.0) * c + vec3(0.25, 0.42, 0.95) * g * 0.55) * min(inten, 1.0);
    } else {
      float soft = clamp((sceneT - vDist) * 5.0, 0.0, 1.0);
      float c = exp(-pow(d / vCore, 2.0) * 1.4);
      float g = 1.0 / (1.0 + pow(d / (vCore * 2.4), 2.0));
      g *= smoothstep(vHalf, vHalf * 0.35, d);
      vec3 halo = kind > 1.5 ? vec3(1.0, 0.62, 0.28) : (uStyle >= 4 ? vec3(0.44, 0.38, 1.0) : vec3(0.30, 0.46, 1.0));
      vec3 hot = kind > 1.5 ? vec3(1.0, 0.86, 0.6) : vec3(0.86, 0.92, 1.0);
      col = (hot * c * 5.0 + halo * g * 0.85) * inten * soft;
    }
  }
  oCol = vec4(col, 1.0);
}
`;

// Eye/sensor persistence: keeps a decaying maximum of the bolt layer (2026 step only).
export const ACCUM_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oCol;
uniform sampler2D uTexBolt;
uniform sampler2D uTexPrev;
uniform float uDecay;
void main() {
  vec3 cur = texture(uTexBolt, vUv).rgb;
  vec3 prev = texture(uTexPrev, vUv).rgb * uDecay;
  oCol = vec4(max(cur, prev), 1.0);
}
`;

export const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oCol;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 0.227027;
  c += (texture(uTex, vUv + uDir * 1.384615).rgb + texture(uTex, vUv - uDir * 1.384615).rgb) * 0.316216;
  c += (texture(uTex, vUv + uDir * 3.230769).rgb + texture(uTex, vUv - uDir * 3.230769).rgb) * 0.070270;
  oCol = vec4(c, 1.0);
}
`;

export const FINAL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 oCol;
uniform sampler2D uTexScene;
uniform sampler2D uTexBolt;
uniform sampler2D uTexAccum;
uniform sampler2D uTexBloom;
uniform int uStageLeft, uStageRight;
uniform float uWipeX;
uniform vec2 uRes;
uniform float uPixelBlock;
uniform vec2 uFlash; // full-screen sector flash for the oldest era (left, right)

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float bayer4(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int idx = i.x + i.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[idx]) + 0.5) / 16.0;
}

void main() {
  bool left = vUv.x < uWipeX;
  int stage = left ? uStageLeft : uStageRight;
  vec2 uv = vUv;
  vec2 cell = gl_FragCoord.xy;
  if (stage == 0) {
    cell = floor(gl_FragCoord.xy / uPixelBlock);
    uv = (cell + 0.5) * uPixelBlock / uRes;
  }
  vec3 scene = texture(uTexScene, uv).rgb;
  vec3 bolt = texture(uTexBolt, uv).rgb;
  if (stage >= 4) bolt = max(bolt, texture(uTexAccum, vUv).rgb * 0.5);
  vec3 col = scene + bolt;
  if (stage >= 2) col += texture(uTexBloom, vUv).rgb * (stage >= 4 ? 0.62 : 0.5);

  if (stage <= 1) {
    // LDR era: no tone mapping, values simply clip at white
    float flash = left ? uFlash.x : uFlash.y;
    col = col * 2.6 + scene * flash * 3.0;
    col = clamp(col, 0.0, 1.0);
    col = pow(col, vec3(1.0 / 2.2));
    if (stage == 0) {
      float dth = bayer4(cell) - 0.5;
      col = floor(col * 31.0 + 0.5 + dth * 0.55) / 31.0;
    }
  } else {
    col = aces(col * 1.35);
    col = pow(col, vec3(1.0 / 2.2));
  }

  // gentle aspect-aware vignette (never crushes a 9:16 frame into a capsule)
  vec2 q = vUv - 0.5;
  col *= 1.0 - 0.32 * dot(q, q);
  if (stage >= 2) col += (bayer4(gl_FragCoord.xy) - 0.5) / 255.0;
  oCol = vec4(col, 1.0);
}
`;
