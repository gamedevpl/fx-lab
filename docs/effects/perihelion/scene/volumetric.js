import { valleyGLSL, driftGLSL } from "./valley.js";
import { fireGLSL, fireSites } from "./flame.js";
import { sampleWakeGLSL } from "./wake.js";
// Polar sky, sparse plume and terrain-following snow shell.
// Interactive rendering uses temporal reprojection. The offline camera
// accumulates several subpixel samples over a finite shutter interval.

import { plumeFlowGLSL } from "./flow.js";
import { plumeAge, plumeBlend, plumeProgress, plumeBounds } from "./plume-motion.js";
import { compileProgram } from "./shaders.js";
import { WORLD, smoothstep, waveAge, waveAgeGLSL } from "./terrain.js";

// The same front that lifts the snow leaves a short-lived volume of
// condensate behind it. The shell opens at the top as the column rises.
export function wilsonEnvelope(waveRadius) {
  const age = waveAge(waveRadius);
  const opening = smoothstep(1.63,3.22,age);
  const density = smoothstep(1.035,1.675,age) * (1-smoothstep(2.16,3.23,age));
  const radius = Math.max(1,waveRadius) * (.694-.118*opening);
  const height = 102 + 95*smoothstep(.86,1.68,age) - 31*opening;
  return [radius, height, opening, density];
}

// At the foot of the plume nearly every ray can encounter lit dust.
// Keep the history at its normal size. Only the raw pass uses a smaller
// viewport in motion. At rest, spread a full-detail sample over frames.
export function cloudTracePlan(cam, time, quality, width, height, still) {
  const full = { width, height, rows: height, preview: false };
  if (quality > 1 || time <= WORLD.DET_TIME ||
      (cam.mode !== "free" && cam.mode !== "orbit")) return full;

  const distance = Math.hypot(cam.pos[0] - WORLD.BLAST_X, cam.pos[2] - WORLD.BLAST_Z);
  const span = distance * Math.tan(cam.fovDeg * Math.PI / 360);
  if (span > 520 && distance > 800) return full;
  if (still) {
    full.rows = Math.max(1, Math.min(height, Math.floor(36000 / width)));
    return full;
  }
  const rays = span < 300 ? 96000 : 160000;
  const scale = Math.min(1, Math.sqrt(rays / (width * height)));
  const w = Math.max(1, Math.floor(width * scale));
  const h = Math.max(1, Math.floor(height * scale));
  return { width: w, height: h, rows: h, preview: true };
}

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

  // A higher, wind-streaked layer remains visible above the low deck.
  if (uCamPos.y > 220.0 && rd.y > .025) {
    vec2 high = uCamPos.xz + rd.xz*((1180.0-uCamPos.y)/rd.y);
    float cirrus = fbmCloud(high*vec2(.00073,.00165)+vec2(.007*uTime,5.));
    float opacity = smoothstep(220.,410.,uCamPos.y)*smoothstep(.025,.20,rd.y);
    vec3 veil = mix(vec3(.016,.03,.066),vec3(.17,.21,.29),cirrus);
    sky = mix(sky,veil,opacity*smoothstep(.22,.84,cirrus)*.72);
  }

  // Backtrace the underside of the overcast as the column displaces it.
  if (rd.y > 0.010) {
    // Ease out of the underside when flying above the cloud deck.
    float tDeck = max(40.,381.0 - uCamPos.y) / rd.y;
    if (tDeck > 0.0 && tDeck < 8500.0) {
      vec3 cp = uCamPos + rd * tDeck;
      vec2 rel = cp.xz - vec2(18.0, -780.0);
      float rBlast = length(rel);

      vec2 turn = rel/max(rBlast,1.0);
      vec2 tangent = vec2(-turn.y,turn.x);
      float sector = vnoise(turn*3.1+vec2(.17,.57));
      float delayed = max(0.0,dt-1.6*sector);
      float clearance = smoothstep(2.4,14.7,delayed);
      float punchR = (325.0+146.0*sector)*clearance;
      float breakUp = fbmCloud(cp.xz*.0033+turn*sector);
      float arc = (rBlast+122.0*(breakUp-.5)-delayed*127.0)/107.0;
      float ringWave = exp(-arc*arc)*smoothstep(0.6,2.1,delayed);
      float slip = exp(-rBlast*.00151);
      vec2 push = turn*(clearance*(236.0+breakUp*185.0)+ringWave*61.0);
      push += tangent*(sector-.47)*290.0*clearance;
      vec2 adv = (cp.xz-push*slip)*.0016+vec2(uTime*.0022,-uTime*.0011);
      float cBase = fbmCloud(adv);
      float cFine = fbmCloud(adv * 6.8 + vec2(cBase * 3.15, -cBase * 2.85));
      rBlast += (cFine - 0.5) * 220.0;
      float cloudCov = smoothstep(0.14, 0.64, cBase * 0.65 + cFine * 0.45 + ringWave * 0.23);

      // A ragged opening follows the updraft.
      float partHole = smoothstep(punchR * 0.57, punchR * 1.24 + 20.0, rBlast);
      cloudCov *= mix(1.0, partHole, smoothstep(2.0, 5.8, dt) * 0.79);

      // Transmitted light falls away across the whole deck.
      float lightFall = exp(-rBlast * 0.00135);
      float rimGlow = exp(-max(0.0,rBlast)*.00285)*smoothstep(1.4,4.6,dt)*(.35+1.35*breakUp);
      float underLit  = (uFlash1*2.8+uFlash2*2.4)*(.25+1.65*lightFall)+uFireGlow*(.14*lightFall+rimGlow*.91);

      float ripples = fbmCloud(adv * 19.0 + turn * (cFine * 6.1 - uTime * 0.08));
      float vapor = 0.7 * cFine + 0.30 * ripples;
      float thickness = smoothstep(0.27, 0.69, vapor * 0.74 + cBase * 0.26);
      float rim = smoothstep(0.4, 0.67, vapor) - smoothstep(0.53, 0.88, vapor);
      underLit += rim * rimGlow * smoothstep(6.6,9.0,dt)*.32*(1.0-smoothstep(9.0,16.0,dt));
      vec3 darkDeck = mix(vec3(0.010, 0.020, 0.044), vec3(0.058, 0.095, 0.165), 1.0 - thickness);
      vec3 goldDeck = mix(vec3(0.95, 0.25, 0.025), vec3(1.0, 0.76, 0.30), clamp(rimGlow * 0.65 + uFlash1 * 0.55, 0.0, 1.0));
      vec3 cloudCol = darkDeck + goldDeck * underLit * (0.16 + 1.15 * (1.0 - thickness * 0.62));

      // Grazing light in the torn ceiling. The inner rim rolls away from the rising column.
      float lift = smoothstep(3.0, 7.0, dt);
      float boil = fbmCloud(adv * 12.5 + 2.4 * ripples - turn * dt * 0.32);
      float wall = rBlast + 138.0 * (boil - 0.5) - punchR;
      float litLip = exp(-abs(wall)*.011)*lift*smoothstep(.23,.72,breakUp+.28*(ripples-.5));
      vec3 reflected = mix(vec3(0.27,0.27,0.36),vec3(1.0,0.32,0.095),0.56+0.38*rim);
      float dusk = smoothstep(4.4, 10.1, dt);
      cloudCol += litLip * reflected * (0.016 + .68 * boil * boil) * (1.0-0.67*dusk);
      // Let blue sky show through individual gaps after the rim cools.
      float openSky = smoothstep(7.7,16.3,delayed)*smoothstep(.26,.65,breakUp);
      cloudCov = max(cloudCov,smoothstep(-125.0,-18.0,wall)*lift*(1.0-.76*openSky));
      cloudCol += vec3(.16,.18,.23)*ringWave*rim*(.34+thickness);
      cloudCol = mix(cloudCol,darkDeck*(.76+rim*.9),openSky*.77);
      sky += vec3(0.008,0.018,0.045) * (1.0 - partHole) * lift;
      float horizonFade = smoothstep(0.010, 0.11, rd.y) * (1.0 - smoothstep(5750.0, 8500.0, tDeck));
      sky = mix(sky, cloudCol, cloudCov * horizonFade * .99 * (1.-smoothstep(305.,412.,uCamPos.y)));
    }
  }

  // Downward rays beyond the terrain far clip meet the same distant haze.
  float below = smoothstep(.0,.075,-rd.y);
  fragColor = vec4(mix(sky,horizon*(1.-uCloudShadow*.35),below),1.0);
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
uniform float uPlumeAge;
uniform vec2 uPlumeSize;
uniform vec2 uIncandescence; // white interior, rolling underside
uniform vec3 uVolMin;        // World-space AABB min of mushroom volume
uniform vec3 uVolMax;        // World-space AABB max of mushroom volume

// Exact baked 512x512 terrain heightmap texture (matches terrainH triangles to <0.15m everywhere!)
uniform highp sampler2D uTerrainHeightTex;
uniform sampler2D uGrove;
uniform vec4 uHmapBounds;    // (minX, maxX, minZ, maxZ)

uniform float uTime;
uniform float uPowderRadius;
${valleyGLSL}
${driftGLSL}
uniform vec4 uWilson; // radius, height, opening, density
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
uniform bool uInspect;
uniform bool uPreview;
uniform float uQuality;      // 1.0 = ultra, 0.65 = medium

layout(location=0) out vec4 fragColor; // radiance + transmittance
layout(location=1) out float plumeDistance;

