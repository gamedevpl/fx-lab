<div align="center">

# Music Lab — 80s Synthwave & Live AI Mixer (WebMCP)

**Interactive 5-track Web Audio + WebGL2 music studio starting on nostalgic 100 BPM 80s synthwave (~19.2 s 8-bar seamless loop), powered by MIT `FluidR3_GM` multi-samples, true gated reverb drums, Juno stereo chorus, dotted-8th ping-pong tape delay, 8-bit `A|B Split`, scale-locked 3D jamming, and live AI remixing via WebMCP, the built-in Mascot, or Claude in Chrome.**

[**Launch Live Sandbox ↗**](https://gamedevpl.github.io/fx-lab/music/) · [8-Bit vs 80s Analog Split ↗](https://gamedevpl.github.io/fx-lab/music/?step=M1&mode=analog&split=1&pos=0.5) · [Cozy Meadow (Piano & Harp) ↗](https://gamedevpl.github.io/fx-lab/music/?step=M3) · [All 39 FX Lab effects](../../../README.md)

<br>

<a href="https://gamedevpl.github.io/fx-lab/music/">
  <img src="../../og-music.png" alt="Music Lab — 80s Synthwave 5-Track Mixer over Live Real-Time 3D Neon Alley with WebMCP AI Tools" width="760">
</a>

*`Space` to Play/Pause · `F` for an 80s Simmons tom & gated-snare fill · Click or drag the 3D scene to jam in key · `S` for live 8-Bit vs 80s Analog split-screen.*

</div>

---

## Default Track: 80s Synthwave (100 BPM · 8 Bars · 19.2 s Loop)

Opens directly into a nostalgic, dreamy instrumental synthwave arrangement (`Am9 → Fmaj7 → Cmaj7 → G6 → Fmaj7 → Dm9 → Am9 → E7sus4`) running at **100 BPM** (`19.2 s` per 8-bar cycle) inside FX Lab's real-time Vice City Neon Alley:

- **5 Live Stems (`Drums`, `Bass`, `Pads`, `Arp`, `Lead`):** Independent Mute (`M`), Solo (`S`), Volume fader, live GPU VU bar, per-track lowpass filter, stereo pan, reverb/delay sends, and hot-swappable MIT multi-sampled instruments.
- **80s Analog DSP Rack (`engine.js`):**
  - **True 80s Gated Reverb Bus:** Custom 255 ms stereo impulse with flat dense hall body (`185 ms`) and sharp 35 ms exponential gate cutoff fed by snare & Simmons toms.
  - **Juno-106 Stereo Chorus:** Dual quadrature LFO-modulated delay lines (`12 ms` L / `17 ms` R at `0.42–0.49 Hz`) on pads & lead.
  - **Tempo-Synced Dotted-8th Ping-Pong Tape Delay:** Auto-locks to `(60 / BPM) × 0.75` with warm `2.6 kHz` lowpass feedback.
  - **4× Oversampled `tanh` Tape Warmth + Stereo Hall IR Convolver + Glue Compressor (`-14 dB`) + Brickwall Safety Limiter (`-2.0 dB`).**
- **Two Voices Under One Clock (`A|B Split`):** Flip live between **80s Analog + Multi-Samples** and an authentic **8-Bit Chip Synth** (square/triangle/noise) on the exact same 128-step lookahead scheduler without dropping a beat.

## 5 Built-In 8-Bar Presets & Hosted 3D FX Lab Worlds

Zero static raster backdrops — `music/index.js` reuses `createFoleyRenderer3D` (`../sfxgen/renderer3d.js`) to host FX Lab's live real-time WebGL2 worlds with beat-synced 3D scene-space acoustic waves:

| Step | Preset | Tempo & Key | Instruments (`FluidR3_GM` MIT + Analog) | Hosted Real-Time 3D World |
| --- | --- | --- | --- | --- |
| `M1` | **80s Synthwave** | `100 BPM` · A Minor | Warm Pad, 80s EP, Synth Bass, Gated 80s Kit | [Neon Alley](../neon/) (`synth_city`) |
| `M2` | **Midnight Outrun** | `108 BPM` · F Minor | Saw Lead, 16th Arp, Driving Bass, Heavy Gated Snare | [Reflections Chamber](../reflections/) (`synth_cave`) |
| `M3` | **Cozy RPG Meadow** | `92 BPM` · G Pentatonic | Grand Piano, Orchestral Harp, Warm Pad, Soft Kit | [15K-Blade Meadow](../grass/) (`synth_open_field`) |
| `M4` | **Cathedral Dream** | `84 BPM` · D Dorian | Lush Warm Pad, Echoing Harp, Cathedral Hall IR | [Volumetric Fog Cathedral](../fog/) (`synth_hall`) |
| `M5` | **Alpine Horizon** | `104 BPM` · E Minor | Grand Piano, Saw Lead, Warm Pad, Canyon Echo | [Volumetric Clouds Valley](../clouds/) (`synth_canyon`) |

## 3-Way Live AI Mixing (WebMCP · Mascot · Claude in Chrome)

Music Lab exposes **7 live mixing tools** from a single canonical JSON Schema definition (`tools.js`):

1. **WebMCP (`document.modelContext` / `navigator.modelContext`):** Automatically registered via `exposeWebMcp` (`docs/vendor/genaicode-browser.js`) whenever Music Lab is active and cleanly unregistered on leave. Any WebMCP-enabled browser agent can inspect and remix the live track directly.
2. **In-Browser FX Lab Mascot (`docs/src/assistant.js`):** When Music Lab is open, the Mascot dynamically gains all 7 `music_*` tools plus music-focused prompt chips (*"Make it darker & 90 BPM"*, *"Mute drums & boost chorus"*, *"Fire an 80s drum fill"*).
3. **Claude in Chrome / DOM / `window.FXLAB.music`:** Every fader, mute/solo toggle, transport button, and FX slider carries clean `data-music-*` and `aria-label` attributes, and `window.FXLAB.music.callTool(name, args)` invokes the exact same validated tools. Touched faders flash cyan live so you can watch the AI mix in real time.

| Tool | What it does | Example arguments |
| --- | --- | --- |
| `music_get_mix` | Read full live state (BPM, bar, chord, 5 stems, 80s FX rack) | `{}` |
| `music_transport` | Play, pause, stop, toggle, or switch `analog` / `retro` mode | `{ "action": "play", "mode": "analog" }` |
| `music_set_track` | Mix `drums`, `bass`, `pads`, `arp`, `lead` (volume, mute, solo, pan, cutoffHz, reverb, delay, instrument) | `{ "track": "drums", "mute": true }` |
| `music_set_fx` | Dial tempo (`65–160 BPM`), `gatedReverb`, `chorus`, `tapeWarmth`, `delayMix`, `reverbMix`, `masterCutoffHz` | `{ "bpm": 90, "gatedReverb": 0.9, "chorus": 0.85 }` |
| `music_remix_pattern` | Change chord `mood` (`nostalgic`, `dreamier`, `darker`, `uplifting`, `dorian`), custom `chords`, `arpStyle`, `drumIntensity`, or `transposeSemitones` | `{ "mood": "darker", "arpStyle": "driving16" }` |
| `music_load_preset` | Switch to any of the 5 presets (`synthwave80s`, `midnight_drive`, `cozy_meadow`, `cathedral_dream`, `alpine_horizon`) | `{ "preset": "cozy_meadow", "autoplay": true }` |
| `music_trigger_fill` | Queue an immediate 80s Simmons tom & gated-snare drum fill | `{ "steps": 4 }` |

## Files

- [`index.js`](./index.js) — 3D world host (`createFoleyRenderer3D`), live waveform & scale-locked jam sparks overlay, compact 5-track mixer deck, `Tune 80s FX` drawer, and URL settings sync (no audio export)
- [`engine.js`](./engine.js) — Lookahead 128-step Web Audio scheduler, `FluidR3_GM` multi-sample pitch-shifting sampler, 80s analog DSP rack (gated reverb, Juno chorus, dotted-8th ping-pong delay, tape warmth, hall IR), and 8-bit chip mode
- [`tools.js`](./tools.js) — 7 JSON-Schema AI mixing tools registered with WebMCP (`exposeWebMcp`), FX Lab Mascot, and `window.FXLAB.music`
- [`presets.js`](./presets.js) — Chord symbol parser, scales, 5 eight-bar presets, chord moods, and arpeggio patterns
- [`../../audio-pack/instruments/`](../../audio-pack/instruments/) — 28 normalized MIT OGG sample anchors (`404 KB` total) across 6 instruments (`pad_warm`, `epiano`, `synth_bass`, `lead_saw`, `piano`, `harp`)

## Licensing & Scope Note

- All code in `docs/effects/music/` is **MIT licensed** (see root [`LICENSE`](../../../LICENSE)).
- All 28 multi-sample audio anchors in `docs/audio-pack/instruments/` are sourced from **FluidR3_GM** by Frank Wen (MIT License) via `gleitz/midi-js-soundfonts`; full per-file attribution lives in [`docs/audio-pack/LICENSE-SAMPLES.md`](../../audio-pack/LICENSE-SAMPLES.md).
- Like SFX Lab, Music Lab is an interactive real-time sandbox with shareable settings URLs — **no WAV/audio download export is provided**.
