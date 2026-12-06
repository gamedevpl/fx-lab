// Pure 2D Chronophotography / Long-Exposure Rotoscope Renderer (used by both FX Lab #37 & 60fps video capture).
// Renders:
//   Mode 0: Split Long Exposure — Left: 3-frame stiff sprite (flat mechanical comb) vs Right: 8-frame traced run (curved arcs & head wave)
//   Mode 1: 3-Stage Tracing Workbench — Reference Frame -> Threshold Contour + Pixel Grid -> Crisp 46 px 2-Color Sprite
//   Mode 2: 8-Frame Onion Skin Drafting Sheet -> Full-Speed Run Loop with Long-Exposure Trails
//   Mode 3: 11-Frame Committed Running Jump (Muybridge Plate 159) across stone chasm + Stiff Mid-Air Turnaround PiP inset

import {
  SPRITE_W, SPRITE_H, FLOOR_Y, REF_FRAME_DATA_URI,
  RUN_SPRITES, JUMP_SPRITES, STIFF_RUN_SPRITES, STIFF_JUMP_SPRITE,
  rasterizeSprite,
} from "./sprites.js";

function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutCubic(u) { const c = clamp(u, 0, 1); return 1 - (1 - c) ** 3; }
function easeInOut(u) { const c = clamp(u, 0, 1); return c * c * (3 - 2 * c); }

