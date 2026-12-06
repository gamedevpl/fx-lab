// Real-time WebGL2 3D Renderer for FX Lab #37 (sfxgen v12).
// Renders the 3 Blender-sculpted 3D acoustic rooms (Small Studio, Concert Hall, Stone Cave)
// and 8 sculpted 3D hero props with per-room lighting, reflective marble/water floors,
// live 3D spherical acoustic shockwaves sweeping across the room walls, dynamic charge/blast glow,
// asymmetric desktop stage framing, and scissor-split 8-Bit Retro vs 3D Foley comparison.

import { linkProgram, makeLookAt, makePerspective, hexToRgb01, clamp } from "../../src/gl-utils.js";
import { loadFoleyMeshes } from "./foley-meshes.js?v=12";

const VS_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aCol;
layout(location = 3) in float aMat;

uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
uniform mat3 uNormalMat;
uniform float uRetroMode;

out vec3 vWorldPos;
out vec3 vNorm;
out vec3 vCol;
out float vMat;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNorm = normalize(uNormalMat * aNorm);
  vCol = aCol;
  vMat = aMat;
  vec4 clip = uProj * uView * wp;
  // Subtle PS1/8-bit vertex grid snap in retro mode
  if (uRetroMode > 0.5) {
    vec2 snap = vec2(140.0, 90.0);
    clip.xy = floor((clip.xy / clip.w) * snap + 0.5) / snap * clip.w;
  }
  gl_Position = clip;
}
`;

const FS_SRC = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNorm;
in vec3 vCol;
in float vMat;

uniform vec3 uCamPos;
uniform vec3 uPropPos;
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;     // seconds since trigger (-1 = inactive)
uniform float uWaveEnergy;  // 0..1
uniform int uRoomId;        // 0 = studio, 1 = hall, 2 = cave
uniform float uIsProp;      // 0 = room, 1 = hero prop
uniform float uRetroMode;   // 0 = lush 3D Foley, 1 = 8-bit chip retro

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// 4x4 Bayer matrix for authentic 8-bit ordered dithering in Retro mode
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  int mat = int(vMat + 0.5);
  // Convert sRGB vertex colors to linear light space so shadows stay deep & rich (no milky double-gamma!)
  vec3 albedo = pow(max(vCol, vec3(0.001)), vec3(2.2));

  // ---- 8-BIT RETRO MODE: Chunky Amber/CRT Pixel Room & Prop ----
  if (uRetroMode > 0.5) {
    vec3 L = normalize(vec3(0.4, 0.9, 0.6));
    float ndl = max(dot(N, L), 0.0);
    float band = floor(ndl * 4.0 + bayer4(gl_FragCoord.xy * 0.5) * 0.6) / 4.0;
    vec3 retroCol;
    if (uIsProp > 0.5) {
      retroCol = mix(vec3(0.16, 0.14, 0.22), vec3(1.0, 0.78, 0.20), 0.28 + band * 0.72);
      if (mat == 5 || mat == 6) retroCol = vec3(1.0, 0.92, 0.35);
      retroCol += vec3(1.0, 0.85, 0.25) * (uPulse * 0.55 + uCharge * 0.35);
    } else {
      // Crisp amber/cyan retro wireframe-grid room!
      vec3 g = abs(fract(vWorldPos * 1.15 - 0.5) - 0.5) / max(fwidth(vWorldPos * 1.15), vec3(0.001));
      float line = 1.0 - min(min(g.x, g.y), g.z);
      float grid = smoothstep(0.0, 0.75, line);
      float distFade = exp(-length(vWorldPos - vec3(0.0, 0.0, -1.5)) * 0.14);
      retroCol = vec3(0.055, 0.06, 0.11) * (0.65 + band * 0.55);
      retroCol += vec3(0.98, 0.74, 0.16) * grid * 0.18 * distFade;
      if (mat == 5 || mat == 6) retroCol += vec3(0.98, 0.74, 0.16) * 0.35;
      // Expanding stepped square-ish wave ring on walls
      if (uWaveAge >= 0.0 && uWaveAge < 0.75) {
        float r = uWaveAge * 8.5;
        float d = max(abs(vWorldPos.x - uPropPos.x), max(abs(vWorldPos.y - uPropPos.y), abs(vWorldPos.z - uPropPos.z)));
        float ring = smoothstep(0.45, 0.0, abs(d - r)) * (1.0 - uWaveAge / 0.75);
        retroCol += vec3(1.0, 0.82, 0.22) * ring * 0.65;
      }
    }
    // Subtle CRT scanline
    float scan = 0.92 + 0.08 * sin(gl_FragCoord.y * 1.5);
    fragColor = vec4(retroCol * scan, 1.0);
    return;
  }

  // ---- LUSH 3D BLENDER FOLEY ROOMS & HERO PROPS ----
  // Procedural surface micro-detail by material ID
  if (mat == 1) {
    // Satin warm oak wood grain
    float grain = sin(vWorldPos.x * 16.0 + sin(vWorldPos.z * 7.0) * 1.6) * 0.5 + 0.5;
    float plank = sin(vWorldPos.y * 22.0 + vWorldPos.z * 12.0) * 0.5 + 0.5;
    albedo *= 0.90 + 0.16 * mix(grain, plank, 0.4);
  } else if (mat == 3 && uRoomId == 1 && vWorldPos.y < -1.5) {
    // Grand Concert Hall polished checkered marble floor
    vec2 tile = floor(vWorldPos.xz * 0.85);
    float chk = mod(tile.x + tile.y, 2.0);
    albedo = mix(albedo * 0.78, albedo * 1.28, chk);
    float vein = sin(vWorldPos.x * 4.5 + sin(vWorldPos.z * 3.8) * 2.2) * 0.5 + 0.5;
    albedo += vec3(0.04, 0.04, 0.05) * smoothstep(0.82, 0.98, vein);
  } else if (mat == 3 && uRoomId == 2 && vWorldPos.y < -1.5) {
    // Cave reflective dark subterranean pool with animated sound ripples!
    float dPool = length(vWorldPos.xz - uPropPos.xz);
    float rip = sin(dPool * 7.5 - uTime * 4.2) * exp(-dPool * 0.35) * (0.04 + uPulse * 0.14);
    N = normalize(N + vec3(cos(vWorldPos.x * 6.0 + uTime * 2.0) * rip, 0.0, sin(vWorldPos.z * 6.0 - uTime * 2.0) * rip));
  } else if (mat == 0 && uRoomId == 2) {
    // Cave rocky micro-variegation
    float speck = hash21(floor(vWorldPos.xz * 8.0 + vWorldPos.y * 5.0));
    albedo *= 0.88 + speck * 0.22;
  }

  // Per-room cinematic lighting setup (dramatic Key + moody Fill + deep Ambient + Fog)
  vec3 keyPos, keyCol, fillPos, fillCol, ambSky, ambGround, fogCol;
  float fogDens = 0.055;
  if (uRoomId == 0) {
    // Small Foley Studio: rich warm overhead softbox + cool control-room rim + cozy dark shadows
    keyPos = vec3(0.2, 2.4, 0.2);
    keyCol = vec3(1.65, 1.28, 0.90);
    fillPos = vec3(-3.8, 0.7, -1.6);
    fillCol = vec3(0.22, 0.58, 0.95);
    ambSky = vec3(0.11, 0.08, 0.11);
    ambGround = vec3(0.04, 0.025, 0.03);
    fogCol = vec3(0.025, 0.02, 0.04);
    fogDens = 0.048;
  } else if (uRoomId == 1) {
    // Grand Concert Hall: dramatic golden cathedral key + deep sapphire vaulted ambience
    keyPos = vec3(2.4, 3.8, -1.4);
    keyCol = vec3(1.75, 1.32, 0.78);
    fillPos = vec3(-3.8, 2.2, -5.8);
    fillCol = vec3(0.38, 0.56, 1.15);
    ambSky = vec3(0.10, 0.11, 0.20);
    ambGround = vec3(0.035, 0.035, 0.06);
    fogCol = vec3(0.028, 0.032, 0.075);
    fogDens = 0.056;
  } else {
    // Deep Bioluminescent Stone Cave: moody indigo cavern shadows + intense turquoise crystal glow
    keyPos = vec3(0.4, 2.6, 1.6);
    keyCol = vec3(0.62, 0.84, 1.25);
    fillPos = vec3(0.0, -0.5, -5.8);
    fillCol = vec3(0.16, 1.15, 1.25);
    ambSky = vec3(0.045, 0.075, 0.15);
    ambGround = vec3(0.015, 0.045, 0.075);
    fogCol = vec3(0.012, 0.022, 0.055);
    fogDens = 0.078;
  }

  // Material roughness & specularity
  float rough = 0.75;
  float metal = 0.0;
  if (mat == 1) { rough = 0.42; }
  else if (mat == 2) { rough = 0.95; }
  else if (mat == 3) { rough = 0.12; metal = 0.30; }
  else if (mat == 4) { rough = 0.18; metal = 0.88; }
  else if (mat == 7) { rough = 0.24; metal = 0.24; }
  float shininess = mix(112.0, 12.0, rough);

  // Subtle architectural corner ambient occlusion for crisp 3D depth!
  float cornerAO = 1.0;
  if (uIsProp < 0.5) {
    float floorNear = smoothstep(-1.66, -1.10, vWorldPos.y);
    float wallEdge = 1.0 - 0.28 * smoothstep(2.8, 4.8, abs(vWorldPos.x));
    cornerAO = mix(0.68, 1.0, floorNear) * wallEdge;
  }

  // Hemisphere ambient
  float hemi = N.y * 0.5 + 0.5;
  vec3 col = albedo * mix(ambGround, ambSky, hemi) * cornerAO;

  // Key point light with soft distance attenuation
  vec3 Lk = keyPos - vWorldPos;
  float dk = length(Lk);
  Lk /= max(dk, 0.001);
  float attK = 1.0 / (1.0 + 0.045 * dk * dk);
  float diffK = max(dot(N, Lk), 0.0);
  vec3 Hk = normalize(Lk + V);
  float specK = pow(max(dot(N, Hk), 0.0), shininess) * (0.30 + metal * 1.15);
  col += (albedo * diffK * (1.0 - metal * 0.65) + mix(vec3(1.0), albedo, metal) * specK) * keyCol * attK;

  // Fill point light
  vec3 Lf = fillPos - vWorldPos;
  float df = length(Lf);
  Lf /= max(df, 0.001);
  float attF = 1.0 / (1.0 + 0.055 * df * df);
  float diffF = max(dot(N, Lf), 0.0);
  vec3 Hf = normalize(Lf + V);
  float specF = pow(max(dot(N, Hf), 0.0), shininess * 0.7) * (0.22 + metal * 0.8);
  col += (albedo * diffF + mix(vec3(1.0), albedo, metal) * specF) * fillCol * attF * 0.75;

  // Dynamic Hero Prop Energy Light casting onto the 3D room walls & floor!
  if (uIsProp < 0.5) {
    vec3 Lp = uPropPos - vWorldPos;
    float dp = length(Lp);
    Lp /= max(dp, 0.001);
    float propGlow = 0.28 + uPulse * 2.1 + uCharge * 1.5;
    float attP = propGlow / (1.0 + 0.22 * dp * dp);
    float diffP = max(dot(N, Lp), 0.0);
    vec3 Hp = normalize(Lp + V);
    float specP = pow(max(dot(N, Hp), 0.0), shininess) * (mat == 3 ? 1.8 : 0.45);
    col += (albedo * diffP + specP) * uAccent * attP;

    // Soft contact shadow directly under the 3D hero prop on the floor!
    if (vWorldPos.y < -1.45 && N.y > 0.5) {
      float sd = length(vWorldPos.xz - uPropPos.xz);
      float hAbove = max(0.2, uPropPos.y - (-1.65));
      float shad = smoothstep(0.30 * hAbove, 1.05 * hAbove, sd);
      col *= mix(0.26, 1.0, shad);
    }

    // Polished floor subtle Fresnel sky/accent reflection (Hall marble & Cave water!)
    if (mat == 3) {
      float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      vec3 reflTint = (uRoomId == 2) ? vec3(0.08, 0.48, 0.65) : vec3(0.65, 0.52, 0.36);
      col += reflTint * fres * 0.35;
      float refD = length(vWorldPos.xz - uPropPos.xz);
      col += uAccent * exp(-refD * refD * 0.85) * (0.14 + uPulse * 0.50 + uCharge * 0.32);
    }

    // ---- LIVE 3D SPHERICAL ACOUSTIC SHOCKWAVES SWEEPING ACROSS THE 3D ROOM WALLS! ----
    if (uWaveAge >= 0.0) {
      float maxLife = (uRoomId == 2) ? 2.5 : ((uRoomId == 1) ? 1.65 : 0.65);
      float speed   = (uRoomId == 2) ? 6.2 : ((uRoomId == 1) ? 7.8 : 9.2);
      int numWaves  = (uRoomId == 2) ? 3 : ((uRoomId == 1) ? 2 : 1);
      float distToSrc = length(vWorldPos - uPropPos);
      float waveGlow = 0.0;
      for (int k = 0; k < 3; k++) {
        if (k >= numWaves) break;
        float t = uWaveAge - float(k) * (uRoomId == 2 ? 0.28 : 0.18);
        if (t > 0.0 && t < maxLife) {
          float rad = t * speed;
          float width = 0.44 + float(k) * 0.22;
          float band = smoothstep(width, 0.0, abs(distToSrc - rad));
          float fade = pow(1.0 - t / maxLife, 1.35) / (1.0 + float(k) * 0.55);
          waveGlow += band * fade;
        }
      }
      col += uAccent * waveGlow * (0.95 + uWaveEnergy * 0.65);
    }
  } else {
    // Crisp Fresnel rim light on the 3D hero prop so its silhouette pops dramatically!
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    col += mix(uAccent, vec3(1.0), 0.30) * fres * (0.55 + uPulse * 0.85 + uCharge * 0.95);
    col += uAccent * (uPulse * 0.32 + uCharge * uCharge * 0.48);
  }

  // Emissive architectural & prop materials (ON-AIR lamp, softbox, rose window, crystals, plasma coils!)
  if (mat == 5) {
    float flicker = (uIsProp > 0.5) ? (1.0 + 0.35 * sin(uTime * 38.0) + uCharge * 1.1) : 1.0;
    col = albedo * (2.2 * flicker) + albedo * uPulse * 0.45;
  } else if (mat == 6) {
    float breathe = 0.92 + 0.14 * sin(uTime * 3.0 + vWorldPos.x * 1.4);
    col = albedo * (2.0 * breathe + uPulse * 1.2 + uCharge * 0.9);
  }

  // Smooth atmospheric room depth fog
  float camDist = length(uCamPos - vWorldPos);
  float fog = 1.0 - exp(-max(0.0, camDist - 2.8) * fogDens);
  col = mix(col, fogCol, clamp(fog, 0.0, 0.72));

  // Filmic ACES tone mapping + sRGB gamma
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`;

