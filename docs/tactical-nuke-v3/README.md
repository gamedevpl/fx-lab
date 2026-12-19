# Second Sun · Tactical Nuke v3

[**Play the 15-second cut**](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film) · [**Stand on the road**](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/) · [**Start paused above the valley**](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=overlook&t=5.87&paused=1) · [FX Lab](../../README.md)

A flash lights the cabin windows. The carrier keeps rolling. For a few seconds the only sign of what's coming is a white line moving through the trees.

**The opening contains a bright flash.** To start after it, open a still below. Playback loops when it reaches the end. Each one takes you into the live WebGL2 scene with playback paused. Drag to move the camera off its mark, then press **Space** to let time run again.

[![A column of smoke rises through a spreading bank of dust in a snowbound valley. Open this shot in the renderer.](../og-second-sun.jpg)](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=13.22&paused=1)

## Step inside the cut

| [On the road](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=4.39&paused=1) | [Across the valley](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=5.87&paused=1) |
| --- | --- |
| [![Carrier between the cabin and the pines](../../media/second-sun/road.jpg)](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=4.39&paused=1) | [![A snow front sweeps across the forest below the fireball](../../media/second-sun/valley.jpg)](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=5.87&paused=1) |
| **4.39 s** · Follow the tread marks back from the rear wheels. Scrub backwards to erase them in the order they were made. | **5.87 s** · Look for the gap between the fast powder front and the much slower dust at the foot of the column. |
| [![Roof coming apart beside the carrier](../../media/second-sun/cabin.jpg)](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=8.53&paused=1) | [![The road seen through falling trees and airborne wreckage](../../media/second-sun/impact.jpg)](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&t=9.39&paused=1) |
| **8.53 s** · Set **0.25×** and watch the rafters separate. Press **2** to see how far the front has travelled. | **9.39 s** · Switch back to **3**. Watch the tree on the right cross the road and kick up snow when it lands. |

The labels above and the scrubber use **scene time**. Ground and Overlook play 16.5 seconds at normal speed. Film starts at 2.69 s on that clock, slows down at the cabin and accelerates into the last aerial view. The six shots take 15 seconds in total. The first flash lands 0.11 s into the edit.

## Controls

| Input | What it does |
| --- | --- |
| **1** / **2** / **3** | Ground, Overlook or Film at the current scene time |
| **Space** / **R** | Pause or resume / replay the selected camera |
| **Drag**, **W A S D**, **Q E** | Look around, move, descend or climb. Hold **Shift** to move faster. The wheel moves along the view direction. |
| **Time-Lens** | Give the flash and impact more room on the scrubber for fine adjustments |
| **I** | Inspect timings and switch shadows, volumes, particles, exposure or high-quality sampling on and off |
| **M** or **Audio** | Toggle spatial sound after a browser interaction |
| **H** | Hide or restore the controls |

For a clean view, open [Film without controls](https://gamedevpl.github.io/fx-lab/tactical-nuke-v3/?cam=film&hud=0). To share a paused moment, use `?cam=film&t=8.53&paused=1`. The `t` value is always scene time in seconds. Add `&perf=1` for frame timings or `&scale=0.75` to lower the render resolution.

## How the shot works

This is an art-directed VFX study. The timeline, light and damage are choreographed for the shot. The browser renders the scene from geometry, volume data and animation tracks, so the camera stays independent of playback.

| Try this | Where to look in the code |
| --- | --- |
| Pause on the crown and drag sideways. The glowing pockets stay inside the smoke. | [Volume bake](tools/bake_brickmap.py) and [motion](src/plume-motion.js) · 20 sparse 80³ volumes store density and heat. Four neighbouring samples are aligned to the moving crown before a cubic B-spline blends them. This keeps the rising edge from stepping between frames. |
| From Overlook, follow the white arc past the darker billows. | [Volume shader](src/volumetric.js) · The column, ground dust and snow front move separately. Splitting the ray near its closest approach to the axis keeps both sides of the arc visible at grazing angles. |
| Compare the flash behind the trees with the view from above. | [Post-processing](src/post.js) · Scene depth masks the projected glow. Exposure recovers as the fireball starts to resolve. |
| Rewind across the impact. Watch where the tracks turn into a skid. | [Tracks](src/tracks.js) · Eight wheel paths write pressure and first-contact time into a road texture. The tread affects shading and surface normals. The carrier mesh comes from [Winter Front](../effects/winter/README.md). |
| Freeze the cabin halfway through its collapse and fly around it. | [Asset bake](tools/build_scene_assets.py), [scene](src/scene.js) and [particles](src/particles.js) · 133 rigid pieces replay Bullet trajectories sampled at 60 Hz. Slope and shelter change how the trees fall. Branches, tyres and falling trunks shed snow. |
| Hold the scene still and switch between the three cameras. | [Film](src/film.js), [camera](src/camera.js) and [audio](src/audio.js) · All views share one clock. The live audio follows the listener. The exported cut has a separate [stereo mix](tools/film_sound.py). |

## Run locally

From the repository root, serve the public directory and open [Second Sun](http://127.0.0.1:8080/tactical-nuke-v3/).

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory docs
```

Use a browser with WebGL2 and `EXT_color_buffer_float` for HDR render targets. All runtime assets are checked in. Blender and Node.js are only needed for development tasks.

## Reproduce the film

Run the following from the repository root with Node.js 22 or later. The first check only needs Node. It covers the 900-frame camera path, cloud interpolation, wheel contacts, tree impacts and flash timing.

```sh
cd docs/tactical-nuke-v3
node tools/check-film.mjs
```

For the export, stay in that directory. Use Playwright with Chromium, FFmpeg with libx264 and Python 3 with NumPy and SciPy. Set `CHROME_PATH` to use an existing Chromium executable. If Playwright lives outside this project, set `PLAYWRIGHT_MODULE` to the absolute path of its `index.mjs`. Choose unused output names.

```sh
mkdir -p captures
node tools/render-film.mjs captures/picture.mp4
python3 tools/film_sound.py captures/mix.wav
ffmpeg -n -i captures/picture.mp4 -i captures/mix.wav \
  -map 0:v -map 1:a -c:v copy -c:a aac -b:a 320k \
  -movflags +faststart captures/second-sun.mp4
```

[The renderer](tools/render-film.mjs) streams frames directly to FFmpeg. Each 1920×1080 frame combines four shutter samples with a rotated subpixel pattern, full-resolution volumes and up to 176 ray steps through the plume. The encoded film plays at 60 fps regardless of capture speed. The live view uses a smaller volume buffer and temporal reprojection.

When changing the cut, keep transitions on frame boundaries and update [the sound cues](tools/film_sound.py) and [timing checks](tools/check-film.mjs) together. If the terrain changes, update [the offline terrain function](tools/terrain_shared.py) too. Run `node tools/build-winter-apc.mjs` to rebuild the carrier from the sibling Winter Front geometry.
