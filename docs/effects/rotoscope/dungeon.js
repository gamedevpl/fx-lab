// FX Lab #38 — Step 5: Complete Playable 1989 2.5D Oblique VGA Dungeon (72 Traced Frames!)
// 5 handcrafted rooms · integer-scaled 320x180 DOS VGA pixel art ·
// 8-frame sprint · 11-frame broad jump · 5-frame crouch-to-sprint launch ·
// 13-frame both-direction ledge grab & climb · 7-frame 180° barefoot skid turnaround ·
// 12-frame fencing duel (en-garde, thrust slash, overhead parry vs Crimson Palace Guard) ·
// 8-frame recoil & flat collapse death · 7-frame heroic ruby elixir drink!

import {
  SPRITE_W, SPRITE_H, FLOOR_Y,
  RUN_SPRITES, JUMP_SPRITES,
  STIFF_RUN_SPRITES, STIFF_JUMP_SPRITE,
  IDLE_SPRITE, RISE_SPRITES, CLIMB_SPRITES, TURN_SPRITES,
  SWORD_W, DEATH_W,
  SWORD_GUARD_SPRITES, SWORD_ATTACK_SPRITES, SWORD_PARRY_SPRITES,
  DEATH_SPRITES, DRINK_SPRITES,
} from "./sprites.js?v=28";

const LW = 320;
const LH = 180;
const HUD_H = 10;
const PLAY_BOT = LH - HUD_H;
const OBL = 12;

// Authentic 1989 DOS VGA cool-slate dungeon palette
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

const HERO_PAL = {
  "#": "#ffffdb", d: "#dbbaa2", o: "#dbbaa2", b: "#b27161", s: "#df826d", h: "#ba9200",
  w: "#ffffff", m: "#aaaaaa", g: "#ffd24c", p: "#e70000",
};
const GUARD_PAL = {
  "#": "#a62943", d: "#6b152a", o: "#6b152a", b: "#eab834", s: "#c78660", h: "#f4efe4", // Crimson tunic + gold sash + white turban!
  w: "#ffffff", m: "#aaaaaa", g: "#ffd24c", p: "#e70000",
};

const RUN_CYCLE_SEC = 0.68 / 0.94;
const RUN_SPEED = 116.0;
const GRAVITY = 430.0;
const RUN_WEIGHTS = [0.95, 1.05, 1.00, 1.05, 0.95, 1.05, 1.00, 1.05];
const RUN_CUM = [];
{
  let acc = 0;
  const tot = RUN_WEIGHTS.reduce((a, b) => a + b, 0);
  for (const w of RUN_WEIGHTS) { acc += w / tot; RUN_CUM.push(acc); }
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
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

function buildSpritePair(sp, pal = HERO_PAL) {
  const sw = sp.rows[0].length;
  const sh = sp.rows.length;
  const ax = typeof sp.anchorX === "number" ? sp.anchorX : Math.round(sw * 0.5);
  const mk = (flipX) => {
    const c = document.createElement("canvas");
    c.width = sw; c.height = sh;
    const g = c.getContext("2d");
    for (let y = 0; y < sh; y++) {
      const row = sp.rows[y];
      for (let x = 0; x < sw; x++) {
        const ch = row[x];
        if (ch === ".") continue;
        g.fillStyle = pal[ch] || pal["#"];
        g.fillRect(flipX ? (sw - 1 - x) : x, y, 1, 1);
      }
    }
    return c;
  };
  return { r: mk(false), l: mk(true), w: sw, h: sh, ax, axFlip: sw - ax };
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
    g.gain.linearRampToValueAtTime(gain, now + 0.006);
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
    step()    { tone(132, 48, 0.075, 0.07, "sine"); burst(1800, 1.4, 0.045, 0.04); },
    skid()    { burst(2300, 1.0, 0.18, 0.06); tone(165, 76, 0.12, 0.045, "triangle"); },
    jump()    { burst(950, 0.9, 0.14, 0.055); tone(155, 230, 0.11, 0.05, "sine"); },
    land()    { tone(130, 36, 0.18, 0.12, "sine"); burst(720, 0.8, 0.12, 0.08); },
    grab()    { burst(1400, 1.6, 0.08, 0.09); tone(210, 95, 0.08, 0.08, "triangle"); },
    climb()   { burst(1100, 1.2, 0.12, 0.05); tone(125, 175, 0.12, 0.045, "sine"); },
    plate()   { burst(1200, 1.8, 0.09, 0.10); tone(110, 58, 0.11, 0.10, "square"); },
    gate()    { burst(240, 2.0, 0.42, 0.065); tone(140, 175, 0.36, 0.04, "sawtooth"); },
    spikes()  { tone(1720, 1340, 0.16, 0.07, "sawtooth"); tone(2480, 2000, 0.13, 0.05, "triangle"); burst(4200, 2.0, 0.12, 0.055); },
    chomp()   { tone(320, 95, 0.14, 0.11, "sawtooth"); burst(2600, 2.2, 0.12, 0.09); },
    crumble() { burst(480, 0.9, 0.20, 0.075); tone(105, 42, 0.16, 0.065, "triangle"); },
    draw()    { tone(1400, 2800, 0.16, 0.065, "triangle"); burst(3600, 2.5, 0.14, 0.055); },
    slash()   { burst(2100, 0.9, 0.13, 0.085); tone(580, 210, 0.11, 0.05, "sawtooth"); },
    clash()   { tone(2200, 1650, 0.20, 0.11, "triangle"); tone(3420, 2900, 0.18, 0.09, "sine"); burst(5200, 2.4, 0.14, 0.10); },
    hit()     { tone(240, 82, 0.18, 0.13, "sawtooth"); burst(950, 1.0, 0.15, 0.10); },
    elixir()  { tone(440, 523.25, 0.14, 0.07, "triangle", 0); tone(587.33, 659.25, 0.14, 0.07, "triangle", 0.22); tone(783.99, 880, 0.24, 0.09, "triangle", 0.44); },
    hurt()    { tone(220, 62, 0.34, 0.13, "sawtooth"); burst(620, 1.0, 0.26, 0.09); },
    win()     {
      const notes = [293.66, 311.13, 369.99, 440.0, 587.33];
      notes.forEach((f, i) => tone(f, f, 0.26, 0.08, "triangle", i * 0.09));
    },
  };
}

// ==================== ARTIFACT-FREE 1989 2.5D VGA DRAWING PRIMITIVES ====================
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
  if (h1 > 0.58 && rw >= 14 && rh >= 12) {
    const nx = rx + 4 + Math.floor(h2 * (rw - 10));
    const ny = (h1 > 0.78) ? ry + 1 : ry + rh - 4;
    g.fillStyle = colDeep; g.fillRect(nx, ny, 3, 2);
    g.fillStyle = colBevel; g.fillRect(nx - 1, ny + 1, 5, 1);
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
  if (rx1 <= -32 || rx0 >= LW + 32 || rx1 <= rx0 || yBot <= yTop) return;
  g.save();
  g.beginPath();
  g.rect(rx0, yTop, rx1 - rx0, yBot - yTop);
  g.clip();
  const bw = 32, bh = 21;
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
    g.fillStyle = (d < 4) ? C_SLATE_MID : (d < 8 ? C_SLATE_DK : C_NAVY_DARK);
    g.fillRect(x, topY, 1, Math.max(0, yBot - topY));
    g.fillStyle = C_NAVY_DEEP;
    for (let my = yFront + 4; my < yBot; my += 21) g.fillRect(x, my - d, 1, 2);
  }
}

