// FX Lab #37 (sfxgen v17) — Real-Time Acoustic World Host + Audio-Reactive Shockwave & 8-Bit Split Post-FX.
// ZERO rasters, ZERO toy primitives! Directly hosts FX Lab's 6 crown-jewel real-time WebGL2 3D engines:
//   - synth_small_room (Studio) -> FX Lab #12 Real-Time Global Illumination Cornell Studio (gi/webgl2.js)
//   - synth_hall       (Hall)   -> FX Lab #14 Stained-Glass Volumetric Cathedral (fog/index.js)
//   - synth_cave       (Cave)   -> FX Lab #11 Ray-Traced Mirror Reflections Chamber (reflections/index.js)
//   - synth_open_field (Glade)  -> FX Lab #23 15,000-Blade Instanced Wildflower Meadow (grass/index.js)
//   - synth_canyon     (Canyon) -> FX Lab #22 Volumetric Clouds & Alpine Mountain Valley (clouds/index.js)
//   - synth_city       (City)   -> FX Lab #32 GTA VI Rain-Slicked Vice City Neon Alley (neon/index.js)
// Overlays real-time refractive 3D acoustic shockwaves, audio-reactive camera recoil, and an 8-bit
// Bayer-dithered CRT pixel-art pass for Retro & A|B Split Compare.

import { linkProgram, FULL_VS, hexToRgb01, clamp } from "../../src/gl-utils.js";

const WORLD_SPECS = {
  synth_small_room: {
    id: 0,
    stage: 7,
    useEnterStep: true,
    load: async (gl) => {
      const m = await import("../gi/webgl2.js");
      return m.createGiWebGL2(gl);
    },
  },
  synth_hall: {
    id: 1,
    stage: 7,
    useEnterStep: true,
    load: async (gl) => {
      const m = await import("../fog/index.js");
      return m.createFogEffect(gl);
    },
  },
  synth_cave: {
    id: 2,
    stage: 7,
    useEnterStep: true,
    load: async (gl) => {
      const m = await import("../reflections/index.js");
      return m.createReflectionsEffect(gl);
    },
  },
  synth_open_field: {
    id: 3,
    stage: 7,
    useEnterStep: true,
    load: async (gl) => {
      const m = await import("../grass/index.js");
      return m.createGrassEffect(gl);
    },
  },
  synth_canyon: {
    id: 4,
    stage: 7,
    useEnterStep: true,
    load: async (gl) => {
      const m = await import("../clouds/index.js");
      return m.createCloudsEffect(gl);
    },
  },
  synth_city: {
    id: 5,
    stage: 3, // Textured LTC Area Light + HDR Bloom + Puddle Reflections (runs 4x faster than froxel stage 4!)
    useEnterStep: false, // neon's enterStep injects its own #card sliders; render() reads step.stage directly!
    load: async (gl) => {
      const m = await import("../neon/index.js");
      return m.createNeonEffect(gl);
    },
  },
};

// Acoustic Shockwave Refraction + Audio Pulse + 8-Bit Bayer CRT Retro / A|B Split Post-Pass!
const SFX_POST_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform vec2 uViewSize;
uniform vec2 uAnchorUv;    // normalized screen UV (0..1) of active acoustic source
uniform vec3 uAccent;
uniform float uTime;
uniform float uPulse;
uniform float uCharge;
uniform float uWaveAge;
uniform float uWaveEnergy;
uniform int uRoomId;
uniform float uRetroMode;  // 1.0 = full screen 8-bit CRT
uniform float uSplitOn;    // 1.0 = A|B Split Compare (left = 8-bit CRT, right = full-HD FX Lab)
uniform float uSplitPos;   // 0..1 divider x position

float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(floor(p), 4.0));
  int idx = q.y * 4 + q.x;
  const float M[16] = float[16](
    0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0
  );
  return (M[idx] + 0.5) / 16.0;
}

