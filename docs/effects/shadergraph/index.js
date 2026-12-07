// FX Lab #40: Shader Graph 3D — Visual Node-Based PBR & Vertex Displacement Shader Editor (WebGL2).
import { clamp, FULL_VS, linkProgram, makeLookAt, makePerspective, cameraBasisFromOrbit } from "../../src/gl-utils.js";
import { glslFloat } from "../../src/node-graph/types.js";
import { createGraphStore } from "../../src/node-graph/model.js";
import { compileExpressionGraph, createThumbnailBaker } from "../../src/node-graph/compiler.js";
import { createNodeGraphStudio } from "../../src/node-graph/ui.js";
import { SHADER_GRAPH_GLSL_LIB, SHADER_NODES, SG_PRESETS } from "./nodes.js?v=1";
import { buildSphereMesh, buildTorusKnotMesh, buildCrystalMesh, buildWavyPlaneMesh } from "./meshes.js?v=1";

const BG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform int uEnv;
uniform float uShiftX;
out vec4 fragColor;
void main() {
  vec2 p = vUv - vec2(0.5 - uShiftX * 0.5, 0.5);
  float r = length(p * vec2(1.4, 1.0));
  vec3 topC, botC, glowC;
  if (uEnv == 1) {
    topC = vec3(0.03, 0.04, 0.10);
    botC = vec3(0.09, 0.04, 0.14);
    glowC = vec3(0.0, 0.35, 0.45);
  } else if (uEnv == 2) {
    topC = vec3(0.08, 0.05, 0.09);
    botC = vec3(0.18, 0.08, 0.05);
    glowC = vec3(0.55, 0.22, 0.08);
  } else {
    topC = vec3(0.07, 0.07, 0.12);
    botC = vec3(0.14, 0.13, 0.21);
    glowC = vec3(0.24, 0.22, 0.36);
  }
  vec3 col = mix(botC, topC, smoothstep(0.0, 1.0, vUv.y));
  col += glowC * exp(-r * r * 3.4) * 0.42;
  // Subtle studio grid floor hint
  float grid = smoothstep(0.26, 0.0, vUv.y) * 0.06;
  col += vec3(0.6, 0.7, 0.9) * grid;
  fragColor = vec4(col, 1.0);
}
`;

function buildShadersFromGraph(graph) {
  const comp = compileExpressionGraph(graph, SHADER_NODES, { contextVars: { uv: "vUv" } });
  const outParams = comp.outputNode?.params || {};
  const emitGain = glslFloat(outParams.emitGain ?? 1.8);
  const dispGain = glslFloat(outParams.dispGain ?? 0.12);

  const baseColorExpr = comp.outputInputs.baseColor || "vec3(0.22, 0.74, 0.97)";
  const emissionExpr = comp.outputInputs.emission || "vec3(0.0)";
  const metallicExpr = `clamp(${comp.outputInputs.metallic || "0.15"}, 0.0, 1.0)`;
  const roughnessExpr = `clamp(${comp.outputInputs.roughness || "0.32"}, 0.05, 1.0)`;
  const dispExpr = comp.outputInputs.disp || "0.0";

  const vsSrc = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform vec3 uCamPos;
uniform float uShiftX;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
${SHADER_GRAPH_GLSL_LIB}
void main() {
  vec3 wp = (uModel * vec4(aPos, 1.0)).xyz;
  vec3 wn = normalize(mat3(uModel) * aNormal);
  vWorldPos = wp;
  vNormal = wn;
  vUv = aUv;
${comp.body}
  float disp = (${dispExpr}) * ${dispGain};
  wp += wn * disp;
  vWorldPos = wp;
  vec4 clip = uViewProj * vec4(wp, 1.0);
  clip.x -= uShiftX * clip.w;
  gl_Position = clip;
}
`;

  const fsSrc = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
uniform float uTime;
uniform vec3 uCamPos;
uniform int uEnv;
uniform float uSplitX;
uniform float uCanvasW;
out vec4 fragColor;
${SHADER_GRAPH_GLSL_LIB}

