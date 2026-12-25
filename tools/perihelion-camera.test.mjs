import test from "node:test";
import assert from "node:assert/strict";
import { CameraController } from "../docs/effects/perihelion/scene/camera.js";
import { sky, widest } from "../docs/effects/perihelion/scene/orbit.js";
import { WORLD, meshHeight, terrainH } from "../docs/effects/perihelion/scene/terrain.js";
import { relief } from "../docs/effects/perihelion/live/relief.js";
import { cloudTop } from "../docs/effects/perihelion/src/blast.js";
import { advance, blinded, keepOutside, overlook, place, sample, updateCamera, views } from "../docs/effects/perihelion/src/sandbox.js";

const road = views.find(v => !v.orbit), near = views.find(v => v.orbit);
const turns = Array.from({ length:48 }, (_, i) => i/48*2*Math.PI);
const ready = view => { const c = new CameraController(null); place(c, view, 16/9); updateCamera(c, 0, 0, 16/9); return c; };

test("turning the head changes no light, clock or drawing", () => {
  for (const t of [0,.05,.24,.8,8,30]) {
    const shots = turns.map(yaw => {
      const camera = ready(road);
      camera.freeYaw = yaw; updateCamera(camera, t, 0, 16/9);
      // The mix of the sound follows the head on purpose.
      const { back, yaw: own, ...rest } = sample(t, road, camera);
      return JSON.stringify(rest);
    });
    assert.equal(new Set(shots).size, 1, `t=${t}`);
  }
});

test("the near and distant drawing of the fire blend over a wide band", () => {
  const ground = terrainH(20,-100);
  for (const path of [h => [20,ground+h,-100], z => [0,terrainH(0,z)+2,z]]) {
    let last = overlook(path(0));
    assert(last < .01);
    for (let k = 2; k <= 500; k += 2) {
      const now = overlook(path(k));
      assert(now >= last-1e-9 && now-last < .04);
      last = now;
    }
    assert(last > .99);
  }
});

test("an orbit stays on the map, above the ground and outside the cloud", () => {
  const camera = ready(near);
  for (const t of [0,6,30,60]) {
    const cloud = cloudTop(t);
    for (const radius of [3200,8000,16000]) for (const elevation of [-.3,0,.5,1.46]) {
      for (const azimuth of turns) {
        camera.setOrbit(azimuth, elevation, radius);
        const [x,y,z] = camera.orbitPosition(cloud);
        assert(Math.abs(x) <= sky.x+1 && z >= sky.back-1 && z <= sky.front+1);
        assert(y > relief(x,z)+20, `${t} ${radius} ${elevation} ${azimuth}`);
        assert(y <= sky.ceiling);
        assert(camera.orbitRadius(cloud) >= Math.min(1425+.41*cloud, widest(azimuth))-1);
      }
    }
  }
});

test("a drag past the limit of the orbit answers at once on the way back", () => {
  const camera = ready(near);
  for (const way of [1,-1]) {
    for (let i = 0; i < 60; i++) camera.turnOrbit(0, .1*way);
    const edge = camera.orbitPosition(camera.cloud);
    camera.turnOrbit(0, -.05*way);
    assert(Math.hypot(...camera.orbitPosition(camera.cloud).map((v, i) => v-edge[i])) > 100);
  }
});

test("leaving the orbit and coming back keeps the lens in place", () => {
  const camera = ready(near);
  camera.setOrbit(1.1, .3, 9000); updateCamera(camera, 20, 0, 16/9);
  const before = [...camera.pos], yaw = camera.yaw;
  camera.enterFreeFromCurrent(); updateCamera(camera, 20, 0, 16/9);
  camera.enterOrbitFromCurrent(); updateCamera(camera, 20, 0, 16/9);
  camera.pos.forEach((v, i) => assert(Math.abs(v-before[i]) < 2));
  assert(Math.abs(camera.yaw-yaw) < 1e-6);
});

test("a flight cannot enter the standing house or the ground", () => {
  const camera = ready(road);
  for (const yaw of turns) {
    camera.setFreePose([-13.8+20*Math.sin(yaw), 23, -38.5+20*Math.cos(yaw)], yaw, 0, 60);
    camera.keys.add("KeyW");
    for (let i = 0; i < 180; i++) {
      updateCamera(camera, 0, 1/60, 16/9);
      const [x,y,z] = camera.pos;
      assert(!keepOutside([x,y-1e-6,z]) || keepOutside([x,y,z]) === false || Math.hypot(...[x,y,z].map((v,k) => v-camera.freePos[k])) < 1e-6);
      assert(y >= Math.max(terrainH(x,z), meshHeight(x,z))+.8);
    }
  }
  const inside = [-13.8,23,-38.5];
  assert(keepOutside(inside));
  assert(Math.hypot(inside[0]+13.8, inside[2]+38.5) > 2 || inside[1] > 25);
});