// Interleaved Gradient Noise (Jimenez) for ultra-clean temporal-reprojected ray jitter
float ign(vec2 px, int frame) {
  vec2 p = px + float(frame & 15) * vec2(5.588238, 7.123456);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// A single filtered lookup replaces eight hashes for each octave.
uniform sampler3D uNoise;
${sampleWakeGLSL}
${waveAgeGLSL}
${plumeFlowGLSL}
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
  // Follow the measured roll centre instead of rotating about a fixed height.
  float radius = 0.83 * uPlumeSize.x;
  float mid = 0.94 * uPlumeSize.y;
  vec2 q = vec2(r - radius, (y - mid) * 0.75);
  float cap = smoothstep(0.14, 0.46, y);
  float spin = 1.72 * phase + 0.49 * smoothstep(0.6, 5.2, dt);
  // Confine circulation to a tube. Turning the whole axis through half
  // a revolution pinches many probes onto one radius above the crown.
  float tube = (1.0-smoothstep(0.04,0.265,length(q)))*smoothstep(0.0,0.125,r);
  // Keep rotation local to each fold. A global radial turn makes the
  // underside slide across the entire cap like a single belt.
  float offset = dot(axis,vec2(4.9,3.8));
  float angle = spin*tube*cap*(0.29+0.083*sin(3.7*offset+dt*0.42));
  float c = cos(angle), s = sin(angle);
  vec2 back = mat2(c, s, -s, c) * q;
  float width = 1.0 / (0.91 + 1.74 * uPlumeSize.x) - 0.05 * base;
  float advect = (back.x - q.x) * smoothstep(0.0, 0.17, r);
  vec2 xz = axis * width + axis / max(0.01, r) * max(-r*0.29,advect);
  // Follow the measured lift even in the fast first few frames.
  float column = (1.0-smoothstep(0.031,0.145,r))*smoothstep(0.0,0.12,y);
  // Smoke in the centre rises past slower, recirculating flanks.
  float cell = noise3(vec3(axis*9.4,y*3.6-dt*.051))-.5;
  float rise = -.63*(uPlumeSize.y-.13)-dt*(.005+.006*column);
  rise += (.019*cell-.003*dt*cell)*column;
  xz += (axis.yx*vec2(-1,1))*(.063*sin(y*13.0+offset*2.0-dt*.43))*column;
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
  uvw.y *= 1.0 + top * (0.085 * smoothstep(1.5,3.8,dt) - 0.083*smoothstep(3.2,9.0,dt) - late*0.045);
  // Keep the emerging cap coupled to the ignition, then stretch the stem.
  float release = smoothstep(.8,2.4,dt)*(1.0-smoothstep(2.4,5.6,dt));
  uvw.y *= 1.0 + release*.092;
  float age = smoothstep(0.65, 5.2, dt);
  float foot = 1.0 - smoothstep(0.11, 0.30, uvw.y);
  if (foot > 0.0) {
    uvw.y -= foot * (sampleGroundH(wp.xz) - uVolMin.y - 12.0) / (uVolMax.y - uVolMin.y);
  }
  vec2 axis = uvw.xz - 0.5;
  // Pull the flanks out and turn them under the cap, leaving a narrow feed
  // at the foot. The same transform moves the channels used for lighting.
  float crownY = uPlumeSize.y;
  float crown = smoothstep(1.45, 7.4, dt);
  float lift = uvw.y - crownY*0.84;
  float shoulder = exp(-lift*lift*32.0) * smoothstep(0.08,0.28,uvw.y);
  float flare = smoothstep(0.18, 0.76, length(axis) / uPlumeSize.x);
  float sweep = shoulder * crown * flare;
  // Lobes rise at unequal rates. Pull the inner contour up and turn the
  // outer shoulder down through the same coordinates as the hot interior.
  float relativeR = length(axis)/max(0.055,uPlumeSize.x);
  float rim = smoothstep(0.71,1.56,relativeR);
  float bulge = noise3(vec3(axis*8.6,uvw.y*2.7-dt*0.139))-0.5;
  float rollZone = crown*smoothstep(0.17,0.44,uvw.y);
  uvw.y += rollZone*(0.036*(rim-0.53)+0.075*bulge-0.045*axis.x);
  uvw.xz += axis*rollZone*(0.027+0.098*bulge);
  uvw.x -= 0.019*rollZone;
  uvw.y += crown * smoothstep(0.20,0.45,uvw.y) * lift * 0.055 + 0.017*sweep;
  uvw.xz -= axis * (0.076*sweep);
  uvw.x += 0.019*shoulder * age * (0.5-smoothstep(-0.15,0.1,axis.y));
  float seedHeat = 1.0 - smoothstep(0.70, 1.88, dt);
  float cap = smoothstep(0.19, 0.48, uvw.y) * age;
  vec4 flow = readFlow(uvw,dt);
  // Don't stretch small eddies along high velocity gradients at the rim.
  vec3 carry = flow.xyz*(.006+.012*age)/(1.0+.45*length(flow.xyz));
  uvw -= carry;
  // Advect details up the shaft in world space. Independently curving
  // filaments cross the join between the baked core and the dust field.
  float shaft = smoothstep(2.4,6.6,dt)*(1.0-smoothstep(0.24,0.48,uvw.y))*
                (1.0-smoothstep(.073,.20,length(axis)));
  // Broad plumes entrain slower pockets of air. Break up the stripes
  // with lateral curls moving at different speeds on either side.
  vec3 local = wp-origin;
  float shaftAge = max(0.0,uTime-5.2);
  vec3 feeder = local*vec3(.023,.026,.023);
  feeder.y -= shaftAge*(.18+.081*cos(local.x*.024+local.z*.011));
  vec2 meander = vec2(noise3(feeder),noise3(feeder+17.1))-.5;
  float bend = sin(local.y*.038+meander.y*2.6-shaftAge*.58);
  uvw.xz += shaft*(meander*.048+vec2(.012,-.009)*bend);
  uvw.y += shaft*(meander.x*.038+.017*bend);
  float altitude = (samplePos.y-uVolMin.y)/(uVolMax.y-uVolMin.y);
  vec3 flowCoord = plumeCoordinates(axis-.36*carry.xz,mix(uvw.y,altitude,.65*age),dt);
  flowCoord += shaft*vec3(meander.x,bend*.37,meander.y)*.319;
  vec3 curl = vec3(noise3(flowCoord), noise3(flowCoord + 9.4), noise3(flowCoord - 7.1)) - 0.5;
  float swirl = noise3(flowCoord * 2.7 + curl * 1.2) - 0.5;
  vec3 folds = flowCoord * 6.7 + curl * 2.6 + swirl * 2.1;
  float billows = noise3(folds) - 0.5;
  float eddies = noise3(folds * 2.5 + billows * 1.8) - 0.5;
  billows += eddies * 0.40 + (noise3(folds * 5.2 + eddies) - 0.5) * 0.18;
  uvw.y += (billows + swirl) * (0.023 + foot * 0.036);
  uvw.xz += vec2(billows - swirl, billows + swirl) * (0.022 + 0.022 * foot);
  uvw.xz -= axis * ((0.048 + 0.095 * late) * cap + 0.19 * (1.0 - age) + 0.12 * foot * age);
  uvw.x -= 0.042 * cap * dt / 13.7;
  uvw.y *= 1.13 + 0.09 * (1.0 - age);
  uvw += (curl + swirl * 0.38) * vec3(0.083, 0.117, 0.086) * (0.32 + age * 0.68);
  if (any(lessThan(uvw, vec3(0.001))) || any(greaterThan(uvw, vec3(0.999)))) return vec2(0.0);

  vec2 field = vec2(0.0);
  for (int j = 0; j < 4; ++j) {
    float w = uWeights[j];
    if (uInspect && j == 1 && uFrames.y == uFrames.w) {
      // The final three spline taps share one key and registration.
      field += (w + uWeights.z + uWeights.w) * sampleBrickKF(uvw, uFrames.y, uRegister[1]);
      break;
    }
    field += w * sampleBrickKF(uvw, uFrames[j], uRegister[j]);
  }
  // Keep the sparse high-frequency detail. Carry dense wisps across
  // gaps between source poses and let the rim shade the interior.
  float entrained = smoothstep(0.06,0.68,flow.a);
  float support = smoothstep(.026,.26,flow.a);
  float coupling = float(uTransport)*smoothstep(.55,1.6,dt);
  float carried = field.x*(.31+.69*support)+(1.0-field.x)*entrained*.52*smoothstep(.002,.17,field.x);
  float dens = mix(field.x,carried,coupling);
  float heat = field.y*mix(1.0,.62+.38*support,coupling)*(1.0-0.16*entrained*smoothstep(0.48,1.0,uvw.y));
  if (dens < 0.012) return vec2(0.0);

  // Erode thin wisps more than dense cores. The hottest recesses remain
  // visible through the gaps between billows as the outer soot cools.
  vec3 adv = flowCoord * 4.1 + curl * 1.9;
  float detail = noise3(adv) * 0.48 + 0.31 * noise3(adv * 2.53 - dt * 0.20)
               + 0.21 * noise3(adv * 6.7 + curl * 3.0);
  float filaments = 1.0 - abs(2.0 * detail - 1.0);
  // Keep a finer scale attached to the rising core through the turn.
  vec3 coreCoord = vec3(axis.x,uvw.y*0.75-uPlumeSize.y*0.48-dt*0.009,axis.y)*7.5;
  vec3 convection = mix(flowCoord,coreCoord,0.32*age)*18.6 + curl*4.8 + swirl*1.65 + billows*1.6;
  // Keep the finest lobes round even where the larger shape rolls under.
  vec3 freeDetail = vec3(axis.x,altitude-.31*uPlumeSize.y-.004*dt,axis.y);
  convection = mix(convection,freeDetail*119.0+curl*4.8+1.6*swirl,age*.51);
  float roll = cellular(convection);
  float foam = cellular(convection*2.7 + 3.2*roll + eddies*1.8);
  float fleck = cellular(convection*6.37 + foam*2.75);
  float lobe = roll * 0.55 + foam * 0.31 + fleck * 0.14;
  float raw = dens + swirl * 0.31 + billows * 0.17 + (detail - 0.5) * 0.54 - 0.20
            + (lobe - 0.436) * 2.45;
  float curls = noise3(feeder*1.63+vec3(meander*1.8,swirl)+billows*1.6);
  raw += shaft*(.76*(curls-.5)+.44*eddies);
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
  // A shaded crown overtakes the white interior. Track its underside in
  // registered atlas space, so light rolls with the lobes as the plume lifts.
  float belly = uvw.y - crownY * 0.81 + 0.073*swirl + 0.094*(folded-0.5);
  float arch = belly + 0.049*billows + 0.026*(crease-0.5);
  float closing = smoothstep(3.1,7.6,dt);
  float band = 1.0 - smoothstep(0.011,0.13-0.071*closing,abs(arch));
  band *= 1.0-closing*smoothstep(0.5,1.37,relativeR+0.52*swirl);
  float soot = smoothstep(-0.04,0.118,arch);
  float cavities = smoothstep(0.37,0.67,lobe + 0.19*(detail-0.5));
  float edge = smoothstep(0.008,0.26,dens);
  float shell = (1.0 - 0.91*cavities) * (0.51 + 0.71*hotPatch);
  float unlit = smoothstep(0.19,0.50,crownY-uvw.y) + 0.25*soot;
  // A pale incandescent volume fades into the shadow of its rolling cap.
  // Keep the large light source legible before the darker folds take over.
  float core = (0.78+0.82*heat) * uIncandescence.x * (1.0-0.39*soot);
  float rollLight = uIncandescence.y * (band * (0.82*shell + 0.05) +
                    heat * (0.32 - 0.29*soot)) * (1.0-0.77*foot) * (1.0-0.67*unlit);
  float cracks = vein * age * (1.0-0.80*foot) * (0.37+0.87*band) *
                 (1.0 - smoothstep(2.2,7.6,dt));
  // The outside cools first. Light survives in recesses under the curl.
  float crust = smoothstep(1.48,5.6,dt) * (0.38 + 0.55*soot);
  float cool = smoothstep(3.25,8.35,dt);
  float light = edge * (core + (1.0-crust)*(1.0-.26*cool)*rollLight + cracks*.74);
  return vec2(extinction, mix(light, 1.61*edge, seedHeat));
}

