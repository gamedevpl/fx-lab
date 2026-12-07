// Shader Graph 3D (#40): 21 node definitions, GLSL helper library, and 6 curated presets.
import { glslFloat, hexToVec3Glsl } from "../../src/node-graph/types.js";

export const SHADER_GRAPH_GLSL_LIB = `
vec2 sgHash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float sgNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(sgHash22(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
        dot(sgHash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(sgHash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
        dot(sgHash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  ) * 0.5 + 0.5;
}
float sgFbm(vec2 p, int oct) {
  float v = 0.0, a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    v += a * sgNoise2(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}
vec2 sgVoronoi(vec2 p, float t, float periodX) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float px = max(floor(periodX + 0.5), 1.0);
  float md = 8.0, md2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cell = n + g;
      cell.x = mod(cell.x, px);
      vec2 h = sgHash22(cell) * 0.5 + 0.5;
      vec2 o = 0.5 + 0.42 * sin(t + 6.2831 * h);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) { md2 = md; md = d; }
      else if (d < md2) { md2 = d; }
    }
  }
  float f1 = sqrt(md);
  float edge = sqrt(md2) - f1;
  return vec2(f1, edge);
}
vec3 sgHsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
vec3 sgRgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-5;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 sgColorRamp3(float x, vec3 c0, vec3 c1, vec3 c2, float mid) {
  float t = clamp(x, 0.0, 1.0);
  float m = clamp(mid, 0.05, 0.95);
  return t < m ? mix(c0, c1, t / m) : mix(c1, c2, (t - m) / (1.0 - m));
}
vec2 sgTwirl(vec2 uv, float strength, float radius) {
  vec2 d = uv - 0.5;
  float r = length(d);
  float a = strength * smoothstep(max(radius, 0.01), 0.0, r);
  float s = sin(a), c = cos(a);
  return mat2(c, -s, s, c) * d + 0.5;
}
`;

