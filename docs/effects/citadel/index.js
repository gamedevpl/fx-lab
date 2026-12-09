// FX Lab #43: Citadel Choir — Occult Stadium Crowd Voice Lab (Call -> 10,000-Cultist Response).
// Combines Blender-sculpted obsidian throne spire, articulated dark sorcerer, 4,200 GPU-instanced
// hooded cultists across 5 stadium tiers, volumetric mist & 3D lightning bolts with a 6-layer
// real-time Web Audio Stadium Voice Synthesizer (ElevenLabs dry stems + Live Microphone Repeat).

import { RITUAL_PHRASES, createCitadelAudioEngine } from "./crowd-audio.js?v=25";
import { createCitadelRenderer } from "./renderer.js?v=38";

const CITADEL_CSS = `
body.is-citadel-lab #splitUi,
body.is-citadel-lab footer { display:none!important; }
body.is-citadel-lab .stage { z-index:28!important; }
body.is-citadel-lab #card {
  position:fixed!important; left:14px!important; bottom:108px!important; z-index:26!important;
  margin:0!important; max-width:min(420px, calc(100vw - 28px))!important;
  pointer-events:auto!important;
}
body.is-citadel-lab #card .row { display:none!important; }
body.is-citadel-lab #c { pointer-events:none!important; }
body.is-citadel-lab .ask { bottom:82px!important; right:14px!important; z-index:11!important; }
body.is-citadel-lab .ask-open { padding:6px 12px 6px 9px!important; font-size:12px!important; }

.cit-root{
  position:fixed; inset:0; z-index:5; pointer-events:auto;
  background:#02060c; color:#dbeafe;
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
  user-select:none; overflow:hidden;
}
.cit-root[hidden]{ display:none!important; }

.cit-canvas{
  position:absolute; inset:0; width:100%; height:100%;
  display:block; cursor:grab;
}
.cit-canvas:active{ cursor:grabbing; }

/* Top floating bar right below FX Lab's header */
.cit-topbar{
  position:absolute; top:64px; left:14px; right:14px; z-index:12;
  display:flex; align-items:center; justify-content:space-between; gap:10px;
  pointer-events:none;
}
.cit-topbar > *{ pointer-events:auto; }
.cit-pill-group{
  display:inline-flex; align-items:center; gap:3px; flex-wrap:nowrap;
  background:rgba(4,12,24,.72); backdrop-filter:blur(10px);
  border:1px solid rgba(56,189,248,.22); border-radius:999px;
  padding:4px 6px; box-shadow:0 10px 28px rgba(0,0,0,.55);
}
.cit-root button{
  box-shadow:none; min-height:0; transform:none;
}
.cit-btn{
  appearance:none; border:1px solid transparent; background:transparent;
  color:#94a3b8; border-radius:999px; padding:5px 10px;
  font:700 11.5px/1 inherit; cursor:pointer; text-decoration:none;
  display:inline-flex; align-items:center; gap:4px;
  transition:background .15s, color .15s, border-color .15s, box-shadow .15s;
}
.cit-root a.cit-src-link{ color:#5eead4; }
.cit-root a.cit-src-link:hover{ color:#ccfbf1; background:rgba(20,184,166,.22); text-decoration:none; }
.cit-root .cit-btn:hover{ color:#e0f2fe; background:rgba(56,189,248,.12); }
.cit-root .cit-btn[aria-pressed="true"],
.cit-root .cit-btn[aria-pressed="true"]:hover,
.cit-root .cit-btn.is-on{
  color:#e0f2fe; background:rgba(14,116,144,.46);
  border-color:rgba(56,189,248,.62);
  box-shadow:0 0 14px rgba(56,189,248,.24);
}
.cit-root .cit-btn.is-warn[aria-pressed="true"],
.cit-root .cit-btn.is-warn[aria-pressed="true"]:hover{
  color:#fde68a; background:rgba(120,53,15,.48);
  border-color:rgba(251,191,36,.6);
}
.cit-badge{
  display:inline-flex; align-items:center; gap:6px;
  padding:5px 11px; border-radius:999px;
  background:rgba(4,12,24,.76); border:1px solid rgba(56,189,248,.25);
  font:700 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace; color:#7dd3fc;
  backdrop-filter:blur(10px);
}
.cit-dot{
  width:7px; height:7px; border-radius:50%; background:#38bdf8;
  box-shadow:0 0 10px #38bdf8;
}
.cit-dot.is-rec{ background:#fb7185; box-shadow:0 0 12px #fb7185; animation:citPulse .7s infinite alternate; }
@keyframes citPulse{ from{opacity:.4;transform:scale(.85)} to{opacity:1;transform:scale(1.25)} }

/* Cinematic Subtitle Banner */
.cit-sub{
  position:absolute; left:50%; top:122px; transform:translateX(-50%);
  z-index:11; pointer-events:none; text-align:center;
  transition:opacity .35s ease, transform .35s ease;
  opacity:0;
}
.cit-sub.is-show{ opacity:1; transform:translateX(-50%) translateY(0); }
.cit-sub-kicker{
  font:800 10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
  letter-spacing:.26em; text-transform:uppercase;
  color:#7dd3fc; text-shadow:0 0 14px rgba(56,189,248,.75);
  margin-bottom:5px;
}
.cit-sub-words{
  font:700 clamp(22px, 3.4vw, 38px)/1.12 Georgia,"Times New Roman",serif;
  letter-spacing:.14em; text-transform:uppercase; color:#e0f2fe;
  text-shadow:0 2px 24px rgba(2,6,12,.95), 0 0 28px rgba(56,189,248,.48);
}
.cit-sub.is-crowd .cit-sub-words{
  color:#bae6fd;
  text-shadow:0 2px 30px rgba(2,6,12,.98), 0 0 42px rgba(56,189,248,.85);
}

/* Right-Side Acoustic Dissector Drawer */
.cit-drawer{
  position:absolute; top:104px; right:14px; bottom:136px; width:min(324px, 92vw);
  z-index:13; overflow-y:auto; overflow-x:hidden; box-sizing:border-box;
  background:rgba(4,11,22,.84); backdrop-filter:blur(14px);
  border:1px solid rgba(56,189,248,.24); border-radius:16px;
  padding:12px 13px; display:flex; flex-direction:column; gap:10px;
  box-shadow:0 20px 55px rgba(0,0,0,.76);
  transition:transform .22s ease, opacity .22s ease;
}
.cit-drawer[hidden]{ display:none!important; }
.cit-sec-h{
  display:flex; align-items:center; justify-content:space-between;
  font:800 10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
  letter-spacing:.12em; text-transform:uppercase; color:#7dd3fc;
}
.cit-scopes{
  display:grid; grid-template-columns:1fr 1fr; gap:7px;
}
.cit-scope-box{
  background:rgba(2,7,14,.85); border:1px solid rgba(56,189,248,.18);
  border-radius:9px; padding:5px 7px; min-width:0;
}
.cit-scope-lbl{
  font:700 9.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
  color:#94a3b8; display:flex; justify-content:space-between; margin-bottom:4px;
}
.cit-scope-cv{ width:100%; height:32px; display:block; border-radius:4px; }

.cit-layers{
  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:5px;
}
.cit-layer{
  appearance:none; text-align:left; cursor:pointer; min-width:0; overflow:hidden;
  background:rgba(8,19,36,.75); border:1px solid rgba(56,189,248,.16);
  border-radius:9px; padding:6px 7px; color:#64748b;
  display:flex; flex-direction:column; gap:2px;
  transition:border-color .15s, background .15s, color .15s;
}
.cit-layer b{ font:700 10.5px/1.15 inherit; color:inherit; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.cit-layer span{ font:500 9px/1.2 inherit; opacity:.78; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.cit-layer[aria-pressed="true"]{
  background:rgba(12,48,74,.55); border-color:rgba(56,189,248,.52); color:#e0f2fe;
}
.cit-layer[aria-pressed="true"] b::before{ content:"● "; color:#38bdf8; }
.cit-layer[aria-pressed="false"] b::before{ content:"○ "; color:#475569; }

.cit-sliders{ display:flex; flex-direction:column; gap:8px; }
.cit-srow{ display:flex; flex-direction:column; gap:3px; }
.cit-srow-h{
  display:flex; justify-content:space-between; align-items:center;
  font:600 11px/1.1 inherit; color:#cbd5e1;
}
.cit-srow-h span:last-child{
  font:700 10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace; color:#7dd3fc;
}
.cit-srow input[type="range"]{
  width:100%; margin:0; accent-color:#38bdf8; cursor:pointer; height:4px;
}

/* Bottom Ritual Deck */
.cit-dock{
  position:absolute; left:14px; right:14px; bottom:14px; z-index:12;
  display:flex; flex-direction:column; align-items:center; gap:8px;
  pointer-events:none;
}
.cit-dock > *{ pointer-events:auto; }
.cit-dock-main{
  display:flex; align-items:center; justify-content:center; gap:8px; flex-wrap:wrap;
  background:rgba(4,12,24,.82); backdrop-filter:blur(12px);
  border:1px solid rgba(56,189,248,.25); border-radius:16px;
  padding:8px 12px; box-shadow:0 16px 46px rgba(0,0,0,.72);
  max-width:96vw;
}
.cit-invoke{
  appearance:none; border:1px solid rgba(125,211,252,.65);
  background:linear-gradient(135deg, #0ea5e9, #1d4ed8);
  color:#f8fafc; border-radius:11px; padding:9px 18px;
  font:800 13px/1 inherit; letter-spacing:.03em; cursor:pointer;
  box-shadow:0 0 24px rgba(14,165,233,.36);
  transition:transform .12s, box-shadow .15s, filter .15s;
}
.cit-invoke:hover{ transform:translateY(-1px); filter:brightness(1.1); box-shadow:0 0 32px rgba(56,189,248,.52); }
.cit-reset-aftermath{
  appearance:none; border:1px solid rgba(125,211,252,.45);
  background:rgba(15,23,42,.82); color:#e0f2fe;
  border-radius:11px; padding:10px 24px;
  font:700 13px/1 inherit; letter-spacing:.05em; cursor:pointer;
  transition:transform .12s, background .15s, border-color .15s, box-shadow .15s;
}
.cit-reset-aftermath:hover{
  transform:translateY(-1px); background:rgba(14,116,144,.52);
  border-color:rgba(125,211,252,.85); box-shadow:0 0 22px rgba(56,189,248,.34);
}
.cit-reset-aftermath[hidden]{ display:none!important; }
.cit-dock-main.is-aftermath > *:not(.cit-reset-aftermath){ display:none!important; }
.cit-mic{
  appearance:none; border:1px solid rgba(52,211,153,.52);
  background:rgba(6,78,59,.45); color:#a7f3d0;
  border-radius:11px; padding:9px 14px; font:800 12.5px/1 inherit;
  cursor:pointer; display:inline-flex; align-items:center; gap:6px;
  transition:background .15s, border-color .15s, box-shadow .15s;
}
.cit-mic:hover{ background:rgba(6,95,70,.68); color:#ecfdf5; }
.cit-mic.is-rec{
  background:rgba(159,18,57,.72); border-color:#fb7185; color:#fff;
  box-shadow:0 0 24px rgba(251,113,133,.55);
}
.cit-phrases{
  display:flex; align-items:center; gap:5px; flex-wrap:wrap; justify-content:center;
}
.cit-phrase{
  appearance:none; border:1px solid rgba(56,189,248,.18);
  background:rgba(8,20,38,.72); color:#94a3b8;
  border-radius:9px; padding:7px 11px; font:700 11.5px/1 inherit;
  cursor:pointer; transition:all .15s;
}
.cit-phrase:hover{ color:#e0f2fe; border-color:rgba(56,189,248,.45); }
.cit-phrase[aria-pressed="true"]{
  color:#e0f2fe; background:rgba(14,116,144,.42);
  border-color:rgba(56,189,248,.7);
  box-shadow:0 0 14px rgba(56,189,248,.22);
}
.cit-phrase.is-queued{
  color:#fde68a; border-color:rgba(251,191,36,.85); border-style:dashed;
  box-shadow:0 0 14px rgba(251,191,36,.32);
}
.cit-phrase.is-sealed::after{
  content:" ✦"; color:#38bdf8; font-size:9.5px; opacity:.88;
}
.cit-btn.is-finale{
  color:#c4b5fd; border-color:rgba(139,92,246,.35);
}
.cit-root .cit-btn.is-finale:hover,
.cit-root .cit-btn.is-finale[aria-pressed="true"]{
  color:#f5f3ff; background:rgba(109,40,217,.58);
  border-color:rgba(167,139,250,.85);
  box-shadow:0 0 18px rgba(139,92,246,.45);
}
.cit-hint-bar{
  font:500 11px/1.2 inherit; color:#64748b;
  text-shadow:0 1px 4px rgba(0,0,0,.9);
}

@media (max-width: 780px){
  .cit-topbar{ top:54px; left:8px; right:8px; }
  .cit-drawer{ top:100px; right:8px; bottom:118px; width:calc(100vw - 16px); }
  .cit-sub{ top:98px; }
}
`;

