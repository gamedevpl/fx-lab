// The Second Sun scene under a different sun. Terrain, trees, wreckage and
// lens are shared. Light, sky, fire and the view above the clouds are new.
import { SliceRenderer } from "../scene/renderer.js";
import { getWorldState, HMAP_BOUNDS } from "../scene/scene.js";
import { WORLD, cabinImpact, clamp, mix, smoothstep } from "../scene/terrain.js";
import { trackSeconds } from "../scene/tracks.js";
import { carrierState, wreckState } from "./carrier.js";
import { FireVolumes } from "./fire.js";
import { deckOpening, brightness, cloudTop, fireballRadius, groundZero, shockRadius } from "./blast.js";
import { buildHouse, buildRuins } from "./farm.js";
import { debrisRadius } from "./runup.js";
import { hearths } from "./combustion.js";
import { roadHeat } from "../scene/thermal.js";
import { cuts } from "./edit.js";
import { fade, moment } from "./film.js";

const blend = (a, b, k) => a.map((v, i) => mix(v, b[i], k));

// Everything the fire shader needs at one instant.
// Long after the light: no shock, no ball, only the stem and a dull glow.
function afterState({ tau, home }) {
  return { above:false, tau, light: home ? .012 : .07, shock:0, ridge:0, ice:0, after:1, away:0, tear:820,
    ball:[groundZero[0], WORLD.CLOUD_DECK_Y + 500, groundZero[2], 1], snow:0,
    cloud:[3400, 1960, 9000, 2.5*Math.log1p(tau/7)], glow: home ? [.055, .40, .06] : [.19, .40, .12], hole:4000 };
}

export function fireState(now) {
  return now.after ? afterState(now) : burning(now);
}

function burning({ above, ridge, back, lit, tau }) {
  const r = fireballRadius(tau), shock = lit ? shockRadius(tau) : 0;
  const light = lit ? brightness(tau) : 0;
  const ring = smoothstep(6, 46, tau);
  const tube = mix(r, 1180 + 5.2*tau, smoothstep(9, 48, tau));
  const height = Math.max(groundZero[1], cloudTop(tau) - tube);
  return { above, tau, light, shock, ridge: ridge ? 1 : 0,
    ice: above ? 1 : 0, after: 0, away: back ? 1 : 0, tear: ridge ? .93*Math.sqrt(Math.max(0, shock**2 - 381**2)) : 0,
    ball: [groundZero[0], above ? height : groundZero[1], groundZero[2], r],
    snow: smoothstep(.036, .153, tau),
    cloud: [ring * (1150 + 15*tau), Math.max(1, tube), height, 2.5*Math.log1p(tau/7)],
    glow: [(lit ? 1 : 0) * clamp(1.04*Math.exp(-tau/17) + .04*(1-smoothstep(45, 90, tau)), 0, 1),
      smoothstep(6, 26, tau), smoothstep(1.2, 34, tau)],
    hole: above ? deckOpening(tau) : 5200 * (1 - Math.exp(-Math.max(0, shock-450) / 5200)) };
}

export class PerihelionRenderer extends SliceRenderer {
  constructor(gl, assets, quality = "film") {
    super(gl, assets, FireVolumes, quality);
    const ruins = buildRuins(this.polesWires.poles);
    this.ruins = ruins.mesh.upload(gl);
    this.house = buildHouse().mesh.upload(gl);
    this.hearths = hearths(ruins.smoke);
    this.wreck = wreckState();
    this.volumetrics.horizon = assets.heat.texture;
    this.setTime(0);
  }

  setTime(p) {
    this.film = p;
    this.now = moment(p);
    this.volumetrics.state = fireState(this.now);
    this.volumetrics.hearth = this.hearths(this.now);
  }

