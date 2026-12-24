import { views } from "./src/sandbox.js";

const labels = {
  ridge: ["Ridge", "Grań", "Across the valley", "Nad doliną"],
  road: ["Road", "Droga", "Between the trees", "Między drzewami"],
  back: ["Reverse", "Tyłem", "Facing the carrier", "W stronę transportera"],
  cabin: ["Cabin", "Chata", "At the fence", "Przy płocie"],
  near: ["4 km", "4 km", "Above the clouds", "Nad chmurami"],
  far: ["14 km", "14 km", "The whole cloud", "Cała chmura"],
  top: ["Overhead", "Z góry", "Looking down the column", "Nad kolumną dymu"],
};

export const perihelionLesson = {
  id:"perihelion", sourcePath:"docs/effects/perihelion", category:"fluids",
  categoryEn:"Volumetrics & Fluids", categoryPl:"Wolumeny i płyny", accent:"#ff7a3c",
  en:"Perihelion", pl:"Perihelion", shortEn:"Perihelion", shortPl:"Perihelion",
  summaryEn:"Explore a blast from the road, ridge or sky. Change viewpoint while time stands still. Bright flashes and loud sounds.",
  summaryPl:"Obejrzyj wybuch z drogi, grani lub nieba. Zmieniaj perspektywę przy zatrzymanym czasie. Mocne błyski i głośne dźwięki.",
  tags:["WebGPU","WebGL2","VFX","3D","HDR"],
  lessonMusic:new URL("./orbita.mp3", import.meta.url).href,
  isAudioLesson:true, defaultStep:0, defaultSplit:false,
  videoUrl:"https://www.youtube.com/@gamedev_pl", videoLabelKey:"channelLink",
  steps:views.map(({id,orbit,ridge}, i) => {
    const [tabEn,tabPl,en,pl] = labels[id];
    return { id:"perihelion-"+id, tabEn,tabPl,en,pl, era:orbit ? "360°" : "3D",
      autoCollapseCard:true, stage:i+1, compareLeft:0, compareRight:i+1,
      noteEn:"Set your view and trigger the blast. Pause or drag time, then change viewpoint to compare the same instant.",
      notePl:"Ustaw kamerę i wywołaj wybuch. Zatrzymaj czas lub przesuń suwak i porównaj ten sam moment z innego miejsca.",
      leftTagEn:orbit ? "Smoke" : ridge ? "Terrain" : "Base scene",
      leftTagPl:orbit ? "Dym" : ridge ? "Teren" : "Scena bazowa",
      rightTagEn:orbit ? "Fire and light" : ridge ? "Atmosphere" : "Particles and lens",
      rightTagPl:orbit ? "Ogień i światło" : ridge ? "Atmosfera" : "Cząstki i obiektyw",
      action:{id:"trigger",en:"Detonate",pl:"Wywołaj wybuch"},
      hintEn:"Drag to look · Wheel to move · WASD + QE to fly, Shift faster · Space to pause",
      hintPl:"Obrót myszą · Kółko przybliża · WASD + QE lot, Shift szybciej · Spacja zatrzymuje czas",
    };
  }),
};
