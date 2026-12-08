// FX Lab: Citadel Choir — Real-Time Web Audio Stadium Crowd Voice Synthesizer & Live Mic Engine.
// Turns a single dry occult phrase (ElevenLabs stems OR live microphone capture) into a colossal
// Call -> Acoustic Wave -> 10,000-Cultist Stadium Response with 6 individually toggleable DSP layers:
//   1. Sorcerer Call Chain (darkened throat + sub-octave shadow + cold throne slapback)
//   2. 28-Cluster Desynchronized Vocal Legion (multi-actor seeds + Gaussian onset + pitch/rate + formant EQ)
//   3. Speed-of-Sound Tiered Propagation (Front Pit -> Mid Balconies -> Far Rim air absorption)
//   4. Envelope-Followed 10,000-Breath Whisper Bed (syllable-locked dark sibilance & throat hush)
//   5. Seismic Sub-Chant Stone Rumble (envelope-driven 52 Hz / 78 Hz cavern vibration)
//   6. Procedural 5.2s Obsidian Cavern-Stadium Stereo Convolution Reverb + Synchronized Lightning Thunder

const STEM_BASE = new URL("../../audio-pack-eleven/citadel/", import.meta.url);

export const RITUAL_PHRASES = [
  {
    id: "umbra",
    stepId: "C1",
    era: "RITUAL 01",
    latin: "Umbra… Aeterna",
    tabEn: "Umbra Aeterna",
    tabPl: "Umbra Aeterna",
    en: "Umbra Aeterna — Eternal Shadow",
    pl: "Umbra Aeterna — Wieczny Cień",
    noteEn: "Solemn call from the obsidian dais followed by a colossal 3-tier stadium chant wave.",
    notePl: "Uroczyste wezwanie z obsydianowego tronu, po którym odpowiada 3-poziomowa fala chóru całego stadionu.",
    accent: "#38bdf8",
    defaults: { crowdSize: 1.0, timingSpread: 0.62, pitchSpread: 0.60, subWeight: 0.62, reverbMix: 0.72, storm: 0.65 },
  },
  {
    id: "sanguis",
    stepId: "C2",
    era: "RITUAL 02",
    latin: "Sanguis… Noctis",
    tabEn: "Sanguis Noctis",
    tabPl: "Sanguis Noctis",
    en: "Sanguis Noctis — Blood of the Night",
    pl: "Sanguis Noctis — Krew Nocy",
    noteEn: "Crisp sibilant consonants highlight the 10,000-hood whisper bed and stone balcony slapback.",
    notePl: "Wyraziste spółgłoski uwypuklają warstwę syku tysięcy kapturów i kamienne odbicia z balkonów.",
    accent: "#60a5fa",
    defaults: { crowdSize: 0.92, timingSpread: 0.48, pitchSpread: 0.55, subWeight: 0.58, reverbMix: 0.68, storm: 0.55 },
  },
  {
    id: "ignis",
    stepId: "C3",
    era: "RITUAL 03",
    latin: "Ex Tenebris… Ignis",
    tabEn: "Ex Tenebris",
    tabPl: "Ex Tenebris",
    en: "Ex Tenebris Ignis — From Darkness, Fire",
    pl: "Ex Tenebris Ignis — Z Ciemności Ogień",
    noteEn: "Three-word cadence triggers a massive ceiling lightning strike right as the upper tiers answer.",
    notePl: "Trzywyrazowa inkantacja wyzwala potężne uderzenie błyskawicy w chwili, gdy odpowiada korona stadionu.",
    accent: "#7dd3fc",
    defaults: { crowdSize: 1.0, timingSpread: 0.68, pitchSpread: 0.66, subWeight: 0.70, reverbMix: 0.78, storm: 0.92 },
  },
  {
    id: "dominus",
    stepId: "C4",
    era: "RITUAL 04",
    latin: "Veni… Dominus",
    tabEn: "Veni Dominus",
    tabPl: "Veni Dominus",
    en: "Veni Dominus — Sovereign of the Void",
    pl: "Veni Dominus — Władco Otchłani",
    noteEn: "Tight, disciplined legion timing with heavy sub-octave fifth drone shaking the obsidian chasm.",
    notePl: "Zwarty, zdyscyplinowany rytm legionu z ciężkim podbasem w kwincie wprawiającym kamień w drżenie.",
    accent: "#818cf8",
    defaults: { crowdSize: 0.95, timingSpread: 0.34, pitchSpread: 0.50, subWeight: 0.80, reverbMix: 0.76, storm: 0.60 },
  },
  {
    id: "mors",
    stepId: "C5",
    era: "RITUAL 05",
    latin: "Mors… Invicta",
    tabEn: "Mors Invicta",
    tabPl: "Mors Invicta",
    en: "Mors Invicta — Death Unconquered",
    pl: "Mors Invicta — Śmierć Niezwyciężona",
    noteEn: "Maximum chaotic spread & deepest abyssal cavern decay — pure wall of ten thousand voices.",
    notePl: "Maksymalny rozrzut czasowy i najgłębszy pogłos otchłani — ściana dziesięciu tysięcy głosów.",
    accent: "#fb7185",
    defaults: { crowdSize: 1.0, timingSpread: 0.82, pitchSpread: 0.76, subWeight: 0.78, reverbMix: 0.84, storm: 0.80 },
  },
  {
    id: "mic",
    stepId: "C6",
    era: "LIVE MIC",
    latin: "Speak Your Own Decree…",
    tabEn: "Live Mic",
    tabPl: "Mikrofon",
    en: "Live Mic Ritual — Speak as the Sorcerer",
    pl: "Rytuał na żywo — Mów jako Czarnoksiężnik",
    noteEn: "Hold or toggle the mic button, speak any phrase — the sorcerer repeats it darkly, then 10,000 cultists roar it back.",
    notePl: "Przytrzymaj lub kliknij mikrofon i powiedz dowolne słowa — najpierw zabrzmią z tronu, a potem powtórzy je cały stadion.",
    accent: "#34d399",
    defaults: { crowdSize: 1.0, timingSpread: 0.58, pitchSpread: 0.62, subWeight: 0.66, reverbMix: 0.74, storm: 0.62 },
  },
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function centsToRate(cents) {
  return Math.pow(2, cents / 1200);
}

// Seeded PRNG so crowd clusters are smoothly decorrelated & reproducible per invoke
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSoftClipCurve(drive = 2.6, n = 1024) {
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  return curve;
}

// Synthesize a colossal 5.2-second subterranean obsidian stadium impulse response
function synthObsidianStadiumIr(ctx, durationSec = 5.2) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(2, len, sr);
  const rng = mulberry32(133791);

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    // 1. Sculpted early reflections off monolithic stone terraces & flanking pillars (18ms..125ms)
    const earlyCount = 26;
    for (let e = 0; e < earlyCount; e++) {
      const tMs = 18 + (e / earlyCount) * 108 + (rng() - 0.5) * 6;
      const idx = Math.floor((tMs / 1000) * sr);
      if (idx < len) {
        const sign = (e + ch) % 2 === 0 ? 1 : -1;
        const amp = 0.28 * Math.exp(-tMs / 85) * (0.65 + rng() * 0.55);
        out[idx] += sign * amp;
        if (idx + 1 < len) out[idx + 1] += sign * amp * 0.55;
        if (idx + 2 < len) out[idx + 2] += sign * amp * 0.25;
      }
    }

    // 2. Massive diffuse cavernous stadium tail with progressive air-absorption LPF
    let lp1 = 0, lp2 = 0;
    let b0 = 0, b1 = 0, b2 = 0;
    const preDelaySamples = Math.floor(0.048 * sr);
    for (let i = preDelaySamples; i < len; i++) {
      const t = (i - preDelaySamples) / sr;
      // Smooth swell into full stadium density over 0..160ms, then dark dual-slope decay
      const attack = Math.min(1, t / 0.14);
      const decay = 0.62 * Math.exp(-t / 1.35) + 0.38 * Math.exp(-t / 2.65);
      const white = rng() * 2 - 1;
      // Pinkish spectral tilt (heavy dark stone body, zero metallic hiss)
      b0 = 0.996 * b0 + white * 0.055;
      b1 = 0.975 * b1 + white * 0.11;
      b2 = 0.880 * b2 + white * 0.22;
      const colored = b0 + b1 + b2 + white * 0.12;
      // Progressive high-frequency air absorption over time
      const alpha = clamp(0.32 * Math.exp(-t * 0.55) + 0.045, 0.04, 0.36);
      lp1 += alpha * (colored - lp1);
      lp2 += alpha * 1.15 * (lp1 - lp2);
      out[i] += lp2 * attack * decay * 0.52;
    }

    // Normalize peak safely to -2.2 dBFS
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const a = Math.abs(out[i]);
      if (a > peak) peak = a;
    }
    const norm = peak > 1e-5 ? 0.77 / peak : 1;
    for (let i = 0; i < len; i++) out[i] *= norm;
  }
  return buf;
}