test("the automatic pace hurries only while nothing can be seen", () => {
  const camera = ready(road);
  assert.equal(blinded(0, road, camera), false);
  assert.equal(blinded(4, road, camera), true);
  assert.equal(blinded(10, road, camera), false);
  assert.equal(blinded(4, near, camera), false);
  assert(advance(1, .1, 0, true) > advance(1, .1, 0, false));
  assert.equal(advance(1, .1, .25, true), advance(1, .1, .25, false));
});

test("orbiting 360 degrees glides over ridges without altitude spikes or FOV breathing", () => {
  const far = views.find(v => v.id === "far");
  for (const view of [near, far]) {
    const camera = ready(view);
    const fovs = new Set();
    let prevY = null, maxDelta = 0, maxY = -1e9;
    for (let deg = 0; deg <= 360; deg += 5) {
      camera.setOrbit(deg * Math.PI / 180, view.orbit[1], view.orbit[2]);
      updateCamera(camera, 0, 0, 16/9);
      const [x, y, z] = camera.pos;
      assert(y > relief(x, z) + 80, `${view.id} deg=${deg}`);
      if (prevY !== null) maxDelta = Math.max(maxDelta, Math.abs(y - prevY));
      prevY = y;
      maxY = Math.max(maxY, y);
      fovs.add(camera.fovDeg.toFixed(4));
    }
    assert(maxY < 3200, `${view.id} maxY=${maxY}`);
    assert(maxDelta < 300, `${view.id} maxDelta=${maxDelta}`);
    assert.equal(fovs.size, 1, `${view.id} FOV changed across orbit: ${[...fovs]}`);
  }
});

test("horizontal orbit drags with minor vertical jitter do not stay pinned after a ridge", () => {
  const far = views.find(v => v.id === "far");
  const camera = ready(far);
  const startEl = camera.elevation;
  for (let i = 0; i < 160; i++) camera.turnOrbit(Math.PI * 2 / 160, (i % 2 ? 1 : -1) * 0.002);
  assert(Math.abs(camera.elevation - startEl) < 0.05, `elevation drifted from ${startEl} to ${camera.elevation}`);
});

test("valley viewpoints support local orbit without jumping or entering the house", () => {
  for (const view of views.filter(v => !v.orbit)) {
    const camera = ready(view);
    const beforePos = [...camera.pos], beforeYaw = camera.yaw, beforePitch = camera.pitch, beforeFov = camera.fovDeg;
    camera.enterOrbitFromCurrent();
    updateCamera(camera, 0, 0, 16/9);
    assert.equal(camera.mode, "orbit");
    assert.equal(camera.high, false);
    camera.pos.forEach((v, i) => assert(Math.abs(v - beforePos[i]) < 1e-3, `${view.id} pos[${i}] jumped`));
    assert(Math.abs(Math.atan2(Math.sin(camera.yaw - beforeYaw), Math.cos(camera.yaw - beforeYaw))) < 1e-3);
    assert(Math.abs(camera.pitch - beforePitch) < 1e-3);
    assert.equal(camera.fovDeg, beforeFov);
    for (let i = 0; i < 36; i++) {
      camera.turnOrbit(Math.PI * 2 / 36, 0);
      updateCamera(camera, 0, 0, 16/9);
      const [x, y, z] = camera.pos;
      assert(y >= Math.max(terrainH(x, z), meshHeight(x, z)) + .8, `${view.id} below ground`);
      const q = [x, y, z];
      if (keepOutside(q)) assert(Math.hypot(q[0] - x, q[1] - y, q[2] - z) < 1e-5, `${view.id} entered cabin`);
    }
    const afterOrbit = [...camera.pos];
    camera.enterFreeFromCurrent();
    updateCamera(camera, 0, 0, 16/9);
    camera.pos.forEach((v, i) => assert(Math.abs(v - afterOrbit[i]) < 1e-3, `${view.id} free exit jumped`));
  }
});

test("valley free flight can climb above the full rising mushroom cap", () => {
  const camera = ready(road);
  camera.setFreePose([2000, cloudTop(60) + 1200, 1500], 0.6, -0.35, 57);
  updateCamera(camera, 60, 0, 16/9);
  assert(camera.pos[1] > cloudTop(60) + 500, `ceiling clamped too low: ${camera.pos[1]} vs ${cloudTop(60)}`);
  assert(camera.far > camera.pos[1] * 2, `far clip ${camera.far} too short for altitude ${camera.pos[1]}`);
});
