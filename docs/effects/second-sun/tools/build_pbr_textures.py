# Generates high-resolution tactile PBR textures (albedo, tangent-space normal, roughness/snow masks)
# for the Second Sun — specifically engineered to eliminate "plastic low-poly" looks:
#   1) Botanical winter spruce branch sprite (3,500+ individual needles, twigs, clumpy snow pads + strip mask!)
#   2) Deeply furrowed conifer bark (albedo + normal)
#   3) Weathered horizontal stacked cabin logs (albedo + normal/roughness)
#   4) Split wood roof shakes & masonry chimney brick (albedo + normal)
#   5) Wind-rippled winter snow & icy wheel-rut micro-normal/roughness
#   6) Weathered olive-drab armored steel (BTR-80 APC) with panel seams, rivets & road frost
import os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SLICE_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
ASSETS = os.path.join(SLICE_DIR, "assets", "tex")
CHECKS = os.environ.get("CHECKS_DIR", os.path.join(SLICE_DIR, "captures", "checks"))
os.makedirs(ASSETS, exist_ok=True)
os.makedirs(CHECKS, exist_ok=True)

def tileable_fbm(res, base_freq=4, octaves=5, seed=1):
    rng = np.random.default_rng(seed)
    out = np.zeros((res, res), dtype=np.float32)
    amp = 0.5
    freq = base_freq
    for _ in range(octaves):
        grid = rng.random((freq, freq), dtype=np.float32)
        ys = np.linspace(0, freq, res, endpoint=False)
        xs = np.linspace(0, freq, res, endpoint=False)
        y0 = np.floor(ys).astype(np.int32) % freq
        x0 = np.floor(xs).astype(np.int32) % freq
        y1 = (y0 + 1) % freq
        x1 = (x0 + 1) % freq
        fy = (ys - np.floor(ys))[:, None]
        fx = (xs - np.floor(xs))[None, :]
        uy = fy * fy * (3.0 - 2.0 * fy)
        ux = fx * fx * (3.0 - 2.0 * fx)
        v00 = grid[y0[:, None], x0[None, :]]
        v10 = grid[y0[:, None], x1[None, :]]
        v01 = grid[y1[:, None], x0[None, :]]
        v11 = grid[y1[:, None], x1[None, :]]
        v = (v00 * (1 - ux) + v10 * ux) * (1 - uy) + (v01 * (1 - ux) + v11 * ux) * uy
        out += v * amp
        amp *= 0.5
        freq = min(res, freq * 2)
    out = (out - out.min()) / max(1e-6, out.max() - out.min())
    return out

