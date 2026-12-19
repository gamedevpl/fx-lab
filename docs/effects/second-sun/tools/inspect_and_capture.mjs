#!/usr/bin/env node
// Headless Chrome (Metal WebGL2) live visual inspector, honest benchmarker,
// and direct zero-disk-waste video capturer for Tactical Nuke v3 Vertical Slice.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SLICE_DIR = path.resolve(__dirname, "..");
const CHECKS_DIR = process.env.CHECKS_DIR || path.join(SLICE_DIR, "captures", "checks");
const CAPTURES_DIR = path.join(SLICE_DIR, "captures");
const CHROME = process.env.CHROME_PATH || "chromium";

const args = Object.fromEntries(
  process.argv.slice(2).map(a => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v === undefined ? "1" : v];
  })
);
const MODE = args.mode || "inspect";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js":   "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png":  "image/png",
  ".jpg":  "image/jpeg",
  ".bin":  "application/octet-stream",
  ".mp4":  "video/mp4",
};

function startServer(rootDir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "capture.html" : urlPath.replace(/^\/+/, "");
      const fp = path.join(rootDir, rel);
      if (!fp.startsWith(rootDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404); res.end("Not found"); return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({ srv, port: addr.port });
    });
  });
}

async function launchChrome(w, h) {
  const dbgPort = 9222 + Math.floor(Math.random() * 400);
  const userData = `/tmp/v3-slice-chrome-${process.pid}-${Date.now()}`;
  fs.mkdirSync(userData, { recursive: true });
  const proc = spawn(CHROME, [
    `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${userData}`,
    `--window-size=${w},${h}`,
    "--use-gl=angle",
    "--use-angle=metal",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--hide-scrollbars",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  // Wait for CDP endpoint
  let wsUrl = null;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 150));
    try {
      const res = await fetch(`http://127.0.0.1:${dbgPort}/json/list`);
      const list = await res.json();
      const page = list.find(t => t.type === "page");
      if (page && page.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
  }
  if (!wsUrl) throw new Error("Failed to connect to headless Chrome CDP");

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let nextId = 1;
  const pending = new Map();
  const consoleLogs = [];
  const pageErrors = [];

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method === "Runtime.consoleAPICalled") {
      const txt = (msg.params.args || []).map(a => a.value ?? a.description ?? "").join(" ");
      consoleLogs.push(`[${msg.params.type}] ${txt}`);
      if (msg.params.type === "error") pageErrors.push(txt);
    } else if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      pageErrors.push(`EXCEPTION: ${d.text} ${d.exception?.description || ""}`);
    }
  };

  const cdp = (method, params = {}) => new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: w, height: h, deviceScaleFactor: 1, mobile: false,
  });

  const evalJS = async (expr) => {
    const r = await cdp("Runtime.evaluate", {
      expression: expr, awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`JS Eval Error: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ""}`);
    }
    return r.result?.value;
  };

  const close = () => {
    try { ws.close(); } catch {}
    try { proc.kill("SIGKILL"); } catch {}
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  };

  return { cdp, evalJS, consoleLogs, pageErrors, close };
}

async function openSlice(chrome, port, query = "hud=0&paused=1&scale=1") {
  await chrome.cdp("Page.navigate", { url: `http://127.0.0.1:${port}/capture.html?${query}` });
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 150));
    const ready = await chrome.evalJS("Boolean(window.__slice && window.__slice.ready)");
    if (ready) return;
    if (chrome.pageErrors.length) {
      throw new Error("Page errors during boot:\n" + chrome.pageErrors.join("\n"));
    }
  }
  throw new Error("Timed out waiting for window.__slice.ready");
}

async function capturePng(chrome, outPath) {
  const { data } = await chrome.cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(outPath, Buffer.from(data, "base64"));
}