vec3 envIrradiance(vec3 R, float rough, int env) {
  float h = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  if (env == 1) {
    vec3 sky = mix(vec3(0.10, 0.03, 0.16), vec3(0.03, 0.48, 0.65), h);
    sky += vec3(0.95, 0.15, 0.58) * pow(max(dot(R, normalize(vec3(-0.7, 0.25, 0.5))), 0.0), mix(24.0, 3.0, rough));
    sky += vec3(0.10, 0.92, 0.98) * pow(max(dot(R, normalize(vec3(0.75, 0.35, 0.3))), 0.0), mix(28.0, 3.0, rough));
    return sky;
  } else if (env == 2) {
    vec3 sky = mix(vec3(0.16, 0.08, 0.05), vec3(0.85, 0.42, 0.18), pow(h, 0.7));
    sky += vec3(1.0, 0.85, 0.55) * pow(max(dot(R, normalize(vec3(0.65, 0.35, 0.6))), 0.0), mix(30.0, 3.0, rough));
    return sky;
  }
  vec3 sky = mix(vec3(0.12, 0.12, 0.18), vec3(0.42, 0.46, 0.60), h);
  sky += vec3(1.0, 0.96, 0.88) * pow(max(dot(R, normalize(vec3(0.6, 0.75, 0.5))), 0.0), mix(26.0, 3.0, rough));
  sky += vec3(0.35, 0.68, 0.95) * pow(max(dot(R, normalize(vec3(-0.75, 0.2, 0.45))), 0.0), mix(18.0, 3.0, rough));
  return sky;
}

