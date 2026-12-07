// Expression-graph GLSL compiler (used by Shader Graph 3D & Texture Studio) + Live Node Thumbnail Atlas renderer.
import { castGlsl, glslFloat, hexToVec3Glsl } from "./types.js";
import { topoSort } from "./model.js";

function safeVar(nodeId, portId) {
  return `v_${String(nodeId).replace(/[^a-zA-Z0-9_]/g, "_")}_${String(portId).replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

/**
 * Compiles a node graph into GLSL declarations and output expressions.
 * Also collects per-node preview expressions so ONE single preview shader can
 * render live 64x48 GPU thumbnails for every node in the graph!
 */
export function compileExpressionGraph(graph, nodeDefs, { contextVars = {} } = {}) {
  const order = topoSort(graph, nodeDefs);
  const incoming = new Map();
  for (const e of graph.edges) {
    incoming.set(`${e.toNode}:${e.toPort}`, e);
  }

  const varInfo = new Map(); // "nodeId:portId" -> { expr, type }
  const lines = [];
  const previewItems = []; // { nodeId, exprVec3 }
  let outputNode = null;
  let outputInputs = {};

  for (const node of order) {
    const def = nodeDefs[node.type];
    if (!def) continue;

    // Resolve each input port (connected wire or default inline value/param)
    const inputs = {};
    for (const inp of (def.inputs || [])) {
      const edge = incoming.get(`${node.id}:${inp.id}`);
      if (edge) {
        const src = varInfo.get(`${edge.fromNode}:${edge.fromPort}`);
        if (src) {
          inputs[inp.id] = castGlsl(src.expr, src.type, inp.type);
          continue;
        }
      }
      // Fallback: param value if same id exists, else default expression
      const pDef = (def.params || []).find(p => p.id === inp.id);
      if (pDef) {
        const val = node.params?.[pDef.id] ?? pDef.default;
        inputs[inp.id] = pDef.kind === "color" ? hexToVec3Glsl(val) : glslFloat(val);
      } else if (typeof inp.defaultExpr === "function") {
        inputs[inp.id] = inp.defaultExpr(contextVars);
      } else if (typeof inp.defaultExpr === "string") {
        inputs[inp.id] = inp.defaultExpr;
      } else if (inp.type === "vec2") {
        inputs[inp.id] = contextVars.uv || "vUv";
      } else if (inp.type === "vec3" || inp.type === "color") {
        inputs[inp.id] = inp.defaultHex ? hexToVec3Glsl(inp.defaultHex) : "vec3(0.0)";
      } else if (inp.type === "vec4") {
        inputs[inp.id] = "vec4(0.0, 0.0, 0.0, 1.0)";
      } else {
        inputs[inp.id] = glslFloat(inp.default ?? 0.0);
      }
    }

    if (def.isOutput) {
      outputNode = node;
      outputInputs = inputs;
      continue;
    }

    const params = {};
    for (const p of (def.params || [])) {
      params[p.id] = node.params?.[p.id] ?? p.default;
    }

    const emitResult = def.emit({ id: node.id, inputs, params, ctx: contextVars, safeVar: (p) => safeVar(node.id, p) });
    if (emitResult.code) {
      lines.push(`  // ${def.labelEn} (${node.id})`);
      for (const ln of emitResult.code.split("\n")) {
        if (ln.trim()) lines.push("  " + ln.trim());
      }
    }

    const outPorts = def.outputs || [];
    for (const outP of outPorts) {
      const expr = emitResult.outputs?.[outP.id];
      if (!expr) continue;
      const vName = safeVar(node.id, outP.id);
      const glType = outP.type === "color" ? "vec3" : outP.type;
      lines.push(`  ${glType} ${vName} = ${expr};`);
      varInfo.set(`${node.id}:${outP.id}`, { expr: vName, type: outP.type });
    }

    // Pick primary output for live thumbnail preview
    const primary = outPorts[0];
    if (primary && def.preview !== false) {
      const info = varInfo.get(`${node.id}:${primary.id}`);
      if (info) {
        let pv;
        if (info.type === "float") pv = `vec3(clamp(${info.expr}, 0.0, 1.0))`;
        else if (info.type === "vec2") pv = `vec3(fract(${info.expr}), 0.35)`;
        else if (info.type === "vec4") pv = `clamp((${info.expr}).rgb, 0.0, 1.0)`;
        else pv = `clamp(${info.expr}, 0.0, 1.0)`;
        previewItems.push({ nodeId: node.id, exprVec3: pv });
      }
    }
  }

  return {
    body: lines.join("\n"),
    outputNode,
    outputInputs,
    previewItems,
    varInfo,
  };
}

/**
 * Renders live 64x48 thumbnails for all expression-graph nodes in ONE tiny offscreen FBO pass,
 * then copies each tile directly onto the node's <canvas> element.
 */
export function createThumbnailBaker(gl, { tileW = 64, tileH = 48 } = {}) {
  const fbo = gl.createFramebuffer();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tileW, tileH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const pixels = new Uint8Array(tileW * tileH * 4);
  const flipBuf = new Uint8ClampedArray(tileW * tileH * 4);
  const imgData = new ImageData(flipBuf, tileW, tileH);

  function copyPixelsFlippedToCanvas(canvas2d) {
    const ctx = canvas2d.getContext("2d");
    if (!ctx) return;
    if (canvas2d.width !== tileW || canvas2d.height !== tileH) {
      canvas2d.width = tileW;
      canvas2d.height = tileH;
    }
    const rowBytes = tileW * 4;
    for (let y = 0; y < tileH; y++) {
      const srcOff = (tileH - 1 - y) * rowBytes;
      const dstOff = y * rowBytes;
      flipBuf.set(pixels.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return {
    tileW,
    tileH,
    renderTile(drawFn, targetCanvas) {
      if (!targetCanvas) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, tileW, tileH);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      drawFn();
      gl.readPixels(0, 0, tileW, tileH, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      copyPixelsFlippedToCanvas(targetCanvas);
    },
    dispose() {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
    },
  };
}