async function recordVideo(chrome, outMp4, frames, fps, stepFn, audioWav = null) {
  fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  const ffArgs = [
    "-y",
    "-f", "image2pipe", "-vcodec", "mjpeg", "-r", String(fps), "-i", "-",
  ];
  if (audioWav) {
    ffArgs.push("-i", audioWav, "-c:a", "aac", "-b:a", "192k", "-shortest");
  }
  ffArgs.push(
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "17",
    "-movflags", "+faststart",
    outMp4
  );

  const ff = spawn("ffmpeg", ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
  let ffErr = "";
  ff.stderr.on("data", d => { ffErr += d.toString(); });

  for (let f = 0; f < frames; f++) {
    await stepFn(f);
    const { data } = await chrome.cdp("Page.captureScreenshot", { format: "jpeg", quality: 94 });
    const buf = Buffer.from(data, "base64");
    if (!ff.stdin.write(buf)) {
      await new Promise(r => ff.stdin.once("drain", r));
    }
    if ((f + 1) % 60 === 0 || f === frames - 1) {
      process.stdout.write(`  [${path.basename(outMp4)}] ${f + 1}/${frames} frames\n`);
    }
  }
  ff.stdin.end();
  await new Promise((res, rej) => {
    ff.on("close", code => code === 0 ? res() : rej(new Error(`ffmpeg exit ${code}:\n${ffErr.slice(-600)}`)));
  });
}

async function main() {
  fs.mkdirSync(CHECKS_DIR, { recursive: true });
  const { srv, port } = await startServer(SLICE_DIR);
  let chrome = null;
  try {
    if (MODE === "inspect") {
      chrome = await launchChrome(1280, 720);
      await openSlice(chrome, port);

      const shots = [
        { name: "01_phase1_calm.png",        t: 1.20, cam: "ground" },
        { name: "02_phase2_flash.png",       t: 3.10, cam: "ground" },
        { name: "03_phase3_wilson.png",      t: 4.90, cam: "ground" },
        { name: "04_phase3_shockwall.png",   t: 7.35, cam: "ground" },
        { name: "05_phase4_impact.png",      t: 8.20, cam: "ground" },
        { name: "06_phase4_clearing.png",    t: 9.75, cam: "ground" },
        { name: "07_phase5_aftermath.png",   t: 14.80, cam: "ground" },
        { name: "08_cam2_overlook.png",      t: 14.50, cam: "overlook" },
        { name: "09_freecam_cabin_hit.png",  t: 8.38, cam: "free", free: [[-3.5, 24.4, -22.0], 0.56, -0.02, 46] },
      ];

      const report = [];
      for (const s of shots) {
        let info;
        if (s.free) {
          await chrome.evalJS(`window.__slice.setFreePose(${JSON.stringify(s.free[0])}, ${s.free[1]}, ${s.free[2]}, ${s.free[3]})`);
          info = await chrome.evalJS(`window.__slice.renderAt(${s.t}, null, 8)`);
        } else {
          info = await chrome.evalJS(`window.__slice.renderAt(${s.t}, "${s.cam}", 8)`);
        }
        const outP = path.join(CHECKS_DIR, s.name);
        await capturePng(chrome, outP);
        report.push({ shot: s.name, ...info });
        console.log(`SHOT ${s.name}: t=${info.t.toFixed(2)}s cam=${info.mode} AGL=+${info.camAGL.toFixed(2)}m exp=${info.exposure.toFixed(2)} buf=${info.bufW}x${info.bufH}`);
      }

      if (chrome.pageErrors.length) {
        console.error("PAGE_ERRORS:", chrome.pageErrors);
        process.exitCode = 1;
      } else {
        console.log("INSPECT_OK: 0 console/page errors!");
      }
    } else if (MODE === "bench") {
      const results = {};
      for (const [label, w, h] of [["1280x720", 1280, 720], ["1920x1080", 1920, 1080]]) {
        chrome = await launchChrome(w, h);
        await openSlice(chrome, port);
        // Full timeline benchmark (165 frames covering 0..16.5s @ 0.1s step + worst-case Phase 4 impact!)
        const full = await chrome.evalJS(`window.__slice.runLiveBenchmark(0.0, 180, 16.5/180, "ground")`);
        const impact = await chrome.evalJS(`window.__slice.runLiveBenchmark(7.5, 110, 4.0/110, "ground")`);
        results[label] = { fullSequence: full, phase4WorstCase: impact };
        console.log(`BENCH ${label} (buf ${full.bufW}x${full.bufH}): full=${full.avgFps} FPS (p95=${full.wallMs.p95}ms, gpu=${full.gpuMs.avg}ms, cpu=${full.cpuMs.avg}ms) | impact=${impact.avgFps} FPS (p95=${impact.wallMs.p95}ms, gpu=${impact.gpuMs.avg}ms) VRAM=${full.vramMB}MB AGL=+${full.camAGL}m`);
        chrome.close();
        chrome = null;
      }
      fs.writeFileSync(path.join(SLICE_DIR, "assets", "benchmarks.json"), JSON.stringify(results, null, 2));
      console.log("BENCH_SAVED: assets/benchmarks.json");
    } else if (MODE === "videos") {
      fs.mkdirSync(CAPTURES_DIR, { recursive: true });
      chrome = await launchChrome(1280, 720);
      await openSlice(chrome, port);

      const audioWav = args.audio || null;

      // Video 1: Real-time 1x (16.5s @ 30fps = 495 frames, Camera 1 Ground Witness + synced spatial audio!)
      await chrome.evalJS(`window.__slice.setCamera("ground")`);
      await recordVideo(chrome, path.join(CAPTURES_DIR, "v3-slice-realtime-1x.mp4"), 495, 30, async (f) => {
        const t = (f / 494) * 16.5;
        await chrome.evalJS(`window.__slice.stepCaptureFrame(${t.toFixed(4)}, "ground")`);
      }, audioWav);

      // Video 2: 0.25x Slow-Motion Destruction Focus (16.0s @ 30fps = 480 frames covering t=7.55 -> 11.55s!)
      await chrome.evalJS(`window.__slice.setCamera("ground")`);
      await recordVideo(chrome, path.join(CAPTURES_DIR, "v3-slice-slowmo-025x.mp4"), 480, 30, async (f) => {
        const t = 7.55 + (f / 479) * 4.0;
        await chrome.evalJS(`window.__slice.stepCaptureFrame(${t.toFixed(4)}, "ground")`);
      });

      // Video 3: Camera 2 Elevated Flank Overlook of the exact same event (16.5s @ 30fps = 495 frames!)
      await chrome.evalJS(`window.__slice.setCamera("overlook")`);
      await recordVideo(chrome, path.join(CAPTURES_DIR, "v3-slice-cam2-overlook.mp4"), 495, 30, async (f) => {
        const t = (f / 494) * 16.5;
        await chrome.evalJS(`window.__slice.stepCaptureFrame(${t.toFixed(4)}, "overlook")`);
      });

      console.log("ALL_3_VIDEOS_CAPTURED_OK");
    }
  } finally {
    if (chrome) chrome.close();
    srv.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
