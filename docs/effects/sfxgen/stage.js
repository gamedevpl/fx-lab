// Interactive Physical Foley Stage for FX Lab #37 (sfxgen).
// Renders 8 handcrafted, physics-reactive hero props (both lush lit Foley and chunky 8-bit Retro),
// 3 atmospheric acoustic room backdrops (Studio / Concert Hall / Stone Cave), particles, shockwaves,
// and a clean subtle live waveform ribbon beneath the prop.

import { clamp } from "../../src/gl-utils.js";

function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// 1. Acoustic Room Environment Backdrop (visually transforms when switching Small Room / Hall / Cave!)
export function drawRoomBackdrop(ctx, x0, w, h, irId, accentHex, pulse, isRetro, time, focusCx = x0 + w * 0.5) {
  const cx = focusCx;
  const cy = h * 0.41;
  const [r, g, b] = hexToRgb(accentHex);

  // Base ambient room palette
  const bg = ctx.createLinearGradient(x0, 0, x0, h);
  if (isRetro) {
    bg.addColorStop(0, "#0b0d18");
    bg.addColorStop(1, "#11101d");
  } else if (irId === "synth_cave") {
    bg.addColorStop(0, "#090b16");
    bg.addColorStop(0.55, "#111427");
    bg.addColorStop(1, "#080912");
  } else if (irId === "synth_hall") {
    bg.addColorStop(0, "#10142a");
    bg.addColorStop(0.55, "#191c38");
    bg.addColorStop(1, "#0c0e1f");
  } else {
    // Warm cozy foley studio
    bg.addColorStop(0, "#131320");
    bg.addColorStop(0.55, "#1c192b");
    bg.addColorStop(1, "#0e0d18");
  }
  ctx.fillStyle = bg;
  ctx.fillRect(x0, 0, w, h);

  // Subtle architectural room silhouette!
  ctx.save();
  if (isRetro) {
    // Classic 8-bit CRT scanline grid + pixel horizon
    ctx.strokeStyle = "rgba(251, 191, 36, 0.06)";
    ctx.lineWidth = 1;
    const step = 28;
    for (let gx = Math.floor(x0 / step) * step; gx < x0 + w; gx += step) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
    }
    for (let gy = 0; gy < h; gy += step) {
      ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x0 + w, gy); ctx.stroke();
    }
  } else if (irId === "synth_cave") {
    // Deep cavern stalactites & stalagmites framing the stage + echoing acoustic ripples
    ctx.fillStyle = "rgba(5, 7, 15, 0.72)";
    ctx.beginPath();
    ctx.moveTo(x0, 0);
    const spikes = 12;
    for (let i = 0; i <= spikes; i++) {
      const px = x0 + (i / spikes) * w;
      const distEdge = Math.abs((i / spikes) - 0.5) * 2;
      const len = (24 + distEdge * 72) + Math.sin(i * 2.7) * 18;
      ctx.lineTo(px, len);
    }
    ctx.lineTo(x0 + w, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle echoing stone arches radiating outward on pulse
    for (let k = 1; k <= 3; k++) {
      const rr = Math.min(w, h) * (0.24 + k * 0.14) + pulse * 14 * k;
      ctx.strokeStyle = `rgba(${r},${g},${b},${(0.05 + pulse * 0.14 / k).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
    }
  } else if (irId === "synth_hall") {
    // Grand cathedral / concert hall columns & glowing upper arches
    const cols = 5;
    for (let i = 0; i < cols; i++) {
      const ax = x0 + ((i + 0.5) / cols) * w;
      const archW = (w / cols) * 0.84;
      ctx.strokeStyle = `rgba(255, 232, 195, ${(0.055 + pulse * 0.06).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax - archW * 0.5, h);
      ctx.lineTo(ax - archW * 0.5, h * 0.28);
      ctx.arc(ax, h * 0.28, archW * 0.5, Math.PI, 0);
      ctx.lineTo(ax + archW * 0.5, h);
      ctx.stroke();
    }
  } else {
    // Warm Foley Studio: acoustic wooden slats & soft overhead studio spotlight cone
    ctx.strokeStyle = "rgba(255, 224, 180, 0.045)";
    ctx.lineWidth = 2;
    const slatW = 24;
    const panelW = Math.min(w * 0.78, 560);
    const px0 = cx - panelW * 0.5;
    for (let sx = px0; sx <= px0 + panelW; sx += slatW) {
      ctx.beginPath();
      ctx.moveTo(sx, h * 0.16);
      ctx.lineTo(sx, h * 0.66);
      ctx.stroke();
    }
    // Overhead softbox spotlight beam
    const cone = ctx.createRadialGradient(cx, h * 0.10, 12, cx, cy, Math.max(w, h) * 0.55);
    cone.addColorStop(0, "rgba(255, 236, 200, 0.08)");
    cone.addColorStop(1, "rgba(255, 236, 200, 0)");
    ctx.fillStyle = cone;
    ctx.fillRect(x0, 0, w, h);
  }
  ctx.restore();

  // Dynamic energy spotlight centered on the physical prop
  const glowR = Math.min(w, h) * (0.44 + pulse * 0.12);
  const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, glowR);
  glow.addColorStop(0, `rgba(${r},${g},${b},${(0.18 + pulse * 0.34).toFixed(3)})`);
  glow.addColorStop(0.5, `rgba(${r},${g},${b},${(0.04 + pulse * 0.09).toFixed(3)})`);
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(x0, 0, w, h);

  // Ground stage plinth / floor ellipse
  const floorY = cy + Math.min(w, h) * 0.21;
  ctx.save();
  ctx.fillStyle = isRetro ? "rgba(251, 191, 36, 0.10)" : `rgba(${r},${g},${b},0.10)`;
  ctx.strokeStyle = isRetro ? "rgba(251, 191, 36, 0.26)" : `rgba(${r},${g},${b},0.28)`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(cx, floorY, Math.min(w * 0.26, 130), 22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// 2. Handcrafted Interactive Physical Hero Prop (8 distinct toys, both Lush Foley & 8-Bit Pixel!)
export function drawHeroProp(ctx, catId, cx, cy, scale, pulse, time, isRetro, accentHex) {
  ctx.save();
  // Subtle micro screen-shake on big hits
  const shake = (catId === "explosion" || catId === "hit") ? pulse * pulse * 7 : pulse * 2.5;
  const sx = (Math.sin(time * 74) * shake);
  const sy = (Math.cos(time * 88) * shake);
  ctx.translate(cx + sx, cy + sy);

  // Squash-and-stretch spring bounce on trigger
  const bounce = Math.sin(pulse * Math.PI * 2.5) * pulse;
  const scaleX = scale * (1 + bounce * 0.20);
  const scaleY = scale * (1 - bounce * 0.16);
  ctx.scale(scaleX, scaleY);

  if (isRetro) {
    drawRetroPixelProp(ctx, catId, pulse, time);
  } else {
    drawFoleyHeroProp(ctx, catId, pulse, time, accentHex);
  }
  ctx.restore();
}

function pxRect(ctx, x, y, w, h, col) {
  ctx.fillStyle = col;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawRetroPixelProp(ctx, catId, pulse, time) {
  const s = 9; // chunky 8-bit pixel unit
  const flash = pulse > 0.55;
  const bob = Math.round(Math.sin(time * 4) * 3);
  ctx.translate(0, bob);

  if (catId === "explosion") {
    // Chunky 8-bit pixel bomb with blinking fuse
    pxRect(ctx, -4*s, -3*s, 8*s, 7*s, flash ? "#fde047" : "#334155");
    pxRect(ctx, -3*s, -4*s, 6*s, 9*s, flash ? "#fef08a" : "#1e293b");
    pxRect(ctx, -2*s, -2*s, 2*s, 2*s, "#94a3b8");
    pxRect(ctx, -1*s, -5*s, 2*s, 1*s, "#64748b");
    pxRect(ctx, 1*s, -6*s, 2*s, 1*s, "#d97706");
    pxRect(ctx, 3*s, -7*s, 2*s, 2*s, (Math.floor(time * 12) % 2) ? "#fef08a" : "#fb923c");
  } else if (catId === "pickup") {
    // 8-bit spinning pixel coin
    const spinW = Math.max(1, Math.round(Math.abs(Math.cos(time * 3.5)) * 4));
    pxRect(ctx, -spinW*s, -4*s, spinW*2*s, 8*s, "#f59e0b");
    pxRect(ctx, -(spinW-0.5)*s, -3*s, Math.max(s, (spinW*2-1)*s), 6*s, "#fde047");
  } else if (catId === "jump") {
    // 8-bit pixel spring + block
    const lift = -pulse * 34;
    pxRect(ctx, -3*s, 2*s, 6*s, 2*s, "#475569");
    pxRect(ctx, -1*s, lift, 2*s, 2*s - lift, "#94a3b8");
    pxRect(ctx, -3*s, -4*s + lift, 6*s, 5*s, "#34d399");
    pxRect(ctx, -2*s, -3*s + lift, 4*s, 2*s, "#a7f3d0");
  } else if (catId === "laser") {
    // 8-bit pixel blaster + blocky beam
    const rec = -pulse * 14;
    pxRect(ctx, -5*s + rec, -2*s, 7*s, 4*s, "#38bdf8");
    pxRect(ctx, -4*s + rec, 2*s, 2*s, 3*s, "#0284c7");
    pxRect(ctx, 2*s + rec, -1*s, 3*s, 2*s, "#bae6fd");
    if (pulse > 0.15) {
      pxRect(ctx, 5*s, -1*s, 14*s * pulse, 2*s, "#fef08a");
    }
  } else if (catId === "hit") {
    // 8-bit wooden crate
    const rot = Math.sin(pulse * Math.PI * 3) * 0.25 * pulse;
    ctx.rotate(rot);
    pxRect(ctx, -4*s, -4*s, 8*s, 8*s, flash ? "#fed7aa" : "#92400e");
    pxRect(ctx, -3*s, -3*s, 6*s, 6*s, "#d97706");
    pxRect(ctx, -3*s, -1*s, 6*s, 1*s, "#78350f");
  } else if (catId === "powerup") {
    // 8-bit pixel star/gem
    pxRect(ctx, -1*s, -5*s, 2*s, 10*s, "#c084fc");
    pxRect(ctx, -5*s, -1*s, 10*s, 2*s, "#c084fc");
    pxRect(ctx, -3*s, -3*s, 6*s, 6*s, "#f0abfc");
  } else if (catId === "ui_blip") {
    // 8-bit arcade push button
    const press = pulse * 10;
    pxRect(ctx, -4*s, 1*s, 8*s, 3*s, "#334155");
    pxRect(ctx, -3*s, -3*s + press, 6*s, 4*s, "#2dd4bf");
    pxRect(ctx, -2*s, -2*s + press, 4*s, 1*s, "#ccfbf1");
  } else {
    // Whoosh: 8-bit pixel sword slash
    ctx.rotate(-0.6 + pulse * 1.8);
    pxRect(ctx, -1*s, -6*s, 2*s, 8*s, "#e2e8f0");
    pxRect(ctx, -3*s, 2*s, 6*s, 1*s, "#fbbf24");
    pxRect(ctx, -1*s, 3*s, 2*s, 3*s, "#92400e");
  }
}

function drawFoleyHeroProp(ctx, catId, pulse, time, accentHex) {
  const bob = Math.sin(time * 2.4) * 5;
  ctx.translate(0, bob);

  if (catId === "explosion") {
    // Lush studio red dynamite barrel / glowing plasma bomb!
    const r = 46;
    // Outer blast flash halo
    if (pulse > 0.05) {
      const bg = ctx.createRadialGradient(0, 0, 10, 0, 0, r * (1.6 + pulse * 1.4));
      bg.addColorStop(0, `rgba(255, 240, 160, ${(pulse * 0.85).toFixed(2)})`);
      bg.addColorStop(0.45, `rgba(251, 113, 133, ${(pulse * 0.55).toFixed(2)})`);
      bg.addColorStop(1, "rgba(251, 113, 133, 0)");
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.arc(0, 0, r * (1.6 + pulse * 1.4), 0, Math.PI * 2); ctx.fill();
    }
    // Cast-iron glossy bomb sphere
    const g = ctx.createRadialGradient(-16, -18, 6, 0, 0, r);
    g.addColorStop(0, pulse > 0.45 ? "#fff7d6" : "#64748b");
    g.addColorStop(0.35, pulse > 0.45 ? "#fb7185" : "#334155");
    g.addColorStop(1, "#0f172a");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 4, r, 0, Math.PI * 2); ctx.fill();
    // Warning crimson stripe band
    ctx.strokeStyle = "#fb7185";
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(0, 4, r - 3, -0.35, 0.35); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 4, r - 3, Math.PI - 0.35, Math.PI + 0.35); ctx.stroke();
    // Cap + curved braided fuse + sparkling flame
    ctx.fillStyle = "#475569";
    ctx.beginPath(); ctx.roundRect(-14, -r - 4, 28, 12, 4); ctx.fill();
    ctx.strokeStyle = "#d6b384";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -r - 4);
    ctx.quadraticCurveTo(18, -r - 28, 34, -r - 18);
    ctx.stroke();
    // Live flickering fuse spark
    const spR = 7 + Math.sin(time * 28) * 3 + pulse * 12;
    const sg = ctx.createRadialGradient(34, -r - 18, 1, 34, -r - 18, spR);
    sg.addColorStop(0, "#ffffff");
    sg.addColorStop(0.4, "#fde047");
    sg.addColorStop(1, "rgba(249,115,22,0)");
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(34, -r - 18, spR, 0, Math.PI * 2); ctx.fill();
  } else if (catId === "pickup") {
    // Faceted glowing golden gem / coin rotating smoothly
    const w = Math.max(14, Math.abs(Math.cos(time * 2.2)) * 42);
    const g = ctx.createLinearGradient(-w, -46, w, 46);
    g.addColorStop(0, "#fef08a");
    g.addColorStop(0.5, "#f59e0b");
    g.addColorStop(1, "#b45309");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -52);
    ctx.lineTo(w, 0);
    ctx.lineTo(0, 52);
    ctx.lineTo(-w, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 2;
    ctx.stroke();
    // Inner luminous facet
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.beginPath();
    ctx.moveTo(0, -34); ctx.lineTo(w * 0.5, 0); ctx.lineTo(0, 12); ctx.lineTo(-w * 0.4, 0); ctx.closePath();
    ctx.fill();
  } else if (catId === "jump") {
    // Sleek coiled chrome spring launching a glowing emerald cube
    const lift = -Math.sin(pulse * Math.PI) * 52;
    // Coils
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i <= 5; i++) {
      const yy = 46 + (lift - 36) * (i / 5);
      const xx = (i % 2 ? 1 : -1) * 20;
      if (i === 0) ctx.moveTo(0, 48);
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
    // Base pad
    ctx.fillStyle = "#334155";
    ctx.beginPath(); ctx.roundRect(-34, 42, 68, 12, 6); ctx.fill();
    // Glossy emerald bouncy cube
    const cg = ctx.createLinearGradient(-28, -32 + lift, 28, 28 + lift);
    cg.addColorStop(0, "#6ee7b7");
    cg.addColorStop(1, "#059669");
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.roundRect(-30, -34 + lift, 60, 54, 14); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath(); ctx.roundRect(-22, -26 + lift, 24, 12, 6); ctx.fill();
  } else if (catId === "laser") {
    // Sleek sci-fi plasma cannon with recoil & glowing beam!
    const rec = -pulse * 24;
    if (pulse > 0.08) {
      ctx.save();
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 24;
      ctx.strokeStyle = "#e0f2fe";
      ctx.lineWidth = 6 + pulse * 12;
      ctx.beginPath();
      ctx.moveTo(46 + rec, -4);
      ctx.lineTo(280, -4);
      ctx.stroke();
      ctx.restore();
    }
    const g = ctx.createLinearGradient(-46, -24, 46, 24);
    g.addColorStop(0, "#1e293b");
    g.addColorStop(0.5, "#334155");
    g.addColorStop(1, "#0ea5e9");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.roundRect(-48 + rec, -22, 92, 36, 12); ctx.fill();
    // Glowing plasma core vents
    ctx.fillStyle = pulse > 0.2 ? "#ffffff" : "#38bdf8";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.roundRect(-24 + i * 18 + rec, -10, 10, 12, 3); ctx.fill();
    }
    ctx.fillStyle = "#0f172a";
    ctx.beginPath(); ctx.roundRect(-32 + rec, 12, 22, 26, 6); ctx.fill();
  } else if (catId === "hit") {
    // Heavy oak & iron crate swinging on a steel chain!
    const swing = Math.sin(pulse * Math.PI * 3.5) * 0.32 * pulse;
    ctx.save();
    ctx.translate(0, -78);
    ctx.rotate(swing);
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 42); ctx.stroke();
    ctx.translate(0, 82);
    // Warm timber crate
    const cg = ctx.createLinearGradient(-40, -40, 40, 40);
    cg.addColorStop(0, "#d97706");
    cg.addColorStop(1, "#78350f");
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.roundRect(-40, -40, 80, 80, 8); ctx.fill();
    ctx.strokeStyle = "#451a03";
    ctx.lineWidth = 5;
    ctx.stroke();
    // Diagonal brace & iron rivets
    ctx.beginPath(); ctx.moveTo(-34, -34); ctx.lineTo(34, 34); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(34, -34); ctx.lineTo(-34, 34); ctx.stroke();
    if (pulse > 0.25) {
      ctx.fillStyle = `rgba(255, 240, 180, ${(pulse * 0.65).toFixed(2)})`;
      ctx.beginPath(); ctx.arc(0, 0, 26 * pulse, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  } else if (catId === "powerup") {
    // Levitating Energy Crystal Core with orbiting harmonic rings!
    for (let k = 0; k < 2; k++) {
      ctx.save();
      ctx.rotate(time * (k ? -1.4 : 1.1) + k * 1.1);
      ctx.strokeStyle = k ? "rgba(56,189,248,0.65)" : "rgba(192,132,252,0.75)";
      ctx.lineWidth = 3 + pulse * 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 56 + pulse * 14, 18 + pulse * 6, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const g = ctx.createRadialGradient(-8, -10, 4, 0, 0, 38);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.4, "#e879f9");
    g.addColorStop(1, "#6d28d9");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -46); ctx.lineTo(28, 0); ctx.lineTo(0, 46); ctx.lineTo(-28, 0); ctx.closePath();
    ctx.fill();
  } else if (catId === "ui_blip") {
    // Tactile Teenage-Engineering style mechanical keycap switch!
    const press = pulse * 14;
    // Beveled housing
    ctx.fillStyle = "#1e293b";
    ctx.beginPath(); ctx.roundRect(-48, 2, 96, 38, 12); ctx.fill();
    ctx.strokeStyle = "#475569"; ctx.lineWidth = 2; ctx.stroke();
    // Moving keycap
    const kg = ctx.createLinearGradient(-38, -36 + press, 38, 16 + press);
    kg.addColorStop(0, "#f8fafc");
    kg.addColorStop(1, "#cbd5e1");
    ctx.fillStyle = kg;
    ctx.beginPath(); ctx.roundRect(-38, -36 + press, 76, 48, 12); ctx.fill();
    // Glowing mint LED indicator bar
    ctx.fillStyle = pulse > 0.15 ? "#5eead4" : "#14b8a6";
    ctx.shadowColor = "#2dd4bf";
    ctx.shadowBlur = 10 + pulse * 14;
    ctx.beginPath(); ctx.roundRect(-16, -18 + press, 32, 7, 3.5); ctx.fill();
    ctx.shadowBlur = 0;
  } else {
    // Sleek steel katana blade sweeping in a luminous arc!
    ctx.save();
    const ang = -0.85 + Math.sin(pulse * Math.PI) * 2.1;
    if (pulse > 0.08) {
      ctx.strokeStyle = `rgba(96, 165, 250, ${(pulse * 0.72).toFixed(2)})`;
      ctx.lineWidth = 18 * pulse;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, 12, 66, -2.3, ang - 1.2);
      ctx.stroke();
    }
    ctx.rotate(ang);
    // Blade
    const bg = ctx.createLinearGradient(-6, -72, 6, 18);
    bg.addColorStop(0, "#f8fafc");
    bg.addColorStop(1, "#94a3b8");
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(0, -76); ctx.lineTo(7, -58); ctx.lineTo(5, 16); ctx.lineTo(-5, 16); ctx.lineTo(-4, -56); ctx.closePath();
    ctx.fill();
    // Guard & hilt
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath(); ctx.roundRect(-16, 14, 32, 7, 3); ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.beginPath(); ctx.roundRect(-5, 21, 10, 28, 3); ctx.fill();
    ctx.restore();
  }
}

// 3. Clean Minimalist Oscilloscope Ribbon (subtle visual confirmation, never steals the show from the prop!)
export function drawSubtleWaveRibbon(ctx, cx, y, width, height, waveData, holdWave, holdAlpha, accentHex, isRetro) {
  let livePeak = 0;
  for (let i = 0; i < waveData.length; i += 4) {
    const a = Math.abs((waveData[i] - 128) / 128);
    if (a > livePeak) livePeak = a;
  }
  const useHold = livePeak < 0.03 && holdAlpha > 0.04;
  const x0 = cx - width * 0.5;
  ctx.save();
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = isRetro ? 2.2 : 2.6;
  ctx.globalAlpha = 0.85;
  ctx.shadowColor = accentHex;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  const step = isRetro ? 8 : 3;
  for (let i = 0; i < waveData.length; i += step) {
    const frac = i / (waveData.length - 1);
    const raw = useHold ? holdWave[i] * holdAlpha : (waveData[i] - 128) / 128;
    const px = x0 + frac * width;
    const py = y - raw * height;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}