  sample(t) {
    const ws = getWorldState(t);
    const { now, volumetrics: { state } } = this;
    const { light, ball } = state;
    const r = ball[3];
    ws.blastCenter = [ball[0], ball[1] + r*.42, ball[2]];
    ws.waveRadius = state.shock;
    ws.cloudShadow = 0;
    ws.whiteCore = ws.underglow = 0;
    // Lens glare belongs to the first pulse. Later the wall itself is bright.
    ws.flash1 = now.lit ? smoothstep(0, .0008, now.tau) * Math.exp(-now.tau/.012) : 0;
    ws.flash2 = now.lit ? .05*smoothstep(.06, .22, now.tau) * (1-smoothstep(.23, .29, now.tau)) : 0;
    // From the ridge the whole ball is in view and needs no spark in its middle.
    if (now.ridge) { ws.flash1 *= 1-smoothstep(.012, .045, now.tau); ws.flash2 = 0; }
    const road = !now.ridge && !now.after && !now.before && !now.above;
    ws.drive=road ? now.carrier : -1;
    if(now.ridge && now.lit) ws.heat=[roadHeat(now.tau)[0], smoothstep(.008,.13,now.tau)*(1-smoothstep(.42,.93,now.tau))];
    if (road) {
      ws.heat = roadHeat(now.tau);
      ws.fireSurface = ball;
      state.debris = ws.debris = debrisRadius(r,state.shock);
      state.heat = ws.heat;
      // The glare of the initial point yields to the resolved disc.
      ws.flash1 *= 1-smoothstep(.008,.035,now.tau);
      ws.flash2 = 0;
    }
    ws.fireballGlow = .9*light;

    const sun = smoothstep(.004, .10, light);
    const moon = [-.58,.63,-.43], moonLength = Math.hypot(...moon);
    const to = [ws.blastCenter[0]+4, Math.max(44, ws.blastCenter[1]-20), ws.blastCenter[2]+28];
    const length = Math.hypot(...to);
    const dir = blend(moon.map(v => v/moonLength), to.map(v => v/length), sun);
    ws.keyDir = dir.map(v => v/Math.hypot(...dir));
    ws.disc = [sun, 5 + .38*r];
    const first = Math.exp(-now.tau/.02);
    const warm = blend([1,.74,.51], [1,.93,.82], smoothstep(.2, .95, light));
    const tint = blend(warm, [.95,.985,1.06], now.lit ? first : 0);
    ws.keyColor = blend([.34,.49,.79], tint.map(v => v*(1.6 + 26*light)), sun);
    // Snow below and cloud above trap the light, so shadows fill from all sides.
    const bounce = mix(.17,.37,smoothstep(.29,.64,now.tau))*light;
    ws.ambientSky = blend([.098,.143,.234], [.10,.145,.215], sun).map((v,i) => v + bounce*[.47,.36,.25][i]);
    if (now.back) {
      // Everything in view faces the fire: hard light, long shadows, little fill.
      const glare = smoothstep(.009,.051,now.tau)*sun;
      ws.keyColor = ws.keyColor.map((v,i) => v*mix(1,1.75,sun)*mix(1,[.98,1.02,1.10][i],glare));
      ws.ambientSky = ws.ambientSky.map(v => v*mix(1, .42, sun));
    }
    ws.ambientGround = [.009,.016,.034].map((v,i) => v + bounce*[.20,.13,.07][i]);
    ws.burnt = now.home ? 1 : 0;
    ws.panes = now.before || (road && !now.lit) ? 1 : 0;
    if (now.home) {
      // Grey daylight cannot reach the ground. A dull glow behind the dust
      // comes in low from the valley and draws every edge.
      const low = [.42,.30,-1], l = Math.hypot(...low);
      ws.keyDir = low.map(v => v/l); ws.disc = [0, 5];
      ws.keyColor = [1.01,1.07,1.13]; ws.ambientSky = [.119,.158,.219]; ws.ambientGround = [.015,.014,.017];
      ws.fireballGlow = .02;
    }
    // The eye gives up just before the cut.
    const end = cuts[0].length;
    const lost = road && !now.back ? 1 + 7*smoothstep(end-.55, end-.05, this.film)**2 : 1;
    // The lens was set for moonlight and needs a moment to close.
    const burn = now.back && now.since > 0 ? 1 + 9*Math.exp(-now.since/.32) + 1.3*Math.exp(-now.since/1.6) : 1;
    ws.exposure = (now.home ? 2.25 : now.before ? .58 : 1) * burn * 1.55 / (1 + (now.ridge ? 3.75 : 1.28)*light) * lost * fade(this.film)**2;
    const apcState = now.home ? this.wreck : carrierState(now.carrier, now.tau);
    state.carrier = apcState;
    return { ws, apcState };
  }

