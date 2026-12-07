# Public Audio Pack Licenses

Every file in `docs/audio-pack/` is explicitly licensed for redistribution:

| Files | License | Author / Source | Notes |
| --- | --- | --- | --- |
| `ir/synth_*.wav` (6 files) | MIT | Grzegorz Tańczyk (FX Lab synth) | Procedural stereo IRs (small room, hall, cave, open field, canyon, city) |
| `instruments/<id>/*.ogg` (299 files across 64 instruments) | MIT | Frank Wen (`FluidR3_GM`) via `gleitz/midi-js-soundfonts` | Normalized multi-sample anchor notes (`C2–G5`), OGG Vorbis, lazy-loaded on demand across 7 categories: Guitars & Plucked (`guitar_steel`, `guitar_nylon`, `guitar_clean`, `guitar_jazz`, `guitar_muted`, `guitar_overdrive`, `guitar_dist`, `harp`, `banjo`, `pizzicato`), Bass (`synth_bass`, `synth_bass_2`, `acoustic_bass`, `finger_bass`, `picked_bass`, `fretless_bass`, `slap_bass`, `slap_bass_2`), Sax/Brass/Winds (`alto_sax`, `tenor_sax`, `soprano_sax`, `baritone_sax`, `trumpet`, `trombone`, `french_horn`, `brass_section`, `flute`, `clarinet`, `oboe`), Keys & Folk (`piano`, `bright_piano`, `honkytonk`, `epiano`, `dx7_ep`, `clavinet`, `harpsichord`, `rock_organ`, `church_organ`, `accordion`, `harmonica`, `vibraphone`, `marimba`, `music_box`), 80s Synths & Pads (`synth_strings`, `pad_warm`, `lead_saw`, `lead_square`, `synth_brass`, `pad_poly`, `pad_choir`, `fx_crystal`, `fx_atmo`), Orchestra & Choir (`strings`, `tremolo_strings`, `violin`, `cello`, `contrabass`, `choir`, `timpani`), and World (`sitar`, `koto`, `kalimba`, `pan_flute`, `steel_drums`). |
| `drums/*.ogg` (8 files) | Public Domain | LinnDrum LM-2 (`oramics/sampled`, `machines.hyperreal.org`) | 8 classic 80s LinnDrum one-shots (`kick`, `snare`, `clap`, `hat_closed`, `hat_open`, `tom_hi/mid/lo`) |
| `drums/tr505/*.ogg` (8 files) | Public Domain | Roland TR-505 (`oramics/sampled`, `progsounds.com`) | 8 vintage 1986 PCM drum machine one-shots |
| `drums/cr78/*.ogg` (8 files) | Public Domain | Roland CompuRhythm CR-78 (`oramics/sampled`, `boxedear.com`) | 8 vintage 1978 analog drum machine one-shots |
| `drums/acoustic/*.ogg` (8 files) | CC-BY 3.0 | Pearl Master Studio Pack 1 by **enoe** (`oramics/sampled`, `audio.ibeat.org`) | 8 acoustic studio drum kit one-shots |

### FluidR3_GM MIT Notice

FluidR3_GM SoundFont by Frank Wen, released under the MIT License (via [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts)). Subset of 34 instruments converted to normalized OGG anchors for web playback in FX Lab.

### Drum Kits Notice

- **LinnDrum LM-2**, **Roland TR-505**, and **Roland CR-78** one-shots sourced from [`oramics/sampled`](https://github.com/oramics/sampled) under **Public Domain**.
- **Pearl Master Studio** acoustic drum one-shots by **enoe** sourced from [`oramics/sampled`](https://github.com/oramics/sampled/tree/master/DRUMS/pearl-master-studio) under **Creative Commons Attribution 3.0 (CC-BY 3.0)**.
- **Roland TR-808** and **Roland TR-909** kits in Music Lab are pure procedural Web Audio synthesizers (MIT, FX Lab).
