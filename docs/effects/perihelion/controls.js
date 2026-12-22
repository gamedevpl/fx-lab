import { cameraModes } from "./scene/camera.js";
import { cuts, duration, captionAt, titleLevel, subtitleLevel, pictureLength } from "./src/edit.js";

const words = {
  en: { modes:["Film","Orbit","Free"], bar:"Camera", clock:"Film time", speed:"Speed", quality:"Quality", low:"Low", medium:"Medium", high:"High",
    grey:"Grey smoke", stats:"Stats", wait:"solving the cloud…", title:"the point closest to the sun", shadows:"Shadows", particles:"Particles", exposure:"Auto exposure", before:"before" },
  pl: { modes:["Film","Orbita","Lot"], bar:"Kamera", clock:"Czas filmu", speed:"Tempo", quality:"Jakość", low:"Niska", medium:"Średnia", high:"Wysoka",
    grey:"Szary dym", stats:"Dane", wait:"liczę chmurę…", title:"punkt najbliżej słońca", shadows:"Cienie", particles:"Cząstki", exposure:"Ekspozycja", before:"przed" },
};
const icons = [
  "M1 2h14v12H1zM3 4v2h2V4zM3 10v2h2v-2zM11 4v2h2V4zM11 10v2h2v-2zM7 5v6l4-3z",
  "M4 1h8v2h2v2h2v6h-2v2h-2v2H4v-2H2v-2H0V5h2V3h2zM4 3v2H2v6h2v2h8v-2h2V5h-2V3zM6 6h4v4H6zM0 6h4v4H0z",
  "M1 7h3V6h3V5h3V4h3V3h2v3h-1v3h-1v3h-1v3h-2v-2H9v-2H7V9H1z",
];

export function createControls({ camera, renderer, seek, setCamera, setSpeed, setScrubbing, setGrey, setQuality, syncUrl }) {
  const style = document.createElement("link");
  style.rel = "stylesheet"; style.href = new URL("./controls.css", import.meta.url);
  document.head.append(style);
  const make = (tag, name, html = "") => { const e = document.createElement(tag); e.className = name; e.innerHTML = html; return e; };
  const bar = make("div", "sun-cameras", `<div class="sun-modes">${cameraModes.map((mode, i) => `
    <button type="button" data-camera="${mode}" aria-keyshortcuts="${i+1}"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="${icons[i]}"/></svg><span></span><kbd>${i+1}</kbd></button>`).join("")}</div>`);
  bar.setAttribute("role", "group");
  const panel = make("div", "sun-controls", `
    <div class="sun-time"><input type="range" min="0" max="${duration}" step="0.01"><output></output></div>
    <div class="sun-tools">
      <select name="speed"><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select>
      <select name="quality"><option value="low"></option><option value="medium"></option><option value="high"></option></select>
      <button type="button" name="grey" aria-pressed="false"></button>
      <button type="button" name="stats" aria-expanded="false"></button>
    </div>
    <div class="sun-stats" hidden><div></div>${["shadows","particles","exposure"].map(k => `<label><input type="checkbox" checked name="${k}"><span data-word="${k}"></span></label>`).join("")}</div>`);
  const shade = make("div", "peri-shade"), caption = make("div", "peri-caption"), title = make("div", "peri-title", "<b>PERIHELION</b><span></span>");
  const find = s => panel.querySelector(s);
  const scrub = find("[type=range]"), clock = find("output"), speed = find("[name=speed]"), quality = find("[name=quality]");
  const grey = find("[name=grey]"), info = find("[name=stats]"), details = find(".sun-stats");
  const modes = [...bar.querySelectorAll("[data-camera]")];
  let language = "en", said = "";
  modes.forEach(b => b.onclick = () => setCamera(b.dataset.camera));
  speed.onchange = () => { setSpeed(+speed.value); speed.blur(); };
  quality.onchange = () => { quality.blur(); setQuality(quality.value); };
  grey.onclick = () => setGrey(grey.getAttribute("aria-pressed") !== "true");
  scrub.oninput = () => seek(+scrub.value);
  scrub.onpointerdown = e => { scrub.setPointerCapture(e.pointerId); setScrubbing(true); };
  scrub.onlostpointercapture = () => { setScrubbing(false); scrub.blur(); syncUrl(); };
  scrub.onchange = () => syncUrl();
  function toggleInfo() {
    details.hidden = !details.hidden; info.setAttribute("aria-expanded", String(!details.hidden));
    if (!details.hidden) details.scrollIntoView({ block:"nearest" });
  }
  info.onclick = () => { toggleInfo(); syncUrl(); };
  for (const box of details.querySelectorAll("input")) box.onchange = () => { renderer.flags[box.name] = box.checked; box.blur(); };
  const put = (e, level) => { const v = level.toFixed(2); if (e.style.opacity !== v) e.style.opacity = v; };
  return {
    toggleInfo, showingStats: () => !details.hidden,
    setVisible(on, view) {
      if (!on) return [panel, bar, shade, caption, title].forEach(e => e.remove());
      document.getElementById("hintLine").before(panel);
      document.getElementById("stage").append(bar);
      (view || document.getElementById("c")).after(shade); document.body.append(caption, title);
    },
    setLanguage(lang) {
      language = lang; const t = words[lang];
      bar.setAttribute("aria-label", t.bar); scrub.setAttribute("aria-label", t.clock);
      speed.setAttribute("aria-label", t.speed); quality.setAttribute("aria-label", t.quality);
      modes.forEach((b, i) => { b.querySelector("span").textContent = t.modes[i]; b.setAttribute("aria-label", t.modes[i]); b.title = `${t.modes[i]} (${i+1})`; });
      for (const o of quality.options) o.textContent = t[o.value];
      grey.textContent = t.grey; info.textContent = t.stats; title.lastChild.textContent = t.title;
      for (const e of panel.querySelectorAll("[data-word]")) e.textContent = t[e.dataset.word];
    },
    update({ e, now, rate, level, isGrey, scrubbing, ready, stats }) {
      const t = words[language], film = camera.mode === "film";
      if (!scrubbing) scrub.value = e;
      const after = now.lit ? `+${now.tau < 10 ? now.tau.toFixed(2) : now.tau.toFixed(0)} s` : "–";
      const text = ready ? `${e.toFixed(1)} / ${duration.toFixed(0)} s · ${after}` : t.wait;
      if (clock.value !== text) clock.value = text;
      for (const b of modes) { const on = String(camera.mode === b.dataset.camera); if (b.getAttribute("aria-pressed") !== on) b.setAttribute("aria-pressed", on); }
      if (+speed.value !== rate) speed.value = String(rate);
      if (quality.value !== level) quality.value = level;
      if (grey.getAttribute("aria-pressed") !== String(isGrey)) grey.setAttribute("aria-pressed", String(isGrey));
      const c = film && captionAt(e), name = c ? (language === "pl" ? c.text.replace(".", ",") : c.text) : said;
      if (name !== said) caption.textContent = said = name;
      put(caption, c ? c.level*.92 : 0); put(shade, film && e >= pictureLength ? 1 : 0); put(title.firstChild, film ? titleLevel(e) : 0); put(title.lastChild, film ? .8*subtitleLevel(e) : 0);
      if (!details.hidden && details.firstElementChild.textContent !== stats) details.firstElementChild.textContent = stats;
    },
  };
}
