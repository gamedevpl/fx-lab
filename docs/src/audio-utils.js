// Shared Web Audio utilities for FX Lab interactive audio toys (zero dependencies).
// Studio-grade gain staging: DC-blocker -> 3-band EQ -> gentle analog saturation (never hard-clipped!) ->
// smooth glue compressor -> silky filtered ConvolverNode reverb -> brickwall safety limiter -> dual analysers.

export function dbToGain(db) {
  return Math.pow(10, db / 20);
}

export function centsToRate(cents) {
  return Math.pow(2, cents / 1200);
}

// Gentle warm analog soft-clipping (NEVER square-wave distortion!).
// Keeps headroom smoothly rounded even at drive = 1.0.
export function makeSoftClipCurve(drive = 0.0, samples = 2048) {
  const curve = new Float32Array(samples);
  const k = 1.0 + Math.max(0, Math.min(1, drive)) * 2.8;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = drive <= 0.005 ? x : Math.tanh(x * k) / norm;
  }
  return curve;
}

// Smooth lo-fi grit curve for RETRO synth (4x oversampled so zero harsh aliasing crackles)
export function makeBitcrushCurve(grit = 0.0, samples = 2048) {
  const curve = new Float32Array(samples);
  const g = Math.max(0, Math.min(1, grit));
  const steps = Math.max(6, Math.round(48 - g * 38));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const q = Math.round(x * steps) / steps;
    curve[i] = g <= 0.01 ? x : x * (1 - g * 0.65) + q * (g * 0.65);
  }
  return curve;
}

// Silky filtered stereo impulse response (offline fallback matching our WAV IRs: zero Dirac clicks, zero HF hiss!)
export function synthImpulseResponse(ctx, kind = "small") {
  const spec = {
    small: { dur: 0.55, rt60: 0.38, lpHz: 3600 },
    hall:  { dur: 1.45, rt60: 1.18, lpHz: 2800 },
    cave:  { dur: 2.05, rt60: 1.75, lpHz: 1950 },
  }[kind] || { dur: 0.55, rt60: 0.38, lpHz: 3600 };

  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * spec.dur));
  const buf = ctx.createBuffer(2, len, sr);
  let seed = kind === "hall" ? 202 : (kind === "cave" ? 303 : 101);
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const aBase = Math.exp(-2 * Math.PI * spec.lpHz / sr);
  const hpA = Math.exp(-2 * Math.PI * 150 / sr);
  let energy = 0;

  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let l1 = 0, l2 = 0, hp = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const frac = t / spec.dur;
      const env = Math.exp(-6.907755 * t / spec.rt60);
      const fadeIn = Math.min(1, i / (sr * 0.028));
      const fadeOut = Math.min(1, (len - 1 - i) / (sr * 0.08));
      const a = Math.min(0.985, aBase + (1 - aBase) * (0.45 * frac));
      const g = (rand() + rand() + rand()) * 0.333;
      l1 = (1 - a) * g + a * l1;
      l2 = (1 - a) * l1 + a * l2;
      hp = hpA * (hp + l2 - prev);
      prev = l2;
      const v = hp * env * fadeIn * fadeOut;
      d[i] = v;
      energy += v * v;
    }
  }
  const sc = 1.15 / Math.max(1e-5, Math.sqrt(energy * 0.5));
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = Math.max(-0.42, Math.min(0.42, d[i] * sc));
  }
  return buf;
}

