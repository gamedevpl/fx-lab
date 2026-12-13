import { createSpectrum, SIZE, PATCH, CHOP_PATCH } from "../spectrum.js";
import { timed } from "./profile.js";

// Each workgroup transforms one row or column of one band. XY carries
// complex elevation, ZW the two horizontal displacements packed as Dx+iDz.
const code=/* wgsl */ `
const n=${SIZE}u;
const area=n*n;
@group(0) @binding(0) var<uniform> clock:vec4f;
@group(0) @binding(1) var<storage,read> modes:array<vec4f>;
@group(0) @binding(2) var<storage,read> roots:array<vec2f>;
@group(0) @binding(3) var<storage,read_write> rows:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> waves:array<vec4f>;
@group(0) @binding(5) var<storage,read_write> previous:array<vec4f>;
@group(0) @binding(6) var<storage,read_write> parcels:array<vec4f>;
@group(0) @binding(7) var<storage,read_write> output:array<u32>;

var<workgroup> line:array<vec4f,${SIZE}>;
fn transform(lane:u32) {
  workgroupBarrier();
  for(var m=1u;m<n;m*=2u){
    let j=lane&(m-1u);
    let a=lane*2u-j;
    let u=line[a];
    let v=line[a+m];
    let w=roots[j*(n/2u)/m];
    let product=v*w.x+v.yxwz*vec4f(-1.,1.,-1.,1.)*w.y;
    line[a]=u+product;
    line[a+m]=u-product;
    workgroupBarrier();
  }
}
fn reverse(i:u32) -> u32 {return reverseBits(i)>>${32-Math.log2(SIZE)}u;}
fn indexOf(p:vec2u,band:u32) -> u32 {
  let q=p&vec2u(n-1u);
  return band*area+q.y*n+q.x;
}
fn phase(i:u32) -> vec2f {
  let mode=modes[2u*i];
  let a=mode.y-mode.z*clock.x;
  return mode.x*vec2f(cos(a),sin(a));
}
@compute @workgroup_size(${SIZE/2})
fn horizontal(@builtin(workgroup_id) g:vec3u,@builtin(local_invocation_index) lane:u32){
  let base=g.y*area+g.x*n;
  for(var x=lane;x<n;x+=n/2u){
    let i=base+x;
    let h=phase(i);
    let mirror=phase(indexOf(vec2u(0u)-vec2u(x,g.x),g.y));
    let re=(h.x+mirror.x)*.5;
    let im=(h.y-mirror.y)*.5;
    let dir=modes[2u*i+1u].xy;
    line[reverse(x)]=vec4f(h,-dir.x*im-dir.y*re,dir.x*re-dir.y*im);
  }
  transform(lane);
  rows[base+lane]=line[lane];
  rows[base+lane+n/2u]=line[lane+n/2u];
}
@compute @workgroup_size(${SIZE/2})
fn vertical(@builtin(workgroup_id) g:vec3u,@builtin(local_invocation_index) lane:u32){
  let base=g.y*area+g.x;
  line[reverse(lane)]=rows[base+lane*n];
  line[reverse(lane+n/2u)]=rows[base+(lane+n/2u)*n];
  transform(lane);
  waves[base+lane*n]=line[lane];
  waves[base+(lane+n/2u)*n]=line[lane+n/2u];
}

fn patchSpan(b:u32) -> f32 {return select(${PATCH}.,${CHOP_PATCH}.,b==1u);}
fn drift(b:u32) -> f32 {return select(.34,.46,b==1u);}
@compute @workgroup_size(8,8)
fn transport(@builtin(global_invocation_id) id:vec3u){
  let p=id.xy;
  let b=id.z;
  let i=indexOf(p,b);
  let chop=select(1.44,1.22,b==1u);
  let scale=.5*f32(n)*chop/patchSpan(b);
  let x=vec2u(1,0);
  let xx=scale*(waves[indexOf(p+x,b)].zw-waves[indexOf(p-x,b)].zw);
  let zz=scale*(waves[indexOf(p+x.yx,b)].zw-waves[indexOf(p-x.yx,b)].zw);
  let jacobian=(1.+xx.x)*(1.+zz.y)-xx.y*zz.x;
  let breaking=clamp((.59-jacobian)*3.15,0.,1.);
  let old=previous[i];
  let foam=max(breaking,old.z*clock[2u+b]);
  let d=chop*waves[i].zw;
  let travel=select(vec2f(0.),drift(b)*(d-old.xy),clock.y>0.);
  output[2u*area+i]=pack2x16float(travel);
  previous[i]=vec4f(d,foam,0.);
  parcels[i]=vec4f(d,waves[i].x,.42*round(255.*foam)/255.+.58*breaking);
}
@compute @workgroup_size(8,8)
fn sampleSea(@builtin(global_invocation_id) id:vec3u){
  let b=id.z;
  let i=indexOf(id.xy,b);
  let q=vec2f(id.xy)-parcels[i].xy*(f32(n)*drift(b)/patchSpan(b));
  let base=vec2u(vec2i(floor(q)));
  let s=fract(q);
  let a=mix(parcels[indexOf(base,b)].zw,parcels[indexOf(base+vec2u(1,0),b)].zw,s.x);
  let c=mix(parcels[indexOf(base+vec2u(0,1),b)].zw,parcels[indexOf(base+1u,b)].zw,s.x);
  output[i]=pack2x16float(mix(a,c,s.y)*vec2f(select(.51,.54,b==1u),1.));
}
`;

