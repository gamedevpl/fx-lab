// FX Lab #38 — Step 5: Playable 1989 2.5D Oblique VGA Dungeon
// Original procedural pixel-art side-scroller showcasing all 47 rotoscoped frames:
//   8-frame sprint · 11-frame broad jump · 7-frame crouch-to-sprint launch ·
//   13-frame ledge grab & climb-up · 7-frame 180° barefoot skid turnaround · idle.

import {
  SPRITE_W, SPRITE_H, FLOOR_Y,
  RUN_SPRITES, JUMP_SPRITES,
  STIFF_RUN_SPRITES, STIFF_JUMP_SPRITE,
  IDLE_SPRITE, RISE_SPRITES, CLIMB_SPRITES, TURN_SPRITES,
} from "./sprites.js?v=26";

// Native 1989 DOS VGA 16:9 viewport (integer-scaled crisply onto any canvas!)
const LW = 320;
const LH = 180;
const OBL = 13; // 45-degree pseudo-isometric 2.5D extrusion

// Authentic 1989 VGA cool-slate dungeon palette
const C_VOID      = "#000000";
const C_NAVY_DEEP = "#0c203c";
const C_NAVY_DARK = "#1c304d";
const C_SLATE_DK  = "#304559";
const C_SLATE_MID = "#455d71";
const C_DECK      = "#5d7182";
const C_STONE     = "#798696";
const C_RIM       = "#bec7cf";
const C_IRON_DK   = "#555555";
const C_IRON_LT   = "#aaaaaa";
const C_WHITE     = "#ffffff";

const HERO_PAL = { c1: "#ffffdb", c2: "#dbbaa2", c3: "#b27161", skin: "#df826d", hair: "#ba9200" };

