// Ordered passes. Each split adds one pass, the last compares the full stack.
const layers = [
  ["shadows", "PCF", "Shadows", "Cienie", "Light on the road", "Światło na drodze",
    "Follow the carrier. Its shadow moves, but the snow it shielded during the flash stays pale.",
    "Śledź transporter. Jego cień się przesuwa, a śnieg osłonięty w chwili błysku pozostaje jaśniejszy."],
  ["plume", "3D", "Plume", "Chmura", "Inside the fireball", "Wewnątrz kuli ognia",
    "Watch the glowing folds cool. At 13 s, follow the wisps rising out of the dust at the foot of the column.",
    "Obserwuj, jak gaśnie żar w fałdach pod koroną. W 13. sekundzie spójrz na smugi pyłu wciągane u podstawy słupa."],
  ["front", "VFX", "Snow front", "Fala śniegu", "A wall of powder", "Ściana śniegu",
    "From above, watch the pale dome flatten and open up. The snow races through the trees while dust gathers around the column.",
    "Spójrz z góry. Jasna kopuła spłaszcza się i rozstępuje. Śnieg przemyka między drzewami, a pył kłębi się u podstawy słupa."],
  ["particles", "GPU", "Particles", "Cząstki", "Snow, glass and splinters", "Śnieg, szkło i drzazgi",
    "Look for vapour on the road before the front arrives. Slow down to see the trees flex and shed snow, then the wood splinters and glass breaks.",
    "Przed nadejściem fali zobacz parę nad drogą. Zwolnij uderzenie i obserwuj, jak drzewa się uginają i zrzucają śnieg, a z ram wypadają odłamki szkła."],
  ["lens", "HDR", "Lens", "Obiektyw", "The eye recovers", "Powrót po błysku",
    "Compare a fixed exposure with the moving iris, glow and lens distortion. Replay to catch the bright flash.",
    "Porównaj stałą ekspozycję z pracą przysłony, poświatą i zniekształceniem obrazu. Powtórz ujęcie, żeby zobaczyć mocny błysk."],
  ["final", "FX", "Second Sun", "Drugie słońce", "Second Sun", "Drugie słońce",
    "A flash lights the valley. The snow reaches the road seconds later. Listen for the carrier on the right and the roof breaking on the left. Pause and drag to explore. Split reveals the underlying scene.",
    "Błysk rozświetla dolinę. Po kilku sekundach śnieg dociera do drogi. Posłuchaj silnika po prawej i trzasku dachu po lewej. Zatrzymaj czas i przeciągnij kamerę. Podział odsłania bazową scenę."],
];

export const secondSunLesson = {
  id: "second-sun", sourcePath: "docs/effects/second-sun", category: "fluids",
  categoryEn: "Volumetrics & Fluids", categoryPl: "Wolumeny i płyny", accent: "#ff9348",
  en: "Second Sun", pl: "Drugie słońce", shortEn: "Second Sun", shortPl: "Drugie słońce",
  summaryEn: "Follow a wall of snow across a winter valley. Separate the plume, particles and camera effects. Bright opening flash.",
  summaryPl: "Śledź ścianę śniegu w dolinie. Rozłóż wybuch na chmurę, cząstki i efekty kamery. Na początku mocny błysk.",
  tags: ["WebGL2", "WebGPU", "VFX", "3D", "HDR"],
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
