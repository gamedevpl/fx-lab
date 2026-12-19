import { valleyGLSL, driftGLSL } from "./valley.js";
import { cabinImpact } from "./terrain.js";
import { brushFires } from "./wake.js";
import { snowGLSL } from "./snow.js";
// WebGL2 GLSL 300 es shader suite:
// 1. Directional Shadow Map pass (with feathery spruce needle alpha cutout + Bullet poses)
// 2. Adaptive Alpine Terrain PBR pass (icy ruts, snow sparkle, frozen river, rocky peaks, APC spotlights)
// 3. Unified Hero Mesh PBR pass (spruces + snow-stripping + translucency, log cabin + Bullet pieces, BTR-80 APC, poles/wires)
// 4. Instanced Valley Taiga Forest pass (trees folding progressively under Phase 3 shockwave)

export function compileProgram(gl, vsSrc, fsSrc, label = "shader") {
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error(`[${label}] compile error:\n${log}\n${src.split("\n").map((l, i) => `${i + 1}: ${l}`).join("\n")}`);
      throw new Error(`[${label}] shader compile failed: ${log}`);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    throw new Error(`[${label}] link failed: ${log}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

const COMMON_QUAT_GLSL = /* glsl */ `
vec3 quatRotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
`;

// Read the same terrain in the colour and shadow passes. Blend the grade
// in as a tree lands, keeping its lower branches partly buried in the snow.
const TREE_GROUND = `
uniform highp sampler2D uTreeGround;
uniform vec4 uGroundBounds;
float treeGround(vec2 p) {
  vec2 size = vec2(textureSize(uTreeGround, 0));
  vec2 uv = (p-uGroundBounds.xy) / uGroundBounds.zw;
  return textureLod(uTreeGround, (uv*(size-1.0)+0.5)/size, 0.0).r;
}
`;

// Shared vertex deformation block used by BOTH Shadow Pass & Main HDR PBR Pass so shadows match 1:1!
const MESH_DEFORM_GLSL = /* glsl */ `
${TREE_GROUND}
uniform mat4 uModel;
uniform int uMode; // 0=static/pole/wire, 1=heroTree, 2=apc, 3=dynBullet, 4=shrub
uniform float uTime;
// Hero tree deformation uniforms
uniform float uAfterSnap;
uniform vec4 uFlex; // curvature, branch impulse, fracture opening, ground compression
uniform vec4 uTreeParams;  // x=calmSway, y=whipAmt, z=fallAngle, w=breakH
uniform vec4 uTreeDir;     // xy=fallDir(xz), z=fall progress, w=phase
// APC wheel uniforms (with independent torsion-bar suspension drop per wheel!)
uniform float uApcWheelAngle;
uniform vec3 uApcWheels[8];
uniform float uApcWheelDrop[8];
// Dynamic Bullet 60Hz pose texture (width=2, height=numParts: x=0 pos.xyz, x=1 quat.xyzw)
uniform sampler2D uDynPoseTex;

uniform int uLoose;
void loosePose(int id, vec3 pos, vec3 normal, inout vec3 wp, inout vec3 wn) {
  int row = uLoose+id;
  vec4 a = texelFetch(uDynPoseTex,ivec2(0,row),0);
  if (a.w<=0.0) return;
  vec4 b = texelFetch(uDynPoseTex,ivec2(1,row),0);
  vec4 rest = texelFetch(uDynPoseTex,ivec2(2,row),0);
  vec3 axis = normalize(b.xyz-a.xyz);
  vec3 right = normalize(cross(vec3(0,1,0),axis)+vec3(0.00001,0,0));
  vec3 up = cross(axis,right);
  float sn=sin(rest.w), cs=cos(rest.w);
  mat3 basis = mat3(right*cs+axis*sn,up,axis*cs-right*sn);
  wp = mix(wp,(a.xyz+b.xyz)*0.5+basis*(pos-rest.xyz)*b.w,a.w);
  wn = normalize(mix(wn,basis*normal,a.w));
}

void deformVertex(
  vec3 inPos, vec3 inNorm, vec4 inExtra,
  out vec3 worldPos, out vec3 worldNorm
) {
  vec3 lp = inPos;
  vec3 ln = inNorm;

  if (uMode == 1) {
    // Multi-stage botanical spruce deformation: calm wind -> crown whip -> splintered snap at breakH -> gravity fall!
    float h = clamp(inExtra.y, 0.0, 1.0);
    float bDist = inExtra.z;
    float isUpper = inExtra.w;
    float calmSway = uTreeParams.x;
    float whipAmt  = uTreeParams.y;
    float fallAng  = uTreeParams.z;
    float breakH   = uTreeParams.w;
    vec2 fDir      = normalize(uTreeDir.xy + vec2(1e-5));
    float ph       = uTreeDir.w;

    // Each whorl rides the tangent of an arc, not a single rotation.
    // h is the attachment height, shared by the limb and its needles.
    float stem = max(0.0,h-breakH);
    float s = stem / (1.0-breakH);
    // Concentrate curvature in the slender leader. The thick bole follows
    // the hinge, the last whorls and sprays are free to lag behind.
    float bend = uFlex.x*s*s;
    float tangent = fallAng+bend;
    vec2 across = vec2(-fDir.y,fDir.x);
    vec2 centre = vec2(0.0);
    float lift = h;
    if (isUpper > 0.5) {
      // Mean tilt of a quadratic tangent, stable at zero curvature.
      float halfArc = bend/3.0;
      float chord = stem*(1.0-bend*bend*(2.0/45.0));
      float tilt = fallAng+halfArc;
      float drop = smoothstep(0.69,1.51,fallAng);
      centre = fDir*(chord*sin(tilt)+uFlex.z*0.052)
             + across*(0.026*sin(ph*3.0)*uFlex.z + 0.036*s*s*uFlex.y*sin(ph));
      lift = mix(breakH,0.032,drop) + chord*cos(tilt) - 0.023*uFlex.z*(1.0-drop);
    } else {
      tangent = 0.0;
    }
    float ca = cos(tangent), sa = sin(tangent);
    float along = dot(lp.xz,fDir);
    float dy = lp.y-h;
    lp.xz += centre + fDir*(along*(ca-1.0) + dy*sa);
    lp.y = lift + dy*ca - along*sa;
    float nAlong = dot(ln.xz,fDir);
    ln.xz += fDir*(nAlong*(ca-1.0) + ln.y*sa);
    ln.y = ln.y*ca - nAlong*sa;
    lp.xz += calmSway*h*h*vec2(0.75,0.65);

    // Independent flutter, swept tips and lateral spread on contact.
    float limb = smoothstep(0.026,0.15,length(inPos.xz));
    float flex = max(bDist*(1.0-0.64*h*h),limb*0.48);
    float phase = ph + h*71.0 + dot(inPos.xz,across)*13.0;
    float flutter = sin(uTime*3.4 + phase + bDist*2.0);
    float impact = smoothstep(0.86,1.50,fallAng);
    float recoil = sin(phase+uTime*12.7) * (0.0015*impact+0.019*abs(uFlex.y));
    // Each bough twists about the branch axis as the tip unloads.
    float gustPhase = phase*.42 + uTime*14.5 - 4.1*bDist;
    float wind = uFlex.y*flex*(.68+.32*sin(gustPhase));
    float twist = uFlex.y*limb*flex*(.021+.019*sin(gustPhase));
    lp.xz += across*twist*dot(inPos.xz,fDir)*4.5;
    lp.y += twist*dot(inPos.xz,across)*3.;
    ln = normalize(ln+vec3(across.x,0,across.y)*twist*5.);
    // Whorls unload at different angles, then rake backwards on contact.
    float fall = uTreeDir.z;
    float wave = smoothstep(0.08,0.57,fall)*(1.0-smoothstep(0.66,1.0,fall));
    float load = limb*wave*(0.038+0.027*sin(phase-6.1*fall))*flex;
    lp.xz -= fDir*load*ca;
    lp.y += load*sa;
    // Compress only the tips that rake the ground. Peel the upstream
    // forks back before the weight of the bole comes down on them.
    float rake = smoothstep(.4,.99,fall)*smoothstep(.11,.87,bDist);
    float slap = sin(27.0*fall+phase)*wave;
    lp.xz += across*flex*(.014*slap+.032*rake*sign(dot(inPos.xz,across)));
    lp.y += limb*flex*(.021*slap-.017*rake);
    lp.xz += across*limb*(0.029*wave*sin(phase+fall*8.4)+0.011*recoil);
    lp.y += flex*flex*(recoil - impact*0.014*limb);
    lp.xz += fDir*(wind*0.083) + across*(flex*flutter*(0.0025+0.026*whipAmt));
    lp.y += wind*(0.031+0.033*cos(phase+uTime*12.0));
    if (isUpper > 0.5) {
      float under = max(0.0,0.014-lp.y);
      float sweep = smoothstep(0.68,0.9,fall);
      lp.xz += across*under*sweep*0.76*sign(dot(inPos.xz,across));
      lp.xz -= fDir*under*0.29*uFlex.w;
      lp.y += under*sweep*0.97;
    }

    vec4 wp = uModel * vec4(lp, 1.0);
    worldPos = wp.xyz;
    if (fallAng > 0.38 && isUpper > 0.5) {
      float slope = treeGround(wp.xz) - treeGround(uModel[3].xz);
      worldPos.y += slope * smoothstep(0.38,1.48,fallAng);
    }
    if (isUpper > 1.5 && isUpper < 4.0 && uAfterSnap > 0.0) {
      // Loose sprays peel away from the crown and settle independently.
      float seed = isUpper-2.0;
      float age = max(0.0,uAfterSnap-seed*0.18);
      float drift = 1.0-exp(-age*(1.9+seed));
      vec2 wind = (mat3(uModel)*vec3(fDir.x,0.0,fDir.y)).xz;
      vec2 crosswind = vec2(-wind.y,wind.x);
      vec3 loose = inPos;
      float twist = (5.0+seed*3.0)*drift;
      mat2 turn = mat2(cos(twist),sin(twist),-sin(twist),cos(twist));
      loose.xz = turn*loose.xz*0.62;
      loose.y = mix(h,loose.y,0.65);
      vec3 free = (uModel*vec4(loose,1.0)).xyz;
      free.xz += drift*(wind*(0.15+0.56*seed)+crosswind*0.23*sin(ph+12.0*seed));
      free.y -= age*age*(5.8+seed*3.0);
      free.y = max(free.y,treeGround(free.xz)+0.04+0.15*bDist);
      float peel = smoothstep(0.0,0.44,age);
      ln.xz = mix(ln.xz,turn*inNorm.xz,peel);
      worldPos = mix(worldPos,free,peel);
    }
    worldNorm = normalize(mat3(uModel) * ln);
    if (isUpper>=4.0 && uAfterSnap>0.0)
      loosePose(int(isUpper)-4,inPos,inNorm,worldPos,worldNorm);
  } else if (uMode == 2) {
    // BTR-80 APC: partId 1..8 are independent spinning deep-tread wheels with per-wheel suspension travel!
    int pid = int(inExtra.y + 0.5);
    float dropW = 0.0;
    if (pid >= 1 && pid <= 8) {
      float ca = cos(uApcWheelAngle), sa = sin(uApcWheelAngle);
      vec3 rp = vec3(lp.x, lp.y * ca - lp.z * sa, lp.y * sa + lp.z * ca);
      vec3 rn = vec3(ln.x, ln.y * ca - ln.z * sa, ln.y * sa + ln.z * ca);
      lp = rp + uApcWheels[pid - 1];
      ln = rn;
      dropW = uApcWheelDrop[pid - 1];
    }
    vec4 wp = uModel * vec4(lp, 1.0);
    wp.y += dropW;
    worldPos = wp.xyz;
    worldNorm = normalize(mat3(uModel) * ln);
  } else if (uMode == 3) {
    // Sample 60 Hz rigid-body poses from a shared RGBA32F texture.
    int pid = int(inExtra.y + 0.5);
    vec4 pos4 = texelFetch(uDynPoseTex, ivec2(0, pid), 0);
    vec4 q    = texelFetch(uDynPoseTex, ivec2(1, pid), 0);
    vec3 split = vec3(0);
    if (inExtra.x == 6.0) {
      // The pane fractures along a fan of cracks. Fragments inherit the
      // rigid body trajectory, then scatter and settle over the ground.
      vec2 centre = inExtra.zw;
      float seed = sin(dot(centre,vec2(23.1,39.7))+inExtra.y*28.5);
      float age = max(0.0,uTime-${cabinImpact}-.025-.012*seed);
      float burst = smoothstep(0.0,0.19,age);
      float turn = (1.0-exp(-age*3.0))*(5.3+seed*2.7);
      mat2 spin = mat2(cos(turn),sin(turn),-sin(turn),cos(turn));
      lp.xy -= centre;
      lp.yz = spin*lp.yz;
      ln.yz = spin*ln.yz;
      // Only a narrow sliver stays together after the initial crack.
      // The fine spray is carried by the separate particle pass.
      lp *= 1.0 - (0.915+0.038*seed)*burst;
      lp.xy += centre;
      split = vec3(centre.x*5.7+seed*0.52,0.43*seed,1.35*seed+0.69)*burst;
    } else if (inExtra.x == 4.0 && inExtra.z > 1.0) {
      float lane = fract(inExtra.z);
      float seed = sin(inExtra.y*13.4+lane*40.3);
      float age = max(0.0,uTime-${cabinImpact}-.084-.058*seed-.024*sin(inExtra.y*4.62));
      float give = smoothstep(0.0,0.37,age);
      float bow = sin(age*12.0+seed)*exp(-1.32*age);
      float tilt = (0.43*bow+0.19*seed)*give;
      mat2 hinge = mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt));
      lp.xz = hinge*lp.xz;
      ln.xz = hinge*ln.xz;
      lp.y += give*(0.14*bow+0.055*seed)*lp.z;
      split = vec3((lane-0.5)*0.84,0.41*bow,seed*0.65)*give;
    }
    worldPos = pos4.xyz + quatRotate(q,lp) + split;
    if (dot(split,split)>0.0) worldPos.y = max(worldPos.y,treeGround(worldPos.xz)+0.01);
    worldNorm = normalize(quatRotate(q, ln));
    if (inExtra.x==4.0 && inExtra.z>=2.0)
      loosePose(int(inExtra.z)-2,inPos,inNorm,worldPos,worldNorm);
    if (inExtra.x==4.0 && inExtra.z<0.0)
      loosePose(int(-inExtra.z)-1,inPos,inNorm,worldPos,worldNorm);
  } else if (uMode == 4) {
    // Roadside winter shrubs flexing heavily in wind & blast
    float h = clamp(lp.y / 1.8, 0.0, 1.0);
    float whip = uTreeParams.y;
    float sway = sin(uTime * 2.8 + uTreeDir.w + h * 4.0) * 0.06 * h;
    lp.x += sway + uTreeDir.x * whip * h * 0.72;
    lp.z += sway * 0.5 + uTreeDir.y * whip * h * 0.72;
    lp.y -= whip * h * 0.25;
    vec4 wp = uModel * vec4(lp, 1.0);
    worldPos = wp.xyz;
    worldNorm = normalize(mat3(uModel) * ln);
  } else {
    vec4 wp = uModel * vec4(lp, 1.0);
    worldPos = wp.xyz;
    worldNorm = normalize(mat3(uModel) * ln);
  }
}
`;

// =============================================================================
// 1. SHADOW MAP SHADER (Directional 2048x2048 with feathery needle cutout)
// =============================================================================
export const SHADOW_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aExtra;

uniform mat4 uLightVP;
${COMMON_QUAT_GLSL}
${MESH_DEFORM_GLSL}

out vec2 vUv;
out float vMatId;

void main() {
  vec3 wp, wn;
  deformVertex(aPos, aNorm, aExtra, wp, wn);
  vUv = aExtra.x==2.0 ? vec2(aUv.x,1.0-aUv.y) : aUv;
  vMatId = aExtra.x;
  gl_Position = uLightVP * vec4(wp, 1.0);
}
`;

