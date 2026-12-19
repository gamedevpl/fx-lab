// Polar sky, sparse plume and terrain-following snow shell.
// Interactive rendering uses temporal reprojection. The offline camera
// accumulates several subpixel samples over a finite shutter interval.

import { plumeBlend } from "./plume-motion.js";
import { compileProgram } from "./shaders.js";

const FULLSCREEN_VS = /* glsl */ `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

// =============================================================================
// 1. POLAR TWILIGHT SKY + PARTING OVERCAST CLOUD DECK (Full-res background pass)
// =============================================================================
const SKY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;

uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform vec3 uBlastCenter;
uniform float uTime;
uniform float uFlash1;
uniform float uFlash2;
uniform float uFireGlow;
uniform float uCloudShadow;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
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
float fbmCloud(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = m * p * 2.04 + vec2(1.7, -1.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 wp = uInvViewProj * ndc;
  vec3 rd = normalize(wp.xyz / wp.w - uCamPos);

  // Deep brooding polar blue-hour twilight sky gradient (concepts/c/05-mushroom.jpg palette!)
  float up = clamp(rd.y, 0.0, 1.0);
  vec3 zenith  = vec3(0.008, 0.018, 0.048);
  vec3 midSky  = vec3(0.028, 0.056, 0.128);
  vec3 horizon = vec3(0.095, 0.155, 0.265);
  vec3 sky = mix(horizon, midSky, smoothstep(0.0, 0.24, up));
  sky = mix(sky, zenith, smoothstep(0.18, 0.68, up));
  sky *= (1.0 - uCloudShadow * 0.35);

  // Horizon nuclear atmospheric Rayleigh/Mie glow — intense during Phase 2 flash, tight & fiery behind stem in Phase 5!
  vec3 toBlast = normalize(uBlastCenter - uCamPos);
  float bCos = max(dot(rd, toBlast), 0.0);
  float dt = max(0.0, uTime - 2.8);
  float phaseCool = smoothstep(3.5, 9.0, dt);
  float flashTot = uFlash1 * 4.2 + uFlash2 * 3.4 + uFireGlow * mix(1.05, 0.21, phaseCool);
  vec3 haloCol = mix(vec3(1.0, 0.34, 0.05), vec3(1.0, 0.86, 0.56), clamp(uFlash1 + uFlash2 * 0.60, 0.0, 1.0));
  sky += haloCol * (pow(bCos, mix(4.5, 11.0, phaseCool)) * 0.45 + pow(bCos, 28.0) * 1.45) * flashTot;
  float coreSun = pow(bCos, 160.0) * (uFlash1 * 38.0 + uFlash2 * 16.0);
  sky += vec3(1.0, 0.95, 0.84) * coreSun;

  // Brooding winter overcast cloud deck at y = 381m (visible prominently in BOTH Camera 1 & Camera 2!)
  // Ignites molten copper-gold around a crisp circular parted hole right where the mushroom punches through (concepts/c/05-mushroom.jpg!)
  if (rd.y > 0.010) {
    float tDeck = (381.0 - uCamPos.y) / rd.y;
    if (tDeck > 0.0 && tDeck < 8500.0) {
      vec3 cp = uCamPos + rd * tDeck;
      vec2 rel = cp.xz - vec2(18.0, -780.0);
      float rBlast = length(rel);

      float punchR = smoothstep(1.7, 9.5, dt) * 395.0;
      float ringWave = exp(-pow(abs(rBlast - max(80.0, dt * 135.0)) / 75.0, 2.0)) * smoothstep(0.3, 1.2, dt) * 0.55;

      vec2 adv = cp.xz * 0.0016 + vec2(uTime * 0.0022, -uTime * 0.0011);
      float cBase = fbmCloud(adv);
      float cFine = fbmCloud(adv * 6.8 + vec2(cBase * 3.15, -cBase * 2.85));
      rBlast += (cFine - 0.5) * 220.0;
      float cloudCov = smoothstep(0.14, 0.64, cBase * 0.65 + cFine * 0.45 + ringWave * 0.35);

      // Dramatic glowing ring parted around mushroom cap (concepts/c/05-mushroom.jpg!)
      float partHole = smoothstep(punchR * 0.79, punchR * 1.11 + 20.0, rBlast);
      cloudCov *= mix(1.0, partHole, smoothstep(2.0, 5.8, dt) * 0.96);

      // Brooding dark arctic storm clouds outside + blazing molten copper-gold ring lip around the parted crater!
      float lightFall = exp(-rBlast * 0.00135);
      float rimGlow   = exp(-pow(abs(rBlast - punchR * 1.06) / 110.0, 2.0)) * smoothstep(1.8, 6.2, dt);
      float underLit  = (uFlash1 * 2.8 + uFlash2 * 2.4) * (0.25 + 1.65 * lightFall) + uFireGlow * (0.12 * lightFall + rimGlow * 2.3);

      vec2 turn = rel / max(length(rel), 1.0);
      float ripples = fbmCloud(adv * 19.0 + turn * (cFine * 6.1 - uTime * 0.08));
      float vapor = 0.7 * cFine + 0.30 * ripples;
      float thickness = smoothstep(0.27, 0.69, vapor * 0.74 + cBase * 0.26);
      float rim = smoothstep(0.4, 0.67, vapor) - smoothstep(0.53, 0.88, vapor);
      underLit += rim * rimGlow * smoothstep(6.6, 9.0, dt) * 0.48;
      vec3 darkDeck = mix(vec3(0.010, 0.020, 0.044), vec3(0.058, 0.095, 0.165), 1.0 - thickness);
      vec3 goldDeck = mix(vec3(0.95, 0.25, 0.025), vec3(1.0, 0.76, 0.30), clamp(rimGlow * 0.65 + uFlash1 * 0.55, 0.0, 1.0));
      vec3 cloudCol = darkDeck + goldDeck * underLit * (0.16 + 1.15 * (1.0 - thickness * 0.62));

      // Grazing light in the torn ceiling. The inner rim rolls away from the rising column.
      float lift = smoothstep(3.0, 7.0, dt);
      float boil = fbmCloud(adv * 12.5 + 2.4 * ripples - turn * dt * 0.32);
      float wall = rBlast + 90.0 * (boil - 0.5) - punchR;
      float litLip = exp(-abs(wall) * 0.014) * lift;
      vec3 reflected = mix(vec3(0.27,0.27,0.36),vec3(1.0,0.32,0.095),0.56+0.38*rim);
      cloudCol += litLip * reflected * (0.055 + 2.1 * boil * boil);
      cloudCov = max(cloudCov, smoothstep(-125.0, -18.0, wall) * lift);
      sky += vec3(0.026,0.060,0.105) * (1.0 - partHole) * lift;
      float horizonFade = smoothstep(0.010, 0.11, rd.y) * (1.0 - smoothstep(5750.0, 8500.0, tDeck));
      sky = mix(sky, cloudCol, cloudCov * horizonFade * 0.99);
    }
  }

  fragColor = vec4(sky, 1.0);
}
`;

// =============================================================================
// 2. HALF-RES VOLUMETRIC RAYMARCHER (Sparse Brickmap + Wilson Dome + Unbroken Snow/Earth Shock Wall)
// =============================================================================
const VOL_RAY_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 vUv;

uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform float uNear;
uniform float uFar;
uniform highp sampler2D uSceneDepth;

// 2-Level Sparse Voxel OpenVDB Brickmap (10x10x10 macro x 20 KFs -> padded RGBA8 brick pool!)
uniform sampler3D uIndirTex;
uniform sampler3D uPoolTex;
uniform vec3 uPoolDims;
uniform float uNumKf;
uniform ivec4 uFrames;
uniform vec4 uWeights;
uniform vec4 uRegister[4];
uniform vec2 uPlumeSize;
uniform vec3 uVolMin;        // World-space AABB min of mushroom volume
uniform vec3 uVolMax;        // World-space AABB max of mushroom volume

// Exact baked 512x512 terrain heightmap texture (matches terrainH triangles to <0.15m everywhere!)
uniform highp sampler2D uTerrainHeightTex;
uniform vec4 uHmapBounds;    // (minX, maxX, minZ, maxZ)

uniform float uTime;
uniform float uWaveRadius;
uniform vec2 uLayerStart;
uniform float uCamWaveT;
uniform vec3 uBlastCenter;
uniform float uFlash1;
uniform float uFlash2;
uniform float uFireGlow;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uAmbientSky;
uniform int uFrameIdx;
uniform float uQuality;      // 1.0 = ultra, 0.65 = medium

out vec4 fragColor; // rgb = in-scattered HDR radiance, a = transmittance (1 = clear, 0 = opaque)

// Interleaved Gradient Noise (Jimenez) for ultra-clean temporal-reprojected ray jitter
float ign(vec2 px, int frame) {
  vec2 p = px + float(frame & 15) * vec2(5.588238, 7.123456);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// A single filtered lookup replaces eight hashes for each octave.
uniform sampler3D uNoise;
float noise3(vec3 p) {
  return textureLod(uNoise, (p + 0.5) / 64.0, 0.0).r;
}

float cellular(vec3 p) {
  return textureLod(uNoise, (p+0.5)/64.0, 0.0).g;
}
float fbm3(vec3 p) {
  return 0.55 * noise3(p) + 0.29 * noise3(p * 2.07 + 13.1) +
         0.16 * noise3(p * 4.31 - 7.3);
}

// Exact terrain height lookup from baked 512x512 R32F heightmap (zero terrain mismatch!)
float sampleGroundH(vec2 xz) {
  vec2 uv = vec2(
    (xz.x - uHmapBounds.x) / (uHmapBounds.y - uHmapBounds.x),
    (xz.y - uHmapBounds.z) / (uHmapBounds.w - uHmapBounds.z)
  );
  return texture(uTerrainHeightTex, clamp((uv*511.0+0.5)/512.0, vec2(0.001), vec2(0.999))).r;
}

vec2 intersectAABB(vec3 ro, vec3 invRd, vec3 bmin, vec3 bmax) {
  vec3 t0 = (bmin - ro) * invRd;
  vec3 t1 = (bmax - ro) * invRd;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float nearT = max(max(tmin.x, tmin.y), tmin.z);
  float farT  = min(min(tmax.x, tmax.y), tmax.z);
  return vec2(max(nearT, 0.0), farT);
}

// Analytic 2D ray-circle intersection in XZ: returns vec2(tNear, tFar), or vec2(1e9, -1e9) if miss
vec2 intersectCircleXZ(vec2 ro, vec2 rd, vec2 ctr, float rad) {
  vec2 oc = ro - ctr;
  float a = dot(rd, rd);
  if (a < 1e-7) {
    return (dot(oc, oc) <= rad * rad) ? vec2(0.0, 1e6) : vec2(1e9, -1e9);
  }
  float b = dot(oc, rd);
  float c = dot(oc, oc) - rad * rad;
  float disc = b * b - a * c;
  if (disc <= 0.0) return vec2(1e9, -1e9);
  float s = sqrt(disc);
  return vec2((-b - s) / a, (-b + s) / a);
}

// Always split at the closest approach to the axis, even at a tangent.
// Otherwise a whole chord changes layers when the inner circle comes into view.
void intersectCylShell(vec2 ro, vec2 rd, vec2 ctr, float rIn, float rOut, float maxDist, out vec2 seg0, out vec2 seg1) {
  vec2 outer = intersectCircleXZ(ro,rd,ctr,rOut);
  float nearT = max(0.4,outer.x);
  float farT = min(maxDist,outer.y);
  float split = dot(ctr-ro,rd) / max(1e-7,dot(rd,rd));
  vec2 inner = intersectCircleXZ(ro,rd,ctr,rIn);
  if (inner.x >= inner.y || rIn < 0.001) inner = vec2(split);
  seg0 = vec2(nearT,min(farT,inner.x));
  seg1 = vec2(max(nearT,inner.y),farT);
}

// Reconstruct world-space distance from non-linear WebGL depth buffer
float linearizeDepth(float depth01, vec3 rd) {
  if (depth01 >= 1.0) return 1e6;
  vec4 clip = vec4(vUv * 2.0 - 1.0, depth01 * 2.0 - 1.0, 1.0);
  vec4 wp = uInvViewProj * clip;
  return length(wp.xyz / wp.w - uCamPos);
}

// 2-Level Sparse Voxel Brickmap lookup at exact integer keyframe kf (0..19)
vec2 sampleBrickKF(vec3 localPoint, int kf, vec4 registration) {
  vec3 uvw = localPoint * registration.xyx + vec3(registration.z, 0.0, registration.w);
  if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) return vec2(0.0);
  vec3 gPos = uvw * 10.0;
  vec3 bIdx = clamp(floor(gPos), vec3(0.0), vec3(9.0));
  vec3 indirUv = vec3((bIdx.x + 0.5) / 10.0, (bIdx.y + 0.5) / 10.0, (float(kf) * 10.0 + bIdx.z + 0.5) / (uNumKf * 10.0));
  vec4 ind = texture(uIndirTex, indirUv);
  if (ind.a < 0.5) return vec2(0.0);

  vec3 poolBrick = floor(ind.rgb * 255.0 + 0.5);
  vec3 localFrac = clamp(gPos - bIdx, vec3(0.0), vec3(1.0));
  vec3 poolCoord = (poolBrick * 10.0 + 1.0 + localFrac * 8.0) / uPoolDims;
  return texture(uPoolTex, poolCoord).rg;
}

// Frame zero of the bake already contains the full ignition volume.
// Grow it about one fixed point just above the valley floor.
float ignitionScale(float dt) {
  return 1.0 - 0.94 * exp(-dt * 1.68);
}

vec3 ignitionOrigin() {
  return vec3(18.0, uVolMin.y + 26.0, -780.0);
}

