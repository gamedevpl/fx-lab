// 28 Game Art Styles Switcher — WebGL2 engine + interactive XorDev triangle switcher.
// Renders one live 3D twilight forest clearing (smooth mesh + face-culled 3D voxel mesh)
// across 28 distinct GPU pipelines, with A|B split-screen comparison, URL deep-linking,
// 4 camera projections, and an independent Post-Process Layer (CRT, Grain, Ink, Bloom, 12 fps).

import {
  clamp,
  lerp,
  makeLookAt,
  makePerspective,
  cameraBasisFromOrbit,
  FULL_VS,
  linkPrograms,
  makeTex2D,
  hdrFormat,
} from "../../src/gl-utils.js";

import {
  STYLES,
  STYLE_CLASSES,
  CAMERA_PRESETS,
} from "./presets.js";

import {
  STRIDE_BYTES,
  FIRE_POS,
  MeshBuilder,
  buildStaticClearingMesh,
  buildDynamicClearingMesh,
  buildVoxelClearingMesh,
} from "./scene.js";

import {
  SKY_FS,
  SCENE_VS,
  SCENE_FS,
  STYLE_POST_FS,
  BLOOM_EXTRACT_FS,
  BLOOM_BLUR_FS,
  SPLIT_COMP_FS,
} from "./shaders.js";

function makeOrtho(halfW, halfH, near, far) {
  const rl = 1.0 / (2.0 * halfW);
  const tb = 1.0 / (2.0 * halfH);
  const fn = 1.0 / (far - near);
  return new Float32Array([
    2.0 * rl, 0, 0, 0,
    0, 2.0 * tb, 0, 0,
    0, 0, -2.0 * fn, 0,
    0, 0, -(far + near) * fn, 1,
  ]);
}

// Procedural 8x12 nearest-neighbor pixel bitmap atlas for the 10 ASCII density glyphs: " .:-=+*#%@"
const ASCII_BITMAPS = [
  // ' '
  [
    "........", "........", "........", "........", "........", "........",
    "........", "........", "........", "........", "........", "........",
  ],
  // '.'
  [
    "........", "........", "........", "........", "........", "........",
    "........", "........", "...##...", "...##...", "........", "........",
  ],
  // ':'
  [
    "........", "........", "........", "...##...", "...##...", "........",
    "........", "...##...", "...##...", "........", "........", "........",
  ],
  // '-'
  [
    "........", "........", "........", "........", "........", ".######.",
    ".######.", "........", "........", "........", "........", "........",
  ],
  // '='
  [
    "........", "........", "........", ".######.", ".######.", "........",
    ".######.", ".######.", "........", "........", "........", "........",
  ],
  // '+'
  [
    "........", "........", "...##...", "...##...", ".######.", ".######.",
    "...##...", "...##...", "........", "........", "........", "........",
  ],
  // '*'
  [
    "........", "...##...", ".#.##.#.", "..####..", ".######.", "..####..",
    ".#.##.#.", "...##...", "........", "........", "........", "........",
  ],
  // '#'
  [
    "........", "..#..#..", "..#..#..", ".######.", "..#..#..", "..#..#..",
    ".######.", "..#..#..", "..#..#..", "........", "........", "........",
  ],
  // '%'
  [
    "........", ".##...#.", ".##..#..", "....#...", "...#....", "..#.....",
    ".#...##.", "#....##.", "........", "........", "........", "........",
  ],
  // '@'
  [
    "........", "..####..", ".##..##.", "##.###.#", "##.#.#.#", "##.###.#",
    "##..####", ".##.....", "..#####.", "........", "........", "........",
  ],
];

function buildAsciiAtlasTexture(gl) {
  const cw = 8, ch = 12;
  const count = ASCII_BITMAPS.length;
  const w = cw * count;
  const pixels = new Uint8Array(w * ch * 4);
  for (let g = 0; g < count; g++) {
    const rows = ASCII_BITMAPS[g];
    for (let y = 0; y < ch; y++) {
      const row = rows[y];
      for (let x = 0; x < cw; x++) {
        const v = row[x] === "#" ? 255 : 0;
        const o = (y * w + g * cw + x) * 4;
        pixels[o] = v; pixels[o + 1] = v; pixels[o + 2] = v; pixels[o + 3] = 255;
      }
    }
  }
  return makeTex2D(gl, w, ch, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, pixels);
}

function setupMeshVao(gl, buf) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, STRIDE_BYTES, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, STRIDE_BYTES, 24);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, STRIDE_BYTES, 32);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 4, gl.FLOAT, false, STRIDE_BYTES, 44);
  gl.bindVertexArray(null);
  return vao;
}

