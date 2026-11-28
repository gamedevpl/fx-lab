// Evolution of Neon Lights (2002 -> 2026) — Interactive WebGL2 Controller.
// 5 steps in one rain-slicked Vice City night alley:
//   0: Point Light + Glow Sprite (~2002)
//   1: HDR Bloom (~2005-2008)
//   2: Area Light (LTC, ~2016)
//   3: Textured Area Light (GTA VI*)
//   4: Shadowed Volumetrics (GTA VI*)
// Note: GTA VI pipeline is a public estimate (Ben Houston, Digital Foundry); Rockstar hasn't published it.

import { clamp, cameraBasisFromOrbit, FULL_VS, linkPrograms } from "../../src/gl-utils.js";
import { NEON_SCENE_FS, NEON_BLOOM_FS, NEON_COMPOSITE_FS } from "./shaders.js";

function makeFbo(gl, w, h, useFloat) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(
    gl.TEXTURE_2D, 0,
    useFloat ? gl.RGBA16F : gl.RGBA8,
    w, h, 0, gl.RGBA,
    useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    null
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

// Draw the crisp 4-letter "VICE" neon glass tube sign onto an offscreen 512x128 canvas
// and upload it with a full mipmap chain for Heitz 2016 textured LTC area-light sampling.
function drawViceSignCanvas(ctx, w, h, signPower, letterELit, stage) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillRect(0, 0, w, h);

  if (signPower <= 0.01) {
    // Unlit dark glass silhouette
    ctx.strokeStyle = "rgba(40,42,56,0.55)";
    ctx.lineWidth = 10;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    strokeViceLetters(ctx, w, h, [true, true, true, true], null, 1.0);
    return;
  }

  // Per-letter Vice City colors (left = hot magenta/pink, right = electric cyan/turquoise)
  // In Stages 0-2, keep the sign visually colorful too, while the lighting shader uses uniform color;
  // in Stages 3-4, the lighting itself samples this exact mipmapped texture per letter!
  const colors = [
    ["#ff1898", "#ff9ce0"], // V: Hot Magenta
    ["#ff4f78", "#ffb8c8"], // I: Coral-Pink
    ["#18d8ff", "#aef2ff"], // C: Electric Cyan
    ["#00ffbe", "#b8ffea"], // E: Turquoise-Cyan (flickers!)
  ];
  const lit = [true, true, true, letterELit > 0.15];
  const alphas = [1.0, 1.0, 1.0, clamp(letterELit, 0.0, 1.0)];

  // Soft outer tube halo baked into texture (helps mipmap color bleed & direct readability)
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < 4; i++) {
    if (!lit[i]) {
      // Unlit dark glass tube for dark letter 'E' (no bloom!)
      ctx.globalAlpha = 0.22;
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(18, 24, 34, 1.0)";
      ctx.lineWidth = 8;
      strokeSingleLetter(ctx, i, w, h);
      continue;
    }
    const [outerCol, coreCol] = colors[i];
    ctx.globalAlpha = alphas[i] * signPower;
    ctx.shadowColor = outerCol;
    ctx.shadowBlur = 22;
    ctx.strokeStyle = outerCol;
    ctx.lineWidth = 14;
    strokeSingleLetter(ctx, i, w, h);

    ctx.shadowBlur = 8;
    ctx.strokeStyle = outerCol;
    ctx.lineWidth = 9;
    strokeSingleLetter(ctx, i, w, h);

    // Hot white-tinted glass core
    ctx.shadowBlur = 0;
    ctx.strokeStyle = coreCol;
    ctx.lineWidth = 4.2;
    strokeSingleLetter(ctx, i, w, h);
  }

  // Art-Deco double underline bar (magenta left -> cyan right)
  const grad = ctx.createLinearGradient(w * 0.08, 0, w * 0.92, 0);
  grad.addColorStop(0.0, "#ff1898");
  grad.addColorStop(0.45, "#ff4f78");
  grad.addColorStop(0.70, "#18d8ff");
  grad.addColorStop(1.0, letterELit > 0.15 ? "#00ffbe" : "#0b2e36");
  ctx.globalAlpha = signPower * 0.92;
  ctx.shadowColor = "#ff2aa8";
  ctx.shadowBlur = 12;
  ctx.strokeStyle = grad;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(w * 0.09, h * 0.88);
  ctx.lineTo(w * 0.91, h * 0.88);
  ctx.stroke();
  ctx.restore();
}