// Minimal 4x4 matrix math helpers (column-major Float32Array)
function mat4Identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

function mat4TRS(tx, ty, tz, rx, ry, rz, sx, sy, sz) {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);
  // R = Ry * Rx * Rz
  const m00 = (cy * cz + syr * sxr * szr) * sx;
  const m01 = (cx * szr) * sx;
  const m02 = (-syr * cz + cy * sxr * szr) * sx;
  const m10 = (-cy * szr + syr * sxr * cz) * sy;
  const m11 = (cx * cz) * sy;
  const m12 = (syr * szr + cy * sxr * cz) * sy;
  const m20 = (syr * cx) * sz;
  const m21 = (-sxr) * sz;
  const m22 = (cy * cx) * sz;
  return new Float32Array([
    m00, m01, m02, 0,
    m10, m11, m12, 0,
    m20, m21, m22, 0,
    tx,  ty,  tz,  1,
  ]);
}

function mat3NormalFromMat4(m) {
  // Inverse-transpose of upper 3x3 so non-uniform squash/stretch normals stay crisp!
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const det = a00 * b01 + a01 * b11 + a02 * b21 || 1;
  const inv = 1.0 / det;
  return new Float32Array([
    b01 * inv, (-a22 * a01 + a02 * a21) * inv, (a12 * a01 - a02 * a11) * inv,
    b11 * inv, (a22 * a00 - a02 * a20) * inv, (-a12 * a00 + a02 * a10) * inv,
    b21 * inv, (-a21 * a00 + a01 * a20) * inv, (a11 * a00 - a01 * a10) * inv,
  ]);
}