// Map world points back through a rising toroidal flow. At the top the
// smoke spills outwards and rolls down the rim, while the column feeds it.
vec3 plumeCoordinates(vec2 axis, float y, float dt) {
  float r = length(axis);
  float base = 1.0 - smoothstep(0.05, 0.235, y);
  float phase = smoothstep(2.2, 14.5, dt);
  float radius = 0.138;
  float mid = 0.46 + 0.135 * phase;
  vec2 q = vec2(r - radius, (y - mid) * 0.75);
  float cap = smoothstep(0.14, 0.46, y);
  float spin = phase * 0.78 + 0.009*dt;
  float angle = spin * cap * (1.0 - 0.18*smoothstep(0.12,0.27,length(q)));
  float c = cos(angle), s = sin(angle);
  vec2 back = mat2(c, s, -s, c) * q;
  float width = 1.0 / (0.91 + 1.74 * uPlumeSize.x) - 0.05 * base;
  float advect = (back.x - q.x) * smoothstep(0.0, 0.17, r);
  vec2 xz = axis * width + axis / max(0.01, r) * advect;
  // Follow the measured lift even in the fast first few frames.
  float rise = -0.47 * (uPlumeSize.y - 0.13) - 0.0065 * dt;
  return vec3(xz.x, y * 0.75 + back.y - q.y + rise, xz.y) * 7.5;
}

vec2 sampleColumn(vec3 wp, float dt) {
  // Advect the silhouette as well as density. Broader shoulders roll down the
  // outside while the stem feeds the crown. Warp in world units, before atlas lookup.
  vec3 origin = ignitionOrigin();
  vec3 samplePos = origin + (wp - origin) / ignitionScale(dt);
  vec3 uvw = (samplePos - uVolMin) / (uVolMax - uVolMin);
  // Lift the crown clear of the stem as it expands. Keep the dust on the ground.
  float late = smoothstep(4.0, 13.7, dt);
  float top = smoothstep(0.13, 0.49, uvw.y);
  uvw.y *= 1.0 + top * (0.105 * smoothstep(1.5,3.8,dt) - late * 0.18);
  float age = smoothstep(0.65, 5.2, dt);
  float foot = 1.0 - smoothstep(0.11, 0.30, uvw.y);
  if (foot > 0.0) {
    uvw.y -= foot * (sampleGroundH(wp.xz) - uVolMin.y - 12.0) / (uVolMax.y - uVolMin.y);
  }
  vec2 axis = uvw.xz - 0.5;
  float seedHeat = 1.0 - smoothstep(0.07, 0.95, dt);
  float cap = smoothstep(0.19, 0.48, uvw.y) * age;
  vec3 flowCoord = plumeCoordinates(axis, uvw.y, dt);
  vec3 curl = vec3(noise3(flowCoord), noise3(flowCoord + 9.4), noise3(flowCoord - 7.1)) - 0.5;
  float swirl = noise3(flowCoord * 2.7 + curl * 1.2) - 0.5;
  vec3 folds = flowCoord * 6.7 + curl * 2.6 + swirl * 2.1;
  float billows = noise3(folds) - 0.5;
  float eddies = noise3(folds * 2.5 + billows * 1.8) - 0.5;
  billows += eddies * 0.40 + (noise3(folds * 5.2 + eddies) - 0.5) * 0.18;
  uvw.y += (billows + swirl) * (0.023 + foot * 0.036);
  uvw.xz += vec2(billows - swirl, billows + swirl) * (0.022 + 0.022 * foot);
  uvw.xz -= axis * ((0.066 + 0.105 * late) * cap + 0.19 * (1.0 - age) + 0.12 * foot * age);
  uvw.x -= 0.042 * cap * dt / 13.7;
  uvw.y *= 1.13 + 0.09 * (1.0 - age);
  uvw += (curl + swirl * 0.38) * vec3(0.083, 0.117, 0.086) * (0.32 + age * 0.68);
  if (any(lessThan(uvw, vec3(0.001))) || any(greaterThan(uvw, vec3(0.999)))) return vec2(0.0);

  vec2 field = vec2(0.0);
  for (int j = 0; j < 4; ++j) {
    field += uWeights[j] * sampleBrickKF(uvw, uFrames[j], uRegister[j]);
  }
  float dens = field.x;
  float heat = field.y;
  if (dens < 0.012) return vec2(0.0);

  // Erode thin wisps more than dense cores. The hottest recesses remain
  // visible through the gaps between billows as the outer soot cools.
  vec3 adv = flowCoord * 4.1 + curl * 1.9;
  float detail = noise3(adv) * 0.48 + 0.31 * noise3(adv * 2.53 - dt * 0.20)
               + 0.21 * noise3(adv * 6.7 + curl * 3.0);
  float filaments = 1.0 - abs(2.0 * detail - 1.0);
  vec3 convection = flowCoord*18.6 + curl*4.8 + swirl*1.65 + billows*1.6;
  float roll = cellular(convection);
  float foam = cellular(convection*2.7 + 3.2*roll + eddies*1.8);
  float fleck = cellular(convection*6.37 + foam*2.75);
  float lobe = roll * 0.55 + foam * 0.31 + fleck * 0.14;
  float raw = dens + swirl * 0.31 + billows * 0.17 + (detail - 0.5) * 0.54 - 0.20
            + (lobe - 0.436) * 2.45;
  float extinction = smoothstep(0.0, 0.26, raw) * (0.32 + 1.22 * dens + 0.37 * filaments);
  // Taper the ground surge toward the outer edges of the captured volume.
  // Taper irregular wisps before either the warped coordinates or the ray
  // box reach the last voxel. Otherwise the top and sides look sliced off.
  vec3 margin = min(uvw, 1.0-uvw);
  vec3 normPos = (samplePos-uVolMin)/(uVolMax-uVolMin);
  margin = min(margin,min(normPos,1.0-normPos));
  extinction *= smoothstep(0.0,0.046,min(margin.x,margin.z)) *
                smoothstep(0.0,0.035,min(1.0-uvw.y,1.0-normPos.y)) *
                smoothstep(0.0,0.019,uvw.y);
  float radius = length(axis) + 0.044 * swirl + 0.027 * billows;
  extinction *= 1.0 - smoothstep(0.346, 0.477, radius) * foot;
  extinction *= smoothstep(0.009, 0.048, dens);
  float folded = noise3(adv * 0.48 + 1.9 * curl);
  float crease = noise3(adv * 1.7 - swirl * 2.5);
  // Heat is strongest between dense rising lobes, along a moving network of folds.
  float fissure = 1.0 - smoothstep(0.005, 0.087, abs(folded + 0.28 * billows - 0.50));
  float hotPatch = smoothstep(0.40, 0.71, noise3(flowCoord * 1.7 + curl + swirl * 0.5));
  float vein = fissure * smoothstep(0.37, 0.70, crease + 0.65 * (0.49 - detail)) * hotPatch;
  float cooling = smoothstep(2.3, 10.4, dt);
  float neck = uvw.y + 0.12 * swirl + 0.08 * billows;
  float throat = smoothstep(0.15, 0.38, neck) * (1.0 - smoothstep(0.57, 0.83, neck));
  float embers = age * (0.60 + 0.40 * throat) * (0.78 + 0.22 * cap) * vein;
  embers *= 1.0 - foot * 0.82;
  float hot = heat * mix(1.42, 0.66, cooling) * (1.16 - 0.63 * detail);
  float breakup = (1.0 - foot) * age * (0.82 - 0.35 * cooling) * (0.15 + 0.85 * throat);
  float charcoal = 1.0 - age * smoothstep(0.42, 0.67, lobe) * 0.75;
  float lava = hot * (1.0 - age * 0.49) + embers * 2.25 + breakup * (0.14 + 0.21 * swirl);
  float incandescent = 1.4 * smoothstep(0.015, 0.4, dens);
  float cool = 1.0 - 0.37 * smoothstep(9.0, 13.7, dt);
  return vec2(extinction, mix(lava * charcoal * cool, incandescent, seedHeat * 0.94));
}

