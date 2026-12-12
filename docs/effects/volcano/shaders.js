import { SOLID_WAVE, WATER_WAVE } from "./impact-wave.js?v=2";
import { BUBBLE_GLSL } from "./bubbles.js";
import { FORGE_LIGHT } from "./forge-light.js?v=12";
import { CAMERA_RAY, GUST_ORIGIN, IMPACT_AIR } from "./air.js?v=17";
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
  vec3 c4 = vec3(2.88, 0.61, 0.05);
  vec3 c5 = vec3(4.41, 1.54, 0.241);
  vec3 col = mix(c0, c1, smoothstep(0.05, 0.30, t));
  col = mix(col, c2, smoothstep(0.28, 0.58, t));
  col = mix(col, c3, smoothstep(0.56, 0.88, t));
  col = mix(col, c4, smoothstep(0.86, 1.18, t));
  col = mix(col, c5, smoothstep(1.16, 1.44, t));
  return col;
}
// Matches mesh.js ridgeRadiusAtAngle exactly
float ridgeRadiusAtAngle(float ang) {
  float axial=cos(ang+.22);
  return (6.4+1.65*axial+.57*sin(3.*ang+.6))/sqrt(1.-.68*axial*axial)+.36*cos(5.*ang-.8);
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
  if(stage>=4) fogDist*=0.30;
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
const CREST_LIGHT = `
uniform sampler2D uThermal;
uniform float uHasThermal;
uniform float uForgeLevel;
${FORGE_LIGHT}
vec3 forgeLight(vec3 p,vec3 n,vec3 eye,float metal){
  vec3 c=vec3(0);
  for(int i=0;i<8;i++){
    vec4 src=forgeSource(i);
    float flux=irradiance(i,p+n*.018,src);
    if(flux<=0.)continue;
    vec3 d=src.xyz-p;
    float d2=max(dot(d,d),.002);
    vec3 L=d*inversesqrt(d2), H=normalize(L+normalize(eye-p));
    float diffuse=max(dot(n,L),0.);
    float gloss=pow(max(0.,dot(n,H)),mix(12.,44.,metal));
    c+=vec3(1.,.226,.034)*flux*(.23*diffuse+gloss*(.28+metal*.74));
  }
  // Two broad banks of reflected firelight. Sample the resident heat
  // field at three points on each bank and test its line of sight.
  if(uHasThermal>.5 && dot(p.xz,p.xz)<16. && p.y>5.){
    for(int k=0;k<2;k++){
      vec2 bank=k==0?vec2(13.,12.):vec2(-9.,-13.);
      vec2 tangent=normalize(vec2(-bank.y,bank.x))*3.5;
      vec4 pool=.5*textureLod(uThermal,worldToSimUv(bank),0.);
      pool+=.25*(textureLod(uThermal,worldToSimUv(bank+tangent),0.)+
                   textureLod(uThermal,worldToSimUv(bank-tangent),0.));
      vec3 source=vec3(bank.x,5.75+.41*pool.r,bank.y);
      vec3 L=normalize(source-p),V=normalize(eye-p);
      float diffuse=max(0.,dot(n,L));
      float sheen=pow(max(0.,dot(n,normalize(V+L))),12.);
      float visible=sourceVisibility(p+.041*n,source);
      float power=(.085+.26*pool.b+.21*pool.a+.07*max(0.,pool.r))*visible;
      power*=1.-.52*smoothstep(.55,1.,metal);
      c+=vec3(1.,.345,.088)*power*(diffuse*.23+metal*sheen*.51);
    }
  }
  float angle=atan(p.z,p.x);
  vec2 shore=normalize(p.xz+vec2(.0001))*max(length(p.xz),ridgeRadiusAtAngle(angle)+1.);
  vec4 pool=uHasThermal>.5?texture(uThermal,worldToSimUv(shore)):vec4(0);
  float glow=pool.b*.8+pool.a*.45;
  if(glow>.012)glow*=sourceVisibility(p+.025*n,vec3(shore.x,uForgeLevel+pool.r+.15,shore.y));
  return c+vec3(.11,.026,.004)*glow*(.25+max(0.,dot(n,normalize(vec3(p.x,-2.,p.z)+.001))));

}
`;

// The analytic rotation carries the steady current. Store only its residual so a
// half-float texel can retain small displacements even far from the origin.
const MATERIAL_FRAME = `
vec2 plateFrame(vec2 p,float time){
  float angle=time*.018/(1.+length(p)*.035);
  return mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*p;
}
`;

const RAFT_GLSL = `
vec2 raftSection(vec2 plate){
  vec2 p=plate*.205;
  p+=.57*vec2(vnoise(p*1.56+2.7),vnoise(p*1.92+11.))+
     .11*vec2(vnoise(p*6.4-3.),vnoise(p*7.2+8.));
  vec2 cell=floor(p),f=fract(p);
  float first=10.,second=10.,id=0.;
  for(int z=-1;z<=1;z++)for(int x=-1;x<=1;x++){
    vec2 k=vec2(x,z),seed=hash22(cell+k);
    vec2 delta=k+.15+seed*.70-f;
    float d=dot(delta,delta);
    if(d<first){second=first;first=d;id=seed.x;}else second=min(second,d);
  }
  return vec2(sqrt(second)-sqrt(first),id);
}`;
export const SIM_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
layout(location=0) out vec4 outColor;
layout(location=1) out vec4 outCrust;
uniform sampler2D uPrev, uShore, uPrevCrust;
uniform float uMaterialTime;
${MATERIAL_FRAME}
uniform float uLevel;
uniform float uTime;
uniform vec4 uStrike;   // xy = world xz, z = strength, w = radius
uniform float uDirected;
${WATER_WAVE}

${GLSL_NOISE}

layout(location=2) out vec2 outFlux;
uniform sampler2D uFlux;
float depthAt(vec2 uv) {
  vec2 p=(uv-.5)*LAKE_DOMAIN;
  return dot(p,p)>58.*58. ? 0. : clamp(uLevel+12.-40.*texture(uShore,uv).r,0.,10.);
}
// Dry texels of the existing crust attachment retain frozen glass, liquid
// thickness and negative enthalpy. Wet texels retain their raft coordinates.
uniform vec4 uStamps[12];
uniform int uStampCount;
uniform vec4 uStampBounds;
vec3 coating(vec2 uv) {
  vec4 q=texture(uPrevCrust,uv);
  return q.a<-.5 ? vec3(q.rg,-q.b) : vec3(0);
}
vec4 advanceFilm(vec2 w) {
  if(dot(w,w)>58.*58.)return vec4(0);
  const float dt=1./60.;
  vec3 material=coating(vUv);
  float newLoad=0.,coldLoad=0.,energy=0.;
  if(uStampCount>0 && all(greaterThanEqual(w,uStampBounds.xy)) && all(lessThanEqual(w,uStampBounds.zw))){
    for(int i=0;i<12;i++){
      if(i>=uStampCount)break;
      vec4 hit=uStamps[i];vec2 d=(w-hit.xy)/hit.z;
      float mass=(floor(-hit.w)-1.)/2048., temperature=2.*fract(-hit.w);
      float mobile=smoothstep(.22,.62,temperature);
      float deposited=mass*exp(-2.*dot(d,d));
      newLoad+=mobile*deposited;
      energy+=mobile*deposited*temperature;
      coldLoad+=(1.-mobile)*deposited;
    }
  }
  float bed=texture(uShore,vUv).r*40.-12.;
  vec3 transport=vec3(0);
  for(int k=0;k<4;k++){
    vec2 d=k==0?vec2(1,0):k==1?vec2(-1,0):k==2?vec2(0,1):vec2(0,-1);
    vec2 uv=vUv+d/384.;
    vec3 other=coating(uv);
    float otherBed=texture(uShore,uv).r*40.-12.;
    float slope=clamp((otherBed-bed)*2.1,-1.,1.);
    transport.yz+=dt*1.1*(max(0.,slope)*other.yz-max(0.,-slope)*material.yz);
    if(otherBed<uLevel){
      float over=uLevel+texture(uPrev,uv).r-bed;
      float wash=max(over-.10,0.)*.17*dt;
      newLoad+=wash;energy+=1.09*wash;
    }
  }
  material=max(vec3(0),material+transport);
  material.y+=newLoad;
  material.z+=energy;
  float heat=material.z/max(.0001,material.y);
  float cool=dt*(.085+.15/(.32+sqrt(material.y)));
  heat=max(0.,heat-cool);
  float freeze=material.y*(1.-smoothstep(.20,.73,heat))*min(1.,dt*2.);
  material.r=min(3.,material.r+freeze+coldLoad);
  material.y=min(3.,material.y-freeze);
  material.z=material.y*heat;
  return material.r+material.y>.0005?vec4(material.rg,-material.z,-1.):vec4(0);
}
void main() {
  const float dt=1./60., dx=LAKE_DOMAIN/384.;
  const vec2 e=vec2(1./384.,0.);
  float depth=depthAt(vUv);
  if(depth<=0.){outFlux=vec2(0);outColor=vec4(0);outCrust=advanceFilm((vUv-.5)*LAKE_DOMAIN);return;}
  vec2 w=(vUv-.5)*LAKE_DOMAIN;
  vec4 c=texture(uPrev,vUv);
  vec4 h=vec4(texture(uPrev,vUv+e).r,texture(uPrev,vUv+e.yx).r,
              texture(uPrev,vUv-e).r,texture(uPrev,vUv-e.yx).r);
  vec4 depths=min(vec4(depth),vec4(depthAt(vUv+e),depthAt(vUv+e.yx),depthAt(vUv-e),depthAt(vUv-e.yx)));
  vec4 oldFlux=vec4(texture(uFlux,vUv).rg,texture(uFlux,vUv-e).r,texture(uFlux,vUv-e.yx).g);
  // A shared face has one flux. Use symmetric drag and harmonic boundary conditions
  // on both sides so the outgoing volume enters the neighbouring cell.
  vec4 heatN=vec4(texture(uPrev,vUv+e).b,texture(uPrev,vUv+e.yx).b,texture(uPrev,vUv-e).b,texture(uPrev,vUv-e.yx).b);
  // Shared pressure and viscosity on the four faces. A hot column
  // displaces its neighbours. A cold skin slows fast shear at the interface.
  vec4 fluid=smoothstep(vec4(.01),vec4(.83),.5*(heatN+c.b));
  vec4 drag=exp(-dt*(mix(vec4(.70),vec4(.19),fluid)+.18*abs(heatN-c.b)));
  vec4 headDiff=c.r-h+.132*(c.b-heatN);
  vec4 flux=(oldFlux*drag+(12.*dt/dx)*depths*headDiff*vec4(1.,1.,-1.,-1.))*step(.001,depths);
  outFlux=flux.xy;
  float change=-(flux.x+flux.y-flux.z-flux.w)*dt/dx;
  // A compensated source/sink changes height locally without lifting the whole basin.
  vec2 vent=w-vec2(14.,16.);
  vec2 seam=vec2(vent.x+.42*vent.y,vent.y-.32*vent.x);
  float rr=seam.x*seam.x*.43+seam.y*seam.y*2.7;
  rr+=.37*sin(vent.x*1.3)*seam.y;
  float ventRate=(.38+.24*sin(uTime*1.14))*(exp(-rr/4.5)-.20*exp(-rr/22.5));
  vec2 other=w-vec2(-20.,-11.);
  ventRate+=(.26+.20*cos(uTime*.78))*(exp(-dot(other,other)/6.)-.25*exp(-dot(other,other)/24.));
  // A submerged oblique fissure feeds a ribbon of convection behind the
  // shelf. Its broader return flow balances the displaced volume.
  vec2 rift=w-vec2(-6.,-15.);
  float bend=rift.y-.32*rift.x-1.6*sin(.21*rift.x);
  float rift2=.066*rift.x*rift.x+1.65*bend*bend;
  float supply=.84+.26*sin(.68*uTime)+.18*cos(.39*uTime+.7);
  ventRate+=supply*(exp(-rift2/2.5)-.20*exp(-rift2/12.5));
  vec2 delta=w-uStrike.xy;
  vec2 radial=uStrike.xy/max(1.,length(uStrike.xy));
  float along=dot(delta,radial),across=dot(delta,vec2(-radial.y,radial.x));
  float skew=along+.32*across+.038*across*across;
  float dist2=abs(uDirected)>.5?skew*skew+.32*across*across:dot(delta,delta);
  float impulse=uStrike.z*exp(-dist2/max(.4,uStrike.w*uStrike.w));
  if(abs(uDirected)>.5){
    outFlux-=uDirected*radial*impulse*2.4*step(.001,depths.xy);
    float tail=skew-sign(uDirected)*uStrike.w*1.75;
    impulse-=.37*uStrike.z*exp(-(tail*tail+.38*across*across)/max(.4,uStrike.w*uStrike.w));
  }
  // The moving bed pushes only the wet apron of the connected promontory.
  // Its signed displacement sums to zero over a strike. Beyond that apron
  // the existing face flux solver transports the disturbance on its own.
  if(dot(w,w)<27.*27. && ((uImpactWave.y>0. && uImpactWave.x<2.) || (uImpactWave.w>0. && uImpactWave.z<2.))){
    float offshore,coupling;vec2 bankNormal;
    float arrival=sourceToWater(w,uLevel,offshore,coupling,bankNormal);
    if(offshore>=0. && offshore<3.3){
      float gain=coupling*pow(1.-offshore/3.3,.8);
      float head=waterFront(arrival);
      impulse+=1.18*gain*min(1.,depth/.88)*(head-waterFront(arrival+dt));
      outFlux+=bankNormal*(dt*42.*gain*head)*min(vec2(1.),depths.xy);
    }
  }
  float surface=c.r+change+ventRate*dt+impulse;
  vec2 drift=(flux.xy+flux.zw)*.5/max(depth,.30);
  // Sub-grid convection shears the rafts near the upwelling and curls behind it.
  vec2 current=vec2(-w.y,w.x)*(.018/(1.+length(w)*.035))+
     (.48*vent+.37*vec2(-vent.y,vent.x))*exp(-rr/38.)*(.72+.28*sin(.77*uTime));
  current+=supply*exp(-rift2/12.5)*vec2(.65-.17*bend,.36*bend);
  // Curl of two stream functions. Irregular return currents carry rafts
  // sideways through the vents without introducing another height source.
  vec2 a=w*vec2(.19,.27)+uTime*vec2(.27,-.21);
  vec2 b=w*vec2(.61,.42)+uTime*vec2(-.34,.39);
  current+=vec2(.54*sin(a.x)*cos(a.y),-.38*cos(a.x)*sin(a.y))+
           vec2(.15*cos(b.x)*cos(b.y),.218*sin(b.x)*sin(b.y));
  current*=.61+.62*smoothstep(.03,.94,c.b);
  vec2 bedGrad=vec2(depths.x-depths.z,depths.y-depths.w);
  vec2 alongBank=vec2(-bedGrad.y,bedGrad.x);
  float shear=clamp(dot(drift,bedGrad),-2.,2.);
  drift+=current+.27*alongBank*shear*sin(dot(w,vec2(.63,.39)));
  drift-=bedGrad*min(0.,dot(drift,bedGrad))/max(.05,dot(bedGrad,bedGrad));
  vec2 back=vUv-drift*dt/LAKE_DOMAIN;
  if(depthAt(back)<=0.)back=vUv;
  vec4 memory=texture(uPrevCrust,back);
  if(memory.a<0.)memory=vec4(0);
  vec2 oldWorld=(back-.5)*LAKE_DOMAIN;
  vec2 residual=memory.rg+plateFrame(oldWorld,uMaterialTime-dt)-plateFrame(w,uMaterialTime);
  float heat=texture(uPrev,back).b*exp(-dt*.48)+dt*max(0.,ventRate)*2.+abs(impulse)*.55;
  float conduction=dot(heatN-c.b,step(.001,depths));
  heat+=dt*(.24*conduction+.055*max(0.,sin(a.x)*cos(a.y))+.09*max(0.,ventRate));
  float strain=clamp(abs(change)*4.+length(flux.xy-flux.zw)*.16+abs(impulse)*.65,0.,1.);
  float fracture=max(memory.b*exp(-dt*(.39+.34*min(1.,heat))),smoothstep(.046,.48,strain));
  float compression=mix(memory.a,clamp(change*13.+.20*max(0.,-dot(drift,bedGrad)),0.,1.),.13);
  // Compression exposes melt on the lifting face. Crust closes over the
  // back of the swell while the remaining discharge continues offshore.
  float rise=smoothstep(-.006,.025,change+impulse);
  float crest=max(c.a*exp(-dt*3.4),smoothstep(.10,.82,surface)*smoothstep(.12,1.1,length(drift))*(.19+.81*rise)+.22*fracture);
  // Fragments remelt in the upwelling. Relax accumulated stretching
  // here, before the next generation of crust freezes in place.
  residual*=exp(-dt*(.032+.13*fracture+.32*smoothstep(.38,1.25,heat)));
  outCrust=vec4(clamp(residual,vec2(-12.),vec2(12.)),fracture,compression);
  outColor=vec4(clamp(surface,-4.,4.),change,clamp(heat,0.,1.4),clamp(crest,0.,1.3));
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
${WATER_WAVE}

out vec3 vWorldPos;
out vec3 vWaveN;
out float vWaveH;
out float vWaveCrest;
out float vSimHeat;
out float vRad;

${GLSL_NOISE}

${CREST_LIGHT}
uniform sampler2D uCrust;
uniform float uMaterialTime;
${MATERIAL_FRAME}
${RAFT_GLSL}
${BUBBLE_GLSL}
float gasCap(vec2 p){
  vec2 cell=floor(.17*p),seed=bubbleSeed(ivec2(cell));
  if(seed.x<=.62)return 0.;
  float rate=.18+seed.y*.14,phase=fract(uTime*rate+seed.x*7.);
  float r=length(p-(cell+.25+seed*.5)/.17),age=(phase-rupture)/rate;
  float dome=smoothstep(.18,.69,phase)*(1.-smoothstep(-.046,.065,age));
  float radius=.54+.52*seed.y;
  float cap=.56*radius*dome*sqrt(max(0.,1.-r*r/(radius*radius)));
  if(age<0.)return cap;
  float wake=r-.18-1.25*age;
  return cap+(.22*exp(-wake*wake*12.)-.36*exp(-r*r*3.))*exp(-age*3.9);
}
float surfaceHeight(vec2 p,vec4 s,int stage,float amp){
  float r=length(p);
  float swell=sin(p.x*.15+uTime*.85)*cos(p.y*.13-uTime*.65)*.15+(vnoise(p*.11+uTime*.22)-.5)*.26;
  float h=s.r*amp+swell*(.35+.65*clamp(amp,0.,1.));
  if(stage>=5 && uSimOn>.5){
    float front=smoothstep(.21,.91,s.a);
    float detail=vnoise(p*.83+vec2(.22,-.18)*uTime);
    h=s.r+(s.a*.14+front*(.07+.24*detail))*smoothstep(-.12,.4,s.r)
      +swell*.38+.075*(detail-.5)+gasCap(p);
  } else {
    for(int i=0;i<4;i++){
      float age=uTime-uPulse[i].z;
      if(uPulse[i].w<=0. || age<0. || age>5.) continue;
      float d=length(p-uPulse[i].xy)-age*9.5;
      h+=exp(-d*d*.35-age*.65)*uPulse[i].w*.55;
    }
  }
  return h*(1.-smoothstep(52.,64.,r));
}
void main() {
  vec2 xz=aGrid.xy;
  vRad=length(xz);
  vec4 flatClip=uViewProj*vec4(xz.x,uLevel,xz.y,1.);
  float sx=(flatClip.x/max(abs(flatClip.w),.001))*.5+.5;
  int vStage=sx<uSplitX?uStageLeft:uStageRight;
  float amp=(uSimOn>.5 && vStage>=5)?2.0:(vStage>=3?.24:0.);
  vec4 simVal=texture(uSim,worldToSimUv(xz));
  float h=0.;vec3 wn=vec3(0,1,0);
  if(amp>.01){
    float eps=.31;
    vec2 dx=xz+vec2(eps,0), dz=xz+vec2(0,eps);
    h=surfaceHeight(xz,simVal,vStage,amp);
    float hx=surfaceHeight(dx,texture(uSim,worldToSimUv(dx)),vStage,amp);
    float hz=surfaceHeight(dz,texture(uSim,worldToSimUv(dz)),vStage,amp);
    wn=normalize(vec3(h-hx,eps,h-hz));
    if(vStage>=5 && uSimOn>.5){
      vec4 crust=texture(uCrust,worldToSimUv(xz));
      if(crust.a<0.)crust=vec4(0);
      vec2 plate=plateFrame(xz,uMaterialTime)+crust.rg;
      vec2 raft=raftSection(plate);
      float body=smoothstep(.018,.19,raft.x)*(1.-.73*min(1.,simVal.b));
      h+=body*(.05+.16*raft.y)+(.40*crust.a-.09*crust.b)*exp(-raft.x*6.);
      float load=smoothstep(.15,.83,simVal.a)*smoothstep(.10,.59,simVal.r);
      if(load>0.){
        float fold=vnoise(plate*.86+.43*raft.y);
        float tooth=smoothstep(.38,.72,fold+.24*(1.-body));
        h+=load*(.38*tooth-.18*body);
        // Horizontal overturn is capped below one grid cell.
        xz+=wn.xz*load*(.15+.17*tooth);
      }
    }
  }

  float fallbackCrest=0.;
  if(vStage>=5 && uSimOn<.5 && (uImpactWave.y>0. || uImpactWave.w>0.)){
    float offshore,coupling;vec2 bankNormal;
    float arrival=sourceToWater(xz,uLevel,offshore,coupling,bankNormal);
    if(offshore>=0.){
      float decay=1.44*coupling*exp(-offshore*.065);
      fallbackCrest=waterFront(arrival)*decay;
      h+=fallbackCrest-.32*waterFront(arrival+.39)*decay;
      vec2 outward=normalize(mix(bankNormal,normalize(xz-waveOrigin.xz),smoothstep(0.,8.,offshore)));
      float slope=(waterFront(arrival+.025)-waterFront(arrival-.025))*decay/.37;
      wn=normalize(wn-vec3(outward.x,0.,outward.y)*slope);
    }
  }
  float outer=smoothstep(52.,65.,vRad);
  float swell=.13*sin(.29*xz.x+.22*xz.y-uTime*.62)+.08*cos(.48*xz.y+uTime);
  h=mix(h,swell,outer*step(4.5,float(vStage)));
  wn=normalize(mix(wn,vec3(0.,1.,0.),outer));
  simVal*=1.-outer;
  vec3 wp = vec3(xz.x, uLevel + h, xz.y);
  vWorldPos = wp;
  vWaveN = wn;
  vWaveH = vStage>=5 && uSimOn>.5 ? simVal.r : h;
  vWaveCrest = uSimOn<.5 ? fallbackCrest : (vStage >= 5 ? simVal.a : 0.);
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
uniform vec4 uFall[2];
uniform vec4 uGeyser[10];
uniform vec4 uCym;

uniform sampler2D uCrust,uSurfaceFlux;
uniform float uMaterialTime;
${MATERIAL_FRAME}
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

${BUBBLE_GLSL}
${RAFT_GLSL}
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
    vec2 bh = bubbleSeed(ivec2(bc));
    if (bh.x > 0.62) {
      vec2 bp = (bc + 0.25 + bh * 0.5) / 0.17;
      float cycle = fract(uTime * (0.18 + bh.y * 0.14) + bh.x * 7.0);
      float d = length(xz - bp);
      float age=(cycle-rupture)/(.18+bh.y*.14);
      float dome=exp(-d*d*2.)*smoothstep(.10,.64,cycle)*(1.-smoothstep(rupture-.035,rupture,cycle));
      if(age>=0.)dome+=exp(-pow(abs(d-.11-age*1.25)/.105,2.))*exp(-age*3.1);
      burb = dome * 0.26 * (0.6 + 0.4 * ropy);
      temp += burb;
    }
  }

  // Stage 5+: Textured churning 3D shockwave crests (blazing ridges + dark crimson troughs, NEVER uniform whiteout!)
  float crestOpen = 0.0;
  float waveChurn = 0.30 + 0.70 * (ropy * 0.6 + conv2 * 0.4);
  if (stage >= 5) {
    float waveSlope = clamp(1.0 - vWaveN.y, 0.0, 1.0) * 3.2;
    float wHeat = clamp(vSimHeat * 0.34 + max(vWaveH, 0.0) * 0.22 + waveSlope * 0.28, 0.0, 0.58) * waveChurn;
    crestOpen = smoothstep(0.24, 0.92, vWaveCrest * 0.82 + max(vWaveH, 0.0) * 0.28 + waveSlope * 0.32) * waveChurn;
    temp += wHeat + crestOpen * 0.42;
  }

  // Stage 6+: Hot upwelling craters beneath active lava falls & geysers
  if (stage >= 6) {
    for (int i = 0; i < 2; i++) {
      if (uFall[i].z < .02) continue;
      float d = length(xz - uFall[i].xy);
      temp += exp(-d * d * 0.075) * uFall[i].z * 0.55;
    }
    for (int i = 0; i < 10; i++) {
      float age = uTime - uGeyser[i].z;
      if (uGeyser[i].w <= 0.0 || age < 0.0 || age > 3.6) continue;
      float d = length(xz - uGeyser[i].xy);
      float env = smoothstep(0.0, 0.18, age) * (1.0 - smoothstep(1.0, 3.6, age));
      temp += exp(-d * d * 0.04) * env * uGeyser[i].w * 0.72;
    }
  }

  // The standing modes stay on the anvil. Lake cracks heat at the travelling crest.
  if (stage >= 7) {
    temp += erupt * (0.28 + 0.32 * conv2);
    temp *= (1.0 - 0.85 * cool);
  }

  if (uHeatView > 0.5) {
    vec3 dbg = mix(vec3(0.04, 0.07, 0.25), vec3(0.95, 0.22, 0.05), clamp(temp * 0.85, 0.0, 1.0));
    dbg = mix(dbg, vec3(1.0, 0.96, 0.65), smoothstep(0.85, 1.35, temp));
    vec2 current=stage>=5 && uSimOn>.5?texture(uSurfaceFlux,worldToSimUv(xz)).rg:flow;
    float st=smoothstep(.70,.98,sin(dot(xz,normalize(current+1.e-4))*1.6-uTime*3.5)*.5+.5)*smoothstep(.01,.20,length(current));
    dbg += vec3(0.15, 0.8, 1.0) * st * 0.35;
    outColor = vec4(dbg, 1.0);
    return;
  }

  // ---- Organic folded dark pahoehoe crust vs. molten braided fissures ----
  // Material coordinates rotate continuously with the local current. Plates retain
  // identity across a surge; transported heat opens the seams along the crest.
  vec4 history=vec4(0.);
  if(stage>=5 && uSimOn>.5)history=texture(uCrust,worldToSimUv(xz));
  if(history.a<0.)history=vec4(0);
  vec2 plate=plateFrame(xz,uSimOn>.5?uMaterialTime:uTime)+history.rg;
  vec2 vor=stage>=5?warpedVoronoi(plate*.31+vec2(.055*vWaveH,0.)):flowVoronoi(xz*.16,flow*.9,.06);
  float fineCrack=ridgeFbm(stage>=5?plate*.48:xz*.48-flow*.22);
  if(stage>=5 && uSimOn>.5){
    float ridge=history.a*(1.-smoothstep(.04,.26,vor.y));
    ropy=mix(ropy,ridgeFbm(plate*.31+fineCrack*.18),.80);
    temp+=.26*vSimHeat+.11*history.b-.16*ridge;
  }
  float crackWidth=mix(.02,.17,clamp((temp-.28)*.95,0.,1.));
  crackWidth*=1.+1.8*history.b-.30*history.a;
  float mainFissure=1.-smoothstep(0.,max(.004,crackWidth),vor.y);
  float braidedVein = smoothstep(0.72 - clamp(temp * 0.22, 0.0, 0.30), 0.94, fineCrack);

  // Even on raging shockwave crests, dark shredded basalt crust rides the wave for intense turbulent texture!
  float crustShred = smoothstep(0.22, 0.86, ropy * 0.55 + fineCrack * 0.45);
  float moltenMask = clamp(max(mainFissure * 0.92, braidedVein * 0.72) + crestOpen * (0.24 + 0.72 * crustShred) + smoothstep(0.98, 1.48, temp) * 0.30, 0.0, 1.0);
  if(stage>=5){
    float intact=smoothstep(.04,.31,vor.y)*(1.-smoothstep(.19,.84,vSimHeat));
    moltenMask*=1.-intact*.74;
    moltenMask=max(moltenMask,mainFissure*(.53+.35*waveChurn));
  }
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
  vec3 meltCol = magmaBlackbody(meltTemp*(stage>=5?.88:1.));

  vec3 col = mix(crustCol, meltCol, moltenMask);
  if(stage>=5){
    float clinker=fbm(plate*1.14+vec2(.13*vWaveH,0.));
    float rind=smoothstep(.25,.62,clinker+.18*vor.y-.16*vSimHeat-.18*history.b+.13*history.a);
    col=mix(col,crustCol*.74+.017*vec3(1.,.24,.08),rind*(.53+.28*ropy));
  }

  if(stage>=5 && uSimOn>.5){
    vec2 raft=raftSection(plate);
    float brittle=vnoise(plate*.67+vec2(fineCrack,ropy)*.46);
    float openWidth=(.020+.060*history.b+.052*min(1.,vSimHeat))*(.48+brittle);
    float edge=raft.x+.022*(fineCrack-.5)+.011*(brittle-.5);
    float exposed=smoothstep(.34,.79,brittle+.23*vSimHeat+.22*history.b);
    float fresh=(1.-smoothstep(.002,openWidth,edge))*(.08+.68*exposed);
    float veins=(1.-smoothstep(.01,.14,vor.y))*(.16+.38*history.b)*exposed;
    fresh=max(fresh,veins);
    vec3 coal=crustCol*(.38+.48*raft.y)+vec3(.016,.006,.003)*fineCrack;
    float crustDetail=ridgeFbm(plate*1.27+fineCrack*.44);
    coal*=.63+.59*crustDetail;
    col=mix(col,coal,.47*smoothstep(.03,.16,raft.x)*(1.-crestOpen*.65));
    col=mix(col,magmaBlackbody(.48+.42*min(1.,vSimHeat)+.25*brittle),fresh);
    // Exposed melt runs between large rafting fields. The broken front
    // advects with the crust; fresh hot liquid widens the gaps after a surge.
    vec2 axis=vec2(plate.x+.38*plate.y,plate.y-.38*plate.x);
    float fold=vnoise(axis*vec2(.074,.21)+vec2(.56*fineCrack,-.64*ropy));
    float seam=abs(fold-.51+.11*(ropy-.5));
    float corridor=1.-smoothstep(.028,.115,seam);
    float holes=smoothstep(.35,.68,brittle+.20*vSimHeat+.13*history.b);
    float broken=.18+.54*smoothstep(.35,.68,crustDetail)+.28*(1.-smoothstep(.015,.16,raft.x));
    float melt=corridor*holes*broken*(1.-.86*cool);
    col=mix(col,magmaBlackbody(.68+.38*ropy+.33*min(1.,vSimHeat)),melt*.72);
    // A friable skin over flowing melt, with an independent, shorter
    // length scale for chipped edges. Filter subpixel chips in wide shots.
    vec2 fragments=plate*vec2(2.9,4.7)+vec2(ropy,brittle)*.89;
    float resolve=1.-smoothstep(.42,1.7,length(fwidth(fragments)));
    float grain=mix(.5,vnoise(fragments),resolve);
    float bed= .48*brittle+.31*crustDetail+.21*grain+.29*history.a
       -.24*history.b-.21*vSimHeat-.10*crestOpen;
    float channel=1.-smoothstep(.246,.463,bed+.09*raft.x-.09*mainFissure);
    float viscous=ridgeFbm(plate*vec2(.57,2.4)+vec2(.57*fineCrack,1.9*fold));
    float clast=smoothstep(.48,.71,.46*viscous+.54*grain)*resolve;
    vec3 vein=magmaBlackbody(.54+.36*viscous+.19*min(1.,vSimHeat)+.21*history.b);
    col=mix(col,vein,channel*(.72-.58*clast)*(1.-.94*cool));
    col=mix(col,coal*(.56+.61*grain),clast*(.45+.32*history.a));
    // Short, broken rafts retain their own orientation as a crest rolls
    // under them. Advect them with the same material coordinates as the skin.
    vec2 rubble=mat2(.86,.51,-.51,.86)*plate*vec2(4.4,6.7);
    rubble+=.42*vec2(viscous,crustDetail);
    float px=length(fwidth(rubble));
    float cover=1.-smoothstep(.44,2.1,px);
    float cleave=ridgeFbm(rubble+.63*grain);
    float shard=vnoise(rubble*.62+vec2(2.4,7.8));
    float crag=.41*cleave+.59*shard;
    float rimSize=clamp(.65*fwidth(crag),.026,.108);
    float seamBase=.415+.12*grain+.14*history.b-.08*history.a;
    float shell=smoothstep(seamBase-rimSize,seamBase+rimSize,crag);
    float moltenRim=1.-smoothstep(.006,.026+rimSize,abs(crag-seamBase));
    float opening=max(channel,max(mainFissure,crestOpen));
    vec3 glass=vec3(.039,.024,.021)*(.38+1.23*cleave)+coal*.38;
    col=mix(col,glass,cover*(.42+.43*opening)*shell);
    col+=vec3(1.37,.242,.019)*moltenRim*opening*cover*(1.-shell)*(1.-cool);
    vec3 slope=vec3(cleave-.39,0.,shard-.51);
    N=normalize(N+slope*.58*cover*shell);
    col+=vec3(.72,.106,.007)*(.6+grain)*burb*(1.-cool);
    col*=mix(.53,1.,smoothstep(-.62,.02,vWaveH));
    // Lifted plates expose a bright, intermittent lip above the darker trough.
    float lip=smoothstep(.15,.80,vWaveCrest)*smoothstep(.10,.52,vWaveH);
    if(lip>.001){
      float fold=vnoise(plate*1.52+vec2(.91,-.62)*vWaveH);
      float gaps=smoothstep(.42,.64,.44*fold+.32*crustDetail+.24*brittle);
      col=mix(col,coal,.75*lip*(1.-gaps));
      col=mix(col,magmaBlackbody(1.09+.29*fold),lip*gaps*(1.-cool));
    }
    vec3 faceted=normalize(cross(dFdx(vWorldPos),dFdy(vWorldPos)));
    N=normalize(N+.52*faceted*sign(faceted.y));
  }
  // Directional 3D wave slope shading & fire-glint so 3D waves read physically in depth!
  if (stage >= 5) {
    vec3 Lwave = normalize(vec3(0.15, 0.45, -0.88));
    float waveShade = 0.68 + 0.52 * clamp(dot(N, Lwave), 0.0, 1.0);
    col *= mix(1.0, waveShade, smoothstep(0.04, 0.28, abs(vWaveH)));
    vec3 H = normalize(V + Lwave);
    float spec = pow(max(dot(N, H), 0.0), 28.0);
    col += vec3(1.5, 0.45, 0.07) * spec * (0.18 + 0.62 * crestOpen) * (1.0 - 0.75 * cool);
  }

  if(stage>=3){
    float apron=smoothstep(29.,75.,vRad);
    float pocket=smoothstep(.43,.71,fbm(xz*.081+vec2(.033,-.027)*uTime));
    float river=apron*pocket*pocket;
    col*=1.-apron*(.69-.52*pocket);
    col+=magmaBlackbody(.85+.33*vnoise(xz*.76))*river*(1.-cool)*.57;
  }
  col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, erupt, cool, stage);
  outColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4) PITCH-DARK JAGGED BASALT RIDGE, CRAGS, CAVE WALLS & HOODED SMITH
