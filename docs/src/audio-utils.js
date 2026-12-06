// Shared Web Audio utilities for FX Lab interactive audio toys (zero dependencies).
// Provides peak-safe processing rack (3-band EQ, soft-clip saturation, compression,
// real-room ConvolverNode reverb, brickwall safety limiter, and dual visual analysers).

export function dbToGain(db) {
  return Math.pow(10, db / 20);
}

export function centsToRate(cents) {
  return Math.pow(2, cents / 1200);
}

export function makeSoftClipCurve(drive = 0.0, samples = 1024) {
  const curve = new Float32Array(samples);
  const k = 1 + drive * 22;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = drive <= 0.001 ? x : Math.tanh(x * k) / norm;
  }
  return curve;
}

export function makeBitcrushCurve(grit = 0.0, samples = 2048) {
  const curve = new Float32Array(samples);
  const steps = Math.max(3, Math.round(64 - grit * 58));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = grit <= 0.01 ? x : Math.round(x * steps) / steps;
  }
  return curve;
}

// Instant procedural stereo impulse response (offline fallback before WAV IRs finish decoding)
export function synthImpulseResponse(ctx, kind = "small") {
  const spec = {
    small: { dur: 0.55, rt60: 0.36, damp: 0.42 },
    hall:  { dur: 1.55, rt60: 1.25, damp: 0.54 },
    cave:  { dur: 2.15, rt60: 1.85, damp: 0.68 },
  }[kind] || { dur: 0.55, rt60: 0.36, damp: 0.42 };

  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * spec.dur));
  const buf = ctx.createBuffer(2, len, sr);
  let seed = kind === "hall" ? 202 : (kind === "cave" ? 303 : 101);
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const env = Math.exp(-6.907755 * t / spec.rt60);
      const alpha = Math.max(0.05, 1.0 - spec.damp * (0.35 + 0.65 * (t / spec.dur)));
      lp += alpha * (rand() - lp);
      d[i] = lp * env * 0.65;
    }
  }
  return buf;
}

// Fixed-order processing rack for LAYERS (and clean analysers for RETRO / Split visualizer):
// Peak Safety Gain -> 3-Band EQ -> Soft-Clip Saturation -> Compression -> Convolver Reverb -> Limiter -> Analysers
export function createProcessingRack(ctx, destination) {
  const input = ctx.createGain();
  input.gain.value = 0.85;

  // 2. 3-band EQ (low shelf / mid peak / high shelf)
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = "lowshelf";
  eqLow.frequency.value = 180;
  eqLow.gain.value = 0;

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = "peaking";
  eqMid.frequency.value = 1250;
  eqMid.Q.value = 0.9;
  eqMid.gain.value = 0;

  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = "highshelf";
  eqHigh.frequency.value = 4400;
  eqHigh.gain.value = 0;

  // 3. Soft-clip saturation
  const satPre = ctx.createGain();
  satPre.gain.value = 1.0;
  const shaper = ctx.createWaveShaper();
  shaper.oversample = "2x";
  shaper.curve = makeSoftClipCurve(0);
  const satPost = ctx.createGain();
  satPost.gain.value = 1.0;

  // 4. Dynamics compression
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 14;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.14;
  const compMakeup = ctx.createGain();
  compMakeup.gain.value = 1.0;

  // 5. Real-room ConvolverNode reverb (parallel dry / wet)
  const dryGain = ctx.createGain();
  dryGain.gain.value = 1.0;
  const wetGain = ctx.createGain();
  wetGain.gain.value = 0.25;
  const convolver = ctx.createConvolver();
  convolver.normalize = true;
  convolver.buffer = synthImpulseResponse(ctx, "small");

  // 6. Brickwall safety limiter (peak ceiling <= -1 dBFS)
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.2;
  limiter.knee.value = 2.0;
  limiter.ratio.value = 20.0;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;

  // Analysers (time-domain oscilloscope + FFT spectrum)
  const waveAnalyser = ctx.createAnalyser();
  waveAnalyser.fftSize = 1024;
  waveAnalyser.smoothingTimeConstant = 0.4;

  const fftAnalyser = ctx.createAnalyser();
  fftAnalyser.fftSize = 256;
  fftAnalyser.smoothingTimeConstant = 0.72;

  input.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);
  eqHigh.connect(satPre);
  satPre.connect(shaper);
  shaper.connect(satPost);
  satPost.connect(comp);
  comp.connect(compMakeup);

  compMakeup.connect(dryGain);
  compMakeup.connect(convolver);
  convolver.connect(wetGain);

  dryGain.connect(limiter);
  wetGain.connect(limiter);

  limiter.connect(waveAnalyser);
  waveAnalyser.connect(fftAnalyser);
  fftAnalyser.connect(destination);

  let lastSat = -1;

  function applySettings(fx) {
    const now = ctx.currentTime;
    const eqOn = fx.eqOn !== false;
    eqLow.gain.setTargetAtTime(eqOn ? (fx.eqLow || 0) : 0, now, 0.02);
    eqMid.gain.setTargetAtTime(eqOn ? (fx.eqMid || 0) : 0, now, 0.02);
    eqHigh.gain.setTargetAtTime(eqOn ? (fx.eqHigh || 0) : 0, now, 0.02);

    const satVal = fx.satOn !== false ? Math.max(0, Math.min(1, fx.saturation || 0)) : 0;
    if (Math.abs(satVal - lastSat) > 0.005) {
      shaper.curve = makeSoftClipCurve(satVal);
      lastSat = satVal;
    }
    satPre.gain.setTargetAtTime(1 + satVal * 2.2, now, 0.02);
    satPost.gain.setTargetAtTime(1 / (1 + satVal * 0.42), now, 0.02);

    const compVal = fx.compOn !== false ? Math.max(0, Math.min(1, fx.compression || 0)) : 0;
    comp.threshold.setTargetAtTime(-4 - compVal * 26, now, 0.02);
    comp.ratio.setTargetAtTime(1 + compVal * 9, now, 0.02);
    compMakeup.gain.setTargetAtTime(1 + compVal * 0.65, now, 0.02);

    const revVal = fx.reverbOn !== false ? Math.max(0, Math.min(1, fx.reverb || 0)) : 0;
    dryGain.gain.setTargetAtTime(1.0 - revVal * 0.25, now, 0.02);
    wetGain.gain.setTargetAtTime(revVal * 0.85, now, 0.02);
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
