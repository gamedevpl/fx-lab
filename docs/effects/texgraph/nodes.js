// Texture Studio (#42): 100% seamlessly tileable procedural PBR nodes (Substance Designer / Werkkzeug style) + 6 presets.
import { glslFloat, hexToVec3Glsl } from "../../src/node-graph/types.js";

export const TEX_GLSL_LIB = `
vec2 txHash2(vec2 p, float period, float seed) {
  p = mod(p, max(period, 1.0));
  p = vec2(dot(p, vec2(127.1, 311.7)) + seed * 19.19, dot(p, vec2(269.5, 183.3)) + seed * 47.73);
  return fract(sin(p) * 43758.5453123);
}
float txHash1(vec2 p, float period, float seed) {
  p = mod(p, max(period, 1.0));
  return fract(sin(dot(p, vec2(127.1, 311.7)) + seed * 31.7) * 43758.5453123);
}
float txPerlin(vec2 uv, float period, float seed) {
  float P = max(floor(period + 0.5), 1.0);
  vec2 p = uv * P;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 g00 = txHash2(i + vec2(0.0, 0.0), P, seed) * 2.0 - 1.0;
  vec2 g10 = txHash2(i + vec2(1.0, 0.0), P, seed) * 2.0 - 1.0;
  vec2 g01 = txHash2(i + vec2(0.0, 1.0), P, seed) * 2.0 - 1.0;
  vec2 g11 = txHash2(i + vec2(1.0, 1.0), P, seed) * 2.0 - 1.0;
  float n00 = dot(g00, f - vec2(0.0, 0.0));
  float n10 = dot(g10, f - vec2(1.0, 0.0));
  float n01 = dot(g01, f - vec2(0.0, 1.0));
  float n11 = dot(g11, f - vec2(1.0, 1.0));
  return mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y) * 0.65 + 0.5;
}
float txFbm(vec2 uv, float period, int oct, float seed) {
  float v = 0.0, a = 0.5, sumA = 0.0;
  float P = max(floor(period + 0.5), 1.0);
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    v += a * txPerlin(uv, P, seed + float(i) * 7.3);
    sumA += a;
    P *= 2.0;
    a *= 0.5;
  }
  return v / max(sumA, 0.001);
}
// Returns vec3(F1_dist, F2_minus_F1_edge, cellId) — 100% tileable!
vec3 txVoronoi(vec2 uv, float period, float jitter, float seed) {
  float P = max(floor(period + 0.5), 1.0);
  vec2 p = uv * P;
  vec2 n = floor(p);
  vec2 f = fract(p);
  float md = 8.0, md2 = 8.0, cid = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 h = txHash2(n + g, P, seed);
      vec2 o = 0.5 + (h - 0.5) * jitter;
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) { md2 = md; md = d; cid = h.x; }
      else if (d < md2) { md2 = d; }
    }
  }
  return vec3(sqrt(md), sqrt(md2) - sqrt(md), cid);
}
// Returns vec3(height, mask, cellId) — seamless staggered brick / stone tiles!
vec3 txBricks(vec2 uv, float cols, float rows, float mortar, float bevel, float stagger) {
  float C = max(floor(cols + 0.5), 1.0);
  float R = max(floor(rows + 0.5), 1.0);
  vec2 p = vec2(uv.x * C, uv.y * R);
  float row = floor(p.y);
  p.x += mod(row, 2.0) * stagger;
  vec2 id = vec2(mod(floor(p.x), C), mod(row, R));
  vec2 f = fract(p);
  vec2 d = min(f, 1.0 - f);
  float m = clamp(mortar, 0.005, 0.35);
  float b = max(bevel, 0.005);
  float hx = smoothstep(m, m + b, d.x);
  float hy = smoothstep(m, m + b, d.y);
  float h = hx * hy;
  float cid = txHash1(id, max(C, R), 3.7);
  return vec3(h * (0.76 + 0.24 * cid), step(m, min(d.x, d.y)), cid);
}
// Seamless hexagonal armor/tile grid — returns vec3(height, edge, cellId)
vec3 txHexGrid(vec2 uv, float scale, float gap) {
  float S = max(floor(scale + 0.5), 2.0);
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 p = uv * vec2(S, S / 1.7320508 * 2.0);
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = floor((p - gv) + 0.5);
  vec2 ag = abs(gv);
  float hexD = max(dot(ag, normalize(vec2(1.0, 1.7320508))), ag.x);
  float g = clamp(gap, 0.01, 0.25);
  float height = smoothstep(0.5 - g, 0.5 - g - 0.06, hexD);
  float edge = smoothstep(0.5 - g - 0.03, 0.5 - g + 0.02, hexD);
  float cid = txHash1(id, S * 2.0, 11.1);
  return vec3(height, edge, cid);
}
vec3 txColorRamp3(float x, vec3 c0, vec3 c1, vec3 c2, float mid) {
  float t = clamp(x, 0.0, 1.0);
  float m = clamp(mid, 0.05, 0.95);
  return t < m ? mix(c0, c1, t / m) : mix(c1, c2, (t - m) / (1.0 - m));
}
vec3 txBlend(vec3 a, vec3 b, int mode, float op) {
  vec3 r = b;
  if (mode == 1) r = a + b;
  else if (mode == 2) r = a * b;
  else if (mode == 3) r = 1.0 - (1.0 - a) * (1.0 - b);
  else if (mode == 4) r = mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a));
  else if (mode == 5) r = max(a, b);
  else if (mode == 6) r = min(a, b);
  else if (mode == 7) r = max(a - b, vec3(0.0));
  return clamp(mix(a, r, clamp(op, 0.0, 1.0)), 0.0, 1.0);
}
`;

