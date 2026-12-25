import { cameraModes } from "./scene/camera.js";
import { range } from "./src/blast.js";
import { waveTime, rates, sliderPosition, sliderTime } from "./src/sandbox.js";

const words = {
  en: { modes:["Orbit","Free"], bar:"Camera", clock:"Seconds after detonation", speed:"Speed", quality:"Quality", low:"Low", medium:"Medium", high:"High",
    grey:"Grey smoke", stats:"Details", wait:"solving the cloud…", center:"Recenter", wave:"Wave here", jump:"Jump to wave arrival", shadows:"Shadows", particles:"Particles", exposure:"Auto exposure" },
  pl: { modes:["Orbita","Lot"], bar:"Kamera", clock:"Sekundy od wybuchu", speed:"Tempo", quality:"Jakość", low:"Niska", medium:"Średnia", high:"Wysoka",
    grey:"Szary dym", stats:"Szczegóły", wait:"liczę chmurę…", center:"Wycentruj", wave:"Fala tutaj", jump:"Skocz do chwili dotarcia fali", shadows:"Cienie", particles:"Cząstki", exposure:"Ekspozycja" },
};
const icons = [
  "M4 1h8v2h2v2h2v6h-2v2h-2v2H4v-2H2v-2H0V5h2V3h2zM4 3v2H2v6h2v2h8v-2h2V5h-2V3zM6 6h4v4H6zM0 6h4v4H0z",
  "M1 7h3V6h3V5h3V4h3V3h2v3h-1v3h-1v3h-1v3h-2v-2H9v-2H7V9H1z",
];

export function createControls({ camera, renderer, center, seek, setCamera, setSpeed, setScrubbing, setGrey, setQuality, syncUrl }) {
  const style = document.createElement("link");
  style.rel = "stylesheet"; style.href = new URL("./controls.css?v=2", import.meta.url);
  document.head.append(style);
  const make = (tag, name, html = "") => { const e = document.createElement(tag); e.className = name; e.innerHTML = html; return e; };
  const bar = make("div", "peri-cameras", `<div class="peri-modes">${cameraModes.map((mode, i) => `
    <button type="button" data-camera="${mode}" aria-keyshortcuts="${i+1}"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="${icons[i]}"/></svg><span></span><kbd>${i+1}</kbd></button>`).join("")}<button type="button" name="center">⌖</button></div>`);
  bar.setAttribute("role", "group");
  const panel = make("div", "peri-controls", `
    <div class="peri-time"><input type="range" min="0" max="1" step="0.00001"><output></output></div>
    <div class="peri-tools">
      <button type="button" name="wave"></button>
      <select name="speed">${rates.map(v => `<option value="${v}">${v ? v+"×" : "Auto"}</option>`).join("")}</select>
      <select name="quality"><option value="low"></option><option value="medium"></option><option value="high"></option></select>
      <button type="button" name="grey" aria-pressed="false"></button>
      <button type="button" name="stats" aria-expanded="false"></button>
    </div>
    <div class="peri-stats" hidden><div></div>${["shadows","particles","exposure"].map(k => `<label><input type="checkbox" checked name="${k}"><span data-word="${k}"></span></label>`).join("")}</div>`);
  const find = s => panel.querySelector(s);
  const scrub = find("[type=range]"), clock = find("output"), speed = find("[name=speed]"), quality = find("[name=quality]");
  const grey = find("[name=grey]"), info = find("[name=stats]"), details = find(".peri-stats");
  const modes = [...bar.querySelectorAll("[data-camera]")];
  let language = "en";
  const recenter = bar.querySelector("[name=center]"), wave = find("[name=wave]");
  recenter.onclick = center;
  wave.onclick = () => { seek(waveTime(camera)); syncUrl(); };
  modes.forEach(b => b.onclick = () => setCamera(b.dataset.camera));
  speed.onchange = () => { setSpeed(+speed.value); speed.blur(); };
  quality.onchange = () => { quality.blur(); setQuality(quality.value); };
  grey.onclick = () => setGrey(grey.getAttribute("aria-pressed") !== "true");
  scrub.oninput = () => seek(sliderTime(+scrub.value));
  scrub.onpointerdown = e => { scrub.setPointerCapture(e.pointerId); setScrubbing(true); };
  scrub.onlostpointercapture = () => { setScrubbing(false); scrub.blur(); syncUrl(); };
  scrub.onchange = () => syncUrl();
  function toggleInfo() {
    details.hidden = !details.hidden; info.setAttribute("aria-expanded", String(!details.hidden));
    if (!details.hidden) details.scrollIntoView({ block:"nearest" });
  }
  info.onclick = () => { toggleInfo(); syncUrl(); };
  for (const box of details.querySelectorAll("input")) box.onchange = () => { renderer.flags[box.name] = box.checked; box.blur(); };
  return {
    toggleInfo, showingStats: () => !details.hidden,
    setVisible(on) {
      if (!on) return [panel, bar].forEach(e => e.remove());
      document.getElementById("hintLine").before(panel);
      document.getElementById("stage").append(bar);
    },
    setLanguage(lang) {
      language = lang; const t = words[lang];
      bar.setAttribute("aria-label", t.bar); scrub.setAttribute("aria-label", t.clock);
      speed.setAttribute("aria-label", t.speed); quality.setAttribute("aria-label", t.quality);
      modes.forEach((b, i) => { b.querySelector("span").textContent = t.modes[i]; b.setAttribute("aria-label", t.modes[i]); b.title = `${t.modes[i]} (${i+1})`; });
      for (const o of quality.options) o.textContent = t[o.value];
      grey.textContent = t.grey; info.textContent = t.stats; wave.title = t.jump;
      recenter.title = t.center; recenter.setAttribute("aria-label",t.center);
      for (const e of panel.querySelectorAll("[data-word]")) e.textContent = t[e.dataset.word];
    },
    update({ e, above, split, rate, level, isGrey, scrubbing, ready, stats }) {
      const t = words[language];
      if (!scrubbing) scrub.value = sliderPosition(e);
      const text = ready ? `+${e.toFixed(e < 1 ? 3 : 2)} s` : t.wait;
      if (clock.value !== text) { clock.value = text; scrub.setAttribute("aria-valuetext",text); }
      const metres = range(camera.pos);
      const label = t.wave+" · "+(metres < 1000 ? Math.round(metres)+" m" : (metres/1000).toFixed(2)+" km");
      if (wave.textContent !== label) wave.textContent = label;
      grey.hidden = !above || split;
      for (const box of details.querySelectorAll("label")) box.hidden = above;
      for (const b of modes) { const on = String(camera.mode === b.dataset.camera); if (b.getAttribute("aria-pressed") !== on) b.setAttribute("aria-pressed", on); }
      if (+speed.value !== rate) speed.value = String(rate);
      if (quality.value !== level) quality.value = level;
      if (grey.getAttribute("aria-pressed") !== String(isGrey)) grey.setAttribute("aria-pressed", String(isGrey));
      if (!details.hidden && details.firstElementChild.textContent !== stats) details.firstElementChild.textContent = stats;
    },
  };
}
