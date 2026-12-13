import { ocean } from "./settings.js";
import { climates } from "./weather.js";
import { oceanLesson } from "../lesson.js?v=2";

const names = {
  side: ["Side", "Z boku"], front: ["Front", "Od czoła"],
  under: ["Dive", "Pod wodą"], slice: ["Section", "Przekrój"],
  film: ["Cinema", "Kino"], swim: ["Swimmer", "Pływak"],
  surface: ["Waterline", "Linia wody"], overhead: ["Above", "Z góry"],
  orbit: ["Camera", "Kamera"], push: ["Push", "Wciśnij"], lift: ["Lift", "Unieś"],
};
const weather = [
  ["Auto", "Auto"], ["Sunset", "Zachód"], ["Storm", "Burza"], ["Night", "Noc"], ["Day", "Dzień"],
];

export const step = {
  ...oceanLesson.steps.at(-1),
  ...ocean ? {
    en: "Open ocean", pl: "Otwarty ocean",
    noteEn: "Two wave spectra drive the swell. Near the buoy, a 3D FLIP simulation handles breaking waves and collisions. Choose Above to see two crests meet around 20 seconds in.",
    notePl: "Dwa widma fal tworzą rozkołysane morze. Przy boi symulacja FLIP 3D oblicza, jak fale się łamią i zderzają. Wybierz „Z góry”, żeby zobaczyć spotkanie dwóch grzbietów około 20. sekundy.",
    hintEn: "Drag to orbit · V camera · W weather · F water tools",
    hintPl: "Przeciągnij, by obrócić · V kamera · W pogoda · F interakcje",
    action: { id: "water", en: "Interactions", pl: "Interakcje", toggle: true },
  } : {
    en: "Breaking wave", pl: "Załamanie fali",
    noteEn: "Switch to Section to see the density of the curling wave. The grid lines mark one metre.",
    notePl: "Wybierz Przekrój, żeby zobaczyć gęstość wody w załamującej się fali. Linie siatki dzieli metr.",
    hintEn: "V camera · T speed · → advance one step",
    hintPl: "V kamera · T tempo · → jeden krok symulacji",
    action: null,
  },
};

