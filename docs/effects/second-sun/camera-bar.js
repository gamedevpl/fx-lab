import { cameraModes } from "./src/camera.js";

const labels = {
  en: ["Ground","Valley","Film","Orbit","Free","Camera","Front","West","Rear","East","Find plume","Drag to orbit · Scroll to zoom"],
  pl: ["Droga","Dolina","Film","Orbita","Lot","Kamera","Przód","Zachód","Tył","Wschód","Znajdź chmurę","Przeciągnij, by obrócić · Rolka przybliża"],
};

// Draw at the same pixel scale as the FX Lab toolbar.
const icons = [
  "M6 1h4v3h2v4h2v4h1v3H9v-3H7v3H1v-3h1V8h2V4h2zM7 3v3h2V3zM7 8v2h2V8z",
  "M1 12h1V9h2V6h2V3h2v3h2v2h1V6h2v3h1v3h1v2H1zM6 7v2h2V7z",
  "M1 2h14v12H1zM3 4v2h2V4zM3 10v2h2v-2zM11 4v2h2V4zM11 10v2h2v-2zM7 5v6l4-3z",
  "M4 1h8v2h2v2h2v6h-2v2h-2v2H4v-2H2v-2H0V5h2V3h2zM4 3v2H2v6h2v2h8v-2h2V5h-2V3zM6 6h4v4H6zM0 6h4v4H0z",
  "M1 7h3V6h3V5h3V4h3V3h2v3h-1v3h-1v3h-1v3h-2v-2H9v-2H7V9H1z",
];
const bearings = [0,-Math.PI/2,Math.PI,Math.PI/2];

export function cameraBar({camera,setCamera,focus,orbit}) {
  const bar=document.createElement("div");
  bar.className="sun-cameras";
  bar.setAttribute("role","group");
  bar.innerHTML=`
    <div class="sun-modes">${cameraModes.map((mode,i)=>`
      <button type="button" data-camera="${mode}" aria-keyshortcuts="${i+1}">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="${icons[i]}"/></svg>
        <span></span><kbd>${i+1}</kbd>
      </button>`).join("")}</div>
    <div class="sun-bearings" hidden>${bearings.map((angle,i)=>`
      <button type="button" data-side="${i}"></button>`).join("")}</div>
    <button class="sun-focus" type="button" aria-keyshortcuts="F" hidden>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 6V1h5v2H3v3zM15 6V1h-5v2h3v3zM1 10v5h5v-2H3v-3zM15 10v5h-5v-2h3v-3zM6 6h4v4H6z"/></svg>
      <span></span><kbd>F</kbd>
    </button>`;
  const modes=[...bar.querySelectorAll("[data-camera]")];
  const sides=[...bar.querySelectorAll("[data-side]")];
  const snap=bar.querySelector(".sun-focus"), angles=bar.querySelector(".sun-bearings");
  modes.forEach(b=>b.onclick=()=>setCamera(b.dataset.camera));
  sides.forEach((b,i)=>b.onclick=()=>orbit(bearings[i]));
  snap.onclick=focus;
  let mode,side;
  return {
    bar,
    translate(lang) {
      const t=labels[lang];
      bar.setAttribute("aria-label",t[5]);
      modes.forEach((b,i)=>{
        b.querySelector("span").textContent=t[i];
        b.setAttribute("aria-label",t[i]);
        b.title=t[i]+" ("+(i+1)+")";
      });
      sides.forEach((b,i)=>b.textContent=t[6+i]);
      angles.title=t[11];
      snap.querySelector("span").textContent=t[10];
    },
    update() {
      if(mode!==camera.mode) {
        mode=camera.mode;
        modes.forEach(b=>b.setAttribute("aria-pressed",String(mode===b.dataset.camera)));
        angles.hidden=mode!=="orbit";
        snap.hidden=mode!=="free";
      }
      if(mode!=="orbit") return;
      const next=bearings.findIndex(a=>Math.cos(camera.azimuth-a)>.998);
      if(side===next) return;
      side=next;
      sides.forEach((b,i)=>b.setAttribute("aria-pressed",String(side===i)));
    },
  };
}
