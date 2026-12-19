// Tactical Nuke v3 — Real-Time Browser Vertical Slice (A x C + B/D elements)
// Entry point: WebGL2 bootstrap, cinema controls, Logarithmic Time-Lens scrubber,
// spatial Web Audio sync, honest GPU/CPU/VRAM telemetry, and deterministic capture hook.

import { filmPose, filmTime, firstFrame, duration as filmDuration } from "./film.js";
import { WORLD, clamp } from "./terrain.js";
import { loadAllAssets } from "./assets.js";
import { CameraController } from "./camera.js";
import { SliceRenderer } from "./renderer.js";
import { SpatialAudioEngine } from "./audio.js";

const params = new URLSearchParams(window.location.search);
const hideHud = params.get("hud") === "0";
const showPerf = params.get("perf") === "1";
const initialCam = params.get("cam") || "ground";
const forceScale = parseFloat(params.get("scale") || "0");
const autoStartPaused = params.get("paused") === "1";

const canvas = document.getElementById("glCanvas");
const perfBar = document.getElementById("perfBar");
const loaderEl = document.getElementById("loader");
const loaderBar = document.getElementById("loaderBar");
const loaderTxt = document.getElementById("loaderTxt");
const hudEl = document.getElementById("hud");

if (hideHud) hudEl.classList.add("hidden");
if (showPerf) perfBar.classList.add("visible");

const gl = canvas.getContext("webgl2", {
  antialias: false,
  alpha: false,
  depth: false,
  stencil: false,
  powerPreference: "high-performance",
  preserveDrawingBuffer: true, // clean lossless frame capture!
});

if (!gl) {
  loaderTxt.textContent = "WebGL2 not available on this browser/GPU.";
  throw new Error("WebGL2 unavailable");
}

const floatExt = gl.getExtension("EXT_color_buffer_float");
if (!floatExt) {
  loaderTxt.textContent = "EXT_color_buffer_float required for HDR RGBA16F pipeline.";
  throw new Error("EXT_color_buffer_float missing");
}
gl.getExtension("OES_texture_float_linear");

// Nonlinear Time-Lens mapping (Concept D): expands precision around Flash (2.8..3.8s) and Impact (7.7..10.2s)!
function lensToTime(u) {
  // Piecewise monotonic mapping [0..1] -> [0..16.5s]
  if (u < 0.14) return (u / 0.14) * 2.75;                       // 0.00..2.75s calm
  if (u < 0.34) return 2.75 + ((u - 0.14) / 0.20) * 1.35;       // 2.75..4.10s FLASH expanded!
  if (u < 0.50) return 4.10 + ((u - 0.34) / 0.16) * 3.55;       // 4.10..7.65s waiting
  if (u < 0.80) return 7.65 + ((u - 0.50) / 0.30) * 2.85;       // 7.65..10.50s IMPACT expanded!
  return 10.50 + ((u - 0.80) / 0.20) * (WORLD.DURATION - 10.50);
}
function timeToLens(t) {
  if (t < 2.75) return (t / 2.75) * 0.14;
  if (t < 4.10) return 0.14 + ((t - 2.75) / 1.35) * 0.20;
  if (t < 7.65) return 0.34 + ((t - 4.10) / 3.55) * 0.16;
  if (t < 10.50) return 0.50 + ((t - 7.65) / 2.85) * 0.30;
  return 0.80 + ((t - 10.50) / (WORLD.DURATION - 10.50)) * 0.20;
}

