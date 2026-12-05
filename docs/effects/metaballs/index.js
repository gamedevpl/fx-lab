// Evolution of Metaballs & Implicit Surfaces (1982–2026) — multi-pass WebGL2 renderer:
//   Pass 1  : Studio laboratory plinth, brass lava-lamp base/cap & 16-bit depth (STUDIO_FS)
//   Pass 2A : Real rasterized 3D cube-lattice isosurface mesh (Stage 3 flat & Stage 5 analytic -∇F)
//   Pass 2B : Independent 2D projected circles + separable Gaussian blur (Era 7 2015 Gooey)
//   Pass 2C : Unified 8-era implicit raycast / SDF smin / 2D LUT / glass & lava composite (METABALL_FS)
//   Pass 3  : Quarter-res separable HDR bloom (BLUR_FS) + ACES filmic output (FINAL_FS)

import {
  clamp, cameraBasisFromOrbit, makeLookAt, makePerspective,
  FULL_VS, linkPrograms, makeTex2D, hdrFormat,
} from "../../src/gl-utils.js";
import {
  BLOB_COUNT, CHAMBER_R, CHAMBER_Y0, CHAMBER_Y1,
  MC_STRIDE_BYTES, DEMO_W, DEMO_H, createMetaballSim,
} from "./simulation.js";
import {
  STUDIO_FS, MC_VS, MC_FS, GOOEY_SHAPES_FS, METABALL_FS, BLUR_FS, FINAL_FS,
} from "./shaders.js";

