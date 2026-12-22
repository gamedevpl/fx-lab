// What the sound does in each frame of the live lesson.
//
// A picture that waits for the gas is not a pause. The film clock stands still
// for a frame or two, the sound keeps its place and its tails, and whatever the
// clock then passes still happens once. A real pause or a jump forgets the
// place, so nothing that was skipped is played late.
export const patience = .35; // seconds a loop may run on without a new picture

export function createPlayback() {
  let waited = 0, jumped = false, silent = true, hushed = false;
  return {
    get silent() { return silent; },
    // Somebody moved the clock.
    jump() { jumped = true; },
    // audible: nobody muted, paused, dragged, hid or slowed the film.
    // ready: the picture of this instant is on screen. dt: real seconds.
    frame(sound, { audible, ready, dt }, now, ear, carrier) {
      if (!audible || jumped) {
        if (!silent) sound.pause();
        silent = true; jumped = hushed = false; waited = 0;
        if (!audible) return "pause";
      }
      if (!ready) {
        waited += dt;
        if (silent || waited < patience) return "hold";
        if (!hushed) sound.hush();
        hushed = true;
        return "hush";
      }
      silent = hushed = false; waited = 0;
      sound.update(now, ear, carrier);
      return "play";
    },
  };
}
