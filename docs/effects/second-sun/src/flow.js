// The sparse volume supplies the large shapes and heat sources. Transport
// smoke and momentum between them on a coarser Eulerian grid. Cache all
// steps so the scrubber, shadows and shutter samples use the same flow.
import { historySeconds, plumeBlend, plumeProgress } from "./plume-motion.js";

// Use a 4×4×4 atlas, below the minimum WebGL2 3D texture limit.
export const flowGrid = {size:56, steps:64};
const {size,steps} = flowGrid, cells = size**3;
const kernel = /* wgsl */ `
const N = ${size};
const dx = vec3i(1,0,0);
const dy = vec3i(0,1,0);
const dz = vec3i(0,0,1);
struct Frame {
  frames: vec4f, weights: vec4f, registration: array<vec4f,4>,
  shape: vec4f, clock: vec4f, previous: vec4f,
}
@group(0) @binding(0) var grid: texture_3d<f32>;
@group(0) @binding(1) var result: texture_storage_3d<rgba16float,write>;
@group(0) @binding(2) var linearFilter: sampler;
@group(0) @binding(3) var indirection: texture_3d<f32>;
@group(0) @binding(4) var pool: texture_3d<f32>;
@group(0) @binding(5) var<uniform> frame: Frame;
@group(0) @binding(6) var pressure: texture_3d<f32>;
@group(0) @binding(7) var<storage,read_write> history: array<u32>;

fn at(p: vec3i) -> vec4f {
  return textureLoad(grid,clamp(p,vec3i(0),vec3i(N-1)),0);
}

fn source(uv: vec3f) -> vec2f {
  var q = vec2f(0);
  let edge = i32(textureDimensions(indirection).x);
  for (var j=0; j<4; j++) {
    let reg = frame.registration[j];
    let x = uv*reg.xyx+vec3f(reg.z,0,reg.w);
    if (any(x<vec3f(0)) || any(x>=vec3f(1))) { continue; }
    let brick = x*f32(edge);
    let id = vec3i(brick)+dz*edge*i32(frame.frames[j]);
    let page = textureLoad(indirection,id,0);
    if (page.a>0.5) {
      let pad = frame.clock.z;
      let p = round(page.rgb*255.0)*pad+1.0+fract(brick)*(pad-2.0);
      q += frame.weights[j]*textureSampleLevel(pool,linearFilter,p/vec3f(textureDimensions(pool)),0.0).rg;
    }
  }
  return q;
}

fn vorticity(p: vec3i) -> vec3f {
  let x = at(p+dx).xyz-at(p-dx).xyz;
  let y = at(p+dy).xyz-at(p-dy).xyz;
  let z = at(p+dz).xyz-at(p-dz).xyz;
  return 0.5*vec3f(y.z-z.y,z.x-x.z,x.y-y.x);
}

@compute @workgroup_size(4,4,4)
fn transport(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id)+0.5;
  let uv = p/f32(N);
  let t = frame.clock.y;
  let injection = source(uv);
  // Backtrace the bulk displacement in addition to the local eddies.
  // The bottom of the column stays fixed as the head lifts away.
  let relXZ = uv.xz - frame.shape.zw;
  let previousXZ = frame.previous.zw+relXZ*(frame.previous.x/frame.shape.x);
  let previousY = uv.y*frame.previous.y/frame.shape.y;
  let departure = mix(uv,vec3f(previousXZ.x,previousY,previousXZ.y),smoothstep(.0,.11,uv.y));
  let halfStep = departure-0.5*at(vec3i(id)).xyz/f32(N);
  let v = textureSampleLevel(grid,linearFilter,halfStep,0.0).xyz;
  let prev = textureSampleLevel(grid,linearFilter,departure-v*.72/f32(N),0.0);
  let rel = uv.xz-frame.shape.zw;
  let r = length(rel)/max(0.055,frame.shape.x);
  let dir = rel/max(length(rel),0.001);
  let y = (uv.y-frame.shape.y)*6.0;
  let body = max(injection.r,prev.w);
  // The rising interior turns outward, cools and curls under the rim.
  let mature = smoothstep(1.7,5.6,t);
  // Vary the turnover height around the rim. Upwelling lobes progressively
  // displace cooled smoke, which returns down the outside of the cap.
  let off = dot(dir,vec2f(0.83,0.56));
  let fold = sin(6.7*off+t*0.68)*cos(dir.y*4.2-t*0.32);
  let ring = r - 1.0 - 0.18*fold;
  let level = y - mature*(0.39*fold+0.12*off);
  let curl = exp(-2.3*ring*ring-1.42*level*level)*body;
  let up = (0.19*prev.w+0.38*injection.g+0.12*injection.r)*exp(-r*r*0.75);
  let phase = uv*19.6+vec3f(t*0.34,-t*0.76,t*0.22);
  let shear = sin(phase.yzx+cos(phase.zxy*1.71))*0.085*body;
  let draw = mature*exp(-r*r*0.91)*smoothstep(0.03,0.24,uv.y)*(1.0-smoothstep(0.25,0.47,uv.y));
  // Inward motion at the foot turns upward in narrow, off-axis streams.
  let throat = exp(-r*r*2.7)*smoothstep(0.015,0.18,uv.y)*(1.0-smoothstep(0.29,0.54,uv.y));
  let drawIn = draw*(0.19+0.085*fold);
  let push = dir*(0.61*level*curl+0.11*injection.r*exp(-uv.y*13.0)-drawIn);
  let force = vec3f(push.x,up-0.48*(ring+0.12)*curl+0.13*draw+0.34*throat*mature,push.y);
  // Reinforce the edges of turning eddies lost to trilinear diffusion.
  // Gradients of the curl length point toward vortex cores.
  let cell = vec3i(id);
  let spin = vorticity(cell);
  let slope = vec3f(length(vorticity(cell+dx))-length(vorticity(cell-dx)),
                    length(vorticity(cell+dy))-length(vorticity(cell-dy)),
                    length(vorticity(cell+dz))-length(vorticity(cell-dz)));
  let turn = cross(slope/max(length(slope),0.0001),spin);
  var velocity = prev.xyz*0.928 + .78*(force+shear) + turn*.117*mature*body;
  let wall = min(p,vec3f(f32(N))-p);
  velocity *= smoothstep(vec3f(0),vec3f(2.5),wall);
  // Feed from below. New smoke in the crown follows the advected core,
  // with a small correction against the sparse field to limit diffusion.
  let seed = 1.0-smoothstep(.35,1.3,t);
  let feed = (1.0-smoothstep(.19,.51,uv.y))*exp(-r*r);
  let replenish = max(seed,.047+.26*feed+.09*injection.g);
  let retain = .68+.313*smoothstep(.002,.21,injection.r);
  let soot = mix(prev.w*retain, injection.r,replenish);
  textureStore(result,id,vec4f(clamp(velocity,vec3f(-1.55),vec3f(1.55)),soot));
}

@compute @workgroup_size(4,4,4)
fn divergence(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3i(id);
  let div = at(p+dx).x-at(p-dx).x+at(p+dy).y-at(p-dy).y+at(p+dz).z-at(p-dz).z;
  textureStore(result,id,vec4f(0,div*0.5,0,0));
}

@compute @workgroup_size(4,4,4)
fn relax(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3i(id);
  let div = at(p).y;
  let total = at(p+dx).x+at(p-dx).x+at(p+dy).x+at(p-dy).x+at(p+dz).x+at(p-dz).x;
  textureStore(result,id,vec4f((total-div)/6.0,div,0,0));
}

fn head(p: vec3i) -> f32 {
  return textureLoad(pressure,clamp(p,vec3i(0),vec3i(N-1)),0).x;
}

@compute @workgroup_size(4,4,4)
fn project(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3i(id);
  let q = at(p);
  let grad = vec3f(head(p+dx)-head(p-dx),head(p+dy)-head(p-dy),head(p+dz)-head(p-dz));
  let velocity = q.xyz-0.5*grad;
  textureStore(result,id,vec4f(velocity,q.w));
  let offset = p.x+N*(p.y+N*(p.z+N*i32(frame.clock.x)));
  history[offset] = pack4x8unorm(vec4f(velocity*0.25+vec3f(128.0/255.0),q.w));
}`;

