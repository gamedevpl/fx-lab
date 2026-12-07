// FX Lab #39 (Music Lab) — Multi-Sample + 80s Analog DSP + 8-Bit Chip WebAudio Music Engine.
// Zero external dependencies. Zero audio export.
// Signal chain:
//   5 Stems (Drums, Bass, Pads, Arp, Lead) -> per-track LPF, Stereo Panner, Fader (Mute/Solo)
//   Parallel Sends: True 80s Gated Reverb (snare/toms) + Juno Stereo Chorus + Tempo-Synced
//                   Dotted-8th Ping-Pong Tape Delay + Stereo Hall IR Convolver
//   Master Bus: DC-Blocker -> Master LPF -> Parallel 4x Tanh Tape Warmth -> Glue Compressor ->
//               Brickwall Limiter -> AnalyserNode -> Destination

import { makeSoftClipCurve, synthImpulseResponse } from "../../src/audio-utils.js";
import {
  MUSIC_PRESETS,
  TRACK_META,
  INSTRUMENTS,
  CHORD_MOODS,
  ARP_STYLES,
  noteToMidi,
  midiToFreq,
  parseChordSymbol,
} from "./presets.js";

const PACK_BASE = new URL("../../audio-pack/", import.meta.url).href;
const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export function midiToName(midi) {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function deepClonePreset(preset) {
  return {
    id: preset.id,
    stepId: preset.stepId,
    worldId: preset.worldId,
    irId: preset.irId,
    accent: preset.accent,
    bpm: preset.bpm,
    swing: preset.swing,
    bars: preset.bars || 8,
    scaleRoot: preset.scaleRoot,
    scaleIntervals: [...preset.scaleIntervals],
    chords: [...preset.chords],
    arpStyle: preset.arpStyle,
    drums: { ...preset.drums },
    bassSteps: [...preset.bassSteps],
    leadPhrase: preset.leadPhrase.map((n) => ({ ...n })),
    tracks: Object.fromEntries(
      Object.entries(preset.tracks).map(([k, v]) => [k, { ...v }])
    ),
    fx: { ...preset.fx },
  };
}

// Procedural 80s Gated Reverb impulse: explosive dense hall burst for ~185 ms, then razor-sharp 35 ms gate slam!
function buildGatedReverbIR(ctx) {
  const sr = ctx.sampleRate;
  const dur = 0.255;
  const len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 19840808;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const lpA = Math.exp(-2 * Math.PI * 4400 / sr);
  const hpA = Math.exp(-2 * Math.PI * 240 / sr);

  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0, hp = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const preDelay = t < 0.012 ? t / 0.012 : 1.0;
      // Flat thick 80s body until 0.185 s, then sharp studio gate cutoff
      let gate = 1.0;
      if (t > 0.185) {
        const u = clamp((t - 0.185) / 0.055, 0, 1);
        gate = Math.pow(1 - u, 3.2);
      }
      const n = (rand() + rand() + rand()) * 0.333;
      lp = (1 - lpA) * n + lpA * lp;
      hp = hpA * (hp + lp - prev);
      prev = lp;
      d[i] = hp * preDelay * gate * 0.52;
    }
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
  let sampleBuffers = new Map(); // instrumentId -> [{ midi, buffer }]
  let irBuffers = new Map();     // irId -> AudioBuffer
  let samplesLoading = false;
  let samplesLoadedCount = 0;
  let samplesTotalCount = 28;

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
  let chorusWetL = null;
  let chorusWetR = null;
  let chorusLfoL = null;
  let chorusLfoR = null;
  let chorusReturn = null;

  let delayBus = null;
  let delayL = null;
  let delayR = null;
  let delayFbL = null;
  let delayFbR = null;
  let delayToneL = null;
  let delayToneR = null;
  let delayReturn = null;

  // 5 track strips
  const strips = {};

  // Live musical state
  let state = deepClonePreset(MUSIC_PRESETS[0]);
  let parsedChords = state.chords.map((c) => parseChordSymbol(c));
  let mode = "analog"; // "analog" | "retro"
  let splitMix = 1.0;  // 0 = pure retro, 1 = pure analog (used in A|B split preview)
  let playing = false;
  let schedulerTimer = null;
  let nextNoteTime = 0;
  let currentStep128 = 0;
  let displayStep128 = 0;
  let fillCountdown = 0; // remaining 16th steps of on-demand drum fill
  let lastIrId = "";

  // Live VU peaks per track (decayed in getTelemetry)
  const trackPeaks = { drums: 0, bass: 0, pads: 0, arp: 0, lead: 0 };
  let activeVoices = 0;
  const MAX_VOICES = 40;

  function ensureContext() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    noiseBuf = buildNoiseBuffer(ctx, 1.5);

    // Master Chain
    masterIn = ctx.createGain();
    masterIn.gain.value = 0.82;

    const dcBlock = ctx.createBiquadFilter();
    dcBlock.type = "highpass";
    dcBlock.frequency.value = 28;
    dcBlock.Q.value = 0.707;

    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = state.fx.masterCutoffHz || 14500;
    masterFilter.Q.value = 0.7;

    // Parallel 4x oversampled tanh Tape Warmth
    satDry = ctx.createGain();
    satWet = ctx.createGain();
    satPre = ctx.createGain();
    satShaper = ctx.createWaveShaper();
    satShaper.curve = makeSoftClipCurve(0.72, 2048);
    satShaper.oversample = "4x";
    satPre.gain.value = 1.55;

    glueComp = ctx.createDynamicsCompressor();
    glueComp.threshold.value = -14;
    glueComp.knee.value = 14;
    glueComp.ratio.value = 3.2;
    glueComp.attack.value = 0.012;
    glueComp.release.value = 0.16;

    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.0;
    limiter.knee.value = 2;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.06;

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.92;

    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    waveData = new Float32Array(analyser.fftSize);
    freqData = new Uint8Array(analyser.frequencyBinCount);

    masterIn.connect(dcBlock);
    dcBlock.connect(masterFilter);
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

    // 1. Stereo Hall IR Reverb Bus
    reverbBus = ctx.createGain();
    reverbConv = ctx.createConvolver();
    reverbConv.normalize = false;
    reverbConv.buffer = synthImpulseResponse(ctx, "hall");
    const revHp = ctx.createBiquadFilter();
    revHp.type = "highpass";
    revHp.frequency.value = 180;
    const revLp = ctx.createBiquadFilter();
    revLp.type = "lowpass";
    revLp.frequency.value = 5200;
    reverbReturn = ctx.createGain();
    reverbBus.connect(revHp);
    revHp.connect(reverbConv);
    reverbConv.connect(revLp);
    revLp.connect(reverbReturn);
    reverbReturn.connect(masterIn);

    // 2. True 80s Gated Reverb Bus (snare + toms)
    gatedBus = ctx.createGain();
    gatedConv = ctx.createConvolver();
    gatedConv.normalize = false;
    gatedConv.buffer = buildGatedReverbIR(ctx);
    const gateTone = ctx.createBiquadFilter();
    gateTone.type = "peaking";
    gateTone.frequency.value = 2100;
    gateTone.Q.value = 1.1;
    gateTone.gain.value = 3.5;
    gatedReturn = ctx.createGain();
    gatedBus.connect(gatedConv);
    gatedConv.connect(gateTone);
    gateTone.connect(gatedReturn);
    gatedReturn.connect(masterIn);

    // 3. Juno-106 Stereo Chorus Bus
    chorusBus = ctx.createGain();
    chorusDelayL = ctx.createDelay(0.05);
    chorusDelayR = ctx.createDelay(0.05);
    chorusDelayL.delayTime.value = 0.012;
    chorusDelayR.delayTime.value = 0.017;
    chorusLfoL = ctx.createOscillator();
    chorusLfoR = ctx.createOscillator();
    chorusLfoL.type = "sine";
    chorusLfoR.type = "sine";
    chorusLfoL.frequency.value = 0.42;
    chorusLfoR.frequency.value = 0.49;
    const lfoGainL = ctx.createGain();
    const lfoGainR = ctx.createGain();
    lfoGainL.gain.value = 0.0026;
    lfoGainR.gain.value = 0.0028;
    chorusLfoL.connect(lfoGainL);
    chorusLfoR.connect(lfoGainR);
    lfoGainL.connect(chorusDelayL.delayTime);
    lfoGainR.connect(chorusDelayR.delayTime);
    chorusLfoL.start();
    chorusLfoR.start();

    const chPanL = ctx.createStereoPanner();
    const chPanR = ctx.createStereoPanner();
    chPanL.pan.value = -0.82;
    chPanR.pan.value = 0.82;
    chorusWetL = ctx.createGain();
    chorusWetR = ctx.createGain();
    chorusReturn = ctx.createGain();
    chorusBus.connect(chorusDelayL);
    chorusBus.connect(chorusDelayR);
    chorusDelayL.connect(chorusWetL);
    chorusDelayR.connect(chorusWetR);
    chorusWetL.connect(chPanL);
    chorusWetR.connect(chPanR);
    chPanL.connect(chorusReturn);
    chPanR.connect(chorusReturn);
    chorusReturn.connect(masterIn);

    // 4. Tempo-Synced Dotted-8th Stereo Ping-Pong Tape Delay
    delayBus = ctx.createGain();
    delayL = ctx.createDelay(1.6);
    delayR = ctx.createDelay(1.6);
    delayFbL = ctx.createGain();
    delayFbR = ctx.createGain();
    delayFbL.gain.value = 0.44;
    delayFbR.gain.value = 0.40;
    delayToneL = ctx.createBiquadFilter();
    delayToneR = ctx.createBiquadFilter();
    delayToneL.type = "lowpass";
    delayToneR.type = "lowpass";
    delayToneL.frequency.value = 2650;
    delayToneR.frequency.value = 2400;
    const dPanL = ctx.createStereoPanner();
    const dPanR = ctx.createStereoPanner();
    dPanL.pan.value = -0.74;
    dPanR.pan.value = 0.74;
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

    // 5 Track Strips
    for (const meta of TRACK_META) {
      const id = meta.id;
      const input = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = id === "bass" ? 1.4 : 0.75;
      const panner = ctx.createStereoPanner();
      const sidechain = ctx.createGain();
      sidechain.gain.value = 1.0;
      const fader = ctx.createGain();
      const revSend = ctx.createGain();
      const delSend = ctx.createGain();
      const chSend = ctx.createGain();

      input.connect(filter);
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

      strips[id] = { input, filter, panner, sidechain, fader, revSend, delSend, chSend };
    }

    applyAllAudioParams(true);
    loadSamples();
    loadIr(state.irId);
    return ctx;
  }

  async function loadSamples() {
    if (samplesLoading || !ctx) return;
    samplesLoading = true;
    try {
      const resp = await fetch(`${PACK_BASE}instruments/manifest.json`);
      if (!resp.ok) return;
      const entries = await resp.json();
      samplesTotalCount = entries.length;
      const localCtx = ctx;
      await Promise.all(
        entries.map(async (item) => {
          try {
            const r = await fetch(`${PACK_BASE}${item.path}`);
            if (!r.ok) return;
            const ab = await r.arrayBuffer();
            const audioBuf = await localCtx.decodeAudioData(ab);
            const midi = noteToMidi(item.note);
            if (!sampleBuffers.has(item.instrument)) sampleBuffers.set(item.instrument, []);
            sampleBuffers.get(item.instrument).push({ midi, buffer: audioBuf });
            samplesLoadedCount++;
          } catch {}
        })
      );
      for (const arr of sampleBuffers.values()) {
        arr.sort((a, b) => a.midi - b.midi);
      }
      notify();
    } catch {}
  }

  async function loadIr(irId) {
    if (!ctx || !irId || irId === lastIrId) return;
    lastIrId = irId;
    if (irBuffers.has(irId)) {
      reverbConv.buffer = irBuffers.get(irId);
      return;
    }
    try {
      const resp = await fetch(`${PACK_BASE}ir/${irId}.wav`);
      if (resp.ok) {
        const ab = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(ab);
        irBuffers.set(irId, decoded);
        if (lastIrId === irId && reverbConv) reverbConv.buffer = decoded;
        return;
      }
    } catch {}
    const kind = irId.includes("cave") ? "cave" : irId.includes("small") ? "small" : "hall";
    const fallback = synthImpulseResponse(ctx, kind);
    irBuffers.set(irId, fallback);
    if (lastIrId === irId && reverbConv) reverbConv.buffer = fallback;
  }

  function applyAllAudioParams(immediate = false) {
    if (!ctx) return;
    const now = ctx.currentTime;
    const tau = immediate ? 0.002 : 0.025;
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    const isRetro = mode === "retro";

    for (const meta of TRACK_META) {
      const id = meta.id;
      const tr = state.tracks[id];
      const st = strips[id];
      if (!tr || !st) continue;
      const audible = !tr.mute && (!anySolo || tr.solo);
      const gain = audible ? clamp(tr.volume, 0, 1.25) : 0.0;
      st.fader.gain.setTargetAtTime(gain, now, tau);
      st.panner.pan.setTargetAtTime(clamp(tr.pan || 0, -1, 1), now, tau);
      st.filter.frequency.setTargetAtTime(
        isRetro ? Math.max(5200, tr.cutoffHz || 8000) : clamp(tr.cutoffHz || 6000, 180, 18000),
        now,
        tau
      );
      st.revSend.gain.setTargetAtTime(isRetro ? (tr.reverb || 0) * 0.14 : (tr.reverb || 0) * 0.9, now, tau);
      st.delSend.gain.setTargetAtTime(isRetro ? (tr.delay || 0) * 0.12 : (tr.delay || 0) * 0.85, now, tau);
      const chAmt = (id === "pads" || id === "lead") && !isRetro ? (id === "pads" ? 0.85 : 0.42) : 0.0;
      st.chSend.gain.setTargetAtTime(chAmt, now, tau);
    }

    const fx = state.fx;
    const warmth = isRetro ? 0.0 : clamp(fx.tapeWarmth ?? 0.32, 0, 1);
    satDry.gain.setTargetAtTime(1.0 - warmth * 0.55, now, tau);
    satWet.gain.setTargetAtTime(warmth * 0.72, now, tau);
    masterFilter.frequency.setTargetAtTime(
      isRetro ? 11500 : clamp(fx.masterCutoffHz ?? 14500, 500, 18000),
      now,
      tau
    );
    reverbReturn.gain.setTargetAtTime(isRetro ? 0.10 : clamp(fx.reverbMix ?? 0.45, 0, 1) * 0.95, now, tau);
    gatedReturn.gain.setTargetAtTime(isRetro ? 0.0 : clamp(fx.gatedReverb ?? 0.75, 0, 1) * 0.95, now, tau);
    chorusReturn.gain.setTargetAtTime(isRetro ? 0.0 : clamp(fx.chorus ?? 0.65, 0, 1) * 0.62, now, tau);
    delayReturn.gain.setTargetAtTime(isRetro ? 0.08 : clamp(fx.delayMix ?? 0.42, 0, 1) * 0.78, now, tau);

    // Sync dotted-8th ping-pong delay to current BPM!
    const beatSec = 60 / clamp(state.bpm || 100, 65, 160);
    const dotted8 = clamp(beatSec * 0.75, 0.14, 1.2);
    delayL.delayTime.setTargetAtTime(dotted8, now, 0.06);
    delayR.delayTime.setTargetAtTime(dotted8 * 0.985, now, 0.06); // subtle analog spread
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
    const rel = env.release ?? 0.35;
    const peak = clamp(vel, 0.02, 1.0);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + atk);
    const holdEnd = time + Math.max(atk + 0.02, dur);
    g.gain.setValueAtTime(peak * (env.sustain ?? 0.85), holdEnd);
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

  // Warm analog synth voice (layered with samples or used as immediate fallback before OGG decode completes)
  function playAnalogVoice(strip, midi, time, dur, vel, opts = {}) {
    if (activeVoices >= MAX_VOICES) return;
    const freq = midiToFreq(midi);
    const detuneList = opts.detune || [-7, 7];
    const oscType = opts.type || "sawtooth";
    const atk = opts.attack ?? 0.02;
    const rel = opts.release ?? 0.32;

    const voiceFilter = ctx.createBiquadFilter();
    voiceFilter.type = "lowpass";
    voiceFilter.frequency.setValueAtTime(opts.cutoffStart ?? Math.min(4800, freq * 6), time);
    if (opts.cutoffEnd) {
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(120, opts.cutoffEnd), time + dur + rel * 0.5);
    }
    voiceFilter.Q.value = opts.q ?? 1.2;

    const g = ctx.createGain();
    const peak = clamp(vel / Math.sqrt(detuneList.length), 0.02, 0.75);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + atk);
    const holdEnd = time + Math.max(atk + 0.02, dur);
    g.gain.setValueAtTime(peak * 0.85, holdEnd);
    g.gain.exponentialRampToValueAtTime(0.0001, holdEnd + rel);

    voiceFilter.connect(g);
    g.connect(strip.input);

    detuneList.forEach((dtCents, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 && opts.subTriangle ? "triangle" : oscType;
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

  // Authentic 8-bit Chip Voice (NES square / triangle)
  function playChipVoice(strip, midi, time, dur, vel, wave = "square") {
    if (activeVoices >= MAX_VOICES) return;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(midiToFreq(midi), time);

    const g = ctx.createGain();
    const peak = clamp(vel * 0.34, 0.02, 0.42);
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

  // --- 80s LinnDrum / Simmons + 8-Bit Chip Drum Voices ---
  function triggerKick(time, vel = 0.95) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const osc = ctx.createOscillator();
    osc.type = isRetro ? "triangle" : "sine";
    osc.frequency.setValueAtTime(isRetro ? 165 : 148, time);
    osc.frequency.exponentialRampToValueAtTime(isRetro ? 46 : 44, time + (isRetro ? 0.09 : 0.13));

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.65 : 0.92), time + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, time + (isRetro ? 0.16 : 0.34));

    osc.connect(g);
    g.connect(strip.input);
    osc.start(time);
    osc.stop(time + 0.38);

    // Classic 80s synthwave sidechain pump on Bass & Pads when kick hits (keeps kick punchy & pads breathing!)
    if (!isRetro) {
      if (strips.bass?.sidechain) {
        const sc = strips.bass.sidechain.gain;
        sc.cancelScheduledValues(time);
        sc.setValueAtTime(1.0, time);
        sc.linearRampToValueAtTime(0.32, time + 0.012);
        sc.exponentialRampToValueAtTime(1.0, time + 0.16);
      }
      if (strips.pads?.sidechain) {
        const sc = strips.pads.sidechain.gain;
        sc.cancelScheduledValues(time);
        sc.setValueAtTime(1.0, time);
        sc.linearRampToValueAtTime(0.62, time + 0.016);
        sc.exponentialRampToValueAtTime(1.0, time + 0.24);
      }
    }

    if (!isRetro) {
      // Crisp 80s LinnDrum beater click
      const click = ctx.createBufferSource();
      click.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 2400;
      bp.Q.value = 1.4;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(vel * 0.28, time);
      cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
      click.connect(bp);
      bp.connect(cg);
      cg.connect(strip.input);
      click.start(time);
      click.stop(time + 0.025);
    }
  }

  function triggerSnare(time, vel = 0.9) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";

    // Noise snap
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = isRetro ? "bandpass" : "highpass";
    hp.frequency.value = isRetro ? 1800 : 950;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, time);
    ng.gain.linearRampToValueAtTime(vel * (isRetro ? 0.42 : 0.64), time + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.0001, time + (isRetro ? 0.11 : 0.21));
    noise.connect(hp);
    hp.connect(ng);
    ng.connect(strip.input);

    // Punchy 80s snare body tone (205 -> 135 Hz)
    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(215, time);
    body.frequency.exponentialRampToValueAtTime(132, time + 0.08);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(vel * 0.56, time);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);
    body.connect(bg);
    bg.connect(strip.input);

    // Feed True 80s Gated Reverb Bus (respecting drums mute/solo!)
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    const drumsOn = !state.tracks.drums.mute && (!anySolo || state.tracks.drums.solo);
    if (!isRetro && drumsOn && state.fx.gatedReverb > 0.01) {
      const gateSend = ctx.createGain();
      gateSend.gain.value = state.tracks.drums.volume * 0.92;
      ng.connect(gateSend);
      bg.connect(gateSend);
      gateSend.connect(gatedBus);
    }

    noise.start(time);
    noise.stop(time + 0.25);
    body.start(time);
    body.stop(time + 0.16);
  }

  function triggerHat(time, vel = 0.35, open = false) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = isRetro ? 5200 : 7400;
    const g = ctx.createGain();
    const dur = open ? 0.16 : 0.048;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.22 : 0.34), time + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    noise.connect(hp);
    hp.connect(g);
    g.connect(strip.input);
    noise.start(time);
    noise.stop(time + dur + 0.02);
  }

  function triggerTom(time, pitchHz = 180, vel = 0.8) {
    const strip = strips.drums;
    if (!strip) return;
    const isRetro = mode === "retro";
    const osc = ctx.createOscillator();
    osc.type = isRetro ? "triangle" : "sine";
    osc.frequency.setValueAtTime(pitchHz * 1.42, time);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.68, time + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * 0.72, time + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.26);
    osc.connect(g);
    g.connect(strip.input);

    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    const drumsOn = !state.tracks.drums.mute && (!anySolo || state.tracks.drums.solo);
    if (!isRetro && drumsOn && state.fx.gatedReverb > 0.01) {
      const gateSend = ctx.createGain();
      gateSend.gain.value = state.tracks.drums.volume * 0.72;
      g.connect(gateSend);
      gateSend.connect(gatedBus);
    }
    osc.start(time);
    osc.stop(time + 0.30);
  }

  function isTrackAudible(id) {
    const tr = state.tracks[id];
    if (!tr || tr.mute || tr.volume <= 0.005) return false;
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

    // Track energy hits for visualizers / 3D wave triggers
    let kickHit = false;
    let snareHit = false;
    let leadHit = false;

    // 1. DRUMS (including automatic bar-8 Simmons tom turnaround OR on-demand triggerFill!)
    const inAutoFill = bar === state.bars - 1 && step >= 12;
    const inManualFill = fillCountdown > 0;
    if (inManualFill) fillCountdown--;

    if (isTrackAudible("drums")) {
      if (inManualFill || inAutoFill) {
        const tomPitches = [250, 200, 155, 118];
        const fi = step % 4;
        if (fi === 0 || fi === 2) triggerSnare(time, 0.75);
        triggerTom(time, tomPitches[fi], 0.85);
        if (fi === 0) snareHit = true;
        trackPeaks.drums = Math.max(trackPeaks.drums, 0.95);
      } else {
        if (state.drums.kick?.[step] === "x") {
          triggerKick(time, step === 0 ? 1.0 : 0.88);
          kickHit = true;
          trackPeaks.drums = Math.max(trackPeaks.drums, 1.0);
        }
        if (state.drums.snare?.[step] === "x") {
          triggerSnare(time, 0.92);
          snareHit = true;
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.92);
        }
        if (state.drums.hat?.[step] === "x") {
          const isOffbeat8 = (step % 4) === 2;
          triggerHat(time, isOffbeat8 ? 0.42 : 0.24, isOffbeat8);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.48);
        }
        if (state.drums.tom?.[step] === "x") {
          triggerTom(time, 175, 0.78);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.75);
        }
      }
    }

    // 2. BASS
    const bassOff = state.bassSteps?.[step];
    if (typeof bassOff === "number" && bassOff >= 0 && isTrackAudible("bass")) {
      const midi = chord.bass + bassOff;
      const dur = stepDur * 1.65;
      if (isRetro) {
        playChipVoice(strips.bass, midi, time, dur, 0.85, "triangle");
      } else {
        const inst = state.tracks.bass.instrument || "synth_bass";
        const ok = playSampleVoice(strips.bass, inst, midi, time, dur, 0.72, { attack: 0.008, release: 0.14 });
        // Always add warm analog sub-layer so bass hits with real 80s chest punch
        playAnalogVoice(strips.bass, midi, time, dur * 0.92, ok ? 0.32 : 0.64, {
          type: "sawtooth",
          detune: [-4, 4],
          subTriangle: true,
          attack: 0.008,
          release: 0.12,
          cutoffStart: 1200,
          cutoffEnd: 480,
        });
      }
      trackPeaks.bass = Math.max(trackPeaks.bass, 0.84);
    }

    // 3. WARM ANALOG PADS (re-triggered smoothly on Beat 1 of each bar!)
    if (step === 0 && isTrackAudible("pads")) {
      const padNotes = chord.pad.slice(0, 4);
      const inst = state.tracks.pads.instrument || "pad_warm";
      for (let i = 0; i < padNotes.length; i++) {
        const m = padNotes[i];
        if (isRetro) {
          playChipVoice(strips.pads, m, time, barDur * 0.88, 0.36, "square");
        } else {
          const ok = playSampleVoice(strips.pads, inst, m, time, barDur * 0.96, 0.38, {
            attack: 0.24,
            release: 0.78,
            sustain: 0.88,
          });
          // Lush Juno detuned analog pad underneath
          playAnalogVoice(strips.pads, m, time, barDur * 0.95, ok ? 0.18 : 0.34, {
            type: "sawtooth",
            detune: [-9, 9],
            attack: 0.32,
            release: 0.85,
            cutoffStart: 2200,
            cutoffEnd: 1350,
            q: 0.9,
          });
        }
      }
      trackPeaks.pads = Math.max(trackPeaks.pads, 0.78);
    }

    // 4. ARPEGGIO (slow 80s stereo-delayed wave, driving 16th, sparse, or off)
    const arpSpec = ARP_STYLES[state.arpStyle] || ARP_STYLES.slow8;
    if (arpSpec && step % arpSpec.div === 0 && isTrackAudible("arp")) {
      const patIdx = Math.floor(step / arpSpec.div) % arpSpec.pattern.length;
      const chordDegree = arpSpec.pattern[patIdx];
      if (chordDegree >= 0) {
        const arpMidi = chord.arp[chordDegree % chord.arp.length];
        const dur = stepDur * arpSpec.div * arpSpec.gate;
        if (isRetro) {
          playChipVoice(strips.arp, arpMidi, time, dur, 0.52, "square");
        } else {
          const inst = state.tracks.arp.instrument || "epiano";
          const ok = playSampleVoice(strips.arp, inst, arpMidi, time, dur, 0.56, {
            attack: 0.008,
            release: 0.42,
            sustain: 0.72,
          });
          if (!ok) {
            playAnalogVoice(strips.arp, arpMidi, time, dur, 0.42, {
              type: "triangle",
              detune: [-5, 5],
              attack: 0.01,
              release: 0.32,
              cutoffStart: 3600,
              cutoffEnd: 1400,
            });
          }
        }
        trackPeaks.arp = Math.max(trackPeaks.arp, 0.72);
      }
    }

    // 5. LEAD MELODY
    if (isTrackAudible("lead") && Array.isArray(state.leadPhrase)) {
      for (const note of state.leadPhrase) {
        if (note.bar === bar && note.step === step) {
          const dur = stepDur * (note.dur || 4) * 0.92;
          const vel = note.vel ?? 0.76;
          if (isRetro) {
            playChipVoice(strips.lead, note.midi, time, dur, vel * 0.78, "square");
          } else {
            const inst = state.tracks.lead.instrument || "epiano";
            const ok = playSampleVoice(strips.lead, inst, note.midi, time, dur, vel * 0.72, {
              attack: 0.012,
              release: 0.52,
              sustain: 0.78,
            });
            playAnalogVoice(strips.lead, note.midi, time, dur * 0.9, ok ? vel * 0.22 : vel * 0.52, {
              type: "sawtooth",
              detune: [-6, 6],
              attack: 0.025,
              release: 0.45,
              cutoffStart: 4200,
              cutoffEnd: 1800,
            });
          }
          leadHit = true;
          trackPeaks.lead = Math.max(trackPeaks.lead, 0.88);
        }
      }
    }

    // Schedule synchronized visual callback closely aligned to audio time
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

  function togglePlay() {
    return playing ? stop(false) : start();
  }

  function loadPreset(presetIdOrIndex, { keepTransport = true } = {}) {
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
      loadIr(state.irId);
    }
    notify();
    return getSnapshot();
  }

  function setTrack(trackId, patch = {}) {
    const tr = state.tracks[trackId];
    if (!tr) throw new Error(`Unknown track "${trackId}". Valid: ${TRACK_META.map((t) => t.id).join(", ")}`);
    if (typeof patch.volume === "number" && Number.isFinite(patch.volume)) tr.volume = clamp(patch.volume, 0, 1.2);
    if (typeof patch.mute === "boolean") tr.mute = patch.mute;
    if (typeof patch.solo === "boolean") tr.solo = patch.solo;
    if (typeof patch.pan === "number" && Number.isFinite(patch.pan)) tr.pan = clamp(patch.pan, -1, 1);
    if (typeof patch.cutoffHz === "number" && Number.isFinite(patch.cutoffHz)) tr.cutoffHz = clamp(patch.cutoffHz, 180, 18000);
    if (typeof patch.reverb === "number" && Number.isFinite(patch.reverb)) tr.reverb = clamp(patch.reverb, 0, 1);
    if (typeof patch.delay === "number" && Number.isFinite(patch.delay)) tr.delay = clamp(patch.delay, 0, 1);
    if (typeof patch.instrument === "string" && trackId !== "drums") {
      const ok = INSTRUMENTS.some((i) => i.id === patch.instrument);
      if (ok) tr.instrument = patch.instrument;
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
      state.chords = [...CHORD_MOODS[patch.mood]];
      parsedChords = state.chords.map((c) => parseChordSymbol(c));
    }
    if (Array.isArray(patch.chords) && patch.chords.length >= 2) {
      const next = [];
      for (let i = 0; i < state.bars; i++) {
        next.push(String(patch.chords[i % patch.chords.length]));
      }
      state.chords = next;
      parsedChords = state.chords.map((c) => parseChordSymbol(c));
    }
    if (typeof patch.arpStyle === "string" && ARP_STYLES[patch.arpStyle]) {
      state.arpStyle = patch.arpStyle;
    }
    if (patch.drums && typeof patch.drums === "object") {
      for (const k of ["kick", "snare", "hat", "tom"]) {
        if (typeof patch.drums[k] === "string" && patch.drums[k].length === 16) {
          state.drums[k] = patch.drums[k];
        }
      }
    }
    if (typeof patch.drumIntensity === "string") {
      if (patch.drumIntensity === "minimal") {
        state.drums.kick = "x...............";
        state.drums.snare = "........x.......";
        state.drums.hat = "x...x...x...x...";
      } else if (patch.drumIntensity === "standard") {
        state.drums.kick = "x.......x..x....";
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
    return {
      chords: [...state.chords],
      arpStyle: state.arpStyle,
      drums: { ...state.drums },
    };
  }

  function triggerFill(steps = 4) {
    ensureContext();
    fillCountdown = clamp(Math.round(steps), 2, 8);
    // If paused, play an immediate mini 80s Simmons tom roll so the user hears feedback right away!
    if (!playing && ctx) {
      const now = ctx.currentTime + 0.02;
      const stepDur = 60 / clamp(state.bpm, 65, 160) / 4;
      const pitches = [250, 200, 155, 118];
      for (let i = 0; i < 4; i++) {
        triggerTom(now + i * stepDur, pitches[i], 0.85);
      }
      triggerSnare(now + 4 * stepDur, 0.9);
      trackPeaks.drums = 1.0;
    }
    notify();
    return { queuedSteps: fillCountdown };
  }

  function playJamNote(normX = 0.5, normY = 0.5) {
    const ints = state.scaleIntervals || [0, 2, 3, 5, 7, 8, 10, 12];
    const idx = clamp(Math.floor(clamp(normX, 0, 0.999) * ints.length), 0, ints.length - 1);
    const midi = (state.scaleRoot || 57) + 12 + ints[idx];
    const vel = clamp(0.42 + (1 - clamp(normY, 0, 1)) * 0.48, 0.35, 0.92);
    return playPreviewNote(midi, "lead", vel);
  }

  function playPreviewNote(midi, trackId = "lead", vel = 0.78) {
    ensureContext();
    const now = ctx.currentTime + 0.004;
    if (trackId === "drums") {
      if (midi <= 40) triggerKick(now, 0.95);
      else if (midi <= 45) triggerSnare(now, 0.92);
      else if (midi <= 50) triggerHat(now, 0.4, false);
      else triggerTom(now, 185, 0.85);
      trackPeaks.drums = 1.0;
      return { midi, note: midiToName(midi), freq: Math.round(midiToFreq(midi)) };
    }
    const strip = strips[trackId] || strips.lead;
    const inst = state.tracks[trackId]?.instrument || "epiano";
    if (mode === "retro") {
      playChipVoice(strip, midi, now, 0.42, vel * 0.82, trackId === "bass" ? "triangle" : "square");
    } else {
      const ok = playSampleVoice(strip, inst, midi, now, trackId === "pads" ? 1.05 : 0.55, vel * 0.8, {
        attack: trackId === "pads" ? 0.14 : 0.008,
        release: trackId === "pads" ? 0.7 : 0.48,
      });
      playAnalogVoice(strip, midi, now, trackId === "pads" ? 0.95 : 0.42, ok ? vel * 0.22 : vel * 0.55, {
        type: "sawtooth",
        detune: [-6, 6],
        attack: trackId === "pads" ? 0.18 : 0.014,
        release: 0.45,
        cutoffStart: trackId === "bass" ? 1400 : 3800,
        cutoffEnd: 1100,
      });
    }
    if (trackPeaks[trackId] !== undefined) trackPeaks[trackId] = Math.max(trackPeaks[trackId], vel);
    return { midi, note: midiToName(midi), freq: Math.round(midiToFreq(midi)) };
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
      if (row === "kick") triggerKick(now, 0.9);
      else if (row === "snare") triggerSnare(now, 0.88);
      else if (row === "hat") triggerHat(now, 0.35, false);
      else triggerTom(now, 175, 0.8);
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
      const next = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
      state.bassSteps[i] = next;
    } else {
      state.bassSteps[i] = semitoneOffset < 0 ? -1 : clamp(Math.round(semitoneOffset), 0, 24);
    }
    if (state.bassSteps[i] >= 0 && !playing) {
      const ch = parsedChords[0] || parseChordSymbol("Am9");
      playPreviewNote(ch.bass + state.bassSteps[i], "bass", 0.72);
    }
    notify();
    return [...state.bassSteps];
  }

  function toggleLeadNote(barIdx, stepIdx, midi, dur = 4) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    const s = clamp(Math.round(stepIdx), 0, 15);
    const m = clamp(Math.round(midi), 48, 96);
    const existIdx = state.leadPhrase.findIndex((n) => n.bar === b && n.step === s && n.midi === m);
    if (existIdx >= 0) {
      state.leadPhrase.splice(existIdx, 1);
    } else {
      // Replace any other pitch on the exact same bar+step to keep mono/clean melodic lines
      state.leadPhrase = state.leadPhrase.filter((n) => !(n.bar === b && n.step === s));
      state.leadPhrase.push({ bar: b, step: s, midi: m, dur, vel: 0.78 });
      state.leadPhrase.sort((a, c) => (a.bar - c.bar) || (a.step - c.step));
      playPreviewNote(m, "lead", 0.72);
    }
    notify();
    return state.leadPhrase;
  }

  function setBarChord(barIdx, chordSymbol) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.chords[b] = String(chordSymbol || "Am9").trim();
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    notify();
    return [...state.chords];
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
      loopSeconds,
      currentBar: Math.floor(displayStep128 / 16) + 1,
      currentStep: (displayStep128 % 16) + 1,
      currentChord: state.chords[Math.floor(displayStep128 / 16) % state.chords.length],
      chords: [...state.chords],
      arpStyle: state.arpStyle,
      drums: { ...state.drums },
      bassSteps: [...state.bassSteps],
      leadPhrase: state.leadPhrase.map((n) => ({ ...n })),
      scaleRoot: state.scaleRoot,
      scaleIntervals: [...state.scaleIntervals],
      tracks: Object.fromEntries(
        Object.entries(state.tracks).map(([k, v]) => [k, { ...v }])
      ),
      fx: { ...state.fx },
      samplesLoaded: samplesLoadedCount,
      samplesTotal: samplesTotalCount,
      audioState: ctx ? ctx.state : "idle",
    };
  }

  function getTelemetry(dt = 0.016) {
    const decay = Math.exp(-dt * 7.5);
    for (const k of Object.keys(trackPeaks)) {
      trackPeaks[k] *= decay;
    }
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
    togglePlay,
    loadPreset,
    setTrack,
    setFx,
    setMode,
    setWorldIr,
    remixPattern,
    triggerFill,
    playJamNote,
    playPreviewNote,
    toggleDrumStep,
    setBassStep,
    toggleLeadNote,
    setBarChord,
    getSnapshot,
    getTelemetry,
    get isPlaying() { return playing; },
    get mode() { return mode; },
    get state() { return state; },
  };
}
