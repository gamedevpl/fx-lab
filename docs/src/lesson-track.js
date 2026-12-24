// A lesson can supply its own stereo loop. Its clock is independent of the
// simulation so freezing time or changing viewpoints leaves the music intact.
export function createLessonTrack(ctx, bus) {
  let selection = null;

  return async function select(url) {
    if (url === (selection?.url ?? null)) return;
    if (selection) {
      selection.abort.abort();
      selection.fadeOut?.();
      selection = null;
    }
    if (!url) return;

    const track = { url, abort: new AbortController() };
    selection = track;
    try {
      const response = await fetch(url, { signal: track.abort.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      // The listener may have muted or left during decode.
      if (selection !== track) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const level = ctx.createGain();
      level.gain.value = 0;
      source.connect(level).connect(bus);
      source.onended = () => { source.disconnect(); level.disconnect(); };
      source.start();
      level.gain.setTargetAtTime(.42, ctx.currentTime, .14);
      track.fadeOut = () => {
        level.gain.setTargetAtTime(0, ctx.currentTime, .025);
        source.stop(ctx.currentTime + .15);
      };
    } catch (error) {
      if (selection !== track) return;
      selection = null;
      console.warn("Could not play lesson music", error);
    }
  };
}