vec3 acesTone(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 Ngeom = normalize(vNormal);
  vec3 dpdx = dFdx(vWorldPos);
  vec3 dpdy = dFdy(vWorldPos);
  vec3 Nflat = normalize(cross(dpdx, dpdy));
  if (dot(Nflat, Ngeom) < 0.0) Nflat = -Nflat;
  vec3 N = normalize(mix(Ngeom, Nflat, ${Number(outParams.dispGain ?? 0) > 0.01 ? "0.62" : "0.0"}));
  vec3 V = normalize(uCamPos - vWorldPos);

  bool isRawLeft = (uSplitX > 0.0 && (gl_FragCoord.x / max(uCanvasW, 1.0)) < uSplitX);
  if (isRawLeft) {
    vec3 L1 = normalize(vec3(0.65, 0.8, 0.55));
    vec3 L2 = normalize(vec3(-0.7, 0.3, -0.4));
    float ndl = max(dot(Ngeom, L1), 0.0) * 0.85 + max(dot(Ngeom, L2), 0.0) * 0.25;
    vec3 clay = vec3(0.46, 0.44, 0.42) * (0.24 + ndl);
    float rim = pow(1.0 - max(dot(Ngeom, V), 0.0), 3.0) * 0.16;
    fragColor = vec4(pow(acesTone(clay + rim), vec3(1.0 / 2.2)), 1.0);
    return;
  }

${comp.body}

  vec3 baseCol = pow(clamp(${baseColorExpr}, 0.0, 1.0), vec3(2.2));
  vec3 emitCol = pow(max(${emissionExpr}, vec3(0.0)), vec3(1.6)) * ${emitGain};
  float metallic = ${metallicExpr};
  float rough = ${roughnessExpr};

  vec3 F0 = mix(vec3(0.04), baseCol, metallic);
  vec3 L = normalize(vec3(0.62, 0.78, 0.58));
  vec3 H = normalize(V + L);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  float a = rough * rough;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * denom * denom + 0.0001);
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  vec3 spec = (D * G * F) / (4.0 * NdotV * NdotL + 0.001);
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  vec3 direct = (kD * baseCol / 3.14159 + spec) * vec3(2.4, 2.32, 2.2) * NdotL;

  vec3 R = reflect(-V, N);
  vec3 envSpec = envIrradiance(R, rough, uEnv) * (F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - NdotV, 5.0));
  vec3 envDiff = envIrradiance(N, 0.95, uEnv) * baseCol * (1.0 - metallic) * 0.26;

  vec3 hdr = direct + envDiff + envSpec * 0.78 + emitCol;
  fragColor = vec4(pow(acesTone(hdr), vec3(1.0 / 2.2)), 1.0);
}
`;

  // Single compiled live-thumbnail shader switching on uPreviewId!
  const cases = comp.previewItems.map((it, idx) => `  if (uPreviewId == ${idx}) col = ${it.exprVec3};`).join("\n");
  const thumbFs = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uTime;
uniform int uPreviewId;
out vec4 fragColor;
${SHADER_GRAPH_GLSL_LIB}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  vec3 vNormal = r2 < 1.0 ? normalize(vec3(p, sqrt(max(0.0, 1.0 - r2)))) : normalize(vec3(p, 0.2));
  vec3 vWorldPos = vNormal;
  vec3 uCamPos = vec3(0.0, 0.0, 2.6);
${comp.body}
  vec3 col = vec3(0.15);
${cases}
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  return { vsSrc, fsSrc, thumbFs, previewItems: comp.previewItems };
}

export async function createShadergraphEffect(gl, { canvas } = {}) {
  const bgProg = linkProgram(gl, FULL_VS, BG_FS);
  const meshes = [
    buildSphereMesh(gl, 72, 48, 1.08),
    buildTorusKnotMesh(gl, 140, 36, 2, 3, 0.78, 0.27),
    buildCrystalMesh(gl),
    buildWavyPlaneMesh(gl, 72, 2.35),
  ];
  const MESH_NAMES = [
    { en: "Sphere", pl: "Kula" },
    { en: "Torus Knot", pl: "Węzeł torusa" },
    { en: "Crystal", pl: "Kryształ" },
    { en: "Wave Plane", pl: "Płaszczyzna" },
  ];
  const ENV_NAMES = [
    { en: "Studio", pl: "Studio" },
    { en: "Cyber Neon", pl: "Cyber Neon" },
    { en: "Sunset", pl: "Zachód" },
  ];

  const store = createGraphStore(SHADER_NODES, SG_PRESETS[0].graph);
  const thumbBaker = createThumbnailBaker(gl, { tileW: 64, tileH: 48 });

  let meshIdx = SG_PRESETS[0].mesh;
  let envIdx = SG_PRESETS[0].env;
  let presetIdx = 0;
  let simTime = 0;
  let visible = false;
  let studioWidthPx = 0;
  let mainProg = null;
  let thumbProg = null;
  let previewItems = [];
  let lastGeneratedGlsl = "";
  let dirtyCompile = true;
  let lastThumbTime = -1;
  let spinY = 0;

  function recompile() {
    dirtyCompile = false;
    try {
      const built = buildShadersFromGraph(store.getState());
      const nextMain = linkProgram(gl, built.vsSrc, built.fsSrc);
      const nextThumb = linkProgram(gl, FULL_VS, built.thumbFs);
      if (mainProg) gl.deleteProgram(mainProg);
      if (thumbProg) gl.deleteProgram(thumbProg);
      mainProg = nextMain;
      thumbProg = nextThumb;
      previewItems = built.previewItems;
      lastGeneratedGlsl = `// === VERTEX SHADER ===\n${built.vsSrc}\n// === FRAGMENT SHADER ===\n${built.fsSrc}`;
      studio.setCompileStatus(true);
      lastThumbTime = -1;
    } catch (err) {
      console.error("[shadergraph]", err);
      studio.setCompileStatus(false, String(err.message || err).slice(0, 48));
    }
  }

  const studio = createNodeGraphStudio({
    appId: "shadergraph",
    store,
    nodeDefs: SHADER_NODES,
    getLang: () => document.documentElement.lang || "en",
    getGeneratedCode: () => lastGeneratedGlsl,
    onExportPng: () => {
      if (!canvas) return;
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = `fxlab-shadergraph-${SG_PRESETS[presetIdx]?.id || "custom"}.png`;
      a.click();
    },
    buildSubbar(el, isPlFn) {
      const isPl = isPlFn();
      el.innerHTML = `
        <div class="ng-subbar-group">
          <label>${isPl ? "Bryła" : "Mesh"}</label>
          <select class="ng-select" data-sg-mesh>
            ${MESH_NAMES.map((m, i) => `<option value="${i}"${i === meshIdx ? " selected" : ""}>${isPl ? m.pl : m.en}</option>`).join("")}
          </select>
        </div>
        <div class="ng-subbar-group">
          <label>${isPl ? "Światło" : "Env"}</label>
          <select class="ng-select" data-sg-env>
            ${ENV_NAMES.map((m, i) => `<option value="${i}"${i === envIdx ? " selected" : ""}>${isPl ? m.pl : m.en}</option>`).join("")}
          </select>
        </div>
      `;
      el.querySelector("[data-sg-mesh]").addEventListener("change", (ev) => {
        meshIdx = clamp(parseInt(ev.target.value, 10) || 0, 0, meshes.length - 1);
      });
      el.querySelector("[data-sg-env]").addEventListener("change", (ev) => {
        envIdx = clamp(parseInt(ev.target.value, 10) || 0, 0, ENV_NAMES.length - 1);
      });
    },
    onWidthChange(w) { studioWidthPx = w; },
  });

  store.subscribe((_st, reason) => {
    if (reason !== "layout") dirtyCompile = true;
  });

  recompile();

  function updateThumbnails() {
    if (!thumbProg || !visible || !studio.isOpen()) return;
    gl.useProgram(thumbProg);
    gl.uniform1f(gl.getUniformLocation(thumbProg, "uTime"), simTime);
    const idLoc = gl.getUniformLocation(thumbProg, "uPreviewId");
    for (let i = 0; i < previewItems.length; i++) {
      const cv = studio.getThumbCanvas(previewItems[i].nodeId);
      if (!cv) continue;
      thumbBaker.renderTile(() => {
        gl.useProgram(thumbProg);
        gl.uniform1i(idLoc, i);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }, cv);
    }
  }

  return {
    id: "shadergraph",
    defaultCamera: { yaw: 0.45, pitch: 0.24, dist: 4.55, lookY: 0.0, fovDeg: 44, autoOrbitSpeed: 0.14 },
    camLimits: { minDist: 2.2, maxDist: 8.0, minPitch: -1.1, maxPitch: 1.25 },

    setVisible(isVis) {
      visible = !!isVis;
      studio.setVisible(visible);
    },

    enterStep(idx) {
      presetIdx = clamp(idx, 0, SG_PRESETS.length - 1);
      const p = SG_PRESETS[presetIdx];
      meshIdx = p.mesh;
      envIdx = p.env;
      store.load(p.graph, { resetHistory: true });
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
      return `GLSL NODE GRAPH · ${st.nodes.length} NODES · LIVE PBR`;
    },

    onKeyDown(ev) {
      return studio.handleKeyDown(ev);
    },

    applyUrlParams(params) {
      const g = params?.get("g");
      if (g) studio.applyGraphUrlParam(g);
    },

    getUrlParams() {
      return {};
    },

    onReset() {
      const p = SG_PRESETS[presetIdx];
      meshIdx = p.mesh;
      envIdx = p.env;
      store.load(p.graph, { resetHistory: true });
      studio.refreshSubbar();
    },

    resize() {},

    update(dt, paused) {
      if (paused) return;
      simTime += dt;
      spinY += dt * 0.25;
    },

    render(w, h, _step, split, cam) {
      if (dirtyCompile) recompile();

      const shiftX = studioWidthPx > 0 ? clamp(studioWidthPx / Math.max(window.innerWidth, 1), 0, 0.72) : 0;

      // 1. Background pass
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(bgProg);
      gl.uniform1i(gl.getUniformLocation(bgProg, "uEnv"), envIdx);
      gl.uniform1f(gl.getUniformLocation(bgProg, "uShiftX"), shiftX);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 2. Hero 3D mesh pass
      if (mainProg) {
        const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
        const view = makeLookAt(basis.pos, basis.target, [0, 1, 0]);
        const proj = makePerspective((cam.fovDeg || 44) * Math.PI / 180, w / Math.max(1, h), 0.1, 40.0);

        // Multiply proj * view
        const vp = new Float32Array(16);
        for (let c = 0; c < 4; c++) {
          for (let r = 0; r < 4; r++) {
            vp[c * 4 + r] =
              proj[0 * 4 + r] * view[c * 4 + 0] +
              proj[1 * 4 + r] * view[c * 4 + 1] +
              proj[2 * 4 + r] * view[c * 4 + 2] +
              proj[3 * 4 + r] * view[c * 4 + 3];
          }
        }
        const cs = Math.cos(spinY), sn = Math.sin(spinY);
        const model = new Float32Array([
           cs, 0, sn, 0,
            0, 1,  0, 0,
          -sn, 0, cs, 0,
            0, 0,  0, 1,
        ]);

        gl.enable(gl.DEPTH_TEST);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(mainProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(mainProg, "uViewProj"), false, vp);
        gl.uniformMatrix4fv(gl.getUniformLocation(mainProg, "uModel"), false, model);
        gl.uniform1f(gl.getUniformLocation(mainProg, "uTime"), simTime);
        gl.uniform3fv(gl.getUniformLocation(mainProg, "uCamPos"), basis.pos);
        gl.uniform1i(gl.getUniformLocation(mainProg, "uEnv"), envIdx);
        gl.uniform1f(gl.getUniformLocation(mainProg, "uShiftX"), shiftX);
        gl.uniform1f(gl.getUniformLocation(mainProg, "uSplitX"), split.enabled ? split.pos : -1.0);
        gl.uniform1f(gl.getUniformLocation(mainProg, "uCanvasW"), w);

        const m = meshes[meshIdx] || meshes[0];
        gl.bindVertexArray(m.vao);
        gl.drawElements(gl.TRIANGLES, m.count, m.type, 0);
        gl.bindVertexArray(null);
      }

      // 3. Throttled live GPU preview thumbnails (~10 Hz when Graph Studio is open)
      if (visible && studio.isOpen() && (lastThumbTime < 0 || Math.abs(simTime - lastThumbTime) > 0.10)) {
        lastThumbTime = simTime;
        updateThumbnails();
        // Restore main framebuffer viewport
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
      }
    },
  };
}
