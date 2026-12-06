// FX Lab #37: Living Foley Sandbox & Magnetic Sound Dissector (v11).
// - Direct Physical Stage: Tap (with musical combo ramp), Press & Hold (charge-up tension hum + overcharged blast),
//   Swipe (luminous slash trail + velocity scaling), or Drag in 2D Acoustic Space (live Stereo Pan + Distance depth).
// - Magnetic Sound Dissector: 3 draggable real-waveform timeline tracks (0..340 ms) with a live sweeping playhead,
//   one-click "Explode / Glue" sound anatomy mode, and 512-combo Layer Crossbreeder (8 Attacks x 8 Bodies x 8 Tails).
// - Visual Acoustic Rooms: Small Room / Hall / Cave transform room architecture + animated wall reflections + live IR.
// Zero external dependencies. Zero audio export (settings-only share URL).

import {
  SFX_CATEGORIES,
  WAVES,
  IR_PRESETS,
  RETRO_SLIDERS,
  LAYER_SLIDERS,
  DEFAULT_SLOT_OFFSETS_MS,
  EXPLODED_SLOT_OFFSETS_MS,
  clonePreset,
  crossbreedLayers,
  isCrossbred,
  isExplodedOffsets,
  randomizeRetro,
  mutateRetro,
  randomizeLayers,
  encodeStateToUrl,
  applyUrlToState,
} from "./params.js?v=19";
import { playRetroSfx } from "./synth.js?v=19";
import { createLayersEngine } from "./layers.js?v=19";
import { createFoleyRenderer3D } from "./renderer3d.js?v=19";
import {
  drawSubtleWaveRibbon,
  drawChargeAura,
  drawGestureOverlay,
  drawComboBadge,
} from "./stage.js?v=19";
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
  thunder:   { transient: ["Bolt", "Błysk"],   body: ["Clap", "Grzmot"],   tail: ["Storm", "Pomruk"] },
  footstep:  { transient: ["Gravel", "Żwir"],  body: ["Heel", "Tupnięcie"],tail: ["Grass", "Trawa"] },
  portal:    { transient: ["Rune", "Runa"],    body: ["Warp", "Wir"],      tail: ["Ether", "Eter"] },
  chest:     { transient: ["Latch", "Zamek"],  body: ["Harp", "Harfa"],    tail: ["Coins", "Złoto"] },
};

const ACTION_VERBS = {
  pickup:    { en: "Tap fast for combo · Hold to charge · Drag in space",  pl: "Klikaj szybko (combo) · Przytrzymaj · Przesuń w przestrzeni" },
  jump:      { en: "Hold to coil spring · Release to launch · Drag L/R",   pl: "Przytrzymaj, by napiąć · Puść, by skoczyć · Przesuń L/P" },
  laser:     { en: "Hold to overcharge cannon · Swipe or tap to fire",     pl: "Przytrzymaj, by naładować · Przeciągnij lub kliknij" },
  explosion: { en: "Tap or hold bomb to charge · Drag L/R for stereo",     pl: "Kliknij lub przytrzymaj bombę · Przesuń L/P (stereo)" },
  hit:       { en: "Swipe fast to smash · Hold to wind up heavy blow",     pl: "Machnij szybko, by uderzyć · Przytrzymaj dla ciężkiego ciosu" },
  powerup:   { en: "Hold core to surge · Tap fast for musical combo",      pl: "Przytrzymaj kryształ · Klikaj szybko (combo tonów)" },
  ui_blip:   { en: "Tap rapidly for combo scale · Drag L/R for pan",       pl: "Klikaj szybko (skala combo) · Przesuń L/P dla panoramy" },
  whoosh:    { en: "Swipe across stage to slash · Faster = brighter",      pl: "Przeciągnij po scenie, by ciąć · Szybciej = ostrzej" },
  thunder:   { en: "Hold storm cloud to charge · Release in Red Canyon!",  pl: "Przytrzymaj chmurę · Puść i posłuchaj echa w Kanionie!" },
  footstep:  { en: "Tap rhythmically on the sunlit meadow trail",          pl: "Klikaj rytmicznie na słonecznej łące (otwarty teren)" },
  portal:    { en: "Hold runic arch to charge · Swipe to open rift",       pl: "Przytrzymaj portal · Przeciągnij, by otworzyć przejście" },
  chest:     { en: "Tap chest to pop latch & spill golden coins",          pl: "Kliknij skrzynię, by otworzyć zamek i wysypać złoto" },
};

const COMBO_CENTS = [0, 0, 200, 400, 700, 900, 1200, 1400, 1600];
const TIMELINE_SPAN_MS = 460;

