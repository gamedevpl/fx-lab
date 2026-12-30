import { smoothstep, clamp } from "../../src/gl-utils.js";
import { makeRenderer } from "./renderer.js";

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

function controls(edit, save) {
  const root = document.createElement("section");
  root.className = "slalom-controls";
  root.hidden = true;
  const css = document.createElement("style");
  css.textContent = `
    .slalom-controls{margin:4px 0 9px;min-width:min(330px,78vw)}
    .slalom-controls label{display:grid;align-items:center;gap:12px;grid-template-columns:66px 1fr 61px;min-height:27px;font:700 13px var(--sans)}
    .slalom-controls input{width:100%;margin:0;min-width:0;height:24px;accent-color:var(--amber);cursor:ew-resize;touch-action:pan-y}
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
    @media(max-height:500px){
      .card.has-slalom{width:min(43%,430px);max-height:calc(100dvh - 114px)}
      .slalom-controls{min-width:0}
    }`;
  root.append(css);
  const rows = ranges.map(([name,en,pl,min,max,step]) => {
    const row = document.createElement("label");
    const text = document.createElement("span");
    const range = document.createElement("input");
    const value = document.createElement("output");
    Object.assign(range,{id:"slalom-"+name,type:"range",min,max,step});
    range.addEventListener("input", () => edit(name,Number(range.value)));
    range.addEventListener("change",save);
    row.append(text,range,value);
    root.append(row);
    return {name,en,pl,row,text,range,value};
  });
  const card = document.getElementById("card");
  card.querySelector(".row").before(root);
  let language;
  return {
    setLanguage(lang) {
      language = lang;
      for (const r of rows) r.text.textContent = r[lang];
    },
    setVisible(show) {
      root.hidden = !show;
      card.classList.toggle("has-slalom",show);
    },
    show(state,stage) {
      for (const r of rows) {
        const n = state[r.name];
        r.row.hidden = stage < 2 && r.name !== "frame";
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
    if (key === "frame") {
      time = value / 64;
      setPaused(true);
    }
    if (key === "size") autoSize = false;
    state[key] = value;
  }, syncUrl);
  function enterStep(next) {
    stage = next;
    orbit = autoSize = stage === 4;
    Object.assign(cam,defaultCamera);
    if (stage === 2) Object.assign(cam,{yaw:.56,pitch:.1});
    state.density = 1;
    state.size = stage < 2 ? 1 : .34;
  }
  function stopOrbit() {
    orbit = false;
    cam.yaw = state.yaw;
    cam.pitch = state.pitch;
    document.getElementById("actionBtn").setAttribute("aria-pressed","false");
  }
  return {
    id:"slalom", defaultCamera, maxPixels:1900000,
    getTechBadge: i => ["Optical flow","RGB-D","Point sprites","Coverage","WebGL2"][i],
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
      if (orbit) stopOrbit();
      else {
        orbit = true;
        if (stage === 4) autoSize = true;
      }
      syncUrl();
    },
    onPointerDown() {
      if (orbit) { stopOrbit(); syncUrl(); }
      return false;
    },
    update(dt,frozen) {
      if (!frozen) time = (time + dt/duration) % 1;
    },
    render(w,h,step,split,camera) {
      cam = camera;
      const shot = pass(time);
      state.frame = Math.min(63,time*64);
      state.yaw = orbit ? shot.yaw : cam.yaw;
      state.pitch = orbit ? shot.pitch : cam.pitch;
      if (autoSize) state.size = shot.size;
      ui.show(state,stage);
      draw(w,h,split.enabled ? step.compareRight : stage,split,cam,state);
    },
    applyUrlParams(params) {
      if (params.get("orbit")==="0") orbit = false;
      if (params.get("orbit")==="1" && stage>=2) orbit = true;
      for (const [name,,,min,max] of ranges) {
        if (!params.has(name)) continue;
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
        size: autoSize || stage<2 ? null : state.size.toFixed(2),
        density: state.density===1 ? null : state.density.toFixed(2),
        frame: paused ? Math.min(63,time*64).toFixed(2) : null,
      };
    },
    getDebugState: () => ({ ...state, orbit, autoSize, stage, paused }),
  };
}
