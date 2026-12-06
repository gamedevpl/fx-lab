# SFX Generator — RETRO vs LAYERS (FX Lab #37)

Interactive Web Audio sound-design toy comparing two ways games make sound effects:

1. **RETRO (Pure Synthesis):** classic oscillator + pitch slide + LFSR-style noise + lo-fi bitcrush grit + slapback echo + tremor. Instant and unmistakable, yet noticeably thin and repetitive.
2. **LAYERS (3-Layer Acoustic Stack + FX Rack):** three overlapping sound layers — **Attack (transient)**, **Body**, and **Tail** — triggered with subtle per-play pitch wander (±cents) and volume wander (±dB), then shaped through a fixed Web Audio chain:
   - Peak safety gain
   - **3-band EQ** (Low shelf 180 Hz, Mid peak 1250 Hz, High shelf 4400 Hz)
   - **Soft-clip saturation** (`WaveShaperNode`, 2× oversampled tanh warmth)
   - **Glue compression** (`DynamicsCompressorNode`)
   - **Real-room reverb** (`ConvolverNode` using stereo impulse responses: Small Room, Concert Hall, Deep Cave)
   - **Brickwall safety limiter** (ceiling `<= -1.2 dBFS`)

## Loudness targets

- Individual one-shot layers are normalized to peak **`<= -1.0 dBFS`** (`-1.5` to `-5.0 dBFS` verified across all layers) so summing three layers into the FX rack stays clean without clipping.
- Longer tails and room decays target roughly **`-16 LUFS`** integrated where measurable (`[H]` studio convention for interactive web playback; short transients are peak-normalized rather than loudness-smashed).

## Controls & URL sharing

- Switch between **RETRO** and **LAYERS**, or toggle **Compare / Split (`S`)** to click the left half (cheap synth) and right half (layered + room reverb) side by side.
- Drop any local audio file onto the Attack / Body / Tail slots to audition your own recordings locally in the browser (never uploaded).
- Settings are reflected in the URL (`?mode=layers&split=1&ir=synth_hall&rv=0.42`) so you can share presets cleanly.
- **No audio export:** this lab is an interactive sound-design toy, not an asset generator; no WAV download or isolated audio export is provided.
- Append `?short=1` for a 15-second vertical cheap-vs-good demonstration tour (starts on tap with sound enabled).

## Licensing note

The code in `docs/effects/sfxgen/` and the procedural stereo impulse responses in `docs/audio-pack/ir/` are MIT licensed (see root `LICENSE` and `docs/audio-pack/LICENSE-SAMPLES.md`).
The built-in audio assets inside `docs/audio-pack-eleven/` are **All rights reserved** and are **not** covered by the repository's MIT license — see `docs/audio-pack-eleven/LICENSE`.
