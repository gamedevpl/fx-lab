// Living Volcano — GLSL for the "Forge in the Volcano" lab.
// A raymarched HDR scene pass (cave SDF + lava lake with a simulated heightfield), a 256x256 lake
// simulation pass, and a composite pass (heat haze, mip-pyramid bloom, ACES). Stages stack the layers:
//   0 scrolling textures · 1 flow map · 2 temperature + crust · 3 lava as a light source
//   4 atmosphere · 5 wave simulation · 6 lava falls + geysers · 7 the forging (timeline, cymatics)
// World scale: 1 unit = 1 m. The cave is ~110 m across, the smith is ~2 m tall.

const COMMON = `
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
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return s;
}
const float LAKE = 140.0;        // world size covered by the simulation texture
const float ISLE_TOP = 6.12;     // height of the island plateau
`;

// Rock SDF + flow field, shared by the scene and the simulation (rock texels reflect waves).
const WORLD = `
uniform float uLevel;
float sdIsland(vec3 p) {
  vec3 q = p / 3.0;
  float ang = atan(q.z, q.x);
  float rr = length(q.xz) * (0.86 + 0.22 * vnoise(vec2(ang * 1.9 + 3.0, q.y * 0.6)));
  float cone = (rr * 0.80 + q.y * 0.95 - 2.5) * 0.7;
  float d = max(cone, q.y - 2.04 - 0.06 * vnoise(q.xz * 2.0));
  float n1 = vnoise(q.xz * 1.1 + q.y * 0.9);
  float n2 = vnoise(vec2(q.x + q.z, q.y * 1.6 + q.z * 0.4) * 2.6);
  float n3 = vnoise(q.xz * 6.5 + q.y * 5.0);
  float n4 = vnoise(vec2(q.x - q.z, q.y * 2.0 + q.x) * 15.0);
  d -= (abs(n1 - 0.5) * 0.75 + n2 * 0.2 + n3 * 0.06 + n4 * 0.02 - 0.31);
  return d * 0.8 * 3.0;
}
float sdCave(vec3 p) {
  float ang = atan(p.z, p.x);
  float r = length(p.xz);
  float wallR = 52.0 + 8.0 * vnoise(vec2(ang * 2.6, p.y * 0.11)) + 2.2 * vnoise(vec2(ang * 9.0, p.y * 0.42))
              + 0.6 * vnoise(vec2(ang * 30.0, p.y * 1.3));
  float wall = wallR - r;
  float ceilY = 26.0 + 4.5 * vnoise(p.xz * 0.07) + 1.2 * vnoise(p.xz * 0.3);
  float ceil = ceilY - p.y;
  // stalactites: jittered cones hanging from the ceiling
  vec2 cell = floor(p.xz / 7.0);
  vec2 hh = hash22(cell);
  vec2 c = (cell + 0.5 + (hh - 0.5) * 0.5) * 7.0;
  float len = 2.0 + 7.0 * hash12(cell + 9.1);
  float yy = ceilY - p.y;
  float rad = 1.25 * clamp(1.0 - yy / len, 0.0, 1.0);
  float st = max(length(p.xz - c) - rad - 0.08, yy - len) * 0.7;
  // drowned pillars breaking the lake surface away from the island
  vec2 bc = floor(p.xz / 12.0);
  vec2 bh = hash22(bc + 4.4);
  vec2 bp = (bc + 0.5 + (bh - 0.5) * 0.55) * 12.0;
  float br = 1.1 + 2.1 * hash12(bc + 1.7);
  float gate = step(17.0, length(bp)) * step(0.45, hash12(bc + 8.3));
  float by = p.y + 0.6; by = by > 0.0 ? by * 1.2 : by * 0.2;
  float boulder = mix(9.0, length(vec3(p.x - bp.x, by, p.z - bp.y)) - br
                           - 0.45 * vnoise(p.xz * 0.9 + p.y) - 0.12 * vnoise(p.xz * 3.1 - p.y * 2.0), gate);
  return min(min(wall, ceil), min(st, boulder * 0.8));
}
float mapRock(vec3 p) { return min(sdIsland(p), sdCave(p)); }
vec2 flowAt(vec2 p) {
  float r = length(p);
  vec2 tang = vec2(-p.y, p.x) / max(r, 1.0);
  vec2 f = tang * 1.0 * smoothstep(8.0, 17.0, r) / (1.0 + r * 0.02);
  const float e = 0.8;
  float n0 = vnoise(p * 0.07 + 11.3);
  float nx = vnoise((p + vec2(e, 0.0)) * 0.07 + 11.3);
  float ny = vnoise((p + vec2(0.0, e)) * 0.07 + 11.3);
  f += vec2(ny - n0, -(nx - n0)) / e * 6.0;
  return f;
}
`;

