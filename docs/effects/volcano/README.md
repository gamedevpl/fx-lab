# Living Volcano: Forge in the Lava Lake

**Live:** https://gamedevpl.github.io/fx-lab/volcano/

A 110 m subterranean volcanic cavern, a jagged black basalt ridge with an articulated hooded smith and forging anvil, and a boiling 3D lava sea — built up across **8 progressive WebGL2 layers** and culminating in a five-act forging sequence with procedural Web Audio and dynamic director camera cuts. Press `S` to drag a real-time A|B split between any layer and the one before it.

| Step | Layer | What it adds |
| --- | --- | --- |
| 1 | 1996 Scroll | Two scrolling noise layers pushed through a flat orange palette. No lighting. |
| 2 | 2010 Flow Map | Valve two-phase flow field swirling around the basalt ridge without stretch buildup. |
| 3 | Heat + Crust | Single temperature field driving a filmic HDR blackbody ramp and folded dark *pahoehoe* volcanic crust. |
| 4 | Lava Lights | The lava lake becomes the sole light source: fiery under-lighting, sharp backlit obsidian rim-light, glossy basalt specular, shore glow, and organic gas burblers. |
| 5 | Living Lake | Depth-limited world-space gas, six-direction smoke lighting, local heat refraction and HDR bloom. |
| 6 | Wave Sim | A 384² damped height field with advected heat, reflection against a baked terrain-height map, a travelling crest and overhanging sheets. |
| 7 | Falls + Geysers | Seven folded lava curtains share an instanced draw. Distant spray uses a bounded ballistic pool. |
| 8 | The Forging | Six strikes in a 47-second loop stir the lake and throw tongues toward the forge. Close cameras follow molten drops, Chladni patterns and cooling deposits. |

One world unit represents one metre. The cavern radius is about 64 m and the anvil face is 7.12 m above the nominal lake.

## Material and atmosphere

The float simulation writes a second 384² RGBA16F attachment in the same draw. It transports material-coordinate offsets, fracture and compression with the surface current. The two crust targets occupy 2,359,296 bytes and write 147,456 texels per solver step. The RGBA8 path uses the analytic material coordinates.

A tongue grows from the moving lip. Its detached drops inherit the tip velocity. A return to the lake adds a heat and height impulse at the crossing and emits a small rebound. Segment tests hit the actual rock and anvil triangles. Hot material spreads along the surface, merges with nearby deposits, flows under gravity and may detach again at an edge. A bounded pool stores up to 96 deposits. Once full, it reuses the coldest entry. Cooler, thinner deposits lose their emission while retaining a raised silhouette.

The atmosphere integrates 20 samples per half-resolution pixel. Terrain height attenuates incident light, lake heat lights the surrounding gas, and the hottest deposit drives a local flame and refractive plume. Directional smoke atlases are generated once. On HDR targets the renderer accumulates particle colour weighted by optical depth, then resolves the layers against the opaque scene. The RGBA8 path uses direct alpha blending.

## Controls

- **Click the lake** to strike it and launch a wave + splash burst.
- **H** hammer blow · **G** erupt geysers · **F** toggle lava falls · **L** lower/raise lake level · **T** temperature & flow debug view.
- **Drag** to take over the camera at any time (overrides director cuts), **scroll** to zoom right onto the anvil, **R** to reset, **S** for A|B split comparison.

## Inspection

`window.FXLAB.volcano.getPerfStats()` reports draws (including simulation steps since the last render), submitted triangles and instances, dynamic buffer bytes, depth-copy pixels, mip chains, target sizes and volume samples. `getContactStats()` reports releases, landings, edge drips, runout segments, merges, returns to the lake and solid deposits. `setForgeTime(t)` restores the forging events and contact history for a shot. The GPU wave and crust fields start afresh on a seek.

Run the collision regression with `node --test tools/volcano-contact.test.mjs`. To capture four views, pass an output directory to `node tools/volcano-capture.mjs`. It serves the local checkout and uses one headless Chrome process with a disposable profile. Set `CHROME_BIN` to select the Chrome executable and `VOLCANO_REV` to capture a committed baseline. `--loop` also records the full forging cycle and verifies the eight stages, manual strike, heat view, seek and RGBA8 path. A separate GPU readback checks crust fracture at rest, after a strike, after transport and after reset. `--checks-only` skips recording.

The capture uses a fixed random seed and a 1/60 s simulation step. Its GL call counters describe the last update and draw in each sampled frame. The engine counters also include intervening simulation-only ticks. Two samples per camera replay the transparent geometry into a diagnostic buffer and count visible overlapping fragments. Diagnostic commands are excluded from the recorded draw totals.
