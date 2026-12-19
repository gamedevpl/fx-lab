// Local yard volume. Cache time slices so that the shutter, split and reverse
// scrubbing see the same history. One voxel row is one WebGPU copy alignment.
import { branchPoint, buildHeroTrees, treeContactTime } from "./scene.js";
import { smoothstep, terrainH, cabinImpact, waveArrivalTime } from "./terrain.js";

import { yard, spray, windGrid, spraySeeds, gust, windWGSL, sprayWGSL, carryCPU } from "./drift.js";
export { yard };
const {width,height,depth,frames,start,hz,origin,pitch} = yard;
const bytes = width * height * depth * 4;

// A crown can land across the road from its stump. Deposit the initial
// powder and subsequent smoulder on the settled shaft, after contact.
function landing(tree,fraction) {
  const h = tree.breakH + fraction*(1-tree.breakH);
  const time = treeContactTime(tree,fraction);
  const [x,,z] = branchPoint(tree,h,[0,h,0],time+1);
  return {x,y:terrainH(x,z)+0.58,z,time};
}
const trees = buildHeroTrees().filter(t=>!t.survive);
const impacts = trees.flatMap(tree=>(tree.roadFall ? [.15,.41,.68,.94] : [.64])
  .map(f=>landing(tree,f))).filter(p=>p.z>-63 && p.z<3 && Math.abs(p.x)<29);

// Only selected dry pockets sustain a flame. The shader lights the same
// points and the audio graph places a source at each branch.
export const brushFires = [
  [2,.41,.58,1.03], [4,.71,1.25,1.05], [6,.39,.62,.75],
  [15,.30,.34,.65], [20,.73,1.78,.91],
  // The downed road spruce catches progressively farther along the trunk.
  [2,.57,6.99,.74], [2,.76,9.52,.83], [4,.32,7.55,.93]
].map(([id,f,delay,power])=>{
  const site = landing(trees.find(t=>t.idx===id),f);
  return {...site,time:site.time+delay,power};
});

// One envelope for the volume, surface bounce and spatial crackle.
export function flamePower({time,power},t) {
  const age=t-time;
  return power*smoothstep(0,1.28,age)*(.84+.29*smoothstep(2.4,6.1,age))*
    (1-.32*smoothstep(6.7,12.5,age));
}

const burnCount = 6+brushFires.length;
const powderStart=burnCount+2+impacts.length;
const powderSites = [
  ...[-3,0,3].map(x=>[x-13.8,25.9,-38.5,cabinImpact+.055]),
  ...trees.filter(tr=>tr.z>-60 && tr.z<-7 && Math.abs(tr.x)<21)
    .map(tr=>[tr.x,tr.y+.59*tr.height,tr.z,tr.hitT+.09]),
  ...[-52,-41,-31,-22,-12].flatMap(z=>[-4.7,4.7].map(x=>
    [x,terrainH(x,z)+.46,z,waveArrivalTime(x,z)+.11]))
];
const sites = powderStart+powderSites.length;
const stride = Math.ceil((sites+1)/16)*64; // aligned uniform block, in floats

