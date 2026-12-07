// FX Lab #39: Music Lab — Live 80s Synthwave & Multi-Sample Interactive Mixer.
// - Reuses FX Lab's 6 real-time 3D WebGL2 engines via createFoleyRenderer3D (ZERO raster backdrops!).
// - 5 live stems (Drums, Bass, Pads, Arp, Lead) playing MIT FluidR3_GM multi-samples + 80s Analog DSP
//   (True Gated Reverb, Juno Stereo Chorus, Tempo-Synced Dotted-8th Ping-Pong Delay, 4x Tape Warmth, Hall IR).
// - Live 8-Bit Chip vs 80s Analog + Samples A|B Split comparison under one beat-locked scheduler.
// - Scale-locked live jamming when clicking/dragging on the open 3D stage.
// - 3-Way AI Live Mixing: WebMCP (navigator/document.modelContext), FX Lab Mascot, and Claude in Chrome / DOM.
// Zero external dependencies. Zero audio export (settings-only share URL).

import { createFoleyRenderer3D } from "../sfxgen/renderer3d.js?v=19";
import { MUSIC_PRESETS, TRACK_META, INSTRUMENTS, CHORD_MOODS, ARP_STYLES } from "./presets.js";
import { createMusicEngine } from "./engine.js";
import { createMusicTools } from "./tools.js";
import { clamp } from "../../src/gl-utils.js";