function drawAcousticResonator(ctx, x, y, scale, pulse, charge, accentHex, isRetro, t) {
  const [r, g, b] = hexToRgb(accentHex);
  const baseR = (28 + pulse * 14 + charge * 10) * scale;
  ctx.save();
  ctx.translate(x, y);

  // Subtle translucent halo (lets the live FX Lab 3D world shine unobstructed!)
  const grad = ctx.createRadialGradient(0, 0, baseR * 0.15, 0, 0, baseR * 2.1);
  grad.addColorStop(0, `rgba(${r},${g},${b},${(0.18 + pulse * 0.34 + charge * 0.28).toFixed(3)})`);
  grad.addColorStop(0.55, `rgba(${r},${g},${b},${(0.06 + pulse * 0.14).toFixed(3)})`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, baseR * 2.1, 0, Math.PI * 2);
  ctx.fill();

  // Outer crisp harmonic reticle ring
  ctx.strokeStyle = `rgba(${r},${g},${b},${(0.50 + pulse * 0.45 + charge * 0.35).toFixed(3)})`;
  ctx.lineWidth = isRetro ? 2.0 : 1.6;
  ctx.beginPath();
  if (isRetro) {
    const s = baseR * 1.15;
    ctx.rect(-s, -s, s * 2, s * 2);
  } else {
    ctx.arc(0, 0, baseR, 0, Math.PI * 2);
  }
  ctx.stroke();

  // Rotating acoustic phase ticks (4 subtle arcs)
  const rot = t * (0.45 + charge * 2.5) + pulse * 0.8;
  ctx.strokeStyle = `rgba(255,255,255,${(0.35 + pulse * 0.48).toFixed(3)})`;
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 4; i++) {
    const a0 = rot + i * (Math.PI * 0.5) - 0.16;
    ctx.beginPath();
    ctx.arc(0, 0, baseR + 7 * scale, a0, a0 + 0.32);
    ctx.stroke();
  }

  // Center luminous core dot
  ctx.fillStyle = `rgba(255,255,255,${(0.78 + pulse * 0.22).toFixed(3)})`;
  ctx.beginPath();
  ctx.arc(0, 0, (4.2 + pulse * 3.4) * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export async function createSfxgenEffect(gl, { canvas, params, audio } = {}) {
  const isShortTour = params?.get("short") === "1";

  // Build real-time WebGL2 3D renderer for the 3 Blender-sculpted rooms & 8 hero props!
  const renderer3d = await createFoleyRenderer3D(gl);

  // Transparent 2D FX & telemetry overlay canvas at z-index -1 (above WebGL2 #c at -2, behind HUD/footer/card!)
  const ov = document.createElement("canvas");
  ov.className = "sfx-stage-canvas";
  ov.setAttribute("aria-label", "Interactive 3D Foley Sandbox overlay");
  Object.assign(ov.style, {
    position: "fixed",
    inset: "0",
    width: "100%",
    height: "100%",
    zIndex: "-1",
    display: "none",
    pointerEvents: "none",
  });
  document.querySelector("main")?.insertBefore(ov, canvas.nextSibling);
  const ctx2d = ov.getContext("2d");

  // Clean floating stage HUD (Top Mode Switch, Right Room Dock, Bottom Magnetic Sound Dissector)
  const hudEl = document.createElement("div");
  hudEl.className = "sfx-hud";
  hudEl.hidden = true;
  document.querySelector("main")?.appendChild(hudEl);

  // Unlock overlay
  const unlockEl = document.createElement("div");
  unlockEl.className = "sfx-unlock";
  unlockEl.hidden = true;
  document.body.appendChild(unlockEl);

  // Core state
  let visible = false;
  let visibleSinceMs = 0;
  let catIdx = 3; // Default: Fireball Explosion
  let mode = "layers"; // "retro" | "layers"
  let preset = clonePreset(catIdx);
  let lang = document.documentElement.lang === "pl" ? "pl" : "en";
  let tuneOpen = false;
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

  // Living Stage animation & gesture state
  const particles = [];
  const ripples = [];
  const echoes = [];
  const gestureTrail = [];
  let retroPulse = 0;
  let layersPulse = 0;
  let retroWaveAge = -1;
  let layersWaveAge = -1;
  let lastWaveEnergy = 0.45;
  let lastProjPos = { x: cssW * 0.65, y: cssH * 0.40 };
  let camParallaxX = 0;
  let camParallaxY = 0;
  let targetParallaxX = 0;
  let targetParallaxY = 0;
  let lastWanderInfo = "";
  let slotFlashes = { transient: 0, body: 0, tail: 0 };
  let activeCaption = "";
  let activeCaptionTimer = 0;
  let lastSplitRef = { enabled: false, pos: 0.5 };

  // Playhead animation state across the Magnetic Sound Dissector
  let playheadActive = false;
  let playheadElapsedMs = 0;
  let playheadTotalMs = 520;
  let scheduledFlashes = []; // { ms, slot }

  // Interactive gesture state (Hold-to-Charge, Swipe-to-Slash, Drag-in-Space, Rapid Combo)
  let ptrDown = false;
  let ptrId = null;
  let ptrStartX = 0;
  let ptrStartY = 0;
  let ptrLastX = 0;
  let ptrLastY = 0;
  let ptrDownTime = 0;
  let ptrMaxSpeed = 0;
  let ptrMovedDist = 0;
  let chargeActive = false;
  let chargeVal = 0;
  let comboCount = 0;
  let comboTimer = 0;
  let lastComboCents = 0;

  // ?short=1 automated 15-second vertical Short tour
  let tourActive = false;
  let tourT = 0;
  let tourNextCueIdx = 0;
  const TOUR_CUES = [
    { t: 0.15, action: "retro",   cat: 3, en: "8-bit synth — cheap & instant", pl: "synteza — tanio i od razu" },
    { t: 1.70, action: "layers",  cat: 3, en: "3 acoustic layers + real cave", pl: "trzy warstwy + pogłos jaskini" },
    { t: 3.60, action: "explode", cat: 3, en: "Pull layers apart in time…",    pl: "Rozsuń warstwy w czasie…" },
    { t: 5.80, action: "glue",    cat: 3, en: "Snap them together → KABOOM!",  pl: "Złóż razem → KABOOM!" },
    { t: 7.70, action: "breed",   cat: 3, en: "Crossbreed 1,728 hybrid recipes", pl: "Krzyżuj 1 728 hybrydowych dźwięków" },
    { t: 9.80, action: "splitL",  cat: 4, en: "cheap vs good",                 pl: "tani vs dobry" },
    { t: 11.40, action: "splitR", cat: 4, en: "cheap vs good",                 pl: "tani vs dobry" },
    { t: 13.00, action: "splitL", cat: 3, en: "cheap vs good",                 pl: "tani vs dobry" },
    { t: 14.20, action: "splitR", cat: 3, en: "cheap vs good",                 pl: "tani vs dobry" },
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
      // Lazily preload all 24 layers in background so 512-combo crossbreeding is 100% instant!
      layersEngine.preloadAllCategories().then(() => updateDissectorWaveforms()).catch(() => {});
    });

    audioReady = true;
    updateUnlockUi();
    return true;
  }

  let cachedBoundsKey = "";
  let cachedBounds = { x0: 0, w: Math.max(260, cssW) };
  let phElCache = null;
  let phRailLeft = 0;
  let phRailW = 0;

  function getStageBounds(force = false) {
    const cardEl = document.getElementById("card");
    const collapsed = !cardEl || cardEl.classList.contains("is-collapsed") || document.body.classList.contains("no-hud") || cssW < 780;
    const key = `${cssW}x${cssH}|${collapsed ? 1 : 0}`;
    if (!force && key === cachedBoundsKey) return cachedBounds;
    cachedBoundsKey = key;
    const cardRight = collapsed
      ? 0
      : Math.min(cssW * 0.42, cardEl.getBoundingClientRect().right + 12);
    cachedBounds = { x0: cardRight, w: Math.max(260, cssW - cardRight) };
    return cachedBounds;
  }

  // Maps spatial (pan, distance) -> stage (px, py) for the physical hero prop
  function getPropAnchor(stageX0, stageW) {
    const isMobile = cssW <= 780;
    const baseCx = stageX0 + stageW * 0.5;
    const baseCy = isMobile ? cssH * 0.33 : cssH * 0.38;
    const panSpan = Math.min(stageW * 0.30, isMobile ? 105 : 185);
    const distSpan = isMobile ? 48 : 74;
    const px = baseCx + (preset.layers.pan || 0) * panSpan;
    const py = baseCy - ((preset.layers.distance ?? 0.18) - 0.18) * distSpan;
    return { px, py, baseCx, baseCy, panSpan, distSpan };
  }

  function screenToSpatial(clientX, clientY) {
    const { x0, w } = getStageBounds();
    const { baseCx, baseCy, panSpan, distSpan } = getPropAnchor(x0, w);
    const pan = clamp((clientX - baseCx) / Math.max(60, panSpan), -0.82, 0.82);
    const distance = clamp(0.18 - (clientY - baseCy) / Math.max(60, distSpan), 0.0, 0.92);
    return { pan, distance };
  }

  function spawnAcousticReflections(cx, cy, accentHex, irId, energy) {
    const count = irId === "synth_cave" ? 5 : (irId === "synth_hall" ? 3 : 2);
    const baseDur = irId === "synth_cave" ? 1.45 : (irId === "synth_hall" ? 1.05 : 0.45);
    for (let k = 0; k < count; k++) {
      const delay = k * (irId === "synth_cave" ? 0.19 : (irId === "synth_hall" ? 0.14 : 0.07));
      const maxR = Math.min(cssW, cssH) * (0.28 + k * 0.09 + energy * 0.08);
      echoes.push({
        x: cx,
        y: cy,
        t: -delay,
        dur: baseDur,
        startR: 32,
        endR: maxR,
        a0: irId === "synth_hall" ? Math.PI * 1.05 : 0,
        a1: irId === "synth_hall" ? Math.PI * 1.95 : Math.PI * 2,
        color: accentHex,
        strength: (0.48 / (1 + k * 0.45)) * (0.7 + energy * 0.45),
        lw: k === 0 ? 2.0 : 1.3,
        dashed: k > 0,
      });
    }
  }

  function spawnBurst(cx, cy, accentHex, isLayers, energy = 0.4) {
    const [r, g, b] = hexToRgb(accentHex);
    const count = isLayers ? Math.round(30 + energy * 38) : Math.round(14 + energy * 12);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (isLayers ? (85 + Math.random() * 260) : (60 + Math.random() * 180)) * (0.8 + energy * 0.55);
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - (isLayers ? 38 : 0),
        life: 0,
        maxLife: isLayers ? (0.45 + Math.random() * 0.55) : (0.28 + Math.random() * 0.25),
        size: (isLayers ? (2.2 + Math.random() * 4.6) : (5.5 + Math.random() * 4)) * (0.85 + energy * 0.4),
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
      dur: isLayers ? (0.72 + energy * 0.25) : 0.42,
      maxR: Math.min(cssW, cssH) * (isLayers ? (0.28 + energy * 0.16) : 0.20),
      color: isLayers ? accentHex : "#fbbf24",
      pixel: !isLayers,
    });
    if (isLayers) spawnAcousticReflections(cx, cy, accentHex, preset.layers.ir, energy);
  }

  function bumpCombo() {
    if (comboTimer > 0) comboCount = Math.min(8, comboCount + 1);
    else comboCount = 1;
    comboTimer = 1.15;
    lastComboCents = COMBO_CENTS[Math.min(comboCount, COMBO_CENTS.length - 1)] || 0;
    return lastComboCents;
  }

  function triggerRetro(originX = null, originY = null, energy = 0.4, useCombo = false) {
    ensureAudioGraph();
    const bonusCents = useCombo ? bumpCombo() : 0;
    const p = bonusCents > 0
      ? { ...preset.retro, pitch: clamp(preset.retro.pitch * Math.pow(2, bonusCents / 1200), 60, 2200) }
      : (energy > 0.6 ? { ...preset.retro, punch: clamp(preset.retro.punch + 0.25, 0, 1), length: clamp(preset.retro.length * 1.15, 0.08, 0.95) } : preset.retro);
    if (actx && retroBus) playRetroSfx(actx, retroBus, p);
    retroPulse = Math.min(1.25, 0.85 + energy * 0.4);
    retroWaveAge = 0.0;
    lastWaveEnergy = energy;
    const { x0, w } = getStageBounds();
    const sx = cssW * lastSplitRef.pos;
    const bx = originX ?? (lastSplitRef.enabled ? x0 + Math.max(60, (sx - x0) * 0.5) : lastProjPos.x);
    const by = originY ?? (lastSplitRef.enabled ? cssH * 0.40 : lastProjPos.y);
    spawnBurst(bx, by, "#fbbf24", false, energy);
  }

  async function triggerLayers(originX = null, originY = null, soloSlot = null, gesture = {}) {
    ensureAudioGraph();
    const cat = SFX_CATEGORIES[catIdx];
    const energy = gesture.energy ?? 0.35;
    const bonusCents = gesture.useCombo ? bumpCombo() : (gesture.pitchBonusCents || 0);
    layersPulse = soloSlot ? 0.65 : Math.min(1.3, 0.82 + energy * 0.48);
    if (!soloSlot) {
      layersWaveAge = 0.0;
      lastWaveEnergy = energy;
    }

    const { x0, w } = getStageBounds();
    const sx = cssW * lastSplitRef.pos;
    const bx = originX ?? (lastSplitRef.enabled ? sx + Math.max(60, (cssW - sx) * 0.5) : lastProjPos.x);
    const by = originY ?? (lastSplitRef.enabled ? cssH * 0.40 : lastProjPos.y);
    spawnBurst(bx, by, cat.accent, true, energy);

    if (layersEngine && actx) {
      const gArg = {
        energy,
        pan: gesture.pan ?? preset.layers.pan ?? 0,
        distance: gesture.distance ?? preset.layers.distance ?? 0.18,
        pitchBonusCents: bonusCents,
      };
      const res = soloSlot
        ? await layersEngine.playSingleSlot(cat.id, soloSlot, preset.layers, gArg)
        : await layersEngine.playCategory(cat.id, preset.layers, gArg);

      // Kick off live Magnetic Sound Dissector playhead beam + scheduled per-slot flashes!
      scheduledFlashes = [];
      for (const p of res.played) {
        const ms = Math.round((p.startOffset || 0) * 1000);
        if (ms <= 12) slotFlashes[p.slot] = 1.0;
        else scheduledFlashes.push({ ms, slot: p.slot });
      }
      playheadActive = true;
      playheadElapsedMs = 0;
      playheadTotalMs = Math.max(TIMELINE_SPAN_MS, Math.round((res.totalDuration || 0.45) * 1000));

      if (res.played.length) {
        const p0 = res.played[0];
        const sc = p0.cents >= 0 ? "+" : "";
        const sd = p0.db >= 0 ? "+" : "";
        lastWanderInfo = `${sc}${p0.cents}¢ · ${sd}${p0.db} dB`;
      }
      updateDissectorWaveforms();
    }
  }

  function triggerCurrent(originX = null, originY = null, gesture = {}) {
    if (mode === "retro") triggerRetro(originX, originY, gesture.energy ?? 0.4, !!gesture.useCombo);
    else triggerLayers(originX, originY, null, gesture);
  }

  function syncUrlSafe() {
    try { window.FXLAB?.syncUrl?.(); } catch {}
  }

  // ---- Minimalist Studio Styles & Floating Stage HUD + Magnetic Sound Dissector ----
  let tuneWrap = null;
  let tuneBtn = null;
  let tuneBody = null;
  let modePills = {};
  let roomPills = {};
  let laneEls = {};
  let langBound = false;

  function ensureStyles() {
    if (document.getElementById("sfxgenStyleV11")) return;
    const st = document.createElement("style");
    st.id = "sfxgenStyleV11";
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
        padding:7px 14px;border:0;border-radius:8px;cursor:pointer;min-height:0;
        font:800 11.5px/1 var(--sans);letter-spacing:.03em;
        background:transparent;color:rgba(226,232,240,.72);transition:all .14s;
        white-space:nowrap;
      }
      .sfx-seg:hover{color:#fff}
      .sfx-seg.is-on{background:#34d399;color:#0a101d;box-shadow:0 2px 10px rgba(52,211,153,.35)}
      .sfx-seg.is-retro.is-on{background:#fbbf24;color:#111;box-shadow:0 2px 10px rgba(251,191,36,.35)}
      .sfx-seg.is-split.is-on{background:#38bdf8;color:#08111f;box-shadow:0 2px 10px rgba(56,189,248,.35)}

      /* Right-side compact 6-World Acoustic Space selector (3 Indoor + 3 Outdoor/Urban!) */
      .sfx-room-dock{
        position:fixed;right:14px;top:45%;transform:translateY(-50%);
        pointer-events:auto;display:flex;flex-direction:column;gap:3px;padding:4px;
        background:rgba(12,15,28,.86);backdrop-filter:blur(8px);
        border:1.5px solid rgba(255,243,220,.16);border-radius:14px;
        box-shadow:0 8px 24px rgba(0,0,0,.45);
      }
      .sfx-room-dock[hidden]{display:none!important}
      .sfx-room-lbl{font:800 8px/1 var(--mono);text-transform:uppercase;letter-spacing:.12em;color:rgba(203,213,225,.6);text-align:center;padding:2px 0}
      .sfx-room-btn{
        display:flex;flex-direction:column;align-items:center;gap:2px;min-height:0;
        padding:5px 7px;min-width:54px;border:1px solid rgba(255,255,255,.08);border-radius:9px;
        background:rgba(30,34,56,.65);color:#cbd5e1;cursor:pointer;
        font:700 9.5px/1 var(--sans);transition:all .14s;
      }
      .sfx-room-btn span.ico{font-size:13px;line-height:1}
      .sfx-room-btn:hover{background:rgba(56,64,102,.8);color:#fff}
      .sfx-room-btn.is-on{background:rgba(52,211,153,.20);border-color:#34d399;color:#a7f3d0;box-shadow:0 0 14px rgba(52,211,153,.24)}

      /* Bottom Magnetic Sound Dissector (Timeline + Explode/Glue + 512-Combo Crossbreeder) */
      .sfx-dissector{
        position:fixed;bottom:82px;left:50%;transform:translateX(-50%);
        width:min(452px,calc(100vw - 24px));
        pointer-events:auto;display:flex;flex-direction:column;gap:4px;
        padding:8px 10px 8px;
        background:rgba(12,16,30,.90);backdrop-filter:blur(10px);
        border:1.5px solid rgba(255,243,220,.17);border-radius:14px;
        box-shadow:0 12px 34px rgba(0,0,0,.52);
        user-select:none;
      }
      .sfx-dissector[hidden]{display:none!important}
      .sfx-dis-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:3px;border-bottom:1px solid rgba(255,243,220,.10)}
      .sfx-dis-recipe{display:flex;align-items:center;gap:6px;min-width:0}
      .sfx-dis-name{font:800 10.5px/1 var(--mono);letter-spacing:.04em;color:#e2e8f0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-transform:uppercase}
      .sfx-dis-name.is-hybrid{color:#5eead4}
      .sfx-dis-reset{
        border:0;background:rgba(255,255,255,.10);color:#cbd5e1;border-radius:6px;
        padding:2px 6px;font:700 10px/1 var(--sans);cursor:pointer;min-height:0;
      }
      .sfx-dis-reset:hover{background:rgba(255,255,255,.22);color:#fff}
      .sfx-dis-actions{display:flex;align-items:center;gap:5px;flex:none}
      .sfx-chip-btn{
        padding:4px 9px;border-radius:7px;border:1px solid rgba(255,243,220,.18);min-height:0;
        background:rgba(36,39,66,.85);color:#e2e8f0;cursor:pointer;
        font:800 10px/1 var(--sans);letter-spacing:.02em;white-space:nowrap;transition:all .14s;
      }
      .sfx-chip-btn:hover{border-color:#38bdf8;color:#fff;background:rgba(52,58,96,.95)}
      .sfx-chip-btn.is-explode{background:rgba(251,191,36,.20);border-color:#fbbf24;color:#fde68a}
      .sfx-chip-btn.is-breed{background:rgba(52,211,153,.14);border-color:rgba(52,211,153,.45);color:#a7f3d0}

      .sfx-lanes-wrap{position:relative;display:flex;flex-direction:column;gap:4px}
      .sfx-playhead{
        position:absolute;top:0;bottom:0;left:0;width:2px;pointer-events:none;z-index:4;
        background:linear-gradient(180deg,#ffffff,#38bdf8);will-change:transform;
        box-shadow:0 0 10px #38bdf8;opacity:0;transition:opacity .12s;
      }
      .sfx-playhead.is-live{opacity:1}

      .sfx-lane{
        display:grid;grid-template-columns:126px 1fr;align-items:center;gap:8px;
        min-height:30px;border-radius:8px;transition:opacity .15s;
      }
      .sfx-lane.is-off{opacity:.36}
      .sfx-lane.is-drop{outline:1.5px dashed #38bdf8;background:rgba(56,189,248,.10)}

      .sfx-lane-meta{display:flex;align-items:center;gap:6px;min-width:0}
      .sfx-lane-dot{
        width:12px!important;height:12px!important;min-width:12px!important;min-height:12px!important;
        padding:0!important;box-sizing:border-box;border-radius:50%!important;
        border:1.5px solid rgba(255,255,255,.45);background:var(--lane-col,#38bdf8);
        cursor:pointer;flex:none;box-shadow:0 0 7px var(--lane-col,#38bdf8);transition:all .14s;
      }
      .sfx-lane.is-off .sfx-lane-dot{background:transparent!important;box-shadow:none}
      .sfx-lane-txt{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
      .sfx-lane-lbl{font:800 9px/1 var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--lane-col,#38bdf8)}
      .sfx-src-row{display:flex;align-items:center;gap:2px}
      .sfx-src-arr{
        width:15px!important;height:15px!important;min-width:15px!important;min-height:15px!important;
        padding:0!important;border:0;border-radius:4px;background:rgba(255,255,255,.07);
        color:#cbd5e1;font:800 10px/1 var(--sans);cursor:pointer;display:grid;place-items:center;
      }
      .sfx-src-arr:hover{background:rgba(255,255,255,.20);color:#fff}
      .sfx-src-name{
        font:700 10px/1.1 var(--sans);color:#f1f5f9;flex:1;text-align:center;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      }

      /* Timeline rail + draggable waveform capsule */
      .sfx-rail{
        position:relative;height:28px;border-radius:7px;overflow:hidden;
        background:linear-gradient(90deg,rgba(255,255,255,.03) 0%,rgba(255,255,255,.015) 100%);
        border:1px solid rgba(255,255,255,.07);
      }
      .sfx-rail::before,.sfx-rail::after{
        content:"";position:absolute;top:0;bottom:0;width:1px;background:rgba(255,255,255,.05);pointer-events:none;
      }
      .sfx-rail::before{left:33.3%}
      .sfx-rail::after{left:66.6%}
      .sfx-cap{
        position:absolute;top:2px;bottom:2px;left:0;width:44%;min-width:74px;
        border-radius:6px;padding:2px 6px;box-sizing:border-box;
        background:rgba(22,28,50,.92);border:1.5px solid var(--lane-col,#38bdf8);
        display:flex;align-items:center;gap:4px;cursor:grab;
        transition:box-shadow .12s,background .12s;
      }
      .sfx-cap:hover{background:rgba(32,42,74,.96);box-shadow:0 0 12px rgba(56,189,248,.22)}
      .sfx-cap.is-drag{cursor:grabbing;box-shadow:0 0 16px var(--lane-col,#38bdf8)}
      .sfx-cap.is-flash{background:rgba(255,255,255,.22)!important;box-shadow:0 0 18px var(--lane-col,#38bdf8)!important}
      .sfx-cap-wave{width:100%;height:18px;display:block;pointer-events:none}
      .sfx-cap-ms{
        position:absolute;right:4px;top:50%;transform:translateY(-50%);
        font:800 9px/1 ui-monospace,SFMono-Regular,Menlo,monospace!important;
        color:rgba(241,245,249,.92);background:rgba(10,14,26,.82);padding:2px 4px;border-radius:4px;
        pointer-events:none;white-space:nowrap;
      }
      .sfx-dis-foot{
        display:flex;justify-content:space-between;align-items:center;gap:8px;
        font:600 9px/1 ui-monospace,SFMono-Regular,Menlo,monospace!important;
        color:rgba(148,163,184,.68);padding-top:2px;white-space:nowrap;overflow:hidden;
      }

      /* Collapsed Geek Tune Drawer inside #card */
      .sfx-tune-wrap{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,243,220,.12);display:flex;flex-direction:column;gap:6px}
      .sfx-tune-bar{display:flex;align-items:center;gap:6px}
      .sfx-tune-btn{
        padding:5px 10px;font:700 11px/1 var(--sans);background:#252136;color:#d8c8ae;min-height:0;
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
        .sfx-room-dock{top:96px;left:8px;right:auto;transform:none;flex-direction:row;padding:3px;gap:2px;max-width:calc(100vw - 98px);overflow-x:auto}
        .sfx-room-lbl{display:none}
        .sfx-room-btn{min-width:42px;padding:4px 5px;font-size:8.5px}
        .sfx-dissector{width:calc(100vw - 16px);padding:7px 8px;gap:4px}
        .sfx-lane{grid-template-columns:108px 1fr;gap:6px;min-height:26px}
        .sfx-rail{height:24px}
        .sfx-cap-wave{height:14px}
        .sfx-dis-foot{display:none}
      }
    `;
    document.head.appendChild(st);
  }

  function buildHudAndDrawer() {
    if (tuneWrap) return;
    ensureStyles();

    // 1. Minimalist Floating Stage HUD + Magnetic Sound Dissector
    hudEl.innerHTML = `
      <div class="sfx-top-bar" id="sfxTopBar">
        <button type="button" class="sfx-seg is-retro" data-mode="retro"></button>
        <button type="button" class="sfx-seg" data-mode="layers"></button>
        <button type="button" class="sfx-seg is-split" data-mode="split"></button>
      </div>
      <div class="sfx-room-dock" id="sfxRoomDock">
        <div class="sfx-room-lbl" id="sfxRoomLbl">SPACE</div>
      </div>
      <div class="sfx-dissector" id="sfxDissector">
        <div class="sfx-dis-head">
          <div class="sfx-dis-recipe">
            <span class="sfx-dis-name" id="sfxRecipeName"></span>
            <button type="button" class="sfx-dis-reset" id="sfxRecipeReset" hidden>↺</button>
          </div>
          <div class="sfx-dis-actions">
            <button type="button" class="sfx-chip-btn" id="sfxExplodeBtn"></button>
            <button type="button" class="sfx-chip-btn is-breed" id="sfxBreedBtn"></button>
          </div>
        </div>
        <div class="sfx-lanes-wrap" id="sfxLanesWrap">
          <div class="sfx-playhead" id="sfxPlayhead"></div>
        </div>
        <div class="sfx-dis-foot" id="sfxDisFoot">
          <span id="sfxDisHint"></span>
          <span>0ms · 150ms · 300ms</span>
        </div>
      </div>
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

    // Right-side 6 Acoustic World Buttons (Studio / Hall / Cave / Glade / Canyon / City!)
    const roomDock = hudEl.querySelector("#sfxRoomDock");
    const roomIcons = {
      synth_small_room: "🪵",
      synth_hall: "🏛️",
      synth_cave: "🪨",
      synth_open_field: "🌲",
      synth_canyon: "🏜️",
      synth_city: "🏙️",
    };
    for (const ir of IR_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sfx-room-btn";
      b.dataset.ir = ir.id;
      b.innerHTML = `<span class="ico">${roomIcons[ir.id]}</span><span class="lbl"></span>`;
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        preset.layers.ir = ir.id;
        renderer3d.preloadWorld?.(ir.id);
        if ((preset.layers.reverb || 0) < 0.42) preset.layers.reverb = 0.50;
        // Clear stale acoustic wave so switching spaces is crisp & silent (never auto-plays unexpectedly!)
        layersWaveAge = -1;
        retroWaveAge = -1;
        layersPulse = 0;
        syncUrlSafe();
        syncAllUi();
        if (layersEngine) layersEngine.loadIr(ir.id);
      });
      roomDock.appendChild(b);
      roomPills[ir.id] = b;
    }

    // Dissector header controls: Explode/Glue, Crossbreed, Reset recipe
    hudEl.querySelector("#sfxExplodeBtn").addEventListener("click", () => {
      const exploded = isExplodedOffsets(preset.layers);
      preset.layers.slotOffsetMs = exploded
        ? { ...DEFAULT_SLOT_OFFSETS_MS }
        : { ...EXPLODED_SLOT_OFFSETS_MS };
      syncUrlSafe();
      syncAllUi();
      triggerLayers();
    });
    hudEl.querySelector("#sfxBreedBtn").addEventListener("click", async () => {
      ensureAudioGraph();
      preset.layers = crossbreedLayers(preset.layers);
      if (layersEngine) await layersEngine.loadIr(preset.layers.ir);
      syncUrlSafe();
      syncAllUi();
      triggerLayers();
    });
    hudEl.querySelector("#sfxRecipeReset").addEventListener("click", () => {
      const cid = SFX_CATEGORIES[catIdx].id;
      preset.layers.slotSource = { transient: cid, body: cid, tail: cid };
      preset.layers.slotOffsetMs = { ...DEFAULT_SLOT_OFFSETS_MS };
      preset.layers.pan = 0;
      preset.layers.distance = 0.18;
      syncUrlSafe();
      syncAllUi();
      triggerLayers();
    });

    // 3 Magnetic Timeline Tracks (1. ATTACK / 2. BODY / 3. TAIL)
    const lanesWrap = hudEl.querySelector("#sfxLanesWrap");
    const laneDefs = [
      { key: "transient", col: "#38bdf8" },
      { key: "body",      col: "#34d399" },
      { key: "tail",      col: "#c084fc" },
    ];
    for (const ld of laneDefs) {
      const lane = document.createElement("div");
      lane.className = "sfx-lane";
      lane.style.setProperty("--lane-col", ld.col);
      lane.innerHTML = `
        <div class="sfx-lane-meta">
          <button type="button" class="sfx-lane-dot" aria-label="Toggle layer"></button>
          <div class="sfx-lane-txt">
            <div class="sfx-lane-lbl"></div>
            <div class="sfx-src-row">
              <button type="button" class="sfx-src-arr" data-dir="-1" aria-label="Previous source">‹</button>
              <span class="sfx-src-name"></span>
              <button type="button" class="sfx-src-arr" data-dir="1" aria-label="Next source">›</button>
            </div>
          </div>
        </div>
        <div class="sfx-rail">
          <div class="sfx-cap">
            <canvas class="sfx-cap-wave" width="140" height="18"></canvas>
            <span class="sfx-cap-ms">0ms</span>
          </div>
        </div>
      `;

      // Mute dot toggle
      lane.querySelector(".sfx-lane-dot").addEventListener("click", (e) => {
        e.stopPropagation();
        preset.layers.slotMuted[ld.key] = !preset.layers.slotMuted[ld.key];
        syncAllUi();
        triggerLayers();
      });

      // Cycle layer source across all 8 sound categories (512-combo Crossbreeder!)
      lane.querySelectorAll(".sfx-src-arr").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          ensureAudioGraph();
          const dir = parseInt(btn.dataset.dir, 10) || 1;
          const curSrc = preset.layers.slotSource[ld.key] || SFX_CATEGORIES[catIdx].id;
          const curI = Math.max(0, SFX_CATEGORIES.findIndex(c => c.id === curSrc));
          const nextCat = SFX_CATEGORIES[(curI + dir + SFX_CATEGORIES.length) % SFX_CATEGORIES.length];
          preset.layers.slotSource[ld.key] = nextCat.id;
          if (layersEngine) await layersEngine.preloadCategory(nextCat.id);
          syncUrlSafe();
          syncAllUi();
          triggerLayers();
        });
      });

      // Draggable waveform capsule on the magnetic timeline rail (click = solo, drag = scrub ms offset!)
      const rail = lane.querySelector(".sfx-rail");
      const cap = lane.querySelector(".sfx-cap");
      const msBadge = lane.querySelector(".sfx-cap-ms");
      let capDrag = false;
      let capStartX = 0;
      let capStartMs = 0;
      let capDragged = false;

      cap.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        capDrag = true;
        capDragged = false;
        capStartX = e.clientX;
        capStartMs = preset.layers.slotOffsetMs[ld.key] ?? 0;
        cap.classList.add("is-drag");
        cap.setPointerCapture?.(e.pointerId);
      });
      cap.addEventListener("pointermove", (e) => {
        if (!capDrag) return;
        const dx = e.clientX - capStartX;
        if (Math.abs(dx) > 4) capDragged = true;
        if (!capDragged) return;
        const railW = Math.max(80, rail.clientWidth - cap.clientWidth);
        const deltaMs = (dx / railW) * 340;
        let nextMs = Math.round(clamp(capStartMs + deltaMs, 0, 340));
        // Gentle magnetic snap near 0 ms
        if (nextMs < 8) nextMs = 0;
        preset.layers.slotOffsetMs[ld.key] = nextMs;
        positionCap(ld.key);
      });
      const finishCap = () => {
        if (!capDrag) return;
        capDrag = false;
        cap.classList.remove("is-drag");
        if (capDragged) {
          syncUrlSafe();
          syncAllUi();
          triggerLayers();
        } else {
          // Clean click = Solo audition this exact layer!
          if (preset.layers.slotMuted[ld.key]) {
            preset.layers.slotMuted[ld.key] = false;
            syncAllUi();
          }
          triggerLayers(null, null, ld.key);
        }
      };
      cap.addEventListener("pointerup", finishCap);
      cap.addEventListener("pointercancel", finishCap);

      // Local audio file drag-and-drop onto lane
      lane.addEventListener("dragover", (e) => { e.preventDefault(); lane.classList.add("is-drop"); });
      lane.addEventListener("dragleave", () => lane.classList.remove("is-drop"));
      lane.addEventListener("drop", async (e) => {
        e.preventDefault();
        lane.classList.remove("is-drop");
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        ensureAudioGraph();
        if (layersEngine) {
          try {
            await layersEngine.setUserFile(SFX_CATEGORIES[catIdx].id, ld.key, file);
            syncAllUi();
            triggerLayers(null, null, ld.key);
          } catch {}
        }
      });

      lanesWrap.appendChild(lane);
      laneEls[ld.key] = {
        lane,
        rail,
        cap,
        msBadge,
        col: ld.col,
        lblEl: lane.querySelector(".sfx-lane-lbl"),
        srcNameEl: lane.querySelector(".sfx-src-name"),
        waveCanvas: lane.querySelector(".sfx-cap-wave"),
      };
    }

    // 2. Clean Collapsed "Tune Sound ▾" Drawer inside #card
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

  function positionCap(slotKey) {
    const obj = laneEls[slotKey];
    if (!obj) return;
    const ms = Math.max(0, Math.min(340, preset.layers.slotOffsetMs?.[slotKey] ?? 0));
    const pct = (ms / 340) * 55; // Keeps capsule cleanly inside rail (width = 44%)
    obj.cap.style.left = `${pct.toFixed(1)}%`;
    obj.msBadge.textContent = ms === 0 ? "0ms" : `+${ms}ms`;
  }

  function updateDissectorWaveforms() {
    const catId = SFX_CATEGORIES[catIdx].id;
    for (const [key, obj] of Object.entries(laneEls)) {
      const c = obj.waveCanvas;
      const g = c.getContext("2d");
      g.clearRect(0, 0, c.width, c.height);
      const srcCat = preset.layers.slotSource?.[key] || catId;
      const peaks = layersEngine?.getSlotPeaks(catId, key, 34, srcCat);
      const bars = 34;
      const bw = c.width / bars;
      const mid = c.height * 0.5;
      g.fillStyle = obj.col;
      for (let i = 0; i < bars; i++) {
        const fallback = key === "transient"
          ? Math.exp(-i * 0.22)
          : (key === "body" ? Math.sin((i / bars) * Math.PI) * 0.92 : Math.pow(1 - i / bars, 1.35) * 0.88);
        const v = peaks ? Math.max(0.10, peaks[i]) : Math.max(0.10, fallback);
        const h = v * (c.height - 2);
        g.globalAlpha = 0.45 + v * 0.55;
        g.fillRect(i * bw + 0.5, mid - h * 0.5, Math.max(1.8, bw - 1.5), h);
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
    if (mode === "retro") {
      for (const w of WAVES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "sfx-tune-btn" + (preset.retro.wave === w.id ? " is-on" : "");
        b.textContent = pl ? w.pl : w.en;
        b.addEventListener("click", () => {
          preset.retro.wave = w.id;
          syncUrlSafe();
          syncAllUi();
          triggerRetro();
        });
        waveRow.appendChild(b);
      }
    }

    const defs = mode === "retro" ? RETRO_SLIDERS : LAYER_SLIDERS;
    const target = mode === "retro" ? preset.retro : preset.layers;
    grid.innerHTML = "";
    tipEl.textContent = pl ? "Najedź na suwak, żeby zobaczyć podpowiedź." : "Hover any slider for a plain-English tip.";

    for (const d of defs) {
      const wrap = document.createElement("div");
      wrap.className = "sfx-srow";
      const val = target[d.key];
      const fmt = (v) => {
        if (d.unit === "Hz") return `${Math.round(v)} Hz`;
        if (d.unit === "%") return `${v > 0 ? "+" : ""}${Math.round(v)}%`;
        if (d.unit === "s") return `${Number(v).toFixed(2)}s`;
        if (d.unit === "¢") return `${Math.round(v)}¢`;
        if (d.unit === "dB") return `${v > 0 ? "+" : ""}${Number(v).toFixed(1)} dB`;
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
    const dis = hudEl.querySelector("#sfxDissector");
    if (topBar) topBar.style.left = `${Math.round(cx)}px`;
    if (dis) {
      if (cssW <= 780) {
        dis.style.left = `${Math.round(cssW * 0.5)}px`;
        const cardEl = document.getElementById("card");
        const cardTop = cardEl ? cardEl.getBoundingClientRect().top : (cssH - 170);
        const padBottom = Math.max(122, Math.round(cssH - cardTop + 8));
        dis.style.bottom = `${padBottom}px`;
      } else {
        const disW = dis.offsetWidth || 476;
        const askEl = document.querySelector(".ask");
        const askRect = (askEl && !askEl.hidden) ? askEl.getBoundingClientRect() : null;
        const rightClear = (askRect && askRect.width > 40) ? (askRect.left - 16) : (cssW - 24);
        const availW = rightClear - (x0 + 16);
        if (availW >= disW) {
          const disCx = clamp(cx, x0 + 16 + disW * 0.5, rightClear - disW * 0.5);
          dis.style.left = `${Math.round(disCx)}px`;
          dis.style.bottom = "82px";
        } else {
          dis.style.left = `${Math.round(cx)}px`;
          dis.style.bottom = "148px";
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
    const dissector = hudEl.querySelector("#sfxDissector");
    roomDock.hidden = !showLayersUi;
    dissector.hidden = !showLayersUi || splitOn;
    hudEl.querySelector("#sfxRoomLbl").textContent = pl ? "POKÓJ" : "SPACE";

    for (const ir of IR_PRESETS) {
      const b = roomPills[ir.id];
      b.querySelector(".lbl").textContent = pl ? ir.pl : ir.en;
      b.classList.toggle("is-on", preset.layers.ir === ir.id);
    }

    // Dissector header: Recipe title + Explode/Glue + Crossbreed
    const cat = SFX_CATEGORIES[catIdx];
    const hybrid = isCrossbred(preset.layers, cat.id);
    const exploded = isExplodedOffsets(preset.layers);
    const recipeEl = hudEl.querySelector("#sfxRecipeName");
    const resetEl = hudEl.querySelector("#sfxRecipeReset");
    const catName = (id) => {
      const c = SFX_CATEGORIES.find(x => x.id === id) || cat;
      return pl ? c.tabPl : c.tabEn;
    };
    if (hybrid) {
      const s = preset.layers.slotSource;
      recipeEl.textContent = `🧬 ${catName(s.transient)} + ${catName(s.body)} + ${catName(s.tail)}`;
      recipeEl.classList.add("is-hybrid");
    } else {
      recipeEl.textContent = pl
        ? `${cat.tabPl.toUpperCase()} · 3 WARSTWY`
        : `${cat.tabEn.toUpperCase()} · 3 LAYERS`;
      recipeEl.classList.remove("is-hybrid");
    }
    const spatialMoved = Math.abs(preset.layers.pan || 0) > 0.06 || Math.abs((preset.layers.distance ?? 0.18) - 0.18) > 0.08;
    resetEl.hidden = !hybrid && !exploded && !spatialMoved;
    resetEl.title = pl ? "Przywróć przepis bazowy" : "Reset recipe & timing";

    const explodeBtn = hudEl.querySelector("#sfxExplodeBtn");
    explodeBtn.textContent = exploded ? (pl ? "🧲 Złóż razem" : "🧲 Glue Hit") : (pl ? "⫶ Rozsuń warstwy" : "⫶ Explode View");
    explodeBtn.classList.toggle("is-explode", exploded);

    const breedBtn = hudEl.querySelector("#sfxBreedBtn");
    breedBtn.textContent = pl ? "🧬 Krzyżuj" : "🧬 Crossbreed";

    const hintEl = hudEl.querySelector("#sfxDisHint");
    if (hintEl) {
      hintEl.textContent = pl
        ? "Przeciągnij w czasie · klik = solo · ‹ › źródło"
        : "Drag in time · click = solo · ‹ › swap source";
    }

    const slotTitles = {
      transient: pl ? "1. ATAK" : "1. ATTACK",
      body:      pl ? "2. ŚRODEK" : "2. BODY",
      tail:      pl ? "3. OGON" : "3. TAIL",
    };
    for (const [key, obj] of Object.entries(laneEls)) {
      const muted = !!preset.layers.slotMuted[key];
      const srcCat = preset.layers.slotSource?.[key] || cat.id;
      const info = layersEngine?.getSlotInfo(cat.id, key, srcCat);
      const srcLabels = LAYER_LABELS[srcCat] || LAYER_LABELS.explosion;
      obj.lblEl.textContent = slotTitles[key];
      obj.srcNameEl.textContent = info?.custom
        ? info.name
        : (srcCat === cat.id ? (pl ? srcLabels[key][1] : srcLabels[key][0]) : `${catName(srcCat)}·${pl ? srcLabels[key][1] : srcLabels[key][0]}`);
      obj.lane.classList.toggle("is-off", muted);
      positionCap(key);
    }
    updateDissectorWaveforms();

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
          : (pl ? "🔊 Wejdź na scenę Foley" : "🔊 Enter the Foley Sandbox")}</h3>
        <p>${isShortTour
          ? (pl ? "15-sekundowe porównanie: 8-bit kontra 3 warstwy, rozsuwanie w czasie i krzyżowanie." : "15-second tour: 8-bit synth vs 3 layers, time-exploded anatomy & 1,728 hybrid combos.")
          : (pl ? "Klikaj i ładuj obiekty, przeciągaj je w przestrzeni stereo, rozsuwaj warstwy w czasie i krzyżuj 1 728 kombinacji." : "Tap, hold to charge, swipe, drag in 2D stereo space, pull layers apart in time, and crossbreed 1,728 combos.")}</p>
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

  // ---- Physical Stage Gesture Controller (Tap / Combo / Hold-to-Charge / Swipe-to-Slash / Drag-in-Space) ----
  const IGNORE_SEL = "#card, header, footer, #splitHit, #catalogModal, #siteMenu, .sfx-unlock, .sfx-top-bar, .sfx-room-dock, .sfx-dissector, #askBtn, .ask, button, input, a";

  window.addEventListener("pointerdown", (ev) => {
    if (!visible || !unlockEl.hidden) return;
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    if (ev.target?.closest?.(IGNORE_SEL)) return;

    ensureAudioGraph();
    ptrDown = true;
    ptrId = ev.pointerId;
    ptrStartX = ptrLastX = ev.clientX;
    ptrStartY = ptrLastY = ev.clientY;
    ptrDownTime = performance.now();
    ptrMaxSpeed = 0;
    ptrMovedDist = 0;
    chargeActive = false;
    chargeVal = 0;
    gestureTrail.length = 0;
    gestureTrail.push({ x: ev.clientX, y: ev.clientY, age: 0 });
  });

  window.addEventListener("pointermove", (ev) => {
    if (visible && cssW > 780) {
      const { x0, w } = getStageBounds();
      targetParallaxX = clamp(((ev.clientX - (x0 + w * 0.5)) / Math.max(180, w * 0.5)) * 0.16, -0.18, 0.18);
      targetParallaxY = clamp(((ev.clientY - cssH * 0.45) / Math.max(180, cssH * 0.5)) * -0.10, -0.12, 0.12);
    }
    if (!ptrDown || ev.pointerId !== ptrId) return;
    const dx = ev.clientX - ptrLastX;
    const dy = ev.clientY - ptrLastY;
    const step = Math.hypot(dx, dy);
    ptrMovedDist += step;
    ptrLastX = ev.clientX;
    ptrLastY = ev.clientY;
    const speed = step * 60;
    if (speed > ptrMaxSpeed) ptrMaxSpeed = speed;

    if (ptrMovedDist > 10) {
      gestureTrail.push({ x: ev.clientX, y: ev.clientY, age: 0 });
      if (gestureTrail.length > 26) gestureTrail.shift();
      // Live spatial sculpting in non-split Layers mode!
      if (!lastSplitRef.enabled && mode === "layers") {
        const sp = screenToSpatial(ev.clientX, ev.clientY);
        preset.layers.pan = sp.pan;
        preset.layers.distance = sp.distance;
        if (chargeActive && layersEngine) layersEngine.updateChargeHum(chargeVal, sp.pan);
      }
    }
  });

  function finishPointerGesture(ev) {
    if (!ptrDown || (ev && ev.pointerId !== ptrId)) return;
    ptrDown = false;
    ptrId = null;
    if (chargeActive) layersEngine?.stopChargeHum?.();

    const heldSec = (performance.now() - ptrDownTime) / 1000;
    const endX = ev?.clientX ?? ptrLastX;
    const endY = ev?.clientY ?? ptrLastY;

    if (lastSplitRef.enabled) {
      const splitX = cssW * lastSplitRef.pos;
      const energy = clamp(0.35 + chargeVal * 0.65, 0.35, 1.0);
      if (endX < splitX) triggerRetro(endX, endY, energy, !chargeActive && ptrMovedDist < 14);
      else triggerLayers(endX, endY, null, { energy, pan: 0, distance: 0.15, useCombo: !chargeActive && ptrMovedDist < 14 });
    } else if (mode === "retro") {
      const energy = clamp(0.35 + chargeVal * 0.65 + (ptrMaxSpeed > 500 ? 0.3 : 0), 0.35, 1.0);
      triggerRetro(endX, endY, energy, !chargeActive && ptrMovedDist < 18);
    } else {
      // Layers Living Sandbox: Swipe, Overcharged Release, Spatial Drag, or Rapid Combo Tap!
      const isSwipe = ptrMaxSpeed > 520 && ptrMovedDist > 55;
      const sp = screenToSpatial(endX, endY);
      if (ptrMovedDist > 16) {
        preset.layers.pan = sp.pan;
        preset.layers.distance = sp.distance;
        syncAllUi();
      }
      const energy = chargeActive
        ? clamp(0.55 + chargeVal * 0.45, 0.55, 1.0)
        : (isSwipe ? clamp(0.45 + (ptrMaxSpeed - 520) / 1600, 0.45, 1.0) : 0.35);
      const useCombo = !chargeActive && !isSwipe && ptrMovedDist < 18;
      const { x0, w } = getStageBounds();
      const anchor = getPropAnchor(x0, w);
      triggerLayers(isSwipe ? endX : anchor.px, isSwipe ? endY : anchor.py, null, {
        energy,
        pan: preset.layers.pan,
        distance: preset.layers.distance,
        useCombo,
      });
    }
    chargeActive = false;
    chargeVal = 0;
  }

  window.addEventListener("pointerup", finishPointerGesture);
  window.addEventListener("pointercancel", finishPointerGesture);

  // Double-click open stage resets spatial anchor cleanly back to center
  window.addEventListener("dblclick", (ev) => {
    if (!visible || ev.target?.closest?.(IGNORE_SEL)) return;
    preset.layers.pan = 0;
    preset.layers.distance = 0.18;
    syncAllUi();
  });

  function resizeOverlay(force = false) {
    const nextW = Math.max(1, window.innerWidth);
    const nextH = Math.max(1, window.innerHeight);
    const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const pw = Math.round(nextW * nextDpr);
    const ph = Math.round(nextH * nextDpr);
    const cardEl = document.getElementById("card");
    const collapsed = !cardEl || cardEl.classList.contains("is-collapsed") || document.body.classList.contains("no-hud") || nextW < 780;
    const key = `${nextW}x${nextH}|${collapsed ? 1 : 0}`;
    const changed = force || nextW !== cssW || nextH !== cssH || ov.width !== pw || ov.height !== ph || key !== cachedBoundsKey;
    if (!changed) return;
    cssW = nextW;
    cssH = nextH;
    dpr = nextDpr;
    if (ov.width !== pw || ov.height !== ph) {
      ov.width = pw;
      ov.height = ph;
    }
    getStageBounds(true);
    positionStageHud();
    phRailW = 0; // refresh playhead rail bounds on next sweep
  }

  function renderStage(glW, glH, splitState) {
    resizeOverlay();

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
    const isRetro = mode === "retro";
    const isMobile = cssW <= 780;

    // 1. Render Real-Time 3D Blender Acoustic Room + Sculpted 3D Hero Prop via WebGL2!
    const projOut = renderer3d.render(glW, glH, {
      cssW,
      cssH,
      stageX0,
      stageW,
      splitOn,
      splitPos,
      mode,
      catId: cat.id,
      irId: preset.layers.ir,
      accentHex: cat.accent,
      pan: preset.layers.pan || 0,
      distance: preset.layers.distance ?? 0.18,
      time,
      retroPulse,
      layersPulse,
      charge: chargeVal,
      retroWaveAge,
      layersWaveAge,
      waveEnergy: lastWaveEnergy,
      camYaw: camParallaxX,
      camPitch: camParallaxY,
    });

    if (projOut.screenPos) lastProjPos = projOut.screenPos;

    // 2. Transparent 2D Overlay: subtle waveform ribbon, charge halo, swipe trail, combo badge & sparks!
    ctx2d.save();
    ctx2d.scale(dpr, dpr);
    ctx2d.clearRect(0, 0, cssW, cssH);

    if (splitOn) {
      const sx = cssW * splitPos;
      const leftVisW = Math.max(120, sx - stageX0);
      const rightVisW = Math.max(120, cssW - sx);
      const leftCx = stageX0 + leftVisW * 0.5;
      const rightCx = sx + rightVisW * 0.5;
      const waveY = cssH * 0.72;

      drawSubtleWaveRibbon(ctx2d, leftCx, waveY, Math.min(leftVisW - 36, 280), 36, retroWaveBuf, retroHoldWave, retroHoldAlpha, "#fbbf24", true);
      drawSubtleWaveRibbon(ctx2d, rightCx, waveY, Math.min(rightVisW - 36, 280), 42, layersWaveBuf, layersHoldWave, layersHoldAlpha, cat.accent, false);

      ctx2d.textAlign = "center";
      ctx2d.font = "800 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      const lblL = pl ? "8-BIT · TANI UKŁAD" : "8-BIT · CHEAP SYNTH";
      const lblR = pl ? "3 WARSTWY + POKÓJ 3D" : "3 LAYERS + 3D ROOM";
      ctx2d.fillStyle = "rgba(0,0,0,0.72)";
      ctx2d.fillText(lblL, leftCx + 1, cssH * 0.19 + 1.5);
      ctx2d.fillText(lblR, rightCx + 1, cssH * 0.19 + 1.5);
      ctx2d.fillStyle = "#fbbf24";
      ctx2d.fillText(lblL, leftCx, cssH * 0.19);
      ctx2d.fillStyle = cat.accent;
      ctx2d.fillText(lblR, rightCx, cssH * 0.19);
    } else {
      const baseCx = stageX0 + stageW * 0.5;
      const px = lastProjPos.x;
      const py = lastProjPos.y;
      const waveY = isMobile ? cssH * 0.53 : (isRetro ? cssH * 0.69 : cssH * 0.61);

      drawAcousticResonator(ctx2d, px, py, isMobile ? 0.85 : 1.0, isRetro ? retroPulse : layersPulse, chargeVal, isRetro ? "#fbbf24" : cat.accent, isRetro, time);
      drawChargeAura(ctx2d, px, py, isMobile ? 0.85 : 1.0, chargeVal, isRetro ? "#fbbf24" : cat.accent, time);
      drawSubtleWaveRibbon(
        ctx2d, baseCx, waveY, Math.min(stageW - 60, 410), isRetro ? 36 : 40,
        isRetro ? retroWaveBuf : layersWaveBuf,
        isRetro ? retroHoldWave : layersHoldWave,
        isRetro ? retroHoldAlpha : layersHoldAlpha,
        isRetro ? "#fbbf24" : cat.accent,
        isRetro
      );
      drawComboBadge(ctx2d, px, py - (isMobile ? 74 : 92), comboCount, comboTimer, lastComboCents, isRetro ? "#fbbf24" : cat.accent);

      // Subtle readable gesture prompt & spatial stereo/depth readout (zero-cost crisp shadow)
      const verb = ACTION_VERBS[cat.id] || ACTION_VERBS.explosion;
      const vTxt = pl ? verb.pl : verb.en;
      ctx2d.save();
      ctx2d.textAlign = "center";
      ctx2d.font = "700 11.5px system-ui, -apple-system, sans-serif";
      ctx2d.fillStyle = "rgba(0, 0, 0, 0.78)";
      ctx2d.fillText(vTxt, baseCx + 1, waveY - 25);
      ctx2d.fillStyle = "rgba(241, 245, 249, 0.92)";
      ctx2d.fillText(vTxt, baseCx, waveY - 26);

      const moved = !isRetro && (Math.abs(preset.layers.pan || 0) > 0.06 || Math.abs((preset.layers.distance ?? 0.18) - 0.18) > 0.08);
      if (moved) {
        const pan = preset.layers.pan || 0;
        const panStr = Math.abs(pan) < 0.05 ? "CENTER" : (pan < 0 ? `L ${Math.round(-pan * 100)}%` : `R ${Math.round(pan * 100)}%`);
        const distM = (1.2 + (preset.layers.distance ?? 0.18) * 14.8).toFixed(1);
        ctx2d.font = "800 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx2d.fillStyle = cat.accent;
        ctx2d.fillText(`STEREO ${panStr} · DEPTH ${distM}m`, px, py + 76);
      } else if (!isRetro && lastWanderInfo) {
        ctx2d.font = "700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx2d.fillStyle = "rgba(203, 213, 225, 0.80)";
        ctx2d.fillText(lastWanderInfo, baseCx, waveY + 22);
      }
      ctx2d.restore();
    }

    // Gesture swipe slash trail + particles (flat 2D ripple ONLY in 8-bit retro mode; 3-Layer mode uses true 3D scene-space acoustic waves!)
    drawGestureOverlay(ctx2d, gestureTrail, isRetro ? "#fbbf24" : cat.accent);
    for (const rp of ripples) {
      if (!rp.pixel) continue;
      const u = clamp(rp.t / rp.dur, 0, 1);
      const rad = 22 + u * rp.maxR * 0.7;
      ctx2d.save();
      ctx2d.globalAlpha = (1 - u) * 0.55;
      ctx2d.strokeStyle = rp.color;
      ctx2d.lineWidth = 3;
      ctx2d.strokeRect(rp.x - rad, rp.y - rad, rad * 2, rad * 2);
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
      crossbred: isCrossbred(preset.layers, SFX_CATEGORIES[catIdx].id),
      exploded: isExplodedOffsets(preset.layers),
      retro: { ...preset.retro },
      layers: { ...preset.layers },
      split: { ...lastSplitRef },
      tourActive,
      comboCount,
      warmWorlds: renderer3d.getWarmCount?.() ?? 0,
      layersWaveAge,
    });
  }

  return {
    id: "sfxgen",
    maxPixels: 1150000,
    usesExternalCanvas: false,
    defaultCamera: { yaw: 0, pitch: 0.2, dist: 5.0, target: [0, 0, 0], autoOrbitSpeed: 0 },

    setVisible(v) {
      visible = !!v;
      ov.style.display = visible ? "block" : "none";
      document.body.classList.toggle("is-sfxgen", visible);
      if (visible) {
        visibleSinceMs = performance.now();
        buildHudAndDrawer();
        syncAllUi();
        updateUnlockUi();
      } else {
        if (hudEl) hudEl.hidden = true;
        if (tuneWrap) tuneWrap.hidden = true;
        unlockEl.hidden = true;
        layersEngine?.stopChargeHum?.();
      }
    },

    enterStep(st) {
      const idx = typeof st === "number" ? st : (st?.stage ?? 3);
      const next = clamp(Math.round(idx), 0, SFX_CATEGORIES.length - 1);
      if (next !== catIdx) {
        // Keep the user's chosen acoustic world / location LOCKED across sound category switches!
        const keepIr = preset.layers.ir;
        catIdx = next;
        preset = clonePreset(catIdx);
        preset.layers.ir = keepIr;
        comboCount = 0;
        if (layersEngine) {
          layersEngine.preloadCategory(SFX_CATEGORIES[catIdx].id).then(() => updateDissectorWaveforms());
          layersEngine.loadIr(preset.layers.ir);
        }
        syncAllUi();
        if (audioReady && visible && !tourActive && (performance.now() - visibleSinceMs > 180)) triggerCurrent();
      } else {
        layersEngine?.preloadCategory(SFX_CATEGORIES[catIdx].id).then(() => updateDissectorWaveforms());
        syncAllUi();
      }
    },

    applyUrlParams(p) {
      applyUrlToState(p, {
        get mode() { return mode; },
        set mode(v) { mode = v; },
        retro: preset.retro,
        layers: preset.layers,
      });
      renderer3d.preloadWorld?.(preset.layers.ir);
      syncAllUi();
    },

    getUrlParams() {
      const out = { mode };
      if (isShortTour) out.short = "1";
      const catId = SFX_CATEGORIES[catIdx].id;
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
        const s = preset.layers.slotSource || {};
        if (s.transient && s.transient !== catId) out.at = s.transient;
        if (s.body && s.body !== catId) out.bd = s.body;
        if (s.tail && s.tail !== catId) out.tl = s.tail;
        const off = preset.layers.slotOffsetMs || DEFAULT_SLOT_OFFSETS_MS;
        if (off.transient !== 0 || off.body !== 14 || off.tail !== 48) {
          out.to = `${Math.round(off.transient)},${Math.round(off.body)},${Math.round(off.tail)}`;
        }
      }
      return out;
    },

    getTechBadge() {
      if (mode === "retro") return "8-BIT CHIP SYNTH";
      return isCrossbred(preset.layers, SFX_CATEGORIES[catIdx].id) ? "1728-COMBO HYBRID FOLEY" : "3D WORLD · 3-LAYER FOLEY";
    },

    getSplitLabels(_st, l) {
      return l === "pl"
        ? { left: "8-BIT · Tani układ", right: "3 WARSTWY + POGŁOS" }
        : { left: "8-BIT · Cheap synth", right: "3 LAYERS + ROOM" };
    },

    isActionActive() { return false; },
    onPointerDown() { return true; },
    triggerAction() { triggerCurrent(); },
    onReset() {
      const keepIr = preset.layers.ir;
      preset = clonePreset(catIdx);
      preset.layers.ir = keepIr;
      comboCount = 0;
      layersEngine?.loadIr(preset.layers.ir);
      syncUrlSafe();
      syncAllUi();
    },
    resize() { resizeOverlay(true); },

    update(dt, paused, _st, splitState) {
      if (!visible || paused) return;
      const d = Math.min(0.05, dt || 0.016);
      time += d;
      retroPulse = Math.max(0, retroPulse - d * 2.5);
      layersPulse = Math.max(0, layersPulse - d * 2.0);
      if (retroWaveAge >= 0) {
        retroWaveAge += d;
        if (retroWaveAge > 1.2) retroWaveAge = -1;
      }
      if (layersWaveAge >= 0) {
        layersWaveAge += d;
        if (layersWaveAge > 3.2) layersWaveAge = -1;
      }
      camParallaxX += (targetParallaxX - camParallaxX) * Math.min(1, d * 5.0);
      camParallaxY += (targetParallaxY - camParallaxY) * Math.min(1, d * 5.0);
      if (comboTimer > 0) {
        comboTimer = Math.max(0, comboTimer - d);
        if (comboTimer === 0) comboCount = 0;
      }

      // Hold-to-charge progression while pointer stays down > 160 ms
      if (ptrDown && ptrMovedDist < 28) {
        const held = (performance.now() - ptrDownTime) / 1000;
        if (held > 0.16) {
          if (!chargeActive) {
            chargeActive = true;
            if (mode === "layers" && layersEngine) layersEngine.startChargeHum(preset.layers.pan || 0);
          }
          chargeVal = clamp((held - 0.16) / 0.85, 0, 1);
          if (mode === "layers" && layersEngine) layersEngine.updateChargeHum(chargeVal, preset.layers.pan || 0);
        }
      }

      // Live Magnetic Sound Dissector playhead beam + scheduled layer flash illumination (zero per-frame reflow!)
      if (playheadActive) {
        if (!phElCache && hudEl) phElCache = hudEl.querySelector("#sfxPlayhead");
        playheadElapsedMs += d * 1000;
        for (let i = scheduledFlashes.length - 1; i >= 0; i--) {
          if (playheadElapsedMs >= scheduledFlashes[i].ms) {
            slotFlashes[scheduledFlashes[i].slot] = 1.0;
            scheduledFlashes.splice(i, 1);
          }
        }
        if (phElCache) {
          if (phRailW <= 0) {
            const lanesWrap = hudEl.querySelector("#sfxLanesWrap");
            const firstRail = laneEls.transient?.rail;
            if (lanesWrap && firstRail) {
              const wrapRect = lanesWrap.getBoundingClientRect();
              const railRect = firstRail.getBoundingClientRect();
              phRailLeft = railRect.left - wrapRect.left;
              phRailW = railRect.width;
            }
          }
          if (phRailW > 0) {
            const frac = clamp(playheadElapsedMs / Math.max(260, playheadTotalMs), 0, 1);
            phElCache.style.transform = `translate3d(${Math.round(phRailLeft + frac * phRailW)}px,0,0)`;
            phElCache.classList.add("is-live");
          }
        }
        if (playheadElapsedMs >= playheadTotalMs) {
          playheadActive = false;
          if (phElCache) phElCache.classList.remove("is-live");
        }
      }

      for (const k of ["transient", "body", "tail"]) {
        slotFlashes[k] = Math.max(0, slotFlashes[k] - d * 3.4);
        if (laneEls[k]?.cap) laneEls[k].cap.classList.toggle("is-flash", slotFlashes[k] > 0.25);
      }

      if (activeCaptionTimer > 0) activeCaptionTimer = Math.max(0, activeCaptionTimer - d);

      for (let i = gestureTrail.length - 1; i >= 0; i--) {
        gestureTrail[i].age += d;
        if (gestureTrail[i].age > 0.36) gestureTrail.splice(i, 1);
      }

      for (let i = echoes.length - 1; i >= 0; i--) {
        echoes[i].t += d;
        if (echoes[i].t >= echoes[i].dur) echoes.splice(i, 1);
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += d;
        p.x += p.vx * d;
        p.y += p.vy * d;
        p.vx *= 0.96;
        p.vy = p.vy * 0.96 + (p.pixel ? 0 : 120 * d);
        if (p.life >= p.maxLife) particles.splice(i, 1);
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        ripples[i].t += d;
        if (ripples[i].t >= ripples[i].dur) ripples.splice(i, 1);
      }

      if (tourActive) {
        tourT += d;
        while (tourNextCueIdx < TOUR_CUES.length && tourT >= TOUR_CUES[tourNextCueIdx].t) {
          const cue = TOUR_CUES[tourNextCueIdx++];
          if (cue.cat !== catIdx) {
            catIdx = cue.cat;
            preset = clonePreset(catIdx);
            window.FXLAB?.setStep?.(catIdx);
          }
          activeCaption = lang === "pl" ? cue.pl : cue.en;
          activeCaptionTimer = 1.9;
          if (cue.action === "retro") {
            mode = "retro";
            window.FXLAB?.setSplit?.(false);
            syncAllUi();
            triggerRetro();
          } else if (cue.action === "layers") {
            mode = "layers";
            window.FXLAB?.setSplit?.(false);
            syncAllUi();
            triggerLayers();
          } else if (cue.action === "explode") {
            mode = "layers";
            preset.layers.slotOffsetMs = { ...EXPLODED_SLOT_OFFSETS_MS };
            syncAllUi();
            triggerLayers();
          } else if (cue.action === "glue") {
            mode = "layers";
            preset.layers.slotOffsetMs = { ...DEFAULT_SLOT_OFFSETS_MS };
            syncAllUi();
            triggerLayers(null, null, null, { energy: 0.9 });
          } else if (cue.action === "breed") {
            mode = "layers";
            preset.layers = crossbreedLayers(preset.layers);
            syncAllUi();
            triggerLayers();
          } else if (cue.action === "splitL") {
            window.FXLAB?.setSplit?.(true, 0.5);
            syncAllUi();
            triggerRetro();
          } else if (cue.action === "splitR") {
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

    render(w, h, _st, splitState) {
      if (!visible) return;
      renderStage(w, h, splitState);
    },
  };
}