function forcing() {
  const values = new Float32Array(frames * stride);
  for (let frame = 0; frame < frames; frame++) {
    const t = start + frame/hz;
    const surge = smoothstep(cabinImpact,cabinImpact+.22,t)*Math.exp(-Math.max(0,t-cabinImpact-.22)*1.95);
    const roof = smoothstep(4.75,7.35,t)*(1-smoothstep(7.78,8.18,t));
    const coals = smoothstep(8.15,10.6,t);
    const dust = smoothstep(cabinImpact,8.18,t)*(1-smoothstep(8.4,9.85,t));
    const out = values.subarray(frame*stride);
    out.set([0.17+0.17*Math.sin(t*1.1)+.26*smoothstep(15.7,21,t),0.58-0.44*surge,0.12,t]);
    const inject = (i,x,y,z,rate) => {
      const centre = [x,y,z].map((p,j) => (p-origin[j])/pitch[j]);
      out.set([...centre,rate*(0.89+0.11*Math.sin(t*7.6+i*45))],4+4*i);
    };
    inject(0,-17.2,25.9,-39.4,roof*0.85);
    inject(1,-11.2,25.8,-40.4,roof*1.05);
    inject(2,-13.7+1.6*roof,24.95,-35.7,roof*.68*smoothstep(5.25,7.5,t));
    inject(3,-15.3,22.3,-38.8,coals);
    inject(4,-9.6,21.5,-32.8,coals*(.67+.12*smoothstep(14,19,t)));
    inject(5,-20.3,21.9,-49,coals*0.43);
    brushFires.forEach((site,j)=>{
      const {x,y,z,time} = site;
      const fuel = flamePower(site,t)*(.97+.08*Math.sin((t-time)*3.2));
      inject(6+j,x,y+.29,z,fuel);
    });
    powderSites.forEach(([x,y,z,at],j)=>{
      // Integrate over the exposure of a cache slice, including short bursts.
      const k = Math.max(0,t-at);
      const puff = smoothstep(0,.15,k)*Math.exp(-Math.max(0,k-.1)*4.1);
      inject(powderStart+j,x,y,z,puff*1.6);
    });
    inject(burnCount,-15,22.6,-34,dust);
    inject(burnCount+1,-9,21.9,-41,dust*0.7);
    impacts.forEach(({x,y,z,time},j)=>{
      const dt = t-time;
      const kick = .94*smoothstep(-.105,.075,dt)*Math.exp(-Math.max(0,dt-.07)*6.5);
      const drift = .10*smoothstep(0,.4,dt)*Math.exp(-Math.max(0,dt)*.61);
      inject(burnCount+2+j,x,y,z,kick+drift);
    });
  }
  return values;
}

const kernel = /* wgsl */ `
${windWGSL}
struct Step { wind: vec4f, sites: array<vec4f,${sites}> }
@group(0) @binding(0) var previous: texture_3d<f32>;
@group(0) @binding(1) var linearFilter: sampler;
@group(0) @binding(2) var field: texture_storage_3d<rgba8unorm,write>;
@group(0) @binding(3) var<uniform> stepData: Step;

@compute @workgroup_size(4,4,4)
fn advect(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id)+0.5;
  let wind = stepData.wind;
  let heat = textureLoad(previous,id,0).g;
  let drift = vec3f(0.52*sin(p.y*0.75+p.z*0.7-wind.w*2.0),
                    0.18*cos(p.x*0.6+wind.w)+0.47*heat,
                    0.26*sin(p.x*0.42-p.y*0.31+wind.w));
  let local = gust((id.z*${height}u+id.y)*${width}u+id.x,wind.w);
  let advection = local / (vec3f(${pitch}) * ${hz}.);
  let uv = (p-wind.xyz-drift-advection)/vec3f(textureDimensions(previous));
  var q = textureSampleLevel(previous,linearFilter,uv,0.0).rgba*vec4f(0.946,0.52,0.902,0.735);
  for (var i = 0; i < ${sites}; i++) {
    let site = stepData.sites[i];
    if (site.w<=0.0) { continue; }
    let d = (p-site.xyz)*vec3f(${pitch.join(",")});
    let r = dot(d,d);
    if (i < ${burnCount}) {
      let burn = max(0.0,1.0-r*0.29)*site.w;
      q += vec4f(0.43*burn, burn*burn*1.72, 0, 0);
    } else if (i >= ${powderStart}) {
      q.a += max(0.,1.-r*.14)*site.w*.64;
    } else {
      q.b += max(0.0,1.0-r*select(0.039,0.16,i>=${burnCount+2}))*site.w*0.64;
    }
  }
  textureStore(field,id,q);
}`;

