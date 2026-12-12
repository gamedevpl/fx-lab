import { ANVIL_FACE, SOLID_WAVE } from "./impact-wave.js?v=2";
import { FORGE_LIGHT } from "./forge-light.js?v=12";

// Tileable noise is resident on the GPU. Density and light move through it in world space.
export function airNoise(size = 32) {
  let seed = 3391;
  const tile = new Uint8Array(size ** 3);
  const field = new Float32Array(size ** 3);
  for (const cells of [4, 8, 16]) {
    const lattice = new Float32Array(cells ** 3);
    for (let i = 0; i < lattice.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      lattice[i] = seed / 4294967296;
    }
    const at = (x, y, z) =>
      lattice[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    for (let z = 0; z < size; z++)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const p = [x, y, z].map((v) => (v * cells) / size),
            base = p.map(Math.floor),
            f = p.map((v, i) => {
              const a = v - base[i];
              return a * a * (3 - 2 * a);
            });
          let n = 0;
          for (let k = 0; k < 8; k++) {
            const dx = k & 1,
              dy = (k >> 1) & 1,
              dz = (k >> 2) & 1;
            n +=
              at(base[0] + dx, base[1] + dy, base[2] + dz) *
              (dx ? f[0] : 1 - f[0]) *
              (dy ? f[1] : 1 - f[1]) *
              (dz ? f[2] : 1 - f[2]);
          }
          field[(z * size + y) * size + x] += (n * (4 / cells)) / 1.75;
        }
  }
  for (let i = 0; i < tile.length; i++) tile[i] = Math.round(field[i] * 255);
  return tile;
}

export const CAMERA_RAY = `
uniform vec3 uEye, uRight, uUp, uForward;
uniform vec2 uLens;
uniform sampler2D uDepth;
vec3 cameraRay(vec2 uv) {return normalize(uForward+(uv.x*2.-1.)*uRight*uLens.x+(uv.y*2.-1.)*uUp*uLens.y);}
float sceneDistance(vec2 uv,vec3 ray) {
  float depth=texture(uDepth,uv).r;
  return (.22*220.)/(220.-depth*(220.-.22))/max(.05,dot(ray,uForward));
}
`;

// The contact point is shared with the camera, sparks and anvil surface.

export const GUST_ORIGIN = `const vec3 gustOrigin=vec3(${ANVIL_FACE.map(n=>n.toFixed(3)).join(",")});`;

// Bound the extra samples to the air above the struck billet and clip them at
// the first opaque surface. Both optics and dust use this same moving field.
export const IMPACT_AIR = `
${GUST_ORIGIN}
uniform vec3 uGust; // seconds from contact, strike strength, azimuth
bool gustInterval(vec3 ray,float limit,out vec2 interval,out float reach){
  if(uGust.y<=0. || uGust.x>=1.30)return false;
  reach=(1.-exp(-3.1*uGust.x))*sqrt(uGust.y);
  float radius=.28+reach*3.1;
  vec3 axes=vec3(radius,.16+.52*reach+.55*uGust.x,radius);
  vec3 o=(uEye-gustOrigin-vec3(0.,.11+.30*uGust.x,0.))/axes,d=ray/axes;
  float inv=1./dot(d,d),mid=-dot(o,d)*inv;
  vec3 closest=o+mid*d;
  float disc=1.-dot(closest,closest);
  if(disc<=0.)return false;
  float halfSpan=sqrt(disc*inv);
  interval=vec2(max(0.,mid-halfSpan),min(limit,mid+halfSpan));
  return interval.y>interval.x;
}
float gustField(vec3 p,float reach){
  vec2 axis=vec2(cos(uGust.z),sin(uGust.z)),side=vec2(-axis.y,axis.x);
  float along=dot(p.xz,axis),across=dot(p.xz,side);
  float r=length(p.xz);
  // Roll off the edges of the face in two unequal streams. The wake broadens
  // and lifts while the low sheet at the point of contact clears.
  float bend=.22*sin(along*2.4-uGust.x*4.+uGust.z)*reach;
  float width=.18+reach*.86;
  vec2 q=vec2((along-.32*reach)/(.29+reach*2.18),(across-bend)/width);
  float rise=.04+.09*r+.36*uGust.x*uGust.x+.10*reach*sin(along*2.2+uGust.z);
  float y=(p.y-rise)/(.060+.19*reach+.20*uGust.x);
  float wake=mix(1.,.26+.74*smoothstep(.04,1.05,r),reach);
  return exp(-1.6*dot(q,q)-y*y)*wake*uGust.y*
      smoothstep(0.,.032,uGust.x)*(1.-smoothstep(.43,1.30,uGust.x));
}
`;