async function simulate(device,brickmap,buf) {
  const shape = [size,size,size];
  const field = () => device.createTexture({
    size:shape,format:"rgba16float",dimension:"3d",
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING
  }).createView();
  function source(dims,offset) {
    const [w,h,d] = dims;
    const tex = device.createTexture({size:dims,dimension:"3d",format:"rgba8unorm",
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    device.queue.writeTexture({texture:tex},new Uint8Array(buf,offset,w*h*d*4),
      {bytesPerRow:w*4,rowsPerImage:h},dims);
    return tex.createView();
  }
  const {macro,pad,numKf,poolDims,motion} = brickmap;
  const pages = source([macro,macro,macro*numKf],32);
  const bricks = source(poolDims,32+4*macro**3*numKf);
  const sampler = device.createSampler({minFilter:"linear",magFilter:"linear"});
  const [state,predicted,even,odd] = Array.from({length:4},field);
  const history = device.createBuffer({size:cells*steps*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const readback = device.createBuffer({size:history.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  const align = Math.max(256,device.limits.minUniformBufferOffsetAlignment);
  const params = new Float32Array(align*steps/4);
  let previous;
  for (let i=0;i<steps;i++) {
    const dt = historySeconds*i/(steps-1);
    const b = plumeBlend(motion,plumeProgress(dt));
    params.set([...b.frames,...b.weights,...b.transform,...b.shape,i,dt,pad,0,...(previous ?? b.shape)],i*align/4);
    previous=b.shape;
  }
  const frames = device.createBuffer({size:params.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(frames,0,params);
  const module = device.createShaderModule({code:kernel});
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter(m=>m.type==="error");
  if (errors.length) throw Error(errors.map(e=>e.lineNum+" "+e.message).join("\n"));
  const [transport,divergence,relax,project] = await Promise.all(
    ["transport","divergence","relax","project"].map(entryPoint =>
      device.createComputePipelineAsync({layout:"auto",compute:{module,entryPoint}})));
  const commands = device.createCommandEncoder();
  function dispatch(pipeline,resources) {
    const bindGroup = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:Object.entries(resources).map(([binding,resource])=>({binding:Number(binding),resource}))});
    return () => {
      const pass = commands.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,bindGroup);
      pass.dispatchWorkgroups(size/4,size/4,size/4);
      pass.end();
    };
  }
  const div = dispatch(divergence,[predicted,even]);
  const a = dispatch(relax,[even,odd]), b = dispatch(relax,[odd,even]);
  for (let i=0;i<steps;i++) {
    const frame = {buffer:frames,offset:i*align,size:144};
    dispatch(transport,[state,predicted,sampler,pages,bricks,frame])();
    div();
    for (let j=0;j<4;j++) { a(); b(); }
    dispatch(project,{0:predicted,1:state,5:frame,6:even,7:{buffer:history}})();
  }
  commands.copyBufferToBuffer(history,0,readback,0,history.size);
  device.queue.submit([commands.finish()]);
  await readback.mapAsync(GPUMapMode.READ);
  const data = new Uint8Array(readback.getMappedRange()).slice();
  readback.unmap();
  return data;
}

export async function buildFlow(gl,brickmap,buf,gpu = globalThis.navigator?.gpu) {
  let data;
  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      if (adapter) {
        const device = await adapter.requestDevice();
        try {
          device.pushErrorScope("validation");
          const result = await simulate(device,brickmap,buf);
          const error = await device.popErrorScope();
          if (error) throw error;
          if (!result.some((v,i)=>i%4===3 && v>0)) throw Error("No transported smoke");
          data = result;
        } finally { device.destroy(); }
      }
    } catch (error) {
      console.warn("Second Sun flow fallback",error);
    }
  }
  // The procedural path keeps the same sparse volume and light curves.
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D,texture);
  if (data) {
    gl.texStorage3D(gl.TEXTURE_3D,1,gl.RGBA8,size*4,size*4,size*4);
    const bytes = cells*4;
    for (let i=0;i<steps;i++) {
      gl.texSubImage3D(gl.TEXTURE_3D,0,i%4*size,(i>>2)%4*size,(i>>4)*size,
        size,size,size,gl.RGBA,gl.UNSIGNED_BYTE,data.subarray(i*bytes,(i+1)*bytes));
    }
  } else {
    gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,1,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  }
  for (const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_3D,filter,gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_3D,null);
  return {texture,backend:data ? "WebGPU" : "WebGL2",vramBytes:data?.byteLength ?? 4};
}

export const plumeFlowGLSL = /* glsl */ `
uniform highp sampler3D uFlow;
uniform bool uTransport;
vec4 flowSlice(vec3 p,float f) {
  vec3 block = vec3(mod(f,4.0),mod(floor(f/4.0),4.0),floor(f/16.0));
  float inset = 0.5/${size}.0;
  return textureLod(uFlow,(clamp(p,inset,1.0-inset)+block)/vec3(4,4,4),0.0);
}
vec4 readFlow(vec3 uvw,float dt) {
  if (!uTransport) return vec4(0.0);
  float frame = clamp(dt/${historySeconds},0.0,1.0)*${steps-1}.0;
  vec4 q = mix(flowSlice(uvw,floor(frame)),flowSlice(uvw,ceil(frame)),fract(frame));
  return vec4((q.xyz-128.0/255.0)*4.0,q.w)*smoothstep(0.34,2.1,dt);
}`;
