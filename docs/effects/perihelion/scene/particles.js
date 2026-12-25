// Deterministic Multi-Mass GPU Particle System (100% scrubbable & 0.25x slow-mo safe!).
// Single instanced WebGL2 draw call with 14 particle classes:
//   13 = earth lifted by the rolling front
//   12 = Yard powder following cached flow trajectories
//   0 = Ambient winter snowfall (drifts calmly -> whips into horizontal blizzard streaks on impact!)
//   1 = Cabin chimney woodsmoke (Phase 1-3)
//   2 = Thermal pyrolysis roof/wall smoke (Operation Cue flash heating, Phase 2-3 before wave hits!)
//   3 = Asynchronous per-tree crown snow-blast clouds (erupts from each spruce at its exact hitT!)
//   4 = Multi-mass flying wood splinters, pine needles, bark & heavy debris (near/mid/far lens parallax!)
//   5 = Glinting shattered cabin window glass shards
//   6 = Power-line snap cyan-white electrical sparks
//   8 = Heat wisps on the trees, fence and moving carrier
//   9, 10, 11 = falling soot, snow clumps and short-lived branch sparks
//   7 = Aftermath glowing embers, ruined cabin smoke & damaged APC engine wisp

import { spray } from "./drift.js";
import { brushFires } from './wake.js';
import { getApcState, wireBreak, APC_WHEEL_LOCAL, branchPoint, treeContactTime } from "./scene.js";
import { tireContact } from "./tracks.js";
import { house, toWorld } from "../src/farm.js";
import { heatPulse, heatBounds, fencePost } from "./thermal.js";
import { compileProgram, THERMAL_VISIBILITY } from "./shaders.js";
import { terrainH, roadCenterX, waveArrivalTime, CABIN_POS, WORLD } from "./terrain.js";

function seededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const PARTICLE_VS = /* glsl */ `#version 300 es
precision highp float;

// Per-quad corner [-1..1]
layout(location = 0) in vec2 aCorner;
// Per-instance particle attributes (4x vec4 = 64 bytes per particle)
layout(location = 1) in vec4 aOriginT0;  // xyz = spawn world pos, w = trigger/birth time
layout(location = 2) in vec4 aVelLife;   // xyz = initial velocity, w = lifetime
layout(location = 3) in vec4 aProps;     // x = kind (0..7), y = baseSize, z = drag/mass, w = seed
layout(location = 4) in vec4 aColorSeed; // rgb = base tint, w = spinSpeed

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform vec3 uHull;
uniform vec4 uSurface;
uniform float uDebrisRadius;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTime;
uniform float uDrive;
${THERMAL_VISIBILITY}
uniform float uCamWaveT;
uniform highp sampler2D uPaths;
uniform vec3 uKeyColor;
uniform vec3 uAmbientSky;
uniform float uFireGlow;
uniform float uBurnt; // ash instead of snow

out vec2 vUv;
out vec4 vColor;
out float vKind;
out float vSeed;
out float vPowder;

void main() {
  int kind = int(aProps.x + 0.5);
  float t0 = aOriginT0.w;
  float life = aVelLife.w;
  float seed = aProps.w;
  float size = aProps.y;

  vec3 pos = aOriginT0.xyz;
  vec3 vel = aVelLife.xyz;
  float alpha = 0.0;
  vec3 col = aColorSeed.rgb;
  float stretch = 1.0;
  vec3 velDir = vec3(0.0, 1.0, 0.0);

  if (kind == 14) {
    float age=uDrive-t0;
    if(age>=0. && age<life) {
      float u=age/life;
      pos+=vel*age+vec3(0.,-4.91*age*age,0.);
      float ice=step(.5,aColorSeed.w);
      alpha=(1.-smoothstep(.36,1.,u))*mix(.061,.95,ice)*(1.-smoothstep(.02,.4,uHeat.x));
      size*=mix(1.+u*2.1,1.,ice);
      velDir=normalize(vel+vec3(0.,-9.82*age,0.));
      stretch=1.+ice*.72;
      col*=uAmbientSky*2.6+uKeyColor*.26;
    }
  } else if (kind == 13) {
    // Each clod starts at the same advancing edge as the displaced terrain.
    float age=uDebrisRadius-distance(pos.xz,uSurface.xz)+t0;
    float u=clamp(age/life,0.,1.);
    float lift=u*(1.-u);
    pos+=vec3(vel.x*u,vel.y*lift,vel.z*u);
    velDir=normalize(vec3(vel.x,vel.y*(1.-2.*u),vel.z));
    stretch=1.42+.59*seed;
    alpha=.96*smoothstep(0.,.11,u)*(1.-smoothstep(.56,.98,u));
    col+=vec3(1.,.51,.19)*(.32+.45*seed)*u*u;
  } else if (kind == 12) {
    int index = int(aOriginT0.x);
    float elapsed = uTime - texelFetch(uPaths,ivec2(index,0),0).w;
    float f = clamp(elapsed*${spray.hz}.,0.,${spray.steps-1}.);
    int j = min(int(f),${spray.steps-2});
    vec3 a = texelFetch(uPaths,ivec2(index,j),0).xyz;
    vec3 b = texelFetch(uPaths,ivec2(index,j+1),0).xyz;
    pos = mix(a,b,f-float(j));
    float u = f/${spray.steps-1}.;
    bool grain = (index%3)==0;
    velDir = normalize(b-a+vec3(0,.0001,0));
    stretch = grain ? 1.8 : 1.29+.58*length(b-a);
    size *= grain ? 1. : .45+1.65*sqrt(u);
    alpha = smoothstep(0.,.044,elapsed)*(1.-smoothstep(.19,1.,u))*
            (grain?.69:.106)*(.64+.62*seed);
    if(index%4>=2 && !grain){
      size*=.56;
      alpha*=.33;
      stretch=1.75+1.6*seed;
    }
    col *= uAmbientSky*2.15+uKeyColor*.14+vec3(.11,.075,.05);
  } else if (kind == 0) {
    // Ambient winter snow wrapping around foreground corridor -> whips horizontally at shockwave!
    float localHit = uCamWaveT + .015 + fract(seed * 7.13) * .17;
    float gust = smoothstep(localHit, localHit + 0.16, uTime) * exp(-max(0.0, uTime - localHit - 0.25) * 0.45);
    float tt = uTime + seed * 37.0;
    vec3 box = vec3(64.0, 28.0, 84.0);
    vec3 p = pos;
    p.x += sin(tt * 0.7 + seed * 19.0) * 1.4 + tt * 0.55 + gust * 24.0 * (0.4 + fract(seed * 3.1));
    p.y -= tt * (0.85 + fract(seed * 5.7) * 0.65);
    p.z += tt * 0.25 + gust * 62.0 * (0.5 + fract(seed * 2.3));
    // Wrap seamlessly around camera volume in every direction
    vec3 anchor = vec3(uCamPos.x, max(uCamPos.y + 4.0, 22.0), uCamPos.z);
    pos = anchor + mod(p - anchor + box * 0.5, box) - box * 0.5;
    alpha = (0.42 + 0.15 * gust) * (1.0 - 0.85 * smoothstep(30.0, 65.0, uCamPos.y)) * (1.0 - smoothstep(10.5, 13.5, uTime) * 0.55);
    alpha *= 1.-.94*smoothstep(.03,.24,uHeat.x);
    vec3 lit = uAmbientSky * 1.9 + uKeyColor * 0.35 + vec3(1.0, 0.55, 0.20) * uFireGlow * 0.35;
    col = vec3(0.86, 0.91, 0.98) * lit;
    stretch = 1.0 + gust * 4.5;
    velDir = normalize(vec3(0.35 * gust, -0.35, 0.95 * gust + 0.01));
    if (uBurnt > .5) {
      // Flakes of ash. The afterwind draws them back towards the stem.
      float age = uTime*1.65 + seed*61.;
      p = aOriginT0.xyz + vec3(.7*sin(age*.8+seed*40.)-.25*age,-(.16+.40*fract(seed*5.7))*age,-(.9+1.1*fract(seed*2.3))*age);
      p.xy += .28*vec2(sin(age*2.1+seed*90.),cos(age*1.7+seed*33.));
      pos = anchor + mod(p-anchor+box*.5,box)-box*.5;
      size *= .34+1.15*pow(fract(seed*13.7),4.);
      stretch = 1.;
      alpha = .72*step(.42,fract(seed*29.3));
      float face = .35+.65*abs(sin(age*(1.6+2.*fract(seed*9.))+seed*50.));
      col = mix(vec3(.045),vec3(.34,.325,.31),fract(seed*3.9))*(uAmbientSky*1.7+uKeyColor*.20)*face;
    }
  } else if (kind == 1) {
    // Wind-bent curling woodsmoke from cabin chimney (organic puffs, no rigid vertical tube)
    float age = mod(uTime + seed*life,life), u = age/life;
    float turn = smoothstep(7.86,8.3,uTime);
    float windBend = age*age*.18 + age*.62;
    float curlX = sin(age*2.1+seed*19.)*.72*u + cos(age*3.7+seed*41.)*.32*u*u;
    float curlZ = cos(age*1.8+seed*27.)*.55*u;
    pos += vec3(vel.x*age + windBend + curlX, vel.y*age*(.62 + .38*(1.-u*.55)) + age*.18, vel.z*age + curlZ + turn*18.);
    size *= mix(.55, 3.6, pow(u, .78)) * (.75 + .5*fract(seed*17.3));
    alpha = smoothstep(0.,.18,u)*(1.-smoothstep(.38,1.,u))*(1.-turn)*(uTime<0. ? .035 : .082)*(.55+.65*fract(seed*9.7));
    col *= uAmbientSky*1.6 + uKeyColor*.09 + vec3(1.,.55,.22)*uFireGlow*.45;
  } else if (kind == 2 || kind == 8) {
    // At local arrival freeze the birth clock and carry away the whole ribbon.
    float gust=max(0.,uTime-t0);
    if(uTime>3. && gust<1.32 && uSurface.w>0.) {
      float clock=min(t0,uTime), u=fract(seed+(clock-3.)/life);
      float born=clock-u*life;
      if(aProps.z>0.) pos+=uHull;
      float lit=.35+.65*flashVisibility(pos+vec3(0.,.45,-.5));
      vec3 pull=normalize(uSurface.xyz-pos);
      float fuel = fract(abs(aOriginT0.x*2.35+aOriginT0.z*1.17));
      float swirl=aOriginT0.x*3.+aOriginT0.z+u*5.-clock*2.7;
      float flutter=sin(swirl)+.18*sin(2.4*swirl+13.*seed);
      vec3 tangent=vec3((.2+.3*u)*flutter+.21*sin(pos.z),vel.y*(.93-.54*u),0.)+pull*vel.x*(.60+.84*u);
      pos+=u*tangent;
      pos-=pull*(gust*(vel.z+u*7.));
      pos.xy+=gust*vec2(.45*flutter,.56+u);
      velDir=normalize(tangent+vec3(.24*cos(swirl),.16,0.)-pull*smoothstep(0.,.18,gust)*6.);
      stretch=1.1+.44*u+1.4*gust;
      size*=(.37+u*1.87+.58*gust)*(.85+.3*fract(17.*seed));
      float phase=smoothstep(aColorSeed.w,aColorSeed.w+.42,born+.25);
      float tail=smoothstep(0.,.095,u)*(1.-smoothstep(.44,1.,u));
      alpha=lit*phase*tail*(1.-smoothstep(.14,1.3,gust))*(kind==2?.54:mix(.35,.68,fuel))*smoothstep(.015,.23,uHeat.x);
      float burn = smoothstep(.09,.54,fuel+.15*sin(clock*4.6+fuel*29.));
      float flame=burn*(1.-smoothstep(.045,.26,u))*smoothstep(.32,.71,uHeat.x)*(1.-smoothstep(.01,.19,gust));
      float ribbon=.65+.35*sin(2.9*swirl+11.*fuel);
      col=col*(.37+.39*u+.23*flutter)+mix(vec3(1.8,.15,.003),vec3(8.,1.98,.11),fuel)*flame*ribbon*smoothstep(.35,.8,fuel);
      alpha*=.85+.43*ribbon+.3*flame;
    }
  } else if (kind == 3) {
    // Asynchronous Per-Tree Crown Snow-Blast Plumes (white billowing powder blasted off pine boughs!)
    float age = uTime - t0;
    if (age >= 0.0 && age < life) {
      float u = age / life;
      float drag = aProps.z;
      float k = (1.0 - exp(-drag * age)) / max(drag, 0.05);
      pos += vel * k + vec3(0.0, -1.85 * age * age, 0.0);
      bool distant = aColorSeed.w == 0.0;
      size *= mix(0.48, distant ? 2.45 : 2.95, pow(u, 0.65));
      float envelope = smoothstep(0.0, 0.11, u) * (1.0 - smoothstep(0.25, 1.0, u));
      alpha = envelope * (distant ? 0.125 : 0.056) * (0.55 + 0.65 * seed);
      col = aColorSeed.rgb * (uAmbientSky * 1.6 + uKeyColor * (0.11 + 0.09 * seed));
      if (distant) {
        velDir = normalize(vel);
        stretch = 1.26 + 0.42 * u;
      } else {
        // Powder mixes with soot while it travels away from the crown.
        col *= mix(.74,.49,smoothstep(.04,.63,u));
      }
    }
  } else if (kind == 10) {
    // Dense snow from loaded boughs tumbles ahead of the diffuse spray.
    float age = uTime-t0;
    if (age>=0.0 && age<life) {
      float u = age/life;
      pos += vel*age + vec3(0,-4.905*age*age,0);
      float spin = sin(seed*12.7+age*10.0);
      size *= (0.88+0.12*spin)*(1.0-0.44*u);
      alpha = smoothstep(0.0,0.038,age)*(1.0-smoothstep(0.72,1.0,u));
      col *= uAmbientSky*(1.9+0.3*spin)+uKeyColor*0.26;
    }
  } else if (kind == 4 || kind == 5) {
    // Mass-differentiated tumbling debris: light drifting snow flakes, medium spinning wood splinters & glinting glass!
    // NO uniform flat confetti flood! Gravity, air drag, tumbling spin & directional shading vary sharply per piece!
    float age = uTime - t0;
    if (age >= 0.0 && age < life) {
      float u = age / life;
      float drag = aProps.z;
      float k = (1.0 - exp(-drag * age)) / max(drag, 0.05);
      // Heavier pieces (low drag) arc & drop sharply under gravity; light snow/twigs flutter chaotically!
      float grav = mix(11.8, 3.8, clamp(drag * 0.45, 0.0, 1.0));
      vec3 swirl = vec3(sin(age * 3.8 + seed * 31.0), cos(age * 3.2 + seed * 19.0) * 0.45, sin(age * 2.8 + seed * 7.0)) * (0.28 * drag * min(age, 1.6));
      pos += vel * k + swirl + vec3(0.0, -0.5 * grav * age * age, 0.0);
      float approxG = mix(23.0, 12.0, clamp(-pos.z / 120.0, 0.0, 1.0));
      bool landed = pos.y < approxG - 0.15;
      if (landed) pos.y = approxG - 0.15;
      alpha = smoothstep(0.0, 0.04, u) * (1.0 - smoothstep(0.68, 1.0, u));
      vec3 instVel = landed ? vec3(0.0, 0.01, 0.0) : (vel * exp(-drag * age) + vec3(0.0, -grav * age, 0.0));
      float spd = length(instVel);
      velDir = instVel / max(spd, 0.001);
      // Only high-speed splinters stretch subtly; tumbling pieces rotate naturally instead of flat ribbons!
      stretch = landed ? 1.0 : clamp(1.0 + spd * (kind == 5 ? 0.025 : 0.032), 1.0, 2.8);
      // Tumbling brightness modulation simulates real 3D flat board/shard faces turning toward/away from light!
      float tumbleLit = 0.42 + 0.58 * abs(sin(uTime * abs(aColorSeed.w) + seed * 40.0));
      vec3 lit = (uAmbientSky * 1.2 + uKeyColor * 0.36) * tumbleLit;
      if (kind == 5) {
        float glint = pow(0.5 + 0.5 * sin(uTime * 26.0 + seed * 62.0), 21.0);
        col = vec3(0.65, 0.80, 0.96) * lit + vec3(1.0, 0.88, 0.62) * glint * (2.3 + uFireGlow * 4.3);
        alpha *= 0.82;
      } else {
        col = aColorSeed.rgb * lit * mix(.60,1.,smoothstep(.52,.75,aColorSeed.b));
        alpha *= 0.88;
      }
    }
  } else if (kind == 6) {
    // Power-Line Electrical Snap Sparks (intense HDR cyan-white arcs!)
    float age = uTime - t0;
    if (age >= 0.0 && age < life) {
      float u = age / life;
      pos += vel * age + vec3(0.0, -4.9 * age * age, 0.0);
      vec3 instVel = vel + vec3(0.0, -9.8 * age, 0.0);
      velDir = normalize(instVel + vec3(0.001));
      stretch = clamp(1.5 + length(instVel) * 0.22, 1.5, 8.0);
      alpha = (1.0 - u) * (0.55 + 0.45 * sin(uTime * 75.0 + seed * 40.0));
      col = mix(vec3(0.45, 0.86, 1.0), vec3(1.0, 0.98, 0.92), 1.0 - u) * 14.0;
    }
  } else if (kind == 11) {
    float age = uTime-t0;
    if (age>0.0 && age<life) {
      float u = age/life;
      pos += vel*age + vec3(.34*sin(age*4.5+seed*19.0),-.76*age*age,.29*cos(3.2*age+seed*2.1));
      alpha = smoothstep(.0,.08,u)*(1.0-smoothstep(.26,1.0,u));
      col = vec3(7.7,1.87*(1.0-u)+.16,.024);
      velDir=normalize(vel);
      stretch=2.1-u;
    }
  } else if (kind == 9) {
    // Paper-light soot flutters down through the thinner, rising sparks.
    float age = uTime-t0;
    float u = clamp(age/life,0.0,1.0);
    pos += vel*age + vec3(0.66*sin(age*2.1+seed*31.0),0.34*cos(age*3.1+seed*21.0),0);
    alpha = smoothstep(0.0,0.11,u)*(1.0-smoothstep(0.81,1.0,u));
    alpha *= 0.56+0.39*abs(sin(age*5.7+seed*20.0));
    col = vec3(0.039,0.028,0.022);
  } else if (kind == 7) {
    // Aftermath Glowing Drifting Embers (7a: aColorSeed.r > 0.7) & Ruined Cabin / APC Smoldering Smoke (7b)!
    if (uTime >= t0) {
      float age = mod(uTime - t0 + seed * life, life);
      float u = age / life;
      float isEmber = step(0.7, aColorSeed.r);
      float env = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.65, 1.0, u)) * smoothstep(t0, t0 + 0.8, uTime);
      if (isEmber > 0.5) {
        pos += vel * age + vec3(sin(age * 2.4 + seed * 22.0) * 1.4, cos(age * 1.8 + seed * 15.0) * 0.6, sin(age * 1.5 + seed * 9.0) * 1.2);
        float flick = 0.65 + 0.35 * sin(uTime * 14.0 + seed * 51.0);
        col = vec3(1.0, 0.38 + 0.25 * fract(seed * 7.0), 0.06) * (8.0 * flick);
        alpha = env * 0.86 * (1.0 - 0.68*smoothstep(11.9,15.2,uTime));
      } else {
        float windShear = (1.0 - smoothstep(9.2, 12.2, uTime)) * 4.2;
        pos += vel * age + vec3(sin(age * 1.1 + seed * 11.0) * 0.9 * u + age * 0.8, 0.0, age * (0.55 + windShear));
        size *= mix(0.6, 3.8, u);
        vec3 lit = uAmbientSky * 1.3 + uKeyColor * 0.22 + vec3(1.0, 0.42, 0.10) * (uFireGlow * 0.45 + (1.0 - u) * 0.45);
        col = aColorSeed.rgb * lit;
        alpha = env * 0.42 * smoothstep(t0 + 0.9, t0 + 2.4, uTime);
      }
    }
  }

  // Prevent giant smeared particles right against the camera lens!
  float camDist = length(pos - uCamPos);
  if (uBurnt>.5 && kind==0) {alpha*=.52*smoothstep(6.,21.,camDist); size*=.64;}
  if(kind==14) {
    alpha*=smoothstep(.12,.62,camDist);
  } else if (kind == 3 || kind == 12) {
    // When the wall reaches the lens, the volume takes over from individual clumps.
    alpha *= smoothstep(3.0, 11.0, camDist) * mix(1.0, 0.56, smoothstep(29.0, 45.0, uCamPos.y));
    size = min(size, 0.18 * camDist);
  } else if (kind != 0) {
    alpha *= smoothstep(1.6, 4.2, camDist);
  }
  if (uSurface.w > .1) {
    if (kind == 0) alpha *= 1.-.86*uHeat.x;
    alpha *= smoothstep(-2.,6.,distance(pos,uSurface.xyz)-uSurface.w)
            *smoothstep(4.,15.,distance(uCamPos,uSurface.xyz)-uSurface.w);
  }
  // Long after the fire only a few sparks still leave the heaps.
  if (uBurnt > .5 && kind != 0) alpha = kind == 7 && aColorSeed.r > .7 && fract(seed*77.7) < .105 &&
      distance(aOriginT0.xz,vec2(-13.8,-37.5)) < 6. ?
      alpha*(1.-smoothstep(.36,1.24,pos.y-aOriginT0.y)) : 0.;
  if (uBurnt>.5 && kind==7) {
    size*=.33;
    alpha*=1.-smoothstep(.12,.58,pos.y-aOriginT0.y);
    col=min(col,vec3(.48,.088,.013));
  }
  if (alpha < 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vColor = vec4(0.0);
    return;
  }

  // Build billboard axes: velocity-stretched streaks for fast sparks/splinters/blizzard, rotated soft quads for puffs!
  vec3 rightA, upA;
  if (stretch > 1.25) {
    vec3 toCam = normalize(uCamPos - pos);
    vec3 side = normalize(cross(velDir, toCam) + vec3(1e-4));
    rightA = side * size;
    upA = velDir * (size * stretch);
  } else {
    float rot = aColorSeed.w * uTime + seed * 6.283;
    float cr = cos(rot), sr = sin(rot);
    rightA = (uCamRight * cr + uCamUp * sr) * size;
    upA    = (-uCamRight * sr + uCamUp * cr) * size;
  }

  vec3 wp = pos + rightA * aCorner.x + upA * aCorner.y;
  vUv = aCorner * 0.5 + 0.5;
  vColor = vec4(col, alpha);
  vKind = aProps.x;
  vSeed = seed;
  vPowder = kind == 3 && aColorSeed.w != 0.0 ? 1. : 0.;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

const PARTICLE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vColor;
in float vKind;
uniform highp sampler2D uSceneZ;
uniform highp sampler3D uTurbulence;
uniform vec2 uClip;
uniform float uBurnt;
in float vSeed;
in float vPowder;
uniform float uTime;

out vec4 fragColor;
uniform float uLevel;

void main() {
  if (vColor.a < 0.004) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  int kind = int(vKind + 0.5);

  float shape = 0.0;
  if(vPowder>.5) {
    // Broad eddies advect through the plume without cutting holes in it.
    vec3 n=textureLod(uTurbulence,vec3(p*.034,vSeed+uTime*.039),0.).rgb;
    p+=.16*(n.rg-.5)+vec2(.34*p.y*(vSeed-.5),0.);
  } else if(kind==1 || kind==2 || kind==8 || kind==12 || kind==3) {
    vec3 n=textureLod(uTurbulence,vec3(p*(kind==1 ? .068 : .091),vSeed+(kind==1 ? uTime*.022 : 0.)),0.).rgb;
    p+=(kind==1 ? .42 : .48)*(n.rg-.5)+vec2(.31*p.y*(vSeed-.5),0.);
  }
  if (kind == 4) {
    // Crisp jagged wood splinter / plank shard / pine twig (elongated sharp silhouette, ZERO cloverleaves!)
    float taper = mix(0.28, 0.46, fract(vSeed * 9.3)) * (1.0 - 0.55 * abs(p.y));
    float dx = 1.0 - smoothstep(taper * 0.7, taper + 0.08, abs(p.x));
    float dy = 1.0 - smoothstep(0.76, 0.96, abs(p.y));
    shape = dx * dy;
  } else if (kind == 10 || kind == 13) {
    float edge = length(p*vec2(1.0,1.33))+0.12*sin(7.4*p.x+vSeed*17.0)*cos(6.7*p.y);
    shape = 1.0-smoothstep(0.55,0.86,edge);
  } else if (kind == 9) {
    shape = 1.0-smoothstep(0.46,0.85,abs(p.x)*1.6+abs(p.y));
  } else if (kind == 5) {
    // Sharp angular shattered glass triangle shard!
    float tri = max(abs(p.x) * 1.45 + p.y * 0.65, -p.y * 1.1);
    shape = 1.0 - smoothstep(0.58, 0.76, tri);
  } else if (kind == 6 || kind == 11 || (kind == 7 && vColor.r > 2.0)) {
    // Glowing spark / molten ember core
    shape = exp(-r2 * 5.2);
  } else if (kind == 0 && uBurnt > .5) {
    shape = 1.-smoothstep(.40,.85,abs(p.x)*(1.1+.9*fract(vSeed*7.))+abs(p.y)+.25*sin(p.x*6.+vSeed*40.));
  } else if (kind == 0) {
    // Soft crisp snow crystal / streak
    shape = exp(-r2 * 3.8);
  } else {
    // An eccentric profile with a soft edge. Avoid trigonometry on overlapping quads.
    vec2 q = p + (vSeed - 0.5) * vec2(p.y*p.y, -p.x*p.x) * 0.45;
    if(kind==2 || kind==8) q.x+=p.y*(.28*sin(p.y*4.+vSeed*17.));
    float falloff = max(0.0, 1.0 - dot(q, q));
    shape = falloff * falloff * falloff;
    if (vPowder>.5) {
      float haze=textureLod(uTurbulence, vec3(p*vec2(.043,.061), vSeed+uTime*.053),0.).r;
      shape *= (.26+.53*smoothstep(.12,.85,haze))*(1.-smoothstep(.38,1.,r2));
    } else if (kind==1 || kind==2 || kind==8 || kind==3 || kind==12) {
      vec3 uvw = vec3(p*vec2(kind==1 ? .058 : .07, kind==1 ? .095 : .12), vSeed + (kind==1 ? uTime*.025 : 0.));
      float curl = textureLod(uTurbulence, uvw, 0.).r;
      float detail = textureLod(uTurbulence, uvw.yxz*2.7+curl*.04, 0.).r;
      shape *= .018+1.29*smoothstep(kind==1 ? .30 : .38, .78, .65*curl+.35*detail);
      shape *= 1.-smoothstep(.48,1.,r2);
    }
  }

  // The colour-only target permits sampling the opaque depth even at
  // intersections. Fade powder and smoke, but keep glass and wood solid.
  float z = texelFetch(uSceneZ, ivec2(gl_FragCoord.xy), 0).r;
  if (gl_FragCoord.z > z) discard;
  if (kind == 1 || kind == 2 || kind == 3 || kind == 12 || kind == 8 || (kind == 7 && vColor.r <= 2.0)) {
    float depth = 1.0 / mix(uClip.x, uClip.y, z);
    float gap = depth - 1.0 / gl_FragCoord.w;
    shape *= smoothstep(0.0, (kind == 8 || kind == 2) ? 0.18 : kind == 3 ? 0.62 : 0.94, gap);
  }
  float a = vColor.a * shape * (1.0 - smoothstep(0.81,1.0,max(abs(p.x),abs(p.y))));
  if (a < 0.003) discard;

  // Premultiplied alpha so emissive sparks/embers add cleanly while smoke/debris occlude softly!
  float isAdditive = (kind == 6 || kind == 11 || (kind == 7 && vColor.r > 2.0)) ? 1.0 : 0.0;
  // Noise can push opacity over one in the HDR target. Negative
  // transmittance would invert the hot background through the smoke.
  if (isAdditive<.5) a=min(a,.98);
  fragColor = uLevel*vec4(vColor.rgb * a, isAdditive > 0.5 ? 0.0 : a);
}
`;

