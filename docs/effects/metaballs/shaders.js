// Evolution of Metaballs & Implicit Surfaces — GLSL ES 3.00 shaders:
//   STUDIO_FS       : Dark slate laboratory plinth, machined brass lava-lamp base/cap & 16-bit depth
//   MC_VS / MC_FS   : Real rasterized cube-lattice isosurface mesh (Stage 3 flat & Stage 5 analytic -∇F)
//   GOOEY_SHAPES_FS : Independent 2D circles rendered before separable Gaussian blur (Era 7 2015 Gooey)
//   METABALL_FS     : All 8 eras + live Split-Screen A|B + borosilicate glass shell & refractive lava/mercury
//   BLUR_FS         : Separable Gaussian blur (shared by Era 7 Gooey filter & HDR bloom)
//   FINAL_FS        : ACES filmic composite with NaN/Inf guards

const COMMON_GLSL = /* glsl */`
const float PI = 3.14159265;
const int BLOB_COUNT = 10;
const float CHAMBER_R = 0.96;
const float CHAMBER_Y0 = -1.10;
const float CHAMBER_Y1 = 1.24;

float sdCylinder(vec3 p, float r, float h) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float sdCappedCone(vec3 p, float h, float r1, float r2) {
  vec2 q = vec2(length(p.xz), p.y);
  vec2 k1 = vec2(r2, h);
  vec2 k2 = vec2(r2 - r1, 2.0 * h);
  vec2 ca = vec2(q.x - min(q.x, (q.y < 0.0) ? r1 : r2), abs(q.y) - h);
  vec2 cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / max(dot(k2, k2), 1e-5), 0.0, 1.0);
  float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
  return s * sqrt(min(dot(ca, ca), dot(cb, cb)));
}

float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

float sdRoundBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

// Quilez quadratic polynomial smooth min (2013)
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / max(k, 1e-4);
  return min(a, b) - h * h * k * 0.25;
}

// Smooth subtraction CSG: carve b out of a
float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

// Tapered lava-lamp outer glass surface SDF (solid volume of the glass tube)
float sdGlassVolume(vec3 p) {
  float yMid = 0.5 * (CHAMBER_Y0 + CHAMBER_Y1);
  float h = 0.5 * (CHAMBER_Y1 - CHAMBER_Y0);
  return sdCappedCone(p - vec3(0.0, yMid, 0.0), h, CHAMBER_R * 1.03, CHAMBER_R * 0.85);
}

// Studio environment map for crisp chrome / glass / mercury reflections
vec3 sampleStudioEnv(vec3 rd) {
  float y = rd.y;
  vec3 bg = mix(vec3(0.035, 0.042, 0.062), vec3(0.11, 0.14, 0.21), smoothstep(-0.35, 0.85, y));
  // Overhead cool studio softbox
  float topBox = smoothstep(0.55, 0.92, y) * smoothstep(0.65, 0.10, abs(rd.x));
  bg += vec3(0.95, 1.05, 1.22) * topBox * 1.65;
  // Left warm amber softbox strip
  vec3 lDir = normalize(vec3(-0.78, 0.28, 0.55));
  float warmStrip = pow(max(0.0, dot(rd, lDir)), 14.0);
  bg += vec3(1.55, 0.82, 0.36) * warmStrip * 1.9;
  // Right cool turquoise rim strip
  vec3 rDir = normalize(vec3(0.82, 0.22, -0.52));
  float coolStrip = pow(max(0.0, dot(rd, rDir)), 18.0);
  bg += vec3(0.24, 1.18, 1.12) * coolStrip * 1.6;
  // Subtle horizon studio band
  float horiz = exp(-abs(y + 0.04) * 14.0);
  bg += vec3(0.28, 0.32, 0.42) * horiz * 0.55;
  return bg;
}

vec2 packDepth16(float d) {
  float dn = clamp(d / 32.0, 0.0, 1.0);
  float v = dn * 65535.0;
  float hi = floor(v / 256.0) / 255.0;
  float lo = mod(v, 256.0) / 255.0;
  return vec2(hi, lo);
}

float unpackDepth16(vec2 rg) {
  return (rg.x * 255.0 * 256.0 + rg.y * 255.0) / 65535.0 * 32.0;
}
`;

// ==================== PASS 1: STUDIO PEDESTAL & BRASS LAMP FRAME ====================
export const STUDIO_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv;

uniform vec3  uCamPos;
uniform vec3  uCamFwd;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uTime;
uniform float uGlowMode; // 0 = cool scientific, 1 = warm molten lava base glow

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outDepth;

${COMMON_GLSL}

vec2 mapStudio(vec3 p) {
  // 1: Dark slate circular lab plinth (y = -1.46 .. -1.36)
  float dPlinth = sdCylinder(p - vec3(0.0, -1.46, 0.0), 1.85, 0.10) - 0.02;
  vec2 res = vec2(dPlinth, 1.0);

  // 2: Machined brass lower lamp base (flared cone sitting on plinth)
  float dBase = sdCappedCone(p - vec3(0.0, -1.21, 0.0), 0.17, 1.02, CHAMBER_R * 1.04) - 0.015;
  if (dBase < res.x) res = vec2(dBase, 2.0);

  // Lower brass trim ring
  float dRing0 = sdTorus(p - vec3(0.0, CHAMBER_Y0, 0.0), vec2(CHAMBER_R * 1.04, 0.036));
  if (dRing0 < res.x) res = vec2(dRing0, 2.0);

  // 3: Machined brass upper cap
  float dCap = sdCappedCone(p - vec3(0.0, 1.32, 0.0), 0.14, CHAMBER_R * 0.87, 0.56) - 0.015;
  if (dCap < res.x) res = vec2(dCap, 2.0);

  // Upper brass trim ring
  float dRing1 = sdTorus(p - vec3(0.0, CHAMBER_Y1, 0.0), vec2(CHAMBER_R * 0.86, 0.032));
  if (dRing1 < res.x) res = vec2(dRing1, 2.0);

  // 4: Glowing recessed base heating disc inside bottom of lamp
  float dLamp = sdCylinder(p - vec3(0.0, CHAMBER_Y0 + 0.015, 0.0), CHAMBER_R * 0.78, 0.02);
  if (dLamp < res.x) res = vec2(dLamp, 3.0);

  return res;
}

