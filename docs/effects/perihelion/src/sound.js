// Sound in the space of the scene. Every source has a place in the valley and
// the camera is the listener, so the film and a free camera share one mix.
//
// The blow is heard when the shock reaches the camera, wherever it stands.
// Distance picks its takes: a crack on the road, thunder on the horizon.
import { CABIN_POS, clamp, mix, smoothstep, terrainH } from "../scene/terrain.js";
import { ignition, sites } from "./combustion.js";
import { roadsideCoals } from "./farm.js";
import { carrierPosition, engineRuns } from "./carrier.js";
import { fireballRadius, groundZero, range, shockRadius, timeAt } from "./blast.js";

export const takes = [
  "forest_night-1", "forest_night-3", "ridge_wind-1", "ridge_wind-3", "high_air-2", "high_air-3",
  "engine_steady-1", "tyres_snow-1", "flash_sizzle-1", "flash_sizzle-2", "flash_sizzle-3", "flash_sizzle-4",
  "stem_rumble-1", "stem_rumble-3", "shock_near-2", "shock_near-5", "shock_near-6", "sky_tear-1",
  "shock_mid-2", "shock_mid-4", "shock_mid-5", "shock_high-5", "thunder_far-2", "thunder_far-5", "thunder_far-6",
  "forest_break-1", "forest_break-2", "forest_break-4", "forest_break-5", "planks_fly-1", "planks_fly-2", "planks_fly-4",
  "hull_thrown-4", "steel_groan-3", "blast_wind-1", "blast_wind-3", "powder_rush-1", "powder_rush-3", "snow_engulf-2",
  "flames_steady-1", "flames_steady-2", "flames_steady-3", "crown_churn-3", "return_wind-3", "embers-2", "embers-4",
  "tree_falls-2", "tree_falls-4", "lament-1", "lament-4", "radio_base-1", "radio_driver-1",
];

// One exchange on the carrier's radio, on the last run of an evacuation. The base
// asks whether anybody is left. Every flash cuts the driver's answer earlier, and
// only the last shot, before all of them, lets it end.
// Film time, take, first and last second of the take, level, whether it comes
// from the hull, and the volume of the take.
export const radio = [
  [2.9, "radio_base-1", 0, 2.2, 1, true, .7],
  [5.98, "radio_driver-1", 0, 1.02, 1, true, 1],
  [402.4, "radio_driver-1", 0, .80, 1, true, 1],
  [101.82, "radio_driver-1", 0, .58, .30, false, 1],
  [500.9, "radio_base-1", .92, 2.2, .30, false, 1],
  [701.6, "radio_base-1", 0, 2.2, .62, false, 1],
  [705, "radio_driver-1", 0, 1.02, .62, false, 1],
  [706.45, "radio_driver-1", 1.02, 1.7, .62, false, 1],
  [708.1, "radio_driver-1", 2.22, 3.3, .62, false, 1],
];

const root = new URL("../../../audio-pack-eleven/perihelion/", import.meta.url);

// Peak level, and the first moment that comes near it, are measured once.
// Takes that were not made as loops repeat their full part, blended at the seam.
function seamless(ctx, buffer) {
  const rate = buffer.sampleRate, x = buffer.getChannelData(0);
  const from = Math.round(x.length*.24), blend = Math.round(rate*.6), n = Math.round(x.length*.36);
  const out = ctx.createBuffer(1, n, rate), y = out.getChannelData(0);
  for (let i = 0; i < n; i++) {
    const k = Math.min(1, i/blend);
    y[i] = x[from+i]*Math.sqrt(k) + (k < 1 ? x[from+n+i]*Math.sqrt(1-k) : 0);
  }
  return out;
}
const homestead = [CABIN_POS.x, terrainH(CABIN_POS.x, CABIN_POS.z)+2, CABIN_POS.z];
const rolling = /^(powder_rush|crown_churn|flames_steady|embers)/;