function strokeSingleLetter(ctx, idx, w, h) {
  const top = h * 0.18;
  const bot = h * 0.76;
  const mid = (top + bot) * 0.5;
  ctx.beginPath();
  if (idx === 0) {
    // V
    ctx.moveTo(w * 0.11, top);
    ctx.lineTo(w * 0.21, bot);
    ctx.lineTo(w * 0.31, top);
  } else if (idx === 1) {
    // I (Art-Deco serifs)
    ctx.moveTo(w * 0.38, top);
    ctx.lineTo(w * 0.48, top);
    ctx.moveTo(w * 0.43, top);
    ctx.lineTo(w * 0.43, bot);
    ctx.moveTo(w * 0.38, bot);
    ctx.lineTo(w * 0.48, bot);
  } else if (idx === 2) {
    // C (rounded neon tube)
    const cx = w * 0.63;
    const rx = w * 0.075;
    const ry = (bot - top) * 0.5;
    ctx.ellipse(cx, mid, rx, ry, 0, -0.78, Math.PI * 2 - 0.78, true);
    ctx.beginPath();
    ctx.ellipse(cx, mid, rx, ry, 0, Math.PI * 0.28, Math.PI * 1.72, false);
  } else {
    // E
    ctx.moveTo(w * 0.89, top);
    ctx.lineTo(w * 0.76, top);
    ctx.lineTo(w * 0.76, bot);
    ctx.lineTo(w * 0.89, bot);
    ctx.moveTo(w * 0.76, mid);
    ctx.lineTo(w * 0.86, mid);
  }
  ctx.stroke();
}

function strokeViceLetters(ctx, w, h, lit) {
  for (let i = 0; i < 4; i++) {
    if (lit[i]) strokeSingleLetter(ctx, i, w, h);
  }
}

