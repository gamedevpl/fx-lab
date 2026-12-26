// Headless visual QA & regression harness for Perihelion.
// Usage:
//   node tools/perihelion-qa.mjs <output-dir> [--quick]
//   node tools/perihelion-qa.mjs --checks-only [--quick]
//
// Captures canonical views plus off-script free-flight stress poses (thermal pulse
// valley slopes, low-ridge fireball limb, morph boundary, deck height) and runs
// deterministic pixel-level regression checks alongside console/shader error checks.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const checksOnly = args.includes("--checks-only");
const quick = args.includes("--quick");
const onlyArg = args.find(a => a.startsWith("--only="));
const onlyTerms = onlyArg ? onlyArg.slice("--only=".length).split(",").filter(Boolean) : null;
const outArg = args.find(a => !a.startsWith("--"));
if (!checksOnly && !outArg) {
  throw new Error("Usage: node tools/perihelion-qa.mjs <output-dir> [--quick] [--only=id1,id2] | --checks-only");
}

const chrome =
  process.env.CHROME_PATH ||
  process.env.CHROME_BIN ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const docsRoot = fileURLToPath(new URL("../docs/", import.meta.url));
const MIME = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".mp3": "audio/mpeg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".bin": "application/octet-stream",
};

// All 20 QA shots: canonical sequence + off-script stress poses targeting real visual failure modes.
const ALL_SHOTS = [
  // Thermal pulse snow reaction (baseline vs mid-pulse vs peak)
  { id: "00_t000_ridge_pre", quick: true, q: "step=1&paused=1&t=0" },
  { id: "01_t008_ridge_flash", quick: false, q: "step=1&paused=1&t=0.08" },
  { id: "02_t0385_ridge_thermal", quick: true, q: "step=1&paused=1&t=0.385" },
  { id: "03_t075_ridge_peak", quick: false, q: "step=1&paused=1&t=0.75" },
  // Near-field cabin & road
  { id: "04_t012_cabin", quick: false, q: "step=4&paused=1&t=0.12" },
  { id: "05_t018_road", quick: false, q: "step=2&paused=1&t=0.18" },
  // Morph boundary (ridgeSky -> valleyPlume at t=2.0s)
  { id: "06_t198_ridge_pre_morph", quick: true, q: "step=1&paused=1&t=1.98" },
  { id: "07_t202_ridge_post_morph", quick: true, q: "step=1&paused=1&t=2.02" },
  // Elevated overlooks & low-ridge off-script stress poses
  { id: "08_t350_overlook", quick: true, q: "step=1&cam=free&pose=267.5257,466.9815,1189.5029,0.1830,-0.4214,57.0000&paused=1&t=3.50" },
  { id: "09_t550_overlook", quick: true, q: "step=1&cam=free&pose=267.5257,466.9815,1189.5029,0.1830,-0.4214,57.0000&paused=1&t=5.50" },
  { id: "10_t665_low_ridge_user", quick: true, q: "step=1&cam=free&pose=-109.1692,195.1209,646.7828,-0.1542,-0.2292,57.0000&paused=1&t=6.65008" },
  { id: "11_t850_deck_level", quick: false, q: "step=1&cam=free&pose=160,382,1150,0.14,-0.08,57&paused=1&t=8.50" },
  { id: "12_t950_overlook", quick: false, q: "step=1&cam=free&pose=267.5257,466.9815,1189.5029,0.1512,-0.14,57.0000&paused=1&t=9.50" },
  // Mature mushroom, ruins & 360° orbit views
  { id: "13_t1200_wide", quick: true, q: "step=1&cam=free&pose=267.5257,466.9815,1189.5029,0.1512,-0.0347,57.0000&paused=1&t=12.00" },
  { id: "14_t2500_west", quick: false, q: "step=1&cam=free&pose=-2200,720,-420,-1.40,0.12,57&paused=1&t=25.0" },
  { id: "15_t6000_ruins", quick: true, q: "step=1&cam=free&pose=35.4757,21.7094,-58.9952,0.0242,0.1125,57.0000&paused=1&t=60.0" },
  { id: "16_t6000_anvil_top", quick: false, q: "step=1&cam=free&pose=-180,6200,2600,-0.05,-0.55,57&paused=1&t=60.0" },
  { id: "17_t1500_orbit4km", quick: false, q: "step=5&paused=1&t=15.0" },
  { id: "18_t3500_orbit14km", quick: false, q: "step=6&paused=1&t=35.0" },
  { id: "19_t4500_overhead", quick: false, q: "step=7&paused=1&t=45.0" },
];

