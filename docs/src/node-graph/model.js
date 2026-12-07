// Pure Node Graph state, Undo/Redo history, cycle check, topological sort, auto-layout, and URL/JSON codec.
import { canConnectTypes } from "./types.js";

export function cloneGraph(g) {
  return {
    nodes: g.nodes.map(n => ({
      id: n.id,
      type: n.type,
      x: Math.round(n.x),
      y: Math.round(n.y),
      params: { ...(n.params || {}) },
    })),
    edges: g.edges.map(e => ({
      id: e.id,
      fromNode: e.fromNode,
      fromPort: e.fromPort,
      toNode: e.toNode,
      toPort: e.toPort,
    })),
  };
}

export function createGraphStore(nodeDefs, initialGraph) {
  let state = cloneGraph(initialGraph);
  let past = [];
  let future = [];
  let seq = 1;
  const listeners = new Set();

  function syncSeq() {
    for (const n of state.nodes) {
      const m = /(\d+)$/.exec(n.id);
      if (m) seq = Math.max(seq, parseInt(m[1], 10) + 1);
    }
    for (const e of state.edges) {
      const m = /(\d+)$/.exec(e.id);
      if (m) seq = Math.max(seq, parseInt(m[1], 10) + 1);
    }
  }
  syncSeq();

  function emit(reason = "change") {
    for (const fn of listeners) fn(state, reason);
  }

  function pushHistory() {
    past.push(cloneGraph(state));
    if (past.length > 60) past.shift();
    future = [];
  }

  function nextId(prefix) {
    return `${prefix}_${seq++}`;
  }

  function getNode(id) {
    return state.nodes.find(n => n.id === id) || null;
  }

  function createsCycle(fromNodeId, toNodeId) {
    if (fromNodeId === toNodeId) return true;
    // Check if toNodeId can already reach fromNodeId via existing edges.
    const visited = new Set();
    const stack = [toNodeId];
    while (stack.length) {
      const cur = stack.pop();
      if (cur === fromNodeId) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const e of state.edges) {
        if (e.fromNode === cur) stack.push(e.toNode);
      }
    }
    return false;
  }

  return {
    getState() { return state; },
    canUndo() { return past.length > 0; },
    canRedo() { return future.length > 0; },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    load(graph, { resetHistory = true } = {}) {
      if (resetHistory) { past = []; future = []; }
      else pushHistory();
      state = cloneGraph(graph);
      syncSeq();
      emit("load");
    },

    undo() {
      if (!past.length) return false;
      future.push(cloneGraph(state));
      state = past.pop();
      emit("undo");
      return true;
    },

    redo() {
      if (!future.length) return false;
      past.push(cloneGraph(state));
      state = future.pop();
      emit("redo");
      return true;
    },

    addNode(type, x, y, paramsOverride = null) {
      const def = nodeDefs[type];
      if (!def || def.singleton && state.nodes.some(n => n.type === type)) return null;
      pushHistory();
      const params = {};
      for (const p of (def.params || [])) params[p.id] = p.default;
      if (paramsOverride) Object.assign(params, paramsOverride);
      const node = { id: nextId("n"), type, x: Math.round(x), y: Math.round(y), params };
      state.nodes.push(node);
      emit("topology");
      return node;
    },

    duplicateNode(id) {
      const src = getNode(id);
      if (!src) return null;
      const def = nodeDefs[src.type];
      if (!def || def.singleton || def.isOutput) return null;
      return this.addNode(src.type, src.x + 36, src.y + 36, { ...src.params });
    },

    removeNode(id) {
      const n = getNode(id);
      if (!n) return false;
      const def = nodeDefs[n.type];
      if (def?.isOutput || def?.locked) return false;
      pushHistory();
      state.nodes = state.nodes.filter(x => x.id !== id);
      state.edges = state.edges.filter(e => e.fromNode !== id && e.toNode !== id);
      emit("topology");
      return true;
    },

    moveNode(id, x, y, recordHistory = false) {
      const n = getNode(id);
      if (!n) return;
      if (recordHistory) pushHistory();
      n.x = Math.round(x);
      n.y = Math.round(y);
      emit("layout");
    },

    commitMoveSnapshot(beforeState) {
      past.push(beforeState);
      if (past.length > 60) past.shift();
      future = [];
      emit("layout");
    },

    setParam(nodeId, paramId, value, recordHistory = false) {
      const n = getNode(nodeId);
      if (!n) return;
      if (recordHistory) pushHistory();
      n.params[paramId] = value;
      emit("param");
    },

    connect(fromNode, fromPort, toNode, toPort) {
      const src = getNode(fromNode);
      const dst = getNode(toNode);
      if (!src || !dst) return false;
      const outDef = (nodeDefs[src.type]?.outputs || []).find(p => p.id === fromPort);
      const inDef = (nodeDefs[dst.type]?.inputs || []).find(p => p.id === toPort);
      if (!outDef || !inDef) return false;
      if (!canConnectTypes(outDef.type, inDef.type)) return false;
      if (createsCycle(fromNode, toNode)) return false;

      // Avoid no-op duplicate
      const exists = state.edges.find(
        e => e.fromNode === fromNode && e.fromPort === fromPort && e.toNode === toNode && e.toPort === toPort
      );
      if (exists) return false;

      pushHistory();
      // Replace any existing wire going into the same target input socket
      state.edges = state.edges.filter(e => !(e.toNode === toNode && e.toPort === toPort));
      state.edges.push({ id: nextId("e"), fromNode, fromPort, toNode, toPort });
      emit("topology");
      return true;
    },

    disconnectEdge(edgeId) {
      const idx = state.edges.findIndex(e => e.id === edgeId);
      if (idx < 0) return false;
      pushHistory();
      state.edges.splice(idx, 1);
      emit("topology");
      return true;
    },

    disconnectInput(toNode, toPort) {
      const prevLen = state.edges.length;
      const next = state.edges.filter(e => !(e.toNode === toNode && e.toPort === toPort));
      if (next.length === prevLen) return false;
      pushHistory();
      state.edges = next;
      emit("topology");
      return true;
    },

    autoLayout() {
      pushHistory();
      layoutGraphInPlace(state, nodeDefs);
      emit("layout");
    },
  };
}