// A slow, terrain-following surge underneath the rising column. Its horizontal
// spread and overturn are independent of both the fast snow front and the bake.
// The outer material spreads across the valley floor. Farther in,
// streamers converge on the stem and turn upward, without a raised rim.
float groundSurge(vec2 delta, float r, float surface, float h, float dt) {
  float growth = 1.0-exp(-dt*0.117);
  float span = 15.0+350.0*growth;
  if (h < -6.0 || h > 199.0 || r > span+112.0) return 0.0;
  vec2 dir = delta/max(1.0,r);
  float channel = fbm3(vec3(dir*2.35 + delta*0.0045, 6.7+0.021*dt));
  float shelter = smoothstep(7.0,76.0,surface);
  float reach = span*(0.91+0.76*(channel-0.5)+0.085*dir.y-0.25*shelter);
  float core = 1.0-smoothstep(16.0,158.0,r);
  float lift = smoothstep(1.1,5.9,dt);
  float feed = core*lift;
  // Trace larger folds with the expanding bank. Stretch the smaller
  // strands vertically and draw their feet inwards along the ground.
  float pull = smoothstep(3.0,115.0,h);
  vec2 swept = delta/(0.76+0.83*growth) - dir*span*0.15;
  vec2 drawn = delta*(1.0+.44*pull) + dir*(dt*1.85);
  drawn += vec2(-dir.y,dir.x)*sin(h*.049+channel*5.2-dt*.44)*13.0*pull;
  vec2 xz = mix(swept,drawn,feed);
  vec3 q = vec3(xz.x,h*(1.0-.31*feed)-dt*(1.86+4.0*feed),xz.y);
  float eddy = fbm3(q*0.020+vec3(3.4,0.0,8.2))-0.5;
  float roll = noise3(q*0.051 + 2.9*eddy);
  float grit = fbm3(q*0.134 + 2.3*eddy + 1.35*roll);
  float fray = noise3(q*0.42+3.1*grit+eddy*2.6);
  float billow = 0.53*roll+0.32*grit+0.15*fray-0.5;
  float edge = r-reach - 92.0*eddy - 60.0*billow;
  float spread = 1.0-smoothstep(-85.0,52.0,edge);
  float apron = 1.0-smoothstep(-140.0,24.0,edge);
  float height = (9.0+lift*16.0+17.0*apron+63.0*eddy+61.0*billow)*spread;
  float wisps = exp(-max(0.0,h)*0.092)*(1.0-smoothstep(-24.0,81.0,edge));
  float bank = spread*(1.0-smoothstep(-15.0,29.0,h-height));
  float fine = cellular(q*0.213+1.6*grit+3.1*eddy)-0.47;
  float detail = smoothstep(-0.08,0.205,billow+eddy*0.57+fine*0.34);
  float dust = bank*(0.004+0.38*detail*detail) + wisps*(0.019+0.049*grit);
  // A continuous flared skirt connects ground-hugging dust to the dark
  // core. It broadens in gullies and breaks into vertical ribs on ascent.
  float flute = fbm3(vec3(drawn*0.039 + 1.6*eddy, h*.024-dt*.171));
  float mature = smoothstep(2.3,6.6,dt);
  float width = 23.0+10.0*mature+(66.0+89.0*mature)*exp(-max(0.0,h)*0.012);
  float skirt = 1.0-smoothstep(width*0.38,1.42*width,
                   r+56.0*(flute-0.5)+43.0*eddy+26.0*billow);
  float fractures = noise3(vec3(drawn*.168+eddy*2.7,h*.066-dt*.42));
  float ribs = smoothstep(.34,.80,flute+billow+.44*eddy+.58*(fractures-.5));
  float tattered = smoothstep(.12,.76,.39*fray+.46*grit+.29*fine+.31*roll);
  float puff = noise3(vec3(drawn*.028+eddy,h*.029-dt*.19));
  float suck = (.012+.34*ribs*ribs+.23*smoothstep(.33,.79,puff+billow))*mix(.19,1.3,tattered);
  dust += skirt*suck*lift*(.14+.86*mature)*(1.0-smoothstep(107.0,185.0,h));
  return dust*smoothstep(-6.0,0.0,h)*(1.0-smoothstep(42.0,112.0,r-span))*
         (1.0-smoothstep(310.0,377.0,r));
}

vec3 sampleMushroom(vec3 p, float dt) {
  vec2 column = sampleColumn(p,dt);
  vec2 delta = p.xz - uBlastCenter.xz;
  float r = length(delta);
  float activeTime = smoothstep(0.42,2.52,dt);
  if (activeTime <= 0.0 || p.y>260.0) return vec3(column,0.0);
  float surface = sampleGroundH(p.xz);
  float h = p.y-surface;
  float replace = activeTime*(1.0-smoothstep(36.0,155.0,h))*
                  (1.0-smoothstep(210.0,260.0,p.y));
  // Remove the flat shelf contained in the original smoke bake. Only
  // the thin, rising part of the stem overlaps the entrained dust.
  float stem = 1.0-smoothstep(17.0,78.0,r);
  column.x *= 1.0-replace*(1.0-0.81*stem);
  float ash = activeTime*groundSurge(delta,r,surface,h,dt)*
              (1.0-smoothstep(210.0,260.0,p.y));
  float total = column.x+ash;
  float mixDust = mix(ash/max(0.0001,total),1.0,0.66*replace*smoothstep(3.4,6.1,dt));
  float updraft = smoothstep(0.0,127.0,h)*(1.0-smoothstep(52.0,164.0,r));
  return vec3(total,column.y*(1.0-mixDust),mixDust*(1.0-0.58*updraft));
}

