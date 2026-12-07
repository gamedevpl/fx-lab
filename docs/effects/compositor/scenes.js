// Three rich real-time animated 3D WebGL2 input scenes for Post-FX Compositor (#41).

export const COMP_SCENE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform int uScene;
uniform vec3 uCamPos;
uniform vec3 uCamFwd;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uFovTan;
uniform float uShiftX;
out vec4 fragColor;

mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}
float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}
float sdOcta(vec3 p, float s) {
  p = abs(p);
  return (p.x + p.y + p.z - s) * 0.57735027;
}

vec2 minMat(vec2 a, vec2 b) { return a.x < b.x ? a : b; }

// Returns vec2(dist, matId)
vec2 mapScene(vec3 p, int sc, float t) {
  vec2 res = vec2(p.y + 1.15, 1.0); // Floor

  if (sc == 0) {
    // 0: Neon Cyber Alley (wide open neon plaza: flanking skyline towers + glowing floating core + orbiting cyan halo)
    // Keep towers cleanly outside orbit radius so camera NEVER clips a building at any yaw!
    vec3 t1 = p - vec3(-3.45, 1.35, -3.2);
    vec3 t2 = p - vec3( 3.45, 1.65, -3.4);
    vec3 t3 = p - vec3(-2.60, 0.95, -6.4);
    vec3 t4 = p - vec3( 2.85, 2.05, -6.8);
    res = minMat(res, vec2(sdBox(t1, vec3(0.95, 2.55, 1.05)), 2.0));
    res = minMat(res, vec2(sdBox(t2, vec3(0.95, 2.85, 1.05)), 2.0));
    res = minMat(res, vec2(sdBox(t3, vec3(1.05, 2.15, 1.05)), 2.0));
    res = minMat(res, vec2(sdBox(t4, vec3(1.05, 3.25, 1.05)), 2.0));
    // Glowing vertical magenta neon pillars on inner faces of towers
    res = minMat(res, vec2(sdBox(t1 - vec3( 0.98, 0.0, 0.25), vec3(0.08, 1.75, 0.14)), 3.0));
    res = minMat(res, vec2(sdBox(t2 - vec3(-0.98, 0.0, 0.25), vec3(0.08, 1.95, 0.14)), 3.0));
    res = minMat(res, vec2(sdBox(t3 - vec3( 1.06, 0.2, 0.15), vec3(0.08, 1.55, 0.14)), 5.0));
    res = minMat(res, vec2(sdBox(t4 - vec3(-1.06, 0.4, 0.15), vec3(0.08, 2.10, 0.14)), 3.0));
    // Floating chrome hero core + orbiting blazing cyan halo + dark pedestal
    res = minMat(res, vec2(sdBox(p - vec3(0.0, -0.96, 0.0), vec3(1.25, 0.20, 1.25)), 2.0));
    vec3 cp = p - vec3(0.0, 0.35 + 0.16 * sin(t * 1.4), 0.0);
    res = minMat(res, vec2(length(cp) - 0.68, 4.0));
    vec3 rp = cp;
    rp.xz *= rot2(t * 0.9);
    rp.xy *= rot2(0.55 + 0.25 * sin(t * 0.7));
    res = minMat(res, vec2(sdTorus(rp, vec2(1.28, 0.085)), 5.0));
  } else if (sc == 1) {
    // 1: Stylized Desert Outpost Diorama (watchtower, arch, floating crystal, rocks)
    vec3 tp = p - vec3(-0.25, 0.15, -0.2);
    res = minMat(res, vec2(sdBox(tp, vec3(0.85, 1.3, 0.78)), 2.0));
    res = minMat(res, vec2(sdBox(tp - vec3(0.0, 1.42, 0.0), vec3(1.02, 0.18, 0.95)), 6.0));
    res = minMat(res, vec2(sdBox(tp - vec3(0.0, 0.55, 0.80), vec3(0.36, 0.36, 0.08)), 3.0));
    // Hovering desert crystal
    vec3 cr = p - vec3(1.35, 0.35 + 0.22 * sin(t * 1.6), 0.45);
    cr.xz *= rot2(t * 1.1);
    res = minMat(res, vec2(sdOcta(cr, 0.68), 5.0));
    // Boulders
    res = minMat(res, vec2(length(p - vec3(-1.65, -0.65, 0.95)) - 0.65, 6.0));
    res = minMat(res, vec2(length(p - vec3(1.25, -0.78, -1.15)) - 0.55, 6.0));
  } else {
    // 2: Orbital Space Reactor (gyroscope rings + blazing star core)
    res = vec2(1e5, 0.0); // No floor in deep space
    vec3 cp = p;
    res = minMat(res, vec2(length(cp) - 0.62, 5.0));
    vec3 r1 = cp; r1.xz *= rot2(t * 0.8); r1.xy *= rot2(0.7);
    res = minMat(res, vec2(sdTorus(r1, vec2(1.15, 0.10)), 2.0));
    vec3 r2 = cp; r2.yz *= rot2(-t * 1.1); r2.xz *= rot2(1.1);
    res = minMat(res, vec2(sdTorus(r2, vec2(1.52, 0.08)), 3.0));
    vec3 r3 = cp; r3.xy *= rot2(t * 0.55); r3.yz *= rot2(0.45);
    res = minMat(res, vec2(sdTorus(r3, vec2(1.88, 0.06)), 4.0));
  }
  return res;
}