export async function loadTakes(ctx) {
  const clips = {};
  await Promise.all(takes.map(async name => {
    try {
      const reply = await fetch(new URL(name + ".mp3", root));
      if (!reply.ok) throw Error(reply.status);
      const buffer = await ctx.decodeAudioData(await reply.arrayBuffer());
      const x = buffer.getChannelData(0), hop = Math.round(buffer.sampleRate * .02), levels = [];
      let top = 1e-6;
      for (const v of x) top = Math.max(top, Math.abs(v));
      for (let i = 0; i + hop <= x.length; i += hop) {
        let sum = 0;
        for (let j = i; j < i+hop; j++) sum += x[j]*x[j];
        levels.push(sum);
      }
      const loud = Math.max(...levels);
      clips[name] = { buffer: rolling.test(name) ? seamless(ctx, buffer) : buffer, scale: 1/top, peak: levels.findIndex(v => v > .5*loud) * .02 };
    } catch (error) {
      console.warn("Perihelion sound unavailable", name, error);
    }
  }));
  return clips;
}

// How much of each kind of blow is heard at a distance in metres.
export function blowMix(metres) {
  const near = 1 - smoothstep(900, 1500, metres);
  const far = smoothstep(5200, 10500, metres);
  const high = smoothstep(2200, 4200, metres) * (1-far);
  return { near, mid: (1-near) * (1-smoothstep(3500, 6500, metres)), high, far };
}

// The air takes the high end first.
export const airCutoff = metres => clamp(19000 / (1 + (metres/420) ** 1.15), 700, 19000);

export class Sound {
  constructor(ctx, output, clips, { score = true } = {}) {
    this.ctx = ctx;
    this.clips = clips;
    this.score = score;
    this.shots = new Set();
    this.beds = [];
    this.last = null;

    const node = (type, set = {}) => {
      const n = ctx["create" + type]();
      for (const [k, v] of Object.entries(set)) n[k] instanceof AudioParam ? n[k].value = v : n[k] = v;
      return n;
    };
    this.node = node;
    // Mix, then the muffle of snow, then overtones of the bass for small
    // speakers, then a soft ceiling.
    this.input = node("Gain");
    this.muffle = node("BiquadFilter", { type:"lowpass", frequency:20000, Q:.4 });
    const deep = node("BiquadFilter", { type:"lowpass", frequency:160 });
    const drive = node("WaveShaper", { curve: Float32Array.from({ length:2049 }, (_, i) => Math.tanh(3.5*(i/1024-1)*4)) });
    const body = node("BiquadFilter", { type:"bandpass", frequency:390, Q:.55 });
    const bodyGain = node("Gain", { gain:.24 }), quarter = node("Gain", { gain:.25 });
    this.master = node("Gain", { gain:.50/4 });
    const ceiling = node("WaveShaper", { oversample:"4x", curve: Float32Array.from({ length:8193 }, (_, i) => {
      const x = 4*(i/4096-1), a = Math.abs(x);
      return a < .7 ? x : Math.sign(x) * (.7 + .25*Math.tanh((a-.7)/.25));
    }) });
    const rumbleCut = node("BiquadFilter", { type:"highpass", frequency:22 });
    this.input.connect(this.muffle).connect(rumbleCut).connect(this.master).connect(ceiling).connect(output);
    this.muffle.connect(quarter).connect(deep).connect(drive).connect(body).connect(bodyGain).connect(this.master);
    this.out = ceiling;

    // The radio: a narrow, slightly torn band over a bed of hiss.
    this.speaker = node("Panner", { panningModel:"HRTF", distanceModel:"inverse", refDistance:14, maxDistance:1e6 });
    this.near = node("Gain", { gain:0 });
    this.apart = node("Gain", { gain:0 });
    const cut = node("BiquadFilter", { type:"highpass", frequency:210, Q:.8 });
    const top = node("BiquadFilter", { type:"lowpass", frequency:3600, Q:.9 });
    const torn = node("WaveShaper", { curve: Float32Array.from({ length:1025 }, (_, i) => Math.tanh(1.7*(i/512-1))/Math.tanh(1.7)) });
    this.receiver = node("Gain", { gain:1 });
    this.receiver.connect(cut).connect(torn).connect(top);
    top.connect(this.near).connect(this.speaker).connect(this.input);
    top.connect(this.apart).connect(this.input);
    const noise = ctx.createBuffer(1, ctx.sampleRate*3, ctx.sampleRate), raw = noise.getChannelData?.(0) || [];
    for (let i = 0, seed = 7; i < raw.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[i] = seed/2147483648 - 1;
    }
    this.hiss = node("Gain", { gain:0 });
    this.hissSource = node("BufferSource", { buffer:noise, loop:true });
    this.hissSource.connect(this.hiss).connect(this.receiver);
    this.hissSource.start();

    // Ambience hangs around the listener by compass, so it turns with the view.
    const bed = (name, ref = 10, highpass = 0) => this.bed(name, ref, highpass);
    this.forest = [["forest_night-1", 70], ["forest_night-3", 250]].map(([n, b]) => [bed(n), b]);
    this.ridge = [["ridge_wind-1", 40], ["ridge_wind-3", 215]].map(([n, b]) => [bed(n), b]);
    this.high = [["high_air-2", 300], ["high_air-3", 120]].map(([n, b]) => [bed(n), b]);
    this.gale = [["blast_wind-3", -35], ["blast_wind-1", 35], ["blast_wind-3", 180]].map(([n, b]) => [bed(n), b]);
    this.powder = [["powder_rush-3", -60], ["powder_rush-1", 60]].map(([n, b]) => [bed(n), b]);
    this.engine = bed("engine_steady-1", 5.5);
    this.tyres = bed("tyres_snow-1", 4);
    this.ground = bed("stem_rumble-1", 10);
    this.wall = [bed("flames_steady-1", 60), bed("flames_steady-2", 60)];
    this.crown = [bed("crown_churn-3", 10), bed("flames_steady-3", 10)];
    this.stem = bed("stem_rumble-3", 10);
    this.pull = [bed("return_wind-3", 14), bed("ridge_wind-3", 14)];
    this.localFire = [1,2,3,1].map((n,i) => ({
      flame:bed("flames_steady-"+n, [10,13,9,10][i], 235),
      crack:bed(i%2 ? "embers-2" : "embers-4", 9, 265)
    }));
    this.embers = [[bed("embers-4", 8), 18, -14], [bed("embers-2", 8), -16, -20], [bed("embers-4", 8), -7, 17]];
  }