function makeSimpleFbo(gl, w, h, internalFmt, fmt, type, filter) {
  const tex = makeTex2D(gl, w, h, internalFmt, fmt, type, filter);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

export function createStylesEffect(gl) {
  const hdr = hdrFormat(gl);

  const [progSky, progScene, progPost, progBloomExt, progBloomBlur, progComp] = linkPrograms(gl, [
    [FULL_VS, SKY_FS],
    [SCENE_VS, SCENE_FS],
    [FULL_VS, STYLE_POST_FS],
    [FULL_VS, BLOOM_EXTRACT_FS],
    [FULL_VS, BLOOM_BLUR_FS],
    [FULL_VS, SPLIT_COMP_FS],
  ]);

  const uLoc = (prog, names) => {
    const out = {};
    for (const n of names) out[n] = gl.getUniformLocation(prog, n);
    return out;
  };

  const skyU = uLoc(progSky, [
    "uCamFwd", "uCamRight", "uCamUp", "uTanHalfFov", "uAspect", "uOrtho",
    "uTime", "uShadeMode", "uPostMode",
  ]);
  const sceneU = uLoc(progScene, [
    "uView", "uProj", "uTime", "uSnapGrid", "uAspect",
    "uCamPos", "uKnightLantern", "uFirePos", "uShadeMode", "uAffineMix", "uSatBoost", "uVoxelMode",
  ]);
  const postU = uLoc(progPost, [
    "uColorTex", "uNormDepthTex", "uAsciiTex",
    "uFullRes", "uSubRes", "uSubScale", "uPostMode", "uShadeMode",
    "uOutlineStrength", "uUserOutlines", "uTime",
  ]);
  const bloomExtU = uLoc(progBloomExt, ["uHdrTex", "uFullRes", "uSubRes", "uSubScale", "uBloomBoost"]);
  const bloomBlurU = uLoc(progBloomBlur, ["uTex", "uDir"]);
  const compU = uLoc(progComp, [
    "uLeftTex", "uRightTex", "uLeftBloom", "uRightBloom",
    "uSplitEnabled", "uSplitPos", "uPostCrt", "uPostGrain", "uTime", "uRes",
  ]);

  const emptyVao = gl.createVertexArray();
  const asciiTex = buildAsciiAtlasTexture(gl);

  // Static smooth & voxel clearing meshes
  const smoothMesh = buildStaticClearingMesh();
  const smoothBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, smoothBuf);
  gl.bufferData(gl.ARRAY_BUFFER, smoothMesh.data, gl.STATIC_DRAW);
  const smoothVao = setupMeshVao(gl, smoothBuf);

  const voxelMesh = buildVoxelClearingMesh();
  const voxelBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, voxelBuf);
  gl.bufferData(gl.ARRAY_BUFFER, voxelMesh.data, gl.STATIC_DRAW);
  const voxelVao = setupMeshVao(gl, voxelBuf);

  // Independent dynamic VBO caches for smooth & voxel modes (0 uploads on paused split)
  function createDynSlot() {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, 4096 * STRIDE_BYTES, gl.DYNAMIC_DRAW);
    return {
      buf,
      vao: setupMeshVao(gl, buf),
      builder: new MeshBuilder(2400),
      verts: 0,
      lastKey: "",
      lantern: [0, 1.5, 0],
    };
  }
  const dynSmooth = createDynSlot();
  const dynVoxel = createDynSlot();

  // Offscreen FBOs (allocated lazily, released when switching away to another effect)
  let fboW = 0, fboH = 0;
  let gbuf = null;
  let outLeft = null, outRight = null;
  let bloomTmp = null, bloomLeft = null, bloomRight = null;

  function destroyFbos() {
    if (gbuf) {
      gl.deleteFramebuffer(gbuf.fbo);
      gl.deleteTexture(gbuf.colorTex);
      gl.deleteTexture(gbuf.normDepthTex);
      gl.deleteRenderbuffer(gbuf.depthRb);
      gbuf = null;
    }
    for (const f of [outLeft, outRight, bloomTmp, bloomLeft, bloomRight]) {
      if (f) { gl.deleteFramebuffer(f.fbo); gl.deleteTexture(f.tex); }
    }
    outLeft = outRight = bloomTmp = bloomLeft = bloomRight = null;
    fboW = 0; fboH = 0;
  }

  function ensureFbos(w, h) {
    if (gbuf && fboW === w && fboH === h) return;
    destroyFbos();
    fboW = w; fboH = h;

    const colorTex = makeTex2D(gl, w, h, hdr.internalFmt, hdr.fmt, hdr.type, gl.LINEAR);
    const normDepthTex = makeTex2D(gl, w, h, hdr.internalFmt, hdr.fmt, hdr.type, gl.NEAREST);
    const depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

    const gfbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, gfbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, normDepthTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gbuf = { fbo: gfbo, colorTex, normDepthTex, depthRb };

    outLeft  = makeSimpleFbo(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    outRight = makeSimpleFbo(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);

    const bw = Math.max(64, w >> 2);
    const bh = Math.max(64, h >> 2);
    bloomTmp   = makeSimpleFbo(gl, bw, bh, hdr.internalFmt, hdr.fmt, hdr.type, gl.LINEAR);
    bloomLeft  = makeSimpleFbo(gl, bw, bh, hdr.internalFmt, hdr.fmt, hdr.type, gl.LINEAR);
    bloomRight = makeSimpleFbo(gl, bw, bh, hdr.internalFmt, hdr.fmt, hdr.type, gl.LINEAR);
  }

  // Engine state
  let simTime = 1.6;
  let orbitPhase = 0.0;
  let activeStepIdx = 0;
  let pinnedLeftIdx = null;
  let pickLeftMode = false;
  let cameraPresetId = "orbit";
  let pendingCamPreset = null;
  let orthoMix = 0.0;
  let targetOrtho = 0.0;

  let postCrt = false;
  let postGrain = false;
  let postOutlines = false;
  let postBloom = false;
  let post12fps = false;

  // Floating XorDev Triangle Dock state
  let dockEl = null;
  let dockVisible = false;
  let dockOpen = typeof window !== "undefined" ? window.innerWidth >= 880 : true;
  let hoveredIdx = -1;
  let langListenerBound = false;

  function effectiveLeftIdx() {
    if (pinnedLeftIdx !== null && pinnedLeftIdx >= 0 && pinnedLeftIdx < STYLES.length) {
      return pinnedLeftIdx;
    }
    return activeStepIdx === 0 ? 4 : 0;
  }

  function getLang() {
    return document.documentElement.lang === "pl" ? "pl" : "en";
  }

  function syncUrlSafe() {
    if (window.FXLAB?.syncUrl) window.FXLAB.syncUrl();
  }

  function updateDynamicSlot(effTime, isVoxel) {
    const slot = isVoxel ? dynVoxel : dynSmooth;
    const key = effTime.toFixed(4);
    if (key === slot.lastKey) return slot;
    slot.lastKey = key;
    const dyn = buildDynamicClearingMesh(effTime, isVoxel, slot.builder);
    slot.verts = dyn.vertexCount;
    slot.lantern = dyn.knightLanternPos;
    gl.bindBuffer(gl.ARRAY_BUFFER, slot.buf);
    gl.bufferData(gl.ARRAY_BUFFER, dyn.data, gl.DYNAMIC_DRAW);
    return slot;
  }

  function resolveSubResolution(style, w, h) {
    const aspect = w / Math.max(1, h);
    if (style.fixedH > 0) {
      const rh = Math.min(h, style.fixedH);
      const rw = Math.min(w, Math.max(64, Math.round(rh * aspect)));
      return [rw, rh];
    }
    const rw = Math.max(80, Math.round(w * (style.resScale || 1.0)));
    const rh = Math.max(60, Math.round(h * (style.resScale || 1.0)));
    return [rw, rh];
  }

  function renderStyleToTarget(style, outTarget, bloomTarget, w, h, cam) {
    const fps = post12fps ? 12 : style.fpsCap;
    const effTime = fps > 0 ? Math.floor(simTime * fps) / fps : simTime;
    const dynSlot = updateDynamicSlot(effTime, !!style.voxelMesh);

    const [rw, rh] = resolveSubResolution(style, w, h);
    const aspect = w / Math.max(1, h);

    const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
    const view = makeLookAt(basis.pos, basis.target, [0, 1, 0]);
    const fovRad = (cam.fovDeg || 48) * Math.PI / 180;
    const persp = makePerspective(fovRad, aspect, 0.25, 110.0);
    const orthoHalfH = cam.dist * 0.285;
    const ortho = makeOrtho(orthoHalfH * aspect, orthoHalfH, 0.25, 110.0);
    const proj = new Float32Array(16);
    if (orthoMix > 0.001 && orthoMix < 0.999) {
      for (let i = 0; i < 16; i++) proj[i] = lerp(persp[i], ortho[i], orthoMix);
    } else if (orthoMix >= 0.999) {
      proj.set(ortho);
    } else {
      proj.set(persp);
    }

    // ---- PASS 1: HDR G-BUFFER (Sky + Static Mesh + Dynamic Mesh) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, gbuf.fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, rw, rh);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, rw, rh);
    gl.clearDepth(1.0);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(progSky);
    gl.uniform3fv(skyU.uCamFwd, basis.fwd);
    gl.uniform3fv(skyU.uCamRight, basis.right);
    gl.uniform3fv(skyU.uCamUp, basis.up);
    gl.uniform1f(skyU.uTanHalfFov, Math.tan(fovRad * 0.5));
    gl.uniform1f(skyU.uAspect, aspect);
    gl.uniform1f(skyU.uOrtho, orthoMix);
    gl.uniform1f(skyU.uTime, effTime);
    gl.uniform1i(skyU.uShadeMode, style.shadeMode);
    gl.uniform1i(skyU.uPostMode, style.postMode);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.useProgram(progScene);
    gl.uniformMatrix4fv(sceneU.uView, false, view);
    gl.uniformMatrix4fv(sceneU.uProj, false, proj);
    gl.uniform1f(sceneU.uTime, effTime);
    gl.uniform1f(sceneU.uSnapGrid, style.snapGrid || 0.0);
    gl.uniform1f(sceneU.uAspect, aspect);
    gl.uniform3fv(sceneU.uCamPos, basis.pos);
    gl.uniform3fv(sceneU.uKnightLantern, dynSlot.lantern);
    gl.uniform3fv(sceneU.uFirePos, FIRE_POS);
    gl.uniform1i(sceneU.uShadeMode, style.shadeMode);
    gl.uniform1f(sceneU.uAffineMix, style.affineMix || 0.0);
    gl.uniform1f(sceneU.uSatBoost, style.satBoost ?? 1.0);
    gl.uniform1f(sceneU.uVoxelMode, style.voxelMesh ? 1.0 : 0.0);

    if (style.voxelMesh) {
      gl.bindVertexArray(voxelVao);
      gl.drawArrays(gl.TRIANGLES, 0, voxelMesh.vertexCount);
    } else {
      gl.bindVertexArray(smoothVao);
      gl.drawArrays(gl.TRIANGLES, 0, smoothMesh.vertexCount);
    }

    gl.bindVertexArray(dynSlot.vao);
    gl.drawArrays(gl.TRIANGLES, 0, dynSlot.verts);
    gl.disable(gl.SCISSOR_TEST);

    // ---- PASS 2: STYLE POST-PROCESS + UNIVERSAL INK LAYER -> outTarget ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, outTarget.fbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(progPost);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gbuf.colorTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gbuf.normDepthTex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, asciiTex);
    gl.uniform1i(postU.uColorTex, 0);
    gl.uniform1i(postU.uNormDepthTex, 1);
    gl.uniform1i(postU.uAsciiTex, 2);
    gl.uniform2f(postU.uFullRes, w, h);
    gl.uniform2f(postU.uSubRes, rw, rh);
    gl.uniform2f(postU.uSubScale, rw / w, rh / h);
    gl.uniform1i(postU.uPostMode, style.postMode);
    gl.uniform1i(postU.uShadeMode, style.shadeMode);
    gl.uniform1f(postU.uOutlineStrength, style.outlineStrength || 0.0);
    gl.uniform1f(postU.uUserOutlines, postOutlines ? 0.92 : 0.0);
    gl.uniform1f(postU.uTime, effTime);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ---- PASS 3: QUARTER-RES LINEAR HDR BLOOM (Extracted directly from gbuf.colorTex) ----
    const boost = (style.bloomBoost || 0.0) + (postBloom ? 0.85 : 0.0);
    const bw = bloomTarget.w, bh = bloomTarget.h;
    gl.viewport(0, 0, bw, bh);
    if (boost <= 0.02) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTarget.fbo);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTarget.fbo);
    gl.useProgram(progBloomExt);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gbuf.colorTex);
    gl.uniform1i(bloomExtU.uHdrTex, 0);
    gl.uniform2f(bloomExtU.uFullRes, w, h);
    gl.uniform2f(bloomExtU.uSubRes, rw, rh);
    gl.uniform2f(bloomExtU.uSubScale, rw / w, rh / h);
    gl.uniform1f(bloomExtU.uBloomBoost, boost);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTmp.fbo);
    gl.useProgram(progBloomBlur);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, bloomTarget.tex);
    gl.uniform1i(bloomBlurU.uTex, 0);
    gl.uniform2f(bloomBlurU.uDir, 1.8 / bw, 0.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTarget.fbo);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, bloomTmp.tex);
    gl.uniform2f(bloomBlurU.uDir, 0.0, 1.8 / bh);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ==================== INTERACTIVE XORDEV TRIANGLE SWITCHER UI ====================
  function injectStylesCss() {
    if (typeof document === "undefined" || document.getElementById("fxStylesDockCss")) return;
    const css = document.createElement("style");
    css.id = "fxStylesDockCss";
    css.textContent = `
      .st-dock{
        position:fixed;top:58px;right:max(14px,var(--right,18px));z-index:34;
        width:274px;max-width:calc(100vw - 28px);
        background:#1b182be8;color:var(--cream);
        box-shadow:0 0 0 2px var(--ink),6px 6px 0 2px rgba(0,0,0,.48);
        pointer-events:auto;font:600 11px/1.2 var(--sans);
        -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
      }
      body.no-hud .st-dock{display:none!important}
      .st-dock.is-closed{width:auto}
      .st-head{
        display:flex;align-items:center;justify-content:space-between;gap:8px;
        padding:5px 8px;background:#26213af2;border-bottom:2px solid var(--ink);
      }
      .st-dock.is-closed .st-head{border-bottom:0}
      .st-title{
        font:700 11px/1 var(--pix);letter-spacing:.04em;color:var(--amber);
        display:flex;align-items:center;gap:6px;white-space:nowrap;
      }
      .st-toggle{
        min-height:20px!important;height:20px;padding:0 7px!important;
        font:700 10px/1 var(--pix)!important;background:#352e50!important;
      }
      .st-body{
        padding:6px 7px 7px;display:flex;flex-direction:column;gap:5px;
        max-height:calc(100dvh - 165px);overflow-y:auto;scrollbar-width:thin;
      }
      .st-dock.is-closed .st-body{display:none}
      .st-svg-wrap{
        position:relative;background:#12101df0;border:2px solid var(--ink);
        padding:2px;
      }
      .st-svg{display:block;width:100%;height:auto;overflow:visible}
      .st-dot{cursor:pointer;outline:none}
      .st-dot:hover .st-dot-c,.st-dot:focus-visible .st-dot-c{stroke:#ffffff;stroke-width:2.2}
      .st-info{
        min-height:28px;padding:4px 6px;background:#141221e0;border:1px solid #35304d;
        display:flex;flex-direction:column;gap:2px;
      }
      .st-info-top{display:flex;align-items:center;justify-content:space-between;gap:6px}
      .st-info-name{font:700 11px/1.15 var(--sans);color:#fff3dc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .st-info-cls{font:700 9px/1 var(--pix);padding:1px 4px;color:var(--ink);flex:none}
      .st-info-games{font:500 10px/1.15 var(--sans);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .st-sec{display:flex;flex-direction:column;gap:4px}
      .st-sec-lbl{
        display:flex;align-items:center;justify-content:space-between;
        font:700 9px/1 var(--pix);letter-spacing:.06em;text-transform:uppercase;color:var(--muted);
      }
      .st-row{display:flex;flex-wrap:wrap;gap:4px}
      .st-btn{
        flex:1 1 auto;min-height:24px!important;padding:3px 6px!important;
        font:700 10px/1 var(--pix)!important;text-align:center;
        background:#26223a!important;color:#e5d8c2!important;
        box-shadow:0 0 0 1.5px var(--ink),2px 2px 0 0 rgba(0,0,0,.35)!important;
      }
      .st-btn:hover{background:#3a3457!important;color:#fff!important}
      .st-btn[aria-pressed="true"]{background:var(--amber)!important;color:var(--ink)!important}
      .st-btn.is-pick-a[aria-pressed="true"]{background:var(--turquoise)!important;color:var(--ink)!important}
      .st-legend{display:flex;flex-wrap:wrap;gap:3px 7px;padding-top:1px}
      .st-leg-i{display:inline-flex;align-items:center;gap:3px;font:600 9px/1 var(--sans);color:#c7b9ae}
      .st-leg-sw{width:7px;height:7px;border-radius:50%;border:1px solid rgba(0,0,0,.6);display:inline-block}
      /* Larger touch-friendly centered drawer on narrow mobile screens */
      @media (max-width: 680px){
        .st-dock:not(.is-closed){
          top:56px;left:12px;right:12px;width:auto;max-width:none;z-index:240;
        }
        .st-dock:not(.is-closed) .st-body{max-height:calc(100dvh - 132px);gap:8px;padding:10px}
        .st-dock:not(.is-closed) .st-btn{min-height:32px!important;font-size:11px!important}
        .st-dock.is-closed{top:56px;right:10px}
      }
    `;
    document.head.appendChild(css);
  }

  function applyCameraPreset(presetId, silent = false) {
    const p = CAMERA_PRESETS.find(c => c.id === presetId) || CAMERA_PRESETS[0];
    cameraPresetId = p.id;
    pendingCamPreset = p;
    targetOrtho = p.ortho;
    if (window.FXLAB?.setUserInteracted) window.FXLAB.setUserInteracted(true);
    if (!silent) {
      window.FXLAB?.audio?.playUi("click");
      syncUrlSafe();
    }
    syncDockUi();
  }

  function pickStyle(idx, asLeft = false) {
    const safeIdx = clamp(idx, 0, STYLES.length - 1);
    if (asLeft || pickLeftMode) {
      pinnedLeftIdx = safeIdx;
      pickLeftMode = false;
      window.FXLAB?.audio?.playUi("splitToggle", true);
      if (window.FXLAB?.setSplit) window.FXLAB.setSplit(true);
      if (window.FXLAB?.refreshSplitOverlay) window.FXLAB.refreshSplitOverlay();
      syncUrlSafe();
      syncDockUi();
      return;
    }
    if (window.FXLAB?.setStep) {
      window.FXLAB.setStep(safeIdx);
    } else if (window.FXLAB?.show) {
      window.FXLAB.show("styles", safeIdx);
    } else {
      activeStepIdx = safeIdx;
      syncDockUi();
    }
  }

  function swapSplitStyles() {
    const curL = effectiveLeftIdx();
    const curR = activeStepIdx;
    pinnedLeftIdx = curR;
    window.FXLAB?.audio?.playUi("splitToggle", true);
    if (window.FXLAB?.setSplit) window.FXLAB.setSplit(true);
    if (window.FXLAB?.setStep) {
      window.FXLAB.setStep(curL);
    } else {
      activeStepIdx = curL;
    }
    if (window.FXLAB?.refreshSplitOverlay) window.FXLAB.refreshSplitOverlay();
    syncUrlSafe();
    syncDockUi();
  }

  function ensureDock() {
    if (dockEl || typeof document === "undefined") return;
    injectStylesCss();

    const dock = document.createElement("aside");
    dock.className = "st-dock" + (dockOpen ? "" : " is-closed");
    dock.id = "stylesDock";
    dock.setAttribute("aria-label", "Game Art Styles Triangle Map");

    const head = document.createElement("div");
    head.className = "st-head";
    const title = document.createElement("span");
    title.className = "st-title";
    title.id = "stDockTitle";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "st-toggle";
    toggle.id = "stDockToggle";
    toggle.addEventListener("click", () => {
      dockOpen = !dockOpen;
      window.FXLAB?.audio?.playUi("click");
      syncDockUi();
    });
    head.append(title, toggle);

    const body = document.createElement("div");
    body.className = "st-body";

    const svgWrap = document.createElement("div");
    svgWrap.className = "st-svg-wrap";
    const W = 264, H = 186;
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "st-svg");

    const mapPt = ([tx, ty]) => [16 + tx * (W - 32), 18 + ty * (H - 36)];
    const [topX, topY] = mapPt([0.50, 0.04]);
    const [blX, blY]   = mapPt([0.04, 0.96]);
    const [brX, brY]   = mapPt([0.96, 0.96]);

    const poly = document.createElementNS(svgNS, "polygon");
    poly.setAttribute("points", `${topX},${topY} ${blX},${blY} ${brX},${brY}`);
    poly.setAttribute("fill", "rgba(94,165,251,0.06)");
    poly.setAttribute("stroke", "rgba(255,225,162,0.38)");
    poly.setAttribute("stroke-width", "1.4");
    svg.appendChild(poly);

    const cx = (topX + blX + brX) / 3, cy = (topY + blY + brY) / 3;
    for (const [vx, vy] of [[topX, topY], [blX, blY], [brX, brY]]) {
      const ln = document.createElementNS(svgNS, "line");
      ln.setAttribute("x1", cx); ln.setAttribute("y1", cy);
      ln.setAttribute("x2", vx); ln.setAttribute("y2", vy);
      ln.setAttribute("stroke", "rgba(255,225,162,0.13)");
      ln.setAttribute("stroke-dasharray", "3 3");
      svg.appendChild(ln);
    }

    const mkLabel = (x, y, txt, anchor, id) => {
      const t = document.createElementNS(svgNS, "text");
      t.setAttribute("x", x); t.setAttribute("y", y);
      t.setAttribute("text-anchor", anchor);
      t.setAttribute("fill", "#eea75e");
      t.setAttribute("font-size", "8.5");
      t.setAttribute("font-weight", "700");
      t.setAttribute("font-family", "Courier New, monospace");
      t.id = id;
      t.textContent = txt;
      svg.appendChild(t);
    };
    mkLabel(topX, topY - 5, "CARTOON", "middle", "stTriTop");
    mkLabel(blX - 4, blY + 11, "REALISTIC", "start", "stTriBL");
    mkLabel(brX + 4, brY + 11, "ABSTRACT", "end", "stTriBR");

    const ringA = document.createElementNS(svgNS, "circle");
    ringA.setAttribute("r", "8.5");
    ringA.setAttribute("fill", "none");
    ringA.setAttribute("stroke", "#00e4ac");
    ringA.setAttribute("stroke-width", "1.8");
    ringA.setAttribute("stroke-dasharray", "3 2");
    ringA.id = "stRingA";
    svg.appendChild(ringA);

    const ringB = document.createElementNS(svgNS, "circle");
    ringB.setAttribute("r", "8.2");
    ringB.setAttribute("fill", "rgba(238,167,94,0.22)");
    ringB.setAttribute("stroke", "#fff3dc");
    ringB.setAttribute("stroke-width", "2.0");
    ringB.id = "stRingB";
    svg.appendChild(ringB);

    STYLES.forEach((st, idx) => {
      const [px, py] = mapPt(st.tri);
      const cls = STYLE_CLASSES[st.cls];
      const g = document.createElementNS(svgNS, "g");
      g.setAttribute("class", "st-dot");
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", `${st.en} (${st.era})`);
      g.dataset.idx = String(idx);

      const hit = document.createElementNS(svgNS, "circle");
      hit.setAttribute("cx", px); hit.setAttribute("cy", py); hit.setAttribute("r", "5.8");
      hit.setAttribute("fill", "transparent");

      const c = document.createElementNS(svgNS, "circle");
      c.setAttribute("class", "st-dot-c");
      c.setAttribute("cx", px); c.setAttribute("cy", py); c.setAttribute("r", "4.0");
      c.setAttribute("fill", cls.color);
      c.setAttribute("stroke", "#151423");
      c.setAttribute("stroke-width", "1.3");

      g.append(hit, c);
      g.addEventListener("pointerenter", () => { hoveredIdx = idx; syncDockInfo(); });
      g.addEventListener("pointerleave", () => { hoveredIdx = -1; syncDockInfo(); });
      g.addEventListener("focus", () => { hoveredIdx = idx; syncDockInfo(); });
      g.addEventListener("blur", () => { hoveredIdx = -1; syncDockInfo(); });
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        pickStyle(idx, ev.shiftKey);
      });
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          ev.stopPropagation();
          pickStyle(idx, ev.shiftKey);
        }
      });
      svg.appendChild(g);
    });

    svgWrap.appendChild(svg);

    const info = document.createElement("div");
    info.className = "st-info";
    info.innerHTML = `
      <div class="st-info-top">
        <span class="st-info-name" id="stInfoName"></span>
        <span class="st-info-cls" id="stInfoCls"></span>
      </div>
      <div class="st-info-games" id="stInfoGames"></div>
    `;

    const legend = document.createElement("div");
    legend.className = "st-legend";
    legend.id = "stLegend";

    const cmpSec = document.createElement("div");
    cmpSec.className = "st-sec";
    cmpSec.innerHTML = `<div class="st-sec-lbl"><span id="stCmpLbl"></span><span id="stCmpHint"></span></div>`;
    const cmpRow = document.createElement("div");
    cmpRow.className = "st-row";
    const pickABtn = document.createElement("button");
    pickABtn.type = "button";
    pickABtn.className = "st-btn is-pick-a";
    pickABtn.id = "stPickABtn";
    pickABtn.addEventListener("click", () => {
      pickLeftMode = !pickLeftMode;
      window.FXLAB?.audio?.playUi("click");
      syncDockUi();
    });
    const swapBtn = document.createElement("button");
    swapBtn.type = "button";
    swapBtn.className = "st-btn";
    swapBtn.id = "stSwapBtn";
    swapBtn.style.flex = "0 0 auto";
    swapBtn.addEventListener("click", swapSplitStyles);
    cmpRow.append(pickABtn, swapBtn);
    cmpSec.appendChild(cmpRow);

    const camSec = document.createElement("div");
    camSec.className = "st-sec";
    camSec.innerHTML = `<div class="st-sec-lbl"><span id="stCamLbl"></span></div>`;
    const camRow = document.createElement("div");
    camRow.className = "st-row";
    for (const cp of CAMERA_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "st-btn";
      b.dataset.camPreset = cp.id;
      b.addEventListener("click", () => applyCameraPreset(cp.id));
      camRow.appendChild(b);
    }
    camSec.appendChild(camRow);

    const postSec = document.createElement("div");
    postSec.className = "st-sec";
    postSec.innerHTML = `<div class="st-sec-lbl"><span id="stPostLbl"></span></div>`;
    const postRow = document.createElement("div");
    postRow.className = "st-row";
    const postSpecs = [
      { key: "crt",      toggle: () => { postCrt = !postCrt; } },
      { key: "grain",    toggle: () => { postGrain = !postGrain; } },
      { key: "outlines", toggle: () => { postOutlines = !postOutlines; } },
      { key: "bloom",    toggle: () => { postBloom = !postBloom; } },
      { key: "fps12",    toggle: () => { post12fps = !post12fps; } },
    ];
    for (const ps of postSpecs) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "st-btn";
      b.dataset.postKey = ps.key;
      b.addEventListener("click", () => {
        ps.toggle();
        window.FXLAB?.audio?.playUi("click");
        syncUrlSafe();
        syncDockUi();
      });
      postRow.appendChild(b);
    }
    postSec.appendChild(postRow);

    body.append(svgWrap, info, legend, cmpSec, camSec, postSec);
    dock.append(head, body);
    document.body.appendChild(dock);
    dockEl = dock;
    dockEl.hidden = !dockVisible;

    if (!langListenerBound) {
      langListenerBound = true;
      document.addEventListener("fxlab:lang", () => syncDockUi());
    }
    syncDockUi();
  }

  function syncDockInfo() {
    if (!dockEl) return;
    const lang = getLang();
    const idx = hoveredIdx >= 0 ? hoveredIdx : activeStepIdx;
    const st = STYLES[idx] || STYLES[0];
    const cls = STYLE_CLASSES[st.cls];
    const nameEl = dockEl.querySelector("#stInfoName");
    const clsEl = dockEl.querySelector("#stInfoCls");
    const gamesEl = dockEl.querySelector("#stInfoGames");
    if (nameEl) {
      const label = lang === "pl" ? st.pl : st.en;
      nameEl.textContent = label.includes(st.era) ? `${st.code} · ${label}` : `${st.code} · ${label} (${st.era})`;
    }
    if (clsEl) {
      clsEl.textContent = lang === "pl" ? cls.pl : cls.en;
      clsEl.style.background = cls.color;
    }
    if (gamesEl) gamesEl.textContent = st.games;
  }

  function syncDockUi() {
    if (!dockEl) return;
    const lang = getLang();
    const isPl = lang === "pl";

    dockEl.classList.toggle("is-closed", !dockOpen);
    const title = dockEl.querySelector("#stDockTitle");
    const toggle = dockEl.querySelector("#stDockToggle");
    if (title) title.textContent = isPl ? "▲ MAPA 28 STYLÓW" : "▲ 28-STYLE TRIANGLE";
    if (toggle) toggle.textContent = dockOpen ? "−" : (isPl ? "OTWÓRZ" : "OPEN");

    const topL = dockEl.querySelector("#stTriTop");
    const blL = dockEl.querySelector("#stTriBL");
    const brL = dockEl.querySelector("#stTriBR");
    if (topL) topL.textContent = isPl ? "KRESKÓWKA" : "CARTOON";
    if (blL) blL.textContent = isPl ? "REALIZM" : "REALISTIC";
    if (brL) brL.textContent = isPl ? "ABSTRAKCJA" : "ABSTRACT";

    const W = 264, H = 186;
    const mapPt = ([tx, ty]) => [16 + tx * (W - 32), 18 + ty * (H - 36)];
    const stB = STYLES[activeStepIdx] || STYLES[0];
    const [bx, by] = mapPt(stB.tri);
    const ringB = dockEl.querySelector("#stRingB");
    if (ringB) { ringB.setAttribute("cx", bx); ringB.setAttribute("cy", by); }

    const leftIdx = effectiveLeftIdx();
    const stA = STYLES[leftIdx] || STYLES[0];
    const [ax, ay] = mapPt(stA.tri);
    const ringA = dockEl.querySelector("#stRingA");
    if (ringA) { ringA.setAttribute("cx", ax); ringA.setAttribute("cy", ay); }

    dockEl.querySelectorAll(".st-dot").forEach((el, idx) => {
      const st = STYLES[idx];
      if (!st) return;
      el.setAttribute("aria-label", `${isPl ? st.pl : st.en} (${st.era})`);
    });

    const leg = dockEl.querySelector("#stLegend");
    if (leg) {
      leg.innerHTML = Object.values(STYLE_CLASSES).map(c =>
        `<span class="st-leg-i"><span class="st-leg-sw" style="background:${c.color}"></span>${isPl ? c.pl : c.en}</span>`
      ).join("");
    }

    const cmpLbl = dockEl.querySelector("#stCmpLbl");
    const cmpHint = dockEl.querySelector("#stCmpHint");
    const pickABtn = dockEl.querySelector("#stPickABtn");
    const swapBtn = dockEl.querySelector("#stSwapBtn");
    if (cmpLbl) cmpLbl.textContent = isPl ? "PORÓWNANIE A | B" : "SPLIT COMPARE A | B";
    if (cmpHint) cmpHint.textContent = isPl ? "Shift+klik = A" : "Shift+click = A";
    if (pickABtn) {
      const aName = isPl ? stA.tabPl : stA.tabEn;
      pickABtn.textContent = pickLeftMode
        ? (isPl ? "Kliknij styl A na trójkącie…" : "Click Style A on triangle…")
        : `A: ${aName}`;
      pickABtn.setAttribute("aria-pressed", String(pickLeftMode));
    }
    if (swapBtn) swapBtn.textContent = "A ↔ B";

    const camLbl = dockEl.querySelector("#stCamLbl");
    if (camLbl) camLbl.textContent = isPl ? "KAMERA / PROJEKCJA" : "CAMERA / PROJECTION";
    dockEl.querySelectorAll("[data-cam-preset]").forEach(btn => {
      const cp = CAMERA_PRESETS.find(c => c.id === btn.dataset.camPreset);
      if (!cp) return;
      btn.textContent = isPl ? cp.pl : cp.en;
      btn.setAttribute("aria-pressed", String(cameraPresetId === cp.id));
    });

    const postLbl = dockEl.querySelector("#stPostLbl");
    if (postLbl) postLbl.textContent = isPl ? "WARSTWA POST-PROCESS" : "POST-PROCESS LAYER";
    const postState = {
      crt:      { on: postCrt,      en: "CRT",   pl: "CRT" },
      grain:    { on: postGrain,    en: "Grain", pl: "Ziarno" },
      outlines: { on: postOutlines, en: "Ink",   pl: "Kontur" },
      bloom:    { on: postBloom,    en: "Bloom", pl: "Bloom" },
      fps12:    { on: post12fps,    en: "12fps", pl: "12fps" },
    };
    dockEl.querySelectorAll("[data-post-key]").forEach(btn => {
      const st = postState[btn.dataset.postKey];
      if (!st) return;
      btn.textContent = isPl ? st.pl : st.en;
      btn.setAttribute("aria-pressed", String(st.on));
    });

    syncDockInfo();
  }

  // ==================== FX LAB ENGINE INTERFACE ====================
  return {
    id: "styles",
    maxPixels: 920000,
    defaultCamera: {
      yaw: 0.36,
      pitch: 0.21,
      dist: 12.8,
      lookY: 2.05,
      fovDeg: 48,
      minDist: 4.5,
      maxDist: 26.0,
      minPitch: 0.04,
      maxPitch: 1.18,
      autoOrbitSpeed: 0.045,
    },

    // Bounded front-hemisphere sway so default auto-orbit never passes behind perimeter pines
    stepAutoOrbit(cam, dt) {
      orbitPhase += dt * 0.22;
      cam.yaw = 0.36 + Math.sin(orbitPhase) * 0.24;
    },

    setVisible(vis) {
      dockVisible = !!vis;
      ensureDock();
      if (dockEl) dockEl.hidden = !dockVisible;
      if (dockVisible) {
        syncDockUi();
      } else {
        destroyFbos();
      }
    },

    enterStep(idx) {
      activeStepIdx = clamp(idx, 0, STYLES.length - 1);
      syncDockUi();
    },

    getTechBadge(idx) {
      const st = STYLES[clamp(idx, 0, STYLES.length - 1)] || STYLES[0];
      return st.gpuBadge;
    },

    getSplitLabels(_step, lang) {
      const stA = STYLES[effectiveLeftIdx()] || STYLES[0];
      const stB = STYLES[activeStepIdx] || STYLES[0];
      return {
        left:  `A · ${lang === "pl" ? stA.tabPl : stA.tabEn}`,
        right: `B · ${lang === "pl" ? stB.tabPl : stB.tabEn}`,
      };
    },

    // URL state serialization for Copy Link / deep-linking
    getUrlParams() {
      const out = {};
      if (pinnedLeftIdx !== null && pinnedLeftIdx >= 0 && pinnedLeftIdx < STYLES.length) {
        out.left = STYLES[pinnedLeftIdx].id;
      }
      if (cameraPresetId !== "orbit") {
        out.cam = cameraPresetId;
      }
      const posts = [];
      if (postCrt) posts.push("crt");
      if (postGrain) posts.push("grain");
      if (postOutlines) posts.push("ink");
      if (postBloom) posts.push("bloom");
      if (post12fps) posts.push("12fps");
      if (posts.length) out.post = posts.join(",");
      return out;
    },

    applyUrlParams(params, cam) {
      if (!params) return;
      const leftParam = params.get("left");
      if (leftParam) {
        let idx = STYLES.findIndex(s => s.id.toLowerCase() === leftParam.toLowerCase());
        if (idx < 0) {
          const n = parseInt(leftParam, 10);
          if (!Number.isNaN(n)) idx = clamp(n - 1, 0, STYLES.length - 1);
        }
        if (idx >= 0) pinnedLeftIdx = idx;
      }
      const camParam = params.get("cam");
      if (camParam) {
        const cp = CAMERA_PRESETS.find(c => c.id === camParam.toLowerCase());
        if (cp) {
          cameraPresetId = cp.id;
          targetOrtho = cp.ortho;
          orthoMix = cp.ortho;
          if (cam) {
            cam.yaw = cp.yaw;
            cam.pitch = cp.pitch;
            cam.dist = cp.dist;
            cam.lookY = cp.lookY;
            cam.fovDeg = cp.fovDeg;
          }
          if (window.FXLAB?.setUserInteracted) window.FXLAB.setUserInteracted(true);
        }
      }
      const postParam = params.get("post");
      if (postParam) {
        const set = new Set(postParam.toLowerCase().split(",").map(s => s.trim()));
        postCrt = set.has("crt");
        postGrain = set.has("grain");
        postOutlines = set.has("ink") || set.has("outlines");
        postBloom = set.has("bloom");
        post12fps = set.has("12fps") || set.has("fps12");
      }
      syncDockUi();
      if (window.FXLAB?.refreshSplitOverlay) window.FXLAB.refreshSplitOverlay();
    },

    triggerAction(actionId) {
      if (actionId === "swap-split") {
        swapSplitStyles();
      } else if (actionId === "cycle-cam") {
        const cur = CAMERA_PRESETS.findIndex(c => c.id === cameraPresetId);
        const next = CAMERA_PRESETS[(cur + 1) % CAMERA_PRESETS.length];
        applyCameraPreset(next.id);
      } else if (actionId === "toggle-crt") {
        postCrt = !postCrt;
        syncUrlSafe();
        syncDockUi();
      }
    },

    isActionActive(actionId) {
      if (actionId === "toggle-crt") return postCrt;
      return false;
    },

    onReset() {
      orbitPhase = 0.0;
      pinnedLeftIdx = null;
      pickLeftMode = false;
      cameraPresetId = "orbit";
      targetOrtho = 0.0;
      orthoMix = 0.0;
      pendingCamPreset = null;
      postCrt = false;
      postGrain = false;
      postOutlines = false;
      postBloom = false;
      post12fps = false;
      syncDockUi();
      if (window.FXLAB?.refreshSplitOverlay) window.FXLAB.refreshSplitOverlay();
      syncUrlSafe();
    },

    setStyleParams(patch = {}) {
      if (typeof patch.leftStyleIdx === "number" || patch.leftStyleIdx === null) {
        pinnedLeftIdx = patch.leftStyleIdx === null ? null : clamp(patch.leftStyleIdx, 0, STYLES.length - 1);
      }
      if (typeof patch.cameraPreset === "string") {
        applyCameraPreset(patch.cameraPreset, true);
        orthoMix = targetOrtho;
      }
      if (typeof patch.postCrt === "boolean") postCrt = patch.postCrt;
      if (typeof patch.postGrain === "boolean") postGrain = patch.postGrain;
      if (typeof patch.postOutlines === "boolean") postOutlines = patch.postOutlines;
      if (typeof patch.postBloom === "boolean") postBloom = patch.postBloom;
      if (typeof patch.post12fps === "boolean") post12fps = patch.post12fps;
      if (typeof patch.dockOpen === "boolean") dockOpen = patch.dockOpen;
      if (typeof patch.time === "number") simTime = patch.time;
      syncDockUi();
      if (window.FXLAB?.refreshSplitOverlay) window.FXLAB.refreshSplitOverlay();
      syncUrlSafe();
      return {
        activeStepIdx,
        leftStyleIdx: effectiveLeftIdx(),
        cameraPresetId,
        postCrt,
        postGrain,
        postOutlines,
        postBloom,
        post12fps,
      };
    },

    resize(w, h) {
      if (dockVisible) ensureFbos(w, h);
    },

    update(dt, paused) {
      if (!paused) simTime += dt;
      orthoMix = lerp(orthoMix, targetOrtho, Math.min(1.0, dt * 8.0));
    },

    render(w, h, _step, split, cam) {
      ensureFbos(w, h);

      // Defensively reset blend and write masks regardless of prior FX Lab engine state
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);

      if (pendingCamPreset && cam) {
        cam.yaw = pendingCamPreset.yaw;
        cam.pitch = pendingCamPreset.pitch;
        cam.dist = pendingCamPreset.dist;
        cam.lookY = pendingCamPreset.lookY;
        cam.fovDeg = pendingCamPreset.fovDeg;
        pendingCamPreset = null;
      }

      const styleRight = STYLES[activeStepIdx] || STYLES[0];
      renderStyleToTarget(styleRight, outRight, bloomRight, w, h, cam);

      if (split.enabled) {
        const styleLeft = STYLES[effectiveLeftIdx()] || STYLES[0];
        renderStyleToTarget(styleLeft, outLeft, bloomLeft, w, h, cam);
      }

      // ---- FINAL COMPOSITE TO SCREEN ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.useProgram(progComp);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, split.enabled ? outLeft.tex : outRight.tex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, outRight.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, split.enabled ? bloomLeft.tex : bloomRight.tex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, bloomRight.tex);
      gl.uniform1i(compU.uLeftTex, 0);
      gl.uniform1i(compU.uRightTex, 1);
      gl.uniform1i(compU.uLeftBloom, 2);
      gl.uniform1i(compU.uRightBloom, 3);
      gl.uniform1f(compU.uSplitEnabled, split.enabled ? 1.0 : 0.0);
      gl.uniform1f(compU.uSplitPos, split.pos);
      gl.uniform1f(compU.uPostCrt, postCrt ? 1.0 : 0.0);
      gl.uniform1f(compU.uPostGrain, postGrain ? 1.0 : 0.0);
      gl.uniform1f(compU.uTime, simTime);
      gl.uniform2f(compU.uRes, w, h);
      gl.bindVertexArray(emptyVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
