// FX Lab #42: Texture Studio — Seamless Procedural PBR Material & Normal-Map Generator (Substance Designer / Werkkzeug style).
import { clamp, FULL_VS, linkProgram, makeLookAt, makePerspective, cameraBasisFromOrbit } from "../../src/gl-utils.js";
import { glslFloat } from "../../src/node-graph/types.js";
import { createGraphStore } from "../../src/node-graph/model.js";
import { compileExpressionGraph, createThumbnailBaker } from "../../src/node-graph/compiler.js";
import { createNodeGraphStudio } from "../../src/node-graph/ui.js";
import { buildSphereMesh, buildRoundedBoxMesh } from "../shadergraph/meshes.js?v=1";
import { TEX_GLSL_LIB, TEX_NODES, TX_PRESETS } from "./nodes.js?v=1";

const NORMAL_BAKE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPbr;
uniform float uStrength;
uniform float uTexSize;
out vec4 fragColor;
void main() {
  float d = 1.0 / max(uTexSize, 64.0);
  float tl = texture(uPbr, fract(vUv + vec2(-d,  d))).r;
  float t  = texture(uPbr, fract(vUv + vec2( 0., d))).r;
  float tr = texture(uPbr, fract(vUv + vec2( d,  d))).r;
  float l  = texture(uPbr, fract(vUv + vec2(-d,  0.))).r;
  float r  = texture(uPbr, fract(vUv + vec2( d,  0.))).r;
  float bl = texture(uPbr, fract(vUv + vec2(-d, -d))).r;
  float b  = texture(uPbr, fract(vUv + vec2( 0.,-d))).r;
  float br = texture(uPbr, fract(vUv + vec2( d, -d))).r;
  float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  float gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
  vec3 n = normalize(vec3(-gx * uStrength, -gy * uStrength, 1.0));
  fragColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

const VIEW_2D_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uAlbedo;
uniform sampler2D uPbr;
uniform sampler2D uNormal;
uniform sampler2D uEmissive;
uniform vec2 uRes;
uniform int uMapMode; // 0=Lit 2x2, 1=Albedo, 2=Normal, 3=Height, 4=Roughness, 5=Metallic
uniform float uShiftX;
out vec4 fragColor;
void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = vUv - vec2(0.5 - uShiftX * 0.5, 0.5);
  vec2 uv = p * vec2(aspect, 1.0) * 1.9 + 0.5;
  vec3 alb = texture(uAlbedo, uv).rgb;
  vec4 pbr = texture(uPbr, uv);
  vec3 nrm = texture(uNormal, uv).rgb;
  vec3 em  = texture(uEmissive, uv).rgb;
  vec3 col = alb;
  if (uMapMode == 0) {
    vec3 N = normalize(nrm * 2.0 - 1.0);
    vec3 L = normalize(vec3(0.55, 0.62, 0.72));
    float diff = max(dot(N, L), 0.0);
    vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
    float spec = pow(max(dot(N, H), 0.0), mix(96.0, 6.0, pbr.g)) * mix(0.25, 0.9, pbr.b);
    col = alb * (0.28 + 0.85 * diff) + mix(vec3(1.0), alb, pbr.b) * spec * (1.1 - pbr.g * 0.7) + em * 1.6;
    col = col / (1.0 + col * 0.28);
  } else if (uMapMode == 2) {
    col = nrm;
  } else if (uMapMode == 3) {
    col = vec3(pbr.r);
  } else if (uMapMode == 4) {
    col = vec3(pbr.g);
  } else if (uMapMode == 5) {
    col = vec3(pbr.b);
  }
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const MESH_3D_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uShiftX;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec3 wp = (uModel * vec4(aPos, 1.0)).xyz;
  vWorldPos = wp;
  vNormal = normalize(mat3(uModel) * aNormal);
  vUv = aUv;
  vec4 clip = uViewProj * vec4(wp, 1.0);
  clip.x -= uShiftX * clip.w;
  gl_Position = clip;
}
`;

const MESH_3D_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
uniform sampler2D uAlbedo;
uniform sampler2D uPbr;
uniform sampler2D uNormal;
uniform sampler2D uEmissive;
uniform vec3 uCamPos;
uniform float uUvTile;
out vec4 fragColor;

mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-6);
  return mat3(T * invmax, B * invmax, N);
}

vec3 envLight(vec3 R, float rough) {
  float h = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 sky = mix(vec3(0.11, 0.11, 0.17), vec3(0.45, 0.50, 0.65), h);
  sky += vec3(1.05, 0.96, 0.84) * pow(max(dot(R, normalize(vec3(0.65, 0.72, 0.55))), 0.0), mix(34.0, 3.0, rough));
  sky += vec3(0.32, 0.74, 1.0) * pow(max(dot(R, normalize(vec3(-0.75, 0.2, 0.45))), 0.0), mix(20.0, 3.0, rough));
  return sky;
}

void main() {
  vec2 uv = vUv * uUvTile;
  vec3 baseCol = pow(texture(uAlbedo, uv).rgb, vec3(2.2));
  vec4 pbr = texture(uPbr, uv);
  vec3 mapN = texture(uNormal, uv).rgb * 2.0 - 1.0;
  vec3 emitCol = pow(texture(uEmissive, uv).rgb, vec3(2.2)) * 2.4;
  float height = pbr.r;
  float rough = clamp(pbr.g, 0.06, 1.0);
  float metallic = clamp(pbr.b, 0.0, 1.0);

  vec3 Ngeom = normalize(vNormal);
  mat3 TBN = cotangentFrame(Ngeom, vWorldPos, uv);
  vec3 N = normalize(TBN * mapN);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(vec3(0.62, 0.75, 0.58));
  vec3 H = normalize(V + L);

  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  vec3 F0 = mix(vec3(0.04), baseCol, metallic);
  float a = rough * rough, a2 = a * a;
  float dDen = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * dDen * dDen + 0.0001);
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
  vec3 spec = (D * G * F) / (4.0 * NdotV * NdotL + 0.001);
  vec3 kD = (1.0 - F) * (1.0 - metallic);

  float ao = 0.55 + 0.45 * height;
  vec3 direct = (kD * baseCol / 3.14159 + spec) * vec3(2.6, 2.5, 2.35) * NdotL;
  vec3 envSpec = envLight(reflect(-V, N), rough) * (F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - NdotV, 5.0));
  vec3 envDiff = envLight(N, 0.95) * baseCol * (1.0 - metallic) * 0.58 * ao;
  vec3 hdr = direct + envDiff + envSpec * 0.92 * ao + emitCol;
  vec3 mapped = clamp((hdr * (2.51 * hdr + 0.03)) / (hdr * (2.43 * hdr + 0.59) + 0.14), 0.0, 1.0);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
`;

