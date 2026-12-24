// Perihelion in FX Lab, forked from Second Sun. WebGL2 draws the valley and
// WebGPU solves and draws the cloud. Only one of them works at a time.
import { createControls } from "./controls.js";
import { loadAllAssets } from "./scene/assets.js";
import { CameraController, cameraModes } from "./scene/camera.js";
import { clamp } from "./scene/terrain.js";
import { cloudTop } from "./src/blast.js";
import { cutAt, cuts, duration, filmTime, frameTime, pictureLength } from "./src/edit.js";
import { carrierPosition } from "./src/carrier.js";
import { carrierAtFlash, filmPose } from "./src/film.js";
import { createPace, valleyPixels } from "./src/pace.js";
import { createPlayback } from "./src/playback.js";
import { PerihelionRenderer } from "./src/renderer.js";
import { Sound, loadTakes } from "./src/sound.js";

import { pixelOffset } from "./src/quality.js";
const moves = new Set(["KeyW","KeyA","KeyS","KeyD","KeyQ","KeyE","ShiftLeft","ShiftRight"]);
const levels = ["low","medium","high"];
const most = 1920*1080;

export async function createPerihelionEffect(gl, options) {
  const { audio, params, setPaused, isPaused, syncUrl, onProgress, refit, followStep, film } = options;
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("Perihelion requires WebGL2 with EXT_color_buffer_float");
  gl.getExtension("OES_texture_float_linear");
  const level = levels.includes(params?.get("q")) ? params.get("q") : "medium";
  const renderer = new PerihelionRenderer(gl, await loadAllAssets(gl, onProgress, true, carrierAtFlash), film?.profile ? "film-"+film.profile : film ? "film" : level);
  const camera = new CameraController(null);

  // The cloud. Without WebGPU the older WebGL2 cloud takes over.
  const canvas = document.createElement("canvas");
  canvas.className = "peri-view"; canvas.hidden = true;
  let cloud = null;
  if (params?.get("renderer") !== "webgl2") {
    try {
      const { start } = await import("./live/index.js");
      cloud = await start(canvas, { quality: level, sharpness: film?.sharpness, film: !!film, profile: film?.profile, onLost: () => { cloud = null; } });
    } catch (error) { console.warn("Perihelion · WebGL2 cloud", error.message); }
  }

  let e = 0, speed = 1, grey = false, scrubbing = false, visible = false, activating = true, ready = true;
  let shown = -1, lastFrame = 0, gap = 0, frameMs = 16.7, cameraDt = 0, wheelTimer;
  let sound = null, clips = null, loading = false;
  const playback = createPlayback();
  const pointers = new Map();
  // The valley gives up pixels before it gives up frames.
  const pace = createPace({ least:.6 });

  const orbiting = () => camera.mode === "orbit";
  const seek = t => { e = clamp(t, 0, duration - .01); playback.jump(); cut(); };
  function cut() { camera.hasPrev = false; renderer.volumetrics.lastTime = -999; cloud?.cut(); pace.rest(); }
  function setCamera(mode) {
    if (!cameraModes.includes(mode) || mode === camera.mode) return;
    camera.high = orbiting() || filmPose(filmTime(e)).above;
    if (mode === "free") camera.enterFreeFromCurrent(); else camera.setMode(mode);
    cut(); syncUrl();
  }
  const ui = createControls({
    camera, renderer, seek, setCamera, syncUrl,
    setSpeed(v) { speed = v; syncUrl(); },
    setScrubbing(v) { scrubbing = v; },
    setGrey(v) { grey = v; cloud?.cut(); if (v && !filmPose(filmTime(e)).above && !orbiting()) setCamera("orbit"); syncUrl(); },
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
    clips ||= await loadTakes(ctx);
    loading = false;
    if (visible) sound = new Sound(ctx, audio.getLessonBus(), clips);
  }
  function playSound(pose) {
    wakeSound();
    if (!sound) return;
    const state = audio.getState();
    const on = visible && state.soundEnabled && !state.paused && !isPaused() && !scrubbing && e < pictureLength && speed === 1;
    playback.frame(sound, { audible: on, ready, dt: Math.min(gap, 250)/1000 }, pose,
      { position: camera.pos, yaw: camera.yaw, pitch: camera.pitch }, carrierPosition(pose));
  }

  let offset = [0,0];
  function fitCloud(width,height) {
    if (film) { canvas.width=width; canvas.height=height; return; }
    const ratio = Math.min(devicePixelRatio || 1, 1.5), w = innerWidth*ratio, h = innerHeight*ratio, k = Math.min(1, Math.sqrt(most/(w*h)));
    const size = [Math.max(16, Math.round(w*k)), Math.max(16, Math.round(h*k))];
    if (canvas.width !== size[0] || canvas.height !== size[1]) [canvas.width, canvas.height] = size;
  }

  return {
    id: "perihelion",
    defaultCamera: { autoOrbitSpeed:0, dist:1, minDist:.1, maxDist:10 },
    supportsSecondaryButtons: true, supportsMultiTouch: true, disableDblClickReset: true,
    get maxPixels() {
      return film ? most : valleyPixels(innerWidth,innerHeight,devicePixelRatio,pace.value,most);
    },
    get backend() { return cloud ? "webgpu" : "webgl2"; },
    getTechBadge() { return cloud ? "WebGPU + WebGL2" : "WebGL2"; },
    setLanguage: ui.setLanguage,
    setVisible(on) {
      visible = on; lastFrame = 0; activating = on;
      if (on) document.getElementById("c").after(canvas); else canvas.remove();
      ui.setVisible(on, canvas);
      clearInput();
      window[on ? "addEventListener" : "removeEventListener"]("blur", clearInput);
      if (on) return;
      sound?.dispose(); sound = null; playback.jump();
      document.body.classList.remove("no-hud");
      gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0); gl.depthMask(true); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    },
    onPause() { syncUrl(); },
    onReset() { if (activating) return; clearInput(); camera.setMode("film"); seek(cuts[cutAt(e)].start); setPaused(false); syncUrl(); },
    enterStep(index) {
      if (!activating || index !== cutAt(e)) seek(cuts[index].start);
      if (!activating && camera.mode === "free") camera.setMode("film");
      activating = false; shown = index;
    },
    triggerAction(id) { if (id !== "film") return; speed = 1; camera.setMode("film"); seek(0); setPaused(false); options.setSplit(false); },
    applyUrlParams(q) {
      const t = parseFloat(q.get("t")); if (Number.isFinite(t)) seek(t);
      const rate = Number(q.get("speed")); if ([.25,.5,1].includes(rate)) speed = rate;
      grey = q.get("grey") === "1";
      if (q.get("cam") === "orbit") {
        const orbit = (q.get("orbit") || "").split(",").map(Number);
        if (orbit.length === 3 && orbit.every(Number.isFinite)) camera.setOrbit(...orbit);
        camera.setMode("orbit");
      } else if (q.get("cam") === "free") {
        const pose = (q.get("pose") || "").split(",").map(Number);
        camera.high = filmPose(filmTime(e)).above;
        if (pose.length === 6 && pose.every(Number.isFinite)) camera.setFreePose(pose.slice(0, 3), pose[3], clamp(pose[4], -1.32, 1.38), clamp(pose[5], 20, 108));
      }
      if (q.get("perf") === "1") ui.toggleInfo();
      if (q.has("paused")) setPaused(q.get("paused") === "1");
    },
    getUrlParams() {
      const r = {};
      if (level !== "medium") r.q = level;
      if (params?.get("renderer") === "webgl2") r.renderer = "webgl2";
      if (grey) r.grey = 1;
      if (camera.mode !== "film") r.cam = camera.mode;
      if (orbiting()) r.orbit = [camera.azimuth, camera.elevation, camera.radius].map(n => n.toFixed(3)).join(",");
      if (camera.mode === "free") r.pose = [...camera.freePos, camera.freeYaw, camera.freePitch, camera.fovDeg].map(n => n.toFixed(4)).join(",");
      if (ui.showingStats()) r.perf = 1;
      if (speed !== 1) r.speed = speed;
      if (document.body.classList.contains("no-hud")) r.hud = 0;
      if (isPaused()) { r.paused = 1; r.t = +e.toFixed(3); }
      return r;
    },
    onKeyDown(ev) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const key = ev.code;
      if (moves.has(key)) {
        // Keep S for split and E for the gallery until the user enters free flight.
        if (camera.mode !== "free") { if (!["KeyW","KeyA","KeyD","KeyQ"].includes(key)) return false; setCamera("free"); }
        camera.keys.add(key); return true;
      }
      if (!["Digit1","Digit2","Digit3","KeyV","KeyH","KeyI","KeyG"].includes(key)) return false;
      if (ev.repeat) return true;
      if (key === "KeyV") setCamera(cameraModes[(cameraModes.indexOf(camera.mode)+1) % cameraModes.length]);
      else if (key === "KeyI") { ui.toggleInfo(); syncUrl(); }
      else if (key === "KeyG") { grey = !grey; cloud?.cut(); syncUrl(); }
      else if (key === "KeyH") { document.body.classList.toggle("no-hud"); syncUrl(); }
      else setCamera(cameraModes[Number(key.at(-1))-1]);
      return true;
    },
    onKeyUp(ev) { camera.keys.delete(ev.code); if (!ev.shiftKey) { camera.keys.delete("ShiftLeft"); camera.keys.delete("ShiftRight"); } },
    onPointerDown(x, y, w, h, st, cam, id, event) { pointers.set(id, { x, y, pan: event?.button === 2 || event?.button === 1 }); return true; },
    onPointerMove(x, y, w, h, st, cam, event) {
      const point = pointers.get(event?.pointerId);
      if (!point || pointers.size > 2) return false;
      const dx = (x-point.x)*.5*w/h, dy = (y-point.y)*.5;
      if (camera.mode === "film") setCamera(filmPose(filmTime(e)).above ? "orbit" : "free");
      if (pointers.size === 2) {
        const other = [...pointers.values()].find(p => p !== point);
        const length = (a, b) => Math.max(.02, Math.hypot((a-other.x)*w/h, b-other.y));
        camera.dolly(Math.log(length(x, y)/length(point.x, point.y)));
      } else if (orbiting()) camera.setOrbit(camera.azimuth-3*dx, camera.elevation-1.6*dy, camera.radius);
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
      if (camera.mode === "film") setCamera(filmPose(filmTime(e)).above ? "orbit" : "free");
      camera.dolly(Math.log(from/to)); cam.dist = 1;
      clearTimeout(wheelTimer); wheelTimer = setTimeout(syncUrl, 120);
    },
    resize(w, h) { renderer.resize(w, h); fitCloud(w,h); },
    update(dt, paused) {
      const now = performance.now();
      gap = lastFrame && !film ? now-lastFrame : 0; lastFrame = now; // a film may take its time
      if (gap && gap < 250) frameMs += (gap-frameMs)*.08;
      cameraDt = dt;
      if (paused || scrubbing || !ready) return;
      e += dt*speed;
      if (e >= duration) { e = 0; cut(); }
    },
    render(w, h, st, split) {
      const index = cutAt(e), p = filmTime(e), pose = filmPose(p), above = pose.above || orbiting();
      if (index !== shown) {
        shown = index; cut(); frameMs = 16.7;
        // A free camera belongs to one place. The next shot starts with the film's own.
        if (camera.mode === "free") camera.setMode("film");
        followStep(index);
      }
      const tau = pose.lit ? Math.min(pose.tau, 92) : 0, live = above && cloud;
      camera.high = above;
      camera.cloud = cloudTop(tau);
      // A tall screen sees less to the sides, so the lens opens.
      const wide = 2*Math.atan(Math.tan(pose.fov*Math.PI/360)*Math.max(1, 1.15*h/w))*180/Math.PI;
      camera.lens = w > h ? pose : { ...pose, fov: Math.min(96, wide) };
      camera.update(pose.scene, cameraDt, w/h, 2*offset[0]/w, 2*offset[1]/h);
      canvas.hidden = !live;
      if (!film && camera.mode === "film" && e >= pictureLength) {
        // The title covers the valley. Keep the clock and audio, skip draws and refits.
        ready = true;
      } else if (live) {
        const show = grey ? 1 : split.enabled ? 3+split.pos : 0;
        ready = cloud.frame({ tau, grey: show, dt: Math.max(.001, cameraDt), gap: isPaused() || !ready ? 0 : gap, budget: ready ? 3 : 12,
          pose: { position: camera.pos, yaw: camera.yaw, pitch: camera.pitch, fov: camera.fovDeg } }).ready;
      } else {
        ready = true;
        const next = cuts[index + 1];
        if (!film && cloud && !isPaused() && !scrubbing && next?.id === "near" && next.start - e < 1) {
          cloud.prepare(filmPose(next.from).tau);
        }
        // Only the road needs depth of field.
        if (pose.above || pose.ridge || pose.after || camera.mode !== "film") camera.lens = null;
        const wipe = split.enabled ? split.pos : 0;
        if (above) { renderer.setTime(p); renderer.renderAbove(camera); }
        else renderer.renderFilm(camera, p, { shadows:0, plume:0, front:0, particles:wipe, lens:wipe });
        if (gap && !isPaused() && pace.frame(gap, renderer.timerExt ? renderer.gpuMsEma : 0)) refit();
      }
      playSound(pose);
      const ms = cloud?.ms;
      ui.update({ e, now: pose, rate: speed, level, isGrey: grey, scrubbing, ready, stats: `${(1000/frameMs).toFixed(0)} FPS · ` + (live
        ? `WebGPU · ${cloud.gas.cells.join("×")} · ${(ms.light+ms.march+ms.lens).toFixed(1)} + ${ms.step.toFixed(1)} ms · ${canvas.width}×${canvas.height} @ ${Math.round(cloud.scale*100)}%`
        : `WebGL2 · GPU ${renderer.timerExt ? renderer.gpuMsEma.toFixed(1)+" ms" : "–"} · ${renderer.fullW}×${renderer.fullH}`) });
    },
    // The exporter names each frame by its number, so no error can add up.
    samplePixel(i,n) { if (film) offset=pixelOffset(i,n); },
    showFrame(i, dt = 1/60) { e = frameTime(i); cameraDt = dt; if (film) pace.rest(); },
    // The picture as drawn, without the interface.
    get picture() { return canvas.hidden ? gl.canvas : canvas; },
    getDebugState: () => ({ e, p: filmTime(e), shot: cuts[cutAt(e)].id, mode: camera.mode, ready, frameMs, sharp:pace.value, size:[renderer.fullW, renderer.fullH], backend: cloud ? "webgpu" : "webgl2", cloudScale: cloud?.scale, live: !canvas.hidden, lit: filmPose(filmTime(e)).lit, tau: filmPose(filmTime(e)).tau, gasTau: cloud?.gas.tau,
      cloudMs: cloud && { ...cloud.ms }, work: cloud && { ...cloud.work }, gpuMs: renderer.gpuMsEma, errors: cloud?.errors.slice(0, 3), sound: !!sound && !playback.silent, position: [...camera.pos] }),
  };
}
