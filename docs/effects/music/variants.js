// FX Lab #39 (Music Lab) — Interactive Musical Variants Swipe & A/B Quiz Deck.
// Lets AI agents (via WebMCP `music_present_variants` + `music_get_variant_result`) or the user
// present 2..8 live-auditionable musical variants to swipe, rate (1..5), compare A/B/C, comment on,
// and optionally apply the winning variant non-destructively.

const VARIANT_CSS = `
.daw-vq-backdrop{
  position:fixed; inset:0; z-index:48;
  background:rgba(4,8,18,.78); backdrop-filter:blur(7px);
  display:flex; align-items:center; justify-content:center; padding:14px;
}
.daw-vq-backdrop[hidden]{display:none!important}
.daw-vq-modal{
  width:min(700px, 96vw); max-height:92vh; overflow:hidden;
  background:linear-gradient(180deg, #12182b, #0a0f1c);
  border:1px solid #2e3e63; border-radius:18px; padding:16px 18px;
  color:#e2e8f0; display:flex; flex-direction:column; gap:11px;
  box-shadow:0 28px 80px rgba(0,0,0,.78), inset 0 1px 0 rgba(255,255,255,.06);
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
}
.daw-vq-head{display:flex; align-items:flex-start; justify-content:space-between; gap:10px}
.daw-vq-head h3{margin:0; font:800 15.5px/1.2 inherit; color:#f8fafc; display:flex; align-items:center; gap:8px}
.daw-vq-sub{margin:3px 0 0; font:500 12px/1.35 inherit; color:#94a3b8}
.daw-vq-head-r{display:flex; align-items:center; gap:6px; flex:none}
.daw-vq-pill{
  padding:3px 8px; border-radius:999px;
  background:#0c172c; border:1px solid #2b3f66;
  font:700 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace; color:#7dd3fc;
}

.daw-vq-stage{
  position:relative; flex:1 1 auto; min-height:290px;
  display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:8px; overflow:visible;
}
.daw-vq-deck{
  position:relative; width:min(460px, 100%); min-height:278px;
  display:flex; align-items:center; justify-content:center;
}
.daw-vq-ghost{
  position:absolute; inset:10px 14px -8px 14px;
  border-radius:16px; background:#0d1424; border:1px solid #222e4a;
  opacity:.55; pointer-events:none; transform:scale(.96);
}
.daw-vq-card{
  position:relative; z-index:2; width:100%;
  border-radius:16px; padding:15px 17px;
  background:linear-gradient(180deg, #161f36, #0f1628);
  border:1.5px solid var(--vq-acc, #38bdf8);
  box-shadow:0 18px 46px rgba(0,0,0,.55), 0 0 28px rgba(56,189,248,.12);
  display:flex; flex-direction:column; gap:9px;
  touch-action:none; user-select:none; cursor:grab;
  transition:transform .22s cubic-bezier(.22,.8,.36,1), opacity .22s ease;
}
.daw-vq-card.is-dragging{cursor:grabbing; transition:none}
.daw-vq-stamp{
  position:absolute; top:14px; padding:4px 10px; border-radius:8px;
  font:900 13px/1 inherit; letter-spacing:.08em; text-transform:uppercase;
  border:2px solid currentColor; opacity:0; pointer-events:none;
  transform:rotate(-10deg);
}
.daw-vq-stamp.is-like{left:14px; color:#34d399; background:rgba(6,78,59,.78)}
.daw-vq-stamp.is-nope{right:14px; color:#fb7185; background:rgba(136,19,55,.78); transform:rotate(10deg)}
.daw-vq-stamp.is-love{left:50%; transform:translateX(-50%); color:#fbbf24; background:rgba(120,53,15,.85)}

.daw-vq-card-top{display:flex; align-items:center; justify-content:space-between; gap:8px}
.daw-vq-idx{
  font:800 10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;
  color:var(--vq-acc, #38bdf8); text-transform:uppercase; letter-spacing:.08em;
}
.daw-vq-title{margin:0; font:800 18px/1.2 inherit; color:#f8fafc}
.daw-vq-desc{margin:0; font:500 12.5px/1.4 inherit; color:#cbd5e1}
.daw-vq-tags{display:flex; flex-wrap:wrap; gap:5px}
.daw-vq-tag{
  padding:3px 7px; border-radius:999px;
  background:rgba(56,189,248,.11); border:1px solid rgba(56,189,248,.3);
  font:700 10.5px/1 inherit; color:#bae6fd;
}
.daw-vq-viz-row{
  display:flex; align-items:center; gap:8px;
  background:#090e1a; border:1px solid #202c46; border-radius:10px; padding:7px 9px;
}
.daw-vq-viz{flex:1; height:36px; display:block; border-radius:6px; background:#060a14}
.daw-vq-play{
  appearance:none; border:0; border-radius:8px; padding:7px 11px;
  background:linear-gradient(135deg,#38bdf8,#6366f1); color:#040814;
  font:800 11.5px/1 inherit; cursor:pointer; flex:none;
}
.daw-vq-play.is-on{background:linear-gradient(135deg,#34d399,#22d3ee)}
.daw-vq-note{
  width:100%; box-sizing:border-box;
  background:#090e1a; color:#f1f5f9; border:1px solid #253352; border-radius:8px;
  padding:7px 10px; font:500 12px/1.2 inherit; outline:none;
}
.daw-vq-note:focus{border-color:#38bdf8}
.daw-vq-qchips{
  display:flex; flex-wrap:wrap; gap:4px; width:100%;
}
.daw-vq-qchip{
  appearance:none; border:1px solid #24324f; background:#0b1222; color:#94a3b8;
  border-radius:999px; padding:3px 8px; font:600 10.5px/1.1 inherit; cursor:pointer;
  transition:background .12s, border-color .12s, color .12s;
}
.daw-vq-qchip:hover{border-color:#38bdf8; color:#e2e8f0; background:#14223d}
.daw-vq-qchip.is-on{border-color:#38bdf8; background:#153152; color:#e0f2fe}

.daw-vq-actions{
  display:flex; align-items:center; justify-content:center; gap:8px; flex-wrap:wrap;
  margin-top:4px;
}
.daw-vq-act{
  appearance:none; border:1px solid #2c3a59; background:#141d33; color:#e2e8f0;
  border-radius:11px; padding:9px 14px; font:700 12.5px/1 inherit;
  cursor:pointer; display:inline-flex; align-items:center; gap:6px;
  transition:transform .12s, background .15s, border-color .15s, box-shadow .15s;
}
.daw-vq-act:hover{transform:translateY(-1px); background:#1d2a47}
.daw-vq-act.is-nope{border-color:#fb718566; color:#fda4af}
.daw-vq-act.is-nope:hover{background:#4c1125; border-color:#fb7185; color:#fff}
.daw-vq-act.is-maybe{border-color:#94a3b866; color:#cbd5e1}
.daw-vq-act.is-like{border-color:#34d39966; color:#6ee7b7}
.daw-vq-act.is-like:hover{background:#0b3b2c; border-color:#34d399; color:#fff}
.daw-vq-act.is-love{border-color:#fbbf2466; color:#fde68a}
.daw-vq-act.is-love:hover{background:#4a3008; border-color:#fbbf24; color:#fff; box-shadow:0 0 16px rgba(251,191,36,.3)}
.daw-vq-kbd{font:700 10px/1 ui-monospace,SFMono-Regular,Menlo,monospace; opacity:.62}

/* Compare All Grid Mode */
.daw-vq-grid{
  width:100%; display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr));
  gap:9px; overflow:auto; max-height:44vh; padding:2px;
}
.daw-vq-mini{
  background:#0e1526; border:1.5px solid #253250; border-radius:12px; padding:10px 11px;
  display:flex; flex-direction:column; gap:6px; cursor:pointer;
  transition:border-color .15s, background .15s, box-shadow .15s;
}
.daw-vq-mini:hover{border-color:#38bdf888; background:#141e36}
.daw-vq-mini.is-aud{border-color:var(--vq-acc, #38bdf8); box-shadow:0 0 18px rgba(56,189,248,.18); background:#15223d}
.daw-vq-mini.is-win{border-color:#34d399; box-shadow:0 0 18px rgba(52,211,153,.24); background:#0d2522}
.daw-vq-mini-h{display:flex; align-items:center; justify-content:space-between; gap:6px}
.daw-vq-mini-h b{font:800 13px/1.2 inherit; color:#f8fafc}
.daw-vq-mini-sub{font:500 11px/1.3 inherit; color:#94a3b8}
.daw-vq-mini-bar{display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:2px}
.daw-vq-pick-btn{
  appearance:none; border:1px solid #2c4356; background:#0a1628; color:#94a3b8;
  border-radius:7px; padding:4px 8px; font:700 11px/1 inherit; cursor:pointer;
}
.daw-vq-pick-btn:hover{border-color:#34d399; color:#ecfdf5}
.daw-vq-pick-btn[aria-pressed="true"]{background:#0d4635; border-color:#34d399; color:#ecfdf5}
.daw-vq-mini-rates{display:flex; gap:4px; margin-top:2px}
.daw-vq-mini-rates button{
  flex:1; border:1px solid #293654; background:#090e1a; color:#94a3b8;
  border-radius:6px; padding:5px 4px; font:700 11px/1 inherit; cursor:pointer;
}
.daw-vq-mini-rates button[aria-pressed="true"]{background:#1e3a5f; border-color:#38bdf8; color:#fff}
.daw-vq-mini-rates button.r-love[aria-pressed="true"]{background:#5c3a09; border-color:#fbbf24; color:#fde68a}
.daw-vq-mini-rates button.r-nope[aria-pressed="true"]{background:#541227; border-color:#fb7185; color:#fecdd3}

.daw-vq-summary{
  width:100%; display:flex; flex-direction:column; gap:8px; max-height:48vh; overflow:auto;
}
.daw-vq-sum-row{
  display:flex; align-items:center; gap:8px; padding:8px 10px;
  border-radius:10px; background:#0e1526; border:1px solid #24314f;
}
.daw-vq-sum-row.is-win{border-color:#34d399; background:#0c2620}
.daw-vq-foot{
  display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;
  border-top:1px solid #1e2840; padding-top:10px;
}
.daw-vq-hint{font:500 11px/1.2 inherit; color:#64748b}

.daw-vq-toast{
  position:fixed; right:16px; bottom:16px; z-index:49;
  display:flex; align-items:center; gap:10px;
  background:linear-gradient(135deg,#0f1c33,#0a1324);
  border:1px solid #34d39988; border-radius:12px; padding:10px 13px;
  color:#e2e8f0; font:600 12px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
  box-shadow:0 16px 40px rgba(0,0,0,.6);
  max-width:min(420px, 92vw);
}
.daw-vq-toast[hidden]{display:none!important}
.daw-vq-toast button{
  appearance:none; border:1px solid #2e486d; background:#142542; color:#bae6fd;
  border-radius:7px; padding:5px 9px; font:700 11px/1 inherit; cursor:pointer; flex:none;
}
.daw-vq-toast button:hover{background:#1d355c; color:#fff}
`;

