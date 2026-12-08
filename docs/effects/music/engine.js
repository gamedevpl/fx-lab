// FX Lab #39 (Music Lab) — Studio-Grade Web Audio 80s Analog + MIT Multi-Sample DAW Engine.
// Zero external dependencies. Zero audio export.
// Clean studio gain staging: RMS ~0.15 (-16 LUFS), Peak <= 0.80, ZERO clipping, ZERO harshness.

import { makeSoftClipCurve, synthImpulseResponse } from "../../src/audio-utils.js";
import {
  MUSIC_PRESETS,
  TRACK_META,
  INSTRUMENTS,
  DRUM_KITS,
  DRUM_ROW_KEYS,
  CHORD_MOODS,
  ARP_STYLES,
  noteToMidi,
  midiToFreq,
  parseChordSymbol,
} from "./presets.js?v=24";

const MAX_BARS = 128;
const SECTION_LETTERS = "ABCDEFGHIJKLMNOP";
const TIME_SIG_STEPS = { "4/4": 16, "3/4": 12, "5/4": 20, "6/8": 12, "7/8": 14 };
const VALID_TIME_SIGNATURES = Object.keys(TIME_SIG_STEPS);
const AUTOSAVE_KEY = "fxlab_music_autosave_v1";
const SLOTS_KEY = "fxlab_music_slots_v1";

function normalizeDrums(d = {}, targetLen = 16) {
  const empty = ".".repeat(targetLen);
  const out = {};
  for (const k of DRUM_ROW_KEYS) {
    const val = d?.[k];
    if (Array.isArray(val)) {
      let str = "";
      for (let i = 0; i < targetLen; i++) {
        const v = Number(val[i] ?? 0);
        str += v >= 0.72 ? "x" : v > 0.02 ? "o" : ".";
      }
      out[k] = str;
    } else {
      const raw = typeof val === "string" ? val : empty;
      out[k] = raw.padEnd(targetLen, ".").slice(0, targetLen);
    }
  }
  return out;
}

function extractDrumVelocities(d = {}, prevVel = {}, targetLen = 16) {
  const out = { ...(prevVel || {}) };
  if (d?.velocities && typeof d.velocities === "object") {
    for (const k of DRUM_ROW_KEYS) {
      if (Array.isArray(d.velocities[k])) {
        out[k] = Array.from({ length: targetLen }, (_, i) => clamp(Number(d.velocities[k][i] ?? 0), 0, 1));
      }
    }
  }
  for (const k of DRUM_ROW_KEYS) {
    if (Array.isArray(d?.[k])) {
      out[k] = Array.from({ length: targetLen }, (_, i) => clamp(Number(d[k][i] ?? 0), 0, 1));
    }
  }
  return out;
}

function normalizeDrumRow(row, raw = {}) {
  return {
    volume: 1.0,
    pan: 0,
    eqLowDb: 0,
    eqHighDb: 0,
    drive: 0,
    reverb: 0,
    sidechain: 0,
    tune: 0,
    decay: 1.0,
    mute: false,
    solo: false,
    ...(raw || {}),
  };
}

function defaultDrumRows(rawMap = {}) {
  const out = {};
  for (const k of DRUM_ROW_KEYS) out[k] = normalizeDrumRow(k, rawMap?.[k]);
  return out;
}

function drumStepVel(ch) {
  if (ch === "x" || ch === "X" || ch === "r" || ch === "R") return 1.0;
  if (ch === "O") return 0.92;
  if (ch === "o") return 0.45;
  return 0;
}

const VALID_DRIVE_TYPES = ["auto", "clean", "crunch", "overdrive", "fuzz", "metal", "bitcrush"];
const VALID_LFO_RATES = ["off", "1/2", "1/4", "1/8", "1/16"];
const VALID_LFO_TARGETS = ["filter", "pan", "volume"];
const VALID_TRACK_DELAY_TIMES = ["global", "1/16", "1/8", "3/16", "1/4", "1/2"];
const VALID_REVERB_IRS = ["global", "small", "hall", "cave", "synth_small_room", "synth_hall", "synth_cave", "synth_canyon", "synth_city", "synth_open_field"];
const VALID_GROOVE_TEMPLATES = ["straight", "mpc16", "shuffle", "dilla", "pushed", "laidback"];
const VALID_ARP_DIRECTIONS = ["pattern", "up", "down", "updown", "random"];
const VALID_PAD_VOICINGS = ["close", "open", "drop2", "spread"];
const VALID_AUTOMATION_MASTER = new Set(["master.cutoffHz", "master.volume", "master.bpm"]);
const VALID_AUTOMATION_FX = new Set(["fx.reverbMix", "fx.delayMix", "fx.chorus", "fx.gatedReverb", "fx.lofi"]);
const VALID_AUTOMATION_TRACK_PROPS = new Set([
  "cutoffHz", "hpfHz", "filterQ", "volume", "pan", "reverb", "delay", "drive",
  "tranceGate", "lfoDepth", "stereoWidth", "sidechain", "detuneCents", "chorus", "mute",
]);
const VALID_AUTOMATION_DRUM_ROW_PROPS = new Set(["volume", "pan", "eqLowDb", "eqHighDb", "drive", "reverb", "sidechain", "mute"]);
const VALID_AUTOMATION_CURVES = new Set(["linear", "exp", "smooth", "step"]);
const DEFAULT_GATE_PATTERN = "x.xx.x.xx.xx.x.x";
const ANALOG_DRUM_KITS = new Set(["tr808", "tr909", "techno_rumble", "jungle_break"]);
const PROCEDURAL_SYNTHS = new Set(["supersaw", "trance_pluck", "acid_303", "reese_bass", "sub_808", "lead_saw", "lead_square", "fx_noise"]);
const GROOVE_TEMPLATES = {
  straight: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  mpc16:    [0, 0.14, 0.02, 0.16, 0, 0.14, 0.02, 0.16, 0, 0.14, 0.02, 0.16, 0, 0.14, 0.02, 0.16],
  shuffle:  [0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28, 0, 0.28],
  dilla:    [0, 0.18, -0.05, 0.22, 0.06, 0.15, -0.04, 0.24, 0.02, 0.19, -0.03, 0.20, 0.07, 0.16, -0.02, 0.21],
  pushed:   [-0.04, -0.03, -0.04, -0.03, -0.04, -0.03, -0.04, -0.03, -0.04, -0.03, -0.04, -0.03, -0.04, -0.03, -0.04, -0.03],
  laidback: [0.02, 0.05, 0.03, 0.06, 0.05, 0.06, 0.04, 0.07, 0.02, 0.05, 0.03, 0.06, 0.05, 0.06, 0.04, 0.07],
};
const MAX_CUSTOM_TRACKS = 12;

function resolveReverbBusKey(irVal) {
  if (!irVal || irVal === "global") return "global";
  if (irVal === "small" || irVal.includes("small") || irVal.includes("open_field")) return "small";
  if (irVal === "cave" || irVal.includes("cave") || irVal.includes("canyon")) return "cave";
  return "hall";
}

function buildSoftLimiterCurve(thresholdDb = -1.0, n = 4096) {
  const ceil = clamp(Math.pow(10, clamp(thresholdDb, -12, 0) / 20), 0.25, 0.992);
  const knee = ceil * 0.80;
  const headroom = Math.max(0.015, ceil - knee);
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    const ax = Math.abs(x);
    if (ax <= knee) curve[i] = x;
    else curve[i] = Math.sign(x) * (knee + headroom * Math.tanh((ax - knee) / headroom));
  }
  return curve;
}

function normalizeTrackProps(id, tr = {}) {
  return {
    volume: 0.78,
    mute: false,
    solo: false,
    pan: 0,
    stereoWidth: 1.0,
    cutoffHz: id === "bass" ? 1100 : id === "drums" ? 11500 : 4200,
    hpfHz: id === "drums" || id === "bass" ? 28 : id === "pads" ? 78 : 82,
    filterType: "lowpass",
    filterQ: id === "bass" ? 1.25 : 0.65,
    drive: 0,
    driveType: "auto",
    cabSim: null,
    chorus: null,
    tranceGate: 0,
    gatePattern: DEFAULT_GATE_PATTERN,
    lfoRate: "off",
    lfoDepth: 0,
    lfoTarget: "filter",
    eqLowDb: 0,
    eqHighDb: 0,
    compThreshold: 0,
    compRatio: 1,
    compAttackMs: 10,
    compReleaseMs: 120,
    compMakeupDb: 0,
    sidechain: id === "bass" ? 0.64 : id === "pads" ? 0.32 : 0,
    sidechainSource: "kick",
    octave: 0,
    detuneCents: 0,
    attackMs: null,
    decayMs: null,
    sustain: null,
    releaseMs: null,
    filterEnvAmt: 0,
    filterEnvAttackMs: 5,
    filterEnvDecayMs: 220,
    velToCutoff: 0,
    glideMs: 0,
    legato: false,
    unison: null,
    unisonDetune: null,
    unisonSpread: null,
    humanizeTimeMs: 0,
    humanizeVel: 0,
    grooveTemplate: "straight",
    reverb: 0.35,
    reverbPreDelayMs: 0,
    reverbIr: "global",
    delay: 0.20,
    delayTime: "global",
    delayTimeMs: null,
    delayFeedback: 0.35,
    delayPingPong: true,
    instrument: id === "drums" ? "linndrum" : "epiano",
    ...tr,
  };
}

function normalizeFx(fx = {}) {
  return {
    gatedReverb: 0.78,
    chorus: 0.78,
    tapeWarmth: 0.34,
    delayMix: 0.44,
    delayFeedback: 0.32,
    delayDiv: "3/16",
    reverbMix: 0.44,
    masterCutoffHz: 14500,
    masterHpfHz: 30,
    masterEqLowDb: 0,
    masterEqHighDb: 0,
    lofi: 0,
    sidechainAmount: 1.0,
    limiterOn: true,
    limiterThresholdDb: -1.0,
    autoFill: true,
    ...fx,
  };
}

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
    songTitle: preset.tabEn || preset.id || "Untitled Song",
    stepId: preset.stepId,
    worldId: preset.worldId,
    irId: preset.irId,
    accent: preset.accent,
    bpm: preset.bpm,
    swing: preset.swing,
    timeSignature: "4/4",
    bars,
    sectionSplitBar: preset.sectionSplitBar || 0,
    sections: buildDefaultSections(bars, preset.sectionSplitBar || 0),
    scaleRoot: preset.scaleRoot,
    scaleIntervals: [...preset.scaleIntervals],
    chords: [...preset.chords],
    padRhythm: null,
    padInversion: 0,
    padVoicing: "close",
    arpStyle: preset.arpStyle,
    arpDiv: arpSpec.div,
    arpPattern: [...arpSpec.pattern],
    arpGate: 0.72,
    arpOctaves: 1,
    arpDirection: "pattern",
    clips: defaultClips(bars),
    drums: normalizeDrums(preset.drums),
    drumVelocities: {},
    drumRows: defaultDrumRows(),
    bassSteps: [...preset.bassSteps],
    bassBars: {},
    leadPhrase: preset.leadPhrase.map((n) => ({ ...n })),
    customTracks: [],
    automations: [],
    transitions: [],
    tracks: Object.fromEntries(
      Object.entries(preset.tracks).map(([k, v]) => [k, normalizeTrackProps(k, v)])
    ),
    fx: normalizeFx(preset.fx),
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

