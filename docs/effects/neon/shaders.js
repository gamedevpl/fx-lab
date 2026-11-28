// Evolution of Neon Lights (2002 -> 2026) — WebGL2 Shaders
// 5 steps in one rain-slicked Vice City night alley:
//   0: Point Light + Glow Sprite (~2002) — round puddle blob, billboard bleeds through walls
//   1: HDR Bloom (~2005-2008)            — RGBA16F bright-pass separable blur, still a round point blob
//   2: Area Light (LTC, ~2016)           — Heitz 2016 Linearly Transformed Cosines stretched bar reflection
//   3: Textured Area Light (GTA VI*)     — mip-filtered sign texture colors wall & puddle per letter + flicker
//   4: Shadowed Volumetrics (GTA VI*)    — froxel-sliced shadowed volumetric fog + textured LTC light shafts

export const NEON_SCENE_FS = /* glsl */`#version 300 es
precision highp float;

in vec2 vUv;
out vec4 oHdr;

uniform vec3 uCamPos, uCamRight, uCamUp, uCamFwd;
uniform float uTanHalfFov, uAspect, uTime;
uniform float uSplitX;
uniform int uStageLeft, uStageRight;

// Interactive parameters
uniform float uSpriteSize;    // Step 0: glow sprite radius
uniform float uLightRange;    // Step 0-1: point light range
uniform float uRoughness;     // Step 2-4: asphalt puddle roughness bias (0 = mirror puddle, 1 = dry)
uniform float uSignWidth;     // Step 2-4: horizontal sign half-width scale (0.55..1.35)
uniform float uFogDensity;    // Step 4: volumetric fog density
uniform float uFroxelRes;     // Step 4: froxel depth slice count (8..48)
uniform float uSignPower;     // 0.0 = off, 1.0 = on
uniform float uFlickerMask;   // 0.0 = letter 'E' dark, 1.0 = lit

uniform sampler2D uSignTex;   // Dynamic RGBA8 mipmapped texture of the "VICE" neon sign

const float PI = 3.14159265359;

// Fast 2D hash & value noise for wet asphalt micro-puddles and stucco walls
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = m * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float ign(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
}

// SDF primitives
float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

// Sign plane geometry: centered at (0, 2.05, -2.55), facing +Z toward the alley & puddle
const vec3 SIGN_CENTER = vec3(0.0, 2.08, -2.52);
const float SIGN_HALF_H = 0.46;

float signHalfW() {
  return 1.55 * uSignWidth;
}

// Alley geometry SDF: returns vec2(dist, matId)
// matId: 0=asphalt, 1=stucco wall, 2=sign backing frame, 3=metal pipes/cables/awning, 4=curb
vec2 mapScene(vec3 p) {
  // Wet asphalt ground
  float d = p.y;
  float mat = 0.0;

  // Raised sidewalk curbs on left and right
  float curbL = sdBox(p - vec3(-2.45, 0.08, -0.5), vec3(0.45, 0.08, 6.5));
  float curbR = sdBox(p - vec3( 2.45, 0.08, -0.5), vec3(0.45, 0.08, 6.5));
  float dCurb = min(curbL, curbR);
  if (dCurb < d) { d = dCurb; mat = 4.0; }

  // Narrow Art-Deco alley walls
  float wallL = sdBox(p - vec3(-3.15, 3.2, -0.5), vec3(0.35, 3.4, 6.5));
  float wallR = sdBox(p - vec3( 3.15, 3.2, -0.5), vec3(0.35, 3.4, 6.5));
  // Back facade holding the neon sign (with a recessed alleyway passage on the far right)
  float wallBack = sdBox(p - vec3(-0.35, 3.2, -3.05), vec3(3.25, 3.4, 0.32));
  // Architectural Art-Deco vertical pilasters on the back wall
  float pilL = sdBox(p - vec3(-2.35, 2.6, -2.72), vec3(0.24, 2.6, 0.14));
  float pilR = sdBox(p - vec3( 2.15, 2.6, -2.72), vec3(0.24, 2.6, 0.14));
  float dWall = min(min(wallL, wallR), min(wallBack, min(pilL, pilR)));
  if (dWall < d) { d = dWall; mat = 1.0; }

  // Neon sign dark metal backing box + mounting brackets
  float hw = signHalfW();
  float dFrame = sdBox(p - (SIGN_CENTER + vec3(0.0, 0.0, -0.10)), vec3(hw + 0.14, SIGN_HALF_H + 0.12, 0.07));
  if (dFrame < d) { d = dFrame; mat = 2.0; }

  // Overhead gutter, diagonal power cables, and vertical drainpipe / awning struts
  // These slice the volumetric neon light in Step 5 into unmistakable shadowed shafts!
  float gutter = sdBox(p - vec3(0.0, 3.05, -2.18), vec3(2.8, 0.08, 0.22));
  // Two diagonal struts / cables crossing in front of the sign volume
  float cable1 = sdCapsule(p, vec3(-2.8, 2.85, -1.65), vec3(2.8, 2.42, -1.35), 0.032);
  float cable2 = sdCapsule(p, vec3(-2.8, 2.48, -1.05), vec3(2.8, 2.82, -1.85), 0.028);
  // Three hanging metal louver bars just below the gutter to cast crisp light beams into the fog
  float bar1 = sdBox(p - vec3(-0.85, 2.74, -2.02), vec3(0.075, 0.22, 0.09));
  float bar2 = sdBox(p - vec3( 0.08, 2.74, -2.02), vec3(0.075, 0.22, 0.09));
  float bar3 = sdBox(p - vec3( 0.95, 2.74, -2.02), vec3(0.075, 0.22, 0.09));
  // Foreground left corner drainpipe (in Step 0, the glow sprite bleeds right through it!)
  float pipeL = sdCapsule(p, vec3(-1.72, 0.0, -1.15), vec3(-1.72, 3.6, -1.15), 0.075);
  float dMetal = min(min(gutter, min(cable1, cable2)), min(min(bar1, bar2), min(bar3, pipeL)));
  if (dMetal < d) { d = dMetal; mat = 3.0; }

  return vec2(d, mat);
}

// Shadow occluders only (for fast volumetric shadow ray tests)
float mapOccluders(vec3 p) {
  float gutter = sdBox(p - vec3(0.0, 3.05, -2.18), vec3(2.8, 0.08, 0.22));
  float cable1 = sdCapsule(p, vec3(-2.8, 2.85, -1.65), vec3(2.8, 2.42, -1.35), 0.048);
  float cable2 = sdCapsule(p, vec3(-2.8, 2.48, -1.05), vec3(2.8, 2.82, -1.85), 0.044);
  float bar1 = sdBox(p - vec3(-0.85, 2.74, -2.02), vec3(0.095, 0.26, 0.11));
  float bar2 = sdBox(p - vec3( 0.08, 2.74, -2.02), vec3(0.095, 0.26, 0.11));
  float bar3 = sdBox(p - vec3( 0.95, 2.74, -2.02), vec3(0.095, 0.26, 0.11));
  float pipeL = sdCapsule(p, vec3(-1.72, 0.0, -1.15), vec3(-1.72, 3.6, -1.15), 0.09);
  return min(min(gutter, min(cable1, cable2)), min(min(bar1, bar2), min(bar3, pipeL)));
}

vec3 calcNormal(vec3 p) {
  vec2 e = vec2(0.0025, -0.0025);
  return normalize(
    e.xyy * mapScene(p + e.xyy).x +
    e.yyx * mapScene(p + e.yyx).x +
    e.yxy * mapScene(p + e.yxy).x +
    e.xxx * mapScene(p + e.xxx).x
  );
}

// Soft shadow test from point p toward a point on the neon sign (10 steps = fast & crisp for nearby occluders)
float calcSoftShadow(vec3 ro, vec3 target, float k) {
  vec3 dir = target - ro;
  float maxT = length(dir) - 0.12;
  if (maxT <= 0.05) return 1.0;
  vec3 rd = dir / (maxT + 0.12);
  float res = 1.0;
  float t = 0.05;
  for (int i = 0; i < 10; i++) {
    float h = mapOccluders(ro + rd * t);
    if (h < 0.003) return 0.04;
    res = min(res, k * h / t);
    t += clamp(h, 0.06, 0.42);
    if (t >= maxT) break;
  }
  return clamp(res, 0.04, 1.0);
}

// =========================================================================
// Heitz et al. 2016 — Linearly Transformed Cosines (LTC) Rectangular Area Light
// Analytical edge integral over a clipped 4-corner polygon in local tangent space.
// =========================================================================
vec3 integrateEdgeVec(vec3 v1, vec3 v2) {
  float x = dot(v1, v2);
  float y = abs(x);
  float a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
  float b = 3.4175940 + (4.1616724 + y) * y;
  float v = a / b;
  float theta_sintheta = (x > 0.0) ? v : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - v;
  return cross(v1, v2) * theta_sintheta;
}

float ltcEvaluateRect(vec3 N, vec3 V, vec3 P, mat3 Minv, vec3 pts[4], out vec3 avgDir) {
  // Construct orthonormal basis around N aligned with V
  vec3 T1 = normalize(V - N * dot(V, N) + vec3(1e-5, 0.0, 0.0));
  vec3 T2 = cross(N, T1);
  mat3 basis = transpose(mat3(T1, T2, N));
  mat3 M = Minv * basis;

  vec3 L[4];
  L[0] = normalize(M * (pts[0] - P));
  L[1] = normalize(M * (pts[1] - P));
  L[2] = normalize(M * (pts[2] - P));
  L[3] = normalize(M * (pts[3] - P));

  // Vector irradiance via Baum's / Heitz's edge-integral formulation
  vec3 vsum = vec3(0.0);
  vsum += integrateEdgeVec(L[0], L[1]);
  vsum += integrateEdgeVec(L[1], L[2]);
  vsum += integrateEdgeVec(L[2], L[3]);
  vsum += integrateEdgeVec(L[3], L[0]);

  float len = length(vsum);
  // Flip sign so front-facing polygons produce positive upper-hemisphere irradiance
  float z = abs(vsum.z) / max(len, 1e-6);
  float horizon = smoothstep(-0.15, 0.25, z);
  avgDir = normalize(vsum * sign(vsum.z + 1e-5) + vec3(0.0, 0.0, 1e-5));
  return max(0.0, len * horizon) / (2.0 * PI);
}

// Analytical GGX specular LTC centered on the mirror reflection direction R = reflect(-V, N)
// Integrates the exact rectangular neon polygon over the glossy GGX cone around R!
float ltcEvaluateSpecRect(vec3 N, vec3 V, vec3 P, float roughness, vec3 pts[4]) {
  vec3 R = reflect(-V, N);
  // Blend lobe axis slightly toward N at high roughness (GGX dominant direction)
  float r = clamp(roughness, 0.045, 1.0);
  vec3 dom = normalize(mix(R, N, r * r * 0.45));
  vec3 upRef = (abs(dom.y) < 0.99) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T1 = normalize(cross(upRef, dom));
  vec3 T2 = cross(dom, T1);
  mat3 basis = transpose(mat3(T1, T2, dom));

  // Cone width controlled by surface roughness (wet puddle = tight crisp bar, dry asphalt = wide soft wash)
  float invScale = 1.0 / max(0.045, r * r * 1.35 + 0.035);
  mat3 Minv = mat3(
    invScale, 0.0, 0.0,
    0.0, invScale * 1.15, 0.0,
    0.0, 0.0, 1.0
  );
  mat3 M = Minv * basis;

  vec3 L[4];
  L[0] = normalize(M * (pts[0] - P));
  L[1] = normalize(M * (pts[1] - P));
  L[2] = normalize(M * (pts[2] - P));
  L[3] = normalize(M * (pts[3] - P));

  vec3 vsum = vec3(0.0);
  vsum += integrateEdgeVec(L[0], L[1]);
  vsum += integrateEdgeVec(L[1], L[2]);
  vsum += integrateEdgeVec(L[2], L[3]);
  vsum += integrateEdgeVec(L[3], L[0]);

  float len = length(vsum);
  float z = abs(vsum.z) / max(len, 1e-6);
  float horizon = smoothstep(-0.1, 0.3, z);
  return max(0.0, len * horizon) / (2.0 * PI);
}

// Sample the dynamic mipmapped "VICE" neon sign texture along a reflection/diffuse direction
vec3 sampleTexturedAreaLight(vec3 P, vec3 R, float roughness, vec3 pts[4]) {
  // Intersect ray (P, R) with the sign plane z = SIGN_CENTER.z
  vec3 planeN = vec3(0.0, 0.0, 1.0);
  float denom = dot(R, planeN);
  float t = (denom < -1e-4) ? dot(SIGN_CENTER - P, planeN) / denom : 1e5;
  vec3 hitP = (t > 0.0 && t < 40.0) ? (P + R * t) : SIGN_CENTER;

  float hw = signHalfW();
  vec2 uv = vec2(
    (hitP.x - SIGN_CENTER.x) / (2.0 * hw) + 0.5,
    1.0 - ((hitP.y - SIGN_CENTER.y) / (2.0 * SIGN_HALF_H) + 0.5)
  );
  // Clamp to the sign rectangle so off-axis diffuse lobes still pull the nearest letter's hue
  vec2 uvClamped = clamp(uv, vec2(0.02), vec2(0.98));

  // Choose mip level from surface roughness + distance (Heitz 2016 cone-footprint filtering)
  float dist = length(P - SIGN_CENTER);
  float lod = clamp(roughness * 5.8 + log2(max(1.0, dist * 0.55)) * 0.65, 0.0, 6.2);
  vec3 col = textureLod(uSignTex, uvClamped, lod).rgb;

  // Softly attenuate if the sharp specular ray misses the sign bounds
  vec2 outDist = max(abs(uv - 0.5) - 0.5, vec2(0.0));
  float edgeMask = exp(-dot(outDist, outDist) / max(0.008, roughness * roughness * 0.85));
  return col * mix(0.28, 1.0, edgeMask);
}

// Direct sign emission when camera ray hits the neon tubes in front of the backing box
vec4 evalNeonSignDirect(vec3 ro, vec3 rd, float maxT) {
  float denom = rd.z;
  if (abs(denom) < 1e-4) return vec4(0.0);
  float t = (SIGN_CENTER.z - ro.z) / denom;
  if (t <= 0.0 || t >= maxT) return vec4(0.0);

  vec3 hp = ro + rd * t;
  float hw = signHalfW();
  vec2 uv = vec2(
    (hp.x - SIGN_CENTER.x) / (2.0 * hw) + 0.5,
    1.0 - ((hp.y - SIGN_CENTER.y) / (2.0 * SIGN_HALF_H) + 0.5)
  );
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);

  vec4 s = textureLod(uSignTex, uv, 0.0);
  return vec4(s.rgb, s.a);
}

// Compute the 4 corners of the rectangular neon light (CCW facing +Z)
void getSignCorners(out vec3 pts[4]) {
  float hw = signHalfW();
  float hh = SIGN_HALF_H;
  pts[0] = SIGN_CENTER + vec3(-hw, -hh, 0.02);
  pts[1] = SIGN_CENTER + vec3( hw, -hh, 0.02);
  pts[2] = SIGN_CENTER + vec3( hw,  hh, 0.02);
  pts[3] = SIGN_CENTER + vec3(-hw,  hh, 0.02);
}

// Evaluate lighting for a given stage (0..4)
vec3 shadeSurface(vec3 P, vec3 N, vec3 V, float mat, int stage) {
  // Base albedo & micro-roughness per material
  vec3 albedo = vec3(0.075, 0.078, 0.095);
  float rough = 0.72;
  float puddleMask = 0.0;

  if (mat < 0.5) {
    // Wet asphalt with organic rain puddles!
    float n1 = fbm(P.xz * 0.72 + vec2(1.3, 2.7));
    float n2 = fbm(P.xz * 2.4 - vec2(0.8, 1.4));
    // Place a hero puddle right in front of the sign (z in [-2.2, +1.8], x in [-1.9, +1.9])
    float heroPool = smoothstep(2.45, 0.55, length((P.xz - vec2(0.0, -0.35)) * vec2(0.68, 0.85)));
    puddleMask = smoothstep(0.36, 0.62, n1 * 0.68 + heroPool * 0.56 - n2 * 0.14);

    // Asphalt grain + subtle lane crack lines
    float grain = noise2(P.xz * 24.0);
    albedo = mix(vec3(0.055, 0.058, 0.072) * (0.85 + 0.3 * grain), vec3(0.022, 0.025, 0.036), puddleMask);

    // Organic subtle rain micro-ripples in the puddle (no tiled bullseyes!)
    float w1 = fbm(P.xz * 4.5 + vec2(uTime * 0.35, -uTime * 0.28));
    float w2 = fbm(P.xz * 9.2 - vec2(uTime * 0.42, uTime * 0.31));
    vec3 dampN = normalize(vec3(
      (noise2(P.xz * 18.0 + vec2(0.1, 0.0)) - noise2(P.xz * 18.0 - vec2(0.1, 0.0))) * 0.16,
      1.0,
      (noise2(P.xz * 18.0 + vec2(0.0, 0.1)) - noise2(P.xz * 18.0 - vec2(0.0, 0.1))) * 0.16
    ));
    vec3 puddleN = normalize(vec3((w1 - 0.5) * 0.032, 1.0, (w2 - 0.5) * 0.032));
    N = normalize(mix(dampN, puddleN, puddleMask));

    // User Roughness slider smoothly morphs from mirror-wet puddle (0.05) to dry asphalt (0.88)!
    float wetRough = mix(0.055, 0.32, uRoughness);
    float dryRough = mix(0.28, 0.88, uRoughness);
    rough = mix(dryRough, wetRough, puddleMask);
  } else if (mat < 1.5) {
    // Vice City pastel-dark stucco / Art-Deco concrete wall
    float stucco = fbm(P.xy * 2.2 + P.zy * 2.2);
    float brickBands = smoothstep(0.42, 0.52, abs(fract(P.y * 1.8) - 0.5));
    albedo = mix(vec3(0.14, 0.125, 0.175), vec3(0.19, 0.165, 0.215), stucco) * (0.9 + 0.1 * brickBands);
    rough = 0.68 - stucco * 0.15;
  } else if (mat < 2.5) {
    // Dark metal sign backing
    albedo = vec3(0.035, 0.035, 0.048);
    rough = 0.45;
  } else if (mat < 3.5) {
    // Metal gutter / cables / drainpipe
    albedo = vec3(0.09, 0.10, 0.13);
    rough = 0.32;
  } else {
    // Sidewalk curb
    albedo = vec3(0.11, 0.105, 0.13);
    rough = 0.58;
  }

  // Cool Miami midnight ambient fill (moonlight + distant city bounce)
  vec3 ambient = albedo * mix(vec3(0.04, 0.05, 0.095), vec3(0.09, 0.07, 0.14), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  if (uSignPower < 0.01) return ambient;

  // Average neon color (used by uniform Stages 0, 1, 2)
  vec3 uniformNeonCol = vec3(0.95, 0.38, 0.82); // Classic Vice pink-magenta average
  float ndotv = max(dot(N, V), 0.001);
  vec3 F0 = mix(vec3(0.04), vec3(0.06), puddleMask);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - ndotv, 5.0);

  vec3 direct = vec3(0.0);

  if (stage <= 1) {
    // ===============================================================
    // STAGE 0 (~2002) & STAGE 1 (~2005 HDR Bloom): Single Point Light
    // Result: round circular specular blob in the wet puddle!
    // ===============================================================
    vec3 Lvec = (SIGN_CENTER + vec3(0.0, 0.0, 0.35)) - P;
    float dist = length(Lvec);
    vec3 L = Lvec / max(dist, 0.001);
    float ndotl = max(dot(N, L), 0.0);
    float atten = 1.0 / (1.0 + 0.22 * dist * dist);
    float rangeFade = clamp(1.0 - dist / max(1.5, uLightRange), 0.0, 1.0);
    atten *= rangeFade * rangeFade;

    // Classic Blinn-Phong / GGX point-light highlight -> unmistakably ROUND blob!
    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0);
    float specExp = mix(22.0, 120.0, puddleMask) * mix(1.3, 0.35, uRoughness);
    float spec = pow(ndoth, specExp) * (specExp + 8.0) / (8.0 * PI);

    vec3 lightCol = uniformNeonCol * (stage == 0 ? 4.8 : 6.2) * uSignPower;
    direct = (albedo * (1.0 / PI) * ndotl + F * spec * mix(0.45, 2.2, puddleMask)) * lightCol * atten;
  } else {
    // ===============================================================
    // STAGE 2 (LTC Area Light), STAGE 3 (Textured LTC), STAGE 4 (+Volumetrics)
    // ===============================================================
    vec3 pts[4];
    getSignCorners(pts);

    vec3 diffAvgDir;
    // Diffuse LTC (identity matrix -> exact cosine-weighted polygon irradiance)
    float ltcDiff = ltcEvaluateRect(N, V, P, mat3(1.0), pts, diffAvgDir);

    // Specular LTC centered on mirror reflection direction R -> stretched rectangular bar right in the foreground puddle!
    float ltcSpec = ltcEvaluateSpecRect(N, V, P, rough, pts);

    // Distance attenuation & soft shadow from occluders
    vec3 toSign = SIGN_CENTER - P;
    float signDist = length(toSign);
    float sh = calcSoftShadow(P + N * 0.02, SIGN_CENTER + vec3(0.0, 0.0, 0.1), 8.0);

    vec3 diffCol = uniformNeonCol;
    vec3 specCol = uniformNeonCol;

    if (stage >= 3) {
      // STAGE 3 & 4: Textured LTC Area Light!
      // Sample mip-filtered "VICE" sign texture along the reflection & diffuse rays
      vec3 R = reflect(-V, N);
      specCol = sampleTexturedAreaLight(P, R, rough, pts);
      // Diffuse pulls a wider, higher-mip average toward the nearest part of the sign
      vec3 nearestPt = vec3(
        clamp(P.x, SIGN_CENTER.x - signHalfW(), SIGN_CENTER.x + signHalfW()),
        clamp(P.y, SIGN_CENTER.y - SIGN_HALF_H, SIGN_CENTER.y + SIGN_HALF_H),
        SIGN_CENTER.z
      );
      vec3 diffRay = normalize(nearestPt - P);
      diffCol = sampleTexturedAreaLight(P, diffRay, 0.85, pts) * 1.45;
    }

    // Evaluate specular LTC + textured puddle reflection
    float power = (stage >= 3 ? 13.5 : 10.5) * uSignPower;
    // Boost puddle Fresnel & specular so the stretched neon reflection pops clearly on phone screens!
    vec3 Fpuddle = mix(F, vec3(0.32) + vec3(0.68) * pow(1.0 - ndotv, 2.5), puddleMask);
    float specBoost = mix(0.65, 4.2, puddleMask);
    // Keep sign illumination only on surfaces in front of the sign plane (plus subtle wrap onto back wall)
    float frontMask = smoothstep(-0.35, 0.18, P.z - SIGN_CENTER.z + 0.15);
    direct = (albedo * ltcDiff * diffCol * 2.2 + Fpuddle * ltcSpec * specCol * specBoost) * power * sh * mix(0.35, 1.0, frontMask);
    direct *= 1.0 / (1.0 + 0.018 * signDist * signDist);
  }

  return ambient + direct;
}

// =========================================================================
// STAGE 4 (GTA VI*): Shadowed Volumetric Fog with Froxel Depth Slicing
// =========================================================================
vec3 evalVolumetricFog(vec3 ro, vec3 rd, float maxT, vec2 fragCoord) {
  if (uSignPower < 0.01 || uFogDensity < 0.01) return vec3(0.0);

  int slices = int(clamp(uFroxelRes, 8.0, 48.0));
  float fogMaxT = min(maxT, 11.0);
  if (fogMaxT <= 0.15) return vec3(0.0);

  // Exponential froxel depth distribution (near camera = finer, far = coarser)
  float jitter = ign(fragCoord);
  vec3 accum = vec3(0.0);
  float transmittance = 1.0;

  float hw = signHalfW();
  float density = 0.085 * uFogDensity;

  for (int i = 0; i < 48; i++) {
    if (i >= slices) break;
    float f0 = float(i) / float(slices);
    float f1 = float(i + 1) / float(slices);
    // Slight froxel snapping so low uFroxelRes visibly shows depth quantization
    float snap = mix(jitter, 0.5, smoothstep(22.0, 8.0, uFroxelRes));
    float fMid = mix(f0, f1, snap);
    float t0 = fogMaxT * f0 * f0;
    float t1 = fogMaxT * f1 * f1;
    float dt = t1 - t0;
    float t = mix(t0, t1, snap);

    vec3 pos = ro + rd * t;
    // Humid night fog thicker near the wet street and around the neon sign
    float hFog = exp(-max(pos.y - 0.3, 0.0) * 0.28);
    float localDens = density * hFog;

    // Closest point on the rectangular neon sign to this froxel
    vec3 nearest = vec3(
      clamp(pos.x, SIGN_CENTER.x - hw, SIGN_CENTER.x + hw),
      clamp(pos.y, SIGN_CENTER.y - SIGN_HALF_H, SIGN_CENTER.y + SIGN_HALF_H),
      SIGN_CENTER.z
    );
    vec3 toLight = nearest - pos;
    float d2 = dot(toLight, toLight) + 0.18;
    float dist = sqrt(d2);
    vec3 L = toLight / dist;

    // Only illuminate the front half-space of the sign (+Z side)
    float frontFace = smoothstep(-0.25, 0.45, pos.z - SIGN_CENTER.z + 0.25);

    // Sample textured neon color at the closest sign point (blurred by distance)
    vec2 suv = vec2(
      (nearest.x - SIGN_CENTER.x) / (2.0 * hw) + 0.5,
      1.0 - ((nearest.y - SIGN_CENTER.y) / (2.0 * SIGN_HALF_H) + 0.5)
    );
    float lod = clamp(log2(1.0 + dist * 1.6), 0.5, 5.5);
    vec3 lightCol = textureLod(uSignTex, clamp(suv, 0.02, 0.98), lod).rgb;

    // Shadow ray from froxel to neon sign -> cuts crisp light shafts behind gutter/cables/bars!
    float sh = calcSoftShadow(pos, nearest + vec3(0.0, 0.0, 0.05), 11.0);

    // Henyey-Greenstein forward scattering phase (g = 0.52)
    float cosTheta = dot(rd, L);
    float g = 0.52;
    float phase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * cosTheta, 1.5));

    vec3 scatter = lightCol * (14.0 * frontFace * sh * phase / d2) * uSignPower;
    accum += transmittance * scatter * localDens * dt;
    transmittance *= exp(-localDens * dt * 0.55);
  }

  return accum;
}

void main() {
  // Determine which stage renders at this pixel (native Split-Screen support!)
  int stage = (uSplitX >= 0.0 && vUv.x < uSplitX) ? uStageLeft : uStageRight;

  // Build camera ray
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(
    uCamFwd +
    uCamRight * (ndc.x * uTanHalfFov * uAspect) +
    uCamUp    * (ndc.y * uTanHalfFov)
  );
  vec3 ro = uCamPos;

  // Raymarch the Vice City night alley
  float t = 0.0;
  float mat = -1.0;
  for (int i = 0; i < 84; i++) {
    vec2 res = mapScene(ro + rd * t);
    if (res.x < 0.0025) {
      mat = res.y;
      break;
    }
    t += res.x;
    if (t > 18.0) break;
  }

  // Night sky gradient (deep Miami indigo-violet horizon)
  vec3 col = mix(vec3(0.015, 0.014, 0.032), vec3(0.035, 0.018, 0.055), smoothstep(-0.1, 0.65, rd.y));

  float hitT = (mat >= 0.0) ? t : 18.0;
  if (mat >= 0.0) {
    vec3 P = ro + rd * t;
    vec3 N = calcNormal(P);
    col = shadeSurface(P, N, -rd, mat, stage);
  }

  // Direct neon glass tubes (HDR radiance > 1.0 so HDR Bloom in Stages 1-4 picks them up!)
  vec4 signHit = evalNeonSignDirect(ro, rd, hitT);
  if (signHit.a > 0.02 && uSignPower > 0.01) {
    float lum = max(signHit.r, max(signHit.g, signHit.b));
    float tubeGain = (stage == 0) ? 1.35 : mix(0.6, 5.2, smoothstep(0.14, 0.35, lum));
    col = mix(col, signHit.rgb * tubeGain * uSignPower, clamp(signHit.a * 1.4, 0.0, 1.0));
  }

  // STAGE 0 (~2002): Additive camera-facing Glow Sprite billboard!
  // Intentionally ignores depth occlusion so it visibly bleeds through the foreground drainpipe!
  if (stage == 0 && uSignPower > 0.01) {
    vec3 toCenter = SIGN_CENTER - ro;
    float projZ = dot(toCenter, uCamFwd);
    if (projZ > 0.1) {
      vec2 sp = vec2(
        dot(toCenter, uCamRight) / (projZ * uTanHalfFov * uAspect),
        dot(toCenter, uCamUp)    / (projZ * uTanHalfFov)
      );
      vec2 delta = (ndc - sp) * vec2(uAspect, 1.0);
      float r = length(delta) / max(0.18, uSpriteSize);
      float sprite = exp(-r * r * 2.4) * 0.55 + exp(-r * 3.8) * 0.45;
      col += vec3(1.0, 0.30, 0.78) * sprite * 0.88 * uSignPower;
    }
  }

  // STAGE 4 (GTA VI*): Shadowed volumetric fog shafts through the alley
  if (stage == 4) {
    col += evalVolumetricFog(ro, rd, hitT, gl_FragCoord.xy);
  }

  // Encode stage flag in alpha so the bloom pass knows whether to skip bloom for Stage 0!
  float bloomMask = (stage == 0) ? 0.0 : 1.0;
  oHdr = vec4(max(col, vec3(0.0)), bloomMask);
}
`;

