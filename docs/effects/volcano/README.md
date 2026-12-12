# Living Volcano: Forge in the Lava Lake

**Live:** https://gamedevpl.github.io/fx-lab/volcano/

A roughly 224 m wide subterranean volcanic cavern, a jagged black basalt ridge with an articulated smith with a heat guard and raised smoke lenses and forging anvil, and a boiling 3D lava sea — built up across **8 interactive layers in WebGPU or WebGL2** and culminating in a five-act forging sequence with procedural Web Audio and dynamic director camera cuts. Press `S` to drag a real-time A|B split between any layer and the one before it.

| Step | Layer | What it adds |
| --- | --- | --- |
| 1 | 1996 Scroll | Two scrolling noise layers pushed through a flat orange palette. No lighting. |
| 2 | 2010 Flow Map | Valve two-phase flow field swirling around the basalt ridge without stretch buildup. |
| 3 | Heat + Crust | Single temperature field driving a filmic HDR blackbody ramp and folded dark *pahoehoe* volcanic crust. |
| 4 | Lava Lights | The lava lake becomes the sole light source: fiery under-lighting, sharp backlit obsidian rim-light, glossy basalt specular, shore glow, and organic gas burblers. |
| 5 | Living Lake | Depth-limited world-space gas, six-direction smoke lighting, local heat refraction and HDR bloom. |
| 6 | Wave Sim | A 512² (WebGPU) or 384² (WebGL2) shallow-water height and face-discharge field drives crust transport, shoaling at the measured bank and local overhanging sheets. |
| 7 | Falls + Geysers | Two basalt fissures collect melt and release accelerating parcels in one instanced draw. Each lake contact drives a depression, splash and positional sound. Distant spray uses a bounded ballistic pool. |
| 8 | The Forging | Six strikes in a 47-second loop stir the lake and throw tongues toward the forge. Close cameras follow molten drops, Chladni patterns and cooling deposits. |

One world unit represents one metre. The outer wall is about 112 m from the centre and the anvil face is 7.12 m above the nominal lake. Eighteen broken basalt ridges in two groups at 41–53 m and 72–85 m frame the furnace gullies. The near water retains its original 140 radial subdivisions out to 66 m. Twelve coarser rings extend beneath the wall to 138 m. From 52 to 65 m the surface transitions to an analytic swell. The outer water is scenic. The 136 m simulation field covers the active basin and uses only the island, reefs and buttresses for its floor. The vault and pendant shelf are excluded from bathymetry.

The director samples an absolute camera track in `cinematography.js`. It tracks the first falling mass from the ceiling fissure through the splash, cuts to the glove before the heat reflex and skims the anvil during inspection. A continuous crane move carries the last strike through the eruption.

## Renderer selection

