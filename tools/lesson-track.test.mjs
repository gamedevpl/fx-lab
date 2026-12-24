import test from "node:test";
import assert from "node:assert/strict";
import { createLessonTrack } from "../docs/src/lesson-track.js";

function setup(t, decodeAudioData) {
  const sources = [];
  const bus = {};
  const ctx = {
    currentTime: 10, decodeAudioData,
    createBufferSource() {
      const source = {
        start() { sources.push(this); },
        connect(level) { this.level = level; return level; },
        stop(time) { this.end = time; }, disconnect() {},
      };
      return source;
    },
    createGain() {
      return {
        gain: { setTargetAtTime(value) { this.value = value; } },
        connect(output) { assert.equal(output, bus); }, disconnect() {},
      };
    },
  };
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(8)));
  return { sources, select: createLessonTrack(ctx, bus) };
}

test("lesson music loops once on the lesson bus across clock changes and fades on exit", async t => {
  const { sources, select } = setup(t, async () => ({ duration: 15 }));
  await select(null);
  assert.equal(fetch.mock.callCount(), 0);
  await select("orbit");
  await select("orbit");
  assert.equal(sources.length, 1);
  assert.equal(sources[0].loop, true);
  assert.ok(sources[0].level.gain.value > 0);
  await select(null);
  assert.equal(sources[0].level.gain.value, 0);
  assert.ok(sources[0].end > 10);
  await select("orbit");
  assert.equal(sources.length, 2);
});

test("leaving or muting mid-decode prevents a late or duplicate start", async t => {
  const started = Promise.withResolvers(), decoded = Promise.withResolvers();
  const { sources, select } = setup(t, () => {
    started.resolve();
    return decoded.promise;
  });
  const first = select("orbit");
  await started.promise;
  await select(null);
  decoded.resolve({ duration: 15 });
  await first;
  assert.equal(sources.length, 0);
  await select("orbit");
  assert.equal(sources.length, 1);
});
