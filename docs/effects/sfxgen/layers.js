// LAYERS audio engine for FX Lab #37 (sfxgen v11 — Living Foley Sandbox & Sound Dissector).
// Supports:
//  - 512-combo crossbreeding (mix any Attack x Body x Tail across all 8 sound categories)
//  - Magnetic Timeline micro-timing offsets (0..340 ms per slot, Exploded View vs Glued Hit)
//  - Live 2D Spatial Stage DSP (StereoPannerNode L/R + distance air-absorption lowpass + room depth)
//  - Expressive gesture dynamics (hold-to-charge tension hum + energy punch + combo pitch ramp)
//  - Real studio-headroom processing rack (3-band EQ, 4x soft saturation, glue comp, ConvolverNode IR, limiter)
// Zero audio export or file download functionality.

import { createProcessingRack, centsToRate, dbToGain, synthImpulseResponse } from "../../src/audio-utils.js?v=14";
import { SFX_CATEGORIES, DEFAULT_SLOT_OFFSETS_MS } from "./params.js?v=14";

const ELEVEN_BASE = new URL("../../audio-pack-eleven/", import.meta.url);
const PUBLIC_BASE = new URL("../../audio-pack/", import.meta.url);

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

  // Smooth live hold-to-charge tension hum (zero-click envelope)
  let chargeNodes = null;

  async function ensureManifest() {
    if (manifestLoaded) return true;
    if (manifestPromise) return manifestPromise;
    manifestPromise = (async () => {
      try {
        const [elRes, pubRes] = await Promise.all([
          fetch(new URL("manifest.json?v=14", ELEVEN_BASE)).catch(() => null),
          fetch(new URL("manifest.json?v=14", PUBLIC_BASE)).catch(() => null),
        ]);
        if (elRes && elRes.ok) {
          const arr = await elRes.json();
          for (const item of arr) {
            layerManifest.set(`${item.category}_${item.slot}`, {
              ...item,
              url: new URL(`${item.path}?v=14`, ELEVEN_BASE).href,
            });
          }
        }
        if (pubRes && pubRes.ok) {
          const arr = await pubRes.json();
          for (const item of arr) {
            if (item.slot === "ir") {
              irManifest.set(item.id, {
                ...item,
                url: new URL(`${item.path}?v=14`, PUBLIC_BASE).href,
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

  async function preloadAllCategories() {
    await ensureManifest();
    for (const c of SFX_CATEGORIES) {
      await preloadCategory(c.id);
    }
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

  function getSlotInfo(categoryId, slot, sourceCatId = null) {
    const userKey = `${categoryId}_${slot}`;
    if (userSlots.has(userKey)) {
      const u = userSlots.get(userKey);
      return { custom: true, name: u.name, duration: u.buffer.duration };
    }
    const srcCat = sourceCatId || categoryId;
    const entry = layerManifest.get(`${srcCat}_${slot}`);
    return entry
      ? { custom: false, name: slot, sourceCat: srcCat, duration: entry.durationSec, peakDbfs: entry.peakDbfs }
      : { custom: false, name: slot, sourceCat: srcCat, duration: 0 };
  }

  function getSlotPeaks(categoryId, slot, numBars = 36, sourceCatId = null) {
    const userKey = `${categoryId}_${slot}`;
    let buf = userSlots.get(userKey)?.buffer || null;
    if (!buf) {
      const srcCat = sourceCatId || categoryId;
      const entry = layerManifest.get(`${srcCat}_${slot}`);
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

  // Smooth analog tension hum while user holds down on the hero prop to charge
  function startChargeHum(pan = 0) {
    stopChargeHum();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(68, now);

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(136, now);

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(220, now);
    lp.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.08);

    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, pan)), now);

    osc.connect(lp);
    osc2.connect(lp);
    lp.connect(gain);
    if (panner) { gain.connect(panner); panner.connect(rack.input); }
    else gain.connect(rack.input);

    osc.start(now);
    osc2.start(now);
    chargeNodes = { osc, osc2, lp, gain, panner };
  }

  function updateChargeHum(charge01, pan = 0) {
    if (!chargeNodes) return;
    const now = ctx.currentTime;
    const c = Math.max(0, Math.min(1, charge01));
    chargeNodes.osc.frequency.setTargetAtTime(68 + c * 170, now, 0.04);
    chargeNodes.osc2.frequency.setTargetAtTime(136 + c * 420, now, 0.04);
    chargeNodes.lp.frequency.setTargetAtTime(220 + c * 1900, now, 0.04);
    chargeNodes.gain.gain.setTargetAtTime(0.05 + c * 0.08, now, 0.04);
    if (chargeNodes.panner) {
      chargeNodes.panner.pan.setTargetAtTime(Math.max(-0.85, Math.min(0.85, pan)), now, 0.03);
    }
  }

  function stopChargeHum() {
    if (!chargeNodes) return;
    const n = chargeNodes;
    chargeNodes = null;
    const now = ctx.currentTime;
    try {
      n.gain.gain.cancelScheduledValues(now);
      n.gain.gain.setTargetAtTime(0.0001, now, 0.015);
      n.osc.stop(now + 0.07);
      n.osc2.stop(now + 0.07);
    } catch {}
  }

  async function playSingleSlot(categoryId, slot, fxParams, gesture = {}) {
    return playCategory(categoryId, {
      ...fxParams,
      slotMuted: { transient: false, body: false, tail: false },
      slotSolo: slot,
    }, gesture);
  }

  async function playCategory(categoryId, fxParams, gesture = {}) {
    await ensureManifest();
    const targetIr = fxParams.ir || currentIrId || "synth_small_room";
    if (targetIr !== currentIrId || !irBuffers.has(targetIr)) {
      await loadIr(targetIr);
    } else {
      rack.setImpulseBuffer(irBuffers.get(targetIr));
    }

    const energy = Math.max(0, Math.min(1, gesture.energy ?? 0.35));
    const panVal = Math.max(-0.85, Math.min(0.85, gesture.pan ?? fxParams.pan ?? 0));
    const dist = Math.max(0, Math.min(1, gesture.distance ?? fxParams.distance ?? 0.18));
    const pitchBonusCents = gesture.pitchBonusCents || 0;

    // Spatial depth dynamically enhances room reverb while keeping studio headroom safe
    const effectiveReverb = Math.min(0.88, (fxParams.reverb ?? 0.3) + dist * 0.38);
    rack.applySettings({ ...fxParams, reverb: effectiveReverb });

    const now = ctx.currentTime + 0.008;
    const pitchMax = Math.max(0, fxParams.pitchWander ?? 50);
    const volMax = Math.max(0, fxParams.volWander ?? 1.5);
    const muted = fxParams.slotMuted || {};
    const solo = fxParams.slotSolo || null;
    const slotSource = fxParams.slotSource || {};
    const slotOffsetMs = fxParams.slotOffsetMs || DEFAULT_SLOT_OFFSETS_MS;

    // Shared per-trigger spatial chain: air-absorption lowpass + StereoPanner
    const airLp = ctx.createBiquadFilter();
    airLp.type = "lowpass";
    // Close = crisp 15.5 kHz, Far = warm 2.8 kHz air absorption; high energy opens air slightly
    airLp.frequency.setValueAtTime(15500 * Math.pow(0.18, dist) * (0.9 + energy * 0.2), now);
    airLp.Q.value = 0.7;

    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.setValueAtTime(panVal, now);
      airLp.connect(panner);
      panner.connect(rack.input);
    } else {
      airLp.connect(rack.input);
    }

    const played = [];
    let maxEnd = 0.28;

    // Energy scales punch (+2.2 dB at full charge) and pitch slightly (heavier on blast, brighter on swipe)
    const energyGain = 0.84 + energy * 0.32;
    const distGain = 1.0 - dist * 0.24;

    for (const slot of ["transient", "body", "tail"]) {
      const isMuted = solo ? (solo !== slot) : !!muted[slot];
      if (isMuted) continue;

      const userKey = `${categoryId}_${slot}`;
      const srcCat = slotSource[slot] || categoryId;
      let buf = userSlots.get(userKey)?.buffer || null;
      if (!buf) {
        const entry = layerManifest.get(`${srcCat}_${slot}`);
        if (entry) {
          buf = bufferCache.get(entry.url) || null;
          if (!buf) {
            try { buf = await fetchDecode(entry.url); } catch {}
          }
        }
      }
      if (!buf) continue;

      const wanderCents = (Math.random() * 2 - 1) * pitchMax;
      const totalCents = wanderCents + pitchBonusCents + (energy > 0.65 && slot === "body" ? -(energy - 0.65) * 260 : 0);
      const db = (Math.random() * 2 - 1) * volMax;
      const rate = Math.max(0.45, Math.min(2.2, centsToRate(totalCents)));
      const gainVal = (SLOT_BASE_GAINS[slot] || 0.45) * dbToGain(db) * energyGain * distGain;

      const offsetSec = solo ? 0 : Math.max(0, Math.min(0.42, (slotOffsetMs[slot] ?? DEFAULT_SLOT_OFFSETS_MS[slot] ?? 0) / 1000));
      const t0 = now + offsetSec;
      const dur = buf.duration / rate;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;

      const g = ctx.createGain();
      const atk = slot === "transient" ? 0.003 : 0.010;
      const rel = Math.min(0.06, dur * 0.18);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(gainVal, t0 + atk);
      g.gain.setValueAtTime(gainVal, t0 + Math.max(atk + 0.004, dur - rel));
      g.gain.linearRampToValueAtTime(0.0001, t0 + dur);

      src.connect(g);
      g.connect(airLp);
      src.start(t0);
      src.stop(t0 + dur + 0.015);

      maxEnd = Math.max(maxEnd, offsetSec + dur);
      played.push({
        slot,
        sourceCat: srcCat,
        startOffset: offsetSec,
        duration: dur,
        cents: Math.round(totalCents),
        db: Number(db.toFixed(1)),
      });
    }

    return { played, totalDuration: maxEnd, pan: panVal, distance: dist, energy };
  }

  return {
    rack,
    ensureManifest,
    preloadAllIrs,
    preloadCategory,
    preloadAllCategories,
    loadIr,
    playCategory,
    playSingleSlot,
    getSlotPeaks,
    setUserFile,
    clearUserSlot,
    getSlotInfo,
    startChargeHum,
    updateChargeHum,
    stopChargeHum,
  };
}
