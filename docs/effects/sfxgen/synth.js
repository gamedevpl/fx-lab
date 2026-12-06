// RETRO Web Audio synthesizer for FX Lab #37 (sfxgen).
// Classic 8-bit/16-bit chip SFX engine: oscillator + pitch slide + noise burst + bitcrush grit + echo + tremor.
// Zero external dependencies, zero WAV export.
import { makeBitcrushCurve } from "../../src/audio-utils.js";

let cachedNoiseBuf = null;
let cachedNoiseSr = 0;

function getNoiseBuffer(ctx) {
  if (cachedNoiseBuf && cachedNoiseSr === ctx.sampleRate) return cachedNoiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  // 15-bit LFSR-flavored crunchy noise for authentic retro character
  let reg = 0x7fff;
  for (let i = 0; i < len; i++) {
    const bit = ((reg ^ (reg >> 1)) & 1);
    reg = (reg >> 1) | (bit << 14);
    d[i] = ((reg & 1) ? 0.85 : -0.85) * 0.7 + (Math.random() * 2 - 1) * 0.3;
  }
  cachedNoiseBuf = buf;
  cachedNoiseSr = ctx.sampleRate;
  return buf;
}

export function playRetroSfx(ctx, destination, params) {
  if (!ctx || !destination) return 0;
  const now = ctx.currentTime + 0.005;
  const dur = Math.max(0.05, Math.min(1.0, params.length || 0.25));
  const startFreq = Math.max(45, Math.min(2600, params.pitch || 440));
  const slideAmt = (params.slide || 0) / 100; // -1..+1
  const endFreq = Math.max(28, Math.min(4400, startFreq * Math.pow(2, slideAmt * 2.4)));
  const punch = Math.max(0, Math.min(1, params.punch ?? 0.5));
  const fade = Math.max(0.1, Math.min(1, params.fade ?? 0.6));
  const noiseMix = Math.max(0, Math.min(1, params.noise ?? 0.1));
  const grit = Math.max(0, Math.min(1, params.grit ?? 0.15));
  const echo = Math.max(0, Math.min(0.8, params.echo ?? 0.1));
  const tremor = Math.max(0, Math.min(1, params.tremor ?? 0));

  // Voice output bus
  const voiceOut = ctx.createGain();
  voiceOut.gain.setValueAtTime(0.0001, now);
  const peak = 0.58 + punch * 0.26;
  const atk = 0.003 + (1 - punch) * 0.018;
  const hold = dur * (1 - fade * 0.72);
  voiceOut.gain.linearRampToValueAtTime(peak, now + atk);
  voiceOut.gain.setValueAtTime(peak * (0.78 + punch * 0.12), now + Math.max(atk + 0.005, hold * 0.45));
  voiceOut.gain.exponentialRampToValueAtTime(0.0001, now + dur);

  // Tremor (amplitude LFO)
  let stage = voiceOut;
  if (tremor > 0.02) {
    const tremGain = ctx.createGain();
    tremGain.gain.value = 1.0 - tremor * 0.42;
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    lfo.type = "square";
    lfo.frequency.value = 14 + tremor * 26;
    lfoDepth.gain.value = tremor * 0.42;
    lfo.connect(lfoDepth);
    lfoDepth.connect(tremGain.gain);
    lfo.start(now);
    lfo.stop(now + dur + 0.05);
    stage.connect(tremGain);
    stage = tremGain;
  }

  // Lo-fi bitcrush grit
  if (grit > 0.02) {
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeBitcrushCurve(grit);
    stage.connect(shaper);
    stage = shaper;
  }

  // Output + optional slapback echo
  stage.connect(destination);
  if (echo > 0.02) {
    const dly = ctx.createDelay(0.5);
    dly.delayTime.value = 0.075 + echo * 0.07;
    const fb = ctx.createGain();
    fb.gain.value = Math.min(0.62, echo * 0.65);
    const wet = ctx.createGain();
    wet.gain.value = echo * 0.52;
    stage.connect(dly);
    dly.connect(fb);
    fb.connect(dly);
    dly.connect(wet);
    wet.connect(destination);
  }

  // Primary oscillator (unless wave === "noise" with full noise)
  if (params.wave !== "noise" || noiseMix < 0.95) {
    const osc = ctx.createOscillator();
    osc.type = params.wave === "noise" ? "square" : (params.wave || "square");
    osc.frequency.setValueAtTime(startFreq, now);
    if (Math.abs(slideAmt) > 0.01) {
      // Classic stepped arpeggio feel for pickup/powerup if positive & high punch, else smooth pitch ramp
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    }
    const oscGain = ctx.createGain();
    oscGain.gain.value = params.wave === "noise" ? (1 - noiseMix) * 0.55 : (1 - noiseMix * 0.55);
    osc.connect(oscGain);
    oscGain.connect(voiceOut);
    osc.start(now);
    osc.stop(now + dur + 0.04);
  }

  // Filtered retro noise layer
  if (noiseMix > 0.01 || params.wave === "noise") {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = params.wave === "noise" ? "bandpass" : "highpass";
    flt.frequency.setValueAtTime(Math.max(120, startFreq * 1.4), now);
    flt.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq * 0.9), now + dur);
    flt.Q.value = params.wave === "noise" ? 1.1 : 0.7;
    const ng = ctx.createGain();
    ng.gain.value = params.wave === "noise" ? Math.max(0.75, noiseMix) : noiseMix * 0.72;
    src.connect(flt);
    flt.connect(ng);
    ng.connect(voiceOut);
    src.start(now);
    src.stop(now + dur + 0.04);
  }

  return dur + (echo > 0.02 ? 0.32 : 0.06);
}
