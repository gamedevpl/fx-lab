// FX Lab #44: Living Volcano — "Forge in the Volcano".
// A ~110 m cave, a rock island with a hooded smith and an anvil, and a lake of lava built up in
// stacked layers, in the order games learned them:
//   0: 1996  two scrolling noise layers + palette lookup (an animated "lava texture")
//   1: 2010  flow map: noise advected along a flow field in two blended phases
//   2: 2015  one temperature field -> blackbody emission + crust plates that crack where it is hot
//   3: 2018  lava as the light source: rock lit from below, glossy reflections, shore glow, burblers
//   4: 2026  atmosphere: height fog lit from below, heat haze, embers, mip-pyramid bloom
//   5: SIM   256x256 wave + heat simulation, falling lake level
//   6: FALLS lava falls from the ceiling + geysers
//   7: FORGE a five-act timeline: command, offering, hammer blows with ring waves, splash crowns
//            and cymatic patterns, eruption and aftermath
// Everything is procedural (no textures, no meshes): raymarched HDR pass + sim pass + composite.

import {
  clamp, smoothstep, cameraBasisFromOrbit,
  FULL_VS, linkPrograms, makeTex2D, hdrFormat,
} from "../../src/gl-utils.js";
import { SCENE_FS, FINAL_FS, SIM_FS } from "./shaders.js?v=4";

const MAX_PULSES = 4, N_FALLS = 7, N_GEYSERS = 10;
const SIM_N = 256, SIM_DT = 1 / 60, LOW_LEVEL = -4.0;
const FALLS = [[-19, -12], [-9, -26], [8, -20], [21, -10], [-28, -27], [16, -33], [-4, -40]];

// The forging timeline (seconds). Loops.
const FORGE_LOOP = 47;
const ACTS = [
  [0, "ACT I · THE SLEEPING LAKE"],
  [6, "ACT II · THE COMMAND"],
  [14, "ACT III · THE OFFERING"],
  [24, "ACT IV · THE FORGING"],
  [38, "ACT V · THE ERUPTION"],
];
const BLOWS = [26, 28.4, 30.8, 33.2, 35.6, 37.4];
const MODES = [[1, 2], [2, 3], [1, 4], [3, 4], [2, 5], [3, 5]];