export const SHADOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
in float vMatId;
uniform sampler2D uSpruceAlbedo;
void main() {
  // Feathered pine needle cutout shadows!
  if (abs(vMatId - 2.0) < 0.4) {
    float a = texture(uSpruceAlbedo, vUv).a;
    if (a < 0.29) discard;
  }
}
`;

// =============================================================================
// SHARED PBR LIGHTING + SHADOW + ATMOSPHERE + SPOTLIGHTS INCLUDE
// =============================================================================
export const THERMAL_VISIBILITY = `
uniform vec2 uHeat;
uniform sampler2D uHorizon;
uniform vec4 uHeatBounds;
float flashVisibility(vec3 p) {
  vec2 uv = (p.xz-uHeatBounds.xy)/uHeatBounds.zw;
  vec2 edge = min(uv,1.0-uv)*uHeatBounds.zw;
  vec4 heights = textureLod(uHorizon,uv,0.0)*63.75;
  vec4 shade = smoothstep(vec4(p.y-0.65),vec4(p.y+0.9),heights);
  return 1.0 - dot(shade,vec4(0.23))*smoothstep(0.0,6.0,min(edge.x,edge.y));
}
`;

const PBR_LIGHTING_GLSL = /* glsl */ `
uniform vec3 uCamPos;
${THERMAL_VISIBILITY}
${valleyGLSL}
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;
uniform mat4 uLightVP;
uniform sampler2D uShadowMap;
uniform float uShadowEnabled;
uniform float uShadowStart;
uniform float uCloudShadow;
uniform vec3 uBlastCenter;
uniform float uPowderRadius;
uniform float uCamWaveT;
uniform float uFlashGlow;
uniform vec4 uBrush[${brushFires.length}];
uniform float uTime;