function uploadMesh(gl, data) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const normBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.normals, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.colors, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, 0, 0);

  const matBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, matBuf);
  gl.bufferData(gl.ARRAY_BUFFER, data.mats, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 0, 0);

  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, count: data.ic };
}

export async function createFoleyRenderer3D(gl) {
  const prog = linkProgram(gl, VS_SRC, FS_SRC);
  const u = {};
  for (const name of [
    "uProj", "uView", "uModel", "uNormalMat", "uCamPos", "uPropPos", "uAccent",
    "uTime", "uPulse", "uCharge", "uWaveAge", "uWaveEnergy", "uRoomId", "uIsProp", "uRetroMode",
  ]) {
    u[name] = gl.getUniformLocation(prog, name);
  }

  const rawMeshes = await loadFoleyMeshes();
  const gpuMeshes = {};
  for (const [k, v] of Object.entries(rawMeshes)) {
    gpuMeshes[k] = uploadMesh(gl, v);
  }

  const roomIdentity = mat4Identity();
  const roomNormalId = new Float32Array([1,0,0, 0,1,0, 0,0,1]);

  function projectWorldToScreen(worldPos, proj, view, cssW, cssH) {
    const x = worldPos[0], y = worldPos[1], z = worldPos[2];
    const vx = view[0]*x + view[4]*y + view[8]*z + view[12];
    const vy = view[1]*x + view[5]*y + view[9]*z + view[13];
    const vz = view[2]*x + view[6]*y + view[10]*z + view[14];
    const vw = view[3]*x + view[7]*y + view[11]*z + view[15];
    const cx = proj[0]*vx + proj[4]*vy + proj[8]*vz + proj[12]*vw;
    const cy = proj[1]*vx + proj[5]*vy + proj[9]*vz + proj[13]*vw;
    const cw = proj[3]*vx + proj[7]*vy + proj[11]*vz + proj[15]*vw || 1;
    return {
      x: (cx / cw * 0.5 + 0.5) * cssW,
      y: (0.5 - cy / cw * 0.5) * cssH,
    };
  }

  function drawScenePass(w, h, opts, frustumShiftX, isRetro) {
    const aspect = Math.max(0.3, w / Math.max(1, h));
    const fov = (aspect < 0.72) ? (56 * Math.PI / 180) : (46 * Math.PI / 180);
    const proj = makePerspective(fov, aspect, 0.15, 36.0);
    // Asymmetric frustum shift puts the 3D room's vanishing point dead-center in the open stage!
    proj[8] = frustumShiftX;

    // Subtle organic breathing camera + user orbit peek
    const roomKey = opts.irId === "synth_cave" ? "room_cave" : (opts.irId === "synth_hall" ? "room_hall" : "room_studio");
    const roomId = opts.irId === "synth_cave" ? 2 : (opts.irId === "synth_hall" ? 1 : 0);
    const camZ = roomId === 0 ? 4.75 : 5.3;
    const camX = Math.sin(opts.time * 0.35) * 0.14 + (opts.camYaw || 0) * 1.4;
    const camY = 0.72 + Math.cos(opts.time * 0.28) * 0.06 + (opts.camPitch || 0) * 0.9;
    const eye = [camX, camY, camZ];
    const target = [0, 0.04, -1.8];
    const view = makeLookAt(eye, target, [0, 1, 0]);

    // 3D hero prop world transform (elevated cleanly above the bottom Dissector so the room floor shines!)
    const px = isRetro ? 0 : (opts.pan || 0) * 2.15;
    const pz = isRetro ? -0.45 : (0.35 - (opts.distance ?? 0.18) * 3.15);
    const hover = Math.sin(opts.time * 2.3) * 0.07;
    const pulse = isRetro ? opts.retroPulse : opts.layersPulse;
    const charge = isRetro ? 0 : (opts.charge || 0);
    const shake = ((opts.catId === "explosion" || opts.catId === "hit") ? pulse * pulse * 0.16 : pulse * 0.05) + charge * charge * 0.09;
    const shX = Math.sin(opts.time * 72) * shake;
    const shY = Math.cos(opts.time * 84) * shake;
    const elev = opts.splitOn ? 0.18 : (aspect < 0.72 ? 0.62 : 0.48);
    const baseY = (opts.catId === "ui_blip" ? elev - 0.18 : elev) + hover + (opts.catId === "jump" ? Math.sin(pulse * Math.PI) * 0.65 : 0);
    const py = baseY + shY;

    // Per-prop expressive 3D motion (spin, swing, slash, press, recoil!)
    let rx = 0, ry = Math.sin(opts.time * 0.85) * 0.24, rz = 0;
    let sx = 1, sy = 1, sz = 1;
    const bounce = Math.sin(pulse * Math.PI * 2.5) * pulse;
    sx *= (1 + bounce * 0.20) * (1 + charge * 0.15);
    sy *= (1 - bounce * 0.16) * (1 - charge * 0.18);
    sz *= (1 + bounce * 0.18) * (1 + charge * 0.15);

    if (opts.catId === "pickup") {
      ry = opts.time * 1.35 + pulse * 3.2;
    } else if (opts.catId === "powerup") {
      ry = opts.time * 1.1 + pulse * 2.6;
      rx = Math.sin(opts.time * 1.4) * 0.22;
    } else if (opts.catId === "hit") {
      rz = Math.sin(pulse * Math.PI * 3.0) * pulse * 0.42 + Math.sin(opts.time * 1.1) * 0.04;
      rx = Math.cos(pulse * Math.PI * 2.0) * pulse * 0.22;
    } else if (opts.catId === "laser") {
      ry = -0.35;
      rz = pulse * 0.26;
    } else if (opts.catId === "whoosh") {
      rz = -0.55 + Math.sin(pulse * Math.PI) * 1.85;
      ry = 0.25 + pulse * 0.5;
    } else if (opts.catId === "ui_blip") {
      ry = 0.28;
      rx = 0.22;
    } else if (opts.catId === "explosion") {
      ry = -0.25 + Math.sin(opts.time * 0.9) * 0.22;
      rz = Math.sin(opts.time * 2.0) * 0.05;
    }

    const propScale = opts.splitOn ? 0.88 : ((aspect < 0.72) ? 0.68 : 0.78);
    const propModel = mat4TRS(px + shX, py, pz, rx, ry, rz, sx * propScale, sy * propScale, sz * propScale);
    const propNorm = mat3NormalFromMat4(propModel);
    const accent = isRetro ? [0.98, 0.75, 0.14] : hexToRgb01(opts.accentHex || "#fb7185");

    gl.useProgram(prog);
    gl.uniformMatrix4fv(u.uProj, false, proj);
    gl.uniformMatrix4fv(u.uView, false, view);
    gl.uniform3f(u.uCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(u.uPropPos, px + shX, py, pz);
    gl.uniform3f(u.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(u.uTime, opts.time);
    gl.uniform1f(u.uPulse, pulse);
    gl.uniform1f(u.uCharge, charge);
    gl.uniform1f(u.uWaveAge, isRetro ? opts.retroWaveAge : opts.layersWaveAge);
    gl.uniform1f(u.uWaveEnergy, opts.waveEnergy ?? 0.45);
    gl.uniform1i(u.uRoomId, roomId);
    gl.uniform1f(u.uRetroMode, isRetro ? 1.0 : 0.0);

    // 1. Draw sculpted 3D Room Architecture
    const rm = gpuMeshes[roomKey] || gpuMeshes.room_studio;
    gl.uniform1f(u.uIsProp, 0.0);
    gl.uniformMatrix4fv(u.uModel, false, roomIdentity);
    gl.uniformMatrix3fv(u.uNormalMat, false, roomNormalId);
    gl.bindVertexArray(rm.vao);
    gl.drawElements(gl.TRIANGLES, rm.count, gl.UNSIGNED_SHORT, 0);

    // 2. Draw sculpted 3D Hero Prop
    const pm = gpuMeshes[`prop_${opts.catId}`] || gpuMeshes.prop_explosion;
    gl.uniform1f(u.uIsProp, 1.0);
    gl.uniformMatrix4fv(u.uModel, false, propModel);
    gl.uniformMatrix3fv(u.uNormalMat, false, propNorm);
    gl.bindVertexArray(pm.vao);
    gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);

    gl.bindVertexArray(null);

    return projectWorldToScreen([px + shX, py, pz], proj, view, opts.cssW, opts.cssH);
  }

  return {
    render(w, h, opts) {
      gl.viewport(0, 0, w, h);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);

      if (opts.splitOn) {
        const splitPx = clamp(Math.round(w * opts.splitPos), 2, w - 2);
        const stageLeftPx = Math.round((opts.stageX0 / Math.max(1, opts.cssW)) * w);
        const leftMidNdc = ((stageLeftPx + (splitPx - stageLeftPx) * 0.5) / w) * 2.0 - 1.0;
        const rightMidNdc = ((splitPx + (w - splitPx) * 0.5) / w) * 2.0 - 1.0;

        gl.enable(gl.SCISSOR_TEST);

        // LEFT HALF: 8-BIT RETRO 3D ROOM & PROP
        gl.scissor(0, 0, splitPx, h);
        gl.clearColor(0.04, 0.045, 0.09, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const leftScreen = drawScenePass(w, h, opts, -leftMidNdc, true);

        // RIGHT HALF: LUSH 3D BLENDER FOLEY ROOM & PROP
        gl.scissor(splitPx, 0, w - splitPx, h);
        gl.clearColor(0.05, 0.06, 0.11, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const rightScreen = drawScenePass(w, h, opts, -rightMidNdc, false);

        gl.disable(gl.SCISSOR_TEST);
        return { leftScreen, rightScreen };
      }

      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0.05, 0.06, 0.11, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const centerNdcX = (((opts.stageX0 + opts.stageW * 0.5) / Math.max(1, opts.cssW)) * 2.0 - 1.0);
      const screenPos = drawScenePass(w, h, opts, -centerNdcX, opts.mode === "retro");
      return { screenPos };
    },
  };
}
