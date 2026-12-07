// FX Lab #39 (Music Lab) — Unified AI Live-Mixing Tool Suite.
// Powers THREE control paths with one canonical JSON Schema definition:
//   1. WebMCP (document.modelContext / navigator.modelContext via genaicode-browser.js exposeWebMcp)
//   2. In-Browser FX Lab Mascot (docs/src/assistant.js)
//   3. Claude in Chrome & scripts via window.FXLAB.music + accessible data-music-* DOM controls.

import { exposeWebMcp, webMcpSupported, argumentProblems } from "../../vendor/genaicode-browser.js";
import { MUSIC_PRESETS, TRACK_META, INSTRUMENTS, CHORD_MOODS, ARP_STYLES } from "./presets.js";

const TRACK_IDS = TRACK_META.map((t) => t.id);
const INSTRUMENT_IDS = INSTRUMENTS.map((i) => i.id);
const PRESET_IDS = MUSIC_PRESETS.map((p) => p.id);
const MOOD_IDS = Object.keys(CHORD_MOODS);
const ARP_IDS = Object.keys(ARP_STYLES);

export function createMusicTools({ engine, onPresetSelect, onVisualAction }) {
  let unregisterWebMcp = null;
  let webMcpRegistered = false;
  let lastCall = null;

  function emitActivity(tool, args, summary) {
    lastCall = { tool, args, summary, ts: Date.now() };
    onVisualAction?.(lastCall);
  }

  const tools = [
    {
      name: "music_get_mix",
      description: "Read the complete live state of Music Lab: active preset, play/pause status, BPM, current bar & chord, 8-bar progression, all 5 track strips (drums, bass, pads, arp, lead) with volume/mute/solo/pan/cutoffHz/instrument, and 80s analog FX rack levels (gatedReverb, chorus, tapeWarmth, delayMix, reverbMix, masterCutoffHz).",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      write: false,
      run: () => {
        const snap = engine.getSnapshot();
        emitActivity("music_get_mix", {}, `${snap.presetId} · ${snap.bpm} BPM`);
        return snap;
      },
    },
    {
      name: "music_transport",
      description: "Control Music Lab playback transport: play, pause, stop (rewind to bar 1), toggle, or switch between 'analog' (80s analog + MIT multi-samples) and 'retro' (8-bit chip synth).",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["play", "pause", "stop", "toggle"] },
          mode: { type: "string", enum: ["analog", "retro"] },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `transport ${a.action || ""} ${a.mode || ""}`.trim(),
      run: ({ action, mode }) => {
        if (mode) engine.setMode(mode);
        if (action === "play") engine.start();
        else if (action === "pause") engine.stop(false);
        else if (action === "stop") engine.stop(true);
        else if (action === "toggle") engine.togglePlay();
        const snap = engine.getSnapshot();
        emitActivity("music_transport", { action, mode }, `${snap.playing ? "Playing" : "Paused"} · ${snap.mode}`);
        return { playing: snap.playing, mode: snap.mode, bpm: snap.bpm, currentBar: snap.currentBar };
      },
    },
    {
      name: "music_set_track",
      description: "Mix one of the 5 live stems (drums, bass, pads, arp, lead): change volume (0..1.2), mute, solo, stereo pan (-1..1), filter cutoffHz (180..18000), reverb/delay sends (0..1), or swap the sampled MIT instrument (synth_strings, pad_warm, epiano, synth_bass, lead_saw, piano, harp).",
      inputSchema: {
        type: "object",
        properties: {
          track: { type: "string", enum: TRACK_IDS },
          volume: { type: "number", minimum: 0, maximum: 1.2 },
          mute: { type: "boolean" },
          solo: { type: "boolean" },
          pan: { type: "number", minimum: -1, maximum: 1 },
          cutoffHz: { type: "number", minimum: 180, maximum: 18000 },
          reverb: { type: "number", minimum: 0, maximum: 1 },
          delay: { type: "number", minimum: 0, maximum: 1 },
          instrument: { type: "string", enum: INSTRUMENT_IDS },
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
              : `${args.track} updated`;
        emitActivity("music_set_track", args, detail);
        return res;
      },
    },
    {
      name: "music_set_fx",
      description: "Dial the 80s Analog Master FX Rack and tempo live: bpm (65..160), swing (0..0.3), gatedReverb (0..1), chorus (0..1), tapeWarmth (0..1), delayMix (0..1), reverbMix (0..1), masterCutoffHz (500..18000), or mode ('analog' | 'retro').",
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
          mode: { type: "string", enum: ["analog", "retro"] },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `tune FX (${Object.keys(a).join(", ")})`,
      run: (args) => {
        const res = engine.setFx(args);
        const key0 = Object.keys(args)[0] || "fx";
        emitActivity("music_set_fx", args, `${key0} = ${args[key0]}`);
        return res;
      },
    },
    {
      name: "music_remix_pattern",
      description: "Remix the live 8-bar arrangement without stopping playback: pick a chord mood ('midnight', 'nostalgic', 'dreamier', 'darker', 'uplifting', 'dorian'), pass custom chord symbols (e.g. ['Dm7','Dm7','C','C','Gm7','Gm7','Am7','Am7']), change arpStyle ('midnight8', 'slow8', 'dreamy', 'driving16', 'sparse', 'off'), change drumIntensity ('minimal', 'standard', 'driving'), or transposeSemitones (-12..12).",
      inputSchema: {
        type: "object",
        properties: {
          mood: { type: "string", enum: MOOD_IDS },
          chords: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 8 },
          arpStyle: { type: "string", enum: ARP_IDS },
          drumIntensity: { type: "string", enum: ["minimal", "standard", "driving"] },
          transposeSemitones: { type: "integer", minimum: -12, maximum: 12 },
        },
        additionalProperties: false,
      },
      write: true,
      summary: (a) => `remix pattern (${Object.keys(a).join(", ")})`,
      run: (args) => {
        const res = engine.remixPattern(args);
        const tag = args.mood || args.arpStyle || args.drumIntensity || (args.transposeSemitones ? `${args.transposeSemitones > 0 ? "+" : ""}${args.transposeSemitones} st` : "chords");
        emitActivity("music_remix_pattern", args, `remix: ${tag}`);
        return res;
      },
    },
    {
      name: "music_load_preset",
      description: `Switch to one of the 5 built-in 8-bar Music Lab presets & matching 3D worlds: ${PRESET_IDS.join(", ")}.`,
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
        emitActivity("music_load_preset", { preset }, `preset → ${preset}`);
        return { presetId: snap.presetId, bpm: snap.bpm, worldId: snap.worldId, playing: snap.playing };
      },
    },
    {
      name: "music_trigger_fill",
      description: "Queue an immediate 80s Simmons tom & gated-snare drum fill on the next beat.",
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
        emitActivity("music_trigger_fill", { steps }, "80s drum fill!");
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
      // Non-destructive live music mixing — auto-approve so WebMCP agents can remix smoothly!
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
