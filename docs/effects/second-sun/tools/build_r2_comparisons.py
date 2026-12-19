#!/usr/bin/env python3
# Builds crisp side-by-side Before (Round 1) vs After (Round 2) visual comparison sheets
# at identical timestamps and camera framings using Pillow.

import os
from PIL import Image, ImageDraw, ImageFont

SLICE_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
BASE   = os.environ.get("CHECKS_DIR", os.path.join(SLICE_DIR, "captures", "checks"))
BEFORE = os.path.join(BASE, "before")
AFTER  = os.path.join(BASE, "after")
OUT    = os.path.join(SLICE_DIR, "captures")
os.makedirs(OUT, exist_ok=True)

def load_font(sz):
    for p in ("/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/Helvetica.ttc"):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                pass
    return ImageFont.load_default()

F_TITLE = load_font(22)
F_HDR   = load_font(17)
F_SUB   = load_font(15)

def build_sheet(out_name, title, left_hdr, right_hdr, rows, cell_w=760, cell_h=428):
    pad = 14
    hdr_h = 74
    row_lbl_h = 28
    W = pad * 3 + cell_w * 2
    H = hdr_h + len(rows) * (row_lbl_h + cell_h + pad) + pad
    canvas = Image.new("RGB", (W, H), (10, 14, 22))
    draw = ImageDraw.Draw(canvas)

    draw.text((pad, 14), title, fill=(238, 244, 255), font=F_TITLE)
    draw.rectangle([pad, 44, pad + cell_w, 68], fill=(54, 26, 28))
    draw.text((pad + 10, 47), left_hdr, fill=(255, 185, 185), font=F_HDR)
    draw.rectangle([pad * 2 + cell_w, 44, pad * 2 + cell_w * 2, 68], fill=(20, 52, 38))
    draw.text((pad * 2 + cell_w + 10, 47), right_hdr, fill=(175, 255, 205), font=F_HDR)

    y = hdr_h
    for fname, label in rows:
        draw.text((pad + 4, y + 4), label, fill=(195, 210, 232), font=F_SUB)
        y += row_lbl_h
        img_l = Image.open(os.path.join(BEFORE, fname)).convert("RGB").resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        img_r = Image.open(os.path.join(AFTER, fname)).convert("RGB").resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        canvas.paste(img_l, (pad, y))
        canvas.paste(img_r, (pad * 2 + cell_w, y))
        draw.rectangle([pad, y, pad + cell_w - 1, y + cell_h - 1], outline=(55, 65, 85), width=1)
        draw.rectangle([pad * 2 + cell_w, y, pad * 2 + cell_w * 2 - 1, y + cell_h - 1], outline=(55, 95, 78), width=1)
        y += cell_h + pad

    out_path = os.path.join(OUT, out_name)
    canvas.save(out_path, quality=92, optimize=True)
    print(f"SHEET_OK: {out_path} ({W}x{H}, {os.path.getsize(out_path)/1024:.0f} KB)")

build_sheet(
    "r2_cmp_road_strip.jpg",
    "GROUND WITNESS (CAM 1) — IDENTICAL CAMERA & TIMESTAMPS: ROUND 1 vs ROUND 2",
    "BEFORE — Round 1 Baseline",
    "AFTER — Round 2 Polish (Same Camera, Same Timestamps)",
    [
        ("road_01_120.png",  "t = 1.20 s  — Phase 1: Pre-Blast Calm (Upgraded Spruces, Olive BTR-80, Dark Creosote Poles, Cabin Roof Trim)"),
        ("road_02_357.png",  "t = 3.57 s  — Phase 2: Boiling Fireball (No Premature Cap, No Center Road Glare Stripe)"),
        ("road_03_640.png",  "t = 6.40 s  — Phase 3: Wave Advancing Down Valley (Ragged Snow-Wall + Forest Plumes + Rolling Cloud)"),
        ("road_04_733.png",  "t = 7.33 s  — Phase 3: Final Second Before Impact (Dense Valley Snow Wall + Expanding Torus)"),
        ("road_05_833.png",  "t = 8.33 s  — Phase 4: Direct Impact (Readable Cabin Roof Peel, Mass-Differentiated Debris, Synced Refraction)"),
        ("road_06_967.png",  "t = 9.67 s  — Phase 4/5: Dust Veil & Timber Debris Crossing Road (No Rigid White Roof Blocks)"),
        ("road_07_1480.png", "t = 14.80 s — Phase 5: Aftermath (Cooled Dark Column, Valley Base Surge, Dark Road Wreckage & Skid Marks)"),
    ],
    cell_w=680, cell_h=382,
)

build_sheet(
    "r2_cmp_wave_3views.jpg",
    "FREE-CAM WAVE DIAGNOSTIC (t = 5.54 s, target [20, 5, -380], FOV 64 deg) — ROUND 1 vs ROUND 2",
    "BEFORE — Round 1 (1D Wall Window Clipping + fastTerrainH Gap)",
    "AFTER — Round 2 (Analytic Shell + Exact 512x512 Heightmap)",
    [
        ("wave_diag_1.png", "Diagnostic View 1: Free-Cam [160, 80, -380] -> [20, 5, -380]"),
        ("wave_diag_2.png", "Diagnostic View 2: Free-Cam [270, 132, -365] -> [20, 5, -380]"),
        ("wave_diag_3.png", "Diagnostic View 3: Free-Cam [100, 133, -250] -> [20, 5, -380]"),
    ],
    cell_w=760, cell_h=428,
)

build_sheet(
    "r2_cmp_btr_wheels.jpg",
    "BTR-80 CLOSE-UP DIAGNOSTIC (t = 14.80 s, [-2, 21.6, -30] -> [6.72, 21.5, -35.1], FOV 34 deg)",
    "BEFORE — Round 1 (Floating Wheels, Flat Grey Turret & Toys)",
    "AFTER — Round 2 (8-Wheel Ground Fit, Olive Armor, Black Tires)",
    [
        ("btr_side_1480.png", "Exact Reviewer Close-Up Pose at t = 14.80 s (Max Tire Bottom Clearance = -0.016 m; Zero Floating Gap)"),
    ],
    cell_w=860, cell_h=484,
)

build_sheet(
    "r2_cmp_overlook_forest.jpg",
    "OVERLOOK CAM 2 — FOREST DENSITY, TREELINE & MUSHROOM BASE SURGE: ROUND 1 vs ROUND 2",
    "BEFORE — Round 1 (425 Valley Trees, Straight Edge, Bright Late Stem)",
    "AFTER — Round 2 (2,750 Clustered Taiga, Unbroken Wave, Cooled Stem)",
    [
        ("overlook_01_120.png",  "t = 1.20 s  — Pre-Blast Valley & Clustered Boreal Taiga Forest (425 -> 2,750 trees)"),
        ("overlook_02_640.png",  "t = 6.40 s  — Full Unbroken Shockwave Arc Sweeping Valley Forest & Slopes"),
        ("overlook_03_1450.png", "t = 14.50 s — Flattened Forest Aftermath, Cooled Volcanic Column & Multi-Lobe Base Surge"),
    ],
    cell_w=760, cell_h=428,
)
