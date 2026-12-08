// FX Lab #39 (Music Lab) — Unified 23-Tool AI Producer, Arranger, Analyzer & Quiz Suite.
// Powers THREE control paths with one canonical JSON Schema definition:
//   1. WebMCP (document.modelContext / navigator.modelContext via genaicode-browser.js exposeWebMcp)
//   2. In-Browser FX Lab Mascot (docs/src/assistant.js)
//   3. Claude in Chrome & scripts via window.FXLAB.music + accessible data-music-* DOM controls.

import { exposeWebMcp, webMcpSupported, argumentProblems } from "../../vendor/genaicode-browser.js";
import { MUSIC_PRESETS, TRACK_META, INSTRUMENTS, DRUM_KITS, DRUM_ROW_KEYS, CHORD_MOODS, ARP_STYLES } from "./presets.js?v=24";
import { exportOfflineAudio } from "./exporter.js?v=24";

const TRACK_IDS = TRACK_META.map((t) => t.id);
const INSTRUMENT_IDS = INSTRUMENTS.map((i) => i.id);
const DRUM_KIT_IDS = DRUM_KITS.map((k) => k.id);
const ALL_SOUND_IDS = [...INSTRUMENT_IDS, ...DRUM_KIT_IDS];
const PRESET_IDS = MUSIC_PRESETS.map((p) => p.id);
const MOOD_IDS = Object.keys(CHORD_MOODS);
const ARP_IDS = Object.keys(ARP_STYLES);
const IR_IDS = ["synth_city", "synth_hall", "synth_small_room", "synth_cave", "synth_canyon", "synth_open_field"];
const TRACK_REVERB_IRS = ["global", "small", "hall", "cave", ...IR_IDS];
const GROOVE_TEMPLATES = ["straight", "mpc16", "shuffle", "dilla", "pushed", "laidback"];
const TRANSITION_TYPES = ["riser", "impact", "downlifter", "snare_roll", "reverse_crash", "tape_stop"];
const FILTER_TYPES = ["lowpass", "highpass", "bandpass", "notch"];
const DRIVE_TYPES = ["auto", "clean", "crunch", "overdrive", "fuzz", "metal", "bitcrush"];
const LFO_RATES = ["off", "1/2", "1/4", "1/8", "1/16"];
const LFO_TARGETS = ["filter", "pan", "volume"];
const DELAY_DIVS = ["1/8", "3/16", "1/4", "1/2"];
const TRACK_DELAY_TIMES = ["global", "1/16", "1/8", "3/16", "1/4", "1/2"];
const TIME_SIGNATURES = ["4/4", "3/4", "5/4", "6/8", "7/8"];
const ARP_DIRECTIONS = ["pattern", "up", "down", "updown", "random"];
const PAD_VOICINGS = ["close", "open", "drop2", "spread"];

const LEAD_NOTE_SCHEMA = {
  type: "object",
  properties: {
    bar:  { type: "integer", minimum: 0, maximum: 127, description: "0-indexed bar number (0..127)." },
    step: { type: "number", minimum: 0, maximum: 19.99, description: "0-indexed 16th-note step inside the bar; supports fractional sub-steps for 1/32 notes (0.5) and triplets (0.333, 0.667)." },
    note: { type: "string", description: "Readable pitch name supporting sharps (#) and flats (b), e.g. 'E2', 'G#4', 'C#5', 'Ab4', 'F#3', 'Bb4' (range E1..C7)." },
    midi: { type: "integer", minimum: 28, maximum: 96, description: "Optional MIDI note number (28..96, E1..C7) if 'note' is omitted." },
    dur:  { type: "number", minimum: 0.25, maximum: 256, description: "Duration in 16th-note steps (default 4; supports fractional 0.25..256, including tied notes across bar lines)." },
    vel:  { type: "number", minimum: 0.15, maximum: 1.0, description: "Note velocity 0.15..1.0 (default 0.78)." },
  },
  required: ["bar", "step"],
  additionalProperties: false,
};

const DRUM_ROW_STEP_DESC = "Step string (e.g. 'x...x...x...x...' with x/o/O/r/R/.) OR array of per-step velocities (0..1).";
const DRUMS_SCHEMA = {
  type: "object",
  description: "8-row drum patterns (kick, snare, clap, hat, crash, tom, ride, shaker). Each row accepts a step string ('x'=hit, 'o'=ghost, 'O'=open hat, 'r'=1/32 double, 'R'=1/32 pitched roll, '.'=rest) OR an array of 0..1 velocities; optional 'velocities' map overrides step velocities.",
  properties: {
    kick:   { description: DRUM_ROW_STEP_DESC },
    snare:  { description: DRUM_ROW_STEP_DESC },
    clap:   { description: DRUM_ROW_STEP_DESC },
    hat:    { description: DRUM_ROW_STEP_DESC },
    crash:  { description: DRUM_ROW_STEP_DESC },
    tom:    { description: DRUM_ROW_STEP_DESC },
    ride:   { description: DRUM_ROW_STEP_DESC },
    shaker: { description: DRUM_ROW_STEP_DESC },
    velocities: {
      type: "object",
      description: "Optional map of drum row -> array of per-step float velocities (0..1).",
      additionalProperties: { type: "array", items: { type: "number", minimum: 0, maximum: 1 } },
    },
  },
  additionalProperties: false,
};

const BASS_STEPS_SCHEMA = {
  type: "array",
  description: "4..64-step bass pattern (supports multi-bar patterns >16 steps). Each entry is either an integer semitone offset from chord root (-1=rest, 0..24) OR an object { semi, dur, accent, slide, vel } for Acid TB-303 accents, slides & custom lengths.",
  items: { description: "Integer (-1..24) or object { semi, dur, accent, slide, vel }." },
  minItems: 4,
  maxItems: 64,
};

const AUTOMATION_ITEM_SCHEMA = {
  type: "object",
  properties: {
    target: { type: "string", description: "Whitelisted param path: 'master.bpm' (65..200), 'master.cutoffHz', 'master.volume', 'fx.reverbMix', 'fx.delayMix', 'fx.chorus', 'fx.gatedReverb', 'fx.lofi', 'drums.<kick|snare|clap|hat|crash|tom|ride|shaker>.<volume|pan|eqLowDb|eqHighDb|drive|reverb|sidechain|mute>', or '<track>.<cutoffHz|hpfHz|filterQ|volume|pan|reverb|delay|drive|tranceGate|lfoDepth|stereoWidth|sidechain|detuneCents|chorus|mute>'." },
    startBar: { type: "number", minimum: 0, maximum: 128 },
    endBar: { type: "number", minimum: 0, maximum: 128 },
    from: { type: "number" },
    to: { type: "number" },
    curve: { type: "string", enum: ["linear", "exp", "smooth", "step"] },
  },
  required: ["target", "startBar", "endBar", "from", "to"],
  additionalProperties: false,
};

const TRANSITION_ITEM_SCHEMA = {
  type: "object",
  properties: {
    bar: { type: "integer", minimum: 0, maximum: 127, description: "0-indexed target bar where the drop/section lands." },
    type: { type: "string", enum: TRANSITION_TYPES },
    durationBars: { type: "number", minimum: 0.5, maximum: 4 },
    intensity: { type: "number", minimum: 0.2, maximum: 1.0 },
  },
  required: ["bar", "type"],
  additionalProperties: false,
};