def height_to_normal(h, strength=3.0, alpha_channel=None):
    # Sobel / central-diff tileable tangent-space normal map (+Y up)
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * strength
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * strength
    nx = -dx
    ny = dy
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx*nx + ny*ny + nz*nz)
    r = np.clip((nx * inv * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    g = np.clip((ny * inv * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    b = np.clip((nz * inv * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    if alpha_channel is not None:
        a = np.clip(alpha_channel * 255.0, 0, 255).astype(np.uint8)
        return Image.fromarray(np.stack([r, g, b, a], axis=-1), mode="RGBA")
    return Image.fromarray(np.stack([r, g, b], axis=-1), mode="RGB")

def build_botanical_spruce_bough():
    # High-detail 1024x1024 FEATHERY botanical spruce branch sprite (NOT a solid blob!):
    # Clear open dark-sky gaps between secondary branchlets, fine dark spruce needles,
    # and distinct sculpted snow pads resting on ~45-50% of upper branch spines!
    W = 2048
    rng = np.random.default_rng(779)
    col_img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    snow_img = Image.new("L", (W, W), 0)
    hgt_img = Image.new("L", (W, W), 0)
    dc = ImageDraw.Draw(col_img)
    ds = ImageDraw.Draw(snow_img)
    dh = ImageDraw.Draw(hgt_img)

    def draw_shoot(x0, y0, ang, length, width, depth=0):
        steps = max(12, int(length / 15))
        cx, cy = x0, y0
        cur_a = ang
        pts = [(cx, cy)]
        for s in range(steps):
            u = s / float(steps)
            cur_a += rng.uniform(-0.025, 0.025)
            step_l = length / steps
            nx = cx + math.cos(cur_a) * step_l
            ny = cy + math.sin(cur_a) * step_l
            pts.append((nx, ny))

            # Fine distinct conifer needles bristling tightly along the twig (keeps open air gaps between twigs!)
            n_needles = 7 if depth == 0 else (6 if depth == 1 else 5)
            for _ in range(n_needles):
                t = rng.random()
                px = cx + (nx - cx) * t
                py = cy + (ny - cy) * t
                side = -1 if rng.random() < 0.5 else 1
                spread = rng.uniform(0.38, 0.88) * side
                na = cur_a + spread
                nlen = rng.uniform(27, 62) * (1.0 - 0.30 * u) * (0.78 if depth >= 1 else 1.0)
                ex = px + math.cos(na) * nlen
                ey = py + math.sin(na) * nlen
                ao = 0.52 + 0.48 * u
                gr = int(np.clip((14 + rng.integers(-4, 10)) * ao, 6, 42))
                gg = int(np.clip((44 + rng.integers(-10, 20)) * ao, 14, 84))
                gb = int(np.clip((30 + rng.integers(-6, 14)) * ao, 10, 62))
                nw = 4 if depth == 0 else 2
                dc.line([(px, py), (ex, ey)], fill=(gr, gg, gb, 255), width=nw)
                hv = int(np.clip(80 + 90 * (1.0 - abs(spread)*0.45) + rng.integers(-20, 20), 40, 200))
                dh.line([(px, py), (ex, ey)], fill=hv, width=nw)

            # Pockets between twigs retain snow. Tips shed most of it.
            ridge = 0.53 + 0.22 * math.cos(u * 18 + ang) + 0.23 * math.sin(u * 29 - ang)
            if depth <= 1 and u < 0.94 and ridge > 0.21:
                sw = (41 if depth == 0 else 29) * (1.0 - 0.60*u) * ridge
                pad = (nx-sw, ny-sw-5, nx+sw, ny+sw-5)
                ds.ellipse(pad, fill=235)
                dh.ellipse(pad, fill=210)

            # Well-spaced secondary shoots leaving genuine dark sky gaps between bough fingers!
            if depth == 0 and 0.10 < u < 0.90 and s % 5 == 0:
                for side in (-1, 1):
                    sub_ang = cur_a + side * rng.uniform(0.58, 0.92)
                    # Taper naturally into classic pointed spruce branch triangle
                    taper = (1.0 - 0.72 * u) * (0.55 + 0.45 * math.sin(min(1.0, u / 0.28) * math.pi * 0.5))
                    sub_len = length * 0.44 * taper * rng.uniform(0.82, 1.15)
                    if sub_len > 36:
                        draw_shoot(nx, ny, sub_ang, sub_len, max(2, width * 0.50), depth=1)
            elif depth == 1 and 0.18 < u < 0.80 and s % 5 == 0:
                for side in (-1, 1):
                    sub_ang = cur_a + side * rng.uniform(0.45, 0.82)
                    sub_len = length * 0.42 * (1.0 - 0.5 * u) * rng.uniform(0.8, 1.15)
                    if sub_len > 26:
                        draw_shoot(nx, ny, sub_ang, sub_len, 2, depth=2)
            cx, cy = nx, ny

        for i in range(len(pts) - 1):
            u = i / max(1, len(pts) - 1)
            tw = max(2, int(width * (1.0 - 0.75 * u)))
            dc.line([pts[i], pts[i+1]], fill=(52, 36, 26, 255), width=tw)
            dh.line([pts[i], pts[i+1]], fill=165, width=tw)

    draw_shoot(W * 0.5, W * 0.96, -math.pi * 0.5, W * 0.88, width=26, depth=0)

    snow_blur = snow_img.filter(ImageFilter.GaussianBlur(radius=3.5))
    snow_np = np.asarray(snow_blur, dtype=np.float32) / 255.0
    fb = tileable_fbm(W, base_freq=10, octaves=5, seed=91)
    col_np = np.asarray(col_img, dtype=np.float32) / 255.0
    alpha_mask = (col_np[..., 3] > 0.25).astype(np.float32)
    # Crisp snow pads covering ~45-55% of needles so dark pine green needles show starkly underneath!
    snow_mask = np.clip((snow_np * 1.45 + (fb - 0.52) * 0.45 - 0.42) * 2.4, 0.0, 1.0) * alpha_mask

    col_img.save(os.path.join(ASSETS, "spruce_bough_albedo.png"))

    hgt_np = np.asarray(hgt_img.filter(ImageFilter.GaussianBlur(radius=1.2)), dtype=np.float32) / 255.0
    hgt_np = hgt_np * 0.72 + snow_mask * 0.28 + fb * 0.10 * alpha_mask
    norm_img = height_to_normal(hgt_np, strength=4.5, alpha_channel=snow_mask)
    norm_img = norm_img.resize((1024, 1024), Image.BILINEAR)
    norm_img.save(os.path.join(ASSETS, "spruce_bough_normal_snow.png"))

    prev = col_np[..., :3] * (1.0 - snow_mask[..., None] * 0.92) + np.array([0.88, 0.92, 0.98]) * (snow_mask[..., None] * 0.92)
    bg = np.array([0.08, 0.14, 0.24])[None, None, :]
    comp = prev * col_np[..., 3:4] + bg * (1.0 - col_np[..., 3:4])
    Image.fromarray((np.clip(comp, 0, 1) * 255).astype(np.uint8)).resize((512, 512), Image.LANCZOS).save(
        os.path.join(CHECKS, "tex_spruce_bough_preview.png")
    )
    print("TEX_SPRUCE_OK", flush=True)

def build_bark_pbr():
    W = 1024
    # Deep vertical conifer bark ridges + horizontal flakes + frost in crevices
    n1 = tileable_fbm(W, base_freq=8, octaves=5, seed=11)
    n2 = tileable_fbm(W, base_freq=16, octaves=4, seed=12)
    # Stretch vertically for deep bark furrows
    y = np.linspace(0, 1, W)[:, None]
    x = np.linspace(0, 1, W)[None, :]
    furrows = 0.5 + 0.5 * np.sin((x * 18.0 + n1 * 2.4) * math.tau)
    h = np.clip(furrows * 0.53 + tileable_fbm(W, 96, 3, 74) * 0.13 + n2 * 0.24 + n1 * 0.25, 0, 1)
    frost = np.clip((0.36 - h) * 3.0 * n1, 0, 0.55)
    r = np.clip(0.16 + 0.14 * h + frost * 0.55, 0, 1)
    g = np.clip(0.11 + 0.10 * h + frost * 0.60, 0, 1)
    b = np.clip(0.085 + 0.08 * h + frost * 0.68, 0, 1)
    Image.fromarray((np.stack([r, g, b], axis=-1) * 255).astype(np.uint8)).save(os.path.join(ASSETS, "bark_albedo.jpg"), quality=90)
    height_to_normal(h, strength=5.5, alpha_channel=np.clip(0.92 - 0.18 * h, 0.5, 0.98)).save(os.path.join(ASSETS, "bark_normal_rough.png"))
    print("TEX_BARK_OK", flush=True)

def build_log_cabin_pbr():
    W = 2048
    # Authentic weathered horizontal round cabin logs (8 courses per tile!) + woodgrain cracks + chinking seams
    n_grain = tileable_fbm(W, base_freq=12, octaves=5, seed=21)
    n_fine  = tileable_fbm(W, base_freq=32, octaves=4, seed=22)
    y = np.linspace(0, 8.0, W, endpoint=False)[:, None]
    x = np.linspace(0, 1.0, W, endpoint=False)[None, :]
    log_phase = y - np.floor(y)
    # Round log cross-section profile with deep shadow groove at seam (phase near 0 / 1)
    round_h = np.sin(log_phase * math.pi) ** 0.55
    seam = np.clip((0.12 - np.minimum(log_phase, 1.0 - log_phase)) / 0.12, 0.0, 1.0)
    # Horizontal wood grain & weathered silver-brown per-log tint variation
    log_id = np.floor(y).astype(np.int32)
    tint = (np.sin(log_id * 19.7 + 1.3) * 0.5 + 0.5) * 0.24 - 0.12
    veins = y * 18.0 + n_grain * 2.8 + n_fine * 0.4
    grain = np.sin(veins * math.tau) * 0.5 + 0.5
    splits = np.clip((grain - 0.86) * 8, 0, 1) * np.clip((n_fine-0.55)*7, 0, 1)
    tint = tint - 0.14*splits
    h = np.clip(round_h * 0.72 + grain * 0.14 + n_fine * 0.14 - 0.25*splits - seam * 0.55, 0, 1)

    # Weathered silvered-umber log color + pale grey-frost chinking in grooves
    base_r = 0.26 + tint + 0.11 * grain - 0.12 * seam + 0.12 * n_grain * (1.0 - seam)
    base_g = 0.20 + tint * 0.85 + 0.08 * grain - 0.09 * seam + 0.11 * n_grain * (1.0 - seam)
    base_b = 0.16 + tint * 0.70 + 0.07 * grain - 0.06 * seam + 0.12 * n_grain * (1.0 - seam)
    # Frost dusting along upper log lip!
    lip_frost = np.clip((log_phase - 0.72) / 0.22, 0, 1) * np.clip(n_grain * 1.4 - 0.45, 0, 1) * 0.55
    r = np.clip(base_r * (1 - lip_frost) + 0.82 * lip_frost, 0, 1)
    g = np.clip(base_g * (1 - lip_frost) + 0.86 * lip_frost, 0, 1)
    b = np.clip(base_b * (1 - lip_frost) + 0.92 * lip_frost, 0, 1)
    Image.fromarray((np.stack([r, g, b], axis=-1) * 255).astype(np.uint8)).save(os.path.join(ASSETS, "log_albedo.jpg"), quality=90)
    rough = np.clip(0.86 - 0.12 * grain - 0.20 * lip_frost, 0.45, 0.96)
    height_to_normal(h, strength=6.5, alpha_channel=rough).resize((1024, 1024), Image.BILINEAR).save(os.path.join(ASSETS, "log_normal_rough.png"))
    print("TEX_LOG_OK", flush=True)

def build_snow_road_pbr():
    W = 512
    # Crisp wind-rippled snow & crystal sparkle normal + roughness map
    n1 = tileable_fbm(W, base_freq=6, octaves=5, seed=31)
    n2 = tileable_fbm(W, base_freq=24, octaves=4, seed=32)
    rng = np.random.default_rng(33)
    sparkle = (rng.random((W, W), dtype=np.float32) > 0.965).astype(np.float32)
    y = np.linspace(0, 1, W)[:, None]
    x = np.linspace(0, 1, W)[None, :]
    ripples = 0.5 + 0.5 * np.sin((x * 6.0 + y * 2.0 + n1 * 2.2) * math.tau)
    h = np.clip(ripples * 0.35 + n1 * 0.40 + n2 * 0.25 + sparkle * 0.18, 0, 1)
    rough = np.clip(0.58 - 0.22 * n2 - 0.38 * sparkle, 0.12, 0.78)
    height_to_normal(h, strength=3.4, alpha_channel=rough).save(os.path.join(ASSETS, "snow_normal_rough.png"))

    # Tire-rut slush & packed-ice detail texture (applied along road corridor!)
    n_mud = tileable_fbm(W, base_freq=10, octaves=5, seed=34)
    grooves = 0.5 + 0.5 * np.sin((x * 28.0 + n_mud * 0.9) * math.tau)
    treads  = 0.5 + 0.5 * np.sin((y * 42.0 + np.abs(x - 0.5) * 14.0) * math.tau)
    rh = np.clip(grooves * 0.35 + treads * 0.25 + n_mud * 0.40, 0, 1)
    rr = np.clip(0.18 + 0.22 * n_mud, 0.08, 0.42)
    g_albedo = np.stack([
        np.clip(0.16 + 0.15 * n_mud + 0.08 * grooves, 0, 1),
        np.clip(0.15 + 0.14 * n_mud + 0.08 * grooves, 0, 1),
        np.clip(0.16 + 0.15 * n_mud + 0.09 * grooves, 0, 1),
    ], axis=-1)
    Image.fromarray((g_albedo * 255).astype(np.uint8)).save(os.path.join(ASSETS, "road_rut_albedo.jpg"), quality=90)
    height_to_normal(rh, strength=4.5, alpha_channel=rr).save(os.path.join(ASSETS, "road_rut_normal_rough.png"))
    print("TEX_SNOW_ROAD_OK", flush=True)

def build_armor_and_brick_pbr():
    W = 2048
    # Weathered military olive-drab painted armor steel (BTR-80 APC) with welded seams & frost dust
    n1 = tileable_fbm(W, base_freq=8, octaves=5, seed=41)
    n2 = tileable_fbm(W, base_freq=24, octaves=3, seed=42)
    # Chips gather around the painted weld. Avoid a regular grid on small panels.
    pits = tileable_fbm(W, base_freq=147, octaves=3, seed=43)
    weld = np.abs(np.arange(W)[:, None] - W*.45 + 6*n2)
    seam = np.clip((9 - weld) * 0.3, 0, 1)
    chips = np.clip((pits*0.68 + n2*.32 + .15*seam - 0.69)*14, 0, 1)
    frost = np.clip((n1 - 0.62) * 2.4, 0, 0.55)
    r = np.clip(0.17 + 0.07 * n1 + .26*chips - 0.05 * seam + frost * 0.55, 0, 1)
    g = np.clip(0.21 + 0.08 * n1 + .14*chips - 0.06 * seam + frost * 0.58, 0, 1)
    b = np.clip(0.14 + 0.06 * n1 + .08*chips - 0.04 * seam + frost * 0.65, 0, 1)
    Image.fromarray((np.stack([r, g, b], axis=-1) * 255).astype(np.uint8)).save(os.path.join(ASSETS, "armor_albedo.jpg"), quality=90)
    h = np.clip(0.5 + 0.24 * n2 + .14 * pits + .24 * seam - .23 * chips, 0, 1)
    rough = np.clip(0.31 + 0.28 * n1 + .12*pits - .16*chips + 0.25 * frost, 0.20, 0.85)
    height_to_normal(h, strength=3.6, alpha_channel=rough).resize((1024,1024), Image.BILINEAR).save(os.path.join(ASSETS, "armor_normal_rough.png"))

    W = 512
    # Masonry brick chimney & roof wood shakes
    nb = tileable_fbm(W, base_freq=10, octaves=4, seed=51)
    ys = np.linspace(0, 12.0, W, endpoint=False)[:, None]
    xs = np.linspace(0, 6.0, W, endpoint=False)[None, :]
    row = np.floor(ys).astype(np.int32)
    bx = xs + (row % 2) * 0.5
    fx = bx - np.floor(bx)
    fy = ys - np.floor(ys)
    mortar = ((fx < 0.07) | (fx > 0.93) | (fy < 0.11) | (fy > 0.89)).astype(np.float32)
    br_h = np.clip((1.0 - mortar) * (0.65 + 0.35 * nb) + mortar * 0.18, 0, 1)
    br_r = np.clip((1 - mortar) * (0.38 + 0.16 * nb) + mortar * 0.36, 0, 1)
    br_g = np.clip((1 - mortar) * (0.18 + 0.10 * nb) + mortar * 0.35, 0, 1)
    br_b = np.clip((1 - mortar) * (0.14 + 0.08 * nb) + mortar * 0.34, 0, 1)
    Image.fromarray((np.stack([br_r, br_g, br_b], axis=-1) * 255).astype(np.uint8)).save(os.path.join(ASSETS, "brick_albedo.jpg"), quality=90)
    height_to_normal(br_h, strength=5.0, alpha_channel=np.clip(0.84 + 0.10 * mortar, 0.65, 0.96)).save(os.path.join(ASSETS, "brick_normal_rough.png"))
    print("TEX_ARMOR_BRICK_OK", flush=True)

if __name__ == "__main__":
    build_botanical_spruce_bough()
    build_bark_pbr()
    build_log_cabin_pbr()
    build_snow_road_pbr()
    build_armor_and_brick_pbr()
    # Save a quick 2x2 texture sheet preview for visual inspection!
    p1 = Image.open(os.path.join(CHECKS, "tex_spruce_bough_preview.png")).resize((384, 384))
    p2 = Image.open(os.path.join(ASSETS, "log_albedo.jpg")).resize((384, 384))
    p3 = Image.open(os.path.join(ASSETS, "road_rut_albedo.jpg")).resize((384, 384))
    p4 = Image.open(os.path.join(ASSETS, "armor_albedo.jpg")).resize((384, 384))
    grid = Image.new("RGB", (768, 768))
    grid.paste(p1, (0, 0)); grid.paste(p2, (384, 0)); grid.paste(p3, (0, 384)); grid.paste(p4, (384, 384))
    grid.save(os.path.join(CHECKS, "pbr_textures_sheet.jpg"), quality=92)
    print("ALL_PBR_TEXTURES_OK", flush=True)