// HDR ramp from shaded folds to a nearly white centre.
vec3 blackbodyFire(float temp) {
  float t = clamp(temp, 0.0, 2.0);
  vec3 c0 = vec3(0.05, 0.005, 0.001);
  vec3 c1 = vec3(0.95, 0.19,  0.024);
  vec3 c2 = vec3(1.0,  0.51,  0.117);
  vec3 c3 = vec3(1.0,  0.88,  0.54);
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
  float depth = uPowderRadius - r;
  // Skip the empty part of the ray before the expensive noise and shadow taps.
  if (depth < -36. || depth > 2.45*thickness+66.) return vec2(0.);
  vec4 land = valleyAt(p.xz);
  // Retain close-range detail on the road. The wide field covers all
  // flanks, including the ridges beyond the local height map.
  float ground = mix(land.r,sampleGroundH(p.xz),1.-smoothstep(85.,190.,length(p.xz)));
  float h = p.y - ground;
  if (h < -1.5 || h > 52.0) return vec2(0.0);

  float localAge = dt-waveAge(length(vec3(rel,ground-5.1)));
  if (localAge<0.) return vec2(0.);
  // The upper slopes carry little powder. Avoid a uniform stripe climbing the skyline.
  float cover = 1.0 - smoothstep(49.0, 127.0, ground + 43.0 * (noise3(p * 0.032) - 0.5));
  vec2 radial = rel / max(r, 1.0);
  // Move the sampling domain with the crest. Sampling fixed world noise at
  // front speed would replace the pattern every few frames.
  vec4 wind = slopeDrift(p.xz);
  depth -= wind.x;
  vec2 across = vec2(-radial.y,radial.x);
  float shear = 1.-exp(-localAge*2.6);
  vec2 run = radial * (390.0 + 4.1 * dt - depth * 0.55)
           + across * (wind.z*29. + wind.w*9.) * shear;
  float fetch = noise3(vec3(radial * 9.0, dt * 0.21));
  float swell = fbm3(vec3(radial*5.2 + 0.002*rel, dt*0.11 + 12.3));
  float channel = smoothstep(0.18,0.8,0.5*swell + 0.5*fetch);
  float openField = smoothstep(.18,.92,dt);
  // A stand sheds its crown in tufts. The same patches of ground
  // continue to feed the low streamers once the crest is past.
  vec2 groveUv=(p.xz+vec2(768,864))/vec2(1536,1536);
  vec2 border=min(groveUv,1.-groveUv);
  float stand=textureLod(uGrove,groveUv,4.).g*smoothstep(.0,.022,min(border.x,border.y));
  float supply = noise3(vec3(p.xz*.031,18.3));
  float scoured = smoothstep(.30,.70,noise3(vec3(p.xz*.010,9.3))*.67+.33*supply);
  float relief = scoured*.76 + .24*stand;
  float lift = smoothstep(.012,.155+.16*(1.-supply),localAge);
  float slope = .56*wind.y - .46*wind.w;
  depth += openField*((swell-.5)*24. + (supply-.5)*22. - slope*14.);
  depth -= (ground-5.1)*(ground-5.1)/(2.*max(70.,r));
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
  // Finer eddies close to the road.
  float roadside = smoothstep(4.44,5.08,dt) * (1.0-smoothstep(6.0,20.0,h));
  depth += roadside * (6.2*(folds-0.5)+3.6*(lobe-0.4));
  float nose = depth + 0.57 * h * (1.0 - h / 46.0) + (gust - 0.5) * 9.0 + (roll - 0.5) * 7.0;
  float curl = smoothstep(-7.0, 5.0, nose) * exp(-max(nose - 4.0, 0.0) / (thickness * 0.54));
  float crest = (9.0 + 14.0 * fetch + 21.0 * roll + 7.0 * gust + 5.0 * lobe) * (0.73 + 0.27 * curl) * (0.3 + 0.7 * cover);
  crest *= 1.0 + openField * (0.85*(channel-0.5) + 0.27*slope);
  crest += openField * ((lobe-0.4)*14.0 + 6.0*(foam-0.4));
  float loadPatch = smoothstep(.22,.78,.27*supply+.23*channel+.15*roll+.35*relief+.24*stand-.31*slope);
  // Snow banks against an upslope. Behind the crest only a curling
  // trail hangs in the lee. Its apparent lift never leads the front.
  float bank = wind.y*smoothstep(.03,.24,localAge)*exp(-1.85*max(0.,localAge-.25));
  crest = clamp(crest*(.21+.53*loadPatch+.41*stand)*(.18+.82*lift)+17.*bank,2.5,49.);
  float powder = curl * (1.0 - smoothstep(crest * 0.29, crest, h)) *
                 (0.32 + 1.15 * smoothstep(0.26, 0.64, billow));
  float wake = smoothstep(-2.0, 9.0, depth) * exp(-max(depth - 8.0, 0.0) / thickness);
  float trailing = fbm3(vec3(run * 0.053, h * 0.062 - dt * 0.29));
  float dust = wake * (1.0 - smoothstep(2.0, 3.4 + (8.0+15.*loadPatch)*trailing, h)) *
               smoothstep(0.1, 0.66, trailing);
  // Where a tongue runs ahead, ribbons of older powder lag behind.
  dust *= 1.0 + openField*(0.62*roll + 0.64*gust - 0.33);
  float plume = smoothstep(0.13,0.88,depth/thickness) *
      smoothstep(0.37,0.75,trailing + 0.34*(roll-0.38)) *
      (1.0-smoothstep(0.0,6.0 + 22.0*lobe*loadPatch,h));
  dust += 0.62*openField*plume;
  // Scoured patches interrupt the high crest. Fine powder can still skim
  // through these gaps at ground level, ahead of the thicker rolling wake.
  float fold = noise3(vec3(radial*19.0, 0.12*dt));
  float pack = smoothstep(0.19,0.68,0.46*channel + 0.54*fold - 0.22*slope);
  float skin = exp(-abs(depth + 6.0)*0.18) * (1.0-smoothstep(0.0,7.0,h));
  float ragged = 0.20 + 0.80*smoothstep(0.18,0.72,billow+0.24*(gust-0.5));
  powder *= mix(1.0, (0.19+0.87*pack)*ragged, openField);
  dust *= mix(1.0,0.17+0.79*pack,openField);
  // Material lifts locally and lingers in slow tongues farther behind.
  float trailingAge = max(0.,localAge-.25);
  float veil = smoothstep(.08,.47,localAge)*exp(-trailingAge*1.52)
    * exp(-h/(3.8+9.*stand+5.*roll)) * (.13+1.6*trailing*trailing);
  float density = (powder*.086+dust*.054+skin*.019+veil*.046)
    * cover*lift*(.29+1.04*loadPatch)*smoothstep(-1.5,1.1,h);
  // Sample in the frame of the slower entrained air. Sparse clouds
  // detach from the pressure front instead of rolling as one tube.
  vec2 stream = radial*(18.-14.*wind.w) - across*wind.z*19.;
  vec3 adv = p-vec3(stream.x,4.7+11.*wind.y,stream.y)*(1.-exp(-localAge*1.6));
  vec3 wisps = adv*vec3(.049,.098,.045);
  float sheared = noise3(wisps*1.8+1.6*fines);
  float filaments = noise3(wisps*3.1+sheared+vec3(0.,-.43*localAge,0.));
  float billows = noise3(wisps+vec3(1.13*sheared,0.,.61*roll));
  float broken = smoothstep(.23,.66,relief*.54+filaments*.46+.15*stand);
  float clumps = smoothstep(.40,.64,.59*billows+.27*sheared+.14*filaments);
  float core = smoothstep(.18,.65,loadPatch);
  density *= mix(.14,1.34,broken)*(.087+2.25*clumps*clumps);
  density *= 1.+.65*bank-.63*wind.w;
  float rollBack = wind.w*smoothstep(.08,.38,localAge)*exp(-2.2*trailingAge);
  density += (.052*bank+.046*rollBack)*cover*clumps*clumps
           * smoothstep(0.,4.,h)*(1.-smoothstep(6.,29.,h))*smoothstep(-2.,8.,depth);
  density *= 1.-smoothstep(1.48,2.38,depth/thickness);
  density *= 1.-smoothstep(2.60,3.18,(uPowderRadius-r)/thickness);
  density *= 1.-smoothstep(1.8+2.8*core,10.+33.*core*clumps+10.*stand,h);
  // The eaves shelter a short strip of the yard. Streamers slip past
  // either corner and refill the gap behind the cabin.
  vec2 yard = p.xz - vec2(-13.8,-38.5);
  float lee = smoothstep(0.0,4.0,yard.y)*(1.0-smoothstep(5.5,17.0,yard.y));
  lee *= 1.0-smoothstep(2.0,6.7,abs(yard.x+1.8*(gust-0.5)));
  density *= 1.0+roadside*((billow-0.45)*1.48 + 0.44*(fines-0.5)-0.58*lee);
  density = max(0.0,density);
  float ice = smoothstep(.0,7.,h+(fines-.5)*5.)*(.29+.65*smoothstep(.32,.68,.67*billows+.33*filaments));
  ice *= 1.0 - 0.36 * openField * smoothstep(0.2,1.3,depth/thickness);
  return vec2(density, ice);
}