vec3 calcStudioNorm(vec3 p) {
  vec2 e = vec2(0.002, 0.0);
  return normalize(vec3(
    mapStudio(p + e.xyy).x - mapStudio(p - e.xyy).x,
    mapStudio(p + e.yxy).x - mapStudio(p - e.yxy).x,
    mapStudio(p + e.yyx).x - mapStudio(p - e.yyx).x
  ));
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);

  // Studio dark cyclorama backdrop
  float radV = length(ndc * vec2(uAspect * 0.55, 0.72));
  vec3 col = mix(vec3(0.075, 0.088, 0.125), vec3(0.022, 0.025, 0.038), clamp(radV, 0.0, 1.0));
  col += mix(vec3(0.02, 0.06, 0.08), vec3(0.09, 0.035, 0.015), uGlowMode) * exp(-radV * radV * 2.4);

  float t = 0.0;
  float mat = -1.0;
  for (int i = 0; i < 64; i++) {
    vec3 p = uCamPos + rd * t;
    vec2 h = mapStudio(p);
    if (h.x < 0.0015) { mat = h.y; break; }
    t += h.x;
    if (t > 24.0) break;
  }

  float hitT = 32.0;
  if (mat > 0.5) {
    hitT = t;
    vec3 p = uCamPos + rd * t;
    vec3 N = calcStudioNorm(p);
    vec3 V = -rd;
    vec3 L1 = normalize(vec3(-0.62, 0.74, 0.55));
    vec3 L2 = normalize(vec3(0.75, 0.35, -0.52));

    float ndl1 = max(0.0, dot(N, L1));
    float ndl2 = max(0.0, dot(N, L2));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float fres = pow(1.0 - max(0.0, dot(N, V)), 4.0);

    if (mat < 1.5) {
      // Dark anodized slate plinth with subtle radial brushed grooves & chamber bounce glow
      float r = length(p.xz);
      float ring = 0.5 + 0.5 * sin(r * 65.0);
      vec3 base = vec3(0.055, 0.062, 0.082) * (0.92 + 0.08 * ring);
      float spec = pow(max(0.0, dot(N, H1)), 36.0) * 0.45 + pow(max(0.0, dot(N, H2)), 24.0) * 0.22;
      vec3 env = sampleStudioEnv(reflect(-V, N));
      // Soft AO beneath lamp base
      float ao = smoothstep(0.85, 1.38, r);
      col = base * (0.28 + 0.72 * ndl1 + 0.25 * ndl2) * (0.35 + 0.65 * ao);
      col += env * (0.08 + 0.26 * fres) * (0.45 + 0.55 * ao) + vec3(0.85, 0.90, 1.0) * spec * ao;
      // Subtle glow pool on the plinth around the base
      vec3 poolCol = mix(vec3(0.12, 0.78, 0.82), vec3(1.15, 0.42, 0.12), uGlowMode);
      col += poolCol * exp(-(r - 1.05) * (r - 1.05) * 3.8) * 0.22 * smoothstep(0.75, 1.15, r);
    } else if (mat < 2.5) {
      // Machined brushed brass cap & base
      float groove = 0.94 + 0.06 * sin(p.y * 190.0);
      vec3 brass = vec3(0.68, 0.49, 0.25) * groove;
      vec3 env = sampleStudioEnv(reflect(-V, N));
      float spec1 = pow(max(0.0, dot(N, H1)), 54.0);
      float spec2 = pow(max(0.0, dot(N, H2)), 38.0);
      col = brass * (0.16 + 0.62 * ndl1 + 0.30 * ndl2);
      col += brass * env * (0.38 + 0.55 * fres) + vec3(1.2, 0.96, 0.68) * (spec1 * 0.85 + spec2 * 0.38);
    } else {
      // Recessed warm emitter disc inside lamp bottom
      float r = length(p.xz) / (CHAMBER_R * 0.78);
      vec3 eCol = mix(vec3(0.18, 0.88, 0.92), vec3(2.4, 0.86, 0.24), uGlowMode);
      col = eCol * (1.25 - 0.55 * r * r);
    }
  }

  outColor = vec4(col, 1.0);
  outDepth = vec4(packDepth16(hitT), mat / 4.0, 1.0);
}
`;

// ==================== PASS 2A: RASTERIZED ISOSURFACE MESH (ERA 3 & ERA 5) ====================
export const MC_VS = /* glsl */`#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aFlatNorm;
layout(location = 2) in vec3 aSmoothNorm;
layout(location = 3) in vec3 aBary;

uniform mat4 uView;
uniform mat4 uProj;

out vec3 vWPos;
out vec3 vFlatNorm;
out vec3 vSmoothNorm;
out vec3 vBary;
out float vCamDist;

