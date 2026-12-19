import { WORLD } from "./terrain.js";

// Expand the flash and impact regions of the scrubber.
export function lensToTime(u) {
  // Piecewise monotonic mapping [0..1] -> [0..WORLD.DURATION]
  if (u < 0.14) return (u / 0.14) * 2.75;                       // 0.00..2.75s calm
  if (u < 0.34) return 2.75 + ((u - 0.14) / 0.20) * 1.35;       // 2.75..4.10s FLASH expanded!
  if (u < 0.50) return 4.10 + ((u - 0.34) / 0.16) * 3.55;       // 4.10..7.65s waiting
  if (u < 0.80) return 7.65 + ((u - 0.50) / 0.30) * 2.85;       // 7.65..10.50s IMPACT expanded!
  return 10.50 + ((u - 0.80) / 0.20) * (WORLD.DURATION - 10.50);
}
export function timeToLens(t) {
  if (t < 2.75) return (t / 2.75) * 0.14;
  if (t < 4.10) return 0.14 + ((t - 2.75) / 1.35) * 0.20;
  if (t < 7.65) return 0.34 + ((t - 4.10) / 3.55) * 0.16;
  if (t < 10.50) return 0.50 + ((t - 7.65) / 2.85) * 0.30;
  return 0.80 + ((t - 10.50) / (WORLD.DURATION - 10.50)) * 0.20;
}