const shots = onlyTerms
  ? ALL_SHOTS.filter(s => onlyTerms.some(term => s.id.includes(term)))
  : (quick ? ALL_SHOTS.filter(s => s.quick) : ALL_SHOTS);

const server = createServer(async (req, res) => {
  try {
    const cleanUrl = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let filePath = resolve(docsRoot, "." + cleanUrl);
    const rootClean = docsRoot.replace(/\/$/, "");
    if (!filePath.startsWith(rootClean + sep) && filePath !== rootClean) {
      throw new Error("outside root");
    }
    if (cleanUrl.endsWith("/")) filePath = join(filePath, "index.html");
    res.setHeader("Content-Type", MIME[extname(filePath)] || "application/octet-stream");
    res.end(await readFile(filePath));
  } catch {
    res.writeHead(404).end();
  }
});

const tmpBase = process.env.TMPDIR || "/tmp";
const outDir = checksOnly ? await mkdtemp(join(tmpBase, "perihelion-qa-out-")) : resolve(outArg);
await mkdir(outDir, { recursive: true });
const profile = await mkdtemp(join(tmpBase, "perihelion-qa-chrome-"));

let browser;
let exiting;
const pending = new Map();

async function cleanup() {
  try {
    if (browser && browser.exitCode === null && browser.signalCode === null) {
      browser.kill("SIGTERM");
      await Promise.race([exiting, new Promise(r => setTimeout(r, 3000))]);
      if (browser.exitCode === null && browser.signalCode === null) browser.kill("SIGKILL");
    }
  } catch {}
  try { server.closeAllConnections(); server.close(); } catch {}
  try { await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch {}
  if (checksOnly) {
    try { await rm(outDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); } catch {}
  }
}

process.once("SIGINT", () => { void cleanup().finally(() => process.exit(130)); });
process.once("SIGTERM", () => { void cleanup().finally(() => process.exit(143)); });

// Pixel analysis helper executed in browser on a 2D canvas snapshot of the captured frame.
const ANALYZE_FN = `(base64Jpg, shotId) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => {
    const W = 320, H = 180;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const luma = (x, y) => {
      const i = (y * W + x) * 4;
      return (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    };
    const regionStats = (x0, y0, x1, y1) => {
      let n = 0, r = 0, g = 0, b = 0, l = 0, l2 = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 4;
          const R = d[i] / 255, G = d[i + 1] / 255, B = d[i + 2] / 255;
          const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
          r += R; g += G; b += B; l += L; l2 += L * L; n++;
        }
      }
      const meanL = l / Math.max(1, n);
      return {
        r: r / n, g: g / n, b: b / n,
        meanL,
        stdL: Math.sqrt(Math.max(0, l2 / n - meanL * meanL)),
      };
    };
    const full = regionStats(0, 0, W, H);
    const fgSnow = regionStats(Math.floor(W * 0.10), Math.floor(H * 0.68), Math.floor(W * 0.90), Math.floor(H * 0.94));
    const lowerMid = regionStats(Math.floor(W * 0.15), Math.floor(H * 0.48), Math.floor(W * 0.85), Math.floor(H * 0.72));
    const ruinsRight = regionStats(Math.floor(W * 0.45), Math.floor(H * 0.35), Math.floor(W * 0.95), Math.floor(H * 0.85));

    // Check cool-grey arc contamination inside upper fireball region (t=6.65s).
    let fireN = 0, greyArcN = 0;
    for (let y = Math.floor(H * 0.06); y < Math.floor(H * 0.44); y++) {
      for (let x = Math.floor(W * 0.18); x < Math.floor(W * 0.82); x++) {
        const i = (y * W + x) * 4;
        const R = d[i] / 255, G = d[i + 1] / 255, B = d[i + 2] / 255;
        const maxC = Math.max(R, G, B), minC = Math.min(R, G, B);
        const sat = maxC > 0.02 ? (maxC - minC) / maxC : 0;
        const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        fireN++;
        // Cool bright-grey veil painted over orange fire: low saturation & bluish-grey tint
        if (L > 0.24 && sat < 0.22 && B > R * 0.72) greyArcN++;
      }
    }

    // Check artificial straight vertical clipping seams in upper fireball band (e.g. hp=0 tangent cut).
    // Measure max fraction of vertical rows in a single column that simultaneously jump horizontally.
    let maxVertEdgeStreak = 0;
    const yStart = Math.floor(H * 0.08), yEnd = Math.floor(H * 0.46);
    const xStart = Math.floor(W * 0.14), xEnd = Math.floor(W * 0.86);
    for (let x = xStart; x < xEnd; x++) {
      let run = 0, bestRun = 0;
      for (let y = yStart; y < yEnd; y++) {
        const gx = Math.abs(luma(x + 1, y) - luma(x - 1, y));
        const gy = Math.abs(luma(x, y + 1) - luma(x, y - 1));
        // Strong predominantly horizontal gradient aligned vertically for many consecutive rows
        if (gx > 0.055 && gx > gy * 2.4) { run++; if (run > bestRun) bestRun = run; }
        else run = 0;
      }
      const frac = bestRun / (yEnd - yStart);
      if (frac > maxVertEdgeStreak) maxVertEdgeStreak = frac;
    }

    // Check isolated dark sub-pixel salt-and-pepper spikes on distant hillsides (burnt stick aliasing).
    // Use full-res image canvas for accurate 1-2px spike detection.
    const cvFull = document.createElement("canvas");
    cvFull.width = img.width; cvFull.height = img.height;
    const ctxF = cvFull.getContext("2d", { willReadFrequently: true });
    ctxF.drawImage(img, 0, 0);
    const fd = ctxF.getImageData(0, 0, img.width, img.height).data;
    const FW = img.width, FH = img.height;
    const fLuma = (x, y) => {
      const i = (y * FW + x) * 4;
      return (0.2126 * fd[i] + 0.7152 * fd[i + 1] + 0.0722 * fd[i + 2]) / 255;
    };
    let hillN = 0, spikeN = 0;
    const hy0 = Math.floor(FH * 0.48), hy1 = Math.floor(FH * 0.74);
    const hx0 = Math.floor(FW * 0.12), hx1 = Math.floor(FW * 0.88);
    for (let y = hy0; y < hy1; y += 2) {
      for (let x = hx0; x < hx1; x += 2) {
        const c = fLuma(x, y);
        const nb = 0.25 * (fLuma(x - 2, y) + fLuma(x + 2, y) + fLuma(x, y - 2) + fLuma(x, y + 2));
        hillN++;
        if (nb > 0.22 && (nb - c) > 0.14) spikeN++;
      }
    }

    // Downsampled 64x36 RGB array for fast cross-frame L1 diff checks.
    const DW = 64, DH = 36;
    const cvD = document.createElement("canvas");
    cvD.width = DW; cvD.height = DH;
    cvD.getContext("2d").drawImage(img, 0, 0, DW, DH);
    const dd = cvD.getContext("2d").getImageData(0, 0, DW, DH).data;
    const thumb = [];
    for (let i = 0; i < dd.length; i += 4) thumb.push(dd[i], dd[i + 1], dd[i + 2]);

    resolve({
      shotId,
      full,
      fgSnow,
      lowerMid,
      ruinsRight,
      greyArcFrac: greyArcN / Math.max(1, fireN),
      maxVertEdgeStreak,
      hillSpikeFrac: spikeN / Math.max(1, hillN),
      thumb,
    });
  };
  img.onerror = () => reject(new Error("Image decode failed for " + shotId));
  img.src = "data:image/jpeg;base64," + base64Jpg;
})`;

function l1RegionDiff(thumbA, thumbB, yFrac0 = 0, yFrac1 = 1) {
  const DW = 64, DH = 36;
  const y0 = Math.floor(DH * yFrac0), y1 = Math.floor(DH * yFrac1);
  let sum = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < DW; x++) {
      const i = (y * DW + x) * 3;
      sum += (Math.abs(thumbA[i] - thumbB[i]) + Math.abs(thumbA[i + 1] - thumbB[i + 1]) + Math.abs(thumbA[i + 2] - thumbB[i + 2])) / (3 * 255);
      n++;
    }
  }
  return sum / Math.max(1, n);
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;

  browser = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--mute-audio",
      "--window-size=1280,720",
      "--use-gl=angle",
      "--use-angle=metal",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  exiting = once(browser, "exit");
  exiting.then(() => {
    for (const p of pending.values()) p.reject(new Error("Chrome closed"));
  });

  let buf = "", seq = 0, session;
  const runtimeErrors = [];
  browser.stdio[4].setEncoding("utf8").on("data", chunk => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\0")) >= 0) {
      const msg = JSON.parse(buf.slice(0, idx));
      buf = buf.slice(idx + 1);
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        runtimeErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
        runtimeErrors.push(msg.params.entry.text);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        runtimeErrors.push(msg.params.args.map(a => a.value ?? a.description ?? "").join(" "));
      }
    }
  });

  const call = (method, params = {}, sid = session) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Timeout: " + method)); }, 60000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId: sid }) + "\0");
  });

  const { targetInfos } = await call("Target.getTargets", {}, undefined);
  const target = targetInfos.find(t => t.type === "page");
  ({ sessionId: session } = await call("Target.attachToTarget", { targetId: target.targetId, flatten: true }, undefined));
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Log.enable");
  await call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

  const metrics = {};
  for (const shot of shots) {
    const url = `http://127.0.0.1:${port}/perihelion/?${shot.q}`;
    await call("Page.navigate", { url });
    await new Promise(r => setTimeout(r, 1800));
    await call("Runtime.evaluate", {
      expression: `new Promise(r => {
        const settle = () => {
          // Hide all UI overlays cleanly so pixel checks inspect the pure 3D WebGL/WebGPU canvas.
          document.querySelectorAll('main > :not(canvas), body > :not(main)').forEach(el => {
            el.style.display = 'none';
          });
          let frames = 0;
          const step = () => { if (++frames >= 6) r(true); else requestAnimationFrame(step); };
          requestAnimationFrame(step);
        };
        const waitCanvas = () => {
          const c = document.querySelector('canvas');
          if (c && c.width > 0 && c.height > 0) setTimeout(settle, 450);
          else setTimeout(waitCanvas, 120);
        };
        waitCanvas();
      })`,
      awaitPromise: true,
      returnByValue: true,
    });
    const { data } = await call("Page.captureScreenshot", { format: "jpeg", quality: 92 });
    if (!checksOnly) {
      await writeFile(join(outDir, `${shot.id}.jpg`), Buffer.from(data, "base64"));
    }
    const evalRes = await call("Runtime.evaluate", {
      expression: `(${ANALYZE_FN})(${JSON.stringify(data)}, ${JSON.stringify(shot.id)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evalRes.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text);
    }
    const m = evalRes.result.value;
    metrics[shot.id] = m;
    console.log(
      `SHOT ${shot.id}: luma=${m.full.meanL.toFixed(3)} std=${m.full.stdL.toFixed(3)} ` +
      `greyArc=${m.greyArcFrac.toFixed(4)} vStreak=${m.maxVertEdgeStreak.toFixed(3)} hillSpike=${m.hillSpikeFrac.toFixed(5)}`
    );
  }

  // Deterministic QA assertions
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"} [${name}] ${detail}`);
  };

  check("zero_runtime_errors", runtimeErrors.length === 0, runtimeErrors.length ? runtimeErrors.join(" | ") : "0 errors");

  const blankShots = Object.values(metrics).filter(m => m.full.meanL < 0.015 || m.full.stdL < 0.008).map(m => m.shotId);
  check("no_blank_or_flat_frames", blankShots.length === 0, blankShots.length ? `blank: ${blankShots.join(",")}` : `all ${shots.length} frames valid`);

  if (metrics["00_t000_ridge_pre"] && metrics["02_t0385_ridge_thermal"]) {
    const pre = metrics["00_t000_ridge_pre"], mid = metrics["02_t0385_ridge_thermal"];
    const warmDelta = (mid.fgSnow.r - mid.fgSnow.b) - (pre.fgSnow.r - pre.fgSnow.b);
    const fgDiff = l1RegionDiff(pre.thumb, mid.thumb, 0.68, 0.94);
    check(
      "thermal_pulse_reacts_on_valley_snow",
      warmDelta >= 0.035 && fgDiff >= 0.06,
      `warmDelta=${warmDelta.toFixed(4)} fgDiff=${fgDiff.toFixed(4)}`
    );
  }

  if (metrics["06_t198_ridge_pre_morph"] && metrics["07_t202_ridge_post_morph"]) {
    const morphDiff = l1RegionDiff(metrics["06_t198_ridge_pre_morph"].thumb, metrics["07_t202_ridge_post_morph"].thumb, 0, 1);
    check("smooth_ridgeSky_to_valleyPlume_morph", morphDiff < 0.065, `L1(1.98s vs 2.02s)=${morphDiff.toFixed(4)}`);
  }

  if (metrics["09_t550_overlook"]) {
    const m = metrics["09_t550_overlook"];
    check(
      "overlook_t550_shock_clouds_and_no_vertical_seam",
      m.lowerMid.meanL > 0.22 && m.maxVertEdgeStreak < 0.42,
      `lowerMidLuma=${m.lowerMid.meanL.toFixed(3)} maxVertEdgeStreak=${m.maxVertEdgeStreak.toFixed(3)}`
    );
  }

  if (metrics["10_t665_low_ridge_user"]) {
    const m = metrics["10_t665_low_ridge_user"];
    check(
      "low_ridge_t665_no_grey_bowl_arc",
      m.greyArcFrac < 0.025 && m.maxVertEdgeStreak < 0.42,
      `greyArcFrac=${m.greyArcFrac.toFixed(4)} maxVertEdgeStreak=${m.maxVertEdgeStreak.toFixed(3)}`
    );
    check(
      "low_ridge_t665_no_burnt_stick_aliasing",
      m.hillSpikeFrac < 0.0018,
      `hillSpikeFrac=${m.hillSpikeFrac.toFixed(5)}`
    );
  }

  if (metrics["13_t1200_wide"]) {
    const m = metrics["13_t1200_wide"];
    check(
      "wide_t1200_no_distant_stick_speckling",
      m.hillSpikeFrac < 0.0018,
      `hillSpikeFrac=${m.hillSpikeFrac.toFixed(5)}`
    );
  }

  if (metrics["15_t6000_ruins"]) {
    const m = metrics["15_t6000_ruins"];
    check(
      "ruins_t6000_foreground_trunks_intact",
      m.ruinsRight.stdL > 0.055,
      `ruinsRightStdL=${m.ruinsRight.stdL.toFixed(4)}`
    );
  }

  const failed = checks.filter(c => !c.ok);
  const summary = {
    shots: shots.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
    metrics: Object.fromEntries(Object.entries(metrics).map(([k, { thumb, ...rest }]) => [k, rest])),
  };
  if (!checksOnly) {
    await writeFile(join(outDir, "qa-report.json"), JSON.stringify(summary, null, 2));
  }
  console.log(`SUMMARY: ${summary.passed}/${checks.length} checks passed`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  await cleanup();
}