// Lake simulation: r = wave height (m), g = velocity, b = heat.
export const SIM_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uPrev;
uniform float uTime;
uniform vec4 uStrike;     // xy = lake position, z = strength (0 = none), w = radius
uniform float uRing;      // > 0: the strike is a ring of this radius around xy (a blow carried by the island)

${COMMON}
${WORLD}

bool rockAt(vec2 uv) {
  vec2 w = (uv - 0.5) * LAKE;
  return mapRock(vec3(w.x, uLevel + 0.05, w.y)) < 0.0;
}
void main() {
  vec2 tx = vec2(1.0 / 256.0);
  vec2 w = (vUv - 0.5) * LAKE;
  if (rockAt(vUv)) { outColor = vec4(0.0); return; }
  vec4 c = texture(uPrev, vUv);
  vec2 o[4] = vec2[4](vec2(tx.x, 0.0), vec2(-tx.x, 0.0), vec2(0.0, tx.y), vec2(0.0, -tx.y));
  float hs = 0.0, ts = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 u = vUv + o[i];
    bool solid = rockAt(u) || u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0;
    vec4 n = solid ? c : texture(uPrev, u);
    hs += n.r; ts += n.b;
  }
  float h = c.r, v = c.g, T = c.b;
  v += 0.17 * (hs - 4.0 * h);
  v *= 0.9968;                       // lava is heavy: waves die in a few crossings
  h = (h + v) * 0.9993;
  // heat: carried by the flow, diffuses, cools; a moving wave front tears the crust and reheats it
  vec2 f = flowAt(w);
  float Ta = texture(uPrev, vUv - f * (1.0 / 60.0) / LAKE).b;
  T = mix(Ta, ts * 0.25, 0.12) * 0.9975;
  T = max(T, min(abs(v) * 1.5, 0.85));
  if (uStrike.z > 0.0) {
    float d = length(w - uStrike.xy);
    if (uRing > 0.0) d = abs(d - uRing);
    float g = exp(-d * d / (uStrike.w * uStrike.w));
    h += g * uStrike.z * (uRing > 0.0 ? 1.0 : -1.0);   // a blow lifts a ring; a strike punches a hole
    T += g * (uRing > 0.0 ? 0.35 : 0.9) * abs(uStrike.z);
  }
  outColor = vec4(clamp(h, -4.0, 4.0), clamp(v, -4.0, 4.0), clamp(T, 0.0, 2.5), 1.0);
}
`;

export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec3 uCamPos, uCamRight, uCamUp, uCamFwd;
uniform float uTanHalfFov, uAspect, uTime, uSplitX, uHeatView;
uniform int uStageLeft, uStageRight;
uniform vec4 uPulse[4];    // xy = lake position, z = start time, w = strength
uniform sampler2D uSim;
uniform float uWet, uSimOn;
uniform vec4 uFall[7];     // xy = lake position, z = head progress 0..1, w = strength 0..1
uniform vec4 uGeyser[10];  // xy = lake position, z = start time, w = strength
uniform vec3 uPose;        // x = hammer arm (0 on the anvil, 1 raised), y = kneel, z = unused
uniform vec4 uCym;         // x = cymatic strength, y/z = Chladni modes, w = lake cooling (aftermath)

${COMMON}

vec4 simAt(vec2 p) { return texture(uSim, p / LAKE + 0.5); }
float geyserEnv(float age) { return smoothstep(0.0, 0.4, age) * (1.0 - smoothstep(1.3, 4.2, age)); }

// f1, f2 - f1 (distance to the nearest crack), cell id
vec3 voronoi(vec2 p) {
  vec2 n = floor(p), f = fract(p);
  float f1 = 8.0, f2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = hash22(n + g);
    float d = length(g + o - f);
    if (d < f1) { f2 = f1; f1 = d; id = hash12(n + g + 3.7); }
    else if (d < f2) { f2 = d; }
  }
  return vec3(f1, f2 - f1, id);
}

${WORLD}

// ---------------------------------------------------------------- smith + anvil
const vec3 ANVIL_C = vec3(1.12, ISLE_TOP + 0.42, 0.25);
const vec3 ANVIL_H = vec3(0.34, 0.42, 0.24);
float sdSmith(vec3 p) {
  p -= vec3(0.0, ISLE_TOP - 0.02, 0.25);
  p /= 1.22;
  float k = uPose.y;
  // cloak: exact round cone (iq), shorter when kneeling
  float r1 = 0.40 + 0.08 * k, r2 = 0.20, hh = 1.22 * (1.0 - 0.38 * k);
  vec2 q2 = vec2(length(p.xz), p.y - 0.12);
  float bb = (r1 - r2) / hh, aa = sqrt(1.0 - bb * bb);
  float kk = dot(q2, vec2(-bb, aa));
  float cloak = kk < 0.0 ? length(q2) - r1 : (kk > aa * hh ? length(q2 - vec2(0.0, hh)) - r2 : dot(q2, vec2(aa, bb)) - r1);
  float hood = length((p - vec3(0.04 * k, 1.60 - 0.50 * k, 0.03)) * vec3(1.0, 0.9, 0.92)) - 0.185;
  vec3 a = vec3(0.19, 1.36 - 0.47 * k, 0.0);
  vec3 b = mix(vec3(0.80, 0.86, 0.0), vec3(0.52, 1.90 - 0.3 * k, -0.05), uPose.x);
  vec3 pa = p - a, ba = b - a;
  float arm = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - 0.055;
  vec3 hq = p - b - vec3(0.04, mix(-0.03, 0.12, uPose.x), 0.0);
  float head = length(max(abs(hq) - vec3(0.13, 0.065, 0.065), 0.0)) - 0.015;
  return min(min(cloak, hood), min(arm, head)) * 1.22;
}
float sdAnvil(vec3 p) {
  vec3 q = p - ANVIL_C;
  float waist = 1.0 - 0.3 * smoothstep(0.3, 0.0, abs(q.y + 0.05));
  vec3 d = abs(q) - ANVIL_H * vec3(waist, 1.0, waist);
  return (length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0) - 0.015) * 0.8;
}
vec2 map(vec3 p) {
  vec2 m = vec2(mapRock(p), 1.0);
  float fig = sdSmith(p);
  if (fig < m.x) m = vec2(fig, 2.0);
  float an = sdAnvil(p);
  if (an < m.x) m = vec2(an, 3.0);
  return m;
}
vec3 calcNormal(vec3 p, float t) {
  vec2 e = vec2(1.0, -1.0) * (0.006 + 0.0016 * t);
  return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x +
                   e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x);
}
float chladni(vec2 uv, vec2 m) {
  const float PI = 3.14159265;
  return cos(m.x * PI * uv.x) * cos(m.y * PI * uv.y) - cos(m.y * PI * uv.x) * cos(m.x * PI * uv.y);
}

// ---------------------------------------------------------------- lava
vec3 blackbody(float T) {
  T = clamp(T, 0.0, 1.45);
  vec3 c = mix(vec3(0.45, 0.012, 0.0), vec3(1.0, 0.20, 0.012), smoothstep(0.22, 0.62, T));
  c = mix(c, vec3(1.0, 0.56, 0.10), smoothstep(0.58, 0.95, T));
  c = mix(c, vec3(1.0, 0.88, 0.55), smoothstep(0.95, 1.35, T));
  return c * pow(T, 3.2) * 3.2;
}
// 1996-style lookup: an LDR "lava texture" palette with no physical meaning
vec3 paletteLava(float v) {
  v = clamp(v, 0.0, 1.0);
  vec3 c = mix(vec3(0.20, 0.02, 0.0), vec3(0.85, 0.16, 0.02), smoothstep(0.1, 0.5, v));
  return mix(c, vec3(1.0, 0.72, 0.18), smoothstep(0.5, 0.95, v));
}
float pulseHeat(vec2 p) {
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    float age = uTime - uPulse[i].z;
    if (uPulse[i].w <= 0.0 || age < 0.0 || age > 9.0) continue;
    float d = length(p - uPulse[i].xy);
    float ring = exp(-pow((d - age * 8.0) / 1.6, 2.0)) * exp(-age * 0.5);
    float core = exp(-d * d * 0.1) * exp(-age * 0.45);
    s += (ring * 0.9 + core * 1.3) * uPulse[i].w;
  }
  return s;
}
// "burblers": gas domes that swell, pop and leave a spreading ring. x = heat, y = height
vec2 burbler(vec2 p) {
  vec2 cell = floor(p / 5.5);
  float h = hash12(cell + 21.3);
  if (h < 0.42) return vec2(0.0);
  vec2 c = (cell + 0.5 + (hash22(cell + 2.2) - 0.5) * 0.5) * 5.5;
  float period = 3.5 + 6.0 * hash12(cell + 5.9);
  float u = fract(uTime / period + h * 7.0);
  float d = length(p - c);
  float grow = clamp(u / 0.22, 0.0, 1.0);
  float alive = step(u, 0.22);
  float R = 0.2 + 0.55 * grow;
  float dome = alive * sqrt(max(1.0 - (d * d) / (R * R), 0.0));
  float a = clamp((u - 0.22) / 0.4, 0.0, 1.0);
  float ring = (1.0 - alive) * (1.0 - a) * exp(-pow((d - R - a * 2.4) * 2.6, 2.0));
  return vec2(dome * (0.3 + 0.35 * grow) + ring * 0.55, dome * R * 0.9 + ring * 0.08);
}

struct Lava { float T; float crust; float h; vec3 col; };

Lava lavaAt(vec2 p, int stage, float px) {
  Lava L; L.crust = 0.0; L.h = 0.0;
  if (stage == 0) {
    float a = fbm(p * 0.3 + vec2(uTime * 0.3, uTime * 0.07));
    float b = fbm(p * 0.6 - vec2(uTime * 0.12, uTime * 0.22) + 7.0);
    L.T = clamp(a * b * 2.5, 0.0, 1.0);
    L.col = paletteLava(L.T);
    return L;
  }
  vec2 f = flowAt(p);
  float cyc = uTime / 7.0;
  float ph0 = fract(cyc), ph1 = fract(cyc + 0.5);
  float w0 = 1.0 - abs(1.0 - 2.0 * ph0), w1 = 1.0 - w0;
  vec2 u0 = p - f * (ph0 - 0.5) * 7.0;
  vec2 u1 = p - f * (ph1 - 0.5) * 7.0 + vec2(37.1, 17.7);
  if (stage == 1) {
    float a = fbm(u0 * 0.32) * w0 + fbm(u1 * 0.32) * w1;
    float b = vnoise(u0 * 0.9) * w0 + vnoise(u1 * 0.9) * w1;
    L.T = clamp(a * 0.95 + (b - 0.5) * 0.35, 0.0, 1.0);
    L.col = paletteLava(L.T);
    return L;
  }
  // stage >= 2: one temperature field drives colour, emission and the crust
  float base = fbm(u0 * 0.085) * w0 + fbm(u1 * 0.085) * w1;
  float H = smoothstep(0.45, 0.78, base);
  vec4 sim = vec4(0.0);
  if (stage >= 5) { sim = simAt(p); H += sim.b; } else { H += pulseHeat(p); }
  vec2 bub = vec2(0.0);
  float cymH = 0.0;
  if (stage >= 3) {
    float ds = mapRock(vec3(p.x, uLevel + 0.05, p.y));
    H += exp(-max(ds, 0.0) * 0.9) * (0.55 + 0.3 * sin(uTime * 1.3 + p.x * 0.8 + p.y * 0.6));
    bub = burbler(p);
    H += bub.x;
  }
  if (stage >= 7 && uCym.x > 0.002) {
    // cymatics: the blow sets up a standing wave; the crust tears open along its nodal lines
    float r = length(p), th = atan(p.y, p.x);
    float pat = cos(r * (0.30 + 0.05 * uCym.y)) * cos(th * (uCym.z + 2.0));
    float zone = smoothstep(10.0, 14.0, r) * smoothstep(46.0, 28.0, r);
    H += smoothstep(0.16, 0.0, abs(pat)) * zone * uCym.x * 1.1;
    cymH = pat * zone * uCym.x * 0.22;
  }
  H *= 1.0 - 0.92 * uCym.w;
  // crust plates drift rigidly around the island; the melt flows between and under them
  float ca = cos(uTime * 0.006), sa = sin(uTime * 0.006);
  vec2 pp = mat2(ca, -sa, sa, ca) * p;
  pp += (vec2(vnoise(pp * 0.3), vnoise(pp * 0.3 + 31.0)) - 0.5) * 1.6;
  vec3 v = voronoi(pp * 0.42);
  float crackW = mix(0.035, 0.55, clamp(H, 0.0, 1.0));
  float plate = smoothstep(crackW, crackW + 0.05, v.y);
  vec3 v2 = voronoi(pp * 1.15 + 5.0);
  float lod = 1.0 - smoothstep(0.02, 0.1, px);        // fine cracks dissolve before they alias
  plate *= 1.0 - lod * 0.65 * (1.0 - smoothstep(0.02, 0.07 + 0.25 * clamp(H, 0.0, 1.0), v2.y));
  float crust = plate * smoothstep(1.15, 0.62, H + (v.z - 0.5) * 0.35);
  float fine = vnoise(u0 * 1.4) * w0 + vnoise(u1 * 1.4) * w1;
  vec2 fd = normalize(f + 1e-4);
  vec2 su0 = vec2(dot(u0, fd) * 0.32, dot(u0, vec2(-fd.y, fd.x)) * 1.9);
  vec2 su1 = vec2(dot(u1, fd) * 0.32, dot(u1, vec2(-fd.y, fd.x)) * 1.9);
  float streak = vnoise(su0) * w0 + vnoise(su1) * w1;
  float Tm = 0.40 + 0.52 * H + 0.22 * (fine - 0.5) + 0.20 * (streak - 0.5);
  float grain = vnoise(pp * 2.0);
  float Tc = 0.06 + 0.10 * grain + 0.30 * exp(-v.y * 9.0) + 0.22 * lod * exp(-v2.y * 14.0);
  Tc *= 1.0 - 0.6 * uCym.w;
  L.T = mix(Tm, Tc, crust);
  L.crust = crust;
  L.h = crust * (0.09 + 0.08 * grain) + bub.y + sim.r + cymH;
  vec3 crustAlb = vec3(0.035, 0.028, 0.026) * (0.6 + 0.8 * grain);
  L.col = blackbody(L.T) + crustAlb * crust * vec3(1.0, 0.32, 0.08) * (0.25 + H);
  return L;
}
// cheap estimate of the radiance the lake sends upward from around q (for rock lighting)
vec3 lavaGlow(vec2 q) {
  float n = vnoise(q * 0.085 + vec2(uTime * 0.05, -uTime * 0.03));
  float H = smoothstep(0.3, 0.75, n) + min(mix(pulseHeat(q), simAt(q).b, uSimOn), 0.8) * 0.5;
  return blackbody(0.56 + 0.3 * H * (1.0 - 0.9 * uCym.w)) * 0.55 * (1.0 - 0.75 * uCym.w);
}
vec3 heatFalse(float T) {
  T = clamp(T / 1.2, 0.0, 1.0);
  vec3 c = mix(vec3(0.02, 0.0, 0.10), vec3(0.45, 0.05, 0.45), smoothstep(0.0, 0.3, T));
  c = mix(c, vec3(0.95, 0.30, 0.15), smoothstep(0.3, 0.6, T));
  c = mix(c, vec3(1.0, 0.85, 0.25), smoothstep(0.6, 0.85, T));
  return mix(c, vec3(1.0), smoothstep(0.85, 1.0, T));
}

// ---------------------------------------------------------------- lava falls + geysers
// Both are vertical, so each is shaded at the ray's closest approach to its axis (no geometry).
void columns(vec3 ro, vec3 rd, float depth, inout vec3 col) {
  float dd = max(dot(rd.xz, rd.xz), 1e-4);
  for (int i = 0; i < 7; i++) {
    vec4 F = uFall[i];
    if (F.w <= 0.001) continue;
    float seed = float(i) * 1.618;
    float t = dot(F.xy - ro.xz, rd.xz) / dd;
    if (t < 0.2) continue;
    vec3 q = ro + rd * t;
    float yHead = mix(34.0, uLevel, F.z);
    if (q.y < uLevel - 0.1 || q.y > 34.0) continue;
    vec2 wob = vec2(sin(q.y * 0.5 + uTime * 2.1 + seed), cos(q.y * 0.42 + uTime * 1.7 + seed * 2.0)) * 0.16;
    float dist = length(q.xz - F.xy - wob);
    float hb = q.y - uLevel;
    col += blackbody(0.8) * exp(-dist * 0.55) * 0.04 * F.w * F.z * step(t, depth + 6.0);
    if (t > depth || q.y < yHead) continue;
    float w0 = (0.24 + 0.16 * fract(seed)) * (0.75 + 0.6 * vnoise(vec2(seed * 9.0, q.y * 0.3 + uTime * 3.2))) * F.w;
    w0 += 1.0 * exp(-hb * 0.8) * step(0.98, F.z) * F.w;                  // flare where the stream lands
    w0 *= 0.6 + 0.4 * smoothstep(0.0, 3.0, q.y - yHead);                 // tapered head
    float core = smoothstep(w0, w0 * 0.3, dist);
    float tex = vnoise(vec2(dist / max(w0, 0.01) * 1.4 + seed, q.y * 0.6 + uTime * 5.5));
    col = mix(col, blackbody(0.86 + 0.34 * tex) * 1.25, core);
  }
  for (int i = 0; i < 10; i++) {
    vec4 G = uGeyser[i];
    float age = uTime - G.z;
    if (G.w <= 0.0 || age < 0.0 || age > 4.4) continue;
    float t = dot(G.xy - ro.xz, rd.xz) / dd;
    if (t < 3.0 || t > depth) continue;
    float e = geyserEnv(age) * smoothstep(3.0, 11.0, t);              // never splash into the lens
    float Hg = (8.0 + 14.0 * G.w) * geyserEnv(age) + 0.01;
    vec3 q = ro + rd * t;
    float yr = q.y - uLevel;
    if (yr < 0.0 || yr > Hg * 1.2) continue;
    float u = yr / Hg;
    float seed = float(i) * 2.39;
    float rad = 1.0 + Hg * 0.36 * pow(u, 1.15);
    vec2 dl = q.xz - G.xy;
    float dist = length(dl);
    float dens = clamp(1.0 - dist / rad, 0.0, 1.0);
    float side = dot(dl, vec2(-rd.z, rd.x)) / sqrt(dd);                  // signed offset across the view
    // a heavy sheet of melt at the base that tears into a crown of droplets cooling as they rise
    float n = vnoise(vec2(side * 1.1 + seed, yr * 0.6 - uTime * 6.0));
    n *= 0.6 + 0.8 * vnoise(vec2(side * 2.8 - seed, yr * 1.5 - uTime * 9.0));
    float jet = smoothstep(0.30, 0.40, dens * (0.5 + 1.5 * n) * (1.0 - u * 1.2));
    float dots = 0.0;
    vec2 dp = vec2(side * 1.7 + seed * 3.1, yr * 1.7 - uTime * 8.0 * (1.0 - 0.55 * u));
    for (int k = 0; k < 3; k++) {
      vec2 hc = hash22(floor(dp) + seed + float(k) * 5.0);
      float dc = length(fract(dp) - 0.2 - 0.6 * hc);
      float rr = (0.06 + 0.16 * hc.y) * (1.0 - 0.4 * u);
      dots = max(dots, smoothstep(rr, rr * 0.45, dc) * step(hc.x, dens * (1.5 - 0.25 * float(k)) * (1.1 - u)));
      dp = dp * 1.9 + 17.0;
    }
    float drop = max(jet, dots) * e;
    col = mix(col, blackbody(1.12 - 0.5 * u) * 1.2, clamp(drop, 0.0, 1.0));
    col += blackbody(0.85) * exp(-dist * 0.4) * 0.05 * e * (1.0 - u * 0.6);
  }
}
// light the falls and geysers throw onto rock at p
vec3 columnLight(vec3 p, vec3 n) {
  vec3 L = vec3(0.0);
  for (int i = 0; i < 7; i++) {
    vec4 F = uFall[i];
    if (F.w <= 0.001) continue;
    vec2 d = F.xy - p.xz;
    float d2 = dot(d, d);
    float ndl = 0.25 + 0.75 * max(dot(n.xz, d * inversesqrt(d2 + 1e-4)), 0.0);
    L += blackbody(0.88) * ndl * F.w * F.z * 0.4 / (1.0 + 0.035 * d2);
  }
  for (int i = 0; i < 10; i++) {
    vec4 G = uGeyser[i];
    float age = uTime - G.z;
    if (G.w <= 0.0 || age < 0.0 || age > 4.4) continue;
    vec2 d = G.xy - p.xz;
    float d2 = dot(d, d);
    float ndl = 0.25 + 0.75 * max(dot(n.xz, d * inversesqrt(d2 + 1e-4)), 0.0);
    L += blackbody(0.95) * ndl * geyserEnv(age) * (0.6 + 0.6 * G.w) * 0.9 / (1.0 + 0.035 * d2);
  }
  return L;
}

// ---------------------------------------------------------------- embers
vec3 embers(vec3 rd, float tScene) {
  vec3 acc = vec3(0.0);
  float fz = max(dot(rd, uCamFwd), 0.05);
  vec2 s = vec2(dot(rd, uCamRight), dot(rd, uCamUp)) / fz;
  for (int i = 0; i < 6; i++) {
    float dist = 3.0 + float(i) * 5.5;
    if (dist / fz > tScene) break;
    vec2 pl = s * dist + vec2(dot(uCamPos, uCamRight), uCamPos.y) + float(i) * 13.7;
    pl.y -= uTime * (0.8 + 0.2 * float(i));
    pl.x += sin(pl.y * 0.5 + float(i)) * 0.4;
    vec2 cell = floor(pl / 1.4);
    vec2 h = hash22(cell + float(i) * 7.3);
    if (h.x > 0.42) continue;
    vec2 c = (cell + 0.2 + 0.6 * h.yx) * 1.4;
    float d = length(pl - c);
    float tw = 0.5 + 0.5 * sin(uTime * (3.0 + 5.0 * h.y) + h.x * 40.0);
    float r = 0.03 + 0.03 * h.y;
    acc += vec3(1.0, 0.42, 0.08) * smoothstep(r, 0.0, d) * tw * (5.0 / (1.0 + 0.12 * dist));
  }
  return acc;
}

void main() {
  int stage = vUv.x < uSplitX ? uStageLeft : uStageRight;
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamFwd + uCamRight * ndc.x * uTanHalfFov * uAspect + uCamUp * ndc.y * uTanHalfFov);

  float tLava = rd.y < -1e-4 ? (uLevel - ro.y) / rd.y : 1e9;
  float tMax = min(tLava, 190.0);
  float t = 0.3, mat = 0.0;
  for (int i = 0; i < 120; i++) {
    vec2 m = map(ro + rd * t);
    if (m.x < 0.001 * t) { mat = m.y; break; }
    t += m.x * 0.85;
    if (t > tMax) break;
  }
  vec3 col = vec3(0.0);
  float depth = tMax;

  if (mat > 0.5 && t < tMax) {
    depth = t;
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p, t);
    vec3 tw = abs(n) / (abs(n.x) + abs(n.y) + abs(n.z));           // triplanar weights
    float gr = tw.x * vnoise(p.zy * 2.3 + 7.0) + tw.y * vnoise(p.xz * 2.3 + 3.0) + tw.z * vnoise(p.xy * 2.3);
    gr = mix(gr, tw.x * vnoise(p.zy * 9.0) + tw.y * vnoise(p.xz * 9.0 + 5.0) + tw.z * vnoise(p.xy * 9.0 + 3.0), 0.35);
    vec3 alb = mat > 1.5 ? vec3(0.012) : vec3(0.050, 0.044, 0.042) * (0.55 + 0.9 * gr);
    if (mat > 2.5) alb = vec3(0.03, 0.03, 0.035);
    if (stage < 3) {
      // pre-"light source" eras: constant warm ambient, the lava does not light anything
      col = alb * vec3(1.0, 0.45, 0.2) * (1.5 - 0.9 * n.y) * 1.6;
    } else {
      float ao = clamp(mapRock(p + n * 1.0) / 1.0, 0.0, 1.0);
      ao *= clamp(0.35 + mapRock(p + n * 3.5) / 3.5, 0.0, 1.0);
      float hy = max(p.y - uLevel, 0.0);
      vec3 glow = lavaGlow(p.xz + n.xz * hy * 0.8);
      float down = 0.5 - 0.5 * n.y;
      float side = 1.0 - abs(n.y);
      float fall = 1.0 / (1.0 + 0.11 * hy + 0.006 * hy * hy);
      col = alb * glow * (down * 2.6 + side * 0.7 + 0.08) * fall * ao;
      // glossy wet basalt: mirror the lake below
      vec3 r = reflect(rd, n);
      if (r.y < -0.02) {
        float tr = (uLevel - p.y) / r.y;
        vec3 refl = lavaGlow((p + r * tr).xz);
        float fr = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
        float rough = 0.35 + 0.65 * gr;
        col += refl * fr * (1.0 - rough * 0.8) * exp(-tr * 0.045) * ao * 1.4;
      }
      // rock soaked at the lava line keeps glowing
      col += blackbody(0.75) * exp(-hy * 2.6) * 0.35 * (0.6 + 0.4 * gr) * (1.0 - uCym.w);
      // rock freshly exposed by the falling lake is still red-hot and cools from the top down
      col += blackbody(0.30 + 0.34 * uWet * gr) * uWet * smoothstep(0.3, -0.6, p.y) * exp(-hy * 0.4) * (0.2 + 0.8 * gr * gr) * 0.4;
      if (stage >= 6) col += alb * columnLight(p, n) * ao * 1.3;
      if (mat > 1.5) col *= 0.55;
      if (mat > 2.5 && n.y > 0.7 && stage >= 7) {
        // Chladni figure on the anvil face: glowing dust gathers on the nodal lines of the plate
        vec2 uv = (p.xz - ANVIL_C.xz) / ANVIL_H.xz;
        float line = smoothstep(0.22, 0.0, abs(chladni(uv, uCym.yz)));
        float grains = 0.4 + 0.6 * step(0.45, hash12(floor(uv * 26.0)));
        col += vec3(1.0, 0.72, 0.25) * line * grains * (0.25 + uCym.x) * 3.0;
      }
    }
    if (uHeatView > 0.5) col = vec3(dot(col, vec3(0.3, 0.5, 0.2))) * 0.35 + vec3(0.01, 0.0, 0.03);
  } else if (tLava < 190.0) {
    depth = tLava;
    vec3 p = ro + rd * tLava;
    float px = length(fwidth(p.xz));
    if (stage >= 5) {
      // waves displace the surface: parallax refinements of the plane hit against the heightfield
      for (int k = 0; k < 3; k++) {
        float hw = clamp(simAt(p.xz).r, -2.5, 2.5);
        float tt = (uLevel + hw - ro.y) / rd.y;
        p = ro + rd * mix(tLava, tt, 0.8);
      }
    }
    Lava L = lavaAt(p.xz, stage, px);
    col = L.col;
    if (stage >= 2) {
      // screen-space bump from the crust / dome / wave height
      vec3 dpx = dFdx(p), dpy = dFdy(p);
      float dhx = dFdx(L.h), dhy = dFdy(L.h);
      vec3 N = vec3(0.0, 1.0, 0.0);
      vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
      float det = dot(dpx, r1);
      vec3 n = normalize(N * abs(det) - sign(det) * 1.3 * (dhx * r1 + dhy * r2) + 1e-6);
      float fr = pow(1.0 - max(dot(-rd, n), 0.0), 4.0);
      // crust catches the glow of the open melt around it; wave faces turned to the camera read darker
      col += L.crust * vec3(1.0, 0.30, 0.06) * (0.06 + 0.5 * fr) * (0.5 + 0.5 * n.x + 0.3 * n.z) * (1.0 - uCym.w);
      col *= 0.62 + 0.38 * smoothstep(0.5, 1.0, n.y) + 0.5 * fr * (1.0 - L.crust);
      col += blackbody(0.8) * (1.0 - smoothstep(0.6, 0.97, n.y)) * 0.5 * step(5.0, float(stage));
    }
    if (uHeatView > 0.5) {
      col = heatFalse(L.T);
      if (stage >= 5) col += vec3(0.1, 0.5, 0.9) * smoothstep(0.05, 0.6, abs(simAt(p.xz).r));
      if (stage >= 1) {
        vec2 f = flowAt(p.xz);
        vec2 dir = normalize(f + 1e-5);
        float along = dot(p.xz, dir), across = dot(p.xz, vec2(-dir.y, dir.x));
        float streak = smoothstep(0.42, 0.5, abs(fract(across * 0.6) - 0.5)) * step(0.5, fract(along * 0.35 - uTime * length(f) * 0.6));
        col = mix(col, vec3(0.3, 0.9, 1.0), streak * 0.55 * smoothstep(0.05, 0.5, length(f)));
      }
    }
  } else {
    col = vec3(0.004, 0.001, 0.0);
  }

  if (stage >= 6 && uHeatView < 0.5) columns(ro, rd, depth, col);

  if (stage >= 4 && uHeatView < 0.5) {
    // analytic height fog lit from below + drifting wisps
    const float Hf = 7.5;
    float a = 0.017;
    float dy = rd.y;
    float y0 = ro.y - uLevel;
    float tau = abs(dy) > 1e-3
      ? a * Hf * exp(-y0 / Hf) * (1.0 - exp(-dy * depth / Hf)) / dy
      : a * exp(-y0 / Hf) * depth;
    vec3 mid = ro + rd * depth * 0.6;
    tau *= 0.65 + 0.8 * fbm(mid.xz * 0.04 + vec2(uTime * 0.035, -uTime * 0.02) + mid.y * 0.07);
    float tr = exp(-tau);
    vec3 fogLow = vec3(0.80, 0.12, 0.012) * 0.40;
    vec3 fogHigh = vec3(0.22, 0.014, 0.003) * 0.2;
    vec3 fogCol = mix(fogLow, fogHigh, smoothstep(-0.25, 0.45, rd.y)) * (1.0 + 0.16 * uLevel) * (1.0 - 0.7 * uCym.w);
    col = col * tr + fogCol * (1.0 - tr);
    col += embers(rd, depth);
  }
  outColor = vec4(col, depth);
}
`;

