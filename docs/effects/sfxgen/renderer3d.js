// FX Lab #37 (sfxgen v16) — 100% Real-Time Procedural 3D WebGL2 Acoustic Worlds + Blender 3D Hero Props.
// ZERO raster images! Only 2 GPU draw calls per frame with native 4x hardware MSAA:
//  1) Dedicated real-time 3D procedural WebGL2 world shader (Studio / Hall / Cave / Glade / Canyon / City)
//     sharing the exact 3D perspective camera, frustum shift, dynamic prop light, floor shadow & 3D shockwaves.
//  2) Sculpted 3D Blender Hero Prop shaded with analytical per-world procedural PBR IBL + Schlick Fresnel.

import { linkProgram, FULL_VS, makeLookAt, makePerspective, hexToRgb01, clamp, norm3, cross3 } from "../../src/gl-utils.js";
import { loadFoleyMeshes } from "./foley-meshes.js?v=16";
import { STUDIO_FS, HALL_FS, CAVE_FS, GLADE_FS, CANYON_FS, CITY_FS } from "./worlds3d.js?v=16";

const ROOM_ID_MAP = {
  synth_small_room: 0,
  synth_hall:       1,
  synth_cave:       2,
  synth_open_field: 3,
  synth_canyon:     4,
  synth_city:       5,
};

// ---- Sculpted 3D Blender Hero Prop Shader with Analytical Per-World Procedural PBR IBL ----
const PROP_VS = `#version 300 es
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
  if (uRetroMode > 0.5) {
    vec2 snap = vec2(140.0, 90.0);
    clip.xy = floor((clip.xy / clip.w) * snap + 0.5) / snap * clip.w;
  }
  gl_Position = clip;
}
`;

const PROP_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNorm;
in vec3 vCol;
in float vMat;

uniform vec3 uCamPos;
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform int uRoomId;
uniform float uRetroMode;

out vec4 fragColor;

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

