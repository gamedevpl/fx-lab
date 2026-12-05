// Borderlands Graphic-Novel Shader Breakdown — WebGL2 MRT + Inverted Hull + Variable-Weight Sobel renderer.
// Original 3D Wasteland Outpost diorama (yellow armored gatehouse, crimson desert buggy, spinning 3-blade
// scrap wind turbine, steel lattice power pylons & cables, boulders & distant canyon spires).
//
// 4 Progressive Breakdown Stages:
//   0: Smooth 3D Baseline (Left) vs Flat Cel Shading (Right)
//   1: Authentic Geometric Inverted Hull (gl.cullFace(gl.FRONT)) + blazing RED "Show Hull" toggle
//   2: Variable-Weight Depth + Normal 3x3 Sobel Edge Filter (distance-attenuated in desert haze)
//   3: Full Borderlands Graphic-Novel Look — Modeled 3D volume + surface-anchored hand-inked hatching,
//      Voronoi rock fractures, riveted armor seams & Sobel ink outlines!

import {
  clamp, norm3, cameraBasisFromOrbit, makeLookAt, makePerspective,
  FULL_VS, linkPrograms, makeTex2D, hdrFormat,
} from "../../src/gl-utils.js";
import { buildWastelandDiorama } from "./scene.js";
import {
  SKY_FS, SHADOW_VS, SHADOW_FS, SCENE_VS, SCENE_FS,
  HULL_VS, HULL_FS, FINAL_FS,
} from "./shaders.js";

function mulMat4(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const c4 = col * 4;
    for (let row = 0; row < 4; row++) {
      out[c4 + row] =
        a[row] * b[c4] +
        a[4 + row] * b[c4 + 1] +
        a[8 + row] * b[c4 + 2] +
        a[12 + row] * b[c4 + 3];
    }
  }
  return out;
}

function makeOrtho(l, r, b, t, n, f) {
  return new Float32Array([
    2 / (r - l), 0, 0, 0,
    0, 2 / (t - b), 0, 0,
    0, 0, -2 / (f - n), 0,
    -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1,
  ]);
}

