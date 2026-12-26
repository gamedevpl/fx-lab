import { valleyGLSL, driftGLSL } from "./valley.js";
import { cabinImpact } from "./terrain.js";
import { brushFires } from "./wake.js";
import { CABIN_POS, terrainH } from "./terrain.js";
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
layout(location = 4) in vec4 aPiece; // middle of a piece of the house, and its fate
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
uniform float uWreck;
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
      if(uWreck>.5) {
        // Keep the hub. Crush the rubber between ruptures of the sidewall.
        float a=atan(rp.y,rp.z), id=float(pid);
        float damage=smoothstep(.32,.54,length(rp.yz));
        float hot=.5+.5*cos(a*3.+id*1.74+.61*sin(7.*a+id));
        float torn=smoothstep(.59,.82,hot);
        float exposed=smoothstep(.52,.94,cos(a+id*4.7));
        float loss=.12+.08*sin(id*3.4)+.27*torn+.185*exposed+.062*sin(13.*a+id*4.);
        rp.yz*=1.-damage*loss;
        rp.x+=damage*(.08*sin(a*7.+id)+.052*torn);
        rp.y-=.088*damage*(.5+.5*cos(id*2.7));
      }
      lp = rp + uApcWheels[pid - 1];
      ln = rn;
      dropW = uApcWheelDrop[pid - 1];
    }
    // Whip aerials flex above their roof mounts, in both shadow and colour.
    if(pid==0 && lp.y>3.32) {
      float tip=max(0.,lp.y-3.32);
      float age=max(0.,uTime-7.91);
      float shock=smoothstep(.0,.046,age);
      float bend=.019*sin(uTime*6.8+lp.x)+shock*(.39+.22*sin(age*22.+lp.x)*exp(-age*3.1));
      float angle=min(1.47,2.1*tip*bend);
      lp.z+=tip*sin(angle);
      lp.y-=tip*(1.-cos(angle));
      lp.x+=tip*shock*.094*sin(age*16.+lp.x)*exp(-age*3.);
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
    // Route the long fence rails past the left shoulder of the road camera.
    // Use each piece's centre so both ends and their shadows stay together.
    if ((inExtra.x==4.0 || inExtra.x==10.0) && uTime>7.93) {
      vec3 centre = pos4.xyz;
      if(inExtra.z>=2. || inExtra.z<0.) {
        int row = uLoose+(inExtra.z<0. ? int(-inExtra.z)-1 : int(inExtra.z)-2);
        vec4 a=texelFetch(uDynPoseTex,ivec2(0,row),0);
        vec3 b=texelFetch(uDynPoseTex,ivec2(1,row),0).xyz;
        centre=mix(centre,(a.xyz+b)*.5,clamp(a.w,0.,1.));
      }
      float crossRoad=1.-smoothstep(1.7,6.,abs(centre.z+28.3));
      float side=2.*smoothstep(.85,1.8,centre.x)-1.;
      float gust=crossRoad*(1.-smoothstep(1.5,4.2,abs(centre.x+.2)))*smoothstep(7.93,8.48,uTime);
      // The leading ends yaw into the wind. Retain the full beam length.
      float yaw=.84*side*gust;
      vec2 pivot=worldPos.xz-centre.xz;
      mat2 sail=mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw));
      worldPos.xz+=sail*pivot-pivot;
      worldPos.x+=side*mix(2.94,6.12,smoothstep(.22,.96,side))*gust;
      worldNorm.xz=sail*worldNorm.xz;
      float tossed=smoothstep(7.98,8.35,uTime)*smoothstep(1.1,3.8,centre.x)*
                   (1.-smoothstep(1.,9.,abs(centre.z+31.)));
      float roll=tossed*(.92+.47*sin(inExtra.y*4.6));
      mat2 twist=mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
      worldPos.xy=centre.xy+twist*(worldPos.xy-centre.xy);
      worldNorm.xy=twist*worldNorm.xy;
    }
  } else if (uMode == 5) {
    // The house beside the road at the blow. Every log, board and brick turns
    // about its own middle, flies with the wind and stays where it lands.
    float r = aPiece.w; vec3 c = aPiece.xyz; worldPos = lp; worldNorm = ln;
    float age = uTime-${cabinImpact}-.0060*(c.z+42.5)-.05*max(r,0.);
    if (inExtra.x > 24.5 && inExtra.x < 25.5) { // the snow goes first, see farm()
      if (r < 0. && uTime > ${cabinImpact}+.16 && lp.y > treeGround(lp.xz)+1.3) worldPos.y = -400.;
    } else if (r >= 0. && age > 0.) {
      vec3 h = fract(vec3(r*91.7, r*413.3, r*1931.9)); float brick = step(20.5,inExtra.x)*step(inExtra.x,21.5);
      vec3 v = vec3(-.6+9.*(h.x-.5), 1.5+7.5*h.y*h.y, mix(9.+15.*h.z, 4.+6.*h.z, brick));
      float drop = c.y-treeGround(c.xz)-.08, land = (v.y+sqrt(v.y*v.y+19.6*max(.1,drop)))/9.8, a = min(age,land);
      vec3 to = c+vec3(v.x,0.,v.z)*(1.-exp(-.9*a))/.9; float f = a/land;
      to.y = mix(c.y, treeGround(to.xz)+.08+drop, f)+v.y*a-4.9*a*a;
      vec3 axis = normalize(h-.5+vec3(.4,0.,0.)); float w = (2.+7.*h.y)*a, cs = cos(w), sn = sin(w);
      vec3 q = lp-c; q *= inExtra.x < 20.5 || inExtra.x > 23.5 && inExtra.x < 24.5 ? 1.-smoothstep(0.,.10,age) : 1.;
      worldPos = to+q*cs+cross(axis,q)*sn+axis*dot(axis,q)*(1.-cs);
      worldPos.y = max(worldPos.y, treeGround(worldPos.xz)-.05);
      worldNorm = ln*cs+cross(axis,ln)*sn+axis*dot(axis,ln)*(1.-cs);
    }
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
    if (a < 0.36) discard;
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
uniform vec4 uHearth[8];
uniform vec4 uBrush[${brushFires.length}];
uniform float uTime;

// Dynamic local lights & APC skid-mark coordinates
uniform vec3 uApcPos;
uniform vec3 uApcFwd;
uniform float uBehind;
// 1 for land on the far side of the viewer, lit frontally by the fire. It
// follows the position of a point, never the direction of the lens.
float reverseAt(vec3 p) {
  vec2 to=uBlastCenter.xz-uCamPos.xz;
  vec3 ray=normalize(p-uCamPos);
  return uBehind*smoothstep(-.25,.55,-dot(ray.xz,to)/(length(to)+40.));
}
#define uReverse reverseAt(vWorldPos)
uniform vec2 uApcLights;    // x=leftHeadlight, y=rightHeadlight
uniform vec3 uCabinEmberPos;
uniform float uCabinGlow;
uniform vec4 uSpark0;       // xyz=pos, w=intensity
uniform vec4 uSpark1;       // xyz=pos, w=intensity


// ---- The house on the evening before -------------------------------------
uniform float uBurnt; // 1: minutes after the fire
uniform float uShatter; // seconds since the blow
uniform float uPanes; // brightness of the three windows, 0 when there are none
const vec4 cabin=vec4(${[CABIN_POS.x, terrainH(CABIN_POS.x, CABIN_POS.z), CABIN_POS.z, CABIN_POS.yaw].map(v => v.toFixed(5)).join(",")}); // origin above the yard, then the turn
vec3 inHouse(vec3 p) { p-=cabin.xyz; float c=cos(cabin.w), s=sin(cabin.w); return vec3(p.x*c-p.z*s,p.y,p.x*s+p.z*c); }
vec3 turnHouse(vec3 v) { float c=cos(cabin.w), s=sin(cabin.w); return vec3(v.x*c-v.z*s,v.y,v.x*s+v.z*c); }
// One lamp in each room. The middle one is nearest and warmest.
vec3 lampAt(int i) { return i==0 ? vec3(-3.35,2.35,1.2) : i==1 ? vec3(.62,2.78,1.72) : vec3(3.5,2.2,-.4); }
vec3 lampColor(int i) { return i==0 ? vec3(1.,.414,.13)*.83 : i==1 ? vec3(1.,.52,.17)*1.78 : vec3(1.,.378,.12)*.61; }
const vec2 paneHalf=vec2(.58,.57);
const float paneMiddle=2.32, paneFace=3.25;
// Footprints run from the porch, round the corner and back to the sled.
// Heel and toe have different widths. The compressed rim catches the light.
float footsteps(vec2 p, vec2 a, vec2 b, float stride) {
  vec2 dir=normalize(b-a);
  float along=dot(p-a,dir);
  if(along<0. || along>length(b-a)) return 0.;
  float j=floor(along/stride), side=mod(j,2.)*2.-1.;
  float y=along-(j+.48)*stride-.023*sin(j*4.2);
  float x=dot(p-a,vec2(dir.y,-dir.x))-side*(.10+.014*cos(7.6*j))-.124*y*side;
  vec2 sole=vec2(x,y)/stride;
  float toe=length((sole-vec2(.0,.07))*vec2(6.7,4.4));
  float heel=length((sole+vec2(.0,.18))*vec2(8.,8.5));
  float d=min(toe,heel);
  return .77*(1.-smoothstep(.58,1.34,d))-.22*exp(-20.*(d-1.33)*(d-1.33));
}
float yardTrail(vec3 world, vec3 normal) {
  if(uPanes<=0. || normal.y<.46) return 1.;
  vec3 p=inHouse(world);
  if(p.y>1.17 || p.x<.4 || p.x>7.5 || p.z<-.94 || p.z>5.85) return 1.;
  vec2 corner=vec2(6.14,4.96);
  float walk=footsteps(p.xz,vec2(6.42,-.45),corner,.515)
    +footsteps(p.xz,corner,vec2(1.27,4.40),.466)
    +footsteps(p.xz,vec2(1.13,4.44),vec2(3.83,5.65),.354);
  return 1.-walk*smoothstep(.46,.79,normal.y);
}
vec3 windowLight(vec3 wp, vec3 N) {
  vec3 p=inHouse(wp), n=turnHouse(N), sum=vec3(0);
  if(uPanes<=0. || p.z<paneFace-.05 || length(p)>34.) return sum;
  for(int i=0;i<3;i++) {
    vec3 middle=vec3(float(i-1)*2.82,paneMiddle,paneFace), lamp=lampAt(i), to=lamp-p;
    // The lamp itself draws the frame on the snow. The lit room fills it in.
    float k=(paneFace-p.z)/(lamp.z-p.z);
    vec2 at=(p+to*k-middle).xy, soft=vec2(.05+.05*k);
    vec2 inside=1.-smoothstep(paneHalf-soft,paneHalf+soft,abs(at));
    vec2 bars=smoothstep(vec2(.0),vec2(.05+.07*k),abs(at-vec2(0.,.06)));
    float d2=dot(to,to);
    sum+=lampColor(i)*inside.x*inside.y*bars.x*bars.y*max(0.,dot(n,to)/sqrt(d2))*9./(1.+d2);
    vec3 room=middle-p; float r2=dot(room,room), r=sqrt(r2);
    sum+=lampColor(i)*max(0.,.15+.85*dot(n,room)/r)*max(0.,-room.z/r)*1.5/(.35+r2);
    if(i!=1 && n.y>.2 && p.y<1.4) {
      // Soft spill beyond the hard-edged patch cast by the filament.
      vec2 patchUV=(p.xz-middle.xz-vec2(.17*float(i-1),1.25))*vec2(1.03,.62);
      sum+=lampColor(i)*.23*n.y*exp(-dot(patchUV,patchUV))*smoothstep(.06,.68,p.z-paneFace);
    }
    // Each lit window leaves a narrow strip on sill and snow.
    sum+=lampColor(i)*smoothstep(.70,.95,n.y)*(1.-smoothstep(.30,.62+.10*(p.z-paneFace),abs(p.x-middle.x)))
      *(.62*exp(-max(0.,p.z-paneFace)*.62)*smoothstep(.12,.30,p.z-paneFace)*(1.-smoothstep(1.2,1.9,p.y))+.75*exp(-((p.y-1.78)*(p.y-1.78)*49.))*exp(-max(0.,p.z-paneFace)*3.));
  }
  return sum*uPanes*7.1;
}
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
  float ndl = clamp(dot(N, uKeyDir), 0.0, 1.0);
  float bias = max(0.00145 * (1.0 - ndl), 0.00048);
  vec4 lp = uLightVP * vec4(wp + N * mix(0.055, 0.145, 1.0 - ndl), 1.0);
  vec3 proj = lp.xyz / lp.w * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) {
    return 1.0;
  }
  // A larger light fills shadows. Contact remains dark near the blocker.
  float breadth = smoothstep(93.,315.,uDisc.y)*uDisc.x;
  vec2 texel = vec2(1.-.49*uDisc.x+breadth*1.46)/vec2(textureSize(uShadowMap,0));
  float occ = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float d = texture(uShadowMap, proj.xy + vec2(x, y) * texel * 1.25).r;
      occ += (proj.z - bias > d) ? 0.0 : 1.0;
    }
  }
  vec3 edge = min(proj, 1.0 - proj);
  float inset = min(min(edge.x, edge.y), edge.z);
  return mix(1.0, occ / 9.0, (1.-.16*breadth)*smoothstep(0.012, 0.095, inset));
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