void main() {
  float aspect = uViewSize.x / max(uViewSize.y, 1.0);
  bool isRetro = (uRetroMode > 0.5) || (uSplitOn > 0.5 && vUv.x < uSplitPos);

  if (isRetro) {
    // 8-Bit Bayer-Dithered Pixel-Art CRT Transformation of the live 3D FX Lab world!
    vec2 pixRes = vec2(224.0, round(224.0 / max(aspect, 0.3)));
    vec2 pUv = (floor(vUv * pixRes) + 0.5) / pixRes;
    vec3 src = texture(uSceneTex, pUv).rgb;
    float luma = dot(src, vec3(0.299, 0.587, 0.114));
    float dither = bayer4(gl_FragCoord.xy * 0.5);
    float q = floor(luma * 4.5 + dither * 0.78) / 4.5;
    vec3 darkBg = vec3(0.035, 0.04, 0.095);
    vec3 midInd = vec3(0.17, 0.15, 0.30);
    vec3 hiGold = vec3(0.98, 0.76, 0.20);
    vec3 rCol = (q < 0.45) ? mix(darkBg, midInd, q / 0.45) : mix(midInd, hiGold, (q - 0.45) / 0.55);

    // Crisp stepped 8-bit square shockwave pulse ring
    vec2 center = (uSplitOn > 0.5) ? vec2(uSplitPos * 0.5, 0.44) : uAnchorUv;
    if (uWaveAge >= 0.0 && uWaveAge < 0.72) {
      vec2 d = abs(pUv - center) * vec2(aspect, 1.0);
      float boxD = max(d.x, d.y);
      float rad = uWaveAge * 0.95;
      float ring = smoothstep(0.022, 0.0, abs(boxD - rad)) * (1.0 - uWaveAge / 0.72);
      rCol += vec3(1.0, 0.88, 0.28) * ring * 0.78;
    }
    rCol += vec3(1.0, 0.80, 0.22) * uPulse * 0.12;
    float scan = 0.90 + 0.10 * sin(gl_FragCoord.y * 1.6);
    fragColor = vec4(rCol * scan, 1.0);
    return;
  }

  // ---- FULL-HD REAL-TIME 3D FX LAB WORLD + REFRACTIVE ACOUSTIC SHOCKWAVES ----
  vec2 uv = vUv;
  vec2 delta = (vUv - uAnchorUv) * vec2(aspect, 1.0);
  float dist = length(delta);
  vec2 dir = (dist > 1e-4) ? (delta / dist) : vec2(0.0);

  // Compute real-time expanding acoustic pressure wavefronts (echo count & speed match room reverb!)
  float waveGlow = 0.0;
  float waveDisp = 0.0;
  if (uWaveAge >= 0.0) {
    float maxLife = (uRoomId == 2 || uRoomId == 4) ? 2.2 : ((uRoomId == 1 || uRoomId == 5) ? 1.55 : ((uRoomId == 3) ? 1.05 : 0.68));
    float speed   = (uRoomId == 3) ? 1.25 : ((uRoomId == 0) ? 1.15 : 0.88);
    int numWaves  = (uRoomId == 4 || uRoomId == 5) ? 4 : ((uRoomId == 2) ? 3 : ((uRoomId == 1) ? 2 : 1));
    float gap     = (uRoomId == 5) ? 0.14 : ((uRoomId == 4) ? 0.22 : ((uRoomId == 2) ? 0.24 : 0.16));

    for (int k = 0; k < 4; k++) {
      if (k >= numWaves) break;
      float t = uWaveAge - float(k) * gap;
      if (t > 0.0 && t < maxLife) {
        float rad = t * speed;
        float width = 0.026 + float(k) * 0.012;
        float band = smoothstep(width, 0.0, abs(dist - rad));
        float fade = pow(1.0 - t / maxLife, 1.45) / (1.0 + float(k) * 0.45);
        waveGlow += band * fade;
        waveDisp += sin((dist - rad) / max(width, 0.01) * 3.14159) * band * fade;
      }
    }
  }

  // Refractive lensing distortion + subtle chromatic dispersion along the acoustic shockwave!
  float dispAmp = (0.010 + uWaveEnergy * 0.012) * waveDisp;
  vec2 uvR = clamp(uv + dir * dispAmp * 1.25 / vec2(aspect, 1.0), 0.001, 0.999);
  vec2 uvG = clamp(uv + dir * dispAmp * 1.00 / vec2(aspect, 1.0), 0.001, 0.999);
  vec2 uvB = clamp(uv + dir * dispAmp * 0.75 / vec2(aspect, 1.0), 0.001, 0.999);
  vec3 col = vec3(
    texture(uSceneTex, uvR).r,
    texture(uSceneTex, uvG).g,
    texture(uSceneTex, uvB).b
  );

  // Crisp luminous acoustic shockwave edge & subtle hold-to-charge radial focus
  col += uAccent * waveGlow * (0.22 + uWaveEnergy * 0.22);
  col += uAccent * exp(-dist * 5.5) * (uPulse * 0.22 + uCharge * 0.32);

  // Gentle charge-up tension vignette
  if (uCharge > 0.01) {
    vec2 vg = vUv * 2.0 - 1.0;
    float v = 1.0 - dot(vg, vg) * 0.18 * uCharge;
    col *= clamp(v, 0.65, 1.0);
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export async function createFoleyRenderer3D(gl) {
  const postProg = linkProgram(gl, FULL_VS, SFX_POST_FS);
  const fullVao = gl.createVertexArray();
  const pu = {};
  for (const n of [
    "uSceneTex", "uViewSize", "uAnchorUv", "uAccent",
    "uTime", "uPulse", "uCharge", "uWaveAge", "uWaveEnergy",
    "uRoomId", "uRetroMode", "uSplitOn", "uSplitPos",
  ]) pu[n] = gl.getUniformLocation(postProg, n);

  // Scene copy texture for zero-FBO-overhead refractive shockwaves & 8-bit A|B Split post-pass
  const sceneTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, sceneTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  let texW = 0, texH = 0;

  function ensureSceneTex(w, h) {
    if (texW === w && texH === h) return;
    texW = w; texH = h;
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    // Must be RGB8 (not RGBA8!) to match the default canvas's alpha:false format for copyTexSubImage2D!
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
  }

  // Lazy-load & cache the 6 actual FX Lab 3D WebGL2 engines on demand!
  const engines = new Map();
  const pending = new Map();
  let lastIrId = "synth_city";
  let lastTime = 0;

  function loadWorld(irId) {
    const key = WORLD_SPECS[irId] ? irId : "synth_city";
    if (engines.has(key)) return Promise.resolve(engines.get(key));
    if (pending.has(key)) return pending.get(key);
    const spec = WORLD_SPECS[key];
    const p = spec.load(gl).then((eng) => {
      if (spec.useEnterStep && typeof eng.enterStep === "function") {
        eng.enterStep(spec.stage);
      }
      engines.set(key, eng);
      return eng;
    }).catch((err) => {
      console.error("[sfxgen] Failed to load FX Lab world:", key, err);
      return null;
    });
    pending.set(key, p);
    return p;
  }

  // Preload default initial world synchronously so Frame 1 is immediately live!
  const urlIr = (typeof location !== "undefined") ? new URLSearchParams(location.search).get("ir") : null;
  const initialIr = (urlIr && WORLD_SPECS[urlIr]) ? urlIr : "synth_city";
  await loadWorld(initialIr);
  lastIrId = initialIr;

  const noSplit = { enabled: false, pos: 0.5 };

  function resetGlState() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
  }

  return {
    preloadWorld(irId) { return loadWorld(irId); },

    render(w, h, opts) {
      const irId = WORLD_SPECS[opts.irId] ? opts.irId : "synth_city";
      if (!engines.has(irId)) loadWorld(irId);
      const activeKey = engines.has(irId) ? irId : (engines.has(lastIrId) ? lastIrId : engines.keys().next().value);
      const eng = activeKey ? engines.get(activeKey) : null;
      const spec = WORLD_SPECS[activeKey] || WORLD_SPECS.synth_city;
      if (engines.has(irId)) lastIrId = irId;

      const dt = clamp((opts.time || 0) - lastTime, 0.001, 0.05);
      lastTime = opts.time || 0;

      // Compute anchor screen coordinates inside the open stage
      const isMobile = opts.cssW <= 780;
      const baseCx = opts.splitOn
        ? (opts.cssW * (opts.splitPos + (1 - opts.splitPos) * 0.5))
        : (opts.stageX0 + opts.stageW * 0.5);
      const baseCy = isMobile ? opts.cssH * 0.34 : opts.cssH * 0.38;
      const panSpan = Math.min(opts.stageW * 0.28, isMobile ? 105 : 185);
      const distSpan = isMobile ? 46 : 70;
      const pulse = opts.mode === "retro" ? opts.retroPulse : opts.layersPulse;
      const charge = opts.charge || 0;
      const anchorX = opts.splitOn ? baseCx : (baseCx + (opts.pan || 0) * panSpan);
      const anchorY = opts.splitOn ? opts.cssH * 0.45 : (baseCy - ((opts.distance ?? 0.18) - 0.18) * distSpan);

      if (eng) {
        // Build audio-reactive orbit camera from the hosted FX Lab engine's defaultCamera!
        const dc = eng.defaultCamera || { yaw: 0, pitch: 0.15, dist: 4.5, lookY: 0.8, fovDeg: 48 };
        const minP = dc.minPitch ?? -0.45;
        const maxP = dc.maxPitch ?? 1.1;
        const minD = dc.minDist ?? 1.8;
        const maxD = dc.maxDist ?? 12.0;

        // Subtle living orbit + mouse parallax + stereo pan + crisp audio impact recoil!
        const impact = pulse * pulse * ((opts.catId === "explosion" || opts.catId === "thunder" || opts.catId === "hit") ? 0.16 : 0.06);
        const shakeYaw = Math.sin(opts.time * 68) * impact * 0.18;
        const shakePitch = Math.cos(opts.time * 79) * impact * 0.12;
        const cam = {
          yaw: (dc.yaw || 0) + Math.sin(opts.time * 0.28) * 0.08 + (opts.camYaw || 0) * 0.32 + (opts.pan || 0) * 0.18 + shakeYaw,
          pitch: clamp((dc.pitch || 0) + (opts.camPitch || 0) * 0.16 + shakePitch, minP, maxP),
          dist: clamp((dc.dist || 4.5) * (1.0 - charge * 0.06 - pulse * 0.04 + ((opts.distance ?? 0.18) - 0.18) * 0.15), minD, maxD),
          lookY: dc.lookY ?? 0.8,
          fovDeg: dc.fovDeg ?? 48,
        };

        const stepObj = { stage: spec.stage, compareLeft: spec.stage, compareRight: spec.stage };
        resetGlState();
        if (typeof eng.update === "function") eng.update(dt, false, stepObj, noSplit);
        eng.render(w, h, stepObj, noSplit, cam);

        // Apply post-FX ONLY when needed (Retro / A|B Split / active shockwave / pulse / charge!)
        const activeWaveAge = (opts.mode === "retro" && !opts.splitOn) ? opts.retroWaveAge : opts.layersWaveAge;
        const needsPost = opts.splitOn || opts.mode === "retro" || activeWaveAge >= 0 || pulse > 0.01 || charge > 0.01;
        if (needsPost) {
          resetGlState();
          ensureSceneTex(w, h);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sceneTex);
          gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);

          const accent = hexToRgb01(opts.accentHex || "#38bdf8");
          gl.viewport(0, 0, w, h);
          gl.useProgram(postProg);
          gl.uniform1i(pu.uSceneTex, 0);
          gl.uniform2f(pu.uViewSize, w, h);
          gl.uniform2f(pu.uAnchorUv, anchorX / Math.max(1, opts.cssW), 1.0 - anchorY / Math.max(1, opts.cssH));
          gl.uniform3f(pu.uAccent, accent[0], accent[1], accent[2]);
          gl.uniform1f(pu.uTime, opts.time);
          gl.uniform1f(pu.uPulse, pulse);
          gl.uniform1f(pu.uCharge, charge);
          gl.uniform1f(pu.uWaveAge, activeWaveAge);
          gl.uniform1f(pu.uWaveEnergy, opts.waveEnergy ?? 0.5);
          gl.uniform1i(pu.uRoomId, spec.id);
          gl.uniform1f(pu.uRetroMode, (!opts.splitOn && opts.mode === "retro") ? 1.0 : 0.0);
          gl.uniform1f(pu.uSplitOn, opts.splitOn ? 1.0 : 0.0);
          gl.uniform1f(pu.uSplitPos, opts.splitPos ?? 0.5);
          gl.bindVertexArray(fullVao);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        resetGlState();
      }

      if (opts.splitOn) {
        const leftCx = opts.stageX0 + (opts.cssW * opts.splitPos - opts.stageX0) * 0.5;
        return {
          leftScreen: { x: leftCx, y: opts.cssH * 0.45 },
          rightScreen: { x: baseCx, y: opts.cssH * 0.45 },
        };
      }
      return { screenPos: { x: anchorX, y: anchorY } };
    },
  };
}