// Dynamic local lights & APC skid-mark coordinates
uniform vec3 uApcPos;
uniform vec3 uApcFwd;
uniform vec2 uApcLights;    // x=leftHeadlight, y=rightHeadlight
uniform vec3 uCabinEmberPos;
uniform float uCabinGlow;
uniform vec4 uSpark0;       // xyz=pos, w=intensity
uniform vec4 uSpark1;       // xyz=pos, w=intensity

const float PI = 3.14159265359;

float D_GGX(float NdotH, float r) {
  float a = r * r;
  float a2 = a * a;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-5);
}

float G_SchlickGGX(float NdotV, float r) {
  float k = (r + 1.0) * (r + 1.0) * 0.125;
  return NdotV / max(NdotV * (1.0 - k) + k, 1e-5);
}

vec3 F_Schlick(float cosT, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosT, 0.0, 1.0), 5.0);
}

float sampleShadowPCF(vec3 wp, vec3 N) {
  if (uShadowEnabled < 0.5 || gl_FragCoord.x < uShadowStart) return 1.0;
  float bias = max(0.0014 * (1.0 - dot(N, uKeyDir)), 0.00055);
  vec4 lp = uLightVP * vec4(wp + N * 0.08, 1.0);
  vec3 proj = lp.xyz / lp.w * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) {
    return 1.0;
  }
  vec2 texel = vec2(1.0 / 2048.0);
  float occ = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float d = texture(uShadowMap, proj.xy + vec2(x, y) * texel * 1.25).r;
      occ += (proj.z - bias > d) ? 0.0 : 1.0;
    }
  }
  vec3 edge = min(proj, 1.0 - proj);
  float inset = min(min(edge.x, edge.y), edge.z);
  return mix(1.0, occ / 9.0, smoothstep(0.012, 0.095, inset));
}

// Sweeping mushroom cap shadow projected down onto the winter valley floor in Phase 5!
float mushroomCapShadow(vec3 wp) {
  if (uCloudShadow < 0.005) return 1.0;
  vec2 d = wp.xz - vec2(18.0, -780.0);
  float dist = length(d);
  // Broad penumbra shadow extending across valley under mushroom cap
  float shadowDisc = 1.0 - smoothstep(140.0, 820.0, dist);
  return 1.0 - shadowDisc * uCloudShadow * 0.72;
}

vec3 evalPBR(vec3 wp, vec3 N, vec3 V, vec3 albedo, float rough, float metal, float ao, float translucency) {
  vec3 F0 = mix(vec3(0.04), albedo, metal);
  // Keep the yard in its fine shadow map. Across the valley the moving
  // light comes from a different bearing on each face of the mountain.
  vec3 toSource = uBlastCenter - wp;
  float range = max(1.,length(toSource));
  float farField = smoothstep(44.,144.,distance(wp.xz,vec2(-2.,-38.)));
  vec3 radial = toSource/range;
  vec3 L = normalize(mix(uKeyDir,radial,farField*uDisc.x)+vec3(0.,.0001,0.));
  vec3 H = normalize(V + L);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  float sh = sampleShadowPCF(wp, N) * mushroomCapShadow(wp);
  if (uShadowEnabled>.5 && gl_FragCoord.x>=uShadowStart && uDisc.x>0.)
    sh *= mix(1.,ridgeLight(wp,uBlastCenter.y),farField);
  float falloff = 1.72/(1.+range*range/790000.);
  vec3 incident = uKeyColor * mix(1.,falloff,farField*uDisc.x);
  // Snow high on the sunward face picks up warm direct light while
  // the lee side sees mainly skylight.
  float alpine = smoothstep(25.,136.,wp.y)*farField*uDisc.x;
  incident *= mix(vec3(1.),vec3(1.34,1.05,.84),alpine);

  vec3 F = F_Schlick(VdotH, F0);
  float D = D_GGX(NdotH, max(rough, 0.045));
  float G = G_SchlickGGX(NdotV, rough) * G_SchlickGGX(NdotL, rough);
  // Rough granular snow is retro-reflective, NOT a grazing Fresnel mirror! Attenuate grazing specular for matte dielectrics.
  float matteSnowDamp = mix(1.0, 0.06, (1.0 - metal) * smoothstep(0.40, 0.68, rough));
  vec3 spec = min((D * G * F) / max(4.0 * NdotV * NdotL, 0.001) * matteSnowDamp, vec3(1.6));
  vec3 kD = (1.0 - F * matteSnowDamp) * (1.0 - metal);

  vec3 direct = (kD * albedo / PI + spec) * incident * NdotL * sh;

  // Backlit translucent glow for pine needles & snow rims during blinding horizon flash!
  if (translucency > 0.001) {
    float backLit = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * 0.75 + max(0.0, dot(-N, L)) * 0.35;
    direct += albedo * incident * translucency * backLit * (0.45 + 0.55 * sh) * 0.65;
  }

  // Hemispheric polar blue-hour ambient + subtle Fresnel sky reflection on icy ruts/glass/armor
  float hemi = N.y * 0.5 + 0.5;
  vec3 envDiff = mix(uAmbientGround, uAmbientSky, hemi) * albedo * ao;
  envDiff *= mix(vec3(1.),vec3(.55,.69,.97),alpine);
  vec3 R = reflect(-V, N);
  float skyH = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 envSpecCol = mix(uAmbientGround * 1.1, uAmbientSky * 2.2, skyH);
  // Horizon fireball specular reflection ONLY on smooth ice/glass/steel (NEVER a bright stripe on matte snow!)
  float smoothRefl = pow(clamp(1.0 - rough, 0.0, 1.0), 2.4);
  float fireRefl = pow(max(dot(R, normalize(uBlastCenter - wp)), 0.0), mix(6.0, 38.0, 1.0 - rough));
  envSpecCol += vec3(1.0, 0.58, 0.22) * fireRefl * uFlashGlow * sh * smoothRefl * 0.85;
  vec3 Fenv = F_Schlick(NdotV, F0);
  vec3 envSpec = envSpecCol * Fenv * (1.0 - rough * 0.85) * matteSnowDamp * ao;

  vec3 color = direct + envDiff * (1.0 - metal) + envSpec;

  // --- LOCAL DYNAMIC POINT / SPOT LIGHTS ---
  // 1) BTR-80 Twin Headlights illuminating icy snowy road & snowbanks ahead of the APC!
  float headPow = uApcLights.x + uApcLights.y;
  if (headPow > 0.01) {
    vec3 hlOrigin = uApcPos + vec3(0.0, 1.48, 0.0) + uApcFwd * 3.85;
    vec3 toP = wp - hlOrigin;
    float d2 = dot(toP, toP);
    if (d2 < 2400.0) {
      float d = sqrt(d2);
      vec3 lDir = -toP / max(d, 0.001);
      float cone = dot(-lDir, normalize(uApcFwd + vec3(0.0, -0.11, 0.0)));
      float spot = smoothstep(0.68, 0.94, cone);
      float att = spot * (1.0 - smoothstep(980.0,2400.0,d2)) / (1.0 + 0.022 * d2);
      float ndl = max(dot(N, lDir), 0.0);
      vec3 hlCol = vec3(1.0, 0.88, 0.66) * (7.5 * headPow * att);
      color += (albedo / PI + F0 * 0.35) * hlCol * ndl;
    }
  }

  // 2) Warm Cabin Hearth Firelight (cozy window glow in Phase 1-3, blazing smoldering ruin in Phase 5!)
  if (uCabinGlow > 0.01) {
    vec3 toC = uCabinEmberPos - wp;
    float d2 = dot(toC, toC);
    if (d2 < 900.0) {
      float d = sqrt(d2);
      float att = (1.0-smoothstep(320.0,900.0,d2)) / (1.0 + 0.08 * d2);
      float ndl = max(dot(N, toC / max(d, 0.001)), 0.15);
      color += albedo * vec3(1.0, 0.48, 0.14) * (uCabinGlow * 4.2 * att * ndl);
    }
  }

  // Light from the same branches that inject heat into the yard.
  if (uTime>9.0 && abs(wp.x)<28.0 && abs(wp.z+36.0)<37.0) {
    for (int i=0;i<${brushFires.length};i++) {
      vec3 toFire = uBrush[i].xyz-wp;
      float r2 = dot(toFire,toFire);
      float falloff = (1.0-smoothstep(18.0,66.0,r2))/(1.0+1.62*r2);
      float diffuse = max(dot(N,toFire)*inversesqrt(r2+0.001),0.0);
      vec3 halfFire = normalize(V+normalize(toFire));
      float sheen = pow(max(dot(N,halfFire),0.),mix(135.,11.,rough));
      float specular = sheen*(1.-rough)*(1.-rough)*8.0;
      color += vec3(1.,.30,.046)*uBrush[i].w*falloff*
               (.044+albedo*(.51+3.1*diffuse)+specular*diffuse);
    }
  }

  // 3) Snapping Power-Line Electrical Cyan-White Arc Flashes!
  if (uSpark0.w > 0.01) {
    vec3 toS = uSpark0.xyz - wp;
    float d2 = dot(toS, toS);
    if (d2 < 700.0) {
      float att = (1.0-smoothstep(25.0,178.0,d2)) / (1.0 + 0.07 * d2);
      color += albedo * vec3(0.78, 0.86, 1.0) * (uSpark0.w * 3.4 * att);
    }
  }
  if (uSpark1.w > 0.01) {
    vec3 toS = uSpark1.xyz - wp;
    float d2 = dot(toS, toS);
    if (d2 < 700.0) {
      float att = (1.0-smoothstep(25.0,178.0,d2)) / (1.0 + 0.07 * d2);
      color += albedo * vec3(0.78, 0.86, 1.0) * (uSpark1.w * 3.4 * att);
    }
  }

  return color;
}