void main() {
  vWPos = aPos;
  vFlatNorm = aFlatNorm;
  vSmoothNorm = aSmoothNorm;
  vBary = aBary;
  vec4 vp = uView * vec4(aPos, 1.0);
  vCamDist = length(vp.xyz);
  gl_Position = uProj * vp;
}
`;

export const MC_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vWPos;
in vec3 vFlatNorm;
in vec3 vSmoothNorm;
in vec3 vBary;
in float vCamDist;

uniform vec3  uCamPos;
uniform vec2  uRes;
uniform sampler2D uStudioDepth;
uniform int   uLeftMode;    // 0 = flat faceted polygon mesh, 1 = smooth analytic -∇F chrome
uniform int   uRightMode;
uniform float uSplitEnabled;
uniform float uSplitPos;
uniform float uWireframe;   // 1 = show wireframe / voxel lattice lines

layout(location = 0) out vec4 outColor;

${COMMON_GLSL}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float studioD = unpackDepth16(texture(uStudioDepth, uv).rg);
  if (vCamDist > studioD + 0.008) discard;

  int mode = (uSplitEnabled > 0.5 && uv.x < uSplitPos) ? uLeftMode : uRightMode;
  vec3 V = normalize(uCamPos - vWPos);
  vec3 L1 = normalize(vec3(-0.60, 0.72, 0.58));
  vec3 L2 = normalize(vec3(0.76, 0.25, -0.55));

  // Crisp anti-aliased barycentric wireframe
  vec3 fw = max(fwidth(vBary), vec3(1e-4));
  vec3 edge = smoothstep(vec3(0.0), fw * 1.35, vBary);
  float wire = 1.0 - min(edge.x, min(edge.y, edge.z));

  vec3 col;
  if (mode == 0) {
    // 1987 Marching Cubes: hard faceted flat triangle normals + clinical retro shading + optional voxel lattice!
    vec3 N = normalize(vFlatNorm);
    if (dot(N, V) < 0.0) N = -N;
    float ndl1 = max(0.0, dot(N, L1));
    float ndl2 = max(0.0, dot(N, L2));
    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(0.0, dot(N, H1)), 22.0);
    // Warm orange-coral retro SGI workstation material so facets pop sharply
    vec3 albedo = mix(vec3(0.84, 0.36, 0.20), vec3(0.95, 0.62, 0.28), smoothstep(-0.9, 1.0, vWPos.y));
    col = albedo * (0.24 + 0.76 * ndl1 + 0.22 * ndl2) + vec3(1.0, 0.88, 0.76) * spec * 0.34;

    // Subtle default facet edge highlight; bold teal voxel-cell + triangle grid when uWireframe is ON
    col = mix(col, vec3(0.10, 0.12, 0.16), wire * (0.22 + 0.68 * uWireframe));
    if (uWireframe > 0.5) {
      // Highlight 3D Marching Cubes lattice planes (NX=22, NY=28, NZ=22 -> cell size ~0.095)
      vec3 g = abs(fract((vWPos - vec3(-1.04, -1.14, -1.04)) / vec3(0.09905, 0.08963, 0.09905) + 0.5) - 0.5);
      float cellLine = 1.0 - smoothstep(0.0, 0.075, min(g.x, min(g.y, g.z)));
      col = mix(col, vec3(0.18, 0.96, 0.88), cellLine * 0.72);
    }
  } else {
    // Analytic Field Gradients (-∇F / ||∇F||) on the EXACT same coarse polygon mesh -> silky liquid chrome!
    vec3 N = normalize(vSmoothNorm);
    if (dot(N, V) < 0.0) N = -N;
    vec3 R = reflect(-V, N);
    vec3 env = sampleStudioEnv(R);
    float fres = 0.22 + 0.78 * pow(1.0 - max(0.0, dot(N, V)), 4.2);
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float spec = pow(max(0.0, dot(N, H1)), 96.0) * 1.45 + pow(max(0.0, dot(N, H2)), 64.0) * 0.75;
    // Warm liquid-silver / mercury tint with subtle bottom lamp reflection
    float botGlow = smoothstep(0.25, -1.05, vWPos.y) * max(0.0, -N.y * 0.5 + 0.5);
    col = env * mix(vec3(0.76, 0.80, 0.88), vec3(1.04, 1.06, 1.12), fres);
    col += vec3(1.0, 0.97, 0.94) * spec + vec3(0.95, 0.48, 0.18) * botGlow * 0.42;

    if (uWireframe > 0.5) {
      // Reveals the exact coarse underlying triangles hidden by the smooth analytic normals!
      col = mix(col, vec3(0.08, 0.95, 0.82), wire * 0.72);
    }
  }

  outColor = vec4(col, 1.0);
}
`;

// ==================== PASS 2B: 2D GOOEY SEPARATE SHAPES (ERA 7, BEBBER 2015) ====================
export const GOOEY_SHAPES_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv;

uniform vec4  uBlobs[10];
uniform mat4  uViewProj;
uniform float uAspect;

out vec4 fragColor;