function ensureCitadelCss() {
  if (document.getElementById("fxlab-citadel-css")) return;
  const st = document.createElement("style");
  st.id = "fxlab-citadel-css";
  st.textContent = CITADEL_CSS;
  document.head.appendChild(st);
}

const SLIDER_SPECS = [
  { key: "crowdSize",    en: "Cultist Crowd",     pl: "Liczebność tłumu",  fmt: (v) => `${Math.round(50 + v * 9950).toLocaleString()}` },
  { key: "timingSpread", en: "Timing Spread",     pl: "Rozrzut wejść",     fmt: (v) => `${Math.round(25 + v * 210)} ms` },
  { key: "pitchSpread",  en: "Pitch & Formants",  pl: "Rozrzut tonu",      fmt: (v) => `±${Math.round(18 + v * 110)}¢` },
  { key: "subWeight",    en: "Sub-Octave Weight", pl: "Głębia sub-basu",   fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "reverbMix",    en: "Obsidian Cavern IR",pl: "Pogłos Stadionu",   fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "storm",        en: "Storm & Lightning", pl: "Burza i błyskawice",fmt: (v) => `${Math.round(v * 100)}%` },
];

const LAYER_SPECS = [
  { key: "sorcerer", en: "Sorcerer Call",   pl: "Głos z Tronu",     subEn: "Close dark voice + shadow", subPl: "Bliski głos + sub-cień" },
  { key: "crowd",    en: "28 Voice Legion", pl: "28 klastrów",      subEn: "4 actors × pitch/formant",  subPl: "4 głosy × formanty" },
  { key: "tiers",    en: "3-Tier Wave",     pl: "Fala 3 trybun",    subEn: "Near → Mid → Far LPF",      subPl: "Blisko → Środek → Daleko" },
  { key: "whisper",  en: "Whisper Bed",     pl: "Syk kapturów",     subEn: "Syllable breath hiss",      subPl: "Oddechy na sylabach" },
  { key: "rumble",   en: "Stone Rumble",    pl: "Drżenie kamienia", subEn: "52/78 Hz seismic sub",      subPl: "Sejsmiczne 52/78 Hz" },
  { key: "reverb",   en: "5.2s Cavern IR",  pl: "IR 5.2s Otchłań",  subEn: "Obsidian colosseum tail",   subPl: "Ogon obsydianowej sali" },
];

