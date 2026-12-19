import { LocationAudio } from "./location-audio.js";
import { smoothstep, WORLD, frontOrigin, cabinImpact, cameraArrival, waveArrivalTime } from "./terrain.js";

// Keep the impact at the cabin across lens changes.
const filmImpact = cabinImpact;
// Delayed returns from the left and right slopes, in world directions.
const returns = [
  [2.77,-48,19,-28,188,.32],
  [5.06,56,13,-12,146,.24],
  [7.71,-67,17,26,121,.19],
  [10.23,63,22,-39,98,.12]
];

// The compressor can overshoot when the main crack and glass coincide.
// Leave normal levels untouched and approach the ceiling smoothly.
function headroom(ctx) {
  const shaper = ctx.createWaveShaper();
  shaper.curve = Float32Array.from({length:2049},(_,i) => {
    const x = 3*(i/1024-1);
    const excess = Math.abs(x)-0.58;
    return excess<=0 ? x : Math.sign(x)*(0.58+0.34*Math.tanh(excess/0.34));
  });
  const input = ctx.createGain();
  input.gain.value = 1/3;
  input.connect(shaper);
  return {input,output:shaper};
}

function makeNoiseBuffer(ctx, random, seconds = 4.0) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = random() * 2.0 - 1.0;
    last = (last + 0.05 * w) / 1.05;
    d[i] = w * 0.55 + last * 1.4;
  }
  return buf;
}