function mulMat4(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function createMetaballsEffect(gl) {
  let activeFmt = hdrFormat(gl);
  const [progStudio, progMc, progGooey, progMeta, progBlur, progFinal] = linkPrograms(gl, [
    [FULL_VS, STUDIO_FS],
    [MC_VS, MC_FS],
    [FULL_VS, GOOEY_SHAPES_FS],
    [FULL_VS, METABALL_FS],
    [FULL_VS, BLUR_FS],
    [FULL_VS, FINAL_FS],
  ]);

  const uLoc = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));
  const studioU = uLoc(progStudio, ["uCamPos","uCamFwd","uCamRight","uCamUp","uTanHalfFov","uAspect","uTime","uGlowMode"]);
  const mcU = uLoc(progMc, ["uView","uProj","uCamPos","uRes","uStudioDepth","uLeftMode","uRightMode","uSplitEnabled","uSplitPos","uWireframe"]);
  const gooeyU = uLoc(progGooey, ["uBlobs[0]","uViewProj","uAspect"]);
  const metaU = uLoc(progMeta, [
    "uStudioColor","uStudioDepth","uMeshColor","uDemoTex","uGooeyTex",
    "uBlobs[0]","uBlobVels[0]","uCamPos","uCamFwd","uCamRight","uCamUp",
    "uTanHalfFov","uAspect","uTime",
    "uLeftStage","uRightStage","uSplitEnabled","uSplitPos","uSplitMode","uActionFlag",
  ]);
  const blurU = uLoc(progBlur, ["uTex","uDir"]);
  const finalU = uLoc(progFinal, ["uHdr","uBloom"]);

  const vaoFull = gl.createVertexArray();
  const sim = createMetaballSim();

  // Dynamic Marching Cubes VAO + VBO
  const mcBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, mcBuf);
  gl.bufferData(gl.ARRAY_BUFFER, 42000 * MC_STRIDE_BYTES, gl.DYNAMIC_DRAW);
  const mcVao = gl.createVertexArray();
  gl.bindVertexArray(mcVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, mcBuf);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, MC_STRIDE_BYTES, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, MC_STRIDE_BYTES, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, MC_STRIDE_BYTES, 24);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, MC_STRIDE_BYTES, 36);
  gl.bindVertexArray(null);

  // 2D Demoscene lookup-table field texture (112x128 NEAREST for authentic crisp retro 1995 look)
  const demoTex = makeTex2D(gl, DEMO_W, DEMO_H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);

  let bufW = 0, bufH = 0, bw = 0, bh = 0, gw = 0, gh = 0;
  let texStudio = null, texStudioDepth = null, fboStudio = null;
  let texMesh = null, rbMeshDepth = null, fboMesh = null;
  let texGooeyA = null, texGooeyB = null, fboGooeyA = null, fboGooeyB = null;
  let texHdr = null, texBloom = null, fboMeta = null;
  let texBlurA = null, texBlurB = null, fboBlurA = null, fboBlurB = null;

  function freeTargets() {
    for (const t of [texStudio, texStudioDepth, texMesh, texGooeyA, texGooeyB, texHdr, texBloom, texBlurA, texBlurB]) {
      if (t) gl.deleteTexture(t);
    }
    texStudio = texStudioDepth = texMesh = texGooeyA = texGooeyB = texHdr = texBloom = texBlurA = texBlurB = null;
    if (rbMeshDepth) { gl.deleteRenderbuffer(rbMeshDepth); rbMeshDepth = null; }
    for (const f of [fboStudio, fboMesh, fboGooeyA, fboGooeyB, fboMeta, fboBlurA, fboBlurB]) {
      if (f) gl.deleteFramebuffer(f);
    }
    fboStudio = fboMesh = fboGooeyA = fboGooeyB = fboMeta = fboBlurA = fboBlurB = null;
    bufW = 0; bufH = 0;
  }

  function buildTargets(w, h, f) {
    freeTargets();
    bufW = w; bufH = h;
    bw = Math.max(64, w >> 2);
    bh = Math.max(64, h >> 2);
    gw = Math.max(128, w >> 1);
    gh = Math.max(128, h >> 1);

    // 1. Studio pedestal/cap + 16-bit depth
    texStudio = makeTex2D(gl, w, h, f.internalFmt, f.fmt, f.type, gl.LINEAR);
    texStudioDepth = makeTex2D(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    fboStudio = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboStudio);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texStudio, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, texStudioDepth, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const okStudio = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    // 2A. Rasterized Marching Tetrahedra mesh FBO (with hardware depth buffer)
    texMesh = makeTex2D(gl, w, h, f.internalFmt, f.fmt, f.type, gl.LINEAR);
    rbMeshDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rbMeshDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    fboMesh = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboMesh);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texMesh, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rbMeshDepth);
    const okMesh = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    // 2B. Half-res 2D Gooey blur FBO pair (genuine Gaussian blur -> alpha threshold)
    texGooeyA = makeTex2D(gl, gw, gh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    texGooeyB = makeTex2D(gl, gw, gh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    fboGooeyA = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboGooeyA);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texGooeyA, 0);
    fboGooeyB = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboGooeyB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texGooeyB, 0);

    // 2C. Full-res HDR + Bloom MRT
    texHdr = makeTex2D(gl, w, h, f.internalFmt, f.fmt, f.type, gl.LINEAR);
    texBloom = makeTex2D(gl, w, h, f.internalFmt, f.fmt, f.type, gl.LINEAR);
    fboMeta = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboMeta);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texHdr, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, texBloom, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const okMeta = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    // 3. Quarter-res bloom blur ping-pong
    texBlurA = makeTex2D(gl, bw, bh, f.internalFmt, f.fmt, f.type, gl.LINEAR);
    texBlurB = makeTex2D(gl, bw, bh, f.internalFmt, f.fmt, f.type, gl.LINEAR);
    fboBlurA = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboBlurA);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texBlurA, 0);
    const okBlurA = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    fboBlurB = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboBlurB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texBlurB, 0);
    const okBlurB = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return okStudio && okMesh && okMeta && okBlurA && okBlurB;
  }

  function allocTargets(w, h) {
    if (w === bufW && h === bufH) return;
    if (!buildTargets(w, h, activeFmt) && activeFmt.internalFmt !== gl.RGBA8) {
      // Safe fallback to RGBA8 if float/half-float MRT FBOs are unsupported on this driver
      activeFmt = { internalFmt: gl.RGBA8, fmt: gl.RGBA, type: gl.UNSIGNED_BYTE };
      buildTargets(w, h, activeFmt);
    }
  }

  // Per-era contextual action toggles
  const toggles = {
    slices: false,  // Era 1 (1982): molecular elevation contours
    shells: false,  // Era 2 (1985): finite-radius influence cutoff spheres R
    voxels: false,  // Era 3 (1987): Marching Cubes voxel lattice + wireframe
    palette: false, // Era 4 (1995): Chrome env-map vs retro plasma palette
    wire: false,    // Stage 5 (-∇F): reveal coarse triangles under smooth chrome
    carve: false,   // Era 6 (2013): Dreams-style smooth CSG cutter
    blur: false,    // Era 7 (2015): extra-wide gooey bridge blur radius
    mercury: false, // Era 8 (2026): Molten Lava vs Liquid Mercury
  };

  let lastUploadedMcTime = -999;
  let mcVertCount = 0;
  let draggingBlob = false;
  let dragStart = null;
  let dragMovedDist = 0;

  // Raycast NDC point onto vertical camera-facing plane inside the glass chamber
  function rayToChamber(ndcX, ndcY, w, h, cam) {
    const aspect = w / Math.max(1, h);
    const portraitScale = aspect < 0.95 ? clamp(1.06 / Math.max(aspect, 0.54), 1.0, 1.56) : 1.0;
    const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist * portraitScale, cam.lookY);
    const tanHalfFov = Math.tan(((cam.fovDeg * Math.PI) / 180) * 0.5);
    const rx = basis.fwd[0] + ndcX * aspect * tanHalfFov * basis.right[0] + ndcY * tanHalfFov * basis.up[0];
    const ry = basis.fwd[1] + ndcX * aspect * tanHalfFov * basis.right[1] + ndcY * tanHalfFov * basis.up[1];
    const rz = basis.fwd[2] + ndcX * aspect * tanHalfFov * basis.right[2] + ndcY * tanHalfFov * basis.up[2];
    const rLen = Math.hypot(rx, ry, rz) || 1;
    const dx = rx / rLen, dy = ry / rLen, dz = rz / rLen;

    const denom = dx * basis.fwd[0] + dy * basis.fwd[1] + dz * basis.fwd[2];
    if (Math.abs(denom) < 1e-4) return null;
    const t = ((0 - basis.pos[0]) * basis.fwd[0] + (0.06 - basis.pos[1]) * basis.fwd[1] + (0 - basis.pos[2]) * basis.fwd[2]) / denom;
    if (t <= 0) return null;
    const wx = basis.pos[0] + dx * t;
    const wy = basis.pos[1] + dy * t;
    const wz = basis.pos[2] + dz * t;
    const inside = Math.hypot(wx, wz) < CHAMBER_R * 1.12 && wy > CHAMBER_Y0 - 0.08 && wy < CHAMBER_Y1 + 0.08;
    return { wx, wy, wz, inside };
  }

  return {
    id: "metaballs",
    maxPixels: 950000,
    defaultCamera: {
      yaw: 0.32,
      pitch: 0.20,
      dist: 5.55,
      lookY: 0.06,
      fovDeg: 38,
      minDist: 3.2,
      maxDist: 9.8,
      minPitch: -0.25,
      maxPitch: 1.05,
      autoOrbitSpeed: 0.07,
    },

    enterStep(_stepIdx) {
      // Nothing destructive; keep blob physics flowing smoothly across all 8 eras!
    },

    onReset() {
      sim.reset();
      for (const k of Object.keys(toggles)) toggles[k] = false;
      draggingBlob = false;
      dragStart = null;
      lastUploadedMcTime = -999;
      mcVertCount = 0;
    },

    reset() {
      this.onReset();
    },

    dispose() {
      freeTargets();
      if (demoTex) gl.deleteTexture(demoTex);
      if (mcBuf) gl.deleteBuffer(mcBuf);
      if (mcVao) gl.deleteVertexArray(mcVao);
      if (vaoFull) gl.deleteVertexArray(vaoFull);
      for (const p of [progStudio, progMc, progGooey, progMeta, progBlur, progFinal]) {
        if (p) gl.deleteProgram(p);
      }
    },

    triggerAction(actionId) {
      if (actionId in toggles) {
        toggles[actionId] = !toggles[actionId];
      }
    },

    isActionActive(actionId) {
      return !!toggles[actionId];
    },

    onPointerDown(ndcX, ndcY, w, h, _step, cam) {
      const hit = rayToChamber(ndcX, ndcY, w, h, cam);
      if (hit && hit.inside) {
        draggingBlob = true;
        dragStart = { x: hit.wx, y: hit.wy, z: hit.wz };
        dragMovedDist = 0;
        sim.setAttractor(true, hit.wx, hit.wy, hit.wz);
        return true;
      }
      return false;
    },

    onPointerMove(ndcX, ndcY, w, h, _step, cam) {
      if (!draggingBlob) return false;
      const hit = rayToChamber(ndcX, ndcY, w, h, cam);
      if (hit) {
        if (dragStart) {
          dragMovedDist = Math.max(dragMovedDist, Math.hypot(hit.wx - dragStart.x, hit.wy - dragStart.y, hit.wz - dragStart.z));
        }
        sim.setAttractor(true, hit.wx, hit.wy, hit.wz);
      }
      return true;
    },

    onPointerUp() {
      if (draggingBlob) {
        draggingBlob = false;
        if (dragStart && dragMovedDist < 0.14) {
          sim.triggerPulse(dragStart.x, dragStart.y, dragStart.z);
        }
        dragStart = null;
        sim.setAttractor(false, 0, 0, 0);
        return true;
      }
      return false;
    },

    onCanvasClick(ndcX, ndcY, w, h, _step, cam) {
      const hit = rayToChamber(ndcX, ndcY, w, h, cam);
      if (hit && hit.inside) {
        sim.triggerPulse(hit.wx, hit.wy, hit.wz);
        return true;
      }
      return false;
    },

    update(dt, paused) {
      if (paused) return;
      sim.step(dt);
    },

    getTechBadge(stepIdx) {
      const tags = [
        "EXP(−a·r²) · BLINN 1982",
        "WYVILL (1−r²/R²)³ · FINITE R",
        "22×28×22 · 6-TET MESH",
        "112×128 2D LUT · ENV-MAP",
        "SAME MESH · ANALYTIC −∇F",
        "SDF RAYMARCH · SMIN + CSG",
        "2D GAUSS BLUR · ALPHA CUT",
        "REFRACTIVE LAVA · HDR BLOOM",
      ];
      return tags[stepIdx] || tags[0];
    },

    render(w, h, step, split, cam) {
      allocTargets(w, h);
      const aspect = w / Math.max(1, h);
      const portraitScale = aspect < 0.95 ? clamp(1.06 / Math.max(aspect, 0.54), 1.0, 1.56) : 1.0;
      const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist * portraitScale, cam.lookY);
      const fovRad = (cam.fovDeg * Math.PI) / 180;
      const tanHalfFov = Math.tan(fovRad * 0.5);

      const sL = split.enabled ? step.compareLeft : step.stage;
      const sR = split.enabled ? step.compareRight : step.stage;
      const splitMode = split.enabled ? (step.splitMode || 0) : 0;

      const { posBuf, velBuf } = sim.packUniforms();
      const glowMode = ((sL === 7 || sR === 7) && !toggles.mercury) ? 1.0 : 0.0;

      // Active per-era action flag
      const actionMap = [
        toggles.slices, toggles.shells, toggles.voxels, toggles.palette,
        toggles.wire, toggles.carve, toggles.blur, toggles.mercury,
      ];
      const actionFlag = actionMap[step.stage] ? 1.0 : 0.0;

      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);

      // ---- PASS 1: STUDIO PEDESTAL, BRASS CAP/BASE & 16-BIT DEPTH ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboStudio);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(progStudio);
      gl.uniform3fv(studioU.uCamPos, basis.pos);
      gl.uniform3fv(studioU.uCamFwd, basis.fwd);
      gl.uniform3fv(studioU.uCamRight, basis.right);
      gl.uniform3fv(studioU.uCamUp, basis.up);
      gl.uniform1f(studioU.uTanHalfFov, tanHalfFov);
      gl.uniform1f(studioU.uAspect, aspect);
      gl.uniform1f(studioU.uTime, sim.time);
      gl.uniform1f(studioU.uGlowMode, glowMode);
      gl.bindVertexArray(vaoFull);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // ---- PASS 2A: RASTERIZED CUBE-LATTICE ISOSURFACE MESH (ERA 3 & ERA 5, CAPPED AT 30 HZ) ----
      const needMesh = (sL === 2 || sR === 2 || sL === 4 || sR === 4);
      if (needMesh) {
        const meshInterval = step.fullRateMesh ? 1e-5 : (1 / 30) - 1e-4;
        if (Math.abs(sim.time - lastUploadedMcTime) >= meshInterval || mcVertCount === 0) {
          const mc = sim.extractIsosurface(0.54);
          mcVertCount = mc.vertexCount;
          lastUploadedMcTime = sim.time;
          gl.bindBuffer(gl.ARRAY_BUFFER, mcBuf);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, mc.data);
        }
        const view = makeLookAt(basis.pos, [0, cam.lookY, 0], [0, 1, 0]);
        const proj = makePerspective(fovRad, aspect, 0.1, 40.0);
        const leftMode = (sL === 4) ? 1 : 0;
        const rightMode = (sR === 4) ? 1 : 0;
        const meshWire = (step.stage === 2 ? toggles.voxels : toggles.wire) ? 1.0 : 0.0;

        gl.bindFramebuffer(gl.FRAMEBUFFER, fboMesh);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clearDepth(1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.useProgram(progMc);
        gl.uniformMatrix4fv(mcU.uView, false, view);
        gl.uniformMatrix4fv(mcU.uProj, false, proj);
        gl.uniform3fv(mcU.uCamPos, basis.pos);
        gl.uniform2f(mcU.uRes, w, h);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texStudioDepth);
        gl.uniform1i(mcU.uStudioDepth, 0);
        gl.uniform1i(mcU.uLeftMode, leftMode);
        gl.uniform1i(mcU.uRightMode, rightMode);
        gl.uniform1f(mcU.uSplitEnabled, split.enabled ? 1.0 : 0.0);
        gl.uniform1f(mcU.uSplitPos, split.pos);
        gl.uniform1f(mcU.uWireframe, meshWire);
        gl.bindVertexArray(mcVao);
        if (mcVertCount > 0) gl.drawArrays(gl.TRIANGLES, 0, mcVertCount);
        gl.disable(gl.DEPTH_TEST);
      }

      // ---- PASS 2B: 1995-97 DEMOSCENE 2D LUT UPLOAD (ERA 4) ----
      if (sL === 3 || sR === 3) {
        const px = sim.packDemosceneField(basis.right, basis.up);
        gl.bindTexture(gl.TEXTURE_2D, demoTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, DEMO_W, DEMO_H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }

      // ---- PASS 2C: 2015 2D GOOEY SHAPES + GENUINE SEPARABLE GAUSSIAN BLUR (ERA 7) ----
      if (sL === 6 || sR === 6) {
        const view = makeLookAt(basis.pos, [0, cam.lookY, 0], [0, 1, 0]);
        const proj = makePerspective(fovRad, aspect, 0.1, 40.0);
        const vp = mulMat4(proj, view);

        gl.bindFramebuffer(gl.FRAMEBUFFER, fboGooeyA);
        gl.viewport(0, 0, gw, gh);
        gl.useProgram(progGooey);
        gl.uniform4fv(gooeyU["uBlobs[0]"], posBuf);
        gl.uniformMatrix4fv(gooeyU.uViewProj, false, vp);
        gl.uniform1f(gooeyU.uAspect, aspect);
        gl.bindVertexArray(vaoFull);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Run 2 wide separable Gaussian blur passes so adjacent 2D blobs melt smoothly!
        const radScale = toggles.blur ? 2.15 : 1.15;
        gl.useProgram(progBlur);
        gl.uniform1i(blurU.uTex, 0);
        for (let pass = 0; pass < 2; pass++) {
          const stepPx = (pass === 0 ? 1.6 : 2.9) * radScale;
          gl.bindFramebuffer(gl.FRAMEBUFFER, fboGooeyB);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texGooeyA);
          gl.uniform2f(blurU.uDir, stepPx / gw, 0.0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, fboGooeyA);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texGooeyB);
          gl.uniform2f(blurU.uDir, 0.0, stepPx / gh);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }

      // ---- PASS 2D: UNIFIED 8-ERA IMPLICIT / GLASS COMPOSITE -> HDR + BLOOM ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboMeta);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progMeta);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texStudio);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texStudioDepth);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texMesh);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, demoTex);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, texGooeyA);
      gl.uniform1i(metaU.uStudioColor, 0);
      gl.uniform1i(metaU.uStudioDepth, 1);
      gl.uniform1i(metaU.uMeshColor, 2);
      gl.uniform1i(metaU.uDemoTex, 3);
      gl.uniform1i(metaU.uGooeyTex, 4);
      gl.uniform4fv(metaU["uBlobs[0]"], posBuf);
      gl.uniform4fv(metaU["uBlobVels[0]"], velBuf);
      gl.uniform3fv(metaU.uCamPos, basis.pos);
      gl.uniform3fv(metaU.uCamFwd, basis.fwd);
      gl.uniform3fv(metaU.uCamRight, basis.right);
      gl.uniform3fv(metaU.uCamUp, basis.up);
      gl.uniform1f(metaU.uTanHalfFov, tanHalfFov);
      gl.uniform1f(metaU.uAspect, aspect);
      gl.uniform1f(metaU.uTime, sim.time);
      gl.uniform1i(metaU.uLeftStage, sL);
      gl.uniform1i(metaU.uRightStage, sR);
      gl.uniform1f(metaU.uSplitEnabled, split.enabled ? 1.0 : 0.0);
      gl.uniform1f(metaU.uSplitPos, split.pos);
      gl.uniform1i(metaU.uSplitMode, splitMode);
      gl.uniform1f(metaU.uActionFlag, actionFlag);
      gl.bindVertexArray(vaoFull);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // ---- PASS 3: QUARTER-RES SEPARABLE HDR BLOOM ----
      gl.viewport(0, 0, bw, bh);
      gl.useProgram(progBlur);
      gl.uniform1i(blurU.uTex, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fboBlurA);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texBloom);
      gl.uniform2f(blurU.uDir, 1.5 / bw, 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fboBlurB);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texBlurA);
      gl.uniform2f(blurU.uDir, 0.0, 1.5 / bh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fboBlurA);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texBlurB);
      gl.uniform2f(blurU.uDir, 2.8 / bw, 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fboBlurB);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texBlurA);
      gl.uniform2f(blurU.uDir, 0.0, 2.8 / bh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // ---- PASS 4: ACES FILMIC COMPOSITE TO SCREEN ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progFinal);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texHdr);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texBlurB);
      gl.uniform1i(finalU.uHdr, 0);
      gl.uniform1i(finalU.uBloom, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