// Extract normalized syllable amplitude envelope (15ms RMS hop) for whisper bed & seismic rumble sync
function extractSyllableEnvelope(audioBuffer, hopSec = 0.015) {
  const ch = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const hop = Math.max(64, Math.floor(sr * hopSec));
  const count = Math.max(4, Math.ceil(ch.length / hop));
  const env = new Float32Array(count);
  let maxV = 0.001;
  for (let i = 0; i < count; i++) {
    const s0 = i * hop;
    const s1 = Math.min(ch.length, s0 + hop);
    let sum = 0;
    for (let j = s0; j < s1; j++) sum += ch[j] * ch[j];
    const rms = Math.sqrt(sum / Math.max(1, s1 - s0));
    env[i] = rms;
    if (rms > maxV) maxV = rms;
  }
  // Smooth slightly and normalize 0..1
  let prev = 0;
  for (let i = 0; i < count; i++) {
    const n = env[i] / maxV;
    prev = prev * 0.45 + n * 0.55;
    env[i] = clamp(prev, 0.001, 1.0);
  }
  return env;
}

// Trim leading/trailing silence & normalize a live microphone AudioBuffer
function trimAndNormalizeBuffer(ctx, rawBuf) {
  const src = rawBuf.getChannelData(0);
  const sr = rawBuf.sampleRate;
  let peak = 0;
  for (let i = 0; i < src.length; i++) {
    const a = Math.abs(src[i]);
    if (a > peak) peak = a;
  }
  if (peak < 0.004) return rawBuf;
  const thr = peak * 0.045;
  let s0 = 0;
  while (s0 < src.length - 1 && Math.abs(src[s0]) < thr) s0++;
  let s1 = src.length - 1;
  while (s1 > s0 + 1 && Math.abs(src[s1]) < thr) s1--;
  s0 = Math.max(0, s0 - Math.floor(sr * 0.025));
  s1 = Math.min(src.length, s1 + Math.floor(sr * 0.065));
  const outLen = Math.max(Math.floor(sr * 0.25), s1 - s0);
  const out = ctx.createBuffer(1, outLen, sr);
  const dst = out.getChannelData(0);
  const gain = 0.86 / peak;
  const fadeSamples = Math.min(Math.floor(sr * 0.015), Math.floor(outLen / 4));
  for (let i = 0; i < outLen; i++) {
    const sample = (s0 + i < src.length ? src[s0 + i] : 0) * gain;
    let f = 1.0;
    if (i < fadeSamples) f = i / fadeSamples;
    else if (i > outLen - fadeSamples) f = (outLen - i) / fadeSamples;
    dst[i] = sample * f;
  }
  return out;
}

// Pure Web Audio procedural formant fallback (if offline or before mic is recorded)
function synthProceduralOccultPhrase(ctx, phraseId = "umbra") {
  const sr = ctx.sampleRate;
  const dur = 1.75;
  const buf = ctx.createBuffer(1, Math.floor(sr * dur), sr);
  const out = buf.getChannelData(0);
  // 4 dark syllables with vowel formant sweeps ("Um-bra... Ae-ter-na")
  const syls = [
    { t0: 0.04, t1: 0.34, f0: 98,  f1: 92,  formant: 420 },
    { t0: 0.36, t1: 0.68, f0: 94,  f1: 84,  formant: 680 },
    { t0: 0.88, t1: 1.24, f0: 102, f1: 96,  formant: 540 },
    { t0: 1.26, t1: 1.66, f0: 95,  f1: 78,  formant: 480 },
  ];
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    let s = 0;
    for (const sy of syls) {
      if (t >= sy.t0 && t <= sy.t1) {
        const u = (t - sy.t0) / (sy.t1 - sy.t0);
        const env = Math.sin(Math.PI * Math.pow(u, 0.72));
        const freq = sy.f0 + (sy.f1 - sy.f0) * u;
        phase += (freq * Math.PI * 2) / sr;
        const glottal = (Math.sin(phase) + 0.55 * Math.sin(phase * 2) + 0.35 * Math.sin(phase * 3) + 0.2 * Math.sin(phase * 5)) * 0.42;
        const form = Math.sin((sy.formant * Math.PI * 2) * t) * 0.22;
        s += (glottal + form * glottal) * env;
      }
    }
    lp += 0.22 * (s - lp);
    out[i] = clamp(lp * 0.9, -0.85, 0.85);
  }
  return buf;
}

