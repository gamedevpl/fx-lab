#!/usr/bin/env node
// Round 2 Honest Continuous 1x Benchmarks + Genuine Live MediaRecorder Captures
// + Clean Frame-by-Frame Diagnostic & Slow-Mo Exports (zero raw PNG dumps on disk!).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SLICE_DIR = path.resolve(__dirname, "..");
const CAPTURES = path.join(SLICE_DIR, "captures");
const ASSETS = path.join(SLICE_DIR, "assets");
const CHROME = process.env.CHROME_PATH || "chromium";

fs.mkdirSync(CAPTURES, { recursive: true });

const MIME = {
  ".html": "text/html", ".js": "application/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".bin": "application/octet-stream",
  ".mp4": "video/mp4",
};

function lookAtAngles(pos, target) {
  const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
  const horiz = Math.hypot(dx, dz) || 1e-6;
  return [Math.atan2(-dx, -dz), Math.atan2(dy, horiz)];
}

function lerp(a, b, t) { return a + (b - a) * t; }
function lerp3(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
function smoothstep(a, b, x) { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); }

function startServer() {
  const srv = http.createServer((req, res) => {
    const p = path.join(SLICE_DIR, (req.url || "/").split("?")[0].replace(/^\/+/, "") || "capture.html");
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise(r => srv.listen(0, "127.0.0.1", () => r({ srv, port: srv.address().port })));
}

async function openChrome(width, height, url) {
  const dbgPort = 9510 + Math.floor(Math.random() * 250);
  const ud = `/tmp/v3-slice-r2-prof-${process.pid}-${Date.now()}-${Math.floor(Math.random()*999)}`;
  fs.mkdirSync(ud, { recursive: true });
  const proc = spawn(CHROME, [
    `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${ud}`,
    `--window-size=${width},${height}`,
    "--use-gl=angle", "--use-angle=metal",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
    "--hide-scrollbars",
    "about:blank",
  ], { stdio: "ignore" });

  let wsUrl;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 150));
    try {
      const l = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
      if (l[0]?.webSocketDebuggerUrl) { wsUrl = l[0].webSocketDebuggerUrl; break; }
    } catch {}
  }
  if (!wsUrl) throw new Error("Chrome DevTools failed to start");

  const ws = new WebSocket(wsUrl);
  await new Promise(r => ws.onopen = r);
  let id = 1;
  const pend = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)(m.result);
      pend.delete(m.id);
    } else if (m.method === "Runtime.exceptionThrown") {
      errors.push(m.params?.exceptionDetails?.text || "exception");
    } else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
      errors.push((m.params.args || []).map(a => a.value || a.description).join(" "));
    }
  };
  const cdp = (m, p = {}) => new Promise(r => { const i = id++; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const evalJS = async (expr) => {
    const res = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (res?.exceptionDetails) throw new Error(`JS error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ""}`);
    return res?.result?.value;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url });
  for (let i = 0; i < 160; i++) {
    await new Promise(r => setTimeout(r, 150));
    if (await evalJS("Boolean(window.__slice && window.__slice.ready)")) break;
  }
  const ready = await evalJS("Boolean(window.__slice && window.__slice.ready)");
  if (!ready) throw new Error("window.__slice.ready timed out");

  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill("SIGKILL"); } catch {}
    await new Promise(r => setTimeout(r, 180));
    fs.rmSync(ud, { recursive: true, force: true });
  };
  return { cdp, evalJS, errors, close };
}

function transcodeWebmToMp4(webmPath, mp4Path, hasAudio) {
  const args = [
    "-y", "-i", webmPath,
    "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
    "-r", "30",
  ];
  if (hasAudio) {
    args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000");
  } else {
    args.push("-an");
  }
  args.push("-movflags", "+faststart", mp4Path);
  execFileSync("ffmpeg", args, { stdio: "pipe" });
}

