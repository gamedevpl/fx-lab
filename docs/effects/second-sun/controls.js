import { WORLD } from "./src/terrain.js";
import { lensToTime, timeToLens } from "./src/lens-time.js";

const words = {
  en: ["Ground", "Overlook", "Film", "Free", "Speed", "Time-Lens", "Stats", "Scene time",
    "Jump to", "Calm", "Flash", "Approach", "Impact", "Aftermath",
    "Shadows", "Volumes", "Particles", "Auto exposure", "Ultra", "Camera", "Embers"],
  pl: ["Droga", "Dolina", "Film", "Wolna", "Tempo", "Lupa czasu", "Dane", "Czas sceny",
    "Skocz do", "Spokój", "Błysk", "Fala", "Uderzenie", "Po wszystkim",
    "Cienie", "Wolumeny", "Cząstki", "Ekspozycja", "Ultra", "Kamera", "Żar"],
};

export function createControls({ camera, setCamera, setSpeed, seek, setScrubbing, syncUrl, renderer }) {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("./controls.css", import.meta.url);
  document.head.append(style);
  const panel = document.createElement("div");
  panel.className = "sun-controls";
  panel.innerHTML = `
    <div class="sun-time">
      <input type="range" min="0" max="1" step="0.0005">
      <output></output>
    </div>
    <div class="sun-tools">
      <select name="camera" data-aria="19">
        <option value="ground" data-word="0"></option><option value="overlook" data-word="1"></option>
        <option value="film" data-word="2"></option><option value="free" data-word="3"></option>
      </select>
      <select name="jump" data-aria="8">
        <option value="" data-word="8"></option>
        ${[0.8, 2.95, 5.8, 8.15, 14.2].map((t, i) => `<option value="${t}" data-word="${i+9}"></option>`).join("")}
        <option value="21.4" data-word="20"></option>
      </select>
      <select name="speed" data-aria="4">
        <option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option>
      </select>
      <button type="button" data-word="5" aria-pressed="false"></button>
      <button type="button" data-word="6" aria-expanded="false"></button>
    </div>
    <div class="sun-stats" hidden>
      <div></div>
      ${["shadows", "volumetrics", "particles", "exposure", "quality"].map((key,i) =>
        `<label><input type="checkbox" checked name="${key}"><span data-word="${14+i}"></span></label>`
      ).join("")}
    </div>`;
  const find = sel => panel.querySelector(sel);
  const scrub = find('[type="range"]'), time = find("output");
  const mode = find('[name="camera"]'), jump = find('[name="jump"]'), speed = find('[name="speed"]');
  const lens = find('[data-word="5"]'), info = find('[data-word="6"]'), details = find(".sun-stats");
  let expanded = false, language;
  mode.onchange = () => { setCamera(mode.value); mode.blur(); };
  speed.onchange = () => { setSpeed(Number(speed.value)); speed.blur(); };
  jump.onchange = () => {
    if (jump.value) seek(Number(jump.value));
    jump.value = "";
    jump.blur();
    syncUrl();
  };
  lens.onclick = () => {
    expanded = !expanded;
    lens.setAttribute("aria-pressed", String(expanded));
  };
  function toggleInfo() {
    if (document.getElementById("card").classList.contains("is-collapsed")) {
      document.getElementById("cardToggle").click();
    }
    details.hidden = !details.hidden;
    info.setAttribute("aria-expanded", String(!details.hidden));
    if (!details.hidden) details.scrollIntoView({ block: "nearest" });
  }
  info.onclick = () => { toggleInfo(); syncUrl(); };
  scrub.oninput = () => seek(expanded ? lensToTime(+scrub.value) : +scrub.value * WORLD.DURATION);
  scrub.onpointerdown = e => {
    scrub.setPointerCapture(e.pointerId);
    setScrubbing(true);
  };
  scrub.onlostpointercapture = () => { setScrubbing(false); scrub.blur(); syncUrl(); };
  scrub.onchange = () => syncUrl();
  for (const box of details.querySelectorAll("input")) {
    box.onchange = () => {
      renderer.flags[box.name] = box.name === "quality" ? (box.checked ? 1 : 0.65) : box.checked;
      renderer.volumetrics.lastTime = -999;
      box.blur();
    };
  }
  return {
    toggleInfo,
    showingStats: () => !details.hidden,
    setVisible(on) {
      if (on) document.getElementById("hintLine").before(panel);
      else panel.remove();
    },
    setLanguage(lang) {
      if (language === lang) return;
      language = lang;
      const text = words[lang];
      for (const el of panel.querySelectorAll("[data-word]")) el.textContent = text[el.dataset.word];
      for (const el of panel.querySelectorAll("[data-aria]")) el.setAttribute("aria-label", text[el.dataset.aria]);
      scrub.setAttribute("aria-label", text[7]);
    },
    update(t, rate, scrubbing, fps) {
      if (!scrubbing) scrub.value = expanded ? timeToLens(t) : t / WORLD.DURATION;
      const clock = t.toFixed(2) + " / " + WORLD.DURATION + " s";
      if (time.value !== clock) time.value = clock;
      if (mode.value !== camera.mode) mode.value = camera.mode;
      if (Number(speed.value) !== rate) speed.value = String(rate);
      if (!details.hidden) {
        const gpu = renderer.timerExt ? renderer.gpuMsEma.toFixed(1) + " ms" : "–";
        const smoke = language === "pl" ? "Dym" : "Smoke";
        const heat = language === "pl" ? "Ciepło" : "Heat";
        const column = language === "pl" ? "Chmura" : "Plume";
        const fields = `${column} ${renderer.assets.brickmap.flow.backend} · ${smoke} ${renderer.assets.brickmap.wake.backend} · ${heat} ${renderer.assets.heat.backend}`;
        details.firstElementChild.textContent = `${fps.toFixed(0)} FPS · GPU ${gpu} · WebGL2 · ${fields} · ${renderer.fullW}×${renderer.fullH} · ${camera.getAGL().toFixed(1)} m AGL · ${(renderer.getTotalVramBytes()/1e6).toFixed(1)} MB · ${renderer.particles.count} pts · ${renderer.assets.bullet.numParts} Bullet · ${renderer.heroTrees.length + renderer.valleyForest.count} 🌲`;
      }
    },
  };
}
