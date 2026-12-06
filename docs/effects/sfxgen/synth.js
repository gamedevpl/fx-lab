// RETRO Web Audio synthesizer for FX Lab #37 (sfxgen).
// Clean, punchy 8-bit/16-bit chip SFX engine with proper headroom, smooth fade envelopes,
// 4x oversampled lo-fi grit (zero aliasing crackles), and warm filtered retro noise.
// Zero external dependencies, zero WAV export.
import { makeBitcrushCurve } from "../../src/audio-utils.js?v=19";

let cachedNoiseBuf = null;
let cachedNoiseSr = 0;

function getNoiseBuffer(ctx) {
  if (cachedNoiseBuf && cachedNoiseSr === ctx.sampleRate) return cachedNoiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.4);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  // Warm 1-pole filtered pink-ish retro noise (classic arcade rumble without piercing static)
  let reg = 0x7fff;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const bit = ((reg ^ (reg >> 1)) & 1);
    reg = (reg >> 1) | (bit << 14);
    const raw = ((reg & 1) ? 0.75 : -0.75) * 0.55 + (Math.random() * 2 - 1) * 0.45;
    lp = lp * 0.48 + raw * 0.52;
    d[i] = lp;
  }
  cachedNoiseBuf = buf;
  cachedNoiseSr = ctx.sampleRate;
  return buf;
}

export function playRetroSfx(ctx, destination, params) {
  if (!ctx || !destination) return 0;
  const now = ctx.currentTime + 0.008;
  const dur = Math.max(0.06, Math.min(1.0, params.length || 0.25));
  const startFreq = Math.max(45, Math.min(2400, params.pitch || 440));
  const slideAmt = (params.slide || 0) / 100;
  const endFreq = Math.max(32, Math.min(3800, startFreq * Math.pow(2, slideAmt * 2.2)));
  const punch = Math.max(0, Math.min(1, params.punch ?? 0.5));
  const fade = Math.max(0.1, Math.min(1, params.fade ?? 0.6));
  const noiseMix = Math.max(0, Math.min(1, params.noise ?? 0.1));
  const grit = Math.max(0, Math.min(1, params.grit ?? 0.15));
  const echo = Math.max(0, Math.min(0.8, params.echo ?? 0.1));
  const tremor = Math.max(0, Math.min(1, params.tremor ?? 0));

  // Voice output bus with clean headroom & zero-click start/end ramps
  const voiceOut = ctx.createGain();
  const peak = 0.34 + punch * 0.14;
  const atk = 0.006 + (1 - punch) * 0.016;
  const hold = dur * (1 - fade * 0.68);
  voiceOut.gain.setValueAtTime(0.0001, now);
  voiceOut.gain.linearRampToValueAtTime(peak, now + atk);
  voiceOut.gain.setValueAtTime(peak * (0.78 + punch * 0.10), now + Math.max(atk + 0.006, hold * 0.42));
  voiceOut.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.92);
  voiceOut.gain.linearRampToValueAtTime(0.00001, now + dur);

  // Smooth master tone filter to prevent harsh supersonic buzz on square/saw waves
  const toneLp = ctx.createBiquadFilter();
  toneLp.type = "lowpass";
  toneLp.frequency.setValueAtTime(params.wave === "noise" ? 2800 : 5800, now);
  toneLp.Q.value = 0.7;
  voiceOut.connect(toneLp);
  let stage = toneLp;

  // Tremor (smooth sine amplitude LFO -> no harsh square clicking!)
  if (tremor > 0.02) {
    const tremGain = ctx.createGain();
    tremGain.gain.value = 1.0 - tremor * 0.34;
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    lfo.type = "sine";
    lfo.frequency.value = 12 + tremor * 22;
    lfoDepth.gain.value = tremor * 0.34;
    lfo.connect(lfoDepth);
    lfoDepth.connect(tremGain.gain);
    lfo.start(now);
    lfo.stop(now + dur + 0.04);
    stage.connect(tremGain);
    stage = tremGain;
  }

  // 4x oversampled lo-fi grit (warm retro edge, zero aliasing crackles!)
  if (grit > 0.02) {
    const shaper = ctx.createWaveShaper();
    shaper.oversample = "4x";
    shaper.curve = makeBitcrushCurve(grit);
    stage.connect(shaper);
    stage = shaper;
  }

  // Output + optional warm slapback echo (cleanly faded so no lingering buzz)
  stage.connect(destination);
  if (echo > 0.02) {
    const dly = ctx.createDelay(0.5);
    dly.delayTime.value = 0.08 + echo * 0.06;
    const fb = ctx.createGain();
    fb.gain.value = Math.min(0.45, echo * 0.50);
    const dlyLp = ctx.createBiquadFilter();
    dlyLp.type = "lowpass";
    dlyLp.frequency.value = 2600;
    const wet = ctx.createGain();
    wet.gain.value = echo * 0.38;
    stage.connect(dly);
    dly.connect(dlyLp);
    dlyLp.connect(fb);
    fb.connect(dly);
    dlyLp.connect(wet);
    wet.connect(destination);
  }

  // Primary oscillator
  if (params.wave !== "noise" || noiseMix < 0.95) {
    const osc = ctx.createOscillator();
    osc.type = params.wave === "noise" ? "square" : (params.wave || "square");
    osc.frequency.setValueAtTime(startFreq, now);
    if (Math.abs(slideAmt) > 0.01) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    }
    const oscGain = ctx.createGain();
    oscGain.gain.value = params.wave === "noise" ? (1 - noiseMix) * 0.45 : (1 - noiseMix * 0.52);
    osc.connect(oscGain);
    oscGain.connect(voiceOut);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  // Filtered retro noise layer
  if (noiseMix > 0.01 || params.wave === "noise") {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = params.wave === "noise" ? "lowpass" : "bandpass";
    flt.frequency.setValueAtTime(Math.max(180, Math.min(3400, startFreq * 2.2)), now);
    flt.frequency.exponentialRampToValueAtTime(Math.max(110, Math.min(2200, endFreq * 1.3)), now + dur);
    flt.Q.value = params.wave === "noise" ? 1.2 : 0.9;
    const ng = ctx.createGain();
    ng.gain.value = params.wave === "noise" ? Math.max(0.65, noiseMix * 0.78) : noiseMix * 0.55;
    src.connect(flt);
    flt.connect(ng);
    ng.connect(voiceOut);
    src.start(now);
    src.stop(now + dur + 0.03);
  }

  return dur + (echo > 0.02 ? 0.30 : 0.05);
}