export const AIR_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 outColor;
uniform sampler3D uNoise;
uniform sampler2D uShore,uThermal;
uniform float uHasThermal;
uniform vec4 uVent;
${FORGE_LIGHT}
uniform float uTime,uLevel,uCool;
${CAMERA_RAY}
${IMPACT_AIR}
${SOLID_WAVE}
// Backtrace the airborne ash to the shelf that supplied it. On a descending
// ledge a wisp carries over the lip before it settles onto the next face.
float groundDust(vec3 p,float height){
  vec2 radial=p.xz-waveOrigin.xz;
  float r=length(radial);
  if(r<.48 || r>17. || p.y>9.6 || p.y<max(uLevel,height)-.07)return 0.;
  float at=rockArrival(vec3(p.x,height,p.z));
  float age=uImpactWave.x-at, strength=uImpactWave.y;
  if(age<0. || strength<=0.){age=uImpactWave.z-at;strength=uImpactWave.w;}
  if(age<=0. || age>1.36 || strength<=0.)return 0.;
  vec2 dir=radial/r, crosswind=vec2(-dir.y,dir.x);
  float shear=texture(uNoise,vec3(p.xz*.084,.31)).r;
  vec2 source=p.xz-(dir+crosswind*(shear-.44))*(1.-exp(-3.3*age))*(1.55+1.6*shear);
  float eddy=(shear-.48)*6.+dot(source,vec2(1.26,-.77))-age*5.7;
  source+=(crosswind*sin(eddy)+dir*cos(eddy))*.46*age*exp(-age*1.8);
  float launch=texture(uShore,source/136.+.5).r*40.-12.;
  float upstream=texture(uShore,(source-.58*dir)/136.+.5).r*40.-12.;
  float loose=1.-.73*smoothstep(.22,1.05,abs(upstream-launch));
  if(launch<uLevel+.13)return 0.;
  float spread=.14+.46*age;
  float floorY=max(height,launch-2.65*age*age);
  float layer=(p.y-floorY-.09-age*(.14+.27*shear))/spread;
  vec3 uv=vec3(dot(source,dir)*.35,p.y*.73,dot(source,vec2(.57,.82))*.50);
  float roll=texture(uNoise,uv+vec3(-.28*age,.29*age,.04)).r;
  float grit=texture(uNoise,p*.46+vec3(.16,-.37,.11)*age).r;
  float cover=loose*smoothstep(.34,.67,.65*roll+.35*grit);
  return strength*exp(-1.6*layer*layer)*cover*smoothstep(0.,.11,age)*
    (1.-smoothstep(.36,1.36,age))*(1.-smoothstep(8.,16.,r));
}
float sq(float v){return v*v;}
float plume(vec3 p,vec4 vent,float size){
  vec3 d=p-vent.xyz;
  if(d.y<0. || d.y>18. || vent.w<=.001) return 0.;
  float width=size*(.55+d.y*.12);
  d.xz-=vec2(sin(d.y*.39+uTime*.53),cos(d.y*.28+uTime*.27))*d.y*.105;
  return vent.w*exp(-dot(d.xz,d.xz)/(width*width))*exp(-d.y*.095);
}
void main() {
  vec3 ray=cameraRay(vUv);
  float limit=min(78.,sceneDistance(vUv,ray)), T=1.;
  vec3 scatter=vec3(0);
  // Fixed ray positions prevent noise swimming or periodic slice jumps in free orbit.
  for(int i=0;i<20;i++){
    float a=float(i)/20.,b=float(i+1)/20.;
    float ds=limit*(b*b-a*a), t=limit*.5*(b*b+a*a);
    vec3 p=uEye+ray*t;
    float h=p.y-uLevel, r=length(p.xz);
    float rock=texture(uShore,p.xz/136.+.5).r*40.-12.;
    float air=smoothstep(-.45,.65,p.y-rock);
    float n=texture(uNoise,p*.043+vec3(uTime*.006,-uTime*.024,0)).r;
    float detail=texture(uNoise,p*.115-vec3(.006,.036,.009)*uTime).r;
    float sheet=exp(-abs(h-1.6-n*2.7)*.30)*smoothstep(5.,15.,r);
    float column=plume(p,vec4(uVent.x,uLevel,uVent.z,uVent.w),1.6)
      +plume(p,vec4(farVent.x,uLevel,farVent.z,farVent.w/6.5),2.8);
    float local=0.;
    for(int j=0;j<4;j++)local+=plume(p,uPatches[j],.165)*exp(-max(0.,p.y-uPatches[j].y)*1.9);
    float curl=smoothstep(.22,.73,.68*n+.32*detail);
    vec3 wake=p-gustOrigin;
    wake.xz-=vec2(.38*wake.y+.21*uGust.x,.29*sin(wake.y*2.7+uTime*1.2));
    float rise=wake.y-uGust.x*1.14;
    float fumes=uGust.y*exp(-dot(wake.xz,wake.xz)/(.16+.48*uGust.x)
      -2.4*rise*rise/(.21+uGust.x)-.68*uGust.x)*smoothstep(0.,.11,uGust.x)
      *smoothstep(-.05,.17,wake.y)*(1.-smoothstep(.72,1.3,uGust.x));
    float trail=plume(p,hotLeak,1.25)*smoothstep(1.,8.,h);
    float density=air*(.002+sheet*.067*curl+column*.31*curl+local*.64*curl+
      (.16*trail+.66*fumes)*smoothstep(.24,.74,.5*n+.5*detail));
    vec2 radial=p.xz/max(r,.1);
    float blocker=texture(uShore,(p.xz+radial*3.)/136.+.5).r*40.-12.;
    float visibility=mix(.17,1.,smoothstep(-.6,1.8,p.y-1.1-blocker));
    vec4 pool=(uHasThermal>.5 && h<14.)?texture(uThermal,p.xz/136.+.5):vec4(0);
    float crest=pool.a,bed=pool.b;
    if(crest>.02)crest*=sourceVisibility(p,vec3(p.x,uLevel+pool.r+.15,p.z));
    float light=visibility*exp(-max(h,0.)*.095)*(1.-.78*uCool);
    float inner=column>.04?texture(uNoise,(p-vec3(.3,1.4,.4))*.115-vec3(.006,.036,.009)*uTime).r:0.;
    float selfShade=exp(-column*(1.+inner)*2.1);
    vec3 incoming=vec3(.012,.009,.014)+vec3(.65,.12,.021)*light*(.32+1.15*crest+.95*bed)*selfShade;
    incoming+=vec3(.97,.24,.046)*scatteredForgeLight(p)
      +vec3(.36,.143,.059)*fumes+vec3(.46,.104,.013)*trail;
    float absorb=1.-exp(-density*ds);
    scatter+=T*absorb*incoming; T*=1.-absorb;
  }
  // Extend the distant smoke beyond the active light grid. The depth
  // limit keeps the second rank of cliffs behind the first one.
  float endFog=min(210.,sceneDistance(vUv,ray));
  if(endFog>limit){
    float ds=(endFog-limit)*.25;
    for(int k=0;k<4;k++){
      vec3 p=uEye+ray*(limit+ds*(float(k)+.5));
      float h=max(0.,p.y-uLevel);
      float band=textureLod(uNoise,p*.025-vec3(.008,.015,0)*uTime,0.).r;
      float fire=smoothstep(.27,.75,band)*exp(-.067*h);
      float alpha=1.-exp(-ds*(.0038+.014*fire));
      scatter+=T*alpha*(vec3(.012,.008,.01)+vec3(.64,.16,.022)*fire*(1.-.8*uCool));
      T*=1.-alpha;
    }
  }
  bool sweeping=(uImpactWave.y>0. && uImpactWave.x<2.5) || (uImpactWave.w>0. && uImpactWave.z<2.5);
  if(sweeping){
    vec3 inv=1./(sign(ray+vec3(.0000001))*max(abs(ray),vec3(.00001)));
    vec3 a=(vec3(-16.,uLevel-.1,-15.)-uEye)*inv,b=(vec3(17.,9.5,15.)-uEye)*inv;
    vec3 lo=min(a,b),hi=max(a,b);
    float start=max(0.,max(lo.x,max(lo.y,lo.z))),end=min(limit,min(hi.x,min(hi.y,hi.z)));
    if(end>start){
      float tau=0.;
      for(int j=0;j<16;j++){
        // Concentrate samples near the opaque surface while retaining rays
        // that skim the crest against open air.
        float u=float(j)/16.,v=float(j+1)/16.;
        float ds=(end-start)*(v*v-u*u);
        vec3 p=uEye+ray*(end-(end-start)*.5*(u*u+v*v));
        float bed=texture(uShore,p.xz/136.+.5).r*40.-12.;
        tau+=ds*groundDust(p,bed);
      }
      float opacity=1.-exp(-.90*tau);
      float side=pow(max(0.,dot(ray,normalize(vec3(-.58,.22,-.78)))),2.);
      scatter=mix(scatter,vec3(.194,.126,.086)*(.77+.64*side),opacity);
      T*=1.-opacity;
    }
  }
  vec2 interval;float reach;
  if(gustInterval(ray,limit,interval,reach)){
    float ds=(interval.y-interval.x)/8.;
    vec3 base=uEye-gustOrigin+ray*(interval.x+.5*ds);
    vec3 axis=vec3(cos(uGust.z),0.,sin(uGust.z));
    float opticalDepth=0.,backlit=0.;
    for(int j=0;j<8;j++){
      vec3 p=base+ray*(float(j)*ds);
      vec3 moving=p-.65*reach*axis*tanh(dot(p,axis)*2.)-vec3(0.,.34*uGust.x,0.);
      float rollAngle=dot(moving,axis)*4.3-7.*uGust.x+uGust.z;
      moving+=vec3(axis.z*sin(rollAngle),.68*cos(rollAngle),-axis.x*sin(rollAngle))*.21*reach;
      float coarse=textureLod(uNoise,moving*.42+vec3(.23,uGust.z,.31),0.).r;
      float fine=textureLod(uNoise,moving*1.1+vec3(coarse,.3,-uGust.x*.28),0.).r;
      float roll=smoothstep(.25,.72,coarse*.71+fine*.29);
      float distanceFade=mix(.25,1.,smoothstep(1.7,5.2,length(uEye-gustOrigin)));
      float depth=ds*gustField(p,reach)*(.11+2.35*roll)*distanceFade;
      opticalDepth+=depth;backlit+=depth*roll;
    }
    float opacity=1.-exp(-opticalDepth);
    vec3 tint=mix(vec3(.045,.022,.016),vec3(.34,.115,.038),backlit/max(.0001,opticalDepth));
    scatter=mix(scatter,tint,opacity);
    T*=1.-opacity;
  }
  // Small flame at a fresh contact is integrated analytically to survive the coarse ray spacing.
  for(int i=0;i<4;i++){
  vec4 contact=uPatches[i];
  if(contact.w<=.84)continue;
  float flame=clamp((contact.w-.84)*3.,0.,1.);
  vec3 base=contact.xyz;
  for(int j=0;j<3;j++){
    float q=float(j)/3.;
    vec3 wick=base+vec3(.026*sin(uTime*9.+q*4.)*q,.038+q*.17,.018*cos(uTime*7.)*q);
    float along=clamp(dot(wick-uEye,ray),0.,limit);
    vec3 d=uEye+ray*along-wick;
    float radius=.032*(1.-q*.72);
    float fire=exp(-dot(d,d)/(radius*radius))*smoothstep(-.02,.04,limit-dot(wick-uEye,ray));
    scatter+=vec3(1.12,.235,.026)*fire*flame*(1.-q)*T;
  }
  }
  outColor=vec4(scatter,T);
}
`;

// Integrate optical depth along both signs of each local axis once, then project
// the lit density along the camera axis into an eight-frame smoke flipbook.
export function bakeSmokeLighting(noise) {
  const size = 32,
    plane = size * size,
    volume = plane * size,
    width = size * 4;
  const positive = new Uint8Array(width * size * 2 * 4),
    negative = new Uint8Array(positive.length);
  const fields = Array.from({ length: 6 }, () => new Float32Array(volume));
  const density = new Float32Array(volume);
  const n = (x, y, z) =>
    noise[((z & 31) * 32 + (y & 31)) * 32 + (x & 31)] / 255;
  for (let frame = 0; frame < 8; frame++) {
    const phase = frame * Math.PI * 0.25;
    for (let z = 0; z < size; z++)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const fy = (y - 16) / 15,
            fz = (z - 16) / 15;
          const fx = (x - 16) / 15 - 0.16 * Math.sin(fy * 3 + phase);
          const eddy = n(
            x + Math.round(3 * Math.sin(phase)),
            y + Math.round(4 * Math.cos(phase)),
            z,
          );
          const outline =
            1 - fx * fx * (1.15 + 0.2 * fy) - fy * fy * 1.12 - fz * fz * 1.2;
          density[(z * size + y) * size + x] =
            Math.min(1, Math.max(0, outline + (eddy - 0.53) * 1.32 - 0.22)) *
            eddy *
            0.37;
        }
    for (let axis = 0; axis < 3; axis++) {
      const stride = [1, size, plane][axis];
      const row = [size, 1, 1][axis],
        layer = [plane, plane, size][axis];
      for (let j = 0; j < size; j++)
        for (let k = 0; k < size; k++) {
          let front = 0,
            back = 0;
          for (let i = 0; i < size; i++) {
            const a = k * layer + j * row + i * stride,
              b = k * layer + j * row + (size - 1 - i) * stride;
            fields[axis][a] = Math.exp(-front);
            fields[axis + 3][b] = Math.exp(-back);
            front += density[a];
            back += density[b];
          }
        }
    }
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const sum = [0, 0, 0, 0, 0, 0];
        let trans = 1;
        for (let z = size - 1; z >= 0; z--) {
          const id = (z * size + y) * size + x,
            opacity = 1 - Math.exp(-density[id]);
          for (let d = 0; d < 6; d++) sum[d] += trans * opacity * fields[d][id];
          trans *= 1 - opacity;
        }
        const offset =
          (((frame >> 2) * size + y) * width + (frame % 4) * size + x) * 4;
        for (let k = 0; k < 3; k++) {
          positive[offset + k] = Math.round(
            (255 * sum[k]) / Math.max(1 - trans, 0.001),
          );
          negative[offset + k] = Math.round(
            (255 * sum[k + 3]) / Math.max(1 - trans, 0.001),
          );
        }
        positive[offset + 3] = negative[offset + 3] = Math.round(
          255 * (1 - trans),
        );
      }
  }
  return { positive, negative, width, height: size * 2 };
}
