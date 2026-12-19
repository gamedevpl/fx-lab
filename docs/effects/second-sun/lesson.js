// Ordered passes. Each split adds one pass, the last compares the full stack.
const layers = [
  ["shadows", "PCF", "Shadows", "Cienie", "Light on the road", "Światło na drodze",
    "Watch the carrier and the fence. A depth map seen from the light tells the shader which parts of the snow lie in shadow.",
    "Spójrz na transporter i ogrodzenie. Mapa głębi z perspektywy źródła światła wskazuje, które fragmenty śniegu leżą w cieniu."],
  ["plume", "3D", "Plume", "Chmura", "Inside the fireball", "Wewnątrz kuli ognia",
    "Follow the glowing pockets as the crown rises. The shader aligns four samples of a 3D volume before blending their heat and density.",
    "Obserwuj rozżarzone kieszenie w rosnącej chmurze. Shader wyrównuje cztery próbki objętości 3D, a potem miesza ich temperaturę i gęstość."],
  ["front", "VFX", "Snow front", "Fala śniegu", "A wall of powder", "Ściana śniegu",
    "Look down from above. The white front overtakes the dust at the base of the column. Each ray can cross both sides of the expanding ring.",
    "Spójrz z góry. Biała fala wyprzedza pył u podstawy słupa. Promień może przeciąć obie strony rozszerzającego się pierścienia."],
  ["particles", "GPU", "Particles", "Cząstki", "Snow, glass and splinters", "Śnieg, szkło i drzazgi",
    "Slow the impact down. The roof follows recorded rigid body motion. Thousands of smaller fragments and snowflakes move in a single instanced draw.",
    "Zwolnij uderzenie. Dach porusza się po zapisanych torach brył sztywnych. Tysiące drobnych odłamków i płatków śniegu powstają w jednym wywołaniu GPU."],
  ["lens", "HDR", "Lens", "Obiektyw", "The eye recovers", "Powrót po błysku",
    "Compare a fixed exposure with the moving iris, glow and lens distortion. Replay to catch the bright flash.",
    "Porównaj stałą ekspozycję z pracą przysłony, poświatą i zniekształceniem obrazu. Powtórz ujęcie, żeby zobaczyć mocny błysk."],
  ["final", "FX", "Second Sun", "Drugie słońce", "Second Sun", "Drugie słońce",
    "A flash lights the valley. The snow reaches the road seconds later. Switch to Film for six shots, or pause and drag to explore. Split reveals the underlying scene.",
    "Błysk rozświetla dolinę. Po kilku sekundach śnieg dociera do drogi. Wybierz Film, żeby zobaczyć sześć ujęć, albo zatrzymaj czas i przeciągnij kamerę. Podział odsłania bazową scenę."],
];

export const secondSunLesson = {
  id: "second-sun", sourcePath: "docs/effects/second-sun", category: "fluids",
  categoryEn: "Volumetrics & Fluids", categoryPl: "Wolumeny i płyny", accent: "#ff9348",
  en: "Second Sun", pl: "Drugie słońce", shortEn: "Second Sun", shortPl: "Drugie słońce",
  summaryEn: "Follow a wall of snow across a winter valley. Separate the plume, particles and camera effects. Bright opening flash.",
  summaryPl: "Śledź ścianę śniegu w dolinie. Rozłóż wybuch na chmurę, cząstki i efekty kamery. Na początku mocny błysk.",
  tags: ["WebGL2", "VFX", "3D", "HDR"],
  isAudioLesson: true, defaultStep: layers.length - 1, defaultSplit: false,
  videoUrl: "https://www.youtube.com/@gamedev_pl", videoLabelKey: "channelLink",
  steps: layers.map(([key, era, tabEn, tabPl, en, pl, noteEn, notePl], i) => {
    const final = key === "final";
    const left = final ? null : layers[i - 1];
    return {
      id: "second-sun-" + key, era, tabEn, tabPl, en, pl, noteEn, notePl,
      stage: i + 1, compareLeft: final ? 0 : i, compareRight: i + 1,
      leftTagEn: left?.[2] || "Base scene", leftTagPl: left?.[3] || "Scena bazowa",
      rightTagEn: tabEn, rightTagPl: tabPl,
      action: final ? { id: "film", en: "Play film", pl: "Film" }
                    : { id: "compare", en: "Compare", pl: "Porównaj" },
      hintEn: "Drag to look · Wheel to fly · V camera · I stats · H hide UI",
      hintPl: "Przeciągnij, by się rozejrzeć · Rolka przybliża · V kamera · I dane · H ukryj interfejs",
    };
  }),
};

// One camera and one time sample for both sides of the divider.
export function passEdges(step, split) {
  function edge(pass) {
    if (step.compareRight < pass) return 1;
    return split.enabled && step.compareLeft < pass ? split.pos : 0;
  }
  return { shadows: edge(1), plume: edge(2), front: edge(3), particles: edge(4), lens: edge(5) };
}