// Build a crisp 1-px bright cyan edge contour canvas directly from a sprite bitmap
function buildContourCanvas(sp, strokeCol = "#38e8ff", fillCol = "rgba(56, 232, 255, 0.16)") {
  const c = document.createElement("canvas");
  c.width = SPRITE_W;
  c.height = SPRITE_H;
  const g = c.getContext("2d");
  const occ = new Uint8Array(SPRITE_W * SPRITE_H);
  for (let r = 0; r < sp.h; r++) {
    const row = sp.rows[r];
    for (let col = 0; col < sp.w; col++) {
      if (row[col] !== ".") occ[(sp.y0 + r) * SPRITE_W + (sp.x0 + col)] = 1;
    }
  }
  for (let y = 0; y < SPRITE_H; y++) {
    for (let x = 0; x < SPRITE_W; x++) {
      if (!occ[y * SPRITE_W + x]) continue;
      const isEdge =
        x === 0 || x === SPRITE_W - 1 || y === 0 || y === SPRITE_H - 1 ||
        !occ[y * SPRITE_W + (x - 1)] || !occ[y * SPRITE_W + (x + 1)] ||
        !occ[(y - 1) * SPRITE_W + x] || !occ[(y + 1) * SPRITE_W + x];
      g.fillStyle = isEdge ? strokeCol : fillCol;
      g.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

// Build a crisp 1-color threshold silhouette canvas (dark studio cutout on light plate)
function buildThresholdCanvas(sp, col = "#111622") {
  return rasterizeSprite(sp, col, col, false, null);
}

// Subtle unequal human run timing weights (longer contact/compression hold, snappy flight push!)
// Sums cleanly to 1.0 across all 8 frames so real gait cadence feels organic & weighted!
const RUN_CUM_WEIGHTS = [0.0, 0.115, 0.255, 0.390, 0.500, 0.615, 0.755, 0.890, 1.000];

export function sampleRunFrameIdx(cyclePhase) {
  const p = ((cyclePhase % 1) + 1) % 1;
  for (let i = 0; i < 8; i++) {
    if (p < RUN_CUM_WEIGHTS[i + 1]) return i;
  }
  return 7;
}

// Same horizontal ground velocity for BOTH runners (in sprite-pixels per second)!
export const RUN_CYCLE_SEC = 0.78;
export const RUN_SPEED_SPX = 76.0; // sprite-pixels/sec horizontal travel!

export function createRotoscopeRenderer(options = {}) {
  const HERO_C1 = "#f6f0e2"; // Warm ivory tunic/body
  const HERO_C2 = "#e59a45"; // Warm amber-ochre trousers/boots
  const HERO_OUT = "#0a0d14";

  // Pre-rasterize hero & trail palettes cleanly once
  const STIFF_TRAIL_COLS = [
    ["#254066", "#1d3250"],
    ["#355b8f", "#294772"],
    ["#4b7ec2", "#396299"],
    ["#6ba4e8", "#5080bd"],
    ["#93c5fd", "#70a5e8"],
  ];
  const TRACED_TRAIL_COLS = [
    ["#572515", "#431b0f"],
    ["#8c3a1d", "#6d2b14"],
    ["#c75b26", "#9e431a"],
    ["#ee9234", "#c96e20"],
    ["#fcd06b", "#e69c36"],
  ];
  const ONION_COLS = [
    ["#60a5fa", "#3b82f6"],
    ["#38bdf8", "#0284c7"],
    ["#34d399", "#059669"],
    ["#a3e635", "#65a30d"],
    ["#facc15", "#ca8a04"],
    ["#fb923c", "#ea580c"],
    ["#f87171", "#dc2626"],
    ["#f6f0e2", "#e59a45"],
  ];

  const runHero = RUN_SPRITES.map(s => rasterizeSprite(s, HERO_C1, HERO_C2, false, HERO_OUT));
  const runTrails = TRACED_TRAIL_COLS.map(([c1, c2]) => RUN_SPRITES.map(s => rasterizeSprite(s, c1, c2)));
  const runOnion = RUN_SPRITES.map((s, i) => rasterizeSprite(s, ONION_COLS[i][0], ONION_COLS[i][1]));
  const runContours = RUN_SPRITES.map(s => buildContourCanvas(s));
  const runThresh = RUN_SPRITES.map(s => buildThresholdCanvas(s, "#121722"));

  const jumpHero = JUMP_SPRITES.map(s => rasterizeSprite(s, HERO_C1, HERO_C2, false, HERO_OUT));
  const jumpTrails = TRACED_TRAIL_COLS.map(([c1, c2]) => JUMP_SPRITES.map(s => rasterizeSprite(s, c1, c2)));

  const stiffHero = STIFF_RUN_SPRITES.map(s => rasterizeSprite(s, HERO_C1, HERO_C2, false, HERO_OUT));
  const stiffHeroFlip = STIFF_RUN_SPRITES.map(s => rasterizeSprite(s, HERO_C1, HERO_C2, true, HERO_OUT));
  const stiffTrails = STIFF_TRAIL_COLS.map(([c1, c2]) => STIFF_RUN_SPRITES.map(s => rasterizeSprite(s, c1, c2)));
  const stiffJumpHero = rasterizeSprite(STIFF_JUMP_SPRITE, HERO_C1, HERO_C2, false, HERO_OUT);
  const stiffJumpHeroFlip = rasterizeSprite(STIFF_JUMP_SPRITE, HERO_C1, HERO_C2, true, HERO_OUT);
  const stiffJumpTrailR = rasterizeSprite(STIFF_JUMP_SPRITE, "#6ba4e8", "#4874b0");
  const stiffJumpTrailL = rasterizeSprite(STIFF_JUMP_SPRITE, "#f87171", "#c53f3f", true);

  // Load studio reference image (embedded tiny PNG in FX Lab, or optional high-res images passed by video capture!)
  const refImages = [];
  const embeddedImg = new Image();
  embeddedImg.src = REF_FRAME_DATA_URI;
  refImages.push(embeddedImg);

  if (options.externalRefImages) {
    for (let i = 0; i < options.externalRefImages.length; i++) {
      refImages[i] = options.externalRefImages[i];
    }
  }

  function drawDarkroomBg(ctx, W, H) {
    const grad = ctx.createRadialGradient(W * 0.5, H * 0.44, Math.min(W, H) * 0.08, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    grad.addColorStop(0, "#151a27");
    grad.addColorStop(0.62, "#0e111b");
    grad.addColorStop(1, "#080a10");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle chronophotography measurement grid (Marey drafting sheet aesthetic)
    const minor = Math.max(24, Math.round(Math.min(W, H) / 28));
    const major = minor * 4;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(130, 160, 210, 0.045)";
    ctx.beginPath();
    for (let x = 0; x < W; x += minor) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 0; y < H; y += minor) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();

    ctx.strokeStyle = "rgba(130, 160, 210, 0.095)";
    ctx.beginPath();
    for (let x = 0; x < W; x += major) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 0; y < H; y += major) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();
    ctx.restore();
  }

  function drawScrollingFloor(ctx, x0, x1, floorY, scrollPx, tickStep, accentCol) {
    ctx.save();
    // Subtle dark architectural floor slab
    ctx.fillStyle = "rgba(7, 9, 14, 0.72)";
    ctx.fillRect(x0, floorY, x1 - x0, 180);

    // Crisp illuminated ground line
    ctx.fillStyle = accentCol;
    ctx.fillRect(x0, floorY, x1 - x0, 2.5);
    ctx.fillStyle = "rgba(255,255,255,0.10)";
    ctx.fillRect(x0, floorY + 2.5, x1 - x0, 1);

    // Scrolling measurement distance ticks (identical velocity on both sides!)
    const off = ((scrollPx % tickStep) + tickStep) % tickStep;
    ctx.strokeStyle = "rgba(160, 182, 218, 0.24)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = x0 - off; x < x1 + tickStep; x += tickStep) {
      if (x < x0 || x > x1) continue;
      ctx.moveTo(x, floorY + 3);
      ctx.lineTo(x, floorY + 13);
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

  // Draw one runner + its analytic long-exposure chronophotography trail inside a clipped viewport!
  function drawLongExposureRunner(ctx, {
    clipX, clipY, clipW, clipH,
    runnerX, floorY, scale,
    time, isTraced, showCurves = true, showTrails = true,
    exposureCount = 20, dtStrobe = 0.048,
    badgeText = null, badgeSub = null, badgeColor = "#f5a63b",
    badgeY = null,
  }) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, clipY, clipW, clipH);
    ctx.clip();

    // Floor scroll matches exact same world travel speed for both runners!
    const scrollPx = time * RUN_SPEED_SPX * scale;
    const tickStep = 36 * scale;
    drawScrollingFloor(ctx, clipX, clipX + clipW, floorY, scrollPx, tickStep, isTraced ? "rgba(245, 166, 66, 0.55)" : "rgba(107, 164, 232, 0.48)");

    const headPts = [];
    const footPts = [];

    // Sample backward in time -> guaranteed 100% pre-warmed luminous trails on Frame 0 (t=0)!
    const count = showTrails ? exposureCount : 0;
    for (let k = count; k >= 1; k--) {
      const tk = time - k * dtStrobe;
      const distBack = k * dtStrobe * RUN_SPEED_SPX * scale;
      const sx = runnerX - distBack;
      const fade = 1.0 - k / (count + 1); // 0 oldest -> 1 newest
      const alpha = 0.08 + Math.pow(fade, 1.45) * 0.54;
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

      // Record exact head-top & rear-foot trace points for luminous chronophotography curves!
      const hx = sx + (sp.headX - SPRITE_W * 0.5) * scale;
      const hy = floorY - (FLOOR_Y - sp.headY) * scale;
      headPts.push([hx, hy]);

      const fx = sx + (sp.footX0 - SPRITE_W * 0.5) * scale;
      const fy = floorY - (FLOOR_Y - sp.footY) * scale;
      footPts.push([fx, fy]);
    }

    // Current foreground pose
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
    footPts.push([runnerX + (curSp.footX0 - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - curSp.footY) * scale]);

    // Luminous chronophotographic head trajectory curve (flat ruler vs living wave!)
    if (showCurves && showTrails && headPts.length > 2) {
      ctx.save();
      // Subtle reference horizontal dashed line on traced side so the vertical wave jumps out immediately!
      if (isTraced) {
        const avgY = headPts.reduce((a, p) => a + p[1], 0) / headPts.length;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.moveTo(clipX + 12, avgY);
        ctx.lineTo(runnerX + 18, avgY);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = isTraced ? "rgba(254, 224, 128, 0.88)" : "rgba(147, 197, 253, 0.85)";
      ctx.lineWidth = Math.max(2, scale * 0.45);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      headPts.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(px, py - scale * 1.4);
        else ctx.lineTo(px, py - scale * 1.4);
      });
      ctx.stroke();

      // Tiny bright exposure node dots along the head curve (makes the flat comb vs sine wave pop on phone!)
      ctx.fillStyle = isTraced ? "#fff4c2" : "#dbeafe";
      for (let i = 0; i < headPts.length; i += 2) {
        const [px, py] = headPts[i];
        ctx.beginPath();
        ctx.arc(px, py - scale * 1.4, Math.max(2.0, scale * 0.42), 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle vertical ground-contact comb/rhythm markers under floor line!
      for (let k = count; k >= 0; k--) {
        const tk = time - k * dtStrobe;
        const sx = runnerX - k * dtStrobe * RUN_SPEED_SPX * scale;
        if (sx < clipX) continue;
        let isContact = false;
        if (isTraced) {
          const fi = sampleRunFrameIdx(tk / RUN_CYCLE_SEC);
          isContact = (fi === 1 || fi === 2 || fi === 5 || fi === 6);
        } else {
          const ph = (((tk / RUN_CYCLE_SEC) % 1) + 1) % 1;
          isContact = (Math.floor(ph * 3) % 3) === 1;
        }
        if (isContact) {
          const fade = 1.0 - k / (count + 1);
          ctx.fillStyle = isTraced
            ? `rgba(251, 191, 36, ${(0.14 + fade * 0.55).toFixed(2)})`
            : `rgba(147, 197, 253, ${(0.12 + fade * 0.48).toFixed(2)})`;
          ctx.fillRect(sx - scale * 0.45, floorY + 2, scale * 0.9, isTraced ? scale * 2.2 : scale * 1.5);
        }
      }
      ctx.restore();
    }

    // Crisp foreground pixel-art sprite
    drawSpriteAt(ctx, curCanvas, runnerX, floorY, scale, 0, 1.0);

      // Crisp subtle studio panel label (auto-fits panel width so it never clips on narrow mobile splits!)
    if (badgeText) {
      const by = badgeY ?? (clipY + 22);
      const bx = clipX + Math.min(18, Math.max(8, Math.round(clipW * 0.03)));
      ctx.save();
      let bFs = Math.round(clamp(clipW * 0.044, 12, 24));
      ctx.font = `700 ${bFs}px "SF Mono", ui-monospace, Menlo, monospace`;
      while (ctx.measureText(badgeText).width > clipW - (bx - clipX) - 28 && bFs > 10) {
        bFs -= 1;
        ctx.font = `700 ${bFs}px "SF Mono", ui-monospace, Menlo, monospace`;
      }
      const tw = ctx.measureText(badgeText).width;
      const ph = Math.round(bFs * 1.62);
      ctx.fillStyle = "rgba(11, 14, 22, 0.88)";
      ctx.fillRect(bx, by, tw + 22, ph);
      ctx.fillStyle = badgeColor;
      ctx.fillRect(bx, by, 4, ph);
      ctx.fillStyle = "#f4f6fb";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(badgeText, bx + 12, by + ph * 0.5 + 1);
      if (badgeSub) {
        let sFs = Math.round(clamp(bFs * 0.72, 10, 17));
        ctx.font = `600 ${sFs}px system-ui, sans-serif`;
        while (ctx.measureText(badgeSub).width > clipW - (bx - clipX) - 10 && sFs > 9) {
          sFs -= 1;
          ctx.font = `600 ${sFs}px system-ui, sans-serif`;
        }
        ctx.fillStyle = "rgba(210, 222, 242, 0.84)";
        ctx.fillText(badgeSub, bx + 2, by + ph + 14);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  // ==================== MODE 0: SPLIT LONG EXPOSURE ====================
  function renderSplitLongExposure(ctx, W, H, state) {
    const { time, splitPos = null, showCurves = true, showTrails = true, portrait = false, lang = "en", hideLabels = false } = state;
    // On vertical 9:16 TikTok, default split centers inside safe zone [0..918] (~0.435) so right runner never hits TikTok icons!
    const effSplit = splitPos ?? (portrait ? 0.435 : 0.50);
    const sx = Math.round(W * effSplit);

    const scale = portrait
      ? Math.max(4, Math.floor(W / 215)) // ~5x on 1080x1920
      : Math.max(3, Math.floor(Math.min(W, H) / 185)); // ~5x on 1920x1080

    const floorY = portrait ? Math.round(H * 0.65) : Math.round(H * 0.68);
    const badgeY = portrait ? Math.round(H * 0.255) : Math.round(H * 0.14);

    // Position runners with generous left trail room AND 100% inside TikTok safe zone (right runner x <= 820 on 1080px!)
    const leftRunnerX = portrait ? Math.round(sx * 0.76) : Math.round(sx * 0.78);
    const rightRunnerX = portrait ? Math.round(Math.min(W * 0.76, sx + (W * 0.84 - sx) * 0.78)) : Math.round(sx + (W - sx) * 0.78);

    const leftLbl = hideLabels ? null : (lang === "pl" ? "3 KLATKI · SZTYWNY" : "3 STIFF FRAMES");
    const leftSub = hideLabels ? null : (lang === "pl" ? "płaski grzebień · brak wagi" : "flat comb · zero bob");
    const rightLbl = hideLabels ? null : (lang === "pl" ? "8 KLATEK · OBRYS" : "8 TRACED FRAMES");
    const rightSub = hideLabels ? null : (lang === "pl" ? "łuki ruchu · ciężar ciała" : "curved arcs · real weight");

    // Crisp chronophotographic strobe spacing (dt=0.082s) so individual comb teeth vs curved leg arcs pop cleanly!
    drawLongExposureRunner(ctx, {
      clipX: 0, clipY: 0, clipW: sx, clipH: H,
      runnerX: leftRunnerX, floorY, scale,
      time, isTraced: false, showCurves, showTrails,
      exposureCount: portrait ? 10 : 15, dtStrobe: 0.082,
      badgeText: leftLbl, badgeSub: leftSub, badgeColor: "#60a5fa", badgeY,
    });

    drawLongExposureRunner(ctx, {
      clipX: sx, clipY: 0, clipW: W - sx, clipH: H,
      runnerX: rightRunnerX, floorY, scale,
      time, isTraced: true, showCurves, showTrails,
      exposureCount: portrait ? 10 : 15, dtStrobe: 0.082,
      badgeText: rightLbl, badgeSub: rightSub, badgeColor: "#fbbf24", badgeY,
    });

    // Crisp center studio divider hairline
    ctx.save();
    ctx.fillStyle = "rgba(10, 12, 18, 0.92)";
    ctx.fillRect(sx - 2, 0, 4, H);
    ctx.fillStyle = "rgba(245, 194, 92, 0.75)";
    ctx.fillRect(sx - 0.75, 0, 1.5, H);
    ctx.restore();
  }

  // ==================== MODE 1: 3-STAGE TRACING WORKBENCH (REF -> CONTOUR -> 46 PX SPRITE) ====================
  function renderTracingWorkbench(ctx, W, H, state) {
    const { time, stageProgress = null, portrait = false, lang = "en" } = state;
    // Continuous cycle 0..1 when interactive in FX Lab, or driven directly by video beat progress!
    const u = stageProgress !== null ? clamp(stageProgress, 0, 1) : ((time * 0.22) % 1);
    const activeIdx = u < 0.34 ? 0 : (u < 0.68 ? 1 : 2);
    // Reference pose gently steps between pose 0, 1, 3, 4 in interactive mode, or holds crystal clear pose 0 (wide stride!) in video
    const poseList = [0, 1, 3, 4];
    const poseSlot = stageProgress !== null ? 0 : (Math.floor(time * 0.65) % poseList.length);
    const fi = poseList[poseSlot];
    const refImg = refImages[poseSlot] || refImages[0];

    const labels = lang === "pl"
      ? ["01 · KLATKA REFERENCYJNA", "02 · OBRYS + SIATKA", "03 · SPRITE 46 px"]
      : ["01 · REFERENCE FRAME", "02 · CONTOUR + GRID", "03 · 46 px SPRITE"];

    if (!portrait) {
      // Landscape 16:9 / Desktop FX Lab: 3 crisp studio cards side-by-side!
      const cardW = Math.min(Math.round(W * 0.255), Math.round(H * 0.42));
      const cardH = Math.round(cardW * (SPRITE_H / SPRITE_W));
      const gap = Math.round(cardW * 0.14);
      const totalW = cardW * 3 + gap * 2;
      const startX = Math.round((W - totalW) * 0.5);
      const startY = Math.round((H - cardH) * 0.50);

      for (let i = 0; i < 3; i++) {
        const cx = startX + i * (cardW + gap);
        const cy = startY;
        const isLit = i <= activeIdx;
        const isCur = i === activeIdx;
        const localU = i === 0 ? clamp(u / 0.34, 0, 1)
          : (i === 1 ? clamp((u - 0.34) / 0.34, 0, 1) : clamp((u - 0.68) / 0.32, 0, 1));

        ctx.save();
        ctx.globalAlpha = isLit ? 1.0 : 0.26;
        // Studio plate frame
        ctx.fillStyle = i === 0 ? "#efeee9" : "#10141f";
        ctx.fillRect(cx, cy, cardW, cardH);
        ctx.strokeStyle = isCur ? (i === 1 ? "#38e8ff" : "#fbbf24") : "rgba(148, 172, 212, 0.34)";
        ctx.lineWidth = isCur ? 3 : 1.5;
        ctx.strokeRect(cx, cy, cardW, cardH);

        // Clip inside plate
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx + 2, cy + 2, cardW - 4, cardH - 4);
        ctx.clip();

        if (i === 0) {
          // Stage 1: Clean studio reference silhouette with smooth 60fps optical registration sweep!
          const zoom = 1.0 + easeInOut(localU) * 0.04;
          const zw = cardW * zoom;
          const zh = cardH * zoom;
          const zx = cx - (zw - cardW) * 0.5;
          const zy = cy - (zh - cardH) * 0.52;
          if (refImg && refImg.complete && refImg.naturalWidth > 0) {
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(refImg, zx, zy, zw, zh);
          } else {
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(runThresh[fi], zx, zy, zw, zh);
          }
          // Floor line + moving optical registration bar sweeping smoothly down the studio plate
          ctx.strokeStyle = "rgba(30, 42, 68, 0.20)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, cy + cardH * (FLOOR_Y / SPRITE_H));
          ctx.lineTo(cx + cardW, cy + cardH * (FLOOR_Y / SPRITE_H));
          ctx.stroke();
          if (isCur) {
            const regY = cy + cardH * lerp(0.08, 0.94, easeInOut(localU));
            ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
            ctx.fillRect(cx, regY - 12, cardW, 24);
            ctx.fillStyle = "#d97706";
            ctx.fillRect(cx, regY - 1, cardW, 2);
            // Corner optical registration ticks
            const tick = 14;
            ctx.strokeStyle = "#d97706";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(cx + 8, regY - tick * 0.4); ctx.lineTo(cx + 8, regY + tick * 0.4);
            ctx.moveTo(cx + cardW - 8, regY - tick * 0.4); ctx.lineTo(cx + cardW - 8, regY + tick * 0.4);
            ctx.stroke();
          }
        } else if (i === 1) {
          // Stage 2: Threshold mask + bright cyan contour scanline + pixel grid!
          const sweepY = cy + cardH * easeInOut(localU);
          // Show dim ref above sweep, crisp cyan contour below/at sweep
          ctx.save();
          ctx.globalAlpha = 0.24;
          if (refImg && refImg.complete && refImg.naturalWidth > 0) {
            ctx.drawImage(refImg, cx, cy, cardW, cardH);
          }
          ctx.restore();

          // Fine 48x56 pixel drafting grid
          const stepX = cardW / SPRITE_W;
          const stepY = cardH / SPRITE_H;
          ctx.strokeStyle = "rgba(56, 232, 255, 0.10)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let gx = 0; gx <= SPRITE_W; gx += 4) { ctx.moveTo(cx + gx * stepX, cy); ctx.lineTo(cx + gx * stepX, cy + cardH); }
          for (let gy = 0; gy <= SPRITE_H; gy += 4) { ctx.moveTo(cx, cy + gy * stepY); ctx.lineTo(cx + cardW, cy + gy * stepY); }
          ctx.stroke();

          ctx.save();
          ctx.beginPath();
          ctx.rect(cx, cy, cardW, sweepY - cy + 2);
          ctx.clip();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(runContours[fi], cx, cy, cardW, cardH);
          ctx.restore();

          if (localU > 0.005 && localU < 0.995) {
            const beamG = ctx.createLinearGradient(0, sweepY - 22, 0, sweepY + 4);
            beamG.addColorStop(0, "rgba(56, 232, 255, 0)");
            beamG.addColorStop(1, "rgba(56, 232, 255, 0.28)");
            ctx.fillStyle = beamG;
            ctx.fillRect(cx, sweepY - 22, cardW, 24);
            ctx.fillStyle = "#38e8ff";
            ctx.fillRect(cx, sweepY - 1.5, cardW, 3);
          }
        } else {
          // Stage 3: Crisp integer 46 px 2-color pixel-art sprite + animated height caliper & highlight sweep!
          const stepX = cardW / SPRITE_W;
          const stepY = cardH / SPRITE_H;
          ctx.fillStyle = "rgba(245, 166, 66, 0.38)";
          ctx.fillRect(cx, cy + FLOOR_Y * stepY, cardW, 2);

          // Crisp bottom-to-top quantization reveal on entry, then live warm sheen sweep across finished sprite!
          const revU = isCur ? clamp(localU / 0.32, 0, 1) : 1;
          const revTop = cy + cardH * (1 - easeOutCubic(revU));
          ctx.save();
          ctx.beginPath();
          ctx.rect(cx, revTop, cardW, cy + cardH - revTop);
          ctx.clip();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(runHero[fi], cx, cy, cardW, cardH);
          ctx.restore();

          if (isCur && revU < 0.99) {
            ctx.fillStyle = "#fbbf24";
            ctx.fillRect(cx, revTop - 1.5, cardW, 3);
          }

          // Subtle diagonal studio glass sheen sweeping across card 3 so every 60fps frame stays crisp & alive
          if (isCur && localU >= 0.22) {
            const shU = (localU - 0.22) / 0.78;
            const shX = cx + lerp(-cardW * 0.25, cardW * 1.25, shU);
            const shG = ctx.createLinearGradient(shX - 38, cy, shX + 38, cy + 28);
            shG.addColorStop(0, "rgba(255, 244, 200, 0)");
            shG.addColorStop(0.5, "rgba(255, 244, 200, 0.14)");
            shG.addColorStop(1, "rgba(255, 244, 200, 0)");
            ctx.fillStyle = shG;
            ctx.fillRect(cx, cy, cardW, cardH);
          }

          // Animated caliper expanding from center to exact 46 px sprite height!
          const sp = RUN_SPRITES[fi];
          const midY = cy + (sp.headY + FLOOR_Y) * 0.5 * stepY;
          const calU = isCur ? easeOutCubic(clamp((localU - 0.10) / 0.55, 0, 1)) : 1;
          const topY = lerp(midY, cy + sp.headY * stepY, calU);
          const botY = lerp(midY, cy + FLOOR_Y * stepY, calU);
          const calX = cx + cardW - 22;
          ctx.strokeStyle = "#fbbf24";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(calX - 6, topY); ctx.lineTo(calX, topY);
          ctx.lineTo(calX, botY); ctx.lineTo(calX - 6, botY);
          ctx.stroke();
          ctx.font = '700 13px "SF Mono", ui-monospace, monospace';
          ctx.fillStyle = "#fbbf24";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          ctx.fillText(`${Math.max(1, Math.round(46 * calU))} px`, calX - 8, midY);
        }
        ctx.restore();

        // Card header label
        ctx.font = `700 ${Math.round(clamp(cardW * 0.056, 13, 18))}px "SF Mono", ui-monospace, monospace`;
        ctx.fillStyle = isCur ? (i === 1 ? "#38e8ff" : "#fbbf24") : "#cbd5e1";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(labels[i], cx + cardW * 0.5, cy - 12);

        // Connector arrow between cards
        if (i < 2) {
          const ax = cx + cardW + gap * 0.5;
          const ay = cy + cardH * 0.5;
          ctx.fillStyle = i < activeIdx ? "#fbbf24" : "rgba(148, 172, 212, 0.4)";
          ctx.font = "700 28px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("→", ax, ay);
        }
        ctx.restore();
      }
    } else {
      // Vertical 9:16 TikTok: BIG centered hero drafting card morphing smoothly across all 3 stages!
      const cardW = Math.round(W * 0.58);
      const cardH = Math.round(cardW * (SPRITE_H / SPRITE_W));
      const cx = Math.round(W * 0.45 - cardW * 0.5); // Centered in TikTok safe horizontal band!
      const cy = Math.round(H * 0.30);

      // Determine smooth transitions between the 3 stages
      const tContour = clamp((u - 0.30) / 0.14, 0, 1);
      const tSprite  = clamp((u - 0.64) / 0.14, 0, 1);

      ctx.save();
      // Background plate smoothly transitions from light studio white -> darkroom drafting slate!
      const bgMix = easeInOut(tContour);
      const rBg = Math.round(lerp(240, 16, bgMix));
      const gBg = Math.round(lerp(239, 20, bgMix));
      const bBg = Math.round(lerp(234, 31, bgMix));
      ctx.fillStyle = `rgb(${rBg},${gBg},${bBg})`;
      ctx.fillRect(cx, cy, cardW, cardH);

      ctx.strokeStyle = activeIdx === 1 ? "#38e8ff" : "#fbbf24";
      ctx.lineWidth = 4;
      ctx.strokeRect(cx, cy, cardW, cardH);

      ctx.save();
      ctx.beginPath();
      ctx.rect(cx + 2, cy + 2, cardW - 4, cardH - 4);
      ctx.clip();

      // Layer 1: Reference frame with smooth optical registration sweep & subtle zoom
      if (tSprite < 0.99) {
        const refLocalU = clamp(u / 0.32, 0, 1);
        const zoom = 1.0 + easeInOut(refLocalU) * 0.04;
        const zw = cardW * zoom;
        const zh = cardH * zoom;
        const zx = cx - (zw - cardW) * 0.5;
        const zy = cy - (zh - cardH) * 0.52;
        ctx.save();
        ctx.globalAlpha = lerp(1.0, 0.22, bgMix) * (1.0 - tSprite);
        if (refImg && refImg.complete && refImg.naturalWidth > 0) {
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(refImg, zx, zy, zw, zh);
        } else {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(runThresh[fi], zx, zy, zw, zh);
        }
        // Optical registration scan bar during Stage 1
        if (u < 0.34) {
          const regY = cy + cardH * lerp(0.08, 0.94, easeInOut(refLocalU));
          ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
          ctx.fillRect(cx, regY - 16, cardW, 32);
          ctx.fillStyle = "#d97706";
          ctx.fillRect(cx, regY - 1.5, cardW, 3);
        }
        ctx.restore();
      }

      // Layer 2: Cyan pixel grid + continuous top-to-bottom scanning contour reveal!
      const stepX = cardW / SPRITE_W;
      const stepY = cardH / SPRITE_H;
      if (tContour > 0.01) {
        ctx.save();
        ctx.globalAlpha = tContour * (1.0 - tSprite * 0.55);
        ctx.strokeStyle = "rgba(56, 232, 255, 0.12)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let gx = 0; gx <= SPRITE_W; gx += 4) { ctx.moveTo(cx + gx * stepX, cy); ctx.lineTo(cx + gx * stepX, cy + cardH); }
        for (let gy = 0; gy <= SPRITE_H; gy += 4) { ctx.moveTo(cx, cy + gy * stepY); ctx.lineTo(cx + cardW, cy + gy * stepY); }
        ctx.stroke();

        const sweepU = clamp((u - 0.30) / 0.36, 0, 1);
        const sweepY = cy + cardH * easeInOut(sweepU);
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx, cy, cardW, sweepY - cy + 4);
        ctx.clip();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(runContours[fi], cx, cy, cardW, cardH);
        ctx.restore();

        if (sweepU > 0.005 && sweepU < 0.995) {
          const beamG = ctx.createLinearGradient(0, sweepY - 32, 0, sweepY + 4);
          beamG.addColorStop(0, "rgba(56, 232, 255, 0)");
          beamG.addColorStop(1, "rgba(56, 232, 255, 0.32)");
          ctx.fillStyle = beamG;
          ctx.fillRect(cx, sweepY - 32, cardW, 34);
          ctx.fillStyle = "#38e8ff";
          ctx.fillRect(cx, sweepY - 2, cardW, 4);
        }
        ctx.restore();
      }

      // Layer 3: Crisp 46 px 2-color pixel sprite + animated caliper + glass sheen sweep!
      if (tSprite > 0.01) {
        const spLocalU = clamp((u - 0.64) / 0.36, 0, 1);
        ctx.save();
        ctx.globalAlpha = easeOutCubic(tSprite);
        ctx.fillStyle = "rgba(245, 166, 66, 0.50)";
        ctx.fillRect(cx, cy + FLOOR_Y * stepY, cardW, 3);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(runHero[fi], cx, cy, cardW, cardH);

        // Smooth studio sheen sweeping left -> right across finished 46px sprite
        const shX = cx + lerp(-cardW * 0.25, cardW * 1.25, spLocalU);
        const shG = ctx.createLinearGradient(shX - 55, cy, shX + 55, cy + 40);
        shG.addColorStop(0, "rgba(255, 244, 200, 0)");
        shG.addColorStop(0.5, "rgba(255, 244, 200, 0.15)");
        shG.addColorStop(1, "rgba(255, 244, 200, 0)");
        ctx.fillStyle = shG;
        ctx.fillRect(cx, cy, cardW, cardH);

        // Animated caliper expanding cleanly to "46 px"
        const sp = RUN_SPRITES[fi];
        const midY = cy + (sp.headY + FLOOR_Y) * 0.5 * stepY;
        const calU = easeOutCubic(clamp(spLocalU / 0.60, 0, 1));
        const topY = lerp(midY, cy + sp.headY * stepY, calU);
        const botY = lerp(midY, cy + FLOOR_Y * stepY, calU);
        const calX = cx + cardW - 28;
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(calX - 10, topY); ctx.lineTo(calX, topY);
        ctx.lineTo(calX, botY); ctx.lineTo(calX - 10, botY);
        ctx.stroke();
        ctx.font = '700 24px "SF Mono", ui-monospace, monospace';
        ctx.fillStyle = "#fbbf24";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(`${Math.max(1, Math.round(46 * calU))} px`, calX - 14, midY);
        ctx.restore();
      }

      ctx.restore();

      // Clean 3-pill step bar directly below card (strictly inside TikTok safe zone!)
      const pillY = cy + cardH + 26;
      const shortLbls = lang === "pl" ? ["1. KLATKA", "2. OBRYS", "3. SPRITE"] : ["1. FRAME", "2. CONTOUR", "3. SPRITE"];
      const pw = Math.round((cardW - 20) / 3);
      for (let i = 0; i < 3; i++) {
        const px = cx + i * (pw + 10);
        const cur = i === activeIdx;
        ctx.fillStyle = cur ? (i === 1 ? "#38e8ff" : "#fbbf24") : "rgba(24, 30, 44, 0.85)";
        ctx.fillRect(px, pillY, pw, 44);
        ctx.strokeStyle = cur ? "#0b0e15" : "rgba(148, 172, 212, 0.32)";
        ctx.lineWidth = 2;
        ctx.strokeRect(px, pillY, pw, 44);
        ctx.font = '700 20px "SF Mono", ui-monospace, monospace';
        ctx.fillStyle = cur ? "#0b0e15" : "#94a3b8";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(shortLbls[i], px + pw * 0.5, pillY + 23);
      }
      ctx.restore();
    }
  }

  // ==================== MODE 2: 8-FRAME ONION SKIN -> LIVE RUN LOOP LONG EXPOSURE ====================
  function renderOnionAndRun(ctx, W, H, state) {
    const { time, phaseU = null, onionOnly = false, showCurves = true, portrait = false, lang = "en" } = state;
    // If phaseU is provided (video capture), 0..0.48 = onion skin stamp 1..8, 0.48..1.0 = full smooth run + long exposure!
    const showOnion = onionOnly || (phaseU !== null && phaseU < 0.48);

    const scale = portrait
      ? Math.max(5, Math.floor(W / 175)) // ~6x
      : Math.max(4, Math.floor(Math.min(W, H) / 160)); // ~6x
    const floorY = portrait ? Math.round(H * 0.64) : Math.round(H * 0.68);

    if (showOnion) {
      const localU = onionOnly ? clamp(((time * 0.36) % 1.0), 0, 1) : clamp(phaseU / 0.48, 0, 1);
      const floatPos = clamp(localU * 8.0, 0.001, 7.999);
      const curIdx = Math.floor(floatPos);
      const subU = floatPos - curIdx; // 0..1 smooth progress inside current frame slot!
      const visibleFrames = curIdx + 1;

      const marginX = portrait ? 84 : Math.round(W * 0.14);
      const spanW = portrait ? (W * 0.85 - marginX * 1.45) : (W - marginX * 2);
      const startX = portrait ? Math.round(W * 0.11) : marginX;

      drawScrollingFloor(ctx, 0, W, floorY, time * 110, 36 * scale, "rgba(245, 166, 66, 0.55)");

      // Continuous 60fps light-table scrubber track right beneath floor line
      const scrubX = startX + spanW * clamp(localU, 0, 1);
      ctx.save();
      ctx.fillStyle = "rgba(251, 191, 36, 0.34)";
      ctx.fillRect(startX, floorY + 2, Math.max(2, scrubX - startX), 4);
      ctx.fillStyle = "#fde047";
      ctx.fillRect(scrubX - 2, floorY - 3, 4, 14);
      ctx.restore();

      // Draw translucent animator's onion skin frames 1..visibleFrames fanned left -> right with continuous glide-in!
      const headPts = [];
      for (let i = 0; i < visibleFrames; i++) {
        const targetX = startX + (spanW * i) / 7;
        const prevX = i > 0 ? (startX + (spanW * (i - 1)) / 7) : (targetX - spanW * 0.08);
        const isLast = i === visibleFrames - 1;
        const glide = isLast ? easeOutCubic(subU) : 1.0;
        const fx = lerp(prevX, targetX, glide);
        const alpha = isLast ? lerp(0.35, 1.0, glide) : (0.28 + (i / 8) * 0.42);
        drawSpriteAt(ctx, isLast ? runHero[i] : runOnion[i], fx, floorY, scale, 0, alpha);

        const sp = RUN_SPRITES[i];
        headPts.push([fx + (sp.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - sp.headY) * scale - scale * 1.6]);

        // Frame index tick right underneath floor line
        ctx.save();
        ctx.font = `700 ${portrait ? 22 : 16}px "SF Mono", ui-monospace, monospace`;
        ctx.fillStyle = isLast ? "#fbbf24" : "rgba(180, 198, 224, 0.58)";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(String(i + 1), targetX, floorY + 16);
        ctx.restore();
      }

      // Connect head-bob wave across all visible onion-skin poses!
      if (showCurves && headPts.length >= 2) {
        const avgY = headPts.reduce((a, p) => a + p[1], 0) / headPts.length;
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(startX - 24, avgY);
        ctx.lineTo(startX + spanW + 24, avgY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 3;
        ctx.lineJoin = "round";
        ctx.beginPath();
        headPts.forEach(([px, py], i) => i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py));
        ctx.stroke();
        ctx.fillStyle = "#fff9db";
        for (const [px, py] of headPts) {
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Subtle studio light-table badge
      ctx.save();
      const bx = portrait ? 62 : Math.round(W * 0.06);
      const by = portrait ? Math.round(H * 0.30) : Math.round(H * 0.14);
      const txt = lang === "pl" ? `ONION SKIN · ${visibleFrames} / 8 KLATEK` : `ONION SKIN · ${visibleFrames} / 8 FRAMES`;
      ctx.font = `700 ${portrait ? 24 : 18}px "SF Mono", ui-monospace, monospace`;
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = "rgba(11, 14, 22, 0.86)";
      ctx.fillRect(bx, by, tw + 26, portrait ? 42 : 34);
      ctx.fillStyle = "#fbbf24";
      ctx.fillRect(bx, by, 4, portrait ? 42 : 34);
      ctx.fillStyle = "#f4f6fb";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, bx + 14, by + (portrait ? 22 : 18));
      ctx.restore();
    } else {
      // Full-speed smooth 8-frame run loop with crisp chronophotographic long exposure!
      const runnerX = portrait ? Math.round(W * 0.68) : Math.round(W * 0.74);
      drawLongExposureRunner(ctx, {
        clipX: 0, clipY: 0, clipW: W, clipH: H,
        runnerX, floorY, scale,
        time, isTraced: true, showCurves, showTrails: true,
        exposureCount: portrait ? 13 : 18, dtStrobe: 0.072,
        badgeText: lang === "pl" ? "8 KLATEK · PŁYNNA PĘTLA + LONG EXPOSURE" : "8-FRAME LOOP · LONG EXPOSURE",
        badgeSub: lang === "pl" ? "nierówny rytm kroków i naturalny ciężar" : "real weight transfer & stride arcs",
        badgeColor: "#fbbf24",
        badgeY: portrait ? Math.round(H * 0.255) : Math.round(H * 0.14),
      });
    }
  }

  // ==================== MODE 3: 11-FRAME RUNNING JUMP + STIFF MID-AIR TURNAROUND PiP ====================
  // Real horizontal & vertical flight path matching Muybridge Plate 159 (frames 0..10)!
  // Jump sub-timeline `ju` in [0 .. 1]:
  //   0.00 -> 0.18: fast run-in to stone ledge takeoff
  //   0.18 -> 0.74: 11-frame committed Muybridge running broad jump across the chasm!
  //   0.74 -> 1.00: deep landing crouch absorption + subtle dust burst settling on far ledge!
  function evalTracedJumpPose(ju) {
    if (ju < 0.18) {
      const p = ju / 0.18;
      const fi = sampleRunFrameIdx(p * 1.15);
      return {
        kind: "run", fi,
        xNorm: lerp(0.10, 0.27, p),
        liftPx: 0,
        sprite: RUN_SPRITES[fi],
        heroCanvas: runHero[fi],
        trailFn: (pi) => runTrails[pi][fi],
      };
    }
    if (ju < 0.74) {
      const jp = (ju - 0.18) / 0.56; // 0..1 across 11 frames!
      const fIdx = Math.min(10, Math.floor(jp * 11));
      const sp = JUMP_SPRITES[fIdx];
      // Horizontal motion: real slight slowdown only at heel strike (f9..f10)
      const xNorm = lerp(0.27, 0.80, Math.pow(jp, 0.94));
      // Combine Muybridge's measured liftPx with smooth parabolic interpolation between frames
      const nextSp = JUMP_SPRITES[Math.min(10, fIdx + 1)];
      const sub = (jp * 11) - fIdx;
      const liftPx = lerp(sp.liftPx, nextSp.liftPx, sub * 0.65);
      return {
        kind: "jump", fi: fIdx,
        xNorm, liftPx,
        sprite: sp,
        heroCanvas: jumpHero[fIdx],
        trailFn: (pi) => jumpTrails[pi][fIdx],
      };
    }
    // Landed crouch hold (frame 11 / idx 10, settling slightly forward as shock absorbs!)
    const lp = (ju - 0.74) / 0.26;
    const sp = JUMP_SPRITES[10];
    return {
      kind: "land", fi: 10,
      xNorm: 0.80 + easeOutCubic(lp) * 0.025,
      liftPx: 0,
      landProg: lp,
      sprite: sp,
      heroCanvas: jumpHero[10],
      trailFn: (pi) => jumpTrails[pi][10],
    };
  }

  function renderRunningJump(ctx, W, H, state) {
    const { time, jumpProgress = null, showCurves = true, portrait = false, lang = "en" } = state;
    // Interactive loop in FX Lab (~4.6s per jump), or exact deterministic progress in video capture!
    const ju = jumpProgress !== null ? clamp(jumpProgress, 0, 1) : ((time % 4.6) / 4.6);

    const scale = portrait
      ? Math.max(4, Math.floor(W / 225)) // 4x on 1080x1920 -> crisp arch cleanly inside safe zone!
      : Math.max(4, Math.floor(Math.min(W, H) / 185)); // 5x on 1920x1080
    const floorY = portrait ? Math.round(H * 0.68) : Math.round(H * 0.72);
    const stageLeft = portrait ? 44 : Math.round(W * 0.07);
    const stageRight = portrait ? Math.round(W * 0.84) : Math.round(W * 0.93);
    const stageW = stageRight - stageLeft;

    // Draw clean architectural stone chasm (takeoff ledge left, gap in center, landing ledge right!)
    const gapL = stageLeft + Math.round(stageW * 0.30);
    const gapR = stageLeft + Math.round(stageW * 0.72);
    ctx.save();
    // Chasm abyss glow
    const abyss = ctx.createLinearGradient(0, floorY, 0, H);
    abyss.addColorStop(0, "rgba(4, 6, 11, 0.85)");
    abyss.addColorStop(1, "rgba(3, 4, 8, 0.98)");
    ctx.fillStyle = abyss;
    ctx.fillRect(gapL, floorY, gapR - gapL, H - floorY);

    // Stone ledges (left takeoff + right landing)
    for (const [lx, lw] of [[0, gapL], [gapR, W - gapR]]) {
      ctx.fillStyle = "#161b28";
      ctx.fillRect(lx, floorY, lw, H - floorY);
      // Stone brick mortar lines (minimal, classy, zero game rip)
      ctx.strokeStyle = "rgba(120, 145, 185, 0.14)";
      ctx.lineWidth = 1;
      for (let by = floorY + 26; by < H; by += 26) {
        ctx.beginPath(); ctx.moveTo(lx, by); ctx.lineTo(lx + lw, by); ctx.stroke();
      }
      // Crisp top highlight lip
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(lx, floorY, lw, 3);
      ctx.fillStyle = "rgba(255, 244, 214, 0.32)";
      ctx.fillRect(lx, floorY + 3, lw, 1.5);
    }
    // Ledge vertical edges
    ctx.fillStyle = "rgba(245, 158, 11, 0.45)";
    ctx.fillRect(gapL - 2, floorY, 2, 120);
    ctx.fillRect(gapR, floorY, 2, 120);
    ctx.restore();

    // Paint distinct chronophotographic exposures along the committed jump arch (each of the 11 poses legible!)
    const headArc = [];
    const totalSamples = 14;
    for (let k = 0; k < totalSamples; k++) {
      const su = (k / totalSamples) * ju;
      if (ju - su < 0.032) continue;
      const p = evalTracedJumpPose(su);
      const px = stageLeft + p.xNorm * stageW;
      const fade = su / Math.max(ju, 0.001);
      const alpha = 0.16 + Math.pow(fade, 1.25) * 0.52;
      const palIdx = Math.min(4, Math.floor(fade * 5));
      drawSpriteAt(ctx, p.trailFn(palIdx), px, floorY, scale, p.liftPx, alpha);
      headArc.push([px + (p.sprite.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - p.sprite.headY + p.liftPx) * scale]);
    }

    // Current hero pose
    const cur = evalTracedJumpPose(ju);
    const curX = stageLeft + cur.xNorm * stageW;
    headArc.push([curX + (cur.sprite.headX - SPRITE_W * 0.5) * scale, floorY - (FLOOR_Y - cur.sprite.headY + cur.liftPx) * scale]);

    // Glowing committed parabolic trajectory arc!
    if (showCurves && headArc.length >= 2) {
      ctx.save();
      ctx.strokeStyle = "rgba(253, 224, 71, 0.90)";
      ctx.lineWidth = Math.max(2.5, scale * 0.55);
      ctx.lineJoin = "round";
      ctx.beginPath();
      headArc.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y - scale) : ctx.lineTo(x, y - scale));
      ctx.stroke();
      ctx.restore();
    }

    // Crisp foreground jumping/landing sprite!
    drawSpriteAt(ctx, cur.heroCanvas, curX, floorY, scale, cur.liftPx, 1.0);

    // Impact pixel dust cloud + landing shockwave pulse along the stone lip & committed arc (`ju >= 0.72` -> 1.00!)
    if (ju >= 0.72) {
      const dp = clamp((ju - 0.72) / 0.28, 0, 1);
      ctx.save();
      // Expanding golden landing shockwave along the stone ledge surface
      const waveR = easeOutCubic(dp) * stageW * 0.34;
      const waveA = (1 - dp) * 0.72;
      const waveG = ctx.createRadialGradient(curX, floorY, Math.max(2, waveR * 0.65), curX, floorY, Math.max(8, waveR));
      waveG.addColorStop(0, "rgba(254, 240, 138, 0)");
      waveG.addColorStop(0.7, `rgba(251, 191, 36, ${waveA.toFixed(2)})`);
      waveG.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.fillStyle = waveG;
      ctx.fillRect(Math.max(gapR, curX - waveR), floorY - 12, Math.min(W, curX + waveR) - Math.max(gapR, curX - waveR), 24);

      // Luminous tracer dot gliding along the 11-frame parabolic arc on landing to highlight commitment!
      if (showCurves && headArc.length >= 2) {
        const tIdx = clamp(dp * (headArc.length - 1), 0, headArc.length - 1);
        const i0 = Math.floor(tIdx);
        const i1 = Math.min(headArc.length - 1, i0 + 1);
        const f = tIdx - i0;
        const gx = lerp(headArc[i0][0], headArc[i1][0], f);
        const gy = lerp(headArc[i0][1], headArc[i1][1], f) - scale;
        const glow = ctx.createRadialGradient(gx, gy, 1, gx, gy, scale * 7);
        glow.addColorStop(0, "rgba(255, 251, 214, 0.95)");
        glow.addColorStop(0.35, "rgba(251, 191, 36, 0.45)");
        glow.addColorStop(1, "rgba(251, 191, 36, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(gx, gy, scale * 7, 0, Math.PI * 2);
        ctx.fill();
      }

      // 16 crisp pixel dust blocks bursting outward & drifting cleanly until hard cut at 14.80s
      for (let i = 0; i < 16; i++) {
        const ang = -Math.PI * (0.06 + (i / 15) * 0.88);
        const spd = (26 + (i % 4) * 20) * scale * 0.34;
        const dx = Math.cos(ang) * spd * easeOutCubic(dp) + (i - 7.5) * 5;
        const dy = Math.sin(ang) * spd * easeOutCubic(dp) * 0.68 + dp * dp * 14;
        const sz = Math.max(4, Math.round((1 - dp * 0.45) * scale * 1.55));
        ctx.fillStyle = `rgba(246, 224, 170, ${(1 - dp * 0.88) * 0.90})`;
        ctx.fillRect(Math.round(curX + dx), Math.round(floorY - 4 + dy - sz), sz, sz);
      }
      ctx.restore();
    }

    // Frame readout badge for committed 11-frame jump
    {
      const bx = stageLeft;
      const by = portrait ? Math.round(H * 0.245) : Math.round(H * 0.14);
      const jumpFrameNum = cur.kind === "run" ? 0 : (cur.fi + 1);
      const txt = cur.kind === "run"
        ? (lang === "pl" ? "ROZBIEG → SKOK" : "APPROACH → LEAP")
        : (lang === "pl"
            ? `SKOK Z ROZBIEGU · ${String(jumpFrameNum).padStart(2, "0")} / 11 KLATEK`
            : `RUNNING JUMP · FRAME ${String(jumpFrameNum).padStart(2, "0")} / 11`);
      ctx.save();
      ctx.font = `700 ${portrait ? 22 : 17}px "SF Mono", ui-monospace, monospace`;
      const tw = ctx.measureText(txt).width;
      const bh = portrait ? 40 : 34;
      ctx.fillStyle = "rgba(11, 14, 22, 0.88)";
      ctx.fillRect(bx, by, tw + 24, bh);
      ctx.fillStyle = cur.kind === "land" ? "#4ade80" : "#fbbf24";
      ctx.fillRect(bx, by, 4, bh);
      ctx.fillStyle = "#f4f6fb";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, bx + 14, by + bh * 0.5 + 1);
      ctx.restore();
    }

    // ==================== INSET PiP WINDOW: STIFF SPRITE REVERSES 180° IN MID-AIR! ====================
    const pipW = portrait ? Math.round(W * 0.41) : Math.round(W * (W < 960 ? 0.36 : 0.27));
    const pipH = Math.round(pipW * (W < 960 && !portrait ? 0.64 : 0.58));
    // Strictly inside safe zone on BOTH TikTok (upper-right above chasm, y: 575..830, x: 465..908!) AND X!
    const pipX = portrait ? Math.round(W * 0.43) : Math.round(W - pipW - W * 0.04);
    const pipY = portrait ? Math.round(H * 0.30) : Math.round(H * 0.11);
    const pipScale = Math.max(1.5, Math.min(4, Math.floor((pipH - 36) / 60) || 1.5));
    const pipFloorY = pipY + Math.round(pipH * 0.84);

    ctx.save();
    // PiP dark blueprint frame
    ctx.fillStyle = "rgba(10, 13, 21, 0.94)";
    ctx.fillRect(pipX, pipY, pipW, pipH);
    ctx.strokeStyle = "#f87171";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(pipX, pipY, pipW, pipH);

    // Clip inside PiP
    ctx.save();
    ctx.beginPath();
    ctx.rect(pipX + 2, pipY + 2, pipW - 4, pipH - 4);
    ctx.clip();

    // Small chasm inside PiP
    const pGapL = pipX + Math.round(pipW * 0.42);
    const pGapR = pipX + Math.round(pipW * 0.78);
    ctx.fillStyle = "#1d2436";
    ctx.fillRect(pipX, pipFloorY, pGapL - pipX, pipH);
    ctx.fillRect(pGapR, pipFloorY, pipX + pipW - pGapR, pipH);
    ctx.fillStyle = "#60a5fa";
    ctx.fillRect(pipX, pipFloorY, pGapL - pipX, 2);
    ctx.fillRect(pGapR, pipFloorY, pipX + pipW - pGapR, 2);

    // Stiff sprite jumps right (0.14..0.46), then ABSURDLY REVERSES 180° IN MID-AIR (0.46..0.78) back onto left ledge!
    function evalStiffPip(u) {
      if (u < 0.14) {
        const p = u / 0.14;
        return { x: lerp(0.14, 0.38, p), lift: 0, flip: false, air: false, fi: Math.floor(p * 3) % 3 };
      }
      if (u < 0.48) {
        const p = (u - 0.14) / 0.34;
        return { x: lerp(0.38, 0.64, p), lift: Math.sin(p * Math.PI * 0.5) * 20, flip: false, air: true, fi: 0 };
      }
      if (u < 0.76) {
        // INSTANT MID-AIR 180° U-TURN BACKWARDS!
        const p = (u - 0.48) / 0.28;
        return { x: lerp(0.64, 0.28, p), lift: Math.cos(p * Math.PI * 0.5) * 20, flip: true, air: true, fi: 0 };
      }
      // Keeps comically jogging backward on the left ledge after canceling its own jump!
      const p = (u - 0.76) / 0.24;
      return { x: lerp(0.28, 0.08, p), lift: 0, flip: true, air: false, fi: Math.floor(p * 4) % 3 };
    }

    // Draw hairpin zig-zag trail inside PiP!
    const pipPts = [];
    for (let k = 0; k < 18; k++) {
      const su = (k / 18) * ju;
      if (ju - su < 0.02) continue;
      const sp = evalStiffPip(su);
      const sx = pipX + sp.x * pipW;
      const alpha = 0.12 + (su / Math.max(ju, 0.001)) * 0.45;
      const img = sp.air ? (sp.flip ? stiffJumpTrailL : stiffJumpTrailR) : stiffTrails[3][sp.fi];
      drawSpriteAt(ctx, img, sx, pipFloorY, pipScale, sp.lift, alpha);
      pipPts.push([sx, pipFloorY - (FLOOR_Y - 12 + sp.lift) * pipScale, sp.flip]);
    }
    const curPip = evalStiffPip(ju);
    const curPipX = pipX + curPip.x * pipW;
    pipPts.push([curPipX, pipFloorY - (FLOOR_Y - 12 + curPip.lift) * pipScale, curPip.flip]);

    if (pipPts.length >= 2) {
      ctx.lineWidth = 2;
      for (let i = 1; i < pipPts.length; i++) {
        ctx.strokeStyle = pipPts[i][2] ? "#f87171" : "#60a5fa";
        ctx.beginPath();
        ctx.moveTo(pipPts[i - 1][0], pipPts[i - 1][1]);
        ctx.lineTo(pipPts[i][0], pipPts[i][1]);
        ctx.stroke();
      }
    }
    const curPipImg = curPip.air
      ? (curPip.flip ? stiffJumpHeroFlip : stiffJumpHero)
      : (curPip.flip ? stiffHeroFlip[curPip.fi] : stiffHero[curPip.fi]);
    drawSpriteAt(ctx, curPipImg, curPipX, pipFloorY, pipScale, curPip.lift, 1.0);

    // PiP header strip (auto-fits width cleanly on every viewport!)
    const pipHdrH = portrait ? 32 : 24;
    ctx.fillStyle = curPip.flip ? "rgba(239, 68, 68, 0.90)" : "rgba(30, 41, 59, 0.90)";
    ctx.fillRect(pipX + 2, pipY + 2, pipW - 4, pipHdrH);
    const pipLbl = curPip.flip
      ? (lang === "pl" ? "SZTYWNY · ↩ ZAWRACA W LOCIE!" : "STIFF · ↩ MID-AIR U-TURN!")
      : (lang === "pl" ? "SZTYWNY · 3 KLATKI" : "STIFF · 3 FRAMES");
    let pFs = portrait ? 16 : 12;
    ctx.font = `700 ${pFs}px "SF Mono", ui-monospace, monospace`;
    while (ctx.measureText(pipLbl).width > pipW - 20 && pFs > 9) {
      pFs -= 1;
      ctx.font = `700 ${pFs}px "SF Mono", ui-monospace, monospace`;
    }
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(pipLbl, pipX + 10, pipY + 2 + pipHdrH * 0.5 + 1);

    ctx.restore();
    ctx.restore();
  }

  return {
    render(ctx, W, H, state) {
      drawDarkroomBg(ctx, W, H);
      const mode = state.mode ?? 0;
      const r = state.stageRect;
      if (r && r.w > 200 && r.h > 180) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.translate(r.x, r.y);
        if (mode === 0) renderSplitLongExposure(ctx, r.w, r.h, state);
        else if (mode === 1) renderTracingWorkbench(ctx, r.w, r.h, state);
        else if (mode === 2) renderOnionAndRun(ctx, r.w, r.h, state);
        else renderRunningJump(ctx, r.w, r.h, state);
        ctx.restore();
      } else {
        if (mode === 0) renderSplitLongExposure(ctx, W, H, state);
        else if (mode === 1) renderTracingWorkbench(ctx, W, H, state);
        else if (mode === 2) renderOnionAndRun(ctx, W, H, state);
        else renderRunningJump(ctx, W, H, state);
      }
    },
  };
}
