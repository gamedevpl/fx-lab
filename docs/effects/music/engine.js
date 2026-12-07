// FX Lab #39 (Music Lab) — Studio-Grade Web Audio 80s Analog + MIT Multi-Sample DAW Engine.
// Zero external dependencies. Zero audio export.
// Clean studio gain staging: RMS ~0.15 (-16 LUFS), Peak <= 0.80, ZERO clipping, ZERO harshness.

import { makeSoftClipCurve, synthImpulseResponse } from "../../src/audio-utils.js";
import {
  MUSIC_PRESETS,
  TRACK_META,
  INSTRUMENTS,
  DRUM_KITS,
  CHORD_MOODS,
  ARP_STYLES,
  noteToMidi,
  midiToFreq,
  parseChordSymbol,
} from "./presets.js?v=12";

const MAX_BARS = 64;
const SECTION_LETTERS = "ABCDEFGH";
function buildDefaultSections(bars, splitBar = 0) {
  if (splitBar > 0 && splitBar < bars) {
    const out = [{ name: "A", startBar: 0, bars: splitBar }];
    let cur = splitBar;
    let idx = 1;
    while (cur < bars) {
      const len = Math.min(8, bars - cur);
      out.push({ name: SECTION_LETTERS[idx] || `P${idx + 1}`, startBar: cur, bars: len });
      cur += len;
      idx++;
    }
    return out;
  }
  if (bars <= 8) return [{ name: "A", startBar: 0, bars }];
  const out = [];
  let cur = 0;
  let idx = 0;
  while (cur < bars) {
    const len = Math.min(8, bars - cur);
    out.push({ name: SECTION_LETTERS[idx] || `P${idx + 1}`, startBar: cur, bars: len });
    cur += len;
    idx++;
  }
  return out;
}

const INST_BY_ID = new Map(INSTRUMENTS.map((i) => [i.id, i]));
const DRUM_KIT_IDS = new Set(DRUM_KITS.map((k) => k.id));
function normalizeDrumKit(id) {
  if (!id || id === "drums_80s") return "linndrum";
  return DRUM_KIT_IDS.has(id) ? id : "linndrum";
}

const PACK_BASE = new URL("../../audio-pack/", import.meta.url).href;
const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export function midiToName(midi) {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function defaultClips(bars = 8) {
  return {
    drums: new Array(bars).fill(true),
    bass:  new Array(bars).fill(true),
    pads:  new Array(bars).fill(true),
    arp:   new Array(bars).fill(true),
    lead:  new Array(bars).fill(true),
  };
}

function deepClonePreset(preset) {
  const bars = preset.bars || 8;
  const arpSpec = ARP_STYLES[preset.arpStyle] || ARP_STYLES.midnight8;
  return {
    id: preset.id,
    stepId: preset.stepId,
    worldId: preset.worldId,
    irId: preset.irId,
    accent: preset.accent,
    bpm: preset.bpm,
    swing: preset.swing,
    bars,
    sectionSplitBar: preset.sectionSplitBar || 0,
    sections: buildDefaultSections(bars, preset.sectionSplitBar || 0),
    scaleRoot: preset.scaleRoot,
    scaleIntervals: [...preset.scaleIntervals],
    chords: [...preset.chords],
    arpStyle: preset.arpStyle,
    arpDiv: arpSpec.div,
    arpPattern: [...arpSpec.pattern],
    clips: defaultClips(bars),
    drums: { ...preset.drums },
    bassSteps: [...preset.bassSteps],
    leadPhrase: preset.leadPhrase.map((n) => ({ ...n })),
    customTracks: [],
    tracks: Object.fromEntries(
      Object.entries(preset.tracks).map(([k, v]) => [k, { ...v }])
    ),
    fx: { ...preset.fx },
  };
}

// Energy-normalized 80s Gated Reverb IR (warm 260..3200 Hz band, 175ms lush body + clean 40ms gate slam, ZERO clipping!)
function buildGatedReverbIR(ctx) {
  const sr = ctx.sampleRate;
  const dur = 0.235;
  const len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 19840808;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const lpA = Math.exp(-2 * Math.PI * 3000 / sr);
  const hpA = Math.exp(-2 * Math.PI * 280 / sr);
  let energy = 0;

  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp1 = 0, lp2 = 0, hp = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const pre = t < 0.015 ? t / 0.015 : 1.0;
      let gate = 1.0;
      if (t > 0.175) {
        const u = clamp((t - 0.175) / 0.055, 0, 1);
        gate = Math.pow(1 - u, 2.8);
      }
      const n = (rand() + rand() + rand()) * 0.333;
      lp1 = (1 - lpA) * n + lpA * lp1;
      lp2 = (1 - lpA) * lp1 + lpA * lp2;
      hp = hpA * (hp + lp2 - prev);
      prev = lp2;
      const v = hp * pre * gate;
      d[i] = v;
      energy += v * v;
    }
  }
  // Crucial RMS normalization so ConvolverNode(normalize=false) stays unity-gain & silky!
  const sc = 0.58 / Math.max(1e-5, Math.sqrt(energy * 0.5));
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = clamp(d[i] * sc, -0.35, 0.35);
  }
  return buf;
}

