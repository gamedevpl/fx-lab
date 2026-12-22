// Runs the gas in fixed steps, so the same instant always looks the same.
import * as code from "./gas.wgsl.js";
import { groundZero, curve, fireballRadius } from "../src/blast.js";

export const release = 1.6;        // the ball floats freely from here on
export const stepLength = .2;
// Late in its rise the cloud moves slowly while the far shot runs
// ten times faster than life. Longer steps and fewer sweeps are enough there.
const late = 30, isLate = clock => clock > late-1e-6;
export const stepAfter = clock => isLate(clock) ? 1.5*stepLength : stepLength;
const period = 3;                  // seconds until a set of fine billows starts afresh
const levels = 5;
const wide = curve([[0,3500],[release,3500],[8,3900],[18,4700],[42,6300],[62,8000],[90,9800]], 1);
export const settings = { lift:9.6, kick:172, ring:1.1, rough:.58, stir:1.75, churn:3.72, cooling:.065, dust:.8, seed:.12, lean:[.08,.03] };

export function helpers(device) {
  const volume = (size, format = "rgba16float", mipLevelCount = 1) => device.createTexture({ dimension:"3d", size, format, mipLevelCount,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
  const pipeline = (label, source) => device.createComputePipelineAsync({ label, layout:"auto",
    compute:{ module: device.createShaderModule({ label, code: source }), entryPoint:"main" } });
  const bind = (pipe, resources) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0),
    // An empty place stands for something this shader never reads.
    entries: resources.flatMap((r, binding) => r ? [{ binding, resource: r instanceof GPUTexture ? r.createView() : r instanceof GPUBuffer ? { buffer:r } : r }] : []) });
  const uniform = size => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  return { volume, pipeline, bind, uniform };
}

