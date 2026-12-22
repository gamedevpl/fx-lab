// One flash, seen seven times. Every step is one shot of the film.
const shots = [
  ["road", "742 m", "Road", "Droga", "The fire reaches the road", "Ogień dochodzi do drogi",
    "One megaton at the end of the Second Sun valley. The carrier is 742 m away, inside the final radius of the fireball. The shock throws it before the fire arrives.",
    "Megatona na końcu doliny z Drugiego słońca. Transporter stoi 742 m dalej, czyli w zasięgu kuli ognia. Fala uderza w niego, zanim dojdzie ogień."],
  ["back", "742 m", "Back", "Tyłem", "With your back to it", "Plecami do wybuchu",
    "The same instant, looking the other way. Watch the shadows: the light arrives first, then the shock.",
    "Ta sama chwila, wzrok w drugą stronę. Patrz na cienie: najpierw przychodzi światło, potem fala."],
  ["ridge", "1.4 km", "Ridge", "Grań", "The forest falls in a ring", "Las kładzie się pierścieniem",
    "From the southern pass, the shock crosses the valley and pushes a wall of snow ahead of it.",
    "Z południowej przełęczy widać, jak fala przechodzi przez dolinę i pcha przed sobą ścianę śniegu."],
  ["near", "4 km", "Cloud", "Chmura", "Above the clouds", "Nad chmurami",
    "The gas is solved on your graphics card while you watch. Hot gas rises, rolls into a ring and pulls the stem up. Turn on Split to see the smoke alone.",
    "Gaz liczy się na karcie graficznej w trakcie oglądania. Gorący gaz unosi się, zwija w pierścień i wciąga słup. Włącz podział, żeby zobaczyć sam dym."],
  ["far", "14 km", "Scale", "Skala", "The whole cloud", "Cała chmura",
    "The first minute from 14 km. By then the top is about 9 km up.",
    "Pierwsza minuta z 14 km. Pod koniec szczyt jest na wysokości około 9 km."],
  ["home", "3 min", "After", "Potem", "The same road", "Ta sama droga",
    "Three minutes later, on the spot where the first shot ended.",
    "Trzy minuty później, w miejscu, gdzie kończy się pierwsze ujęcie."],
  ["window", "T−", "Window", "Okno", "Someone is there", "Ktoś tam jest",
    "The road before the first shot, from the driver's seat.",
    "Droga przed pierwszym ujęciem, z miejsca kierowcy."],
];

export const perihelionLesson = {
  id:"perihelion", sourcePath:"docs/effects/perihelion", category:"fluids",
  categoryEn:"Volumetrics & Fluids", categoryPl:"Wolumeny i płyny", accent:"#ff7a3c",
  en:"Perihelion", pl:"Perihelion", shortEn:"Perihelion", shortPl:"Perihelion",
  summaryEn:"One megaton in the valley of Second Sun, seen seven times. The cloud is simulated live on WebGPU. Bright flashes.",
  summaryPl:"Megatona w dolinie z Drugiego słońca, zobaczona siedem razy. Chmura liczy się na żywo w WebGPU. Mocne błyski.",
  tags:["WebGPU", "WebGL2", "VFX", "3D", "HDR"],
  isAudioLesson:true, defaultStep:0, defaultSplit:false,
  videoUrl:"https://www.youtube.com/@gamedev_pl", videoLabelKey:"channelLink",
  steps: shots.map(([key, era, tabEn, tabPl, en, pl, noteEn, notePl], i) => {
    const cloud = key === "near" || key === "far";
    return {
      id:"perihelion-"+key, era, tabEn, tabPl, en, pl, noteEn, notePl,
      stage:i+1, compareLeft:0, compareRight:i+1,
      leftTagEn: cloud ? "Smoke alone" : "Base scene", leftTagPl: cloud ? "Sam dym" : "Scena bazowa",
      rightTagEn: cloud ? "Fire and light" : "Particles and lens", rightTagPl: cloud ? "Ogień i światło" : "Cząstki i obiektyw",
      action:{ id:"film", en:"Play film", pl:"Film" },
      hintEn:"Drag to look · WASD + QE to fly · 1 film · 2 orbit · 3 free · H hide UI",
      hintPl:"Przeciągnij, by się rozejrzeć · WASD + QE lot · 1 film · 2 orbita · 3 lot · H ukryj interfejs",
    };
  }),
};
