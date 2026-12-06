// FX Lab #37: SFX Generator — RETRO (chip synthesis) vs LAYERS (3-layer acoustic stack + FX rack).
// Interactive Web Audio + high-DPI live oscilloscope, FFT spectrum, layer envelopes, and particle visualizer.
// Zero external dependencies. Zero audio file export (settings share URL only).

import {
  SFX_CATEGORIES,
  WAVES,
  IR_PRESETS,
  RETRO_SLIDERS,
  LAYER_SLIDERS,
  clonePreset,
  randomizeRetro,
  mutateRetro,
  randomizeLayers,
  encodeStateToUrl,
  applyUrlToState,
} from "./params.js?v=9";
import { playRetroSfx } from "./synth.js?v=9";
import { createLayersEngine } from "./layers.js?v=9";
import { clamp } from "../../src/gl-utils.js";

function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export async function createSfxgenEffect(gl, { canvas, params, audio } = {}) {
  const isShortTour = params?.get("short") === "1";

  // Dedicated high-DPI 2D canvas layered cleanly over WebGL canvas #c
  const ov = document.createElement("canvas");
  ov.className = "sfx-stage-canvas";
  ov.setAttribute("aria-label", "Interactive SFX oscilloscope and spectrum visualizer");
  Object.assign(ov.style, {
    position: "fixed",
    inset: "0",
    width: "100%",
    height: "100%",
    zIndex: "0",
    display: "none",
    cursor: "pointer",
    touchAction: "none",
  });
  document.querySelector("main")?.insertBefore(ov, canvas.nextSibling);
  const ctx2d = ov.getContext("2d");

  // Unlock overlay (shown cleanly until AudioContext is running, or as Start tap for ?short=1)
  const unlockEl = document.createElement("div");
  unlockEl.className = "sfx-unlock";
  unlockEl.hidden = true;
  document.body.appendChild(unlockEl);

  // State
  let visible = false;
  let catIdx = 3; // Default: Explosion (dramatic RETRO vs LAYERS contrast!)
  let mode = "layers"; // "retro" | "layers"
  let preset = clonePreset(catIdx);
  let lang = document.documentElement.lang === "pl" ? "pl" : "en";
  let time = 0;
  let cssW = window.innerWidth;
  let cssH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Audio engines (lazy init on unlock)
  let actx = null;
  let retroAnalyserWave = null;
  let retroAnalyserFft = null;
  let retroBus = null;
  let layersEngine = null;
  let audioReady = false;

  // Visual pulse / layer envelope / particle state
  const particles = [];
  const ripples = [];
  let retroPulse = 0;
  let layersPulse = 0;
  let lastTriggerSide = "layers"; // "retro" | "layers"
  let lastWanderInfo = "";
  let slotFlashes = { transient: 0, body: 0, tail: 0 };
  let activeCaption = "";
  let activeCaptionTimer = 0;

  // ?short=1 automated 15-second vertical tour state
  let tourActive = false;
  let tourT = 0;
  let tourNextCueIdx = 0;
  let lastSplitRef = { enabled: false, pos: 0.5 };

  const TOUR_CUES = [
    { t: 0.15, action: "retro",  cat: 3, random: false, en: "synth — cheap & instant",     pl: "synteza — tanio i od razu" },
    { t: 1.50, action: "retro",  cat: 4, random: true,  en: "synth — cheap & instant",     pl: "synteza — tanio i od razu" },
    { t: 3.10, action: "layers", cat: 3, random: false, en: "three layers + real room",    pl: "trzy warstwy + pogłos" },
    { t: 5.20, action: "layers", cat: 4, random: false, en: "three layers + real room",    pl: "trzy warstwy + pogłos" },
    { t: 6.70, action: "layers", cat: 3, random: true,  en: "three layers + real room",    pl: "trzy warstwy + pogłos" },
    { t: 8.20, action: "splitR", cat: 3, random: false, en: "cheap vs good",               pl: "tani vs dobry" },
    { t: 9.70, action: "splitL", cat: 3, random: false, en: "cheap vs good",               pl: "tani vs dobry" },
    { t: 11.40, action: "splitR", cat: 4, random: false, en: "cheap vs good",              pl: "tani vs dobry" },
    { t: 12.70, action: "splitL", cat: 4, random: false, en: "cheap vs good",              pl: "tani vs dobry" },
    { t: 14.20, action: "splitL", cat: 3, random: false, en: "cheap vs good",              pl: "tani vs dobry" },
  ];

  // Reusable typed buffers for analysers + digital phosphor peak-hold trace (keeps short bursts vivid!)
  const retroWaveBuf = new Uint8Array(1024);
  const retroFftBuf = new Uint8Array(128);
  const layersWaveBuf = new Uint8Array(1024);
  const layersFftBuf = new Uint8Array(128);
  const retroHoldWave = new Float32Array(1024);
  const layersHoldWave = new Float32Array(1024);
  const retroHoldFft = new Float32Array(128);
  const layersHoldFft = new Float32Array(128);
  let retroHoldAlpha = 0;
  let layersHoldAlpha = 0;

  function updatePhosphor(waveU8, fftU8, holdWave, holdFft, holdAlpha, dt) {
    let peak = 0;
    for (let i = 0; i < waveU8.length; i++) {
      const a = Math.abs((waveU8[i] - 128) / 128);
      if (a > peak) peak = a;
    }
    if (peak > 0.08) {
      for (let i = 0; i < waveU8.length; i++) holdWave[i] = (waveU8[i] - 128) / 128;
      for (let i = 0; i < fftU8.length; i++) holdFft[i] = Math.max(holdFft[i] * 0.72, fftU8[i] / 255);
      return 1.0;
    }
    for (let i = 0; i < fftU8.length; i++) holdFft[i] *= Math.max(0, 1 - dt * 1.4);
    return Math.max(0, holdAlpha - dt * 0.65);
  }

  function ensureAudioGraph() {
    if (audioReady && actx) {
      if (actx.state === "suspended") actx.resume().catch(() => {});
      return true;
    }
    audio?.unlock?.();
    actx = audio?.getContext?.() || null;
    const lessonBus = audio?.getLessonBus?.() || null;
    if (!actx || !lessonBus) return false;

    // Dedicated RETRO analyser bus (cleanly separated from LAYERS rack for Split Compare!)
    retroBus = actx.createGain();
    retroBus.gain.value = 0.82;
    retroAnalyserWave = actx.createAnalyser();
    retroAnalyserWave.fftSize = 1024;
    retroAnalyserWave.smoothingTimeConstant = 0.35;
    retroAnalyserFft = actx.createAnalyser();
    retroAnalyserFft.fftSize = 256;
    retroAnalyserFft.smoothingTimeConstant = 0.70;
    retroBus.connect(retroAnalyserWave);
    retroAnalyserWave.connect(retroAnalyserFft);
    retroAnalyserFft.connect(lessonBus);

    // LAYERS engine + full FX processing rack
    layersEngine = createLayersEngine(actx, lessonBus);
    layersEngine.ensureManifest().then(() => {
      layersEngine.preloadCategory(SFX_CATEGORIES[catIdx].id);
      layersEngine.preloadAllIrs();
      layersEngine.loadIr(preset.layers.ir);
      syncControlsUi();
    });

    audioReady = true;
    updateUnlockUi();
    return true;
  }

  function spawnBurst(cx, cy, accentHex, isLayers) {
    const [r, g, b] = hexToRgb(accentHex);
    const count = isLayers ? 44 : 18;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = isLayers ? (85 + Math.random() * 290) : (60 + Math.random() * 190);
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - (isLayers ? 22 : 0),
        life: 0,
        maxLife: isLayers ? (0.45 + Math.random() * 0.55) : (0.28 + Math.random() * 0.28),
        size: isLayers ? (2.5 + Math.random() * 4.5) : (5 + Math.random() * 4),
        r: isLayers ? Math.min(255, r + (Math.random() - 0.5) * 70) : 251,
        g: isLayers ? Math.min(255, g + (Math.random() - 0.5) * 70) : 191,
        b: isLayers ? Math.min(255, b + (Math.random() - 0.5) * 70) : 36,
        pixel: !isLayers,
      });
    }
    ripples.push({
      x: cx,
      y: cy,
      t: 0,
      dur: isLayers ? 0.78 : 0.42,
      maxR: isLayers ? Math.min(cssW, cssH) * 0.34 : Math.min(cssW, cssH) * 0.22,
      color: isLayers ? accentHex : "#fbbf24",
      pixel: !isLayers,
    });
  }

  function triggerRetro(originX = null, originY = null) {
    ensureAudioGraph();
    if (actx && retroBus) {
      playRetroSfx(actx, retroBus, preset.retro);
    }
    retroPulse = 1.0;
    lastTriggerSide = "retro";
    const bx = originX ?? (lastSplitRef.enabled ? cssW * lastSplitRef.pos * 0.5 : cssW * 0.55);
    const by = originY ?? cssH * 0.46;
    spawnBurst(bx, by, "#fbbf24", false);
  }

  async function triggerLayers(originX = null, originY = null) {
    ensureAudioGraph();
    const cat = SFX_CATEGORIES[catIdx];
    layersPulse = 1.0;
    lastTriggerSide = "layers";
    const bx = originX ?? (lastSplitRef.enabled ? cssW * (lastSplitRef.pos + (1 - lastSplitRef.pos) * 0.5) : cssW * 0.55);
    const by = originY ?? cssH * 0.46;
    spawnBurst(bx, by, cat.accent, true);

    if (layersEngine && actx) {
      const res = await layersEngine.playCategory(cat.id, preset.layers);
      for (const p of res.played) {
        slotFlashes[p.slot] = 1.0;
      }
      if (res.played.length) {
        const p0 = res.played[0];
        const signC = p0.cents >= 0 ? "+" : "";
        const signD = p0.db >= 0 ? "+" : "";
        lastWanderInfo = `${signC}${p0.cents}¢ · ${signD}${p0.db} dB`;
      }
      syncControlsUi();
    }
  }

  function triggerCurrent(originX = null, originY = null) {
    if (mode === "retro") triggerRetro(originX, originY);
    else triggerLayers(originX, originY);
  }

  // ---- Studio Controls Card Injection (inside #card, zero export buttons!) ----
  let ctrlEl = null;
  let modeBtns = {};
  let waveBtns = {};
  let irBtns = {};
  let slotEls = {};
  let sliderHost = null;
  let langBound = false;

  function ensureStyles() {
    if (document.getElementById("sfxgenStyle")) return;
    const st = document.createElement("style");
    st.id = "sfxgenStyle";
    st.textContent = `
      .sfx-ctrls{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,243,220,.14);display:flex;flex-direction:column;gap:7px;font-family:var(--sans)}
      .sfx-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
      .sfx-btn{
        padding:5px 9px;min-height:26px;font:700 11px/1 var(--sans);letter-spacing:.02em;
        background:#262238;color:#e5d8c2;border:0;
        box-shadow:0 0 0 1.5px var(--ink),2px 2px 0 1px rgba(0,0,0,.35);
        cursor:pointer;white-space:nowrap;transition:background .1s,transform .08s;
      }
      .sfx-btn:hover{background:#373152;color:#fff7e8}
      .sfx-btn:active{transform:translate(1px,1px)}
      .sfx-btn.is-on{background:var(--amber);color:var(--ink)}
      .sfx-btn.is-mint.is-on{background:var(--mint);color:var(--ink)}
      .sfx-btn.is-play{background:#38bdf8;color:#0b1020}
      .sfx-btn.is-play:hover{background:#7dd3fc}
      .sfx-btn.is-sm{padding:3px 7px;min-height:21px;font-size:10px}
      .sfx-slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
      .sfx-slot{
        display:flex;flex-direction:column;gap:3px;padding:5px 6px;
        background:rgba(18,16,30,.72);border:1px solid rgba(255,243,220,.15);
        font-size:10px;color:#e5d8c2;transition:border-color .15s,background .15s;
      }
      .sfx-slot.is-drop{border-color:#38bdf8;background:rgba(56,189,248,.16)}
      .sfx-slot.is-muted{opacity:.46}
      .sfx-slot-head{display:flex;align-items:center;justify-content:space-between;gap:3px}
      .sfx-slot-name{font-weight:800;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:#fff3dc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .sfx-slot-sub{font-size:9px;color:rgba(216,200,174,.74);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .sfx-slot-acts{display:flex;gap:3px;margin-top:1px}
      .sfx-mini{padding:2px 5px;font:800 9px/1 var(--mono);background:#262238;color:#d8c8ae;border:1px solid rgba(0,0,0,.5);cursor:pointer}
      .sfx-mini.is-solo{background:#facc15;color:#111}
      .sfx-mini.is-mute{background:#fb7185;color:#111}
      .sfx-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 10px}
      .sfx-srow{display:flex;flex-direction:column;gap:2px}
      .sfx-shead{display:flex;justify-content:space-between;align-items:baseline;font-size:10px;color:#d8c8ae}
      .sfx-shead b{font-weight:700;color:#fff3dc;font-variant-numeric:tabular-nums;font-family:var(--mono);font-size:9.5px}
      .sfx-rng{width:100%;height:14px;margin:0;accent-color:#38bdf8;cursor:ew-resize}
      .sfx-tip{font-size:10px;line-height:1.35;color:rgba(216,200,174,.86);min-height:14px}
      .sfx-unlock{
        position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;
        background:rgba(10,12,24,.66);backdrop-filter:blur(4px);cursor:pointer;
      }
      .sfx-unlock[hidden]{display:none!important}
      .sfx-unlock-box{
        padding:18px 26px;background:#191628;border:2px solid #38bdf8;
        box-shadow:0 12px 36px rgba(0,0,0,.6);text-align:center;color:#fff3dc;font-family:var(--sans);
        max-width:340px;
      }
      .sfx-unlock-box h3{margin:0 0 6px;font-size:17px;letter-spacing:.02em}
      .sfx-unlock-box p{margin:0 0 12px;font-size:12px;color:#cbd5e1;line-height:1.4}
      .sfx-unlock-cta{
        display:inline-block;padding:8px 18px;font:800 12px/1 var(--sans);letter-spacing:.05em;
        background:#38bdf8;color:#0b1020;text-transform:uppercase;
      }
      body.no-hud .sfx-ctrls{display:none!important}
      @media(max-width:780px){
        .sfx-grid{grid-template-columns:1fr}
        .sfx-slots{grid-template-columns:repeat(3,minmax(0,1fr))}
      }
    `;
    document.head.appendChild(st);
  }

  function updateUnlockUi() {
    if (!visible) {
      unlockEl.hidden = true;
      return;
    }
    const needsTap = isShortTour ? (!tourActive && !audioReady) : (!audioReady && (!actx || actx.state !== "running"));
    // Keep unlock non-blocking in director/headless mode unless ?short=1
    const isDirector = params?.get("director") === "1";
    unlockEl.hidden = isDirector || !needsTap;
    const pl = lang === "pl";
    unlockEl.innerHTML = `
      <div class="sfx-unlock-box">
        <h3>${isShortTour
          ? (pl ? "▶ Start: Tani vs Dobry SFX" : "▶ Start: Cheap vs Good SFX")
          : (pl ? "🔊 Kliknij, aby włączyć dźwięk" : "🔊 Tap to Enable Sound")}</h3>
        <p>${isShortTour
          ? (pl ? "15-sekundowe porównanie: synteza RETRO kontra 3 warstwy + pogłos pokoju." : "15-second tour: RETRO synth vs 3 acoustic layers + real room reverb.")
          : (pl ? "Przeglądarka wymaga kliknięcia przed odtworzeniem Web Audio. Kliknij gdziekolwiek, aby odpalić generator." : "Browsers require a click to unlock Web Audio. Tap anywhere to start playing sounds.")}</p>
        <span class="sfx-unlock-cta">${pl ? "Odpal dźwięk ▶" : "Enable Audio ▶"}</span>
      </div>
    `;
  }

  unlockEl.addEventListener("pointerdown", (ev) => {
    ev.stopPropagation();
    ensureAudioGraph();
    if (isShortTour) {
      tourActive = true;
      tourT = 0;
      tourNextCueIdx = 0;
    } else {
      triggerCurrent();
    }
    updateUnlockUi();
  });

  function buildControls() {
    if (ctrlEl) return;
    ensureStyles();
    const card = document.getElementById("card");
    if (!card) return;

    ctrlEl = document.createElement("div");
    ctrlEl.className = "sfx-ctrls";
    ctrlEl.innerHTML = `
      <div class="sfx-row" id="sfxModeRow"></div>
      <div class="sfx-row" id="sfxSubRow"></div>
      <div class="sfx-slots" id="sfxSlots" hidden></div>
      <div class="sfx-grid" id="sfxGrid"></div>
      <div class="sfx-tip" id="sfxTip"></div>
    `;
    const hint = document.getElementById("hintLine");
    if (hint && hint.parentNode === card) card.insertBefore(ctrlEl, hint);
    else card.appendChild(ctrlEl);

    const modeRow = ctrlEl.querySelector("#sfxModeRow");
    const mkBtn = (cls, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sfx-btn " + cls;
      b.addEventListener("click", onClick);
      return b;
    };

    modeBtns.retro = mkBtn("", () => {
      mode = "retro";
      syncUrlSafe();
      syncControlsUi();
      triggerRetro();
    });
    modeBtns.layers = mkBtn("is-mint", () => {
      mode = "layers";
      syncUrlSafe();
      syncControlsUi();
      triggerLayers();
    });
    modeBtns.play = mkBtn("is-play", () => {
      if (lastSplitRef.enabled) {
        triggerRetro();
        setTimeout(() => triggerLayers(), 360);
      } else {
        triggerCurrent();
      }
    });
    modeBtns.random = mkBtn("", () => {
      if (mode === "retro") {
        preset.retro = randomizeRetro(SFX_CATEGORIES[catIdx].id);
        syncUrlSafe();
        syncControlsUi();
        triggerRetro();
      } else {
        preset.layers = randomizeLayers(preset.layers);
        layersEngine?.loadIr(preset.layers.ir);
        syncUrlSafe();
        syncControlsUi();
        triggerLayers();
      }
    });
    modeBtns.mutate = mkBtn("", () => {
      preset.retro = mutateRetro(preset.retro);
      syncUrlSafe();
      syncControlsUi();
      triggerRetro();
    });
    modeBtns.compare = mkBtn("", () => {
      const next = !lastSplitRef.enabled;
      window.FXLAB?.setSplit?.(next, 0.5);
      syncControlsUi();
      if (next) {
        triggerRetro();
        setTimeout(() => triggerLayers(), 420);
      }
    });
    modeRow.append(modeBtns.retro, modeBtns.layers, modeBtns.play, modeBtns.random, modeBtns.mutate, modeBtns.compare);

    // Sub row: wave pills (RETRO) OR Room IR pills (LAYERS)
    const subRow = ctrlEl.querySelector("#sfxSubRow");
    for (const w of WAVES) {
      const b = mkBtn("is-sm", () => {
        preset.retro.wave = w.id;
        syncUrlSafe();
        syncControlsUi();
        triggerRetro();
      });
      b.dataset.wave = w.id;
      waveBtns[w.id] = b;
      subRow.appendChild(b);
    }
    for (const ir of IR_PRESETS) {
      const b = mkBtn("is-sm is-mint", async () => {
        ensureAudioGraph();
        preset.layers.ir = ir.id;
        // Make room change unmistakably audible even if Room slider was low
        if ((preset.layers.reverb || 0) < 0.38) preset.layers.reverb = 0.48;
        syncUrlSafe();
        syncControlsUi();
        if (layersEngine) await layersEngine.loadIr(ir.id);
        await triggerLayers();
      });
      b.dataset.ir = ir.id;
      irBtns[ir.id] = b;
      subRow.appendChild(b);
    }

    // 3 Layer Slots (Attack / Body / Tail) with Solo, Mute & local drag-and-drop
    const slotsHost = ctrlEl.querySelector("#sfxSlots");
    const slotDefs = [
      { key: "transient", en: "1. Attack", pl: "1. Atak" },
      { key: "body",      en: "2. Body",   pl: "2. Środek" },
      { key: "tail",      en: "3. Tail",   pl: "3. Ogon" },
    ];
    for (const sd of slotDefs) {
      const el = document.createElement("div");
      el.className = "sfx-slot";
      el.innerHTML = `
        <div class="sfx-slot-head"><span class="sfx-slot-name"></span></div>
        <div class="sfx-slot-sub"></div>
        <div class="sfx-slot-acts">
          <button type="button" class="sfx-mini" data-act="solo">S</button>
          <button type="button" class="sfx-mini" data-act="mute">M</button>
          <button type="button" class="sfx-mini" data-act="drop" title="Load local audio file">+</button>
          <input type="file" accept="audio/*" hidden>
        </div>
      `;
      const soloBtn = el.querySelector('[data-act="solo"]');
      const muteBtn = el.querySelector('[data-act="mute"]');
      const dropBtn = el.querySelector('[data-act="drop"]');
      const fileInp = el.querySelector('input[type="file"]');

      soloBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        preset.layers.slotSolo = preset.layers.slotSolo === sd.key ? null : sd.key;
        syncControlsUi();
        triggerLayers();
      });
      muteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        preset.layers.slotMuted[sd.key] = !preset.layers.slotMuted[sd.key];
        syncControlsUi();
        triggerLayers();
      });
      dropBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        fileInp.click();
      });
      fileInp.addEventListener("change", async () => {
        const file = fileInp.files?.[0];
        if (!file) return;
        ensureAudioGraph();
        if (layersEngine) {
          try {
            await layersEngine.setUserFile(SFX_CATEGORIES[catIdx].id, sd.key, file);
            syncControlsUi();
            triggerLayers();
          } catch {}
        }
        fileInp.value = "";
      });
      el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("is-drop"); });
      el.addEventListener("dragleave", () => el.classList.remove("is-drop"));
      el.addEventListener("drop", async (e) => {
        e.preventDefault();
        el.classList.remove("is-drop");
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        ensureAudioGraph();
        if (layersEngine) {
          try {
            await layersEngine.setUserFile(SFX_CATEGORIES[catIdx].id, sd.key, file);
            syncControlsUi();
            triggerLayers();
          } catch {}
        }
      });

      slotsHost.appendChild(el);
      slotEls[sd.key] = { el, def: sd, nameEl: el.querySelector(".sfx-slot-name"), subEl: el.querySelector(".sfx-slot-sub"), soloBtn, muteBtn };
    }

    sliderHost = ctrlEl.querySelector("#sfxGrid");

    if (!langBound) {
      langBound = true;
      document.addEventListener("fxlab:lang", (ev) => {
        lang = ev?.detail?.lang === "pl" ? "pl" : "en";
        syncControlsUi();
        updateUnlockUi();
      });
    }
    syncControlsUi();
  }

  function renderSliders() {
    if (!sliderHost) return;
    const pl = lang === "pl";
    const defs = mode === "retro" ? RETRO_SLIDERS : LAYER_SLIDERS;
    const target = mode === "retro" ? preset.retro : preset.layers;
    const tipEl = ctrlEl?.querySelector("#sfxTip");

    sliderHost.innerHTML = "";
    for (const d of defs) {
      const wrap = document.createElement("div");
      wrap.className = "sfx-srow";
      const val = target[d.key] ?? 0;
      const fmt = (v) => {
        if (d.unit === "Hz" || d.unit === "%" || d.unit === "¢") return `${Math.round(v)}${d.unit}`;
        if (d.unit === "dB") return `${v > 0 ? "+" : ""}${Number(v).toFixed(1)} dB`;
        if (d.unit === "s") return `${Number(v).toFixed(2)}s`;
        return `${Math.round(v * 100)}%`;
      };
      wrap.innerHTML = `
        <div class="sfx-shead"><span>${pl ? d.pl : d.en}</span><b>${fmt(val)}</b></div>
        <input class="sfx-rng" type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${val}">
      `;
      const bEl = wrap.querySelector("b");
      const inp = wrap.querySelector("input");
      const showTip = () => { if (tipEl) tipEl.textContent = pl ? d.tipPl : d.tipEn; };
      wrap.addEventListener("pointerenter", showTip);
      inp.addEventListener("focus", showTip);
      inp.addEventListener("input", () => {
        const nv = parseFloat(inp.value);
        target[d.key] = nv;
        bEl.textContent = fmt(nv);
        showTip();
        if (mode === "layers" && layersEngine) layersEngine.rack.applySettings(preset.layers);
      });
      inp.addEventListener("change", () => {
        syncUrlSafe();
        triggerCurrent();
      });
      sliderHost.appendChild(wrap);
    }
    if (tipEl && !tipEl.textContent) {
      tipEl.textContent = mode === "retro"
        ? (pl ? "Synteza 8-bit w Web Audio — kliknij planszę lub suwak, by usłyszeć zmianę." : "Pure Web Audio chip synthesis — click the stage or tweak any slider to audition.")
        : (pl ? "3 warstwy (atak + środek + ogon) przez EQ, nasycenie, kompresję i pogłos pokoju." : "3 overlapping layers (attack + body + tail) through EQ, saturation, glue & real room reverb.");
    }
  }

  function syncControlsUi() {
    if (!ctrlEl) return;
    lang = document.documentElement.lang === "pl" ? "pl" : "en";
    const pl = lang === "pl";
    ctrlEl.hidden = !visible;

    modeBtns.retro.textContent = "RETRO";
    modeBtns.retro.classList.toggle("is-on", mode === "retro");
    modeBtns.layers.textContent = pl ? "WARSTWY" : "LAYERS";
    modeBtns.layers.classList.toggle("is-on", mode === "layers");
    modeBtns.play.textContent = pl ? "▶ Graj" : "▶ Play";
    modeBtns.random.textContent = pl ? "Losuj" : "Random";
    modeBtns.mutate.textContent = pl ? "Mutuj" : "Mutate";
    modeBtns.mutate.hidden = mode !== "retro";
    modeBtns.compare.textContent = pl ? "Porównaj" : "Compare";
    modeBtns.compare.classList.toggle("is-on", !!lastSplitRef.enabled);

    for (const w of WAVES) {
      const b = waveBtns[w.id];
      b.hidden = mode !== "retro";
      b.textContent = pl ? w.pl : w.en;
      b.classList.toggle("is-on", preset.retro.wave === w.id);
    }
    for (const ir of IR_PRESETS) {
      const b = irBtns[ir.id];
      b.hidden = mode !== "layers";
      b.textContent = pl ? ir.pl : ir.en;
      b.classList.toggle("is-on", preset.layers.ir === ir.id);
    }

    const slotsHost = ctrlEl.querySelector("#sfxSlots");
    slotsHost.hidden = mode !== "layers";
    if (mode === "layers") {
      const catId = SFX_CATEGORIES[catIdx].id;
      for (const [key, obj] of Object.entries(slotEls)) {
        const info = layersEngine?.getSlotInfo(catId, key) || { custom: false, name: key, duration: 0 };
        const isSolo = preset.layers.slotSolo === key;
        const isMuted = preset.layers.slotSolo ? !isSolo : !!preset.layers.slotMuted[key];
        obj.nameEl.textContent = pl ? obj.def.pl : obj.def.en;
        obj.subEl.textContent = info.custom
          ? info.name
          : (info.duration ? `${info.duration.toFixed(2)}s · drop file` : (pl ? "gotowe" : "ready"));
        obj.el.classList.toggle("is-muted", isMuted);
        obj.soloBtn.classList.toggle("is-solo", isSolo);
        obj.muteBtn.classList.toggle("is-mute", !!preset.layers.slotMuted[key]);
      }
    }

    renderSliders();
  }

  function syncUrlSafe() {
    try { window.FXLAB?.syncUrl?.(); } catch {}
  }

  function getStageBounds() {
    const cardEl = document.getElementById("card");
    const cardRight = (!cardEl || cardEl.classList.contains("is-collapsed") || document.body.classList.contains("no-hud") || cssW < 780)
      ? 0
      : Math.min(cssW * 0.44, cardEl.getBoundingClientRect().right + 12);
    return { x0: cardRight, w: Math.max(260, cssW - cardRight) };
  }

  // Stage pointer interaction: listen on window so clicks on the open stage always fire
  // (ignoring card, header, footer, split handle, modals, and mascot button).
  window.addEventListener("pointerdown", (ev) => {
    if (!visible || !unlockEl.hidden) return;
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    const t = ev.target;
    if (t && t.closest && t.closest("#card, header, footer, #splitHit, #catalogModal, #siteMenu, .sfx-unlock, #askBtn, .ask-root, button, input, a")) {
      return;
    }
    const x = ev.clientX;
    const y = ev.clientY;
    if (lastSplitRef.enabled) {
      const { x0, w } = getStageBounds();
      const splitX = x0 + w * lastSplitRef.pos;
      if (x < splitX) triggerRetro(x, y);
      else triggerLayers(x, y);
    } else {
      triggerCurrent(x, y);
    }
  });

  // ---- High-DPI Live Canvas Visualizer ----
  function drawWaveAndSpectrum(x0, w, h, waveData, fftData, holdWave, holdFft, holdAlpha, accentHex, pulse, isRetro, label, subLabel) {
    const cx = x0 + w * 0.5;
    const cy = h * 0.44;
    const [r, g, b] = hexToRgb(accentHex);

    // Subtle acoustic spotlight glow pulsing with hit energy
    const grad = ctx2d.createRadialGradient(cx, cy, 10, cx, cy, Math.max(w, h) * 0.56);
    grad.addColorStop(0, `rgba(${r},${g},${b},${(0.14 + pulse * 0.24).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(${r},${g},${b},${(0.03 + pulse * 0.06).toFixed(3)})`);
    grad.addColorStop(1, "rgba(10,12,24,0)");
    ctx2d.fillStyle = grad;
    ctx2d.fillRect(x0, 0, w, h);

    // Subtle horizontal dB gridlines
    ctx2d.strokeStyle = "rgba(255,243,220,0.06)";
    ctx2d.lineWidth = 1;
    for (let k = -2; k <= 2; k++) {
      const gy = cy + k * (h * 0.075);
      ctx2d.beginPath();
      ctx2d.moveTo(x0 + 24, gy);
      ctx2d.lineTo(x0 + w - 24, gy);
      ctx2d.stroke();
    }

    // 44-bar reactive FFT spectrum beneath the waveform (with phosphor hold)
    const bars = 44;
    const barAreaW = Math.min(w - 56, 620);
    const bx0 = cx - barAreaW * 0.5;
    const bw = barAreaW / bars;
    const baseY = cy + h * 0.17;
    const maxBarH = h * 0.14;
    for (let i = 0; i < bars; i++) {
      const bin = Math.min(fftData.length - 1, Math.floor((i / bars) * (fftData.length * 0.72)));
      const raw = Math.max(fftData[bin] / 255, holdFft[bin] * 0.85);
      const idleWave = 0.03 + 0.025 * Math.sin(time * 2.2 + i * 0.35 + (isRetro ? 0 : 2));
      const amp = Math.max(raw, idleWave + pulse * 0.28 * Math.exp(-Math.abs(i - bars * 0.35) * 0.08));
      const bh = amp * maxBarH;
      const quantized = isRetro ? Math.round(bh / 6) * 6 : bh;
      ctx2d.fillStyle = `rgba(${r},${g},${b},${(0.28 + amp * 0.65).toFixed(2)})`;
      ctx2d.fillRect(bx0 + i * bw + 1.5, baseY - quantized, Math.max(2, bw - 3), Math.max(2, quantized));
    }

    // Glowing Oscilloscope Waveform (blends live trace with fading phosphor peak-hold)
    let livePeak = 0;
    for (let i = 0; i < waveData.length; i += 4) {
      const a = Math.abs((waveData[i] - 128) / 128);
      if (a > livePeak) livePeak = a;
    }
    const useHold = livePeak < 0.04 && holdAlpha > 0.05;
    const waveW = Math.min(w - 48, 680);
    const wx0 = cx - waveW * 0.5;
    const ampScale = h * (isRetro ? 0.11 : 0.135);
    ctx2d.save();
    ctx2d.strokeStyle = accentHex;
    ctx2d.lineWidth = isRetro ? 2.6 : 3.2;
    ctx2d.shadowColor = accentHex;
    ctx2d.shadowBlur = 12 + Math.max(pulse, holdAlpha * 0.6) * 16;
    ctx2d.beginPath();
    const step = isRetro ? 6 : 2;
    for (let i = 0; i < waveData.length; i += step) {
      const frac = i / (waveData.length - 1);
      let s = useHold ? holdWave[i] * holdAlpha : (waveData[i] - 128) / 128;
      if (Math.abs(s) < 0.004 && !useHold) {
        s = Math.sin(frac * Math.PI * (isRetro ? 8 : 6) + time * 3.0) * (0.04 + pulse * 0.32) * Math.sin(frac * Math.PI);
        if (isRetro) s = Math.sign(s) * Math.round(Math.abs(s) * 4) / 4;
      }
      const px = wx0 + frac * waveW;
      const py = cy - s * ampScale;
      if (i === 0) ctx2d.moveTo(px, py);
      else ctx2d.lineTo(px, py);
    }
    ctx2d.stroke();
    ctx2d.restore();

    // Big readable badge & tap cue
    const topY = Math.max(88, h * 0.16);
    ctx2d.save();
    ctx2d.textAlign = "center";
    ctx2d.font = "800 13px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx2d.fillStyle = accentHex;
    ctx2d.fillText(label, cx, topY);
    if (subLabel) {
      ctx2d.font = "600 11.5px system-ui, -apple-system, sans-serif";
      ctx2d.fillStyle = "rgba(226, 232, 240, 0.78)";
      ctx2d.fillText(subLabel, cx, topY + 18);
    }

    // Layer envelope pills (only on LAYERS side!)
    if (!isRetro) {
      const slots = [
        { k: "transient", l: lang === "pl" ? "ATAK" : "ATTACK", c: "#38bdf8" },
        { k: "body",      l: lang === "pl" ? "ŚRODEK" : "BODY", c: "#34d399" },
        { k: "tail",      l: lang === "pl" ? "OGON" : "TAIL",   c: "#c084fc" },
      ];
      const pillW = Math.min(92, (w - 44) / 3.4);
      const gap = 8;
      const totalW = pillW * 3 + gap * 2;
      const px0 = cx - totalW * 0.5;
      const py = baseY + 18;
      slots.forEach((s, idx) => {
        const px = px0 + idx * (pillW + gap);
        const flash = slotFlashes[s.k] || 0;
        const muted = preset.layers.slotSolo ? (preset.layers.slotSolo !== s.k) : !!preset.layers.slotMuted[s.k];
        ctx2d.globalAlpha = muted ? 0.32 : 1.0;
        ctx2d.fillStyle = "rgba(15, 20, 36, 0.85)";
        ctx2d.strokeStyle = flash > 0.05 ? s.c : "rgba(148,163,184,0.32)";
        ctx2d.lineWidth = flash > 0.05 ? 2 : 1;
        ctx2d.beginPath();
        ctx2d.roundRect(px, py, pillW, 24, 6);
        ctx2d.fill();
        ctx2d.stroke();
        if (flash > 0.02) {
          ctx2d.fillStyle = s.c;
          ctx2d.globalAlpha = flash * 0.35;
          ctx2d.fillRect(px + 2, py + 2, (pillW - 4) * flash, 20);
          ctx2d.globalAlpha = 1.0;
        }
        ctx2d.font = "800 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx2d.fillStyle = flash > 0.05 ? s.c : "#e2e8f0";
        ctx2d.textBaseline = "middle";
        ctx2d.fillText(s.l, px + pillW * 0.5, py + 12.5);
      });
      ctx2d.globalAlpha = 1.0;
      if (lastWanderInfo) {
        ctx2d.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx2d.fillStyle = "rgba(148, 163, 184, 0.85)";
        ctx2d.fillText(lastWanderInfo, cx, py + 40);
      }
    }
    ctx2d.restore();
  }

  function resizeOverlay() {
    cssW = Math.max(1, window.innerWidth);
    cssH = Math.max(1, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (ov.width !== pw || ov.height !== ph) {
      ov.width = pw;
      ov.height = ph;
    }
  }

  function renderVisualizer(splitState) {
    resizeOverlay();
    ctx2d.save();
    ctx2d.scale(dpr, dpr);

    // Rich acoustic studio background
    const bg = ctx2d.createLinearGradient(0, 0, 0, cssH);
    bg.addColorStop(0, "#0b1020");
    bg.addColorStop(0.55, "#11172d");
    bg.addColorStop(1, "#090d1a");
    ctx2d.fillStyle = bg;
    ctx2d.fillRect(0, 0, cssW, cssH);

    // Sample live analysers
    if (retroAnalyserWave) retroAnalyserWave.getByteTimeDomainData(retroWaveBuf);
    else retroWaveBuf.fill(128);
    if (retroAnalyserFft) retroAnalyserFft.getByteFrequencyData(retroFftBuf);
    else retroFftBuf.fill(0);

    if (layersEngine?.rack) {
      layersEngine.rack.waveAnalyser.getByteTimeDomainData(layersWaveBuf);
      layersEngine.rack.fftAnalyser.getByteFrequencyData(layersFftBuf);
    } else {
      layersWaveBuf.fill(128);
      layersFftBuf.fill(0);
    }
    retroHoldAlpha = updatePhosphor(retroWaveBuf, retroFftBuf, retroHoldWave, retroHoldFft, retroHoldAlpha, 1 / 60);
    layersHoldAlpha = updatePhosphor(layersWaveBuf, layersFftBuf, layersHoldWave, layersHoldFft, layersHoldAlpha, 1 / 60);

    const cat = SFX_CATEGORIES[catIdx];
    const pl = lang === "pl";
    const splitOn = !!splitState?.enabled;
    const splitPos = clamp(splitState?.pos ?? 0.5, 0.12, 0.88);
    lastSplitRef = { enabled: splitOn, pos: splitPos };

    const { x0: stageX0, w: stageW } = getStageBounds();

    if (splitOn) {
      const leftW = stageW * splitPos;
      const sx = stageX0 + leftW;
      // Left: RETRO (always clear of the open left card!)
      ctx2d.save();
      ctx2d.beginPath(); ctx2d.rect(stageX0, 0, leftW, cssH); ctx2d.clip();
      drawWaveAndSpectrum(
        stageX0, leftW, cssH, retroWaveBuf, retroFftBuf, retroHoldWave, retroHoldFft, retroHoldAlpha, "#fbbf24", retroPulse, true,
        pl ? "RETRO · TANI UKŁAD" : "RETRO · CHEAP SYNTH",
        pl ? "Kliknij lewą połowę, by zagrać" : "Click left half to play"
      );
      ctx2d.restore();

      // Right: LAYERS
      ctx2d.save();
      ctx2d.beginPath(); ctx2d.rect(sx, 0, stageW - leftW, cssH); ctx2d.clip();
      drawWaveAndSpectrum(
        sx, stageW - leftW, cssH, layersWaveBuf, layersFftBuf, layersHoldWave, layersHoldFft, layersHoldAlpha, cat.accent, layersPulse, false,
        pl ? "WARSTWY · 3 WARSTWY + POGŁOS" : "LAYERS · 3 LAYERS + ROOM",
        pl ? "Kliknij prawą połowę, by zagrać" : "Click right half to play"
      );
      ctx2d.restore();

      // Crisp split divider line between RETRO and LAYERS panels
      ctx2d.save();
      ctx2d.strokeStyle = "rgba(238, 167, 94, 0.72)";
      ctx2d.lineWidth = 2;
      ctx2d.beginPath();
      ctx2d.moveTo(sx, 58);
      ctx2d.lineTo(sx, cssH - 12);
      ctx2d.stroke();
      ctx2d.restore();

      // Top compare caption centered over the open stage
      if (!document.body.classList.contains("no-hud")) {
        const cap = pl ? "tani układ vs warstwy i prawdziwy pogłos" : "cheap synth vs layered samples";
        ctx2d.save();
        ctx2d.font = "800 12px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx2d.measureText(cap).width + 24;
        const cx = stageX0 + stageW * 0.5;
        ctx2d.fillStyle = "rgba(11, 16, 32, 0.88)";
        ctx2d.strokeStyle = "rgba(238, 167, 94, 0.85)";
        ctx2d.lineWidth = 1.5;
        ctx2d.beginPath();
        ctx2d.roundRect(cx - tw * 0.5, 68, tw, 26, 8);
        ctx2d.fill();
        ctx2d.stroke();
        ctx2d.fillStyle = "#fff3dc";
        ctx2d.textAlign = "center";
        ctx2d.textBaseline = "middle";
        ctx2d.fillText(cap, cx, 81.5);
        ctx2d.restore();
      }
    } else {
      if (mode === "retro") {
        drawWaveAndSpectrum(
          stageX0, stageW, cssH, retroWaveBuf, retroFftBuf, retroHoldWave, retroHoldFft, retroHoldAlpha, "#fbbf24", retroPulse, true,
          `RETRO · ${(pl ? cat.pl : cat.en).toUpperCase()}`,
          pl ? "Kliknij planszę, by zagrać · [S] porównaj z Warstwami" : "Click stage to play · [S] compare against Layers"
        );
      } else {
        drawWaveAndSpectrum(
          stageX0, stageW, cssH, layersWaveBuf, layersFftBuf, layersHoldWave, layersHoldFft, layersHoldAlpha, cat.accent, layersPulse, false,
          `${pl ? "WARSTWY" : "LAYERS"} · ${(pl ? cat.pl : cat.en).toUpperCase()}`,
          pl ? "Kliknij planszę, by zagrać · [S] porównaj z Retro" : "Click stage to play · [S] compare against Retro"
        );
      }
    }

    // Ripples & particles
    for (const rp of ripples) {
      const u = clamp(rp.t / rp.dur, 0, 1);
      const rad = 18 + u * rp.maxR;
      ctx2d.save();
      ctx2d.globalAlpha = (1 - u) * 0.65;
      ctx2d.strokeStyle = rp.color;
      ctx2d.lineWidth = rp.pixel ? 3 : 2.2;
      if (rp.pixel) {
        ctx2d.strokeRect(rp.x - rad, rp.y - rad, rad * 2, rad * 2);
      } else {
        ctx2d.beginPath();
        ctx2d.arc(rp.x, rp.y, rad, 0, Math.PI * 2);
        ctx2d.stroke();
      }
      ctx2d.restore();
    }
    for (const p of particles) {
      const u = clamp(p.life / p.maxLife, 0, 1);
      ctx2d.fillStyle = `rgba(${p.r | 0},${p.g | 0},${p.b | 0},${(1 - u).toFixed(2)})`;
      if (p.pixel) {
        ctx2d.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      } else {
        ctx2d.beginPath();
        ctx2d.arc(p.x, p.y, p.size * (1 - u * 0.4), 0, Math.PI * 2);
        ctx2d.fill();
      }
    }

    // Short tour big vertical caption
    if (activeCaptionTimer > 0 && activeCaption) {
      ctx2d.save();
      ctx2d.globalAlpha = clamp(activeCaptionTimer / 0.3, 0, 1);
      ctx2d.font = "900 20px system-ui, -apple-system, sans-serif";
      const tw = Math.min(cssW - 32, ctx2d.measureText(activeCaption).width + 36);
      const bx = (cssW - tw) * 0.5;
      const by = cssH * 0.72;
      ctx2d.fillStyle = "rgba(10, 14, 28, 0.92)";
      ctx2d.strokeStyle = "#38bdf8";
      ctx2d.lineWidth = 2;
      ctx2d.beginPath();
      ctx2d.roundRect(bx, by, tw, 44, 12);
      ctx2d.fill();
      ctx2d.stroke();
      ctx2d.fillStyle = "#ffffff";
      ctx2d.textAlign = "center";
      ctx2d.textBaseline = "middle";
      ctx2d.fillText(activeCaption, cssW * 0.5, by + 22, tw - 20);
      ctx2d.restore();
    }

    ctx2d.restore();
  }

  // Expose debug / offline self-test API
  if (typeof window !== "undefined") {
    window.__SFXGEN_DEBUG__ = () => ({
      mode,
      category: SFX_CATEGORIES[catIdx].id,
      audioReady,
      retro: { ...preset.retro },
      layers: { ...preset.layers },
      split: { ...lastSplitRef },
      tourActive,
    });
  }

  return {
    id: "sfxgen",
    backend: "webaudio",
    usesExternalCanvas: true,
    disableDblClickReset: true,
    defaultCamera: { yaw: 0, pitch: 0, dist: 5, minDist: 2, maxDist: 10, minPitch: -1, maxPitch: 1, lookY: 0, fovDeg: 45, autoOrbitSpeed: 0 },

    setVisible(v) {
      visible = !!v;
      ov.style.display = visible ? "block" : "none";
      audio?.setLessonMode?.(visible);
      if (visible) {
        buildControls();
        resizeOverlay();
      }
      if (ctrlEl) ctrlEl.hidden = !visible;
      updateUnlockUi();
    },

    enterStep(idx) {
      catIdx = clamp(idx, 0, SFX_CATEGORIES.length - 1);
      preset = clonePreset(catIdx);
      layersEngine?.preloadCategory(SFX_CATEGORIES[catIdx].id);
      syncControlsUi();
      if (visible && audioReady) triggerCurrent();
    },

    applyUrlParams(p) {
      applyUrlToState(p, {
        get mode() { return mode; },
        set mode(v) { mode = v; },
        retro: preset.retro,
        layers: preset.layers,
      });
      syncControlsUi();
    },

    getUrlParams() {
      const out = { mode };
      if (isShortTour) out.short = "1";
      if (mode === "retro") {
        out.w = preset.retro.wave;
        out.p = Math.round(preset.retro.pitch);
        out.sl = Math.round(preset.retro.slide);
        out.len = preset.retro.length.toFixed(2);
        out.gr = preset.retro.grit.toFixed(2);
      } else {
        out.ir = preset.layers.ir;
        out.rv = preset.layers.reverb.toFixed(2);
        out.sat = preset.layers.saturation.toFixed(2);
      }
      return out;
    },

    getTechBadge() {
      return mode === "retro" ? "WEB AUDIO · RETRO SYNTH" : "WEB AUDIO · 3 LAYERS + IR REVERB";
    },

    getSplitLabels(_st, l) {
      return l === "pl"
        ? { left: "RETRO · Tani układ", right: "WARSTWY · 3 warstwy + pogłos" }
        : { left: "RETRO · Cheap synth", right: "LAYERS · 3 layers + room" };
    },

    triggerAction(actionId) {
      if (actionId === "random") {
        modeBtns.random?.click();
      } else if (actionId === "compare") {
        modeBtns.compare?.click();
      } else {
        triggerCurrent();
      }
    },

    isActionActive(actionId) {
      if (actionId === "compare") return !!lastSplitRef.enabled;
      return false;
    },

    onReset() {
      preset = clonePreset(catIdx);
      syncControlsUi();
    },

    resize() {
      resizeOverlay();
    },

    update(dt, paused, _st, splitState) {
      if (paused) return;
      time += dt;
      retroPulse = Math.max(0, retroPulse - dt * 2.4);
      layersPulse = Math.max(0, layersPulse - dt * 1.6);
      slotFlashes.transient = Math.max(0, slotFlashes.transient - dt * 3.0);
      slotFlashes.body = Math.max(0, slotFlashes.body - dt * 1.9);
      slotFlashes.tail = Math.max(0, slotFlashes.tail - dt * 1.1);
      if (activeCaptionTimer > 0) activeCaptionTimer = Math.max(0, activeCaptionTimer - dt);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) { particles.splice(i, 1); continue; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.96;
        p.vy = p.vy * 0.96 + (p.pixel ? 0 : 120 * dt);
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        ripples[i].t += dt;
        if (ripples[i].t >= ripples[i].dur) ripples.splice(i, 1);
      }

      // ?short=1 automated 15-second cheap-vs-good Short tour
      if (tourActive) {
        tourT += dt;
        while (tourNextCueIdx < TOUR_CUES.length && tourT >= TOUR_CUES[tourNextCueIdx].t) {
          const cue = TOUR_CUES[tourNextCueIdx++];
          catIdx = cue.cat;
          preset = clonePreset(catIdx);
          activeCaption = lang === "pl" ? cue.pl : cue.en;
          activeCaptionTimer = 2.6;
          if (cue.action === "retro") {
            mode = "retro";
            window.FXLAB?.setSplit?.(false);
            if (cue.random) preset.retro = randomizeRetro(SFX_CATEGORIES[catIdx].id);
            syncControlsUi();
            triggerRetro();
          } else if (cue.action === "layers") {
            mode = "layers";
            window.FXLAB?.setSplit?.(false);
            if (cue.random) preset.layers = randomizeLayers(preset.layers);
            syncControlsUi();
            triggerLayers();
          } else if (cue.action === "splitR") {
            window.FXLAB?.setSplit?.(true, 0.5);
            triggerRetro();
          } else if (cue.action === "splitL") {
            window.FXLAB?.setSplit?.(true, 0.5);
            triggerLayers();
          }
        }
        if (tourT >= 15.6) {
          tourT = 0;
          tourNextCueIdx = 0;
        }
      }
      if (splitState) lastSplitRef = { enabled: !!splitState.enabled, pos: splitState.pos };
    },

    render(_w, _h, _st, splitState) {
      if (!visible) return;
      renderVisualizer(splitState);
    },
  };
}