// A slow, terrain-following surge underneath the rising column. Its horizontal
// spread and overturn are independent of both the fast snow front and the bake.
float groundSurge(vec2 delta, float r, float surface, float h, float dt) {
  float growth = 1.0 - exp(-dt * 0.11);
  float span = 18.0 + 344.0 * growth;
  if (h < -8.0 || h > 167.0 || r > span + 123.0) return 0.0;
  vec2 dir = delta / max(1.0,r);
  float shelter = smoothstep(5.0,65.0,surface);
  float flow = noise3(vec3(dir*4.4, dt*0.095));
  float ridge = span * (0.93 + 0.43*(flow-0.5)) - 46.0*shelter;
  ridge += 24.0*dir.y*dir.y * smoothstep(2.0,11.0,dt);
  float floorSpread = 1.0 - smoothstep(0.0,52.0,h);
  ridge += floorSpread * (16.0 + 31.0*flow);
  float edge = r - ridge;
  float core = 1.0 - smoothstep(25.0, 130.0, r);
  float lift = smoothstep(0.7, 5.1, dt);
  // Coarse eddies expand outwards along the valley, finer ones turn over
  // near the leading lip. The lowest layer stays pinned to the terrain.
  float up = h - (5.3*dt + 0.20*edge) * (0.56 + core);
  vec2 feed = delta / (0.74 + 0.66*growth) - dir * (0.29*span);
  vec3 q = vec3(feed.x, up, feed.y);
  float curl = fbm3(q*0.018 + vec3(14.1,-0.2*dt,6.1)) - 0.5;
  float roll = cellular(q*0.129 + 4.7*curl);
  float fold = cellular(q*0.336 + 3.2*roll + 2.4*curl);
  float grain = fbm3(q*0.113 + 2.4*fold + 2.0*curl);
  float vein = cellular(q*0.79 + 2.7*grain + 3.1*fold);
  float body = 0.46*roll + 0.25*fold + 0.15*grain + 0.14*vein;
  float lip = edge - 74.0*curl - 66.0*(body-0.38);
  float front = 1.0 - smoothstep(-16.0, 25.0, lip);
  float rise = 0.70 + 0.54*lift + 0.13*shelter;
  float cap = (6.0 + 51.0*core + 24.0*flow + 88.0*curl + 91.0*(body-0.36)) * rise;
  cap += 17.0 * smoothstep(0.41,0.74,fold) * (0.33 + flow);
  float lobes = 1.0 - smoothstep(-13.0, 9.0, h - cap + 0.39*max(lip,0.0));
  float wisps = (1.0 - smoothstep(-10.0,56.0,lip)) * (1.0 - smoothstep(0.0,22.0+curl*18.0,h));
  float shaped = lobes*front*smoothstep(0.30,0.59,body + 0.29*curl + 0.23*(grain-0.5));
  float veil = (1.0 - smoothstep(5.0,67.0,lip)) * floorSpread *
               smoothstep(0.20,0.73,grain + 0.5*curl);
  return (1.18*shaped + 0.013*wisps + 0.060*veil) * smoothstep(-8.0,0.0,h) *
         (1.0-smoothstep(91.0,123.0,r-span)) *
         (1.0-smoothstep(122.0,167.0,h)) * (1.0-smoothstep(315.0,375.0,r));
}

vec3 sampleMushroom(vec3 p, float dt) {
  vec2 column = sampleColumn(p,dt);
  vec2 delta = p.xz - uBlastCenter.xz;
  float r = length(delta);
  float ash = 0.0;
  float activeTime = smoothstep(0.85, 3.1, dt);
  if (activeTime > 0.0 && p.y < 225.0) {
    float surface = sampleGroundH(p.xz);
    float h = p.y - surface;
    float takeover = 0.93 * activeTime * (1.0 - smoothstep(132.0,203.0,p.y));
    // Retain a tapered hot throat feeding the crown, lose the baked low skirt.
    float stem = 1.0 - smoothstep(33.0,110.0,r);
    float fade = 1.0 - smoothstep(44.0,121.0,h);
    column.x *= 1.0 - takeover * fade * (1.0-0.79*stem);
    column.x *= 1.0 - smoothstep(55.0,170.0,r) * takeover * fade;
    ash = takeover * groundSurge(delta,r,surface,h,dt);
  }
  float total = column.x + ash;
  float powder = ash / max(0.0001,total);
  return vec3(total, column.y * (1.0-powder), powder);
}


// Deep saturated blackbody volcanic magma & nuclear fireball ramp
vec3 blackbodyFire(float temp) {
  float t = clamp(temp, 0.0, 2.0);
  vec3 c0 = vec3(0.05, 0.005, 0.001);
  vec3 c1 = vec3(0.92, 0.11,  0.006);
  vec3 c2 = vec3(1.0,  0.40,  0.030);
  vec3 c3 = vec3(1.0,  0.86,  0.38);
  vec3 col = mix(c0, c1, smoothstep(0.06, 0.40, t));
  col = mix(col, c2, smoothstep(0.36, 0.88, t));
  col = mix(col, c3, smoothstep(0.86, 1.55, t));
  return col * (1.0 + 7.2 * pow(t, 1.8));
}