export const SHADER_NODES = {
  // === INPUTS ===
  uv: {
    category: "input",
    labelEn: "UV Coords",
    labelPl: "Współrzędne UV",
    outputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 0.2, max: 12, step: 0.1, default: 1.0 },
    ],
    emit: ({ params }) => ({ outputs: { uv: `(vUv * ${glslFloat(params.scale)})` } }),
  },
  worldpos: {
    category: "input",
    labelEn: "World Pos",
    labelPl: "Pozycja 3D",
    outputs: [{ id: "pos", type: "vec3", labelEn: "XYZ", labelPl: "XYZ" }],
    emit: () => ({ outputs: { pos: "vWorldPos" } }),
  },
  normal: {
    category: "input",
    labelEn: "Surface Normal",
    labelPl: "Normalna 3D",
    outputs: [{ id: "n", type: "vec3", labelEn: "Normal", labelPl: "Normalna" }],
    emit: () => ({ outputs: { n: "normalize(vNormal)" } }),
  },
  time: {
    category: "input",
    labelEn: "Time",
    labelPl: "Czas",
    outputs: [
      { id: "t", type: "float", labelEn: "Time", labelPl: "Czas" },
      { id: "sin", type: "float", labelEn: "Sin(t)", labelPl: "Sin(t)" },
    ],
    params: [
      { id: "speed", kind: "float", labelEn: "Speed", labelPl: "Tempo", min: 0.0, max: 5.0, step: 0.05, default: 1.0 },
    ],
    emit: ({ params }) => ({
      outputs: {
        t: `(uTime * ${glslFloat(params.speed)})`,
        sin: `(0.5 + 0.5 * sin(uTime * ${glslFloat(params.speed)} * 2.0))`,
      },
    }),
  },
  fresnel: {
    category: "input",
    labelEn: "Fresnel Rim",
    labelPl: "Krawędź Fresnela",
    inputs: [{ id: "power", type: "float", labelEn: "Power", labelPl: "Potęga", default: 3.0 }],
    outputs: [{ id: "out", type: "float", labelEn: "Rim", labelPl: "Obram." }],
    params: [
      { id: "power", kind: "float", labelEn: "Power", labelPl: "Potęga", min: 0.4, max: 8.0, step: 0.1, default: 3.0 },
    ],
    emit: ({ inputs }) => ({
      outputs: { out: `pow(clamp(1.0 - max(dot(normalize(vNormal), normalize(uCamPos - vWorldPos)), 0.0), 0.0, 1.0), max(${inputs.power}, 0.1))` },
    }),
  },
  float: {
    category: "input",
    labelEn: "Value",
    labelPl: "Wartość",
    outputs: [{ id: "v", type: "float", labelEn: "Out", labelPl: "Wyj." }],
    params: [
      { id: "v", kind: "float", labelEn: "Value", labelPl: "Wartość", min: -2.0, max: 4.0, step: 0.02, default: 0.5 },
    ],
    emit: ({ params }) => ({ outputs: { v: glslFloat(params.v) } }),
  },
  color: {
    category: "input",
    labelEn: "Color",
    labelPl: "Kolor",
    outputs: [{ id: "c", type: "color", labelEn: "RGB", labelPl: "RGB" }],
    params: [
      { id: "hex", kind: "color", labelEn: "Color", labelPl: "Kolor", default: "#00e4ac" },
    ],
    emit: ({ params }) => ({ outputs: { c: hexToVec3Glsl(params.hex) } }),
  },

  // === NOISE & PATTERNS ===
  simplex: {
    category: "noise",
    labelEn: "Simplex Noise",
    labelPl: "Szum Simplex",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "float", labelEn: "Noise", labelPl: "Szum" }],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 1, max: 30, step: 0.2, default: 6.0 },
      { id: "speed", kind: "float", labelEn: "Anim", labelPl: "Ruch", min: 0, max: 3, step: 0.05, default: 0.35 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `sgNoise2((${inputs.uv}) * ${glslFloat(params.scale)} + vec2(uTime * ${glslFloat(params.speed)}, uTime * ${glslFloat(params.speed * 0.7)}))` },
    }),
  },
  fbm: {
    category: "noise",
    labelEn: "FBM Turbulence",
    labelPl: "Turbulencja FBM",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "float", labelEn: "FBM", labelPl: "FBM" }],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 1, max: 20, step: 0.2, default: 4.5 },
      { id: "oct", kind: "float", labelEn: "Octaves", labelPl: "Oktawy", min: 1, max: 6, step: 1, default: 4 },
      { id: "speed", kind: "float", labelEn: "Flow", labelPl: "Przepływ", min: 0, max: 2.5, step: 0.05, default: 0.3 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `sgFbm((${inputs.uv}) * ${glslFloat(params.scale)} + vec2(uTime * ${glslFloat(params.speed)}, -uTime * ${glslFloat(params.speed * 0.6)}), ${Math.round(params.oct)})` },
    }),
  },
  voronoi: {
    category: "noise",
    labelEn: "Voronoi Cells",
    labelPl: "Komórki Voronoi",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [
      { id: "cells", type: "float", labelEn: "Cells", labelPl: "Komórki" },
      { id: "edge",  type: "float", labelEn: "Cracks", labelPl: "Pęknięcia" },
    ],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 1, max: 24, step: 0.2, default: 6.0 },
      { id: "speed", kind: "float", labelEn: "Speed", labelPl: "Tempo", min: 0, max: 3, step: 0.05, default: 0.6 },
    ],
    emit: ({ inputs, params, safeVar }) => {
      const tmp = safeVar("vor");
      const sc = Math.max(1, Math.round(params.scale));
      return {
        code: `vec2 ${tmp} = sgVoronoi((${inputs.uv}) * ${glslFloat(sc)}, uTime * ${glslFloat(params.speed)}, ${glslFloat(sc)});`,
        outputs: {
          cells: `clamp(${tmp}.x, 0.0, 1.0)`,
          edge: `smoothstep(0.16, 0.0, ${tmp}.y)`,
        },
      };
    },
  },
  checker: {
    category: "noise",
    labelEn: "Checker / Grid",
    labelPl: "Szachownica / Siatka",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [
      { id: "check", type: "float", labelEn: "Checker", labelPl: "Krata" },
      { id: "grid",  type: "float", labelEn: "Lines", labelPl: "Linie" },
    ],
    params: [
      { id: "scale", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 1, max: 32, step: 1, default: 8 },
      { id: "width", kind: "float", labelEn: "Line W", labelPl: "Grubość", min: 0.02, max: 0.4, step: 0.01, default: 0.08 },
    ],
    emit: ({ inputs, params, safeVar }) => {
      const p = safeVar("p");
      const f = safeVar("f");
      return {
        code: `vec2 ${p} = (${inputs.uv}) * ${glslFloat(params.scale)};\nvec2 ${f} = abs(fract(${p}) - 0.5);`,
        outputs: {
          check: `mod(floor(${p}.x) + floor(${p}.y), 2.0)`,
          grid: `step(0.5 - ${glslFloat(params.width)}, max(${f}.x, ${f}.y))`,
        },
      };
    },
  },
  scanlines: {
    category: "noise",
    labelEn: "Scanlines / Waves",
    labelPl: "Linie skanu / Fale",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "float", labelEn: "Wave", labelPl: "Fala" }],
    params: [
      { id: "freq", kind: "float", labelEn: "Lines", labelPl: "Gęstość", min: 2, max: 80, step: 1, default: 28 },
      { id: "speed", kind: "float", labelEn: "Scroll", labelPl: "Przesuw", min: -8, max: 8, step: 0.2, default: 2.4 },
      { id: "sharp", kind: "float", labelEn: "Sharp", labelPl: "Ostrość", min: 0.5, max: 6, step: 0.1, default: 2.0 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `pow(0.5 + 0.5 * sin((${inputs.uv}).y * ${glslFloat(params.freq * 6.28318)} - uTime * ${glslFloat(params.speed * 3.0)}), ${glslFloat(params.sharp)})` },
    }),
  },

  // === VECTOR / UV ===
  uv_scroll: {
    category: "vector",
    labelEn: "UV Scroll & Tile",
    labelPl: "Przewijanie UV",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    params: [
      { id: "tileX", kind: "float", labelEn: "Tile X", labelPl: "Skala X", min: 0.2, max: 10, step: 0.1, default: 2.0 },
      { id: "tileY", kind: "float", labelEn: "Tile Y", labelPl: "Skala Y", min: 0.2, max: 10, step: 0.1, default: 2.0 },
      { id: "spdX",  kind: "float", labelEn: "Speed X", labelPl: "Pręd. X", min: -2, max: 2, step: 0.05, default: 0.2 },
      { id: "spdY",  kind: "float", labelEn: "Speed Y", labelPl: "Pręd. Y", min: -2, max: 2, step: 0.05, default: 0.15 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `((${inputs.uv}) * vec2(${glslFloat(params.tileX)}, ${glslFloat(params.tileY)}) + uTime * vec2(${glslFloat(params.spdX)}, ${glslFloat(params.spdY)}))` },
    }),
  },
  uv_twirl: {
    category: "vector",
    labelEn: "UV Twirl / Warp",
    labelPl: "Wir UV",
    inputs: [{ id: "uv", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    outputs: [{ id: "out", type: "vec2", labelEn: "UV", labelPl: "UV" }],
    params: [
      { id: "strength", kind: "float", labelEn: "Twist", labelPl: "Skręt", min: -10, max: 10, step: 0.1, default: 3.2 },
      { id: "radius", kind: "float", labelEn: "Radius", labelPl: "Promień", min: 0.1, max: 1.5, step: 0.05, default: 0.7 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `sgTwirl(${inputs.uv}, ${glslFloat(params.strength)}, ${glslFloat(params.radius)})` },
    }),
  },

  // === MATH ===
  math: {
    category: "math",
    labelEn: "Math",
    labelPl: "Matematyka",
    inputs: [
      { id: "a", type: "float", labelEn: "A", labelPl: "A", default: 0.5 },
      { id: "b", type: "float", labelEn: "B", labelPl: "B", default: 0.5 },
    ],
    outputs: [{ id: "out", type: "float", labelEn: "Out", labelPl: "Wynik" }],
    params: [
      {
        id: "op", kind: "select", labelEn: "Op", labelPl: "Działanie", default: "mul",
        options: [
          { value: "add", en: "Add (A + B)", pl: "Dodaj (A + B)" },
          { value: "sub", en: "Subtract (A - B)", pl: "Odejmij (A - B)" },
          { value: "mul", en: "Multiply (A * B)", pl: "Pomnóż (A * B)" },
          { value: "pow", en: "Power (A ^ B)", pl: "Potęga (A ^ B)" },
          { value: "min", en: "Min(A, B)", pl: "Min(A, B)" },
          { value: "max", en: "Max(A, B)", pl: "Max(A, B)" },
        ],
      },
      { id: "a", kind: "float", labelEn: "A", labelPl: "A", min: -2, max: 4, step: 0.05, default: 0.5 },
      { id: "b", kind: "float", labelEn: "B", labelPl: "B", min: -2, max: 4, step: 0.05, default: 1.0 },
    ],
    emit: ({ inputs, params }) => {
      const a = inputs.a, b = inputs.b;
      const map = {
        add: `(${a} + ${b})`,
        sub: `(${a} - ${b})`,
        mul: `(${a} * ${b})`,
        pow: `pow(max(${a}, 0.0001), ${b})`,
        min: `min(${a}, ${b})`,
        max: `max(${a}, ${b})`,
      };
      return { outputs: { out: map[params.op] || map.mul } };
    },
  },
  trig: {
    category: "math",
    labelEn: "Wave / Shape",
    labelPl: "Fala / Kształt",
    inputs: [{ id: "x", type: "float", labelEn: "In", labelPl: "Wej.", default: 0.5 }],
    outputs: [{ id: "out", type: "float", labelEn: "Out", labelPl: "Wyj." }],
    params: [
      {
        id: "fn", kind: "select", labelEn: "Func", labelPl: "Funkcja", default: "smoothstep",
        options: [
          { value: "smoothstep", en: "Smoothstep", pl: "Smoothstep" },
          { value: "sin", en: "Sine 0..1", pl: "Sinus 0..1" },
          { value: "oneminus", en: "1 - X (Invert)", pl: "1 - X (Odwróć)" },
          { value: "fract", en: "Fract (Repeat)", pl: "Fract (Powtórz)" },
          { value: "abs", en: "Abs(2X - 1)", pl: "Abs(2X - 1)" },
        ],
      },
      { id: "lo", kind: "float", labelEn: "Low / Freq", labelPl: "Min / Częst.", min: 0.0, max: 4.0, step: 0.02, default: 0.25 },
      { id: "hi", kind: "float", labelEn: "High", labelPl: "Max", min: 0.05, max: 4.0, step: 0.02, default: 0.75 },
    ],
    emit: ({ inputs, params }) => {
      const x = inputs.x;
      const lo = glslFloat(params.lo), hi = glslFloat(params.hi);
      const map = {
        smoothstep: `smoothstep(${lo}, max(${hi}, ${lo} + 0.001), ${x})`,
        sin: `(0.5 + 0.5 * sin(${x} * 6.28318 * max(${lo}, 0.1)))`,
        oneminus: `(1.0 - clamp(${x}, 0.0, 1.0))`,
        fract: `fract(${x} * max(${hi}, 0.2))`,
        abs: `abs(${x} * 2.0 - 1.0)`,
      };
      return { outputs: { out: map[params.fn] || map.smoothstep } };
    },
  },
  mix: {
    category: "color",
    labelEn: "Mix / Lerp",
    labelPl: "Mieszaj (Lerp)",
    inputs: [
      { id: "a", type: "color", labelEn: "Color A", labelPl: "Kolor A", defaultHex: "#1a2040" },
      { id: "b", type: "color", labelEn: "Color B", labelPl: "Kolor B", defaultHex: "#00f0ff" },
      { id: "t", type: "float", labelEn: "Factor", labelPl: "Waga", default: 0.5 },
    ],
    outputs: [{ id: "out", type: "color", labelEn: "Mix", labelPl: "Wynik" }],
    params: [
      { id: "a", kind: "color", labelEn: "A", labelPl: "A", default: "#1a2040" },
      { id: "b", kind: "color", labelEn: "B", labelPl: "B", default: "#00f0ff" },
      { id: "t", kind: "float", labelEn: "Factor", labelPl: "Waga", min: 0, max: 1, step: 0.01, default: 0.5 },
    ],
    emit: ({ inputs }) => ({
      outputs: { out: `mix(${inputs.a}, ${inputs.b}, clamp(${inputs.t}, 0.0, 1.0))` },
    }),
  },

  // === COLOR ===
  ramp: {
    category: "color",
    labelEn: "Color Ramp",
    labelPl: "Gradient kolorów",
    inputs: [{ id: "t", type: "float", labelEn: "Factor", labelPl: "Wartość", default: 0.5 }],
    outputs: [{ id: "out", type: "color", labelEn: "Color", labelPl: "Kolor" }],
    params: [
      { id: "c0", kind: "color", labelEn: "Low", labelPl: "Dół", default: "#12061f" },
      { id: "c1", kind: "color", labelEn: "Mid", labelPl: "Środek", default: "#ff4800" },
      { id: "c2", kind: "color", labelEn: "High", labelPl: "Góra", default: "#fff3a0" },
      { id: "mid", kind: "float", labelEn: "Mid Pos", labelPl: "Środek", min: 0.1, max: 0.9, step: 0.02, default: 0.5 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: {
        out: `sgColorRamp3(${inputs.t}, ${hexToVec3Glsl(params.c0)}, ${hexToVec3Glsl(params.c1)}, ${hexToVec3Glsl(params.c2)}, ${glslFloat(params.mid)})`,
      },
    }),
  },
  hsv: {
    category: "color",
    labelEn: "Rainbow / HSV",
    labelPl: "Tęcza / HSV",
    inputs: [{ id: "hue", type: "float", labelEn: "Hue", labelPl: "Barwa", default: 0.5 }],
    outputs: [{ id: "out", type: "color", labelEn: "RGB", labelPl: "RGB" }],
    params: [
      { id: "shift", kind: "float", labelEn: "Hue Shift", labelPl: "Przes. barwy", min: 0, max: 1, step: 0.01, default: 0.0 },
      { id: "sat", kind: "float", labelEn: "Sat", labelPl: "Nasycenie", min: 0, max: 1, step: 0.02, default: 0.88 },
      { id: "val", kind: "float", labelEn: "Bright", labelPl: "Jasność", min: 0, max: 1.5, step: 0.02, default: 0.95 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `sgHsv2rgb(vec3(fract(${inputs.hue} + ${glslFloat(params.shift)}), ${glslFloat(params.sat)}, ${glslFloat(params.val)}))` },
    }),
  },
  posterize: {
    category: "color",
    labelEn: "Cel Posterize",
    labelPl: "Pasma Cel",
    inputs: [{ id: "c", type: "color", labelEn: "Color", labelPl: "Kolor", defaultHex: "#ff9b26" }],
    outputs: [{ id: "out", type: "color", labelEn: "Bands", labelPl: "Pasma" }],
    params: [
      { id: "steps", kind: "float", labelEn: "Bands", labelPl: "Pasma", min: 2, max: 10, step: 1, default: 4 },
    ],
    emit: ({ inputs, params }) => ({
      outputs: { out: `(floor((${inputs.c}) * ${glslFloat(params.steps)} + 0.5) / ${glslFloat(params.steps)})` },
    }),
  },

  // === MASTER OUTPUT ===
  output: {
    category: "output",
    isOutput: true,
    singleton: true,
    preview: false,
    labelEn: "PBR Surface Output",
    labelPl: "Wyjście Materiału PBR",
    inputs: [
      { id: "baseColor", type: "color", labelEn: "Base Color", labelPl: "Kolor bazowy", defaultHex: "#38bdf8" },
      { id: "emission",  type: "color", labelEn: "Emission",   labelPl: "Emisja",       defaultHex: "#000000" },
      { id: "metallic",  type: "float", labelEn: "Metallic",   labelPl: "Metaliczność", default: 0.15 },
      { id: "roughness", type: "float", labelEn: "Roughness",  labelPl: "Szorstkość",   default: 0.32 },
      { id: "disp",      type: "float", labelEn: "Displace",   labelPl: "Deformacja",   default: 0.0 },
    ],
    params: [
      { id: "baseColor", kind: "color", labelEn: "Base Color", labelPl: "Kolor", default: "#38bdf8" },
      { id: "metallic",  kind: "float", labelEn: "Metallic",   labelPl: "Metal", min: 0, max: 1, step: 0.02, default: 0.15 },
      { id: "roughness", kind: "float", labelEn: "Roughness",  labelPl: "Szorstkość", min: 0.05, max: 1, step: 0.02, default: 0.32 },
      { id: "emitGain",  kind: "float", labelEn: "Glow Gain",  labelPl: "Moc emisji", min: 0, max: 4, step: 0.1, default: 1.8 },
      { id: "dispGain",  kind: "float", labelEn: "Disp Amp",   labelPl: "Siła deform.", min: 0, max: 0.35, step: 0.01, default: 0.12 },
    ],
  },
};