// 100% procedural per-world environment IBL matching each of the 6 real-time 3D worlds!
vec3 evalWorldIbl(vec3 d, int roomId, float rough) {
  float y = d.y * 0.5 + 0.5;
  float sharp = mix(18.0, 2.0, rough);
  if (roomId == 0) {
    // Foley Studio: warm oak bounce below, warm track spotlights above, subtle red ON AIR back highlight
    vec3 env = mix(vec3(0.24, 0.14, 0.08), vec3(0.55, 0.40, 0.25), y);
    env += vec3(1.4, 0.95, 0.58) * pow(max(dot(d, normalize(vec3(0.2, 0.9, 0.3))), 0.0), sharp);
    env += vec3(1.2, 0.14, 0.08) * pow(max(dot(d, normalize(vec3(0.0, 0.4, -0.9))), 0.0), sharp * 0.8) * 0.55;
    return env;
  } else if (roomId == 1) {
    // Gothic Cathedral: cool marble floor, golden-jewel stained-glass rose window behind, warm braziers on sides
    vec3 env = mix(vec3(0.16, 0.15, 0.18), vec3(0.26, 0.28, 0.42), y);
    vec3 rose = mix(vec3(1.3, 0.72, 0.14), vec3(0.25, 0.72, 1.35), smoothstep(-0.4, 0.4, d.x));
    env += rose * pow(max(dot(d, normalize(vec3(-0.1, 0.35, -0.92))), 0.0), sharp) * 1.15;
    env += vec3(1.3, 0.65, 0.20) * pow(abs(d.x), 3.0) * 0.45;
    return env;
  } else if (roomId == 2) {
    // Crystal Cave: turquoise crystal glow left & below, amethyst crystal glow right
    vec3 env = mix(vec3(0.04, 0.18, 0.22), vec3(0.06, 0.14, 0.24), y);
    env += vec3(0.12, 1.35, 1.25) * pow(max(dot(d, normalize(vec3(-0.75, 0.25, -0.55))), 0.0), sharp * 0.7);
    env += vec3(0.95, 0.35, 1.45) * pow(max(dot(d, normalize(vec3( 0.78, 0.30, -0.50))), 0.0), sharp * 0.7);
    return env;
  } else if (roomId == 3) {
    // Sunlit Alpine Glade: emerald meadow bounce below, azure sky + golden sun above!
    vec3 env = mix(vec3(0.14, 0.34, 0.10), vec3(0.32, 0.62, 0.98), smoothstep(0.35, 0.85, y));
    env = mix(env, vec3(0.95, 0.82, 0.60), exp(-abs(d.y) * 5.0) * 0.55);
    env += vec3(1.8, 1.35, 0.82) * pow(max(dot(d, normalize(vec3(-0.32, 0.38, -0.86))), 0.0), sharp);
    return env;
  } else if (roomId == 4) {
    // Red Sandstone Canyon: terracotta cliff bounce + fiery orange sunset glow
    vec3 env = mix(vec3(0.45, 0.16, 0.08), vec3(0.32, 0.20, 0.44), smoothstep(0.35, 0.92, y));
    env = mix(env, vec3(1.35, 0.62, 0.24), exp(-abs(d.y - 0.1) * 4.5) * 0.7);
    env += vec3(2.0, 1.05, 0.42) * pow(max(dot(d, normalize(vec3(0.05, 0.22, -0.97))), 0.0), sharp);
    return env;
  }
  // Rainy Neon City: hot Vice magenta left, electric cyan right, deep indigo sky, wet street reflection
  vec3 env = mix(vec3(0.06, 0.05, 0.12), vec3(0.08, 0.08, 0.22), y);
  env += vec3(1.65, 0.16, 0.95) * pow(max(dot(d, normalize(vec3(-0.82, 0.22, -0.45))), 0.0), sharp * 0.65);
  env += vec3(0.12, 1.38, 1.65) * pow(max(dot(d, normalize(vec3( 0.82, 0.22, -0.45))), 0.0), sharp * 0.65);
  return env;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  int mat = int(vMat + 0.5);

  if (uRetroMode > 0.5) {
    vec3 L = normalize(vec3(0.4, 0.9, 0.6));
    float ndl = max(dot(N, L), 0.0);
    float band = floor(ndl * 4.0 + bayer4(gl_FragCoord.xy * 0.5) * 0.6) / 4.0;
    vec3 rCol = mix(vec3(0.14, 0.12, 0.22), vec3(1.0, 0.78, 0.20), 0.25 + band * 0.75);
    if (mat == 5 || mat == 6) rCol = vec3(1.0, 0.95, 0.42);
    rCol += vec3(1.0, 0.86, 0.25) * (uPulse * 0.5 + uCharge * 0.35);
    float scan = 0.92 + 0.08 * sin(gl_FragCoord.y * 1.5);
    fragColor = vec4(rCol * scan, 1.0);
    return;
  }

  vec3 albedo = pow(max(vCol, vec3(0.002)), vec3(2.35));
  float metal = 0.08;
  float rough = 0.46;
  if (mat == 4) { metal = 0.90; rough = 0.16; }      // Polished chrome / gold / steel
  else if (mat == 7) { metal = 0.35; rough = 0.22; } // Glossy painted shell / enamel
  else if (mat == 1) { metal = 0.04; rough = 0.52; } // Warm carved wood / leather
  else if (mat == 2) { metal = 0.02; rough = 0.88; } // Matte stone / storm cloud

  vec3 R = reflect(-V, N);
  float hemiAO = 0.22 + 0.78 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 envDiffuse = evalWorldIbl(N, uRoomId, 0.95);
  vec3 envSpec    = evalWorldIbl(R, uRoomId, rough);

  vec3 L1 = normalize(vec3(0.48, 0.82, 0.62));
  vec3 L2 = normalize(vec3(-0.78, 0.18, 0.35));
  float ndl1 = max(dot(N, L1), 0.0);
  float ndl2 = max(dot(N, L2), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float shininess = mix(110.0, 12.0, rough);
  float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), shininess);
  float fres = pow(1.0 - ndv, 4.0);
  vec3 F0 = mix(vec3(0.04), albedo, metal);
  vec3 F = F0 + (vec3(1.0) - F0) * fres;

  vec3 col = albedo * (envDiffuse * (0.48 * hemiAO) + vec3(1.02, 0.98, 0.94) * (ndl1 * 0.65) + vec3(0.75, 0.85, 1.0) * (ndl2 * 0.14)) * (1.0 - metal * 0.78);
  col += F * envSpec * (1.10 - rough * 0.68);
  col += mix(vec3(0.55), albedo, metal) * spec1 * (0.32 + metal * 0.90);

  // Dynamic audio energy rim & pulse glow
  col += uAccent * fres * (0.14 + uPulse * 0.65 + uCharge * 0.85);
  col += uAccent * (uPulse * 0.12 + uCharge * uCharge * 0.26);

  if (mat == 5) {
    float flick = 1.0 + 0.22 * sin(uTime * 36.0) + uCharge * 0.65;
    col = albedo * (1.35 * flick) + uAccent * (0.18 + uPulse * 0.45);
  } else if (mat == 6) {
    float breathe = 0.90 + 0.14 * sin(uTime * 3.0);
    col = albedo * (1.35 * breathe + uPulse * 0.65 + uCharge * 0.60) + uAccent * (0.15 + fres * 0.35);
  }

  // ACES Filmic tone mapping + sRGB gamma
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
`;

function mat4TRS(tx, ty, tz, rx, ry, rz, sx, sy, sz) {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);
  return new Float32Array([
    (cy * cz + syr * sxr * szr) * sx, (cx * szr) * sx, (-syr * cz + cy * sxr * szr) * sx, 0,
    (-cy * szr + syr * sxr * cz) * sy, (cx * cz) * sy, (syr * szr + cy * sxr * cz) * sy, 0,
    (syr * cx) * sz, (-sxr) * sz, (cy * cx) * sz, 0,
    tx, ty, tz, 1,
  ]);
}

function mat3NormalFromMat4(m) {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  const inv = 1.0 / (a00 * b01 + a01 * b11 + a02 * b21 || 1);
  return new Float32Array([
    b01 * inv, (-a22 * a01 + a02 * a21) * inv, (a12 * a01 - a02 * a11) * inv,
    b11 * inv, (a22 * a00 - a02 * a20) * inv, (-a12 * a00 + a02 * a10) * inv,
    b21 * inv, (-a21 * a00 + a01 * a20) * inv, (a11 * a00 - a01 * a10) * inv,
  ]);
}

function uploadMesh(gl, data) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const addBuf = (arr, loc, sz, type, norm) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, sz, type, norm, 0, 0);
  };
  addBuf(data.positions, 0, 3, gl.FLOAT, false);
  addBuf(data.normals,   1, 3, gl.FLOAT, false);
  addBuf(data.colors,    2, 3, gl.UNSIGNED_BYTE, true);
  addBuf(data.mats,      3, 1, gl.UNSIGNED_BYTE, false);
  const idxBuf = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: data.ic };
}

const WORLD_UNIFORMS = [
  "uCamPos", "uCamRight", "uCamUp", "uCamFwd",
  "uTanHalfFov", "uAspect", "uFrustumShiftX", "uViewSize",
  "uPropPos", "uAccent", "uTime", "uPulse", "uCharge",
  "uWaveAge", "uWaveEnergy", "uRetroMode",
];

export async function createFoleyRenderer3D(gl) {
  // Compile 6 dedicated, fast procedural 3D world shaders + Blender 3D Hero Prop shader!
  const worldSources = [STUDIO_FS, HALL_FS, CAVE_FS, GLADE_FS, CANYON_FS, CITY_FS];
  const worldProgs = worldSources.map((fs) => {
    const prog = linkProgram(gl, FULL_VS, fs);
    const u = {};
    for (const n of WORLD_UNIFORMS) u[n] = gl.getUniformLocation(prog, n);
    return { prog, u };
  });

  const propProg = linkProgram(gl, PROP_VS, PROP_FS);
  const pu = {};
  for (const n of [
    "uProj", "uView", "uModel", "uNormalMat", "uCamPos",
    "uAccent", "uTime", "uPulse", "uCharge", "uRoomId", "uRetroMode",
  ]) pu[n] = gl.getUniformLocation(propProg, n);

  const fullVao = gl.createVertexArray();
  const rawMeshes = await loadFoleyMeshes();
  const gpuMeshes = {};
  for (const [k, v] of Object.entries(rawMeshes)) gpuMeshes[k] = uploadMesh(gl, v);

  function projectWorldToScreen(worldPos, proj, view, cssW, cssH) {
    const x = worldPos[0], y = worldPos[1], z = worldPos[2];
    const vx = view[0]*x + view[4]*y + view[8]*z + view[12];
    const vy = view[1]*x + view[5]*y + view[9]*z + view[13];
    const vz = view[2]*x + view[6]*y + view[10]*z + view[14];
    const vw = view[3]*x + view[7]*y + view[11]*z + view[15];
    const cx = proj[0]*vx + proj[4]*vy + proj[8]*vz + proj[12]*vw;
    const cy = proj[1]*vx + proj[5]*vy + proj[9]*vz + proj[13]*vw;
    const cw = proj[3]*vx + proj[7]*vy + proj[11]*vz + proj[15]*vw || 1;
    const ndcX = cx / cw, ndcY = cy / cw;
    return {
      x: (ndcX * 0.5 + 0.5) * cssW,
      y: (0.5 - ndcY * 0.5) * cssH,
    };
  }

  function drawPass(w, h, opts, frustumShiftX, isRetro) {
    const roomId = ROOM_ID_MAP[opts.irId] ?? 2;
    const aspect = Math.max(0.3, w / Math.max(1, h));
    const fov = (aspect < 0.72) ? (52 * Math.PI / 180) : (44 * Math.PI / 180);
    const tanHalfFov = Math.tan(fov * 0.5);
    const proj = makePerspective(fov, aspect, 0.15, 45.0);
    proj[8] = frustumShiftX;

    // Real 3D camera with live mouse parallax & gentle breathing orbit
    const camX = Math.sin(opts.time * 0.35) * 0.16 + (opts.camYaw || 0) * 1.45;
    const camY = 0.45 + Math.cos(opts.time * 0.28) * 0.08 + (opts.camPitch || 0) * 0.85;
    const eye = [camX, camY, 4.9];
    const target = [0, 0.15, -1.0];
    const view = makeLookAt(eye, target, [0, 1, 0]);
    const camFwd = norm3(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]);
    const camRight = norm3(...cross3(camFwd, [0, 1, 0]));
    const camUp = cross3(camRight, camFwd);

    // 3D Hero Prop world transform
    const px = isRetro ? 0 : (opts.pan || 0) * 2.05;
    const pz = isRetro ? -0.25 : (0.45 - (opts.distance ?? 0.18) * 2.85);
    const hover = Math.sin(opts.time * 2.3) * 0.07;
    const pulse = isRetro ? opts.retroPulse : opts.layersPulse;
    const charge = isRetro ? 0 : (opts.charge || 0);
    const shake = ((opts.catId === "explosion" || opts.catId === "hit" || opts.catId === "thunder") ? pulse * pulse * 0.15 : pulse * 0.05) + charge * charge * 0.08;
    const shX = Math.sin(opts.time * 72) * shake;
    const shY = Math.cos(opts.time * 84) * shake;
    const elev = opts.splitOn ? 0.14 : (aspect < 0.72 ? 0.56 : 0.44);
    let extraY = 0;
    if (opts.catId === "jump") extraY = Math.sin(pulse * Math.PI) * 0.62;
    else if (opts.catId === "footstep") extraY = -Math.sin(pulse * Math.PI) * 0.38;
    else if (opts.catId === "chest") extraY = Math.sin(pulse * Math.PI) * 0.22;
    const py = (opts.catId === "ui_blip" ? elev - 0.16 : elev) + hover + extraY + shY;

    let rx = 0, ry = Math.sin(opts.time * 0.85) * 0.24, rz = 0;
    const bounce = Math.sin(pulse * Math.PI * 2.5) * pulse;
    const propScale = opts.splitOn ? 0.84 : ((aspect < 0.72) ? 0.64 : 0.74);
    const sx = (1 + bounce * 0.20) * (1 + charge * 0.15) * propScale;
    const sy = (1 - bounce * 0.16) * (1 - charge * 0.18) * propScale;
    const sz = (1 + bounce * 0.18) * (1 + charge * 0.15) * propScale;

    if (opts.catId === "pickup") ry = opts.time * 1.35 + pulse * 3.2;
    else if (opts.catId === "powerup") { ry = opts.time * 1.1 + pulse * 2.6; rx = Math.sin(opts.time * 1.4) * 0.22; }
    else if (opts.catId === "hit") { rz = Math.sin(pulse * Math.PI * 3.0) * pulse * 0.42 + Math.sin(opts.time * 1.1) * 0.04; rx = Math.cos(pulse * Math.PI * 2.0) * pulse * 0.22; }
    else if (opts.catId === "laser") { ry = -0.35; rz = pulse * 0.26; }
    else if (opts.catId === "whoosh") { rz = -0.55 + Math.sin(pulse * Math.PI) * 1.85; ry = 0.25 + pulse * 0.5; }
    else if (opts.catId === "ui_blip") { ry = 0.28; rx = 0.22; }
    else if (opts.catId === "explosion") { ry = -0.25 + Math.sin(opts.time * 0.9) * 0.22; rz = Math.sin(opts.time * 2.0) * 0.05; }
    else if (opts.catId === "thunder") { ry = Math.sin(opts.time * 0.7) * 0.18; rz = Math.sin(pulse * Math.PI * 4.0) * pulse * 0.16; }
    else if (opts.catId === "footstep") { ry = 0.55; rx = -0.24 + Math.sin(pulse * Math.PI) * 0.36; }
    else if (opts.catId === "portal") { ry = Math.sin(opts.time * 0.65) * 0.28 + pulse * 0.35; }
    else if (opts.catId === "chest") { ry = -0.32 + Math.sin(opts.time * 0.7) * 0.18; rx = -pulse * 0.22; }

    const propPos = [px + shX, py, pz];
    const propModel = mat4TRS(propPos[0], propPos[1], propPos[2], rx, ry, rz, sx, sy, sz);
    const propNorm = mat3NormalFromMat4(propModel);
    const projScreen = projectWorldToScreen(propPos, proj, view, opts.cssW, opts.cssH);
    const accent = isRetro ? [0.98, 0.75, 0.14] : hexToRgb01(opts.accentHex || "#fb7185");

    // 1. Draw Call #1: Real-Time Procedural 3D Acoustic World Shader (ZERO rasters!)
    const wp = worldProgs[roomId] || worldProgs[0];
    const wu = wp.u;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(wp.prog);
    gl.uniform3f(wu.uCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(wu.uCamRight, camRight[0], camRight[1], camRight[2]);
    gl.uniform3f(wu.uCamUp, camUp[0], camUp[1], camUp[2]);
    gl.uniform3f(wu.uCamFwd, camFwd[0], camFwd[1], camFwd[2]);
    gl.uniform1f(wu.uTanHalfFov, tanHalfFov);
    gl.uniform1f(wu.uAspect, aspect);
    gl.uniform1f(wu.uFrustumShiftX, frustumShiftX);
    gl.uniform2f(wu.uViewSize, w, h);
    gl.uniform3f(wu.uPropPos, propPos[0], propPos[1], propPos[2]);
    gl.uniform3f(wu.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(wu.uTime, opts.time);
    gl.uniform1f(wu.uPulse, pulse);
    gl.uniform1f(wu.uCharge, charge);
    gl.uniform1f(wu.uWaveAge, isRetro ? opts.retroWaveAge : opts.layersWaveAge);
    gl.uniform1f(wu.uWaveEnergy, opts.waveEnergy ?? 0.45);
    gl.uniform1f(wu.uRetroMode, isRetro ? 1.0 : 0.0);
    gl.bindVertexArray(fullVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Draw Call #2: Sculpted 3D Blender Hero Prop with Analytical Per-World PBR IBL!
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(propProg);
    gl.uniformMatrix4fv(pu.uProj, false, proj);
    gl.uniformMatrix4fv(pu.uView, false, view);
    gl.uniformMatrix4fv(pu.uModel, false, propModel);
    gl.uniformMatrix3fv(pu.uNormalMat, false, propNorm);
    gl.uniform3f(pu.uCamPos, eye[0], eye[1], eye[2]);
    gl.uniform3f(pu.uAccent, accent[0], accent[1], accent[2]);
    gl.uniform1f(pu.uTime, opts.time);
    gl.uniform1f(pu.uPulse, pulse);
    gl.uniform1f(pu.uCharge, charge);
    gl.uniform1i(pu.uRoomId, roomId);
    gl.uniform1f(pu.uRetroMode, isRetro ? 1.0 : 0.0);

    const pm = gpuMeshes[`prop_${opts.catId}`] || gpuMeshes.prop_explosion;
    gl.bindVertexArray(pm.vao);
    gl.drawElements(gl.TRIANGLES, pm.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);

    return { x: projScreen.x, y: projScreen.y };
  }

  return {
    preloadWorld() {},
    render(w, h, opts) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);

      if (opts.splitOn) {
        const splitPx = clamp(Math.round(w * opts.splitPos), 2, w - 2);
        const stageLeftPx = Math.round((opts.stageX0 / Math.max(1, opts.cssW)) * w);
        const leftMidFrac = (stageLeftPx + (splitPx - stageLeftPx) * 0.5) / w;
        const rightMidFrac = (splitPx + (w - splitPx) * 0.5) / w;
        const leftMidNdc = leftMidFrac * 2.0 - 1.0;
        const rightMidNdc = rightMidFrac * 2.0 - 1.0;

        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, 0, splitPx, h);
        const leftScreen = drawPass(w, h, opts, -leftMidNdc, true);

        gl.scissor(splitPx, 0, w - splitPx, h);
        const rightScreen = drawPass(w, h, opts, -rightMidNdc, false);
        gl.disable(gl.SCISSOR_TEST);
        return { leftScreen, rightScreen };
      }

      gl.disable(gl.SCISSOR_TEST);
      const centerFrac = (opts.stageX0 + opts.stageW * 0.5) / Math.max(1, opts.cssW);
      const centerNdcX = centerFrac * 2.0 - 1.0;
      const screenPos = drawPass(w, h, opts, -centerNdcX, opts.mode === "retro");
      return { screenPos };
    },
  };
}
