// CHANNEL=chrome PLAYWRIGHT_MODULE=... node tools/measure-rise.mjs [low|medium|high|film]
// Sample the simulated smoke instead of checking only the camera's target curve.
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const quality = process.argv[2] || 'medium';
const browser = await chromium.launch({ channel:process.env.CHANNEL, executablePath:process.env.CHANNEL ? undefined : process.env.CHROME_PATH, headless:true,
  args:['--enable-unsafe-webgpu','--enable-gpu','--use-angle=metal'] });
const timeout = setTimeout(() => browser.close(), 120000);
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (url.origin !== 'http://localhost' || !file.startsWith(resolve(root)+sep)) return route.abort();
    return route.fulfill({ path:file });
  });
  await page.goto('http://localhost/live/blank.html');
  const rows = await page.evaluate(async quality => {
    const { qualities } = await import('./index.js');
    const { createGas, release } = await import('./gas.js');
    const { cloudTop } = await import('../src/blast.js');
    const cells = quality === 'film' ? qualities.medium.filmCells : qualities[quality]?.cells;
    if (!cells) throw new Error('Expected low, medium, high or film');
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('A WebGPU adapter is required');
    const device = await adapter.requestDevice();
    const errors = [];
    device.onuncapturederror = e => errors.push(e.error.message);
    try {
      const gas = await createGas(device,cells);
      // WebGPU requires a multiple of 256 bytes for multi-row readback.
      const [w,h,d] = cells, bytesPerRow = Math.ceil(w*8/256)*256;
      const buffer = device.createBuffer({size:bytesPerRow*h*d,
        usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
      gas.ignite(release);
      const rows = [];
      for (const t of [18,22,26,30,33,36,39,40.5,42]) {
        while (gas.tau < t-1e-4) gas.step();
        const cmd = device.createCommandEncoder();
        cmd.copyTextureToBuffer({texture:gas.density},{buffer,bytesPerRow,rowsPerImage:h},cells);
        device.queue.submit([cmd.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const voxels = new Float16Array(buffer.getMappedRange());
        // Ignore isolated wisps. Quote the lower edge of the highest occupied layer.
        const layer = new Uint32Array(h);
        for (let z=0; z<d; z++) for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
          if (voxels[(z*h+y)*(bytesPerRow/2)+x*4+2] >= .15) layer[y]++;
        }
        buffer.unmap();
        const top = layer.findLastIndex(count => count >= 9);
        if (top < 0 || top === h-1) throw new Error('Empty or clipped cloud at '+t);
        const cell = gas.grid[3];
        rows.push({seconds:+gas.tau.toFixed(2), target_m:Math.round(cloudTop(gas.tau)),
          smoke_m:Math.round(top*cell), layer_m:Math.round(cell)});
      }
      if (errors.length) throw new Error(errors.join('\n'));
      return rows;
    } finally { device.destroy(); }
  }, quality);
  console.table(rows);
  if (rows.some((row,i) => i>0 && row.smoke_m <= rows[i-1].smoke_m)) {
    throw new Error('The measured crown stalled or fell during the wide shot');
  }
} finally {
  clearTimeout(timeout);
  await browser.close();
}
