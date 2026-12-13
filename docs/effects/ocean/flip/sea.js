import { createSpectrum, SIZE, PATCH, CHOP_PATCH } from "../spectrum.js";
import { swellSeed, tank } from "./seed.js";
import { realtime } from "./settings.js";
import { gpuSpectrum } from "./fft.js";

// Keep the ocean clock independent of the lifetime of a local FLIP solve.
// A packet crosses the upwind edge as a broad swell, steepens, then
// releases at the solver's initial shape. Only recycle after its wake fades.
const lead=187;
const period=790;
// Bounded offsets keep seek O(1), without looping a list of intervals.
// Keep the two original reference impacts at their capture times.
function arrival(i) {
  if(i<3) return [0,738,1559][i];
  return i*period+Math.round(32*Math.sin(i*2.813)+18*Math.sin(i*1.173));
}
const fade=(x)=>{
  const t=Math.max(0,Math.min(1,x));
  return t*t*(3-2*t);
};

// Draw a reproducible sea state from the encounter number. The first
// plunge stays in the opening camera shot. Later sets can travel back
// across the mooring or meet another front coming from the other side.
function fronts(index) {
  const reverse=Math.sin(2.42*index)<-.18;
  const crossing=Math.sin(1.09*index+.2);
  const counter=index && crossing>.03 ? .86+.15*Math.cos(2.86*index) : 0;
  return {
    direction:reverse ? -1 : 1,
    counter,
    oblique:.42*Math.sin(1.78*index),
    // Let weaker cross seas arrive behind the main impact. Stronger
    // crests start closer together so their lips meet before collapsing.
    stagger:.48*Math.sin(2.69*index)+(counter>.87 ? -.96 : 1.04),
  };
}

export function packetAt(step) {
  let index=Math.floor(step/period);
  if(step<arrival(index)) index--;
  else if(step>=arrival(index+1)) index++;
  const local=step-arrival(index);
  const age=(local-lead)*tank.dt;
  const launch=Math.max(0,-age);
  // Vary the normal of the leading face as well as the impulse.
  // Keep the first impacts near the buoy, then let the focus wander.
  const heading=.255*Math.sin(1.94*index);
  // The wider transfer kernel damps oblique impulses more strongly.
  // Keep the first launch fixed and restore variation in following sets.
  const energy=1+(realtime ? .19 : .133)*Math.sin(index*2.39);
  const focus=(index<2 ? .72 : 1.65)*Math.sin(index*2.58)-3.4*heading;
  const offset=Math.round(focus/tank.h);
  const bend=.42*Math.sin(index*4.34);
  const spread=1+.13*Math.sin(index*1.77);
  // Retain a nonzero rate of steepening up to release. The crest
  // advances faster than the base until the particles take over.
  const weight=fade(local*tank.dt/1.9)*(1-fade((age-2.85)/1.65));
  return {
    index,age,energy,weight,heading,offset,bend,spread,...fronts(index),
    time:step*tank.dt,
    steps:Math.min(405,Math.max(0,local-lead)),
    shift:-launch*(7.42-1.11*launch+3.27/(1.+3.6*launch))*energy,
    width:1+1.76*launch*energy/(1+.83*launch),
    height:weight/(1+.77*launch),
  };
}

// Reconstruct one complete previous encounter for its residual current.
export function historyStart(goal) {
  return arrival(Math.max(0,packetAt(goal).index-1));
}

function sample(data,x,z,stride=4,channel=1) {
  const u=Math.floor(x),v=Math.floor(z);
  const row=(v & (SIZE-1))*SIZE, next=((v+1)&(SIZE-1))*SIZE;
  const l=u&(SIZE-1), r=(u+1)&(SIZE-1);
  const a=data[stride*(row+l)+channel],b=data[stride*(row+r)+channel];
  const c=data[stride*(next+l)+channel],d=data[stride*(next+r)+channel];
  return (a+(b-a)*(x-u))*(1-z+v)+(c+(d-c)*(x-u))*(z-v);
}

// Height and whitecap coverage need to remain filterable. Interpolating
// separately packed high and low bytes can cause centimetre-scale steps
// across the glass on hardware that rounds unorm samples before decoding.
function halfUpload(values) {
  if(typeof Float16Array!=="undefined") {
    const half=new Float16Array(values.length);
    return ()=>{half.set(values);return half;};
  }
  // Older WebGPU browsers lack Float16Array. Heights, coverage and
  // horizontal travel are bounded. Flush subnormals.
  const bits=new Uint32Array(values.buffer);
  const half=new Uint16Array(values.length);
  return ()=>{
    for(let i=0;i<bits.length;i++) {
      const abs=bits[i]&0x7fffffff;
      half[i]=abs<0x38800000 ? 0 : (bits[i]>>>16&0x8000)|((abs-0x38000000+0x1000)>>>13);
    }
    return half;
  };
}