// Sample the snow crest in coordinates moving with the front. The trailing dust
// follows the terrain more slowly, so the two layers separate as the wave travels.
vec2 wallDensity(vec3 p, float thickness, float dt) {
  vec2 rel = p.xz - uBlastCenter.xz;
  float r = length(rel);
  float depth = uWaveRadius - r;
  float ground = sampleGroundH(p.xz);
  float h = p.y - ground;
  if (h < -2.0 || h > 61.0) return vec2(0.0);

  // The upper slopes carry little powder. Avoid a uniform stripe climbing the skyline.
  float cover = 1.0 - smoothstep(49.0, 127.0, ground + 43.0 * (noise3(p * 0.032) - 0.5));
  vec2 radial = rel / max(r, 1.0);
  // Move the sampling domain with the crest. Sampling fixed world noise at
  // front speed would replace the pattern every few frames.
  vec2 run = radial * (390.0 + 4.1 * dt - depth * 0.55);
  float fetch = noise3(vec3(radial * 9.0, dt * 0.21));
  float swell = fbm3(vec3(radial*5.2 + 0.002*rel, dt*0.11 + 12.3));
  float channel = smoothstep(0.18,0.8,0.5*swell + 0.5*fetch);
  float openField = smoothstep(0.4,1.45,dt) * (1.0-smoothstep(4.0,5.04,dt));
  float slope = clamp((ground - sampleGroundH(p.xz - radial*32.0)) / 22.0,-0.65,0.85);
  depth += openField * ((swell-0.5)*39.0 - slope*12.0);
  thickness *= 1.0 + openField*(channel-0.5)*0.46;
  depth += (fetch - 0.5) * 11.0 - smoothstep(25.0, 100.0, ground) * 9.0;

  // Separate the moving mass from its finer texture. Small whorls affect
  // light and opacity, never the position of the outer edge.
  float gust = noise3(vec3(run * 0.032, dt * 0.24 + h * 0.022));
  float roll = cellular(vec3(run * 0.14, h * 0.13 - dt * 1.16) + gust * 1.65);
  vec3 eddy = vec3(run * 0.115, h * 0.063 - dt * 0.57);
  float folds = noise3(eddy + roll * 2.2);
  float fines = noise3(eddy * 2.61 + vec3(8.0, 1.0, -dt) + folds);
  float lobe = cellular(eddy * 3.2 + folds * 1.63);
  float foam = cellular(eddy * 7.7 + 4.1*lobe + fines*1.35);
  float billow = 0.29 * roll + 0.19 * gust + 0.27 * lobe + 0.15 * folds + 0.10 * fines;
  billow += openField * ((foam-0.41)*0.22 + (lobe-0.42)*0.16);
  float nose = depth + 0.57 * h * (1.0 - h / 46.0) + (gust - 0.5) * 9.0 + (roll - 0.5) * 7.0;
  float curl = smoothstep(-7.0, 5.0, nose) * exp(-max(nose - 4.0, 0.0) / (thickness * 0.54));
  float crest = (9.0 + 14.0 * fetch + 21.0 * roll + 7.0 * gust + 5.0 * lobe) * (0.73 + 0.27 * curl) * (0.3 + 0.7 * cover);
  crest *= 1.0 + openField * (0.85*(channel-0.5) + 0.27*slope);
  crest += openField * ((lobe-0.4)*14.0 + 6.0*(foam-0.4));
  crest = clamp(crest,5.0,60.0);
  float powder = curl * (1.0 - smoothstep(crest * 0.29, crest, h)) *
                 (0.32 + 1.15 * smoothstep(0.26, 0.64, billow));
  float wake = smoothstep(-2.0, 9.0, depth) * exp(-max(depth - 8.0, 0.0) / thickness);
  float trailing = fbm3(vec3(run * 0.053, h * 0.062 - dt * 0.29));
  float dust = wake * (1.0 - smoothstep(2.0, 7.0 + 30.0 * trailing, h)) *
               smoothstep(0.1, 0.66, trailing);
  // Where a tongue runs ahead, ribbons of older powder lag behind.
  dust *= 1.0 + openField*(0.62*roll + 0.64*gust - 0.33);
  float plume = smoothstep(0.13,0.88,depth/thickness) *
      smoothstep(0.37,0.75,trailing + 0.34*(roll-0.38)) *
      (1.0-smoothstep(0.0,17.0 + 33.0*lobe,h));
  dust += 0.62*openField*plume;
  float density = (powder * (0.153 + 0.14*openField*(channel-0.5)) + dust * 0.10) * cover * smoothstep(-1.5, 1.1, h);
  density *= 1.0 - smoothstep(1.48, 1.98, depth / thickness);
  float ice = smoothstep(1.0, 11.0, h + (fines - 0.5) * 5.0) * (0.35 + 0.65 * smoothstep(0.22, 0.70, billow));
  ice *= 1.0 - 0.36 * openField * smoothstep(0.2,1.3,depth/thickness);
  return vec2(density, ice);
}

// Premultiplied in-scattering and remaining transmittance for one arc of the shell.
vec4 traceFront(vec2 seg, int count, vec3 rd, float jitter, float thickness, float dt) {
  vec4 light = vec4(0.0, 0.0, 0.0, 1.0);
  float stepLen = (seg.y - seg.x) / float(count);
  float rim = pow(max(0.0, dot(rd, normalize(uBlastCenter - uCamPos))), 5.0);
  float fade = smoothstep(0.0, 58.0, uWaveRadius) * (1.0 - smoothstep(9.25, 10.95, uTime));
  for (int i = 0; i < 76; ++i) {
    if (i >= count || light.a < 0.018) break;
    float t = seg.x + (float(i) + jitter) * stepLen;
    vec3 p = uCamPos + t * rd;
    vec2 sampleAtP = wallDensity(p, thickness, dt);
    if (sampleAtP.x < 0.0004) continue;
    vec3 inward = normalize(vec3(uBlastCenter.x - p.x, 62.0, uBlastCenter.z - p.z));
    float low = wallDensity(p + inward * 9.0, thickness, dt).x;
    float high = wallDensity(p + inward * 15.0 + vec3(0, 14, 0), thickness, dt).x;
    float transmitted = exp(-low * 18.0 - high * 28.0);
    float skylight = exp(-low * 8.5 - high * 18.0);
    vec3 ambient = mix(vec3(0.038, 0.050, 0.063), uAmbientSky * 4.15, skylight);
    vec3 flash = vec3(1.0, 0.48, 0.14) * (uFireGlow + uFlash2) * transmitted * (0.36 + 2.3 * rim);
    vec3 albedo = mix(vec3(0.16, 0.125, 0.11), vec3(0.81, 0.91, 1.0), sampleAtP.y);
    // Let the wave break around a structure instead of obscuring the entire impact.
    float clearing = smoothstep(-96.0, -45.0, p.z) * (1.0 - smoothstep(21.0, 60.0, abs(p.x)));
    // Retain the leading sheet in the clearing so it visibly crosses the road.
    float passage = uWaveRadius - length(p.xz - uBlastCenter.xz);
    float tip = 1.0 - smoothstep(0.0, 14.0, abs(passage + 1.5));
    float behind = dot(p.xz-uBlastCenter.xz,rd.xz);
    float haze = smoothstep(410.0,1100.0,t) * smoothstep(-85.0,155.0,behind);
    float a = 1.0 - exp(-stepLen * sampleAtP.x * fade * mix(0.94, 0.079 + tip * 0.29, clearing));
    a *= exp(-4.2*haze);
    light.rgb += light.a * a * albedo * (ambient + flash);
    light.a *= 1.0 - a;
  }
  return light;
}