async function boot() {
  const assets = await loadAllAssets(gl, (frac, label) => {
    loaderBar.style.width = `${Math.round(frac * 100)}%`;
    loaderTxt.textContent = `Loading ${label}… ${Math.round(frac * 100)}%`;
  });

  const cam = new CameraController(canvas);
  cam.setMode(initialCam);
  const renderer = new SliceRenderer(gl, assets);
  const audio = new SpatialAudioEngine();

  const replayStart = () => cam.mode === "film" ? firstFrame : 0;
  let simTime = parseFloat(params.get("t") || replayStart());
  let playing = !autoStartPaused;
  let speed = parseFloat(params.get("speed") || "1.0");
  let timeLensMode = false;
  let loopEnabled = true;

  // Frame timing stats (honest consecutive rAF-start-to-rAF-start interval!)
  let prevRafStart = performance.now();
  let rafDtEma = 16.67;
  let lastRafDtMs = 16.67;
  let cpuEma = 2.0;
  let lastCpuMs = 2.0;

  function resizeCanvas() {
    const dpr = forceScale > 0 ? forceScale : Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(320, Math.round(window.innerWidth * dpr));
    const h = Math.max(180, Math.round(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    renderer.resize(canvas.width, canvas.height);
  }
  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);

  // --- Wire Cinema HUD Controls ---
  const playBtn = document.getElementById("btnPlay");
  const replayBtn = document.getElementById("btnReplay");
  const audioBtn = document.getElementById("btnAudio");
  const lensBtn = document.getElementById("btnLens");
  const inspBtn = document.getElementById("btnInspector");
  const inspPanel = document.getElementById("inspectorPanel");
  const scrub = document.getElementById("scrubber");
  const timeTxt = document.getElementById("timeTxt");
  const phaseTxt = document.getElementById("phaseTxt");
  const speedBtns = document.querySelectorAll("[data-speed]");
  const camBtns = document.querySelectorAll("[data-cam]");
  const phaseBtns = document.querySelectorAll("[data-jump]");

  const syncButtons = () => {
    playBtn.textContent = playing ? "❚❚ Pause" : "▶ Play";
    speedBtns.forEach(b => b.classList.toggle("active", Math.abs(parseFloat(b.dataset.speed) - speed) < 0.01));
    camBtns.forEach(b => b.classList.toggle("active", b.dataset.cam === cam.mode));
    lensBtn.classList.toggle("active", timeLensMode);
    audioBtn.textContent = audio.muted ? "🔇 Muted" : (audio.enabled ? "🔊 Spatial" : "🔈 Audio");
  };
  cam.onModeChange = () => {
    renderer.volumetrics.lastTime = -999;
    syncButtons();
  };

  playBtn.onclick = () => {
    audio.init();
    playing = !playing;
    syncButtons();
  };
  replayBtn.onclick = () => {
    audio.init();
    audio.resetEvents();
    simTime = replayStart();
    playing = true;
    renderer.volumetrics.lastTime = -999;
    syncButtons();
  };
  audioBtn.onclick = () => {
    if (!audio.enabled) {
      audio.init();
      audio.setMuted(false);
    } else {
      audio.setMuted(!audio.muted);
    }
    syncButtons();
  };
  lensBtn.onclick = () => {
    timeLensMode = !timeLensMode;
    syncButtons();
  };
  inspBtn.onclick = () => inspPanel.classList.toggle("open");

  speedBtns.forEach(b => b.onclick = () => {
    speed = parseFloat(b.dataset.speed);
    syncButtons();
  });
  camBtns.forEach(b => b.onclick = () => {
    cam.setMode(b.dataset.cam);
    renderer.volumetrics.lastTime = -999;
    syncButtons();
  });
  phaseBtns.forEach(b => b.onclick = () => {
    simTime = parseFloat(b.dataset.jump);
    audio.resetEvents();
    renderer.volumetrics.lastTime = -999;
  });

  let scrubbing = false;
  scrub.addEventListener("pointerdown", () => { scrubbing = true; });
  scrub.addEventListener("pointerup", () => { scrubbing = false; });
  scrub.addEventListener("pointercancel", () => { scrubbing = false; });
  scrub.addEventListener("input", () => {
    const u = parseFloat(scrub.value);
    simTime = timeLensMode ? lensToTime(u) : u * WORLD.DURATION;
    renderer.volumetrics.lastTime = -999;
  });

  // Layer inspector checkboxes
  const bindToggle = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onchange = () => fn(el.checked);
  };
  bindToggle("chkShadows", (v) => { renderer.flags.shadows = v; });
  bindToggle("chkVol", (v) => { renderer.flags.volumetrics = v; });
  bindToggle("chkPart", (v) => { renderer.flags.particles = v; });
  bindToggle("chkExp", (v) => { renderer.flags.exposure = v; });
  bindToggle("chkUltra", (v) => { renderer.flags.quality = v ? 1.0 : 0.65; });

  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") { e.preventDefault(); audio.init(); playing = !playing; syncButtons(); }
    else if (e.code === "KeyR") replayBtn.click();
    else if (e.code === "Digit1") { cam.setMode("ground"); renderer.volumetrics.lastTime = -999; }
    else if (e.code === "Digit2") { cam.setMode("overlook"); renderer.volumetrics.lastTime = -999; }
    else if (e.code === "Digit3") cam.setMode("film");
    else if (e.code === "KeyH") { hudEl.classList.toggle("hidden"); }
    else if (e.code === "KeyI") { inspPanel.classList.toggle("open"); }
    else if (e.code === "KeyM") audioBtn.click();
  });

  syncButtons();
  loaderEl.classList.add("done");
  if (hideHud) loaderEl.style.display = "none";

  // --- Telemetry DOM Refs ---
  const telFps = document.getElementById("telFps");
  const telGpu = document.getElementById("telGpu");
  const telCpu = document.getElementById("telCpu");
  const telRes = document.getElementById("telRes");
  const telVram = document.getElementById("telVram");
  const telAgl = document.getElementById("telAgl");
  const telCounts = document.getElementById("telCounts");

  // --- Deterministic Harness, Honest Continuous 1x Benchmark & Live Real-Time MediaRecorder ---
  let manualStepping = false;
  let liveBenchRecorder = null; // collects { t, rafDtMs, cpuMs, gpuMs } during normal 1x rAF playback!
  let livePerfOverlayCtx = null;

  function summarizeArr(arr) {
    if (!arr.length) return { count: 0, avg: 0, p50: 0, p95: 0, max: 0, gt20: 0 };
    const s = [...arr].sort((a, b) => a - b);
    const avg = s.reduce((a, b) => a + b, 0) / s.length;
    return {
      count: s.length,
      avg: +avg.toFixed(2),
      p50: +s[Math.floor(s.length * 0.5)].toFixed(2),
      p95: +s[Math.floor(s.length * 0.95)].toFixed(2),
      max: +s[s.length - 1].toFixed(2),
      gt20: s.filter(v => v > 20.0).length,
    };
  }

  function updateCamera(dt) {
    const lens = cam.mode === "film" ? filmPose(filmTime(simTime)) : null;
    if (lens?.shot !== cam.lens?.shot) renderer.volumetrics.lastTime = -999;
    cam.lens = lens;
    cam.update(simTime, dt, canvas.width / canvas.height);
  }

  window.__slice = {
    ready: true,
    duration: WORLD.DURATION,
    setHudVisible(v) { hudEl.classList.toggle("hidden", !v); },
    setPerfVisible(v) { perfBar.classList.toggle("visible", !!v); },
    setPaused(p) { playing = !p; syncButtons(); },
    setSpeed(s) { speed = s; syncButtons(); },
    setCamera(mode) { cam.setMode(mode); renderer.volumetrics.lastTime = -999; syncButtons(); },
    setFreePose(pos, yaw, pitch, fov = 48) { cam.setFreePose(pos, yaw, pitch, fov); renderer.volumetrics.lastTime = -999; },
    setQuality(q) { renderer.flags.quality = q; },
    setResolution(w, h) {
      canvas.width = w; canvas.height = h;
      renderer.resize(w, h);
    },
    renderAt(t, mode = null, warmup = 6) {
      manualStepping = true;
      playing = false;
      if (mode) cam.setMode(mode);
      simTime = clamp(t, 0, WORLD.DURATION);
      renderer.volumetrics.lastTime = -999;
      let out;
      for (let k = 0; k < Math.max(1, warmup); k++) {
        updateCamera(0.016);
        out = renderer.render(cam, simTime);
      }
      gl.finish();
      return {
        t: simTime,
        mode: cam.mode,
        camPos: [...cam.pos],
        camAGL: cam.getAGL(),
        bufW: canvas.width,
        bufH: canvas.height,
        phase: out.ws.phaseLabel,
        exposure: out.ws.exposure,
      };
    },
    filmDuration,
    // Offline edit. Projection jitter samples subpixel coverage with a finite shutter.
    filmSample(seconds, sample = 0, count = 1, scale = 1) {
      manualStepping = true;
      playing = false;
      const pose = filmPose(seconds);
      simTime = pose.t;
      cam.setFreePose(pose.position, pose.yaw, pose.pitch, pose.fov);
      cam.lens = pose;
      renderer.volumetrics.resize(canvas.width, canvas.height, scale);
      const quality = renderer.flags.quality;
      renderer.volumetrics.frameIdx = sample - 1;
      renderer.flags.quality = 2;
      const dx = count === 4 ? [-1,3,-3,1][sample] / 8 : (sample + 0.5) / count - 0.5;
      const dy = count === 4 ? [-3,-1,1,3][sample] / 8 : -dx;
      try {
        cam.update(simTime, 0, canvas.width / canvas.height, 2 * dx / canvas.width, 2 * dy / canvas.height);
        renderer.render(cam, simTime);
      } finally {
        renderer.flags.quality = quality;
        cam.lens = null;
      }
      return pose;
    },
    stepCaptureFrame(t, mode = null) {
      manualStepping = true;
      playing = false;
      if (mode && cam.mode !== mode) {
        cam.setMode(mode);
        renderer.volumetrics.lastTime = -999;
      }
      simTime = clamp(t, 0, WORLD.DURATION);
      updateCamera(1 / 30);
      renderer.render(cam, simTime);
    },
    // Honest continuous 1x real-time rAF cadence + separate hardware GPU timer benchmark across exact windows!
    async runContinuousRealtimeBenchmark(mode = "ground", warmupSec = 1.0) {
      manualStepping = false;
      cam.setMode(mode);
      speed = 1.0;
      loopEnabled = false;
      simTime = 0.0;
      playing = true;
      audio.setMuted(true);
      renderer.volumetrics.lastTime = -999;

      // Warmup 1s before starting exact 0..16.5s continuous measurement pass
      await new Promise(r => setTimeout(r, warmupSec * 1000));
      simTime = 0.0;
      playing = true;
      renderer.volumetrics.lastTime = -999;

      const samples = [];
      liveBenchRecorder = samples;
      await new Promise((resolve) => {
        const chk = () => {
          if (simTime >= WORLD.DURATION - 0.02 || !playing) {
            liveBenchRecorder = null;
            resolve();
          } else {
            setTimeout(chk, 50);
          }
        };
        setTimeout(chk, 200);
      });

      const sliceWin = (t0, t1) => {
        const sub = samples.filter(s => s.t >= t0 && s.t <= t1);
        const rStat = summarizeArr(sub.map(s => s.rafDtMs));
        return {
          intervals: rStat.count,
          avgFps: +(1000 / Math.max(0.1, rStat.avg)).toFixed(1),
          rafMs: rStat,
          cpuMs: summarizeArr(sub.map(s => s.cpuMs)),
          gpuMs: summarizeArr(sub.map(s => s.gpuMs).filter(v => v > 0)),
        };
      };

      return {
        windowW: window.innerWidth,
        windowH: window.innerHeight,
        bufW: canvas.width,
        bufH: canvas.height,
        dpr: +(canvas.width / window.innerWidth).toFixed(2),
        hasGpuTimer: !!renderer.timerExt,
        vramMB: +(renderer.getTotalVramBytes() / 1e6).toFixed(2),
        assetVramMB: +(assets.stats.totalAssetVramBytes / 1e6).toFixed(2),
        camAGL: +cam.getAGL().toFixed(2),
        particles: renderer.particles.count,
        bulletPieces: assets.bullet.numParts,
        valleyTrees: renderer.valleyForest.count,
        heroTrees: renderer.heroTrees.length,
        full_0_165: sliceWin(0.05, 16.45),
        impact_75_115: sliceWin(7.50, 11.50),
        peak_79_87: sliceWin(7.90, 8.70),
      };
    },
    // Genuine live real-time MediaRecorder capturing live WebGL2 canvas + live in-app Web Audio (src/audio.js)!
    async recordLiveRealtime({ mode = "ground", withAudio = true, withPerfOverlay = false } = {}) {
      manualStepping = false;
      cam.setMode(mode);
      speed = 1.0;
      loopEnabled = false;
      simTime = 0.0;
      playing = true;
      renderer.volumetrics.lastTime = -999;

      let captureCanvas = canvas;
      if (withPerfOverlay) {
        const ov = document.createElement("canvas");
        ov.width = canvas.width;
        ov.height = canvas.height;
        livePerfOverlayCtx = ov.getContext("2d");
        captureCanvas = ov;
      } else {
        livePerfOverlayCtx = null;
      }

      if (withAudio) {
        audio.init();
        audio.setMuted(false);
        audio.resetEvents(0.0);
        if (audio.ctx && audio.ctx.state === "suspended") await audio.ctx.resume();
      } else {
        audio.setMuted(true);
      }

      // Brief 200ms warmup before starting recording at t=0.0
      await new Promise(r => setTimeout(r, 200));
      simTime = 0.0;
      if (withAudio) audio.resetEvents(0.0);
      renderer.volumetrics.lastTime = -999;

      const vStream = captureCanvas.captureStream(30);
      const tracks = [...vStream.getVideoTracks()];
      if (withAudio && audio.getAudioStream()) {
        tracks.push(...audio.getAudioStream().getAudioTracks());
      }
      const combined = new MediaStream(tracks);
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : (MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus") ? "video/webm;codecs=vp8,opus" : "video/webm");
      const rec = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 14_000_000, audioBitsPerSecond: 192_000 });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

      const donePromise = new Promise((resolve) => {
        rec.onstop = async () => {
          livePerfOverlayCtx = null;
          const blob = new Blob(chunks, { type: mimeType });
          const ab = await blob.arrayBuffer();
          const u8 = new Uint8Array(ab);
          let bin = "";
          const step = 0x8000;
          for (let i = 0; i < u8.length; i += step) {
            bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
          }
          resolve({ mimeType, byteLength: u8.length, base64: btoa(bin) });
        };
      });

      rec.start(250);
      // Wait for full 16.5s continuous real-time playback to complete naturally!
      await new Promise((resolve) => {
        const waitEnd = () => {
          if (simTime >= WORLD.DURATION - 0.02 || !playing) resolve();
          else setTimeout(waitEnd, 60);
        };
        setTimeout(waitEnd, 500);
      });
      await new Promise(r => setTimeout(r, 150));
      rec.stop();
      return await donePromise;
    },
    getMetrics() {
      return {
        simTime,
        mode: cam.mode,
        camPos: [...cam.pos],
        camAGL: +cam.getAGL().toFixed(3),
        bufW: canvas.width,
        bufH: canvas.height,
        vramMB: +(renderer.getTotalVramBytes() / 1e6).toFixed(2),
        gpuMs: +renderer.gpuMsEma.toFixed(2),
        cpuMs: +cpuEma.toFixed(2),
        rafDtMs: +rafDtEma.toFixed(2),
        fps: +(1000 / Math.max(0.1, rafDtEma)).toFixed(1),
      };
    },
  };

  // --- Main Real-Time Render Loop ---
  let uiTick = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    // Measure true consecutive rAF-start-to-rAF-start cadence (never idle wait alone!)
    const rafDtMs = Math.max(0.5, now - prevRafStart);
    prevRafStart = now;
    lastRafDtMs = rafDtMs;
    if (rafDtMs < 250) {
      rafDtEma = rafDtEma * 0.88 + rafDtMs * 0.12;
    }

    if (manualStepping) return;

    const realDt = Math.min(0.05, Math.max(0.001, rafDtMs * 0.001));

    if (playing && !scrubbing) {
      const film = cam.mode === "film";
      const next = film ? filmTime(simTime) + realDt * speed : simTime + realDt * speed;
      simTime = film ? filmPose(next).t : next;
      if (next >= (film ? filmDuration : WORLD.DURATION)) {
        if (loopEnabled) {
          simTime = replayStart();
          audio.resetEvents(simTime);
          renderer.volumetrics.lastTime = -999;
        } else {
          if (!film) simTime = WORLD.DURATION;
          playing = false;
          syncButtons();
        }
      }
    }

    const c0 = performance.now();
    updateCamera(realDt);
    const { ws, apcState } = renderer.render(cam, simTime);
    const c1 = performance.now();
    lastCpuMs = c1 - c0;
    cpuEma = cpuEma * 0.88 + lastCpuMs * 0.12;

    audio.update(simTime, playing && !scrubbing, speed, cam, apcState);

    if (liveBenchRecorder && playing) {
      liveBenchRecorder.push({
        t: simTime,
        rafDtMs,
        cpuMs: lastCpuMs,
        gpuMs: renderer.lastGpuMs,
      });
    }

    // If recording live perf video via MediaRecorder, composite crisp live frame-time strip onto capture canvas!
    if (livePerfOverlayCtx) {
      const ctx2 = livePerfOverlayCtx;
      ctx2.drawImage(canvas, 0, 0);
      ctx2.fillStyle = "rgba(6, 10, 18, 0.84)";
      ctx2.fillRect(14, 12, 745, 32);
      ctx2.strokeStyle = "rgba(145, 175, 220, 0.35)";
      ctx2.strokeRect(14, 12, 745, 32);
      ctx2.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx2.fillStyle = "#ff9947";
      ctx2.fillText("LIVE 1x PLAYBACK", 26, 33);
      ctx2.fillStyle = "#e8f1ff";
      const fpsNow = 1000 / Math.max(0.1, rafDtEma);
      const gpuTxt = renderer.timerExt ? `${renderer.gpuMsEma.toFixed(1)}ms` : "n/a";
      ctx2.fillText(
        `t=${simTime.toFixed(2)}s  |  rAF=${rafDtMs.toFixed(1)}ms (${fpsNow.toFixed(1)} FPS)  |  GPU=${gpuTxt}  |  CPU=${cpuEma.toFixed(1)}ms  |  ${canvas.width}x${canvas.height}`,
        164, 33
      );
    }

    // Update UI cleanly
    uiTick++;
    if (showPerf && uiTick % 2 === 0) {
      const fpsNow = 1000 / Math.max(0.1, rafDtEma);
      const gpuTxt = renderer.timerExt ? `${renderer.gpuMsEma.toFixed(1)} ms` : "n/a";
      perfBar.innerHTML =
        `<b>LIVE 1×</b>` +
        `<span>t=${simTime.toFixed(2)}s</span>` +
        `<span>rAF=${rafDtMs.toFixed(1)} ms (${fpsNow.toFixed(1)} FPS)</span>` +
        `<span>GPU=${gpuTxt}</span>` +
        `<span>CPU=${cpuEma.toFixed(1)} ms</span>` +
        `<span>${canvas.width}×${canvas.height}</span>` +
        `<span>+${cam.getAGL().toFixed(2)}m AGL</span>`;
    }
    if (!hudEl.classList.contains("hidden") && (uiTick % 4 === 0 || scrubbing)) {
      if (!scrubbing) {
        scrub.value = (timeLensMode ? timeToLens(simTime) : simTime / WORLD.DURATION).toFixed(4);
      }
      timeTxt.textContent = `${simTime.toFixed(2)}s / ${WORLD.DURATION.toFixed(1)}s`;
      phaseTxt.textContent = ws.phaseLabel;
      const fpsNow = 1000 / Math.max(0.1, rafDtEma);
      telFps.textContent = `${fpsNow.toFixed(1)} FPS (rAF ${rafDtEma.toFixed(1)} ms)`;
      telGpu.textContent = renderer.timerExt ? `${renderer.gpuMsEma.toFixed(2)} ms` : "n/a";
      telCpu.textContent = `${cpuEma.toFixed(2)} ms`;
      telRes.textContent = `${canvas.width}×${canvas.height} (win ${window.innerWidth}×${window.innerHeight})`;
      telVram.textContent = `${(renderer.getTotalVramBytes() / 1e6).toFixed(1)} MB`;
      telAgl.textContent = `+${cam.getAGL().toFixed(2)} m AGL`;
      telCounts.textContent = `${renderer.particles.count.toLocaleString()} pts · ${assets.bullet.numParts} Bullet · ${renderer.valleyForest.count + renderer.heroTrees.length} trees`;
    }
  }
  requestAnimationFrame(frame);
}

boot().catch(err => {
  console.error(err);
  loaderTxt.textContent = `Error: ${err.message}`;
});
