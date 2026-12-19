import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EFFECTS, getEffect } from "../docs/src/catalog.js";
import { secondSunLesson as lesson, passEdges } from "../docs/effects/second-sun/lesson.js";
import { lensToTime, timeToLens } from "../docs/effects/second-sun/src/lens-time.js";
import { WORLD } from "../docs/effects/second-sun/src/terrain.js";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("Second Sun uses the shared player and preserves the old route", () => {
  assert.equal(getEffect("second-sun"), lesson);
  assert.equal(getEffect("tactical-nuke-v3"), lesson);
  assert.equal(EFFECTS.filter(fx => fx.id === lesson.id).length, 1);
  assert.equal(lesson.standalone, undefined);
  const page = read("docs/second-sun/index.html");
  assert.match(page, /data-fx="second-sun"/);
  assert.match(page, /src="\.\.\/src\/app\.js/);
  assert.match(page, /rel="canonical" href="https:\/\/gamedevpl.github.io\/fx-lab\/second-sun\/"/);
  const old = read("docs/tactical-nuke-v3/index.html");
  assert.match(old, /location\.replace\("\.\.\/second-sun\/" \+ location\.search \+ location\.hash\)/);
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
