// Measure each baked volume in its own coordinates. Exclude the border
// voxels that are copied into adjacent bricks for trilinear filtering.
export function measurePlume(indirection, pool, macro, pad, poolW, poolH, frames) {
  const size = pad - 2;
  const n = macro * size;
  const track = [];
  for (let frame = 0; frame < frames; frame++) {
    // A height-weighted second moment tracks the cap even as the ground
    // surge spreads faster. Using the full footprint would drag it sideways.
    let mass = 0, cx = 0, cz = 0, rr = 0, yy = 0;
    for (let z = 0; z < macro; z++) for (let y = 0; y < macro; y++) for (let x = 0; x < macro; x++) {
      const i = 4 * (((frame * macro + z) * macro + y) * macro + x);
      if (!indirection[i + 3]) continue;
      const bx = indirection[i] * pad + 1;
      const by = indirection[i+1] * pad + 1;
      const bz = indirection[i+2] * pad + 1;
      for (let k = 0; k < size; k++) for (let j = 0; j < size; j++) {
        const row = 4 * (((bz + k) * poolH + by + j) * poolW + bx);
        const v = (y * size + j + 0.5) / n;
        const w = (z * size + k + 0.5) / n;
        for (let l = 0; l < size; l++) {
          const u = (x * size + l + 0.5) / n;
          const weight = pool[row + 4*l] * v * v;
          mass += weight;
          cx += u * weight;
          cz += w * weight;
          rr += (u*u + w*w) * weight;
          yy += v*v * weight;
        }
      }
    }
    if (mass === 0) throw new Error('Empty plume frame ' + frame);
    cx /= mass;
    cz /= mass;
    const radius = Math.sqrt(Math.max(1 / (n*n), rr / mass - cx*cx - cz*cz));
    track.push([radius, Math.sqrt(yy / mass), cx, cz]);
  }
  return track;
}

// A uniform cubic B-spline keeps both the value and its first two
// derivatives continuous. Align the rising, expanding volumes before
// blending density and heat. The base stays anchored at ground level.
export function plumeBlend(track, progress) {
  const last = track.length - 1;
  const position = Math.min(1, Math.max(progress, 0)) * last;
  const key = Math.floor(position), f = position - key;
  const weights = [(1-f)**3/6, (4 - 6*f*f + 3*f**3)/6,
    (1+3*f + 3*f*f - 3*f**3)/6, f**3/6];
  const frames = [-1,0,1,2].map(d => Math.max(0, Math.min(last, key+d)));
  const shape = [0,0,0,0];
  frames.forEach((frame,i) => {
    track[frame].forEach((value,j) => { shape[j] += value * weights[i]; });
  });
  const transform = frames.flatMap(frame => {
    const [r,h,x,z] = track[frame];
    const scale = r / shape[0];
    return [scale, h / shape[1], x - shape[2]*scale, z - shape[3]*scale];
  });
  return {frames, weights, transform, shape};
}

// The cloud keeps rising through the slow foreground shot. Use scene time
// in all lenses so a pause, a cut or a reverse seek cannot change the shape.
export function plumeAge(dt) {
  // Warp the authored smoke clock smoothly as the silhouette grows.
  // Leave the opening intact, keep lifting through the final shot.
  const t = Math.max(0,dt-3.5);
  return dt - .73*(t+9.4*Math.expm1(-t/9.4));
}

export function plumeProgress(dt) {
  const age = Math.max(0, Math.min(1, dt/13.7));
  return age+0.97*age*(1-age);
}
