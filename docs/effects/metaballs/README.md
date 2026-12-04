<div align="center">

# Evolution of Metaballs & Implicit Surfaces

**From Jim Blinn's 1982 molecular electron-density maps and Nishimura/Wyvill finite-radius kernels to Marching Cubes, 1995–97 demoscene 2D LUT blobs, analytic gradients, Inigo Quilez's SDF smooth min, Bebber's 2D Gooey trick, and 2026 GPU refractive lava.**

[**Launch Live Sandbox ↗**](https://gamedevpl.github.io/fx-lab/metaballs/) · [Split-Screen Compare ↗](https://gamedevpl.github.io/fx-lab/metaballs/?split=1) · [All 35 FX Lab effects](../../../README.md)

<br>

<a href="https://gamedevpl.github.io/fx-lab/metaballs/">
  <img src="../../thumbs/metaballs.jpg" alt="Evolution of Metaballs & Implicit Surfaces — live WebGL2 preview" width="760">
</a>

*Click or drag inside the glass chamber to pull & swirl glowing bridges · Drag outside to orbit · Scroll to zoom · `←` / `→` to scrub 1982 → 2026 · `S` for live A|B split-screen.*

</div>

---

Metaballs did not start as a game effect — they began in 1982 as a scientific tool for drawing smooth molecular electron-density maps. Every era in this sandbox follows a real hardware constraint: expensive infinite Gaussians → compact finite-radius polynomials → polygonized triangle meshes → 2D lookup tables → exact field-gradient normals → Signed Distance Field `smin` on modern GPUs.

## Eight eras (1982 → 2026)

Click any step to jump straight to that era in the live sandbox:

| Step | Era | Technique | What changes & why it mattered | Live |
|---:|---|---|---|---|
| 1 | **1982** | **Blinn's Blobby Objects** | Jim Blinn (JPL, [*A Generalization of Algebraic Surface Drawing*](https://dl.acm.org/doi/10.1145/357306.357310), ACM TOG 1(3)) modeled molecular density as a thresholded sum of Gaussians $\sum b_i \exp(-a_i r_i^2)$ — squaring $r$ to skip `sqrt`, then iteratively ray-casting $z$ per pixel. Drag **Split** to reveal the continuous scalar density slice. | [Step 1 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=1) |
| 2 | **1985–86** | **Metaballs & Soft Objects** | Nishimura, Omura et al. (Osaka, Trans. IECE Japan 1985 — coining *"metaballs"*, famously used by Yoichiro Kawaguchi in *Growth*) and the Wyvill brothers & McPheeters ([*Data Structure for Soft Objects*](https://www.cs.uvic.ca/~blob/publications/datastructures.pdf), 1986) replaced infinite `exp()` with compact finite-radius polynomials $(1 - r^2/R^2)^3$ that drop cleanly to `0` at cutoff radius $R$. Toggle **Influence Shells** to inspect the cutoff spheres. | [Step 2 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=2) |
| 3 | **1987** | **Marching Cubes Isosurface** | Lorensen & Cline (SIGGRAPH '87, originally built for CT & MRI medical volumes) showed how to polygonize an implicit 3D field into triangles that rasterizers can draw directly. Here a live `22×28×22` CPU voxel grid extracts a watertight mesh every frame (using Kuhn 6-tetrahedra cube decomposition to avoid ambiguous-face holes) with flat triangle normals. Toggle **Voxel Grid** to watch lattice cells flip live. | [Step 3 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=3) |
| 4 | **1995–97** | **Demoscene Realtime Blobs** | Mid-90s PC intros such as Xtacy's [*Stuff*](https://www.pouet.net/prod.php?which=1023) (The Party 1995) and Fudge's 64k winner [*gene*](https://www.pouet.net/prod.php?which=911) (The Gathering 1997) turned smooth merging blobs into a realtime flex. This stage simulates the classic 2D lookup-table trick on CPU (`112×128` radial LUT accumulation) feeding either a retro chrome env-map or quantized **Plasma Palette** bands. | [Step 4 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=4) |
| 5 | **2004** | **Analytic Field Gradients** | **Zero extra triangles** — the exact same coarse `22×28×22` mesh from 1987, but every vertex takes its normal from the exact analytical field gradient $-\nabla F / \|\nabla F\|$ instead of flat face normals. Drag **Split** or toggle **Wireframe** to see how exact normals disguise a blocky mesh as liquid chrome. | [Step 5 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=5) |
| 6 | **2013** | **SDF Raymarching & Smooth Min** | A **cousin** rather than scalar-field summation: Inigo Quilez popularized polynomial smooth minimum (`smin`, [Shadertoy 2013](https://iquilezles.org/articles/smin/), later refined by Media Molecule for *Dreams*) on Signed Distance Fields. Arbitrary shapes — a chamfered cube, open torus, and capsule — melt together with color-blended fillets and smooth **CSG Carve** subtraction. Split compares hard `min(a, b)` vs `smin(a, b, k)`. | [Step 6 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=6) |
| 7 | **2015** | **2D Screen-Space Gooey Filter** | No 3D scalar field at all: Lucas Bebber's [*The Gooey Effect*](https://css-tricks.com/gooey-effect/) (CSS-Tricks 2015) draws plain independent 2D circles, blurs them with a separable Gaussian pass, then crushes alpha through a sharp threshold ramp (`feColorMatrix` / `smoothstep`) so overlapping halos snap into liquid necks. Split exposes the raw Gaussian blur on the left. | [Step 7 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=7) |
| 8 | **2026** | **Interactive GPU Refractive Lava & Mercury** | Modern GPU implicit droplets combining buoyant thermal convection, velocity-stretched motion, borosilicate glass Fresnel, Beer–Lambert internal thickness glow, and HDR bloom. Toggle **Liquid Mercury** for high-IOR reflective metal, or drag **Split** to compare 1982 Blinn Gaussians directly against 2026 lava. | [Step 8 ↗](https://gamedevpl.github.io/fx-lab/metaballs/?step=8) |

## Interactive controls

- **Click inside the glass chamber:** inject a convective swirl pulse that kicks droplets upward and stretches fresh bridges.
- **Click & drag inside the glass chamber:** magnetically pull droplets across the vessel to stretch and pinch glowing liquid necks in real time.
- **Drag outside the glass chamber / scroll:** orbit and zoom around the brass-and-glass laboratory vessel.
- **`S` or drag the amber divider:** toggle live A|B split-screen — each era has its own educational before/after comparison (raw density slice, cutoff shells, flat vs analytic normals, hard `min` vs `smin`, raw blur vs threshold, 1982 vs 2026).
- **Per-era toggle button:** `Density Slices` · `Influence Shells` · `Voxel Grid` · `Plasma Palette` · `Wireframe` · `CSG Carve` · `Wide Blur` · `Liquid Mercury`.

## Files

- [`simulation.js`](./simulation.js) — 10-blob thermal convection & drag-attractor physics, watertight `22×28×22` Kuhn 6-tetrahedra cube-lattice isosurface extractor (emitting both flat face normals and exact analytic $-\nabla F / \|\nabla F\|$ per vertex), and `112×128` CPU 2D lookup-table field accumulator.
- [`shaders.js`](./shaders.js) — Multi-pass GLSL ES 3.00 pipeline (`STUDIO_FS` brass vessel & 16-bit depth → `MC_VS`/`MC_FS` rasterized isosurface mesh → `GOOEY_SHAPES_FS` independent 2D circles → `METABALL_FS` unified 8-era raycaster, SDF raymarcher, glass Fresnel & A|B split composite → `BLUR_FS` separable Gaussian blur for both Era 7 Gooey and HDR bloom → `FINAL_FS` ACES tone mapping).
- [`index.js`](./index.js) — WebGL2 render-target orchestration, dynamic mesh VBO upload, interactive ray-to-chamber drag/click handling, and per-era action toggles.