export function createMusicEngine({ onStep, onHit, onStateChange, _offlineCtx = null, _preloadedSamples = null, _preloadedDrums = null, _initialState = null, _initialMode = null } = {}) {
  const isOffline = !!_offlineCtx;
  let ctx = null;
  let noiseBuf = null;
  let sampleBuffers = _preloadedSamples || new Map();
  let drumBuffers = _preloadedDrums || new Map(); // Sampled drum kits (LinnDrum LM-2, TR-505, CR-78, Pearl Master Studio Acoustic!)
  let customSamples = new Map();
  let irBuffers = new Map();
  let instManifestMap = null;  // instrumentId -> entries[]
  let drumManifestMap = null;  // kitId -> entries[]
  let manifestsPromise = null;
  const loadedInstIds = new Set();
  const loadingInstPromises = new Map();
  const loadedKitIds = new Set();
  const loadingKitPromises = new Map();
  let samplesLoadedCount = 0;
  let samplesTotalCount = 331; // 299 FluidR3_GM MIT anchors (64 instruments) + 32 sampled drum one-shots (4 kits)

  // Audio graph nodes
  let masterIn = null;
  let masterDcBlock = null;
  let masterEqLow = null;
  let masterWarmthShelf = null;
  let masterFilter = null;
  let satDry = null;
  let satWet = null;
  let satPre = null;
  let satShaper = null;
  let glueComp = null;
  let limiter = null;
  let masterGain = null;
  let masterAutoGain = null;
  let lofiDelay = null;
  let lofiLfoGain = null;
  let lofiTone = null;
  let analyser = null;
  let masterSoftLimiter = null;
  let lastLimiterCurveKey = "";
  let meterAnalyser = null;
  let meterAnalyserL = null;
  let meterAnalyserR = null;
  let meterKAnalyserL = null;
  let meterKAnalyserR = null;
  let meterWave = new Float32Array(4096);
  let meterWaveL = new Float32Array(4096);
  let meterWaveR = new Float32Array(4096);
  let meterKWaveL = new Float32Array(4096);
  let meterKWaveR = new Float32Array(4096);
  let meterFreqL = new Float32Array(2048);
  let meterFreqR = new Float32Array(2048);
  let waveData = new Float32Array(256);
  let freqData = new Uint8Array(128);

  // FX send buses
  let reverbBus = null;
  let reverbConv = null;
  let reverbReturn = null;
  let reverbBuses = {};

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
  let delayFbL = null;
  let delayFbR = null;
  let delayReturn = null;

  const strips = {};
  const drumStrips = {};

  let state = _initialState ? cloneStateObj(_initialState) : deepClonePreset(MUSIC_PRESETS[0]);
  let parsedChords = state.chords.map((c) => parseChordSymbol(c));
  let mode = _initialMode === "retro" ? "retro" : "analog";
  let playing = false;
  let recording = false;
  let metronome = false;
  let loopSection = null; // null = full song, or section index 0..N-1
  let schedulerTimer = null;
  let nextNoteTime = 0;
  let currentStep128 = 0;
  let displayStep128 = 0;
  let fillCountdown = 0;
  let lastIrId = "";
  let driveCurveCache = null;

  // Undo / Redo stack + debounced localStorage autosave
  const undoStack = [];
  const redoStack = [];
  const MAX_UNDO = 40;
  let autosaveTimer = null;
  let isUserDirty = false;

  function cloneStateObj(s = state) {
    return JSON.parse(JSON.stringify(s));
  }

  function pushUndo() {
    undoStack.push(cloneStateObj(state));
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack.length = 0;
    isUserDirty = true;
    scheduleAutosave();
  }

  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
          v: 1,
          ts: Date.now(),
          mode,
          state: cloneStateObj(state),
        }));
      } catch {}
    }, 350);
  }

  function restoreStateObj(nextState, nextMode = mode) {
    // Clean up any persistent mono legato voices before restoring state
    releaseAllMonoVoices();
    // Disconnect removed custom strips
    const nextCustomIds = new Set((nextState.customTracks || []).map((t) => t.id));
    for (const ct of state.customTracks || []) {
      if (!nextCustomIds.has(ct.id) && strips[ct.id]) {
        try { strips[ct.id].fader.disconnect(); } catch {}
        delete strips[ct.id];
        delete trackPeaks[ct.id];
      }
    }
    state = cloneStateObj(nextState);
    if (!state.songTitle) state.songTitle = "Untitled Song";
    state.drums = normalizeDrums(state.drums, getStepsPerBar());
    state.drumVelocities = state.drumVelocities && typeof state.drumVelocities === "object" ? state.drumVelocities : {};
    state.drumRows = defaultDrumRows(state.drumRows);
    if (!state.timeSignature || !TIME_SIG_STEPS[state.timeSignature]) state.timeSignature = "4/4";
    if (!state.bassBars || typeof state.bassBars !== "object") state.bassBars = {};
    if (typeof state.arpGate !== "number") state.arpGate = 0.72;
    if (typeof state.arpOctaves !== "number") state.arpOctaves = 1;
    if (!VALID_ARP_DIRECTIONS.includes(state.arpDirection)) state.arpDirection = "pattern";
    if (typeof state.padInversion !== "number") state.padInversion = 0;
    if (!VALID_PAD_VOICINGS.includes(state.padVoicing)) state.padVoicing = "close";
    state.fx = normalizeFx(state.fx);
    if (!Array.isArray(state.automations)) state.automations = [];
    if (!Array.isArray(state.transitions)) state.transitions = [];
    if (!Array.isArray(state.customTracks)) state.customTracks = [];
    if (!Array.isArray(state.sections) || !state.sections.length) {
      state.sections = buildDefaultSections(state.bars || 8, state.sectionSplitBar || 0);
    }
    for (const [k, v] of Object.entries(state.tracks || {})) {
      state.tracks[k] = normalizeTrackProps(k, v);
    }
    mode = nextMode === "retro" ? "retro" : "analog";
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    if (loopSection !== null && loopSection >= state.sections.length) loopSection = null;
    if (currentStep128 >= state.bars * 16) {
      currentStep128 = 0;
      displayStep128 = 0;
    }
    if (ctx) {
      for (const ct of state.customTracks) {
        if (!strips[ct.id]) createStripNode(ct.id, 82);
      }
      applyAllAudioParams(false);
      loadActiveSamples();
      loadIr(state.irId);
    }
    notify();
  }

  const trackPeaks = { drums: 0, bass: 0, pads: 0, arp: 0, lead: 0 };
  let activeVoices = 0;
  const MAX_VOICES = isOffline ? 100000 : 44;

  function ensureContext() {
    if (ctx) {
      if (!isOffline && ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = _offlineCtx || new AC();
    noiseBuf = buildNoiseBuffer(ctx, 1.5);

    // Clean Studio Master Bus (lots of headroom so ZERO clipping!)
    masterIn = ctx.createGain();
    masterIn.gain.value = 0.56;

    const dcBlock = ctx.createBiquadFilter();
    dcBlock.type = "highpass";
    dcBlock.frequency.value = clamp(state.fx?.masterHpfHz ?? 30, 20, 300);
    dcBlock.Q.value = 0.707;
    masterDcBlock = dcBlock;

    masterEqLow = ctx.createBiquadFilter();
    masterEqLow.type = "lowshelf";
    masterEqLow.frequency.value = 120;
    masterEqLow.gain.value = clamp(state.fx?.masterEqLowDb ?? 0, -12, 12);

    // Gentle musical low-mid tidy & silky top roll-off + user Master High Shelf
    masterWarmthShelf = ctx.createBiquadFilter();
    masterWarmthShelf.type = "highshelf";
    masterWarmthShelf.frequency.value = 6500;
    masterWarmthShelf.gain.value = -2.2 + clamp(state.fx?.masterEqHighDb ?? 0, -12, 12);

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

    masterAutoGain = ctx.createGain();
    masterAutoGain.gain.value = 1.0;

    // Subtle Lo-Fi tape wow/flutter + vinyl tone filter (bypassed cleanly at lofi=0)
    lofiDelay = ctx.createDelay(0.04);
    lofiDelay.delayTime.value = 0.004;
    const lofiLfo = ctx.createOscillator();
    lofiLfo.type = "sine";
    lofiLfo.frequency.value = 1.35;
    lofiLfoGain = ctx.createGain();
    lofiLfoGain.gain.value = 0.0;
    lofiLfo.connect(lofiLfoGain);
    lofiLfoGain.connect(lofiDelay.delayTime);
    lofiLfo.start();

    lofiTone = ctx.createBiquadFilter();
    lofiTone.type = "lowpass";
    lofiTone.frequency.value = 18000;
    lofiTone.Q.value = 0.7;

    // Transparent soft-knee master ceiling limiter (configurable on/off + thresholdDb, default -1 dBFS)
    masterSoftLimiter = ctx.createWaveShaper();
    masterSoftLimiter.curve = buildSoftLimiterCurve(state.fx?.limiterThresholdDb ?? -1.0);
    masterSoftLimiter.oversample = "4x";
    lastLimiterCurveKey = `on:${(state.fx?.limiterThresholdDb ?? -1.0).toFixed(2)}`;

    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    waveData = new Float32Array(analyser.fftSize);
    freqData = new Uint8Array(analyser.frequencyBinCount);

    // Stereo L/R high-resolution master meter tap + ITU-R BS.1770 K-weighted LUFS analysers (4096-pt FFT = ~11.7 Hz/bin)
    meterAnalyser = ctx.createAnalyser();
    meterAnalyser.fftSize = 4096;
    meterAnalyser.smoothingTimeConstant = 0.0;
    meterWave = new Float32Array(meterAnalyser.fftSize);

    const meterSplitter = ctx.createChannelSplitter(2);
    meterAnalyserL = ctx.createAnalyser();
    meterAnalyserR = ctx.createAnalyser();
    meterAnalyserL.fftSize = 4096;
    meterAnalyserR.fftSize = 4096;
    meterAnalyserL.smoothingTimeConstant = 0.0;
    meterAnalyserR.smoothingTimeConstant = 0.0;
    meterWaveL = new Float32Array(meterAnalyserL.fftSize);
    meterWaveR = new Float32Array(meterAnalyserR.fftSize);
    meterFreqL = new Float32Array(meterAnalyserL.frequencyBinCount);
    meterFreqR = new Float32Array(meterAnalyserR.frequencyBinCount);

    const makeKWeightBranch = () => {
      const shelf = ctx.createBiquadFilter();
      shelf.type = "highshelf";
      shelf.frequency.value = 1681.97;
      shelf.gain.value = 4.0;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 38.14;
      hp.Q.value = 0.5;
      const an = ctx.createAnalyser();
      an.fftSize = 4096;
      an.smoothingTimeConstant = 0.0;
      shelf.connect(hp);
      hp.connect(an);
      return { input: shelf, analyser: an };
    };
    const kL = makeKWeightBranch();
    const kR = makeKWeightBranch();
    meterKAnalyserL = kL.analyser;
    meterKAnalyserR = kR.analyser;
    meterKWaveL = new Float32Array(meterKAnalyserL.fftSize);
    meterKWaveR = new Float32Array(meterKAnalyserR.fftSize);

    masterIn.connect(dcBlock);
    dcBlock.connect(masterEqLow);
    masterEqLow.connect(masterWarmthShelf);
    masterWarmthShelf.connect(masterFilter);
    masterFilter.connect(lofiDelay);
    lofiDelay.connect(lofiTone);
    lofiTone.connect(satDry);
    lofiTone.connect(satPre);
    satPre.connect(satShaper);
    satShaper.connect(satWet);
    satDry.connect(glueComp);
    satWet.connect(glueComp);
    glueComp.connect(limiter);
    limiter.connect(masterGain);
    masterGain.connect(masterAutoGain);
    masterAutoGain.connect(masterSoftLimiter);
    masterSoftLimiter.connect(analyser);
    masterSoftLimiter.connect(meterAnalyser);
    masterSoftLimiter.connect(meterSplitter);
    meterSplitter.connect(meterAnalyserL, 0);
    meterSplitter.connect(meterAnalyserR, 1);
    meterSplitter.connect(kL.input, 0);
    meterSplitter.connect(kR.input, 1);
    analyser.connect(ctx.destination);

    // 1. Silky Stereo Reverb Buses (Global + Small Room + Hall + Cave for per-track front/back depth!)
    reverbReturn = ctx.createGain();
    reverbReturn.connect(masterIn);
    const makeReverbBus = (kind) => {
      const bus = ctx.createGain();
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = kind === "small" ? 300 : 240;
      const conv = ctx.createConvolver();
      conv.normalize = false;
      if (!irBuffers.has(kind)) irBuffers.set(kind, synthImpulseResponse(ctx, kind));
      conv.buffer = irBuffers.get(kind);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = kind === "small" ? 5200 : kind === "cave" ? 2800 : 3400;
      bus.connect(hp);
      hp.connect(conv);
      conv.connect(lp);
      lp.connect(reverbReturn);
      return { bus, conv };
    };
    const globRev = makeReverbBus("hall");
    reverbBus = globRev.bus;
    reverbConv = globRev.conv;
    reverbBuses = {
      global: reverbBus,
      small: makeReverbBus("small").bus,
      hall: makeReverbBus("hall").bus,
      cave: makeReverbBus("cave").bus,
    };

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

    // 4. Tempo-Synced Stereo Ping-Pong Tape Delay (1/8, 3/16 dotted-8th, 1/4, 1/2!)
    delayBus = ctx.createGain();
    delayL = ctx.createDelay(2.0);
    delayR = ctx.createDelay(2.0);
    delayFbL = ctx.createGain();
    delayFbR = ctx.createGain();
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
    // Keep HPF gentle (78-82 Hz on melodic tracks) so guitars, sax, piano & cello retain full low-mid body!
    const HPF_HZ = { drums: 28, bass: 28, pads: 78, arp: 82, lead: 82 };
    for (const meta of TRACK_META) {
      createStripNode(meta.id, HPF_HZ[meta.id] || 30);
    }
    for (const ct of state.customTracks || []) {
      createStripNode(ct.id, 82);
    }
    for (const row of DRUM_ROW_KEYS) {
      createDrumRowStrip(row);
    }

    applyAllAudioParams(true);
    if (!isOffline) loadActiveSamples();
    loadIr(state.irId);
    return ctx;
  }

  let tubeAmpCurve = null;
  let ampCurves = null;
  function makeTubeAmpCurve(k = 7.5, n = 4096) {
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      c[i] = x >= 0 ? Math.tanh(x * k * 1.15) : Math.tanh(x * k * 0.85) * 0.94;
    }
    return c;
  }
  function getAmpCurves() {
    if (ampCurves) return ampCurves;
    const n = 4096;
    const mk = (fn) => {
      const c = new Float32Array(n);
      for (let i = 0; i < n; i++) c[i] = clamp(fn((i * 2) / (n - 1) - 1), -1, 1);
      return c;
    };
    ampCurves = {
      crunch:    mk((x) => x >= 0 ? Math.tanh(x * 4.4) : Math.tanh(x * 3.5) * 0.96),
      overdrive: mk((x) => x >= 0 ? Math.tanh(x * 7.8) : Math.tanh(x * 6.0) * 0.94),
      fuzz:      mk((x) => {
        const s = Math.tanh(x * 22);
        return s >= 0 ? Math.pow(s, 0.72) : -Math.pow(-s, 0.88) * 0.92;
      }),
      metal:     mk((x) => {
        const s1 = x >= 0 ? Math.tanh(x * 9.5) : Math.tanh(x * 7.5) * 0.95;
        return Math.tanh(s1 * 2.8);
      }),
      bitcrush:  mk((x) => Math.round(x * 7) / 7),
    };
    tubeAmpCurve = ampCurves.overdrive;
    return ampCurves;
  }

  function createStripNode(id, hpfHz = 82) {
    if (!ctx || strips[id]) return;
    if (!tubeAmpCurve) tubeAmpCurve = makeTubeAmpCurve(7.2, 4096);
    const input = ctx.createGain();
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = hpfHz;
    hpf.Q.value = 0.707;
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = "lowshelf";
    eqLow.frequency.value = 220;
    eqLow.gain.value = 0;
    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = "highshelf";
    eqHigh.frequency.value = 3800;
    eqHigh.gain.value = 0;
    const driveDry = ctx.createGain();
    driveDry.gain.value = 1.0;
    // Summed track-bus guitar amp / overdrive stage (polyphonic power chords intermodulate BEFORE clipping!)
    const driveTightHp = ctx.createBiquadFilter();
    driveTightHp.type = "highpass";
    driveTightHp.frequency.value = 115;
    driveTightHp.Q.value = 0.7;
    const driveMid = ctx.createBiquadFilter();
    driveMid.type = "peaking";
    driveMid.frequency.value = 840;
    driveMid.Q.value = 1.1;
    driveMid.gain.value = 0;
    const drivePre = ctx.createGain();
    drivePre.gain.value = 1.6;
    const driveShaper = ctx.createWaveShaper();
    driveShaper.curve = tubeAmpCurve;
    driveShaper.oversample = "4x";
    const driveCabLp = ctx.createBiquadFilter();
    driveCabLp.type = "lowpass";
    driveCabLp.frequency.value = 12000;
    driveCabLp.Q.value = 1.15;
    const driveCabBody = ctx.createBiquadFilter();
    driveCabBody.type = "peaking";
    driveCabBody.frequency.value = 140;
    driveCabBody.Q.value = 1.3;
    driveCabBody.gain.value = 0;
    const driveWet = ctx.createGain();
    driveWet.gain.value = 0.0;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = id === "bass" ? 1.25 : 0.65;
    // Tempo-synced LFO (assignable to Filter cutoff, Auto-Pan, or Tremolo Volume!)
    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = "sine";
    lfoOsc.frequency.value = 2.0;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.0;
    const lfoPanGain = ctx.createGain();
    lfoPanGain.gain.value = 0.0;
    const lfoVolGain = ctx.createGain();
    lfoVolGain.gain.value = 0.0;
    lfoOsc.connect(lfoGain);
    lfoOsc.connect(lfoPanGain);
    lfoOsc.connect(lfoVolGain);
    lfoGain.connect(filter.detune);
    lfoOsc.start();

    // Per-track Compressor + Makeup Gain (transparent at threshold=0, ratio=1)
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = 0;
    comp.knee.value = 6;
    comp.ratio.value = 1;
    comp.attack.value = 0.01;
    comp.release.value = 0.12;
    const compMakeup = ctx.createGain();
    compMakeup.gain.value = 1.0;

    // True Mid/Side Stereo Width processor (0 = mono, 1 = unity identity, 2 = 200% super-wide)
    const msSplit = ctx.createChannelSplitter(2);
    const msLtoM = ctx.createGain(); msLtoM.gain.value = 0.5;
    const msRtoM = ctx.createGain(); msRtoM.gain.value = 0.5;
    const msLtoS = ctx.createGain(); msLtoS.gain.value = 0.5;
    const msRtoS = ctx.createGain(); msRtoS.gain.value = -0.5;
    const msMid = ctx.createGain(); msMid.gain.value = 1.0;
    const msSide = ctx.createGain(); msSide.gain.value = 1.0;
    const msSideInv = ctx.createGain(); msSideInv.gain.value = -1.0;
    const msMerge = ctx.createChannelMerger(2);

    const panner = ctx.createStereoPanner();
    lfoPanGain.connect(panner.pan);
    const tremoloGain = ctx.createGain();
    tremoloGain.gain.value = 1.0;
    lfoVolGain.connect(tremoloGain.gain);
    const sidechain = ctx.createGain();
    sidechain.gain.value = 1.0;
    const gateGain = ctx.createGain();
    gateGain.gain.value = 1.0;
    const fader = ctx.createGain();
    const revPreDelay = ctx.createDelay(0.25);
    revPreDelay.delayTime.value = 0.0;
    const revSend = ctx.createGain();
    const delSend = ctx.createGain();
    const chSend = ctx.createGain();

    input.connect(hpf);
    hpf.connect(eqLow);
    eqLow.connect(eqHigh);
    eqHigh.connect(driveDry);
    eqHigh.connect(driveTightHp);
    driveTightHp.connect(driveMid);
    driveMid.connect(drivePre);
    drivePre.connect(driveShaper);
    driveShaper.connect(driveCabLp);
    driveCabLp.connect(driveCabBody);
    driveCabBody.connect(driveWet);
    driveDry.connect(filter);
    driveWet.connect(filter);
    filter.connect(comp);
    comp.connect(compMakeup);
    compMakeup.connect(msSplit);
    msSplit.connect(msLtoM, 0);
    msSplit.connect(msRtoM, 1);
    msSplit.connect(msLtoS, 0);
    msSplit.connect(msRtoS, 1);
    msLtoM.connect(msMid);
    msRtoM.connect(msMid);
    msLtoS.connect(msSide);
    msRtoS.connect(msSide);
    msMid.connect(msMerge, 0, 0);
    msMid.connect(msMerge, 0, 1);
    msSide.connect(msMerge, 0, 0);
    msSide.connect(msSideInv);
    msSideInv.connect(msMerge, 0, 1);
    msMerge.connect(panner);
    panner.connect(tremoloGain);
    tremoloGain.connect(sidechain);
    sidechain.connect(gateGain);
    gateGain.connect(fader);
    fader.connect(masterIn);
    fader.connect(revPreDelay);
    revPreDelay.connect(revSend);
    revSend.connect(reverbBus);
    fader.connect(delSend);
    delSend.connect(delayBus);
    fader.connect(chSend);
    chSend.connect(chorusBus);

    strips[id] = {
      id, input, hpf, eqLow, eqHigh,
      driveDry, driveTightHp, driveMid, drivePre, driveShaper, driveCabLp, driveCabBody, driveWet,
      filter, lfoOsc, lfoGain, lfoPanGain, lfoVolGain, tremoloGain, comp, compMakeup, msSide, panner, sidechain, gateGain, fader,
      revPreDelay, revSend, currentReverbBusKey: "global", delSend, localDelay: null, currentDelayMode: "global", chSend,
    };
    if (trackPeaks[id] === undefined) trackPeaks[id] = 0;
  }

  function ensureTrackLocalDelay(st) {
    if (st.localDelay || !ctx) return st.localDelay;
    const inBus = ctx.createGain();
    const dL = ctx.createDelay(2.0);
    const dR = ctx.createDelay(2.0);
    dL.delayTime.value = 0.35;
    dR.delayTime.value = 0.345;
    const fbL = ctx.createGain(); fbL.gain.value = 0.35;
    const fbR = ctx.createGain(); fbR.gain.value = 0.33;
    const toneL = ctx.createBiquadFilter(); toneL.type = "lowpass"; toneL.frequency.value = 2600;
    const toneR = ctx.createBiquadFilter(); toneR.type = "lowpass"; toneR.frequency.value = 2400;
    const panL = ctx.createStereoPanner(); panL.pan.value = -0.7;
    const panR = ctx.createStereoPanner(); panR.pan.value = 0.7;
    const ret = ctx.createGain(); ret.gain.value = 0.62;
    inBus.connect(dL);
    dL.connect(toneL); toneL.connect(panL); panL.connect(ret);
    toneL.connect(fbL); fbL.connect(dR);
    dR.connect(toneR); toneR.connect(panR); panR.connect(ret);
    toneR.connect(fbR); fbR.connect(dL);
    ret.connect(masterIn);
    st.localDelay = { inBus, dL, dR, fbL, fbR, panL, panR, ret };
    return st.localDelay;
  }

  // Dedicated Per-Row Drum Sub-Mixer Strips (kick, snare, clap, hat, crash, tom, ride, shaker!)
  function createDrumRowStrip(row) {
    if (!ctx || drumStrips[row] || !strips.drums) return;
    const input = ctx.createGain();
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = "lowshelf"; eqLow.frequency.value = 180; eqLow.gain.value = 0;
    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = "highshelf"; eqHigh.frequency.value = 4200; eqHigh.gain.value = 0;
    const driveDry = ctx.createGain(); driveDry.gain.value = 1.0;
    const drivePre = ctx.createGain(); drivePre.gain.value = 1.0;
    const driveShaper = ctx.createWaveShaper();
    driveShaper.curve = getAmpCurves().crunch;
    driveShaper.oversample = "2x";
    const driveWet = ctx.createGain(); driveWet.gain.value = 0.0;
    const panner = ctx.createStereoPanner();
    const sidechain = ctx.createGain(); sidechain.gain.value = 1.0;
    const fader = ctx.createGain(); fader.gain.value = 1.0;
    const revSend = ctx.createGain(); revSend.gain.value = 0.0;

    input.connect(eqLow);
    eqLow.connect(eqHigh);
    eqHigh.connect(driveDry);
    eqHigh.connect(drivePre);
    drivePre.connect(driveShaper);
    driveShaper.connect(driveWet);
    driveDry.connect(panner);
    driveWet.connect(panner);
    panner.connect(sidechain);
    sidechain.connect(fader);
    fader.connect(strips.drums.input);
    fader.connect(revSend);
    revSend.connect(reverbBus);

    drumStrips[row] = { row, input, eqLow, eqHigh, driveDry, drivePre, driveShaper, driveWet, panner, sidechain, fader, revSend };
  }

  function getDrumRowDest(row) {
    return drumStrips[row]?.input || strips.drums?.input || null;
  }

  function getDrumRowCfg(row) {
    if (!state.drumRows) state.drumRows = defaultDrumRows();
    if (!state.drumRows[row]) state.drumRows[row] = normalizeDrumRow(row);
    return state.drumRows[row];
  }

  function isDrumRowAudible(row) {
    const rows = state.drumRows || defaultDrumRows();
    const r = rows[row];
    if (!r || r.mute || r.volume <= 0.005) return false;
    const anySolo = DRUM_ROW_KEYS.some((k) => rows[k]?.solo);
    return !anySolo || r.solo;
  }

  const PACK_VER = "v=17";
  function ensureManifests() {
    if (manifestsPromise) return manifestsPromise;
    manifestsPromise = (async () => {
      try {
        const [instResp, drumResp] = await Promise.all([
          fetch(`${PACK_BASE}instruments/manifest.json?${PACK_VER}`),
          fetch(`${PACK_BASE}drums/manifest.json?${PACK_VER}`),
        ]);
        const rawInst = instResp.ok ? await instResp.json() : [];
        const rawDrum = drumResp.ok ? await drumResp.json() : [];
        const instEntries = Array.isArray(rawInst) ? rawInst : (rawInst?.instruments || []);
        const drumEntries = Array.isArray(rawDrum) ? rawDrum : (rawDrum?.drums || []);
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
      } catch (err) {
        console.error("[MusicLab] Failed to load sample manifests:", err);
      }
    })();
    return manifestsPromise;
  }

  const STUDIO_SAMPLE_ALIAS = {
    guitar_jazz: "guitar_clean",
    guitar_overdrive: "guitar_clean",
    guitar_dist: "guitar_clean",
    tenor_sax: "alto_sax",
    acoustic_bass: "contrabass",
  };
  let guitarOdCurve = null;
  let guitarDistCurve = null;

  function ensureInstrumentLoaded(instId) {
    if (PROCEDURAL_SYNTHS.has(instId)) return Promise.resolve();
    const resolvedId = STUDIO_SAMPLE_ALIAS[instId] || instId;
    if (!ctx || !resolvedId || loadedInstIds.has(resolvedId)) return Promise.resolve();
    if (loadingInstPromises.has(resolvedId)) return loadingInstPromises.get(resolvedId);
    const localCtx = ctx;
    const p = (async () => {
      await ensureManifests();
      const entries = instManifestMap?.get(resolvedId) || [];
      if (!entries.length) {
        loadedInstIds.add(resolvedId);
        return;
      }
      await Promise.all(entries.map(async (item) => {
        try {
          const r = await fetch(`${PACK_BASE}${item.path}?${PACK_VER}`);
          if (!r.ok) return;
          const audioBuf = await localCtx.decodeAudioData(await r.arrayBuffer());
          const midi = noteToMidi(item.note);
          if (!sampleBuffers.has(resolvedId)) sampleBuffers.set(resolvedId, []);
          sampleBuffers.get(resolvedId).push({ midi, buffer: audioBuf });
          samplesLoadedCount++;
        } catch (err) {
          console.warn("[MusicLab] Failed to decode sample:", item.path, err);
        }
      }));
      const arr = sampleBuffers.get(resolvedId);
      if (arr) arr.sort((a, b) => a.midi - b.midi);
      loadedInstIds.add(resolvedId);
      loadingInstPromises.delete(resolvedId);
      notify();
    })();
    loadingInstPromises.set(resolvedId, p);
    return p;
  }

  function ensureDrumKitLoaded(kitIdRaw) {
    const kitId = normalizeDrumKit(kitIdRaw);
    if (!ctx || ANALOG_DRUM_KITS.has(kitId) || loadedKitIds.has(kitId)) return Promise.resolve();
    if (loadingKitPromises.has(kitId)) return loadingKitPromises.get(kitId);
    const localCtx = ctx;
    const p = (async () => {
      await ensureManifests();
      const entries = drumManifestMap?.get(kitId) || [];
      await Promise.all(entries.map(async (item) => {
        try {
          const r = await fetch(`${PACK_BASE}${item.path}?${PACK_VER}`);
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

  let lastSyncedBpm = 0;

  function validateAutomationTarget(target) {
    const t = String(target || "").trim();
    if (!t) throw new Error("Automation target is required.");
    if (VALID_AUTOMATION_MASTER.has(t) || VALID_AUTOMATION_FX.has(t)) return t;
    const parts = t.split(".");
    if (parts.length === 2) {
      const [trId, prop] = parts;
      if (state.tracks?.[trId] && VALID_AUTOMATION_TRACK_PROPS.has(prop)) return t;
    }
    if (parts.length === 3 && parts[0] === "drums") {
      const [, row, prop] = parts;
      if (DRUM_ROW_KEYS.includes(row) && VALID_AUTOMATION_DRUM_ROW_PROPS.has(prop)) return t;
    }
    const validTracks = Object.keys(state.tracks || {}).join("|");
    throw new Error(
      `Invalid automation target "${t}". Valid targets: master.bpm, master.cutoffHz, master.volume, fx.reverbMix, fx.delayMix, fx.chorus, fx.gatedReverb, fx.lofi, drums.<${DRUM_ROW_KEYS.join("|")}>.<volume|pan|eqLowDb|eqHighDb|drive|reverb|sidechain|mute>, or <${validTracks}>.<cutoffHz|hpfHz|filterQ|volume|pan|reverb|delay|drive|tranceGate|lfoDepth|stereoWidth|sidechain|detuneCents|chorus|mute>.`
    );
  }

  function getBpmAt(barFloat = 0) {
    const bars = Math.max(1, state.bars || 8);
    const bf = clamp(Number(barFloat) || 0, 0, bars);
    const barIdx = Math.min(bars - 1, Math.max(0, Math.floor(bf)));
    const sec = getSectionForBar(barIdx);
    const bpmAutos = (state.automations || [])
      .filter((a) => a && a.target === "master.bpm")
      .sort((a, b) => a.startBar - b.startBar);
    let activeAuto = null;
    for (const a of bpmAutos) {
      if (a.startBar <= bf + 1e-6) activeAuto = a;
    }
    if (sec && typeof sec.bpm === "number" && Number.isFinite(sec.bpm)) {
      if (!activeAuto || sec.startBar >= activeAuto.endBar - 1e-6) {
        return clamp(sec.bpm, 65, 200);
      }
    }
    if (activeAuto) {
      const fromB = clamp(Number(activeAuto.from ?? state.bpm ?? 100), 65, 200);
      const toB = clamp(Number(activeAuto.to ?? fromB), 65, 200);
      const span = activeAuto.endBar - activeAuto.startBar;
      if (activeAuto.curve === "step" || span <= 1e-6 || bf >= activeAuto.endBar - 1e-6) {
        return toB;
      }
      let u = clamp((bf - activeAuto.startBar) / span, 0, 1);
      if (activeAuto.curve === "smooth") u = 0.5 - 0.5 * Math.cos(u * Math.PI);
      else if (activeAuto.curve === "exp") u = u * u;
      return clamp(fromB + (toB - fromB) * u, 65, 200);
    }
    return clamp(state.bpm || 100, 65, 200);
  }

  function getStepsPerBar() {
    return TIME_SIG_STEPS[state?.timeSignature] || 16;
  }

  function computeStepsSeconds(startStep, numSteps) {
    const spb = getStepsPerBar();
    const totalSteps = Math.max(spb, (state.bars || 8) * spb);
    const count = Math.max(0, Number(numSteps) || 0);
    const whole = Math.floor(count);
    const frac = count - whole;
    let sum = 0;
    for (let i = 0; i < whole; i++) {
      const s = ((Math.floor(startStep) + i) % totalSteps + totalSteps) % totalSteps;
      sum += 60 / getBpmAt(s / spb) / 4;
    }
    if (frac > 1e-4) {
      const s = ((Math.floor(startStep) + whole) % totalSteps + totalSteps) % totalSteps;
      sum += frac * (60 / getBpmAt(s / spb) / 4);
    }
    return sum;
  }

  function computeLoopSeconds() {
    return computeStepsSeconds(0, (state.bars || 8) * getStepsPerBar());
  }

  function buildTempoMap() {
    const bars = Math.max(1, state.bars || 8);
    const pts = new Set([0, bars]);
    const secs = state.sections || buildDefaultSections(bars, state.sectionSplitBar);
    for (const s of secs) {
      if (typeof s.bpm === "number" && Number.isFinite(s.bpm)) {
        pts.add(clamp(s.startBar, 0, bars));
        pts.add(clamp(s.startBar + s.bars, 0, bars));
      }
    }
    const bpmAutos = (state.automations || []).filter((a) => a && a.target === "master.bpm");
    for (const a of bpmAutos) {
      pts.add(clamp(a.startBar, 0, bars));
      pts.add(clamp(a.endBar, 0, bars));
    }
    const sorted = [...pts].sort((a, b) => a - b);
    const rawSegs = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const sb = sorted[i];
      const eb = sorted[i + 1];
      if (eb - sb < 1e-6) continue;
      const fromBpm = Number(getBpmAt(sb + 1e-5).toFixed(2));
      const toBpm = Number(getBpmAt(eb - 1e-5).toFixed(2));
      const matchingAuto = bpmAutos.find((a) => sb >= a.startBar - 1e-5 && eb <= a.endBar + 1e-5 && a.curve !== "step" && a.endBar > a.startBar);
      const curve = Math.abs(toBpm - fromBpm) < 0.01 ? "const" : (matchingAuto?.curve || "linear");
      const prev = rawSegs[rawSegs.length - 1];
      if (prev && prev.curve === "const" && curve === "const" && Math.abs(prev.toBpm - fromBpm) < 0.01) {
        prev.endBar = eb;
      } else {
        rawSegs.push({ startBar: sb, endBar: eb, fromBpm, toBpm, curve });
      }
    }
    return rawSegs;
  }

  function syncTempoAudioParams(bpmVal, atTime = ctx?.currentTime || 0, tau = 0.04) {
    if (!ctx) return;
    const bpmNow = clamp(bpmVal || state.bpm || 100, 65, 200);
    lastSyncedBpm = bpmNow;
    const isRetro = mode === "retro";
    const fx = state.fx;
    if (delayL && delayR) {
      const beatSec = 60 / bpmNow;
      const divMult = fx.delayDiv === "1/8" ? 0.5 : fx.delayDiv === "1/4" ? 1.0 : fx.delayDiv === "1/2" ? 1.5 : 0.75;
      const dTime = clamp(beatSec * divMult, 0.08, 1.85);
      delayL.delayTime.setTargetAtTime(dTime, atTime, tau);
      delayR.delayTime.setTargetAtTime(dTime * 0.985, atTime, tau);
    }
    const hzByRate = { "1/2": bpmNow / 120, "1/4": bpmNow / 60, "1/8": bpmNow / 30, "1/16": bpmNow / 15 };
    const divToMult = { "1/16": 0.25, "1/8": 0.5, "3/16": 0.75, "1/4": 1.0, "1/2": 1.5 };
    const beatSec = 60 / bpmNow;
    for (const [id, st] of Object.entries(strips)) {
      const tr = state.tracks[id];
      if (!tr) continue;
      if (st.lfoOsc) {
        const lRate = VALID_LFO_RATES.includes(tr.lfoRate) ? tr.lfoRate : "off";
        if (!isRetro && lRate !== "off") {
          st.lfoOsc.frequency.setTargetAtTime(hzByRate[lRate] || 2.0, atTime, tau);
        }
      }
      if (st.localDelay && st.currentDelayMode === "local") {
        const ms = typeof tr.delayTimeMs === "number" && tr.delayTimeMs > 0 ? tr.delayTimeMs / 1000 : null;
        const dSec = clamp(ms ?? (beatSec * (divToMult[tr.delayTime] || 0.75)), 0.015, 1.9);
        st.localDelay.dL.delayTime.setTargetAtTime(dSec, atTime, tau);
        st.localDelay.dR.delayTime.setTargetAtTime(tr.delayPingPong === false ? dSec : dSec * 0.985, atTime, tau);
      }
    }
  }

  function applyAllAudioParams(immediate = false) {
    if (!ctx) return;
    const now = ctx.currentTime;
    const tau = immediate ? 0.002 : 0.025;
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    const isRetro = mode === "retro";
    const VALID_FTYPES = new Set(["lowpass", "highpass", "bandpass", "notch"]);

    const allIds = [...TRACK_META.map((t) => t.id), ...(state.customTracks || []).map((t) => t.id)];
    for (const id of allIds) {
      const tr = state.tracks[id];
      if (!strips[id]) createStripNode(id, 82);
      const st = strips[id];
      if (!tr || !st) continue;
      const audible = !tr.mute && (!anySolo || tr.solo);
      const gain = audible ? clamp(tr.volume, 0, 1.2) : 0.0;
      st.fader.gain.setTargetAtTime(gain, now, tau);
      st.panner.pan.setTargetAtTime(clamp(tr.pan || 0, -1, 1), now, tau);
      const fType = VALID_FTYPES.has(tr.filterType) ? tr.filterType : "lowpass";
      if (st.filter.type !== fType) st.filter.type = fType;
      st.filter.frequency.setTargetAtTime(
        isRetro ? Math.max(5200, tr.cutoffHz || 8000) : clamp(tr.cutoffHz || 4500, 120, 18000),
        now,
        tau
      );
      if (st.hpf) {
        const defHpf = id === "drums" || id === "bass" ? 28 : id === "pads" ? 78 : 82;
        st.hpf.frequency.setTargetAtTime(clamp(Number(tr.hpfHz ?? defHpf), 20, 2000), now, tau);
      }
      st.filter.Q.setTargetAtTime(clamp(tr.filterQ ?? (id === "bass" ? 1.25 : 0.65), 0.5, 12), now, tau);
      st.eqLow.gain.setTargetAtTime(clamp(tr.eqLowDb || 0, -12, 12), now, tau);
      st.eqHigh.gain.setTargetAtTime(clamp(tr.eqHighDb || 0, -12, 12), now, tau);

      // Summed track-bus Pedalboard & 4x12 Cab DSP (crunch / overdrive / fuzz / metal / bitcrush + cabSim)
      const curves = getAmpCurves();
      const rawDrv = isRetro ? 0 : clamp(tr.drive || 0, 0, 1);
      const reqType = VALID_DRIVE_TYPES.includes(tr.driveType) ? tr.driveType : "auto";
      let resolvedType = reqType;
      if (reqType === "auto") {
        if (tr.instrument === "guitar_dist") resolvedType = "metal";
        else if (tr.instrument === "guitar_overdrive") resolvedType = "overdrive";
        else if (rawDrv > 0.02) resolvedType = "overdrive";
        else resolvedType = "clean";
      }
      if (isRetro || resolvedType === "clean") {
        st.driveDry.gain.setTargetAtTime(1.0, now, tau);
        st.driveWet.gain.setTargetAtTime(0.0, now, tau);
        st.drivePre.gain.setTargetAtTime(1.0, now, tau);
        st.driveMid.gain.setTargetAtTime(0.0, now, tau);
        st.driveCabBody.gain.setTargetAtTime(0.0, now, tau);
        st.driveCabLp.frequency.setTargetAtTime(15000, now, tau);
      } else {
        const targetCurve = curves[resolvedType] || curves.overdrive;
        if (st.driveShaper.curve !== targetCurve) st.driveShaper.curve = targetCurve;
        const floorByType = { crunch: 0.42, overdrive: 0.50, fuzz: 0.68, metal: 0.78, bitcrush: 0.52 };
        const effDrv = Math.max(rawDrv, reqType === "auto" ? (tr.instrument === "guitar_dist" ? 0.78 : tr.instrument === "guitar_overdrive" ? 0.48 : rawDrv) : (floorByType[resolvedType] || 0.5));
        const cabOn = typeof tr.cabSim === "boolean" ? tr.cabSim : (resolvedType !== "bitcrush");

        const MODE_CFG = {
          crunch:    { hp: 95,  midHz: 780, midDb: 2.6,  bodyHz: 145, bodyDb: 2.0, pre: 2.2 + effDrv * 4.5, dry: 0.14, wet: 0.68, cabHz: 5300 - effDrv * 450 },
          overdrive: { hp: 130, midHz: 880, midDb: 4.8,  bodyHz: 140, bodyDb: 2.4, pre: 3.0 + effDrv * 6.6, dry: 0.06, wet: 0.62, cabHz: 4800 - effDrv * 500 },
          fuzz:      { hp: 65,  midHz: 620, midDb: -3.0, bodyHz: 115, bodyDb: 4.0, pre: 4.6 + effDrv * 13.0, dry: 0.0, wet: 0.52, cabHz: 3700 - effDrv * 450 },
          metal:     { hp: 145, midHz: 520, midDb: -2.2, bodyHz: 125, bodyDb: 4.2, pre: 5.4 + effDrv * 13.5, dry: 0.0, wet: 0.54, cabHz: 4150 - effDrv * 550 },
          bitcrush:  { hp: 75,  midHz: 1200, midDb: 1.5, bodyHz: 140, bodyDb: 0.0, pre: 1.1 + effDrv * 2.6, dry: Math.max(0, 0.35 - effDrv * 0.35), wet: 0.72, cabHz: 4600 },
        };
        const cfg = MODE_CFG[resolvedType] || MODE_CFG.overdrive;
        st.driveTightHp.frequency.setTargetAtTime(cfg.hp, now, tau);
        st.driveMid.frequency.setTargetAtTime(cfg.midHz, now, tau);
        st.driveMid.gain.setTargetAtTime(cfg.midDb, now, tau);
        st.drivePre.gain.setTargetAtTime(cfg.pre, now, tau);
        st.driveDry.gain.setTargetAtTime(cfg.dry, now, tau);
        st.driveWet.gain.setTargetAtTime(cfg.wet, now, tau);
        st.driveCabLp.frequency.setTargetAtTime(cabOn ? clamp(cfg.cabHz, 3000, 6200) : 16000, now, tau);
        st.driveCabBody.frequency.setTargetAtTime(cfg.bodyHz, now, tau);
        st.driveCabBody.gain.setTargetAtTime(cabOn ? cfg.bodyDb : 0.0, now, tau);
      }
      // Tempo-synced LFO (assignable to Filter cutoff, Auto-Pan, or Tremolo Volume!)
      if (st.lfoOsc && st.lfoGain) {
        const lRate = VALID_LFO_RATES.includes(tr.lfoRate) ? tr.lfoRate : "off";
        const lDepth = isRetro || lRate === "off" ? 0 : clamp(tr.lfoDepth ?? 0, 0, 1);
        const lTarget = VALID_LFO_TARGETS.includes(tr.lfoTarget) ? tr.lfoTarget : "filter";
        const bpmNow = getBpmAt(displayStep128 / getStepsPerBar());
        const hzByRate = { "1/2": bpmNow / 120, "1/4": bpmNow / 60, "1/8": bpmNow / 30, "1/16": bpmNow / 15 };
        st.lfoOsc.frequency.setTargetAtTime(hzByRate[lRate] || 2.0, now, tau);
        st.lfoGain.gain.setTargetAtTime(lTarget === "filter" ? lDepth * 2600 : 0, now, tau);
        if (st.lfoPanGain) st.lfoPanGain.gain.setTargetAtTime(lTarget === "pan" ? lDepth * 0.85 : 0, now, tau);
        if (st.lfoVolGain) st.lfoVolGain.gain.setTargetAtTime(lTarget === "volume" ? lDepth * 0.48 : 0, now, tau);
        if (st.tremoloGain) st.tremoloGain.gain.setTargetAtTime(lTarget === "volume" ? (1.0 - lDepth * 0.45) : 1.0, now, tau);
      }
      if (st.gateGain && (isRetro || (tr.tranceGate || 0) <= 0.01)) {
        st.gateGain.gain.setTargetAtTime(1.0, now, tau);
      }
      // Per-track Compressor + Makeup Gain
      if (st.comp && st.compMakeup) {
        const cThresh = clamp(Number(tr.compThreshold ?? 0), -50, 0);
        const cRatio = clamp(Number(tr.compRatio ?? 1), 1, 20);
        const cAtk = clamp(Number(tr.compAttackMs ?? 10), 1, 100) / 1000;
        const cRel = clamp(Number(tr.compReleaseMs ?? 120), 20, 1000) / 1000;
        const cMakeup = Math.pow(10, clamp(Number(tr.compMakeupDb ?? 0), 0, 18) / 20);
        st.comp.threshold.setTargetAtTime(cThresh, now, tau);
        st.comp.ratio.setTargetAtTime(cRatio, now, tau);
        st.comp.attack.setTargetAtTime(cAtk, now, tau);
        st.comp.release.setTargetAtTime(cRel, now, tau);
        st.compMakeup.gain.setTargetAtTime(cMakeup, now, tau);
      }
      // Per-track Mid/Side Stereo Width (0=mono, 1=normal, 2=extra-wide)
      if (st.msSide) {
        st.msSide.gain.setTargetAtTime(isRetro ? 1.0 : clamp(Number(tr.stereoWidth ?? 1.0), 0, 2), now, tau);
      }
      // Per-track Reverb Pre-Delay + Per-Track Reverb IR Routing (front/back depth!)
      if (st.revPreDelay) {
        st.revPreDelay.delayTime.setTargetAtTime(clamp(Number(tr.reverbPreDelayMs ?? 0), 0, 150) / 1000, now, tau);
      }
      const targetRevKey = resolveReverbBusKey(tr.reverbIr);
      if (st.revSend && reverbBuses[targetRevKey] && st.currentReverbBusKey !== targetRevKey) {
        try { st.revSend.disconnect(); } catch {}
        st.revSend.connect(reverbBuses[targetRevKey]);
        st.currentReverbBusKey = targetRevKey;
      }
      st.revSend.gain.setTargetAtTime(isRetro ? (tr.reverb || 0) * 0.08 : (tr.reverb || 0) * 0.55, now, tau);
      // Per-track dedicated delay vs global delay bus routing!
      const useLocalDel = !isRetro && ((typeof tr.delayTime === "string" && tr.delayTime !== "global" && VALID_TRACK_DELAY_TIMES.includes(tr.delayTime)) || (typeof tr.delayTimeMs === "number" && tr.delayTimeMs > 0));
      if (useLocalDel) {
        const ld = ensureTrackLocalDelay(st);
        if (st.currentDelayMode !== "local" && ld) {
          try { st.delSend.disconnect(); } catch {}
          st.delSend.connect(ld.inBus);
          st.currentDelayMode = "local";
        }
        if (ld) {
          const fb = clamp(Number(tr.delayFeedback ?? 0.35), 0.05, 0.85);
          const pp = tr.delayPingPong !== false;
          ld.fbL.gain.setTargetAtTime(fb, now, tau);
          ld.fbR.gain.setTargetAtTime(pp ? fb * 0.94 : fb, now, tau);
          ld.panL.pan.setTargetAtTime(pp ? -0.72 : 0, now, tau);
          ld.panR.pan.setTargetAtTime(pp ? 0.72 : 0, now, tau);
        }
      } else if (st.currentDelayMode !== "global") {
        try { st.delSend.disconnect(); } catch {}
        st.delSend.connect(delayBus);
        st.currentDelayMode = "global";
      }
      st.delSend.gain.setTargetAtTime(isRetro ? (tr.delay || 0) * 0.08 : (tr.delay || 0) * 0.45, now, tau);
      // Per-track chorus: explicit 0..1 overrides automatic 80s synth-only chorus!
      const isSynthChorusInst = /^(synth_|pad_|epiano|lead_|supersaw)/.test(tr.instrument || "");
      const autoChAmt = isSynthChorusInst && (id === "pads" || id === "lead" || id.startsWith("track_"))
        ? (id === "pads" ? 0.85 : 0.34)
        : 0.0;
      const chAmt = isRetro ? 0.0 : (typeof tr.chorus === "number" ? clamp(tr.chorus, 0, 1) : autoChAmt);
      st.chSend.gain.setTargetAtTime(chAmt, now, tau);
    }

    // Apply Per-Row Drum Sub-Mixer Strips (volume, pan, EQ, drive, reverb, mute/solo!)
    if (!state.drumRows) state.drumRows = defaultDrumRows();
    const anyDrumSolo = DRUM_ROW_KEYS.some((k) => state.drumRows[k]?.solo);
    for (const row of DRUM_ROW_KEYS) {
      if (!drumStrips[row]) createDrumRowStrip(row);
      const ds = drumStrips[row];
      const rc = getDrumRowCfg(row);
      if (!ds) continue;
      const rowOn = !rc.mute && (!anyDrumSolo || rc.solo);
      ds.fader.gain.setTargetAtTime(rowOn ? clamp(Number(rc.volume ?? 1), 0, 1.5) : 0, now, tau);
      ds.panner.pan.setTargetAtTime(clamp(Number(rc.pan ?? 0), -1, 1), now, tau);
      ds.eqLow.gain.setTargetAtTime(clamp(Number(rc.eqLowDb ?? 0), -18, 12), now, tau);
      ds.eqHigh.gain.setTargetAtTime(clamp(Number(rc.eqHighDb ?? 0), -18, 12), now, tau);
      const rd = isRetro ? 0 : clamp(Number(rc.drive ?? 0), 0, 1);
      ds.driveDry.gain.setTargetAtTime(1.0 - rd * 0.82, now, tau);
      ds.drivePre.gain.setTargetAtTime(1.0 + rd * 8.5, now, tau);
      ds.driveWet.gain.setTargetAtTime(rd * 0.68, now, tau);
      ds.revSend.gain.setTargetAtTime(isRetro ? 0 : clamp(Number(rc.reverb ?? 0), 0, 1) * 0.65, now, tau);
    }

    const fx = state.fx;
    if (masterDcBlock) masterDcBlock.frequency.setTargetAtTime(clamp(Number(fx.masterHpfHz ?? 30), 20, 300), now, tau);
    if (masterEqLow) masterEqLow.gain.setTargetAtTime(clamp(Number(fx.masterEqLowDb ?? 0), -12, 12), now, tau);
    if (masterWarmthShelf) masterWarmthShelf.gain.setTargetAtTime(-2.2 + clamp(Number(fx.masterEqHighDb ?? 0), -12, 12), now, tau);
    const warmth = isRetro ? 0.0 : clamp(fx.tapeWarmth ?? 0.30, 0, 1);
    const lofi = isRetro ? 0.0 : clamp(fx.lofi ?? 0, 0, 1);
    satDry.gain.setTargetAtTime(1.0 - Math.min(0.6, warmth * 0.35 + lofi * 0.25), now, tau);
    satWet.gain.setTargetAtTime(warmth * 0.42 + lofi * 0.30, now, tau);
    masterFilter.frequency.setTargetAtTime(
      isRetro ? 10500 : clamp(fx.masterCutoffHz ?? 14500, 180, 18000),
      now,
      tau
    );
    lofiLfoGain.gain.setTargetAtTime(lofi * 0.0014, now, tau);
    lofiTone.frequency.setTargetAtTime(18000 - lofi * 13500, now, tau);
    masterAutoGain.gain.setTargetAtTime(1.0, now, tau);

    // Master Soft Limiter / Compressor (on/off + thresholdDb ceiling!)
    const limOn = fx.limiterOn !== false;
    const limThresh = clamp(Number(fx.limiterThresholdDb ?? -1.0), -12, 0);
    if (limiter) {
      limiter.threshold.setTargetAtTime(limOn ? clamp(limThresh - 1.5, -18, 0) : 0, now, tau);
      limiter.ratio.setTargetAtTime(limOn ? 18 : 1, now, tau);
    }
    if (masterSoftLimiter) {
      const nextKey = limOn ? `on:${limThresh.toFixed(2)}` : "off";
      if (nextKey !== lastLimiterCurveKey) {
        masterSoftLimiter.curve = limOn ? buildSoftLimiterCurve(limThresh) : null;
        lastLimiterCurveKey = nextKey;
      }
    }

    reverbReturn.gain.setTargetAtTime(isRetro ? 0.08 : clamp(fx.reverbMix ?? 0.45, 0, 1) * 0.42, now, tau);
    gatedReturn.gain.setTargetAtTime(isRetro ? 0.0 : clamp(fx.gatedReverb ?? 0.78, 0, 1) * 0.66, now, tau);
    chorusReturn.gain.setTargetAtTime(isRetro ? 0.0 : clamp(fx.chorus ?? 0.78, 0, 1) * 0.64, now, tau);
    delayReturn.gain.setTargetAtTime(isRetro ? 0.06 : clamp(fx.delayMix ?? 0.44, 0, 1) * 0.42, now, tau);

    const fb = clamp(fx.delayFeedback ?? 0.32, 0.08, 0.78);
    delayFbL.gain.setTargetAtTime(fb, now, 0.04);
    delayFbR.gain.setTargetAtTime(fb * 0.94, now, 0.04);

    syncTempoAudioParams(getBpmAt(displayStep128 / 16), now, immediate ? 0.004 : 0.05);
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

  // Per-track ADSR, Filter Envelope, Velocity->Cutoff, Glide/Portamento & Real Unison Synth Helpers
  function getStripTrack(strip) {
    return strip?.id ? state.tracks?.[strip.id] : null;
  }

  function applyTrackAmpEnv(gainParam, time, dur, peak, defaults, tr) {
    const atk = (typeof tr?.attackMs === "number" && Number.isFinite(tr.attackMs))
      ? clamp(tr.attackMs, 1, 2000) / 1000
      : (defaults.attack ?? 0.008);
    const dec = (typeof tr?.decayMs === "number" && Number.isFinite(tr.decayMs))
      ? clamp(tr.decayMs, 10, 3000) / 1000
      : (defaults.decay ?? 0);
    const sus = (typeof tr?.sustain === "number" && Number.isFinite(tr.sustain))
      ? clamp(tr.sustain, 0.001, 1.0)
      : (defaults.sustain ?? 0.82);
    const rel = (typeof tr?.releaseMs === "number" && Number.isFinite(tr.releaseMs))
      ? clamp(tr.releaseMs, 20, 4000) / 1000
      : (defaults.release ?? 0.42);
    const safePeak = Math.max(0.001, peak);
    const susLevel = Math.max(0.0005, safePeak * sus);
    if (atk <= 0.002) {
      gainParam.setValueAtTime(safePeak, time);
    } else {
      gainParam.setValueAtTime(0.0001, time);
      gainParam.linearRampToValueAtTime(safePeak, time + atk);
    }
    const holdEnd = time + Math.max(atk + 0.02, dur);
    if (dec > 0.004 && Math.abs(sus - 1.0) > 0.005) {
      const decEnd = Math.min(holdEnd, time + atk + dec);
      gainParam.exponentialRampToValueAtTime(susLevel, decEnd);
      gainParam.setValueAtTime(susLevel, holdEnd);
    } else {
      gainParam.setValueAtTime(susLevel, holdEnd);
    }
    gainParam.exponentialRampToValueAtTime(0.0001, holdEnd + rel);
    return { holdEnd, rel, stopAt: holdEnd + rel + 0.04 };
  }

  function applyTrackFilterEnv(filterNode, time, baseCutoff, vel, tr, defaultStart = null, defaultEnd = null, defaultDur = 0.22) {
    const v2c = clamp(Number(tr?.velToCutoff || 0), 0, 1);
    const velBoost = v2c * (vel - 0.5) * 6500;
    const envAmt = clamp(Number(tr?.filterEnvAmt || 0), -8000, 12000);
    const hasCustomEnv = Math.abs(envAmt) > 10 || v2c > 0.01;
    if (hasCustomEnv) {
      const base = clamp((baseCutoff || 1800) + velBoost, 120, 16000);
      const peakF = clamp(base + envAmt, 120, 17500);
      const fAtk = clamp(Number(tr?.filterEnvAttackMs ?? 5), 1, 1500) / 1000;
      const fDec = clamp(Number(tr?.filterEnvDecayMs ?? 220), 20, 3000) / 1000;
      filterNode.frequency.setValueAtTime(base, time);
      filterNode.frequency.linearRampToValueAtTime(peakF, time + fAtk);
      filterNode.frequency.exponentialRampToValueAtTime(Math.max(120, base), time + fAtk + fDec);
      return true;
    }
    if (defaultStart !== null && defaultEnd !== null) {
      filterNode.frequency.setValueAtTime(clamp(defaultStart, 120, 17000), time);
      filterNode.frequency.exponentialRampToValueAtTime(clamp(defaultEnd, 120, 17000), time + Math.max(0.04, defaultDur));
    }
    return false;
  }

  function resolveMonoGlide(strip, freq, time, tr, builtInMs = 0) {
    const glideMs = (typeof tr?.glideMs === "number" && tr.glideMs > 0)
      ? clamp(tr.glideMs, 0, 500)
      : builtInMs;
    const prevF = strip?._lastMonoFreq || 0;
    const prevT = strip?._lastMonoTime || 0;
    const canSlide = glideMs > 0 && prevF > 0 && Math.abs(prevF - freq) > 0.5 && (time - prevT) > 0.005;
    if (strip) {
      strip._lastMonoFreq = freq;
      strip._lastMonoTime = time;
    }
    return { shouldSlide: canSlide, fromFreq: prevF || freq, glideSec: glideMs / 1000 };
  }

  function cancelParamAt(param, time, fallbackVal) {
    if (typeof param.cancelAndHoldAtTime === "function") {
      try { param.cancelAndHoldAtTime(time); return; } catch {}
    }
    param.cancelScheduledValues(time);
    param.setValueAtTime(fallbackVal, time);
  }

  function disposeMonoVoice(strip, atTime = null) {
    if (!strip?._monoVoice) return;
    const mv = strip._monoVoice;
    strip._monoVoice = null;
    try {
      const t = atTime ?? (ctx ? ctx.currentTime : 0);
      if (mv.gain && ctx) {
        cancelParamAt(mv.gain.gain, t, 0.0001);
        mv.gain.gain.linearRampToValueAtTime(0.0001, t + 0.012);
      }
      const stopT = t + 0.018;
      for (const o of mv.oscs || []) { try { o.node.stop(stopT); } catch {} }
      if (mv.vib) { try { mv.vib.stop(stopT); } catch {} }
      if (!isOffline) {
        setTimeout(() => {
          for (const n of mv.cleanup || []) { try { n.disconnect(); } catch {} }
        }, 60);
      }
    } catch {}
  }

  function disposeMonoSample(strip, atTime = null) {
    if (!strip?._monoSample) return;
    const ms = strip._monoSample;
    strip._monoSample = null;
    try {
      const t = atTime ?? (ctx ? ctx.currentTime : 0);
      if (ms.gain && ctx) {
        cancelParamAt(ms.gain.gain, t, 0.0001);
        ms.gain.gain.linearRampToValueAtTime(0.0001, t + 0.012);
      }
      try { ms.src.stop(t + 0.018); } catch {}
    } catch {}
  }

  function releaseAllMonoVoices() {
    const t = ctx ? ctx.currentTime : 0;
    for (const s of Object.values(strips)) {
      if (!s) continue;
      disposeMonoVoice(s, t);
      disposeMonoSample(s, t);
      s._lastMonoFreq = 0;
      s._lastMonoTime = 0;
    }
  }

  // True mono legato persistent voice: when a new note arrives while the previous note is still
  // sounding or within its release tail, DO NOT spawn a new voice or retrigger ADSR/filter envelopes —
  // simply ramp oscillator frequencies over glideMs and extend the sustain hold seamlessly.
  function triggerPersistentMonoVoice(strip, sig, freq, time, dur, vel, tr, cfg) {
    let mv = strip._monoVoice;
    if (!mv || mv.sig !== sig) {
      disposeMonoVoice(strip, time);
      mv = cfg.buildGraph(freq, time);
      mv.sig = sig;
      mv.freq = freq;
      mv.lastStart = -1;
      mv.holdEnd = -1;
      mv.releaseEnd = -1;
      mv.susLevel = 0.0001;
      mv.rel = 0.2;
      mv.hasPlayed = false;
      strip._monoVoice = mv;
    }

    const glideMs = (typeof tr?.glideMs === "number" && tr.glideMs > 0)
      ? clamp(tr.glideMs, 0, 500)
      : (cfg.builtInGlideMs || 0);
    const envDef = cfg.envDefaults || {};
    const atk = (typeof tr?.attackMs === "number" && Number.isFinite(tr.attackMs)) ? clamp(tr.attackMs, 1, 2000) / 1000 : (envDef.attack ?? 0.008);
    const sus = (typeof tr?.sustain === "number" && Number.isFinite(tr.sustain)) ? clamp(tr.sustain, 0.001, 1.0) : (envDef.sustain ?? 0.85);
    const rel = (typeof tr?.releaseMs === "number" && Number.isFinite(tr.releaseMs)) ? clamp(tr.releaseMs, 20, 4000) / 1000 : (envDef.release ?? 0.34);
    const safePeak = Math.max(0.001, cfg.peak);
    const susLevel = Math.max(0.0005, safePeak * sus);

    const isLegatoContinue = mv.hasPlayed && time >= mv.lastStart - 0.0005 && time <= mv.releaseEnd + 0.005;

    if (isLegatoContinue) {
      const glideSec = Math.max(0.004, glideMs / 1000);
      for (const o of mv.oscs) {
        const p = o.node.frequency;
        cancelParamAt(p, time, Math.max(20, mv.freq * o.mult));
        p.exponentialRampToValueAtTime(Math.max(20, freq * o.mult), time + glideSec);
      }
      const gp = mv.gain.gain;
      cancelParamAt(gp, time, Math.max(0.0005, mv.susLevel));
      const holdEnd = time + Math.max(0.02, dur);
      gp.linearRampToValueAtTime(susLevel, Math.min(holdEnd, time + 0.012));
      gp.setValueAtTime(susLevel, holdEnd);
      gp.exponentialRampToValueAtTime(0.0001, holdEnd + rel);
      mv.freq = freq;
      mv.lastStart = time;
      mv.holdEnd = holdEnd;
      mv.releaseEnd = holdEnd + rel;
      mv.susLevel = susLevel;
      mv.rel = rel;
      mv.legatoCount = (mv.legatoCount || 0) + 1;
    } else {
      const shouldSlide = glideMs > 0 && mv.hasPlayed && Math.abs(mv.freq - freq) > 0.5 && time > mv.lastStart + 0.005;
      for (const o of mv.oscs) {
        const p = o.node.frequency;
        cancelParamAt(p, time, Math.max(20, (shouldSlide ? mv.freq : freq) * o.mult));
        if (shouldSlide) {
          p.exponentialRampToValueAtTime(Math.max(20, freq * o.mult), time + glideMs / 1000);
        } else if (cfg.pitchDropMult && cfg.pitchDropSec) {
          p.setValueAtTime(Math.max(20, freq * o.mult * cfg.pitchDropMult), time);
          p.exponentialRampToValueAtTime(Math.max(20, freq * o.mult), time + cfg.pitchDropSec);
        } else {
          p.setValueAtTime(Math.max(20, freq * o.mult), time);
        }
      }
      for (const f of mv.filters || []) {
        cancelParamAt(f.node.frequency, time, clamp(f.baseCut || 1800, 120, 16000));
        if (typeof f.q === "number") f.node.Q.setValueAtTime(f.q, time);
        applyTrackFilterEnv(f.node, time, f.baseCut, vel, tr, f.defaultStart ?? null, f.defaultEnd ?? null, f.defaultDur ?? 0.22);
      }
      if (mv.vibG && cfg.vibratoCents) {
        cancelParamAt(mv.vibG.gain, time, 0);
        mv.vibG.gain.setValueAtTime(0.0, time);
        mv.vibG.gain.linearRampToValueAtTime(cfg.vibratoCents, time + Math.min(0.45, dur * 0.6));
      }
      cancelParamAt(mv.gain.gain, time, 0.0001);
      const envRes = applyTrackAmpEnv(mv.gain.gain, time, dur, safePeak, envDef, tr);
      mv.hasPlayed = true;
      mv.freq = freq;
      mv.lastStart = time;
      mv.holdEnd = envRes.holdEnd;
      mv.releaseEnd = envRes.holdEnd + envRes.rel;
      mv.susLevel = susLevel;
      mv.rel = envRes.rel;
      mv.triggerCount = (mv.triggerCount || 0) + 1;
    }

    strip._lastMonoFreq = freq;
    strip._lastMonoTime = time;
  }

  function playUnisonSynthVoice(strip, waveType, midi, time, dur, vel, opts = {}) {
    if (activeVoices >= MAX_VOICES) return;
    const tr = getStripTrack(strip);
    const freq = midiToFreq(midi);
    const dest = strip.input || strip;
    const count = clamp(Math.round(tr?.unison ?? opts.defaultUnison ?? 5), 1, 7);
    const detuneMax = clamp(Number(tr?.unisonDetune ?? opts.defaultDetune ?? 28), 0, 80);
    const spread = clamp(Number(tr?.unisonSpread ?? opts.defaultSpread ?? 0.65), 0, 1);
    const baseCut = tr?.cutoffHz ? Math.min(tr.cutoffHz, opts.baseCutoff ?? 5500) : (opts.baseCutoff ?? 5500);
    const pk = clamp(vel * (opts.gainMult ?? 0.30), 0.02, 0.46);
    const envDefaults = {
      attack: opts.attack ?? 0.008,
      decay: opts.decay ?? 0,
      sustain: opts.sustain ?? 0.85,
      release: opts.release ?? 0.34,
    };

    if (tr?.legato) {
      const sig = `unison:${waveType}:${count}:${Math.round(detuneMax)}:${Math.round(spread * 100)}:${opts.subTriangle ? 1 : 0}:${opts.vibratoCents ? 1 : 0}`;
      triggerPersistentMonoVoice(strip, sig, freq, time, dur, vel, tr, {
        peak: pk,
        envDefaults,
        vibratoCents: opts.vibratoCents || 0,
        buildGraph: (initFreq, startTime) => {
          const vf = ctx.createBiquadFilter();
          vf.type = "lowpass";
          vf.Q.value = opts.q ?? 1.2;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, startTime);
          vf.connect(g);
          g.connect(dest);
          let vib = null, vibG = null;
          const cleanup = [vf, g];
          if (opts.vibratoCents) {
            vib = ctx.createOscillator();
            vib.frequency.value = 5.2;
            vibG = ctx.createGain();
            vibG.gain.setValueAtTime(0, startTime);
            vib.connect(vibG);
            vib.start(startTime);
            cleanup.push(vib, vibG);
          }
          const perVoiceGain = 1 / Math.sqrt(count);
          const oscs = [];
          for (let idx = 0; idx < count; idx++) {
            const frac = count === 1 ? 0 : (idx / (count - 1)) * 2 - 1;
            const dt = frac * detuneMax;
            const panVal = frac * spread;
            const osc = ctx.createOscillator();
            osc.type = (idx === 0 && opts.subTriangle) ? "triangle" : waveType;
            osc.frequency.setValueAtTime(initFreq, startTime);
            osc.detune.setValueAtTime(dt, startTime);
            if (vibG) vibG.connect(osc.detune);
            const og = ctx.createGain();
            og.gain.value = (count > 2 && Math.abs(frac) < 0.05) ? perVoiceGain * 1.15 : perVoiceGain * 0.88;
            const p = ctx.createStereoPanner();
            p.pan.value = panVal;
            osc.connect(og); og.connect(p); p.connect(vf);
            osc.start(startTime);
            oscs.push({ node: osc, mult: 1.0 });
            cleanup.push(osc, og, p);
          }
          return {
            oscs,
            filters: [{ node: vf, baseCut, defaultStart: opts.cutoffStart ?? 7800, defaultEnd: opts.cutoffEnd ?? 3600, defaultDur: opts.filterDur ?? Math.max(0.14, dur), q: opts.q ?? 1.2 }],
            gain: g,
            vib,
            vibG,
            cleanup,
          };
        },
      });
      return;
    }

    const vf = ctx.createBiquadFilter();
    vf.type = "lowpass";
    vf.Q.value = opts.q ?? 1.2;
    applyTrackFilterEnv(vf, time, baseCut, vel, tr, opts.cutoffStart ?? 7800, opts.cutoffEnd ?? 3600, opts.filterDur ?? Math.max(0.14, dur));

    const g = ctx.createGain();
    const { stopAt } = applyTrackAmpEnv(g.gain, time, dur, pk, envDefaults, tr);
    vf.connect(g);
    g.connect(dest);

    const glide = resolveMonoGlide(strip, freq, time, tr, 0);
    let vib = null, vibG = null;
    if (opts.vibratoCents) {
      vib = ctx.createOscillator();
      vib.frequency.value = 5.2;
      vibG = ctx.createGain();
      vibG.gain.setValueAtTime(0.0, time);
      vibG.gain.linearRampToValueAtTime(opts.vibratoCents, time + Math.min(0.45, dur * 0.6));
      vib.connect(vibG);
      vib.start(time);
      vib.stop(stopAt);
    }

    const perVoiceGain = 1 / Math.sqrt(count);
    const cleanupNodes = [vf, g];
    if (vib) cleanupNodes.push(vib, vibG);

    for (let idx = 0; idx < count; idx++) {
      const frac = count === 1 ? 0 : (idx / (count - 1)) * 2 - 1; // -1 .. +1
      const dt = frac * detuneMax;
      const panVal = frac * spread;
      const osc = ctx.createOscillator();
      osc.type = (idx === 0 && opts.subTriangle) ? "triangle" : waveType;
      if (glide.shouldSlide) {
        osc.frequency.setValueAtTime(glide.fromFreq, time);
        osc.frequency.exponentialRampToValueAtTime(freq, time + glide.glideSec);
      } else {
        osc.frequency.setValueAtTime(freq, time);
      }
      osc.detune.setValueAtTime(dt, time);
      if (vibG) vibG.connect(osc.detune);

      const og = ctx.createGain();
      og.gain.value = (count > 2 && Math.abs(frac) < 0.05) ? perVoiceGain * 1.15 : perVoiceGain * 0.88;
      const p = ctx.createStereoPanner();
      p.pan.value = panVal;
      osc.connect(og);
      og.connect(p);
      p.connect(vf);
      cleanupNodes.push(osc, og, p);

      if (idx === 0) {
        activeVoices++;
        osc.onended = () => {
          activeVoices = Math.max(0, activeVoices - 1);
          for (const n of cleanupNodes) { try { n.disconnect(); } catch {} }
        };
      }
      osc.start(time);
      osc.stop(stopAt);
    }
  }

  function playSampleVoice(strip, instrumentId, midi, time, dur, vel, env = {}) {
    if (activeVoices >= MAX_VOICES) return false;
    const hit = pickSample(instrumentId, midi);
    if (!hit) return false;
    const tr = getStripTrack(strip);
    const freq = midiToFreq(midi);
    const peak = clamp(vel, 0.02, 0.92);
    const envDefaults = {
      attack: env.attack ?? 0.008,
      decay: env.decay ?? 0,
      sustain: env.sustain ?? 0.82,
      release: env.release ?? 0.42,
    };

    if (tr?.legato) {
      const prev = strip._monoSample;
      const sus = (typeof tr?.sustain === "number" && Number.isFinite(tr.sustain)) ? clamp(tr.sustain, 0.001, 1.0) : envDefaults.sustain;
      const rel = (typeof tr?.releaseMs === "number" && Number.isFinite(tr.releaseMs)) ? clamp(tr.releaseMs, 20, 4000) / 1000 : envDefaults.release;
      const susLevel = Math.max(0.0005, peak * sus);
      const glideMs = (typeof tr?.glideMs === "number" && tr.glideMs > 0) ? clamp(tr.glideMs, 0, 500) : 0;
      if (prev && prev.inst === instrumentId && time >= prev.lastStart - 0.0005 && time <= prev.releaseEnd + 0.005 && time + dur < prev.bufferEnd - 0.05) {
        const glideSec = Math.max(0.004, glideMs / 1000);
        const nextRate = clamp(prev.baseRate * (freq / prev.baseFreq), 0.125, 8);
        cancelParamAt(prev.src.playbackRate, time, prev.rate);
        prev.src.playbackRate.exponentialRampToValueAtTime(nextRate, time + glideSec);
        cancelParamAt(prev.gain.gain, time, Math.max(0.0005, prev.susLevel));
        const holdEnd = time + Math.max(0.02, dur);
        prev.gain.gain.linearRampToValueAtTime(susLevel, Math.min(holdEnd, time + 0.012));
        prev.gain.gain.setValueAtTime(susLevel, holdEnd);
        prev.gain.gain.exponentialRampToValueAtTime(0.0001, holdEnd + rel);
        prev.rate = nextRate;
        prev.lastStart = time;
        prev.holdEnd = holdEnd;
        prev.releaseEnd = holdEnd + rel;
        prev.susLevel = susLevel;
        strip._lastMonoFreq = freq;
        strip._lastMonoTime = time;
        return true;
      }
      disposeMonoSample(strip, time);
    }

    const src = ctx.createBufferSource();
    src.buffer = hit.buffer;
    const glide = resolveMonoGlide(strip, freq, time, tr, 0);
    if (glide.shouldSlide) {
      src.playbackRate.setValueAtTime(clamp(hit.rate * (glide.fromFreq / freq), 0.125, 8), time);
      src.playbackRate.exponentialRampToValueAtTime(clamp(hit.rate, 0.125, 8), time + glide.glideSec);
    } else {
      src.playbackRate.setValueAtTime(hit.rate, time);
    }

    const g = ctx.createGain();
    const { holdEnd, rel, stopAt } = applyTrackAmpEnv(g.gain, time, dur, peak, envDefaults, tr);

    const dest = strip.input || strip;
    const cleanupNodes = [src, g];
    let head = src;

    if (env.ampMode === "overdrive" || env.ampMode === "dist") {
      if (!guitarOdCurve) guitarOdCurve = makeSoftClipCurve(4.2, 2048);
      if (!guitarDistCurve) guitarDistCurve = makeSoftClipCurve(9.5, 2048);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = env.ampMode === "dist" ? 135 : 105;
      const pre = ctx.createGain();
      pre.gain.value = env.ampMode === "dist" ? 3.8 : 2.2;
      const shaper = ctx.createWaveShaper();
      shaper.curve = env.ampMode === "dist" ? guitarDistCurve : guitarOdCurve;
      shaper.oversample = "2x";
      const cab = ctx.createBiquadFilter();
      cab.type = "lowpass";
      cab.frequency.value = env.ampMode === "dist" ? 4100 : 4800;
      cab.Q.value = 1.15;
      const post = ctx.createGain();
      post.gain.value = env.ampMode === "dist" ? 0.48 : 0.62;
      head.connect(hp);
      hp.connect(pre);
      pre.connect(shaper);
      shaper.connect(cab);
      cab.connect(post);
      head = post;
      cleanupNodes.push(hp, pre, shaper, cab, post);
    } else if (env.toneLpHz) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = env.toneLpHz;
      lp.Q.value = 0.7;
      head.connect(lp);
      head = lp;
      cleanupNodes.push(lp);
    }

    // Per-voice filter envelope / velocity->cutoff when configured on the track!
    if (tr && (Math.abs(Number(tr.filterEnvAmt || 0)) > 10 || Number(tr.velToCutoff || 0) > 0.01)) {
      const vf = ctx.createBiquadFilter();
      vf.type = "lowpass";
      vf.Q.value = clamp(Number(tr.filterQ ?? 1.0), 0.5, 10);
      applyTrackFilterEnv(vf, time, clamp(tr.cutoffHz || 4200, 160, 14000), vel, tr);
      head.connect(vf);
      head = vf;
      cleanupNodes.push(vf);
    }

    head.connect(g);
    g.connect(dest);
    activeVoices++;
    src.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      if (strip._monoSample?.src === src) strip._monoSample = null;
      for (const n of cleanupNodes) { try { n.disconnect(); } catch {} }
    };
    src.start(time);
    if (tr?.legato) {
      const sus = (typeof tr?.sustain === "number" && Number.isFinite(tr.sustain)) ? clamp(tr.sustain, 0.001, 1.0) : envDefaults.sustain;
      const bufDur = (hit.buffer?.duration || 2.0) / Math.max(0.125, hit.rate);
      strip._monoSample = {
        inst: instrumentId,
        src,
        gain: g,
        baseRate: hit.rate,
        baseFreq: freq,
        rate: hit.rate,
        lastStart: time,
        holdEnd,
        releaseEnd: holdEnd + rel,
        susLevel: Math.max(0.0005, peak * sus),
        bufferEnd: time + bufDur,
      };
    } else {
      src.stop(stopAt);
    }
    return true;
  }

  // Lush, velvety 80s analog subtractive synth voice (warm lowpass envelope, zero harsh aliasing!)
  function playAnalogVoice(strip, midi, time, dur, vel, opts = {}) {
    if (activeVoices >= MAX_VOICES) return;
    const tr = getStripTrack(strip);
    const freq = midiToFreq(midi);
    const detuneList = opts.detune || [-6, 6];
    const oscType = opts.type || "sawtooth";
    const fStart = clamp(opts.cutoffStart ?? Math.min(2600, freq * 5), 180, 9000);
    const fEnd = clamp(opts.cutoffEnd ?? Math.min(1100, freq * 2.5), 140, fStart);
    const peak = clamp(vel / Math.sqrt(detuneList.length), 0.015, 0.45);
    const envDefaults = {
      attack: opts.attack ?? 0.016,
      decay: opts.decay ?? 0,
      sustain: opts.sustain ?? 0.82,
      release: opts.release ?? 0.28,
    };

    if (tr?.legato) {
      const sig = `analog:${oscType}:${detuneList.join(",")}:${opts.subTriangle ? 1 : 0}:${opts.subSine ? 1 : 0}:${opts.subOctave ? 1 : 0}`;
      triggerPersistentMonoVoice(strip, sig, freq, time, dur, vel, tr, {
        peak,
        envDefaults,
        buildGraph: (initFreq, startTime) => {
          const vf = ctx.createBiquadFilter();
          vf.type = "lowpass";
          vf.Q.value = opts.q ?? 0.9;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, startTime);
          vf.connect(g);
          g.connect(strip.input);
          const oscs = [];
          const cleanup = [vf, g];
          detuneList.forEach((dtCents, idx) => {
            const osc = ctx.createOscillator();
            osc.type = idx === 0 && opts.subTriangle ? "triangle" : (idx === 0 && opts.subSine ? "sine" : oscType);
            const mult = idx === 0 && opts.subOctave ? 0.5 : 1.0;
            osc.frequency.setValueAtTime(initFreq * mult, startTime);
            osc.detune.setValueAtTime(dtCents, startTime);
            osc.connect(vf);
            osc.start(startTime);
            oscs.push({ node: osc, mult });
            cleanup.push(osc);
          });
          return {
            oscs,
            filters: [{ node: vf, baseCut: fEnd, defaultStart: fStart, defaultEnd: fEnd, defaultDur: Math.max(0.06, dur * 0.85), q: opts.q ?? 0.9 }],
            gain: g,
            cleanup,
          };
        },
      });
      return;
    }

    const voiceFilter = ctx.createBiquadFilter();
    voiceFilter.type = "lowpass";
    applyTrackFilterEnv(voiceFilter, time, fEnd, vel, tr, fStart, fEnd, Math.max(0.06, dur * 0.85));
    voiceFilter.Q.value = opts.q ?? 0.9;

    const g = ctx.createGain();
    const { stopAt } = applyTrackAmpEnv(g.gain, time, dur, peak, envDefaults, tr);

    voiceFilter.connect(g);
    g.connect(strip.input);

    const glide = resolveMonoGlide(strip, freq, time, tr, 0);
    detuneList.forEach((dtCents, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 && opts.subTriangle ? "triangle" : (idx === 0 && opts.subSine ? "sine" : oscType);
      const mult = idx === 0 && opts.subOctave ? 0.5 : 1.0;
      if (glide.shouldSlide) {
        osc.frequency.setValueAtTime(glide.fromFreq * mult, time);
        osc.frequency.exponentialRampToValueAtTime(freq * mult, time + glide.glideSec);
      } else {
        osc.frequency.setValueAtTime(freq * mult, time);
      }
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
      osc.stop(stopAt);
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

    // 4. Analog Synth Bass — chewy 24 dB/oct dual-filter Moog/Prophet pluck with ADSR, Filter Env & Glide!
    if (inst === "synth_bass") {
      const tr = getStripTrack(strip);
      const pk = clamp(vel * (isPad ? 0.24 : isBass ? 0.54 : 0.44), 0.03, 0.60);
      if (tr?.legato) {
        triggerPersistentMonoVoice(strip, "synth_bass", freq, time, dur, vel, tr, {
          peak: pk,
          envDefaults: { attack: 0.005, sustain: 0.78, release: 0.06 },
          buildGraph: (initFreq, startTime) => {
            const f1 = ctx.createBiquadFilter(); f1.type = "lowpass"; f1.Q.value = 1.6;
            const f2 = ctx.createBiquadFilter(); f2.type = "lowpass"; f2.Q.value = 2.1;
            const bg = ctx.createGain(); bg.gain.setValueAtTime(0.0001, startTime);
            f1.connect(f2); f2.connect(bg); bg.connect(strip.input);
            const o1 = ctx.createOscillator(); o1.type = "sawtooth"; o1.detune.setValueAtTime(-5, startTime);
            const o2 = ctx.createOscillator(); o2.type = "sawtooth"; o2.detune.setValueAtTime(5, startTime);
            const o3 = ctx.createOscillator(); o3.type = "sine";
            [o1, o2, o3].forEach((o) => { o.frequency.setValueAtTime(initFreq, startTime); o.connect(f1); o.start(startTime); });
            return {
              oscs: [{ node: o1, mult: 1 }, { node: o2, mult: 1 }, { node: o3, mult: 1 }],
              filters: [
                { node: f1, baseCut: isBass ? 240 : 380, defaultStart: isBass ? 980 * vel + 220 : 1650 * vel + 320, defaultEnd: isBass ? 210 : 340, defaultDur: 0.095, q: 1.6 },
                { node: f2, baseCut: isBass ? 280 : 420, defaultStart: isBass ? 1100 * vel + 260 : 1850 * vel + 360, defaultEnd: isBass ? 250 : 380, defaultDur: 0.11, q: 2.1 },
              ],
              gain: bg,
              cleanup: [f1, f2, bg, o1, o2, o3],
            };
          },
        });
        return;
      }
      const glide = resolveMonoGlide(strip, freq, time, tr, 0);
      const f1 = ctx.createBiquadFilter();
      f1.type = "lowpass";
      f1.Q.value = 1.6;
      applyTrackFilterEnv(f1, time, isBass ? 240 : 380, vel, tr, isBass ? 980 * vel + 220 : 1650 * vel + 320, isBass ? 210 : 340, 0.095);
      const f2 = ctx.createBiquadFilter();
      f2.type = "lowpass";
      f2.Q.value = 2.1;
      applyTrackFilterEnv(f2, time, isBass ? 280 : 420, vel, tr, isBass ? 1100 * vel + 260 : 1850 * vel + 360, isBass ? 250 : 380, 0.11);

      const bg = ctx.createGain();
      const { stopAt } = applyTrackAmpEnv(bg.gain, time, dur * 0.85, pk, { attack: 0.005, sustain: 0.78, release: 0.06 }, tr);

      f1.connect(f2);
      f2.connect(bg);
      bg.connect(strip.input);

      const oscSaw1 = ctx.createOscillator();
      const oscSaw2 = ctx.createOscillator();
      const oscSub = ctx.createOscillator();
      oscSaw1.type = "sawtooth"; oscSaw1.detune.setValueAtTime(-5, time);
      oscSaw2.type = "sawtooth"; oscSaw2.detune.setValueAtTime(5, time);
      oscSub.type = "sine";
      [oscSaw1, oscSaw2, oscSub].forEach((o) => {
        if (glide.shouldSlide) {
          o.frequency.setValueAtTime(glide.fromFreq, time);
          o.frequency.exponentialRampToValueAtTime(freq, time + glide.glideSec);
        } else {
          o.frequency.setValueAtTime(freq, time);
        }
        o.connect(f1);
        o.start(time);
        o.stop(stopAt);
      });
      return;
    }

    // 5. Real Unison Sawtooth Lead (N detuned stereo-spread saw oscillators + vibrato + ADSR + filter env + glide!)
    if (inst === "lead_saw") {
      playUnisonSynthVoice(strip, "sawtooth", midi, time, dur, vel, {
        defaultUnison: 3,
        defaultDetune: 14,
        defaultSpread: 0.45,
        attack: isPad ? 0.14 : 0.025,
        sustain: 0.85,
        release: 0.42,
        cutoffStart: isPad ? 2200 : 3200,
        cutoffEnd: 1350,
        baseCutoff: 2400,
        q: 1.15,
        gainMult: isPad ? 0.20 : 0.36,
        vibratoCents: 6.5,
      });
      return;
    }

    // 5b. Real Unison Square Lead (N detuned stereo-spread square oscillators + ADSR + filter env + glide!)
    if (inst === "lead_square") {
      playUnisonSynthVoice(strip, "square", midi, time, dur, vel, {
        defaultUnison: 3,
        defaultDetune: 12,
        defaultSpread: 0.42,
        attack: isPad ? 0.12 : 0.015,
        sustain: 0.82,
        release: 0.36,
        cutoffStart: isPad ? 2000 : 3400,
        cutoffEnd: 1250,
        baseCutoff: 2200,
        q: 1.25,
        gainMult: isPad ? 0.18 : 0.32,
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

    // 7b. CLUB & RAVE SYNTHESIS ENGINES (Configurable Unison Supersaw, Trance Pluck, Acid TB-303, Jungle Reese, 808 Sub Glide!)
    if (inst === "supersaw") {
      playUnisonSynthVoice(strip, "sawtooth", midi, time, dur, vel, {
        defaultUnison: 7,
        defaultDetune: 44,
        defaultSpread: 0.78,
        attack: isPad ? 0.032 : 0.008,
        sustain: 0.88,
        release: isPad ? 0.65 : 0.32,
        cutoffStart: isPad ? 6800 : 9600,
        cutoffEnd: isPad ? 3200 : 5400,
        baseCutoff: isPad ? 4200 : 6200,
        q: 1.1,
        gainMult: isPad ? 0.19 : 0.30,
      });
      return;
    }

    if (inst === "trance_pluck") {
      playUnisonSynthVoice(strip, "sawtooth", midi, time, Math.min(Math.max(0.14, dur), 0.48), vel, {
        defaultUnison: 5,
        defaultDetune: 22,
        defaultSpread: 0.55,
        attack: 0.002,
        decay: 0.16,
        sustain: 0.22,
        release: 0.22,
        cutoffStart: clamp(7800 * vel + 1800, 1800, 13000),
        cutoffEnd: clamp(freq * 1.4, 260, 1100),
        baseCutoff: 1100,
        filterDur: 0.115,
        q: 2.6,
        gainMult: isPad ? 0.24 : 0.38,
      });
      return;
    }

    if (inst === "acid_303") {
      // Authentic Roland TB-303 Acid Squelch: dual resonant 18/24dB filter sweep + configurable glide + ADSR + acid saturation!
      const tr = getStripTrack(strip);
      const dest = strip.input || strip;
      const accent = vel > 0.76 ? 1.35 : 0.92;
      const pk = clamp(vel * (isBass ? 0.50 : 0.42), 0.04, 0.56);
      if (tr?.legato) {
        triggerPersistentMonoVoice(strip, "acid_303", freq, time, Math.max(0.05, dur), vel, tr, {
          peak: pk,
          builtInGlideMs: 65,
          envDefaults: { attack: 0.003, sustain: 0.72, release: 0.075 },
          buildGraph: (initFreq, startTime) => {
            const f1 = ctx.createBiquadFilter(); f1.type = "lowpass"; f1.Q.value = vel > 0.76 ? 11.5 : 8.0;
            const f2 = ctx.createBiquadFilter(); f2.type = "lowpass"; f2.Q.value = 3.2;
            const shp = ctx.createWaveShaper(); shp.curve = getAmpCurves().crunch;
            const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, startTime);
            const osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.frequency.setValueAtTime(initFreq, startTime);
            osc.connect(f1); f1.connect(f2); f2.connect(shp); shp.connect(g); g.connect(dest);
            osc.start(startTime);
            return {
              oscs: [{ node: osc, mult: 1 }],
              filters: [
                { node: f1, baseCut: clamp(230 + freq * 0.85, 160, 680), defaultStart: clamp(3200 * accent + freq * 2.2, 600, 9200), defaultEnd: clamp(230 + freq * 0.85, 160, 680), defaultDur: vel > 0.76 ? 0.14 : 0.10, q: vel > 0.76 ? 11.5 : 8.0 },
                { node: f2, baseCut: 340, defaultStart: clamp(4200 * accent, 900, 11000), defaultEnd: 340, defaultDur: 0.15, q: 3.2 },
              ],
              gain: g,
              cleanup: [osc, f1, f2, shp, g],
            };
          },
        });
        return;
      }
      const glide = resolveMonoGlide(strip, freq, time, tr, 65);
      const f1 = ctx.createBiquadFilter();
      f1.type = "lowpass";
      f1.Q.value = vel > 0.76 ? 11.5 : 8.0;
      applyTrackFilterEnv(f1, time, clamp(230 + freq * 0.85, 160, 680), vel, tr, clamp(3200 * accent + freq * 2.2, 600, 9200), clamp(230 + freq * 0.85, 160, 680), vel > 0.76 ? 0.14 : 0.10);

      const f2 = ctx.createBiquadFilter();
      f2.type = "lowpass";
      f2.Q.value = 3.2;
      applyTrackFilterEnv(f2, time, 340, vel, tr, clamp(4200 * accent, 900, 11000), 340, 0.15);

      const shp = ctx.createWaveShaper();
      shp.curve = getAmpCurves().crunch;
      const g = ctx.createGain();
      const { stopAt } = applyTrackAmpEnv(g.gain, time, Math.max(0.05, dur * 0.85), pk, { attack: 0.003, sustain: 0.72, release: 0.075 }, tr);

      const osc = ctx.createOscillator();
      osc.type = vel > 0.86 ? "square" : "sawtooth";
      if (glide.shouldSlide) {
        osc.frequency.setValueAtTime(glide.fromFreq, time);
        osc.frequency.exponentialRampToValueAtTime(freq, time + glide.glideSec);
      } else {
        osc.frequency.setValueAtTime(freq, time);
      }
      osc.connect(f1); f1.connect(f2); f2.connect(shp); shp.connect(g); g.connect(dest);
      activeVoices++;
      osc.onended = () => {
        activeVoices = Math.max(0, activeVoices - 1);
        try { f1.disconnect(); f2.disconnect(); shp.disconnect(); g.disconnect(); } catch {}
      };
      osc.start(time);
      osc.stop(stopAt);
      return;
    }

    if (inst === "reese_bass") {
      // Classic UK Jungle / Drum & Bass Reese Bass: heavy phasing detuned saws + deep sub-sine + configurable glide & ADSR!
      const tr = getStripTrack(strip);
      const dest = strip.input || strip;
      const pk = clamp(vel * (isBass ? 0.56 : 0.44), 0.04, 0.62);
      if (tr?.legato) {
        triggerPersistentMonoVoice(strip, "reese_bass", freq, time, Math.max(0.08, dur), vel, tr, {
          peak: pk,
          builtInGlideMs: 85,
          envDefaults: { attack: 0.014, sustain: 0.88, release: 0.16 },
          buildGraph: (initFreq, startTime) => {
            const vf = ctx.createBiquadFilter(); vf.type = "lowpass"; vf.Q.value = 2.6;
            const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, startTime);
            vf.connect(g); g.connect(dest);
            const specs = [
              { type: "sawtooth", dt: -28, gain: 0.34, mult: 1.0 },
              { type: "sawtooth", dt:  28, gain: 0.34, mult: 1.0 },
              { type: "sine",     dt:   0, gain: 0.52, mult: 0.5 },
            ];
            const oscs = [];
            const cleanup = [vf, g];
            for (const sp of specs) {
              const osc = ctx.createOscillator();
              osc.type = sp.type;
              osc.frequency.setValueAtTime(initFreq * sp.mult, startTime);
              osc.detune.setValueAtTime(sp.dt, startTime);
              const og = ctx.createGain(); og.gain.value = sp.gain;
              osc.connect(og);
              if (sp.type === "sine") og.connect(g);
              else og.connect(vf);
              osc.start(startTime);
              oscs.push({ node: osc, mult: sp.mult });
              cleanup.push(osc, og);
            }
            return {
              oscs,
              filters: [{ node: vf, baseCut: 620, defaultStart: clamp(1650 * vel + 480, 420, 3200), defaultEnd: 620, defaultDur: Math.max(0.18, dur * 0.85), q: 2.6 }],
              gain: g,
              cleanup,
            };
          },
        });
        return;
      }
      const glide = resolveMonoGlide(strip, freq, time, tr, 85);

      const vf = ctx.createBiquadFilter();
      vf.type = "lowpass";
      vf.Q.value = 2.6;
      applyTrackFilterEnv(vf, time, 620, vel, tr, clamp(1650 * vel + 480, 420, 3200), 620, Math.max(0.18, dur * 0.85));

      const g = ctx.createGain();
      const { stopAt } = applyTrackAmpEnv(g.gain, time, Math.max(0.08, dur * 0.94), pk, { attack: 0.014, sustain: 0.88, release: 0.16 }, tr);
      vf.connect(g); g.connect(dest);

      const specs = [
        { type: "sawtooth", dt: -28, gain: 0.34, mult: 1.0 },
        { type: "sawtooth", dt:  28, gain: 0.34, mult: 1.0 },
        { type: "sine",     dt:   0, gain: 0.52, mult: 0.5 },
      ];
      specs.forEach((sp, idx) => {
        const osc = ctx.createOscillator();
        osc.type = sp.type;
        if (glide.shouldSlide) {
          osc.frequency.setValueAtTime(glide.fromFreq * sp.mult, time);
          osc.frequency.exponentialRampToValueAtTime(freq * sp.mult, time + glide.glideSec);
        } else {
          osc.frequency.setValueAtTime(freq * sp.mult, time);
        }
        osc.detune.setValueAtTime(sp.dt, time);
        const og = ctx.createGain();
        og.gain.value = sp.gain;
        osc.connect(og);
        if (sp.type === "sine") og.connect(g);
        else og.connect(vf);
        if (idx === 0) {
          activeVoices++;
          osc.onended = () => {
            activeVoices = Math.max(0, activeVoices - 1);
            try { vf.disconnect(); g.disconnect(); } catch {}
          };
        }
        osc.start(time);
        osc.stop(stopAt);
      });
      return;
    }

    if (inst === "sub_808") {
      // Deep 808 Sub Glide Bass: punchy pitch-drop attack + pure warm saturated sub + configurable glide & ADSR!
      const tr = getStripTrack(strip);
      const dest = strip.input || strip;
      const pk = clamp(vel * 0.72, 0.05, 0.78);
      if (tr?.legato) {
        triggerPersistentMonoVoice(strip, "sub_808", freq, time, Math.max(0.10, dur), vel, tr, {
          peak: pk,
          builtInGlideMs: 75,
          pitchDropMult: 1.9,
          pitchDropSec: 0.026,
          envDefaults: { attack: 0.004, sustain: 0.85, release: 0.22 },
          buildGraph: (initFreq, startTime) => {
            const osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.setValueAtTime(initFreq, startTime);
            const shp = ctx.createWaveShaper(); shp.curve = getAmpCurves().crunch;
            const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 380;
            const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, startTime);
            osc.connect(shp); shp.connect(lp); lp.connect(g); g.connect(dest);
            osc.start(startTime);
            return { oscs: [{ node: osc, mult: 1 }], filters: [], gain: g, cleanup: [osc, shp, lp, g] };
          },
        });
        return;
      }
      const glide = resolveMonoGlide(strip, freq, time, tr, 75);

      const osc = ctx.createOscillator();
      osc.type = "sine";
      if (glide.shouldSlide) {
        osc.frequency.setValueAtTime(glide.fromFreq, time);
        osc.frequency.exponentialRampToValueAtTime(freq, time + glide.glideSec);
      } else {
        osc.frequency.setValueAtTime(freq * 1.9, time);
        osc.frequency.exponentialRampToValueAtTime(freq, time + 0.026);
      }
      const shp = ctx.createWaveShaper();
      shp.curve = getAmpCurves().crunch;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = 380;
      const g = ctx.createGain();
      const { stopAt } = applyTrackAmpEnv(g.gain, time, Math.max(0.10, dur * 0.94), pk, { attack: 0.004, sustain: 0.85, release: 0.22 }, tr);

      osc.connect(shp); shp.connect(lp); lp.connect(g); g.connect(dest);
      activeVoices++;
      osc.onended = () => {
        activeVoices = Math.max(0, activeVoices - 1);
        try { shp.disconnect(); lp.disconnect(); g.disconnect(); } catch {}
      };
      osc.start(time);
      osc.stop(stopAt);
      return;
    }

    if (inst === "fx_noise") {
      // Dedicated Noise & FX Track playable as notes:
      // MIDI < 48 (C2..B2): Sub Drop | 48..59 (C3..B3): Downlifter | 60..71 (C4..B4): Riser | >= 72 (C5+): Noise Impact!
      const dest = strip.input || strip;
      const fxDur = Math.max(0.18, dur);
      if (midi < 48) {
        // Sub Drop boom
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(clamp(freq * 1.4, 75, 180), time);
        osc.frequency.exponentialRampToValueAtTime(28, time + fxDur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(clamp(vel * 0.78, 0.08, 0.85), time + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, time + fxDur + 0.15);
        osc.connect(g); g.connect(dest);
        osc.start(time); osc.stop(time + fxDur + 0.18);
      } else if (midi < 60) {
        // White Noise Downlifter / Sweep Down
        const noise = ctx.createBufferSource();
        noise.buffer = noiseBuf; noise.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass"; bp.Q.value = 1.6;
        bp.frequency.setValueAtTime(8800, time);
        bp.frequency.exponentialRampToValueAtTime(220, time + fxDur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(clamp(vel * 0.56, 0.05, 0.65), time + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, time + fxDur + 0.12);
        noise.connect(bp); bp.connect(g); g.connect(dest);
        noise.start(time); noise.stop(time + fxDur + 0.15);
      } else if (midi < 72) {
        // White Noise Riser / Sweep Up
        const noise = ctx.createBufferSource();
        noise.buffer = noiseBuf; noise.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass"; bp.Q.value = 2.2;
        bp.frequency.setValueAtTime(220, time);
        bp.frequency.exponentialRampToValueAtTime(11000, time + fxDur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.exponentialRampToValueAtTime(clamp(vel * 0.60, 0.06, 0.70), time + fxDur * 0.94);
        g.gain.exponentialRampToValueAtTime(0.0001, time + fxDur + 0.08);
        noise.connect(bp); bp.connect(g); g.connect(dest);
        noise.start(time); noise.stop(time + fxDur + 0.10);
      } else {
        // Noise Impact / Burst Hit
        const noise = ctx.createBufferSource();
        noise.buffer = noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass"; hp.frequency.value = 1400;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(clamp(vel * 0.64, 0.08, 0.72), time + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, time + Math.min(1.6, fxDur + 0.35));
        noise.connect(hp); hp.connect(g); g.connect(dest);
        noise.start(time); noise.stop(time + Math.min(1.65, fxDur + 0.40));
      }
      return;
    }

    // 8. Real Studio & MIT Sampled Instruments — crisp natural transients + guitar amp/tone DSP!
    const sampleId = STUDIO_SAMPLE_ALIAS[inst] || inst;
    ensureInstrumentLoaded(inst);
    const meta = INST_BY_ID.get(inst);
    const cat = meta?.cat || "keys";
    const envByCat = {
      keys:   { atk: 0.001, rel: isPad ? 0.90 : 0.58, sus: 0.82, gain: isPad ? 0.44 : 0.82 },
      pluck:  { atk: 0.001, rel: 0.92,                sus: 0.80, gain: isPad ? 0.46 : 0.86 },
      guitar: { atk: 0.001, rel: isPad ? 1.05 : 0.82, sus: 0.84, gain: isPad ? 0.48 : 0.86 },
      bass:   { atk: 0.002, rel: 0.34,                sus: 0.86, gain: isBass ? 0.86 : 0.76 },
      organ:  { atk: 0.008, rel: 0.32,                sus: 0.92, gain: isPad ? 0.38 : 0.74 },
      lead:   { atk: 0.010, rel: 0.38,                sus: 0.86, gain: isPad ? 0.34 : 0.74 },
      brass:  { atk: 0.014, rel: 0.38,                sus: 0.88, gain: isPad ? 0.38 : 0.80 },
      orch:   { atk: 0.024, rel: 0.52,                sus: 0.88, gain: isPad ? 0.40 : 0.80 },
      pad:    { atk: isPad ? 0.30 : 0.08, rel: isPad ? 0.88 : 0.55, sus: 0.86, gain: isPad ? 0.38 : 0.72 },
    };
    const e = envByCat[cat] || envByCat.keys;
    const extraEnv = {};
    // When playing on a real track strip, guitar_dist & guitar_overdrive use the summed polyphonic track amp + 4x12 cab!
    // When auditioning directly to masterIn (Sound Browser preview), engage per-voice ampMode so the preview roars too!
    const isDirectPreview = !strip?.fader;
    if (isDirectPreview && inst === "guitar_overdrive") extraEnv.ampMode = "overdrive";
    else if (isDirectPreview && inst === "guitar_dist") extraEnv.ampMode = "dist";
    else if (inst === "guitar_jazz") extraEnv.toneLpHz = 3100;
    else if (inst === "tenor_sax") extraEnv.toneLpHz = 3800;
    else if (inst === "acoustic_bass") { extraEnv.toneLpHz = 2400; extraEnv.release = 0.42; }

    const ok = playSampleVoice(strip, sampleId, midi, time, dur, clamp(vel * e.gain, 0.04, 0.92), {
      attack: e.atk,
      release: extraEnv.release ?? e.rel,
      sustain: e.sus,
      ...extraEnv,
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
    const tr = getStripTrack(strip);
    const freq = midiToFreq(midi);
    const peak = clamp(vel * 0.24, 0.015, 0.30);
    if (tr?.legato) {
      triggerPersistentMonoVoice(strip, `chip:${wave}`, freq, time, dur, vel, tr, {
        peak,
        envDefaults: { attack: 0.004, sustain: 0.72, release: 0.03 },
        buildGraph: (initFreq, startTime) => {
          const osc = ctx.createOscillator(); osc.type = wave; osc.frequency.setValueAtTime(initFreq, startTime);
          const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, startTime);
          osc.connect(g); g.connect(strip.input);
          osc.start(startTime);
          return { oscs: [{ node: osc, mult: 1 }], filters: [], gain: g, cleanup: [osc, g] };
        },
      });
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = wave;
    const glide = resolveMonoGlide(strip, freq, time, tr, 0);
    if (glide.shouldSlide) {
      osc.frequency.setValueAtTime(glide.fromFreq, time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + glide.glideSec);
    } else {
      osc.frequency.setValueAtTime(freq, time);
    }

    const g = ctx.createGain();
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

  function playDrumSample(slot, time, gainVal = 0.7, rate = 1.0, feedGate = 0, rowName = null) {
    const kit = activeDrumKit();
    if (ANALOG_DRUM_KITS.has(kit)) return false;
    const buf = drumBuffers.get(`${kit}:${slot}`) || drumBuffers.get(`linndrum:${slot}`) || drumBuffers.get(slot);
    if (!buf || !strips.drums) return false;
    const row = rowName || (slot.startsWith("hat") ? "hat" : slot.startsWith("tom") ? "tom" : slot);
    const rCfg = getDrumRowCfg(row);
    const tuneMult = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const decayMult = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    const dest = getDrumRowDest(row);
    if (!dest) return false;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(clamp(rate * tuneMult, 0.25, 4.0), time);
    const g = ctx.createGain();
    const peak = clamp(gainVal, 0.01, 1.15);
    g.gain.setValueAtTime(peak, time);
    if (decayMult < 0.98) {
      const cutDur = Math.max(0.035, Math.min(buf.duration / (rate * tuneMult), 0.65) * decayMult);
      g.gain.setValueAtTime(peak, time + cutDur * 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, time + cutDur);
      src.stop(time + cutDur + 0.02);
    }
    src.connect(g);
    g.connect(dest);
    feedDrumGate(g, feedGate);
    src.start(time);
    return true;
  }

  function triggerKick(time, vel = 0.92, bpmOverride = null) {
    const dest = getDrumRowDest("kick");
    if (!dest) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    const activeBpm = clamp(bpmOverride || getBpmAt(displayStep128 / getStepsPerBar()), 65, 200);
    const activeBeatSec = 60 / activeBpm;
    const rCfg = getDrumRowCfg("kick");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);

    if (isDrumRowAudible("kick")) {
      if (!isRetro && kit === "tr808") {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(165 * tm, time);
        osc.frequency.exponentialRampToValueAtTime(48 * tm, time + 0.065);
        osc.frequency.exponentialRampToValueAtTime(38 * tm, time + 0.42 * dm);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vel * 0.92, time + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, time + 0.52 * dm);
        osc.connect(g); g.connect(dest);
        osc.start(time); osc.stop(time + 0.55 * dm);
      } else if (!isRetro && (kit === "tr909" || kit === "techno_rumble")) {
        const isRumble = kit === "techno_rumble";
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime((isRumble ? 280 : 240) * tm, time);
        osc.frequency.exponentialRampToValueAtTime((isRumble ? 46 : 52) * tm, time + 0.052);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vel * (isRumble ? 0.96 : 0.92), time + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, time + (isRumble ? 0.30 : 0.28) * dm);
        osc.connect(g); g.connect(dest);
        osc.start(time); osc.stop(time + 0.32 * dm);

        const click = ctx.createBufferSource();
        click.buffer = noiseBuf;
        const cf = ctx.createBiquadFilter();
        cf.type = "bandpass"; cf.frequency.value = (isRumble ? 3800 : 3200) * tm; cf.Q.value = 1.2;
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(vel * (isRumble ? 0.56 : 0.45), time);
        cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.014);
        click.connect(cf); cf.connect(cg); cg.connect(dest);
        click.start(time); click.stop(time + 0.020);

        if (isRumble) {
          const rNoise = ctx.createBufferSource();
          rNoise.buffer = noiseBuf;
          const rLp = ctx.createBiquadFilter();
          rLp.type = "lowpass"; rLp.frequency.value = 128 * tm; rLp.Q.value = 2.4;
          const rShp = ctx.createWaveShaper();
          rShp.curve = getAmpCurves().crunch;
          const rg = ctx.createGain();
          const beatSec = activeBeatSec;
          rg.gain.setValueAtTime(0.0001, time + 0.045);
          rg.gain.linearRampToValueAtTime(vel * 0.62, time + Math.min(0.18, beatSec * 0.42));
          rg.gain.exponentialRampToValueAtTime(0.0001, time + Math.min(0.46, beatSec * 0.96) * dm);
          rNoise.connect(rLp); rLp.connect(rShp); rShp.connect(rg); rg.connect(dest);
          rNoise.start(time + 0.04); rNoise.stop(time + Math.min(0.50, beatSec) * dm + 0.05);
        }
      } else if (!isRetro && kit === "jungle_break") {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(215 * tm, time);
        osc.frequency.exponentialRampToValueAtTime(64 * tm, time + 0.042);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vel * 0.88, time + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, time + 0.145 * dm);
        osc.connect(g); g.connect(dest);
        osc.start(time); osc.stop(time + 0.16 * dm);

        const snap = ctx.createBufferSource();
        snap.buffer = noiseBuf;
        const sf = ctx.createBiquadFilter();
        sf.type = "bandpass"; sf.frequency.value = 1900 * tm; sf.Q.value = 1.0;
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(vel * 0.36, time);
        sg.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
        snap.connect(sf); sf.connect(sg); sg.connect(dest);
        snap.start(time); snap.stop(time + 0.025);
      } else if (!isRetro && playDrumSample("kick", time, vel * 0.88, kit === "linndrum" ? 0.94 : 1.0, 0, "kick")) {
        if (kit === "linndrum" || kit === "tr505") {
          const sub = ctx.createOscillator();
          sub.type = "sine";
          sub.frequency.setValueAtTime(98 * tm, time);
          sub.frequency.exponentialRampToValueAtTime(45 * tm, time + 0.11);
          const sg = ctx.createGain();
          sg.gain.setValueAtTime(0.0001, time);
          sg.gain.linearRampToValueAtTime(vel * 0.38, time + 0.005);
          sg.gain.exponentialRampToValueAtTime(0.0001, time + 0.24 * dm);
          sub.connect(sg); sg.connect(dest);
          sub.start(time); sub.stop(time + 0.27 * dm);
        }
      } else {
        const osc = ctx.createOscillator();
        osc.type = isRetro ? "triangle" : "sine";
        osc.frequency.setValueAtTime((isRetro ? 150 : 118) * tm, time);
        osc.frequency.exponentialRampToValueAtTime(44 * tm, time + (isRetro ? 0.08 : 0.12));
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.48 : 0.80), time + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, time + (isRetro ? 0.14 : 0.29) * dm);
        osc.connect(g); g.connect(dest);
        osc.start(time); osc.stop(time + 0.30 * dm + 0.02);
      }
    }

    // Sidechain trigger stays on kick even if kick row is soloed/muted for ghost sidechain pumping!
    triggerSidechainFrom("kick", time, activeBpm);
  }

  function triggerSidechainFrom(sourceId, time, activeBpm = null) {
    if (mode === "retro" || !ctx) return;
    const globalSc = clamp(state.fx.sidechainAmount ?? 1.0, 0, 1);
    if (globalSc <= 0.02) return;
    const bpmNow = clamp(activeBpm || getBpmAt(displayStep128 / getStepsPerBar()), 65, 200);
    const beatSec = 60 / bpmNow;
    const scHold = clamp(beatSec * 0.09, 0.025, 0.085);
    const scTau = clamp(beatSec * 0.115, 0.032, 0.11);
    for (const [id, st] of Object.entries(strips)) {
      if (!st?.sidechain || id === sourceId) continue;
      if (id === "drums" && (sourceId === "kick" || sourceId === "snare")) continue;
      const tr = state.tracks[id];
      if (!tr) continue;
      const src = tr.sidechainSource || "kick";
      const matches = src === sourceId || (src === "drums" && (sourceId === "kick" || sourceId === "snare"));
      if (!matches) continue;
      const depth = clamp((tr.sidechain ?? 0) * globalSc, 0, 0.92);
      if (depth <= 0.02) continue;
      const sc = st.sidechain.gain;
      sc.setTargetAtTime(1.0 - depth, time, 0.008);
      sc.setTargetAtTime(1.0, time + scHold, scTau);
    }
    if (sourceId === "kick") {
      for (const row of DRUM_ROW_KEYS) {
        if (row === "kick") continue;
        const ds = drumStrips[row];
        const rc = getDrumRowCfg(row);
        if (!ds?.sidechain) continue;
        const depth = clamp((rc.sidechain ?? 0) * globalSc, 0, 0.92);
        if (depth <= 0.02) continue;
        ds.sidechain.gain.setTargetAtTime(1.0 - depth, time, 0.008);
        ds.sidechain.gain.setTargetAtTime(1.0, time + scHold, scTau);
      }
    }
  }

  function triggerClap(time, vel = 0.78) {
    const dest = getDrumRowDest("clap");
    if (!dest || !isDrumRowAudible("clap")) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    const rCfg = getDrumRowCfg("clap");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    if (!isRetro && !ANALOG_DRUM_KITS.has(kit) && playDrumSample("clap", time, vel * 0.74, 1.0, 0.72, "clap")) {
      return;
    }
    [0, 0.011, 0.022].forEach((off, idx) => {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = (isRetro ? 1600 : 1250) * tm;
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      const tail = (idx === 2 ? 0.16 : 0.025) * dm;
      g.gain.setValueAtTime(0.0001, time + off);
      g.gain.linearRampToValueAtTime(vel * (idx === 2 ? 0.56 : 0.42), time + off + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, time + off + tail);
      noise.connect(bp); bp.connect(g); g.connect(dest);
      if (idx === 2 && !isRetro) feedDrumGate(g, 0.65);
      noise.start(time + off);
      noise.stop(time + off + tail + 0.02);
    });
  }

  function triggerCrash(time, vel = 0.65) {
    const dest = getDrumRowDest("crash");
    if (!dest || !isDrumRowAudible("crash")) return;
    const isRetro = mode === "retro";
    const rCfg = getDrumRowCfg("crash");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = (isRetro ? 3600 : 4200) * tm;
    const peakF = ctx.createBiquadFilter();
    peakF.type = "peaking";
    peakF.frequency.value = clamp(7800 * tm, 1800, 15000);
    peakF.Q.value = 1.6;
    peakF.gain.value = 4.5;
    const g = ctx.createGain();
    const dur = (isRetro ? 0.65 : 1.45) * dm;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.24 : 0.36), time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    noise.connect(hp); hp.connect(peakF); peakF.connect(g); g.connect(dest);
    if (!isRetro) {
      const rs = ctx.createGain();
      rs.gain.value = 0.45;
      g.connect(rs);
      rs.connect(reverbBus);
    }
    noise.start(time);
    noise.stop(time + dur + 0.04);
  }

  function triggerRide(time, vel = 0.55) {
    const dest = getDrumRowDest("ride");
    if (!dest || !isDrumRowAudible("ride")) return;
    const rCfg = getDrumRowCfg("ride");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    const dur = 0.68 * dm;
    // Metallic 909/acoustic ride bell + shimmer!
    const bellFreqs = [3420, 4870, 6230, 8190];
    const sum = ctx.createGain();
    sum.gain.setValueAtTime(0.0001, time);
    sum.gain.linearRampToValueAtTime(vel * 0.28, time + 0.002);
    sum.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass"; hp.frequency.value = 3200;
    sum.connect(hp); hp.connect(dest);
    for (const bf of bellFreqs) {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.setValueAtTime(clamp(bf * tm, 900, 15500), time);
      const og = ctx.createGain(); og.gain.value = 0.22;
      o.connect(og); og.connect(sum);
      o.start(time); o.stop(time + dur + 0.03);
    }
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = clamp(7600 * tm, 2000, 14000); bp.Q.value = 1.4;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, time);
    ng.gain.linearRampToValueAtTime(vel * 0.24, time + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.85);
    n.connect(bp); bp.connect(ng); ng.connect(dest);
    n.start(time); n.stop(time + dur + 0.03);
  }

  function triggerShaker(time, vel = 0.48) {
    const dest = getDrumRowDest("shaker");
    if (!dest || !isDrumRowAudible("shaker")) return;
    const rCfg = getDrumRowCfg("shaker");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    const dur = 0.068 * dm;
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = clamp(4800 * tm, 1800, 12000);
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = clamp(8400 * tm, 2600, 14500); bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * 0.36, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(dest);
    n.start(time); n.stop(time + dur + 0.02);
  }

  function triggerMetronomeClick(time, accent = false) {
    if (!ctx || !masterGain) return;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(accent ? 1560 : 1040, time);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(accent ? 0.24 : 0.14, time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.032);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(time);
    osc.stop(time + 0.04);
  }

  // --- Studio Transitions Engine (riser, impact, downlifter, snare_roll, reverse_crash, tape_stop) ---
  function triggerTransitionFx(tr, time, barDur, stepDur, startStepGlobal = 0) {
    if (!ctx || !masterIn) return;
    const intensity = clamp(tr.intensity ?? 0.78, 0.2, 1.0);
    const durBars = clamp(tr.durationBars ?? (tr.type === "riser" ? 2 : 1), 0.5, 4);
    const durSec = computeStepsSeconds(startStepGlobal, Math.round(durBars * 16)) || (durBars * barDur);
    const oneBarSec = computeStepsSeconds(startStepGlobal, 16) || barDur;

    if (tr.type === "riser") {
      // Classic 80s sweeping white-noise bandpass riser + harmonic tension swell!
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 2.4;
      bp.frequency.setValueAtTime(240, time);
      bp.frequency.exponentialRampToValueAtTime(5800, time + durSec);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(intensity * 0.34, time + durSec * 0.96);
      g.gain.linearRampToValueAtTime(0.0001, time + durSec + 0.03);
      noise.connect(bp); bp.connect(g); g.connect(masterIn);
      if (reverbBus) { const rs = ctx.createGain(); rs.gain.value = 0.45; g.connect(rs); rs.connect(reverbBus); }
      noise.start(time);
      noise.stop(time + durSec + 0.05);
    } else if (tr.type === "downlifter") {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 1.8;
      bp.frequency.setValueAtTime(5200, time);
      bp.frequency.exponentialRampToValueAtTime(220, time + durSec);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(intensity * 0.32, time + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, time + durSec);
      noise.connect(bp); bp.connect(g); g.connect(masterIn);
      noise.start(time);
      noise.stop(time + durSec + 0.05);
    } else if (tr.type === "impact") {
      // Massive drop sub-boom + shimmering crash splash!
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(110, time);
      sub.frequency.exponentialRampToValueAtTime(34, time + 0.85);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, time);
      sg.gain.linearRampToValueAtTime(intensity * 0.62, time + 0.006);
      sg.gain.exponentialRampToValueAtTime(0.0001, time + 1.15);
      sub.connect(sg); sg.connect(masterIn);
      sub.start(time); sub.stop(time + 1.2);
      triggerCrash(time, intensity * 0.82);
    } else if (tr.type === "reverse_crash") {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      noise.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(3200, time);
      hp.frequency.exponentialRampToValueAtTime(6800, time + oneBarSec);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.exponentialRampToValueAtTime(intensity * 0.42, time + oneBarSec * 0.97);
      g.gain.linearRampToValueAtTime(0.0001, time + oneBarSec + 0.015);
      noise.connect(hp); hp.connect(g); g.connect(masterIn);
      noise.start(time); noise.stop(time + oneBarSec + 0.04);
    } else if (tr.type === "snare_roll") {
      // Accelerating 16th-note crescendo snare roll locked to the tempo map across the lead-in bar!
      let accOffset = 0;
      for (let i = 0; i < 16; i++) {
        const u = i / 15;
        const vel = intensity * (0.22 + u * u * 0.78);
        triggerSnare(time + accOffset, vel);
        accOffset += computeStepsSeconds(startStepGlobal + i, 1) || stepDur;
      }
    } else if (tr.type === "tape_stop") {
      // Dramatic 4-step master filter dive + mute locked to tempo map right before the drop!
      const dropDur = computeStepsSeconds(startStepGlobal, 4) || (stepDur * 4);
      masterFilter.frequency.cancelScheduledValues(time);
      masterFilter.frequency.setValueAtTime(clamp(state.fx.masterCutoffHz || 14500, 500, 18000), time);
      masterFilter.frequency.exponentialRampToValueAtTime(160, time + dropDur * 0.92);
      masterFilter.frequency.setTargetAtTime(clamp(state.fx.masterCutoffHz || 14500, 500, 18000), time + dropDur, 0.015);
      masterAutoGain.gain.setTargetAtTime(0.18, time + dropDur * 0.55, 0.03);
      masterAutoGain.gain.setTargetAtTime(1.0, time + dropDur, 0.015);
    }
  }

  // --- Smooth Parameter Automation Evaluator (runs cleanly every 16th step!) ---
  function applyAutomationsAt(barFloat, time) {
    if (!ctx || !Array.isArray(state.automations) || !state.automations.length) return;
    const touched = new Map();
    for (const a of state.automations) {
      if (!a || !a.target || a.target === "master.bpm") continue;
      if (barFloat < a.startBar || barFloat > a.endBar) continue;
      const span = Math.max(0.0625, a.endBar - a.startBar);
      let u = clamp((barFloat - a.startBar) / span, 0, 1);
      if (a.curve === "step") u = 1;
      else if (a.curve === "smooth") u = 0.5 - 0.5 * Math.cos(u * Math.PI);
      else if (a.curve === "exp") u = u * u;
      const val = a.from + (a.to - a.from) * u;
      touched.set(a.target, val);
    }
    const tau = 0.035;
    if (touched.has("master.cutoffHz")) {
      masterFilter.frequency.setTargetAtTime(clamp(touched.get("master.cutoffHz"), 180, 18000), time, tau);
    }
    if (touched.has("master.volume")) {
      masterAutoGain.gain.setTargetAtTime(clamp(touched.get("master.volume"), 0.0001, 1.25), time, tau);
    } else if (masterAutoGain) {
      masterAutoGain.gain.setTargetAtTime(1.0, time, 0.06);
    }
    if (touched.has("fx.reverbMix")) reverbReturn.gain.setTargetAtTime(clamp(touched.get("fx.reverbMix"), 0, 1) * 0.42, time, tau);
    if (touched.has("fx.delayMix")) delayReturn.gain.setTargetAtTime(clamp(touched.get("fx.delayMix"), 0, 1) * 0.42, time, tau);
    if (touched.has("fx.chorus")) chorusReturn.gain.setTargetAtTime(clamp(touched.get("fx.chorus"), 0, 1) * 0.64, time, tau);
    if (touched.has("fx.gatedReverb")) gatedReturn.gain.setTargetAtTime(clamp(touched.get("fx.gatedReverb"), 0, 1) * 0.66, time, tau);
    if (touched.has("fx.lofi")) {
      const lf = clamp(touched.get("fx.lofi"), 0, 1);
      lofiLfoGain.gain.setTargetAtTime(lf * 0.0014, time, tau);
      lofiTone.frequency.setTargetAtTime(18000 - lf * 13500, time, tau);
    }
    for (const [target, val] of touched.entries()) {
      if (target.startsWith("master.") || target.startsWith("fx.")) continue;
      const parts = target.split(".");
      if (parts.length === 3 && parts[0] === "drums") {
        const [, row, prop] = parts;
        const ds = drumStrips[row];
        const rc = getDrumRowCfg(row);
        if (!ds) continue;
        if (prop === "volume") ds.fader.gain.setTargetAtTime(clamp(val, 0, 1.5), time, tau);
        else if (prop === "pan") ds.panner.pan.setTargetAtTime(clamp(val, -1, 1), time, tau);
        else if (prop === "eqLowDb") ds.eqLow.gain.setTargetAtTime(clamp(val, -18, 12), time, tau);
        else if (prop === "eqHighDb") ds.eqHigh.gain.setTargetAtTime(clamp(val, -18, 12), time, tau);
        else if (prop === "drive") {
          const d = clamp(val, 0, 1);
          ds.driveDry.gain.setTargetAtTime(1.0 - d * 0.82, time, tau);
          ds.drivePre.gain.setTargetAtTime(1.0 + d * 8.5, time, tau);
          ds.driveWet.gain.setTargetAtTime(d * 0.68, time, tau);
        } else if (prop === "reverb") ds.revSend.gain.setTargetAtTime(clamp(val, 0, 1) * 0.65, time, tau);
        else if (prop === "sidechain") rc.sidechain = clamp(val, 0, 1);
        else if (prop === "mute") ds.fader.gain.setTargetAtTime(val >= 0.5 ? 0 : clamp(rc.volume ?? 1, 0, 1.5), time, tau);
        continue;
      }
      const [trId, prop] = parts;
      const st = strips[trId];
      if (!st) continue;
      if (prop === "cutoffHz") st.filter.frequency.setTargetAtTime(clamp(val, 120, 18000), time, tau);
      else if (prop === "hpfHz" && st.hpf) st.hpf.frequency.setTargetAtTime(clamp(val, 20, 2000), time, tau);
      else if (prop === "filterQ") st.filter.Q.setTargetAtTime(clamp(val, 0.5, 12), time, tau);
      else if (prop === "volume") st.fader.gain.setTargetAtTime(clamp(val, 0, 1.2), time, tau);
      else if (prop === "pan") st.panner.pan.setTargetAtTime(clamp(val, -1, 1), time, tau);
      else if (prop === "reverb") st.revSend.gain.setTargetAtTime(clamp(val, 0, 1) * 0.55, time, tau);
      else if (prop === "delay") st.delSend.gain.setTargetAtTime(clamp(val, 0, 1) * 0.45, time, tau);
      else if (prop === "chorus") st.chSend.gain.setTargetAtTime(clamp(val, 0, 1), time, tau);
      else if (prop === "drive") {
        const d = clamp(val, 0, 1);
        st.drivePre.gain.setTargetAtTime(1.5 + d * 10.5, time, tau);
        st.driveWet.gain.setTargetAtTime(d * 0.65, time, tau);
        st.driveDry.gain.setTargetAtTime(Math.max(0, 1.0 - d * 0.9), time, tau);
      } else if (prop === "lfoDepth") {
        const ld = clamp(val, 0, 1);
        const lt = state.tracks[trId]?.lfoTarget || "filter";
        if (st.lfoGain) st.lfoGain.gain.setTargetAtTime(lt === "filter" ? ld * 2600 : 0, time, tau);
        if (st.lfoPanGain) st.lfoPanGain.gain.setTargetAtTime(lt === "pan" ? ld * 0.85 : 0, time, tau);
        if (st.lfoVolGain) st.lfoVolGain.gain.setTargetAtTime(lt === "volume" ? ld * 0.48 : 0, time, tau);
      } else if (prop === "tranceGate" && state.tracks[trId]) {
        state.tracks[trId].tranceGate = clamp(val, 0, 1);
      } else if (prop === "sidechain" && state.tracks[trId]) {
        state.tracks[trId].sidechain = clamp(val, 0, 1);
      } else if (prop === "detuneCents" && state.tracks[trId]) {
        state.tracks[trId].detuneCents = clamp(val, -50, 50);
      } else if (prop === "mute") {
        const tr = state.tracks[trId];
        st.fader.gain.setTargetAtTime(val >= 0.5 ? 0 : clamp(tr?.volume ?? 0.78, 0, 1.2), time, tau);
      } else if (prop === "stereoWidth" && st.msSide) {
        st.msSide.gain.setTargetAtTime(clamp(val, 0, 2), time, tau);
      }
    }
  }

  function getSectionForBar(bar) {
    const secs = state.sections || buildDefaultSections(state.bars, state.sectionSplitBar);
    return secs.find((s) => bar >= s.startBar && bar < s.startBar + s.bars) || secs[0];
  }

  function getPatternsForBar(bar) {
    const sec = getSectionForBar(bar);
    const spb = getStepsPerBar();
    return {
      section: sec,
      drums: sec?.drums ? normalizeDrums(sec.drums, spb) : state.drums,
      drumVelocities: sec?.drumVelocities || state.drumVelocities || {},
      bassSteps: Array.isArray(sec?.bassSteps) ? sec.bassSteps : state.bassSteps,
      arpPattern: Array.isArray(sec?.arpPattern) ? sec.arpPattern : state.arpPattern,
      arpDiv: typeof sec?.arpDiv === "number" ? sec.arpDiv : (state.arpDiv || 2),
      arpStyle: sec?.arpStyle || state.arpStyle,
    };
  }

  function isAutoFillBar(bar) {
    const sec = getSectionForBar(bar);
    const enabled = typeof sec?.autoFill === "boolean" ? sec.autoFill : (state.fx?.autoFill !== false);
    if (!enabled) return false;
    const isSectionEnd = (state.sections || []).some((s, idx) => idx > 0 && bar === s.startBar - 1);
    if (bar !== state.bars - 1 && !isSectionEnd) return false;
    const hasCustomTransitionHere = (state.transitions || []).some((tr) =>
      (tr.type === "snare_roll" || tr.type === "tape_stop") && ((tr.bar - 1 + state.bars) % state.bars) === bar
    );
    if (hasCustomTransitionHere) return false;
    const dPat = getPatternsForBar(bar).drums;
    return /[xXoOrR]/.test(DRUM_ROW_KEYS.map((k) => dPat[k] || "").join(""));
  }

  function triggerSnare(time, vel = 0.88, pitchMult = 1.0) {
    const dest = getDrumRowDest("snare");
    if (!dest || !isDrumRowAudible("snare")) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    const rCfg = getDrumRowCfg("snare");
    const tm = pitchMult * Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);

    if (!isRetro && kit === "jungle_break") {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = 3200 * tm; bp.Q.value = 0.85;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass"; hp.frequency.value = 1400 * tm;
      const ng = ctx.createGain();
      const tail = (vel < 0.6 ? 0.085 : 0.145) * dm;
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(vel * 0.78, time + 0.0015);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + tail);
      noise.connect(hp); hp.connect(bp); bp.connect(ng); ng.connect(dest);

      const shell = ctx.createOscillator();
      shell.type = "triangle";
      shell.frequency.setValueAtTime(305 * tm, time);
      shell.frequency.exponentialRampToValueAtTime(195 * tm, time + 0.036);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, time);
      sg.gain.linearRampToValueAtTime(vel * 0.56, time + 0.0015);
      sg.gain.exponentialRampToValueAtTime(0.0001, time + 0.072 * dm);
      shell.connect(sg); sg.connect(dest);
      noise.start(time); noise.stop(time + tail + 0.03);
      shell.start(time); shell.stop(time + 0.09 * dm + 0.02);
      return;
    }

    if (!isRetro && (kit === "tr808" || kit === "tr909" || kit === "techno_rumble")) {
      const is808 = kit === "tr808";
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass"; hp.frequency.value = (is808 ? 1900 : 1200) * tm;
      const ng = ctx.createGain();
      const nDur = (is808 ? 0.18 : 0.22) * dm;
      ng.gain.setValueAtTime(0.0001, time);
      ng.gain.linearRampToValueAtTime(vel * (is808 ? 0.56 : 0.64), time + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + nDur);
      noise.connect(hp); hp.connect(ng); ng.connect(dest);
      feedDrumGate(ng, is808 ? 0.45 : 0.65);

      const freqs = is808 ? [185, 330] : [210, 175];
      freqs.forEach((f, idx) => {
        const o = ctx.createOscillator();
        o.type = "triangle";
        o.frequency.setValueAtTime(f * tm, time);
        if (!is808 && idx === 0) o.frequency.exponentialRampToValueAtTime(125 * tm, time + 0.06);
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, time);
        bg.gain.linearRampToValueAtTime(vel * (idx === 0 ? 0.42 : 0.24), time + 0.002);
        bg.gain.exponentialRampToValueAtTime(0.0001, time + (is808 ? 0.12 : 0.10) * dm);
        o.connect(bg); bg.connect(dest);
        o.start(time); o.stop(time + 0.15 * dm + 0.02);
      });
      noise.start(time); noise.stop(time + nDur + 0.03);
      return;
    }

    if (!isRetro && playDrumSample("snare", time, vel * 0.80, (kit === "linndrum" ? 0.96 : 1.0) * pitchMult, kit === "acoustic" ? 0.45 : 0.88, "snare")) {
      if (kit === "linndrum") {
        playDrumSample("clap", time + 0.006, vel * 0.24, 1.0, 0.55, "clap");
      }
      return;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = (isRetro ? 1700 : 2400) * tm; bp.Q.value = 0.72;
    const ng = ctx.createGain();
    const nDur = (isRetro ? 0.10 : 0.18) * dm;
    ng.gain.setValueAtTime(0.0001, time);
    ng.gain.linearRampToValueAtTime(vel * (isRetro ? 0.28 : 0.46), time + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, time + nDur);
    noise.connect(bp); bp.connect(ng); ng.connect(dest);

    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(188 * tm, time);
    body.frequency.exponentialRampToValueAtTime(118 * tm, time + 0.075);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, time);
    bg.gain.linearRampToValueAtTime(vel * 0.34, time + 0.002);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.12 * dm);
    body.connect(bg); bg.connect(dest);
    noise.start(time); noise.stop(time + nDur + 0.04);
    body.start(time); body.stop(time + 0.15 * dm + 0.02);
  }

  function triggerHat(time, vel = 0.25, open = false) {
    const dest = getDrumRowDest("hat");
    if (!dest || !isDrumRowAudible("hat")) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    const rCfg = getDrumRowCfg("hat");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    if (!isRetro && ANALOG_DRUM_KITS.has(kit)) {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = clamp((kit === "tr808" ? 7200 : kit === "jungle_break" ? 5600 : 6200) * tm, 1800, 14500);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = clamp((kit === "tr808" ? 9600 : kit === "jungle_break" ? 8200 : 8800) * tm, 2400, 15500);
      bp.Q.value = kit === "tr808" ? 1.8 : kit === "jungle_break" ? 0.7 : 0.9;
      const g = ctx.createGain();
      const dur = (open ? (kit === "tr909" || kit === "techno_rumble" ? 0.26 : kit === "jungle_break" ? 0.20 : 0.18) : (kit === "tr808" ? 0.036 : kit === "jungle_break" ? 0.056 : 0.048)) * dm;
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(vel * (open ? 0.40 : 0.44), time + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      noise.connect(hp); hp.connect(bp); bp.connect(g); g.connect(dest);
      noise.start(time); noise.stop(time + dur + 0.03);
      return;
    }
    if (!isRetro && playDrumSample(open ? "hat_open" : "hat_closed", time, vel * (open ? 0.34 : 0.44), 1.0, 0, "hat")) {
      return;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = clamp((isRetro ? 5400 : 7600) * tm, 1800, 15000); bp.Q.value = 1.4;
    const g = ctx.createGain();
    const dur = (open ? 0.11 : 0.042) * dm;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (isRetro ? 0.14 : 0.25), time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    noise.connect(bp); bp.connect(g); g.connect(dest);
    noise.start(time); noise.stop(time + dur + 0.02);
  }

  function triggerTom(time, pitchHz = 170, vel = 0.72) {
    const dest = getDrumRowDest("tom");
    if (!dest || !isDrumRowAudible("tom")) return;
    const isRetro = mode === "retro";
    const kit = activeDrumKit();
    const rCfg = getDrumRowCfg("tom");
    const tm = Math.pow(2, clamp(Number(rCfg.tune || 0), -12, 12) / 12);
    const dm = clamp(Number(rCfg.decay ?? 1.0), 0.25, 2.5);
    if (!isRetro && !ANALOG_DRUM_KITS.has(kit)) {
      const tomId = pitchHz >= 200 ? "tom_hi" : (pitchHz >= 150 ? "tom_mid" : "tom_lo");
      if (playDrumSample(tomId, time, vel * 0.76, 1.0, kit === "acoustic" ? 0.35 : 0.58, "tom")) return;
    }
    const osc = ctx.createOscillator();
    osc.type = isRetro ? "triangle" : "sine";
    osc.frequency.setValueAtTime(pitchHz * tm * (kit === "tr909" ? 1.55 : 1.35), time);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * tm * (kit === "tr808" ? 0.65 : 0.72), time + (kit === "tr808" ? 0.24 : 0.16) * dm);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vel * (kit === "tr808" || kit === "tr909" ? 0.62 : 0.45), time + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, time + (kit === "tr808" ? 0.32 : 0.22) * dm);
    osc.connect(g); g.connect(dest);
    if (!isRetro) feedDrumGate(g, 0.40);
    osc.start(time); osc.stop(time + 0.35 * dm + 0.02);
  }

  function isTrackAudible(id, bar = null) {
    const tr = state.tracks[id];
    if (!tr || tr.mute || tr.volume <= 0.005) return false;
    if (bar !== null && state.clips?.[id] && state.clips[id][bar] === false) return false;
    const anySolo = Object.values(state.tracks).some((t) => t.solo);
    return !anySolo || tr.solo;
  }

  function shapePadVoicing(basePad) {
    let notes = [...basePad.slice(0, 4)];
    const inv = clamp(Math.round(state.padInversion || 0), 0, 3);
    for (let i = 0; i < inv; i++) {
      if (notes.length) notes.push(notes.shift() + 12);
    }
    const v = state.padVoicing || "close";
    if (v === "open" && notes.length >= 3) {
      notes[1] += 12;
    } else if (v === "drop2" && notes.length >= 3) {
      notes[notes.length - 2] -= 12;
    } else if (v === "spread" && notes.length >= 4) {
      notes[0] -= 12;
      notes[2] += 12;
    }
    return notes.sort((a, b) => a - b);
  }

  function scheduleStep(step128, time) {
    const spb = getStepsPerBar();
    const bar = Math.floor(step128 / spb) % state.bars;
    const step = step128 % spb;
    const barFloat = bar + step / spb;
    const chord = parsedChords[bar % parsedChords.length] || parsedChords[0];
    const stepBpm = getBpmAt(barFloat);
    const stepDur = 60 / stepBpm / 4;
    const barDur = computeStepsSeconds(bar * spb, spb) || (stepDur * spb);
    const isRetro = mode === "retro";
    const barPats = getPatternsForBar(bar);

    if (Math.abs(stepBpm - lastSyncedBpm) > 0.05) {
      syncTempoAudioParams(stepBpm, time, 0.04);
    }

    let kickHit = false;
    let snareHit = false;
    let leadHit = false;

    // 0. METRONOME + AUTOMATIONS + STUDIO TRANSITIONS
    if (metronome && step % 4 === 0) {
      triggerMetronomeClick(time, step === 0);
    }
    applyAutomationsAt(barFloat, time);
    if (Array.isArray(state.transitions) && state.transitions.length) {
      for (const tr of state.transitions) {
        const targetBar = clamp(Math.round(tr.bar ?? 0), 0, state.bars - 1);
        if (tr.type === "riser") {
          const leadBars = Math.min(Math.max(1, Math.round(tr.durationBars ?? 2)), Math.max(1, targetBar));
          const startBar = (targetBar - leadBars + state.bars) % state.bars;
          if (bar === startBar && step === 0) triggerTransitionFx({ ...tr, durationBars: leadBars }, time, barDur, stepDur, startBar * spb);
        } else if (tr.type === "reverse_crash" || tr.type === "snare_roll") {
          const startBar = (targetBar - 1 + state.bars) % state.bars;
          if (bar === startBar && step === 0) triggerTransitionFx(tr, time, barDur, stepDur, startBar * spb);
        } else if (tr.type === "tape_stop") {
          const startBar = (targetBar - 1 + state.bars) % state.bars;
          if (bar === startBar && step === Math.max(0, spb - 4)) triggerTransitionFx(tr, time, barDur, stepDur, startBar * spb + Math.max(0, spb - 4));
        } else if ((tr.type === "impact" || tr.type === "downlifter") && bar === targetBar && step === 0) {
          triggerTransitionFx(tr, time, barDur, stepDur, targetBar * spb);
        }
      }
    }

    // 1. 8-ROW DRUMS (kick, snare, clap, hat, crash, tom, ride, shaker) WITH FLOAT VELOCITY + PER-ROW SUB-MIXER!
    const dPat = barPats.drums;
    const dVels = barPats.drumVelocities || state.drumVelocities || {};
    const stepVelFor = (row, ch) => {
      const arr = dVels[row];
      if (Array.isArray(arr) && typeof arr[step] === "number" && arr[step] > 0.01) {
        return clamp(arr[step], 0.05, 1.0);
      }
      return drumStepVel(ch);
    };
    const inAutoFill = isAutoFillBar(bar) && step >= Math.max(0, spb - 4);
    const inManualFill = fillCountdown > 0;
    if (inManualFill) fillCountdown--;

    if (isTrackAudible("drums", bar)) {
      // Kick pattern ALWAYS runs — auto/manual drum fills never drop the kick or sidechain trigger!
      const kCh = dPat.kick?.[step];
      const kv = stepVelFor("kick", kCh);
      if (kv > 0) {
        triggerKick(time, (step === 0 ? 0.96 : 0.88) * kv, stepBpm);
        if (kCh === "r" || kCh === "R") triggerKick(time + stepDur * 0.5, 0.74 * kv, stepBpm);
        kickHit = true;
        trackPeaks.drums = Math.max(trackPeaks.drums, 0.96 * kv);
      }

      if (inManualFill || inAutoFill) {
        const tomPitches = [220, 178, 142, 112];
        const fi = step % 4;
        if (fi === 0 && isDrumRowAudible("snare")) {
          triggerSnare(time, 0.65);
          snareHit = true;
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.65 * clamp(getDrumRowCfg("snare").volume ?? 1, 0, 1.5));
        }
        if (isDrumRowAudible("tom")) {
          triggerTom(time, tomPitches[fi], 0.72);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.72 * clamp(getDrumRowCfg("tom").volume ?? 1, 0, 1.5));
        }
      } else {
        const sCh = dPat.snare?.[step];
        const sv = stepVelFor("snare", sCh);
        if (sv > 0) {
          triggerSnare(time, 0.88 * sv, 1.0);
          if (sCh === "r") triggerSnare(time + stepDur * 0.5, 0.72 * sv, 1.06);
          else if (sCh === "R") triggerSnare(time + stepDur * 0.5, 0.84 * sv, 1.28);
          snareHit = true;
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.88 * sv);
        }
        const cCh = dPat.clap?.[step];
        const cv = stepVelFor("clap", cCh);
        if (cv > 0) {
          triggerClap(time, 0.76 * cv);
          if (cCh === "r" || cCh === "R") triggerClap(time + stepDur * 0.5, 0.62 * cv);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.74 * cv);
        }
        const hCh = dPat.hat?.[step];
        const hv = stepVelFor("hat", hCh);
        if (hv > 0) {
          const isOpen = hCh === "O" || (hCh === "x" && (step % 4) === 2);
          triggerHat(time, (isOpen ? 0.34 : 0.22) * hv, isOpen);
          if (hCh === "r" || hCh === "R") triggerHat(time + stepDur * 0.5, 0.22 * hv, false);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.44 * hv);
        }
        const crv = stepVelFor("crash", dPat.crash?.[step]);
        if (crv > 0) {
          triggerCrash(time, 0.68 * crv);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.78 * crv);
        }
        const tCh = dPat.tom?.[step];
        const tv = stepVelFor("tom", tCh);
        if (tv > 0) {
          triggerTom(time, 165, 0.70 * tv);
          if (tCh === "r" || tCh === "R") triggerTom(time + stepDur * 0.5, 205, 0.62 * tv);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.70 * tv);
        }
        const rCh = dPat.ride?.[step];
        const rv = stepVelFor("ride", rCh);
        if (rv > 0) {
          triggerRide(time, 0.60 * rv);
          if (rCh === "r" || rCh === "R") triggerRide(time + stepDur * 0.5, 0.45 * rv);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.56 * rv);
        }
        const shCh = dPat.shaker?.[step];
        const shv = stepVelFor("shaker", shCh);
        if (shv > 0) {
          triggerShaker(time, 0.54 * shv);
          if (shCh === "r" || shCh === "R") triggerShaker(time + stepDur * 0.5, 0.38 * shv);
          trackPeaks.drums = Math.max(trackPeaks.drums, 0.42 * shv);
        }
      }
    }

    // 1b. PER-TRACK TRANCE GATE (tempo-synced rhythmic 16th-note chopper!)
    if (!isRetro) {
      for (const [id, st] of Object.entries(strips)) {
        const tr = state.tracks[id];
        if (!tr || !st?.gateGain) continue;
        const depth = clamp(tr.tranceGate || 0, 0, 1);
        if (depth <= 0.01) continue;
        const gPat = (typeof tr.gatePattern === "string" && tr.gatePattern.length === 16) ? tr.gatePattern : DEFAULT_GATE_PATTERN;
        const ch = gPat[step % 16];
        const openLvl = ch === "x" || ch === "X" ? 1.0 : ch === "o" ? (1.0 - depth * 0.52) : (1.0 - depth * 0.94);
        const gg = st.gateGain.gain;
        gg.cancelScheduledValues(time);
        gg.setTargetAtTime(openLvl, time, 0.005);
        if (ch === "x" || ch === "X") {
          gg.setTargetAtTime(1.0 - depth * 0.85, time + stepDur * 0.58, 0.014);
        }
      }
    }

    // Helper applying track octave shift & detune
    const pitchForTrack = (trackId, baseMidi) => {
      const tr = state.tracks[trackId];
      const oct = clamp(Math.round(tr?.octave || 0), -2, 2);
      const det = clamp(Number(tr?.detuneCents || 0), -50, 50) / 100;
      return clamp(baseMidi + oct * 12 + det, 24, 108);
    };

    // Helper applying groove template + per-track humanize timing & velocity jitter
    const humanizeEvent = (trackId, baseTime, baseVel) => {
      const tr = state.tracks[trackId];
      if (!tr) return { time: baseTime, vel: baseVel };
      const gTpl = GROOVE_TEMPLATES[tr.grooveTemplate] || GROOVE_TEMPLATES.straight;
      const grooveSec = (gTpl[step % 16] || 0) * stepDur;
      const jitterMs = clamp(Number(tr.humanizeTimeMs || 0), 0, 30);
      const timeJitterSec = jitterMs > 0 ? ((Math.random() * 2 - 1) * jitterMs) / 1000 : 0;
      const minT = ctx ? ctx.currentTime + 0.001 : 0;
      const outTime = Math.max(minT, baseTime + grooveSec + timeJitterSec);
      const velJitter = clamp(Number(tr.humanizeVel || 0), 0, 0.4);
      const outVel = velJitter > 0
        ? clamp(baseVel * (1 + (Math.random() * 2 - 1) * velJitter), 0.12, 1.0)
        : baseVel;
      return { time: outTime, vel: outVel };
    };

    if (snareHit) triggerSidechainFrom("snare", time, stepBpm);

    // 2. BASS — supports multi-bar patterns (>16 steps), per-bar overrides, AND per-step { semi, dur, accent, slide, vel }!
    const barBassOverride = state.bassBars?.[bar];
    const bassArr = Array.isArray(barBassOverride) && barBassOverride.length
      ? barBassOverride
      : (barPats.bassSteps || state.bassSteps || []);
    const rawBass = bassArr.length
      ? bassArr[(Array.isArray(barBassOverride) ? step : (bar * spb + step)) % bassArr.length]
      : -1;
    const bassObj = (rawBass && typeof rawBass === "object")
      ? rawBass
      : (typeof rawBass === "number" && rawBass >= 0 ? { semi: rawBass } : null);
    if (bassObj && typeof bassObj.semi === "number" && bassObj.semi >= 0 && isTrackAudible("bass", bar)) {
      const midi = pitchForTrack("bass", chord.bass + clamp(Math.round(bassObj.semi), 0, 24));
      const stepLen = clamp(Number(bassObj.dur ?? 1), 0.25, 16);
      const isSlide = !!bassObj.slide;
      const isAccent = !!bassObj.accent;
      const dur = stepDur * stepLen * (isSlide ? 1.08 : 0.78);
      const baseAcc = typeof bassObj.vel === "number"
        ? clamp(bassObj.vel, 0.15, 1.0)
        : (isAccent ? 0.96 : [0.85, 0.70, 1.00, 0.66][step % 4]);
      const hb = humanizeEvent("bass", time, baseAcc);
      const prevGlide = state.tracks.bass.glideMs;
      if (isSlide && (!prevGlide || prevGlide < 10)) state.tracks.bass.glideMs = 75;
      if (isRetro) {
        playChipVoice(strips.bass, midi, hb.time, dur, 0.72 * hb.vel, "triangle");
      } else {
        const inst = state.tracks.bass.instrument || "synth_bass";
        playInstrumentVoice(strips.bass, inst, midi, hb.time, dur, hb.vel, "bass");
      }
      if (isSlide && (!prevGlide || prevGlide < 10)) state.tracks.bass.glideMs = prevGlide;
      triggerSidechainFrom("bass", hb.time, stepBpm);
      trackPeaks.bass = Math.max(trackPeaks.bass, 0.84 * hb.vel);
    }

    // 3. PADS — held multi-bar chords OR rhythmic 16-step chord stabs (padRhythm) + voicing/inversion!
    const padRhythm = typeof state.padRhythm === "string" && state.padRhythm.length >= 4 ? state.padRhythm : null;
    if (padRhythm && isTrackAudible("pads", bar)) {
      const pCh = padRhythm[step % padRhythm.length];
      const pv = drumStepVel(pCh);
      if (pv > 0) {
        const padNotes = shapePadVoicing(chord.pad);
        const inst = state.tracks.pads.instrument || "synth_strings";
        const stabDur = stepDur * (pCh === "X" ? 3.5 : 1.6);
        for (let i = 0; i < padNotes.length; i++) {
          const m = pitchForTrack("pads", padNotes[i]);
          const hp = humanizeEvent("pads", time, 0.82 * pv);
          if (isRetro) playChipVoice(strips.pads, m, hp.time, stabDur, 0.28 * pv, "square");
          else playInstrumentVoice(strips.pads, inst, m, hp.time, stabDur, hp.vel, "pads");
        }
        triggerSidechainFrom("pads", time, stepBpm);
        trackPeaks.pads = Math.max(trackPeaks.pads, 0.78 * pv);
      }
    } else if (!padRhythm && step === 0 && isTrackAudible("pads", bar)) {
      const prevSame = bar > 0 && state.chords[bar - 1] === state.chords[bar] && isTrackAudible("pads", bar - 1);
      if (!prevSame) {
        let spanBars = 1;
        while (bar + spanBars < state.bars && state.chords[bar + spanBars] === state.chords[bar] && isTrackAudible("pads", bar + spanBars)) {
          spanBars++;
        }
        const totalDur = computeStepsSeconds(bar * spb, spanBars * spb) || (barDur * spanBars);
        const padNotes = shapePadVoicing(chord.pad);
        const inst = state.tracks.pads.instrument || "synth_strings";
        const isStrumInst = /^(guitar_|harp|banjo|sitar|koto)/.test(inst);
        for (let i = 0; i < padNotes.length; i++) {
          const m = pitchForTrack("pads", padNotes[i]);
          const hp = humanizeEvent("pads", time, 0.88);
          if (isRetro) {
            playChipVoice(strips.pads, m, hp.time, totalDur * 0.94, 0.26, "square");
          } else if (inst === "synth_strings" || inst === "pad_warm") {
            playInstrumentVoice(strips.pads, inst, m, hp.time, totalDur * 0.96, hp.vel, "pads");
            for (let sb = 1; sb < spanBars; sb++) {
              playSampleVoice(strips.pads, inst, m, hp.time + sb * barDur, barDur * 0.95, 0.19, {
                attack: 0.48,
                release: 0.85,
                sustain: 0.82,
              });
            }
          } else if (isStrumInst) {
            const strumDelay = i * 0.025;
            const strumVel = clamp(hp.vel + 0.06 - i * 0.05, 0.2, 1.0);
            playInstrumentVoice(strips.pads, inst, m, hp.time + strumDelay, Math.min(totalDur * 0.92, barDur * 1.45), strumVel, "pads");
          } else {
            playInstrumentVoice(strips.pads, inst, m, hp.time, Math.min(totalDur * 0.92, barDur * 1.4), hp.vel, "pads");
          }
        }
        triggerSidechainFrom("pads", time, stepBpm);
      }
      trackPeaks.pads = Math.max(trackPeaks.pads, 0.76);
    }

    // 4. ARPEGGIO (gate length, octave range 1..3, direction: pattern/up/down/updown/random!)
    const arpDiv = barPats.arpDiv || 2;
    const arpPat = barPats.arpPattern || [0, 1, 2, 1, 0, 2, 3, 1];
    const arpGate = clamp(Number(state.arpGate ?? 0.72), 0.15, 1.5);
    const arpOctaves = clamp(Math.round(state.arpOctaves ?? 1), 1, 3);
    const arpDir = VALID_ARP_DIRECTIONS.includes(state.arpDirection) ? state.arpDirection : "pattern";
    if (arpPat.length && step % arpDiv === 0 && isTrackAudible("arp", bar)) {
      const patStepNum = Math.floor(step / arpDiv);
      const patIdx = patStepNum % arpPat.length;
      const chordDegree = arpPat[patIdx];
      if (chordDegree >= 0) {
        const pool = [];
        for (let oct = 0; oct < arpOctaves; oct++) {
          for (const n of chord.arp) pool.push(n + oct * 12);
        }
        let chosenMidi;
        if (arpDir === "up") {
          chosenMidi = pool[patStepNum % pool.length];
        } else if (arpDir === "down") {
          chosenMidi = pool[(pool.length - 1 - (patStepNum % pool.length))];
        } else if (arpDir === "updown") {
          const span = Math.max(1, pool.length * 2 - 2);
          const pos = patStepNum % span;
          chosenMidi = pool[pos < pool.length ? pos : span - pos];
        } else if (arpDir === "random") {
          chosenMidi = pool[Math.floor(Math.random() * pool.length)];
        } else {
          const octShift = arpOctaves > 1 ? (Math.floor(patStepNum / Math.max(1, chord.arp.length)) % arpOctaves) * 12 : 0;
          chosenMidi = chord.arp[chordDegree % chord.arp.length] + octShift;
        }
        const arpMidi = pitchForTrack("arp", chosenMidi);
        const dur = stepDur * arpDiv * arpGate;
        const ha = humanizeEvent("arp", time, 0.80);
        if (isRetro) {
          playChipVoice(strips.arp, arpMidi, ha.time, dur, 0.42 * ha.vel, "square");
        } else {
          const inst = state.tracks.arp.instrument || "epiano";
          playInstrumentVoice(strips.arp, inst, arpMidi, ha.time, dur, ha.vel, "arp");
        }
        triggerSidechainFrom("arp", ha.time, stepBpm);
        trackPeaks.arp = Math.max(trackPeaks.arp, 0.68);
      }
    }

    // 5. LEAD MELODY (polyphonic + fractional sub-steps for 1/32 & triplets!)
    if (isTrackAudible("lead", bar) && Array.isArray(state.leadPhrase)) {
      for (const note of state.leadPhrase) {
        if (note.bar === bar && Math.floor(note.step) === step) {
          const subOff = (note.step - step) * stepDur;
          const leadGate = state.tracks.lead?.legato ? 1.0 : 0.90;
          const dur = computeStepsSeconds(bar * spb + note.step, note.dur || 4) * leadGate;
          const hl = humanizeEvent("lead", time + subOff, note.vel ?? 0.74);
          const midi = pitchForTrack("lead", note.midi);
          if (isRetro) {
            playChipVoice(strips.lead, midi, hl.time, dur, hl.vel * 0.62, "square");
          } else {
            const inst = state.tracks.lead.instrument || "lead_saw";
            playInstrumentVoice(strips.lead, inst, midi, hl.time, dur, hl.vel, "lead");
          }
          leadHit = true;
          triggerSidechainFrom("lead", hl.time, stepBpm);
          trackPeaks.lead = Math.max(trackPeaks.lead, 0.84);
        }
      }
    }

    // 6. CUSTOM USER / AI ADDED MELODIC TRACKS (polyphonic + fractional sub-steps for 1/32 & triplets!)
    for (const ct of state.customTracks || []) {
      if (!isTrackAudible(ct.id, bar) || !Array.isArray(ct.notes) || !ct.notes.length) continue;
      const st = strips[ct.id];
      if (!st) continue;
      const inst = state.tracks[ct.id]?.instrument || ct.instrument || "piano";
      let ctFired = false;
      for (const note of ct.notes) {
        if (note.bar === bar && Math.floor(note.step) === step) {
          const subOff = (note.step - step) * stepDur;
          const ctGate = state.tracks[ct.id]?.legato ? 1.0 : 0.90;
          const dur = computeStepsSeconds(bar * spb + note.step, note.dur || 4) * ctGate;
          const hc = humanizeEvent(ct.id, time + subOff, note.vel ?? 0.74);
          const midi = pitchForTrack(ct.id, note.midi);
          if (isRetro) {
            playChipVoice(st, midi, hc.time, dur, hc.vel * 0.58, "square");
          } else {
            playInstrumentVoice(st, inst, midi, hc.time, dur, hc.vel, "lead");
          }
          ctFired = true;
          trackPeaks[ct.id] = Math.max(trackPeaks[ct.id] || 0, 0.82);
        }
      }
      if (ctFired) triggerSidechainFrom(ct.id, time, stepBpm);
    }

    if (!isOffline) {
      const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);
      setTimeout(() => {
        if (!playing) return;
        displayStep128 = step128;
        onStep?.({ step128, bar, step, chord: chord.symbol, bpm: stepBpm });
        if (kickHit || snareHit || leadHit) {
          onHit?.({ kick: kickHit, snare: snareHit, lead: leadHit, bar, step, chord: chord.symbol });
        }
      }, delayMs);
    }
  }

  function schedulerTick() {
    if (!playing || !ctx) return;
    const lookaheadSec = 0.12;
    const spb = getStepsPerBar();
    const totalSteps = (state.bars || 8) * spb;

    // Optional Loop Section bounds!
    let loopStart = 0;
    let loopEnd = totalSteps;
    if (loopSection !== null && state.sections?.[loopSection]) {
      const sec = state.sections[loopSection];
      loopStart = sec.startBar * spb;
      loopEnd = Math.min(totalSteps, (sec.startBar + sec.bars) * spb);
      if (currentStep128 < loopStart || currentStep128 >= loopEnd) {
        currentStep128 = loopStart;
      }
    }

    while (nextNoteTime < ctx.currentTime + lookaheadSec) {
      const stepIdx = currentStep128 % totalSteps;
      const stepBpm = getBpmAt(stepIdx / spb);
      const stepDur = 60 / stepBpm / 4;
      const isOdd = (currentStep128 % 2) === 1;
      const swingOffset = isOdd ? stepDur * clamp(state.swing || 0, 0, 0.3) * 0.65 : 0;
      scheduleStep(currentStep128, nextNoteTime + swingOffset);
      nextNoteTime += stepDur;
      currentStep128++;
      if (currentStep128 >= loopEnd) currentStep128 = loopStart;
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
    syncTempoAudioParams(getBpmAt(currentStep128 / getStepsPerBar()), ctx.currentTime, 0.02);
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
    releaseAllMonoVoices();
    if (resetPosition) {
      currentStep128 = 0;
      displayStep128 = 0;
      if (ctx) syncTempoAudioParams(getBpmAt(0), ctx.currentTime, 0.02);
    }
    notify();
    return getSnapshot();
  }

  function seekBar(barIdx) {
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    currentStep128 = b * getStepsPerBar();
    displayStep128 = currentStep128;
    releaseAllMonoVoices();
    if (ctx) {
      syncTempoAudioParams(getBpmAt(b), ctx.currentTime, 0.02);
      if (playing) nextNoteTime = ctx.currentTime + 0.03;
    }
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

  function setDrumRow(row, patch = {}) {
    if (!DRUM_ROW_KEYS.includes(row)) {
      throw new Error(`Unknown drum row "${row}". Valid: ${DRUM_ROW_KEYS.join(", ")}`);
    }
    const rc = getDrumRowCfg(row);
    if (patch.mute !== undefined || patch.solo !== undefined) pushUndo();
    else { isUserDirty = true; scheduleAutosave(); }
    if (typeof patch.volume === "number" && Number.isFinite(patch.volume)) rc.volume = clamp(patch.volume, 0, 1.5);
    if (typeof patch.pan === "number" && Number.isFinite(patch.pan)) rc.pan = clamp(patch.pan, -1, 1);
    if (typeof patch.eqLowDb === "number" && Number.isFinite(patch.eqLowDb)) rc.eqLowDb = clamp(patch.eqLowDb, -18, 12);
    if (typeof patch.eqHighDb === "number" && Number.isFinite(patch.eqHighDb)) rc.eqHighDb = clamp(patch.eqHighDb, -18, 12);
    if (typeof patch.drive === "number" && Number.isFinite(patch.drive)) rc.drive = clamp(patch.drive, 0, 1);
    if (typeof patch.reverb === "number" && Number.isFinite(patch.reverb)) rc.reverb = clamp(patch.reverb, 0, 1);
    if (typeof patch.sidechain === "number" && Number.isFinite(patch.sidechain)) rc.sidechain = clamp(patch.sidechain, 0, 1);
    if (typeof patch.tune === "number" && Number.isFinite(patch.tune)) rc.tune = clamp(patch.tune, -12, 12);
    if (typeof patch.decay === "number" && Number.isFinite(patch.decay)) rc.decay = clamp(patch.decay, 0.25, 2.5);
    if (typeof patch.mute === "boolean") rc.mute = patch.mute;
    if (typeof patch.solo === "boolean") rc.solo = patch.solo;
    applyAllAudioParams(false);
    notify();
    return { track: `drums.${row}`, row, ...rc };
  }

  function setTrack(trackId, patch = {}) {
    if (typeof trackId === "string" && trackId.startsWith("drums.")) {
      const row = trackId.slice(6);
      return setDrumRow(row, patch);
    }
    const tr = state.tracks[trackId];
    if (!tr) {
      const valid = [
        ...TRACK_META.map((t) => t.id),
        ...DRUM_ROW_KEYS.map((r) => `drums.${r}`),
        ...(state.customTracks || []).map((t) => t.id),
      ];
      throw new Error(`Unknown track "${trackId}". Valid: ${valid.join(", ")}`);
    }
    if (patch.instrument !== undefined || patch.filterType !== undefined || patch.mute !== undefined || patch.solo !== undefined) {
      pushUndo();
    } else {
      isUserDirty = true;
      scheduleAutosave();
    }
    if (typeof patch.volume === "number" && Number.isFinite(patch.volume)) tr.volume = clamp(patch.volume, 0, 1.2);
    if (typeof patch.mute === "boolean") tr.mute = patch.mute;
    if (typeof patch.solo === "boolean") tr.solo = patch.solo;
    if (typeof patch.pan === "number" && Number.isFinite(patch.pan)) tr.pan = clamp(patch.pan, -1, 1);
    if (typeof patch.cutoffHz === "number" && Number.isFinite(patch.cutoffHz)) tr.cutoffHz = clamp(patch.cutoffHz, 120, 18000);
    if (typeof patch.hpfHz === "number" && Number.isFinite(patch.hpfHz)) tr.hpfHz = clamp(patch.hpfHz, 20, 2000);
    if (typeof patch.filterType === "string" && ["lowpass", "highpass", "bandpass", "notch"].includes(patch.filterType)) tr.filterType = patch.filterType;
    if (typeof patch.filterQ === "number" && Number.isFinite(patch.filterQ)) tr.filterQ = clamp(patch.filterQ, 0.5, 12);
    if (typeof patch.drive === "number" && Number.isFinite(patch.drive)) tr.drive = clamp(patch.drive, 0, 1);
    if (typeof patch.driveType === "string" && VALID_DRIVE_TYPES.includes(patch.driveType)) tr.driveType = patch.driveType;
    if (patch.cabSim === null || typeof patch.cabSim === "boolean") tr.cabSim = patch.cabSim;
    if (patch.chorus === null || (typeof patch.chorus === "number" && Number.isFinite(patch.chorus))) {
      tr.chorus = patch.chorus === null ? null : clamp(patch.chorus, 0, 1);
    }
    if (typeof patch.tranceGate === "number" && Number.isFinite(patch.tranceGate)) {
      tr.tranceGate = clamp(patch.tranceGate, 0, 1);
    }
    if (typeof patch.gatePattern === "string" && patch.gatePattern.length === 16) {
      tr.gatePattern = patch.gatePattern;
    }
    if (typeof patch.lfoRate === "string" && VALID_LFO_RATES.includes(patch.lfoRate)) {
      tr.lfoRate = patch.lfoRate;
      if (tr.lfoRate !== "off" && (tr.lfoDepth || 0) < 0.05 && typeof patch.lfoDepth !== "number") {
        tr.lfoDepth = 0.45;
      }
    }
    if (typeof patch.lfoDepth === "number" && Number.isFinite(patch.lfoDepth)) {
      tr.lfoDepth = clamp(patch.lfoDepth, 0, 1);
    }
    if (typeof patch.lfoTarget === "string" && VALID_LFO_TARGETS.includes(patch.lfoTarget)) {
      tr.lfoTarget = patch.lfoTarget;
    }
    if (typeof patch.eqLowDb === "number" && Number.isFinite(patch.eqLowDb)) tr.eqLowDb = clamp(patch.eqLowDb, -12, 12);
    if (typeof patch.eqHighDb === "number" && Number.isFinite(patch.eqHighDb)) tr.eqHighDb = clamp(patch.eqHighDb, -12, 12);
    if (typeof patch.stereoWidth === "number" && Number.isFinite(patch.stereoWidth)) tr.stereoWidth = clamp(patch.stereoWidth, 0, 2);
    if (typeof patch.compThreshold === "number" && Number.isFinite(patch.compThreshold)) tr.compThreshold = clamp(patch.compThreshold, -50, 0);
    if (typeof patch.compRatio === "number" && Number.isFinite(patch.compRatio)) tr.compRatio = clamp(patch.compRatio, 1, 20);
    if (typeof patch.compAttackMs === "number" && Number.isFinite(patch.compAttackMs)) tr.compAttackMs = clamp(patch.compAttackMs, 1, 100);
    if (typeof patch.compReleaseMs === "number" && Number.isFinite(patch.compReleaseMs)) tr.compReleaseMs = clamp(patch.compReleaseMs, 20, 1000);
    if (typeof patch.compMakeupDb === "number" && Number.isFinite(patch.compMakeupDb)) tr.compMakeupDb = clamp(patch.compMakeupDb, 0, 18);
    if (typeof patch.sidechain === "number" && Number.isFinite(patch.sidechain)) tr.sidechain = clamp(patch.sidechain, 0, 1);
    if (typeof patch.sidechainSource === "string" && patch.sidechainSource.trim()) {
      const scSrc = patch.sidechainSource.trim();
      if (scSrc === "kick" || scSrc === "snare" || state.tracks?.[scSrc]) tr.sidechainSource = scSrc;
    }
    if (typeof patch.octave === "number" && Number.isFinite(patch.octave)) tr.octave = clamp(Math.round(patch.octave), -2, 2);
    if (typeof patch.detuneCents === "number" && Number.isFinite(patch.detuneCents)) tr.detuneCents = clamp(patch.detuneCents, -50, 50);
    if (patch.attackMs === null || (typeof patch.attackMs === "number" && Number.isFinite(patch.attackMs))) {
      tr.attackMs = patch.attackMs === null ? null : clamp(patch.attackMs, 1, 2000);
    }
    if (patch.decayMs === null || (typeof patch.decayMs === "number" && Number.isFinite(patch.decayMs))) {
      tr.decayMs = patch.decayMs === null ? null : clamp(patch.decayMs, 10, 3000);
    }
    if (patch.sustain === null || (typeof patch.sustain === "number" && Number.isFinite(patch.sustain))) {
      tr.sustain = patch.sustain === null ? null : clamp(patch.sustain, 0, 1);
    }
    if (patch.releaseMs === null || (typeof patch.releaseMs === "number" && Number.isFinite(patch.releaseMs))) {
      tr.releaseMs = patch.releaseMs === null ? null : clamp(patch.releaseMs, 20, 4000);
    }
    if (typeof patch.filterEnvAmt === "number" && Number.isFinite(patch.filterEnvAmt)) tr.filterEnvAmt = clamp(patch.filterEnvAmt, -8000, 12000);
    if (typeof patch.filterEnvAttackMs === "number" && Number.isFinite(patch.filterEnvAttackMs)) tr.filterEnvAttackMs = clamp(patch.filterEnvAttackMs, 1, 1500);
    if (typeof patch.filterEnvDecayMs === "number" && Number.isFinite(patch.filterEnvDecayMs)) tr.filterEnvDecayMs = clamp(patch.filterEnvDecayMs, 20, 3000);
    if (typeof patch.velToCutoff === "number" && Number.isFinite(patch.velToCutoff)) tr.velToCutoff = clamp(patch.velToCutoff, 0, 1);
    if (typeof patch.glideMs === "number" && Number.isFinite(patch.glideMs)) tr.glideMs = clamp(patch.glideMs, 0, 500);
    if (typeof patch.legato === "boolean") {
      tr.legato = patch.legato;
      if (!patch.legato && strips[trackId]) {
        disposeMonoVoice(strips[trackId]);
        disposeMonoSample(strips[trackId]);
      }
    }
    if (patch.unison === null || (typeof patch.unison === "number" && Number.isFinite(patch.unison))) {
      tr.unison = patch.unison === null ? null : clamp(Math.round(patch.unison), 1, 7);
    }
    if (patch.unisonDetune === null || (typeof patch.unisonDetune === "number" && Number.isFinite(patch.unisonDetune))) {
      tr.unisonDetune = patch.unisonDetune === null ? null : clamp(patch.unisonDetune, 0, 80);
    }
    if (patch.unisonSpread === null || (typeof patch.unisonSpread === "number" && Number.isFinite(patch.unisonSpread))) {
      tr.unisonSpread = patch.unisonSpread === null ? null : clamp(patch.unisonSpread, 0, 1);
    }
    if (typeof patch.humanizeTimeMs === "number" && Number.isFinite(patch.humanizeTimeMs)) tr.humanizeTimeMs = clamp(patch.humanizeTimeMs, 0, 30);
    if (typeof patch.humanizeVel === "number" && Number.isFinite(patch.humanizeVel)) tr.humanizeVel = clamp(patch.humanizeVel, 0, 0.4);
    if (typeof patch.grooveTemplate === "string" && VALID_GROOVE_TEMPLATES.includes(patch.grooveTemplate)) tr.grooveTemplate = patch.grooveTemplate;
    if (typeof patch.reverb === "number" && Number.isFinite(patch.reverb)) tr.reverb = clamp(patch.reverb, 0, 1);
    if (typeof patch.reverbPreDelayMs === "number" && Number.isFinite(patch.reverbPreDelayMs)) tr.reverbPreDelayMs = clamp(patch.reverbPreDelayMs, 0, 150);
    if (typeof patch.reverbIr === "string" && VALID_REVERB_IRS.includes(patch.reverbIr)) tr.reverbIr = patch.reverbIr;
    if (typeof patch.delay === "number" && Number.isFinite(patch.delay)) tr.delay = clamp(patch.delay, 0, 1);
    if (typeof patch.delayTime === "string" && VALID_TRACK_DELAY_TIMES.includes(patch.delayTime)) tr.delayTime = patch.delayTime;
    if (patch.delayTimeMs === null || (typeof patch.delayTimeMs === "number" && Number.isFinite(patch.delayTimeMs))) {
      tr.delayTimeMs = patch.delayTimeMs === null ? null : clamp(patch.delayTimeMs, 10, 1500);
    }
    if (typeof patch.delayFeedback === "number" && Number.isFinite(patch.delayFeedback)) tr.delayFeedback = clamp(patch.delayFeedback, 0.05, 0.85);
    if (typeof patch.delayPingPong === "boolean") tr.delayPingPong = patch.delayPingPong;
    if (typeof patch.instrument === "string") {
      if (trackId === "drums") {
        const kit = normalizeDrumKit(patch.instrument);
        tr.instrument = kit;
        if (ctx) ensureDrumKitLoaded(kit);
      } else {
        const meta = INST_BY_ID.get(patch.instrument) || customSamples.get(patch.instrument);
        if (meta) {
          tr.instrument = meta.id;
          if (ctx && !customSamples.has(meta.id)) ensureInstrumentLoaded(meta.id);
          // Open track filter cleanly for real acoustic/guitar/brass/strings/bass instruments so 80s synth defaults never muffle them
          if (typeof patch.cutoffHz !== "number") {
            const cat = meta.cat || "keys";
            if (["keys", "pluck", "guitar", "brass", "orch", "organ", "custom"].includes(cat) && tr.cutoffHz < 14000) {
              tr.cutoffHz = trackId === "bass" ? 5600 : 15500;
            } else if (cat === "bass" && meta.id !== "synth_bass" && meta.id !== "acid_bass" && tr.cutoffHz < 4800) {
              tr.cutoffHz = 5400;
            } else if (cat === "lead" && tr.cutoffHz < 5600) {
              tr.cutoffHz = 6400;
            } else if (cat === "pad" && tr.cutoffHz < 2800) {
              tr.cutoffHz = 3400;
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
    if (typeof patch.bpm === "number" && Number.isFinite(patch.bpm)) state.bpm = Math.round(clamp(patch.bpm, 65, 200));
    if (typeof patch.swing === "number" && Number.isFinite(patch.swing)) state.swing = clamp(patch.swing, 0, 0.3);
    if (typeof patch.gatedReverb === "number" && Number.isFinite(patch.gatedReverb)) state.fx.gatedReverb = clamp(patch.gatedReverb, 0, 1);
    if (typeof patch.chorus === "number" && Number.isFinite(patch.chorus)) state.fx.chorus = clamp(patch.chorus, 0, 1);
    if (typeof patch.tapeWarmth === "number" && Number.isFinite(patch.tapeWarmth)) state.fx.tapeWarmth = clamp(patch.tapeWarmth, 0, 1);
    if (typeof patch.delayMix === "number" && Number.isFinite(patch.delayMix)) state.fx.delayMix = clamp(patch.delayMix, 0, 1);
    if (typeof patch.delayFeedback === "number" && Number.isFinite(patch.delayFeedback)) state.fx.delayFeedback = clamp(patch.delayFeedback, 0.08, 0.78);
    if (typeof patch.delayDiv === "string" && ["1/8", "3/16", "1/4", "1/2"].includes(patch.delayDiv)) state.fx.delayDiv = patch.delayDiv;
    if (typeof patch.reverbMix === "number" && Number.isFinite(patch.reverbMix)) state.fx.reverbMix = clamp(patch.reverbMix, 0, 1);
    if (typeof patch.masterCutoffHz === "number" && Number.isFinite(patch.masterCutoffHz)) state.fx.masterCutoffHz = clamp(patch.masterCutoffHz, 180, 18000);
    if (typeof patch.masterHpfHz === "number" && Number.isFinite(patch.masterHpfHz)) state.fx.masterHpfHz = clamp(patch.masterHpfHz, 20, 300);
    if (typeof patch.masterEqLowDb === "number" && Number.isFinite(patch.masterEqLowDb)) state.fx.masterEqLowDb = clamp(patch.masterEqLowDb, -12, 12);
    if (typeof patch.masterEqHighDb === "number" && Number.isFinite(patch.masterEqHighDb)) state.fx.masterEqHighDb = clamp(patch.masterEqHighDb, -12, 12);
    if (typeof patch.timeSignature === "string" && TIME_SIG_STEPS[patch.timeSignature]) state.timeSignature = patch.timeSignature;
    if (typeof patch.lofi === "number" && Number.isFinite(patch.lofi)) state.fx.lofi = clamp(patch.lofi, 0, 1);
    if (typeof patch.sidechainAmount === "number" && Number.isFinite(patch.sidechainAmount)) state.fx.sidechainAmount = clamp(patch.sidechainAmount, 0, 1);
    if (typeof patch.limiterOn === "boolean") state.fx.limiterOn = patch.limiterOn;
    if (typeof patch.limiterThresholdDb === "number" && Number.isFinite(patch.limiterThresholdDb)) {
      state.fx.limiterThresholdDb = clamp(patch.limiterThresholdDb, -12, 0);
    }
    if (typeof patch.autoFill === "boolean") state.fx.autoFill = patch.autoFill;
    if (typeof patch.mode === "string" && (patch.mode === "analog" || patch.mode === "retro")) mode = patch.mode;
    isUserDirty = true;
    scheduleAutosave();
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

  function normalizeBassSteps(arr) {
    if (!Array.isArray(arr) || !arr.length) return [];
    return arr.slice(0, 64).map((v) => {
      if (v && typeof v === "object") {
        const semi = typeof v.semi === "number" && v.semi >= 0 ? clamp(Math.round(v.semi), 0, 24) : -1;
        if (semi < 0) return -1;
        return {
          semi,
          dur: clamp(Number(v.dur ?? 1), 0.25, 16),
          accent: !!v.accent,
          slide: !!v.slide,
          ...(typeof v.vel === "number" ? { vel: clamp(v.vel, 0.15, 1.0) } : {}),
        };
      }
      return (typeof v === "number" && v >= 0) ? clamp(Math.round(v), 0, 24) : -1;
    });
  }

  function applyDrumsPatch(drumsObj) {
    if (!drumsObj || typeof drumsObj !== "object") return;
    const spb = getStepsPerBar();
    const norm = normalizeDrums(drumsObj, spb);
    for (const k of DRUM_ROW_KEYS) {
      if (drumsObj[k] !== undefined) state.drums[k] = norm[k];
    }
    state.drumVelocities = extractDrumVelocities(drumsObj, state.drumVelocities, spb);
  }

  function remixPattern(patch = {}) {
    pushUndo();
    if (patch.section !== undefined && patch.section !== null) {
      return setSectionPattern(patch.section, patch);
    }
    if (typeof patch.timeSignature === "string" && TIME_SIG_STEPS[patch.timeSignature]) {
      state.timeSignature = patch.timeSignature;
    }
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
    if (patch.padRhythm === null || typeof patch.padRhythm === "string") {
      state.padRhythm = patch.padRhythm && patch.padRhythm.trim() ? patch.padRhythm.trim() : null;
    }
    if (typeof patch.padInversion === "number" && Number.isFinite(patch.padInversion)) {
      state.padInversion = clamp(Math.round(patch.padInversion), 0, 3);
    }
    if (typeof patch.padVoicing === "string" && VALID_PAD_VOICINGS.includes(patch.padVoicing)) {
      state.padVoicing = patch.padVoicing;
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
    if (typeof patch.arpGate === "number" && Number.isFinite(patch.arpGate)) state.arpGate = clamp(patch.arpGate, 0.15, 1.5);
    if (typeof patch.arpOctaves === "number" && Number.isFinite(patch.arpOctaves)) state.arpOctaves = clamp(Math.round(patch.arpOctaves), 1, 3);
    if (typeof patch.arpDirection === "string" && VALID_ARP_DIRECTIONS.includes(patch.arpDirection)) state.arpDirection = patch.arpDirection;
    if (Array.isArray(patch.bassSteps) && patch.bassSteps.length >= 4) {
      state.bassSteps = normalizeBassSteps(patch.bassSteps);
    }
    if (patch.bassBars && typeof patch.bassBars === "object") {
      if (!state.bassBars) state.bassBars = {};
      for (const [bKey, bArr] of Object.entries(patch.bassBars)) {
        const bIdx = clamp(Math.round(Number(bKey)), 0, state.bars - 1);
        if (bArr === null) delete state.bassBars[bIdx];
        else if (Array.isArray(bArr)) state.bassBars[bIdx] = normalizeBassSteps(bArr);
      }
    }
    if (patch.drums && typeof patch.drums === "object") {
      applyDrumsPatch(patch.drums);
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
      state.leadPhrase = state.leadPhrase.map((n) => ({ ...n, midi: clamp(n.midi + semi, 28, 96) }));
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
    const spb = getStepsPerBar();
    const out = [];
    for (const raw of notes) {
      if (!raw || typeof raw !== "object") continue;
      const bar = clamp(Math.round((raw.bar ?? 0) + barOffset), 0, maxBars - 1);
      // Support fractional sub-steps (e.g. 0.5 = 1/32 note, 0.333 / 0.667 = triplets!)
      const step = Number(clamp(Number(raw.step ?? 0), 0, spb - 0.01).toFixed(4));
      const midi = typeof raw.note === "string"
        ? clamp(noteToMidi(raw.note), 28, 96)
        : clamp(Math.round(raw.midi ?? 69), 28, 96);
      const dur = Number(clamp(Number(raw.dur ?? 4), 0.25, 256).toFixed(3));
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
    { color: "#a78bfa", inst: "supersaw",      name: "Supersaw" },
    { color: "#34d399", inst: "trance_pluck",  name: "Pluck" },
    { color: "#fb7185", inst: "guitar_dist",   name: "Guitar 2" },
    { color: "#38bdf8", inst: "alto_sax",      name: "Sax" },
    { color: "#f97316", inst: "brass_section", name: "Brass" },
    { color: "#84cc16", inst: "acid_303",      name: "Acid 303" },
    { color: "#e879f9", inst: "choir_aahs",    name: "Choir" },
    { color: "#facc15", inst: "cello",         name: "Cello" },
  ];
  let customSeq = 1;

  function addTrack({ name, instrument, notes = [] } = {}) {
    if (!Array.isArray(state.customTracks)) state.customTracks = [];
    if (state.customTracks.length >= MAX_CUSTOM_TRACKS) {
      throw new Error(`Maximum ${MAX_CUSTOM_TRACKS} extra tracks (${MAX_CUSTOM_TRACKS + 5} tracks total) reached.`);
    }
    const slot = CUSTOM_PALETTE[state.customTracks.length % CUSTOM_PALETTE.length];
    const id = `track_${customSeq++}`;
    const inst = (typeof instrument === "string" && (INST_BY_ID.has(instrument) || customSamples.has(instrument)))
      ? instrument
      : slot.inst;
    const label = (typeof name === "string" && name.trim()) ? name.trim().slice(0, 18) : slot.name;
    const parsedNotes = normalizeLeadNotes(notes, 0, state.bars);

    pushUndo();
    state.customTracks.push({ id, name: label, color: slot.color, instrument: inst, notes: parsedNotes });
    state.tracks[id] = normalizeTrackProps(id, {
      volume: 0.72,
      pan: state.customTracks.length % 2 === 1 ? 0.16 : -0.16,
      cutoffHz: 4800,
      reverb: 0.45,
      delay: 0.36,
      instrument: inst,
    });
    state.clips[id] = new Array(state.bars).fill(true);
    trackPeaks[id] = 0;
    if (ctx) {
      createStripNode(id, 82);
      ensureInstrumentLoaded(inst);
      applyAllAudioParams(false);
    }
    notify();
    return { id, name: label, color: slot.color, instrument: inst, noteCount: parsedNotes.length };
  }

  function removeTrack(trackId) {
    const idx = (state.customTracks || []).findIndex((t) => t.id === trackId);
    if (idx < 0) return false;
    pushUndo();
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

  function toggleCustomNote(trackId, barIdx, stepIdx, midi, dur = 4, vel = 0.76) {
    const ct = (state.customTracks || []).find((t) => t.id === trackId);
    if (!ct) return toggleLeadNote(barIdx, stepIdx, midi, dur, vel);
    pushUndo();
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    const s = clamp(Math.round(stepIdx), 0, 15);
    const m = clamp(Math.round(midi), 28, 96);
    const existIdx = ct.notes.findIndex((n) => n.bar === b && n.step === s && n.midi === m);
    if (existIdx >= 0) {
      ct.notes.splice(existIdx, 1);
    } else {
      // Polyphonic! Keep other pitches on the same step so chords & harmonies work!
      ct.notes.push({ bar: b, step: s, midi: m, dur: clamp(Number(dur), 0.25, 256), vel: clamp(vel, 0.15, 1.0) });
      ct.notes.sort((a, c) => (a.bar - c.bar) || (a.step - c.step) || (a.midi - c.midi));
      playPreviewNote(m, trackId, 0.70);
    }
    notify();
    return ct.notes;
  }

  function clearCustomBar(trackId, barIdx) {
    const ct = (state.customTracks || []).find((t) => t.id === trackId);
    if (!ct) return clearLeadBar(barIdx);
    pushUndo();
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    ct.notes = ct.notes.filter((n) => n.bar !== b);
    notify();
  }

  function setSongTitle(title) {
    const clean = String(title || "").trim().slice(0, 48) || "Untitled Song";
    if (state.songTitle === clean) return clean;
    state.songTitle = clean;
    scheduleAutosave();
    notify();
    return clean;
  }

  function newSong({ bars = 8, bpm = 100, title } = {}) {
    pushUndo();
    const b = clamp(Math.round(bars), 4, MAX_BARS);
    stop(true);
    loopSection = null;
    for (const ct of [...(state.customTracks || [])]) {
      const idx = state.customTracks.findIndex((t) => t.id === ct.id);
      if (idx >= 0) state.customTracks.splice(idx, 1);
      delete state.tracks[ct.id];
      delete state.clips[ct.id];
      delete trackPeaks[ct.id];
      if (strips[ct.id]) { try { strips[ct.id].fader.disconnect(); } catch {} delete strips[ct.id]; }
    }
    state.automations = [];
    state.transitions = [];
    const emptyClips = {
      drums: new Array(b).fill(true),
      bass:  new Array(b).fill(true),
      pads:  new Array(b).fill(false),
      arp:   new Array(b).fill(true),
      lead:  new Array(b).fill(true),
    };
    return composeSong({
      title: typeof title === "string" && title.trim() ? title.trim().slice(0, 48) : "Untitled Song",
      bpm,
      bars: b,
      sectionSplitBar: 0,
      chords: new Array(b).fill("Dm7"),
      drums: normalizeDrums({}),
      bassSteps: new Array(16).fill(-1),
      arpStyle: "off",
      arpDiv: 2,
      arpPattern: new Array(8).fill(-1),
      leadPhrase: [],
      clearLead: true,
      clips: emptyClips,
      automations: [],
      transitions: [],
      _skipUndo: true,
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
    if (!spec._skipUndo) pushUndo();
    const newBars = clamp(Math.round(spec.bars ?? (Array.isArray(spec.chords) ? spec.chords.length : 8)), 4, MAX_BARS);
    state.bars = newBars;
    state.sectionSplitBar = typeof spec.sectionSplitBar === "number"
      ? clamp(Math.round(spec.sectionSplitBar), 0, newBars - 1)
      : (newBars > 8 ? 8 : 0);
    state.sections = buildDefaultSections(newBars, state.sectionSplitBar);

    if (typeof spec.title === "string" && spec.title.trim()) state.songTitle = spec.title.trim().slice(0, 48);
    if (typeof spec.bpm === "number" && Number.isFinite(spec.bpm)) state.bpm = Math.round(clamp(spec.bpm, 65, 200));
    if (typeof spec.swing === "number" && Number.isFinite(spec.swing)) state.swing = clamp(spec.swing, 0, 0.3);
    if (typeof spec.timeSignature === "string" && TIME_SIG_STEPS[spec.timeSignature]) state.timeSignature = spec.timeSignature;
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
      applyDrumsPatch(spec.drums);
    }
    if (spec.drumRows && typeof spec.drumRows === "object") {
      for (const [r, cfg] of Object.entries(spec.drumRows)) {
        if (DRUM_ROW_KEYS.includes(r)) state.drumRows[r] = normalizeDrumRow(r, { ...getDrumRowCfg(r), ...cfg });
      }
    }
    if (Array.isArray(spec.automations)) {
      state.automations = spec.automations.map((a) => {
        const target = validateAutomationTarget(a.target);
        const curve = VALID_AUTOMATION_CURVES.has(a.curve) ? a.curve : "smooth";
        const sb = clamp(Number(a.startBar ?? 0), 0, state.bars);
        const rawEnd = a.endBar ?? (curve === "step" ? sb : Math.min(state.bars, sb + 4));
        const eb = curve === "step" ? clamp(Number(rawEnd), sb, state.bars) : clamp(Number(rawEnd), Math.min(state.bars, sb + 0.0625), state.bars);
        const fromVal = target === "master.bpm" ? clamp(Number(a.from ?? state.bpm), 65, 200) : Number(a.from ?? 600);
        const toVal = target === "master.bpm" ? clamp(Number(a.to ?? fromVal), 65, 200) : Number(a.to ?? 14500);
        return { target, startBar: sb, endBar: eb, from: fromVal, to: toVal, curve };
      });
    }
    if (Array.isArray(spec.transitions)) {
      state.transitions = spec.transitions.map((t) => ({ ...t }));
    }
    if (Array.isArray(spec.bassSteps) && spec.bassSteps.length >= 4) {
      state.bassSteps = normalizeBassSteps(spec.bassSteps);
    }
    if (spec.bassBars && typeof spec.bassBars === "object") {
      state.bassBars = {};
      for (const [bKey, bArr] of Object.entries(spec.bassBars)) {
        const bIdx = clamp(Math.round(Number(bKey)), 0, newBars - 1);
        if (Array.isArray(bArr)) state.bassBars[bIdx] = normalizeBassSteps(bArr);
      }
    }
    if (spec.padRhythm === null || typeof spec.padRhythm === "string") {
      state.padRhythm = spec.padRhythm && spec.padRhythm.trim() ? spec.padRhythm.trim() : null;
    }
    if (typeof spec.padInversion === "number") state.padInversion = clamp(Math.round(spec.padInversion), 0, 3);
    if (typeof spec.padVoicing === "string" && VALID_PAD_VOICINGS.includes(spec.padVoicing)) state.padVoicing = spec.padVoicing;
    if (typeof spec.arpStyle === "string" && ARP_STYLES[spec.arpStyle]) {
      state.arpStyle = spec.arpStyle;
      state.arpDiv = ARP_STYLES[spec.arpStyle].div;
      state.arpPattern = [...ARP_STYLES[spec.arpStyle].pattern];
    }
    if (Array.isArray(spec.arpPattern) && spec.arpPattern.length >= 4) {
      state.arpPattern = spec.arpPattern.slice(0, 16).map((v) => (v < 0 ? -1 : clamp(Math.round(v), 0, 4)));
      if (typeof spec.arpDiv === "number") state.arpDiv = clamp(Math.round(spec.arpDiv), 1, 4);
    }
    if (typeof spec.arpGate === "number") state.arpGate = clamp(spec.arpGate, 0.15, 1.5);
    if (typeof spec.arpOctaves === "number") state.arpOctaves = clamp(Math.round(spec.arpOctaves), 1, 3);
    if (typeof spec.arpDirection === "string" && VALID_ARP_DIRECTIONS.includes(spec.arpDirection)) state.arpDirection = spec.arpDirection;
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
        } else if (INST_BY_ID.has(instId) || customSamples.has(instId)) {
          state.tracks[trId].instrument = instId;
        }
      }
    }
    if (ctx) loadActiveSamples();
    // Agent-composed songs default autoFill OFF unless explicitly requested via spec.autoFill or spec.fx.autoFill
    state.fx.autoFill = typeof spec.fx?.autoFill === "boolean"
      ? spec.fx.autoFill
      : (typeof spec.autoFill === "boolean" ? spec.autoFill : false);
    if (spec.fx && typeof spec.fx === "object") {
      for (const k of ["gatedReverb", "chorus", "tapeWarmth", "delayMix", "delayFeedback", "reverbMix", "masterCutoffHz", "lofi", "sidechainAmount"]) {
        if (typeof spec.fx[k] === "number" && Number.isFinite(spec.fx[k])) {
          state.fx[k] = k === "masterCutoffHz" ? clamp(spec.fx[k], 180, 18000) : clamp(spec.fx[k], 0, 1);
        }
      }
      if (typeof spec.fx.delayDiv === "string" && ["1/8", "3/16", "1/4", "1/2"].includes(spec.fx.delayDiv)) {
        state.fx.delayDiv = spec.fx.delayDiv;
      }
      if (typeof spec.fx.limiterOn === "boolean") state.fx.limiterOn = spec.fx.limiterOn;
      if (typeof spec.fx.limiterThresholdDb === "number" && Number.isFinite(spec.fx.limiterThresholdDb)) {
        state.fx.limiterThresholdDb = clamp(spec.fx.limiterThresholdDb, -12, 0);
      }
      if (typeof spec.fx.autoFill === "boolean") state.fx.autoFill = spec.fx.autoFill;
      if (typeof spec.fx.masterHpfHz === "number" && Number.isFinite(spec.fx.masterHpfHz)) state.fx.masterHpfHz = clamp(spec.fx.masterHpfHz, 20, 300);
      if (typeof spec.fx.masterEqLowDb === "number" && Number.isFinite(spec.fx.masterEqLowDb)) state.fx.masterEqLowDb = clamp(spec.fx.masterEqLowDb, -12, 12);
      if (typeof spec.fx.masterEqHighDb === "number" && Number.isFinite(spec.fx.masterEqHighDb)) state.fx.masterEqHighDb = clamp(spec.fx.masterEqHighDb, -12, 12);
    }

    currentStep128 = currentStep128 % (newBars * getStepsPerBar());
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

    // Update section markers (with optional per-section drums/bassSteps/arp overrides!)
    pushUndo();
    const keepSections = state.sections.filter((s) => s.startBar < baseLen);
    const secName = (typeof spec.name === "string" && spec.name.trim())
      ? spec.name.trim().slice(0, 14)
      : (SECTION_LETTERS[keepSections.length] || `P${keepSections.length + 1}`);
    const newSec = { name: secName, startBar: baseLen, bars: addLen };
    if (spec.drums && typeof spec.drums === "object") {
      const spb = getStepsPerBar();
      newSec.drums = normalizeDrums({ ...state.drums, ...spec.drums }, spb);
      const secVels = extractDrumVelocities(spec.drums, {}, spb);
      if (Object.keys(secVels).length) newSec.drumVelocities = secVels;
    } else if (typeof spec.drumIntensity === "string") {
      const base = normalizeDrums(state.drums, getStepsPerBar());
      if (spec.drumIntensity === "minimal") {
        base.kick = "x.......x......."; base.snare = "........x......."; base.hat = "..o...o...o...o."; base.clap = "................";
      } else if (spec.drumIntensity === "standard") {
        base.kick = "x...x...x...x..."; base.snare = "....x.......x..."; base.hat = "x.o.x.o.x.o.x.O.";
      } else if (spec.drumIntensity === "driving") {
        base.kick = "x...x...x..xx..."; base.snare = "....x.......x..."; base.hat = "x.oxx.Oxx.oxx.Ox"; base.clap = "....o.......x...";
      }
      newSec.drums = base;
    }
    if (Array.isArray(spec.bassSteps) && spec.bassSteps.length >= 4) {
      newSec.bassSteps = normalizeBassSteps(spec.bassSteps);
    }
    if (typeof spec.arpStyle === "string" && ARP_STYLES[spec.arpStyle]) {
      newSec.arpStyle = spec.arpStyle;
      newSec.arpDiv = ARP_STYLES[spec.arpStyle].div;
      newSec.arpPattern = [...ARP_STYLES[spec.arpStyle].pattern];
    }
    if (Array.isArray(spec.arpPattern) && spec.arpPattern.length >= 4) {
      newSec.arpPattern = spec.arpPattern.slice(0, 16).map((v) => (v < 0 ? -1 : clamp(Math.round(v), 0, 4)));
      if (typeof spec.arpDiv === "number") newSec.arpDiv = clamp(Math.round(spec.arpDiv), 1, 4);
    }
    if (typeof spec.transition === "string" && ["riser", "impact", "downlifter", "snare_roll", "reverse_crash", "tape_stop"].includes(spec.transition)) {
      if (!Array.isArray(state.transitions)) state.transitions = [];
      state.transitions = state.transitions.filter((t) => !(t.bar === baseLen && t.type === spec.transition));
      state.transitions.push({ bar: baseLen, type: spec.transition, durationBars: spec.transition === "riser" ? 2 : 1, intensity: 0.80 });
    }
    keepSections.push(newSec);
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
      const stepDur = 60 / clamp(state.bpm, 65, 200) / 4;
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

  async function auditionInstrument(instId, trackId = "lead") {
    ensureContext();
    if (trackId === "drums") {
      await Promise.race([ensureDrumKitLoaded(instId), new Promise((r) => setTimeout(r, 700))]);
      const prevKit = state.tracks.drums.instrument;
      state.tracks.drums.instrument = instId;
      const now = ctx.currentTime + 0.01;
      if (instId === "jungle_break") {
        // Mini 172 BPM Jungle break preview: kick -> crack snare -> ghost -> 1/32 pitched snare roll!
        triggerKick(now, 0.90);
        triggerHat(now, 0.34, false);
        triggerSnare(now + 0.17, 0.88, 1.0);
        triggerSnare(now + 0.30, 0.42, 1.04);
        triggerKick(now + 0.43, 0.86);
        triggerSnare(now + 0.56, 0.84, 1.0);
        triggerSnare(now + 0.65, 0.86, 1.24);
      } else if (instId === "techno_rumble") {
        // Mini Berlin Techno rumble kick + crisp open 909 hat!
        triggerKick(now, 0.94);
        triggerHat(now + 0.22, 0.42, true);
        triggerKick(now + 0.44, 0.94);
      } else {
        triggerKick(now, 0.88);
        triggerSnare(now + 0.17, 0.82);
      }
      state.tracks.drums.instrument = prevKit;
      return;
    }
    await Promise.race([ensureInstrumentLoaded(instId), new Promise((r) => setTimeout(r, 1200))]);
    // Audition through a clean full-bandwidth bus directly into masterIn so dark track filters/chorus never hide the true sample!
    const cleanBus = { input: masterIn };
    const now = ctx.currentTime + 0.01;
    const role = trackId === "bass" ? "bass" : trackId === "pads" ? "pads" : "lead";
    if (instId === "supersaw") {
      [57, 64, 69, 72].forEach((m) => playInstrumentVoice(cleanBus, "supersaw", m, now, 0.72, 0.85, "pads"));
      return;
    }
    if (instId === "trance_pluck") {
      [57, 64, 69, 72].forEach((m, i) => playInstrumentVoice(cleanBus, "trance_pluck", m, now + i * 0.11, 0.22, 0.88, "lead"));
      return;
    }
    if (instId === "acid_303") {
      [33, 33, 45, 40].forEach((m, i) => playInstrumentVoice(cleanBus, "acid_303", m, now + i * 0.12, 0.16, i === 2 ? 0.95 : 0.72, "bass"));
      return;
    }
    if (instId === "reese_bass" || instId === "sub_808") {
      playInstrumentVoice(cleanBus, instId, 38, now, 0.40, 0.90, "bass");
      playInstrumentVoice(cleanBus, instId, 33, now + 0.36, 0.55, 0.92, "bass");
      return;
    }
    if (instId === "guitar_dist" || instId === "guitar_overdrive") {
      // Audition a true summed power chord (D2-A2-D3) through a tube amp + 4x12 cab so intermodulation roars!
      if (!tubeAmpCurve) tubeAmpCurve = makeTubeAmpCurve(7.2, 4096);
      const isDist = instId === "guitar_dist";
      const sumIn = ctx.createGain();
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 115;
      const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 840; mid.gain.value = isDist ? 4.8 : 3.0;
      const pre = ctx.createGain(); pre.gain.value = isDist ? 11.5 : 4.6;
      const shp = ctx.createWaveShaper(); shp.curve = tubeAmpCurve; shp.oversample = "4x";
      const cab = ctx.createBiquadFilter(); cab.type = "lowpass"; cab.frequency.value = isDist ? 3950 : 4900; cab.Q.value = 1.15;
      const out = ctx.createGain(); out.gain.value = isDist ? 0.50 : 0.62;
      sumIn.connect(hp); hp.connect(mid); mid.connect(pre); pre.connect(shp); shp.connect(cab); cab.connect(out); out.connect(masterIn);
      const ampBus = { input: sumIn, fader: out };
      [38, 45, 50].forEach((m, idx) => {
        playInstrumentVoice(ampBus, "guitar_clean", m, now + idx * 0.014, 0.95, 0.92, "lead");
      });
      setTimeout(() => {
        for (const n of [sumIn, hp, mid, pre, shp, cab, out]) { try { n.disconnect(); } catch {} }
      }, 2200);
      return;
    }
    if (/^(guitar_|harp|banjo|koto)/.test(instId)) {
      // Play an unmistakable, crisp 4-string chord strum (D3-A3-D4-F4)
      const strumNotes = [50, 57, 62, 65];
      strumNotes.forEach((m, idx) => {
        playInstrumentVoice(cleanBus, instId, m, now + idx * 0.028, 0.85, 0.88 - idx * 0.05, "lead");
      });
      return;
    }
    const midi = role === "bass" ? 45 : (state.scaleRoot || 50) + 12;
    if (mode === "retro") {
      playChipVoice(cleanBus, midi, now, 0.45, 0.72, role === "bass" ? "triangle" : "square");
    } else {
      playInstrumentVoice(cleanBus, instId, midi, now, role === "pads" ? 0.90 : 0.65, 0.85, role);
    }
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
    pushUndo();
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.clips[trackId][b] = !state.clips[trackId][b];
    notify();
    return state.clips[trackId][b];
  }

  function resolveSectionRef(secRef) {
    const secs = state.sections || buildDefaultSections(state.bars, state.sectionSplitBar);
    if (typeof secRef === "number" && Number.isFinite(secRef)) {
      return secs[clamp(Math.round(secRef), 0, secs.length - 1)] || secs[0];
    }
    if (typeof secRef === "string") {
      const q = secRef.trim().toLowerCase();
      const found = secs.find((s) => s.name.toLowerCase() === q || `part ${s.name}`.toLowerCase() === q);
      if (found) return found;
    }
    return secs[0];
  }

  function setSectionPattern(secRef, patch = {}) {
    pushUndo();
    const sec = resolveSectionRef(secRef);
    if (!sec) return null;
    if (patch.resetToGlobal === true) {
      delete sec.drums;
      delete sec.bassSteps;
      delete sec.arpPattern;
      delete sec.arpDiv;
      delete sec.arpStyle;
      delete sec.bpm;
      delete sec.autoFill;
      if (ctx) syncTempoAudioParams(getBpmAt(displayStep128 / 16), ctx.currentTime, 0.03);
      notify();
      return { section: sec.name, reset: true };
    }
    if (patch.copyFromSection !== undefined) {
      const src = resolveSectionRef(patch.copyFromSection);
      if (src) {
        sec.drums = normalizeDrums(src.drums || state.drums);
        sec.bassSteps = [...(src.bassSteps || state.bassSteps)];
        sec.arpPattern = [...(src.arpPattern || state.arpPattern)];
        sec.arpDiv = src.arpDiv || state.arpDiv || 2;
        sec.arpStyle = src.arpStyle || state.arpStyle;
        if (typeof src.bpm === "number") sec.bpm = src.bpm;
        if (typeof src.autoFill === "boolean") sec.autoFill = src.autoFill;
      }
    }
    if (patch.autoFill === null) {
      delete sec.autoFill;
    } else if (typeof patch.autoFill === "boolean") {
      sec.autoFill = patch.autoFill;
    }
    if (patch.bpm === null) {
      delete sec.bpm;
      if (ctx) syncTempoAudioParams(getBpmAt(displayStep128 / 16), ctx.currentTime, 0.03);
    } else if (typeof patch.bpm === "number" && Number.isFinite(patch.bpm)) {
      sec.bpm = Number(clamp(patch.bpm, 65, 200).toFixed(2));
      if (ctx) syncTempoAudioParams(getBpmAt(displayStep128 / 16), ctx.currentTime, 0.03);
    }
    if (patch.drums && typeof patch.drums === "object") {
      const spb = getStepsPerBar();
      const base = normalizeDrums(sec.drums || state.drums, spb);
      const norm = normalizeDrums(patch.drums, spb);
      for (const k of DRUM_ROW_KEYS) {
        if (patch.drums[k] !== undefined) base[k] = norm[k];
      }
      sec.drums = base;
      const vels = extractDrumVelocities(patch.drums, sec.drumVelocities || {}, spb);
      if (Object.keys(vels).length) sec.drumVelocities = vels;
    }
    if (typeof patch.drumIntensity === "string") {
      const base = normalizeDrums(sec.drums || state.drums);
      if (patch.drumIntensity === "minimal") {
        base.kick = "x.......x......."; base.snare = "........x......."; base.hat = "..o...o...o...o."; base.clap = "................";
      } else if (patch.drumIntensity === "standard") {
        base.kick = "x...x...x...x..."; base.snare = "....x.......x..."; base.hat = "x.o.x.o.x.o.x.O.";
      } else if (patch.drumIntensity === "driving") {
        base.kick = "x...x...x..xx..."; base.snare = "....x.......x..."; base.hat = "x.oxx.Oxx.oxx.Ox"; base.clap = "....o.......x...";
      }
      sec.drums = base;
    }
    if (Array.isArray(patch.bassSteps) && patch.bassSteps.length >= 4) {
      sec.bassSteps = normalizeBassSteps(patch.bassSteps);
    }
    if (typeof patch.arpStyle === "string" && ARP_STYLES[patch.arpStyle]) {
      sec.arpStyle = patch.arpStyle;
      sec.arpDiv = ARP_STYLES[patch.arpStyle].div;
      sec.arpPattern = [...ARP_STYLES[patch.arpStyle].pattern];
    }
    if (Array.isArray(patch.arpPattern) && patch.arpPattern.length >= 4) {
      sec.arpPattern = patch.arpPattern.slice(0, 16).map((v) => (v < 0 ? -1 : clamp(Math.round(v), 0, 4)));
      if (typeof patch.arpDiv === "number") sec.arpDiv = clamp(Math.round(patch.arpDiv), 1, 4);
    }
    if (Array.isArray(patch.chords) && patch.chords.length >= 1) {
      for (let i = 0; i < sec.bars; i++) {
        state.chords[sec.startBar + i] = String(patch.chords[i % patch.chords.length]).trim();
      }
      parsedChords = state.chords.map((c) => parseChordSymbol(c));
    }
    notify();
    return {
      section: sec.name,
      startBar: sec.startBar,
      bars: sec.bars,
      autoFill: typeof sec.autoFill === "boolean" ? sec.autoFill : null,
      hasCustomDrums: !!sec.drums,
      hasCustomBass: !!sec.bassSteps,
      hasCustomArp: !!sec.arpPattern,
    };
  }

  function toggleDrumStep(row, stepIdx, barIdx = null, cycleVelocity = true) {
    if (!DRUM_ROW_KEYS.includes(row)) return;
    pushUndo();
    const i = clamp(Math.round(stepIdx), 0, 15);
    let targetDrums = state.drums;
    if (typeof barIdx === "number" && (state.sections?.length || 0) > 1) {
      const sec = getSectionForBar(barIdx);
      if (sec) {
        if (!sec.drums) sec.drums = normalizeDrums(state.drums);
        targetDrums = sec.drums;
      }
    }
    const cur = (targetDrums[row] || "................").padEnd(16, ".");
    const prev = cur[i];
    let ch = "x";
    if (cycleVelocity) {
      if (row === "hat") ch = prev === "." ? "x" : prev === "x" ? "O" : prev === "O" ? "o" : prev === "o" ? "r" : ".";
      else ch = prev === "." ? "x" : prev === "x" ? "o" : prev === "o" ? "r" : ".";
    } else {
      ch = prev === "." ? "x" : ".";
    }
    targetDrums[row] = cur.slice(0, i) + ch + cur.slice(i + 1);
    const vel = drumStepVel(ch);
    if (vel > 0 && !playing) {
      ensureContext();
      const now = ctx.currentTime + 0.005;
      if (row === "kick") triggerKick(now, 0.85 * vel);
      else if (row === "snare") triggerSnare(now, 0.82 * vel);
      else if (row === "clap") triggerClap(now, 0.78 * vel);
      else if (row === "hat") triggerHat(now, 0.34 * vel, ch === "O");
      else if (row === "crash") triggerCrash(now, 0.68 * vel);
      else triggerTom(now, 165, 0.72 * vel);
    }
    notify();
    return targetDrums[row];
  }

  function setBassStep(stepIdx, semitoneOffset, barIdx = null) {
    pushUndo();
    const i = clamp(Math.round(stepIdx), 0, 15);
    let targetBass = state.bassSteps;
    if (typeof barIdx === "number" && (state.sections?.length || 0) > 1) {
      const sec = getSectionForBar(barIdx);
      if (sec) {
        if (!Array.isArray(sec.bassSteps)) sec.bassSteps = [...state.bassSteps];
        targetBass = sec.bassSteps;
      }
    }
    if (!Array.isArray(targetBass) || targetBass.length < 16) {
      targetBass = new Array(16).fill(-1);
      if (typeof barIdx === "number" && (state.sections?.length || 0) > 1) {
        const sec = getSectionForBar(barIdx);
        if (sec) sec.bassSteps = targetBass;
      } else {
        state.bassSteps = targetBass;
      }
    }
    if (semitoneOffset === undefined) {
      const cycle = [-1, 0, 7, 12];
      const cur = targetBass[i];
      targetBass[i] = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
    } else {
      targetBass[i] = semitoneOffset < 0 ? -1 : clamp(Math.round(semitoneOffset), 0, 24);
    }
    if (targetBass[i] >= 0 && !playing) {
      const ch = parsedChords[typeof barIdx === "number" ? clamp(barIdx, 0, parsedChords.length - 1) : 0] || parseChordSymbol("Dm7");
      playPreviewNote(ch.bass + targetBass[i], "bass", 0.65);
    }
    notify();
    return [...targetBass];
  }

  function setArpStep(stepIdx, degree, barIdx = null) {
    pushUndo();
    let targetArp = state.arpPattern;
    if (typeof barIdx === "number" && (state.sections?.length || 0) > 1) {
      const sec = getSectionForBar(barIdx);
      if (sec) {
        if (!Array.isArray(sec.arpPattern)) {
          sec.arpPattern = [...state.arpPattern];
          sec.arpDiv = state.arpDiv || 2;
        }
        targetArp = sec.arpPattern;
      }
    }
    const len = targetArp?.length || 8;
    const i = clamp(Math.round(stepIdx), 0, len - 1);
    if (degree === undefined) {
      const cycle = [-1, 0, 1, 2, 3, 4];
      const cur = targetArp[i] ?? -1;
      targetArp[i] = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
    } else {
      targetArp[i] = degree < 0 ? -1 : clamp(Math.round(degree), 0, 4);
    }
    if (targetArp[i] >= 0 && !playing) {
      const ch = parsedChords[typeof barIdx === "number" ? clamp(barIdx, 0, parsedChords.length - 1) : 0] || parseChordSymbol("Dm7");
      playPreviewNote(ch.arp[targetArp[i] % ch.arp.length], "arp", 0.62);
    }
    notify();
    return [...targetArp];
  }

  function toggleLeadNote(barIdx, stepIdx, midi, dur = 4, vel = 0.76) {
    pushUndo();
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    const s = clamp(Math.round(stepIdx), 0, 15);
    const m = clamp(Math.round(midi), 28, 96);
    const existIdx = state.leadPhrase.findIndex((n) => n.bar === b && n.step === s && n.midi === m);
    if (existIdx >= 0) {
      state.leadPhrase.splice(existIdx, 1);
    } else {
      // Polyphonic! Allow stacking multiple pitches on the same step for chords & harmonies!
      state.leadPhrase.push({ bar: b, step: s, midi: m, dur: clamp(Number(dur), 0.25, 256), vel: clamp(vel, 0.15, 1.0) });
      state.leadPhrase.sort((a, c) => (a.bar - c.bar) || (a.step - c.step) || (a.midi - c.midi));
      playPreviewNote(m, "lead", 0.68);
    }
    notify();
    return state.leadPhrase;
  }

  function clearLeadBar(barIdx) {
    pushUndo();
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.leadPhrase = state.leadPhrase.filter((n) => n.bar !== b);
    notify();
  }

  function setBarChord(barIdx, chordSymbol) {
    pushUndo();
    const b = clamp(Math.round(barIdx), 0, state.bars - 1);
    state.chords[b] = String(chordSymbol || "Dm7").trim();
    if (state.clips.pads) state.clips.pads[b] = true;
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    notify();
    return [...state.chords];
  }

  // --- Automation, Transitions, Copy/Duplicate, Live Recording, Loop, Undo/Redo, Save/Load ---
  function setAutomation({ mode: editMode = "add", target, startBar = 0, endBar, from, to, curve = "smooth", automations } = {}) {
    if (!Array.isArray(state.automations)) state.automations = [];
    if (editMode === "clear") {
      const cleanTarget = target ? validateAutomationTarget(target) : null;
      pushUndo();
      state.automations = cleanTarget ? state.automations.filter((a) => a.target !== cleanTarget) : [];
      applyAllAudioParams(false);
      notify();
      return [...state.automations];
    }
    const norm = (raw) => {
      const cleanTarget = validateAutomationTarget(raw.target);
      const cleanCurve = VALID_AUTOMATION_CURVES.has(raw.curve) ? raw.curve : "smooth";
      const sb = clamp(Number(raw.startBar ?? 0), 0, state.bars);
      const defaultEnd = cleanCurve === "step" ? sb : Math.min(state.bars, sb + 4);
      const rawEb = raw.endBar !== undefined ? Number(raw.endBar) : defaultEnd;
      const eb = cleanCurve === "step"
        ? clamp(rawEb, sb, state.bars)
        : clamp(rawEb, Math.min(state.bars, sb + 0.0625), state.bars);
      const isBpm = cleanTarget === "master.bpm";
      const fromVal = isBpm ? clamp(Number(raw.from ?? state.bpm ?? 100), 65, 200) : Number(raw.from ?? 600);
      const toVal = isBpm ? clamp(Number(raw.to ?? fromVal), 65, 200) : Number(raw.to ?? 14500);
      return {
        target: cleanTarget,
        startBar: sb,
        endBar: eb,
        from: fromVal,
        to: toVal,
        curve: cleanCurve,
      };
    };
    if (Array.isArray(automations) && automations.length > 0) {
      const normalized = automations.map(norm);
      pushUndo();
      if (editMode === "replace") {
        state.automations = normalized;
      } else {
        state.automations.push(...normalized);
      }
    } else if (editMode === "replace" && Array.isArray(automations)) {
      pushUndo();
      state.automations = [];
    } else if (target) {
      const entry = norm({ target, startBar, endBar, from, to, curve });
      pushUndo();
      if (editMode === "replace") {
        state.automations = state.automations.filter((a) => a.target !== entry.target);
      }
      state.automations.push(entry);
    } else {
      throw new Error("Automation target is required.");
    }
    if (ctx) syncTempoAudioParams(getBpmAt(displayStep128 / 16), ctx.currentTime, 0.03);
    notify();
    return [...state.automations];
  }

  function setTransition({ mode: editMode = "add", bar = 8, type = "riser", durationBars, intensity = 0.80, transitions } = {}) {
    pushUndo();
    if (!Array.isArray(state.transitions)) state.transitions = [];
    const VALID = new Set(["riser", "impact", "downlifter", "snare_roll", "reverse_crash", "tape_stop"]);
    if (editMode === "clear") {
      state.transitions = typeof bar === "number" && !Number.isNaN(bar) && arguments[0]?.bar !== undefined
        ? state.transitions.filter((t) => t.bar !== clamp(Math.round(bar), 0, state.bars - 1))
        : [];
      notify();
      return [...state.transitions];
    }
    const norm = (raw) => ({
      bar: clamp(Math.round(raw.bar ?? 8), 0, state.bars - 1),
      type: VALID.has(raw.type) ? raw.type : "riser",
      durationBars: clamp(Number(raw.durationBars ?? (raw.type === "riser" ? 2 : 1)), 0.5, 4),
      intensity: clamp(Number(raw.intensity ?? 0.80), 0.2, 1.0),
    });
    if (Array.isArray(transitions) && transitions.length > 0) {
      const normalized = transitions.map(norm);
      if (editMode === "replace") {
        state.transitions = normalized;
      } else {
        state.transitions.push(...normalized);
        state.transitions.sort((a, b) => a.bar - b.bar);
      }
    } else if (editMode === "replace" && Array.isArray(transitions)) {
      state.transitions = [];
    } else {
      const entry = norm({ bar, type, durationBars, intensity });
      state.transitions = state.transitions.filter((t) => !(t.bar === entry.bar && t.type === entry.type));
      state.transitions.push(entry);
      state.transitions.sort((a, b) => a.bar - b.bar);
    }
    notify();
    return [...state.transitions];
  }

  function copyBar(trackId, fromBar, toBar) {
    pushUndo();
    const src = clamp(Math.round(fromBar), 0, state.bars - 1);
    const dst = clamp(Math.round(toBar), 0, state.bars - 1);
    if (src === dst) return false;
    if (trackId === "pads") {
      state.chords[dst] = state.chords[src];
      parsedChords = state.chords.map((c) => parseChordSymbol(c));
    } else if (trackId === "lead") {
      const notes = state.leadPhrase.filter((n) => n.bar === src).map((n) => ({ ...n, bar: dst }));
      state.leadPhrase = [...state.leadPhrase.filter((n) => n.bar !== dst), ...notes].sort((a, b) => (a.bar - b.bar) || (a.step - b.step));
    } else {
      const ct = (state.customTracks || []).find((t) => t.id === trackId);
      if (ct) {
        const notes = ct.notes.filter((n) => n.bar === src).map((n) => ({ ...n, bar: dst }));
        ct.notes = [...ct.notes.filter((n) => n.bar !== dst), ...notes].sort((a, b) => (a.bar - b.bar) || (a.step - b.step));
      }
    }
    if (state.clips[trackId]) state.clips[trackId][dst] = state.clips[trackId][src];
    notify();
    return true;
  }

  function duplicateSection(secRef) {
    const src = resolveSectionRef(secRef);
    if (!src) throw new Error("Section not found.");
    if (state.bars + src.bars > MAX_BARS) throw new Error(`Cannot exceed ${MAX_BARS} bars.`);
    pushUndo();
    const prevBars = state.bars;
    const len = src.bars;
    const nextName = SECTION_LETTERS[state.sections.length] || `P${state.sections.length + 1}`;
    const newSec = {
      name: nextName,
      startBar: prevBars,
      bars: len,
      ...(src.drums ? { drums: normalizeDrums(src.drums) } : {}),
      ...(src.bassSteps ? { bassSteps: [...src.bassSteps] } : {}),
      ...(src.arpPattern ? { arpPattern: [...src.arpPattern], arpDiv: src.arpDiv || state.arpDiv || 2, arpStyle: src.arpStyle || state.arpStyle } : {}),
      ...(typeof src.bpm === "number" ? { bpm: src.bpm } : {}),
    };
    state.bars = prevBars + len;
    state.chords = [...state.chords, ...state.chords.slice(src.startBar, src.startBar + len)];
    parsedChords = state.chords.map((c) => parseChordSymbol(c));
    state.sections.push(newSec);
    state.sectionSplitBar = state.sections[1]?.startBar || 0;
    for (const id of Object.keys(state.clips)) {
      const slice = (state.clips[id] || []).slice(src.startBar, src.startBar + len);
      while (slice.length < len) slice.push(true);
      state.clips[id] = [...(state.clips[id] || []), ...slice];
    }
    const leadCopy = state.leadPhrase
      .filter((n) => n.bar >= src.startBar && n.bar < src.startBar + len)
      .map((n) => ({ ...n, bar: prevBars + (n.bar - src.startBar) }));
    state.leadPhrase = [...state.leadPhrase, ...leadCopy].sort((a, b) => (a.bar - b.bar) || (a.step - b.step));
    for (const ct of state.customTracks || []) {
      const ctCopy = ct.notes
        .filter((n) => n.bar >= src.startBar && n.bar < src.startBar + len)
        .map((n) => ({ ...n, bar: prevBars + (n.bar - src.startBar) }));
      ct.notes = [...ct.notes, ...ctCopy].sort((a, b) => (a.bar - b.bar) || (a.step - b.step));
    }
    notify();
    return getSnapshot();
  }

  function setLoopSection(secIdx) {
    if (secIdx === null || secIdx === undefined || secIdx === false || secIdx < 0) {
      loopSection = null;
    } else {
      const maxIdx = Math.max(0, (state.sections?.length || 1) - 1);
      loopSection = clamp(Math.round(secIdx), 0, maxIdx);
      const sec = state.sections[loopSection];
      if (sec) seekBar(sec.startBar);
    }
    notify();
    return loopSection;
  }

  function setRecording(on) {
    recording = !!on;
    notify();
    return recording;
  }

  function setMetronome(on) {
    metronome = !!on;
    notify();
    return metronome;
  }

  function recordLiveNote(midi, trackId = "lead", dur = 4) {
    const trId = trackId === "drums" ? "lead" : trackId;
    playPreviewNote(midi, trId, 0.82);
    if (!recording || !playing) return null;
    const bar = Math.floor(displayStep128 / 16) % state.bars;
    const step = displayStep128 % 16;
    const m = clamp(Math.round(midi), 28, 96);
    pushUndo();
    const ct = trId !== "lead" ? (state.customTracks || []).find((t) => t.id === trId) : null;
    const list = ct ? ct.notes : state.leadPhrase;
    if (!list.some((n) => n.bar === bar && n.step === step && n.midi === m)) {
      list.push({ bar, step, midi: m, dur, vel: 0.82 });
      list.sort((a, b) => (a.bar - b.bar) || (a.step - b.step) || (a.midi - b.midi));
    }
    notify();
    return { track: ct ? ct.id : "lead", bar, step, midi: m, note: midiToName(m) };
  }

  function undo() {
    if (!undoStack.length) return false;
    redoStack.push(cloneStateObj(state));
    const prev = undoStack.pop();
    restoreStateObj(prev, mode);
    scheduleAutosave();
    return true;
  }

  function redo() {
    if (!redoStack.length) return false;
    undoStack.push(cloneStateObj(state));
    const next = redoStack.pop();
    restoreStateObj(next, mode);
    scheduleAutosave();
    return true;
  }

  function exportProjectJson() {
    return JSON.stringify({
      format: "fxlab-music-project-v1",
      savedAt: new Date().toISOString(),
      mode,
      state: cloneStateObj(state),
    }, null, 2);
  }

  function importProjectJson(raw) {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    const nextState = obj?.state || obj;
    if (!nextState || !Array.isArray(nextState.chords) || !nextState.tracks) {
      throw new Error("Invalid Music Lab project JSON.");
    }
    pushUndo();
    restoreStateObj(nextState, obj?.mode || mode);
    scheduleAutosave();
    return getSnapshot();
  }

  function listProjectSlots() {
    try {
      const map = JSON.parse(localStorage.getItem(SLOTS_KEY) || "{}");
      return Object.entries(map).map(([name, item]) => ({
        name,
        savedAt: item.savedAt,
        bars: item.state?.bars || 8,
        bpm: item.state?.bpm || 100,
      })).sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || ""));
    } catch { return []; }
  }

  function saveProjectSlot(name) {
    const clean = String(name || "").trim().slice(0, 32) || `Track ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    const map = JSON.parse(localStorage.getItem(SLOTS_KEY) || "{}");
    map[clean] = { savedAt: new Date().toISOString(), mode, state: cloneStateObj(state) };
    localStorage.setItem(SLOTS_KEY, JSON.stringify(map));
    return { name: clean, slots: listProjectSlots() };
  }

  function loadProjectSlot(name) {
    const map = JSON.parse(localStorage.getItem(SLOTS_KEY) || "{}");
    const entry = map[name];
    if (!entry?.state) throw new Error(`Saved project "${name}" not found.`);
    pushUndo();
    restoreStateObj(entry.state, entry.mode || "analog");
    return getSnapshot();
  }

  function deleteProjectSlot(name) {
    const map = JSON.parse(localStorage.getItem(SLOTS_KEY) || "{}");
    delete map[name];
    localStorage.setItem(SLOTS_KEY, JSON.stringify(map));
    return listProjectSlots();
  }

  function hasAutosave() {
    try { return !!localStorage.getItem(AUTOSAVE_KEY); } catch { return false; }
  }

  function restoreAutosave() {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return false;
      const obj = JSON.parse(raw);
      if (!obj?.state?.chords) return false;
      restoreStateObj(obj.state, obj.mode || "analog");
      return true;
    } catch { return false; }
  }

  function auditionChord(barIdx) {
    ensureContext();
    const ch = parsedChords[clamp(Math.round(barIdx), 0, parsedChords.length - 1)] || parsedChords[0];
    for (const m of ch.pad.slice(0, 4)) playPreviewNote(m, "pads", 0.45);
  }

  function getSnapshot() {
    const spb = getStepsPerBar();
    const loopSeconds = Number(computeLoopSeconds().toFixed(2));
    const currentBpm = Number(getBpmAt(displayStep128 / spb).toFixed(2));
    const tempoMap = buildTempoMap();
    return {
      presetId: state.id,
      songTitle: state.songTitle || "Untitled Song",
      stepId: state.stepId,
      worldId: state.worldId,
      irId: state.irId,
      playing,
      recording,
      metronome,
      loopSection,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      mode,
      bpm: state.bpm,
      currentBpm,
      tempoMap,
      swing: state.swing,
      timeSignature: state.timeSignature || "4/4",
      stepsPerBar: spb,
      bars: state.bars,
      maxBars: MAX_BARS,
      sectionSplitBar: state.sectionSplitBar || 0,
      sections: (state.sections || buildDefaultSections(state.bars, state.sectionSplitBar)).map((s) => ({
        name: s.name,
        startBar: s.startBar,
        bars: s.bars,
        ...(typeof s.bpm === "number" ? { bpm: s.bpm } : {}),
        hasCustomDrums: !!s.drums,
        hasCustomBass: !!s.bassSteps,
        hasCustomArp: !!s.arpPattern,
        ...(s.drums ? { drums: { ...s.drums } } : {}),
        ...(s.bassSteps ? { bassSteps: [...s.bassSteps] } : {}),
        ...(s.arpPattern ? { arpPattern: [...s.arpPattern], arpDiv: s.arpDiv || 2, arpStyle: s.arpStyle } : {}),
      })),
      automations: (state.automations || []).map((a) => ({ ...a })),
      transitions: (state.transitions || []).map((t) => ({ ...t })),
      loopSeconds,
      currentBar: Math.floor(displayStep128 / spb) + 1,
      currentStep: (displayStep128 % spb) + 1,
      currentChord: state.chords[Math.floor(displayStep128 / spb) % state.chords.length],
      chords: [...state.chords],
      padRhythm: state.padRhythm || null,
      padInversion: state.padInversion || 0,
      padVoicing: state.padVoicing || "close",
      arpStyle: state.arpStyle,
      arpDiv: state.arpDiv,
      arpPattern: [...state.arpPattern],
      arpGate: state.arpGate ?? 0.72,
      arpOctaves: state.arpOctaves ?? 1,
      arpDirection: state.arpDirection || "pattern",
      clips: Object.fromEntries(Object.entries(state.clips).map(([k, v]) => [k, [...v]])),
      drums: { ...state.drums },
      drumVelocities: { ...(state.drumVelocities || {}) },
      drumRows: Object.fromEntries(DRUM_ROW_KEYS.map((k) => [k, { ...getDrumRowCfg(k) }])),
      bassSteps: [...state.bassSteps],
      bassBars: { ...(state.bassBars || {}) },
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

  const METER_BANDS = [
    ["sub",    20,    60],
    ["bass",   60,    250],
    ["lowmid", 250,   1000],
    ["mid",    1000,  4000],
    ["high",   4000,  12000],
  ];

  function toDb(lin) {
    return lin <= 1e-5 ? -100 : Number((20 * Math.log10(lin)).toFixed(2));
  }

  function powerToDb(pow) {
    return pow <= 1e-10 ? -100 : Number((10 * Math.log10(pow)).toFixed(2));
  }

  function createMeterBucket() {
    const bands = {};
    for (const [name] of METER_BANDS) bands[name] = { powSum: 0, frames: 0, maxDb: -100 };
    return {
      peakL: 0, peakR: 0,
      sumSqL: 0, sumSqR: 0, sumLR: 0,
      kSumSqL: 0, kSumSqR: 0,
      samples: 0,
      clipCount: 0, clipCountL: 0, clipCountR: 0,
      frames: 0,
      bands,
    };
  }

  function sampleMeterInto(bucket) {
    if (!meterAnalyserL || !meterAnalyserR || !ctx) return;
    meterAnalyserL.getFloatTimeDomainData(meterWaveL);
    meterAnalyserR.getFloatTimeDomainData(meterWaveR);
    meterAnalyserL.getFloatFrequencyData(meterFreqL);
    meterAnalyserR.getFloatFrequencyData(meterFreqR);
    if (meterKAnalyserL && meterKAnalyserR) {
      meterKAnalyserL.getFloatTimeDomainData(meterKWaveL);
      meterKAnalyserR.getFloatTimeDomainData(meterKWaveR);
    }

    let pL = 0, pR = 0, sqL = 0, sqR = 0, lr = 0;
    let kSqL = 0, kSqR = 0;
    let clipsL = 0, clipsR = 0, clipsAny = 0;
    const len = meterWaveL.length;
    for (let i = 0; i < len; i++) {
      const l = meterWaveL[i];
      const r = meterWaveR[i];
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > pL) pL = al;
      if (ar > pR) pR = ar;
      sqL += l * l;
      sqR += r * r;
      lr += l * r;
      const cl = al >= 0.99;
      const cr = ar >= 0.99;
      if (cl) clipsL++;
      if (cr) clipsR++;
      if (cl || cr) clipsAny++;
      if (meterKAnalyserL) {
        const kl = meterKWaveL[i];
        const kr = meterKWaveR[i];
        kSqL += kl * kl;
        kSqR += kr * kr;
      }
    }
    if (pL > bucket.peakL) bucket.peakL = pL;
    if (pR > bucket.peakR) bucket.peakR = pR;
    bucket.sumSqL += sqL;
    bucket.sumSqR += sqR;
    bucket.sumLR += lr;
    bucket.kSumSqL += kSqL;
    bucket.kSumSqR += kSqR;
    bucket.samples += len;
    bucket.clipCount += clipsAny;
    bucket.clipCountL += clipsL;
    bucket.clipCountR += clipsR;
    bucket.frames++;

    const binHz = ctx.sampleRate / meterAnalyserL.fftSize;
    const maxBin = meterFreqL.length - 1;
    for (const [name, lo, hi] of METER_BANDS) {
      const b0 = Math.max(1, Math.floor(lo / binHz));
      const b1 = Math.min(maxBin, Math.ceil(hi / binHz));
      let powSum = 0;
      let count = 0;
      let bMax = -100;
      for (let b = b0; b <= b1; b++) {
        const dbL = Number.isFinite(meterFreqL[b]) ? Math.max(-100, meterFreqL[b]) : -100;
        const dbR = Number.isFinite(meterFreqR[b]) ? Math.max(-100, meterFreqR[b]) : -100;
        const hiDb = Math.max(dbL, dbR);
        if (hiDb > bMax) bMax = hiDb;
        powSum += 0.5 * (Math.pow(10, dbL / 10) + Math.pow(10, dbR / 10));
        count++;
      }
      const avgPow = count > 0 ? powSum / count : 0;
      const dst = bucket.bands[name];
      dst.powSum += avgPow;
      dst.frames++;
      if (bMax > dst.maxDb) dst.maxDb = bMax;
    }
  }

  function finalizeMeterBucket(bucket) {
    const n = Math.max(1, bucket.samples);
    const rmsL = Math.sqrt(bucket.sumSqL / n);
    const rmsR = Math.sqrt(bucket.sumSqR / n);
    const rms = Math.sqrt(0.5 * (bucket.sumSqL + bucket.sumSqR) / n);
    const peak = Math.max(bucket.peakL, bucket.peakR);
    // ITU-R BS.1770-4 short-term K-weighted loudness: -0.691 + 10*log10(mean(L_k^2) + mean(R_k^2))
    const kMeanPow = (bucket.kSumSqL + bucket.kSumSqR) / n;
    const lufs = kMeanPow <= 1e-10 ? -100 : Number((-0.691 + 10 * Math.log10(kMeanPow)).toFixed(2));
    const corrDen = Math.sqrt(bucket.sumSqL * bucket.sumSqR);
    const stereoCorrelation = corrDen <= 1e-12 ? 0 : Number(clamp(bucket.sumLR / corrDen, -1, 1).toFixed(3));
    const bands = {};
    for (const [name] of METER_BANDS) {
      const b = bucket.bands[name];
      bands[name] = {
        avgDb: b.frames > 0 ? powerToDb(b.powSum / b.frames) : -100,
        maxDb: Number(Math.max(-100, b.maxDb).toFixed(2)),
      };
    }
    return {
      peakDb: toDb(peak),
      peakDbL: toDb(bucket.peakL),
      peakDbR: toDb(bucket.peakR),
      rmsDb: toDb(rms),
      rmsDbL: toDb(rmsL),
      rmsDbR: toDb(rmsR),
      lufs,
      stereoCorrelation,
      clipCount: bucket.clipCount,
      clipCountL: bucket.clipCountL,
      clipCountR: bucket.clipCountR,
      frames: bucket.frames,
      bands,
    };
  }

  async function getMeter({ fromBar, toBar, durationMs } = {}) {
    ensureContext();
    const isPerBar = typeof fromBar === "number" || typeof toBar === "number";
    const limOn = state.fx?.limiterOn !== false;
    const limThresh = Number((state.fx?.limiterThresholdDb ?? -1.0).toFixed(2));
    if (!isPerBar) {
      const total = createMeterBucket();
      const winMs = typeof durationMs === "number" && durationMs > 0 ? clamp(durationMs, 40, 10000) : 0;
      if (winMs > 0) {
        const tEnd = performance.now() + winMs;
        while (performance.now() < tEnd) {
          sampleMeterInto(total);
          await new Promise((r) => setTimeout(r, 25));
        }
      } else {
        sampleMeterInto(total);
      }
      const res = finalizeMeterBucket(total);
      return {
        mode: winMs > 0 ? "window" : "instant",
        playing,
        currentBar: Math.floor(displayStep128 / 16) + 1,
        currentBpm: Number(getBpmAt(displayStep128 / 16).toFixed(2)),
        sampleRate: ctx.sampleRate,
        fftSize: meterAnalyserL.fftSize,
        softLimiter: limOn,
        limiterOn: limOn,
        limiterThresholdDb: limThresh,
        ...res,
      };
    }

    const maxBar = Math.max(0, (state.bars || 8) - 1);
    const b0 = clamp(Math.round(fromBar ?? 0), 0, maxBar);
    const b1 = clamp(Math.round(toBar ?? Math.min(maxBar, b0 + 3)), b0, maxBar);
    const barCount = b1 - b0 + 1;
    const measureSec = computeStepsSeconds(b0 * 16, barCount * 16);

    const wasPlaying = playing;
    const prevLoopSec = loopSection;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});

    // Temporarily disable section loop so we traverse [b0..b1] cleanly
    if (loopSection !== null) loopSection = null;
    seekBar(b0);
    if (!wasPlaying) start();

    const overall = createMeterBucket();
    const byBar = new Map();
    for (let b = b0; b <= b1; b++) byBar.set(b, createMeterBucket());

    const tStart = performance.now();
    const totalMs = measureSec * 1000;
    while (performance.now() - tStart < totalMs) {
      const curBar0 = clamp(Math.floor(displayStep128 / 16), b0, b1);
      sampleMeterInto(overall);
      const bb = byBar.get(curBar0);
      if (bb) sampleMeterInto(bb);
      await new Promise((r) => setTimeout(r, 28));
    }

    if (!wasPlaying) stop(false);
    loopSection = prevLoopSec;
    notify();

    const overallRes = finalizeMeterBucket(overall);
    const barsOut = [];
    for (let b = b0; b <= b1; b++) {
      const fin = finalizeMeterBucket(byBar.get(b));
      barsOut.push({
        bar: b,
        barNumber: b + 1,
        chord: state.chords[b % state.chords.length] || "—",
        bpm: Number(getBpmAt(b).toFixed(2)),
        ...fin,
      });
    }
    return {
      mode: "perBar",
      fromBar: b0,
      toBar: b1,
      durationSeconds: Number(measureSec.toFixed(2)),
      sampleRate: ctx.sampleRate,
      fftSize: meterAnalyserL.fftSize,
      softLimiter: limOn,
      limiterOn: limOn,
      limiterThresholdDb: limThresh,
      ...overallRes,
      bars: barsOut,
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

  // --- Custom Audio Sample Import (chromatic playback via WAV/OGG/MP3 URL, dataUrl, or ArrayBuffer!) ---
  async function importSample({ id, name, url, dataUrl, arrayBuffer, baseNote = "C4" } = {}) {
    ensureContext();
    let rawBuf = arrayBuffer || null;
    if (!rawBuf && typeof dataUrl === "string" && dataUrl.startsWith("data:")) {
      const comma = dataUrl.indexOf(",");
      if (comma < 0) throw new Error("Invalid dataUrl format.");
      const bin = atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      rawBuf = bytes.buffer;
    } else if (!rawBuf && typeof url === "string" && url.trim()) {
      const resp = await fetch(url.trim());
      if (!resp.ok) throw new Error(`Failed to fetch sample URL (${resp.status})`);
      rawBuf = await resp.arrayBuffer();
    }
    if (!rawBuf) throw new Error("Provide url, dataUrl, or arrayBuffer to import a sample.");
    const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
    const cleanId = String(id || name || `custom_${customSamples.size + 1}`)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || `custom_${customSamples.size + 1}`;
    const label = String(name || cleanId).trim().slice(0, 36);
    const baseMidi = clamp(noteToMidi(baseNote), 24, 96);
    const meta = {
      id: cleanId,
      label,
      group: "Custom Samples",
      cat: "custom",
      baseNote: midiToName(baseMidi),
      baseMidi,
      durationSeconds: Number(decoded.duration.toFixed(2)),
      sampleRate: decoded.sampleRate,
    };
    sampleBuffers.set(cleanId, [{ midi: baseMidi, buffer: decoded }]);
    loadedInstIds.add(cleanId);
    customSamples.set(cleanId, meta);
    notify();
    return meta;
  }

  function listCustomSamples() {
    return [...customSamples.values()];
  }

  // --- Fast OfflineAudioContext Full-Song & Bar-Range Renderer (bit-exact tempo map, DSP, synths & samples!) ---
  function _scheduleOfflineSong(loops = 1, tailSeconds = 2.0, startBar = 0, endBar = null) {
    ensureContext();
    const spb = getStepsPerBar();
    const b0 = clamp(Math.round(startBar || 0), 0, Math.max(0, (state.bars || 8) - 1));
    const b1 = endBar !== null && endBar !== undefined
      ? clamp(Math.round(endBar), b0, Math.max(0, (state.bars || 8) - 1))
      : Math.max(0, (state.bars || 8) - 1);
    const loopCount = clamp(Math.round(loops || 1), 1, 4);
    const barTimes = [];
    let t = 0.02;
    syncTempoAudioParams(getBpmAt(b0), 0, 0.004);
    for (let lp = 0; lp < loopCount; lp++) {
      for (let b = b0; b <= b1; b++) {
        const barStart = t;
        for (let s = 0; s < spb; s++) {
          const stepIdx = b * spb + s;
          const stepBpm = getBpmAt(stepIdx / spb);
          const stepDur = 60 / stepBpm / 4;
          const isOdd = (s % 2) === 1;
          const swingOffset = isOdd ? stepDur * clamp(state.swing || 0, 0, 0.3) * 0.65 : 0;
          scheduleStep(stepIdx, t + swingOffset);
          t += stepDur;
        }
        if (lp === 0) barTimes.push({ bar: b, startSec: barStart, endSec: t });
      }
    }
    const endT = t + Math.max(0.25, tailSeconds);
    if (masterAutoGain && tailSeconds >= 0.4) {
      masterAutoGain.gain.setValueAtTime(1.0, Math.max(0.05, endT - 0.14));
      masterAutoGain.gain.linearRampToValueAtTime(0.0001, endT);
    }
    return { musicSeconds: t - 0.02, totalSeconds: endT, barTimes };
  }

  // Fast radix-2 FFT + BS.1770-4 K-weighted offline PCM analyzer ("Agent Ears" for music_analyze!)
  function fftRadix2(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
        const ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len;
      const wlenRe = Math.cos(ang);
      const wlenIm = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let wRe = 1, wIm = 0;
        const half = len >> 1;
        for (let j = 0; j < half; j++) {
          const uRe = re[i + j], uIm = im[i + j];
          const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
          const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
          re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
          re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
          const nwRe = wRe * wlenRe - wIm * wlenIm;
          wIm = wRe * wlenIm + wIm * wlenRe;
          wRe = nwRe;
        }
      }
    }
  }

  function makeBiquadCoeffs(type, fc, sr, gainDb = 0, q = 0.7071) {
    const w0 = 2 * Math.PI * fc / sr;
    const cosW = Math.cos(w0), sinW = Math.sin(w0);
    const alpha = sinW / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === "highpass") {
      b0 = (1 + cosW) / 2; b1 = -(1 + cosW); b2 = (1 + cosW) / 2;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
    } else {
      const A = Math.pow(10, gainDb / 40);
      const sqA = Math.sqrt(A);
      b0 = A * ((A + 1) + (A - 1) * cosW + 2 * sqA * alpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      b2 = A * ((A + 1) + (A - 1) * cosW - 2 * sqA * alpha);
      a0 = (A + 1) - (A - 1) * cosW + 2 * sqA * alpha;
      a1 = 2 * ((A - 1) - (A + 1) * cosW);
      a2 = (A + 1) - (A - 1) * cosW - 2 * sqA * alpha;
    }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  function analyzePcmSlice(left, right, startIdx, endIdx, sr) {
    const s0 = clamp(Math.floor(startIdx), 0, left.length);
    const s1 = clamp(Math.ceil(endIdx), s0, left.length);
    const len = Math.max(1, s1 - s0);
    let peakL = 0, peakR = 0, sumSqL = 0, sumSqR = 0, sumLR = 0;
    let clipL = 0, clipR = 0, clipAny = 0;
    let kSumSqL = 0, kSumSqR = 0;

    // Cascaded ITU-R BS.1770-4 K-weighting (Stage 1: +4dB highshelf @ 1682 Hz, Stage 2: HPF @ 38 Hz)
    const c1 = makeBiquadCoeffs("highshelf", 1681.97, sr, 4.0, 0.7071);
    const c2 = makeBiquadCoeffs("highpass", 38.14, sr, 0, 0.5);
    let l1x1 = 0, l1x2 = 0, l1y1 = 0, l1y2 = 0, l2x1 = 0, l2x2 = 0, l2y1 = 0, l2y2 = 0;
    let r1x1 = 0, r1x2 = 0, r1y1 = 0, r1y2 = 0, r2x1 = 0, r2x2 = 0, r2y1 = 0, r2y2 = 0;

    for (let i = s0; i < s1; i++) {
      const l = left[i], r = right[i];
      const al = Math.abs(l), ar = Math.abs(r);
      if (al > peakL) peakL = al;
      if (ar > peakR) peakR = ar;
      sumSqL += l * l; sumSqR += r * r; sumLR += l * r;
      const cl = al >= 0.99, cr = ar >= 0.99;
      if (cl) clipL++; if (cr) clipR++; if (cl || cr) clipAny++;

      const ly1 = c1.b0 * l + c1.b1 * l1x1 + c1.b2 * l1x2 - c1.a1 * l1y1 - c1.a2 * l1y2;
      l1x2 = l1x1; l1x1 = l; l1y2 = l1y1; l1y1 = ly1;
      const ly2 = c2.b0 * ly1 + c2.b1 * l2x1 + c2.b2 * l2x2 - c2.a1 * l2y1 - c2.a2 * l2y2;
      l2x2 = l2x1; l2x1 = ly1; l2y2 = l2y1; l2y1 = ly2;
      kSumSqL += ly2 * ly2;

      const ry1 = c1.b0 * r + c1.b1 * r1x1 + c1.b2 * r1x2 - c1.a1 * r1y1 - c1.a2 * r1y2;
      r1x2 = r1x1; r1x1 = r; r1y2 = r1y1; r1y1 = ry1;
      const ry2 = c2.b0 * ry1 + c2.b1 * r2x1 + c2.b2 * r2x2 - c2.a1 * r2y1 - c2.a2 * r2y2;
      r2x2 = r2x1; r2x1 = ry1; r2y2 = r2y1; r2y1 = ry2;
      kSumSqR += ry2 * ry2;
    }

    // 5-band Hann-windowed 2048-pt FFT spectrum
    const fftN = 2048;
    const halfN = fftN >> 1;
    const binHz = sr / fftN;
    const re = new Float64Array(fftN);
    const im = new Float64Array(fftN);
    const bandAcc = {};
    for (const [name] of METER_BANDS) bandAcc[name] = { powSum: 0, frames: 0, maxDb: -100 };
    const hop = Math.max(fftN, Math.floor(len / 24));
    let frames = 0;
    for (let pos = s0; pos < s1; pos += hop) {
      if (pos + fftN > s1 && frames > 0) break;
      for (let j = 0; j < fftN; j++) {
        const idx = pos + j;
        const win = 0.5 * (1 - Math.cos((2 * Math.PI * j) / (fftN - 1)));
        const sample = idx < s1 ? 0.5 * (left[idx] + right[idx]) : 0;
        re[j] = sample * win;
        im[j] = 0;
      }
      fftRadix2(re, im);
      const scale = 2 / (fftN * 0.5);
      for (const [name, lo, hi] of METER_BANDS) {
        const b0 = Math.max(1, Math.floor(lo / binHz));
        const b1 = Math.min(halfN - 1, Math.ceil(hi / binHz));
        let pSum = 0, cnt = 0, bMax = -100;
        for (let b = b0; b <= b1; b++) {
          const mag = Math.hypot(re[b], im[b]) * scale;
          const db = mag <= 1e-5 ? -100 : 20 * Math.log10(mag);
          if (db > bMax) bMax = db;
          pSum += mag * mag;
          cnt++;
        }
        const dst = bandAcc[name];
        dst.powSum += cnt > 0 ? pSum / cnt : 0;
        dst.frames++;
        if (bMax > dst.maxDb) dst.maxDb = bMax;
      }
      frames++;
    }

    const bands = {};
    for (const [name] of METER_BANDS) {
      const b = bandAcc[name];
      bands[name] = {
        avgDb: b.frames > 0 ? powerToDb(b.powSum / b.frames) : -100,
        maxDb: Number(Math.max(-100, b.maxDb).toFixed(2)),
      };
    }
    const rmsL = Math.sqrt(sumSqL / len);
    const rmsR = Math.sqrt(sumSqR / len);
    const rms = Math.sqrt(0.5 * (sumSqL + sumSqR) / len);
    const kMeanPow = (kSumSqL + kSumSqR) / len;
    const lufs = kMeanPow <= 1e-10 ? -100 : Number((-0.691 + 10 * Math.log10(kMeanPow)).toFixed(2));
    const corrDen = Math.sqrt(sumSqL * sumSqR);
    const stereoCorrelation = corrDen <= 1e-12 ? 0 : Number(clamp(sumLR / corrDen, -1, 1).toFixed(3));
    return {
      peakDb: toDb(Math.max(peakL, peakR)),
      peakDbL: toDb(peakL),
      peakDbR: toDb(peakR),
      rmsDb: toDb(rms),
      rmsDbL: toDb(rmsL),
      rmsDbR: toDb(rmsR),
      lufs,
      stereoCorrelation,
      clipCount: clipAny,
      clipCountL: clipL,
      clipCountR: clipR,
      bands,
    };
  }

  async function renderOfflineSlice(stateObj, b0, b1, tailSec = 0.6, sr = 32000) {
    const OfflineAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineAC) throw new Error("OfflineAudioContext is not supported in this browser.");
    const spb = TIME_SIG_STEPS[stateObj.timeSignature] || 16;
    const barCount = b1 - b0 + 1;
    const musicSec = computeStepsSeconds(b0 * spb, barCount * spb);
    const totalFrames = Math.max(2048, Math.ceil((musicSec + tailSec + 0.05) * sr));
    const offlineCtx = new OfflineAC(2, totalFrames, sr);
    const offEng = createMusicEngine({
      _offlineCtx: offlineCtx,
      _preloadedSamples: sampleBuffers,
      _preloadedDrums: drumBuffers,
      _initialState: stateObj,
      _initialMode: mode,
    });
    const sched = offEng._scheduleOfflineSong(1, tailSec, b0, b1);
    const audioBuffer = await offlineCtx.startRendering();
    const left = audioBuffer.getChannelData(0);
    const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
    return { left, right, sr: audioBuffer.sampleRate, barTimes: sched.barTimes, musicSeconds: sched.musicSeconds };
  }

  async function analyzeSong({ fromBar, toBar, perBar = true, perTrack = true, includeDrumRows = false } = {}) {
    const t0 = performance.now();
    ensureContext();
    const loadTasks = [ensureDrumKitLoaded(state.tracks.drums?.instrument || "linndrum")];
    for (const [id, tr] of Object.entries(state.tracks)) {
      if (id !== "drums" && tr?.instrument && !customSamples.has(tr.instrument)) {
        loadTasks.push(ensureInstrumentLoaded(tr.instrument));
      }
    }
    await Promise.all(loadTasks);

    const maxBar = Math.max(0, (state.bars || 8) - 1);
    const b0 = clamp(Math.round(fromBar ?? 0), 0, maxBar);
    const b1 = clamp(Math.round(toBar ?? maxBar), b0, maxBar);
    const sr = 32000;

    // 1. Full Mix Offline Render
    const fullState = cloneStateObj(state);
    const fullRend = await renderOfflineSlice(fullState, b0, b1, 0.5, sr);
    const startSample = Math.floor(0.02 * sr);
    const endSample = Math.min(fullRend.left.length, Math.ceil((0.02 + fullRend.musicSeconds) * sr));
    const overall = analyzePcmSlice(fullRend.left, fullRend.right, startSample, endSample, sr);

    const barsOut = perBar ? fullRend.barTimes.map((bt) => {
      const bs0 = Math.floor(bt.startSec * sr);
      const bs1 = Math.min(fullRend.left.length, Math.ceil(bt.endSec * sr));
      return {
        bar: bt.bar,
        barNumber: bt.bar + 1,
        chord: state.chords[bt.bar % state.chords.length] || "—",
        bpm: Number(getBpmAt(bt.bar).toFixed(2)),
        autoFill: isAutoFillBar(bt.bar),
        ...analyzePcmSlice(fullRend.left, fullRend.right, bs0, bs1, sr),
      };
    }) : undefined;

    // 2. Per-Track Solo Offline Renders (parallel batches of 3, skipping muted/empty rows!)
    const tracksOut = {};
    if (perTrack) {
      const allTrackIds = [...TRACK_META.map((t) => t.id), ...(state.customTracks || []).map((t) => t.id)];
      const activeIds = [];
      for (const trId of allTrackIds) {
        const origTr = state.tracks[trId];
        if (!origTr || origTr.mute || origTr.volume <= 0.005) {
          tracksOut[trId] = { audible: false, peakDb: -100, rmsDb: -100, lufs: -100 };
        } else {
          activeIds.push(trId);
        }
      }
      for (let i = 0; i < activeIds.length; i += 3) {
        const batch = activeIds.slice(i, i + 3);
        await Promise.all(batch.map(async (trId) => {
          const soloState = cloneStateObj(state);
          for (const id of Object.keys(soloState.tracks)) {
            soloState.tracks[id].solo = (id === trId);
            soloState.tracks[id].mute = (id !== trId);
          }
          const rend = await renderOfflineSlice(soloState, b0, b1, 0.3, sr);
          const sEnd = Math.min(rend.left.length, Math.ceil((0.02 + rend.musicSeconds) * sr));
          tracksOut[trId] = { audible: true, ...analyzePcmSlice(rend.left, rend.right, startSample, sEnd, sr) };
        }));
      }
      if (includeDrumRows && !state.tracks.drums?.mute) {
        tracksOut.drumRows = {};
        const activeRows = [];
        for (const row of DRUM_ROW_KEYS) {
          const rc = getDrumRowCfg(row);
          let hasHits = false;
          for (let b = b0; b <= b1; b++) {
            const p = getPatternsForBar(b).drums?.[row] || "";
            if (/[xXoOrR]/.test(p) || ((row === "tom" || row === "snare") && isAutoFillBar(b))) {
              hasHits = true;
              break;
            }
          }
          if (!hasHits || rc.mute || rc.volume <= 0.005) {
            tracksOut.drumRows[row] = { audible: false, peakDb: -100, rmsDb: -100, lufs: -100 };
          } else {
            activeRows.push(row);
          }
        }
        for (let i = 0; i < activeRows.length; i += 3) {
          const batch = activeRows.slice(i, i + 3);
          await Promise.all(batch.map(async (row) => {
            const soloState = cloneStateObj(state);
            for (const id of Object.keys(soloState.tracks)) {
              soloState.tracks[id].solo = (id === "drums");
              soloState.tracks[id].mute = (id !== "drums");
            }
            for (const r of DRUM_ROW_KEYS) {
              soloState.drumRows[r].solo = (r === row);
              soloState.drumRows[r].mute = (r !== row);
            }
            const rend = await renderOfflineSlice(soloState, b0, b1, 0.25, sr);
            const sEnd = Math.min(rend.left.length, Math.ceil((0.02 + rend.musicSeconds) * sr));
            tracksOut.drumRows[row] = { audible: true, ...analyzePcmSlice(rend.left, rend.right, startSample, sEnd, sr) };
          }));
        }
      }
    }

    return {
      mode: "offlineAnalyze",
      fromBar: b0,
      toBar: b1,
      barsAnalyzed: b1 - b0 + 1,
      musicSeconds: Number(fullRend.musicSeconds.toFixed(2)),
      analyzeMs: Math.round(performance.now() - t0),
      sampleRate: sr,
      limiterOn: state.fx?.limiterOn !== false,
      limiterThresholdDb: Number((state.fx?.limiterThresholdDb ?? -1.0).toFixed(2)),
      autoFill: state.fx?.autoFill !== false,
      ...overall,
      ...(perBar ? { bars: barsOut } : {}),
      ...(perTrack ? { tracks: tracksOut } : {}),
    };
  }

  async function renderOfflineAudio({ loops = 1, tailSeconds = 2.0, sampleRate = 44100 } = {}) {
    ensureContext();
    const loadTasks = [ensureDrumKitLoaded(state.tracks.drums?.instrument || "linndrum")];
    for (const [id, tr] of Object.entries(state.tracks)) {
      if (id !== "drums" && tr?.instrument && !customSamples.has(tr.instrument)) {
        loadTasks.push(ensureInstrumentLoaded(tr.instrument));
      }
    }
    await Promise.all(loadTasks);

    const loopCount = clamp(Math.round(loops || 1), 1, 4);
    const tail = clamp(Number(tailSeconds ?? 2.0), 0.5, 6.0);
    const sr = clamp(Math.round(sampleRate || 44100), 22050, 48000);
    const musicSec = computeLoopSeconds() * loopCount;
    const totalSec = musicSec + tail + 0.05;
    const totalFrames = Math.max(1, Math.ceil(totalSec * sr));

    const OfflineAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineAC) throw new Error("OfflineAudioContext is not supported in this browser.");
    const offlineCtx = new OfflineAC(2, totalFrames, sr);
    const offEng = createMusicEngine({
      _offlineCtx: offlineCtx,
      _preloadedSamples: sampleBuffers,
      _preloadedDrums: drumBuffers,
      _initialState: cloneStateObj(state),
      _initialMode: mode,
    });
    offEng._scheduleOfflineSong(loopCount, tail);
    const audioBuffer = await offlineCtx.startRendering();
    const left = audioBuffer.getChannelData(0);
    const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < left.length; i++) {
      const l = left[i], r = right[i];
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > peak) peak = m;
      sumSq += 0.5 * (l * l + r * r);
    }
    const rms = Math.sqrt(sumSq / Math.max(1, left.length));
    return {
      audioBuffer,
      left,
      right,
      sampleRate: audioBuffer.sampleRate,
      durationSeconds: Number(audioBuffer.duration.toFixed(2)),
      musicSeconds: Number(musicSec.toFixed(2)),
      peakDb: toDb(peak),
      rmsDb: toDb(rms),
    };
  }

  return {
    ensureContext,
    start,
    stop,
    seekBar,
    togglePlay,
    loadPreset,
    setTrack,
    setDrumRow,
    setFx,
    setMode,
    setWorldIr,
    remixPattern,
    composeSong,
    extendSection,
    addSection,
    removeLastSection,
    duplicateSection,
    setSectionPattern,
    getPatternsForBar,
    setAutomation,
    setTransition,
    copyBar,
    setLoopSection,
    setRecording,
    setMetronome,
    recordLiveNote,
    undo,
    redo,
    exportProjectJson,
    importProjectJson,
    saveProjectSlot,
    loadProjectSlot,
    listProjectSlots,
    deleteProjectSlot,
    hasAutosave,
    restoreAutosave,
    setMelody,
    setArrangement,
    triggerFill,
    playJamNote,
    playPreviewNote,
    auditionTrack,
    auditionInstrument,
    setSongTitle,
    getAudioTap: () => { ensureContext(); return { ctx, tapNode: masterSoftLimiter || masterAutoGain }; },
    getMeter,
    analyzeSong,
    importSample,
    listCustomSamples,
    renderOfflineAudio,
    _scheduleOfflineSong,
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
    getBpmAt,
    buildTempoMap,
    getSnapshot,
    getTelemetry,
    get isPlaying() { return playing; },
    get mode() { return mode; },
    get state() { return state; },
  };
}