// A seek has no intervening samples from which to reconstruct parcel paths.
export function seaElapsed(previous,time) {
  const dt=time-previous;
  return previous>=0 && dt>0 && dt<=.25 ? dt : 0;
}

export function createSeaFields() {
  const bands=[createSpectrum(413,false,true),createSpectrum(1867,true,true)];
  const tiles=SIZE*SIZE;
  const data=new Float32Array(4*tiles);
  const heights=[data.subarray(0,2*tiles),data.subarray(2*tiles)];
  const upload=halfUpload(data);
  const travel=new Float32Array(4*tiles);
  const uploadTravel=halfUpload(travel);
  const last=new Float32Array(4*tiles);
  let previous=-1;
  function update(time) {
    if(time===previous) return false;
    const dt=seaElapsed(previous,time);
    for(let i=0;i<2;i++) {
      const field=bands[i];
      if(!dt) field.clearFoam();
      field.evaluate(time+9.37,dt);
      const d=field.displacements;
      const horizontal=i ? .46 : .34;
      const scale=SIZE/(i ? CHOP_PATCH : PATCH)*horizontal;
      const gain=i ? .54 : .51;
      for(let j=0;j<tiles;j++) {
        const k=4*j;
        // Difference the same material parcel between FFT evaluations.
        // Phase speed would carry old foam along with the next crest.
        const q=2*(i*tiles+j);
        travel[q]=dt ? horizontal*(d[k]-last[q]) : 0;
        travel[q+1]=dt ? horizontal*(d[k+2]-last[q+1]) : 0;
        last[q]=d[k];
        last[q+1]=d[k+2];
        const x=j%SIZE-scale*d[k], z=Math.floor(j/SIZE)-scale*d[k+2];
        heights[i][2*j]=gain*sample(d,x,z);
        const breaking=sample(d,x,z,4,3);
        const cap=sample(field.surface,x,z,4,2)/255;
        // The lifetime field already includes this frame's breaking
        // fraction. Keep the two weights normalized to avoid clipping.
        heights[i][2*j+1]=.42*cap+.58*breaking;
      }
    }
    previous=time;
    return true;
  }
  // Rotate the directional spectrum so the wind runs down the tank (+X).
  function level(x,z) {
    const u=(.6*x-.8*z)*SIZE, v=(.8*x+.6*z)*SIZE;
    return sample(heights[0],u/PATCH,v/PATCH,2,0)+sample(heights[1],u/CHOP_PATCH,v/CHOP_PATCH,2,0);
  }
  return {upload,uploadTravel,update,level};
}