// Separable HDR Bloom prefilter + Gaussian blur pass
export const NEON_BLOOM_FS = /* glsl */`#version 300 es
precision highp float;

in vec2 vUv;
out vec4 oCol;

uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform int uPrefilter;
uniform float uBloomThresh;

void main() {
  if (uPrefilter == 1) {
    vec4 s = texture(uSrc, vUv);
    // Stage 0 has alpha == 0.0 -> zero HDR bloom on the 2002 side of a split!
    float mask = s.a;
    vec3 c = s.rgb * mask;
    float lum = max(c.r, max(c.g, c.b));
    float knee = 0.35;
    float soft = clamp(lum - uBloomThresh + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee + 1e-4);
    float contrib = max(soft, lum - uBloomThresh) / max(lum, 1e-4);
    oCol = vec4(c * contrib, mask);
    return;
  }

  // 9-tap separable Gaussian blur
  const float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 acc = texture(uSrc, vUv) * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * uTexel * float(i) * 1.65;
    acc += texture(uSrc, clamp(vUv + off, vec2(0.002), vec2(0.998))) * w[i];
    acc += texture(uSrc, clamp(vUv - off, vec2(0.002), vec2(0.998))) * w[i];
  }
  oCol = acc;
}
`;

// Final composite + ACES/AgX-style filmlike tone mapping + sRGB encode
export const NEON_COMPOSITE_FS = /* glsl */`#version 300 es
precision highp float;

in vec2 vUv;
out vec4 oCol;

uniform sampler2D uHdrTex;
uniform sampler2D uBloomTex;
uniform float uBloomStrength;
uniform float uSplitX;
uniform int uStageLeft, uStageRight;

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  int stage = (uSplitX >= 0.0 && vUv.x < uSplitX) ? uStageLeft : uStageRight;
  vec4 hdr = texture(uHdrTex, vUv);
  vec3 bloom = texture(uBloomTex, vUv).rgb;

  vec3 col = hdr.rgb;
  if (stage >= 1) {
    col += bloom * uBloomStrength;
    col = acesToneMap(col * 0.92);
  } else {
    // Stage 0 (~2002): raw LDR clamp (no HDR tone mapping, harsh clipping!)
    col = clamp(col, 0.0, 1.0);
  }

  // Subtle cinematic vignette
  vec2 q = vUv - 0.5;
  col *= 1.0 - dot(q, q) * 0.38;

  // Linear -> sRGB
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  oCol = vec4(col, 1.0);
}
`;