export const SG_PRESETS = [
  {
    id: "SG1",
    mesh: 0,
    env: 1,
    en: "Sci-Fi Hologram",
    pl: "Hologram Sci-Fi",
    graph: {
      nodes: [
        { id: "n1", type: "uv", x: 24, y: 36, params: { scale: 1.0 } },
        { id: "n2", type: "scanlines", x: 260, y: 24, params: { freq: 26, speed: 2.2, sharp: 3.4 } },
        { id: "n3", type: "fresnel", x: 260, y: 260, params: { power: 2.8 } },
        { id: "n4", type: "math", x: 510, y: 120, params: { op: "max", a: 0.5, b: 0.5 } },
        { id: "n5", type: "ramp", x: 750, y: 90, params: { c0: "#020612", c1: "#007cc7", c2: "#6cfcf0", mid: 0.58 } },
        { id: "out", type: "output", x: 1010, y: 100, params: { baseColor: "#061024", metallic: 0.35, roughness: 0.18, emitGain: 1.45, dispGain: 0.02 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "uv", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n4", toPort: "a" },
        { id: "e3", fromNode: "n3", fromPort: "out", toNode: "n4", toPort: "b" },
        { id: "e4", fromNode: "n4", fromPort: "out", toNode: "n5", toPort: "t" },
        { id: "e5", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "emission" },
        { id: "e6", fromNode: "n2", fromPort: "out", toNode: "out", toPort: "disp" },
      ],
    },
  },
  {
    id: "SG2",
    mesh: 0,
    env: 2,
    en: "Molten Magma",
    pl: "Płynna magma",
    graph: {
      nodes: [
        { id: "n1", type: "uv", x: 24, y: 80, params: { scale: 1.0 } },
        { id: "n2", type: "voronoi", x: 260, y: 30, params: { scale: 6.0, speed: 0.55 } },
        { id: "n3", type: "fbm", x: 260, y: 270, params: { scale: 5.0, oct: 4, speed: 0.25 } },
        { id: "n4", type: "math", x: 510, y: 120, params: { op: "add", a: 0.5, b: 0.5 } },
        { id: "n5", type: "ramp", x: 750, y: 40, params: { c0: "#000000", c1: "#ff3300", c2: "#ffe875", mid: 0.52 } },
        { id: "n6", type: "ramp", x: 750, y: 295, params: { c0: "#100c12", c1: "#261b1c", c2: "#42271e", mid: 0.55 } },
        { id: "out", type: "output", x: 1010, y: 120, params: { baseColor: "#141016", metallic: 0.08, roughness: 0.72, emitGain: 2.3, dispGain: 0.055 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "uv", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n1", fromPort: "uv", toNode: "n3", toPort: "uv" },
        { id: "e3", fromNode: "n2", fromPort: "edge", toNode: "n4", toPort: "a" },
        { id: "e4", fromNode: "n3", fromPort: "out", toNode: "n4", toPort: "b" },
        { id: "e5", fromNode: "n2", fromPort: "edge", toNode: "n5", toPort: "t" },
        { id: "e6", fromNode: "n3", fromPort: "out", toNode: "n6", toPort: "t" },
        { id: "e7", fromNode: "n6", fromPort: "out", toNode: "out", toPort: "baseColor" },
        { id: "e8", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "emission" },
        { id: "e9", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "disp" },
      ],
    },
  },
  {
    id: "SG3",
    mesh: 1,
    env: 1,
    en: "Energy Forcefield",
    pl: "Pole siłowe",
    graph: {
      nodes: [
        { id: "n1", type: "uv_scroll", x: 24, y: 50, params: { tileX: 3.0, tileY: 2.0, spdX: 0.25, spdY: -0.18 } },
        { id: "n2", type: "voronoi", x: 270, y: 30, params: { scale: 7.0, speed: 1.1 } },
        { id: "n3", type: "fresnel", x: 270, y: 270, params: { power: 2.2 } },
        { id: "n4", type: "math", x: 520, y: 120, params: { op: "add", a: 0.5, b: 0.5 } },
        { id: "n5", type: "ramp", x: 760, y: 90, params: { c0: "#080620", c1: "#7c3aed", c2: "#22f5d4", mid: 0.52 } },
        { id: "out", type: "output", x: 1020, y: 100, params: { baseColor: "#140e30", metallic: 0.65, roughness: 0.16, emitGain: 2.3, dispGain: 0.06 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n2", fromPort: "edge", toNode: "n4", toPort: "a" },
        { id: "e3", fromNode: "n3", fromPort: "out", toNode: "n4", toPort: "b" },
        { id: "e4", fromNode: "n4", fromPort: "out", toNode: "n5", toPort: "t" },
        { id: "e5", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "emission" },
        { id: "e6", fromNode: "n2", fromPort: "cells", toNode: "out", toPort: "disp" },
      ],
    },
  },
  {
    id: "SG4",
    mesh: 1,
    env: 0,
    en: "Iridescent Oil Slick",
    pl: "Tęczowy chrom",
    graph: {
      nodes: [
        { id: "n1", type: "uv_twirl", x: 24, y: 40, params: { strength: 2.8, radius: 0.85 } },
        { id: "n2", type: "fbm", x: 268, y: 30, params: { scale: 3.6, oct: 4, speed: 0.22 } },
        { id: "n3", type: "fresnel", x: 268, y: 270, params: { power: 1.6 } },
        { id: "n4", type: "math", x: 515, y: 120, params: { op: "add", a: 0.5, b: 0.5 } },
        { id: "n5", type: "hsv", x: 755, y: 100, params: { shift: 0.55, sat: 0.88, val: 0.96 } },
        { id: "out", type: "output", x: 1005, y: 100, params: { baseColor: "#99ccff", metallic: 0.94, roughness: 0.12, emitGain: 0.25, dispGain: 0.04 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n4", toPort: "a" },
        { id: "e3", fromNode: "n3", fromPort: "out", toNode: "n4", toPort: "b" },
        { id: "e4", fromNode: "n4", fromPort: "out", toNode: "n5", toPort: "hue" },
        { id: "e5", fromNode: "n5", fromPort: "out", toNode: "out", toPort: "baseColor" },
        { id: "e6", fromNode: "n2", fromPort: "out", toNode: "out", toPort: "disp" },
      ],
    },
  },
  {
    id: "SG5",
    mesh: 3,
    env: 2,
    en: "Animated Ocean Wave",
    pl: "Fale oceanu 3D",
    graph: {
      nodes: [
        { id: "n1", type: "uv_scroll", x: 24, y: 40, params: { tileX: 2.2, tileY: 2.2, spdX: 0.28, spdY: 0.16 } },
        { id: "n2", type: "fbm", x: 270, y: 40, params: { scale: 3.2, oct: 5, speed: 0.45 } },
        { id: "n3", type: "trig", x: 520, y: 240, params: { fn: "smoothstep", lo: 0.58, hi: 0.82 } },
        { id: "n4", type: "ramp", x: 520, y: 20, params: { c0: "#052242", c1: "#0992a8", c2: "#e8fffd", mid: 0.62 } },
        { id: "out", type: "output", x: 800, y: 90, params: { baseColor: "#0992a8", metallic: 0.08, roughness: 0.10, emitGain: 0.45, dispGain: 0.28 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "out", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n4", toPort: "t" },
        { id: "e3", fromNode: "n2", fromPort: "out", toNode: "n3", toPort: "x" },
        { id: "e4", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "baseColor" },
        { id: "e5", fromNode: "n3", fromPort: "out", toNode: "out", toPort: "roughness" },
        { id: "e6", fromNode: "n2", fromPort: "out", toNode: "out", toPort: "disp" },
      ],
    },
  },
  {
    id: "SG6",
    mesh: 2,
    env: 0,
    en: "Comic Cel Rim",
    pl: "Komiksowy Cel Rim",
    graph: {
      nodes: [
        { id: "n1", type: "uv", x: 24, y: 40, params: { scale: 1.5 } },
        { id: "n2", type: "fbm", x: 260, y: 30, params: { scale: 3.4, oct: 3, speed: 0.15 } },
        { id: "n3", type: "ramp", x: 500, y: 20, params: { c0: "#28144a", c1: "#f97316", c2: "#fde047", mid: 0.5 } },
        { id: "n4", type: "posterize", x: 740, y: 20, params: { steps: 3 } },
        { id: "n5", type: "fresnel", x: 500, y: 280, params: { power: 3.4 } },
        { id: "n6", type: "ramp", x: 740, y: 270, params: { c0: "#000000", c1: "#ff2a78", c2: "#ffe761", mid: 0.65 } },
        { id: "out", type: "output", x: 990, y: 110, params: { baseColor: "#f97316", metallic: 0.05, roughness: 0.55, emitGain: 1.6, dispGain: 0.0 } },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromPort: "uv", toNode: "n2", toPort: "uv" },
        { id: "e2", fromNode: "n2", fromPort: "out", toNode: "n3", toPort: "t" },
        { id: "e3", fromNode: "n3", fromPort: "out", toNode: "n4", toPort: "c" },
        { id: "e4", fromNode: "n5", fromPort: "out", toNode: "n6", toPort: "t" },
        { id: "e5", fromNode: "n4", fromPort: "out", toNode: "out", toPort: "baseColor" },
        { id: "e6", fromNode: "n6", fromPort: "out", toNode: "out", toPort: "emission" },
      ],
    },
  },
];
