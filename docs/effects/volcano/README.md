# Living Volcano: Forge in the Lava Lake

**Live:** https://gamedevpl.github.io/fx-lab/volcano/

A 110 m subterranean volcanic cavern, a jagged black basalt ridge with an articulated hooded smith and forging anvil, and a boiling 3D lava sea — built up across **8 progressive WebGL2 layers** and culminating in a five-act forging sequence with procedural Web Audio and dynamic director camera cuts. Press `S` to drag a real-time A|B split between any layer and the one before it.

| Step | Layer | What it adds |
| --- | --- | --- |
| 1 | 1996 Scroll | Two scrolling noise layers pushed through a flat orange palette. No lighting. |
| 2 | 2010 Flow Map | Valve two-phase flow field swirling around the basalt ridge without stretch buildup. |
| 3 | Heat + Crust | Single temperature field driving a filmic HDR blackbody ramp and folded dark *pahoehoe* volcanic crust. |
| 4 | Lava Lights | The lava lake becomes the sole light source: fiery under-lighting, sharp backlit obsidian rim-light, glossy basalt specular, shore glow, and organic gas burblers. |
| 5 | Living Lake | Volcanic height fog, depth-faded soft-particle billowing smoke plumes, rising embers, screen-space heat shimmer, 4-level mip-pyramid HDR bloom, and ACES tonemapping. |
| 6 | Wave Sim | A **384×384 RGBA16F** ping-pong wave, heat & foaming-crest simulation that physically displaces the 3D radial lava sea mesh and bounces off the basalt ridge and cavern walls. Lake level can drain by 4 m (`L`). |
| 7 | Falls + Geysers | Seven volumetric 3D undulating ceiling lava falls + **5,400 GPU-instanced velocity-aligned fluid ballistic splashes** (torn molten sheets and cooling dark magma droplets arcing under gravity). |
| 8 | The Forging | A 47-second five-act choreography with procedural Web Audio: sleeping lake, geyser command, draining cave & lava falls, six hammer blows alternating between tight **Chladni volcanic-ash & molten-gold anvil close-ups** and wide backlit 3D shockwave shots, colossal magma-wall eruption, and cooling aftermath. |

World scale is `1 unit = 1 m`: cavern radius ~64 m, basalt ridge plateau 6.2 m tall, smith ~2.0 m. Runs at **2.6–3.9 ms** (250–380+ FPS on Apple M4 Metal at 1280×720, 8 draw calls, zero external dependencies or textures).

## Hammer blow (`H` or Act IV)

Each blow triggers five synchronized systems:

1. **3D Shockwave Ring:** injects a raised molten wave crest around the basalt ridge into the 384×384 simulation, sending a physical 3D wave across the lake.
2. **Ballistic Splash Crown & Geysers:** launches hundreds of torn fluid magma sheets and cooling liquid droplets skyward around the shore, followed by trailing geyser fountains.
3. **Chladni Cymatics:** switches the acoustic standing-wave mode (`concentric rings → 6-petal rosette → radial sunburst`) rippling both the lake crust and the granular black volcanic ash + vibrating molten-gold beads on the anvil face.
4. **Anvil Sparks & Camera Shake:** sprays incandescent forging sparks off the anvil with subtle impact recoil.
5. **Procedural Web Audio:** synthesizes an inharmonic forged-iron clang, shimmering cymatic harmonic resonance, and tectonic sub-bass shockwave.

## Controls

- **Click the lake** to strike it and launch a wave + splash burst.
- **H** hammer blow · **G** erupt geysers · **F** toggle lava falls · **L** lower/raise lake level · **T** temperature & flow debug view.
- **Drag** to take over the camera at any time (overrides director cuts), **scroll** to zoom right onto the anvil, **R** to reset, **S** for A|B split comparison.

## Files

- `index.js` — WebGL2 3D renderer, 384² ping-pong simulation, 5,400-instance ballistic splash ring buffer, five-act timeline, and director camera choreography.
- `mesh.js` — procedural 3D geometry builders: concentrated radial lava sea grid, jagged black basalt promontory & reefs, sculpted forging anvil, articulated hooded smith + hammer, volumetric lava fall tubes.
- `shaders.js` — 9 GLSL ES 3.00 passes (`SIM`, `SKY_BG`, `LAVA`, `ROCK`, `ANVIL`, `FALL`, `SPLASH`, `SMOKE` with depth-copy soft fade, `POST` mip-pyramid bloom & ACES).
- `audio.js` — zero-asset procedural Web Audio volcanic soundscape (cavern rumble, bubbling sizzle, roaring lava falls, metallic anvil strikes + cymatic ring, geyser bursts, eruption).

## Console API

Exposed on `window.FXLAB.volcano`:
`addPulse(x, z, strength)`, `hammerBlow(power)`, `eruptGeysers(count, rMin, rMax, power)`, `setFalls(on)`, `setLowered(on)`, `setHeatView(on)`, `setDirectorCut(on)`, `setForgeTime(t)`, `getTime()`, `getLevel()`, `getForgeTime()`, `getPerfStats()`.