export function createControls(canvas, { select, choose, changeWeather, rate, advance }) {
  const panel = document.createElement("div");
  panel.className = "ocean-flight";
  panel.hidden = true;
  panel.innerHTML = `
    <div class="ocean-views" role="group"></div>
    <div class="ocean-playback">
      <button id="weather"></button><button id="speed"></button>
      <time></time><button id="advance">▷│</button>
      <a id="mode"></a>
    </div>
    <div id="water" role="group" hidden></div>`;
  const style = document.createElement("style");
  style.textContent = `
    #wave{position:fixed;inset:0;width:100%;height:100%;z-index:-1;touch-action:none;cursor:grab;pointer-events:auto}
    #wave:active{cursor:grabbing}
    #wave[data-brush]{cursor:crosshair}
    /* Keep both buoys in frame without reallocating the simulation targets
       while the comparison divider is moving. */
    #wave.compare{left:calc(var(--wipe)*70%);clip-path:inset(0 0 0 calc(var(--wipe)*30%))}
    #c:has(+ #wave.compare:not([hidden])){transform:translateX(calc((var(--wipe) - 1)*70%))}
    .ocean-flight{position:absolute;top:7px;right:var(--right);max-width:calc(100% - var(--right) - var(--left));
      display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:start;gap:6px;pointer-events:none}
    .ocean-flight>div{display:flex;align-items:center;gap:3px;padding:4px;background:#151423e8;pointer-events:auto}
    .ocean-flight button,.ocean-flight a{display:grid;place-items:center;min-height:31px;padding:5px 9px;
      font:bold 13px var(--sans);white-space:nowrap;box-shadow:none}
    .ocean-flight button[aria-pressed=true]{background:var(--turquoise);color:var(--ink)}
    .ocean-flight time{min-width:65px;font:12px var(--pix);text-align:center;white-space:nowrap}
    .ocean-flight #water{margin-left:50%}
    .ocean-flight #advance{font-size:11px}
    .no-hud .ocean-flight{display:none}
    #stage:has(.ocean-flight:not([hidden])) .split-tags{top:115px}
    #stage:has(.ocean-flight:not([hidden])) .card.is-collapsed :is(#pauseBtn,#resetBtn){display:inline-block}
    @media(min-width:941px){
      #stage:has(.ocean-flight:not([hidden])) .card.is-collapsed{max-width:575px}
    }
    @media(max-width:940px){
      .ocean-flight{justify-content:center;left:var(--left);gap:3px;top:4px}
      .ocean-flight #water{margin-left:0}
      .ocean-flight button,.ocean-flight a{padding:4px 6px;font-size:12px}
      .ocean-flight>div{flex-wrap:wrap;justify-content:center}
      #stage:has(.ocean-flight:not([hidden])) .split-tags{top:138px}
    }
    @media(max-width:540px){
      .ocean-flight{left:4px;right:4px;max-width:none}
      .ocean-flight button,.ocean-flight a{padding-inline:clamp(3px,1vw,6px);font-size:clamp(10px,2.9vw,12px)}
      .ocean-flight>div{gap:2px;padding:3px}
      .ocean-flight time{font-size:11px;min-width:55px}
    }
    @media(max-height:460px){
      .ocean-flight button,.ocean-flight a{min-height:25px;padding:3px 5px}
      .ocean-flight>div{padding:2px}
    }
  `;
  document.head.append(style);
  document.getElementById("c").after(canvas);
  document.getElementById("stage").append(panel);
  const find = selector => panel.querySelector(selector);
  const tools = find("#water"), views = find(".ocean-views"), clock = find("time");
  function buttons(parent, keys, data, callback) {
    for (const key of keys) {
      const button = document.createElement("button");
      button.dataset[data] = key;
      button.onclick = () => callback(key);
      parent.append(button);
    }
  }
  buttons(views, ocean ? ["side","front","under","surface","swim","film","overhead"]
    : ["side","front","under","slice"], "view", select);
  if (ocean) buttons(tools, ["orbit","push","lift"], "tool", choose);
  find("#weather").hidden = !ocean;
  find("#weather").onclick = changeWeather;
  find("#speed").onclick = rate;
  find("#advance").onclick = advance;
  return {
    clock,
    refresh(lang, view, tool, climate, speed) {
      const i = +(lang === "pl");
      const label = (en, pl) => i ? pl : en;
      views.setAttribute("aria-label", label("Camera", "Kamera"));
      tools.hidden = tool === "orbit";
      tools.setAttribute("aria-label", label("Interact with water", "Interakcje z wodą"));
      for (const button of panel.querySelectorAll("[data-view],[data-tool]")) {
        const key = button.dataset.view || button.dataset.tool;
        button.textContent = names[key][i];
        button.title = button.textContent + (button.dataset.view ? " (V)" : " (F)");
        button.setAttribute("aria-pressed", String(key === view || key === tool));
      }
      canvas.setAttribute("aria-label", names[view][i] + " · " + (tools.hidden
        ? label("Drag to orbit", "Przeciągnij, by obrócić kamerę")
        : label("Hold and drag near the buoy", "Przytrzymaj i przeciągnij obok boi")));
      find("#mode").href = "?lang=" + lang + (ocean ? "&mode=lab" : "");
      find("#mode").textContent = ocean ? label("Single wave", "Jedna fala") : label("Open ocean", "Otwarty ocean");
      find("#speed").textContent = speed.toLocaleString(lang) + "×";
      find("#speed").title = label("Playback speed", "Prędkość odtwarzania") + " (T)";
      find("#advance").title = label("One simulation step", "Jeden krok symulacji") + " (→)";
      find("#advance").setAttribute("aria-label", find("#advance").title);
      find("#weather").textContent = weather[climates.indexOf(climate)][i];
      find("#weather").title = label("Weather", "Pogoda") + " (W)";
    },
    setVisible(on) { panel.hidden = canvas.hidden = !on; },
    dispose() { canvas.remove(); panel.remove(); style.remove(); },
  };
}
