import { smoothstep, clamp } from "../../src/gl-utils.js";
import { makeRenderer } from "./renderer.js?v=4";
import { slalomLesson, SIZE_ONLY, ANGLE_ONLY, FREE, DEMO } from "./lesson.js?v=4";

const duration = 8;
const degrees = Math.PI / 180;
const angleLimit = 60;
const ranges = [
  ["angle", "Angle", "Kąt", -angleLimit, angleLimit, 1],
  ["size", "Disc size", "Rozmiar", .2, 2.5, .01],
  ["density", "Density", "Gęstość", .08, 1, .01],
  ["frame", "Time", "Czas", 0, 63, .05],
];

export function pass(t) {
  const turn = 1 - smoothstep(.08,.33,t) + smoothstep(.72,.96,t);
  const fill = smoothstep(.39,.55,t) - smoothstep(.72,.92,t);
  return { yaw: turn*.62, pitch: turn*.17, size: .65 + .35*fill };
}

// The renderer receives only the parameters exposed by the active mode.
// The same constraints apply to touch, slider, keyboard and URL edits.
export function viewFor(stage, time, camera, settings = {}) {
  const view = { yaw:0, pitch:0, dist:1, size:1, density:1 };
  if (stage === DEMO) return { ...view, ...pass(time) };
  if (stage === ANGLE_ONLY || stage === FREE) {
    view.yaw = clamp(camera.yaw, -angleLimit*degrees, angleLimit*degrees);
  }
  if (stage === SIZE_ONLY || stage === FREE) view.size = settings.size ?? 1;
  if (stage === FREE) {
    view.pitch = camera.pitch;
    view.dist = camera.dist;
    view.density = settings.density ?? 1;
  }
  return view;
}

