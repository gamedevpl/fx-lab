import { view } from "./optics.js";
import { tank } from "./seed.js";
import { timed } from "./profile.js";
import { dropCount,windDrops } from "./whitecaps.js";

// Reuse the actual first hit, including the moving swimmer/film camera.
// No ray cast on the CPU and no readback. A stationary pointer anchors
// the load in world space so the new depression cannot move its own hit.
const code=view+windDrops+/* wgsl */ `
@group(0) @binding(6) var distanceMap:texture_depth_2d;
@group(0) @binding(7) var objects:texture_2d<f32>;
@group(0) @binding(8) var<uniform> pointer:vec4f;
struct Contact { center:vec2f, load:f32, pulse:f32, uv:vec2f, travel:vec2f, height:f32 }
@group(0) @binding(9) var<storage,read_write> contact:Contact;
@group(0) @binding(10) var state:texture_2d<f32>;
@group(0) @binding(11) var result:texture_storage_2d<rgba16float,write>;
@group(0) @binding(12) var<storage,read_write> drops:array<Spindrift>;
@group(0) @binding(13) var<storage,read_write> cursor:atomic<u32>;

@compute @workgroup_size(1)
fn locate() {
  let uv=pointer.xy;
  let fresh=pointer.w>.5;
  contact.travel=vec2f(0.);
  contact.pulse=0.;
  if(!fresh && all(uv==contact.uv) && contact.load!=0.){
    contact.load=pointer.z;
    return;
  }
  let px=vec2i(uv*vec2f(textureDimensions(distanceMap)));
  let t=120.*textureLoad(distanceMap,px,0);
  let mesh=textureLoad(objects,px,0).w;
  let clip=(uv*2.-1.)*vec2f(cam.aspect,-1.);
  let ray=normalize(cam.forward+cam.tangent*(cam.right*clip.x+cam.up*clip.y));
  let p=cam.eye+ray*t;
  if(any(uv<vec2f(0.)) || any(uv>=vec2f(1.)) || t>=119. ||
      (mesh>0. && mesh<=t+.001) || edge(p)<.12){
    contact.load=0.;
    return;
  }
  if(fresh || contact.load==0.) {
    contact.pulse=1.;
  } else {
    let delta=p.xz-contact.center;
    contact.travel=delta*min(1.,.32/max(.001,length(delta)));
  }
  contact.center=p.xz;
  contact.height=p.y;
  contact.uv=uv;
  contact.load=pointer.z;
}

const sigma=.52;
fn profile(delta:vec2f) -> f32 {
  return exp(-.5*dot(delta,delta)/(sigma*sigma));
}
@compute @workgroup_size(8,8)
fn disturb(@builtin(global_invocation_id) id:vec3u) {
  let cell=vec2i(id.xy);
  if(any(cell>=N.xz)){return;}
  let old=textureLoad(state,cell,0);
  var d=(vec2f(cell)+.5-SEA.xz)*H-contact.center;
  // The periodic seam in this grid runs through the middle of the tank.
  let span=f32(N.z)*H;
  d.y-=round(d.y/span)*span;
  if(contact.load==0. || dot(d,d)>6.25){textureStore(result,cell,old);return;}
  let dx=vec2f(H,0.);
  let w=profile(d);
  let back=vec2f(profile(d-dx),profile(d-dx.yx));
  let lap=back.x+back.y+profile(d+dx)+profile(d+dx.yx)-4.*w;
  // Displace a dip and its raised rim with a zero-sum discrete
  // Laplacian. Sustained pressure acts on the staggered faces. Releasing
  // leaves the gravity solver to carry both waves away at its own speed.
  let lift=.43*contact.load*contact.pulse*lap*(.5*sigma*sigma/(H*H));
  let dt=min(.056,cam.frame.y);
  let force=9.81*.43*contact.load*(dt+.055*contact.pulse)*(back-w)/H;
  let wake=contact.travel*(1.9*w*abs(contact.load));
  let velocity=clamp(old.yz+force+wake,vec2f(-1.85),vec2f(1.85));
  let energy=abs(contact.load)*max(contact.pulse,2.4*length(contact.travel));
  let air=max(old.w,1.52*w*(1.-w)*energy);
  textureStore(result,cell,vec4f(clamp(old.x+lift,-.54,.54),velocity,air));
  // Lift droplets from the rim or from the moving bow of a stroke.
  // Their existing ballistic pass handles falling back into the sea.
  if(energy>.06 && w>.18 && w<.88){
    let seed=vec2f(cell)+cam.time*vec2f(1.7,-2.31);
    let radial=normalize(d);
    let count=i32(energy*6.*(H/.1867)*(H/.1867)+hash(seed));
    for(var i=0;i<count;i++){
      let a=seed+f32(i)*vec2f(2.17,4.35);
      let jitter=vec2f(hash(a*5.11),hash(a.yx*6.92))-.5;
      let xz=contact.center+d+H*jitter*1.56;
      let v=radial*(.28+hash(a*2.7))+.62*velocity+jitter;
      let speed=vec3f(v.x,.86+1.93*hash(a.yx*3.1),v.y)*sqrt(energy);
      let start=vec3f(xz.x,contact.height+.035,xz.y);
      let k=atomicAdd(&cursor,1u)%${dropCount}u;
      drops[k]=Spindrift(start,cam.time,speed,.003+.007*hash(a*3.51));
    }
  }
}
`;

export function createPressure(device,camera,tide,foam) {
  const pointer=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  const contact=device.createBuffer({size:48,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const module=device.createShaderModule({label:"Local water pressure",code});
  const pipeline=entryPoint=>device.createComputePipeline({layout:"auto",compute:{module,entryPoint}});
  const pick=pipeline("locate"),push=pipeline("disturb");
  const bind=(pipeline,slots)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:Object.entries(slots).map(([binding,resource])=>({binding:Number(binding),resource}))});
  const grid=bind(push,{0:camera,9:{buffer:contact},10:tide.view,11:tide.out,
    12:{buffer:foam.drops},13:{buffer:foam.cursor}});
  let previous,hit;
  return (encoder,input,depth,mesh)=>{
    if(depth!==previous) {
      previous=depth;
      hit=bind(pick,{0:camera,6:depth.createView(),7:mesh,8:{buffer:pointer},9:{buffer:contact}});
    }
    device.queue.writeBuffer(pointer,0,new Float32Array(input));
    const pass=encoder.beginComputePass(timed(encoder,"Water pressure"));
    pass.setPipeline(pick);
    pass.setBindGroup(0,hit);
    pass.dispatchWorkgroups(1);
    pass.setPipeline(push);
    pass.setBindGroup(0,grid);
    pass.dispatchWorkgroups(Math.ceil(tank.nx/8),Math.ceil(tank.nz/8));
    pass.end();
    tide.swap(encoder);
    return contact;
  };
}
