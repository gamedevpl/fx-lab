// Evolution of Force Lightning — WebGL2 renderer.
// CPU builds the bolt polylines (deterministic, seeded by simulation time), the GPU draws each
// segment as one instanced screen-space quad and lights the raymarched hall from five bolt points.

import {
  clamp, cameraBasisFromOrbit, FULL_VS, linkPrograms, makeTex2D, hdrFormat, mulberry32,
} from "../../src/gl-utils.js";
import {
  SCENE_FS, BOLT_VS, BOLT_FS, ACCUM_FS, BLUR_FS, FINAL_FS, NL, HAND_L, HAND_R, STATUE,
} from "./shaders.js?v=2";

const MAX_SEGS = 2048;
const SEG_FLOATS = 10; // ax ay az bx by bz width intensity kind pad
const KIND_BOLT = 0, KIND_SPRITE = 1, KIND_SPARK = 2;
const MAX_SPARKS = 110;

// ── deterministic noise helpers ─────────────────────────────────────────────
function ihash(i, j, seed) {
  let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1274126177)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967295;
}
function vnoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = ihash(xi, yi, seed), b = ihash(xi + 1, yi, seed);
  const c = ihash(xi, yi + 1, seed), d = ihash(xi + 1, yi + 1, seed);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2 - 1;
}
function perpBasis(ax, ay, az, bx, by, bz) {
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l; dy /= l; dz /= l;
  // u = dir × up (falls back to X when the bolt is vertical)
  let ux = -dz, uy = 0, uz = dx;
  let ul = Math.hypot(ux, uz);
  if (ul < 1e-3) { ux = 1; uz = 0; ul = 1; }
  ux /= ul; uz /= ul;
  const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
  return { ux, uy, uz, vx, vy, vz, len: l };
}
// Point on the front of the sentinel (theta around Y, h in statue units above the dais top).
// Points that fall on the round shield are pushed out onto its dished face.
function statuePoint(theta, h, lift, out) {
  const k = STATUE.k;
  const ux = Math.sin(theta) * STATUE.r, uy = h;
  let uz = Math.cos(theta) * STATUE.r;
  const sx = ux + 0.50, sy = uy - 1.02, r2 = sx * sx + sy * sy;
  if (r2 < 0.36 * 0.36) uz = Math.max(uz, 0.33 - 0.10 * r2);
  const l = 1 + lift / (STATUE.r * k);
  out[0] = STATUE.x + ux * k * l;
  out[1] = STATUE.y0 + uy * k;
  out[2] = STATUE.z + uz * k * l;
  return out;
}