// ---------------------------------------------------------------------------
// Directional bounce from the hot cavern wall. The two opaque programs
// share a light-space depth image of the animated forge.
const SHELF_LIGHT = `
uniform vec4 uIronGlow;
// The moving end of the bar is a small area source. Use its reflected
// direction for the plane of the table and broad wrap on the gloves.
vec3 workLight(vec3 p,vec3 n,vec3 v,float metallic){
  vec3 offset=uIronGlow.xyz+vec3(0.,.019,0.)-p;
  float d2=dot(offset,offset);
  if(d2>2.6 || uIronGlow.w<.006)return vec3(0.);
  vec3 l=offset*inversesqrt(max(d2,.00001));
  float facing=clamp(.19+.81*dot(n,l),0.,1.);
  float spec=pow(max(0.,dot(n,normalize(l+v))),mix(11.,52.,metallic));
  float edge=pow(1.-max(0.,dot(v,n)),3.);
  return vec3(1.,.28,.032)*uIronGlow.w*(.76*facing+spec*(.44+1.15*metallic)+.11*edge)
     *(1.-smoothstep(1.40,2.60,d2))/(1.+d2*15.);
}

uniform highp sampler2DShadow uShelfDepth;
uniform mat4 uShelfFrame;
vec3 shelfLightDir(){return -normalize(vec3(uShelfFrame[0].z,uShelfFrame[1].z,uShelfFrame[2].z));}
float shelfVisibility(vec3 p,vec3 geometricNormal){
  vec3 q=(uShelfFrame*vec4(p+.0035*geometricNormal,1.)).xyz*.5+.5;
  if(any(lessThan(q,vec3(.012))) || any(greaterThan(q,vec3(.988))))return 1.;
  q.z-=.00028;
  vec2 texel=1./vec2(textureSize(uShelfDepth,0));
  float r=mix(1.3,2.7,smoothstep(6.23,7.85,p.y));
  float vis=.25*(texture(uShelfDepth,q+vec3(texel*vec2(-.86,-.36)*r,0.))+
              texture(uShelfDepth,q+vec3(texel*vec2(.36,-.86)*r,0.))+
              texture(uShelfDepth,q+vec3(texel*vec2(.86,.36)*r,0.))+
              texture(uShelfDepth,q+vec3(texel*vec2(-.36,.86)*r,0.)));
  vec3 edge=min(q,1.-q);
  return mix(1.,vis,smoothstep(.012,.06,min(min(edge.x,edge.y),edge.z)));
}
`;
export const SHELF_DEPTH_FS = `#version 300 es
precision highp float;
void main(){}`;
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
uniform float uTime;

