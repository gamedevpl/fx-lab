// FX Lab #41: Post-FX Compositor — Multi-Pass WebGL2 FBO Node Graph (Blender Compositor / Nuke style).
import { clamp, FULL_VS, linkProgram, cameraBasisFromOrbit } from "../../src/gl-utils.js";
import { createGraphStore, topoSort } from "../../src/node-graph/model.js";
import { createThumbnailBaker } from "../../src/node-graph/compiler.js";
import { createNodeGraphStudio } from "../../src/node-graph/ui.js";
import { COMP_SCENE_FS } from "./scenes.js?v=1";
import { COMP_PASS_SHADERS, COMP_NODES, CP_PRESETS, readCompUniforms } from "./nodes.js?v=1";

const BLIT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 fragColor;
void main() { fragColor = texture(uTex, vUv); }
`;

function createFbo(gl, w, h) {
  const fbo = gl.createFramebuffer();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

export async function createCompositorEffect(gl, { canvas } = {}) {
  const sceneProg = linkProgram(gl, FULL_VS, COMP_SCENE_FS);
  const blitProg = linkProgram(gl, FULL_VS, BLIT_FS);
  const passProgs = {};
  for (const [k, fs] of Object.entries(COMP_PASS_SHADERS)) {
    passProgs[k] = linkProgram(gl, FULL_VS, fs);
  }

  const store = createGraphStore(COMP_NODES, CP_PRESETS[0].graph);
  const thumbBaker = createThumbnailBaker(gl, { tileW: 64, tileH: 48 });

  let presetIdx = 0;
  let simTime = 0;
  let visible = false;
  let studioWidthPx = 0;
  let fboW = 0, fboH = 0;
  const fboPool = [];
  let lastThumbTime = -1;

  function ensurePoolSize(count, w, h) {
    if (w !== fboW || h !== fboH) {
      for (const item of fboPool) {
        gl.deleteFramebuffer(item.fbo);
        gl.deleteTexture(item.tex);
      }
      fboPool.length = 0;
      fboW = w;
      fboH = h;
    }
    while (fboPool.length < count) {
      fboPool.push(createFbo(gl, w, h));
    }
  }

  function buildPipelineSummaryGlsl() {
    const state = store.getState();
    const order = topoSort(state, COMP_NODES);
    const lines = [
      `// FX Lab Post-FX Compositor — Multi-Pass WebGL2 Pipeline (${order.length} nodes)`,
      `// Execution order:`,
      ...order.map((n, i) => `//   Pass ${i + 1}: ${COMP_NODES[n.type]?.labelEn || n.type} (${n.id})  params=${JSON.stringify(n.params)}`),
      "",
    ];
    const seen = new Set();
    for (const n of order) {
      if (COMP_PASS_SHADERS[n.type] && !seen.has(n.type)) {
        seen.add(n.type);
        lines.push(`// ===== PASS SHADER: ${n.type.toUpperCase()} =====`);
        lines.push(COMP_PASS_SHADERS[n.type]);
        lines.push("");
      }
    }
    return lines.join("\n");
  }

  const studio = createNodeGraphStudio({
    appId: "compositor",
    store,
    nodeDefs: COMP_NODES,
    getLang: () => document.documentElement.lang || "en",
    getGeneratedCode: () => buildPipelineSummaryGlsl(),
    onExportPng: () => {
      if (!canvas) return;
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = `fxlab-compositor-${CP_PRESETS[presetIdx]?.id || "custom"}.png`;
      a.click();
    },
    buildSubbar(el, isPlFn) {
      const isPl = isPlFn();
      const srcNode = store.getState().nodes.find(n => n.type === "scene");
      const curSc = String(srcNode?.params?.scene ?? "0");
      el.innerHTML = `
        <div class="ng-subbar-group">
          <label>${isPl ? "Scena 3D" : "3D Scene"}</label>
          <select class="ng-select" data-cp-scene>
            <option value="0"${curSc === "0" ? " selected" : ""}>${isPl ? "Cyber Uliczka" : "Neon Cyber Alley"}</option>
            <option value="1"${curSc === "1" ? " selected" : ""}>${isPl ? "Pustynny Posterunek" : "Desert Outpost"}</option>
            <option value="2"${curSc === "2" ? " selected" : ""}>${isPl ? "Reaktor Orbitalny" : "Orbital Reactor"}</option>
          </select>
        </div>
        <span style="color:#a99bb8;font-size:11px">${isPl ? "Każdy węzeł renderuje osobny pass FBO — rozgałęziaj i łącz przez Blend!" : "Each node runs a real GPU FBO pass — branch and recombine via Blend!"}</span>
      `;
      el.querySelector("[data-cp-scene]").addEventListener("change", (ev) => {
        const sn = store.getState().nodes.find(n => n.type === "scene");
        if (sn) store.setParam(sn.id, "scene", ev.target.value, true);
      });
    },
    onWidthChange(w) { studioWidthPx = w; },
  });

  store.subscribe(() => {
    lastThumbTime = -1;
    studio.setCompileStatus(true);
  });

  return {
    id: "compositor",
    defaultCamera: { yaw: 0.35, pitch: 0.22, dist: 5.2, lookY: 0.25, fovDeg: 48, autoOrbitSpeed: 0.10 },
    camLimits: { minDist: 3.0, maxDist: 9.0, minPitch: -0.35, maxPitch: 1.1 },

    setVisible(isVis) {
      visible = !!isVis;
      studio.setVisible(visible);
    },

    enterStep(idx) {
      presetIdx = clamp(idx, 0, CP_PRESETS.length - 1);
      store.load(CP_PRESETS[presetIdx].graph, { resetHistory: true });
      studio.refreshSubbar();
    },

    triggerAction(actionId) {
      if (actionId === "graph") studio.setOpen(!studio.isOpen());
    },

    isActionActive(actionId) {
      return actionId === "graph" ? studio.isOpen() : false;
    },

    getTechBadge() {
      const st = store.getState();
      return `MULTI-PASS FBO GRAPH · ${st.nodes.length} PASSES`;
    },

    onKeyDown(ev) {
      return studio.handleKeyDown(ev);
    },

    applyUrlParams(params) {
      const g = params?.get("g");
      if (g) studio.applyGraphUrlParam(g);
    },

    getUrlParams() { return {}; },

    onReset() {
      store.load(CP_PRESETS[presetIdx].graph, { resetHistory: true });
      studio.refreshSubbar();
    },

    resize() {},

    update(dt, paused) {
      if (paused) return;
      simTime += dt;
    },

    render(w, h, _step, split, cam) {
      const state = store.getState();
      const order = topoSort(state, COMP_NODES);
      const pw = Math.max(240, Math.round(w));
      const ph = Math.max(240, Math.round(h));
      ensurePoolSize(Math.max(order.length + 2, 4), pw, ph);

      const incoming = new Map();
      for (const e of state.edges) incoming.set(`${e.toNode}:${e.toPort}`, e.fromNode);

      const shiftX = studioWidthPx > 0 ? clamp(studioWidthPx / Math.max(window.innerWidth, 1), 0, 0.72) : 0;
      const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
      const fovTan = Math.tan(((cam.fovDeg || 48) * Math.PI / 180) * 0.5);

      const nodeTex = new Map();
      let poolCursor = 0;
      let rawTex = null;
      let finalTex = null;

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);

      for (const node of order) {
        if (node.type === "scene") {
          const target = fboPool[poolCursor++];
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
          gl.viewport(0, 0, pw, ph);
          gl.useProgram(sceneProg);
          gl.uniform2f(gl.getUniformLocation(sceneProg, "uRes"), pw, ph);
          gl.uniform1f(gl.getUniformLocation(sceneProg, "uTime"), simTime);
          gl.uniform1i(gl.getUniformLocation(sceneProg, "uScene"), parseInt(node.params?.scene ?? "0", 10) || 0);
          gl.uniform3fv(gl.getUniformLocation(sceneProg, "uCamPos"), basis.pos);
          gl.uniform3fv(gl.getUniformLocation(sceneProg, "uCamFwd"), basis.fwd);
          gl.uniform3fv(gl.getUniformLocation(sceneProg, "uCamRight"), basis.right);
          gl.uniform3fv(gl.getUniformLocation(sceneProg, "uCamUp"), basis.up);
          gl.uniform1f(gl.getUniformLocation(sceneProg, "uFovTan"), fovTan);
          gl.uniform1f(gl.getUniformLocation(sceneProg, "uShiftX"), shiftX);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          nodeTex.set(node.id, target.tex);
          rawTex = target.tex;
          continue;
        }

        if (node.type === "output") {
          const srcId = incoming.get(`${node.id}:in0`);
          finalTex = (srcId && nodeTex.get(srcId)) || rawTex;
          continue;
        }

        const prog = passProgs[node.type];
        if (!prog) continue;
        const in0Id = incoming.get(`${node.id}:in0`);
        const in1Id = incoming.get(`${node.id}:in1`);
        const tex0 = (in0Id && nodeTex.get(in0Id)) || rawTex;
        const tex1 = (in1Id && nodeTex.get(in1Id)) || tex0;
        if (!tex0) continue;

        const target = fboPool[poolCursor++];
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
        gl.viewport(0, 0, pw, ph);
        gl.useProgram(prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex0);
        gl.uniform1i(gl.getUniformLocation(prog, "uIn0"), 0);
        if (node.type === "blend") {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, tex1);
          gl.uniform1i(gl.getUniformLocation(prog, "uIn1"), 1);
        }
        const u = readCompUniforms(node);
        const set1f = (n, v) => { const loc = gl.getUniformLocation(prog, n); if (loc) gl.uniform1f(loc, v); };
        const set2f = (n, a, b) => { const loc = gl.getUniformLocation(prog, n); if (loc) gl.uniform2f(loc, a, b); };
        const set3f = (n, arr) => { const loc = gl.getUniformLocation(prog, n); if (loc) gl.uniform3fv(loc, arr); };
        set2f("uRes", pw, ph);
        set1f("uTime", simTime);
        set1f("uP0", u.p0);
        set1f("uP1", u.p1);
        set1f("uP2", u.p2);
        set1f("uP3", u.p3);
        set3f("uC0", u.c0);
        set3f("uC1", u.c1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        nodeTex.set(node.id, target.tex);
      }

      // Present Raw | Final with Split-Screen support directly to main canvas
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      if (rawTex && finalTex) {
        const pres = passProgs.present;
        gl.useProgram(pres);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, rawTex);
        gl.uniform1i(gl.getUniformLocation(pres, "uRaw"), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, finalTex);
        gl.uniform1i(gl.getUniformLocation(pres, "uFinal"), 1);
        gl.uniform1f(gl.getUniformLocation(pres, "uSplitX"), split.enabled ? split.pos : -1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      // Update live GPU thumbnails straight from each node's real FBO output (~8 Hz)
      if (visible && studio.isOpen() && (lastThumbTime < 0 || Math.abs(simTime - lastThumbTime) > 0.12)) {
        lastThumbTime = simTime;
        gl.useProgram(blitProg);
        const texLoc = gl.getUniformLocation(blitProg, "uTex");
        for (const [nid, t] of nodeTex.entries()) {
          const cv = studio.getThumbCanvas(nid);
          if (!cv) continue;
          thumbBaker.renderTile(() => {
            gl.useProgram(blitProg);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.uniform1i(texLoc, 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          }, cv);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
      }
    },
  };
}
