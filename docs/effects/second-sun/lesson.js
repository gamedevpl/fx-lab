// Ordered passes. Each split adds one pass, the last compares the full stack.
const layers = [
  ["shadows", "PCF", "Shadows", "Cienie", "Light on the road", "Światło na drodze",
    "Follow the carrier. Its shadow moves, but the snow it shielded during the flash stays pale.",
    "Śledź transporter. Jego cień się przesuwa, a śnieg osłonięty w chwili błysku pozostaje jaśniejszy."],
  ["plume", "3D", "Plume", "Chmura", "Inside the fireball", "Wewnątrz kuli ognia",
    "Watch each fold roll over and cool. At 13 s, follow the dust rising into the column while the cloud layer above it breaks apart.",
    "Zobacz, jak kolejne fałdy dymu zawijają się i stygną. W 13. sekundzie spójrz na pył wciągany do słupa i chmury rozstępujące się nad nim."],
  ["front", "VFX", "Snow front", "Fala śniegu", "A wall of powder", "Ściana śniegu",
    "Watch the fireball break through the Wilson cloud. The dome breaks into wisps. Farther out, the gust lifts snow from the ground and the treetops.",
    "Zobacz, jak kula ognia przebija się przez chmurę Wilsona. Kopuła rozpada się na smugi. Dalej w dolinie podmuch porywa śnieg z ziemi i koron drzew."],
  ["particles", "GPU", "Particles", "Cząstki", "Snow, glass and splinters", "Śnieg, szkło i drzazgi",
    "Look for vapour on the road before the front arrives. Slow down to see the trees flex and shed snow, then the wood splinters and glass breaks.",
    "Przed nadejściem fali zobacz parę nad drogą. Zwolnij uderzenie i obserwuj, jak drzewa się uginają i zrzucają śnieg, a z ram wypadają odłamki szkła."],
  ["lens", "HDR", "Lens", "Obiektyw", "The eye recovers", "Powrót po błysku",
    "Compare a fixed exposure with the moving iris, glow and lens distortion. Replay to catch the bright flash.",
    "Porównaj stałą ekspozycję z pracą przysłony, poświatą i zniekształceniem obrazu. Powtórz ujęcie, żeby zobaczyć mocny błysk."],
  ["final", "FX", "Second Sun", "Drugie słońce", "Second Sun", "Drugie słońce",
    "Watch the road before the flash and again at the end of the film. Listen for the engine on the right, the roof tearing on the left and the wood crackling as the wind returns.",
    "Porównaj drogę przed błyskiem i na końcu filmu. Posłuchaj silnika po prawej, trzasku dachu po lewej i skwierczącego drewna, gdy wraca wiatr."],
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
      hintEn: "Drag to look · Right drag to pan · WASD + QE to fly · F find plume · H hide UI",
      hintPl: "Przeciągnij, by obrócić · PPM przesuwa · WASD + QE lot · F chmura · H ukryj interfejs",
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
