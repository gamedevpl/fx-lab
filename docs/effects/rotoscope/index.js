// FX Lab #38: Rotoscoping & Long-Exposure Motion Study (Prince of Persia, 1989)
// Wraps the crisp 2D chronophotography / pixel-art rotoscope renderer inside FX Lab's WebGL2 viewport!

import { FULL_VS, linkPrograms } from "../../src/gl-utils.js";
import { createRotoscopeRenderer } from "./renderer.js";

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

  function ensureSize(w, h) {
    if (canvas2d.width !== w || canvas2d.height !== h) {
      canvas2d.width = w;
      canvas2d.height = h;
    }
  }

  return {
    id: "rotoscope",
    maxPixels: 1400000,
    defaultCamera: {
      yaw: 0, pitch: 0, dist: 5, lookY: 0, fovDeg: 45,
      minDist: 5, maxDist: 5, minPitch: 0, maxPitch: 0, autoOrbitSpeed: 0,
    },
    enterStep(stepIdx) {
      if (stepIdx === 1) traceClock = 0;
      if (stepIdx === 3) jumpClock = 0;
    },
    onReset() {
      simTime = 0;
      traceClock = 0;
      jumpClock = 0;
      showCurves = true;
      onionOnly = true;
      slowMo = false;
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
    onCanvasClick() {
      // Restart the 11-frame running jump on click (or nudge tracing step!)
      jumpClock = 0;
    },
    getTechBadge(stepIdx) {
      return [
        "1989 · LONG EXPOSURE SPLIT",
        slowMo ? "1989 · LIVE ROTOSCOPE (0.35×)" : "1989 · LIVE VIDEO → 46px",
        onionOnly ? "1989 · 8-FRAME ONION SKIN" : "1989 · 8-FRAME LONG EXPOSURE",
        slowMo ? "1989 · 11-FRAME JUMP (0.35×)" : "1989 · 11-FRAME RUNNING JUMP",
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
      const lang = (document.documentElement.lang === "pl") ? "pl" : "en";
      const portrait = h > w * 1.15;
      const mode = step.stage;

      // On desktop when the bottom-left info card is expanded, frame the chronophotography stage
      // cleanly in the unobstructed right viewport so every sprite, curve, and jump arc stays 100% visible!
      let stageRect = null;
      if (!portrait && !document.body.classList.contains("no-hud")) {
        const card = document.getElementById("card");
        if (card && !card.classList.contains("is-collapsed")) {
          const cr = card.getBoundingClientRect();
          const winW = Math.max(1, window.innerWidth);
          const winH = Math.max(1, window.innerHeight);
          const padL = Math.round((cr.right / winW) * w) + Math.round(w * 0.015);
          if (cr.width > 120 && cr.height > 140 && w - padL >= 360) {
            const topPad = Math.round((56 / winH) * h);
            const botPad = Math.round((56 / winH) * h);
            stageRect = { x: padL, y: topPad, w: w - padL - Math.round(w * 0.012), h: h - topPad - botPad };
          }
        }
      }

      let splitPos = null;
      if (mode === 0 && split.enabled) {
        if (stageRect) {
          splitPos = Math.max(0.18, Math.min(0.82, (split.pos * w - stageRect.x) / stageRect.w));
        } else {
          splitPos = split.pos;
        }
      } else if (mode === 0) {
        splitPos = 0.50;
      }

      renderer.render(ctx2d, w, h, {
        mode,
        time: simTime,
        tracePhase: (traceClock % 7.2) / 7.2,
        splitPos,
        stageRect,
        showCurves,
        showTrails: true,
        onionOnly,
        jumpProgress: (jumpClock % 4.6) / 4.6,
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
      if (progBlit) gl.deleteProgram(progBlit);
      if (tex) gl.deleteTexture(tex);
      if (vaoEmpty) gl.deleteVertexArray(vaoEmpty);
    },
  };
}