// Evaluate in expanding shell coordinates so the folds travel with the
// vapour. RGB is scattered light and alpha is extinction per scene unit.
float vapourDensity(vec3 p, out vec3 detail) {
  vec2 rel = p.xz - uBlastCenter.xz;
  float h = p.y - uVolMin.y - 12.0;
  vec3 q = vec3(rel / uWilson.x, h / uWilson.y);
  float edge = length(q);
  if (h <= 0.0 || edge < .36 || edge > 1.34) return 0.;
  vec4 land = valleyAt(p.xz);
  float above = p.y - land.r;
  if (above <= 0.) return 0.;

  // Broad folds travel with the dome. A crosswind shears the upper
  // layers and keeps the opening off-centre as the plume comes through.
  float opening = uWilson.z;
  vec3 flow = q*vec3(3.1,3.1,4.0) - vec3(.11,.06,.36)*uTime;
  flow.xy += vec2(-.73,.34)*opening*q.z;
  float fold = fbm3(flow) - .5;
  float billow = fbm3(3.2*flow + fold*2.) - .5;
  float eddy = noise3(flow*11.3 + 2.7*billow) - .5;
  float curl = fold + .48*billow + .15*eddy;
  // Dry tongues from the valley walls cut across the expanding shell.
  // Advect their broad outlines with the vapour, leaving finer strands.
  float shoulder = smoothstep(.20,.86,abs(q.x+.12*q.y+.55*fold));
  float shear = noise3(q*vec3(3.9,3.3,5.4) + vec3(.32,0.,-.45)*uTime + 1.4*curl)-.5;
  float rim = edge - .921 + (.285+.25*opening+.21*shoulder)*curl
              + (.17+.17*shoulder)*shear + .052*q.x;
  float sheet = (1.-smoothstep(-.014,.14,rim))*smoothstep(-.29,-.075,rim);
  sheet *= smoothstep(.36,.49,edge)*(1.-smoothstep(1.16,1.32,edge));
  if (sheet <= 0.) return 0.;

  // The moist body carries the silhouette. Thin wisps outlive it in
  // sheltered patches. Both erode in the same moving coordinates.
  vec2 vent = q.xy - vec2(.155,-.074)*opening;
  float gap = length(vent) - (.125 + opening*.98) + (.21+.39*opening)*curl;
  float neck = smoothstep(-.13,.14,gap);
  float band = noise3(vec3(rel*.012,h*.036) + .68*billow) - .5;
  float moisture = noise3(p*vec3(.018,.012,.018) + billow*.7) - .5;
  // As air clears, shallow layers separate into tattered horizontal
  // filaments. Vary their heights with the folds to avoid a banded rim.
  vec3 strata = vec3(rel*.027, h*.095) + vec3(.63,-.31,1.9)*curl;
  float shred = fbm3(strata - vec3(.23,.05,.54)*uTime) - .5;
  // Damp air pools above the river. Tilt the drying layer and let
  // the plume open a hole through it earlier over exposed shoulders.
  float inversion = smoothstep(84.,201.,above+31.*q.x-43.*band);
  float damp = land.a - .23*inversion + .31*moisture + .20*band;
  float erosion = .71*curl + .26*moisture + .29*band + .85*(damp-.58);
  float tear = .92*shoulder + smoothstep(.016,.49,opening);
  float breaks = erosion + (.65+.74*tear)*shred + .22*eddy
                 + tear*(.83*shear - .32) - .084*q.x;
  float body = smoothstep(-.16,.22,.21 + breaks - .79*opening);
  float veil = smoothstep(-.20,.23,.22 + breaks + .29*eddy - .48*opening);
  float feet = smoothstep(5.,14.,above)*smoothstep(15.,61.,above+54.*fold-46.*opening);
  float mist = sheet*feet*neck*(body + .23*veil*(1.-body));
  mist *= (.40+.60*smoothstep(.20,.76,damp))*(1.-.68*smoothstep(.28,.82,opening));
  mist *= (1.-.52*shoulder)*(1.-.42*smoothstep(.02,.31,opening));
  detail = vec3(q.z, gap, curl);
  // Brief dense band at the humidity transition. The top and the
  // gaps below the band still reveal the source.
  float belt = 1.-smoothstep(.06,.30,abs(q.z-.58+.18*band));
  return .046 * mist * uWilson.w * (1.+.36*belt*(1.-opening));
}

// Estimate optical depth along separate paths to the sky and the core.
// Reuse the density field so gaps let light through on both sides.
vec4 wilsonCloud(vec3 p, vec3 rd) {
  vec3 detail, unused;
  float sigma=vapourDensity(p,detail);
  if (sigma < .00002) return vec4(0.);
  vec3 inward=normalize(uBlastCenter-p);
  float distanceToCore=length(uBlastCenter-p);
  float stepSize=min(distanceToCore*.30,uWilson.x*.077);
  float tau=stepSize*(.5*sigma + vapourDensity(p+inward*stepSize,unused));
  tau+=stepSize*1.45*vapourDensity(p+inward*(2.25*stepSize),unused);
  vec3 up=vec3(-.44,.88,-.18);
  float overhead=24.*vapourDensity(p+up*19.,unused);
  float daylight=smoothstep(.1,1.05,detail.x-.22*(p.x-uBlastCenter.x)/uWilson.x+.44*detail.z);
  float lip=(1.-smoothstep(.0,.31,abs(detail.y)))*smoothstep(.2,.7,detail.x);
  float cosine=clamp(dot(inward,rd),-1.,1.);
  float phase=.10+.74*pow(max(0.,cosine),6.);
  float wrap=.64*exp(-tau)+.36*exp(-.26*tau);
  vec3 sky=mix(vec3(.14,.19,.28),vec3(2.82,3.10,3.43),daylight);
  sky*=.30+.70*exp(-overhead);
  vec3 incident=mix(vec3(2.4,1.20,.50),vec3(3.35,2.72,1.90),uIncandescence.x);
  float warm=wrap*(.16+phase*.76+lip*1.11)*uFireGlow;
  return vec4(sky + incident*warm, sigma);
}

// The overcast in the sky pass is behind everything. Keep part of the torn
// lower bank in front of the column, at its own altitude and parallax.
float bankDensity(vec3 p, float age, float punch) {
  vec2 rel = p.xz - uBlastCenter.xz;
  float r = length(rel);
  if (r > 367.0) return 0.0;
  vec2 drift = rel * (0.0076 - 0.0026*punch) + vec2(0.066,-0.037)*age;
  vec2 normal = rel/max(1.0,r);
  drift -= normal*(1.34*punch+.18*age);
  float fold = fbm3(vec3(drift,p.y*.013-age*.048))-.5;
  float fine = noise3(vec3(drift*5.7, p.y*0.05 + fold*2.7)) - 0.5;
  float edge = r + fold*245.0 + fine*63.0;
  float inner = smoothstep(5.0,113.0,edge-243.0*punch);
  float thickness = p.y-347.0-34.0*punch-fold*91.0-22.0*fine;
  float breaks = noise3(vec3(drift*2.9+fold*2.0,p.y*.056-age*.24));

  float layer = (1.0 - smoothstep(1.5, 23.0, abs(thickness))) *
                (1.0 - smoothstep(48.0,60.0,abs(p.y-361.0)));
  return layer * inner * (1.0-smoothstep(210.0,366.0,edge)) *
         smoothstep(.015,.26,fold+.79*fine+.80*(breaks-.51));
}

// Premultiplied in-scattering and remaining transmittance for one arc of the shell.
vec4 traceFront(vec2 seg, int count, vec3 rd, float jitter, float thickness, float dt) {
  vec4 light = vec4(0.0, 0.0, 0.0, 1.0);
  float stepLen = (seg.y - seg.x) / float(count);
  float rim = pow(max(0.0, dot(rd, normalize(uBlastCenter - uCamPos))), 5.0);
  float fade = smoothstep(0.0, 58.0, uPowderRadius) * (1.0 - smoothstep(9.25, 10.95, uTime));
  for (int i = 0; i < 76; ++i) {
    if (i >= count || light.a < 0.018) break;
    float t = seg.x + (float(i) + jitter) * stepLen;
    vec3 p = uCamPos + t * rd;
    vec2 sampleAtP = wallDensity(p, thickness, dt);
    if (sampleAtP.x < 0.0004) continue;
    vec3 inward = normalize(uBlastCenter - p);
    float low = wallDensity(p + inward * 9.0, thickness, dt).x;
    float high = uQuality>1. ? wallDensity(p + inward*15.+vec3(0,14,0),thickness,dt).x
                             : low*.52;
    float transmitted = exp(-low * 18.0 - high * 28.0);
    float skylight = exp(-low * 8.5 - high * 18.0);
    vec3 ambient = mix(vec3(0.038, 0.050, 0.063), uAmbientSky * 4.15, skylight);
    vec3 flash = vec3(1.0, 0.48, 0.14) * (uFireGlow + uFlash2) * transmitted * (0.36 + 2.3 * rim) * ridgeLight(p,uBlastCenter.y);
    vec3 albedo = mix(vec3(0.16, 0.125, 0.11), vec3(0.81, 0.91, 1.0), sampleAtP.y);
    // The packed road releases less snow, but powder crossing it remains visible.
    float road = (1.-smoothstep(2.2,6.,abs(p.x)))*smoothstep(-125.,-70.,p.z);
    float a = 1.-exp(-stepLen*sampleAtP.x*fade*(.70-.18*road));
    light.rgb += light.a * a * albedo * (ambient + flash);
    light.a *= 1.0 - a;
  }
  return light;
}