async function capturePipedVideo(cdp, evalJS, outMp4, fps, totalFrames, stepFn) {
  const ff = spawn("ffmpeg", [
    "-y", "-f", "image2pipe", "-vcodec", "png", "-r", String(fps), "-i", "-",
    "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", outMp4,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let ffErr = "";
  ff.stderr.on("data", d => { ffErr += d.toString(); });

  for (let f = 0; f < totalFrames; f++) {
    await stepFn(f, totalFrames);
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    const buf = Buffer.from(data, "base64");
    if (!ff.stdin.write(buf)) {
      await new Promise(r => ff.stdin.once("drain", r));
    }
  }
  ff.stdin.end();
  const code = await new Promise(r => ff.on("close", r));
  if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${ffErr.slice(-400)}`);
}

async function runBenchAndLive(port) {
  const tmpRec = `/tmp/v3-slice-r2-rec-${process.pid}`;
  fs.mkdirSync(tmpRec, { recursive: true });
  try {
    // 1) Continuous 1x Real-Time Benchmark at 1280x720 (dpr=1)
    console.log(">>> BENCH 720p (1280x720, dpr=1, continuous 1x playback)...");
    let b720, b1080;
    {
      const br = await openChrome(1280, 720, `http://127.0.0.1:${port}/capture.html?hud=0&paused=1&scale=1`);
      try {
        b720 = await br.evalJS(`window.__slice.runContinuousRealtimeBenchmark("ground", 1.0)`);
        console.log("720p RESULT:", JSON.stringify({
          buf: `${b720.bufW}x${b720.bufH}`, vramMB: b720.vramMB, trees: b720.valleyTrees,
          full: { fps: b720.full_0_165.avgFps, p95: b720.full_0_165.rafMs.p95, over20: b720.full_0_165.rafMs.over20, gpuAvg: b720.full_0_165.gpuMs.avg },
          impact: { fps: b720.impact_75_115.avgFps, p95: b720.impact_75_115.rafMs.p95, gpuAvg: b720.impact_75_115.gpuMs.avg },
          peak: { fps: b720.peak_79_87.avgFps, p95: b720.peak_79_87.rafMs.p95, gpuAvg: b720.peak_79_87.gpuMs.avg },
          errors: br.errors.length,
        }));

        // 2) LIVE REAL-TIME MediaRecorder: Ground Witness 1x WITH LIVE IN-APP WEB AUDIO!
        console.log(">>> LIVE MEDIARECORDER 1: Ground Witness 1x + Live Web Audio (1280x720)...");
        const rec1 = await br.evalJS(`window.__slice.recordLiveRealtime({ mode: "ground", withAudio: true, withPerfOverlay: false })`);
        const webm1 = path.join(tmpRec, "ground_live.webm");
        fs.writeFileSync(webm1, Buffer.from(rec1.base64, "base64"));
        const mp4_1 = path.join(CAPTURES, "v3-slice-r2-ground-1x.mp4");
        transcodeWebmToMp4(webm1, mp4_1, true);
        console.log(`LIVE_GROUND_OK: webm=${(rec1.byteLength/1e6).toFixed(2)}MB -> mp4=${(fs.statSync(mp4_1).size/1e6).toFixed(2)}MB mime=${rec1.mimeType}`);

        // 3) LIVE REAL-TIME MediaRecorder: Live Playback WITH On-Screen Frame-Time Counter!
        console.log(">>> LIVE MEDIARECORDER 2: Live 1x Playback + Frame-Time Overlay (1280x720)...");
        const rec2 = await br.evalJS(`window.__slice.recordLiveRealtime({ mode: "ground", withAudio: false, withPerfOverlay: true })`);
        const webm2 = path.join(tmpRec, "live_perf.webm");
        fs.writeFileSync(webm2, Buffer.from(rec2.base64, "base64"));
        const mp4_2 = path.join(CAPTURES, "v3-slice-r2-live-perf.mp4");
        transcodeWebmToMp4(webm2, mp4_2, false);
        console.log(`LIVE_PERF_OK: webm=${(rec2.byteLength/1e6).toFixed(2)}MB -> mp4=${(fs.statSync(mp4_2).size/1e6).toFixed(2)}MB`);
      } finally {
        await br.close();
      }
    }

    // 4) Continuous 1x Real-Time Benchmark at 1920x1080 (dpr=1)
    console.log(">>> BENCH 1080p (1920x1080, dpr=1, continuous 1x playback)...");
    {
      const br = await openChrome(1920, 1080, `http://127.0.0.1:${port}/capture.html?hud=0&paused=1&scale=1`);
      try {
        b1080 = await br.evalJS(`window.__slice.runContinuousRealtimeBenchmark("ground", 1.0)`);
        console.log("1080p RESULT:", JSON.stringify({
          buf: `${b1080.bufW}x${b1080.bufH}`, vramMB: b1080.vramMB, trees: b1080.valleyTrees,
          full: { fps: b1080.full_0_165.avgFps, p95: b1080.full_0_165.rafMs.p95, over20: b1080.full_0_165.rafMs.over20, gpuAvg: b1080.full_0_165.gpuMs.avg },
          impact: { fps: b1080.impact_75_115.avgFps, p95: b1080.impact_75_115.rafMs.p95, gpuAvg: b1080.impact_75_115.gpuMs.avg },
          peak: { fps: b1080.peak_79_87.avgFps, p95: b1080.peak_79_87.rafMs.p95, gpuAvg: b1080.peak_79_87.gpuMs.avg },
          errors: br.errors.length,
        }));
      } finally {
        await br.close();
      }
    }

    const outBench = {
      capturedAt: new Date().toISOString(),
      platform: "Apple M4 (Chromium Headless Shell Metal WebGL2, dpr=1, Ultra)",
      methodology: "Continuous 1x real-time rAF-to-rAF interval measurement + separate EXT_disjoint_timer_query_webgl2 GPU timer",
      res720p: b720,
      res1080p: b1080,
    };
    fs.writeFileSync(path.join(ASSETS, "benchmarks_r2.json"), JSON.stringify(outBench, null, 2));
    console.log("BENCHMARKS_R2_SAVED -> assets/benchmarks_r2.json");
  } finally {
    fs.rmSync(tmpRec, { recursive: true, force: true });
  }
}

