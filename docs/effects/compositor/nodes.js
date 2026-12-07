// Post-FX Compositor (#41): 17 multi-pass FBO filter nodes, GLSL passes, and 6 branching presets.
import { hexToRgbArray } from "../../src/node-graph/types.js";

export const COMP_PASS_SHADERS = {
  bright: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uP0, uP1; // threshold, gain
out vec4 fragColor;
void main() {
  vec3 c = texture(uIn0, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float w = smoothstep(uP0, uP0 + 0.25, l);
  fragColor = vec4(c * w * uP1, 1.0);
}`,

  blur: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0, uP1; // radius, mode (0=gaussian, 1=radial)
out vec4 fragColor;
void main() {
  vec2 px = 1.0 / max(uRes, vec2(1.0));
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  if (uP1 > 0.5) {
    vec2 dir = (vUv - 0.5) * uP0 * 0.012;
    for (int i = -5; i <= 5; i++) {
      float fi = float(i);
      float w = exp(-fi * fi * 0.09);
      acc += texture(uIn0, clamp(vUv - dir * fi, 0.001, 0.999)).rgb * w;
      wsum += w;
    }
  } else {
    float r = max(uP0, 0.5);
    for (int y = -3; y <= 3; y++) {
      for (int x = -3; x <= 3; x++) {
        vec2 off = vec2(float(x), float(y)) * px * r;
        float w = exp(-float(x * x + y * y) * 0.22);
        acc += texture(uIn0, clamp(vUv + off, 0.001, 0.999)).rgb * w;
        wsum += w;
      }
    }
  }
  fragColor = vec4(acc / wsum, 1.0);
}`,

  bloom: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0, uP1, uP2; // threshold, intensity, radius
out vec4 fragColor;
void main() {
  vec3 base = texture(uIn0, vUv).rgb;
  vec2 px = (1.0 / max(uRes, vec2(1.0))) * max(uP2, 1.0);
  vec3 glow = vec3(0.0);
  float wsum = 0.0;
  for (int y = -3; y <= 3; y++) {
    for (int x = -3; x <= 3; x++) {
      vec3 s = texture(uIn0, clamp(vUv + vec2(float(x), float(y)) * px * 1.8, 0.001, 0.999)).rgb;
      float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
      float w = exp(-float(x * x + y * y) * 0.18) * smoothstep(uP0, uP0 + 0.28, l);
      glow += s * w;
      wsum += exp(-float(x * x + y * y) * 0.18);
    }
  }
  fragColor = vec4(clamp(base + (glow / wsum) * uP1 * 2.2, 0.0, 1.0), 1.0);
}`,

  sobel: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0, uP1, uP2; // thickness, threshold, mode (0=ink overlay, 1=white paper, 2=neon edges)
uniform vec3 uC0;
out vec4 fragColor;
float luma(vec2 uv) {
  return dot(texture(uIn0, clamp(uv, 0.001, 0.999)).rgb, vec3(0.299, 0.587, 0.114));
}
void main() {
  vec2 d = (1.0 / max(uRes, vec2(1.0))) * max(uP0, 0.5);
  float tl = luma(vUv + vec2(-d.x,  d.y));
  float t  = luma(vUv + vec2( 0.0,  d.y));
  float tr = luma(vUv + vec2( d.x,  d.y));
  float l  = luma(vUv + vec2(-d.x,  0.0));
  float r  = luma(vUv + vec2( d.x,  0.0));
  float bl = luma(vUv + vec2(-d.x, -d.y));
  float b  = luma(vUv + vec2( 0.0, -d.y));
  float br = luma(vUv + vec2( d.x, -d.y));
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
  float g = sqrt(gx * gx + gy * gy);
  float edge = smoothstep(uP1, uP1 + 0.16, g);
  vec3 src = texture(uIn0, vUv).rgb;
  vec3 col;
  if (uP2 < 0.5) col = mix(src, uC0, edge);
  else if (uP2 < 1.5) col = mix(vec3(0.96, 0.94, 0.89), uC0, edge);
  else col = mix(vec3(0.03, 0.03, 0.06), uC0 * 1.4, edge);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,

  cel: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uP0, uP1; // bands, saturation
out vec4 fragColor;
void main() {
  vec3 c = texture(uIn0, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float q = floor(l * uP0 + 0.5) / max(uP0, 1.0);
  vec3 banded = c * (q / max(l, 0.001));
  float bl = dot(banded, vec3(0.2126, 0.7152, 0.0722));
  vec3 outC = mix(vec3(bl), banded, uP1);
  fragColor = vec4(clamp(outC, 0.0, 1.0), 1.0);
}`,

  pixelate: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0; // pixel size
out vec4 fragColor;
void main() {
  vec2 stepUv = max(uP0, 1.0) / max(uRes, vec2(1.0));
  vec2 p = (floor(vUv / stepUv) + 0.5) * stepUv;
  fragColor = vec4(texture(uIn0, clamp(p, 0.001, 0.999)).rgb, 1.0);
}`,

  dither: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0, uP1, uP2; // levels, scale, palette (0=RGB, 1=GameBoy, 2=Cyber)
out vec4 fragColor;
float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[i] + 0.5) / 16.0 - 0.5;
}
void main() {
  ivec2 px = ivec2(floor(gl_FragCoord.xy / max(uP1, 1.0)));
  float b = bayer4(px);
  vec3 c = texture(uIn0, vUv).rgb;
  float lv = max(uP0, 2.0);
  if (uP2 > 0.5 && uP2 < 1.5) {
    float l = clamp(dot(c, vec3(0.299, 0.587, 0.114)) + b * 0.28, 0.0, 1.0);
    float q = floor(l * 3.99) / 3.0;
    vec3 gb0 = vec3(0.06, 0.22, 0.06);
    vec3 gb1 = vec3(0.19, 0.38, 0.19);
    vec3 gb2 = vec3(0.55, 0.67, 0.06);
    vec3 gb3 = vec3(0.61, 0.74, 0.06);
    c = q < 0.34 ? mix(gb0, gb1, q * 3.0) : (q < 0.67 ? mix(gb1, gb2, (q - 0.33) * 3.0) : mix(gb2, gb3, (q - 0.66) * 3.0));
  } else if (uP2 >= 1.5) {
    float l = clamp(dot(c, vec3(0.299, 0.587, 0.114)) + b * 0.25, 0.0, 1.0);
    c = l < 0.33 ? vec3(0.05, 0.04, 0.14) : (l < 0.66 ? vec3(0.95, 0.18, 0.55) : vec3(0.14, 0.94, 0.96));
  } else {
    c = floor(clamp(c + b / lv, 0.0, 1.0) * (lv - 1.0) + 0.5) / (lv - 1.0);
  }
  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`,

  halftone: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0, uP1, uP2; // dot scale, strength, mono
out vec4 fragColor;
void main() {
  vec3 c = texture(uIn0, vUv).rgb;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  float a = 0.52;
  mat2 rot = mat2(cos(a), -sin(a), sin(a), cos(a));
  vec2 cell = fract((rot * gl_FragCoord.xy) / max(uP0, 2.0)) - 0.5;
  float dist = length(cell);
  float rad = sqrt(max(1.0 - l, 0.0)) * 0.52;
  float dotMask = smoothstep(rad + 0.06, rad - 0.06, dist);
  vec3 ink = uP2 > 0.5 ? mix(vec3(0.96, 0.93, 0.86), vec3(0.07, 0.06, 0.10), dotMask) : mix(c, c * 0.22, dotMask * 0.78);
  fragColor = vec4(mix(c, ink, uP1), 1.0);
}`,

  kuwahara: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0; // radius
out vec4 fragColor;
void main() {
  vec2 px = (1.0 / max(uRes, vec2(1.0))) * max(uP0 * 0.55, 0.6);
  vec3 m[4];
  vec3 s[4];
  for (int k = 0; k < 4; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); }
  for (int j = -2; j <= 0; j++) {
    for (int i = -2; i <= 0; i++) {
      vec3 c0 = texture(uIn0, clamp(vUv + vec2(float(i), float(j)) * px, 0.001, 0.999)).rgb;
      vec3 c1 = texture(uIn0, clamp(vUv + vec2(float(i + 2), float(j)) * px, 0.001, 0.999)).rgb;
      vec3 c2 = texture(uIn0, clamp(vUv + vec2(float(i), float(j + 2)) * px, 0.001, 0.999)).rgb;
      vec3 c3 = texture(uIn0, clamp(vUv + vec2(float(i + 2), float(j + 2)) * px, 0.001, 0.999)).rgb;
      m[0] += c0; s[0] += c0 * c0;
      m[1] += c1; s[1] += c1 * c1;
      m[2] += c2; s[2] += c2 * c2;
      m[3] += c3; s[3] += c3 * c3;
    }
  }
  float minVar = 1e9;
  vec3 best = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    m[k] /= 9.0;
    vec3 v = abs(s[k] / 9.0 - m[k] * m[k]);
    float sigma = v.r + v.g + v.b;
    if (sigma < minVar) { minVar = sigma; best = m[k]; }
  }
  fragColor = vec4(best, 1.0);
}`,

  chroma: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uP0, uP1; // strength, radial
out vec4 fragColor;
void main() {
  vec2 dir = vUv - 0.5;
  float dist = mix(1.0, length(dir) * 2.2, uP1);
  vec2 off = normalize(dir + vec2(0.0001)) * uP0 * 0.014 * dist;
  float r = texture(uIn0, clamp(vUv + off, 0.001, 0.999)).r;
  float g = texture(uIn0, vUv).g;
  float b = texture(uIn0, clamp(vUv - off, 0.001, 0.999)).b;
  fragColor = vec4(r, g, b, 1.0);
}`,

  crt: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform vec2 uRes;
uniform float uP0, uP1, uP2; // curvature, scanlines, phosphor
out vec4 fragColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  p *= 1.0 + uP0 * 0.18 * r2;
  vec2 uv = p * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    fragColor = vec4(0.02, 0.02, 0.03, 1.0);
    return;
  }
  vec3 c = texture(uIn0, uv).rgb;
  float scan = 1.0 - uP1 * (0.42 + 0.42 * sin(uv.y * uRes.y * 1.55));
  float mask = 1.0 - uP2 * 0.25 * (0.5 + 0.5 * sin(uv.x * uRes.x * 2.1));
  float vig = smoothstep(1.45, 0.55, length(p));
  fragColor = vec4(c * scan * mask * mix(1.0, vig, 0.45), 1.0);
}`,

  glitch: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uTime;
uniform float uP0, uP1; // amount, speed
out vec4 fragColor;
float hash11(float p) { return fract(sin(p * 127.1) * 43758.5453); }
void main() {
  float t = floor(uTime * max(uP1 * 8.0, 1.0));
  float band = floor(vUv.y * 26.0);
  float rnd = hash11(band + t * 19.3);
  float tear = step(1.0 - uP0 * 0.45, rnd) * (hash11(band * 7.1 + t) - 0.5) * 0.14 * uP0;
  vec2 uv = vec2(fract(vUv.x + tear), vUv.y);
  float split = 0.008 * uP0 + abs(tear) * 0.5;
  float r = texture(uIn0, clamp(uv + vec2(split, 0.0), 0.001, 0.999)).r;
  float g = texture(uIn0, uv).g;
  float b = texture(uIn0, clamp(uv - vec2(split, 0.0), 0.001, 0.999)).b;
  float lineNoise = (hash11(vUv.y * 400.0 + uTime * 30.0) - 0.5) * 0.08 * uP0;
  fragColor = vec4(clamp(vec3(r, g, b) + lineNoise, 0.0, 1.0), 1.0);
}`,

  vignette: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uTime;
uniform float uP0, uP1; // vignette, grain
out vec4 fragColor;
void main() {
  vec3 c = texture(uIn0, vUv).rgb;
  float d = length((vUv - 0.5) * vec2(1.35, 1.0));
  float vig = smoothstep(0.95, 0.25, d * (0.65 + uP0 * 0.75));
  c *= mix(1.0, vig, uP0);
  float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 173.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  c += g * uP1 * 0.18;
  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`,

  grade: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uP0, uP1, uP2, uP3; // exposure, contrast, sat, temp
out vec4 fragColor;
void main() {
  vec3 c = texture(uIn0, vUv).rgb * pow(2.0, uP0);
  c = (c - 0.5) * uP1 + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uP2);
  c *= vec3(1.0 + uP3 * 0.22, 1.0, 1.0 - uP3 * 0.22);
  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`,

  duotone: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform float uP0; // contrast
uniform vec3 uC0, uC1;
out vec4 fragColor;
void main() {
  vec3 c = texture(uIn0, vUv).rgb;
  float l = clamp((dot(c, vec3(0.299, 0.587, 0.114)) - 0.5) * uP0 + 0.5, 0.0, 1.0);
  fragColor = vec4(mix(uC0, uC1, l), 1.0);
}`,

  blend: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uIn0;
uniform sampler2D uIn1;
uniform float uP0, uP1; // mode, factor
out vec4 fragColor;
void main() {
  vec3 a = texture(uIn0, vUv).rgb;
  vec3 b = texture(uIn1, vUv).rgb;
  vec3 r = b;
  int m = int(uP0 + 0.5);
  if (m == 1) r = a + b;
  else if (m == 2) r = 1.0 - (1.0 - a) * (1.0 - b);
  else if (m == 3) r = a * b;
  else if (m == 4) r = mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(0.5, a));
  else if (m == 5) r = abs(a - b);
  fragColor = vec4(clamp(mix(a, r, uP1), 0.0, 1.0), 1.0);
}`,

  present: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uRaw;
uniform sampler2D uFinal;
uniform float uSplitX;
out vec4 fragColor;
void main() {
  bool rawSide = (uSplitX > 0.0 && vUv.x < uSplitX);
  fragColor = rawSide ? texture(uRaw, vUv) : texture(uFinal, vUv);
}`,
};

