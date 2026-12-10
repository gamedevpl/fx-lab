export function makeSpring(v = 0) { return { v, vel: 0 }; }
export function stepSpring(s, target, k, damp, dt, impulse = 0) {
  const h = Math.min(dt, 0.032);
  const acc = (target - s.v) * k - s.vel * damp + impulse;
  s.vel += acc * h;
  s.v += s.vel * h;
  return s.v;
}

// Analytical 2-Bone IK Solver (law of cosines in 3D with anatomical elbow pole vector!)
export function solveTwoBoneIK(shoulder, target, pole, L1, L2) {
  const dx = target[0] - shoulder[0], dy = target[1] - shoulder[1], dz = target[2] - shoulder[2];
  const rawDist = Math.hypot(dx, dy, dz) || 1e-5;
  const maxReach = (L1 + L2) * 0.985;
  const minReach = Math.abs(L1 - L2) + 0.04;
  const d = Math.max(minReach, Math.min(maxReach, rawDist));
  const ux = dx / rawDist, uy = dy / rawDist, uz = dz / rawDist;

  // Project pole vector perpendicular to shoulder->target axis to define natural elbow bend plane
  const px = pole[0] - shoulder[0], py = pole[1] - shoulder[1], pz = pole[2] - shoulder[2];
  const pd = px * ux + py * uy + pz * uz;
  let bx = px - ux * pd, by = py - uy * pd, bz = pz - uz * pd;
  const bl = Math.hypot(bx, by, bz);
  if (bl < 1e-4) { bx = 0; by = -1; bz = 0; } else { bx /= bl; by /= bl; bz /= bl; }

  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const along = L1 * cosA;
  const bend = L1 * sinA;

  const elbow = [
    shoulder[0] + ux * along + bx * bend,
    shoulder[1] + uy * along + by * bend,
    shoulder[2] + uz * along + bz * bend,
  ];
  const wrist = [
    shoulder[0] + ux * d,
    shoulder[1] + uy * d,
    shoulder[2] + uz * d,
  ];
  return { elbow, wrist };
}
