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
const blend = (a, b, k) => a.map((v, i) => mix(v, b[i], k));

// Everything the fire shader needs at one instant.
// Continuous physical evolution from initial flash to rising mushroom cloud across 0..60 s.
export function fireState(now) {
  const { above, ridge = 0, lit, tau, after } = now;
  const r = fireballRadius(tau), shock = lit ? shockRadius(tau) : 0;
  const light = lit ? brightness(tau) : 0;
  const ring = smoothstep(4.8, 36, tau);
  const tube = mix(r, 1180 + 5.2*tau, smoothstep(9, 48, tau));
  const height = Math.max(groundZero[1], cloudTop(tau) - tube);
  const hole = deckOpening(tau);
  const ballY = above ? height : mix(groundZero[1], height, smoothstep(4.2, 7.5, tau));
  const shockTear = .93*Math.sqrt(Math.max(0, shock**2 - 381**2));
  return { above, tau, light, shock, ridge,
    ice: above ? 1 : 0, after: after ? 1 : 0,
    behind: above ? 0 : 1 - smoothstep(1.8, 3.8, tau),
    tear: above ? 0 : Math.max(shockTear, hole * smoothstep(.8, 2.5, tau)),
    ball: [groundZero[0], ballY, groundZero[2], r],
    snow: smoothstep(.036, .153, tau) * (1 - smoothstep(2.6, 7.2, tau)),
    cloud: [ring * (1150 + 15*tau), Math.max(1, tube), height, 2.5*Math.log1p(tau/7)],
    glow: [(lit ? 1 : 0) * clamp(1.04*Math.exp(-tau/17) + .04*(1-smoothstep(45, 90, tau)), 0, 1),
      smoothstep(4.2, 22, tau), smoothstep(1.2, 34, tau)],
    hole: above ? hole : Math.max(hole, 5200 * (1 - Math.exp(-Math.max(0, shock-450) / 5200)) * (1 - smoothstep(2.5, 6, tau))) };
}

export class PerihelionRenderer extends SliceRenderer {
  constructor(gl, assets, quality = "medium") {
    super(gl, assets, FireVolumes, quality);
    const ruins = buildRuins(this.polesWires.poles);
    this.ruins = ruins.mesh.upload(gl);
    this.house = buildHouse().mesh.upload(gl);
    this.hearths = hearths(ruins.smoke);
    this.wreck = wreckState();
    this.volumetrics.horizon = assets.heat.texture;
    this.setTime({ tau:0, lit:false, scene:0, house:0, carrier:0, ridge:0 });
  }

  // The house keeps its own clock, whatever the camera does.
  _uploadBulletPoses(t, apcState) { super._uploadBulletPoses(t, apcState, this.now.house); }

  setTime(now) {
    this.now = now;
    this.volumetrics.state = fireState(this.now);
    this.volumetrics.hearth = this.hearths(this.now);
  }