export function createLightningEffect(gl) {
  const fmt = hdrFormat(gl);
  const [progScene, progBolt, progAccum, progBlur, progFinal] = linkPrograms(gl, [
    [FULL_VS, SCENE_FS],
    [BOLT_VS, BOLT_FS],
    [FULL_VS, ACCUM_FS],
    [FULL_VS, BLUR_FS],
    [FULL_VS, FINAL_FS],
  ]);
  const locCache = new Map();
  function U(prog, name) {
    let m = locCache.get(prog);
    if (!m) { m = new Map(); locCache.set(prog, m); }
    if (!m.has(name)) m.set(name, gl.getUniformLocation(prog, name));
    return m.get(name);
  }

  const vaoFull = gl.createVertexArray();

  // Instanced segment buffer (one draw per split side).
  const segData = new Float32Array(MAX_SEGS * SEG_FLOATS);
  const vaoBolt = gl.createVertexArray();
  const vboBolt = gl.createBuffer();
  gl.bindVertexArray(vaoBolt);
  gl.bindBuffer(gl.ARRAY_BUFFER, vboBolt);
  gl.bufferData(gl.ARRAY_BUFFER, segData.byteLength, gl.DYNAMIC_DRAW);
  const stride = SEG_FLOATS * 4;
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0); gl.vertexAttribDivisor(0, 1);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24); gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  let bufW = 0, bufH = 0, bw = 0, bh = 0;
  let texScene = null, fboScene = null;
  let texBolt = null, fboBolt = null;
  let texAccum = [null, null], fboAccum = [null, null], accumIdx = 0;
  let texBlurA = null, texBlurB = null, fboBlurA = null, fboBlurB = null;

  function makeFbo(tex) {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return f;
  }
  function allocTargets(w, h) {
    if (w === bufW && h === bufH) return;
    for (const t of [texScene, texBolt, texAccum[0], texAccum[1], texBlurA, texBlurB]) if (t) gl.deleteTexture(t);
    for (const f of [fboScene, fboBolt, fboAccum[0], fboAccum[1], fboBlurA, fboBlurB]) if (f) gl.deleteFramebuffer(f);
    bufW = w; bufH = h;
    bw = Math.max(64, w >> 2);
    bh = Math.max(64, h >> 2);
    const mk = (tw, th) => makeTex2D(gl, tw, th, fmt.internalFmt, fmt.fmt, fmt.type, gl.LINEAR);
    texScene = mk(w, h); fboScene = makeFbo(texScene);
    texBolt = mk(w, h); fboBolt = makeFbo(texBolt);
    for (let i = 0; i < 2; i++) {
      texAccum[i] = mk(w, h); fboAccum[i] = makeFbo(texAccum[i]);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    texBlurA = mk(bw, bh); fboBlurA = makeFbo(texBlurA);
    texBlurB = mk(bw, bh); fboBlurB = makeFbo(texBlurB);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ── simulation state ──────────────────────────────────────────────────────
  let simTime = 0;
  let surgeT = -1;       // seconds since the last manual/auto surge, -1 = idle
  let nextAutoSurge = 2.2;
  let held = false;      // Unleash button or pointer held down: the surge stays at its peak
  let heldSfxT = 0;
  // Casting: the figure stands with its arms down until asked. Holding the pointer on the sentinel
  // (or the Unleash button) raises the arms and throws the bolts at the aimed spot.
  const autoCast = typeof location !== "undefined" && /[?&](director|capture)\b/.test(location.search);
  let cast = autoCast ? 1 : 0;   // arm pose, 0..1
  let castT = 0;                 // seconds of casting left after a tap or a step change
  let pointerCast = false;       // pointer is down on the sentinel
  let splitOn = false;
  let aim = null;                // { th, h } on the statue, or null for the roaming default
  let camBasis = null, camTan = 0.4, camAspect = 0.5625;
  function pickStatue(ndcX, ndcY) {
    if (!camBasis) return null;
    const b = camBasis;
    const dx = b.fwd[0] + b.right[0] * ndcX * camTan * camAspect + b.up[0] * ndcY * camTan;
    const dy = b.fwd[1] + b.right[1] * ndcX * camTan * camAspect + b.up[1] * ndcY * camTan;
    const dz = b.fwd[2] + b.right[2] * ndcX * camTan * camAspect + b.up[2] * ndcY * camTan;
    // vertical cylinder around the sentinel (wide enough for shield and spear)
    const ox = b.pos[0] - STATUE.x, oz = b.pos[2] - STATUE.z, R = 1.15;
    const A = dx * dx + dz * dz, B = ox * dx + oz * dz, C = ox * ox + oz * oz - R * R;
    const disc = B * B - A * C;
    if (disc < 0 || A < 1e-6) return null;
    const t = (-B - Math.sqrt(disc)) / A;
    if (t <= 0) return null;
    const y = b.pos[1] + dy * t;
    if (y < STATUE.y0 - 0.1 || y > STATUE.y0 + 2.35 * STATUE.k) return null;
    const hx = ox + dx * t, hz = oz + dz * t;
    return { th: clamp(Math.atan2(hx, hz), -1.25, 1.25), h: clamp((y - STATUE.y0) / STATUE.k, 0.12, 2.0) };
  }
  const casting = () => cast > 0.9;

  // --- mini game: overheat the sentinel. Holding the discharge drains Force and heats the armour;
  // letting go recharges Force while the armour cools. Fill the heat bar to overload it.
  const game = { force: 1, heat: 0, drained: 0, overloads: 0, runT: 0, running: false, last: 0, best: 0, burst: 0 };
  try { game.best = Number(localStorage.getItem("fxlab.lightning.best")) || 0; } catch { /* private mode */ }
  let hud = null;
  function fmtT(t) { return t.toFixed(1) + " s"; }
  function ensureHud() {
    if (hud || typeof document === "undefined") return;
    const q = new URLSearchParams(location.search);
    if (q.get("hud") === "0" || q.has("director") || q.has("capture")) return;
    const el = document.createElement("div");
    el.id = "lightningGame";
    el.style.cssText = "position:fixed;left:50%;top:64px;transform:translateX(-50%);z-index:5;pointer-events:none;" +
      "width:min(78vw,340px);font:700 11px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;color:#e8eefc;" +
      "text-shadow:0 1px 3px #000c;display:grid;gap:5px";
    const row = (label, color) => {
      const r = document.createElement("div");
      r.style.cssText = "display:grid;grid-template-columns:58px 1fr;align-items:center;gap:8px";
      const l = document.createElement("span"); l.textContent = label;
      const track = document.createElement("div");
      track.style.cssText = "height:9px;background:#0b1020cc;border:1px solid #ffffff33;border-radius:5px;overflow:hidden";
      const fill = document.createElement("div");
      fill.style.cssText = "height:100%;width:0%;background:" + color;
      track.appendChild(fill); r.appendChild(l); r.appendChild(track); el.appendChild(r);
      return { label: l, fill };
    };
    const pl = document.documentElement.lang === "pl";
    const force = row(pl ? "MOC" : "FORCE", "#6f9bff");
    const heatRow = row(pl ? "ŻAR" : "HEAT", "#ff8a3c");
    const status = document.createElement("div");
    status.style.cssText = "text-align:center;min-height:14px";
    el.appendChild(status);
    document.body.appendChild(el);
    hud = { el, force, heatRow, status, pl };
    // the lab has no "leave" hook: hide the bars as soon as another effect takes over
    hud.timer = setInterval(() => {
      const cur = window.FXLAB && window.FXLAB.current && window.FXLAB.current();
      const mine = cur && cur.effect && cur.effect.id === "lightning";
      el.style.display = mine && !document.body.classList.contains("no-hud") ? "grid" : "none";
    }, 400);
  }
  function drawHud() {
    if (!hud) return;
    const pl = document.documentElement.lang === "pl";
    hud.force.label.textContent = pl ? "MOC" : "FORCE";
    hud.heatRow.label.textContent = pl ? "ŻAR" : "HEAT";
    hud.force.fill.style.width = (game.force * 100).toFixed(1) + "%";
    hud.force.fill.style.background = game.drained > 0 ? "#7a86a8" : "#6f9bff";
    hud.heatRow.fill.style.width = (game.heat * 100).toFixed(1) + "%";
    hud.heatRow.fill.style.background = game.heat > 0.8 ? "#fff1c9" : "#ff8a3c";
    let msg;
    if (game.burst > 0) msg = (pl ? "PRZECIĄŻENIE! " : "OVERLOAD! ") + fmtT(game.last);
    else if (game.drained > 0) msg = pl ? "WYCZERPANIE…" : "EXHAUSTED…";
    else if (game.running) msg = fmtT(game.runT);
    else msg = pl ? "PRZYTRZYMAJ NA STRAŻNIKU, BY GO PRZEGRZAĆ" : "HOLD ON THE SENTINEL TO OVERHEAT IT";
    if (game.overloads > 0 || game.best > 0) {
      msg += "  ·  ×" + game.overloads + (game.best > 0 ? (pl ? "  ·  REKORD " : "  ·  BEST ") + fmtT(game.best) : "");
    }
    hud.status.textContent = msg;
  }
  function stepGame(dt) {
    const firing = (held || pointerCast) && casting() && game.drained <= 0;
    if (game.burst > 0) game.burst = Math.max(0, game.burst - dt);
    if (game.drained > 0) game.drained = Math.max(0, game.drained - dt);
    if (firing) {
      game.running = true;
      game.force = Math.max(0, game.force - dt / 3.0);
      game.heat = Math.min(1, game.heat + dt * 0.30);
      if (game.force <= 0) game.drained = 1.5;
    } else {
      if (game.drained <= 0) game.force = Math.min(1, game.force + dt / 2.0);
      game.heat = Math.max(0, game.heat - dt * 0.12);
      if (game.heat <= 0 && game.running) { game.running = false; game.runT = 0; }
    }
    if (game.running) game.runT += dt;
    if (game.heat >= 1) {
      game.overloads++;
      game.last = game.runT;
      if (!(game.best > 0) || game.last < game.best) {
        game.best = game.last;
        try { localStorage.setItem("fxlab.lightning.best", String(game.best)); } catch { /* ignore */ }
      }
      game.heat = 0; game.running = false; game.runT = 0; game.burst = 1.6; game.force = 1;
      // shower of sparks off the armour
      for (let k = 0; k < 70 && sparks.length < MAX_SPARKS; k++) {
        const rng = mulberry32(sparkSeed++ * 7919);
        const th = (rng() - 0.5) * 2.6;
        const pt = statuePoint(th, 0.4 + rng() * 1.1, 0.02, [0, 0, 0]);
        const sp = 3.0 + rng() * 5.0, el = rng() * 1.3 - 0.1, az = th + (rng() - 0.5) * 1.6;
        sparks.push({ x: pt[0], y: pt[1], z: pt[2], vx: Math.sin(az) * Math.cos(el) * sp, vy: Math.sin(el) * sp + 1.2, vz: Math.cos(az) * Math.cos(el) * sp, life: 0, max: 0.5 + rng() * 0.8 });
      }
      fireSurge(true);
    }
    return firing;
  }
  let lastDt = 1 / 60;
  const sparks = [];     // { x,y,z, vx,vy,vz, life, max }
  let sparkAcc = 0;
  let sparkSeed = 1;
  const heat = [0, 0];

  // Per-side frame output.
  const sides = [
    { stage: -1, count: 0, lights: new Float32Array(NL * 4), flash: 0 },
    { stage: -1, count: 0, lights: new Float32Array(NL * 4), flash: 0 },
  ];
  let segCount = 0;
  const tmpA = [0, 0, 0], tmpB = [0, 0, 0], tmpC = [0, 0, 0];

  function pushSeg(ax, ay, az, bx, by, bz, width, inten, kind) {
    if (segCount >= MAX_SEGS) return;
    const o = segCount * SEG_FLOATS;
    segData[o] = ax; segData[o + 1] = ay; segData[o + 2] = az;
    segData[o + 3] = bx; segData[o + 4] = by; segData[o + 5] = bz;
    segData[o + 6] = width; segData[o + 7] = inten; segData[o + 8] = kind; segData[o + 9] = 0;
    segCount++;
  }

  // Classic recursive midpoint displacement: a brand new random shape for every seed.
  const mdBuf = new Float32Array(65 * 3);
  function midpointBolt(a, b, seed, levels, amp, decay, width, inten, kind) {
    const n = 1 << levels;
    const rng = mulberry32(seed);
    const bs = perpBasis(a[0], a[1], a[2], b[0], b[1], b[2]);
    mdBuf[0] = a[0]; mdBuf[1] = a[1]; mdBuf[2] = a[2];
    mdBuf[n * 3] = b[0]; mdBuf[n * 3 + 1] = b[1]; mdBuf[n * 3 + 2] = b[2];
    let step = n, am = amp * bs.len;
    while (step > 1) {
      const half = step >> 1;
      for (let i = half; i < n; i += step) {
        const l = (i - half) * 3, r = (i + half) * 3, m = i * 3;
        const ou = (rng() * 2 - 1) * am, ov = (rng() * 2 - 1) * am;
        mdBuf[m] = (mdBuf[l] + mdBuf[r]) * 0.5 + bs.ux * ou + bs.vx * ov;
        mdBuf[m + 1] = (mdBuf[l + 1] + mdBuf[r + 1]) * 0.5 + bs.uy * ou + bs.vy * ov;
        mdBuf[m + 2] = (mdBuf[l + 2] + mdBuf[r + 2]) * 0.5 + bs.uz * ou + bs.vz * ov;
      }
      am *= decay;
      step = half;
    }
    for (let i = 0; i < n; i++) {
      const p = i * 3;
      pushSeg(mdBuf[p], mdBuf[p + 1], mdBuf[p + 2], mdBuf[p + 3], mdBuf[p + 4], mdBuf[p + 5], width, inten, kind);
    }
    return n;
  }
  function mdPoint(i, out) { out[0] = mdBuf[i * 3]; out[1] = mdBuf[i * 3 + 1]; out[2] = mdBuf[i * 3 + 2]; return out; }

  // Continuous bolt: low octaves glide, high octaves snap to new values several times a second.
  const OCT = [
    { f: 1.7, a: 0.115, s: 1.1, jump: 0 },
    { f: 4.3, a: 0.062, s: 2.6, jump: 0 },
    { f: 9.5, a: 0.036, s: 3.0, jump: 13 },
    { f: 21.0, a: 0.020, s: 4.0, jump: 22 },
  ];
  const flowBuf = new Float32Array(65 * 3);
  function flowBolt(a, b, t, seed, n, amp, width, inten, kind) {
    const bs = perpBasis(a[0], a[1], a[2], b[0], b[1], b[2]);
    for (let i = 0; i <= n; i++) {
      const s = i / n;
      const env = Math.pow(Math.sin(Math.PI * s), 0.75) * amp * bs.len;
      let ou = 0, ov = 0;
      for (let k = 0; k < OCT.length; k++) {
        const o = OCT[k];
        const tt = o.jump ? Math.floor(t * o.jump + seed * 0.37) * 3.71 : t * o.s;
        ou += o.a * vnoise(s * o.f * bs.len * 0.35 + seed * 1.3, tt, seed * 7 + k * 2);
        ov += o.a * vnoise(s * o.f * bs.len * 0.35 - seed * 2.1, tt + 19.7, seed * 7 + k * 2 + 1);
      }
      flowBuf[i * 3] = a[0] + (b[0] - a[0]) * s + (bs.ux * ou + bs.vx * ov) * env * 3.2;
      flowBuf[i * 3 + 1] = a[1] + (b[1] - a[1]) * s + (bs.uy * ou + bs.vy * ov) * env * 3.2;
      flowBuf[i * 3 + 2] = a[2] + (b[2] - a[2]) * s + (bs.uz * ou + bs.vz * ov) * env * 3.2;
    }
    for (let i = 0; i < n; i++) {
      const p = i * 3;
      pushSeg(flowBuf[p], flowBuf[p + 1], flowBuf[p + 2], flowBuf[p + 3], flowBuf[p + 4], flowBuf[p + 5], width, inten, kind);
    }
  }
  function flowPoint(i, out) { out[0] = flowBuf[i * 3]; out[1] = flowBuf[i * 3 + 1]; out[2] = flowBuf[i * 3 + 2]; return out; }

  function surgeLevel() {
    if (surgeT < 0) return 0;
    return Math.exp(-surgeT * 2.4) * (surgeT < 0.06 ? surgeT / 0.06 : 1);
  }

  function setLight(side, i, p, w) {
    const L = side.lights;
    L[i * 4] = p[0]; L[i * 4 + 1] = p[1]; L[i * 4 + 2] = p[2]; L[i * 4 + 3] = w;
  }

  // Builds every segment for one era into segData[start..] and fills that side's light points.
  function buildSide(side, stage) {
    const start = segCount;
    const t = simTime;
    const surge = surgeLevel();
    const hands = [HAND_L, HAND_R];
    const impact = tmpC;
    side.flash = 0;
    if (!casting()) {
      side.lights.fill(0);
      side.stage = stage; side.start = start; side.count = 0;
      return;
    }

    if (stage <= 1) {
      // 1997 / 2002: a completely new shape every tick, no memory between frames.
      const rate = stage === 0 ? 11 : 22;
      const tick = Math.floor(t * rate);
      const mids = [[0, 0, 0], [0, 0, 0]];
      for (let h = 0; h < 2; h++) {
        const rng = mulberry32(tick * 31 + h * 977 + stage * 13);
        if (aim) statuePoint(aim.th + (rng() - 0.5) * 0.7, aim.h + (rng() - 0.5) * 0.45, 0.0, impact);
        else statuePoint((rng() - 0.5) * 1.6, 0.45 + rng() * 0.95, 0.0, impact);
        if (stage === 0) {
          midpointBolt(hands[h], impact, tick * 131 + h * 17 + 3, 3, 0.085, 0.72, 0.02, 0.4 + rng(), KIND_BOLT);
          mdPoint(4, mids[h]);
        } else {
          midpointBolt(hands[h], impact, tick * 131 + h * 17 + 5, 5, 0.105, 0.55, 0.021, 1.0, KIND_BOLT);
          mdPoint(16, mids[h]);
          pushSeg(impact[0], impact[1], impact[2], impact[0], impact[1], impact[2], 0.30, 0.75, KIND_SPRITE);
          pushSeg(hands[h][0], hands[h][1], hands[h][2], hands[h][0], hands[h][1], hands[h][2], 0.26, 0.9, KIND_SPRITE);
        }
      }
      for (let i = 0; i < NL; i++) setLight(side, i, i < 2 ? hands[i] : (i < 4 ? mids[i - 2] : impact), 0);
      if (stage === 0) side.flash = 0.05 + 0.05 * ihash(tick, 3, 9);
      side.stage = stage; side.start = start; side.count = segCount - start;
      return;
    }

    if (stage === 2) {
      // ~2008: still re-rolled every tick, but now with forks, HDR intensity and real point lights.
      const tick = Math.floor(t * 20);
      const flick = 0.72 + 0.28 * ihash(tick, 1, 5);
      const mids = [[0, 0, 0], [0, 0, 0]];
      for (let h = 0; h < 2; h++) {
        const rng = mulberry32(tick * 53 + h * 811 + 7);
        if (aim) statuePoint(aim.th + (rng() - 0.5) * 0.7, aim.h + (rng() - 0.5) * 0.45, 0.0, impact);
        else statuePoint((rng() - 0.5) * 1.7, 0.4 + rng() * 1.0, 0.0, impact);
        midpointBolt(hands[h], impact, tick * 197 + h * 29 + 11, 5, 0.11, 0.55, 0.012, flick, KIND_BOLT);
        mdPoint(16, mids[h]);
        const forks = 3 + Math.floor(rng() * 2) + Math.round(surge * 3);
        const roots = [];
        for (let f = 0; f < forks; f++) roots.push(mdPoint(4 + Math.floor(rng() * 24), [0, 0, 0]));
        for (let f = 0; f < forks; f++) {
          const r = roots[f];
          const len = 0.5 + rng() * 1.1;
          tmpB[0] = r[0] + (rng() - 0.5) * 1.5 * len;
          tmpB[1] = r[1] + (rng() - 0.35) * 1.3 * len;
          tmpB[2] = r[2] - (0.3 + rng() * 0.7) * len;
          midpointBolt(r, tmpB, tick * 71 + f * 13 + h * 5, 3, 0.16, 0.6, 0.008, flick * 0.42, KIND_BOLT);
        }
        pushSeg(hands[h][0], hands[h][1], hands[h][2], hands[h][0], hands[h][1], hands[h][2], 0.11, 0.8 * flick, KIND_SPRITE);
      }
      pushSeg(impact[0], impact[1], impact[2], impact[0], impact[1], impact[2], 0.34, 1.6 * flick, KIND_SPRITE);
      const pw = (1.0 + surge * 1.2) * flick;
      setLight(side, 0, hands[0], 0.30 * pw); setLight(side, 1, hands[1], 0.30 * pw);
      setLight(side, 2, mids[0], 1.5 * pw); setLight(side, 3, mids[1], 1.5 * pw);
      setLight(side, 4, impact, 1.9 * pw);
      side.stage = stage; side.start = start; side.count = segCount - start;
      return;
    }

    // ~2019 / 2026: one continuous arc per hand that crawls instead of re-rolling.
    const flick = 0.80 + 0.20 * vnoise(t * 31.0, 0.5, 77);
    const amp = 0.26 * (1 + surge * 0.8);
    const mids = [[0, 0, 0], [0, 0, 0]];
    const hits = [[0, 0, 0], [0, 0, 0]];
    for (let h = 0; h < 2; h++) {
      let th = 0.95 * vnoise(t * 0.9 + h * 31.7, 1.5, 41) + (h ? 0.25 : -0.25);
      let hh = 0.95 + 0.62 * vnoise(t * 0.7, 9.1 + h * 4.0, 43);
      if (aim) { th = aim.th + 0.32 * (th - (h ? 0.25 : -0.25)) + (h ? 0.10 : -0.10); hh = aim.h + 0.30 * (hh - 0.95); }
      statuePoint(th, hh, 0.0, hits[h]);
      flowBolt(hands[h], hits[h], t, 3 + h * 5, 44, amp, 0.011, flick * (1 + surge * 0.5), KIND_BOLT);
      flowPoint(22, mids[h]);
      // short-lived forks that stay attached to the moving trunk
      const slots = 4 + Math.round(surge * 5);
      for (let f = 0; f < slots; f++) {
        const period = 0.16 + 0.05 * f;
        const k = Math.floor(t / period + f * 0.37);
        const age = (t / period + f * 0.37) - k;
        const rng = mulberry32(k * 613 + f * 97 + h * 31);
        if (rng() > 0.62 + surge * 0.3) continue;
        const root = flowPoint(5 + Math.floor(rng() * 32), tmpA);
        const len = 0.45 + rng() * 1.0;
        tmpB[0] = root[0] + (rng() - 0.5) * 1.5 * len;
        tmpB[1] = root[1] + (rng() - 0.4) * 1.3 * len;
        tmpB[2] = root[2] - (0.2 + rng() * 0.8) * len;
        const fade = Math.sin(Math.PI * Math.min(1, age * 1.15)) * flick;
        midpointBolt([root[0], root[1], root[2]], tmpB, k * 29 + f * 7 + h, 3, 0.15, 0.6, 0.0075, 0.5 * fade, KIND_BOLT);
      }
      // a thinner companion arc braided around the trunk
      flowBolt(hands[h], hits[h], t * 1.31 + 4.0, 11 + h * 3, 28, amp * 1.25, 0.006, 0.32 * flick, KIND_BOLT);
      pushSeg(hands[h][0], hands[h][1], hands[h][2], hands[h][0], hands[h][1], hands[h][2], 0.10, 0.8 * flick, KIND_SPRITE);
      pushSeg(hits[h][0], hits[h][1], hits[h][2], hits[h][0], hits[h][1], hits[h][2], 0.20, 1.2 * flick, KIND_SPRITE);
    }
    // arc jumping between the two palms
    flowBolt(hands[0], hands[1], t * 1.7, 23, 14, 0.16, 0.005, 0.40 * flick, KIND_BOLT);

    // arcs crawling over the armour and the spear, plus strays grounding into the dais
    for (let a = 0; a < 5; a++) {
      const period = 0.22 + 0.06 * a;
      const k = Math.floor(t / period + a * 0.21);
      const age = (t / period + a * 0.21) - k;
      const rng = mulberry32(k * 409 + a * 53);
      const th0 = (rng() - 0.5) * 2.4, h0 = 0.25 + rng() * 1.3;
      const th1 = th0 + (rng() - 0.5) * 1.6, h1 = clamp(h0 + (rng() - 0.5) * 1.1, 0.1, 1.7);
      const fade = Math.sin(Math.PI * age) * flick;
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i <= 7; i++) {
        const s = i / 7;
        const wob = 0.10 * vnoise(s * 5.0 + k, t * 9.0, 300 + a);
        statuePoint(th0 + (th1 - th0) * s + wob, h0 + (h1 - h0) * s + wob * 0.6, 0.035 + 0.03 * Math.sin(Math.PI * s), tmpA);
        if (i > 0) pushSeg(px, py, pz, tmpA[0], tmpA[1], tmpA[2], 0.0065, 0.55 * fade, KIND_BOLT);
        px = tmpA[0]; py = tmpA[1]; pz = tmpA[2];
      }
    }
    for (let a = 0; a < 3; a++) {
      const period = 0.27 + 0.09 * a;
      const k = Math.floor(t / period + a * 0.5);
      const age = (t / period + a * 0.5) - k;
      const rng = mulberry32(k * 911 + a * 131);
      if (rng() > 0.55 + surge * 0.4) continue;
      const ang = (rng() - 0.5) * 2.6;
      const src = hits[a & 1];
      tmpB[0] = STATUE.x + Math.sin(ang) * (1.05 + rng() * 0.4);
      tmpB[1] = STATUE.y0 + 0.005;
      tmpB[2] = STATUE.z + Math.cos(ang) * (1.0 + rng() * 0.45);
      midpointBolt([src[0], src[1], src[2]], tmpB, k * 17 + a, 4, 0.13, 0.58, 0.0075, 0.6 * Math.sin(Math.PI * age) * flick, KIND_BOLT);
    }
    // spear tip corona
    tmpA[0] = STATUE.x + 0.62 * STATUE.k; tmpA[1] = STATUE.y0 + 3.08 * STATUE.k; tmpA[2] = STATUE.z + 0.12 * STATUE.k;
    {
      const k = Math.floor(t / 0.19);
      const age = t / 0.19 - k;
      const rng = mulberry32(k * 271);
      const src = hits[k & 1];
      if (rng() < 0.7) midpointBolt([src[0], src[1], src[2]], tmpA, k * 23, 4, 0.12, 0.58, 0.007, 0.55 * Math.sin(Math.PI * age) * flick, KIND_BOLT);
    }

    // sparks (shared particle pool, drawn as short streaks)
    for (let i = 0; i < sparks.length; i++) {
      const s = sparks[i];
      const f = s.life / s.max;
      const k = 0.034;
      pushSeg(s.x, s.y, s.z, s.x - s.vx * k, s.y - s.vy * k, s.z - s.vz * k, 0.0055, 0.9 * f * f, KIND_SPARK);
    }

    impact[0] = (hits[0][0] + hits[1][0]) * 0.5;
    impact[1] = (hits[0][1] + hits[1][1]) * 0.5;
    impact[2] = (hits[0][2] + hits[1][2]) * 0.5 + 0.1;
    const pw = (1.0 + surge * 1.3) * flick * (stage >= 4 ? 1.1 : 1.0);
    setLight(side, 0, hands[0], 0.30 * pw); setLight(side, 1, hands[1], 0.30 * pw);
    setLight(side, 2, mids[0], 1.5 * pw); setLight(side, 3, mids[1], 1.5 * pw);
    setLight(side, 4, impact, 2.0 * pw);
    side.stage = stage; side.start = start; side.count = segCount - start;
  }

  function stepSparks(dt, active, surge) {
    if (active) {
      sparkAcc += dt * (30 + surge * 110);
      while (sparkAcc >= 1) {
        sparkAcc -= 1;
        if (sparks.length >= MAX_SPARKS) break;
        const rng = mulberry32(sparkSeed++ * 7919);
        const th = (rng() - 0.5) * 1.9;
        const p = statuePoint(th, 0.5 + rng() * 0.9, 0.02, [0, 0, 0]);
        const sp = 1.4 + rng() * 3.4;
        const el = rng() * 1.2 - 0.15;
        const az = th + (rng() - 0.5) * 1.3;
        sparks.push({
          x: p[0], y: p[1], z: p[2],
          vx: Math.sin(az) * Math.cos(el) * sp, vy: Math.sin(el) * sp + 0.8, vz: Math.cos(az) * Math.cos(el) * sp,
          life: 0, max: 0.35 + rng() * 0.6,
        });
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life += dt;
      if (s.life >= s.max) { sparks.splice(i, 1); continue; }
      s.vy -= 9.0 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      // bounce on dais top / floor
      const dx = s.x - STATUE.x, dz = s.z - STATUE.z;
      const ground = (dx * dx + dz * dz < 1.5 * 1.5) ? STATUE.y0 : 0.0;
      if (s.y < ground + 0.01 && s.vy < 0) { s.y = ground + 0.01; s.vy *= -0.38; s.vx *= 0.6; s.vz *= 0.6; }
    }
  }

  let curStage = 4;
  function fireSurge(manual = false) {
    surgeT = 0;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("fxlab:sfx", { detail: { type: "forceLightning", stage: curStage, manual } }));
    }
    nextAutoSurge = simTime + 2.6 + ihash(Math.floor(simTime * 10), 5, 3) * 1.8;
  }

  return {
    id: "lightning",
    maxPixels: 760000,
    defaultCamera: {
      yaw: 0.40,
      pitch: 0.06,
      dist: 6.6,
      lookY: 2.05,
      fovDeg: 44,
      minDist: 3.2,
      maxDist: 11.5,
      minPitch: -0.04,
      maxPitch: 0.95,
      autoOrbitSpeed: 0.0,
    },
    enterStep(stepIdx) {
      if (typeof stepIdx === "number") curStage = stepIdx;
      castT = 2.2; // a short demonstration, then the arms come down
      fireSurge(true);
    },
    onReset() {
      sparks.length = 0;
      game.force = 1; game.heat = 0; game.drained = 0; game.running = false; game.runT = 0; game.burst = 0;
      fireSurge(true);
    },
    triggerAction(actionId) {
      if (actionId === "surge") { castT = Math.max(castT, 1.6); fireSurge(true); }
    },
    isActionActive(actionId) {
      return actionId === "surge" && (held || (surgeT >= 0 && surgeT < 0.9));
    },
    // a press on the sentinel aims the bolts there and keeps casting until release
    onPointerDown(ndcX, ndcY) {
      const hit = pickStatue(ndcX, ndcY);
      if (!hit) return false;
      aim = hit; pointerCast = true; castT = Math.max(castT, 1.4);
      if (cast > 0.9) fireSurge(true);
      return true;
    },
    onPointerMove(ndcX, ndcY) {
      const hit = pickStatue(ndcX, ndcY);
      if (hit) aim = hit;
    },
    onPointerUp() {
      pointerCast = false;
    },
    setActionHeld(actionId, on) {
      if (actionId !== "surge") return;
      if (on && !held) { fireSurge(true); heldSfxT = 0; }
      held = !!on;
    },
    update(dt, paused, step, split) {
      if (paused) return;
      lastDt = dt;
      simTime += dt;
      if (surgeT >= 0) { surgeT += dt; if (surgeT > 2.5) surgeT = -1; }
      splitOn = !!split.enabled;
      const want = autoCast || held || pointerCast || castT > 0 || splitOn;
      if (castT > 0) castT = Math.max(0, castT - dt);
      const before = cast;
      cast = clamp(cast + (want ? dt / 0.32 : -dt / 0.55), 0, 1);
      if (before <= 0.9 && cast > 0.9) fireSurge(true);   // the bolts leap out as the arms lock
      if (!want && !pointerCast && cast < 0.05) aim = null;
      const firing = stepGame(dt);
      if (firing) {
        // keep the discharge at full strength and keep the arcs crackling while the button is down
        if (surgeT < 0 || surgeT > 0.06) surgeT = 0.06;
        nextAutoSurge = simTime + 2.6;
        heldSfxT += dt;
        if (heldSfxT > 0.42 && typeof window !== "undefined") {
          heldSfxT = 0;
          window.dispatchEvent(new CustomEvent("fxlab:sfx", { detail: { type: "forceLightning", stage: curStage, manual: false } }));
        }
      }
      if (simTime >= nextAutoSurge) { if (casting()) fireSurge(); else nextAutoSurge = simTime + 1.0; }
      const sL = split.enabled ? step.compareLeft : step.stage;
      const sR = split.enabled ? step.compareRight : step.stage;
      curStage = sR;
      const modern = (sL >= 3 || sR >= 3) && casting();
      stepSparks(dt, modern || game.burst > 0, surgeLevel());
      const target = modern ? 1 : 0;
      // the armour glow follows the game: brighter as the heat bar fills, white-hot on overload (modern eras only)
      const glow = 1.0 + 2.2 * game.heat * game.heat + 3.0 * game.burst;
      heat[0] += ((sL >= 3 ? target * glow : 0) - heat[0]) * Math.min(1, dt * 4.0);
      heat[1] += ((sR >= 3 ? target * glow : 0) - heat[1]) * Math.min(1, dt * 4.0);
      ensureHud();
      drawHud();
    },
    getTechBadge(stepIdx) {
      return [
        "8 SEGMENTS · RE-ROLLED 11 HZ",
        "MIDPOINT DISPLACEMENT · 32 QUADS",
        "FORKS · HDR BLOOM · 5 POINT LIGHTS",
        "NOISE-ADVECTED ARCS · SHADOWS",
        "SHADOWED FOG · 16 STEPS · AFTERIMAGE",
      ][stepIdx] || "";
    },
    render(w, h, step, split, cam) {
      allocTargets(w, h);
      const stageLeft = split.enabled ? step.compareLeft : step.stage;
      const stageRight = split.enabled ? step.compareRight : step.stage;
      const wipeX = split.enabled ? split.pos : 0.0;
      const same = stageLeft === stageRight;

      segCount = 0;
      buildSide(sides[0], stageLeft);
      if (same) {
        sides[1].stage = stageRight; sides[1].start = sides[0].start; sides[1].count = sides[0].count;
        sides[1].lights.set(sides[0].lights); sides[1].flash = sides[0].flash;
      } else {
        buildSide(sides[1], stageRight);
      }

      const aspect = w / Math.max(1, h);
      const portraitScale = aspect < 0.95 ? clamp(0.86 / Math.max(aspect, 0.5), 1.0, 1.55) : 1.0;
      // the default framing is tuned for 9:16; wide canvases look lower so the figure's feet stay in frame
      const wideDrop = 0.7 * clamp((aspect - 0.95) / 0.5, 0.0, 1.0);
      const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist * portraitScale, cam.lookY - wideDrop);
      const tanHalfFov = Math.tan(((cam.fovDeg * Math.PI) / 180) * 0.5);
      camBasis = basis; camTan = tanHalfFov; camAspect = aspect;
      const pixelBlock = Math.max(2, Math.round(h / 200));

      const setCam = (prog) => {
        gl.uniform3fv(U(prog, "uCamPos"), basis.pos);
        gl.uniform3fv(U(prog, "uCamRight"), basis.right);
        gl.uniform3fv(U(prog, "uCamUp"), basis.up);
        gl.uniform3fv(U(prog, "uCamFwd"), basis.fwd);
        gl.uniform1f(U(prog, "uTanHalfFov"), tanHalfFov);
        gl.uniform1f(U(prog, "uAspect"), aspect);
        gl.uniform1f(U(prog, "uTime"), simTime);
        gl.uniform1f(U(prog, "uCast"), cast);
      };

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.SCISSOR_TEST);

      // Pass 1: raymarched hall, lit per split side
      gl.bindVertexArray(vaoFull);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
      gl.viewport(0, 0, bufW, bufH);
      gl.useProgram(progScene);
      setCam(progScene);
      gl.uniform1i(U(progScene, "uStageLeft"), stageLeft);
      gl.uniform1i(U(progScene, "uStageRight"), stageRight);
      gl.uniform1f(U(progScene, "uWipeX"), wipeX);
      gl.uniform4fv(U(progScene, "uLightsL[0]"), sides[0].lights);
      gl.uniform4fv(U(progScene, "uLightsR[0]"), sides[1].lights);
      gl.uniform2f(U(progScene, "uHeat"), heat[0], heat[1]);
      gl.uniform1f(U(progScene, "uFogGain"), 1.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass 2: bolt quads, MAX-blended so overlapping joints never double up
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboBolt);
      gl.viewport(0, 0, bufW, bufH);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(progBolt);
      setCam(progBolt);
      gl.uniform2f(U(progBolt, "uRes"), bufW, bufH);
      gl.uniform1f(U(progBolt, "uPixelBlock"), pixelBlock);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texScene);
      gl.uniform1i(U(progBolt, "uTexScene"), 0);
      gl.bindVertexArray(vaoBolt);
      gl.bindBuffer(gl.ARRAY_BUFFER, vboBolt);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, segData, 0, segCount * SEG_FLOATS);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
      const drawSide = (side) => {
        if (!side.count) return;
        gl.uniform1i(U(progBolt, "uStyle"), side.stage);
        const off = side.start * stride;
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, off);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, off + 12);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, off + 24);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, side.count);
      };
      if (same || !split.enabled) {
        drawSide(sides[0]);
      } else {
        const sx = Math.round(wipeX * bufW);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, 0, sx, bufH);
        drawSide(sides[0]);
        gl.scissor(sx, 0, bufW - sx, bufH);
        drawSide(sides[1]);
        gl.disable(gl.SCISSOR_TEST);
      }
      gl.disable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindVertexArray(vaoFull);

      // Pass 3: afterimage persistence (only read by the 2026 step)
      const needAccum = stageLeft >= 4 || stageRight >= 4;
      const prev = accumIdx, next = 1 - accumIdx;
      if (needAccum) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboAccum[next]);
        gl.viewport(0, 0, bufW, bufH);
        gl.useProgram(progAccum);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texBolt);
        gl.uniform1i(U(progAccum, "uTexBolt"), 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texAccum[prev]);
        gl.uniform1i(U(progAccum, "uTexPrev"), 1);
        gl.uniform1f(U(progAccum, "uDecay"), Math.pow(1e-7, clamp(lastDt, 1 / 240, 1 / 15)));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        accumIdx = next;
      }
      const texBoltOut = needAccum ? texAccum[accumIdx] : texBolt;

      // Pass 4: separable Gaussian bloom at quarter resolution
      if (stageLeft >= 2 || stageRight >= 2) {
        gl.useProgram(progBlur);
        gl.viewport(0, 0, bw, bh);
        gl.uniform1i(U(progBlur, "uTex"), 0);
        gl.activeTexture(gl.TEXTURE0);
        const pass = (fbo, tex, dx, dy) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform2f(U(progBlur, "uDir"), dx, dy);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        pass(fboBlurA, texBoltOut, 1.0 / bw, 0.0);
        pass(fboBlurB, texBlurA, 0.0, 1.0 / bh);
        pass(fboBlurA, texBlurB, 2.2 / bw, 0.0);
        pass(fboBlurB, texBlurA, 0.0, 2.2 / bh);
      }

      // Pass 5: composite, era look and tone mapping
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, bufW, bufH);
      gl.useProgram(progFinal);
      const binds = [["uTexScene", texScene], ["uTexBolt", texBolt], ["uTexAccum", texBoltOut], ["uTexBloom", texBlurB]];
      for (let i = 0; i < binds.length; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, binds[i][1]);
        gl.uniform1i(U(progFinal, binds[i][0]), i);
      }
      gl.uniform1i(U(progFinal, "uStageLeft"), stageLeft);
      gl.uniform1i(U(progFinal, "uStageRight"), stageRight);
      gl.uniform1f(U(progFinal, "uWipeX"), wipeX);
      gl.uniform2f(U(progFinal, "uRes"), bufW, bufH);
      gl.uniform1f(U(progFinal, "uPixelBlock"), pixelBlock);
      gl.uniform2f(U(progFinal, "uFlash"), sides[0].flash, sides[1].flash);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(null);
    },
  };
}