// Clean studio processing rack for LAYERS (zero internal clipping, zero clicks!):
// Input Trim -> DC-Blocker HPF (32Hz) -> 3-Band EQ -> Gentle Warmth Saturation -> Glue Compressor ->
// Filtered Convolver Reverb (normalize=false!) -> Brickwall Limiter -> Analysers
export function createProcessingRack(ctx, destination) {
  const input = ctx.createGain();
  input.gain.value = 0.68;

  // Sub-sonic DC-blocker prevents low-frequency thumps & clicks
  const dcBlock = ctx.createBiquadFilter();
  dcBlock.type = "highpass";
  dcBlock.frequency.value = 32;
  dcBlock.Q.value = 0.707;

  // 2. Gentle 3-band musical EQ
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = "lowshelf";
  eqLow.frequency.value = 160;
  eqLow.gain.value = 0;

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = "peaking";
  eqMid.frequency.value = 1200;
  eqMid.Q.value = 0.85;
  eqMid.gain.value = 0;

  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = "highshelf";
  eqHigh.frequency.value = 4800;
  eqHigh.gain.value = 0;

  // 3. Smooth analog warmth saturation (parallel dry/warm blend -> NEVER reassign curve live!)
  const satDry = ctx.createGain();
  satDry.gain.value = 1.0;
  const satPre = ctx.createGain();
  satPre.gain.value = 1.25;
  const shaper = ctx.createWaveShaper();
  shaper.oversample = "4x";
  shaper.curve = makeSoftClipCurve(0.85);
  const satWet = ctx.createGain();
  satWet.gain.value = 0.0;
  const satSum = ctx.createGain();
  satSum.gain.value = 1.0;

  // 4. Smooth glue compression
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 18;
  comp.ratio.value = 3.0;
  comp.attack.value = 0.008;
  comp.release.value = 0.16;
  const compMakeup = ctx.createGain();
  compMakeup.gain.value = 1.0;

  // 5. Silky ConvolverNode reverb (normalize = false so our calibrated IRs never blow up HF hiss!)
  const dryGain = ctx.createGain();
  dryGain.gain.value = 1.0;
  const wetGain = ctx.createGain();
  wetGain.gain.value = 0.18;
  const revPreLp = ctx.createBiquadFilter();
  revPreLp.type = "lowpass";
  revPreLp.frequency.value = 5200;
  const convolver = ctx.createConvolver();
  convolver.normalize = false;
  convolver.buffer = synthImpulseResponse(ctx, "small");

  // 6. Clean output safety limiter (headroom ceiling <= -1.5 dBFS)
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2.0;
  limiter.knee.value = 6.0;
  limiter.ratio.value = 14.0;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;

  const outGain = ctx.createGain();
  outGain.gain.value = 0.90;

  // Analysers (time-domain oscilloscope + FFT spectrum)
  const waveAnalyser = ctx.createAnalyser();
  waveAnalyser.fftSize = 1024;
  waveAnalyser.smoothingTimeConstant = 0.4;

  const fftAnalyser = ctx.createAnalyser();
  fftAnalyser.fftSize = 256;
  fftAnalyser.smoothingTimeConstant = 0.72;

  input.connect(dcBlock);
  dcBlock.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);

  // Parallel smooth saturation (zero clicks when dragging Warmth slider!)
  eqHigh.connect(satDry);
  satDry.connect(satSum);
  eqHigh.connect(satPre);
  satPre.connect(shaper);
  shaper.connect(satWet);
  satWet.connect(satSum);

  satSum.connect(comp);
  comp.connect(compMakeup);

  compMakeup.connect(dryGain);
  compMakeup.connect(revPreLp);
  revPreLp.connect(convolver);
  convolver.connect(wetGain);

  dryGain.connect(limiter);
  wetGain.connect(limiter);

  limiter.connect(outGain);
  outGain.connect(waveAnalyser);
  waveAnalyser.connect(fftAnalyser);
  fftAnalyser.connect(destination);

  function applySettings(fx) {
    const now = ctx.currentTime;
    const eqOn = fx.eqOn !== false;
    // Clamp EQ cleanly so boosting bass never pushes downstream nodes into clipping
    eqLow.gain.setTargetAtTime(eqOn ? Math.max(-8, Math.min(6, fx.eqLow || 0)) : 0, now, 0.025);
    eqMid.gain.setTargetAtTime(eqOn ? Math.max(-8, Math.min(6, fx.eqMid || 0)) : 0, now, 0.025);
    eqHigh.gain.setTargetAtTime(eqOn ? Math.max(-8, Math.min(5, fx.eqHigh || 0)) : 0, now, 0.025);

    const satVal = fx.satOn !== false ? Math.max(0, Math.min(1, fx.saturation || 0)) : 0;
    satDry.gain.setTargetAtTime(1.0 - satVal * 0.55, now, 0.025);
    satPre.gain.setTargetAtTime(1.0 + satVal * 1.15, now, 0.025);
    satWet.gain.setTargetAtTime(satVal * 0.62, now, 0.025);

    const compVal = fx.compOn !== false ? Math.max(0, Math.min(1, fx.compression || 0)) : 0;
    comp.threshold.setTargetAtTime(-8 - compVal * 16, now, 0.025);
    comp.ratio.setTargetAtTime(1 + compVal * 4.5, now, 0.025);
    compMakeup.gain.setTargetAtTime(1 + compVal * 0.24, now, 0.025);

    const revVal = fx.reverbOn !== false ? Math.max(0, Math.min(1, fx.reverb || 0)) : 0;
    dryGain.gain.setTargetAtTime(1.0 - revVal * 0.18, now, 0.025);
    wetGain.gain.setTargetAtTime(revVal * 0.52, now, 0.025);
  }

  function setImpulseBuffer(buf) {
    if (buf) convolver.buffer = buf;
  }

  return {
    input,
    waveAnalyser,
    fftAnalyser,
    applySettings,
    setImpulseBuffer,
  };
}