export const COMP_NODES = {
  scene: {
    category: "input",
    singleton: true,
    locked: true,
    labelEn: "3D Source Scene",
    labelPl: "Scena 3D (Źródło)",
    outputs: [{ id: "img", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    params: [
      {
        id: "scene", kind: "select", labelEn: "Scene", labelPl: "Scena", default: "0",
        options: [
          { value: "0", en: "Neon Cyber Alley", pl: "Cyber Uliczka" },
          { value: "1", en: "Desert Outpost", pl: "Pustynny Posterunek" },
          { value: "2", en: "Orbital Reactor", pl: "Reaktor Orbitalny" },
        ],
      },
    ],
  },
  bright: {
    category: "blur",
    labelEn: "Bright Pass",
    labelPl: "Próg jasności",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Bright", labelPl: "Blask" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Threshold", labelPl: "Próg", min: 0.1, max: 0.95, step: 0.02, default: 0.62 },
      { id: "p1", kind: "float", labelEn: "Gain", labelPl: "Wzmocn.", min: 0.2, max: 3.0, step: 0.05, default: 1.45 },
    ],
  },
  blur: {
    category: "blur",
    labelEn: "Blur",
    labelPl: "Rozmycie",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Blur", labelPl: "Wynik" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Radius", labelPl: "Promień", min: 0.5, max: 8.0, step: 0.1, default: 3.2 },
      {
        id: "p1", kind: "select", labelEn: "Type", labelPl: "Tryb", default: "0",
        options: [
          { value: "0", en: "Gaussian", pl: "Gaussowskie" },
          { value: "1", en: "Radial Zoom", pl: "Radialne" },
        ],
      },
    ],
  },
  bloom: {
    category: "blur",
    labelEn: "Bloom Glow",
    labelPl: "Poświata Bloom",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Threshold", labelPl: "Próg", min: 0.2, max: 0.95, step: 0.02, default: 0.62 },
      { id: "p1", kind: "float", labelEn: "Intensity", labelPl: "Siła", min: 0.0, max: 2.0, step: 0.05, default: 0.95 },
      { id: "p2", kind: "float", labelEn: "Radius", labelPl: "Promień", min: 1.0, max: 6.0, step: 0.1, default: 2.8 },
    ],
  },
  sobel: {
    category: "stylize",
    labelEn: "Sobel Outline",
    labelPl: "Kontur Sobel",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Edges", labelPl: "Krawędzie" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Width", labelPl: "Grubość", min: 0.5, max: 4.0, step: 0.1, default: 1.4 },
      { id: "p1", kind: "float", labelEn: "Threshold", labelPl: "Próg", min: 0.05, max: 0.8, step: 0.02, default: 0.22 },
      {
        id: "p2", kind: "select", labelEn: "Mode", labelPl: "Tryb", default: "1",
        options: [
          { value: "0", en: "Overlay Ink", pl: "Kontur na obrazie" },
          { value: "1", en: "Paper + Ink", pl: "Papier + Tusz" },
          { value: "2", en: "Neon Edges", pl: "Neonowe krawędzie" },
        ],
      },
      { id: "c0", kind: "color", labelEn: "Ink Color", labelPl: "Kolor linii", default: "#12101a" },
    ],
  },
  cel: {
    category: "stylize",
    labelEn: "Cel Quantize",
    labelPl: "Kwantyzacja Cel",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Cel", labelPl: "Cel" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Bands", labelPl: "Pasma", min: 2, max: 10, step: 1, default: 4 },
      { id: "p1", kind: "float", labelEn: "Sat", labelPl: "Nasycenie", min: 0.4, max: 2.0, step: 0.05, default: 1.25 },
    ],
  },
  pixelate: {
    category: "stylize",
    labelEn: "Pixelate",
    labelPl: "Pikselizacja",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Pixels", labelPl: "Piksele" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Pixel Size", labelPl: "Rozmiar px", min: 2, max: 20, step: 1, default: 6 },
    ],
  },
  dither: {
    category: "stylize",
    labelEn: "Bayer Dither",
    labelPl: "Dithering Bayera",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Dither", labelPl: "Wynik" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Levels", labelPl: "Poziomy", min: 2, max: 12, step: 1, default: 5 },
      { id: "p1", kind: "float", labelEn: "Scale", labelPl: "Skala", min: 1, max: 6, step: 1, default: 2 },
      {
        id: "p2", kind: "select", labelEn: "Palette", labelPl: "Paleta", default: "0",
        options: [
          { value: "0", en: "Full RGB", pl: "Pełne RGB" },
          { value: "1", en: "1989 Handheld", pl: "Konsola 1989" },
          { value: "2", en: "Cyber 3-Color", pl: "Cyber 3 kolory" },
        ],
      },
    ],
  },
  halftone: {
    category: "stylize",
    labelEn: "Halftone Dots",
    labelPl: "Raster komiksowy",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Dots", labelPl: "Raster" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Dot Size", labelPl: "Rozmiar", min: 3, max: 16, step: 0.5, default: 6.5 },
      { id: "p1", kind: "float", labelEn: "Mix", labelPl: "Siła", min: 0, max: 1, step: 0.02, default: 0.42 },
      {
        id: "p2", kind: "select", labelEn: "Mode", labelPl: "Tryb", default: "0",
        options: [
          { value: "0", en: "Color Print", pl: "Druk kolorowy" },
          { value: "1", en: "Manga Ink", pl: "Tusz Manga" },
        ],
      },
    ],
  },
  kuwahara: {
    category: "stylize",
    labelEn: "Oil Paint",
    labelPl: "Obraz olejny",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Paint", labelPl: "Obraz" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Brush", labelPl: "Pędzel", min: 1, max: 7, step: 0.2, default: 3.6 },
    ],
  },
  chroma: {
    category: "retro",
    labelEn: "Chromatic Aberr.",
    labelPl: "Aberracja chrom.",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "RGB", labelPl: "RGB" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Offset", labelPl: "Przesunięcie", min: 0, max: 2.5, step: 0.05, default: 0.65 },
      { id: "p1", kind: "float", labelEn: "Radial", labelPl: "Brzegi", min: 0, max: 1, step: 0.05, default: 0.85 },
    ],
  },
  crt: {
    category: "retro",
    labelEn: "CRT & Scanlines",
    labelPl: "Monitor CRT",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "CRT", labelPl: "CRT" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Curve", labelPl: "Wypukłość", min: 0, max: 1.5, step: 0.05, default: 0.55 },
      { id: "p1", kind: "float", labelEn: "Scanlines", labelPl: "Linie", min: 0, max: 1.0, step: 0.02, default: 0.42 },
      { id: "p2", kind: "float", labelEn: "Phosphor", labelPl: "Luminofor", min: 0, max: 1.0, step: 0.02, default: 0.45 },
    ],
  },
  glitch: {
    category: "retro",
    labelEn: "VHS Glitch",
    labelPl: "Glitch VHS",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Glitch", labelPl: "Glitch" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Amount", labelPl: "Siła", min: 0, max: 1.5, step: 0.05, default: 0.65 },
      { id: "p1", kind: "float", labelEn: "Speed", labelPl: "Tempo", min: 0.2, max: 3.0, step: 0.1, default: 1.2 },
    ],
  },
  vignette: {
    category: "retro",
    labelEn: "Vignette & Grain",
    labelPl: "Winieta i ziarno",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Film", labelPl: "Film" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Vignette", labelPl: "Winieta", min: 0, max: 1.0, step: 0.02, default: 0.55 },
      { id: "p1", kind: "float", labelEn: "Grain", labelPl: "Ziarno", min: 0, max: 1.0, step: 0.02, default: 0.25 },
    ],
  },
  grade: {
    category: "combine",
    labelEn: "Color Grade",
    labelPl: "Korekcja barw",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Color", labelPl: "Kolor" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Exposure", labelPl: "Ekspozycja", min: -1.5, max: 1.5, step: 0.05, default: 0.1 },
      { id: "p1", kind: "float", labelEn: "Contrast", labelPl: "Kontrast", min: 0.5, max: 1.8, step: 0.02, default: 1.15 },
      { id: "p2", kind: "float", labelEn: "Sat", labelPl: "Nasycenie", min: 0.0, max: 2.0, step: 0.02, default: 1.18 },
      { id: "p3", kind: "float", labelEn: "Warmth", labelPl: "Temp.", min: -1.0, max: 1.0, step: 0.05, default: 0.0 },
    ],
  },
  duotone: {
    category: "combine",
    labelEn: "Duotone",
    labelPl: "Duoton",
    inputs: [{ id: "in0", type: "tex", labelEn: "Image", labelPl: "Obraz" }],
    outputs: [{ id: "img", type: "tex", labelEn: "Duo", labelPl: "Duoton" }],
    params: [
      { id: "p0", kind: "float", labelEn: "Contrast", labelPl: "Kontrast", min: 0.5, max: 2.5, step: 0.05, default: 1.35 },
      { id: "c0", kind: "color", labelEn: "Dark", labelPl: "Cień", default: "#12101c" },
      { id: "c1", kind: "color", labelEn: "Light", labelPl: "Światło", default: "#f6ebd4" },
    ],
  },
  blend: {
    category: "combine",
    labelEn: "Blend / Mix",
    labelPl: "Mieszaj (Blend)",
    inputs: [
      { id: "in0", type: "tex", labelEn: "Base A", labelPl: "Baza A" },
      { id: "in1", type: "tex", labelEn: "Layer B", labelPl: "Warstwa B" },
    ],
    outputs: [{ id: "img", type: "tex", labelEn: "Result", labelPl: "Wynik" }],
    params: [
      {
        id: "p0", kind: "select", labelEn: "Mode", labelPl: "Tryb", default: "1",
        options: [
          { value: "0", en: "Mix (Alpha)", pl: "Mieszaj (Mix)" },
          { value: "1", en: "Add (Glow)", pl: "Dodaj (Add)" },
          { value: "2", en: "Screen", pl: "Ekran (Screen)" },
          { value: "3", en: "Multiply", pl: "Mnożenie (Multiply)" },
          { value: "4", en: "Overlay", pl: "Nakładka (Overlay)" },
          { value: "5", en: "Difference", pl: "Różnica (Diff)" },
        ],
      },
      { id: "p1", kind: "float", labelEn: "Factor", labelPl: "Waga", min: 0, max: 1, step: 0.02, default: 0.85 },
    ],
  },
  output: {
    category: "output",
    isOutput: true,
    singleton: true,
    preview: false,
    labelEn: "Compositor Output",
    labelPl: "Wyjście Compositora",
    inputs: [{ id: "in0", type: "tex", labelEn: "Final Image", labelPl: "Obraz końcowy" }],
    params: [],
  },
};