void main() {
  vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 wpFar = uInvViewProj * ndc;
  vec3 rd = normalize(wpFar.xyz / wpFar.w - uCamPos);
  vec3 invRd = 1.0 / (rd + sign(rd) * 1e-6);

  float rawDepth = texture(uSceneDepth, vUv).r;
  float sceneDist = linearizeDepth(rawDepth, rd);

  vec3 accumLight = vec3(0.0);
  float T = 1.0;

  float dt = uTime - 2.8;
  if (vUv.x < uLayerStart.x || dt <= 0.01) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float jitter = ign(gl_FragCoord.xy, uFrameIdx);
  if (uQuality > 1.0) {
    jitter = fract(noise3(vec3(mod(gl_FragCoord.xy, 64.0) - 0.5, 37.0)) + float(uFrameIdx) * 0.25);
  }
  vec3 blastOrigin = vec3(18.0, 5.1, -780.0);

  // Composite the opposite arc behind the central plume. The first intersection
  // can be an exit if the observer is inside the cylinder.
  vec4 distantWall = vec4(0.0, 0.0, 0.0, 1.0);
  if (vUv.x >= uLayerStart.y && uWaveRadius > 0.0 && uTime < 10.95) {
    float thickness = mix(26.0, 48.0, min(uWaveRadius / 850.0, 1.0));
    vec2 nearArc, farArc;
    intersectCylShell(uCamPos.xz, rd.xz, blastOrigin.xz,
        max(0.0, uWaveRadius - thickness * 3.25), uWaveRadius + 57.0,
        sceneDist, nearArc, farArc);
    for (int arc = 0; arc < 2; ++arc) {
      vec2 seg = arc == 0 ? nearArc : farArc;
      if (seg.y <= seg.x || T < 0.02) continue;
      if (abs(rd.y) > 0.00001) {
        vec2 slab = (vec2(-25.0, 216.0) - uCamPos.y) / rd.y;
        seg.x = max(seg.x, min(slab.x, slab.y));
        seg.y = min(seg.y, max(slab.x, slab.y));
      }
      if (seg.y - seg.x < 0.5) continue;
      // A fixed sample lattice stretches with the shell, without re-spacing
      // every ray when its length crosses an integer multiple of a step.
      int steps = uQuality > 1.0 ? 76 : int(mix(21.0, 34.0, uQuality));
      vec4 layer = traceFront(seg, steps, rd, jitter, thickness, dt);
      if (arc == 1) {
        distantWall.rgb += distantWall.a * layer.rgb;
        distantWall.a *= layer.a;
      } else {
        accumLight += T * layer.rgb;
        T *= layer.a;
      }
    }
  }

  // B) GLASSY WILSON CONDENSATION DOME (Phase 3 early: dt = 0.25..3.5s)
  // =========================================================================
  if (vUv.x >= uLayerStart.y && dt > 0.25 && dt < 3.6 && T > 0.03) {
    float wLife = smoothstep(0.25, 0.60, dt) * (1.0 - smoothstep(1.8, 3.5, dt));
    float wRad = 52.0 + dt * 108.0;
    vec3 wCenter = vec3(18.0, 5.0 + wRad * 0.22, -780.0);
    vec3 oc = uCamPos - wCenter;
    float b = dot(oc, rd);
    float c = dot(oc, oc) - wRad * wRad;
    float disc = b * b - c;
    if (disc > 0.0) {
      float tHit = -b - sqrt(disc);
      if (tHit > 1.0 && tHit < sceneDist) {
        vec3 hp = uCamPos + rd * tHit;
        if (hp.y > sampleGroundH(hp.xz) + 1.0) {
          vec3 wn = normalize(hp - wCenter);
          float rim = pow(1.0 - abs(dot(wn, rd)), 1.75);
          float wisp = fbm3(hp * 0.016 + vec3(0.0, -dt * 0.4, 0.0));
          float veil = smoothstep(1.0, 26.0, hp.y - sampleGroundH(hp.xz)) * smoothstep(0.0, 0.40, abs(dot(wn, rd))) * smoothstep(1.0, 46.0, sceneDist - tHit);
          wisp += (fbm3(hp * 0.074 + wn * dt) - 0.5) * 0.58;
          float wAlpha = wLife * veil * (0.035 + 0.59 * rim) * smoothstep(0.25, 0.77, wisp);
          vec3 wCol = mix(vec3(0.58, 0.72, 0.90), vec3(1.0, 0.76, 0.44), clamp(uFireGlow * 0.70 + uFlash2, 0.0, 1.0)) * 1.35;
          accumLight += T * wCol * wAlpha;
          T *= (1.0 - wAlpha);
        }
      }
    }
  }

  // =========================================================================
  // C) 2-LEVEL SPARSE VOXEL OPENVDB BRICKMAP MUSHROOM CLOUD (cloud_brickmap.bin!)
  // =========================================================================
  if (T > 0.02) {
    float growth = ignitionScale(dt);
    vec3 lo = mix(ignitionOrigin(), uVolMin, growth);
    vec3 hi = mix(ignitionOrigin(), uVolMax, growth);
    vec2 boxHit = intersectAABB(uCamPos, invRd, lo, hi);
    float tStart = boxHit.x;
    float tEnd   = min(boxHit.y, sceneDist);

    if (tEnd > tStart + 0.5) {
      float uT = clamp(dt / 13.7, 0.0, 1.0);
      int nSteps = uQuality > 1.0 ? 176 : int(mix(40.0, 64.0, uQuality));
      float stepLen = (tEnd - tStart) / float(nSteps);
      float tCur = tStart + stepLen * jitter;

      vec3 keyL = normalize(vec3(-0.65, 0.57, 0.19));
      float cosT = dot(rd, keyL);
      float phaseSky = 0.25 / 3.14159 * (1.0 + 0.45 * cosT);
      // Core glow cools naturally over time so finale column is dark smoky charcoal with deep recessed embers!
      float firePulse = (0.57 + 0.77 * exp(-dt * 0.22)) * (0.94 + 0.06 * sin(dt * 3.5));

      for (int i = 0; i < 176; i++) {
        if (i >= nSteps || T < 0.015) break;
        vec3 p = uCamPos + rd * tCur;
        vec3 mh = sampleMushroom(p, dt);
        float dens = mh.x;
        float heat = mh.y;

        if (dens > 0.008) {
          // 4-step directional self-shadowing (towards upper polar sky AND inner incandescent throat!)
          // Produces deep 3D occlusion between overlapping base-surge pillows & rolling cap lobes!
          float skyOpt = 0.0;
          vec3 corePos = vec3(18.0, mix(49.0, 245.0, pow(uT, 0.72)), -780.0);
          vec3 toCore  = normalize(corePos - p);
          float coreOpt = 0.0;
          for (int s = 1; s <= 4; s++) {
            float sd = 0.6 + float(s * s) * 2.7;
            skyOpt  += sampleMushroom(p + keyL * sd, dt).x;
            coreOpt += sampleMushroom(p + toCore * (sd * 0.72), dt).x;
          }

          float tauSky = skyOpt * 1.17;
          float multiSky = exp(-tauSky) + 0.21 * exp(-tauSky * 0.42);
          float powder = 1.0 - 0.62 * exp(-dens * 4.0);
          float under = smoothstep(-0.45, 0.55, -toCore.y);
          float bounce = (exp(-coreOpt * 0.64) + 0.065 * under) * exp(-length(p - corePos) * 0.006);
          vec3 sky = vec3(0.108, 0.13, 0.16) * (multiSky * powder + 0.12 * phaseSky);
          vec3 reflected = vec3(1.0, 0.245, 0.053) * bounce * (0.65 + uFlash2 * 4.5) * firePulse;
          float earlyBoost = 1.0 + uFlash1 * 4.2 + uFlash2 * 2.2;
          vec3 emission = blackbodyFire(heat * firePulse * 0.95) * earlyBoost * smoothstep(0.06, 0.30, heat);
          float basin = 1.0 - smoothstep(46.0, 115.0, p.y);
          float body = smoothstep(0.03, 1.14, dens);
          vec3 col = (sky + reflected) * (0.72 + 0.48 * body) * (1.0 - basin * 0.61) + emission;
          col += vec3(1.0,0.24,0.035) * basin * firePulse * (0.3 + heat) *
                 exp(-length(p.xz-corePos.xz)*0.008 - coreOpt * 0.54);
          // Low dust catches cold skylight along the top and warm spill
          // from the throat behind it. Keep the floor darker than the rim.
          float reach = length(p.xz - uBlastCenter.xz);
          float warmth = exp(-reach*0.0065) * (0.40 + 0.6*firePulse);
          float edgeLight = exp(-tauSky*3.1) + 0.18*exp(-tauSky*0.66);
          vec3 ashSky = mix(vec3(0.119,0.106,0.098),vec3(0.25,0.27,0.31),
                            smoothstep(0.0,83.0,p.y)) * (0.043 + 1.13*edgeLight);
          vec3 ashFire = vec3(1.0,0.345,0.085) * (0.016 + 1.62*bounce + 0.27*edgeLight) * warmth;
          float contact = smoothstep(1.0,42.0,p.y - sampleGroundH(p.xz));
          ashSky *= 0.22 + 0.78*contact;
          ashFire *= 0.18 + 0.82*contact;
          ashFire += vec3(1.0,0.225,0.024) * 0.49 * exp(-reach*0.012) *
                     contact * (0.15+1.6*edgeLight) * firePulse;
          col = mix(col,(ashSky + ashFire) * (0.36 + 0.64*powder),mh.z);
          float dist = tCur;
          float haze = 1.0 - exp(-dist * 0.00011);
          vec3 hazeCol = vec3(0.038, 0.062, 0.118) + vec3(0.28, 0.10, 0.025) * uFireGlow * 0.28;
          col = mix(col, hazeCol, haze * (1.0 - clamp(heat * 0.85, 0.0, 0.90)));

          float sigma = dens * 0.285 / growth;
          float stepT = exp(-sigma * stepLen);
          vec3 integ = col * (1.0 - stepT);
          accumLight += T * integ;
          T *= stepT;
        }
        tCur += stepLen;
      }
    }
  }

  fragColor = vec4(accumLight + T * distantWall.rgb, T * distantWall.a);
}
`;

// =============================================================================
// 3. TEMPORAL REPROJECTION + NEIGHBORHOOD CLAMPING (butter-smooth jitter removal!)
// =============================================================================
const VOL_REPROJ_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uCurrVol;
uniform sampler2D uHistVol;
uniform highp sampler2D uSceneDepth;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform float uBlendAlpha; // 0.28 during smooth motion, 1.0 on camera cut / scrub!

out vec4 fragColor;

void main() {
  vec4 curr = texture(uCurrVol, vUv);
  if (uBlendAlpha >= 0.99) {
    fragColor = curr;
    return;
  }

  // Reproject approximate volumetric depth (use scene depth capped at 780m for mushroom plane!)
  float rawD = texture(uSceneDepth, vUv).r;
  float projD = rawD >= 0.9999 ? 0.9992 : rawD;
  vec4 clip = vec4(vUv * 2.0 - 1.0, projD * 2.0 - 1.0, 1.0);
  vec4 wp = uInvViewProj * clip;
  vec4 prevClip = uPrevViewProj * (wp / wp.w);
  vec2 prevUv = (prevClip.xy / prevClip.w) * 0.5 + 0.5;

  if (any(lessThan(prevUv, vec2(0.002))) || any(greaterThan(prevUv, vec2(0.998)))) {
    fragColor = curr;
    return;
  }

  // 3x3 neighborhood AABB clamp prevents ghosting during fast shockwave expansion & camera recoil!
  vec2 tx = 1.0 / vec2(textureSize(uCurrVol, 0));
  vec4 nMin = curr, nMax = curr;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec4 s = texture(uCurrVol, vUv + vec2(x, y) * tx);
      nMin = min(nMin, s);
      nMax = max(nMax, s);
    }
  }
  vec4 hist = clamp(texture(uHistVol, prevUv), nMin, nMax);
  fragColor = mix(hist, curr, uBlendAlpha);
}
`;

