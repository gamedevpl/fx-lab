// FX Lab #39 (Music Lab) — Unified 18-Tool AI Producer, Arranger & Sound-Designer Suite.
// Powers THREE control paths with one canonical JSON Schema definition:
//   1. WebMCP (document.modelContext / navigator.modelContext via genaicode-browser.js exposeWebMcp)
//   2. In-Browser FX Lab Mascot (docs/src/assistant.js)
//   3. Claude in Chrome & scripts via window.FXLAB.music + accessible data-music-* DOM controls.

import { exposeWebMcp, webMcpSupported, argumentProblems } from "../../vendor/genaicode-browser.js";
import { MUSIC_PRESETS, TRACK_META, INSTRUMENTS, DRUM_KITS, CHORD_MOODS, ARP_STYLES } from "./presets.js?v=19";

const TRACK_IDS = TRACK_META.map((t) => t.id);
const INSTRUMENT_IDS = INSTRUMENTS.map((i) => i.id);
const DRUM_KIT_IDS = DRUM_KITS.map((k) => k.id);
const ALL_SOUND_IDS = [...INSTRUMENT_IDS, ...DRUM_KIT_IDS];
const PRESET_IDS = MUSIC_PRESETS.map((p) => p.id);
const MOOD_IDS = Object.keys(CHORD_MOODS);
const ARP_IDS = Object.keys(ARP_STYLES);
const IR_IDS = ["synth_city", "synth_hall", "synth_small_room", "synth_cave", "synth_canyon", "synth_open_field"];
const TRANSITION_TYPES = ["riser", "impact", "downlifter", "snare_roll", "reverse_crash", "tape_stop"];
const FILTER_TYPES = ["lowpass", "highpass", "bandpass", "notch"];
const DRIVE_TYPES = ["auto", "clean", "crunch", "overdrive", "fuzz", "metal", "bitcrush"];
const LFO_RATES = ["off", "1/2", "1/4", "1/8", "1/16"];
const DELAY_DIVS = ["1/8", "3/16", "1/4", "1/2"];

const LEAD_NOTE_SCHEMA = {
  type: "object",
  properties: {
    bar:  { type: "integer", minimum: 0, maximum: 63, description: "0-indexed bar number (0..63)." },
    step: { type: "integer", minimum: 0, maximum: 15, description: "0-indexed 16th-note step inside the bar (0..15)." },
    note: { type: "string", description: "Readable pitch name like 'E2', 'A2', 'D3', 'A4', 'D5', 'Bb4' (supports low power chords E2..C7)." },
    midi: { type: "integer", minimum: 28, maximum: 96, description: "Optional MIDI note number (28..96, E1..C7) if 'note' is omitted." },
    dur:  { type: "integer", minimum: 1, maximum: 16, description: "Duration in 16th-note steps (default 4 = quarter note)." },
    vel:  { type: "number", minimum: 0.15, maximum: 1.0, description: "Note velocity 0.15..1.0 (default 0.78)." },
  },
  required: ["bar", "step"],
  additionalProperties: false,
};

const DRUMS_SCHEMA = {
  type: "object",
  description: "16-character step strings per drum row: 'x' = strong hit, 'o' = soft ghost hit, 'O' = open hi-hat (on hat row), 'r' = 1/32 double-hit ratchet, 'R' = 1/32 pitched-up Jungle roll, '.' = rest (e.g. 'x...x...x...x...' or Jungle snare '....x..o.o..x..R').",
  properties: {
    kick:  { type: "string", minLength: 16, maxLength: 16 },
    snare: { type: "string", minLength: 16, maxLength: 16 },
    clap:  { type: "string", minLength: 16, maxLength: 16 },
    hat:   { type: "string", minLength: 16, maxLength: 16 },
    crash: { type: "string", minLength: 16, maxLength: 16 },
    tom:   { type: "string", minLength: 16, maxLength: 16 },
  },
  additionalProperties: false,
};

const AUTOMATION_ITEM_SCHEMA = {
  type: "object",
  properties: {
    target: { type: "string", description: "Whitelisted param path: 'master.bpm' (65..200), 'master.cutoffHz', 'master.volume', 'fx.reverbMix', 'fx.delayMix', 'fx.chorus', 'fx.gatedReverb', 'fx.lofi', or '<track>.<cutoffHz|volume|pan|reverb|delay|drive|tranceGate|lfoDepth>'. Unknown targets throw an error." },
    startBar: { type: "number", minimum: 0, maximum: 64 },
    endBar: { type: "number", minimum: 0, maximum: 64 },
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
    bar: { type: "integer", minimum: 0, maximum: 63, description: "0-indexed target bar where the drop/section lands." },
    type: { type: "string", enum: TRANSITION_TYPES },
    durationBars: { type: "number", minimum: 0.5, maximum: 4 },
    intensity: { type: "number", minimum: 0.2, maximum: 1.0 },
  },
  required: ["bar", "type"],
  additionalProperties: false,
};