out vec3 vWorldPos;
out vec3 vNorm;
out float vMat;
out vec3 vBindPos;
flat out float vGlove;

${SOLID_WAVE}
uniform int uStageLeft,uStageRight;
uniform float uSplitX;
uniform vec4 uJointDQ[30];
vec3 rotateJoint(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
uniform vec4 uDetail,uWork;
void main() {
  vec3 p=aPos, n=aNorm;
  if(uIsSmith>.5){
    if(aMat==10.){
      // Incompressible upset, local to the end outside the jaws. The
      // lower face stays on the steel, the strike plane follows the top.
      float u=smoothstep(-.196,-.097,p.z);
      float compression=1.-uWork.x*u;
      float spread=pow(compression,-.54);
      p.y=1.118+(p.y-1.118)*compression;
      p.x=.85+(p.x-.85)*spread;
      p.z+=max(0.,p.z+.183)*uWork.y/.098;
      n=normalize(n/vec3(spread,compression,1.+uWork.y/.098));
    }else if(aMat==4. || aMat==11.){
      // Bind-space eyelid and jaw masks stay aligned with the Blender head while it turns.
      float front=smoothstep(.102,.157,aPos.x);
      float eyeBand=exp(-dot(vec2((abs(aPos.z)-.038)/.026,(aPos.y-1.773)/.022),
                                  vec2((abs(aPos.z)-.038)/.026,(aPos.y-1.773)/.022)));
      p.y-=front*eyeBand*smoothstep(1.765,1.779,aPos.y)*.014*uDetail.x;
      float mouth=1.-smoothstep(.018,.051,abs(aPos.z));
      float lip=1.-smoothstep(1.666,1.675,aPos.y);
      float hinge=1.-smoothstep(1.636,1.699,aPos.y);
      float jaw=mix(hinge,lip,mouth)*smoothstep(.062,.16,aPos.x);
      float arch=front*exp(-pow(abs(aPos.y-1.792)*69.,2.));
      float cheek=front*exp(-pow(abs(aPos.y-1.744)*49.,2.));
      p.xy-=vec2(.008,.026)*jaw*uDetail.y;
      p.y-=arch*.009*(uDetail.x+.25*uWork.z-.47*uDetail.y*(1.+.48*sign(p.z)));
      p.y+=cheek*(.007*uDetail.x+.006*(.48+.38*sign(p.z))*uDetail.y);
      p.z-=sign(p.z)*arch*.005*uDetail.x;
    }else if(aMat==0.){
      float ribs=smoothstep(1.,1.24,p.y)*(1.-smoothstep(1.4,1.55,p.y));
      p+=n*.009*ribs*uDetail.w;
      p.z+=.012*ribs*sin(p.y*18.+p.z*6.)*uDetail.z;
    }else if(aMat==9.){
      p.y=mix(p.y,1.767+(p.y-1.767)*.10,uDetail.x);
    }else if(aMat==2. && aUv.x==0.){
      float hem=1.-smoothstep(.50,.96,p.y);
      p.z+=hem*.061*uDetail.z;
      p.y+=hem*.014*abs(uDetail.z)*sin(p.z*31.+uDetail.w);
      p.x+=hem*(uDetail.z*.046+uDetail.w*.005)*(.65+.35*cos(p.z*18.));
    }
    int base=2*int(aUv.x+.5),other=2*int(aUv.y);
    float weight=fract(aUv.y)*(256./255.);
    vec4 q=uJointDQ[base], d=uJointDQ[base+1];
    if(weight>0.){
      // Cloth gathers inside a bent sleeve; the outer elbow keeps its volume.
      int pair=min(base,other)/2;
      if(aMat<3. && (pair==3 || pair==6) && abs(base-other)==2){
        float bend=1.-abs(dot(q,uJointDQ[other]));
        float sleeve=4.*weight*(1.-weight);
        float fold=sin(p.y*94.+p.z*20.)*sleeve*bend;
        p+=n*(.017*fold+.012*sleeve*bend);
      }
      if(aMat==0. && pair==1 && max(base,other)>=6){
        float bend=1.-abs(dot(q,uJointDQ[other]));
        float tension=4.*weight*(1.-weight)*sqrt(max(bend,0.));
        float angle=atan(p.x-.04,p.z);
        p+=n*tension*(.013+.011*cos(6.*angle+31.*p.y+uDetail.z));
        p.y-=.019*tension*(1.-smoothstep(1.33,1.56,p.y));
      }
      float hemisphere=dot(q,uJointDQ[other])<0.?-1.:1.;
      q=mix(q,hemisphere*uJointDQ[other],weight);
      d=mix(d,hemisphere*uJointDQ[other+1],weight);
    }
    float invNorm=inversesqrt(dot(q,q));q*=invNorm;d*=invNorm;
    vec3 translation=2.*(q.w*d.xyz-d.w*q.xyz+cross(q.xyz,d.xyz));
    p=rotateJoint(q,p)+translation+uSmithOrigin;
    n=rotateJoint(q,n);
  }
  if(uIsSmith<-.5)p+=uSmithOrigin;
  if(uIsSmith==0. && aMat<.5 && dot(p.xz,p.xz)<25.*25. && (uImpactWave.y>0. || uImpactWave.w>0.)){
    vec4 clip=uViewProj*vec4(p,1.);
    int stage=clip.x/clip.w*.5+.5<uSplitX ? uStageLeft : uStageRight;
    if(stage>=5){
      float at=rockArrival(p);
      float compression=frontAt(at)-.42*frontAt(at+.12);
      float loose=smoothstep(.55,1.8,length(p.xz-waveOrigin.xz));
      p+=n*(.008*compression*loose);
    }
  }
  vWorldPos = p;
  vNorm = normalize(n);
  vMat = aMat;
  vBindPos=aPos;
  vGlove = aUv.x==5.?1.:aUv.x==8.?-1.:0.;
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const ROCK_FS = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vNorm;
in float vMat;
in vec3 vBindPos;
flat in float vGlove;
uniform float uBurn;
uniform vec2 uBillet;
uniform vec4 uWork, uDetail;

out vec4 outColor;

uniform sampler2D uStoneFilm,uBasaltColor,uBasaltSurface;
uniform vec2 uRes;
uniform vec3 uCamPos;
uniform float uTime, uSplitX, uLevel, uWet, uErupt, uFlash, uIsSmith, uHeatView;
uniform int uStageLeft, uStageRight;
uniform vec4 uFall[2];
uniform vec4 uGeyser[10];
uniform vec4 uCym;

${GLSL_NOISE}

${SOLID_WAVE}
${CREST_LIGHT}
${SHELF_LIGHT}
// The same world-space projections on the top and the cliff keep the grain
// attached to the rock. RG on the surface map stores tangent-space slope.
void basaltMaterial(vec3 p,vec3 viewDir, inout vec3 n, out vec4 color, out float rough) {
  vec3 w=pow(abs(n),vec3(4.));w/=max(.001,w.x+w.y+w.z);
  // The scanned strata cover two metres. Rotate the shelf projection to
  // follow the cliff and vary its phase gradually over the wider island.
  vec2 bed=mat2(.91,.415,-.415,.91)*p.xz;
  vec2 warp=.042*vec2(sin(bed.y*1.35+p.y*.63),sin(bed.x*1.17));
  vec2 x=vec2(p.z,-p.y)*.50+.21,y=bed*.50+warp,z=vec2(p.x,-p.y)*.50-.23;
  vec4 a=texture(uBasaltSurface,x),b=texture(uBasaltSurface,y),c=texture(uBasaltSurface,z);
  vec2 dx=dFdx(y),dy=dFdy(y);
  vec2 materialSlope=mat2(.91,.415,-.415,.91)*viewDir.xz/max(.33,viewDir.y);
  float nearWeight=w.y*(1.-smoothstep(4.,12.,length(uCamPos-p)));
  if(nearWeight>.02){
    // Refine the ray against the height left between coarse mesh vertices.
    vec2 ray=.016*materialSlope*nearWeight;
    vec2 trial=y+ray*(b.b-.52);
    float h=textureGrad(uBasaltSurface,trial,dx,dy).b;
    y+=ray*(.5*(h+b.b)-.52);
    b=textureGrad(uBasaltSurface,y,dx,dy);
  }
  color=texture(uBasaltColor,x)*w.x+textureGrad(uBasaltColor,y,dx,dy)*w.y+texture(uBasaltColor,z)*w.z;
  rough=dot(vec3(a.a,b.a,c.a),w);
  vec2 top=mat2(.91,-.415,.415,.91)*(b.rg*2.-1.);
  vec2 sx=a.rg*2.-1.,sz=c.rg*2.-1.;
  vec3 slope=w.x*vec3(0.,-sx.y,sx.x)+w.y*vec3(top.x,0.,top.y)+w.z*vec3(sz.x,-sz.y,0.);
  n=normalize(n+1.4*(slope-n*dot(n,slope)));
  float height=dot(vec3(a.b,b.b,c.b),w);
  color.a*=mix(.68,1.,smoothstep(.20,.75,height));
}
float soleOcclusion(vec3 p,vec3 ankle){
  vec2 q=(p.xz-ankle.xz-vec2(.071,0.))/vec2(.178,.090);
  float clearance=max(0.,ankle.y-.095-p.y);
  return (1.-smoothstep(.65,2.50,length(q)))*exp(-clearance*21.);
}
float groundAccessibility(vec3 p){
  if(dot(p.xz,p.xz)>6.25 || abs(p.y-6.2)>.28)return 1.;
  float stump=1.-smoothstep(.86,1.42,length((p.xz-vec2(.62,0.))/vec2(.39,.45)));
  float feet=max(soleOcclusion(p,uBody[19].xyz),soleOcclusion(p,uBody[21].xyz));
  return 1.-.73*max(stump,feet);
}
void main() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;

  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  float cool = (stage >= 7) ? uCym.w : 0.0;
  float erupt = (stage >= 7) ? uErupt : 0.0;

  if(uIsSmith<.5 && abs(vMat-1.)<.1 && stage>=3){
    float radius=length(vWorldPos.xz),h=max(0.,vWorldPos.y-uLevel);
    vec2 axis=vWorldPos.xz/max(.01,radius),plane=vWorldPos.xz+.16*vWorldPos.y;
    float fold=fbm(plane*.29+vnoise(plane*1.1)*.32);
    float fracture=vnoise(plane*1.75+vWorldPos.y*.41);
    float ledge=smoothstep(.41,.72,fold+.29*fracture);
    float hot=smoothstep(49.,102.,radius);
    float back=fbm(6.1*axis+.14*fold+.012*vWorldPos.y);
    float sidelight=pow(max(0.,dot(N,normalize(vec3(-.71,.19,-.42)))),2.);
    vec3 basalt=vec3(.029,.013,.012)*(.13+.67*fold+.68*sidelight)*(.24+.72*ledge);
    float lip=exp(-h*(.86-.48*fold))*(.12+fracture+.81*ledge);
    float path=abs(vnoise(axis*31.+.26*fold+.036*vWorldPos.y)-.51+.12*(fracture-.5));
    float flow=vnoise(axis*280.+vec2(.36*vWorldPos.y+uTime*2.,fracture));
    float stream=(1.-smoothstep(.009,.051,path))*smoothstep(.55,.74,back)
      *hot*smoothstep(6.,26.,37.*back-h)*(1.-smoothstep(24.,38.,h));
    vec2 blockUV=vec2(.049*dot(vWorldPos.xz,vec2(.81,.72)),.081*h-.023*vWorldPos.x)+.043*fold;
    vec4 block=textureLod(uBasaltColor,blockUV,3.8);
    float cleft=.22+.78*smoothstep(.25,.76,block.a*.58+fold*.36+.19*fracture);
    basalt*=cleft*clamp(dot(block.rgb,vec3(.92,1.24,.91)),.17,1.27);
    float shafts=hot*exp(-h*.091)*smoothstep(.39,.84,back)*(.24+.79*ledge)*cleft;
    vec3 light=vec3(.51,.119,.019)*(lip*.47+shafts)+magmaBlackbody(.66+.56*flow+.21*fracture)*stream;
    vec3 rock=basalt+light*(1.-.85*cool)*(1.+erupt*.45);
    outColor=vec4(applyVolcanoFog(rock,vWorldPos,uCamPos,uLevel,erupt,cool,stage),1.);
    return;
  }
  float d1 = ridgeFbm(vWorldPos.xz * 0.52 + vWorldPos.y * 0.14);
  float d2 = fbm(vWorldPos.xy * 1.1 + vWorldPos.z * 0.52);
  float d3 = fbm(vWorldPos.zy * 2.1);
  float grain = d1 * 0.52 + d2 * 0.33 + d3 * 0.15;

  vec4 stone=vec4(0.); float rough=.82;
  bool basalt=uIsSmith<.5 && stage>=3 && vMat<1.5;
  if(basalt)basaltMaterial(vBindPos,V,N,stone,rough);
  else if (uIsSmith < 0.5) {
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
  float rim = pow(1.0 - ndv, 4.2) * mix(.35,1.,smoothstep(.18,.72,grain));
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
    for (int i = 0; i < 2; i++) {
      if (uFall[i].z < .025) continue;
      vec2 d = vWorldPos.xz - uFall[i].xy;
      localLight += vec3(12.0, 2.8, 0.35) * (uFall[i].z / (dot(d, d) + 14.0));
    }

  }

  // Anvil forging strike spark light bouncing onto the smith & ridge crest
  float anvilD = length(vWorldPos - vec3(0.62, 7.15, 0.0));
  vec3 anvilFlash = vec3(4.2, 1.5, 0.28) * (uCym.x * 0.38 + uFlash * 0.65) / (1.0 + anvilD * anvilD * 0.75);

  vec3 col = albedo * (vec3(0.015, 0.005, 0.004) + underLight + localLight + anvilFlash)
           + rimCol * (uIsSmith > 0.5 ? 0.48 : 0.26)
           + specCol;

  if(basalt){
    float luma=dot(stone.rgb,vec3(.30,.59,.11));
    vec3 rockColor=pow(mix(vec3(luma),stone.rgb,.38),vec3(1.47))*vec3(.76,.87,1.01);
    float cavities=mix(.20,1.,stone.a*stone.a);
    float grit=smoothstep(.35,.76,d2*.72+grain*.28);
    float ash=pow(max(0.,vNorm.y),2.6)*smoothstep(.49,.78,grit)*(.12+.46*(1.-stone.a));
    if(stage>=5 && (uImpactWave.y>0. || uImpactWave.w>0.)){
      float at=rockArrival(vBindPos);
      float cleared=max(smoothstep(at,at+.18,uImpactWave.x)*uImpactWave.y*exp(-max(0.,uImpactWave.x-at)*.9),
                        smoothstep(at,at+.18,uImpactWave.z)*uImpactWave.w*exp(-max(0.,uImpactWave.z-at)*.9));
      ash*=1.-.84*clamp(cleared,0.,1.);
    }
    vec3 L=shelfLightDir();
    float visibility=shelfVisibility(vWorldPos,normalize(vNorm));
    float ao=stage>=4?groundAccessibility(vWorldPos):1.;
    float facet=max(dot(N,L),0.);
    vec2 cleftUv=vec2(dot(vBindPos.xz,vec2(.48,.87)),vBindPos.y+.21*vBindPos.x);
    float seam=abs(fract(cleftUv.x*1.53+.21*ridgeFbm(cleftUv*3.1)+.08*grain)-.5);
    float line=1.-smoothstep(.006,.036+fwidth(seam),seam);
    rockColor*=1.-line*(.27+.54*grit);
    rough=clamp(rough+.27*line-.17*(grain-.42),.1,1.);
    vec3 body=mix(rockColor,vec3(.105,.099,.094),ash);
    vec3 indirect=vec3(.24,.25,.29)+underLight*.36;
    vec3 direct=vec3(2.22,1.43,.97)*facet*lavaPower;
    col=body*cavities*(indirect*ao+(direct*visibility+localLight+anvilFlash)*mix(ao,1.,.32));
    float sheen=pow(max(dot(N,normalize(L+V)),0.),mix(56.,14.,rough));
    col+=visibility*ao*vec3(.32,.23,.16)*sheen*(1.-.67*rough)*lavaPower;
    col+=rimCol*.048*ao;
  }

  if(uIsSmith>.5 && stage>=5){
    vec2 weave=vBindPos.zy*vec2(71.,57.)+vBindPos.x*vec2(23.,12.);
    float fleck=vnoise(weave), soot=fbm(vBindPos.zy*9.+vBindPos.x*vec2(4.,3.));
    float warm=max(dot(N,normalize(vec3(.24,-.26,-.86))),0.);
    float key=max(dot(N,normalize(vec3(.58,.14,.71))),0.);
    float visible=shelfVisibility(vWorldPos,normalize(vNorm));
    float wall=max(0.,dot(N,shelfLightDir()));
    float floorBounce=smoothstep(6.20,6.65,vWorldPos.y);
    vec3 fill=vec3(.054,.059,.069)*(.48+.52*floorBounce)+vec3(.36,.285,.245)*key+
      lavaPower*(visible*wall*vec3(1.38,.73,.38)+warm*vec3(.32,.104,.035));
    rimCol*=.27+.73*visible;
    vec3 kiln=normalize(vec3(-.72,.23,-.88));
    float edgeLight=pow(1.-max(dot(V,N),0.),2.2)*max(.0,dot(N,kiln)+.28);
    float islandOcclusion=1.-.49*exp(-abs(vWorldPos.y-6.21)*18.);
    float shade=1.-.52*smoothstep(1.48,1.57,vBindPos.y)*(1.-smoothstep(1.58,1.68,vBindPos.y));
    fill=(fill+.13*vec3(.39,.60,.92)*max(0.,N.y))*shade*islandOcclusion;
    vec3 reflected=workLight(vWorldPos,N,V,0.);
    fill+=reflected*1.35;

    if(vMat>3.5 && vMat<4.5){
      float z=abs(vBindPos.z), y=vBindPos.y;
      vec2 browUV=vec2((y-1.785+z*.10)/.008,(z-.045)/.030);
      float brow=exp(-dot(browUV,browUV));
      vec2 socketUV=vec2((y-1.766)/.019,(z-.040)/.030);
      float socket=exp(-dot(socketUV,socketUV));
      float jawline=1.-smoothstep(1.675,1.707+.034*smoothstep(.034,.083,z),y);
      float stubble=jawline*(.55+.45*fleck);
      float grime=smoothstep(.33,.73,soot)*(.21+.26*(1.-max(N.y,0.)));
      vec3 skin=mix(vec3(.37,.193,.112),vec3(.082,.045,.032),clamp(grime+brow*.82+socket*.32+stubble*.75,0.,.92));
      float hoodShade=1.-.26*smoothstep(1.776,1.884,y);
      float sweat=pow(max(dot(N,normalize(V+vec3(.65,.48,.59))),0.),39.);
      float lip=smoothstep(.093,.14,vBindPos.x)*exp(-pow(abs(y-1.674)*218.,2.))*(1.-smoothstep(.021,.048,z));
      float fold=abs(z-.047+.51*(y-1.687));
      skin*=1.-.51*exp(-fold*255.-abs(y-1.689)*64.)*(.31+.69*uDetail.y);
      skin*=1.-(.48+.41*min(1.,uDetail.y*2.))*lip;
      float cheeks=exp(-pow(abs(y-1.727)*32.,2.))*smoothstep(.038,.065,z);
      col=skin*(fill+vec3(.125,.067,.036))*hoodShade*(1.12+.28*cheeks)
          +vec3(.14,.08,.055)*sweat*(.24+fleck)+.06*col+vec3(.064,.029,.015)*pow(max(dot(N,H),0.),19.);
    }else if(vMat>11.5){
      float tendons=smoothstep(.33,.86,soot+.12*sin(vBindPos.z*85.+vBindPos.y*21.));
      vec3 skin=mix(vec3(.39,.198,.107),vec3(.135,.076,.051),.72*soot+.12*fleck);
      col=skin*(fill+vec3(.059,.035,.021))*(.77+.30*tendons)+rimCol*.048;
    }else if(vMat>10.5){
      float strand=vnoise(vec2(vBindPos.z*188.+vBindPos.y*16.,vBindPos.y*42.));
      float ridge=pow(max(0.,dot(N,normalize(V+vec3(.64,.65,-.43)))),24.);
      col=mix(vec3(.022,.015,.013),vec3(.17,.115,.07),strand*soot)*fill+
          vec3(.23,.105,.04)*ridge*(.15+.85*strand)+rimCol*.12;
    }else if(vMat>9.5){
      float hotEnd=smoothstep(-.193,-.082,vBindPos.z);
      float oxide=smoothstep(.33,.75,soot*.6+fleck*.4);
      float core=uBillet.x, skin=uBillet.y;
      float endHeat=mix(skin,core,hotEnd*.74);
      float hammerMark=exp(-dot(vBindPos.xz-vec2(.85,-.085),vBindPos.xz-vec2(.85,-.085))*720.);
      float flakes=smoothstep(.57,.74,.56*oxide+.44*vnoise(vBindPos.xz*216.));
      float skinLoss=.24*flakes*(1.-.73*uWork.z)+.095*(1.-smoothstep(1.117,1.14,vBindPos.y));
      float temp=.17+endHeat*(.48+.65*hotEnd)+hammerMark*.46*uWork.z-skinLoss;
      col=vec3(.04,.023,.016)*fill+magmaBlackbody(temp)*(.36+.62*hotEnd)+.07*key;
    }else if(vMat>8.5){
      vec2 uv=vec2(abs(vBindPos.z)-.038,vBindPos.y-1.767);
      float iris=1.-smoothstep(.007,.009,length(uv));
      float pupil=1.-smoothstep(.003,.0045,length(uv));
      vec3 eye=mix(vec3(.48,.40,.30),vec3(.11,.062,.025),iris);
      col=mix(eye,vec3(.010),pupil)*fill+.16*pow(max(dot(N,normalize(V+vec3(.7,.19,.59))),0.),44.);
    }else if(vMat>.5 && vMat<1.5 && vBindPos.y>1.8){
      vec3 reflectedDir=reflect(-V,N);
      float horizon=exp(-pow(abs(reflectedDir.y+.36)*4.,2.));
      col=vec3(.009,.014,.026)+vec3(.53,.135,.018)*horizon+
        vec3(.77,.57,.34)*pow(max(0.,dot(reflectedDir,normalize(vec3(.67,.19,.61)))),22.);
    }else if(vMat>5.5){
      vec3 metal=vMat>7.5?vec3(.33,.17,.052):vec3(.115,.131,.143);
      float worn=smoothstep(.43,.71,soot+.24*fleck);
      float pit=1.-smoothstep(.24,.43,fbm(weave*2.7));
      metal*=1.-.57*pit;
      col=metal*(.38+.48*worn)*fill+(.35+.42*worn)*rimCol*.14+
          mix(vec3(.61,.43,.27),vec3(.94,.49,.14),step(7.5,vMat))*pow(max(dot(N,H),0.),mix(14.,42.,worn));
    }else{
      float leather=1.-step(.4,abs(vMat-2.));
      vec3 alb=mix(vec3(.055,.108,.142),vec3(.158,.058,.021),leather);
      float warp=.5+.5*cos(weave.x*5.7+soot*4.)*cos(weave.y*6.2);
      float pores=(.51+.65*soot)*(.74+.32*fleck+.17*warp);
      float edge=pow(1.-max(0.,dot(V,N)),3.);
      alb+=edge*mix(vec3(.095,.111,.125),vec3(.12,.06,.025),leather);
      vec3 sheen=vec3(.21,.10,.045)*pow(max(dot(N,normalize(V+vec3(.65,.22,.69))),0.),14.);
      float scuff=smoothstep(.55,.79,soot+.20*fleck);
      col=alb*(.38+.96*pores)*fill+rimCol*.043+sheen*leather*.28*(.29+.55*fleck);
      float scrape=ridgeFbm(weave*vec2(.55,.18)+.93*soot);
      float scratches=smoothstep(.54,.87,scrape+.23*fleck);
      col+=leather*(scuff+scratches)*vec3(.024,.012,.006);
      col*=mix(.71,1.15,smoothstep(.21,.71,.55*scrape+.45*fleck));
      col+=mix(vec3(.035,.043,.058),vec3(.14,.08,.026),leather)*edge*scuff;
    }
    if(vMat<9.5 || vMat>10.5){
      col+=vec3(.96,.24,.029)*edgeLight*(.34+.82*visible)*(.71+.36*fleck)*lavaPower;
      col+=reflected*(vMat>5.5 && vMat<8.5?.71:.095);
    }
    if(vMat==2.) col*=1.-.56*max(0.,vGlove*uBurn);
  }
  // Shore molten cling + cooling wet basalt glow when lake drains
  if (uIsSmith < 0.5 && vMat < 0.5) {
    float shoreBand = exp(-hAbove * 1.45) * (1.0 - 0.85 * cool);
    col += magmaBlackbody(0.72 * shoreBand + 0.32 * grain * shoreBand) * shoreBand * 0.68;
    if (uWet > 0.01 && vWorldPos.y > uLevel && vWorldPos.y < 0.35) {
      float above=vWorldPos.y-uLevel;
      float fissure=smoothstep(.42,.72,ridgeFbm(vWorldPos.xz*1.7+vWorldPos.y*vec2(.18,.31)));
      float fresh=exp(-above*1.7);
      float wetBand=uWet*(.16+.84*fissure)*(.18+.82*fresh);
      col+=magmaBlackbody(.78*wetBand)*wetBand*.58;
      col+=vec3(.063,.022,.010)*uWet*pow(1.-ndv,4.)*d1;
    }
  }

  if(stage>=5){
    vec3 bounced=forgeLight(vWorldPos,N,uCamPos,0.2);
    float fabric=uIsSmith>.5 && vMat<3.5?.36:.78;
    col+=bounced*(basalt?.66:fabric)*(1.-.56*cool);
  }
  if(stage>=4 && uIsSmith<.5 && vMat>.5){
    float soot=smoothstep(.5,18.,vWorldPos.y-uLevel);
    col*=mix(.48,.085,soot);
    col+=vec3(.010,.004,.004)*(1.-soot)*grain;
  }
  if(stage>=6 && uIsSmith<.5 && vMat>1.5){
    for(int i=0;i<2;i++){
      vec2 d=vWorldPos.xz-uFall[i].xy;
      float fissure=d.y+.32*sin(d.x*2.2)+.10*sin(d.x*5.);
      float pocket=uFall[i].w;
      float seam=exp(-abs(fissure)*9.-abs(d.x)*1.1);
      float rockGlow=exp(-dot(d,d)*.19)*(.26+.60*pocket)*(.26+.85*grain);
      col+=magmaBlackbody(.72+.28*pocket)*(seam*(.12+.85*pocket)+rockGlow*.32);
    }
  }
  if(stage>=5 && uHasThermal>.5 && uIsSmith<.5 && vMat<1.5){
    vec2 uv=worldToSimUv(vWorldPos.xz);
    vec4 mark=texture(uStoneFilm,uv);
    float support=1.-smoothstep(.38,1.55,abs(texture(uTerrain,uv).r*40.-12.-vWorldPos.y));
    float load=mark.r+mark.g;
    if(mark.a<0. && support>.01 && load>.009){
      vec2 along=normalize(vNorm.xz+vec2(.0001));
      float crossSlope=dot(vWorldPos.xz,vec2(-along.y,along.x));
      vec2 rill=vec2(crossSlope*3.1,vWorldPos.y*1.15);
      float channel=fbm(rill+.55*vec2(d2,d3));
      float thickness=load*(.23+1.50*channel)*(.45+.82*grain);
      float edge=smoothstep(.024,.18,thickness)*support;
      float core=clamp(-mark.b/max(.003,mark.g),0.,1.22);
      float molten=mark.g/max(.006,load);
      float seam=smoothstep(.39,.73,d1+.22*channel);
      float depth=smoothstep(.055,1.0,thickness*molten);
      float skin=core*(.26+.54*depth+.18*seam)*(.62+.52*channel);
      float sheen=pow(max(0.,dot(reflect(-V,N),normalize(vec3(.29,.12,-.94)))),12.);
      vec3 glass=col*(.58+.32*channel)+vec3(.004,.002,.001)*(.74+.62*d2)+vec3(.095,.028,.009)*sheen;
      vec3 film=glass+magmaBlackbody(skin)*smoothstep(.22,.80,skin)*(.42+.40*seam);
      col=mix(col,film,edge);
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
uniform float uImpactAge;

out vec3 vWorldPos;
out vec3 vLocalPos;
out vec3 vNorm;
out vec2 vUv;
out float vTopMask;

void main() {
  vec3 wp = aPos + uAnvilOrigin;
  // Millimetre-scale elastic response above the fixed base.
  float envelope=exp(-uImpactAge*18.)*smoothstep(.41,.90,aPos.y);
  wp.y+=.0011*envelope*sin(114.*uImpactAge-length(aPos.xz)*3.);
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
uniform float uImpactAge;

${GLSL_NOISE}

vec2 evalChladni(vec2 p, float m, float n, float energy) {
  float r = length(p);
  float a = atan(p.y, p.x);

  float front=uImpactAge-r*.29;
  float primary=front>0.?sin(76.*front)*exp(-9.*front):0.;
  float reflected=uImpactAge-length(vec2(p.x,p.y-.73))*.29;
  float echo=reflected>0.?sin(68.*reflected)*exp(-11.*reflected):0.;
  float vib=energy*(.023*primary+.009*echo);
  float wake=max(0.,front);
  float skid=energy*(1.-exp(-wake*13.))*exp(-wake*1.14);
  vec2 grainPos=p-p/max(.012,r)*skid*(.024+.016*vnoise(p*38.));
  float rr=length(grainPos)+vib+.019*(vnoise(grainPos*26.)-.5);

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
  float sandRipple = sin(p.y * 44.0 + fbm(p * 14.0) * 4.2) * 0.10;
  float env = exp(-r * r * 17.) * (.36+.64*energy);
  float dune=pat*env*.45+sandRipple+.17*vnoise(grainPos*78.)+.11*vnoise(grainPos*173.);

  // Molten liquid gold droplets & broken central crescent ring pooled in the Chladni nodes (00:32, 00:40, 00:54)!
  float crescent = smoothstep(-0.25, 0.35, sin(a + m * 1.4));
  float interrupted=vnoise(grainPos*97.+vec2(4.,15.));
  float ringDist=(r-.056-.0025*sin(a*7.))/.007;
  float ringCore=exp(-ringDist*ringDist)*crescent*smoothstep(.24,.57,interrupted);
  float nodalLine = smoothstep(.913,.991,abs(pat)) * exp(-r * r * 6.5);
  float beadBreak = smoothstep(0.44, 0.80, vnoise(grainPos*102.+vec2(m*3.1,n*1.7)));
  float goldMask = clamp(ringCore * 0.95 + nodalLine * beadBreak * .68, 0.0, 1.0);
  goldMask *= 1.0 - smoothstep(0.12, 0.44, r);

  return vec2(dune, goldMask);
}

${CREST_LIGHT}
${SHELF_LIGHT}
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

  vec2 ap = ironAxes(vLocalPos.xz)-vec2(0.,.02);
  float footprint = max(fwidth(ap.x), fwidth(ap.y)) * 280.;
  float fineGrain = mix(hash12(floor(ap * 280.0)), .5, smoothstep(.40, 1.35, footprint));
  float pitted = fbm(vLocalPos.xz * 18.0 + vLocalPos.y * 12.0);

  vec3 col;
  float visible=stage>=3?shelfVisibility(vWorldPos,N):1.;
  vec3 L=shelfLightDir();
  if (abs(vTopMask-1.) < .25) {
    float cymVis = (stage >= 7) ? max(0.45, uCym.x) : 0.20;
    float m = max(1.0, uCym.y);
    float n = max(2.0, uCym.z);

    vec2 ch0 = evalChladni(ap, m, n, uCym.x);
    float eps = 0.0045;
    vec2 chX = evalChladni(ap + vec2(eps, 0.0), m, n, uCym.x);
    vec2 chZ = evalChladni(ap + vec2(0.0, eps), m, n, uCym.x);

    vec3 ashN = normalize(vec3((ch0.x - chX.x) * 4.3 + (fineGrain - 0.5) * 0.21,
                               1.0,
                               (ch0.x - chZ.x) * 4.3 + (pitted - 0.5) * 0.20));

    vec3 Lfire = L;
    vec3 Lfire2 = normalize(vec3(-0.75, 0.26, 0.45));
    float diff1 = max(dot(ashN, Lfire), 0.0);
    float diff2 = max(dot(ashN, Lfire2), 0.0);
    vec3 H1 = normalize(V + Lfire);
    float ashSpec = pow(max(dot(ashN, H1), 0.0), 22.0);

    // Rich charcoal-black volcanic sand catching grazing warm amber firelight on every Chladni ridge!
    vec3 ashAlbedo = vec3(0.018, 0.014, 0.013) * (0.72 + 0.55 * fineGrain);
    float firePow = (1.0 + 0.75 * erupt + uFlash * 0.7) * (1.0 - 0.78 * cool);
    vec3 ashLit = ashAlbedo * (vec3(0.03, 0.012, 0.008) + vec3(2.8, 0.72, 0.10) * diff1 * firePow * visible + vec3(0.85, 0.24, 0.04) * diff2 * firePow)
                + vec3(.22, .074, .022) * ashSpec * visible * (0.19 + 0.28 * fineGrain) * firePow;

    // A cooled bead reflects the furnace along its curved edge. Heat from a blow
    // briefly opens the bright core; grazing light reveals the cold ash between beads.
    float goldMask = ch0.y * smoothstep(0.08, 0.35, cymVis);
    float pulse = .9 + .10 * sin(uTime * 16. + length(ap) * 42.);
    float heat=(.009+.47*exp(-4.3*uImpactAge)+.10*uFlash)*pulse*(1.-.86*cool);
    vec3 beadN = normalize(ashN + vec3(ch0.y - chX.y, 0., ch0.y - chZ.y) * 1.8);
    float glint = pow(max(dot(reflect(-V, beadN), Lfire), 0.), 12.);
    float rim = pow(1. - max(dot(V,beadN),0.), 3.);
    vec3 bead = vec3(.026,.015,.008) + vec3(.95,.31,.06) * (.63 * glint + .31 * rim)
                + vec3(2.35,.67,.085) * heat * goldMask;
    // A rubbed steel lip surrounds the ash on the working table.
    float halfWidth=mix(.287,.32,smoothstep(-.30,-.19,ap.y))-.032*smoothstep(.26,.555,ap.y);
    float edgeDist=min(halfWidth-abs(ap.x),.57-ap.y);
    float polish=(1.-smoothstep(.007,.045,edgeDist))*(.65+.35*pitted);
    vec3 polished=vec3(.078,.082,.089)+visible*vec3(.36,.24,.14)*(.25+.75*diff1);
    vec2 nick=fract(ap*55.)-.32-.36*hash22(floor(ap*55.));
    float dent=(1.-smoothstep(.03,.24,length(nick)))*smoothstep(.39,.73,pitted);
    float scuff=ridgeFbm(ap*vec2(310.,21.)+pitted*.83);
    polished*=.63+.67*scuff-.52*dent;
    ashLit+=vec3(.043,.031,.023)*scuff*(1.-dent)*(.47+.53*visible);
    col=mix(ashLit,polished,polish);
    col=mix(col,bead,smoothstep(.25,.83,goldMask));
    vec3 fireReflection=workLight(vWorldPos,ashN,V,.93);
    float dToBar=length(vWorldPos.xz-uIronGlow.xz);
    float contactShadow=exp(-dToBar*dToBar*125.)*exp(-max(.0,uIronGlow.y-7.15)*16.);
    col*=1.-.67*contactShadow;
    col+=fireReflection*(.21+.53*scuff+.16*fineGrain)+bead*fireReflection*.56*goldMask;
    float localHeat=scatteredForgeLight(vWorldPos+N*.016);
    col*=1.-.24*localHeat;
    col+=vec3(.17,.041,.009)*localHeat*(.25+.75*ashSpec);
  } else {
    vec3 ironN=normalize(N+vec3(pitted-.5,0.,fineGrain-.5)*.09);
    float wall=max(dot(ironN,L),0.);
    float firePow=(1.+.72*erupt+.48*uFlash)*(1.-.72*cool);
    vec3 R=reflect(-V,ironN);
    float fireBand=exp(-pow((R.y+.14)*2.65,2.))*(.36+.64*max(0.,dot(R.xz,normalize(L.xz))));
    float lip=smoothstep(.83,.924,vLocalPos.y);
    float pits=smoothstep(.29,.72,pitted);
    vec3 steel=mix(vec3(.064,.070,.080),vec3(.17,.17,.164),.25*pits+.48*lip);
    float open=smoothstep(.397,.57,vLocalPos.y)*(.63+.37*smoothstep(-.45,.3,N.y));
    col=steel*(vec3(.23,.25,.29)*(.36+.64*open)+vec3(1.32,.82,.50)*wall*visible*firePow);
    col+=vec3(.36,.127,.039)*fireBand*(.25+.75*visible)*(.27+.5*lip)*firePow;
    col+=vec3(.48,.36,.25)*visible*pow(max(dot(ironN,normalize(L+V)),0.),mix(18.,58.,lip));
    float furnace=fireBand*(.35+.65*max(0.,-ironN.y))*(1.-.62*smoothstep(.82,.93,vLocalPos.y));
    col+=vec3(.19,.069,.021)*furnace*firePow;
    if(vTopMask>2.5){
      col*=.66;
      col+=vec3(.27,.148,.072)*fireBand*(.25+.75*pow(1.-max(0.,dot(N,V)),2.));
    }else if(vTopMask>1.5){
      float a=atan(vLocalPos.x,vLocalPos.z);
      vec2 bark=vec2(a*9.5+1.7*pitted,vLocalPos.y*5.2);
      float fibre=fbm(vec2(a*48.+.65*sin(a*7.+vLocalPos.y*3.),vLocalPos.y*3.4));
      float cleft=smoothstep(.43,.80,ridgeFbm(bark));
      float charred=smoothstep(.24,.40,vLocalPos.y)+.4*(1.-smoothstep(.0,.075,vLocalPos.y));
      vec3 wood=mix(vec3(.148,.079,.040),vec3(.038,.031,.029),clamp(cleft*.77+charred*.49,0.,1.));
      col=wood*(vec3(.32,.32,.35)+vec3(1.76,.99,.57)*wall*visible*firePow);
      col*=(.66+.48*fibre)*(.67+.33*smoothstep(.012,.14,vLocalPos.y));
    }
  }

  if(stage>=5){
    float facing=abs(vTopMask-1.)<.25?.36:(vTopMask>1.5?.14:.43);
    vec3 banks=forgeLight(vWorldPos,N,uCamPos,.95);
    col+=banks*facing*(1.-.56*cool);
    if(vTopMask<.5)col+=workLight(vWorldPos,N,V,.88)*.24;
    if(vTopMask<.5){
      float oxidized=fbm(vec2(ap.y*23.,vLocalPos.y*46.)+.78*pitted);
      vec3 scale=mix(vec3(.54,.56,.58),vec3(.98,.94,.87),smoothstep(.24,.74,oxidized));
      col=col*scale+vec3(.018,.029,.045)*visible;
    }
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
uniform vec4 uSections[58],uShapes[58];
uniform float uLevel, uTime;
flat out float vFallSeed;

out vec3 vWorldPos;
out vec3 vNorm;
out vec2 vUv;
out float vOpen;

void main() {
  vec4 segment=uSections[gl_InstanceID], shape=uShapes[gl_InstanceID];
  float a=aTube.x,v=aTube.y;
  if(shape.y<=-2.){
    vec2 bearing=vec2(cos(shape.w),sin(shape.w));
    vec2 side=vec2(-bearing.y,bearing.x);
    float span=-shape.y-2.,age=shape.z,seed=dot(segment.xy,vec2(.81,1.35));
    float swirl=sin(9.*v+seed-3.*age);
    float ridge=cos(3.*a+v*6.+seed)+.38*sin(5.*a-9.*v+age);
    float neck=exp(-pow(abs(v-.73)*7.,2.))*smoothstep(.48,1.,age);
    float bulb=exp(-pow(abs(v-.94)*12.,2.))*(1.-smoothstep(.96,1.02,age));
    float body=(1.-.65*v+.43*bulb)*(1.-.84*neck);
    float r=shape.x*body*(1.+.18*ridge+.14*swirl)*sqrt(max(0.,1.-pow(v,24.)));
    vec2 center=segment.xy+bearing*span*v*v+side*(1.-v)*v*swirl*shape.x*2.;
    vec2 normal=side*aTube.z+bearing*aTube.w;
    vec2 p=center+r*(side*aTube.z+bearing*aTube.w*.74);
    vWorldPos=vec3(p.x,mix(segment.z,segment.w,v),p.y);
    vNorm=normalize(vec3(normal.x,.16+.49*bulb-.25*swirl,normal.y));
    vUv=vec2(a/6.2831853,v);vOpen=1.;vFallSeed=seed;
    gl_Position=uViewProj*vec4(vWorldPos,1.);
    return;
  }
  if(shape.y<0.){
    float age=shape.z,seed=shape.w;
    float fold=cos(3.*a+v*5.-3.2*age+seed)+.48*sin(5.*a-v*7.+seed);
    float taper=sqrt(max(0.,1.-v*v));
    float radius=shape.x*taper*(1.-.40*v+.18*fold);
    vec2 lean=shape.x*v*v*vec2(sin(seed+age*1.6),cos(seed-.8*age))*.63;
    float h=v+.09*v*v*taper*fold;
    vWorldPos=vec3(segment.x+lean.x+aTube.z*radius,
      mix(segment.z,segment.w,h),segment.y+lean.y+aTube.w*radius*.82);
    vNorm=normalize(vec3(aTube.z-.21*sin(a*3.+seed),.18+.63*v,aTube.w/.82));
    vUv=vec2(a/6.2831853,v);vOpen=1.;vFallSeed=seed;
    gl_Position=uViewProj*vec4(vWorldPos,1.);
    return;
  }
  float fold=sin(v*8.6+shape.w-2.7*shape.z);
  float shear=sin(3.*a+5.4*v+shape.w)+.5*sin(5.*a-9.*v-shape.z);
  float r=shape.x*(1.+.117*shear);
  vec2 tilt;
  float ny;
  if(shape.y>1.5){
    r*=sqrt(max(0.,1.-v*v))*(.29+1.12*pow(1.-v,3.)+.11*fold+.21*smoothstep(.72,.93,v));
    tilt=shape.x*v*vec2(.19*fold,.22*sin(shape.w+v*4.));
    ny=-v;
  }else if(shape.y>.5){
    float neck=1.-.961*smoothstep(.43,1.,shape.z)*exp(-pow(abs(v-.44-.076*shape.z)*6.,2.));
    float bulb=sqrt(max(0.,1.-pow(abs(v-.784)/.216,2.)));
    float throat=(.41+.11*fold)*(1.-smoothstep(.59,.87,v));
    r*=(1.21*pow(1.-v,4.)+throat+bulb*(.52+.22*shape.z))*neck;
    tilt=shape.x*(vec2(.18,-.12)*smoothstep(.02,.78,v)+vec2(.145,.065)*fold*sin(3.14159*v));
    ny=.77-v*1.21;
  }else{
    float bead=sqrt(max(0.,1.-pow(abs(2.*v-1.),2.)));
    float open=smoothstep(.025,.43,shape.z);
    float tumble=shape.w*2.39+shape.z*(3.8+1.4*sin(shape.w));
    vec2 axis=vec2(cos(tumble),sin(tumble));
    float waist=exp(-pow(abs(v-.34-.052*fold)*8.,2.));
    float tail=(1.-open)*(1.-smoothstep(.15,.55,v));
    float mode=cos(2.*a-tumble+3.1*v)*sin(shape.z*8.6+shape.w+.6);
    float cap=.78+.18*fold+.27*mode+.18*sin(3.*a+7.*v+tumble);
    r*=bead*(cap+.22*smoothstep(.57,.84,v))*(1.-.64*tail)*(1.-.54*waist*(1.-open));
    tilt=shape.x*(axis*(.32*sin(5.1*v+shape.z*6.)*bead+.76*tail-.19)
        +vec2(-axis.y,axis.x)*(.42-v)*sin(shape.z*7.4+shape.w));
    ny=1.-2.*v;
  }
  float wrinkle=shape.x*v*(1.-v)*(.93*sin(2.*a+shape.z*6.+shape.w)+.72*shear);
  vWorldPos=vec3(segment.x+tilt.x+aTube.z*r,mix(segment.z,segment.w,v)+wrinkle,segment.y+tilt.y+aTube.w*r*.83);
  vNorm=normalize(vec3(aTube.z,ny,aTube.w/.83));
  vUv=vec2(a/6.2831853,v);vOpen=1.;vFallSeed=shape.w;
  gl_Position = uViewProj * vec4(vWorldPos, 1.0);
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
uniform float uTime, uSplitX, uLevel, uErupt;
flat in float vFallSeed;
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
  vec2 flowUv = vec2(vUv.x * 3.5 + vFallSeed + vUv.y * 0.8, vUv.y * 6.5 - uTime * 2.1);
  float n1 = fbm(flowUv);
  float crustStreak = ridgeFbm(flowUv * 1.9 + vec2(0.0, -uTime * 1.4));

  float braid=ridgeFbm(vec2(vUv.x*15.+vFallSeed,vUv.y*5.-uTime*1.5));
  float temp=.47+.21*ndv+.43*n1+.34*braid-.56*crustStreak;
  temp += smoothstep(0.86, 1.0, vUv.y) * 0.35;

  vec3 col=magmaBlackbody(clamp(temp,.07,1.32));
  float rind=smoothstep(.37,.70,crustStreak+.16*n1)*(.46+.40*vUv.y);
  float chill=ridgeFbm(vec2(vUv.x*20.+vFallSeed+1.7*n1,vUv.y*7.-uTime*.68));
  float fissure=smoothstep(.44,.67,chill+.14*n1)*(1.-rind);
  float veil=smoothstep(.31,.77,.42*n1+.42*crustStreak+.16*chill);
  vec3 skin=vec3(.056,.013,.008)*(.63+braid)+vec3(.16,.041,.009)*pow(1.-ndv,2.);
  col=mix(col,skin,clamp(.68*rind+.45*veil,0.,.87))*smoothstep(0.,.15,vOpen);
  col+=magmaBlackbody(1.19)*fissure*(.35+.48*ndv);
  col+=vec3(.49,.075,.008)*pow(1.-ndv,3.)*braid;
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

// A sheet has one ballistic centre and a curved cross-section in a world-space frame.
// Columns stay welded until a tear reaches them. The upper strips then slip and rotate.
vec3 curtainPoint(vec2 uv, float column, float seconds) {
  float phase=clamp(seconds/aVelLife.w,0.,1.), seed=aMeta.y;
  vec2 dir=normalize(aVelLife.xz+vec2(.0001));
  vec3 radial=vec3(dir.x,0.,dir.y), across=vec3(-dir.y,0.,dir.x);
  float x=uv.x*2.-1., y=uv.y;
  float tear=smoothstep(.35+.12*seed,.79,phase)*smoothstep(.26,.85,y);
  float slip=sin(column*2.37+seed*9.);
  float spread=smoothstep(0.,.20,phase);
  float width=aMeta.x*(.20+.80*spread);
  float crest=sin(uv.x*8.+seed*21.)+.42*cos(uv.x*18.+seed*8.);
  float tangential=x*(.73+.38*y)+tear*(.18*(column-1.5)+.07*slip);
  float along=.35*x*x+.48*y*y*sin(phase*4.7+seed*2.)+.20*y*crest+tear*slip*.72;
  float altitude=(y-.36)*(1.26+.54*spread)+y*y*(.31*crest-.84*phase)+tear*slip*.38;
  float rootDrag=(1.-smoothstep(.04,.72,y))*(1.-smoothstep(.18,.56,phase));
  vec3 travel=aVelLife.xyz*seconds+vec3(0.,-9.75*seconds*seconds,0.);
  return aOrigTime.xyz+travel*(1.-.72*rootDrag)
       +width*(across*tangential+radial*along+vec3(0.,altitude,0.));
}
void main() {
  float age = uTime - aOrigTime.w;
  float life = aVelLife.w;
  bool lands=aMeta.w<0.;
  float end=lands?(floor(-aMeta.w)-1.)/1024.:life;
  float warmth=lands?4.*fract(-aMeta.w):aMeta.w;
  if (life <= 0.001 || age < 0.0 || age >= end) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float age01 = min(.995,age / (lands?max(.01,end):life));
  float kind = aMeta.z;
  bool rimDrop=kind>.5 && kind<.9;
  float grav = rimDrop ? -12. : (kind > 1.5 ? -14.5 : -19.5);

  vec3 pos = aOrigTime.xyz + aVelLife.xyz * age + vec3(0.0, 0.5 * grav * age * age, 0.0);
  if (kind >= 0. && kind < 1.5 && pos.y < uLevel - 1.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  if(kind<-.5){
    float piece=-1.-kind;
    vAge01=age01; vSeed=aMeta.y; vHeat=warmth;
    vec2 cell=vec2(mod(piece,4.),floor(piece/4.));
    vUv=(cell+aQuad.zw)/vec2(4.,2.);
    vWorldPos=curtainPoint(vUv,cell.x,age);
    vKind=lands?-2.:-1.;
    float distanceToEye=length(vWorldPos-uCamPos);
    vCamFade=lands?smoothstep(.35*aMeta.x,.95*aMeta.x,distanceToEye):smoothstep(7.5,14.5,distanceToEye);
    gl_Position=uViewProj*vec4(vWorldPos,1.);
    return;
  }

  // Smooth near-camera cull/fade so giant magma sheets & droplets never photobomb the lens!
  float camDist = length(pos - uCamPos);
  float camFade = (kind > 1.5 || rimDrop || lands)
    ? smoothstep(max(.30,.35*aMeta.x),max(.90,.95*aMeta.x),camDist)
    : smoothstep(7.5,14.5,camDist);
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

  float env = smoothstep(0.0, 0.07, age01) * (lands?1.:(1.0 - smoothstep(0.72, 1.0, age01)));
  float sz = aMeta.x * env;
  float stretch = kind>2.5 ? .55+abs(sin(age*19.+aMeta.y*26.)) : (kind > 1.5)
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
  vHeat = warmth;
  vCamFade = camFade;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

// Accumulate optical thickness additively. Transmittance then multiplies exactly
// irrespective of instance order. Scattered colour is an optical-depth weighted approximation.
const TRANSPARENT_LAYER = `
uniform int uAccumulate;
uniform sampler2D uMedia, uOpaqueDepth;
void accumulateLayer(inout vec4 color,vec2 uv,float viewZ){
  if(uAccumulate==0)return;
  float depth=texture(uOpaqueDepth,uv).r;
  float opaqueZ=(.22*220.)/(220.-depth*(220.-.22));
  vec4 medium=texture(uMedia,uv);
  float nearT=pow(clamp(medium.a,.0001,1.),clamp(viewZ/max(.22,opaqueZ),0.,1.));
  vec3 illumination=medium.rgb*(1.-nearT)/max(.0001,1.-medium.a);
  float thickness=-log(max(.004,1.-clamp(color.a,0.,1.)));
  color=vec4((illumination+nearT*color.rgb)*thickness,thickness);
}
`;
const AIR_FILTER = `
uniform sampler2D uAir;
vec4 sampleAir(vec2 uv) {
  vec2 texels=vec2(textureSize(uAir,0));
  vec2 xy=uv*texels-.5, f=fract(xy);
  float z=texture(uDepth,uv).r;
  vec4 air=vec4(0.); float total=0.;
  for(int j=0;j<4;j++){
    vec2 off=vec2(j&1,j>>1);
    vec2 sampleUv=(floor(xy)+off+.5)/texels;
    float z2=texture(uDepth,sampleUv).r;
    vec2 weight=mix(1.-f,f,off);
    float w=weight.x*weight.y/(1.+3500.*abs(z-z2));
    air+=texture(uAir,sampleUv)*w;total+=w;
  }
  return air/max(total,.000001);
}
`;
export const LAYERS_FS=`#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uDepth, uLayers;
uniform int uStageLeft,uStageRight;
uniform float uSplitX;
${AIR_FILTER}
void main(){
  int stage=vUv.x<uSplitX?uStageLeft:uStageRight;
  if(stage<4){outColor=vec4(0,0,0,1);return;}
  vec4 air=sampleAir(vUv), layers=texture(uLayers,vUv);
  float through=exp(-layers.a);
  vec3 color=layers.rgb/max(.0001,layers.a);
  outColor=vec4((1.-through)*color+through*air.rgb,through*air.a);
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

${TRANSPARENT_LAYER}
void shadeParticle() {
  float sx = gl_FragCoord.x / max(uRes.x, 1.0);
  int stage = sx < uSplitX ? uStageLeft : uStageRight;
  if (stage < 5) discard;

  vec2 p = vUv * 2.0 - 1.0;

  if(vKind>2.5){
    float edge=abs(p.x+.27*p.y)+.65*abs(p.y);
    if(edge>1.)discard;
    float core=exp(-6.*vAge01)*vHeat;
    vec3 scale=mix(vec3(.038,.019,.012),magmaBlackbody(.92),core);
    outColor=vec4(scale,(1.-smoothstep(.68,1.,edge))*vCamFade);
    return;
  }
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
    if (vKind<.67) {
      // A folded clot tumbles away from the liquid film. The low-frequency
      // outline survives at distance; the thinner incandescent folds cool first.
      if(vWorldPos.y<uLevel-.12)discard;
      float spin=(vSeed-.5)*4.8*vAge01+.62*sin(vSeed*15.);
      vec2 uv=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*p;
      float broad=vnoise(uv*2.7+vSeed*17.);
      float knot=fbm(uv*4.+broad+vSeed*13.);
      float dist=length(uv*vec2(1.05,.91))+.57*(broad-.5)+.22*(knot-.5);
      if(dist>.86)discard;
      float exposed=smoothstep(.35,.68,knot+.30*broad);
      float heat=vHeat*(.59+.42*exposed)-.33*vAge01-.19*smoothstep(.52,.87,dist);
      vec3 col=magmaBlackbody(heat)*(.27+.66*exposed);
      col=applyVolcanoFog(col,vWorldPos,uCamPos,uLevel,uErupt,uCym.w,stage);
      outColor=vec4(col,(1.-smoothstep(.72,.86,dist))*vCamFade);return;
    }
    if(vWorldPos.y<uLevel-.25)discard;
    vec2 q = p;
    q.x *= 1.1 + 0.35 * q.y;
    float wobble = (fbm(vUv * 5.2 + vSeed * 17.0) - 0.5) * 0.38;
    float d = length(q) + wobble;
    if (d > 0.68) discard;
    float alpha = (1.-smoothstep(.36,.68,d)) * vCamFade;

    float darkChance = smoothstep(0.32, 0.85, vSeed) * smoothstep(0.14, 0.62, vAge01);
    float edgeDark = smoothstep(0.24, 0.64, d);
    float temp = mix(1.18, 0.14, vAge01 * 0.72 + darkChance * 0.62) * vHeat - edgeDark * 0.36;
    vec3 col = magmaBlackbody(temp);
    float crustMask = (1.-smoothstep(.12,.36,temp));
    col = mix(col, vec3(0.020, 0.006, 0.003), crustMask * 0.90);
    col = applyVolcanoFog(col, vWorldPos, uCamPos, uLevel, uErupt, uCym.w, stage);
    outColor = vec4(col, alpha);
    return;
  }

  if(vKind<-.5){
    if(vWorldPos.y<uLevel-.25 || vCamFade<=.005)discard;
    vec2 uv=vUv, sheetOffset=vec2(vSeed*21.7,vSeed*9.3);
    vec2 shear=vec2(uv.x+.16*sin(uv.y*6.+vSeed*9.)+.11*uv.y,uv.y);
    float fold=vnoise(shear*vec2(7.,2.8)+sheetOffset);
    float grain=vnoise(shear*vec2(21.,11.)+sheetOffset+fold);
    float thread=vnoise(shear*vec2(46.,15.)+3.*grain);
    float top=.60+.27*fold+.13*grain+.07*sin(uv.x*12.+vSeed*18.);
    float bottom=.085+.15*grain+.055*sin(uv.x*9.+vSeed*22.);
    float halfWidth=.17+.23*sin(uv.y*3.)+.15*(fold-.4);
    float bound=min(halfWidth-abs(shear.x-.54),min(top-uv.y,uv.y-bottom));
    float strain=smoothstep(.13,.84,vAge01);
    float edge=bound+.046*(grain-.5);
    // Material-locked pinholes expand and coalesce. Liquid collects at their rims.
    for(int i=0;i<4;i++){
      vec2 rnd=hash22(vec2(float(i)+.13,vSeed*97.));
      vec2 centre=vec2(.16+.22*float(i)+.09*(rnd.x-.5),.31+.44*rnd.y);
      vec2 delta=(shear-centre)*vec2(1.35,.96-.38*strain);
      float radius=max(0.,strain-.20*rnd.x)*(.12+.16*rnd.y);
      edge=min(edge,length(delta)-radius+.095*(fold-.5)+.068*(grain-.5));
    }
    // Bridges persist across the opening after the film withdraws, then pinch apart.
    float fibers=shear.x*(26.+5.*vSeed)+fold*1.35+.24*sin(uv.y*15.+vSeed*7.);
    float strand=(.5-abs(fract(fibers)-.5))-.46;
    float bridge=min(strand/(26.+5.*vSeed),min(edge+.066*strain,bound+.028));
    // Thinner side ligaments feed a bead and lose continuity before the parent film.
    float split=.22+.24*fract(vSeed*7.+floor(fibers)*.31);
    bridge=min(bridge,mix(.08,.021*cos(uv.y*26.+vSeed*8.),smoothstep(split,split+.38,strain)));
    bridge=min(bridge,.085*(thread+.30-.87*strain));
    edge=max(edge,bridge);
    float aa=max(.001,fwidth(edge));
    if(edge < -aa)discard;
    float cover=smoothstep(-aa,aa,edge);
    float rim=(1.-smoothstep(.002,.021+aa,edge))*(.36+.64*grain);
    float film=clamp(.08+.68*fold+.35*grain+.17*thread+.27*rim-.38*strain,.03,1.);
    float temp=(.15+.76*film+.19*rim+.17*thread)*vHeat-.36*strain;
    vec3 sheet=magmaBlackbody(clamp(temp,.08,1.26));
    sheet*=.37+.53*film;
    sheet=mix(vec3(.060,.012,.006),sheet,smoothstep(.16,.66,film+.12*rim));
    sheet=applyVolcanoFog(sheet,vWorldPos,uCamPos,uLevel,uErupt,uCym.w,stage);
    float lifetime=smoothstep(0.,.04,vAge01)*(vKind< -1.5?1.:(1.-smoothstep(.77,1.,vAge01)));
    outColor=vec4(sheet,cover*(.38+.52*film)*lifetime*vCamFade);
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
void main(){
  shadeParticle();
  accumulateLayer(outColor,gl_FragCoord.xy/uRes,1./gl_FragCoord.w);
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
out vec3 vCenter;
out vec2 vRotation;
uniform vec3 uGust;
${GUST_ORIGIN}
uniform vec4 uFalls[2];

void main() {
  float seed = aData1.x;
  float spd = aData1.y;
  float kind = aData1.z;
  float riseH = aData1.w;

  float t = fract(uTime * spd + seed);
  vec3 wp = aData0.xyz;

  if (kind < 0.5) {
    if(gl_InstanceID<6 && uFalls[gl_InstanceID%2].z>.10)wp.xz=uFalls[gl_InstanceID%2].xy+vec2(sin(seed*52.),cos(seed*42.))*.65;
    bool atVent=gl_InstanceID>=21 && gl_InstanceID<35;
    wp.y = uLevel + 0.8 + t * riseH;
    wp.x += sin(uTime * 0.32 + seed * 19.0 + t * 2.5) * (2.5 + t * 3.0);
    wp.z += cos(uTime * 0.28 + seed * 27.0 + t * 2.1) * (2.5 + t * 3.0);
    float sz = aData0.w * (0.7 + t * 1.1) * (1.0 + 0.22 * uErupt);
    // Keep puffs local to their own vent as successive plumes ignite;
    // the half-resolution gas pass already supplies the surrounding haze.
    if(atVent)sz=min(sz,.19*max(0.,(uViewProj*vec4(wp,1.)).w));
    float rot = seed * 6.283 + uTime * (0.07 + fract(seed * 7.3) * 0.1) * (seed > 0.5 ? 1.0 : -1.0);
    float ca = cos(rot), sa = sin(rot);
    vec2 q = vec2(aQuad.x * ca - aQuad.y * sa, aQuad.x * sa + aQuad.y * ca) * sz;
    vCenter=wp;vRotation=vec2(ca,sa);
    wp += uCamRight * q.x + uCamUp * q.y;
  } else {
    wp.y = uLevel + 0.5 + t * riseH;
    wp.x += sin(uTime * (1.5 + fract(seed * 5.1)) + seed * 31.0) * 1.5;
    wp.z += cos(uTime * 1.2 + seed * 17.0) * 1.4;
    if(aData1.z>1.5){
      // Forge embers drift through the working area before the pressure front arrives.
      wp=aData0.xyz+vec3(.095*sin(uTime*1.7+seed*22.),(t-.5)*.62,.08*cos(uTime+seed*15.));
    }
    if(uGust.y>0. && uGust.x<1.30){
      vec3 delta=wp-gustOrigin;
      float r=length(delta.xz), passed=uGust.x-r/(6.8*sqrt(uGust.y));
      float gust=smoothstep(0.,.13,passed)*(1.-smoothstep(.24,1.30,uGust.x));
      gust*=exp(-r*.64-abs(delta.y-.13)*3.)*uGust.y;
      wp+=gust*vec3(delta.x/(r+.04),.19+.38*seed,delta.z/(r+.04));
    }
    float sz = aData0.w * (0.65 + 0.55 * sin(uTime * 8.0 + seed * 40.0));
    vCenter=wp;vRotation=vec2(1,0);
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
in vec3 vCenter;
in vec2 vRotation;
uniform vec3 uCamRight,uCamUp,uCamPos;
${FORGE_LIGHT}
uniform sampler2D uPositive,uNegative;
vec2 atlasUv(float frame,vec2 uv){
  return (vec2(mod(frame,4.),floor(frame/4.))+(clamp(uv,0.,1.)*31.+.5)/32.)/vec2(4.,2.);
}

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

${TRANSPARENT_LAYER}
void shadeParticle() {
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
  float frame=fract(vSeed+uTime*.22)*8.;
  vec2 uv0=atlasUv(floor(frame),vUv), uv1=atlasUv(mod(floor(frame)+1.,8.),vUv);
  vec4 front=mix(texture(uPositive,uv0),texture(uPositive,uv1),fract(frame));
  vec3 back=mix(texture(uNegative,uv0).rgb,texture(uNegative,uv1).rgb,fract(frame));
  float nearHeat=0.;
  vec3 incident=normalize(vec3(-vCenter.x*.14,-max(.15,vHeight),-vCenter.z*.14))*.24;
  for(int i=0;i<8;i++){
    vec4 source=forgeSource(i);
    float flux=irradiance(i,vCenter,source);
    nearHeat+=flux;
    incident+=flux*normalize(source.xyz-vCenter+vec3(0,.0001,0));
  }
  vec3 direction=normalize(incident+vec3(0,-.0001,0));
  vec3 L=vec3(dot(direction,uCamRight),dot(direction,uCamUp),dot(direction,normalize(uCamPos-vCenter)));
  L.xy=mat2(vRotation.x,-vRotation.y,vRotation.y,vRotation.x)*L.xy;
  vec3 weights=L*L;
  float lit=dot(weights,mix(front.rgb,back,step(vec3(0),L)));
  float alpha=front.a*env*depthFade*smoothstep(3.,11.,vViewZ)*.19;
  if(alpha<.003)discard;
  float bounce=exp(-max(vHeight,0.)*.095)*(1.-.84*cool);
  vec3 col=vec3(.031,.020,.023)+vec3(.74,.162,.030)*lit*(bounce+nearHeat);
  outColor = vec4(col, alpha);
}
void main(){
  shadeParticle();
  accumulateLayer(outColor,gl_FragCoord.xy/uRes,vViewZ);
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
uniform int uResolved;
uniform vec4 uContact,uTongue,uLeak;
uniform float uLevel;
${CAMERA_RAY}
${IMPACT_AIR}
${AIR_FILTER}
uniform float uHaze;
uniform vec3 uFocusPoint;
uniform vec4 uVent;
// Closest approach in an ellipsoid elongated along the rising hot column.
// Evaluate the curls in world space so they remain anchored as the camera moves.
vec2 bendColumn(vec3 ray,float limit,vec4 src,float radius,float height){
  if(src.w<=.015)return vec2(0);
  vec3 center=src.xyz+vec3(0.,height*.52,0.);
  vec3 scale=vec3(radius,height*.59,radius);
  vec3 origin=(uEye-center)/scale, dir=ray/scale;
  float t=clamp(-dot(origin,dir)/max(dot(dir,dir),.0001),0.,limit);
  vec3 local=origin+dir*t;
  float weight=exp(-2.6*dot(local,local))*smoothstep(0.,radius,limit-t)*src.w;
  vec3 world=uEye+ray*t;
  vec2 q=vec2(dot(world.xz,vec2(.86,.50))/radius,(world.y-uTime*(.71+radius*.42))/radius);
  float eddy=sin(q.y*4.+2.1*sin(q.x*2.7+uTime*1.6));
  float gust=.18+.82*smoothstep(-.40,.75,sin(uTime*2.9+src.x*.7)+.35*sin(q.y*.7));
  return weight*gust*vec2(eddy, .58*cos(q.y*3.1-q.x*2.+eddy));
}
uniform int uStageLeft, uStageRight;

${GLSL_NOISE}

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  int stage = vUv.x < uSplitX ? uStageLeft : uStageRight;
  vec2 uv = vUv;
  float focusLod = 0.;

  if (stage >= 4 && uHeatView < 0.5) {
    vec3 ray=cameraRay(uv);
    float limit=sceneDistance(uv,ray);
    if(stage==7){
      vec3 toAnvil=uFocusPoint-uEye;
      float focus=dot(toAnvil,uForward);
      float close=1.-smoothstep(2.1,4.0,length(toAnvil));
      float z=limit*dot(ray,uForward);
      float coc=max(0.,abs(z-focus)-.105)/max(z,.22)*float(textureSize(uSrc,0).y)*.011*close;
      focusLod=clamp(log2(1.+coc),0.,3.2);
    }
    if(uHaze>.5){
      vec2 bend=bendColumn(ray,limit,uContact,.22,.85)*2.8
               +bendColumn(ray,limit,uTongue,1.14,3.8)*3.1
               +bendColumn(ray,limit,uVent,2.4,8.)*2.7
               +bendColumn(ray,limit,uLeak,.68,2.35)*2.1;
      vec2 interval;float reach;
      if(gustInterval(ray,limit,interval,reach)){
        vec3 deflect=vec3(0);
        float ds=(interval.y-interval.x)/3.;
        for(int j=0;j<3;j++){
          vec3 p=uEye-gustOrigin+ray*(interval.x+(float(j)+.5)*ds);
          vec3 direction=vec3(p.x,.17+uGust.x*.43,p.z)/(length(p.xz)+.38);
          float curl=sin(dot(p,vec3(8.7,14.,4.3))-uGust.x*13.);
          direction.y+=cos(dot(p,vec3(4.,11.,6.))-uGust.x*8.)*.68;
          deflect+=ds*gustField(p,reach)*direction*(.37+.63*curl);
        }
        bend+=vec2(dot(deflect,uRight),dot(deflect,uUp))*8.;
      }
      float lakeT=(uLevel+1.15-uEye.y)/(abs(ray.y)>.001?ray.y:.001);
      if(lakeT>0. && lakeT<limit){
        vec2 p=(uEye+ray*lakeT).xz;
        float gust=smoothstep(.18,.79,vnoise(p*.27+vec2(.17,-.22)*uTime));
        bend+=vec2(sin(p.x*.9+p.y*.46+uTime*3.6),.5*cos(p.y*.77-uTime*2.1))*
          smoothstep(9.,16.,length(p))*exp(-lakeT*.021)*gust*3.2;
      }
      vec2 size=vec2(textureSize(uSrc,0));
      vec2 offset=clamp(bend,vec2(-4.),vec2(4.))*(size.y/360.)/size;
      vec2 shifted=clamp(uv+offset,.001,.999);
      // A closer foreground edge must not bleed into the background through the hot air.
      if(dot(offset,offset)>1e-12 && sceneDistance(shifted,cameraRay(shifted))>=limit-max(.10,limit*.028))uv=shifted;
    }
  }

  vec3 col = textureLod(uSrc, uv, focusLod).rgb;

  // Cleanly thresholded 4-level mip bloom (only HDR molten highlights > 1.15 bleed warmly!)
  if (stage >= 4 && uHeatView < 0.5) {
    vec3 b1 = max(textureLod(uSrc, uv, 1.6).rgb - 1.15, 0.0);
    vec3 b2 = max(textureLod(uSrc, uv, 2.9).rgb - 1.10, 0.0);
    vec3 b3 = max(textureLod(uSrc, uv, 4.3).rgb - 1.05, 0.0);
    vec3 b4 = max(textureLod(uSrc, uv, 5.6).rgb - 1.00, 0.0);
    vec3 bloom = b1 * 0.22 + b2 * 0.26 + b3 * 0.26 + b4 * 0.22;
    col += bloom * (0.30 + 0.18 * uErupt);
  }

  if(stage>=4 && uHeatView<.5 && uResolved==0){
    vec4 air=sampleAir(uv);
    col=air.rgb+col*air.a;
  }
  if (uFlash > 0.001) {
    col += vec3(.34,.080,.016)*uFlash*uFlash;
  }

  col = (uHeatView > 0.5) ? col : aces(col * 0.92);

  // Filmic warm vignette & fine grain
  vec2 d = vUv - 0.5;
  if(stage==7 && uHeatView<.5){
    float lumi=dot(col,vec3(.2126,.7152,.0722));
    float shade=1.-smoothstep(.025,.25,lumi);
    col=col*(1.+.096*(1.-shade)-.19*shade)+vec3(.0006,.0023,.0042)*shade;
  }
  float vig = 1.0 - dot(d, d) * 0.64;
  col *= clamp(vig, 0.45, 1.0);
  float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 231.0) - 0.5)
      * mix(.00055,.0045,smoothstep(.012,.065,col.r));
  col = pow(max(col + grain, 0.0), vec3(1.0 / 2.2));

  if (uSplitX > 0.01 && uSplitX < 0.99) {
    float px = abs(vUv.x - uSplitX) * 1280.0;
    if (px < 1.2) col = mix(col, vec3(1.0, 0.62, 0.22), 0.85);
  }

  outColor = vec4(col, 1.0);
}
`;

export const CONTACT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aRing;
layout(location=1) in vec4 aStart;
layout(location=2) in vec4 aMid;
layout(location=3) in vec4 aEnd;
layout(location=4) in vec4 aMaterial;
uniform mat4 uViewProj;
out vec3 vWorld,vNormal,vParam;
flat out vec3 vMaterial;
flat out float vMetalSkin,vSheetAge;
void main(){
  float t=aRing.x,kind=aMaterial.x;
  vSheetAge=aMaterial.z;
  bool basalt=kind>1.5 && kind<2.5;
  bool deposit=basalt || kind==4.;
  vMetalSkin=deposit?aMid.x:0.;
  if(kind>2.5 && kind<3.5){
    vec2 inland=-aMid.xy, along=vec2(-inland.y,inland.x);
    float span=(2.*t-1.)*aMid.z;
    float env=pow(max(0.,sin(t*3.141593)),.72);
    float turn=atan(aRing.z,aRing.y),edge=.25*sin(2.4*span+aMaterial.y)+.11*sin(span*5.);
    vec2 p=aStart.xz+along*span+inland*(edge+env*aStart.w*(.51+.56*cos(turn)+.38*sin(turn)));
    float rise=env*aMid.w*(.56+.86*sin(turn))-.12;
    vWorld=vec3(p.x,aStart.y+rise,p.y);
    vNormal=normalize(vec3(inland.x*cos(turn),sin(turn),inland.y*cos(turn)));
    vParam=vec3(t,aRing.yz);vMaterial=vec3(kind,aMaterial.y,aEnd.w);
    gl_Position=uViewProj*vec4(vWorld,1.);return;
  }
  if(kind==6.){
    vec3 a=aStart.xyz,b=aMid.xyz,c=aEnd.xyz;
    vec3 mid=mix(mix(a,b,t),mix(b,c,t),t);
    vec3 axis=normalize(mix(b-a,c-b,t)+vec3(.00001,0,0));
    vec3 side=normalize(vec3(-axis.z,0.,axis.x)+vec3(.00001,0,0));
    vec3 up=normalize(cross(side,axis));
    float lane=aRing.y,u=mix(aMaterial.z,aMaterial.w,t);
    float spread=mix(aStart.w,aMid.w,t);
    float curl=sin(u*9.+lane*2.8+aMaterial.y);
    vWorld=mid+side*spread*lane+up*spread*(.28*aRing.z+.21*lane*lane+.10*curl);
    vNormal=normalize(side*.38*lane+up*aRing.z+.06*axis);
    vParam=vec3(u,lane,aRing.z);vMaterial=vec3(kind,aMaterial.y,aEnd.w);
    gl_Position=uViewProj*vec4(vWorld,1.);return;
  }
  // An iron deposit has a straight runout axis, so its midpoint is implicit.
  vec3 midpoint=deposit?(aStart.xyz+aEnd.xyz)*.5:aMid.xyz;
  vec3 ab=mix(aStart.xyz,midpoint,t),bc=mix(midpoint,aEnd.xyz,t);
  vec3 center=mix(ab,bc,t),axis=normalize(bc-ab+vec3(.000001,0,0));
  vec3 ref=vec3(0,1,0);
  if(kind>1.5 && kind<4.5) ref=vec3(aMaterial.z,sqrt(max(.0,1.-dot(aMaterial.zw,aMaterial.zw))),aMaterial.w);
  if(kind==2.25)ref.y=-ref.y;
  if(abs(dot(ref,axis))>.96) ref=vec3(0,0,1);
  vec3 side=normalize(cross(axis,ref)),up=normalize(cross(side,axis));
  float section=sqrt(max(0.,4.*t*(1.-t)));
  float width=aStart.w*section, thick=aMid.w*section;
  if(basalt){
    float lane=aRing.y,seed=aMaterial.y;
    float lobe=.18*sin(9.*t+seed+2.7*lane)+.13*sin(17.*t-seed*.73-3.1*lane);
    width*=.87+lobe;
    thick*=.76+.28*sin(5.*t+seed+lane);
    center+=side*aStart.w*(.14*sin(6.7*t+seed)+.08*sin(15.*t-seed))*section;
  }
  if((kind>3.5 && kind<4.5)){
    float bead=.64+.29*cos(t*17.+aMaterial.y)+.07*sin(t*31.-aMaterial.y);
    width*=bead; thick*=.43+.46*bead;
    center+=side*aStart.w*.16*sin(t*8.+aMaterial.y)*section;
  }
  if(kind>4.5){
    float belly=smoothstep(.35,.8,t)*(1.-smoothstep(.76,1.,t));
    float stem=1.-.84*vSheetAge*exp(-pow((t-.37)*5.,2.));
    width*=stem*(.56+.94*belly);
    thick*=stem*(.56+.94*belly);
  }
  if(kind<.5){
    // Use the launch bearing through the apex. A Frenet frame can flip when
    // a mostly vertical lobe starts to fall.
    vec2 d=aEnd.xz-aStart.xz;
    side=normalize(vec3(-d.y,0.,d.x)+vec3(.00001,0,0));
    up=normalize(cross(side,axis));
    float lane=aRing.y,seed=aMaterial.y,age=vSheetAge;
    float fold=sin(5.*t+seed+lane*2.7),twist=.48*fold+.36*lane;
    vec3 sheetSide=side*cos(twist)+up*sin(twist);
    up=normalize(cross(sheetSide,axis));side=sheetSide;
    float broad=.70+.40*sin(3.9*t+seed*.44)+.18*fold;
    width=aStart.w*broad*(1.-.48*smoothstep(.70,1.,t))*(.86+.25*sin(12.*t+seed+lane));
    thick=aMid.w*(.30+.7*section)*(1.-smoothstep(.76,1.,t));
    float tip=exp(-pow(abs(t-.87)*9.,2.));
    float neck=1.-.59*exp(-pow(abs(t-.67)*8.,2.))*smoothstep(.12,.59,age);
    width*=neck*(1.-.22*tip);
    thick=thick*neck*1.36+aMid.w*tip*(.58+.32*sin(7.*lane+seed));
    // The leading cross-section closes to a folded line of finite width.
    // Neighbouring filaments reach different heights instead of one pointed apex.
    float scallop=.73*(sin(lane*5.7+seed)-sin(seed))
                 +.42*(sin(lane*10.4-seed*.8)-sin(-seed*.8));
    center+=axis*aStart.w*scallop*smoothstep(.38,1.,t)*smoothstep(0.,.26,age);
    center+=up*aStart.w*(.24*lane*lane+.10*sin(7.*lane+5.*t+seed))*section;
    center+=side*aStart.w*.17*sin(8.*t+seed)*section;
  }
  vWorld=center+side*(width*aRing.y)+up*(thick*aRing.z);
  vNormal=normalize(side*aRing.y*max(thick,.001)+up*aRing.z*max(width,.001)+axis*(2.*t-1.)*.02);
  vParam=vec3(t,aRing.yz);vMaterial=vec3(kind,aMaterial.y,aEnd.w);
  gl_Position=uViewProj*vec4(vWorld,1);
}
`;
export const CONTACT_FS = `#version 300 es
precision highp float;
in vec3 vWorld,vNormal,vParam;
flat in vec3 vMaterial;
flat in float vMetalSkin,vSheetAge;
uniform vec2 uRes;
uniform int uStageLeft,uStageRight;
uniform float uSplitX,uHeatView,uTime;
uniform vec3 uCamPos;
out vec4 outColor;
${GLSL_NOISE}
${CREST_LIGHT}
void main(){
  int stage=gl_FragCoord.x/uRes.x<uSplitX?uStageLeft:uStageRight;
  if(stage<5)discard;
  float kind=vMaterial.x,t=vParam.x,heat=vMaterial.z;
  vec3 v=normalize(uCamPos-vWorld);
  float facing=abs(dot(v,normalize(vNormal)));
  if(kind<.5){
    // Material coordinates are shared by both faces: a hole opens right through
    // the film, stays on its parcel and exposes the lake or rock behind it.
    float q=vParam.y,seed=vMaterial.y,age=vSheetAge;
    vec2 uv=vec2(q,t);
    vec2 warped=uv+vec2(.13*sin(8.*t+seed)+.05*sin(q*9.+seed),.025*sin(q*6.+seed));
    float grain=vnoise(warped*vec2(13.,30.)+seed);
    float island=vnoise(warped*vec2(4.7,7.3)+seed*4.);
    float fiber=ridgeFbm(warped*vec2(9.,3.2)+seed*.85);
    float film=.48*island+.30*fiber+.22*grain;
    vec2 cell=warped*vec2(2.2,3.8)+seed;
    vec2 hole=fract(cell)-(.31+.38*hash22(floor(cell)));
    float opening=smoothstep(.28,.65,age)*(.15+.18*island);
    film-=.59*(1.-smoothstep(opening*.48,opening+.025,length(hole)));
    float cut=mix(.11,.39,smoothstep(.12,.52,age))+.80*smoothstep(.57,1.,age)
             +.16*smoothstep(.61,.99,abs(q))+.13*smoothstep(.75,.99,t);
    vec3 across=cross(dFdx(vWorld),dFdy(vWorld));
    vec3 normal=across*inversesqrt(max(dot(across,across),1e-14));
    float strands=ridgeFbm(warped*vec2(24.,3.8)+seed*1.34);
    film+=.24*(strands-.42)*smoothstep(.24,.62,age);
    if(film<cut)discard;
    float rim=1.-smoothstep(0.,.065,film-cut);
    float skin=smoothstep(.40,.68,island+.14*fiber-.12*grain);
    float core=smoothstep(.18,.76,fiber+.22*grain);
    float temp=.68+.41*core+.22*rim-.25*skin-.13*age;
    vec3 rock=vec3(.073,.021,.010)*(.55+.85*grain);
    float underside=.5-.5*dot(faceforward(normal,-v,normal),vec3(.18,.95,.25));
    vec3 molten=magmaBlackbody(temp)*(.28+.40*core+.60*underside+.26*rim);
    vec3 col=mix(molten,rock,skin*(.58+.33*age)*(1.-.85*rim));
    col+=vec3(.28,.067,.012)*pow(1.-facing,3.)*core;
    outColor=vec4(uHeatView>.5?vec3(temp,temp*temp,.1):col,1.);return;
  }
  vec2 grainUv=vec2(t*9.,vParam.y*2.7+vParam.z*.8)+vMaterial.y;

  if(kind>2.5)grainUv+=vWorld.xz*.65;
  float fold=ridgeFbm(grainUv), pores=vnoise(grainUv*4.);
  float skin=smoothstep(.30,.75,fold+.29*pores);
  float temp=heat*(.50+.41*skin+.22*facing);
  if(kind>1.5 && kind<2.5) temp-=.23*abs(vParam.y)+.16*abs(2.*t-1.);
  vec3 stone=vec3(.037,.022,.018)*(.55+.6*pores)+vec3(.10,.037,.012)*pow(1.-facing,3.);
  vec3 col=mix(stone,magmaBlackbody(clamp(temp,.04,1.36)),smoothstep(.14,.66,temp));
  if(kind>1.5 && kind<2.5){
    vec2 uv=vec2(t*2.-1.,vParam.y);
    vec2 p=uv*vec2(2.6,2.1)+vMaterial.y;
    float lump=fbm(p+.48*vec2(vnoise(p*1.7),vnoise(p*2.4+3.1)));
    float ridge=ridgeFbm(p*1.65+.72*lump);
    float margin=smoothstep(.45,1.06,length(uv*vec2(.73,.88))+.26*(lump-.5));
    float interior=smoothstep(.30,.64,lump+.14*ridge)*(1.-.75*margin);
    float seam=smoothstep(.48,.73,ridge+.14*pores)*smoothstep(.19,.62,lump);
    float exposed=mix(vMetalSkin,heat,.32*interior+.52*seam);
    temp=clamp(exposed*(.52+.28*interior+.20*ridge)-.24*margin,0.,1.25);
    vec3 n=faceforward(normalize(vNormal),-v,normalize(vNormal));
    float glint=pow(max(0.,dot(reflect(-v,n),normalize(vec3(.24,.18,-.95)))),14.);
    col=stone*(.14+.24*lump)+vec3(.092,.029,.010)*glint+
        magmaBlackbody(temp)*smoothstep(.19,.81,temp)*(.27+.51*interior+.28*seam);
  }
  if((kind>3.5 && kind<4.5)){
    // Cold iron stays dark between grazing highlights. Only small breaks in the
    // chilled skin expose the hotter material underneath.
    vec3 n=faceforward(normalize(vNormal),-v,normalize(vNormal));
    float lobe=vnoise(vec2(t*27.+vMaterial.y,vParam.y*3.1));
    float crossLip=abs(vParam.y-.35*sin(t*16.+vMaterial.y));
    float fissure=(1.-smoothstep(.035,.22,crossLip))*smoothstep(.49,.74,lobe);
    float exposed=mix(vMetalSkin,heat,fissure);
    temp=clamp(exposed*(.64+.30*lobe)-.11*abs(vParam.y),0.,1.24);
    float glow=smoothstep(.43,1.02,temp);
    vec3 reflection=reflect(-v,n);
    float streak=dot(reflection,normalize(vec3(-.25,.25,-.94)));
    float glint=smoothstep(.91,.993,streak)*smoothstep(.41,.78,lobe);
    float shoulder=smoothstep(.76,.97,streak)*(.19+.55*pores);
    col=vec3(.018,.012,.010)*(.72+.48*pores)+vec3(.84,.34,.086)*glint+vec3(.067,.021,.005)*shoulder
        +vec3(.11,.046,.017)*pow(1.-facing,3.)+magmaBlackbody(temp)*glow*.52+forgeLight(vWorld,n,uCamPos,.88);
  }
  if(kind<1.5 || (kind>2.5 && kind<3.5)){
    float shell=smoothstep(.31,.67,fold+.15*pores);
    float ridges=ridgeFbm(grainUv*2.7+vWorld.xz*.19);
    shell*=.50+.50*smoothstep(.22,.72,ridges);
    col=mix(vec3(.091,.018,.009)*(1.+pores),col,shell);
    col*=.40+.40*facing;
    col+=vec3(.43,.090,.016)*pow(1.-facing,3.)*skin;
    if(kind>.5 && kind<1.5)col=mix(vec3(.32,.058,.013),col,.7);
  }
  if(kind==6.){
    float fold=ridgeFbm(vWorld.xz*.78+vec2(.12*uTime,-.04*uTime)+vWorld.y*.3);
    float vein=smoothstep(.39,.73,fold+.20*pores);
    float skin=smoothstep(.28,.82,fold+.14*abs(vParam.y)-.10*vParam.z);
    temp=heat*(.51+.40*vein+.17*(1.-abs(vParam.y)));
    col=mix(magmaBlackbody(temp)*(.62+.31*vein),stone,.65*skin);
  }
  if(kind==5.){
    float core=smoothstep(.19,.85,t)*(1.-.32*pores);
    col=mix(stone,magmaBlackbody(heat*(.59+.40*core))*(.60+.35*facing),
            smoothstep(.44,.94,heat)*(.27+.67*core));
  }
  if(uHeatView>.5)col=vec3(temp,temp*temp,.10);
  outColor=vec4(col,1);
}
`;
