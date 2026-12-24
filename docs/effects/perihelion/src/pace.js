// Trades sharpness for a steady 60 frames per second.
//
// Missed frames decide, not the time the graphics card reports: a card with
// time to spare slows its clock, and every frame then looks expensive. The
// reported time only tells whether a miss can be ours at all.
export function createPace({ least, most = 1, first = most }) {
  let value = first, ceiling = most, mean = 0, waited = 0, held = 0;
  return {
    get value() { return value; },
    // A cut or a jump costs a few frames that say nothing about the shot.
    rest() { waited = -25; mean = 0; },
    // gap: milliseconds since the last frame, spent: GPU time or 0. True when the value changed.
    frame(gap, spent = 0) {
      // One long hitch says little, a run of missed frames says a lot.
      gap = Math.min(gap, 26); mean = mean ? mean*.94 + gap*.06 : gap;
      // A sustained overload on the road needs a larger correction before
      // the blast arrives. Ignore isolated stalls and keep recovery gradual.
      const overloaded = mean > 19.5 && value > .6;
      if (++waited < (overloaded ? 16 : 30)) return false;
      // A size that missed is left alone for a while, then tried again.
      if (++held > 420) { ceiling = most; held = 0; }
      if (mean > 17.9 && value > least && !(spent && spent < 8.5)) {
        ceiling = value*.97; held = 0; value = Math.max(least, value*(overloaded ? .78 : .9)); mean = 16.7;
      } else if (mean < 17.1 && value < ceiling) value = Math.min(ceiling, value*1.07);
      else return false;
      waited = 0;
      return true;
    },
  };
}

// Match the canvas cap to the viewport before scaling. Otherwise a 720p
// display misses frames until several 1080p reductions have done nothing.
export function valleyPixels(width,height,dpr,scale,limit) {
  const native = width*height*Math.min(1.5,dpr || 1)**2;
  const full = Math.min(native,limit);
  return Math.max(Math.min(full,768*432),Math.round(full*scale**2));
}
