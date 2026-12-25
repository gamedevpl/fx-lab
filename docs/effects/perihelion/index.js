// Perihelion in FX Lab, forked from Second Sun. WebGL2 draws the valley and
// WebGPU solves and draws the cloud. Only one of them works at a time.
import { createControls } from "./controls.js";
import { loadAllAssets } from "./scene/assets.js";
import { CameraController, cameraModes } from "./scene/camera.js";
import { clamp } from "./scene/terrain.js";
import { advance, blinded, carrierAtFlash, limit, place, rates, refit as refitView, sample, updateCamera, views } from "./src/sandbox.js";
import { carrierPosition } from "./src/carrier.js";
import { createPace, valleyPixels } from "./src/pace.js";
import { createPlayback } from "./src/playback.js";
import { PerihelionRenderer } from "./src/renderer.js";
import { Sound, loadTakes } from "./src/sound.js";

const moves = new Set(["KeyW","KeyA","KeyS","KeyD","KeyQ","KeyE","ShiftLeft","ShiftRight"]);
const levels = ["low","medium","high"];
const most = 1920*1080;

export async function createPerihelionEffect(gl, options) {
  const { audio, params, setPaused, isPaused, syncUrl, onProgress, refit, followStep } = options;
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("Perihelion requires WebGL2 with EXT_color_buffer_float");
  gl.getExtension("OES_texture_float_linear");
  const level = levels.includes(params?.get("q")) ? params.get("q") : "medium";
  const renderer = new PerihelionRenderer(gl, await loadAllAssets(gl, onProgress, true, carrierAtFlash), level);
  const camera = new CameraController(null);

  // The cloud. Without WebGPU the older WebGL2 cloud takes over.
  const canvas = document.createElement("canvas");
  canvas.className = "peri-view"; canvas.hidden = true;
  let cloud = null;
  if (params?.get("renderer") !== "webgl2") {
    try {
      const { start } = await import("./live/index.js");
      cloud = await start(canvas, { quality: level, onLost: () => { cloud = null; } });
    } catch (error) { console.warn("Perihelion · WebGL2 cloud", error.message); }
  }

  let e = 0, speed = 0, grey = false, scrubbing = false, visible = false, activating = true, ready = true;
  let view = views[0], previousPause = false, lastFrame = 0, gap = 0, frameMs = 16.7, cameraDt = 0, wheelTimer;
  let sound = null, clips = null, loading = false, firstFrame = false, rate = 1;
  const playback = createPlayback();
  const pointers = new Map();
  // The valley gives up pixels before it gives up frames.
  const pace = createPace({ least:.6 });

  const orbiting = () => camera.mode === "orbit";
  const aspect = () => gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight);
  function invalidate() {
    playback.jump();
    camera.hasPrev = false;
    renderer.volumetrics.lastTime = -999;
    cloud?.cut();
    pace.rest();
    ready = !(view.orbit && cloud);
  }
  function seek(t) { e = clamp(t, 0, limit); firstFrame = e === 0; invalidate(); }
  function select(index) {
    clearInput();
    view = views[index] || views[0];
    place(camera, view, aspect());
    updateCamera(camera, e, 0, aspect());
    invalidate();
  }
  function trigger() { seek(0); setPaused(false); syncUrl(); }
  function setCamera(mode) {
    if (!cameraModes.includes(mode) || mode === camera.mode) return;
    // Both modes start at the same pose, so the picture carries on without a cut.
    if (mode === "free") camera.enterFreeFromCurrent();
    else camera.enterOrbitFromCurrent();
    syncUrl();
  }
  const ui = createControls({
    camera, renderer, setCamera, syncUrl,
    seek(t) { seek(t); setPaused(true); },
    center() { select(views.indexOf(view)); syncUrl(); },
    setSpeed(v) { speed = v; syncUrl(); },
    setScrubbing(v) { scrubbing = v; },
    setGrey(v) { grey = v; cloud?.cut(); syncUrl(); },
    // Another grid needs another set of buffers. A reload keeps only one in memory.
    setQuality(v) { syncUrl(); const url = new URL(location.href); url.searchParams.set("q", v); location.assign(url); },
  });

  function clearInput() { clearTimeout(wheelTimer); pointers.clear(); camera.stop(); scrubbing = false; }

  // FX Lab owns the audio context, volume preference, pause state and lesson bus.
  async function wakeSound() {
    const state = audio.getState();
    if (!visible || !state.unlocked || !state.soundEnabled || loading || sound) return;
    loading = true;
    const ctx = audio.getContext();
    try { clips ||= await loadTakes(ctx); } finally { loading = false; }
    if (visible) sound = new Sound(ctx, audio.getLessonBus(), clips);
  }
  function playSound(pose) {
    wakeSound();
    if (!sound) return;
    const state = audio.getState();
    const on = visible && state.soundEnabled && !state.paused && !isPaused() && !scrubbing;
    playback.frame(sound, { audible: on, ready, dt: Math.min(gap, 250)/1000 }, pose,
      { position: camera.pos, yaw: camera.yaw, pitch: camera.pitch }, carrierPosition(pose));
  }

  function fitCloud() {
    const ratio = Math.min(devicePixelRatio || 1, 1.5), w = innerWidth*ratio, h = innerHeight*ratio, k = Math.min(1, Math.sqrt(most/(w*h)));
    const size = [Math.max(16, Math.round(w*k)), Math.max(16, Math.round(h*k))];
    if (canvas.width !== size[0] || canvas.height !== size[1]) [canvas.width, canvas.height] = size;
  }

  return {
    id: "perihelion",
    defaultCamera: { autoOrbitSpeed:0, dist:1, minDist:.1, maxDist:10 },
    supportsSecondaryButtons: true, supportsMultiTouch: true, disableDblClickReset: true,
    get maxPixels() {
      return valleyPixels(innerWidth,innerHeight,devicePixelRatio,pace.value,most);
    },
    get backend() { return cloud ? "webgpu" : "webgl2"; },
    getTechBadge() { return cloud ? "WebGPU + WebGL2" : "WebGL2"; },
    setLanguage: ui.setLanguage,
    setVisible(on) {
      visible = on; lastFrame = 0; activating = on;
      if (on) document.getElementById("c").after(canvas); else canvas.remove();
      ui.setVisible(on);
      clearInput();
      window[on ? "addEventListener" : "removeEventListener"]("blur", clearInput);
      if (on) { previousPause = isPaused(); return; }
      setPaused(previousPause);
      sound?.dispose(); sound = null; playback.jump();
      document.body.classList.remove("no-hud");
      gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0); gl.depthMask(true); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    },
    onPause(paused) {
      if (visible && !paused && e >= limit) seek(0);
      if (visible && !activating) syncUrl();
    },
    onReset() {
      if (activating) return;
      select(views.indexOf(view)); seek(0); setPaused(true); syncUrl();
    },
    enterStep(index) {
      select(index);
      if (activating) { seek(0); setPaused(true); activating = false; }
    },
    triggerAction(id) { if (id === "trigger") trigger(); },
    applyUrlParams(q) {
      const t = parseFloat(q.get("t")); if (Number.isFinite(t)) seek(t);
      const rate = Number(q.get("speed")); if (rates.includes(rate)) speed = rate;
      grey = q.get("grey") === "1";
      if (q.get("cam") === "orbit") {
        const orbit = (q.get("orbit") || "").split(",").map(Number);
        if (view.orbit) {
          if (orbit.length === 3 && orbit.every(Number.isFinite)) camera.setOrbit(...orbit);
          camera.setMode("orbit");
        } else if (orbit.length === 6 && orbit.every(Number.isFinite)) {
          camera.setValleyOrbit(orbit[0], orbit[1], orbit[2], orbit.slice(3, 6));
          camera.setMode("orbit");
        } else {
          camera.enterOrbitFromCurrent();
        }
      } else if (q.get("cam") === "free") {
        const pose = (q.get("pose") || "").split(",").map(Number);
        if (pose.length === 6 && pose.every(Number.isFinite)) camera.setFreePose(pose.slice(0, 3), pose[3], clamp(pose[4], -1.32, 1.38), clamp(pose[5], 20, 108));
        else camera.enterFreeFromCurrent();
      }
      if (q.get("perf") === "1") ui.toggleInfo();
      if (q.has("paused")) setPaused(q.get("paused") === "1");
    },
    getUrlParams() {
      const r = {};
      if (level !== "medium") r.q = level;
      if (params?.get("renderer") === "webgl2") r.renderer = "webgl2";
      if (grey) r.grey = 1;
      r.cam = camera.mode;
      if (orbiting()) {
        const parts = camera.high ? [camera.azimuth, camera.elevation, camera.radius] : [camera.azimuth, camera.elevation, camera.radius, ...camera.pivot];
        r.orbit = parts.map(n => n.toFixed(3)).join(",");
      }
      if (camera.mode === "free") r.pose = [...camera.freePos, camera.freeYaw, camera.freePitch, camera.fovDeg].map(n => n.toFixed(4)).join(",");
      if (ui.showingStats()) r.perf = 1;
      if (speed) r.speed = speed;
      if (document.body.classList.contains("no-hud")) r.hud = 0;
      r.paused = +isPaused(); r.t = +e.toFixed(5);
      return r;
    },
    onKeyDown(ev) {
      // macOS sends no keyup for letters held together with Command.
      if (ev.ctrlKey || ev.metaKey || ev.altKey) { camera.stop(); return false; }
      const key = ev.code;
      if (moves.has(key)) {
        // Every flight key works from the orbit too. Split and gallery have buttons.
        if (camera.mode !== "free") { if (key.startsWith("Shift")) return false; setCamera("free"); }
        if (ev.shiftKey) camera.keys.add("ShiftLeft");
        camera.keys.add(key); return true;
      }
      if (!["Digit1","Digit2","KeyV","KeyH","KeyI","KeyG"].includes(key)) return false;
      if (ev.repeat) return true;
      if (key === "KeyV") setCamera(cameraModes[(cameraModes.indexOf(camera.mode)+1) % cameraModes.length]);
      else if (key === "KeyI") { ui.toggleInfo(); syncUrl(); }
      else if (key === "KeyG") { if (!view.orbit) return false; grey = !grey; cloud?.cut(); syncUrl(); }
      else if (key === "KeyH") { document.body.classList.toggle("no-hud"); syncUrl(); }
      else setCamera(cameraModes[Number(key.at(-1))-1]);
      return true;
    },
    onKeyUp(ev) {
      const flew = camera.keys.delete(ev.code) && !ev.code.startsWith("Shift");
      if (!ev.shiftKey) { camera.keys.delete("ShiftLeft"); camera.keys.delete("ShiftRight"); }
      if (flew && ![...camera.keys].some(k => !k.startsWith("Shift"))) { clearTimeout(wheelTimer); wheelTimer = setTimeout(syncUrl, 250); }
    },
    onPointerDown(x, y, w, h, st, cam, id, event) { pointers.set(id, { x, y, pan: event?.button === 2 || event?.button === 1 }); return true; },
    onPointerMove(x, y, w, h, st, cam, event) {
      const point = pointers.get(event?.pointerId);
      if (!point) return false;
      if (event?.pointerType === "mouse" && event.buttons === 0) { pointers.delete(event.pointerId); return false; }
      if (pointers.size > 2) { point.x = x; point.y = y; return false; }
      const dx = (x-point.x)*.5*w/h, dy = (y-point.y)*.5;
      if (pointers.size === 2) {
        const other = [...pointers.values()].find(p => p !== point);
        const length = (a, b) => Math.max(.02, Math.hypot((a-other.x)*w/h, b-other.y));
        camera.dolly(Math.log(length(x, y)/length(point.x, point.y)));
        // Each finger carries half of the shared motion.
        if (orbiting()) camera.turnOrbit(-1.5*dx, -.8*dy);
        else camera.pan(.5*dx, .5*dy);
      } else if (orbiting()) camera.turnOrbit(-3*dx, -1.6*dy);
      else if (point.pan) camera.pan(dx, dy);
      else {
        const k = camera.fovDeg*Math.PI/115;
        camera.freeYaw -= dx*k; camera.freePitch = clamp(camera.freePitch+dy*k, -1.32, 1.38);
      }
      point.x = x; point.y = y;
      return true;
    },
    onPointerUp(id) { pointers.delete(id); syncUrl(); },
    onWheel(x, y, from, to, w, h, cam) {
      camera.dolly(Math.log(from/to)); cam.dist = 1;
      clearTimeout(wheelTimer); wheelTimer = setTimeout(syncUrl, 120);
    },
    resize(w, h) { renderer.resize(w, h); fitCloud(); refitView(camera, view, w/h); },
    update(dt, paused) {
      const now = performance.now();
      gap = lastFrame ? now-lastFrame : 0; lastFrame = now;
      if (gap && gap < 250) frameMs += (gap-frameMs)*.08;
      cameraDt = dt;
      if (paused || scrubbing || !ready) return;
      // Start on the unlit scene so local sound cues cross the first flash once.
      if (firstFrame) { firstFrame = false; return; }
      const last = e;
      e = advance(e, dt, speed, blinded(e, view, camera));
      if (dt > 0) rate = (e-last)/dt;
      if (e >= limit) setPaused(true);
    },
    render(w, h, st, split) {
      const tau = e, live = !!view.orbit && !!cloud;
      updateCamera(camera, tau, cameraDt, w/h);
      const pose = sample(tau, view, camera);
      pose.rate = rate;
      canvas.hidden = !live;
      if (live) {
        const show = split.enabled ? 3+split.pos : grey ? 1 : 0;
        ready = cloud.frame({ tau, grey: show, dt: Math.max(.001, cameraDt), gap: isPaused() || !ready ? 0 : gap, budget: ready ? 3 : 12,
          pose: { position: camera.pos, yaw: camera.yaw, pitch: camera.pitch, fov: camera.fovDeg } }).ready;
      } else {
        ready = true;
        const wipe = split.enabled ? split.pos : 0;
        renderer.renderScene(camera, pose, { shadows:0, smoke:split.enabled ? wipe : grey ? 1 : 0, plume:(view.ridge || pose.ridge > .5) ? wipe : 0, front:0, particles:wipe, lens:wipe });
        if (gap && !isPaused() && pace.frame(gap, renderer.timerExt ? renderer.gpuMsEma : 0)) refit();
      }
      playSound(pose);
      const ms = cloud?.ms;
      ui.update({ e, above:pose.above, split:split.enabled, rate: speed, level, isGrey: grey, scrubbing, ready, stats: `${(1000/frameMs).toFixed(0)} FPS · ` + (live
        ? `WebGPU · ${cloud.gas.cells.join("×")} · ${(ms.light+ms.march+ms.lens).toFixed(1)} + ${ms.step.toFixed(1)} ms · ${canvas.width}×${canvas.height} @ ${Math.round(cloud.scale*100)}%`
        : `WebGL2 · GPU ${renderer.timerExt ? renderer.gpuMsEma.toFixed(1)+" ms" : "–"} · ${renderer.fullW}×${renderer.fullH}`) });
    },
    getDebugState: () => ({ view:view.id, mode:camera.mode, paused:isPaused(), speed, ready, frameMs, sharp:pace.value,
      size:[renderer.fullW, renderer.fullH], backend:cloud ? "webgpu" : "webgl2", cloudScale:cloud?.scale,
      live:!canvas.hidden, lit:e>0, tau:e, gasTau:cloud?.gas.tau,
      cloudMs: cloud && { ...cloud.ms }, work: cloud && { ...cloud.work }, gpuMs: renderer.gpuMsEma, errors: cloud?.errors.slice(0, 3), sound: !!sound && !playback.silent, position: [...camera.pos] }),
  };
}