export class ParticleSystem {
  constructor(gl, heroTrees, poles, manifest, forest, marks) {
    this.gl = gl;
    this.prog = compileProgram(gl, PARTICLE_VS, PARTICLE_FS, "particles");
    const rng = seededRng(314159);
    const list = []; // 16 floats per particle

    const push = (ox, oy, oz, t0, vx, vy, vz, life, kind, size, drag, seed, r, g, b, spin) => {
      list.push(ox, oy, oz, t0, vx, vy, vz, life, kind, size, drag, seed, r, g, b, spin);
    };

    const soil = seededRng(716);
    for(let i=0;i<1650;i++) {
      const x=soil()*46-22, z=-46-155*soil(), size=soil()**3;
      const duration=17+24*soil();
      push(x,terrainH(x,z),z,1+soil()*8,(soil()-.5)*8,5+soil()*19,
           duration*(.72+.6*soil()),duration,13,.043+.216*size,0,soil(),.038,.021,.014,0);
    }
    const vapor = seededRng(2802);
    // One plume per source, with stratified phases along its centreline.
    const plume = ([x,y,z], size, reach, kind=8, moving=false) => {
      const n = kind===2 ? 19 : 14;
      const arrival = moving ? 7.95 : waveArrivalTime(x,z,y);
      const start = 2.85+vapor()*.60, life=1.52+vapor()*.97;
      const drift=reach*(.26+vapor()*.37), rise=reach*(.61+vapor()*.47);
      const wind=10+vapor()*6;
      const soot=.070+.19*vapor();
      for (let j=0;j<n;j++) {
        push(x,y,z,arrival,drift,rise,wind,life,kind,size,+moving,(j+.23*vapor())/n,
          soot,soot*.84,soot*.76,start);
      }
    };
    for(let i=0;i<8;i++) {
      const [x,y,z]=fencePost(i);
      const offset=i===7 ? 0 : (vapor()-.5)*3.;
      plume([x,y+(i%3===0 ? 1.21 : .96),z+offset],.21+.19*vapor(),1.92+1.58*vapor());
    }
    // Uneven ignition along the rails between the uprights.
    for(let i=0;i<7;i++) {
      const [x,y,z]=fencePost(i);
      for(const h of [.46,.91]) plume([x,y+h,z-.5-2.9*vapor()],.20+.17*vapor(),1.7+vapor());
    }
    for(let i=0;i<24;i++) {
      const z=house.roof[1]*(2*vapor()-1);
      const y=house.ridge-(house.ridge-house.eave)*Math.abs(z)/house.roof[1];
      plume(toWorld(i<12 ? house.roof[0] : house.roof[0]*(2*vapor()-1),y+.08,z),.38,3.8,2);
    }
    for (const tree of heroTrees) {
      if (tree.z < -76 || tree.z > -13) continue;
      for(let j=0;j<19;j++) {
        const h=.09+.82*vapor(), az=j*2.4, r=tree.height*(1-h)*(.075+.078*vapor());
        plume([tree.x+Math.sin(az)*r,tree.y+tree.height*h,tree.z+Math.cos(az)*r-.24],.42+.4*vapor(),3.4+1.6*vapor());
      }
    }
    for(const side of [-1,1]) {
      for (const z of [-2.38,-1.05,1.05,2.38]) plume([side*1.5,.9,z],.29,1.87,8,true);
      plume([side*1.1,1.68,-2.45],.36,2.8,8,true);
    }
    for (let i=0;i<1280;i++) {
      const x = vapor()*33-26, z = -60+vapor()*42;
      const life = 4+vapor()*3;
      const height = 3+vapor()*8;
      push(x,terrainH(x,z)+height,z,9.3+vapor()*11.85,0.48+vapor()*1.57,-height/life,0.26+vapor(),
        life,9,0.026+vapor()*0.052,0,vapor(),1,1,1,vapor()*6);
    }

    // Each pocket sheds small clusters at different moments. Give the
    // nearest broken spruce a final shower when the branch gives way.
    const sparks = seededRng(8759);
    for(const {x,y,z,time} of brushFires) {
      for(let j=0;j<5;j++) {
        const at = time+.71+j*2.53+sparks()*.81;
        for(let i=0;i<15;i++) {
          const u = sparks();
          push(x+sparks()-.5,y+.2,z+sparks()-.5,at+u*.36,
            .18+sparks()*1.46,1.1+sparks()*2.9,sparks()-.41,
            .6+sparks()*1.64,11,.012+.036*sparks(),.3,sparks(),1,.3,.04,0);
        }
      }
    }

    // 1) 4,800 Ambient Winter Snowflakes (drifting calmly in Phase 1 -> horizontal blizzard in Phase 4!)
    for (let i = 0; i < 4800; i++) {
      const ox = (rng() - 0.5) * 56.0;
      const oy = 18.0 + rng() * 28.0;
      const oz = 14.0 - rng() * 95.0;
      push(ox, oy, oz, 0.0, 0, -1, 0, 10.0, 0, 0.024 + rng() * 0.036, 0.5, rng(), 0.86, 0.90, 0.96, (rng() - 0.5) * 1.5);
    }

    // 2) 280 Cabin Chimney Woodsmoke Puffs (Phase 1-3)
    const chim = manifest.physics.cabinChimneyTop || [-15.32, 28.05, -38.88];
    for (let i = 0; i < 280; i++) {
      push(
        chim[0] + (rng() - 0.5) * 0.35, chim[1] + rng() * 0.2, chim[2] + (rng() - 0.5) * 0.35,
        0.0, (rng() - 0.5) * 0.3, 1.4 + rng() * 0.9, (rng() - 0.5) * 0.3,
        4.2 + rng() * 2.5, 1, 0.42 + rng() * 0.32, 0.2, rng(), 0.56, 0.62, 0.72, (rng() - 0.5) * 0.6
      );
    }

    // Anchor the powder to the actual crowns and their individual moment of flex.
    // The volume supplies the sheet between groves. These streaks mark trees losing snow.
    const powder = seededRng(811);
    for (let i = 0; i < forest.length; i += 8) {
      const x = forest[i], z = forest[i + 2], height = forest[i + 3];
      const dx = x - WORLD.BLAST_X, dz = z - WORLD.BLAST_Z;
      const r = Math.max(1, Math.hypot(dx, dz));
      for (let k = 0; k < 2; k++) {
        const speed = 16 + powder() * 18;
        push(x, forest[i + 1] + height * (0.45 + powder() * 0.46), z,
          forest[i + 5] + powder() * 0.14,
          speed * dx / r, 2 + powder() * 7, speed * dz / r,
          1.1 + powder() * 1.4, 3, 1.5 + powder() * 1.6, 1.32, powder(),
          0.7, 0.83, 0.98, 0);
      }
    }

    // 4a2) Cabin Roof Snow-Blast Powder Burst (replaces solid white roof slabs with realistic exploding snow mist!)
    const cabRoofY = terrainH(CABIN_POS.x, CABIN_POS.z) + 5.0;
    for (let i = 0; i < 144; i++) {
      const ox = CABIN_POS.x + (rng() - 0.5) * 9.5;
      const oz = CABIN_POS.z + (rng() - 0.5) * 7.0;
      const oy = cabRoofY + (rng() - 0.3) * 1.2;
      const t0 = waveArrivalTime(ox, oz, oy) + .038 + rng() * .18;
      push(
        ox, oy, oz, t0,
        4.0 + rng() * 12.0, 2.5 + rng() * 8.0, 16.0 + rng() * 24.0,
        1.1 + rng() * 1.4, 3, 0.65 + rng() * 1.14, 1.3 + rng() * 0.7, rng(),
        0.84, 0.89, 0.96, (rng() - 0.5) * 1.6
      );
    }

    // 4b) Local bursts from nearby trees
    for (const tr of heroTrees) {
      for (let i = 0; i < 78; i++) {
        const hFrac = 0.22 + rng() * 0.74;
        const rad = (1.0 - hFrac * 0.82) * tr.height * 0.20 * Math.sqrt(rng());
        const ang = rng() * Math.PI * 2.0;
        const ox = tr.x + Math.cos(ang) * rad;
        const oy = tr.y + hFrac * tr.height;
        const oz = tr.z + Math.sin(ang) * rad;
        const t0 = tr.hitT + (1.-hFrac)*.125 + rng()*.115;
        const spd = (14 + rng()*22)*tr.exposure;
        const vx = (tr.fallDirX*.27+(tr.x-WORLD.BLAST_X)*.004) * spd + (rng() - 0.5) * 10.0;
        const vy = 3.0 + rng() * 8.0;
        const vz = (.74+.26*tr.fallDirZ)*spd + rng()*6;
        push(ox, oy, oz, t0, vx, vy, vz, 1.5 + rng() * 1.7, 3, 0.48 + rng() * 0.78, 1.35 + rng() * 0.8, rng(), 0.82, 0.87, 0.94, (rng() - 0.5) * 1.4);
      }
    }

    // A second, low burst where the falling crown actually meets the slope.
    // Use an independent random stream to keep the debris choreography stable.
    const impact = seededRng(1905);
    for (const tree of heroTrees) {
      if (tree.survive) continue;
      const fracture = tree.hitT + tree.snapDelay;
      // Follow each loaded whorl into the arc and inherit its velocity.
      // Release clusters in waves from lower forks through the leader.
      const shed = seededRng(8071+tree.idx);
      const groups = tree.roadFall ? 53 : 12;
      for (let j=0;j<groups;j++) {
        const f = .16+.82*shed(), h = tree.breakH+(1-tree.breakH)*f;
        const angle = 2.4*j+tree.phase, len = (.04+.165*(1-h))*(.48+.52*shed());
        const tip = [len*Math.cos(angle),h-.37*len,len*Math.sin(angle)];
        const at = fracture+tree.fallDuration*(.14+.38*f+.38*shed());
        const p = branchPoint(tree,h,tip,at);
        const prev = branchPoint(tree,h,tip,at-.025);
        const v = p.map((a,i)=>Math.max(-12,Math.min(12,(a-prev[i])*40)));
        push(...p,at,v[0]*.64,v[1]*.42+.4,v[2]*.64,.52+shed()*.49,
          3,.49+shed()*.75,1.65,shed(),.91,.95,1,1);
        for (let k=0;k<6;k++) {
          const vy = v[1]+(shed()-.4)*3;
          const above = Math.max(.1,p[1]-terrainH(p[0],p[2]));
          const life = (vy+Math.sqrt(vy*vy+19.62*above))/9.81;
          push(...p,at+.05*shed(),v[0]+4*(shed()-.5),vy,v[2]+3*(shed()-.5),life,
            10,.032+.12*shed(),0,shed(),.93,.96,1,4+10*shed());
        }
      }
      const chips = seededRng(705 + tree.idx);
      for (let i=0;i<27;i++) {
        const side = (chips()-0.5)*9, speed = 0.5+chips()*7;
        push(tree.x,tree.y+tree.breakH*tree.height,tree.z,fracture+chips()*0.08,
          tree.fallDirX*speed+tree.fallDirZ*side, 0.2+chips()*4.4,
          tree.fallDirZ*speed-tree.fallDirX*side, 0.78+chips()*0.8,
          4, 0.028+chips()*0.119,0.56,chips(),0.84,0.49,0.22,8+chips()*12);
      }
      for (let k=0; k<48; k++) {
        const reach = tree.height * (1-tree.breakH) * (0.25 + 0.73*impact());
        const x = tree.x + tree.fallDirX*reach + (impact()-0.5)*1.8;
        const z = tree.z + tree.fallDirZ*reach + (impact()-0.5)*1.8;
        const lateral = (impact()-0.5)*11;
        push(x, terrainH(x,z)+0.28, z, treeContactTime(tree,reach/(tree.height*(1-tree.breakH))) + 0.09*impact(),
          lateral*tree.fallDirZ + tree.fallDirX*2, 1.4+impact()*3.5,
          -lateral*tree.fallDirX + tree.fallDirZ*2, 0.65+0.65*impact(),
          3, 0.66+impact()*0.71, 1.48, impact(), 0.86,0.93,1.0,1.0);
      }
    }

    // The contact solver timestamps each dent. Small pieces kick up snow
    // at those same points, including the free halves of the broken rails.
    const flurry = seededRng(9991);
    for (const {x,z,t,force,board} of marks) {
      if (force>.52 || force<.22 || z< -61 || z>1) continue;
      const y = terrainH(x,z)+.07;
      if(board) for(let j=0;j<7;j++) {
        push(x,y,z,t,(flurry()-.5)*8,1.7+flurry()*2.1,flurry()*3-1,
          .46+.37*flurry(),4,.026+flurry()*.065,.54,flurry(),.72,.38,.16,9+12*flurry());
      }
      for (let j=0;j<4;j++) {
        push(x,y,z,t,(flurry()-.5)*4,1.3+flurry()*2,flurry()*2,
          .38+.39*flurry(),3,force*(.31+flurry()*.75),1.78,flurry(),.8,.89,1,.65);
      }
    }

    // Continuous wheel-local mist and ballistic clumps from the rear of each patch.
    const frost=seededRng(1729);
    for(let i=0;i<485;i++) {
      const t=i/60, apc=getApcState(t);
      if(t>=apc.hitT) break;
      for(let k=0;k<8;k++) {
        const [x,z]=tireContact(apc.hullMat,APC_WHEEL_LOCAL[k]);
        const side=k%2?1:-1, px=x+side*(.14+.14*frost()), pz=z+.12+.14*frost();
        const ice=frost()<.81, speed=.7+1.6*frost();
        push(px,terrainH(px,pz)+.045,pz,t,side*(.24+frost()*.91),speed,.65+frost()*1.7,
          speed*.20,14,ice?.008+.026*frost():.10+.113*frost(),0,frost(),.75,.85,.98,ice?1:0);
      }
    }

    // Hard grains ejected by the outer tread blocks drop back under gravity.
    for(let i=0;i<955;i++){
      const t=i/120, carrier=getApcState(t);
      if(t>=carrier.hitT)break;
      for(let j=0;j<3;j++){
        const side=frost()<.5?1:-1;
        const [x,z]=tireContact(carrier.hullMat,APC_WHEEL_LOCAL[Math.floor(frost()*4)*2+(side>0?1:0)]);
        const speed=.72+frost()**2*1.94;
        push(x+.21*side,terrainH(x,z)+.023,z+.18,t,side*(.21+1.49*frost()),speed,
          .71+1.42*frost(),speed*.197,14,.008+.021*frost(),0,frost(),.84,.92,1,1);
      }
    }
    // 5) 2,400 Mass-Differentiated Debris (trimmed from 9,600 so cabin roof peel & BTR skid read crystal-clear in 0.25x!)
    for (let i = 0; i < 2400; i++) {
      let ox, oy, oz;
      if (i < 900) {
        // Cabin, barn & fence wood splinters (keep sightline open so real 3D Bullet roof planks & rafters star!)
        ox = CABIN_POS.x + (rng() - 0.5) * 13.0;
        oz = CABIN_POS.z + (rng() - 0.5) * 20.0;
        oy = terrainH(ox, oz) + 1.0 + rng() * 4.8;
      } else if (i < 1900) {
        // Pine twigs, bark chips & snow clumps ripped off flanking hero spruces!
        const tr = heroTrees[i % heroTrees.length];
        ox = tr.x + (rng() - 0.5) * 4.2;
        oz = tr.z + (rng() - 0.5) * 4.2;
        oy = tr.y + 2.0 + rng() * tr.height * 0.75;
      } else {
        // Modest near-camera snow clumps & bark flecks sweeping past periphery after wave arrives at lens!
        oz = -3.0 - rng() * 18.0;
        const side = rng() < 0.5 ? -1 : 1;
        ox = roadCenterX(oz) + side * (2.6 + rng() * 11.0);
        oy = terrainH(ox, oz) + 0.4 + rng() * 5.5;
      }
      const t0 = waveArrivalTime(ox, oz) + 0.06 + rng() * 0.34;
      // 3 sharply differentiated mass tiers:
      //  - light fluttering snow/needles (high drag 2.0..2.8, tiny)
      //  - medium dark spinning bark/splinters (drag 0.75..1.1, fast spin)
      //  - heavy falling wood chunks (low drag 0.20..0.38, drops rapidly!)
      const tier = rng();
      const drag = tier < 0.45 ? (1.95 + rng() * 0.95) : (tier < 0.82 ? (0.72 + rng() * 0.42) : (0.18 + rng() * 0.20));
      const spd  = tier < 0.45 ? (24.0 + rng() * 24.0) : (tier < 0.82 ? (18.0 + rng() * 18.0) : (10.0 + rng() * 10.0));
      const size = tier < 0.45 ? (0.022 + rng() * 0.035) : (tier < 0.82 ? (0.048 + rng() * 0.065) : (0.085 + rng() * 0.095));
      const vx = (rng() - 0.42) * 14.0;
      const vy = 1.8 + rng() * (tier < 0.45 ? 9.5 : 5.5);
      const vz = spd;
      const cPick = rng();
      let cr = 0.34, cg = 0.24, cb = 0.16;
      if (cPick < 0.28) { cr = 0.081; cg = 0.054; cb = 0.034; }
      else if (cPick < 0.52) { cr = 0.56; cg = 0.42; cb = 0.28; }
      else if (cPick < 0.78) { cr = 0.16; cg = 0.12; cb = 0.10; }
      else { cr = 0.78; cg = 0.83; cb = 0.90; }
      push(ox, oy, oz, t0, vx, vy, vz, 1.6 + rng() * 2.4, 4, size, drag, rng(), cr, cg, cb, (rng() - 0.5) * 12.0);
    }

    // Thin chips shed by the first breaking rails, ahead of the heavy timbers.
    const chips=seededRng(90713);
    for(let i=0;i<345;i++){
      const side=chips()<.66?-1:1;
      const z=-36.-chips()*24., x=roadCenterX(z)+side*(5.14+chips()*3.2);
      const y=terrainH(x,z)+.43+chips()*3.6;
      const size=.032+.094*chips(), light=.045+.14*chips();
      push(x,y,z,waveArrivalTime(x,z,y)+.041+.26*chips(),-side*(1.+chips()*8.),1.8+chips()*8.5,
           14.+chips()*18.,1.4+chips()*1.7,4,size,.64+chips()*.69,chips(),
           light,light*.65,light*.42,(chips()-.5)*17.);
    }
    // 6) Glinting Shattered Cabin Window Glass Shards (break on local arrival)
    const cabY = terrainH(CABIN_POS.x, CABIN_POS.z);
    for (let i = 0; i < 296; i++) {
      const wx = (-2.82 + (i % 3) * 2.82) + (rng() - 0.5) * 1.1;
      const oz = CABIN_POS.z + 3.28*Math.cos(CABIN_POS.yaw) - wx*Math.sin(CABIN_POS.yaw) + (rng() - 0.5)*0.16;
      const ox = CABIN_POS.x + wx*Math.cos(CABIN_POS.yaw) + 3.28*Math.sin(CABIN_POS.yaw);
      const oy = cabY + 1.85 + rng() * 1.1;
      const t0 = waveArrivalTime(ox, oz, oy) + rng() * .052;
      push(
        ox, oy, oz, t0,
        (rng() - 0.5) * 14.0, 1.5 + rng() * 6.5, 22.0 + rng() * 24.0,
        1.5 + rng() * 1.6, 5, 0.014 + rng() * 0.037, 0.72 + rng() * 0.5, rng(),
        0.78, 0.90, 1.0, (rng() - 0.5) * 14.0
      );
    }

    // 7) 900 Power-Line Snap Cyan-White Electrical Sparks!
    for (let s = 0; s < Math.min(4, poles.length - 1); s++) {
      const pA = poles[s], pB = poles[s + 1];
      const mx = 0.5 * (pA.x + pB.x), my = 0.5 * (pA.y + pB.y) + 8.1, mz = 0.5 * (pA.z + pB.z);

      for (let i = 0; i < 225; i++) {
        const atPole = rng() < 0.45;
        const ox = atPole ? pA.x + (rng() - 0.5) * 1.5 : mx + (rng() - 0.5) * 3.0;
        const oy = atPole ? pA.y + 8.9 : my + (rng() - 0.5) * 1.2;
        const oz = atPole ? pA.z + (rng() - 0.5) * 0.5 : mz + (rng() - 0.5) * 2.0;
        const t0 = wireBreak(pA,pB,s,i%3) + rng() * 0.29;
        push(
          ox, oy, oz, t0,
          (rng() - 0.5) * 14.0, (rng() - 0.25) * 10.0, 6.0 + rng() * 14.0,
          0.35 + rng() * 0.55, 6, 0.022 + rng() * 0.03, 0.2, rng(),
          0.6, 0.9, 1.0, 0.0
        );
      }
    }

    // 8) Aftermath Delicate Drifting Embers + Dark Curling Ruined Cabin Smoke + Damaged APC Engine Wisp!
    const embPos = manifest.physics.cabinEmberCenter || [CABIN_POS.x, cabY + 1.5, CABIN_POS.z];
    // 8a) 680 delicate drifting embers kept low near ruined cabin & road (NEVER confetti over mushroom!)
    for (let i = 0; i < 680; i++) {
      const nearCabin = i < 420;
      const oz = nearCabin ? (CABIN_POS.z + (rng() - 0.5) * 26.0) : (-4.0 - rng() * 52.0);
      const ox = nearCabin ? (CABIN_POS.x + (rng() - 0.5) * 20.0) : (roadCenterX(oz) + (rng() - 0.5) * 28.0);
      const oy = terrainH(ox, oz) + 0.4 + rng() * (nearCabin ? 5.5 : 4.2);
      push(
        ox, oy, oz, 9.5 + rng() * 1.6,
        (rng() - 0.42) * 2.4, 0.65 + rng() * 1.4, 1.2 + rng() * 2.2,
        2.8 + rng() * 2.6, 7, 0.022 + rng() * 0.032, 0.1, rng(),
        1.0, 0.36, 0.05, 0.0
      );
    }
    // 8b) 320 crisp dark charcoal smoldering smoke wisps rising from ruined roofless cabin!
    for (let i = 0; i < 320; i++) {
      push(
        embPos[0] + (rng() - 0.5) * 3.8, embPos[1] + rng() * 0.8, embPos[2] + (rng() - 0.5) * 3.0,
        9.4, (rng() - 0.5) * 0.55, 2.4 + rng() * 2.2, 0.3 + rng() * 0.7,
        3.2 + rng() * 2.4, 7, 0.34 + rng() * 0.42, 0.2, rng(),
        0.055, 0.058, 0.068, (rng() - 0.5) * 0.9
      );
    }
    // 8c) 220 pale dark engine smoke wisps curling off damaged skewed BTR-80 APC!
    const apcEndZ = -39.5 + 4.40;
    const apcEndX = roadCenterX(-39.5) + 1.15 + 3.15;
    const apcEndY = terrainH(apcEndX, apcEndZ) + 2.05;
    for (let i = 0; i < 220; i++) {
      push(
        apcEndX + (rng() - 0.5) * 0.9, apcEndY, apcEndZ + (rng() - 0.5) * 1.0,
        9.8, (rng() - 0.5) * 0.35, 1.5 + rng() * 1.2, 0.2 + rng() * 0.5,
        2.6 + rng() * 1.8, 7, 0.28 + rng() * 0.34, 0.2, rng(),
        0.16, 0.17, 0.20, (rng() - 0.5) * 0.8
      );
    }

    const grains=seededRng(1648);
    for(let i=0;i<spray.count;i++) {
      const size=i%3===0 ? .012+.028*grains() : .28+.52*grains();
      push(i,0,0,0,0,0,0,1,12,size,0,grains(),.82,.85,.89,0);
    }
    this.count = list.length / 16;
    const instData = new Float32Array(list);
    const quadVerts = new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.qbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.qbo);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.ibo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ARRAY_BUFFER, instData, gl.STATIC_DRAW);
    const stride = 16 * 4;
    for (let loc = 1; loc <= 4; loc++) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, stride, (loc - 1) * 16);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);

    this.vramBytes = instData.byteLength + quadVerts.byteLength;
  }

  render(cam, ws, camWaveT, depthTex, horizon, paths, turbulence, hull) {
    const gl = this.gl;
    // Extract camera right & up directly from column-major view matrix rows 0 & 1!
    const v = cam.view;
    const camRight = [v[0], v[4], v[8]];
    const camUp    = [v[1], v[5], v[9]];

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.prog, "uViewProj"), false, cam.viewProj);
    gl.uniform3fv(gl.getUniformLocation(this.prog, "uCamPos"), cam.pos);
    gl.uniform3fv(gl.getUniformLocation(this.prog, "uCamRight"), camRight);
    gl.uniform3fv(gl.getUniformLocation(this.prog, "uCamUp"), camUp);
    gl.uniform1f(gl.getUniformLocation(this.prog, "uTime"), ws.t);
    gl.uniform1f(gl.getUniformLocation(this.prog, "uDrive"), ws.drive ?? -1);
    gl.uniform1f(gl.getUniformLocation(this.prog, "uCamWaveT"), camWaveT);
    gl.uniform3fv(gl.getUniformLocation(this.prog, "uKeyColor"), ws.keyColor);
    gl.uniform3fv(gl.getUniformLocation(this.prog, "uAmbientSky"), ws.ambientSky);
    gl.uniform1f(gl.getUniformLocation(this.prog, "uFireGlow"), ws.fireballGlow);
    gl.uniform1f(gl.getUniformLocation(this.prog, "uBurnt"), ws.burnt ?? 0);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,paths);
    gl.uniform1i(gl.getUniformLocation(this.prog,"uPaths"),2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D,turbulence);
    gl.uniform1i(gl.getUniformLocation(this.prog,"uTurbulence"),3);
    gl.uniform1f(gl.getUniformLocation(this.prog,"uDebrisRadius"),ws.debris ?? 0);
    gl.uniform4fv(gl.getUniformLocation(this.prog,"uSurface"),ws.fireSurface ?? [0,0,0,0]);
    gl.uniform3fv(gl.getUniformLocation(this.prog,"uHull"),hull);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,horizon);
    gl.uniform1i(gl.getUniformLocation(this.prog,"uHorizon"),1);
    gl.uniform2fv(gl.getUniformLocation(this.prog,"uHeat"),ws.heat ?? heatPulse(ws.t));
    gl.uniform4fv(gl.getUniformLocation(this.prog,"uHeatBounds"),heatBounds);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,depthTex);
    gl.uniform1i(gl.getUniformLocation(this.prog,"uSceneZ"),0);
    gl.uniform1f(gl.getUniformLocation(this.prog,"uLevel"),this.level ?? 1);
    gl.uniform2f(gl.getUniformLocation(this.prog,"uClip"),1/cam.near,1/cam.far);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);

    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.count);
    gl.bindVertexArray(null);

    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }
}
