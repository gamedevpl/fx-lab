# 28 Game Art Styles Switcher (`styles`)

One live 3D twilight forest clearing rendered in real-time WebGL2 across **28 distinct game art styles** mapped onto the Cartoon–Realistic–Abstract triangle (inspired by [@XorDev](https://x.com/XorDev)'s game art style triangle).

## Architecture

- **`scene.js`**: Procedural 3D twilight forest clearing with undulating terrain, winding stream, stone arch bridge, medieval watchtower, campfire, signpost lantern, pine/oak perimeter, mossy boulders, wildflowers, and a closed figure-8 knight patrol crossing the bridge — plus a face-culled 3D cubic voxel mesh matching the same shared prop layout and `±11 m` footprint.
- **`shaders.js`**: Multi-pass WebGL2 GLSL 300 es pipeline:
  1. `SKY_FS`: Style-aware twilight / Outrun / Battlezone vector / Limbo mist sky pass.
  2. `SCENE_VS` / `SCENE_FS`: 2-attachment linear HDR MRT G-Buffer (`RGBA16F` color + emissive, `RGBA16F` view-space normal + linear depth) implementing Cook-Torrance GGX PBR, PS1 GTE integer screen snapping, ESSL 3.00 affine UV warping (`aUv * clip.w / clip.w`), `dFdx × dFdy` flat Low-Poly normals, clay thumbprint bump + wrapped SSS, barycentric anti-aliased wireframes, and Synthwave laser grids.
  3. `STYLE_POST_FS`: 18 style post-processors — fixed retro scanline buffers (`144p` Game Boy / NES, `180p` SNES / PS1, `240p` N64, `448i` PS2), true 15-bit RGB555 (32 levels/channel) + Bayer 4×4, 24-color 2C02 NES PPU palette, 4-shade DMG-01 Game Boy + LCD grid, recursive 8×8 Bayer 1-bit Obra Dinn, HD-2D tilt-shift + pixels, Pixel 3D, Scheimpflug Tilt-Shift bokeh, Comic Ben-Day halftone, 4-sector Kuwahara Watercolor & Painterly oil brushstrokes, Ink-Line 4-layer cross-hatching, normal-aligned Woodcut grooves, Stained Glass Voronoi lead cames, nearest-neighbor 8×12 pixel-bitmap ASCII atlas — plus a universal Sobel `Ink` post-process layer active across all 28 styles.
  4. `BLOOM_EXTRACT_FS` / `BLOOM_BLUR_FS` / `SPLIT_COMP_FS`: Quarter-res linear HDR bloom extracted directly from `gbuf.colorTex`, dual-style `A | B` split-screen wipe, and independent Post-Process toggles (CRT curvature/scanlines, 35mm film grain, Ink outlines, Bloom boost, and 12 fps stop-motion clock).
- **`presets.js`**: Definitions for all 28 styles, 6 style classes, triangle coordinates, retro scanline resolutions, and 4 independent camera projections (`3rd Person`, orthographic `Isometric`, `First-Person`, `Side View`).
- **`index.js`**: WebGL2 controller with independent smooth/voxel dynamic VBO caches (zero GPU uploads when paused in split-screen), URL deep-linking (`step`, `left`, `split`, `pos`, `cam`, `post`, `lang`), FBO cleanup on effect switch, keyboard-accessible XorDev Triangle SVG switcher, and touch-friendly mobile drawer layout.
