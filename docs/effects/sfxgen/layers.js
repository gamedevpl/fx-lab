// LAYERS audio engine for FX Lab #37 (sfxgen).
// Plays 3 overlapping acoustic layers (transient, body, tail) with per-play pitch/volume wander,
// solo/mute per slot, optional local drag-and-drop replacement, and a real Web Audio processing rack
// (3-band EQ, soft-clip saturation, compression, ConvolverNode room reverb, brickwall safety limiter).
// Zero audio export or file download functionality.

import { createProcessingRack, centsToRate, dbToGain, synthImpulseResponse } from "../../src/audio-utils.js?v=10";

const ELEVEN_BASE = new URL("../../audio-pack-eleven/", import.meta.url);
const PUBLIC_BASE = new URL("../../audio-pack/", import.meta.url);

const SLOT_OFFSETS = {
  transient: 0.0,
  body: 0.014,
  tail: 0.048,
};

const SLOT_BASE_GAINS = {
  transient: 0.48,
  body: 0.50,
  tail: 0.38,
};

export function createLayersEngine(ctx, destination) {
  const rack = createProcessingRack(ctx, destination);

  const layerManifest = new Map(); // `${cat}_${slot}` -> manifest entry
  const irManifest = new Map();    // irId -> manifest entry
  const bufferCache = new Map();   // url -> AudioBuffer
  const userSlots = new Map();     // `${cat}_${slot}` -> { name, buffer } (local drop only)
  const irBuffers = new Map();     // irId -> AudioBuffer

  let manifestLoaded = false;
  let manifestPromise = null;
  let currentIrId = "synth_small_room";

  async function ensureManifest() {
    if (manifestLoaded) return true;
    if (manifestPromise) return manifestPromise;
    manifestPromise = (async () => {
      try {
        const [elRes, pubRes] = await Promise.all([
          fetch(new URL("manifest.json?v=9", ELEVEN_BASE)).catch(() => null),
          fetch(new URL("manifest.json?v=9", PUBLIC_BASE)).catch(() => null),
        ]);
        if (elRes && elRes.ok) {
          const arr = await elRes.json();
          for (const item of arr) {
            layerManifest.set(`${item.category}_${item.slot}`, {
              ...item,
              url: new URL(`${item.path}?v=9`, ELEVEN_BASE).href,
            });
          }
        }
        if (pubRes && pubRes.ok) {
          const arr = await pubRes.json();
          for (const item of arr) {
            if (item.slot === "ir") {
              irManifest.set(item.id, {
                ...item,
                url: new URL(`${item.path}?v=9`, PUBLIC_BASE).href,
              });
            }
          }
        }
        manifestLoaded = true;
      } catch {
        manifestLoaded = true;
      }
      return true;
    })();
    return manifestPromise;
  }

  async function fetchDecode(url) {
    if (bufferCache.has(url)) return bufferCache.get(url);
    const res = await fetch(url);
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    const buf = await ctx.decodeAudioData(ab.slice(0));
    bufferCache.set(url, buf);
    return buf;
  }

  async function loadIr(irId) {
    currentIrId = irId || "synth_small_room";
    if (irBuffers.has(currentIrId)) {
      rack.setImpulseBuffer(irBuffers.get(currentIrId));
      return;
    }
    await ensureManifest();
    const entry = irManifest.get(currentIrId);
    if (entry) {
      try {
        const buf = await fetchDecode(entry.url);
        if (buf) {
          irBuffers.set(currentIrId, buf);
          rack.setImpulseBuffer(buf);
          return;
        }
      } catch {}
    }
    const kind = currentIrId.includes("cave") ? "cave" : (currentIrId.includes("hall") ? "hall" : "small");
    const fallback = synthImpulseResponse(ctx, kind);
    irBuffers.set(currentIrId, fallback);
    rack.setImpulseBuffer(fallback);
  }

  async function preloadAllIrs() {
    await ensureManifest();
    await Promise.all([...irManifest.keys()].map(async (id) => {
      if (irBuffers.has(id)) return;
      const entry = irManifest.get(id);
      if (!entry) return;
      try {
        const buf = await fetchDecode(entry.url);
        if (buf) irBuffers.set(id, buf);
      } catch {}
    }));
  }

  async function preloadCategory(categoryId) {
    await ensureManifest();
    const slots = ["transient", "body", "tail"];
    await Promise.all(slots.map(async (slot) => {
      const entry = layerManifest.get(`${categoryId}_${slot}`);
      if (entry && !bufferCache.has(entry.url)) {
        try { await fetchDecode(entry.url); } catch {}
      }
    }));
  }

  async function setUserFile(categoryId, slot, file) {
    const ab = await file.arrayBuffer();
    const buf = await ctx.decodeAudioData(ab.slice(0));
    userSlots.set(`${categoryId}_${slot}`, { name: file.name, buffer: buf });
    return { name: file.name, duration: buf.duration };
  }

  function clearUserSlot(categoryId, slot) {
    userSlots.delete(`${categoryId}_${slot}`);
  }

  function getSlotInfo(categoryId, slot) {
    const key = `${categoryId}_${slot}`;
    if (userSlots.has(key)) {
      const u = userSlots.get(key);
      return { custom: true, name: u.name, duration: u.buffer.duration };
    }
    const entry = layerManifest.get(key);
    return entry
      ? { custom: false, name: slot, duration: entry.durationSec, peakDbfs: entry.peakDbfs }
      : { custom: false, name: slot, duration: 0 };
  }

  function getSlotPeaks(categoryId, slot, numBars = 28) {
    const key = `${categoryId}_${slot}`;
    let buf = userSlots.get(key)?.buffer || null;
    if (!buf) {
      const entry = layerManifest.get(key);
      if (entry) buf = bufferCache.get(entry.url) || null;
    }
    if (!buf) return null;
    const d = buf.getChannelData(0);
    const out = new Float32Array(numBars);
    const step = Math.max(1, Math.floor(d.length / numBars));
    let maxV = 0.001;
    for (let i = 0; i < numBars; i++) {
      let pk = 0;
      const start = i * step;
      const end = Math.min(d.length, start + step);
      for (let j = start; j < end; j += 4) {
        const a = Math.abs(d[j]);
        if (a > pk) pk = a;
      }
      out[i] = pk;
      if (pk > maxV) maxV = pk;
    }
    for (let i = 0; i < numBars; i++) out[i] /= maxV;
    return out;
  }

  async function playSingleSlot(categoryId, slot, fxParams) {
    return playCategory(categoryId, {
      ...fxParams,
      slotMuted: { transient: false, body: false, tail: false },
      slotSolo: slot,
    });
  }

  async function playCategory(categoryId, fxParams) {
    await ensureManifest();
    const targetIr = fxParams.ir || currentIrId || "synth_small_room";
    if (targetIr !== currentIrId || !irBuffers.has(targetIr)) {
      await loadIr(targetIr);
    } else {
      rack.setImpulseBuffer(irBuffers.get(targetIr));
    }
    rack.applySettings(fxParams);

    const now = ctx.currentTime + 0.008;
    const pitchMax = Math.max(0, fxParams.pitchWander ?? 50);
    const volMax = Math.max(0, fxParams.volWander ?? 1.5);
    const muted = fxParams.slotMuted || {};
    const solo = fxParams.slotSolo || null;

    const played = [];
    let maxEnd = 0.25;

    for (const slot of ["transient", "body", "tail"]) {
      const isMuted = solo ? (solo !== slot) : !!muted[slot];
      if (isMuted) continue;

      const key = `${categoryId}_${slot}`;
      let buf = userSlots.get(key)?.buffer || null;
      if (!buf) {
        const entry = layerManifest.get(key);
        if (entry) {
          buf = bufferCache.get(entry.url) || null;
          if (!buf) {
            try { buf = await fetchDecode(entry.url); } catch {}
          }
        }
      }
      if (!buf) continue;

      const cents = (Math.random() * 2 - 1) * pitchMax;
      const db = (Math.random() * 2 - 1) * volMax;
      const rate = centsToRate(cents);
      const gainVal = (SLOT_BASE_GAINS[slot] || 0.8) * dbToGain(db);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;

      const g = ctx.createGain();
      const t0 = now + (SLOT_OFFSETS[slot] || 0);
      const dur = buf.duration / rate;
      // Smooth per-voice micro fade-in & fade-out eliminates any click even on dropped user files
      const atk = slot === "transient" ? 0.003 : 0.010;
      const rel = Math.min(0.06, dur * 0.18);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(gainVal, t0 + atk);
      g.gain.setValueAtTime(gainVal, t0 + Math.max(atk + 0.004, dur - rel));
      g.gain.linearRampToValueAtTime(0.0001, t0 + dur);

      src.connect(g);
      g.connect(rack.input);
      src.start(t0);
      src.stop(t0 + dur + 0.01);

      maxEnd = Math.max(maxEnd, (SLOT_OFFSETS[slot] || 0) + dur);
      played.push({ slot, startOffset: SLOT_OFFSETS[slot] || 0, duration: dur, cents: Math.round(cents), db: Number(db.toFixed(1)) });
    }

    return { played, totalDuration: maxEnd };
  }

  return {
    rack,
    ensureManifest,
    preloadAllIrs,
    preloadCategory,
    loadIr,
    playCategory,
    playSingleSlot,
    getSlotPeaks,
    setUserFile,
    clearUserSlot,
    getSlotInfo,
  };
}
