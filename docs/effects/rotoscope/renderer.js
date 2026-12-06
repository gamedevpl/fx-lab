// Unified Full-Bleed Rotoscoping & Long-Exposure Motion Renderer (FX Lab #38 — Prince of Persia, 1989).
// Step 1: Stacked parallel tracks (Top: 3 stiff frames | Bottom: 8 traced sprint); Split wipes Raw Sprites | Long Exposure.
// Step 2: Clean live rotoscoping lightbox; Split wipes Raw Sprint Video | 46 px Pixel Sprite.
// Step 3: All 8 poses always visible; Split wipes 8 Video Frames | 8 Traced Pixel Sprites.
// Step 4: 11-frame running jump; Split turns the amber divider into a live Mid-Air Cancel Line (stiff reverses at line, 11-frame commits straight through!).

import {
  SPRITE_W,
  SPRITE_H,
  FLOOR_Y,
  RUN_VIDEO_STRIP_URI,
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
  if (rows.length === SPRITE_H && rows[0].length === SPRITE_W) return rows[y][sx];
  const ry = y - (sp.y0 || 0);
  const rx = sx - (sp.x0 || 0);
  if (ry < 0 || ry >= rows.length || rx < 0 || rx >= rows[0].length) return ".";
  return rows[ry][rx];
}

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

function buildContourCanvas(sp, edgeCol = "#111827", innerTint = null) {
  const c = document.createElement("canvas");
  c.width = SPRITE_W;
  c.height = SPRITE_H;
  const ctx = c.getContext("2d");
  const get = (x, y) => spritePixelAt(sp, x, y, false);
  for (let y = 0; y < SPRITE_H; y++) {
    for (let x = 0; x < SPRITE_W; x++) {
      if (get(x, y) === ".") continue;
      const isEdge = get(x - 1, y) === "." || get(x + 1, y) === "." || get(x, y - 1) === "." || get(x, y + 1) === ".";
      if (isEdge) { ctx.fillStyle = edgeCol; ctx.fillRect(x, y, 1, 1); }
      else if (innerTint) { ctx.fillStyle = innerTint; ctx.fillRect(x, y, 1, 1); }
    }
  }
  return c;
}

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

