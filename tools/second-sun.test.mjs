import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EFFECTS, getEffect } from "../docs/src/catalog.js";
import { secondSunLesson as lesson, passEdges } from "../docs/effects/second-sun/lesson.js";
import { lensToTime, timeToLens } from "../docs/effects/second-sun/src/lens-time.js";
import { CameraController } from "../docs/effects/second-sun/src/camera.js";
import { getWorldState, forestFootprints } from "../docs/effects/second-sun/src/scene.js";
import { WORLD } from "../docs/effects/second-sun/src/terrain.js";

test("a fallen stand emits from the crown while a sheltered tree only casts shade", () => {
  const footprints = forestFootprints([
    18, 12, -300, 20, 0, 5, 0.5, 1,
    60, 12, -300, 20, 0, 5, 0.5, 0.3,
  ]);
  const at = (x,z,channel) => footprints[2*((z+864)*1536+x+768)+channel];
  assert(at(18,-300,0)>230);
  assert(at(18,-287,1)>230);
  assert.equal(at(18,-287,0),0);
  assert(at(60,-300,0)>230);
  assert.equal(at(60,-287,1),0);
  assert.equal(at(18,-313,1),0);
});

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("Second Sun uses the shared player under its catalog slug", () => {
  assert.equal(getEffect("second-sun"), lesson);
  assert.equal(lesson.sourcePath, "docs/effects/" + lesson.id);
  assert.equal(EFFECTS.filter(fx => fx.id === lesson.id).length, 1);
  assert.equal(lesson.standalone, undefined);
  const page = read("docs/second-sun/index.html");
  assert.match(page, /data-fx="second-sun"/);
  assert.match(page, /src="\.\.\/src\/app\.js/);
  assert.match(page, /rel="canonical" href="https:\/\/gamedevpl.github.io\/fx-lab\/second-sun\/"/);
  assert.match(read(lesson.sourcePath + "/README.md"), /\/second-sun\/\?step=3&split=1/);
});

test("each bilingual Second Sun chapter is addressable, with a unique id", () => {
  const allIds = EFFECTS.flatMap(fx => fx.steps.map(step => step.id));
  assert.equal(lesson.steps.length, 6);
  assert.equal(lesson.defaultStep, 5);
  for (const step of lesson.steps) {
    assert.equal(allIds.filter(id => id === step.id).length, 1);
    for (const key of ["en", "pl", "tabEn", "tabPl", "noteEn", "notePl", "leftTagEn", "rightTagEn", "leftTagPl", "rightTagPl"]) {
      assert.ok(step[key]?.length, step.id + " " + key);
    }
  }
});

test("split reveals only the new pass until the full-stack comparison", () => {
  for (const [i, step] of lesson.steps.entries()) {
    const edges = active => Object.values(passEdges(step, { enabled: active, pos: 0.37 }));
    assert.deepEqual(edges(false), [0,1,2,3,4].map(pass => pass <= i ? 0 : 1));
    assert.deepEqual(edges(true), [0,1,2,3,4].map(pass =>
      i === 5 || pass === i ? 0.37 : pass < i ? 0 : 1));
  }
});

test("changing scrubber scale preserves the frame across all phases", () => {
  for (let frame = 0; frame <= WORLD.DURATION * 60; frame++) {
    const time = frame / 60;
    assert.ok(Math.abs(lensToTime(timeToLens(time)) - time) < 1e-8);
  }
});

test("the lens recovers before the underside cools and does not pulse again", () => {
  const { DET_TIME: start, DURATION: end } = WORLD;
  const calm = getWorldState(start);
  assert.equal(calm.whiteCore + calm.underglow + calm.fireballGlow, 0);
  assert(getWorldState(start + 0.05).flash1 > 0.99);
  assert(getWorldState(start + 0.45).exposure < calm.exposure / 2);
  assert(getWorldState(4).whiteCore > 0.9);
  const mid = getWorldState(8);
  assert(mid.exposure > getWorldState(4).exposure);
  assert.equal(mid.whiteCore, 0);
  // The orange band recedes into the folds before the cabin falls.
  assert(getWorldState(5.8).underglow > .95);
  assert(mid.underglow > .45 && mid.underglow < .65);
  assert(getWorldState(10).underglow < .03);
  let prev = mid;
  for (let i = 1; i <= (end-8)*60; ++i) {
    const next = getWorldState(8+i/60);
    for (const key of ["whiteCore", "underglow", "fireballGlow"]) {
      assert(next[key] >= 0 && next[key] <= prev[key], key);
      assert(prev[key]-next[key] < 0.01, key);
    }
    prev = next;
  }
  assert(prev.underglow === 0 && prev.fireballGlow < 1e-6);
  assert.deepEqual(getWorldState(8), mid);
});

test("road and overlook keep the crown and valley floor in view after the impact", () => {
  for (const mode of ["ground", "overlook"]) {
    const cam = new CameraController(null);
    cam.setMode(mode);
    const frame = t => {
      cam.update(t, 0, 16/9);
      const half = cam.fovDeg * Math.PI / 360;
      return [cam.pitch - half, cam.pitch + half];
    };
    const [bottom,top] = frame(WORLD.DURATION);
    // The projected crown reaches about 39 degrees in the final road shot.
    assert(top > (mode === "ground" ? 0.73 : 0.64));
    assert(bottom < -0.15);
    const a = frame(12);
    frame(16);
    assert.deepEqual(frame(12), a);
  }
});
