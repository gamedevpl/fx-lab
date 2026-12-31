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

1. The browser decodes 64 stabilised RGB and depth samples and a low-resolution optical flow field. The skier, the terrain and the nearest gates have independent tracks. The ground follows the median motion of features outside the skier. Each gate follows its measured centre line, including the bend as the skier passes.
2. The offline builder uses the wider field of view of the same recording. It recovers hidden areas of the piste from nearby frames registered by camera travel and fills any remaining holes by interpolation. The terrain colours, gate samples and tracking data are saved in `piste-*.webp`, `gates.webp` and `pan.json`.
3. Every splat view starts with an empty colour buffer. The vertex shader rotates all three point sets in 3D. A shared point shader draws the discs at the chosen size and density. At small sizes a depth pass keeps snow from showing through the skier. The reference image can only appear in Footage or on the reference side of Split.
4. The colour and depth of each point are estimates from a single view. The skier uses landmark depth, the ground follows a sloping surface and nearby gates use their contact with the snow. At 0° and 1.00× the discs approximate the recorded frame. Mask edges, thin poles, the limits of the crop and areas uncovered by large rotations can differ from the recording.

[Lesson](./lesson.js) · [Controls and timing](./index.js) · [Renderer](./renderer.js) · [Shaders](./shaders.js)

## Footage

[Erika Terai als voorloper bij de slalom wedstrijd, -8 feb 2013 a](https://commons.wikimedia.org/wiki/File:Erika_Terai_als_voorloper_bij_de_slalom_wedstrijd,_-8_feb_2013_a.webm) by **jx3g4644**. Sapporo Teine, Japan, 8 February 2013. [Original recording](https://www.youtube.com/watch?v=UXqImgwjCoY) · [Creative Commons Attribution 3.0 Unported](https://creativecommons.org/licenses/by/3.0/).

The colour, depth, motion, terrain and gate atlases, tracking data, thumbnail and preview adapt this recording under CC BY 3.0. Changes include selecting a silent excerpt, scaling, cropping, stabilisation, exposure adjustment, segmentation, reconstruction of occluded snow, depth and motion estimation, retiming and point rendering. The source recording and its author are credited above. The code follows the repository's MIT licence.

## Rebuilding the atlases

The browser uses the checked-in assets directly. For an optional offline rebuild, download the WebM linked on Commons. Its SHA-256 is `e8fcd4d8ffa9a242243e69b0843aacb4b7ffdbb58f0fc777178d6d629f37d064`. With FFmpeg on the path and Python, NumPy, OpenCV and SciPy installed, run this from the repository root.

```sh
python tools/build-slalom.py /path/to/commons.webm ./slalom-output
```

The [preprocessing script](../../../tools/build-slalom.py) includes the annotated landmarks. Depth bytes decode as `0.5 * value - 51` in relative pixel units. Red and green flow bytes decode as `(value - 128) / 4` in pixels per source frame.