void main() {
  float alpha = 0.0;
  vec3 tint = vec3(0.0);
  float wSum = 0.0;

  for (int i = 0; i < 10; i++) {
    vec4 clip = uViewProj * vec4(uBlobs[i].xyz, 1.0);
    if (clip.w <= 0.1) continue;
    vec2 center = (clip.xy / clip.w) * 0.5 + 0.5;
    // Screen-space projected radius proportional to 3D blob size / perspective depth (~0.68r match)
    float rad = (uBlobs[i].w * 0.86) / max(clip.w, 0.4);
    vec2 diff = (vUv - center) * vec2(uAspect, 1.0);
    float d = length(diff);
    // Crisp independent circular disc (ZERO metaball field math — pure 2D shape!)
    float a = 1.0 - smoothstep(rad - 0.005, rad + 0.005, d);
    if (a > 0.001) {
      // Analogous neon cyan -> electric violet -> hot magenta palette so blur blends vibrantly without graying!
      float t = float(i) / 9.0;
      vec3 bCol = mix(vec3(0.06, 0.90, 0.84), vec3(0.54, 0.36, 1.00), smoothstep(0.0, 0.55, t));
      bCol = mix(bCol, vec3(1.00, 0.24, 0.62), smoothstep(0.45, 1.0, t));
      tint += bCol * a;
      wSum += a;
      alpha = max(alpha, a);
    }
  }
  vec3 col = wSum > 1e-4 ? tint / wSum : vec3(0.0);
  fragColor = vec4(col * alpha, alpha);
}
`;

// ==================== PASS 2C: UNIFIED 8-ERA METABALLS + GLASS COMPOSITE ====================
export const METABALL_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uStudioColor;
uniform sampler2D uStudioDepth;
uniform sampler2D uMeshColor;
uniform sampler2D uDemoTex;
uniform sampler2D uGooeyTex;

uniform vec4  uBlobs[10];     // xyz = pos, w = radius
uniform vec4  uBlobVels[10];  // xyz = velocity, w = temp
uniform vec3  uCamPos;
uniform vec3  uCamFwd;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uTime;

uniform int   uLeftStage;
uniform int   uRightStage;
uniform float uSplitEnabled;
uniform float uSplitPos;
uniform int   uSplitMode;     // Special intra-era split comparison flag
uniform float uActionFlag;    // Per-era contextual toggle (0 or 1)

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outBloom;

${COMMON_GLSL}

// ---- Era 1 (1982): Jim Blinn exact Gaussian sum exp(-a * r^2) (no sqrt!) ----
float fieldBlinn(vec3 p) {
  float sum = 0.0;
  for (int i = 0; i < BLOB_COUNT; i++) {
    vec3 d = p - uBlobs[i].xyz;
    float r = uBlobs[i].w;
    // Blinn 1982 TOG: b * exp(-a * r^2) matched to d_surface ≈ 0.68r at T = 0.58
    float a = 1.18 / max(r * r, 0.01);
    sum += exp(-a * dot(d, d));
  }
  return sum;
}

vec3 gradBlinn(vec3 p) {
  vec3 g = vec3(0.0);
  for (int i = 0; i < BLOB_COUNT; i++) {
    vec3 d = p - uBlobs[i].xyz;
    float r = uBlobs[i].w;
    float a = 1.18 / max(r * r, 0.01);
    float e = exp(-a * dot(d, d));
    g += -2.0 * a * e * d;
  }
  float l = length(g);
  return l > 1e-5 ? (-g / l) : vec3(0.0, 1.0, 0.0);
}

// ---- Era 2 (1985-86): Wyvill & McPheeters (1986) compact cubic polynomial (1 - r^2/R^2)^3, 0 outside R ----
float fieldWyvill(vec3 p) {
  float sum = 0.0;
  for (int i = 0; i < BLOB_COUNT; i++) {
    vec3 d = p - uBlobs[i].xyz;
    float R = uBlobs[i].w * 1.56;
    float d2 = dot(d, d);
    float R2 = R * R;
    if (d2 < R2) {
      float u = 1.0 - d2 / R2;
      sum += u * u * u;
    }
  }
  return sum;
}

vec3 gradWyvill(vec3 p) {
  vec3 g = vec3(0.0);
  for (int i = 0; i < BLOB_COUNT; i++) {
    vec3 d = p - uBlobs[i].xyz;
    float R = uBlobs[i].w * 1.56;
    float d2 = dot(d, d);
    float R2 = R * R;
    if (d2 < R2) {
      float u = 1.0 - d2 / R2;
      g += (-6.0 * u * u / R2) * d;
    }
  }
  float l = length(g);
  return l > 1e-5 ? (-g / l) : vec3(0.0, 1.0, 0.0);
}

// ---- Era 8 (2026): Velocity-stretched convective lava field + temperature weighted color ----
vec2 fieldLava(vec3 p) {
  float sum = 0.0;
  float tempSum = 0.0;
  for (int i = 0; i < BLOB_COUNT; i++) {
    vec3 d = p - uBlobs[i].xyz;
    vec3 vel = uBlobVels[i].xyz;
    float spd = length(vel);
    if (spd > 0.04) {
      vec3 vDir = vel / spd;
      float along = dot(d, vDir);
      d -= vDir * along * clamp(spd * 0.24, 0.0, 0.26);
    }
    float R = uBlobs[i].w * 1.58;
    float d2 = dot(d, d);
    float R2 = R * R;
    if (d2 < R2) {
      float u = 1.0 - d2 / R2;
      float w = u * u * u;
      sum += w;
      tempSum += w * uBlobVels[i].w;
    }
  }
  return vec2(sum, sum > 1e-4 ? tempSum / sum : 0.5);
}

vec3 gradLava(vec3 p) {
  vec2 e = vec2(0.004, 0.0);
  vec3 g = vec3(
    fieldLava(p + e.xyy).x - fieldLava(p - e.xyy).x,
    fieldLava(p + e.yxy).x - fieldLava(p - e.yxy).x,
    fieldLava(p + e.yyx).x - fieldLava(p - e.yyx).x
  );
  float l = length(g);
  return l > 1e-5 ? (-g / l) : vec3(0.0, 1.0, 0.0);
}

// ---- Era 6 (2013): Inigo Quilez SDF + Smooth Min (arbitrary non-sphere primitives + CSG!) ----
vec2 mapSdfQuilez(vec3 p, bool smoothBlend, bool csgCarve) {
  float k = smoothBlend ? 0.26 : 0.0001;

  // 1. Crisp rotating chamfered cube (upper-left) so non-spherical geometry is unmistakable!
  vec3 pb = p - vec3(-0.18, 0.44 + 0.08 * sin(uTime * 0.9), 0.04);
  pb.xz = rot2(uTime * 0.55) * pb.xz;
  pb.xy = rot2(0.45 + uTime * 0.35) * pb.xy;
  float dBox = sdRoundBox(pb, vec3(0.24, 0.24, 0.24), 0.035);

  // 2. Open tilted turquoise torus ring (center-lower) with clear visible center opening!
  vec3 pt = p - vec3(0.06, -0.24 + 0.14 * cos(uTime * 0.72), 0.0);
  pt.yz = rot2(1.05 + 0.25 * sin(uTime * 0.45)) * pt.yz;
  pt.xz = rot2(uTime * 0.38) * pt.xz;
  float dTor = sdTorus(pt, vec2(0.46, 0.105));

  // 3. Diagonal floating capsule threading past the ring
  vec3 pc = p - vec3(0.28 * sin(uTime * 0.85), 0.12, 0.28 * cos(uTime * 0.85));
  pc.xy = rot2(0.70 * sin(uTime * 0.6)) * pc.xy;
  float dCap = sdCapsule(pc, vec3(-0.22, -0.14, 0.0), vec3(0.22, 0.14, 0.0), 0.095);

  // 4. Interactive orbiting sphere tracking Blob #0 (follows mouse drag!)
  float dOrb = length(p - uBlobs[0].xyz) - (uBlobs[0].w * 0.78);

  float d = dBox;
  float matBlend = 0.0;
  float dNext;

  dNext = smin(d, dTor, k);
  matBlend = mix(matBlend, 1.0, smoothstep(0.14, -0.14, dTor - d));
  d = dNext;

  dNext = smin(d, dCap, k);
  matBlend = mix(matBlend, 2.0, smoothstep(0.14, -0.14, dCap - d));
  d = dNext;

  d = smin(d, dOrb, k);

  if (csgCarve) {
    // Dreams-style smooth CSG subtraction carving a clean hollow tunnel through the fused shapes!
    vec3 cPos = vec3(0.22 * cos(uTime * 1.15), 0.16 + 0.26 * sin(uTime * 0.8), 0.22 * sin(uTime * 1.15));
    float dCut = length(p - cPos) - 0.30;
    d = smax(d, -dCut, smoothBlend ? 0.14 : 0.001);
  }

  return vec2(d, matBlend);
}

vec3 normSdfQuilez(vec3 p, bool smoothBlend, bool csgCarve) {
  vec2 e = vec2(0.0025, 0.0);
  return normalize(vec3(
    mapSdfQuilez(p + e.xyy, smoothBlend, csgCarve).x - mapSdfQuilez(p - e.xyy, smoothBlend, csgCarve).x,
    mapSdfQuilez(p + e.yxy, smoothBlend, csgCarve).x - mapSdfQuilez(p - e.yxy, smoothBlend, csgCarve).x,
    mapSdfQuilez(p + e.yyx, smoothBlend, csgCarve).x - mapSdfQuilez(p - e.yyx, smoothBlend, csgCarve).x
  ));
}

// Ray-sphere bounding test for fast chamber intersection
vec2 intersectBox(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 inv = 1.0 / (rd + vec3(1e-6));
  vec3 t0 = (bMin - ro) * inv;
  vec3 t1 = (bMax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z);
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  return vec2(max(tn, 0.0), tf);
}

// Raycast implicit scalar field (Blinn 1982 or Wyvill 1985 or Lava 2026) with bisection polish
bool raycastField(vec3 ro, vec3 rd, float tStart, float tEnd, float thresh, int kind, out float hitT) {
  int steps = 56;
  float dt = (tEnd - tStart) / float(steps);
  float prevT = tStart;
  float prevF = 0.0;
  for (int i = 0; i <= 56; i++) {
    float t = tStart + float(i) * dt;
    vec3 p = ro + rd * t;
    float f = (kind == 0) ? fieldBlinn(p) : ((kind == 1) ? fieldWyvill(p) : fieldLava(p).x);
    if (f >= thresh) {
      // 5-step binary refinement for sub-millimeter silhouette precision!
      float lo = prevT, hi = t;
      for (int b = 0; b < 5; b++) {
        float mid = 0.5 * (lo + hi);
        vec3 mp = ro + rd * mid;
        float mf = (kind == 0) ? fieldBlinn(mp) : ((kind == 1) ? fieldWyvill(mp) : fieldLava(mp).x);
        if (mf >= thresh) hi = mid; else lo = mid;
      }
      hitT = 0.5 * (lo + hi);
      return true;
    }
    prevT = t;
    prevF = f;
  }
  return false;
}

// Render translucent borosilicate glass chamber shell over the interior (subtle, crisp, realistic)
void applyGlassChamber(vec3 ro, vec3 rd, float maxT, inout vec3 col, inout vec3 bloom, float glowMode) {
  // Raymarch outer glass cone surface
  float t = 0.0;
  bool hit = false;
  for (int i = 0; i < 40; i++) {
    vec3 p = ro + rd * t;
    float d = sdGlassVolume(p);
    if (d < 0.002) { hit = true; break; }
    t += max(d, 0.015);
    if (t > maxT || t > 14.0) break;
  }
  if (!hit || t >= maxT) return;

  vec3 p = ro + rd * t;
  if (p.y < CHAMBER_Y0 + 0.025 || p.y > CHAMBER_Y1 - 0.025) return;
  vec2 e = vec2(0.002, 0.0);
  vec3 N = normalize(vec3(
    sdGlassVolume(p + e.xyy) - sdGlassVolume(p - e.xyy),
    sdGlassVolume(p + e.yxy) - sdGlassVolume(p - e.yxy),
    sdGlassVolume(p + e.yyx) - sdGlassVolume(p - e.yyx)
  ));
  vec3 V = -rd;
  float ndv = max(0.0, dot(N, V));
  float fres = pow(1.0 - ndv, 3.6);
  vec3 env = sampleStudioEnv(reflect(-V, N));
  vec3 L1 = normalize(vec3(-0.62, 0.74, 0.55));
  vec3 L2 = normalize(vec3(0.78, 0.25, -0.52));
  float spec1 = pow(max(0.0, dot(N, normalize(L1 + V))), 120.0);
  float spec2 = pow(max(0.0, dot(N, normalize(L2 + V))), 90.0);

  // Subtle vertical specular glass highlights + clean Fresnel rim
  vec3 glassTint = mix(vec3(0.75, 0.92, 1.0), vec3(1.0, 0.94, 0.88), glowMode);
  col = mix(col, col * vec3(0.95, 0.98, 1.0) + env * glassTint * 0.52, fres * 0.68);
  vec3 sp = vec3(1.0, 0.98, 0.96) * (spec1 * 0.95 + spec2 * 0.45);
  col += sp;
  bloom += sp * 0.45;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);

  vec3 studioCol = texture(uStudioColor, vUv).rgb;
  float studioD = unpackDepth16(texture(uStudioDepth, vUv).rg);

  bool isLeft = (uSplitEnabled > 0.5 && vUv.x < uSplitPos);
  int stage = isLeft ? uLeftStage : uRightStage;

  vec3 col = studioCol;
  vec3 bloom = vec3(0.0);
  vec2 boxT = intersectBox(uCamPos, rd, vec3(-1.05, CHAMBER_Y0 - 0.02, -1.05), vec3(1.05, CHAMBER_Y1 + 0.02, 1.05));
  float tMin = boxT.x;
  float tMax = min(boxT.y, studioD);

  vec3 L1 = normalize(vec3(-0.60, 0.72, 0.58));
  vec3 L2 = normalize(vec3(0.76, 0.25, -0.55));
  vec3 V = -rd;

  // ==================== ERA 1 (1982): JIM BLINN BLOBBY OBJECTS ====================
  if (stage == 0) {
    bool showHeatmap = (uSplitEnabled > 0.5 && uSplitMode == 1 && isLeft);
    if (showHeatmap && tMax > tMin) {
      // Split LEFT: raw continuous un-thresholded scalar Gaussian field slice through chamber center plane!
      float denom = dot(rd, uCamFwd);
      float tPlane = dot(vec3(0.0, 0.07, 0.0) - uCamPos, uCamFwd) / (abs(denom) > 1e-4 ? denom : 1.0);
      if (tPlane > tMin && tPlane < tMax) {
        vec3 p = uCamPos + rd * tPlane;
        float yN = clamp((p.y - CHAMBER_Y0) / (CHAMBER_Y1 - CHAMBER_Y0), 0.0, 1.0);
        float rWall = CHAMBER_R * (0.95 - 0.14 * max(0.0, yN - 0.35));
        if (length(p.xz) < rWall && p.y > CHAMBER_Y0 + 0.10 && p.y < CHAMBER_Y1 - 0.04) {
          float f = fieldBlinn(p);
          // Scientific viridis/thermal density heatmap + crisp T=0.58 iso-contour line
          vec3 hm = mix(vec3(0.04, 0.06, 0.16), vec3(0.05, 0.55, 0.62), smoothstep(0.05, 0.45, f));
          hm = mix(hm, vec3(0.98, 0.72, 0.20), smoothstep(0.45, 0.95, f));
          hm = mix(hm, vec3(1.0, 0.97, 0.88), smoothstep(0.95, 1.65, f));
          float isoLine = exp(-abs(f - 0.58) * 48.0);
          col = mix(col, hm, 0.88) + vec3(1.0, 1.0, 0.95) * isoLine * 0.85;
          bloom += vec3(1.0, 0.85, 0.55) * isoLine * 0.35;
        }
      }
    } else if (tMax > tMin) {
      float hitT;
      if (raycastField(uCamPos, rd, tMin, tMax, 0.58, 0, hitT)) {
        vec3 p = uCamPos + rd * hitT;
        vec3 N = gradBlinn(p);
        float ndl1 = max(0.0, dot(N, L1));
        float ndl2 = max(0.0, dot(N, L2));
        float spec = pow(max(0.0, dot(N, normalize(L1 + V))), 32.0);
        float rim = pow(1.0 - max(0.0, dot(N, V)), 2.8);
        // 1982 JPL molecular electron-density palette (scientific cyan-jade + amber highlight)
        vec3 mol = mix(vec3(0.10, 0.48, 0.58), vec3(0.28, 0.86, 0.78), ndl1);
        col = mol * (0.24 + 0.78 * ndl1 + 0.25 * ndl2) + vec3(0.95, 0.98, 1.0) * spec * 0.55 + vec3(0.32, 0.95, 0.88) * rim * 0.38;
        if (uActionFlag > 0.5) {
          // Optional molecular density elevation iso-contours
          float slice = smoothstep(0.86, 0.96, abs(sin(p.y * 28.0)));
          col = mix(col, vec3(1.0, 0.86, 0.42), slice * 0.65);
        }
      }
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, 0.0);
  }

  // ==================== ERA 2 (1985-86): NISHIMURA / WYVILL FINITE-RADIUS ====================
  else if (stage == 1) {
    bool showShells = (uActionFlag > 0.5) || (uSplitEnabled > 0.5 && uSplitMode == 2 && isLeft);
    float hitT = tMax;
    bool hit = false;
    if (tMax > tMin) {
      hit = raycastField(uCamPos, rd, tMin, tMax, 0.54, 1, hitT);
      if (hit) {
        vec3 p = uCamPos + rd * hitT;
        vec3 N = gradWyvill(p);
        float ndl1 = max(0.0, dot(N, L1));
        float ndl2 = max(0.0, dot(N, L2));
        float spec = pow(max(0.0, dot(N, normalize(L1 + V))), 44.0);
        float rim = pow(1.0 - max(0.0, dot(N, V)), 3.0);
        // Pearlescent retro shaded soft-object material
        vec3 pearl = mix(vec3(0.24, 0.34, 0.78), vec3(0.92, 0.46, 0.32), smoothstep(-0.7, 0.9, N.y + 0.25 * sin(p.x * 3.0)));
        col = pearl * (0.22 + 0.82 * ndl1 + 0.30 * ndl2) + vec3(1.0, 0.95, 0.88) * spec * 0.68 + vec3(0.45, 0.82, 1.0) * rim * 0.35;
      }
    }
    // Render crisp translucent finite-radius Influence Shells (r = R_i) proving compact support!
    if (showShells) {
      float shellAcc = 0.0;
      for (int i = 0; i < BLOB_COUNT; i++) {
        vec3 oc = uCamPos - uBlobs[i].xyz;
        float R = uBlobs[i].w * 1.56;
        float b = dot(oc, rd);
        float c = dot(oc, oc) - R * R;
        float h = b * b - c;
        if (h > 0.0) {
          float tS = -b - sqrt(h);
          if (tS > 0.0 && tS < studioD) {
            vec3 sp = uCamPos + rd * tS;
            vec3 sn = normalize(sp - uBlobs[i].xyz);
            float rimS = pow(1.0 - abs(dot(sn, rd)), 3.4);
            float lat = smoothstep(0.94, 0.99, abs(sin(sn.y * 12.0)));
            shellAcc += (rimS * 0.52 + lat * 0.14) * (tS < hitT ? 1.0 : 0.32);
          }
        }
      }
      vec3 sCol = vec3(0.18, 0.94, 0.88) * min(shellAcc, 1.35);
      col += sCol * 0.58;
      bloom += sCol * 0.22;
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, 0.0);
  }

  // ==================== STAGE 3 (1987) & STAGE 5 (-∇F): RASTERIZED ISOSURFACE MESH ====================
  else if (stage == 2 || stage == 4) {
    vec4 mCol = texture(uMeshColor, vUv);
    if (mCol.a > 0.5) {
      col = mCol.rgb;
      if (stage == 4) {
        // Subtle specular bloom on liquid chrome peaks
        bloom += max(col - vec3(1.05), vec3(0.0)) * 0.45;
      }
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, 0.0);
  }

  // ==================== ERA 4 (1995-97): DEMOSCENE 2D LUT REALTIME BLOBS ====================
  else if (stage == 3) {
    // Intersect camera-aligned vertical projection plane centered in the glass chamber
    float denom = dot(rd, uCamFwd);
    float tPlane = dot(vec3(0.0, 0.06, 0.0) - uCamPos, uCamFwd) / (abs(denom) > 1e-4 ? denom : 1.0);
    if (tPlane > 0.0 && tPlane < studioD) {
      vec3 p = uCamPos + rd * tPlane;
      float u = dot(p, uCamRight) / 1.15 * 0.5 + 0.5;
      float v = (dot(p - vec3(0.0, 0.06, 0.0), uCamUp) / 1.32) * 0.5 + 0.5;
      float yN = clamp((p.y - CHAMBER_Y0) / (CHAMBER_Y1 - CHAMBER_Y0), 0.0, 1.0);
      float rWall = CHAMBER_R * (0.96 - 0.14 * max(0.0, yN - 0.35));
      if (u > 0.0 && u < 1.0 && v > 0.0 && v < 1.0 && length(p.xz) < rWall && p.y > CHAMBER_Y0 + 0.10 && p.y < CHAMBER_Y1 - 0.04) {
        vec4 dSample = texture(uDemoTex, vec2(u, v));
        float f = dSample.r;
        bool rawTable = (uSplitEnabled > 0.5 && uSplitMode == 4 && isLeft);
        if (rawTable) {
          // Split LEFT: raw 1995 CPU 2D lookup-table grayscale buffer before thresholding!
          vec3 gray = vec3(f);
          float thr = smoothstep(0.015, 0.0, abs(f - 0.40));
          col = mix(col, gray, 0.90) + vec3(0.10, 0.95, 0.80) * thr;
        } else if (f > 0.40) {
          // Fake 2D normal from LUT central-difference gradient -> classic 90s demoscene chrome env-map or plasma palette!
          vec2 g = (dSample.gb * 2.0 - 1.0) * 1.85;
          vec3 n2 = normalize(vec3(-g.x, -g.y, 0.65));
          if (uActionFlag > 0.5) {
            // Classic 256-color demoscene plasma palette bands (quantized steps)
            float idx = floor(clamp((f - 0.40) * 28.0, 0.0, 15.0)) / 15.0;
            vec3 pal = 0.55 + 0.45 * cos(6.2831 * (idx * 0.85 + vec3(0.00, 0.33, 0.67) + uTime * 0.12));
            col = pal * (0.72 + 0.35 * max(0.0, n2.z));
          } else {
            // Classic PC 64k intro metallic chrome environment map (Stuff '95 / gene '97 aesthetic)
            vec2 envUv = n2.xy * 0.5 + 0.5;
            float stripe = 0.5 + 0.5 * sin(envUv.y * 18.0 + sin(envUv.x * 9.0) * 1.8);
            vec3 chrome = mix(vec3(0.10, 0.16, 0.30), vec3(0.95, 0.86, 0.68), smoothstep(0.15, 0.88, stripe));
            chrome = mix(chrome, vec3(0.28, 0.92, 0.98), pow(max(0.0, envUv.x), 3.0) * 0.45);
            float hi = pow(max(0.0, dot(n2, normalize(vec3(-0.45, 0.55, 0.70)))), 18.0);
            // Authentic subtle 15-bit retro quantization
            col = floor((chrome + vec3(1.0) * hi * 0.75) * 24.0) / 24.0;
            bloom += max(col - vec3(0.88), vec3(0.0)) * 0.32;
          }
        }
      }
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, 0.0);
  }

  // ==================== ERA 6 (2013): INIGO QUILEZ SDF + SMOOTH MIN (DREAMS / CSG) ====================
  else if (stage == 5) {
    bool smoothBlend = !(uSplitEnabled > 0.5 && uSplitMode == 6 && isLeft);
    bool csgCarve = (uActionFlag > 0.5);
    if (tMax > tMin) {
      float t = tMin;
      float hitMat = -1.0;
      for (int i = 0; i < 72; i++) {
        vec3 p = uCamPos + rd * t;
        vec2 h = mapSdfQuilez(p, smoothBlend, csgCarve);
        if (h.x < 0.0015) { hitMat = h.y; break; }
        t += max(h.x, 0.008);
        if (t > tMax) break;
      }
      if (hitMat >= 0.0) {
        vec3 p = uCamPos + rd * t;
        vec3 N = normSdfQuilez(p, smoothBlend, csgCarve);
        float ndl1 = max(0.0, dot(N, L1));
        float ndl2 = max(0.0, dot(N, L2));
        float spec = pow(max(0.0, dot(N, normalize(L1 + V))), 64.0);
        float fres = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        // Sculpted Dreams-style clay/ceramic colors smoothly blending across the smin joint!
        vec3 cBox = vec3(0.95, 0.44, 0.24);
        vec3 cTor = vec3(0.18, 0.82, 0.76);
        vec3 cCap = vec3(0.96, 0.78, 0.24);
        vec3 albedo = mix(cBox, cTor, clamp(hitMat, 0.0, 1.0));
        albedo = mix(albedo, cCap, clamp(hitMat - 1.0, 0.0, 1.0));
        vec3 env = sampleStudioEnv(reflect(-V, N));
        col = albedo * (0.22 + 0.78 * ndl1 + 0.28 * ndl2) + env * fres * 0.45 + vec3(1.0, 0.96, 0.90) * spec * 0.75;
        bloom += max(col - vec3(1.0), vec3(0.0)) * 0.35;
      }
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, 0.0);
  }

  // ==================== ERA 7 (2015): LUCAS BEBBER 2D GOOEY (BLUR + ALPHA THRESHOLD) ====================
  else if (stage == 6) {
    // Only composite 2D Gooey inside the glass vessel silhouette so it stays framed behind the borosilicate glass!
    if (tMax > tMin) {
      vec4 gSample = texture(uGooeyTex, vUv);
      bool rawBlur = (uSplitEnabled > 0.5 && uSplitMode == 7 && isLeft);
      if (rawBlur) {
        // Split LEFT: raw Gaussian-blurred 2D circles BEFORE alpha contrast thresholding!
        col = mix(col, gSample.rgb / max(gSample.a, 0.001), clamp(gSample.a, 0.0, 1.0));
      } else {
        // Split RIGHT: feColorMatrix-style sharp alpha threshold snaps blurry halos into liquid bridges!
        float a = smoothstep(0.38, 0.48, gSample.a);
        if (a > 0.002) {
          vec3 baseCol = gSample.rgb / max(gSample.a, 0.001);
          // Crisp 2D liquid specular bevel from screen-space alpha derivative
          vec2 ga = vec2(dFdx(gSample.a), dFdy(gSample.a));
          float rim = smoothstep(0.48, 0.78, gSample.a);
          float hi = clamp(dot(normalize(ga + vec2(1e-4)), normalize(vec2(-0.6, 0.8))), 0.0, 1.0);
          vec3 goo = baseCol * (0.85 + 0.30 * rim) + vec3(1.0) * hi * (1.0 - rim) * 0.45;
          col = mix(col, goo, a);
          bloom += goo * a * 0.14;
        }
      }
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, 0.0);
  }

  // ==================== ERA 8 (2026): GPU REFRACTIVE LAVA & LIQUID MERCURY ====================
  else if (stage == 7) {
    bool mercuryMode = (uActionFlag > 0.5);
    if (tMax > tMin) {
      float hitT;
      if (raycastField(uCamPos, rd, tMin, tMax, 0.54, 2, hitT)) {
        vec3 p = uCamPos + rd * hitT;
        vec3 N = gradLava(p);
        float temp = fieldLava(p).y;
        float ndv = max(0.0, dot(N, V));
        float fres = pow(1.0 - ndv, 4.0);
        vec3 R = reflect(-V, N);
        vec3 env = sampleStudioEnv(R);
        float spec1 = pow(max(0.0, dot(N, normalize(L1 + V))), 110.0);
        float spec2 = pow(max(0.0, dot(N, normalize(L2 + V))), 72.0);

        if (mercuryMode) {
          // Ultra-clean Liquid Mercury (high-IOR metallic Fresnel + iridescent oil-film rim)
          vec3 irid = 0.5 + 0.5 * cos(6.2831 * (fres * 0.75 + vec3(0.0, 0.33, 0.67)));
          col = env * mix(vec3(0.84, 0.88, 0.94), vec3(1.12, 1.08, 1.04) * (0.85 + 0.25 * irid), fres);
          col += vec3(1.0, 0.98, 0.95) * (spec1 * 1.6 + spec2 * 0.8);
          float botGlow = smoothstep(0.35, -1.05, p.y) * max(0.0, -N.y * 0.5 + 0.5);
          col += vec3(0.30, 0.95, 0.92) * botGlow * 0.38;
          bloom += max(col - vec3(1.05), vec3(0.0)) * 0.55;
        } else {
          // Translucent Glowing Molten Lava: Beer-Lambert thickness absorption + hot incandescent core!
          float thickness = clamp((fieldLava(p - N * 0.16).x - 0.35) * 1.4, 0.0, 1.6);
          vec3 absorb = exp(-vec3(0.45, 1.75, 3.60) * thickness);
          // Warm internal blackbody radiance stronger near lamp heater base & thick cores
          float heat = clamp(temp * 0.65 + smoothstep(0.85, -1.0, p.y) * 0.55, 0.0, 1.0);
          vec3 coreGlow = mix(vec3(1.15, 0.22, 0.06), vec3(2.85, 1.25, 0.28), heat);
          vec3 waxDiff = mix(vec3(0.75, 0.10, 0.08), vec3(1.35, 0.42, 0.10), max(0.0, dot(N, L1)));
          // Subsurface backlit glow through thin stretching lava necks!
          float thinNeck = pow(1.0 - clamp(thickness * 0.75, 0.0, 1.0), 2.0);
          col = waxDiff * 0.45 + coreGlow * (0.52 * absorb + 0.65 * thinNeck);
          col += env * (0.14 + 0.75 * fres) + vec3(1.0, 0.92, 0.80) * (spec1 * 1.25 + spec2 * 0.55);
          bloom += coreGlow * (0.42 * absorb + 0.48 * thinNeck) + vec3(1.0, 0.75, 0.45) * spec1 * 0.45;
        }
      }
    }
    applyGlassChamber(uCamPos, rd, studioD, col, bloom, mercuryMode ? 0.0 : 1.0);
  }

  outColor = vec4(col, 1.0);
  outBloom = vec4(max(bloom, vec3(0.0)), 1.0);
}
`;