export const TEX_NODES = {
  // === SEAMLESS GENERATORS ===
  fbm: {
    category: "pattern",
    labelEn: "Tileable FBM Noise",
    labelPl: "Szum FBM (Bezszwowy)",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "float", labelEn: "Height", labelPl: "Wysokość" }],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 2, max: 24, step: 1, default: 6 },
      { id: "oct", kind: "float", labelEn: "Octaves", labelPl: "Oktawy", min: 1, max: 6, step: 1, default: 5 },
      { id: "seed", kind: "float", labelEn: "Seed", labelPl: "Ziarno", min: 0, max: 20, step: 1, default: 1 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `txFbm(${inputs.uv}, ${glslFloat(params.scale)}, ${Math.round(params.oct)}, ${glslFloat(params.seed)})` },
    }),
  },
  voronoi: {
    category: "pattern",
    labelEn: "Tileable Voronoi",
    labelPl: "Voronoi (Bezszwowy)",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [
      { id: "cells", type: "float", labelEn: "Cells", labelPl: "Komórki" },
      { id: "cracks", type: "float", labelEn: "Cracks", labelPl: "Szczeliny" },
      { id: "id", type: "float", labelEn: "Cell ID", labelPl: "ID pola" },
    ],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 2, max: 20, step: 1, default: 6 },
      { id: "jitter", kind: "float", labelEn: "Jitter", labelPl: "Losowość", min: 0, max: 1, step: 0.05, default: 0.9 },
      { id: "seed", kind: "float", labelEn: "Seed", labelPl: "Ziarno", min: 0, max: 20, step: 1, default: 2 },
    ],
    emit: ({ inputs, params, safeVar }) => {
      const v = safeVar("vor");
      return {
        code: `vec3 ${v} = txVoronoi(${inputs.uv}, ${glslFloat(params.scale)}, ${glslFloat(params.jitter)}, ${glslFloat(params.seed)});`,
        outputs: {
          cells: `clamp(1.0 - ${v}.x, 0.0, 1.0)`,
          cracks: `smoothstep(0.14, 0.0, ${v}.y)`,
          id: `${v}.z`,
        },
      };
    },
  },
  bricks: {
    category: "pattern",
    labelEn: "Brick / Stone Tiles",
    labelPl: "Cegły / Kamienie",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [
      { id: "height", type: "float", labelEn: "Height", labelPl: "Wysokość" },
      { id: "mask", type: "float", labelEn: "Mask", labelPl: "Maska" },
      { id: "id", type: "float", labelEn: "Tile ID", labelPl: "ID płytki" },
    ],
    params: [
      { id: "cols", kind: "float", labelEn: "Cols", labelPl: "Kolumny", min: 1, max: 14, step: 1, default: 4 },
      { id: "rows", kind: "float", labelEn: "Rows", labelPl: "Rzędy", min: 1, max: 14, step: 1, default: 8 },
      { id: "mortar", kind: "float", labelEn: "Mortar", labelPl: "Fuga", min: 0.01, max: 0.2, step: 0.005, default: 0.045 },
      { id: "bevel", kind: "float", labelEn: "Bevel", labelPl: "Faza", min: 0.01, max: 0.25, step: 0.01, default: 0.08 },
      { id: "stagger", kind: "float", labelEn: "Stagger", labelPl: "Przesunięcie", min: 0, max: 0.5, step: 0.05, default: 0.5 },
    ],
    emit: ({ inputs, params, safeVar }) => {
      const v = safeVar("br");
      return {
        code: `vec3 ${v} = txBricks(${inputs.uv}, ${glslFloat(params.cols)}, ${glslFloat(params.rows)}, ${glslFloat(params.mortar)}, ${glslFloat(params.bevel)}, ${glslFloat(params.stagger)});`,
        outputs: { height: `${v}.x`, mask: `${v}.y`, id: `${v}.z` },
      };
    },
  },
  hex: {
    category: "pattern",
    labelEn: "Hex Armor Grid",
    labelPl: "Siatka Hex (Pancerz)",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [
      { id: "height", type: "float", labelEn: "Plate", labelPl: "Płyta" },
      { id: "edge", type: "float", labelEn: "Groove", labelPl: "Rowek" },
      { id: "id", type: "float", labelEn: "Cell ID", labelPl: "ID pola" },
    ],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 2, max: 16, step: 1, default: 6 },
      { id: "gap", kind: "float", labelEn: "Gap", labelPl: "Szczelina", min: 0.01, max: 0.2, step: 0.005, default: 0.05 },
    ],
    emit: ({ inputs, params, safeVar }) => {
      const v = safeVar("hx");
      return {
        code: `vec3 ${v} = txHexGrid(${inputs.uv}, ${glslFloat(params.scale)}, ${glslFloat(params.gap)});`,
        outputs: { height: `${v}.x`, edge: `${v}.y`, id: `${v}.z` },
      };
    },
  },
  stripes: {
    category: "pattern",
    labelEn: "Stripes / Checker",
    labelPl: "Pasy / Szachownica",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "float", labelEn: "Mask", labelPl: "Maska" }],
    params: [
      {
        id: "mode", kind: "select", labelEn: "Pattern", labelPl: "Wzór", default: "0",
        options: [
          { value: "0", en: "Vertical Stripes", pl: "Pasy pionowe" },
          { value: "1", en: "Wood Rings", pl: "Słoje drewna" },
          { value: "2", en: "Checkerboard", pl: "Szachownica" },
          { value: "3", en: "Radial Disc", pl: "Okrąg radialny" },
        ],
      },
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 1, max: 24, step: 1, default: 8 },
    ],
    emit: ({ inputs, params }) => {
      const m = String(params.mode);
      const s = glslFloat(params.scale);
      if (m === "1") return { outputs: { out: `(0.5 + 0.5 * sin((${inputs.uv}).x * ${s} * 6.28318))` } };
      if (m === "2") return { outputs: { out: `mod(floor((${inputs.uv}).x * ${s}) + floor((${inputs.uv}).y * ${s}), 2.0)` } };
      if (m === "3") return { outputs: { out: `smoothstep(0.45, 0.15, length(fract((${inputs.uv}) * ${s}) - 0.5))` } };
      return { outputs: { out: `step(0.5, fract((${inputs.uv}).x * ${s}))` } };
    },
  },
  grit: {
    category: "pattern",
    labelEn: "Micro Grit / Grain",
    labelPl: "Mikroziarno",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "float", labelEn: "Grit", labelPl: "Ziarno" }],
    params: [
      { id: "scale", kind: "float", labelEn: "Density", labelPl: "Gęstość", min: 8, max: 96, step: 2, default: 40 },
      { id: "stretch", kind: "float", labelEn: "Brush X", labelPl: "Rysy X", min: 1, max: 10, step: 1, default: 1 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `txPerlin(vec2((${inputs.uv}).x, (${inputs.uv}).y * ${glslFloat(params.stretch)}), ${glslFloat(params.scale)}, 9.3)` },
    }),
  },

  // === WARP & TRANSFORM ===
  warp: {
    category: "warp",
    labelEn: "Domain Warp UV",
    labelPl: "Zniekształcenie UV",
    inputs: [
      { id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" },
      { id: "dir", type: "float", labelEn: "Warp Map", labelPl: "Mapa" },
    ],
    outputs: [{ id: "out", type: "vec2", labelEn: "Warped UV", labelPl: "UV po warp" }],
    params: [
      { id: "strength", kind: "float", labelEn: "Strength", labelPl: "Siła", min: 0.0, max: 0.35, step: 0.005, default: 0.06 },
      { id: "scale", kind: "float", labelEn: "Tile X/Y", labelPl: "Powtórz", min: 1, max: 4, step: 1, default: 1 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `((${inputs.uv}) * ${glslFloat(params.scale)} + vec2((${inputs.dir}) - 0.5) * ${glslFloat(params.strength)})` },
    }),
  },
  tile: {
    category: "warp",
    labelEn: "Tile & Stretch UV",
    labelPl: "Skalowanie UV",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    params: [
      { id: "rx", kind: "float", labelEn: "Repeat X", labelPl: "Skala X", min: 1, max: 8, step: 1, default: 1 },
      { id: "ry", kind: "float", labelEn: "Repeat Y", labelPl: "Skala Y", min: 1, max: 8, step: 1, default: 3 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `((${inputs.uv}) * vec2(${glslFloat(params.rx)}, ${glslFloat(params.ry)}))` },
    }),
  },

  // === ADJUST & SHAPE ===
  levels: {
    category: "warp",
    labelEn: "Levels / Contrast",
    labelPl: "Poziomy / Kontrast",
    inputs: [{ id: "x", type: "float", labelEn: "In", labelPl: "Wej.", default: 0.5 }],
    outputs: [{ id: "out", type: "float", labelEn: "Out", labelPl: "Wyj." }],
    params: [
      { id: "lo", kind: "float", labelEn: "In Low", labelPl: "Czerń", min: 0, max: 0.9, step: 0.02, default: 0.15 },
      { id: "hi", kind: "float", labelEn: "In High", labelPl: "Biel", min: 0.1, max: 1.0, step: 0.02, default: 0.85 },
      { id: "gamma", kind: "float", labelEn: "Gamma", labelPl: "Gamma", min: 0.25, max: 3.0, step: 0.05, default: 1.0 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `pow(clamp(((${inputs.x}) - ${glslFloat(params.lo)}) / max(${glslFloat(params.hi)} - ${glslFloat(params.lo)}, 0.001), 0.0, 1.0), ${glslFloat(params.gamma)})` },
    }),
  },
  threshold: {
    category: "warp",
    labelEn: "Threshold Mask",
    labelPl: "Maska progowa",
    inputs: [{ id: "x", type: "float", labelEn: "In", labelPl: "Wej.", default: 0.5 }],
    outputs: [{ id: "out", type: "float", labelEn: "Mask", labelPl: "Maska" }],
    params: [
      { id: "cut", kind: "float", labelEn: "Cutoff", labelPl: "Próg", min: 0.05, max: 0.95, step: 0.01, default: 0.5 },
      { id: "soft", kind: "float", labelEn: "Softness", labelPl: "Miękkość", min: 0.005, max: 0.35, step: 0.005, default: 0.05 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `smoothstep(${glslFloat(params.cut - params.soft)}, ${glslFloat(params.cut + params.soft)}, ${inputs.x})` },
    }),
  },
  invert: {
    category: "warp",
    labelEn: "Invert (1 - X)",
    labelPl: "Odwróć (1 - X)",
    inputs: [{ id: "x", type: "float", labelEn: "In", labelPl: "Wej.", default: 0.5 }],
    outputs: [{ id: "out", type: "float", labelEn: "Out", labelPl: "Wyj." }],
    emit: ({ inputs }) => ({ outputs: { out: `(1.0 - clamp(${inputs.x}, 0.0, 1.0))` } }),
  },

  // === COLOR & COMBINE ===
  ramp: {
    category: "color",
    labelEn: "Gradient Map",
    labelPl: "Mapa gradientu",
    inputs: [{ id: "t", type: "float", labelEn: "Gray", labelPl: "Skala szar.", default: 0.5 }],
    outputs: [{ id: "out", type: "color", labelEn: "Color", labelPl: "Kolor" }],
    params: [
      { id: "c0", kind: "color", labelEn: "Low", labelPl: "Dół", default: "#28262b" },
      { id: "c1", kind: "color", labelEn: "Mid", labelPl: "Środek", default: "#6e6a66" },
      { id: "c2", kind: "color", labelEn: "High", labelPl: "Góra", default: "#b9b0a3" },
      { id: "mid", kind: "float", labelEn: "Mid Pos", labelPl: "Środek", min: 0.1, max: 0.9, step: 0.02, default: 0.5 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: {
        out: `txColorRamp3(${inputs.t}, ${hexToVec3Glsl(params.c0)}, ${hexToVec3Glsl(params.c1)}, ${hexToVec3Glsl(params.c2)}, ${glslFloat(params.mid)})`,
      },
    }),
  },
  blend: {
    category: "combine",
    labelEn: "Blend Maps",
    labelPl: "Mieszaj mapy",
    inputs: [
      { id: "a", type: "color", labelEn: "Base A", labelPl: "Baza A", defaultHex: "#808080" },
      { id: "b", type: "color", labelEn: "Layer B", labelPl: "Warstwa B", defaultHex: "#ffffff" },
      { id: "mask", type: "float", labelEn: "Mask", labelPl: "Maska", default: 0.5 },
    ],
    outputs: [{ id: "out", type: "color", labelEn: "Out", labelPl: "Wynik" }],
    params: [
      {
        id: "mode", kind: "select", labelEn: "Mode", labelPl: "Tryb", default: "0",
        options: [
          { value: "0", en: "Mix / Lerp", pl: "Mieszaj (Mix)" },
          { value: "1", en: "Add", pl: "Dodaj (Add)" },
          { value: "2", en: "Multiply", pl: "Mnożenie (Mul)" },
          { value: "3", en: "Screen", pl: "Ekran (Screen)" },
          { value: "4", en: "Overlay", pl: "Nakładka" },
          { value: "5", en: "Max", pl: "Max" },
          { value: "6", en: "Min", pl: "Min" },
          { value: "7", en: "Subtract", pl: "Odejmij" },
        ],
      },
      { id: "mask", kind: "float", labelEn: "Opacity", labelPl: "Krycie", min: 0, max: 1, step: 0.02, default: 0.5 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `txBlend(${inputs.a}, ${inputs.b}, ${parseInt(params.mode, 10) || 0}, ${inputs.mask})` },
    }),
  },
  color: {
    category: "color",
    labelEn: "Color Swatch",
    labelPl: "Stały kolor",
    outputs: [{ id: "c", type: "color", labelEn: "Color", labelPl: "Kolor" }],
    params: [{ id: "hex", kind: "color", labelEn: "Color", labelPl: "Kolor", default: "#288a96" }],
    emit: ({ params }) => ({ outputs: { c: hexToVec3Glsl(params.hex) } }),
  },
  scalar: {
    category: "math",
    labelEn: "Scalar Value",
    labelPl: "Wartość skalarna",
    outputs: [{ id: "v", type: "float", labelEn: "Out", labelPl: "Wyj." }],
    params: [{ id: "v", kind: "float", labelEn: "Value", labelPl: "Wartość", min: 0, max: 1, step: 0.02, default: 0.5 }],
    emit: ({ params }) => ({ outputs: { v: glslFloat(params.v) } }),
  },

  // === MASTER PBR MATERIAL OUTPUT ===
  output: {
    category: "output",
    isOutput: true,
    singleton: true,
    preview: false,
    labelEn: "PBR Material Output",
    labelPl: "Wyjście Materiału PBR",
    inputs: [
      { id: "albedo",    type: "color", labelEn: "Albedo",    labelPl: "Albedo",      defaultHex: "#8c8780" },
      { id: "height",    type: "float", labelEn: "Height→Nrm", labelPl: "Wys.→Norm.", default: 0.5 },
      { id: "roughness", type: "float", labelEn: "Roughness", labelPl: "Szorstkość",  default: 0.55 },
      { id: "metallic",  type: "float", labelEn: "Metallic",  labelPl: "Metaliczność", default: 0.0 },
      { id: "emissive",  type: "color", labelEn: "Emissive",  labelPl: "Emisja",      defaultHex: "#000000" },
    ],
    params: [
      { id: "roughness", type: "float", kind: "float", labelEn: "Roughness", labelPl: "Szorstkość", min: 0.06, max: 1.0, step: 0.02, default: 0.55 },
      { id: "metallic",  type: "float", kind: "float", labelEn: "Metallic",  labelPl: "Metal",      min: 0.0,  max: 1.0, step: 0.02, default: 0.0 },
      { id: "normalStr", kind: "float", labelEn: "Normal Str", labelPl: "Siła Normal", min: 0.2, max: 8.0, step: 0.2, default: 3.4 },
    ],
  },
};

