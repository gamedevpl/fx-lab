// Parameter schema, original 8-category presets, 512-combo crossbreed recipes,
// magnetic timeline offsets, plain-word EN/PL labels, and settings-only URL serialization
// for FX Lab #37: Living Foley Sandbox & Sound Dissector. Zero audio export.

export const SFX_CATEGORIES = [
  {
    id: "pickup",
    tabEn: "Pickup", tabPl: "Moneta",
    en: "Coin & Pickup", pl: "Moneta i znajdźka",
    era: "SFX 01",
    accent: "#facc15",
    retro: { wave: "square", pitch: 740, slide: 42, length: 0.24, punch: 0.55, fade: 0.58, noise: 0.05, grit: 0.15, echo: 0.18, tremor: 0.08 },
    layers: { eqLow: -2, eqMid: 2, eqHigh: 4, saturation: 0.12, compression: 0.35, reverb: 0.32, ir: "synth_small_room", pitchWander: 45, volWander: 1.4 },
  },
  {
    id: "jump",
    tabEn: "Jump", tabPl: "Skok",
    en: "Jump & Spring", pl: "Skok i odbicie",
    era: "SFX 02",
    accent: "#34d399",
    retro: { wave: "square", pitch: 230, slide: 68, length: 0.26, punch: 0.60, fade: 0.62, noise: 0.08, grit: 0.10, echo: 0.05, tremor: 0.0 },
    layers: { eqLow: 3, eqMid: 1, eqHigh: 2, saturation: 0.18, compression: 0.45, reverb: 0.20, ir: "synth_small_room", pitchWander: 55, volWander: 1.5 },
  },
  {
    id: "laser",
    tabEn: "Laser", tabPl: "Laser",
    en: "Energy Laser", pl: "Wiązka lasera",
    era: "SFX 03",
    accent: "#38bdf8",
    retro: { wave: "sawtooth", pitch: 1180, slide: -82, length: 0.28, punch: 0.72, fade: 0.50, noise: 0.16, grit: 0.28, echo: 0.26, tremor: 0.20 },
    layers: { eqLow: -1, eqMid: 2, eqHigh: 2.5, saturation: 0.22, compression: 0.38, reverb: 0.42, ir: "synth_city", pitchWander: 60, volWander: 1.4 },
  },
  {
    id: "explosion",
    tabEn: "Explosion", tabPl: "Wybuch",
    en: "Fireball Explosion", pl: "Wybuch i huk",
    era: "SFX 04",
    accent: "#fb7185",
    retro: { wave: "noise", pitch: 155, slide: -62, length: 0.56, punch: 0.80, fade: 0.74, noise: 0.85, grit: 0.28, echo: 0.22, tremor: 0.16 },
    layers: { eqLow: 3.5, eqMid: 1.5, eqHigh: 0.5, saturation: 0.26, compression: 0.42, reverb: 0.30, ir: "synth_cave", pitchWander: 40, volWander: 1.2 },
  },
  {
    id: "hit",
    tabEn: "Hit", tabPl: "Cios",
    en: "Heavy Impact Hit", pl: "Ciężkie trafienie",
    era: "SFX 05",
    accent: "#f97316",
    retro: { wave: "sawtooth", pitch: 195, slide: -70, length: 0.19, punch: 0.85, fade: 0.46, noise: 0.48, grit: 0.24, echo: 0.08, tremor: 0.0 },
    layers: { eqLow: 3.0, eqMid: 2.5, eqHigh: 1.0, saturation: 0.24, compression: 0.44, reverb: 0.20, ir: "synth_small_room", pitchWander: 50, volWander: 1.4 },
  },
  {
    id: "powerup",
    tabEn: "Power-up", tabPl: "Power-up",
    en: "Power-Up Surge", pl: "Wzmocnienie mocy",
    era: "SFX 06",
    accent: "#a855f7",
    retro: { wave: "triangle", pitch: 310, slide: 78, length: 0.54, punch: 0.45, fade: 0.70, noise: 0.10, grit: 0.12, echo: 0.38, tremor: 0.45 },
    layers: { eqLow: 2, eqMid: 2, eqHigh: 4, saturation: 0.20, compression: 0.42, reverb: 0.46, ir: "synth_hall", pitchWander: 35, volWander: 1.2 },
  },
  {
    id: "ui_blip",
    tabEn: "UI Blip", tabPl: "Klik UI",
    en: "Tactile UI Blip", pl: "Dotykowy klik UI",
    era: "SFX 07",
    accent: "#2dd4bf",
    retro: { wave: "sine", pitch: 620, slide: 18, length: 0.11, punch: 0.48, fade: 0.40, noise: 0.04, grit: 0.0, echo: 0.08, tremor: 0.0 },
    layers: { eqLow: -3, eqMid: 2, eqHigh: 3, saturation: 0.08, compression: 0.30, reverb: 0.14, ir: "synth_small_room", pitchWander: 25, volWander: 0.8 },
  },
  {
    id: "whoosh",
    tabEn: "Whoosh", tabPl: "Świst",
    en: "Blade & Air Whoosh", pl: "Świst powietrza",
    era: "SFX 08",
    accent: "#60a5fa",
    retro: { wave: "noise", pitch: 440, slide: -38, length: 0.38, punch: 0.30, fade: 0.82, noise: 0.94, grit: 0.18, echo: 0.20, tremor: 0.18 },
    layers: { eqLow: 1, eqMid: 3, eqHigh: 3, saturation: 0.22, compression: 0.48, reverb: 0.35, ir: "synth_hall", pitchWander: 65, volWander: 1.5 },
  },
  {
    id: "thunder",
    tabEn: "Thunder", tabPl: "Piorun",
    en: "Storm Lightning", pl: "Uderzenie pioruna",
    era: "SFX 09",
    accent: "#facc15",
    retro: { wave: "noise", pitch: 240, slide: -74, length: 0.72, punch: 0.92, fade: 0.88, noise: 0.92, grit: 0.36, echo: 0.42, tremor: 0.32 },
    layers: { eqLow: 4.5, eqMid: 1.5, eqHigh: 2.5, saturation: 0.30, compression: 0.48, reverb: 0.56, ir: "synth_canyon", pitchWander: 45, volWander: 1.4 },
  },
  {
    id: "footstep",
    tabEn: "Footstep", tabPl: "Krok",
    en: "Trail Boot Step", pl: "Krok na ścieżce",
    era: "SFX 10",
    accent: "#4ade80",
    retro: { wave: "noise", pitch: 185, slide: -48, length: 0.12, punch: 0.68, fade: 0.36, noise: 0.68, grit: 0.20, echo: 0.04, tremor: 0.0 },
    layers: { eqLow: 2.5, eqMid: 2.0, eqHigh: 2.0, saturation: 0.14, compression: 0.36, reverb: 0.24, ir: "synth_open_field", pitchWander: 70, volWander: 1.6 },
  },
  {
    id: "portal",
    tabEn: "Portal", tabPl: "Portal",
    en: "Arcane Warp Portal", pl: "Magiczny portal",
    era: "SFX 11",
    accent: "#38bdf8",
    retro: { wave: "triangle", pitch: 260, slide: 84, length: 0.62, punch: 0.38, fade: 0.86, noise: 0.24, grit: 0.18, echo: 0.48, tremor: 0.58 },
    layers: { eqLow: 2.5, eqMid: 2.0, eqHigh: 3.5, saturation: 0.20, compression: 0.44, reverb: 0.50, ir: "synth_hall", pitchWander: 40, volWander: 1.2 },
  },
  {
    id: "chest",
    tabEn: "Chest", tabPl: "Skrzynia",
    en: "Treasure Chest", pl: "Skrzynia ze skarbem",
    era: "SFX 12",
    accent: "#fbbf24",
    retro: { wave: "square", pitch: 520, slide: 64, length: 0.46, punch: 0.58, fade: 0.72, noise: 0.12, grit: 0.14, echo: 0.30, tremor: 0.22 },
    layers: { eqLow: 1.5, eqMid: 2.5, eqHigh: 3.5, saturation: 0.16, compression: 0.38, reverb: 0.44, ir: "synth_cave", pitchWander: 35, volWander: 1.1 },
  },
];