const BG_STUDIO_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uShiftX;
out vec4 fragColor;
void main() {
  vec2 p = vUv - vec2(0.5 - uShiftX * 0.5, 0.5);
  float r = length(p * vec2(1.4, 1.0));
  vec3 col = mix(vec3(0.08, 0.08, 0.13), vec3(0.16, 0.15, 0.24), smoothstep(0.0, 1.0, vUv.y));
  col += vec3(0.28, 0.25, 0.42) * exp(-r * r * 3.2) * 0.45;
  fragColor = vec4(col, 1.0);
}
`;

const PRESENT_SPLIT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uLeft;
uniform sampler2D uRight;
uniform float uSplitX;
out vec4 fragColor;
void main() {
  bool leftSide = (uSplitX > 0.0 && vUv.x < uSplitX);
  fragColor = leftSide ? texture(uLeft, vUv) : texture(uRight, vUv);
}
`;

function createTexTarget(gl, size, wrap = gl.REPEAT) {
  const fbo = gl.createFramebuffer();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, size };
}

function createScreenTarget(gl, w, h, withDepth = false) {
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
  let rbo = null;
  if (withDepth) {
    rbo = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rbo);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rbo);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, rbo, w, h };
}

function buildBakeShaders(graph) {
  const comp = compileExpressionGraph(graph, TEX_NODES, { contextVars: { uv: "vUv" } });
  const albedoExpr = `clamp(${comp.outputInputs.albedo || "vec3(0.55)"}, 0.0, 1.0)`;
  const heightExpr = `clamp(${comp.outputInputs.height || "0.5"}, 0.0, 1.0)`;
  const roughExpr = `clamp(${comp.outputInputs.roughness || "0.55"}, 0.06, 1.0)`;
  const metalExpr = `clamp(${comp.outputInputs.metallic || "0.0"}, 0.0, 1.0)`;
  const emitExpr = `clamp(${comp.outputInputs.emissive || "vec3(0.0)"}, 0.0, 1.0)`;

  const bakeFs = `#version 300 es
precision highp float;
in vec2 vUv;
uniform int uChannel; // 0=Albedo, 1=PBR(H,R,M,1), 2=Emissive
out vec4 fragColor;
${TEX_GLSL_LIB}
void main() {
${comp.body}
  if (uChannel == 0) fragColor = vec4(${albedoExpr}, 1.0);
  else if (uChannel == 1) fragColor = vec4(${heightExpr}, ${roughExpr}, ${metalExpr}, 1.0);
  else fragColor = vec4(${emitExpr}, 1.0);
}
`;

  const cases = comp.previewItems.map((it, i) => `  if (uPreviewId == ${i}) col = ${it.exprVec3};`).join("\n");
  const thumbFs = `#version 300 es
precision highp float;
in vec2 vUv;
uniform int uPreviewId;
out vec4 fragColor;
${TEX_GLSL_LIB}
void main() {
${comp.body}
  vec3 col = vec3(0.2);
${cases}
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  return {
    bakeFs,
    thumbFs,
    previewItems: comp.previewItems,
    normalStr: Number(comp.outputNode?.params?.normalStr ?? 3.4),
  };
}

export async function createTexgraphEffect(gl, { canvas } = {}) {
  const normalProg = linkProgram(gl, FULL_VS, NORMAL_BAKE_FS);
  const view2dProg = linkProgram(gl, FULL_VS, VIEW_2D_FS);
  const mesh3dProg = linkProgram(gl, MESH_3D_VS, MESH_3D_FS);
  const bgProg = linkProgram(gl, FULL_VS, BG_STUDIO_FS);
  const splitProg = linkProgram(gl, FULL_VS, PRESENT_SPLIT_FS);

  const sphere = buildSphereMesh(gl, 72, 48, 1.08);
  const cube = buildRoundedBoxMesh(gl, 20, 1.56, 0.16);

  const MAP_SIZE = 512;
  const albedoT = createTexTarget(gl, MAP_SIZE);
  const pbrT = createTexTarget(gl, MAP_SIZE);
  const emitT = createTexTarget(gl, MAP_SIZE);
  const normalT = createTexTarget(gl, MAP_SIZE);

  const store = createGraphStore(TEX_NODES, TX_PRESETS[0].graph);
  const thumbBaker = createThumbnailBaker(gl, { tileW: 64, tileH: 48 });

  let presetIdx = 0;
  let viewMode = "3d_sphere"; // 3d_sphere | 3d_cube | 2d_lit | 2d_albedo | 2d_normal | 2d_height | 2d_rough
  let simTime = 0;
  let spinY = 0;
  let visible = false;
  let studioWidthPx = 0;
  let bakeProg = null;
  let thumbProg = null;
  let previewItems = [];
  let normalStr = 3.4;
  let lastGeneratedGlsl = "";
  let dirtyBake = true;
  let screen2d = null;
  let screen3d = null;

  function ensureScreenFbos(w, h) {
    if (screen2d && screen2d.w === w && screen2d.h === h) return;
    for (const s of [screen2d, screen3d]) {
      if (!s) continue;
      gl.deleteFramebuffer(s.fbo);
      gl.deleteTexture(s.tex);
      if (s.rbo) gl.deleteRenderbuffer(s.rbo);
    }
    screen2d = createScreenTarget(gl, w, h, false);
    screen3d = createScreenTarget(gl, w, h, true);
  }

  function bakeAllMaps() {
    dirtyBake = false;
    try {
      const built = buildBakeShaders(store.getState());
      const nextBake = linkProgram(gl, FULL_VS, built.bakeFs);
      const nextThumb = linkProgram(gl, FULL_VS, built.thumbFs);
      if (bakeProg) gl.deleteProgram(bakeProg);
      if (thumbProg) gl.deleteProgram(thumbProg);
      bakeProg = nextBake;
      thumbProg = nextThumb;
      previewItems = built.previewItems;
      normalStr = built.normalStr;
      lastGeneratedGlsl = `// === SEAMLESS PBR MAP GENERATOR ===\n${built.bakeFs}\n// === SOBEL NORMAL MAP BAKER ===\n${NORMAL_BAKE_FS}`;

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(bakeProg);
      const chLoc = gl.getUniformLocation(bakeProg, "uChannel");

      const targets = [albedoT, pbrT, emitT];
      for (let i = 0; i < 3; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets[i].fbo);
        gl.viewport(0, 0, MAP_SIZE, MAP_SIZE);
        gl.uniform1i(chLoc, i);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindTexture(gl.TEXTURE_2D, targets[i].tex);
        gl.generateMipmap(gl.TEXTURE_2D);
      }

      // Bake seamless tangent-space Normal Map from Height (pbrT.r)
      gl.bindFramebuffer(gl.FRAMEBUFFER, normalT.fbo);
      gl.viewport(0, 0, MAP_SIZE, MAP_SIZE);
      gl.useProgram(normalProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pbrT.tex);
      gl.uniform1i(gl.getUniformLocation(normalProg, "uPbr"), 0);
      gl.uniform1f(gl.getUniformLocation(normalProg, "uStrength"), normalStr);
      gl.uniform1f(gl.getUniformLocation(normalProg, "uTexSize"), MAP_SIZE);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindTexture(gl.TEXTURE_2D, normalT.tex);
      gl.generateMipmap(gl.TEXTURE_2D);

      // Update live GPU thumbnails once per edit (static procedural maps -> super fast!)
      gl.useProgram(thumbProg);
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

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      studio.setCompileStatus(true);
    } catch (err) {
      console.error("[texgraph]", err);
      studio.setCompileStatus(false, String(err.message || err).slice(0, 48));
    }
  }

  function exportPbrMapPng(channel) {
    // Export crisp 512x512 seamless PNG straight from baked GPU FBO!
    const mapInfo = {
      albedo:    { target: albedoT, mode: "rgb",  name: "albedo" },
      normal:    { target: normalT, mode: "rgb",  name: "normal" },
      height:    { target: pbrT,    mode: "r",    name: "height" },
      roughness: { target: pbrT,    mode: "g",    name: "roughness" },
      metallic:  { target: pbrT,    mode: "b",    name: "metallic" },
    }[channel] || { target: albedoT, mode: "rgb", name: "albedo" };

    const sz = mapInfo.target.size;
    const buf = new Uint8Array(sz * sz * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, mapInfo.target.fbo);
    gl.readPixels(0, 0, sz, sz, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const cv = document.createElement("canvas");
    cv.width = sz;
    cv.height = sz;
    const ctx = cv.getContext("2d");
    const img = ctx.createImageData(sz, sz);
    const out = img.data;
    for (let y = 0; y < sz; y++) {
      const sy = sz - 1 - y;
      for (let x = 0; x < sz; x++) {
        const si = (sy * sz + x) * 4;
        const di = (y * sz + x) * 4;
        if (mapInfo.mode === "rgb") {
          out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = 255;
        } else {
          const ch = mapInfo.mode === "r" ? buf[si] : (mapInfo.mode === "g" ? buf[si + 1] : buf[si + 2]);
          out[di] = ch; out[di + 1] = ch; out[di + 2] = ch; out[di + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    const a = document.createElement("a");
    a.href = cv.toDataURL("image/png");
    a.download = `fxlab-tex-${TX_PRESETS[presetIdx]?.id || "custom"}-${mapInfo.name}.png`;
    a.click();
  }

  const studio = createNodeGraphStudio({
    appId: "texgraph",
    store,
    nodeDefs: TEX_NODES,
    getLang: () => document.documentElement.lang || "en",
    getGeneratedCode: () => lastGeneratedGlsl,
    onExportPng: () => exportPbrMapPng("albedo"),
    buildSubbar(el, isPlFn) {
      const isPl = isPlFn();
      el.innerHTML = `
        <div class="ng-subbar-group">
          <label>${isPl ? "Podgląd" : "View"}</label>
          <select class="ng-select" data-tx-view>
            <option value="3d_sphere"${viewMode === "3d_sphere" ? " selected" : ""}>${isPl ? "3D Kula PBR" : "3D PBR Sphere"}</option>
            <option value="3d_cube"${viewMode === "3d_cube" ? " selected" : ""}>${isPl ? "3D Kostka PBR" : "3D PBR Cube"}</option>
            <option value="2d_lit"${viewMode === "2d_lit" ? " selected" : ""}>${isPl ? "2D Bezszwowy (2×2)" : "2D Seamless (2×2)"}</option>
            <option value="2d_albedo"${viewMode === "2d_albedo" ? " selected" : ""}>Albedo</option>
            <option value="2d_normal"${viewMode === "2d_normal" ? " selected" : ""}>Normal Map</option>
            <option value="2d_height"${viewMode === "2d_height" ? " selected" : ""}>Height</option>
            <option value="2d_rough"${viewMode === "2d_rough" ? " selected" : ""}>Roughness</option>
          </select>
        </div>
        <div class="ng-subbar-group">
          <label>${isPl ? "Eksport PBR" : "Export PBR"}</label>
          <button type="button" class="ng-btn" data-ex="albedo">Albedo</button>
          <button type="button" class="ng-btn" data-ex="normal">Normal</button>
          <button type="button" class="ng-btn" data-ex="height">Height</button>
          <button type="button" class="ng-btn" data-ex="roughness">Rough</button>
        </div>
      `;
      el.querySelector("[data-tx-view]").addEventListener("change", (ev) => {
        viewMode = ev.target.value;
      });
      el.querySelectorAll("[data-ex]").forEach(btn => {
        btn.addEventListener("click", () => exportPbrMapPng(btn.dataset.ex));
      });
    },
    onWidthChange(w) { studioWidthPx = w; },
    onDomRebuild() { dirtyBake = true; },
  });

  store.subscribe((_st, reason) => {
    if (reason !== "layout") dirtyBake = true;
  });

  bakeAllMaps();

  function draw2dToCurrentFbo(w, h, shiftX, mapMode) {
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(view2dProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, albedoT.tex);
    gl.uniform1i(gl.getUniformLocation(view2dProg, "uAlbedo"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, pbrT.tex);
    gl.uniform1i(gl.getUniformLocation(view2dProg, "uPbr"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, normalT.tex);
    gl.uniform1i(gl.getUniformLocation(view2dProg, "uNormal"), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, emitT.tex);
    gl.uniform1i(gl.getUniformLocation(view2dProg, "uEmissive"), 3);
    gl.uniform2f(gl.getUniformLocation(view2dProg, "uRes"), w, h);
    gl.uniform1i(gl.getUniformLocation(view2dProg, "uMapMode"), mapMode);
    gl.uniform1f(gl.getUniformLocation(view2dProg, "uShiftX"), shiftX);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function draw3dToCurrentFbo(w, h, shiftX, cam) {
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(bgProg);
    gl.uniform1f(gl.getUniformLocation(bgProg, "uShiftX"), shiftX);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const basis = cameraBasisFromOrbit(cam.yaw, cam.pitch, cam.dist, cam.lookY);
    const view = makeLookAt(basis.pos, basis.target, [0, 1, 0]);
    const proj = makePerspective((cam.fovDeg || 44) * Math.PI / 180, w / Math.max(1, h), 0.1, 30.0);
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
    const model = new Float32Array([cs, 0, sn, 0, 0, 1, 0, 0, -sn, 0, cs, 0, 0, 0, 0, 1]);

    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(mesh3dProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, albedoT.tex);
    gl.uniform1i(gl.getUniformLocation(mesh3dProg, "uAlbedo"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, pbrT.tex);
    gl.uniform1i(gl.getUniformLocation(mesh3dProg, "uPbr"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, normalT.tex);
    gl.uniform1i(gl.getUniformLocation(mesh3dProg, "uNormal"), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, emitT.tex);
    gl.uniform1i(gl.getUniformLocation(mesh3dProg, "uEmissive"), 3);
    gl.uniformMatrix4fv(gl.getUniformLocation(mesh3dProg, "uViewProj"), false, vp);
    gl.uniformMatrix4fv(gl.getUniformLocation(mesh3dProg, "uModel"), false, model);
    gl.uniform3fv(gl.getUniformLocation(mesh3dProg, "uCamPos"), basis.pos);
    gl.uniform1f(gl.getUniformLocation(mesh3dProg, "uShiftX"), shiftX);
    gl.uniform1f(gl.getUniformLocation(mesh3dProg, "uUvTile"), viewMode === "3d_cube" ? 1.0 : 2.0);

    const mesh = viewMode === "3d_cube" ? cube : sphere;
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0);
    gl.bindVertexArray(null);
  }

  return {
    id: "texgraph",
    defaultCamera: { yaw: 0.45, pitch: 0.24, dist: 4.55, lookY: 0.0, fovDeg: 44, autoOrbitSpeed: 0.14 },
    camLimits: { minDist: 2.2, maxDist: 7.5, minPitch: -1.1, maxPitch: 1.25 },

    setVisible(isVis) {
      visible = !!isVis;
      studio.setVisible(visible);
      if (visible) dirtyBake = true;
    },

    enterStep(idx) {
      presetIdx = clamp(idx, 0, TX_PRESETS.length - 1);
      store.load(TX_PRESETS[presetIdx].graph, { resetHistory: true });
      dirtyBake = true;
    },

    triggerAction(actionId) {
      if (actionId === "graph") studio.setOpen(!studio.isOpen());
    },

    isActionActive(actionId) {
      return actionId === "graph" ? studio.isOpen() : false;
    },

    getTechBadge() {
      const st = store.getState();
      return `SEAMLESS PBR STUDIO · ${MAP_SIZE}×${MAP_SIZE} · ${st.nodes.length} NODES`;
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
      store.load(TX_PRESETS[presetIdx].graph, { resetHistory: true });
      dirtyBake = true;
    },

    resize() {},

    update(dt, paused) {
      if (paused) return;
      simTime += dt;
      spinY += dt * 0.22;
    },

    render(w, h, _step, split, cam) {
      if (dirtyBake) bakeAllMaps();
      const shiftX = studioWidthPx > 0 ? clamp(studioWidthPx / Math.max(window.innerWidth, 1), 0, 0.72) : 0;

      if (split.enabled) {
        ensureScreenFbos(w, h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, screen2d.fbo);
        gl.viewport(0, 0, w, h);
        const m2d = viewMode === "2d_normal" ? 2 : (viewMode === "2d_height" ? 3 : (viewMode === "2d_rough" ? 4 : 0));
        draw2dToCurrentFbo(w, h, shiftX, m2d);

        gl.bindFramebuffer(gl.FRAMEBUFFER, screen3d.fbo);
        gl.viewport(0, 0, w, h);
        draw3dToCurrentFbo(w, h, shiftX, cam);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(splitProg);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, screen2d.tex);
        gl.uniform1i(gl.getUniformLocation(splitProg, "uLeft"), 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, screen3d.tex);
        gl.uniform1i(gl.getUniformLocation(splitProg, "uRight"), 1);
        gl.uniform1f(gl.getUniformLocation(splitProg, "uSplitX"), split.pos);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        if (viewMode.startsWith("2d_")) {
          const mapIdx = { "2d_lit": 0, "2d_albedo": 1, "2d_normal": 2, "2d_height": 3, "2d_rough": 4 }[viewMode] ?? 0;
          draw2dToCurrentFbo(w, h, shiftX, mapIdx);
        } else {
          draw3dToCurrentFbo(w, h, shiftX, cam);
        }
      }
    },
  };
}
