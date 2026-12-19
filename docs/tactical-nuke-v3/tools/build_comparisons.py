#!/usr/bin/env python3
"""Build crisp side-by-side visual comparison sheets pairing original Nano Banana
concept arts directly against actual live WebGL2 frames captured from our browser prototype!"""

import os
from PIL import Image, ImageDraw, ImageFont

SLICE_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
CHECKS_DIR = os.environ.get("CHECKS_DIR", os.path.join(SLICE_DIR, "captures", "checks"))
CONCEPTS_DIR = os.environ.get("CONCEPTS_DIR", os.path.expanduser("~/Documents/RecordingsWorkbench/InProgress/tactical-nuke-v3-preprod/concepts"))
OUT_DIR = os.path.join(SLICE_DIR, "captures")
os.makedirs(OUT_DIR, exist_ok=True)

def load_fit(path, w=768, h=432):
    im = Image.open(path).convert("RGB")
    return im.resize((w, h), Image.Resampling.LANCZOS)

def make_pair(concept_path, live_path, title, left_lbl, right_lbl, out_name):
    W, H = 768, 432
    pad = 16
    hdr = 44
    ftr = 30
    canvas = Image.new("RGB", (W * 2 + pad * 3, H + hdr + ftr + pad), (10, 14, 22))
    draw = ImageDraw.Draw(canvas)

    im_l = load_fit(concept_path, W, H)
    im_r = load_fit(live_path, W, H)
    canvas.paste(im_l, (pad, hdr))
    canvas.paste(im_r, (W + pad * 2, hdr))

    draw.text((pad, 14), title, fill=(240, 245, 255))
    draw.rectangle([pad, hdr + H + 4, pad + W, hdr + H + ftr], fill=(18, 25, 38))
    draw.rectangle([W + pad * 2, hdr + H + 4, W * 2 + pad * 2, hdr + H + ftr], fill=(22, 32, 46))
    draw.text((pad + 10, hdr + H + 10), left_lbl, fill=(160, 185, 220))
    draw.text((W + pad * 2 + 10, hdr + H + 10), right_lbl, fill=(255, 175, 105))

    out_p = os.path.join(OUT_DIR, out_name)
    canvas.save(out_p, quality=92)
    # Copy to checks dir so we can also embed directly in markdown artifact if desired
    canvas.save(os.path.join(CHECKS_DIR, out_name), quality=92)
    print(f"CMP_SAVED: {out_name} ({os.path.getsize(out_p)/1024:.0f} KB)")

pairs = [
    (
        os.path.join(CONCEPTS_DIR, "a/01-pre.jpg"),
        os.path.join(CHECKS_DIR, "01_phase1_calm.png"),
        "PHASE 1 - CALM BEFORE IMPACT (Ground Witness +1.78m AGL, Polar Blue-Hour Twilight)",
        "CONCEPT ART (NB3): concepts/a/01-pre.jpg",
        "LIVE REAL-TIME BROWSER (WebGL2, 64.9 FPS @ 1080p): t = 1.20s",
        "cmp_01_calm.jpg",
    ),
    (
        os.path.join(CONCEPTS_DIR, "a/04-shockwave.jpg"),
        os.path.join(CHECKS_DIR, "04_phase3_shockwall.png"),
        "PHASE 3 -> 4 - APPROACHING UNBROKEN 3D SHOCKWAVE WALL & RISING MUSHROOM",
        "CONCEPT ART (NB3): concepts/a/04-shockwave.jpg (Target North Star #1)",
        "LIVE REAL-TIME BROWSER (WebGL2, 3D Volumetric Shock Wall): t = 7.35s",
        "cmp_02_shockwave.jpg",
    ),
    (
        os.path.join(CONCEPTS_DIR, "c/05-mushroom.jpg"),
        os.path.join(CHECKS_DIR, "08_cam2_overlook.png"),
        "PHASE 5 - COLOSSAL OPENVDB BRICKMAP MUSHROOM & PARTED OVERCAST RING (Cam 2 Overlook)",
        "CONCEPT ART (NB3): concepts/c/05-mushroom.jpg (Target North Star #2)",
        "LIVE REAL-TIME BROWSER (WebGL2, 2-Level Sparse Brickmap): t = 14.50s",
        "cmp_03_mushroom_overlook.jpg",
    ),
    (
        os.path.join(CONCEPTS_DIR, "a/06-aftermath.jpg"),
        os.path.join(CHECKS_DIR, "07_phase5_aftermath.png"),
        "PHASE 5 - GROUND WITNESS AFTERMATH (Ruined Cabin, Skewed APC, Snapped Poles & Mushroom)",
        "CONCEPT ART (NB3): concepts/a/06-aftermath.jpg",
        "LIVE REAL-TIME BROWSER (WebGL2, 60Hz Bullet Ruins + Brickmap): t = 14.80s",
        "cmp_04_aftermath.jpg",
    ),
    (
        os.path.join(CONCEPTS_DIR, "a/07-closeup.jpg"),
        os.path.join(CHECKS_DIR, "09_freecam_cabin_hit.png"),
        "PHASE 4 - FREE-CAM CLOSE-UP STRUCTURAL DESTRUCTION (60Hz Bullet Physics, 0.25x Inspectable)",
        "CONCEPT ART (NB3): concepts/a/07-closeup.jpg",
        "LIVE REAL-TIME BROWSER (WebGL2 Free-Cam Paused at t = 8.38s): Bullet Rigid Bodies",
        "cmp_05_closeup.jpg",
    ),
]

for args in pairs:
    make_pair(*args)
print("ALL_COMPARISONS_OK")
