import { filmSampling } from "../src/quality.js";
// Perihelion, live: the gas is solved and drawn while you watch.
import { createGas, release, stepAfter } from "./gas.js";
import { createView } from "./view.js";
import { cloudTop, fireballRadius } from "../src/blast.js";
import { filmPose } from "../src/film.js";
import { createPace } from "../src/pace.js";

export const shots = [
  { id:"near", start:200, length:9.4, name:"Nad chmurami, blisko" },
  { id:"far", start:500, length:12, name:"Nad chmurami, daleko" },
];
export const qualities = {
  low: { cells:[96,128,96], scale:.33, steps:110 },
  medium: { cells:[112,144,112], filmCells:[128,160,128], scale:.42, steps:150 },
  high: { cells:[160,192,160], scale:.5, steps:190 },
};

export async function start(canvas, { quality = "medium", sharpness, film = false, profile, onLost } = {}) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference:"high-performance" });
  if (!adapter) throw new Error("WebGPU");
  const timed = adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice({ requiredFeatures: timed ? ["timestamp-query"] : [] });
  device.lost.then(e => e.reason !== "destroyed" && onLost?.(e.message));
  const errors = []; device.onuncapturederror = e => { errors.push(e.error.message); console.error(e.error.message); };
  const context = canvas.getContext("webgpu"), format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode:"opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const q = { ...qualities[quality] }; if (sharpness) q.scale = sharpness;
  if (film) q.steps = Math.max(q.steps,220);
  // Reserve time for temporal reconstruction and the lens at interactive
  // rates. A film retains the original grid, as does the high preset.
  if (film && q.filmCells) q.cells = q.filmCells;
  if (film && profile) { const spec=filmSampling(profile); q.cells=spec.cells; q.steps=spec.steps; }
  const gas = await createGas(device, q.cells), view = await createView(device, gas, format);

  // GPU time of each part, read back without waiting for it.
  const parts = ["step","light","march","lens"], ms = Object.fromEntries(parts.map(p => [p, 0]));
  const raw = Object.fromEntries(parts.map(p => [p, []]));
  const queries = timed && device.createQuerySet({ type:"timestamp", count:8 });
  const resolved = timed && device.createBuffer({ size:64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const reads = timed ? [0,1,2].map(() => ({ busy:false, buffer: device.createBuffer({ size:64, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) })) : [];
  // One span may cover several passes: the first opens it and the last closes it.
  const stamp = (part, open = true, close = true) => {
    if (!timed || !(open || close)) return undefined;
    const at = 2*parts.indexOf(part), t = { querySet:queries };
    if (open) t.beginningOfPassWriteIndex = at; if (close) t.endOfPassWriteIndex = at+1;
    return t;
  };
  function measure(encoder, stepped) {
    const slot = reads.find(r => !r.busy); if (!slot) return () => {};
    encoder.resolveQuerySet(queries, 0, 8, resolved, 0); encoder.copyBufferToBuffer(resolved, 0, slot.buffer, 0, 64); slot.busy = true;
    return () => slot.buffer.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigUint64Array(slot.buffer.getMappedRange());
      parts.forEach((p, i) => { if (p === "step" && !stepped) return; const v = Number(t[2*i+1]-t[2*i])/1e6; if (v >= 0 && v < 1000) (raw[p] = raw[p].slice(-39)).push(v), ms[p] = ms[p] ? ms[p]*.9+v*.1 : v; });
      slot.buffer.unmap(); slot.busy = false;
    }, () => {});
  }

  // What the last frame asked of the gas, and how many pictures the card still holds.
  const work = {}; let queued = 0;
  let restart = true;
  const pace = createPace({ least:film ? .28 : .26, most:q.scale, first:sharpness ? q.scale : Math.min(q.scale, .34) });
  const near = film ? 0 : 9; let asked = 0;
  // Brings the gas to this instant. Returns false while it still catches up.
  function bring(tau, budget) {
    if (tau < release) { if (gas.steps || gas.tau !== tau) { if (gas.steps) restart = true; gas.ignite(tau); } return [true, 0]; }
    if (gas.steps && gas.tau-stepAfter(gas.tau) > tau+1e-4) { gas.ignite(release); restart = true; }
    // A picture that stops to wait costs more than a frame with two or three steps.
    // Only a jump, which is many steps away, is spread over frames.
    const first = gas.steps === 0, due = Math.max(first ? 3 : 0, gas.due(tau));
    let n = due <= near ? due : Math.min(due, budget);
    // Work on the next step early. Its last part waits until the clock needs it,
    // because a state shown far ahead of time smears the light.
    if (!due) n = Math.min(2-gas.between, gas.due(2*tau-asked) ? 2 : 1);
    asked = tau;
    for (let i = 0; i < n; i++) gas.part(stamp("step", i === 0, i === n-1));
    return [n >= due, n];
  }
  const crownOf = tau => { const r = Math.max(120, fireballRadius(tau)), wide = Math.max(r, Math.min(2100, 1000+22*tau)), top = Math.max(r, cloudTop(tau)); return [Math.max(5, top-wide*.7), tau < 2 ? r : wide]; };

  const api = {
    device, gas, view, ms, raw, errors, timed, work,
    cut() { restart = true; pace.rest(); }, get scale() { return pace.value; },
    // Spend at most one part of a gas step per valley frame before a cut.
    prepare(tau) {
      if (gas.tau > tau + 1e-4) gas.ignite(release);
      if (gas.due(tau) > 0) gas.part();
    },
    // Draws one frame. The picture waits on the last frame during a long jump.
    frame({ tau, pose, grey = false, dt = 1/60, budget = 3, bias = 1, fine, gap, steps = q.steps }) {
      if (gap) pace.frame(gap, timed ? ms.step+ms.light+ms.march+ms.lens : 0);
      if (view.resize(canvas.width, canvas.height, pace.value)) restart = true;
      const [ready, n] = bring(tau, budget);
      // While the gas catches up, a film draws nothing. The page shows the cloud
      // as it grows, but none of that may stay in the history of the lens.
      // A gas that trails by a step or two is shown as it is, without a new start.
      const behind = !ready && (film || Math.abs(tau-gas.tau) > 1.2);
      if (behind) { restart = true; if (film) return { ready, steps:n }; }
      const encoder = view.draw(context.getCurrentTexture(), { tau: ready ? tau : gas.tau, pose, grey, restart: restart, bias, dt, fine, steps, thrifty: !film, crown: crownOf(ready ? tau : gas.tau) }, stamp);
      const after = timed ? measure(encoder, n > 0) : () => {};
      device.queue.submit([encoder.finish()]); after();
      queued++; device.queue.onSubmittedWorkDone().then(() => { queued--; }, () => {});
      Object.assign(work, { target:tau, gas:gas.tau, between:gas.between, parts:n, ready, dt, queued });
      if (!behind) restart = false;
      return { ready, steps:n };
    },
  };
  return api;
}
export { filmPose };
