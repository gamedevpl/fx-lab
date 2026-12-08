// FX Lab #39 (Music Lab) — Musical Presets, Chord Voicings, Scales & Default 80s Synthwave Track.
// Default track: 80s Synthwave, 100 BPM, 8 bars (~19.2 s seamless loop), warm analog pads,
// gated reverb drums, slow dreamy arpeggio, nostalgic & dreamy, instrumental.

export const NOTE_TO_SEMI = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, "E#": 5, Fb: 4,
  F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11, "B#": 12, Cb: -1,
};

export function noteToMidi(name) {
  if (typeof name === "number" && Number.isFinite(name)) return Math.round(name);
  const cleaned = String(name || "").trim().replace(/♯/g, "#").replace(/♭/g, "b");
  const m = cleaned.match(/^([A-Ga-g])([#b]?)(-?\d+)$/);
  if (!m) return 60;
  const key = m[1].toUpperCase() + (m[2] || "").toLowerCase();
  const oct = parseInt(m[3], 10);
  const semi = NOTE_TO_SEMI[key];
  if (typeof semi !== "number") return 60;
  return (oct + 1) * 12 + semi;
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Parse chord symbols like "Am9", "C#m7", "G#m", "F#maj7", "Am/E", "C/G", "E5" -> MIDI voicings!
export function parseChordSymbol(sym, rootOct = 3) {
  const fullStr = String(sym || "Am9").trim().replace(/♯/g, "#").replace(/♭/g, "b");
  const slashParts = fullStr.split("/");
  const s = (slashParts[0] || "Am9").trim();
  const slashBassStr = slashParts.length > 1 ? slashParts[1].trim() : "";

  const m = s.match(/^([A-Ga-g])([#b]?)(.*)$/);
  if (!m) return { symbol: "Am9", bass: 45, pad: [57, 60, 64, 67, 71], arp: [69, 72, 76, 79, 83] };
  const rootName = m[1].toUpperCase() + (m[2] || "").toLowerCase();
  const qual = (m[3] || "").toLowerCase();
  const rawSemi = NOTE_TO_SEMI[rootName];
  const semi = (((typeof rawSemi === "number" ? rawSemi : 9) % 12) + 12) % 12;
  let bassSemi = semi;
  if (slashBassStr) {
    const bm = slashBassStr.match(/^([A-Ga-g])([#b]?)/);
    if (bm) {
      const bKey = bm[1].toUpperCase() + (bm[2] || "").toLowerCase();
      const bRaw = NOTE_TO_SEMI[bKey];
      if (typeof bRaw === "number") bassSemi = ((bRaw % 12) + 12) % 12;
    }
  }
  const bass = 36 + ((bassSemi >= 7) ? bassSemi - 12 : bassSemi); // keep bass warm in C2..G2 range
  const r = (rootOct + 1) * 12 + semi;

  let intervals;
  if (qual === "5")                intervals = [0, 7, 12, 19, 24];
  else if (qual.includes("dim"))   intervals = [0, 3, 6, 9, 12];
  else if (qual.includes("aug"))   intervals = [0, 4, 8, 12, 16];
  else if (qual.includes("sus4"))  intervals = [0, 5, 7, 10, 14];
  else if (qual.includes("sus2"))  intervals = [0, 2, 7, 12, 14];
  else if (qual.includes("maj9"))  intervals = [0, 4, 7, 11, 14];
  else if (qual.includes("maj7"))  intervals = [0, 4, 7, 11, 12];
  else if (qual.includes("add9"))  intervals = [0, 4, 7, 12, 14];
  else if (qual.includes("m7b5"))  intervals = [0, 3, 6, 10, 12];
  else if (qual.includes("m9"))    intervals = [0, 3, 7, 10, 14];
  else if (qual.includes("m7"))    intervals = [0, 3, 7, 10, 12];
  else if (qual.startsWith("m"))   intervals = [0, 3, 7, 12, 15];
  else if (qual.includes("6"))     intervals = [0, 4, 7, 9, 12];
  else if (qual.includes("7"))     intervals = [0, 4, 7, 10, 14];
  else                             intervals = [0, 4, 7, 12, 16];

  const pad = intervals.map((iv) => r + iv);
  if (slashBassStr && bassSemi !== semi) {
    const slashPadBass = bass + 12;
    pad.unshift(slashPadBass);
    pad.length = 5;
  }
  const arp = intervals.map((iv) => r + 12 + iv);
  return { symbol: fullStr, bass, pad, arp };
}

export const DRUM_ROW_KEYS = ["kick", "snare", "clap", "hat", "crash", "tom", "ride", "shaker"];

export const DRUM_KITS = [
  { id: "linndrum",      label: "LinnDrum LM-2 (80s)",        kind: "sampled" },
  { id: "tr808",         label: "Roland TR-808 (Analog)",     kind: "analog" },
  { id: "tr909",         label: "Roland TR-909 (House)",      kind: "analog" },
  { id: "techno_rumble", label: "Berlin Techno 909 + Rumble", kind: "analog" },
  { id: "jungle_break",  label: "Jungle / DnB Breakbeat",     kind: "analog" },
  { id: "tr505",         label: "Roland TR-505 (80s PCM)",    kind: "sampled" },
  { id: "cr78",          label: "Roland CR-78 (1978)",        kind: "sampled" },
  { id: "acoustic",      label: "Acoustic Studio Kit",        kind: "sampled" },
];

export const INSTRUMENTS = [
  // 1. Acoustic & Electric Guitars (10)
  { id: "guitar_steel",     label: "Acoustic Steel Guitar",  group: "Guitars & Plucked", cat: "guitar", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "guitar_nylon",     label: "Acoustic Nylon Guitar",  group: "Guitars & Plucked", cat: "guitar", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "guitar_clean",     label: "Clean Electric Guitar",  group: "Guitars & Plucked", cat: "guitar", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "guitar_jazz",      label: "Jazz Hollowbody Guitar", group: "Guitars & Plucked", cat: "guitar", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "guitar_muted",     label: "Muted Funk Guitar",      group: "Guitars & Plucked", cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "guitar_overdrive", label: "Overdriven Rock Guitar", group: "Guitars & Plucked", cat: "guitar", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "guitar_dist",      label: "Distortion Rock Guitar", group: "Guitars & Plucked", cat: "guitar", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "harp",             label: "Orchestral Harp",        group: "Guitars & Plucked", cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "banjo",            label: "Country Banjo",          group: "Guitars & Plucked", cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "pizzicato",        label: "Pizzicato Strings",      group: "Guitars & Plucked", cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  // 2. Acoustic, Electric & Synth Bass (8)
  { id: "synth_bass",       label: "Analog Synth Bass",      group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "synth_bass_2",     label: "Acid / FM Synth Bass",   group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "acoustic_bass",    label: "Upright Acoustic Bass",  group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "finger_bass",      label: "Electric Finger Bass",   group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "picked_bass",      label: "Picked Rock Bass",       group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "fretless_bass",    label: "Fretless Jazz Bass",     group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "slap_bass",        label: "80s Slap Bass",          group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "slap_bass_2",      label: "Bright Funk Slap Bass",  group: "Bass",              cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  // 3. Sax, Brass & Winds (11)
  { id: "alto_sax",         label: "Alto Saxophone",         group: "Sax, Brass & Winds", cat: "brass", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "tenor_sax",        label: "Tenor Saxophone",        group: "Sax, Brass & Winds", cat: "brass", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "soprano_sax",      label: "Soprano Saxophone",      group: "Sax, Brass & Winds", cat: "brass", anchors: ["C4", "G4", "C5", "G5"] },
  { id: "baritone_sax",     label: "Baritone Saxophone",     group: "Sax, Brass & Winds", cat: "brass", anchors: ["C2", "G2", "C3", "G3", "C4"] },
  { id: "trumpet",          label: "Trumpet",                group: "Sax, Brass & Winds", cat: "brass", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "trombone",         label: "Trombone",               group: "Sax, Brass & Winds", cat: "brass", anchors: ["C2", "G2", "C3", "G3", "C4"] },
  { id: "french_horn",      label: "French Horn",            group: "Sax, Brass & Winds", cat: "brass", anchors: ["C3", "G3", "C4", "G4"] },
  { id: "brass_section",    label: "Full Brass Section",     group: "Sax, Brass & Winds", cat: "brass", anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "flute",            label: "Concert Flute",          group: "Sax, Brass & Winds", cat: "orch",  anchors: ["C4", "G4", "C5", "G5"] },
  { id: "clarinet",         label: "Clarinet",               group: "Sax, Brass & Winds", cat: "orch",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "oboe",             label: "Oboe",                   group: "Sax, Brass & Winds", cat: "orch",  anchors: ["C4", "G4", "C5", "G5"] },
  // 4. Keys, Piano & Folk (14)
  { id: "piano",            label: "Grand Piano",            group: "Keys & Mallets",    cat: "keys",   anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "bright_piano",     label: "Bright Acoustic Piano",  group: "Keys & Mallets",    cat: "keys",   anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "honkytonk",        label: "Honky-Tonk Piano",       group: "Keys & Mallets",    cat: "keys",   anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "epiano",           label: "80s Electric Piano",     group: "Keys & Mallets",    cat: "keys",   anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "dx7_ep",           label: "DX7 FM Electric Piano",  group: "Keys & Mallets",    cat: "keys",   anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "clavinet",         label: "Funk Clavinet",          group: "Keys & Mallets",    cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "harpsichord",      label: "Baroque Harpsichord",    group: "Keys & Mallets",    cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "rock_organ",       label: "Rock Organ",             group: "Keys & Mallets",    cat: "organ",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "church_organ",     label: "Cathedral Pipe Organ",   group: "Keys & Mallets",    cat: "organ",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "accordion",        label: "French Accordion",       group: "Keys & Mallets",    cat: "organ",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "harmonica",        label: "Blues Harmonica",        group: "Keys & Mallets",    cat: "brass",  anchors: ["C4", "G4", "C5", "G5"] },
  { id: "vibraphone",       label: "Vibraphone",             group: "Keys & Mallets",    cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "marimba",          label: "Marimba",                group: "Keys & Mallets",    cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "music_box",        label: "Music Box",              group: "Keys & Mallets",    cat: "pluck",  anchors: ["C4", "G4", "C5", "G5"] },
  // 5. 80s Synths & Pads (9)
  { id: "synth_strings",    label: "80s Synth Strings",      group: "80s Synths & Pads", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "pad_warm",         label: "Warm Analog Pad",        group: "80s Synths & Pads", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "lead_saw",         label: "80s Sawtooth Lead",      group: "80s Synths & Pads", cat: "lead",   anchors: ["C4", "G4", "C5", "G5"] },
  { id: "lead_square",      label: "80s Square Lead",        group: "80s Synths & Pads", cat: "lead",   anchors: ["C4", "G4", "C5", "G5"] },
  { id: "synth_brass",      label: "80s Synth Brass",        group: "80s Synths & Pads", cat: "brass",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "pad_poly",         label: "Polysynth Pad",          group: "80s Synths & Pads", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "pad_choir",        label: "Space Choir Pad",        group: "80s Synths & Pads", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "fx_crystal",       label: "80s Crystal Bells",      group: "80s Synths & Pads", cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "fx_atmo",          label: "Atmosphere Pad",         group: "80s Synths & Pads", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  // 6. Orchestra & Strings (7)
  { id: "strings",          label: "Orchestral Strings",     group: "Orchestra & Choir", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "tremolo_strings",  label: "Tremolo Strings",        group: "Orchestra & Choir", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "violin",           label: "Solo Violin",            group: "Orchestra & Choir", cat: "orch",   anchors: ["C4", "G4", "C5", "G5"] },
  { id: "cello",            label: "Solo Cello",             group: "Orchestra & Choir", cat: "orch",   anchors: ["C2", "G2", "C3", "G3", "C4"] },
  { id: "contrabass",       label: "Orchestral Contrabass",  group: "Orchestra & Choir", cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  { id: "choir",            label: "Choir Aahs",             group: "Orchestra & Choir", cat: "pad",    anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "timpani",          label: "Orchestral Timpani",     group: "Orchestra & Choir", cat: "bass",   anchors: ["C2", "G2", "C3", "G3"] },
  // 7. World & Ethnic (5)
  { id: "sitar",            label: "Indian Sitar",           group: "World & Folk",      cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "koto",             label: "Japanese Koto",          group: "World & Folk",      cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "kalimba",          label: "African Kalimba",        group: "World & Folk",      cat: "pluck",  anchors: ["C3", "G3", "C4", "G4", "C5"] },
  { id: "pan_flute",        label: "Andean Pan Flute",       group: "World & Folk",      cat: "orch",   anchors: ["C4", "G4", "C5", "G5"] },
  { id: "steel_drums",      label: "Caribbean Steel Drums",  group: "World & Folk",      cat: "pluck",  anchors: ["C4", "G4", "C5", "G5"] },
  // 8. Club & Rave — Trance, Techno, Jungle & Sound FX (6 dedicated procedural synths!)
  { id: "supersaw",         label: "Trance Supersaw (JP-8000)", group: "Club & Rave",      cat: "lead",   anchors: [] },
  { id: "trance_pluck",     label: "Euphoric Trance Pluck",     group: "Club & Rave",      cat: "pluck",  anchors: [] },
  { id: "acid_303",         label: "Acid TB-303 Squelch",       group: "Club & Rave",      cat: "bass",   anchors: [] },
  { id: "reese_bass",       label: "Jungle / DnB Reese Bass",   group: "Club & Rave",      cat: "bass",   anchors: [] },
  { id: "sub_808",          label: "808 Sub Glide Bass",        group: "Club & Rave",      cat: "bass",   anchors: [] },
  { id: "fx_noise",         label: "Noise & FX (Riser/Drop)",   group: "Club & Rave",      cat: "lead",   anchors: [] },
];

export const TRACK_META = [
  { id: "drums", en: "Drums", pl: "Perkusja", color: "#fb7185" },
  { id: "bass",  en: "Bass",  pl: "Bas",      color: "#f97316" },
  { id: "pads",  en: "Pads",  pl: "Pady",     color: "#a855f7" },
  { id: "arp",   en: "Arp",   pl: "Arpeggio", color: "#38bdf8" },
  { id: "lead",  en: "Lead",  pl: "Melodia",  color: "#34d399" },
];

export const CHORD_MOODS = {
  midnight:  ["Dm7", "Dm7", "C", "C", "Gm7", "Gm7", "Am7", "Am7"],
  nostalgic: ["Am9", "Fmaj7", "Cmaj7", "G6", "Fmaj7", "Dm9", "Am9", "E7sus4"],
  dreamier:  ["Fmaj9", "G6", "Am9", "Em7", "Fmaj9", "Dm9", "Cmaj7", "G6"],
  darker:    ["Fm9", "Dbmaj7", "Bbm9", "C7sus4", "Fm9", "Dbmaj7", "Eb6", "C7sus4"],
  uplifting: ["Cmaj9", "G6", "Am9", "Fmaj7", "Cmaj9", "Em7", "Fmaj7", "G6"],
  dorian:    ["Dm9", "G6", "Dm9", "Cmaj7", "Bbmaj7", "Am7", "Gm7", "A7sus4"],
  trance:    ["Am", "F", "C", "G", "Am", "F", "Dm", "E"],
  techno:    ["Fm", "Fm", "Fm", "Fm", "Db", "Db", "Cm", "Cm"],
};

export const ARP_STYLES = {
  midnight8: { div: 2, pattern: [0, 2, 1, 2, 0, 2, 3, 2], gate: 0.72 }, // Midnight Recall hypnotic slow 8th arp
  slow8:     { div: 2, pattern: [0, 1, 2, 4, 2, 1, 3, 2], gate: 0.72 }, // nostalgic slow 8th-note wave
  dreamy:    { div: 2, pattern: [0, 2, 4, 3, 1, 2, 4, -1], gate: 0.85 },
  driving16: { div: 1, pattern: [0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 3, 4, 3, 2, 1, 2], gate: 0.42 },
  trance16:  { div: 1, pattern: [0, 2, 4, 2, 3, 2, 4, 2, 0, 2, 4, 3, 4, 2, 1, 2], gate: 0.36 },
  rolling16: { div: 1, pattern: [-1, 0, 0, 2, -1, 0, 3, 0, -1, 0, 0, 2, -1, 0, 1, 0], gate: 0.32 },
  sparse:    { div: 4, pattern: [0, 2, 4, 3], gate: 0.92 },
  off:       { div: 4, pattern: [-1, -1, -1, -1], gate: 0.5 },
};

// 5 Full 8-Bar Musical Presets (Step 1 = Spectral Transcription of Midnight Recall: 100 BPM D minor, 19.2 s!)
export const MUSIC_PRESETS = [
  {
    id: "synthwave80s",
    stepId: "M1",
    era: "100 BPM · A+B",
    tabEn: "Midnight Recall",
    tabPl: "Midnight Recall",
    en: "1. Midnight Recall (A+B) — 16-Bar 80s Synthwave",
    pl: "1. Midnight Recall (A+B) — 16 taktów 80s Synthwave",
    noteEn: "Part A (Bars 1–8): faithful Midnight Recall groove in D minor (Dm7 → C → Gm7 → Am7). Part B (Bars 9–16): new nostalgic chorus lift (Bbmaj7 → C → Dm9 → Fmaj7 → Gm7 → A7sus4) introducing a singing 80s analog lead motif.",
    notePl: "Część A (Takty 1–8): wierny motyw Midnight Recall w D-moll (Dm7 → C → Gm7 → Am7). Część B (Takty 9–16): nowa zwrotka/refren (Bbmaj7 → C → Dm9 → Fmaj7 → Gm7 → A7sus4) z nostalgicznym, śpiewnym motywem leadu lat 80.",
    worldId: "synth_city",
    irId: "synth_city",
    accent: "#38bdf8",
    bpm: 100,
    swing: 0.03,
    bars: 16,
    sectionSplitBar: 8,
    scaleRoot: 50, // D3
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19], // D natural minor (D E F G A Bb C)
    // Bars 1–8: Original Midnight Recall (i -> VII -> iv -> v)
    // Bars 9–16: New Nostalgic Chorus / Motif (VI -> VII -> i9 -> III -> iv -> V7sus4)
    chords: [
      "Dm7", "Dm7", "C", "C", "Gm7", "Gm7", "Am7", "Am7",
      "Bbmaj7", "Bbmaj7", "C", "C", "Dm9", "Fmaj7", "Gm7", "A7sus4",
    ],
    arpStyle: "midnight8",
    drums: {
      kick:  "x...x...x...x...",
      snare: "....x.......x...",
      hat:   "x.x.x.x.x.x.x.x.",
      tom:   "................",
    },
    bassSteps: [-1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0],
    // Part A (bars 0..7): clean original Midnight Recall (no lead).
    // Part B (bars 8..15): new singing, spacious nostalgic 80s synthwave lead motif!
    leadPhrase: [
      // Bar 9 (Bbmaj7): warm opening leap A4 -> D5 -> C5
      { bar: 8,  step: 0,  midi: 69, dur: 4, vel: 0.72 }, // A4
      { bar: 8,  step: 4,  midi: 74, dur: 8, vel: 0.82 }, // D5
      { bar: 8,  step: 12, midi: 72, dur: 4, vel: 0.70 }, // C5
      // Bar 10 (Bbmaj7): nostalgic sigh A4 -> F4
      { bar: 9,  step: 0,  midi: 69, dur: 6, vel: 0.76 }, // A4
      { bar: 9,  step: 6,  midi: 65, dur: 8, vel: 0.68 }, // F4
      // Bar 11 (C): rising answer G4 -> C5 -> D5
      { bar: 10, step: 0,  midi: 67, dur: 4, vel: 0.72 }, // G4
      { bar: 10, step: 4,  midi: 72, dur: 6, vel: 0.78 }, // C5
      { bar: 10, step: 10, midi: 74, dur: 6, vel: 0.82 }, // D5
      // Bar 12 (C): soaring peak E5 -> D5 -> C5
      { bar: 11, step: 0,  midi: 76, dur: 8, vel: 0.85 }, // E5
      { bar: 11, step: 8,  midi: 74, dur: 4, vel: 0.76 }, // D5
      { bar: 11, step: 12, midi: 72, dur: 4, vel: 0.72 }, // C5
      // Bar 13 (Dm9): emotional climax F5 -> E5 -> D5 -> A4
      { bar: 12, step: 0,  midi: 77, dur: 6, vel: 0.86 }, // F5
      { bar: 12, step: 6,  midi: 76, dur: 2, vel: 0.76 }, // E5
      { bar: 12, step: 8,  midi: 74, dur: 4, vel: 0.80 }, // D5
      { bar: 12, step: 12, midi: 69, dur: 4, vel: 0.72 }, // A4
      // Bar 14 (Fmaj7): warm sunlit float C5 -> A4 -> G4
      { bar: 13, step: 0,  midi: 72, dur: 8, vel: 0.78 }, // C5
      { bar: 13, step: 8,  midi: 69, dur: 4, vel: 0.72 }, // A4
      { bar: 13, step: 12, midi: 67, dur: 4, vel: 0.68 }, // G4
      // Bar 15 (Gm7): tender descent Bb4 -> A4 -> G4 -> F4
      { bar: 14, step: 0,  midi: 70, dur: 6, vel: 0.76 }, // Bb4
      { bar: 14, step: 6,  midi: 69, dur: 2, vel: 0.70 }, // A4
      { bar: 14, step: 8,  midi: 67, dur: 4, vel: 0.72 }, // G4
      { bar: 14, step: 12, midi: 65, dur: 4, vel: 0.66 }, // F4
      // Bar 16 (A7sus4): suspended resolve E4 -> G4 -> A4 pulling home to Dm7!
      { bar: 15, step: 0,  midi: 64, dur: 4, vel: 0.68 }, // E4
      { bar: 15, step: 4,  midi: 67, dur: 4, vel: 0.72 }, // G4
      { bar: 15, step: 8,  midi: 69, dur: 8, vel: 0.76 }, // A4
    ],
    // Stem-calibrated balance: LinnDrum LM-2 + 24dB pulsing bass + continuous 2-bar 80s synth strings + dreamy arp + Part B singing lead
    tracks: {
      drums: { volume: 1.02, mute: false, solo: false, pan:  0.00, cutoffHz: 11500, reverb: 0.14, delay: 0.00, instrument: "linndrum" },
      bass:  { volume: 0.92, mute: false, solo: false, pan:  0.00, cutoffHz:   680, reverb: 0.00, delay: 0.00, instrument: "synth_bass" },
      pads:  { volume: 0.74, mute: false, solo: false, pan:  0.00, cutoffHz:  1150, reverb: 0.54, delay: 0.10, instrument: "synth_strings" },
      arp:   { volume: 0.44, mute: false, solo: false, pan:  0.14, cutoffHz:  1350, reverb: 0.40, delay: 0.50, instrument: "pad_warm" },
      lead:  { volume: 0.76, mute: false, solo: false, pan: -0.10, cutoffHz:  2100, reverb: 0.56, delay: 0.48, instrument: "lead_saw" },
    },
    fx: {
      gatedReverb: 0.85,
      chorus: 0.88,
      tapeWarmth: 0.34,
      delayMix: 0.44,
      reverbMix: 0.44,
      masterCutoffHz: 13500,
    },
  },
  {
    id: "midnight_drive",
    stepId: "M2",
    era: "108 BPM · OUTRUN",
    tabEn: "Midnight Drive",
    tabPl: "Nocna Trasa",
    en: "2. Midnight Outrun — Rain-Slicked Pulse",
    pl: "2. Nocna Trasa — Puls Outrun",
    noteEn: "Darker F-minor synthwave at 108 BPM with driving 16th arpeggios, booming gated snare, and soaring 80s sawtooth lead over the ray-traced reflection chamber.",
    notePl: "Ciemniejszy synthwave w F-moll (108 BPM) z napędzającym arpeggio szesnastkowym, mocnym bramkowanym werblem i analogowym leadem w komorze odbić.",
    worldId: "synth_cave",
    irId: "synth_hall",
    accent: "#f472b6",
    bpm: 108,
    swing: 0.02,
    bars: 8,
    scaleRoot: 53, // F3
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19],
    chords: ["Fm9", "Dbmaj7", "Abmaj7", "Eb6", "Fm9", "Dbmaj7", "Bbm9", "C7sus4"],
    arpStyle: "driving16",
    drums: {
      kick:  "x...x...x..xx...",
      snare: "....x.......x...",
      hat:   "x.xxx.xxx.xxx.xx",
      tom:   "................",
    },
    bassSteps: [0, 0, 0, 12, 0, 0, 0, 7, 0, 0, 0, 12, 0, 0, 5, 7],
    leadPhrase: [
      { bar: 0, step: 0,  midi: 72, dur: 6, vel: 0.80 },
      { bar: 0, step: 8,  midi: 75, dur: 6, vel: 0.82 },
      { bar: 1, step: 0,  midi: 77, dur: 8, vel: 0.84 },
      { bar: 2, step: 0,  midi: 75, dur: 6, vel: 0.78 },
      { bar: 2, step: 8,  midi: 72, dur: 6, vel: 0.74 },
      { bar: 3, step: 0,  midi: 70, dur: 10, vel: 0.76 },
      { bar: 4, step: 0,  midi: 77, dur: 6, vel: 0.84 },
      { bar: 4, step: 8,  midi: 80, dur: 6, vel: 0.86 },
      { bar: 5, step: 0,  midi: 79, dur: 8, vel: 0.82 },
      { bar: 6, step: 0,  midi: 75, dur: 6, vel: 0.78 },
      { bar: 6, step: 8,  midi: 73, dur: 6, vel: 0.74 },
      { bar: 7, step: 0,  midi: 72, dur: 10, vel: 0.80 },
    ],
    tracks: {
      drums: { volume: 0.92, mute: false, solo: false, pan:  0.00, cutoffHz: 12500, reverb: 0.24, delay: 0.05, instrument: "linndrum" },
      bass:  { volume: 0.90, mute: false, solo: false, pan:  0.00, cutoffHz:  1950, reverb: 0.08, delay: 0.00, instrument: "synth_bass" },
      pads:  { volume: 0.74, mute: false, solo: false, pan: -0.10, cutoffHz:  2400, reverb: 0.62, delay: 0.16, instrument: "pad_warm" },
      arp:   { volume: 0.64, mute: false, solo: false, pan:  0.22, cutoffHz:  4800, reverb: 0.36, delay: 0.45, instrument: "lead_saw" },
      lead:  { volume: 0.72, mute: false, solo: false, pan: -0.18, cutoffHz:  5400, reverb: 0.50, delay: 0.46, instrument: "lead_saw" },
    },
    fx: {
      gatedReverb: 0.88,
      chorus: 0.72,
      tapeWarmth: 0.44,
      delayMix: 0.48,
      reverbMix: 0.48,
      masterCutoffHz: 15000,
    },
  },
  {
    id: "cozy_meadow",
    stepId: "M3",
    era: "92 BPM · RPG",
    tabEn: "Cozy Meadow",
    tabPl: "Słoneczna Polana",
    en: "3. Cozy RPG Meadow — Sampled Piano & Harp",
    pl: "3. Słoneczna Polana — Fortepian i Harfa",
    noteEn: "Sunlit pastoral game music at 92 BPM using sampled FluidR3 Grand Piano, Orchestral Harp arpeggio, warm string pad, and gentle groove over the 15,000-blade meadow.",
    notePl: "Ciepła muzyka eksploracyjna (92 BPM) na samplowanym fortepianie, harfie, miękkim padzie i lekkiej perkusji nad łąką z 15 000 źdźbeł trawy.",
    worldId: "synth_open_field",
    irId: "synth_open_field",
    accent: "#4ade80",
    bpm: 92,
    swing: 0.08,
    bars: 8,
    scaleRoot: 55, // G3
    scaleIntervals: [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24], // G major pentatonic
    chords: ["G6", "Em7", "Cmaj9", "D6", "G6", "Bm7", "Cmaj9", "Dsus4"],
    arpStyle: "dreamy",
    drums: {
      kick:  "x.........x.....",
      snare: "....x.......x...",
      hat:   "x...x.x.x...x.x.",
      tom:   "................",
    },
    bassSteps: [0, -1, -1, -1, 0, -1, 7, -1, 0, -1, -1, -1, 0, -1, 5, -1],
    leadPhrase: [
      { bar: 0, step: 0,  midi: 79, dur: 4, vel: 0.74 },
      { bar: 0, step: 6,  midi: 76, dur: 4, vel: 0.68 },
      { bar: 0, step: 12, midi: 74, dur: 4, vel: 0.66 },
      { bar: 1, step: 0,  midi: 71, dur: 8, vel: 0.70 },
      { bar: 2, step: 0,  midi: 76, dur: 6, vel: 0.74 },
      { bar: 2, step: 8,  midi: 74, dur: 6, vel: 0.68 },
      { bar: 3, step: 0,  midi: 74, dur: 8, vel: 0.72 },
      { bar: 4, step: 0,  midi: 79, dur: 4, vel: 0.78 },
      { bar: 4, step: 6,  midi: 81, dur: 4, vel: 0.76 },
      { bar: 4, step: 12, midi: 83, dur: 4, vel: 0.80 },
      { bar: 5, step: 0,  midi: 79, dur: 8, vel: 0.74 },
      { bar: 6, step: 0,  midi: 76, dur: 6, vel: 0.72 },
      { bar: 6, step: 8,  midi: 79, dur: 6, vel: 0.74 },
      { bar: 7, step: 0,  midi: 74, dur: 10, vel: 0.70 },
    ],
    tracks: {
      drums: { volume: 0.52, mute: false, solo: false, pan:  0.00, cutoffHz:  8200, reverb: 0.16, delay: 0.00, instrument: "acoustic" },
      bass:  { volume: 0.66, mute: false, solo: false, pan:  0.00, cutoffHz:  1100, reverb: 0.10, delay: 0.00, instrument: "synth_bass" },
      pads:  { volume: 0.68, mute: false, solo: false, pan: -0.10, cutoffHz:  2800, reverb: 0.44, delay: 0.10, instrument: "pad_warm" },
      arp:   { volume: 0.76, mute: false, solo: false, pan:  0.22, cutoffHz:  6800, reverb: 0.36, delay: 0.28, instrument: "harp" },
      lead:  { volume: 0.82, mute: false, solo: false, pan: -0.12, cutoffHz:  7200, reverb: 0.38, delay: 0.24, instrument: "piano" },
    },
    fx: {
      gatedReverb: 0.22,
      chorus: 0.36,
      tapeWarmth: 0.18,
      delayMix: 0.28,
      reverbMix: 0.34,
      masterCutoffHz: 16000,
    },
  },
  {
    id: "cathedral_dream",
    stepId: "M4",
    era: "84 BPM · DORIAN",
    tabEn: "Cathedral Dream",
    tabPl: "Sen Katedry",
    en: "4. Cathedral Dream — Lush Dorian Reverb",
    pl: "4. Sen Katedry — Dorycki Pogłos",
    noteEn: "Atmospheric 84 BPM Dorian soundtrack inside the stained-glass cathedral: soaring warm pads, echoing harp & electric piano chimes, and deep reverberant pulse.",
    notePl: "Klimatyczna dorycka ścieżka (84 BPM) w gotyckiej katedrze: rozległe pady, pogłosowa harfa i głębokie wolne bębny z długim ogonem.",
    worldId: "synth_hall",
    irId: "synth_hall",
    accent: "#c084fc",
    bpm: 84,
    swing: 0.05,
    bars: 8,
    scaleRoot: 50, // D3
    scaleIntervals: [0, 2, 3, 5, 7, 9, 10, 12, 14, 15, 17, 19], // D Dorian
    chords: ["Dm9", "G6", "Dm9", "Cmaj7", "Bbmaj7", "Am7", "Gm7", "A7sus4"],
    arpStyle: "sparse",
    drums: {
      kick:  "x...........x...",
      snare: "........x.......",
      hat:   "x...x...x...x...",
      tom:   "................",
    },
    bassSteps: [0, -1, -1, -1, -1, -1, -1, -1, 0, -1, -1, -1, 7, -1, -1, -1],
    leadPhrase: [
      { bar: 0, step: 0,  midi: 74, dur: 8, vel: 0.74 },
      { bar: 1, step: 0,  midi: 76, dur: 6, vel: 0.72 },
      { bar: 1, step: 8,  midi: 79, dur: 6, vel: 0.76 },
      { bar: 2, step: 0,  midi: 77, dur: 8, vel: 0.76 },
      { bar: 3, step: 0,  midi: 76, dur: 8, vel: 0.72 },
      { bar: 4, step: 0,  midi: 74, dur: 6, vel: 0.78 },
      { bar: 4, step: 8,  midi: 72, dur: 6, vel: 0.72 },
      { bar: 5, step: 0,  midi: 76, dur: 8, vel: 0.74 },
      { bar: 6, step: 0,  midi: 70, dur: 8, vel: 0.72 },
      { bar: 7, step: 0,  midi: 73, dur: 10, vel: 0.74 },
    ],
    tracks: {
      drums: { volume: 0.64, mute: false, solo: false, pan:  0.00, cutoffHz:  7500, reverb: 0.56, delay: 0.14, instrument: "linndrum" },
      bass:  { volume: 0.74, mute: false, solo: false, pan:  0.00, cutoffHz:  1050, reverb: 0.22, delay: 0.00, instrument: "synth_bass" },
      pads:  { volume: 0.88, mute: false, solo: false, pan:  0.00, cutoffHz:  2300, reverb: 0.76, delay: 0.24, instrument: "pad_warm" },
      arp:   { volume: 0.72, mute: false, solo: false, pan:  0.24, cutoffHz:  5400, reverb: 0.68, delay: 0.52, instrument: "harp" },
      lead:  { volume: 0.70, mute: false, solo: false, pan: -0.20, cutoffHz:  4800, reverb: 0.72, delay: 0.48, instrument: "epiano" },
    },
    fx: {
      gatedReverb: 0.45,
      chorus: 0.78,
      tapeWarmth: 0.28,
      delayMix: 0.52,
      reverbMix: 0.68,
      masterCutoffHz: 13000,
    },
  },
  {
    id: "alpine_horizon",
    stepId: "M5",
    era: "104 BPM · EPIC",
    tabEn: "Alpine Horizon",
    tabPl: "Alpejski Horyzont",
    en: "5. Alpine Horizon — Volumetric Sunset Anthem",
    pl: "5. Alpejski Horyzont — Filmowy Zachód",
    noteEn: "Wide cinematic 104 BPM uplifting synth-orchestra hybrid soaring above the volumetric clouds and snow-capped Dolomite peaks.",
    notePl: "Szeroki, filmowy utwór (104 BPM) łączący analogowe pady, fortepian i arpeggio nad wolumetrycznymi chmurami i szczytami gór.",
    worldId: "synth_canyon",
    irId: "synth_canyon",
    accent: "#facc15",
    bpm: 104,
    swing: 0.03,
    bars: 8,
    scaleRoot: 52, // E3
    scaleIntervals: [0, 2, 3, 5, 7, 9, 10, 12, 14, 15, 17, 19],
    chords: ["Cmaj9", "G6", "Am9", "Fmaj7", "Cmaj9", "Em7", "Fmaj7", "G6"],
    arpStyle: "slow8",
    drums: {
      kick:  "x...x...x..x....",
      snare: "....x.......x...",
      hat:   "x.x.x.x.x.x.x.xx",
      tom:   "................",
    },
    bassSteps: [0, -1, 0, -1, 0, -1, 7, -1, 0, -1, 0, -1, 0, 7, 12, -1],
    leadPhrase: [
      { bar: 0, step: 0,  midi: 76, dur: 6, vel: 0.80 },
      { bar: 0, step: 8,  midi: 79, dur: 6, vel: 0.82 },
      { bar: 1, step: 0,  midi: 83, dur: 8, vel: 0.84 },
      { bar: 2, step: 0,  midi: 81, dur: 6, vel: 0.80 },
      { bar: 2, step: 8,  midi: 79, dur: 6, vel: 0.76 },
      { bar: 3, step: 0,  midi: 76, dur: 10, vel: 0.78 },
      { bar: 4, step: 0,  midi: 79, dur: 6, vel: 0.84 },
      { bar: 4, step: 8,  midi: 84, dur: 6, vel: 0.86 },
      { bar: 5, step: 0,  midi: 83, dur: 8, vel: 0.82 },
      { bar: 6, step: 0,  midi: 81, dur: 6, vel: 0.80 },
      { bar: 6, step: 8,  midi: 79, dur: 6, vel: 0.76 },
      { bar: 7, step: 0,  midi: 79, dur: 10, vel: 0.80 },
    ],
    tracks: {
      drums: { volume: 0.84, mute: false, solo: false, pan:  0.00, cutoffHz: 11800, reverb: 0.34, delay: 0.08, instrument: "linndrum" },
      bass:  { volume: 0.80, mute: false, solo: false, pan:  0.00, cutoffHz:  1600, reverb: 0.14, delay: 0.00, instrument: "synth_bass" },
      pads:  { volume: 0.82, mute: false, solo: false, pan:  0.00, cutoffHz:  3100, reverb: 0.62, delay: 0.18, instrument: "pad_warm" },
      arp:   { volume: 0.72, mute: false, solo: false, pan:  0.20, cutoffHz:  5600, reverb: 0.44, delay: 0.46, instrument: "piano" },
      lead:  { volume: 0.76, mute: false, solo: false, pan: -0.16, cutoffHz:  5800, reverb: 0.52, delay: 0.42, instrument: "epiano" },
    },
    fx: {
      gatedReverb: 0.64,
      chorus: 0.66,
      tapeWarmth: 0.32,
      delayMix: 0.44,
      reverbMix: 0.54,
      masterCutoffHz: 15200,
    },
  },
];

export function cloneMusicPreset(idx) {
  const p = MUSIC_PRESETS[Math.max(0, Math.min(MUSIC_PRESETS.length - 1, idx || 0))];
  return JSON.parse(JSON.stringify(p));
}
