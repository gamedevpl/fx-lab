// Draws the gas. A small noisy picture is marched every frame and settles over
// the previous ones, so the full size costs little.
import * as code from "./view.wgsl.js";
import { reliefTexture } from "./relief.js";
import { helpers } from "./gas.js";
import { deckOpening, shockRadius } from "../src/blast.js";

const names = ["flow","instant","medium","shape","gather","map","spill","march","settle","shrink","grow","meter"];
const step = (a, b, x) => { const k = Math.min(1, Math.max(0, (x-a)/(b-a))); return k*k*(3-2*k); };

export async function createView(device, gas, format) {
  const { volume, pipeline, bind, uniform } = helpers(device);
  const module = device.createShaderModule({ label:"develop", code: code.developCode });
  const [develop, ...made] = await Promise.all([
    device.createRenderPipelineAsync({ label:"develop", layout:"auto", vertex:{ module, entryPoint:"corner" }, fragment:{ module, entryPoint:"develop", targets:[{ format }] } }),
    ...names.map(n => pipeline(n, code[n + "Code"]))]);
  const pipes = Object.fromEntries(names.map((n, i) => [n, made[i]]));
  const info = uniform(288), { lin, rep, noise, cells, half } = gas, quarter = cells.map(n => n/4);
  const gapPipes = await Promise.all([0,1,2].map(axis => device.createComputePipelineAsync({ label:"gap", layout:"auto",
    compute:{ module: device.createShaderModule({ code: code.gapCode }), entryPoint:"main", constants:{ axis } } })));
  const gap = [0,1].map(() => volume(half));
  const flat = (w, h, f = "rgba16float") => device.createTexture({ size:[w, h], format:f, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
  const instant = volume(cells, "rgba8unorm"), medium = volume(half), face = volume(half), open = volume(half);
  const light = [0,1].map(() => volume(quarter)), lightWay = [0,1].map(() => volume(quarter));
  const relief = reliefTexture(device);
  const map = flat(1024, 1024), spill = [0,1].map(() => flat(96, 64));
  const lens = device.createBuffer({ size:16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const mapGroup = bind(pipes.map, [null, null, rep, noise, map]);
  const instantGroups = [0,1].map(a => bind(pipes.instant, [info, lin, null, null, gas.vel[a], gas.gas[a], instant, gas.history[0]]));
  const flow = [0,1,2].map(() => volume(half));
  const flowGroups = [0,1].map(a => bind(pipes.flow, [info,lin,null,null,gas.vel[a],...gas.from[a],...flow,...gas.history.slice(1)]));
  const mediumGroup = bind(pipes.medium, [info, lin, null, null, instant, medium]);
  const shapeGroup = bind(pipes.shape, [info, lin, null, null, medium, face, open]);
  const gapGroups = [[face, gap[1]], [gap[1], gap[0]], [gap[0], gap[1]]].map((g, i) => bind(gapPipes[i], [null, null, null, null, ...g]));
  const gatherGroups = [0,1].map(a => bind(pipes.gather, [info, lin, null, null, medium, light[a], lightWay[a], light[1-a], lightWay[1-a]]));
  const spillGroups = [0,1].map(a => bind(pipes.spill, [info, lin, null, null, medium, spill[a], spill[1-a]]));

  let targets, size = [0,0], small = [0,0], frame = 0, lit = 0, spilt = 0, shownTau = 0, last, mapped = false;
  function resize(width, height, scale) {
    const next = [Math.max(8, Math.round(width*scale)), Math.max(8, Math.round(height*scale))];
    const same = targets && size[0] === width && size[1] === height;
    if (same && next[0] === small[0]) return false;
    targets?.small.forEach(t => t.destroy());
    small = next;
    const now = flat(...small), depth = flat(...small, "r32float");
    const fit = past => ({ small: [now, depth],
      march: [0,1].map(b => [0,1].map(c => bind(pipes.march, [info, lin, rep, noise, map, instant, face, open, ...flow, light[b], lightWay[b], spill[c], now, depth, gap[1], relief]))),
      settle: [0,1].map(a => [0,1].map(s => bind(pipes.settle, [info, lin, null, null, now, depth, past[a], past[1-a], gas.vel[s]]))) });
    // A new size of the noisy picture alone keeps everything it settled into.
    if (same) { Object.assign(targets, fit(targets.past)); return false; }
    targets?.all.forEach(t => t.destroy());
    size = [width, height];
    const past = [0,1].map(() => flat(width, height));
    const chain = [], grown = [];
    for (let w = width >> 1, h = height >> 1; chain.length < 7 && Math.min(w, h) >= 6; w >>= 1, h >>= 1) { chain.push(flat(w, h)); grown.push(flat(w, h)); }
    const top = chain.length-1;
    targets = {
      all: [...past, ...chain, ...grown], chain, past, ...fit(past),
      shrink: [0,1].map(a => chain.map((t, i) => bind(pipes.shrink, [lin, i ? chain[i-1] : past[1-a], t]))),
      grow: chain.slice(0, top).map((t, i) => bind(pipes.grow, [lin, i === top-1 ? chain[top] : grown[i+1], t, grown[i]])),
      meter: bind(pipes.meter, [info, null, null, null, chain[Math.min(top, 4)], lens]),
      develop: [0,1].map(a => device.createBindGroup({ layout: develop.getBindGroupLayout(0), entries: [
        { binding:0, resource:{ buffer:info } }, { binding:1, resource:lin }, { binding:4, resource:past[1-a].createView() },
        { binding:5, resource:grown[0].createView() }, { binding:6, resource:{ buffer:lens } }] })),
    };
    return true;
  }

  function camera(pose, aspect) {
    const { yaw, pitch, fov, position } = pose, c = Math.cos(pitch), tan = Math.tan(fov*Math.PI/360);
    const way = [-Math.sin(yaw)*c, Math.sin(pitch), -Math.cos(yaw)*c], right = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const up = [right[1]*way[2]-right[2]*way[1], right[2]*way[0]-right[0]*way[2], right[0]*way[1]-right[1]*way[0]];
    return { eye: position, way, right: right.map(v => v*tan*aspect), up: up.map(v => v*tan), pixel: 2*tan };
  }
  const heat = tau => tau <= 0 ? 300 : Math.min(7600, 7500*(Math.max(tau, .87)/.87)**-.25) * (tau < .87 ? .8+.2*step(.05, .87, tau) : 1);

  // Light under the overcast. It comes up at once and fades with the ball.
  const flash = tau => tau <= 0 ? 0 : (1-Math.exp(-tau/.018))*Math.exp(-tau/7);

  return {
    lens, resize, get size() { return size; }, get marched() { return small; },
    // options: tau, pose, grey, restart, bias, dt, steps, crown [height, radius], fine
    draw(target, o, stamps = () => undefined) {
      const { tau, pose, restart } = o; if (restart) frame = 0; // a shot always starts the same way
      const cam = camera(pose, size[0]/size[1]), was = restart || !last ? cam : last;
      const [a, b] = gas.phase(tau), k = frame % 32 + 1;
      const halton = base => { let f = 1, r = 0; for (let i = k; i > 0; i = Math.floor(i/base)) { f /= base; r += f*(i % base); } return r-.5; };
      const crown = o.crown, passed = restart ? 0 : Math.max(-.2, Math.min(.2, tau-shownTau));
      device.queue.writeBuffer(info, 0, new Float32Array([
        ...cam.eye, tau, ...cam.right, flash(tau), ...cam.up, tau <= 0 ? 0 : 1-step(.8, 3, tau), ...cam.way, heat(tau),
        ...gas.grid, ...cells, gas.steps ? Math.max(0, gas.tau-tau) : 0, ...small, ...size,
        a, b, deckOpening(tau), tau <= 0 ? -5000 : shockRadius(tau),
        +o.grey, frame % 4096, restart ? 1 : 0, cam.pixel/small[1], halton(2), halton(3), o.bias ?? 1, Math.min(.1, o.dt),
        ...was.eye, passed, ...was.right, 0, ...was.up, 0, ...was.way, 0,
        18, crown[0], -780, crown[1], ...(o.fine ?? [525, 186]), 1/22, o.steps ?? 150,
        ...gas.previousGrid, gas.interval, 0, 0, 0]));
      last = cam; shownTau = tau;
      const encoder = device.createCommandEncoder(), i = frame & 1;
      const run = (pass, name, group, n, by = 4) => { pass.setPipeline(pipes[name]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...n.map((v, j) => Math.ceil(v/(j < 2 || n.length === 3 ? by : 1)))); };
      let pass = encoder.beginComputePass({ timestampWrites: stamps("light") });
      if (!mapped) { run(pass, "map", mapGroup, [1024,1024], 8); mapped = true; }
      run(pass, "flow", flowGroups[gas.slot], half);
      run(pass, "instant", instantGroups[gas.slot], cells); // Shade changes slowly. While somebody watches, its parts take turns.
      if (!o.thrifty || restart || i) { run(pass, "medium", mediumGroup, half); run(pass, "shape", shapeGroup, half); }
      if (!o.thrifty || restart || !i) for (let j = 0; j < 3; j++) { pass.setPipeline(gapPipes[j]); pass.setBindGroup(0, gapGroups[j]); pass.dispatchWorkgroups(...half.map(n => Math.ceil(n/4))); }
      // After a jump the light needs a few bounces before it is worth showing.
      // Between jumps the two light passes take turns.
      if (+o.grey !== 1) {
        for (let j = restart ? 5 : o.thrifty ? frame & 1 : 1; j > 0; j--) { run(pass, "gather", gatherGroups[lit], quarter); lit = 1-lit; }
        if (!o.thrifty || restart || !(frame & 1)) { run(pass, "spill", spillGroups[spilt], [96,64], 8); spilt = 1-spilt; }
      }
      pass.end();
      pass = encoder.beginComputePass({ timestampWrites: stamps("march") });
      run(pass, "march", targets.march[lit][spilt], small, 8); pass.end();
      pass = encoder.beginComputePass({ timestampWrites: stamps("lens") });
      run(pass, "settle", targets.settle[i][gas.slot], size, 8);
      targets.chain.forEach((t, j) => run(pass, "shrink", targets.shrink[i][j], [t.width, t.height], 8));
      for (let j = targets.grow.length-1; j >= 0; j--) run(pass, "grow", targets.grow[j], [targets.chain[j].width, targets.chain[j].height], 8);
      run(pass, "meter", targets.meter, [1,1], 1); pass.end();
      const paint = encoder.beginRenderPass({ colorAttachments:[{ view: target.createView(), loadOp:"clear", storeOp:"store" }] });
      paint.setPipeline(develop); paint.setBindGroup(0, targets.develop[i]); paint.draw(3); paint.end();
      frame++;
      return encoder;
    },
  };
}
