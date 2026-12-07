// FX Lab #39 (Music Lab) — Unified 14-Tool AI Composer & Live-Mixing Suite.
// Powers THREE control paths with one canonical JSON Schema definition:
//   1. WebMCP (document.modelContext / navigator.modelContext via genaicode-browser.js exposeWebMcp)
//   2. In-Browser FX Lab Mascot (docs/src/assistant.js)
//   3. Claude in Chrome & scripts via window.FXLAB.music + accessible data-music-* DOM controls.

import { exposeWebMcp, webMcpSupported, argumentProblems } from "../../vendor/genaicode-browser.js";
import { MUSIC_PRESETS, TRACK_META, INSTRUMENTS, DRUM_KITS, CHORD_MOODS, ARP_STYLES } from "./presets.js?v=12";

const TRACK_IDS = TRACK_META.map((t) => t.id);
const INSTRUMENT_IDS = INSTRUMENTS.map((i) => i.id);
const DRUM_KIT_IDS = DRUM_KITS.map((k) => k.id);
const ALL_SOUND_IDS = [...INSTRUMENT_IDS, ...DRUM_KIT_IDS];
const PRESET_IDS = MUSIC_PRESETS.map((p) => p.id);
const MOOD_IDS = Object.keys(CHORD_MOODS);
const ARP_IDS = Object.keys(ARP_STYLES);
const IR_IDS = ["synth_city", "synth_hall", "synth_small_room", "synth_cave", "synth_canyon", "synth_open_field"];

const LEAD_NOTE_SCHEMA = {
  type: "object",
  properties: {
    bar:  { type: "integer", minimum: 0, maximum: 63, description: "0-indexed bar number (0..63)." },
    step: { type: "integer", minimum: 0, maximum: 15, description: "0-indexed 16th-note step inside the bar (0..15)." },
    note: { type: "string", description: "Readable pitch name like 'A4', 'D5', 'Bb4', 'F#4' (preferred over midi)." },
    midi: { type: "integer", minimum: 48, maximum: 96, description: "Optional MIDI note number (48..96) if 'note' is omitted." },
    dur:  { type: "integer", minimum: 1, maximum: 16, description: "Duration in 16th-note steps (default 4 = quarter note)." },
    vel:  { type: "number", minimum: 0.15, maximum: 1.0, description: "Note velocity 0.15..1.0 (default 0.78)." },
  },
  required: ["bar", "step"],
  additionalProperties: false,
};

