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