// Multi-plane polar alpine aerial perspective + blazing horizon fireball in-scattering!
vec3 applyAtmosphere(vec3 color, vec3 wp, vec3 V) {
  float dist = length(wp - uCamPos);
  // Cool polar twilight valley mist clinging lower in the basin (y < 45m)
  float heightFog = exp(-max(0.0, wp.y - 4.0) * 0.012);
  float fogAmt = 1.0 - exp(-dist * (0.00025 + 0.00038 * heightFog));
  fogAmt = clamp(fogAmt, 0.0, 0.78);

  vec3 viewDir = normalize(wp - uCamPos);
  vec3 toBlast = normalize(uBlastCenter - uCamPos);
  float sunAlign = max(dot(viewDir, toBlast), 0.0);

  vec3 twilightFog = mix(vec3(0.032, 0.056, 0.112), vec3(0.075, 0.125, 0.220), clamp(viewDir.y * 2.5 + 0.25, 0.0, 1.0));
  // Localise the glare so the backs of ridges stay in cold skylight.
  vec3 nuclearFog = mix(vec3(.11,.065,.037),vec3(1.,.54,.22),pow(sunAlign,8.0))
                  * (uFlashGlow*.18);
  nuclearFog *= 1.-.56*smoothstep(42.,210.,wp.y);
  vec3 fogCol = twilightFog * (1.0 - uCloudShadow * 0.40) + nuclearFog;

  // Brief post-shockwave low suspended dust haze synced strictly to LOCAL camera wave arrival uCamWaveT!
  float dtCam = uTime - uCamWaveT;
  float postDust = smoothstep(0.05, 0.85, dtCam) * exp(-max(0.0, dtCam - 0.85) * 0.65);
  float dustFog = clamp((1.0 - exp(-dist * 0.0075)) * postDust * 0.34, 0.0, 0.44);
  vec3 dustCol = vec3(0.11, 0.092, 0.082) + vec3(0.32, 0.14, 0.04) * (uFlashGlow * 0.25);

  color = mix(color, fogCol, fogAmt);
  color = mix(color, dustCol, dustFog);
  // Match the distant haze to the sky at the far clip, including reverse views.
  vec3 horizon = vec3(.095,.155,.265)*(1.-uCloudShadow*.35);
  return mix(color,horizon,smoothstep(2460.,3520.,dist));
}
`;

// =============================================================================
// 2. ADAPTIVE ALPINE TERRAIN PBR SHADER
// =============================================================================
export const TERRAIN_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aSurf; // onRoad, rut, river, rockMask

uniform mat4 uViewProj;
uniform float uTime;
uniform float uPowderRadius;
${valleyGLSL}
${driftGLSL}
${snowGLSL}
out float vDriftLag;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out vec4 vSurf;

void main() {
  vWorldPos = aPos;
  vDriftLag = slopeDrift(aPos.xz).x;
  float front = uPowderRadius - distance(aPos.xz,basinOrigin) - vDriftLag;
  float drift = sin(aPos.x*0.57+sin(aPos.z*0.75))+cos(aPos.z*1.14+aPos.x*0.44);
  float powder = 0.135*exp(-abs(front-3.0-drift*2.7)*0.088)
               + smoothstep(-1.0,36.0,front)*(0.035*drift-0.048);
  float field = (1.0-aSurf.z)*(1.0-aSurf.w)*(1.0-0.69*aSurf.x);
  vWorldPos.y += snowHeight(aPos.xz,uTime) + powder*field;
  vWorldNorm = aNorm;
  vUv = aUv;
  vSurf = aSurf;
  gl_Position = uViewProj * vec4(vWorldPos, 1.0);
}
`;

