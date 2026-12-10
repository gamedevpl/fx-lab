import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAnvilMesh,
  buildVolcanoEnvironmentMesh,
} from "../docs/effects/volcano/mesh.js";
import {
  contactGeometry,
  createContactSystem,
  CONTACT_CAPACITY,
} from "../docs/effects/volcano/contact.js";

const trace = contactGeometry([
  { mesh: buildVolcanoEnvironmentMesh(), origin: [0, 0, 0] },
  { mesh: buildAnvilMesh(), origin: [0.62, 6.2, 0] },
]);

test("forge surface, inclined rock and the drop beyond the anvil lip are distinct", () => {
  const hit = (x, z) => trace([x, 12, z], [x, -8, z]);
  assert.ok(Math.abs(hit(0.66, 0.12).point[1] - 7.122) < 0.001);
  assert.ok(hit(0.66, 0.12).n[1] > 0.99);
  assert.ok(hit(1.12, 0.34).point[1] < 6.3);
  assert.ok(hit(-4.8, -3.7).n[1] < 0.94);
});

test("pinch-off, landing, runout, secondary fall and solidification survive a reset and replay", () => {
  const state = createContactSystem(trace);
  function run() {
    state.reset();
    for (let i = 0; i < 4; i++) {
      state.burst(i % 2 ? -4 : 0, 1);
      for (let j = 0; j < 180; j++) state.step(1 / 60, 0);
    }
    const hot = state.getStats();
    for (let j = 0; j < 840; j++) state.step(1 / 60, 0);
    const cold = state.getStats();
    assert.equal(hot.released, 24);
    assert.ok(hot.edgeDrops > 0);
    assert.ok(hot.impacts > hot.released);
    assert.ok(hot.merged > 0);
    assert.ok(hot.runoutSegments > 0);
    assert.ok(cold.patches > 0);
    assert.equal(cold.solid, cold.patches);
    assert.equal(cold.flows + cold.drops + cold.tongues, 0);
    assert.ok(state.pack([14, 0, 0, 0], 0) <= CONTACT_CAPACITY);
    assert.ok(state.data.every(Number.isFinite));
    return cold;
  }
  assert.deepEqual(run(), run());
});

test("returning melt crosses the lake surface before submerged rock", () => {
  const submerged = (a, b) => a[1] > -1 && b[1] <= -1
    ? { point: [a[0], -1, a[2]], n: [0, 1, 0] } : null;
  const state = createContactSystem(submerged);
  state.burst(0, 1, true);
  const hits = [];
  for (let i = 0; i < 300; i++) state.step(1 / 60, 0, (...hit) => hits.push(hit));
  assert.equal(hits.length, 9);
  assert.equal(state.getStats().lakeReturns, hits.length);
  assert.equal(state.getStats().impacts, 0);
  for (const [point, amount, heat, speed] of hits) {
    assert.ok(Math.abs(point[1]) < 1e-8);
    assert.ok(amount > 0 && heat > 0 && speed > 0);
  }
  assert.ok(hits.some(([p]) => p[0] > 10 && p[2] > 6));
});

test("the base of a growing tongue travels with its breaker", () => {
  const state = createContactSystem(() => null);
  state.burst(-4, 1);
  function radiusAfter(ticks) {
    for (let i = 0; i < ticks; i++) state.step(1 / 60, -4);
    state.pack([0, 0, 0, 0], -4);
    assert.ok(state.data[1] > -4.27 && state.data[1] < -1);
    return Math.hypot(state.data[0], state.data[2]);
  }
  const start = radiusAfter(12);
  assert.ok(Math.abs(radiusAfter(30) - start - 3.2) < 0.12);
});
