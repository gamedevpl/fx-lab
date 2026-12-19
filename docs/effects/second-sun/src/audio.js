// Procedural Spatial Web Audio Engine (synced strictly to simulation clock, pause & 0.25x slow-mo!).
// Layers:
//  1) Polar alpine wind & snow rustle (Phase 1 -> roaring hurricane during Phase 4 -> hollow aftermath wind)
//  2) Spatialized BTR-80 diesel engine & icy tire crunch (tracks APC 3D position -> stalls on impact!)
//  3) Eerie silence / EMP electrical hum right at Phase 2 flash (2.80s) -> terrifying deep infrasonic ground tremor during Phase 3 waiting!
//  4) Physical acoustic shockwave crack + deafening sub-bass detonation roar arriving at exact distance/c_sound!
//  5) Spatialized wood cracking, snapping spruce trunks, shattering cabin glass, sparking wires & aftermath fire crackle!

import { clamp, smoothstep, WORLD } from "./terrain.js";

function makeNoiseBuffer(ctx, seconds = 4.0) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2.0 - 1.0;
    last = (last + 0.05 * w) / 1.05;
    d[i] = w * 0.55 + last * 1.4;
  }
  return buf;
}

export class SpatialAudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.muted = false;
    this.lastT = 0;
    this.firedEvents = new Set();
    this.nodes = null;
  }

  init(sharedContext, output) {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      this.enabled = true;
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = sharedContext || new AC();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0.82;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 6;
    master.connect(comp);
    comp.connect(output || ctx.destination);
    // Live MediaStreamDestination tap so MediaRecorder captures 100% genuine in-app Web Audio!
    this.streamDest = !output && ctx.createMediaStreamDestination ? ctx.createMediaStreamDestination() : null;
    if (this.streamDest) comp.connect(this.streamDest);

    const noiseBuf = makeNoiseBuffer(ctx, 5.0);

    // 1) Continuous Arctic Wind + Shockwave Roar Bed
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windLPF = ctx.createBiquadFilter();
    windLPF.type = "bandpass";
    windLPF.frequency.value = 340;
    windLPF.Q.value = 0.85;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    windSrc.connect(windLPF);
    windLPF.connect(windGain);
    windGain.connect(master);
    windSrc.start();

    // 2) Sub-Bass Infrasonic Ground Tremor & Mushroom Thunder Rumble (spatialized toward Ground Zero!)
    const rumSrc = ctx.createBufferSource();
    rumSrc.buffer = noiseBuf;
    rumSrc.loop = true;
    const rumLPF = ctx.createBiquadFilter();
    rumLPF.type = "lowpass";
    rumLPF.frequency.value = 85;
    const rumPanner = ctx.createPanner();
    rumPanner.panningModel = "HRTF";
    rumPanner.distanceModel = "inverse";
    rumPanner.refDistance = 120;
    rumPanner.setPosition(WORLD.BLAST_X, 50, WORLD.BLAST_Z);
    const rumGain = ctx.createGain();
    rumGain.gain.value = 0.0;
    rumSrc.connect(rumLPF);
    rumLPF.connect(rumGain);
    rumGain.connect(rumPanner);
    rumPanner.connect(master);
    rumSrc.start();

    // 3) Spatialized BTR-80 Diesel Engine Hum
    const apcOsc = ctx.createOscillator();
    apcOsc.type = "sawtooth";
    apcOsc.frequency.value = 52;
    const apcLPF = ctx.createBiquadFilter();
    apcLPF.type = "lowpass";
    apcLPF.frequency.value = 165;
    const apcPanner = ctx.createPanner();
    apcPanner.panningModel = "HRTF";
    apcPanner.refDistance = 12;
    const apcGain = ctx.createGain();
    apcGain.gain.value = 0.0;
    apcOsc.connect(apcLPF);
    apcLPF.connect(apcGain);
    apcGain.connect(apcPanner);
    apcPanner.connect(master);
    apcOsc.start();

    // 4) Aftermath Cabin Fire Crackle
    const fireSrc = ctx.createBufferSource();
    fireSrc.buffer = noiseBuf;
    fireSrc.loop = true;
    const fireHPF = ctx.createBiquadFilter();
    fireHPF.type = "bandpass";
    fireHPF.frequency.value = 1450;
    fireHPF.Q.value = 1.6;
    const firePanner = ctx.createPanner();
    firePanner.panningModel = "HRTF";
    firePanner.refDistance = 15;
    firePanner.setPosition(-14, 22, -39);
    const fireGain = ctx.createGain();
    fireGain.gain.value = 0.0;
    fireSrc.connect(fireHPF);
    fireHPF.connect(fireGain);
    fireGain.connect(firePanner);
    firePanner.connect(master);
    fireSrc.start();

    this.nodes = {
      master, noiseBuf, loops: [windSrc, rumSrc, apcOsc, fireSrc],
      windLPF, windGain,
      rumLPF, rumGain, rumPanner,
      apcOsc, apcGain, apcPanner,
      fireGain,
    };
    this.enabled = true;
  }

  // The host keeps its audio context alive when switching lessons.
  release() {
    if (!this.nodes) return;
    for (const loop of this.nodes.loops) loop.stop();
    this.nodes.master.disconnect();
    this.nodes = null;
    this.ctx = null;
    this.enabled = false;
    this.muted = false;
  }

  setMuted(m) {
    this.muted = m;
    if (this.nodes) {
      this.nodes.master.gain.setTargetAtTime(m ? 0.0 : 0.82, this.ctx.currentTime, 0.04);
    }
  }

  resetEvents(startT = 0.0) {
    this.firedEvents.clear();
    this.lastT = startT;
  }

  getAudioStream() {
    return this.streamDest ? this.streamDest.stream : null;
  }

  _triggerSpatialBurst(pos, freqStart, freqEnd, dur, gainPeak, type = "noise", playbackRate = 1.0) {
    if (!this.ctx || !this.nodes || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const durScaled = dur / Math.max(0.25, playbackRate);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.002, gainPeak), now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0005, now + durScaled);

    const f = ctx.createBiquadFilter();
    f.type = type === "glass" ? "highpass" : (type === "spark" ? "bandpass" : "lowpass");
    f.frequency.setValueAtTime(freqStart * playbackRate, now);
    f.frequency.exponentialRampToValueAtTime(Math.max(24, freqEnd * playbackRate), now + durScaled);
    if (type === "spark") f.Q.value = 3.2;

    const p = ctx.createPanner();
    p.panningModel = "HRTF";
    p.refDistance = 24;
    p.setPosition(pos[0], pos[1], pos[2]);

    if (type === "sub") {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freqStart * playbackRate, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(18, freqEnd * playbackRate), now + durScaled);
      osc.connect(g);
      g.connect(p);
      p.connect(this.nodes.master);
      osc.start(now);
      osc.stop(now + durScaled + 0.05);
    } else {
      const src = ctx.createBufferSource();
      src.buffer = this.nodes.noiseBuf;
      src.playbackRate.value = Math.max(0.25, playbackRate);
      src.connect(f);
      f.connect(g);
      g.connect(p);
      p.connect(this.nodes.master);
      src.start(now, Math.random() * 1.5, durScaled + 0.05);
    }
  }

  update(t, playing, speed, cam, apcState) {
    if (!this.enabled || !this.ctx || !this.nodes) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Update 3D spatial AudioListener to exact camera position & orientation!
    const L = ctx.listener;
    const fwd = cam.getForward();
    if (L.positionX) {
      L.positionX.setValueAtTime(cam.pos[0], now);
      L.positionY.setValueAtTime(cam.pos[1], now);
      L.positionZ.setValueAtTime(cam.pos[2], now);
      L.forwardX.setValueAtTime(fwd[0], now);
      L.forwardY.setValueAtTime(fwd[1], now);
      L.forwardZ.setValueAtTime(fwd[2], now);
      L.upX.setValueAtTime(0, now); L.upY.setValueAtTime(1, now); L.upZ.setValueAtTime(0, now);
    }

    if (!playing || this.muted) {
      this.nodes.windGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.nodes.rumGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.nodes.apcGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.nodes.fireGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.lastT = t;
      return;
    }

    // If user scrubbed backward, reset discrete one-shot triggers cleanly
    if (t < this.lastT - 0.1) this.firedEvents.clear();

    // Calculate physical acoustic wave arrival time at active camera!
    const camDistBlast = Math.hypot(cam.pos[0] - WORLD.BLAST_X, cam.pos[2] - WORLD.BLAST_Z);
    const camWaveT = WORLD.DET_TIME + camDistBlast / WORLD.WAVE_SPEED;
    const dtWave = t - camWaveT;

    // 1) Continuous Arctic Wind -> Deafening Blast Roar -> Eerie Hollow Aftermath Wind
    const blastRoar = dtWave > -0.15 ? Math.exp(-Math.max(0, dtWave) * 0.65) * smoothstep(-0.15, 0.08, dtWave) : 0.0;
    const calmWind = 0.065 + 0.025 * Math.sin(t * 0.9);
    const waitHush = 1.0 - smoothstep(2.8, 3.3, t) * (1.0 - smoothstep(7.2, 8.0, t)) * 0.55;
    this.nodes.windGain.gain.setTargetAtTime(calmWind * waitHush + blastRoar * 0.85, now, 0.04);
    this.nodes.windLPF.frequency.setTargetAtTime((310 + blastRoar * 1850) * Math.max(0.35, speed), now, 0.05);

    // 2) Infrasonic Ground Tremor (starts building terrifyingly during Phase 3 Waiting -> massive boom!)
    const preTremor = smoothstep(3.4, camWaveT, t) * 0.34;
    const postThunder = dtWave > 0.0 ? Math.exp(-dtWave * 0.22) * 0.95 : 0.0;
    this.nodes.rumGain.gain.setTargetAtTime(preTremor + postThunder, now, 0.05);
    this.nodes.rumLPF.frequency.setTargetAtTime((62 + postThunder * 135) * Math.max(0.35, speed), now, 0.05);

    // 3) Spatialized BTR-80 Diesel Engine (tracks APC -> stalls dead when wave hits at t=7.95s!)
    const apcAlive = t < apcState.hitT + 0.25 ? 1.0 : 0.0;
    this.nodes.apcPanner.setPosition(apcState.pos[0], apcState.pos[1] + 1.5, apcState.pos[2]);
    this.nodes.apcOsc.frequency.setTargetAtTime((48 + Math.sin(t * 3.1) * 3.0) * Math.max(0.35, speed), now, 0.05);
    this.nodes.apcGain.gain.setTargetAtTime(apcAlive * 0.14, now, 0.06);

    // 4) Aftermath Cabin Hearth & Rubble Fire Crackle
    const fireLvl = smoothstep(9.5, 11.8, t) * 0.18;
    this.nodes.fireGain.gain.setTargetAtTime(fireLvl, now, 0.1);

    // Discrete Spatialized Acoustic Events (fired cleanly when simTime crosses trigger!)
    const fireOnce = (id, trigT, fn) => {
      if (t >= trigT && this.lastT < trigT && !this.firedEvents.has(id)) {
        this.firedEvents.add(id);
        fn();
      }
    };

    // EMP high-frequency electronic snap at t = 2.81s (instant speed-of-light electromagnetic click!)
    fireOnce("emp", 2.81, () => {
      this._triggerSpatialBurst([cam.pos[0], cam.pos[1] + 2, cam.pos[2] - 5], 3800, 420, 0.22, 0.28, "spark", speed);
    });
    // Cabin windows shatter FIRST at t = 7.85s!
    fireOnce("glass", 7.85, () => {
      this._triggerSpatialBurst([-13.8, 23.0, -35.5], 2600, 5200, 0.65, 0.45, "glass", speed);
    });
    // Cabin roof & timber rip + APC skid slam at t = 7.95s!
    fireOnce("cabin", 7.95, () => {
      this._triggerSpatialBurst([-13.8, 25.0, -38.5], 680, 95, 1.45, 0.68, "noise", speed);
    });
    // Power-line snapping electrical arc crackle at t = 8.05s!
    fireOnce("spark", 8.05, () => {
      this._triggerSpatialBurst([8.5, 30.0, -20.0], 2900, 620, 0.72, 0.55, "spark", speed);
    });
    // Main Shockwave Overpressure Crack + Sub-Bass Boom right at camera!
    fireOnce("shock", camWaveT, () => {
      this._triggerSpatialBurst(cam.pos, 95, 22, 2.4, 0.95, "sub", speed);
      this._triggerSpatialBurst([cam.pos[0], cam.pos[1], cam.pos[2] - 12], 3200, 140, 2.8, 0.92, "noise", speed);
    });
    // Foreground pine trunks cracking & crashing into snow at t = 8.35s & 8.95s!
    fireOnce("tree1", 8.35, () => {
      this._triggerSpatialBurst([9.0, 26.0, -12.0], 950, 120, 1.1, 0.58, "noise", speed);
    });
    fireOnce("tree2", 8.95, () => {
      this._triggerSpatialBurst([-11.0, 24.0, -18.0], 520, 80, 0.95, 0.48, "noise", speed);
    });

    this.lastT = t;
  }
}
