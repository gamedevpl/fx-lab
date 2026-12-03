# 28 Game Art Styles Switcher (`styles`)

One live 3D twilight forest clearing rendered in real-time WebGL2 across **28 distinct game art styles** mapped onto the Cartoon–Realistic–Abstract triangle (inspired by [@XorDev](https://x.com/XorDev)'s game art style triangle).

## Architecture

- **`scene.js`**: Procedural 3D twilight forest clearing with undulating mossy terrain, winding stream, curved stone arch bridge, medieval watchtower with red conical roof & glowing windows, crackling campfire, swaying pines & autumn oaks, signpost lantern, walking 3D knight with lantern staff, embers & fireflies — plus a **genuinely voxelized face-culled 3D cube mesh** of the exact same clearing for the `Voxel 3D` style.
- **`shaders.js`**: Multi-pass WebGL2 GLSL 300 es pipeline:
  1. `SKY_FS`: Style-aware twilight / Outrun / Battlezone vector / Limbo mist sky pass.
  2. `SCENE_VS` / `SCENE_FS`: MRT G-Buffer pass (`RGBA16F` linear HDR color + emissive, `RGBA16F` view-space normal + linear depth, `RGBA8` material ID) implementing real vertex-shader PS1 GTE integer screen snapping, exact ESSL 3.00 affine (non-perspective) UV warping (`aUv * clip.w / clip.w`), `dFdx × dFdy` flat Low-Poly facets, procedural clay thumbprint bumps + wrapped SSS, barycentric anti-aliased wireframes, and Synthwave laser grids.
  3. `STYLE_POST_FS`: 18 dedicated post-processors — HD Pixel, 16-bit RGB555 + Bayer 4×4, exact 24-color NES palette, exact 4-shade DMG-01 Game Boy + LCD sub-pixel grid, 1-bit Obra Dinn Bayer 8×8 + depth ink, PS1 15-bit dither, HD-2D tilt-shift + pixels, Pixel 3D + 1 px Sobel ink, Scheimpflug Tilt-Shift miniature bokeh, Comic Ben-Day halftone, Watercolor 4-sector Kuwahara + drying edge darkening, Painterly Kuwahara oil brushstrokes, Ink-Line 4-layer cross-hatching, Woodcut normal-aligned carved grooves, Stained Glass Voronoi shards + lead cames, ASCII 8×12 bitmap glyph matrix, and PS2 over-bloom.
  4. `BLOOM_EXTRACT_FS` / `BLOOM_BLUR_FS` / `SPLIT_COMP_FS`: Quarter-res separable HDR bloom, arbitrary dual-style `A | B` split-screen wipe, and independent Post-Process toggles (CRT scanlines & curvature, 35mm film grain, global Sobel ink outlines, Bloom boost, and 12 fps stop-motion clock).
- **`presets.js`**: Data definitions for all 28 styles, 6 style classes, triangle coordinates, and 4 independent camera projections (`3rd Person`, `Isometric` true ortho, `First-Person`, `Side View`).
- **`index.js`**: WebGL2 controller and collapsible floating XorDev Triangle SVG switcher (`Click` selects active Style B, `Shift+Click` or `[A: ...]` pins Left Split Style A for any of 784 A|B comparisons).
