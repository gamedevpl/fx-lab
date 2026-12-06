# Rotoscoping & Long-Exposure Motion Study (1989)

**Live sandbox:** <https://gamedevpl.github.io/fx-lab/rotoscope/>

An interactive browser chronophotography and rotoscoping workbench comparing a stiff 3-frame pixel sprite against an 8-frame rotoscoped run cycle and an 11-frame committed running jump—the animation structure made famous by *Prince of Persia* (1989).

> **Original reconstruction:** Zero game footage, sprites, box art, or VHS tapes from *Prince of Persia* are used anywhere in this module. All sprites are freshly traced pixel grids built specifically for this study.

---

## Historical context & references

- **Rotoscoping (1915):** Max Fleischer filed the rotoscope patent in 1915 (*Prince of Persia* did not invent rotoscoping; it brought frame-by-frame silhouette tracing to 8-bit personal-computer games).
- **Apple II frame counts (1989):** In 1985 Jordan Mechner filmed his brother David running and jumping on VHS and traced the frames onto the Apple II. In the released Apple II source code ([`github.com/jmechner/Prince-of-Persia-Apple-II`](https://github.com/jmechner/Prince-of-Persia-Apple-II)), the run loop is **8 frames**, the standing jump is **18 frames**, and the running jump is **11 frames**.
- **Public Domain jump reference (1887):** The 11-frame running broad jump here is traced from Eadweard Muybridge's *Animal Locomotion* (1887), Vol. V, Plate 159 (*"Jumping, running broad jump (shoes)"*, Boston Public Library / Wikimedia Commons, Public Domain).

---

## The 4 interactive steps

| Step | Mode | What to look for |
| --- | --- | --- |
| **1. Long Exposure Split** | Side-by-side chronophotography | Same camera and scroll speed. Left: 3 stiff frames produce a ruler-flat mechanical comb with zero head bob. Right: 8 traced frames leave a rolling sine wave of head height, curved stride arcs, and uneven footfall rhythm. |
| **2. Ref → Contour → 46 px** | 3-stage tracing workbench | Shows how a side-view studio silhouette is optically registered, thresholded to a pixel-grid contour, and reduced to a crisp `46 px` 2-color sprite locked to the true ground plane (`FLOOR_Y = 53`). |
| **3. Onion Skin & Run Loop** | Animator's light table | Fans all 8 run poses left-to-right with vertical bob preserved, then switches to a full-speed live loop with long-exposure trails. |
| **4. 11-Frame Running Jump** | Ballistic arc vs mid-air U-turn | Soars across a stone chasm along Muybridge's measured lift profile into a crouched landing, contrasted against a stiff 3-frame inset sprite reversing 180° in mid-air. |

---

## Files in this folder

- [`sprites.js`](./sprites.js) — Self-contained `48×56` ASCII pixel grids for the 8 traced run frames, 11 Muybridge running-jump frames (with measured `liftPx`), 3 stiff comparison sprites, and embedded silhouette reference plate.
- [`renderer.js`](./renderer.js) — Pure Canvas 2D chronophotography, optical registration sweep, pixel-grid contour tracing, onion-skin light table, and chasm jump renderer.
- [`index.js`](./index.js) — Zero-dependency WebGL2 nearest-neighbor texture blit wrapper integrating the study into FX Lab's shell.