export const DEFAULT_SLOT_OFFSETS_MS = {
  transient: 0,
  body: 14,
  tail: 48,
};

export const EXPLODED_SLOT_OFFSETS_MS = {
  transient: 0,
  body: 165,
  tail: 320,
};

export const WAVES = [
  { id: "square",   en: "Square",   pl: "Kwadrat" },
  { id: "sawtooth", en: "Saw",      pl: "Piła" },
  { id: "triangle", en: "Triangle", pl: "Trójkąt" },
  { id: "sine",     en: "Sine",     pl: "Sinus" },
  { id: "noise",    en: "Noise",    pl: "Szum" },
];

export const IR_PRESETS = [
  { id: "synth_small_room", en: "Studio", pl: "Studio" },
  { id: "synth_hall",       en: "Hall",   pl: "Sala" },
  { id: "synth_cave",       en: "Cave",   pl: "Jaskinia" },
  { id: "synth_open_field", en: "Glade",  pl: "Polana" },
  { id: "synth_canyon",     en: "Canyon", pl: "Kanion" },
  { id: "synth_city",       en: "City",   pl: "Miasto" },
];

export const RETRO_SLIDERS = [
  { key: "pitch",  min: 70,   max: 1800, step: 5,    unit: "Hz", en: "Pitch",  pl: "Wysokość", tipEn: "Starting note — low for booms, high for coins", tipPl: "Ton startowy — nisko dla wybuchów, wysoko dla monet" },
  { key: "slide",  min: -100, max: 100,  step: 1,    unit: "%",  en: "Slide",  pl: "Zjazd",    tipEn: "Bends pitch up (jump/coin) or down (laser/hit)", tipPl: "Płynnie podnosi (skok) lub obniża ton (laser/cios)" },
  { key: "length", min: 0.06, max: 0.90, step: 0.01, unit: "s",  en: "Length", pl: "Długość",  tipEn: "How long the synthesized beep lasts", tipPl: "Jak długo brzmi cały dźwięk" },
  { key: "punch",  min: 0,    max: 1,    step: 0.02, unit: "",   en: "Punch",  pl: "Uderzenie",tipEn: "Extra snap right at the start of the sound", tipPl: "Mocniejszy strzał na samym początku" },
  { key: "fade",   min: 0.1,  max: 1,    step: 0.02, unit: "",   en: "Fade",   pl: "Wybrzm.",  tipEn: "How smoothly the volume trails off", tipPl: "Jak miękko dźwięk cichnie na końcu" },
  { key: "noise",  min: 0,    max: 1,    step: 0.02, unit: "",   en: "Noise",  pl: "Szum",     tipEn: "Adds fuzzy air or static for blasts & whooshes", tipPl: "Dodaje szum powietrza do wybuchów i świstów" },
  { key: "grit",   min: 0,    max: 1,    step: 0.02, unit: "",   en: "Grit",   pl: "Chropow.", tipEn: "Lo-fi bit-crunch like an old 8-bit chip", tipPl: "Chropowaty efekt starego układu 8-bit" },
  { key: "echo",   min: 0,    max: 0.8,  step: 0.02, unit: "",   en: "Echo",   pl: "Echo",     tipEn: "Quick bouncy slapback repeat", tipPl: "Krótkie, szybkie powtórzenie echa" },
  { key: "tremor", min: 0,    max: 1,    step: 0.02, unit: "",   en: "Tremor", pl: "Drżenie",  tipEn: "Rapid volume wobble for power-ups & lasers", tipPl: "Szybkie pulsowanie głośności" },
];

