# Rotoscoping & Long-Exposure Motion Study (1989)

**Live sandbox:** <https://gamedevpl.github.io/fx-lab/rotoscope/>

An interactive browser chronophotography and rotoscoping workbench comparing a stiff 3-frame pixel sprite against an 8-frame rotoscoped sprint and an 11-frame committed running jump—the animation structure behind *Prince of Persia* (1989).

> **Original reconstruction:** Zero game footage, sprites, box art, or VHS tapes from *Prince of Persia* are used anywhere in this module. All sprites are freshly traced `48×56` pixel grids built from clean side-view studio reference clips.

---

## Historical context & references

- **Rotoscoping (1915):** Max Fleischer filed the rotoscope patent in 1915 (*Prince of Persia* did not invent rotoscoping; it brought frame-by-frame silhouette tracing to 8-bit personal-computer games).
- **Apple II frame counts (1989):** In 1985 Jordan Mechner filmed his brother David running and jumping on VHS and traced the frames onto the Apple II. In the released Apple II source code ([`github.com/jmechner/Prince-of-Persia-Apple-II`](https://github.com/jmechner/Prince-of-Persia-Apple-II)), the run loop is **8 frames**, the standing jump is **18 frames**, and the running jump is **11 frames**.

---

## The 4 interactive steps

| Step | Mode | What to look for |
| --- | --- | --- |
| **1. Long Exposure Split** | Side-by-side chronophotography | Same camera and scroll speed. Left: 3 stiff frames produce a ruler-flat mechanical comb with zero head bob. Right: 8 traced sprint frames leave a forward-leaning stride arc and natural head-bob wave. |
| **2. Live Rotoscoping** | Video → 1:1 Pixels → Peel | Plays the 8 moving sprint frames live, locks the 1:1 pixel contour and 46 px 2-color sprite directly onto the runner's body, then peels the studio background away to reveal pure pixel art. |
| **3. Onion Skin & Run Loop** | Animator's light table | Fans all 8 sprint poses left-to-right with vertical bob preserved, then switches to a full-speed live loop with long-exposure trails. |
| **4. 11-Frame Running Jump** | Live Jump → Mid-Air Peel → Chasm | Locks 11 traced jump poses 1:1 onto the running broad jump, peels the background away mid-flight into a committed parabolic arc and deep crouch landing, contrasted against a stiff 3-frame inset sprite reversing 180° in mid-air. |

---

## Files in this folder

- [`sprites.js`](./sprites.js) — Self-contained `48×56` ASCII pixel grids for the 8 traced sprint frames, 11 running broad jump frames (with measured `liftPx`), 3 stiff comparison sprites, and compact embedded reference video strips.
- [`renderer.js`](./renderer.js) — Pure Canvas 2D chronophotography, live 1:1 video rotoscoping peel, onion-skin light table, and chasm jump renderer.
- [`index.js`](./index.js) — Zero-dependency WebGL2 nearest-neighbor texture blit wrapper integrating the study into FX Lab's shell.
