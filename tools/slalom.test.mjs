import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pass, viewFor } from "../docs/effects/slalom/index.js";
import { motionAt } from "../docs/effects/slalom/renderer.js";
import { discs, project } from "../docs/effects/slalom/shaders.js";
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

test("Slalom separates the two single controls, free controls and automatic playback", () => {
  const {steps,defaultStep} = getEffect("slalom");
  assert.deepEqual(steps.map(s => s.slug), ["film","depth","size","angle","free","demo"]);
  assert.deepEqual(steps.map(s => s.controls), [
    ["frame"], ["frame"], ["size"], ["angle"], ["angle","size","density","frame"], ["frame"],
  ]);
  assert.equal(steps[defaultStep].slug,"demo");
  assert.deepEqual(steps.filter(s => s.action).map(s => s.action.id), ["match","takeover"]);
  const names = steps.flatMap(s => [s.slug,s.id.toLowerCase(),...s.aliases]);
  assert.equal(new Set(names).size,names.length);
  const old = id => steps.find(s => s.aliases.includes(id))?.slug;
  assert.deepEqual(["1","2","3","4","5","6","sl4"].map(old),
    ["film","depth","free","free","demo","size","free"]);
});

const mode = name => getEffect("slalom").steps.find(s => s.slug === name).stage;
const reference = {yaw:0,pitch:0,dist:1,size:1,density:1};
const camera = {yaw:-.74,pitch:-.5,dist:1.4};
const settings = {size:.4,density:.3};

test("Angle only locks size at 1x, density and zoom while the skier moves", () => {
  const angle = mode("angle");
  for (const t of [0,.24,.5,.75,.99]) {
    for (const yaw of [-.9,0,.7]) {
      for (const size of [.2,1,2.5]) {
        assert.deepEqual(viewFor(angle,t,{...camera,yaw},{...settings,size}),
          {...reference,yaw});
      }
    }
  }
  for (const sign of [-1,1]) {
    assert.equal(viewFor(angle,0,{...camera,yaw:3*sign}).yaw,sign*Math.PI/3);
  }
});

test("Size only fixes the view while free mode allows the same settings together", () => {
  for (const t of [0,.5,.95]) {
    assert.deepEqual(viewFor(mode("size"),t,camera,settings), {...reference,size:settings.size});
    assert.deepEqual(viewFor(mode("free"),t,camera,settings), {...camera,...settings});
    assert.deepEqual(viewFor(mode("demo"),t,camera,settings), {...reference,...pass(t)});
    for (const name of ["film","depth"]) {
      assert.deepEqual(viewFor(mode(name),t,camera,settings),reference);
    }
  }
});

test("Scenery points follow camera travel independently of the skier", () => {
  const tracks = JSON.parse(readFileSync(new URL("../docs/effects/slalom/pan.json",import.meta.url)));
  assert.equal(tracks.camera.length,64);
  assert.equal(tracks.torso.length,64);
  for (let frame=0;frame<64;frame+=.25) {
    const {a,b,pan,offsetA,offsetB,skier} = motionAt(tracks,Math.min(frame,63));
    for (const [i,offset] of [[a,offsetA],[b,offsetB]]) {
      for (const k of [0,1]) {
        // A cell's source location must agree from both sides of a
        // frame boundary even when the stabilised crop changes.
        const expected = tracks.camera[0][k]+tracks.camera[i][k+2];
        assert.ok(Math.abs((pan[k]+offset[k])-expected)<1e-6);
        assert.ok(Number.isFinite(skier[k]));
      }
    }
  }
  const first = motionAt(tracks,0), turn = motionAt(tracks,16), end = motionAt(tracks,63);
  assert.ok(turn.pan[0]-first.pan[0]>100);
  assert.ok(end.pan[0]-turn.pan[0]<-200);
  assert.ok(Math.abs(turn.skier[0]-turn.pan[0])>100);
  assert.ok(tracks.gates.some(([frame])=>frame===14));
  assert.ok(tracks.gates.some(([frame])=>frame===54));
});

test("Scenery and gate samples load from the licensed shot and share the disc shader", () => {
  for (const file of ["piste-0","piste-1","piste-2","piste-3","gates"]) {
    const data = readFileSync(new URL("../docs/effects/slalom/"+file+".webp",import.meta.url));
    assert.equal(data.toString("ascii",8,12),"WEBP");
  }
  assert.match(project,/gl_PointSize\s*=.*size/);
  assert.match(discs,/gl_PointCoord/);
  assert.doesNotMatch(discs,/sampler2D|texture\s*\(/);
});