float coalCell(vec2 p) {
  vec3 v=fract(p.xyx*vec3(.1031,.1030,.0973));
  v+=dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
float coalField(vec2 p) {
  vec2 i=floor(p), f=smoothstep(vec2(0),vec2(1),fract(p));
  return mix(mix(coalCell(i),coalCell(i+vec2(1,0)),f.x),
             mix(coalCell(i+vec2(0,1)),coalCell(i+1.),f.x),f.y);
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
  // Hard light, long shadows and little fill on that side.
  float facing=reverseAt(wp)*uDisc.x;
  vec3 incident = uKeyColor * mix(1.,falloff,farField*uDisc.x) * mix(vec3(1.),vec3(1.715,1.785,1.925),facing);
  vec3 skyFill = uAmbientSky*mix(1.,.42,facing);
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
  vec3 envDiff = mix(uAmbientGround, skyFill, hemi) * albedo * ao;
  envDiff *= mix(vec3(1.),vec3(.55,.69,.97),alpine);
  // Warm atmospheric bounce from the nuclear flash & rising incandescent mushroom cap onto facing ridges
  if (uFlashGlow > 0.02) {
    if (uBurnt < 0.5 && wp.y > 70.0) {
      float peakFace = smoothstep(-0.25, 0.65, dot(N, radial));
      float peakElev = smoothstep(70.0, 260.0, wp.y);
      float peakFall = 1.0 / (1.0 + range * range / 5200000.0);
      envDiff += albedo * vec3(1.0, 0.58, 0.28) * uFlashGlow * peakElev * (0.28 + 0.72 * peakFace) * peakFall * 0.85;
    } else if (uBurnt > 0.5) {
      // Blazing rising fireball / mushroom cap casts rich directional orange-amber radiance across valley slopes,
      // while ridge shadowing keeps back-facing alpine canyons deep polar indigo-slate.
      float capFace = max(0.0, dot(N, radial));
      float capWrap = smoothstep(-0.35, 0.70, dot(N, radial));
      float capSh = mix(1.0, ridgeLight(wp, max(uBlastCenter.y, 650.0)), farField);
      float capFall = 1.0 / (1.0 + range * range / 4400000.0);
      vec3 fireTint = mix(vec3(1.0, 0.34, 0.07), vec3(1.0, 0.64, 0.24), clamp(uFlashGlow * 0.85, 0.0, 1.0));
      // Scale extra orange bounce inversely with uDisc.x so early burnt slopes (t=3.5..9s)
      // don't double-expose on top of bright uKeyColor while mature slopes (t=12..30s) glow warmly.
      float bounceGain = 0.28 + 0.72 * (1.0 - uDisc.x);
      envDiff += albedo * fireTint * uFlashGlow * bounceGain * (capFace * 2.85 * capSh + capWrap * 0.42) * capFall;
      // Soft glowing blast crater bounce right on the scorched valley floor around ground zero.
      float craterR = distance(wp.xz, uBlastCenter.xz);
      float craterGlow = exp(-craterR * 0.00145) * (0.35 + 0.65 * max(0.0, N.y)) * smoothstep(0.05, 0.45, uFlashGlow);
      envDiff += albedo * vec3(1.0, 0.28, 0.05) * craterGlow * 1.25;
    }
  }
  vec3 R = reflect(-V, N);
  float skyH = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 envSpecCol = mix(uAmbientGround * 1.1, skyFill * 2.2, skyH);
  // Horizon fireball specular reflection ONLY on smooth ice/glass/steel (NEVER a bright stripe on matte snow!)
  float smoothRefl = pow(clamp(1.0 - rough, 0.0, 1.0), 2.4);
  // The reflection grows with the angular extent of the exposed surface.
  float radius = max(0.,(uDisc.y-5.)/.38);
  float span = min(.995, radius/range);
  float rim = sqrt(1.-span*span);
  float blur = .022+.38*rough*rough;
  float fireRefl = smoothstep(rim-blur,rim+blur,dot(R,radial));
  envSpecCol += incident*fireRefl*(.16+.38*span)*sh*smoothRefl;
  envSpecCol += vec3(1.0, 0.58, 0.22) * fireRefl * uFlashGlow * sh * smoothRefl * 0.85;
  vec3 Fenv = F_Schlick(NdotV, F0);
  vec3 envSpec = envSpecCol * Fenv * (1.0 - rough * 0.85) * matteSnowDamp * ao;

  vec3 color = direct + envDiff * (1.0 - metal) + envSpec;

  // --- LOCAL DYNAMIC POINT / SPOT LIGHTS ---
  // Two independent pools on the snow. The low beam is cut off above
  // the headlamp and rakes the ruts. Wet areas reflect the sources.
  if (uBurnt<.5 && distance(wp,uApcPos)<78.) {
    vec3 axle=normalize(cross(uApcFwd,vec3(0.,1.,0.)));
    for(int i=0;i<2;i++) {
      float signX=i==0?-1.:1.;
      vec3 offset=axle*signX*1.04+vec3(0.,1.43,0.);
      vec3 light=uApcPos+uApcFwd*3.47+offset;
      vec3 toP=wp-light;
      float d2=dot(toP,toP)+.01;
      vec3 dir=toP*inversesqrt(d2);
      vec3 axis=normalize(uApcFwd+.041*signX*axle-vec3(0.,.094,0.));
      float cone=dot(dir,axis);
      float cut=1.-smoothstep(.065,.17,dir.y-uApcFwd.y);
      float beam=cut*(smoothstep(.84,.98,cone)+1.85*smoothstep(.957,.997,cone));
      float gloss=pow(max(0.,dot(N,normalize(V-dir))),mix(117.,12.,rough));
      float power=beam*uApcLights[i]*(1.-smoothstep(29.,74.,sqrt(d2)))/(1.+d2*.029);
      power*=1.-.83*smoothstep(2.5,4.2,wp.y-uApcPos.y);
      color+=vec3(1.,.823,.564)*power*max(0.,dot(N,-dir))*
              (albedo*4.85+F0*1.65+gloss*(1.-rough)*12.);
      vec3 tail=uApcPos-uApcFwd*3.53+offset-wp;
      float rear=dot(tail,uApcFwd);
      float wet=pow(max(0.,dot(normalize(V+normalize(tail)),N)),18.);
      float brake=smoothstep(.0,.82,rear)*(1.-smoothstep(7.92,8.35,uTime));
      color+=vec3(1.,.024,.005)*brake*uApcLights[i]*(1.-.995*uDisc.x)*(.10*albedo+wet*.34)/(1.+dot(tail,tail)*.79);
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

  color += albedo*windowLight(wp,N);

  // Light cast by the same volumes seen on the road and in the ruin.
  if ((uBurnt>.5 || uHeat.x>.02) && distance(wp.xz,vec2(0,-38))<45.) {
    for(int i=0;i<8;i++) {
      float size=uHearth[i].w;
      vec3 rel=uHearth[i].xyz+vec3(0.,.39*size,0.)-wp;
      float d2=dot(rel,rel)+.001;
      if (d2>48.*size*size) continue;
      vec3 dir=rel*inversesqrt(d2);
      vec3 fireHalf=normalize(dir+V);
      float fireNoL=max(.0,dot(N,dir));
      float fireNoV=max(.045,dot(N,V));
      float fireD=D_GGX(clamp(dot(N,fireHalf),.0,1.),max(mix(.18,.48,uBurnt),rough));
      float fireG=G_SchlickGGX(fireNoV,rough)*G_SchlickGGX(fireNoL,rough);
      vec3 fireF=mix(F0,vec3(1.),pow(1.-clamp(dot(fireHalf,V),0.,1.),5.));
      vec3 shine=min(vec3(1.75),fireD*fireG*fireF/(4.*fireNoV));
      float power=size*size/(.35*size*size+d2);
      vec3 warm=vec3(1.,.204,.023)*power*(1.-smoothstep(18.,48.,d2/(size*size)));
      float flicker=.88+.16*sin(17.*uTime+float(i)*13.)+.12*cos(24.2*uTime+float(i)*3.);
      // Broken ash around the coals reflects a broad, occluded glow.
      float scatter=1.;
      if(uBurnt>.5) {
        float fleck=coalField(wp.xz*6.5+.81*wp.y);
        float emberAO=clamp(.19+.7*ao+.26*fleck,.2,1.);
        scatter=emberAO*(.62+.51*fleck);
      }
      color+=warm*flicker*scatter*((albedo+.009)*(.17+max(0.,dot(N,dir)))*7.7+shine*mix(2.71,.56,uBurnt));
      // A clinker bed, with orange fissures between the black crusts.
      if(uBurnt>.5 && d2<2.9*size*size) {
        vec2 uv=wp.xz*4.6+wp.y*vec2(.91,2.72);
        float crack=coalField(uv);
        float chip=coalField(uv*4.+.72*crack);
        float seam=1.-smoothstep(.011,.09,abs(crack+.5*chip-.75));
        float kindling=1.-smoothstep(.22,1.83,d2/(size*size)+.83*(crack-.5));
        color+=vec3(2.1,.139,.002)*kindling*seam*chip*chip*flicker;
      }
    }
  }

  // Light from the same branches that inject heat into the yard.
  if (uBurnt<.5 && uTime>9.0 && abs(wp.x)<28.0 && abs(wp.z+36.0)<37.0) {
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
  // Cool polar twilight valley mist clinging lower in the basin; thin out cleanly from elevated viewpoints
  // so high free-flight cameras never see a flat blue haze wall cutting across the valley.
  float camHigh = smoothstep(140.0, 680.0, uCamPos.y);
  float heightFog = exp(-max(0.0, wp.y - 4.0) * 0.011) * mix(1.0, 0.36, camHigh);
  float fogAmt = 1.0 - exp(-dist * (0.00018 + 0.00034 * heightFog));
  float dark=(1.-smoothstep(.002,.047,uFlashGlow))*(1.-uBurnt);
  float veil=exp(-max(0.,wp.y-29.)*.008);
  float bank=.72+.28*coalField(wp.xz*.0023);
  float mist=1.-exp(-dist*(.00026+.0021*veil*bank));
  fogAmt=mix(clamp(fogAmt,0.,.70),min(.94,mist),dark);
  fogAmt*=1.-.44*smoothstep(82.,200.,uCamPos.z)*(1.-dark)-.25*uBurnt;

  vec3 viewDir = normalize(wp - uCamPos);
  vec3 toBlast = normalize(uBlastCenter - uCamPos);
  float sunAlign = max(dot(viewDir, toBlast), 0.0);

  vec3 twilightFog = mix(vec3(0.026, 0.048, 0.098), vec3(0.064, 0.108, 0.195), clamp(viewDir.y * 2.5 + 0.25, 0.0, 1.0));
  // Fireball bounce & in-scattering warms the mist around the blast column and valley floor.
  float blastProx = exp(-distance(wp.xz, uBlastCenter.xz) * 0.00048);
  vec3 nuclearFog = mix(vec3(.18,.085,.042),vec3(1.,.54,.22),pow(sunAlign,5.0)*.65+blastProx*.45)
                  * (uFlashGlow*(.22+.36*blastProx));
  nuclearFog *= 1.-.48*smoothstep(80.,340.,wp.y);
  twilightFog=mix(twilightFog,mix(vec3(.010,.018,.042),vec3(.028,.046,.078),veil*bank),dark);
  vec3 fogCol = twilightFog * (1.0 - uCloudShadow * 0.40) + nuclearFog;

  // Brief post-shockwave low suspended dust haze synced strictly to LOCAL camera wave arrival uCamWaveT!
  float dtCam = uTime - uCamWaveT;
  float postDust = smoothstep(0.05, 0.85, dtCam) * exp(-max(0.0, dtCam - 0.85) * 0.65);
  float dustFog = clamp((1.0 - exp(-dist * 0.0075)) * postDust * 0.34, 0.0, 0.44);
  vec3 dustCol = vec3(0.11, 0.092, 0.082) + vec3(0.32, 0.14, 0.04) * (uFlashGlow * 0.25);

  color = mix(color, fogCol, fogAmt);
  color = mix(color, dustCol, dustFog);
  // Soft distant horizon fade only near actual terrain outer skirt (never cutting low valley at 2.76 km from altitude!)
  vec3 horizon = mix(vec3(.078,.125,.215) + nuclearFog * 0.65, vec3(.018,.030,.058), dark) * (1.-uCloudShadow*.35);
  float farFade = smoothstep(mix(2900., 5600., camHigh), mix(3800., 9800., camHigh), dist);
  float highBlend = farFade * (1.-.88*smoothstep(300.,720.,wp.y));
  // Dissolve the finite terrainGrid square perimeter softly into dusk haze when looking down from high free-flight.
  float highView = smoothstep(1200., 3000., uCamPos.y);
  if (highView > 0.001) {
    float rSkirt = smoothstep(3200., 4700., length(wp.xz - vec2(0.0, -780.0)));
    float boxSkirt = max(
      smoothstep(3800., 5360., abs(wp.x)),
      max(smoothstep(3100., 4460., wp.z), smoothstep(4500., 5960., -wp.z))
    );
    float skirtFade = max(rSkirt * 0.85, boxSkirt) * highView;
    vec3 highHorizon = mix(vec3(.036,.054,.095), vec3(.095,.142,.235), smoothstep(.045,.18,uFlashGlow)) + nuclearFog * 0.35;
    color = mix(color, highHorizon, skirtFade);
    highBlend *= (1.0 - skirtFade);
  }
  return mix(color, horizon, highBlend);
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
uniform highp sampler2D uCrust;
uniform highp sampler2D uTracks;
uniform vec4 uTrackBounds;
uniform float uRolling;
uniform float uCloseRoad;
uniform float uBurnt;
out float vCut;


uniform mat4 uViewProj;
uniform float uTime;
uniform float uPowderRadius;
uniform float uDebrisRadius;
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
  float powder = 0.038*exp(-abs(front-3.0-drift*2.7)*0.088)
               + smoothstep(-1.0,36.0,front)*(0.035*drift-0.048);
  float field = (1.0-aSurf.z)*(1.0-aSurf.w)*(1.0-0.69*aSurf.x);
  vWorldPos.y += snowHeight(aPos.xz,uTime) + powder*field;
  // Scour only the loose surface. The rolling front belongs to the air.
  float lip=uDebrisRadius-distance(aPos.xz,basinOrigin)-1.12*drift;
  vWorldPos.y-=field*.033*smoothstep(-1.,6.,lip);
  // Scallops, tread beds and the displaced lips use the same timed contact.
  vCut=0.;
  float u=aUv.x/.28;
  if(abs(u)<6.8 && aPos.z<8. && aPos.z> -68.) {
    vec2 p=aPos.xz;
    float zGate=smoothstep(-67.,-57.,p.y)*(1.-smoothstep(4.,8.,p.y));
    vec2 map=(p-uTrackBounds.xy)/uTrackBounds.zw;
    vec2 uv=p/5.;
    float oldBed=abs(abs(u)-1.42);
    float ice=exp(-19.*oldBed*oldBed);
    float swale=textureLod(uCrust,uv*.47,1.8).a-.55;
    float lip=abs(u)-3.72+.48*swale+.087*sin(.89*p.y+.4*u);
    float shelf=smoothstep(-.55,.21,lip)*(1.-smoothstep(.76,2.1,lip));
    float clump=textureLod(uCrust,uv,1.45).a-.54;
    float windrow=exp(-9.*pow(abs(oldBed-.42+.13*swale),2.));
    float displaced=(.006+.011*windrow+.013*shelf)*clamp(uCloseRoad,0.,1.)*clump*3.;
    displaced+=shelf*(.147+.192*swale)+windrow*(.017+.043*swale);
    if(uRolling>=0. && all(greaterThan(map,vec2(0))) && all(lessThan(map,vec2(1)))) {
      vec4 tc=textureLod(uTracks,map,0.);
      float load=tc.r*smoothstep(-.055,.046,uRolling-10.*tc.g);
      float side=0.;
      for(int k=-1;k<=1;k+=2) {
        vec4 adj=textureLod(uTracks,map+vec2(float(k)*.107/uTrackBounds.z,0.),0.);
        side=max(side,adj.r*smoothstep(-.055,.046,uRolling-10.*adj.g));
      }
      displaced=displaced*(1.-load)-.041*load+.054*max(0.,side-load)*(.85+clump);
    }
    float packed=1.-smoothstep(3.2,5.1,abs(u));
    float evening=1.-smoothstep(-.8,1.3,uTime);
    displaced-=evening*((.004+.008*windrow+.006*shelf)*clamp(uCloseRoad,0.,1.)*clump*3.
              +.023*windrow*swale+.037*shelf*swale)*(.68+.32*packed);
    vCut=displaced*zGate*(1.-uBurnt)*(1.-smoothstep(5.4,6.8,abs(u)));
    vWorldPos.y+=vCut;
  }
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
uniform highp sampler2D uCrust;
uniform float uCloseRoad;
in float vCut;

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
  // Slanted bedding planes. Band-limit fine chips with distance so far ridges never sparkle-alias.
  float rockDist = length(vWorldPos - uCamPos);
  float fChips = 1.0 - smoothstep(140.0, 680.0, rockDist);
  float fGrain = 1.0 - smoothstep(420.0, 1850.0, rockDist);
  vec3 bed = vec3(vWorldPos.x * 0.5, vWorldPos.y * 1.8 - vWorldPos.z * 0.42, vWorldPos.z * 0.67);
  float seams = texture(uRelief, bed / (64.0 * 20.0)).r - 0.5;
  float grain = (texture(uRelief, (bed / 5.2 + 1.55 * seams) / 64.0).r - 0.5) * fGrain;
  float chips = (texture(uRelief, (bed / 1.7 + 1.12 * grain) / 64.0).r - 0.5) * fChips;
  float relief = seams * 0.52 + grain * 0.32 + chips * 0.16;
  float outcrop = (1.0 - N.y) * 1.2 + relief;
  float distant = smoothstep(56.,205.,rockDist);
  snowAlb*=1.+distant*clamp(relief*.77-.13,-.54,.22);
  float scree = smoothstep(25.0, 124.0, vWorldPos.y) * smoothstep(44.0, 254.0, length(vWorldPos.xz-vec2(0.,-37.)));
  float rockBlend = max(rockMask * smoothstep(-0.25, 0.25, outcrop),
                        scree * smoothstep(-0.05, 0.27, outcrop));
  snowN.xz += vec2(grain, chips) * scree * 0.56;
  vec3 rockAlb = vec3(0.065, 0.078, 0.1) * (1.0 - relief * 1.65 + chips * 0.5);
  snowAlb *= 1.0 - relief * mix(0.08, 0.5, scree);
  vec2 uvGrove = (vWorldPos.xz + vec2(768,864)) / vec2(1536,1536);
  vec2 groveEdge = min(uvGrove,1.-uvGrove);
  float shade = texture(uGrove, uvGrove).r*smoothstep(.0,.015,min(groveEdge.x,groveEdge.y));
  snowAlb *= 1.-.87*pow(shade,.68);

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
    // Scorch & blast-darken road inside the advancing Mach-stem shock skirt so white snow never pokes clean into the fireball!
    float blastChar = (1.0 - smoothstep(max(120.0, uPowderRadius - 45.0), max(210.0, uPowderRadius + 135.0), distBlast)) * smoothstep(45.0, 180.0, uPowderRadius);
    iceTint = mix(iceTint, vec3(0.055, 0.044, 0.036) * (0.65 + 0.55 * rdAlb), blastChar * 0.88);
    albedo = mix(albedo, iceTint, onRoad);
    // Keep packed snow matte (0.82) and sparse frozen slush ruts realistic satin winter snow-ice (0.70, ZERO glowing puddle dash!)
    float roadRough = mix(0.82, 0.70, icePatch);
    rough  = mix(rough, mix(roadRough, 0.90, max(swept * 0.80, blastChar)), onRoad);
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
  // Saturate the wheel ruts first. Patches in the lee stay dry.
  vec2 streakUV = vWorldPos.xz*vec2(.34,.094);
  float crust = textureLod(uRelief,vec3(streakUV,1.3)/64.,0.).r;
  float slush = textureLod(uRelief,(vec3(streakUV*4.75,5.6)+crust*3.1)/64.,0.).r;
  float thaw = uHeat.x * exposed * clamp(.74+.25*mottling+.22*rut+.69*(crust-.45)+.39*(slush-.5),.23,1.) * (1.-.13*swept);
  // Clumps in the lee of the vehicle keep their diffuse blue-white crust.
  float melt = smoothstep(.382,.529,thaw+.19*(sn1.r-.5)+.28*(slush-.5)+.17*grain);
  albedo *= mix(vec3(1.0),vec3(0.66,0.71,0.79),melt);
  albedo *= mix(vec3(1),vec3(.29,.33,.36),min(1.,thaw*1.22));
  float slick = melt*smoothstep(.34,.79,sn1.b*.51+sn2.r*.49+.2*rut);
  rough = mix(rough,.31-.17*slick,thaw*(.72+.28*rut));
  float sleet = smoothstep(.16,.62,thaw+.19*(grain-.5)) * (1.-swept)*nearYard;
  albedo *= 1.0-.31*slick*nearYard-.23*sleet;
  rough = mix(rough, .21+.14*sn1.g, sleet*.79);
  // Snow recedes in islands. The remaining ice picks up the colour of the sky.
  float island = textureLod(uRelief,vec3(streakUV*22.4+slush*1.89,2.4)/64.,0.).r;
  float reveal = nearYard*smoothstep(.469,.557,thaw+.45*(slush-.5)+.24*(crust-.5)+.26*(island-.5)+.18*rut);
  vec3 muddy = mix(vec3(.12,.078,.052),vec3(.044,.045,.053),onRoad);
  albedo = mix(albedo,muddy*(.60+.56*rdAlb+.43*slush),.83*reveal);
  rough = mix(rough,.118+.143*slush,reveal);
  albedo*=1.-.59*reveal*smoothstep(.38,.60,island)*onRoad;
  snowN.xz *= 1.-.64*sleet;

  // Valley-wide thermal radiation snow reaction (outside the tiny cabin yard!):
  // blast-facing snow slopes flash into glistening dark wet slush & steaming bare tundra patches,
  // while ridge-shadowed and back-facing slopes remain crisp dry winter snow.
  float slopeMeltVis = 0.0;
  float slopeWetness = 0.0;
  if (uBurnt < 0.5 && uHeat.x > 0.01 && snow > 0.01 && nearYard < 0.99) {
    vec3 toBlast = normalize(uBlastCenter - vWorldPos);
    float blastFace = smoothstep(-0.10, 0.44, dot(N, toBlast));
    float blastVis = ridgeLight(vWorldPos, max(uBlastCenter.y, 260.0));
    float radFlux = uHeat.x * (1.85 / (1.0 + pow(distBlast / 2050.0, 1.55))) * blastFace * blastVis;
    float outerMask = (1.0 - nearYard) * snow * (1.0 - swept);
    if (radFlux * outerMask > 0.01) {
      // Isotropic mipmapped melt-patch masks (zero aliasing at any distance)
      vec4 m1 = texture(uSnowNormRough, rot1 * (vWorldPos.xz * 0.018));
      vec4 m2 = texture(uSnowNormRough, rot2 * (vWorldPos.xz * 0.058) + vec2(0.31, 0.67));
      vec4 m3 = texture(uCrust, rot1 * (vWorldPos.xz * 0.0095) + vec2(0.19, 0.43));
      float patchN = clamp(0.45 * m3.a + 0.35 * m1.b + 0.20 * m2.b, 0.0, 1.0);
      // 1) Wet darkening & slush glazing across irradiated snowpack
      float wetGlaze = smoothstep(0.10, 0.64, radFlux + 0.34 * (patchN - 0.44)) * outerMask;
      albedo *= mix(vec3(1.0), vec3(0.40, 0.44, 0.50) * (0.72 + 0.52 * m2.b), wetGlaze * 0.85);
      rough = mix(rough, 0.16 + 0.16 * m1.a, wetGlaze * 0.88);
      // 2) Thawed dark wet earth, peat & slush rivulets breaking through thinner snow drifts
      float earthBreak = smoothstep(0.36, 0.80, radFlux * 1.15 + 0.54 * (patchN - 0.45) - 0.18 * onRoad) * outerMask;
      vec3 wetEarth = mix(vec3(0.045, 0.034, 0.026), vec3(0.11, 0.086, 0.068), m2.b) * (0.62 + 0.72 * m3.a);
      albedo = mix(albedo, wetEarth, earthBreak * 0.88);
      rough = mix(rough, 0.28 + 0.22 * m2.a, earthBreak * 0.72);
      // Subtle melted-crust normal ripples (slush puddles flatten micro-grain)
      snowN = normalize(mix(snowN, normalize(vec3((m1.r - 0.5) * 0.16, 1.0, (m1.g - 0.5) * 0.16)), wetGlaze * 0.68));
      slopeWetness = wetGlaze;
      slopeMeltVis = radFlux * outerMask;
    }
  }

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
    float ripped=onRoad*mantle*smoothstep(.15,.79,churn+.13*grit);
    albedo=mix(albedo,vec3(.046,.039,.037)*(.46+grit),ripped);
    rough=mix(rough,.25+.58*grit,ripped);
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
    albedo = mix(albedo,vec3(.070,.056,.045)*(.39+.75*clods+.74*flakes),wet*soils);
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
    // Scorched ground, not clay. The warm light brings the colour.
    albedo = mix(albedo,vec3(dot(albedo,vec3(.3,.6,.1)))*vec3(.98,1.,1.03),.55*mantle)*(1.-.34*mantle);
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

  // The fire stood here. No snow, only blasted volcanic rock, charred soil and combed ash.
  // Use hardware-mipmapped 2D detail maps across 3 scales so far peaks stay crisp & rocky
  // with ZERO salt-and-pepper aliasing and ZERO smooth plasticine-clay sheen!
  if (uBurnt>0.) {
    vec2 p=vWorldPos.xz;
    float far=length(vWorldPos-uCamPos), fine=1.-smoothstep(9.,42.,far);
    float fBroad=1.-smoothstep(110.,420.,far);
    float fMid=1.-smoothstep(32.,135.,far);
    float fSmall=1.-smoothstep(12.,58.,far);
    float fGrit=1.-smoothstep(6.,28.,far);
    // Multi-scale ISOTROPIC hardware-mipmapped basalt rock crags & scree relief
    // (uses uSnowNormRough & uCrust — NEVER directional road-rut textures — zero moire/striping!)
    vec2 pM1=rot1*(p*0.0058);
    vec2 pM2=rot2*(p*0.021)+vec2(0.41,0.73);
    vec2 pM3=rot1*(p*0.078)+vec2(0.19,0.57);
    vec4 rMacro=texture(uSnowNormRough,pM1);
    vec4 rMid=texture(uSnowNormRough,pM2);
    vec4 rFine=texture(uSnowNormRough,pM3);
    vec4 rCrust=texture(uCrust,rot2*(p*0.0038)+vec2(0.27,0.61));
    float rockTex=clamp(0.42*rCrust.a+0.33*rMacro.b+0.25*rMid.b,0.0,1.0);
    // Crisp geological ridge strata modulated by elevation + slope (crags on cliffs, combed ash in valleys)
    float steep=smoothstep(0.08,0.48,1.0-vWorldNorm.y);
    float strata=texture(uSnowNormRough,vec2(p.x*0.0024+p.y*0.0018,vWorldPos.y*0.011+rMacro.b*0.24)).b;
    vec3 q=vec3(p*.052,1.7);
    vec2 warp=(vec2(textureLod(uRelief,q*8./64.,0.).r,textureLod(uRelief,(q*8.+31.)/64.,0.).r)-.5)*fBroad;
    vec2 comb=vec2(p.x*.62,p.y*.21)+2.6*warp;
    float broad=mix(0.58*rockTex+0.42*strata,textureLod(uRelief,vec3(comb*.42,3.)/64.,0.).r,fBroad);
    float mid=mix(rMid.b,textureLod(uRelief,vec3(comb*1.9+7.*warp,9.)/64.,0.).r,fMid);
    float small=mix(rFine.b,textureLod(uRelief,vec3(p*5.3+3.*mid,17.)/64.,0.).r,fSmall);
    float grit=mix(0.5,textureLod(uRelief,vec3(p*23.,5.+4.*small)/64.,0.).r,fGrit);
    float lee=(1.-smoothstep(.0,.55,length(vWorldNorm.xz)))*.12;
    float field=.38*broad+.30*mid+.22*small+.10*(grit-.5)+lee+.05*rut*onRoad;
    float ash=smoothstep(.40,.68,field)*(.68+.32*small)*(1.0-0.68*steep);
    float crust=1.-smoothstep(.28,.44,field);
    // Deep matte charcoal-basalt rock on steep crags vs pale wind-swept ash drifts in basins
    vec3 basalt=mix(vec3(.026,.024,.025),vec3(.068,.062,.058),rockTex*.75+.25*strata);
    vec3 soil=mix(basalt,vec3(.074,.066,.060),small*.55+.45*crust)*(.65+.70*mix(rockTex,grit,fine));
    vec3 pale=vec3(.235,.238,.252)*(.58+.45*small+.24*mix(rMid.a,grit,fine));
    albedo=mix(soil,pale,ash);
    // Dark scorched charcoal halo around ground zero crater
    float scorchZone=1.0-smoothstep(180.0,980.0,distBlast+160.0*(rMacro.b-0.5));
    albedo*=mix(1.0,0.48+0.42*rockTex,scorchZone);
    // Coal dust under the roof line and fused, glassy patches on the road.
    vec3 h=inHouse(vWorldPos); float edge=length(max(abs(h.xz)-vec2(4.4,3.1),0.));
    float dust=exp(-edge*.55)*(.55+.45*mid);
    albedo*=1.-.62*dust*(1.-.5*ash);
    float fused=onRoad*smoothstep(.34,.61,mid+.25*small)*(1.-ash*.85);
    albedo*=1.-.55*fused;
    vec3 rock=texture(uSnowNormRough,p*1.73+warp*.032).rgb-.5;
    float gritMask=mix(0.52+0.38*(rMid.a-0.5),coalField(p*14.+warp*2.),fGrit);
    float wet=fused*smoothstep(.35,.76,gritMask*.46+.54*mid);
    albedo*=.70+.56*gritMask;
    metal=0.;
    // The tyre marks survive as faint furrows in the hardened road.
    vec2 uvOld=(p-uTrackBounds.xy)/uTrackBounds.zw;
    vec2 margin=min(uvOld,1.-uvOld);
    float inside=smoothstep(.0,.095,min(margin.x,margin.y));
    albedo*=1.-.30*textureLod(uTracks,uvOld,0.).r*inside*(1.-ash);
    // Crisp multi-scale isotropic mipmapped rock normals across ALL distances
    vec2 rockyN=((rCrust.rg-0.5)*0.65+(rMacro.rg-0.5)*0.62+(rMid.rg-0.5)*0.58+(rFine.rg-0.5)*0.30)*(0.52+0.92*steep);
    float e=.11+.012*far;
    float hx=textureLod(uRelief,vec3((p+vec2(e,0))*5.3+3.*mid,17.)/64.,0.).r, hz=textureLod(uRelief,vec3((p+vec2(0,e))*5.3+3.*mid,17.)/64.,0.).r;
    float mx=textureLod(uRelief,vec3((comb+vec2(.62*.5,0.))*1.9+7.*warp,9.)/64.,0.).r, mz=textureLod(uRelief,vec3((comb+vec2(0.,.21*.5))*1.9+7.*warp,9.)/64.,0.).r;
    vec2 tip=-(vec2(hx,hz)-small)*(1.5-.8*ash)*(1.-smoothstep(12.,70.,far))-(vec2(mx,mz)-mid)*1.5*fMid;
    vec3 grade = mix(vWorldNorm,vec3(0.,1.,0.),.78*fine);
    N=normalize(grade+vec3(rock.r,0.,rock.g)*.48*fine+vec3(rockyN.x,0.,rockyN.y)*(1.-.65*fine));
    snowN=normalize(vec3(0.,1.,0.)+vec3(tip.x,0.,tip.y)*(1.-.71*fused));
    // Completely matte volcanic ash & charred basalt (no shiny plastic specular!)
    rough=mix(.95+.04*gritMask,.68,wet);
    rockBlend=1.;
  }

  if (uBurnt<.5 && uTime>7.0 && distance(vWorldPos.xz,vec2(0,-38))<80.0) {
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
  if (uBurnt>0.) melt=slick=0.;
  vec3 T = normalize(cross(vec3(0.0, 0.0, 1.0), N));
  vec3 B = cross(N, T);
  vec3 finalN = normalize(T * snowN.x + B * snowN.z + N * snowN.y);
  finalN = normalize(mix(finalN,N,0.38*melt));

  // Contact ambient occlusion under BTR-80 hull & 8 tires + inside road ruts (grounds heavy armor firmly in snow!)
  // Break up smooth slush with wind-packed snow and the dirty ice in tyre grooves.
  vec2 bedUV=vWorldPos.xz*vec2(4.6,2.18);
  vec2 berg=texture(uSnowNormRough,rot1*bedUV*.14).rg-.5;
  float pebbles=texture(uRoadAlbedo,bedUV*.19+berg*.13).r;
  float crumbs=texture(uRoadNormRough,bedUV*.43+berg*.04).r;
  float packing=clamp(.53*island+.28*slush+.41*crumbs+.16*pebbles,0.,1.);
  float detail=1.-smoothstep(8.,53.,length(uCamPos-vWorldPos));
  float track=onRoad*max(.12,rut)*smoothstep(.15,.55,packing);
  float etch=smoothstep(.35,.68,packing+.23*berg.y);
  float chalk=detail*(1.-uBurnt)*.78;
  albedo*=1.+chalk*(.46*(etch-.65)+.39*(crumbs-.5)-.55*track);
  finalN=normalize(finalN+vec3(berg.x,0.,berg.y)*detail*(.19+.23*etch)*(1.-.72*track));
  // Ray intersection in shallow snow, using world-space gradients for mip choice.
  vec2 texP=vWorldPos.xz*.2;
  vec2 tx=dFdx(texP), tz=dFdy(texP);
  vec2 slope0=vec2(dFdx(vCut),dFdy(vCut))*.20;
  float det=tx.x*tz.y-tx.y*tz.x;
  vec2 shape=vec2(slope0.x*tz.y-slope0.y*tx.y,tx.x*slope0.y-tz.x*slope0.x);
  float roadClose=detail*(1.-smoothstep(4.2,6.2,abs(vUv.x/.28)));
  float finalSnow=roadClose*(1.-smoothstep(-.8,1.3,uTime));
  float soakedRoad=roadClose*nearYard*(1.-uBurnt)*(1.-uReverse)
                  *smoothstep(5.35,7.36,uTime)*smoothstep(.07,.45,uHeat.x);

  float fresh=roadClose*(1.-uBurnt)*(1.-.84*melt);
  vec4 crustTap=vec4(.5);
  float sunken=0.;
  if(roadClose>.001) {
    vec2 warped=texP+sn2.rg*(.056-.042*finalSnow);
    vec2 ray=.0039*V.xz/max(.22,abs(V.y))*(1.-.67*rut);
    float fadeParallax=(1.-smoothstep(9.,27.,length(uCamPos-vWorldPos)))*(1.-.72*finalSnow);
    vec2 start=warped+ray*.5*fadeParallax;
    vec2 q=start;
    if(uCloseRoad>0. && fadeParallax>.001) {
      float slice=uCloseRoad>1. ? .125 : .25;
      float left=1.;
      for(int j=0;j<8;j++){
        float under=1.-textureGrad(uCrust,q,tx,tz).a-float(j)*slice;
        if(under<0.){
          q+=ray*slice*fadeParallax*(-under)/max(.0001,left-under);
          break;
        }
        left=under;
        q-=ray*slice*fadeParallax;
        if(j==3 && slice>.2) break;
      }
    }
    crustTap=textureGrad(uCrust,q,tx,tz);
    vec4 fleck=textureGrad(uCrust,texP*2.37+.037*sn1.rg,tx*2.37,tz*2.37);
    vec2 slope=clamp(.65*shape/(abs(det)>.00000000001 ? det : 1.),vec2(-.52),vec2(.52));
    vec2 relief=(crustTap.rg-.5)*(.48-.25*finalSnow)+(fleck.rg-.5)*(.25-.11*finalSnow);
    slope*=1.-.53*finalSnow;
    finalN=normalize(finalN+vec3(relief.x-slope.x,0.,relief.y-slope.y)*fresh*(1.-.67*rut));
    float chips=.51*(crustTap.a-.55)+.23*(fleck.a-.55)+.37*(crustTap.b-.58);
    sunken=clamp(-chips*3.+.15,0.,1.);
    albedo*=1.+(1.34*chips-.10*sunken)*roadClose*(1.-.54*rut)*(1.-.66*finalSnow);
    rough=mix(rough,.68+.23*sunken,fresh*(1.-rut)*.61);
  }
  // Abraded ice runs along the groove. The broken rim retains snow.
  float wetBed=detail*onRoad*(1.-uBurnt);
  float lipMask=wetBed*smoothstep(.20,.48,rut)*(1.-smoothstep(.59,.87,rut));
  float slushRidge=smoothstep(.20,.77,packing+.25*berg.x)*lipMask;
  float waterLine=wetBed*smoothstep(.56,.92,rut+.20*berg.y)*smoothstep(.18,.75,thaw+.43*packing);
  float fissure=smoothstep(.48,.69,crumbs+.16*berg.y);
  finalN=normalize(mix(finalN+vec3(berg.x,.04,berg.y)*slushRidge*.38,N,waterLine*(.65+.21*fissure)));
  albedo*=1.+slushRidge*(.25-.37*fissure)-.42*waterLine;
  rough=mix(rough,.235+.104*packing,waterLine);
  float ao = (1.0 - rut * 0.22) * (1.0 - shade * 0.6 * (1.-uBurnt));
  vec2 dApc = vWorldPos.xz - uApcPos.xz;
  vec2 apcF = normalize(uApcFwd.xz + vec2(1e-4));
  vec2 apcR = vec2(-apcF.y, apcF.x);
  float al = abs(dot(dApc, apcF));
  float aw = abs(dot(dApc, apcR));
  float underHull = (1.0 - smoothstep(1.15, 2.05, aw)) * (1.0 - smoothstep(3.05, 4.15, al));
  ao *= (1.0 - underHull * .81);
  float axleDist=min(abs(al-.765),abs(al-2.22));
  float tyreShadow=exp(-9.*pow(abs(aw-1.14),2.)-5.*axleDist*axleDist);
  ao*=1.-.72*tyreShadow*(1.-uBurnt)*(1.-smoothstep(7.91,8.06,uTime));

  // Contact shadow cast by the slowly expanding ash along the valley floor.
  float dustAge = max(0.0, uTime - 2.8);
  float dustReach = 18.0 + 344.0*(1.0-exp(-dustAge*0.11));
  float contact = 1.0-smoothstep(dustReach*0.68, dustReach+118.0,
                      distBlast + 15.0*(sn2.r-0.5) + 0.7*max(0.0,vWorldPos.y-10.0));
  ao *= 1.0 - 0.68*contact*smoothstep(0.6,2.4,dustAge);

  // Snow outside the wheel ruts stays granular in the low incident light.
  float banks=onRoad*detail*(1.-uBurnt)*(1.-uReverse)*uDisc.x*(1.-smoothstep(.24,.76,rut))*(1.-waterLine);
  rough=mix(rough,max(rough,.68),banks);
  finalN=normalize(mix(finalN,N,.42*finalSnow*(1.-.6*rut)));
  vec3 color = evalPBR(vWorldPos, finalN, V, albedo, rough, metal, ao, 0.0);
  // Broad rough reflection, masked by the hull and by compacted ice.
  float reliefLight=clamp(dot(finalN-N,uKeyDir)*1.15,-.43,.57);
  float rake=clamp(.27+.66*uDisc.x+.3*uReverse,0.,1.);
  color*=1.+fresh*(.28+reliefLight*rake-.18*sunken)*(1.-.59*rut);
  // Skylight scattered back through a translucent snow crust.
  color+=vec3(.16,.18,.22)*fresh*sunken*uDisc.x*(1.-rut)*ao;

  vec3 waterRay=reflect(-V,finalN);
  float reflection=pow(max(0.,dot(waterRay,uKeyDir)),18.+27.*(1.-rough));
  color+=vec3(1.,.79,.54)*reflection*waterLine*uDisc.x*ao*(.29+.53*packing);
  color*=1.-.32*tyreShadow*(1.-uBurnt)*(1.-smoothstep(7.91,8.06,uTime));

  // The hard umbra from the hull breaks up as the source grows.
  if(uBurnt<.5 && uDisc.x>0. && abs(vWorldPos.x)<15.) {
    vec2 down=normalize(-uKeyDir.xz+vec2(.0001));
    float behindHull=dot(dApc,down);
    float across=abs(dot(dApc,vec2(down.y,-down.x)));
    float spread=max(0.,behindHull-3.)*uDisc.y*.0011;
    float trail=(1.-smoothstep(1.2,1.73+spread,across))*smoothstep(-2.,2.,behindHull);
    float reach=clamp(2.45/max(.032,uKeyDir.y),3.,27.);
    float shade=trail*(1.-smoothstep(3.+reach*.41,4.+reach,behindHull));
    color*=1.-.74*shade*uDisc.x*(1.-smoothstep(7.91,8.48,uTime));
  }
  if(uBurnt<.5) color*=yardTrail(vWorldPos,finalN);
  // Post feet are sampled from the same bend and spacing as fencePost.
  float pulse=uDisc.x*(1.-uBurnt)*(1.-smoothstep(7.85,8.48,uTime));
  if(pulse>.001) {
    vec2 ray=normalize(vWorldPos.xz-vec2(18.,-780.));
    if(abs(vWorldPos.x)<13. && vWorldPos.z>-86. && vWorldPos.z<0.) {
      float bars=0.;
      for(int i=0;i<12;i++){
        float z=-26.1-3.9*float(i);
        float x=5.4*sin(-z*.0125)-3.2*(1.-cos(z*.0075))-5.96;
        vec2 delta=vWorldPos.xz-vec2(x,z);
        delta.x+=.217*max(.0,delta.y);
        float along=dot(delta,ray);
        float foot=abs(dot(delta,vec2(-ray.y,ray.x)));
        float spread=.024+.007*max(0.,along);
        float reach=clamp(1.67/max(.093,uKeyDir.y),5.6,14.);
        float bar=(1.-smoothstep(.083,.121+spread,foot))*smoothstep(-.07,.05,along)*
          (1.-smoothstep(reach*.86,reach,along+.27*berg.y));
        bars=max(bars,bar);
      }
      color*=mix(vec3(1.),vec3(.061,.098,.155),bars*pulse);
    }
  }
  // Fade locally where the moving front reaches each stand, outside the hero shadow map.
  float forestKey=uDisc.x*(1.-uBurnt)*smoothstep(54.,106.,length(vWorldPos.xz-vec2(-2.,-38.)));
  if(forestKey>.001 && min(groveEdge.x,groveEdge.y)>.002){
    float behind=uPowderRadius-distBlast;
    float radial=textureLod(uGrove,uvGrove,.28+.94*smoothstep(360.,1070.,uDisc.y)).b;
    float standDelay=textureLod(uGrove,uvGrove,2.4).r;
    float standing=1.-smoothstep(-9.,156.,behind-38.*standDelay);
    float fallen=textureLod(uGrove,uvGrove,.67).g;
    float crown=textureLod(uGrove,uvGrove,.73).r;
    float rootShade=.32*crown*(.51+.49*standing);
    float shadow=max(rootShade,mix(.64*fallen,smoothstep(.036,.83,radial),standing));
    color*=mix(vec3(1.),vec3(.068,.112,.20),forestKey*shadow);
  }
  float water = nearYard*sleet*smoothstep(.22,.82,.41*slush+.59*crust+.22*rut+.28*(melt-.5));
  color *= 1.-water*vec3(.57,.53,.45);
  float sheen = pow(max(0.0,dot(reflect(-V,finalN),normalize(uBlastCenter-vWorldPos))),12.0);
  // Steam catches direct light in the open. The shadow of the hull
  // stays cold even as the tyre tracks go dark and glossy.
  float wetYard=smoothstep(.17,.68,thaw+.44*(slush-.52))*nearYard*(1.-uBurnt);
  color*=1.-wetYard*vec3(.50,.62,.65);
  color+=vec3(1.,.51,.19)*uHeat.y*thaw*(1.-.91*soakedRoad)*(.027+sheen*(.45+.61*mottling+.83*slick));
  // Valley-wide glistening wet-snow specular flash & warm steaming crust glow on irradiated hillsides!
  if (slopeWetness > 0.005) {
    float slopeGlint = pow(max(0.0, dot(reflect(-V, finalN), normalize(uBlastCenter - vWorldPos))), 8.5);
    float grazing = pow(1.0 - max(0.0, dot(V, finalN)), 2.6);
    float steamPulse = max(uHeat.y, uFlashGlow * 0.85);
    color += vec3(1.0, 0.66, 0.32) * steamPulse * slopeWetness * (0.045 + slopeGlint * 0.72 + grazing * 0.18);
    // Thin white-amber surface flash-sublimation sheen right on the boiling snow skin
    color = mix(color, color + vec3(0.55, 0.42, 0.30) * steamPulse * (0.45 + 0.55 * sn1.b), clamp(slopeMeltVis * 0.32, 0.0, 0.42));
  }
  float reversed=uReverse;
  if(reversed>0. && nearYard>0.) {
    // Pack ice fractures along the track. Only the broken wet film
    // reflects the cool sky between patches of direct light.
    float bed=smoothstep(.28,.48,uHeat.x+.12*rut+.34*(slush-.5)+.31*(island-.5)+.22*(grain-.5));
    float lane=nearYard*bed*max(onRoad,1.-smoothstep(2.5,4.1,abs(vWorldPos.x)+.62*(crust-.5)));
    float broken=smoothstep(.43,.58,.41*slush+.59*crust+.17*rut+.26*(sn1.r-.5)+.4*(island-.5));
    float view=pow(1.-max(0.,dot(V,finalN)),4.);
    vec3 film=vec3(.035,.058,.099)*view*(.11+.87*broken+.16*rdAlb)*(1.-underHull);
    vec3 road=color*vec3(.23,.31,.40)*(.81+.50*rdAlb-.38*broken)+film;
    float bank=abs(vUv.x/.28);
    float lip=abs(abs(bank-1.42+.095*(crust-.5)+.05*(sn1.b-.5))-.36);
    float piled=(1.-smoothstep(.016,.14,lip))*smoothstep(.26,.64,slush+.25*grain);
    float icy=lane*(.28+.72*rut)*smoothstep(.22,.74,.66*crust+.34*slush);
    road+=view*icy*vec3(.012,.018,.027);
    road+=piled*(1.-.71*swept)*vec3(.019,.022,.026)*(.6+sn1.g);
    color=mix(color,road,lane*reversed);
    color*=1.-reversed*underHull*.89*bed;
  }
  // A low veil of suspended powder joins the distant column to the snow.
  float drift = texture(uRelief, vec3(vWorldPos.xz*0.00052, dustAge*0.003)).r;
  float groundMist = 1.0-smoothstep(dustReach*0.77,dustReach+165.0,
                      distBlast + 90.0*(drift-0.42) + max(0.0,vWorldPos.y-10.0));
  color = mix(color, vec3(0.047,0.042,0.042) + uAmbientSky*0.16,
              groundMist*smoothstep(1.0,4.0,dustAge)*0.63*(1.-soakedRoad*.84));

  // View-dependent crystalline snow micro-sparkle in near foreground (within 65m)!
  float camDist = length(vWorldPos - uCamPos);
  if (camDist < 70.0 && rockBlend < 0.3 && river < 0.2) {
    // Never light an entire square texel. Subpixel ice averages into the BRDF.
    vec2 grid = vWorldPos.xz*38.;
    vec2 cell = floor(grid);
    float h = hash12(cell);
    vec2 centre = .21+.58*vec2(fract(27.5*h),fract(46.7*h));
    vec2 q = fract(grid)-centre;
    float fleck = 1.-smoothstep(.002,.041,dot(q,q));
    float glint = smoothstep(.89,.99,h)*(.55+.45*sin(44.*V.x+36.*h));
    float dry = 1.-smoothstep(.11,.56,thaw+.72*swept);
    color += min(uKeyColor,vec3(3.))*fleck*glint*.043*dry*(1.-smoothstep(7.,23.,camDist));
  }

  // The porous bank retains snow. Melt exposes granular dirt and blue
  // ice first on the compacted lane, with water collecting in the tracks.
  if(soakedRoad>.001){
    float across=abs(vUv.x/.28);
    float lane=1.-smoothstep(3.05,4.3,across+.43*(slush-.51)+.38*(island-.5));
    float wet=soakedRoad*lane*smoothstep(.06,.68,.42*slush+.36*island+.22*crust+.30*rut+.19*thaw);
    float pore=smoothstep(.25,.68,.38*island+.21*pebbles+.41*crustTap.a+.18*berg.x);
    float ice=smoothstep(.31,.65,.31*slush+.32*packing+.37*crust+.26*(pore-.5)-.27*rut);
    vec3 chips=mix(vec3(.036,.030,.026),vec3(.110,.132,.155),ice)*(.55+.71*pore);
    float luma=dot(color,vec3(.2126,.7152,.0722));
    vec3 bed=chips*vec3(.76,.88,1.06)*(.20+1.28*min(1.65,luma))*ao;
    float fresnel=pow(1.-clamp(dot(finalN,V),0.,1.),4.);
    float lens=smoothstep(.47,.71,.56*island+.44*crustTap.a+.23*berg.y+.13*rut);
    vec3 glint=mix(vec3(.054,.083,.115),vec3(.45,.32,.195),sheen)*fresnel;
    bed+=glint*lens*(.26+.71*rut)*(.38+.62*ice);
    color=mix(color,bed*(1.-.73*underHull),wet);
  }
  color = applyAtmosphere(color, vWorldPos, V);
  // Fragmented meltwater reflects narrow highlights at grazing angles.
  // Leave the rough, granular patches out of the screen-space ray pass.
  if(uBurnt<.5 && detail>0. && onRoad>.02){
    float glitter=smoothstep(.42,.72,packing+.21*berg.x+.23*(island-.5));
    float lobe=pow(max(0.,dot(reflect(-V,finalN),normalize(uKeyDir))),28.);
    float sliver=detail*glitter*(.07*onRoad+.82*track);
    color+=vec3(.98,.77,.53)*sliver*pulse*lobe*.45;
    color+=vec3(.06,.087,.14)*sliver*(.20+pow(1.-clamp(dot(V,finalN),0.,1.),4.))*(.2+.67*uReverse);
  }
  // Resolve the fractured edges of the grooves below the mesh scale.
  if (detail>.001 && river<.2) {
    vec2 uv=vec2(vUv.x/.28,vWorldPos.z);
    vec2 scuff=texture(uRoadNormRough,uv*vec2(.73,.38)+berg*.13,-.6).rg-.5;
    float coarse=texture(uSnowNormRough,rot1*(uv*1.38+scuff*.12),-.48).g;
    float pit=coalField(uv*vec2(17.,8.)+4.3*scuff+.47*berg);
    float r=abs(abs(uv.x)-1.42+.095*(coarse-.5)+.047*(pit-.5));
    float groove=(1.-smoothstep(.15,.43,r))*onRoad*(1.-uBurnt);
    float rim=1.-smoothstep(.006,.059,abs(r-.235));
    float compact=.75+.23*smoothstep(.35,.68,pit+.48*scuff.x);
    float cuts=smoothstep(.39,.66,.45*pit+.55*coarse+.45*scuff.y);
    float undulation=clamp(.97+.75*(pit-.48)+.64*(coarse-.5)+.37*scuff.y,.44,1.54);
    // Soft fresh powder on the approach, with ridges still visible in the tracks.
    float softGrain=texture(uSnowNormRough,rot2*(uv*.51+berg*.17),.8).b;
    undulation=mix(undulation,.98+.17*(softGrain-.5),finalSnow*(.86-.27*rut));
    color*=mix(1.,undulation,detail*(.81+.19*uBurnt));
    color*=1.-detail*groove*(.68*compact+.26*rim);
    float reflectivity=pow(1.-clamp(dot(N,V),0.,1.),4.);
    float shine=pow(max(0.,dot(reflect(-V,normalize(N+vec3(scuff.x,0.,scuff.y)*.19)),normalize(uKeyDir))),61.);
    color+=detail*groove*cuts*reflectivity*(vec3(.072,.10,.138)+vec3(.74,.59,.35)*pulse*shine);
    // Footprints of meltwater break against lumps of refrozen slush.
    float liquid=smoothstep(.285,.73,.32*pit+.36*coarse+.32*slush+.13*scuff.y);
    float backscatter=pow(max(0.,dot(reflect(-V,normalize(N+.067*vec3(scuff.x,0.,scuff.y))),uKeyDir)),14.);
    float daylight=detail*onRoad*pulse*(1.-underHull)*(1.-uReverse)*(1.-.59*soakedRoad);
    float crustEdge=1.-smoothstep(.024,.121,abs(r-.33+.074*(island-.5)));
    color*=1.-daylight*(.56*crustEdge+.24*groove)*(.48+.52*compact);
    color+=daylight*groove*backscatter*liquid*(.07+.71*reflectivity)*vec3(1.72,1.45,1.09)*smoothstep(.26,.65,crustTap.a+.14*fissure);
    color+=detail*uReverse*(1.-underHull)*cuts*onRoad*reflectivity*(.55+.45*scuff.x)*vec3(.088,.125,.18);
    // Wet packed snow absorbs sky fill. Retain a broken grazing reflection.
    float tread=detail*uReverse*onRoad*(1.-uBurnt)*(1.-smoothstep(.19,.46,r))*smoothstep(.10,.39,uHeat.x);
    color*=1.-(.43+.15*compact)*tread;
    color+=tread*cuts*smoothstep(.57,.87,liquid)*reflectivity*vec3(.016,.022,.031)*(1.-underHull);
  }
  // Depressions stay wet between the raised islands on the icy track.
  float brine=texture(uCrust,texP*vec2(1.7,.67)+.25*berg).a;
  float darkWet=(1.-smoothstep(.46,.61,.59*brine+.41*crustTap.a))*(1.-uBurnt)*clamp(pulse,0.,1.)*detail*onRoad*(1.-uReverse)*smoothstep(.32,.68,rut);
  color*=1.-.69*darkWet;
  float excess=max(0.,max(color.r,max(color.g,color.b))-.25);
  color/=1.+excess*banks*.96;
  float puddle=mix(.046*smoothstep(.04,.50,rut),.059*(1.-.84*rut)*smoothstep(.22,.62,slush+.25*rut),uReverse);
  fragColor = vec4(color, 1.-puddle*slick*nearYard);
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
out vec3 vLocal;

void main() {
  vec3 wp, wn;
  deformVertex(aPos, aNorm, aExtra, wp, wn);
  vWorldPos = wp;
  vWorldNorm = wn;
  vUv = aExtra.x==2.0 ? vec2(aUv.x,1.0-aUv.y) : aUv;
  vExtra = aExtra;
  vLocal = aPos;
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
in vec3 vLocal;

uniform sampler2D uSpruceAlbedo;
uniform sampler2D uSpruceNormSnow;
uniform sampler2D uBarkAlbedo;
uniform sampler2D uBarkNormRough;
uniform highp sampler3D uRelief;
uniform sampler2D uLogNormRough;
uniform sampler2D uArmorAlbedo;
uniform sampler2D uArmorNormRough;
uniform sampler2D uBrickAlbedo;
uniform sampler2D uBrickNormRough;

uniform float uSnowStrip; // 0 = full heavy winter snow drape, 1 = snow ripped off by shockwave!

${PBR_LIGHTING_GLSL}

out vec4 fragColor;

// Soft noise from 0 to 1, some nine cells to a unit. Octaves finer than a
// pixel fade out, so nothing crawls in the distance.
float speck(vec2 p) {
  p*=9.; vec2 w=fwidth(p); float fw=max(w.x,w.y), sum=0., all_=0., a=1.;
  for(int i=0;i<3;i++) {
    float k=a*(1.-smoothstep(.35,1.1,fw)); all_+=a;
    sum+=k*(textureLod(uRelief,vec3(p,3.7+11.*float(i))/64.,0.).r-.5); p=p*2.7+17.3; fw*=2.7; a*=.55;
  }
  return clamp(.5+2.1*sum/all_,0.,1.);
}

// What the lamp shows of a room. The glass is a hole into a box behind it.
vec3 room(int i, vec3 p, vec3 d) {
  float middle=float(i-1)*2.82;
  vec3 lo=vec3(middle-1.45,.75,i==1 ? -1.1 : -.6), hi=vec3(middle+1.45,3.15,3.12), lamp=lampAt(i);
  vec3 far=max((lo-p)/d,(hi-p)/d); float t=min(far.x,min(far.y,far.z));
  vec3 at=p+d*t, n=t==far.x ? vec3(-sign(d.x),0,0) : t==far.y ? vec3(0,-sign(d.y),0) : vec3(0,0,-sign(d.z));
  vec3 col=vec3(.42,.27,.15);
  if(n.y==0.) { // log walls
    float row=fract(at.y/.285); col*=.55+.45*sin(row*3.14159); col*=.75+.5*texture(uBarkAlbedo,vec2(at.y*3.,(at.x+at.z)*.3)).r*3.;
    if(n.z>.5) { // the far wall: a shelf with jars, a picture, a doorway to a dark hall
      vec2 q=at.xy-vec2(middle,0.);
      float shelf=step(abs(q.y-2.42),.022)*step(abs(q.x+.52),.46);
      float jar=0.; for(int k=0;k<5;k++) { float c=-.90+.19*float(k), h=.13+.07*fract(float(k)*.618+.3*float(i)); jar=max(jar,step(abs(q.x-c),.055+.02*fract(float(k)*.37))*step(2.44,q.y)*step(q.y,2.44+h)); }
      col=mix(col,vec3(.12,.075,.045),shelf); col=mix(col,vec3(.30,.33,.22)*(.6+.8*fract(q.x*5.2)),jar*.85);
      vec2 f=abs(q-vec2(.42,2.36)); if(i!=1) f=vec2(9);
      col=mix(col,vec3(.16,.09,.05),step(f.x,.20)*step(f.y,.25)); col=mix(col,vec3(.50,.45,.36)*(.7+.3*sin(q.y*21.)),step(f.x,.155)*step(f.y,.205));
      float way=step(abs(q.x-(i==2 ? -.25 : 1.12)),.36)*step(q.y,2.6); col*=1.-.86*way;
    }
  } else col=n.y>0. ? vec3(.20,.12,.07) : vec3(.30,.20,.12)*(.6+.4*step(.18,fract(at.z*1.6)));
  // The table under the lamp hides the lower part of the room.
  if(i==1) {
    float k=(1.62-p.y)/d.y; vec2 q=(p+d*k).xz-vec2(middle+.55,1.55);
    if(k>0. && k<t && abs(q.x)<.72 && abs(q.y)<.48) { t=k; at=p+d*k; n=vec3(0,1,0); col=vec3(.55,.50,.42)*(.86+.14*step(.5,fract(q.x*4.))*step(.5,fract(q.y*4.))); }
  }
  vec3 to=lamp-at; float d2=dot(to,to);
  vec3 light=lampColor(i)*(5.2*max(0.,dot(n,to)/sqrt(d2))/(.30+d2)+.42);
  vec3 sum=col*light;
  float near_=length(cross(lamp-p,d)), along=dot(lamp-p,d);
  if(along>0. && along<t+.2) { // the shade, the flame below it and their glow
    vec3 q=p+d*along-lamp; float cone=(1.-smoothstep(-.012,.012,length(q.xz)*sign(length(q.xz))-(.17-.9*(q.y-.02))))*step(.0,q.y)*step(q.y,.17);
    sum=mix(sum,lampColor(i)*3.6,cone); sum+=lampColor(i)*(9.*(1.-smoothstep(.02,.055,length(q+vec3(0,.02,0))))+.34*exp(-near_*near_*9.));
  }
  return sum;
}

vec3 pane(vec3 V, inout vec3 N, out float blur) {
  int i=int(vExtra.y+.5);
  vec3 p=inHouse(vWorldPos), d=turnHouse(-V); vec2 q=(vUv-.5)*2.*paneHalf; // metres from the middle
  // Old panes are not flat. Each of the four bends what is behind it.
  vec2 quarter=sign(q-vec2(0.,.06)), wave=vec2(speck(vUv*.21+quarter*.3),speck(vUv*.17+quarter*.7+.4))-.5;
  vec3 bent=normalize(d+vec3(wave*.10,0.)); bent+=vec3(equal(bent,vec3(0)))*1e-4;
  vec3 inside=room(i,p,bent);
  // Curtains hang a hand's breadth behind the glass and glow where they face the lamp.
  vec2 c=(p+bent*(.10/max(.15,-bent.z))).xy-vec2(float(i-1)*2.82,paneMiddle);
  float draw=i==0 ? .07 : i==1 ? .335 : .27; // how far they stand open
  float hem=c.y+.57, side=c.x<0. ? -c.x-draw*(i==1 ? 1.15 : 1.) : c.x-draw*(i==1 ? .80 : 1.);
  side+=.11*(1.-smoothstep(0.,.55,abs(hem-.42)))*-1.*(i==1 ? 1. : .3)+.016*sin(hem*9.+float(i)*2.);
  float cloth=smoothstep(-.006,.010,side), fold=.5+.5*sin(c.x*64.+3.*sin(c.y*2.6)+float(i)*5.);
  float top=smoothstep(.0,.012,c.y-(.375+.018*sin(c.x*33.))); cloth=max(cloth,top);
  vec3 to=lampAt(i)-vec3(p.xy,3.05); vec3 weave=vec3(.92,.74,.52)*(.42+.58*fold)*(top>.5 ? .55 : 1.);
  vec3 behind=lampColor(i)*weave*(1.15/(.45+dot(to,to))+.16);
  inside=mix(inside,behind,cloth*.93);
  if(i==1) { // a pot with something green on the sill, dark against the room
    vec2 g=c-vec2(-.18,-.57); float pot=step(abs(g.x),.052+.16*g.y)*step(g.y,.10);
    float leaf=0.; for(int k=0;k<7;k++) { float a=-1.1+.37*float(k); vec2 e=g-vec2(0.,.10); e=vec2(e.x*cos(a)-e.y*sin(a),e.x*sin(a)+e.y*cos(a)); float u=e.y/(.17+.04*sin(float(k)*4.)); leaf=max(leaf,step(abs(e.x),.020*sin(clamp(u,0.,1.)*3.14))*step(0.,u)*step(u,1.)); }
    inside=mix(inside,vec3(.045,.035,.018),max(pot,leaf));
  }
  // Frost grows from the corners of every pane.
  vec2 cell=vec2(paneHalf.x*.5-abs(abs(q.x)-paneHalf.x*.5),q.y>.06 ? min(q.y-.06,paneHalf.y-q.y) : min(.06-q.y,q.y+paneHalf.y));
  float grow=speck(vUv*1.3+quarter*.17), needle=speck(vUv*vec2(4.1,3.3)+quarter*.31);
  float low=q.y>.06 ? .5 : 1.;
  // Thickest where two bars meet, a thin seam along the lower ones.
  float reach=(.0042+.009*(grow-.42))*low-cell.x*cell.y;
  blur=smoothstep(-.0012,.0045,reach+.004*(needle-.5))*.8;
  vec3 milk=lampColor(i)*(.20+.26*needle)+uAmbientSky*vec3(.75,.85,1.)*(.30+.35*needle);
  float litRoom=max(uPanes,.55*(1.-uBurnt));
  return mix(inside*litRoom*1.38,milk*mix(1.,litRoom,.35),blur*.82);
}

// Logs and boards, silvered by weather, with snow on the upper faces.
void farmWood(vec2 uv, float seed, float snowy, mat3 TBN, inout vec3 N, inout vec3 albedo, inout float rough, inout float ao) {
  float g=texture(uBarkAlbedo,vec2(uv.x*1.6+seed*.31,uv.y*.23+seed*.7)).r*5., f=texture(uBarkNormRough,vec2(uv.x*3.1+seed,uv.y*.41)).r;
  float check=smoothstep(.70,.86,speck(vec2(uv.x*2.2+seed*1.7,uv.y*.16)));
  vec3 warm=mix(vec3(.125,.078,.046),vec3(.185,.125,.080),fract(seed*2.37)), grey=vec3(.165,.150,.135);
  float bark=speck(vec2(uv.x*9.6+f*1.1+seed,uv.y*.63+seed));
  float fissure=1.-smoothstep(.011,.059,abs(bark-.58));
  float weather=clamp(.32+.45*(speck(vRest.xy*.13+vRest.zz*.07)-.5)+.22*smoothstep(1.,3.6,vRest.y-cabin.y),0.,1.);
  albedo=mix(warm*1.25,grey,weather)*2.1*(.42+.72*g+.35*(f-.5)); albedo*=1.-.72*check;
  if(snowy<-.5) { float ring=.5+.5*sin(length(uv-vec2(.5,seed))*92.); albedo=vec3(.27,.185,.115)*(.62+.38*ring); }
  N=normalize(N+TBN*vec3((texture(uBarkNormRough,vec2(uv.x*2.,uv.y*.35)).rg-.5)*.55,0.));
  // Each log shades the one below. Snow stays where the wind left it on top.
  ao*=.62+.38*smoothstep(-.75,.35,N.y);
  float snow=max(0.,snowy)*smoothstep(.62,.95,N.y+.50*(speck(vRest.xz*.47+vRest.y*.31)-.5)+.16*(f-.5));
  float splitGrain=coalField(vec2(uv.x*38.+2.*f+seed,uv.y*1.8+.28*bark));
  float raised=smoothstep(.34,.75,.66*splitGrain+.34*bark);
  albedo*=clamp(.46+.54*bark+.43*raised-.61*fissure,.13,1.34);
  N=normalize(N+TBN*vec3(.44*(raised-.5),.09*(splitGrain-.5),0.));
  float rime=max(0.,snowy)*smoothstep(.41,.72,N.y+.46*(g-.46)+.34*(f-.4))*smoothstep(.29,.83,bark+.2*g);
  albedo=mix(albedo,vec3(.63,.71,.83),rime*.58);
  albedo=mix(albedo,vec3(.77,.83,.91),snow); rough=mix(.86,.74,snow);
}

// Everything built in src/farm.js.
void farm(int m, vec3 V, mat3 TBN, inout vec3 N, inout vec3 albedo, inout float rough, inout float ao, inout float translucency, inout vec3 emissive) {
  float seed=vExtra.y; ao=vExtra.z;
  if (m==20) { // charcoal: splintered alligator-char bark, grey ash on top, dark ground-contact AO skirt
    float grain=texture(uBarkNormRough,vec2(vUv.x*2.4+seed*.37,vUv.y*.55)).r;
    float scale_=texture(uBarkAlbedo,vec2(vUv.x*3.2+seed,vUv.y*2.4)).r*5.;
    float lump=speck(vWorldPos.xz*.31+seed*.1);
    float splinter=coalField(vec2(vUv.x*18.+seed*7.,vUv.y*2.4+grain*2.));
    float alligator=coalField(vec2(vUv.x*9.+seed*3.,vUv.y*11.+splinter*1.4));
    vec2 barkN=(texture(uBarkNormRough,vec2(vUv.x*2.6,vUv.y*1.2)).rg-.5)*1.25+vec2(splinter-.5,alligator-.5)*.72;
    N=normalize(N+TBN*vec3(barkN,0.));
    float dust=smoothstep(.30,.88,N.y+.36*(lump-.5)+.26*(grain-.5));
    float bare=vExtra.w<0. ? .6 : 0.;
    albedo=mix(vec3(.014,.0125,.012)*(.45+1.15*grain+.55*scale_+.45*alligator),vec3(.052,.034,.024)*(.48+grain+.35*splinter),bare);
    albedo=mix(albedo,vec3(.255,.244,.234)*(.50+.68*lump+.25*alligator),dust*.84);
    // Ground-contact soot/ash occlusion anchors splintered stakes firmly into the slope
    float aboveGround=clamp(vWorldPos.y-cabin.y+0.35,0.0,3.5);
    float baseContact=smoothstep(0.0,0.95,aboveGround);
    ao*=mix(0.32,1.0,baseContact)*(0.68+0.32*alligator);
    rough=mix(.58+.32*grain,.95,dust);
    float hot=max(0.,vExtra.w), crack=smoothstep(.60,.80,speck(vec2(vUv.x*2.3+seed,vUv.y*2.1))+.12*(lump-.5));
    float breath=.72+.28*sin(uTime*1.9+seed*17.+vWorldPos.y*3.);
    emissive+=vec3(1.,.19,.022)*hot*hot*(crack*2.3+.02)*breath*(1.-.8*dust)*uBurnt;
  } else if (m==21) { // brick and stone; seed over 2 means stone, extra is soot
    float field_=step(1.99,seed), tone=fract(seed), g=speck(vUv*.8), f=speck(vUv*2.7+.4);
    vec3 brick=mix(vec3(.175,.062,.040),vec3(.27,.115,.072),tone)*(.62+.75*g), stone=mix(vec3(.115,.115,.118),vec3(.21,.195,.18),tone)*(.55+.9*g);
    albedo=mix(brick,stone,field_);
    N=normalize(N+TBN*vec3((texture(uBarkNormRough,vUv*1.6+tone).rg-.5)*.55,0.));
    albedo=mix(albedo,vec3(.017,.0155,.015)*(.6+g),clamp(vExtra.w*1.12-.25*f,0.,1.));
    if(uBurnt>.5) { // the fire licked past in tongues; where it burnt clean the brick is pale and grey
      vec2 face=vec2(vWorldPos.x+.56*vWorldPos.z,vWorldPos.y);
      float mineral=coalField(face*15.+tone*12.);
      float blister=coalField(face*47.+1.76*mineral);
      float rain=coalField(face*vec2(4.2,1.15)+.43*mineral);
      albedo*=.42+.59*mineral+.53*blister+.35*rain;
      N=normalize(N+TBN*vec3(mineral-.5,blister-.5,0.)*.63);
      float tongue=speck(vec2(vWorldPos.x*.23+vWorldPos.z*.19,vWorldPos.y*.055)), patch_=speck(vWorldPos.xy*.13+vWorldPos.z*.09);
      albedo=mix(albedo,vec3(dot(albedo,vec3(.33)))*vec3(1.12,1.,.93)*1.35,.55);
      albedo=mix(albedo,vec3(.020,.018,.017),smoothstep(.40,.70,tongue*.49+patch_*.22+.24*rain+.17*f+.11*(mineral-.51))*.92);
      float flake=smoothstep(.58,.8,.41*blister+.24*mineral+.24*rain+.26*max(0.,N.y));
      albedo=mix(albedo,vec3(.23,.207,.19),flake*.65);
      albedo*=.51+.65*rain+.4*mineral;
      ao*=.46+.47*smoothstep(.18,.57,blister);
      float grime=coalField(face*18.+blister);
      albedo*=.53+.67*grime+.38*rain;
      rough=clamp(.41+.44*grime+.28*blister,.4,1.);
    }
    float dust=smoothstep(.55,.95,N.y+.3*(g-.5)); albedo=mix(albedo,uBurnt>.5 ? vec3(.20,.19,.18) : vec3(.78,.84,.92),dust*(uBurnt>.5 ? .62 : vWorldPos.y>cabin.y+1. ? .8 : .25));
    rough=.88;
  } else if (m==22) { // the heap: ash, soot and crushed brick
    vec2 p=vWorldPos.xz; float g=speck(p*.31), f=speck(p*1.17+.3), k=speck(p*3.9+.1);
    N=normalize(N+vec3(texture(uBarkNormRough,p*.9).r-.5,0.,texture(uBarkNormRough,p.yx*.9).g-.5)*.9);
    float ash=smoothstep(.38,.70,.45*g+.35*f+.30*N.y-.10);
    albedo=mix(vec3(.024,.021,.020)*(.5+k),vec3(.19,.180,.172)*(.55+.6*f),ash);
    albedo=mix(albedo,vec3(.115,.052,.036),smoothstep(.66,.78,k)*.5*(1.-ash));
    rough=.95;
    float hot=vExtra.w, seam=smoothstep(.60,.74,f+.25*(k-.5));
    emissive+=vec3(1.,.20,.024)*hot*hot*seam*2.1*(1.-ash)*(.75+.25*sin(uTime*1.3+p.x*4.))*uBurnt;
  } else if (m==23) {
    farmWood(vUv,seed,vExtra.w,TBN,N,albedo,rough,ao);
  } else if (m==24) {
    float blur; vec3 r=reflect(-V,N), sky=mix(uAmbientGround,uAmbientSky,smoothstep(-.12,.45,r.y));
    // Cold evening in the glass + warm fireball reflection during the flash so panes never look dead flat blue.
    float trees=.10+.05*sin(r.x*31.)+.04*sin(r.x*77.+2.); sky*=mix(.22,1.35,smoothstep(trees-.02,trees+.03,r.y));
    float fireGlint=pow(max(0.,dot(r,uKeyDir)),5.)*.85+pow(max(0.,dot(r,uKeyDir)),24.)*2.2;
    sky+=vec3(1.,.64,.30)*uFlashGlow*(.28+fireGlint)*(1.-uBurnt);
    float f=.045+.955*pow(1.-clamp(dot(N,V),0.,1.),5.);
    emissive=pane(V,N,blur)*vec3(1.31,1.43,1.50)*(1.-f)+sky*min(1.,f*2.2)*(1.-.7*blur);
    albedo=vec3(.32,.36,.42)*blur*.5; rough=mix(.05,.7,blur);
  } else if (m==25) { // snow and ice; extra 1 is ice
    // The blow strips the roof in patches, and active gable fires melt through the snow before clipping it.
    float swept=uShatter/(vWorldPos.y>cabin.y+1.3 ? .16 : .9);
    if (uShatter>0. && speck(vWorldPos.xz*.27)*.6+speck(vWorldPos.xz*.9)*.4<swept*1.2+.1) discard;
    float roofChar=0.;
    if (uHearth[3].w>.12) {
      float meltEdge=1.36+.42*speck(vWorldPos.xz*2.1)+.18*speck(vWorldPos.xz*5.8);
      float fireD=length(vWorldPos-uHearth[3].xyz)/max(.4,uHearth[3].w);
      if (fireD<meltEdge) discard;
      // Soft wet-slush & soot scorch halo transitions organically from snow into the gable blaze
      roofChar=1.-smoothstep(meltEdge,meltEdge+.68,fireD);
    }
    float g=speck(vWorldPos.xz*.63), f=speck(vWorldPos.xz*2.9+.2);
    float packedIce=coalField(vWorldPos.xz*vec2(7.5,12.3)+vWorldPos.yy*8.+1.08*f);
    albedo=vec3(.76,.82,.90)*(.70+.32*g+.21*packedIce+.18*f);
    albedo=mix(albedo,vec3(.14,.11,.095)*(.55+.6*f),roofChar*.82);
    N=normalize(N+vec3(f-.5,0.,packedIce-.5)*.24);
    N=normalize(N+vec3(speck(vWorldPos.xz*1.7)-.5,0.,speck(vWorldPos.zx*1.7+.5)-.5)*.13+vec3(f-.5,0.,g-.5)*.05);
    rough=mix(.78,.28,roofChar); translucency=.10*(1.-roofChar);
    if(vExtra.w>.5) { albedo=vec3(.50,.60,.70); rough=.16; translucency=.5; }
  } else if (m==26) { // old white paint, worn to the wood on edges and sills
    float g=speck(vUv*vec2(2.3,1.1)+seed), wear=smoothstep(.52,.72,g+.16*(speck(vWorldPos.xy*1.9)-.5));
    albedo=mix(vec3(.50,.515,.52),vec3(.17,.135,.105),wear)*(.82+.3*fract(seed)); rough=.62;
    albedo=mix(albedo,vec3(.78,.84,.92),smoothstep(.72,.95,N.y)*.6);
  }
}

void main() {
  int matId = int(vExtra.x + 0.5);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 N = normalize(vWorldNorm);
  if (matId>=20) { // the farm has loose winding, so ask the surface itself
    vec3 flat_=cross(dFdx(vWorldPos),dFdy(vWorldPos)); flat_*=sign(dot(flat_,V)+1e-9);
    if (dot(N,flat_)<0.) N=-N;
  } else if (!gl_FrontFacing) N = -N;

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
    // Through the reverse lens the lowest boughs almost brush the glass.
    // In grazing light preserve open space between neighbouring needles.
    float closeup=1.-smoothstep(10.,46.,distance(uCamPos,vWorldPos));
    vec4 sa=texture(uSpruceAlbedo,vUv,-1.42*closeup);
    float gap=.0;
    if (closeup>.01) {
      // Sparse secondary forks. Share the main axis with the snow atlas.
      vec2 axis=vUv-vec2(.5,0.);
      float fork=abs(axis.x);
      float side=step(0.,axis.x);
      float bud=vUv.y*28.+side*.51-fork*(9.4+4.1*pow(fork,.52))+.24*sin(vUv.y*65.+side*5.);
      float seed=coalCell(vec2(floor(bud),side)+vExtra.yy);
      float u=fract(bud);
      float tip=1.-smoothstep(.0,.63,fork+.18*vUv.y);
      float strand=abs(u-.48)+.078*sin(119.*fork+23.*u+seed*3.1);
      gap=smoothstep(.12,.34,strand+.23*(1.-tip)-.11*seed)*smoothstep(.004,.045,fork);
    }
    // Geometry carries each lateral spray, the atlas resolves the needles.
    float branch=abs(vUv.x-.5);
    float nearSpray=1.-smoothstep(.006,.032,length(fwidth(vUv)));
    float spine=1.-smoothstep(.006,.018,branch);
    float tips=nearSpray*smoothstep(.03,.38,branch);
    float ashLoss=smoothstep(.22,.80,uHeat.x)*smoothstep(.08,.72,uSnowStrip);
    float flake=coalField(vUv*vec2(23.,37.)+vExtra.yy*27.);
    float edge=mix(.275,.435,nearSpray)+closeup*(.027+.37*gap);
    if(sa.a<edge || (spine<.3 && flake<(.62+.31*tips)*ashLoss)) discard;
    vec4 sn = texture(uSpruceNormSnow,vUv,-.94*closeup);
    vec3 tn = normalize(sn.rgb * 2.0 - 1.0);
    N = normalize(mix(N, TBN * tn, 0.50));

    // Continuous live snow-stripping: soft frost-to-needle blend (eliminates harsh black comic outlines!)
    float snowMask = smoothstep(.056,.41,sn.a)*smoothstep(.13,.46,sa.a+sn.a*.34);
    float pocket = 0.5 + 0.22*sin(vRest.x*3.1+vRest.y*4.4)
                         + 0.28*sin(vRest.z*5.7-vRest.x*2.7+vRest.y*1.9);
    float cover = smoothstep(0.06,0.87,pocket + 0.27*N.y);
    float strip = smoothstep(0.04+0.49*pocket,0.48+0.52*pocket,uSnowStrip);
    float snowAmt = snowMask * (.25+.63*cover) * (1.0 - strip*(1.0-0.044*cover))
                  * smoothstep(-0.68,0.51,N.y+0.34);
    vec3 needleCol = sa.rgb * vec3(.50,.515,.50)+vec3(.006,.009,.009);
    float dry = warmth * (0.32 + 0.91*facing) * smoothstep(0.05,0.88,vExtra.z + sn.r*0.22);
    float crownHeat = uHeat.x*(.52+.48*flashVisibility(vRest.xyz+vec3(0.,2.,-2.)));
    dry = clamp(dry+.83*crownHeat*smoothstep(.03,.61,pocket+facing*.31)+.17*warmth,0.,1.);
    snowAmt *= 1.-smoothstep(.13,.97,dry);
    float rime=(.36+.64*sn.a)*smoothstep(.15,.55,sa.a)*(1.-strip)*(1.-dry);
    float iceTip=smoothstep(.36,.79,sn.g+.19*sa.r)*rime;
    needleCol=mix(needleCol,vec3(.28,.34,.39),.10*rime+.11*iceTip);
    needleCol=mix(needleCol,vec3(dot(needleCol,vec3(.25,.65,.10))),.17);
    needleCol = mix(needleCol,vec3(0.099,0.056,0.024)*(0.41+sa.g),dry*0.84);
    vec3 snowCol   = vec3(0.80, 0.86, 0.94);
    albedo = mix(needleCol, snowCol, clamp(snowAmt * .94, 0.0, 0.88));
    rough = mix(0.78,0.68-0.25*dry,snowAmt);
    ao     = 0.56 + 0.44 * vExtra.z;
    translucency = mix(.24,.15,snowAmt);
    // Burn a whole bough from the exposed tips towards the trunk.
    float flash = flashVisibility(vRest.xyz+vec3(0.,.29,-.32));
    float spears = .46*sn.r+.28*pocket+.26*sa.g;
    float ignition = smoothstep(.29,.64,uHeat.x+.22*(spears-.48));
    float resin = ignition*(.29+.71*flash)*smoothstep(.04,.63,pocket+.25*facing+.26*spears);
    float scorch = smoothstep(.43,.79,dry+.16*(sa.g-.5));
    float fireTip = smoothstep(.21,.64,sa.r+sn.g*.48+.11*sin(vRest.y*3.-uTime*6.));
    float lacing = coalField(vRest.xy*vec2(4.,2.9)+vRest.zz*.93-uTime*vec2(.31,1.3));
    float flame = resin*uHeat.y*(1.-.87*strip)*(.12+.94*fireTip);
    flame*=smoothstep(.45,.76,lacing+.18*(spears-.5))*smoothstep(.39,.75,flake+.26*tips);
    albedo*=1.-.13*tips;
    albedo*=1.-closeup*(.39*gap+.26+.49*(.54-sn.g));
    flame*=1.-.56*closeup*gap;
    N=normalize(N+TBN*vec3(.27*(sn.r-.5)*nearSpray,.16*(sn.g-.5),0.));
    emissive += mix(vec3(1.81,.118,.008),vec3(9.8,1.87,.083),smoothstep(.29,.83,lacing+.24*sn.b))*flame;
    albedo *= 1.-.69*ignition;
    albedo *= 1.-.65*scorch;
    float toasted = max(resin,strip*smoothstep(.18,.79,dry+.52*pocket));
    // Specks of glowing resin on branches in contact with the fire.
    if (uTime>9.0) {
      float coals = 0.0;
      for (int i=0;i<${brushFires.length};i++) {
        vec3 rel = uBrush[i].xyz-vWorldPos;
        coals += uBrush[i].w*(1.0-smoothstep(.45,6.4,dot(rel,rel)));
      }
      emissive += vec3(2.6,.38,.017)*coals*smoothstep(.71,.96,pocket+.19*(sa.g-.5));
    }
    albedo = mix(albedo,vec3(.033,.023,.018)*(.32+sa.g),toasted);
    // Pyrolysis leaves the bough black. Only a few resin-rich tips stay hot.
    float ash=ignition*smoothstep(.21,.64,dry)*(.43+.57*uReverse);
    float sprig=coalField(vRest.xz*1.83+vRest.y*vec2(.76,.44));
    float pin=smoothstep(.58,.88,.36*fireTip+.27*spears+.37*sprig+.10*tips);
    float lick=smoothstep(.50,.83,lacing+.18*(sn.g-.5));
    float bead=pin*lick*(1.-.73*strip);
    emissive*=mix(1.,.07+.45*pin+.23*lick,ash);
    emissive+=ash*bead*vec3(3.21,.66,.05)*uHeat.y;
    albedo=mix(albedo,vec3(.008,.009,.010)*(.46+.72*sa.g+.48*sprig),ash*.90);
    translucency*=1.-ash*.87;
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
    // The same silvered wood as the house in the last shot.
    farmWood(vec2(vUv.x*1.3,vUv.y*.8)+vExtra.y*.37,vExtra.y*.137+1.,0.,TBN,N,albedo,rough,ao);
    if (uPanes<=0.) albedo *= vec3(.37,.40,.44);
    ao = vExtra.z<0.0 ? 0.92 : clamp(vExtra.z, 0.45, 1.0);
    // Snow sticks to the rafters until their local edge starts lifting.
    float coat = smoothstep(0.16,0.34,vExtra.w);
    float fleck = texture(uBarkNormRough,vRest.xz*0.26).g-0.5;
    float loss = smoothstep(.0,.29,uTime-${cabinImpact}-(vRest.z+38.5)*.0076-.13+fleck*.24);
    float snowBias = mix(vExtra.w,0.87+1.24*fleck,coat)*(1.0-loss);
    snowBias *= 1.0-warmth*(0.18+0.57*facing)*(0.84+0.42*fleck);
    float topSnow = smoothstep(0.52, 0.86, N.y) * snowBias;
    if(matId==4) {
      // Wind-packed rime creeps along, then over, the grain of intact rails.
      float knots=coalField(vRest.xy*vec2(2.4,11.)+vRest.z*vec2(3.2,.3));
      float skin=coalField(vRest.zy*vec2(13.,47.)+vRest.x*vec2(12.,2.)+.82*knots);
      float rim=smoothstep(.55,.78,.62*knots+.38*skin+.22*N.y);
      topSnow=clamp(topSnow+.67*rim*clamp(snowBias,0.,1.)+.059*rim*(1.-loss),0.,1.);
      albedo*=.78+.4*skin;
    }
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
    float bake = uHeat.x*(.24+.58*facing+.28*max(0.,N.y));
    frost *= 1.-smoothstep(.07,.46,bake+.12*(chips.g-.5));
    frost *= (1.0 - smoothstep(.02,.58,uTime-${cabinImpact})) * (matId == 16 ? 0.28 : 0.04);
    // A replaced panel in grey-blue primer, the rest in matte olive.
    float primer = smoothstep(1.25,1.7,paint.b/max(.02,paint.r));
    float worn = texture(uArmorNormRough,vLocal.zy*.31+vLocal.x*.17).a, mud = speck(vLocal.zy*.23+vLocal.xx*.31);
    vec3 coat = pow(paint, vec3(1.95)); float level = dot(coat,vec3(.3,.6,.1)), dark = 1.-smoothstep(.02,.075,level);
    coat = mix(mix(vec3(level),coat,.62)*vec3(.60,.56,.50),vec3(.060,.078,.092),primer);
    coat *= (.50+chips*.70)*(.72+.56*worn);
    vec2 scuff=vLocal.zy+vLocal.xx*vec2(.81,.021);
    float runoff=coalField(scuff*vec2(14.,1.62)+.48*speck(scuff*8.6));
    float dried=smoothstep(.47,.80,runoff+.16*(mud-.5))*(1.-smoothstep(.54,1.8,vLocal.y));
    coat=mix(coat,vec3(.085,.062,.047)*(.61+.58*worn),dried*.51);
    coat*=.95+.13*smoothstep(.38,.6,runoff);

    if (matId != 17) {
      // Run-off below the edges, road slush on the lower hull and the wheels.
      float runs = smoothstep(.52,.86,speck(vec2(vLocal.z*.83+vLocal.x*.6,vLocal.y*.075)));
      coat *= 1.-.54*runs*(1.-dark);
      float crust=coalField(vLocal.xz*7.7+vLocal.y*vec2(1.6,7.3));
      float flakes=smoothstep(.48,.82,crust+.18*(worn-.5))*smoothstep(.45,.94,N.y);
      coat=mix(coat,vec3(.39,.46,.54),flakes*.74*(1.-smoothstep(.01,.17,uHeat.x)));
      float low = 1.-smoothstep(.35,1.75,vLocal.y+.55*(mud-.5)), slush = low*smoothstep(.22,.70,mud+.25*low);
      coat = mix(coat,vec3(.088,.076,.064)*(.6+.8*mud),slush*mix(.80,.42,dark));
      coat = mix(coat,vec3(.52,.56,.62),smoothstep(.46,.79,mud+.19*(chips.r-.5))*low*mix(.48,.62,dark)*(1.-smoothstep(.02,.21,uHeat.x)));
      // Road spray dries in clumps at the lip of each wheel arch.
      vec2 panel=vec2(vLocal.z+.71*vLocal.x,vLocal.y);
      float grit=coalField(panel*71.+worn);
      float runnel=coalField(panel*vec2(23.,3.)+mud);
      float roadDirt=(1.-smoothstep(1.02,2.1,panel.y))*
        smoothstep(.44,.77,.48*grit+.34*runnel+.18*crust);
      coat=mix(coat,vec3(.11,.086,.061)*(.34+.82*grit),roadDirt*.87);
      float rime=smoothstep(.52,.82,.39*grit+.39*crust+.22*runnel)*
        clamp(.11+.85*max(0.,N.y)+low*.83,0.,1.);
      coat=mix(coat,vec3(.52,.61,.72),rime*.56*(1.-smoothstep(.012,.19,uHeat.x)));
      float bared = smoothstep(.80,.93,chips.r+.55*(worn-.5))*(1.-dark)*(1.-slush);
      coat = mix(coat,vec3(.036,.034,.032),bared*.75);
    }
    albedo = mix(coat, vec3(0.76, 0.83, 0.92), frost);
    float blister = smoothstep(.20,.62,bake+.31*(worn-.5)+.19*(chips.g-.5));
    float scale = speck(vLocal.zy*5.7+vLocal.xx*4.1);
    float soot = smoothstep(.25,.55,bake+.25*(worn-.5)+.24*(scale-.5));
    albedo *= mix(vec3(1.),vec3(.30,.19,.12),blister);
    if(matId!=17) {
      float chipsEdge = smoothstep(.6,.79,scale+.22*(wear.b-.5)+.18*(mud-.5));
      albedo=mix(albedo,vec3(.13,.129,.114),chipsEdge*(.09+.31*blister)*(1.-dark));
      albedo=mix(albedo,vec3(.013,.010,.009)*(.41+scale),soot*.81);
      N=normalize(N+TBN*vec3(wear.xy-.5,0.)*(.25+.36*blister));
      float sear=smoothstep(.22,.62,bake+.35*(scale-.5)+.22*(chips.g-.5));
      float sidewall=dark+(.94-.83*dark)*chipsEdge;
      emissive+=vec3(.16,.030,.006)*mix(.09,1.,uReverse)*sear*sidewall*uHeat.y*(.31+.69*chipsEdge);
    }
    metal = matId == 18 ? 0.55 : 0.04;
    rough = matId == 17 ? 0.095 : mix(.58 + wear.a * 0.30,.92,dark);
    if(matId!=17) rough = mix(rough,.26+.19*worn,clamp(.19+1.34*bake,0.,.93)*(1.-blister));
    if(matId!=17) rough = mix(rough,.29+.3*mud,(1.-soot)*(.41+.31*dark));
    ao = clamp((vWorldPos.y - uApcPos.y) * 0.54, 0.32, 1.0);
    if (matId!=17) {
      vec2 uv=vLocal.zy+vec2(.63,.17)*vLocal.x;
      vec3 grain=texture(uArmorNormRough,uv*2.7).rgb-.5;
      float pits=coalField(uv*27.+grain.xy*1.7);
      float scuff=smoothstep(.67,.87,.54*pits+.46*scale+.21*abs(grain.r));
      float wet=(1.-smoothstep(.24,1.48,vLocal.y+mud*.40))*(1.-soot);
      albedo=mix(albedo*(.75+.39*pits),vec3(.17,.154,.124),scuff*.57);
      metal=mix(metal,.84,scuff);
      float roadSalt=coalField(uv*vec2(29.,52.)+vec2(.91,2.4)*pits);
      albedo*=clamp(.93+.44*(pits-.51)+.36*(roadSalt-.38),.33,1.56);
      albedo+=vec3(.112,.122,.119)*smoothstep(.70,.905,roadSalt+.38*(pits-.5))*(1.-bake)*(.29+.39*max(N.y,0.));
      rough=clamp(rough+.29*(pits-.5)-.14*wet-.12*scuff+.11*dark,.23,.94);
      N=normalize(N+TBN*vec3(grain.xy*.36,0.));
    }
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
    float flake=coalField(vLocal.xy*6.7+vLocal.z*.47);
    float scab=coalField(vLocal.xz*vec2(15.,25.)+vLocal.y*.98+.47*flake);
    float drip=smoothstep(.31,.64,flake*.63+scab*.37+.21*(1.-smoothstep(.72,1.38,vLocal.y)));
    albedo = mix(vec3(0.105,0.12,0.082), aa * 0.60, 0.65);
    albedo = mix(albedo,vec3(.078,.066,.049)*(.57+.76*scab),drip*.53);
    rough = clamp(0.32 + an.a * 0.28, 0.24, 0.62);
    metal = 0.42-.22*drip;
    rough+=.18*drip;
    ao = clamp(vExtra.z, 0.5, 1.0);
    float frost = smoothstep(0.72, 0.94, N.y) * vExtra.w * (1.0 - smoothstep(7.92, 8.4, uTime));
    albedo = mix(albedo, vec3(0.74, 0.81, 0.89), frost * 0.55);
    rough  = mix(rough, 0.56, frost * 0.55);
  } else if (matId == 19) {
    // Smooth black insulation. No wheel coordinates or tread crystals.
    N=V;
    albedo=vec3(.009,.011,.014);
    rough=.93;
  } else if (matId == 8) {
    // Packed crystals rotate with the tread. Only the wet contact band is dark.
    float radius=length(vLocal.yz);
    vec2 uv=vec2(vLocal.x+radius*.81,atan(vLocal.y,vLocal.z)*.58);
    float pit=coalField(uv*vec2(23.,17.)+vExtra.yy);
    float grains=coalField(uv*76.+pit);
    float dust=coalField(uv*vec2(10.,7.)+vExtra.yy*7.6);
    float recess=1.-smoothstep(.555,.599,radius);
    float pack=smoothstep(.54,.79,dust*.42+.25*pit+.33*grains+.075*recess);
    pack*=smoothstep(.395,.545,radius)*(1.-smoothstep(.04,.40,uHeat.x));
    pack*=mix(.32,.69,recess);
    vec3 grit=texture(uArmorNormRough,uv*4.).rgb-.5;
    N=normalize(N+TBN*vec3(grit.xy*(.31+.35*pack),0.));
    albedo=mix(vec3(.013,.015,.018)*(.74+.81*pit),vec3(.48,.55,.63)*(.44+.78*grains),pack);
    rough=mix(.43+.25*dust,.85,pack);
    ao=clamp(vExtra.z,.52,1.)*(1.-.33*recess);
    emissive+=vec3(.87,.094,.009)*mix(.075,1.,uReverse)*smoothstep(.88,1.08,pit+.19*dust)*smoothstep(.32,.68,uHeat.x)*uHeat.y;
  } else if (matId == 10) {
    // Dark weathered steel / snapping power cables / gun barrel / interior shadow
    albedo = vec3(0.042, 0.046, 0.054);
    float arch=(1.-smoothstep(2.6,5.,distance(vWorldPos,uApcPos)))*uHeat.x;
    rough = .34+.45*arch;
    metal = .75-.48*arch;
  } else if (matId == 11) {
    // BTR-80 Twin Warm HDR Headlights (left shatters, right flickers in Phase 5!)
    float side = vWorldPos.x > uApcPos.x ? uApcLights.y : uApcLights.x;
    vec2 lens=vec2(abs(vLocal.x),vLocal.y);
    float flutes=.5+.5*cos(lens.x*388.+.4*sin(lens.y*213.));
    float glass=speck(lens*81.);
    vec2 beam=(lens-vec2(.883,1.52))*vec2(9.,13.);
    float focus=exp(-dot(beam,beam));
    float bowl=1.-smoothstep(.62,1.97,length(beam));
    N=normalize(N+TBN*vec3((flutes-.5)*.24,(glass-.5)*.07,0.));
    albedo = vec3(.023,.036,.043)*(.76+glass);
    rough = mix(.84,.08,smoothstep(.01,.25,side));
    emissive = vec3(1.0, 0.90, 0.68) * ((.32+flutes*.75+bowl*1.25+focus*11.4)*side);
  } else if (matId == 12) {
    // BTR-80 Glowing Red Taillights (vivid cinema beacon in polar twilight!)
    float alive=max(uApcLights.x,uApcLights.y)*(1.-.989*uDisc.x);
    albedo = vec3(.085,.003,.001)*(.85+.15*cos(vLocal.y*310.));
    rough = mix(.79,.12,smoothstep(.01,.25,alive));
    emissive = vec3(1.0, 0.07, 0.02) * (3.2*alive);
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

  else if (matId >= 20) farm(matId, V, TBN, N, albedo, rough, ao, translucency, emissive);

  if (matId>=20 && uBurnt<.5 && uHeat.x>.0) {
    float seam = speck(vRest.xz*.87+vRest.y*vec2(1.2,.1));
    float hot = max(warmth,.32*uHeat.x)*(.46+.49*facing+.23*max(0.,N.y));
    if (matId==25) {
      float liquid = smoothstep(.06,.48,hot+.25*(seam-.5));
      albedo *= 1.-.66*liquid;
      rough = mix(rough,.18,liquid);
      if (hot>.38+.35*seam && vRest.y>cabin.y+1.4) discard;
    } else if (matId==20 || matId==23 || matId==26) {
      float scorch = smoothstep(.12,.50,hot+.21*(seam-.5));
      albedo *= mix(vec3(1.),vec3(.23,.095,.041),scorch);
      float fire = smoothstep(.44,.81,seam)*smoothstep(.26,.64,hot)*uHeat.y;
      emissive += vec3(6.7,1.03,.024)*fire*(1.-smoothstep(-.01,.22,uShatter));
    }
  }

  // Scorch stays locked to the original wood grain as boards tumble.
  if (matId == 3 || matId == 4 || matId == 1 || matId == 9) {
    float grain = texture(uBarkNormRough,vUv*vec2(1.3,0.55)).r;
    float hot = max(warmth * (.56+.44*facing),.49*uHeat.x*max(.64,N.y));
    // Heat travels across the grain at the exposed eaves. Preserve this
    // burn pattern on the tumbling boards by working in rest space.
    vec3 eave = vRest.xyz-vec3(-12.2,25.9,-39.2);
    float ridge = length(eave*vec3(0.38,0.9,0.62)) + 0.62*(grain-0.5);
    float spread = smoothstep(3.95,7.75,uTime);
    float seams = texture(uBarkNormRough,vRest.xz*0.4+vRest.y*0.09).b;
    float burn = spread*(1.0-smoothstep(0.30,1.43,ridge-1.6*spread+0.69*(seams-0.5)));
    float charred = max(burn,smoothstep(.12,.62,hot+(grain-.5)*.51+.27*uHeat.x));
    albedo=mix(albedo,vec3(.026,.017,.012)*(.31+grain),.88*charred);
    vec2 fibers=vRest.xy*vec2(3.2,2.4)+vRest.zz*vec2(-1.3,1.7);
    float island=coalField(fibers*.73+vExtra.yy*1.35);
    float fibreHeat=coalField(vUv*vec2(7.,2.8)+fibers*.63+vExtra.yy*2.7);
    float emberMask=smoothstep(.43,.78,island+.23*(grain-.5))*(matId==1?.034:1.);
    float emberLine=1.-smoothstep(.019,.083,abs(fibreHeat+.18*grain-.65));
    emissive+=vec3(.118,.031,.004)*emberMask*emberLine*charred*(.18+.82*uHeat.y)*smoothstep(.21,.57,uHeat.x);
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
    float licking = smoothstep(.39,.81,hot+.27*(seams-.5))*smoothstep(.41,.69,fibreHeat) * (1.-smoothstep(7.86,8.48,uTime));
    emissive += vec3(1.0,0.201,0.018)*(charred*cracks*(.02+.46*uHeat.y)+licking*(.23+2.6*split)*uHeat.y)*emberMask;
    emissive *= mix(.18,.84,emberMask*smoothstep(.37,.78,grain));
    albedo+=vec3(.019,.013,.012)*charred*island*island;
  }

  // Char follows the grain. A glowing seam extends into the fuel, even
  // where a fallen beam occludes the flame in the volume pass.
  if ((matId==20 || matId==22 || matId==23 || matId==4 || matId==3) &&
      (uBurnt>.5 || uHeat.x>.18)) {
    float heat=0.;
    for(int k=0;k<8;k++) {
      vec3 r=vWorldPos-uHearth[k].xyz;
      r.y-=uHearth[k].w*.25;
      heat=max(heat,1.-smoothstep(.025,3.8,dot(r,r)/max(.001,uHearth[k].w*uHearth[k].w)));
    }
    vec2 fiber=vUv*vec2(19.,5.)+vExtra.yy*7.;
    float grain=coalField(fiber), knot=coalField(fiber.yx*2.7+grain);
    float scar=abs(grain+.28*(knot-.5)-.48);
    float liveCoal=(1.-smoothstep(.009,.051,scar))*smoothstep(.31,.9,heat+.45*(knot-.5));
    liveCoal*=smoothstep(.22,.62,knot)*(.53+.47*smoothstep(.3,.87,grain));
    float soot=smoothstep(.08,.81,heat+.31*(grain-.5));
    albedo=mix(albedo,vec3(.013,.010,.009)*(.42+grain),soot*.92);
    N=normalize(N+TBN*vec3(grain-.5,knot-.5,0.)*(.25+.42*soot));
    rough=mix(rough,.85+.14*knot,soot);
    emissive+=vec3(2.7,.26,.009)*liveCoal*(.6+.4*knot)+vec3(.073,.004,.001)*soot*soot;
  }
  if (uBurnt>.5 && matId<20) {
    vec3 p=vWorldPos;
    vec2 uv=vec2(p.x+p.z*.42,p.y+p.z*.65);
    float ash=smoothstep(.35,.91,.44*speck(uv*1.52)+.23*speck(uv*9.)+.36*N.y);
    float pitting=speck(uv*17.)+.34*speck(uv*36.);
    albedo=mix(vec3(.016,.014,.014),vec3(.086,.066,.059),smoothstep(.42,.91,pitting));
    albedo=mix(albedo,vec3(.19,.178,.168),ash);
    vec3 slag=texture(uArmorNormRough,uv*1.84).xyz-.5;
    float rust=coalField(uv*11.+slag.rg*2.);
    N=normalize(N+TBN*vec3(slag.rg*.82,0.));
    albedo=mix(albedo,vec3(.036,.024,.021),.46*smoothstep(.41,.82,rust)*(1.-ash));
    rough=mix(.35+.29*rust,.93,ash); metal=(.62-.32*rust)*(1.-ash);
    float cavity=1.-smoothstep(.16,.56,vLocal.y);
    // Soot lies in the pan. Raised collars and bent rods retain a cold
    // reflection along the portions where their coating was scraped off.
    float part=matId==18 && vExtra.y<.5 ? 1.-smoothstep(.38,.44,vLocal.y) : 0.;
    float scuff=smoothstep(.22,.74,rust+.28*slag.r+.18*N.y);
    float roughOxide=smoothstep(.51,.76,rust+.43*slag.g+.15*(pitting-.49));
    albedo=mix(albedo,vec3(.136,.051,.022)*(.47+.79*rust),roughOxide*.73);
    albedo*=1.-.60*cavity;
    albedo=mix(albedo,vec3(.104,.094,.084)*(.59+.68*scuff),part*.63);
    float oxide=smoothstep(.53,.73,.60*rust+.38*coalField(uv*5.7)+.19*slag.g+.12*part);
    albedo=mix(albedo,vec3(.15,.054,.021)*(.5+.69*scuff),oxide*.73);
    albedo*=.63+.69*coalField(uv*33.+1.37*slag.rg);
    rough=mix(rough,.39+.3*rust,part);
    ao=mix(ao*(1.-.66*cavity),.82,part);
    emissive=vec3(0.);
    if(vExtra.y>=1. && vExtra.y<=8. && (matId==18 || matId==16 || matId==8)) {
      float shell=smoothstep(.34,.48,length(vLocal.yz));
      float carbon=coalField(vWorldPos.xy*13.+vWorldPos.zz*8.);
      float fray=coalField(vWorldPos.zy*36.+carbon*2.);
      albedo=mix(albedo,vec3(.009,.007,.006)*(.5+2.2*carbon+ash),shell);
      metal*=1.-shell;
      rough=mix(rough,.88,shell);
      float cracks=(1.-smoothstep(.006,.078,abs(fray-.55)))*smoothstep(.48,.80,carbon+.24*(rust-.5));
      emissive+=vec3(.25,.032,.003)*shell*cracks*smoothstep(.38,.62,coalField(vWorldPos.xy*3.+vWorldPos.z))*(.42+.32*sin(uTime*3.7+vExtra.y*4.)+.24*rust);
    }
  }
  if(matId==21 || matId==20 || matId==22 || matId==23 || matId==4 || matId==1) {
    vec2 chipUV=matId==21 ? (vRest.xy+vRest.zy*vec2(.79,.07))*4.1 : vUv*vec2(3.71,.82);
    vec4 bark=texture(uBarkNormRough,chipUV);
    vec4 fibre=texture(uLogNormRough,chipUV*vec2(1.73,.65));
    float bevel=smoothstep(.46,.79,bark.r+.43*(fibre.r-.44));
    float worn=smoothstep(.38,.72,bark.b+.25*bevel);
    float exposed=1.-smoothstep(11.,44.,length(uCamPos-vWorldPos));
    albedo*=1.+exposed*(.52*(bevel-.58)+.29*(worn-.52));
    rough=mix(rough,.59+.38*worn,.47*exposed);
    N=normalize(N+TBN*vec3((bark.rg-.5)*.46+(fibre.rg-.5)*.23,0.)*exposed);
  }
  // Light from the coals reaches nearby surfaces through breaks in the wall.
  vec3 toCoals = vec3(-9.6,21.42,-32.8)-vWorldPos;
  float flicker = 0.73+0.15*sin(11.0*uTime)+0.12*sin(7.3*uTime);
  float glow = (1.-uBurnt)*smoothstep(8.8,10.55,uTime)*flicker/(1.0+dot(toCoals,toCoals)*0.47);
  emissive += albedo*vec3(5.1,1.29,0.23)*glow*max(0.0,dot(N,normalize(toCoals)));
  vec3 color = evalPBR(vWorldPos, N, V, albedo, rough, metal, ao, translucency) + emissive;
  if(matId==21) {
    vec2 cleft=vRest.xy+vRest.zy*vec2(.73,.09);
    float pore=speck(cleft*19.3+.36*speck(cleft*5.7));
    float wash=coalField(cleft*vec2(11.9,1.56)+pore*.36);
    float soot=uBurnt*smoothstep(.35,.76,wash*.73+pore*.32+.10*(1.-N.y));
    color*=mix(vec3(.83,.88,.94),vec3(1.09,1.05,1.02),pore)*(1.-.53*soot);
    color+=uBurnt*vec3(.014,.015,.017)*smoothstep(.41,.90,N.y)*smoothstep(.3,.7,pore);
    float grit=coalField(cleft*31.+vec2(wash,pore)*1.32);
    float split=1.-smoothstep(.01,.064,abs(.72*grit+.28*pore-.51));
    float salt=smoothstep(.3,.71,N.y+.58*(grit-.5))*(1.-soot*.6);
    color*=mix(.65,1.49,grit)*(1.-.49*split);
    color+=uBurnt*vec3(.051,.057,.062)*salt*(.32+.94*pore);
  }
  if(uBurnt>.5 && (matId==20||matId==22||matId==23)) {
    vec2 grain=vUv*vec2(5.2,1.7);
    float shear=speck(grain+vExtra.yy);
    float bark=coalField(grain*vec2(4.,2.)+.5*shear);
    float checks=1.-smoothstep(.017,.077,abs(bark+.11*shear-.56));
    float charDust=coalField(vWorldPos.xy*3.71+vWorldPos.z*.51);
    float powder=smoothstep(.41,.78,N.y*.42+shear*.52+.38*bark-.26+.31*(charDust-.5));
    color*=mix(.49,1.43,bark)*(1.-checks*.59);
    color+=vec3(.039,.042,.046)*powder*powder*(1.-checks);
    float torn=smoothstep(.66,.93,bark+.20*shear)*(1.-powder);
    color+=vec3(.014,.007,.003)*torn*smoothstep(.48,.72,charDust);
    // Subtle polar moonlight edge-rim lifts charred ruin stakes off dark shadows
    float stakeRim=pow(1.-clamp(dot(N,V),0.,1.),2.6)*(.4+.6*bark);
    color+=vec3(.026,.036,.056)*stakeRim*(.35+.65*max(0.,N.y+.3));
  }
  // Diffuse bloom on the underside of the eaves and localised snow bounce.
  if(uBurnt<.5 && uPanes>.0 && (matId==23 || matId==25 || matId==26)) {
    vec3 houseP=inHouse(vWorldPos);
    if(abs(houseP.z-paneFace)<1.9 && abs(houseP.x)<5.4) {
      vec3 localN=turnHouse(N);
      for(int i=0;i<3;i++) {
        vec3 delta=vec3(float(i-1)*2.82,paneMiddle,paneFace+.16)-houseP;
        float falloff=max(.0,dot(localN,normalize(delta+vec3(.0,.001,.0))))/(1.+dot(delta,delta)*2.7);
        color+=uPanes*albedo*lampColor(i)*falloff*.59*smoothstep(paneFace-.08,paneFace+.07,houseP.z);
        vec3 dist=vec3(delta.x*.93,delta.y*1.41,delta.z*1.14);
        float windowBounce=exp(-dot(dist,dist)*.76)*smoothstep(paneFace-.32,paneFace,houseP.z);
        color+=uPanes*lampColor(i)*windowBounce*(.017+.12*albedo)*(.89-.29*localN.y);
      }
    }
  }
  if(matId==25) color*=yardTrail(vWorldPos,N);
  float reversed=uReverse;
  if(reversed>0. && (matId==10 || matId==17 || matId==18 || matId==16 || matId==6)) {
    float well=(1.-smoothstep(1.21,1.52,vLocal.y))*uHeat.x;
    color/=1.+reversed*well*(.47+6.9*max(color.r,max(color.g,color.b)));
  }
  // Secondary light from the snow bank on the shaded rear hull & hatches so armor never crushes flat black.
  if((matId==16 || matId==18) && uBurnt<.5 && uDisc.x>0.) {
    float wrap=clamp(.44-.56*dot(N,uKeyDir)+.34*N.y,.06,1.);
    float edgeRim=pow(1.-clamp(dot(N,V),0.,1.),2.6);
    vec3 bounced=(albedo+.024+.028*edgeRim)*vec3(.68,.73,.82)*(.42+1.08*wrap);
    float gather=(.32+.68*ao)*(.46+.54*smoothstep(.18,1.14,vLocal.y));
    color+=uDisc.x*bounced*gather*(.78-.24*uHeat.x)*mix(.34,.58,uReverse);
    float shade=(1.-uReverse)*smoothstep(.003,.084,uDisc.x)*(1.-smoothstep(-.18,.34,dot(N,uKeyDir)));
    color=mix(color,vec3(dot(color,vec3(.2126,.7152,.0722)))*vec3(.92,.96,1.02),.52*shade);
  }
  // Break up the firelight with fixed patches of char and rising flames.
  if(matId==2 && reversed>0. && uHeat.x>.08) {
    float activeFire=reversed*smoothstep(.08,.50,uHeat.x)*smoothstep(.028,.22,color.r-color.b);
    float coal=coalField(vRest.xz*.84+vRest.y*vec2(.21,.41));
    float flick=coalField(vRest.xy*vec2(4.,1.4)+vRest.zz*vec2(1.7,.28)-vec2(.08,1.87)*uTime);
    float feed=smoothstep(.38,.77,coal+.37*(flick-.5));
    color*=1.-activeFire*(.88-.79*feed);
    color+=activeFire*vec3(2.1,.71,.055)*smoothstep(.61,.91,coal)*smoothstep(.48,.77,flick);
  }
  // The arch stays fixed over the rotating tread. Limit direct flash
  // on the raised blocks without losing the deep grooves in the rubber.
  if(reversed>0. && matId==8) {
    float cover=smoothstep(.19,.79,vWorldPos.y-uApcPos.y);
    float peak=max(color.r,max(color.g,color.b));
    color*=mix(1.,(1.-.59*cover)/(1.+cover*(4.+32.*cover)*peak),reversed);
  }
  if(matId==19) color=min(color,vec3(.013,.014,.017));
  if(matId==11 || matId==12) color*=mix(.12,1.,smoothstep(.001,.12,max(uApcLights.x,uApcLights.y)));
  if(uBurnt>.5 && matId>=16 && matId<=18) {
    float plate=1.-smoothstep(.34,.81,vLocal.y);
    float exposed=matId==18 && vExtra.y<.5 ? 1.-smoothstep(.33,.445,vLocal.y) : 0.;
    color*=mix(1.-.70*plate,.83,exposed);
    color+=exposed*uAmbientSky*albedo*(.6+.64*max(0.,N.y));
  }
  color = applyAtmosphere(color, vWorldPos, V);
  float gloss = matId==17 ? .62 : matId==6 ? .42 : matId==16 || matId==18 ? .14 : 0.;
  gloss*=1.-.94*uReverse*smoothstep(.17,.57,uHeat.x)*(1.-smoothstep(1.25,1.58,vLocal.y));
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
uniform vec3 uCamPos;
uniform float uTime;
uniform float uBurnt; // only trunks are left

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out float vSnowStrip;
out float vAO;

void main() {
  bool charred = uBurnt>.5, stands = charred && fract(aInstMeta.z*41.3)>.62;
  float trunkDist = distance(aInstPosH.xyz, uCamPos);
  // Smoothly cull sub-pixel distant charred sticks (>160m) at ANY camera height so hillsides never pepper-alias.
  if (charred && (aHRatio>=0. || fract(aInstMeta.z*17.9)<.30 || trunkDist>160.0)) { gl_Position=vec4(2.,2.,2.,1.); return; }
  float seed=aInstMeta.z;
  float H=aInstPosH.w;
  float fracture=.093+.235*fract(seed*37.91);
  bool limb = aHRatio>=0.;
  float height = limb ? aHRatio : clamp(aPos.y,0.,1.);
  vec3 lp = aPos * aInstPosH.w;
  if(!limb && abs(aPos.y-.16)<.001) { lp.y=H*fracture; height=fracture; }
  if (charred) {
    float nearKeep = 1.0 - smoothstep(85.0, 155.0, trunkDist);
    lp.y *= (stands ? .10+.34*fract(aInstMeta.z*7.7) : .62) * nearKeep;
    lp.xz *= 1.5 * mix(0.35, 1.0, nearKeep);
  }
  float width = .77+.55*fract(aInstMeta.z*73.42);
  lp.xz *= width;
  lp.xz += height*height*aInstPosH.w*.089*(fract(aInstMeta.zz*vec2(23.4,74.9))-.5);
  float yaw = aInstMeta.x;
  float cy = cos(yaw), sy = sin(yaw);
  vec3 rp = vec3(lp.x * cy - lp.z * sy, lp.y, lp.x * sy + lp.z * cy);
  vec3 rn = vec3(aNorm.x * cy - aNorm.z * sy, aNorm.y, aNorm.x * sy + aNorm.z * cy);

  float dt=uTime-aInstMeta.y;
  float response=stands ? .12 : aInstMeta.w;
  float knot=fract(seed*13.8);
  float load=fract(seed*93.1);
  float lag=(1.-height)*.09+.041*knot;
  float release=smoothstep(.0,.13+.12*knot,dt-lag);
  vSnowStrip=release*(.39+.61*response);
  vec2 away=normalize(aInstPosH.xz-vec2(18.,-780.)+vec2(.0001));
  float spin=.79*(seed-.5);
  away=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*away;
  vec2 across=vec2(-away.y,away.x);
  float branchSeed=fract(239.*seed+81.3*height);
  float calm=sin(1.6*uTime+25.*seed)*.14*height*(1.-smoothstep(-.1,.1,dt));
  rp.x+=calm;
  float landed=0.;
  if (dt>0.) {
    // The crown bends first. Sheltered stems spring back, exposed
    // ones shear at a weak ring or topple with the roots.
    float split=smoothstep(.48,.91,response);
    float root=smoothstep(.74,.87,fract(23.17*seed));
    float delay=.018+.127*load+.22*(1.-response);
    float age=max(0.,dt-delay);
    float duration=.26+.26*knot+.006*H+.17*root;
    float u=clamp(age/duration,0.,1.);
    float contact=max(0.,age-duration);
    float snap=smoothstep(.01,.19,age)*split*(1.-root);
    float bend=(.18+.46*response)*height*height*smoothstep(0.,.136,dt);
    bend*=exp(-max(0.,dt-.13)*2.8)*cos(max(0.,dt-.13)*8.5);
    float roll=u*(.54+.46*u);
    float rot=((1.39+.24*fract(seed*16.))*roll-.081*abs(sin(14.*contact))*exp(-5.*contact))*split;
    float hinge=fracture*H*(1.-root);
    float follow=aHRatio== -1. ? root : 1.;
    // Carry the initial bend forward until the detached shaft overtakes it.
    float ang=rot*follow+mix(bend,max(bend,.25*height*height*release),split)*(1.-u);
    float c=cos(ang),s=sin(ang);
    float along=dot(rp.xz,away);
    float y=rp.y-hinge;
    float sweep=snap*H*(.087+.39*load)*smoothstep(0.,1.2,age);
    rp.xz+=away*(along*(c-1.)+y*s+sweep*follow);
    rp.y=hinge+y*c-along*s-hinge*smoothstep(.44,1.,u)*snap*follow;
    float na=dot(rn.xz,away);
    rn.xz+=away*(na*(c-1.)+rn.y*s);
    rn.y=rn.y*c-na*s;
    if(limb) {
      // Narrow sprays trail behind the shaft. The outer forks peel
      // into the wind and stop on the hillside ahead of the tree.
      float peel=smoothstep(.47,.95,branchSeed)*split*release;
      float shed=max(0.,dt-.063-.17*branchSeed);
      float drift=peel*(1.-exp(-shed*2.7));
      rp.xz+=H*(away*(.51*drift+.067*release*(1.-u))+
        across*(drift*(knot-.5)*.51+.032*release*sin(19.*dt+24.*branchSeed)*exp(-dt*3.)));
      rp.y+=H*drift*(.21+.15*branchSeed-.98*shed*shed);
    }
    landed=max(smoothstep(.31,1.49,ang),limb?release*.12:0.);
  }
  vec3 wp=aInstPosH.xyz+rp;
  if(landed>0.) {
    float soil=treeGround(wp.xz);
    wp.y+=landed*(soil-treeGround(aInstPosH.xz));
    wp.y=max(wp.y,soil+(limb ? .031+.19*branchSeed:.046));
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
  vec4 sa = texture(uSpruceAlbedo, vUv, -.83);
  if (vAO>=0.0 && sa.a < .225+.14*vSnowStrip) discard;
  float snowMask = smoothstep(.09,.47,texture(uSpruceNormSnow,vUv,-.65).a)*(1.-vSnowStrip*.95);

  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 N = normalize(vWorldNorm);
  if (!gl_FrontFacing) N = -N;

  vec3 needleCol = sa.rgb * vec3(.24,.24,.25);
  vec3 snowCol   = vec3(0.74, 0.82, 0.92);
  vec3 albedo    = mix(needleCol, snowCol, clamp(snowMask * (.081 + vAO * .60), 0.0, 0.83));

  if (vAO<0.0) albedo = mix(vec3(.092,.061,.042),vec3(.020,.018,.017),uBurnt);
  float occlusion = vAO<0.0 ? .62 : vAO;
  vec3 color = evalPBR(vWorldPos, N, V, albedo, 0.80, 0.0, occlusion, 0.19) * (0.35 + occlusion * 0.75);
  if(uBurnt>.5) color=mix(color,vec3(.009,.011,.014)*(.57+.43*abs(N.y)),.79);
  if(uHeat.y>.0 && uBurnt<.5 && vAO>=0.) {
    float hot=coalField(vWorldPos.xy*.45+vWorldPos.zz*.35);
    float crown=coalField(vWorldPos.xz*.052+vWorldPos.y*.013);
    float branch=smoothstep(.52,.91,.28*sa.g+.42*hot+.51*crown+.14*vAO);
    branch*=.29+.71*smoothstep(.28,.65,crown);
    float flare=smoothstep(.33,.77,crown+.3*(hot-.5)+.15*(sa.g-.5));
    float interrupted=smoothstep(.21,.79,hot+.27*(sa.g-.5)+.1*sin(7.*uTime+12.*crown));
    float glow=branch*(.18+.65*flare)*(.45+.55*interrupted)*(1.-vSnowStrip);
    color+=vec3(.57,.118,.016)*smoothstep(.24,.73,uHeat.x)*uHeat.y*glow*smoothstep(.39,.69,hot+.21*(crown-.5));
  }
  color = applyAtmosphere(color, vWorldPos, V);
  fragColor = vec4(color, 1.0);
}
`;
