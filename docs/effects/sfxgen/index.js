// FX Lab #37: Interactive Foley Stage — 8-Bit Chip vs 3-Layer Sound Design.
// Zero button-wall clutter: a tactile physical hero prop reacts to every click,
// 3 real-waveform layer pads let you audition Attack / Body / Tail solo or peel them off,
// 3 visual rooms (Studio / Hall / Cave) transform both the stage architecture and live IR reverb,
// and an optional collapsed "Tune" drawer hides geek sliders until you want them.
// Zero external dependencies. Zero audio export (settings share URL only).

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
  applyUrlToState,
} from "./params.js?v=10";
import { playRetroSfx } from "./synth.js?v=10";
import { createLayersEngine } from "./layers.js?v=10";
import { drawRoomBackdrop, drawHeroProp, drawSubtleWaveRibbon } from "./stage.js?v=10";
import { clamp } from "../../src/gl-utils.js";

function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const LAYER_LABELS = {
  pickup:    { transient: ["Clink", "Brzdęk"], body: ["Chime", "Dzwonek"], tail: ["Sparkle", "Blask"] },
  jump:      { transient: ["Push", "Odbicie"], body: ["Spring", "Sprężyna"], tail: ["Air", "Powietrze"] },
  laser:     { transient: ["Arc", "Iskra"],    body: ["Beam", "Wiązka"],   tail: ["Ozone", "Ozon"] },
  explosion: { transient: ["Crack", "Trzask"], body: ["Boom", "Huk"],      tail: ["Rumble", "Gruz"] },
  hit:       { transient: ["Snap", "Trzask"],  body: ["Thud", "Łomot"],    tail: ["Rattle", "Odłamki"] },
  powerup:   { transient: ["Spark", "Iskra"],  body: ["Surge", "Fala"],    tail: ["Halo", "Aureola"] },
  ui_blip:   { transient: ["Click", "Klik"],   body: ["Tap", "Stuk"],      tail: ["Ping", "Echo"] },
  whoosh:    { transient: ["Slice", "Cięcie"], body: ["Sweep", "Zamach"],  tail: ["Breeze", "Podmuch"] },
};

const ACTION_VERBS = {
  pickup:    { en: "Click gem to grab",    pl: "Kliknij klejnot" },
  jump:      { en: "Click cube to launch", pl: "Kliknij, by skoczyć" },
  laser:     { en: "Click cannon to fire", pl: "Kliknij, by strzelić" },
  explosion: { en: "Click bomb to detonate", pl: "Kliknij bombę!" },
  hit:       { en: "Click crate to smash", pl: "Kliknij, by uderzyć" },
  powerup:   { en: "Click core to charge", pl: "Kliknij kryształ" },
  ui_blip:   { en: "Click keycap to press", pl: "Wciśnij klawisz" },
  whoosh:    { en: "Click blade to slash", pl: "Kliknij, by ciąć" },
};