export function createSeaTexture(device,enabled) {
  const n=enabled ? SIZE : 1;
  const texture=device.createTexture({label:"FFT height, coverage and travel",size:[n,n,4],
    format:"rg16float",usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
  if(enabled && realtime) {
    const compute=gpuSpectrum(device,texture);
    let previous=-1;
    return {view:texture.createView({dimension:"2d-array"}),update(encoder,time){
      if(time===previous)return;
      compute(encoder,time,seaElapsed(previous,time));
      previous=time;
    }};
  }
  const fields=enabled ? createSeaFields() : null;
  return {
    view:texture.createView({dimension:"2d-array"}),
    update(encoder,time) {
      if(!fields?.update(time)) return;
      device.queue.writeTexture({texture},fields.upload(),{bytesPerRow:4*n,rowsPerImage:n},[n,n,2]);
      device.queue.writeTexture({texture,origin:[0,0,2]},fields.uploadTravel(),{bytesPerRow:4*n,rowsPerImage:n},[n,n,2]);
    },
    level:fields?.level,
  };
}

export const oceanField=/* wgsl */ `
@group(0) @binding(7) var oceanMap:texture_2d_array<f32>;
@group(0) @binding(13) var oceanState:texture_2d<f32>;
const iso=.39;
const glass=.14;
const upstream=${swellSeed.upstream};
// Carry the lower, unbroken flanks of the packet beyond the short
// periodic tank. Only the centre overturns. The flanks disperse and
// lag behind the jet, so they can be represented as a height field.
fn shoulder(xz:vec2f) -> f32 {
  let a=abs(xz.y);
  if(a<2.2 || a>22. || cam.packet.z<=0.){return 0.;}
  let along=xz.y*cam.sim.w;
  let age=max(0.,cam.sim.y);
  let travel=cam.packet.x+age*(3.74-.22*age+2.68/(1.+8.*age))*cam.sim.z;
  let center=-upstream-.58+travel-.109*along-.024*a*a-cam.waves.x*xz.y+cam.waves.y;
  let spread=2.14*cam.waves.z+.148*a+.35*age+.94*(cam.packet.y-1.);
  let x=cam.fronts.x*xz.x;
  let r=(x-center)/spread;
  let q=r*select(.73,1.35,r>0.);
  let support=smoothstep(2.2,4.0,a)*(1.-smoothstep(4.,17.+.21*along,a));
  var wing=(1.68-.012*along)/(1.+q*q*(1.23+.6*q*q));
  if(cam.fronts.y>0.) {
    let second=upstream+cam.fronts.w+cam.fronts.z*xz.y+.017*a*a-cam.packet.x
      -age*(3.52-.26*age+1.98/(1.+8.*age))*cam.fronts.y;
    let v=(second-x)/(.81*spread);
    let u=v*select(.75,1.26,v>0.);
    wing+=1.36*cam.fronts.y/(1.+u*u*(1.29+.48*u*u));
  }
  return cam.packet.z*support*wing*(1.-smoothstep(.1,2.96,age));
}
// At the lens, even rounding a texture interpolation weight to 8 bits
// can move the meniscus by several pixels. Interpolate the taps in f32.
fn glassHeight(uv:vec2f,layer:i32) -> f32 {
  let point=uv*${SIZE}.;
  let base=vec2i(floor(point));
  let f=fract(point);
  let wrap=vec2i(${SIZE}-1);
  let a=textureLoad(oceanMap,base&wrap,layer,0).x;
  let b=textureLoad(oceanMap,(base+vec2i(1,0))&wrap,layer,0).x;
  let c=textureLoad(oceanMap,(base+vec2i(0,1))&wrap,layer,0).x;
  let d=textureLoad(oceanMap,(base+vec2i(1,1))&wrap,layer,0).x;
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
// The shoulder replaces part of the underlying swell. Adding both at
// full height creates a second peak that can hide the advancing lip.
fn surfaceY(xz:vec2f,longWave:f32,wind:f32) -> f32 {
  let wing=shoulder(xz);
  let uv=xz/(H*vec2f(N.xz))+vec2f(.5,0.);
  let remnant=textureSampleLevel(oceanState,repeatMap,uv,0.).x*edge(vec3f(xz.x,0.,xz.y));
  return remnant+wind*(.74+.26*cam.weather.z)+wing+longWave*(1.-.81*smoothstep(.0,1.35,wing));
}
fn spectralUV(xz:vec2f) -> vec2f {
  return vec2f(dot(xz,vec2f(.6,-.8)),dot(xz,vec2f(.8,.6)));
}
fn band(uv:vec2f,layer:i32) -> vec2f {
  let span=select(${PATCH}.,${CHOP_PATCH}.,layer%2==1);
  return textureSampleLevel(oceanMap,repeatMap,uv/span+.5/${SIZE}.,layer,0.).xy;
}
fn coverage(a:f32,b:f32) -> f32 {
  let cap=max(a,b*.74);
  return cap+(1.-cap)*.36*a*b;
}
fn swell(xz:vec2f) -> vec2f {
  let uv=spectralUV(xz);
  let delta=xz-cam.eye.xz;
  if(dot(delta,delta)<.16) {
    return vec2f(surfaceY(xz,glassHeight(uv/${PATCH}.,0),glassHeight(uv/${CHOP_PATCH}.,1)),0.);
  }
  let a=band(uv,0);
  let b=band(uv,1);
  return vec2f(surfaceY(xz,a.x,b.x),coverage(a.y,b.y));
}

fn localXZ(world:vec2f) -> vec2f {
  // Both incoming crests reach their actual particle coordinates at
  // release. From then on the solver alone advances their intersection.
  if(cam.sim.y>=0.){return world;}
  let paired=cam.fronts.y>0.;
  let dir=select(cam.fronts.x,-sign(world.x),paired);
  // Limit compression beyond the trough. Scaling the entire domain
  // would pull the water in front of the wave backwards on approach.
  let x=dir*world.x-cam.packet.x+upstream;
  let u=clamp(x-2.85,0.,1.);
  let run=min(x,3.85)-.5*u*u;
  let local=x-run*(1.-1./cam.packet.y)-upstream;
  return vec2f(dir*select(local,min(0.,local),paired),world.y);
}
fn packetMask(xz:vec2f) -> f32 {
  // Follow the moving front. Release the water behind it back to the
  // FFT as the crest passes, instead of exposing a full tank of chop.
  let t=max(0.,cam.sim.y);
  let x=cam.fronts.x*xz.x;
  let behind=upstream+x-t*(3.72-.27*t)*cam.sim.z;
  let back=1.-smoothstep(2.45,5.4+t*.84,-behind);
  let front=1.-smoothstep(2.9,5.16,upstream+x-8.6*t);
  var support=back*front;
  if(cam.fronts.y>0.) {
    let second=upstream-x+cam.fronts.w;
    let other=1.-smoothstep(2.2,5.4+t*.94,t*3.47*cam.fronts.y-second);
    support=max(support,other*(1.-smoothstep(2.3+5.*t,5.16+cam.fronts.w+5.*t,second)));
  }
  // Keep the near-hull flow coupled to the float during the run-up.
  let hull=(1.-smoothstep(1.42,3.8,abs(xz.x-1.05)))*smoothstep(.0,.66,t);
  let a=abs(xz);
  let lateral=1.-smoothstep(2.32,4.18,a.y);
  let ends=1.-smoothstep(5.03,8.85,a.x+.21*max(0.,a.y-2.32));
  return cam.packet.z*lateral*ends*max(hull,support);
}
// Keep the foot on the moving spectral surface. Farther up the face,
// reduce the vertical offset inherited from that surface. Otherwise a
// falling swell cancels the rise of the advancing crest. Fade the
// correction before the buoy, where the hull rides the full swell.
fn columnScale(base:f32,xz:vec2f) -> f32 {
  let x=select(cam.fronts.x*xz.x,-abs(xz.x),cam.fronts.y>0.);
  let weight=(1.-smoothstep(-2.,.18,x))*(1.-smoothstep(2.7,4.1,abs(xz.y)));
  return 1.-weight*clamp(.36*base,-.32,.42);
}
fn worldPos(p:vec3f) -> vec3f {
  // Spray exists only after release, when the horizontal map is identity.
  let base=swell(p.xz).x;
  let scale=select(1.,columnScale(base,p.xz),p.y>0.);
  return vec3f(p.x,base+p.y*packetMask(p.xz)*scale,p.z);
}
struct SeaSample { liquid:vec4f, region:f32, height:f32, point:vec3f }
fn atSeaLevel(p:vec3f,oceanY:f32) -> SeaSample {
  let xz=localXZ(p.xz);
  return columnSample(xz,p.y-oceanY,packetMask(xz),columnScale(oceanY,p.xz));
}
fn fetchSea(p:vec3f) -> SeaSample {
  return atSeaLevel(p,swell(p.xz).x);
}
fn columnSample(xz:vec2f,y:f32,mask:f32,above:f32) -> SeaSample {
  let scale=select(1.,above,y>0.);
  // Keep the density transition wider than the normal stencil as
  // the patch tapers. A thinner interface flattens the surrounding
  // ripples into a dark outline when viewed from above.
  let local=vec3f(xz.x,y/(max(.39,mask)*scale),xz.y);
  let base=clamp(iso-y/.34,0.,1.);
  var fluid=vec4f(base,0.,0.,0.);
  if(mask>.001 && y<4.2*mask*scale+.18 && y> -2.1*mask-.18) {
    let v=sampleWater(local);
    fluid=mix(fluid,v,smoothstep(0.,.52,mask));
  } else if(mask>.001 && y<0.) {fluid.x=1.;}
  return SeaSample(fluid,mask,y,local);
}

fn wetGlass(rel:vec3f) -> bool {
  let p=cam.eye+rel*(glass/max(.02,dot(rel,cam.forward)));
  return fetchSea(p).liquid.x>iso;
}
`;

export const columnBounds=/* wgsl */ `
const mapExtent=vec2f(36.,27.);
`;

export const cachedSea=columnBounds+/* wgsl */ `
@group(0) @binding(17) var columnMap:texture_2d<f32>;
fn marchSea(p:vec3f) -> SeaSample {
  let delta=p-cam.eye;
  let uv=p.xz/mapExtent+.5;
  if(cam.waves.w<.5 || dot(delta,delta)<.49 ||
      any(abs(uv-.5)>vec2f(.497))) {return fetchSea(p);}
  let a=textureSampleLevel(columnMap,field,uv,0.);
  return columnSample(vec2f(a.y,p.z),p.y-a.x,a.z,a.w);
}
`;