export function topoSort(graph, nodeDefs) {
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const inDeg = new Map(graph.nodes.map(n => [n.id, 0]));
  const adj = new Map(graph.nodes.map(n => [n.id, []]));

  for (const e of graph.edges) {
    if (!byId.has(e.fromNode) || !byId.has(e.toNode)) continue;
    adj.get(e.fromNode).push(e.toNode);
    inDeg.set(e.toNode, inDeg.get(e.toNode) + 1);
  }

  const queue = [];
  for (const n of graph.nodes) {
    if (inDeg.get(n.id) === 0) queue.push(n.id);
  }
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(byId.get(id));
    for (const nxt of adj.get(id)) {
      const d = inDeg.get(nxt) - 1;
      inDeg.set(nxt, d);
      if (d === 0) queue.push(nxt);
    }
  }
  // Append any leftover nodes defensively
  if (order.length < graph.nodes.length) {
    const seen = new Set(order.map(n => n.id));
    for (const n of graph.nodes) if (!seen.has(n.id)) order.push(n);
  }
  return order;
}

export function layoutGraphInPlace(graph, nodeDefs) {
  const order = topoSort(graph, nodeDefs);
  const depth = new Map();
  let maxDepth = 0;
  for (const n of order) {
    let d = 0;
    for (const e of graph.edges) {
      if (e.toNode === n.id) {
        d = Math.max(d, (depth.get(e.fromNode) ?? 0) + 1);
      }
    }
    depth.set(n.id, d);
    if (d > maxDepth) maxDepth = d;
  }
  // Put output node in rightmost column
  for (const n of graph.nodes) {
    if (nodeDefs[n.type]?.isOutput) {
      depth.set(n.id, Math.max(maxDepth, 1));
    }
  }

  const cols = new Map();
  for (const n of order) {
    const c = depth.get(n.id) ?? 0;
    if (!cols.has(c)) cols.set(c, []);
    cols.get(c).push(n);
  }

  const colW = 248;
  const rowGap = 28;
  const colEntries = [...cols.entries()].sort((a, b) => a[0] - b[0]);
  for (const [colIdx, list] of colEntries) {
    let curY = 40;
    for (const n of list) {
      const def = nodeDefs[n.type];
      const portRows = Math.max((def?.inputs || []).length, (def?.outputs || []).length);
      const paramRows = (def?.params || []).length;
      const thumbH = def?.preview === false ? 0 : 62;
      const estH = 38 + thumbH + portRows * 22 + paramRows * 26 + 16;
      n.x = 32 + colIdx * colW;
      n.y = curY;
      curY += estH + rowGap;
    }
  }
}

export function encodeGraphToBase64(graph) {
  try {
    const compact = {
      n: graph.nodes.map(n => [n.id, n.type, Math.round(n.x), Math.round(n.y), n.params || {}]),
      e: graph.edges.map(e => [e.fromNode, e.fromPort, e.toNode, e.toPort]),
    };
    const json = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return "";
  }
}

export function decodeGraphFromBase64(str, nodeDefs) {
  try {
    if (!str) return null;
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const compact = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(compact?.n) || !Array.isArray(compact?.e)) return null;
    const nodes = compact.n
      .filter(a => Array.isArray(a) && nodeDefs[a[1]])
      .map(a => ({ id: String(a[0]), type: String(a[1]), x: Number(a[2]) || 0, y: Number(a[3]) || 0, params: a[4] && typeof a[4] === "object" ? a[4] : {} }));
    const nodeSet = new Set(nodes.map(n => n.id));
    const edges = compact.e
      .filter(a => Array.isArray(a) && nodeSet.has(String(a[0])) && nodeSet.has(String(a[2])))
      .map((a, idx) => ({ id: `e_url_${idx + 1}`, fromNode: String(a[0]), fromPort: String(a[1]), toNode: String(a[2]), toPort: String(a[3]) }));
    if (!nodes.some(n => nodeDefs[n.type]?.isOutput)) return null;
    return { nodes, edges };
  } catch {
    return null;
  }
}
