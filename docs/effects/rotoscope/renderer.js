// Unified Full-Bleed Rotoscoping & Long-Exposure Motion Renderer (FX Lab #38 — Prince of Persia, 1989).
// Step 1: Single full-bleed Long-Exposure lane; Split wipes 3 Stiff Frames (flat comb) | 8 Traced Frames (arcs & weight).
// Step 2: Clean live rotoscoping lightbox; Split wipes Raw Sprint Video | 46 px Pixel Sprite.
// Step 3: All 8 poses always visible; Split wipes 8 Video Frames | 8 Traced Pixel Sprites.
// Step 4: Single full-bleed Running Jump chasm with a sticky Split pinned to the jumper (Stiff 1-Frame | 11 Traced Frames).

import {
  SPRITE_W,
  SPRITE_H,
  FLOOR_Y,
  RUN_VIDEO_STRIP_URI,
  RUN_SPRITES,
  JUMP_SPRITES,
  STIFF_RUN_SPRITES,
  STIFF_JUMP_SPRITE,
} from "./sprites.js?v=30";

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

function buildSpriteCanvas(sp, { c1, c2, c3 = null, skin = null, hair = null, outline = null, flipX = false } = {}) {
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
      if (ch === ".") continue;
      if (ch === "#") ctx.fillStyle = c1;
      else if (ch === "d" || ch === "o") ctx.fillStyle = c2;
      else if (ch === "b") ctx.fillStyle = c3 || c2;
      else if (ch === "s") ctx.fillStyle = skin || c2;
      else if (ch === "h") ctx.fillStyle = hair || c1;
      else ctx.fillStyle = c1;
      ctx.fillRect(x, y, 1, 1);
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

  const HERO_PAL = {
    c1: "#faf6e0",
    c2: "#ddd4b2",
    c3: "#b0664c",
    skin: "#d08658",
    hair: "#cc9e2e",
    outline: "#121016",
  };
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

    const dtStrobe = 0.068;
    const headPts = [];
    if (showExposure) {
      for (let k = exposureCount; k >= 1; k--) {
        const tk = time - k * dtStrobe;
        const sx = heroX - k * dtStrobe * RUN_SPEED_SPX * scale;
        const fade = 1.0 - k / (exposureCount + 1);
        const alpha = 0.14 + Math.pow(fade, 1.08) * 0.54;
        const palIdx = Math.min(4, Math.floor(Math.pow(fade, 0.78) * 5));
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

  // ==================== STEP 1: SINGLE-LANE LONG EXPOSURE (3 STIFF FRAMES | 8 TRACED FRAMES) ====================
  // One big full-bleed swimlane; Split: ON wipes directly between 3 stiff frames (left) and 8 traced frames (right).
  function renderStep1LongExposure(ctx, W, H, state) {
    const { time, wipeX = null, showCurves = true } = state;
    const { portrait, safeLeft, usableW } = getStageMetrics(W, H, state);

    const compact = !portrait && H < 520;
    const sc = portrait
      ? Math.max(3, Math.floor(Math.min(W / 100, H / 185)))
      : (compact ? 3 : Math.max(4, Math.min(5, Math.floor(Math.min(usableW / 155, H / 155)))));

    const floorY = portrait ? Math.round(H * 0.62) : (compact ? Math.round(H * 0.72) : Math.round(H * 0.67));
    const heroX = portrait
      ? Math.round(W * 0.78)
      : Math.round(safeLeft + usableW * 0.78);
    const stepPx = Math.max(8, 0.068 * RUN_SPEED_SPX * sc);
    const tailLen = heroX - (portrait ? -20 : Math.max(0, safeLeft - 80));
    const count = clamp(Math.ceil(tailLen / stepPx), 12, 30);

    const drawLane = (isTraced) => {
      drawRunnerTrack(ctx, {
        W, floorY, scale: sc, time, heroX,
        isTraced, showExposure: true, showCurves, exposureCount: count,
        label: null, fillBelowH: H - floorY,
      });
    };

    if (wipeX !== null) {
      const wx = clamp(Math.round(wipeX), 0, W);
      if (wx > 0) {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, wx, H); ctx.clip();
        drawLane(false); // Left of amber divider: 3 Stiff Frames (flat comb)
        ctx.restore();
      }
      if (wx < W) {
        ctx.save(); ctx.beginPath(); ctx.rect(wx, 0, W - wx, H); ctx.clip();
        drawLane(true);  // Right of amber divider: 8 Traced Frames (arcs & weight)
        ctx.restore();
      }
      return;
    }

    drawLane(true);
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

  // ==================== STEP 4: SINGLE-LANE RUNNING JUMP WITH STICKY SPLIT PINNED TO JUMPER ====================
  // Shared layout + smooth 60fps horizontal position so the amber divider glides locked to charX + user relative offset!
  function getJumpLayout(W, H, state) {
    const { portrait, usableW, focusX } = getStageMetrics(W, H, state);
    const sc = portrait
      ? Math.max(3, Math.floor(W / 120))
      : Math.max(3, Math.min(4, Math.floor(Math.min(usableW / 160, H / 155))));
    const floorY = portrait ? Math.round(H * 0.68) : Math.round(H * 0.73);
    const jumpSpan = Math.min(usableW * 0.86, sc * 150);
    const xStart = focusX - jumpSpan * 0.45;
    const xTakeoff = focusX - jumpSpan * 0.24;
    const xLand = focusX + jumpSpan * 0.24;
    const xEnd = xLand + sc * 8;
    const gapL = Math.round(xTakeoff + sc * 4);
    const gapR = Math.round(xLand - sc * 5);
    return { portrait, sc, floorY, xStart, xTakeoff, xLand, xEnd, gapL, gapR };
  }

  function evalJumpX(u, layout) {
    const { sc, xStart, xTakeoff, xEnd } = layout;
    if (u < 0.16) return lerp(xStart, xTakeoff, u / 0.16);
    if (u < 0.74) {
      const jp = (u - 0.16) / 0.58;
      const f = jp * 10;
      const i0 = Math.min(10, Math.floor(f));
      const i1 = Math.min(10, i0 + 1);
      const srcCx = lerp(JUMP_SPRITES[i0].srcCx, JUMP_SPRITES[i1].srcCx, f - i0);
      const xNorm = (srcCx - JUMP_SPRITES[0].srcCx) / Math.max(1, JUMP_SPRITES[10].srcCx - JUMP_SPRITES[0].srcCx);
      return lerp(xTakeoff, xEnd, xNorm);
    }
    return xEnd + easeOutCubic((u - 0.74) / 0.26) * sc * 2;
  }

  function getJumpCharXNorm(W, H, state) {
    const layout = getJumpLayout(W, H, state);
    const ju = state.jumpProgress !== null && state.jumpProgress !== undefined
      ? clamp(state.jumpProgress, 0, 1)
      : (((state.time || 0) % 3.6) / 3.6);
    return evalJumpX(ju, layout) / Math.max(1, W);
  }

  function renderStep4RunningJump(ctx, W, H, state) {
    const { time, jumpProgress = null, wipeX = null, showCurves = true, stickyDragging = false, lang = "en" } = state;
    const layout = getJumpLayout(W, H, state);
    const { sc, floorY, xTakeoff, xEnd, gapL, gapR } = layout;
    const ju = jumpProgress !== null ? clamp(jumpProgress, 0, 1) : ((time % 3.6) / 3.6);
    const charX = evalJumpX(ju, layout);

    function drawTracedJumpSide() {
      drawFloorLine(ctx, W, floorY, 0, 0, "rgba(245, 166, 66, 0.72)", H - floorY, gapL, gapR);
      const evalTraced = (u) => {
        const x = evalJumpX(u, layout);
        if (u < 0.16) {
          const p = u / 0.16;
          const fi = sampleRunFrameIdx(p * 1.0);
          return { kind: "run", fi, x, lift: 0, sp: RUN_SPRITES[fi], hero: runHero[fi] };
        }
        if (u < 0.74) {
          const jp = (u - 0.16) / 0.58;
          const fi = Math.min(10, Math.floor(jp * 11));
          const sp = JUMP_SPRITES[fi];
          return { kind: "jump", fi, x, lift: sp.liftPx * 1.25, sp, hero: jumpHero[fi] };
        }
        const sp = JUMP_SPRITES[10];
        return { kind: "land", fi: 10, x, lift: 0, sp, hero: jumpHero[10] };
      };

      const cur = evalTraced(ju);
      const curFi = cur.kind === "run" ? -1 : cur.fi;
      const headArc = [];

      // Subtle dashed full parabolic guide so the full 11-frame arc is always legible
      if (showCurves) {
        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.20)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        JUMP_SPRITES.forEach((sp, fi) => {
          const xNorm = (sp.srcCx - JUMP_SPRITES[0].srcCx) / Math.max(1, JUMP_SPRITES[10].srcCx - JUMP_SPRITES[0].srcCx);
          const px = lerp(xTakeoff, xEnd, xNorm) + (sp.headX - SPRITE_W * 0.5) * sc;
          const py = floorY - (FLOOR_Y - sp.headY + sp.liftPx * 1.25) * sc - sc;
          if (fi === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      for (let fi = 0; fi < curFi; fi++) {
        const sp = JUMP_SPRITES[fi];
        const xNorm = (sp.srcCx - JUMP_SPRITES[0].srcCx) / Math.max(1, JUMP_SPRITES[10].srcCx - JUMP_SPRITES[0].srcCx);
        const px = lerp(xTakeoff, xEnd, xNorm);
        const lift = sp.liftPx * 1.25;
        headArc.push([px + (sp.headX - SPRITE_W * 0.5) * sc, floorY - (FLOOR_Y - sp.headY + lift) * sc]);
        const fade = (fi + 1) / Math.max(curFi + 1, 1);
        drawSpriteAt(ctx, jumpTrails[Math.min(4, Math.floor(fade * 5))][fi], px, floorY, sc, lift, 0.14 + fade * 0.38);
      }
      if (cur.kind !== "run") {
        headArc.push([cur.x + (cur.sp.headX - SPRITE_W * 0.5) * sc, floorY - (FLOOR_Y - cur.sp.headY + cur.lift) * sc]);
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

      drawSpriteAt(ctx, cur.hero, cur.x, floorY, sc, cur.lift, 1.0);

      if (ju >= 0.72) {
        const dp = clamp((ju - 0.72) / 0.28, 0, 1);
        ctx.save();
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI * (0.10 + (i / 9) * 0.80);
          const spd = (14 + (i % 3) * 10) * sc * 0.35;
          const dx = Math.cos(ang) * spd * easeOutCubic(dp) + (i - 4.5) * 3;
          const dy = Math.sin(ang) * spd * easeOutCubic(dp) * 0.55 + dp * dp * 8;
          const sz = Math.max(3, Math.round((1 - dp * 0.5) * sc));
          ctx.fillStyle = `rgba(240, 224, 184, ${(1 - dp * 0.9) * 0.78})`;
          ctx.fillRect(Math.round(cur.x + dx), Math.round(floorY - 3 + dy - sz), sz, sz);
        }
        ctx.restore();
      }
    }

    function drawStiffJumpSide() {
      drawFloorLine(ctx, W, floorY, 0, 0, "rgba(107, 164, 232, 0.68)", H - floorY, gapL, gapR);
      const peakLift = 21;
      const evalStiff = (u) => {
        const x = evalJumpX(u, layout);
        if (u < 0.16) {
          const p = u / 0.16;
          return { x, lift: 0, air: false, fi: Math.floor(p * 3) % 3 };
        }
        if (u < 0.74) {
          const jp = (u - 0.16) / 0.58;
          // Mechanical linear V-triangle lift — zero gravity curve, frozen single jump pose
          return { x, lift: (1 - Math.abs(jp * 2 - 1)) * peakLift, air: true, fi: 0 };
        }
        return { x, lift: 0, air: false, fi: 0 };
      };

      // Faint dashed mechanical V-triangle guide
      if (showCurves) {
        const midX = evalJumpX(0.45, layout);
        const y0 = floorY - (FLOOR_Y - 10) * sc;
        const yPeak = floorY - (FLOOR_Y - 10 + peakLift) * sc;
        ctx.save();
        ctx.strokeStyle = "rgba(147, 197, 253, 0.22)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(xTakeoff, y0);
        ctx.lineTo(midX, yPeak);
        ctx.lineTo(xEnd, y0);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      const pts = [];
      for (let k = 0; k < 14; k++) {
        const su = (k / 14) * ju;
        if (ju - su < 0.03) continue;
        const sp = evalStiff(su);
        const img = sp.air ? stiffJumpTrailR : stiffTrails[3][sp.fi];
        drawSpriteAt(ctx, img, sp.x, floorY, sc, sp.lift, 0.14 + (su / Math.max(ju, 0.001)) * 0.40);
        pts.push([sp.x, floorY - (FLOOR_Y - 10 + sp.lift) * sc]);
      }
      const cur = evalStiff(ju);
      pts.push([cur.x, floorY - (FLOOR_Y - 10 + cur.lift) * sc]);

      if (showCurves && pts.length >= 2) {
        ctx.save();
        ctx.strokeStyle = "rgba(147, 197, 253, 0.90)";
        ctx.lineWidth = Math.max(2, sc * 0.42);
        ctx.lineJoin = "miter";
        ctx.beginPath();
        pts.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
        ctx.stroke();
        ctx.restore();
      }

      drawSpriteAt(ctx, cur.air ? stiffJumpHero : stiffHero[cur.fi], cur.x, floorY, sc, cur.lift, 1.0);
    }

    if (wipeX !== null) {
      const wx = clamp(Math.round(wipeX), 0, W);
      if (wx > 0) {
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, wx, H); ctx.clip();
        drawStiffJumpSide();
        ctx.restore();
      }
      if (wx < W) {
        ctx.save(); ctx.beginPath(); ctx.rect(wx, 0, W - wx, H); ctx.clip();
        drawTracedJumpSide();
        ctx.restore();
      }

      // Crisp subtle sticky-tether indicator below the floor linking charX <-> sticky wipeX
      const offPx = Math.round(wx - charX);
      const ty = Math.min(H - 28, floorY + 18);
      ctx.save();
      const activeAlpha = stickyDragging ? 0.96 : 0.68;
      ctx.strokeStyle = `rgba(238, 167, 94, ${activeAlpha})`;
      ctx.fillStyle = `rgba(253, 224, 150, ${activeAlpha})`;
      ctx.lineWidth = stickyDragging ? 2 : 1.5;
      if (Math.abs(offPx) > 4) {
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(charX, ty); ctx.lineTo(wx, ty); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(charX, ty - 5); ctx.lineTo(charX, ty + 5); ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(charX, ty, stickyDragging ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
      const sign = offPx > 0 ? "+" : "";
      const txt = lang === "pl"
        ? `PRZYPIĘTY ${sign}${offPx} px`
        : `STICKY ${sign}${offPx} px`;
      ctx.font = `700 11px "SF Mono", ui-monospace, monospace`;
      const tw = ctx.measureText(txt).width;
      const midX = clamp(Math.round((charX + wx) * 0.5), tw * 0.5 + 10, W - tw * 0.5 - 10);
      const boxY = ty + 7;
      ctx.fillStyle = stickyDragging ? "rgba(15, 18, 28, 0.92)" : "rgba(11, 14, 21, 0.78)";
      ctx.fillRect(Math.round(midX - tw * 0.5 - 6), boxY, Math.round(tw + 12), 17);
      ctx.fillStyle = stickyDragging ? "#fde68a" : "rgba(253, 224, 150, 0.85)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, midX, boxY + 9);
      ctx.restore();
      return;
    }

    drawTracedJumpSide();
  }

  return {
    getJumpCharXNorm,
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