export const TERRAIN_FS = /* glsl */ `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
in vec4 vSurf;
in float vDriftLag;

${snowGLSL}
uniform sampler2D uSnowNormRough;
uniform highp sampler3D uRelief;
uniform sampler2D uGrove;
uniform highp sampler2D uTracks;
uniform vec4 uTrackBounds;
uniform float uTrackSeconds;
uniform sampler2D uRoadAlbedo;
uniform sampler2D uRoadNormRough;

${PBR_LIGHTING_GLSL}

out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 N = normalize(vWorldNorm);
  float onRoad = vSurf.x;
  float rut = vSurf.y;
  float river = vSurf.z;
  float rockMask = vSurf.w;

  // Smooth organic wind-swept winter snow normals (ZERO periodic washboard lines!)
  mat2 rot1 = mat2(0.80, -0.60, 0.60, 0.80);
  mat2 rot2 = mat2(0.93,  0.36, -0.36, 0.93);
  vec4 sn1 = texture(uSnowNormRough, rot1 * (vWorldPos.xz * 0.045));
  vec4 sn2 = texture(uSnowNormRough, rot2 * (vWorldPos.xz * 0.13) + vec2(0.37, 0.19));
  vec3 snowN = normalize(vec3(
    (sn1.r * 2.0 - 1.0) * 0.065 + (sn2.r * 2.0 - 1.0) * 0.035,
    1.0,
    (sn1.g * 2.0 - 1.0) * 0.065 + (sn2.g * 2.0 - 1.0) * 0.035
  ));

  // Road icy twin wheel ruts + packed slush/gravel detail (smooth longitudinal wheel tracks, ZERO crosswise ripples!)
  vec2 roadUv = vec2(vUv.x * 0.85, vUv.y * 0.22);
  vec3 rdAlb = texture(uRoadAlbedo, roadUv).rgb;
  vec4 rdNR  = texture(uRoadNormRough, roadUv);
  vec3 rdN   = normalize(vec3((rdNR.r * 2.0 - 1.0) * 0.09, 1.0, (sn2.g * 2.0 - 1.0) * 0.02));

  // Crisp winter snow albedo (matte cold snow — NEVER a glowing specular strip!)
  vec3 snowAlb = vec3(0.76, 0.82, 0.90) * (0.94 + 0.10 * sn1.b);
  float snowRough = clamp(0.72 + sn1.a * 0.20, 0.66, 0.92);

  // Exposed dark slate alpine mountain cliff rock streaked with windblown snow (concepts/c/05-mushroom.jpg!)
  // Slanted bedding planes. Wind fills the low-angle shelves, exposing steep faces.
  vec3 bed = vec3(vWorldPos.x * 0.5, vWorldPos.y * 1.8 - vWorldPos.z * 0.42, vWorldPos.z * 0.67);
  float seams = texture(uRelief, bed / (64.0 * 20.0)).r - 0.5;
  float grain = texture(uRelief, (bed / 5.2 + 1.55 * seams) / 64.0).r - 0.5;
  float chips = texture(uRelief, (bed / 1.7 + 1.12 * grain) / 64.0).r - 0.5;
  float relief = seams * 0.52 + grain * 0.32 + chips * 0.16;
  float outcrop = (1.0 - N.y) * 1.2 + relief;
  float scree = smoothstep(25.0, 124.0, vWorldPos.y) * smoothstep(64.0, 315.0, abs(vWorldPos.x));
  float rockBlend = max(rockMask * smoothstep(-0.25, 0.25, outcrop),
                        scree * smoothstep(-0.05, 0.27, outcrop));
  snowN.xz += vec2(grain, chips) * scree * 0.56;
  vec3 rockAlb = vec3(0.065, 0.078, 0.1) * (1.0 - relief * 1.65 + chips * 0.5);
  snowAlb *= 1.0 - relief * mix(0.08, 0.5, scree);
  vec2 uvGrove = (vWorldPos.xz + vec2(768,864)) / vec2(1536,1024);
  vec2 groveEdge = min(uvGrove,1.-uvGrove);
  float shade = texture(uGrove, uvGrove).r*smoothstep(.0,.015,min(groveEdge.x,groveEdge.y));
  snowAlb *= 1.0 - shade * 0.68;

  vec3 albedo = mix(snowAlb, rockAlb, rockBlend);
  float rough = mix(snowRough, 0.84, rockBlend);
  float metal = 0.0;

  // Blend packed snowy road + PATCHY broken icy puddles inside the TWO separate wheel tracks (ZERO center bright strip!)
  float distBlast = length(vWorldPos.xz - vec2(18.0, -780.0));
  float swept = smoothstep(distBlast - 10.0, distBlast + 26.0, uPowderRadius - vDriftLag);
  if (onRoad > 0.01) {
    // Center road crown & tracks stay realistic matte packed winter snow; ONLY sparse broken slush/ice patches catch subtle glints!
    vec3 packedSnow = mix(snowAlb * 0.80, rdAlb * 0.60, 0.22 + 0.44 * rut);
    float puddleWave = 0.5 + 0.5 * sin(vWorldPos.z * 0.31 + sin(vWorldPos.z * 0.13) * 2.1 + vWorldPos.x * 0.7);
    float puddleN = texture(uSnowNormRough, vWorldPos.xz * vec2(0.09, 0.055) + vec2(0.17, 0.63)).b;
    float icePatch = smoothstep(0.52, 0.86, rut) * smoothstep(0.62, 0.88, puddleWave) * smoothstep(0.54, 0.80, puddleN);
    vec3 iceTint = mix(packedSnow, vec3(0.12, 0.145, 0.185) * (0.50 + 0.65 * rdAlb), icePatch * 0.82);
    albedo = mix(albedo, iceTint, onRoad);
    // Keep packed snow matte (0.82) and sparse frozen slush ruts realistic satin winter snow-ice (0.70, ZERO glowing puddle dash!)
    float roadRough = mix(0.82, 0.70, icePatch);
    rough  = mix(rough, mix(roadRough, 0.88, swept * 0.80), onRoad);
    snowN  = normalize(mix(snowN, rdN, onRoad * 0.75));
  }

  // Frozen dark valley river ice reflecting polar sky, golden cloud ceiling & rising mushroom!
  if (river > 0.01) {
    vec3 riverIce = mix(vec3(0.04, 0.07, 0.12), vec3(0.18, 0.24, 0.31), sn2.b * 0.35);
    albedo = mix(albedo, riverIce, river);
    rough  = mix(rough, 0.09, river);
    snowN  = normalize(mix(snowN, vec3(0.0, 1.0, 0.0), river * 0.85));
  }

  if (onRoad > 0.01) {
    albedo *= mix(1.0, clamp(0.98 + (sn1.g + sn2.r - 1.0) * 0.34, 0.6, 1.2), onRoad);
  }

  // A thin, wet crust appears in the light before the powder moves.
  float mottling = smoothstep(-0.19,0.2,0.6*(sn1.g-0.5)+0.4*(sn2.r-0.5)+grain);
  float exposed = flashVisibility(vWorldPos) * (1.0-rockBlend) * (1.0-river);
  float snow = (1.0-rockBlend)*(1.0-river);
  float nearYard = 1.0-smoothstep(42.0,114.0,length(vWorldPos.xz-vec2(0,-37)));
  float thaw = uHeat.x * exposed * (0.55+0.45*mottling) * (1.0-0.13*swept);
  // Clumps in the lee of the vehicle keep their diffuse blue-white crust.
  float melt = smoothstep(0.30,0.76,thaw+0.22*(sn1.r-0.5));
  albedo *= mix(vec3(1.0),vec3(0.66,0.71,0.79),melt);
  albedo *= mix(vec3(1),vec3(0.54,0.60,0.66),thaw);
  float slick = melt*smoothstep(.34,.79,sn1.b*.51+sn2.r*.49+.2*rut);
  rough = mix(rough,.31-.17*slick,thaw*(.72+.28*rut));
  albedo *= 1.0-.33*slick*nearYard;

  // Snow darkens as the front strips away the surface.
  if (swept > 0.005) {
    // Granular slush survives between exposed streaks. Stretch deposits
    // along the direction of travel and shelter the lee of local obstacles.
    vec3 breakup = vec3(vWorldPos.xz*vec2(.73,.31),6.2);
    float broad = textureLod(uRelief,(breakup*.27+3.1*relief)/64.0,0.0).r;
    float scour = textureLod(uRelief,(breakup+vec3(3.1*broad,1.4*chips,4.0))/64.0,0.0).r;
    float grit = textureLod(uRelief,(breakup*6.8+1.37*scour)/64.0,0.0).r;
    float churn = smoothstep(.19,.82,.39*broad+.41*scour+.20*grit+.18*chips);
    float mantle = swept*snow;
    float stand = textureLod(uGrove,uvGrove,4.0).g;
    float basin = 1.0-smoothstep(290.0,790.0,distBlast);
    float ash = mantle*clamp(.07+.28*basin+.75*stand+.19*shade+
                  nearYard*(.24+.32*thaw+.22*onRoad)+.51*(churn-.34),0.0,.95);
    float bare = mantle*smoothstep(.70,1.17,churn+.21*stand+.38*basin+
                 nearYard*(.34*thaw+.19*onRoad+.12*rut));
    vec3 deposit = mix(vec3(.185,.156,.132),vec3(.058,.048,.045),churn);
    albedo = mix(albedo,deposit,ash);
    albedo = mix(albedo,vec3(.048,.038,.033)*(.53+.81*grit+.44*rdAlb),bare);
    // Break the churned surface at the scale of grit, frozen clods and
    // individual flecks of bark. Use world coordinates to keep it still.
    float clods = textureLod(uRelief,(vWorldPos*10.4+3.1*grit)/64.0,0.0).r;
    float micro = 1.0-smoothstep(14.0,46.0,length(vWorldPos-uCamPos));
    vec3 chipUV = vWorldPos*vec3(57.0,23.0,39.0)+3.6*clods;
    float flakes = mix(.5,textureLod(uRelief,chipUV/64.0,0.0).r,micro);
    float wet = mantle*nearYard*smoothstep(.37,.84,.48*churn+.27*scour+.25*clods+
                .41*(grit-.5)+.28*(flakes-.47)+.16*thaw+.056*onRoad);
    float soils = smoothstep(.17,.61,.41*clods+.32*flakes+.45*grit-.12);
    albedo = mix(albedo,vec3(.098,.062,.039)*(.39+.75*clods+.74*flakes),wet*soils);
    float specks = smoothstep(.66,.93,flakes+.47*(clods-.5)+.31*(grit-.5));
    albedo *= 1.0-nearYard*mantle*micro*specks*(.26+.54*soils);
    // Fine ash settles over the first deposits, including the tyre marks.
    float settling = smoothstep(13.2,22.2,uTime)*nearYard*mantle;
    albedo *= 1.0-.54*settling*smoothstep(.45,.87,flakes+.22*grit);
    float glossy = mantle*melt*smoothstep(.37,.79,scour+0.24*(grit-.5))*
                   (1.0-.65*bare);
    rough = mix(rough,.85,ash*.77);
    rough = mix(rough,.17,glossy*(1.0-.52*wet));
    snowN.xz *= 1.0+.61*bare-.66*glossy;
  }

  // Contact patches from the rolling and sliding wheels. Compaction changes
  // snow colour, surface slope and specular response at the same time.
  vec2 uvTrack = (vWorldPos.xz - uTrackBounds.xy) / uTrackBounds.zw;
  if (all(greaterThan(uvTrack, vec2(0))) && all(lessThan(uvTrack, vec2(1)))) {
    vec4 printAt = textureLod(uTracks, uvTrack, 0.0);
    vec2 visible = smoothstep(vec2(-0.035),vec2(0.025),uTime - uTrackSeconds * printAt.ga);
    vec2 mark = printAt.rb * visible;
    vec2 px = 1.0 / vec2(textureSize(uTracks,0));
    vec2 dx = textureLod(uTracks,uvTrack+px.xy*vec2(2,0),0.0).rb -
              textureLod(uTracks,uvTrack-px.xy*vec2(2,0),0.0).rb;
    vec2 dz = textureLod(uTracks,uvTrack+px.xy*vec2(0,2),0.0).rb -
              textureLod(uTracks,uvTrack-px.xy*vec2(0,2),0.0).rb;
    vec2 slope = vec2(dot(dx,visible),dot(dz,visible));
    float stamp = max(mark.x,mark.y);
    float ice = clamp(0.93*stamp + 0.10*mark.y,0.0,1.0);
    float lip = (1.0-stamp)*length(slope);
    albedo *= 1.0 + 0.44*lip;
    albedo = mix(albedo,albedo*vec3(0.16,0.205,0.27),ice);
    albedo = mix(albedo,vec3(0.09,0.069,0.058),0.54*mark.y);
    rough = mix(rough,0.48 + 0.24*mark.y, stamp);
    N = normalize(N + vec3(slope.x,0.0,slope.y)*0.43);
  }

  if (uTime>7.0 && distance(vWorldPos.xz,vec2(0,-38))<80.0) {
    vec2 p = vWorldPos.xz;
    float base = snowHeight(p,uTime);
    vec2 slope = vec2(snowHeight(p+vec2(.125,0),uTime),snowHeight(p+vec2(0,.125),uTime))-base;
    N = normalize(N-vec3(slope.x,0,slope.y)*6.0);
    // Pulverised bark and soil outlast the displaced snow at contact.
    float dent = smoothstep(0.002,0.084,-base);
    albedo *= (1.0+base*2.85)*(1.0-.61*dent);
    rough = mix(rough,.43,dent);
  }

  // Combine terrain macro normal with micro detail normal
  vec3 T = normalize(cross(vec3(0.0, 0.0, 1.0), N));
  vec3 B = cross(N, T);
  vec3 finalN = normalize(T * snowN.x + B * snowN.z + N * snowN.y);
  finalN = normalize(mix(finalN,N,0.38*melt));

  // Contact ambient occlusion under BTR-80 hull & 8 tires + inside road ruts (grounds heavy armor firmly in snow!)
  float ao = (1.0 - rut * 0.22) * (1.0 - shade * 0.6);
  vec2 dApc = vWorldPos.xz - uApcPos.xz;
  vec2 apcF = normalize(uApcFwd.xz + vec2(1e-4));
  vec2 apcR = vec2(-apcF.y, apcF.x);
  float al = abs(dot(dApc, apcF));
  float aw = abs(dot(dApc, apcR));
  float underHull = (1.0 - smoothstep(1.15, 2.05, aw)) * (1.0 - smoothstep(3.05, 4.15, al));
  ao *= (1.0 - underHull * 0.74);
  // Contact shadow cast by the slowly expanding ash along the valley floor.
  float dustAge = max(0.0, uTime - 2.8);
  float dustReach = 18.0 + 344.0*(1.0-exp(-dustAge*0.11));
  float contact = 1.0-smoothstep(dustReach*0.68, dustReach+118.0,
                      distBlast + 15.0*(sn2.r-0.5) + 0.7*max(0.0,vWorldPos.y-10.0));
  ao *= 1.0 - 0.68*contact*smoothstep(0.6,2.4,dustAge);

  vec3 color = evalPBR(vWorldPos, finalN, V, albedo, rough, metal, ao, 0.0);
  float sheen = pow(max(0.0,dot(reflect(-V,finalN),normalize(uBlastCenter-vWorldPos))),12.0);
  color += vec3(1.0,0.51,0.23)*uHeat.y*thaw*(0.014+sheen*(0.28+0.51*mottling+0.63*slick));
  // A low veil of suspended powder joins the distant column to the snow.
  float drift = texture(uRelief, vec3(vWorldPos.xz*0.00052, dustAge*0.003)).r;
  float groundMist = 1.0-smoothstep(dustReach*0.77,dustReach+165.0,
                      distBlast + 90.0*(drift-0.42) + max(0.0,vWorldPos.y-10.0));
  color = mix(color, vec3(0.047,0.042,0.042) + uAmbientSky*0.16,
              groundMist*smoothstep(1.0,4.0,dustAge)*0.63);

  // View-dependent crystalline snow micro-sparkle in near foreground (within 65m)!
  float camDist = length(vWorldPos - uCamPos);
  if (camDist < 70.0 && rockBlend < 0.3 && river < 0.2) {
    vec2 cell = floor(vWorldPos.xz * 26.0);
    float h = hash12(cell + floor(V.xz * 12.0));
    float spk = smoothstep(0.995, 0.999, h) * (1.0 - camDist / 70.0) * (1.0 - swept * 0.7);
    color += uKeyColor * spk * 0.43;
  }

  color = applyAtmosphere(color, vWorldPos, V);
  fragColor = vec4(color, 1.-.41*slick*nearYard);
}
`;