// ==================== PASS 3: SEPARABLE GAUSSIAN BLUR (GOOEY + HDR BLOOM) ====================
export const BLUR_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 fragColor;

void main() {
  // 9-tap wide Gaussian kernel
  const float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 acc = texture(uTex, vUv) * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i);
    acc += texture(uTex, clamp(vUv + off, vec2(0.001), vec2(0.999))) * w[i];
    acc += texture(uTex, clamp(vUv - off, vec2(0.001), vec2(0.999))) * w[i];
  }
  fragColor = acc;
}
`;

// ==================== PASS 4: ACES FILMIC COMPOSITE ====================
export const FINAL_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uHdr;
uniform sampler2D uBloom;
out vec4 fragColor;

vec3 acesTone(vec3 x) {
  if (any(isnan(x)) || any(isinf(x))) x = vec3(0.0);
  x = max(x, vec3(0.0));
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 c = texture(uHdr, vUv).rgb;
  vec3 b = texture(uBloom, vUv).rgb;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  if (any(isnan(b)) || any(isinf(b))) b = vec3(0.0);
  c = max(c, vec3(0.0)) + max(b, vec3(0.0)) * 0.72;
  vec3 mapped = acesTone(c);
  // Subtle studio vignette
  vec2 vc = (vUv - 0.5) * vec2(1.05, 0.95);
  mapped *= 1.0 - dot(vc, vc) * 0.18;
  fragColor = vec4(pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;
