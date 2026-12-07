# Public Audio Pack Licenses

Every file in `docs/audio-pack/` and `docs/vendor/` is explicitly licensed for redistribution:

| Files | License | Author / Source | Notes |
| --- | --- | --- | --- |
| `ir/synth_*.wav` (6 files) | MIT | Grzegorz Tańczyk (FX Lab synth) | Procedural stereo IRs (small room, hall, cave, open field, canyon, city) |
| `instruments/<studio-16>/*.ogg` (155 files across 16 core instruments) | CC-BY 3.0 | [`nbrosowsky/tonejs-instruments`](https://github.com/nbrosowsky/tonejs-instruments) (University of Iowa MIS, Karoryfer Samples, Versilian Studios VSCO 2 CE, Freesound) | Real studio multi-sample recordings (8–10 anchors each, silence-trimmed & normalized to `-1 dB`): Acoustic Guitar (`guitar_steel` — Iowa MIS), Nylon Guitar (`guitar_nylon` — Freesound `11573__quartertone`), Electric Guitar (`guitar_clean` + amp-modeled `guitar_jazz`, `guitar_overdrive`, `guitar_dist` — Karoryfer), Electric Bass (`finger_bass` — Karoryfer), Saxophone (`alto_sax`, `tenor_sax` — Karoryfer), Cello (`cello` — Freesound `12408__flcellogrl`), Grand Piano (`piano`), Violin (`violin`), Contrabass (`contrabass`, `acoustic_bass`), Trumpet (`trumpet`), Trombone (`trombone`), French Horn (`french_horn`), Concert Flute (`flute`), Clarinet (`clarinet`), Orchestral Harp (`harp`), Pipe Organ (`church_organ` — VSCO 2 CE). |
| `instruments/<other-48>/*.ogg` (224 files across 48 instruments) | MIT | Frank Wen (`FluidR3_GM`) via `gleitz/midi-js-soundfonts` | Normalized multi-sample anchor notes (`C2–G5`), OGG Vorbis, lazy-loaded on demand across synths, keys, basses, brass, world & folk instruments. |
| `drums/*.ogg` (8 files) | Public Domain | LinnDrum LM-2 (`oramics/sampled`, `machines.hyperreal.org`) | 8 classic 80s LinnDrum one-shots (`kick`, `snare`, `clap`, `hat_closed`, `hat_open`, `tom_hi/mid/lo`) |
| `drums/tr505/*.ogg` (8 files) | Public Domain | Roland TR-505 (`oramics/sampled`, `progsounds.com`) | 8 vintage 1986 PCM drum machine one-shots |
| `drums/cr78/*.ogg` (8 files) | Public Domain | Roland CompuRhythm CR-78 (`oramics/sampled`, `boxedear.com`) | 8 vintage 1978 analog drum machine one-shots |
| `drums/acoustic/*.ogg` (8 files) | CC-BY 3.0 | Pearl Master Studio Pack 1 by **enoe** (`oramics/sampled`, `audio.ibeat.org`) | 8 acoustic studio drum kit one-shots |
| `../vendor/lame.min.js` | LGPL-3.0 | `lamejs` v1.2.1 (LAME MP3 encoder JS port) | Dynamically loaded on demand solely when the user exports MP3 audio in Music Lab. |

### Attribution Notices

- **Real Studio Instruments (CC-BY 3.0):** Sourced via [`nbrosowsky/tonejs-instruments`](https://github.com/nbrosowsky/tonejs-instruments) under **Creative Commons Attribution 3.0 (CC-BY 3.0)**, compiling recordings from **University of Iowa Electronic Music Studios**, **Karoryfer Samples**, **Versilian Studios (VSCO 2 Community Edition, CC0)**, and **Freesound** (`quartertone`, `flcellogrl`).
- **FluidR3_GM (MIT):** FluidR3_GM SoundFont by Frank Wen, released under the MIT License (via [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts)).
- **Drum Kits:** **LinnDrum LM-2**, **Roland TR-505**, and **Roland CR-78** one-shots via [`oramics/sampled`](https://github.com/oramics/sampled) (**Public Domain**); **Pearl Master Studio** by **enoe** (**CC-BY 3.0**); **TR-808** & **TR-909** kits are procedural Web Audio synths (MIT, FX Lab).
