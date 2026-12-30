import { smoothstep, clamp } from "../../src/gl-utils.js";
import { makeRenderer } from "./renderer.js?v=2";
import { SIZE_ONLY } from "./lesson.js?v=2";

const duration = 8;
const ranges = [
  ["size", "Disc size", "Rozmiar", .2, 2.5, .01],
  ["density", "Density", "Gęstość", .08, 1, .01],
  ["frame", "Time", "Czas", 0, 63, .05],
];

export function pass(t) {
  const turn = 1 - smoothstep(.08,.33,t) + smoothstep(.72,.96,t);
  const fill = smoothstep(.39,.55,t) - smoothstep(.72,.92,t);
  return { yaw: turn*.62, pitch: turn*.17, size: .34 + .66*fill };
}

// Keep the reference camera independent of drag, zoom and orbit state.
export function viewFor(stage, time, camera, orbit) {
  if (stage === SIZE_ONLY) return { yaw:0, pitch:0, dist:1 };
  const {yaw,pitch} = orbit ? pass(time) : camera;
  return { yaw, pitch, dist:camera.dist };
}

const icons = {
  size: '<circle cx="4" cy="12" r="2" fill="currentColor"/><circle cx="15" cy="12" r="6"/>',
  density: '<path stroke-width="3.5" stroke-dasharray=".1 6.9" d="M5 5h15M5 12h15M5 19h15"/>',
  frame: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  restore: '<path d="M4 5v6h6M4 11a8 8 0 1 1 2 7"/>',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

function controls(edit, save) {
  const root = document.createElement("section");
  root.className = "slalom-controls";
  root.hidden = true;
  const css = document.createElement("style");
  css.textContent = `
    .slalom-controls{margin:4px 0 9px;min-width:min(330px,78vw)}
    .slalom-controls svg{width:16px;height:16px;flex:none}
    .slalom-controls label{display:grid;align-items:center;gap:9px;grid-template-columns:16px 54px 1fr 58px;min-height:29px;font:700 13px var(--sans)}
    .slalom-controls label svg{color:var(--amber)}
    .slalom-track{position:relative;display:flex;min-width:0}
    .slalom-track[data-size]::after{content:"";position:absolute;bottom:0;height:5px;width:2px;left:calc(7px + (100% - 16px)*var(--target));background:var(--mint);pointer-events:none}
    .slalom-controls input{width:100%;margin:0;min-width:0;height:26px;accent-color:var(--amber);cursor:ew-resize;touch-action:pan-y}
    .slalom-lock,.slalom-lock button{display:flex;align-items:center;gap:6px}
    .slalom-lock{margin:8px 0 4px;color:var(--paper);font:700 12px var(--sans)}
    .slalom-lock svg{color:var(--mint)}
    .slalom-lock button{margin-left:auto;color:var(--mint);padding:4px 8px;min-height:28px;font:700 12px var(--pix)}
    body:has(.slalom-controls:not([hidden]) .slalom-lock:not([hidden])) #c{cursor:default}
    .slalom-controls output{text-align:right;font:700 13px var(--pix);color:var(--mint)}
    .card.has-slalom.is-collapsed #pauseBtn,.card.has-slalom.is-collapsed #resetBtn{display:inline-block}
    .card.has-slalom.is-collapsed .step-sources{display:flex;margin:4px 0;color:var(--muted);font-size:11px}
    .card.has-slalom.is-collapsed .step-sources span:first-child{display:none}
    .card.has-slalom{max-height:calc(100dvh - 138px);overflow:auto}
    @media(max-width:780px){
      .card.has-slalom:not(.is-collapsed){max-height:52dvh}
      .card.has-slalom.is-collapsed #prev,.card.has-slalom.is-collapsed #next,.card.has-slalom.is-collapsed #count{display:none}
      .card.has-slalom.is-collapsed .row button{flex:1}
    }
    @media(max-width:380px){
      main:has(.has-slalom) .chapters button{padding-inline:5px}
    }
    @media(max-height:500px){
      .card.has-slalom{width:min(43%,430px);max-height:calc(100dvh - 114px)}
      .slalom-controls{min-width:0}
    }`;
  root.append(css);
  const lock = document.createElement("div");
  lock.className = "slalom-lock";
  lock.hidden = true;
  lock.innerHTML = `${icon("lock")}<span></span><button type="button" id="slalom-match">${icon("restore")}<span></span></button>`;
  const match = lock.querySelector("button");
  match.addEventListener("click", () => { edit("size",1); save(); });
  root.append(lock);
  const rows = ranges.map(([name,en,pl,min,max,step]) => {
    const row = document.createElement("label");
    const text = document.createElement("span");
    const range = document.createElement("input");
    const value = document.createElement("output");
    Object.assign(range,{id:"slalom-"+name,type:"range",min,max,step});
    range.addEventListener("input", () => edit(name,Number(range.value)));
    range.addEventListener("change",save);
    const track = document.createElement("span");
    track.className = "slalom-track";
    if (name === "size") {
      track.dataset.size = "";
      track.style.setProperty("--target", (1-min)/(max-min));
    }
    track.append(range);
    row.htmlFor = range.id;
    row.innerHTML = icon(name);
    row.append(text,track,value);
    root.append(row);
    return {name,en,pl,row,text,range,value};
  });
  const card = document.getElementById("card");
  card.querySelector(".row").before(root);
  let language;
  return {
    setLanguage(lang) {
      language = lang;
      const pl = lang === "pl";
      lock.querySelector("span").textContent = pl ? "Kamera 0° · Gęstość 100%" : "Camera 0° · Density 100%";
      match.querySelector("span").textContent = pl ? "1,00×" : "1.00×";
      match.title = pl ? "Przywróć rozmiar 1,00×" : "Restore size to 1.00×";
      match.setAttribute("aria-label",match.title);
      for (const r of rows) {
        r.text.textContent = r[lang];
        r.range.setAttribute("aria-label",r[lang]);
      }
    },
    setVisible(show) {
      root.hidden = !show;
      card.classList.toggle("has-slalom",show);
    },
    setStage(stage) {
      lock.hidden = stage !== SIZE_ONLY;
      for (const r of rows) {
        r.row.hidden = stage === SIZE_ONLY ? r.name !== "size" : stage < 2 && r.name !== "frame";
      }
    },
    show(state) {
      for (const r of rows) {
        if (r.row.hidden) continue;
        const n = state[r.name];
        const str = r.name === "density" ? Math.round(n*100)+"%" :
          r.name === "size" ? n.toFixed(2)+"×" : (n/64*duration).toFixed(2)+" s";
        const label = language === "pl" ? str.replace(".",",") : str;
        if (r.value.textContent !== label) {
          r.value.textContent = label;
          r.range.value = String(n);
          r.range.setAttribute("aria-valuetext",label);
        }
      }
    },
  };
}

export async function createSlalomEffect(gl,{ setPaused, syncUrl }) {
  const draw = await makeRenderer(gl);
  const defaultCamera = {
    yaw:0, pitch:0, dist:1, lookY:0, fovDeg:45,
    minPitch:-.48, maxPitch:.67, minDist:.48, maxDist:1.55, autoOrbitSpeed:0,
  };
  let stage = 4, time = 0, orbit = true, autoSize = true, cam, paused = false;
  const state = { frame:0, yaw:0, pitch:0, size:.34, density:1 };
  const ui = controls((key,value) => {
    if (stage === SIZE_ONLY && key !== "size") return;
    if (key === "frame") {
      time = value / 64;
      setPaused(true);
    }
    if (key === "size") autoSize = false;
    state[key] = value;
  }, syncUrl);
  function enterStep(next) {
    stage = next;
    ui.setStage(stage);
    orbit = autoSize = stage === 4;
    Object.assign(cam,defaultCamera);
    if (stage === 2) Object.assign(cam,{yaw:.56,pitch:.1});
    state.density = 1;
    state.size = stage < 2 || stage === SIZE_ONLY ? 1 : .34;
  }
  function stopOrbit() {
    orbit = false;
    cam.yaw = state.yaw;
    cam.pitch = state.pitch;
    document.getElementById("actionBtn").setAttribute("aria-pressed","false");
  }
  return {
    id:"slalom", defaultCamera, maxPixels:1900000,
    getTechBadge: i => ["Optical flow","RGB-D","Point sprites","Coverage","WebGL2","0° · 100%"][i],
    setLanguage:ui.setLanguage,
    setVisible:ui.setVisible,
    onReset(camera) {
      cam = camera;
      time = 0;
      enterStep(stage);
      setPaused(false);
      syncUrl();
    },
    onPause(flag) { paused = flag; syncUrl(); },
    enterStep,
    isActionActive: () => orbit,
    triggerAction() {
      if (stage === SIZE_ONLY) return;
      if (orbit) stopOrbit();
      else {
        orbit = true;
        if (stage === 4) autoSize = true;
      }
      syncUrl();
    },
    onPointerDown() {
      if (stage === SIZE_ONLY) return true;
      if (orbit) { stopOrbit(); syncUrl(); }
      return false;
    },
    update(dt,frozen) {
      if (!frozen) time = (time + dt/duration) % 1;
    },
    render(w,h,step,split,camera) {
      cam = camera;
      state.frame = Math.min(63,time*64);
      Object.assign(state,viewFor(stage,time,cam,orbit));
      if (autoSize) state.size = pass(time).size;
      ui.show(state);
      draw(w,h,split.enabled ? step.compareRight : stage,split,state);
    },
    applyUrlParams(params) {
      if (params.get("orbit")==="0") orbit = false;
      if (params.get("orbit")==="1" && stage>=2 && stage!==SIZE_ONLY) orbit = true;
      for (const [name,,,min,max] of ranges) {
        if (!params.has(name) || (stage === SIZE_ONLY && name === "density")) continue;
        const num = Number(params.get(name));
        if (!Number.isFinite(num)) continue;
        state[name] = clamp(num,min,max);
        if (name === "size") autoSize = false;
        if (name === "frame") {
          time = state.frame/64;
          setPaused(true);
        }
      }
    },
    getUrlParams() {
      return {
        orbit: orbit !== (stage===4) ? Number(orbit) : null,
        size: autoSize || stage<2 || (stage===SIZE_ONLY && state.size===1) ? null : state.size.toFixed(2),
        density: state.density===1 ? null : state.density.toFixed(2),
        frame: paused ? Math.min(63,time*64).toFixed(2) : null,
      };
    },
    getDebugState: () => ({ ...state, orbit, autoSize, stage, paused }),
  };
}
