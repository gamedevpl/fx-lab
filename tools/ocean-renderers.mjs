// Run against docs/ served on localhost, like tools/ocean-webgpu.mjs.
import assert from "node:assert/strict";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root = new URL(process.argv[2] || "http://127.0.0.1:8643/");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 720 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.addInitScript(() => {
    const test = location.hash.slice(1);
    window.contexts = [];
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
      if (this.id === "c" || this.id === "wave") window.contexts.push(kind);
      if (kind === "webgpu" && test === "context") return null;
      return getContext.call(this, kind, ...args);
    };
    if (test === "missing") Object.defineProperty(navigator, "gpu", {value: undefined});
    if (test === "adapter") navigator.gpu.requestAdapter = async () => null;
    if (test === "device") GPUAdapter.prototype.requestDevice = async () => { throw Error("Rejected device"); };
    if (test === "pipeline") GPUDevice.prototype.popErrorScope = async () => new Error("Pipeline validation failed");
    if (test === "lost") {
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function(...args) {
        const device = await request.apply(this, args);
        window.dropDevice = () => device.destroy();
        return device;
      };
    }
  });
  const open = path => page.goto(new URL(path, root).href);
  const wait = async backend => {
    await page.locator('[data-renderer="' + backend + '"][aria-pressed=true]').waitFor();
    assert.equal(await page.evaluate(() => FXLAB.backend()), backend);
    assert.equal(new URL(page.url()).pathname, new URL("ocean/", root).pathname);
    assert.equal(await page.locator("#stepsBar [aria-selected=true] b").textContent(), "SOTA");
    if (backend === "webgpu") {
      await page.waitForFunction(() => FXLAB.debug()?.tick > 0);
      assert.equal(await page.locator("#wave").isVisible(), true);
    } else {
      await page.waitForFunction(() => FXLAB.debug()?.time > 0 && !!FXLAB.debug()?.camera);
      assert.equal(await page.locator("#wave").isVisible(), false);
      assert.equal(await page.locator(".ocean-camera").isVisible(), true);
    }
  };
  await open("ocean/");
  await wait("webgpu");
  assert.deepEqual(await page.evaluate(() => window.contexts), ["webgpu"]);
  assert.equal(new URL(page.url()).search, "");
  assert.equal(await page.locator("#water").isVisible(), false);
  assert.equal(await page.evaluate(() => FXLAB.debug().tool), "orbit");
  await page.locator("#actionBtn").click();
  assert.equal(await page.locator("#water").isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#water").isVisible(), false);
  await page.locator(".ocean-views [data-view=under]").click();
  await page.locator('[data-renderer="webgl2"]').click();
  await wait("webgl2");
  assert.deepEqual(await page.evaluate(() => window.contexts), ["webgl2"]);
  assert.equal(new URL(page.url()).searchParams.get("view"), "under");
  assert.equal(await page.locator('[data-renderer="webgpu"]').isEnabled(), true);
  await page.locator('[data-renderer="webgpu"]').click();
  await wait("webgpu");
  assert.equal(await page.evaluate(() => FXLAB.debug().view), "under");

  await open("ocean/?step=6&lang=pl");
  await page.locator(".ocean-camera").waitFor();
  assert.deepEqual(await page.evaluate(() => window.contexts), ["webgl2"]);
  await page.locator("#stepsBar button").last().click();
  await wait("webgpu");
  await page.locator("#splitBtn").click();
  await page.locator("#wave.compare").waitFor();
  await page.locator("#splitBtn").click();
  await page.keyboard.press("h");
  assert.equal(await page.locator("#card").isVisible(), false);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator("#wave").isVisible(), false);
  assert.equal(await page.evaluate(() => FXLAB.backend()), "webgl2");
  await page.locator("#next").click();
  await wait("webgpu");
  assert.equal(await page.locator("#card").isVisible(), true);
  assert.equal(await page.locator("#stepTitle").textContent(), "Otwarty ocean");

  await open("water/?lang=pl&renderer=webgl2");
  await page.locator("#catalogBtn").click();
  await page.locator('.fx-card[data-fx="ocean"]').click();
  await wait("webgpu");
  assert.equal(await page.locator("#water").isVisible(), false);
  await page.evaluate(() => FXLAB.show("water"));
  await page.locator("#wave").waitFor({state:"hidden"});
  await page.evaluate(() => FXLAB.show("ocean"));
  await wait("webgpu");

  await open("ocean/?lang=pl&view=under#lost");
  await wait("webgpu");
  await page.evaluate(() => window.dropDevice());
  await wait("webgl2");
  assert.equal(await page.locator(".ocean-camera [data-view=under]").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#wave").count(), 0);
  assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation").length), 1);
  for (const failure of ["missing","adapter","device","context","pipeline"]) {
    await open("ocean/?lang=pl&renderer=webgpu&view=under&tool=push#" + failure);
    await wait("webgl2");
    assert.equal(await page.locator('[data-renderer="webgpu"]').isDisabled(), true);
    assert.equal(await page.locator("#actionBtn").textContent(), "Wielka fala");
    assert.equal(await page.locator("#wave").count(), 0);
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("view"), "under");
    assert.equal(url.searchParams.has("renderer") || url.searchParams.has("tool"), false);
    await page.locator("#actionBtn").click();
    await page.waitForFunction(() => FXLAB.debug().rogue > 0);
    console.log("WebGL2 fallback passed", failure);
  }
  assert.deepEqual(errors, []);
  console.log("Ocean SOTA routing, chapters, split, manual renderer selection and device loss passed");
} finally {
  await browser.close();
}
