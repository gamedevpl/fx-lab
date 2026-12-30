# Slalom · Motion Splats

[Open the lab](https://gamedevpl.github.io/fx-lab/slalom/) · [Wersja polska](https://gamedevpl.github.io/fx-lab/slalom/?lang=pl)

[Size only](https://gamedevpl.github.io/fx-lab/slalom/?step=6) · [Tylko rozmiar](https://gamedevpl.github.io/fx-lab/slalom/?step=6&lang=pl)

In **Size only**, the camera stays at 0° and density stays at 100%. The marker under the slider shows the original size. Press **1.00×** to restore it without changing playback or the current frame. The grid covers the whole image, including the snow. The slider scales the discs around fixed centres while preserving their depth order.

In the other 3D views, drag across the skier to orbit. Scroll or pinch to zoom. Scrub **Time** to pause at a particular pose. **Space** resumes playback, **S** toggles the comparison and **R** restarts the current step.

Try [Match with the skier paused in a turn](https://gamedevpl.github.io/fx-lab/slalom/?step=4&frame=44&size=0.34). Leave density at 100%, keep the camera facing forward and raise the disc size to 1.00×. The gaps disappear. Go past the match to see the edges of the skis spread out.

## How the image is made

1. The browser decodes 64 stabilised frames and their depth maps from four pairs of 4 × 4 atlases. Each tile is 512 × 288 pixels. A separate 8 × 8 atlas holds forward optical flow at 128 × 72 per frame.
2. The interpolation shader warps neighbouring images using that flow. One RGB-D framebuffer feeds both sides of the comparison. A zero depth sample denotes background.
3. The vertex shader unprojects visible samples into camera space, rotates them and projects them as circular WebGL points. The denser sampling grid fades in as the discs close up. At the reference angle the shader filters the original colour within each disc. A procedural snow field makes the parallax visible from off-axis views.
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