export function readCompUniforms(node) {
  const p = node.params || {};
  return {
    p0: Number(p.p0 ?? 0),
    p1: Number(p.p1 ?? 0),
    p2: Number(p.p2 ?? 0),
    p3: Number(p.p3 ?? 0),
    c0: hexToRgbArray(p.c0 || "#12101a"),
    c1: hexToRgbArray(p.c1 || "#f6ebd4"),
  };
}

export const CP_PRESETS = [
  {
    id: "CP1",
    en: "Cyberpunk Overdrive",
    pl: "Cyberpunk Overdrive",
    graph: {
      nodes: [
        { id: "src", type: "scene", x: 24, y: 140, params: { scene: "0" } },
        { id: "n1", type: "bright", x: 268, y: 24, params: { p0: 0.52, p1: 1.65 } },
        { id: "n2", type: "blur", x: 510, y: 24, params: { p0: 4.5, p1: "0" } },
        { id: "n3", type: "chroma", x: 390, y: 255, params: { p0: 0.72, p1: 0.88 } },
        { id: "n4", type: "blend", x: 755, y: 120, params: { p0: "1", p1: 0.82 } },
        { id: "n5", type: "vignette", x: 1000, y: 120, params: { p0: 0.58, p1: 0.24 } },
        { id: "out", type: "output", x: 1240, y: 140, params: {} },
      ],
      edges: [
        { id: "e1", fromNode: "src", fromPort: "img", toNode: "n1", toPort: "in0" },
        { id: "e2", fromNode: "n1", fromPort: "img", toNode: "n2", toPort: "in0" },
        { id: "e3", fromNode: "src", fromPort: "img", toNode: "n3", toPort: "in0" },
        { id: "e4", fromNode: "n3", fromPort: "img", toNode: "n4", toPort: "in0" },
        { id: "e5", fromNode: "n2", fromPort: "img", toNode: "n4", toPort: "in1" },
        { id: "e6", fromNode: "n4", fromPort: "img", toNode: "n5", toPort: "in0" },
        { id: "e7", fromNode: "n5", fromPort: "img", toNode: "out", toPort: "in0" },
      ],
    },
  },
  {
    id: "CP2",
    en: "Comic-Book Ink",
    pl: "Komiks (Cel + Sobel)",
    graph: {
      nodes: [
        { id: "src", type: "scene", x: 24, y: 130, params: { scene: "1" } },
        { id: "n1", type: "cel", x: 280, y: 24, params: { p0: 4, p1: 1.32 } },
        { id: "n2", type: "sobel", x: 280, y: 245, params: { p0: 1.5, p1: 0.18, p2: "1", c0: "#14101c" } },
        { id: "n3", type: "blend", x: 560, y: 120, params: { p0: "3", p1: 0.95 } },
        { id: "n4", type: "halftone", x: 820, y: 120, params: { p0: 6.5, p1: 0.34, p2: "0" } },
        { id: "out", type: "output", x: 1080, y: 145, params: {} },
      ],
      edges: [
        { id: "e1", fromNode: "src", fromPort: "img", toNode: "n1", toPort: "in0" },
        { id: "e2", fromNode: "src", fromPort: "img", toNode: "n2", toPort: "in0" },
        { id: "e3", fromNode: "n1", fromPort: "img", toNode: "n3", toPort: "in0" },
        { id: "e4", fromNode: "n2", fromPort: "img", toNode: "n3", toPort: "in1" },
        { id: "e5", fromNode: "n3", fromPort: "img", toNode: "n4", toPort: "in0" },
        { id: "e6", fromNode: "n4", fromPort: "img", toNode: "out", toPort: "in0" },
      ],
    },
  },
  {
    id: "CP3",
    en: "1994 CRT Arcade",
    pl: "Automat CRT 1994",
    graph: {
      nodes: [
        { id: "src", type: "scene", x: 24, y: 110, params: { scene: "0" } },
        { id: "n1", type: "pixelate", x: 265, y: 110, params: { p0: 5 } },
        { id: "n2", type: "dither", x: 505, y: 100, params: { p0: 5, p1: 2, p2: "0" } },
        { id: "n3", type: "chroma", x: 750, y: 100, params: { p0: 0.55, p1: 0.8 } },
        { id: "n4", type: "crt", x: 990, y: 90, params: { p0: 0.68, p1: 0.52, p2: 0.55 } },
        { id: "out", type: "output", x: 1230, y: 120, params: {} },
      ],
      edges: [
        { id: "e1", fromNode: "src", fromPort: "img", toNode: "n1", toPort: "in0" },
        { id: "e2", fromNode: "n1", fromPort: "img", toNode: "n2", toPort: "in0" },
        { id: "e3", fromNode: "n2", fromPort: "img", toNode: "n3", toPort: "in0" },
        { id: "e4", fromNode: "n3", fromPort: "img", toNode: "n4", toPort: "in0" },
        { id: "e5", fromNode: "n4", fromPort: "img", toNode: "out", toPort: "in0" },
      ],
    },
  },
  {
    id: "CP4",
    en: "VHS Glitch Tape",
    pl: "Kaseta VHS Glitch",
    graph: {
      nodes: [
        { id: "src", type: "scene", x: 24, y: 110, params: { scene: "2" } },
        { id: "n1", type: "glitch", x: 270, y: 100, params: { p0: 0.72, p1: 1.4 } },
        { id: "n2", type: "bloom", x: 520, y: 90, params: { p0: 0.52, p1: 1.15, p2: 3.4 } },
        { id: "n3", type: "crt", x: 775, y: 90, params: { p0: 0.45, p1: 0.46, p2: 0.40 } },
        { id: "out", type: "output", x: 1030, y: 120, params: {} },
      ],
      edges: [
        { id: "e1", fromNode: "src", fromPort: "img", toNode: "n1", toPort: "in0" },
        { id: "e2", fromNode: "n1", fromPort: "img", toNode: "n2", toPort: "in0" },
        { id: "e3", fromNode: "n2", fromPort: "img", toNode: "n3", toPort: "in0" },
        { id: "e4", fromNode: "n3", fromPort: "img", toNode: "out", toPort: "in0" },
      ],
    },
  },
  {
    id: "CP5",
    en: "Oil Painting",
    pl: "Obraz olejny",
    graph: {
      nodes: [
        { id: "src", type: "scene", x: 24, y: 110, params: { scene: "1" } },
        { id: "n1", type: "kuwahara", x: 270, y: 105, params: { p0: 4.4 } },
        { id: "n2", type: "grade", x: 520, y: 80, params: { p0: 0.08, p1: 1.18, p2: 1.28, p3: 0.25 } },
        { id: "n3", type: "bloom", x: 770, y: 90, params: { p0: 0.68, p1: 0.65, p2: 2.6 } },
        { id: "n4", type: "vignette", x: 1020, y: 100, params: { p0: 0.48, p1: 0.16 } },
        { id: "out", type: "output", x: 1260, y: 120, params: {} },
      ],
      edges: [
        { id: "e1", fromNode: "src", fromPort: "img", toNode: "n1", toPort: "in0" },
        { id: "e2", fromNode: "n1", fromPort: "img", toNode: "n2", toPort: "in0" },
        { id: "e3", fromNode: "n2", fromPort: "img", toNode: "n3", toPort: "in0" },
        { id: "e4", fromNode: "n3", fromPort: "img", toNode: "n4", toPort: "in0" },
        { id: "e5", fromNode: "n4", fromPort: "img", toNode: "out", toPort: "in0" },
      ],
    },
  },
  {
    id: "CP6",
    en: "Noir Manga",
    pl: "Manga Noir",
    graph: {
      nodes: [
        { id: "src", type: "scene", x: 24, y: 130, params: { scene: "0" } },
        { id: "n1", type: "duotone", x: 280, y: 24, params: { p0: 1.55, c0: "#12101a", c1: "#f5e9d0" } },
        { id: "n2", type: "sobel", x: 280, y: 250, params: { p0: 1.5, p1: 0.20, p2: "1", c0: "#0d0b14" } },
        { id: "n3", type: "blend", x: 560, y: 120, params: { p0: "3", p1: 1.0 } },
        { id: "n4", type: "halftone", x: 820, y: 115, params: { p0: 5.5, p1: 0.55, p2: "1" } },
        { id: "out", type: "output", x: 1080, y: 140, params: {} },
      ],
      edges: [
        { id: "e1", fromNode: "src", fromPort: "img", toNode: "n1", toPort: "in0" },
        { id: "e2", fromNode: "src", fromPort: "img", toNode: "n2", toPort: "in0" },
        { id: "e3", fromNode: "n1", fromPort: "img", toNode: "n3", toPort: "in0" },
        { id: "e4", fromNode: "n2", fromPort: "img", toNode: "n3", toPort: "in1" },
        { id: "e5", fromNode: "n3", fromPort: "img", toNode: "n4", toPort: "in0" },
        { id: "e6", fromNode: "n4", fromPort: "img", toNode: "out", toPort: "in0" },
      ],
    },
  },
];