export const LAYER_SLIDERS = [
  { key: "pitchWander", min: 0,   max: 150, step: 5,    unit: "¢",  en: "Pitch vary", pl: "Los. ton",   tipEn: "Each play is a little higher or lower, so it never sounds robotic", tipPl: "Każde odtworzenie jest minimalnie wyżej lub niżej — zero robotyzacji" },
  { key: "volWander",   min: 0,   max: 4.0, step: 0.2,  unit: "dB", en: "Loud vary",  pl: "Los. głoś.", tipEn: "Each play is slightly louder or quieter for natural feel", tipPl: "Każde odtworzenie jest odrobinę głośniejsze lub cichsze" },
  { key: "eqLow",       min: -10, max: 10,  step: 0.5,  unit: "dB", en: "Bass (EQ)",  pl: "Bas (EQ)",   tipEn: "Boosts chesty weight or trims muddiness", tipPl: "Dodaje ciężaru w dole lub usuwa zamulenie" },
  { key: "eqMid",       min: -10, max: 10,  step: 0.5,  unit: "dB", en: "Mid (EQ)",   pl: "Środek",     tipEn: "Shapes body punch and presence", tipPl: "Kształtuje mięso i obecność ciosu" },
  { key: "eqHigh",      min: -10, max: 10,  step: 0.5,  unit: "dB", en: "Treble",     pl: "Góra (EQ)",  tipEn: "Adds crisp sparkle or softens harsh clicks", tipPl: "Dodaje iskry albo łagodzi ostre trzaski" },
  { key: "saturation",  min: 0,   max: 1,   step: 0.02, unit: "",   en: "Warmth",     pl: "Nasycenie",  tipEn: "A little warmth and grit, like pushing a louder speaker", tipPl: "Ciepło i chrupkość, jak przy mocniej rozkręconym głośniku" },
  { key: "compression", min: 0,   max: 1,   step: 0.02, unit: "",   en: "Glue",       pl: "Kompresja",  tipEn: "Evens out volume so all 3 layers hit as one solid sound", tipPl: "Wyrównuje głośność, żeby 3 warstwy brzmiały jak jeden zwarty cios" },
  { key: "reverb",      min: 0,   max: 0.9, step: 0.02, unit: "",   en: "Room",       pl: "Pogłos",     tipEn: "Adds the sound of a real room using an impulse response", tipPl: "Dodaje prawdziwą przestrzeń pokoju (odpowiedź impulsowa)" },
];