  bed(name, ref, highpass) {
    const { ctx, node } = this, clip = this.clips[name];
    const gain = node("Gain", { gain:0 }), air = node("BiquadFilter", { type:"lowpass", frequency:19000, Q:.3 });
    const pan = node("Panner", { panningModel:"HRTF", distanceModel:"inverse", refDistance:ref, maxDistance:1e6 });
    if (highpass) {
      air.connect(node("BiquadFilter", { type:"highpass", frequency:highpass, Q:.58 })).connect(gain);
    } else air.connect(gain);
    gain.connect(pan).connect(this.input);
    const track = { gain, air, pan, source:null };
    if (clip) {
      track.source = node("BufferSource", { buffer:clip.buffer, loop:true });
      const level = node("Gain", { gain:clip.scale });
      track.source.connect(level).connect(air);
      // Two beds from one take must not run in step.
      track.source.start(0, this.beds.length*1.37 % (clip.buffer.duration*.8));
    }
    this.beds.push(track);
    return track;
  }

  set(track, level, position, { rate = 1, cutoff = 19000, ease = .04 } = {}) {
    const now = this.ctx.currentTime;
    track.gain.gain.setTargetAtTime(level, now, ease);
    if (position) this.move(track.pan, position);
    if (track.rate !== rate) track.source?.playbackRate.setTargetAtTime(track.rate = rate, now, .05);
    if (track.cutoff !== cutoff) track.air.frequency.setTargetAtTime(track.cutoff = cutoff, now, .05);
  }

  move(target, [x, y, z], ease = .012) {
    const now = this.ctx.currentTime;
    if (target.placed) {
      target.positionX.setTargetAtTime(x, now, ease);
      target.positionY.setTargetAtTime(y, now, ease);
      target.positionZ.setTargetAtTime(z, now, ease);
    } else {
      target.positionX.value = x; target.positionY.value = y; target.positionZ.value = z;
      target.placed = true;
    }
  }