export async function createSfxgenEffect(gl, { canvas, params, audio } = {}) {
  const isShortTour = params?.get("short") === "1";

  // Dedicated full-screen high-DPI 2D Foley Stage canvas sitting at z-index 0 (behind HUD)
  const ov = document.createElement("canvas");
  ov.className = "sfx-stage-canvas";
  ov.setAttribute("aria-label", "Interactive Foley Stage and SFX playground");
  Object.assign(ov.style, {
    position: "fixed",
    inset: "0",
    width: "100%",
    height: "100%",
    zIndex: "-1",
    display: "none",
    cursor: "pointer",
    touchAction: "none",
  });
  document.querySelector("main")?.insertBefore(ov, canvas.nextSibling);
  const ctx2d = ov.getContext("2d");

  // Clean floating stage HUD (only 3 minimalist islands: Top Mode Switch, Right Room Switch, Bottom 3 Layer Pads!)
  const hudEl = document.createElement("div");
  hudEl.className = "sfx-hud";
  hudEl.hidden = true;
  document.querySelector("main")?.appendChild(hudEl);

  // Unlock overlay (shown cleanly until AudioContext unlocks, or Start tap for ?short=1)
  const unlockEl = document.createElement("div");
  unlockEl.className = "sfx-unlock";
  unlockEl.hidden = true;
  document.body.appendChild(unlockEl);

  // State
  let visible = false;
  let catIdx = 3; // Default: Fireball Explosion
  let mode = "layers"; // "retro" | "layers"
  let preset = clonePreset(catIdx);
  let lang = document.documentElement.lang === "pl" ? "pl" : "en";
  let tuneOpen = false; // Geek sliders COLLAPSED by default!
  let time = 0;
  let cssW = window.innerWidth;
  let cssH = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Audio engines
  let actx = null;
  let retroAnalyserWave = null;
  let retroBus = null;
  let layersEngine = null;
  let audioReady = false;

  // Stage animation state
  const particles = [];
  const ripples = [];
  let retroPulse = 0;
  let layersPulse = 0;
  let lastWanderInfo = "";
  let slotFlashes = { transient: 0, body: 0, tail: 0 };
  let activeCaption = "";
  let activeCaptionTimer = 0;
  let lastSplitRef = { enabled: false, pos: 0.5 };

  // ?short=1 automated 15-second vertical Short tour
  let tourActive = false;
  let tourT = 0;
  let tourNextCueIdx = 0;
  const TOUR_CUES = [
    { t: 0.15, action: "retro",  cat: 3, random: false, en: "8-bit synth — cheap & instant", pl: "synteza — tanio i od razu" },
    { t: 1.60, action: "retro",  cat: 4, random: true,  en: "8-bit synth — cheap & instant", pl: "synteza — tanio i od razu" },
    { t: 3.10, action: "layers", cat: 3, random: false, en: "3 acoustic layers + real cave", pl: "trzy warstwy + pogłos jaskini" },
    { t: 5.20, action: "layers", cat: 4, random: false, en: "3 acoustic layers + real room", pl: "trzy warstwy + prawdziwy pokój" },
    { t: 6.80, action: "layers", cat: 3, random: false, en: "3 acoustic layers + real cave", pl: "trzy warstwy + pogłos jaskini" },
    { t: 8.30, action: "splitR", cat: 3, random: false, en: "cheap vs good",                 pl: "tani vs dobry" },
    { t: 9.80, action: "splitL", cat: 3, random: false, en: "cheap vs good",                 pl: "tani vs dobry" },
    { t: 11.40, action: "splitR", cat: 4, random: false, en: "cheap vs good",                pl: "tani vs dobry" },
    { t: 12.80, action: "splitL", cat: 4, random: false, en: "cheap vs good",                pl: "tani vs dobry" },
    { t: 14.30, action: "splitL", cat: 3, random: false, en: "cheap vs good",                pl: "tani vs dobry" },
  ];

  // Wave analyser & phosphor hold buffers
  const retroWaveBuf = new Uint8Array(1024);
  const layersWaveBuf = new Uint8Array(1024);
  const retroHoldWave = new Float32Array(1024);
  const layersHoldWave = new Float32Array(1024);
  let retroHoldAlpha = 0;
  let layersHoldAlpha = 0;

  function updatePhosphor(waveU8, holdWave, holdAlpha, dt) {
    let peak = 0;
    for (let i = 0; i < waveU8.length; i++) {
      const a = Math.abs((waveU8[i] - 128) / 128);
      if (a > peak) peak = a;
    }
    if (peak > 0.05) {
      for (let i = 0; i < waveU8.length; i++) holdWave[i] = (waveU8[i] - 128) / 128;
      return 1.0;
    }
    return Math.max(0, holdAlpha - dt * 0.72);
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

    retroBus = actx.createGain();
    retroBus.gain.value = 0.85;
    retroAnalyserWave = actx.createAnalyser();
    retroAnalyserWave.fftSize = 1024;
    retroAnalyserWave.smoothingTimeConstant = 0.35;
    retroBus.connect(retroAnalyserWave);
    retroAnalyserWave.connect(lessonBus);

    layersEngine = createLayersEngine(actx, lessonBus);
    layersEngine.ensureManifest().then(async () => {
      await Promise.all([
        layersEngine.preloadCategory(SFX_CATEGORIES[catIdx].id),
        layersEngine.preloadAllIrs(),
      ]);
      await layersEngine.loadIr(preset.layers.ir);
      syncAllUi();
    });

    audioReady = true;
    updateUnlockUi();
    return true;
  }

  function getStageBounds() {
    const cardEl = document.getElementById("card");
    const cardRight = (!cardEl || cardEl.classList.contains("is-collapsed") || document.body.classList.contains("no-hud") || cssW < 780)
      ? 0
      : Math.min(cssW * 0.42, cardEl.getBoundingClientRect().right + 12);
    return { x0: cardRight, w: Math.max(260, cssW - cardRight) };
  }

  function spawnBurst(cx, cy, accentHex, isLayers) {
    const [r, g, b] = hexToRgb(accentHex);
    const count = isLayers ? 42 : 16;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = isLayers ? (90 + Math.random() * 300) : (60 + Math.random() * 190);
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - (isLayers ? 40 : 0),
        life: 0,
        maxLife: isLayers ? (0.45 + Math.random() * 0.55) : (0.28 + Math.random() * 0.25),
        size: isLayers ? (2.5 + Math.random() * 5.0) : (6 + Math.random() * 4),
        r: isLayers ? clamp(r + (Math.random() - 0.5) * 80, 0, 255) : 251,
        g: isLayers ? clamp(g + (Math.random() - 0.5) * 80, 0, 255) : 191,
        b: isLayers ? clamp(b + (Math.random() - 0.5) * 80, 0, 255) : 36,
        pixel: !isLayers,
      });
    }
    ripples.push({
      x: cx,
      y: cy,
      t: 0,
      dur: isLayers ? 0.78 : 0.42,
      maxR: isLayers ? Math.min(cssW, cssH) * 0.34 : Math.min(cssW, cssH) * 0.20,
      color: isLayers ? accentHex : "#fbbf24",
      pixel: !isLayers,
    });
  }

  function triggerRetro(originX = null, originY = null) {
    ensureAudioGraph();
    if (actx && retroBus) playRetroSfx(actx, retroBus, preset.retro);
    retroPulse = 1.0;
    const { x0, w } = getStageBounds();
    const bx = originX ?? (lastSplitRef.enabled ? x0 + w * lastSplitRef.pos * 0.5 : x0 + w * 0.5);
    const by = originY ?? cssH * 0.44;
    spawnBurst(bx, by, "#fbbf24", false);
  }

  async function triggerLayers(originX = null, originY = null, soloSlot = null) {
    ensureAudioGraph();
    const cat = SFX_CATEGORIES[catIdx];
    layersPulse = soloSlot ? 0.65 : 1.0;
    const { x0, w } = getStageBounds();
    const bx = originX ?? (lastSplitRef.enabled ? x0 + w * (lastSplitRef.pos + (1 - lastSplitRef.pos) * 0.5) : x0 + w * 0.5);
    const by = originY ?? cssH * 0.44;
    spawnBurst(bx, by, cat.accent, true);

    if (layersEngine && actx) {
      const res = soloSlot
        ? await layersEngine.playSingleSlot(cat.id, soloSlot, preset.layers)
        : await layersEngine.playCategory(cat.id, preset.layers);
      for (const p of res.played) slotFlashes[p.slot] = 1.0;
      if (res.played.length) {
        const p0 = res.played[0];
        const sc = p0.cents >= 0 ? "+" : "";
        const sd = p0.db >= 0 ? "+" : "";
        lastWanderInfo = `${sc}${p0.cents}¢ · ${sd}${p0.db} dB`;
      }
      updatePadWaveforms();
    }
  }

  function triggerCurrent(originX = null, originY = null) {
    if (mode === "retro") triggerRetro(originX, originY);
    else triggerLayers(originX, originY);
  }

  function syncUrlSafe() {
    try { window.FXLAB?.syncUrl?.(); } catch {}
  }

  // ---- Minimalist Studio Styles & Clean Floating Stage HUD ----
  let tuneWrap = null;
  let tuneBtn = null;
  let tuneBody = null;
  let modePills = {};
  let roomPills = {};
  let padEls = {};
  let langBound = false;

  function ensureStyles() {
    if (document.getElementById("sfxgenStyleV10")) return;
    const st = document.createElement("style");
    st.id = "sfxgenStyleV10";
    st.textContent = `
      .sfx-hud{position:fixed;inset:0;z-index:3;pointer-events:none;font-family:var(--sans)}
      .sfx-hud[hidden],body.no-hud .sfx-hud,body.no-hud .sfx-tune-wrap{display:none!important}
      body.is-sfxgen .split-tags{display:none!important}

      /* Top-center 3-way segmented mode bar */
      .sfx-top-bar{
        position:fixed;top:66px;left:50%;transform:translateX(-50%);
        pointer-events:auto;display:inline-flex;gap:3px;padding:4px;
        background:rgba(12,15,28,.86);backdrop-filter:blur(8px);
        border:1.5px solid rgba(255,243,220,.18);border-radius:12px;
        box-shadow:0 8px 28px rgba(0,0,0,.45);
      }
      .sfx-seg{
        padding:7px 14px;border:0;border-radius:8px;cursor:pointer;
        font:800 11.5px/1 var(--sans);letter-spacing:.03em;
        background:transparent;color:rgba(226,232,240,.72);transition:all .14s;
        white-space:nowrap;
      }
      .sfx-seg:hover{color:#fff}
      .sfx-seg.is-on{background:#34d399;color:#0a101d;box-shadow:0 2px 10px rgba(52,211,153,.35)}
      .sfx-seg.is-retro.is-on{background:#fbbf24;color:#111;box-shadow:0 2px 10px rgba(251,191,36,.35)}
      .sfx-seg.is-split.is-on{background:#38bdf8;color:#08111f;box-shadow:0 2px 10px rgba(56,189,248,.35)}

      /* Right-side compact Room Space selector (Studio / Hall / Cave) */
      .sfx-room-dock{
        position:fixed;right:18px;top:50%;transform:translateY(-50%);
        pointer-events:auto;display:flex;flex-direction:column;gap:6px;padding:6px;
        background:rgba(12,15,28,.82);backdrop-filter:blur(8px);
        border:1.5px solid rgba(255,243,220,.16);border-radius:14px;
        box-shadow:0 8px 24px rgba(0,0,0,.4);
      }
      .sfx-room-dock[hidden]{display:none!important}
      .sfx-room-lbl{font:800 9px/1 var(--mono);text-transform:uppercase;letter-spacing:.12em;color:rgba(203,213,225,.6);text-align:center;padding:2px 0 3px}
      .sfx-room-btn{
        display:flex;flex-direction:column;align-items:center;gap:3px;
        padding:8px 10px;min-width:62px;border:1px solid rgba(255,255,255,.08);border-radius:10px;
        background:rgba(30,34,56,.65);color:#cbd5e1;cursor:pointer;
        font:700 10.5px/1 var(--sans);transition:all .14s;
      }
      .sfx-room-btn span.ico{font-size:15px;line-height:1}
      .sfx-room-btn:hover{background:rgba(56,64,102,.8);color:#fff}
      .sfx-room-btn.is-on{background:rgba(52,211,153,.20);border-color:#34d399;color:#a7f3d0;box-shadow:0 0 14px rgba(52,211,153,.24)}

      /* Bottom-center 3 Tactile Layer Waveform Pads */
      .sfx-pad-dock{
        position:fixed;bottom:84px;left:50%;transform:translateX(-50%);
        pointer-events:auto;display:grid;grid-template-columns:repeat(3,minmax(126px,148px));gap:9px;
      }
      .sfx-pad-dock[hidden]{display:none!important}
      .sfx-pad{
        position:relative;display:flex;flex-direction:column;gap:5px;padding:9px 11px;
        background:rgba(13,17,32,.88);backdrop-filter:blur(8px);
        border:1.5px solid rgba(255,243,220,.16);border-radius:12px;
        cursor:pointer;transition:transform .08s,border-color .14s,opacity .16s,box-shadow .16s;
        box-shadow:0 8px 22px rgba(0,0,0,.42);user-select:none;
      }
      .sfx-pad:hover{border-color:var(--pad-col,#38bdf8);transform:translateY(-2px)}
      .sfx-pad:active{transform:translateY(0)}
      .sfx-pad.is-off{opacity:.38}
      .sfx-pad.is-drop{border-color:#fff;box-shadow:0 0 0 2px #38bdf8}
      .sfx-pad-head{display:flex;align-items:center;justify-content:space-between;gap:6px}
      .sfx-pad-title{font:800 10.5px/1.1 var(--mono);text-transform:uppercase;letter-spacing:.04em;color:var(--pad-col,#38bdf8);white-space:nowrap}
      .sfx-pad-sub{font:600 10.5px/1.2 var(--sans);color:#e2e8f0;margin-top:2px}
      .sfx-pad-dot{
        width:14px!important;height:14px!important;min-width:14px!important;min-height:14px!important;
        padding:0!important;box-sizing:border-box;border-radius:50%!important;
        border:1.5px solid rgba(255,255,255,.45);
        background:var(--pad-col,#38bdf8);cursor:pointer;flex:none;
        box-shadow:0 0 8px var(--pad-col,#38bdf8);transition:all .14s;
      }
      .sfx-pad.is-off .sfx-pad-dot{background:transparent!important;box-shadow:none}
      .sfx-pad-wave{width:100%;height:26px;display:block}
      .sfx-pad-hint{font:600 9px/1 var(--mono);color:rgba(148,163,184,.72);text-align:right}

      /* Collapsed Geek Tune Drawer inside #card (ONLY 1 small button until opened!) */
      .sfx-tune-wrap{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,243,220,.12);display:flex;flex-direction:column;gap:6px}
      .sfx-tune-bar{display:flex;align-items:center;gap:6px}
      .sfx-tune-btn{
        padding:5px 10px;font:700 11px/1 var(--sans);background:#252136;color:#d8c8ae;
        border:1px solid rgba(255,243,220,.18);border-radius:6px;cursor:pointer;
      }
      .sfx-tune-btn:hover{background:#342e4d;color:#fff}
      .sfx-tune-btn.is-on{background:#38bdf8;color:#0b1020;border-color:#38bdf8}
      .sfx-tune-body{display:flex;flex-direction:column;gap:6px;padding-top:4px}
      .sfx-tune-body[hidden]{display:none!important}
      .sfx-tune-waves{display:flex;gap:4px;flex-wrap:wrap}
      .sfx-tune-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 10px}
      .sfx-srow{display:flex;flex-direction:column;gap:2px}
      .sfx-shead{display:flex;justify-content:space-between;font-size:10px;color:#d8c8ae}
      .sfx-shead b{font-family:var(--mono);font-size:9.5px;color:#fff3dc}
      .sfx-rng{width:100%;height:14px;margin:0;accent-color:#38bdf8;cursor:ew-resize}
      .sfx-tip{font-size:10px;color:rgba(203,213,225,.82);min-height:13px}

      /* Clean unlock overlay */
      .sfx-unlock{
        position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;
        background:rgba(10,12,24,.66);backdrop-filter:blur(5px);cursor:pointer;
      }
      .sfx-unlock[hidden]{display:none!important}
      .sfx-unlock-box{
        padding:20px 28px;background:#161426;border:1.5px solid #34d399;border-radius:16px;
        box-shadow:0 16px 44px rgba(0,0,0,.6);text-align:center;color:#fff3dc;max-width:340px;
      }
      .sfx-unlock-box h3{margin:0 0 6px;font-size:17px}
      .sfx-unlock-box p{margin:0 0 14px;font-size:12px;color:#cbd5e1;line-height:1.45}
      .sfx-unlock-cta{
        display:inline-block;padding:9px 20px;border-radius:8px;font:800 12px/1 var(--sans);
        background:#34d399;color:#09111f;text-transform:uppercase;letter-spacing:.05em;
      }

      @media(max-width:780px){
        .sfx-top-bar{top:56px;padding:3px}
        .sfx-seg{padding:5px 9px;font-size:10px}
        .sfx-room-dock{top:98px;left:10px;right:auto;transform:none;flex-direction:row;padding:3px;gap:3px}
        .sfx-room-lbl{display:none}
        .sfx-room-btn{min-width:44px;padding:4px 6px;font-size:9px;min-height:0}
        .sfx-pad-dock{bottom:170px;grid-template-columns:repeat(3,minmax(102px,118px));gap:6px}
        .sfx-pad{padding:6px 7px;gap:3px}
        .sfx-pad-title{font-size:9.5px}
        .sfx-pad-sub{font-size:9.5px}
        .sfx-pad-wave{height:20px}
        .sfx-pad-hint{display:none}
      }
    `;
    document.head.appendChild(st);
  }

  function buildHudAndDrawer() {
    if (tuneWrap) return;
    ensureStyles();

    // 1. Minimalist Floating Stage HUD
    hudEl.innerHTML = `
      <div class="sfx-top-bar" id="sfxTopBar">
        <button type="button" class="sfx-seg is-retro" data-mode="retro"></button>
        <button type="button" class="sfx-seg" data-mode="layers"></button>
        <button type="button" class="sfx-seg is-split" data-mode="split"></button>
      </div>
      <div class="sfx-room-dock" id="sfxRoomDock">
        <div class="sfx-room-lbl" id="sfxRoomLbl">ROOM</div>
      </div>
      <div class="sfx-pad-dock" id="sfxPadDock"></div>
    `;

    modePills.retro = hudEl.querySelector('[data-mode="retro"]');
    modePills.layers = hudEl.querySelector('[data-mode="layers"]');
    modePills.split = hudEl.querySelector('[data-mode="split"]');

    modePills.retro.addEventListener("click", () => {
      mode = "retro";
      window.FXLAB?.setSplit?.(false);
      syncUrlSafe();
      syncAllUi();
      triggerRetro();
    });
    modePills.layers.addEventListener("click", () => {
      mode = "layers";
      window.FXLAB?.setSplit?.(false);
      syncUrlSafe();
      syncAllUi();
      triggerLayers();
    });
    modePills.split.addEventListener("click", () => {
      const next = !lastSplitRef.enabled;
      const { x0, w } = getStageBounds();
      const splitDefaultPos = (x0 > 120) ? clamp((x0 + w * 0.5) / Math.max(1, cssW), 0.5, 0.72) : 0.5;
      window.FXLAB?.setSplit?.(next, splitDefaultPos);
      syncAllUi();
      if (next) {
        triggerRetro();
        setTimeout(() => triggerLayers(), 380);
      }
    });

    // Right-side 3 Room Buttons (Studio / Hall / Cave)
    const roomDock = hudEl.querySelector("#sfxRoomDock");
    const roomIcons = { synth_small_room: "🪵", synth_hall: "🏛️", synth_cave: "🪨" };
    for (const ir of IR_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sfx-room-btn";
      b.dataset.ir = ir.id;
      b.innerHTML = `<span class="ico">${roomIcons[ir.id]}</span><span class="lbl"></span>`;
      b.addEventListener("click", async () => {
        ensureAudioGraph();
        preset.layers.ir = ir.id;
        if ((preset.layers.reverb || 0) < 0.42) preset.layers.reverb = 0.50;
        syncUrlSafe();
        syncAllUi();
        if (layersEngine) await layersEngine.loadIr(ir.id);
        await triggerLayers();
      });
      roomDock.appendChild(b);
      roomPills[ir.id] = b;
    }

    // Bottom 3 Tactile Layer Waveform Pads
    const padDock = hudEl.querySelector("#sfxPadDock");
    const padDefs = [
      { key: "transient", num: "1", col: "#38bdf8" },
      { key: "body",      num: "2", col: "#34d399" },
      { key: "tail",      num: "3", col: "#c084fc" },
    ];
    for (const pd of padDefs) {
      const el = document.createElement("div");
      el.className = "sfx-pad";
      el.style.setProperty("--pad-col", pd.col);
      el.innerHTML = `
        <div class="sfx-pad-head">
          <div>
            <div class="sfx-pad-title"></div>
            <div class="sfx-pad-sub"></div>
          </div>
          <button type="button" class="sfx-pad-dot" aria-label="Toggle layer"></button>
        </div>
        <canvas class="sfx-pad-wave" width="140" height="26"></canvas>
        <div class="sfx-pad-hint"></div>
      `;
      const dotBtn = el.querySelector(".sfx-pad-dot");
      dotBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        preset.layers.slotMuted[pd.key] = !preset.layers.slotMuted[pd.key];
        syncAllUi();
        triggerLayers();
      });
      // Clicking the pad itself solo-auditions that exact layer!
      el.addEventListener("click", () => {
        if (preset.layers.slotMuted[pd.key]) {
          preset.layers.slotMuted[pd.key] = false;
          syncAllUi();
        }
        triggerLayers(null, null, pd.key);
      });
      // Optional drag-and-drop local audio file directly onto a layer pad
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
            await layersEngine.setUserFile(SFX_CATEGORIES[catIdx].id, pd.key, file);
            syncAllUi();
            triggerLayers(null, null, pd.key);
          } catch {}
        }
      });
      padDock.appendChild(el);
      padEls[pd.key] = {
        el,
        col: pd.col,
        num: pd.num,
        titleEl: el.querySelector(".sfx-pad-title"),
        subEl: el.querySelector(".sfx-pad-sub"),
        hintEl: el.querySelector(".sfx-pad-hint"),
        waveCanvas: el.querySelector(".sfx-pad-wave"),
      };
    }

    // 2. Super-Clean Collapsed "Tune ▾" Drawer inside #card (NO wall of 29 buttons!)
    const card = document.getElementById("card");
    if (card) {
      tuneWrap = document.createElement("div");
      tuneWrap.className = "sfx-tune-wrap";
      tuneWrap.innerHTML = `
        <div class="sfx-tune-bar">
          <button type="button" class="sfx-tune-btn" id="sfxTuneToggle"></button>
          <button type="button" class="sfx-tune-btn" id="sfxDiceBtn"></button>
        </div>
        <div class="sfx-tune-body" id="sfxTuneBody" hidden>
          <div class="sfx-tune-waves" id="sfxWaveRow"></div>
          <div class="sfx-tune-grid" id="sfxTuneGrid"></div>
          <div class="sfx-tip" id="sfxTuneTip"></div>
        </div>
      `;
      const hint = document.getElementById("hintLine");
      if (hint && hint.parentNode === card) card.insertBefore(tuneWrap, hint);
      else card.appendChild(tuneWrap);

      tuneBtn = tuneWrap.querySelector("#sfxTuneToggle");
      tuneBody = tuneWrap.querySelector("#sfxTuneBody");
      tuneBtn.addEventListener("click", () => {
        tuneOpen = !tuneOpen;
        syncAllUi();
      });
      tuneWrap.querySelector("#sfxDiceBtn").addEventListener("click", () => {
        if (mode === "retro") {
          preset.retro = Math.random() < 0.5 ? mutateRetro(preset.retro) : randomizeRetro(SFX_CATEGORIES[catIdx].id);
          syncUrlSafe();
          syncAllUi();
          triggerRetro();
        } else {
          preset.layers = randomizeLayers(preset.layers);
          layersEngine?.loadIr(preset.layers.ir);
          syncUrlSafe();
          syncAllUi();
          triggerLayers();
        }
      });
    }

    if (!langBound) {
      langBound = true;
      document.addEventListener("fxlab:lang", (ev) => {
        lang = ev?.detail?.lang === "pl" ? "pl" : "en";
        syncAllUi();
        updateUnlockUi();
      });
    }
    syncAllUi();
  }

  function updatePadWaveforms() {
    const catId = SFX_CATEGORIES[catIdx].id;
    for (const [key, obj] of Object.entries(padEls)) {
      const c = obj.waveCanvas;
      const g = c.getContext("2d");
      g.clearRect(0, 0, c.width, c.height);
      const peaks = layersEngine?.getSlotPeaks(catId, key, 26);
      const bars = 26;
      const bw = c.width / bars;
      const mid = c.height * 0.5;
      g.fillStyle = obj.col;
      for (let i = 0; i < bars; i++) {
        // Fallback pleasing acoustic envelope preview before audio decodes
        const fallback = key === "transient"
          ? Math.exp(-i * 0.24)
          : (key === "body" ? Math.sin((i / bars) * Math.PI) * 0.9 : Math.pow(1 - i / bars, 1.4) * 0.85);
        const v = peaks ? Math.max(0.08, peaks[i]) : Math.max(0.08, fallback);
        const h = v * (c.height - 4);
        g.globalAlpha = 0.45 + v * 0.55;
        g.fillRect(i * bw + 1, mid - h * 0.5, Math.max(2, bw - 2), h);
      }
      g.globalAlpha = 1.0;
    }
  }

  function renderTuneSliders() {
    if (!tuneBody || !tuneOpen) return;
    const pl = lang === "pl";
    const waveRow = tuneBody.querySelector("#sfxWaveRow");
    const grid = tuneBody.querySelector("#sfxTuneGrid");
    const tipEl = tuneBody.querySelector("#sfxTuneTip");

    waveRow.innerHTML = "";
    waveRow.hidden = mode !== "retro";
    if (mode === "retro") {
      for (const w of WAVES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "sfx-tune-btn" + (preset.retro.wave === w.id ? " is-on" : "");
        b.textContent = pl ? w.pl : w.en;
        b.addEventListener("click", () => {
          preset.retro.wave = w.id;
          syncUrlSafe();
          renderTuneSliders();
          triggerRetro();
        });
        waveRow.appendChild(b);
      }
    }

    const defs = mode === "retro" ? RETRO_SLIDERS : LAYER_SLIDERS;
    const target = mode === "retro" ? preset.retro : preset.layers;
    grid.innerHTML = "";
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
      grid.appendChild(wrap);
    }
  }

  function positionStageHud() {
    if (!visible || !hudEl) return;
    const { x0, w } = getStageBounds();
    const cx = x0 + w * 0.5;
    const topBar = hudEl.querySelector("#sfxTopBar");
    const padDock = hudEl.querySelector("#sfxPadDock");
    if (topBar) topBar.style.left = `${Math.round(cx)}px`;
    if (padDock) {
      if (cssW <= 780) {
        padDock.style.left = `${Math.round(cssW * 0.5)}px`;
        const cardEl = document.getElementById("card");
        const cardTop = cardEl ? cardEl.getBoundingClientRect().top : (cssH - 170);
        const padBottom = Math.max(120, Math.round(cssH - cardTop + 10));
        padDock.style.bottom = `${padBottom}px`;
      } else {
        const padW = padDock.offsetWidth || 454;
        const askEl = document.querySelector(".ask");
        const askRect = (askEl && !askEl.hidden) ? askEl.getBoundingClientRect() : null;
        const rightClear = (askRect && askRect.width > 40) ? (askRect.left - 16) : (cssW - 24);
        const availW = rightClear - (x0 + 16);
        if (availW >= padW) {
          const padCx = clamp(cx, x0 + 16 + padW * 0.5, rightClear - padW * 0.5);
          padDock.style.left = `${Math.round(padCx)}px`;
          padDock.style.bottom = "84px";
        } else {
          padDock.style.left = `${Math.round(cx)}px`;
          padDock.style.bottom = "150px";
        }
      }
    }
  }

  function syncAllUi() {
    lang = document.documentElement.lang === "pl" ? "pl" : "en";
    const pl = lang === "pl";
    if (hudEl) hudEl.hidden = !visible;
    if (tuneWrap) tuneWrap.hidden = !visible;
    if (!visible) return;

    const splitOn = !!lastSplitRef.enabled;
    modePills.retro.textContent = pl ? "8-Bit Retro" : "8-Bit Chip";
    modePills.layers.textContent = pl ? "3 Warstwy" : "3-Layer Foley";
    modePills.split.textContent = pl ? "Porównaj A|B" : "A|B Split";
    modePills.retro.classList.toggle("is-on", !splitOn && mode === "retro");
    modePills.layers.classList.toggle("is-on", !splitOn && mode === "layers");
    modePills.split.classList.toggle("is-on", splitOn);

    const showLayersUi = splitOn || mode === "layers";
    const roomDock = hudEl.querySelector("#sfxRoomDock");
    const padDock = hudEl.querySelector("#sfxPadDock");
    roomDock.hidden = !showLayersUi;
    padDock.hidden = !showLayersUi || splitOn; // Keep Split super clean & uncluttered!
    hudEl.querySelector("#sfxRoomLbl").textContent = pl ? "POKÓJ" : "SPACE";

    for (const ir of IR_PRESETS) {
      const b = roomPills[ir.id];
      b.querySelector(".lbl").textContent = pl ? ir.pl : ir.en;
      b.classList.toggle("is-on", preset.layers.ir === ir.id);
    }

    const catId = SFX_CATEGORIES[catIdx].id;
    const names = LAYER_LABELS[catId] || LAYER_LABELS.explosion;
    const slotTitles = {
      transient: pl ? "1. ATAK" : "1. ATTACK",
      body:      pl ? "2. ŚRODEK" : "2. BODY",
      tail:      pl ? "3. OGON" : "3. TAIL",
    };
    for (const [key, obj] of Object.entries(padEls)) {
      const muted = !!preset.layers.slotMuted[key];
      const info = layersEngine?.getSlotInfo(catId, key);
      obj.titleEl.textContent = slotTitles[key];
      obj.subEl.textContent = info?.custom ? info.name : (pl ? names[key][1] : names[key][0]);
      obj.hintEl.textContent = muted ? (pl ? "wyciszona" : "muted") : (pl ? "klik = solo" : "click = solo");
      obj.el.classList.toggle("is-off", muted);
    }
    updatePadWaveforms();

    if (tuneBtn && tuneBody) {
      tuneBtn.textContent = tuneOpen ? (pl ? "Strój dźwięk ▴" : "Tune Sound ▴") : (pl ? "Strój dźwięk ▾" : "Tune Sound ▾");
      tuneBtn.classList.toggle("is-on", tuneOpen);
      tuneWrap.querySelector("#sfxDiceBtn").textContent = pl ? "🎲 Losuj" : "🎲 Randomize";
      tuneBody.hidden = !tuneOpen;
      renderTuneSliders();
    }
    positionStageHud();
  }

  function updateUnlockUi() {
    if (!visible) { unlockEl.hidden = true; return; }
    const needsTap = isShortTour ? (!tourActive && !audioReady) : (!audioReady && (!actx || actx.state !== "running"));
    const isDirector = params?.get("director") === "1";
    unlockEl.hidden = isDirector || !needsTap;
    const pl = lang === "pl";
    unlockEl.innerHTML = `
      <div class="sfx-unlock-box">
        <h3>${isShortTour
          ? (pl ? "▶ Start: Tani vs Dobry SFX" : "▶ Start: Cheap vs Good SFX")
          : (pl ? "🔊 Kliknij, by wejść na scenę Foley" : "🔊 Tap to Enter the Foley Stage")}</h3>
        <p>${isShortTour
          ? (pl ? "15-sekundowe porównanie: synteza 8-bit kontra 3 warstwy i pogłos jaskini." : "15-second tour: 8-bit synth vs 3 acoustic layers + real cavern reverb.")
          : (pl ? "Klikaj obiekty na scenie, rozkładaj dźwięki na 3 warstwy i zmieniaj pokoje akustyczne." : "Click physical props on stage, peel sounds into 3 layers, and switch acoustic rooms.")}</p>
        <span class="sfx-unlock-cta">${pl ? "Włącz dźwięk ▶" : "Start ▶"}</span>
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

  // Direct stage click -> poke the hero prop (or click Left / Right in Split Compare!)
  window.addEventListener("pointerdown", (ev) => {
    if (!visible || !unlockEl.hidden) return;
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    const t = ev.target;
    if (t && t.closest && t.closest("#card, header, footer, #splitHit, #catalogModal, #siteMenu, .sfx-unlock, .sfx-top-bar, .sfx-room-dock, .sfx-pad-dock, #askBtn, .ask-root, button, input, a")) {
      return;
    }
    const x = ev.clientX;
    const y = ev.clientY;
    if (lastSplitRef.enabled) {
      const splitX = cssW * lastSplitRef.pos;
      if (x < splitX) triggerRetro(x, y);
      else triggerLayers(x, y);
    } else {
      triggerCurrent(x, y);
    }
  });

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
    positionStageHud();
  }

  function renderStage(splitState) {
    resizeOverlay();
    ctx2d.save();
    ctx2d.scale(dpr, dpr);

    if (retroAnalyserWave) retroAnalyserWave.getByteTimeDomainData(retroWaveBuf);
    else retroWaveBuf.fill(128);
    if (layersEngine?.rack) layersEngine.rack.waveAnalyser.getByteTimeDomainData(layersWaveBuf);
    else layersWaveBuf.fill(128);
    retroHoldAlpha = updatePhosphor(retroWaveBuf, retroHoldWave, retroHoldAlpha, 1 / 60);
    layersHoldAlpha = updatePhosphor(layersWaveBuf, layersHoldWave, layersHoldAlpha, 1 / 60);

    const cat = SFX_CATEGORIES[catIdx];
    const pl = lang === "pl";
    const splitOn = !!splitState?.enabled;
    const splitPos = clamp(splitState?.pos ?? 0.5, 0.16, 0.84);
    lastSplitRef = { enabled: splitOn, pos: splitPos };
    const { x0: stageX0, w: stageW } = getStageBounds();
    const propScale = clamp(Math.min(stageW, cssH) / 480, 0.72, 1.28);

    if (splitOn) {
      const sx = cssW * splitPos;
      const leftVisX0 = stageX0;
      const leftVisW = Math.max(120, sx - leftVisX0);
      const rightVisW = Math.max(120, cssW - sx);
      const leftCx = leftVisX0 + leftVisW * 0.5;
      const rightCx = sx + rightVisW * 0.5;
      const propY = cssH * 0.41;
      const waveY = cssH * 0.67;
      const splitScale = clamp(Math.min(Math.min(leftVisW, rightVisW), cssH) / 380, 0.68, 1.15);

      // LEFT: 8-BIT RETRO (fills 0..sx seamlessly so zero seam behind #card)
      ctx2d.save();
      ctx2d.beginPath(); ctx2d.rect(0, 0, sx, cssH); ctx2d.clip();
      drawRoomBackdrop(ctx2d, 0, sx, cssH, "retro", "#fbbf24", retroPulse, true, time, leftCx);
      drawHeroProp(ctx2d, cat.id, leftCx, propY, splitScale, retroPulse, time, true, "#fbbf24");
      drawSubtleWaveRibbon(ctx2d, leftCx, waveY, Math.min(leftVisW - 36, 300), 42, retroWaveBuf, retroHoldWave, retroHoldAlpha, "#fbbf24", true);
      ctx2d.textAlign = "center";
      ctx2d.font = "800 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx2d.fillStyle = "#fbbf24";
      ctx2d.fillText(pl ? "8-BIT · TANI UKŁAD" : "8-BIT · CHEAP SYNTH", leftCx, cssH * 0.20);
      ctx2d.restore();

      // RIGHT: 3-LAYER FOLEY
      ctx2d.save();
      ctx2d.beginPath(); ctx2d.rect(sx, 0, cssW - sx, cssH); ctx2d.clip();
      drawRoomBackdrop(ctx2d, sx, cssW - sx, cssH, preset.layers.ir, cat.accent, layersPulse, false, time, rightCx);
      drawHeroProp(ctx2d, cat.id, rightCx, propY, splitScale, layersPulse, time, false, cat.accent);
      drawSubtleWaveRibbon(ctx2d, rightCx, waveY, Math.min(rightVisW - 36, 300), 48, layersWaveBuf, layersHoldWave, layersHoldAlpha, cat.accent, false);
      ctx2d.textAlign = "center";
      ctx2d.font = "800 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx2d.fillStyle = cat.accent;
      ctx2d.fillText(pl ? "3 WARSTWY + POGŁOS" : "3 LAYERS + REAL ROOM", rightCx, cssH * 0.20);
      ctx2d.restore();
    } else {
      const isRetro = mode === "retro";
      const cx = stageX0 + stageW * 0.5;
      const isMobile = cssW <= 780;
      const propY = isMobile ? cssH * 0.34 : cssH * 0.40;
      const waveY = isMobile ? cssH * 0.52 : (isRetro ? cssH * 0.66 : cssH * 0.61);

      drawRoomBackdrop(ctx2d, 0, cssW, cssH, isRetro ? "retro" : preset.layers.ir, isRetro ? "#fbbf24" : cat.accent, isRetro ? retroPulse : layersPulse, isRetro, time, cx);
      drawHeroProp(ctx2d, cat.id, cx, propY, propScale * (isMobile ? 0.85 : 1), isRetro ? retroPulse : layersPulse, time, isRetro, cat.accent);
      drawSubtleWaveRibbon(
        ctx2d, cx, waveY, Math.min(stageW - 60, 440), isRetro ? 42 : 48,
        isRetro ? retroWaveBuf : layersWaveBuf,
        isRetro ? retroHoldWave : layersHoldWave,
        isRetro ? retroHoldAlpha : layersHoldAlpha,
        isRetro ? "#fbbf24" : cat.accent,
        isRetro
      );

      // Single inviting tactile action prompt right under the prop!
      const verb = ACTION_VERBS[cat.id] || ACTION_VERBS.explosion;
      ctx2d.save();
      ctx2d.textAlign = "center";
      ctx2d.font = "700 12.5px system-ui, -apple-system, sans-serif";
      ctx2d.fillStyle = "rgba(226, 232, 240, 0.74)";
      ctx2d.fillText(pl ? verb.pl : verb.en, cx, propY + 84 * propScale * (isMobile ? 0.85 : 1));
      if (!isRetro && lastWanderInfo) {
        ctx2d.font = "700 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx2d.fillStyle = "rgba(148, 163, 184, 0.72)";
        ctx2d.fillText(lastWanderInfo, cx, waveY + 30);
      }
      ctx2d.restore();
    }

    // Ripples & particles
    for (const rp of ripples) {
      const u = clamp(rp.t / rp.dur, 0, 1);
      const rad = 22 + u * rp.maxR;
      ctx2d.save();
      ctx2d.globalAlpha = (1 - u) * 0.68;
      ctx2d.strokeStyle = rp.color;
      ctx2d.lineWidth = rp.pixel ? 3 : 2.2;
      if (rp.pixel) ctx2d.strokeRect(rp.x - rad, rp.y - rad, rad * 2, rad * 2);
      else { ctx2d.beginPath(); ctx2d.arc(rp.x, rp.y, rad, 0, Math.PI * 2); ctx2d.stroke(); }
      ctx2d.restore();
    }
    for (const p of particles) {
      const u = clamp(p.life / p.maxLife, 0, 1);
      ctx2d.fillStyle = `rgba(${p.r | 0},${p.g | 0},${p.b | 0},${(1 - u).toFixed(2)})`;
      if (p.pixel) ctx2d.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      else { ctx2d.beginPath(); ctx2d.arc(p.x, p.y, p.size * (1 - u * 0.4), 0, Math.PI * 2); ctx2d.fill(); }
    }

    // ?short=1 caption
    if (activeCaptionTimer > 0 && activeCaption) {
      ctx2d.save();
      ctx2d.globalAlpha = clamp(activeCaptionTimer / 0.3, 0, 1);
      ctx2d.font = "900 20px system-ui, -apple-system, sans-serif";
      const tw = Math.min(cssW - 32, ctx2d.measureText(activeCaption).width + 36);
      const bx = (cssW - tw) * 0.5;
      const by = cssH * 0.78;
      ctx2d.fillStyle = "rgba(10, 14, 28, 0.92)";
      ctx2d.strokeStyle = "#34d399";
      ctx2d.lineWidth = 2;
      ctx2d.beginPath(); ctx2d.roundRect(bx, by, tw, 44, 12); ctx2d.fill(); ctx2d.stroke();
      ctx2d.fillStyle = "#ffffff";
      ctx2d.textAlign = "center";
      ctx2d.textBaseline = "middle";
      ctx2d.fillText(activeCaption, cssW * 0.5, by + 22, tw - 20);
      ctx2d.restore();
    }

    ctx2d.restore();
  }

  if (typeof window !== "undefined") {
    window.__SFXGEN_DEBUG__ = () => ({
      mode,
      category: SFX_CATEGORIES[catIdx].id,
      audioReady,
      tuneOpen,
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
      document.body.classList.toggle("is-sfxgen", visible);
      hudEl.hidden = !visible;
      audio?.setLessonMode?.(visible);
      if (visible) {
        buildHudAndDrawer();
        resizeOverlay();
      }
      if (tuneWrap) tuneWrap.hidden = !visible;
      syncAllUi();
      updateUnlockUi();
    },

    enterStep(idx) {
      catIdx = clamp(idx, 0, SFX_CATEGORIES.length - 1);
      preset = clonePreset(catIdx);
      layersEngine?.preloadCategory(SFX_CATEGORIES[catIdx].id).then(() => updatePadWaveforms());
      syncAllUi();
      if (visible && audioReady) triggerCurrent();
    },

    applyUrlParams(p) {
      applyUrlToState(p, {
        get mode() { return mode; },
        set mode(v) { mode = v; },
        retro: preset.retro,
        layers: preset.layers,
      });
      syncAllUi();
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
      return mode === "retro" ? "8-BIT CHIP SYNTH" : "3-LAYER FOLEY + ROOM IR";
    },

    getSplitLabels(_st, l) {
      return l === "pl"
        ? { left: "8-BIT · Tani układ", right: "3 WARSTWY + POGŁOS" }
        : { left: "8-BIT · Cheap synth", right: "3 LAYERS + ROOM" };
    },

    triggerAction() { triggerCurrent(); },
    isActionActive() { return false; },
    onReset() { preset = clonePreset(catIdx); syncAllUi(); },
    resize() { resizeOverlay(); },

    update(dt, paused, _st, splitState) {
      if (paused) return;
      time += dt;
      retroPulse = Math.max(0, retroPulse - dt * 2.2);
      layersPulse = Math.max(0, layersPulse - dt * 1.5);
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
        p.vy = p.vy * 0.96 + (p.pixel ? 0 : 150 * dt);
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        ripples[i].t += dt;
        if (ripples[i].t >= ripples[i].dur) ripples.splice(i, 1);
      }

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
            syncAllUi();
            triggerRetro();
          } else if (cue.action === "layers") {
            mode = "layers";
            window.FXLAB?.setSplit?.(false);
            syncAllUi();
            triggerLayers();
          } else if (cue.action === "splitR") {
            window.FXLAB?.setSplit?.(true, 0.5);
            syncAllUi();
            triggerRetro();
          } else if (cue.action === "splitL") {
            window.FXLAB?.setSplit?.(true, 0.5);
            syncAllUi();
            triggerLayers();
          }
        }
        if (tourT >= 15.6) { tourT = 0; tourNextCueIdx = 0; }
      }
      if (splitState) {
        const changed = !!splitState.enabled !== lastSplitRef.enabled;
        lastSplitRef = { enabled: !!splitState.enabled, pos: splitState.pos };
        if (changed) syncAllUi();
      }
    },

    render(_w, _h, _st, splitState) {
      if (!visible) return;
      renderStage(splitState);
    },
  };
}