export function gpuSpectrum(device,texture) {
  const count=2*SIZE*SIZE;
  const buffer=(label,size,usage=GPUBufferUsage.STORAGE)=>device.createBuffer({label,size,usage});
  const readOnly=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
  const clock=buffer("FFT time",16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
  const modes=buffer("Ocean modes",count*32,readOnly);
  const roots=buffer("Inverse FFT roots",SIZE*4,readOnly);
  const output=buffer("Packed ocean bands",count*8,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
  const resources=[clock,modes,roots,...["Rows","Waves","Foam history","Parcels"].map(s=>buffer(s,16*count)),output];
  const twiddle=new Float32Array(SIZE);
  for(let i=0;i<SIZE/2;i++){
    twiddle[2*i]=Math.cos(2*Math.PI*i/SIZE);
    twiddle[2*i+1]=Math.sin(2*Math.PI*i/SIZE);
  }
  device.queue.writeBuffer(roots,0,twiddle);
  const params=new Float32Array(count*8);
  for(let band=0;band<2;band++){
    const {amplitude,phase,omega,xDir,zDir}=createSpectrum(band ? 1867 : 413,!!band,true).coefficients;
    for(let i=0;i<SIZE*SIZE;i++){
      const offset=8*(band*SIZE*SIZE+i);
      params[offset]=amplitude[i];
      params[offset+1]=phase[i];
      params[offset+2]=omega[i];
      params[offset+4]=xDir[i];
      params[offset+5]=zDir[i];
    }
  }
  // Keep the argument of GPU sin/cos small even for a deep link hours
  // into playback. Rebase from the original phases, never cumulatively.
  const phases=params.slice();
  let epoch;
  const module=device.createShaderModule({label:"Wind and swell inverse FFT",code});
  function stage(entryPoint,bindings,...groups){
    const pipeline=device.createComputePipeline({label:entryPoint,layout:"auto",compute:{module,entryPoint}});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:bindings.map(binding=>({binding,resource:{buffer:resources[binding]}}))});
    return pass=>{
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(...groups);
    };
  }
  const stages=[
    stage("horizontal",[0,1,2,3],SIZE,2),
    stage("vertical",[2,3,4],SIZE,2),
    stage("transport",[0,4,5,6,7],SIZE/8,SIZE/8,2),
    stage("sampleSea",[6,7],SIZE/8,SIZE/8,2),
  ];
  return (encoder,time,dt)=>{
    const origin=Math.floor(time/128)*128;
    if(epoch!==origin){
      epoch=origin;
      for(let j=1;j<params.length;j+=8){
        phases[j]=(params[j]-params[j+1]*epoch)%(2*Math.PI);
      }
      device.queue.writeBuffer(modes,0,phases);
    }
    device.queue.writeBuffer(clock,0,new Float32Array([time-epoch+9.37,dt,
      dt ? Math.exp(-dt/1.45) : 0,dt ? Math.exp(-dt/.78) : 0]));
    const pass=encoder.beginComputePass(timed(encoder,"Wind and swell"));
    for(const run of stages)run(pass);
    pass.end();
    encoder.copyBufferToTexture({buffer:output,bytesPerRow:4*SIZE,rowsPerImage:SIZE},
      {texture},[SIZE,SIZE,4]);
  };
}