  renderFilm(cam, p, edges = null) {
    this.setTime(p);
    if (this.now.above) return this.renderAbove(cam);
    // Tyre marks store the carrier's clock. Convert it to the scene clock.
    // Before the first shot nobody has driven here yet.
    this.trackSpan = this.now.before ? 1e6 : trackSeconds * this.now.scene / Math.max(.1, this.now.carrier);
    // Ground-level particles are composited after the volumetric veil.
    // From the ridge they would show through the entire dust column.
    const layers = this.now.ridge ? { ...edges, particles: 1 } : edges;
    return this.render(cam, this.now.scene, layers);
  }

  _bindCommonPbrUniforms(prog, ...args) {
    super._bindCommonPbrUniforms(prog, ...args);
    const gl = this.gl;
    gl.uniform1f(gl.getUniformLocation(prog,"uReverse"),this.now.back ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(prog,"uDebrisRadius"),this.volumetrics.state.debris ?? 0);
    gl.uniform4fv(gl.getUniformLocation(prog,"uHearth[0]"), this.volumetrics.hearth);
  }

  // The house and its ruins have geometry of their own. At the blow the beams of
  // Second Sun fly out from under its roof, on the paths baked for them.
  _drawSceneMeshes(prog, isShadow, t, apcState, wireInfo) {
    const { gl, now } = this, own = now.home ? this.ruins : this.house, broken = !now.home && now.scene > cabinImpact;
    this.withoutCabin = !broken; this.ownHouse = true;
    if (!now.home) super._drawSceneMeshes(prog, isShadow, t, apcState, wireInfo);
    else this._drawCarrier(prog, apcState);
    this._bindTreeGround(prog);
    gl.uniform1i(gl.getUniformLocation(prog, "uMode"), broken ? 5 : 0);
    if (!isShadow) gl.uniform1f(gl.getUniformLocation(prog, "uShatter"), broken ? now.scene-cabinImpact : 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "uModel"), false, this.identityMat);
    gl.bindVertexArray(own.vao);
    gl.drawElements(gl.TRIANGLES, own.count, gl.UNSIGNED_INT, 0);
  }

  renderAbove(cam) {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrFbo);
    gl.viewport(0, 0, this.fullW, this.fullH);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // Expose for the fire, as the test films did. The world goes dark around it
    // and comes back when the crown has cooled.
    const { light, glow } = this.volumetrics.state;
    const key = this.now.lit ? Math.max(light, 1.05*glow[0]) : 0;
    // Film set for moonlight burns out first, then the lens closes.
    const { since } = this.now;
    const open = since > 0 ? 1 + 16*Math.exp(-since/.28) + 2.4*Math.exp(-since/1.3) : 1;
    // The post pass reads this clock for effects near the road only.
    const ws = { ...getWorldState(0), t: this.film, flash1: 0, flash2: 0, waveRadius: 0,
      exposure: 1.9 / (1 + 5.2*key) * open * fade(this.film)**2 };
    this.volumetrics.renderSky(cam, ws);
    this.volumetrics.renderVolumetrics(cam, ws, null, this.hdrDepthTex, this.terrainHeight.tex, HMAP_BOUNDS, null,
      this.terrain.valley.tex, 0, this.hdrColorOnlyFbo, this.fullW, this.fullH, this.flags.quality);
    this.post.render(this.hdrColorTex, ws, true, 1e6, this.hdrDepthTex, cam, this.assets.heat.texture);
    return { ws, apcState: null };
  }
}
