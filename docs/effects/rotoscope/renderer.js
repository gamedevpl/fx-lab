// Clean, zero-clutter Rotoscoping & Long-Exposure Motion Renderer (Prince of Persia, 1989).
// Used by both FX Lab #38 (interactive sandbox) and deterministic 60 fps MP4 capture.
// Pure Canvas 2D with crisp integer nearest-neighbor sprite blits & 1:1 live video overlay.

import {
  SPRITE_W,
  SPRITE_H,
  FLOOR_Y,
  RUN_VIDEO_STRIP_URI,
  JUMP_VIDEO_STRIP_URI,
  RUN_SPRITES,
  JUMP_SPRITES,
  STIFF_RUN_SPRITES,
  STIFF_JUMP_SPRITE,
} from "./sprites.js";

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutCubic(t) { return 1 - Math.pow(1 - clamp(t, 0, 1), 3); }
function easeInOut(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

function spritePixelAt(sp, x, y, flipX = false) {
  if (x < 0 || x >= SPRITE_W || y < 0 || y >= SPRITE_H) return ".";
  const sx = flipX ? (SPRITE_W - 1 - x) : x;
  const rows = sp.rows;
  if (rows.length === SPRITE_H && rows[0].length === SPRITE_W) {
    return rows[y][sx];
  }
  const ry = y - (sp.y0 || 0);
  const rx = sx - (sp.x0 || 0);
  if (ry < 0 || ry >= rows.length || rx < 0 || rx >= rows[0].length) return ".";
  return rows[ry][rx];
}

// Rasterize a 48x56 ASCII sprite grid onto an offscreen canvas with custom colors + optional 1px ink outline.
function buildSpriteCanvas(sp, { c1, c2, outline = null, flipX = false } = {}) {
  const c = document.createElement("canvas");
  c.width = SPRITE_W;
  c.height = SPRITE_H;
  const ctx = c.getContext("2d");
  const get = (x, y) => spritePixelAt(sp, x, y, flipX);

  if (outline) {
    ctx.fillStyle = outline;
    for (let y = 0; y < SPRITE_H; y++) {
      for (let x = 0; x < SPRITE_W; x++) {
        if (get(x, y) !== ".") continue;
        if (get(x - 1, y) !== "." || get(x + 1, y) !== "." || get(x, y - 1) !== "." || get(x, y + 1) !== ".") {
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }

  for (let y = 0; y < SPRITE_H; y++) {
    for (let x = 0; x < SPRITE_W; x++) {
      const ch = get(x, y);
      if (ch === "#") { ctx.fillStyle = c1; ctx.fillRect(x, y, 1, 1); }
      else if (ch === "o") { ctx.fillStyle = c2; ctx.fillRect(x, y, 1, 1); }
    }
  }
  return c;
}

// Rasterize crisp 1-pixel exterior + interior contour outline for live 1:1 rotoscope tracing on video.
function buildContourCanvas(sp, edgeCol = "#f59e0b", innerTint = null) {
  const c = document.createElement("canvas");
  c.width = SPRITE_W;
  c.height = SPRITE_H;
  const ctx = c.getContext("2d");
  const get = (x, y) => spritePixelAt(sp, x, y, false);
  for (let y = 0; y < SPRITE_H; y++) {
    for (let x = 0; x < SPRITE_W; x++) {
      const ch = get(x, y);
      if (ch === ".") continue;
      const isEdge = get(x - 1, y) === "." || get(x + 1, y) === "." || get(x, y - 1) === "." || get(x, y + 1) === ".";
      if (isEdge) {
        ctx.fillStyle = edgeCol;
        ctx.fillRect(x, y, 1, 1);
      } else if (innerTint) {
        ctx.fillStyle = innerTint;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  return c;
}

// Authentic athletic sprint rhythm (non-uniform timing for real weight transfer!)
const RUN_WEIGHTS = [0.95, 1.05, 1.00, 1.05, 0.95, 1.05, 1.00, 1.05];
const RUN_CUM = [];
{
  let acc = 0;
  const tot = RUN_WEIGHTS.reduce((a, b) => a + b, 0);
  for (const w of RUN_WEIGHTS) { acc += w / tot; RUN_CUM.push(acc); }
}
function sampleRunFrameIdx(phase01) {
  const p = ((phase01 % 1) + 1) % 1;
  for (let i = 0; i < RUN_CUM.length; i++) if (p < RUN_CUM[i]) return i;
  return 0;
}

// Wide crop across the full 1280x720 static-camera jump clip so all 11 poses separate crisply & stay 100% inside TikTok safe zone!
const JUMP_CROP = { x0: 210, y0: 14, w: 940, h: 660, floorY: 602, srcScale: 10.6 };

export function createRotoscopeRenderer(opts = {}) {
  // High-res video frames injected by MP4 harness, or fallback to compact embedded JPEG strips for FX Lab!
  const hiResRunFrames = opts.hiResRunFrames || null; // Array(8) of Image (288x336)
  const hiResRun18 = opts.hiResRun18 || null;         // Array(18) of native 24fps sprint video frames!
  const hiResJumpFull = opts.hiResJumpFull || null;   // Map/Object of frameNum -> Image (1280x720)

  const runStripImg = new Image();
  runStripImg.src = RUN_VIDEO_STRIP_URI;
  const jumpStripImg = new Image();
  jumpStripImg.src = JUMP_VIDEO_STRIP_URI;

  const HERO_PAL = { c1: "#f6f0e2", c2: "#e59a45", outline: "#0b0d14" };
  const TRACED_TRAIL_PALS = [
    { c1: "#3b2314", c2: "#2a170c" },
    { c1: "#6a3a18", c2: "#4d270e" },
    { c1: "#a65b20", c2: "#7c3f14" },
    { c1: "#d88a32", c2: "#a8611a" },
    { c1: "#f5c260", c2: "#cf872c" },
  ];
  const STIFF_TRAIL_PALS = [
    { c1: "#1c2c4a", c2: "#162238" },
    { c1: "#29446e", c2: "#1f3454" },
    { c1: "#3b6296", c2: "#2d4c75" },
    { c1: "#5888bf", c2: "#436d9c" },
    { c1: "#7fb0e3", c2: "#6090c4" },
  ];
  const ONION_HUES = [
    "#3b82f6", "#06b6d4", "#10b981", "#84cc16",
    "#eab308", "#f97316", "#ef4444", "#f6f0e2",
  ];

  const runHero = RUN_SPRITES.map(s => buildSpriteCanvas(s, HERO_PAL));
  const runTrails = TRACED_TRAIL_PALS.map(p => RUN_SPRITES.map(s => buildSpriteCanvas(s, p)));
  const runContoursDark = RUN_SPRITES.map(s => buildContourCanvas(s, "#111827", "rgba(245, 158, 11, 0.14)"));
  const runContoursAmber = RUN_SPRITES.map(s => buildContourCanvas(s, "#f59e0b", "rgba(251, 191, 36, 0.16)"));
  const runOnion = RUN_SPRITES.map((s, i) => buildSpriteCanvas(s, { c1: ONION_HUES[i], c2: ONION_HUES[i] }));

  const jumpHero = JUMP_SPRITES.map(s => buildSpriteCanvas(s, HERO_PAL));
  const jumpTrails = TRACED_TRAIL_PALS.map(p => JUMP_SPRITES.map(s => buildSpriteCanvas(s, p)));
  const jumpContoursDark = JUMP_SPRITES.map(s => buildContourCanvas(s, "#111827", "rgba(245, 158, 11, 0.15)"));

  const stiffHero = STIFF_RUN_SPRITES.map(s => buildSpriteCanvas(s, HERO_PAL));
  const stiffHeroFlip = STIFF_RUN_SPRITES.map(s => buildSpriteCanvas(s, { ...HERO_PAL, flipX: true }));
  const stiffTrails = STIFF_TRAIL_PALS.map(p => STIFF_RUN_SPRITES.map(s => buildSpriteCanvas(s, p)));
  const stiffJumpHero = buildSpriteCanvas(STIFF_JUMP_SPRITE, HERO_PAL);
  const stiffJumpHeroFlip = buildSpriteCanvas(STIFF_JUMP_SPRITE, { ...HERO_PAL, flipX: true });
  const stiffJumpTrailR = buildSpriteCanvas(STIFF_JUMP_SPRITE, { c1: "#4d78b0", c2: "#395c8a" });
  const stiffJumpTrailL = buildSpriteCanvas(STIFF_JUMP_SPRITE, { c1: "#e0565b", c2: "#b83c42", flipX: true });

  const RUN_CYCLE_SEC = 0.68; // Crisp athletic sprint cadence (~1.47 cycles/sec)
  const RUN_SPEED_SPX = 76;   // Horizontal ground travel speed in sprite-pixels/sec

  function drawStudioBg(ctx, W, H) {
    ctx.fillStyle = "#0c0f16";
    ctx.fillRect(0, 0, W, H);
    // Whisper-subtle architectural background lines (zero visual clutter)
    ctx.strokeStyle = "rgba(180, 198, 230, 0.028)";
    ctx.lineWidth = 1;
    const step = 64;
    ctx.beginPath();
    for (let x = 0; x <= W; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 0; y <= H; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();
  }

  function drawScrollingFloor(ctx, x0, x1, floorY, scrollPx, tickStep, accentCol) {
    ctx.save();
    ctx.fillStyle = "#080a10";
    ctx.fillRect(x0, floorY, x1 - x0, 2000);
    ctx.fillStyle = accentCol;
    ctx.fillRect(x0, floorY, x1 - x0, 2);
    const off = ((scrollPx % tickStep) + tickStep) % tickStep;
    ctx.strokeStyle = "rgba(160, 182, 218, 0.22)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = x0 - off; x < x1 + tickStep; x += tickStep) {
      if (x < x0 || x > x1) continue;
      ctx.moveTo(x, floorY + 2);
      ctx.lineTo(x, floorY + 10);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawSpriteAt(ctx, spriteCanvas, centerX, floorY, scale, liftSpx = 0, alpha = 1.0) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    const dw = SPRITE_W * scale;
    const dh = SPRITE_H * scale;
    const dx = Math.round(centerX - dw * 0.5);
    const dy = Math.round(floorY - (FLOOR_Y + liftSpx) * scale);
    ctx.drawImage(spriteCanvas, dx, dy, dw, dh);
    ctx.restore();
  }

  function drawRunVideoFrame(ctx, fi, dx, dy, dw, dh, alpha = 1.0) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    const hi = hiResRunFrames && hiResRunFrames[fi];
    if (hi && hi.complete && hi.naturalWidth > 0) {
      ctx.drawImage(hi, dx, dy, dw, dh);
    } else if (runStripImg.complete && runStripImg.naturalWidth > 0) {
      const fw = runStripImg.naturalWidth / 8;
      const fh = runStripImg.naturalHeight;
      ctx.drawImage(runStripImg, fi * fw, 0, fw, fh, dx, dy, dw, dh);
    }
    ctx.restore();
  }

  function drawJumpVideoFrame(ctx, fi, dx, dy, dw, dh, alpha = 1.0) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    if (jumpStripImg.complete && jumpStripImg.naturalWidth > 0) {
      const fw = jumpStripImg.naturalWidth / 11;
      const fh = jumpStripImg.naturalHeight;
      ctx.drawImage(jumpStripImg, fi * fw, 0, fw, fh, dx, dy, dw, dh);
    }
    ctx.restore();
  }

  // Draw one runner + clean chronophotography trail inside a clipped viewport (minimal bare label, zero boxes!)
  function drawLongExposureRunner(ctx, {
    clipX, clipY, clipW, clipH,
    runnerX, floorY, scale,
    time, isTraced, showCurves = true, showTrails = true,
    exposureCount = 12, dtStrobe = 0.075,
    label = null, labelColor = "#fcd34d", labelY = null,
  }) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, clipY, clipW, clipH);
    ctx.clip();

    const scrollPx = time * RUN_SPEED_SPX * scale;
    drawScrollingFloor(ctx, clipX, clipX + clipW, floorY, scrollPx, 36 * scale,
      isTraced ? "rgba(245, 166, 66, 0.52)" : "rgba(107, 164, 232, 0.44)");

    const headPts = [];
    const count = showTrails ? exposureCount : 0;
    for (let k = count; k >= 1; k--) {
      const tk = time - k * dtStrobe;
      const sx = runnerX - k * dtStrobe * RUN_SPEED_SPX * scale;
      const fade = 1.0 - k / (count + 1);
      const alpha = 0.08 + Math.pow(fade, 1.4) * 0.54;
      const palIdx = Math.min(4, Math.floor(fade * 5));

      let sp, spCanvas;
      if (isTraced) {
        const fi = sampleRunFrameIdx(tk / RUN_CYCLE_SEC);
        sp = RUN_SPRITES[fi];
        spCanvas = runTrails[palIdx][fi];
      } else {
        const ph = (((tk / RUN_CYCLE_SEC) % 1) + 1) % 1;
        const fi = Math.floor(ph * 3) % 3;
        sp = STIFF_RUN_SPRITES[fi];
        spCanvas = stiffTrails[palIdx][fi];
      }

      if (sx + SPRITE_W * scale * 0.6 >= clipX) {
        drawSpriteAt(ctx, spCanvas, sx, floorY, scale, 0, alpha);
      }
      headPts.push([sx + (sp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - sp.headY) * scale]);
    }

    let curSp, curCanvas;
    if (isTraced) {
      const fi = sampleRunFrameIdx(time / RUN_CYCLE_SEC);
      curSp = RUN_SPRITES[fi];
      curCanvas = runHero[fi];
    } else {
      const ph = (((time / RUN_CYCLE_SEC) % 1) + 1) % 1;
      const fi = Math.floor(ph * 3) % 3;
      curSp = STIFF_RUN_SPRITES[fi];
      curCanvas = stiffHero[fi];
    }
    headPts.push([runnerX + (curSp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - curSp.headY) * scale]);

    // Clean head-height line (flat blue ruler vs rolling warm sprint bob!)
    if (showCurves && showTrails && headPts.length > 2) {
      ctx.save();
      if (isTraced) {
        const avgY = headPts.reduce((a, p) => a + p[1], 0) / headPts.length;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(clipX + 12, avgY - scale * 1.4);
        ctx.lineTo(runnerX + 18, avgY - scale * 1.4);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = isTraced ? "rgba(253, 224, 71, 0.85)" : "rgba(147, 197, 253, 0.82)";
      ctx.lineWidth = Math.max(2, scale * 0.42);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      headPts.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(px, py - scale * 1.4);
        else ctx.lineTo(px, py - scale * 1.4);
      });
      ctx.stroke();
      ctx.restore();
    }

    drawSpriteAt(ctx, curCanvas, runnerX, floorY, scale, 0, 1.0);

    // Minimal clean bare typography label (NO dark boxes, NO colored bars!)
    if (label) {
      const ly = labelY ?? (clipY + 26);
      const lx = clipX + Math.round(clipW * 0.5);
      let fs = Math.round(clamp(clipW * 0.052, 13, 24));
      ctx.save();
      ctx.font = `600 ${fs}px "ProximaNovaBold", system-ui, -apple-system, sans-serif`;
      while (ctx.measureText(label).width > clipW - 24 && fs > 11) {
        fs -= 1;
        ctx.font = `600 ${fs}px "ProximaNovaBold", system-ui, -apple-system, sans-serif`;
      }
      ctx.fillStyle = labelColor;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
    ctx.restore();
  }

  // ==================== MODE 0: CLEAN SPLIT LONG EXPOSURE ====================
  function renderSplitLongExposure(ctx, W, H, state) {
    const { time, splitPos = null, showCurves = true, showTrails = true, portrait = false, lang = "en", hideLabels = false } = state;
    const effSplit = splitPos ?? (portrait ? 0.44 : 0.50);
    const sx = Math.round(W * effSplit);

    const scale = portrait
      ? Math.max(4, Math.floor(W / 215))
      : Math.max(3, Math.floor(Math.min(W, H) / 175));
    const floorY = portrait ? Math.round(H * 0.64) : Math.round(H * 0.69);
    const labelY = portrait ? Math.round(H * 0.275) : Math.round(H * 0.16);

    const leftRunnerX = portrait ? Math.round(sx * 0.74) : Math.round(sx * 0.76);
    const rightRunnerX = portrait
      ? Math.round(Math.min(W * 0.75, sx + (W * 0.84 - sx) * 0.76))
      : Math.round(sx + (W - sx) * 0.76);

    const leftLbl = hideLabels ? null : (lang === "pl" ? "3 sztywne klatki" : "3 stiff frames");
    const rightLbl = hideLabels ? null : (lang === "pl" ? "8 klatek z obrysu" : "8 traced frames");

    drawLongExposureRunner(ctx, {
      clipX: 0, clipY: 0, clipW: sx, clipH: H,
      runnerX: leftRunnerX, floorY, scale,
      time, isTraced: false, showCurves, showTrails,
      exposureCount: portrait ? 10 : 14, dtStrobe: 0.078,
      label: leftLbl, labelColor: "rgba(147, 197, 253, 0.90)", labelY,
    });

    drawLongExposureRunner(ctx, {
      clipX: sx, clipY: 0, clipW: W - sx, clipH: H,
      runnerX: rightRunnerX, floorY, scale,
      time, isTraced: true, showCurves, showTrails,
      exposureCount: portrait ? 10 : 14, dtStrobe: 0.078,
      label: rightLbl, labelColor: "rgba(253, 211, 77, 0.94)", labelY,
    });

    // Subtle thin vertical divider
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(sx, 0, 1.5, H);
  }

  // ==================== MODE 1: LIVE VIDEO ROTOSCOPING (MOVING VIDEO -> 1:1 PIXELS -> PEEL AWAY!) ====================
  // tracePhase in [0..1]:
  //   0.00 -> 0.22: Raw moving sprint video on clean bright white studio plate
  //   0.22 -> 0.52: 1:1 pixel outline + subtle 48x56 grid locking onto the moving runner every frame!
  //   0.52 -> 0.78: 2-color 46 px pixel sprite fills 1:1 directly over the moving video!
  //   0.78 -> 1.00: Clean vertical wipe peels the entire white studio video away -> pure running pixel sprite!
  function renderLiveRotoscope(ctx, W, H, state) {
    const { time, tracePhase = null, portrait = false } = state;
    const u = tracePhase !== null ? clamp(tracePhase, 0, 1) : ((time * 0.14) % 1);

    // Live sprinting animation! Cycles through all 8 real frames smoothly as we trace!
    const fi = sampleRunFrameIdx(time / RUN_CYCLE_SEC);

    // Clean peel progress (0 = full video, 1 = video completely peeled away leaving dark stage + pure sprite)
    const peelU = easeInOut(clamp((u - 0.78) / 0.18, 0, 1));
    const outlineAlpha = easeInOut(clamp((u - 0.20) / 0.10, 0, 1)) * (1 - peelU);
    const fillAlpha = easeInOut(clamp((u - 0.51) / 0.10, 0, 1));

    // Big crisp hero plate centered strictly inside TikTok safe zone with subtle continuous 60fps studio push-in!
    const baseMaxScale = portrait
      ? Math.floor(Math.min(W * 0.74 / SPRITE_W, H * 0.42 / SPRITE_H))
      : Math.floor(Math.min(W * 0.42 / SPRITE_W, H * 0.68 / SPRITE_H));
    // Continuous smooth optical push-in (1.00 -> 1.07) while tracing, then smooth settle after peel!
    const pushZoom = 1.0 + clamp(u / 0.78, 0, 1) * 0.07;
    const settleU = easeInOut(clamp((u - 0.86) / 0.14, 0, 1));
    const scale = Math.max(4, lerp(baseMaxScale * pushZoom, Math.max(5, Math.round(baseMaxScale * 0.74)), settleU));

    const plateW = Math.round(SPRITE_W * scale);
    const plateH = Math.round(SPRITE_H * scale);
    const cx = portrait ? Math.round(W * 0.44) : Math.round(W * 0.50);
    const cy = portrait ? Math.round(H * 0.47) : Math.round(H * 0.53);
    const px = Math.round(cx - plateW * 0.5);
    const py = Math.round(cy - plateH * 0.5);
    const floorY = Math.round(py + FLOOR_Y * scale);

    // Continuous 60fps scrolling ground horizon underneath (subtle while studio plate is up, crisp once peeled!)
    ctx.save();
    ctx.globalAlpha = lerp(0.32, 1.0, peelU);
    drawScrollingFloor(ctx, 0, W, floorY, time * RUN_SPEED_SPX * scale * 0.65, 36 * scale, "rgba(245, 166, 66, 0.55)");
    ctx.restore();

    // Peel curtain X: left of peelX = video removed (dark studio + pure sprite); right of peelX = live white studio video!
    const peelX = Math.round(px + plateW * peelU);

    // 1) RIGHT SIDE (UNPEELED): REAL LIVE MOVING STUDIO VIDEO + 1:1 PIXEL TRACING ON THE BODY!
    if (peelU < 0.999) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(peelX, py, px + plateW - peelX, plateH);
      ctx.clip();

      // Clean white studio backdrop plate
      ctx.fillStyle = "#f6f6f4";
      ctx.fillRect(px, py, plateW, plateH);

      // REAL MOVING VIDEO FRAME: native 18-frame 24fps video during raw playback (u < 0.22),
      // then locks cleanly to the 8 traced poses once pixel rotoscoping engages!
      if (u < 0.22 && hiResRun18 && hiResRun18.length === 18) {
        const f18 = Math.floor((((time / RUN_CYCLE_SEC) % 1) + 1) % 1 * 18) % 18;
        const img18 = hiResRun18[f18];
        if (img18 && img18.complete && img18.naturalWidth > 0) {
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(img18, px, py, plateW, plateH);
          ctx.restore();
        } else {
          drawRunVideoFrame(ctx, fi, px, py, plateW, plateH, 1.0);
        }
      } else {
        drawRunVideoFrame(ctx, fi, px, py, plateW, plateH, 1.0);
      }

      // Crisp studio tracking-camera runway markers scrolling at real sprint velocity so motion stays silky at 60 fps!
      const scrollPx = time * RUN_SPEED_SPX * scale * 0.55;
      const tickStep = 10 * scale;
      const off = ((scrollPx % tickStep) + tickStep) % tickStep;
      // Subtle vertical studio backdrop panel seams scrolling smoothly behind runner
      ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      const seamStep = 22 * scale;
      const seamOff = ((scrollPx * 0.5 % seamStep) + seamStep) % seamStep;
      for (let sx = px - seamOff; sx < px + plateW + seamStep; sx += seamStep) {
        ctx.moveTo(sx, py);
        ctx.lineTo(sx, floorY);
      }
      ctx.stroke();
      // Studio floor horizon + crisp distance track ticks
      ctx.fillStyle = "rgba(15, 23, 42, 0.06)";
      ctx.fillRect(px, floorY, plateW, py + plateH - floorY);
      ctx.fillStyle = "rgba(15, 23, 42, 0.34)";
      ctx.fillRect(px, floorY, plateW, 2.5);
      ctx.strokeStyle = "rgba(15, 23, 42, 0.36)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let tx = px - off; tx < px + plateW + tickStep; tx += tickStep) {
        ctx.moveTo(tx, floorY + 2);
        ctx.lineTo(tx, floorY + 14);
      }
      ctx.stroke();

      // Subtle 48x56 pixel grid appears softly when tracing begins
      if (outlineAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = outlineAlpha * 0.13;
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let gx = 0; gx <= SPRITE_W; gx += 2) { ctx.moveTo(px + gx * scale, py); ctx.lineTo(px + gx * scale, py + plateH); }
        for (let gy = 0; gy <= SPRITE_H; gy += 2) { ctx.moveTo(px, py + gy * scale); ctx.lineTo(px + plateW, py + gy * scale); }
        ctx.stroke();
        ctx.restore();
      }

      // 1:1 PIXEL FILL LOCKED RIGHT ON TOP OF THE MOVING VIDEO (translucent 82% so real footage stays visible right beneath!)
      if (fillAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = fillAlpha * 0.82;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(runHero[fi], px, py, plateW, plateH);
        ctx.restore();
      }

      // CRISP 1:1 PIXEL CONTOUR OUTLINE LOCKED ON THE MOVING RUNNER!
      if (outlineAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = outlineAlpha * (1.0 - fillAlpha * 0.35);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(runContoursDark[fi], px, py, plateW, plateH);
        ctx.restore();
      }

      ctx.restore();
    }

    // 2) LEFT SIDE (PEELED): PURE 46 px 2-COLOR PIXEL SPRITE SPRINTING ON CLEAN DARK STAGE!
    if (peelU > 0.001) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(px - 8, py - 8, Math.max(0, peelX - (px - 8)), plateH + 16);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(runHero[fi], px, py, plateW, plateH);
      ctx.restore();
    }

    // Clean thin vertical peel edge line ONLY while actively peeling (0.01 < peelU < 0.99)
    if (peelU > 0.01 && peelU < 0.99) {
      ctx.fillStyle = "rgba(251, 191, 36, 0.92)";
      ctx.fillRect(peelX - 1.5, py, 3, plateH);
    }
  }

  // ==================== MODE 2: CLEAN 8-FRAME ONION SKIN -> LIVE SPRINT LONG EXPOSURE ====================
  function renderOnionAndRun(ctx, W, H, state) {
    const { time, phaseU = null, onionOnly = false, showCurves = true, portrait = false } = state;
    const showOnion = onionOnly || (phaseU !== null && phaseU < 0.52);

    const scale = portrait
      ? Math.max(4, Math.floor(W / 190)) // ~5x
      : Math.max(4, Math.floor(Math.min(W, H) / 165)); // ~6x
    const floorY = portrait ? Math.round(H * 0.64) : Math.round(H * 0.68);

    if (showOnion) {
      const localU = onionOnly ? clamp(((time * 0.36) % 1.0), 0, 1) : clamp(phaseU / 0.52, 0, 1);
      const floatPos = clamp(localU * 8.0, 0.001, 7.999);
      const curIdx = Math.floor(floatPos);
      const subU = floatPos - curIdx;
      const visibleFrames = curIdx + 1;

      const marginX = portrait ? 78 : Math.round(W * 0.13);
      const spanW = portrait ? (W * 0.84 - marginX * 1.45) : (W - marginX * 2);
      const startX = portrait ? Math.round(W * 0.11) : marginX;

      drawScrollingFloor(ctx, 0, W, floorY, time * 85, 36 * scale, "rgba(245, 166, 66, 0.50)");

      const headPts = [];
      for (let i = 0; i < visibleFrames; i++) {
        const targetX = startX + (spanW * i) / 7;
        const prevX = i > 0 ? (startX + (spanW * (i - 1)) / 7) : (targetX - spanW * 0.08);
        const isLast = i === visibleFrames - 1;
        const glide = isLast ? easeOutCubic(subU) : 1.0;
        const fx = lerp(prevX, targetX, glide);

        // Brief soft ghost of the real studio video frame behind each newly stamped pose!
        if (isLast && subU < 0.55) {
          const vAlpha = (1 - subU / 0.55) * 0.42;
          const dw = SPRITE_W * scale;
          const dh = SPRITE_H * scale;
          drawRunVideoFrame(ctx, i, Math.round(fx - dw * 0.5), Math.round(floorY - FLOOR_Y * scale), dw, dh, vAlpha);
        }

        const alpha = isLast ? lerp(0.55, 1.0, glide) : (0.30 + (i / 8) * 0.44);
        drawSpriteAt(ctx, isLast ? runHero[i] : runOnion[i], fx, floorY, scale, 0, alpha);

        const sp = RUN_SPRITES[i];
        headPts.push([fx + (sp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - sp.headY) * scale - scale * 1.5]);

        // Minimal bare frame number 1..8 right under the floor line (zero boxes!)
        ctx.save();
        ctx.font = `600 ${portrait ? 20 : 15}px "SF Mono", ui-monospace, monospace`;
        ctx.fillStyle = isLast ? "#fcd34d" : "rgba(180, 198, 224, 0.48)";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(String(i + 1), targetX, floorY + 14);
        ctx.restore();
      }

      if (showCurves && headPts.length >= 2) {
        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.82)";
        ctx.lineWidth = 2.5;
        ctx.lineJoin = "round";
        ctx.beginPath();
        headPts.forEach(([px, py], i) => i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py));
        ctx.stroke();
        ctx.restore();
      }
    } else {
      const runnerX = portrait ? Math.round(W * 0.67) : Math.round(W * 0.74);
      drawLongExposureRunner(ctx, {
        clipX: 0, clipY: 0, clipW: W, clipH: H,
        runnerX, floorY, scale,
        time, isTraced: true, showCurves, showTrails: true,
        exposureCount: portrait ? 13 : 17, dtStrobe: 0.068,
        label: null,
      });
    }
  }

  // ==================== MODE 3: 11-FRAME RUNNING JUMP (LIVE VIDEO -> MID-AIR PEEL -> COMMITTED ARC + STIFF INSET) ====================
  // ju in [0..1]:
  //   0.00 -> 0.16: approach sprint (video frames j035..j051)
  //   0.16 -> 0.74: 11-frame running broad jump (j053..j099), exact real static-camera coordinates!
  //                 Video visible on approach & takeoff (ju: 0..0.36), peels cleanly away mid-flight (0.36..0.52)!
  //   0.74 -> 1.00: deep crouch landing (j099) + subtle pixel dust + stiff mid-air U-turn inset!
  function evalTracedJumpPose(ju) {
    if (ju < 0.16) {
      const p = ju / 0.16;
      const fi = sampleRunFrameIdx(p * 0.9);
      const srcCx = lerp(405, JUMP_SPRITES[0].srcCx, p);
      return {
        kind: "run", fi,
        srcCx, liftPx: 0,
        videoFrame: Math.round(lerp(35, 51, p) / 2) * 2 + 1, // odd frames 35..51
        sprite: RUN_SPRITES[fi],
        heroCanvas: runHero[fi],
        contourCanvas: runContoursDark[fi],
        trailFn: (pi) => runTrails[pi][fi],
      };
    }
    if (ju < 0.74) {
      const jp = (ju - 0.16) / 0.58; // 0..1 across all 11 jump frames!
      const fFloat = jp * 10.999;
      const fIdx = Math.min(10, Math.floor(fFloat));
      const sp = JUMP_SPRITES[fIdx];
      // Exact 1:1 lock between video frame and traced pixel pose (zero horizontal or limb drift!)
      return {
        kind: "jump", fi: fIdx,
        srcCx: sp.srcCx,
        liftPx: sp.liftPx,
        videoFrame: sp.frame,
        sprite: sp,
        heroCanvas: jumpHero[fIdx],
        contourCanvas: jumpContoursDark[fIdx],
        trailFn: (pi) => jumpTrails[pi][fIdx],
      };
    }
    const lp = (ju - 0.74) / 0.26;
    const sp = JUMP_SPRITES[10];
    return {
      kind: "land", fi: 10,
      srcCx: sp.srcCx + easeOutCubic(lp) * 8,
      liftPx: 0,
      videoFrame: 99,
      sprite: sp,
      heroCanvas: jumpHero[10],
      contourCanvas: jumpContoursDark[10],
      trailFn: (pi) => jumpTrails[pi][10],
    };
  }

  function renderRunningJump(ctx, W, H, state) {
    const { time, jumpProgress = null, showCurves = true, portrait = false, lang = "en" } = state;
    const ju = jumpProgress !== null ? clamp(jumpProgress, 0, 1) : ((time % 4.4) / 4.4);

    // Map the real studio jump crop [x: 320..980, y: 14..650] cleanly onto our stage so video & pixel sprite align 1:1!
    const stageLeft = portrait ? 28 : Math.round(W * 0.06);
    const stageRight = portrait ? Math.round(W * 0.85) : Math.round(W * 0.94);
    const stageW = stageRight - stageLeft;
    const floorY = portrait ? Math.round(H * 0.69) : Math.round(H * 0.76);

    // Exact uniform pixel ratio mapping source pixels -> screen pixels, with smooth constant-speed 60fps camera tracking!
    const videoScale = Math.min(stageW / JUMP_CROP.w, (floorY - (portrait ? H * 0.26 : H * 0.12)) / (JUMP_CROP.floorY - JUMP_CROP.y0));
    const scale = videoScale * JUMP_CROP.srcScale; // Exact 1:1 sprite pixel scale matching the studio jump video!!
    const camPanX = lerp(stageW * 0.06, -stageW * 0.06, ju);

    const mapSrcX = (sx) => stageLeft + (stageW - JUMP_CROP.w * videoScale) * 0.5 + (sx - JUMP_CROP.x0) * videoScale + camPanX;
    const videoDrawX = mapSrcX(0);
    const videoDrawY = floorY - JUMP_CROP.floorY * videoScale;
    const videoDrawW = 1280 * videoScale;
    const videoDrawH = 720 * videoScale;

    // Exact chasm edges aligned directly between real takeoff toe-off (x=572) and real landing foot (x=762)!
    const gapL = Math.round(mapSrcX(572));
    const gapR = Math.round(mapSrcX(762));

    // Mid-air video peel: full studio jump video during approach & launch (0..0.34), smoothly fades away mid-air (0.34..0.52)!
    const videoAlpha = 1.0 - easeInOut(clamp((ju - 0.34) / 0.18, 0, 1));
    const darkAlpha = 1.0 - videoAlpha;

    // 1) DARK CHASM & STONE LEDGES (underneath — revealed seamlessly as white studio video fades away mid-flight!)
    ctx.save();
    ctx.fillStyle = "#06080d";
    ctx.fillRect(gapL, floorY, gapR - gapL, H - floorY);
    for (const [lx, lw] of [[0, gapL], [gapR, W - gapR]]) {
      ctx.fillStyle = "#141925";
      ctx.fillRect(lx, floorY, lw, H - floorY);
      ctx.fillStyle = "rgba(245, 166, 66, 0.82)";
      ctx.fillRect(lx, floorY, lw, 2.5);
    }
    ctx.fillStyle = "rgba(245, 166, 66, 0.36)";
    ctx.fillRect(gapL - 1.5, floorY, 1.5, 90);
    ctx.fillRect(gapR, floorY, 1.5, 90);
    ctx.restore();

    const cur = evalTracedJumpPose(ju);
    const curX = mapSrcX(cur.srcCx);

    // 2) LIVE REAL MOVING STUDIO JUMP VIDEO (1:1 aligned to the jumping pixel sprite!)
    if (videoAlpha > 0.01) {
      const clipX0 = Math.round(mapSrcX(JUMP_CROP.x0));
      const clipY0 = Math.round(floorY - (JUMP_CROP.floorY - JUMP_CROP.y0) * videoScale);
      const clipW = Math.round(JUMP_CROP.w * videoScale);
      const clipH = Math.round(JUMP_CROP.h * videoScale);
      ctx.save();
      ctx.globalAlpha = videoAlpha;
      ctx.beginPath();
      ctx.rect(clipX0, clipY0, clipW, clipH);
      ctx.clip();
      ctx.fillStyle = "#f4f4f2";
      ctx.fillRect(clipX0, clipY0, clipW, clipH);

      const fullImg = hiResJumpFull && (hiResJumpFull[cur.videoFrame] || hiResJumpFull[Math.min(103, Math.max(29, cur.videoFrame))]);
      if (fullImg && fullImg.complete && fullImg.naturalWidth > 0) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(fullImg, videoDrawX, videoDrawY, videoDrawW, videoDrawH);
      } else if (cur.kind !== "run") {
        // Fallback in FX Lab browser sandbox: draw aligned embedded jump strip frame 1:1 right behind the sprite!
        const dw = SPRITE_W * scale;
        const dh = SPRITE_H * scale;
        drawJumpVideoFrame(ctx, cur.fi, Math.round(curX - dw * 0.5), Math.round(floorY - (FLOOR_Y + cur.liftPx) * scale), dw, dh, 1.0);
      }
      ctx.restore();
    }

    // 3) CHRONOPHOTOGRAPHY JUMP ARCH TRAILS (clean airy strobe spacing so each airborne pose reads clearly!)
    const headArc = [];
    const curFrameIdx = cur.kind === "run" ? -1 : cur.fi;
    for (let fi = 0; fi < curFrameIdx; fi++) {
      const sp = JUMP_SPRITES[fi];
      const px = mapSrcX(sp.srcCx);
      headArc.push([px + (sp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - sp.headY + sp.liftPx) * scale]);
      // Show clean spaced key poses (every 2nd frame + immediate predecessor) so trail stays airy, never muddy!
      if (fi % 2 === 0 || fi === curFrameIdx - 1) {
        const fade = (fi + 1) / Math.max(curFrameIdx + 1, 1);
        const alpha = (0.14 + Math.pow(fade, 1.35) * 0.42) * Math.max(0.12, darkAlpha);
        const palIdx = Math.min(4, Math.floor(fade * 5));
        drawSpriteAt(ctx, jumpTrails[palIdx][fi], px, floorY, scale, sp.liftPx, alpha);
      }
    }
    if (cur.kind !== "run") {
      headArc.push([curX + (cur.sprite.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - cur.sprite.headY + cur.liftPx) * scale]);
    }

    if (showCurves && headArc.length >= 2 && darkAlpha > 0.05) {
      // Gentle 1-pass smoothing of the discrete head polyline so the parabolic trajectory reads smoothly
      const sm = headArc.map((p, i) => {
        if (i === 0 || i === headArc.length - 1) return p;
        return [
          headArc[i - 1][0] * 0.25 + p[0] * 0.5 + headArc[i + 1][0] * 0.25,
          headArc[i - 1][1] * 0.25 + p[1] * 0.5 + headArc[i + 1][1] * 0.25,
        ];
      });
      ctx.save();
      ctx.globalAlpha = darkAlpha * 0.88;
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = Math.max(2, scale * 0.42);
      ctx.lineJoin = "round";
      ctx.beginPath();
      sm.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y - scale) : ctx.lineTo(x, y - scale));
      ctx.stroke();
      ctx.restore();
    }

    // 4) FOREGROUND 1:1 PIXEL SPRITE LOCKING DIRECTLY ONTO THE JUMPING BODY!
    // Outline locks on during takeoff (ju 0.08..0.32), solid sprite fills cleanly (ju 0.16..1.0)!
    const spriteAlpha = easeInOut(clamp((ju - 0.10) / 0.14, 0, 1));
    if (spriteAlpha > 0.01) {
      // Slightly translucent while video is still visible underneath so 1:1 match is unmistakable, 100% solid once peeled!
      const effA = lerp(spriteAlpha * 0.84, 1.0, darkAlpha);
      drawSpriteAt(ctx, cur.heroCanvas, curX, floorY, scale, cur.liftPx, effA);
      if (videoAlpha > 0.1) {
        drawSpriteAt(ctx, cur.contourCanvas, curX, floorY, scale, cur.liftPx, videoAlpha * spriteAlpha * 0.7);
      }
    }

    // 5) SUBTLE PIXEL DUST PUFF ON CROUCH LANDING (ju >= 0.72 -> clean, zero orbs/shockwaves!)
    if (ju >= 0.72) {
      const dp = clamp((ju - 0.72) / 0.28, 0, 1);
      ctx.save();
      for (let i = 0; i < 12; i++) {
        const ang = -Math.PI * (0.08 + (i / 11) * 0.84);
        const spd = (18 + (i % 4) * 14) * scale * 0.28;
        const dx = Math.cos(ang) * spd * easeOutCubic(dp) + (i - 5.5) * 4;
        const dy = Math.sin(ang) * spd * easeOutCubic(dp) * 0.6 + dp * dp * 10;
        const sz = Math.max(3, Math.round((1 - dp * 0.5) * scale * 1.1));
        ctx.fillStyle = `rgba(240, 224, 184, ${(1 - dp * 0.9) * 0.78})`;
        ctx.fillRect(Math.round(curX + dx), Math.round(floorY - 3 + dy - sz), sz, sz);
      }
      ctx.restore();
    }

    // 6) MINIMALIST CORNER INSET: STIFF 3-FRAME SPRITE REVERSING 180° IN MID-AIR (appears cleanly right as video peels!)
    const pipAlpha = easeInOut(clamp((ju - 0.48) / 0.10, 0, 1));
    if (pipAlpha > 0.01) {
      const pipW = portrait ? Math.round(W * 0.39) : Math.round(W * (W < 960 ? 0.34 : 0.25));
      const pipH = Math.round(pipW * 0.58);
      const pipX = portrait ? Math.round(W * 0.44) : Math.round(W - pipW - W * 0.045);
      const pipY = portrait ? Math.round(H * 0.235) : Math.round(H * 0.13);
      const pipScale = Math.max(1.5, Math.min(3.5, Math.floor((pipH - 30) / 56) || 1.5));
      const pipFloorY = pipY + Math.round(pipH * 0.84);

      ctx.save();
      ctx.globalAlpha = pipAlpha;
      ctx.fillStyle = "rgba(10, 13, 20, 0.92)";
      ctx.fillRect(pipX, pipY, pipW, pipH);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pipX, pipY, pipW, pipH);

      ctx.save();
      ctx.beginPath();
      ctx.rect(pipX + 2, pipY + 2, pipW - 4, pipH - 4);
      ctx.clip();

      const pGapL = pipX + Math.round(pipW * 0.42);
      const pGapR = pipX + Math.round(pipW * 0.78);
      ctx.fillStyle = "#1a2030";
      ctx.fillRect(pipX, pipFloorY, pGapL - pipX, pipH);
      ctx.fillRect(pGapR, pipFloorY, pipX + pipW - pGapR, pipH);
      ctx.fillStyle = "rgba(147, 197, 253, 0.65)";
      ctx.fillRect(pipX, pipFloorY, pGapL - pipX, 1.5);
      ctx.fillRect(pGapR, pipFloorY, pipX + pipW - pGapR, 1.5);

      // Re-timed stiff U-turn so the mid-air 180° reversal happens visibly right during ju 0.50..0.95!
      const pu = clamp((ju - 0.38) / 0.62, 0, 1);
      function evalStiffPip(u) {
        if (u < 0.14) return { x: lerp(0.14, 0.38, u / 0.14), lift: 0, flip: false, air: false, fi: Math.floor((u / 0.14) * 3) % 3 };
        if (u < 0.46) {
          const p = (u - 0.14) / 0.32;
          return { x: lerp(0.38, 0.64, p), lift: Math.sin(p * Math.PI * 0.5) * 18, flip: false, air: true, fi: 0 };
        }
        if (u < 0.78) {
          const p = (u - 0.46) / 0.32;
          return { x: lerp(0.64, 0.26, p), lift: Math.cos(p * Math.PI * 0.5) * 18, flip: true, air: true, fi: 0 };
        }
        const p = (u - 0.78) / 0.22;
        return { x: lerp(0.26, 0.10, p), lift: 0, flip: true, air: false, fi: Math.floor(p * 4) % 3 };
      }

      const pipPts = [];
      for (let k = 0; k < 14; k++) {
        const su = (k / 14) * pu;
        if (pu - su < 0.025) continue;
        const sp = evalStiffPip(su);
        const sx = pipX + sp.x * pipW;
        const img = sp.air ? (sp.flip ? stiffJumpTrailL : stiffJumpTrailR) : stiffTrails[3][sp.fi];
        drawSpriteAt(ctx, img, sx, pipFloorY, pipScale, sp.lift, 0.12 + (su / Math.max(pu, 0.001)) * 0.42);
        pipPts.push([sx, pipFloorY - (FLOOR_Y - 12 + sp.lift) * pipScale, sp.flip]);
      }
      const curPip = evalStiffPip(pu);
      const curPipX = pipX + curPip.x * pipW;
      pipPts.push([curPipX, pipFloorY - (FLOOR_Y - 12 + curPip.lift) * pipScale, curPip.flip]);
      if (pipPts.length >= 2) {
        ctx.lineWidth = 1.5;
        for (let i = 1; i < pipPts.length; i++) {
          ctx.strokeStyle = pipPts[i][2] ? "#f87171" : "#60a5fa";
          ctx.beginPath(); ctx.moveTo(pipPts[i - 1][0], pipPts[i - 1][1]); ctx.lineTo(pipPts[i][0], pipPts[i][1]); ctx.stroke();
        }
      }
      const curPipImg = curPip.air
        ? (curPip.flip ? stiffJumpHeroFlip : stiffJumpHero)
        : (curPip.flip ? stiffHeroFlip[curPip.fi] : stiffHero[curPip.fi]);
      drawSpriteAt(ctx, curPipImg, curPipX, pipFloorY, pipScale, curPip.lift, 1.0);

      // Minimal bare text inside inset (NO giant flashing red header box!)
      const pipLbl = curPip.flip
        ? (lang === "pl" ? "sztywny · zawraca w locie" : "stiff · turns mid-air")
        : (lang === "pl" ? "sztywny · 3 klatki" : "stiff · 3 frames");
      let pFs = portrait ? 17 : 12;
      ctx.font = `600 ${pFs}px "ProximaNovaBold", system-ui, sans-serif`;
      while (ctx.measureText(pipLbl).width > pipW - 20 && pFs > 9) {
        pFs -= 1;
        ctx.font = `600 ${pFs}px "ProximaNovaBold", system-ui, sans-serif`;
      }
      ctx.fillStyle = curPip.flip ? "#fca5a5" : "rgba(203, 213, 225, 0.80)";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(pipLbl, pipX + 10, pipY + 8);
      ctx.restore();
      ctx.restore();
    }
  }

  return {
    render(ctx, W, H, state) {
      drawStudioBg(ctx, W, H);
      const mode = state.mode ?? 0;
      const r = state.stageRect;
      if (r && r.w > 200 && r.h > 180) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.translate(r.x, r.y);
        if (mode === 0) renderSplitLongExposure(ctx, r.w, r.h, state);
        else if (mode === 1) renderLiveRotoscope(ctx, r.w, r.h, state);
        else if (mode === 2) renderOnionAndRun(ctx, r.w, r.h, state);
        else renderRunningJump(ctx, r.w, r.h, state);
        ctx.restore();
      } else {
        if (mode === 0) renderSplitLongExposure(ctx, W, H, state);
        else if (mode === 1) renderLiveRotoscope(ctx, W, H, state);
        else if (mode === 2) renderOnionAndRun(ctx, W, H, state);
        else renderRunningJump(ctx, W, H, state);
      }
    },
  };
}