export function clonePreset(catIdx) {
  const c = SFX_CATEGORIES[Math.max(0, Math.min(SFX_CATEGORIES.length - 1, catIdx))];
  return {
    retro: { ...c.retro },
    layers: {
      ...c.layers,
      eqOn: true,
      satOn: true,
      compOn: true,
      reverbOn: true,
      slotMuted: { transient: false, body: false, tail: false },
      slotSolo: null,
      slotSource: { transient: c.id, body: c.id, tail: c.id },
      slotOffsetMs: { ...DEFAULT_SLOT_OFFSETS_MS },
      pan: 0,
      distance: 0.18,
    },
  };
}

export function isCrossbred(layers, catId) {
  const src = layers?.slotSource;
  if (!src) return false;
  return src.transient !== catId || src.body !== catId || src.tail !== catId;
}

export function isExplodedOffsets(layers) {
  const off = layers?.slotOffsetMs;
  if (!off) return false;
  return (off.body >= 90) || (off.tail >= 180);
}

function rnd(lo, hi) { return lo + Math.random() * (hi - lo); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

export function crossbreedLayers(cur) {
  const ids = SFX_CATEGORIES.map(c => c.id);
  const a = pick(ids);
  const b = pick(ids.filter(x => x !== a));
  const c = pick(ids.filter(x => x !== b));
  const ir = pick(IR_PRESETS).id;
  return {
    ...cur,
    ir,
    reverb: Math.max(0.28, Number(rnd(0.28, 0.56).toFixed(2))),
    slotMuted: { transient: false, body: false, tail: false },
    slotSolo: null,
    slotSource: { transient: a, body: b, tail: c },
    slotOffsetMs: { transient: 0, body: Math.round(rnd(8, 28)), tail: Math.round(rnd(36, 75)) },
  };
}

export function randomizeRetro(catId) {
  const waves = ["square", "sawtooth", "triangle", "sine", "noise"];
  if (catId === "explosion" || catId === "whoosh") {
    return {
      wave: pick(["noise", "sawtooth"]),
      pitch: Math.round(rnd(90, 480)),
      slide: Math.round(rnd(-90, -15)),
      length: Number(rnd(0.28, 0.78).toFixed(2)),
      punch: Number(rnd(0.35, 0.95).toFixed(2)),
      fade: Number(rnd(0.45, 0.95).toFixed(2)),
      noise: Number(rnd(0.65, 1.0).toFixed(2)),
      grit: Number(rnd(0.15, 0.85).toFixed(2)),
      echo: Number(rnd(0.05, 0.45).toFixed(2)),
      tremor: Number(rnd(0.0, 0.45).toFixed(2)),
    };
  }
  if (catId === "pickup" || catId === "powerup" || catId === "jump") {
    return {
      wave: pick(["square", "triangle", "sine", "sawtooth"]),
      pitch: Math.round(rnd(200, 960)),
      slide: Math.round(rnd(18, 92)),
      length: Number(rnd(0.14, 0.58).toFixed(2)),
      punch: Number(rnd(0.25, 0.85).toFixed(2)),
      fade: Number(rnd(0.35, 0.85).toFixed(2)),
      noise: Number(rnd(0.0, 0.18).toFixed(2)),
      grit: Number(rnd(0.0, 0.35).toFixed(2)),
      echo: Number(rnd(0.0, 0.45).toFixed(2)),
      tremor: Number(rnd(0.0, 0.55).toFixed(2)),
    };
  }
  return {
    wave: pick(waves),
    pitch: Math.round(rnd(120, 1450)),
    slide: Math.round(rnd(-92, 65)),
    length: Number(rnd(0.10, 0.45).toFixed(2)),
    punch: Number(rnd(0.30, 0.96).toFixed(2)),
    fade: Number(rnd(0.30, 0.80).toFixed(2)),
    noise: Number(rnd(0.0, 0.65).toFixed(2)),
    grit: Number(rnd(0.0, 0.65).toFixed(2)),
    echo: Number(rnd(0.0, 0.40).toFixed(2)),
    tremor: Number(rnd(0.0, 0.35).toFixed(2)),
  };
}

export function mutateRetro(cur) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return {
    ...cur,
    pitch: Math.round(clamp(cur.pitch + rnd(-110, 110), 70, 1800)),
    slide: Math.round(clamp(cur.slide + rnd(-18, 18), -100, 100)),
    length: Number(clamp(cur.length + rnd(-0.06, 0.06), 0.06, 0.90).toFixed(2)),
    punch: Number(clamp(cur.punch + rnd(-0.15, 0.15), 0, 1).toFixed(2)),
    fade: Number(clamp(cur.fade + rnd(-0.12, 0.12), 0.1, 1).toFixed(2)),
    noise: Number(clamp(cur.noise + rnd(-0.12, 0.12), 0, 1).toFixed(2)),
    grit: Number(clamp(cur.grit + rnd(-0.14, 0.14), 0, 1).toFixed(2)),
    echo: Number(clamp(cur.echo + rnd(-0.10, 0.10), 0, 0.8).toFixed(2)),
    tremor: Number(clamp(cur.tremor + rnd(-0.12, 0.12), 0, 1).toFixed(2)),
  };
}