export function createCitadelAudioEngine({ hostAudio } = {}) {
  let ctx = null;
  let masterIn = null;
  let sorcererBus = null;
  let sorcDryBus = null;
  let sorcAirLp = null;
  let sorcPanner = null;
  let sorcDistRevGain = null;
  let crowdBus = null;
  let crowdSectors = []; // 6 real 3D HRTF PannerNodes placed around the cathedral stadium tiers!
  let thunderPanner = null;
  let reverbSend = null;
  let reverbNode = null;
  let reverbGain = null;
  let masterComp = null;
  let masterLimiter = null;
  let sorcererAnalyser = null;
  let crowdAnalyser = null;
  let masterAnalyser = null;
  let ambientNodes = null;
  let noiseBuf = null;
  let softClipCurve = null;

  const SORCERER_WORLD_POS = [0.0, 2.85, -0.35];
  const listenerPose = {
    pos: [0.0, 2.85, 4.2],
    fwd: [0.0, 0.0, -1.0],
    up:  [0.0, 1.0, 0.0],
  };

  const stemCache = new Map(); // `${phraseId}_${slot}` -> AudioBuffer
  const pendingLoads = new Map();
  let micBuffer = null;
  let micStream = null;
  let micRecorderNode = null;
  let micChunks = [];
  let isRecordingMic = false;
  let micRecordStart = 0;

  // Live acoustic parameters (all controllable in real time!)
  const params = {
    crowdSize: 1.0,      // 0..1 -> 1 .. 10,000 cultists (1..28 clusters)
    timingSpread: 0.62,  // 0..1 -> tight military chant .. chaotic eldritch wave
    pitchSpread: 0.60,   // 0..1 -> unison .. wide dark choir scatter
    subWeight: 0.62,     // 0..1 -> seismic sub-octave + stone rumble
    reverbMix: 0.72,     // 0..1 -> obsidian cavern-stadium IR wet mix
    storm: 0.65,         // 0..1 -> lightning crack & cavern thunder intensity
    ambient: 0.42,       // 0..1 -> abyssal chasm draft & low drone
    soloCompare: false,  // true = A/B Solo 1 Voice (bypass stadium crowd for direct comparison!)
    layers: {
      sorcerer: true,
      crowd: true,
      tiers: true,
      whisper: true,
      rumble: true,
      reverb: true,
    },
  };

  // Ritual playback timeline state (consumed by the 3D renderer at 60 FPS!)
  const ritualState = {
    activePhraseId: "umbra",
    phase: "idle", // "idle" | "recording" | "call" | "wave" | "response" | "decay"
    invokeAt: 0,
    callStart: 0,
    callEnd: 0,
    responseStart: 0,
    responseEnd: 0,
    decayEnd: 0,
    invokeCount: 0,
    lightningEventAt: 0,
    lightningStrength: 0,
  };

  const sorcTimeBuf = new Float32Array(256);
  const crowdTimeBuf = new Float32Array(256);
  const masterTimeBuf = new Float32Array(256);
  const scheduledNodes = new Set();

  function ensureContext() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    if (hostAudio?.ensureContext) {
      ctx = hostAudio.ensureContext();
    } else if (hostAudio?.getContext) {
      ctx = hostAudio.getContext();
    }
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const dest = hostAudio?.getLessonDestination ? hostAudio.getLessonDestination() : ctx.destination;

    masterIn = ctx.createGain();
    masterIn.gain.value = 0.92;

    sorcererBus = ctx.createGain();
    sorcererBus.gain.value = 1.0;

    // 3D HRTF Spatial Chain for the Sorcerer at the obsidian throne (0, 2.85, -0.35):
    // Moving the camera closer/farther or orbiting around him changes volume, stereo/HRTF angle, air-absorption LPF & reverb distance!
    sorcDryBus = ctx.createGain();
    sorcDryBus.gain.value = 1.0;
    sorcAirLp = ctx.createBiquadFilter();
    sorcAirLp.type = "lowpass";
    sorcAirLp.frequency.value = 5400;
    sorcPanner = ctx.createPanner();
    sorcPanner.panningModel = "HRTF";
    sorcPanner.distanceModel = "inverse";
    sorcPanner.refDistance = 4.2;
    sorcPanner.maxDistance = 140;
    sorcPanner.rolloffFactor = 1.38;
    sorcPanner.coneInnerAngle = 150;
    sorcPanner.coneOuterAngle = 300;
    sorcPanner.coneOuterGain = 0.62;
    if (sorcPanner.positionX) {
      sorcPanner.positionX.value = SORCERER_WORLD_POS[0];
      sorcPanner.positionY.value = SORCERER_WORLD_POS[1];
      sorcPanner.positionZ.value = SORCERER_WORLD_POS[2];
      sorcPanner.orientationX.value = 0;
      sorcPanner.orientationY.value = 0;
      sorcPanner.orientationZ.value = 1; // Facing +Z toward the stadium!
    } else {
      sorcPanner.setPosition(...SORCERER_WORLD_POS);
      sorcPanner.setOrientation(0, 0, 1);
    }
    sorcDistRevGain = ctx.createGain();
    sorcDistRevGain.gain.value = 0.45;

    crowdBus = ctx.createGain();
    crowdBus.gain.value = 1.0;

    // 6 Real 3D HRTF Spatial Sectors anchored to the physical cathedral stadium amphitheater tiers!
    // Orbiting toward the stadium brings the crowd right in front of you & louder; facing the throne puts it behind & around you!
    const sectorCoords = [
      // Near pit arc (r=30m, y=1.5m)
      [-21.0,  1.5, 22.0],
      [  0.0,  1.5, 30.5],
      [ 21.0,  1.5, 22.0],
      // Upper cathedral balconies (r=54m, y=14.5m)
      [-38.0, 14.5, 36.0],
      [  0.0, 14.5, 54.0],
      [ 38.0, 14.5, 36.0],
    ];
    crowdSectors = sectorCoords.map(([sx, sy, sz]) => {
      const p = ctx.createPanner();
      p.panningModel = "HRTF";
      p.distanceModel = "inverse";
      p.refDistance = 24.0;
      p.maxDistance = 180.0;
      p.rolloffFactor = 1.10;
      if (p.positionX) {
        p.positionX.value = sx;
        p.positionY.value = sy;
        p.positionZ.value = sz;
      } else {
        p.setPosition(sx, sy, sz);
      }
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 4800;
      p.connect(lp);
      lp.connect(crowdBus);
      return { panner: p, lp, pos: [sx, sy, sz] };
    });

    // 3D Spatial Panner for overhead cathedral lightning strikes
    thunderPanner = ctx.createPanner();
    thunderPanner.panningModel = "HRTF";
    thunderPanner.distanceModel = "inverse";
    thunderPanner.refDistance = 26.0;
    thunderPanner.maxDistance = 180.0;
    thunderPanner.rolloffFactor = 0.85;
    if (thunderPanner.positionX) {
      thunderPanner.positionX.value = 0;
      thunderPanner.positionY.value = 34;
      thunderPanner.positionZ.value = -3.6;
    } else {
      thunderPanner.setPosition(0, 34, -3.6);
    }
    thunderPanner.connect(crowdBus);

    sorcererAnalyser = ctx.createAnalyser();
    sorcererAnalyser.fftSize = 512;
    sorcererAnalyser.smoothingTimeConstant = 0.72;

    crowdAnalyser = ctx.createAnalyser();
    crowdAnalyser.fftSize = 512;
    crowdAnalyser.smoothingTimeConstant = 0.75;

    masterAnalyser = ctx.createAnalyser();
    masterAnalyser.fftSize = 512;
    masterAnalyser.smoothingTimeConstant = 0.72;

    // Dedicated Obsidian Cavern-Stadium Convolver Reverb
    reverbSend = ctx.createGain();
    reverbSend.gain.value = 1.0;
    const revPreLp = ctx.createBiquadFilter();
    revPreLp.type = "lowpass";
    revPreLp.frequency.value = 4600;
    const revPreHp = ctx.createBiquadFilter();
    revPreHp.type = "highpass";
    revPreHp.frequency.value = 85;
    reverbNode = ctx.createConvolver();
    reverbNode.buffer = synthObsidianStadiumIr(ctx, 5.2);
    reverbGain = ctx.createGain();
    reverbGain.gain.value = params.layers.reverb ? params.reverbMix * 0.82 : 0.0001;

    reverbSend.connect(revPreHp);
    revPreHp.connect(revPreLp);
    revPreLp.connect(reverbNode);
    reverbNode.connect(reverbGain);
    reverbGain.connect(crowdBus);

    // Master Glue Compressor + Safety Brickwall Limiter
    const dcHp = ctx.createBiquadFilter();
    dcHp.type = "highpass";
    dcHp.frequency.value = 30;

    masterComp = ctx.createDynamicsCompressor();
    masterComp.threshold.value = -14;
    masterComp.knee.value = 16;
    masterComp.ratio.value = 3.2;
    masterComp.attack.value = 0.008;
    masterComp.release.value = 0.18;

    masterLimiter = ctx.createDynamicsCompressor();
    masterLimiter.threshold.value = -1.5;
    masterLimiter.knee.value = 4.0;
    masterLimiter.ratio.value = 16;
    masterLimiter.attack.value = 0.002;
    masterLimiter.release.value = 0.08;

    sorcDryBus.connect(sorcAirLp);
    sorcAirLp.connect(sorcPanner);
    sorcPanner.connect(sorcererBus);
    sorcDryBus.connect(sorcDistRevGain);
    sorcDistRevGain.connect(reverbSend);

    sorcererBus.connect(sorcererAnalyser);
    sorcererAnalyser.connect(masterIn);

    crowdBus.connect(crowdAnalyser);
    crowdAnalyser.connect(masterIn);

    masterIn.connect(dcHp);
    dcHp.connect(masterComp);
    masterComp.connect(masterLimiter);
    masterLimiter.connect(masterAnalyser);
    masterAnalyser.connect(dest);

    // Reusable 4s stereo noise buffer for breath/whisper bed & thunder
    const nLen = Math.floor(ctx.sampleRate * 4.0);
    noiseBuf = ctx.createBuffer(2, nLen, ctx.sampleRate);
    const rng = mulberry32(40499);
    for (let c = 0; c < 2; c++) {
      const d = noiseBuf.getChannelData(c);
      for (let i = 0; i < nLen; i++) d[i] = rng() * 2 - 1;
    }
    softClipCurve = makeSoftClipCurve(2.8, 1024);

    startAbyssalAmbience();
    applyListenerPose();
    return ctx;
  }

  function applyListenerPose() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const { pos, fwd, up } = listenerPose;
    const L = ctx.listener;
    if (L) {
      if (L.positionX) {
        L.positionX.setTargetAtTime(pos[0], t, 0.03);
        L.positionY.setTargetAtTime(pos[1], t, 0.03);
        L.positionZ.setTargetAtTime(pos[2], t, 0.03);
        L.forwardX.setTargetAtTime(fwd[0], t, 0.03);
        L.forwardY.setTargetAtTime(fwd[1], t, 0.03);
        L.forwardZ.setTargetAtTime(fwd[2], t, 0.03);
        L.upX.setTargetAtTime(up[0], t, 0.03);
        L.upY.setTargetAtTime(up[1], t, 0.03);
        L.upZ.setTargetAtTime(up[2], t, 0.03);
      } else {
        L.setPosition(pos[0], pos[1], pos[2]);
        L.setOrientation(fwd[0], fwd[1], fwd[2], up[0], up[1], up[2]);
      }
    }

    // Dynamic physical distance air-absorption & wet/dry balance for the Sorcerer!
    const dx = pos[0] - SORCERER_WORLD_POS[0];
    const dy = pos[1] - SORCERER_WORLD_POS[1];
    const dz = pos[2] - SORCERER_WORLD_POS[2];
    const distSorc = Math.hypot(dx, dy, dz);
    if (sorcAirLp) {
      // Close up (3-5m): crisp bitter rasp ~6400 Hz; far cathedral view (30m+): air-absorbed ~1600 Hz!
      const lpHz = clamp(6800 * Math.exp(-Math.max(0, distSorc - 3.8) * 0.052), 1450, 6800);
      sorcAirLp.frequency.setTargetAtTime(lpHz, t, 0.05);
    }
    if (sorcDistRevGain) {
      // Farther from throne -> sorcerer melts deeper into cathedral reverb; up close -> drier & clearer!
      const revScale = (!params.soloCompare && params.layers.reverb)
        ? clamp(0.28 + Math.max(0, distSorc - 4.0) * 0.022, 0.25, 0.92) * params.reverbMix
        : 0.0001;
      sorcDistRevGain.gain.setTargetAtTime(Math.max(0.0001, revScale), t, 0.06);
    }

    // Dynamic air-absorption per stadium crowd sector based on real 3D camera distance!
    for (let i = 0; i < crowdSectors.length; i++) {
      const sec = crowdSectors[i];
      const sd = Math.hypot(pos[0] - sec.pos[0], pos[1] - sec.pos[1], pos[2] - sec.pos[2]);
      const cut = clamp(6500 * Math.exp(-Math.max(0, sd - 14.0) * 0.024), 1600, 6500);
      sec.lp.frequency.setTargetAtTime(cut, t, 0.06);
    }
  }

  function setListenerPose(pose) {
    if (!pose) return;
    if (pose.pos) {
      listenerPose.pos[0] = pose.pos[0];
      listenerPose.pos[1] = pose.pos[1];
      listenerPose.pos[2] = pose.pos[2];
    }
    if (pose.fwd) {
      listenerPose.fwd[0] = pose.fwd[0];
      listenerPose.fwd[1] = pose.fwd[1];
      listenerPose.fwd[2] = pose.fwd[2];
    }
    if (pose.up) {
      listenerPose.up[0] = pose.up[0];
      listenerPose.up[1] = pose.up[1];
      listenerPose.up[2] = pose.up[2];
    }
    applyListenerPose();
  }

  function startAbyssalAmbience() {
    if (!ctx || ambientNodes) return;
    // Subtle deep subterranean chasm draft + ominous 44 Hz obsidian drone
    const wind = ctx.createBufferSource();
    wind.buffer = noiseBuf;
    wind.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 190;
    bp.Q.value = 1.4;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 75;
    lfo.connect(lfoG);
    lfoG.connect(bp.frequency);

    const drone = ctx.createOscillator();
    drone.type = "sawtooth";
    drone.frequency.value = 46.25; // F#1 obsidian hum
    const droneLp = ctx.createBiquadFilter();
    droneLp.type = "lowpass";
    droneLp.frequency.value = 115;
    const droneG = ctx.createGain();
    droneG.gain.value = 0.28;
    drone.connect(droneLp);
    droneLp.connect(droneG);

    const ambGain = ctx.createGain();
    ambGain.gain.value = params.ambient * 0.075;
    wind.connect(bp);
    bp.connect(ambGain);
    droneG.connect(ambGain);
    ambGain.connect(masterIn);

    wind.start();
    lfo.start();
    drone.start();
    ambientNodes = { wind, lfo, drone, ambGain };
  }

  function setAmbienceActive(active) {
    if (!ambientNodes || !ctx) return;
    const target = active ? params.ambient * 0.075 : 0.0001;
    ambientNodes.ambGain.gain.setTargetAtTime(Math.max(0.0001, target), ctx.currentTime, 0.25);
  }

  function syncAudioParams() {
    if (!ctx) return;
    const t = ctx.currentTime;
    if (reverbGain) {
      const wet = (!params.soloCompare && params.layers.reverb) ? params.reverbMix * 0.85 : 0.0001;
      reverbGain.gain.setTargetAtTime(Math.max(0.0001, wet), t, 0.04);
    }
    if (ambientNodes) {
      ambientNodes.ambGain.gain.setTargetAtTime(Math.max(0.0001, params.ambient * 0.075), t, 0.12);
    }
  }

  async function loadStem(phraseId, slot) {
    const key = `${phraseId}_${slot}`;
    if (stemCache.has(key)) return stemCache.get(key);
    if (pendingLoads.has(key)) return pendingLoads.get(key);
    const p = (async () => {
      try {
        const c = ensureContext();
        const url = new URL(`${key}.mp3?v=2`, STEM_BASE).href;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ab = await res.arrayBuffer();
        const decoded = await c.decodeAudioData(ab);
        stemCache.set(key, decoded);
        return decoded;
      } catch {
        const fallback = synthProceduralOccultPhrase(ensureContext(), phraseId);
        stemCache.set(key, fallback);
        return fallback;
      } finally {
        pendingLoads.delete(key);
      }
    })();
    pendingLoads.set(key, p);
    return p;
  }

  async function preloadPhrase(phraseId) {
    if (phraseId === "mic") return true;
    await Promise.all(["sorcerer", "crowd1", "crowd2", "crowd3"].map((s) => loadStem(phraseId, s)));
    return true;
  }

  function trackNode(node) {
    scheduledNodes.add(node);
    if ("onended" in node) {
      const prev = node.onended;
      node.onended = () => {
        scheduledNodes.delete(node);
        if (prev) prev();
      };
    }
    return node;
  }

  function stopScheduledRitual() {
    for (const n of scheduledNodes) {
      try { n.stop(); } catch {}
      try { n.disconnect(); } catch {}
    }
    scheduledNodes.clear();
  }

  // Procedural Abyssal Lightning Crack & Cavern Thunder (3D spatialized from bolt strike position!)
  function triggerLightningThunder(strength = 0.85, atTime = null, boltPos = null) {
    const c = ensureContext();
    const t = atTime ?? c.currentTime + 0.01;
    const s = clamp(strength * params.storm, 0.05, 1.2);
    if (s <= 0.06) return;

    if (thunderPanner && boltPos) {
      if (thunderPanner.positionX) {
        thunderPanner.positionX.setValueAtTime(boltPos[0], t);
        thunderPanner.positionY.setValueAtTime(boltPos[1], t);
        thunderPanner.positionZ.setValueAtTime(boltPos[2], t);
      } else {
        thunderPanner.setPosition(boltPos[0], boltPos[1], boltPos[2]);
      }
    }
    const thunderDest = thunderPanner || crowdBus;

    ritualState.lightningEventAt = t;
    ritualState.lightningStrength = s;

    // 1. Sharp high-voltage arc crack
    const crack = trackNode(c.createBufferSource());
    crack.buffer = noiseBuf;
    const hp = c.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.setValueAtTime(2200, t);
    hp.frequency.exponentialRampToValueAtTime(340, t + 0.35);
    hp.Q.value = 0.9;
    const cg = c.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.linearRampToValueAtTime(0.42 * s, t + 0.006);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    crack.connect(hp);
    hp.connect(cg);
    cg.connect(thunderDest);
    if (params.layers.reverb && !params.soloCompare) cg.connect(reverbSend);
    crack.start(t, Math.random() * 1.5, 0.46);

    // 2. Massive rolling cavern thunder boom
    const boom = trackNode(c.createBufferSource());
    boom.buffer = noiseBuf;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(260, t + 0.04);
    lp.frequency.exponentialRampToValueAtTime(58, t + 2.4);
    const bg = c.createGain();
    bg.gain.setValueAtTime(0.0001, t + 0.03);
    bg.gain.linearRampToValueAtTime(0.62 * s, t + 0.14);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 2.8);
    boom.connect(lp);
    lp.connect(bg);
    bg.connect(thunderDest);
    if (params.layers.reverb && !params.soloCompare) bg.connect(reverbSend);
    boom.start(t + 0.03, Math.random() * 1.0, 2.9);

    // 3. Seismic sub-drop punch
    const sub = trackNode(c.createOscillator());
    sub.type = "sine";
    sub.frequency.setValueAtTime(84, t);
    sub.frequency.exponentialRampToValueAtTime(32, t + 0.85);
    const sg = c.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.linearRampToValueAtTime(0.38 * s, t + 0.02);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
    sub.connect(sg);
    sg.connect(crowdBus);
    sub.start(t);
    sub.stop(t + 1.0);
  }

  // Schedule the Ancient Bitter Shouting Sorcerer Call (frail, raspy, cavernous & noticeably quieter
  // than the colossal 10,000-cultist stadium response so the stadium eruption hits like a tidal wave!)
  function scheduleSorcererCall(buffer, startTime) {
    const c = ctx;
    const dur = buffer.duration;
    const rate = 1.02;

    const src = trackNode(c.createBufferSource());
    src.buffer = buffer;
    src.playbackRate.value = rate;

    // Sculpt frail bitter old-man vocal tract: trim booming baritone chest, accent raspy throat & crackle
    const oldHp = c.createBiquadFilter();
    oldHp.type = "highpass";
    oldHp.frequency.value = 145;

    const raspMid = c.createBiquadFilter();
    raspMid.type = "peaking";
    raspMid.frequency.value = 1580;
    raspMid.Q.value = 1.45;
    raspMid.gain.value = 4.6;

    const crackle = c.createBiquadFilter();
    crackle.type = "peaking";
    crackle.frequency.value = 3250;
    crackle.Q.value = 1.2;
    crackle.gain.value = 3.2;

    const distLp = c.createBiquadFilter();
    distLp.type = "lowpass";
    distLp.frequency.value = 5400;

    const sat = c.createWaveShaper();
    sat.curve = softClipCurve;
    sat.oversample = "2x";

    // Routed through 3D HRTF Sorcerer Spatial Panner (loud & intimate at 4m Throne close-up, distant & echoing at 30m Cathedral!)
    const gain = c.createGain();
    gain.gain.value = params.soloCompare ? 0.72 : 0.52;

    src.connect(oldHp);
    oldHp.connect(raspMid);
    raspMid.connect(crackle);
    crackle.connect(distLp);
    distLp.connect(sat);
    sat.connect(gain);
    gain.connect(sorcDryBus);

    if (!params.soloCompare) {
      // Distant cathedral stone slapback (68ms) routed into 3D sorcerer spatial path
      const slap = c.createDelay(0.25);
      slap.delayTime.value = 0.068;
      const slapLp = c.createBiquadFilter();
      slapLp.type = "lowpass";
      slapLp.frequency.value = 2400;
      const slapG = c.createGain();
      slapG.gain.value = 0.24;
      gain.connect(slap);
      slap.connect(slapLp);
      slapLp.connect(slapG);
      slapG.connect(sorcDryBus);

      // Very subtle eerie dark undertone (kept restrained so his raspy aged shout stays front & authentic)
      if (params.subWeight > 0.15) {
        const subSrc = trackNode(c.createBufferSource());
        subSrc.buffer = buffer;
        subSrc.playbackRate.value = rate * 0.75;
        const subLp = c.createBiquadFilter();
        subLp.type = "lowpass";
        subLp.frequency.value = 340;
        const subG = c.createGain();
        subG.gain.value = 0.10 * params.subWeight;
        subSrc.connect(subLp);
        subLp.connect(subG);
        subG.connect(sorcDryBus);
        subSrc.start(startTime + 0.018);
      }
    }

    src.start(startTime);
    return dur / rate;
  }

  // Schedule the colossal 28-Cluster 3-Tier Stadium Crowd Response!
  function scheduleStadiumResponse(buffers, responseStart) {
    const c = ctx;
    if (params.soloCompare) {
      // A/B Compare Mode: play ONLY 1 dry raw voice so user hears the stark contrast!
      const rawSrc = trackNode(c.createBufferSource());
      rawSrc.buffer = buffers[0];
      const rawG = c.createGain();
      rawG.gain.value = 0.75;
      rawSrc.connect(rawG);
      rawG.connect(crowdBus);
      rawSrc.start(responseStart);
      return buffers[0].duration;
    }

    const rng = mulberry32((Date.now() ^ (ritualState.invokeCount * 7919)) >>> 0);
    // Compute shared target phrase duration so all 4 actors chant the syllables in stadium lockstep
    const durs = buffers.map((b) => b.duration);
    const targetDur = durs.reduce((a, b) => a + b, 0) / durs.length;

    // 1. MULTI-CLUSTER VOCAL LEGION (4 .. 28 virtual voice clusters across 3 distance rings)
    const clusterCount = params.layers.crowd
      ? Math.max(2, Math.round(2 + params.crowdSize * 26))
      : 0;

    // Formant centers representing different human vocal tracts across the stadium
    const formantFreqs = [390, 560, 780, 1050, 1380, 1850, 2450, 3100];
    let maxEnd = responseStart + targetDur;

    // 3 physical stadium rings (Near Pit -> Mid Balconies -> Colossal Upper Rim)
    const rings = [
      { delayBase: 0.000, delayJitter: 0.075, lpfHz: 6200, revSend: 0.36, gainW: 1.05, panSpread: 0.92 },
      { delayBase: 0.105, delayJitter: 0.115, lpfHz: 3700, revSend: 0.64, gainW: 0.90, panSpread: 0.98 },
      { delayBase: 0.225, delayJitter: 0.155, lpfHz: 2150, revSend: 0.92, gainW: 0.76, panSpread: 0.78 },
    ];

    const perClusterGain = 1.18 / Math.sqrt(Math.max(1, clusterCount));

    for (let i = 0; i < clusterCount; i++) {
      const ringIdx = params.layers.tiers ? (i < clusterCount * 0.38 ? 0 : i < clusterCount * 0.74 ? 1 : 2) : 0;
      const ring = rings[ringIdx];
      const seedBuf = buffers[i % buffers.length];

      // Gently tempo-align different human actor takes toward the stadium unison cadence (clamped so pitch stays natural)
      const tempoAlign = clamp(seedBuf.duration / targetDur, 0.86, 1.16);

      // Assign voice role: mostly dark baritone/tenor crowd, plus deep bass chanters & eerie high whispers
      let roleCents = 0;
      let roleGain = 1.0;
      if (i % 6 === 0 && params.subWeight > 0.15) {
        // Deep bass/sub-fifth cultist chanters!
        roleCents = -500 + (rng() - 0.5) * 70;
        roleGain = 0.85 * (0.4 + params.subWeight * 0.8);
      } else if (i % 9 === 5) {
        // Slightly higher raspy zealots for wide choir shimmer
        roleCents = 135 + (rng() - 0.5) * 90;
        roleGain = 0.62;
      } else {
        // Core stadium mass: Gaussian-like pitch scatter around -45¢ (dark ominous tone)
        const gRand = (rng() + rng() - 1);
        roleCents = -40 + gRand * (110 * params.pitchSpread + 18);
      }

      const rate = clamp(tempoAlign * centsToRate(roleCents), 0.55, 1.48);
      // Gaussian-like onset jitter scaled by timingSpread + physical stadium ring delay
      const gTime = (rng() + rng()) * 0.5;
      const tierOffset = params.layers.tiers ? ring.delayBase * (0.55 + params.timingSpread * 0.75) : 0;
      const jitterOffset = gTime * ring.delayJitter * (0.25 + params.timingSpread * 1.45);
      const tStart = responseStart + tierOffset + jitterOffset;

      const src = trackNode(c.createBufferSource());
      src.buffer = seedBuf;
      src.playbackRate.value = rate;

      // Per-cluster vocal-tract formant filter (kills comb-filtering & creates distinct human throats!)
      const formF = c.createBiquadFilter();
      formF.type = "peaking";
      formF.frequency.value = formantFreqs[i % formantFreqs.length] * (0.88 + rng() * 0.24);
      formF.Q.value = 1.6 + rng() * 1.4;
      formF.gain.value = (rng() > 0.35 ? 4.5 : -4.0);

      // Distance air-absorption lowpass
      const airLp = c.createBiquadFilter();
      airLp.type = "lowpass";
      airLp.frequency.value = ring.lpfHz * (0.85 + rng() * 0.3);

      // Route each cluster into its real 3D HRTF cathedral stadium tier sector (L/C/R × Near/Far!)
      const g = c.createGain();
      const volJitter = 0.78 + rng() * 0.44;
      g.gain.value = perClusterGain * 1.45 * ring.gainW * roleGain * volJitter;

      const sectorIdx = (ringIdx === 0 ? 0 : 3) + (i % 3);
      const sectorDest = crowdSectors[sectorIdx]?.panner || crowdBus;

      src.connect(formF);
      formF.connect(airLp);
      airLp.connect(g);
      g.connect(sectorDest);

      if (params.layers.reverb) {
        const rs = c.createGain();
        rs.gain.value = ring.revSend * params.reverbMix;
        g.connect(rs);
        rs.connect(reverbSend);
      }

      src.start(tStart);
      const endT = tStart + seedBuf.duration / rate;
      if (endT > maxEnd) maxEnd = endT;
    }

    // 2. ENVELOPE-FOLLOWED 10,000-HOOD BREATH & WHISPER BED (locked to exact syllables!)
    const phraseEnv = extractSyllableEnvelope(buffers[0], 0.018);
    const totalCrowdDur = Math.max(targetDur + 0.25, maxEnd - responseStart);

    if (params.layers.whisper && params.crowdSize > 0.12) {
      const whisperBands = [
        { freq: 920,  q: 1.5, pan: -0.65, amp: 0.16 },
        { freq: 2650, q: 1.8, pan:  0.65, amp: 0.12 },
      ];
      for (const wb of whisperBands) {
        const wSrc = trackNode(c.createBufferSource());
        wSrc.buffer = noiseBuf;
        wSrc.loop = true;
        const bp = c.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = wb.freq;
        bp.Q.value = wb.q;
        const pan = c.createStereoPanner();
        pan.pan.value = wb.pan;
        const wg = c.createGain();
        const curve = new Float32Array(phraseEnv.length + 2);
        curve[0] = 0.0001;
        const scale = wb.amp * (0.35 + params.crowdSize * 0.85);
        for (let k = 0; k < phraseEnv.length; k++) {
          curve[k + 1] = Math.max(0.0001, Math.pow(phraseEnv[k], 0.85) * scale);
        }
        curve[curve.length - 1] = 0.0001;
        wg.gain.setValueCurveAtTime(curve, responseStart + 0.04, totalCrowdDur);
        wSrc.connect(bp);
        bp.connect(pan);
        pan.connect(wg);
        const wSector = crowdSectors[wb.pan < 0 ? 0 : 2]?.panner || crowdBus;
        wg.connect(wSector);
        if (params.layers.reverb) {
          const wr = c.createGain();
          wr.gain.value = 0.72 * params.reverbMix;
          wg.connect(wr);
          wr.connect(reverbSend);
        }
        wSrc.start(responseStart + 0.03, rng() * 1.8);
        wSrc.stop(responseStart + totalCrowdDur + 0.15);
      }
    }

    // 3. SEISMIC SUB-CHANT & STONE BALCONY VIBRATION (envelope-driven 52 Hz + 78 Hz!)
    if (params.layers.rumble && params.subWeight > 0.05) {
      const freqs = [51.91, 77.78]; // G#1 + D#2 ominous open fifth!
      for (let fIdx = 0; fIdx < freqs.length; fIdx++) {
        const osc = trackNode(c.createOscillator());
        osc.type = fIdx === 0 ? "sine" : "triangle";
        osc.frequency.value = freqs[fIdx];
        const lp = c.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = fIdx === 0 ? 110 : 165;
        const rg = c.createGain();
        const curve = new Float32Array(phraseEnv.length + 2);
        curve[0] = 0.0001;
        const scale = (fIdx === 0 ? 0.34 : 0.18) * params.subWeight * (0.35 + params.crowdSize * 0.65);
        for (let k = 0; k < phraseEnv.length; k++) {
          curve[k + 1] = Math.max(0.0001, Math.pow(phraseEnv[k], 0.7) * scale);
        }
        curve[curve.length - 1] = 0.0001;
        rg.gain.setValueCurveAtTime(curve, responseStart + 0.02, totalCrowdDur + 0.25);
        osc.connect(lp);
        lp.connect(rg);
        rg.connect(crowdBus);
        osc.start(responseStart + 0.01);
        osc.stop(responseStart + totalCrowdDur + 0.35);
      }
    }

    return totalCrowdDur;
  }

  // Main Ritual Trigger: Sorcerer Speaks (Call) -> Acoustic Wave -> 10,000-Cultist Stadium Repeats (Response)!
  async function invokeRitual(phraseId = ritualState.activePhraseId) {
    const c = ensureContext();
    stopScheduledRitual();
    ritualState.activePhraseId = phraseId;
    ritualState.invokeCount++;

    let sorcererBuf = null;
    let crowdBufs = [];

    if (phraseId === "mic") {
      if (!micBuffer) {
        // Fallback to umbra if user invokes before recording mic
        await preloadPhrase("umbra");
        sorcererBuf = stemCache.get("umbra_sorcerer");
        crowdBufs = ["umbra_sorcerer", "umbra_crowd1", "umbra_crowd2", "umbra_crowd3"].map((k) => stemCache.get(k));
      } else {
        sorcererBuf = micBuffer;
        crowdBufs = [micBuffer];
      }
    } else {
      await preloadPhrase(phraseId);
      sorcererBuf = stemCache.get(`${phraseId}_sorcerer`);
      crowdBufs = [
        stemCache.get(`${phraseId}_crowd1`) || sorcererBuf,
        stemCache.get(`${phraseId}_crowd2`) || sorcererBuf,
        stemCache.get(`${phraseId}_crowd3`) || sorcererBuf,
      ];
    }

    const now = c.currentTime + 0.04;
    let callDur = 0;
    if (params.layers.sorcerer) {
      callDur = scheduleSorcererCall(sorcererBuf, now);
    } else {
      callDur = 0.15;
    }

    // Physical gap: sorcerer finishes decree -> wave crosses chasm -> entire stadium roars back!
    const waveGap = params.layers.sorcerer ? 0.34 : 0.04;
    const responseStart = now + callDur + waveGap;
    const responseDur = scheduleStadiumResponse(crowdBufs, responseStart);

    // Sync a dramatic abyssal lightning strike right as the stadium crowd erupts (or high storm setting)!
    if (params.storm > 0.25 && !params.soloCompare) {
      const boltDelay = phraseId === "ignis" ? 0.06 : 0.18;
      triggerLightningThunder(0.65 + params.storm * 0.35, responseStart + boltDelay);
    }

    ritualState.invokeAt = now;
    ritualState.callStart = now;
    ritualState.callEnd = now + callDur;
    ritualState.responseStart = responseStart;
    ritualState.responseEnd = responseStart + responseDur;
    ritualState.decayEnd = responseStart + responseDur + (params.layers.reverb && !params.soloCompare ? 3.2 : 0.45);
    ritualState.phase = "call";

    return {
      phraseId,
      callDur,
      responseStartOffset: responseStart - now,
      responseDur,
      totalDur: ritualState.decayEnd - now,
    };
  }

  // Live Microphone Recording ("Mów jako Czarnoksiężnik")
  async function startMicRecording() {
    if (isRecordingMic) return false;
    const c = ensureContext();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone API is unavailable in this browser.");
    }
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const source = c.createMediaStreamSource(micStream);
    const proc = c.createScriptProcessor(4096, 1, 1);
    micChunks = [];
    proc.onaudioprocess = (ev) => {
      if (!isRecordingMic) return;
      const inp = ev.inputBuffer.getChannelData(0);
      micChunks.push(new Float32Array(inp));
      // Cap single ritual decree at 6 seconds to keep stadium response snappy
      if (c.currentTime - micRecordStart > 6.0) {
        stopMicRecordingAndInvoke();
      }
    };
    const silentMute = c.createGain();
    silentMute.gain.value = 0;
    source.connect(proc);
    proc.connect(silentMute);
    silentMute.connect(c.destination);
    micRecorderNode = { source, proc, silentMute };
    isRecordingMic = true;
    micRecordStart = c.currentTime;
    ritualState.phase = "recording";
    ritualState.activePhraseId = "mic";
    return true;
  }

  async function stopMicRecordingAndInvoke() {
    if (!isRecordingMic) return null;
    isRecordingMic = false;
    if (micRecorderNode) {
      try { micRecorderNode.source.disconnect(); } catch {}
      try { micRecorderNode.proc.disconnect(); } catch {}
      try { micRecorderNode.silentMute.disconnect(); } catch {}
      micRecorderNode = null;
    }
    if (micStream) {
      for (const tr of micStream.getTracks()) tr.stop();
      micStream = null;
    }
    const totalLen = micChunks.reduce((s, a) => s + a.length, 0);
    if (!ctx || totalLen < Math.floor(ctx.sampleRate * 0.18)) {
      ritualState.phase = "idle";
      return null;
    }
    const raw = ctx.createBuffer(1, totalLen, ctx.sampleRate);
    const dst = raw.getChannelData(0);
    let off = 0;
    for (const chunk of micChunks) {
      dst.set(chunk, off);
      off += chunk.length;
    }
    micChunks = [];
    micBuffer = trimAndNormalizeBuffer(ctx, raw);
    return await invokeRitual("mic");
  }

  function rmsOf(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length);
  }

  function getTelemetry() {
    const now = ctx ? ctx.currentTime : 0;
    if (isRecordingMic) {
      ritualState.phase = "recording";
    } else if (ritualState.invokeAt > 0) {
      if (now < ritualState.callEnd) ritualState.phase = "call";
      else if (now < ritualState.responseStart) ritualState.phase = "wave";
      else if (now < ritualState.responseEnd) ritualState.phase = "response";
      else if (now < ritualState.decayEnd) ritualState.phase = "decay";
      else ritualState.phase = "idle";
    }

    let sorcRms = 0, crowdRms = 0, masterRms = 0;
    if (sorcererAnalyser) {
      sorcererAnalyser.getFloatTimeDomainData(sorcTimeBuf);
      sorcRms = clamp(rmsOf(sorcTimeBuf) * 4.2, 0, 1);
    }
    if (crowdAnalyser) {
      crowdAnalyser.getFloatTimeDomainData(crowdTimeBuf);
      crowdRms = clamp(rmsOf(crowdTimeBuf) * 3.8, 0, 1);
    }
    if (masterAnalyser) {
      masterAnalyser.getFloatTimeDomainData(masterTimeBuf);
      masterRms = clamp(rmsOf(masterTimeBuf) * 3.6, 0, 1);
    }

    const waveProgress = ritualState.phase === "wave"
      ? clamp((now - ritualState.callEnd) / Math.max(0.05, ritualState.responseStart - ritualState.callEnd), 0, 1)
      : ritualState.phase === "response"
        ? clamp((now - ritualState.responseStart) / Math.max(0.1, ritualState.responseEnd - ritualState.responseStart), 0, 1)
        : 0;

    const totalProgress = ritualState.decayEnd > ritualState.invokeAt
      ? clamp((now - ritualState.invokeAt) / (ritualState.decayEnd - ritualState.invokeAt), 0, 1)
      : 0;

    const boltAge = ritualState.lightningEventAt > 0 ? now - ritualState.lightningEventAt : 99;
    const lightningFlash = boltAge >= 0 && boltAge < 0.75
      ? ritualState.lightningStrength * Math.exp(-boltAge * 6.5) * (0.65 + 0.35 * Math.sin(boltAge * 95))
      : 0;

    return {
      phase: ritualState.phase,
      phraseId: ritualState.activePhraseId,
      sorcLevel: sorcRms,
      crowdLevel: crowdRms,
      masterLevel: masterRms,
      waveProgress,
      totalProgress,
      lightningFlash: clamp(lightningFlash, 0, 1.3),
      sorcWave: sorcTimeBuf,
      crowdWave: crowdTimeBuf,
      masterWave: masterTimeBuf,
      isRecordingMic,
      hasMicBuffer: !!micBuffer,
      cultistCount: params.soloCompare ? 1 : Math.round(50 + params.crowdSize * 9950),
    };
  }

  function setParams(patch = {}) {
    for (const k of ["crowdSize", "timingSpread", "pitchSpread", "subWeight", "reverbMix", "storm", "ambient"]) {
      if (typeof patch[k] === "number" && Number.isFinite(patch[k])) params[k] = clamp(patch[k], 0, 1);
    }
    if (typeof patch.soloCompare === "boolean") params.soloCompare = patch.soloCompare;
    if (patch.layers && typeof patch.layers === "object") {
      for (const lk of Object.keys(params.layers)) {
        if (typeof patch.layers[lk] === "boolean") params.layers[lk] = patch.layers[lk];
      }
    }
    syncAudioParams();
    return getParams();
  }

  function getParams() {
    return { ...params, layers: { ...params.layers } };
  }

  function dispose() {
    stopScheduledRitual();
    if (isRecordingMic) stopMicRecordingAndInvoke().catch(() => {});
    if (ambientNodes) {
      try { ambientNodes.wind.stop(); } catch {}
      try { ambientNodes.lfo.stop(); } catch {}
      try { ambientNodes.drone.stop(); } catch {}
      ambientNodes = null;
    }
  }

  return {
    ensureContext,
    preloadPhrase,
    invokeRitual,
    triggerLightningThunder,
    startMicRecording,
    stopMicRecordingAndInvoke,
    stopScheduledRitual,
    setAmbienceActive,
    setListenerPose,
    setParams,
    getParams,
    getTelemetry,
    dispose,
  };
}
