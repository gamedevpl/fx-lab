import { brushFires, flamePower } from "./wake.js";
import { smoothstep } from "./terrain.js";

// Detail the sub-metre flame front separately from the much larger smoke grid.
// One 4 s loop per pocket with an overlap for continuous scrubbing in either direction.
const W=32, H=48, D=32;
const cells=W*H*D, frames=96;
const sites=brushFires.length+1;

export function fireSites(t) {
  const values = new Float32Array(sites*4);
  brushFires.forEach((s,i)=>values.set([s.x,s.y,s.z,flamePower(s,t)],4*i));
  values.set([-9.6,21.5,-32.8,1.12*smoothstep(8.7,11,t)],4*(sites-1));
  return values;
}

export function bakeFlame() {
  const atlas=new Uint8Array(cells*frames);
  let prev=new Float32Array(cells), next=new Float32Array(cells);
  const sine=Float32Array.from({length:1024},(_,i)=>Math.sin(i*Math.PI/512));
  const wave = i=>sine[i&1023];
  const row = W*H;
  // Backtrace hot gas through shearing updrafts, cooling as it rises.
  for(let f=-28;f<frames;f++) {
    for(let z=1;z<D-1;z++) for(let y=0;y<H-1;y++) {
      const current=f*41-y*19;
      const wind=.24+.72*wave(current+z*28)+.38*wave(y*74+f*29);
      for(let x=1;x<W-1;x++) {
        const i=x+y*W+z*row;
        const u=x-wind-.39*wave(z*106+x*34+current);
        const v=y-1.42-.89*prev[i]-.45*wave(x*69+z*49+current);
        const w=z-.81*wave(x*52-current)-.54*wave(x*103+z*38+y*42-f*60);
        let heat=0;
        if(v>=0 && u>=0 && u<W-1 && w>=0 && w<D-1) {
          const a=u|0,b=v|0,c=w|0;
          const j=a+b*W+c*row, dx=u-a,dy=v-b,dz=w-c;
          const xy=(1-dy)*((1-dx)*prev[j]+dx*prev[j+1])+
                   dy*((1-dx)*prev[j+W]+dx*prev[j+W+1]);
          const k=j+row;
          const far=(1-dy)*((1-dx)*prev[k]+dx*prev[k+1])+
                    dy*((1-dx)*prev[k+W]+dx*prev[k+W+1]);
          heat=(xy+(far-xy)*dz)*.959;
        }
        if(y<4) {
          const dist=z-16-2.2*wave(x*78+f*15);
          const fuel=.81+.32*wave(x*111+f*61)+.22*wave(z*96-f*83)
            -.32*Math.max(0,wave(x*136+f*17));
          heat=Math.max(heat,fuel-(x-14)**2*.008-dist*dist*.051);
        }
        next[i]=heat;
        if(f>=0) atlas[f*cells+i]=Math.min(255,255*heat);
      }
    }
    [prev,next]=[next,prev];
  }
  return atlas;
}

export function uploadFlame(gl) {
  const data=bakeFlame(), texture=gl.createTexture(), target=gl.TEXTURE_3D;
  gl.bindTexture(target,texture);
  gl.texStorage3D(target,1,gl.R8,4*W,4*H,6*D);
  gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  for(let i=0;i<frames;i++) {
    gl.texSubImage3D(target,0,(i%4)*W,((i>>2)%4)*H,(i>>4)*D,W,H,D,
                     gl.RED,gl.UNSIGNED_BYTE,data,i*cells);
  }
  gl.bindTexture(target,null);
  return {texture,vramBytes:data.byteLength};
}

export const fireGLSL = /* glsl */ `
uniform highp sampler3D uFire;
uniform vec4 uFlames[${sites}];

float flameCell(vec3 q, float frame) {
  vec3 tile=vec3(mod(frame,4.),mod(floor(frame/4.),4.),floor(frame/16.));
  vec3 cell=vec3(${W},${H},${D});
  vec3 local=(clamp(q,0.,1.)*(cell-1.)+.5)/cell;
  return textureLod(uFire,(tile+local)/vec3(4.,4.,6.),0.).r;
}
float flamePair(vec3 q, float f) {
  return mix(flameCell(q,floor(f)),flameCell(q,min(95.,floor(f)+1.)),fract(f));
}
vec3 fireRadiance(vec3 ro, vec3 rd, vec3 invRd, float depth, float jitter) {
  vec3 light=vec3(0.);
  for(int i=0;i<${sites};i++) {
    vec4 site=uFlames[i];
    if(site.w<.01 || distance(ro,site.xyz)>175.) continue;
    vec3 size=vec3(3.35,4.1,2.95)*sqrt(site.w);
    vec3 base=site.xyz-vec3(size.x*.5,.62,size.z*.5);
    vec2 span=intersectAABB(ro,invRd,base,base+size);
    float start=max(0.,span.x), stop=min(depth,span.y);
    if(stop<=start) continue;
    float stride=(stop-start)/(uQuality>1.?36.:24.);
    float f=mod(uTime*(17.+mod(float(i)*3.1,6.))+float(i)*29.3,80.);
    float transmission=1.;
    for(int k=0;k<36;k++) {
      float d=start+(float(k)+jitter)*stride;
      if(d>=stop || transmission<.02) break;
      vec3 q=(ro+rd*d-base)/size;
      vec3 p=q*vec3(15.,18.,15.)-vec3(0.,uTime*16.,float(i)*11.);
      float curl=noise3(p)-.5;
      q.x+=curl*.12*q.y;
      q.z+=.09*sin(float(i)*2.1)*(q.x-.5)+.055*curl;
      float heat=flamePair(q,f);
      if(f<16.) heat=mix(flamePair(q,f+80.),heat,smoothstep(0.,16.,f));
      heat+=.22*curl+.145*(noise3(2.4*p)-.5);
      heat*=smoothstep(.0,.043,q.y)*(1.-smoothstep(.78,.97,q.y));
      heat*=1.-smoothstep(.39,.5,max(abs(q.x-.5),abs(q.z-.5)));
      float a=1.-exp(-stride*7.9*smoothstep(.135,.34,heat));
      vec3 radiance=mix(vec3(2.8,.076,.008),vec3(8.,1.72,.045),smoothstep(.13,.41,heat));
      radiance+=vec3(6.,6.,1.8)*smoothstep(.40,.80,heat);
      light+=transmission*a*radiance*site.w*(1.-smoothstep(100.,175.,d));
      transmission*=1.-a;
    }
  }
  return light;
}
`;