export function createBorderlandsEffect(gl) {
  const fmt = hdrFormat(gl);
  const [
    progSky, progShadow, progScene, progHull, progFinal,
  ] = linkPrograms(gl, [
    [FULL_VS, SKY_FS],
    [SHADOW_VS, SHADOW_FS],
    [SCENE_VS, SCENE_FS],
    [HULL_VS, HULL_FS],
    [FULL_VS, FINAL_FS],
  ]);

  const uLoc = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));
  const uSky = uLoc(progSky, ["uCamRight", "uCamUp", "uCamFwd", "uTanHalfFov", "uAspect", "uLightDir", "uTime", "uStage", "uSolidLeft"]);
  const uShad = uLoc(progShadow, ["uLightVP", "uAnimTime"]);
  const uScene = uLoc(progScene, ["uViewProj", "uLightVP", "uCamPos", "uAnimTime", "uShadowMap", "uLightDir", "uStage", "uSolidLeft", "uHatchOn"]);
  const uHull = uLoc(progHull, ["uViewProj", "uCamPos", "uAnimTime", "uHullScale", "uShowHull"]);
  const uFinal = uLoc(progFinal, ["uColor", "uNormDepth", "uAux", "uTexel", "uRes", "uTime", "uStageLeft", "uStageRight", "uSplitX", "uSolidLeft", "uSobelOn"]);

  const vaoEmpty = gl.createVertexArray();

  // Build Wasteland Outpost diorama geometry once
  const mesh = buildWastelandDiorama();
  const vaoMesh = gl.createVertexArray();
  gl.bindVertexArray(vaoMesh);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
  const stride = 18 * 4;
  // pos(3), norm(3), hullNorm(3), uv(2), color(3), meta(4)
  for (const [loc, sz, off] of [
    [0, 3, 0], [1, 3, 3], [2, 3, 6], [3, 2, 9], [4, 3, 11], [5, 4, 14],
  ]) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, stride, off * 4);
  }
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  // 2048x2048 Depth Shadow Map FBO
  const SH_SIZE = 2048;
  const texShadow = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texShadow);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SH_SIZE, SH_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fboShadow = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fboShadow);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texShadow, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // MRT G-Buffer targets (with RGBA8 fallback if float/half-float MRT isn't supported)
  let bufW = 0, bufH = 0;
  let texColor = null, texNormDepth = null, texAux = null, rboDepth = null, fboGbuf = null;

  function allocTargets(w, h) {
    if (w === bufW && h === bufH) return;
    for (const t of [texColor, texNormDepth, texAux]) if (t) gl.deleteTexture(t);
    if (fboGbuf) gl.deleteFramebuffer(fboGbuf);
    if (rboDepth) gl.deleteRenderbuffer(rboDepth);
    bufW = w; bufH = h;

    texColor     = makeTex2D(gl, w, h, fmt.internalFmt, fmt.fmt, fmt.type, gl.LINEAR);
    texNormDepth = makeTex2D(gl, w, h, fmt.internalFmt, fmt.fmt, fmt.type, gl.NEAREST);
    texAux       = makeTex2D(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    rboDepth     = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rboDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

    fboGbuf = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboGbuf);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texColor, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, texNormDepth, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, texAux, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rboDepth);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);

    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(texColor);
      gl.deleteTexture(texNormDepth);
      texColor     = makeTex2D(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
      texNormDepth = makeTex2D(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texColor, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, texNormDepth, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  let simTime = 0;
  let lightYaw = 0.72, lightPitch = 0.56;
  let targetLightYaw = 0.72, targetLightPitch = 0.56;
  let showHull = false;
  let hatchOn = true;
  let sobelOn = true;

  return {
    id: "borderlands",
    maxPixels: 1100000,
    defaultCamera: {
      yaw: -0.08,
      pitch: 0.09,
      dist: 10.6,
      lookY: 2.35,
      fovDeg: 48,
      minDist: 5.5,
      maxDist: 17.5,
      minPitch: -0.02,
      maxPitch: 0.62,
      autoOrbitSpeed: 0.09,
    },
    enterStep(stepIdx) {
      if (stepIdx !== 1) showHull = false;
    },
    onReset() {
      simTime = 0;
      showHull = false;
      hatchOn = true;
      sobelOn = true;
      targetLightYaw = 0.72;
      targetLightPitch = 0.56;
    },
    triggerAction(actionId) {
      if (actionId === "hull") showHull = !showHull;
      else if (actionId === "hatch") hatchOn = !hatchOn;
      else if (actionId === "sobel") sobelOn = !sobelOn;
    },
    isActionActive(actionId) {
      if (actionId === "hull") return showHull;
      if (actionId === "hatch") return hatchOn;
      if (actionId === "sobel") return sobelOn;
      return false;
    },
    onCanvasClick(ndcX, ndcY) {
      // Aim harsh desert sun across the canyon sky!
      targetLightYaw = clamp(ndcX * 1.85, -1.95, 1.95);
      targetLightPitch = clamp(0.46 + ndcY * 0.48, 0.18, 1.15);
    },
    getTechBadge(stepIdx) {
      return [
        "1 · SMOOTH 3D → FLAT CEL",
        showHull ? "2 · INVERTED HULL (RED SHELL)" : "2 · INVERTED HULL OUTLINE",
        "3 · 3×3 SOBEL DEPTH + NORMAL",
        hatchOn ? "4 · SOBEL + HAND-INKED HATCH" : "4 · SOBEL WITHOUT HATCH",
      ][stepIdx] || "WEBGL2";
    },
    resize(w, h) {
      allocTargets(w, h);
    },
    update(dt, paused) {
      if (paused) return;
      simTime += dt;
      const b = 1.0 - Math.exp(-dt * 7.0);
      lightYaw += (targetLightYaw - lightYaw) * b;
      lightPitch += (targetLightPitch - lightPitch) * b;
    },
    render(w, h, step, split, cam) {
      allocTargets(w, h);
      const aspect = w / Math.max(1, h);
      const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
      const fovRad = (cam.fovDeg * Math.PI) / 180;
      const tanHalfFov = Math.tan(fovRad * 0.5);
      const view = makeLookAt(basis.pos, basis.target, [0, 1, 0]);
      const proj = makePerspective(fovRad, aspect, 0.15, 95.0);
      const viewProj = mulMat4(proj, view);

      const cp = Math.cos(lightPitch);
      const lightDir = norm3(Math.sin(lightYaw) * cp, Math.sin(lightPitch), Math.cos(lightYaw) * cp);
      const lightEye = [lightDir[0] * 18.0, 1.5 + lightDir[1] * 18.0, lightDir[2] * 18.0];
      const lightVP = mulMat4(makeOrtho(-11.5, 11.5, -10.5, 10.5, 2.0, 38.0), makeLookAt(lightEye, [0.4, 1.4, -0.4], [0, 1, 0]));

      const stageLeft = split.enabled ? step.compareLeft : step.stage;
      const stageRight = split.enabled ? step.compareRight : step.stage;
      const splitX = split.enabled ? split.pos : 0.0;
      const splitPx = split.enabled ? clamp(Math.round(splitX * w), 0, w) : 0;
      const solidLeft = split.enabled && !!step.solidSplit ? 1.0 : 0.0;

      // 1. Update 2048x2048 Shadow Map once per frame
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboShadow);
      gl.viewport(0, 0, SH_SIZE, SH_SIZE);
      gl.disable(gl.SCISSOR_TEST);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.clearDepth(1.0);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(progShadow);
      gl.uniformMatrix4fv(uShad.uLightVP, false, lightVP);
      gl.uniform1f(uShad.uAnimTime, simTime);
      gl.bindVertexArray(vaoMesh);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);

      function renderHalf(stage, sx, sw, solidAmt) {
        if (sw <= 0) return;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboGbuf);
        gl.viewport(0, 0, w, h);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(sx, 0, sw, h);
        gl.clearDepth(1.0);
        gl.clear(gl.DEPTH_BUFFER_BIT);

        // Sky backdrop with giant cratered moon
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(progSky);
        gl.uniform3fv(uSky.uCamRight, basis.right);
        gl.uniform3fv(uSky.uCamUp, basis.up);
        gl.uniform3fv(uSky.uCamFwd, basis.fwd);
        gl.uniform1f(uSky.uTanHalfFov, tanHalfFov);
        gl.uniform1f(uSky.uAspect, aspect);
        gl.uniform3fv(uSky.uLightDir, lightDir);
        gl.uniform1f(uSky.uTime, simTime);
        gl.uniform1i(uSky.uStage, stage);
        gl.uniform1f(uSky.uSolidLeft, solidAmt);
        gl.bindVertexArray(vaoEmpty);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Main Wasteland 3D diorama into MRT
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(progScene);
        gl.uniformMatrix4fv(uScene.uViewProj, false, viewProj);
        gl.uniformMatrix4fv(uScene.uLightVP, false, lightVP);
        gl.uniform3fv(uScene.uCamPos, basis.pos);
        gl.uniform1f(uScene.uAnimTime, simTime);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texShadow);
        gl.uniform1i(uScene.uShadowMap, 0);
        gl.uniform3fv(uScene.uLightDir, lightDir);
        gl.uniform1i(uScene.uStage, stage);
        gl.uniform1f(uScene.uSolidLeft, solidAmt);
        gl.uniform1f(uScene.uHatchOn, hatchOn ? 1.0 : 0.0);
        gl.bindVertexArray(vaoMesh);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);

        // Stage 1: AUTHENTIC geometric Inverted Hull back-face extrusion!
        if (stage === 1) {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.FRONT);
          gl.useProgram(progHull);
          gl.uniformMatrix4fv(uHull.uViewProj, false, viewProj);
          gl.uniform3fv(uHull.uCamPos, basis.pos);
          gl.uniform1f(uHull.uAnimTime, simTime);
          gl.uniform1f(uHull.uHullScale, showHull ? 0.056 : 0.036);
          gl.uniform1f(uHull.uShowHull, showHull ? 1.0 : 0.0);
          gl.bindVertexArray(vaoMesh);
          gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
          gl.cullFace(gl.BACK);
          gl.disable(gl.CULL_FACE);
        }
      }

      if (splitPx > 0) renderHalf(stageLeft, 0, splitPx, solidLeft);
      if (splitPx < w) renderHalf(stageRight, splitPx, w - splitPx, 0.0);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(vaoEmpty);

      // Final Variable-Weight Sobel & Desert Dust Composite
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progFinal);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texColor);
      gl.uniform1i(uFinal.uColor, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texNormDepth);
      gl.uniform1i(uFinal.uNormDepth, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texAux);
      gl.uniform1i(uFinal.uAux, 2);
      gl.uniform2f(uFinal.uTexel, 1.0 / w, 1.0 / h);
      gl.uniform2f(uFinal.uRes, w, h);
      gl.uniform1f(uFinal.uTime, simTime);
      gl.uniform1i(uFinal.uStageLeft, stageLeft);
      gl.uniform1i(uFinal.uStageRight, stageRight);
      gl.uniform1f(uFinal.uSplitX, splitX);
      gl.uniform1f(uFinal.uSolidLeft, solidLeft);
      gl.uniform1f(uFinal.uSobelOn, sobelOn ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      for (const p of [progSky, progShadow, progScene, progHull, progFinal]) if (p) gl.deleteProgram(p);
      for (const t of [texShadow, texColor, texNormDepth, texAux]) if (t) gl.deleteTexture(t);
      for (const f of [fboShadow, fboGbuf]) if (f) gl.deleteFramebuffer(f);
      if (rboDepth) gl.deleteRenderbuffer(rboDepth);
      if (vbo) gl.deleteBuffer(vbo);
      if (ibo) gl.deleteBuffer(ibo);
      if (vaoMesh) gl.deleteVertexArray(vaoMesh);
      if (vaoEmpty) gl.deleteVertexArray(vaoEmpty);
    },
  };
}