export function createRotoscopeRenderer() {
  const runStripImg = new Image();
  runStripImg.src = RUN_VIDEO_STRIP_URI;

  const HERO_PAL = { c1: "#f6f0e2", c2: "#e59a45", outline: "#0b0d14" };
  const TRACED_TRAIL_PALS = [
    { c1: "#3b2314", c2: "#2a170c" },
    { c1: "#6a3a18", c2: "#4d270e" },
    { c1: "#a65b20", c2: "#7c3f14" },
    { c1: "#d88a32", c2: "#a8611a" },
    { c1: "#f5c260", c2: "#cf872c" },
  ];
  const STIFF_TRAIL_PALS = [
    { c1: "#1f3254", c2: "#172540" },
    { c1: "#2f4e7e", c2: "#233c61" },
    { c1: "#4571ad", c2: "#345787" },
    { c1: "#6294d1", c2: "#4975ab" },
    { c1: "#8abcf0", c2: "#679ad1" },
  ];
  const ONION_HUES = [
    "#3b82f6", "#06b6d4", "#10b981", "#84cc16",
    "#eab308", "#f97316", "#ef4444", "#f6f0e2",
  ];

  const runHero = RUN_SPRITES.map(s => buildSpriteCanvas(s, HERO_PAL));
  const runTrails = TRACED_TRAIL_PALS.map(p => RUN_SPRITES.map(s => buildSpriteCanvas(s, p)));
  const runContoursDark = RUN_SPRITES.map(s => buildContourCanvas(s, "#111827", "rgba(245, 158, 11, 0.14)"));
  const runOnion = RUN_SPRITES.map((s, i) => buildSpriteCanvas(s, { c1: ONION_HUES[i], c2: ONION_HUES[i] }));

  const jumpHero = JUMP_SPRITES.map(s => buildSpriteCanvas(s, HERO_PAL));
  const jumpTrails = TRACED_TRAIL_PALS.map(p => JUMP_SPRITES.map(s => buildSpriteCanvas(s, p)));

  const stiffHero = STIFF_RUN_SPRITES.map(s => buildSpriteCanvas(s, HERO_PAL));
  const stiffHeroFlip = STIFF_RUN_SPRITES.map(s => buildSpriteCanvas(s, { ...HERO_PAL, flipX: true }));
  const stiffTrails = STIFF_TRAIL_PALS.map(p => STIFF_RUN_SPRITES.map(s => buildSpriteCanvas(s, p)));
  const stiffJumpHero = buildSpriteCanvas(STIFF_JUMP_SPRITE, HERO_PAL);
  const stiffJumpHeroFlip = buildSpriteCanvas(STIFF_JUMP_SPRITE, { ...HERO_PAL, flipX: true });
  const stiffJumpTrailR = buildSpriteCanvas(STIFF_JUMP_SPRITE, { c1: "#5888bf", c2: "#436d9c" });
  const stiffJumpTrailL = buildSpriteCanvas(STIFF_JUMP_SPRITE, { c1: "#e0565b", c2: "#b83c42", flipX: true });

  const RUN_CYCLE_SEC = 0.68;
  const RUN_SPEED_SPX = 76;

  function drawStudioBg(ctx, W, H) {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#0b0e15");
    bg.addColorStop(0.68, "#101521");
    bg.addColorStop(1, "#080a10");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(180, 200, 232, 0.032)";
    ctx.lineWidth = 1;
    const step = 64;
    ctx.beginPath();
    for (let x = 0; x <= W; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 0; y <= H; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();
  }

  function drawFloorLine(ctx, W, floorY, scrollPx, tickStep, accentCol, fillBelowH = 0, gapL = null, gapR = null) {
    ctx.save();
    const slabs = (gapL !== null && gapR !== null) ? [[0, gapL], [gapR, W - gapR]] : [[0, W]];
    if (fillBelowH > 0) {
      if (gapL !== null && gapR !== null) {
        ctx.fillStyle = "#04060a";
        ctx.fillRect(gapL, floorY, gapR - gapL, fillBelowH);
      }
      for (const [x0, lw] of slabs) {
        if (lw <= 0) continue;
        ctx.fillStyle = "#0b0f18";
        ctx.fillRect(x0, floorY, lw, fillBelowH);
        ctx.strokeStyle = "rgba(140, 165, 205, 0.065)";
        ctx.lineWidth = 1;
        for (let by = floorY + 26; by < floorY + fillBelowH; by += 26) {
          ctx.beginPath(); ctx.moveTo(x0, by); ctx.lineTo(x0 + lw, by); ctx.stroke();
        }
      }
    }
    for (const [x0, lw] of slabs) {
      if (lw <= 0) continue;
      ctx.fillStyle = accentCol;
      ctx.fillRect(x0, floorY, lw, 2);
    }
    if (gapL !== null && gapR !== null) {
      ctx.fillStyle = accentCol;
      ctx.globalAlpha = 0.45;
      ctx.fillRect(gapL - 1.5, floorY, 1.5, Math.min(84, fillBelowH || 84));
      ctx.fillRect(gapR, floorY, 1.5, Math.min(84, fillBelowH || 84));
      ctx.globalAlpha = 1;
    } else if (tickStep > 0) {
      const off = ((scrollPx % tickStep) + tickStep) % tickStep;
      ctx.strokeStyle = "rgba(160, 184, 222, 0.24)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = -off; x < W + tickStep; x += tickStep) {
        ctx.moveTo(x, floorY + 2);
        ctx.lineTo(x, floorY + 10);
      }
      ctx.stroke();
    }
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
    if (!runStripImg.complete || runStripImg.naturalWidth === 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    const fw = runStripImg.naturalWidth / 8;
    const fh = runStripImg.naturalHeight;
    ctx.drawImage(runStripImg, fi * fw, 0, fw, fh, dx, dy, dw, dh);
    ctx.restore();
  }

  function getStageMetrics(W, H, state) {
    const portrait = H > W * 1.15;
    const floorY = portrait ? Math.round(H * 0.62) : Math.round(H * 0.68);
    const safeLeft = state.safeLeft || 0;
    const usableW = Math.max(320, W - safeLeft);
    const focusX = Math.round(safeLeft + usableW * 0.50);
    const scale = portrait
      ? Math.max(3, Math.floor(W / 145))
      : Math.max(3, Math.min(4.5, Math.floor(Math.min(usableW / 170, H / 165))));
    return { portrait, floorY, safeLeft, usableW, focusX, scale };
  }

  // Draw one clean runner lane with optional Long-Exposure trail behind heroX!
  function drawRunnerTrack(ctx, {
    W, floorY, scale, time, heroX, isTraced,
    showExposure = true, showCurves = true, exposureCount = 12,
    label = null, labelX = 0, fillBelowH = 0,
  }) {
    const scrollPx = time * RUN_SPEED_SPX * scale;
    const accent = isTraced ? "rgba(245, 166, 66, 0.62)" : "rgba(107, 164, 232, 0.55)";
    drawFloorLine(ctx, W, floorY, scrollPx, 36 * scale, accent, fillBelowH);

    const dtStrobe = 0.072;
    const headPts = [];
    if (showExposure) {
      for (let k = exposureCount; k >= 1; k--) {
        const tk = time - k * dtStrobe;
        const sx = heroX - k * dtStrobe * RUN_SPEED_SPX * scale;
        const fade = 1.0 - k / (exposureCount + 1);
        const alpha = 0.10 + Math.pow(fade, 1.4) * 0.54;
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
        drawSpriteAt(ctx, spCanvas, sx, floorY, scale, 0, alpha);
        headPts.push([sx + (sp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - sp.headY) * scale]);
      }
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
    headPts.push([heroX + (curSp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - curSp.headY) * scale]);

    if (showExposure && showCurves && headPts.length >= 2) {
      ctx.save();
      if (isTraced) {
        const avgY = headPts.reduce((a, p) => a + p[1], 0) / headPts.length;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(headPts[0][0] - 10, avgY - scale * 1.4);
        ctx.lineTo(heroX + 14, avgY - scale * 1.4);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = isTraced ? "rgba(253, 224, 71, 0.90)" : "rgba(147, 197, 253, 0.88)";
      ctx.lineWidth = Math.max(2, scale * 0.45);
      ctx.lineJoin = "round";
      ctx.beginPath();
      headPts.forEach(([px, py], i) => i === 0 ? ctx.moveTo(px, py - scale * 1.4) : ctx.lineTo(px, py - scale * 1.4));
      ctx.stroke();
      ctx.restore();
    }

    drawSpriteAt(ctx, curCanvas, heroX, floorY, scale, 0, 1.0);

    // Clean bare track label right above the trail (no ugly dark chrome boxes!)
    if (label) {
      ctx.save();
      ctx.font = `700 ${Math.round(clamp(scale * 3.8, 12, 16))}px "SF Mono", ui-monospace, monospace`;
      ctx.fillStyle = isTraced ? "rgba(253, 211, 77, 0.90)" : "rgba(147, 197, 253, 0.88)";
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(label, labelX, floorY - (FLOOR_Y - 3) * scale);
      ctx.restore();
    }
  }

  // ==================== STEP 1: STACKED PARALLEL LONG EXPOSURE (TOP: 3 STIFF | BOTTOM: 8 TRACED) ====================
  // Both runners stay aligned at the EXACT same X & speed directly above/below each other!
  // Split: OFF -> Full Long Exposure on both tracks.
  // Split: ON  -> Left of amber divider = RAW SPRITES (no trails), Right = LONG EXPOSURE (trails + head curves)!
  function renderStep1LongExposure(ctx, W, H, state) {
    const { time, wipeX = null, showCurves = true, lang = "en" } = state;
    const { portrait, safeLeft, usableW } = getStageMetrics(W, H, state);

    const compact = !portrait && H < 520;
    const trackScale = portrait
      ? Math.max(3, Math.floor(Math.min(W / 125, H / 260)))
      : (compact ? 2.5 : Math.max(3, Math.min(4, Math.floor(Math.min(usableW / 175, H / 185)))));

    const topFloorY = portrait ? Math.round(H * 0.39) : (compact ? Math.round(H * 0.43) : Math.round(H * 0.40));
    const botFloorY = portrait ? Math.round(H * 0.69) : (compact ? Math.round(H * 0.86) : Math.round(H * 0.76));
    const heroX = portrait
      ? Math.round(W * 0.76)
      : Math.round(safeLeft + usableW * 0.74);
    const labelX = portrait ? 24 : Math.round(safeLeft + usableW * 0.08);
    const count = portrait ? 10 : 14;

    const topLbl = lang === "pl" ? "3 SZTYWNE KLATKI · PŁASKI GRZEBIEŃ" : "3 STIFF FRAMES · FLAT COMB";
    const botLbl = lang === "pl" ? "8 KLATEK Z OBRYSU · FALA I CIĘŻAR" : "8 TRACED FRAMES · ARCS & WEIGHT";

    const drawBothTracks = (showExposure) => {
      drawRunnerTrack(ctx, {
        W, floorY: topFloorY, scale: trackScale, time, heroX,
        isTraced: false, showExposure, showCurves, exposureCount: count,
        label: topLbl, labelX, fillBelowH: 0,
      });
      drawRunnerTrack(ctx, {
        W, floorY: botFloorY, scale: trackScale, time, heroX,
        isTraced: true, showExposure, showCurves, exposureCount: count,
        label: botLbl, labelX, fillBelowH: H - botFloorY,
      });
    };

    if (wipeX !== null) {
      const wx = clamp(Math.round(wipeX), 0, W);
      if (wx > 0) {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, wx, H); ctx.clip();
        drawBothTracks(false); // Left of amber divider: Raw Sprites only (no long-exposure trails!)
        ctx.restore();
      }
      if (wx < W) {
        ctx.save(); ctx.beginPath(); ctx.rect(wx, 0, W - wx, H); ctx.clip();
        drawBothTracks(true);  // Right of amber divider: Full Long Exposure + head curves!
        ctx.restore();
      }
      return;
    }

    drawBothTracks(true);
  }

  // ==================== STEP 2: LIVE VIDEO ROTOSCOPING (RAW VIDEO | 46 px PIXEL SPRITE) ====================
  function renderStep2LiveRotoscope(ctx, W, H, state) {
    const { time, tracePhase = 0, wipeX = null } = state;
    const { portrait, floorY, usableW, focusX } = getStageMetrics(W, H, state);
    const fi = sampleRunFrameIdx(time / RUN_CYCLE_SEC);

    const boxScale = portrait
      ? Math.max(5, Math.min(8, Math.floor(W * 0.68 / SPRITE_W)))
      : Math.max(5, Math.min(7, Math.floor(Math.min(usableW * 0.56 / SPRITE_W, (floorY - 90) / FLOOR_Y))));
    const plateW = Math.round(SPRITE_W * boxScale);
    const plateH = Math.round(SPRITE_H * boxScale);
    const px = Math.round(focusX - plateW * 0.5);
    const py = Math.round(floorY - FLOOR_Y * boxScale);

    drawFloorLine(ctx, W, floorY, time * RUN_SPEED_SPX * boxScale * 0.55, 28 * boxScale, "rgba(245, 166, 66, 0.58)", H - floorY);

    const drawWhiteVideoPlate = (clipX0, clipX1, outlineA, fillA) => {
      if (clipX1 <= clipX0) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(clipX0, 0, clipX1 - clipX0, H); ctx.clip();
      ctx.fillStyle = "#f4f4f2";
      ctx.fillRect(px, py, plateW, plateH);
      drawRunVideoFrame(ctx, fi, px, py, plateW, plateH, 1.0);
      ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
      ctx.fillRect(px, floorY, plateW, 2);

      if (outlineA > 0.01) {
        ctx.save();
        ctx.globalAlpha = outlineA * 0.11;
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let gx = 0; gx <= SPRITE_W; gx += 2) { ctx.moveTo(px + gx * boxScale, py); ctx.lineTo(px + gx * boxScale, py + plateH); }
        for (let gy = 0; gy <= SPRITE_H; gy += 2) { ctx.moveTo(px, py + gy * boxScale); ctx.lineTo(px + plateW, py + gy * boxScale); }
        ctx.stroke();
        ctx.restore();
      }
      if (fillA > 0.01) {
        ctx.save();
        ctx.globalAlpha = fillA * 0.80;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(runHero[fi], px, py, plateW, plateH);
        ctx.restore();
      }
      if (outlineA > 0.01) {
        ctx.save();
        ctx.globalAlpha = outlineA * (1.0 - fillA * 0.35);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(runContoursDark[fi], px, py, plateW, plateH);
        ctx.restore();
      }
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 0.75, py + 0.75, plateW - 1.5, plateH - 1.5);
      ctx.restore();
    };

    const drawPureSpriteSide = (clipX0, clipX1) => {
      if (clipX1 <= clipX0) return;
      ctx.save();
      ctx.beginPath(); ctx.rect(clipX0, 0, clipX1 - clipX0, H); ctx.clip();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(runHero[fi], px, py, plateW, plateH);
      ctx.restore();
    };

    if (wipeX !== null) {
      const wx = clamp(Math.round(wipeX), 0, W);
      drawWhiteVideoPlate(0, wx, 0, 0);
      drawPureSpriteSide(wx, W);
      return;
    }

    const u = clamp(tracePhase, 0, 1);
    const peelU = easeInOut(clamp((u - 0.72) / 0.18, 0, 1));
    const outlineA = easeInOut(clamp((u - 0.18) / 0.10, 0, 1)) * (1 - peelU);
    const fillA = easeInOut(clamp((u - 0.45) / 0.10, 0, 1));
    const peelX = Math.round(px + plateW * peelU);

    drawPureSpriteSide(0, peelX);
    drawWhiteVideoPlate(peelX, W, outlineA, fillA);
    if (peelU > 0.01 && peelU < 0.99) {
      ctx.fillStyle = "rgba(251, 191, 36, 0.90)";
      ctx.fillRect(peelX - 1, py, 2, plateH);
    }
  }

  // ==================== STEP 3: ALL 8 FRAMES ALWAYS VISIBLE (8 VIDEO FRAMES | 8 TRACED SPRITES) ====================
  function renderStep3OnionSkin(ctx, W, H, state) {
    const { time, onionOnly = true, wipeX = null, showCurves = true } = state;
    const { portrait, floorY, safeLeft, usableW, focusX, scale } = getStageMetrics(W, H, state);

    if (wipeX === null && !onionOnly) {
      drawRunnerTrack(ctx, {
        W, floorY, scale, time, heroX: Math.round(focusX + usableW * 0.22),
        isTraced: true, showExposure: true, showCurves, exposureCount: 14,
        fillBelowH: H - floorY,
      });
      return;
    }

    drawFloorLine(ctx, W, floorY, 0, 0, "rgba(245, 166, 66, 0.55)", H - floorY);

    const padX = portrait ? 28 : 38;
    const stripLeft = (portrait ? 0 : safeLeft) + padX;
    const stripRight = W - padX;
    const stripW = Math.max(240, stripRight - stripLeft);
    const cellW = stripW / 8;
    const stripScale = Math.max(2, Math.min(4.2, (cellW * 1.12) / SPRITE_W));
    const activeIdx = Math.floor((time / RUN_CYCLE_SEC) * 8) % 8;

    const drawEightPoses = (asPhoto) => {
      const headPts = [];
      for (let i = 0; i < 8; i++) {
        const cx = stripLeft + cellW * (i + 0.5);
        const isActive = i === activeIdx;
        const dw = SPRITE_W * stripScale;
        const dh = SPRITE_H * stripScale;
        const dx = Math.round(cx - dw * 0.5);
        const dy = Math.round(floorY - FLOOR_Y * stripScale);

        if (asPhoto) {
          ctx.save();
          ctx.fillStyle = "#f4f4f2";
          ctx.fillRect(dx + 2, dy, dw - 4, dh);
          drawRunVideoFrame(ctx, i, dx, dy, dw, dh, isActive ? 1.0 : 0.72);
          ctx.strokeStyle = isActive ? "#fbbf24" : "rgba(255, 255, 255, 0.12)";
          ctx.lineWidth = isActive ? 2 : 1;
          ctx.strokeRect(dx + 2, dy, dw - 4, dh);
          ctx.restore();
        } else {
          drawSpriteAt(ctx, isActive ? runHero[i] : runOnion[i], cx, floorY, stripScale, 0, isActive ? 1.0 : 0.62);
        }

        const sp = RUN_SPRITES[i];
        headPts.push([cx + (sp.headX - SPRITE_W * 0.5) * stripScale, floorY - (FLOOR_Y - sp.headY) * stripScale - stripScale * 1.6]);

        ctx.save();
        ctx.font = `700 ${portrait ? 13 : 14}px "SF Mono", ui-monospace, monospace`;
        ctx.fillStyle = isActive ? "#fcd34d" : "rgba(180, 198, 224, 0.50)";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(String(i + 1), cx, floorY + 12);
        ctx.restore();
      }

      if (!asPhoto && showCurves) {
        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.85)";
        ctx.lineWidth = 2.5;
        ctx.lineJoin = "round";
        ctx.beginPath();
        headPts.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
        ctx.stroke();
        ctx.fillStyle = "#fff9db";
        for (const [x, y] of headPts) {
          ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    };

    if (wipeX !== null) {
      const wx = clamp(Math.round(wipeX), 0, W);
      if (wx > 0) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, wx, H); ctx.clip(); drawEightPoses(true); ctx.restore(); }
      if (wx < W) { ctx.save(); ctx.beginPath(); ctx.rect(wx, 0, W - wx, H); ctx.clip(); drawEightPoses(false); ctx.restore(); }
      return;
    }
    drawEightPoses(false);
  }

  // ==================== STEP 4: 11-FRAME RUNNING JUMP — SMART CHARACTER-RELATIVE SPLIT! ====================
  // Split: OFF -> Two stacked parallel chasms (Top: Stiff 3-frame mid-air U-turn | Bottom: 11-frame committed jump)
  //               so BOTH jumps are 100% visible simultaneously from takeoff to landing with zero clipping!
  // Split: ON  -> Single hero chasm where FX Lab's draggable amber divider acts as a LIVE MID-AIR CANCEL LINE!
  //               Drag the amber line ANYWHERE across the jump:
  //               - The stiff 3-frame sprite reverses 180° RIGHT AT YOUR AMBER LINE (left side)!
  //               - The 11-frame rotoscoped jumper ignores your cancel line, sails straight through it,
  //                 and commits all the way to the crouched landing on the far ledge!
  function renderStep4RunningJump(ctx, W, H, state) {
    const { time, jumpProgress = null, wipeX = null, showCurves = true, lang = "en" } = state;
    const { portrait, safeLeft, usableW, focusX } = getStageMetrics(W, H, state);
    const ju = jumpProgress !== null ? clamp(jumpProgress, 0, 1) : ((time % 4.2) / 4.2);

    // Helper: draw one complete committed 11-frame jump on any floorY & scale
    function drawCommittedJumpTrack(floorY, sc, xStart, xTakeoff, xLand, gapL, gapR, fillBelowH, label, labelX, ghostOnly = false) {
      if (!ghostOnly) {
        drawFloorLine(ctx, W, floorY, 0, 0, "rgba(245, 166, 66, 0.72)", fillBelowH, gapL, gapR);
      }
      const evalJump = (u) => {
        if (u < 0.16) {
          const p = u / 0.16;
          const fi = sampleRunFrameIdx(p * 1.0);
          return { kind: "run", fi, x: lerp(xStart, xTakeoff, p), lift: 0, sp: RUN_SPRITES[fi], hero: runHero[fi] };
        }
        if (u < 0.74) {
          const jp = (u - 0.16) / 0.58;
          const fi = Math.min(10, Math.floor(jp * 11));
          const sp = JUMP_SPRITES[fi];
          const xNorm = (sp.srcCx - JUMP_SPRITES[0].srcCx) / Math.max(1, JUMP_SPRITES[10].srcCx - JUMP_SPRITES[0].srcCx);
          return { kind: "jump", fi, x: lerp(xTakeoff, xLand + sc * 9, xNorm), lift: sp.liftPx * 1.25, sp, hero: jumpHero[fi] };
        }
        const sp = JUMP_SPRITES[10];
        return { kind: "land", fi: 10, x: xLand + sc * 9 + easeOutCubic((u - 0.74) / 0.26) * sc * 2, lift: 0, sp, hero: jumpHero[10] };
      };

      const cur = evalJump(ju);
      const curFi = cur.kind === "run" ? -1 : cur.fi;
      const headArc = [];
      for (let fi = 0; fi < curFi; fi++) {
        const sp = JUMP_SPRITES[fi];
        const xNorm = (sp.srcCx - JUMP_SPRITES[0].srcCx) / Math.max(1, JUMP_SPRITES[10].srcCx - JUMP_SPRITES[0].srcCx);
        const px = lerp(xTakeoff, xLand + sc * 9, xNorm);
        const lift = sp.liftPx * 1.25;
        headArc.push([px + (sp.headX - SPRITE_W * 0.5) * sc, floorY - (FLOOR_Y - sp.headY + lift) * sc]);
        if (fi % 2 === 0 || fi === curFi - 1) {
          const fade = (fi + 1) / Math.max(curFi + 1, 1);
          drawSpriteAt(ctx, jumpTrails[Math.min(4, Math.floor(fade * 5))][fi], px, floorY, sc, lift, (0.16 + fade * 0.42) * (ghostOnly ? 0.55 : 1));
        }
      }
      if (cur.kind !== "run") {
        headArc.push([cur.x + (cur.sp.headX - SPRITE_W * 0.5) * sc, floorY - (FLOOR_Y - cur.sp.headY + cur.lift) * sc]);
      }

      // Faint dotted preview of the full locked 11-frame parabola ahead so commitment is immediately readable!
      if (showCurves) {
        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.20)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        JUMP_SPRITES.forEach((sp, fi) => {
          const xNorm = (sp.srcCx - JUMP_SPRITES[0].srcCx) / Math.max(1, JUMP_SPRITES[10].srcCx - JUMP_SPRITES[0].srcCx);
          const px = lerp(xTakeoff, xLand + sc * 9, xNorm) + (sp.headX - SPRITE_W * 0.5) * sc;
          const py = floorY - (FLOOR_Y - sp.headY + sp.liftPx * 1.25) * sc - sc;
          if (fi === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      if (showCurves && headArc.length >= 2) {
        const sm = headArc.map((p, i) => (i === 0 || i === headArc.length - 1) ? p : [
          headArc[i - 1][0] * 0.25 + p[0] * 0.5 + headArc[i + 1][0] * 0.25,
          headArc[i - 1][1] * 0.25 + p[1] * 0.5 + headArc[i + 1][1] * 0.25,
        ]);
        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.92)";
        ctx.lineWidth = Math.max(2, sc * 0.45);
        ctx.lineJoin = "round";
        ctx.beginPath();
        sm.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y - sc) : ctx.lineTo(x, y - sc));
        ctx.stroke();
        ctx.restore();
      }

      drawSpriteAt(ctx, cur.hero, cur.x, floorY, sc, cur.lift, ghostOnly ? 0.85 : 1.0);

      if (!ghostOnly && ju >= 0.72) {
        const dp = clamp((ju - 0.72) / 0.28, 0, 1);
        ctx.save();
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI * (0.10 + (i / 9) * 0.80);
          const spd = (14 + (i % 3) * 10) * sc * 0.35;
          const dx = Math.cos(ang) * spd * easeOutCubic(dp) + (i - 4.5) * 3;
          const dy = Math.sin(ang) * spd * easeOutCubic(dp) * 0.55 + dp * dp * 8;
          const sz = Math.max(3, Math.round((1 - dp * 0.5) * sc));
          ctx.fillStyle = `rgba(240, 224, 184, ${(1 - dp * 0.9) * 0.75})`;
          ctx.fillRect(Math.round(cur.x + dx), Math.round(floorY - 3 + dy - sz), sz, sz);
        }
        ctx.restore();
      }

      if (label) {
        ctx.save();
        ctx.font = `700 ${Math.round(clamp(sc * 3.8, 12, 16))}px "SF Mono", ui-monospace, monospace`;
        ctx.fillStyle = "rgba(253, 211, 77, 0.92)";
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(label, labelX, floorY - (FLOOR_Y + 14) * sc);
        ctx.restore();
      }
      return cur;
    }

    // Helper: draw stiff 3-frame jumper that reverses 180° in mid-air AT exact `turnX`!
    function drawStiffCancelTrack(floorY, sc, xStart, xTakeoff, xTurn, gapL, gapR, fillBelowH, label, labelX, overlayMode = false) {
      if (!overlayMode) {
        drawFloorLine(ctx, W, floorY, 0, 0, "rgba(107, 164, 232, 0.65)", fillBelowH, gapL, gapR);
      }
      // Compute exact uTurn timing proportional to how far across the chasm xTurn is!
      const frac = clamp((xTurn - xTakeoff) / Math.max(20, (gapR - xTakeoff)), 0.12, 0.95);
      const uTurn = lerp(0.28, 0.62, frac);
      const peakLift = lerp(16, 26, Math.sin(frac * Math.PI));

      const evalStiff = (u) => {
        if (u < 0.16) {
          const p = u / 0.16;
          return { x: lerp(xStart, xTakeoff, p), lift: 0, flip: false, air: false, fi: Math.floor(p * 3) % 3 };
        }
        if (u < uTurn) {
          const p = (u - 0.16) / Math.max(0.05, uTurn - 0.16);
          return { x: lerp(xTakeoff, xTurn, p), lift: Math.sin(p * Math.PI * 0.5) * peakLift, flip: false, air: true, fi: 0 };
        }
        const uBackEnd = Math.min(0.92, uTurn + (uTurn - 0.16));
        if (u < uBackEnd) {
          const p = (u - uTurn) / Math.max(0.05, uBackEnd - uTurn);
          return { x: lerp(xTurn, xStart + sc * 6, p), lift: Math.cos(p * Math.PI * 0.5) * peakLift, flip: true, air: true, fi: 0 };
        }
        const p = (u - uBackEnd) / Math.max(0.05, 1.0 - uBackEnd);
        return { x: lerp(xStart + sc * 6, xStart - sc * 4, p), lift: 0, flip: true, air: false, fi: Math.floor(p * 3) % 3 };
      };

      const pts = [];
      for (let k = 0; k < 14; k++) {
        const su = (k / 14) * ju;
        if (ju - su < 0.03) continue;
        const sp = evalStiff(su);
        const img = sp.air ? (sp.flip ? stiffJumpTrailL : stiffJumpTrailR) : stiffTrails[3][sp.fi];
        drawSpriteAt(ctx, img, sp.x, floorY, sc, sp.lift, (0.14 + (su / Math.max(ju, 0.001)) * 0.38) * (overlayMode ? 0.75 : 1));
        pts.push([sp.x, floorY - (FLOOR_Y - 10 + sp.lift) * sc, sp.flip]);
      }
      const cur = evalStiff(ju);
      pts.push([cur.x, floorY - (FLOOR_Y - 10 + cur.lift) * sc, cur.flip]);

      if (showCurves && pts.length >= 2) {
        ctx.save();
        ctx.lineWidth = Math.max(2, sc * 0.42);
        for (let i = 1; i < pts.length; i++) {
          ctx.strokeStyle = pts[i][2] ? "#f87171" : "#60a5fa";
          ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
        }
        ctx.restore();
      }
      const curImg = cur.air ? (cur.flip ? stiffJumpHeroFlip : stiffJumpHero) : (cur.flip ? stiffHeroFlip[cur.fi] : stiffHero[cur.fi]);
      drawSpriteAt(ctx, curImg, cur.x, floorY, sc, cur.lift, overlayMode ? 0.92 : 1.0);

      if (label) {
        ctx.save();
        ctx.font = `700 ${Math.round(clamp(sc * 3.8, 12, 16))}px "SF Mono", ui-monospace, monospace`;
        ctx.fillStyle = cur.flip ? "#fca5a5" : "rgba(147, 197, 253, 0.90)";
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(label, labelX, floorY - (FLOOR_Y + 14) * sc);
        ctx.restore();
      }
      return { cur, uTurn, peakLift };
    }

    // ==================== SPLIT: ON -> SMART CHARACTER-RELATIVE MID-AIR CANCEL LINE! ====================
    // Dragging the amber divider anywhere over the chasm sets the EXACT point where the stiff sprite cancels 180°,
    // while the 11-frame rotoscoped jumper pierces right through your cancel line to complete the committed landing!
    if (wipeX !== null) {
      const sc = portrait
        ? Math.max(3, Math.floor(W / 145))
        : Math.max(3, Math.min(4.5, Math.floor(Math.min(usableW / 165, H / 160))));
      const floorY = portrait ? Math.round(H * 0.65) : Math.round(H * 0.72);
      const jumpSpan = Math.min(usableW * 0.78, sc * 124);
      const xStart = focusX - jumpSpan * 0.45;
      const xTakeoff = focusX - jumpSpan * 0.20;
      const xLand = focusX + jumpSpan * 0.22;
      const gapL = Math.round(xTakeoff + sc * 4);
      const gapR = Math.round(xLand - sc * 5);

      // The user's amber divider position IS the exact mid-air cancel X for the stiff sprite!
      const cancelX = clamp(Math.round(wipeX), gapL + 10, gapR - 6);

      // Draw ONE shared full-bleed chasm & BOTH jumpers on it cleanly!
      drawCommittedJumpTrack(floorY, sc, xStart, xTakeoff, xLand, gapL, gapR, H - floorY, null, 0, false);
      const { uTurn, peakLift } = drawStiffCancelTrack(floorY, sc, xStart, xTakeoff, cancelX, gapL, gapR, 0, null, 0, true);

      // Draw a crisp bounce-back marker right at (cancelX, turnY) when the stiff sprite hits the amber cancel line!
      const turnY = floorY - (FLOOR_Y - 10 + peakLift) * sc;
      ctx.save();
      ctx.strokeStyle = ju >= uTurn ? "#f87171" : "rgba(251, 191, 36, 0.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cancelX, turnY, ju >= uTurn ? 9 : 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = `700 ${portrait ? 13 : 12}px "SF Mono", ui-monospace, monospace`;
      ctx.fillStyle = ju >= uTurn ? "#fca5a5" : "#fcd34d";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(lang === "pl" ? "↩ COFA TU" : "↩ CANCELS HERE", cancelX - 14, turnY);
      ctx.fillStyle = "#fde047";
      ctx.textAlign = "left";
      ctx.fillText(lang === "pl" ? "LECI DALEJ →" : "COMMITS →", cancelX + 14, turnY);
      ctx.restore();
      return;
    }

    // ==================== SPLIT: OFF -> CLEAN STACKED DUAL CHASMS (BOTH FULL JUMPS 100% VISIBLE!) ====================
    const sc = portrait
      ? Math.max(2.5, Math.floor(Math.min(W / 150, H / 300)))
      : Math.max(2.5, Math.min(3.5, Math.floor(Math.min(usableW / 180, H / 215))));
    const topFloorY = portrait ? Math.round(H * 0.40) : Math.round(H * 0.42);
    const botFloorY = portrait ? Math.round(H * 0.72) : Math.round(H * 0.77);
    const jumpSpan = Math.min(usableW * 0.76, sc * 130);
    const xStart = focusX - jumpSpan * 0.44;
    const xTakeoff = focusX - jumpSpan * 0.18;
    const xLand = focusX + jumpSpan * 0.24;
    const gapL = Math.round(xTakeoff + sc * 4);
    const gapR = Math.round(xLand - sc * 5);
    const labelX = portrait ? 24 : Math.round(safeLeft + usableW * 0.08);

    drawStiffCancelTrack(
      topFloorY, sc, xStart, xTakeoff, Math.round((gapL + gapR) * 0.56), gapL, gapR,
      0, lang === "pl" ? "SZTYWNY · ZAWRACA W LOCIE" : "STIFF · MID-AIR U-TURN", labelX, false
    );
    drawCommittedJumpTrack(
      botFloorY, sc, xStart, xTakeoff, xLand, gapL, gapR,
      H - botFloorY, lang === "pl" ? "11 KLATEK · SKOK BEZ ODWROTU" : "11 FRAMES · COMMITTED ARC", labelX, false
    );
  }

  return {
    render(ctx, W, H, state) {
      drawStudioBg(ctx, W, H);
      const mode = state.mode ?? 0;
      if (mode === 0) renderStep1LongExposure(ctx, W, H, state);
      else if (mode === 1) renderStep2LiveRotoscope(ctx, W, H, state);
      else if (mode === 2) renderStep3OnionSkin(ctx, W, H, state);
      else renderStep4RunningJump(ctx, W, H, state);
    },
  };
}