export function createNeonEffect(gl) {
  const hasFloat = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  gl.getExtension("OES_texture_float_linear");
  gl.getExtension("OES_texture_half_float_linear");

  const [progScene, progBloom, progComp] = linkPrograms(gl, [
    [FULL_VS, NEON_SCENE_FS],
    [FULL_VS, NEON_BLOOM_FS],
    [FULL_VS, NEON_COMPOSITE_FS],
  ]);

  const uLoc = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));
  const uS = uLoc(progScene, [
    "uCamPos", "uCamRight", "uCamUp", "uCamFwd", "uTanHalfFov", "uAspect", "uTime",
    "uSplitX", "uStageLeft", "uStageRight",
    "uSpriteSize", "uLightRange", "uRoughness", "uSignWidth", "uFogDensity", "uFroxelRes",
    "uSignPower", "uFlickerMask", "uSignTex",
  ]);
  const uB = uLoc(progBloom, ["uSrc", "uTexel", "uDir", "uPrefilter", "uBloomThresh"]);
  const uC = uLoc(progComp, ["uHdrTex", "uBloomTex", "uBloomStrength", "uSplitX", "uStageLeft", "uStageRight"]);
  const vao = gl.createVertexArray();

  // Dynamic mipmapped "VICE" neon sign texture (512x128)
  const signCanvas = document.createElement("canvas");
  signCanvas.width = 512;
  signCanvas.height = 128;
  const signCtx = signCanvas.getContext("2d");
  const signTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, signTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  let lastTexKey = "";
  function updateSignTexture(power, letterELit, stage) {
    const key = `${Math.round(power * 20)}:${Math.round(letterELit * 20)}:${stage}`;
    if (key === lastTexKey) return;
    lastTexKey = key;
    drawViceSignCanvas(signCtx, signCanvas.width, signCanvas.height, power, letterELit, stage);
    gl.bindTexture(gl.TEXTURE_2D, signTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, signCanvas);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  let bufW = 0, bufH = 0;
  let fboHdr = null, fboBloomA = null, fboBloomB = null;
  function allocTargets(w, h) {
    if (w === bufW && h === bufH) return;
    for (const f of [fboHdr, fboBloomA, fboBloomB]) {
      if (f) { gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fbo); }
    }
    bufW = w; bufH = h;
    const bw = Math.max(64, w >> 2), bh = Math.max(64, h >> 2);
    fboHdr = makeFbo(gl, w, h, hasFloat);
    fboBloomA = makeFbo(gl, bw, bh, hasFloat);
    fboBloomB = makeFbo(gl, bw, bh, hasFloat);
  }

  // Interactive effect parameters
  let simTime = 0.0;
  let activeStage = 4;
  let spriteSize = 0.62;
  let lightRange = 6.5;
  let bloomThresh = 1.05;
  let bloomStrength = 0.78;
  let roughness = 0.16;      // 0 = mirror puddle, 1 = dry asphalt
  let signWidth = 1.0;       // 0.55..1.35
  let fogDensity = 1.15;     // 0..2.2
  let froxelRes = 32;        // 8..48 depth slices
  let signOn = true;
  let autoFlicker = true;    // Periodically flickers letter 'E' in Steps 3 & 4
  let manualLetterE = null;  // Director override: null = auto, 0..1 = forced

  // Inline contextual sliders inside #card
  let ctrlEl = null;
  let sliderEls = {};
  let valEls = {};
  let rowEls = {};
  let langBound = false;

  function getLang() {
    return document.documentElement.lang === "pl" ? "pl" : "en";
  }

  function syncControlsUi() {
    if (!ctrlEl) return;
    const pl = getLang() === "pl";
    // Show the 2 most relevant sliders for the current step (exact match to brief!)
    const visibleByStage = [
      ["sprite", "range"],      // Step 0: Point + Sprite
      ["thresh", "bloom"],      // Step 1: HDR Bloom
      ["rough", "width"],       // Step 2: Area Light (LTC)
      ["rough", "width"],       // Step 3: Textured Area Light
      ["fog", "froxel"],        // Step 4: Shadowed Volumetrics
    ];
    const vis = new Set(visibleByStage[clamp(activeStage, 0, 4)]);
    for (const [k, row] of Object.entries(rowEls)) {
      row.hidden = !vis.has(k);
    }

    const labels = {
      sprite: pl ? "Sprite" : "Sprite",
      range:  pl ? "Zasięg" : "Range",
      thresh: pl ? "Próg" : "Thresh",
      bloom:  pl ? "Bloom" : "Bloom",
      rough:  pl ? "Asfalt" : "Asphalt",
      width:  pl ? "Neon" : "Width",
      fog:    pl ? "Mgła" : "Fog",
      froxel: pl ? "Siatka" : "Froxels",
    };
    for (const [k, txt] of Object.entries(labels)) {
      const el = ctrlEl.querySelector(`[data-nn-lbl="${k}"]`);
      if (el) el.textContent = txt;
    }

    if (sliderEls.sprite) sliderEls.sprite.value = String(Math.round(spriteSize * 100));
    if (valEls.sprite) valEls.sprite.textContent = `${spriteSize.toFixed(2)}`;
    if (sliderEls.range) sliderEls.range.value = String(Math.round(lightRange * 10));
    if (valEls.range) valEls.range.textContent = `${lightRange.toFixed(1)}m`;
    if (sliderEls.thresh) sliderEls.thresh.value = String(Math.round(bloomThresh * 100));
    if (valEls.thresh) valEls.thresh.textContent = `${bloomThresh.toFixed(2)}`;
    if (sliderEls.bloom) sliderEls.bloom.value = String(Math.round(bloomStrength * 100));
    if (valEls.bloom) valEls.bloom.textContent = `${Math.round(bloomStrength * 100)}%`;
    if (sliderEls.rough) sliderEls.rough.value = String(Math.round(roughness * 100));
    if (valEls.rough) valEls.rough.textContent = roughness < 0.22 ? (pl ? "Kałuża" : "Puddle") : (roughness > 0.72 ? (pl ? "Suchy" : "Dry") : `${Math.round(roughness * 100)}%`);
    if (sliderEls.width) sliderEls.width.value = String(Math.round(signWidth * 100));
    if (valEls.width) valEls.width.textContent = `${signWidth.toFixed(2)}×`;
    if (sliderEls.fog) sliderEls.fog.value = String(Math.round(fogDensity * 100));
    if (valEls.fog) valEls.fog.textContent = `${Math.round(fogDensity * 100)}%`;
    if (sliderEls.froxel) sliderEls.froxel.value = String(Math.round(froxelRes));
    if (valEls.froxel) valEls.froxel.textContent = `${Math.round(froxelRes)} z`;
  }

  function ensureControls() {
    if (ctrlEl || typeof document === "undefined") return;
    const card = document.getElementById("card");
    if (!card) return;

    if (!document.getElementById("fxNeonCtrlCss")) {
      const st = document.createElement("style");
      st.id = "fxNeonCtrlCss";
      st.textContent = `
        .nn-ctrls{
          margin-top:8px;padding-top:8px;border-top:2px solid #312c46;
          display:flex;flex-direction:column;gap:6px;
          font:700 11px/1.2 var(--pix,"Courier New",monospace);color:var(--cream);
        }
        .nn-ctrls[hidden]{display:none!important}
        .nn-srow{display:flex;align-items:center;gap:8px;min-width:0}
        .nn-srow[hidden]{display:none!important}
        .nn-lbl{flex:none;width:58px;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
        .nn-rng{
          flex:1 1 auto;min-width:0;height:8px;margin:0;cursor:pointer;
          -webkit-appearance:none;appearance:none;border-radius:999px;
          box-shadow:inset 0 0 0 1px rgba(255,255,255,.15),0 0 0 1.5px var(--ink);
          background:linear-gradient(90deg,#2a1838 0%,#ff2896 52%,#18e0ff 100%);
        }
        .nn-rng::-webkit-slider-thumb{
          -webkit-appearance:none;appearance:none;
          width:10px;height:16px;border-radius:3px;
          background:#fff3dc;border:2px solid var(--ink);
          box-shadow:0 1px 3px rgba(0,0,0,.65);cursor:ew-resize;
        }
        .nn-rng:hover::-webkit-slider-thumb{background:var(--amber)}
        .nn-rng::-moz-range-thumb{
          width:10px;height:16px;border-radius:3px;box-sizing:border-box;
          background:#fff3dc;border:2px solid var(--ink);
          box-shadow:0 1px 3px rgba(0,0,0,.65);cursor:ew-resize;
        }
        .nn-val{flex:none;width:48px;text-align:right;font-size:10px;color:#fff3dc;font-variant-numeric:tabular-nums}
      `;
      document.head.appendChild(st);
    }

    const wrap = document.createElement("div");
    wrap.className = "nn-ctrls";
    wrap.id = "neonControls";

    const specs = [
      { key: "sprite", min: 25, max: 120, step: 1, onInput: v => { spriteSize = v / 100; } },
      { key: "range",  min: 25, max: 120, step: 1, onInput: v => { lightRange = v / 10; } },
      { key: "thresh", min: 40, max: 240, step: 5, onInput: v => { bloomThresh = v / 100; } },
      { key: "bloom",  min: 0,  max: 160, step: 2, onInput: v => { bloomStrength = v / 100; } },
      { key: "rough",  min: 0,  max: 100, step: 1, onInput: v => { roughness = v / 100; } },
      { key: "width",  min: 55, max: 135, step: 1, onInput: v => { signWidth = v / 100; } },
      { key: "fog",    min: 0,  max: 220, step: 2, onInput: v => { fogDensity = v / 100; } },
      { key: "froxel", min: 8,  max: 48,  step: 2, onInput: v => { froxelRes = v; } },
    ];

    for (const sp of specs) {
      const row = document.createElement("div");
      row.className = "nn-srow";
      const lbl = document.createElement("span");
      lbl.className = "nn-lbl";
      lbl.dataset.nnLbl = sp.key;
      const rng = document.createElement("input");
      rng.type = "range";
      rng.className = "nn-rng";
      rng.min = String(sp.min);
      rng.max = String(sp.max);
      rng.step = String(sp.step);
      const val = document.createElement("span");
      val.className = "nn-val";
      rng.addEventListener("input", () => {
        sp.onInput(Number(rng.value));
        syncControlsUi();
      });
      row.append(lbl, rng, val);
      wrap.appendChild(row);
      rowEls[sp.key] = row;
      sliderEls[sp.key] = rng;
      valEls[sp.key] = val;
    }

    const hintEl = card.querySelector("#hintLine");
    if (hintEl) card.insertBefore(wrap, hintEl);
    else card.appendChild(wrap);
    ctrlEl = wrap;

    if (!langBound) {
      langBound = true;
      const langBtn = document.getElementById("lang");
      if (langBtn) langBtn.addEventListener("click", () => setTimeout(syncControlsUi, 0));
    }
    syncControlsUi();
  }

  function computeLetterELit(t) {
    if (manualLetterE !== null) return clamp(manualLetterE, 0.0, 1.0);
    if (!autoFlicker) return 1.0;
    // Periodic realistic neon tube sputter every 5.2 seconds
    const cyc = t % 5.2;
    if (cyc > 2.6 && cyc < 3.55) {
      const f = cyc - 2.6;
      if (f < 0.09) return 0.0;
      if (f < 0.16) return 0.9;
      if (f < 0.24) return 0.0;
      if (f < 0.80) return 0.0; // Clean dark window so puddle reflection visibly drops out!
      if (f < 0.86) return 0.7;
      if (f < 0.91) return 0.15;
    }
    return 1.0;
  }

  return {
    id: "neon",
    maxPixels: 540000,
    defaultCamera: {
      yaw: 0.04,
      pitch: 0.10,
      dist: 4.35,
      lookY: 1.05,
      fovDeg: 56,
      minDist: 2.3,
      maxDist: 6.2,
      minPitch: -0.04,
      maxPitch: 0.42,
      autoOrbitSpeed: 0.0,
    },

    onEnter() {
      ensureControls();
      if (ctrlEl) ctrlEl.hidden = false;
      syncControlsUi();
    },

    onLeave() {
      if (ctrlEl) ctrlEl.hidden = true;
    },

    enterStep(stepIdx) {
      activeStage = clamp(stepIdx, 0, 4);
      ensureControls();
      if (ctrlEl) ctrlEl.hidden = false;
      syncControlsUi();
    },

    onReset() {
      spriteSize = 0.62;
      lightRange = 6.5;
      bloomThresh = 1.05;
      bloomStrength = 0.78;
      roughness = 0.16;
      signWidth = 1.0;
      fogDensity = 1.15;
      froxelRes = 32;
      signOn = true;
      autoFlicker = true;
      manualLetterE = null;
      syncControlsUi();
    },

    triggerAction(actionId) {
      if (actionId === "signToggle") {
        signOn = !signOn;
      } else if (actionId === "flickerToggle") {
        autoFlicker = !autoFlicker;
        manualLetterE = null;
      }
      syncControlsUi();
    },

    isActionActive(actionId) {
      if (actionId === "signToggle") return !signOn;
      if (actionId === "flickerToggle") return autoFlicker;
      return false;
    },

    onCanvasClick() {
      // Clicking toggles letter 'E' on/off immediately so users see the puddle reflection react
      if (manualLetterE === null) {
        manualLetterE = 0.0;
      } else {
        manualLetterE = manualLetterE > 0.5 ? 0.0 : 1.0;
      }
    },

    setNeonParams(patch = {}) {
      if (typeof patch.spriteSize === "number") spriteSize = clamp(patch.spriteSize, 0.2, 1.4);
      if (typeof patch.lightRange === "number") lightRange = clamp(patch.lightRange, 2.0, 14.0);
      if (typeof patch.bloomThresh === "number") bloomThresh = clamp(patch.bloomThresh, 0.2, 3.0);
      if (typeof patch.bloomStrength === "number") bloomStrength = clamp(patch.bloomStrength, 0.0, 2.0);
      if (typeof patch.roughness === "number") roughness = clamp(patch.roughness, 0.0, 1.0);
      if (typeof patch.signWidth === "number") signWidth = clamp(patch.signWidth, 0.5, 1.5);
      if (typeof patch.fogDensity === "number") fogDensity = clamp(patch.fogDensity, 0.0, 2.5);
      if (typeof patch.froxelRes === "number") froxelRes = clamp(patch.froxelRes, 8, 48);
      if (typeof patch.signOn === "boolean") signOn = patch.signOn;
      if (typeof patch.autoFlicker === "boolean") autoFlicker = patch.autoFlicker;
      if (patch.letterE === null || typeof patch.letterE === "number") manualLetterE = patch.letterE;
      syncControlsUi();
      return {
        spriteSize, lightRange, bloomThresh, bloomStrength,
        roughness, signWidth, fogDensity, froxelRes, signOn, autoFlicker, manualLetterE,
      };
    },

    getTechBadge(stepIdx) {
      const labels = [
        "~2002 · POINT LIGHT + GLOW SPRITE",
        "~2005 · RGBA16F HDR BLOOM",
        "~2016 · LTC AREA LIGHT",
        "GTA VI* · TEXTURED LTC AREA LIGHT",
        `GTA VI* · SHADOWED FROXELS (${Math.round(froxelRes)}z)`,
      ];
      return labels[clamp(stepIdx, 0, 4)];
    },

    update(dt, paused) {
      if (!paused) simTime += dt;
    },

    render(w, h, step, split, cam) {
      allocTargets(w, h);
      const stageRight = clamp(step.stage, 0, 4);
      const stageLeft = clamp(step.compareLeft, 0, 4);
      const splitX = split.enabled ? split.pos : -1.0;

      const power = signOn ? 1.0 : 0.0;
      const letterELit = computeLetterELit(simTime);
      updateSignTexture(power, letterELit, stageRight);

      // Keep camera inside the alley corridor so it never clips through side or back walls,
      // and add a gentle bounded sway when near the default angle.
      cam.yaw = clamp(cam.yaw, -0.52, 0.52);
      const sway = Math.sin(simTime * 0.35) * 0.06;
      const effYaw = clamp(cam.yaw + sway, -0.56, 0.56);
      const { pos, right, up, fwd } = cameraBasisFromOrbit(effYaw, cam.pitch, cam.dist, cam.lookY);
      const tanHalfFov = Math.tan(((cam.fovDeg || 56) * Math.PI) / 360);
      const aspect = w / Math.max(1, h);

      gl.bindVertexArray(vao);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);

      // Pass 1: HDR Vice City alley + LTC / Textured LTC + Volumetric Fog
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboHdr.fbo);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progScene);
      gl.uniform3fv(uS.uCamPos, pos);
      gl.uniform3fv(uS.uCamRight, right);
      gl.uniform3fv(uS.uCamUp, up);
      gl.uniform3fv(uS.uCamFwd, fwd);
      gl.uniform1f(uS.uTanHalfFov, tanHalfFov);
      gl.uniform1f(uS.uAspect, aspect);
      gl.uniform1f(uS.uTime, simTime);
      gl.uniform1f(uS.uSplitX, splitX);
      gl.uniform1i(uS.uStageLeft, stageLeft);
      gl.uniform1i(uS.uStageRight, stageRight);
      gl.uniform1f(uS.uSpriteSize, spriteSize);
      gl.uniform1f(uS.uLightRange, lightRange);
      gl.uniform1f(uS.uRoughness, roughness);
      gl.uniform1f(uS.uSignWidth, signWidth);
      gl.uniform1f(uS.uFogDensity, fogDensity);
      gl.uniform1f(uS.uFroxelRes, froxelRes);
      gl.uniform1f(uS.uSignPower, power);
      gl.uniform1f(uS.uFlickerMask, letterELit);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, signTex);
      gl.uniform1i(uS.uSignTex, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass 2: HDR Bloom bright-pass prefilter -> quarter-res
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboBloomA.fbo);
      gl.viewport(0, 0, fboBloomA.w, fboBloomA.h);
      gl.useProgram(progBloom);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fboHdr.tex);
      gl.uniform1i(uB.uSrc, 0);
      gl.uniform2f(uB.uTexel, 1 / fboBloomA.w, 1 / fboBloomA.h);
      gl.uniform2f(uB.uDir, 1, 0);
      gl.uniform1i(uB.uPrefilter, 1);
      gl.uniform1f(uB.uBloomThresh, bloomThresh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass 3 & 4: Two iterations of separable Gaussian blur (wide, silky neon halo)
      gl.uniform1i(uB.uPrefilter, 0);
      for (let it = 0; it < 2; it++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboBloomB.fbo);
        gl.bindTexture(gl.TEXTURE_2D, fboBloomA.tex);
        gl.uniform2f(uB.uDir, 1, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindFramebuffer(gl.FRAMEBUFFER, fboBloomA.fbo);
        gl.bindTexture(gl.TEXTURE_2D, fboBloomB.tex);
        gl.uniform2f(uB.uDir, 0, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      // Pass 5: Final composite + ACES tone map + sRGB
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fboHdr.tex);
      gl.uniform1i(uC.uHdrTex, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fboBloomA.tex);
      gl.uniform1i(uC.uBloomTex, 1);
      gl.uniform1f(uC.uBloomStrength, bloomStrength);
      gl.uniform1f(uC.uSplitX, splitX);
      gl.uniform1i(uC.uStageLeft, stageLeft);
      gl.uniform1i(uC.uStageRight, stageRight);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
