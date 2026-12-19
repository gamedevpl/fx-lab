import { APC_WHEEL_LOCAL, getApcState } from './scene.js';
import { smoothstep } from './terrain.js';

// A deterministic road-space imprint. Store contact time with each mark so
// reverse scrubbing and offline shutter samples leave no future impressions.
export const trackBounds = [-2, -44, 14, 40];
export const trackSeconds = 10;
const ppm = 40;

export function tireContact(m, [x, y, z]) {
  return [m[0]*x + m[4]*y + m[8]*z + m[12], m[2]*x + m[6]*y + m[10]*z + m[14]];
}

export function bakeTracks() {
  const [x0, z0, w, h] = trackBounds;
  const width = w*ppm, height = h*ppm;
  const data = new Uint8Array(width*height*4);
  // Unreached neighbours must not reveal a thin outline before contact.
  for (let i = 1; i < data.length; i += 2) data[i] = 255;
  // R/G describe rolling tread and B/A the sideways scrape. Keep the
  // earliest contact of all four axles on a side, even where they overlap.
  // Include the approach behind the starting camera.
  for (let frame = -240; frame <= trackSeconds*60; frame++) {
    const t = frame/60, state = getApcState(t);
    const m = state.hullMat;
    const sliding = t > state.hitT;
    const stamp = Math.round(Math.max(0,t)/trackSeconds*255);
    for (const wheel of APC_WHEEL_LOCAL) {
      const [x,z] = tireContact(m,wheel);
      const u = (x-x0)*ppm - 0.5, v = (z-z0)*ppm - 0.5;
      const half = sliding ? 0.32 : 0.235;
      const box = sliding ? 18 : 13;
      for (let j = Math.ceil(v-box); j <= v+box; j++) {
        for (let i = Math.ceil(u-box); i <= u+box; i++) {
          const dx = (i-u)/ppm, dz = (j-v)/ppm;
          const across = Math.abs(dx*m[0] + dz*m[2]);
          const along = dx*m[8] + dz*m[10];
          const r = Math.hypot(across/half, along/(sliding ? 0.28 : 0.115));
          if (r >= 1 || i < 0 || j < 0 || i >= width || j >= height) continue;
          const idx = 4*(j*width+i) + (sliding ? 2 : 0);
          const tread = Math.cos((z+dz - 0.48*across)*29 + x*0.13);
          const cut = sliding ? 1 : 0.66 + 0.34*smoothstep(-0.2,0.5,tread);
          const pressure = Math.round(255*cut*(1-smoothstep(0.7,1,r)));
          if (pressure <= data[idx]) continue;
          if (!data[idx]) data[idx+1] = stamp;
          data[idx] = pressure;
        }
      }
    }
  }
  return { data, width, height };
}

export function createTrackTexture(gl) {
  const {data,width,height} = bakeTracks();
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D,null);
  return { texture, vramBytes: data.byteLength };
}