export async function createCitadelEffect(gl, { audio: hostAudio } = {}) {
  ensureCitadelCss();

  const root = document.createElement("div");
  root.className = "cit-root";
  root.id = "citadelLabRoot";
  root.hidden = true;
  const hostMain = document.querySelector("main");
  if (hostMain) hostMain.insertBefore(root, hostMain.firstChild);
  else document.body.appendChild(root);

  const stageCanvas = document.createElement("canvas");
  stageCanvas.className = "cit-canvas";
  stageCanvas.setAttribute("aria-label", "Citadel Choir — Obsidian Throne Stadium 3D Stage");
  root.appendChild(stageCanvas);

  const audioEngine = createCitadelAudioEngine({ hostAudio });
  const renderer = createCitadelRenderer(stageCanvas, {
    onAmbientBolt: (boltPos, strength) => {
      if (visible && audioEngine.isAudioRunning()) {
        audioEngine.triggerLightningThunder(strength, null, boltPos, { distant: true });
      }
    },
  });

  let visible = false;
  let stepIdx = 0;
  let activePhraseId = RITUAL_PHRASES[0].id;
  let queuedPhraseId = null;
  let hasInvokedFirst = false;
  const completedSeals = new Set();
  let lastPhase = "idle";
  let finaleQueued = false;
  const heldKeys = new Set();
  let autoLoop = false;
  let autoLoopTimer = 0;
  let elapsed = 0;
  let drawerOpen = false;
  let infoCardTimer = 0;
  let micErrorMsg = "";

  const getLang = () => document.documentElement.lang === "pl" ? "pl" : "en";

  const hud = document.createElement("div");
  hud.innerHTML = `
    <div class="cit-topbar">
      <div class="cit-pill-group" role="group" aria-label="Camera presets">
        <button type="button" class="cit-btn" data-cit-cam="director" aria-pressed="true">Director</button>
        <button type="button" class="cit-btn" data-cit-cam="throne" aria-pressed="false">Throne</button>
        <button type="button" class="cit-btn" data-cit-cam="overlook" aria-pressed="false">Stadium</button>
        <button type="button" class="cit-btn" data-cit-cam="wide" aria-pressed="false">Cathedral</button>
        <button type="button" class="cit-btn" data-cit-cam="freeform" aria-pressed="false" title="Free 6-DOF Fly Camera (5)">Free Fly</button>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:nowrap">
        <span class="cit-badge" id="citPhaseBadge" style="white-space:nowrap"><span class="cit-dot" id="citDot"></span><span id="citPhaseTxt">IDLE · 10,000 CULTISTS</span></span>
        <div class="cit-pill-group">
          <button type="button" class="cit-btn is-warn" id="citSoloBtn" aria-pressed="false">A|B Solo 1 Voice</button>
          <button type="button" class="cit-btn" id="citBoltBtn" title="Strike Lightning (L)">⚡ Bolt</button>
          <button type="button" class="cit-btn is-finale" id="citFinaleBtn" aria-pressed="false" title="Unleash Force Lightning Finale (F)">✦ Finale</button>
          <button type="button" class="cit-btn" id="citDrawerBtn" aria-pressed="${drawerOpen}">🎛 Dissector</button>
        </div>
      </div>
    </div>

    <div class="cit-sub" id="citSub">
      <div class="cit-sub-kicker" id="citSubKicker">SORCERER INVOKES</div>
      <div class="cit-sub-words" id="citSubWords">UMBRA… AETERNA</div>
    </div>

    <aside class="cit-drawer" id="citDrawer" ${drawerOpen ? "" : "hidden"}>
      <div class="cit-sec-h">
        <span id="citScopeTitle">LIVE CALL → RESPONSE</span>
        <span id="citCrowdNum">10,000</span>
      </div>
      <div class="cit-scopes">
        <div class="cit-scope-box">
          <div class="cit-scope-lbl"><span id="citLblSorc">SORCERER</span><span id="citValSorc">0%</span></div>
          <canvas class="cit-scope-cv" id="citScopeSorc" width="128" height="34"></canvas>
        </div>
        <div class="cit-scope-box">
          <div class="cit-scope-lbl"><span id="citLblCrowd">STADIUM</span><span id="citValCrowd">0%</span></div>
          <canvas class="cit-scope-cv" id="citScopeCrowd" width="128" height="34"></canvas>
        </div>
      </div>

      <div class="cit-sec-h"><span id="citLayersTitle">ACOUSTIC LAYERS (TOGGLE LIVE)</span></div>
      <div class="cit-layers" id="citLayers"></div>

      <div class="cit-sec-h"><span id="citSlidersTitle">STADIUM VOICE SYNTHESIS</span></div>
      <div class="cit-sliders" id="citSliders"></div>
    </aside>

    <div class="cit-dock">
      <div class="cit-dock-main" id="citDockMain">
        <button type="button" class="cit-invoke" id="citInvokeBtn">▶ Invoke Ritual</button>
        <button type="button" class="cit-mic" id="citMicBtn">🎙 Speak as Sorcerer</button>
        <div class="cit-phrases" id="citPhrases"></div>
        <button type="button" class="cit-btn" id="citLoopBtn" aria-pressed="false">∞ Loop</button>
        <button type="button" class="cit-reset-aftermath" id="citResetAftermathBtn" hidden>↺ Reset</button>
      </div>
      <div class="cit-hint-bar" id="citHint">Space: Invoke · Drag: Orbit Stadium · L: Lightning · A|B: Solo vs 10,000 Cultists</div>
    </div>
  `;
  root.appendChild(hud);

  const $sub = hud.querySelector("#citSub");
  const $subKicker = hud.querySelector("#citSubKicker");
  const $subWords = hud.querySelector("#citSubWords");
  const $dot = hud.querySelector("#citDot");
  const $phaseTxt = hud.querySelector("#citPhaseTxt");
  const $soloBtn = hud.querySelector("#citSoloBtn");
  const $boltBtn = hud.querySelector("#citBoltBtn");
  const $finaleBtn = hud.querySelector("#citFinaleBtn");
  const $drawerBtn = hud.querySelector("#citDrawerBtn");
  const $drawer = hud.querySelector("#citDrawer");
  const $dockMain = hud.querySelector("#citDockMain");
  const $invokeBtn = hud.querySelector("#citInvokeBtn");
  const $resetAftermathBtn = hud.querySelector("#citResetAftermathBtn");
  const $micBtn = hud.querySelector("#citMicBtn");
  const $loopBtn = hud.querySelector("#citLoopBtn");
  const $phrases = hud.querySelector("#citPhrases");
  const $layers = hud.querySelector("#citLayers");
  const $sliders = hud.querySelector("#citSliders");
  const $crowdNum = hud.querySelector("#citCrowdNum");
  const $scopeSorc = hud.querySelector("#citScopeSorc");
  const $scopeCrowd = hud.querySelector("#citScopeCrowd");
  const $valSorc = hud.querySelector("#citValSorc");
  const $valCrowd = hud.querySelector("#citValCrowd");
  const $hint = hud.querySelector("#citHint");

  function renderControls() {
    const pl = getLang() === "pl";
    const p = audioEngine.getParams();

    // Update static labels for EN/PL
    hud.querySelector('[data-cit-cam="director"]').textContent = pl ? "Reżyser" : "Director";
    hud.querySelector('[data-cit-cam="throne"]').textContent = pl ? "Tron" : "Throne";
    hud.querySelector('[data-cit-cam="overlook"]').textContent = pl ? "Stadion" : "Stadium";
    hud.querySelector('[data-cit-cam="wide"]').textContent = pl ? "Katedra" : "Cathedral";
    hud.querySelector('[data-cit-cam="freeform"]').textContent = pl ? "Wolna" : "Free Fly";
    $soloBtn.textContent = p.soloCompare
      ? (pl ? "A|B: 1 Głos (Surowy)" : "A|B: 1 Voice (Dry)")
      : (pl ? "A|B: 10 000 Okultystów" : "A|B: 10,000 Cultists");
    $soloBtn.setAttribute("aria-pressed", String(p.soloCompare));
    $boltBtn.textContent = pl ? "⚡ Piorun" : "⚡ Bolt";
    $finaleBtn.textContent = pl
      ? `✦ Finał (${completedSeals.size}/5)`
      : `✦ Finale (${completedSeals.size}/5)`;
    $drawerBtn.textContent = pl ? "🎛 Warstwy Audio" : "🎛 Dissector";
    $drawerBtn.setAttribute("aria-pressed", String(drawerOpen));
    const isAftermathNow = audioEngine.getTelemetry().phase === "aftermath";
    $dockMain.classList.toggle("is-aftermath", isAftermathNow);
    $resetAftermathBtn.hidden = !isAftermathNow;
    $resetAftermathBtn.textContent = pl ? "↺ Reset" : "↺ Reset";
    $invokeBtn.textContent = pl ? "▶ Następne zaklęcie" : "▶ Next Ritual";
    $loopBtn.textContent = pl ? "∞ Pętla" : "∞ Loop";
    $loopBtn.setAttribute("aria-pressed", String(autoLoop));

    const tel = audioEngine.getTelemetry();
    $micBtn.classList.toggle("is-rec", tel.isRecordingMic);
    $micBtn.textContent = tel.isRecordingMic
      ? (pl ? "⏹ Zatrzymaj i powtórz stadionem" : "⏹ Stop & Echo to Stadium")
      : (pl ? "🎙 Mów jako Czarnoksiężnik" : "🎙 Speak as Sorcerer");

    hud.querySelector("#citScopeTitle").textContent = pl ? "WEZWANIE → ODPOWIEDŹ" : "LIVE CALL → RESPONSE";
    hud.querySelector("#citLblSorc").textContent = pl ? "CZARNOKSIĘŻNIK" : "SORCERER";
    hud.querySelector("#citLblCrowd").textContent = pl ? "STADION" : "STADIUM";
    hud.querySelector("#citLayersTitle").textContent = pl ? "6 WARSTW DŹWIĘKU (KLIKNIJ)" : "6 ACOUSTIC LAYERS (TOGGLE)";
    hud.querySelector("#citSlidersTitle").textContent = pl ? "SYNTEZA CHÓRU STADIONU" : "STADIUM VOICE SYNTHESIS";
    const isFreeCam = renderer.getCameraMode() === "freeform";
    $hint.textContent = micErrorMsg || (isFreeCam
      ? (pl
        ? "Wolna kamera 3D: Przeciągnij = Rozglądaj · WASD / Strzałki = Lot · Q/E = Dół/Góra · Shift = Szybciej · Scroll = Przód/Tył"
        : "Free Fly 3D: Drag = Look · WASD / Arrows = Move · Q/E = Down/Up · Shift = Boost · Scroll = Forward/Back")
      : isAftermathNow
        ? (pl
          ? "Przeciągnij / WASD / Strzałki: Zwiedzaj pustą katedrę · 5: Wolna kamera · Kliknij Reset lub R aby przywrócić"
          : "Drag / WASD / Arrows: Explore Empty Cathedral · 5: Free Fly · Click Reset or press R to restore")
        : (pl
          ? "Spacja: Zaklęcie · WASD / Strzałki: Obrót · Q/E: Zoom · 1–5: Kamery (5: Wolna) · L: Piorun · F: Finał · R: Reset"
          : "Space: Invoke · WASD / Arrows: Orbit · Q/E: Zoom · 1–5: Cameras (5: Free Fly) · L: Lightning · F: Finale · R: Reset"));

    // Phrase pills (first 5 ritual incantations — highlight active, queued next, and completed ✦ seals!)
    $phrases.innerHTML = RITUAL_PHRASES.slice(0, 5).map((ph) => {
      const cls = [
        "cit-phrase",
        queuedPhraseId === ph.id ? "is-queued" : "",
        completedSeals.has(ph.id) ? "is-sealed" : "",
      ].filter(Boolean).join(" ");
      return `
      <button type="button" class="${cls}" data-cit-phrase="${ph.id}" aria-pressed="${activePhraseId === ph.id}">
        ${pl ? ph.tabPl : ph.tabEn}
      </button>`;
    }).join("");
    $phrases.querySelectorAll("[data-cit-phrase]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.citPhrase;
        const idx = RITUAL_PHRASES.findIndex((x) => x.id === id);
        if (idx >= 0) {
          stepIdx = idx;
          hasInvokedFirst = true;
          const busy = isRitualBusy();
          selectAndInvoke(id);
          if (!busy && window.FXLAB?.setStep) window.FXLAB.setStep(idx);
        }
      });
    });

    // 6 Layer toggle buttons
    $layers.innerHTML = LAYER_SPECS.map((ls) => `
      <button type="button" class="cit-layer" data-cit-layer="${ls.key}" aria-pressed="${p.layers[ls.key]}">
        <b>${pl ? ls.pl : ls.en}</b>
        <span>${pl ? ls.subPl : ls.subEn}</span>
      </button>
    `).join("");
    $layers.querySelectorAll("[data-cit-layer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.citLayer;
        const cur = audioEngine.getParams().layers[k];
        audioEngine.setParams({ layers: { [k]: !cur } });
        renderControls();
      });
    });

    // 6 Studio Sliders
    $sliders.innerHTML = SLIDER_SPECS.map((sl) => `
      <label class="cit-srow">
        <div class="cit-srow-h">
          <span>${pl ? sl.pl : sl.en}</span>
          <span data-cit-sval="${sl.key}">${sl.fmt(p[sl.key])}</span>
        </div>
        <input type="range" min="0" max="1" step="0.01" value="${p[sl.key]}" data-cit-slider="${sl.key}">
      </label>
    `).join("");
    $sliders.querySelectorAll("[data-cit-slider]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const k = inp.dataset.citSlider;
        const val = parseFloat(inp.value);
        audioEngine.setParams({ [k]: val });
        const spec = SLIDER_SPECS.find((s) => s.key === k);
        const valEl = $sliders.querySelector(`[data-cit-sval="${k}"]`);
        if (valEl && spec) valEl.textContent = spec.fmt(val);
      });
    });
  }

  function isRitualBusy() {
    const ph = audioEngine.getTelemetry().phase;
    return ph === "call" || ph === "wave" || ph === "response" || ph === "finale";
  }

  async function selectAndInvoke(phraseId, { allowInterrupt = false } = {}) {
    hostAudio?.setLessonMode?.(true);
    audioEngine.setAmbienceActive(true);
    if (audioEngine.getTelemetry().phase === "aftermath") {
      audioEngine.resetAftermath();
      completedSeals.clear();
    }
    // NEVER chop off ongoing sorcerer speech or 10,000-voice stadium roar! Queue next phrase seamlessly instead!
    if (!allowInterrupt && isRitualBusy()) {
      queuedPhraseId = phraseId;
      if (phraseId !== "mic") audioEngine.preloadPhrase(phraseId).catch(() => {});
      renderControls();
      return { queued: true, phraseId };
    }
    queuedPhraseId = null;
    activePhraseId = phraseId;
    const ph = RITUAL_PHRASES.find((x) => x.id === phraseId);
    if (ph?.defaults) audioEngine.setParams(ph.defaults);
    renderControls();
    const timing = await audioEngine.invokeRitual(phraseId, { allowInterrupt });
    if (timing && !timing.busy) scheduleAutoLoop(timing.totalDur);
    return timing;
  }

  function restoreFromAftermath() {
    audioEngine.resetAftermath();
    completedSeals.clear();
    queuedPhraseId = null;
    finaleQueued = false;
    hasInvokedFirst = false;
    stepIdx = 0;
    activePhraseId = RITUAL_PHRASES[0].id;
    renderer.setCameraMode("director");
    hud.querySelectorAll("[data-cit-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.citCam === "director")));
    renderControls();
  }

  // Advance cleanly through all 5 ritual decrees on each canvas click / Space / Invoke press.
  // Strictly IGNORES clicks/Space during Finale & Aftermath so the user never resets the empty cathedral by accident!
  function invokeNextInSequence() {
    const tel = audioEngine.getTelemetry();
    if (tel.phase === "finale" || tel.phase === "aftermath" || finaleQueued) return;
    if (!hasInvokedFirst) {
      hasInvokedFirst = true;
      const startId = (activePhraseId === "mic" && !tel.hasMicBuffer) ? RITUAL_PHRASES[0].id : activePhraseId;
      selectAndInvoke(startId);
      return;
    }
    const baseId = queuedPhraseId || activePhraseId;
    const seq = RITUAL_PHRASES.slice(0, 5);
    const curIdx = seq.findIndex((p) => p.id === baseId);
    const nextIdx = (curIdx >= 0 ? (curIdx + 1) : 0) % seq.length;
    stepIdx = nextIdx;
    selectAndInvoke(seq[nextIdx].id);
  }

  async function launchFinale() {
    if (audioEngine.getTelemetry().phase === "aftermath") return;
    hostAudio?.setLessonMode?.(true);
    audioEngine.setAmbienceActive(true);
    if (isRitualBusy()) {
      finaleQueued = true;
      renderControls();
      return;
    }
    finaleQueued = false;
    queuedPhraseId = null;
    completedSeals.clear();
    renderControls();
    await audioEngine.triggerFinale();
  }

  function scheduleAutoLoop(waitSec) {
    if (autoLoopTimer) clearTimeout(autoLoopTimer);
    if (!autoLoop || !visible) return;
    autoLoopTimer = setTimeout(() => {
      if (!autoLoop || !visible) return;
      // Cycle across the 5 occult phrases in ritual auto-loop!
      const cur = RITUAL_PHRASES.slice(0, 5).findIndex((p) => p.id === activePhraseId);
      const next = RITUAL_PHRASES[(cur + 1) % 5];
      selectAndInvoke(next.id);
    }, Math.max(3200, (waitSec + 0.8) * 1000));
  }

  // Camera buttons
  hud.querySelectorAll("[data-cit-cam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.citCam;
      renderer.setCameraMode(m);
      hud.querySelectorAll("[data-cit-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.citCam === m)));
      renderControls();
    });
  });

  $soloBtn.addEventListener("click", () => {
    const p = audioEngine.getParams();
    audioEngine.setParams({ soloCompare: !p.soloCompare });
    renderControls();
    selectAndInvoke(activePhraseId, { allowInterrupt: true });
  });

  $boltBtn.addEventListener("click", () => {
    hostAudio?.setLessonMode?.(true);
    const boltPos = renderer.triggerVisualBolt(elapsed, true);
    audioEngine.triggerLightningThunder(1.05, null, boltPos);
  });

  $finaleBtn.addEventListener("click", () => {
    launchFinale();
  });

  // Track continuous held keys (WASD / Arrow keys / Q / E / Shift / PageUp / PageDown) for smooth 60 FPS camera flight!
  const onWinKeyDown = (ev) => {
    if (!visible) return;
    if (ev.target?.closest?.("input, textarea, select")) return;
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    if (["w", "a", "s", "d", "q", "e", "-", "=", "+", "Shift", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(k)) {
      if (k !== "Shift") ev.preventDefault();
      heldKeys.add(k);
    }
  };
  const onWinKeyUp = (ev) => {
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    heldKeys.delete(k);
  };
  const onWinBlur = () => heldKeys.clear();
  window.addEventListener("keydown", onWinKeyDown);
  window.addEventListener("keyup", onWinKeyUp);
  window.addEventListener("blur", onWinBlur);

  // Use FX Lab's native bottom-left collapsible #card: open briefly on entry, then collapse to its compact Info/Source bar!
  function collapseNativeCardAfter(ms) {
    if (infoCardTimer) { clearTimeout(infoCardTimer); infoCardTimer = 0; }
    const card = document.getElementById("card");
    const toggle = document.getElementById("cardToggle");
    if (!card || !toggle) return;
    if (card.classList.contains("is-collapsed")) toggle.click();
    if (ms > 0) {
      infoCardTimer = setTimeout(() => {
        if (visible && !card.classList.contains("is-collapsed")) toggle.click();
      }, ms);
    }
  }
  const hostCard = document.getElementById("card");
  if (hostCard) {
    hostCard.addEventListener("pointerenter", () => {
      if (visible && infoCardTimer) { clearTimeout(infoCardTimer); infoCardTimer = 0; }
    });
    hostCard.addEventListener("focusin", () => {
      if (visible && infoCardTimer) { clearTimeout(infoCardTimer); infoCardTimer = 0; }
    });
  }

  $drawerBtn.addEventListener("click", () => {
    drawerOpen = !drawerOpen;
    $drawer.hidden = !drawerOpen;
    $drawerBtn.setAttribute("aria-pressed", String(drawerOpen));
  });

  $invokeBtn.addEventListener("click", () => {
    micErrorMsg = "";
    invokeNextInSequence();
  });

  $resetAftermathBtn.addEventListener("click", () => {
    micErrorMsg = "";
    restoreFromAftermath();
  });

  $loopBtn.addEventListener("click", () => {
    autoLoop = !autoLoop;
    $loopBtn.setAttribute("aria-pressed", String(autoLoop));
    if (autoLoop) {
      selectAndInvoke(activePhraseId === "mic" ? "umbra" : activePhraseId);
    } else if (autoLoopTimer) {
      clearTimeout(autoLoopTimer);
    }
  });

  $micBtn.addEventListener("click", async () => {
    micErrorMsg = "";
    const tel = audioEngine.getTelemetry();
    hostAudio?.setLessonMode?.(true);
    if (tel.isRecordingMic) {
      await audioEngine.stopMicRecordingAndInvoke();
      activePhraseId = "mic";
      renderControls();
    } else {
      try {
        await audioEngine.startMicRecording();
        activePhraseId = "mic";
        renderControls();
      } catch (err) {
        const pl = getLang() === "pl";
        micErrorMsg = pl
          ? "Brak dostępu do mikrofonu — zezwól przeglądarce albo kliknij gotowe zaklęcie."
          : "Microphone permission denied — allow mic access or click any occult incantation.";
        renderControls();
      }
    }
  });

  // Smooth orbit drag & click-to-invoke on the 3D canvas
  let dragging = false, dragMoved = false, lastX = 0, lastY = 0;
  stageCanvas.addEventListener("pointerdown", (ev) => {
    // Unlock living 3D cultist murmur & whisper cathedral ambience on first drag/touch!
    audioEngine.ensureContext();
    audioEngine.setAmbienceActive(true);
    dragging = true;
    dragMoved = false;
    lastX = ev.clientX;
    lastY = ev.clientY;
    stageCanvas.setPointerCapture(ev.pointerId);
  });
  stageCanvas.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    const dx = ev.clientX - lastX;
    const dy = ev.clientY - lastY;
    if (Math.hypot(dx, dy) > 4) dragMoved = true;
    lastX = ev.clientX;
    lastY = ev.clientY;
    renderer.orbitBy(dx, dy);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (!dragMoved) {
      // Single click on the 3D stage advances cleanly to the next ritual decree in sequence!
      invokeNextInSequence();
    }
  };
  stageCanvas.addEventListener("pointerup", endDrag);
  stageCanvas.addEventListener("pointercancel", () => { dragging = false; });
  stageCanvas.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    renderer.zoomBy(ev.deltaY);
  }, { passive: false });

  function drawScope(cv, samples, color) {
    const c = cv.getContext("2d");
    const w = cv.width, h = cv.height;
    c.fillStyle = "#030812";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(56,189,248,0.12)";
    c.beginPath();
    c.moveTo(0, h * 0.5);
    c.lineTo(w, h * 0.5);
    c.stroke();

    c.strokeStyle = color;
    c.lineWidth = 1.6;
    c.beginPath();
    const n = samples.length;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w;
      const y = h * 0.5 - samples[i] * (h * 0.44);
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  }

  function updateHudFromTelemetry(tel) {
    const pl = getLang() === "pl";
    const ph = RITUAL_PHRASES.find((x) => x.id === tel.phraseId) || RITUAL_PHRASES[0];
    const p = audioEngine.getParams();

    $dot.classList.toggle("is-rec", tel.isRecordingMic);
    const crowdLabel = p.soloCompare
      ? (pl ? "1 GŁOS (A|B)" : "1 VOICE (A|B)")
      : `${tel.cultistCount.toLocaleString()} ${pl ? "OKULTYSTÓW" : "CULTISTS"}`;

    let phaseLbl = pl ? "GOTOWY" : "READY";
    if (tel.phase === "recording") phaseLbl = pl ? "NAGRYWANIE…" : "RECORDING…";
    else if (tel.phase === "aftermath") phaseLbl = pl ? "CISZA" : "SILENCE";
    else if (tel.phase === "finale") {
      const fp = tel.finaleProgress || 0;
      phaseLbl = fp < 0.221 ? (pl ? "ZEJŚCIE" : "DESCENT")
        : fp < 0.597 ? (pl ? "ŻNIWO MOCY" : "SOUL HARVEST")
        : fp < 0.696 ? (pl ? "RYK BESTII!" : "BEAST AWAKENS!")
        : fp < 0.873 ? (pl ? "WYŁADOWANIE!" : "ASCENSION!")
        : (pl ? "ODPAROWANIE" : "VAPORIZED");
    }
    else if (tel.phase === "call") phaseLbl = pl ? "WEZWANIE Z TRONU" : "SORCERER CALL";
    else if (tel.phase === "wave") phaseLbl = pl ? "FALA NAD OTCHŁANIĄ" : "ACOUSTIC WAVE";
    else if (tel.phase === "response") phaseLbl = pl ? "STADION ODPOWIADA!" : "STADIUM ANSWERS!";
    else if (tel.phase === "decay") phaseLbl = pl ? "POGŁOS OTCHŁANI" : "CAVERN DECAY";
    const qNote = queuedPhraseId
      ? ` · ${pl ? "NASTĘPNE" : "NEXT"}: ${(RITUAL_PHRASES.find((x) => x.id === queuedPhraseId)?.[pl ? "tabPl" : "tabEn"] || "")}`
      : (finaleQueued ? ` · ${pl ? "NASTĘPNY: FINAŁ" : "NEXT: FINALE"}` : "");
    $phaseTxt.textContent = `${phaseLbl} · ${crowdLabel}${qNote}`;
    $finaleBtn.setAttribute("aria-pressed", String(tel.phase === "finale" || finaleQueued));
    $crowdNum.textContent = p.soloCompare ? "1 (Solo)" : tel.cultistCount.toLocaleString();

    // Cinematic subtitle overlay (hidden cleanly in idle, Act IV quiet drop & silent empty-cathedral aftermath!)
    const fpNow = tel.finaleProgress || 0;
    const showSub = tel.phase !== "idle" && tel.phase !== "aftermath" && !(tel.phase === "finale" && fpNow >= 0.878);
    $sub.classList.toggle("is-show", showSub);
    $sub.classList.toggle("is-crowd", tel.phase === "response" || tel.phase === "decay" || (tel.phase === "finale" && fpNow >= 0.221));
    if (tel.phase === "recording") {
      $subKicker.textContent = pl ? "MÓW DO MIKROFONU — STADION POWTÓRZY TWOJE SŁOWA" : "SPEAK INTO MIC — THE STADIUM WILL REPEAT YOU";
      $subWords.textContent = pl ? "● NAGRYWANIE…" : "● LISTENING…";
    } else if (tel.phase === "finale") {
      if (fpNow < 0.221) {
        $subKicker.textContent = pl ? "CZARNOKSIĘŻNIK SCHODZI NA SKRAJ OTCHŁANI" : "THE SORCERER DESCENDS TO THE PRECIPICE";
        $subWords.textContent = "UMBRA · SANGUIS";
      } else if (fpNow < 0.597) {
        $subKicker.textContent = pl ? "WIELKIE ŻNIWO · WIERNI ODDAJĄ SWOJĄ ENERGIĘ" : "THE GREAT HARVEST · 10,000 SOULS SURRENDERED";
        $subWords.textContent = "EX TENEBRIS · VENI DOMINUS";
      } else if (fpNow < 0.696) {
        $subKicker.textContent = pl ? "PRZEMIANA · BUDZI SIĘ BESTIA DZIESIĘCIU TYSIĘCY DUSZ" : "THE BEAST AWAKENS · TEN THOUSAND SOULS COMPRESSING";
        $subWords.textContent = "MORS INVICTA · POTESTAS";
      } else {
        $subKicker.textContent = pl ? "CAŁA ZGROMADZONA ENERGIA WYSTRZELONA W KOSMOS" : "ALL HARVESTED POWER UNLEASHED INTO THE COSMOS";
        $subWords.textContent = pl ? "POTĘGA OTCHŁANI" : "POTESTAS INFINITA";
      }
    } else if (tel.phase === "call") {
      $subKicker.textContent = pl ? "CZARNOKSIĘŻNIK WZYWA Z TRONU" : "THE SORCERER SPEAKS";
      $subWords.textContent = tel.phraseId === "mic" ? (pl ? "TWOJE ZAKLĘCIE" : "YOUR DECREE") : ph.latin;
    } else if (tel.phase === "wave") {
      $subKicker.textContent = pl ? "FALA DŹWIĘKOWA PRZECINA OTCHŁAŃ…" : "ACOUSTIC WAVE CROSSING THE ABYSS…";
      $subWords.textContent = tel.phraseId === "mic" ? (pl ? "TWOJE ZAKLĘCIE" : "YOUR DECREE") : ph.latin;
    } else if (tel.phase === "response" || tel.phase === "decay") {
      const isMic = tel.phraseId === "mic";
      $subKicker.textContent = p.soloCompare
        ? (pl ? "TRYB A|B — SUROWY POJEDYNCZY GŁOS" : "A|B SOLO — SINGLE DRY VOICE")
        : isMic
          ? (pl ? `CAŁY STADION (${tel.cultistCount.toLocaleString()} GŁOSÓW) POWTARZA` : `THE ENTIRE STADIUM (${tel.cultistCount.toLocaleString()} VOICES) REPEATS`)
          : (pl
            ? (ph.responseKickerPl || `CAŁY STADION (${tel.cultistCount.toLocaleString()} GŁOSÓW) ODPOWIADA`)
            : (ph.responseKickerEn || `THE ENTIRE STADIUM (${tel.cultistCount.toLocaleString()} VOICES) ANSWERS`));
      $subWords.textContent = isMic ? (pl ? "TWOJE ZAKLĘCIE" : "YOUR DECREE") : (ph.responseLatin || ph.latin);
    }

    if (drawerOpen) {
      drawScope($scopeSorc, tel.sorcWave, "#fb7185");
      drawScope($scopeCrowd, tel.crowdWave, "#38bdf8");
      $valSorc.textContent = `${Math.round(tel.sorcLevel * 100)}%`;
      $valCrowd.textContent = `${Math.round(tel.crowdLevel * 100)}%`;
    }
  }

  const publicApi = {
    invoke: (id = activePhraseId) => selectAndInvoke(id),
    triggerFinale: () => launchFinale(),
    strikeLightning: () => {
      const boltPos = renderer.triggerVisualBolt(elapsed, true);
      audioEngine.triggerLightningThunder(1.05, null, boltPos);
    },
    setCamera: (m) => {
      renderer.setCameraMode(m);
      hud.querySelectorAll("[data-cit-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.citCam === m)));
    },
    setFreeFlyPose: (pos, target) => {
      renderer.setFreeFlyPose?.(pos, target);
      hud.querySelectorAll("[data-cit-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.citCam === "freeform")));
    },
    setParams: (patch) => {
      const res = audioEngine.setParams(patch);
      renderControls();
      return res;
    },
    getParams: () => audioEngine.getParams(),
    getTelemetry: () => audioEngine.getTelemetry(),
    getPerfStats: () => renderer.getPerfStats?.(),
    startMic: () => audioEngine.startMicRecording(),
    stopMic: () => audioEngine.stopMicRecordingAndInvoke(),
    phrases: RITUAL_PHRASES,
  };

  renderControls();

  return {
    id: "citadel",
    defaultCamera: { yaw: 0, pitch: 0, dist: 4, lookY: 0, fovDeg: 45, autoOrbitSpeed: 0 },

    setVisible(isVis) {
      visible = !!isVis;
      document.body.classList.toggle("is-citadel-lab", visible);
      root.hidden = !visible;
      if (visible) {
        hostAudio?.setLessonMode?.(true);
        if (window.FXLAB) window.FXLAB.citadel = publicApi;
        // Preload first 2 ritual phrases silently so first click is instant!
        audioEngine.preloadPhrase(activePhraseId).catch(() => {});
        // Briefly expand the native FX Lab info & </> Source panel on entry, then auto-collapse to its compact corner bar
        collapseNativeCardAfter(6500);
        renderControls();
      } else {
        if (infoCardTimer) { clearTimeout(infoCardTimer); infoCardTimer = 0; }
        heldKeys.clear();
        queuedPhraseId = null;
        finaleQueued = false;
        autoLoop = false;
        if (autoLoopTimer) clearTimeout(autoLoopTimer);
        audioEngine.stopScheduledRitual();
        audioEngine.setAmbienceActive(false);
      }
    },

    enterStep(idx) {
      stepIdx = Math.max(0, Math.min(RITUAL_PHRASES.length - 1, idx));
      const ph = RITUAL_PHRASES[stepIdx];
      if (!isRitualBusy()) {
        activePhraseId = ph.id;
        if (ph.defaults) audioEngine.setParams(ph.defaults);
      }
      renderControls();
      if (visible && ph.id !== "mic") {
        audioEngine.preloadPhrase(ph.id).catch(() => {});
      }
    },

    triggerAction(actionId) {
      if (actionId === "invoke") invokeNextInSequence();
      else if (actionId === "bolt") {
        const boltPos = renderer.triggerVisualBolt(elapsed, true);
        audioEngine.triggerLightningThunder(1.05, null, boltPos);
      }
    },

    isActionActive() {
      return audioEngine.getTelemetry().phase !== "idle";
    },

    getTechBadge() {
      const p = audioEngine.getParams();
      return p.soloCompare ? "SOLO VOICE · A|B" : "6,000 INSTANCES · GPU CLOTH · 28-CLUSTER CROWD";
    },

    onKeyDown(ev) {
      if (!visible) return false;
      if (ev.target?.closest?.("input, textarea, select")) return false;
      const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      if (k === " ") {
        ev.preventDefault();
        invokeNextInSequence();
        return true;
      }
      if (k === "l") {
        const boltPos = renderer.triggerVisualBolt(elapsed, true);
        audioEngine.triggerLightningThunder(1.05, null, boltPos);
        return true;
      }
      if (k === "f") {
        launchFinale();
        return true;
      }
      if (k === "r") {
        if (audioEngine.getTelemetry().phase === "aftermath") {
          restoreFromAftermath();
        } else {
          renderer.setCameraMode(renderer.getCameraMode());
        }
        return true;
      }
      const camKeys = { "1": "director", "2": "throne", "3": "overlook", "4": "wide", "5": "freeform" };
      if (camKeys[k]) {
        const m = camKeys[k];
        renderer.setCameraMode(m);
        hud.querySelectorAll("[data-cit-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.citCam === m)));
        renderControls();
        return true;
      }
      if (["w", "a", "s", "d", "q", "e", "-", "=", "+", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(k)) {
        ev.preventDefault();
        return true;
      }
      return false;
    },

    onReset() {
      audioEngine.resetAftermath();
      hasInvokedFirst = false;
      completedSeals.clear();
      renderer.setCameraMode("director");
      audioEngine.setParams({
        crowdSize: 1.0, timingSpread: 0.62, pitchSpread: 0.60,
        subWeight: 0.62, reverbMix: 0.72, storm: 0.65, soloCompare: false,
        layers: { sorcerer: true, crowd: true, tiers: true, whisper: true, rumble: true, reverb: true },
      });
      renderControls();
    },

    applyUrlParams(params) {
      if (!params) return;
      const cam = params.get("cam");
      if (cam) renderer.setCameraMode(cam);
      const patch = {};
      for (const k of ["crowdSize", "timingSpread", "pitchSpread", "subWeight", "reverbMix", "storm"]) {
        const v = parseFloat(params.get(k));
        if (Number.isFinite(v)) patch[k] = v;
      }
      if (params.get("solo") === "1") patch.soloCompare = true;
      if (Object.keys(patch).length) audioEngine.setParams(patch);
      renderControls();
    },

    getUrlParams() {
      const p = audioEngine.getParams();
      const out = { cam: renderer.getCameraMode() };
      if (p.soloCompare) out.solo = "1";
      return out;
    },

    update(dt) {
      if (!visible) return;
      const clampedDt = Math.min(dt, 0.05);
      elapsed += clampedDt;

      // Smooth 60 FPS continuous keyboard flight: 6-DOF Free Fly in "freeform" mode, or smooth orbit/zoom in preset modes!
      if (renderer.getCameraMode() === "freeform") {
        let fwd = 0, right = 0, up = 0;
        if (heldKeys.has("w") || heldKeys.has("ArrowUp"))    fwd += 1;
        if (heldKeys.has("s") || heldKeys.has("ArrowDown"))  fwd -= 1;
        if (heldKeys.has("d") || heldKeys.has("ArrowRight")) right += 1;
        if (heldKeys.has("a") || heldKeys.has("ArrowLeft"))  right -= 1;
        if (heldKeys.has("e") || heldKeys.has("PageUp"))     up += 1;
        if (heldKeys.has("q") || heldKeys.has("PageDown"))   up -= 1;
        if (fwd || right || up) {
          renderer.flyFreeCamera(fwd, right, up, clampedDt, heldKeys.has("Shift"));
        }
      } else if (heldKeys.size) {
        let dyaw = 0, dpitch = 0, dzoom = 0;
        if (heldKeys.has("a") || heldKeys.has("ArrowLeft"))  dyaw -= 1.45 * clampedDt;
        if (heldKeys.has("d") || heldKeys.has("ArrowRight")) dyaw += 1.45 * clampedDt;
        if (heldKeys.has("w") || heldKeys.has("ArrowUp"))    dpitch -= 0.95 * clampedDt;
        if (heldKeys.has("s") || heldKeys.has("ArrowDown"))  dpitch += 0.95 * clampedDt;
        if (heldKeys.has("e") || heldKeys.has("=") || heldKeys.has("+")) dzoom -= 0.72 * clampedDt;
        if (heldKeys.has("q") || heldKeys.has("-"))          dzoom += 0.72 * clampedDt;
        if (dyaw || dpitch || dzoom) renderer.nudgeCamera(dyaw, dpitch, dzoom);
      }

      const tel = audioEngine.getTelemetry();

      // Detect completion of a stadium response -> stamp ✦ seal, auto-launch Grand Finale at 5/5, OR drain queued decree!
      if (lastPhase === "response" && (tel.phase === "decay" || tel.phase === "idle")) {
        if (tel.phraseId && tel.phraseId !== "mic") {
          completedSeals.add(tel.phraseId);
          renderControls();
          if (completedSeals.size >= 5) {
            finaleQueued = true;
          }
        }
      }
      // Refresh button text seamlessly when entering silent aftermath ("↺ Restore Ritual")!
      if (lastPhase !== "aftermath" && tel.phase === "aftermath") {
        renderControls();
      }
      lastPhase = tel.phase;

      if (tel.phase === "decay" || tel.phase === "idle") {
        if (finaleQueued) {
          finaleQueued = false;
          launchFinale();
        } else if (queuedPhraseId) {
          const nextId = queuedPhraseId;
          queuedPhraseId = null;
          selectAndInvoke(nextId);
        }
      }

      renderer.render(elapsed, clampedDt, tel, audioEngine.getParams());
      audioEngine.setListenerPose(renderer.getCameraPose());
      updateHudFromTelemetry(tel);
    },

    render(w, h) {
      // Main FX Lab canvas stays silent dark obsidian beneath our dedicated WebGL2 stage
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0.008, 0.018, 0.032, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
  };
}
