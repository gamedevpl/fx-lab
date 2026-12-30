import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pass, viewFor } from "../docs/effects/slalom/index.js";
import { EFFECTS, getEffect } from "../docs/src/catalog.js";

test("Slalom has its own route, comparison steps and licence links", () => {
  const lesson = getEffect("slalom");
  assert.equal(lesson.id,"slalom");
  assert.equal(getEffect("splats").id,"splats");
  assert.equal(EFFECTS.filter(fx => fx.id === lesson.id).length,1);
  assert.equal(lesson.steps.length,6);
  for (const step of lesson.steps) {
    assert.ok(step.sources.some(s=>s.url.endsWith("/by/3.0/")));
    assert.equal(step.compareLeft,0);
    assert.ok(lesson.steps[step.compareRight]);
    assert.ok(step.notePl && step.noteEn);
    assert.equal(EFFECTS.flatMap(fx=>fx.steps).filter(s=>s.id===step.id).length,1);
  }
  assert.match(readFileSync(new URL("../docs/slalom/index.html",import.meta.url),"utf8"), /data-fx="slalom"/);
});

test("The camera aligns before discs close and ends at the starting pose", () => {
  assert.deepEqual(pass(0),pass(1));
  assert.ok(pass(0).yaw > 0);
  assert.equal(pass(.36).yaw,0);
  assert.equal(pass(.36).size,pass(0).size);
  assert.equal(pass(.60).size,1);
  assert.equal(pass(.60).yaw,0);
});

test("All depth and flow tiles fit the shader's atlas layout", () => {
  for (const name of ["depth-0","depth-1","depth-2","depth-3","velocity"]) {
    const data = readFileSync(new URL("../docs/effects/slalom/"+name+".png", import.meta.url));
    const dim = [data.readUInt32BE(16),data.readUInt32BE(20)];
    assert.deepEqual(dim,name==="velocity" ? [1024,576] : [2048,1152]);
  }
});

test("Size only keeps the recorded view and leaves the original orbit available", () => {
  const lesson = getEffect("slalom");
  const mode = lesson.steps.find(step => step.id === "SL6");
  assert.equal(lesson.defaultStep,4);
  assert.equal(mode.tabPl,"Rozmiar");
  assert.equal(mode.defaultSplit,false);
  assert.equal(mode.compareRight,mode.stage);
  assert.equal(mode.action,undefined);
  const camera = {yaw:1.1,pitch:-.5,dist:1.4};
  for (const t of [0,.5,.95]) {
    for (const orbit of [true,false]) {
      assert.deepEqual(viewFor(mode.stage,t,camera,orbit),{yaw:0,pitch:0,dist:1});
    }
  }
  assert.equal(viewFor(4,0,camera,true).yaw,pass(0).yaw);
  assert.deepEqual(viewFor(4,0,camera,false),camera);
});