  // Start one take. `anchor` is its own moment, in seconds or "peak", that
  // lands after `delay`. Without a position it plays in both ears.
  shot(name, level, position, { delay = 0, anchor = 0, rate = 1, ref = 12, cutoff = 19000, group = "blow", attack = .003 } = {}) {
    const clip = this.clips[name];
    if (!clip) return;
    const { ctx, node } = this, now = ctx.currentTime;
    const source = node("BufferSource", { buffer:clip.buffer, playbackRate:rate });
    const air = node("BiquadFilter", { type:"lowpass", frequency:cutoff, Q:.3 }), gain = node("Gain", { gain:0 });
    source.connect(air).connect(gain);
    let tail = gain;
    if (position) {
      tail = node("Panner", { panningModel:"HRTF", distanceModel:"inverse", refDistance:ref, maxDistance:1e6 });
      this.move(tail, position);
      gain.connect(tail);
    }
    tail.connect(this.input);
    const lead = (anchor === "peak" ? clip.peak : anchor) / rate;
    const start = now + Math.max(0, delay-lead), skip = Math.max(0, lead-delay) * rate;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level*clip.scale, start+attack);
    source.start(start, skip);
    const entry = { source, gain, group };
    this.shots.add(entry);
    source.onended = () => { this.shots.delete(entry); tail.disconnect(); };
  }

  talk(now, last, cutTo, hull) {
    const t = this.ctx.currentTime;
    this.move(this.speaker, hull);
    // The hiss opens with the first word and closes after the last. In the ruins nobody turns it off.
    let open = now.home ? .012*smoothstep(1.5, 4, now.p - this.since) : 0;
    for (const [at, name, from, to, level, placed, volume] of radio) {
      const s = now.p - at;
      if (s < -.35 || s > to-from+.45) continue;
      if (now.lit && now.p > at) continue;
      open = Math.max(open, .020);
      this.near.gain.setTargetAtTime(placed ? 1.5*level : 0, t, .004);
      this.apart.gain.setTargetAtTime(placed ? 0 : level, t, .004);
      if (s >= 0 && !cutTo && last.p < at) {
        const clip = this.clips[name];
        if (!clip) continue;
        const source = this.node("BufferSource", { buffer:clip.buffer }), gain = this.node("Gain", { gain:0 });
        source.connect(gain).connect(this.receiver);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(.62*volume*clip.scale, t+.006);
        gain.gain.setValueAtTime(.62*volume*clip.scale, t+to-from-.012);
        gain.gain.linearRampToValueAtTime(0, t+to-from);
        source.start(t, from);
        source.stop(t+to-from+.02);
        const entry = { source, gain, group:"voice" };
        this.shots.add(entry);
        source.onended = () => { this.shots.delete(entry); gain.disconnect(); };
      }
    }
    if (now.home) this.apart.gain.setTargetAtTime(.5, t, .1);
    // The light burns the set out: one crack of static, then nothing.
    const burnt = now.lit && last && !last.lit && !cutTo;
    if (burnt) {
      this.fade(.004, "voice");
      this.hiss.gain.setTargetAtTime(.5, t, .001);
      this.hiss.gain.setTargetAtTime(0, t+.055, .012);
      this.quietUntil = t+.2;
    } else if (!(t < this.quietUntil)) this.hiss.gain.setTargetAtTime(open, t, open ? .01 : .03);
  }

  // A falling sine gives the blow one clear centre.
  punch(level, length) {
    const { ctx, node } = this, now = ctx.currentTime;
    const tone = node("Oscillator"), gain = node("Gain", { gain:0 });
    tone.frequency.setValueAtTime(88, now);
    tone.frequency.setTargetAtTime(29, now, .12);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now+.003);
    gain.gain.setTargetAtTime(0, now+.02, length);
    tone.connect(gain).connect(this.input);
    tone.start(now);
    tone.stop(now + 6*length);
    const entry = { source:tone, gain, group:"blow" };
    this.shots.add(entry);
    tone.onended = () => { this.shots.delete(entry); gain.disconnect(); };
  }

  fade(seconds, group) {
    const now = this.ctx.currentTime;
    for (const s of this.shots) {
      if (group && s.group !== group) continue;
      s.gain.gain.cancelScheduledValues(now);
      s.gain.gain.setTargetAtTime(0, now, seconds/4);
      s.source.stop(now + seconds*1.6);
      this.shots.delete(s);
    }
  }

  // The loops fall silent. What was struck rings out and the place is kept.
  hush(ease = .12) {
    for (const b of this.beds) b.gain.gain.setTargetAtTime(0, this.ctx.currentTime, ease);
    this.hiss.gain.setTargetAtTime(0, this.ctx.currentTime, ease);
  }

  pause() {
    this.fade(.08);
    this.hush(.03);
    this.last = null;
  }

  dispose() {
    this.hissSource.stop();
    this.fade(.02);
    for (const b of this.beds) { b.source?.stop(); b.pan.disconnect(); }
    this.out.disconnect();
  }

  // now: moment() of the film clock with the current shot. The second argument
  // is the position, yaw and pitch of any camera. Call once per frame.
  update(now, { position, yaw, pitch } = now, carrier = carrierPosition(now)) {
    const { ctx, last } = this, t = ctx.currentTime;
    const [x, y, z] = position;
    const ear = ctx.listener;
    const c = Math.cos(pitch), s = Math.sin(pitch);
    const forward = [-Math.sin(yaw)*c, s, -Math.cos(yaw)*c], up = [Math.sin(yaw)*s, c, Math.cos(yaw)*s];
    const cutTo = !last || last.shot !== now.shot || now.p < last.p || now.p > last.p + .5;
    const ease = cutTo ? .0001 : .012;
    if (!ear.positionX) {
      ear.setPosition(...position);
      ear.setOrientation(...forward, ...up);
    } else for (const [axis, i] of [["X", 0], ["Y", 1], ["Z", 2]]) {
      ear["position"+axis].setTargetAtTime(position[i], t, ease);
      ear["forward"+axis].setTargetAtTime(forward[i], t, ease);
      ear["up"+axis].setTargetAtTime(up[i], t, ease);
    }

    const metres = range(position), tau = now.lit ? now.tau : 0;
    const arrival = timeAt(metres, shockRadius), past = now.lit && tau >= arrival;
    if (cutTo) {
      // A change of view keeps only the tail of a blow that is still rolling.
      this.fade(last ? (now.after ? 6 : now.above || now.before ? 1.1 : .06) : .02);
      this.fade(.05, "before");
      this.hitAt = past ? now.p - 1e3 : null;
      this.muffle.frequency.cancelScheduledValues(t);
      this.muffle.frequency.setTargetAtTime(20000, t, .05);
      this.pace = 1;
      this.since = now.p;
    }
    const dp = cutTo ? 0 : now.p - last.p;
    if (dp > 0) this.pace = now.lit ? (tau - last.tau) / dp : 1;
    // Slow motion lowers what was already sounding.
    const slow = now.lit && !past && !now.after ? clamp(Math.max(0, this.pace) ** .34, .16, 1) : 1;

    const rise = y - terrainH(x, z);
    const low = 1 - smoothstep(45, 260, rise), high = smoothstep(60, 900, rise);
    const trees = low * (1 - smoothstep(180, 480, Math.abs(z+30)));
    const toFire = [groundZero[0]-x, groundZero[1]+Math.min(300, fireballRadius(tau)*.4)-y, groundZero[2]-z];
    const length = Math.hypot(...toFire), aim = toFire.map(v => v/length);
    const bearing = Math.atan2(aim[0], -aim[2]);
    const around = (degrees, distance, lift = 0, from = 0) => {
      const a = from + degrees*Math.PI/180;
      return [x + distance*Math.sin(a), y + lift, z - distance*Math.cos(a)];
    };
    const towards = d => aim.map((v, i) => position[i] + v*d);
    const since = this.hitAt === null ? -1 : now.p - this.hitAt;

    // Before: wind, trees and the carrier. The flash hushes them.
    const calm = now.after || past ? 0 : now.lit ? .16 : 1;
    for (const [b, a] of this.forest) this.set(b, .34*trees*calm, around(a, 10, 3), { ease:.09 });
    for (const [b, a] of this.ridge) this.set(b, .85*low*(1-trees)*(now.after || past ? 0 : now.lit ? .5 : 1), around(a + 25*Math.sin(now.p*.5), 10, 2), { ease:.12 });
    const thin = .10*high*(past ? .5 : 1);
    for (const [b, a] of this.high) this.set(b, thin, around(a, 10, 1), { ease:.25 });
    const running = engineRuns(now) ? 1 : 0;
    const hull = [carrier[0], carrier[1]+1.4, carrier[2]];
    const hullGap = Math.hypot(hull[0]-x, hull[1]-y, hull[2]-z);
    {
      // From the driver's seat the engine is a low hum through the armour.
      const quiet = running * (now.lit ? .62 : 1) * (now.before ? .34 : 1);
      this.talk(now, last, cutTo, hull);
      // Only radial speed shifts the pitch. Ignore cuts and free-camera jumps.
      const speed = dp > .0001 ? clamp((hullGap-last.gap)/dp, -22, 22) : 0;
      const passing = now.before ? 1 : 343/(343+speed);
      const load = 1+.019*Math.sin(now.carrier*2.7)+.008*Math.sin(now.carrier*5.2);
      const filter = airCutoff(hullGap*3) * (now.before ? .06 : 1);
      this.set(this.engine, .74*quiet, hull, { rate:slow*passing*load, cutoff:filter });
      this.set(this.tyres, .39*quiet, [hull[0], hull[1]-1.2, hull[2]+2], { rate:slow*passing, cutoff:filter });
    }

    // Snow and bark boil in the light, all around and close to the ground.
    if (now.lit && last && !last.lit && !cutTo && low > .2 && metres < 2600) {
      // The first moment is the same everywhere. What sings after it depends on
      // what stands near: boards by the house, armour by the carrier, bare snow.
      const heat = low * Math.exp(-metres/1500) * (now.ridge ? .45 : 1), way = now.back ? -1 : 1;
      [["flash_sizzle-3", -70], ["flash_sizzle-2", 60], ["flash_sizzle-4", 165], ["flash_sizzle-1", 10]].forEach(([n, a], i) =>
        this.shot(n, (now.back ? [.62,.30,.46,.34] : [.62,.52,.40,.62])[i]*heat, around(way*a, 6+2*i, -1), { group:"before", rate:.72-.06*i, ref:7, delay:.05*i, attack:.02 }));
      if (now.back) this.shot("steel_groan-3", .095, [carrier[0], carrier[1]+1.6, carrier[2]], { group:"before", rate:1.53, ref:14, delay:.22, anchor:.9, attack:.12, cutoff:3300 });
      else if (!now.ridge) this.shot("embers-4", .60, homestead, { group:"before", rate:.8, ref:14, delay:.16, attack:.12 });
    }

    // Small local sounds survive the hush. Anchor them to the fence and hull,
    // with an independent attack before the wind takes over.
    if (!cutTo && now.lit && !past && !now.ridge && !now.above && !now.after) {
      if (last.tau < .033 && tau >= .033) {
        this.shot("embers-2", .33, [-4.3,terrainH(-4.3,-43)+1,-43],
          { group:"before", ref:9, rate:1.28, attack:.045, cutoff:8700 });
      }
      if (last.tau < .073 && tau >= .073) {
        this.shot("flash_sizzle-2", .24, [hull[0]+1.1,hull[1]-.65,hull[2]],
          { group:"before", ref:9, rate:.76, attack:.10, cutoff:7800 });
      }
    }

    // Nearby fuel is audible in the quiet interval before the remote report.
    // These sites stay put when the viewer reverses or leaves the road.
    const yard = now.lit && !now.ridge && !now.above && !now.after && !past;
    const anchors = now.home ? [roadsideCoals[0].position, homestead, roadsideCoals[1].position, sites[6][0]]
      : [sites[1][0], sites[3][0], sites[5][0], carrier];
    this.localFire.forEach(({flame,crack},i) => {
      const fuel = now.home ? [.35,1.05,.64,.08][i] :
        yard ? ignition(tau,[1,3,5,0][i])*[.78,.74,.87,.40][i] : 0;
      const at = anchors[i], d = Math.hypot(x-at[0],y-at[1],z-at[2]);
      const ease = !fuel ? .018 : now.home ? .23 : .055;
      const flutter = .88+.08*Math.sin(5.2*now.p+i)+.04*Math.sin(13*now.p-i);
      this.set(flame, (now.home ? .25 : .72)*fuel*flutter, at, { rate:[.96,.79,1.11,.88][i], cutoff:airCutoff(d*8), ease });
      this.set(crack, fuel*(now.home ? .34 : .85), at, { rate:[1.15,.88,1.36,.74][i], cutoff:airCutoff(d*5), ease });
    });

    // The ground carries the blow faster than the air does.
    const eager = now.lit && !past && !now.after && tau > metres/3200 ? tau/arrival : 0;
    const hush = eager > .965 ? 0 : 1;
    this.set(this.ground, .56*low*hush*(.12*Math.min(1, eager*6) + .88*eager**1.6), [x, y-10, z], { ease: hush ? .06 : .012 });
    this.set(this.stem, now.after ? (now.home ? .12 : .20) : 0, now.after ? towards(10) : null, { ease:.9 });

    if (past && this.hitAt === null) {
      this.hitAt = now.p;
      this.fade(.03, "before");
      this.blow(position, metres, { around, towards, bearing, low, trees, carrier, back:!!now.back });
    }

    // After: torn air from the fire, powder, then the fire itself.
    const force = past && !now.after ? clamp(900/metres, 0, 1) : 0;
    const gust = force > .12 ? force * (.35 + .65*Math.exp(-since/2.6)) * smoothstep(0, .25, since) : 0;
    this.gale.forEach(([b, a], i) => this.set(b, gust*(i === 2 ? .16 : .34)*low, around(a, 10, 1, bearing)));
    const snow = past && !now.after ? low * smoothstep(0, .7, since) * Math.exp(-since/2.2) * smoothstep(690, 1100, metres+300*trees) : 0;
    this.powder.forEach(([b, a]) => this.set(b, .26*snow, around(a, 9, 2, bearing)));
    const radius = fireballRadius(tau), gap = Math.max(0, metres-radius);
    const near = past && !now.after ? Math.exp(-gap/45) : 0;
    this.wall.forEach((b, i) => {
      const d = Math.max(9, Math.min(60, gap));
      this.set(b, .58*near, around(i ? 28 : -28, d, 6, bearing), { rate:.8 });
    });
    const burning = past && !now.after && metres > 1800 ? smoothstep(.6, 3.6, since) * Math.exp(-tau/70) * clamp(4200/metres, 0, 1) : 0;
    this.crown.forEach((b, i) => {
      const p = towards(10);
      this.set(b, (i ? .60 : .95)*burning, [p[0] + (i ? 4 : -4)*Math.cos(yaw), p[1] + 2, p[2] - (i ? 4 : -4)*Math.sin(yaw)], { cutoff:airCutoff(metres*.35), ease:.2 });
    });

    // What is left: the wind passes the listener on its way back to the stem.
    this.pull.forEach((b, i) => {
      const run = (((now.p-this.since)*.115 + .08 + i*.5) % 1), along = mix(-46, 46, run), aside = i ? 9 : -9;
      const at = [x + Math.sin(bearing)*along + Math.cos(bearing)*aside, y - 2, z - Math.cos(bearing)*along + Math.sin(bearing)*aside];
      this.set(b, now.after ? (now.home ? (i ? .32 : .41) : (i ? .75 : 1.05))*Math.sin(Math.PI*run)**.7 : 0, at, { rate:i ? .8 : 1, ease:.25 });
    });
    this.embers.forEach(([b, dx, dz], i) => {
      if (now.home) {
        const source = roadsideCoals[i];
        this.set(b, source ? source.strength*.51 : .64, source?.position ?? homestead,
          { rate:[.83,1.05,.72][i], cutoff:source ? 10200 : 5300, ease:.6 });
        return;
      }
      if (now.after && !b.home) { // around the film camera, wherever the listener stands
        const [hx, , hz] = now.position || position;
        b.home = [hx+dx, terrainH(hx+dx, hz+dz)+.4, hz+dz];
      }
      if (!now.after) b.home = null;
      const d = b.home ? Math.hypot(b.home[0]-x, b.home[1]-y, b.home[2]-z) : 0;
      // Embers near a high camera would be out of earshot. Bring them half way.
      this.set(b, now.after ? 1.0*smoothstep(400, 60, rise) * Math.max(1, d/22) : 0, b.home, { ease:.8 });
    });
    if (now.after) this.remains(now, last, cutTo, { around, bearing, rise });
    this.last = { p:now.p, tau, lit:now.lit, shot:now.shot, gap:hullGap };
  }

  blow(position, metres, { around, towards, bearing, low, trees, carrier, back = false }) {
    const { near, mid, high, far } = blowMix(metres);
    const front = towards(12), behind = around(180, 12, 2, bearing);
    this.punch(.80*near + .85*mid + .62*high + .42*far, 1.1 + metres/9000);
    if (near > .01) {
      this.shot("shock_near-5", .92*near, front, { anchor:.02 });
      this.shot("shock_near-2", .55*near, around(-55, 12, 3, bearing), { anchor:.02 });
      this.shot("shock_near-6", .55*near, behind, { delay:.09 });
      this.shot("sky_tear-1", .55*near, around(12, 12, 9, bearing), { anchor:.35 });
    }
    if (mid > .01) {
      this.shot("shock_mid-2", .95*mid, front);
      this.shot("shock_mid-5", .60*mid, around(70, 12, 2, bearing), { delay:.05 });
      this.shot("shock_mid-4", .34*mid, around(200, 12, 2, bearing), { delay:.42, cutoff:1400 });
    }
    if (high > .01) {
      this.shot("shock_high-5", .75*high, front, { anchor:.1 });
      this.shot("shock_mid-5", .55*high, front, { cutoff:airCutoff(metres*.6) });
    }
    if (far > .01) {
      // The roll wanders along the horizon to both sides.
      this.shot("thunder_far-6", .85*far, front, { anchor:.05 });
      this.shot("thunder_far-2", .55*far, around(-48, 12, 0, bearing), { delay:.16 });
      this.shot("thunder_far-5", .45*far, around(52, 12, 0, bearing), { delay:.9, rate:.8 });
    }
    if (low < .2 || metres > 2200) return;
    // The forest around the listener goes over away from the blast.
    if (trees > .1) {
      const wood = [["forest_break-5", -28, 13, .72, .75], ["forest_break-2", 64, 15, .66, 1.0], ["forest_break-1", -112, 17, .60, 1.55], ["forest_break-4", 158, 19, .60, 1.95]];
      // Seen from behind the carrier, the trees go over from the other side and later.
      const [way, thin, late] = back ? [-1, .62, .22] : [1, 1, 0];
      for (const [name, a, d, level, delay] of wood) this.shot(name, level*trees*thin, around(way*a, d, 4, bearing), { delay:delay+late, anchor:"peak" });
    }
    // Things that have a place of their own on the road.
    const fence = [-5.4, terrainH(-5.4, -36)+1, -36];
    const reach = p => Math.hypot(p[0]-position[0], p[1]-position[1], p[2]-position[2]);
    if (reach(fence) < 260) {
      const wood = back ? .5 : 1;
      if (!back) this.shot("planks_fly-4", .72, homestead, { delay:.30, anchor:"peak", rate:.82, ref:16 });
      this.shot("planks_fly-1", .80*wood, fence, { delay:.08, ref:14 });
      this.shot("planks_fly-2", .78*wood, [position[0]-2.5, position[1]+.6, position[2]+3], { delay:.5, anchor:"peak", ref:5 });
      this.shot("planks_fly-4", .60*wood, [fence[0]+9, fence[1], fence[2]+8], { delay:1.15, anchor:"peak", ref:14 });
    }
    if (carrier && reach(carrier) < 320) {
      this.shot("hull_thrown-4", back ? 1.05 : .80, carrier, { delay:back ? .55 : .9, anchor:"peak", rate:.85, ref:14 });
      this.shot("steel_groan-3", back ? .52 : .22, [carrier[0], carrier[1]+3, carrier[2]+4], { delay:back ? 1.5 : 2.4, anchor:1.6, rate:.8, ref:14 });
    }
    if (metres > 950) {
      // The snow wall closes over the camera and takes the high end with it.
      this.shot("snow_engulf-2", .80*low, around(0, 7, 1, bearing), { delay:.32, anchor:"peak" });
      const t = this.ctx.currentTime;
      this.muffle.frequency.setTargetAtTime(700, t+.42, .10);
      this.muffle.frequency.setTargetAtTime(20000, t+3.4, .9);
    }
  }

  remains(now, last, cutTo, { around, bearing }) {
    const age = now.p - this.since;
    const passed = at => age >= at && (cutTo ? age < at+.1 : last.p - this.since < at);
    if (now.home && passed(5.9)) {
      this.shot("steel_groan-3", .09, homestead, { group:"left", ref:10, rate:1.26, attack:.12, cutoff:2200 });
    }
    if (!now.home && passed(6)) this.shot("tree_falls-4", .55, around(-62, 24, -6, bearing), { group:"left", ref:14, cutoff:4200 });
    if (!now.home && passed(10.2)) this.shot("tree_falls-2", .42, around(95, 38, -8, bearing), { group:"left", ref:14, cutoff:3000 });
    if (this.score && passed(.6)) {
      // The only sound without a place.
      this.shot("lament-4", now.home ? .14 : .24, null, { group:"left", attack:2.5, rate:.94 });
      this.shot("lament-1", .17, null, { group:"left", attack:3, delay:1.1 });
    }
  }
}