function hexToRgb(hex) {
  const n = parseInt(String(hex || "#38bdf8").replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const INST_SHORT = {
  drums_80s: "80s Kit",
  pad_warm: "Warm Pad",
  epiano: "80s EP",
  synth_bass: "Syn Bass",
  lead_saw: "Saw Lead",
  piano: "Piano",
  harp: "Harp",
};

const MOOD_LABELS = {
  nostalgic: ["Nostalgic", "Nostalgia"],
  dreamier:  ["Dreamier",  "Senny"],
  darker:    ["Darker",    "Mroczny"],
  uplifting: ["Uplifting", "Jasny"],
  dorian:    ["Dorian",    "Dorycki"],
};

const ARP_LABELS = {
  slow8:     ["Slow 8th", "Wolne 8"],
  dreamy:    ["Dreamy",   "Senny"],
  driving16: ["16th Run", "16-tki"],
  sparse:    ["Sparse",   "Rzadki"],
  off:       ["Off",      "Brak"],
};

const FX_SLIDERS = [
  { key: "bpm",            en: "Tempo (BPM)",      pl: "Tempo (BPM)",       min: 65,  max: 160,  step: 1,    fmt: (v) => `${Math.round(v)}` },
  { key: "gatedReverb",    en: "80s Gated Reverb", pl: "Gated Reverb 80s",  min: 0,   max: 1,    step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "chorus",         en: "Juno Chorus",      pl: "Juno Chorus",       min: 0,   max: 1,    step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "tapeWarmth",     en: "Tape Warmth",      pl: "Ciepło taśmy",      min: 0,   max: 1,    step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "delayMix",       en: "Ping-Pong Delay",  pl: "Delay Ping-Pong",   min: 0,   max: 1,    step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "reverbMix",      en: "Hall Reverb",      pl: "Pogłos sali",       min: 0,   max: 1,    step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "masterCutoffHz", en: "Master Filter",    pl: "Filtr master",      min: 800, max: 18000,step: 50,   fmt: (v) => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}` },
];

const CSS_ID = "fx-music-style";
const MUSIC_CSS = `
.ml-overlay{
  position:fixed; inset:0; pointer-events:none; z-index:4;
  font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
}
.ml-overlay[hidden]{display:none!important}
.ml-canvas2d{
  position:fixed; inset:0; width:100%; height:100%;
  pointer-events:none; z-index:1;
}
.ml-canvas2d[hidden]{display:none!important}
body.is-music-lab #card{
  max-height:calc(100vh - 134px); overflow-y:auto;
}

/* Top compact mode + WebMCP status bar (right-aligned so center Split tags stay 100% unobstructed) */
.ml-topbar{
  position:fixed; top:58px; right:18px; left:auto; transform:none;
  display:flex; align-items:center; gap:8px; pointer-events:auto; z-index:6;
}
.ml-seg{
  display:inline-flex; padding:3px; border-radius:999px;
  background:rgba(10,14,26,.78); border:1px solid rgba(148,163,184,.26);
  backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);
  box-shadow:0 8px 24px rgba(0,0,0,.38);
}
.ml-seg button{
  appearance:none; border:0; background:transparent; color:#cbd5e1;
  font:600 11.5px/1 inherit; padding:6px 12px; border-radius:999px;
  cursor:pointer; transition:background .16s,color .16s;
  white-space:nowrap;
}
.ml-seg button:hover{color:#fff}
.ml-seg button[aria-pressed="true"]{
  background:linear-gradient(135deg,#38bdf8,#818cf8); color:#040814;
  box-shadow:0 2px 10px rgba(56,189,248,.35);
}
.ml-mcp-pill{
  display:inline-flex; align-items:center; gap:6px;
  padding:6px 11px; border-radius:999px;
  background:rgba(10,14,26,.78); border:1px solid rgba(148,163,184,.26);
  backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);
  color:#cbd5e1; font:600 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
  box-shadow:0 8px 24px rgba(0,0,0,.38);
  transition:border-color .2s,box-shadow .2s,color .2s;
  white-space:nowrap;
}
.ml-mcp-pill .ml-dot{
  width:7px; height:7px; border-radius:50%; background:#38bdf8;
  box-shadow:0 0 8px rgba(56,189,248,.85);
}
.ml-mcp-pill.is-live .ml-dot{background:#34d399; box-shadow:0 0 9px rgba(52,211,153,.9)}
.ml-mcp-pill.is-flash{
  border-color:#38bdf8; color:#fff;
  box-shadow:0 0 18px rgba(56,189,248,.48);
}

/* Bottom 5-track mixer deck (floats cleanly right of #card & above Mascot button) */
.ml-dock{
  position:fixed; right:18px; bottom:126px;
  width:min(660px, calc(100vw - 558px));
  min-width:440px;
  background:rgba(9,13,24,.84);
  border:1px solid rgba(148,163,184,.24);
  border-radius:16px; padding:10px 12px 11px;
  backdrop-filter:blur(14px); -webkit-backdrop-filter:blur(14px);
  box-shadow:0 14px 40px rgba(0,0,0,.52);
  pointer-events:auto; z-index:6; color:#e2e8f0;
}
.ml-transport{
  display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  margin-bottom:8px;
}
.ml-play{
  appearance:none; border:0; border-radius:10px; padding:7px 14px;
  background:linear-gradient(135deg,#38bdf8,#a855f7); color:#050816;
  font:800 12px/1 inherit; cursor:pointer; display:inline-flex; align-items:center; gap:6px;
  box-shadow:0 4px 14px rgba(56,189,248,.35);
  transition:transform .12s,filter .12s;
}
.ml-play:hover{filter:brightness(1.08)}
.ml-play:active{transform:scale(.97)}
.ml-play.is-playing{
  background:linear-gradient(135deg,#34d399,#38bdf8);
  box-shadow:0 4px 16px rgba(52,211,153,.38);
}
.ml-bpm-box{
  display:inline-flex; align-items:center; gap:4px;
  background:rgba(255,255,255,.06); border:1px solid rgba(148,163,184,.2);
  border-radius:9px; padding:3px 6px; font:700 11.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
}
.ml-bpm-box button{
  appearance:none; border:0; background:rgba(255,255,255,.09); color:#e2e8f0;
  width:19px; height:19px; border-radius:6px; cursor:pointer; font:700 12px/1 inherit;
}
.ml-bpm-box button:hover{background:rgba(56,189,248,.3); color:#fff}
.ml-meta-pill{
  font:600 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
  color:#94a3b8; padding:5px 8px; border-radius:8px;
  background:rgba(255,255,255,.04); border:1px solid rgba(148,163,184,.14);
}
.ml-meta-pill b{color:#f8fafc}
.ml-btn{
  appearance:none; border:1px solid rgba(148,163,184,.24); background:rgba(255,255,255,.06);
  color:#e2e8f0; border-radius:8px; padding:6px 10px;
  font:600 11px/1 inherit; cursor:pointer; transition:background .15s,border-color .15s;
}
.ml-btn:hover{background:rgba(56,189,248,.2); border-color:rgba(56,189,248,.5); color:#fff}
.ml-spacer{flex:1}

/* 8-bar chord timeline + GPU playhead */
.ml-bars{
  position:relative; display:grid; grid-template-columns:repeat(8,1fr); gap:4px;
  margin-bottom:9px; height:22px;
}
.ml-bar-cell{
  display:flex; align-items:center; justify-content:center;
  border-radius:6px; background:rgba(255,255,255,.05);
  border:1px solid rgba(148,163,184,.14);
  font:600 10px/1 ui-monospace,SFMono-Regular,Menlo,monospace; color:#94a3b8;
  transition:background .12s,color .12s,border-color .12s;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding:0 2px;
}
.ml-bar-cell.is-now{
  background:rgba(56,189,248,.22); border-color:rgba(56,189,248,.65); color:#fff;
}
.ml-playhead{
  position:absolute; top:0; bottom:0; left:0; width:2px;
  background:#38bdf8; box-shadow:0 0 8px #38bdf8;
  pointer-events:none; will-change:transform; opacity:.85;
}

/* 5 stem strips */
.ml-tracks{
  display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:7px;
}
.ml-strip{
  background:rgba(255,255,255,.04); border:1px solid rgba(148,163,184,.16);
  border-radius:10px; padding:7px 8px 6px;
  transition:border-color .18s,box-shadow .18s,opacity .18s;
}
.ml-strip.is-muted{opacity:.44}
.ml-strip.is-ai{
  border-color:#38bdf8; box-shadow:0 0 14px rgba(56,189,248,.45);
}
.ml-strip-top{
  display:flex; align-items:center; justify-content:space-between; gap:4px; margin-bottom:4px;
}
.ml-strip-name{
  display:flex; align-items:center; gap:5px; font:700 11.5px/1 inherit; color:#f1f5f9;
  min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.ml-strip-dot{width:7px; height:7px; border-radius:50%; flex:none}
.ml-strip-ms{display:inline-flex; gap:3px}
.ml-ms{
  appearance:none; width:18px; height:17px; border-radius:5px; padding:0;
  border:1px solid rgba(148,163,184,.24); background:rgba(255,255,255,.06);
  color:#94a3b8; font:800 9.5px/1 inherit; cursor:pointer;
}
.ml-ms:hover{color:#fff; border-color:rgba(255,255,255,.45)}
.ml-ms.is-mute[aria-pressed="true"]{background:#f43f5e; border-color:#fb7185; color:#fff}
.ml-ms.is-solo[aria-pressed="true"]{background:#f59e0b; border-color:#fbbf24; color:#090d18}
.ml-strip-inst{
  font:600 9.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace; color:#64748b;
  margin-bottom:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
.ml-vol{
  width:100%; height:14px; margin:0; accent-color:var(--tr-col, #38bdf8); cursor:pointer;
}
.ml-vu-wrap{
  height:3px; border-radius:99px; background:rgba(255,255,255,.09);
  overflow:hidden; margin-top:3px;
}
.ml-vu{
  height:100%; width:100%; transform-origin:0 50%; transform:scaleX(0);
  background:var(--tr-col, #38bdf8); will-change:transform;
}

/* Tune FX collapsible drawer inside #card */
.ml-drawer-host{margin-top:8px; border-top:1px solid rgba(148,163,184,.18); padding-top:8px}
.ml-drawer-btn{
  appearance:none; width:100%; display:flex; align-items:center; justify-content:space-between;
  background:rgba(255,255,255,.05); border:1px solid rgba(148,163,184,.22);
  color:#e2e8f0; border-radius:9px; padding:6px 10px;
  font:700 11.5px/1.2 inherit; cursor:pointer;
}
.ml-drawer-btn:hover{background:rgba(56,189,248,.16); border-color:rgba(56,189,248,.45)}
.ml-drawer-body{
  margin-top:8px; display:flex; flex-direction:column; gap:7px;
  max-height:175px; overflow-y:auto; padding-right:2px;
}
.ml-drawer-body[hidden]{display:none}
.ml-sl-row{display:grid; grid-template-columns:108px 1fr 40px; align-items:center; gap:6px; font-size:11px}
.ml-sl-row label{color:#cbd5e1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis}
.ml-sl-row input{width:100%; accent-color:#38bdf8}
.ml-sl-row span{font:600 10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace; color:#94a3b8; text-align:right}
.ml-chip-group{display:flex; flex-wrap:wrap; gap:4px; align-items:center}
.ml-chip-label{font:700 10px/1 inherit; color:#94a3b8; text-transform:uppercase; letter-spacing:.05em; width:100%; margin-top:2px}
.ml-chip{
  appearance:none; border:1px solid rgba(148,163,184,.24); background:rgba(255,255,255,.05);
  color:#cbd5e1; border-radius:7px; padding:4px 7px; font:600 10.5px/1 inherit; cursor:pointer;
}
.ml-chip:hover{border-color:#38bdf8; color:#fff}
.ml-chip[aria-pressed="true"]{background:rgba(56,189,248,.24); border-color:#38bdf8; color:#fff}
.ml-inst-grid{display:grid; grid-template-columns:1fr 1fr; gap:5px; margin-top:2px}
.ml-inst-sel{
  display:flex; flex-direction:column; gap:2px; font-size:10px; color:#94a3b8;
}
.ml-inst-sel select{
  background:rgba(15,23,42,.88); color:#e2e8f0; border:1px solid rgba(148,163,184,.26);
  border-radius:6px; padding:3px 5px; font:600 10.5px/1.2 inherit;
}

@media (max-width: 1020px){
  .ml-dock{
    left:12px; right:12px; width:auto; min-width:0; bottom:56px; padding:8px 9px;
  }
}
@media (max-width: 780px){
  .ml-topbar{top:52px; left:50%; right:auto; transform:translateX(-50%); gap:5px}
  .ml-seg button{padding:5px 8px; font-size:10.5px}
  .ml-mcp-pill{display:none}
  .ml-dock{bottom:48px; padding:7px 8px}
  .ml-bars{height:18px; margin-bottom:6px}
  .ml-bar-cell{font-size:8.5px}
  .ml-tracks{gap:4px}
  .ml-strip{padding:5px 5px}
  .ml-strip-top{flex-direction:column; align-items:flex-start; gap:3px; margin-bottom:3px}
  .ml-strip-name{font-size:10px}
  .ml-strip-inst{display:none}
  .ml-ms{width:17px; height:16px; font-size:8.5px}
  .ml-meta-pill{display:none}
}
`;

export async function createMusicEffect(gl, { canvas } = {}) {
  if (!document.getElementById(CSS_ID)) {
    const st = document.createElement("style");
    st.id = CSS_ID;
    st.textContent = MUSIC_CSS;
    document.head.appendChild(st);
  }

  const renderer3d = await createFoleyRenderer3D(gl);

  let visible = false;
  let presetIdx = 0;
  let simTime = 0;
  let beatPulse = 0;
  let waveAge = -1;
  let waveEnergy = 0.6;
  let splitOn = false;
  let splitPos = 0.5;
  let camYaw = 0;
  let camPitch = 0;
  let drawerOpen = false;
  let aiFlashTimer = null;
  let mcpFlashText = "";
  let cachedBarsWidth = 0;
  let cachedDockRect = null;

  // Stage floating jam sparks
  const sparks = [];

  const getLang = () => (document.documentElement.lang === "pl" ? "pl" : "en");

  // 2D crisp overlay canvas for live waveform ribbon + scale-locked jam sparks
  const overlay2d = document.createElement("canvas");
  overlay2d.className = "ml-canvas2d";
  overlay2d.hidden = true;
  document.body.appendChild(overlay2d);
  const ctx2d = overlay2d.getContext("2d");

  // Main HUD container
  const hud = document.createElement("div");
  hud.className = "ml-overlay";
  hud.hidden = true;
  hud.innerHTML = `
    <div class="ml-topbar">
      <div class="ml-seg" role="group" aria-label="Sound engine mode">
        <button type="button" data-music-mode="retro" aria-pressed="false">8-Bit Chip</button>
        <button type="button" data-music-mode="analog" aria-pressed="true">80s Analog</button>
        <button type="button" data-music-mode="split" aria-pressed="false">A|B Split</button>
      </div>
      <div class="ml-mcp-pill" id="mlMcpPill" title="WebMCP & AI Mixer tools ready">
        <span class="ml-dot"></span>
        <span id="mlMcpText">WebMCP · 7 tools</span>
      </div>
    </div>

    <div class="ml-dock" id="mlDock" role="region" aria-label="Music Lab 5-Track Mixer">
      <div class="ml-transport">
        <button type="button" class="ml-play" id="mlPlayBtn" data-music-play="true">▶ Play</button>
        <div class="ml-bpm-box" aria-label="Tempo BPM">
          <button type="button" id="mlBpmDown" aria-label="Decrease BPM">−</button>
          <span id="mlBpmVal">100 BPM</span>
          <button type="button" id="mlBpmUp" aria-label="Increase BPM">+</button>
        </div>
        <div class="ml-meta-pill" id="mlMetaPill">Bar <b>1/8</b> · <b>Am9</b> · 19.2s</div>
        <div class="ml-spacer"></div>
        <button type="button" class="ml-btn" id="mlFillBtn" data-music-fill="true">Drum Fill</button>
        <button type="button" class="ml-btn" id="mlResetBtn" data-music-reset="true">Reset</button>
      </div>
      <div class="ml-bars" id="mlBars">
        ${Array.from({ length: 8 }, (_, i) => `<div class="ml-bar-cell" data-bar="${i}">—</div>`).join("")}
        <div class="ml-playhead" id="mlPlayhead"></div>
      </div>
      <div class="ml-tracks" id="mlTracks"></div>
    </div>
  `;
  document.body.appendChild(hud);

  const $mcpPill = hud.querySelector("#mlMcpPill");
  const $mcpText = hud.querySelector("#mlMcpText");
  const $dockEl = hud.querySelector("#mlDock");
  const $playBtn = hud.querySelector("#mlPlayBtn");
  const $bpmVal = hud.querySelector("#mlBpmVal");
  const $metaPill = hud.querySelector("#mlMetaPill");
  const $barsEl = hud.querySelector("#mlBars");
  const $playhead = hud.querySelector("#mlPlayhead");
  const $barCells = [...$barsEl.querySelectorAll(".ml-bar-cell")];
  const $tracksEl = hud.querySelector("#mlTracks");
  const $modeBtns = [...hud.querySelectorAll("[data-music-mode]")];

  // Build 5 track strips
  const stripEls = {};
  for (const meta of TRACK_META) {
    const el = document.createElement("div");
    el.className = "ml-strip";
    el.style.setProperty("--tr-col", meta.color);
    el.dataset.musicTrack = meta.id;
    el.innerHTML = `
      <div class="ml-strip-top">
        <span class="ml-strip-name"><span class="ml-strip-dot" style="background:${meta.color}"></span><span class="ml-tlabel">${meta.en}</span></span>
        <span class="ml-strip-ms">
          <button type="button" class="ml-ms is-mute" data-music-mute="${meta.id}" aria-pressed="false" aria-label="Mute ${meta.en}" title="Mute ${meta.en}">M</button>
          <button type="button" class="ml-ms is-solo" data-music-solo="${meta.id}" aria-pressed="false" aria-label="Solo ${meta.en}" title="Solo ${meta.en}">S</button>
        </span>
      </div>
      <div class="ml-strip-inst"></div>
      <input type="range" class="ml-vol" min="0" max="1.2" step="0.02" value="0.8" data-music-vol="${meta.id}" aria-label="${meta.en} volume">
      <div class="ml-vu-wrap"><div class="ml-vu"></div></div>
    `;
    $tracksEl.appendChild(el);
    stripEls[meta.id] = {
      root: el,
      label: el.querySelector(".ml-tlabel"),
      muteBtn: el.querySelector(".is-mute"),
      soloBtn: el.querySelector(".is-solo"),
      inst: el.querySelector(".ml-strip-inst"),
      vol: el.querySelector(".ml-vol"),
      vu: el.querySelector(".ml-vu"),
      aiTimer: null,
    };
  }

  // Build collapsible Tune FX drawer inside #card
  const drawerHost = document.createElement("div");
  drawerHost.className = "ml-drawer-host";
  drawerHost.hidden = true;
  drawerHost.innerHTML = `
    <button type="button" class="ml-drawer-btn" id="mlDrawerBtn" aria-expanded="false">
      <span id="mlDrawerLbl">Tune 80s FX & Samples</span>
      <span id="mlDrawerCaret">▾</span>
    </button>
    <div class="ml-drawer-body" id="mlDrawerBody" hidden></div>
  `;
  const cardEl = document.getElementById("card");
  if (cardEl) cardEl.appendChild(drawerHost);
  const $drawerBtn = drawerHost.querySelector("#mlDrawerBtn");
  const $drawerLbl = drawerHost.querySelector("#mlDrawerLbl");
  const $drawerCaret = drawerHost.querySelector("#mlDrawerCaret");
  const $drawerBody = drawerHost.querySelector("#mlDrawerBody");

  const fxInputs = {};
  const moodBtns = {};
  const arpBtns = {};
  const instSelects = {};

  function buildDrawerContents() {
    $drawerBody.innerHTML = "";
    const pl = getLang() === "pl";
    for (const sl of FX_SLIDERS) {
      const row = document.createElement("div");
      row.className = "ml-sl-row";
      row.innerHTML = `
        <label for="ml-fx-${sl.key}">${pl ? sl.pl : sl.en}</label>
        <input id="ml-fx-${sl.key}" type="range" min="${sl.min}" max="${sl.max}" step="${sl.step}" data-music-fx="${sl.key}">
        <span></span>
      `;
      const inp = row.querySelector("input");
      const valEl = row.querySelector("span");
      inp.addEventListener("input", () => {
        const v = parseFloat(inp.value);
        engine.setFx({ [sl.key]: v });
        valEl.textContent = sl.fmt(v);
        syncAppUrl();
      });
      fxInputs[sl.key] = { inp, valEl, fmt: sl.fmt };
      $drawerBody.appendChild(row);
    }

    // Chord mood chips
    const moodWrap = document.createElement("div");
    moodWrap.className = "ml-chip-group";
    moodWrap.innerHTML = `<span class="ml-chip-label">${pl ? "Harmonia (8 taktów)" : "Chord Mood (8 Bars)"}</span>`;
    for (const id of Object.keys(CHORD_MOODS)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ml-chip";
      b.dataset.musicMood = id;
      b.textContent = pl ? MOOD_LABELS[id][1] : MOOD_LABELS[id][0];
      b.addEventListener("click", () => {
        engine.remixPattern({ mood: id });
        syncAppUrl();
      });
      moodBtns[id] = b;
      moodWrap.appendChild(b);
    }
    $drawerBody.appendChild(moodWrap);

    // Arp style chips
    const arpWrap = document.createElement("div");
    arpWrap.className = "ml-chip-group";
    arpWrap.innerHTML = `<span class="ml-chip-label">${pl ? "Styl Arpeggio" : "Arpeggio Pattern"}</span>`;
    for (const id of Object.keys(ARP_STYLES)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ml-chip";
      b.dataset.musicArp = id;
      b.textContent = pl ? ARP_LABELS[id][1] : ARP_LABELS[id][0];
      b.addEventListener("click", () => {
        engine.remixPattern({ arpStyle: id });
        syncAppUrl();
      });
      arpBtns[id] = b;
      arpWrap.appendChild(b);
    }
    $drawerBody.appendChild(arpWrap);

    // MIT Instrument selectors for melodic tracks
    const instTitle = document.createElement("span");
    instTitle.className = "ml-chip-label";
    instTitle.textContent = pl ? "Sample (FluidR3_GM · MIT)" : "Multi-Samples (FluidR3_GM · MIT)";
    $drawerBody.appendChild(instTitle);

    const grid = document.createElement("div");
    grid.className = "ml-inst-grid";
    for (const trId of ["pads", "arp", "lead", "bass"]) {
      const meta = TRACK_META.find((t) => t.id === trId);
      const wrap = document.createElement("label");
      wrap.className = "ml-inst-sel";
      wrap.innerHTML = `<span>${pl ? meta.pl : meta.en}</span>`;
      const sel = document.createElement("select");
      sel.dataset.musicInstrument = trId;
      for (const inst of INSTRUMENTS) {
        const opt = document.createElement("option");
        opt.value = inst.id;
        opt.textContent = inst.label;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        engine.setTrack(trId, { instrument: sel.value });
        syncAppUrl();
      });
      instSelects[trId] = sel;
      wrap.appendChild(sel);
      grid.appendChild(wrap);
    }
    $drawerBody.appendChild(grid);
  }

  // Create WebAudio engine
  const engine = createMusicEngine({
    onHit: ({ kick, snare, lead }) => {
      if (kick) beatPulse = Math.max(beatPulse, 0.85);
      if (snare) {
        beatPulse = Math.max(beatPulse, 0.98);
        waveAge = 0;
        waveEnergy = 0.72 + (engine.state.fx.gatedReverb || 0.5) * 0.28;
      } else if (lead && waveAge < 0) {
        beatPulse = Math.max(beatPulse, 0.45);
      }
    },
    onStateChange: () => {
      syncUiFromEngine();
    },
  });

  function flashTrackAi(trackId) {
    const s = stripEls[trackId];
    if (!s) return;
    s.root.classList.add("is-ai");
    clearTimeout(s.aiTimer);
    s.aiTimer = setTimeout(() => s.root.classList.remove("is-ai"), 1100);
  }

  function flashMcpBadge(text) {
    mcpFlashText = text;
    $mcpPill.classList.add("is-flash");
    $mcpText.textContent = text;
    clearTimeout(aiFlashTimer);
    aiFlashTimer = setTimeout(() => {
      mcpFlashText = "";
      $mcpPill.classList.remove("is-flash");
      updateMcpPill();
    }, 2400);
  }

  // Create Unified AI Mixer Tools (WebMCP + Mascot + window.FXLAB.music)
  const toolsCtrl = createMusicTools({
    engine,
    onPresetSelect: (idx) => {
      presetIdx = idx;
      engine.loadPreset(idx, { keepTransport: true });
      if (window.FXLAB?.setStep) window.FXLAB.setStep(idx);
      syncUiFromEngine();
    },
    onVisualAction: ({ tool, args, summary }) => {
      flashMcpBadge(`AI · ${summary}`);
      if (args?.track) flashTrackAi(args.track);
      if (tool === "music_trigger_fill") {
        waveAge = 0;
        waveEnergy = 0.95;
        beatPulse = 1.0;
      }
      syncUiFromEngine();
      syncAppUrl();
    },
  });

  function syncAppUrl() {
    if (visible && window.FXLAB?.syncUrl) window.FXLAB.syncUrl();
  }

  function updateMcpPill() {
    if (mcpFlashText) return;
    const st = toolsCtrl.publicApi.getWebMcpStatus();
    $mcpPill.classList.toggle("is-live", st.registered);
    $mcpText.textContent = st.registered
      ? `WebMCP Live · ${st.toolCount} tools`
      : `AI Mixer · ${st.toolCount} tools`;
  }

  function syncUiFromEngine() {
    const snap = engine.getSnapshot();
    const pl = getLang() === "pl";

    // Play/Pause button
    $playBtn.textContent = snap.playing
      ? (pl ? "❚❚ Pauza" : "❚❚ Pause")
      : (pl ? "▶ Graj" : "▶ Play");
    $playBtn.classList.toggle("is-playing", snap.playing);
    $bpmVal.textContent = `${snap.bpm} BPM`;

    $metaPill.innerHTML = `${pl ? "Takt" : "Bar"} <b>${snap.currentBar}/${snap.bars}</b> · <b>${snap.currentChord}</b> · ${snap.loopSeconds}s`;

    // Mode buttons
    for (const b of $modeBtns) {
      const m = b.dataset.musicMode;
      const active = m === "split" ? splitOn : (!splitOn && snap.mode === m);
      b.setAttribute("aria-pressed", String(active));
    }

    // 8-bar chord strip
    for (let i = 0; i < $barCells.length; i++) {
      $barCells[i].textContent = snap.chords[i] || "—";
      $barCells[i].classList.toggle("is-now", snap.playing && (snap.currentBar - 1) === i);
    }

    // 5 track strips
    for (const meta of TRACK_META) {
      const tr = snap.tracks[meta.id];
      const ui = stripEls[meta.id];
      if (!tr || !ui) continue;
      ui.label.textContent = pl ? meta.pl : meta.en;
      ui.root.classList.toggle("is-muted", !!tr.mute);
      ui.muteBtn.setAttribute("aria-pressed", String(!!tr.mute));
      ui.soloBtn.setAttribute("aria-pressed", String(!!tr.solo));
      ui.inst.textContent = INST_SHORT[tr.instrument] || tr.instrument;
      if (document.activeElement !== ui.vol) ui.vol.value = String(tr.volume);
    }

    // FX drawer sliders & chips
    for (const sl of FX_SLIDERS) {
      const item = fxInputs[sl.key];
      if (!item) continue;
      const val = sl.key === "bpm" ? snap.bpm : snap.fx[sl.key];
      if (document.activeElement !== item.inp && val !== undefined) {
        item.inp.value = String(val);
      }
      if (val !== undefined) item.valEl.textContent = sl.fmt(val);
    }
    for (const [id, b] of Object.entries(arpBtns)) {
      b.setAttribute("aria-pressed", String(snap.arpStyle === id));
    }
    const chordStr = snap.chords.join("|");
    for (const [id, b] of Object.entries(moodBtns)) {
      b.setAttribute("aria-pressed", String(CHORD_MOODS[id].join("|") === chordStr));
    }
    for (const [trId, sel] of Object.entries(instSelects)) {
      if (snap.tracks[trId]?.instrument) sel.value = snap.tracks[trId].instrument;
    }

    $drawerLbl.textContent = pl ? "Ustawienia FX 80s i Sample" : "Tune 80s FX & Samples";
    updateMcpPill();
  }

  // Wire UI Events
  $playBtn.addEventListener("click", () => engine.togglePlay());
  hud.querySelector("#mlBpmDown").addEventListener("click", () => {
    engine.setFx({ bpm: engine.state.bpm - 5 });
    syncAppUrl();
  });
  hud.querySelector("#mlBpmUp").addEventListener("click", () => {
    engine.setFx({ bpm: engine.state.bpm + 5 });
    syncAppUrl();
  });
  hud.querySelector("#mlFillBtn").addEventListener("click", () => {
    engine.triggerFill(4);
    waveAge = 0;
    waveEnergy = 0.92;
    beatPulse = 1.0;
  });
  hud.querySelector("#mlResetBtn").addEventListener("click", () => {
    engine.loadPreset(presetIdx, { keepTransport: true });
    syncAppUrl();
  });

  for (const b of $modeBtns) {
    b.addEventListener("click", () => {
      const m = b.dataset.musicMode;
      if (m === "split") {
        splitOn = !splitOn;
        if (window.FXLAB?.setSplit) window.FXLAB.setSplit(splitOn);
      } else {
        splitOn = false;
        if (window.FXLAB?.setSplit) window.FXLAB.setSplit(false);
        engine.setMode(m);
      }
      syncUiFromEngine();
      syncAppUrl();
    });
  }

  for (const meta of TRACK_META) {
    const ui = stripEls[meta.id];
    ui.muteBtn.addEventListener("click", () => {
      engine.setTrack(meta.id, { mute: !engine.state.tracks[meta.id].mute });
      syncAppUrl();
    });
    ui.soloBtn.addEventListener("click", () => {
      engine.setTrack(meta.id, { solo: !engine.state.tracks[meta.id].solo });
      syncAppUrl();
    });
    ui.vol.addEventListener("input", () => {
      engine.setTrack(meta.id, { volume: parseFloat(ui.vol.value) });
    });
    ui.vol.addEventListener("change", () => syncAppUrl());
  }

  $drawerBtn.addEventListener("click", () => {
    drawerOpen = !drawerOpen;
    $drawerBody.hidden = !drawerOpen;
    $drawerBtn.setAttribute("aria-expanded", String(drawerOpen));
    $drawerCaret.textContent = drawerOpen ? "▴" : "▾";
  });

  document.addEventListener("fxlab:lang", () => {
    buildDrawerContents();
    syncUiFromEngine();
  });

  buildDrawerContents();
  syncUiFromEngine();

  function refreshCachedWidths() {
    cachedBarsWidth = $barsEl.getBoundingClientRect().width || 560;
    const dr = $dockEl.getBoundingClientRect();
    cachedDockRect = dr.width > 100 ? { left: dr.left, right: dr.right, top: dr.top } : null;
  }
  window.addEventListener("resize", refreshCachedWidths);

  function spawnSpark(cssX, cssY, label, color) {
    sparks.push({ x: cssX, y: cssY, label, color, age: 0, maxAge: 1.05 });
    if (sparks.length > 18) sparks.shift();
  }

  function render2dOverlay(cssW, cssH, dpr, tel, accentHex) {
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (overlay2d.width !== pw || overlay2d.height !== ph) {
      overlay2d.width = pw;
      overlay2d.height = ph;
    }
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.clearRect(0, 0, cssW, cssH);

    // Subtle live stereo waveform ribbon framed cleanly right above the mixer deck (never crosses #card!)
    if (tel.playing && tel.waveData && tel.waveData.length > 8) {
      const [r, g, b] = hexToRgb(accentHex);
      const isMob = cssW <= 780;
      const x0 = cachedDockRect ? cachedDockRect.left + 8 : (isMob ? 18 : Math.max(550, cssW - 670));
      const x1 = cachedDockRect ? cachedDockRect.right - 8 : (cssW - 22);
      const midY = cachedDockRect ? cachedDockRect.top - 28 : (cssH * 0.56);
      const span = Math.max(80, x1 - x0);
      const len = tel.waveData.length;

      ctx2d.save();
      ctx2d.lineWidth = 3.2;
      ctx2d.strokeStyle = `rgba(${r},${g},${b},0.22)`;
      ctx2d.beginPath();
      for (let i = 0; i < len; i += 2) {
        const px = x0 + (i / (len - 1)) * span;
        const py = midY + tel.waveData[i] * 58;
        if (i === 0) ctx2d.moveTo(px, py);
        else ctx2d.lineTo(px, py);
      }
      ctx2d.stroke();

      ctx2d.lineWidth = 1.4;
      ctx2d.strokeStyle = `rgba(248,250,252,0.72)`;
      ctx2d.stroke();
      ctx2d.restore();
    }

    // Floating scale-locked jam note sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      const u = sp.age / sp.maxAge;
      if (u >= 1) {
        sparks.splice(i, 1);
        continue;
      }
      const alpha = (1 - u) * (1 - u);
      const rad = 12 + u * 44;
      const [r, g, b] = hexToRgb(sp.color);
      ctx2d.save();
      ctx2d.strokeStyle = `rgba(${r},${g},${b},${(alpha * 0.85).toFixed(3)})`;
      ctx2d.lineWidth = 2;
      ctx2d.beginPath();
      ctx2d.arc(sp.x, sp.y, rad, 0, Math.PI * 2);
      ctx2d.stroke();

      ctx2d.fillStyle = `rgba(248,250,252,${alpha.toFixed(3)})`;
      ctx2d.font = "700 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx2d.textAlign = "center";
      ctx2d.fillText(sp.label, sp.x, sp.y - 10 - u * 26);
      ctx2d.restore();
    }
  }

  let lastDragJamTime = 0;

  return {
    id: "music",
    defaultCamera: { yaw: 0, pitch: 0.08, dist: 4.5, lookY: 0.8, fovDeg: 48, autoOrbitSpeed: 0 },

    setVisible(isVis) {
      visible = !!isVis;
      document.body.classList.toggle("is-music-lab", visible);
      hud.hidden = !visible;
      overlay2d.hidden = !visible;
      drawerHost.hidden = !visible;
      if (visible) {
        if (window.FXLAB) window.FXLAB.music = toolsCtrl.publicApi;
        toolsCtrl.registerWebMcp();
        requestAnimationFrame(refreshCachedWidths);
        syncUiFromEngine();
      } else {
        engine.stop(false);
        toolsCtrl.unregister();
      }
    },

    enterStep(idx) {
      presetIdx = clamp(idx, 0, MUSIC_PRESETS.length - 1);
      engine.loadPreset(presetIdx, { keepTransport: true });
      syncUiFromEngine();
    },

    triggerAction(actionId) {
      if (actionId === "play") engine.togglePlay();
      else if (actionId === "fill") {
        engine.triggerFill(4);
        waveAge = 0;
        waveEnergy = 0.92;
        beatPulse = 1.0;
      }
      syncUiFromEngine();
    },

    isActionActive(actionId) {
      if (actionId === "play") return engine.isPlaying;
      return false;
    },

    getTechBadge() {
      const snap = engine.getSnapshot();
      return `${snap.bpm} BPM · ${snap.mode === "retro" ? "8-BIT CHIP" : "80s ANALOG"} · WebMCP`;
    },

    getSplitLabels(_step, lang) {
      return lang === "pl"
        ? { left: "8-BIT CHIP SYNTH", right: "80s ANALOG + SAMPLE" }
        : { left: "8-BIT CHIP SYNTH", right: "80s ANALOG + SAMPLES" };
    },

    onKeyDown(ev) {
      if (!visible) return false;
      if (ev.key === " ") {
        engine.togglePlay();
        return true;
      }
      if (ev.key === "f" || ev.key === "F") {
        engine.triggerFill(4);
        waveAge = 0;
        waveEnergy = 0.92;
        beatPulse = 1.0;
        return true;
      }
      return false;
    },

    onCanvasClick(ndcX, ndcY) {
      if (!visible) return;
      const normX = clamp((ndcX + 1) * 0.5, 0, 1);
      const normY = clamp((1 - ndcY) * 0.5, 0, 1);
      const hit = engine.playJamNote(normX, normY);
      const cssX = normX * window.innerWidth;
      const cssY = normY * window.innerHeight;
      spawnSpark(cssX, cssY, hit.note, engine.state.accent || "#38bdf8");
      waveAge = 0;
      waveEnergy = 0.65;
      beatPulse = Math.max(beatPulse, 0.72);
    },

    onPointerMove(ndcX, ndcY) {
      if (!visible) return;
      camYaw = clamp(ndcX, -1, 1) * 0.6;
      camPitch = clamp(ndcY, -1, 1) * 0.35;
      const now = performance.now();
      if (now - lastDragJamTime > 155) {
        lastDragJamTime = now;
        const normX = clamp((ndcX + 1) * 0.5, 0, 1);
        const normY = clamp((1 - ndcY) * 0.5, 0, 1);
        const hit = engine.playJamNote(normX, normY);
        spawnSpark(normX * window.innerWidth, normY * window.innerHeight, hit.note, engine.state.accent || "#38bdf8");
      }
    },

    onReset() {
      engine.loadPreset(presetIdx, { keepTransport: true });
      camYaw = 0;
      camPitch = 0;
      syncUiFromEngine();
    },

    applyUrlParams(params) {
      if (!params) return;
      const m = params.get("mode");
      if (m === "analog" || m === "retro") engine.setMode(m);
      const fxPatch = {};
      const bpm = parseFloat(params.get("bpm"));
      if (Number.isFinite(bpm)) fxPatch.bpm = bpm;
      const gate = parseFloat(params.get("gate"));
      if (Number.isFinite(gate)) fxPatch.gatedReverb = gate;
      const ch = parseFloat(params.get("chorus"));
      if (Number.isFinite(ch)) fxPatch.chorus = ch;
      const wm = parseFloat(params.get("warmth"));
      if (Number.isFinite(wm)) fxPatch.tapeWarmth = wm;
      const dl = parseFloat(params.get("delay"));
      if (Number.isFinite(dl)) fxPatch.delayMix = dl;
      const rv = parseFloat(params.get("rev"));
      if (Number.isFinite(rv)) fxPatch.reverbMix = rv;
      if (Object.keys(fxPatch).length) engine.setFx(fxPatch);

      const mood = params.get("mood");
      const arp = params.get("arp");
      if (mood || arp) engine.remixPattern({ ...(mood ? { mood } : {}), ...(arp ? { arpStyle: arp } : {}) });

      const muted = params.get("mute");
      if (muted && muted !== "1") {
        const set = new Set(muted.split(","));
        for (const t of TRACK_META) {
          if (set.has(t.id)) engine.setTrack(t.id, { mute: true });
        }
      }
      syncUiFromEngine();
    },

    getUrlParams() {
      const snap = engine.getSnapshot();
      const out = {
        mode: snap.mode,
        bpm: String(snap.bpm),
        arp: snap.arpStyle,
      };
      const muted = TRACK_META.filter((t) => snap.tracks[t.id]?.mute).map((t) => t.id);
      if (muted.length) out.mute = muted.join(",");
      return out;
    },

    update(dt, isPaused, _step, splitState) {
      if (!visible) return;
      if (!isPaused) simTime += dt;
      beatPulse *= Math.exp(-dt * 6.5);
      if (waveAge >= 0) {
        waveAge += dt;
        if (waveAge > 1.35) waveAge = -1;
      }
      for (const sp of sparks) sp.age += dt;

      if (splitState) {
        if (splitOn !== !!splitState.enabled) {
          splitOn = !!splitState.enabled;
          syncUiFromEngine();
        }
        splitPos = splitState.pos ?? 0.5;
        // In A|B split mode, sweeping the divider right plays 80s Analog, left plays 8-Bit Chip!
        if (splitOn) {
          const want = splitPos > 0.52 ? "retro" : "analog";
          if (engine.mode !== want) engine.setMode(want);
        }
      }

      // Live VU bars & GPU playhead (zero DOM layout reads!)
      const tel = engine.getTelemetry(dt);
      for (const meta of TRACK_META) {
        const ui = stripEls[meta.id];
        if (ui) {
          const p = clamp(tel.peaks[meta.id] || 0, 0, 1);
          ui.vu.style.transform = `scaleX(${p.toFixed(3)})`;
        }
      }
      if (tel.playing) {
        const frac = ((tel.bar - 1) * 16 + (tel.step - 1)) / Math.max(1, tel.totalSteps);
        const w = cachedBarsWidth || 560;
        $playhead.style.transform = `translate3d(${(frac * w).toFixed(1)}px, 0, 0)`;
        $playhead.style.opacity = "0.9";
      } else {
        $playhead.style.opacity = "0.25";
      }

      // Update bar highlights & meta pill gently when bar changes
      const curBarIdx = tel.bar - 1;
      for (let i = 0; i < $barCells.length; i++) {
        const on = tel.playing && i === curBarIdx;
        if ($barCells[i].classList.contains("is-now") !== on) {
          $barCells[i].classList.toggle("is-now", on);
          const snap = engine.getSnapshot();
          const pl = getLang() === "pl";
          $metaPill.innerHTML = `${pl ? "Takt" : "Bar"} <b>${snap.currentBar}/${snap.bars}</b> · <b>${snap.currentChord}</b> · ${snap.loopSeconds}s`;
        }
      }
    },

    render(w, h, _step, splitState) {
      const cssW = window.innerWidth || 1280;
      const cssH = window.innerHeight || 720;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const isMob = cssW <= 780;
      const stageX0 = isMob ? 0 : 352;
      const st = engine.state;

      renderer3d.render(w, h, {
        irId: st.worldId || "synth_city",
        catId: "music",
        mode: engine.mode,
        splitOn: !!splitState?.enabled,
        splitPos: splitState?.pos ?? 0.5,
        time: simTime,
        cssW,
        cssH,
        stageX0,
        stageW: Math.max(200, cssW - stageX0),
        accentHex: st.accent || "#38bdf8",
        pan: 0,
        distance: 0.22,
        camYaw,
        camPitch,
        charge: 0,
        layersPulse: beatPulse,
        retroPulse: beatPulse,
        layersWaveAge: waveAge,
        retroWaveAge: waveAge,
        waveEnergy,
      });

      const tel = engine.getTelemetry(0);
      render2dOverlay(cssW, cssH, dpr, tel, st.accent || "#38bdf8");
    },
  };
}