Serve `docs/` over localhost or HTTPS. [Living Volcano](https://gamedevpl.github.io/fx-lab/volcano/) tries WebGPU first. If the API, adapter or device is unavailable, initialization fails or the device is lost, the forge falls back to WebGL2. Inspect `FXLAB.volcano.getRendererInfo().fallbackReason` for details.

The control card highlights the active renderer. Selecting **WebGL2** or **WebGPU** reloads the scene with the same lesson, split and language, restarting the simulation and camera. Use `?renderer=webgl2` to skip WebGPU entirely or `?renderer=webgpu` to request it explicitly with the same fallback. An automatic fallback keeps the link portable. The stage divider compares adjacent lessons within the selected renderer.

The WebGPU route creates its own canvas and renders native mesh, shadow, HDR, volumetric, bloom and composite passes. It shares the forge asset, animation, contact records, event clock and Web Audio with WebGL2. A direct visit does not allocate a WebGL context. The two paths have different shader implementations.

| Stage | State and work |
| --- | --- |
| Lake | Two pairs of 512 × 512 RGBA16F fields hold surface displacement, face discharges, heat, advected crust, fracture and compression. On exposed stone, the crust channels hold solidified mass, mobile film and thermal energy. The update uses a fixed 1/60 s step and a symplectic face flux update. |
| Secondary splashes | Up to 16,384 parcels exchange momentum with a local 48 × 32 × 48 grid. The gather blends PIC velocities with FLIP increments from a density penalty. Returning parcels deposit energy or displace the surface on the next step. This is a reduced model without an incompressible pressure projection. |
| Forge and tongues | XPBD distance constraints operate on nine apron strips and active sheets, each with 25 nodes. Stretched sheets sample the surface near the root. The CPU still uses the 96 × 96 proxy for primary launch timing, the ordered contact queue, sound and heat reflexes. GPU secondary splashes do not send individual events to the CPU. |
| Air and light | A 64 × 32 × 64 volume transports horizontal wind, buoyancy and density. A 32 × 16 × 32 light grid gathers occluded sources and binned particle emission. Twenty depth-limited samples per half-resolution ray feed fog and heat distortion. Rays beyond 65 m of view depth use four additional samples for distant haze. Both gas and indirect lighting use approximations. |
| Drawing | A compute pass compacts surviving parcels, authored trajectories and embers into one indirect draw. Each 44-byte launch record shares one word between a material code and a 21-bit visual seed. The depth map, mesh passes, contact geometry and all postprocessing stay on the GPU. |

`FXLAB.volcano.getPerfStats()` reports per-render draw calls, dispatches by name, submissions, CPU buffer writes and resource sizes. `trianglesExcludingIndirect` omits two triangles per live indirect instance. `simulationFieldWriteBytes` counts output texels of the lake, crust and gas fields only. Allocation and field-write estimates exclude driver overhead. They do not measure total GPU bandwidth. One simulation tick and one forge render use seven dispatches. A 30-frame-per-second capture uses two ticks per frame and eleven dispatches.

### Reproducing the checks

Use a fresh output directory for each recorded take. The CLI launches a single headless Chrome and removes its profile on exit.

```sh
node --test tools/volcano-contact.test.mjs
node tools/volcano-capture.mjs "$OUTPUT" --checks-only
node tools/volcano-capture.mjs "$OUTPUT" --webgpu --checks-only
node tools/volcano-capture.mjs "$OUTPUT" --webgpu --loop --sound
```

The WebGPU checks verify all stages, split, resize, a manual pulse and reset, then follow all 2,820 ticks of the 47-second sequence. The harness independently counts API calls and checks for unwanted WebGL draws, uploads or readbacks. It reads state **after** selected frames to inspect numerical stability, hot and solid deposits, spray, cloth displacement and smoke. The loop option writes 1,410 JPEGs at 1280 × 720, a separate metrics report and, with `--sound`, a stereo WAV from the shared offline Web Audio replay.

## WebGL2 material and atmosphere

One GPU pass writes height and heat (RGBA16F), material displacement, fracture and compression (RGBA16F), and east/north discharge (RG16F). Two sets of 384² attachments occupy 5,898,240 bytes. Local vents exchange material with their surroundings. Face pressure and drag depend on both adjacent temperatures. Two superposed circulation fields shear the crust, and remelting relaxes the accumulated deformation. A surface dome, collapse and secondary spray use the same rupture clock as the sound. Impulses travel at a depth-dependent speed and solid faces block flux. The shader advects individual crust features and lifts compressed edges. A 96² CPU approximation of the same basin supplies incoming discharge and collision heights for the contact system. The browser uploads sparse events and bounded geometry records. It performs no runtime field readback.

A hammer strike sends a finite compression pulse from the anvil through the basalt. A 128 × 17 RG8 texture stores the shoreline and bank slope at each water level. On reaching the bank, the pulse pushes the adjacent 3.3 m of liquid outward. Beyond that strip, the lake solver carries the crest across submerged ridges and deeper channels. The bank normal steers the discharge. Exposed shoulders launch stronger swells and sheltered sections feed weaker wakes. Compression opens gaps between crust plates.

An oblique pressure front compresses and shears the rafts as it runs along the bank. Part of the discharge returns offshore. A supported tongue follows a profile sampled from actual basalt triangles, folds over its shoulder, sheds a bead and drains. Airborne clots follow ballistic arcs. The renderer intersects those arcs with the rock or iron before setting their cutoff time. Detached curtain beads inherit the film velocity and broad pieces use swept patch centroids. Each landing feeds a footprint, a moving flow head and, at an unsupported lip, a hanging neck.

Dry cells of the existing crust attachment retain frozen glass, mobile thickness and heat. Stamps arrive in batches of twelve. Mobile material drains downhill, thins, cools and freezes in place. Local geometry provides the raised splash and moving front in close-ups. The underlying coating survives recycling of those instances. The RGBA8 fallback retains the bounded contact geometry. Particle blocks whose last member expired are omitted from the instanced draw.

Each distant sheet uses eight adjoining quads from the spray pool. The base lags behind the rising lip. Openings grow around narrow strands at fixed material coordinates, adjacent strips separate, and two beads leave the lip with its local velocity. All ten instances share the existing spray draw and vertex format. The final eruption adds 24 thick cores and eight branching jets in the ceiling draw. When each neck closes the tip detaches into four ballistic parcels.

On the iron mesh, each deposit tracks the temperature of its surface and core. Thin runout freezes first. A narrow break in the skin exposes the hotter interior, then the cold bead catches light from the furnace as the camera moves. Fresh drops mix heat locally according to their incoming mass.

The promontory uses two 1024² packed maps from [Dark Rock 02 by Amal Kumar, Poly Haven (CC0)](https://polyhaven.com/a/dark_rock_02). RGB/A stores color and ambient occlusion. RG/B/A stores the normal slopes, displacement and roughness. The maps upload once and follow the two-metre scan scale. A 512² depth map of the animated smith, anvil and broken basalt ledge shadows the wall light on the shelf, the clothing and the iron. Ash collects on upper faces. A strike lifts it into a terrain-following wake, integrated at 16 positions on half-resolution rays crossing the island for up to 2.5 seconds.

The WebGL atmosphere integrates 20 samples per half-resolution pixel and four more on rays reaching past 78 m. Both renderers report the maximum extra work as `distantSampleUpperBound`. For 1.3 seconds after hammer contact, rays crossing the disturbed air above the billet integrate eight additional dust samples. Refraction takes three samples along the same depth-clipped segment. The pulse also carries nearby embers and ejects cooling scale. Terrain height attenuates incident light, lake heat lights the surrounding gas, and up to four spatially separated hot deposits feed local flames and illuminate nearby materials. The same source-to-receiver visibility function shades rock, metal, gas and smoke. It samples the resident terrain heightfield, tests the anvil slab, horn and base, and tests twelve capsules attached to the posed skeleton. A single 512-byte uniform block carries the pose, deposits, tongue, falling melt and independent near and far jets to these passes. Directional smoke atlases are generated once. On HDR targets the renderer accumulates particle colour weighted by optical depth, then resolves the layers against the opaque scene. The RGBA8 path uses direct alpha blending.

## Smith and anvil

The Blender source is reproducible with `blender -b -t 1 --factory-startup --python-exit-code 1 --python tools/build-forge.py -- /path/to/forge.blend`. The generator uses the repository’s Blender Studio CC0 Human Base Meshes for the face and eyes. It authors the raised smoke lenses, tied hair, segmented heat guard, work clothes, gloves, boots, hammer, tongs, iron table, horn, stump and hardware. The runtime reads one packed forge mesh. The smith and anvil each use one color draw and one depth draw when the pose changes. The two passes each receive 480 bytes of dual-quaternion skinning data for 15 bones. Shoulders, elbows, cuffs and garment panels blend two Blender vertex-group weights. The tools and workpiece follow rigid grips. The packed secondary weight uses the existing 36-byte runtime vertex.

Two-bone IK positions both hands and both feet. The tongs turn a 24 mm iron blank on the table. The hammer hangs at the smith’s side between blows. A shoulder-relative elbow target and wrist clearance keep the bend plane stable during the downswing and rebound. The grip limits handle rotation away from contact. The director and manual action share six swings with different shoulder arcs, weight transfers and recoveries. Each meets the changing top of the blank. Plastic flow reduces its thickness, spreading the tip along and across the tool while its underside remains at 7.122 m at impact. Shoulder and elbow springs have limited angular excursions. The tongs roll and draw the blank between blows. The hot end drives a moving reflection on the table and fills the gloves and face with warm light. Two damped axes steer the head toward the work and release it during a heat reflex. A lateral spring transfers weight to the loaded leg before the rib cage catches up. The jaw follows the intake, exertion and recovery with a damped delay. Brow, cheeks, lower lip and chin use masks in the bind pose. Springs drive balance, guarding, head recoil and a bracing step. Hot drop segments and deposits drive separate proximity and touch responses. The contacted glove darkens until recovery. The same reaction drives a squint, jaw movement and lag in the apron hem. The table flexes by up to 1.1 mm, with a damped travelling vibration in the ash. Heat refraction uses rising world-space columns above the hottest deposit, tongue and vent, gusts over the lake, and foreground depth rejection in the existing composite pass. Use `setHeatHaze(false)` for a matched-frame comparison.

The strongest two cooling deposits also feed localized filtered hiss. Each roof outlet keeps a short receding neck after separation and divides each released batch among up to three clots by volume. Smaller clots oscillate faster and spread laterally. The residual mass stays in the parent when fewer slots are free. Ceiling beads generate a damped impact voice at their actual landing. Large impacts also raise a crown of spray. WebGPU injects heat along each active section before the next gas transport step.

The five ElevenLabs SFX v3 clips in `sfx/` cover hammer, quench, breath, boot scuff and surge. The bank is 151,096 bytes and decodes once per audio context. The sound engine couples playback to the scene and limits overlapping voices. Web Audio also supplies the continuous cavern bed and fallback synthesis. Sound follows the player’s sound switch and browser audio unlock.

The smith uses dual-quaternion skinning for paired joint weights and spring-driven apron motion. The workpiece tracks core and skin heat in contact with the anvil.

The camera supplies position, right, up, forward and field of view to the local stereo listener. The hammer, breath, boot, hot deposits, individual falls, geysers and eruption use world-space emitters. Direction sets stereo pan. Distance and terrain between source and listener set gain and low-pass cutoff. The low cavern bed and surface sizzle provide diffuse ambience. Independent filtered returns from opposite banks rotate with the listener. Bubble sounds use the same integer cell seed and rupture phase as their visible ring, with frustum and terrain checks. During nearby impacts, hisses and movements, the midrange ambience briefly recedes along with the rumble. A reusable tail extends the recorded anvil's 1314 and 1556 Hz modes. The hammer feeds two world-positioned, filtered wall reflections at 43 and 87 ms. The mouth emitter follows the moving jaw. The breath fades before the sample’s room tail. It shares a stereo convolution return with the hammer, fed after distance and obstruction filtering. The offline capture checks the isolated breath return and preserves both output channels.

## Controls

- **Click the lake** to strike it and launch a wave + splash burst.
- **H** hammer blow · **G** erupt geysers · **F** toggle lava falls · **L** lower/raise lake level · **T** temperature & flow debug view.
- **Drag** to take over the camera at any time (overrides director cuts), **scroll** to zoom right onto the anvil, **R** to reset, **S** for A|B split comparison.

## Inspection

`window.FXLAB.volcano.getPerfStats()` reports draws (including simulation steps since the last render), submitted triangles and instances, dynamic buffer bytes, depth-copy pixels, mip chains, target sizes and volume samples. `getContactStats()` reports releases, landings, edge drips, runout segments, merges, returns to the lake and solid deposits. `getSmithState()` exposes the strike point, planted feet, flinches and glove contacts. `getAudioState()` reports decoded samples and play counts. `setForgeTime(t)` restores the forging events and contact history for a shot. A seek reconstructs recent GPU motion over a bounded six-second window.

Run the collision regression with `node --test tools/volcano-contact.test.mjs`. To capture four views, pass an output directory to `node tools/volcano-capture.mjs`. It serves the local checkout and uses one headless Chrome process with a disposable profile. Set `CHROME_BIN` to select the Chrome executable and `VOLCANO_REV` to capture a committed baseline. `--loop` also records the full forging cycle and verifies the eight stages, manual strike, heat view, seek and RGBA8 path. A separate GPU readback checks crust fracture at rest, after a strike, after transport and after reset. `--checks-only` skips recording images. Add `--sound` to a loop or checks run to mix the 47-second Web Audio track into `forge.wav` using the same fixed-step events.

The capture uses a fixed random seed and a 1/60 s simulation step. Its GL call counters describe the last update and draw in each sampled frame. The engine counters also include intervening simulation-only ticks. Two samples per camera replay the transparent geometry into a diagnostic buffer and count visible overlapping fragments. Diagnostic commands are excluded from the recorded draw totals.

Use `--motion` with FFmpeg and ffprobe on PATH for a 47-second 960×540 director recording, six fixed-camera clips and per-frame WebGL counters. The recorder encodes each clip in sequence, verifies the frame count and removes its scratch images.