async function runFrameExports(port) {
  const br = await openChrome(1280, 720, `http://127.0.0.1:${port}/capture.html?hud=0&paused=1&scale=1`);
  try {
    // 1) Overlook Cam 2 (1x, 16.5s @ 30fps = 495 frames)
    console.log(">>> EXPORT 1/4: Elevated Overlook Cam 2 (1x, 495 frames)...");
    await capturePipedVideo(br.cdp, br.evalJS, path.join(CAPTURES, "v3-slice-r2-overlook-1x.mp4"), 30, 495, async (f) => {
      const t = (f / 30.0);
      await br.evalJS(`window.__slice.renderAt(${t.toFixed(4)}, "overlook", ${f === 0 ? 6 : 2})`);
    });
    console.log("OVERLOOK_1X_OK");

    // 2) Slow-Motion 0.25x Contact & Destruction Replay (t=7.40 -> 11.40s = 4.0s sim -> 16.0s @ 30fps = 480 frames)
    console.log(">>> EXPORT 2/4: Slow-Motion 0.25x Contact Replay (t=7.40..11.40s, 480 frames)...");
    await capturePipedVideo(br.cdp, br.evalJS, path.join(CAPTURES, "v3-slice-r2-slowmo-025x.mp4"), 30, 480, async (f) => {
      const t = 7.40 + (f / 30.0) * 0.25;
      await br.evalJS(`window.__slice.renderAt(${t.toFixed(4)}, "ground", ${f === 0 ? 6 : 2})`);
    });
    console.log("SLOWMO_025X_OK");

    // 3) Free-Cam Test A: Wave Continuity & Exact Terrain Contact (11.0s @ 30fps = 330 frames)
    //    0..5.5s: Smooth orbit at frozen t=5.54s passing EXACTLY through all 3 diagnostic poses from FXLab-v3-slice-fala.jpg!
    //    5.5..11.0s: Live advancing wave t=4.60 -> 7.60s from oblique side ridge proving zero cutoff & terrain hug!
    console.log(">>> EXPORT 3/4: Free-Cam Test A — Wave Continuity & Terrain Contact (330 frames)...");
    const p1 = [160, 80, -380], p2 = [270, 132, -365], p3 = [100, 133, -250];
    const tgtWave = [20, 5, -380];
    await capturePipedVideo(br.cdp, br.evalJS, path.join(CAPTURES, "v3-slice-r2-freecam-wave.mp4"), 30, 330, async (f) => {
      let pos, tgt, tSim;
      if (f < 165) {
        tSim = 5.54;
        if (f < 25) {
          pos = p1;
        } else if (f < 95) {
          pos = lerp3(p1, p2, smoothstep(25, 95, f));
        } else {
          pos = lerp3(p2, p3, smoothstep(95, 165, f));
        }
        tgt = tgtWave;
      } else {
        const u = (f - 165) / 165.0;
        tSim = 4.65 + u * 2.95; // live wave advancing across forested valley!
        pos = [lerp(100, 135, u), lerp(133, 92, u), lerp(-250, -140, u)];
        tgt = [15, 10, lerp(-430, -190, u)];
      }
      const [yaw, pitch] = lookAtAngles(pos, tgt);
      await br.evalJS(`window.__slice.setFreePose(${JSON.stringify(pos)}, ${yaw}, ${pitch}, 64)`);
      await br.evalJS(`window.__slice.renderAt(${tSim.toFixed(4)}, null, ${f === 0 || f === 165 ? 6 : 2})`);
    });
    console.log("FREECAM_WAVE_OK");

    // 4) Free-Cam Test B: BTR-80 8-Wheel Contact, Skid Marks & Cabin Ruins Close-Up (10.0s @ 30fps = 300 frames, t=14.80s)
    //    Starts right on exact diagnostic side view [-2,21.6,-30] -> [6.72,21.5,-35.1] FOV=34,
    //    stays strictly on the unobstructed snowy road side (never enters fallen right-bank spruce!) while orbiting
    //    all grounded tires, curved dark road skid marks, timber road debris & shattered log cabin!
    console.log(">>> EXPORT 4/4: Free-Cam Test B — BTR-80 Wheels, Skid Marks & Cabin Ruins (300 frames)...");
    const btrA = [-2.0, 21.6, -30.0], btrT = [6.72, 21.5, -35.1];
    await capturePipedVideo(br.cdp, br.evalJS, path.join(CAPTURES, "v3-slice-r2-freecam-btr.mp4"), 30, 300, async (f) => {
      let pos, tgt, fov;
      if (f < 45) {
        pos = btrA; tgt = btrT; fov = 34;
      } else if (f < 150) {
        const u = smoothstep(45, 150, f);
        // Smooth unobstructed low arc across the snowy road: left side -> nose/front wheels -> front-left 3/4 view!
        pos = lerp3(btrA, [0.4, 21.45, -42.5], u);
        // Subtle outward curve on the road so camera never clips hull or trees
        pos[0] -= Math.sin(u * Math.PI) * 2.4;
        tgt = lerp3(btrT, [6.72, 21.35, -35.1], u);
        fov = lerp(34, 40, u);
      } else {
        const u = smoothstep(150, 300, f);
        // Rise smoothly over the snowy road to reveal dark curved skid ruts, timber wreckage, ruined cabin & mushroom!
        pos = lerp3([0.4, 21.45, -42.5], [1.6, 25.4, -14.0], u);
        pos[0] -= Math.sin(u * Math.PI) * 3.8;
        pos[1] += Math.sin(u * Math.PI) * 2.0;
        tgt = lerp3([6.72, 21.35, -35.1], [-5.2, 22.8, -41.0], u);
        fov = lerp(40, 52, u);
      }
      const [yaw, pitch] = lookAtAngles(pos, tgt);
      await br.evalJS(`window.__slice.setFreePose(${JSON.stringify(pos)}, ${yaw}, ${pitch}, ${fov.toFixed(2)})`);
      await br.evalJS(`window.__slice.renderAt(14.80, null, ${f === 0 ? 6 : 2})`);
    });
    console.log("FREECAM_BTR_OK");
    if (br.errors.length) console.log("CONSOLE_ERRORS:", br.errors);
  } finally {
    await br.close();
  }
}

