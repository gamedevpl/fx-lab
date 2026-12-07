// Interactive Visual Node Graph Studio UI shared across Shader Graph 3D, Post-FX Compositor, and Texture Studio.
import { CATEGORY_COLORS, socketColor, canConnectTypes } from "./types.js";
import { cloneGraph, encodeGraphToBase64, decodeGraphFromBase64 } from "./model.js";

const SUITE_APPS = [
  { id: "shadergraph", en: "Shader 3D",  pl: "Shader 3D" },
  { id: "compositor",  en: "Compositor", pl: "Compositor" },
  { id: "texgraph",    en: "Textures",   pl: "Tekstury" },
];

const CAT_LABELS = {
  input:   { en: "Inputs",          pl: "Wejścia" },
  noise:   { en: "Noise & Pattern", pl: "Szumy i wzory" },
  pattern: { en: "Generators",      pl: "Generatory" },
  math:    { en: "Math",            pl: "Matematyka" },
  color:   { en: "Color",           pl: "Kolor" },
  vector:  { en: "Vector / UV",     pl: "Wektory / UV" },
  warp:    { en: "Warp & Shape",    pl: "Deformacja i kształt" },
  blur:    { en: "Blur & Glow",     pl: "Rozmycie i blask" },
  stylize: { en: "Stylize",         pl: "Stylizacja" },
  retro:   { en: "Optics & Retro",  pl: "Optyka i retro" },
  filter:  { en: "Filters",         pl: "Filtry" },
  combine: { en: "Blend & Adjust",  pl: "Mieszanie i korekta" },
  output:  { en: "Output",          pl: "Wyjście" },
};

let stylesInjected = false;
function ensureStyles() {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./styles.css?v=1", import.meta.url).href;
  document.head.appendChild(link);
}

