const sources = [
  { label: "Erika Terai · jx3g4644", url: "https://commons.wikimedia.org/wiki/File:Erika_Terai_als_voorloper_bij_de_slalom_wedstrijd,_-8_feb_2013_a.webm" },
  { label: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" },
  { label: "RGB-D", url: "https://github.com/gamedevpl/fx-lab/tree/main/docs/effects/slalom#footage" },
];

// The public URLs and original SL identifiers survive changes in tab order.
export const FILM = 0, DEPTH = 1, SIZE_ONLY = 2, ANGLE_ONLY = 3, FREE = 4, DEMO = 5;

const modes = [
  {
    id: "SL1", slug: "film", aliases: ["1"], controls: ["frame"],
    tabEn: "Footage", tabPl: "Film",
    en: "The original run", pl: "Oryginalny przejazd",
    noteEn: "Follow Erika Terai through two turns. We stabilised 64 frames and estimated motion between them. Pause on a pose to examine it in the next views.",
    notePl: "Erika Terai pokonuje dwa skręty. Ustabilizowaliśmy 64 klatki i oszacowaliśmy ruch między nimi. Zatrzymaj wybraną pozę, żeby obejrzeć ją w kolejnych widokach.",
  },
  {
    id: "SL2", slug: "depth", aliases: ["2"], controls: ["frame"],
    tabEn: "Depth", tabPl: "Głębia",
    en: "Which hand is closer?", pl: "Która dłoń jest bliżej?",
    noteEn: "Warm colours show closer samples. We estimated the depth of the skier from her helmet, gloves, boots and skis. The slope gets farther away towards the top of the frame.",
    notePl: "Ciepłe kolory oznaczają bliższe punkty. Głębię narciarki oszacowaliśmy z położenia kasku, rękawic, butów i nart. Stok oddala się ku górze kadru.",
  },
  {
    id: "SL6", slug: "size", aliases: ["6"], controls: ["size"],
    tabEn: "Size", tabPl: "Rozmiar",
    en: "Size only", pl: "Tylko rozmiar",
    noteEn: "The camera stays at 0°. Shrink the discs and look at the gaps in the snow, trees and skier. Press 1.00× to restore the match without restarting the run.",
    notePl: "Kamera pozostaje na wprost. Zmniejsz kółka i zobacz przerwy między punktami na śniegu, drzewach i narciarce. Przycisk 1,00× przywraca dopasowanie bez cofania jazdy.",
  },
  {
    id: "SL7", slug: "angle", aliases: ["7"], controls: ["angle"],
    tabEn: "Angle", tabPl: "Kąt",
    en: "Angle only", pl: "Tylko kąt",
    noteEn: "Drag sideways or move the angle slider. Watch the skier, poles and slope shift against one another. All discs stay at 1.00×. Press 0° to return to the recorded view.",
    notePl: "Przeciągnij kadr w bok lub przesuń suwak. Obserwuj, jak narciarka, tyczki i stok przesuwają się względem siebie. Wszystkie kółka mają rozmiar 1,00×. Przycisk 0° przywraca ujęcie z filmu.",
  },
  {
    id: "SL3", slug: "free", aliases: ["3","4","sl4"], controls: ["angle","size","density","frame"],
    tabEn: "Free", tabPl: "Swobodnie",
    en: "Free controls", pl: "Pełna kontrola",
    noteEn: "Drag to rotate, scroll to zoom and adjust the discs. Use Split to compare with the footage. Match restores the original angle, size and density at the current time.",
    notePl: "Przeciągnij obraz, przybliż rolką i zmień parametry kółek. Włącz podział, żeby porównać efekt z filmem. „Dopasuj” przywraca kąt, rozmiar i gęstość bez cofania jazdy.",
    action: { id: "match", en: "Match", pl: "Dopasuj" },
  },
  {
    id: "SL5", slug: "demo", aliases: ["5"], controls: ["frame"],
    tabEn: "Demo", tabPl: "Pokaz",
    en: "Automatic orbit", pl: "Automatyczny oblot",
    noteEn: "The camera returns to the original angle before the discs grow to fill the gaps. Choose Take over to keep this pose and adjust the settings yourself.",
    notePl: "Najpierw kamera wraca do kąta nagrania. Potem kółka rosną i wypełniają kadr. Wybierz „Steruj”, żeby przejąć kamerę i zmieniać ustawienia w trybie swobodnym.",
    action: { id: "takeover", en: "Take over", pl: "Steruj" },
  },
];

export const slalomLesson = {
  id: "slalom", sourcePath: "docs/effects/slalom",
  category: "stylization", categoryEn: "Stylization", categoryPl: "Stylizacja",
  accent: "#73dbf8", isEra: false, defaultStep: DEMO, defaultSplit: false,
  en: "Slalom · Motion Splats", pl: "Slalom · Splaty w ruchu",
  shortEn: "Slalom", shortPl: "Slalom",
  summaryEn: "Take a ski run apart into coloured discs. Orbit the skier, then match the original view with the size slider.",
  summaryPl: "Rozłóż zjazd na kolorowe kółka. Obróć kamerę i dopasuj ich rozmiar, żeby odtworzyć ujęcie z filmu.",
  tags: ["RGB-D", "Optical Flow", "Point Splats", "WebGL2"],
  videoUrl: "https://www.youtube.com/@gamedev_pl",
  steps: modes.map((mode, stage) => ({
    ...mode, stage, sources,
    era: ["Source", "Source", "One control", "One control", "Manual", "Auto"][stage],
    eraPl: ["Materiał", "Materiał", "Jeden parametr", "Jeden parametr", "Ręcznie", "Automat"][stage],
    autoCollapseCard: stage >= SIZE_ONLY,
    // The comparison toggle follows the viewer across modes.
    compareLeft: FILM, compareRight: stage === FILM ? DEPTH : stage,
    leftTagEn: "FOOTAGE", leftTagPl: "FILM",
    rightTagEn: stage <= DEPTH ? "DEPTH" : "SPLATS", rightTagPl: stage <= DEPTH ? "GŁĘBIA" : "SPLATY",
    hintEn: stage === ANGLE_ONLY ? "Drag sideways · 0° restores the view" : "Space to pause · S to compare · R to restart",
    hintPl: stage === ANGLE_ONLY ? "Przeciągnij w bok · 0° przywraca ujęcie" : "Spacja zatrzymuje jazdę · S włącza porównanie · R od nowa",
  })),
};