export function randomizeLayers(cur) {
  const ir = pick(IR_PRESETS).id;
  return {
    ...cur,
    eqLow: Math.round(rnd(-5, 7) * 2) / 2,
    eqMid: Math.round(rnd(-4, 5) * 2) / 2,
    eqHigh: Math.round(rnd(-4, 6) * 2) / 2,
    saturation: Number(rnd(0.08, 0.72).toFixed(2)),
    compression: Number(rnd(0.25, 0.85).toFixed(2)),
    reverb: Number(rnd(0.16, 0.65).toFixed(2)),
    ir,
    pitchWander: Math.round(rnd(20, 110) / 5) * 5,
    volWander: Number(rnd(0.6, 2.8).toFixed(1)),
  };
}

// Compact settings-only URL encoding (zero audio file export)
export function encodeStateToUrl(url, { mode, retro, layers, catId }) {
  url.searchParams.set("mode", mode);
  if (mode === "retro") {
    url.searchParams.set("w", retro.wave);
    url.searchParams.set("p", String(Math.round(retro.pitch)));
    url.searchParams.set("sl", String(Math.round(retro.slide)));
    url.searchParams.set("len", retro.length.toFixed(2));
    url.searchParams.set("gr", retro.grit.toFixed(2));
    for (const k of ["ir", "rv", "sat", "at", "bd", "tl", "to"]) url.searchParams.delete(k);
  } else {
    url.searchParams.set("ir", layers.ir);
    url.searchParams.set("rv", layers.reverb.toFixed(2));
    url.searchParams.set("sat", layers.saturation.toFixed(2));
    const src = layers.slotSource || {};
    if (src.transient && src.transient !== catId) url.searchParams.set("at", src.transient);
    else url.searchParams.delete("at");
    if (src.body && src.body !== catId) url.searchParams.set("bd", src.body);
    else url.searchParams.delete("bd");
    if (src.tail && src.tail !== catId) url.searchParams.set("tl", src.tail);
    else url.searchParams.delete("tl");
    const off = layers.slotOffsetMs || DEFAULT_SLOT_OFFSETS_MS;
    if (off.transient !== 0 || off.body !== 14 || off.tail !== 48) {
      url.searchParams.set("to", `${Math.round(off.transient)},${Math.round(off.body)},${Math.round(off.tail)}`);
    } else {
      url.searchParams.delete("to");
    }
    for (const k of ["w", "p", "sl", "len", "gr"]) url.searchParams.delete(k);
  }
}

