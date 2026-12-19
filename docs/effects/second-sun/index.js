import { flowGrid } from "./src/flow.js";
import { passEdges } from "./lesson.js";
import { createControls } from "./controls.js";
import { loadAllAssets } from "./src/assets.js";
import { SpatialAudioEngine } from "./src/audio.js";
import { CameraController, cameraModes as cameras } from "./src/camera.js";
import { duration, filmPose, filmTime, firstFrame } from "./src/film.js";
import { SliceRenderer } from "./src/renderer.js";
import { clamp, WORLD } from "./src/terrain.js";

// Scene seconds, independent of the edit clock. Each cue frames the pass in use.
const cues = [
  ["ground", 1.65], ["film", 13.22], ["film", 5.87],
  ["film", 8.30], ["film", 3.25],
];
const techniques = ["PCF", "80³", "3D", "GPU", "HDR", "WebGL2"];
const moves = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ShiftLeft", "ShiftRight"]);

export async function createSecondSunEffect(gl, options) {
  const { audio, setPaused, isPaused, syncUrl, onProgress } = options;
  if (!gl.getExtension("EXT_color_buffer_float")) {
    throw new Error("Second Sun requires WebGL2 with EXT_color_buffer_float");
  }
  gl.getExtension("OES_texture_float_linear");
  const useWebGPU = options.params?.get("thermal") !== "cpu";
  const assets = await loadAllAssets(gl, onProgress, useWebGPU);
  const renderer = new SliceRenderer(gl, assets);
  const camera = new CameraController();
  const sound = new SpatialAudioEngine(renderer.contacts.marks);
  let time = 0, speed = 1, step = -1, scale = 0, scrubbing = false;
  let visible = false, frameMs = 16.67, lastFrame = 0, cameraDt = 0, activating = true;
  const pointers = new Map();
  let wheelTimer, moving = false;
  const exploring = () => camera.mode==="orbit" || camera.mode==="free";

  const start = () => camera.mode === "film" ? firstFrame : 0;
  function seek(t) {
    time = clamp(t, 0, WORLD.DURATION);
    renderer.volumetrics.lastTime = -999;
    sound.resetEvents(time);
  }

  function setCamera(mode) {
    if (!cameras.includes(mode)) return;
    if (mode === "free") camera.enterFreeFromCurrent();
    else {
      if(mode==="orbit") camera.setOrbit(Math.PI/2);
      camera.setMode(mode);
    }
    renderer.volumetrics.lastTime = -999;
    syncUrl();
  }

  const ui = createControls({
    camera, renderer, seek, setCamera, syncUrl,
    focus() { camera.focus(time); viewChanged(); },
    orbit(angle) { camera.setOrbit(angle,camera.elevation,camera.radius); viewChanged(); },
    setSpeed(value) { speed = value; syncUrl(); },
    setScrubbing(value) { scrubbing = value; },
  });

  function viewChanged() {
    renderer.volumetrics.lastTime=-999;
    syncUrl();
  }

  function clearInput() {
    clearTimeout(wheelTimer);
    moving=false;
    pointers.clear();
    camera.stop();
    scrubbing = false;
  }

  // FX Lab owns the audio context, volume preference, pause state and lesson bus.
  function syncSound() {
    const state = audio.getState();
    const audible = visible && state.unlocked && state.soundEnabled && !state.paused;
    if (audible && !sound.enabled) {
      sound.init(audio.getContext(), audio.getLessonBus());
      sound.resetEvents(time);
    }
    const muted = !audible;
    if (sound.enabled && sound.muted !== muted) sound.setMuted(muted);
  }

  function advance(dt) {
    if (camera.mode === "film") {
      const next = filmTime(time) + dt;
      time = next >= duration ? firstFrame : filmPose(next).t;
    } else {
      time += dt;
      if (time >= WORLD.DURATION) {
        if (exploring()) {
          time = WORLD.DURATION;
          setPaused(true);
        } else time = 0;
      }
    }
  }

  return {
    id: "second-sun",
    defaultCamera: { autoOrbitSpeed: 0, dist: 1, minDist: 0.1, maxDist: 10 },
    supportsSecondaryButtons: true, supportsMultiTouch: true,
    get maxPixels() { return scale ? innerWidth * innerHeight * scale * scale : 2073600; },
    getTechBadge(index) {
      if (assets.brickmap.flow.backend === "WebGPU") {
        if (index === 1) return `WebGPU · 80³ + ${flowGrid.size}³`;
        if (index === 5) return "WebGL2 + WebGPU";
      }
      return techniques[index];
    },
    setLanguage: ui.setLanguage,
    setVisible(on) {
      visible = on;
      lastFrame = 0;
      activating = on;
      ui.setVisible(on);
      clearInput();
      if (on) {
        window.addEventListener("blur", clearInput);
        sound.resetEvents(time);
      } else {
        window.removeEventListener("blur", clearInput);
        sound.release();
        document.body.classList.remove("no-hud");
        // Leave the shared canvas ready for the next effect.
        gl.bindVertexArray(null);
        gl.activeTexture(gl.TEXTURE0);
        gl.depthMask(true);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
      syncSound();
    },
    onPause(paused) {
      if(!paused && time>=WORLD.DURATION) seek(start());
      syncSound();
      syncUrl();
    },
    onReset() {
      if (activating) return;
      if (camera.mode === "free") setCamera("ground");
      seek(start());
      setPaused(false);
      syncUrl();
    },
    enterStep(index) {
      step = index;
      activating = false;
      renderer.volumetrics.lastTime = -999;
    },
    triggerAction(id) {
      if (id === "film") {
        speed = 1;
        setCamera("film");
        seek(firstFrame);
        setPaused(false);
        options.setSplit(false);
      } else if (id === "compare" && cues[step]) {
        const [mode, moment] = cues[step];
        setCamera(mode);
        seek(moment);
        setPaused(true);
        options.setSplit(true, 0.5);
      }
    },
    applyUrlParams(params) {
      const mode = params.get("cam");
      if (cameras.includes(mode)) camera.setMode(mode);
      if (mode === "orbit" && params.has("orbit")) {
        const orbit=params.get("orbit").split(",").map(Number);
        if(orbit.length===3 && orbit.every(Number.isFinite)) camera.setOrbit(...orbit);
      }
      if (mode === "free" && params.has("pose")) {
        const pose = params.get("pose").split(",").map(Number);
        if (pose.length === 6 && pose.every(Number.isFinite)) {
          camera.setFreePose(pose.slice(0, 3), pose[3], clamp(pose[4], -1.32, 1.38), clamp(pose[5], 20, 108));
        }
      }
      const rate = Number(params.get("speed"));
      speed = [0.25, 0.5, 1].includes(rate) ? rate : 1;
      const resolution = Number(params.get("scale"));
      scale = resolution > 0 ? clamp(resolution, 0.25, 1.5) : 0;
      const t = parseFloat(params.get("t"));
      seek(Number.isFinite(t) ? t : start());
      if (params.get("perf") === "1") ui.toggleInfo();
      if (params.has("paused")) setPaused(params.get("paused") === "1");
    },
    getUrlParams() {
      const result = {};
      if (!useWebGPU) result.thermal = "cpu";
      if (camera.mode !== "ground") result.cam = camera.mode;
      if (camera.mode==="orbit") {
        result.orbit=[camera.azimuth,camera.elevation,camera.radius].map(n=>n.toFixed(5)).join(",");
      }
      if (camera.mode === "free") {
        result.pose = [...camera.freePos, camera.freeYaw, camera.freePitch, camera.fovDeg]
          .map(n => n.toFixed(5)).join(",");
      }
      if (ui.showingStats()) result.perf = 1;
      if (speed !== 1) result.speed = speed;
      if (scale) result.scale = scale;
      if (document.body.classList.contains("no-hud")) result.hud = 0;
      if (isPaused()) { result.paused = 1; result.t = +time.toFixed(4); }
      return result;
    },
    onKeyDown(ev) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const key = ev.code;
      if(key==="KeyF") {
        if(!ev.repeat) { camera.focus(time); viewChanged(); }
        return true;
      }
      if (moves.has(key)) {
        // Keep S for split and E for the gallery until the user enters free flight.
        if (camera.mode !== "free") {
          if (!["KeyW", "KeyA", "KeyD", "KeyQ"].includes(key)) return false;
          setCamera("free");
          if(ev.shiftKey) camera.keys.add("ShiftLeft");
        }
        camera.keys.add(key);
        return true;
      }
      if (!["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "KeyV", "KeyH", "KeyI"].includes(key)) return false;
      if (ev.repeat) return true;
      if (key === "KeyV") setCamera(cameras[(cameras.indexOf(camera.mode) + 1) % cameras.length]);
      else if (key === "KeyI") { ui.toggleInfo(); syncUrl(); }
      else if (key === "KeyH") { document.body.classList.toggle("no-hud"); syncUrl(); }
      else setCamera(cameras[Number(key.at(-1)) - 1]);
      return true;
    },
    onKeyUp(ev) {
      camera.keys.delete(ev.code);
      if(!ev.shiftKey) {
        camera.keys.delete("ShiftLeft");
        camera.keys.delete("ShiftRight");
      }
    },
    onPointerDown(x,y,w,h,st,cam,id,event) {
      pointers.set(id,{x,y,pan:event?.button===2 || event?.button===1});
      return true;
    },
    onPointerMove(x,y,w,h,st,cam,event) {
      const point=pointers.get(event?.pointerId);
      if(!point || pointers.size>2) return false;
      const dx=(x-point.x)*.5*w/h, dy=(y-point.y)*.5;
      if(pointers.size===2) {
        const other=[...pointers.values()].find(p=>p!==point);
        const length=(a,b)=>Math.max(.02,Math.hypot((a-other.x)*w/h,b-other.y));
        camera.dolly(Math.log(length(x,y)/length(point.x,point.y)));
        if(camera.mode!=="orbit") camera.pan(.5*dx,.5*dy);
      } else if(point.pan) {
        camera.pan(dx,dy);
      } else if(camera.mode==="orbit") {
        camera.setOrbit(camera.azimuth-3.5*dx,camera.elevation-2*dy,camera.radius);
      } else {
        if(camera.mode!=="free") setCamera("free");
        const sensitivity=camera.fovDeg*Math.PI/115;
        camera.freeYaw-=dx*sensitivity;
        camera.freePitch=clamp(camera.freePitch+dy*sensitivity,-1.32,1.38);
      }
      point.x=x;
      point.y=y;
      return true;
    },
    onPointerUp(id) { pointers.delete(id); syncUrl(); },
    onWheel(x,y,from,to,w,h,cam) {
      camera.dolly(Math.log(from/to));
      cam.dist=1;
      // Trackpads can send more events than the browser permits URL writes.
      clearTimeout(wheelTimer);
      wheelTimer=setTimeout(syncUrl,120);
    },
    resize(w, h) { renderer.resize(w, h); },
    update(dt, paused) {
      const now = performance.now();
      if (lastFrame && now > lastFrame) frameMs += (now - lastFrame - frameMs) * 0.08;
      lastFrame = now;
      cameraDt = dt;
      if (!paused && !scrubbing) advance(dt * speed);
    },
    render(w, h, st, split) {
      const lens = camera.mode === "film" ? filmPose(filmTime(time)) : null;
      if (lens?.shot !== camera.lens?.shot) renderer.volumetrics.lastTime = -999;
      camera.lens = lens;
      camera.update(time, cameraDt, w / h);
      const flying=camera.mode==="free" && camera.velocity.some(v=>v!==0);
      if(moving && !flying) syncUrl();
      moving=flying;
      const { apcState } = renderer.render(camera, time, passEdges(st, split));
      syncSound();
      sound.update(time, !isPaused() && !scrubbing, speed, camera, apcState);
      ui.update(time, speed, scrubbing, 1000 / frameMs);
    },
    getDebugState() {
      return { flowBackend: assets.brickmap.flow.backend, wakeBackend: assets.brickmap.wake.backend, thermalBackend: assets.heat.backend, step, time, mode: camera.mode, speed, position: [...camera.pos], yaw:camera.yaw, pitch:camera.pitch, fov:camera.fovDeg, paused: isPaused(),
        audio: sound.enabled && !sound.muted, width: renderer.fullW, height: renderer.fullH };
    },
  };
}