function buildNoiseBuffer(ctx, seconds = 1.4) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let seed = 0x51a7f391;
  for (let i = 0; i < len; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    d[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buf;
}

export function createMusicEngine({ onStep, onHit, onStateChange } = {}) {
  let ctx = null;
  let noiseBuf = null;
  let sampleBuffers = new Map();
  let drumBuffers = new Map(); // Sampled drum kits (LinnDrum LM-2, TR-505, CR-78, Pearl Master Studio Acoustic!)
  let irBuffers = new Map();
  let instManifestMap = null;  // instrumentId -> entries[]
  let drumManifestMap = null;  // kitId -> entries[]
  let manifestsPromise = null;
  const loadedInstIds = new Set();
  const loadingInstPromises = new Map();
  const loadedKitIds = new Set();
  const loadingKitPromises = new Map();
  let samplesLoadedCount = 0;
  let samplesTotalCount = 194; // 162 FluidR3_GM MIT anchors (34 instruments) + 32 sampled drum one-shots (4 kits)

  // Audio graph nodes
  let masterIn = null;
  let masterFilter = null;
  let satDry = null;
  let satWet = null;
  let satPre = null;
  let satShaper = null;
  let glueComp = null;
  let limiter = null;
  let masterGain = null;
  let analyser = null;
  let waveData = new Float32Array(256);
  let freqData = new Uint8Array(128);

  // FX send buses
  let reverbBus = null;
  let reverbConv = null;
  let reverbReturn = null;

  let gatedBus = null;
  let gatedConv = null;
  let gatedReturn = null;

  let chorusBus = null;
  let chorusDelayL = null;
  let chorusDelayR = null;
  let chorusReturn = null;

  let delayBus = null;
  let delayL = null;
  let delayR = null;
  let delayReturn = null;

  const strips = {};

  let state = deepClonePreset(MUSIC_PRESETS[0]);
  let parsedChords = state.chords.map((c) => parseChordSymbol(c));
  let mode = "analog";
  let playing = false;
  let schedulerTimer = null;
  let nextNoteTime = 0;
  let currentStep128 = 0;
  let displayStep128 = 0;
  let fillCountdown = 0;
  let lastIrId = "";

  const trackPeaks = { drums: 0, bass: 0, pads: 0, arp: 0, lead: 0 };
  let activeVoices = 0;
  const MAX_VOICES = 44;

  function ensureContext() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    noiseBuf = buildNoiseBuffer(ctx, 1.5);

    // Clean Studio Master Bus (lots of headroom so ZERO clipping!)
    masterIn = ctx.createGain();
    masterIn.gain.value = 0.56;

    const dcBlock = ctx.createBiquadFilter();
    dcBlock.type = "highpass";
    dcBlock.frequency.value = 30;
    dcBlock.Q.value = 0.707;

    // Gentle musical low-mid tidy & silky top roll-off
    const masterWarmthShelf = ctx.createBiquadFilter();
    masterWarmthShelf.type = "highshelf";
    masterWarmthShelf.frequency.value = 6500;
    masterWarmthShelf.gain.value = -2.2;

    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = state.fx.masterCutoffHz || 14500;
    masterFilter.Q.value = 0.65;

    // Parallel gentle tape warmth (never pushes into harsh fuzz!)
    satDry = ctx.createGain();
    satWet = ctx.createGain();
    satPre = ctx.createGain();
    satShaper = ctx.createWaveShaper();
    satShaper.curve = makeSoftClipCurve(0.45, 2048);
    satShaper.oversample = "4x";
    satPre.gain.value = 1.15;

    glueComp = ctx.createDynamicsCompressor();
    glueComp.threshold.value = -16;
    glueComp.knee.value = 16;
    glueComp.ratio.value = 2.6;
    glueComp.attack.value = 0.018;
    glueComp.release.value = 0.18;

    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.5;
    limiter.knee.value = 4;
    limiter.ratio.value = 18;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.08;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.86;

    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    waveData = new Float32Array(analyser.fftSize);
    freqData = new Uint8Array(analyser.frequencyBinCount);

    masterIn.connect(dcBlock);
    dcBlock.connect(masterWarmthShelf);
    masterWarmthShelf.connect(masterFilter);
    masterFilter.connect(satDry);
    masterFilter.connect(satPre);
    satPre.connect(satShaper);
    satShaper.connect(satWet);
    satDry.connect(glueComp);
    satWet.connect(glueComp);
    glueComp.connect(limiter);
    limiter.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    // 1. Silky Stereo Hall Reverb Bus (RMS-normalized procedural IR -> lush, zero mud!)
    reverbBus = ctx.createGain();
    reverbConv = ctx.createConvolver();
    reverbConv.normalize = false;
    reverbConv.buffer = synthImpulseResponse(ctx, "hall");
    const revHp = ctx.createBiquadFilter();
    revHp.type = "highpass";
    revHp.frequency.value = 240;
    const revLp = ctx.createBiquadFilter();
    revLp.type = "lowpass";
    revLp.frequency.value = 3400;
    reverbReturn = ctx.createGain();
    reverbBus.connect(revHp);
    revHp.connect(reverbConv);
    reverbConv.connect(revLp);
    revLp.connect(reverbReturn);
    reverbReturn.connect(masterIn);

    // 2. RMS-Normalized True 80s Gated Reverb Bus (snare + toms)
    gatedBus = ctx.createGain();
    gatedConv = ctx.createConvolver();
    gatedConv.normalize = false;
    gatedConv.buffer = buildGatedReverbIR(ctx);
    const gateLp = ctx.createBiquadFilter();
    gateLp.type = "lowpass";
    gateLp.frequency.value = 3600;
    gatedReturn = ctx.createGain();
    gatedBus.connect(gatedConv);
    gatedConv.connect(gateLp);
    gateLp.connect(gatedReturn);
    gatedReturn.connect(masterIn);

    // 3. Silky Juno-106 Stereo Chorus Bus
    chorusBus = ctx.createGain();
    chorusDelayL = ctx.createDelay(0.05);
    chorusDelayR = ctx.createDelay(0.05);
    chorusDelayL.delayTime.value = 0.011;
    chorusDelayR.delayTime.value = 0.015;
    const lfoL = ctx.createOscillator();
    const lfoR = ctx.createOscillator();
    lfoL.type = "sine";
    lfoR.type = "sine";
    lfoL.frequency.value = 0.36;
    lfoR.frequency.value = 0.43;
    const lgL = ctx.createGain();
    const lgR = ctx.createGain();
    lgL.gain.value = 0.0020;
    lgR.gain.value = 0.0022;
    lfoL.connect(lgL);
    lfoR.connect(lgR);
    lgL.connect(chorusDelayL.delayTime);
    lgR.connect(chorusDelayR.delayTime);
    lfoL.start();
    lfoR.start();

    const chPanL = ctx.createStereoPanner();
    const chPanR = ctx.createStereoPanner();
    chPanL.pan.value = -0.95;
    chPanR.pan.value = 0.95;
    // Slight phase invert on R chorus branch creates lush wide Juno-106 stereo spread (like solo_pads W=1.95!)
    const chInvR = ctx.createGain();
    chInvR.gain.value = -0.85;
    chorusReturn = ctx.createGain();
    chorusBus.connect(chorusDelayL);
    chorusBus.connect(chorusDelayR);
    chorusDelayL.connect(chPanL);
    chorusDelayR.connect(chInvR);
    chInvR.connect(chPanR);
    chPanL.connect(chorusReturn);
    chPanR.connect(chorusReturn);
    chorusReturn.connect(masterIn);

    // 4. Warm Dotted-8th Stereo Ping-Pong Tape Delay
    delayBus = ctx.createGain();
    delayL = ctx.createDelay(1.6);
    delayR = ctx.createDelay(1.6);
    const delayFbL = ctx.createGain();
    const delayFbR = ctx.createGain();
    delayFbL.gain.value = 0.32;
    delayFbR.gain.value = 0.30;
    const delayToneL = ctx.createBiquadFilter();
    const delayToneR = ctx.createBiquadFilter();
    delayToneL.type = "lowpass";
    delayToneR.type = "lowpass";
    delayToneL.frequency.value = 2200;
    delayToneR.frequency.value = 2000;
    const dPanL = ctx.createStereoPanner();
    const dPanR = ctx.createStereoPanner();
    dPanL.pan.value = -0.68;
    dPanR.pan.value = 0.68;
    delayReturn = ctx.createGain();

    delayBus.connect(delayL);
    delayL.connect(delayToneL);
    delayToneL.connect(dPanL);
    dPanL.connect(delayReturn);
    delayToneL.connect(delayFbL);
    delayFbL.connect(delayR);

    delayR.connect(delayToneR);
    delayToneR.connect(dPanR);
    dPanR.connect(delayReturn);
    delayToneR.connect(delayFbR);
    delayFbR.connect(delayL);
    delayReturn.connect(masterIn);

    // 5 Base Track Strips + helper for dynamic user-added tracks!
    const HPF_HZ = { drums: 28, bass: 32, pads: 185, arp: 220, lead: 260 };
    for (const meta of TRACK_META) {
      createStripNode(meta.id, HPF_HZ[meta.id] || 30);
    }
    for (const ct of state.customTracks || []) {
      createStripNode(ct.id, 220);
    }

    applyAllAudioParams(true);
    loadActiveSamples();
    loadIr(state.irId);
    return ctx;
  }

  function createStripNode(id, hpfHz = 220) {
    if (!ctx || strips[id]) return;
    const input = ctx.createGain();
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = hpfHz;
    hpf.Q.value = 0.707;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = id === "bass" ? 1.25 : 0.65;
    const panner = ctx.createStereoPanner();
    const sidechain = ctx.createGain();
    sidechain.gain.value = 1.0;
    const fader = ctx.createGain();
    const revSend = ctx.createGain();
    const delSend = ctx.createGain();
    const chSend = ctx.createGain();

    input.connect(hpf);
    hpf.connect(filter);
    filter.connect(panner);
    panner.connect(sidechain);
    sidechain.connect(fader);
    fader.connect(masterIn);
    fader.connect(revSend);
    revSend.connect(reverbBus);
    fader.connect(delSend);
    delSend.connect(delayBus);
    fader.connect(chSend);
    chSend.connect(chorusBus);

    strips[id] = { input, hpf, filter, panner, sidechain, fader, revSend, delSend, chSend };
    if (trackPeaks[id] === undefined) trackPeaks[id] = 0;
  }

  function ensureManifests() {
    if (manifestsPromise) return manifestsPromise;
    manifestsPromise = (async () => {
      try {
        const [instResp, drumResp] = await Promise.all([
          fetch(`${PACK_BASE}instruments/manifest.json`),
          fetch(`${PACK_BASE}drums/manifest.json`),
        ]);
        const instEntries = instResp.ok ? await instResp.json() : [];
        const drumEntries = drumResp.ok ? await drumResp.json() : [];
        instManifestMap = new Map();
        for (const e of instEntries) {
          if (!instManifestMap.has(e.instrument)) instManifestMap.set(e.instrument, []);
          instManifestMap.get(e.instrument).push(e);
        }
        drumManifestMap = new Map();
        for (const d of drumEntries) {
          const kit = d.kit || "linndrum";
          if (!drumManifestMap.has(kit)) drumManifestMap.set(kit, []);
          drumManifestMap.get(kit).push({ ...d, kit, slot: d.slot || d.id });
        }
        samplesTotalCount = instEntries.length + drumEntries.length;
      } catch {}
    })();
    return manifestsPromise;
  }

  function ensureInstrumentLoaded(instId) {
    if (!ctx || !instId || loadedInstIds.has(instId)) return Promise.resolve();
    if (loadingInstPromises.has(instId)) return loadingInstPromises.get(instId);
    const localCtx = ctx;
    const p = (async () => {
      await ensureManifests();
      const entries = instManifestMap?.get(instId) || [];
      if (!entries.length) {
        loadedInstIds.add(instId);
        return;
      }
      await Promise.all(entries.map(async (item) => {
        try {
          const r = await fetch(`${PACK_BASE}${item.path}`);
          if (!r.ok) return;
          const audioBuf = await localCtx.decodeAudioData(await r.arrayBuffer());
          const midi = noteToMidi(item.note);
          if (!sampleBuffers.has(instId)) sampleBuffers.set(instId, []);
          sampleBuffers.get(instId).push({ midi, buffer: audioBuf });
          samplesLoadedCount++;
        } catch {}
      }));
      const arr = sampleBuffers.get(instId);
      if (arr) arr.sort((a, b) => a.midi - b.midi);
      loadedInstIds.add(instId);
      loadingInstPromises.delete(instId);
      notify();
    })();
    loadingInstPromises.set(instId, p);
    return p;
  }

  function ensureDrumKitLoaded(kitIdRaw) {
    const kitId = normalizeDrumKit(kitIdRaw);
    if (!ctx || kitId === "tr808" || kitId === "tr909" || loadedKitIds.has(kitId)) return Promise.resolve();
    if (loadingKitPromises.has(kitId)) return loadingKitPromises.get(kitId);
    const localCtx = ctx;
    const p = (async () => {
      await ensureManifests();
      const entries = drumManifestMap?.get(kitId) || [];
      await Promise.all(entries.map(async (item) => {
        try {
          const r = await fetch(`${PACK_BASE}${item.path}`);
          if (!r.ok) return;
          const audioBuf = await localCtx.decodeAudioData(await r.arrayBuffer());
          drumBuffers.set(`${kitId}:${item.slot}`, audioBuf);
          if (kitId === "linndrum") drumBuffers.set(item.slot, audioBuf);
          samplesLoadedCount++;
        } catch {}
      }));
      loadedKitIds.add(kitId);
      loadingKitPromises.delete(kitId);
      notify();
    })();
    loadingKitPromises.set(kitId, p);
    return p;
  }

  // Lazy-load ONLY the currently active preset's instruments + active drum kit (super fast startup!)
  function loadActiveSamples() {
    if (!ctx) return;
    ensureDrumKitLoaded(state.tracks.drums?.instrument || "linndrum");
    for (const [id, tr] of Object.entries(state.tracks)) {
      if (id !== "drums" && tr?.instrument) ensureInstrumentLoaded(tr.instrument);
    }
  }

  function loadIr(irId) {
    if (!ctx || !irId || irId === lastIrId) return;
    lastIrId = irId;
    const kind = (irId.includes("cave") || irId.includes("canyon"))
      ? "cave"
      : (irId.includes("small") || irId.includes("open_field"))
        ? "small"
        : "hall";
    if (!irBuffers.has(kind)) {
      irBuffers.set(kind, synthImpulseResponse(ctx, kind));
    }
    if (reverbConv) reverbConv.buffer = irBuffers.get(kind);
  }

  function applyAllAudioParams(immediate = false) {
    if (!ctx) return;
    const now = ctx.currentTime;
    const tau = immediate ? 0.002 : 0.025;
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    const isRetro = mode === "retro";

    const allIds = [...TRACK_META.map((t) => t.id), ...(state.customTracks || []).map((t) => t.id)];
    for (const id of allIds) {
      const tr = state.tracks[id];
      if (!strips[id]) createStripNode(id, 220);
      const st = strips[id];
      if (!tr || !st) continue;
      const audible = !tr.mute && (!anySolo || tr.solo);
      const gain = audible ? clamp(tr.volume, 0, 1.2) : 0.0;
      st.fader.gain.setTargetAtTime(gain, now, tau);
      st.panner.pan.setTargetAtTime(clamp(tr.pan || 0, -1, 1), now, tau);
      st.filter.frequency.setTargetAtTime(
        isRetro ? Math.max(5200, tr.cutoffHz || 8000) : clamp(tr.cutoffHz || 4500, 180, 18000),
        now,
        tau
      );
      st.revSend.gain.setTargetAtTime(isRetro ? (tr.reverb || 0) * 0.08 : (tr.reverb || 0) * 0.55, now, tau);
      st.delSend.gain.setTargetAtTime(isRetro ? (tr.delay || 0) * 0.08 : (tr.delay || 0) * 0.45, now, tau);
      const chAmt = (id === "pads" || id === "lead" || id.startsWith("track_")) && !isRetro ? (id === "pads" ? 0.85 : 0.36) : 0.0;
      st.chSend.gain.setTargetAtTime(chAmt, now, tau);
    }

    const fx = state.fx;
    const warmth = isRetro ? 0.0 : clamp(fx.tapeWarmth ?? 0.30, 0, 1);
    satDry.gain.setTargetAtTime(1.0 - warmth * 0.35, now, tau);
    satWet.gain.setTargetAtTime(warmth * 0.42, now, tau);
    masterFilter.frequency.setTargetAtTime(
      isRetro ? 10500 : clamp(fx.masterCutoffHz ?? 14500, 500, 18000),
      now,
      tau
    );
    reverbReturn.gain.setTargetAtTime(isRetro ? 0.08 : clamp(fx.reverbMix ?? 0.45, 0, 1) * 0.42, now, tau);
    gatedReturn.gain.setTargetAtTime(isRetro ? 0.0 : clamp(fx.gatedReverb ?? 0.78, 0, 1) * 0.66, now, tau);
    chorusReturn.gain.setTargetAtTime(isRetro ? 0.0 : clamp(fx.chorus ?? 0.78, 0, 1) * 0.64, now, tau);
    delayReturn.gain.setTargetAtTime(isRetro ? 0.06 : clamp(fx.delayMix ?? 0.44, 0, 1) * 0.42, now, tau);

    const beatSec = 60 / clamp(state.bpm || 100, 65, 160);
    const dotted8 = clamp(beatSec * 0.75, 0.14, 1.2);
    delayL.delayTime.setTargetAtTime(dotted8, now, 0.06);
    delayR.delayTime.setTargetAtTime(dotted8 * 0.985, now, 0.06);
  }

  function pickSample(instrumentId, targetMidi) {
    const list = sampleBuffers.get(instrumentId);
    if (!list || !list.length) return null;
    let best = list[0];
    let bestDist = Math.abs(targetMidi - best.midi);
    for (let i = 1; i < list.length; i++) {
      const d = Math.abs(targetMidi - list[i].midi);
      if (d < bestDist) {
        best = list[i];
        bestDist = d;
      }
    }
    return {
      buffer: best.buffer,
      rate: Math.pow(2, (targetMidi - best.midi) / 12),
    };
  }

  function playSampleVoice(strip, instrumentId, midi, time, dur, vel, env = {}) {
    if (activeVoices >= MAX_VOICES) return false;
    const hit = pickSample(instrumentId, midi);
    if (!hit) return false;

    const src = ctx.createBufferSource();
    src.buffer = hit.buffer;
    src.playbackRate.setValueAtTime(hit.rate, time);

    const g = ctx.createGain();
    const atk = env.attack ?? 0.012;
    const rel = env.release ?? 0.32;
    const peak = clamp(vel, 0.02, 0.75);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + atk);
    const holdEnd = time + Math.max(atk + 0.02, dur);
    g.gain.setValueAtTime(peak * (env.sustain ?? 0.80), holdEnd);
    g.gain.exponentialRampToValueAtTime(0.0001, holdEnd + rel);

    src.connect(g);
    g.connect(strip.input);
    activeVoices++;
    src.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      try { src.disconnect(); g.disconnect(); } catch {}
    };
    src.start(time);
    src.stop(holdEnd + rel + 0.03);
    return true;
  }

  // Lush, velvety 80s analog subtractive synth voice (warm lowpass envelope, zero harsh aliasing!)
  function playAnalogVoice(strip, midi, time, dur, vel, opts = {}) {
    if (activeVoices >= MAX_VOICES) return;
    const freq = midiToFreq(midi);
    const detuneList = opts.detune || [-6, 6];
    const oscType = opts.type || "sawtooth";
    const atk = opts.attack ?? 0.016;
    const rel = opts.release ?? 0.28;

    const voiceFilter = ctx.createBiquadFilter();
    voiceFilter.type = "lowpass";
    const fStart = clamp(opts.cutoffStart ?? Math.min(2600, freq * 5), 180, 9000);
    const fEnd = clamp(opts.cutoffEnd ?? Math.min(1100, freq * 2.5), 140, fStart);
    voiceFilter.frequency.setValueAtTime(fStart, time);
    voiceFilter.frequency.exponentialRampToValueAtTime(fEnd, time + Math.max(0.06, dur * 0.85));
    voiceFilter.Q.value = opts.q ?? 0.9;

    const g = ctx.createGain();
    const peak = clamp(vel / Math.sqrt(detuneList.length), 0.015, 0.45);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + atk);
    const holdEnd = time + Math.max(atk + 0.02, dur);
    g.gain.setValueAtTime(peak * (opts.sustain ?? 0.82), holdEnd);
    g.gain.exponentialRampToValueAtTime(0.0001, holdEnd + rel);

    voiceFilter.connect(g);
    g.connect(strip.input);

    detuneList.forEach((dtCents, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 && opts.subTriangle ? "triangle" : (idx === 0 && opts.subSine ? "sine" : oscType);
      osc.frequency.setValueAtTime(idx === 0 && opts.subOctave ? freq * 0.5 : freq, time);
      osc.detune.setValueAtTime(dtCents, time);
      osc.connect(voiceFilter);
      if (idx === 0) {
        activeVoices++;
        osc.onended = () => {
          activeVoices = Math.max(0, activeVoices - 1);
          try { voiceFilter.disconnect(); g.disconnect(); } catch {}
        };
      }
      osc.start(time);
      osc.stop(holdEnd + rel + 0.04);
    });
  }

  // Unified per-instrument voice dispatcher: switching ANY track's dropdown immediately changes its true sound!
  function playInstrumentVoice(strip, inst, midi, time, dur, vel, role = "lead") {
    const isPad = role === "pads";
    const isBass = role === "bass";
    const isArp = role === "arp";
    const freq = midiToFreq(midi);

    // 1. Acoustic Grand Piano — pure MIT FluidR3_GM piano sample (zero synth masking!)
    if (inst === "piano") {
      const ok = playSampleVoice(strip, "piano", midi, time, dur, clamp(vel * (isPad ? 0.34 : 0.72), 0.04, 0.75), {
        attack: 0.004,
        release: isPad ? 0.75 : 0.46,
        sustain: 0.76,
      });
      if (!ok) {
        playAnalogVoice(strip, midi, time, dur, vel * (isPad ? 0.22 : 0.42), {
          type: "triangle", detune: [-3, 3], attack: 0.004, release: 0.40,
          cutoffStart: Math.min(4800, freq * 8), cutoffEnd: Math.min(1100, freq * 2.2), q: 0.7,
        });
      }
      return;
    }

    // 2. Orchestral Harp — pure MIT FluidR3_GM harp sample (crisp shimmering pluck!)
    if (inst === "harp") {
      const ok = playSampleVoice(strip, "harp", midi, time, dur, clamp(vel * (isPad ? 0.36 : 0.75), 0.04, 0.75), {
        attack: 0.003,
        release: 0.65,
        sustain: 0.70,
      });
      if (!ok) {
        playAnalogVoice(strip, midi, time, Math.min(dur, 0.45), vel * (isPad ? 0.22 : 0.45), {
          type: "triangle", detune: [-2, 2], attack: 0.003, release: 0.55,
          cutoffStart: Math.min(6200, freq * 10), cutoffEnd: Math.min(900, freq * 1.8), q: 1.2,
        });
      }
      return;
    }

    // 3. 80s Electric Piano (Rhodes/DX7) — pure MIT FluidR3_GM electric_piano_1 sample!
    if (inst === "epiano") {
      const ok = playSampleVoice(strip, "epiano", midi, time, dur, clamp(vel * (isPad ? 0.34 : 0.70), 0.04, 0.75), {
        attack: 0.006,
        release: isPad ? 0.72 : 0.45,
        sustain: 0.76,
      });
      if (!ok) {
        playAnalogVoice(strip, midi, time, dur, vel * (isPad ? 0.22 : 0.42), {
          type: "sine", detune: [-4, 4], subTriangle: true, attack: 0.006, release: 0.42,
          cutoffStart: Math.min(3600, freq * 6), cutoffEnd: Math.min(1200, freq * 2), q: 0.6,
        });
      }
      return;
    }

    // 4. Analog Synth Bass — chewy 24 dB/oct dual-filter Moog/Prophet pluck!
    if (inst === "synth_bass") {
      const f1 = ctx.createBiquadFilter();
      f1.type = "lowpass";
      f1.frequency.setValueAtTime(isBass ? 980 * vel + 220 : 1650 * vel + 320, time);
      f1.frequency.exponentialRampToValueAtTime(isBass ? 210 : 340, time + 0.095);
      f1.Q.value = 1.6;
      const f2 = ctx.createBiquadFilter();
      f2.type = "lowpass";
      f2.frequency.setValueAtTime(isBass ? 1100 * vel + 260 : 1850 * vel + 360, time);
      f2.frequency.exponentialRampToValueAtTime(isBass ? 250 : 380, time + 0.11);
      f2.Q.value = 2.1;

      const bg = ctx.createGain();
      const pk = clamp(vel * (isPad ? 0.24 : isBass ? 0.54 : 0.44), 0.03, 0.60);
      bg.gain.setValueAtTime(0.0001, time);
      bg.gain.linearRampToValueAtTime(pk, time + 0.005);
      bg.gain.setValueAtTime(pk * 0.78, time + Math.max(0.02, dur * 0.72));
      bg.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.05);

      f1.connect(f2);
      f2.connect(bg);
      bg.connect(strip.input);

      const oscSaw1 = ctx.createOscillator();
      const oscSaw2 = ctx.createOscillator();
      const oscSub = ctx.createOscillator();
      oscSaw1.type = "sawtooth"; oscSaw1.frequency.setValueAtTime(freq, time); oscSaw1.detune.setValueAtTime(-5, time);
      oscSaw2.type = "sawtooth"; oscSaw2.frequency.setValueAtTime(freq, time); oscSaw2.detune.setValueAtTime(5, time);
      oscSub.type = "sine";      oscSub.frequency.setValueAtTime(freq, time);
      oscSaw1.connect(f1); oscSaw2.connect(f1); oscSub.connect(f1);
      oscSaw1.start(time); oscSaw2.start(time); oscSub.start(time);
      const stopAt = time + dur + 0.07;
      oscSaw1.stop(stopAt); oscSaw2.stop(stopAt); oscSub.stop(stopAt);
      return;
    }

    // 5. 80s Sawtooth Lead — singing dual saw+triangle analog lead with delayed 5.2 Hz vibrato + sample sheen!
    if (inst === "lead_saw") {
      const lf = ctx.createBiquadFilter();
      lf.type = "lowpass";
      lf.frequency.setValueAtTime(isPad ? 1650 : 2150, time);
      lf.frequency.exponentialRampToValueAtTime(1150, time + Math.max(0.15, dur));
      lf.Q.value = 1.1;

      const lg = ctx.createGain();
      const pk = clamp(vel * (isPad ? 0.18 : 0.34), 0.03, 0.45);
      lg.gain.setValueAtTime(0.0001, time);
      lg.gain.linearRampToValueAtTime(pk, time + (isPad ? 0.14 : 0.045));
      lg.gain.setValueAtTime(pk * 0.85, time + Math.max(0.06, dur));
      lg.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.48);

      lf.connect(lg);
      lg.connect(strip.input);

      const vib = ctx.createOscillator();
      vib.frequency.value = 5.2;
      const vibG = ctx.createGain();
      vibG.gain.setValueAtTime(0.0, time);
      vibG.gain.linearRampToValueAtTime(7.5, time + Math.min(0.45, dur * 0.6));
      vib.connect(vibG);

      [-6, 6].forEach((dtC, idx) => {
        const o = ctx.createOscillator();
        o.type = idx === 0 ? "sawtooth" : "triangle";
        o.frequency.setValueAtTime(freq, time);
        o.detune.setValueAtTime(dtC, time);
        vibG.connect(o.detune);
        o.connect(lf);
        o.start(time);
        o.stop(time + dur + 0.52);
      });
      vib.start(time);
      vib.stop(time + dur + 0.52);

      playSampleVoice(strip, "lead_saw", midi, time, dur, clamp(vel * (isPad ? 0.14 : 0.24), 0.03, 0.45), {
        attack: 0.035,
        release: 0.48,
        sustain: 0.72,
      });
      return;
    }

    // 6. 80s Synth Strings — lush FluidR3_GM synth_strings_1 + silky slow-attack string shimmer!
    if (inst === "synth_strings") {
      const ok = playSampleVoice(strip, "synth_strings", midi, time, dur, clamp(vel * (isPad ? 0.28 : 0.62), 0.04, 0.72), {
        attack: isPad ? 0.36 : 0.09,
        release: isPad ? 0.90 : 0.55,
        sustain: 0.85,
      });
      if (isPad || !ok) {
        playAnalogVoice(strip, midi, time, dur, vel * (isPad ? 0.22 : 0.36), {
          type: "sawtooth",
          detune: [-10, -3, 4, 10],
          subTriangle: true,
          attack: isPad ? 0.42 : 0.12,
          release: isPad ? 1.15 : 0.55,
          sustain: 0.88,
          cutoffStart: isPad ? 920 : 1850,
          cutoffEnd: isPad ? 640 : 1150,
          q: 0.55,
        });
      }
      return;
    }

    // 7. Warm Analog Pad — velvety Juno pad (on arp: warm rounded pluck matching Midnight Recall!)
    if (inst === "pad_warm") {
      if (isArp) {
        playAnalogVoice(strip, midi, time, dur, vel * 0.26, {
          type: "triangle",
          detune: [-5, 5],
          attack: 0.008,
          release: 0.26,
          cutoffStart: 1350,
          cutoffEnd: 620,
          q: 0.8,
        });
        playSampleVoice(strip, "pad_warm", midi, time, dur, vel * 0.32, {
          attack: 0.010,
          release: 0.34,
          sustain: 0.65,
        });
      } else {
        const ok = playSampleVoice(strip, "pad_warm", midi, time, dur, clamp(vel * (isPad ? 0.30 : 0.58), 0.04, 0.70), {
          attack: isPad ? 0.36 : 0.16,
          release: isPad ? 0.95 : 0.60,
          sustain: 0.86,
        });
        playAnalogVoice(strip, midi, time, dur, vel * (ok ? (isPad ? 0.18 : 0.14) : 0.36), {
          type: "triangle",
          detune: [-8, 8],
          subSine: true,
          attack: isPad ? 0.38 : 0.16,
          release: isPad ? 1.05 : 0.58,
          sustain: 0.86,
          cutoffStart: 1050,
          cutoffEnd: 620,
          q: 0.55,
        });
      }
      return;
    }

    // 8. All other 27 MIT FluidR3_GM sampled instruments — pure clean sample playback with category-tailored envelopes!
    ensureInstrumentLoaded(inst);
    const meta = INST_BY_ID.get(inst);
    const cat = meta?.cat || "keys";
    const envByCat = {
      keys:   { atk: 0.005, rel: isPad ? 0.75 : 0.46, sus: 0.78, gain: isPad ? 0.36 : 0.72 },
      pluck:  { atk: 0.003, rel: 0.58,                sus: 0.72, gain: isPad ? 0.38 : 0.74 },
      guitar: { atk: 0.004, rel: 0.50,                sus: 0.76, gain: isPad ? 0.36 : 0.72 },
      bass:   { atk: 0.005, rel: 0.24,                sus: 0.82, gain: isBass ? 0.74 : 0.66 },
      organ:  { atk: 0.012, rel: 0.28,                sus: 0.90, gain: isPad ? 0.32 : 0.66 },
      lead:   { atk: 0.012, rel: 0.36,                sus: 0.84, gain: isPad ? 0.30 : 0.68 },
      brass:  { atk: 0.022, rel: 0.36,                sus: 0.86, gain: isPad ? 0.32 : 0.70 },
      orch:   { atk: 0.035, rel: 0.45,                sus: 0.86, gain: isPad ? 0.34 : 0.70 },
      pad:    { atk: isPad ? 0.30 : 0.08, rel: isPad ? 0.88 : 0.55, sus: 0.86, gain: isPad ? 0.36 : 0.68 },
    };
    const e = envByCat[cat] || envByCat.keys;
    const ok = playSampleVoice(strip, inst, midi, time, dur, clamp(vel * e.gain, 0.04, 0.75), {
      attack: e.atk,
      release: e.rel,
      sustain: e.sus,
    });
    if (!ok) {
      // Smooth musical fallback only during the first ~40 ms while lazy-loaded OGG anchors decode
      playAnalogVoice(strip, midi, time, dur, vel * (isPad ? 0.20 : 0.38), {
        type: (cat === "brass" || cat === "lead" || cat === "guitar") ? "sawtooth" : "triangle",
        detune: [-5, 5],
        attack: e.atk,
        release: Math.min(0.45, e.rel),
        cutoffStart: cat === "pad" ? 1600 : 3200,
        cutoffEnd: 1100,
      });
    }
  }

  function playChipVoice(strip, midi, time, dur, vel, wave = "square") {
    if (activeVoices >= MAX_VOICES) return;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(midiToFreq(midi), time);

    const g = ctx.createGain();
    const peak = clamp(vel * 0.24, 0.015, 0.30);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.004);
    g.gain.setValueAtTime(peak * 0.72, time + Math.max(0.02, dur * 0.82));
    g.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(0.04, dur));

    osc.connect(g);
    g.connect(strip.input);
    activeVoices++;
    osc.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      try { osc.disconnect(); g.disconnect(); } catch {}
    };
    osc.start(time);
    osc.stop(time + Math.max(0.05, dur + 0.02));
  }

  // --- 6 Switchable Drum Kits: LinnDrum LM-2, TR-505, CR-78, Pearl Acoustic (sampled) + TR-808 & TR-909 (pure analog!) ---
  function activeDrumKit() {
    return normalizeDrumKit(state.tracks.drums?.instrument);
  }

  function feedDrumGate(sourceGainNode, feedGate) {
    if (feedGate > 0.01 && mode !== "retro" && state.fx.gatedReverb > 0.01) {
      const anySolo = Object.values(state.tracks).some((t) => t.solo);
      const drumsOn = !state.tracks.drums.mute && (!anySolo || state.tracks.drums.solo);
      if (drumsOn) {
        const gs = ctx.createGain();
        gs.gain.value = state.tracks.drums.volume * feedGate;
        sourceGainNode.connect(gs);
        gs.connect(gatedBus);
      }
    }
  }

  function playDrumSample(slot, time, gainVal = 0.7, rate = 1.0, feedGate = 0) {
    const kit = activeDrumKit();
    if (kit === "tr808" || kit === "tr909") return false;
    const buf = drumBuffers.get(`${kit}:${slot}`) || drumBuffers.get(`linndrum:${slot}`) || drumBuffers.get(slot);
    if (!buf || !strips.drums) return false;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, time);
    const g = ctx.createGain();
    g.gain.setValueAtTime(clamp(gainVal, 0.01, 1.15), time);
    src.connect(g);
    g.connect(strips.drums.input);
    feedDrumGate(g, feedGate);
    src.start(time);
    return true;
  }

  function triggerKick(time, vel = 0.92) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();

    if (!isRetro && kit === "tr808") {
      // Legendary Roland TR-808 booming long sine sub-kick!
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(165, time);
      osc.frequency.exponentialRampToValueAtTime(48, time + 0.065);
      osc.frequency.exponentialRampToValueAtTime(38, time + 0.42);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(vel * 0.92, time + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.52);
      osc.connect(g);
      g.connect(strip.input);
      osc.start(time);
      osc.stop(time + 0.55);
    } else if (!isRetro && kit === "tr909") {
      // Punchy Roland TR-909 club kick (fast pitch sweep + crisp beater click!)
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(240, time);
      osc.frequency.exponentialRampToValueAtTime(52, time + 0.055);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(vel * 0.92, time + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.28);
      osc.connect(g);
      g.connect(strip.input);
      osc.start(time);
      osc.stop(time + 0.30);

      const click = ctx.createBufferSource();
      click.buffer = noiseBuf;
      const cf = ctx.createBiquadFilter();
      cf.type = "bandpass"; cf.frequency.value = 3200; cf.Q.value = 1.2;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(vel * 0.45, time);
      cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.012);
      click.connect(cf); cf.connect(cg); cg.connect(strip.input);
      click.start(time); click.stop(time + 0.018);
    } else if (!isRetro && playDrumSample("kick", time, vel * 0.88, kit === "linndrum" ? 0.94 : 1.0, 0)) {
      if (kit === "linndrum" || kit === "tr505") {
        // Warm 50Hz analog sub weight under 80s drum machine kick
        const sub = ctx.createOscillator();
        sub.type = "sine";
        sub.frequency.setValueAtTime(98, time);
        sub.frequency.exponentialRampToValueAtTime(45, time + 0.11);
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.0001, time);
        sg.gain.linearRampToValueAtTime(vel * 0.38, time + 0.005);
        sg.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);
        sub.connect(sg);
        sg.connect(strip.input);
        sub.start(time);
        sub.stop(time + 0.27);
      }
    } else {
      const osc = ctx.createOscillator();
      osc.type = isRetro ? "triangle" : "sine";
      osc.frequency.setValueAtTime(isRetro ? 150 : 118, time);
      osc.frequency.exponentialRampToValueAtTime(44, time + (isRetro ? 0.08 : 0.12));
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.48 : 0.80), time + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, time + (isRetro ? 0.14 : 0.29));
      osc.connect(g);
      g.connect(strip.input);
      osc.start(time);
      osc.stop(time + 0.30);
    }

    if (!isRetro) {
      // Click-free smooth sidechain pump using setTargetAtTime
      if (strips.bass?.sidechain) {
        const sc = strips.bass.sidechain.gain;
        sc.setTargetAtTime(0.36, time, 0.008);
        sc.setTargetAtTime(1.0, time + 0.045, 0.055);
      }
      if (strips.pads?.sidechain) {
        const sc = strips.pads.sidechain.gain;
        sc.setTargetAtTime(0.68, time, 0.012);
        sc.setTargetAtTime(1.0, time + 0.055, 0.075);
      }
    }
  }

  function triggerSnare(time, vel = 0.88) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();

    if (!isRetro && (kit === "tr808" || kit === "tr909")) {
      const is808 = kit === "tr808";
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = is808 ? 1900 : 1200;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(vel * (is808 ? 0.56 : 0.64), time + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + (is808 ? 0.18 : 0.22));
      noise.connect(hp); hp.connect(ng); ng.connect(strip.input);
      feedDrumGate(ng, is808 ? 0.45 : 0.65);

      const freqs = is808 ? [185, 330] : [210, 175];
      freqs.forEach((f, idx) => {
        const o = ctx.createOscillator();
        o.type = "triangle";
        o.frequency.setValueAtTime(f, time);
        if (!is808 && idx === 0) o.frequency.exponentialRampToValueAtTime(125, time + 0.06);
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, time);
        bg.gain.linearRampToValueAtTime(vel * (idx === 0 ? 0.42 : 0.24), time + 0.002);
        bg.gain.exponentialRampToValueAtTime(0.0001, time + (is808 ? 0.12 : 0.10));
        o.connect(bg); bg.connect(strip.input);
        o.start(time); o.stop(time + 0.15);
      });
      noise.start(time); noise.stop(time + 0.25);
      return;
    }

    if (!isRetro && playDrumSample("snare", time, vel * 0.80, kit === "linndrum" ? 0.96 : 1.0, kit === "acoustic" ? 0.45 : 0.88)) {
      if (kit === "linndrum") {
        // Classic 80s synthwave trick: subtle LinnDrum clap layered 6ms behind snare into Gated Reverb!
        playDrumSample("clap", time + 0.006, vel * 0.24, 1.0, 0.55);
      }
      return;
    }

    // Fallback / 8-bit retro snare
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = isRetro ? 1700 : 2400;
    bp.Q.value = 0.72;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, time);
    ng.gain.linearRampToValueAtTime(vel * (isRetro ? 0.28 : 0.46), time + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, time + (isRetro ? 0.10 : 0.18));
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(strip.input);

    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(188, time);
    body.frequency.exponentialRampToValueAtTime(118, time + 0.075);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, time);
    bg.gain.linearRampToValueAtTime(vel * 0.34, time + 0.002);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
    body.connect(bg);
    bg.connect(strip.input);
    noise.start(time);
    noise.stop(time + 0.22);
    body.start(time);
    body.stop(time + 0.15);
  }

  function triggerHat(time, vel = 0.25, open = false) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    if (!isRetro && (kit === "tr808" || kit === "tr909")) {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = kit === "tr808" ? 7200 : 6200;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = kit === "tr808" ? 9600 : 8800;
      bp.Q.value = kit === "tr808" ? 1.8 : 0.9;
      const g = ctx.createGain();
      const dur = open ? (kit === "tr909" ? 0.24 : 0.18) : (kit === "tr808" ? 0.036 : 0.048);
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(vel * (open ? 0.36 : 0.42), time + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      noise.connect(hp); hp.connect(bp); bp.connect(g); g.connect(strip.input);
      noise.start(time); noise.stop(time + dur + 0.03);
      return;
    }
    if (!isRetro && playDrumSample(open ? "hat_open" : "hat_closed", time, vel * (open ? 0.34 : 0.44), 1.0, 0)) {
      return;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = isRetro ? 5400 : 7600;
    bp.Q.value = 1.4;
    const g = ctx.createGain();
    const dur = open ? 0.11 : 0.042;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.14 : 0.25), time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    noise.connect(bp);
    bp.connect(g);
    g.connect(strip.input);
    noise.start(time);
    noise.stop(time + dur + 0.02);
  }

  function triggerTom(time, pitchHz = 170, vel = 0.72) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    if (!isRetro && kit !== "tr808" && kit !== "tr909") {
      const tomId = pitchHz >= 200 ? "tom_hi" : (pitchHz >= 150 ? "tom_mid" : "tom_lo");
      if (playDrumSample(tomId, time, vel * 0.76, 1.0, kit === "acoustic" ? 0.35 : 0.58)) return;
    }
    const osc = ctx.createOscillator();
    osc.type = isRetro ? "triangle" : "sine";
    osc.frequency.setValueAtTime(pitchHz * (kit === "tr909" ? 1.55 : 1.35), time);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * (kit === "tr808" ? 0.65 : 0.72), time + (kit === "tr808" ? 0.24 : 0.16));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (kit === "tr808" || kit === "tr909" ? 0.62 : 0.45), time + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, time + (kit === "tr808" ? 0.32 : 0.22));
    osc.connect(g);
    g.connect(strip.input);
    if (!isRetro) feedDrumGate(g, 0.40);
    osc.start(time);
    osc.stop(time + 0.35);
  }

  function isTrackAudible(id, bar = null) {
    const tr = state.tracks[id];
    if (!tr || tr.mute || tr.volume <= 0.005) return false;
    if (bar !== null && state.clips?.[id] && state.clips[id][bar] === false) return false;
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    return !anySolo || tr.solo;
  }

  function scheduleStep(step128, time) {
    const bar = Math.floor(step128 / 16) % state.bars;
    const step = step128 % 16;
    const chord = parsedChords[bar % parsedChords.length] || parsedChords[0];
    const stepDur = 60 / clamp(state.bpm, 65, 160) / 4;
    const barDur = stepDur * 16;
    const isRetro = mode === "retro";

    let kickHit = false;
    let snareHit = false;
    let leadHit = false;

    // 1. DRUMS (automatic LinnDrum tom turnaround at section boundaries & end of loop, only when drums aren't blank!)
    const hasAnyDrumHits = /x/.test(
      (state.drums.kick || "") + (state.drums.snare || "") + (state.drums.hat || "") + (state.drums.tom || "")
    );
    const isSectionEnd = (state.sections || []).some((sec, idx) => idx > 0 && bar === sec.startBar - 1);
    const inAutoFill = hasAnyDrumHits && step >= 12 && (bar === state.bars - 1 || isSectionEnd);
    const inManualFill = fillCountdown > 0;
    if (inManualFill) fillCountdown--;

    if (isTrackAudible("drums", bar)) {
      if (inManualFill || inAutoFill) {
        const tomPitches = [220, 178, 142, 112];
        const fi = step % 4;
        if (fi === 0) triggerSnare(time, 0.65);
        triggerTom(time, tomPitches[fi], 0.72);
        if (fi === 0) snareHit = true;
        trackPeaks.drums = Math.max(trackPeaks.drums, 0.90);
      } else {
        if (state.drums.kick?.[step] === "x") {
          triggerKick(time, step === 0 ? 0.96 : 0.88);
          kickHit = true;
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.96);
        }
        if (state.drums.snare?.[step] === "x") {
          triggerSnare(time, 0.88);
          snareHit = true;
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.88);
        }
        if (state.drums.hat?.[step] === "x") {
          const isOffbeat8 = (step % 4) === 2;
          triggerHat(time, isOffbeat8 ? 0.34 : 0.20, isOffbeat8);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.42);
        }
        if (state.drums.tom?.[step] === "x") {
          triggerTom(time, 165, 0.70);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.70);
        }
      }
    }

    // 2. BASS — plays selected instrument (default: chewy 24 dB/oct Moog/Juno analog bass!)
    const bassOff = state.bassSteps?.[step];
    if (typeof bassOff === "number" && bassOff >= 0 && isTrackAudible("bass", bar)) {
      const midi = chord.bass + bassOff;
      const dur = stepDur * 0.78;
      const grooveAcc = [0.85, 0.70, 1.00, 0.66][step % 4]; // authentic 80s 16th-note pulse bounce!
      if (isRetro) {
        playChipVoice(strips.bass, midi, time, dur, 0.72 * grooveAcc, "triangle");
      } else {
        const inst = state.tracks.bass.instrument || "synth_bass";
        playInstrumentVoice(strips.bass, inst, midi, time, dur, grooveAcc, "bass");
      }
      trackPeaks.bass = Math.max(trackPeaks.bass, 0.84 * grooveAcc);
    }

    // 3. CONTINUOUS MULTI-BAR PADS (never re-triggers mid-chord when 2+ bars share the same chord!)
    if (step === 0 && isTrackAudible("pads", bar)) {
      const prevSame = bar > 0 && state.chords[bar - 1] === state.chords[bar] && isTrackAudible("pads", bar - 1);
      if (!prevSame) {
        let spanBars = 1;
        while (bar + spanBars < state.bars && state.chords[bar + spanBars] === state.chords[bar] && isTrackAudible("pads", bar + spanBars)) {
          spanBars++;
        }
        const totalDur = barDur * spanBars;
        const padNotes = chord.pad.slice(0, 4);
        const inst = state.tracks.pads.instrument || "synth_strings";
        for (let i = 0; i < padNotes.length; i++) {
          const m = padNotes[i];
          if (isRetro) {
            playChipVoice(strips.pads, m, time, totalDur * 0.94, 0.26, "square");
          } else if (inst === "synth_strings" || inst === "pad_warm") {
            // Continuous lush multi-bar pad across the full chord span!
            playInstrumentVoice(strips.pads, inst, m, time, totalDur * 0.96, 0.92, "pads");
            for (let sb = 1; sb < spanBars; sb++) {
              playSampleVoice(strips.pads, inst, m, time + sb * barDur, barDur * 0.95, 0.19, {
                attack: 0.48,
                release: 0.85,
                sustain: 0.82,
              });
            }
          } else {
            // Percussive/plucked chord instruments (Piano, Electric Piano, Harp, Bass, Saw) play clean chord hits!
            playInstrumentVoice(strips.pads, inst, m, time, Math.min(totalDur * 0.92, barDur * 1.4), 0.85, "pads");
          }
        }
      }
      trackPeaks.pads = Math.max(trackPeaks.pads, 0.76);
    }

    // 4. ARPEGGIO (editable step pattern, obeys selected instrument!)
    const arpDiv = state.arpDiv || 2;
    const arpPat = state.arpPattern || [0, 1, 2, 1, 0, 2, 3, 1];
    if (arpPat.length && step % arpDiv === 0 && isTrackAudible("arp", bar)) {
      const patIdx = Math.floor(step / arpDiv) % arpPat.length;
      const chordDegree = arpPat[patIdx];
      if (chordDegree >= 0) {
        const arpMidi = chord.arp[chordDegree % chord.arp.length];
        const dur = stepDur * arpDiv * 0.72;
        if (isRetro) {
          playChipVoice(strips.arp, arpMidi, time, dur, 0.42, "square");
        } else {
          const inst = state.tracks.arp.instrument || "epiano";
          playInstrumentVoice(strips.arp, inst, arpMidi, time, dur, 0.80, "arp");
        }
        trackPeaks.arp = Math.max(trackPeaks.arp, 0.68);
      }
    }

    // 5. LEAD MELODY (obeys selected instrument — Sawtooth Lead, Grand Piano, Harp, Electric Piano, Strings, Pad, Bass!)
    if (isTrackAudible("lead", bar) && Array.isArray(state.leadPhrase)) {
      for (const note of state.leadPhrase) {
        if (note.bar === bar && note.step === step) {
          const dur = stepDur * (note.dur || 4) * 0.90;
          const vel = note.vel ?? 0.74;
          if (isRetro) {
            playChipVoice(strips.lead, note.midi, time, dur, vel * 0.62, "square");
          } else {
            const inst = state.tracks.lead.instrument || "lead_saw";
            playInstrumentVoice(strips.lead, inst, note.midi, time, dur, vel, "lead");
          }
          leadHit = true;
          trackPeaks.lead = Math.max(trackPeaks.lead, 0.84);
        }
      }
    }

    // 6. CUSTOM USER / AI ADDED MELODIC TRACKS (Piano Roll tracks — obey selected instrument!)
    for (const ct of state.customTracks || []) {
      if (!isTrackAudible(ct.id, bar) || !Array.isArray(ct.notes) || !ct.notes.length) continue;
      const st = strips[ct.id];
      if (!st) continue;
      const inst = state.tracks[ct.id]?.instrument || ct.instrument || "piano";
      for (const note of ct.notes) {
        if (note.bar === bar && note.step === step) {
          const dur = stepDur * (note.dur || 4) * 0.90;
          const vel = note.vel ?? 0.74;
          if (isRetro) {
            playChipVoice(st, note.midi, time, dur, vel * 0.58, "square");
          } else {
            playInstrumentVoice(st, inst, note.midi, time, dur, vel, "lead");
          }
          trackPeaks[ct.id] = Math.max(trackPeaks[ct.id] || 0, 0.82);
        }
      }
    }

    const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);
    setTimeout(() => {
      if (!playing) return;
      displayStep128 = step128;
      onStep?.({ step128, bar, step, chord: chord.symbol, bpm: state.bpm });
      if (kickHit || snareHit || leadHit) {
        onHit?.({ kick: kickHit, snare: snareHit, lead: leadHit, bar, step, chord: chord.symbol });
      }
    }, delayMs);
  }

  function schedulerTick() {
    if (!playing || !ctx) return;
    const lookaheadSec = 0.12;
    const stepDur = 60 / clamp(state.bpm, 65, 160) / 4;
    const totalSteps = (state.bars || 8) * 16;

    while (nextNoteTime < ctx.currentTime + lookaheadSec) {
      const isOdd = (currentStep128 % 2) === 1;
      const swingOffset = isOdd ? stepDur * clamp(state.swing || 0, 0, 0.3) * 0.65 : 0;
      scheduleStep(currentStep128, nextNoteTime + swingOffset);
      nextNoteTime += stepDur;
      currentStep128 = (currentStep128 + 1) % totalSteps;
    }
  }

  function notify() {
    onStateChange?.(getSnapshot());
  }

  function start() {
    ensureContext();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (playing) return getSnapshot();
    playing = true;
    nextNoteTime = ctx.currentTime + 0.05;
    schedulerTick();
    schedulerTimer = setInterval(schedulerTick, 25);
    notify();
    return getSnapshot();
  }

  function stop(resetPosition = false) {
    playing = false;
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    if (resetPosition) {
      currentStep128 = 0;
      displayStep128 = 0;
    }
    notify();
    return getSnapshot();
  }

  function seekBar(barIdx) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    currentStep128 = b * 16;
    displayStep128 = currentStep128;
    if (ctx && playing) nextNoteTime = ctx.currentTime + 0.03;
    notify();
    return b;
  }

  function togglePlay() {
    return playing ? stop(false) : start();
  }

  function loadPreset(presetIdOrIndex, { keepTransport = true } = {}) {
    for (const ct of state.customTracks || []) {
      if (strips[ct.id]) {
        try { strips[ct.id].fader.disconnect(); } catch {}
        delete strips[ct.id];
      }
      delete trackPeaks[ct.id];
    }
    let preset = null;
    if (typeof presetIdOrIndex === "number") {
      preset = MUSIC_PRESETS[clamp(presetIdOrIndex, 0, MUSIC_PRESETS.length - 1)];
    } else {
      const q = String(presetIdOrIndex || "").toLowerCase();
      preset = MUSIC_PRESETS.find(
        (p) => p.id.toLowerCase() === q || p.stepId.toLowerCase() === q
      ) || MUSIC_PRESETS[0];
    }
    state = deepClonePreset(preset);
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    if (!keepTransport) {
      currentStep128 = 0;
      displayStep128 = 0;
    }
    if (ctx) {
      applyAllAudioParams(false);
      loadActiveSamples();
      loadIr(state.irId);
    }
    notify();
    return getSnapshot();
  }

  function setTrack(trackId, patch = {}) {
    const tr = state.tracks[trackId];
    if (!tr) {
      const valid = [...TRACK_META.map((t) => t.id), ...(state.customTracks || []).map((t) => t.id)];
      throw new Error(`Unknown track "${trackId}". Valid: ${valid.join(", ")}`);
    }
    if (typeof patch.volume === "number" && Number.isFinite(patch.volume)) tr.volume = clamp(patch.volume, 0, 1.2);
    if (typeof patch.mute === "boolean") tr.mute = patch.mute;
    if (typeof patch.solo === "boolean") tr.solo = patch.solo;
    if (typeof patch.pan === "number" && Number.isFinite(patch.pan)) tr.pan = clamp(patch.pan, -1, 1);
    if (typeof patch.cutoffHz === "number" && Number.isFinite(patch.cutoffHz)) tr.cutoffHz = clamp(patch.cutoffHz, 180, 18000);
    if (typeof patch.reverb === "number" && Number.isFinite(patch.reverb)) tr.reverb = clamp(patch.reverb, 0, 1);
    if (typeof patch.delay === "number" && Number.isFinite(patch.delay)) tr.delay = clamp(patch.delay, 0, 1);
    if (typeof patch.instrument === "string") {
      if (trackId === "drums") {
        const kit = normalizeDrumKit(patch.instrument);
        tr.instrument = kit;
        if (ctx) ensureDrumKitLoaded(kit);
      } else {
        const meta = INST_BY_ID.get(patch.instrument);
        if (meta) {
          tr.instrument = meta.id;
          if (ctx) ensureInstrumentLoaded(meta.id);
          // Ensure bright instruments aren't muffled behind a dark pad/bass filter unless cutoffHz was explicitly passed
          if (typeof patch.cutoffHz !== "number") {
            const cat = meta.cat || "keys";
            if (["keys", "pluck", "guitar", "brass", "orch", "organ"].includes(cat) && tr.cutoffHz < 5800) {
              tr.cutoffHz = trackId === "bass" ? 3600 : 6800;
            } else if (cat === "lead" && tr.cutoffHz < 4200) {
              tr.cutoffHz = 4800;
            } else if (cat === "pad" && tr.cutoffHz < 2800) {
              tr.cutoffHz = 3400;
            } else if (cat === "bass" && trackId !== "bass" && tr.cutoffHz < 2600) {
              tr.cutoffHz = 3200;
            }
          }
        }
      }
    }
    applyAllAudioParams(false);
    notify();
    return { track: trackId, ...tr };
  }

  function setFx(patch = {}) {
    if (typeof patch.bpm === "number" && Number.isFinite(patch.bpm)) state.bpm = Math.round(clamp(patch.bpm, 65, 160));
    if (typeof patch.swing === "number" && Number.isFinite(patch.swing)) state.swing = clamp(patch.swing, 0, 0.3);
    if (typeof patch.gatedReverb === "number" && Number.isFinite(patch.gatedReverb)) state.fx.gatedReverb = clamp(patch.gatedReverb, 0, 1);
    if (typeof patch.chorus === "number" && Number.isFinite(patch.chorus)) state.fx.chorus = clamp(patch.chorus, 0, 1);
    if (typeof patch.tapeWarmth === "number" && Number.isFinite(patch.tapeWarmth)) state.fx.tapeWarmth = clamp(patch.tapeWarmth, 0, 1);
    if (typeof patch.delayMix === "number" && Number.isFinite(patch.delayMix)) state.fx.delayMix = clamp(patch.delayMix, 0, 1);
    if (typeof patch.reverbMix === "number" && Number.isFinite(patch.reverbMix)) state.fx.reverbMix = clamp(patch.reverbMix, 0, 1);
    if (typeof patch.masterCutoffHz === "number" && Number.isFinite(patch.masterCutoffHz)) state.fx.masterCutoffHz = clamp(patch.masterCutoffHz, 500, 18000);
    if (typeof patch.mode === "string" && (patch.mode === "analog" || patch.mode === "retro")) mode = patch.mode;
    applyAllAudioParams(false);
    notify();
    return { bpm: state.bpm, swing: state.swing, mode, fx: { ...state.fx } };
  }

  function setMode(nextMode) {
    mode = nextMode === "retro" ? "retro" : "analog";
    applyAllAudioParams(false);
    notify();
    return mode;
  }

  function remixPattern(patch = {}) {
    if (typeof patch.mood === "string" && CHORD_MOODS[patch.mood]) {
      const mChords = CHORD_MOODS[patch.mood];
      state.chords = Array.from({ length: state.bars }, (_, i) => mChords[i % mChords.length]);
      parsedChords = state.chords.map((c) => parseChordSymbol(c));
      if (state.clips.pads) state.clips.pads = new Array(state.bars).fill(true);
    }
    if (Array.isArray(patch.chords) && patch.chords.length >= 2) {
      const next = [];
      for (let i = 0; i < state.bars; i++) next.push(String(patch.chords[i % patch.chords.length]));
      state.chords = next;
      parsedChords = state.chords.map((c) => parseChordSymbol(c));
    }
    if (typeof patch.arpStyle === "string" && ARP_STYLES[patch.arpStyle]) {
      state.arpStyle = patch.arpStyle;
      state.arpDiv = ARP_STYLES[patch.arpStyle].div;
      state.arpPattern = [...ARP_STYLES[patch.arpStyle].pattern];
    }
    if (Array.isArray(patch.arpPattern) && patch.arpPattern.length >= 4) {
      state.arpPattern = patch.arpPattern.slice(0, 16).map((v) => (v < 0 ? -1 : clamp(Math.round(v), 0, 4)));
      if (typeof patch.arpDiv === "number") state.arpDiv = clamp(Math.round(patch.arpDiv), 1, 4);
    }
    if (Array.isArray(patch.bassSteps) && patch.bassSteps.length >= 4) {
      state.bassSteps = Array.from({ length: 16 }, (_, i) => {
        const v = patch.bassSteps[i % patch.bassSteps.length];
        return (typeof v === "number" && v >= 0) ? clamp(Math.round(v), 0, 24) : -1;
      });
    }
    if (patch.drums && typeof patch.drums === "object") {
      for (const k of ["kick", "snare", "hat", "tom"]) {
        if (typeof patch.drums[k] === "string" && patch.drums[k].length === 16) state.drums[k] = patch.drums[k];
      }
    }
    if (typeof patch.drumIntensity === "string") {
      if (patch.drumIntensity === "minimal") {
        state.drums.kick = "x.......x.......";
        state.drums.snare = "........x.......";
        state.drums.hat = "..x...x...x...x.";
      } else if (patch.drumIntensity === "standard") {
        state.drums.kick = "x...x...x...x...";
        state.drums.snare = "....x.......x...";
        state.drums.hat = "x.x.x.x.x.x.x.x.";
      } else if (patch.drumIntensity === "driving") {
        state.drums.kick = "x...x...x..xx...";
        state.drums.snare = "....x.......x...";
        state.drums.hat = "x.xxx.xxx.xxx.xx";
      }
    }
    if (typeof patch.transposeSemitones === "number" && Number.isFinite(patch.transposeSemitones)) {
      const semi = clamp(Math.round(patch.transposeSemitones), -12, 12);
      state.scaleRoot = clamp(state.scaleRoot + semi, 42, 66);
      state.leadPhrase = state.leadPhrase.map((n) => ({ ...n, midi: clamp(n.midi + semi, 54, 92) }));
      parsedChords = parsedChords.map((c) => ({
        ...c,
        bass: clamp(c.bass + semi, 32, 55),
        pad: c.pad.map((m) => clamp(m + semi, 46, 84)),
        arp: c.arp.map((m) => clamp(m + semi, 56, 94)),
      }));
    }
    notify();
    return { chords: [...state.chords], arpStyle: state.arpStyle, arpPattern: [...state.arpPattern], drums: { ...state.drums }, bassSteps: [...state.bassSteps] };
  }

  function normalizeLeadNotes(notes, barOffset = 0, maxBars = state.bars) {
    if (!Array.isArray(notes)) return [];
    const out = [];
    for (const raw of notes) {
      if (!raw || typeof raw !== "object") continue;
      const bar = clamp(Math.round((raw.bar ?? 0) + barOffset), 0, maxBars - 1);
      const step = clamp(Math.round(raw.step ?? 0), 0, 15);
      const midi = typeof raw.note === "string"
        ? clamp(noteToMidi(raw.note), 48, 96)
        : clamp(Math.round(raw.midi ?? 69), 48, 96);
      const dur = clamp(Math.round(raw.dur ?? 4), 1, 16);
      const vel = clamp(Number(raw.vel ?? 0.78), 0.15, 1.0);
      out.push({ bar, step, midi, dur, vel });
    }
    out.sort((a, b) => (a.bar - b.bar) || (a.step - b.step));
    return out;
  }

  function inferScaleFromFirstChord(chordSym) {
    const c = parseChordSymbol(chordSym, 3);
    const rootMidi = clamp(c.pad[0] - 12, 45, 62);
    const isMinor = /m(?!aj)/i.test(String(chordSym || ""));
    return {
      scaleRoot: rootMidi,
      scaleIntervals: isMinor
        ? [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19]
        : [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19],
    };
  }

  const CUSTOM_PALETTE = [
    { color: "#fbbf24", inst: "piano",         name: "Piano" },
    { color: "#f472b6", inst: "harp",          name: "Harp" },
    { color: "#2dd4bf", inst: "synth_strings", name: "Synth 2" },
    { color: "#60a5fa", inst: "epiano",        name: "EP 2" },
  ];
  let customSeq = 1;

  function addTrack({ name, instrument, notes = [] } = {}) {
    if (!Array.isArray(state.customTracks)) state.customTracks = [];
    if (state.customTracks.length >= 4) {
      throw new Error("Maximum 4 extra tracks (9 tracks total) reached.");
    }
    const slot = CUSTOM_PALETTE[state.customTracks.length % CUSTOM_PALETTE.length];
    const id = `track_${customSeq++}`;
    const inst = (typeof instrument === "string" && INSTRUMENTS.some((i) => i.id === instrument))
      ? instrument
      : slot.inst;
    const label = (typeof name === "string" && name.trim()) ? name.trim().slice(0, 18) : slot.name;
    const parsedNotes = normalizeLeadNotes(notes, 0, state.bars);

    state.customTracks.push({ id, name: label, color: slot.color, instrument: inst, notes: parsedNotes });
    state.tracks[id] = {
      volume: 0.72,
      mute: false,
      solo: false,
      pan: state.customTracks.length % 2 === 1 ? 0.16 : -0.16,
      cutoffHz: 3200,
      reverb: 0.45,
      delay: 0.36,
      instrument: inst,
    };
    state.clips[id] = new Array(state.bars).fill(true);
    trackPeaks[id] = 0;
    if (ctx) {
      createStripNode(id, 220);
      ensureInstrumentLoaded(inst);
      applyAllAudioParams(false);
    }
    notify();
    return { id, name: label, color: slot.color, instrument: inst, noteCount: parsedNotes.length };
  }

  function removeTrack(trackId) {
    const idx = (state.customTracks || []).findIndex((t) => t.id === trackId);
    if (idx < 0) return false;
    state.customTracks.splice(idx, 1);
    delete state.tracks[trackId];
    delete state.clips[trackId];
    delete trackPeaks[trackId];
    if (strips[trackId]) {
      try { strips[trackId].fader.disconnect(); } catch {}
      delete strips[trackId];
    }
    notify();
    return true;
  }

  function toggleCustomNote(trackId, barIdx, stepIdx, midi, dur = 4) {
    const ct = (state.customTracks || []).find((t) => t.id === trackId);
    if (!ct) return toggleLeadNote(barIdx, stepIdx, midi, dur);
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    const s = clamp(Math.round(stepIdx), 0, 15);
    const m = clamp(Math.round(midi), 48, 96);
    const existIdx = ct.notes.findIndex((n) => n.bar === b && n.step === s && n.midi === m);
    if (existIdx >= 0) {
      ct.notes.splice(existIdx, 1);
    } else {
      ct.notes = ct.notes.filter((n) => !(n.bar === b && n.step === s));
      ct.notes.push({ bar: b, step: s, midi: m, dur, vel: 0.76 });
      ct.notes.sort((a, c) => (a.bar - c.bar) || (a.step - c.step));
      playPreviewNote(m, trackId, 0.70);
    }
    notify();
    return ct.notes;
  }

  function clearCustomBar(trackId, barIdx) {
    const ct = (state.customTracks || []).find((t) => t.id === trackId);
    if (!ct) return clearLeadBar(barIdx);
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    ct.notes = ct.notes.filter((n) => n.bar !== b);
    notify();
  }

  function newSong({ bars = 8, bpm = 100 } = {}) {
    const b = clamp(Math.round(bars), 4, MAX_BARS);
    // Cleanly stop, rewind to Bar 1, and remove any old custom tracks
    stop(true);
    for (const ct of [...(state.customTracks || [])]) removeTrack(ct.id);
    const emptyClips = {
      drums: new Array(b).fill(true),
      bass:  new Array(b).fill(true),
      pads:  new Array(b).fill(false), // Pads off by default on a blank canvas; click clip or pick chord to enable!
      arp:   new Array(b).fill(true),
      lead:  new Array(b).fill(true),
    };
    return composeSong({
      bpm,
      bars: b,
      sectionSplitBar: 0,
      chords: new Array(b).fill("Dm7"),
      drums: {
        kick:  "................",
        snare: "................",
        hat:   "................",
        tom:   "................",
      },
      bassSteps: new Array(16).fill(-1),
      arpStyle: "off",
      arpDiv: 2,
      arpPattern: new Array(8).fill(-1),
      leadPhrase: [],
      clearLead: true,
      clips: emptyClips,
    });
  }

  function setMelody({ mode: editMode = "replace", track = "lead", bar, notes = [] } = {}) {
    const ct = track !== "lead" ? (state.customTracks || []).find((t) => t.id === track) : null;
    const getList = () => (ct ? ct.notes : state.leadPhrase);
    const setList = (arr) => { if (ct) ct.notes = arr; else state.leadPhrase = arr; };

    if (editMode === "clear") {
      if (typeof bar === "number") {
        const b = clamp(Math.round(bar), 0, state.bars - 1);
        setList(getList().filter((n) => n.bar !== b));
      } else {
        setList([]);
      }
      notify();
      return { track: ct ? ct.id : "lead", count: getList().length };
    }
    const parsed = normalizeLeadNotes(notes, 0, state.bars);
    if (editMode === "append") {
      setList([...getList(), ...parsed].sort((a, b) => (a.bar - b.bar) || (a.step - b.step)));
    } else if (typeof bar === "number") {
      const b = clamp(Math.round(bar), 0, state.bars - 1);
      setList([
        ...getList().filter((n) => n.bar !== b),
        ...parsed.map((n) => ({ ...n, bar: b })),
      ].sort((a, c) => (a.bar - c.bar) || (a.step - c.step)));
    } else {
      setList(parsed);
    }
    notify();
    return {
      track: ct ? ct.id : "lead",
      count: getList().length,
      notes: getList().map((n) => ({ bar: n.bar, step: n.step, note: midiToName(n.midi), dur: n.dur })),
    };
  }

  function setArrangement({ track, bars: barIndices, enabled, clips } = {}) {
    if (clips && typeof clips === "object") {
      for (const [trId, arr] of Object.entries(clips)) {
        if (state.clips[trId] && Array.isArray(arr)) {
          state.clips[trId] = Array.from({ length: state.bars }, (_, i) => arr[i] !== false);
        }
      }
    }
    if (track && state.clips[track] && Array.isArray(barIndices) && typeof enabled === "boolean") {
      for (const bi of barIndices) {
        const b = clamp(Math.round(bi), 0, state.bars - 1);
        state.clips[track][b] = enabled;
      }
    }
    notify();
    return Object.fromEntries(Object.entries(state.clips).map(([k, v]) => [k, [...v]]));
  }

  // Compose a brand-new 4..64-bar track from scratch in one atomic call!
  function composeSong(spec = {}) {
    const newBars = clamp(Math.round(spec.bars ?? (Array.isArray(spec.chords) ? spec.chords.length : 8)), 4, MAX_BARS);
    state.bars = newBars;
    state.sectionSplitBar = typeof spec.sectionSplitBar === "number"
      ? clamp(Math.round(spec.sectionSplitBar), 0, newBars - 1)
      : (newBars > 8 ? 8 : 0);
    state.sections = buildDefaultSections(newBars, state.sectionSplitBar);

    if (typeof spec.bpm === "number" && Number.isFinite(spec.bpm)) state.bpm = Math.round(clamp(spec.bpm, 65, 160));
    if (typeof spec.swing === "number" && Number.isFinite(spec.swing)) state.swing = clamp(spec.swing, 0, 0.3);
    if (typeof spec.mode === "string" && (spec.mode === "analog" || spec.mode === "retro")) mode = spec.mode;
    if (typeof spec.irId === "string") { state.irId = spec.irId; if (ctx) loadIr(spec.irId); }

    if (Array.isArray(spec.chords) && spec.chords.length >= 2) {
      state.chords = Array.from({ length: newBars }, (_, i) => String(spec.chords[i % spec.chords.length]).trim());
    } else if (typeof spec.mood === "string" && CHORD_MOODS[spec.mood]) {
      const mCh = CHORD_MOODS[spec.mood];
      state.chords = Array.from({ length: newBars }, (_, i) => mCh[i % mCh.length]);
    } else {
      state.chords = Array.from({ length: newBars }, (_, i) => state.chords[i % state.chords.length]);
    }
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    const inferred = inferScaleFromFirstChord(state.chords[0]);
    state.scaleRoot = inferred.scaleRoot;
    state.scaleIntervals = inferred.scaleIntervals;

    // Reset clips to match newBars, then apply any custom clip arrangement
    state.clips = defaultClips(newBars);
    for (const ct of state.customTracks || []) {
      state.clips[ct.id] = new Array(newBars).fill(true);
    }
    if (spec.clips && typeof spec.clips === "object") {
      for (const [trId, arr] of Object.entries(spec.clips)) {
        if (state.clips[trId] && Array.isArray(arr)) {
          state.clips[trId] = Array.from({ length: newBars }, (_, i) => arr[i] !== false);
        }
      }
    }

    if (spec.drums && typeof spec.drums === "object") {
      for (const k of ["kick", "snare", "hat", "tom"]) {
        if (typeof spec.drums[k] === "string" && spec.drums[k].length === 16) state.drums[k] = spec.drums[k];
      }
    }
    if (Array.isArray(spec.bassSteps) && spec.bassSteps.length >= 4) {
      state.bassSteps = Array.from({ length: 16 }, (_, i) => {
        const v = spec.bassSteps[i % spec.bassSteps.length];
        return (typeof v === "number" && v >= 0) ? clamp(Math.round(v), 0, 24) : -1;
      });
    }
    if (typeof spec.arpStyle === "string" && ARP_STYLES[spec.arpStyle]) {
      state.arpStyle = spec.arpStyle;
      state.arpDiv = ARP_STYLES[spec.arpStyle].div;
      state.arpPattern = [...ARP_STYLES[spec.arpStyle].pattern];
    }
    if (Array.isArray(spec.arpPattern) && spec.arpPattern.length >= 4) {
      state.arpPattern = spec.arpPattern.slice(0, 16).map((v) => (v < 0 ? -1 : clamp(Math.round(v), 0, 4)));
      if (typeof spec.arpDiv === "number") state.arpDiv = clamp(Math.round(spec.arpDiv), 1, 4);
    }
    if (Array.isArray(spec.leadPhrase)) {
      state.leadPhrase = normalizeLeadNotes(spec.leadPhrase, 0, newBars);
    } else if (spec.clearLead === true) {
      state.leadPhrase = [];
    }

    if (spec.instruments && typeof spec.instruments === "object") {
      for (const [trId, instId] of Object.entries(spec.instruments)) {
        if (!state.tracks[trId]) continue;
        if (trId === "drums") {
          state.tracks.drums.instrument = normalizeDrumKit(instId);
        } else if (INST_BY_ID.has(instId)) {
          state.tracks[trId].instrument = instId;
        }
      }
    }
    if (ctx) loadActiveSamples();
    if (spec.fx && typeof spec.fx === "object") {
      for (const k of ["gatedReverb", "chorus", "tapeWarmth", "delayMix", "reverbMix", "masterCutoffHz"]) {
        if (typeof spec.fx[k] === "number" && Number.isFinite(spec.fx[k])) {
          state.fx[k] = k === "masterCutoffHz" ? clamp(spec.fx[k], 500, 18000) : clamp(spec.fx[k], 0, 1);
        }
      }
    }

    currentStep128 = currentStep128 % (newBars * 16);
    displayStep128 = currentStep128;
    if (ctx) applyAllAudioParams(false);
    if (spec.autoplay === true && !playing) start();
    else notify();
    return getSnapshot();
  }

  // Add a new section (+8 bars by default, up to 64 bars total: Parts A, B, C, D, E, F, G, H!)
  function addSection({ bars = 8, name, chords, copyLast = true } = {}) {
    if (state.bars >= MAX_BARS) {
      throw new Error(`Maximum song length (${MAX_BARS} bars) reached.`);
    }
    const prevBars = state.bars;
    const addLen = clamp(Math.round(bars), 2, MAX_BARS - prevBars);
    const totalBars = prevBars + addLen;
    if (!Array.isArray(state.sections) || !state.sections.length) {
      state.sections = buildDefaultSections(prevBars, state.sectionSplitBar);
    }
    const lastSec = state.sections[state.sections.length - 1];
    const lastChords = state.chords.slice(lastSec.startBar, lastSec.startBar + lastSec.bars);
    const addChords = Array.isArray(chords) && chords.length >= 1
      ? Array.from({ length: addLen }, (_, i) => String(chords[i % chords.length]).trim())
      : Array.from({ length: addLen }, (_, i) => (copyLast && lastChords.length ? lastChords[i % lastChords.length] : "Dm7"));

    const secName = (typeof name === "string" && name.trim())
      ? name.trim().slice(0, 14)
      : (SECTION_LETTERS[state.sections.length] || `P${state.sections.length + 1}`);

    state.bars = totalBars;
    state.chords = [...state.chords, ...addChords];
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    state.sections.push({ name: secName, startBar: prevBars, bars: addLen });
    state.sectionSplitBar = state.sections[1]?.startBar || 0;

    const allTrackIds = [...TRACK_META.map((t) => t.id), ...(state.customTracks || []).map((t) => t.id)];
    for (const id of allTrackIds) {
      const prev = (state.clips[id] || []).slice(0, prevBars);
      while (prev.length < prevBars) prev.push(true);
      const srcSlice = prev.slice(lastSec.startBar, lastSec.startBar + lastSec.bars);
      const nextClips = Array.from({ length: addLen }, (_, i) => (copyLast && srcSlice.length ? srcSlice[i % srcSlice.length] : true));
      state.clips[id] = [...prev, ...nextClips];
    }

    notify();
    return getSnapshot();
  }

  function removeLastSection() {
    if (!Array.isArray(state.sections) || state.sections.length <= 1) {
      if (state.bars <= 8) return getSnapshot();
      const target = Math.max(4, state.bars - 8);
      state.bars = target;
      state.sections = buildDefaultSections(target, 0);
    } else {
      const popped = state.sections.pop();
      state.bars = Math.max(4, popped.startBar);
    }
    state.sectionSplitBar = state.sections[1]?.startBar || 0;
    state.chords = state.chords.slice(0, state.bars);
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    for (const id of Object.keys(state.clips)) {
      state.clips[id] = (state.clips[id] || []).slice(0, state.bars);
    }
    state.leadPhrase = state.leadPhrase.filter((n) => n.bar < state.bars);
    for (const ct of state.customTracks || []) {
      ct.notes = ct.notes.filter((n) => n.bar < state.bars);
    }
    if (currentStep128 >= state.bars * 16) {
      currentStep128 = 0;
      displayStep128 = 0;
    }
    notify();
    return getSnapshot();
  }

  // Extend the current song by APPENDING a new section (Part B, C, D... up to 64 bars!) or replacing a section!
  function extendSection(spec = {}) {
    const newChords = Array.isArray(spec.chords) && spec.chords.length >= 2
      ? spec.chords.map((c) => String(c).trim())
      : ["Bbmaj7", "Bbmaj7", "C", "C", "Dm9", "Fmaj7", "Gm7", "A7sus4"];

    if (!Array.isArray(state.sections) || !state.sections.length) {
      state.sections = buildDefaultSections(state.bars, state.sectionSplitBar);
    }

    let baseLen = state.bars;
    let replacing = false;
    if (typeof spec.startBar === "number" && Number.isFinite(spec.startBar)) {
      baseLen = clamp(Math.round(spec.startBar), 0, Math.max(0, state.bars));
      replacing = baseLen < state.bars;
    } else if (spec.replaceLast === true && state.sections.length > 1) {
      baseLen = state.sections[state.sections.length - 1].startBar;
      replacing = true;
    }

    const remaining = MAX_BARS - baseLen;
    if (remaining < 2) {
      throw new Error(`Song is already at maximum length (${MAX_BARS} bars). Pass replaceLast: true or startBar to overwrite a section.`);
    }
    const addLen = clamp(newChords.length, 2, Math.min(16, remaining));
    const endBar = baseLen + addLen;
    const totalBars = Math.max(replacing ? endBar : baseLen + addLen, replacing ? state.bars : endBar);
    const finalBars = clamp(spec.replaceLast ? endBar : totalBars, 4, MAX_BARS);

    const nextChords = Array.from({ length: finalBars }, (_, i) => {
      if (i >= baseLen && i < endBar) return newChords[(i - baseLen) % newChords.length];
      return state.chords[i] || state.chords[i % state.chords.length] || "Dm7";
    });
    state.bars = finalBars;
    state.chords = nextChords;
    parsedChords = state.chords.map((c) => parseChordSymbol(c));

    // Update section markers
    const keepSections = state.sections.filter((s) => s.startBar < baseLen);
    const secName = (typeof spec.name === "string" && spec.name.trim())
      ? spec.name.trim().slice(0, 14)
      : (SECTION_LETTERS[keepSections.length] || `P${keepSections.length + 1}`);
    keepSections.push({ name: secName, startBar: baseLen, bars: addLen });
    const afterSections = state.sections.filter((s) => s.startBar >= endBar && s.startBar < finalBars);
    state.sections = [...keepSections, ...afterSections];
    state.sectionSplitBar = state.sections[1]?.startBar || 0;

    // Preserve previous clips, apply new section clips (base + custom tracks!)
    const allTrackIds = [...TRACK_META.map((t) => t.id), ...(state.customTracks || []).map((t) => t.id)];
    for (const id of allTrackIds) {
      const prev = state.clips[id] || [];
      const arr = Array.from({ length: finalBars }, (_, i) => {
        if (i >= baseLen && i < endBar) {
          const rel = i - baseLen;
          if (spec.clips?.[id] && spec.clips[id][rel] !== undefined) return spec.clips[id][rel] !== false;
          return true;
        }
        return prev[i] !== false;
      });
      state.clips[id] = arr;
    }

    // Preserve lead notes outside [baseLen, endBar), add new section lead notes (bar indices relative to baseLen!)
    const keepLead = state.leadPhrase.filter((n) => n.bar < baseLen || (n.bar >= endBar && n.bar < finalBars));
    const addNotes = Array.isArray(spec.leadPhrase)
      ? normalizeLeadNotes(
          spec.leadPhrase.map((n) => ({
            ...n,
            bar: (n.bar ?? 0) >= baseLen ? (n.bar ?? 0) : (n.bar ?? 0) + baseLen,
          })),
          0,
          finalBars
        )
      : [];
    state.leadPhrase = [...keepLead, ...addNotes].sort((a, b) => (a.bar - b.bar) || (a.step - b.step));

    // Optional customNotes map: { track_1: [{ bar: 0..addLen-1, step, note, dur }] }
    if (spec.customNotes && typeof spec.customNotes === "object") {
      for (const [trId, rawList] of Object.entries(spec.customNotes)) {
        const ct = (state.customTracks || []).find((t) => t.id === trId);
        if (!ct || !Array.isArray(rawList)) continue;
        const keepCt = ct.notes.filter((n) => n.bar < baseLen || (n.bar >= endBar && n.bar < finalBars));
        const addCt = normalizeLeadNotes(
          rawList.map((n) => ({ ...n, bar: (n.bar ?? 0) >= baseLen ? (n.bar ?? 0) : (n.bar ?? 0) + baseLen })),
          0,
          finalBars
        );
        ct.notes = [...keepCt, ...addCt].sort((a, b) => (a.bar - b.bar) || (a.step - b.step));
      }
    }

    if (spec.jumpToNewSection !== false) {
      seekBar(baseLen);
    }
    if (spec.autoplay === true && !playing) start();
    else notify();
    return getSnapshot();
  }

  function triggerFill(steps = 4) {
    ensureContext();
    fillCountdown = clamp(Math.round(steps), 2, 8);
    if (!playing && ctx) {
      const now = ctx.currentTime + 0.02;
      const stepDur = 60 / clamp(state.bpm, 65, 160) / 4;
      const pitches = [220, 178, 142, 112];
      for (let i = 0; i < 4; i++) triggerTom(now + i * stepDur, pitches[i], 0.72);
      triggerSnare(now + 4 * stepDur, 0.82);
      trackPeaks.drums = 0.95;
    }
    notify();
    return { queuedSteps: fillCountdown };
  }

  function playJamNote(normX = 0.5, normY = 0.5) {
    const ints = state.scaleIntervals || [0, 2, 3, 5, 7, 8, 10, 12];
    const idx = clamp(Math.floor(clamp(normX, 0, 0.999) * ints.length), 0, ints.length - 1);
    const midi = (state.scaleRoot || 50) + 12 + ints[idx];
    const vel = clamp(0.42 + (1 - clamp(normY, 0, 1)) * 0.42, 0.35, 0.85);
    return playPreviewNote(midi, "lead", vel);
  }

  async function auditionTrack(trackId) {
    ensureContext();
    const tr = state.tracks[trackId];
    if (!tr) return;
    if (trackId === "drums") {
      await Promise.race([ensureDrumKitLoaded(tr.instrument), new Promise((r) => setTimeout(r, 350))]);
      const now = ctx.currentTime + 0.01;
      triggerKick(now, 0.90);
      triggerSnare(now + 0.18, 0.84);
      trackPeaks.drums = 0.92;
      return;
    }
    await Promise.race([ensureInstrumentLoaded(tr.instrument), new Promise((r) => setTimeout(r, 350))]);
    const midi = trackId === "bass" ? 45 : (state.scaleRoot || 50) + 12;
    playPreviewNote(midi, trackId, 0.78);
  }

  function playPreviewNote(midi, trackId = "lead", vel = 0.72) {
    ensureContext();
    const now = ctx.currentTime + 0.004;
    if (trackId === "drums") {
      if (midi <= 40) triggerKick(now, 0.9);
      else if (midi <= 45) triggerSnare(now, 0.85);
      else if (midi <= 50) triggerHat(now, 0.35, false);
      else triggerTom(now, 175, 0.75);
      trackPeaks.drums = 0.92;
      return { midi, note: midiToName(midi), freq: Math.round(midiToFreq(midi)) };
    }
    const strip = strips[trackId] || strips.lead;
    const inst = state.tracks[trackId]?.instrument || "epiano";
    if (mode === "retro") {
      playChipVoice(strip, midi, now, 0.40, vel * 0.72, trackId === "bass" ? "triangle" : "square");
    } else {
      const role = trackId === "bass" ? "bass" : trackId === "pads" ? "pads" : "lead";
      playInstrumentVoice(strip, inst, midi, now, trackId === "pads" ? 0.90 : 0.48, vel, role);
    }
    if (trackPeaks[trackId] !== undefined) trackPeaks[trackId] = Math.max(trackPeaks[trackId], vel);
    return { midi, note: midiToName(midi), freq: Math.round(midiToFreq(midi)) };
  }

  // --- Direct DAW Live-Editing Methods ---
  function toggleClip(trackId, barIdx) {
    if (!state.clips[trackId]) return false;
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.clips[trackId][b] = !state.clips[trackId][b];
    notify();
    return state.clips[trackId][b];
  }

  function toggleDrumStep(row, stepIdx) {
    if (!["kick", "snare", "hat", "tom"].includes(row)) return;
    const i = clamp(Math.round(stepIdx), 0, 15);
    const cur = (state.drums[row] || "................").padEnd(16, ".");
    const ch = cur[i] === "x" ? "." : "x";
    state.drums[row] = cur.slice(0, i) + ch + cur.slice(i + 1);
    if (ch === "x" && !playing) {
      ensureContext();
      const now = ctx.currentTime + 0.005;
      if (row === "kick") triggerKick(now, 0.85);
      else if (row === "snare") triggerSnare(now, 0.82);
      else if (row === "hat") triggerHat(now, 0.30, false);
      else triggerTom(now, 165, 0.72);
    }
    notify();
    return state.drums[row];
  }

  function setBassStep(stepIdx, semitoneOffset) {
    const i = clamp(Math.round(stepIdx), 0, 15);
    if (!Array.isArray(state.bassSteps) || state.bassSteps.length < 16) {
      state.bassSteps = new Array(16).fill(-1);
    }
    if (semitoneOffset === undefined) {
      const cycle = [-1, 0, 7, 12];
      const cur = state.bassSteps[i];
      state.bassSteps[i] = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
    } else {
      state.bassSteps[i] = semitoneOffset < 0 ? -1 : clamp(Math.round(semitoneOffset), 0, 24);
    }
    if (state.bassSteps[i] >= 0 && !playing) {
      const ch = parsedChords[0] || parseChordSymbol("Dm7");
      playPreviewNote(ch.bass + state.bassSteps[i], "bass", 0.65);
    }
    notify();
    return [...state.bassSteps];
  }

  function setArpStep(stepIdx, degree) {
    const len = state.arpPattern?.length || 8;
    const i = clamp(Math.round(stepIdx), 0, len - 1);
    if (degree === undefined) {
      const cycle = [-1, 0, 1, 2, 3, 4];
      const cur = state.arpPattern[i] ?? -1;
      state.arpPattern[i] = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
    } else {
      state.arpPattern[i] = degree < 0 ? -1 : clamp(Math.round(degree), 0, 4);
    }
    if (state.arpPattern[i] >= 0 && !playing) {
      const ch = parsedChords[0] || parseChordSymbol("Dm7");
      playPreviewNote(ch.arp[state.arpPattern[i] % ch.arp.length], "arp", 0.62);
    }
    notify();
    return [...state.arpPattern];
  }

  function toggleLeadNote(barIdx, stepIdx, midi, dur = 4) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    const s = clamp(Math.round(stepIdx), 0, 15);
    const m = clamp(Math.round(midi), 48, 96);
    const existIdx = state.leadPhrase.findIndex((n) => n.bar === b && n.step === s && n.midi === m);
    if (existIdx >= 0) {
      state.leadPhrase.splice(existIdx, 1);
    } else {
      state.leadPhrase = state.leadPhrase.filter((n) => !(n.bar === b && n.step === s));
      state.leadPhrase.push({ bar: b, step: s, midi: m, dur, vel: 0.74 });
      state.leadPhrase.sort((a, c) => (a.bar - c.bar) || (a.step - c.step));
      playPreviewNote(m, "lead", 0.66);
    }
    notify();
    return state.leadPhrase;
  }

  function clearLeadBar(barIdx) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.leadPhrase = state.leadPhrase.filter((n) => n.bar !== b);
    notify();
  }

  function setBarChord(barIdx, chordSymbol) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.chords[b] = String(chordSymbol || "Dm7").trim();
    if (state.clips.pads) state.clips.pads[b] = true;
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    notify();
    return [...state.chords];
  }

  function auditionChord(barIdx) {
    ensureContext();
    const ch = parsedChords[clamp(Math.round(barIdx), 0, parsedChords.length - 1)] || parsedChords[0];
    for (const m of ch.pad.slice(0, 4)) playPreviewNote(m, "pads", 0.45);
  }

  function getSnapshot() {
    const loopSeconds = Number(((state.bars * 4 * 60) / state.bpm).toFixed(2));
    return {
      presetId: state.id,
      stepId: state.stepId,
      worldId: state.worldId,
      irId: state.irId,
      playing,
      mode,
      bpm: state.bpm,
      swing: state.swing,
      bars: state.bars,
      maxBars: MAX_BARS,
      sectionSplitBar: state.sectionSplitBar || 0,
      sections: (state.sections || buildDefaultSections(state.bars, state.sectionSplitBar)).map((s) => ({ ...s })),
      loopSeconds,
      currentBar: Math.floor(displayStep128 / 16) + 1,
      currentStep: (displayStep128 % 16) + 1,
      currentChord: state.chords[Math.floor(displayStep128 / 16) % state.chords.length],
      chords: [...state.chords],
      arpStyle: state.arpStyle,
      arpDiv: state.arpDiv,
      arpPattern: [...state.arpPattern],
      clips: Object.fromEntries(Object.entries(state.clips).map(([k, v]) => [k, [...v]])),
      drums: { ...state.drums },
      bassSteps: [...state.bassSteps],
      leadPhrase: state.leadPhrase.map((n) => ({ ...n, note: midiToName(n.midi) })),
      customTracks: (state.customTracks || []).map((ct) => ({
        id: ct.id,
        name: ct.name,
        color: ct.color,
        instrument: state.tracks[ct.id]?.instrument || ct.instrument,
        notes: ct.notes.map((n) => ({ ...n, note: midiToName(n.midi) })),
      })),
      scaleRoot: state.scaleRoot,
      scaleIntervals: [...state.scaleIntervals],
      tracks: Object.fromEntries(Object.entries(state.tracks).map(([k, v]) => [k, { ...v }])),
      fx: { ...state.fx },
      samplesLoaded: samplesLoadedCount,
      samplesTotal: samplesTotalCount,
      instrumentsTotal: INSTRUMENTS.length,
      drumKitsTotal: DRUM_KITS.length,
      audioState: ctx ? ctx.state : "idle",
    };
  }

  function getTelemetry(dt = 0.016) {
    const decay = Math.exp(-dt * 7.5);
    for (const k of Object.keys(trackPeaks)) trackPeaks[k] *= decay;
    let rms = 0;
    if (analyser && playing) {
      analyser.getFloatTimeDomainData(waveData);
      analyser.getByteFrequencyData(freqData);
      let s = 0;
      for (let i = 0; i < waveData.length; i++) s += waveData[i] * waveData[i];
      rms = Math.sqrt(s / waveData.length);
    } else {
      freqData.fill(0);
    }
    return {
      playing,
      step128: displayStep128,
      bar: Math.floor(displayStep128 / 16) + 1,
      step: (displayStep128 % 16) + 1,
      totalSteps: state.bars * 16,
      chord: state.chords[Math.floor(displayStep128 / 16) % state.chords.length],
      peaks: { ...trackPeaks },
      waveData,
      freqData,
      rms,
    };
  }

  function setWorldIr(irId) {
    state.irId = irId;
    if (ctx) loadIr(irId);
    notify();
  }

  return {
    ensureContext,
    start,
    stop,
    seekBar,
    togglePlay,
    loadPreset,
    setTrack,
    setFx,
    setMode,
    setWorldIr,
    remixPattern,
    composeSong,
    extendSection,
    addSection,
    removeLastSection,
    setMelody,
    setArrangement,
    triggerFill,
    playJamNote,
    playPreviewNote,
    auditionTrack,
    ensureInstrumentLoaded,
    ensureDrumKitLoaded,
    toggleClip,
    toggleDrumStep,
    setBassStep,
    setArpStep,
    toggleLeadNote,
    clearLeadBar,
    toggleCustomNote,
    clearCustomBar,
    addTrack,
    removeTrack,
    newSong,
    setBarChord,
    auditionChord,
    getSnapshot,
    getTelemetry,
    get isPlaying() { return playing; },
    get mode() { return mode; },
    get state() { return state; },
  };
}
