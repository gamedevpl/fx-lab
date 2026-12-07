// Socket types, colors, and GLSL type coercion rules shared across all FX Lab Node Graph apps.

export const SOCKET_TYPES = {
  float: { color: "#94a3b8", glsl: "float", labelEn: "Float", labelPl: "Liczba" },
  vec2:  { color: "#38bdf8", glsl: "vec2",  labelEn: "Vec2",  labelPl: "Vec2" },
  vec3:  { color: "#f59e0b", glsl: "vec3",  labelEn: "Vec3",  labelPl: "Vec3" },
  color: { color: "#f472b6", glsl: "vec3",  labelEn: "Color", labelPl: "Kolor" },
  vec4:  { color: "#c084fc", glsl: "vec4",  labelEn: "RGBA",  labelPl: "RGBA" },
  tex:   { color: "#34d399", glsl: "vec4",  labelEn: "Image", labelPl: "Obraz" },
};

export const CATEGORY_COLORS = {
  input:   "#38bdf8",
  noise:   "#a78bfa",
  pattern: "#a78bfa",
  math:    "#94a3b8",
  color:   "#f472b6",
  vector:  "#fbbf24",
  warp:    "#fbbf24",
  filter:  "#34d399",
  blur:    "#22d3ee",
  stylize: "#f472b6",
  retro:   "#fb7185",
  combine: "#f59e0b",
  output:  "#eea75e",
};

export function socketColor(type) {
  return SOCKET_TYPES[type]?.color || "#94a3b8";
}

export function canConnectTypes(outType, inType) {
  if (outType === inType) return true;
  if (outType === "tex" || inType === "tex") return outType === "tex" && inType === "tex";
  // All numeric/color types auto-cast cleanly in GLSL expression graphs.
  return Boolean(SOCKET_TYPES[outType] && SOCKET_TYPES[inType]);
}

export function castGlsl(expr, fromType, toType) {
  if (fromType === toType) return expr;
  const f = fromType === "color" ? "vec3" : fromType;
  const t = toType === "color" ? "vec3" : toType;
  if (f === t) return expr;

  if (t === "float") {
    if (f === "vec2") return `((${expr}).x)`;
    if (f === "vec3") return `dot(${expr}, vec3(0.2126, 0.7152, 0.0722))`;
    if (f === "vec4") return `dot((${expr}).rgb, vec3(0.2126, 0.7152, 0.0722))`;
  }
  if (t === "vec2") {
    if (f === "float") return `vec2(${expr})`;
    if (f === "vec3") return `(${expr}).xy`;
    if (f === "vec4") return `(${expr}).xy`;
  }
  if (t === "vec3") {
    if (f === "float") return `vec3(${expr})`;
    if (f === "vec2") return `vec3(${expr}, 0.0)`;
    if (f === "vec4") return `(${expr}).rgb`;
  }
  if (t === "vec4") {
    if (f === "float") return `vec4(vec3(${expr}), 1.0)`;
    if (f === "vec2") return `vec4(${expr}, 0.0, 1.0)`;
    if (f === "vec3") return `vec4(${expr}, 1.0)`;
  }
  return expr;
}

export function glslFloat(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0.0";
  const s = n.toFixed(4).replace(/\.?0+$/, "");
  return s.includes(".") ? s : s + ".0";
}

export function hexToVec3Glsl(hex) {
  const clean = String(hex || "#ffffff").replace("#", "");
  const n = parseInt(clean.length === 3
    ? clean.split("").map(c => c + c).join("")
    : clean.padEnd(6, "f").slice(0, 6), 16);
  const r = (((n >> 16) & 255) / 255);
  const g = (((n >> 8) & 255) / 255);
  const b = ((n & 255) / 255);
  return `vec3(${glslFloat(r)}, ${glslFloat(g)}, ${glslFloat(b)})`;
}

export function hexToRgbArray(hex) {
  const clean = String(hex || "#ffffff").replace("#", "");
  const n = parseInt(clean.length === 3
    ? clean.split("").map(c => c + c).join("")
    : clean.padEnd(6, "f").slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
