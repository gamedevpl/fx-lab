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
    responseLatin: "Semper Aeterna",
    tabEn: "Umbra Aeterna",
    tabPl: "Umbra Aeterna",
    en: "Umbra Aeterna — Eternal Shadow",
    pl: "Umbra Aeterna — Wieczny Cień",
    noteEn: "Solemn call from the obsidian dais answered by a thunderous 10,000-throat oath across 3 stadium tiers.",
    notePl: "Uroczyste wezwanie z tronu, na które cały stadion odpowiada gromką przysięgą „Semper Aeterna”.",
    accent: "#38bdf8",
    defaults: { crowdSize: 1.0, timingSpread: 0.62, pitchSpread: 0.60, subWeight: 0.66, reverbMix: 0.76, storm: 0.55 },
  },
  {
    id: "sanguis",
    stepId: "C2",
    era: "RITUAL 02",
    latin: "Sanguis… Noctis",
    responseLatin: "Sanguis Noctis",
    responseKickerEn: "TEN THOUSAND VOICES ERUPT IN A PRIMAL WAR CRY",
    responseKickerPl: "DZIESIĘĆ TYSIĘCY GARDEŁ WYBUCHA RYTUALNYM OKRZYKIEM",
    tabEn: "Sanguis Noctis",
    tabPl: "Sanguis Noctis",
    en: "Sanguis Noctis — Primal Legion Roar",
    pl: "Sanguis Noctis — Pierwotny Ryk Legionu",
    noteEn: "The sorcerer invokes the blood of the night; 10,000 cultists erupt in a primal tribal stadium war cry.",
    notePl: "Czarnoksiężnik wzywa krew nocy — cały stadion wybucha pierwotnym, plemiennym okrzykiem wojennym w stylu Haka.",
    accent: "#60a5fa",
    defaults: { crowdSize: 1.0, timingSpread: 0.44, pitchSpread: 0.58, subWeight: 0.72, reverbMix: 0.74, storm: 0.50 },
  },
  {
    id: "ignis",
    stepId: "C3",
    era: "RITUAL 03",
    latin: "Ex Tenebris… Ignis",
    responseLatin: "Ignis et Sanguis",
    tabEn: "Ex Tenebris",
    tabPl: "Ex Tenebris",
    en: "Ex Tenebris — Fire & Storm",
    pl: "Ex Tenebris — Ogień i Burza",
    noteEn: "The stadium roars back Fire & Blood while distant lightning splits the cathedral vault overhead.",
    notePl: "Trybuny odpowiadają „Ignis et Sanguis”, a nad sklepieniem katedry uderza odległa błyskawica.",
    accent: "#7dd3fc",
    defaults: { crowdSize: 1.0, timingSpread: 0.64, pitchSpread: 0.64, subWeight: 0.72, reverbMix: 0.78, storm: 0.85 },
  },
  {
    id: "dominus",
    stepId: "C4",
    era: "RITUAL 04",
    latin: "Veni… Dominus",
    responseLatin: "Ave Dominus",
    tabEn: "Veni Dominus",
    tabPl: "Veni Dominus",
    en: "Veni Dominus — Legion Salute",
    pl: "Veni Dominus — Salut Legionu",
    noteEn: "Tight, disciplined legion salute — 10,000 cultists hail the Sovereign of the Void in heavy unison.",
    notePl: "Zwarty salut legionu — 10 000 okultystów wita władcę potężnym „Ave Dominus”.",
    accent: "#818cf8",
    defaults: { crowdSize: 0.95, timingSpread: 0.34, pitchSpread: 0.50, subWeight: 0.80, reverbMix: 0.76, storm: 0.50 },
  },
  {
    id: "mors",
    stepId: "C5",
    era: "RITUAL 05",
    latin: "Mors… Invicta",
    responseLatin: "Gloria Morti",
    tabEn: "Mors Invicta",
    tabPl: "Mors Invicta",
    en: "Mors Invicta — Death Unconquered",
    pl: "Mors Invicta — Śmierć Niezwyciężona",
    noteEn: "Maximum chaotic spread & deepest abyssal cavern decay — an overwhelming wall of ten thousand voices.",
    notePl: "Maksymalny rozrzut czasowy i najgłębszy pogłos otchłani — ściana dziesięciu tysięcy gardeł.",
    accent: "#fb7185",
    defaults: { crowdSize: 1.0, timingSpread: 0.76, pitchSpread: 0.72, subWeight: 0.78, reverbMix: 0.84, storm: 0.70 },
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

function mix(a, b, t) {
  return a + (b - a) * t;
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

// Synthesize a colossal 6.4-second subterranean obsidian stadium impulse response with cross-arena slapback!
function synthObsidianStadiumIr(ctx, durationSec = 6.4) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(2, len, sr);
  const rng = mulberry32(133791);

  // Authentic colossal stone stadium cross-wall & vaulted dome discrete echoes (ms, amp, L/R bias)
  const stadiumSlaps = [
    [138, 0.34, -0.55], [194, 0.30,  0.60], [276, 0.25, -0.45],
    [362, 0.21,  0.50], [485, 0.16, -0.30], [628, 0.12,  0.35],
  ];

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    // 1. Sculpted early stone terrace reflections (18ms..125ms)
    const earlyCount = 26;
    for (let e = 0; e < earlyCount; e++) {
      const tMs = 18 + (e / earlyCount) * 106 + (rng() - 0.5) * 6;
      const idx = Math.floor((tMs / 1000) * sr);
      if (idx < len) {
        const sign = (e + ch) % 2 === 0 ? 1 : -1;
        const amp = 0.26 * Math.exp(-tMs / 90) * (0.65 + rng() * 0.55);
        out[idx] += sign * amp;
        if (idx + 1 < len) out[idx + 1] += sign * amp * 0.55;
        if (idx + 2 < len) out[idx + 2] += sign * amp * 0.25;
      }
    }

    // 1B. Distinct darkened cross-stadium slapback bursts (smears 18ms stone cluster for realistic arena wall bounce!)
    for (const [tMs, sAmp, bias] of stadiumSlaps) {
      const chGain = ch === 0 ? (1.0 - bias * 0.45) : (1.0 + bias * 0.45);
      const baseIdx = Math.floor((tMs / 1000) * sr);
      const burstLen = Math.floor(0.024 * sr);
      let blp = 0;
      for (let j = 0; j < burstLen && baseIdx + j < len; j++) {
        const env = Math.sin((j / burstLen) * Math.PI);
        blp += 0.16 * ((rng() * 2 - 1) - blp);
        out[baseIdx + j] += blp * env * sAmp * chGain;
      }
    }

    // 2. Massive diffuse cavernous stadium tail with progressive air-absorption LPF
    let lp1 = 0, lp2 = 0;
    let b0 = 0, b1 = 0, b2 = 0;
    const preDelaySamples = Math.floor(0.052 * sr);
    for (let i = preDelaySamples; i < len; i++) {
      const t = (i - preDelaySamples) / sr;
      const attack = Math.min(1, t / 0.15);
      const decay = 0.58 * Math.exp(-t / 1.55) + 0.42 * Math.exp(-t / 3.15);
      const white = rng() * 2 - 1;
      b0 = 0.996 * b0 + white * 0.055;
      b1 = 0.975 * b1 + white * 0.11;
      b2 = 0.880 * b2 + white * 0.22;
      const colored = b0 + b1 + b2 + white * 0.12;
      const alpha = clamp(0.30 * Math.exp(-t * 0.48) + 0.042, 0.038, 0.34);
      lp1 += alpha * (colored - lp1);
      lp2 += alpha * 1.15 * (lp1 - lp2);
      out[i] += lp2 * attack * decay * 0.54;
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

// Time-Preserving Granular Overlap-Add (OLA) Pitch Shifter:
// Shifts pitch by `semitones` while keeping 100.0% EXACT SYLLABLE TIMING & DURATION!
// Randomized Hann-window grain jitter decorrelates phase completely -> ZERO comb-filtering, ZERO tempo drift!
function pitchShiftBufferOLA(ctx, srcBuf, semitones, seed = 101) {
  const src = srcBuf.getChannelData(0);
  const sr = srcBuf.sampleRate;
  const len = src.length;
  const outBuf = ctx.createBuffer(1, len, sr);
  const out = outBuf.getChannelData(0);
  const weight = new Float32Array(len);

  const ratio = Math.pow(2, semitones / 12);
  const grainLen = Math.max(512, Math.floor(sr * 0.038)); // 38ms vocal grain (clean speech formants!)
  const hop = Math.floor(grainLen / 4);                   // 4x overlap -> silky smooth!
  const jitterMax = Math.floor(sr * 0.005);               // +-5ms random micro-phase decorrelation
  const rng = mulberry32(seed >>> 0);

  // Precompute Hann window
  const win = new Float32Array(grainLen);
  for (let i = 0; i < grainLen; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grainLen - 1)));
  }

  for (let pos = 0; pos < len; pos += hop) {
    const jitter = Math.floor((rng() * 2 - 1) * jitterMax);
    const readOrigin = Math.max(0, Math.min(len - 2, pos + jitter));
    for (let i = 0; i < grainLen; i++) {
      const dstIdx = pos + i;
      if (dstIdx >= len) break;
      const fRead = readOrigin + i * ratio;
      const idx0 = Math.floor(fRead);
      if (idx0 >= len - 1) break;
      const frac = fRead - idx0;
      const sample = src[idx0] + (src[idx0 + 1] - src[idx0]) * frac;
      const w = win[i];
      out[dstIdx] += sample * w;
      weight[dstIdx] += w;
    }
  }

  for (let i = 0; i < len; i++) {
    if (weight[i] > 1e-4) out[i] /= weight[i];
  }
  return outBuf;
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
  let crowdStadiumIn = null;
  let stadiumSlapWet = null;
  let crowdSectors = []; // 6 real 3D HRTF PannerNodes placed around the cathedral stadium tiers!
  let thunderBus = null;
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
  let ambWhisperTimer = null;
  let ambActive = true;
  let noiseBuf = null;
  let softClipCurve = null;

  const SORCERER_WORLD_POS = [0.0, 2.85, -0.35];
  const listenerPose = {
    pos: [0.0, 2.85, 4.2],
    fwd: [0.0, 0.0, -1.0],
    up:  [0.0, 1.0, 0.0],
  };

  const stemCache = new Map(); // `${phraseId}_${slot}` -> AudioBuffer
  const olaBankCache = new Map(); // cacheKey -> { subOct, subFifth, lowBar, midLow, midHigh, highAlto, zealotTop }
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
    reverbMix: 0.76,     // 0..1 -> obsidian cavern-stadium IR wet mix
    storm: 0.65,         // 0..1 -> lightning crack & cavern thunder intensity
    ambient: 0.62,       // 0..1 -> living 3D cultist murmurs, whispers & abyssal chasm draft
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

    // TRUE STADIUM ACOUSTIC BUS (gives every crowd chant & Live Mic repeat that colossal stone-arena signature!):
    //  - Concrete chest warmth (210 Hz +4.2 dB) + arena vocal projection scoop (1120 Hz +3.8 dB) + distance air LPF (4400 Hz)
    //  - Subtle air-pressure overload soft saturation fusing 36 clusters into 10,000 indistinguishable throats
    //  - 4-Tap Cross-Stadium Stone Slapback Delay Network (155ms L, 235ms R, 360ms L, 515ms R) -> Reverb!
    crowdStadiumIn = ctx.createGain();
    crowdStadiumIn.gain.value = 1.0;
    const stadChest = ctx.createBiquadFilter();
    stadChest.type = "peaking";
    stadChest.frequency.value = 210;
    stadChest.Q.value = 0.85;
    stadChest.gain.value = 4.2;

    const stadProj = ctx.createBiquadFilter();
    stadProj.type = "peaking";
    stadProj.frequency.value = 1120;
    stadProj.Q.value = 1.05;
    stadProj.gain.value = 3.8;

    const stadAir = ctx.createBiquadFilter();
    stadAir.type = "lowpass";
    stadAir.frequency.value = 4400;

    const stadSat = ctx.createWaveShaper();
    stadSat.curve = makeSoftClipCurve(1.85, 1024);
    stadSat.oversample = "2x";

    crowdStadiumIn.connect(stadChest);
    stadChest.connect(stadProj);
    stadProj.connect(stadAir);
    stadAir.connect(stadSat);
    stadSat.connect(crowdBus);

    // 4-Tap Cross-Stadium Stone Wall Slapback Network (classic colossal stadium echo bounce!)
    stadiumSlapWet = ctx.createGain();
    stadiumSlapWet.gain.value = params.layers.reverb && !params.soloCompare ? 0.56 : 0.0001;
    const slapTaps = [
      { delay: 0.155, lpf: 2250, pan: -0.76, gain: 0.42 },
      { delay: 0.235, lpf: 1620, pan:  0.76, gain: 0.35 },
      { delay: 0.365, lpf: 1120, pan: -0.54, gain: 0.26 },
      { delay: 0.520, lpf:  790, pan:  0.54, gain: 0.18 },
    ];
    for (const tap of slapTaps) {
      const dly = ctx.createDelay(0.75);
      dly.delayTime.value = tap.delay;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = tap.lpf;
      const pan = ctx.createStereoPanner();
      pan.pan.value = tap.pan;
      const g = ctx.createGain();
      g.gain.value = tap.gain;
      stadSat.connect(dly);
      dly.connect(lp);
      lp.connect(pan);
      pan.connect(g);
      g.connect(stadiumSlapWet);
    }
    stadiumSlapWet.connect(crowdBus);

    // 6 Real 3D HRTF Spatial Sectors anchored to the physical cathedral stadium amphitheater tiers!
    // Tuned refDistance=44m & rolloff=0.52 so 10,000 shouting cultists hit like a colossal surround tidal wave even from the Throne!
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
      p.refDistance = 44.0;
      p.maxDistance = 200.0;
      p.rolloffFactor = 0.52;
      if (p.positionX) {
        p.positionX.value = sx;
        p.positionY.value = sy;
        p.positionZ.value = sz;
      } else {
        p.setPosition(sx, sy, sz);
      }
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 5400;
      p.connect(lp);
      lp.connect(crowdStadiumIn);
      return { panner: p, lp, pos: [sx, sy, sz] };
    });

    // Dedicated full-punch Cinema Thunder Bus + 3D Spatial Panner (connected to masterComp right after masterComp creation!)
    thunderBus = ctx.createGain();
    thunderBus.gain.value = 1.15;

    thunderPanner = ctx.createPanner();
    thunderPanner.panningModel = "HRTF";
    thunderPanner.distanceModel = "inverse";
    thunderPanner.refDistance = 42.0;
    thunderPanner.maxDistance = 180.0;
    thunderPanner.rolloffFactor = 0.55;
    if (thunderPanner.positionX) {
      thunderPanner.positionX.value = 0;
      thunderPanner.positionY.value = 26;
      thunderPanner.positionZ.value = -3.6;
    } else {
      thunderPanner.setPosition(0, 26, -3.6);
    }
    thunderPanner.connect(thunderBus);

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
    reverbNode.buffer = synthObsidianStadiumIr(ctx, 6.4);
    reverbGain = ctx.createGain();
    reverbGain.gain.value = params.layers.reverb ? params.reverbMix * 0.92 : 0.0001;
    // Feed cross-stadium slapback gently into the 6.4s cathedral reverb for endless arena depth!
    const slapToRev = ctx.createGain();
    slapToRev.gain.value = 0.45;
    stadiumSlapWet.connect(slapToRev);
    slapToRev.connect(reverbSend);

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
    // Higher threshold (-8.5 dB) preserves huge spine-tingling dynamic contrast between 1 frail sorcerer & 10,000 roaring cultists!
    masterComp.threshold.value = -8.5;
    masterComp.knee.value = 14;
    masterComp.ratio.value = 2.6;
    masterComp.attack.value = 0.012;
    masterComp.release.value = 0.22;

    masterLimiter = ctx.createDynamicsCompressor();
    masterLimiter.threshold.value = -1.2;
    masterLimiter.knee.value = 3.5;
    masterLimiter.ratio.value = 18;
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
    thunderBus.connect(masterComp);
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

    // Dynamic live 3D Sorcerer position + physical distance air-absorption & wet/dry balance!
    const sp = listenerPose.sorcPos || SORCERER_WORLD_POS;
    if (sorcPanner) {
      if (sorcPanner.positionX) {
        sorcPanner.positionX.setTargetAtTime(sp[0], t, 0.04);
        sorcPanner.positionY.setTargetAtTime(sp[1], t, 0.04);
        sorcPanner.positionZ.setTargetAtTime(sp[2], t, 0.04);
      } else {
        sorcPanner.setPosition(sp[0], sp[1], sp[2]);
      }
    }
    const dx = pos[0] - sp[0];
    const dy = pos[1] - sp[1];
    const dz = pos[2] - sp[2];
    const distSorc = Math.hypot(dx, dy, dz);
    if (sorcAirLp) {
      // Close up (1-4m): razor-crisp bitter rasp ~7200 Hz; far Tier 5 stadium (50m+): distant cavernous ~1150 Hz!
      const lpHz = clamp(7200 * Math.exp(-Math.max(0, distSorc - 3.0) * 0.046), 1150, 7200);
      sorcAirLp.frequency.setTargetAtTime(lpHz, t, 0.05);
    }
    if (sorcDistRevGain) {
      // Farther from sorcerer -> voice melts deeper into huge cathedral reverb; right next to him -> intimate & dry!
      const revScale = (!params.soloCompare && params.layers.reverb)
        ? clamp(0.22 + Math.max(0, distSorc - 3.2) * 0.024, 0.20, 0.96) * params.reverbMix
        : 0.0001;
      sorcDistRevGain.gain.setTargetAtTime(Math.max(0.0001, revScale), t, 0.06);
    }

    // Dynamic air-absorption per stadium crowd sector based on real 3D camera distance!
    for (let i = 0; i < crowdSectors.length; i++) {
      const sec = crowdSectors[i];
      const sd = Math.hypot(pos[0] - sec.pos[0], pos[1] - sec.pos[1], pos[2] - sec.pos[2]);
      const cut = clamp(6800 * Math.exp(-Math.max(0, sd - 12.0) * 0.026), 1450, 6800);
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
    if (pose.sorcPos) {
      listenerPose.sorcPos = pose.sorcPos;
    }
    applyListenerPose();
  }

  let aftermathSilence = false;

  function triggerAmbientPhantomWhisper() {
    if (!ctx || !ambientNodes || !ambActive || aftermathSilence || params.ambient < 0.08 || params.soloCompare) return;
    // Stay hushed while the sorcerer is speaking or during Finale/Aftermath!
    if (ritualState.phase === "call" || ritualState.phase === "recording" || ritualState.phase === "finale" || ritualState.phase === "aftermath") return;
    const t = ctx.currentTime + 0.02;
    const rng = mulberry32((Date.now() ^ Math.floor(t * 1000)) >>> 0);
    const dur = 0.75 + rng() * 0.95;

    // Synthesize BOTH eerie sibilant whispers AND hushed feverish low-voiced occult prayers from random dark tiers!
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;

    const f1 = ctx.createBiquadFilter();
    f1.type = "bandpass";
    f1.Q.value = 3.8 + rng() * 2.4;
    const startHz = 520 + rng() * 540;
    f1.frequency.setValueAtTime(startHz, t);
    f1.frequency.exponentialRampToValueAtTime(1180 + rng() * 900, t + dur * 0.45);
    f1.frequency.exponentialRampToValueAtTime(460 + rng() * 400, t + dur);

    const sib = ctx.createBiquadFilter();
    sib.type = "peaking";
    sib.frequency.value = 2500 + rng() * 950;
    sib.Q.value = 2.0;
    sib.gain.value = 5.5;

    const g = ctx.createGain();
    const peak = (0.11 + rng() * 0.09) * params.ambient * (0.4 + params.crowdSize * 0.6);
    g.gain.setValueAtTime(0.0001, t);
    // 3-4 hurried whispered zealot prayer syllables ("shh-va… um-bra… san-guis…")
    g.gain.linearRampToValueAtTime(peak, t + dur * 0.14);
    g.gain.linearRampToValueAtTime(peak * 0.22, t + dur * 0.32);
    g.gain.linearRampToValueAtTime(peak * 0.94, t + dur * 0.50);
    g.gain.linearRampToValueAtTime(peak * 0.26, t + dur * 0.68);
    g.gain.linearRampToValueAtTime(peak * 0.78, t + dur * 0.82);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const sec = crowdSectors[Math.floor(rng() * crowdSectors.length)]?.panner || masterIn;
    src.connect(f1);
    f1.connect(sib);
    sib.connect(g);
    g.connect(sec);

    // 55% of the time, layer a hushed low-register muttered Gregorian zealot voice underneath the whisper!
    if (rng() < 0.55) {
      const vOsc = ctx.createOscillator();
      vOsc.type = "sawtooth";
      const baseHz = 78 + rng() * 44;
      vOsc.frequency.setValueAtTime(baseHz, t);
      vOsc.frequency.linearRampToValueAtTime(baseHz * (0.94 + rng() * 0.12), t + dur * 0.55);
      vOsc.frequency.linearRampToValueAtTime(baseHz * 0.90, t + dur);

      const vf1 = ctx.createBiquadFilter();
      vf1.type = "bandpass";
      vf1.frequency.setValueAtTime(360 + rng() * 180, t);
      vf1.frequency.linearRampToValueAtTime(580 + rng() * 220, t + dur * 0.5);
      vf1.Q.value = 3.2;

      const vg = ctx.createGain();
      const vPeak = peak * 0.34;
      vg.gain.setValueAtTime(0.0001, t);
      vg.gain.linearRampToValueAtTime(vPeak, t + dur * 0.16);
      vg.gain.linearRampToValueAtTime(vPeak * 0.25, t + dur * 0.38);
      vg.gain.linearRampToValueAtTime(vPeak * 0.85, t + dur * 0.58);
      vg.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      vOsc.connect(vf1);
      vf1.connect(vg);
      vg.connect(sec);
      vOsc.start(t);
      vOsc.stop(t + dur + 0.06);
    }

    if (params.layers.reverb) {
      const wr = ctx.createGain();
      wr.gain.value = 0.55 * params.reverbMix;
      g.connect(wr);
      wr.connect(reverbSend);
    }
    src.start(t, rng() * 2.0);
    src.stop(t + dur + 0.08);
  }

  function startAbyssalAmbience() {
    if (!ctx || ambientNodes) return;
    const ambMaster = ctx.createGain();
    ambMaster.gain.value = params.ambient * 0.22;
    const ambDuck = ctx.createGain();
    ambDuck.gain.value = 1.0;
    ambDuck.connect(ambMaster);
    ambMaster.connect(masterIn);

    const stopList = [];

    // 1. Subterranean Chasm Draft + Hollow Cathedral Vault Air + 46 Hz Obsidian Sub-Drone
    const wind = ctx.createBufferSource();
    wind.buffer = noiseBuf;
    wind.loop = true;
    const windBp = ctx.createBiquadFilter();
    windBp.type = "bandpass";
    windBp.frequency.value = 165;
    windBp.Q.value = 1.3;
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.09;
    const windLfoG = ctx.createGain();
    windLfoG.gain.value = 65;
    windLfo.connect(windLfoG);
    windLfoG.connect(windBp.frequency);
    const windG = ctx.createGain();
    windG.gain.value = 0.42;
    wind.connect(windBp);
    windBp.connect(windG);
    windG.connect(ambDuck);

    const vaultAir = ctx.createBufferSource();
    vaultAir.buffer = noiseBuf;
    vaultAir.loop = true;
    const vaultBp = ctx.createBiquadFilter();
    vaultBp.type = "bandpass";
    vaultBp.frequency.value = 430;
    vaultBp.Q.value = 2.4;
    const vaultG = ctx.createGain();
    vaultG.gain.value = 0.16;
    vaultAir.connect(vaultBp);
    vaultBp.connect(vaultG);
    vaultG.connect(ambDuck);

    const drone = ctx.createOscillator();
    drone.type = "sawtooth";
    drone.frequency.value = 46.25; // F#1 obsidian stone hum
    const droneLp = ctx.createBiquadFilter();
    droneLp.type = "lowpass";
    droneLp.frequency.value = 105;
    const droneG = ctx.createGain();
    droneG.gain.value = 0.16;
    drone.connect(droneLp);
    droneLp.connect(droneG);
    droneG.connect(ambDuck);

    wind.start(0, 0.2);
    vaultAir.start(0, 1.7);
    windLfo.start();
    drone.start();
    stopList.push(wind, vaultAir, windLfo, drone);

    // 2. LIVING 3D SPATIALIZED 10,000-CULTIST MURMUR & WHISPER BED (Left, Center, Right stadium sectors!)
    // Warm human-formant crowd rumble + asynchronous hushed sibilance so the vast stadium ALWAYS feels inhabited!
    const murmurConfigs = [
      { sector: 0, offset: 0.4, fLow: 280, fMid: 720,  fSib: 2350, lfoHz: 0.14, gain: 0.48 },
      { sector: 1, offset: 1.5, fLow: 245, fMid: 640,  fSib: 2780, lfoHz: 0.19, gain: 0.52 },
      { sector: 2, offset: 2.6, fLow: 310, fMid: 810,  fSib: 2150, lfoHz: 0.11, gain: 0.48 },
    ];
    for (const mc of murmurConfigs) {
      const mSrc = ctx.createBufferSource();
      mSrc.buffer = noiseBuf;
      mSrc.loop = true;

      // Muffled throat murmur (chest + vowel formant)
      const bpLow = ctx.createBiquadFilter();
      bpLow.type = "bandpass";
      bpLow.frequency.value = mc.fLow;
      bpLow.Q.value = 2.0;

      const bpMid = ctx.createBiquadFilter();
      bpMid.type = "bandpass";
      bpMid.frequency.value = mc.fMid;
      bpMid.Q.value = 2.4;

      // Eerie hushed sibilant whisper shimmer ("shhh… sss…")
      const bpSib = ctx.createBiquadFilter();
      bpSib.type = "bandpass";
      bpSib.frequency.value = mc.fSib;
      bpSib.Q.value = 3.2;

      const gLow = ctx.createGain(); gLow.gain.value = 0.55;
      const gMid = ctx.createGain(); gMid.gain.value = 0.36;
      const gSib = ctx.createGain(); gSib.gain.value = 0.14;

      const secGain = ctx.createGain();
      secGain.gain.value = mc.gain;
      // Slow breathing LFO so crowd murmurs undulate organically across left/center/right stands!
      const lfo = ctx.createOscillator();
      lfo.frequency.value = mc.lfoHz;
      const lfoAmp = ctx.createGain();
      lfoAmp.gain.value = mc.gain * 0.35;
      lfo.connect(lfoAmp);
      lfoAmp.connect(secGain.gain);

      const secDuck = ctx.createGain();
      secDuck.gain.value = params.ambient * 0.34;
      mSrc.connect(bpLow); bpLow.connect(gLow); gLow.connect(secGain);
      mSrc.connect(bpMid); bpMid.connect(gMid); gMid.connect(secGain);
      mSrc.connect(bpSib); bpSib.connect(gSib); gSib.connect(secGain);
      secGain.connect(secDuck);
      secDuck.connect(crowdSectors[mc.sector]?.panner || ambDuck);

      mSrc.start(0, mc.offset);
      lfo.start();
      stopList.push(mSrc, lfo);
      mc.secDuck = secDuck;
    }

    ambientNodes = {
      stopList,
      ambGain: ambMaster,
      ambDuck,
      murmurDucks: murmurConfigs.map((m) => m.secDuck),
    };

    // Periodic 3D phantom cultist whispers & hushed Latin muttering echoing continuously across dark balconies!
    if (ambWhisperTimer) clearInterval(ambWhisperTimer);
    ambWhisperTimer = setInterval(() => {
      if (Math.random() < 0.80) triggerAmbientPhantomWhisper();
    }, 1550);
  }

  function setAftermathSilence(silent) {
    aftermathSilence = !!silent;
    if (!ambientNodes || !ctx) return;
    const t = ctx.currentTime;
    const mBase = (ambActive && !aftermathSilence && !params.soloCompare)
      ? params.ambient * 0.34 * (0.3 + params.crowdSize * 0.7)
      : 0.0001;
    for (const md of ambientNodes.murmurDucks) {
      md.gain.cancelScheduledValues(t);
      md.gain.setTargetAtTime(Math.max(0.0001, mBase), t, aftermathSilence ? 0.35 : 0.45);
    }
    // Keep hollow cathedral wind gently breathing through the empty stone vault!
    const windBase = ambActive ? params.ambient * (aftermathSilence ? 0.28 : 0.22) : 0.0001;
    ambientNodes.ambGain.gain.setTargetAtTime(Math.max(0.0001, windBase), t, 0.35);
  }

  function resetAftermath() {
    ritualState.aftermath = false;
    ritualState.finaleStart = 0;
    ritualState.finaleEnd = 0;
    if (ritualState.phase === "aftermath") ritualState.phase = "idle";
    setAftermathSilence(false);
  }

  function setAmbienceActive(active) {
    ambActive = !!active;
    if (!ambientNodes || !ctx) return;
    const t = ctx.currentTime;
    const base = active ? params.ambient * (aftermathSilence ? 0.28 : 0.22) : 0.0001;
    ambientNodes.ambGain.gain.setTargetAtTime(Math.max(0.0001, base), t, 0.25);
    const mBase = (active && !aftermathSilence && !params.soloCompare)
      ? params.ambient * 0.34 * (0.3 + params.crowdSize * 0.7)
      : 0.0001;
    for (const md of ambientNodes.murmurDucks) {
      md.gain.setTargetAtTime(Math.max(0.0001, mBase), t, 0.25);
    }
  }

  function syncAudioParams() {
    if (!ctx) return;
    const t = ctx.currentTime;
    if (reverbGain) {
      const wet = (!params.soloCompare && params.layers.reverb) ? params.reverbMix * 0.92 : 0.0001;
      reverbGain.gain.setTargetAtTime(Math.max(0.0001, wet), t, 0.04);
    }
    if (stadiumSlapWet) {
      const slap = (!params.soloCompare && params.layers.reverb) ? (0.35 + params.reverbMix * 0.36) : 0.0001;
      stadiumSlapWet.gain.setTargetAtTime(Math.max(0.0001, slap), t, 0.04);
    }
    if (ambientNodes && ambActive) {
      ambientNodes.ambGain.gain.setTargetAtTime(Math.max(0.0001, params.ambient * (aftermathSilence ? 0.28 : 0.22)), t, 0.12);
      const mBase = (params.soloCompare || aftermathSilence) ? 0.0001 : params.ambient * 0.34 * (0.3 + params.crowdSize * 0.7);
      for (const md of ambientNodes.murmurDucks) {
        md.gain.setTargetAtTime(Math.max(0.0001, mBase), t, 0.12);
      }
    }
  }

  const SFX_NAMES = [
    "bolt_strike_1", "bolt_strike_2", "bolt_strike_3",
    "electric_arc_1", "electric_arc_2",
    "haka_crowd_sfx", "stadium_roar_bed",
    "finale_ecstasy", "finale_force_lightning",
    "finale_soul_siphon", "finale_vaporize",
  ];
  const PHRASE_STADIUM_SFX = {
    umbra:   ["umbra_stadium"],
    sanguis: ["sanguis_stadium_a", "sanguis_stadium_b", "haka_crowd_sfx"],
    ignis:   ["ignis_stadium"],
    dominus: ["dominus_stadium"],
    mors:    ["mors_stadium"],
  };
  let sfxPreloadStarted = false;
  let boltCycleIdx = 0;

  async function loadSfxStem(name) {
    const key = `sfx_${name}`;
    if (stemCache.has(key)) return stemCache.get(key);
    if (pendingLoads.has(key)) return pendingLoads.get(key);
    const p = (async () => {
      try {
        const c = ensureContext();
        const url = new URL(`${name}.mp3?v=1`, STEM_BASE).href;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const decoded = await c.decodeAudioData(await res.arrayBuffer());
        stemCache.set(key, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        pendingLoads.delete(key);
      }
    })();
    pendingLoads.set(key, p);
    return p;
  }

  function preloadSfx() {
    if (sfxPreloadStarted) return;
    sfxPreloadStarted = true;
    for (const nm of SFX_NAMES) loadSfxStem(nm).catch(() => {});
  }

  async function loadStem(phraseId, slot) {
    const key = `${phraseId}_${slot}`;
    if (stemCache.has(key)) return stemCache.get(key);
    if (pendingLoads.has(key)) return pendingLoads.get(key);
    const p = (async () => {
      try {
        const c = ensureContext();
        const url = new URL(`${key}.mp3?v=4`, STEM_BASE).href;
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
    preloadSfx();
    if (phraseId === "mic") return true;
    const stadiumBeds = PHRASE_STADIUM_SFX[phraseId] || [];
    await Promise.all([
      ...["sorcerer", "crowd1", "crowd2", "crowd3", "crowd4", "crowd5", "crowd6"].map((s) => loadStem(phraseId, s)),
      ...stadiumBeds.map((nm) => loadSfxStem(nm)),
      loadSfxStem("stadium_roar_bed"),
    ]);
    return true;
  }

  // Build & cache time-preserving granular pitch-shifted vocal choir bank (100% syllable lockstep from -12st bass to +7st zealot!)
  function getOrBuildChoralBank(cacheKey, buffers) {
    if (olaBankCache.has(cacheKey)) return olaBankCache.get(cacheKey);
    const c = ctx;
    const pick = (i) => buffers[i % buffers.length];
    const bank = {
      // Deep sub-octave (-12 st) & dark ritual fifth (-7 st) singing the EXACT WORDS in lockstep!
      subOct:   [pitchShiftBufferOLA(c, pick(0), -12.0, 1001), pitchShiftBufferOLA(c, pick(2), -11.8, 1002)],
      subFifth: [pitchShiftBufferOLA(c, pick(1),  -7.0, 1003), pitchShiftBufferOLA(c, pick(3),  -6.8, 1004)],
      // Massive baritone/tenor shouting core across all 6 actors with zero tempo drift & decorrelated phase!
      core: [
        pitchShiftBufferOLA(c, pick(0), -3.2, 1010),
        pitchShiftBufferOLA(c, pick(1), -1.8, 1011),
        pitchShiftBufferOLA(c, pick(2), -0.6, 1012),
        pitchShiftBufferOLA(c, pick(3),  0.4, 1013),
        pitchShiftBufferOLA(c, pick(4), -1.1, 1014),
        pitchShiftBufferOLA(c, pick(5),  1.4, 1015),
        pitchShiftBufferOLA(c, pick(0),  2.2, 1016),
        pitchShiftBufferOLA(c, pick(2), -2.4, 1017),
      ],
      // Fierce upper/female shouting overtone register (gives real 10,000-human spine-chilling stadium width!)
      upper: [
        pitchShiftBufferOLA(c, pick(4),  3.6, 1020),
        pitchShiftBufferOLA(c, pick(5),  4.8, 1021),
        pitchShiftBufferOLA(c, pick(4),  6.8, 1022),
        pitchShiftBufferOLA(c, pick(1),  3.2, 1023),
      ],
      raw: buffers,
    };
    olaBankCache.set(cacheKey, bank);
    return bank;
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

  // Spatialized Distant vs Close Cavern Lightning & Thunder (atmospheric, never harsh/ear-piercing!)
  function triggerLightningThunder(strength = 0.85, atTime = null, boltPos = null, opts = {}) {
    const c = ensureContext();
    preloadSfx();
    const distant = !!opts.distant;
    const tFlash = atTime ?? c.currentTime + 0.01;
    // Realistic speed-of-sound delay across the 70m cathedral chasm (~280..440 ms for distant strikes!)
    const soundDelay = distant ? (0.24 + Math.random() * 0.22) : 0.035;
    const t = tFlash + soundDelay;
    const s = clamp(strength * Math.max(0.28, params.storm), 0.12, 1.15) * (distant ? 0.48 : 0.86);
    if (params.storm <= 0.04 && distant) return;

    const bx = boltPos ? boltPos[0] : (Math.random() - 0.5) * 32.0;
    const by = boltPos ? boltPos[1] : 28.0;
    const bz = boltPos ? boltPos[2] : -10.0;
    const basePan = clamp(bx / 24.0, -0.78, 0.78);

    if (thunderPanner) {
      if (thunderPanner.positionX) {
        thunderPanner.positionX.setValueAtTime(bx, t);
        thunderPanner.positionY.setValueAtTime(by, t);
        thunderPanner.positionZ.setValueAtTime(bz, t);
      } else {
        thunderPanner.setPosition(bx, by, bz);
      }
    }
    // Brief awed hushed murmur swell from the 10,000 zealots in the dark stands when a close lightning bolt flashes!
    if (!distant && !aftermathSilence && !params.soloCompare && ambientNodes && ritualState.phase === "idle") {
      const mBase = params.ambient * 0.34 * (0.3 + params.crowdSize * 0.7);
      for (const md of ambientNodes.murmurDucks) {
        md.gain.cancelScheduledValues(tFlash);
        md.gain.setTargetAtTime(Math.max(0.0001, mBase * 1.95), tFlash + 0.08, 0.14);
        md.gain.setTargetAtTime(Math.max(0.0001, mBase), tFlash + 0.85, 0.55);
      }
      setTimeout(() => triggerAmbientPhantomWhisper(), 120);
    }
    const thunderDest = thunderPanner || thunderBus || crowdBus;
    const wideDest = thunderBus || crowdBus;

    ritualState.lightningEventAt = tFlash;
    ritualState.lightningStrength = distant ? Math.min(0.85, strength * 0.85) : clamp(strength, 0.4, 1.25);

    const boltBufs = [
      stemCache.get("sfx_bolt_strike_1"),
      stemCache.get("sfx_bolt_strike_2"),
      stemCache.get("sfx_bolt_strike_3"),
    ].filter(Boolean);
    const arcBufs = [
      stemCache.get("sfx_electric_arc_1"),
      stemCache.get("sfx_electric_arc_2"),
    ].filter(Boolean);

    if (boltBufs.length) {
      // 1. REAL CAVERN THUNDER STEM with natural distance air-absorption lowpass (never right next to your ear!)
      const bBuf = boltBufs[boltCycleIdx % boltBufs.length];
      boltCycleIdx++;
      const bSrc = trackNode(c.createBufferSource());
      bSrc.buffer = bBuf;
      bSrc.playbackRate.value = (distant ? 0.86 : 0.95) + Math.random() * 0.11;

      const airLp = c.createBiquadFilter();
      airLp.type = "lowpass";
      airLp.frequency.value = distant ? 1350 : 3800;

      const bPan = c.createStereoPanner();
      bPan.pan.value = basePan * 0.72;
      const bGain = c.createGain();
      bGain.gain.value = (distant ? 0.72 : 0.92) * s;

      bSrc.connect(airLp);
      airLp.connect(bPan);
      bPan.connect(bGain);
      bGain.connect(thunderDest);
      if (!distant) {
        const directMix = c.createGain();
        directMix.gain.value = 0.55;
        bGain.connect(directMix);
        directMix.connect(wideDest);
      }
      if (params.layers.reverb && !params.soloCompare) {
        const revS = c.createGain();
        revS.gain.value = distant ? 0.95 : 0.58;
        bGain.connect(revS);
        revS.connect(reverbSend);
      }
      bSrc.start(t);

      // 2. RESTRAINED DISTANT ELECTRIC DISCHARGE CRACKLE (high-voltage taste without harsh ear-fatigue!)
      if (arcBufs.length) {
        const aBuf = arcBufs[boltCycleIdx % arcBufs.length];
        const aSrc = trackNode(c.createBufferSource());
        aSrc.buffer = aBuf;
        aSrc.playbackRate.value = (distant ? 0.90 : 0.98) + Math.random() * 0.12;
        const arcLp = c.createBiquadFilter();
        arcLp.type = "lowpass";
        arcLp.frequency.value = distant ? 1900 : 4800;
        const aPan = c.createStereoPanner();
        aPan.pan.value = basePan;
        const aG = c.createGain();
        aG.gain.value = (distant ? 0.22 : 0.48) * s;
        aSrc.connect(arcLp);
        arcLp.connect(aPan);
        aPan.connect(aG);
        aG.connect(thunderDest);
        if (params.layers.reverb && !params.soloCompare) aG.connect(reverbSend);
        aSrc.start(tFlash + (distant ? 0.12 : 0.015), 0, distant ? 0.75 : 1.25);
      }

      // 3. Deep distant cavern sub-rumble
      const sub = trackNode(c.createOscillator());
      sub.type = "sine";
      sub.frequency.setValueAtTime(distant ? 68 : 88, t);
      sub.frequency.exponentialRampToValueAtTime(26, t + 1.15);
      const sg = c.createGain();
      sg.gain.setValueAtTime(0.0001, t);
      sg.gain.linearRampToValueAtTime((distant ? 0.24 : 0.36) * s, t + 0.04);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);
      sub.connect(sg);
      sg.connect(wideDest);
      sub.start(t);
      sub.stop(t + 1.3);
      return;
    }

    // Soft distant procedural fallback if studio SFX MP3s are still downloading
    const boom = trackNode(c.createBufferSource());
    boom.buffer = noiseBuf;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(distant ? 220 : 340, t);
    lp.frequency.exponentialRampToValueAtTime(48, t + 2.2);
    const bg = c.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.linearRampToValueAtTime(0.55 * s, t + 0.16);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
    boom.connect(lp);
    lp.connect(bg);
    bg.connect(thunderDest);
    if (params.layers.reverb && !params.soloCompare) bg.connect(reverbSend);
    boom.start(t, Math.random() * 1.0, 2.6);
  }

  // Schedule the Ancient Bitter Shouting Sorcerer Call — supports smooth `beastMorph` (0 -> 1) that progressively
  // morphs his frail human voice into a colossal multi-throat demonic Beast speaking with 10,000 absorbed souls!
  function scheduleSorcererCall(buffer, startTime, { rate = 1.02, gainScale = 1.0, maxDur = null, beastMorph = 0.0 } = {}) {
    const c = ctx;
    const dur = buffer.duration;
    const bm = clamp(beastMorph, 0, 1);

    const src = trackNode(c.createBufferSource());
    src.buffer = buffer;
    src.playbackRate.value = rate;

    // Sculpt frail bitter old-man vocal tract -> opens up low chest boom as Beast transformation takes over!
    const oldHp = c.createBiquadFilter();
    oldHp.type = "highpass";
    oldHp.frequency.value = mix(145, 52, bm);

    const raspMid = c.createBiquadFilter();
    raspMid.type = "peaking";
    raspMid.frequency.value = mix(1580, 920, bm);
    raspMid.Q.value = 1.35;
    raspMid.gain.value = mix(4.6, 6.2, bm);

    const crackle = c.createBiquadFilter();
    crackle.type = "peaking";
    crackle.frequency.value = mix(3250, 2400, bm);
    crackle.Q.value = 1.2;
    crackle.gain.value = 3.2;

    const distLp = c.createBiquadFilter();
    distLp.type = "lowpass";
    distLp.frequency.value = mix(5400, 3900, bm);

    const sat = c.createWaveShaper();
    sat.curve = bm > 0.15 ? makeSoftClipCurve(2.8 + bm * 4.8, 1024) : softClipCurve;
    sat.oversample = "2x";

    // Throat-rattle ring modulation (36 Hz demonic vocal-fry rumble fading smoothly in with beastMorph!)
    const tremGain = c.createGain();
    tremGain.gain.value = 1.0;
    if (bm > 0.10) {
      const lfo = trackNode(c.createOscillator());
      lfo.type = "sine";
      lfo.frequency.value = mix(42, 31, bm);
      const lfoDepth = c.createGain();
      lfoDepth.gain.value = bm * 0.36;
      lfo.connect(lfoDepth);
      lfoDepth.connect(tremGain.gain);
      lfo.start(startTime);
      lfo.stop(startTime + (maxDur || (dur / rate)) + 0.15);
    }

    const gain = c.createGain();
    const baseGain = (params.soloCompare ? 0.72 : 0.34) * gainScale;
    gain.gain.value = baseGain;
    if (maxDur && maxDur < dur / rate) {
      gain.gain.setValueAtTime(baseGain, startTime + Math.max(0.05, maxDur - 0.18));
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + maxDur);
    }

    src.connect(oldHp);
    oldHp.connect(raspMid);
    raspMid.connect(crackle);
    crackle.connect(distLp);
    distLp.connect(sat);
    sat.connect(tremGain);
    tremGain.connect(gain);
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

      // Progressive Demonic Sub-Octave & Abyssal Fifth Growl Layers (scales from subtle undertone -> colossal Beast!)
      if (params.subWeight > 0.15 || bm > 0.08) {
        const subLayers = bm > 0.15
          ? [
              { mult: 0.72, lpHz: 520, amp: mix(0.10, 0.72, bm), dt: 0.016, pan: -0.35 * bm },
              { mult: 0.50, lpHz: 320, amp: bm * 0.88,           dt: 0.028, pan:  0.35 * bm },
              { mult: 0.84, lpHz: 1450, amp: Math.max(0, bm - 0.35) * 0.55, dt: 0.036, pan: -0.68 },
              { mult: 0.79, lpHz: 1450, amp: Math.max(0, bm - 0.35) * 0.55, dt: 0.044, pan:  0.68 },
            ]
          : [{ mult: 0.75, lpHz: 340, amp: 0.10 * params.subWeight, dt: 0.018, pan: 0 }];

        for (const sl of subLayers) {
          if (sl.amp < 0.01) continue;
          const subSrc = trackNode(c.createBufferSource());
          subSrc.buffer = buffer;
          subSrc.playbackRate.value = Math.max(0.32, rate * sl.mult);
          const subLp = c.createBiquadFilter();
          subLp.type = "lowpass";
          subLp.frequency.value = sl.lpHz;
          const subChest = c.createBiquadFilter();
          subChest.type = "peaking";
          subChest.frequency.value = 195;
          subChest.Q.value = 0.9;
          subChest.gain.value = 3.0 + bm * 5.5;
          const subSat = c.createWaveShaper();
          subSat.curve = bm > 0.25 ? makeSoftClipCurve(3.0 + bm * 4.5, 1024) : softClipCurve;
          const subG = c.createGain();
          const sGainVal = sl.amp * gainScale * (bm > 0.2 ? 0.55 : 1.0);
          subG.gain.value = sGainVal;
          if (maxDur) {
            subG.gain.setValueAtTime(sGainVal, startTime + Math.max(0.05, maxDur - 0.22));
            subG.gain.exponentialRampToValueAtTime(0.0001, startTime + maxDur + 0.08);
          }
          subSrc.connect(subLp);
          subLp.connect(subChest);
          subChest.connect(subSat);
          subSat.connect(subG);
          if (Math.abs(sl.pan) > 0.05 && bm > 0.25) {
            const pNode = c.createStereoPanner();
            pNode.pan.value = sl.pan;
            subG.connect(pNode);
            pNode.connect(crowdBus);
            if (params.layers.reverb) {
              const br = c.createGain(); br.gain.value = 0.65;
              pNode.connect(br); br.connect(reverbSend);
            }
          } else {
            subG.connect(sorcDryBus);
          }
          subSrc.start(startTime + sl.dt);
          if (maxDur) subSrc.stop(startTime + maxDur + 0.14);
        }
      }
    }

    src.start(startTime);
    if (maxDur) src.stop(startTime + maxDur + 0.05);
    return maxDur ? Math.min(dur / rate, maxDur) : (dur / rate);
  }

  // Schedule the COLOSSAL 46-Cluster Time-Locked 2-Wave Stadium Crowd Eruption!
  // Uses time-preserving granular pitch-shifted vocal banks (-12st bass -> +7st fierce upper choir) so EVERY voice
  // slams every syllable in terrifying stadium lockstep with ZERO tempo drift & ZERO comb-filtering!
  function scheduleStadiumResponse(buffers, responseStart, bankKey = "phrase", phraseId = "umbra") {
    const c = ctx;
    if (params.soloCompare) {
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
    const bank = getOrBuildChoralBank(bankKey, buffers);
    const durs = buffers.map((b) => b.duration);
    const targetDur = durs.reduce((a, b) => a + b, 0) / durs.length;
    let maxEnd = responseStart + targetDur;

    // Extract the exact syllable RMS envelope averaged across all 6 time-locked shouting actors so the
    // 10,000-person stadium roar breathes, attacks & chants IN LOCKSTEP with every spoken Latin syllable!
    function buildSyllableGateCurve(nPts = 64, floor = 0.18) {
      const env = new Float32Array(nPts);
      let peak = 1e-4;
      for (const buf of buffers) {
        const ch = buf.getChannelData(0);
        const len = ch.length;
        for (let k = 0; k < nPts; k++) {
          const i0 = Math.floor((k / nPts) * len);
          const i1 = Math.max(i0 + 1, Math.floor(((k + 1) / nPts) * len));
          let sum = 0;
          for (let j = i0; j < i1; j += 4) sum += ch[j] * ch[j];
          const rms = Math.sqrt(sum / Math.max(1, (i1 - i0) / 4));
          env[k] += rms / buffers.length;
        }
      }
      for (let k = 0; k < nPts; k++) if (env[k] > peak) peak = env[k];
      let sm = 0;
      for (let k = 0; k < nPts; k++) {
        const norm = Math.pow(clamp(env[k] / peak, 0, 1), 0.72);
        sm = norm > sm ? (sm * 0.35 + norm * 0.65) : (sm * 0.62 + norm * 0.38);
        env[k] = floor + (1.0 - floor) * sm;
      }
      // Smooth organic stadium swell-in (first 6 bins roll outward across tiers instead of snapping 100% on ms 0!)
      env[0] = 0.001;
      if (nPts > 5) {
        env[1] *= 0.24;
        env[2] *= 0.50;
        env[3] *= 0.74;
        env[4] *= 0.90;
      }
      env[nPts - 2] *= 0.45;
      env[nPts - 1] = 0.001;
      return env;
    }

    // 0. PRIMARY 10,000-VOICE REAL STADIUM CROWD WALL:
    //    - On Sanguis Noctis: full untamed primal rugby-Haka stadium roar building organically across tiers!
    //    - On spoken Latin decrees (Umbra / Ignis / Dominus / Mors): SYLLABLE-GATED by the spoken words + -6 dB vocal
    //      intelligibility pocket @ 1.85 kHz so 10,000 throats literally ROAR THE EXACT WORDS instead of drowning them out!
    const isHakaRoar = (phraseId === "sanguis");
    if (params.layers.crowd && phraseId !== "mic") {
      const crowdScale = 0.30 + params.crowdSize * 0.70;
      const mainKey = isHakaRoar ? "sfx_sanguis_stadium_a" : `sfx_${phraseId}_stadium`;
      const mainBuf = stemCache.get(mainKey) || stemCache.get("sfx_stadium_roar_bed");
      const secBuf = isHakaRoar
        ? (stemCache.get("sfx_sanguis_stadium_b") || stemCache.get("sfx_haka_crowd_sfx"))
        : stemCache.get("sfx_stadium_roar_bed");
      const hakaExtra = isHakaRoar ? stemCache.get("sfx_haka_crowd_sfx") : null;
      const sylCurve = isHakaRoar ? null : buildSyllableGateCurve(64, 0.16);

      // Organic pre-roar stadium crowd swell (-360ms) with opening LPF so you hear 10,000 throats inhale & build!
      const swellBuf = stemCache.get("sfx_stadium_roar_bed") || mainBuf;
      if (swellBuf) {
        const sw = trackNode(c.createBufferSource());
        sw.buffer = swellBuf;
        const swLp = c.createBiquadFilter();
        swLp.type = "lowpass";
        const tSw = Math.max(c.currentTime, responseStart - 0.36);
        swLp.frequency.setValueAtTime(340, tSw);
        swLp.frequency.exponentialRampToValueAtTime(920, responseStart + 0.14);
        const swG = c.createGain();
        swG.gain.setValueAtTime(0.0001, tSw);
        swG.gain.linearRampToValueAtTime(0.28 * crowdScale, responseStart + 0.10);
        swG.gain.exponentialRampToValueAtTime(0.0001, responseStart + 0.56);
        sw.connect(swLp);
        swLp.connect(swG);
        swG.connect(crowdStadiumIn);
        sw.start(tSw, 0.15, 0.96);
      }

      // 3 Multi-Tier Stadium Crowd Waves (Lower Pit -> Mid Balconies -> Far Cathedral Rim rolling in gradually!)
      const crowdWaves = isHakaRoar ? [
        { buf: mainBuf,              dt: 0.000,                              rate: 1.00,  lpf: 4200, pan: -0.18, gain: 1.08, rev: 0.58 },
        { buf: secBuf || mainBuf,    dt: params.layers.tiers ? 0.115 : 0.020, rate: 0.965, lpf: 2650, pan:  0.62, gain: 0.80, rev: 0.84 },
        { buf: hakaExtra || mainBuf, dt: params.layers.tiers ? 0.255 : 0.042, rate: 1.032, lpf: 1650, pan: -0.68, gain: 0.64, rev: 1.15 },
      ] : [
        { buf: mainBuf,              dt: 0.000,                              rate: 1.00,  lpf: 2400, pan: -0.22, gain: 0.72, rev: 0.62 },
        { buf: secBuf || mainBuf,    dt: params.layers.tiers ? 0.105 : 0.018, rate: 0.965, lpf: 1750, pan:  0.64, gain: 0.52, rev: 0.88 },
        { buf: mainBuf,              dt: params.layers.tiers ? 0.235 : 0.036, rate: 1.032, lpf: 1200, pan: -0.68, gain: 0.42, rev: 1.18 },
      ];
      for (const cw of crowdWaves) {
        if (!cw.buf) continue;
        const src = trackNode(c.createBufferSource());
        src.buffer = cw.buf;
        src.playbackRate.value = cw.rate;
        const hp = c.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 95;
        const chest = c.createBiquadFilter();
        chest.type = "peaking";
        chest.frequency.value = 260;
        chest.Q.value = 0.85;
        chest.gain.value = 4.0;
        // Spectral vocal pocket (-6 dB @ 1.85 kHz) on spoken Latin phrases so the shouted words slice right through!
        const pocket = c.createBiquadFilter();
        pocket.type = "peaking";
        pocket.frequency.value = 1850;
        pocket.Q.value = 0.85;
        pocket.gain.value = isHakaRoar ? 0.0 : -6.2;
        const lp = c.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = cw.lpf;
        const pan = c.createStereoPanner();
        pan.pan.value = cw.pan;
        const g = c.createGain();
        const ts = responseStart + cw.dt;
        const dur = isHakaRoar
          ? Math.min(cw.buf.duration / cw.rate, Math.max(targetDur + 0.85, 3.35))
          : Math.min(cw.buf.duration / cw.rate, targetDur + 0.30);
        if (sylCurve) {
          const scaled = new Float32Array(sylCurve.length);
          const mul = cw.gain * crowdScale;
          for (let k = 0; k < sylCurve.length; k++) scaled[k] = sylCurve[k] * mul;
          g.gain.setValueCurveAtTime(scaled, ts, dur);
        } else {
          // Gradual two-stage Haka crescendo: swells smoothly across 0.65s instead of slamming at 100% instantly!
          g.gain.setValueAtTime(0.0001, ts);
          g.gain.linearRampToValueAtTime(cw.gain * crowdScale * 0.52, ts + 0.26);
          g.gain.linearRampToValueAtTime(cw.gain * crowdScale, ts + 0.65);
          g.gain.setValueAtTime(cw.gain * crowdScale * 0.92, ts + Math.max(0.75, dur - 0.58));
          g.gain.exponentialRampToValueAtTime(0.0001, ts + dur);
        }
        src.connect(hp);
        hp.connect(chest);
        chest.connect(pocket);
        pocket.connect(lp);
        lp.connect(pan);
        pan.connect(g);
        g.connect(crowdStadiumIn);
        if (params.layers.reverb) {
          const rs = c.createGain();
          rs.gain.value = cw.rev;
          g.connect(rs);
          rs.connect(reverbSend);
        }
        src.start(ts, 0, dur + 0.06);
        maxEnd = Math.max(maxEnd, ts + dur);
      }
    }

    // 1. UNISON 40-CLUSTER SHOUTING CHOIR SPEAKING THE EXACT WORDS INSIDE THE 10,000-PERSON STADIUM WALL!
    const clusterCount = params.layers.crowd
      ? Math.max(4, Math.round(6 + params.crowdSize * 34))
      : 0;

    const formantFreqs = [340, 510, 720, 980, 1320, 1750, 2280, 2900];
    const isMic = (phraseId === "mic");

    const rings = [
      { delayBase: 0.000, delayJitter: 0.042, lpfHz: isMic ? 4200 : 3750, revSend: 0.58, gainW: 1.24 },
      { delayBase: 0.088, delayJitter: 0.082, lpfHz: isMic ? 2600 : 2350, revSend: 0.86, gainW: 0.96 },
      { delayBase: 0.188, delayJitter: 0.130, lpfHz: 1450,                 revSend: 1.15, gainW: 0.78 },
    ];

    // Strong intelligible choir sitting right inside the -6 dB vocal pocket of the syllable-gated 10,000-voice stadium roar!
    const actorMixScale = isMic ? 1.85 : (isHakaRoar ? 1.10 : 1.78);
    const perClusterGain = actorMixScale / Math.sqrt(Math.max(1, clusterCount));

    // Wide 360° surround bus with vocal clarity lift (+3.8 dB @ 1.9 kHz) so EVERY spoken Latin word cuts cleanly across the arena!
    const surroundPanL = c.createStereoPanner(); surroundPanL.pan.value = -0.86;
    const surroundPanR = c.createStereoPanner(); surroundPanR.pan.value =  0.86;
    const surroundClarity = c.createBiquadFilter();
    surroundClarity.type = "peaking";
    surroundClarity.frequency.value = 1900;
    surroundClarity.Q.value = 0.9;
    surroundClarity.gain.value = isHakaRoar ? 1.2 : 3.8;
    const surroundG = c.createGain(); surroundG.gain.value = 0.62;
    surroundPanL.connect(surroundClarity);
    surroundPanR.connect(surroundClarity);
    surroundClarity.connect(surroundG);
    surroundG.connect(crowdStadiumIn);

    for (let i = 0; i < clusterCount; i++) {
      const ringIdx = params.layers.tiers ? (i < clusterCount * 0.50 ? 0 : i < clusterCount * 0.80 ? 1 : 2) : 0;
      const ring = rings[ringIdx];

      // Pick from our time-locked granular choral bank (ALL buffers share identical syllable timing!)
      let seedBuf;
      let roleGain = 1.0;
      let isSubVoice = false;
      const mod = i % 10;
      if (mod === 0 && params.subWeight > 0.12) {
        // Real vocal sub-octave (-12 st) thunder shaking the floor with the actual spoken syllables!
        seedBuf = bank.subOct[i % bank.subOct.length];
        roleGain = 1.05 * (0.45 + params.subWeight * 0.75);
        isSubVoice = true;
      } else if (mod === 3 && params.subWeight > 0.12) {
        // Ominous dark ritual fifth (-7 st) choir power chord!
        seedBuf = bank.subFifth[i % bank.subFifth.length];
        roleGain = 0.88 * (0.45 + params.subWeight * 0.70);
      } else if (mod === 6 || mod === 9) {
        // Fierce upper / female shouting overtone choir (+3.2..+6.8 st) -> spine-chilling human width!
        seedBuf = bank.upper[i % bank.upper.length];
        roleGain = 0.72 * (0.5 + params.pitchSpread * 0.6);
      } else if (mod === 1 || mod === 4) {
        // Raw fierce shouting ElevenLabs actors (crystal-clear consonant attack!)
        seedBuf = bank.raw[i % bank.raw.length];
        roleGain = 1.08;
      } else {
        // Granular decorrelated baritone/tenor mass (-3.2..+2.2 st)
        seedBuf = bank.core[i % bank.core.length];
        roleGain = 0.96;
      }

      // Only tiny micro-detune (+-18 cents max -> <1% duration drift!) so EVERY syllable stays locked in stadium unison!
      const microCents = (rng() + rng() - 1) * (16 + params.pitchSpread * 20);
      const rate = centsToRate(microCents);

      // Gaussian onset clustering: Ring 0 locks tight like a hammer, Rings 1-2 roll smoothly across the stadium!
      const gTime = (rng() + rng()) * 0.5;
      const tierOffset = params.layers.tiers ? ring.delayBase * (0.60 + params.timingSpread * 0.65) : 0;
      const jitterOffset = gTime * ring.delayJitter * (0.35 + params.timingSpread * 1.15);
      const tStart = responseStart + tierOffset + jitterOffset;

      const src = trackNode(c.createBufferSource());
      src.buffer = seedBuf;
      src.playbackRate.value = rate;

      // Per-cluster vocal-tract formant filter + air absorption
      const formF = c.createBiquadFilter();
      formF.type = "peaking";
      formF.frequency.value = isSubVoice ? 160 : formantFreqs[i % formantFreqs.length] * (0.88 + rng() * 0.24);
      formF.Q.value = isSubVoice ? 1.1 : (1.5 + rng() * 1.3);
      formF.gain.value = isSubVoice ? 5.0 : (rng() > 0.30 ? 4.2 : -3.5);

      const airLp = c.createBiquadFilter();
      airLp.type = "lowpass";
      airLp.frequency.value = isSubVoice ? 420 : ring.lpfHz * (0.86 + rng() * 0.28);

      const g = c.createGain();
      const volJitter = 0.82 + rng() * 0.36;
      g.gain.value = perClusterGain * ring.gainW * roleGain * volJitter;

      const sectorIdx = (ringIdx === 0 ? 0 : 3) + (i % 3);
      const sectorDest = crowdSectors[sectorIdx]?.panner || crowdStadiumIn;

      src.connect(formF);
      formF.connect(airLp);
      airLp.connect(g);
      g.connect(sectorDest);
      // Enveloping 360° surround bleed so the stadium literally surrounds your ears from every side!
      g.connect(i % 2 === 0 ? surroundPanL : surroundPanR);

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

    // 2. ENVELOPE-FOLLOWED 10,000-THROAT STADIUM ROAR GLUE + PRE-CHANT BREATH + POST-CHANT ARENA ROAR TAIL!
    const phraseEnv = extractSyllableEnvelope(buffers[0], 0.018);
    const totalCrowdDur = Math.max(targetDur + 0.25, maxEnd - responseStart);

    if (params.layers.whisper && params.crowdSize > 0.12) {
      // 2A. 4-Band Wideband Human Vocal-Roar & Breath Mass (glues 36 clusters into 10,000 indistinguishable throats!)
      const roarBands = [
        { freq:  360, q: 1.2, sector: 1, amp: 0.22 }, // Deep chest stadium roar mass
        { freq:  860, q: 1.4, sector: 0, amp: 0.20 }, // Open vowel crowd shout bed (Left)
        { freq: 1480, q: 1.5, sector: 2, amp: 0.17 }, // Stadium projection formant (Right)
        { freq: 2720, q: 1.8, sector: 4, amp: 0.11 }, // 10,000-hood consonant breath/sibilance (Upper)
      ];
      for (const wb of roarBands) {
        const wSrc = trackNode(c.createBufferSource());
        wSrc.buffer = noiseBuf;
        wSrc.loop = true;
        const bp = c.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = wb.freq;
        bp.Q.value = wb.q;
        const wg = c.createGain();
        const curve = new Float32Array(phraseEnv.length + 3);
        curve[0] = 0.0001;
        // Collective pre-chant stadium breath intake right before syllable 1!
        const scale = wb.amp * (0.35 + params.crowdSize * 0.85);
        curve[1] = scale * 0.28;
        for (let k = 0; k < phraseEnv.length; k++) {
          curve[k + 2] = Math.max(0.0001, Math.pow(phraseEnv[k], 0.80) * scale);
        }
        curve[curve.length - 1] = 0.0001;
        wg.gain.setValueCurveAtTime(curve, Math.max(c.currentTime, responseStart - 0.10), totalCrowdDur + 0.18);
        wSrc.connect(bp);
        bp.connect(wg);
        wg.connect(crowdSectors[wb.sector]?.panner || crowdStadiumIn);
        if (params.layers.reverb) {
          const wr = c.createGain();
          wr.gain.value = 0.78 * params.reverbMix;
          wg.connect(wr);
          wr.connect(reverbSend);
        }
        wSrc.start(Math.max(c.currentTime, responseStart - 0.12), rng() * 1.8);
        wSrc.stop(responseStart + totalCrowdDur + 0.25);
      }

      // 2B. Post-Chant Stadium Roar / Dark Crowd Surge Swell (gives that unmistakable arena climax after the final word!)
      const roarStart = responseStart + Math.max(0.25, targetDur - 0.28);
      const roarDur = 2.2;
      const tailBands = [
        { freq: 340, q: 1.3, sector: 3, amp: 0.20 },
        { freq: 890, q: 1.5, sector: 5, amp: 0.16 },
      ];
      for (const tb of tailBands) {
        const rSrc = trackNode(c.createBufferSource());
        rSrc.buffer = noiseBuf;
        rSrc.loop = true;
        const rBp = c.createBiquadFilter();
        rBp.type = "bandpass";
        rBp.frequency.setValueAtTime(tb.freq * 1.18, roarStart);
        rBp.frequency.exponentialRampToValueAtTime(tb.freq * 0.72, roarStart + roarDur);
        rBp.Q.value = tb.q;
        const rG = c.createGain();
        const peak = tb.amp * params.crowdSize;
        rG.gain.setValueAtTime(0.0001, roarStart);
        rG.gain.linearRampToValueAtTime(peak, roarStart + 0.32);
        rG.gain.exponentialRampToValueAtTime(0.0001, roarStart + roarDur);
        rSrc.connect(rBp);
        rBp.connect(rG);
        rG.connect(crowdSectors[tb.sector]?.panner || crowdStadiumIn);
        if (params.layers.reverb) {
          const rr = c.createGain();
          rr.gain.value = 0.85 * params.reverbMix;
          rG.connect(rr);
          rr.connect(reverbSend);
        }
        rSrc.start(roarStart, rng() * 2.0);
        rSrc.stop(roarStart + roarDur + 0.12);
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

  // Main Ritual Trigger: Sorcerer Speaks (Call) -> Acoustic Wave -> 10,000-Cultist Stadium Answers (Response)!
  // Non-interrupting by default so clicking buttons while speech/crowd is active queues cleanly instead of chopping audio!
  async function invokeRitual(phraseId = ritualState.activePhraseId, { allowInterrupt = false } = {}) {
    const c = ensureContext();
    const tCheck = c.currentTime;
    const isBusy =
      (ritualState.finaleEnd > 0 && tCheck < ritualState.finaleEnd - 0.15) ||
      (ritualState.responseEnd > 0 && tCheck < ritualState.responseEnd - 0.05);
    if (isBusy && !allowInterrupt) {
      return { busy: true, phraseId };
    }
    if (allowInterrupt) stopScheduledRitual();
    resetAftermath();
    ritualState.activePhraseId = phraseId;
    ritualState.invokeCount++;
    ritualState.finaleStart = 0;
    ritualState.finaleEnd = 0;

    let sorcererBuf = null;
    let crowdBufs = [];

    let bankKey = phraseId;
    if (phraseId === "mic") {
      if (!micBuffer) {
        await preloadPhrase("umbra");
        sorcererBuf = stemCache.get("umbra_sorcerer");
        crowdBufs = ["umbra_crowd1", "umbra_crowd2", "umbra_crowd3", "umbra_crowd4", "umbra_crowd5", "umbra_crowd6"]
          .map((k) => stemCache.get(k)).filter(Boolean);
        bankKey = "umbra";
      } else {
        sorcererBuf = micBuffer;
        crowdBufs = [micBuffer];
        bankKey = `mic_${micBuffer.length}`;
      }
    } else {
      await preloadPhrase(phraseId);
      sorcererBuf = stemCache.get(`${phraseId}_sorcerer`);
      crowdBufs = ["crowd1", "crowd2", "crowd3", "crowd4", "crowd5", "crowd6"]
        .map((s) => stemCache.get(`${phraseId}_${s}`))
        .filter(Boolean);
      if (!crowdBufs.length) crowdBufs = [sorcererBuf];
    }

    const now = c.currentTime + 0.04;
    let callDur = 0;
    if (params.layers.sorcerer) {
      callDur = scheduleSorcererCall(sorcererBuf, now);
    } else {
      callDur = 0.15;
    }

    // Physical gap: sorcerer finishes decree -> taut silence across chasm -> 10,000-throat stadium ERUPTS!
    const waveGap = params.layers.sorcerer ? 0.38 : 0.04;
    const responseStart = now + callDur + waveGap;
    const responseDur = scheduleStadiumResponse(crowdBufs, responseStart, bankKey, phraseId);

    // Only trigger a distant atmospheric lightning strike on Ex Tenebris (ignis) — NEVER spamming every ritual!
    if (phraseId === "ignis" && params.storm > 0.30 && !params.soloCompare) {
      const distantBoltPos = [(Math.random() > 0.5 ? 1 : -1) * 24.0, 24.0, -14.0];
      triggerLightningThunder(0.75, responseStart + 0.14, distantBoltPos, { distant: true });
    }

    // Gentle, natural murmur hush (stays continuously audible — NEVER cuts out or vanishes!)
    if (ambientNodes && ambActive && !params.soloCompare) {
      const mNorm = params.ambient * 0.34 * (0.3 + params.crowdSize * 0.7);
      for (const md of ambientNodes.murmurDucks) {
        md.gain.cancelScheduledValues(now);
        md.gain.setTargetAtTime(Math.max(0.0001, mNorm * 0.72), now, 0.45);
        md.gain.setTargetAtTime(Math.max(0.0001, mNorm * 1.15), responseStart, 0.35);
        md.gain.setTargetAtTime(Math.max(0.0001, mNorm), responseStart + responseDur + 1.4, 0.85);
      }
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

  // GRAND FINALE CLIMAX (31.0s SLOW-BURN 5-ACT SOUL-HARVEST, BEAST VOICE TRANSFORMATION & COSMIC ASCENSION!):
  //   - Act I   (0.0  ->  8.53s, fProg 0.000..0.275): Slow 7-step obsidian descent chanting continuously; crowd hushed in awe
  //   - Act II  (8.53 -> 19.53s, fProg 0.275..0.630): 11s Soul Harvest — crowd builds slowly to delirious frenzy then vanishes
  //                                                   into empty robes while Sorcerer's voice morphs smoothly into THE BEAST!
  //   - Act III (19.53-> 26.04s, fProg 0.630..0.840): 6.5s Cosmic Sky Discharge straight out into outer space!
  //   - Act IV  (26.04-> 31.00s, fProg 0.840..1.000): Vaporization flash + vacuum implosion + empty robes dropping onto stone!
  //   - Act V   (31.0s -> inf, phase="aftermath"):    Permanent eerie wind-only silence until explicit Reset!
  // Synthesized + vocal-morphed Colossal Primal Beast Roar (layered pitch-dropped roar + guttural formant growl
  // + 31 Hz throat-rattle + cavern reverb tail) fired during Act II-B wind-up right into the skyward lightning launch!
  function scheduleBeastRoar(startTime, durSec = 3.2, vocalBuf = null) {
    const c = ctx;
    const endTime = startTime + durSec;
    const roarMaster = c.createGain();
    roarMaster.gain.setValueAtTime(0.0001, startTime);
    roarMaster.gain.linearRampToValueAtTime(0.95, startTime + 0.35);
    roarMaster.gain.setValueAtTime(1.05, startTime + durSec * 0.62);
    roarMaster.gain.exponentialRampToValueAtTime(0.0001, endTime);

    const sat = c.createWaveShaper();
    sat.curve = makeSoftClipCurve(5.8, 1024);
    sat.oversample = "2x";

    // Throat-rattle vocal-fry amplitude modulation (31 Hz demonic tremor)
    const rattleG = c.createGain();
    rattleG.gain.value = 0.82;
    const rattleLfo = trackNode(c.createOscillator());
    rattleLfo.type = "sine";
    rattleLfo.frequency.setValueAtTime(34, startTime);
    rattleLfo.frequency.linearRampToValueAtTime(27, endTime);
    const rattleDepth = c.createGain();
    rattleDepth.gain.value = 0.34;
    rattleLfo.connect(rattleDepth);
    rattleDepth.connect(rattleG.gain);
    rattleLfo.start(startTime);
    rattleLfo.stop(endTime + 0.1);

    // 1. Pitch-dropped vocal roar layers from real voice stem (0.44x, 0.56x, 0.72x)
    if (vocalBuf) {
      const vLayers = [
        { rate: 0.44, gain: 0.85, pan: -0.30, lp: 950,  off: 0.08 },
        { rate: 0.56, gain: 0.92, pan:  0.30, lp: 1550, off: 0.02 },
        { rate: 0.72, gain: 0.58, pan:  0.00, lp: 2400, off: 0.12 },
      ];
      for (const vl of vLayers) {
        const src = trackNode(c.createBufferSource());
        src.buffer = vocalBuf;
        src.playbackRate.setValueAtTime(vl.rate * 0.92, startTime);
        src.playbackRate.linearRampToValueAtTime(vl.rate * 1.12, startTime + durSec * 0.48);
        src.playbackRate.linearRampToValueAtTime(vl.rate * 0.76, endTime);
        const lp = c.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = vl.lp;
        const pan = c.createStereoPanner();
        pan.pan.value = vl.pan;
        const g = c.createGain();
        g.gain.value = vl.gain;
        src.connect(lp); lp.connect(pan); pan.connect(g); g.connect(sat);
        src.start(startTime, Math.min(vl.off, Math.max(0, vocalBuf.duration - 0.6)), Math.min(vocalBuf.duration, durSec * vl.rate + 0.4));
      }
    }

    // 2. Primal beast chest/throat formant sawtooth growl (54 Hz -> 84 Hz roaring climax -> 40 Hz drop!)
    for (const [f0, fPeak, fEnd, amp] of [[54, 82, 41, 0.38], [81, 124, 62, 0.24], [108, 162, 84, 0.14]]) {
      const osc = trackNode(c.createOscillator());
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(f0, startTime);
      osc.frequency.exponentialRampToValueAtTime(fPeak, startTime + durSec * 0.46);
      osc.frequency.exponentialRampToValueAtTime(fEnd, endTime);
      const form1 = c.createBiquadFilter();
      form1.type = "bandpass";
      form1.frequency.setValueAtTime(280, startTime);
      form1.frequency.exponentialRampToValueAtTime(680, startTime + durSec * 0.48);
      form1.frequency.exponentialRampToValueAtTime(240, endTime);
      form1.Q.value = 1.9;
      const og = c.createGain();
      og.gain.value = amp;
      osc.connect(form1); form1.connect(og); og.connect(sat);
      osc.start(startTime);
      osc.stop(endTime + 0.08);
    }

    // 3. Feral breathy roar air-rasp (band-passed noise roaring through throat cavity)
    if (noiseBuf) {
      const nSrc = trackNode(c.createBufferSource());
      nSrc.buffer = noiseBuf;
      nSrc.loop = true;
      const nBp = c.createBiquadFilter();
      nBp.type = "bandpass";
      nBp.frequency.setValueAtTime(520, startTime);
      nBp.frequency.exponentialRampToValueAtTime(1450, startTime + durSec * 0.50);
      nBp.frequency.exponentialRampToValueAtTime(480, endTime);
      nBp.Q.value = 1.4;
      const nG = c.createGain();
      nG.gain.value = 0.26;
      nSrc.connect(nBp); nBp.connect(nG); nG.connect(sat);
      nSrc.start(startTime, 0, durSec + 0.06);
    }

    sat.connect(rattleG);
    rattleG.connect(roarMaster);
    roarMaster.connect(sorcDryBus);
    if (params.layers.reverb && !params.soloCompare) {
      const revG = c.createGain();
      revG.gain.value = 0.85;
      roarMaster.connect(revG);
      revG.connect(reverbSend);
    }
  }

  // Grand Finale: 38.5s Slow-Burn 6-Act Cinematic Sequence:
  //   - Act I    (0.00 -> 8.50s, fProg 0.000..0.221): Loose, organic 7-step stair descent + continuous incantation
  //   - Act II   (8.50 -> 23.00s, fProg 0.221..0.597): Slow-burn 14.5s Soul Harvest (cultists stand & drain 4-5s before collapsing!)
  //   - Act II-B (23.00 -> 26.80s, fProg 0.597..0.696): Siphon complete -> chest compression -> Primal Beast Roar wind-up!
  //   - Act III  (26.80 -> 33.60s, fProg 0.696..0.873): Smooth skyward Force Lightning column & dome discharge!
  //   - Act IV   (33.60 -> 38.50s, fProg 0.873..1.000): Vaporization burst + empty robes crumple onto cliff ledge!
  //   - Act V    (38.50s+): Permanent ghostly aftermath silence until user clicks Reset.
  async function triggerFinale() {
    const c = ensureContext();
    preloadSfx();
    resetAftermath();
    await Promise.all(["umbra", "sanguis", "ignis", "dominus", "mors"].map((id) => preloadPhrase(id)));
    const [ecstasyBuf, lightningBuf, siphonBuf, vaporBuf, roarBedBuf] = await Promise.all([
      loadSfxStem("finale_ecstasy"),
      loadSfxStem("finale_force_lightning"),
      loadSfxStem("finale_soul_siphon"),
      loadSfxStem("finale_vaporize"),
      loadSfxStem("stadium_roar_bed"),
    ]);

    const now = c.currentTime + 0.08;
    const dur = 38.5;
    const walkEnd    = now + 8.50;  // fProg = 0.221 (7th step planted firmly at cliff precipice!)
    const harvestEnd = now + 23.00; // fProg = 0.597 (14.5s slow-burn harvest finished -> stadium silent!)
    const roarAt     = now + 24.80; // fProg = 0.644 (throws head back & roars like an ancient beast!)
    const eruptAt    = now + 26.80; // fProg = 0.696 (sky-splitting Force Lightning unleashed mid-roar!)
    const vaporAt    = now + 33.60; // fProg = 0.873 (sorcerer vaporizes -> empty robes drop straight down!)
    const crowdScale = 0.35 + params.crowdSize * 0.65;

    // 1. CONTINUOUS INCANTATION MORPHING SMOOTHLY FROM OLD SORCERER -> COLOSSAL DEMONIC BEAST (0.35s -> 22.8s),
    //    FOLLOWED BY PRIMAL BEAST ROAR (24.8s -> 28.2s) AS HE UNLEASHES LIGHTNING SKYWARD!
    if (params.layers.sorcerer) {
      const chantSeq = [
        { id: "umbra",   dt:  0.35, rate: 1.00, gain: 1.15, maxDur: 3.70, beast: 0.00 }, // Frail bitter voice on top deck
        { id: "sanguis", dt:  4.10, rate: 0.96, gain: 1.24, maxDur: 2.75, beast: 0.08 }, // Stepping smoothly down stairs
        { id: "ignis",   dt:  6.95, rate: 0.91, gain: 1.36, maxDur: 3.40, beast: 0.22 }, // Reaching cliff edge, first strands wake
        { id: "dominus", dt: 10.60, rate: 0.84, gain: 1.48, maxDur: 3.60, beast: 0.45 }, // Tier 1-2 siphoning across chasm
        { id: "mors",    dt: 14.30, rate: 0.76, gain: 1.62, maxDur: 3.60, beast: 0.72 }, // Close profile along draining tiers
        { id: "sanguis", dt: 17.80, rate: 0.68, gain: 1.76, maxDur: 2.90, beast: 0.90 }, // Upper tiers surrendering souls
        { id: "umbra",   dt: 20.50, rate: 0.61, gain: 1.88, maxDur: 2.40, beast: 1.00 }, // Full Beast voice as final robes drop!
      ];
      for (const ch of chantSeq) {
        const sBuf = stemCache.get(`${ch.id}_sorcerer`);
        if (sBuf) {
          scheduleSorcererCall(sBuf, now + ch.dt, {
            rate: ch.rate,
            gainScale: ch.gain,
            maxDur: ch.maxDur,
            beastMorph: ch.beast,
          });
        }
      }
      // Primal multi-throat BEAST ROAR building out of the chest compression and tearing into the lightning launch!
      const roarStem = stemCache.get("sanguis_sorcerer") || stemCache.get("mors_sorcerer") || ecstasyBuf;
      scheduleBeastRoar(roarAt, 3.35, roarStem);
    }

    // 2. ACT I (0.0 -> 8.53s): 7 heavy obsidian stone footsteps synced to the EXACT heel-strike frames of STAIR_DESCENT_STEPS!
    const stepTimes = [1.06, 2.28, 3.60, 4.92, 6.24, 7.42, 8.40];
    for (let i = 0; i < stepTimes.length; i++) {
      const ts = now + stepTimes[i];
      const fOsc = trackNode(c.createOscillator());
      fOsc.type = "sine";
      fOsc.frequency.setValueAtTime(84 - i * 2.5, ts);
      fOsc.frequency.exponentialRampToValueAtTime(32, ts + 0.19);
      const fg = c.createGain();
      fg.gain.setValueAtTime(0.0001, ts);
      fg.gain.linearRampToValueAtTime(0.25, ts + 0.015);
      fg.gain.exponentialRampToValueAtTime(0.0001, ts + 0.26);
      fOsc.connect(fg);
      fg.connect(crowdBus);
      if (params.layers.reverb && !params.soloCompare) {
        const fr = c.createGain(); fr.gain.value = 0.60;
        fg.connect(fr); fr.connect(reverbSend);
      }
      fOsc.start(ts);
      fOsc.stop(ts + 0.30);

      if (noiseBuf) {
        const sc = trackNode(c.createBufferSource());
        sc.buffer = noiseBuf;
        const bp = c.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 390 + (i % 2) * 85;
        bp.Q.value = 1.6;
        const ng = c.createGain();
        ng.gain.setValueAtTime(0.0001, ts);
        ng.gain.linearRampToValueAtTime(0.085, ts + 0.016);
        ng.gain.exponentialRampToValueAtTime(0.0001, ts + 0.16);
        sc.connect(bp); bp.connect(ng); ng.connect(crowdBus);
        if (params.layers.reverb && !params.soloCompare) ng.connect(reverbSend);
        sc.start(ts, i * 0.27, 0.20);
      }
    }

    // 3. SLOW-BURN CROWD TENSION -> ECSTATIC FRENZY -> GHOSTLY EMPTY-ROBE SILENCE (0.4s -> 19.0s)!
    if (params.layers.crowd && !params.soloCompare) {
      const bedBuf = roarBedBuf || ecstasyBuf;
      if (bedBuf) {
        const bSrc = trackNode(c.createBufferSource());
        bSrc.buffer = bedBuf;
        bSrc.loop = true;
        const bLp = c.createBiquadFilter();
        bLp.type = "lowpass";
        bLp.frequency.setValueAtTime(320, now + 0.4);
        bLp.frequency.exponentialRampToValueAtTime(860, walkEnd);
        bLp.frequency.exponentialRampToValueAtTime(2200, now + 13.5);
        const bG = c.createGain();
        bG.gain.setValueAtTime(0.0001, now + 0.4);
        bG.gain.linearRampToValueAtTime(0.18 * crowdScale, walkEnd);       // Hushed dread during slow 8.5s stair walk
        bG.gain.linearRampToValueAtTime(0.46 * crowdScale, now + 12.2);    // Growing chant as first turquoise strands pull
        bG.gain.exponentialRampToValueAtTime(0.0001, now + 14.8);
        bSrc.connect(bLp); bLp.connect(bG); bG.connect(crowdStadiumIn);
        if (params.layers.reverb) {
          const br = c.createGain(); br.gain.value = 0.72;
          bG.connect(br); br.connect(reverbSend);
        }
        bSrc.start(now + 0.4, 0.1, 14.7);
      }

      if (ecstasyBuf) {
        // 4 staggered ecstatic crowd waves building gradually across 14.5s harvest -> dying out gently by 22.7s!
        const waves = [
          { startOff:  7.0, rate: 1.00, pan: -0.34, peakGain: 0.88, rev: 0.68, endOff: 15.8 },
          { startOff: 11.2, rate: 0.96, pan:  0.44, peakGain: 1.08, rev: 0.85, endOff: 19.6 },
          { startOff: 14.8, rate: 1.03, pan: -0.52, peakGain: 1.02, rev: 0.96, endOff: 22.4 },
          { startOff: 16.8, rate: 0.98, pan:  0.28, peakGain: 0.84, rev: 1.08, endOff: 22.7 },
        ];
        for (const wv of waves) {
          const src = trackNode(c.createBufferSource());
          src.buffer = ecstasyBuf;
          src.playbackRate.value = wv.rate;
          const ts = now + wv.startOff;
          const te = now + wv.endOff;
          const playDur = Math.min(ecstasyBuf.duration / wv.rate, te - ts);
          const hp = c.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.setValueAtTime(95, ts);
          if (wv.endOff > 20.5) {
            hp.frequency.setValueAtTime(110, now + 19.8);
            hp.frequency.exponentialRampToValueAtTime(1450, te);
          }
          const lp = c.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.setValueAtTime(840, ts);
          lp.frequency.exponentialRampToValueAtTime(4800, Math.min(te - 0.5, now + 17.5));
          if (wv.endOff > 20.5) lp.frequency.exponentialRampToValueAtTime(1750, te);
          const pan = c.createStereoPanner();
          pan.pan.value = wv.pan;
          const g = c.createGain();
          g.gain.setValueAtTime(0.0001, ts);
          g.gain.linearRampToValueAtTime(wv.peakGain * crowdScale * 0.48, ts + 2.2);
          g.gain.linearRampToValueAtTime(wv.peakGain * crowdScale, Math.min(te - 1.2, ts + 4.4));
          g.gain.exponentialRampToValueAtTime(0.0001, ts + playDur);
          src.connect(hp); hp.connect(lp); lp.connect(pan); pan.connect(g);
          g.connect(crowdStadiumIn);
          if (params.layers.reverb) {
            const rs = c.createGain(); rs.gain.value = wv.rev;
            g.connect(rs); rs.connect(reverbSend);
          }
          src.start(ts, 0, playDur + 0.06);
        }
      }
    }

    // Mute background ambient cultist murmur right as the last tiers collapse into empty robes!
    if (ambientNodes && ambActive) {
      for (const md of ambientNodes.murmurDucks) {
        md.gain.cancelScheduledValues(now);
        md.gain.setTargetAtTime(0.0001, now + 20.5, 0.95);
      }
    }

    // 4. ACT II SOUL-HARVEST VORTEX (8.0s -> 23.0s): 3 overlapping ghostly turquoise soul-siphon sweeps!
    if (siphonBuf) {
      for (const [off, pk, rate] of [[8.0, 0.65, 0.96], [12.4, 0.98, 1.01], [16.8, 1.05, 0.94]]) {
        const sSrc = trackNode(c.createBufferSource());
        sSrc.buffer = siphonBuf;
        sSrc.playbackRate.value = rate;
        const sStart = now + off;
        const sDur = Math.min(siphonBuf.duration / rate, (harvestEnd + 0.10) - sStart);
        if (sDur <= 0.3) continue;
        const sg = c.createGain();
        sg.gain.setValueAtTime(0.0001, sStart);
        sg.gain.linearRampToValueAtTime(pk, sStart + Math.min(3.2, sDur * 0.62));
        sg.gain.exponentialRampToValueAtTime(0.0001, sStart + sDur);
        sSrc.connect(sg);
        sg.connect(thunderBus || crowdBus);
        if (params.layers.reverb && !params.soloCompare) {
          const sr = c.createGain(); sr.gain.value = 0.65;
          sg.connect(sr); sr.connect(reverbSend);
        }
        sSrc.start(sStart, 0, sDur + 0.05);
      }
    }

    // Act II-B Chest-Compression Plasma Charge (22.0s -> 26.75s): swells steadily through Gathering & Beast Roar into blast!
    const chgStart = now + 22.0;
    const chgOsc = trackNode(c.createOscillator());
    chgOsc.type = "sawtooth";
    chgOsc.frequency.setValueAtTime(42, chgStart);
    chgOsc.frequency.exponentialRampToValueAtTime(115, roarAt);
    chgOsc.frequency.exponentialRampToValueAtTime(340, eruptAt - 0.08);
    const chgBp = c.createBiquadFilter();
    chgBp.type = "bandpass";
    chgBp.frequency.setValueAtTime(130, chgStart);
    chgBp.frequency.exponentialRampToValueAtTime(780, roarAt);
    chgBp.frequency.exponentialRampToValueAtTime(2800, eruptAt - 0.08);
    chgBp.Q.value = 2.6;
    const chgG = c.createGain();
    chgG.gain.setValueAtTime(0.0001, chgStart);
    chgG.gain.linearRampToValueAtTime(0.24, roarAt);
    chgG.gain.exponentialRampToValueAtTime(0.58, eruptAt - 0.10);
    chgG.gain.exponentialRampToValueAtTime(0.0001, eruptAt + 0.08);
    chgOsc.connect(chgBp); chgBp.connect(chgG);
    chgG.connect(thunderBus || crowdBus);
    if (params.layers.reverb && !params.soloCompare) chgG.connect(reverbSend);
    chgOsc.start(chgStart);
    chgOsc.stop(eruptAt + 0.14);

    // 5. ACT III COSMIC DISCHARGE INTO OUTER SPACE (+22.27s -> +29.07s, 6.8 FULL SECONDS!)
    triggerLightningThunder(1.30, eruptAt, [0, 14, 2.6], { distant: false });

    if (lightningBuf) {
      const lSrc = trackNode(c.createBufferSource());
      lSrc.buffer = lightningBuf;
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 5200;
      const lg = c.createGain();
      const lStart = eruptAt - 0.04;
      const lDur = Math.min(lightningBuf.duration, vaporAt - lStart + 0.25);
      lg.gain.setValueAtTime(0.0001, lStart);
      lg.gain.linearRampToValueAtTime(1.06, eruptAt + 0.16);
      lg.gain.setValueAtTime(0.98, vaporAt - 0.12);
      lg.gain.exponentialRampToValueAtTime(0.0001, vaporAt + 0.16);
      lSrc.connect(lp); lp.connect(lg);
      lg.connect(thunderBus || crowdBus);
      if (params.layers.reverb && !params.soloCompare) {
        const lr = c.createGain(); lr.gain.value = 0.68;
        lg.connect(lr); lr.connect(reverbSend);
      }
      lSrc.start(lStart, 0, lDur + 0.08);
    }

    // 6. ACT IV SORCERER VAPORIZATION + VACUUM IMPLOSION + EMPTY ROBES FALLING ONTO COLD STONE (+25.82s -> +31.0s)!
    if (vaporBuf) {
      const vSrc = trackNode(c.createBufferSource());
      vSrc.buffer = vaporBuf;
      const vStart = vaporAt - 0.22;
      const vDur = Math.min(vaporBuf.duration, (now + dur) - vStart + 0.4);
      const vg = c.createGain();
      vg.gain.setValueAtTime(0.0001, vStart);
      vg.gain.linearRampToValueAtTime(1.14, vaporAt + 0.05);
      vg.gain.setValueAtTime(0.84, vaporAt + 1.55);
      vg.gain.exponentialRampToValueAtTime(0.0001, vStart + vDur);
      vSrc.connect(vg);
      vg.connect(thunderBus || crowdBus);
      if (params.layers.reverb && !params.soloCompare) {
        const vr = c.createGain(); vr.gain.value = 0.42;
        vg.connect(vr); vr.connect(reverbSend);
      }
      vSrc.start(vStart, 0, vDur + 0.06);
    }

    // 7. Seismic Sub-Bass Tension Drone (slowly rising over 19.5s -> thunderous cosmic blast -> snaps DEAD at Vaporization!)
    if (params.layers.rumble) {
      for (const [freq, amp] of [[51.91, 0.40], [77.78, 0.25]]) {
        const osc = trackNode(c.createOscillator());
        osc.type = freq < 60 ? "sine" : "triangle";
        osc.frequency.setValueAtTime(freq * 0.86, now);
        osc.frequency.linearRampToValueAtTime(freq * 0.94, walkEnd);
        osc.frequency.linearRampToValueAtTime(freq * 1.06, eruptAt);
        const lp = c.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 175;
        const sg = c.createGain();
        const peakSub = amp * (0.4 + params.subWeight * 0.6);
        sg.gain.setValueAtTime(0.0001, now);
        sg.gain.linearRampToValueAtTime(peakSub * 0.26, walkEnd);
        sg.gain.linearRampToValueAtTime(peakSub * 0.78, eruptAt - 0.20);
        sg.gain.linearRampToValueAtTime(peakSub,        eruptAt + 0.35);
        sg.gain.setValueAtTime(peakSub * 0.96, vaporAt - 0.12);
        sg.gain.exponentialRampToValueAtTime(0.0001, vaporAt + 0.18);
        osc.connect(lp); lp.connect(sg); sg.connect(crowdBus);
        osc.start(now);
        osc.stop(vaporAt + 0.26);
      }
    }

    ritualState.invokeAt = now;
    ritualState.finaleStart = now;
    ritualState.finaleEnd = now + dur;
    ritualState.decayEnd = now + dur;
    ritualState.aftermath = false;
    ritualState.phase = "finale";
    return { dur };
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
    olaBankCache.clear(); // rebuild fresh granular choir bank for the new live mic recording!
    return await invokeRitual("mic");
  }

  function rmsOf(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length);
  }

  function getTelemetry() {
    const now = ctx ? ctx.currentTime : 0;
    let finaleStrength = 0;
    let finaleProgress = 0;
    if (isRecordingMic) {
      ritualState.phase = "recording";
    } else if (ritualState.finaleEnd > 0 && now < ritualState.finaleEnd) {
      ritualState.phase = "finale";
      const age = now - ritualState.finaleStart;
      const tot = Math.max(0.1, ritualState.finaleEnd - ritualState.finaleStart);
      const rem = ritualState.finaleEnd - now;
      finaleProgress = clamp(age / tot, 0, 1);
      finaleStrength = clamp(Math.min(age / 0.45, rem / 0.85), 0, 1);
      if (finaleProgress >= 0.585 && !aftermathSilence) {
        setAftermathSilence(true);
      }
    } else if (ritualState.finaleEnd > 0 && now >= ritualState.finaleEnd) {
      // Permanent eerie silent aftermath: empty robes on the obsidian step & collapsed stadium, wind-only ambience!
      ritualState.aftermath = true;
      ritualState.phase = "aftermath";
      finaleProgress = 1.0;
      finaleStrength = 0.0;
      if (!aftermathSilence) setAftermathSilence(true);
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

    const callProgress = ritualState.phase === "call"
      ? clamp((now - ritualState.callStart) / Math.max(0.1, ritualState.callEnd - ritualState.callStart), 0, 1)
      : (ritualState.phase === "idle" ? 0 : 1);

    const waveProgress = ritualState.phase === "wave"
      ? clamp((now - ritualState.callEnd) / Math.max(0.05, ritualState.responseStart - ritualState.callEnd), 0, 1)
      : ritualState.phase === "response"
        ? clamp((now - ritualState.responseStart) / Math.max(0.1, ritualState.responseEnd - ritualState.responseStart), 0, 1)
        : 0;

    const totalProgress = ritualState.decayEnd > ritualState.invokeAt
      ? clamp((now - ritualState.invokeAt) / (ritualState.decayEnd - ritualState.invokeAt), 0, 1)
      : 0;

    // Realistic 3-stroke return-flash envelope matching the 3 acoustic crack transients (0.00s, 0.115s, 0.245s)!
    const boltAge = ritualState.lightningEventAt > 0 ? now - ritualState.lightningEventAt : 99;
    let lightningFlash = 0;
    if (boltAge >= 0 && boltAge < 0.95) {
      const s1 = Math.exp(-Math.pow((boltAge - 0.015) / 0.042, 2));
      const s2 = 0.86 * Math.exp(-Math.pow((boltAge - 0.125) / 0.048, 2));
      const s3 = 0.52 * Math.exp(-Math.pow((boltAge - 0.255) / 0.055, 2));
      const glow = 0.34 * Math.exp(-boltAge * 3.8);
      lightningFlash = ritualState.lightningStrength * Math.min(1.45, Math.max(s1, s2, s3) + glow);
    }

    return {
      phase: ritualState.phase,
      phraseId: ritualState.activePhraseId,
      sorcLevel: sorcRms,
      crowdLevel: crowdRms,
      masterLevel: masterRms,
      callProgress,
      waveProgress,
      totalProgress,
      lightningFlash: clamp(lightningFlash, 0, 1.3),
      finaleStrength,
      finaleProgress,
      sorcWave: sorcTimeBuf,
      crowdWave: crowdTimeBuf,
      masterWave: masterTimeBuf,
      isRecordingMic,
      hasMicBuffer: !!micBuffer,
      cultistCount: ritualState.phase === "aftermath"
        ? 0
        : (ritualState.phase === "finale" && finaleProgress > 0.28)
          ? Math.max(0, Math.round((params.soloCompare ? 1 : (50 + params.crowdSize * 9950)) * clamp(1.0 - (finaleProgress - 0.28) / 0.31, 0, 1)))
          : (params.soloCompare ? 1 : Math.round(50 + params.crowdSize * 9950)),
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
    if (ambWhisperTimer) {
      clearInterval(ambWhisperTimer);
      ambWhisperTimer = null;
    }
    if (isRecordingMic) stopMicRecordingAndInvoke().catch(() => {});
    if (ambientNodes) {
      for (const n of ambientNodes.stopList || []) {
        try { n.stop(); } catch {}
      }
      ambientNodes = null;
    }
  }

  function isAudioRunning() {
    return !!ctx && ctx.state === "running";
  }

  return {
    ensureContext,
    isAudioRunning,
    preloadPhrase,
    invokeRitual,
    triggerFinale,
    resetAftermath,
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
