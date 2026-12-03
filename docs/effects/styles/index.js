// 28 Game Art Styles Switcher — Real-Time WebGL2 Engine + Interactive XorDev Triangle UI
// Renders one live 3D twilight forest clearing (smooth mesh + true 3D voxel cube mesh)
// across 28 distinct GPU art pipelines, with arbitrary A|B split-screen comparison,
// independent camera projection presets (3rd Person / Isometric / First-Person / Side),
// and an independent Post-Process Layer stack (CRT, Grain, Ink Outlines, Bloom, 12 fps).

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

function buildAsciiAtlasTexture(gl) {
  const glyphs = " .:-=+*#%@";
  const cw = 20, ch = 32;
  const cv = document.createElement("canvas");
  cv.width = cw * glyphs.length;
  cv.height = ch;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = "#ffffff";
  ctx.font = "900 26px 'Courier New', Courier, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 0; i < glyphs.length; i++) {
    ctx.fillText(glyphs[i], i * cw + cw * 0.5, ch * 0.54);
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function setupMeshVao(gl, buf) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  // aPos (3)
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
  // aNorm (3)
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, STRIDE_BYTES, 12);
  // aUv (2)
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, STRIDE_BYTES, 24);
  // aCol (3)
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, STRIDE_BYTES, 32);
  // aMeta (4: matId, swayWeight, baryX, baryY)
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
    "uColorTex", "uNormDepthTex", "uExtraTex", "uAsciiTex",
    "uFullRes", "uSubRes", "uSubScale", "uPostMode", "uShadeMode",
    "uOutlineStrength", "uUserOutlines", "uTime",
  ]);
  const bloomExtU = uLoc(progBloomExt, ["uSrcTex", "uBloomBoost"]);
  const bloomBlurU = uLoc(progBloomBlur, ["uTex", "uDir"]);
  const compU = uLoc(progComp, [
    "uLeftTex", "uRightTex", "uLeftBloom", "uRightBloom",
    "uSplitEnabled", "uSplitPos", "uPostCrt", "uPostGrain", "uTime", "uRes",
  ]);

  const emptyVao = gl.createVertexArray();
  const asciiTex = buildAsciiAtlasTexture(gl);

  // Build both 3D worlds once: smooth twilight clearing + true 3D voxel cube mesh!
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

  const dynBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
  gl.bufferData(gl.ARRAY_BUFFER, 8192 * STRIDE_BYTES, gl.DYNAMIC_DRAW);
  const dynVao = setupMeshVao(gl, dynBuf);
  let dynVerts = 0;
  let dynLastKey = "";
  let dynKnightLantern = [0, 1.5, 0];

  // Offscreen FBOs (created lazily on resize/render)
  let fboW = 0, fboH = 0;
  let gbuf = null;
  let outLeft = null, outRight = null;
  let bloomTmp = null, bloomLeft = null, bloomRight = null;

  function destroyFbos() {
    if (gbuf) {
      gl.deleteFramebuffer(gbuf.fbo);
      gl.deleteTexture(gbuf.colorTex);
      gl.deleteTexture(gbuf.normDepthTex);
      gl.deleteTexture(gbuf.extraTex);
      gl.deleteRenderbuffer(gbuf.depthRb);
      gbuf = null;
    }
    for (const f of [outLeft, outRight, bloomTmp, bloomLeft, bloomRight]) {
      if (f) { gl.deleteFramebuffer(f.fbo); gl.deleteTexture(f.tex); }
    }
    outLeft = outRight = bloomTmp = bloomLeft = bloomRight = null;
  }

  function ensureFbos(w, h) {
    if (gbuf && fboW === w && fboH === h) return;
    destroyFbos();
    fboW = w; fboH = h;

    const colorTex = makeTex2D(gl, w, h, hdr.internalFmt, hdr.fmt, hdr.type, gl.LINEAR);
    const normDepthTex = makeTex2D(gl, w, h, hdr.internalFmt, hdr.fmt, hdr.type, gl.NEAREST);
    const extraTex = makeTex2D(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    const depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

    const gfbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, gfbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, normDepthTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, extraTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gbuf = { fbo: gfbo, colorTex, normDepthTex, extraTex, depthRb };

    outLeft  = makeSimpleFbo(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    outRight = makeSimpleFbo(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);

    const bw = Math.max(64, w >> 2);
    const bh = Math.max(64, h >> 2);
    bloomTmp   = makeSimpleFbo(gl, bw, bh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    bloomLeft  = makeSimpleFbo(gl, bw, bh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    bloomRight = makeSimpleFbo(gl, bw, bh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
  }

  // Interactive Engine State
  let simTime = 1.6;
  let activeStepIdx = 0;
  let pinnedLeftIdx = null; // null = auto (Stylized PBR when active != 0, else PS1)
  let pickLeftMode = false;
  let cameraPresetId = "orbit";
  let pendingCamPreset = null;
  let orthoMix = 0.0;
  let targetOrtho = 0.0;

  // Independent Post-Process Layer toggles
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
    return activeStepIdx === 0 ? 4 : 0; // Compare PBR vs PS1 on step 0, else PBR vs active!
  }

  function getLang() {
    return document.documentElement.lang === "pl" ? "pl" : "en";
  }

  function updateDynamicMesh(effTime, isVoxel) {
    const key = `${effTime.toFixed(4)}_${isVoxel ? 1 : 0}`;
    if (key === dynLastKey) return;
    dynLastKey = key;
    const dyn = buildDynamicClearingMesh(effTime, isVoxel);
    dynVerts = dyn.vertexCount;
    dynKnightLantern = dyn.knightLanternPos;
    gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
    gl.bufferData(gl.ARRAY_BUFFER, dyn.data, gl.DYNAMIC_DRAW);
  }

  function renderStyleToTarget(style, outTarget, bloomTarget, w, h, cam) {
    const fps = post12fps ? 12 : style.fpsCap;
    const effTime = fps > 0 ? Math.floor(simTime * fps) / fps : simTime;
    updateDynamicMesh(effTime, !!style.voxelMesh);

    const rw = Math.max(80, Math.round(w * style.resScale));
    const rh = Math.max(60, Math.round(h * style.resScale));
    const aspect = w / Math.max(1, h);

    // Build camera basis + projection (supports true Isometric orthographic!)
    const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
    const view = makeLookAt(basis.pos, basis.target, [0, 1, 0]);
    const fovRad = (cam.fovDeg || 46) * Math.PI / 180;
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

    // ---- PASS 1: G-BUFFER (Sky + 3D Static Mesh + 3D Dynamic Mesh) in sub-viewport (rw x rh) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, gbuf.fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.viewport(0, 0, rw, rh);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, rw, rh);
    gl.clearDepth(1.0);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // 1A. Background Sky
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

    // 1B. 3D Clearing Geometry (Smooth or Voxel Cube Mesh!)
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.useProgram(progScene);
    gl.uniformMatrix4fv(sceneU.uView, false, view);
    gl.uniformMatrix4fv(sceneU.uProj, false, proj);
    gl.uniform1f(sceneU.uTime, effTime);
    gl.uniform1f(sceneU.uSnapGrid, style.snapGrid || 0.0);
    gl.uniform1f(sceneU.uAspect, aspect);
    gl.uniform3fv(sceneU.uCamPos, basis.pos);
    gl.uniform3fv(sceneU.uKnightLantern, dynKnightLantern);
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

    // 1C. Dynamic 3D Entities (Knight + Lantern + Banner + Flames + Embers + Fireflies)
    gl.bindVertexArray(dynVao);
    gl.drawArrays(gl.TRIANGLES, 0, dynVerts);
    gl.disable(gl.SCISSOR_TEST);

    // ---- PASS 2: STYLE POST-PROCESS -> outTarget (full-res) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, outTarget.fbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(progPost);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gbuf.colorTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gbuf.normDepthTex);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, gbuf.extraTex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, asciiTex);
    gl.uniform1i(postU.uColorTex, 0);
    gl.uniform1i(postU.uNormDepthTex, 1);
    gl.uniform1i(postU.uExtraTex, 2);
    gl.uniform1i(postU.uAsciiTex, 3);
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

    // ---- PASS 3: QUARTER-RES SEPARABLE BLOOM ----
    const boost = (style.bloomBoost || 0.0) + (postBloom ? 0.85 : 0.0);
    const bw = bloomTarget.w, bh = bloomTarget.h;
    gl.viewport(0, 0, bw, bh);
    if (boost <= 0.02) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTarget.fbo);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    // 3A. Extract bright/emissive pixels into bloomTarget
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTarget.fbo);
    gl.useProgram(progBloomExt);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, outTarget.tex);
    gl.uniform1i(bloomExtU.uSrcTex, 0);
    gl.uniform1f(bloomExtU.uBloomBoost, boost);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 3B. Horizontal blur -> bloomTmp
    gl.bindFramebuffer(gl.FRAMEBUFFER, bloomTmp.fbo);
    gl.useProgram(progBloomBlur);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, bloomTarget.tex);
    gl.uniform1i(bloomBlurU.uTex, 0);
    gl.uniform2f(bloomBlurU.uDir, 1.8 / bw, 0.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 3C. Vertical blur -> bloomTarget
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
      .st-dot{cursor:pointer;transition:transform .12s ease}
      .st-dot:hover .st-dot-c{stroke:#ffffff;stroke-width:2.2}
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
      @media (max-width: 720px){
        .st-dock{top:56px;right:10px;width:258px}
      }
    `;
    document.head.appendChild(css);
  }

  function applyCameraPreset(presetId) {
    const p = CAMERA_PRESETS.find(c => c.id === presetId) || CAMERA_PRESETS[0];
    cameraPresetId = p.id;
    pendingCamPreset = p;
    targetOrtho = p.ortho;
    window.FXLAB?.audio?.playUi("click");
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
      syncDockUi();
    });
    head.append(title, toggle);

    const body = document.createElement("div");
    body.className = "st-body";

    // 1. XorDev Interactive Triangle SVG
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

    // Subtle background triangle fill + internal median guides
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

    // Selection highlight rings (Left A = turquoise, Active B = amber/white)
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

    // 28 Interactive Style Dots!
    STYLES.forEach((st, idx) => {
      const [px, py] = mapPt(st.tri);
      const cls = STYLE_CLASSES[st.cls];
      const g = document.createElementNS(svgNS, "g");
      g.setAttribute("class", "st-dot");
      g.dataset.idx = String(idx);

      const hit = document.createElementNS(svgNS, "circle");
      hit.setAttribute("cx", px); hit.setAttribute("cy", py); hit.setAttribute("r", "5.4");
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
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        pickStyle(idx, ev.shiftKey);
      });
      svg.appendChild(g);
    });

    svgWrap.appendChild(svg);

    // 2. Active/Hovered Style Info Strip
    const info = document.createElement("div");
    info.className = "st-info";
    info.innerHTML = `
      <div class="st-info-top">
        <span class="st-info-name" id="stInfoName"></span>
        <span class="st-info-cls" id="stInfoCls"></span>
      </div>
      <div class="st-info-games" id="stInfoGames"></div>
    `;

    // 3. Class color legend (compact)
    const legend = document.createElement("div");
    legend.className = "st-legend";
    legend.id = "stLegend";

    // 4. Split Compare Controls (Set Style A + Swap A <-> B)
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

    // 5. Camera Presets (3rd Person / Isometric / First-Person / Side)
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

    // 6. Independent Post-Process Layer Stack
    const postSec = document.createElement("div");
    postSec.className = "st-sec";
    postSec.innerHTML = `<div class="st-sec-lbl"><span id="stPostLbl"></span></div>`;
    const postRow = document.createElement("div");
    postRow.className = "st-row";
    const postSpecs = [
      { key: "crt",      en: "CRT",   pl: "CRT",    get: () => postCrt,      toggle: () => { postCrt = !postCrt; } },
      { key: "grain",    en: "Grain", pl: "Ziarno", get: () => postGrain,    toggle: () => { postGrain = !postGrain; } },
      { key: "outlines", en: "Ink",   pl: "Kontur", get: () => postOutlines, toggle: () => { postOutlines = !postOutlines; } },
      { key: "bloom",    en: "Bloom", pl: "Bloom",  get: () => postBloom,    toggle: () => { postBloom = !postBloom; } },
      { key: "fps12",    en: "12fps", pl: "12fps",  get: () => post12fps,    toggle: () => { post12fps = !post12fps; } },
    ];
    for (const ps of postSpecs) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "st-btn";
      b.dataset.postKey = ps.key;
      b.addEventListener("click", () => {
        ps.toggle();
        window.FXLAB?.audio?.playUi("click");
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

    // Position highlight rings A (left) and B (active right)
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

    // Legend
    const leg = dockEl.querySelector("#stLegend");
    if (leg) {
      leg.innerHTML = Object.values(STYLE_CLASSES).map(c =>
        `<span class="st-leg-i"><span class="st-leg-sw" style="background:${c.color}"></span>${isPl ? c.pl : c.en}</span>`
      ).join("");
    }

    // Split Compare row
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

    // Camera Presets
    const camLbl = dockEl.querySelector("#stCamLbl");
    if (camLbl) camLbl.textContent = isPl ? "KAMERA / PROJEKCJA" : "CAMERA / PROJECTION";
    dockEl.querySelectorAll("[data-cam-preset]").forEach(btn => {
      const cp = CAMERA_PRESETS.find(c => c.id === btn.dataset.camPreset);
      if (!cp) return;
      btn.textContent = isPl ? cp.pl : cp.en;
      btn.setAttribute("aria-pressed", String(cameraPresetId === cp.id));
    });

    // Post-Process Layer toggles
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

    setVisible(vis) {
      dockVisible = !!vis;
      ensureDock();
      if (dockEl) dockEl.hidden = !dockVisible;
      if (dockVisible) syncDockUi();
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

    triggerAction(actionId) {
      if (actionId === "swap-split") {
        swapSplitStyles();
      } else if (actionId === "cycle-cam") {
        const cur = CAMERA_PRESETS.findIndex(c => c.id === cameraPresetId);
        const next = CAMERA_PRESETS[(cur + 1) % CAMERA_PRESETS.length];
        applyCameraPreset(next.id);
      } else if (actionId === "toggle-crt") {
        postCrt = !postCrt;
        syncDockUi();
      }
    },

    isActionActive(actionId) {
      if (actionId === "toggle-crt") return postCrt;
      return false;
    },

    onReset() {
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
    },

    // Programmatic control for Director mode & automated QA
    setStyleParams(patch = {}) {
      if (typeof patch.leftStyleIdx === "number" || patch.leftStyleIdx === null) {
        pinnedLeftIdx = patch.leftStyleIdx === null ? null : clamp(patch.leftStyleIdx, 0, STYLES.length - 1);
      }
      if (typeof patch.cameraPreset === "string") {
        applyCameraPreset(patch.cameraPreset);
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
      ensureFbos(w, h);
    },

    update(dt, paused) {
      if (!paused) simTime += dt;
      orthoMix = lerp(orthoMix, targetOrtho, Math.min(1.0, dt * 8.0));
    },

    render(w, h, _step, split, cam) {
      ensureFbos(w, h);

      // Apply pending camera preset smoothly onto FX Lab's live camera object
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