// =============================================================================
// 4. DEPTH-AWARE BILATERAL UPSAMPLE COMPOSITE (crisp zero-halo tree & cabin edges!)
// =============================================================================
const VOL_COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uVolTex;
uniform highp sampler2D uSceneDepth;
uniform vec2 uVolSize;

out vec4 fragColor;

void main() {
  float centerD = texture(uSceneDepth, vUv).r;
  vec2 tx = 1.0 / uVolSize;
  vec2 baseUv = (floor(vUv * uVolSize - 0.5) + 0.5) * tx;
  vec2 f = clamp(fract(vUv * uVolSize - 0.5), 0.0, 1.0);

  vec4 sum = vec4(0.0);
  float wSum = 0.0;

  for (int y = 0; y <= 1; y++) {
    for (int x = 0; x <= 1; x++) {
      vec2 suv = baseUv + vec2(float(x), float(y)) * tx;
      float sD = texture(uSceneDepth, suv).r;
      float bilin = (x == 0 ? (1.0 - f.x) : f.x) * (y == 0 ? (1.0 - f.y) : f.y);
      // Strong depth-edge weight prevents distant mushroom/shock wall leaking across foreground spruce needles!
      float wDepth = exp(-abs(sD - centerD) * 950.0);
      float w = bilin * (wDepth + 0.002);
      sum += texture(uVolTex, suv) * w;
      wSum += w;
    }
  }
  vec4 vol = sum / max(wSum, 1e-5);
  // Premultiplied alpha blending: out = vol.rgb + dst * vol.a (GL_ONE, GL_SRC_ALPHA)
  fragColor = vol;
}
`;

// Deterministic periodic 3D noise. Created once per context, shared by the wall and plume.
const NOISE_BYTES = 2 * 64 ** 3;
function makeNoiseVolume(gl) {
  const values = new Uint8Array(NOISE_BYTES);
  let seed = 0x7d931def;
  for (let i = 0; i < values.length; i+=2) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    values[i] = seed >>> 24;
  }
  // G stores a periodic cellular field. Splat the nearest seed distance into
  // a wrapped 8x8x8 lattice so sampling a rolling lobe costs one trilinear tap.
  let k = 0;
  const jitter = () => values[(k++) * 2] / 255 * 6 - 3;
  for (let z=4; z<64; z+=8) for (let y=4; y<64; y+=8) for (let x=4; x<64; x+=8) {
    const cx = x+jitter(), cy = y+jitter(), cz = z+jitter();
    for (let w=z-10; w<=z+10; w++) for (let v=y-10; v<=y+10; v++) {
      const row = ((w & 63) * 64 + (v & 63)) * 64;
      const d2 = (w-cz)**2 + (v-cy)**2;
      if (d2 >= 49) continue;
      for (let u=x-10; u<=x+10; u++) {
        const i = 2 * (row + (u & 63)) + 1;
        const value = 255 - 36 * Math.sqrt(d2 + (u-cx)**2);
        if (value > values[i]) values[i] = value;
      }
    }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, 64, 64, 64, 0, gl.RG, gl.UNSIGNED_BYTE, values);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_3D, null);
  return tex;
}

export class VolumetricSystem {
  constructor(gl) {
    this.gl = gl;
    this.noiseTex = makeNoiseVolume(gl);
    this.skyProg = compileProgram(gl, FULLSCREEN_VS, SKY_FS, "sky");
    this.rayProg = compileProgram(gl, FULLSCREEN_VS, VOL_RAY_FS, "volRay");
    this.reprojProg = compileProgram(gl, FULLSCREEN_VS, VOL_REPROJ_FS, "volReproj");
    this.compProg = compileProgram(gl, FULLSCREEN_VS, VOL_COMPOSITE_FS, "volComp");
    this.emptyVao = gl.createVertexArray();

    this.halfW = 0;
    this.halfH = 0;
    this.frameIdx = 0;
    this.histIdx = 0;
    this.lastTime = -999;

    this.rawTex = null; this.rawFbo = null;
    this.histTex = [null, null]; this.histFbo = [null, null];
    this.vramBytes = 0;
  }

  resize(fullW, fullH, scale = 0.5) {
    const gl = this.gl;
    const hw = Math.max(64, Math.floor(fullW * scale));
    const hh = Math.max(64, Math.floor(fullH * scale));
    if (hw === this.halfW && hh === this.halfH) return;
    this.halfW = hw;
    this.halfH = hh;

    const makeRT = () => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, hw, hh, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo };
    };

    if (this.rawTex) {
      gl.deleteTexture(this.rawTex); gl.deleteFramebuffer(this.rawFbo);
      for (let i = 0; i < 2; i++) { gl.deleteTexture(this.histTex[i]); gl.deleteFramebuffer(this.histFbo[i]); }
    }

    const r = makeRT();
    this.rawTex = r.tex; this.rawFbo = r.fbo;
    for (let i = 0; i < 2; i++) {
      const h = makeRT();
      this.histTex[i] = h.tex; this.histFbo[i] = h.fbo;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.vramBytes = NOISE_BYTES + 3 * hw * hh * 8; // 3x RGBA16F
    this.lastTime = -999;
  }

  renderSky(cam, ws) {
    const gl = this.gl;
    gl.useProgram(this.skyProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.skyProg, "uInvViewProj"), false, cam.invViewProj);
    gl.uniform3fv(gl.getUniformLocation(this.skyProg, "uCamPos"), cam.pos);
    gl.uniform3fv(gl.getUniformLocation(this.skyProg, "uBlastCenter"), ws.blastCenter);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, "uTime"), ws.t);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, "uFlash1"), ws.flash1);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, "uFlash2"), ws.flash2);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, "uFireGlow"), ws.fireballGlow);
    gl.uniform1f(gl.getUniformLocation(this.skyProg, "uCloudShadow"), ws.cloudShadow);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  renderVolumetrics(cam, ws, brickmap, sceneDepthTex, terrainHeightTex, hmapBounds, camWaveT, hdrFbo, fullW, fullH, quality = 1.0, edges = null) {
    const gl = this.gl;
    this.frameIdx++;

    // Monumental world-space AABB for our 2-level sparse brickmap mushroom cloud (wider XZ canopy + valley base surge!)
    const volMin = [18.0 - 395.0, ws.blastY - 12.0, -780.0 - 395.0];
    const volMax = [18.0 + 395.0, ws.blastY + 578.0, -780.0 + 395.0];

    // 1) Half-Res Volumetric Raymarch Pass -> rawFbo
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rawFbo);
    gl.viewport(0, 0, this.halfW, this.halfH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    gl.useProgram(this.rayProg);
    const plume = edges?.plume ?? 0, front = edges?.front ?? 0;
    gl.uniform2f(gl.getUniformLocation(this.rayProg, "uLayerStart"), plume, front);
    if (plume !== this.prevPlume || front !== this.prevFront) this.lastTime = -999;
    this.prevPlume = plume;
    this.prevFront = front;
    gl.uniformMatrix4fv(gl.getUniformLocation(this.rayProg, "uInvViewProj"), false, cam.invViewProj);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uCamPos"), cam.pos);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uNear"), cam.near);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uFar"), cam.far);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uSceneDepth"), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, brickmap.indirTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uIndirTex"), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, brickmap.poolTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uPoolTex"), 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, terrainHeightTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uTerrainHeightTex"), 3);
    gl.uniform4f(gl.getUniformLocation(this.rayProg, "uHmapBounds"), hmapBounds.minX, hmapBounds.maxX, hmapBounds.minZ, hmapBounds.maxZ);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_3D, this.noiseTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uNoise"), 4);

    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uPoolDims"), brickmap.poolDims);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uNumKf"), brickmap.numKf);
    const blend = plumeBlend(brickmap.motion, (ws.t - 2.8) / 13.7);
    gl.uniform4iv(gl.getUniformLocation(this.rayProg, "uFrames"), blend.frames);
    gl.uniform4fv(gl.getUniformLocation(this.rayProg, "uWeights"), blend.weights);
    gl.uniform2f(gl.getUniformLocation(this.rayProg, "uPlumeSize"), blend.shape[0], blend.shape[1]);
    gl.uniform4fv(gl.getUniformLocation(this.rayProg, "uRegister[0]"), blend.transform);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uVolMin"), volMin);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uVolMax"), volMax);

    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uTime"), ws.t);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uWaveRadius"), ws.waveRadius);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uCamWaveT"), camWaveT);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uBlastCenter"), ws.blastCenter);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uFlash1"), ws.flash1);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uFlash2"), ws.flash2);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uFireGlow"), ws.fireballGlow);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uKeyDir"), ws.keyDir);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uKeyColor"), ws.keyColor);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uAmbientSky"), ws.ambientSky);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uFrameIdx"), this.frameIdx);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uQuality"), quality);

    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2) Temporal Reprojection Pass -> histFbo[next]
    const prevIdx = this.histIdx;
    const nextIdx = 1 - prevIdx;
    const timeJump = Math.abs(ws.t - this.lastTime) > 0.14;
    const blendAlpha = quality > 1 || timeJump ? 1.0 : 0.34;
    this.lastTime = ws.t;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.histFbo[nextIdx]);
    gl.viewport(0, 0, this.halfW, this.halfH);
    gl.useProgram(this.reprojProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.rawTex);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uCurrVol"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.histTex[prevIdx]);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uHistVol"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uSceneDepth"), 2);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.reprojProg, "uInvViewProj"), false, cam.invViewProj);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.reprojProg, "uPrevViewProj"), false, cam.prevViewProj);
    gl.uniform1f(gl.getUniformLocation(this.reprojProg, "uBlendAlpha"), blendAlpha);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.histIdx = nextIdx;

    // 3) Depth-Aware Bilateral Upsample Composite onto Full-Res HDR FBO!
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdrFbo);
    gl.viewport(0, 0, fullW, fullH);
    gl.enable(gl.BLEND);
    // Volumetric buffer stores premultiplied radiance (rgb) and transmittance (a):
    // result = vol.rgb + dst.rgb * vol.a
    gl.blendFunc(gl.ONE, gl.SRC_ALPHA);

    gl.useProgram(this.compProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.histTex[nextIdx]);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uVolTex"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uSceneDepth"), 1);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uVolSize"), this.halfW, this.halfH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.disable(gl.BLEND);
  }
}
