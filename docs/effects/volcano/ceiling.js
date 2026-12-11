// The same underside defines the basalt mesh and the emitting fissures.
export const outlets = [
  [-21, -14],
  [-10, -28],
];
export function ceilingHeight(x, z) {
  return (
    36.2 +
    0.088 * (-z - 14) +
    0.82 * Math.sin(x * 0.17 + z * 0.09) +
    0.4 * Math.cos(z * 0.31 - x * 0.22)
  );
}
export function createCeiling() {
  const columns = new Float32Array(outlets.length * 4);
  const shapes = new Float32Array(16 * 4),
    sections = new Float32Array(16 * 4);
  const beads = [],
    pockets = [0, 0],
    cycles = [0, 0],
    impact = [0, 0];
  const lamp = new Float32Array(4);
  let count = 0,
    landings = 0;
  function reset() {
    pockets.fill(0);
    cycles.fill(0);
    impact.fill(0);
    columns.fill(0);
    beads.length = 0;
    count = landings = 0;
    lamp.fill(0);
    outlets.forEach(([x, z], i) => {
      columns[i * 4] = x;
      columns[i * 4 + 1] = z;
    });
  }
  reset();
  function record(x, z, top, bottom, r, hanging, phase, seed) {
    sections.set([x, z, top, bottom], count * 4);
    shapes.set([r, hanging, phase, seed], count * 4);
    count++;
  }
  function step(dt, open, level, surface, onImpact) {
    if (dt <= 0) return;
    count = 0;
    lamp.fill(0);
    for (let i = 0; i < outlets.length; i++) {
      const [x, z] = outlets[i],
        mouth = ceilingHeight(x, z) + 0.16,
        radius = i ? 0.42 : 0.82;
      impact[i] *= Math.exp(-dt * 2.7);
      const period = (i ? 2.36 : 1.55) + 0.35 * Math.sin(1.7 * cycles[i] + i);
      if (open) pockets[i] += dt / period;
      const draining = !open && pockets[i] > 0;
      if (pockets[i] >= 1 || draining) {
        const fill = Math.min(1, pockets[i]);
        pockets[i] = Math.max(0, pockets[i] - 1);
        cycles[i]++;
        const y = mouth - radius * (.22 + 4.75 * fill * fill);
        const size = radius * Math.cbrt(fill);
        for (let j = 0; j < (fill > .55 ? 2 : 1); j++)
          beads.push({
            i,
            seed: cycles[i]-1+i+j*.81,
            x: x + j * 0.13,
            z: z - j * 0.17,
            y: y + j * size * 2.16,
            vy: j ? -0.14 : -1.9,
            vx: 0.13 * Math.sin(cycles[i] * 2.1 + i),
            r: size * (j ? 0.35 : 0.89),
            age: 0,
          });
      }
      const p = pockets[i];
      if (p * radius > lamp[3]) lamp.set([x, mouth - 0.38, z, p * radius]);
      if (p > 0.015)
        record(
          x,
          z,
          mouth,
          mouth - radius * (0.22 + 5.65 * p * p),
          radius * Math.pow(p, 0.45),
          1,
          p,
          cycles[i] + i,
        );
      columns[i * 4 + 2] = impact[i];
      columns[i * 4 + 3] = p;
    }
    for (let j = beads.length - 1; j >= 0; j--) {
      const b = beads[j];
      b.age += dt;
      b.y += dt * (b.vy - 6 * dt);
      b.vy -= 12 * dt;
      b.x += b.vx * dt;
      const stretch = b.r * (1 + Math.min(1.61, b.age * 1.12));
      const y = level + surface(b.x, b.z);
      if (b.y - stretch <= y) {
        impact[b.i] = Math.max(impact[b.i], Math.min(1, b.r * 1.7));
        columns[b.i * 4 + 2] = impact[b.i];
        landings++;
        onImpact?.([b.x, y, b.z], b.r ** 3 * 1.9, 1.05, -b.vy);
        beads.splice(j, 1);
        continue;
      }
      record(
        b.x,
        b.z,
        b.y + stretch,
        b.y - stretch,
        b.r*Math.sqrt(1.38*b.r/stretch),
        0,
        b.age,
        b.seed,
      );
      const power = b.r * 1.55;
      if (power > lamp[3]) lamp.set([b.x, b.y, b.z, power]);
    }
  }
  return {
    step,
    reset,
    columns,
    shapes,
    sections,
    lamp,
    get count() {
      return count;
    },
    get landings() {
      return landings;
    },
  };
}