export const FINAL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform float uTime, uSplitX, uHeatView, uFlash;
uniform int uStageLeft, uStageRight;

${COMMON}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  int stage = vUv.x < uSplitX ? uStageLeft : uStageRight;
  bool atmo = stage >= 4 && uHeatView < 0.5;
  vec2 uv = vUv;
  if (atmo) {
    // heat haze: refraction grows with distance, strongest low over the lake
    float depth = textureLod(uSrc, uv, 0.0).a;
    float amt = smoothstep(8.0, 80.0, depth) * (1.0 - 0.6 * smoothstep(0.35, 0.95, uv.y));
    vec2 q = uv * vec2(34.0, 20.0) + vec2(0.0, -uTime * 1.4);
    vec2 off = vec2(vnoise(q), vnoise(q + 19.0)) - 0.5;
    vec2 huv = uv + off * 0.0045 * amt;
    // never smear across the A|B divider
    if ((huv.x < uSplitX) == (uv.x < uSplitX)) uv = huv;
  }
  vec3 col = textureLod(uSrc, uv, 0.0).rgb;
  if (atmo) {
    vec3 b = max(textureLod(uSrc, uv, 2.0).rgb - 0.9, 0.0) * 0.16;
    b += max(textureLod(uSrc, uv, 4.0).rgb - 0.6, 0.0) * 0.14;
    b += max(textureLod(uSrc, uv, 6.0).rgb - 0.3, 0.0) * 0.12;
    col += b;
  }
  float flash = stage >= 7 ? uFlash : 0.0;
  col = col * (1.0 + 5.0 * flash) + vec3(1.0, 0.9, 0.75) * flash * flash * 3.0;
  if (stage <= 1 && uHeatView < 0.5) {
    col = clamp(col, 0.0, 1.0);          // LDR eras: no tone curve, hard clip like an 8-bit framebuffer
  } else {
    col = aces(col * 0.95);
  }
  col = pow(col, vec3(1.0 / 2.2));
  vec2 v = vUv - 0.5;
  col *= 1.0 - dot(v, v) * 0.55;
  col += (hash12(vUv * 913.0 + fract(uTime) * 61.0) - 0.5) * 0.012;
  outColor = vec4(col, 1.0);
}
`;
