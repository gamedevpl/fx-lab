# Living Volcano: Forge in the Lava Lake

**Live:** https://gamedevpl.github.io/fx-lab/volcano/

"Forge in the Volcano": a huge cave, a rock island with a hooded smith and an anvil, and a lake of
lava. The lab stacks its layers in the order games learned them and ends with a five-act scene. Press `S` to split the screen
between a layer and the one before it.

| Step | Layer | What it adds |
| --- | --- | --- |
| 1 | 1996 Scroll | Two noise layers sliding at different speeds, multiplied, pushed through a palette. No lighting. |
| 2 | 2010 Flow map | A flow field (swirl around the island + curl noise) advects the noise in two phases half a cycle apart, cross-faded so stretching never accumulates. |
| 3 | Heat + crust | One temperature field drives an HDR blackbody ramp and Voronoi crust plates. Cracks widen where the lake is hot. |
| 4 | Lava lights | The lake is the only light: underlighting with AO, glossy reflections of the glow on wet basalt, hotter shoreline, burblers (gas domes that swell, pop and ring out). |
| 5 | Living lake | Analytic height fog lit from below, screen-space heat haze, parallax layers of embers, mip-pyramid bloom, ACES. |
| 6 | Wave sim | A 256×256 ping-pong simulation over 140×140 m (wave height, velocity, heat). Strikes spread as heavy rings, reflect off the island and walls, and reheat the crust they cross. The lake level can drop 4 m. |
| 7 | Falls + geysers | Seven lava streams from the ceiling and timed geyser bursts. Both are vertical, so each is shaded at the ray's closest approach to its axis: no meshes, no particles. They light the rock and feed strikes into the simulation. |
| 8 | The forging | A looping 47 s timeline in five acts: sleeping lake, command (geysers), offering (lake sinks, falls open), forging (six hammer blows), eruption and aftermath. |

World scale is 1 unit = 1 m: the cave is about 110 m across and 26 m high, the island 6 m tall, the smith 2 m.

## A hammer blow

Each blow (timeline or `H`) does four things at once:

1. Injects a ring of raised lava around the island shore into the simulation, so a wave leaves the island, hits the walls and comes back.
2. Queues a crown of five splashes just outside that ring.
3. Switches the cymatic mode: a standing-wave pattern `cos(k·r)·cos(m·θ)` tears the crust open along its nodal lines around the island, and the matching Chladni figure glows on the anvil face.
4. Kicks a short exposure flash.

## Controls

- **Click the lake** to strike it. In steps 3–5 this is an analytic heat pulse; from step 6 on it is a real wave in the simulation.
- **H** hammer blow, **G** geysers, **F** lava falls, **L** lake level, **T** temperature view.
- Drag to orbit, scroll to zoom, `S` for the A|B split.

## Files

- `index.js` — effect wrapper: uniforms, click-to-lake ray cast, two render passes.
- `shaders.js` — `SIM_FS` (lake simulation; rock texels reflect waves, so the SDF is shared with the scene),
  `SCENE_FS` (raymarched cave SDF + analytic lava plane, HDR, view distance in alpha)
  and `FINAL_FS` (haze, bloom, tone mapping).

## Notes

- Fully procedural: no textures, no meshes.
- Crust plates do not use the flow map. Cross-fading two Voronoi patterns ghosts the cracks, so the
  plates drift rigidly around the island while the melt between them is flow-mapped.
- Fine cracks fade out by pixel footprint (`fwidth`) before they alias at grazing angles.
- The wave displaces the analytic lava plane with three parallax refinements against the heightfield.
- The simulation needs a float render target; without one step 6 falls back to step 5 and blows make no waves.
- Console API on `window.FXLAB.volcano`: `addPulse(x, z, s)`, `hammerBlow()`, `eruptGeysers(n)`,
  `setFalls(on)`, `setLowered(on)`, `setForgeTime(t)` (jump the timeline), `setHeatView(on)`.

## Next

Sound, a proper droplet system for the splashes, OG image, a closer camera cut for the anvil.