const icons = {
  angle: '<path d="M3 19h18M3 19 17 4M10 12a10 10 0 0 1 3 7"/><circle cx="3" cy="19" r="1"/>',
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
    .slalom-track[data-target]::after{content:"";position:absolute;bottom:0;height:5px;width:2px;left:calc(7px + (100% - 16px)*var(--target));background:var(--mint);pointer-events:none}
    .slalom-controls input{width:100%;margin:0;min-width:0;height:26px;accent-color:var(--amber);cursor:ew-resize;touch-action:pan-y}
    .slalom-lock,.slalom-lock button{display:flex;align-items:center;gap:6px}
    .slalom-lock{margin:8px 0 4px;color:var(--paper);font:700 12px var(--sans)}
    .slalom-lock svg{color:var(--mint)}
    .slalom-lock button{margin-left:auto;color:var(--mint);padding:4px 8px;min-height:28px;font:700 12px var(--pix)}
    .slalom-readout{display:flex;align-items:center;gap:7px;color:var(--mint);margin:7px 0;font:700 12px var(--pix)}
    .slalom-readout span{display:inline-flex;align-items:center;gap:6px;min-width:76px}
    .slalom-readout svg{color:var(--amber)}
    main:has(.has-slalom) #c{cursor:default}
    main:has(.has-slalom[data-view="angle"]) #c{cursor:ew-resize}
    main:has(.has-slalom[data-view="free"]) #c{cursor:grab}
    main:has(.has-slalom[data-view="free"]) #c.dragging{cursor:grabbing}
    @media(min-width:781px){
      main:has(.has-slalom) .chapters button:nth-child(odd):not(:first-child){margin-left:10px}
    }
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
    @media(max-width:420px){
      main:has(.has-slalom) .chapters{gap:5px}
      main:has(.has-slalom) .chapters button{padding-inline:clamp(4px,calc(7vw - 18px),10px);align-items:center;flex:1 0 auto}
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
  let mode = slalomLesson.defaultStep, language = "en";
  match.addEventListener("click", () => {
    if (mode === ANGLE_ONLY) edit("angle",0);
    else edit("size",1);
    save();
  });
  const readout = document.createElement("div");
  readout.className = "slalom-readout";
  readout.innerHTML = `<span>${icon("angle")}<b></b></span><span>${icon("size")}<b></b></span>`;
  const [angleValue,sizeValue] = readout.querySelectorAll("b");
  root.append(lock,readout);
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
    if (name === "size" || name === "angle") {
      const target = name === "size" ? 1 : 0;
      track.dataset.target = target;
      track.style.setProperty("--target", (target-min)/(max-min));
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
  function localize() {
    const pl = language === "pl";
    const angle = mode === ANGLE_ONLY;
    const size = pl ? "1,00×" : "1.00×";
    const fixed = angle ? (pl ? "Rozmiar " : "Size ") + size : (pl ? "Kamera 0°" : "Camera 0°");
    lock.querySelector("span").textContent = fixed + (pl ? " · Gęstość 100%" : " · Density 100%");
    match.querySelector("span").textContent = angle ? "0°" : size;
    match.title = angle
      ? (pl ? "Przywróć kąt 0°" : "Reset angle to 0°")
      : (pl ? "Przywróć rozmiar 1,00×" : "Restore size to 1.00×");
    match.setAttribute("aria-label",match.title);
    for (const r of rows) {
      r.text.textContent = r[language];
      r.range.setAttribute("aria-label",r[language]);
    }
  }
  function format(key,n) {
    if (key === "angle") return Math.round(n) + "°";
    if (key === "density") return Math.round(n*100) + "%";
    const value = key === "size" ? n.toFixed(2)+"×" : (n/64*duration).toFixed(2)+" s";
    return language === "pl" ? value.replace(".",",") : value;
  }
  return {
    setLanguage(lang) {
      language = lang;
      localize();
    },
    setVisible(show) {
      root.hidden = !show;
      card.classList.toggle("has-slalom",show);
      if (!show) delete card.dataset.view;
    },
    setStage(stage) {
      mode = stage;
      const { slug,controls } = slalomLesson.steps[stage];
      card.dataset.view = slug;
      lock.hidden = stage !== SIZE_ONLY && stage !== ANGLE_ONLY;
      readout.hidden = stage !== DEMO;
      for (const r of rows) r.row.hidden = !controls.includes(r.name);
      localize();
    },
    show(state) {
      if (!readout.hidden) {
        angleValue.textContent = format("angle",state.angle);
        sizeValue.textContent = format("size",state.size);
      }
      for (const r of rows) {
        if (r.row.hidden) continue;
        const n = state[r.name];
        const label = format(r.name,n);
        if (r.value.textContent !== label) {
          r.value.textContent = label;
          r.range.value = String(n);
          r.range.setAttribute("aria-valuetext",label);
        }
      }
    },
  };
}

export async function createSlalomEffect(gl,{ setPaused, syncUrl, setSplit, selectStep }) {
  const draw = await makeRenderer(gl);
  const defaultCamera = {
    yaw:0, pitch:0, dist:1, lookY:0, fovDeg:45,
    minPitch:-.48, maxPitch:.67, minDist:.48, maxDist:1.55, autoOrbitSpeed:0,
  };
  let stage = slalomLesson.defaultStep, time = 0, cam, paused = false, drag = null;
  const settings = { size:1, density:1 };
  const state = {};
  const ui = controls(edit, syncUrl);

  function edit(key,value) {
    if (!slalomLesson.steps[stage].controls.includes(key)) return;
    if (key === "frame") {
      time = value / 64;
      setPaused(true);
    } else if (key === "angle") cam.yaw = value * degrees;
    else settings[key] = value;
  }

  function match() {
    Object.assign(cam,defaultCamera);
    settings.size = settings.density = 1;
  }
  function enterStep(next) {
    stage = next;
    drag = null;
    match();
    ui.setStage(stage);
  }
  function takeOver() {
    const shot = pass(time);
    selectStep(FREE);
    cam.yaw = shot.yaw;
    cam.pitch = shot.pitch;
    settings.size = shot.size;
    syncUrl();
  }

  return {
    id:"slalom", defaultCamera, maxPixels:1900000,
    getTechBadge: i => ["Optical flow","RGB-D","0° · 100%","1× · 100%","WebGL2","WebGL2"][i],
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
    triggerAction(id) {
      if (stage === DEMO && id === "takeover") takeOver();
      if (stage === FREE && id === "match") { match(); syncUrl(); }
    },
    onPointerDown(x,y) {
      if (stage === ANGLE_ONLY || stage === FREE) drag = {x,y,yaw:cam.yaw,pitch:cam.pitch};
      return true;
    },
    onPointerMove(x,y) {
      if (!drag) return false;
      const angle = clamp(Math.round(drag.yaw/degrees + (x-drag.x)*85),-angleLimit,angleLimit);
      edit("angle",angle);
      if (stage === FREE) cam.pitch = clamp(drag.pitch + (drag.y-y)*1.1,cam.minPitch,cam.maxPitch);
      return true;
    },
    onPointerUp() {
      if (drag) syncUrl();
      drag = null;
    },
    onWheel() { if (stage === FREE) syncUrl(); },
    onPinch() { if (stage === FREE) syncUrl(); },
    update(dt,frozen) {
      if (!frozen) time = (time + dt/duration) % 1;
    },
    render(w,h,step,split,camera) {
      cam = camera;
      Object.assign(state,viewFor(stage,time,cam,settings));
      state.frame = Math.min(63,time*64);
      state.angle = Math.round(state.yaw/degrees);
      ui.show(state);
      draw(w,h,split.enabled ? step.compareRight : stage,split,state);
    },
    applyUrlParams(params) {
      // Preserve the old split-screen Match links in the combined free view.
      const legacy = params.get("step")?.toLowerCase();
      if (stage === FREE && (legacy === "4" || legacy === "sl4")) {
        settings.size = .34;
        if (!params.has("split")) setSplit(true);
      }
      if (stage === FREE && (legacy === "3" || legacy === "sl3")) {
        settings.size = .34;
        cam.yaw = .56;
        cam.pitch = .1;
      }
      for (const [name,,,min,max] of ranges) {
        if (!params.has(name)) continue;
        const n = Number(params.get(name));
        if (!Number.isFinite(n)) continue;
        if (name === "frame") {
          time = clamp(n,min,max)/64;
          setPaused(true);
        } else edit(name,clamp(n,min,max));
      }
      if (stage === FREE) {
        for (const [name,min,max] of [["pitch",cam.minPitch,cam.maxPitch],["dist",cam.minDist,cam.maxDist]]) {
          const n = Number(params.get(name));
          if (params.has(name) && Number.isFinite(n)) cam[name] = clamp(n,min,max);
        }
      }
    },
    getUrlParams() {
      const free = stage === FREE;
      return {
        angle: (free || stage===ANGLE_ONLY) && cam.yaw ? +(cam.yaw/degrees).toFixed(2) : null,
        pitch: free && cam.pitch ? +cam.pitch.toFixed(4) : null,
        dist: free && cam.dist!==1 ? +cam.dist.toFixed(4) : null,
        size: (free || stage===SIZE_ONLY) && settings.size!==1 ? settings.size.toFixed(2) : null,
        density: free && settings.density!==1 ? settings.density.toFixed(2) : null,
        frame: paused ? Math.min(63,time*64).toFixed(2) : null,
      };
    },
    getDebugState: () => ({ ...state, orbit:stage===DEMO, autoSize:stage===DEMO, stage, paused }),
  };
}
