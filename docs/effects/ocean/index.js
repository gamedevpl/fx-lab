import { createWebGLOcean, defaultCamera } from "./webgl.js";
import { oceanLesson } from "./lesson.js?v=2";

const finale = oceanLesson.defaultStep;
const sine = oceanLesson.steps[0];

// The last chapter owns both renderers. Only the teaching steps, the left
// half of Split and the fallback need the shell's WebGL drawing buffer.
export async function createOceanEffect(_, options) {
  const { audio, params, getWebGL, onRendererChange } = options;
  const requested = params.get("renderer");
  let stage = options.stepIdx, lang = "en", visible = false, camera;
  let gl, gpu, device, loading, fallbackReason, started = false;
  const live = () => stage === finale && !!gpu;
  const current = () => live() ? gpu : gl;

  function webgl() {
    if (!gl) {
      gl = createWebGLOcean(getWebGL(), options);
      gl.setLanguage(lang);
      gl.enterStep(live() ? sine.stage : stage);
      if (camera) gl.onReset(camera);
    }
    return gl;
  }

  function show() {
    gl?.setVisible(visible && !live());
    gpu?.setVisible(visible && live());
    if (visible) audio.setLessonMode(live());
  }

  function applyView(view) {
    if (!camera) return;
    if (view === "swim") view = "surface";
    gl.applyUrlParams(new URLSearchParams({ view }), camera);
  }

  function fallback(error) {
    if (fallbackReason) return;
    fallbackReason = error?.message || String(error);
    const view = gpu ? gpu.getUrlParams().view : params.get("view");
    gpu?.dispose();
    gpu = null;
    device?.destroy();
    device = null;
    console.warn("Ocean · WebGL2", fallbackReason);
    if (!visible || stage !== finale) return;
    webgl().enterStep(finale);
    applyView(view);
    show();
    onRendererChange();
  }

  async function load() {
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) throw new Error("No WebGPU adapter");
      device = await adapter.requestDevice();
      device.lost.then(fallback);
      device.addEventListener("uncapturederror", event => fallback(event.error));
      const { configurePlayer } = await import("./flip/settings.js");
      configurePlayer(params);
      const { createPlayer } = await import("./flip/player.js?v=2");
      if (fallbackReason) return;
      const player = await createPlayer(device, options, fallback);
      if (fallbackReason) { player.dispose(); return; }
      gpu = player;
      gpu.setLanguage(lang);
      if (visible && stage === finale) {
        gl?.enterStep(sine.stage);
        show();
        onRendererChange();
      }
    } catch (error) {
      fallback(error);
    }
  }

  function prepare() {
    if (stage === finale && requested !== "webgl2" && params.get("fallback") !== "webgpu") {
      loading ??= load();
      return loading;
    }
  }
  await prepare();
  if (!live()) webgl();

  return {
    id: "ocean", maxPixels: 1600000, defaultCamera,
    get backend() { return live() ? "webgpu" : "webgl2"; },
    get showRenderer() { return stage === finale; },
    getRendererInfo() { return { backend: this.backend, fallbackReason }; },
    describeStep(step) {
      return step.stage === finale && gpu ? gpu.step : step;
    },
    getTechBadge(i) {
      if (i !== finale) return gl?.getTechBadge(i);
      if (gpu) return gpu.badge;
      return fallbackReason
        ? (lang === "pl" ? "WebGL2 · WebGPU niedostępne" : "WebGL2 · WebGPU unavailable")
        : "WebGL2 · FFT + 3D + RAIN";
    },
    getDebugState: () => ({ ...current()?.getDebugState(), fallbackReason }),
    getUrlParams() {
      const extra = current().getUrlParams();
      if (requested === this.backend || requested === "webgl2") extra.renderer = requested;
      return extra;
    },
    applyUrlParams(initial, cam) {
      camera = cam;
      if (!live()) applyView(initial.get("view"));
    },
    setVisible(on) {
      visible = on;
      if (visible && !live()) webgl();
      show();
    },
    setLanguage(value) {
      lang = value;
      gl?.setLanguage(value);
      gpu?.setLanguage(value);
    },
    enterStep(i) {
      stage = i;
      prepare();
      if (!live()) webgl();
      gl?.enterStep(live() ? sine.stage : i);
      show();
      started = true;
    },
    onReset(cam) {
      camera = cam;
      gl?.onReset(cam);
      if (started && live()) gpu.reset();
    },
    onPause(paused) { if (live()) gpu.pause(paused); },
    onKeyDown: event => current().onKeyDown(event),
    onCanvasClick() { if (!live()) gl.onCanvasClick(); },
    triggerAction() {
      if (live()) gpu.toggleTools();
      else gl.triggerAction();
    },
    isActionActive: () => live() && gpu.toolsOpen(),
    resize(w, h) {
      if (live()) gpu.resize();
      else gl.resize(w, h);
    },
    update(dt, paused, step, split) {
      if (live()) {
        gpu.update(dt, paused);
        if (split.enabled) webgl().update(dt, paused);
      } else gl.update(dt, paused);
    },
    render(w, h, step, split, cam) {
      camera = cam;
      if (live()) {
        if (split.enabled) webgl().render(w, h, sine, { enabled: false }, cam);
        try {
          gpu.render(split.enabled);
          return;
        } catch (error) {
          fallback(error);
        }
      }
      gl.render(w, h, step, split, cam);
    },
    finishFrame: () => live() ? device.queue.onSubmittedWorkDone() : undefined,
  };
}
