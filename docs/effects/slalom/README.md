# Slalom · Motion Splats

[Open the lab](https://gamedevpl.github.io/fx-lab/slalom/) · [Wersja polska](https://gamedevpl.github.io/fx-lab/slalom/?lang=pl)

[Angle only](https://gamedevpl.github.io/fx-lab/slalom/?step=angle) · [Tylko kąt](https://gamedevpl.github.io/fx-lab/slalom/?step=angle&lang=pl) · [Size only](https://gamedevpl.github.io/fx-lab/slalom/?step=size) · [Tylko rozmiar](https://gamedevpl.github.io/fx-lab/slalom/?step=size&lang=pl)

| View | What you can change |
| --- | --- |
| Footage and Depth | Scrub the run to inspect the picture and estimated depth at the same instant. |
| Size | Change the disc size with the camera fixed at 0° and density at 100%. Press **1.00×** to restore the original size. |
| Angle | Drag sideways or move the slider from −60° to +60°. Disc size stays at 1.00× and density at 100%. Press **0°** to return to the recorded view. |
| Free | Drag to rotate, scroll or pinch to zoom, or adjust angle, size, density and time. **Match** restores the original projection at the current time. |
| Demo | Watch the automatic orbit or scrub its timeline. **Take over** switches to Free with the current settings. |

**Space** toggles playback, **S** toggles the comparison and **R** restarts the current view. Switching views keeps the current time, pause state and comparison. Opening the lab without a view starts the demo.

Try [a turn at 30°](https://gamedevpl.github.io/fx-lab/slalom/?step=angle&angle=30&frame=44) and press **0°**. Then switch to **Size** and shrink the discs. The marker under each slider shows the recorded angle or matching size. Older numbered links still work, including [the split comparison](https://gamedevpl.github.io/fx-lab/slalom/?step=4&frame=44&size=0.34).

## How the image is made

1. The browser decodes 64 stabilised frames and their depth maps from four pairs of 4 × 4 atlases. Each tile is 512 × 288 pixels. A separate 8 × 8 atlas holds forward optical flow at 128 × 72 per frame.
2. The interpolation shader warps neighbouring images using that flow. One RGB-D framebuffer feeds both sides of the comparison. A zero depth sample denotes background.
3. All splat views use the same sampling grid. The vertex shader unprojects the skier using estimated depth, rotates the samples and draws circular WebGL points. Rotation moves the centres without changing the disc radius. At 0° with full density and size 1.00×, the discs sample the source at the original pixel coordinates. As the view turns, the snow behind the skier is approximated by a separate sloping grid shaded blue.
4. The example uses estimated depth from a single view. It only records the surfaces visible to that camera. Large rotations can expose gaps. Thin poles, passing gates and snow spray can introduce errors in the mask.

[Lesson](./lesson.js) · [Controls and timing](./index.js) · [Renderer](./renderer.js) · [Shaders](./shaders.js)

## Footage

[Erika Terai als voorloper bij de slalom wedstrijd, -8 feb 2013 a](https://commons.wikimedia.org/wiki/File:Erika_Terai_als_voorloper_bij_de_slalom_wedstrijd,_-8_feb_2013_a.webm) by **jx3g4644**. Sapporo Teine, Japan, 8 February 2013. [Original recording](https://www.youtube.com/watch?v=UXqImgwjCoY) · [Creative Commons Attribution 3.0 Unported](https://creativecommons.org/licenses/by/3.0/).

The colour, depth and motion atlases, thumbnail and preview adapt this recording under CC BY 3.0. Changes include selecting a silent excerpt, scaling, cropping, stabilisation, exposure adjustment, segmentation, depth and motion estimation, retiming and point rendering. The source recording and its author are credited above. The code follows the repository's MIT licence.

## Rebuilding the atlases

The browser uses the checked-in assets directly. For an optional offline rebuild, download the WebM linked on Commons. Its SHA-256 is `e8fcd4d8ffa9a242243e69b0843aacb4b7ffdbb58f0fc777178d6d629f37d064`. With FFmpeg on the path and Python, NumPy, OpenCV and SciPy installed, run this from the repository root.

```sh
python tools/build-slalom.py /path/to/commons.webm ./slalom-output
```

The [preprocessing script](../../../tools/build-slalom.py) includes the annotated landmarks. Depth bytes decode as `0.5 * value - 51` in relative pixel units. Red and green flow bytes decode as `(value - 128) / 4` in pixels per source frame.