export function createNodeGraphStudio({
  appId,
  store,
  nodeDefs,
  getLang,
  getGeneratedCode,
  onExportPng,
  onShareUrl,
  buildSubbar,
  onOpenChange,
  onWidthChange,
  onDomRebuild,
}) {
  ensureStyles();

  let visible = false;
  let open = !window.matchMedia("(max-width: 900px)").matches;
  let widthPx = Math.round(Math.min(Math.max(window.innerWidth * 0.50, 420), 760));
  let panX = 16;
  let panY = 16;
  let zoom = 0.88;
  let selectedNodeId = null;
  let compileStatus = { ok: true, msg: "" };

  // Wire dragging state
  let dragWire = null; // { fromNode, fromPort, fromType, dir: 'out'|'in', curX, curY }
  let pendingAddPos = null;

  const nodeEls = new Map();
  const thumbCanvases = new Map();

  // Root DOM
  const root = document.createElement("aside");
  root.className = "ng-root";
  root.hidden = true;
  root.innerHTML = `
    <div class="ng-resize-handle" title="Drag to resize"></div>
    <div class="ng-toolbar">
      <div class="ng-suite-tabs"></div>
      <span class="ng-tb-sep"></span>
      <button type="button" class="ng-btn is-primary" data-act="add">+ Node</button>
      <button type="button" class="ng-btn" data-act="undo" title="Undo (Ctrl+Z)">↶</button>
      <button type="button" class="ng-btn" data-act="redo" title="Redo (Ctrl+Shift+Z)">↷</button>
      <button type="button" class="ng-btn" data-act="layout">Layout</button>
      <button type="button" class="ng-btn" data-act="fit">Fit</button>
      <span class="ng-tb-spacer"></span>
      <button type="button" class="ng-btn" data-act="code">GLSL</button>
      <button type="button" class="ng-btn" data-act="png">PNG</button>
      <button type="button" class="ng-btn" data-act="share">Share</button>
      <button type="button" class="ng-btn" data-act="close" title="Hide Graph (G)">×</button>
    </div>
    <div class="ng-subbar"></div>
    <div class="ng-stage">
      <div class="ng-world">
        <svg class="ng-wires"></svg>
        <div class="ng-nodes"></div>
      </div>
      <div class="ng-palette" hidden>
        <input type="search" class="ng-palette-search" autocomplete="off" />
        <div class="ng-palette-list"></div>
      </div>
    </div>
    <div class="ng-footer">
      <span class="ng-footer-hint"></span>
      <span class="ng-footer-status ng-status-ok"></span>
    </div>
  `;
  document.body.appendChild(root);

  const $handle = root.querySelector(".ng-resize-handle");
  const $suiteTabs = root.querySelector(".ng-suite-tabs");
  const $subbar = root.querySelector(".ng-subbar");
  const $stage = root.querySelector(".ng-stage");
  const $world = root.querySelector(".ng-world");
  const $wires = root.querySelector(".ng-wires");
  const $nodes = root.querySelector(".ng-nodes");
  const $palette = root.querySelector(".ng-palette");
  const $palSearch = root.querySelector(".ng-palette-search");
  const $palList = root.querySelector(".ng-palette-list");
  const $hint = root.querySelector(".ng-footer-hint");
  const $status = root.querySelector(".ng-footer-status");

  const btnAdd = root.querySelector('[data-act="add"]');
  const btnUndo = root.querySelector('[data-act="undo"]');
  const btnRedo = root.querySelector('[data-act="redo"]');
  const btnLayout = root.querySelector('[data-act="layout"]');
  const btnFit = root.querySelector('[data-act="fit"]');
  const btnCode = root.querySelector('[data-act="code"]');
  const btnPng = root.querySelector('[data-act="png"]');
  const btnShare = root.querySelector('[data-act="share"]');
  const btnClose = root.querySelector('[data-act="close"]');

  // Modal for GLSL / Share JSON
  const modalBg = document.createElement("div");
  modalBg.className = "ng-modal-bg";
  modalBg.hidden = true;
  modalBg.innerHTML = `
    <div class="ng-modal" role="dialog" aria-modal="true">
      <div class="ng-modal-head">
        <h3 class="ng-modal-title"></h3>
        <button type="button" class="ng-btn" data-mclose>×</button>
      </div>
      <div class="ng-modal-body">
        <textarea class="ng-code" spellcheck="false"></textarea>
        <div class="ng-modal-actions"></div>
      </div>
    </div>
  `;
  document.body.appendChild(modalBg);
  const $mTitle = modalBg.querySelector(".ng-modal-title");
  const $mCode = modalBg.querySelector(".ng-code");
  const $mActions = modalBg.querySelector(".ng-modal-actions");
  modalBg.querySelector("[data-mclose]").addEventListener("click", () => { modalBg.hidden = true; });
  modalBg.addEventListener("click", (ev) => { if (ev.target === modalBg) modalBg.hidden = true; });

  function pl() {
    return (typeof getLang === "function" ? getLang() : document.documentElement.lang) === "pl";
  }

  function applyWidthCss() {
    const effW = (visible && open && !window.matchMedia("(max-width: 900px)").matches) ? widthPx : 0;
    document.documentElement.style.setProperty("--ng-width", `${widthPx}px`);
    root.style.width = `${widthPx}px`;
    document.body.classList.toggle("is-node-graph-open", visible && open);
    if (typeof onWidthChange === "function") onWidthChange(effW);
  }

  function applyTransform() {
    $world.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    $stage.style.backgroundPosition = `${panX}px ${panY}px`;
  }

  function screenToWorld(clientX, clientY) {
    const r = $stage.getBoundingClientRect();
    return {
      x: (clientX - r.left - panX) / zoom,
      y: (clientY - r.top - panY) / zoom,
    };
  }

  // Suite quick-switcher tabs
  function renderSuiteTabs() {
    const isPl = pl();
    $suiteTabs.innerHTML = SUITE_APPS.map(a =>
      `<button type="button" class="ng-suite-tab${a.id === appId ? " is-active" : ""}" data-suite="${a.id}">${isPl ? a.pl : a.en}</button>`
    ).join("");
    $suiteTabs.querySelectorAll("[data-suite]").forEach(btn => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.suite;
        if (target && target !== appId && window.FXLAB?.show) {
          window.FXLAB.show(target);
        }
      });
    });
  }

  function renderToolbarLabels() {
    const isPl = pl();
    renderSuiteTabs();
    btnAdd.textContent = isPl ? "+ Węzeł" : "+ Node";
    btnLayout.textContent = isPl ? "Ułóż" : "Layout";
    btnFit.textContent = "Fit";
    btnShare.textContent = isPl ? "Zapisz" : "Share";
    btnUndo.disabled = !store.canUndo();
    btnRedo.disabled = !store.canRedo();
    $palSearch.placeholder = isPl ? "Szukaj węzła..." : "Search node...";
    $hint.textContent = isPl
      ? "2×klik / PPM: dodaj · Przeciągnij port: połącz · Kliknij kabel: rozłącz · G: ukryj"
      : "Dbl-click / R-click: add · Drag port: wire · Click cable: cut · G: toggle";
    updateStatusLabel();
  }

  function updateStatusLabel() {
    const isPl = pl();
    const st = store.getState();
    $status.className = "ng-footer-status " + (compileStatus.ok ? "ng-status-ok" : "ng-status-err");
    if (!compileStatus.ok) {
      $status.textContent = compileStatus.msg || (isPl ? "Błąd kompilacji" : "Compile error");
    } else {
      $status.textContent = `${st.nodes.length} ${isPl ? "węzłów" : "nodes"} · ${st.edges.length} ${isPl ? "kabli" : "wires"} · ${Math.round(zoom * 100)}%`;
    }
  }

  // Palette (Add Node)
  function renderPalette() {
    const isPl = pl();
    const q = $palSearch.value.trim().toLowerCase();
    const state = store.getState();
    const groups = new Map();

    for (const [type, def] of Object.entries(nodeDefs)) {
      if (def.isOutput) continue;
      if (def.singleton && state.nodes.some(n => n.type === type)) continue;
      const name = isPl ? def.labelPl : def.labelEn;
      const hay = `${name} ${def.labelEn} ${def.labelPl} ${type} ${def.category}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      if (!groups.has(def.category)) groups.set(def.category, []);
      groups.get(def.category).push({ type, def, name });
    }

    let html = "";
    for (const [cat, items] of groups.entries()) {
      const catMeta = CAT_LABELS[cat] || { en: cat, pl: cat };
      html += `<div class="ng-palette-cat">${isPl ? catMeta.pl : catMeta.en}</div>`;
      for (const it of items) {
        const col = CATEGORY_COLORS[cat] || "#94a3b8";
        html += `<button type="button" class="ng-palette-item" data-add-type="${it.type}">
          <span class="ng-palette-dot" style="background:${col}"></span>
          <span>${it.name}</span>
        </button>`;
      }
    }
    if (!html) {
      html = `<div class="ng-palette-cat">${isPl ? "Brak pasujących węzłów" : "No matching nodes"}</div>`;
    }
    $palList.innerHTML = html;
    $palList.querySelectorAll("[data-add-type]").forEach(btn => {
      btn.addEventListener("click", () => {
        const type = btn.dataset.addType;
        const pos = pendingAddPos || screenToWorld(
          $stage.getBoundingClientRect().left + $stage.clientWidth * 0.45,
          $stage.getBoundingClientRect().top + $stage.clientHeight * 0.45
        );
        const added = store.addNode(type, pos.x - 95, pos.y - 30);
        if (added) selectedNodeId = added.id;
        closePalette();
      });
    });
  }

  function openPalette(worldPos = null, anchorClient = null) {
    pendingAddPos = worldPos;
    $palSearch.value = "";
    renderPalette();
    $palette.hidden = false;
    if (anchorClient) {
      const sr = $stage.getBoundingClientRect();
      const left = Math.max(8, Math.min(sr.width - 276, anchorClient.x - sr.left));
      const top = Math.max(8, Math.min(sr.height - 220, anchorClient.y - sr.top));
      $palette.style.left = `${left}px`;
      $palette.style.top = `${top}px`;
    } else {
      $palette.style.left = "10px";
      $palette.style.top = "10px";
    }
    setTimeout(() => $palSearch.focus(), 10);
  }

  function closePalette() {
    $palette.hidden = true;
    pendingAddPos = null;
  }

  $palSearch.addEventListener("input", renderPalette);
  $palSearch.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { ev.stopPropagation(); closePalette(); }
    if (ev.key === "Enter") {
      const first = $palList.querySelector("[data-add-type]");
      if (first) first.click();
    }
  });

  // Port coordinate lookup in world coordinates
  function getPortWorldPos(nodeId, portId, isOutput) {
    const el = nodeEls.get(nodeId);
    if (!el) return null;
    const dot = el.querySelector(`.ng-port.${isOutput ? "is-out" : "is-in"}[data-port="${portId}"] .ng-dot`);
    if (!dot) return null;
    const dr = dot.getBoundingClientRect();
    const sr = $stage.getBoundingClientRect();
    return {
      x: (dr.left + dr.width * 0.5 - sr.left - panX) / zoom,
      y: (dr.top + dr.height * 0.5 - sr.top - panY) / zoom,
    };
  }

  function cubicPath(x1, y1, x2, y2) {
    const dx = Math.max(48, Math.min(200, Math.abs(x2 - x1) * 0.52));
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  function renderWires() {
    const state = store.getState();
    let svg = "<defs>";
    let body = "";

    state.edges.forEach((e, idx) => {
      const p1 = getPortWorldPos(e.fromNode, e.fromPort, true);
      const p2 = getPortWorldPos(e.toNode, e.toPort, false);
      if (!p1 || !p2) return;
      const srcNode = state.nodes.find(n => n.id === e.fromNode);
      const dstNode = state.nodes.find(n => n.id === e.toNode);
      const outP = (nodeDefs[srcNode?.type]?.outputs || []).find(p => p.id === e.fromPort);
      const inP = (nodeDefs[dstNode?.type]?.inputs || []).find(p => p.id === e.toPort);
      const c1 = socketColor(outP?.type);
      const c2 = socketColor(inP?.type);
      const gid = `ngg_${appId}_${idx}`;
      svg += `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}">
        <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
      </linearGradient>`;
      const d = cubicPath(p1.x, p1.y, p2.x, p2.y);
      body += `<g class="ng-wire-group" data-edge="${e.id}">
        <path class="ng-wire-bg" d="${d}"/>
        <path class="ng-wire-fg" d="${d}" stroke="url(#${gid})"/>
        <path class="ng-wire-hit" d="${d}"/>
      </g>`;
    });

    if (dragWire) {
      const pStart = getPortWorldPos(dragWire.fromNode, dragWire.fromPort, dragWire.dir === "out");
      if (pStart) {
        const col = socketColor(dragWire.fromType);
        const d = dragWire.dir === "out"
          ? cubicPath(pStart.x, pStart.y, dragWire.curX, dragWire.curY)
          : cubicPath(dragWire.curX, dragWire.curY, pStart.x, pStart.y);
        body += `<path class="ng-wire-draft" d="${d}" stroke="${col}"/>`;
      }
    }

    svg += "</defs>" + body;
    $wires.innerHTML = svg;

    $wires.querySelectorAll(".ng-wire-group").forEach(g => {
      g.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
        store.disconnectEdge(g.dataset.edge);
      });
    });
  }

  function buildNodeElement(node) {
    const def = nodeDefs[node.type];
    if (!def) return null;
    const isPl = pl();
    const state = store.getState();
    const connectedInputs = new Set(
      state.edges.filter(e => e.toNode === node.id).map(e => e.toPort)
    );

    const el = document.createElement("div");
    el.className = "ng-node" + (def.isOutput ? " is-output" : "") + (selectedNodeId === node.id ? " is-selected" : "");
    el.dataset.nodeId = node.id;
    el.style.left = `${node.x}px`;
    el.style.top = `${node.y}px`;
    el.style.setProperty("--cat-col", CATEGORY_COLORS[def.category] || "#38bdf8");

    const title = isPl ? def.labelPl : def.labelEn;
    const canDel = !def.isOutput && !def.locked;

    const head = document.createElement("div");
    head.className = "ng-node-head";
    head.innerHTML = `<span class="ng-node-title">${title}</span>${canDel ? `<button type="button" class="ng-node-del" title="Delete">×</button>` : ""}`;
    el.appendChild(head);

    if (canDel) {
      head.querySelector(".ng-node-del").addEventListener("pointerdown", (ev) => ev.stopPropagation());
      head.querySelector(".ng-node-del").addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (selectedNodeId === node.id) selectedNodeId = null;
        store.removeNode(node.id);
      });
    }

    // Drag node via header
    head.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      closePalette();
      selectNode(node.id);
      const startW = screenToWorld(ev.clientX, ev.clientY);
      const origX = node.x;
      const origY = node.y;
      const beforeSnap = cloneGraph(store.getState());
      let moved = false;

      const onMove = (me) => {
        const curW = screenToWorld(me.clientX, me.clientY);
        const nx = Math.round(origX + (curW.x - startW.x));
        const ny = Math.round(origY + (curW.y - startW.y));
        if (nx !== node.x || ny !== node.y) {
          moved = true;
          node.x = nx;
          node.y = ny;
          el.style.left = `${nx}px`;
          el.style.top = `${ny}px`;
          renderWires();
        }
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (moved) store.commitMoveSnapshot(beforeSnap);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    el.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
      selectNode(node.id);
    });

    const body = document.createElement("div");
    body.className = "ng-node-body";

    // Optional live GPU preview thumbnail
    if (def.preview !== false) {
      const tw = document.createElement("div");
      tw.className = "ng-thumb-wrap";
      const cv = document.createElement("canvas");
      cv.className = "ng-thumb";
      cv.width = 64;
      cv.height = 48;
      tw.appendChild(cv);
      body.appendChild(tw);
      thumbCanvases.set(node.id, cv);
    }

    // Ports row
    const inputs = def.inputs || [];
    const outputs = def.outputs || [];
    if (inputs.length || outputs.length) {
      const row = document.createElement("div");
      row.className = "ng-ports-row";

      const colIn = document.createElement("div");
      colIn.className = "ng-ports-col is-in";
      for (const inp of inputs) {
        const pEl = document.createElement("div");
        pEl.className = "ng-port is-in";
        pEl.dataset.port = inp.id;
        pEl.dataset.type = inp.type;
        pEl.style.setProperty("--sock-col", socketColor(inp.type));
        pEl.innerHTML = `<span class="ng-dot"></span><span>${isPl ? inp.labelPl : inp.labelEn}</span>`;
        bindPortEvents(pEl, node.id, inp.id, inp.type, "in");
        colIn.appendChild(pEl);
      }

      const colOut = document.createElement("div");
      colOut.className = "ng-ports-col is-out";
      for (const out of outputs) {
        const pEl = document.createElement("div");
        pEl.className = "ng-port is-out";
        pEl.dataset.port = out.id;
        pEl.dataset.type = out.type;
        pEl.style.setProperty("--sock-col", socketColor(out.type));
        pEl.innerHTML = `<span class="ng-dot"></span><span>${isPl ? out.labelPl : out.labelEn}</span>`;
        bindPortEvents(pEl, node.id, out.id, out.type, "out");
        colOut.appendChild(pEl);
      }

      row.appendChild(colIn);
      row.appendChild(colOut);
      body.appendChild(row);
    }

    // Inline params (hide sliders whose matching input port is wired!)
    const visibleParams = (def.params || []).filter(p => !connectedInputs.has(p.id));
    if (visibleParams.length) {
      const pBox = document.createElement("div");
      pBox.className = "ng-params";
      for (const p of visibleParams) {
        const val = node.params?.[p.id] ?? p.default;
        const wrap = document.createElement("div");
        wrap.className = "ng-param";
        const lbl = isPl ? p.labelPl : p.labelEn;

        if (p.kind === "color") {
          wrap.innerHTML = `<div class="ng-param-row"><span>${lbl}</span><input type="color" class="ng-color" value="${val}" /></div>`;
          const inp = wrap.querySelector("input");
          inp.addEventListener("pointerdown", e => e.stopPropagation());
          inp.addEventListener("input", () => store.setParam(node.id, p.id, inp.value, false));
          inp.addEventListener("change", () => store.setParam(node.id, p.id, inp.value, true));
        } else if (p.kind === "select") {
          const opts = (p.options || []).map(o =>
            `<option value="${o.value}"${String(o.value) === String(val) ? " selected" : ""}>${isPl ? o.pl : o.en}</option>`
          ).join("");
          wrap.innerHTML = `<div class="ng-param-row"><span>${lbl}</span></div><select class="ng-param-select">${opts}</select>`;
          const sel = wrap.querySelector("select");
          sel.addEventListener("pointerdown", e => e.stopPropagation());
          sel.addEventListener("change", () => store.setParam(node.id, p.id, sel.value, true));
        } else {
          const step = p.step ?? 0.01;
          const fmt = (v) => Number(v).toFixed(step >= 1 ? 0 : (step >= 0.1 ? 1 : 2));
          wrap.innerHTML = `<div class="ng-param-row"><span>${lbl}</span><span class="ng-param-val">${fmt(val)}</span></div>
            <input type="range" class="ng-slider" min="${p.min ?? 0}" max="${p.max ?? 1}" step="${step}" value="${val}" />`;
          const sl = wrap.querySelector("input");
          const vEl = wrap.querySelector(".ng-param-val");
          let snapBefore = null;
          sl.addEventListener("pointerdown", e => {
            e.stopPropagation();
            snapBefore = cloneGraph(store.getState());
          });
          sl.addEventListener("input", () => {
            const num = parseFloat(sl.value);
            vEl.textContent = fmt(num);
            store.setParam(node.id, p.id, num, false);
          });
          sl.addEventListener("change", () => {
            if (snapBefore) {
              store.commitMoveSnapshot(snapBefore);
              snapBefore = null;
            }
          });
        }
        pBox.appendChild(wrap);
      }
      body.appendChild(pBox);
    }

    el.appendChild(body);
    return el;
  }

  function highlightValidTargets(wire) {
    $nodes.querySelectorAll(".ng-port.is-valid-target").forEach(el => el.classList.remove("is-valid-target"));
    if (!wire) return;
    const targetCls = wire.dir === "out" ? "is-in" : "is-out";
    $nodes.querySelectorAll(`.ng-port.${targetCls}`).forEach(pEl => {
      const nodeEl = pEl.closest(".ng-node");
      if (!nodeEl || nodeEl.dataset.nodeId === wire.fromNode) return;
      const ok = wire.dir === "out"
        ? canConnectTypes(wire.fromType, pEl.dataset.type)
        : canConnectTypes(pEl.dataset.type, wire.fromType);
      if (ok) pEl.classList.add("is-valid-target");
    });
  }

  function bindPortEvents(pEl, nodeId, portId, portType, dir) {
    pEl.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      closePalette();

      // If starting drag from an already-connected input port, detach existing wire & re-drag from its source!
      const state = store.getState();
      if (dir === "in") {
        const existing = state.edges.find(e => e.toNode === nodeId && e.toPort === portId);
        if (existing) {
          const srcNode = state.nodes.find(n => n.id === existing.fromNode);
          const srcPortDef = (nodeDefs[srcNode?.type]?.outputs || []).find(p => p.id === existing.fromPort);
          store.disconnectEdge(existing.id);
          if (srcNode && srcPortDef) {
            const wPos = screenToWorld(ev.clientX, ev.clientY);
            startWireDrag(srcNode.id, srcPortDef.id, srcPortDef.type, "out", wPos);
            return;
          }
        }
      }

      const wPos = screenToWorld(ev.clientX, ev.clientY);
      startWireDrag(nodeId, portId, portType, dir, wPos);
    });
  }

  function startWireDrag(fromNode, fromPort, fromType, dir, initPos) {
    dragWire = { fromNode, fromPort, fromType, dir, curX: initPos.x, curY: initPos.y };
    highlightValidTargets(dragWire);
    renderWires();

    const onMove = (me) => {
      const w = screenToWorld(me.clientX, me.clientY);
      dragWire.curX = w.x;
      dragWire.curY = w.y;
      renderWires();
    };
    const onUp = (ue) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const hit = document.elementFromPoint(ue.clientX, ue.clientY)?.closest?.(".ng-port");
      if (hit) {
        const targetNode = hit.closest(".ng-node")?.dataset.nodeId;
        const targetPort = hit.dataset.port;
        const targetIsIn = hit.classList.contains("is-in");
        if (targetNode && targetPort && targetNode !== dragWire.fromNode) {
          if (dragWire.dir === "out" && targetIsIn) {
            store.connect(dragWire.fromNode, dragWire.fromPort, targetNode, targetPort);
          } else if (dragWire.dir === "in" && !targetIsIn) {
            store.connect(targetNode, targetPort, dragWire.fromNode, dragWire.fromPort);
          }
        }
      }
      dragWire = null;
      highlightValidTargets(null);
      renderWires();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function selectNode(id) {
    selectedNodeId = id;
    for (const [nid, el] of nodeEls.entries()) {
      el.classList.toggle("is-selected", nid === id);
    }
  }

  function rebuildDom() {
    $nodes.innerHTML = "";
    nodeEls.clear();
    thumbCanvases.clear();
    const state = store.getState();
    for (const node of state.nodes) {
      const el = buildNodeElement(node);
      if (el) {
        $nodes.appendChild(el);
        nodeEls.set(node.id, el);
      }
    }
    renderToolbarLabels();
    if (typeof onDomRebuild === "function") onDomRebuild();
    requestAnimationFrame(() => renderWires());
  }

  function fitToView() {
    const state = store.getState();
    if (!state.nodes.length) return;
    const sw = $stage.clientWidth || 500;
    const sh = $stage.clientHeight || 500;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of state.nodes) {
      const el = nodeEls.get(n.id);
      const w = el?.offsetWidth || 200;
      const h = el?.offsetHeight || 160;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + w);
      maxY = Math.max(maxY, n.y + h);
    }
    const pad = 42;
    const gw = Math.max(100, maxX - minX);
    const gh = Math.max(100, maxY - minY);
    zoom = Math.max(0.38, Math.min(1.08, Math.min((sw - pad * 2) / gw, (sh - pad * 2) / gh)));
    panX = Math.round((sw - gw * zoom) * 0.5 - minX * zoom);
    panY = Math.round((sh - gh * zoom) * 0.5 - minY * zoom);
    applyTransform();
    renderWires();
    updateStatusLabel();
  }

  // Stage Pan, Wheel Zoom, Double-Click / Right-Click Add Node
  $stage.addEventListener("pointerdown", (ev) => {
    if (ev.target.closest(".ng-palette")) return;
    closePalette();
    if (ev.button === 0 || ev.button === 1) {
      selectNode(null);
      $stage.classList.add("is-panning");
      const sx = ev.clientX, sy = ev.clientY;
      const px0 = panX, py0 = panY;
      const onMove = (me) => {
        panX = px0 + (me.clientX - sx);
        panY = py0 + (me.clientY - sy);
        applyTransform();
      };
      const onUp = () => {
        $stage.classList.remove("is-panning");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    }
  });

  $stage.addEventListener("wheel", (ev) => {
    if (ev.target.closest(".ng-palette")) return;
    ev.preventDefault();
    const r = $stage.getBoundingClientRect();
    const mx = ev.clientX - r.left;
    const my = ev.clientY - r.top;
    const oldZ = zoom;
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    zoom = Math.max(0.35, Math.min(1.85, oldZ * factor));
    panX = mx - (mx - panX) * (zoom / oldZ);
    panY = my - (my - panY) * (zoom / oldZ);
    applyTransform();
    updateStatusLabel();
  }, { passive: false });

  $stage.addEventListener("dblclick", (ev) => {
    if (ev.target.closest(".ng-node, .ng-palette")) return;
    openPalette(screenToWorld(ev.clientX, ev.clientY), { x: ev.clientX, y: ev.clientY });
  });
  $stage.addEventListener("contextmenu", (ev) => {
    if (ev.target.closest(".ng-node, .ng-palette")) return;
    ev.preventDefault();
    openPalette(screenToWorld(ev.clientX, ev.clientY), { x: ev.clientX, y: ev.clientY });
  });

  // Resize drawer left handle
  $handle.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    $handle.classList.add("is-dragging");
    const onMove = (me) => {
      const maxW = Math.round(window.innerWidth * 0.72);
      widthPx = Math.max(340, Math.min(maxW, Math.round(window.innerWidth - me.clientX)));
      applyWidthCss();
    };
    const onUp = () => {
      $handle.classList.remove("is-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  // Toolbar Actions
  btnAdd.addEventListener("click", () => {
    if (!$palette.hidden) closePalette();
    else openPalette(null, null);
  });
  btnUndo.addEventListener("click", () => store.undo());
  btnRedo.addEventListener("click", () => store.redo());
  btnLayout.addEventListener("click", () => {
    store.autoLayout();
    requestAnimationFrame(() => fitToView());
  });
  btnFit.addEventListener("click", () => fitToView());
  btnClose.addEventListener("click", () => setOpen(false));

  btnCode.addEventListener("click", () => {
    const isPl = pl();
    const code = typeof getGeneratedCode === "function" ? getGeneratedCode() : "// No GLSL available";
    $mTitle.textContent = isPl ? "Wygenerowany kod GLSL (WebGL2)" : "Generated GLSL (WebGL2)";
    $mCode.value = code;
    $mCode.readOnly = true;
    $mActions.innerHTML = `
      <button type="button" class="ng-btn is-primary" data-copy>${isPl ? "Kopiuj GLSL" : "Copy GLSL"}</button>
      <button type="button" class="ng-btn" data-dl>${isPl ? "Pobierz .glsl" : "Download .glsl"}</button>
    `;
    $mActions.querySelector("[data-copy]").addEventListener("click", (ev) => {
      navigator.clipboard?.writeText(code);
      ev.target.textContent = isPl ? "Skopiowano ✓" : "Copied ✓";
    });
    $mActions.querySelector("[data-dl]").addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([code], { type: "text/plain" }));
      a.download = `fxlab-${appId}.glsl`;
      a.click();
    });
    modalBg.hidden = false;
  });

  btnPng.addEventListener("click", () => {
    if (typeof onExportPng === "function") onExportPng();
  });

  btnShare.addEventListener("click", () => {
    const isPl = pl();
    const state = store.getState();
    const json = JSON.stringify(state, null, 2);
    const encoded = encodeGraphToBase64(state);
    const url = new URL(location.href);
    url.searchParams.set("g", encoded);
    const shareUrl = url.toString();

    $mTitle.textContent = isPl ? "Udostępnij graf (URL / JSON)" : "Share Graph (URL / JSON)";
    $mCode.value = json;
    $mCode.readOnly = false;
    $mActions.innerHTML = `
      <button type="button" class="ng-btn is-primary" data-url>${isPl ? "Kopiuj link URL" : "Copy Share URL"}</button>
      <button type="button" class="ng-btn" data-copy>${isPl ? "Kopiuj JSON" : "Copy JSON"}</button>
      <button type="button" class="ng-btn" data-apply>${isPl ? "Wczytaj JSON" : "Import JSON"}</button>
    `;
    $mActions.querySelector("[data-url]").addEventListener("click", (ev) => {
      navigator.clipboard?.writeText(shareUrl);
      if (typeof onShareUrl === "function") onShareUrl(encoded);
      ev.target.textContent = isPl ? "Link skopiowany ✓" : "URL Copied ✓";
    });
    $mActions.querySelector("[data-copy]").addEventListener("click", (ev) => {
      navigator.clipboard?.writeText($mCode.value);
      ev.target.textContent = isPl ? "Skopiowano ✓" : "Copied ✓";
    });
    $mActions.querySelector("[data-apply]").addEventListener("click", () => {
      try {
        const parsed = JSON.parse($mCode.value);
        if (Array.isArray(parsed?.nodes) && Array.isArray(parsed?.edges)) {
          store.load(parsed, { resetHistory: false });
          modalBg.hidden = true;
          requestAnimationFrame(() => fitToView());
        }
      } catch (err) {
        alert(String(err));
      }
    });
    modalBg.hidden = false;
  });

  // Subscribe to graph store changes
  store.subscribe((_state, reason) => {
    if (reason !== "param") {
      rebuildDom();
      if (reason === "load") {
        requestAnimationFrame(() => fitToView());
      }
    } else {
      btnUndo.disabled = !store.canUndo();
      btnRedo.disabled = !store.canRedo();
      updateStatusLabel();
    }
  });

  if (typeof buildSubbar === "function") {
    buildSubbar($subbar, pl);
  } else {
    $subbar.hidden = true;
  }

  document.addEventListener("fxlab:lang", () => {
    if (typeof buildSubbar === "function") buildSubbar($subbar, pl);
    rebuildDom();
  });

  window.addEventListener("resize", () => {
    if (visible) applyWidthCss();
  });

  function setOpen(next) {
    open = !!next;
    root.hidden = !(visible && open);
    applyWidthCss();
    if (visible && open) {
      requestAnimationFrame(() => {
        renderWires();
        fitToView();
      });
    }
    if (typeof onOpenChange === "function") onOpenChange(open);
  }

  function setVisible(next) {
    visible = !!next;
    root.hidden = !(visible && open);
    if (!visible) {
      closePalette();
      modalBg.hidden = true;
    }
    applyWidthCss();
    if (visible) {
      if (typeof buildSubbar === "function") buildSubbar($subbar, pl);
      rebuildDom();
      if (open) requestAnimationFrame(() => fitToView());
    }
  }

  function handleKeyDown(ev) {
    if (!visible) return false;
    if (ev.key === "Escape") {
      if (!modalBg.hidden) { modalBg.hidden = true; return true; }
      if (!$palette.hidden) { closePalette(); return true; }
    }
    if (ev.target?.closest?.("input, textarea, select") || !modalBg.hidden) return false;

    const k = ev.key.toLowerCase();
    if (k === "g") {
      setOpen(!open);
      return true;
    }
    if (!open) return false;
    if ((ev.metaKey || ev.ctrlKey) && k === "z") {
      if (ev.shiftKey) store.redo();
      else store.undo();
      return true;
    }
    if ((ev.metaKey || ev.ctrlKey) && k === "d" && selectedNodeId) {
      const dup = store.duplicateNode(selectedNodeId);
      if (dup) selectedNodeId = dup.id;
      return true;
    }
    if ((ev.key === "Delete" || ev.key === "Backspace") && selectedNodeId) {
      const ok = store.removeNode(selectedNodeId);
      if (ok) selectedNodeId = null;
      return true;
    }
    if (k === "f") {
      fitToView();
      return true;
    }
    return false;
  }

  function applyGraphUrlParam(encoded) {
    if (!encoded) return false;
    const g = decodeGraphFromBase64(encoded, nodeDefs);
    if (!g) return false;
    store.load(g, { resetHistory: true });
    return true;
  }

  rebuildDom();

  return {
    root,
    setVisible,
    setOpen,
    isOpen: () => open,
    getEffectiveWidth: () => (visible && open && !window.matchMedia("(max-width: 900px)").matches) ? widthPx : 0,
    getThumbCanvas: (nodeId) => thumbCanvases.get(nodeId) || null,
    setCompileStatus(ok, msg = "") {
      compileStatus = { ok: !!ok, msg };
      updateStatusLabel();
    },
    fitToView,
    handleKeyDown,
    applyGraphUrlParam,
    getEncodedGraph: () => encodeGraphToBase64(store.getState()),
    refreshSubbar: () => { if (typeof buildSubbar === "function") buildSubbar($subbar, pl); },
  };
}