  sample(t) {
    const ws = getWorldState(t);
    const { now, volumetrics: { state } } = this;
    const { light, ball, cloud } = state;
    const r = ball[3];
    ws.blastCenter = [ball[0], Math.max(ball[1] + r*.42, cloud[2]), ball[2]];
    ws.waveRadius = state.shock;
    ws.cloudShadow = 0;
    ws.whiteCore = ws.underglow = 0;
    // Lens glare belongs to the first pulse. Later the wall itself is bright.
    ws.flash1 = now.lit ? smoothstep(0, .0008, now.tau) * Math.exp(-now.tau/.012) : 0;
    ws.flash2 = now.lit ? .05*smoothstep(.06, .22, now.tau) * (1-smoothstep(.23, .29, now.tau)) : 0;
    const road = !now.after && !now.above, ridge = now.ridge ?? 0;
    ws.drive=road ? now.carrier : -1;
    if (road) {
      // Whole slopes steam and melt throughout the entire thermal pulse until the shock arrives.
      const [wet, glow] = roadHeat(now.tau);
      const slopes = now.lit ? smoothstep(.008,.12,now.tau)*(1-smoothstep(1.35,2.65,now.tau)) : 0;
      ws.heat = [wet, mix(glow, slopes, ridge)];
      ws.fireSurface = ball;
      state.debris = ws.debris = debrisRadius(r,state.shock);
      state.heat = ws.heat;
      // The glare of the initial point yields to the resolved disc.
      ws.flash1 *= 1-smoothstep(mix(.008,.012,ridge),mix(.035,.045,ridge),now.tau);
      ws.flash2 = 0;
    }
    ws.fireballGlow = Math.max(.9*light, .92*state.glow[0]);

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
    ws.ambientGround = [.009,.016,.034].map((v,i) => v + bounce*[.20,.13,.07][i]);
    ws.burnt = now.home ? 1 : 0;
    ws.panes = (road && !now.lit) ? 1 : 0;
    const coolDown = now.home ? smoothstep(14, 48, now.tau) : 0;
    if (coolDown > 0) {
      // As the mushroom cap rises and cools, valley lighting transitions smoothly from
      // warm overhead glow into moody polar-twilight aftermath without losing fire bounce early.
      const low = [.42,.30,-1], l = Math.hypot(...low);
      const coolDir = low.map(v => v/l);
      ws.keyDir = blend(ws.keyDir, coolDir, coolDown);
      const kl = Math.hypot(...ws.keyDir) || 1;
      ws.keyDir = ws.keyDir.map(v => v/kl);
      ws.disc = [mix(ws.disc[0], 0, coolDown), mix(ws.disc[1], 5, coolDown)];
      ws.keyColor = blend(ws.keyColor, [1.01,1.07,1.13], coolDown);
      ws.ambientSky = blend(ws.ambientSky, [.119,.158,.219], coolDown);
      ws.ambientGround = blend(ws.ambientGround, [.015,.014,.017], coolDown);
      ws.fireballGlow = mix(ws.fireballGlow, .04, smoothstep(26, 56, now.tau));
    }
    // The lens was set for moonlight and needs a moment to close.
    // Land lit from behind the viewer gets the longer exposure, pixel by pixel.
    ws.burn = road && now.since > 0 ? 1 + 9*Math.exp(-now.since/.32) + 1.3*Math.exp(-now.since/1.6) : 1;
    ws.burn = ws.burn**(1-ridge);
    const exposure = mix(1, 2.15, coolDown) * 1.55 / (1 + mix(1.28, 3.75, ridge)*light);
    const haze = (1 - ridge) * smoothstep(1,3.2,now.tau)*(1-smoothstep(3.8,8,now.tau));
    ws.exposure = mix(exposure, 1, haze);
    ws.burn = mix(ws.burn, 1, haze);
    const apcState = now.home ? this.wreck : carrierState(now.carrier, now.tau);
    state.carrier = apcState;
    return { ws, apcState };
  }

  renderScene(cam, now, edges = null) {
    this.setTime(now);
    if (now.above) {
      this.volumetrics.state.smokeEdge = edges?.smoke ?? 0;
      return this.renderAbove(cam);
    }
    // Tyre marks store the carrier's clock. Convert it to the scene clock.
    this.trackSpan = trackSeconds * this.now.scene / Math.max(.1, this.now.carrier);
    // Ground-level particles are composited after the volumetric veil. From afar
    // they would show through the entire dust column, so they fade on the way.
    this.particles.level = 1-smoothstep(.1, .8, this.now.ridge);
    const layers = this.particles.level > 0 ? edges : { ...edges, particles: 1 };
    return this.render(cam, this.now.scene, layers);
  }

  _bindCommonPbrUniforms(prog, ...args) {
    super._bindCommonPbrUniforms(prog, ...args);
    const gl = this.gl;
    gl.uniform1f(gl.getUniformLocation(prog,"uBehind"),this.now.after ? 0 : 1-this.now.ridge);
    gl.uniform1f(gl.getUniformLocation(prog,"uDebrisRadius"),this.volumetrics.state.debris ?? 0);
    gl.uniform4fv(gl.getUniformLocation(prog,"uHearth[0]"), this.volumetrics.hearth);
  }

  // The house and its ruins have geometry of their own. At the blow the beams of
  // Second Sun fly out from under its roof, on the paths baked for them.
  _drawSceneMeshes(prog, isShadow, t, apcState, wireInfo) {
    const { gl, now } = this, own = now.home ? this.ruins : this.house, broken = !now.home && now.house > cabinImpact;
    this.withoutCabin = !broken; this.ownHouse = true;
    if (!now.home) super._drawSceneMeshes(prog, isShadow, t, apcState, wireInfo);
    else this._drawCarrier(prog, apcState);
    this._bindTreeGround(prog);
    gl.uniform1i(gl.getUniformLocation(prog, "uMode"), broken ? 5 : 0);
    if (!isShadow) gl.uniform1f(gl.getUniformLocation(prog, "uShatter"), broken ? now.house-cabinImpact : 0);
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
    const ws = { ...getWorldState(0), t: this.now.tau, flash1: 0, flash2: 0, waveRadius: 0,
      exposure: 1.9 / (1 + 5.2*key) * open };
    this.volumetrics.renderSky(cam, ws);
    this.volumetrics.renderVolumetrics(cam, ws, null, this.hdrDepthTex, this.terrainHeight.tex, HMAP_BOUNDS, null,
      this.terrain.valley.tex, 0, this.hdrColorOnlyFbo, this.fullW, this.fullH, this.flags.quality);
    this.post.render(this.hdrColorTex, ws, true, 1e6, this.hdrDepthTex, cam, this.assets.heat.texture);
    return { ws, apcState: null };
  }
}