const ACCENT_CYCLE = ["#38bdf8", "#a855f7", "#34d399", "#fb923c", "#f472b6", "#fbbf24", "#22d3ee", "#fb7185"];
const QUICK_CHIPS_PL = ["Za miękko", "Za ostro", "Zbyt MIDI", "Więcej basu", "Mniej basu", "Za ciemno", "Za jasno", "Za wolno", "Fajny groove"];
const QUICK_CHIPS_EN = ["Too soft", "Too harsh", "Too MIDI", "More bass", "Less bass", "Too dark", "Too bright", "Too slow", "Great groove"];

function ensureVariantCss() {
  if (document.getElementById("fxlab-music-variants-css")) return;
  const st = document.createElement("style");
  st.id = "fxlab-music-variants-css";
  st.textContent = VARIANT_CSS;
  document.head.appendChild(st);
}

function escAttr(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Clear DAW track/drumRow mute & solo flags so silencing a track in the mixer never silences quiz auditions.
function buildAuditionBaseline(baselineJson) {
  if (!baselineJson) return baselineJson;
  try {
    const obj = typeof baselineJson === "string" ? JSON.parse(baselineJson) : structuredClone(baselineJson);
    const st = obj?.state || obj;
    if (st?.tracks && typeof st.tracks === "object") {
      for (const tr of Object.values(st.tracks)) {
        if (tr && typeof tr === "object") {
          tr.mute = false;
          tr.solo = false;
        }
      }
    }
    if (st?.drumRows && typeof st.drumRows === "object") {
      for (const row of Object.values(st.drumRows)) {
        if (row && typeof row === "object") {
          row.mute = false;
          row.solo = false;
        }
      }
    }
    return JSON.stringify(obj);
  } catch {
    return baselineJson;
  }
}

function unmuteTouchedWinnerTracks(engine, variant) {
  const p = variant?.patch || {};
  const touchedTracks = new Set();
  const touchedDrumRows = new Set();
  if (p.bassSteps !== undefined || p.bassBars !== undefined) touchedTracks.add("bass");
  if (p.drums !== undefined || p.drumIntensity !== undefined) touchedTracks.add("drums");
  if (p.arpStyle !== undefined || p.arpPattern !== undefined || p.arpDiv !== undefined || p.arpGate !== undefined || p.arpOctaves !== undefined || p.arpDirection !== undefined) touchedTracks.add("arp");
  if (p.padRhythm !== undefined || p.padInversion !== undefined || p.padVoicing !== undefined || p.chords !== undefined) touchedTracks.add("pads");
  if (Array.isArray(p.leadPhrase) || Array.isArray(p.melody)) touchedTracks.add(p.melodyTrack || "lead");
  if (p.tracks && typeof p.tracks === "object") {
    for (const [k, cfg] of Object.entries(p.tracks)) {
      if (cfg && cfg.mute === true) continue;
      if (k.startsWith("drums.")) {
        touchedTracks.add("drums");
        touchedDrumRows.add(k.slice(6));
      } else {
        touchedTracks.add(k);
      }
    }
  }
  if (p.drumRows && typeof p.drumRows === "object") {
    for (const [r, cfg] of Object.entries(p.drumRows)) {
      if (cfg && cfg.mute === true) continue;
      touchedTracks.add("drums");
      touchedDrumRows.add(r);
    }
  }
  if (!touchedTracks.size && !touchedDrumRows.size) return;
  const snap = engine.getSnapshot();
  const anySolo = Object.values(snap.tracks || {}).some((t) => t?.solo);
  for (const trId of touchedTracks) {
    const tr = snap.tracks?.[trId];
    if (!tr) continue;
    if (tr.mute) {
      try { engine.setTrack(trId, { mute: false }); } catch {}
    }
    if (anySolo && !tr.solo) {
      for (const [otherId, otherTr] of Object.entries(snap.tracks || {})) {
        if (otherTr?.solo) {
          try { engine.setTrack(otherId, { solo: false }); } catch {}
        }
      }
    }
  }
  const anyDrumSolo = Object.values(snap.drumRows || {}).some((r) => r?.solo);
  for (const row of touchedDrumRows) {
    const rc = snap.drumRows?.[row];
    if (!rc) continue;
    if (rc.mute) {
      try { engine.setDrumRow(row, { mute: false }); } catch {}
    }
    if (anyDrumSolo && !rc.solo) {
      for (const [otherRow, otherRc] of Object.entries(snap.drumRows || {})) {
        if (otherRc?.solo) {
          try { engine.setDrumRow(otherRow, { solo: false }); } catch {}
        }
      }
    }
  }
}

export function applyVariantPatch(engine, baselineJson, variant, previewBar = 0) {
  if (baselineJson) {
    engine.importProjectJson(baselineJson);
  }
  const p = variant?.patch || {};
  if (p.compose && typeof p.compose === "object") {
    engine.composeSong({ ...p.compose, _skipUndo: true });
  }
  const remixFields = [
    "mood", "chords", "drums", "bassSteps", "bassBars", "arpStyle", "arpPattern",
    "arpDiv", "arpGate", "arpOctaves", "arpDirection", "drumIntensity",
    "padRhythm", "padInversion", "padVoicing", "timeSignature", "transposeSemitones",
  ];
  const remixObj = {};
  for (const k of remixFields) {
    if (p[k] !== undefined) remixObj[k] = p[k];
  }
  if (Object.keys(remixObj).length) {
    engine.remixPattern(remixObj);
  }
  if (p.sectionPattern && typeof p.sectionPattern === "object" && p.sectionPattern.section !== undefined) {
    engine.setSectionPattern(p.sectionPattern.section, p.sectionPattern);
  }
  if (Array.isArray(p.sectionPatterns)) {
    for (const sp of p.sectionPatterns) {
      if (sp && sp.section !== undefined) {
        try { engine.setSectionPattern(sp.section, sp); } catch {}
      }
    }
  }
  if (p.drumRows && typeof p.drumRows === "object") {
    for (const [row, cfg] of Object.entries(p.drumRows)) {
      try { engine.setDrumRow(row, cfg); } catch {}
    }
  }
  if (p.tracks && typeof p.tracks === "object") {
    for (const [trId, cfg] of Object.entries(p.tracks)) {
      try { engine.setTrack(trId, cfg); } catch {}
    }
  }
  const fxPatch = (p.fx && typeof p.fx === "object") ? { ...p.fx } : {};
  if (typeof p.bpm === "number" && fxPatch.bpm === undefined) fxPatch.bpm = p.bpm;
  if (Object.keys(fxPatch).length) {
    engine.setFx(fxPatch);
  }
  if (Array.isArray(p.leadPhrase)) {
    engine.setMelody({ mode: "replace", track: p.melodyTrack || "lead", notes: p.leadPhrase });
  } else if (Array.isArray(p.melody)) {
    engine.setMelody({ mode: "replace", track: p.melodyTrack || "lead", notes: p.melody });
  }
  if (Array.isArray(p.automations)) {
    engine.setAutomation({ mode: "replace", automations: p.automations });
  }
  const snap = engine.getSnapshot();
  const safeBar = Math.max(0, Math.min((snap.bars || 8) - 1, Math.round(previewBar || 0)));
  engine.seekBar(safeBar);
}

export function buildDemoQuizSpec(engine) {
  const snap = engine.getSnapshot();
  const pl = document.documentElement.lang === "pl";
  return {
    title: pl ? "Szybki quiz brzmienia (3 warianty)" : "Quick Vibe Quiz (3 Variants)",
    prompt: pl
      ? "Przesuń kartę w prawo jeśli klimat siedzi, w lewo jeśli odpada — albo porównaj A/B/C:"
      : "Swipe right if it clicks, left to skip — or compare A/B/C side-by-side:",
    mode: "swipe",
    previewBar: Math.max(0, (snap.currentBar || 1) - 1),
    autoApplyWinner: true,
    timeoutMs: 0,
    variants: [
      {
        id: "v_warm_analog",
        title: pl ? "Ciepły Analog & Szerokie Pady" : "Warm Analog & Wide Pads",
        subtitle: pl ? "Miękki filtr, szeroki Mid/Side na padach, głębszy hall" : "Warm filter, wide Mid/Side pads, deeper hall space",
        tags: ["Warm", "Wide Pads", "Lo-Fi 0.15"],
        accent: "#a855f7",
        patch: {
          fx: { tapeWarmth: 0.52, lofi: 0.15, reverbMix: 0.56 },
          tracks: {
            pads: { stereoWidth: 1.75, cutoffHz: 2800, reverbIr: "cave", reverbPreDelayMs: 38 },
            "drums.kick": { eqLowDb: 1.5, drive: 0 },
            "drums.snare": { reverb: 0.45 },
          },
        },
      },
      {
        id: "v_club_punch",
        title: pl ? "Klubowy Punch & Trance Gate" : "Club Punch & Trance Gate",
        subtitle: pl ? "Mocna stopa 909, rytmiczny trance gate na padach, ostrzejszy bas" : "Punchy 909 kick, rhythmic trance gate on pads, tighter bass",
        tags: ["Punchy", "Trance Gate", "Sidechain"],
        accent: "#38bdf8",
        patch: {
          fx: { sidechainAmount: 1.0, lofi: 0 },
          tracks: {
            drums: { instrument: "tr909" },
            "drums.kick": { volume: 1.15, eqLowDb: 2.5, drive: 0 },
            "drums.snare": { drive: 0.3, reverb: 0.35 },
            pads: { tranceGate: 0.78, sidechain: 0.65, cutoffHz: 5400 },
            bass: { sidechain: 0.72, cutoffHz: 1850 },
          },
        },
      },
      {
        id: "v_acid_drive",
        title: pl ? "Mroczny Acid 303 + Staby" : "Dark Acid 303 + Chord Stabs",
        subtitle: pl ? "Bas Acid TB-303 z glide, rytmiczne staby padów i auto-pan na arp" : "Acid TB-303 bass with glide, rhythmic pad stabs & auto-pan arp",
        tags: ["Acid 303", "Stabs", "Auto-Pan"],
        accent: "#34d399",
        patch: {
          padRhythm: "x..x..x...x.x...",
          tracks: {
            bass: { instrument: "acid_303", glideMs: 75, cutoffHz: 2200, filterQ: 4.5 },
            arp: { lfoRate: "1/4", lfoDepth: 0.65, lfoTarget: "pan", delayTime: "1/8", delay: 0.45 },
            "drums.hat": { pan: 0.25, eqHighDb: 3.5, sidechain: 0.3 },
          },
        },
      },
    ],
  };
}

export function createVariantQuizController({ root, engine, onComplete }) {
  ensureVariantCss();

  const backdrop = document.createElement("div");
  backdrop.className = "daw-vq-backdrop";
  backdrop.id = "dawVariantModal";
  backdrop.hidden = true;
  backdrop.innerHTML = `<div class="daw-vq-modal" role="dialog" aria-modal="true" aria-label="Musical Variant Quiz"></div>`;
  root.appendChild(backdrop);
  const modal = backdrop.querySelector(".daw-vq-modal");

  const toast = document.createElement("div");
  toast.className = "daw-vq-toast";
  toast.id = "dawVariantToast";
  toast.hidden = true;
  root.appendChild(toast);

  const resultScript = document.createElement("script");
  resultScript.type = "application/json";
  resultScript.id = "dawLastQuizResult";
  resultScript.textContent = "null";
  root.appendChild(resultScript);

  let quizSeq = 0;
  let lastResult = null;
  const completedById = new Map();
  const completeListeners = new Set();
  let toastTimer = 0;

  // active = { quizId, startedAt, spec, baselineJson, wasPlaying, prevBar, mode, idx,
  //            auditionIdx, auditionStartedAt, auditionedIds: Set, listenMs: Map,
  //            ratings: Map<id, {verdict,rating,note}>, notes: Map<id, string>,
  //            summaryNote, chosenWinnerId, noneSelected, animating, waiters: [], rafId }
  let active = null;

  function flushListenTime(ctx = active) {
    if (!ctx || ctx.auditionIdx < 0) return;
    const v = ctx.spec.variants[ctx.auditionIdx];
    if (!v || !ctx.auditionStartedAt) return;
    const dt = Math.max(0, Date.now() - ctx.auditionStartedAt);
    ctx.listenMs.set(v.id, (ctx.listenMs.get(v.id) || 0) + dt);
    ctx.auditionStartedAt = Date.now();
  }

  function pickDefaultWinner(ctx = active) {
    if (!ctx || ctx.noneSelected) return null;
    let best = null;
    for (const v of ctx.spec.variants) {
      const r = ctx.ratings.get(v.id);
      if (!r || r.rating < 3) continue;
      if (!best || r.rating > best.rating) best = { id: v.id, rating: r.rating };
    }
    return best ? best.id : null;
  }

  // In compare mode, if the user clicked/auditioned a card and hit Confirm without clicking a tiny
  // rating icon (and did not dislike it or click "None fit"), honor that picked card!
  function resolveEffectiveWinner(ctx = active) {
    if (!ctx || ctx.noneSelected) return null;
    if (ctx.chosenWinnerId) return ctx.chosenWinnerId;
    const ratedWinner = pickDefaultWinner(ctx);
    if (ratedWinner) return ratedWinner;
    if (ctx.mode === "compare" && ctx.auditionIdx >= 0) {
      const cur = ctx.spec.variants[ctx.auditionIdx];
      if (cur) {
        const curRate = ctx.ratings.get(cur.id);
        if (!curRate || curRate.rating !== 1) return cur.id;
      }
    }
    return null;
  }

  function buildProgress(ctx = active) {
    if (!ctx) return null;
    return {
      mode: ctx.mode,
      currentIndex: ctx.idx,
      auditionIndex: ctx.auditionIdx,
      auditionVariantId: ctx.spec.variants[ctx.auditionIdx]?.id || null,
      ratedCount: ctx.ratings.size,
      total: ctx.spec.variants.length,
      chosenWinnerId: resolveEffectiveWinner(ctx),
      hasComment: Boolean((ctx.summaryNote || "").trim() || [...ctx.notes.values()].some((n) => n.trim())),
    };
  }

  function buildPendingPayload(ctx = active) {
    return {
      status: "pending",
      quizId: ctx.quizId,
      title: ctx.spec.title,
      elapsedMs: Date.now() - ctx.startedAt,
      progress: buildProgress(ctx),
      hint: `Quiz "${ctx.quizId}" is still open while the user auditions variants. Keep waiting automatically by calling music_get_variant_result({ quizId: "${ctx.quizId}", waitMs: 20000 }) (or window.FXLAB.music.waitForVariantQuiz({ quizId: "${ctx.quizId}", waitMs: 20000 })) in a loop until status is "completed" or "cancelled" — do NOT ask the user to manually type "done" in chat.`,
    };
  }

  function waitForActive(ctx, waitMs) {
    return new Promise((resolve) => {
      const entry = { resolve, timer: 0 };
      if (Number.isFinite(waitMs) && waitMs > 0) {
        entry.timer = setTimeout(() => {
          const i = ctx.waiters.indexOf(entry);
          if (i >= 0) ctx.waiters.splice(i, 1);
          resolve(buildPendingPayload(ctx));
        }, waitMs);
      }
      ctx.waiters.push(entry);
    });
  }

  function showCompletionToast(payload) {
    const pl = document.documentElement.lang === "pl";
    const summaryText = payload.status === "cancelled"
      ? (pl ? "Quiz anulowany — wynik zapisany." : "Quiz cancelled — result saved.")
      : payload.winnerTitle
        ? (pl ? `✓ Wybrano: ${payload.winnerTitle} — wynik gotowy dla agenta` : `✓ Picked: ${payload.winnerTitle} — result ready for agent`)
        : (pl ? "✓ Oceny zapisane i gotowe dla agenta" : "✓ Ratings saved and ready for agent");

    toast.innerHTML = `
      <span>${escHtml(summaryText)}</span>
      <button type="button" id="dawVqCopyRes">📋 ${pl ? "Kopiuj wynik" : "Copy result"}</button>
    `;
    toast.hidden = false;
    toast.querySelector("#dawVqCopyRes")?.addEventListener("click", async () => {
      const compact = payload.results.map((r, i) =>
        `${String.fromCharCode(65 + i)}. ${r.title}: ${r.verdict} (${r.rating}/5)${r.note ? ` — "${r.note}"` : ""}`
      ).join("; ");
      const txt = `Quiz "${payload.title}" (${payload.status}): winner=${payload.winnerTitle || "none"}. ${compact}${payload.summaryComment ? ` | Note: "${payload.summaryComment}"` : ""}`;
      try {
        await navigator.clipboard.writeText(txt);
        const btn = toast.querySelector("#dawVqCopyRes");
        if (btn) btn.textContent = pl ? "✓ Skopiowano" : "✓ Copied";
      } catch {}
    });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 7500);
  }

  function auditionVariant(index, autoPlay = true) {
    if (!active) return;
    const v = active.spec.variants[index];
    if (!v) return;
    flushListenTime(active);
    active.auditionIdx = index;
    active.auditionStartedAt = Date.now();
    active.auditionedIds.add(v.id);
    applyVariantPatch(engine, active.auditionBaselineJson, v, active.spec.previewBar);
    if (autoPlay) engine.start();
    render();
  }

  function recordVerdict(variantId, verdict, rating, noteOverride = undefined) {
    if (!active) return;
    const prev = active.ratings.get(variantId);
    const savedNote = noteOverride !== undefined
      ? String(noteOverride)
      : (active.notes.get(variantId) ?? prev?.note ?? "");
    if (noteOverride !== undefined) active.notes.set(variantId, savedNote);
    active.ratings.set(variantId, {
      verdict,
      rating,
      note: savedNote,
    });
  }

  function finishQuiz(cancelled = false) {
    if (!active) return;
    const ctx = active;
    flushListenTime(ctx);
    active = null;
    if (ctx.rafId) cancelAnimationFrame(ctx.rafId);
    backdrop.hidden = true;
    document.removeEventListener("keydown", onKeyDown, true);

    const winnerId = cancelled ? null : resolveEffectiveWinner(ctx);
    // If a winner was picked (e.g. clicking variant A in compare mode or pressing Pick)
    // and had no explicit star/heart rating yet, record it as a positive pick (like / 4)
    // so the agent NEVER sees "skipped / rating: 0" for the user's chosen variant.
    if (!cancelled && winnerId) {
      const existing = ctx.ratings.get(winnerId);
      if (!existing || existing.rating === 0) {
        ctx.ratings.set(winnerId, {
          verdict: "like",
          rating: 4,
          note: ctx.notes.get(winnerId) || existing?.note || "",
        });
      }
    }

    const results = ctx.spec.variants.map((v) => {
      const r = ctx.ratings.get(v.id);
      const note = (r?.note || ctx.notes.get(v.id) || "").trim();
      return {
        id: v.id,
        title: v.title,
        verdict: r ? r.verdict : "skipped",
        rating: r ? r.rating : 0,
        note,
        auditioned: ctx.auditionedIds.has(v.id),
        listenMs: Math.round(ctx.listenMs.get(v.id) || 0),
      };
    });
    const likedIds = results.filter((r) => r.rating >= 4).map((r) => r.id);
    const dislikedIds = results.filter((r) => r.rating === 1).map((r) => r.id);
    const winner = winnerId ? ctx.spec.variants.find((v) => v.id === winnerId) : null;

    let appliedWinner = false;
    if (!cancelled && winner && ctx.spec.autoApplyWinner !== false) {
      applyVariantPatch(engine, ctx.baselineJson, winner, ctx.prevBar);
      if (!ctx.spec.respectMuteSolo) unmuteTouchedWinnerTracks(engine, winner);
      appliedWinner = true;
    } else {
      engine.importProjectJson(ctx.baselineJson);
      engine.seekBar(ctx.prevBar);
    }
    if (!ctx.wasPlaying && !appliedWinner) engine.stop(false);
    else if (appliedWinner) engine.start();

    const payload = {
      quizId: ctx.quizId,
      status: cancelled ? "cancelled" : "completed",
      completedAt: new Date().toISOString(),
      elapsedMs: Date.now() - ctx.startedAt,
      title: ctx.spec.title,
      mode: ctx.mode,
      winnerId: winner ? winner.id : null,
      winnerTitle: winner ? winner.title : null,
      appliedWinner,
      likedIds,
      dislikedIds,
      results,
      summaryComment: (ctx.summaryNote || "").trim(),
    };

    lastResult = payload;
    completedById.set(ctx.quizId, payload);
    if (completedById.size > 20) {
      const oldestKey = completedById.keys().next().value;
      if (oldestKey) completedById.delete(oldestKey);
    }

    // Persist on DOM & dispatch events for browser agents / listeners
    try {
      root.dataset.lastQuizId = payload.quizId;
      root.dataset.lastQuizStatus = payload.status;
      root.dataset.lastQuizWinner = payload.winnerId || "";
      resultScript.textContent = JSON.stringify(payload);
      window.dispatchEvent(new CustomEvent("fxlab:music-variant-result", { detail: payload }));
      window.dispatchEvent(new CustomEvent("fxlab:music-quiz-complete", { detail: payload }));
      document.dispatchEvent(new CustomEvent("fxlab:music-variant-result", { detail: payload }));
    } catch {}

    showCompletionToast(payload);
    onComplete?.(payload);
    for (const cb of completeListeners) {
      try { cb(payload); } catch {}
    }
    const waiters = ctx.waiters.splice(0);
    for (const w of waiters) {
      if (w.timer) clearTimeout(w.timer);
      try { w.resolve(payload); } catch {}
    }
  }

  function advanceSwipe(verdict, rating, animDir = 0) {
    if (!active || active.animating) return;
    const v = active.spec.variants[active.idx];
    if (!v) return;
    const noteEl = modal.querySelector("#dawVqNote");
    recordVerdict(v.id, verdict, rating, noteEl ? noteEl.value.trim() : undefined);

    const card = modal.querySelector(".daw-vq-card");
    const stepNext = () => {
      if (!active) return;
      active.animating = false;
      active.idx++;
      if (active.idx < active.spec.variants.length) {
        auditionVariant(active.idx, true);
      } else {
        active.chosenWinnerId = pickDefaultWinner(active);
        if (active.chosenWinnerId) {
          const wIdx = active.spec.variants.findIndex((x) => x.id === active.chosenWinnerId);
          if (wIdx >= 0) auditionVariant(wIdx, false);
        }
        render();
      }
    };
    if (card && animDir !== 0) {
      active.animating = true;
      card.style.transform = `translate3d(${animDir * 240}px, -20px, 0) rotate(${animDir * 14}deg)`;
      card.style.opacity = "0";
      setTimeout(stepNext, 180);
    } else {
      stepNext();
    }
  }

  function onKeyDown(ev) {
    if (!active) return;
    if (ev.target && (ev.target.tagName === "INPUT" || ev.target.tagName === "TEXTAREA")) {
      if (ev.key === "Escape") { ev.target.blur(); ev.preventDefault(); }
      return;
    }
    if (ev.key === "Escape") { ev.preventDefault(); finishQuiz(true); return; }
    if (ev.code === "Space") {
      ev.preventDefault();
      engine.togglePlay();
      renderPlayBtn();
      return;
    }
    if (active.mode === "swipe" && active.idx < active.spec.variants.length) {
      if (ev.key === "ArrowLeft" || ev.key === "1") { ev.preventDefault(); advanceSwipe("dislike", 1, -1); }
      else if (ev.key === "ArrowDown" || ev.key === "3") { ev.preventDefault(); advanceSwipe("maybe", 3, 0); }
      else if (ev.key === "ArrowRight" || ev.key === "4") { ev.preventDefault(); advanceSwipe("like", 4, 1); }
      else if (ev.key === "ArrowUp" || ev.key === "5") { ev.preventDefault(); advanceSwipe("love", 5, 1); }
    }
  }

  function renderPlayBtn() {
    const btn = modal.querySelector("#dawVqPlay");
    if (!btn) return;
    const pl = document.documentElement.lang === "pl";
    btn.classList.toggle("is-on", engine.isPlaying);
    btn.textContent = engine.isPlaying ? (pl ? "❚❚ Pauza" : "❚❚ Pause") : (pl ? "▶ Odsłuchaj" : "▶ Audition");
  }

  function startVizLoop() {
    if (!active) return;
    const tick = () => {
      if (!active) return;
      const cv = modal.querySelector("#dawVqViz");
      if (cv) {
        const c = cv.getContext("2d");
        const w = cv.width, h = cv.height;
        const tel = engine.getTelemetry(0.016);
        c.fillStyle = "#060a14";
        c.fillRect(0, 0, w, h);
        const bins = tel.freqData;
        const n = Math.min(48, bins.length);
        const bw = w / n;
        const acc = active.spec.variants[active.auditionIdx]?.accent || "#38bdf8";
        c.fillStyle = acc;
        for (let i = 0; i < n; i++) {
          const mag = (bins[i] || 0) / 255;
          const bh = Math.max(2, mag * (h - 6));
          c.globalAlpha = 0.25 + mag * 0.75;
          c.fillRect(i * bw + 1, h - bh - 2, Math.max(2, bw - 2), bh);
        }
        c.globalAlpha = 1;
      }
      active.rafId = requestAnimationFrame(tick);
    };
    if (active.rafId) cancelAnimationFrame(active.rafId);
    active.rafId = requestAnimationFrame(tick);
  }

  function bindSwipeGesture(cardEl) {
    let startX = 0, startY = 0, dx = 0, dy = 0, dragging = false;
    const stampLike = cardEl.querySelector(".is-like");
    const stampNope = cardEl.querySelector(".is-nope");
    const stampLove = cardEl.querySelector(".is-love");

    cardEl.addEventListener("pointerdown", (ev) => {
      if (ev.target.closest("button, input, textarea")) return;
      dragging = true;
      startX = ev.clientX;
      startY = ev.clientY;
      dx = 0; dy = 0;
      cardEl.classList.add("is-dragging");
      cardEl.setPointerCapture(ev.pointerId);
    });
    cardEl.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      dx = ev.clientX - startX;
      dy = ev.clientY - startY;
      const rot = Math.max(-18, Math.min(18, dx * 0.06));
      cardEl.style.transform = `translate3d(${dx}px, ${dy * 0.35}px, 0) rotate(${rot}deg)`;
      if (stampLike) stampLike.style.opacity = String(Math.max(0, Math.min(1, (dx - 25) / 80)));
      if (stampNope) stampNope.style.opacity = String(Math.max(0, Math.min(1, (-dx - 25) / 80)));
      if (stampLove) stampLove.style.opacity = String(Math.max(0, Math.min(1, (-dy - 35) / 70)));
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      cardEl.classList.remove("is-dragging");
      if (dx > 95) { advanceSwipe("like", 4, 1); return; }
      if (dx < -95) { advanceSwipe("dislike", 1, -1); return; }
      if (dy < -85 && Math.abs(dx) < 80) { advanceSwipe("love", 5, 1); return; }
      cardEl.style.transform = "";
      if (stampLike) stampLike.style.opacity = "0";
      if (stampNope) stampNope.style.opacity = "0";
      if (stampLove) stampLove.style.opacity = "0";
    };
    cardEl.addEventListener("pointerup", endDrag);
    cardEl.addEventListener("pointercancel", endDrag);
  }

  function renderQuickChips(currentText, pl) {
    const chips = pl ? QUICK_CHIPS_PL : QUICK_CHIPS_EN;
    const low = String(currentText || "").toLowerCase();
    return `<div class="daw-vq-qchips">${chips.map((lbl) => {
      const on = low.includes(lbl.toLowerCase());
      return `<button type="button" class="daw-vq-qchip ${on ? "is-on" : ""}" data-vq-chip="${escAttr(lbl)}">${escHtml(lbl)}</button>`;
    }).join("")}</div>`;
  }

  function toggleChipInText(text, chip) {
    const parts = String(text || "").split(",").map((s) => s.trim()).filter(Boolean);
    const idx = parts.findIndex((p) => p.toLowerCase() === chip.toLowerCase());
    if (idx >= 0) parts.splice(idx, 1);
    else parts.push(chip);
    return parts.join(", ");
  }

  function render() {
    if (!active) return;
    const pl = document.documentElement.lang === "pl";
    const total = active.spec.variants.length;
    const isSummary = active.mode === "swipe" && active.idx >= total;
    const curV = active.spec.variants[Math.min(active.idx, total - 1)];
    const effectiveWinId = resolveEffectiveWinner(active);
    const effectiveWinIdx = effectiveWinId ? active.spec.variants.findIndex((v) => v.id === effectiveWinId) : -1;
    const effectiveWin = effectiveWinIdx >= 0 ? active.spec.variants[effectiveWinIdx] : null;

    let bodyHtml = "";
    if (active.mode === "compare") {
      bodyHtml = `
        <div class="daw-vq-grid">
          ${active.spec.variants.map((v, i) => {
            const r = active.ratings.get(v.id);
            const isAud = i === active.auditionIdx;
            const isWin = effectiveWinId === v.id;
            const acc = v.accent || ACCENT_CYCLE[i % ACCENT_CYCLE.length];
            const letter = String.fromCharCode(65 + i);
            return `
              <div class="daw-vq-mini ${isAud ? "is-aud" : ""} ${isWin ? "is-win" : ""}" data-vq-pick="${i}" style="--vq-acc:${acc}">
                <div class="daw-vq-mini-h">
                  <b>${letter}. ${escHtml(v.title)}</b>
                  <span style="font-size:11px;color:${isAud ? acc : "#64748b"}">${isAud ? (engine.isPlaying ? "♪ LIVE" : "● SEL") : "▶"}</span>
                </div>
                ${v.subtitle ? `<div class="daw-vq-mini-sub">${escHtml(v.subtitle)}</div>` : ""}
                <div class="daw-vq-tags">${(v.tags || []).map((t) => `<span class="daw-vq-tag">${escHtml(t)}</span>`).join("")}</div>
                <div class="daw-vq-mini-bar">
                  <button type="button" class="daw-vq-pick-btn" data-vq-win="${escAttr(v.id)}" aria-pressed="${isWin}">
                    ${isWin ? (pl ? "✓ Wybrany" : "✓ Picked") : (pl ? "Wybierz ten" : "Pick this")}
                  </button>
                </div>
                <div class="daw-vq-mini-rates">
                  <button type="button" class="r-nope" data-vq-rate-id="${escAttr(v.id)}" data-vq-rate-verdict="dislike" data-vq-rate-val="1" aria-pressed="${r?.verdict === "dislike"}" title="${pl ? "Nie pasuje (1)" : "Dislike (1)"}">✕</button>
                  <button type="button" data-vq-rate-id="${escAttr(v.id)}" data-vq-rate-verdict="maybe" data-vq-rate-val="3" aria-pressed="${r?.verdict === "maybe"}" title="${pl ? "Może (3)" : "Maybe (3)"}">😐</button>
                  <button type="button" data-vq-rate-id="${escAttr(v.id)}" data-vq-rate-verdict="like" data-vq-rate-val="4" aria-pressed="${r?.verdict === "like"}" title="${pl ? "Pasuje (4)" : "Like (4)"}">♥</button>
                  <button type="button" class="r-love" data-vq-rate-id="${escAttr(v.id)}" data-vq-rate-verdict="love" data-vq-rate-val="5" aria-pressed="${r?.verdict === "love"}" title="${pl ? "Super! (5)" : "Love! (5)"}">★</button>
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <input type="text" class="daw-vq-note" id="dawVqSumNote" value="${escAttr(active.summaryNote || "")}" placeholder="${pl ? "Opcjonalna uwaga dla agenta (np. 'B ma super bas, ale wolę stopę z A')…" : "Optional note for agent (e.g. 'Love B bass, prefer A kick')…"}">
        ${renderQuickChips(active.summaryNote || "", pl)}
      `;
    } else if (isSummary) {
      bodyHtml = `
        <div class="daw-vq-summary">
          <div style="font:700 12.5px/1.3 inherit;color:#94a3b8">${pl ? "Podsumowanie Twoich ocen — kliknij wariant, aby odsłuchać i wybrać zwycięzcę:" : "Your ratings summary — click a variant to audition & choose the winner:"}</div>
          ${active.spec.variants.map((v, i) => {
            const r = active.ratings.get(v.id) || { verdict: "skipped", rating: 0, note: "" };
            const noteText = r.note || active.notes.get(v.id) || "";
            const isWin = effectiveWinId === v.id;
            const badge = r.verdict === "love" ? "★ Super" : r.verdict === "like" ? "♥ Pasuje" : r.verdict === "maybe" ? "😐 Może" : r.verdict === "dislike" ? "✕ Nie" : "—";
            return `
              <div class="daw-vq-sum-row ${isWin ? "is-win" : ""}" data-vq-sum-pick="${i}" style="cursor:pointer">
                <span style="font:800 12px/1 ui-monospace,monospace;color:${v.accent || "#38bdf8"}">${String.fromCharCode(65 + i)}</span>
                <div style="flex:1;min-width:0">
                  <div style="font:700 13px/1.2 inherit;color:#f8fafc">${escHtml(v.title)}</div>
                  ${noteText ? `<div style="font:500 11px/1.2 inherit;color:#94a3b8">"${escHtml(noteText)}"</div>` : ""}
                </div>
                <span class="daw-vq-pill">${badge}</span>
                <button type="button" class="daw-chip" data-vq-win="${escAttr(v.id)}" aria-pressed="${isWin}">${isWin ? (pl ? "✓ Wybrany" : "✓ Winner") : (pl ? "Wybierz" : "Pick")}</button>
              </div>
            `;
          }).join("")}
          <input type="text" class="daw-vq-note" id="dawVqSumNote" value="${escAttr(active.summaryNote || "")}" placeholder="${pl ? "Dodatkowa wskazówka dla agenta (opcjonalnie)…" : "Extra direction for the agent (optional)…"}">
          ${renderQuickChips(active.summaryNote || "", pl)}
        </div>
      `;
    } else {
      const acc = curV.accent || ACCENT_CYCLE[active.idx % ACCENT_CYCLE.length];
      const existingNote = active.notes.get(curV.id) ?? active.ratings.get(curV.id)?.note ?? "";
      bodyHtml = `
        <div class="daw-vq-deck">
          ${active.idx + 1 < total ? `<div class="daw-vq-ghost"></div>` : ""}
          <div class="daw-vq-card" style="--vq-acc:${acc}">
            <span class="daw-vq-stamp is-like">${pl ? "PASUJE ♥" : "LIKE ♥"}</span>
            <span class="daw-vq-stamp is-nope">${pl ? "ODPADA ✕" : "NOPE ✕"}</span>
            <span class="daw-vq-stamp is-love">${pl ? "SUPER ★" : "LOVE ★"}</span>
            <div class="daw-vq-card-top">
              <span class="daw-vq-idx">${pl ? "WARIANT" : "VARIANT"} ${String.fromCharCode(65 + active.idx)} · ${active.idx + 1} / ${total}</span>
              <button type="button" class="daw-chip" id="dawVqReplay" title="${pl ? "Odtwórz od początku fragmentu" : "Replay preview bar"}">↺ ${pl ? "Od początku" : "Replay"}</button>
            </div>
            <h4 class="daw-vq-title">${escHtml(curV.title)}</h4>
            ${curV.subtitle ? `<p class="daw-vq-desc">${escHtml(curV.subtitle)}</p>` : ""}
            <div class="daw-vq-tags">${(curV.tags || []).map((t) => `<span class="daw-vq-tag">${escHtml(t)}</span>`).join("")}</div>
            <div class="daw-vq-viz-row">
              <button type="button" class="daw-vq-play ${engine.isPlaying ? "is-on" : ""}" id="dawVqPlay">${engine.isPlaying ? (pl ? "❚❚ Pauza" : "❚❚ Pause") : (pl ? "▶ Odsłuchaj" : "▶ Audition")}</button>
              <canvas class="daw-vq-viz" id="dawVqViz" width="280" height="36"></canvas>
            </div>
            <input type="text" class="daw-vq-note" id="dawVqNote" value="${escAttr(existingNote)}" placeholder="${pl ? "Krótka uwaga do tego wariantu (albo kliknij tag poniżej)…" : "Quick note on this variant (or click a tag below)…"}">
            ${renderQuickChips(existingNote, pl)}
          </div>
        </div>
        <div class="daw-vq-actions">
          ${active.idx > 0 ? `<button type="button" class="daw-vq-act" id="dawVqBack" title="${pl ? "Poprzednia karta" : "Previous card"}">↶</button>` : ""}
          <button type="button" class="daw-vq-act is-nope" id="dawVqNope">✕ ${pl ? "Nie" : "Nope"} <span class="daw-vq-kbd">←</span></button>
          <button type="button" class="daw-vq-act is-maybe" id="dawVqMaybe">😐 ${pl ? "Może" : "Maybe"} <span class="daw-vq-kbd">↓</span></button>
          <button type="button" class="daw-vq-act is-like" id="dawVqLike">♥ ${pl ? "Pasuje" : "Like"} <span class="daw-vq-kbd">→</span></button>
          <button type="button" class="daw-vq-act is-love" id="dawVqLove">★ ${pl ? "Super!" : "Love!"} <span class="daw-vq-kbd">↑</span></button>
        </div>
      `;
    }

    const confirmLabel = effectiveWin
      ? (pl
        ? `✓ Zatwierdź: ${String.fromCharCode(65 + effectiveWinIdx)}. ${effectiveWin.title}`
        : `✓ Confirm: ${String.fromCharCode(65 + effectiveWinIdx)}. ${effectiveWin.title}`)
      : (pl ? "✓ Wyślij oceny" : "✓ Send Ratings");

    modal.innerHTML = `
      <div class="daw-vq-head">
        <div>
          <h3>✦ ${escHtml(active.spec.title || (pl ? "Quiz muzyczny" : "Musical Variants Quiz"))}</h3>
          ${active.spec.prompt ? `<p class="daw-vq-sub">${escHtml(active.spec.prompt)}</p>` : ""}
        </div>
        <div class="daw-vq-head-r">
          <div class="daw-seg" role="group" aria-label="Quiz view mode">
            <button type="button" data-vq-mode="swipe" aria-pressed="${active.mode === "swipe"}">${pl ? "Swipe" : "Swipe"}</button>
            <button type="button" data-vq-mode="compare" aria-pressed="${active.mode === "compare"}">${pl ? "Porównaj A/B" : "Compare A/B"}</button>
          </div>
          <button type="button" class="daw-btn-sec" id="dawVqClose" title="ESC">✕</button>
        </div>
      </div>
      <div class="daw-vq-stage">${bodyHtml}</div>
      <div class="daw-vq-foot">
        <span class="daw-vq-hint">${active.mode === "swipe" && !isSummary
          ? (pl ? "Przeciągnij kartę albo użyj strzałek ← ↓ → ↑ · Spacja = Pauza" : "Drag card or use arrows ← ↓ → ↑ · Space = Play/Pause")
          : (pl ? "Kliknij kartę, aby odsłuchać i wybrać · Zatwierdź, aby wysłać wynik" : "Click a card to audition & pick · Confirm to send result")}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="daw-btn-sec" id="dawVqCancel">${pl ? "Anuluj" : "Cancel"}</button>
          ${(active.mode === "compare" || isSummary)
            ? `<button type="button" class="daw-btn-sec" id="dawVqNone" title="${pl ? "Odrzuć wszystkie warianty i wyślij komentarz" : "Reject all variants and send comment"}">${pl ? "Żaden" : "None fit"}</button>
               <button type="button" class="daw-btn-play" id="dawVqConfirm">${escHtml(confirmLabel)}</button>`
            : `<button type="button" class="daw-btn-sec" id="dawVqFinishNow">${pl ? "Zakończ teraz" : "Finish Now"}</button>`}
        </div>
      </div>
    `;

    modal.querySelector("#dawVqClose")?.addEventListener("click", () => finishQuiz(true));
    modal.querySelector("#dawVqCancel")?.addEventListener("click", () => finishQuiz(true));
    modal.querySelector("#dawVqConfirm")?.addEventListener("click", () => finishQuiz(false));
    modal.querySelector("#dawVqNone")?.addEventListener("click", () => {
      if (!active) return;
      active.noneSelected = true;
      active.chosenWinnerId = null;
      finishQuiz(false);
    });
    modal.querySelector("#dawVqFinishNow")?.addEventListener("click", () => {
      if (!active) return;
      active.chosenWinnerId = pickDefaultWinner(active);
      finishQuiz(false);
    });
    modal.querySelectorAll("[data-vq-mode]").forEach((b) => {
      b.addEventListener("click", () => {
        if (!active) return;
        active.mode = b.dataset.vqMode;
        active.noneSelected = false;
        render();
      });
    });
    modal.querySelector("#dawVqSumNote")?.addEventListener("input", (ev) => {
      if (active) active.summaryNote = ev.target.value;
    });

    if (active.mode === "swipe" && !isSummary) {
      const card = modal.querySelector(".daw-vq-card");
      if (card) bindSwipeGesture(card);
      const noteEl = modal.querySelector("#dawVqNote");
      noteEl?.addEventListener("input", (ev) => {
        if (!active) return;
        active.notes.set(curV.id, ev.target.value);
        const existing = active.ratings.get(curV.id);
        if (existing) existing.note = ev.target.value;
      });
      modal.querySelectorAll("[data-vq-chip]").forEach((chipBtn) => {
        chipBtn.addEventListener("click", () => {
          if (!active) return;
          const next = toggleChipInText(active.notes.get(curV.id) || "", chipBtn.dataset.vqChip);
          active.notes.set(curV.id, next);
          const existing = active.ratings.get(curV.id);
          if (existing) existing.note = next;
          if (noteEl) noteEl.value = next;
          chipBtn.classList.toggle("is-on", next.toLowerCase().includes(chipBtn.dataset.vqChip.toLowerCase()));
        });
      });
      modal.querySelector("#dawVqPlay")?.addEventListener("click", () => { engine.togglePlay(); renderPlayBtn(); });
      modal.querySelector("#dawVqReplay")?.addEventListener("click", () => auditionVariant(active.idx, true));
      modal.querySelector("#dawVqBack")?.addEventListener("click", () => {
        if (active.idx > 0) { active.idx--; auditionVariant(active.idx, true); }
      });
      modal.querySelector("#dawVqNope")?.addEventListener("click", () => advanceSwipe("dislike", 1, -1));
      modal.querySelector("#dawVqMaybe")?.addEventListener("click", () => advanceSwipe("maybe", 3, 0));
      modal.querySelector("#dawVqLike")?.addEventListener("click", () => advanceSwipe("like", 4, 1));
      modal.querySelector("#dawVqLove")?.addEventListener("click", () => advanceSwipe("love", 5, 1));
      startVizLoop();
    } else if (active.mode === "compare") {
      modal.querySelectorAll("[data-vq-pick]").forEach((card) => {
        card.addEventListener("click", (ev) => {
          if (ev.target.closest("button")) return;
          const idx = parseInt(card.dataset.vqPick, 10);
          active.noneSelected = false;
          auditionVariant(idx, true);
        });
      });
      modal.querySelectorAll("[data-vq-win]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.vqWin;
          active.noneSelected = false;
          active.chosenWinnerId = id;
          const cur = active.ratings.get(id);
          if (!cur || cur.rating < 4) recordVerdict(id, "like", 4);
          const idx = active.spec.variants.findIndex((v) => v.id === id);
          if (idx >= 0) auditionVariant(idx, true);
          else render();
        });
      });
      modal.querySelectorAll("[data-vq-rate-id]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.vqRateId;
          const verdict = btn.dataset.vqRateVerdict;
          const rating = parseInt(btn.dataset.vqRateVal, 10);
          active.noneSelected = false;
          recordVerdict(id, verdict, rating);
          if (rating >= 4) active.chosenWinnerId = id;
          else if (active.chosenWinnerId === id && rating <= 2) active.chosenWinnerId = pickDefaultWinner(active);
          render();
        });
      });
      modal.querySelectorAll("[data-vq-chip]").forEach((chipBtn) => {
        chipBtn.addEventListener("click", () => {
          if (!active) return;
          active.summaryNote = toggleChipInText(active.summaryNote || "", chipBtn.dataset.vqChip);
          const sumEl = modal.querySelector("#dawVqSumNote");
          if (sumEl) sumEl.value = active.summaryNote;
          chipBtn.classList.toggle("is-on", active.summaryNote.toLowerCase().includes(chipBtn.dataset.vqChip.toLowerCase()));
        });
      });
    } else if (isSummary) {
      modal.querySelectorAll("[data-vq-sum-pick]").forEach((row) => {
        row.addEventListener("click", (ev) => {
          if (ev.target.closest("button")) return;
          const idx = parseInt(row.dataset.vqSumPick, 10);
          auditionVariant(idx, true);
        });
      });
      modal.querySelectorAll("[data-vq-win]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.vqWin;
          active.noneSelected = false;
          active.chosenWinnerId = id;
          const cur = active.ratings.get(id);
          if (!cur || cur.rating < 4) recordVerdict(id, "like", 4);
          const idx = active.spec.variants.findIndex((v) => v.id === id);
          if (idx >= 0) auditionVariant(idx, true);
        });
      });
      modal.querySelectorAll("[data-vq-chip]").forEach((chipBtn) => {
        chipBtn.addEventListener("click", () => {
          if (!active) return;
          active.summaryNote = toggleChipInText(active.summaryNote || "", chipBtn.dataset.vqChip);
          const sumEl = modal.querySelector("#dawVqSumNote");
          if (sumEl) sumEl.value = active.summaryNote;
          chipBtn.classList.toggle("is-on", active.summaryNote.toLowerCase().includes(chipBtn.dataset.vqChip.toLowerCase()));
        });
      });
    }
  }

  function presentVariants(spec = {}) {
    if (active) finishQuiz(true);
    const list = Array.isArray(spec.variants) ? spec.variants.filter((v) => v && v.title).slice(0, 8) : [];
    if (list.length < 2) {
      return Promise.reject(new Error("music_present_variants requires at least 2 variants."));
    }
    const normVariants = list.map((v, i) => ({
      id: String(v.id || `variant_${i + 1}`),
      title: String(v.title),
      subtitle: v.subtitle ? String(v.subtitle) : "",
      tags: Array.isArray(v.tags) ? v.tags.slice(0, 5).map(String) : [],
      accent: v.accent || ACCENT_CYCLE[i % ACCENT_CYCLE.length],
      patch: v.patch || {},
    }));
    const snap0 = engine.getSnapshot();
    const baselineJson = engine.exportProjectJson();
    const respectMuteSolo = spec.respectMuteSolo === true;
    const auditionBaselineJson = respectMuteSolo ? baselineJson : buildAuditionBaseline(baselineJson);
    const quizId = `quiz_${++quizSeq}_${Date.now().toString(36)}`;

    active = {
      quizId,
      startedAt: Date.now(),
      spec: {
        title: spec.title || "Pick Your Favorite Variant",
        prompt: spec.prompt || "",
        mode: spec.mode === "compare" ? "compare" : "swipe",
        previewBar: typeof spec.previewBar === "number" ? spec.previewBar : Math.max(0, (snap0.currentBar || 1) - 1),
        autoApplyWinner: spec.autoApplyWinner !== false,
        respectMuteSolo,
        variants: normVariants,
      },
      baselineJson,
      auditionBaselineJson,
      wasPlaying: snap0.playing,
      prevBar: Math.max(0, (snap0.currentBar || 1) - 1),
      mode: spec.mode === "compare" ? "compare" : "swipe",
      idx: 0,
      auditionIdx: 0,
      auditionStartedAt: Date.now(),
      auditionedIds: new Set(),
      listenMs: new Map(),
      ratings: new Map(),
      notes: new Map(),
      summaryNote: "",
      chosenWinnerId: null,
      noneSelected: false,
      animating: false,
      waiters: [],
      rafId: 0,
    };

    backdrop.hidden = false;
    document.addEventListener("keydown", onKeyDown, true);
    auditionVariant(0, true);

    if (spec.wait === false) {
      return Promise.resolve(buildPendingPayload(active));
    }
    const rawTimeout = typeof spec.timeoutMs === "number" ? spec.timeoutMs : 15000;
    const waitMs = rawTimeout <= 0 ? Infinity : Math.max(500, Math.min(120000, rawTimeout));
    return waitForActive(active, waitMs);
  }

  function getVariantResult(opts = {}) {
    const quizId = opts?.quizId ? String(opts.quizId) : null;
    const rawWait = typeof opts?.waitMs === "number" ? opts.waitMs : 0;
    const waitMs = rawWait > 0 ? Math.max(250, Math.min(120000, rawWait)) : 0;

    if (quizId && completedById.has(quizId)) {
      return Promise.resolve(completedById.get(quizId));
    }
    if (active && (!quizId || active.quizId === quizId)) {
      if (waitMs > 0) return waitForActive(active, waitMs);
      return Promise.resolve(buildPendingPayload(active));
    }
    if (quizId) {
      return Promise.resolve({
        status: "not_found",
        quizId,
        lastResult,
      });
    }
    if (lastResult) {
      return Promise.resolve(lastResult);
    }
    return Promise.resolve({
      status: "idle",
      quizId: null,
      lastResult: null,
    });
  }

  function submitActive(decision = {}) {
    if (!active) return null;
    if (Array.isArray(decision.ratings)) {
      for (const r of decision.ratings) {
        if (r && r.id) {
          recordVerdict(
            r.id,
            r.verdict || (r.rating >= 5 ? "love" : r.rating >= 4 ? "like" : r.rating <= 1 ? "dislike" : "maybe"),
            Number(r.rating ?? 3),
            r.note
          );
        }
      }
    }
    if (decision.noneSelected === true) {
      active.noneSelected = true;
      active.chosenWinnerId = null;
    } else if (decision.winnerId) {
      active.noneSelected = false;
      active.chosenWinnerId = decision.winnerId;
    }
    if (typeof decision.summaryComment === "string") active.summaryNote = decision.summaryComment;
    finishQuiz(decision.cancel === true);
    return lastResult;
  }

  function onQuizComplete(cb) {
    if (typeof cb !== "function") return () => {};
    completeListeners.add(cb);
    return () => completeListeners.delete(cb);
  }

  return {
    presentVariants,
    getVariantResult,
    waitForResult: (opts = {}) => getVariantResult({ waitMs: 20000, ...opts }),
    getLastResult: () => lastResult,
    onQuizComplete,
    isActive: () => !!active,
    getActiveQuiz: () => active ? {
      quizId: active.quizId,
      title: active.spec.title,
      mode: active.mode,
      index: active.idx,
      auditionIndex: active.auditionIdx,
      progress: buildProgress(active),
      variants: active.spec.variants.map((v) => ({ id: v.id, title: v.title })),
    } : null,
    submitActive,
    openDemo: () => presentVariants(buildDemoQuizSpec(engine)),
  };
}