${fireGLSL}
void main() {
  vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 wpFar = uInvViewProj * ndc;
  vec3 rd = normalize(wpFar.xyz / wpFar.w - uCamPos);
  vec3 invRd = mix(vec3(-1.0), vec3(1.0), greaterThanEqual(rd, vec3(0.0))) / max(abs(rd), vec3(1e-6));

  float rawDepth = texture(uSceneDepth, vUv).r;
  float sceneDist = linearizeDepth(rawDepth, rd);

  vec3 accumLight = vec3(0.0);
  float T = 1.0;

  plumeDistance = 0.0;
  float dt = uTime - 2.8;
  if (vUv.x < uLayerStart.x || dt <= 0.01) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float jitter = ign(gl_FragCoord.xy, uFrameIdx);
  if (uInspect) {
    jitter = fract(noise3(vec3(mod(gl_FragCoord.xy,64.)-.5,37.)) + float(uFrameIdx & 1023)*.618034);
  }
  if (uQuality > 1.0) {
    jitter = fract(noise3(vec3(mod(gl_FragCoord.xy, 64.0) - 0.5, 37.0)) + float(uFrameIdx) * 0.25);
  }
  vec3 blastOrigin = vec3(18.0, 5.1, -780.0);

  // Backtrace the yard volume up to the nearest opaque surface. A heat
  // channel lights only the bases of the columns, even as the soot travels.
  if (uTime > 4.75 && vUv.x >= uLayerStart.y) {
    vec2 span = intersectAABB(uCamPos,invRd,yardMin,yardMin+yardSize);
    float begin = max(span.x,0.0), end = min(span.y,sceneDist);
    float stride = max((end-begin)/float(uQuality>1.0 ? 72 : 40),0.21);
    for (int j=0; j<72; j++) {
      float d = begin + stride*(float(j)+jitter);
      if (d>=end || T<0.015) break;
      vec3 p = uCamPos + rd*d;
      vec3 uv = (p-yardMin)/yardSize;
      vec3 clearance = min(uv,1.0-uv)*yardSize;
      float fade = smoothstep(0.0,3.8,min(clearance.x,min(clearance.y,clearance.z))) *
                   smoothstep(0.0,0.42,sceneDist-d);
      vec4 sampleAtP = yardField(uv,uTime);
      if (max(sampleAtP.x+sampleAtP.y,sampleAtP.z+sampleAtP.a)<0.004) continue;
      vec3 adv = p-vec3(0.52,2.38,0.7)*uTime;
      float curl = noise3(adv*1.25);
      float detail = noise3(adv*3.1+curl*2.7);
      float mixRate = smoothstep(0.05,0.86,curl*0.72+detail*0.45);
      float frost = sampleAtP.a * (.21+1.4*mixRate);
      float smoke = sampleAtP.r*(0.19+1.19*mixRate);
      float powder = sampleAtP.b*(0.15+1.05*mixRate);
      // Hot wisps curl upward from the eaves. As the roof goes the
      // luminous part dies quickly, leaving the entrained smoke and ash.
      float flashOut = 1.0-smoothstep(7.72,7.99,uTime)+smoothstep(8.76,10.36,uTime);
      float ribbons = noise3(adv*vec3(3.9,1.8,4.2)+curl*2.7+detail*0.81);
      float fuel = sampleAtP.g*flashOut;
      float tongue = noise3((p-vec3(.81,3.55,.26)*uTime)*vec3(5.4,1.3,4.7)+detail*1.56);
      float lick = smoothstep(.34,.75,.50*tongue+.32*curl+.18*ribbons);
      fuel *= mix(1.0,.38+1.07*lick,smoothstep(9.4,14.3,uTime));
      float ember = (1.-.86*smoothstep(8.7,11.,uTime))*smoothstep(.30,.75,fuel*(.13+1.04*ribbons+.32*curl));
      float a = 1.0-exp(-(smoke*1.08+powder*0.71+frost*.62+ember)*stride*fade);
      vec3 tint = mix(vec3(0.040,0.034,0.037),mix(vec3(0.43,0.43,0.46),vec3(0.19,0.164,0.15),smoothstep(8.7,11.8,uTime)),powder/(smoke+powder+0.001));
      tint = mix(tint, vec3(.54,.57,.60),frost/(smoke+powder+frost+.001));
      tint *= (0.50+0.6*curl+0.50*uFireGlow);
      tint += mix(vec3(1.68,0.12,0.008),vec3(4.5,1.15,.082),ember)*ember +
              vec3(0.87,0.16,0.02)*fuel;
      accumLight += T*a*tint;
      T *= 1.0-a;
    }
  }

  if (uTime>8.7 && vUv.x>=uLayerStart.y && abs(uCamPos.z+38.)<220.) {
    accumLight+=fireRadiance(uCamPos,rd,invRd,sceneDist,jitter)*mix(.4,1.,T);
  }

  // Composite the opposite arc behind the central plume. The first intersection
  // can be an exit if the observer is inside the cylinder.
  vec4 distantWall = vec4(0.0, 0.0, 0.0, 1.0);
  if (vUv.x >= uLayerStart.y && uPowderRadius > 0.0 && uTime < 10.95) {
    float thickness = mix(32.0, 61.0, min(uPowderRadius / 850.0, 1.0));
    vec2 nearArc, farArc;
    intersectCylShell(uCamPos.xz, rd.xz, blastOrigin.xz,
        max(0.0, uPowderRadius - thickness * 3.25), uPowderRadius + 57.0,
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

  // Broken stands throw a moving cloud into the air. Trace only the
  // near valley, ahead of the plume and behind the detailed yard.
  if (uTime>4.5 && vUv.x>=uLayerStart.y && T>0.015) {
    vec2 forest = intersectAABB(uCamPos,invRd,vec3(-736,-15,-831),vec3(736,186,118));
    float end = min(sceneDist,forest.y);
    int taps = uQuality>1.0 ? 56 : 28;
    float ds = clamp((end-forest.x)/float(taps),1.25,28.0);
    for(int i=0;i<56;i++){
      float d = forest.x+ds*(float(i)+jitter);
      if (i>=taps || d>=end || T<0.015) break;
      vec3 p = uCamPos+rd*d;
      float radius = length(p.xz-uBlastCenter.xz);
      float age = dt-waveAge(length(p-blastOrigin));
      if(age<0.38 || radius<208.0) continue;
      float h = p.y-sampleGroundH(p.xz);
      if(h<0.0 || h>79.0) continue;
      vec2 outward = (p.xz-blastOrigin.xz)/max(radius,1.);
      float trail = 1.-exp(-age*1.3);
      vec2 wind = vec2(.37,.19)+.26*outward*trail;
      vec2 source = p.xz-wind*h-outward*trail*15.;
      vec2 uv = (source+vec2(768,864))/vec2(1536,1536);
      float stand = textureLod(uGrove,uv,3.0+min(h*.045,2.4)).g;
      if(stand<.008) continue;
      vec3 q = (p-vec3(1.3,3.1,.81)*age)*vec3(.047,.063,.047);
      float curl = fbm3(q)-.5;
      float grit = noise3(q*3.4+3.1*curl)-.5;
      float pocket = noise3(vec3(source*.0105,9.7))*.68+.32*noise3(vec3(source*.033,2.1));
      float loft = smoothstep(.39,1.18,age);
      float haze = exp(-h*.083)*exp(-age*.21)*(.48+stand);
      float charred = smoothstep(.53,.82,pocket+curl*.46);
      float column = charred*(1.0-smoothstep(age*4.8,age*4.8+14.0,h));
      float loss = smoothstep(208.0,342.0,radius)*(1.0-smoothstep(129.0,184.0,p.y));
      loss *= 1.0-smoothstep(69.0,79.0,h);
      float body = smoothstep(-.21,.25,curl+grit*.48)*stand*loss*loft;
      body *= mix(.18,1.0,smoothstep(.22,.74,pocket));
      float opacity = 1.0-exp(-ds*body*(.073*haze+.034*column*(1.0+.54*smoothstep(6.0,14.3,age))));
      // Powder left hanging over a disturbed patch stays in the scene
      // while the leading edge sweeps on. Its base trails through the trees.
      float hung = smoothstep(.39,.92,age)*exp(-age*.71-h*.117)
        * smoothstep(.23,.69,pocket+.74*curl+.48*grit) * loss * stand;
      float scatter = 1.-exp(-ds*hung*.112);
      accumLight += T * scatter * vec3(.32,.33,.36);
      T *= 1.-scatter;
      vec3 dust = mix(vec3(.185,.155,.137),vec3(.050,.041,.039),charred);
      float bloom = smoothstep(5.2,12.0,age);
      float cinders = smoothstep(.664-.083*bloom,.841-.051*bloom,pocket+.25*grit)*exp(-h*.37);
      dust += vec3(3.9,.65,.062)*cinders*smoothstep(1.4,4.0,age);
      accumLight += T*opacity*dust;
      T *= 1.0-opacity;
    }
  }

  // =========================================================================
  // B) Sparse plume with condensation and a foreground cloud bank
  // =========================================================================
  if (T > 0.02) {
    dt = uPlumeAge;
    float growth = ignitionScale(dt);
    vec3 lo = mix(ignitionOrigin(), uVolMin, growth);
    vec3 hi = mix(ignitionOrigin(), uVolMax, growth);
    vec2 boxHit = intersectAABB(uCamPos, invRd, lo, hi);
    float tStart = boxHit.x;
    float tEnd   = min(boxHit.y, sceneDist);

    if (tEnd > tStart + 0.5) {
      float inspectSteps = uPreview ? 56.0 : 96.0;
      int nSteps = uQuality > 1.0 ? 176 : int(uInspect ? inspectSteps * uQuality : mix(40.0, 64.0, uQuality));
      float stepLen = (tEnd - tStart) / float(nSteps);
      float tCur = tStart + stepLen * jitter;

      vec3 keyL = normalize(vec3(-0.65, 0.57, 0.19));
      float cosT = dot(rd, keyL);
      float phaseSky = 0.25 / 3.14159 * (1.0 + 0.45 * cosT);
      // The bowl of light climbs into the cap, then dies back to skylight.
      vec3 corePos = vec3(uBlastCenter.x, uVolMin.y + uPlumeSize.y*(uVolMax.y-uVolMin.y)*.70, uBlastCenter.z);
      float spill = 0.82*uIncandescence.x + (0.82-0.64*smoothstep(1.8,6.6,dt))*uIncandescence.y + 0.08*uFireGlow;
      float daylight = smoothstep(2.6,10.0,dt);
      bool luminous = spill+uFlash2>.0001;

      float punch = smoothstep(4.0,11.4,dt);
      float bank = smoothstep(1.8,4.4,dt) * (1.0-smoothstep(8.7,13.4,dt));
      vec3 bankCol = vec3(.092,.12,.17) + vec3(1.75,.78,.28)*uFireGlow;

      // Weight distance by each sample's visible contribution. The opaque
      // depth behind a wisp belongs to a different point in the valley.
      float moment = 0.0, opacitySum = 0.0;
      for (int i = 0; i < 176; i++) {
        if (i >= nSteps || T < 0.015) break;
        vec3 p = uCamPos + rd * tCur;
        if (bank > 0.0 && abs(p.y-361.0) < 61.0) {
          float opacity = 1.0 - exp(-stepLen * 0.014 * bank * bankDensity(p,dt,punch));
          accumLight += T * opacity * bankCol;
          T *= 1.0-opacity;
        }
        if (uWilson.w > 0.0 && vUv.x >= uLayerStart.y) {
          vec4 vapour = wilsonCloud(p, rd);
          float weight = T * (1.0 - exp(-stepLen * vapour.a));
          accumLight += weight * vapour.rgb;
          moment += tCur * weight;
          opacitySum += weight;
          T -= weight;
        }
        vec3 mh = sampleMushroom(p, dt);
        float dens = mh.x;
        float heat = mh.y;

        if (dens > 0.008) {
          // 4-step directional self-shadowing (towards upper polar sky AND inner incandescent throat!)
          // Produces deep 3D occlusion between overlapping base-surge pillows & rolling cap lobes!
          float skyOpt = 0.0;
          vec3 toCore  = normalize(corePos - p);
          float coreOpt = 0.0;
          // During flight sample each neighbouring pair at its midpoint.
          // Preserve optical depth so the cap does not brighten on movement.
          int stride = uPreview ? 2 : 1;
          for (int s = 1; s <= 4; s += stride) {
            float tap = float(s) + (uPreview ? 0.5 : 0.0);
            float sd = 0.6 + tap * tap * 2.7;
            skyOpt += sampleMushroom(p + keyL * sd, dt).x * float(stride);
            if (luminous) coreOpt += sampleMushroom(p + toCore * (sd * 0.72), dt).x * float(stride);
          }

          float tauSky = skyOpt * 1.17;
          float multiSky = exp(-tauSky) + 0.21 * exp(-tauSky * 0.42);
          float powder = 1.0 - 0.62 * exp(-dens * 4.0);
          float under = smoothstep(-0.45, 0.55, -toCore.y);
          float bounce = (exp(-coreOpt * 0.64) + 0.065 * under) * exp(-length(p - corePos) * 0.006);
          float crest = smoothstep(corePos.y-6.0, corePos.y+166.0, p.y);
          vec3 lightSky = mix(vec3(0.135,0.155,0.20), vec3(0.33,0.32,0.33), crest);
          vec3 sky = lightSky * (multiSky * powder + 0.29 * phaseSky) * (0.61 + 0.72*daylight);
          // The upper edges still catch warm light from the torn cloud deck.
          sky += vec3(0.56,0.29,0.099)*exp(-1.7*tauSky)*crest*(0.21+0.86*daylight);
          vec3 reflected = vec3(1.0, 0.245, 0.053) * bounce * (1.21*spill + uFlash2 * 4.5);
          float earlyBoost = 1.10 + uFlash1 * 4.2 + uFlash2 * 2.2;
          vec3 emission = blackbodyFire(heat * (0.90 + 0.13*uIncandescence.x)) * earlyBoost * smoothstep(0.06, 0.30, heat);
          float basin = 1.0 - smoothstep(46.0, 115.0, p.y);
          float body = smoothstep(0.03, 1.14, dens);
          float white = smoothstep(.22,.85,heat)*uIncandescence.x;
          emission = mix(emission,vec3(1.0,.91,.72)*emission.r*1.32,white*.82);
          vec3 col = (sky + reflected) * (0.72 + 0.48 * body) * (1.0 - basin * 0.61) + emission;
          col += vec3(1.0,0.24,0.035) * basin * spill * (0.3 + heat) *
                 exp(-length(p.xz-corePos.xz)*0.008 - coreOpt * 0.54);
          // Low dust catches cold skylight along the top and warm spill
          // from the throat behind it. Keep the floor darker than the rim.
          float reach = length(p.xz - uBlastCenter.xz);
          float warmth = exp(-reach*0.0039) * (0.10 + 1.31*spill);
          float edgeLight = exp(-tauSky*3.1) + 0.18*exp(-tauSky*0.66);
          float altitude = max(0.0,p.y-sampleGroundH(p.xz));
          float contact = smoothstep(0.5,26.0,altitude);
          float open = smoothstep(25.0,231.0,reach+0.4*altitude);
          vec3 soil = mix(vec3(0.098,0.087,0.084),vec3(0.237,0.229,0.225),contact);
          vec3 ashSky = mix(lightSky,soil,open*0.78) *
                        (0.117 + 0.88*edgeLight)*(0.58+0.42*open);
          vec3 ashFire = vec3(1.0,0.345,0.085) * (0.016 + 0.95*bounce + 0.155*edgeLight) * warmth;
          ashSky *= 0.42 + 0.58*contact;
          ashFire *= 0.18 + 0.82*contact;
          ashFire += vec3(1.0,0.225,0.024) * 0.49 * exp(-reach*0.012) *
                     contact * (0.15+1.6*edgeLight) * spill;
          col = mix(col,(ashSky + ashFire) * (0.24 + 0.79*powder),mh.z);
          float dist = tCur;
          float haze = 1.0 - exp(-dist * 0.00011);
          vec3 hazeCol = vec3(0.038, 0.062, 0.118) + vec3(0.28, 0.10, 0.025) * uFireGlow * 0.28;
          col = mix(col, hazeCol, haze * (1.0 - clamp(heat * 0.85, 0.0, 0.90)));

          float sigma = dens * 0.285 / growth;
          float stepT = exp(-sigma * stepLen);
          float weight = T * (1.0 - stepT);
          moment += tCur * weight;
          opacitySum += weight;
          accumLight += weight * col;
          T *= stepT;
        }
        tCur += stepLen;
      }
      if (uInspect && opacitySum > .02) plumeDistance = moment / opacitySum;
    }
  }

  fragColor = vec4(accumLight + T * distantWall.rgb, T * distantWall.a);
}
`;

// =============================================================================
// 3. TEMPORAL REPROJECTION + NEIGHBORHOOD CLAMPING
// =============================================================================
const VOL_REPROJ_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uCurrVol;
uniform vec2 uTraceSize;
uniform sampler2D uHistVol;
uniform highp sampler2D uPlumeDistance;
uniform vec3 uCamPos;
uniform highp sampler2D uSceneDepth;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform float uBlendAlpha;
uniform bool uFlying;

out vec4 fragColor;

void main() {
  // Raw colour and distance share the lower-left preview rect. Clamp
  // bilinear taps to texel centres so stale pixels cannot leak in.
  vec2 tx = 1.0 / vec2(textureSize(uCurrVol, 0));
  vec2 lo = 0.5 * tx, hi = (uTraceSize - 0.5) * tx;
  vec2 uv = clamp(vUv * uTraceSize * tx, lo, hi);
  vec4 curr = texture(uCurrVol, uv);
  if (!uFlying && uBlendAlpha >= 0.99) {
    fragColor = curr;
    return;
  }

  float distanceToSmoke = texture(uPlumeDistance, uv).r;
  // Clamp reprojected colour to the current neighbourhood before blending.
  vec4 nMin = curr, nMax = curr;
  vec4 filtered = curr * 4.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec4 s = texture(uCurrVol, clamp(uv + vec2(x, y) * tx, lo, hi));
      nMin = min(nMin, s);
      nMax = max(nMax, s);
      filtered += s * ((x == 0 || y == 0) ? 2.0 : 1.0);
    }
  }
  // The first preview after a jump has no valid history. Filter it too.
  if (uFlying && distanceToSmoke > 0.0) {
    float weight = uTraceSize.x < float(textureSize(uCurrVol, 0).x)
      ? .78 : .48 * (1.0 - (nMax.a - nMin.a));
    curr = mix(curr, filtered / 16.0, weight);
  }
  if (uBlendAlpha >= .99) {
    fragColor = curr;
    return;
  }
  float rawD = texture(uSceneDepth, vUv).r;
  float projD = distanceToSmoke > 0.0 ? 1.0 : (rawD >= 0.9999 ? 0.9992 : rawD);
  vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, projD * 2.0 - 1.0, 1.0);
  vec3 world = wp.xyz / wp.w;
  if (distanceToSmoke > 0.0) world = uCamPos + normalize(world - uCamPos) * distanceToSmoke;
  vec4 prevClip = uPrevViewProj * vec4(world,1.0);
  if (prevClip.w <= 0.) {
    fragColor = curr;
    return;
  }
  vec2 prevUv = (prevClip.xy / prevClip.w) * 0.5 + 0.5;

  if (any(lessThan(prevUv, vec2(0.002))) || any(greaterThan(prevUv, vec2(0.998)))) {
    fragColor = curr;
    return;
  }

  vec4 hist = clamp(texture(uHistVol, prevUv), nMin, nMax);
  float alpha = uBlendAlpha;
  if (uFlying && distanceToSmoke > 0.0) {
    alpha = mix(.29, 1.0, smoothstep(.12, .55, abs(hist.a-curr.a)));
  }
  fragColor = mix(hist, curr, alpha);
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
      // Strong depth-edge weight prevents distant mushroom/shock wall leaking across foreground spruce needles & ruin stakes!
      float wDepth = exp(-abs(sD - centerD) * 4200.0);
      float w = bilin * (wDepth + 0.00015);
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
  constructor(gl, sky = SKY_FS, ray = VOL_RAY_FS) {
    this.gl = gl;
    this.noiseTex = makeNoiseVolume(gl);
    this.skyProg = compileProgram(gl, FULLSCREEN_VS, sky, "sky");
    this.rayProg = compileProgram(gl, FULLSCREEN_VS, ray, "volRay");
    this.reprojProg = compileProgram(gl, FULLSCREEN_VS, VOL_REPROJ_FS, "volReproj");
    this.compProg = compileProgram(gl, FULLSCREEN_VS, VOL_COMPOSITE_FS, "volComp");
    this.emptyVao = gl.createVertexArray();

    this.halfW = 0;
    this.halfH = 0;
    this.frameIdx = 0;
    this.histIdx = 0;
    this.lastTime = -999;

    this.stillFrames = 0;
    this.traceRow = 0;
    this.lastView = new Float32Array(16);
    this.distanceTex = null;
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
      gl.deleteTexture(this.distanceTex);
      gl.deleteTexture(this.rawTex); gl.deleteFramebuffer(this.rawFbo);
      for (let i = 0; i < 2; i++) { gl.deleteTexture(this.histTex[i]); gl.deleteFramebuffer(this.histFbo[i]); }
    }

    const r = makeRT();
    this.rawTex = r.tex; this.rawFbo = r.fbo;
    this.distanceTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.distanceTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, hw, hh);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.distanceTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    for (let i = 0; i < 2; i++) {
      const h = makeRT();
      this.histTex[i] = h.tex; this.histFbo[i] = h.fbo;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.vramBytes = NOISE_BYTES + hw * hh * (3 * 8 + 2); // 3× RGBA16F + R16F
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

  renderVolumetrics(cam, ws, brickmap, sceneDepthTex, terrainHeightTex, hmapBounds, groveTex, valleyTex, camWaveT, hdrFbo, fullW, fullH, quality = 1.0, edges = null) {
    const gl = this.gl;
    const plume = edges?.plume ?? 0, front = edges?.front ?? 0;
    if (plume !== this.prevPlume || front !== this.prevFront || quality !== this.lastQuality) {
      this.lastTime = -999;
    }
    this.prevPlume = plume;
    this.prevFront = front;
    this.lastQuality = quality;
    const exploring = quality <= 1 && (cam.mode === "orbit" || cam.mode === "free");
    const still = exploring && ws.t === this.lastTime &&
      cam.viewProj.every((v,i) => v === this.lastView[i]);
    if (!still) {
      this.stillFrames = 0;
      this.traceRow = 0;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    // Hold the converged volume exactly while the camera and clock are still.
    if (this.stillFrames >= 16) return this.composite(hdrFbo, fullW, fullH, sceneDepthTex);
    this.lastView.set(cam.viewProj);
    const trace = cloudTracePlan(cam, ws.t, quality, this.halfW, this.halfH, still);
    if (this.traceRow === 0) this.frameIdx++;

    const {lo:volMin, hi:volMax} = plumeBounds(ws.t-2.8,[18,ws.blastY,-780]);

    // 1) March the volume and store its opacity-weighted distance.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rawFbo);
    gl.viewport(0, 0, trace.width, trace.height);
    if (trace.rows < trace.height) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, this.traceRow, trace.width, Math.min(trace.rows, this.halfH - this.traceRow));
    }
    gl.disable(gl.BLEND);
    gl.useProgram(this.rayProg);
    gl.uniform2f(gl.getUniformLocation(this.rayProg, "uLayerStart"), plume, front);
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

    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D,valleyTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg,"uValley"),9);
    gl.uniform2fv(gl.getUniformLocation(this.rayProg,"uDisc"),ws.disc);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D,groveTex);
    gl.uniform1i(gl.getUniformLocation(this.rayProg,"uGrove"),7);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_3D, brickmap.wake.texture);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_3D,brickmap.fire.texture);
    gl.uniform1i(gl.getUniformLocation(this.rayProg,"uFire"),8);
    gl.uniform4fv(gl.getUniformLocation(this.rayProg,"uFlames[0]"),fireSites(ws.t));
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uWake"), 5);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_3D,brickmap.flow.texture);
    gl.uniform1i(gl.getUniformLocation(this.rayProg,"uFlow"),6);
    gl.uniform1i(gl.getUniformLocation(this.rayProg,"uTransport"),brickmap.flow.backend==="WebGPU");
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uPoolDims"), brickmap.poolDims);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uNumKf"), brickmap.numKf);
    const age = plumeAge(ws.t-2.8);
    gl.uniform1f(gl.getUniformLocation(this.rayProg,"uPlumeAge"), age);
    const blend = plumeBlend(brickmap.motion, plumeProgress(age));
    gl.uniform4iv(gl.getUniformLocation(this.rayProg, "uFrames"), blend.frames);
    gl.uniform4fv(gl.getUniformLocation(this.rayProg, "uWeights"), blend.weights);
    gl.uniform2f(gl.getUniformLocation(this.rayProg, "uPlumeSize"), blend.shape[0], blend.shape[1]);
    gl.uniform4fv(gl.getUniformLocation(this.rayProg, "uRegister[0]"), blend.transform);
    gl.uniform2f(gl.getUniformLocation(this.rayProg, "uIncandescence"), ws.whiteCore, ws.underglow);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uVolMin"), volMin);
    gl.uniform3fv(gl.getUniformLocation(this.rayProg, "uVolMax"), volMax);

    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uTime"), ws.t);
    gl.uniform1f(gl.getUniformLocation(this.rayProg, "uPowderRadius"), ws.powderRadius);
    gl.uniform4fv(gl.getUniformLocation(this.rayProg, "uWilson"), wilsonEnvelope(ws.waveRadius));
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
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uInspect"), exploring);
    gl.uniform1i(gl.getUniformLocation(this.rayProg, "uPreview"), trace.preview);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (trace.rows < trace.height) {
      gl.disable(gl.SCISSOR_TEST);
      this.traceRow += trace.rows;
      // Keep presenting the previous complete image until every row is ready.
      if (this.traceRow < this.halfH) return this.composite(hdrFbo, fullW, fullH, sceneDepthTex);
      this.traceRow = 0;
    }
    if (still) this.stillFrames++;
    this.resolve(cam, ws.t, trace, quality, exploring && !still, hdrFbo, fullW, fullH, sceneDepthTex);
  }

  // 2) Temporal Reprojection Pass -> histFbo[next]
  resolve(cam, time, trace, quality, flying, hdrFbo, fullW, fullH, sceneDepthTex, movingWeight=.34, plumeEdge=0) {
    const gl = this.gl;
    const prevIdx = this.histIdx;
    const nextIdx = 1 - prevIdx;
    const timeJump = Math.abs(time - this.lastTime) > 0.14;
    const currentWeight = this.stillFrames > 3 ? 1 / this.stillFrames : movingWeight;
    const blendAlpha = quality > 1 || timeJump ? 1.0 : currentWeight;
    this.lastTime = time;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.histFbo[nextIdx]);
    gl.viewport(0, 0, this.halfW, this.halfH);
    gl.useProgram(this.reprojProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.rawTex);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uCurrVol"), 0);
    gl.uniform2f(gl.getUniformLocation(this.reprojProg, "uTraceSize"), trace.width, trace.height);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.histTex[prevIdx]);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uHistVol"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uSceneDepth"), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.distanceTex);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uPlumeDistance"), 3);
    gl.uniform3fv(gl.getUniformLocation(this.reprojProg, "uCamPos"), cam.pos);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.reprojProg, "uInvViewProj"), false, cam.invViewProj);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.reprojProg, "uPrevViewProj"), false, cam.prevViewProj);
    gl.uniform1f(gl.getUniformLocation(this.reprojProg, "uBlendAlpha"), blendAlpha);
    gl.uniform1i(gl.getUniformLocation(this.reprojProg, "uFlying"), flying);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.histIdx = nextIdx;
    this.composite(hdrFbo, fullW, fullH, sceneDepthTex, plumeEdge);
  }

  // 3) Upsample the latest filtered volume over the current opaque scene.
  composite(hdrFbo, fullW, fullH, sceneDepthTex, plumeEdge=0) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdrFbo);
    gl.viewport(0, 0, fullW, fullH);
    if (plumeEdge > 0) {
      const x = Math.round(plumeEdge * fullW);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x, 0, Math.max(0, fullW - x), fullH);
    }
    gl.enable(gl.BLEND);
    // Volumetric buffer stores premultiplied radiance (rgb) and transmittance (a):
    // result = vol.rgb + dst.rgb * vol.a
    gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);

    gl.useProgram(this.compProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.histTex[this.histIdx]);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uVolTex"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uSceneDepth"), 1);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uVolSize"), this.halfW, this.halfH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.disable(gl.BLEND);
    if (plumeEdge > 0) gl.disable(gl.SCISSOR_TEST);
  }
}