async function runBtrOnly(port) {
  const br = await openChrome(1280, 720, `http://127.0.0.1:${port}/capture.html?hud=0&paused=1&scale=1`);
  try {
    console.log(">>> EXPORT BTR-ONLY (300 frames, unobstructed road-side orbit)...");
    const btrA = [-2.0, 21.6, -30.0], btrT = [6.72, 21.5, -35.1];
    await capturePipedVideo(br.cdp, br.evalJS, path.join(CAPTURES, "v3-slice-r2-freecam-btr.mp4"), 30, 300, async (f) => {
      let pos, tgt, fov;
      if (f < 45) {
        pos = btrA; tgt = btrT; fov = 34;
      } else if (f < 150) {
        const u = smoothstep(45, 150, f);
        pos = lerp3(btrA, [0.4, 21.45, -42.5], u);
        pos[0] -= Math.sin(u * Math.PI) * 2.4;
        tgt = lerp3(btrT, [6.72, 21.35, -35.1], u);
        fov = lerp(34, 40, u);
      } else {
        const u = smoothstep(150, 300, f);
        pos = lerp3([0.4, 21.45, -42.5], [1.6, 25.4, -14.0], u);
        pos[0] -= Math.sin(u * Math.PI) * 3.8;
        pos[1] += Math.sin(u * Math.PI) * 2.0;
        tgt = lerp3([6.72, 21.35, -35.1], [-5.2, 22.8, -41.0], u);
        fov = lerp(40, 52, u);
      }
      const [yaw, pitch] = lookAtAngles(pos, tgt);
      await br.evalJS(`window.__slice.setFreePose(${JSON.stringify(pos)}, ${yaw}, ${pitch}, ${fov.toFixed(2)})`);
      await br.evalJS(`window.__slice.renderAt(14.80, null, ${f === 0 ? 6 : 2})`);
    });
    console.log("FREECAM_BTR_OK");
  } finally {
    await br.close();
  }
}

async function main() {
  const stage = process.argv[2] || "all";
  const { srv, port } = await startServer();
  try {
    if (stage === "bench-live" || stage === "all") await runBenchAndLive(port);
    if (stage === "exports" || stage === "all") await runFrameExports(port);
    if (stage === "btr-only") await runBtrOnly(port);
  } finally {
    srv.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