// =============================================================================
// 3. UNIFIED HERO PBR MESH SHADER (Spruces, Log Cabin, Bullet Pieces, BTR-80, Poles, Wires)
// =============================================================================
export const MESH_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aExtra;

uniform mat4 uViewProj;
${COMMON_QUAT_GLSL}
${MESH_DEFORM_GLSL}

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out vec4 vExtra;
out vec4 vRest;

void main() {
  vec3 wp, wn;
  deformVertex(aPos, aNorm, aExtra, wp, wn);
  vWorldPos = wp;
  vWorldNorm = wn;
  vUv = aExtra.x==2.0 ? vec2(aUv.x,1.0-aUv.y) : aUv;
  vExtra = aExtra;
  vec3 rest = (uModel*vec4(aPos,1.0)).xyz;
  vec3 n = normalize(mat3(uModel)*aNorm);
  if (uMode == 3) {
    int part = int(aExtra.y+0.5);
    vec4 initial = texelFetch(uDynPoseTex,ivec2(3,part),0);
    rest = texelFetch(uDynPoseTex,ivec2(2,part),0).xyz + quatRotate(initial,aPos);
    n = quatRotate(initial,aNorm);
  }
  vRest = vec4(rest,dot(n,normalize(vec3(0.03,0.23,-1.0))));
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const MESH_FS = /* glsl */ `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
in vec4 vExtra;
in vec4 vRest;

uniform sampler2D uSpruceAlbedo;
uniform sampler2D uSpruceNormSnow;
uniform sampler2D uBarkAlbedo;
uniform sampler2D uBarkNormRough;
uniform sampler2D uLogAlbedo;
uniform sampler2D uLogNormRough;
uniform sampler2D uArmorAlbedo;
uniform sampler2D uArmorNormRough;
uniform sampler2D uBrickAlbedo;
uniform sampler2D uBrickNormRough;

uniform float uSnowStrip; // 0 = full heavy winter snow drape, 1 = snow ripped off by shockwave!

${PBR_LIGHTING_GLSL}

out vec4 fragColor;

void main() {
  int matId = int(vExtra.x + 0.5);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 N = normalize(vWorldNorm);
  if (!gl_FrontFacing) N = -N;

  // Approximate tangent frame from screen-space derivatives (robust on all curved boughs & rotated Bullet pieces!)
  vec3 dp1 = dFdx(vWorldPos);
  vec3 dp2 = dFdy(vWorldPos);
  vec2 duv1 = dFdx(vUv);
  vec2 duv2 = dFdy(vUv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
  mat3 TBN = mat3(T * invmax, B * invmax, N);

  vec3 albedo = vec3(0.5);
  float rough = 0.65;
  float metal = 0.0;
  float ao = 1.0;
  float translucency = 0.0;
  vec3 emissive = vec3(0.0);

  float facing = smoothstep(-0.04,0.86,vRest.w);
  float warmth = uHeat.x * flashVisibility(vRest.xyz + vec3(0,0.95,-0.5));

  if (matId == 2) {
    // BOTANICAL SPRUCE BOUGHS: rich deep boreal spruce needles + soft snow drape + live snow stripping!
    vec4 sa = texture(uSpruceAlbedo, vUv);
    if (sa.a < 0.29) discard;
    vec4 sn = texture(uSpruceNormSnow, vUv);
    vec3 tn = normalize(sn.rgb * 2.0 - 1.0);
    N = normalize(mix(N, TBN * tn, 0.50));

    // Continuous live snow-stripping: soft frost-to-needle blend (eliminates harsh black comic outlines!)
    float snowMask = smoothstep(0.04, 0.71, sn.a)*smoothstep(0.15,0.64,sa.a+sn.a*0.27);
    float pocket = 0.5 + 0.22*sin(vRest.x*3.1+vRest.y*4.4)
                         + 0.28*sin(vRest.z*5.7-vRest.x*2.7+vRest.y*1.9);
    float cover = smoothstep(0.06,0.87,pocket + 0.27*N.y);
    float strip = smoothstep(0.04+0.49*pocket,0.48+0.52*pocket,uSnowStrip);
    float snowAmt = snowMask * (0.32+0.68*cover) * (1.0 - strip*(1.0-0.044*cover))
                  * smoothstep(-0.68,0.51,N.y+0.34);
    vec3 needleCol = sa.rgb * vec3(0.68, 0.85, 0.72) + vec3(0.009,0.021,0.015);
    float dry = warmth * (0.16 + 0.72*facing) * smoothstep(0.05,0.88,vExtra.z + sn.r*0.22);
    snowAmt *= 1.0-.94*dry;
    needleCol = mix(needleCol,vec3(0.099,0.056,0.024)*(0.41+sa.g),dry*0.84);
    vec3 snowCol   = vec3(0.80, 0.86, 0.94);
    albedo = mix(needleCol, snowCol, clamp(snowAmt * 1.04, 0.0, 0.88));
    rough = mix(0.78,0.68-0.25*dry,snowAmt);
    ao     = 0.56 + 0.44 * vExtra.z;
    translucency = mix(0.84, 0.32, snowAmt);
    float toasted = strip*smoothstep(.18,.79,dry+.52*pocket);
    // Specks of glowing resin on branches in contact with the fire.
    if (uTime>9.0) {
      float coals = 0.0;
      for (int i=0;i<${brushFires.length};i++) {
        vec3 rel = uBrush[i].xyz-vWorldPos;
        coals += uBrush[i].w*(1.0-smoothstep(.45,6.4,dot(rel,rel)));
      }
      emissive += vec3(2.6,.38,.017)*coals*smoothstep(.71,.96,pocket+.19*(sa.g-.5));
    }
    albedo = mix(albedo,vec3(.039,.023,.013)*(.32+sa.g),toasted);
    translucency *= 1.0-.75*toasted;
  } else if (matId == 0) {
    albedo = vec3(0.80, 0.85, 0.93);
    rough = 0.74;
    ao = clamp(vExtra.z, 0.45, 1.0);
  } else if (matId == 1 || matId == 9) {
    // Dark furrowed boreal pine bark (1) & creosote utility poles (9)
    vec3 ba = texture(uBarkAlbedo, vUv * vec2(1.0, 3.0)).rgb;
    vec4 bn = texture(uBarkNormRough, vUv * vec2(1.0, 3.0));
    N = normalize(mix(N, TBN * normalize(bn.rgb * 2.0 - 1.0), 0.72));
    albedo = matId == 9 ? ba * vec3(0.30, 0.24, 0.20) : ba * vec3(0.38, 0.32, 0.28);
    rough = clamp(0.72 + bn.a * 0.24, 0.62, 0.96);
  } else if (matId == 3 || matId == 4) {
    // Weathered dark aged cabin logs (3) & planks/rafters/fence rails (4)
    vec2 uvL = matId == 3 ? vUv * vec2(1.4, 1.4) : vUv * vec2(0.8, 0.8);
    vec3 la = texture(uLogAlbedo, uvL).rgb;
    vec4 ln = texture(uLogNormRough, uvL);
    N = normalize(mix(N, TBN * normalize(ln.rgb * 2.0 - 1.0), 0.72));
    albedo = matId == 4 ? la * vec3(0.50, 0.43, 0.37) : la * vec3(0.58, 0.50, 0.42);
    rough = clamp(0.64 + ln.a * 0.28, 0.54, 0.94);
    ao = vExtra.z<0.0 ? 0.92 : clamp(vExtra.z, 0.45, 1.0);
    // Snow sticks to the rafters until their local edge starts lifting.
    float coat = smoothstep(0.16,0.34,vExtra.w);
    float fleck = texture(uBarkNormRough,vRest.xz*0.26).g-0.5;
    float loss = smoothstep(.0,.29,uTime-${cabinImpact}-(vRest.z+38.5)*.0076-.13+fleck*.24);
    float snowBias = mix(vExtra.w,0.87+1.24*fleck,coat)*(1.0-loss);
    snowBias *= 1.0-warmth*(0.18+0.57*facing)*(0.84+0.42*fleck);
    float topSnow = smoothstep(0.52, 0.86, N.y) * snowBias;
    albedo = mix(albedo, vec3(0.80, 0.86, 0.93), topSnow);
    rough  = mix(rough, 0.58, topSnow);
  } else if (matId == 5) {
    // Chimney masonry brick & foundation stone
    vec3 bra = texture(uBrickAlbedo, vUv * 1.4).rgb;
    vec4 brn = texture(uBrickNormRough, vUv * 1.4);
    N = normalize(mix(N, TBN * normalize(brn.rgb * 2.0 - 1.0), 0.72));
    albedo = bra * 0.65;
    rough = clamp(0.68 + brn.a * 0.25, 0.55, 0.94);
  } else if (matId == 6) {
    // Cabin Glass Panes: high-gloss Fresnel reflections catching blazing nuclear flash + warm interior hearth!
    albedo = vec3(0.03, 0.05, 0.08);
    rough  = 0.04;
    metal  = 0.20;
    float preBreak = 1.0 - smoothstep(.0,.058,uTime-${cabinImpact});
    vec3 reflection = reflect(-V,N);
    float edge = pow(1.0-clamp(abs(dot(N,V)),0.0,1.0),3.0);
    float glint = pow(max(0.0,dot(reflection,uKeyDir)),18.0);
    vec3 shard = mix(uAmbientGround,uAmbientSky,0.5+0.5*reflection.y)*(1.3+2.6*edge);
    shard += vec3(1.0,0.76,0.48)*glint*(0.78+uFlashGlow);
    vec2 frame = vRest.xy*vec2(4.4,1.3);
    float curtains = 0.58+0.16*sin(frame.x*1.72)+0.21*sin(frame.x+frame.y);
    float rim = smoothstep(2.8,2.95,uTime)*(1.0-smoothstep(3.26,4.52,uTime));
    vec3 pane = vec3(1.0,0.48,0.13)*curtains + (0.30+0.5*edge)*shard;
    pane += vec3(1.0,0.90,0.67)*rim*(6.0+2.0*sin(frame.x*0.15));
    emissive = mix(shard,pane,preBreak);
  } else if (matId >= 16 && matId <= 18) {
    // The Winter Front carrier stores the original panel paint per triangle.
    float rg = floor(vExtra.z + 0.5);
    vec3 paint = vec3(floor(rg / 256.0) / 255.0, mod(rg, 256.0) / 255.0, vExtra.w);
    vec4 wear = texture(uArmorNormRough, vUv * 0.53);
    vec3 chips = texture(uArmorAlbedo, vUv * 0.53).rgb;
    if (matId != 17) N=normalize(mix(N,TBN*normalize(wear.xyz*2.-1.),.65));
    float frost = smoothstep(0.52, 0.88, N.y) * smoothstep(0.44, 0.69, wear.a + chips.r * 0.27);
    frost *= 1.0-0.82*warmth;
    frost *= (1.0 - smoothstep(.02,.58,uTime-${cabinImpact})) * (matId == 16 ? 0.28 : 0.04);
    albedo = mix(pow(paint, vec3(1.95)) * (0.90 + chips * 0.85), vec3(0.76, 0.83, 0.92), frost);
    metal = matId == 18 ? 0.62 : 0.25;
    rough = matId == 17 ? 0.095 : 0.20 + wear.a * 0.22;
    ao = clamp((vWorldPos.y - uApcPos.y) * 0.54, 0.45, 1.0);
    if (matId == 17) {
      vec3 reflected = reflect(-V, N);
      float horizon = smoothstep(-0.2, 0.22, reflected.y);
      emissive = mix(vec3(0.016,0.038,0.045), uAmbientSky * 1.7, horizon);
    }
  } else if (matId == 7) {
    // BTR-80 Weathered Military Olive Armored Steel Hull & Turret (fixed vExtra.w snowBias so turret stays olive!)
    vec3 aa = texture(uArmorAlbedo, vUv * 1.5).rgb;
    vec4 an = texture(uArmorNormRough, vUv * 1.5);
    N = normalize(mix(N, TBN * normalize(an.rgb * 2.0 - 1.0), 0.58));
    albedo = mix(vec3(0.11, 0.14, 0.085), aa * 0.68, 0.72);
    rough = clamp(0.32 + an.a * 0.28, 0.24, 0.62);
    metal = 0.42;
    ao = clamp(vExtra.z, 0.5, 1.0);
    float frost = smoothstep(0.72, 0.94, N.y) * vExtra.w * (1.0 - smoothstep(7.92, 8.4, uTime));
    albedo = mix(albedo, vec3(0.74, 0.81, 0.89), frost * 0.55);
    rough  = mix(rough, 0.56, frost * 0.55);
  } else if (matId == 8) {
    // Deep-tread matte vulcanized black rubber military tires (with subtle snow dusting near ground contact!)
    albedo = vec3(0.024, 0.026, 0.030);
    rough = 0.82;
    ao = clamp(vExtra.z, 0.55, 1.0);
  } else if (matId == 10) {
    // Dark weathered steel / snapping power cables / gun barrel / interior shadow
    albedo = vec3(0.042, 0.046, 0.054);
    rough = 0.34;
    metal = 0.75;
  } else if (matId == 11) {
    // BTR-80 Twin Warm HDR Headlights (left shatters, right flickers in Phase 5!)
    float side = vWorldPos.x > uApcPos.x ? uApcLights.y : uApcLights.x;
    albedo = vec3(0.95, 0.92, 0.85);
    rough = 0.08;
    emissive = vec3(1.0, 0.90, 0.68) * (18.0 * side);
  } else if (matId == 12) {
    // BTR-80 Glowing Red Taillights (vivid cinema beacon in polar twilight!)
    float pulse = sin(uTime*24.1)*sin(uTime*9.5+3.1);
    float fade = smoothstep(16.2,19.5,uTime);
    float alive = (1.0-smoothstep(8.0,8.6,uTime)*.52)*(1.0-fade);
    alive *= 1.0-smoothstep(15.8,16.9,uTime)*smoothstep(.0,.42,pulse);
    albedo = vec3(0.4, 0.03, 0.02);
    rough = 0.12;
    emissive = vec3(1.0, 0.07, 0.02) * (13.0 * alive);
  } else if (matId == 13) {
    // Fresh pale shattered spruce splinter wood exposed right at snap point!
    albedo = vec3(0.78, 0.64, 0.44);
    rough = 0.78;
  } else if (matId == 14) {
    // White painted cabin window trim & ceramic pole insulators
    albedo = vec3(0.84, 0.86, 0.88);
    rough = 0.28;
  } else if (matId == 15) {
    // Smoldering glowing embers inside ruined cabin!
    float pulse = 0.75 + 0.25 * sin(uTime * 5.2 + vWorldPos.x * 3.0);
    albedo = vec3(0.12, 0.04, 0.02);
    emissive = vec3(1.0, 0.32, 0.05) * (6.5 * uCabinGlow * pulse);
  }

  // Scorch stays locked to the original wood grain as boards tumble.
  if (matId == 3 || matId == 4 || matId == 1 || matId == 9) {
    float grain = texture(uBarkNormRough,vUv*vec2(1.3,0.55)).r;
    float hot = warmth * (0.064+.936*facing);
    // Heat travels across the grain at the exposed eaves. Preserve this
    // burn pattern on the tumbling boards by working in rest space.
    vec3 eave = vRest.xyz-vec3(-12.2,25.9,-39.2);
    float ridge = length(eave*vec3(0.38,0.9,0.62)) + 0.62*(grain-0.5);
    float spread = smoothstep(3.95,7.75,uTime);
    float seams = texture(uBarkNormRough,vRest.xz*0.4+vRest.y*0.09).b;
    float burn = spread*(1.0-smoothstep(0.30,1.43,ridge-1.6*spread+0.69*(seams-0.5)));
    float charred = max(burn,smoothstep(0.26,0.87,hot+(grain-0.5)*0.53));
    float soot = smoothstep(8.7,17.4,uTime)*smoothstep(.27,.75,grain+.24*hot);
    float stain = max(charred,.65*soot);
    albedo *= mix(vec3(1.0),vec3(.21,.125,.082),stain);
    // Split fibres follow each plank through its entire trajectory.
    vec3 fibre = texture(uLogNormRough,vUv*vec2(4.8,1.3)).rgb;
    float split = smoothstep(.62,.85,fibre.r+.18*grain);
    albedo *= 1.0-.54*split*(.33+.67*stain);
    N = normalize(N+TBN*vec3((fibre.xy-.5)*(.17+.37*stain),.07));
    rough = mix(rough,0.93,charred);
    float resin = texture(uBarkNormRough,vRest.xz*0.13+vRest.y*0.15).g;
    float cracks = smoothstep(0.57,0.77,0.63*grain+0.37*resin);
    float flare = burn*(1.0-smoothstep(7.76,8.35,uTime))*(0.74+0.26*sin(uTime*9.3+vRest.x*4.3));
    emissive += vec3(1.0,0.21,0.03)*flare*(0.2+3.1*cracks);
    emissive += vec3(1.0,0.235,0.032)*charred*cracks*(0.05+0.34*uHeat.y);
  }

  // Light from the coals reaches nearby surfaces through breaks in the wall.
  vec3 toCoals = vec3(-9.6,21.42,-32.8)-vWorldPos;
  float flicker = 0.73+0.15*sin(11.0*uTime)+0.12*sin(7.3*uTime);
  float glow = smoothstep(8.8,10.55,uTime)*flicker/(1.0+dot(toCoals,toCoals)*0.47);
  emissive += albedo*vec3(5.1,1.29,0.23)*glow*max(0.0,dot(N,normalize(toCoals)));
  vec3 color = evalPBR(vWorldPos, N, V, albedo, rough, metal, ao, translucency) + emissive;
  color = applyAtmosphere(color, vWorldPos, V);
  float gloss = matId==17 ? .62 : matId==6 ? .42 : matId==16 || matId==18 ? .14 : 0.;
  fragColor = vec4(color, 1.-gloss);
}
`;

// =============================================================================
// 4. INSTANCED VALLEY TAIGA FOREST SHADER (trees folding under Phase 3 wave!)
// =============================================================================
export const FOREST_VS = /* glsl */ `#version 300 es
precision highp float;
${TREE_GROUND}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aHRatio;
// Per-instance attributes
layout(location = 4) in vec4 aInstPosH;  // xyz=pos, w=height
layout(location = 5) in vec4 aInstMeta;  // x=yaw, y=hitT, z=seed, w=leanScale

uniform mat4 uViewProj;
uniform float uTime;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out float vSnowStrip;
out float vAO;

void main() {
  float height = clamp(aPos.y,0.0,1.0);
  vec3 lp = aPos * aInstPosH.w;
  float width = .77+.55*fract(aInstMeta.z*73.42);
  lp.xz *= width;
  lp.xz += height*height*aInstPosH.w*.089*(fract(aInstMeta.zz*vec2(23.4,74.9))-.5);
  float yaw = aInstMeta.x;
  float cy = cos(yaw), sy = sin(yaw);
  vec3 rp = vec3(lp.x * cy - lp.z * sy, lp.y, lp.x * sy + lp.z * cy);
  vec3 rn = vec3(aNorm.x * cy - aNorm.z * sy, aNorm.y, aNorm.x * sy + aNorm.z * cy);

  float hitT = aInstMeta.y;
  float dt = uTime - hitT;
  float response = aInstMeta.w;
  float lagTime = (1.-height)*.10 + .045*fract(51.7*aInstMeta.z);
  vSnowStrip = smoothstep(lagTime,lagTime+.26,dt)*(.38+.62*response);

  // Direction away from Ground Zero (18, -780)
  vec2 away = normalize(aInstPosH.xz - vec2(18.0, -780.0) + vec2(1e-4));
  // Gentle calm sway before wave -> violent bend & collapse under advancing Phase 3 shock wall!
  float sway = sin(uTime * 1.6 + aInstMeta.z * 25.0) * 0.14 * height * (1.0 - smoothstep(-0.1, 0.1, dt));
  rp.x += sway;

  float landed = 0.0;
  if (dt > 0.) {
    float seed = aInstMeta.z;
    float spin = 0.79 * (seed - 0.5);
    away = mat2(cos(spin),sin(spin),-sin(spin),cos(spin)) * away;
    float duration = 0.52 + seed*0.38 + aInstPosH.w*0.008;
    float u = clamp(dt/duration, 0.0, 1.0);
    float hit = max(0.0, dt-duration);
    float flick = sin(18.*dt+seed*9.-height*5.)*exp(-dt*3.8);
    float kick = (.21+.15*flick) * smoothstep(0.,.14,max(0.,dt-lagTime)) * (1.-u);
    rp.xz += vec2(-away.y,away.x)*aInstPosH.w*height*height*kick*.21;
    float bounce = abs(sin(12.0*hit))*exp(-5.3*hit)*0.085;
    float lag = sin(3.141593*u)*(0.22*height-0.085);
    float flex = kick*(0.55+0.91*height) - lag;
    float recover = (1.-smoothstep(.44,.84,response))*smoothstep(.55,1.95,dt);
    float ang = (u*(.55+.45*u)*1.558 + flex-bounce)*response*(1.-.86*recover);
    float ca = cos(ang), sa = sin(ang);
    float along = dot(rp.xz,away);
    rp.xz += away * (along*(ca-1.0) + rp.y*sa);
    rp.y = max(-0.26, rp.y*ca-along*sa);
    float na = dot(rn.xz,away);
    rn.xz += away * (na*(ca-1.0) + rn.y*sa);
    rn.y = rn.y*ca - na*sa;
    landed = smoothstep(0.50,1.50,ang);
  }

  vec3 wp = aInstPosH.xyz + rp;
  if (landed > 0.0) {
    wp.y += (treeGround(wp.xz)-treeGround(aInstPosH.xz)) * landed;
  }
  vWorldPos = wp;
  vWorldNorm = normalize(rn);
  vUv = aUv;
  vAO = aHRatio<0.0 ? -1.0 : (0.27 + 0.63 * height) * (0.57 + 0.43 * aInstMeta.z);
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const FOREST_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
in float vSnowStrip;
in float vAO;

uniform sampler2D uSpruceAlbedo;
uniform sampler2D uSpruceNormSnow;

${PBR_LIGHTING_GLSL}

out vec4 fragColor;

void main() {
  vec4 sa = texture(uSpruceAlbedo, vUv);
  if (vAO>=0.0 && sa.a < 0.26) discard;
  float snowMask = texture(uSpruceNormSnow, vUv).a * (1.0 - vSnowStrip * 0.84);

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 N = normalize(vWorldNorm);
  if (!gl_FrontFacing) N = -N;

  vec3 needleCol = sa.rgb * vec3(0.24, 0.34, 0.28);
  vec3 snowCol   = vec3(0.74, 0.82, 0.92);
  vec3 albedo    = mix(needleCol, snowCol, clamp(snowMask * (0.14 + vAO * 0.83), 0.0, 0.83));

  if (vAO<0.0) albedo = vec3(.092,.061,.042);
  float occlusion = vAO<0.0 ? .62 : vAO;
  vec3 color = evalPBR(vWorldPos, N, V, albedo, 0.80, 0.0, occlusion, 0.19) * (0.35 + occlusion * 0.75);
  color = applyAtmosphere(color, vWorldPos, V);
  fragColor = vec4(color, 1.0);
}
`;