export function applyUrlToState(params, state) {
  const m = params.get("mode");
  if (m === "retro" || m === "layers") state.mode = m;
  const w = params.get("w");
  if (w && WAVES.some(x => x.id === w)) state.retro.wave = w;
  const num = (k, lo, hi) => {
    const v = parseFloat(params.get(k));
    return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null;
  };
  const p = num("p", 70, 1800); if (p != null) state.retro.pitch = p;
  const sl = num("sl", -100, 100); if (sl != null) state.retro.slide = sl;
  const len = num("len", 0.06, 0.90); if (len != null) state.retro.length = len;
  const gr = num("gr", 0, 1); if (gr != null) state.retro.grit = gr;
  const ir = params.get("ir");
  if (ir && IR_PRESETS.some(x => x.id === ir)) state.layers.ir = ir;
  const rv = num("rv", 0, 0.9); if (rv != null) state.layers.reverb = rv;
  const sat = num("sat", 0, 1); if (sat != null) state.layers.saturation = sat;

  const validCat = (id) => id && SFX_CATEGORIES.some(c => c.id === id);
  const at = params.get("at"); if (validCat(at)) state.layers.slotSource.transient = at;
  const bd = params.get("bd"); if (validCat(bd)) state.layers.slotSource.body = bd;
  const tl = params.get("tl"); if (validCat(tl)) state.layers.slotSource.tail = tl;
  const to = params.get("to");
  if (to) {
    const parts = to.split(",").map(s => Math.max(0, Math.min(340, parseInt(s, 10) || 0)));
    if (parts.length === 3) {
      state.layers.slotOffsetMs = { transient: parts[0], body: parts[1], tail: parts[2] };
    }
  }
}
