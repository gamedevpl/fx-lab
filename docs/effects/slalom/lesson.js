const sources = [
  { label: "Erika Terai · jx3g4644", url: "https://commons.wikimedia.org/wiki/File:Erika_Terai_als_voorloper_bij_de_slalom_wedstrijd,_-8_feb_2013_a.webm" },
  { label: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" },
  { label: "RGB-D", url: "https://github.com/gamedevpl/fx-lab/tree/main/docs/effects/slalom#footage" },
];

export const SIZE_ONLY = 5;

const stages = [
  {
    tabEn: "Footage", tabPl: "Film",
    en: "Follow the skier", pl: "W ślad za narciarką",
    noteEn: "Follow Erika Terai through two turns. We cropped and stabilised 64 frames, then estimated how each patch moves between frames. Scrub the run to inspect a pose.",
    notePl: "Erika Terai pokonuje dwa skręty. Wykadrowaliśmy i ustabilizowaliśmy 64 klatki, a potem oszacowaliśmy ruch między nimi. Przesuń suwak czasu, żeby wybrać pozę.",
  },
  {
    tabEn: "Depth", tabPl: "Głębia",
    en: "How far is each hand?", pl: "Która dłoń jest bliżej?",
    noteEn: "Warm colours mark points nearer the camera. We tracked the helmet, gloves, boots and skis, then interpolated depth across the silhouette. One camera leaves the back unseen.",
    notePl: "Ciepłe kolory oznaczają punkty bliżej kamery. Śledziliśmy kask, rękawice, buty i narty. Głębię między nimi oszacowaliśmy. Z tego ujęcia nie znamy wyglądu pleców.",
  },
  {
    tabEn: "Splats", tabPl: "Splaty",
    en: "Look between the discs", pl: "Zajrzyj między kółka",
    noteEn: "Each sample carries colour and depth. Drag sideways to see the hands move against the torso. Small discs leave gaps. Try changing the sample density.",
    notePl: "Każda próbka ma kolor i głębię. Przeciągnij kadr w bok i obserwuj dłonie na tle tułowia. Między małymi kółkami zostają luki. Zmień gęstość próbek.",
  },
  {
    tabEn: "Match", tabPl: "Dopasuj",
    en: "Fill the gaps", pl: "Wypełnij przerwy",
    noteEn: "The camera is back at its original angle. Set the size to 1.00× at full density to fill the gaps. Oversized splats soften the edges of the skis. Compare both sides of the divider.",
    notePl: "Kamera wróciła do kąta nagrania. Ustaw rozmiar 1,00× przy pełnej gęstości. Za duże splaty rozmywają brzegi nart. Porównaj obie strony linii podziału.",
  },
  {
    tabEn: "Orbit", tabPl: "Oblot",
    en: "From dots to footage", pl: "Od kółek do filmu",
    noteEn: "Watch the camera line up first. Only then do the splats grow to fill the frame. Drag to take over the camera, or move the size slider. Restart restores the automatic pass.",
    notePl: "Najpierw kamera wraca do kąta nagrania. Dopiero wtedy splaty rosną i wypełniają kadr. Przeciągnij obraz, żeby przejąć kamerę, albo zmień rozmiar kółek. Wybierz „Od nowa”, żeby powtórzyć pokaz.",
  },
  {
    tabEn: "Size", tabPl: "Rozmiar",
    en: "Size only", pl: "Tylko rozmiar",
    noteEn: "Start at the original camera angle with full density. Shrink the discs to open gaps or enlarge them to overlap. The 1.00× button restores the match without restarting the run.",
    notePl: "Kamera jest ustawiona jak w nagraniu, a gęstość wynosi 100%. Zmniejsz kółka, żeby zobaczyć przerwy, lub powiększ je, żeby zachodziły na siebie. Przycisk 1,00× przywraca dopasowanie bez cofania jazdy.",
  },
];

export const slalomLesson = {
  id: "slalom", sourcePath: "docs/effects/slalom",
  category: "stylization", categoryEn: "Stylization", categoryPl: "Stylizacja",
  accent: "#73dbf8", isEra: false, defaultStep: 4, defaultSplit: false,
  en: "Slalom · Motion Splats", pl: "Slalom · Splaty w ruchu",
  shortEn: "Slalom", shortPl: "Slalom",
  summaryEn: "Take a ski run apart into coloured discs. Orbit the skier, then match the original view with the size slider.",
  summaryPl: "Rozłóż zjazd na kolorowe kółka. Obróć kamerę i dopasuj ich rozmiar, żeby odtworzyć ujęcie z filmu.",
  tags: ["RGB-D", "Optical Flow", "Point Splats", "WebGL2"],
  videoUrl: "https://www.youtube.com/@gamedev_pl",
  steps: stages.map((step, stage) => ({
    ...step, stage, sources, id: "SL" + (stage + 1), era: "Step " + (stage + 1),
    autoCollapseCard: stage === 4 || stage === SIZE_ONLY, defaultSplit: stage === 3,
    compareLeft: 0, compareRight: stage || 3,
    leftTagEn: "FOOTAGE", leftTagPl: "FILM",
    rightTagEn: stage === 1 ? "DEPTH" : "SPLATS", rightTagPl: stage === 1 ? "GŁĘBIA" : "SPLATY",
    hintEn: stage === SIZE_ONLY ? "Use the size slider · Space to pause · S to compare" : stage < 2 ? "Space to pause · S to compare" : "Drag to orbit · Scroll to zoom · Space to pause · R to restart",
    hintPl: stage === SIZE_ONLY ? "Przesuń suwak rozmiaru · Spacja zatrzymuje jazdę · S włącza porównanie" : stage < 2 ? "Spacja zatrzymuje jazdę · S włącza porównanie" : "Przeciągnij, żeby obrócić · Rolka przybliża · Spacja zatrzymuje · R od nowa",
    action: stage >= 2 && stage !== SIZE_ONLY ? { id: "orbit", en: "Orbit", pl: "Oblot", toggle: true } : undefined,
  })),
};
