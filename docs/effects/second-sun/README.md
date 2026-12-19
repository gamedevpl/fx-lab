# Second Sun

[**Play the 24-second cut**](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film) · [**Stand on the road**](https://gamedevpl.github.io/fx-lab/second-sun/) · [**Start paused above the valley**](https://gamedevpl.github.io/fx-lab/second-sun/?cam=overlook&t=5.87&paused=1) · [FX Lab](../../../README.md)

A flash lights the cabin windows. The carrier keeps rolling. Vapour rises from the snow while the trees are still standing. Then the front hits the roof.

**The opening contains a bright flash.** To start after it, open a still below. Ground, Valley and Film loop. Orbit and Free hold the last frame for inspection. Press **Space** to play again. Each one takes you into the live WebGL2 scene with playback paused. Drag to move the camera off its mark, then press **Space** to let time run again.

[![A column of smoke rises through a spreading bank of dust in a snowbound valley. Open this shot in the renderer.](../../og-second-sun.jpg)](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=13.22&paused=1)

## Step inside the cut

| [On the road](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=4.39&paused=1) | [Across the valley](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=5.87&paused=1) |
| --- | --- |
| [![Carrier between the cabin and the pines](../../../media/second-sun/road.jpg)](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=4.39&paused=1) | [![A snow front sweeps across the forest below the fireball](../../../media/second-sun/valley.jpg)](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=5.87&paused=1) |
| **4.39 s** · Follow the tread marks back from the rear wheels. Scrub backwards to erase them in the order they were made. | **5.87 s** · Look for the gap between the fast powder front and the much slower dust at the foot of the column. |
| [![Roof coming apart beside the carrier](../../../media/second-sun/cabin.jpg)](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=8.30&paused=1) | [![The road seen through falling trees and airborne wreckage](../../../media/second-sun/impact.jpg)](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=9.39&paused=1) |
| **8.30 s** · Set **0.25×** and watch the rafters separate. Press **2** to see how far the front has travelled. | **9.39 s** · Switch back to **3**. Watch the tree on the right cross the road and kick up snow when it lands. |

The scrubber and links show **scene time**. Ground and Overlook play 22.5 seconds at normal speed. Film begins at 2.69 s on that clock. Seven shots stretch the action to 24 seconds.

| Film time | What changes |
| --- | --- |
| 0.11 s | The flash lights the valley. You can still hear the engine and the creaking eaves. |
| 1.10 s | The camera cuts to the valley as condensation starts to obscure the fireball. The crown emerges through the top. |
| 6.235 s | The front hits the cabin. The roof tears open and the sound reaches the road. |
| 7.45 s | The camera drops to the road as the spruce breaks. |
| 10.55 s | From above, watch the crown roll over while dust climbs into the column. |
| 17.35 s | Back among the trees, the camera settles into the opening position. Compare the fence, windows and track marks across the loop. |

[![Embers glow among fallen branches beside the tracks in the wet snow. Open the last shot at 21.40 seconds of scene time.](../../../media/second-sun/aftermath.jpg)](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=21.4&paused=1)

## Six layers in FX Lab

Use the tabs below the scene. **Compare** pauses on a shot that shows the selected layer and enables the draggable split. **Play film** on the last tab starts the seven-shot edit. You can also pause anywhere and change layers without moving the camera.

| Open a comparison | Left | Right |
| --- | --- | --- |
| [1 · Shadows](https://gamedevpl.github.io/fx-lab/second-sun/?step=1&split=1&t=1.65&paused=1) | Base lighting | Filtered shadows on the road and moving ridge shadows in the valley |
| [2 · Plume](https://gamedevpl.github.io/fx-lab/second-sun/?step=2&split=1&cam=film&t=13.22&paused=1) | Lit valley | Ray-marched smoke and heat |
| [3 · Snow front](https://gamedevpl.github.io/fx-lab/second-sun/?step=3&split=1&cam=film&t=5.15&paused=1) | Plume | Expanding wall of powder and condensation |
| [4 · Particles](https://gamedevpl.github.io/fx-lab/second-sun/?step=4&split=1&cam=film&t=8.30&paused=1) | Rigid fragments and snow front | Snow, glass, sparks and splinters |
| [5 · Lens](https://gamedevpl.github.io/fx-lab/second-sun/?step=5&split=1&cam=film&t=3.25&paused=1) | Fixed exposure | Bloom, lens effects, auto exposure and AgX |
| [6 · Second Sun](https://gamedevpl.github.io/fx-lab/second-sun/?split=1&cam=film&t=5.87&paused=1) | Base scene | All layers |

[The lesson](lesson.js) sets the threshold for each pass. [The player](index.js) feeds both sides the same camera and simulation time. The comparison uses one render of the scene. Try [a paused orbit at 13 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=orbit&t=13&paused=1) and switch sides to see the backlit rim. **Copy link** saves the selected layer, split, camera and, when paused, the exact scene time.

## Controls

| Input | What it does |
| --- | --- |
| **←** / **→** | Previous / next layer |
| **S** / **E** | Toggle split / open the catalog. In free flight, use the on-screen buttons for these actions. |
| **V** | Cycle through the views in the upper-right camera bar. It stays visible with the info card collapsed. |
| **1** / **2** / **3** | Ground, Valley or Film at the current scene time |
| **4** | Orbit the rising cloud. Drag to turn, scroll or pinch to zoom. Pick Front, West, Rear or East to jump around the same frozen moment. |
| **5** / **F** | Enter free flight from this shot / aim at the plume. From inside the cloud, **F** takes you out to Orbit. |
| **Space** / **R** | Pause or resume / replay from the current camera. Free keeps its position, direction and field of view. Orbit keeps the chosen angle and radius and follows the rising cloud. Press **1** to return to Ground. |
| **Drag**, **W A S D**, **Q E** | Look around, move, descend or climb in Free. Right-drag to pan. Scroll to fly forward or back. Hold **Shift** for a speed boost. On touchscreens, slide two fingers to pan and pinch to move. |
| **Jump to → Embers** | Inspect the fallen branches at 21.40 s. Choose Film to see the original camera position. |
| **Time-Lens** | Give the flash and impact more room on the scrubber for fine adjustments |
| **I** | Inspect timings and switch shadows, volumes, particles, exposure or high-quality sampling on and off |
| **M** or **Audio** | Unlock or toggle spatial sound in the shared player |
| **H** | Hide or restore the controls |

For a clean view, open [Film without controls](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&hud=0). To share a paused moment, use `?cam=film&t=8.30&paused=1`. The `t` value is always scene time in seconds. Add `&perf=1` to open the inspector or `&scale=0.75` to lower the render resolution.

## Watch the light move

The times below use the scene clock. The shots draw on the changing silhouettes and exposure in 13 archival clips. Every frame here is rendered in WebGL2.

| Pause here | What to watch |
| --- | --- |
| [4.90 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=4.90&paused=1) | The fireball breaks through a brief veil of condensation. Step forward to 5.5 s to watch the edges fray. A separate broken line of powder moves through the trees. |
| [6.85 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=6.85&paused=1) | Follow the fast snow front through the trees. The darker dust underneath the column stays behind and rolls out in uneven lobes. |
| [7.10 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=7.1&paused=1) | Watch the glow recede into pockets under the cap, then follow the moving contour against the cloud deck. |
| [8.40 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=8.4&paused=1) | The trunk on the right bends. The lower branches shed snow before the leader, then the crown lands across the road. |
| [13.22 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=13.22&paused=1) | Dust follows the valley floor. Near the centre it curls into the stem. Look for pockets of smoke on the forested slopes. |
| [18.35 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=18.35&paused=1) | Follow the line of the fallen spruce from the burning bank toward the road. Watch the light move over the branches as new pockets catch. |
| [21.40 s](https://gamedevpl.github.io/fx-lab/second-sun/?cam=film&t=21.4&paused=1) | The tyre marks cross patches of wet snow and exposed dirt. Turn toward the burning branches on the right and listen for the crackle. |

## How the shot works

This is an art-directed VFX study. The timeline, light and damage are choreographed for the shot. The browser renders the scene from geometry, volume data and animation tracks, so the camera stays independent of playback.

| Try this | Where to look in the code |
| --- | --- |
| Pause on the crown and drag sideways. The glowing pockets stay inside the smoke. | [Volume bake](tools/bake_brickmap.py) and [motion](src/plume-motion.js) · 20 sparse 80³ volumes store density and heat. Four neighbouring samples are aligned to the moving crown before a cubic B-spline blends them. This keeps the rising edge from stepping between frames. |
| From Overlook, follow the white arc past the darker billows. | [Volume shader](src/volumetric.js) · The Wilson cloud expands behind the front. Its warm inner rim and cool outer folds share the smoke ray and its depth history, so the rising column can hide the far side as the camera moves. The snow front follows the terrain independently. Splitting the ray near its closest approach to the axis keeps both sides of the arc visible at grazing angles. |
| Compare the flash behind the trees with the view from above. | [Post-processing](src/post.js) · Depth masks the projected glare. The lens recovers separately from the glow under the cap and the light reflected from the snow. |
| Watch the snow behind the carrier between 3.5 and 6 s. | [Thermal visibility](src/thermal.js) · Four directional sweeps across proxy shapes for the roofs, trees and carrier leave a fixed print. Exposed snow gets darker and glossier. Vapour and refraction fade before the debris settles. |
| Rewind across the impact. Watch where the tracks turn into a skid. | [Tracks](src/tracks.js) · Eight wheel paths write pressure and first-contact time into a road texture. The tread affects shading and surface normals. The carrier mesh comes from [Winter Front](../winter/README.md). |
| Freeze the cabin halfway through its collapse and fly around it. | [Asset bake](tools/build_scene_assets.py), [scene](src/scene.js) and [particles](src/particles.js) · [Planks and glass](src/fracture.js) follow the original 60 Hz Bullet bodies with procedural break-up. [Woodland](src/woodland.js) adds hanging sprays, tapered stems and bevelled rails. The lower trunk stays stiff as the leader bends. Branch tips lag the trunk, then compress on contact. [Contacts](src/contacts.js) tracks 203 pieces of roof and fence plus 510 detached limbs and sprays at 40 Hz. Each limb inherits the position and velocity of the bending stem at release. Each uses two contact spheres joined by a distance constraint. They collide with one another, the ground and simplified boxes for the buildings and carrier. They cannot push the baked bodies back. Each snapped cable recoils in two sections, with fixed ends at the insulators and a bounce at ground contact. |
| Check the fallen crowns in the last road shot. | [Snow](src/snow.js) stores compression and lip height with separate arrival times. The terrain mesh moves under the front and keeps the marks of the contacts. Surface normals carry the fine edges. |
| Hold the scene still and switch between the five cameras. | [Film](src/film.js), [camera](src/camera.js) and [audio](src/audio.js) · All views share one clock. Film uses the cabin for impact timing through the cuts. The other cameras use the listener position. The film reuses the live location mix and adds [low frequencies and echoes](tools/film_sound.py). |

## Listening on headphones

[Location audio](src/location-audio.js) places the engine, tyre contact, eaves and individual wood impacts around the listener. It uses six clips from the [Winter sound pack](../../audio-pack-eleven/winter/manifest.json) and Web Audio HRTF panners. The camera changes perspective at every cut. In free flight, turn away from the carrier to hear it move behind you. The rumble waits for the front while the local sounds continue.

The road spruce has a sequence of sources along its arc. The contact cache supplies the position and time of the strongest debris landing in each 125 ms interval. Four delayed reflections arrive from opposite slopes. Returning to the road brings out the crackle from individual branches, loose snow and one last shift of sheet metal. Rewinding clears pending voices. Wind and engine synthesis cover missing clips. Serve the full `docs` directory so the sibling audio pack loads.

## How WebGPU moves the plume

[Flow](src/flow.js) runs during loading on browsers with a WebGPU adapter. The sparse volumes supply the large shapes and the hot regions. Each of 64 steps carries velocity and smoke density through a 56³ grid. The WGSL kernels trace the flow backwards, add lift and circulation, then use eight Jacobi iterations to reduce divergence. Vorticity confinement helps small rolls survive the interpolation between steps.

The centre of the roll varies around the cap, so neighbouring lobes rise and fold over at different times. The [volume shader](src/volumetric.js) traces dust outward along the terrain and pulls wisps up the stem. The low dust and the column share shadow samples. The light on the dust fades into the shadow of the cap. Each step maps the new crown back into the previous grid before tracing the local flow. Near the ground the smoke draws inward. Higher up it turns over the rim. A separate [world-space envelope](src/plume-motion.js) raises and widens the column from a fixed base through the final frame. All cameras sample the same motion.

One readback packs the history into a 224 × 224 × 224 RGBA8 texture (42.875 MiB). WebGL2 interpolates adjacent steps, displaces the ray samples and mixes the transported smoke into the cloud. Seeking backwards and sampling the shutter reuse the same history. The effect remains tied to the authored sequence.

On a device without WebGPU, the renderer uses the aligned sparse volumes and procedural turbulence directly. Press **I** to see the active paths. Check `FXLAB.debug().flowBackend` in the lab or `__slice.flowBackend` on the capture page.

## Light across the valley

Watch the road wash out at **0.18 s** in Film mode. After the cut to the valley, follow the light across the folds of the mountains. Each slope faces a different direction relative to the rising core. A narrow bright source casts a sharper shadow than the broad glow a few seconds later.

The [valley map](src/valley.js) samples the same triangles that draw the terrain. At load time it projects intervening ridges onto the vertical path of the light. The four channels store ground height, the source height that clears the ridge, a correction for objects above the ground and a moisture mask. The 769 × 769 half-float map takes 4.51 MiB. WebGL2 compares the moving light with the cached horizon and keeps detailed shadow filtering around the road.

## What the wave leaves behind

The [front clock](src/terrain.js) separates the pressure jump from the gust and the slower airborne snow. A decelerating spherical front uses a stretched playback clock so the first cabin contact stays at 6.235 s in the film. Ground and free cameras follow the local arrival at the eye, including its altitude. The [lens pass](src/post.js) bends the view briefly at the grazing edge, clipped by scene depth. The clock stays radial. The visible powder slows and lifts on exposed slopes, bends across the grade and thins in sheltered pockets. Surface marks and airborne snow share the same terrain samples. The scene does not simulate reflected pressure waves.

In Film mode the Wilson cloud veils the core around **1.85 s**. By **2.8 s** the crown has broken through. Lower patches near the river retain more mist than high ground. Short samples through that mist towards the core and the sky control how much light reaches each fold. The moisture field is an artistic approximation. It does not predict condensation from weather data.

The [release pass](src/woodland.js) holds early pieces at rest until the front reaches them, then blends back into their recorded rotation and position over 0.28 s. Contacts, shadows and the visible meshes use those same poses. The original Bullet files stay intact.

[Wake](src/wake.js) transports smoke, heat and powder through a 64 × 28 × 48 grid around the road. A gust strips the roof. Each nearby falling tree stirs up powder where the crown lands. Eight patches of dry branches ignite after impact. Three catch late, including two along the fallen roadside spruce. Their positions also drive the lights and spatial audio. The choice of branches and ignition delays is part of the shot design.

[Drift](src/drift.js) builds a flow field around the cabin, barn, carrier and spruce crowns. WebGPU runs 72 volume steps at load time, including a separate channel for cold powder. Another compute pass carries 1,024 particles through the same gust with individual launch times, velocities and drag. A single readback supplies a 23.625 MiB WebGL2 volume atlas and 1 MiB of particle tracks. Shaders interpolate both histories, including while seeking backwards. A CPU implementation fills both when WebGPU is unavailable. Check `FXLAB.debug().wakeBackend` or `__slice.wakeBackend` in the capture harness.

[Flame detail](src/flame.js) comes from a second, smaller volume. At load time the CPU advects heat through a 32 × 48 × 32 grid and stores 96 slices in a 4.5 MiB texture. The WebGL2 ray marcher samples those slices at different times for each fire, overlapping the ends of the loop. The depth buffer cuts the flames off behind the branches. The glow and crackle follow the same ignition curve.

[Material maps](tools/build_pbr_textures.py) give the logs, spruce sprays and carrier 2048 × 2048 colour textures with 1024 × 1024 packed normal maps. The [surface shaders](src/shaders.js) use the fourth channel for roughness or snow cover. [The lens pass](src/post.js) traces short reflections in wet patches, glass and paint, and shades contacts under the wreckage. Only surfaces visible in the frame can appear in these reflections.

For the distant forest, [the scene builder](src/scene.js) stores canopy shade and the predicted landing positions of broken crowns in separate texture channels. The renderer follows the terrain under each ray. It uses the second channel to place dust, drifting smoke and scattered embers after the front passes. Sheltered trees only contribute shade.

## Thermal pass

WebGL2 draws every frame. A WebGPU pass builds a 256 × 512 RGBA8 visibility texture once, while loading the assets. The two heat curves drive a lasting surface change and a brief disturbance of the air. The exposure mask survives the arrival of the front. The terrain shader mixes wet crust, churned snow, soot and soil using that mask, the surface texture and the imprint of falling debris. It does not calculate melt depth or predict fire spread.

To force CPU visibility, add `?thermal=cpu` to the lab or capture URL. The default WGSL kernel traces four sheared rays per texel and reads the result back once. A missing adapter or failed WebGPU request falls back to the CPU. Inspect `FXLAB.debug().thermalBackend` in the lab or `__slice.thermalBackend` in the capture page. This setting does not change the renderer or the playback clock.

## Run locally

From the repository root, serve the public directory and open [Second Sun](http://127.0.0.1:8080/second-sun/).

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory docs
```

Use a browser with WebGL2 and `EXT_color_buffer_float` for HDR render targets. All runtime assets are checked in. Blender and Node.js are only needed for development tasks.

## Reproduce the film

The offline tools use [the capture harness](capture.html) with the same renderer as the public player. This keeps the FX Lab interface out of exported frames.

Run the following from the repository root with Node.js 22 or later. The first check only needs Node. It covers the 1,440-frame camera path, cloud interpolation, wheel contacts, tree impacts, contact trajectories, flash timing and the CPU smoke fallback.

```sh
cd docs/effects/second-sun
node tools/check-film.mjs
```

For the export, stay in that directory. Use Playwright with Chromium, FFmpeg with libx264 and Python 3 with NumPy and SciPy. Set `CHROME_PATH` to use an existing Chromium executable. If Playwright lives outside this project, set `PLAYWRIGHT_MODULE` to the absolute path of its `index.mjs`. Choose unused output names. Run `node tools/check-playback.mjs` to check flash colour, cloud cover and breakthrough, the camera mix, left and right ear levels, pause and impact timing. The check compares the smoke and heat caches against the CPU path. It visits the last shot, rewinds to the break over the road and compares the frame with the first visit. It repeats the frame checks with WebGPU disabled. Add `--require-gpu` to require all three compute passes in the first run.

```sh
mkdir -p captures
SHUTTER_SAMPLES=2 node tools/render-film.mjs captures/picture.mp4
node tools/render-audio.mjs captures/world.f32
python3 tools/film_sound.py captures/world.f32 captures/mix.wav
ffmpeg -n -i captures/picture.mp4 -i captures/mix.wav \
  -map 0:v -map 1:a -c:v copy -c:a aac -b:a 320k \
  -movflags +faststart captures/second-sun.mp4
```

Append `--require-gpu` **after the output path** to require WebGPU for the plume, yard and heat calculations. The exporter reports all three paths before encoding.

[The sound exporter](tools/render-audio.mjs) drives the same camera and audio graph in an OfflineAudioContext at 60 updates per second. Its intermediate file contains 48 kHz interleaved stereo float32 samples. The mastering script adds the blast and valley reflections, then limits the stereo output.

[The renderer](tools/render-film.mjs) streams frames directly to FFmpeg. By default each 1920×1080 frame combines four shutter samples with a rotated subpixel pattern, full-resolution volumes and up to 176 ray steps through the plume. The command above uses two samples per frame. Set `SHUTTER_SAMPLES=1` for a single exposure. The encoded film plays at 60 fps regardless of capture speed. The live view uses a smaller volume buffer and temporal reprojection.

When you turn in Orbit or Free, the renderer tracks the visible smoke along each ray. It stores the opacity-weighted distance in a half-resolution R16F texture and uses it to locate the same wisp in the previous frame. This keeps the moving image aligned with the crown as it crosses the ridgeline. Close to the cloud the dust can fill the entire screen. During flight the renderer traces fewer rays in the same texture and reconstructs the smoke at the history resolution. It leaves the opaque scene at full resolution. When you pause and stop moving, each detailed sample is built in strips over several frames. Only complete samples enter the history. After 16 samples the renderer reuses the result until the view or scene changes.

When changing the cut, keep transitions on frame boundaries and update [the sound cues](tools/film_sound.py) and [timing checks](tools/check-film.mjs) together. If the terrain changes, update [the offline terrain function](tools/terrain_shared.py) too. Run `node tools/build-winter-apc.mjs` to rebuild the carrier from the sibling Winter Front geometry.