export async function createGas(device, cells) {
  const { volume, pipeline, bind, uniform } = helpers(device);
  const names = ["ignite","carry","sharpen","origin","clear","divergence","relax","restrict","prolong","project"];
  const pipes = Object.fromEntries(await Promise.all(names.map(async n => [n, await pipeline(n, code[n + "Code"])])));
  const lin = device.createSampler({ magFilter:"linear", minFilter:"linear" });
  const rep = device.createSampler({ magFilter:"linear", minFilter:"linear", mipmapFilter:"linear", addressModeU:"repeat", addressModeV:"repeat", addressModeW:"repeat" });
  const noise = volume([128,128,128], "rgba8unorm", 5);
  {
    const at = baseMipLevel => noise.createView({ baseMipLevel, mipLevelCount:1 });
    const [make, halve] = await Promise.all([pipeline("noise", code.noiseCode), pipeline("halve", code.halveCode)]), encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
    pass.setPipeline(make); pass.setBindGroup(0, bind(make, [at(0)])); pass.dispatchWorkgroups(32,32,32);
    pass.setPipeline(halve);
    for (let i = 1; i < 5; i++) { pass.setBindGroup(0, bind(halve, [at(i-1), at(i)])); pass.dispatchWorkgroups(...Array(3).fill(Math.ceil((128 >> i)/4))); }
    pass.end();
    device.queue.submit([encoder.finish()]);
  }
  const half = cells.map(n => n/2);
  // The solver always ends a step with its result in slot 0 or 1.
  const vel = [0,1,2].map(() => volume(cells)), gas = [0,1,2].map(() => volume(cells));
  const from = [0,1].map(() => [0,1,2].map(() => volume(half)));
  const info = uniform(112);

  const grids = Array.from({ length:levels }, (_, i) => cells.map(n => n >> i));
  const storage = n => device.createBuffer({ size: 4*n[0]*n[1]*n[2], usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const press = grids.map(storage), rhs = grids.map(storage);
  const shape = grids.map(n => [0,1].map(colour => {
    const b = uniform(16); device.queue.writeBuffer(b, 0, new Int32Array([...n, colour])); return b;
  }));
  const sweep = grids.map((_, i) => [0,1].map(c => bind(pipes.relax, [shape[i][c], press[i], rhs[i]])));
  const down = grids.slice(1).map((_, i) => bind(pipes.restrict, [shape[i][0], press[i], rhs[i], rhs[i+1], press[i+1]]));
  const up = grids.slice(1).map((_, i) => bind(pipes.prolong, [shape[i][0], press[i], press[i+1]]));

  const base = [info, lin, rep, noise];
  const groups = [0,1].map(a => {
    const b = 1-a;
    return {
      ignite: bind(pipes.ignite, [info, null, rep, noise, vel[a], gas[a]]),
      carry: bind(pipes.carry, [info, lin, null, null, vel[a], gas[a], vel[2], gas[2]]),
      // Velocity goes back into slot a after the pressure step reads slot b.
      sharpen: bind(pipes.sharpen, [...base, vel[a], gas[a], vel[2], gas[2], vel[b], gas[b]]),
      origin: bind(pipes.origin, [info, lin, null, null, vel[a], ...from[a], ...from[b]]),
      clear: bind(pipes.clear, from[a]),
      divergence: bind(pipes.divergence, [shape[0][0], vel[b], rhs[0]]),
      project: bind(pipes.project, [shape[0][0], press[0], vel[b], vel[2]]),
    };
  });

  let now = 0, clock = 0, count = 0, born = [0,0], size = 0, stage = 0, ahead;
  const cornerAt = tau => { const dx = wide(tau)/cells[0]; return [groundZero[0]-cells[0]*dx/2, 5, groundZero[2]-cells[2]*dx/2, dx]; };
  let grid = cornerAt(0);
  const groupsOf = n => n.map(v => Math.ceil(v/4));
  function run(pass, name, group, n = cells) { pass.setPipeline(pipes[name]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...groupsOf(n)); }
  // Grid diffusion and the size of resolved eddies change the late rise.
  // Match the medium grid's plume without changing the initial impulse.
  const liftScale = cells[0] === 96 ? 1.33 : cells[0] === 160 ? 1.18 : 1;
  function write(before, after, dt, again, at = clock) {
    const k = settings;
    device.queue.writeBuffer(info, 0, new Float32Array([...before, ...after, dt, at, size, k.seed, ...cells, 0,
      k.lift*liftScale, k.kick, k.ring, k.rough, k.stir, k.churn, k.cooling, k.dust, ...again, ...k.lean]));
  }
  function relax(pass, i, times) {
    const n = [grids[i][0]/2, grids[i][1], grids[i][2]];
    for (let k = 0; k < times; k++) for (const c of [0,1]) run(pass, "relax", sweep[i][c], n);
  }
  function cycle(pass, i) {
    if (i === levels-1) return relax(pass, i, 12);
    const times = isLate(clock) ? 1 : 2;
    relax(pass, i, times); run(pass, "restrict", down[i], grids[i+1]);
    cycle(pass, i+1);
    run(pass, "prolong", up[i], grids[i]); relax(pass, i, times);
  }

  const api = {
    cells, half, noise, lin, rep,
    get tau() { return clock; }, get grid() { return grid; }, get slot() { return now; }, get steps() { return count; },
    get velocity() { return vel[now]; }, get density() { return gas[now]; }, get travelled() { return from[now]; },
    vel, gas, from,
    phase(tau) {
      const [a, b] = born.map(t => { const u = Math.min(1, Math.max(0, (tau-t)/period)); return 1-Math.abs(2*u-1); });
      // One set alone is enough most of the time, which saves half the lookups.
      const k = Math.min(1, Math.max(0, (a-b)*1.6+.5)), w = k*k*(3-2*k); return [w, 1-w];
    },
    // The ball before it lifts off. Its size comes from measurements.
    ignite(tau) {
      clock = Math.min(tau, release); count = 0; now = 0; stage = 0; grid = cornerAt(clock); size = Math.max(1, fireballRadius(clock)*.96);
      born = [release-period/2, release];
      write(grid, grid, 0, [1,1]);
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(press[0]);
      const pass = encoder.beginComputePass();
      run(pass, "ignite", groups[now].ignite); run(pass, "clear", groups[now].clear, half);
      pass.end(); device.queue.submit([encoder.finish()]);
    },
    // One step in three parts, so no frame has to carry it whole. The state on
    // show stays untouched until the last part. Returns true once it is done.
    part(timestampWrites) {
      if (count === 0 && clock < release) api.ignite(release);
      if (stage === 0) {
        const dt = stepAfter(clock), next = clock+dt;
        ahead = { clock: next, grid: cornerAt(next), again: born.map(t => next-t > period ? 1 : 0) };
        write(grid, ahead.grid, dt, ahead.again, next);
      }
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass({ timestampWrites }), g = groups[now];
      if (stage === 0) { run(pass, "carry", g.carry); run(pass, "origin", g.origin, half); }
      if (stage === 1) { run(pass, "sharpen", g.sharpen); run(pass, "divergence", g.divergence); }
      if (stage === 2) { cycle(pass, 0); run(pass, "project", g.project); }
      pass.end();
      // The projected velocity becomes the current one.
      if (stage === 2) encoder.copyTextureToTexture({ texture: vel[2] }, { texture: vel[1-now] }, cells);
      device.queue.submit([encoder.finish()]);
      stage = (stage+1)%3;
      if (stage) return false;
      now = 1-now; count++; clock = ahead.clock; grid = ahead.grid; born = born.map((t, i) => ahead.again[i] ? clock : t);
      return true;
    },
    // Parts of work until the gas has reached this instant.
    due(tau) { let n = -stage, t = Math.max(clock, release); while (t < tau-1e-4 && n < 99) { t += stepAfter(t); n += 3; } return n; },
    step(timestampWrites) { while (!api.part(timestampWrites)) timestampWrites = undefined; },
    get between() { return stage; },
  };
  return api;
}
