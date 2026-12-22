// Frozen visibility of the flash in the clearing. A rolling horizon per
// light direction leaves a cool print even after an occluder moves away.
import { BARN_POS, CABIN_POS, roadCenterX, terrainH, WORLD, smoothstep } from "./terrain.js";
import { buildHeroTrees, getApcState } from "./scene.js";

export const heatBounds = [-32, -104, 64, 128];
const width = 256, height = 512;
const scale = width / heatBounds[2];
// Offsets in 64ths of a cell. Four different heights and horizontal
// shears give the cast shadow a penumbra which widens away from the caster.
const rays = [[-4,14],[1,8],[3,19],[7,12]];

// The road and the reverse use the same event time. The old valley clock
// only drives the baked debris. Seeking never has to integrate heat again.
export function roadHeat(tau) {
  const film = smoothstep(.001, .042, tau);
  const soak = smoothstep(.032, .188, tau);
  const crust = .32*film + .52*soak + .16*smoothstep(.19, .28, tau);
  const steam = (.38*film + .62*smoothstep(.025,.146,tau)) *
    (1-.76*smoothstep(.204,.261,tau)) * (1-smoothstep(.267,.30,tau));
  return [crust, steam];
}

// Post positions along the bent verge of the baked fence.
export function fencePost(i) {
  const z = -26.1 - i*3.9, x = roadEdge(z);
  return [x, terrainH(x,z), z];
}
const roadEdge = z => roadCenterX(z) - 5.96;

export function heatPulse(t) {
  const age = t - WORLD.DET_TIME;
  return [smoothstep(0.06, 1.65, age),
    smoothstep(0.18, 0.9, age) * (1 - smoothstep(4.05, 5.86, age))];
}

export function blockers(carrierTime = WORLD.DET_TIME) {
  const field = new Float32Array(width * height);
  function stamp(x, z, radius, profile) {
    const u = (x - heatBounds[0]) * scale, v = (z - heatBounds[1]) * scale;
    const r = Math.ceil(radius * scale);
    for (let j = Math.max(0, Math.floor(v-r)); j < Math.min(height,v+r); j++) {
      for (let i = Math.max(0, Math.floor(u-r)); i < Math.min(width,u+r); i++) {
        const h = profile((i+0.5-u)/scale,(j+0.5-v)/scale);
        field[j*width+i] = Math.max(field[j*width+i],h);
      }
    }
  }
  for (const tree of buildHeroTrees()) {
    const r = tree.height * 0.187;
    stamp(tree.x, tree.z, r, (dx,dz) => {
      const t = Math.hypot(dx,dz) / r;
      return t >= 1 ? 0 : tree.y + tree.height * (1 - t*0.86);
    });
  }
  for (const [site,w,d,h] of [[CABIN_POS,5.1,3.8,5.9],[BARN_POS,3.7,2.9,4.7]]) {
    const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
    const top = terrainH(site.x, site.z) + h;
    stamp(site.x,site.z,7,(x,z) => {
      const along = Math.abs(x*s+z*c);
      return along < d && Math.abs(x*c-z*s) < w ? top - 0.58*along : 0;
    });
  }
  for (let i=0;i<12;i++) {
    const [x,y,z] = fencePost(i);
    stamp(x,z,.19,()=>y+1.50);
  }
  const {pos,hullMat:m} = getApcState(carrierTime);
  stamp(pos[0],pos[2],5,(x,z) =>
    Math.abs(m[0]*x + m[2]*z)<1.42 && Math.abs(m[8]*x+m[10]*z)<3.62 ? pos[1]+2.35 : 0);
  return field;
}

// Each column follows a sheared ray. Store four shadow heights in RGBA8,
// with a quarter unit per code. The receiver can be above the ground.
export function cpuHorizon(field) {
  const out = new Uint8Array(field.length*4);
  rays.forEach(([dx,dy],k) => {
    const drop = dy / (64 * scale);
    for (let col = -height/8; col < width+height/8; col++) {
      let top = 0;
      for (let y = 0; y < height; y++) {
        const x = col - ((y*dx)>>6);
        if (x < 0 || x >= width) continue;
        const i = y * width + x;
        top = Math.max(top-drop,field[i]);
        out[i*4+k] = Math.floor(top*4+0.5);
      }
    }
  });
  return out;
}

// On GPU, evaluate independent receiver rays in parallel. No per-frame
// interop, external texture, or dependence on the previous playback time.
const kernel = /* wgsl */ `
@group(0) @binding(0) var<storage,read> field: array<f32>;
@group(0) @binding(1) var<storage,read_write> result: array<u32>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let x = i32(id.x);
  let y = i32(id.y);
  let slopes = array<vec2i,4>(${rays.map(r => 'vec2i('+r+')').join(',')});
  var packed = 0u;
  for (var k = 0u; k < 4u; k++) {
    let dir = slopes[k];
    let col = x + ((y*dir.x) >> 6u);
    let loss = f32(dir.y) / ${64*scale}.0;
    var top = 0.0;
    for (var j = y; j >= 0; j--) {
      let i = col - ((j*dir.x) >> 6u);
      if (i < 0 || i >= ${width}) { break; }
      top = max(top,field[j*${width}+i] - f32(y-j)*loss);
    }
    packed |= u32(top*4.0+0.5) << (8u*k);
  }
  result[y*${width}+x] = packed;
}`;

async function gpuHorizon(gpu,field) {
  const adapter = await gpu.requestAdapter();
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  const device = await adapter.requestDevice();
  try {
    const usage = GPUBufferUsage;
    const buffer = flags => device.createBuffer({size:field.byteLength, usage:flags});
    const input = buffer(usage.STORAGE | usage.COPY_DST);
    const output = buffer(usage.STORAGE | usage.COPY_SRC);
    const readback = buffer(usage.MAP_READ | usage.COPY_DST);
    device.queue.writeBuffer(input,0,field);
    const pipeline = await device.createComputePipelineAsync({
      layout:"auto", compute:{ module:device.createShaderModule({code:kernel}), entryPoint:"main" }
    });
    const commands = device.createCommandEncoder();
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,device.createBindGroup({
      layout:pipeline.getBindGroupLayout(0),
      entries:[input,output].map((buffer,binding)=>({binding,resource:{buffer}}))
    }));
    pass.dispatchWorkgroups(width/8,height/8);
    pass.end();
    commands.copyBufferToBuffer(output,0,readback,0,field.byteLength);
    device.queue.submit([commands.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const data = new Uint8Array(readback.getMappedRange()).slice();
    readback.unmap();
    return data;
  } finally {
    device.destroy();
  }
}

export async function bakeHeat(gpu = globalThis.navigator?.gpu, carrierTime) {
  const field = blockers(carrierTime);
  if (gpu) {
    try {
      const data = await gpuHorizon(gpu,field);
      if (data) return {width,height,data,backend:"WebGPU"};
    } catch (error) {
      console.warn("Second Sun thermal visibility using CPU",error);
    }
  }
  return {width,height,data:cpuHorizon(field),backend:"CPU"};
}

export function uploadHeat(gl,{width,height,data,backend}) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D,null);
  return {texture,backend,vramBytes:data.byteLength};
}