vec3 calcNormal(vec3 p, int sc, float t) {
  const vec2 e = vec2(0.0025, -0.0025);
  return normalize(
    e.xyy * mapScene(p + e.xyy, sc, t).x +
    e.yyx * mapScene(p + e.yyx, sc, t).x +
    e.yxy * mapScene(p + e.yxy, sc, t).x +
    e.xxx * mapScene(p + e.xxx, sc, t).x
  );
}

float softShadow(vec3 ro, vec3 rd, int sc, float t) {
  float res = 1.0, d = 0.06;
  for (int i = 0; i < 22; i++) {
    float h = mapScene(ro + rd * d, sc, t).x;
    res = min(res, 7.0 * h / d);
    d += clamp(h, 0.04, 0.35);
    if (res < 0.02 || d > 10.0) break;
  }
  return clamp(res, 0.12, 1.0);
}

vec3 shadeSky(vec3 rd, int sc) {
  float h = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
  if (sc == 0) {
    vec3 sky = mix(vec3(0.05, 0.03, 0.12), vec3(0.01, 0.14, 0.24), h);
    sky += vec3(0.95, 0.18, 0.55) * exp(-abs(rd.y - 0.06) * 8.0) * 0.45;
    return sky;
  }
  if (sc == 1) {
    vec3 sky = mix(vec3(0.95, 0.68, 0.38), vec3(0.24, 0.54, 0.78), pow(h, 0.75));
    float sun = pow(max(dot(rd, normalize(vec3(0.55, 0.38, -0.74))), 0.0), 42.0);
    return sky + vec3(1.4, 1.15, 0.75) * sun;
  }
  vec3 sp = mix(vec3(0.02, 0.02, 0.06), vec3(0.11, 0.04, 0.20), h);
  vec2 st = floor((rd.xy / (abs(rd.z) + 0.4)) * 90.0);
  float star = step(0.992, fract(sin(dot(st, vec2(12.9898, 78.233))) * 43758.5453));
  return sp + vec3(0.9, 0.95, 1.0) * star * 0.8;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  ndc.x += uShiftX;
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec3 rd = normalize(uCamFwd + (uCamRight * ndc.x * aspect + uCamUp * ndc.y) * uFovTan);
  vec3 ro = uCamPos;

  float d = 0.0;
  float matId = 0.0;
  bool hit = false;
  for (int i = 0; i < 68; i++) {
    vec2 h = mapScene(ro + rd * d, uScene, uTime);
    if (h.x < 0.003) { hit = true; matId = h.y; break; }
    d += h.x;
    if (d > 26.0) break;
  }

  vec3 col = shadeSky(rd, uScene);
  if (hit) {
    vec3 p = ro + rd * d;
    vec3 N = calcNormal(p, uScene, uTime);
    vec3 V = -rd;
    vec3 L = normalize(uScene == 1 ? vec3(0.62, 0.75, 0.42) : vec3(0.5, 0.85, 0.55));
    float diff = max(dot(N, L), 0.0);
    float sh = uScene == 2 ? 1.0 : softShadow(p + N * 0.02, L, uScene, uTime);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 36.0);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);

    if (uScene == 0) {
      if (matId < 1.5) {
        // Wet cyber asphalt with neon floor reflection
        float grid = step(0.92, fract(p.x * 0.75)) + step(0.92, fract(p.z * 0.75));
        vec3 refl = shadeSky(reflect(-V, N), 0) * 0.85;
        vec3 glow = vec3(0.0, 0.85, 1.0) * exp(-length(p.xz) * 0.55) * 0.95
                  + vec3(1.0, 0.15, 0.55) * exp(-abs(abs(p.x) - 1.5) * 1.4) * 0.7;
        col = vec3(0.04, 0.05, 0.09) + refl * (0.35 + 0.45 * fres) + glow * 0.6 + vec3(0.0, 0.4, 0.6) * grid * 0.12;
      } else if (matId < 2.5) {
        float win = step(0.55, fract(p.y * 2.2)) * step(0.35, fract(p.z * 2.5));
        col = vec3(0.09, 0.11, 0.18) * (0.3 + diff * sh) + vec3(0.18, 0.75, 1.0) * win * 0.35 + vec3(0.9, 0.2, 0.6) * fres * 0.3;
      } else if (matId < 3.5) {
        col = vec3(1.65, 0.24, 0.72); // Blazing magenta neon
      } else if (matId < 4.5) {
        col = vec3(0.16, 0.22, 0.34) * (0.25 + diff) + vec3(0.9, 0.96, 1.0) * spec * 1.3 + vec3(0.05, 0.95, 1.1) * fres * 1.1;
      } else {
        col = vec3(0.18, 1.65, 1.55); // Blazing cyan halo
      }
      col = mix(col, vec3(0.05, 0.04, 0.12), smoothstep(8.0, 24.0, d));
    } else if (uScene == 1) {
      if (matId < 1.5) {
        float dune = 0.5 + 0.5 * sin(p.x * 1.6 + sin(p.z * 1.1));
        col = mix(vec3(0.76, 0.56, 0.32), vec3(0.86, 0.68, 0.42), dune) * (0.42 + 0.75 * diff * sh);
      } else if (matId < 2.5) {
        col = vec3(0.92, 0.62, 0.16) * (0.35 + 0.85 * diff * sh) + vec3(0.4, 0.3, 0.2) * spec * 0.35;
      } else if (matId < 3.5) {
        col = vec3(0.12, 0.88, 0.96) * (0.85 + 0.4 * fres);
      } else if (matId < 5.5) {
        col = vec3(1.35, 0.24, 0.28) * (0.55 + 0.65 * diff) + vec3(1.3, 0.75, 0.4) * fres;
      } else {
        col = vec3(0.48, 0.36, 0.30) * (0.35 + 0.78 * diff * sh);
      }
      col = mix(col, vec3(0.86, 0.66, 0.44), smoothstep(10.0, 25.0, d));
    } else {
      if (matId < 2.5) {
        col = vec3(0.82, 0.62, 0.30) * (0.28 + 0.85 * diff) + vec3(1.2, 0.98, 0.72) * spec * 1.1;
      } else if (matId < 3.5) {
        col = vec3(0.24, 0.78, 1.15) * (0.45 + 0.7 * diff) + vec3(0.3, 1.1, 1.5) * fres;
      } else if (matId < 4.5) {
        col = vec3(0.88, 0.32, 0.96) * (0.4 + 0.7 * diff) + vec3(1.2, 0.5, 1.3) * fres;
      } else {
        col = vec3(1.75, 0.72, 0.22) * (0.75 + 0.65 * fres) + vec3(1.8, 1.5, 0.9) * pow(max(dot(N, V), 0.0), 2.0);
      }
    }
  }

  // Gentle soft tone map so HDR bloom highlights still sit bright > 0.85
  col = col / (1.0 + col * 0.32);
  fragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;