export function createVolcanoEffect(gl) {
  const fmt = hdrFormat(gl);
  const [progScene, progFinal, progSim] = linkPrograms(gl, [
    [FULL_VS, SCENE_FS],
    [FULL_VS, FINAL_FS],
    [FULL_VS, SIM_FS],
  ]);
  const uLoc = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));
  const uScene = uLoc(progScene, [
    "uCamPos", "uCamRight", "uCamUp", "uCamFwd", "uTanHalfFov", "uAspect", "uTime",
    "uSplitX", "uHeatView", "uStageLeft", "uStageRight", "uPulse",
    "uSim", "uLevel", "uWet", "uSimOn", "uFall", "uGeyser", "uPose", "uCym",
  ]);
  const uSim = uLoc(progSim, ["uPrev", "uLevel", "uTime", "uStrike", "uRing"]);
  const uFinal = uLoc(progFinal, ["uSrc", "uTime", "uSplitX", "uHeatView", "uFlash", "uStageLeft", "uStageRight"]);
  const vaoEmpty = gl.createVertexArray();

  let bufW = 0, bufH = 0, texScene = null, fboScene = null;
  function allocTargets(w, h) {
    if (w === bufW && h === bufH) return;
    if (texScene) gl.deleteTexture(texScene);
    if (fboScene) gl.deleteFramebuffer(fboScene);
    bufW = w; bufH = h;
    texScene = makeTex2D(gl, w, h, fmt.internalFmt, fmt.fmt, fmt.type, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    fboScene = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texScene, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---- lake simulation: ping-pong (wave height, velocity, heat). Needs a float render target.
  const simOk = fmt.isFloat;
  const simTex = [], simFbo = [];
  function clearSim() {
    if (!simOk) return;
    for (const f of simFbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  if (simOk) {
    for (let i = 0; i < 2; i++) {
      simTex[i] = makeTex2D(gl, SIM_N, SIM_N, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      simFbo[i] = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, simFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, simTex[i], 0);
    }
    clearSim();
  }
  let simCur = 0, simAcc = 0;
  const strikes = [];            // queued [x, z, strength, radius, ringRadius], one consumed per sim step
  let level = 0, levelTarget = 0, wet = 0;
  let simTime = 0, heatView = false, curStage = 0;

  function stepSim() {
    const s = strikes.shift();
    gl.bindFramebuffer(gl.FRAMEBUFFER, simFbo[1 - simCur]);
    gl.viewport(0, 0, SIM_N, SIM_N);
    gl.useProgram(progSim);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, simTex[simCur]);
    gl.uniform1i(uSim.uPrev, 0);
    gl.uniform1f(uSim.uLevel, level);
    gl.uniform1f(uSim.uTime, simTime);
    gl.uniform4f(uSim.uStrike, s ? s[0] : 0, s ? s[1] : 0, s ? s[2] : 0, s ? s[3] : 1);
    gl.uniform1f(uSim.uRing, s ? s[4] : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    simCur = 1 - simCur;
  }

  // ---- analytic pulses (steps 3-5) + strikes
  const pulses = new Float32Array(MAX_PULSES * 4);
  let pulseIdx = 0;
  function addPulse(x, z, strength = 1) {
    const o = pulseIdx * 4;
    pulses[o] = x; pulses[o + 1] = z; pulses[o + 2] = simTime; pulses[o + 3] = strength;
    pulseIdx = (pulseIdx + 1) % MAX_PULSES;
    if (strikes.length < 10) strikes.push([x, z, 1.3 * strength, 2.6, 0]);
  }
  function setLowered(on) { levelTarget = on ? LOW_LEVEL : 0; }

  // ---- lava falls + geysers
  const fallU = new Float32Array(N_FALLS * 4);
  FALLS.forEach((f, i) => { fallU[i * 4] = f[0]; fallU[i * 4 + 1] = f[1]; });
  let fallsOn = false, fallsClock = 0, fallStrikeIdx = 0, fallStrikeTimer = 0;
  const geyserU = new Float32Array(N_GEYSERS * 4);
  let geyserIdx = 0;
  const pendingGeysers = [];     // [startTime, x, z, strength]

  function queueGeyser(delay, x, z, strength) {
    pendingGeysers.push([simTime + delay, x, z, strength]);
    pendingGeysers.sort((a, b) => a[0] - b[0]);
  }
  function eruptGeysers(count = 4, rMin = 16, rMax = 34, power = 0.7) {
    const a0 = Math.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = a0 + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.9;
      const rad = rMin + Math.random() * (rMax - rMin);
      queueGeyser(i * 0.2 + Math.random() * 0.15, Math.sin(a) * rad, Math.cos(a) * rad,
        clamp(power * (0.7 + Math.random() * 0.6), 0.2, 1.4));
    }
  }
  function updateColumns(dt) {
    fallsClock = fallsOn ? fallsClock + dt : 0;
    for (let i = 0; i < N_FALLS; i++) {
      const o = i * 4;
      const open = fallsOn && fallsClock > i * 0.32;
      // the head falls to the lake in ~1.8 s; closing just thins the stream away
      fallU[o + 2] = open ? Math.min(1, fallU[o + 2] + dt / 1.8) : (fallU[o + 3] <= 0.001 ? 0 : fallU[o + 2]);
      fallU[o + 3] = clamp(fallU[o + 3] + (open ? dt * 3 : -dt * 1.2), 0, 1);
    }
    while (pendingGeysers.length && pendingGeysers[0][0] <= simTime) {
      const g = pendingGeysers.shift();
      const o = geyserIdx * 4;
      geyserU[o] = g[1]; geyserU[o + 1] = g[2]; geyserU[o + 2] = simTime; geyserU[o + 3] = g[3];
      geyserIdx = (geyserIdx + 1) % N_GEYSERS;
      if (strikes.length < 10) strikes.push([g[1], g[2], 0.8 + 0.6 * g[3], 2.8, 0]);
    }
    // every landed stream keeps hammering the simulation: ripples and a hot pool at its base
    fallStrikeTimer += dt;
    if (curStage >= 6 && fallStrikeTimer > 0.07) {
      fallStrikeTimer = 0;
      for (let k = 0; k < N_FALLS; k++) {
        fallStrikeIdx = (fallStrikeIdx + 1) % N_FALLS;
        const o = fallStrikeIdx * 4;
        if (fallU[o + 2] >= 1 && fallU[o + 3] > 0.5) {
          if (strikes.length < 4) strikes.push([fallU[o], fallU[o + 1], 0.32, 1.7, 0]);
          break;
        }
      }
    }
  }

  // ---- the smith: pose, hammer blows, cymatics, timeline
  let armPose = 1, kneel = 0, cym = 0, cool = 0, flash = 0;
  let cymMode = MODES[0], blowCount = 0;
  let swingT = -1;               // manual hammer swing clock (-1 = idle)
  let forgeT = 0;

  function hammerBlow(power = 1) {
    // The island carries the blow into the lake: a ring wave leaves its shore, a crown of
    // splashes follows it, and the standing wave prints a new pattern into the crust.
    const ringR = 14 - level * 1.3;
    for (let k = 0; k < 2; k++) strikes.push([0, 0, 1.1 * power, 2.2, ringR]);
    cymMode = MODES[blowCount % MODES.length];
    blowCount++;
    cym = 1;
    flash = Math.max(flash, 0.1 * power);
    const n = 5, a0 = Math.random() * 6.283;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.283 + (Math.random() - 0.5) * 0.5;
      const rad = ringR + 2 + Math.random() * 5;
      queueGeyser(0.25 + Math.random() * 0.35, Math.sin(a) * rad, Math.cos(a) * rad, power * (0.45 + Math.random() * 0.45));
    }
  }
  function eruption() {
    flash = 1;
    fallsOn = false;
    for (let k = 0; k < 3; k++) strikes.push([0, 0, 1.6, 3.0, 14 - level * 1.3]);
    eruptGeysers(N_GEYSERS, 16, 42, 1.2);
  }
  const FORGE_EVENTS = [
    [7.0, () => eruptGeysers(4, 15, 30, 0.75)],
    [9.2, () => eruptGeysers(5, 15, 34, 0.85)],
    [11.5, () => eruptGeysers(6, 14, 36, 1.0)],
    [14.5, () => setLowered(true)],
    [16.5, () => { fallsOn = true; }],
    ...BLOWS.map(t => [t, () => hammerBlow(1)]),
    [38.2, eruption],
    [44.0, () => setLowered(false)],
  ];
  function resetForge() {
    forgeT = 0; blowCount = 0; cym = 0; cool = 0; flash = 0; swingT = -1;
    fallsOn = false; setLowered(false);
    pendingGeysers.length = 0;
  }
  function forgeArm(t) {
    if (t < 6) return 0.12;
    if (t < 14) return 0.12 + 0.88 * smoothstep(6, 7, t);
    if (t < 24) return 1 - 0.45 * smoothstep(14, 16, t);
    if (t >= 38) return smoothstep(38.2, 39.5, t);
    let prev = 24.0, next = null;
    for (const b of BLOWS) { if (b <= t) prev = b; else { next = b; break; } }
    let a = prev === 24.0 ? 0.55 + 0.45 * smoothstep(24.3, 25.5, t) : smoothstep(prev + 0.35, prev + 1.4, t);
    if (next !== null && next - t < 0.14) a *= (next - t) / 0.14;
    return a;
  }
  function updateForge(dt) {
    const prev = forgeT;
    forgeT += dt;
    for (const [t, fn] of FORGE_EVENTS) if (prev < t && forgeT >= t) fn();
    armPose = forgeArm(forgeT);
    kneel = smoothstep(14, 16, forgeT) * (1 - smoothstep(23.5, 25, forgeT));
    cool = smoothstep(39.5, 42.5, forgeT) * (1 - smoothstep(45, FORGE_LOOP, forgeT));
    if (forgeT >= FORGE_LOOP) { forgeT = 0; blowCount = 0; cym = 0; }
  }
  function currentAct() {
    let name = ACTS[0][1];
    for (const [t, n] of ACTS) if (forgeT >= t) name = n;
    return name;
  }

  const api = {
    addPulse, setLowered, eruptGeysers, hammerBlow,
    setFalls: (on) => { fallsOn = !!on; },
    setHeatView: (on) => { heatView = !!on; },
    // jump the timeline; restores the state the skipped events would have left behind
    setForgeTime: (t) => {
      resetForge();
      forgeT = Math.max(0, t);
      const low = t >= 14.5 && t < 44, falls = t >= 16.5 && t < 38.2;
      setLowered(low); level = low ? LOW_LEVEL : 0;
      fallsOn = falls; fallsClock = falls ? 10 : 0;
      for (let i = 0; i < N_FALLS; i++) { fallU[i * 4 + 2] = falls ? 1 : 0; fallU[i * 4 + 3] = falls ? 1 : 0; }
      blowCount = BLOWS.filter(b => b <= t).length;
    },
    getTime: () => simTime, getLevel: () => level, getForgeTime: () => forgeT,
  };

  return {
    id: "volcano",
    maxPixels: 520000,
    defaultCamera: {
      yaw: 0.0, pitch: 0.1, dist: 30, lookY: 6.5, fovDeg: 50,
      minDist: 10, maxDist: 40, minPitch: -0.03, maxPitch: 0.24,
      autoOrbitSpeed: 0.02,
    },

    setVisible(isVis) {
      if (isVis && window.FXLAB) window.FXLAB.volcano = api;
    },
    enterStep(stepIdx) {
      // step 7 opens as the drained cave; step 8 restarts the forging timeline from act I
      if (stepIdx === 6) { fallsOn = true; setLowered(true); cool = 0; flash = 0; }
      else if (stepIdx === 7) resetForge();
      else { cool = 0; flash = 0; }
    },
    onReset() {
      heatView = false;
      pulses.fill(0);
      strikes.length = 0;
      levelTarget = 0; level = 0; wet = 0;
      for (let i = 0; i < N_FALLS; i++) { fallU[i * 4 + 2] = 0; fallU[i * 4 + 3] = 0; }
      geyserU.fill(0);
      resetForge();
      armPose = 1; kneel = 0;
      clearSim();
    },
    triggerAction(actionId) {
      if (actionId === "heat") heatView = !heatView;
      else if (actionId === "level") setLowered(levelTarget === 0);
      else if (actionId === "geyser") eruptGeysers();
      else if (actionId === "blow" && swingT < 0) swingT = 0;
    },
    isActionActive(actionId) {
      if (actionId === "heat") return heatView;
      if (actionId === "level") return levelTarget !== 0;
      return false;
    },
    onKeyDown(ev) {
      if (ev.target?.closest?.("input, textarea, select")) return false;
      const k = ev.key.toLowerCase();
      if (k === "t") { heatView = !heatView; return true; }
      if (k === "l") { setLowered(levelTarget === 0); return true; }
      if (k === "f") { fallsOn = !fallsOn; return true; }
      if (k === "g") { eruptGeysers(); return true; }
      if (k === "h") { if (swingT < 0) swingT = 0; return true; }
      return false;
    },
    onCanvasClick(ndcX, ndcY, w, h, step, cam) {
      // Strike the lake: cast the click ray onto the lake plane and hit it there
      const b = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
      const th = Math.tan(((cam.fovDeg * Math.PI) / 180) * 0.5);
      const ax = ndcX * th * (w / Math.max(1, h)), ay = ndcY * th;
      const dx = b.fwd[0] + b.right[0] * ax + b.up[0] * ay;
      const dy = b.fwd[1] + b.right[1] * ax + b.up[1] * ay;
      const dz = b.fwd[2] + b.right[2] * ax + b.up[2] * ay;
      if (dy > -1e-3) return;
      const t = (level - b.pos[1]) / dy;
      const x = b.pos[0] + dx * t, z = b.pos[2] + dz * t;
      if (Math.hypot(x, z) > 52) return;
      addPulse(x, z, 1);
    },
    getTechBadge(stepIdx) {
      if (heatView) return "DEBUG · TEMPERATURE + FLOW";
      if (stepIdx === 7) return currentAct();
      return [
        "1996 · UV SCROLL + PALETTE",
        "2010 · 2-PHASE FLOW MAP",
        "2015 · BLACKBODY + CRUST PLATES",
        "2018 · LAVA AS LIGHT SOURCE",
        "2026 · FOG · HAZE · EMBERS · BLOOM",
        simOk ? "256² WAVE + HEAT SIMULATION" : "SIMULATION NEEDS FLOAT TARGETS",
        "LAVA FALLS + GEYSERS · NO GEOMETRY",
      ][stepIdx] || "WEBGL2";
    },
    resize(w, h) {
      allocTargets(w, h);
    },
    update(dt, paused) {
      if (paused) return;
      simTime += dt;

      if (curStage >= 7) updateForge(dt);
      else { armPose += (1 - armPose) * Math.min(1, dt * 3); kneel += (0 - kneel) * Math.min(1, dt * 3); }
      if (swingT >= 0) {
        // manual blow: swing down in 0.14 s, hit, then raise the hammer again
        const before = swingT;
        swingT += dt;
        if (before < 0.14 && swingT >= 0.14) hammerBlow(1);
        const a = swingT < 0.14 ? 1 - swingT / 0.14 : smoothstep(0.45, 1.4, swingT);
        armPose = Math.min(armPose, a);
        if (swingT > 1.4) swingT = -1;
      }
      cym *= Math.exp(-dt * 0.3);
      flash *= Math.exp(-dt * 1.7);

      // the lake level eases toward its target; rock it uncovers stays red-hot for a while
      const prev = level;
      level += (levelTarget - level) * Math.min(1, dt * 0.55);
      if (Math.abs(levelTarget - level) < 0.004) level = levelTarget;
      wet = Math.max(wet - dt * 0.07, 0);
      if (level < prev) wet = Math.min(1, wet + (prev - level) * 0.9);
      if (level > prev) wet = Math.max(0, wet - (level - prev) * 0.8);
      updateColumns(dt);

      if (simOk) {
        simAcc = Math.min(simAcc + dt, SIM_DT * 3);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
        gl.bindVertexArray(vaoEmpty);
        while (simAcc >= SIM_DT) { stepSim(); simAcc -= SIM_DT; }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      } else {
        strikes.length = 0;
      }
    },
    render(w, h, step, split, cam) {
      allocTargets(w, h);
      const aspect = w / Math.max(1, h);
      const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
      const tanHalfFov = Math.tan(((cam.fovDeg * Math.PI) / 180) * 0.5);
      // without float targets there is no simulation: stage 5 falls back to 4, later stages still render
      const fix = (st) => (!simOk && st === 5 ? 4 : st);
      const stageLeft = fix(split.enabled ? step.compareLeft : step.stage);
      const stageRight = fix(split.enabled ? step.compareRight : step.stage);
      const splitX = split.enabled ? clamp(split.pos, 0, 1) : 0.0;
      curStage = Math.max(stageLeft, stageRight);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(vaoEmpty);

      // PASS 1: raymarched cave + lava lake into an HDR target (alpha = view distance)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progScene);
      gl.uniform3fv(uScene.uCamPos, basis.pos);
      gl.uniform3fv(uScene.uCamRight, basis.right);
      gl.uniform3fv(uScene.uCamUp, basis.up);
      gl.uniform3fv(uScene.uCamFwd, basis.fwd);
      gl.uniform1f(uScene.uTanHalfFov, tanHalfFov);
      gl.uniform1f(uScene.uAspect, aspect);
      gl.uniform1f(uScene.uTime, simTime);
      gl.uniform1f(uScene.uSplitX, splitX);
      gl.uniform1f(uScene.uHeatView, heatView ? 1 : 0);
      gl.uniform1i(uScene.uStageLeft, stageLeft);
      gl.uniform1i(uScene.uStageRight, stageRight);
      gl.uniform4fv(uScene.uPulse, pulses);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, simOk ? simTex[simCur] : null);
      gl.uniform1i(uScene.uSim, 1);
      gl.uniform1f(uScene.uLevel, level);
      gl.uniform1f(uScene.uWet, wet);
      gl.uniform1f(uScene.uSimOn, simOk && curStage >= 5 ? 1 : 0);
      gl.uniform4fv(uScene.uFall, fallU);
      gl.uniform4fv(uScene.uGeyser, geyserU);
      gl.uniform3f(uScene.uPose, armPose, kneel, 0);
      gl.uniform4f(uScene.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // PASS 2: heat haze + mip-pyramid bloom + tone mapping
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(progFinal);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texScene);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(uFinal.uSrc, 0);
      gl.uniform1f(uFinal.uTime, simTime);
      gl.uniform1f(uFinal.uSplitX, splitX);
      gl.uniform1f(uFinal.uHeatView, heatView ? 1 : 0);
      gl.uniform1f(uFinal.uFlash, flash);
      gl.uniform1i(uFinal.uStageLeft, stageLeft);
      gl.uniform1i(uFinal.uStageRight, stageRight);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