async function simulateGPU(gpu, params, grid, seeds) {
  const adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  try {
    device.pushErrorScope("validation");
    const size = [width,height,depth];
    const fields = [0,1].map(() => device.createTexture({
      size, dimension:"3d", format:"rgba8unorm",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
    }));
    const linear = device.createSampler({minFilter:"linear",magFilter:"linear"});
    const input = device.createBuffer({size:params.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(input,0,params);
    const storage = values => {
      const buf=device.createBuffer({size:values.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
      device.queue.writeBuffer(buf,0,values);
      return {buffer:buf};
    };
    const velocity=storage(grid);
    const pathBytes=spray.count*spray.steps*16;
    const path=device.createBuffer({size:pathBytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const result = device.createBuffer({size:frames*bytes+pathBytes,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const pipeline = await device.createComputePipelineAsync({
      layout:"auto", compute:{module:device.createShaderModule({code:kernel}),entryPoint:"advect"}
    });
    const commands = device.createCommandEncoder();
    const carry = await device.createComputePipelineAsync({
      layout:"auto", compute:{module:device.createShaderModule({code:sprayWGSL}),entryPoint:"carry"}
    });
    const pass = commands.beginComputePass();
    pass.setPipeline(carry);
    pass.setBindGroup(0,device.createBindGroup({layout:carry.getBindGroupLayout(0), entries:[
      {binding:0,resource:storage(seeds)}, {binding:1,resource:{buffer:path}}, {binding:4,resource:velocity}
    ]}));
    pass.dispatchWorkgroups(spray.count/64);
    pass.end();
    commands.copyBufferToBuffer(path,0,result,frames*bytes,pathBytes);
    const views = fields.map(tex => tex.createView());
    for (let i=0; i<frames; i++) {
      const pass = commands.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,device.createBindGroup({
        layout:pipeline.getBindGroupLayout(0),
        entries:[views[1-i%2],linear,views[i%2],{buffer:input,offset:i*stride*4,size:stride*4},velocity]
          .map((resource,binding) => ({resource,binding}))
      }));
      pass.dispatchWorkgroups(width/4,height/4,depth/4);
      pass.end();
      commands.copyTextureToBuffer({texture:fields[i%2]},
        {buffer:result,offset:i*bytes,bytesPerRow:width*4,rowsPerImage:height},size);
    }
    device.queue.submit([commands.finish()]);
    const error = await device.popErrorScope();
    if (error) throw error;
    await result.mapAsync(GPUMapMode.READ);
    const mapped=result.getMappedRange();
    const data = new Uint8Array(mapped,0,frames*bytes).slice();
    const paths = new Float32Array(mapped,frames*bytes).slice();
    result.unmap();
    if (!data.some(Boolean)) throw Error("Empty wake volume");
    if (!paths.some(Boolean) || !paths.every(Number.isFinite)) throw Error("Invalid powder paths");
    return {data,paths};
  } finally { device.destroy(); }
}

// Same backtrace and source law for browsers without storage textures.
function simulateCPU(params,grid) {
  const local=[0,0,0];
  const data = new Uint8ClampedArray(bytes*frames);
  const row = width*4, slab = row*height;
  for (let i=1; i<frames; i++) {
    const prev = data.subarray((i-1)*bytes,i*bytes), next = data.subarray(i*bytes);
    const f = params.subarray(i*stride), t = f[3];
    for (let z=0;z<depth;z++) for (let y=0;y<height;y++) {
      const vx = f[0]+0.52*Math.sin((y+.5)*.75+(z+.5)*.7-t*2);
      for (let x=0;x<width;x++) {
        const idx = z*slab+y*row+x*4;
        if (t>7.4 && t<16) gust(grid,idx/4,t,local);
        else local.fill(0);
        const a = Math.min(width-1.001,Math.max(0,x-vx-local[0]/hz));
        const b = Math.min(height-1.001,Math.max(0,y-f[1]-local[1]/hz-.18*Math.cos((x+.5)*.6+t)-.47*prev[idx+1]/255));
        const c = Math.min(depth-1.001,Math.max(0,z-f[2]-local[2]/(hz*pitch[2])-.26*Math.sin((x+.5)*.42-(y+.5)*.31+t)));
        const base = (a|0)*4+(b|0)*row+(c|0)*slab;
        const u = a%1, v = b%1, w = c%1;
        for (let channel=0;channel<4;channel++) {
          const j = base+channel, k = j+slab;
          const low = (prev[j]*(1-u)+prev[j+4]*u)*(1-v)+(prev[j+row]*(1-u)+prev[j+row+4]*u)*v;
          const high = (prev[k]*(1-u)+prev[k+4]*u)*(1-v)+(prev[k+row]*(1-u)+prev[k+row+4]*u)*v;
          next[idx+channel] = (low*(1-w)+high*w)*(channel===0 ? .946 : channel===1 ? .52 : channel===2 ? .902 : .735);
        }
      }
    }
    for (let k=4;k<=4*sites;k+=4) {
      if (!f[k+3]) continue;
      const indexOfSite = k/4-1;
      const burning = indexOfSite < burnCount;
      const radius = burning ? 2 : 5.1;
      for (let z=0;z<depth;z++) for (let y=0;y<height;y++) {
        if (Math.abs(y+.5-f[k+1])>radius || Math.abs(z+.5-f[k+2])*pitch[2]>radius) continue;
        for (let x=0;x<width;x++) {
          const r = ((x+.5-f[k])*pitch[0])**2+((y+.5-f[k+1])*pitch[1])**2+((z+.5-f[k+2])*pitch[2])**2;
          const rate = Math.max(0,1-r*(burning ? .29 : indexOfSite>=powderStart ? .14 : indexOfSite>=burnCount+2 ? .16 : .039))*f[k+3]*255;
          const index = z*slab+y*row+x*4;
          if (indexOfSite>=powderStart) next[index+3] += .64*rate;
          else if (!burning) next[index+2] += .64*rate;
          else {
            next[index] += .43*rate;
            next[index+1] += 1.72*rate*rate/255;
          }
        }
      }
    }
  }
  return new Uint8Array(data.buffer);
}

export async function bakeWake(gpu = globalThis.navigator?.gpu) {
  const params = forcing(), grid=windGrid(), seeds=spraySeeds();
  if (gpu) {
    try {
      const result = await simulateGPU(gpu,params,grid,seeds);
      if (result) return {...result,backend:"WebGPU"};
    } catch (error) {
      console.warn("Second Sun yard smoke using CPU", error);
    }
  }
  return {data:simulateCPU(params,grid),paths:carryCPU(grid,seeds),backend:"CPU"};
}

export function uploadWake(gl,{data,paths,backend}) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D,texture);
  gl.texStorage3D(gl.TEXTURE_3D,1,gl.RGBA8,width*4,height*6,depth*3);
  for (let i=0;i<frames;i++) {
    gl.texSubImage3D(gl.TEXTURE_3D,0,(i%4)*width,(i>>2)%6*height,Math.floor(i/24)*depth,
      width,height,depth,gl.RGBA,gl.UNSIGNED_BYTE,data.subarray(i*bytes,(i+1)*bytes));
  }
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_3D,filter,gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_3D,null);
  const trajectories=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,trajectories);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,spray.count,spray.steps,0,gl.RGBA,gl.FLOAT,paths);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D,filter,gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D,null);
  return {texture,trajectories,backend,vramBytes:data.byteLength+paths.byteLength};
}

// Half-voxel inset prevents bleeding between adjacent time slices.
export const sampleWakeGLSL = /* glsl */ `
uniform highp sampler3D uWake;
const vec3 yardMin = vec3(${origin.join(",")});
const vec3 yardSize = vec3(${[width,height,depth].map((n,j)=>n*pitch[j]).join(",")});
vec4 yardSample(vec3 uv, float f) {
  vec3 voxel = vec3(${width},${height},${depth});
  vec3 index = vec3(mod(f,4.0),mod(floor(f/4.0),6.0),floor(f/24.0));
  return textureLod(uWake,(clamp(uv,0.5/voxel,1.0-0.5/voxel)+index)/vec3(4,6,3),0.0);
}
vec4 yardField(vec3 uv, float t) {
  float f = clamp((t-${start})*${hz}.0,0.0,${frames-1}.0);
  return mix(yardSample(uv,floor(f)),yardSample(uv,ceil(f)),fract(f));
}`;