export function createMusicTools({ engine, onPresetSelect, onVisualAction }) {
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
      description: "Measure real-time master output loudness, clipping, and 5-band FFT spectrum (after the master chain & soft limiter, before destination): returns peakDb, rmsDb, clipCount (samples >= 0.99), and band levels (sub 20-60 Hz, bass 60-250 Hz, lowmid 250-1000 Hz, mid 1-4 kHz, high 4-12 kHz) as avgDb/maxDb. Pass optional {fromBar, toBar} (0-indexed, inclusive) to play & collect per-bar stats across a section, or {durationMs} for a windowed average.",
      inputSchema: {
        type: "object",
        properties: {
          fromBar: { type: "integer", minimum: 0, maximum: 63, description: "Optional 0-indexed start bar to collect per-bar meter stats during playback." },
          toBar: { type: "integer", minimum: 0, maximum: 63, description: "Optional 0-indexed end bar (inclusive) for per-bar meter collection." },
          durationMs: { type: "number", minimum: 40, maximum: 10000, description: "Optional capture window in milliseconds when fromBar/toBar are omitted." },
        },
        additionalProperties: false,
      },
      write: false,
      run: async (args = {}) => {
        const res = await engine.getMeter(args);
        const tag = res.mode === "perBar"
          ? `meter B${res.fromBar + 1}-${res.toBar + 1} · pk ${res.peakDb} dB`
          : `meter pk ${res.peakDb} / rms ${res.rmsDb} dB`;
        emitActivity("music_get_meter", args, tag);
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
          seekBar: { type: "integer", minimum: 0, maximum: 63 },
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
      description: `Sculpt, amp, modulate & mix ANY track (drums, bass, pads, arp, lead, or custom track_1..4): swap sound (69 studio, club & MIT instruments incl. Trance Supersaw, Trance Pluck, Acid TB-303, Jungle Reese Bass, 808 Sub Glide, guitars, basses, sax, orchestra + 8 drum kits incl. techno_rumble & jungle_break), volume (0..1.2), mute, solo, pan (-1..1), filterType (lowpass/highpass/bandpass/notch), cutoffHz (120..18000), filterQ (0.5..12), Pedalboard (driveType: auto/clean/crunch/overdrive/fuzz/metal/bitcrush, drive 0..1, cabSim boolean, chorus 0..1), Rhythmic Modulation (tranceGate 0..1, gatePattern 16-char string, lfoRate off/1/2/1/4/1/8/1/16, lfoDepth 0..1), eqLowDb / eqHighDb (-12..12), sidechain (0..1), octave (-2..2), detuneCents (-50..50), reverb & delay sends (0..1).`,
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string", description: "Track id: drums, bass, pads, arp, lead, or a custom track id like track_1." },
          volume: { type: "number", minimum: 0, maximum: 1.2 },
          mute: { type: "boolean" },
          solo: { type: "boolean" },
          pan: { type: "number", minimum: -1, maximum: 1 },
          filterType: { type: "string", enum: FILTER_TYPES },
          cutoffHz: { type: "number", minimum: 120, maximum: 18000 },
          filterQ: { type: "number", minimum: 0.5, maximum: 12 },
          driveType: { type: "string", enum: DRIVE_TYPES, description: "Per-track distortion pedal / amp type: auto, clean, crunch (Marshall), overdrive (Tube Screamer), fuzz (Big Muff), metal (high-gain 5150), or bitcrush." },
          drive: { type: "number", minimum: 0, maximum: 1, description: "Preamp gain / distortion intensity (0..1)." },
          cabSim: { type: "boolean", description: "Toggle 4x12 guitar speaker cabinet simulation (smooths high-gain fizz, adds cabinet thump)." },
          chorus: { type: "number", minimum: 0, maximum: 1, description: "Per-track stereo chorus send (0..1)." },
          tranceGate: { type: "number", minimum: 0, maximum: 1, description: "Rhythmic 16th-note Trance Gate depth (0=off, 0.7..1.0=sharp uplifting trance pad chopper)." },
          gatePattern: { type: "string", minLength: 16, maxLength: 16, description: "Optional 16-char Trance Gate pattern ('x'=open, 'o'=half, '.'=closed, default 'x.xx.x.xx.xx.x.x')." },
          lfoRate: { type: "string", enum: LFO_RATES, description: "Tempo-synced Filter LFO rate: off, 1/2, 1/4 (Jungle wobble), 1/8, or 1/16 (Techno pulse)." },
          lfoDepth: { type: "number", minimum: 0, maximum: 1, description: "Filter LFO modulation depth (0..1)." },
          eqLowDb: { type: "number", minimum: -12, maximum: 12 },
          eqHighDb: { type: "number", minimum: -12, maximum: 12 },
          sidechain: { type: "number", minimum: 0, maximum: 1 },
          octave: { type: "integer", minimum: -2, maximum: 2 },
          detuneCents: { type: "number", minimum: -50, maximum: 50 },
          reverb: { type: "number", minimum: 0, maximum: 1 },
          delay: { type: "number", minimum: 0, maximum: 1 },
          instrument: { type: "string", enum: ALL_SOUND_IDS },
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
      description: "Tune the Master Studio FX Rack, tempo & room IR live: bpm (65..200 — supports Trance 138, Techno 136-148, Jungle/DnB 170-176!), swing (0..0.3), gatedReverb (0..1), chorus (0..1), tapeWarmth (0..1), lofi (0..1 cassette flutter & warmth), delayMix (0..1), delayFeedback (0.08..0.78), delayDiv ('1/8'|'3/16'|'1/4'|'1/2'), reverbMix (0..1), masterCutoffHz (180..18000), sidechainAmount (0..1), irId, or mode ('analog'|'retro').",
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
          sidechainAmount: { type: "number", minimum: 0, maximum: 1 },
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
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 64 },
          drums: DRUMS_SCHEMA,
          bassSteps: { type: "array", items: { type: "integer", minimum: -1, maximum: 24 }, minItems: 4, maxItems: 16 },
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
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
      description: "Compose a brand-new 4..64-bar full song from scratch in ANY genre (Trance 138, Berlin Techno 136, Jungle/DnB 172, Synthwave, Rock, Jazz, Folk, Orchestra) in one atomic call: title, bpm (65..200), bars (4..64), chords, drums (16-step with x/o/O/r/R 1/32 rolls), bassSteps, arpStyle/arpPattern, leadPhrase, clips, instruments (69 instruments + 8 drum kits), and FX.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 48 },
          bpm: { type: "number", minimum: 65, maximum: 200 },
          swing: { type: "number", minimum: 0, maximum: 0.3 },
          bars: { type: "integer", minimum: 4, maximum: 64 },
          sectionSplitBar: { type: "integer", minimum: 0, maximum: 63 },
          mode: { type: "string", enum: ["analog", "retro"] },
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 64 },
          mood: { type: "string", enum: MOOD_IDS },
          drums: DRUMS_SCHEMA,
          bassSteps: { type: "array", items: { type: "integer", minimum: -1, maximum: 24 }, minItems: 4, maxItems: 16 },
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
          leadPhrase: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 256 },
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
              bass:  { type: "string", enum: INSTRUMENT_IDS },
              pads:  { type: "string", enum: INSTRUMENT_IDS },
              arp:   { type: "string", enum: INSTRUMENT_IDS },
              lead:  { type: "string", enum: INSTRUMENT_IDS },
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
              sidechainAmount: { type: "number", minimum: 0, maximum: 1 },
            },
            additionalProperties: false,
          },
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
          bassSteps: { type: "array", items: { type: "integer", minimum: -1, maximum: 24 }, minItems: 4, maxItems: 16 },
          arpStyle: { type: "string", enum: ARP_IDS },
          arpPattern: { type: "array", items: { type: "integer", minimum: -1, maximum: 4 }, minItems: 4, maxItems: 16 },
          arpDiv: { type: "integer", minimum: 1, maximum: 4 },
          leadPhrase: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 128 },
          customNotes: {
            type: "object",
            description: "Optional map of custom track id -> note array (e.g. { track_1: [{ bar: 0, step: 0, note: 'B4', dur: 4 }] }).",
            additionalProperties: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 128 },
          },
          clips: {
            type: "object",
            additionalProperties: { type: "array", items: { type: "boolean" } },
          },
          transition: { type: "string", enum: TRANSITION_TYPES, description: "Optional studio transition leading into or landing on this section!" },
          replaceLast: { type: "boolean", description: "If true, overwrites the last section instead of appending a new one." },
          startBar: { type: "integer", minimum: 0, maximum: 62, description: "Optional 0-indexed start bar to write/overwrite this section at." },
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
          drums: DRUMS_SCHEMA,
          drumIntensity: { type: "string", enum: ["minimal", "standard", "driving"] },
          bassSteps: { type: "array", items: { type: "integer", minimum: -1, maximum: 24 }, minItems: 4, maxItems: 16 },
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
      description: "Create, replace, or clear parameter automation sweeps or step changes over bar ranges! Supports tempo automation via 'master.bpm' (65..200, holds 'to' BPM after endBar; supports 'linear'|'exp'|'smooth'|'step'), 'master.cutoffHz', 'master.volume', 'fx.reverbMix', 'fx.delayMix', 'fx.chorus', 'fx.gatedReverb', 'fx.lofi', and '<track>.<cutoffHz|volume|pan|reverb|delay|drive|tranceGate|lfoDepth>'. Unknown targets return an error.",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["add", "replace", "clear"] },
          target: { type: "string", description: "Whitelisted param path: 'master.bpm' (65..200), 'master.cutoffHz', 'master.volume', 'fx.reverbMix', 'fx.delayMix', 'fx.chorus', 'fx.gatedReverb', 'fx.lofi', or '<track>.<cutoffHz|volume|pan|reverb|delay|drive|tranceGate|lfoDepth>'." },
          startBar: { type: "number", minimum: 0, maximum: 64 },
          endBar: { type: "number", minimum: 0, maximum: 64 },
          from: { type: "number" },
          to: { type: "number" },
          curve: { type: "string", enum: ["linear", "exp", "smooth", "step"] },
          automations: { type: "array", items: AUTOMATION_ITEM_SCHEMA, maxItems: 32 },
        },
        required: ["mode"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `automate ${a.target || a.mode}`,
      run: (args) => {
        const res = engine.setAutomation(args);
        const snap = engine.getSnapshot();
        emitActivity("music_set_automation", args, `auto ${args.target || args.mode} (${res.length})`);
        return { count: res.length, automations: res, tempoMap: snap.tempoMap, loopSeconds: snap.loopSeconds };
      },
    },
    {
      name: "music_set_transition",
      description: "Place or clear studio transitions at any bar boundary (0..63): 'riser' (noise filter build-up leading into bar), 'impact' (sub-drop + crash splash on beat 1), 'downlifter' (falling whoosh), 'snare_roll' (crescendo 16th snare build-up), 'reverse_crash' (suction cymbal swell), or 'tape_stop' (dramatic filter stop before drop).",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["add", "replace", "clear"] },
          bar: { type: "integer", minimum: 0, maximum: 63, description: "0-indexed target bar where the transition lands (e.g. 8 for Part B drop)." },
          type: { type: "string", enum: TRANSITION_TYPES },
          durationBars: { type: "number", minimum: 0.5, maximum: 4 },
          intensity: { type: "number", minimum: 0.2, maximum: 1.0 },
          transitions: { type: "array", items: TRANSITION_ITEM_SCHEMA, maxItems: 32 },
        },
        required: ["mode"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `transition ${a.type || a.mode} @ bar ${(a.bar ?? 0) + 1}`,
      run: (args) => {
        const res = engine.setTransition(args);
        emitActivity("music_set_transition", args, `${args.type || args.mode} @ B${(args.bar ?? 0) + 1}`, ["drums"]);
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
          fromBar: { type: "integer", minimum: 0, maximum: 63 },
          toBar: { type: "integer", minimum: 0, maximum: 63 },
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
      description: "Write, append, replace (for the whole song or a single bar 0..63), or clear the melody on 'lead' or any custom track (e.g. 'track_1') using readable note names like 'A4', 'D5', 'F5', 'Bb4' (or MIDI 48..96).",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["replace", "append", "clear"] },
          track: { type: "string", description: "Target track id: 'lead' (default) or a custom track id like 'track_1'." },
          bar: { type: "integer", minimum: 0, maximum: 63, description: "Optional 0-indexed bar (0..63) to replace or clear exclusively." },
          notes: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 256 },
        },
        required: ["mode"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `${a.mode} ${a.track || "lead"} melody (${a.notes?.length || 0} notes)`,
      run: (args) => {
        const res = engine.setMelody(args);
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
          bars: { type: "array", items: { type: "integer", minimum: 0, maximum: 63 } },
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
      description: "Add a new custom editable melodic track (up to 4 extra tracks, 9 total) with its own WebAudio strip, MIT sampled instrument (piano, harp, synth_strings, epiano, pad_warm, synth_bass, lead_saw), Mute/Solo, clip toggles, and Piano Roll notes.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short display name for the new track (e.g. 'Piano', 'Counter', 'Harp')." },
          instrument: { type: "string", enum: INSTRUMENT_IDS },
          notes: { type: "array", items: LEAD_NOTE_SCHEMA, maxItems: 96 },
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
      description: "Start a clean, blank song from scratch (clears custom tracks, drums, bass, arp, pads & lead, sets title, 4..64 bars and BPM ready for building a brand-new track).",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 48 },
          bars: { type: "integer", minimum: 4, maximum: 64 },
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