export const TX_PRESETS = [
  {
    id: "TX1",
    en: "Weathered Cobblestone",
    pl: "Stary bruk kamienny",
    graph: {
      nodes: [
        { id: "n1", type: "fbm", x: 24, y: 24, params: { scale: 6, oct: 5, seed: 2 } },
        { id: "n2", type: "warp", x: 260, y: 24, params: { strength: 0.055, scale: 1 } },
        { id: "n3", type: "bricks", x: 500, y: 20, params: { cols: 4, rows: 8, mortar: 0.045, bevel: 0.11, stagger: 0.5 } },
        { id: "n4", type: "blend", x: 755, y: 40, params: { mode: "2", mask: 0.55 } },
        { id: "n5", type: "ramp", x: 755, y: 280, params: { c0: "#262a21", c1: "#6d6962", c2: "#bfb6a8", mid: 0.45 } },
        { id: "n6", type: "invert", x: 500, y: 315, params: {} },
        { id: "out", type: "output", x: 1020, y: 120, params: { roughness: 0.72, metallic: 0.0, normalStr: 4.5 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "dir" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n3", toPort: "uv" },
        { id: "e3", fromNode: "n3", fromPort: "height", toNode: "n4", toPort: "a" },
        { id: "e4", fromNode: "n1", fromPort: "out", toNode: "n4", toPort: "b" },
        { id: "e5", fromNode: "n4", fromPort: "out", toNode: "n5", toPort: "t" },
        { id: "e6", fromNode: "n3", fromPort: "height", toNode: "n6", toPort: "x" },
        { id: "e7", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "albedo" },
        { id: "e8", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "height" },
        { id: "e9", fromNode: "n6", fromPort: "out", toNode: "out", toPort: "roughness" },
      ],
    },
  },
  {
    id: "TX2",
    en: "Sci-Fi Hex Armor",
    pl: "Pancerz Hex Sci-Fi",
    graph: {
      nodes: [
        { id: "n1", type: "hex", x: 24, y: 40, params: { scale: 6, gap: 0.055 } },
        { id: "n2", type: "grit", x: 24, y: 295, params: { scale: 44, stretch: 6 } },
        { id: "n3", type: "blend", x: 290, y: 50, params: { mode: "2", mask: 0.25 } },
        { id: "n4", type: "ramp", x: 545, y: 20, params: { c0: "#141822", c1: "#3c4759", c2: "#7d8fa8", mid: 0.55 } },
        { id: "n5", type: "ramp", x: 545, y: 270, params: { c0: "#000000", c1: "#0098cc", c2: "#60fff0", mid: 0.65 } },
        { id: "out", type: "output", x: 825, y: 110, params: { roughness: 0.28, metallic: 0.88, normalStr: 4.0 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "height", toNode: "n3", toPort: "a" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n3", toPort: "b" },
        { id: "e3", fromNode: "n3", fromPort: "out", toNode: "n4", toPort: "t" },
        { id: "e4", fromNode: "n1", fromPort: "edge", toNode: "n5", toPort: "t" },
        { id: "e5", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "albedo" },
        { id: "e6", fromNode: "n3", fromPort: "out", toNode: "out", toPort: "height" },
        { id: "e7", fromNode: "n1", fromPort: "height", toNode: "out", toPort: "metallic" },
        { id: "e8", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "emissive" },
      ],
    },
  },
  {
    id: "TX3",
    en: "Volcanic Basalt",
    pl: "Bazalt z magmą",
    graph: {
      nodes: [
        { id: "n1", type: "fbm", x: 24, y: 30, params: { scale: 6, oct: 5, seed: 4 } },
        { id: "n2", type: "warp", x: 260, y: 30, params: { strength: 0.08, scale: 1 } },
        { id: "n3", type: "voronoi", x: 500, y: 30, params: { scale: 6, jitter: 0.92, seed: 5 } },
        { id: "n4", type: "ramp", x: 760, y: 20, params: { c0: "#171418", c1: "#30282b", c2: "#504648", mid: 0.55 } },
        { id: "n5", type: "ramp", x: 760, y: 270, params: { c0: "#000000", c1: "#ff3800", c2: "#ffef82", mid: 0.52 } },
        { id: "out", type: "output", x: 1030, y: 110, params: { roughness: 0.82, metallic: 0.05, normalStr: 5.2 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "dir" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n3", toPort: "uv" },
        { id: "e3", fromNode: "n1", fromPort: "out", toNode: "n4", toPort: "t" },
        { id: "e4", fromNode: "n3", fromPort: "cracks", toNode: "n5", toPort: "t" },
        { id: "e5", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "albedo" },
        { id: "e6", fromNode: "n3", fromPort: "cells", toNode: "out", toPort: "height" },
        { id: "e7", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "emissive" },
      ],
    },
  },
  {
    id: "TX4",
    en: "Painted Rust Metal",
    pl: "Zardzewiała blacha",
    graph: {
      nodes: [
        { id: "n1", type: "fbm", x: 24, y: 40, params: { scale: 5, oct: 5, seed: 7 } },
        { id: "n2", type: "threshold", x: 275, y: 40, params: { cut: 0.52, soft: 0.07 } },
        { id: "n3", type: "ramp", x: 275, y: 275, params: { c0: "#59220e", c1: "#a64016", c2: "#d6772a", mid: 0.55 } },
        { id: "n4", type: "color", x: 540, y: 20, params: { hex: "#1c7c8c" } },
        { id: "n5", type: "blend", x: 785, y: 80, params: { mode: "0", mask: 0.5 } },
        { id: "n6", type: "levels", x: 540, y: 280, params: { lo: 0.25, hi: 0.92, gamma: 0.9 } },
        { id: "out", type: "output", x: 1040, y: 120, params: { roughness: 0.45, metallic: 0.72, normalStr: 2.8 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "x" },
        { id: "e2", fromNode: "n1", fromPort: "out", toNode: "n3", toPort: "t" },
        { id: "e3", fromNode: "n4", fromPort: "c", toNode: "n5", toPort: "a" },
        { id: "e4", fromNode: "n3", fromPort: "out", toNode: "n5", toPort: "b" },
        { id: "e5", fromNode: "n2", fromPort: "out", toNode: "n5", toPort: "mask" },
        { id: "e6", fromNode: "n2", fromPort: "out", toNode: "n6", toPort: "x" },
        { id: "e7", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "albedo" },
        { id: "e8", fromNode: "n1", fromPort: "out", toNode: "out", toPort: "height" },
        { id: "e9", fromNode: "n6", fromPort: "out", toNode: "out", toPort: "roughness" },
      ],
    },
  },
  {
    id: "TX5",
    en: "Carved Wood Planks",
    pl: "Deski dębowe",
    graph: {
      nodes: [
        { id: "n1", type: "tile", x: 24, y: 30, params: { rx: 4, ry: 1 } },
        { id: "n2", type: "fbm", x: 260, y: 30, params: { scale: 6, oct: 5, seed: 3 } },
        { id: "n3", type: "bricks", x: 260, y: 270, params: { cols: 1, rows: 6, mortar: 0.025, bevel: 0.04, stagger: 0.0 } },
        { id: "n4", type: "blend", x: 525, y: 80, params: { mode: "2", mask: 0.78 } },
        { id: "n5", type: "ramp", x: 775, y: 60, params: { c0: "#2e1a0c", c1: "#7d4923", c2: "#c78b4e", mid: 0.52 } },
        { id: "out", type: "output", x: 1030, y: 110, params: { roughness: 0.62, metallic: 0.0, normalStr: 3.0 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n4", toPort: "a" },
        { id: "e3", fromNode: "n3", fromPort: "height", toNode: "n4", toPort: "b" },
        { id: "e4", fromNode: "n4", fromPort: "out", toNode: "n5", toPort: "t" },
        { id: "e5", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "albedo" },
        { id: "e6", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "height" },
      ],
    },
  },
  {
    id: "TX6",
    en: "Alien Bio-Scales",
    pl: "Łuski bio-organiczne",
    graph: {
      nodes: [
        { id: "n1", type: "fbm", x: 24, y: 30, params: { scale: 5, oct: 4, seed: 9 } },
        { id: "n2", type: "warp", x: 260, y: 30, params: { strength: 0.075, scale: 1 } },
        { id: "n3", type: "voronoi", x: 500, y: 30, params: { scale: 9, jitter: 0.82, seed: 8 } },
        { id: "n4", type: "levels", x: 750, y: 30, params: { lo: 0.12, hi: 0.88, gamma: 0.72 } },
        { id: "n5", type: "ramp", x: 750, y: 270, params: { c0: "#081c24", c1: "#0f8c7a", c2: "#d2f556", mid: 0.55 } },
        { id: "out", type: "output", x: 1020, y: 110, params: { roughness: 0.22, metallic: 0.35, normalStr: 5.5 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "dir" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n3", toPort: "uv" },
        { id: "e3", fromNode: "n3", fromPort: "cells", toNode: "n4", toPort: "x" },
        { id: "e4", fromNode: "n4", fromPort: "out", toNode: "n5", toPort: "t" },
        { id: "e5", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "albedo" },
        { id: "e6", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "height" },
      ],
    },
  },
];