// Zero-foot-slide kinematics measured directly from RUN_SPRITES stance travel!
const RUN_CYCLE_SEC = 0.68 / 0.94; // 0.7234s full 2-stride cycle
const RUN_SPEED = 116.0;           // exact zero-slide speed (world px/s)
const RUN_WEIGHTS = [0.95, 1.05, 1.00, 1.05, 0.95, 1.05, 1.00, 1.05];
const RUN_CUM = [];
{
  let acc = 0;
  const tot = RUN_WEIGHTS.reduce((a, b) => a + b, 0);
  for (const w of RUN_WEIGHTS) { acc += w / tot; RUN_CUM.push(acc); }
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutCubic(t) { return 1 - Math.pow(1 - clamp(t, 0, 1), 3); }
function easeInOut(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
function hash2(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function sampleRunFrameIdx(phase01) {
  const p = ((phase01 % 1) + 1) % 1;
  for (let i = 0; i < RUN_CUM.length; i++) if (p < RUN_CUM[i]) return i;
  return 0;
}

function buildSpritePair(sp) {
  const mk = (flipX) => {
    const c = document.createElement("canvas");
    c.width = SPRITE_W; c.height = SPRITE_H;
    const g = c.getContext("2d");
    for (let y = 0; y < SPRITE_H; y++) {
      const row = sp.rows[y];
      for (let x = 0; x < SPRITE_W; x++) {
        const ch = row[x];
        if (ch === ".") continue;
        if (ch === "#") g.fillStyle = HERO_PAL.c1;
        else if (ch === "d" || ch === "o") g.fillStyle = HERO_PAL.c2;
        else if (ch === "b") g.fillStyle = HERO_PAL.c3;
        else if (ch === "s") g.fillStyle = HERO_PAL.skin;
        else if (ch === "h") g.fillStyle = HERO_PAL.hair;
        else g.fillStyle = HERO_PAL.c1;
        g.fillRect(flipX ? (SPRITE_W - 1 - x) : x, y, 1, 1);
      }
    }
    return c;
  };
  return { r: mk(false), l: mk(true) };
}

// ==================== PROCEDURAL RETRO DUNGEON WEB AUDIO ====================
function createDungeonSfx() {
  let ac = null;
  let noiseBuf = null;
  function ensure() {
    if (typeof window === "undefined") return null;
    if (window.FXLAB?.audio && window.FXLAB.audio.muted) return null;
    if (!ac) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      ac = new Ctx();
      const len = Math.floor(ac.sampleRate * 0.5);
      noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (ac.state === "suspended") ac.resume().catch(() => {});
    return ac;
  }
  function tone(f0, f1, dur, gain = 0.08, type = "triangle", delay = 0) {
    const ctx = ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, now);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g); g.connect(ctx.destination);
    o.start(now); o.stop(now + dur + 0.02);
  }
  function burst(fc, q, dur, gain = 0.08, delay = 0) {
    const ctx = ensure();
    if (!ctx || !noiseBuf) return;
    const now = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass"; f.frequency.setValueAtTime(fc, now); f.Q.setValueAtTime(q, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    s.connect(f); f.connect(g); g.connect(ctx.destination);
    s.start(now); s.stop(now + dur + 0.02);
  }
  return {
    step()    { tone(132, 48, 0.08, 0.075, "sine"); burst(1800, 1.4, 0.05, 0.045); },
    skid()    { burst(2200, 1.0, 0.22, 0.065); tone(160, 72, 0.14, 0.05, "triangle"); },
    jump()    { burst(950, 0.9, 0.16, 0.06); tone(150, 220, 0.12, 0.055, "sine"); },
    land()    { tone(135, 36, 0.20, 0.13, "sine"); burst(720, 0.8, 0.14, 0.085); },
    grab()    { burst(1400, 1.5, 0.09, 0.09); tone(210, 95, 0.09, 0.08, "triangle"); },
    climb()   { burst(1100, 1.2, 0.14, 0.055); tone(120, 165, 0.14, 0.045, "sine"); },
    plate()   { burst(1200, 1.8, 0.10, 0.10); tone(110, 58, 0.12, 0.11, "square"); },
    gate()    { burst(240, 2.0, 0.45, 0.07); tone(140, 175, 0.40, 0.045, "sawtooth"); },
    spikes()  { tone(1680, 1320, 0.18, 0.075, "sawtooth"); tone(2420, 1980, 0.14, 0.055, "triangle"); burst(4200, 2.0, 0.14, 0.06); },
    crumble() { burst(480, 0.9, 0.22, 0.08); tone(105, 42, 0.18, 0.07, "triangle"); },
    hurt()    { tone(220, 75, 0.28, 0.13, "sawtooth"); burst(620, 1.0, 0.22, 0.09); },
    win()     {
      // Iconic Persian Phrygian dominant fanfare!
      const notes = [293.66, 311.13, 369.99, 440.0, 587.33];
      notes.forEach((f, i) => tone(f, f, 0.28, 0.08, "triangle", i * 0.095));
    },
  };
}

// ==================== 1989 2.5D OBLIQUE DUNGEON DRAWING PRIMITIVES ====================
function drawStoneBlock(g, x, y, w, h, seed, darkMode = false) {
  if (w <= 2 || h <= 2) return;
  const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
  const colMain  = darkMode ? C_SLATE_MID : C_STONE;
  const colBevel = darkMode ? C_SLATE_DK  : C_SLATE_MID;
  const colDeep  = darkMode ? C_NAVY_DEEP : C_NAVY_DARK;
  const colRim   = darkMode ? "#55697d"   : C_RIM;

  g.fillStyle = C_NAVY_DEEP;
  g.fillRect(rx, ry, rw, rh);
  g.fillStyle = colMain;
  g.fillRect(rx + 2, ry + 1, Math.max(0, rw - 4), Math.max(0, rh - 2));
  g.fillRect(rx + 1, ry + 2, Math.max(0, rw - 2), Math.max(0, rh - 4));
  g.fillStyle = colBevel;
  if (rw > 4) g.fillRect(rx + rw - 3, ry + 2, 2, Math.max(0, rh - 4));
  if (rh > 4) g.fillRect(rx + 2, ry + rh - 3, Math.max(0, rw - 4), 2);
  g.fillStyle = colDeep;
  g.fillRect(rx + rw - 2, ry + 3, 1, Math.max(0, rh - 5));
  g.fillRect(rx + 3, ry + rh - 2, Math.max(0, rw - 5), 1);

  if (rw >= 8 && rh >= 8) {
    g.fillStyle = colRim;
    g.fillRect(rx + 2, ry + 1, Math.min(4, rw - 5), 1);
    g.fillRect(rx + 1, ry + 2, 1, 2);
  }
  const h1 = hash2(seed, 11);
  const h2 = hash2(seed, 29);
  if (h1 > 0.56 && rw >= 14 && rh >= 12) {
    const nx = rx + 4 + Math.floor(h2 * (rw - 10));
    const ny = (h1 > 0.78) ? ry + 1 : ry + rh - 4;
    g.fillStyle = colDeep; g.fillRect(nx, ny, 3, 2);
    g.fillStyle = colBevel; g.fillRect(nx - 1, ny + 1, 5, 1);
  }
  if (h2 > 0.42 && rw >= 10 && rh >= 10) {
    g.fillStyle = colBevel;
    g.fillRect(rx + 4 + Math.floor(h1 * (rw - 8)), ry + 4 + Math.floor(h2 * (rh - 8)), 1, 1);
  }
}

function drawVoidBrickCluster(g, sx, sy, seed) {
  const rx = Math.round(sx), ry = Math.round(sy);
  if (rx < -42 || rx > LW + 42) return;
  const pat = [[6, 0, 12], [20, 0, 8], [0, 5, 10], [12, 5, 13], [27, 5, 6], [4, 10, 14], [20, 10, 10], [10, 15, 9]];
  for (let i = 0; i < pat.length; i++) {
    const [bx, by, bw] = pat[i];
    if (hash2(seed + i, 7) < 0.18) continue;
    g.fillStyle = C_NAVY_DARK;
    g.fillRect(rx + bx, ry + by + 3, bw, 1);
    g.fillRect(rx + bx + bw - 1, ry + by, 1, 4);
    g.fillStyle = C_SLATE_DK;
    g.fillRect(rx + bx + 1, ry + by + 2, Math.max(1, bw - 3), 1);
  }
}

function drawVgaTorch(g, sx, sy, t, seed) {
  const rx = Math.round(sx), ry = Math.round(sy);
  if (rx < -20 || rx > LW + 20) return;
  g.fillStyle = C_IRON_DK;
  g.fillRect(rx - 4, ry, 9, 2);
  g.fillRect(rx - 3, ry + 2, 7, 2);
  g.fillRect(rx - 2, ry + 4, 5, 4);
  g.fillRect(rx - 1, ry + 8, 3, 6);
  g.fillRect(rx, ry + 14, 1, 4);
  g.fillStyle = C_IRON_LT;
  g.fillRect(rx - 4, ry, 8, 1);
  g.fillRect(rx - 2, ry + 2, 2, 5);
  g.fillRect(rx - 1, ry + 7, 1, 6);
  g.fillStyle = C_WHITE;
  g.fillRect(rx - 3, ry, 3, 1);

  const fStep = Math.floor(t * 13 + seed * 5);
  const w1 = (fStep % 3) - 1;
  const w2 = ((fStep + 1) % 3) - 1;
  const fh = 12 + (fStep % 4);
  g.fillStyle = "#e70000";
  g.fillRect(rx - 3 + w1, ry - fh + 4, 7, 3);
  g.fillRect(rx - 2 + w2, ry - fh + 1, 4, 4);
  g.fillRect(rx + w2, ry - fh - 1, 2, 2);
  g.fillStyle = "#ff8600";
  g.fillRect(rx - 4, ry - 5, 8, 5);
  g.fillRect(rx - 3 + w1, ry - 9, 7, 5);
  g.fillRect(rx - 2 + w2, ry - fh + 3, 5, Math.max(3, fh - 9));
  g.fillStyle = "#ffff00";
  g.fillRect(rx - 2, ry - 4, 5, 4);
  g.fillRect(rx - 1 + (w1 > 0 ? 1 : 0), ry - 7, 3, 4);
}

function drawObliqueDeck(g, sx0, sx1, yFront, oblDepth, worldX0, opts = {}) {
  const { isPlate = false, plateDrop = 0, cutRight = false, isLoose = false } = opts;
  const w = Math.round(sx1 - sx0);
  if (w <= 0) return;
  const rx0 = Math.round(sx0);
  if (rx0 + w + oblDepth < -4 || rx0 > LW + 4) return;
  const yf = Math.round(yFront + plateDrop);

  for (let d = 1; d <= oblDepth; d++) {
    const yy = yf - d;
    const lx = rx0 + d;
    g.fillStyle = isPlate
      ? (d <= 2 ? C_RIM : C_STONE)
      : (isLoose && d === 1 ? "#8b98a8" : (d === oblDepth ? C_SLATE_MID : C_DECK));
    g.fillRect(lx, yy, w, 1);

    const firstSeam = Math.ceil(worldX0 / 32) * 32;
    g.fillStyle = C_SLATE_DK;
    for (let wx = firstSeam; wx < worldX0 + w; wx += 32) {
      const smX = Math.round(lx + (wx - worldX0));
      if (smX >= lx && smX < lx + w) g.fillRect(smX, yy, 1, 1);
    }
    const tileStart = Math.floor(worldX0 / 8) * 8;
    for (let wx = tileStart; wx < worldX0 + w; wx += 8) {
      const h = hash2(wx >> 3, d * 19 + Math.round(yFront));
      if (h > 0.74) {
        const px = Math.round(lx + (wx - worldX0) + Math.floor(h * 7));
        if (px >= lx && px < lx + w) {
          g.fillStyle = h > 0.89 ? C_STONE : C_SLATE_MID;
          g.fillRect(px, yy, 1, 1);
        }
      }
    }
  }
  if (cutRight) {
    for (let d = 0; d <= oblDepth; d++) {
      g.fillStyle = C_RIM;
      g.fillRect(rx0 + w + d - 1, yf - d, 1, 1);
    }
  }
  g.fillStyle = isPlate ? C_RIM : (isLoose ? "#8e9cac" : C_STONE);
  g.fillRect(rx0, yf, w, 2);
  g.fillStyle = C_SLATE_MID;
  g.fillRect(rx0, yf + 2, w, 2);
  g.fillStyle = C_NAVY_DEEP;
  g.fillRect(rx0, yf + 4, w, 1);

  const firstSeam = Math.ceil(worldX0 / 32) * 32;
  g.fillStyle = C_SLATE_DK;
  for (let wx = firstSeam; wx < worldX0 + w; wx += 32) {
    const jx = Math.round(rx0 + (wx - worldX0));
    if (jx >= rx0 && jx < rx0 + w) g.fillRect(jx, yf, 1, 4);
  }
}

function drawFoundationWall(g, sx0, sx1, yTop, yBot, worldX0, darkMode = false) {
  const rx0 = Math.round(sx0), rx1 = Math.round(sx1);
  if (rx1 <= -32 || rx0 >= LW + 32 || rx1 <= rx0) return;
  g.save();
  g.beginPath();
  g.rect(rx0, yTop, rx1 - rx0, yBot - yTop);
  g.clip();
  const bw = 32, bh = 22;
  const rows = Math.ceil((yBot - yTop) / bh) + 1;
  for (let r = 0; r < rows; r++) {
    const yy = yTop + r * bh;
    const stag = (r % 2) * 16;
    const firstW = Math.floor((worldX0 - stag) / bw) * bw + stag;
    for (let wx = firstW; wx < worldX0 + (rx1 - rx0) + bw; wx += bw) {
      drawStoneBlock(g, Math.round(rx0 + (wx - worldX0)), yy, bw, bh, (wx >> 4) * 31 + r * 97, darkMode);
    }
  }
  g.restore();
}

function drawObliqueDropWall(g, sx, yFront, yBot, oblDepth) {
  const rx = Math.round(sx);
  if (rx < -30 || rx > LW + 30) return;
  for (let d = 0; d < oblDepth; d++) {
    const x = rx + d;
    const topY = yFront - d;
    g.fillStyle = (d < 4) ? C_SLATE_MID : (d < 9 ? C_SLATE_DK : C_NAVY_DARK);
    g.fillRect(x, topY, 1, Math.max(0, yBot - topY));
    g.fillStyle = C_NAVY_DEEP;
    for (let my = yFront + 4; my < yBot; my += 22) g.fillRect(x, my - d, 1, 2);
  }
}

function drawBackCrosshatchPillar(g, sx, yTop, yBot) {
  const rx = Math.round(sx);
  if (rx < -24 || rx > LW + 24) return;
  const pw = 12;
  g.fillStyle = C_NAVY_DARK;
  g.fillRect(rx, yTop, pw, yBot - yTop);
  for (let y = yTop; y < yBot; y++) {
    for (let x = 0; x < pw; x++) {
      if ((x + y) % 2 === 0) {
        g.fillStyle = (x < 9) ? C_VOID : C_NAVY_DEEP;
        g.fillRect(rx + x, y, 1, 1);
      } else if (x >= 9) {
        g.fillStyle = C_SLATE_DK;
        g.fillRect(rx + x, y, 1, 1);
      }
    }
  }
  g.fillStyle = C_SLATE_DK;
  for (let y = yTop + 16; y < yBot; y += 16) {
    g.fillRect(rx, y, pw, 1);
    g.fillStyle = C_VOID; g.fillRect(rx, y + 1, pw, 1);
    g.fillStyle = C_SLATE_DK;
  }
}

function drawFrontStonePillar(g, sx, yTop, yBot, seed) {
  const rx = Math.round(sx);
  if (rx < -24 || rx > LW + 24) return;
  const pw = 15, bh = 18;
  for (let y = yTop, i = 0; y < yBot; y += bh, i++) {
    drawStoneBlock(g, rx, y, pw, Math.min(bh, yBot - y), seed + i * 17, false);
  }
  g.fillStyle = C_NAVY_DEEP;
  g.fillRect(rx + pw, yTop, 1, yBot - yTop);
}

function drawObliqueBarredWindow(g, sx, yTop, yBot) {
  const rx = Math.round(sx);
  if (rx < -40 || rx > LW + 40) return;
  const ww = 24;
  g.fillStyle = C_SLATE_MID; g.fillRect(rx + ww, yTop, 4, yBot - yTop + 4);
  g.fillStyle = C_STONE; g.fillRect(rx + ww + 1, yTop, 2, yBot - yTop + 2);
  g.fillStyle = C_STONE; g.fillRect(rx - 2, yBot, ww + 6, 3);
  g.fillStyle = C_NAVY_DARK; g.fillRect(rx, yTop, ww, yBot - yTop);
  g.fillStyle = C_VOID; g.fillRect(rx + 2, yTop, ww - 4, yBot - yTop - 2);
  for (let bx = rx + 2; bx < rx + ww; bx += 5) {
    g.fillStyle = C_IRON_LT; g.fillRect(bx, yTop, 2, yBot - yTop);
    g.fillStyle = C_WHITE; g.fillRect(bx, yTop, 1, yBot - yTop);
  }
  for (let by = yTop + 6; by < yBot + ww; by += 10) {
    for (let dx = 0; dx < ww; dx++) {
      const yy = by - Math.round(dx * 0.45);
      if (yy >= yTop && yy < yBot) {
        g.fillStyle = C_WHITE; g.fillRect(rx + dx, yy, 1, 1);
        g.fillStyle = C_IRON_DK; g.fillRect(rx + dx, yy + 1, 1, 1);
      }
    }
  }
}

function drawSpikes(g, sx0, sx1, baseY, rise, maxH) {
  const rx0 = Math.round(sx0), rx1 = Math.round(sx1);
  if (rx1 < -12 || rx0 > LW + 12) return;
  const curH = Math.round(5 + rise * (maxH - 5));
  for (let sx = rx0 + 8, i = 0; sx <= rx1 - 6; sx += 12, i++) {
    const sh = curH + ((i % 2) ? 3 : 0);
    g.fillStyle = C_VOID;
    g.fillRect(sx - 3, baseY - 1, 7, 3);
    for (let r = 0; r < sh; r++) {
      const yy = baseY - r;
      const hw = Math.max(1, Math.round((1 - r / sh) * 3.6));
      g.fillStyle = C_NAVY_DARK; g.fillRect(sx - hw, yy, hw * 2, 1);
      g.fillStyle = C_IRON_LT;   g.fillRect(sx - hw + 1, yy, Math.max(1, hw), 1);
      g.fillStyle = C_WHITE;     g.fillRect(sx - Math.max(0, hw - 1), yy, 1, 1);
    }
    if (rise > 0.55) {
      g.fillStyle = C_WHITE; g.fillRect(sx, baseY - sh - 1, 1, 2);
    }
  }
}

// ==================== 4-CHAMBER PLAYABLE LEVEL DEFINITION ====================
// Floor Y coordinates are HERO FOOT plane (`frontLipY = footY + 5`).
// Lower deck: footY = 128 (frontLipY = 133). Raised terrace: footY = 96 (frontLipY = 101) — exact 32px ledge climb!
const FLOOR_LOW = 128;
const FLOOR_HIGH = 96;
const LOWER_PIT_Y = 172;
const LEVEL_END_X = 1438;

function makeLevelTemplate() {
  return {
    // Solid stone platforms: { id, x0, x1, y (footY), wallBot, cutRight, climbLeft, climbRight }
    // Climbable 32px ledges at x=572 (up to Gallery) and x=1268 (up to Exit Terrace)!
    platforms: [
      { x0: 0,    x1: 256,  y: FLOOR_LOW,  wallBot: LH, cutRight: true },
      // Loose tile #1 sits [256..284], Chasm #1 [284..364] (80px)
      { x0: 364,  x1: 948,  y: FLOOR_LOW,  wallBot: LH, cutRight: true, grabLeft: true },
      // Upper Stone Gallery (32px higher! Climb up at x=572 to hit Pressure Plate #1!)
      { x0: 572,  x1: 778,  y: FLOOR_HIGH, wallBot: FLOOR_LOW + 5, cutRight: true, climbLeft: true },
      // Crumbling Bridge Loose Tiles #2 [948..980] & #3 [980..1012], Chasm #2 [1012..1100] (88px)
      { x0: 1100, x1: 1268, y: FLOOR_LOW,  wallBot: LH, cutRight: false, grabLeft: true },
      // Elevated Grand Exit Terrace (32px higher! Climb up at x=1268 -> dash under Exit Portcullis!)
      { x0: 1268, x1: 1520, y: FLOOR_HIGH, wallBot: LH, cutRight: false, climbLeft: true },
    ],
    // Cantilevered loose stone tiles that tremble on step and drop into the chasm!
    looseTiles: [
      { id: "L1", x0: 256, x1: 284, y: FLOOR_LOW, state: "solid", timer: 0, dropY: 0 },
      { id: "L2", x0: 948, x1: 980, y: FLOOR_LOW, state: "solid", timer: 0, dropY: 0 },
      { id: "L3", x0: 980, x1: 1012, y: FLOOR_LOW, state: "solid", timer: 0, dropY: 0 },
    ],
    // Pressure plates linked to portcullis gates!
    plates: [
      { id: "P1", x0: 668, x1: 700, y: FLOOR_HIGH, gateId: "G1", pressed: false },
      { id: "P2", x0: 1164, x1: 1196, y: FLOOR_LOW, gateId: "G2", pressed: false },
    ],
    // Portcullis iron gates (blocking until opened by their pressure plate!)
    gates: [
      { id: "G1", x: 846, y: FLOOR_LOW,  topY: 50, open: 0, targetOpen: 0 },
      { id: "G2", x: 1368, y: FLOOR_HIGH, topY: 22, open: 0, targetOpen: 0 },
    ],
    // Springing steel spike pits (deadly if you land in them; leap or catch the far ledge!)
    spikes: [
      { id: "S1", x0: 284, x1: 364, baseY: LOWER_PIT_Y, maxH: 48, triggerX0: 236, triggerX1: 382, rise: 0, armed: false, floorTrap: false },
      { id: "S2", x0: 1012, x1: 1100, baseY: LOWER_PIT_Y, maxH: 48, triggerX0: 960, triggerX1: 1122, rise: 0, armed: false, floorTrap: false },
    ],
    // Ceiling upper stone slabs & masonry overhangs (pure visual 2.5D depth!)
    ceilings: [
      { x0: 140, x1: 310, yFront: 46, blockX0: 168, blockX1: 288 },
      { x0: 410, x1: 556, yFront: 46, blockX0: 428, blockX1: 540 },
      { x0: 792, x1: 938, yFront: 46, blockX0: 822, blockX1: 936 },
      { x0: 1298, x1: 1510, yFront: 22, blockX0: 1344, blockX1: 1510 },
    ],
    // Paired 2.5D pillars (back cross-hatched + front occluding limestone column!)
    pillars: [
      { x: 156, yTop: 51, yBot: FLOOR_LOW + 5 },
      { x: 426, yTop: 51, yBot: FLOOR_LOW + 5 },
      { x: 808, yTop: 51, yBot: FLOOR_LOW + 5 },
      { x: 1314, yTop: 27, yBot: FLOOR_HIGH + 5 },
      { x: 1466, yTop: 27, yBot: FLOOR_HIGH + 5 },
    ],
    torches: [
      [112, 86, 1], [218, 86, 2], [392, 86, 3], [520, 86, 4],
      [626, 56, 5], [740, 56, 6], [916, 86, 7], [1132, 86, 8],
      [1234, 86, 9], [1340, 56, 10], [1438, 56, 11],
    ],
    voidBricks: [
      [84, 20, 1], [318, 18, 2], [478, 72, 3], [600, 16, 4],
      [718, 18, 5], [990, 22, 6], [1072, 16, 7], [1190, 24, 8], [1396, 60, 9],
    ],
    checkpoints: [
      { x: 76,   y: FLOOR_LOW },
      { x: 404,  y: FLOOR_LOW },
      { x: 604,  y: FLOOR_HIGH },
      { x: 896,  y: FLOOR_LOW },
      { x: 1136, y: FLOOR_LOW },
      { x: 1300, y: FLOOR_HIGH },
    ],
  };
}

// ==================== PLAYABLE DUNGEON CONTROLLER ====================
export function createPlayableDungeon() {
  const sfx = createDungeonSfx();

  // Pre-build left & right sprite canvases for ALL 47 rotoscoped frames + stiff comparison frames!
  const sprIdle  = buildSpritePair(IDLE_SPRITE);
  const sprRun   = RUN_SPRITES.map(buildSpritePair);
  const sprJump  = JUMP_SPRITES.map(buildSpritePair);
  const sprRise  = RISE_SPRITES.map(buildSpritePair);
  const sprClimb = CLIMB_SPRITES.map(buildSpritePair);
  const sprTurn  = TURN_SPRITES.map(buildSpritePair);
  const sprStiffRun  = STIFF_RUN_SPRITES.map(buildSpritePair);
  const sprStiffJump = buildSpritePair(STIFF_JUMP_SPRITE);

  // Offscreen 320x180 VGA pixel buffer (rendered twice only if Split is enabled!)
  const dCanvas = document.createElement("canvas");
  dCanvas.width = LW; dCanvas.height = LH;
  const dctx = dCanvas.getContext("2d");

  const dStiffCanvas = document.createElement("canvas");
  dStiffCanvas.width = LW; dStiffCanvas.height = LH;
  const dStiffCtx = dStiffCanvas.getContext("2d");

  let level = makeLevelTemplate();
  let time = 0;
  let camX = 0;
  let shakeT = 0;
  let autoDemo = true;
  let runTimer = 0;
  let deaths = 0;
  let ledgeSaves = 0;
  let winTime = 0;

  // Input state (keyboard + touch/click buttons)
  const keys = { left: false, right: false, jump: false, jumpPressed: false };
  let touchRects = []; // Updated on render for touch/mouse button hit testing
  let activePointers = new Map();

  // Player state machine
  const P = {
    x: 76, y: FLOOR_LOW,
    vx: 0, vy: 0,
    dir: 1, // 1 = right, -1 = left
    state: "IDLE", // IDLE | RUN | TURN | JUMP | RISE | CLIMB | FALL | HURT | WIN
    stTime: 0,
    runPhase: 0,
    lastStepHalf: -1,
    jumpStartX: 0, jumpStartY: 0, jumpSpan: 146, jumpDur: 1.18, jumpDir: 1, jumpTouchdownDone: false,
    climbLedgeX: 0, climbLedgeY: 0, climbDir: 1, climbStartIdx: 0, climbDur: 0.92,
    turnFromDir: 1,
    hp: 3,
    cpIdx: 0,
    dust: [], // { x, y, vx, vy, age, life }
    flashT: 0,
  };

  function spawnDust(x, y, count = 9, dirSpread = 0) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * (0.1 + (i / Math.max(1, count - 1)) * 0.8);
      const spd = 16 + (i % 3) * 12;
      P.dust.push({
        x: x + (i - count * 0.5) * 1.1,
        y: y - 1,
        vx: Math.cos(ang) * spd + dirSpread,
        vy: Math.sin(ang) * spd * 0.55 - 4,
        age: 0,
        life: 0.34 + (i % 3) * 0.08,
      });
    }
  }

  function resetLevel(keepAutoDemo = false) {
    level = makeLevelTemplate();
    time = 0;
    runTimer = 0;
    deaths = 0;
    ledgeSaves = 0;
    winTime = 0;
    shakeT = 0;
    autoDemo = keepAutoDemo;
    P.x = 76; P.y = FLOOR_LOW; P.vx = 0; P.vy = 0; P.dir = 1;
    P.state = "IDLE"; P.stTime = 0; P.runPhase = 0; P.lastStepHalf = -1;
    P.hp = 3; P.cpIdx = 0; P.dust = []; P.flashT = 0;
    camX = 0;
  }

  function respawnAtCheckpoint() {
    const cp = level.checkpoints[P.cpIdx] || level.checkpoints[0];
    // Restore any fallen loose tiles so player is never softlocked!
    for (const lt of level.looseTiles) { lt.state = "solid"; lt.timer = 0; lt.dropY = 0; }
    for (const sp of level.spikes) { sp.rise = 0; sp.armed = false; }
    P.x = cp.x; P.y = cp.y; P.vx = 0; P.vy = 0; P.dir = 1;
    P.state = "IDLE"; P.stTime = 0; P.runPhase = 0; P.flashT = 0.6;
    if (P.hp <= 0) P.hp = 3;
  }

  // Return highest walkable floor surface Y directly under (x, curY), or null if over chasm!
  function findFloorUnder(x, curY, tolUp = 6, tolDown = 10) {
    let bestY = null;
    for (const pl of level.platforms) {
      if (x >= pl.x0 - 4 && x <= pl.x1 + 4) {
        if (pl.y >= curY - tolUp && pl.y <= curY + tolDown) {
          if (bestY === null || pl.y < bestY) bestY = pl.y;
        }
      }
    }
    for (const lt of level.looseTiles) {
      if (lt.state !== "fallen" && x >= lt.x0 - 3 && x <= lt.x1 + 3) {
        if (lt.y >= curY - tolUp && lt.y <= curY + tolDown) {
          if (bestY === null || lt.y < bestY) bestY = lt.y;
        }
      }
    }
    return bestY;
  }

  // Check if a closed portcullis or high stone step wall blocks horizontal movement to nextX!
  function clampHorizontalCollision(prevX, nextX, curY) {
    let x = clamp(nextX, 34, 1490);
    // Closed portcullis gates block passage when open < 0.72!
    for (const gt of level.gates) {
      if (gt.open < 0.72 && Math.abs(curY - gt.y) < 28) {
        const wallX = gt.x + 2;
        if (prevX <= wallX && x > wallX) x = wallX;
        if (prevX >= wallX + 20 && x < wallX + 20) x = wallX + 20;
      }
    }
    // 32px raised stone terraces act as solid vertical step walls until climbed!
    for (const pl of level.platforms) {
      if (pl.climbLeft && curY > pl.y + 12) {
        const wallX = pl.x0 - 11;
        if (prevX <= wallX && x > wallX) x = wallX;
      }
    }
    return x;
  }

  // Check if hero is standing in front of a 32px climbable stone ledge (to trigger full 13-frame climb-up!)
  function findClimbableStepAhead() {
    if (P.dir !== 1) return null;
    for (const pl of level.platforms) {
      if (!pl.climbLeft) continue;
      if (P.y > pl.y + 12 && P.y <= pl.y + 38 && P.x >= pl.x0 - 42 && P.x <= pl.x0 + 4) {
        return { ledgeX: pl.x0, ledgeY: pl.y };
      }
    }
    return null;
  }

  // Check if airborne hero can grab the far stone edge of a chasm or raised ledge by the fingertips!
  function findAirLedgeGrab(x, feetY) {
    if (P.dir !== 1) return null;
    for (const pl of level.platforms) {
      if (!pl.grabLeft && !pl.climbLeft) continue;
      // Hands are roughly 32..44 px above feet; grab if hands pass near the stone ledge corner!
      if (x >= pl.x0 - 28 && x <= pl.x0 + 10) {
        if (feetY >= pl.y + 4 && feetY <= pl.y + 42) {
          return { ledgeX: pl.x0, ledgeY: pl.y, isSave: !!pl.grabLeft };
        }
      }
    }
    return null;
  }

  function startClimb(ledgeX, ledgeY, startIdx = 0, isSave = false) {
    P.state = "CLIMB";
    P.stTime = 0;
    P.vx = 0; P.vy = 0;
    P.dir = 1;
    P.climbLedgeX = ledgeX;
    P.climbLedgeY = ledgeY;
    P.climbDir = 1;
    P.climbStartIdx = startIdx;
    P.climbDur = startIdx === 0 ? 0.96 : 0.78;
    if (isSave) { ledgeSaves++; shakeT = 0.14; }
    sfx.grab();
  }

  function startJump(running) {
    // If standing right in front of a 32px climbable terrace, jump directly into the iconic 13-frame ledge climb!
    const stepLedge = findClimbableStepAhead();
    if (stepLedge) {
      startClimb(stepLedge.ledgeX, stepLedge.ledgeY, 0, false);
      return;
    }
    P.state = "JUMP";
    P.stTime = 0;
    P.jumpStartX = P.x;
    P.jumpStartY = P.y;
    P.jumpDir = P.dir;
    P.jumpSpan = running ? 148 : 88;
    P.jumpDur = running ? 1.24 : 0.92;
    P.jumpTouchdownDone = false;
    sfx.jump();
  }

  function startTurn() {
    P.state = "TURN";
    P.stTime = 0;
    P.turnFromDir = P.dir;
    P.vx = P.dir * RUN_SPEED * 0.65;
    spawnDust(P.x + P.dir * 8, P.y, 7, P.dir * 18);
    sfx.skid();
  }

  function triggerHurt() {
    if (P.state === "HURT" || P.state === "WIN") return;
    P.state = "HURT";
    P.stTime = 0;
    P.vx = 0; P.vy = 0;
    P.hp = Math.max(0, P.hp - 1);
    deaths++;
    shakeT = 0.28;
    sfx.hurt();
  }

  // Smart Auto-Demo AI that plays through all 4 chambers showcasing EVERY move (jump, ledge climb, pressure plate, crumbling bridge, skid)!
  function computeAutoDemoInput() {
    const out = { left: false, right: false, jump: false };
    if (P.state === "WIN" || P.state === "HURT") return out;
    out.right = true;
    // Jump over Chasm #1 right near takeoff edge!
    if (P.y === FLOOR_LOW && P.x >= 242 && P.x <= 268 && P.state === "RUN") out.jump = true;
    // Climb onto Upper Gallery at x=572!
    if (P.y === FLOOR_LOW && P.x >= 544 && P.x <= 568 && (P.state === "RUN" || P.state === "IDLE")) out.jump = true;
    // Jump over Chasm #2 right near edge of crumbling tile L3!
    if (P.y === FLOOR_LOW && P.x >= 978 && P.x <= 1008 && P.state === "RUN") out.jump = true;
    // Climb onto Grand Exit Terrace at x=1268!
    if (P.y === FLOOR_LOW && P.x >= 1238 && P.x <= 1264 && (P.state === "RUN" || P.state === "IDLE")) out.jump = true;
    return out;
  }

  function takeControl() {
    if (autoDemo) autoDemo = false;
  }

  function stepSimulation(dt) {
    time += dt;
    if (P.state !== "WIN") runTimer += dt;
    if (shakeT > 0) shakeT = Math.max(0, shakeT - dt);
    if (P.flashT > 0) P.flashT = Math.max(0, P.flashT - dt);

    // Update dust particles
    for (let i = P.dust.length - 1; i >= 0; i--) {
      const d = P.dust[i];
      d.age += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 45 * dt;
      if (d.age >= d.life) P.dust.splice(i, 1);
    }

    // Update checkpoints
    for (let i = P.cpIdx + 1; i < level.checkpoints.length; i++) {
      const cp = level.checkpoints[i];
      if (P.x >= cp.x && Math.abs(P.y - cp.y) < 12 && P.state !== "JUMP" && P.state !== "FALL") {
        P.cpIdx = i;
      }
    }

    // Update loose crumbling tiles
    for (const lt of level.looseTiles) {
      if (lt.state === "solid") {
        const standingOn = (P.state === "RUN" || P.state === "IDLE" || P.state === "RISE" || P.state === "TURN")
          && Math.abs(P.y - lt.y) < 5 && P.x >= lt.x0 - 2 && P.x <= lt.x1 + 2;
        if (standingOn) {
          lt.state = "shaking";
          lt.timer = 0;
          sfx.crumble();
        }
      } else if (lt.state === "shaking") {
        lt.timer += dt;
        if (lt.timer >= 0.38) {
          lt.state = "falling";
          lt.timer = 0;
        }
      } else if (lt.state === "falling") {
        lt.timer += dt;
        lt.dropY = lt.timer * lt.timer * 240;
        if (lt.y + lt.dropY >= LOWER_PIT_Y + 6) lt.state = "fallen";
      }
    }

    // Update pressure plates & portcullis gates
    for (const pl of level.plates) {
      if (!pl.pressed && Math.abs(P.y - pl.y) < 6 && P.x >= pl.x0 - 4 && P.x <= pl.x1 + 4
          && P.state !== "JUMP" && P.state !== "FALL" && P.state !== "CLIMB") {
        pl.pressed = true;
        sfx.plate();
        const gt = level.gates.find(g => g.id === pl.gateId);
        if (gt) { gt.targetOpen = 1; sfx.gate(); }
      }
    }
    for (const gt of level.gates) {
      if (gt.open < gt.targetOpen) gt.open = Math.min(gt.targetOpen, gt.open + dt * 0.72);
    }

    // Update springing steel spikes
    for (const sp of level.spikes) {
      if (!sp.armed && P.x >= sp.triggerX0 && P.x <= sp.triggerX1) {
        sp.armed = true;
        sfx.spikes();
      }
      if (sp.armed && sp.rise < 1) sp.rise = Math.min(1, sp.rise + dt * 4.5);
    }

    // Read active controls (player or Auto-Demo)
    const inp = autoDemo ? computeAutoDemoInput() : {
      left: keys.left,
      right: keys.right,
      jump: keys.jump || keys.jumpPressed,
    };
    const wantDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const wantJump = inp.jump;
    keys.jumpPressed = false;

    P.stTime += dt;

    // ---- PLAYER STATE MACHINE ----
    if (P.state === "WIN") {
      P.x = Math.min(1485, P.x + RUN_SPEED * 0.55 * dt);
      P.runPhase = (P.runPhase + dt / RUN_CYCLE_SEC) % 1;
      if (autoDemo && P.stTime > 2.2) resetLevel(true);
    } else if (P.state === "HURT") {
      if (P.stTime >= 0.72) respawnAtCheckpoint();
    } else if (P.state === "IDLE") {
      P.vx = 0; P.vy = 0;
      const fl = findFloorUnder(P.x, P.y, 4, 8);
      if (fl === null) { P.state = "FALL"; P.stTime = 0; }
      else {
        P.y = fl;
        if (wantJump) {
          startJump(false);
        } else if (wantDir !== 0) {
          P.dir = wantDir;
          P.state = "RUN";
          P.stTime = 0;
          P.runPhase = 0.12;
          P.lastStepHalf = -1;
        }
      }
    } else if (P.state === "RUN") {
      if (wantJump) {
        startJump(true);
      } else if (wantDir === -P.dir) {
        startTurn();
      } else if (wantDir === 0) {
        // Quick deceleration into IDLE
        P.state = "IDLE"; P.stTime = 0; P.vx = 0;
      } else {
        const prevX = P.x;
        P.vx = P.dir * RUN_SPEED;
        const nextX = clampHorizontalCollision(prevX, P.x + P.vx * dt, P.y);
        // If pushed right up against a 32px climbable ledge and pressing jump, climb; else wait cleanly
        P.x = nextX;
        P.runPhase = (P.runPhase + dt / RUN_CYCLE_SEC) % 1;

        // Phase-locked barefoot step foley (f1 at 0.117, f5 at 0.617)!
        const halfIdx = (P.runPhase >= 0.117 && P.runPhase < 0.617) ? 0 : 1;
        if (halfIdx !== P.lastStepHalf && Math.abs(nextX - prevX) > 0.1) {
          P.lastStepHalf = halfIdx;
          sfx.step();
        }

        const fl = findFloorUnder(P.x, P.y, 5, 10);
        if (fl === null) {
          P.state = "FALL";
          P.stTime = 0;
          P.vx = P.dir * RUN_SPEED * 0.75;
          P.vy = 10;
        } else {
          P.y = fl;
        }
      }
    } else if (P.state === "TURN") {
      // Iconic 7-frame barefoot skid & 180-degree turnaround!
      const dur = 0.42;
      const p = clamp(P.stTime / dur, 0, 1);
      const decel = Math.max(0, 1 - p * 1.85);
      const prevX = P.x;
      P.x = clampHorizontalCollision(prevX, P.x + P.turnFromDir * RUN_SPEED * 0.62 * decel * dt, P.y);
      const fl = findFloorUnder(P.x, P.y, 5, 10);
      if (fl === null) { P.state = "FALL"; P.stTime = 0; P.vx = P.turnFromDir * 40; P.vy = 10; }
      else P.y = fl;
      if (p >= 1) {
        P.dir = -P.turnFromDir;
        if (wantDir === P.dir) { P.state = "RUN"; P.stTime = 0; P.runPhase = 0.12; P.lastStepHalf = -1; }
        else { P.state = "IDLE"; P.stTime = 0; }
      }
    } else if (P.state === "JUMP") {
      // Authentic 11-frame rotoscoped running broad jump!
      const jp = clamp(P.stTime / P.jumpDur, 0, 1);
      const f = jp * 10;
      const i0 = Math.min(10, Math.floor(f));
      const i1 = Math.min(10, i0 + 1);
      const src0 = JUMP_SPRITES[0].srcCx;
      const srcSpan = Math.max(1, JUMP_SPRITES[10].srcCx - src0);
      const xNorm = (lerp(JUMP_SPRITES[i0].srcCx, JUMP_SPRITES[i1].srcCx, f - i0) - src0) / srcSpan;
      const lift = lerp(JUMP_SPRITES[i0].liftPx, JUMP_SPRITES[i1].liftPx, f - i0) * 1.32;

      const prevX = P.x;
      const targetX = P.jumpStartX + P.jumpDir * P.jumpSpan * xNorm;
      P.x = clampHorizontalCollision(prevX, targetX, P.jumpStartY - lift);
      P.y = P.jumpStartY - lift;

      // Mid-air ledge grab check when descending (jp > 0.45)!
      if (jp > 0.45 && jp < 0.92) {
        const grab = findAirLedgeGrab(P.x, P.y);
        if (grab && (grab.ledgeY < P.jumpStartY - 10 || findFloorUnder(P.x, P.jumpStartY, 4, 8) === null)) {
          startClimb(grab.ledgeX, grab.ledgeY, 3, grab.isSave);
          return;
        }
      }

      // Check landing on a higher or lower deck once descending (jp >= 0.78)!
      if (jp >= 0.78) {
        const fl = findFloorUnder(P.x, P.y, 12, 12);
        if (fl !== null) {
          P.y = fl;
          if (!P.jumpTouchdownDone) {
            P.jumpTouchdownDone = true;
            spawnDust(P.x, P.y, 10, P.jumpDir * 12);
            shakeT = 0.14;
            sfx.land();
          }
        } else if (jp >= 0.92) {
          // Missed the far edge — fall cleanly into the chasm (still gets one last ledge-grab window in FALL!)
          P.state = "FALL";
          P.stTime = 0;
          P.vx = P.jumpDir * 58;
          P.vy = 48;
          return;
        }
      }

      // Seamless handoff from deep crouch (JUMP[10]) straight into 7-frame RISE_SPRITES!!
      if (jp >= 1.0) {
        P.state = "RISE";
        P.stTime = 0;
      }
    } else if (P.state === "RISE") {
      // 7-frame rotoscoped crouch-to-sprint launch (ZERO snap between landing/climb and sprint!)
      const dur = 0.34;
      const p = clamp(P.stTime / dur, 0, 1);
      const wantFwd = wantDir === P.dir || autoDemo;
      if (wantFwd) {
        const spd = RUN_SPEED * lerp(0.35, 1.0, p);
        P.x = clampHorizontalCollision(P.x, P.x + P.dir * spd * dt, P.y);
      }
      const fl = findFloorUnder(P.x, P.y, 5, 10);
      if (fl === null) { P.state = "FALL"; P.stTime = 0; P.vx = P.dir * 55; P.vy = 12; }
      else P.y = fl;

      if (p >= 1.0) {
        if (wantJump) startJump(wantFwd);
        else if (wantDir !== 0) {
          P.dir = wantDir;
          P.state = "RUN"; P.stTime = 0; P.runPhase = 0.04; P.lastStepHalf = -1;
        } else {
          P.state = "IDLE"; P.stTime = 0;
        }
      }
    } else if (P.state === "CLIMB") {
      // Iconic 13-frame rotoscoped ledge grab & pull-up locked 1:1 to stone ledge corner!
      const p = clamp(P.stTime / P.climbDur, 0, 1);
      if (p > 0.35 && p < 0.42 && Math.abs(P.stTime - P.climbDur * 0.38) < dt) sfx.climb();
      // Keep world X/Y smoothly tracking up onto the top of the stone ledge
      P.x = lerp(P.climbLedgeX - 18, P.climbLedgeX + 10, easeInOut(p));
      P.y = lerp(P.climbLedgeY + 26, P.climbLedgeY, easeInOut(p));
      if (p >= 1.0) {
        P.x = P.climbLedgeX + 12;
        P.y = P.climbLedgeY;
        spawnDust(P.x, P.y, 6, 8);
        sfx.step();
        P.state = "RISE";
        P.stTime = 0;
      }
    } else if (P.state === "FALL") {
      P.vy = Math.min(260, P.vy + 420 * dt);
      const prevY = P.y;
      P.x = clampHorizontalCollision(P.x, P.x + P.vx * dt, P.y);
      P.y += P.vy * dt;

      // Fingertip ledge-grab rescue during fall!
      const grab = findAirLedgeGrab(P.x, P.y);
      if (grab) {
        startClimb(grab.ledgeX, grab.ledgeY, 3, true);
        return;
      }

      // Check landing on any solid stone platform below
      const fl = findFloorUnder(P.x, P.y, Math.max(8, P.y - prevY + 4), 10);
      if (fl !== null && prevY <= fl + 6) {
        P.y = fl;
        P.vy = 0; P.vx = 0;
        spawnDust(P.x, P.y, 10, 0);
        shakeT = 0.14;
        sfx.land();
        P.state = "RISE";
        P.stTime = 0;
        return;
      }

      // Check spike collision or deep chasm fall!
      for (const sp of level.spikes) {
        if (P.x >= sp.x0 + 4 && P.x <= sp.x1 - 4 && P.y >= sp.baseY - sp.maxH * Math.max(0.4, sp.rise) + 6) {
          triggerHurt();
          return;
        }
      }
      if (P.y >= LOWER_PIT_Y - 2) {
        triggerHurt();
        return;
      }
    }

    // Check victory doorway past Grand Exit Portcullis!
    if (P.state !== "WIN" && P.state !== "HURT" && P.x >= LEVEL_END_X && Math.abs(P.y - FLOOR_HIGH) < 18) {
      P.state = "WIN";
      P.stTime = 0;
      winTime = runTimer;
      sfx.win();
    }

    // Smooth camera tracking with slight look-ahead in facing direction!
    const targetCamX = clamp(P.x - (P.dir > 0 ? 116 : 196), 0, 1520 - LW);
    camX = lerp(camX, targetCamX, Math.min(1, dt * 6.5));
  }

  // Pick current hero sprite canvas & exact pixel draw position (supports both FULL 47-frame rotoscoped & STIFF 3-frame Split comparison!)
  function getHeroRenderSpec(stiffMode) {
    const faceRight = (P.state === "TURN")
      ? (P.turnFromDir > 0)
      : (P.dir >= 0);

    if (stiffMode) {
      let sp = sprStiffRun[0];
      if (P.state === "JUMP" || P.state === "FALL" || P.state === "CLIMB") sp = sprStiffJump;
      else if (P.state === "RUN" || P.state === "RISE" || P.state === "WIN") {
        const fi = Math.floor(P.runPhase * 3) % 3;
        sp = sprStiffRun[fi];
      }
      return {
        img: faceRight ? sp.r : sp.l,
        dx: Math.round(P.x - camX - SPRITE_W * 0.5),
        dy: Math.round(P.y - FLOOR_Y),
      };
    }

    let pair = sprIdle;
    let dx = Math.round(P.x - camX - SPRITE_W * 0.5);
    let dy = Math.round(P.y - FLOOR_Y);

    if (P.state === "RUN" || P.state === "WIN") {
      pair = sprRun[sampleRunFrameIdx(P.runPhase)];
    } else if (P.state === "JUMP") {
      const jp = clamp(P.stTime / P.jumpDur, 0, 1);
      pair = sprJump[Math.min(10, Math.floor(jp * 10.999))];
    } else if (P.state === "FALL") {
      pair = sprJump[Math.min(8, 6 + Math.floor(P.stTime * 7))];
    } else if (P.state === "RISE") {
      const p = clamp(P.stTime / 0.34, 0, 1);
      pair = sprRise[Math.min(sprRise.length - 1, Math.floor(p * sprRise.length * 0.999))];
    } else if (P.state === "TURN") {
      const p = clamp(P.stTime / 0.42, 0, 1);
      pair = sprTurn[Math.min(sprTurn.length - 1, Math.floor(p * sprTurn.length * 0.999))];
    } else if (P.state === "CLIMB") {
      const p = clamp(P.stTime / P.climbDur, 0, 1);
      const count = sprClimb.length - P.climbStartIdx;
      const ci = Math.min(sprClimb.length - 1, P.climbStartIdx + Math.floor(p * count * 0.999));
      pair = sprClimb[ci];
      const meta = CLIMB_SPRITES[ci];
      // Weld sprite pixel-perfectly to the stone ledge corner (climbLedgeX, climbLedgeY)!
      dx = Math.round(P.climbLedgeX - camX + meta.ledgeOffX + 12);
      dy = Math.round(P.climbLedgeY + meta.ledgeOffY + 2);
    } else if (P.state === "HURT") {
      pair = sprJump[10];
    }

    return { img: faceRight ? pair.r : pair.l, dx, dy };
  }

  // Render complete 320x180 1989 2.5D Oblique VGA Dungeon into target offscreen 2D context!
  function renderVgaBuffer(g, stiffMode) {
    const shakeY = shakeT > 0 ? Math.round(Math.sin(time * 58) * Math.min(2.5, shakeT * 12)) : 0;

    // 1) Pitch-black 1989 dungeon void
    g.fillStyle = C_VOID;
    g.fillRect(0, 0, LW, LH);

    // 2) Sparse floating dark-navy background bricks
    for (const [bx, by, seed] of level.voidBricks) {
      drawVoidBrickCluster(g, bx - camX * 0.92, by + shakeY, seed);
    }

    // 3) Starting barred iron dungeon window on far left wall
    drawObliqueBarredWindow(g, 18 - camX, 4 + shakeY, 70 + shakeY);
    drawFoundationWall(g, 0 - camX, 46 - camX, 73 + shakeY, FLOOR_LOW - 6 + shakeY, 0, true);

    // 4) Recessed dark cross-hatched back pillars (drawn BEFORE ceiling slabs & hero!)
    for (const pl of level.pillars) {
      drawBackCrosshatchPillar(g, pl.x + 14 - camX, pl.yTop - 4 + shakeY, pl.yBot - 12 + shakeY);
    }
    // Recessed sub-dungeon columns visible inside spike pits
    for (const sp of level.spikes) {
      drawBackCrosshatchPillar(g, (sp.x0 + 44) - camX, FLOOR_LOW + 14 + shakeY, LOWER_PIT_Y - 4 + shakeY);
      drawFrontStonePillar(g, (sp.x0 + 30) - camX, FLOOR_LOW + 18 + shakeY, LOWER_PIT_Y + 2 + shakeY, sp.x0);
    }

    // 5) Upper ceilings & cantilevered stone wall blocks
    for (const c of level.ceilings) {
      drawFoundationWall(g, c.blockX0 - camX, c.blockX1 - camX, 0, c.yFront - OBL + 2 + shakeY, c.blockX0, false);
      drawObliqueDeck(g, c.x0 - camX, c.x1 - camX, c.yFront + shakeY, OBL, c.x0, { cutRight: true });
      drawObliqueDropWall(g, c.x1 - camX, c.yFront + shakeY, c.yFront + 5 + shakeY, OBL);
    }

    // 6) Crisp 3-color VGA wall torches
    for (const [tx, ty, seed] of level.torches) {
      drawVgaTorch(g, tx - camX, ty + shakeY, time, seed);
    }

    // 7) Golden glowing Exit Archway Portal at LEVEL_END_X!
    const exX = Math.round(LEVEL_END_X - camX);
    if (exX > -40 && exX < LW + 40) {
      const eTop = 36 + shakeY, eBot = FLOOR_HIGH + 1 + shakeY;
      g.fillStyle = "#5c3b16";
      g.fillRect(exX - 14, eTop, 30, eBot - eTop);
      g.fillStyle = "#c98524";
      g.fillRect(exX - 11, eTop + 3, 24, eBot - eTop - 3);
      g.fillStyle = "#ffd875";
      g.fillRect(exX - 8, eTop + 6, 18, eBot - eTop - 6);
      // Pointed Moorish arch trim
      g.fillStyle = C_STONE;
      g.fillRect(exX - 16, eTop - 2, 34, 3);
    }

    // 8) Portcullis gates — back jamb & rising silver/white VGA iron bars!
    for (const gt of level.gates) {
      const gx = Math.round(gt.x - camX);
      if (gx < -45 || gx > LW + 45) continue;
      const gTop = gt.topY + 5 + shakeY;
      const gBot = gt.y - 1 + shakeY;
      const liftH = Math.round(easeInOut(gt.open) * (gBot - gTop - 10));
      const barBot = gBot - liftH;

      g.fillStyle = C_NAVY_DEEP; g.fillRect(gx - 2, gTop, 28, gBot - gTop + 6);
      g.fillStyle = C_VOID;      g.fillRect(gx + 2, gTop, 22, gBot - gTop + 4);
      drawFrontStonePillar(g, gx - 14, gTop, gt.y + 3 + shakeY, gt.x);

      if (barBot > gTop) {
        for (let bx = gx + 3; bx <= gx + 21; bx += 6) {
          g.fillStyle = C_IRON_DK; g.fillRect(bx, gTop, 3, barBot - gTop);
          g.fillStyle = C_IRON_LT; g.fillRect(bx, gTop, 2, barBot - gTop);
          g.fillStyle = C_WHITE;   g.fillRect(bx, gTop, 1, barBot - gTop);
        }
        for (let by = barBot - 2; by >= gTop + 4; by -= 10) {
          g.fillStyle = C_IRON_DK; g.fillRect(gx + 1, by, 23, 3);
          g.fillStyle = C_IRON_LT; g.fillRect(gx + 1, by, 23, 2);
          g.fillStyle = C_WHITE;   g.fillRect(gx + 1, by, 23, 1);
        }
      }
    }

    // 9) Spike chasm lower floor, stone rubble & razor-sharp VGA steel spikes!
    for (const sp of level.spikes) {
      const px0 = sp.x0 - camX, px1 = sp.x1 - camX;
      drawObliqueDeck(g, px0 - 6, px1 + 6, LOWER_PIT_Y + shakeY, 10, sp.x0 - 6, {});
      drawStoneBlock(g, px0 + 4, LOWER_PIT_Y - 5 + shakeY, 13, 6, sp.x0 + 1, false);
      drawStoneBlock(g, px0 + 15, LOWER_PIT_Y - 3 + shakeY, 10, 5, sp.x0 + 2, true);
      drawSpikes(g, px0 + 6, px1 - 4, LOWER_PIT_Y - 2 + shakeY, sp.rise, sp.maxH);
    }

    // 10) Solid 2.5D Oblique Stone Platforms & Massive Rounded Foundation Masonry!
    for (const pl of level.platforms) {
      const yF = pl.y + 5 + shakeY;
      // Draw recessed shadow underneath upper gallery [572..778] so it clearly stands above lower corridor!
      if (pl.y === FLOOR_HIGH && pl.x1 < 1000) {
        drawFoundationWall(g, pl.x0 - camX, pl.x1 - camX, yF + 5, FLOOR_LOW - OBL + 2 + shakeY, pl.x0, false);
      } else {
        drawFoundationWall(g, pl.x0 - camX, pl.x1 - camX, yF + 5, pl.wallBot, pl.x0, false);
      }
      drawObliqueDeck(g, pl.x0 - camX, pl.x1 - camX, yF, OBL, pl.x0, { cutRight: !!pl.cutRight });
      if (pl.cutRight) {
        const dropBot = (pl.y === FLOOR_HIGH && pl.x1 < 1000) ? (FLOOR_LOW - OBL + 2 + shakeY) : (LOWER_PIT_Y + 4 + shakeY);
        drawObliqueDropWall(g, pl.x1 - camX, yF, dropBot, OBL);
      }
      // Subtle climb-hint highlight glint on climbable 32px stone ledges!
      if (pl.climbLeft) {
        const lx = Math.round(pl.x0 - camX);
        if (lx > -16 && lx < LW + 16) {
          g.fillStyle = C_RIM;
          g.fillRect(lx, yF, 6, 1);
        }
      }
    }

    // 11) Pressure plates sitting flush or raised -2px on their oblique stone decks!
    for (const pl of level.plates) {
      drawObliqueDeck(g, pl.x0 - camX, pl.x1 - camX, pl.y + 5 + shakeY, OBL, pl.x0, {
        isPlate: true,
        plateDrop: pl.pressed ? 0 : -2,
      });
    }

    // 12) Cantilevered loose crumbling stone floor tiles!
    for (const lt of level.looseTiles) {
      if (lt.state === "fallen") continue;
      const jig = lt.state === "shaking" ? ((Math.floor(time * 42) % 2) ? 1 : 0) : 0;
      const yf = lt.y + 5 + jig + Math.round(lt.dropY) + shakeY;
      drawObliqueDeck(g, lt.x0 - camX, lt.x1 - camX, yf, lt.state === "falling" ? 9 : OBL, lt.x0, {
        cutRight: true,
        isLoose: true,
      });
      if (lt.state !== "falling") {
        g.fillStyle = C_VOID;
        g.fillRect(Math.round(lt.x0 - camX), yf, 1, 5);
      }
    }

    // 13) Contact shadow under bare feet on stone
    const hx = Math.round(P.x - camX);
    const flNow = findFloorUnder(P.x, P.y, 4, 24);
    if (flNow !== null && P.state !== "CLIMB") {
      const lift = Math.max(0, flNow - P.y);
      const shA = clamp(0.42 - lift * 0.014, 0.06, 0.42);
      const shW = Math.max(6, Math.round(14 - lift * 0.3));
      g.fillStyle = `rgba(12, 32, 60, ${shA})`;
      g.fillRect(hx - Math.round(shW * 0.5), Math.round(flNow - 1 + shakeY), shW, 2);
    }

    // 14) Draw our rotoscoped hero (with subtle blink during post-respawn invuln / hurt flash!)
    const blinkHide = (P.flashT > 0 && Math.floor(time * 18) % 2 === 0);
    if (!blinkHide) {
      const spec = getHeroRenderSpec(stiffMode);
      g.imageSmoothingEnabled = false;
      g.drawImage(spec.img, spec.dx, spec.dy + shakeY);
      if (P.state === "HURT" && Math.floor(time * 24) % 2 === 0) {
        g.fillStyle = "rgba(231, 0, 0, 0.45)";
        g.fillRect(spec.dx + 12, spec.dy + 12 + shakeY, 24, 32);
      }
    }

    // 15) Crisp pixel dust puffs on landing, skid brake, and climb-up!
    for (const d of P.dust) {
      const p = d.age / d.life;
      const sz = p < 0.45 ? 2 : 1;
      g.fillStyle = p < 0.45 ? C_RIM : C_STONE;
      g.fillRect(Math.round(d.x - camX), Math.round(d.y - sz + shakeY), sz, sz);
    }

    // 16) TRUE 2.5D FOREGROUND OCCLUSION (front stone columns & right gate jambs draw IN FRONT OF HERO!)
    for (const pl of level.pillars) {
      drawFrontStonePillar(g, pl.x - camX, pl.yTop + shakeY, pl.yBot + shakeY, pl.x);
    }
    for (const gt of level.gates) {
      const gx = Math.round(gt.x - camX);
      if (gx < -45 || gx > LW + 45) continue;
      drawFrontStonePillar(g, gx + 23, gt.topY + 5 + shakeY, gt.y + 5 + shakeY, gt.x + 7);
    }

    // 17) Classic 1989 bottom black HUD strip (8px tall) with iconic ruby life triangles!
    g.fillStyle = C_VOID;
    g.fillRect(0, LH - 8, LW, 8);
    for (let i = 0; i < 3; i++) {
      const tx = 6 + i * 9;
      const ty = LH - 6;
      g.fillStyle = i < P.hp ? "#e70000" : "#304559";
      g.fillRect(tx, ty, 2, 5);
      g.fillRect(tx + 2, ty + 1, 2, 3);
      g.fillRect(tx + 4, ty + 2, 2, 1);
      if (i < P.hp) {
        g.fillStyle = "#ff8600";
        g.fillRect(tx, ty + 1, 1, 2);
      }
    }
    // Mini progress bar ticks in bottom-right of 8px VGA strip
    const progW = 54;
    const px = LW - progW - 6;
    const py = LH - 5;
    g.fillStyle = C_NAVY_DARK;
    g.fillRect(px, py, progW, 2);
    g.fillStyle = C_STONE;
    g.fillRect(px, py, Math.round(clamp(P.x / LEVEL_END_X, 0, 1) * progW), 2);
    g.fillStyle = "#ffd875";
    g.fillRect(px + progW - 2, py - 1, 2, 4);
  }

  // Draw clean crisp overlay HUD (mode pill, victory modal, and touch/click controls!) onto the full hi-res canvas
  function drawHiResOverlay(ctx, w, h, viewRect, lang, portrait) {
    const isPl = lang === "pl";
    ctx.save();

    // Top-center subtle status pill (Auto-Demo vs Live Play + Timer)
    const fontPx = portrait ? Math.max(10, Math.round(w * 0.024)) : Math.max(11, Math.round(w * 0.0095));
    ctx.font = `700 ${fontPx}px ui-monospace, "SF Mono", Menlo, monospace`;
    const padX = 14, padY = 6;
    const pillH = fontPx + padY * 2;
    const pillY = portrait ? Math.max(66, viewRect.y - pillH - 12) : Math.max(58, viewRect.y + 14);
    const cx = viewRect.x + viewRect.w * 0.5;
    const timerStr = `${(P.state === "WIN" ? winTime : runTimer).toFixed(1)}s`;
    let statusText = "";
    if (P.state === "WIN") {
      statusText = isPl
        ? `LOCH UKOŃCZONY · ${timerStr} · R ABY ZAGRAĆ PONOWNIE`
        : `DUNGEON ESCAPED · ${timerStr} · PRESS R TO PLAY AGAIN`;
    } else if (autoDemo) {
      statusText = isPl
        ? `AUTO-DEMO · STEROWANIE: ← → BIEG/HAMOWANIE · SPACJA/↑ SKOK/WSPINACZKA`
        : `AUTO-DEMO · PLAY: ← → RUN/SKID · SPACE/↑ JUMP & LEDGE CLIMB`;
    } else {
      const gate1Done = level.plates[0].pressed;
      const gate2Done = level.plates[1].pressed;
      const obj = !gate1Done
        ? (isPl ? "CEL: WSPNIJ SIĘ NA PÓŁKĘ I NACIŚNIJ PŁYTĘ" : "GOAL: CLIMB UPPER LEDGE & HIT PRESSURE PLATE")
        : (!gate2Done
          ? (isPl ? "CEL: PRZESKOCZ PRZEPAŚĆ I OTWÓRZ BRAMĘ WYJŚCIOWĄ" : "GOAL: LEAP THE SPIKE CHASM & OPEN EXIT GATE")
          : (isPl ? "CEL: WSPNIJ SIĘ I UCIEKNIJ PRZEZ ZŁOTĄ BRAMĘ!" : "GOAL: CLIMB THE FINAL LEDGE & ESCAPE!"));
      statusText = `${obj} · ${timerStr}`;
    }

    const tw = ctx.measureText(statusText).width;
    const pillW = Math.min(w - 24, tw + padX * 2);
    const pillX = clamp(cx - pillW * 0.5, 12, w - pillW - 12);

    ctx.fillStyle = P.state === "WIN" ? "rgba(186, 146, 0, 0.90)" : "rgba(7, 11, 18, 0.78)";
    ctx.strokeStyle = P.state === "WIN" ? "#ffffdb" : (autoDemo ? "rgba(251, 191, 36, 0.65)" : "rgba(121, 134, 150, 0.55)");
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.state === "WIN" ? "#0a0d12" : (autoDemo ? "#fde68a" : "#e2e8f0");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(statusText, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5, pillW - 14);

    // Big crisp victory overlay card right in center of dungeon!
    if (P.state === "WIN") {
      const bw = Math.min(440, viewRect.w * 0.82);
      const bh = 112;
      const bx = viewRect.x + (viewRect.w - bw) * 0.5;
      const by = viewRect.y + (viewRect.h - bh) * 0.44;
      ctx.fillStyle = "rgba(8, 12, 20, 0.88)";
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#fde68a";
      ctx.font = `800 ${Math.round(fontPx * 1.55)}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.fillText(isPl ? "UCIECZKA Z LOCHU!" : "DUNGEON ESCAPED!", bx + bw * 0.5, by + 34);

      ctx.fillStyle = "#cbd5e1";
      ctx.font = `600 ${Math.round(fontPx * 1.05)}px ui-monospace, "SF Mono", Menlo, monospace`;
      const statLine = isPl
        ? `Czas: ${winTime.toFixed(1)}s  ·  Chwyty krawędzi: ${ledgeSaves}  ·  Upadki: ${deaths}`
        : `Time: ${winTime.toFixed(1)}s  ·  Ledge Saves: ${ledgeSaves}  ·  Falls: ${deaths}`;
      ctx.fillText(statLine, bx + bw * 0.5, by + 64);

      ctx.fillStyle = "#94a3b8";
      ctx.font = `600 ${Math.round(fontPx * 0.92)}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.fillText(isPl ? "Naciśnij R lub przycisk ↻, by zagrać ponownie" : "Press R or tap ↻ to run it back", bx + bw * 0.5, by + 90);
    }

    // Subtle tactile on-screen arcade buttons:
    //   Desktop: centered cleanly at bottom-center (ZERO overlap with left card or right "Ask the mascot"!)
    //   Mobile (portrait): ergonomic left-thumb [◀][▶] + right-thumb [↻][JUMP] cleanly right below the dungeon!
    touchRects = [];
    const btnSz = portrait ? Math.round(Math.min(58, w * 0.145)) : Math.round(clamp(w * 0.036, 42, 52));
    const gap = Math.round(btnSz * 0.22);
    const btnJumpW = Math.round(btnSz * 1.95);
    let btns;
    if (portrait) {
      const baseY = Math.min(h - btnSz - 134, viewRect.y + viewRect.h + 26);
      btns = [
        { id: "left",    label: "◀", x: 16, y: baseY, w: btnSz, h: btnSz, active: keys.left },
        { id: "right",   label: "▶", x: 16 + btnSz + gap, y: baseY, w: btnSz, h: btnSz, active: keys.right },
        { id: "restart", label: "↻", x: w - 16 - btnJumpW - gap - btnSz, y: baseY, w: btnSz, h: btnSz, active: false },
        { id: "jump",    label: isPl ? "SKOK" : "JUMP", x: w - 16 - btnJumpW, y: baseY, w: btnJumpW, h: btnSz, active: keys.jump },
      ];
    } else {
      const totalW = btnSz * 3 + btnJumpW + gap * 3;
      const startX = Math.round((w - totalW) * 0.5);
      const baseY = h - btnSz - 64;
      btns = [
        { id: "restart", label: "↻", x: startX, y: baseY, w: btnSz, h: btnSz, active: false },
        { id: "left",    label: "◀", x: startX + btnSz + gap, y: baseY, w: btnSz, h: btnSz, active: keys.left },
        { id: "right",   label: "▶", x: startX + (btnSz + gap) * 2, y: baseY, w: btnSz, h: btnSz, active: keys.right },
        { id: "jump",    label: isPl ? "SKOK" : "JUMP", x: startX + (btnSz + gap) * 3, y: baseY, w: btnJumpW, h: btnSz, active: keys.jump },
      ];
    }
    for (const b of btns) {
      touchRects.push(b);
      ctx.fillStyle = b.active ? "rgba(251, 191, 36, 0.34)" : "rgba(10, 15, 24, 0.68)";
      ctx.strokeStyle = b.active ? "#fbbf24" : "rgba(148, 163, 184, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = b.active ? "#fef3c7" : "#e2e8f0";
      ctx.font = `700 ${Math.round(btnSz * (b.label.length > 1 ? 0.30 : 0.42))}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(b.label, b.x + b.w * 0.5, b.y + b.h * 0.5 + 1);
    }

    ctx.restore();
  }

  return {
    reset() { resetLevel(false); },
    enter() { resetLevel(true); },
    toggleAutoDemo() {
      autoDemo = !autoDemo;
      if (autoDemo && P.state === "WIN") resetLevel(true);
    },
    isAutoDemo() { return autoDemo; },
    update(dt, paused) {
      if (paused) return;
      const steps = Math.min(4, Math.max(1, Math.ceil(dt / 0.016)));
      const subDt = Math.min(0.05, dt) / steps;
      for (let i = 0; i < steps; i++) stepSimulation(subDt);
    },
    onKeyDown(ev) {
      const k = ev.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") { takeControl(); keys.left = true; return true; }
      if (k === "ArrowRight" || k === "d" || k === "D") { takeControl(); keys.right = true; return true; }
      if (k === "ArrowUp" || k === "w" || k === "W" || k === " ") {
        takeControl();
        if (!keys.jump) keys.jumpPressed = true;
        keys.jump = true;
        return true;
      }
      if (k === "r" || k === "R") { resetLevel(false); return true; }
      return false;
    },
    onKeyUp(ev) {
      const k = ev.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") keys.left = false;
      if (k === "ArrowRight" || k === "d" || k === "D") keys.right = false;
      if (k === "ArrowUp" || k === "w" || k === "W" || k === " ") keys.jump = false;
    },
    onPointerDown(px, py, pointerId = 1) {
      for (const b of touchRects) {
        if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
          if (b.id === "restart") { resetLevel(false); return true; }
          takeControl();
          activePointers.set(pointerId, b.id);
          if (b.id === "left") keys.left = true;
          else if (b.id === "right") keys.right = true;
          else if (b.id === "jump") { keys.jump = true; keys.jumpPressed = true; }
          return true;
        }
      }
      return false;
    },
    onPointerUp(pointerId = 1) {
      const id = activePointers.get(pointerId);
      if (!id) {
        // Release all on fallback pointerup
        if (activePointers.size > 0) {
          activePointers.clear();
          keys.left = false; keys.right = false; keys.jump = false;
        }
        return;
      }
      activePointers.delete(pointerId);
      if (id === "left") keys.left = false;
      else if (id === "right") keys.right = false;
      else if (id === "jump") keys.jump = false;
    },
    render(ctx, w, h, opts = {}) {
      const { wipeX = null, lang = "en", portrait = false } = opts;

      // Render crisp 320x180 VGA buffer (always render rotoscoped right side; render stiff left only when Split is ON!)
      renderVgaBuffer(dctx, false);
      if (wipeX !== null) renderVgaBuffer(dStiffCtx, true);

      // Fit crisp 16:9 VGA dungeon cleanly across the full viewport (letterboxed in pure #000000 void!)
      const scale = Math.min(w / LW, h / LH);
      const dw = Math.round(LW * scale);
      const dh = Math.round(LH * scale);
      const dx = Math.round((w - dw) * 0.5);
      const dy = portrait ? Math.max(108, Math.round((h - dh) * 0.34)) : Math.round((h - dh) * 0.5);

      ctx.fillStyle = C_VOID;
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = false;

      if (wipeX === null) {
        ctx.drawImage(dCanvas, dx, dy, dw, dh);
      } else {
        // Live playable Split comparison: Left = 3-frame STIFF vs Right = 47-frame ROTOSCOPED!
        const splitX = clamp(Math.round(wipeX), 0, w);
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, splitX, h); ctx.clip();
        ctx.drawImage(dStiffCanvas, dx, dy, dw, dh);
        ctx.restore();

        ctx.save();
        ctx.beginPath(); ctx.rect(splitX, 0, w - splitX, h); ctx.clip();
        ctx.drawImage(dCanvas, dx, dy, dw, dh);
        ctx.restore();
      }

      drawHiResOverlay(ctx, w, h, { x: dx, y: dy, w: dw, h: dh }, lang, portrait);
    },
    getDebugState() {
      return { x: Math.round(P.x), y: Math.round(P.y), state: P.state, dir: P.dir, hp: P.hp, autoDemo, camX: Math.round(camX) };
    },
  };
}
