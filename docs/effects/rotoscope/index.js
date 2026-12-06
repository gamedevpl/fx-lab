// FX Lab #38: Rotoscoping & Long-Exposure Motion Study (Prince of Persia, 1989)
// Full-bleed WebGL2 nearest-neighbor viewport wrapping the unified 2D chronophotography studio.

import { FULL_VS, linkPrograms } from "../../src/gl-utils.js";
import { createRotoscopeRenderer } from "./renderer.js?v=25";

const BLIT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
void main() {
  outColor = texture(uTex, vec2(vUv.x, 1.0 - vUv.y));
}
`;

export function createRotoscopeEffect(gl) {
  const [progBlit] = linkPrograms(gl, [[FULL_VS, BLIT_FS]]);
  const uTex = gl.getUniformLocation(progBlit, "uTex");
  const vaoEmpty = gl.createVertexArray();

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const canvas2d = document.createElement("canvas");
  canvas2d.width = 1280;
  canvas2d.height = 720;
  const ctx2d = canvas2d.getContext("2d");
  const renderer = createRotoscopeRenderer();

  let simTime = 0;
  let traceClock = 0;
  let jumpClock = 0;
  let showCurves = true;
  let onionOnly = true;
  let slowMo = false;
  let stickyOffsetNorm = -0.075;
  let stickyDragging = false;
  let dragLastNdcX = 0;
  let dragMovedNorm = 0;
  let lastSplitEnabled = true;

  function ensureSize(w, h) {
    if (canvas2d.width !== w || canvas2d.height !== h) {
      canvas2d.width = w;
      canvas2d.height = h;
    }
  }

  function measureLayout(w, h) {
    const portrait = h > w * 1.15;
    const hudHidden = document.body.classList.contains("no-hud");
    let safeLeft = 0;
    if (!portrait && !hudHidden) {
      const card = document.getElementById("card");
      if (card && !card.classList.contains("is-collapsed")) {
        const cr = card.getBoundingClientRect();
        const winW = Math.max(1, window.innerWidth);
        if (cr.width > 120 && cr.height > 140) {
          safeLeft = Math.round((cr.right / winW) * w);
        }
      }
    }
    return { portrait, hudHidden, safeLeft };
  }

  function syncCanvasCursor(isSticky) {
    const c = document.getElementById("c");
    if (c) c.style.cursor = isSticky ? "ew-resize" : "";
  }

  return {
    id: "rotoscope",
    maxPixels: 1400000,
    disableDblClickReset: true,
    defaultCamera: {
      yaw: 0, pitch: 0, dist: 5, lookY: 0, fovDeg: 45,
      minDist: 5, maxDist: 5, minPitch: 0, maxPitch: 0, autoOrbitSpeed: 0,
    },
    enterStep(stepIdx) {
      stickyDragging = false;
      if (stepIdx === 1) traceClock = 0;
      if (stepIdx === 3) jumpClock = 0;
      syncCanvasCursor(stepIdx === 3 && lastSplitEnabled);
    },
    onReset() {
      simTime = 0;
      traceClock = 0;
      jumpClock = 0;
      showCurves = true;
      onionOnly = true;
      slowMo = false;
      stickyOffsetNorm = -0.075;
      stickyDragging = false;
    },
    triggerAction(actionId) {
      if (actionId === "curves") showCurves = !showCurves;
      else if (actionId === "onion") onionOnly = !onionOnly;
      else if (actionId === "slowmo") slowMo = !slowMo;
      else if (actionId === "rejump") jumpClock = 0;
    },
    isActionActive(actionId) {
      if (actionId === "curves") return showCurves;
      if (actionId === "onion") return onionOnly;
      if (actionId === "slowmo") return slowMo;
      return false;
    },
    getStickySplitPos(w, h, step, split) {
      lastSplitEnabled = !!split?.enabled;
      const active = !!(step && step.stage === 3 && split && split.enabled);
      syncCanvasCursor(active);
      if (!active) return null;
      const layout = measureLayout(w, h);
      const charNorm = renderer.getJumpCharXNorm(w, h, {
        ...layout,
        jumpProgress: (jumpClock % 3.6) / 3.6,
      });
      return Math.max(0.08, Math.min(0.92, charNorm + stickyOffsetNorm));
    },
    adjustStickySplit(deltaNorm, step, split) {
      if (!step || step.stage !== 3 || !split || !split.enabled) return false;
      stickyOffsetNorm = Math.max(-0.35, Math.min(0.35, stickyOffsetNorm + deltaNorm));
      return true;
    },
    setStickyDragging(active) {
      stickyDragging = !!active;
    },
    onPointerDown(ndcX, _ndcY, _w, _h, step) {
      if (!step || step.stage !== 3 || !lastSplitEnabled) return false;
      dragLastNdcX = ndcX;
      dragMovedNorm = 0;
      stickyDragging = true;
      return true;
    },
    onPointerMove(ndcX, _ndcY, _w, _h, step) {
      if (!stickyDragging || !step || step.stage !== 3) return;
      const dNorm = (ndcX - dragLastNdcX) * 0.5;
      dragLastNdcX = ndcX;
      dragMovedNorm += Math.abs(dNorm);
      stickyOffsetNorm = Math.max(-0.35, Math.min(0.35, stickyOffsetNorm + dNorm));
    },
    onPointerUp() {
      const wasClick = stickyDragging && dragMovedNorm < 0.005;
      stickyDragging = false;
      if (wasClick) jumpClock = 0;
    },
    onCanvasClick() {
      jumpClock = 0;
    },
    getTechBadge(stepIdx) {
      return [
        "1989 · LONG EXPOSURE",
        slowMo ? "1989 · LIVE ROTOSCOPE (0.35×)" : "1989 · LIVE VIDEO → 46px",
        onionOnly ? "1989 · 8-FRAME ONION SKIN" : "1989 · 8-FRAME SPRINT",
        slowMo ? "1989 · STICKY SPLIT JUMP (0.35×)" : "1989 · 11-FRAME STICKY JUMP",
      ][stepIdx] || "CANVAS2D + WEBGL2";
    },
    resize(w, h) {
      ensureSize(w, h);
    },
    update(dt, paused) {
      if (paused) return;
      const mult = slowMo ? 0.35 : 1.0;
      simTime += dt * mult;
      traceClock += dt * mult;
      jumpClock += dt * mult;
    },
    render(w, h, step, split) {
      ensureSize(w, h);
      lastSplitEnabled = !!split?.enabled;
      syncCanvasCursor(!!(step && step.stage === 3 && split && split.enabled));
      const lang = (document.documentElement.lang === "pl") ? "pl" : "en";
      const { portrait, hudHidden, safeLeft } = measureLayout(w, h);
      const wipeX = split.enabled ? Math.round(split.pos * w) : null;

      renderer.render(ctx2d, w, h, {
        mode: step.stage,
        time: simTime,
        tracePhase: (traceClock % 6.8) / 6.8,
        wipeX,
        safeLeft,
        hudHidden,
        showCurves,
        onionOnly,
        stickyDragging,
        jumpProgress: (jumpClock % 3.6) / 3.6,
        portrait,
        lang,
      });

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(progBlit);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);
      gl.uniform1i(uTex, 0);
      gl.bindVertexArray(vaoEmpty);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      syncCanvasCursor(false);
      if (progBlit) gl.deleteProgram(progBlit);
      if (tex) gl.deleteTexture(tex);
      if (vaoEmpty) gl.deleteVertexArray(vaoEmpty);
    },
  };
}
