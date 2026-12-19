#!/usr/bin/env node
// Captures exact untouched Round 1 (or Round 2) frames at the exact review timestamps
// and Free-Cam diagnostic poses for strict apples-to-apples Before vs After comparisons.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SLICE_DIR = path.resolve(__dirname, "..");
const CHROME = process.env.CHROME_PATH || "chromium";

const tag = process.argv[2] || "before";
const CHECKS_BASE = process.env.CHECKS_DIR || path.join(SLICE_DIR, "captures", "checks");
const OUT_DIR = path.join(CHECKS_BASE, tag);
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  ".html": "text/html", ".js": "application/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".bin": "application/octet-stream",
};

function lookAtAngles(pos, target) {
  const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
  const horiz = Math.hypot(dx, dz) || 1e-6;
  // Camera getForward = [-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch)]
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, horiz);
  return [yaw, pitch];
}

async function main() {
  const srv = http.createServer((req, res) => {
    const p = path.join(SLICE_DIR, (req.url || "/").split("?")[0].replace(/^\/+/, "") || "capture.html");
    if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;

  const dbgPort = 9410 + Math.floor(Math.random() * 200);
  const ud = `/tmp/v3-slice-base-${process.pid}-${Date.now()}`;
  fs.mkdirSync(ud, { recursive: true });
  const proc = spawn(CHROME, [
    `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${ud}`,
    "--window-size=1280,720", "--use-gl=angle", "--use-angle=metal",
    "--ignore-gpu-blocklist", "--hide-scrollbars", "about:blank",
  ], { stdio: "ignore" });

  let wsUrl;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 150));
    try {
      const l = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
      if (l[0]?.webSocketDebuggerUrl) { wsUrl = l[0].webSocketDebuggerUrl; break; }
    } catch {}
  }
  const ws = new WebSocket(wsUrl);
  await new Promise(r => ws.onopen = r);
  let id = 1;
  const pend = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
  };
  const cdp = (m, p = {}) => new Promise(r => { const i = id++; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const evalJS = async (expr) => (await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;

  try {
    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await cdp("Page.navigate", { url: `http://127.0.0.1:${port}/capture.html?hud=0&paused=1&scale=1` });
    for (let i = 0; i < 120; i++) {
      await new Promise(r => setTimeout(r, 150));
      if (await evalJS("Boolean(window.__slice && window.__slice.ready)")) break;
    }

    const shots = [
      // Exact 6 timestamps from FXLab-v3-slice-droga.jpg + 6.40s approaching wave!
      { name: "road_01_120.png", t: 1.20, cam: "ground" },
      { name: "road_02_357.png", t: 3.57, cam: "ground" },
      { name: "road_03_640.png", t: 6.40, cam: "ground" },
      { name: "road_04_733.png", t: 7.33, cam: "ground" },
      { name: "road_05_833.png", t: 8.33, cam: "ground" },
      { name: "road_06_967.png", t: 9.67, cam: "ground" },
      { name: "road_07_1480.png", t: 14.80, cam: "ground" },
      // Overlook timestamps from FXLab-v3-slice-las.jpg
      { name: "overlook_01_120.png", t: 1.20, cam: "overlook" },
      { name: "overlook_02_640.png", t: 6.40, cam: "overlook" },
      { name: "overlook_03_1450.png", t: 14.50, cam: "overlook" },
      // Exact 3 Free-Cam Wave Diagnostic poses from FXLab-v3-slice-fala.jpg (t=5.54s, target=[20,5,-380], FOV=64)
      { name: "wave_diag_1.png", t: 5.54, free: [[160, 80, -380], ...lookAtAngles([160, 80, -380], [20, 5, -380]), 64] },
      { name: "wave_diag_2.png", t: 5.54, free: [[270, 132, -365], ...lookAtAngles([270, 132, -365], [20, 5, -380]), 64] },
      { name: "wave_diag_3.png", t: 5.54, free: [[100, 133, -250], ...lookAtAngles([100, 133, -250], [20, 5, -380]), 64] },
      // Exact BTR side diagnostic from FXLab-v3-slice-BTR.jpg (t=14.80s, [-2,21.6,-30] -> [6.72,21.5,-35.1], FOV=34)
      { name: "btr_side_1480.png", t: 14.80, free: [[-2, 21.6, -30], ...lookAtAngles([-2, 21.6, -30], [6.72, 21.5, -35.1]), 34] },
    ];

    for (const s of shots) {
      if (s.free) {
        await evalJS(`window.__slice.setFreePose(${JSON.stringify(s.free[0])}, ${s.free[1]}, ${s.free[2]}, ${s.free[3]})`);
        await evalJS(`window.__slice.renderAt(${s.t}, null, 8)`);
      } else {
        await evalJS(`window.__slice.renderAt(${s.t}, "${s.cam}", 8)`);
      }
      const { data } = await cdp("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(OUT_DIR, s.name), Buffer.from(data, "base64"));
    }
    console.log(`SNAPSHOTS_OK (${tag}): ${shots.length} frames -> ${OUT_DIR}`);
  } finally {
    ws.close(); proc.kill("SIGKILL"); srv.close();
    await new Promise(r => setTimeout(r, 150));
    fs.rmSync(ud, { recursive: true, force: true });
  }
}

main().catch(e => { console.error(e); process.exit(1); });