function drawBackCrosshatchPillar(g, sx, yTop, yBot) {
  const rx = Math.round(sx);
  if (rx < -24 || rx > LW + 24) return;
  const pw = 11;
  g.fillStyle = C_NAVY_DARK;
  g.fillRect(rx, yTop, pw, yBot - yTop);
  for (let y = yTop; y < yBot; y++) {
    for (let x = 0; x < pw; x++) {
      if ((x + y) % 2 === 0) {
        g.fillStyle = (x < 8) ? C_VOID : C_NAVY_DEEP;
        g.fillRect(rx + x, y, 1, 1);
      } else if (x >= 8) {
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

function drawStoneColumn(g, sx, yTop, yBot, seed, darkMode = false) {
  const rx = Math.round(sx);
  if (rx < -24 || rx > LW + 24) return;
  const pw = 14, bh = 18;
  for (let y = yTop, i = 0; y < yBot; y += bh, i++) {
    drawStoneBlock(g, rx, y, pw, Math.min(bh, yBot - y), seed + i * 17, darkMode);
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

function drawSpikes(g, sx0, sx1, baseY, rise, maxH, isFloorTrap = false) {
  const rx0 = Math.round(sx0), rx1 = Math.round(sx1);
  if (rx1 < -12 || rx0 > LW + 12) return;
  const curH = isFloorTrap ? Math.round(rise * maxH) : Math.round(5 + rise * (maxH - 5));
  const step = isFloorTrap ? 9 : 12;
  for (let sx = rx0 + 6, i = 0; sx <= rx1 - 4; sx += step, i++) {
    g.fillStyle = C_VOID;
    g.fillRect(sx - 2, baseY - 1, 5, 2);
    if (curH <= 1) continue;
    const sh = curH + ((i % 2) ? 2 : 0);
    for (let r = 0; r < sh; r++) {
      const yy = baseY - r;
      const hw = Math.max(1, Math.round((1 - r / sh) * (isFloorTrap ? 2.4 : 3.5)));
      g.fillStyle = C_NAVY_DARK; g.fillRect(sx - hw, yy, hw * 2, 1);
      g.fillStyle = C_IRON_LT;   g.fillRect(sx - hw + 1, yy, Math.max(1, hw), 1);
      g.fillStyle = C_WHITE;     g.fillRect(sx - Math.max(0, hw - 1), yy, 1, 1);
    }
    if (rise > 0.55) { g.fillStyle = C_WHITE; g.fillRect(sx, baseY - sh - 1, 1, 2); }
  }
}

function drawChomper(g, sx, floorY, closedFrac) {
  const rx = Math.round(sx);
  if (rx < -30 || rx > LW + 30) return;
  const topY = floorY - 56;
  const botY = floorY + 2;
  g.fillStyle = C_SLATE_MID;
  g.fillRect(rx - 14, topY, 6, botY - topY);
  g.fillRect(rx + 8, topY, 6, botY - topY);
  g.fillStyle = C_STONE;
  g.fillRect(rx - 13, topY, 3, botY - topY);
  g.fillRect(rx + 9, topY, 3, botY - topY);

  const reach = Math.round(2 + closedFrac * 9);
  for (let y = topY + 5; y < botY - 4; y += 8) {
    g.fillStyle = C_IRON_DK; g.fillRect(rx - 8, y, reach, 5);
    g.fillStyle = C_IRON_LT; g.fillRect(rx - 8, y + 1, Math.max(1, reach - 1), 3);
    g.fillStyle = C_WHITE;   g.fillRect(rx - 8 + reach - 1, y + 2, 1, 1);
    g.fillStyle = C_IRON_DK; g.fillRect(rx + 8 - reach, y + 2, reach, 5);
    g.fillStyle = C_IRON_LT; g.fillRect(rx + 9 - reach, y + 3, Math.max(1, reach - 1), 3);
    g.fillStyle = C_WHITE;   g.fillRect(rx + 8 - reach, y + 4, 1, 1);
  }
  if (closedFrac > 0.92) {
    g.fillStyle = "#ffff00";
    g.fillRect(rx - 1, topY + 22, 2, 2);
    g.fillRect(rx + 1, topY + 34, 2, 1);
  }
}

function drawElixir(g, sx, footY, t) {
  const rx = Math.round(sx), ry = Math.round(footY);
  if (rx < -12 || rx > LW + 12) return;
  const bob = Math.round(Math.sin(t * 5) * 0.6);
  g.fillStyle = C_WHITE;   g.fillRect(rx - 1, ry - 10 + bob, 3, 2);
  g.fillStyle = C_IRON_LT; g.fillRect(rx - 1, ry - 8 + bob, 3, 2);
  g.fillStyle = "#ba0000"; g.fillRect(rx - 3, ry - 6 + bob, 7, 5);
  g.fillStyle = "#e70000"; g.fillRect(rx - 2, ry - 5 + bob, 5, 4);
  g.fillStyle = "#ff8600"; g.fillRect(rx - 2, ry - 5 + bob, 2, 2);
  g.fillStyle = C_WHITE;   g.fillRect(rx - 2, ry - 5 + bob, 1, 1);
  const spY = ry - 12 - Math.floor((t * 14) % 8);
  g.fillStyle = "#ffffdb";
  g.fillRect(rx + (Math.floor(t * 7) % 3) - 1, spY, 1, 1);
}

function drawPersianExitArch(g, sx, floorY, t) {
  const cx = Math.round(sx);
  if (cx < -45 || cx > LW + 45) return;
  const archTop = floorY - 56;
  const archBot = floorY + 1;
  const hwMax = 18;
  for (let y = archTop - 4; y < archBot; y++) {
    let hw = hwMax + 4;
    if (y < archTop + 18) {
      const p = clamp((y - (archTop - 4)) / 22, 0, 1);
      hw = Math.round(Math.pow(p, 0.58) * (hwMax + 4));
    }
    if (hw > 0) {
      g.fillStyle = C_NAVY_DEEP; g.fillRect(cx - hw - 1, y, hw * 2 + 2, 1);
      g.fillStyle = C_STONE;     g.fillRect(cx - hw, y, hw * 2, 1);
      g.fillStyle = C_RIM;       g.fillRect(cx - hw, y, 2, 1);
    }
  }
  for (let y = archTop; y < archBot; y++) {
    let hw = hwMax;
    if (y < archTop + 18) {
      const p = clamp((y - archTop) / 18, 0, 1);
      hw = Math.round(Math.pow(p, 0.58) * hwMax);
    }
    if (hw > 0) {
      const grad = (y - archTop) / (archBot - archTop);
      g.fillStyle = grad < 0.35 ? "#3a2514" : (grad < 0.7 ? "#7a4d1e" : "#c98524");
      g.fillRect(cx - hw, y, hw * 2, 1);
    }
  }
  for (let s = 0; s < 5; s++) {
    const sy = archBot - 4 - s * 7;
    const sw = Math.max(8, 28 - s * 4);
    g.fillStyle = s % 2 === 0 ? "#ffd875" : "#eab354";
    g.fillRect(cx - Math.round(sw * 0.5), sy, sw, 3);
    g.fillStyle = "#5c3b16";
    g.fillRect(cx - Math.round(sw * 0.5), sy + 3, sw, 4);
  }
  for (let i = 0; i < 4; i++) {
    const mx = cx - 8 + ((i * 7 + Math.floor(t * 6)) % 16);
    const my = archTop + 12 + ((i * 11 + Math.floor(t * 9)) % 36);
    g.fillStyle = "#ffffdb";
    g.fillRect(mx, my, 1, 1);
  }
}

// ==================== 5-ROOM HANDCRAFTED LEVEL TEMPLATE ====================
const FLOOR_LOW = 126;
const FLOOR_HIGH = 94;
const LOWER_PIT_Y = 162;
const LEVEL_W = 1840;
const EXIT_X = 1756;

function makeLevelTemplate() {
  return {
    platforms: [
      { x0: 0,    x1: 252,  y: FLOOR_LOW,  cutRight: true },
      // [Chasm #1: 252..328]
      { x0: 328,  x1: 512,  y: FLOOR_LOW,  cutRight: false, grabLeft: true },
      // Room 2 Solid Raised Terrace (climbable BOTH Left 512 & Right 716!)
      { x0: 512,  x1: 716,  y: FLOOR_HIGH, cutRight: true,  climbLeft: true, climbRight: true },
      // Room 2 Exit & Portcullis #1
      { x0: 716,  x1: 860,  y: FLOOR_LOW,  cutRight: true },
      // [Crumbling Bridge: 860..956] + [Chasm #2: 956..1036]
      // Room 3 Elixir -> Room 4 Chomper -> CRIMSON PALACE GUARD DUEL ARENA -> Plate #2!
      { x0: 1036, x1: 1492, y: FLOOR_LOW,  cutRight: true,  grabLeft: true },
      // [Chasm #3: 1492..1568]
      { x0: 1568, x1: 1612, y: FLOOR_LOW,  cutRight: false, grabLeft: true },
      // Room 5 Grand Elevated Exit Terrace!
      { x0: 1612, x1: 1840, y: FLOOR_HIGH, cutRight: false, climbLeft: true },
    ],
    looseTiles: [
      { id: "L1", x0: 860, x1: 892, y: FLOOR_LOW, state: "solid", timer: 0, dropY: 0 },
      { id: "L2", x0: 892, x1: 924, y: FLOOR_LOW, state: "solid", timer: 0, dropY: 0 },
      { id: "L3", x0: 924, x1: 956, y: FLOOR_LOW, state: "solid", timer: 0, dropY: 0 },
    ],
    plates: [
      { id: "P1", x0: 636,  x1: 668,  y: FLOOR_HIGH, gateId: "G1", pressed: false, timed: false },
      { id: "P2", x0: 1424, x1: 1456, y: FLOOR_LOW,  gateId: "G2", pressed: false, timed: true, holdSec: 12.0 },
    ],
    gates: [
      { id: "G1", x: 768,  y: FLOOR_LOW,  topY: 46, open: 0, targetOpen: 0, closeTimer: 0 },
      { id: "G2", x: 1680, y: FLOOR_HIGH, topY: 18, open: 0, targetOpen: 0, closeTimer: 0 },
    ],
    spikes: [
      { id: "S1", x0: 252,  x1: 328,  baseY: LOWER_PIT_Y, maxH: 42, triggerX0: 215, triggerX1: 345, rise: 0, armed: false, floorTrap: false },
      { id: "F1", x0: 556,  x1: 586,  baseY: FLOOR_HIGH + 1, maxH: 20, rise: 0, floorTrap: true, period: 2.3, phase: 0.4, lastSfxCycle: -1 },
      { id: "S2", x0: 956,  x1: 1036, baseY: LOWER_PIT_Y, maxH: 42, triggerX0: 915, triggerX1: 1055, rise: 0, armed: false, floorTrap: false },
      { id: "S3", x0: 1492, x1: 1568, baseY: LOWER_PIT_Y, maxH: 42, triggerX0: 1452, triggerX1: 1584, rise: 0, armed: false, floorTrap: false },
    ],
    chompers: [
      { id: "C1", x: 1188, y: FLOOR_LOW, period: 1.85, phase: 0.0, closed: 0, lastSlamCycle: -1 },
    ],
    elixirs: [
      { id: "E1", x: 1094, y: FLOOR_LOW, taken: false },
    ],
    // Crimson Palace Guard defending Pressure Plate #2 in Room 4!
    guard: {
      x: 1372, y: FLOOR_LOW, dir: -1,
      hp: 3, maxHp: 3,
      state: "IDLE", // IDLE | GUARD | WINDUP | ATTACK | PARRY | STUN | HIT | DEAD
      stTime: 0,
      aiCooldown: 0.9,
      hitDealt: false,
      flashT: 0,
    },
    ceilings: [
      { x0: 112,  x1: 236,  yFront: 46, blockX0: 130,  blockX1: 222 },
      { x0: 356,  x1: 486,  yFront: 46, blockX0: 374,  blockX1: 472 },
      { x0: 736,  x1: 852,  yFront: 46, blockX0: 754,  blockX1: 846 },
      { x0: 1068, x1: 1442, yFront: 46, blockX0: 1104, blockX1: 1418 },
      { x0: 1638, x1: 1836, yFront: 18, blockX0: 1656, blockX1: 1836 },
    ],
    pillars: [
      { x: 126,  yTop: 51, yBot: FLOOR_LOW - 6 },
      { x: 372,  yTop: 51, yBot: FLOOR_LOW - 6 },
      { x: 1084, yTop: 51, yBot: FLOOR_LOW - 6 },
      { x: 1252, yTop: 51, yBot: FLOOR_LOW - 6 },
      { x: 1416, yTop: 51, yBot: FLOOR_LOW - 6 },
    ],
    torches: [
      [88, 84, 1], [198, 84, 2], [356, 84, 3], [462, 84, 4],
      [534, 54, 5], [612, 54, 6], [692, 54, 7], [826, 84, 8],
      [1066, 84, 9], [1142, 84, 10], [1292, 84, 11], [1394, 84, 12],
      [1642, 54, 13], [1722, 54, 14], [1792, 54, 15],
    ],
    voidBricks: [
      [62, 18, 1], [278, 18, 2], [412, 68, 3], [566, 16, 4],
      [660, 18, 5], [906, 20, 6], [992, 16, 7], [1166, 68, 8],
      [1342, 68, 9], [1524, 18, 10],
    ],
    checkpoints: [
      { x: 72,   y: FLOOR_LOW },
      { x: 364,  y: FLOOR_LOW },
      { x: 534,  y: FLOOR_HIGH },
      { x: 734,  y: FLOOR_LOW },
      { x: 1066, y: FLOOR_LOW },
      { x: 1258, y: FLOOR_LOW }, // Right before Palace Guard duel!
      { x: 1640, y: FLOOR_HIGH },
    ],
  };
}

// ==================== PLAYABLE DUNGEON CONTROLLER ====================
export function createPlayableDungeon() {
  const sfx = createDungeonSfx();

  // Prince sprites (72 total frames!)
  const sprIdle  = buildSpritePair(IDLE_SPRITE, HERO_PAL);
  const sprRun   = RUN_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprJump  = JUMP_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprRise  = RISE_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprClimb = CLIMB_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprTurn  = TURN_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprSwGuard  = SWORD_GUARD_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprSwAttack = SWORD_ATTACK_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprSwParry  = SWORD_PARRY_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprDeath    = DEATH_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprDrink    = DRINK_SPRITES.map(s => buildSpritePair(s, HERO_PAL));

  // Crimson Palace Guard sprites (same 1:1 rotoscoped combat & collapse animation in Guard palette!)
  const gIdle   = buildSpritePair(SWORD_GUARD_SPRITES[0], GUARD_PAL);
  const gGuard  = SWORD_GUARD_SPRITES.map(s => buildSpritePair(s, GUARD_PAL));
  const gAttack = SWORD_ATTACK_SPRITES.map(s => buildSpritePair(s, GUARD_PAL));
  const gParry  = SWORD_PARRY_SPRITES.map(s => buildSpritePair(s, GUARD_PAL));
  const gDeath  = DEATH_SPRITES.map(s => buildSpritePair(s, GUARD_PAL));

  const sprStiffRun  = STIFF_RUN_SPRITES.map(s => buildSpritePair(s, HERO_PAL));
  const sprStiffJump = buildSpritePair(STIFF_JUMP_SPRITE, HERO_PAL);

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
  let autoDemo = false;
  let startedPlaying = false;
  let runTimer = 0;
  let deaths = 0;
  let ledgeSaves = 0;
  let elixirsGot = 0;
  let guardDefeated = false;
  let winTime = 0;
  let toastText = "";
  let toastT = 0;

  const keys = { left: false, right: false, jump: false, slash: false, parry: false };
  let jumpBufT = 0;
  let slashBufT = 0;
  let parryBufT = 0;
  let coyoteT = 0;
  let touchRects = [];
  let activePointers = new Map();

  const P = {
    x: 72, y: FLOOR_LOW,
    vx: 0, vy: 0,
    dir: 1,
    state: "IDLE", // IDLE | RUN | TURN | JUMP | FALL | LAND | RISE | CLIMB | DRINK | SWORD_DRAW | SWORD_GUARD | SWORD_ATTACK | SWORD_PARRY | SWORD_HIT | DEATH | WIN
    stTime: 0,
    runPhase: 0,
    lastStepHalf: -1,
    climbLedgeX: 0, climbLedgeY: 0, climbDir: 1, climbStartIdx: 0, climbDur: 0.78,
    turnFromDir: 1,
    attackDealt: false,
    hp: 3,
    cpIdx: 0,
    dust: [],   // stone dust & steel sword sparks!
    flashT: 0,
  };

  function inDuelState() {
    return P.state === "SWORD_DRAW" || P.state === "SWORD_GUARD" || P.state === "SWORD_ATTACK"
        || P.state === "SWORD_PARRY" || P.state === "SWORD_HIT";
  }

  function showToast(msg, dur = 1.2) { toastText = msg; toastT = dur; }

  function spawnDust(x, y, count = 8, vxBias = 0, sparkColor = null) {
    for (let i = 0; i < count; i++) {
      const ang = sparkColor
        ? ((i / Math.max(1, count)) * Math.PI * 2)
        : (-Math.PI * (0.1 + (i / Math.max(1, count - 1)) * 0.8));
      const spd = sparkColor ? (28 + (i % 3) * 24) : (14 + (i % 3) * 11);
      P.dust.push({
        x: x + (sparkColor ? 0 : (i - count * 0.5)),
        y: y - (sparkColor ? 0 : 1),
        vx: Math.cos(ang) * spd + vxBias,
        vy: Math.sin(ang) * spd * (sparkColor ? 0.8 : 0.5) - (sparkColor ? 10 : 4),
        age: 0,
        life: sparkColor ? (0.20 + (i % 2) * 0.08) : (0.30 + (i % 3) * 0.07),
        col: sparkColor,
      });
    }
  }

  function resetLevel(enableDemo = false) {
    level = makeLevelTemplate();
    time = 0; runTimer = 0; deaths = 0; ledgeSaves = 0; elixirsGot = 0;
    guardDefeated = false; winTime = 0; shakeT = 0; toastT = 0;
    autoDemo = enableDemo; startedPlaying = enableDemo;
    jumpBufT = 0; slashBufT = 0; parryBufT = 0; coyoteT = 0;
    P.x = 72; P.y = FLOOR_LOW; P.vx = 0; P.vy = 0; P.dir = 1;
    P.state = "IDLE"; P.stTime = 0; P.runPhase = 0; P.lastStepHalf = -1;
    P.hp = 3; P.cpIdx = 0; P.dust = []; P.flashT = 0;
    camX = 0;
  }

  function respawnAtCheckpoint() {
    const cp = level.checkpoints[P.cpIdx] || level.checkpoints[0];
    for (const lt of level.looseTiles) { lt.state = "solid"; lt.timer = 0; lt.dropY = 0; }
    for (const sp of level.spikes) { if (!sp.floorTrap) { sp.rise = 0; sp.armed = false; } }
    // Reset Guard to fresh 3 HP if he wasn't defeated yet!
    if (level.guard.state !== "DEAD") {
      level.guard.x = 1372; level.guard.hp = 3; level.guard.state = "IDLE"; level.guard.stTime = 0; level.guard.aiCooldown = 0.9;
    }
    P.x = cp.x; P.y = cp.y; P.vx = 0; P.vy = 0; P.dir = 1;
    P.state = "IDLE"; P.stTime = 0; P.runPhase = 0; P.flashT = 0.7;
    jumpBufT = 0; slashBufT = 0; parryBufT = 0; coyoteT = 0;
    if (P.hp <= 0) P.hp = 3;
  }

  function findFloorUnder(x, curY, tolUp = 6, tolDown = 10) {
    let bestY = null;
    for (const pl of level.platforms) {
      if (x >= pl.x0 - 4 && x <= pl.x1 + 4 && pl.y >= curY - tolUp && pl.y <= curY + tolDown) {
        if (bestY === null || pl.y < bestY) bestY = pl.y;
      }
    }
    for (const lt of level.looseTiles) {
      if (lt.state !== "fallen" && lt.state !== "falling" && x >= lt.x0 - 3 && x <= lt.x1 + 3
          && lt.y >= curY - tolUp && lt.y <= curY + tolDown) {
        if (bestY === null || lt.y < bestY) bestY = lt.y;
      }
    }
    return bestY;
  }

  function resolveHorizontal(prevX, nextX, curY) {
    let x = clamp(nextX, 26, LEVEL_W - 26);
    let hitWall = false;
    for (const gt of level.gates) {
      if (gt.open < 0.72 && Math.abs(curY - gt.y) < 30) {
        const leftWall = gt.x + 1;
        const rightWall = gt.x + 21;
        if (prevX <= leftWall && x > leftWall) { x = leftWall; hitWall = true; }
        if (prevX >= rightWall && x < rightWall) { x = rightWall; hitWall = true; }
      }
    }
    for (const pl of level.platforms) {
      if (curY > pl.y + 8) {
        if (pl.climbLeft) { const wL = pl.x0 - 8; if (prevX <= wL && x > wL) { x = wL; hitWall = true; } }
        if (pl.climbRight) { const wR = pl.x1 + 8; if (prevX >= wR && x < wR) { x = wR; hitWall = true; } }
      }
    }
    // Live Palace Guard prevents walking straight past him — must win the sword duel!
    const g = level.guard;
    if (g.state !== "DEAD" && Math.abs(curY - g.y) < 20) {
      const minGap = 32;
      if (prevX < g.x && x > g.x - minGap) { x = g.x - minGap; hitWall = true; }
      if (prevX > g.x && x < g.x + minGap) { x = g.x + minGap; hitWall = true; }
    }
    return { x, hitWall };
  }

  function findClimbableStepAhead() {
    for (const pl of level.platforms) {
      if (P.y <= pl.y + 10 || P.y > pl.y + 40) continue;
      if (P.dir === 1 && pl.climbLeft && P.x >= pl.x0 - 36 && P.x <= pl.x0 + 2) return { ledgeX: pl.x0, ledgeY: pl.y, dir: 1 };
      if (P.dir === -1 && pl.climbRight && P.x <= pl.x1 + 36 && P.x >= pl.x1 - 2) return { ledgeX: pl.x1, ledgeY: pl.y, dir: -1 };
    }
    return null;
  }

  function findAirLedgeGrab(x, feetY) {
    for (const pl of level.platforms) {
      if (feetY < pl.y + 3 || feetY > pl.y + 40) continue;
      if (P.dir === 1 && (pl.grabLeft || pl.climbLeft) && x >= pl.x0 - 24 && x <= pl.x0 + 8) return { ledgeX: pl.x0, ledgeY: pl.y, dir: 1, isSave: !!pl.grabLeft };
      if (P.dir === -1 && pl.climbRight && x <= pl.x1 + 24 && x >= pl.x1 - 8) return { ledgeX: pl.x1, ledgeY: pl.y, dir: -1, isSave: false };
    }
    return null;
  }

  function startClimb(ledgeX, ledgeY, dir, startIdx = 0, isSave = false) {
    P.state = "CLIMB"; P.stTime = 0; P.vx = 0; P.vy = 0; P.dir = dir;
    P.climbLedgeX = ledgeX; P.climbLedgeY = ledgeY; P.climbDir = dir;
    P.climbStartIdx = startIdx; P.climbDur = startIdx === 0 ? 0.78 : 0.64;
    jumpBufT = 0; coyoteT = 0;
    if (isSave) { ledgeSaves++; shakeT = 0.12; showToast("LEDGE SAVE!", 1.1); }
    sfx.grab();
  }

  function executeJump() {
    jumpBufT = 0; coyoteT = 0;
    const stepLedge = findClimbableStepAhead();
    if (stepLedge) { startClimb(stepLedge.ledgeX, stepLedge.ledgeY, stepLedge.dir, 0, false); return; }
    const isRunning = Math.abs(P.vx) > 45;
    P.state = "JUMP"; P.stTime = 0;
    P.vx = P.dir * (isRunning ? 126.0 : 70.0);
    P.vy = isRunning ? -168.0 : -178.0;
    sfx.jump();
  }

  function triggerDeath(instantFall = false) {
    if (P.state === "DEATH" || P.state === "WIN") return;
    P.state = "DEATH"; P.stTime = instantFall ? 0.12 : 0;
    P.vx = 0; P.vy = 0;
    P.hp = Math.max(0, P.hp - 1);
    deaths++;
    shakeT = 0.28;
    sfx.hurt();
  }

  // ==================== PALACE GUARD DUEL AI ====================
  function updateGuard(dt) {
    const g = level.guard;
    if (g.flashT > 0) g.flashT = Math.max(0, g.flashT - dt);
    g.stTime += dt;

    if (g.state === "DEAD") return;

    const dx = P.x - g.x;
    const dist = Math.abs(dx);
    const sameFloor = Math.abs(P.y - g.y) < 16;

    // Trigger iconic sword draw when Prince approaches Room 4 arena!
    if (g.state === "IDLE") {
      if (sameFloor && dist < 118 && P.x > 1228 && P.state !== "DEATH" && P.state !== "WIN") {
        g.state = "GUARD"; g.stTime = 0; g.dir = dx < 0 ? -1 : 1; g.aiCooldown = 0.85;
        if (!inDuelState() && (P.state === "RUN" || P.state === "IDLE" || P.state === "RISE" || P.state === "LAND")) {
          P.state = "SWORD_DRAW"; P.stTime = 0; P.vx = 0; P.dir = g.x > P.x ? 1 : -1;
          sfx.draw();
          showToast("EN GARDE! SPACE: SLASH · ↑: PARRY", 2.0);
        }
      }
      return;
    }

    // Face the Prince cleanly
    if (g.state === "GUARD") g.dir = dx < 0 ? -1 : 1;

    if (g.state === "GUARD") {
      g.aiCooldown -= dt;
      // Subtle classic PoP duelist footwork keeping ideal sword distance (~52 px)
      const ideal = 52;
      if (sameFloor && dist > ideal + 6 && dist < 150) {
        g.x = clamp(g.x + g.dir * 38 * dt, 1272, 1456);
      } else if (sameFloor && dist < ideal - 10) {
        g.x = clamp(g.x - g.dir * 28 * dt, 1272, 1456);
      }
      if (sameFloor && dist < 66 && g.aiCooldown <= 0 && P.state !== "DEATH") {
        // Clear 0.36s telegraph windup before striking so player can parry!
        g.state = "WINDUP"; g.stTime = 0; g.hitDealt = false;
      }
    } else if (g.state === "WINDUP") {
      if (g.stTime >= 0.36) {
        g.state = "ATTACK"; g.stTime = 0; g.hitDealt = false;
        sfx.slash();
      }
    } else if (g.state === "ATTACK") {
      // Strike lands at stTime 0.14s if within sword reach (62px)!
      if (!g.hitDealt && g.stTime >= 0.14) {
        g.hitDealt = true;
        if (sameFloor && dist < 66 && P.state !== "DEATH") {
          if (P.state === "SWORD_PARRY") {
            // CLANG!! Player parried the Guard's blade! Sparks + Guard staggers open for counter-slash!
            sfx.clash();
            shakeT = 0.14;
            spawnDust((P.x + g.x) * 0.5, g.y - 26, 12, 0, "#ffff00");
            g.state = "STUN"; g.stTime = 0; g.x = clamp(g.x - g.dir * 10, 1272, 1456);
            showToast("PARRIED! COUNTER-SLASH!", 1.0);
            return;
          } else if (P.flashT <= 0.1) {
            // Guard struck Prince!
            P.hp = Math.max(0, P.hp - 1);
            shakeT = 0.22;
            spawnDust(P.x, P.y - 24, 8, -P.dir * 20, "#ff8600");
            if (P.hp <= 0) {
              triggerDeath(false);
            } else {
              sfx.hit();
              P.state = "SWORD_HIT"; P.stTime = 0; P.flashT = 0.55;
              P.x = clamp(P.x - P.dir * 12, 1236, g.x - 36);
            }
          }
        }
      }
      if (g.stTime >= 0.38) {
        g.state = "GUARD"; g.stTime = 0; g.aiCooldown = 0.95;
      }
    } else if (g.state === "PARRY") {
      if (g.stTime >= 0.32) { g.state = "GUARD"; g.stTime = 0; g.aiCooldown = 0.45; }
    } else if (g.state === "STUN") {
      if (g.stTime >= 0.72) { g.state = "GUARD"; g.stTime = 0; g.aiCooldown = 0.75; }
    } else if (g.state === "HIT") {
      if (g.stTime >= 0.34) { g.state = "GUARD"; g.stTime = 0; g.aiCooldown = 0.65; }
    }
  }

  // Smart Auto-Demo AI that beats ALL 5 ROOMS — including heroic elixir drink AND sword dueling the Palace Guard!
  function computeAutoDemoInput() {
    const out = { left: false, right: false, jump: false, slash: false, parry: false };
    if (P.state === "WIN" || P.state === "DEATH" || P.state === "DRINK") return out;

    // Sword duel AI: parry when Guard winds up, counter-slash when Guard is stunned or open!
    if (inDuelState()) {
      const g = level.guard;
      const dist = Math.abs(P.x - g.x);
      if (g.state === "WINDUP" && g.stTime > 0.12) { out.parry = true; return out; }
      if (g.state === "STUN" && dist < 64) { out.slash = true; return out; }
      if (dist > 56) out.right = true;
      else if (g.state === "GUARD" && g.stTime > 0.32) out.slash = true;
      return out;
    }

    const f1 = level.spikes.find(s => s.id === "F1");
    if (P.y === FLOOR_HIGH && P.x >= 534 && P.x <= 552 && f1 && f1.rise > 0.25) return out;
    const c1 = level.chompers[0];
    if (P.y === FLOOR_LOW && P.x >= 1146 && P.x <= 1172 && c1 && c1.closed > 0.22) return out;

    out.right = true;
    if (P.y === FLOOR_LOW && P.x >= 232 && P.x <= 254 && P.state === "RUN") out.jump = true;
    if (P.y === FLOOR_LOW && P.x >= 488 && P.x <= 510 && (P.state === "RUN" || P.state === "IDLE")) out.jump = true;
    if (P.y === FLOOR_LOW && P.x >= 936 && P.x <= 958 && P.state === "RUN") out.jump = true;
    if (P.y === FLOOR_LOW && P.x >= 1472 && P.x <= 1494 && P.state === "RUN") out.jump = true;
    if (P.y === FLOOR_LOW && P.x >= 1590 && P.x <= 1610 && (P.state === "RUN" || P.state === "IDLE")) out.jump = true;
    return out;
  }

  function stepSimulation(dt) {
    time += dt;
    if (startedPlaying && P.state !== "WIN") runTimer += dt;
    if (shakeT > 0) shakeT = Math.max(0, shakeT - dt);
    if (toastT > 0) toastT = Math.max(0, toastT - dt);
    if (P.flashT > 0) P.flashT = Math.max(0, P.flashT - dt);
    if (jumpBufT > 0) jumpBufT = Math.max(0, jumpBufT - dt);
    if (slashBufT > 0) slashBufT = Math.max(0, slashBufT - dt);
    if (parryBufT > 0) parryBufT = Math.max(0, parryBufT - dt);
    if (coyoteT > 0) coyoteT = Math.max(0, coyoteT - dt);

    for (let i = P.dust.length - 1; i >= 0; i--) {
      const d = P.dust[i];
      d.age += dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += (d.col ? 95 : 45) * dt;
      if (d.age >= d.life) P.dust.splice(i, 1);
    }

    for (let i = P.cpIdx + 1; i < level.checkpoints.length; i++) {
      const cp = level.checkpoints[i];
      if (P.x >= cp.x && Math.abs(P.y - cp.y) < 10 && (P.state === "RUN" || P.state === "IDLE" || P.state === "RISE" || P.state === "SWORD_GUARD")) {
        P.cpIdx = i;
      }
    }

    // Loose crumbling tiles
    for (const lt of level.looseTiles) {
      if (lt.state === "solid") {
        const onTile = (P.state === "RUN" || P.state === "IDLE" || P.state === "RISE" || P.state === "TURN" || P.state === "LAND")
          && Math.abs(P.y - lt.y) < 5 && P.x >= lt.x0 - 2 && P.x <= lt.x1 + 2;
        if (onTile) { lt.state = "shaking"; lt.timer = 0; spawnDust((lt.x0 + lt.x1) * 0.5, lt.y + 6, 4, 0); sfx.crumble(); }
      } else if (lt.state === "shaking") {
        lt.timer += dt;
        if (lt.timer >= 0.42) { lt.state = "falling"; lt.timer = 0; }
      } else if (lt.state === "falling") {
        lt.timer += dt;
        lt.dropY = lt.timer * lt.timer * 230;
        if (lt.y + lt.dropY >= LOWER_PIT_Y + 6) lt.state = "fallen";
      }
    }

    // Pressure plates & gates
    for (const pl of level.plates) {
      const stepped = Math.abs(P.y - pl.y) < 6 && P.x >= pl.x0 - 4 && P.x <= pl.x1 + 4
        && P.state !== "JUMP" && P.state !== "FALL" && P.state !== "CLIMB";
      if (stepped && (!pl.pressed || pl.timed)) {
        const gt = level.gates.find(g => g.id === pl.gateId);
        if (!pl.pressed) {
          pl.pressed = true; sfx.plate();
          if (gt) { gt.targetOpen = 1; gt.closeTimer = pl.timed ? pl.holdSec : 0; sfx.gate(); }
          showToast(pl.timed ? "EXIT GATE OPEN · HURRY!" : "GATE OPENED!", 1.3);
        } else if (pl.timed && gt) {
          gt.targetOpen = 1; gt.closeTimer = pl.holdSec;
        }
      }
    }
    for (const gt of level.gates) {
      if (gt.closeTimer > 0) {
        gt.closeTimer = Math.max(0, gt.closeTimer - dt);
        if (gt.closeTimer === 0) {
          gt.targetOpen = 0;
          const pl = level.plates.find(p => p.gateId === gt.id);
          if (pl) pl.pressed = false;
        }
      }
      if (gt.open < gt.targetOpen) gt.open = Math.min(gt.targetOpen, gt.open + dt * 0.95);
      else if (gt.open > gt.targetOpen) gt.open = Math.max(gt.targetOpen, gt.open - dt * 0.35);
    }

    // Spikes
    for (const sp of level.spikes) {
      if (sp.floorTrap) {
        const cyc = Math.floor((time + sp.phase) / sp.period);
        const ph = ((time + sp.phase) % sp.period) / sp.period;
        if (ph < 0.52) sp.rise = 0;
        else if (ph < 0.60) {
          sp.rise = (ph - 0.52) / 0.08;
          if (cyc !== sp.lastSfxCycle && Math.abs(P.x - sp.x0) < 190) { sp.lastSfxCycle = cyc; sfx.spikes(); }
        } else if (ph < 0.88) sp.rise = 1;
        else sp.rise = 1 - (ph - 0.88) / 0.12;
      } else {
        if (!sp.armed && P.x >= sp.triggerX0 && P.x <= sp.triggerX1) { sp.armed = true; sfx.spikes(); }
        if (sp.armed && sp.rise < 1) sp.rise = Math.min(1, sp.rise + dt * 4.8);
      }
    }

    // Chomper jaws
    for (const ch of level.chompers) {
      const cyc = Math.floor((time + ch.phase) / ch.period);
      const ph = ((time + ch.phase) % ch.period) / ch.period;
      if (ph < 0.58) ch.closed = 0;
      else if (ph < 0.66) {
        ch.closed = (ph - 0.58) / 0.08;
        if (cyc !== ch.lastSlamCycle && Math.abs(P.x - ch.x) < 220) { ch.lastSlamCycle = cyc; sfx.chomp(); }
      } else if (ph < 0.84) ch.closed = 1;
      else ch.closed = 1 - (ph - 0.84) / 0.16;
    }

    // Ruby Elixir -> trigger full 7-frame heroic DRINK animation!
    for (const el of level.elixirs) {
      if (!el.taken && Math.abs(P.x - el.x) < 12 && Math.abs(P.y - el.y) < 10
          && (P.state === "RUN" || P.state === "IDLE" || P.state === "RISE")) {
        el.taken = true;
        elixirsGot++;
        P.x = el.x - 6; P.vx = 0; P.dir = 1;
        P.state = "DRINK"; P.stTime = 0;
        sfx.elixir();
        showToast("+1 LIFE ELIXIR!", 1.3);
      }
    }

    // Update Palace Guard AI
    updateGuard(dt);

    const inp = autoDemo ? computeAutoDemoInput() : keys;
    if (autoDemo && inp.jump) jumpBufT = 0.12;
    if (autoDemo && inp.slash) slashBufT = 0.12;
    if (autoDemo && inp.parry) parryBufT = 0.12;
    const wantDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);

    P.stTime += dt;

    // ---- PLAYER STATE MACHINE ----
    if (P.state === "WIN") {
      P.x = Math.min(EXIT_X + 2, P.x + 56 * dt);
      P.runPhase = (P.runPhase + dt / RUN_CYCLE_SEC) % 1;
      if (autoDemo && P.stTime > 2.4) resetLevel(true);
    } else if (P.state === "DEATH") {
      // Full 8-frame rotoscoped recoil -> knee drop -> flat collapse onto stone!
      if (P.stTime >= 1.15) respawnAtCheckpoint();
    } else if (P.state === "DRINK") {
      // Full 7-frame rotoscoped bend -> grab flask -> heroic head-back gulp!
      if (P.stTime >= 0.48 && P.stTime - dt < 0.48) {
        P.hp = Math.min(3, P.hp + 1);
        spawnDust(P.x + 4, P.y - 34, 8, 0, "#ffd875");
      }
      if (P.stTime >= 0.92) {
        P.state = wantDir !== 0 ? "RUN" : "IDLE";
        P.stTime = 0;
      }
    } else if (P.state === "SWORD_DRAW") {
      if (P.stTime >= 0.34) { P.state = "SWORD_GUARD"; P.stTime = 0; }
    } else if (P.state === "SWORD_GUARD") {
      const g = level.guard;
      // Auto-sheathe sword cleanly once Palace Guard is defeated OR if player retreats far away!
      if (g.state === "DEAD" || Math.abs(P.x - g.x) > 145) {
        P.state = "IDLE"; P.stTime = 0;
      } else {
        P.dir = g.x >= P.x ? 1 : -1;
        // Duel footwork advance/retreat
        if (wantDir !== 0) {
          const spd = wantDir === P.dir ? 52 : 44;
          const res = resolveHorizontal(P.x, P.x + wantDir * spd * dt, P.y);
          P.x = res.x;
        }
        // Parry (↑ / W / K / X / PARRY button) or Slash (Space / F / J / Z / SLASH button)!
        if (parryBufT > 0) {
          parryBufT = 0;
          P.state = "SWORD_PARRY"; P.stTime = 0;
          sfx.draw();
        } else if (slashBufT > 0 || jumpBufT > 0) {
          slashBufT = 0; jumpBufT = 0;
          P.state = "SWORD_ATTACK"; P.stTime = 0; P.attackDealt = false;
          sfx.slash();
        }
      }
    } else if (P.state === "SWORD_PARRY") {
      // Hold crisp overhead parry for 0.38s (deflects Guard strikes with sparks!)
      if (P.stTime >= 0.38) { P.state = "SWORD_GUARD"; P.stTime = 0; }
    } else if (P.state === "SWORD_ATTACK") {
      const g = level.guard;
      if (!P.attackDealt && P.stTime >= 0.13) {
        P.attackDealt = true;
        const dist = Math.abs(P.x - g.x);
        if (g.state !== "DEAD" && Math.abs(P.y - g.y) < 18 && dist < 68) {
          // Guard can parry only if in GUARD & not stunned (~35% chance on first raw swing, 0% when STUNNED or WINDUP!)
          const guardBlocks = (g.state === "GUARD" && g.hp > 1 && Math.floor(time * 7) % 3 === 0);
          if (guardBlocks) {
            g.state = "PARRY"; g.stTime = 0;
            sfx.clash(); shakeT = 0.10;
            spawnDust((P.x + g.x) * 0.5, g.y - 26, 10, 0, "#ffff00");
            showToast("BLOCKED! PARRY HIS STRIKE!", 0.9);
          } else {
            // CLEAN HIT ON PALACE GUARD!
            g.hp = Math.max(0, g.hp - 1);
            g.flashT = 0.25;
            g.x = clamp(g.x + P.dir * 14, 1272, 1456);
            shakeT = 0.16;
            spawnDust(g.x, g.y - 24, 10, P.dir * 22, "#ff8600");
            if (g.hp <= 0) {
              g.state = "DEAD"; g.stTime = 0;
              guardDefeated = true;
              sfx.hurt();
              showToast("PALACE GUARD DEFEATED!", 1.5);
            } else {
              g.state = "HIT"; g.stTime = 0;
              sfx.hit();
            }
          }
        }
      }
      if (P.stTime >= 0.34) {
        P.state = level.guard.state === "DEAD" ? "IDLE" : "SWORD_GUARD";
        P.stTime = 0;
      }
    } else if (P.state === "SWORD_HIT") {
      if (P.stTime >= 0.30) { P.state = "SWORD_GUARD"; P.stTime = 0; }
    } else if (P.state === "IDLE") {
      P.vx = 0; P.vy = 0;
      const fl = findFloorUnder(P.x, P.y, 4, 8);
      if (fl === null) { P.state = "FALL"; P.stTime = 0; coyoteT = 0.13; }
      else {
        P.y = fl; coyoteT = 0.13;
        if (jumpBufT > 0) executeJump();
        else if (wantDir !== 0) {
          P.dir = wantDir; P.state = "RUN"; P.stTime = 0; P.runPhase = 0.12; P.lastStepHalf = -1;
          P.vx = P.dir * RUN_SPEED * 0.45;
        }
      }
    } else if (P.state === "RUN") {
      coyoteT = 0.13;
      if (jumpBufT > 0) {
        executeJump();
      } else if (wantDir === -P.dir && Math.abs(P.vx) > 85) {
        P.state = "TURN"; P.stTime = 0; P.turnFromDir = P.dir;
        spawnDust(P.x + P.dir * 8, P.y, 6, P.dir * 16);
        sfx.skid();
      } else if (wantDir === -P.dir) {
        P.dir = wantDir; P.vx = P.dir * 48;
      } else if (wantDir === 0) {
        P.state = "IDLE"; P.stTime = 0; P.vx = 0;
      } else {
        P.vx = lerp(P.vx, P.dir * RUN_SPEED, Math.min(1, dt * 18));
        const prevX = P.x;
        const res = resolveHorizontal(prevX, P.x + P.vx * dt, P.y);
        P.x = res.x;
        if (res.hitWall) { P.vx = 0; P.state = "IDLE"; P.stTime = 0; }
        else {
          const speedFrac = Math.abs(P.vx) / RUN_SPEED;
          P.runPhase = (P.runPhase + (dt / RUN_CYCLE_SEC) * Math.max(0.55, speedFrac)) % 1;
          const halfIdx = (P.runPhase >= 0.117 && P.runPhase < 0.617) ? 0 : 1;
          if (halfIdx !== P.lastStepHalf && Math.abs(P.x - prevX) > 0.15) { P.lastStepHalf = halfIdx; sfx.step(); }
        }
        const fl = findFloorUnder(P.x, P.y, 5, 10);
        if (fl === null) { P.state = "FALL"; P.stTime = 0; P.vx = P.dir * Math.max(60, Math.abs(P.vx) * 0.78); P.vy = 8; }
        else P.y = fl;
      }
    } else if (P.state === "TURN") {
      if (jumpBufT > 0) { P.dir = -P.turnFromDir; executeJump(); return; }
      const dur = 0.24;
      const p = clamp(P.stTime / dur, 0, 1);
      const decel = Math.max(0, 1 - p * 1.9);
      const res = resolveHorizontal(P.x, P.x + P.turnFromDir * RUN_SPEED * 0.50 * decel * dt, P.y);
      P.x = res.x;
      const fl = findFloorUnder(P.x, P.y, 5, 10);
      if (fl === null) { P.state = "FALL"; P.stTime = 0; P.vx = P.turnFromDir * 42; P.vy = 8; }
      else P.y = fl;
      if (p >= 1) {
        P.dir = -P.turnFromDir;
        if (wantDir === P.dir) { P.state = "RUN"; P.stTime = 0; P.vx = P.dir * 65; P.runPhase = 0.12; P.lastStepHalf = -1; }
        else { P.state = "IDLE"; P.stTime = 0; P.vx = 0; }
      }
    } else if (P.state === "JUMP" || P.state === "FALL") {
      if (P.state === "FALL" && coyoteT > 0 && jumpBufT > 0) { executeJump(); return; }
      if (wantDir !== 0 && P.state === "FALL") {
        P.vx = clamp(P.vx + wantDir * 140 * dt, -110, 110);
        if (Math.abs(P.vx) > 20) P.dir = P.vx > 0 ? 1 : -1;
      }
      const prevX = P.x, prevY = P.y;
      P.vy = Math.min(280, P.vy + GRAVITY * dt);
      const res = resolveHorizontal(prevX, P.x + P.vx * dt, P.y);
      P.x = res.x;
      if (res.hitWall) P.vx = 0;
      P.y += P.vy * dt;

      if (P.vy > -35) {
        const grab = findAirLedgeGrab(P.x, P.y);
        if (grab && P.y > grab.ledgeY + 3) { startClimb(grab.ledgeX, grab.ledgeY, grab.dir, 3, grab.isSave); return; }
      }
      if (P.vy >= 0) {
        const sweepTol = Math.max(8, P.y - prevY + 4);
        const fl = findFloorUnder(P.x, P.y, sweepTol, 8);
        if (fl !== null && prevY <= fl + 6 && P.y >= fl - 2) {
          P.y = fl; P.vy = 0;
          spawnDust(P.x, P.y, 9, P.vx * 0.12);
          shakeT = 0.11; sfx.land();
          P.state = "LAND"; P.stTime = 0;
          return;
        }
      }
    } else if (P.state === "LAND") {
      coyoteT = 0.13;
      P.vx *= Math.max(0, 1 - dt * 10);
      P.x = resolveHorizontal(P.x, P.x + P.vx * dt, P.y).x;
      if (P.stTime >= 0.09) {
        if (jumpBufT > 0) executeJump();
        else { P.state = "RISE"; P.stTime = 0; }
      }
    } else if (P.state === "RISE") {
      coyoteT = 0.13;
      const dur = 0.22;
      const p = clamp(P.stTime / dur, 0, 1);
      if (jumpBufT > 0 && p >= 0.25) { executeJump(); return; }
      if (wantDir !== 0) {
        P.dir = wantDir;
        P.vx = P.dir * RUN_SPEED * lerp(0.55, 1.0, p);
        P.x = resolveHorizontal(P.x, P.x + P.vx * dt, P.y).x;
      } else P.vx = 0;
      const fl = findFloorUnder(P.x, P.y, 5, 10);
      if (fl === null) { P.state = "FALL"; P.stTime = 0; P.vy = 10; }
      else P.y = fl;
      if (p >= 1.0) {
        if (jumpBufT > 0) executeJump();
        else if (wantDir !== 0) { P.state = "RUN"; P.stTime = 0; P.runPhase = 0.04; P.lastStepHalf = -1; }
        else { P.state = "IDLE"; P.stTime = 0; P.vx = 0; }
      }
    } else if (P.state === "CLIMB") {
      const p = clamp(P.stTime / P.climbDur, 0, 1);
      if (p > 0.34 && p < 0.42 && Math.abs(P.stTime - P.climbDur * 0.37) < dt) sfx.climb();
      P.x = lerp(P.climbLedgeX - P.climbDir * 14, P.climbLedgeX + P.climbDir * 10, easeInOut(p));
      P.y = lerp(P.climbLedgeY + 26, P.climbLedgeY, easeInOut(p));
      if (p >= 1.0) {
        P.x = P.climbLedgeX + P.climbDir * 12; P.y = P.climbLedgeY;
        spawnDust(P.x, P.y, 6, P.climbDir * 8);
        sfx.step(); P.state = "RISE"; P.stTime = 0;
      }
    }

    // ---- HAZARD CHECKS ----
    if (P.state !== "DEATH" && P.state !== "WIN" && P.state !== "CLIMB" && P.flashT <= 0.1) {
      for (const sp of level.spikes) {
        if (sp.rise < 0.48) continue;
        if (P.x >= sp.x0 + 5 && P.x <= sp.x1 - 5) {
          const tipY = sp.baseY - sp.maxH * sp.rise + 5;
          if (P.y >= tipY && P.y <= sp.baseY + 8) { triggerDeath(true); return; }
        }
      }
      if (P.y >= LOWER_PIT_Y - 2) { triggerDeath(true); return; }
      for (const ch of level.chompers) {
        if (ch.closed > 0.68 && Math.abs(P.x - ch.x) < 7 && Math.abs(P.y - ch.y) < 20) { triggerDeath(false); return; }
      }
    }

    if (P.state !== "WIN" && P.state !== "DEATH" && P.x >= EXIT_X - 8 && Math.abs(P.y - FLOOR_HIGH) < 16) {
      P.state = "WIN"; P.stTime = 0; winTime = runTimer; sfx.win();
    }

    const focusX = inDuelState() ? ((P.x + level.guard.x) * 0.5) : (P.x + (P.dir > 0 ? 44 : -40));
    const targetCamX = clamp(focusX - LW * 0.5, 0, LEVEL_W - LW);
    camX = lerp(camX, targetCamX, Math.min(1, dt * 7.5));
  }

  function drawPairAt(g, pair, worldX, footY, faceRight, shakeY) {
    const img = faceRight ? pair.r : pair.l;
    const ax = faceRight ? pair.ax : pair.axFlip;
    const dx = Math.round(worldX - camX - ax);
    const dy = Math.round(footY - FLOOR_Y + shakeY);
    g.imageSmoothingEnabled = false;
    g.drawImage(img, dx, dy);
  }

  function getHeroPair(stiffMode) {
    if (stiffMode) {
      if (P.state === "JUMP" || P.state === "FALL" || P.state === "CLIMB") return sprStiffJump;
      if (P.state === "RUN" || P.state === "RISE" || P.state === "WIN") return sprStiffRun[Math.floor(P.runPhase * 3) % 3];
      return sprStiffRun[0];
    }
    if (P.state === "RUN" || P.state === "WIN") return sprRun[sampleRunFrameIdx(P.runPhase)];
    if (P.state === "JUMP") {
      let ji = 4;
      if (P.vy < -125) ji = 1; else if (P.vy < -85) ji = 2; else if (P.vy < -35) ji = 3;
      else if (P.vy < 20) ji = 4; else if (P.vy < 70) ji = 5; else if (P.vy < 115) ji = 6;
      else if (P.vy < 155) ji = 7; else ji = 8;
      return sprJump[ji];
    }
    if (P.state === "FALL") return sprJump[P.vy < 90 ? 6 : 8];
    if (P.state === "LAND") return sprJump[P.stTime < 0.04 ? 9 : 10];
    if (P.state === "RISE") return sprRise[Math.min(sprRise.length - 1, Math.floor(clamp(P.stTime / 0.22, 0, 0.999) * sprRise.length))];
    if (P.state === "TURN") return sprTurn[Math.min(sprTurn.length - 1, Math.floor(clamp(P.stTime / 0.24, 0, 0.999) * sprTurn.length))];
    if (P.state === "DRINK") return sprDrink[Math.min(sprDrink.length - 1, Math.floor(clamp(P.stTime / 0.92, 0, 0.999) * sprDrink.length))];
    if (P.state === "DEATH") return sprDeath[Math.min(sprDeath.length - 1, Math.floor(clamp(P.stTime / 0.82, 0, 0.999) * sprDeath.length))];
    if (P.state === "SWORD_DRAW") return sprSwGuard[Math.min(2, Math.floor(clamp(P.stTime / 0.34, 0, 0.999) * 3))];
    if (P.state === "SWORD_GUARD") return sprSwGuard[2 + (Math.floor(time * 2.5) % 2)];
    if (P.state === "SWORD_ATTACK") return sprSwAttack[Math.min(sprSwAttack.length - 1, Math.floor(clamp(P.stTime / 0.34, 0, 0.999) * sprSwAttack.length))];
    if (P.state === "SWORD_PARRY") return sprSwParry[Math.min(sprSwParry.length - 1, Math.floor(clamp(P.stTime / 0.26, 0, 0.999) * sprSwParry.length))];
    if (P.state === "SWORD_HIT") return sprDeath[0];
    return sprIdle;
  }

  function renderGuard(g, shakeY) {
    const gr = level.guard;
    const sx = gr.x - camX;
    if (sx < -60 || sx > LW + 60) return;

    // Contact shadow under Palace Guard
    if (gr.state !== "DEAD") {
      g.fillStyle = "rgba(12, 32, 60, 0.40)";
      g.fillRect(Math.round(sx) - 8, Math.round(gr.y - 1 + shakeY), 16, 2);
    }

    let pair = gIdle;
    if (gr.state === "GUARD") pair = gGuard[2 + (Math.floor(time * 2.2) % 2)];
    else if (gr.state === "WINDUP") pair = gAttack[0];
    else if (gr.state === "ATTACK") pair = gAttack[Math.min(gAttack.length - 1, Math.floor(clamp(gr.stTime / 0.38, 0, 0.999) * gAttack.length))];
    else if (gr.state === "PARRY") pair = gParry[Math.min(gParry.length - 1, Math.floor(clamp(gr.stTime / 0.24, 0, 0.999) * gParry.length))];
    else if (gr.state === "STUN" || gr.state === "HIT") pair = gDeath[0];
    else if (gr.state === "DEAD") pair = gDeath[Math.min(gDeath.length - 1, Math.floor(clamp(gr.stTime / 0.80, 0, 0.999) * gDeath.length))];

    // Subtle flash when hit!
    if (gr.flashT > 0 && Math.floor(time * 26) % 2 === 0) return;
    drawPairAt(g, pair, gr.x, gr.y, gr.dir > 0, shakeY);

    // Clear telegraph glint above Guard's blade during WINDUP so player can time their PARRY!
    if (gr.state === "WINDUP") {
      const gx = Math.round(sx + gr.dir * 18);
      const gy = Math.round(gr.y - 36 + shakeY);
      g.fillStyle = "#ffff00";
      g.fillRect(gx - 1, gy - 4, 2, 8);
      g.fillRect(gx - 4, gy - 1, 8, 2);
      g.fillStyle = C_WHITE;
      g.fillRect(gx - 1, gy - 1, 2, 2);
    }
  }

  function renderVgaBuffer(g, stiffMode, portrait = false) {
    const shakeY = shakeT > 0 ? Math.round(Math.sin(time * 58) * Math.min(2.0, shakeT * 10)) : 0;

    g.fillStyle = C_VOID;
    g.fillRect(0, 0, LW, PLAY_BOT);

    for (const [bx, by, seed] of level.voidBricks) drawVoidBrickCluster(g, bx - camX * 0.92, by + shakeY, seed);
    drawObliqueBarredWindow(g, 14 - camX, 4 + shakeY, 68 + shakeY);
    drawFoundationWall(g, 0 - camX, 42 - camX, 71 + shakeY, FLOOR_LOW - 6 + shakeY, 0, true);

    for (const pl of level.pillars) {
      drawBackCrosshatchPillar(g, pl.x + 13 - camX, pl.yTop - 4 + shakeY, pl.yBot + shakeY);
      drawStoneColumn(g, pl.x - camX, pl.yTop + shakeY, pl.yBot + shakeY, pl.x, true);
    }
    for (const sp of level.spikes) {
      if (sp.floorTrap) continue;
      drawBackCrosshatchPillar(g, (sp.x0 + 38) - camX, FLOOR_LOW + 12 + shakeY, LOWER_PIT_Y - 2 + shakeY);
      drawStoneColumn(g, (sp.x0 + 25) - camX, FLOOR_LOW + 16 + shakeY, LOWER_PIT_Y + 2 + shakeY, sp.x0, true);
    }

    for (const c of level.ceilings) {
      drawFoundationWall(g, c.blockX0 - camX, c.blockX1 - camX, 0, c.yFront - OBL + 2 + shakeY, c.blockX0, false);
      drawObliqueDeck(g, c.x0 - camX, c.x1 - camX, c.yFront + shakeY, OBL, c.x0, { cutRight: true });
      drawObliqueDropWall(g, c.x1 - camX, c.yFront + shakeY, c.yFront + 5 + shakeY, OBL);
    }

    for (const [tx, ty, seed] of level.torches) drawVgaTorch(g, tx - camX, ty + shakeY, time, seed);
    drawPersianExitArch(g, EXIT_X - camX, FLOOR_HIGH + shakeY, time);

    for (const gt of level.gates) {
      const gx = Math.round(gt.x - camX);
      if (gx < -45 || gx > LW + 45) continue;
      const gTop = gt.topY + 5 + shakeY;
      const gBot = gt.y - 1 + shakeY;
      const liftH = Math.round(easeInOut(gt.open) * (gBot - gTop - 8));
      const barBot = gBot - liftH;

      g.fillStyle = C_NAVY_DEEP; g.fillRect(gx - 2, gTop, 26, gBot - gTop + 6);
      g.fillStyle = C_VOID;      g.fillRect(gx + 2, gTop, 20, gBot - gTop + 4);
      drawStoneColumn(g, gx - 13, gTop, gt.y + 3 + shakeY, gt.x, false);
      if (barBot > gTop) {
        for (let bx = gx + 3; bx <= gx + 20; bx += 6) {
          g.fillStyle = C_IRON_DK; g.fillRect(bx, gTop, 3, barBot - gTop);
          g.fillStyle = C_IRON_LT; g.fillRect(bx, gTop, 2, barBot - gTop);
          g.fillStyle = C_WHITE;   g.fillRect(bx, gTop, 1, barBot - gTop);
        }
        for (let by = barBot - 2; by >= gTop + 4; by -= 10) {
          g.fillStyle = C_IRON_DK; g.fillRect(gx + 1, by, 21, 3);
          g.fillStyle = C_IRON_LT; g.fillRect(gx + 1, by, 21, 2);
          g.fillStyle = C_WHITE;   g.fillRect(gx + 1, by, 21, 1);
        }
      }
      drawStoneColumn(g, gx + 22, gTop, gt.y - 5 + shakeY, gt.x + 9, true);
    }

    for (const sp of level.spikes) {
      if (sp.floorTrap) continue;
      const px0 = sp.x0 - camX, px1 = sp.x1 - camX;
      drawObliqueDeck(g, px0 - 4, px1 + 4, LOWER_PIT_Y + shakeY, 9, sp.x0 - 4, {});
      drawStoneBlock(g, px0 + 4, LOWER_PIT_Y - 5 + shakeY, 12, 6, sp.x0 + 1, false);
      drawStoneBlock(g, px0 + 14, LOWER_PIT_Y - 3 + shakeY, 10, 5, sp.x0 + 2, true);
      drawSpikes(g, px0 + 5, px1 - 4, LOWER_PIT_Y - 2 + shakeY, sp.rise, sp.maxH, false);
    }

    for (const pl of level.platforms) {
      const yF = pl.y + 5 + shakeY;
      drawFoundationWall(g, pl.x0 - camX, pl.x1 - camX, yF + 5, PLAY_BOT, pl.x0, false);
      drawObliqueDeck(g, pl.x0 - camX, pl.x1 - camX, yF, OBL, pl.x0, { cutRight: !!pl.cutRight });
      if (pl.cutRight) drawObliqueDropWall(g, pl.x1 - camX, yF, PLAY_BOT, OBL);
      if (pl.climbLeft) {
        const lx = Math.round(pl.x0 - camX);
        if (lx > -16 && lx < LW + 16) { g.fillStyle = C_RIM; g.fillRect(lx, yF, 6, 1); }
      }
    }

    for (const pl of level.plates) {
      drawObliqueDeck(g, pl.x0 - camX, pl.x1 - camX, pl.y + 5 + shakeY, OBL, pl.x0, {
        isPlate: true,
        plateDrop: pl.pressed ? 0 : -2,
      });
    }

    for (const sp of level.spikes) {
      if (sp.floorTrap) drawSpikes(g, sp.x0 - camX, sp.x1 - camX, sp.baseY + shakeY, sp.rise, sp.maxH, true);
    }

    for (const lt of level.looseTiles) {
      if (lt.state === "fallen") continue;
      const jig = lt.state === "shaking" ? ((Math.floor(time * 42) % 2) ? 1 : 0) : 0;
      const yf = lt.y + 5 + jig + Math.round(lt.dropY) + shakeY;
      drawObliqueDeck(g, lt.x0 - camX, lt.x1 - camX, yf, lt.state === "falling" ? 9 : OBL, lt.x0, {
        cutRight: lt.id === "L3",
        isLoose: true,
      });
      if (lt.state !== "falling") { g.fillStyle = C_NAVY_DEEP; g.fillRect(Math.round(lt.x0 - camX), yf, 1, 5); }
    }

    for (const ch of level.chompers) drawChomper(g, ch.x - camX, ch.y + shakeY, ch.closed);
    for (const el of level.elixirs) if (!el.taken) drawElixir(g, el.x - camX, el.y + shakeY, time);

    // Draw Crimson Palace Guard
    renderGuard(g, shakeY);

    // Contact shadow under Prince
    const hx = Math.round(P.x - camX);
    const flNow = findFloorUnder(P.x, P.y, 4, 24);
    if (flNow !== null && P.state !== "CLIMB" && P.state !== "DEATH") {
      const lift = Math.max(0, flNow - P.y);
      const shA = clamp(0.40 - lift * 0.014, 0.06, 0.40);
      const shW = Math.max(6, Math.round(14 - lift * 0.3));
      g.fillStyle = `rgba(12, 32, 60, ${shA})`;
      g.fillRect(hx - Math.round(shW * 0.5), Math.round(flNow - 1 + shakeY), shW, 2);
    }

    // Draw Prince (all 72 frames!)
    const blinkHide = (P.flashT > 0 && P.state !== "DEATH" && Math.floor(time * 18) % 2 === 0);
    if (!blinkHide) {
      if (P.state === "CLIMB" && !stiffMode) {
        const p = clamp(P.stTime / P.climbDur, 0, 1);
        const count = sprClimb.length - P.climbStartIdx;
        const ci = Math.min(sprClimb.length - 1, P.climbStartIdx + Math.floor(p * count * 0.999));
        const pair = sprClimb[ci];
        const meta = CLIMB_SPRITES[ci];
        const dx = P.climbDir === 1
          ? Math.round(P.climbLedgeX - camX + meta.ledgeOffX)
          : Math.round(P.climbLedgeX - camX - SPRITE_W - meta.ledgeOffX);
        const dy = Math.round(P.climbLedgeY + meta.ledgeOffY + 1 + shakeY);
        g.imageSmoothingEnabled = false;
        g.drawImage(P.climbDir === 1 ? pair.r : pair.l, dx, dy);
      } else {
        const faceRight = (P.state === "TURN") ? (P.turnFromDir > 0) : (P.dir >= 0);
        drawPairAt(g, getHeroPair(stiffMode), P.x, P.y, faceRight, shakeY);
      }
    }

    // Stone dust & steel sword clash sparks!
    for (const d of P.dust) {
      const p = d.age / d.life;
      const sz = p < 0.45 ? 2 : 1;
      g.fillStyle = d.col ? (p < 0.4 ? C_WHITE : d.col) : (p < 0.45 ? C_RIM : C_STONE);
      g.fillRect(Math.round(d.x - camX), Math.round(d.y - sz + shakeY), sz, sz);
    }

    // Clean bottom 10px VGA HUD strip (Prince ruby triangles + Guard crimson triangles during duel + map bar!)
    g.fillStyle = C_VOID;
    g.fillRect(0, PLAY_BOT, LW, HUD_H);
    g.fillStyle = C_NAVY_DARK;
    g.fillRect(0, PLAY_BOT, LW, 1);

    const hudLeftX = portrait ? 6 : 122;
    for (let i = 0; i < 3; i++) {
      const tx = hudLeftX + i * 9;
      const ty = PLAY_BOT + 2;
      g.fillStyle = i < P.hp ? "#e70000" : "#304559";
      g.fillRect(tx, ty, 2, 5);
      g.fillRect(tx + 2, ty + 1, 2, 3);
      g.fillRect(tx + 4, ty + 2, 2, 1);
      if (i < P.hp) { g.fillStyle = "#ff8600"; g.fillRect(tx, ty + 1, 1, 2); }
    }

    // Palace Guard health pips appear in the VGA strip during the Room 4 duel!
    if (level.guard.state !== "IDLE" && level.guard.state !== "DEAD") {
      const gx0 = portrait ? (LW - 34) : 204;
      for (let i = 0; i < level.guard.maxHp; i++) {
        const tx = gx0 + i * 9;
        const ty = PLAY_BOT + 2;
        g.fillStyle = i < level.guard.hp ? "#d946ef" : "#304559";
        g.fillRect(tx + 4, ty, 2, 5);
        g.fillRect(tx + 2, ty + 1, 2, 3);
        g.fillRect(tx, ty + 2, 2, 1);
        if (i < level.guard.hp) { g.fillStyle = "#f5d0fe"; g.fillRect(tx + 5, ty + 1, 1, 2); }
      }
    } else {
      const progW = portrait ? 76 : 66;
      const px = portrait ? (LW - progW - 6) : 162;
      const py = PLAY_BOT + 4;
      g.fillStyle = C_NAVY_DARK; g.fillRect(px, py, progW, 2);
      g.fillStyle = C_STONE;     g.fillRect(px, py, Math.round(clamp(P.x / EXIT_X, 0, 1) * progW), 2);
      g.fillStyle = "#ffd875";   g.fillRect(px + progW - 2, py - 1, 2, 4);
    }
  }

  function drawHiResOverlay(ctx, w, h, viewRect, lang, portrait) {
    const isPl = lang === "pl";
    const dueling = inDuelState();
    ctx.save();

    ctx.strokeStyle = "#1c304d";
    ctx.lineWidth = 1;
    ctx.strokeRect(viewRect.x - 0.5, viewRect.y - 0.5, viewRect.w + 1, viewRect.h + 1);

    const fontPx = portrait ? Math.max(10, Math.round(w * 0.025)) : Math.max(11, Math.round(w * 0.009));
    ctx.font = `700 ${fontPx}px ui-monospace, "SF Mono", Menlo, monospace`;
    const padX = 14, padY = 5;
    const pillH = fontPx + padY * 2;
    const pillY = portrait ? Math.max(66, viewRect.y - pillH - 12) : Math.max(58, viewRect.y + 10);
    const cx = viewRect.x + viewRect.w * 0.5;
    const timerStr = `${(P.state === "WIN" ? winTime : runTimer).toFixed(1)}s`;
    const roomNum = clamp(Math.floor(P.x / 365) + 1, 1, 5);

    let statusText = "";
    if (P.state === "WIN") {
      statusText = isPl
        ? `LOCH UKOŃCZONY · ${timerStr} · R ABY ZAGRAĆ PONOWNIE`
        : `DUNGEON ESCAPED · ${timerStr} · PRESS R TO PLAY AGAIN`;
    } else if (toastT > 0 && toastText) {
      statusText = `${toastText} · ${timerStr}`;
    } else if (dueling) {
      statusText = isPl
        ? `POJEDYNEK · SPACJA/F: CIĘCIE · ↑/X: PAROWANIE · ← → KROK`
        : `SWORD DUEL · SPACE/F: SLASH · ↑/X: PARRY · ← → FOOTWORK`;
    } else if (autoDemo) {
      statusText = isPl
        ? `AUTO-DEMO (KOMNATA ${roomNum}/5) · NACIŚNIJ ← → LUB SPACJĘ, BY GRAĆ`
        : `AUTO-DEMO (ROOM ${roomNum}/5) · PRESS ← → OR SPACE TO PLAY`;
    } else if (!startedPlaying) {
      statusText = isPl
        ? `← → BIEG / HAMOWANIE 180° · SPACJA / ↑ SKOK, WSPINACZKA I SZABLA`
        : `← → RUN / SKID-TURN · SPACE / ↑ JUMP, CLIMB & SWORD DUEL`;
    } else {
      const g2 = level.gates[1];
      const gateWarn = g2.closeTimer > 0 ? (isPl ? ` · BRAMA: ${g2.closeTimer.toFixed(1)}s!` : ` · GATE: ${g2.closeTimer.toFixed(1)}s!`) : "";
      statusText = isPl ? `KOMNATA ${roomNum}/5 · ${timerStr}${gateWarn}` : `ROOM ${roomNum}/5 · ${timerStr}${gateWarn}`;
    }

    const tw = ctx.measureText(statusText).width;
    const pillW = Math.min(w - 24, tw + padX * 2);
    const pillX = clamp(cx - pillW * 0.5, 12, w - pillW - 12);

    ctx.fillStyle = P.state === "WIN" ? "rgba(186, 146, 0, 0.92)" : (dueling ? "rgba(68, 12, 26, 0.88)" : "rgba(7, 11, 18, 0.82)");
    ctx.strokeStyle = (P.state === "WIN" || toastT > 0 || dueling) ? "#fde68a" : (autoDemo || !startedPlaying ? "rgba(251, 191, 36, 0.65)" : "rgba(121, 134, 150, 0.55)");
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.state === "WIN" ? "#0a0d12" : (toastT > 0 || !startedPlaying || autoDemo || dueling ? "#fde68a" : "#e2e8f0");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(statusText, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5, pillW - 14);

    if (P.state === "WIN") {
      const bw = Math.min(440, viewRect.w * 0.84);
      const bh = 116;
      const bx = viewRect.x + (viewRect.w - bw) * 0.5;
      const by = viewRect.y + (viewRect.h - bh) * 0.42;
      ctx.fillStyle = "rgba(8, 12, 20, 0.90)";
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
      ctx.font = `600 ${Math.round(fontPx * 1.00)}px ui-monospace, "SF Mono", Menlo, monospace`;
      const statLine = isPl
        ? `Czas: ${winTime.toFixed(1)}s  ·  Strażnik: ${guardDefeated ? "POK." : "—"}  ·  Eliksir: ${elixirsGot}/1  ·  Upadki: ${deaths}`
        : `Time: ${winTime.toFixed(1)}s  ·  Guard: ${guardDefeated ? "KO" : "—"}  ·  Elixir: ${elixirsGot}/1  ·  Falls: ${deaths}`;
      ctx.fillText(statLine, bx + bw * 0.5, by + 65);

      ctx.fillStyle = "#94a3b8";
      ctx.font = `600 ${Math.round(fontPx * 0.92)}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.fillText(isPl ? "Wciśnij R lub ↻, by zagrać ponownie" : "Press R or tap ↻ to run it back", bx + bw * 0.5, by + 92);
    }

    // Context-aware tactile buttons: normal [↻][◀][▶][JUMP] -> duel [↻][◀][▶][PARRY][SLASH]!
    touchRects = [];
    const btnSz = portrait ? Math.round(Math.min(54, w * 0.135)) : Math.round(clamp(w * 0.033, 38, 46));
    const gap = Math.round(btnSz * 0.20);
    let btns;
    if (dueling) {
      const actW = Math.round(btnSz * 1.75);
      if (portrait) {
        const baseY = Math.min(h - btnSz - 134, viewRect.y + viewRect.h + 24);
        btns = [
          { id: "left",  label: "◀", x: 12, y: baseY, w: btnSz, h: btnSz, active: keys.left },
          { id: "right", label: "▶", x: 12 + btnSz + gap, y: baseY, w: btnSz, h: btnSz, active: keys.right },
          { id: "parry", label: isPl ? "BLOK" : "PARRY", x: w - 12 - actW * 2 - gap, y: baseY, w: actW, h: btnSz, active: keys.parry },
          { id: "slash", label: isPl ? "CIOS" : "SLASH", x: w - 12 - actW, y: baseY, w: actW, h: btnSz, active: keys.slash },
        ];
      } else {
        const totalW = btnSz * 3 + actW * 2 + gap * 4;
        const startX = Math.round((w - totalW) * 0.5);
        const baseY = h - btnSz - 62;
        btns = [
          { id: "restart", label: "↻", x: startX, y: baseY, w: btnSz, h: btnSz, active: false },
          { id: "left",    label: "◀", x: startX + btnSz + gap, y: baseY, w: btnSz, h: btnSz, active: keys.left },
          { id: "right",   label: "▶", x: startX + (btnSz + gap) * 2, y: baseY, w: btnSz, h: btnSz, active: keys.right },
          { id: "parry",   label: isPl ? "BLOK" : "PARRY", x: startX + (btnSz + gap) * 3, y: baseY, w: actW, h: btnSz, active: keys.parry },
          { id: "slash",   label: isPl ? "CIOS" : "SLASH", x: startX + (btnSz + gap) * 3 + actW + gap, y: baseY, w: actW, h: btnSz, active: keys.slash },
        ];
      }
    } else {
      const btnJumpW = Math.round(btnSz * 2.0);
      if (portrait) {
        const baseY = Math.min(h - btnSz - 134, viewRect.y + viewRect.h + 24);
        btns = [
          { id: "left",    label: "◀", x: 16, y: baseY, w: btnSz, h: btnSz, active: keys.left },
          { id: "right",   label: "▶", x: 16 + btnSz + gap, y: baseY, w: btnSz, h: btnSz, active: keys.right },
          { id: "restart", label: "↻", x: w - 16 - btnJumpW - gap - btnSz, y: baseY, w: btnSz, h: btnSz, active: false },
          { id: "jump",    label: isPl ? "SKOK" : "JUMP", x: w - 16 - btnJumpW, y: baseY, w: btnJumpW, h: btnSz, active: keys.jump },
        ];
      } else {
        const totalW = btnSz * 3 + btnJumpW + gap * 3;
        const startX = Math.round((w - totalW) * 0.5);
        const baseY = h - btnSz - 62;
        btns = [
          { id: "restart", label: "↻", x: startX, y: baseY, w: btnSz, h: btnSz, active: false },
          { id: "left",    label: "◀", x: startX + btnSz + gap, y: baseY, w: btnSz, h: btnSz, active: keys.left },
          { id: "right",   label: "▶", x: startX + (btnSz + gap) * 2, y: baseY, w: btnSz, h: btnSz, active: keys.right },
          { id: "jump",    label: isPl ? "SKOK" : "JUMP", x: startX + (btnSz + gap) * 3, y: baseY, w: btnJumpW, h: btnSz, active: keys.jump },
        ];
      }
    }

    for (const b of btns) {
      touchRects.push(b);
      const isSwordBtn = b.id === "slash" || b.id === "parry";
      ctx.fillStyle = b.active ? "rgba(251, 191, 36, 0.36)" : (isSwordBtn ? "rgba(68, 16, 30, 0.84)" : "rgba(10, 15, 24, 0.78)");
      ctx.strokeStyle = b.active ? "#fbbf24" : (isSwordBtn ? "#f59e0b" : "rgba(148, 163, 184, 0.45)");
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 9);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = b.active || isSwordBtn ? "#fef3c7" : "#e2e8f0";
      ctx.font = `700 ${Math.round(btnSz * (b.label.length > 1 ? 0.29 : 0.42))}px ui-monospace, "SF Mono", Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(b.label, b.x + b.w * 0.5, b.y + b.h * 0.5 + 1);
    }

    ctx.restore();
  }

  return {
    reset() { resetLevel(false); },
    enter() { resetLevel(false); },
    toggleAutoDemo() {
      autoDemo = !autoDemo;
      if (autoDemo) {
        startedPlaying = true;
        if (P.state === "WIN") resetLevel(true);
      }
    },
    isAutoDemo() { return autoDemo; },
    update(dt, paused) {
      if (paused) return;
      const steps = Math.min(4, Math.max(1, Math.ceil(dt / 0.015)));
      const subDt = Math.min(0.05, dt) / steps;
      for (let i = 0; i < steps; i++) stepSimulation(subDt);
    },
    onKeyDown(ev) {
      const k = ev.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") { autoDemo = false; startedPlaying = true; keys.left = true; return true; }
      if (k === "ArrowRight" || k === "d" || k === "D") { autoDemo = false; startedPlaying = true; keys.right = true; return true; }
      if (k === "ArrowUp" || k === "w" || k === "W") {
        autoDemo = false; startedPlaying = true;
        if (inDuelState()) {
          if (!keys.parry) parryBufT = 0.16;
          keys.parry = true;
        } else {
          if (!keys.jump) jumpBufT = 0.16;
          keys.jump = true;
        }
        return true;
      }
      if (k === " ") {
        autoDemo = false; startedPlaying = true;
        if (inDuelState()) {
          if (!keys.slash) slashBufT = 0.16;
          keys.slash = true;
        } else {
          if (!keys.jump) jumpBufT = 0.16;
          keys.jump = true;
        }
        return true;
      }
      if (k === "f" || k === "F" || k === "j" || k === "J" || k === "z" || k === "Z") {
        autoDemo = false; startedPlaying = true;
        if (!keys.slash) slashBufT = 0.16;
        keys.slash = true;
        return true;
      }
      if (k === "k" || k === "K" || k === "x" || k === "X") {
        autoDemo = false; startedPlaying = true;
        if (!keys.parry) parryBufT = 0.16;
        keys.parry = true;
        return true;
      }
      if (k === "r" || k === "R") { resetLevel(false); return true; }
      return false;
    },
    onKeyUp(ev) {
      const k = ev.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") keys.left = false;
      if (k === "ArrowRight" || k === "d" || k === "D") keys.right = false;
      if (k === "ArrowUp" || k === "w" || k === "W") { keys.jump = false; keys.parry = false; }
      if (k === " ") { keys.jump = false; keys.slash = false; }
      if (k === "f" || k === "F" || k === "j" || k === "J" || k === "z" || k === "Z") keys.slash = false;
      if (k === "k" || k === "K" || k === "x" || k === "X") keys.parry = false;
    },
    onPointerDown(px, py, pointerId = 1) {
      for (const b of touchRects) {
        if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
          if (b.id === "restart") { resetLevel(false); return true; }
          autoDemo = false; startedPlaying = true;
          activePointers.set(pointerId, b.id);
          if (b.id === "left") keys.left = true;
          else if (b.id === "right") keys.right = true;
          else if (b.id === "jump") { keys.jump = true; jumpBufT = 0.16; }
          else if (b.id === "slash") { keys.slash = true; slashBufT = 0.16; }
          else if (b.id === "parry") { keys.parry = true; parryBufT = 0.16; }
          return true;
        }
      }
      return false;
    },
    onPointerUp(pointerId = 1) {
      const id = activePointers.get(pointerId);
      if (!id) {
        if (activePointers.size > 0) {
          activePointers.clear();
          keys.left = false; keys.right = false; keys.jump = false; keys.slash = false; keys.parry = false;
        }
        return;
      }
      activePointers.delete(pointerId);
      if (id === "left") keys.left = false;
      else if (id === "right") keys.right = false;
      else if (id === "jump") keys.jump = false;
      else if (id === "slash") keys.slash = false;
      else if (id === "parry") keys.parry = false;
    },
    render(ctx, w, h, opts = {}) {
      const { wipeX = null, lang = "en", portrait = false } = opts;
      renderVgaBuffer(dctx, false, portrait);
      if (wipeX !== null) renderVgaBuffer(dStiffCtx, true, portrait);

      let dw, dh, dx, dy;
      if (portrait) {
        const scale = Math.min(w / LW, (h * 0.48) / LH);
        dw = Math.round(LW * scale); dh = Math.round(LH * scale);
        dx = Math.round((w - dw) * 0.5); dy = Math.max(114, Math.round((h - dh) * 0.34));
      } else {
        const safeTop = 56;
        const safeBot = h - 118;
        const availW = Math.max(LW, w - 24);
        const availH = Math.max(LH, safeBot - safeTop);
        const rawScale = Math.min(availW / LW, availH / LH);
        const scale = rawScale >= 2.0 ? Math.floor(rawScale) : rawScale;
        dw = Math.round(LW * scale); dh = Math.round(LH * scale);
        dx = Math.round((w - dw) * 0.5); dy = Math.round(safeTop + (availH - dh) * 0.5);
      }

      ctx.fillStyle = C_VOID;
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = false;

      if (wipeX === null) {
        ctx.drawImage(dCanvas, dx, dy, dw, dh);
      } else {
        const splitX = clamp(Math.round(wipeX), 0, w);
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, splitX, h); ctx.clip();
        ctx.drawImage(dStiffCanvas, dx, dy, dw, dh); ctx.restore();
        ctx.save(); ctx.beginPath(); ctx.rect(splitX, 0, w - splitX, h); ctx.clip();
        ctx.drawImage(dCanvas, dx, dy, dw, dh); ctx.restore();
      }
      drawHiResOverlay(ctx, w, h, { x: dx, y: dy, w: dw, h: dh }, lang, portrait);
    },
    getDebugState() {
      return {
        x: Math.round(P.x), y: Math.round(P.y), state: P.state, dir: P.dir, hp: P.hp,
        guardState: level.guard.state, guardHp: level.guard.hp,
        elixirsGot, guardDefeated, deaths,
      };
    },
  };
}