export function createMusicTools({ engine, variantQuiz = null, onPresetSelect, onVisualAction }) {
  let unregisterWebMcp = null;
  let webMcpRegistered = false;
  let lastCall = null;

  function emitActivity(tool, args, summary, flashTracks = null) {
    lastCall = { tool, args, summary, ts: Date.now() };
    onVisualAction?.({ ...lastCall, flashTracks });
  }

  const tools = [
    {
      name: "music_get_mix",
      description: "Read the complete live DAW state: active preset, play/pause, base bpm, live currentBpm, tempoMap segments, tempo-mapped loopSeconds, bars (4..64), sections (with optional per-section bpm), current bar & chord, full chord list, drum 16-step patterns, bassSteps, arpPattern, readable leadPhrase melody notes, automations, transitions, clip arrangement, all track strips, and FX rack.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      write: false,
      run: () => {
        const snap = engine.getSnapshot();
        emitActivity("music_get_mix", {}, `${snap.bars} bars · ${snap.bpm} BPM`);
        return snap;
      },
    },
    {
      name: "music_get_meter",
      description: "Measure real-time stereo L/R master output loudness, ITU-R BS.1770 short-term LUFS, stereo correlation (-1..+1), clipping, and 5-band FFT spectrum (after the master chain & soft limiter, before destination): returns peakDb, peakDbL, peakDbR, rmsDb, rmsDbL, rmsDbR, lufs, stereoCorrelation, clipCount/L/R (samples >= 0.99), limiterOn, limiterThresholdDb, and band levels (sub 20-60 Hz, bass 60-250 Hz, lowmid 250-1000 Hz, mid 1-4 kHz, high 4-12 kHz) as avgDb/maxDb. Pass optional {fromBar, toBar} (0-indexed, inclusive) to play & collect per-bar stats across a section, or {durationMs} for a windowed average.",
      inputSchema: {
        type: "object",
        properties: {
          fromBar: { type: "integer", minimum: 0, maximum: 127, description: "Optional 0-indexed start bar to collect per-bar meter stats during playback." },
          toBar: { type: "integer", minimum: 0, maximum: 127, description: "Optional 0-indexed end bar (inclusive) for per-bar meter collection." },
          durationMs: { type: "number", minimum: 40, maximum: 10000, description: "Optional capture window in milliseconds when fromBar/toBar are omitted." },
        },
        additionalProperties: false,
      },
      write: false,
      run: async (args = {}) => {
        const res = await engine.getMeter(args);
        const tag = res.mode === "perBar"
          ? `meter B${res.fromBar + 1}-${res.toBar + 1} · ${res.lufs} LUFS`
          : `meter ${res.lufs} LUFS · pk ${res.peakDb} dB`;
        emitActivity("music_get_meter", args, tag);
        return res;
      },
    },
    {
      name: "music_analyze",
      description: "Fast offline acoustic analyzer ('agent ears'): renders the whole song or a bar range via OfflineAudioContext (faster than real time!) and returns stereo L/R peakDb, rmsDb, ITU-R BS.1770 LUFS, stereoCorrelation, clipCount, and 5-band FFT spectrum (sub/bass/lowmid/mid/high) overall, per bar (bars[]), AND per soloed track (tracks{}), plus optional per-drum-row solo analysis (includeDrumRows: true).",
      inputSchema: {
        type: "object",
        properties: {
          fromBar: { type: "integer", minimum: 0, maximum: 127, description: "Optional 0-indexed start bar (default 0)." },
          toBar: { type: "integer", minimum: 0, maximum: 127, description: "Optional 0-indexed end bar inclusive (default last bar)." },
          perBar: { type: "boolean", description: "Include per-bar stereo/LUFS/band stats array (default true)." },
          perTrack: { type: "boolean", description: "Include solo-rendered stats per track (default true)." },
          includeDrumRows: { type: "boolean", description: "Also solo-render each drum row (kick, snare, clap, hat, crash, tom, ride, shaker) (default false)." },
        },
        additionalProperties: false,
      },
      write: false,
      summary: (a) => `analyze B${(a.fromBar ?? 0) + 1}${a.toBar !== undefined ? `-${a.toBar + 1}` : ""}`,
      run: async (args = {}) => {
        const res = await engine.analyzeSong(args);
        emitActivity("music_analyze", args, `analyzed ${res.barsAnalyzed}B (${res.lufs} LUFS · ${res.analyzeMs}ms)`);
        return res;
      },
    },
    {
      name: "music_transport",
      description: "Control playback transport: play, pause, stop (rewind to bar 1), toggle, seekBar (0..63), loopSection (0-based section index to loop, or -1 for full song), metronome, recording, or sound mode ('analog' | 'retro').",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["play", "pause", "stop", "toggle"] },
          mode: { type: "string", enum: ["analog", "retro"] },
          seekBar: { type: "integer", minimum: 0, maximum: 127 },
          loopSection: { type: "integer", minimum: -1, maximum: 15, description: "0-indexed section to loop, or -1 to disable section loop." },
          metronome: { type: "boolean" },
          recording: { type: "boolean" },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `transport ${a.action || ""} ${a.seekBar !== undefined ? `bar ${a.seekBar + 1}` : ""}`.trim(),
      run: ({ action, mode, seekBar, loopSection, metronome, recording }) => {
        if (mode) engine.setMode(mode);
        if (typeof loopSection === "number") engine.setLoopSection(loopSection < 0 ? null : loopSection);
        if (typeof metronome === "boolean") engine.setMetronome(metronome);
        if (typeof recording === "boolean") engine.setRecording(recording);
        if (typeof seekBar === "number") engine.seekBar(seekBar);
        if (action === "play") engine.start();
        else if (action === "pause") engine.stop(false);
        else if (action === "stop") engine.stop(true);
        else if (action === "toggle") engine.togglePlay();
        const snap = engine.getSnapshot();
        emitActivity("music_transport", { action, mode, seekBar, loopSection }, `${snap.playing ? "Playing" : "Paused"} · Bar ${snap.currentBar}`);
        return { playing: snap.playing, mode: snap.mode, bpm: snap.bpm, currentBar: snap.currentBar, currentChord: snap.currentChord, loopSection: snap.loopSection };
      },
    },
    {
      name: "music_set_track",
      description: `Sculpt, compress, widen, amp, modulate & sound-design ANY track (drums, bass, pads, arp, lead, custom track_1..12) OR any individual drum row ('drums.kick', 'drums.snare', 'drums.clap', 'drums.hat', 'drums.crash', 'drums.tom', 'drums.ride', 'drums.shaker'): volume, mute, solo, pan, stereoWidth (0..2), Dual Filters (hpfHz 20..2000 + cutoffHz 120..18000, filterType, filterQ), Per-Track Compressor, Pedalboard (driveType, drive, cabSim, chorus), LFO (lfoRate, lfoDepth, lfoTarget: filter|pan|volume), Trance Gate, EQ (eqLowDb, eqHighDb), Sidechain (sidechain, sidechainSource), Drum Row params (tune -12..12 semitones, decay 0.25..2.5), Amp ADSR, Filter Env, Glide, Unison (1..7), Humanize & Groove, Reverb Pre-Delay + IR, and Per-Track Dedicated Delay (delayTime, delayTimeMs, delayFeedback, delayPingPong).`,
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string", description: "Track id: drums, bass, pads, arp, lead, custom track_1..track_12, OR per-row drum sub-mixer: 'drums.kick', 'drums.snare', 'drums.clap', 'drums.hat', 'drums.crash', 'drums.tom', 'drums.ride', 'drums.shaker'." },
          volume: { type: "number", minimum: 0, maximum: 1.5 },
          mute: { type: "boolean" },
          solo: { type: "boolean" },
          pan: { type: "number", minimum: -1, maximum: 1 },
          stereoWidth: { type: "number", minimum: 0, maximum: 2, description: "Per-track Mid/Side stereo width (0 = pure mono, 1 = normal, 2 = extra wide)." },
          filterType: { type: "string", enum: FILTER_TYPES },
          cutoffHz: { type: "number", minimum: 120, maximum: 18000, description: "Main filter cutoff frequency in Hz (120..18000)." },
          hpfHz: { type: "number", minimum: 20, maximum: 2000, description: "Dedicated high-pass filter cutoff in Hz (20..2000) running simultaneously with cutoffHz." },
          filterQ: { type: "number", minimum: 0.5, maximum: 12 },
          driveType: { type: "string", enum: DRIVE_TYPES, description: "Per-track distortion pedal / amp type: auto, clean, crunch, overdrive, fuzz, metal, or bitcrush." },
          drive: { type: "number", minimum: 0, maximum: 1, description: "Preamp gain / distortion intensity (0..1). On drums.<row>, saturates ONLY that drum row!" },
          cabSim: { type: "boolean", description: "Toggle 4x12 guitar speaker cabinet simulation." },
          chorus: { type: "number", minimum: 0, maximum: 1, description: "Per-track stereo chorus send (0..1)." },
          tranceGate: { type: "number", minimum: 0, maximum: 1, description: "Rhythmic 16th-note Trance Gate depth (0..1)." },
          gatePattern: { type: "string", minLength: 16, maxLength: 16, description: "Optional 16-char Trance Gate pattern." },
          lfoRate: { type: "string", enum: LFO_RATES, description: "Tempo-synced LFO rate: off, 1/2, 1/4, 1/8, or 1/16." },
          lfoDepth: { type: "number", minimum: 0, maximum: 1, description: "LFO modulation depth (0..1)." },
          lfoTarget: { type: "string", enum: LFO_TARGETS, description: "LFO destination: 'filter' (cutoff wobble), 'pan' (auto-pan), or 'volume' (tremolo)." },
          eqLowDb: { type: "number", minimum: -18, maximum: 12 },
          eqHighDb: { type: "number", minimum: -18, maximum: 12 },
          tune: { type: "number", minimum: -12, maximum: 12, description: "Drum row pitch tuning in semitones (-12..12) when track is 'drums.<row>'." },
          decay: { type: "number", minimum: 0.25, maximum: 2.5, description: "Drum row decay length multiplier (0.25..2.5) when track is 'drums.<row>'." },
          compThreshold: { type: "number", minimum: -50, maximum: 0, description: "Per-track compressor threshold in dB (-50..0; 0 = off)." },
          compRatio: { type: "number", minimum: 1, maximum: 20, description: "Per-track compressor ratio (1..20; 1 = off)." },
          compAttackMs: { type: "number", minimum: 1, maximum: 100, description: "Per-track compressor attack in ms (1..100)." },
          compReleaseMs: { type: "number", minimum: 20, maximum: 1000, description: "Per-track compressor release in ms (20..1000)." },
          compMakeupDb: { type: "number", minimum: 0, maximum: 18, description: "Per-track compressor makeup gain in dB (0..18)." },
          sidechain: { type: "number", minimum: 0, maximum: 1, description: "Sidechain ducking depth (0..1). Also works on drums.<row>!" },
          sidechainSource: { type: "string", description: "Sidechain trigger source: 'kick' (default), 'snare', 'drums', or any track id." },
          octave: { type: "integer", minimum: -2, maximum: 2 },
          detuneCents: { type: "number", minimum: -50, maximum: 50 },
          attackMs: { type: "number", minimum: 1, maximum: 2000, description: "Per-track amp envelope attack in ms (1..2000)." },
          decayMs: { type: "number", minimum: 10, maximum: 3000, description: "Per-track amp envelope decay in ms (10..3000)." },
          sustain: { type: "number", minimum: 0, maximum: 1, description: "Per-track amp envelope sustain level (0..1)." },
          releaseMs: { type: "number", minimum: 20, maximum: 4000, description: "Per-track amp envelope release in ms (20..4000)." },
          filterEnvAmt: { type: "number", minimum: -8000, maximum: 12000, description: "Per-voice filter envelope modulation amount in Hz (-8000..12000)." },
          filterEnvAttackMs: { type: "number", minimum: 1, maximum: 1500, description: "Filter envelope attack time in ms (1..1500)." },
          filterEnvDecayMs: { type: "number", minimum: 20, maximum: 3000, description: "Filter envelope decay time in ms (20..3000)." },
          velToCutoff: { type: "number", minimum: 0, maximum: 1, description: "Velocity-to-filter-cutoff sensitivity (0..1)." },
          glideMs: { type: "number", minimum: 0, maximum: 500, description: "Portamento / pitch glide time in ms (0..500; works across any note gap)." },
          legato: { type: "boolean", description: "True mono legato mode: when a new note starts while the previous note is still sounding or within its release, ramp oscillator frequency over glideMs WITHOUT starting a new voice or retriggering amp/filter envelopes." },
          unison: { type: "integer", minimum: 1, maximum: 7, description: "Real unison oscillator count (1..7) for supersaw, lead_saw, lead_square, and trance_pluck." },
          unisonDetune: { type: "number", minimum: 0, maximum: 80, description: "Unison detune spread in cents (0..80)." },
          unisonSpread: { type: "number", minimum: 0, maximum: 1, description: "Unison stereo pan spread (0=mono..1=full L/R)." },
          humanizeTimeMs: { type: "number", minimum: 0, maximum: 30, description: "Micro-timing humanize jitter in ms (0..30)." },
          humanizeVel: { type: "number", minimum: 0, maximum: 0.4, description: "Velocity humanize jitter fraction (0..0.4)." },
          grooveTemplate: { type: "string", enum: GROOVE_TEMPLATES, description: "Per-track rhythmic groove feel: straight, mpc16, shuffle, dilla, pushed, or laidback." },
          reverb: { type: "number", minimum: 0, maximum: 1 },
          reverbPreDelayMs: { type: "number", minimum: 0, maximum: 150, description: "Per-track reverb send pre-delay in ms (0..150)." },
          reverbIr: { type: "string", enum: TRACK_REVERB_IRS, description: "Per-track reverb room/IR send: 'global', 'small', 'hall', 'cave', or synth_*." },
          delay: { type: "number", minimum: 0, maximum: 1 },
          delayTime: { type: "string", enum: TRACK_DELAY_TIMES, description: "Per-track dedicated delay division: 'global' (shared bus), '1/16', '1/8', '3/16', '1/4', or '1/2'." },
          delayTimeMs: { type: "number", minimum: 10, maximum: 1500, description: "Optional explicit per-track delay time in ms (overrides delayTime division)." },
          delayFeedback: { type: "number", minimum: 0.05, maximum: 0.85, description: "Per-track dedicated delay feedback (0.05..0.85)." },
          delayPingPong: { type: "boolean", description: "Per-track delay stereo ping-pong mode (default true)." },
          instrument: { type: "string", description: `Instrument or drum kit id (70 instruments incl. fx_noise, 8 drum kits, or custom sample id). Built-in: ${ALL_SOUND_IDS.join(", ")}.` },
        },
        required: ["track"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `sculpt ${a.track}`,
      run: (args) => {
        const res = engine.setTrack(args.track, args);
        const detail = args.mute !== undefined
          ? `${args.track} ${args.mute ? "muted" : "unmuted"}`
          : args.solo !== undefined
            ? `${args.track} ${args.solo ? "solo" : "unsolo"}`
            : args.driveType
              ? `${args.track} amp → ${args.driveType}`
              : args.instrument
                ? `${args.track} → ${args.instrument}`
                : `${args.track} sculpted`;
        emitActivity("music_set_track", args, detail, [args.track]);
        return res;
      },
    },
    {
      name: "music_set_fx",
      description: "Tune the Master Studio FX Rack, master soft limiter, tempo & room IR live: bpm (65..200), swing (0..0.3), gatedReverb (0..1), chorus (0..1), tapeWarmth (0..1), lofi (0..1), delayMix (0..1), delayFeedback (0.08..0.78), delayDiv ('1/8'|'3/16'|'1/4'|'1/2'), reverbMix (0..1), masterCutoffHz (180..18000), sidechainAmount (0..1), limiterOn (boolean), limiterThresholdDb (-12..0 dBFS ceiling, default -1), irId, or mode ('analog'|'retro').",
      inputSchema: {
        type: "object",
        properties: {
          bpm: { type: "number", minimum: 65, maximum: 200 },
          swing: { type: "number", minimum: 0, maximum: 0.3 },
          gatedReverb: { type: "number", minimum: 0, maximum: 1 },
          chorus: { type: "number", minimum: 0, maximum: 1 },
          tapeWarmth: { type: "number", minimum: 0, maximum: 1 },
          lofi: { type: "number", minimum: 0, maximum: 1 },
          delayMix: { type: "number", minimum: 0, maximum: 1 },
          delayFeedback: { type: "number", minimum: 0.08, maximum: 0.78 },
          delayDiv: { type: "string", enum: DELAY_DIVS },
          reverbMix: { type: "number", minimum: 0, maximum: 1 },
          masterCutoffHz: { type: "number", minimum: 180, maximum: 18000 },
          masterHpfHz: { type: "number", minimum: 20, maximum: 300, description: "Master high-pass filter cutoff in Hz (20..300, default 30)." },
          masterEqLowDb: { type: "number", minimum: -12, maximum: 12, description: "Master low-shelf EQ at 120 Hz (-12..12 dB)." },
          masterEqHighDb: { type: "number", minimum: -12, maximum: 12, description: "Master high-shelf EQ at 6.5 kHz (-12..12 dB)." },
          timeSignature: { type: "string", enum: TIME_SIGNATURES, description: "Song time signature: '4/4' (default), '3/4', '5/4', '6/8', or '7/8'." },
          sidechainAmount: { type: "number", minimum: 0, maximum: 1 },
          limiterOn: { type: "boolean", description: "Enable/bypass the master soft limiter & peak compressor (default true)." },
          limiterThresholdDb: { type: "number", minimum: -12, maximum: 0, description: "Master soft limiter ceiling threshold in dBFS (-12..0, default -1.0)." },
          autoFill: { type: "boolean", description: "Enable/disable automatic 4-step end-of-section tom+snare fills (kick pattern is preserved; defaults to false for agent-composed songs)." },
          irId: { type: "string", enum: IR_IDS },
          mode: { type: "string", enum: ["analog", "retro"] },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `tune FX (${Object.keys(a).join(", ")})`,
      run: (args) => {
        if (args.irId) engine.setWorldIr(args.irId);
        const res = engine.setFx(args);
        const key0 = Object.keys(args)[0] || "fx";
        emitActivity("music_set_fx", args, `${key0} = ${args[key0]}`);
        return { ...res, irId: engine.state.irId };
      },
    },
    {
      name: "music_remix_pattern",
      description: "Remix patterns live without stopping playback: change chord mood ('midnight', 'nostalgic', 'dreamier', 'darker', 'uplifting', 'dorian'), pass custom chords (up to 64 bars), custom 16-char drum patterns, 16-step bassSteps (semitone offsets from chord root, -1=rest), arpStyle/arpPattern, drumIntensity, or transposeSemitones (-12..12).",
      inputSchema: {
        type: "object",
        properties: {
          mood: { type: "string", enum: MOOD_IDS },
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 128 },
          timeSignature: { type: "string", enum: TIME_SIGNATURES },
          padRhythm: { type: "string", description: "Optional rhythmic stab pattern for pads (e.g. 'x..x..x...x.x...'); empty string restores held chords." },
          padInversion: { type: "integer", minimum: 0, maximum: 3, description: "Chord inversion (0..3)." },
          padVoicing: { type: "string", enum: PAD_VOICINGS, description: "Chord voicing style: close, open, drop2, or spread." },
          drums: DRUMS_SCHEMA,
          bassSteps: BASS_STEPS_SCHEMA,
          bassBars: { type: "object", description: "Optional per-bar bass pattern overrides: { '0': [...], '3': [...] }.", additionalProperties: BASS_STEPS_SCHEMA },
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
          arpGate: { type: "number", minimum: 0.15, maximum: 1.5, description: "Arp note gate length multiplier (0.15..1.5, default 0.72)." },
          arpOctaves: { type: "integer", minimum: 1, maximum: 3, description: "Arp octave range (1..3)." },
          arpDirection: { type: "string", enum: ARP_DIRECTIONS, description: "Arp direction: pattern, up, down, updown, or random." },
          drumIntensity: { type: "string", enum: ["minimal", "standard", "driving"] },
          transposeSemitones: { type: "integer", minimum: -12, maximum: 12 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `remix pattern (${Object.keys(a).join(", ")})`,
      run: (args) => {
        const res = engine.remixPattern(args);
        const tag = args.mood || args.arpStyle || args.drumIntensity || (args.drums ? "drums" : args.bassSteps ? "bass" : "chords");
        const flash = [];
        if (args.drums || args.drumIntensity) flash.push("drums");
        if (args.bassSteps) flash.push("bass");
        if (args.chords || args.mood) flash.push("pads");
        if (args.arpStyle || args.arpPattern) flash.push("arp");
        emitActivity("music_remix_pattern", args, `remix: ${tag}`, flash.length ? flash : TRACK_IDS);
        return res;
      },
    },
    {
      name: "music_compose_song",
      description: "Compose a brand-new 4..128-bar full song from scratch in ANY genre & time signature (4/4, 3/4, 5/4, 6/8, 7/8): title, bpm (65..200), bars (4..128), chords (incl. slash chords Am/E), padRhythm/padInversion/padVoicing, 8-row drums + float velocities + drumRows sub-mixer, multi-bar bassSteps (with acid accent/slide/dur) & bassBars, arpGate/arpOctaves/arpDirection, leadPhrase (with 1/32 & triplet fractional steps), clips, instruments (70 incl. fx_noise + 8 drum kits), and FX.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 48 },
          bpm: { type: "number", minimum: 65, maximum: 200 },
          swing: { type: "number", minimum: 0, maximum: 0.3 },
          timeSignature: { type: "string", enum: TIME_SIGNATURES },
          bars: { type: "integer", minimum: 4, maximum: 128 },
          sectionSplitBar: { type: "integer", minimum: 0, maximum: 127 },
          mode: { type: "string", enum: ["analog", "retro"] },
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 128 },
          mood: { type: "string", enum: MOOD_IDS },
          padRhythm: { type: "string" },
          padInversion: { type: "integer", minimum: 0, maximum: 3 },
          padVoicing: { type: "string", enum: PAD_VOICINGS },
          drums: DRUMS_SCHEMA,
          drumRows: { type: "object", description: "Optional per-drum-row mixer overrides ({ kick: { volume, pan, eqLowDb, eqHighDb, drive, reverb, sidechain, tune, decay }, ... })." },
          bassSteps: BASS_STEPS_SCHEMA,
          bassBars: { type: "object", additionalProperties: BASS_STEPS_SCHEMA },
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
          arpGate: { type: "number", minimum: 0.15, maximum: 1.5 },
          arpOctaves: { type: "integer", minimum: 1, maximum: 3 },
          arpDirection: { type: "string", enum: ARP_DIRECTIONS },
          leadPhrase: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 1024 },
          clearLead: { type: "boolean" },
          clips: {
            type: "object",
            properties: {
              drums: { type: "array", items: { type: "boolean" } },
              bass:  { type: "array", items: { type: "boolean" } },
              pads:  { type: "array", items: { type: "boolean" } },
              arp:   { type: "array", items: { type: "boolean" } },
              lead:  { type: "array", items: { type: "boolean" } },
            },
            additionalProperties: false,
          },
          instruments: {
            type: "object",
            properties: {
              drums: { type: "string", enum: DRUM_KIT_IDS },
              bass:  { type: "string" },
              pads:  { type: "string" },
              arp:   { type: "string" },
              lead:  { type: "string" },
            },
            additionalProperties: false,
          },
          fx: {
            type: "object",
            properties: {
              gatedReverb: { type: "number", minimum: 0, maximum: 1 },
              chorus: { type: "number", minimum: 0, maximum: 1 },
              tapeWarmth: { type: "number", minimum: 0, maximum: 1 },
              lofi: { type: "number", minimum: 0, maximum: 1 },
              delayMix: { type: "number", minimum: 0, maximum: 1 },
              delayFeedback: { type: "number", minimum: 0.08, maximum: 0.78 },
              delayDiv: { type: "string", enum: DELAY_DIVS },
              reverbMix: { type: "number", minimum: 0, maximum: 1 },
              masterCutoffHz: { type: "number", minimum: 180, maximum: 18000 },
              masterHpfHz: { type: "number", minimum: 20, maximum: 300 },
              masterEqLowDb: { type: "number", minimum: -12, maximum: 12 },
              masterEqHighDb: { type: "number", minimum: -12, maximum: 12 },
              sidechainAmount: { type: "number", minimum: 0, maximum: 1 },
              limiterOn: { type: "boolean" },
              limiterThresholdDb: { type: "number", minimum: -12, maximum: 0 },
              autoFill: { type: "boolean", description: "Defaults to false for composed songs; set true to enable automatic end-of-section drum fills." },
            },
            additionalProperties: false,
          },
          autoFill: { type: "boolean", description: "Shorthand for fx.autoFill (defaults to false for composed songs)." },
          automations: { type: "array", items: AUTOMATION_ITEM_SCHEMA, maxItems: 32 },
          transitions: { type: "array", items: TRANSITION_ITEM_SCHEMA, maxItems: 32 },
          irId: { type: "string", enum: IR_IDS },
          autoplay: { type: "boolean" },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `compose new ${a.bars || a.chords?.length || 8}-bar song`,
      run: (args) => {
        const snap = engine.composeSong(args);
        emitActivity("music_compose_song", args, `composed ${snap.bars} bars · ${snap.bpm} BPM`, TRACK_IDS);
        return {
          bars: snap.bars,
          bpm: snap.bpm,
          loopSeconds: snap.loopSeconds,
          chords: snap.chords,
          leadNoteCount: snap.leadPhrase.length,
          playing: snap.playing,
        };
      },
    },
    {
      name: "music_extend_section",
      description: "Extend the current song by APPENDING a brand-new section (Part B, Part C, Bridge, Solo, Outro — 2..16 bars each, up to 64 bars total!) keeping earlier sections intact. Now supports per-section drums (6-row velocity), bassSteps, arpStyle/arpPattern, leadPhrase, customNotes, clips, AND an entry transition ('riser'|'impact'|'downlifter'|'snare_roll'|'reverse_crash'|'tape_stop')!",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short section label like 'C', 'Bridge', 'Chorus', 'Solo', 'Outro'." },
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 16 },
          drums: DRUMS_SCHEMA,
          drumIntensity: { type: "string", enum: ["minimal", "standard", "driving"] },
          bassSteps: BASS_STEPS_SCHEMA,
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
          leadPhrase: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 1024 },
          customNotes: {
            type: "object",
            description: "Optional map of custom track id -> note array (e.g. { track_1: [{ bar: 0, step: 0, note: 'G#4', dur: 4 }] }).",
            additionalProperties: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 1024 },
          },
          clips: {
            type: "object",
            additionalProperties: { type: "array", items: { type: "boolean" } },
          },
          transition: { type: "string", enum: TRANSITION_TYPES, description: "Optional studio transition leading into or landing on this section!" },
          replaceLast: { type: "boolean", description: "If true, overwrites the last section instead of appending a new one." },
          startBar: { type: "integer", minimum: 0, maximum: 126, description: "Optional 0-indexed start bar to write/overwrite this section at." },
          jumpToNewSection: { type: "boolean" },
          autoplay: { type: "boolean" },
        },
        required: ["chords"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `extend song (+${a.chords?.length || 8} bars${a.name ? ` · ${a.name}` : ""})`,
      run: (args) => {
        const snap = engine.extendSection(args);
        const lastSec = snap.sections?.[snap.sections.length - 1];
        emitActivity("music_extend_section", args, `Part ${lastSec?.name || "New"} (${snap.bars}B total)`, ["pads", "lead"]);
        return {
          bars: snap.bars,
          sections: snap.sections,
          chords: snap.chords,
          leadNoteCount: snap.leadPhrase.length,
          currentBar: snap.currentBar,
        };
      },
    },
    {
      name: "music_set_section_pattern",
      description: "Give any specific song section (e.g. 'A', 'B', 'C', 'D', or 0-based index) its OWN independent tempo (bpm 65..200, or null to inherit), 6-row drum beat (with velocity x/o/O/r/R), bassline (bassSteps), arpeggio (arpStyle/arpPattern), or chords — so verses, choruses, and bridges feel genuinely distinct!",
      inputSchema: {
        type: "object",
        properties: {
          section: { description: "Section name (e.g. 'A', 'B', 'Bridge') or 0-based section index." },
          bpm: { type: "number", minimum: 65, maximum: 200, description: "Optional per-section tempo override (65..200 BPM). Use resetToGlobal: true to clear." },
          autoFill: { description: "Optional per-section override for automatic end-of-section drum fills (true/false, or null to inherit fx.autoFill)." },
          drums: DRUMS_SCHEMA,
          drumIntensity: { type: "string", enum: ["minimal", "standard", "driving"] },
          bassSteps: BASS_STEPS_SCHEMA,
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
          chords: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 16 },
          copyFromSection: { description: "Optional section name or index to copy patterns from." },
          resetToGlobal: { type: "boolean", description: "If true, clears section overrides so it inherits global patterns again." },
        },
        required: ["section"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `section ${a.section} pattern`,
      run: (args) => {
        const res = engine.setSectionPattern(args.section, args);
        emitActivity("music_set_section_pattern", args, `Part ${res?.section || args.section} groove`, ["drums", "bass", "arp"]);
        return res;
      },
    },
    {
      name: "music_set_automation",
      description: "Create (single or batch via automations[], mode defaults to 'add'), replace, or clear parameter automation sweeps or step changes! Supports 'master.bpm', 'master.cutoffHz', 'master.volume', 'fx.reverbMix', 'fx.delayMix', 'fx.chorus', 'fx.gatedReverb', 'fx.lofi', per-drum-row 'drums.<kick|snare|clap|hat|crash|tom|ride|shaker>.<volume|pan|eqLowDb|eqHighDb|drive|reverb|sidechain|mute>', and '<track>.<cutoffHz|hpfHz|filterQ|volume|pan|reverb|delay|drive|tranceGate|lfoDepth|stereoWidth|sidechain|detuneCents|chorus|mute>'. Unknown targets return an error.",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["add", "replace", "clear"], description: "Edit mode (defaults to 'add')." },
          target: { type: "string", description: "Whitelisted param path." },
          startBar: { type: "number", minimum: 0, maximum: 128 },
          endBar: { type: "number", minimum: 0, maximum: 128 },
          from: { type: "number" },
          to: { type: "number" },
          curve: { type: "string", enum: ["linear", "exp", "smooth", "step"] },
          automations: { type: "array", items: AUTOMATION_ITEM_SCHEMA, maxItems: 64 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `automate ${a.target || a.mode || "add"}`,
      run: (args) => {
        const res = engine.setAutomation({ mode: "add", ...args });
        const snap = engine.getSnapshot();
        emitActivity("music_set_automation", args, `auto ${args.target || args.mode || "add"} (${res.length})`);
        return { count: res.length, automations: res, tempoMap: snap.tempoMap, loopSeconds: snap.loopSeconds };
      },
    },
    {
      name: "music_set_transition",
      description: "Place (mode defaults to 'add'), replace, or clear studio transitions at any bar boundary (0..127): 'riser', 'impact', 'downlifter', 'snare_roll', 'reverse_crash', or 'tape_stop'. Supports single or batch transitions[].",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["add", "replace", "clear"], description: "Edit mode (defaults to 'add')." },
          bar: { type: "integer", minimum: 0, maximum: 127, description: "0-indexed target bar where the transition lands." },
          type: { type: "string", enum: TRANSITION_TYPES },
          durationBars: { type: "number", minimum: 0.5, maximum: 4 },
          intensity: { type: "number", minimum: 0.2, maximum: 1.0 },
          transitions: { type: "array", items: TRANSITION_ITEM_SCHEMA, maxItems: 64 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `transition ${a.type || a.mode || "add"} @ bar ${(a.bar ?? 0) + 1}`,
      run: (args) => {
        const res = engine.setTransition({ mode: "add", ...args });
        emitActivity("music_set_transition", args, `${args.type || args.mode || "add"} @ B${(args.bar ?? 0) + 1}`, ["drums"]);
        return { count: res.length, transitions: res };
      },
    },
    {
      name: "music_project",
      description: "Project & workflow actions: 'undo', 'redo', 'duplicateSection' (clone a section with all chords, clips, melody & custom notes), 'copyBar' (copy notes/chord from one bar to another), 'saveSlot', 'loadSlot', 'listSlots', 'exportJson', or 'importJson'.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["undo", "redo", "duplicateSection", "copyBar", "saveSlot", "loadSlot", "listSlots", "exportJson", "importJson"] },
          section: { description: "Section name or 0-based index (for duplicateSection)." },
          track: { type: "string", description: "Track id (for copyBar)." },
          fromBar: { type: "integer", minimum: 0, maximum: 127 },
          toBar: { type: "integer", minimum: 0, maximum: 127 },
          name: { type: "string", description: "Project slot name (for saveSlot / loadSlot)." },
          json: { type: "string", description: "Project JSON string (for importJson)." },
        },
        required: ["action"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `project ${a.action}`,
      run: (args) => {
        const { action } = args;
        let out;
        if (action === "undo") out = { ok: engine.undo() };
        else if (action === "redo") out = { ok: engine.redo() };
        else if (action === "duplicateSection") out = { bars: engine.duplicateSection(args.section ?? 0).bars };
        else if (action === "copyBar") out = { ok: engine.copyBar(args.track || "lead", args.fromBar ?? 0, args.toBar ?? 1) };
        else if (action === "saveSlot") out = engine.saveProjectSlot(args.name);
        else if (action === "loadSlot") out = { bars: engine.loadProjectSlot(args.name).bars };
        else if (action === "listSlots") out = { slots: engine.listProjectSlots() };
        else if (action === "exportJson") out = { json: engine.exportProjectJson() };
        else if (action === "importJson") out = { bars: engine.importProjectJson(args.json).bars };
        emitActivity("music_project", args, `project: ${action}`);
        return out;
      },
    },
    {
      name: "music_set_melody",
      description: "Write, append, replace (for the whole song or a single bar 0..63), or clear the melody on 'lead' or any custom track (e.g. 'track_1'..'track_12') using readable note names supporting sharps (#) and flats (b) like 'G#4', 'C#5', 'A4', 'Bb4' (or MIDI 28..96). Supports up to 1024 notes per call.",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["replace", "append", "clear"], description: "Edit mode (defaults to 'replace')." },
          track: { type: "string", description: "Target track id: 'lead' (default) or a custom track id like 'track_1'." },
          bar: { type: "integer", minimum: 0, maximum: 127, description: "Optional 0-indexed bar (0..127) to replace or clear exclusively." },
          notes: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 1024 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `${a.mode || "replace"} ${a.track || "lead"} melody (${a.notes?.length || 0} notes)`,
      run: (args) => {
        const res = engine.setMelody({ mode: "replace", ...args });
        emitActivity("music_set_melody", args, `${res.track} ${args.mode} (${res.count} notes)`, [res.track]);
        return res;
      },
    },
    {
      name: "music_set_arrangement",
      description: "Arrange timeline clips (enable or mute specific bars 0..63 on any base or custom track for intros, breakdowns, and drops). Either pass { track, bars: [0,1], enabled: false } or a full clips map.",
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string", description: "Track id: drums, bass, pads, arp, lead, or a custom track id." },
          bars: { type: "array", items: { type: "integer", minimum: 0, maximum: 127 } },
          enabled: { type: "boolean" },
          clips: {
            type: "object",
            additionalProperties: { type: "array", items: { type: "boolean" } },
          },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => a.track ? `arrange ${a.track} clips` : "update clip arrangement",
      run: (args) => {
        const res = engine.setArrangement(args);
        emitActivity("music_set_arrangement", args, args.track ? `${args.track} clips ${args.enabled ? "ON" : "OFF"}` : "arrangement updated", args.track ? [args.track] : TRACK_IDS);
        return res;
      },
    },
    {
      name: "music_add_track",
      description: "Add a new custom editable melodic track (up to 12 extra tracks, 17 total!) with its own WebAudio strip (compressor, M/S width, pedalboard, reverb pre-delay/IR, ADSR, filter env, unison), any of the 69 instruments or custom imported samples, Mute/Solo, clip toggles, and up to 1024 Piano Roll notes.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short display name for the new track (e.g. 'Piano', 'Counter', 'Harp', 'Strings')." },
          instrument: { type: "string", description: "Instrument id (any of the 69 built-in instruments or a custom sample id imported via music_import_sample)." },
          notes: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 1024 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `add track ${a.name || a.instrument || "new"}`,
      run: (args = {}) => {
        const created = engine.addTrack(args);
        emitActivity("music_add_track", args, `+ ${created.name} (${created.id})`, [created.id]);
        return created;
      },
    },
    {
      name: "music_remove_track",
      description: "Remove a previously added custom track by its track id (e.g. 'track_1'). Built-in tracks (drums, bass, pads, arp, lead) cannot be removed.",
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string", description: "Custom track id to remove (e.g. 'track_1')." },
        },
        required: ["track"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `remove track ${a.track}`,
      run: ({ track }) => {
        const removed = engine.removeTrack(track);
        emitActivity("music_remove_track", { track }, removed ? `removed ${track}` : `${track} not found`);
        return { track, removed };
      },
    },
    {
      name: "music_new_song",
      description: "Start a clean, blank song from scratch (clears custom tracks, drums, bass, arp, pads & lead, sets title, 4..128 bars and BPM ready for building a brand-new track).",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 48 },
          bars: { type: "integer", minimum: 4, maximum: 128 },
          bpm: { type: "number", minimum: 65, maximum: 200 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `start new ${a.bars || 8}-bar song${a.title ? ` "${a.title}"` : ""}`,
      run: (args = {}) => {
        const snap = engine.newSong(args);
        emitActivity("music_new_song", args, `new "${snap.songTitle}" · ${snap.bars}B · ${snap.bpm} BPM`, TRACK_IDS);
        return { songTitle: snap.songTitle, bars: snap.bars, bpm: snap.bpm, chords: snap.chords, playing: snap.playing };
      },
    },
    {
      name: "music_load_preset",
      description: `Switch to one of the 5 built-in Music Lab presets: ${PRESET_IDS.join(", ")}.`,
      inputSchema: {
        type: "object",
        properties: {
          preset: { type: "string", enum: PRESET_IDS },
          autoplay: { type: "boolean" },
        },
        required: ["preset"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `load preset ${a.preset}`,
      run: ({ preset, autoplay }) => {
        const idx = MUSIC_PRESETS.findIndex((p) => p.id === preset);
        if (idx < 0) throw new Error(`Unknown preset "${preset}"`);
        if (typeof onPresetSelect === "function") onPresetSelect(idx);
        else engine.loadPreset(idx, { keepTransport: true });
        if (autoplay === true && !engine.isPlaying) engine.start();
        const snap = engine.getSnapshot();
        emitActivity("music_load_preset", { preset }, `preset → ${preset}`, TRACK_IDS);
        return { presetId: snap.presetId, bpm: snap.bpm, bars: snap.bars, playing: snap.playing };
      },
    },
    {
      name: "music_trigger_fill",
      description: "Queue an immediate 80s LinnDrum tom & gated-snare drum fill on the next beat.",
      inputSchema: {
        type: "object",
        properties: {
          steps: { type: "integer", minimum: 2, maximum: 8 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: () => "trigger 80s drum fill",
      run: ({ steps = 4 } = {}) => {
        const res = engine.triggerFill(steps);
        emitActivity("music_trigger_fill", { steps }, "80s drum fill!", ["drums"]);
        return res;
      },
    },
    {
      name: "music_export_audio",
      description: "Render the entire song offline (fast non-realtime OfflineAudioContext render with full tempo map, synths, samples, track DSP & master chain) to lossless 16-bit Stereo WAV or 192 kbps MP3, and optionally trigger browser download.",
      inputSchema: {
        type: "object",
        properties: {
          format: { type: "string", enum: ["wav", "mp3"], description: "Audio export format: 'wav' (lossless 16-bit stereo) or 'mp3' (192 kbps)." },
          loops: { type: "integer", minimum: 1, maximum: 4, description: "Number of full song loops to render (default 1)." },
          tailSeconds: { type: "number", minimum: 0.5, maximum: 6, description: "Reverb/delay tail seconds at end of render (default 2.0)." },
          sampleRate: { type: "integer", minimum: 22050, maximum: 48000, description: "Render sample rate in Hz (default 44100)." },
          download: { type: "boolean", description: "Trigger file download in browser (default true; set false for headless/metering checks)." },
        },
        additionalProperties: false,
      },
      write: false,
      summary: (a) => `export offline ${(a.format || "wav").toUpperCase()}`,
      run: async (args = {}) => {
        const res = await exportOfflineAudio(engine, {
          format: args.format || "wav",
          loops: args.loops ?? 1,
          tailSeconds: args.tailSeconds ?? 2.0,
          sampleRate: args.sampleRate ?? 44100,
          download: args.download !== false,
        });
        emitActivity("music_export_audio", args, `rendered ${res.filename} (${Math.round(res.bytes / 1024)} KB)`);
        return {
          format: res.format,
          filename: res.filename,
          bytes: res.bytes,
          durationSeconds: res.durationSeconds,
          musicSeconds: res.musicSeconds,
          sampleRate: res.sampleRate,
          peakDb: res.peakDb,
          rmsDb: res.rmsDb,
          downloaded: res.downloaded,
        };
      },
    },
    {
      name: "music_import_sample",
      description: "Import a custom audio sample (WAV/OGG/MP3 via url or base64 dataUrl) as a chromatically playable instrument that can be assigned to any track via music_set_track or music_add_track.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Short snake_case instrument id (e.g. 'vocal_chop', 'my_synth')." },
          name: { type: "string", description: "Display name for the imported sample." },
          url: { type: "string", description: "Audio file URL (same-origin or CORS-enabled WAV/OGG/MP3)." },
          dataUrl: { type: "string", description: "Base64 data URL (e.g. 'data:audio/wav;base64,...')." },
          baseNote: { type: "string", description: "Root pitch of the sample (default 'C4', supports sharps & flats like 'G#3')." },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `import sample ${a.name || a.id || "custom"}`,
      run: async (args = {}) => {
        const meta = await engine.importSample(args);
        emitActivity("music_import_sample", { id: meta.id, name: meta.label }, `imported sample ${meta.id}`);
        return meta;
      },
    },
    {
      name: "music_present_variants",
      description: "Present an interactive swipeable / A-B-C live-audition musical quiz popup to the user (2..8 variants). Each variant has a title, subtitle, tags, and a non-destructive `patch` (any combination of fx, bpm, tracks, drumRows, drums, bassSteps, bassBars, chords, mood, padRhythm, arpStyle, leadPhrase, sectionPattern, sectionPatterns, automations, or full compose). Music Lab auditions each variant live while the user swipes/rates (Nope=1, Maybe=3, Like=4, Love=5) or compares A/B/C and adds comments, then returns structured ratings + winnerId + listenMs and optionally applies the winner! By default waits up to `timeoutMs` (default 15000ms) so browser script tools never time out: if the user is still listening it keeps the quiz open and returns `{ status: 'pending', quizId, progress }` — immediately call `music_get_variant_result({ quizId, waitMs: 20000 })` in a loop until `status !== 'pending'` so the user does NOT have to manually type 'done' in chat! Pass `wait: false` for immediate non-blocking launch, or `timeoutMs: 0` to wait indefinitely. Also dispatches `window` CustomEvent `fxlab:music-variant-result` on completion.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 64, description: "Short modal title, e.g. 'Pick Chorus Vibe' or 'Choose Bassline'." },
          prompt: { type: "string", maxLength: 180, description: "Short question shown above the swipe cards." },
          mode: { type: "string", enum: ["swipe", "compare"], description: "Initial UI mode: 'swipe' (card deck, default) or 'compare' (A/B/C grid)." },
          previewBar: { type: "integer", minimum: 0, maximum: 127, description: "0-indexed bar to jump to when auditioning each variant." },
          autoApplyWinner: { type: "boolean", description: "Automatically apply the user's chosen/top-rated variant on confirm (default true)." },
          respectMuteSolo: { type: "boolean", description: "Keep pre-existing DAW track/drum mute & solo during audition (default false — quiz ignores DAW mute/solo so silenced tracks are audible during audition)." },
          wait: { type: "boolean", description: "If false, open the quiz and return immediately with `{ status: 'pending', quizId }`; poll or long-poll with `music_get_variant_result`. Default true." },
          timeoutMs: { type: "integer", minimum: 0, maximum: 120000, description: "Max ms to wait before returning `{ status: 'pending', quizId }` (default 15000; pass 0 to wait indefinitely)." },
          variants: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "Unique variant id (e.g. 'v_dark', 'v_euphoric')." },
                title: { type: "string", description: "Short catchy variant name." },
                subtitle: { type: "string", description: "1-line description of what changed musically." },
                tags: { type: "array", items: { type: "string" }, maxItems: 5 },
                accent: { type: "string", description: "Optional hex accent color like '#38bdf8'." },
                patch: {
                  type: "object",
                  description: "Non-destructive DAW patch applied while auditioning: { fx, bpm, tracks, drumRows, drums, bassSteps, bassBars, chords, mood, padRhythm, padInversion, padVoicing, arpStyle, arpPattern, arpGate, arpOctaves, arpDirection, leadPhrase, melody, melodyTrack, sectionPattern, sectionPatterns, automations, compose }.",
                },
              },
              required: ["title", "patch"],
              additionalProperties: false,
            },
          },
        },
        required: ["variants"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `variant quiz (${a.variants?.length || 0} options)`,
      run: async (args = {}) => {
        if (!variantQuiz) throw new Error("Variant quiz UI is not mounted.");
        emitActivity("music_present_variants", { title: args.title, count: args.variants?.length }, `quiz: ${args.title || "variants"}`);
        return await variantQuiz.presentVariants(args);
      },
    },
    {
      name: "music_get_variant_result",
      description: "Poll or event-wait for the result of an active or completed `music_present_variants` quiz. With `waitMs: 0` (default) returns immediately (`status: 'completed' | 'cancelled' | 'pending' | 'idle'`). With `waitMs > 0` (e.g. `20000`) awaits completion via event listener and resolves the instant the user confirms/cancels (or returns `status: 'pending'` after `waitMs` so you can call again without timing out). Always use this loop to wait for the user automatically instead of asking them to type 'done'.",
      inputSchema: {
        type: "object",
        properties: {
          quizId: { type: "string", description: "Optional quizId returned by `music_present_variants` (omit for latest/active quiz)." },
          waitMs: { type: "integer", minimum: 0, maximum: 120000, description: "Optional long-poll wait duration in ms (0 = instant poll, e.g. 20000 = wait up to 20s and resolve immediately on completion)." },
        },
        additionalProperties: false,
      },
      write: false,
      summary: (a) => `quiz result${a.waitMs ? ` (wait ${a.waitMs}ms)` : ""}`,
      run: async (args = {}) => {
        if (!variantQuiz) throw new Error("Variant quiz UI is not mounted.");
        return await variantQuiz.getVariantResult(args);
      },
    },
  ];

  function registerWebMcp() {
    unregister();
    if (!webMcpSupported()) {
      webMcpRegistered = false;
      return false;
    }
    unregisterWebMcp = exposeWebMcp(tools, {
      confirm: () => true,
      onCall: ({ tool, args, error }) => {
        if (error) emitActivity(tool, args, `error: ${error}`);
      },
    });
    webMcpRegistered = true;
    return true;
  }

  function unregister() {
    if (unregisterWebMcp) {
      try { unregisterWebMcp(); } catch {}
      unregisterWebMcp = null;
    }
    webMcpRegistered = false;
  }

  async function callTool(name, args = {}) {
    const t = tools.find((x) => x.name === name);
    if (!t) throw new Error(`Unknown music tool "${name}". Available: ${tools.map((x) => x.name).join(", ")}`);
    const problems = argumentProblems(t, args);
    if (problems.length) throw new Error(`Invalid arguments: ${problems.join("; ")}`);
    return await t.run(args);
  }

  function listTools() {
    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      write: !!t.write,
    }));
  }

  const publicApi = {
    getMix: () => engine.getSnapshot(),
    getMeter: (opts = {}) => callTool("music_get_meter", opts),
    analyze: (opts = {}) => callTool("music_analyze", opts),
    setDrumRow: (row, patch) => engine.setDrumRow(row, patch),
    play: () => engine.start(),
    pause: () => engine.stop(false),
    stop: () => engine.stop(true),
    seekBar: (b) => engine.seekBar(b),
    togglePlay: () => engine.togglePlay(),
    setMode: (m) => engine.setMode(m),
    setTrack: (track, patch) => callTool("music_set_track", { track, ...patch }),
    setFx: (patch) => callTool("music_set_fx", patch),
    remixPattern: (patch) => callTool("music_remix_pattern", patch),
    composeSong: (spec) => callTool("music_compose_song", spec),
    extendSection: (spec) => callTool("music_extend_section", spec),
    setSectionPattern: (spec) => callTool("music_set_section_pattern", spec),
    setAutomation: (spec) => callTool("music_set_automation", spec),
    setTransition: (spec) => callTool("music_set_transition", spec),
    project: (spec) => callTool("music_project", spec),
    addSection: (spec = {}) => engine.addSection(spec),
    removeLastSection: () => engine.removeLastSection(),
    setMelody: (spec) => callTool("music_set_melody", spec),
    setArrangement: (spec) => callTool("music_set_arrangement", spec),
    addTrack: (spec = {}) => callTool("music_add_track", spec),
    removeTrack: (track) => callTool("music_remove_track", { track }),
    newSong: (spec = {}) => callTool("music_new_song", spec),
    loadPreset: (preset, autoplay) => callTool("music_load_preset", { preset, ...(autoplay !== undefined ? { autoplay } : {}) }),
    triggerFill: (steps = 4) => callTool("music_trigger_fill", { steps }),
    exportAudio: (spec = {}) => callTool("music_export_audio", spec),
    importSample: (spec = {}) => callTool("music_import_sample", spec),
    presentVariants: (spec = {}) => callTool("music_present_variants", spec),
    getVariantResult: (opts = {}) => callTool("music_get_variant_result", opts),
    waitForVariantQuiz: (opts = {}) => callTool("music_get_variant_result", { waitMs: 20000, ...opts }),
    getActiveVariantQuiz: () => variantQuiz?.getActiveQuiz() || null,
    getLastVariantQuizResult: () => variantQuiz?.getLastResult() || null,
    onVariantQuizComplete: (cb) => variantQuiz?.onQuizComplete(cb) || (() => {}),
    submitVariantQuiz: (decision = {}) => variantQuiz?.submitActive(decision) || null,
    listCustomSamples: () => engine.listCustomSamples(),
    toggleClip: (track, bar) => engine.toggleClip(track, bar),
    jam: (normX = 0.5, normY = 0.5) => engine.playJamNote(normX, normY),
    listTools,
    callTool,
    getToolDefs: () => tools,
    getWebMcpStatus: () => ({
      supported: webMcpSupported(),
      registered: webMcpRegistered,
      toolCount: tools.length,
      lastCall,
    }),
  };

  return {
    tools,
    publicApi,
    registerWebMcp,
    unregister,
  };
}