export class SpatialAudioEngine {
  constructor(marks=[]) {
    this.marks=marks;
    this.ctx = null;
    this.enabled = false;
    this.muted = false;
    this.lastT = 0;
    this.bursts = new Set();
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
    const limited = headroom(ctx);
    comp.connect(limited.input);
    limited.output.connect(output || ctx.destination);
    // Live MediaStreamDestination tap so MediaRecorder captures 100% genuine in-app Web Audio!
    this.streamDest = !output && ctx.createMediaStreamDestination ? ctx.createMediaStreamDestination() : null;
    if (this.streamDest) limited.output.connect(this.streamDest);

    let seed = 4983;
    this.random = () => {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    };
    const noiseBuf = makeNoiseBuffer(ctx, this.random, 5.0);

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

    this.location = new LocationAudio(ctx,master,this.marks);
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
    this._stopBursts();
    this.location.dispose();
    for (const loop of this.nodes.loops) loop.stop();
    this.nodes.master.disconnect();
    this.nodes = null;
    this.location = null;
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

  _stopBursts() {
    for (const source of this.bursts) source.stop();
    this.bursts.clear();
  }

  _track(source) {
    this.bursts.add(source);
    source.onended = () => this.bursts.delete(source);
  }

  resetEvents(startT = 0.0) {
    this._stopBursts();
    this.firedEvents.clear();
    this.lastT = startT;
    this.previousFront = null;
  }

  getAudioStream() {
    return this.streamDest ? this.streamDest.stream : null;
  }

  _triggerSpatialBurst(pos, freqStart, freqEnd, dur, gainPeak, type = "noise", playbackRate = 1.0, attack = .015) {
    if (!this.ctx || !this.nodes || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const durScaled = dur / Math.max(0.25, playbackRate);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.002, gainPeak), now + attack);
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
      this._track(osc);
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
      this._track(src);
      src.start(now, this.random() * 1.5);
      src.stop(now + durScaled + .05);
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

    if (t < this.lastT) this.resetEvents(t);
    const camWaveT = cam.mode === "film" ? filmImpact : cameraArrival(cam.pos);
    const dtWave = t - camWaveT;
    const crossing = (this.previousFront ?? this.lastT-camWaveT) < 0 && dtWave >= 0;
    this.previousFront = dtWave;
    if (!playing || this.muted) {
      this._stopBursts();
      this.location.pause();
      this.nodes.windGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.nodes.rumGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.nodes.apcGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.nodes.fireGain.gain.setTargetAtTime(0.0, now, 0.05);
      this.lastT = t;
      return;
    }


    // 1) Continuous Arctic Wind -> Deafening Blast Roar -> Eerie Hollow Aftermath Wind
    const blastRoar = dtWave >= 0 ? Math.exp(-Math.max(0, dtWave) * 0.65) * smoothstep(0.0, 0.045, dtWave) : 0.0;
    const calmWind = 0.065 + 0.025 * Math.sin(t * 0.9);
    // Only the distant source waits for the front. Local engines, surface
    // sounds and the wind keep their own positions during the flash.
    this.location.update(t,speed,apcState,dtWave);
    const air = this.location.clips.wind ? .12 : .73;
    this.nodes.windGain.gain.setTargetAtTime(calmWind*air + blastRoar*.85, now, .04);
    this.nodes.windLPF.frequency.setTargetAtTime((310 + blastRoar * 1850) * Math.max(0.35, speed), now, 0.05);

    const postThunder = dtWave > 0.0 ? Math.exp(-dtWave * 0.162) * 0.95 : 0.0;
    this.nodes.rumGain.gain.setTargetAtTime(postThunder, now, 0.05);
    this.nodes.rumLPF.frequency.setTargetAtTime((62 + postThunder * 135) * Math.max(0.35, speed), now, 0.05);

    // 3) Spatialized BTR-80 Diesel Engine (tracks APC -> stalls dead when wave hits at t=7.95s!)
    const apcAlive = t < apcState.hitT + 0.25 ? 1.0 : 0.0;
    this.nodes.apcPanner.setPosition(apcState.pos[0], apcState.pos[1] + 1.5, apcState.pos[2]);
    this.nodes.apcOsc.frequency.setTargetAtTime((48 + Math.sin(t * 3.1) * 3.0) * Math.max(0.35, speed), now, 0.05);
    this.nodes.apcGain.gain.setTargetAtTime(apcAlive * (this.location.motor ? 0 : .092), now, 0.06);

    // 4) Aftermath Cabin Hearth & Rubble Fire Crackle
    const fireLvl = this.location.eaves ? 0 : smoothstep(9.5, 11.8, t) * 0.18;
    this.nodes.fireGain.gain.setTargetAtTime(fireLvl, now, 0.1);

    // Discrete Spatialized Acoustic Events (fired cleanly when simTime crosses trigger!)
    const fireOnce = (id, trigT, fn, local=false) => {
      if (!local && id!=="shock") trigT = Math.max(trigT, camWaveT+0.025);
      const due = id==="shock" ? crossing : t>=trigT && this.lastT<trigT;
      if (due && !this.firedEvents.has(id)) {
        this.firedEvents.add(id);
        fn();
      }
    };

    const play = cue => {
      const source = this.location.oneShot(cue,speed);
      if (source) this._track(source);
    };
    fireOnce("eave",4.03,()=>play({name:"timber",rate:.88,offset:.46,
      gain:.087,pos:[-10,25,-35.6]}),true);
    fireOnce("roof",7.09,()=>play({name:"metal",rate:1.13,offset:.12,
      gain:.079,pos:[-12,25,-36]}),true);

    fireOnce("glass", waveArrivalTime(-13.8,-35.5,23), () => {
      this._triggerSpatialBurst([-13.8, 23.0, -35.5], 2600, 5200, 0.65, 0.45, "glass", speed);
    });
    // The timber gives after the glass.
    fireOnce("cabin", cabinImpact+.06, () => {
      this._triggerSpatialBurst([-13.8, 25.0, -38.5], 680, 95, 1.45, 0.68, "noise", speed);
    });
    fireOnce("spark", waveArrivalTime(8.5,-20,30)+.12, () => {
      this._triggerSpatialBurst([8.5, 30.0, -20.0], 2900, 620, 0.72, 0.55, "spark", speed);
    });
    // Main Shockwave Overpressure Crack + Sub-Bass Boom right at camera!
    fireOnce("shock", camWaveT, () => {
      this._triggerSpatialBurst(cam.pos, 95, 22, 2.4, 0.95, "sub", speed);
      const d = frontOrigin.map((v,i)=>v-cam.pos[i]);
      const scale = 12/Math.max(1,Math.hypot(...d));
      this._triggerSpatialBurst(d.map((v,i)=>cam.pos[i]+v*scale), 3200, 140, 2.8, 0.92, "noise", speed);
    });
    for (const [delay,x,y,z,hz,gain] of returns) {
      fireOnce("ridge-"+delay,camWaveT+delay,()=>{
        const echo=[cam.pos[0]+x,cam.pos[1]+y,cam.pos[2]+z];
        this._triggerSpatialBurst(echo,hz,41,3.2,gain,"noise",speed,.24);
      });
    }
    for (const cue of this.location.cues) {
      // The grove can reach the ground before the front passes a free camera.
      // Skip distant snaps to keep the near field distinct and limit voices.
      if (cue.time<=this.lastT || cue.time>t) continue;
      if (cam.mode==="film" && cue.time<filmImpact) continue;
      const [x,y,z] = cue.pos;
      if (Math.hypot(x-cam.pos[0],y-cam.pos[1],z-cam.pos[2])>54) continue;
      fireOnce(cue.id,cue.time,()=>{
        if (this.location.clips[cue.name]) play(cue);
        else this._triggerSpatialBurst(cue.pos,950,110,.48,cue.gain*.48,"noise",speed);
      },true);
    }

    this.lastT = t;
  }
}
