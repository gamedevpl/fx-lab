// node tools/stills.mjs OUT_DIR time...   (PLAYWRIGHT_MODULE, CHROME_PATH, SIZE=960x540)
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const [out, ...times] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [width, height] = (process.env.SIZE || '960x540').split('x').map(Number);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true,
  args: ['--mute-audio', '--enable-gpu', ...(process.platform === 'darwin' ? ['--use-gl=angle', '--use-angle=metal'] : [])] });
const guard = setTimeout(() => browser.close(), 8 * 60 * 1000);
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const origin = 'http://localhost:55444';
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (url.origin !== origin || !file.startsWith(root) || !existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  page.on('pageerror', e => console.error('page error:', e.message.slice(0, 1500)));
  page.on('console', m => { if (m.type() === 'error') console.error(m.text().slice(0, 700)); });
  await page.goto(origin + '/perihelion/capture.html');
  await page.waitForFunction(() => window.film?.ready, null, { timeout: 240000 });
  for (const t of times) {
    const began = Date.now();
    const data = await page.evaluate(t => {
      window.film.draw(+t, { scale: 1, quality: 2 });
      if (window.film.gl.getError()) console.error('GL error at ' + t);
      return window.film.canvas.toDataURL('image/jpeg', .93).split(',')[1];
    }, t);
    writeFileSync(path.join(out, `p${(+t).toFixed(2).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
    console.log(t, Date.now() - began, 'ms');
  }
} finally {
  clearTimeout(guard);
  await browser.close();
}