const DRUMS_SCHEMA = {
  type: "object",
  description: "16-character step strings where 'x' = hit and '.' = rest (e.g. 'x...x...x...x...').",
  properties: {
    kick:  { type: "string", minLength: 16, maxLength: 16 },
    snare: { type: "string", minLength: 16, maxLength: 16 },
    hat:   { type: "string", minLength: 16, maxLength: 16 },
    tom:   { type: "string", minLength: 16, maxLength: 16 },
  },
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
      description: "Read the complete live DAW state: active preset, play/pause, BPM, bars (8 or 16), sectionSplitBar, current bar & chord, full chord list, drum 16-step patterns, bassSteps, arpPattern, readable leadPhrase melody notes, clip arrangement, all 5 track strips, and 80s FX rack.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      write: false,
      run: () => {
        const snap = engine.getSnapshot();
        emitActivity("music_get_mix", {}, `${snap.bars} bars · ${snap.bpm} BPM`);
        return snap;
      },
    },
    {
      name: "music_transport",
      description: "Control playback transport: play, pause, stop (rewind to bar 1), toggle, seekBar (jump immediately to 0-indexed bar 0..63), or switch sound mode ('analog' | 'retro').",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["play", "pause", "stop", "toggle"] },
          mode: { type: "string", enum: ["analog", "retro"] },
          seekBar: { type: "integer", minimum: 0, maximum: 63 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `transport ${a.action || ""} ${a.seekBar !== undefined ? `bar ${a.seekBar + 1}` : ""}`.trim(),
      run: ({ action, mode, seekBar }) => {
        if (mode) engine.setMode(mode);
        if (typeof seekBar === "number") engine.seekBar(seekBar);
        if (action === "play") engine.start();
        else if (action === "pause") engine.stop(false);
        else if (action === "stop") engine.stop(true);
        else if (action === "toggle") engine.togglePlay();
        const snap = engine.getSnapshot();
        emitActivity("music_transport", { action, mode, seekBar }, `${snap.playing ? "Playing" : "Paused"} · Bar ${snap.currentBar}`);
        return { playing: snap.playing, mode: snap.mode, bpm: snap.bpm, currentBar: snap.currentBar, currentChord: snap.currentChord };
      },
    },
    {
      name: "music_set_track",
      description: `Mix any track (drums, bass, pads, arp, lead, or custom track_1..4): volume (0..1.2), mute, solo, pan (-1..1), cutoffHz (180..18000), reverb/delay sends (0..1), or swap sound: 34 MIT instruments (${INSTRUMENT_IDS.join(", ")}) on melodic tracks, or 6 drum kits (${DRUM_KIT_IDS.join(", ")}) on 'drums'.`,
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string", description: "Track id: drums, bass, pads, arp, lead, or a custom track id like track_1." },
          volume: { type: "number", minimum: 0, maximum: 1.2 },
          mute: { type: "boolean" },
          solo: { type: "boolean" },
          pan: { type: "number", minimum: -1, maximum: 1 },
          cutoffHz: { type: "number", minimum: 180, maximum: 18000 },
          reverb: { type: "number", minimum: 0, maximum: 1 },
          delay: { type: "number", minimum: 0, maximum: 1 },
          instrument: { type: "string", enum: ALL_SOUND_IDS },
        },
        required: ["track"],
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `mix track ${a.track}`,
      run: (args) => {
        const res = engine.setTrack(args.track, args);
        const detail = args.mute !== undefined
          ? `${args.track} ${args.mute ? "muted" : "unmuted"}`
          : args.solo !== undefined
            ? `${args.track} ${args.solo ? "solo" : "unsolo"}`
            : args.instrument
              ? `${args.track} → ${args.instrument}`
              : `${args.track} mixed`;
        emitActivity("music_set_track", args, detail, [args.track]);
        return res;
      },
    },
    {
      name: "music_set_fx",
      description: "Tune the 80s Analog Master FX Rack, tempo, and room IR live: bpm (65..160), swing (0..0.3), gatedReverb (0..1), chorus (0..1), tapeWarmth (0..1), delayMix (0..1), reverbMix (0..1), masterCutoffHz (500..18000), irId, or mode ('analog' | 'retro').",
      inputSchema: {
        type: "object",
        properties: {
          bpm: { type: "number", minimum: 65, maximum: 160 },
          swing: { type: "number", minimum: 0, maximum: 0.3 },
          gatedReverb: { type: "number", minimum: 0, maximum: 1 },
          chorus: { type: "number", minimum: 0, maximum: 1 },
          tapeWarmth: { type: "number", minimum: 0, maximum: 1 },
          delayMix: { type: "number", minimum: 0, maximum: 1 },
          reverbMix: { type: "number", minimum: 0, maximum: 1 },
          masterCutoffHz: { type: "number", minimum: 500, maximum: 18000 },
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
      description: "Compose a brand-new 4..64-bar full song from scratch (or overhaul the current track) in a single atomic call: bpm, bars (4..64), chords, drums (16-step kick/snare/hat/tom), bassSteps (16 semitone offsets, -1=rest), arpStyle/arpPattern, leadPhrase (melody notes with readable names like 'D5', 'Bb4'), clip arrangement (intro/breakdown/drop), instruments (34 MIT instruments + 6 drum kits), and 80s FX.",
      inputSchema: {
        type: "object",
        properties: {
          bpm: { type: "number", minimum: 65, maximum: 160 },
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
              delayMix: { type: "number", minimum: 0, maximum: 1 },
              reverbMix: { type: "number", minimum: 0, maximum: 1 },
              masterCutoffHz: { type: "number", minimum: 500, maximum: 18000 },
            },
            additionalProperties: false,
          },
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
      description: "Extend the current song by APPENDING a brand-new section (Part B, Part C, Part D, Bridge, Solo, Outro — 2..16 bars each, up to 64 bars total!) keeping all earlier sections intact! Pass replaceLast: true or startBar to overwrite an existing section instead. Accepts name, chords, leadPhrase (bar indices 0..N-1 relative to the new section), optional customNotes ({ track_1: [...] }), per-track clip flags, and jumps right to the new section.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Optional short section label like 'C', 'Bridge', 'Chorus', 'Solo', 'Outro'." },
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 16 },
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
      description: "Start a clean, blank song from scratch (clears custom tracks, drums, bass, arp, pads & lead, sets 4..64 bars and BPM ready for building a brand-new track).",
      inputSchema: {
        type: "object",
        properties: {
          bars: { type: "integer", minimum: 4, maximum: 64 },
          bpm: { type: "number", minimum: 65, maximum: 160 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `start new ${a.bars || 8}-bar song`,
      run: (args = {}) => {
        const snap = engine.newSong(args);
        emitActivity("music_new_song", args, `new ${snap.bars}-bar song · ${snap.bpm} BPM`, TRACK_IDS);
        return { bars: snap.bars, bpm: snap.bpm, chords: snap.chords, playing: snap.playing };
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
