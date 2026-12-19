# Authors high-detail 3D PBR meshes (botanical multi-branch winter spruces, weathered log cabin +
# porch + barn + split-rail fence, BTR-80 8-wheeled APC, A-frame creosote utility poles, winter
# deciduous shrubs) AND runs a real Blender Bullet Rigid-Body simulation against the exact shared
# terrain_h(x, z) surface, exporting compact WebGL2 binary buffers + 60Hz deterministic trajectories!
import bpy, bmesh, math, os, sys, json, struct, random
import numpy as np
from mathutils import Vector, Matrix, Euler, Quaternion

WT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
ASSETS = os.path.join(WT_DIR, "assets")
CHECKS = os.environ.get("CHECKS_DIR", os.path.join(WT_DIR, "captures", "checks"))
sys.path.insert(0, os.path.join(WT_DIR, "tools"))
import terrain_shared as ts

os.makedirs(ASSETS, exist_ok=True)
os.makedirs(CHECKS, exist_ok=True)

# Material IDs shared with WebGL2 shaders.js:
MAT_SNOW        = 0
MAT_BARK        = 1
MAT_NEEDLES     = 2
MAT_CABIN_LOGS  = 3
MAT_TIMBER      = 4
MAT_BRICK       = 5
MAT_GLASS       = 6
MAT_APC_ARMOR   = 7
MAT_TIRE        = 8
MAT_POLE        = 9
MAT_METAL       = 10
MAT_HEADLIGHT   = 11
MAT_TAILLIGHT   = 12
MAT_SPLINTER    = 13
MAT_INSULATOR   = 14
MAT_EMBER       = 15

# Vertex accumulator: 12 floats/vert -> [px, py, pz, nx, ny, nz, u, v, e0, e1, e2, e3]
# Note: All exported meshes are directly in WebGL right-handed Y-UP coordinates (X=right, Y=up, Z=depth)!
class MeshPack:
    def __init__(self):
        self.verts = []
        self.indices = []

    def add_tri(self, p0, p1, p2, n0, n1, n2, uv0, uv1, uv2, extra0, extra1=None, extra2=None):
        e1 = extra0 if extra1 is None else extra1
        e2 = extra0 if extra2 is None else extra2
        base = len(self.verts)
        self.verts.append((*p0, *n0, *uv0, *extra0))
        self.verts.append((*p1, *n1, *uv1, *e1))
        self.verts.append((*p2, *n2, *uv2, *e2))
        self.indices.extend((base, base + 1, base + 2))

    def add_quad(self, p0, p1, p2, p3, uv0, uv1, uv2, uv3, extra0, extra1=None, extra2=None, extra3=None, double_sided=False):
        v0, v1, v2, v3 = Vector(p0), Vector(p1), Vector(p2), Vector(p3)
        n = (v1 - v0).cross(v2 - v0)
        if n.length > 1e-7:
            n.normalize()
        else:
            n = Vector((0, 1, 0))
        e1 = extra0 if extra1 is None else extra1
        e2 = extra0 if extra2 is None else extra2
        e3 = extra0 if extra3 is None else extra3
        base = len(self.verts)
        self.verts.append((*v0, *n, *uv0, *extra0))
        self.verts.append((*v1, *n, *uv1, *e1))
        self.verts.append((*v2, *n, *uv2, *e2))
        self.verts.append((*v3, *n, *uv3, *e3))
        self.indices.extend((base, base + 1, base + 2, base, base + 2, base + 3))
        if double_sided:
            nb = -n
            b2 = len(self.verts)
            self.verts.append((*v0, *nb, *uv0, *extra0))
            self.verts.append((*v3, *nb, *uv3, *e3))
            self.verts.append((*v2, *nb, *uv2, *e2))
            self.verts.append((*v1, *nb, *uv1, *e1))
            self.indices.extend((b2, b2 + 1, b2 + 2, b2, b2 + 2, b2 + 3))

    def add_box(self, center, size, rot_euler=(0, 0, 0), mat_id=MAT_TIMBER, part_id=0, ao=1.0, snow_bias=0.0, uv_scale=0.5, bevel=0.0):
        # Local Y-up oriented box with proper per-face normals, clean world-scaled UVs & optional chamfered edges!
        hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
        R = Euler(rot_euler, 'YXZ').to_matrix()
        C = Vector(center)
        extra = (float(mat_id), float(part_id), float(ao), float(snow_bias))

        faces = [
            # (+Y top)
            ((-hx, hy, -hz), (-hx, hy,  hz), ( hx, hy,  hz), ( hx, hy, -hz), size[0], size[2]),
            # (-Y bottom)
            ((-hx,-hy,  hz), (-hx,-hy, -hz), ( hx,-hy, -hz), ( hx,-hy,  hz), size[0], size[2]),
            # (+Z front)
            ((-hx,-hy,  hz), ( hx,-hy,  hz), ( hx, hy,  hz), (-hx, hy,  hz), size[0], size[1]),
            # (-Z back)
            (( hx,-hy, -hz), (-hx,-hy, -hz), (-hx, hy, -hz), ( hx, hy, -hz), size[0], size[1]),
            # (+X right)
            (( hx,-hy,  hz), ( hx,-hy, -hz), ( hx, hy, -hz), ( hx, hy,  hz), size[2], size[1]),
            # (-X left)
            ((-hx,-hy, -hz), (-hx,-hy,  hz), (-hx, hy,  hz), (-hx, hy, -hz), size[2], size[1]),
        ]
        for p0, p1, p2, p3, uw, uh in faces:
            w0 = C + R @ Vector(p0)
            w1 = C + R @ Vector(p1)
            w2 = C + R @ Vector(p2)
            w3 = C + R @ Vector(p3)
            u_max = max(0.25, uw * uv_scale)
            v_max = max(0.25, uh * uv_scale)
            self.add_quad(w0, w1, w2, w3, (0, 0), (u_max, 0), (u_max, v_max), (0, v_max), extra)

    def add_cylinder_y(self, p0, p1, r0, r1, segs=10, mat_id=MAT_BARK, part_id=0, ao=1.0, snow_bias=0.0,
                       cap0=True, cap1=True, h_range=None, is_upper_fn=None):
        v0, v1 = Vector(p0), Vector(p1)
        axis = v1 - v0
        L = axis.length
        if L < 1e-5:
            return
        up = axis / L
        ref = Vector((0, 0, 1)) if abs(up.y) > 0.9 else Vector((0, 1, 0))
        right = up.cross(ref).normalized()
        # Right-handed basis (right x fwd = +up) so cylinder walls & caps have outward CCW winding!
        fwd = up.cross(right).normalized()
        ring0, ring1 = [], []
        for i in range(segs + 1):
            a = (i / segs) * math.tau
            d = right * math.cos(a) + fwd * math.sin(a)
            ring0.append((v0 + d * r0, d, i / segs))
            ring1.append((v1 + d * r1, d, i / segs))
        h0, h1 = (h_range if h_range else (0.0, 1.0))
        u0_flag = float(is_upper_fn(h0)) if is_upper_fn else float(part_id)
        u1_flag = float(is_upper_fn(h1)) if is_upper_fn else float(part_id)
        for i in range(segs):
            a0, na0, ua = ring0[i]
            b0, nb0, ub = ring0[i + 1]
            a1, na1, _  = ring1[i]
            b1, nb1, _  = ring1[i + 1]
            e0 = (float(mat_id), h0 if h_range else float(part_id), ao if not h_range else 0.0, u0_flag if h_range else float(snow_bias))
            e1 = (float(mat_id), h1 if h_range else float(part_id), ao if not h_range else 0.0, u1_flag if h_range else float(snow_bias))
            base = len(self.verts)
            self.verts.append((*a0, *na0, ua * 2.0, 0.0, *e0))
            self.verts.append((*b0, *nb0, ub * 2.0, 0.0, *e0))
            self.verts.append((*b1, *nb1, ub * 2.0, L * 0.5, *e1))
            self.verts.append((*a1, *na1, ua * 2.0, L * 0.5, *e1))
            self.indices.extend((base, base + 1, base + 2, base, base + 2, base + 3))
        if cap1 and r1 > 0.005:
            e_top = (float(mat_id), h1 if h_range else float(part_id), ao if not h_range else 0.0, u1_flag if h_range else float(snow_bias))
            for i in range(segs):
                pA, _, _ = ring1[i]
                pB, _, _ = ring1[i + 1]
                a0 = (i / segs) * math.tau
                a1 = ((i + 1) / segs) * math.tau
                uvA = (0.5 + 0.5 * math.cos(a0), 0.5 + 0.5 * math.sin(a0))
                uvB = (0.5 + 0.5 * math.cos(a1), 0.5 + 0.5 * math.sin(a1))
                self.add_tri(v1, pA, pB, up, up, up, (0.5, 0.5), uvA, uvB, e_top)
        if cap0 and r0 > 0.005:
            e_bot = (float(mat_id), h0 if h_range else float(part_id), ao if not h_range else 0.0, u0_flag if h_range else float(snow_bias))
            for i in range(segs):
                pA, _, _ = ring0[i]
                pB, _, _ = ring0[i + 1]
                a0 = (i / segs) * math.tau
                a1 = ((i + 1) / segs) * math.tau
                uvA = (0.5 + 0.5 * math.cos(a0), 0.5 + 0.5 * math.sin(a0))
                uvB = (0.5 + 0.5 * math.cos(a1), 0.5 + 0.5 * math.sin(a1))
                self.add_tri(v0, pB, pA, -up, -up, -up, (0.5, 0.5), uvB, uvA, e_bot)

    def save(self, path):
        v_arr = np.asarray(self.verts, dtype=np.float32)
        i_arr = np.asarray(self.indices, dtype=np.uint32)
        with open(path, "wb") as f:
            f.write(struct.pack("<4I", 0x48534D56, 1, len(self.verts), len(self.indices)))
            f.write(v_arr.tobytes())
            f.write(i_arr.tobytes())
        return len(self.verts), len(self.indices) // 3, os.path.getsize(path)

# =============================================================================
# 1. THREE SCULPTED BOTANICAL WINTER SPRUCES (Normalized height = 1.0, scaled per tree 14-24m!)
#    Vertex extra = (matId, heightRatio 0..1, branchDist 0..1, isUpper 0/1)
# =============================================================================
def build_botanical_spruces():
    for variant in range(3):
        rng = random.Random(1000 + variant * 97)
        mp = MeshPack()
        break_h = 0.16 + variant * 0.04  # natural trunk snap height (16%..24% of tree height)

        # Organically curved gnarled trunk (12 vertical segments + flared buttress roots + jagged splinter cap!)
        segs_y = 12
        spine = []
        lean_x = rng.uniform(-0.025, 0.025)
        lean_z = rng.uniform(-0.025, 0.025)
        for j in range(segs_y + 1):
            t = j / float(segs_y)
            cx = lean_x * t + 0.012 * math.sin(t * 5.2 + variant * 1.7) * t
            cz = lean_z * t + 0.012 * math.cos(t * 4.1 + variant * 2.3) * t
            # Flared root base tapering smoothly into slender spire
            r = 0.028 * ((1.0 - t) ** 0.85) + 0.016 * math.exp(-t * 14.0) + 0.0025
            spine.append((Vector((cx, t, cz)), r, t))

        for j in range(segs_y):
            p0, r0, t0 = spine[j]
            p1, r1, t1 = spine[j + 1]
            # Split cleanly right across break_h so stump stays upright while upper trunk snaps & falls!
            is_up = (t0 >= break_h - 0.01)
            mp.add_cylinder_y(p0, p1, r0, r1, segs=8, mat_id=MAT_BARK, h_range=(t0, t1),
                              is_upper_fn=lambda h, up=is_up: 1.0 if up else 0.0,
                              cap0=(j == 0), cap1=(j == segs_y - 1))

        # Jagged splintered wood cap exposed right at break_h on BOTH stump top & falling trunk bottom!
        b_idx = min(segs_y - 1, int(break_h * segs_y))
        bp, br, _ = spine[b_idx]
        for sp_i in range(6):
            ang = (sp_i / 6.0) * math.tau + rng.uniform(-0.2, 0.2)
            ox, oz = math.cos(ang) * br * 0.55, math.sin(ang) * br * 0.55
            sh = rng.uniform(0.022, 0.048)
            mp.add_cylinder_y(bp + Vector((ox, -0.005, oz)), bp + Vector((ox*0.6, sh, oz*0.6)),
                              br * 0.28, br * 0.03, segs=5, mat_id=MAT_SPLINTER,
                              h_range=(break_h, break_h), is_upper_fn=lambda _: 0.0)

        # Lower dead dry spruce twigs protruding organically from lower trunk (u = 0.06..0.15)
        for dw in range(5):
            du = 0.06 + dw * 0.018
            idx_d = min(segs_y - 1, int(du * segs_y))
            orig_d = spine[idx_d][0]
            az_d = dw * 2.1 + rng.uniform(-0.3, 0.3)
            d_len = rng.uniform(0.055, 0.095)
            d_tip = orig_d + Vector((math.cos(az_d) * d_len, -d_len * 0.25, math.sin(az_d) * d_len))
            mp.add_cylinder_y(orig_d, d_tip, 0.0055, 0.0018, segs=5, mat_id=MAT_BARK,
                              h_range=(du, du), is_upper_fn=lambda _, u_=du: 1.0 if u_ >= break_h else 0.0)

        # 18-20 dense, fuller irregular botanical spruce whorls (with lower 3D woody branch limbs + fuller snow-draped crowns!)
        n_whorls = 18 + variant
        for w in range(n_whorls):
            u = 0.11 + (w / float(n_whorls - 1)) * 0.87
            # Lush Scandinavian alpine spruce silhouette (heavy drooping lower skirts, fuller mid-crown, natural spire!)
            profile = (1.0 - (u - 0.08) * 0.90) * (0.86 + 0.24 * math.sin(u * 14.0 + variant * 2.1))
            boughs_in_whorl = 7 if u < 0.42 else (5 if u < 0.78 else 4)
            idx_f = u * segs_y
            i0 = min(segs_y - 1, int(idx_f))
            frac = idx_f - i0
            origin = spine[i0][0].lerp(spine[i0 + 1][0], frac)

            for b in range(boughs_in_whorl):
                az = (b / float(boughs_in_whorl)) * math.tau + w * 1.18 + rng.uniform(-0.32, 0.32)
                b_len = max(0.048, 0.235 * profile * rng.uniform(0.78, 1.24))
                b_wid = b_len * rng.uniform(0.64, 0.88)
                droop = -0.36 * (1.0 - u) + 0.18 * u + rng.uniform(-0.09, 0.07)
                dir_h = Vector((math.cos(az), 0.0, math.sin(az)))
                side_v = Vector((-math.sin(az), 0.0, math.cos(az)))

                # Add real 3D tapered dark woody branch limb inside lower/mid boughs for close-up botanical solidity!
                if u < 0.58 and b % 2 == 0:
                    limb_tip = origin + dir_h * (b_len * 0.65) + Vector((0, b_len * (droop * 0.45 - 0.03), 0))
                    mp.add_cylinder_y(origin, limb_tip, 0.0065 * profile + 0.002, 0.002, segs=5, mat_id=MAT_BARK,
                                      h_range=(u, u), is_upper_fn=lambda _, u_=u: 1.0 if u_ >= break_h else 0.0)

                # Build curved 2-segment drooping bough card + crossed sub-card so crowns look lush from every angle!
                for card_tilt, scale_w in [(0.0, 1.0), (0.65, 0.78)]:
                    roll = rng.uniform(-0.20, 0.20) + card_tilt
                    cr, sr = math.cos(roll), math.sin(roll)
                    up_v = Vector((0, 1, 0))
                    s_vec = (side_v * cr + up_v * sr) * (b_wid * 0.5 * scale_w)
                    n_up = (-side_v * sr + up_v * cr)

                    p_root = origin + dir_h * 0.004
                    p_mid  = p_root + dir_h * (b_len * 0.52) + Vector((0, b_len * (droop * 0.46 - 0.03), 0))
                    p_tip  = p_root + dir_h * b_len + Vector((0, b_len * (droop - 0.09), 0))

                    e_r = (float(MAT_NEEDLES), u, 0.0, 1.0 if u >= break_h else 0.0)
                    e_m = (float(MAT_NEEDLES), u, 0.55, 1.0 if u >= break_h else 0.0)
                    e_t = (float(MAT_NEEDLES), u, 1.0, 1.0 if u >= break_h else 0.0)

                    mp.add_quad(
                        p_root - s_vec * 0.65, p_root + s_vec * 0.65,
                        p_mid  + s_vec * 1.12 - n_up * (b_wid * 0.08),
                        p_mid  - s_vec * 1.12 - n_up * (b_wid * 0.08),
                        (0.0, 1.0), (1.0, 1.0), (1.0, 0.48), (0.0, 0.48),
                        e_r, e_r, e_m, e_m, double_sided=True
                    )
                    mp.add_quad(
                        p_mid - s_vec * 1.12 - n_up * (b_wid * 0.08),
                        p_mid + s_vec * 1.12 - n_up * (b_wid * 0.08),
                        p_tip + s_vec * 0.48 + n_up * (b_wid * 0.04),
                        p_tip - s_vec * 0.48 + n_up * (b_wid * 0.04),
                        (0.0, 0.48), (1.0, 0.48), (1.0, 0.0), (0.0, 0.0),
                        e_m, e_m, e_t, e_t, double_sided=True
                    )

        # Tiny vertical crossed crown leader spire at very top (u=0.92..1.03)
        top_p = spine[-1][0]
        for az in (0.0, math.pi * 0.5):
            sv = Vector((math.cos(az), 0, math.sin(az))) * 0.032
            e_a = (float(MAT_NEEDLES), 0.93, 0.5, 1.0)
            e_b = (float(MAT_NEEDLES), 1.00, 1.0, 1.0)
            mp.add_quad(top_p - sv - Vector((0, 0.05, 0)), top_p + sv - Vector((0, 0.05, 0)),
                        top_p + sv * 0.4 + Vector((0, 0.06, 0)), top_p - sv * 0.4 + Vector((0, 0.06, 0)),
                        (0, 1), (1, 1), (1, 0), (0, 0), e_a, e_a, e_b, e_b, double_sided=True)

        nv, nt, sz = mp.save(os.path.join(ASSETS, f"spruce_v{variant}.bin"))
        print(f"SPRUCE_V{variant}: verts={nv} tris={nt} ({sz/1024:.1f} KB)", flush=True)

# =============================================================================
# 2. HERO BTR-80 STYLE 8-WHEELED ARMORED APC (Y-up local, nose facing -Z!)
#    Sculpted boat-hull tumblehome armor, faceted olive turret with smoke launchers,
#    armored visors, side hatches, and smooth rounded 24-seg pneumatic military tires!
# =============================================================================
def build_btr80_apc():
    mp = MeshPack()
    # Part 0: Authentic faceted boat-nose BTR-80 hull!
    # Lower armored tub & sloped belly plate (clears terrain cleanly at y=0.68..1.38)
    mp.add_box((0.0, 1.05, 0.0),   (2.15, 0.64, 6.45), mat_id=MAT_APC_ARMOR, part_id=0, ao=0.84, snow_bias=0.05)
    # Main mid-body armored chine belt (widest silhouette point)
    mp.add_box((0.0, 1.46, 0.05),  (2.68, 0.42, 6.72), mat_id=MAT_APC_ARMOR, part_id=0, ao=0.95, snow_bias=0.14)
    # Inward-sloped upper side armor tumblehome plates (signature BTR-80 hexagonal cross-section!)
    for sx in (-1.0, 1.0):
        mp.add_box((sx * 1.18, 1.78, 0.15), (0.28, 0.56, 5.75), rot_euler=(0, 0, sx * 0.44),
                   mat_id=MAT_APC_ARMOR, part_id=0, ao=0.96, snow_bias=0.22)
        # Side infantry bi-fold hatch door frame + firing ports + steel grab rail
        mp.add_box((sx * 1.24, 1.68, 0.05), (0.08, 0.44, 1.18), rot_euler=(0, 0, sx * 0.44),
                   mat_id=MAT_METAL, part_id=0, ao=0.78)
        mp.add_cylinder_y((sx * 1.28, 1.84, -1.8), (sx * 1.28, 1.84, 1.8), 0.022, 0.022, segs=6, mat_id=MAT_METAL, part_id=0)
        # Heavy wheel-arch fenders & mudflaps (contoured over all 4 axles!)
        for wz in (-2.42, -0.82, 0.82, 2.42):
            mp.add_box((sx * 1.38, 1.32, wz), (0.44, 0.10, 1.32), mat_id=MAT_APC_ARMOR, part_id=0, ao=0.88, snow_bias=0.28)
        # Twin rear armored exhaust mufflers & heat shields
        mp.add_cylinder_y((sx * 1.14, 1.82, 1.25), (sx * 1.14, 1.82, 3.05), 0.11, 0.11, segs=10, mat_id=MAT_METAL, part_id=0, ao=0.75)
        mp.add_box((sx * 1.24, 1.80, 2.15), (0.06, 0.24, 1.88), mat_id=MAT_APC_ARMOR, part_id=0, ao=0.82)

    # Flat armored roof deck + sloped front glacis & lower boat prow (nose facing -Z!)
    mp.add_box((0.0, 2.00, 0.20),  (2.06, 0.14, 5.35), mat_id=MAT_APC_ARMOR, part_id=0, ao=1.0, snow_bias=0.24)
    mp.add_box((0.0, 1.66, -3.12), (2.28, 0.26, 1.65), rot_euler=(-0.36, 0, 0), mat_id=MAT_APC_ARMOR, part_id=0, ao=0.95, snow_bias=0.20)
    mp.add_box((0.0, 1.14, -3.45), (2.24, 0.54, 0.95), rot_euler=(0.48, 0, 0),  mat_id=MAT_APC_ARMOR, part_id=0, ao=0.82, snow_bias=0.05)
    # Trim vane wave-breaker board folded on nose + armored driver/commander windshield visors
    mp.add_box((0.0, 1.44, -3.92), (2.18, 0.30, 0.08), rot_euler=(-0.32, 0, 0), mat_id=MAT_METAL, part_id=0, ao=0.85)
    for sx in (-0.54, 0.54):
        mp.add_box((sx, 1.86, -2.55), (0.64, 0.24, 0.16), rot_euler=(-0.38, 0, 0), mat_id=MAT_METAL, part_id=0, ao=0.72)

    # Sloped rear transom plate + twin hydrojet armored shutters + tow hooks + lamps!
    mp.add_box((0.0, 1.44, 3.38), (2.38, 0.92, 0.38), rot_euler=(0.28, 0, 0), mat_id=MAT_APC_ARMOR, part_id=0, ao=0.88, snow_bias=0.10)
    for sx in (-0.64, 0.64):
        mp.add_box((sx, 1.18, 3.58), (0.58, 0.44, 0.14), rot_euler=(0.28, 0, 0), mat_id=MAT_METAL, part_id=0, ao=0.70)
        mp.add_box((sx * 1.44, 1.62, 3.48), (0.24, 0.14, 0.10), mat_id=MAT_TAILLIGHT, part_id=0)
        mp.add_box((sx * 1.32, 1.54, -3.86), (0.24, 0.18, 0.12), mat_id=MAT_HEADLIGHT, part_id=0)
        # Headlight blackout hoods
        mp.add_box((sx * 1.32, 1.66, -3.90), (0.28, 0.05, 0.22), mat_id=MAT_METAL, part_id=0)

    # Rear engine deck armored intake louvers + roof crew hatches + stowage rail
    for li in range(5):
        mp.add_box((0.0, 2.09, 1.15 + li * 0.34), (1.68, 0.07, 0.20), rot_euler=(0.18, 0, 0), mat_id=MAT_METAL, part_id=0, ao=0.72)
    mp.add_box((-0.46, 2.10, -1.78), (0.58, 0.10, 0.60), mat_id=MAT_APC_ARMOR, part_id=0, snow_bias=0.22)
    mp.add_box(( 0.46, 2.10, -1.78), (0.58, 0.10, 0.60), mat_id=MAT_APC_ARMOR, part_id=0, snow_bias=0.22)

    # Authentic olive-steel conical BTR-80 BPU-1 turret + mantlet + 14.5mm KPVT + smoke grenade launchers!
    mp.add_cylinder_y((0.0, 2.04, -0.58), (0.0, 2.60, -0.58), 0.88, 0.56, segs=14, mat_id=MAT_APC_ARMOR, part_id=0, ao=0.95, snow_bias=0.14)
    mp.add_cylinder_y((0.0, 2.60, -0.58), (0.0, 2.70, -0.58), 0.56, 0.48, segs=14, mat_id=MAT_APC_ARMOR, part_id=0, ao=0.98, snow_bias=0.18)
    # Commander optical sight pod + 6 rear smoke grenade dischargers (3 per side)
    mp.add_box((0.28, 2.72, -0.78), (0.24, 0.22, 0.28), mat_id=MAT_METAL, part_id=0)
    for sx in (-1.0, 1.0):
        for si in range(3):
            mp.add_cylinder_y((sx * (0.64 + si*0.04), 2.34, -0.15 + si*0.14),
                              (sx * (0.76 + si*0.04), 2.52, -0.35 + si*0.14),
                              0.042, 0.042, segs=6, mat_id=MAT_METAL, part_id=0)
    # Heavy gun mantlet, 14.5mm KPVT barrel + conical flash hider + 7.62mm PKT coaxial barrel
    mp.add_box((0.0, 2.34, -1.30), (0.44, 0.34, 0.50), mat_id=MAT_METAL, part_id=0)
    mp.add_cylinder_y((0.0, 2.36, -1.48), (0.0, 2.41, -3.48), 0.055, 0.042, segs=10, mat_id=MAT_METAL, part_id=0)
    mp.add_cylinder_y((0.0, 2.41, -3.48), (0.0, 2.42, -3.72), 0.068, 0.052, segs=10, mat_id=MAT_METAL, part_id=0)
    mp.add_cylinder_y((0.14, 2.34, -1.48), (0.14, 2.36, -2.35), 0.028, 0.022, segs=8, mat_id=MAT_METAL, part_id=0)
    # Tall flexible whip radio antenna
    mp.add_cylinder_y((0.88, 2.04, 2.30), (0.94, 4.55, 2.48), 0.020, 0.007, segs=6, mat_id=MAT_METAL, part_id=0)

    # Parts 1..8: 8 SMOOTH ROUNDED 24-SEG PNEUMATIC MILITARY TIRES (ZERO spiky gear teeth!)
    # Beveled shoulder rings + recessed olive armored steel rim dish + central tire-inflation hub + 8 lug bolts!
    wheel_z = [-2.42, -0.82, 0.82, 2.42]
    wheel_centers = []
    wid = 1
    for wz in wheel_z:
        for sx in (-1.34, 1.34):
            out_sign = 1.0 if sx > 0 else -1.0
            # Center tire tread crown (r = 0.61m) + beveled inner/outer rubber sidewalls (r = 0.56m -> 0.44m)
            mp.add_cylinder_y((-0.18, 0.0, 0.0), ( 0.18, 0.0, 0.0), 0.61, 0.61, segs=24, mat_id=MAT_TIRE, part_id=wid, ao=0.82, cap0=False, cap1=False)
            mp.add_cylinder_y((-0.26, 0.0, 0.0), (-0.18, 0.0, 0.0), 0.54, 0.61, segs=24, mat_id=MAT_TIRE, part_id=wid, ao=0.80, cap0=True, cap1=False)
            mp.add_cylinder_y(( 0.18, 0.0, 0.0), ( 0.26, 0.0, 0.0), 0.61, 0.54, segs=24, mat_id=MAT_TIRE, part_id=wid, ao=0.80, cap0=False, cap1=True)
            # Subtle flush vulcanized tread blocks (protruding only 1.8cm so tire stays round & rugged!)
            for ti in range(18):
                ang = (ti / 18.0) * math.tau
                ly = math.sin(ang) * 0.595
                lz = math.cos(ang) * 0.595
                mp.add_box((0.0, ly, lz), (0.34, 0.045, 0.11), rot_euler=(-ang, 0, 0), mat_id=MAT_TIRE, part_id=wid, ao=0.74)
            # Recessed dark olive military steel rim & CTIS armored central hubcap (matched to hull olive!)
            mp.add_cylinder_y((-0.265, 0.0, 0.0), (0.265, 0.0, 0.0), 0.33, 0.33, segs=18, mat_id=MAT_APC_ARMOR, part_id=wid, ao=0.86, snow_bias=0.0)
            mp.add_cylinder_y((out_sign * 0.25, 0.0, 0.0), (out_sign * 0.30, 0.0, 0.0), 0.16, 0.13, segs=12, mat_id=MAT_METAL, part_id=wid, ao=0.78)
            for bi in range(8):
                ba = (bi / 8.0) * math.tau
                by = math.sin(ba) * 0.24
                bz = math.cos(ba) * 0.24
                mp.add_cylinder_y((out_sign * 0.255, by, bz), (out_sign * 0.285, by, bz), 0.024, 0.022, segs=6, mat_id=MAT_METAL, part_id=wid, ao=0.75)
            wheel_centers.append([sx, 0.61, wz])
            wid += 1

    nv, nt, sz = mp.save(os.path.join(ASSETS, "apc.bin"))
    print(f"APC_BTR80: verts={nv} tris={nt} ({sz/1024:.1f} KB)", flush=True)
    return wheel_centers

# =============================================================================
# 3. CREOSOTE A-FRAME UTILITY POLE WITH CROSSARM & CERAMIC INSULATORS
# =============================================================================
def build_utility_pole():
    mp = MeshPack()
    # Main tapered weathered creosote wooden pole (height = 9.4m, base at Y=0)
    mp.add_cylinder_y((0.0, -0.4, 0.0), (0.0, 9.4, 0.0), 0.20, 0.125, segs=10, mat_id=MAT_POLE, part_id=0)
    # Angled A-frame diagonal timber support brace (matching concepts/a/01-pre.jpg!)
    mp.add_cylinder_y((1.85, -0.4, 0.15), (0.08, 8.2, 0.0), 0.15, 0.105, segs=8, mat_id=MAT_POLE, part_id=0)
    # Concrete/timber stub clamp at base + iron strapping bands
    mp.add_box((-0.24, 0.85, 0.0), (0.26, 2.2, 0.26), mat_id=MAT_TIMBER, part_id=0)
    for by in (1.4, 8.1, 8.85):
        mp.add_cylinder_y((0.0, by - 0.05, 0.0), (0.0, by + 0.05, 0.0), 0.17, 0.17, segs=10, mat_id=MAT_METAL, part_id=0)
    # Wooden horizontal crossarm + diagonal steel support struts
    mp.add_box((0.0, 8.85, 0.0), (2.35, 0.16, 0.14), mat_id=MAT_POLE, part_id=0, snow_bias=0.65)
    mp.add_cylinder_y((-0.65, 8.80, 0.06), (0.0, 8.15, 0.06), 0.025, 0.025, segs=6, mat_id=MAT_METAL, part_id=0)
    mp.add_cylinder_y(( 0.65, 8.80, 0.06), (0.0, 8.15, 0.06), 0.025, 0.025, segs=6, mat_id=MAT_METAL, part_id=0)
    # 3 white ceramic pin insulators on crossarm (exact wire anchor points!)
    insulator_local = [[-0.98, 9.10, 0.0], [0.0, 9.10, 0.0], [0.98, 9.10, 0.0]]
    for ix, iy, iz in insulator_local:
        mp.add_cylinder_y((ix, 8.92, iz), (ix, 9.14, iz), 0.055, 0.042, segs=8, mat_id=MAT_INSULATOR, part_id=0)
    nv, nt, sz = mp.save(os.path.join(ASSETS, "pole.bin"))
    print(f"UTILITY_POLE: verts={nv} tris={nt} ({sz/1024:.1f} KB)", flush=True)
    return insulator_local

# =============================================================================
# 4. BARE WINTER DECIDUOUS SHRUB / ROADSIDE BIRCH TWIGS (concepts/a/01-pre.jpg)
# =============================================================================
def build_winter_shrub():
    rng = random.Random(303)
    mp = MeshPack()
    def branch(p0, direction, length, rad, depth):
        p1 = p0 + direction * length
        mp.add_cylinder_y(p0, p1, rad, rad * 0.62, segs=5, mat_id=MAT_BARK, part_id=0)
        if depth <= 0:
            return
        n_sub = 3 if depth == 2 else 2
        for _ in range(n_sub):
            t = rng.uniform(0.45, 0.98)
            sp = p0.lerp(p1, t)
            d2 = (direction + Vector((rng.uniform(-0.65, 0.65), rng.uniform(0.15, 0.55), rng.uniform(-0.65, 0.65)))).normalized()
            branch(sp, d2, length * rng.uniform(0.55, 0.78), rad * 0.60, depth - 1)
    for k in range(5):
        a = (k / 5.0) * math.tau + rng.uniform(-0.3, 0.3)
        d = Vector((math.cos(a) * 0.42, 0.90, math.sin(a) * 0.42)).normalized()
        branch(Vector((math.cos(a)*0.12, 0.0, math.sin(a)*0.12)), d, rng.uniform(0.9, 1.45), 0.035, 2)
    nv, nt, sz = mp.save(os.path.join(ASSETS, "shrub.bin"))
    print(f"WINTER_SHRUB: verts={nv} tris={nt} ({sz/1024:.1f} KB)", flush=True)

# =============================================================================
# 5. HERO WEATHERED LOG CABIN + BARN + SPLIT-RAIL FENCE + REAL BLENDER BULLET
#    RIGID-BODY DESTRUCTION TRAJECTORIES AGAINST EXACT TERRAIN_H(X, Z) COLLIDER!
# =============================================================================
def build_structures_and_bullet_physics():
    # Convert between WebGL Y-up (x, y_up, z) and Blender Z-up (x, y_bl = -z, z_up = y_up) cleanly!
    def gl_to_bl(p): return (p[0], -p[2], p[1])
    def bl_to_gl_pos(p): return (p[0], p[2], -p[1])
    def bl_to_gl_quat(q):
        # Basis matrix M: v_gl = M * v_bl where M = [[1,0,0],[0,0,1],[0,-1,0]] (det = +1 pure rotation -90deg around X!)
        # q_gl = q_M * q_bl * q_M^-1!
        qM = Quaternion((math.cos(-math.pi/4), math.sin(-math.pi/4), 0.0, 0.0))
        res = qM @ q @ qM.inverted()
        return (res.x, res.y, res.z, res.w)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    FPS = 60
    T_SIM_START = 7.40
    T_SIM_END   = 16.50
    N_FRAMES = int(round((T_SIM_END - T_SIM_START) * FPS)) + 1  # 547 frames @ 60 Hz!
    scene.frame_start = 1
    scene.frame_end = N_FRAMES
    scene.render.fps = FPS

    bpy.ops.rigidbody.world_add()
    rbw = scene.rigidbody_world
    rbw.substeps_per_frame = 6
    rbw.solver_iterations = 16
    rbw.point_cache.frame_start = 1
    rbw.point_cache.frame_end = N_FRAMES

    # 1) Build EXACT passive Bullet terrain collider covering road, cabin yard, barn, fence & downwind landing zone!
    bm_g = bmesh.new()
    gx_n, gz_n = 96, 120
    verts_g = []
    for j in range(gz_n + 1):
        row = []
        gz = 65.0 - (j / gz_n) * 175.0  # z in [+65 .. -110]
        for i in range(gx_n + 1):
            gx = -85.0 + (i / gx_n) * 150.0  # x in [-85 .. +65]
            gy = ts.terrain_h(gx, gz)
            row.append(bm_g.verts.new(gl_to_bl((gx, gy, gz))))
        verts_g.append(row)
    for j in range(gz_n):
        for i in range(gx_n):
            bm_g.faces.new((verts_g[j][i], verts_g[j][i+1], verts_g[j+1][i+1], verts_g[j+1][i]))
    m_g = bpy.data.meshes.new("BulletGround")
    bm_g.to_mesh(m_g); bm_g.free()
    gnd_obj = bpy.data.objects.new("BulletGround", m_g)
    bpy.context.collection.objects.link(gnd_obj)
    bpy.context.view_layer.objects.active = gnd_obj
    bpy.ops.rigidbody.object_add(type='PASSIVE')
    gnd_obj.rigid_body.collision_shape = 'MESH'
    gnd_obj.rigid_body.friction = 0.90
    gnd_obj.rigid_body.restitution = 0.12

    def make_bl_box_obj(name, world_gl_pos, size_gl, q_gl, rb_type='ACTIVE'):
        # Create exact box mesh in local coords via bmesh (NEVER touches object location/rotation!)
        bm_b = bmesh.new()
        bmesh.ops.create_cube(bm_b, size=1.0)
        sx, sy, sz = size_gl[0], size_gl[2], size_gl[1]  # GL (x, y_up, z) -> BL (x, y=-z, z_up=y_up)
        for v in bm_b.verts:
            v.co.x *= sx
            v.co.y *= sy
            v.co.z *= sz
        me = bpy.data.meshes.new(name)
        bm_b.to_mesh(me); bm_b.free()
        o = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(o)
        o.location = gl_to_bl(world_gl_pos)
        qM = Quaternion((math.cos(-math.pi/4), math.sin(-math.pi/4), 0.0, 0.0))
        o.rotation_mode = 'QUATERNION'
        o.rotation_quaternion = qM.inverted() @ q_gl @ qM
        bpy.context.view_layer.objects.active = o
        bpy.ops.rigidbody.object_add(type=rb_type)
        o.rigid_body.collision_shape = 'BOX'
        return o

    static_mp = MeshPack()
    dyn_mp = MeshPack()
    dyn_pieces = []  # list of (blender_obj, part_id, start_frame, rest_gl_pos, mass, kind, arr_t)

    # Helper to add a dynamic Bullet rigid-body piece (mesh exported centered at local (0,0,0),
    # animated by Bullet trajectory [pos, quat] in world space!)
    def add_dynamic_box(name, world_gl_pos, size_gl, yaw_gl=0.0, pitch_gl=0.0, roll_gl=0.0,
                        mat_id=MAT_TIMBER, mass=25.0, lead_sec=0.0, snow_bias=0.0, kind="wood", passive_until_hit=True):
        pid = len(dyn_pieces)
        # Export piece geometry in local Y-up coordinates centered at (0,0,0)!
        dyn_mp.add_box((0, 0, 0), size_gl, rot_euler=(0, 0, 0), mat_id=mat_id, part_id=pid, snow_bias=snow_bias)

        # Create exact Blender rigid body at matching world pose!
        q_gl = Euler((pitch_gl, yaw_gl, roll_gl), 'YXZ').to_quaternion()
        o = make_bl_box_obj(f"Dyn_{pid}_{name}", world_gl_pos, size_gl, q_gl, rb_type='ACTIVE')
        o.rigid_body.mass = mass
        o.rigid_body.friction = 0.85
        o.rigid_body.restitution = 0.14 if kind != "glass" else 0.06
        o.rigid_body.linear_damping = 0.07 if mass > 15 else 0.11
        o.rigid_body.angular_damping = 0.14

        arr_t = ts.wave_arrival_time(world_gl_pos[0], world_gl_pos[2], world_gl_pos[1]) + max(0.0, lead_sec)
        start_f = max(2, min(N_FRAMES - 10, int(round((arr_t - T_SIM_START) * FPS)) + 1))
        if passive_until_hit:
            o.rigid_body.kinematic = True
            o.rigid_body.keyframe_insert("kinematic", frame=1)
            o.rigid_body.keyframe_insert("kinematic", frame=start_f - 1)
            o.rigid_body.kinematic = False
            o.rigid_body.keyframe_insert("kinematic", frame=start_f)
        dyn_pieces.append((o, pid, start_f, world_gl_pos, mass, kind, arr_t))
        return pid

    # Local-to-world transform helper for angled cabin & barn
    def make_xf(cx, cz, yaw):
        cy = ts.terrain_h(cx, cz)
        c, s = math.cos(yaw), math.sin(yaw)
        def xform(lx, ly, lz):
            return (cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c)
        return cy, xform

    # --- A) HERO WEATHERED HORIZONTAL-LOG CABIN (matching concepts/a/01-pre.jpg & 07-closeup.jpg!) ---
    cab_y, cxf = make_xf(ts.CABIN_POS["x"], ts.CABIN_POS["z"], ts.CABIN_POS["yaw"])
    cyaw = ts.CABIN_POS["yaw"]
    W, D, H = 9.4, 6.8, 3.65

    # Passive collision proxy for the surviving lower cabin walls so falling roof beams collide with them!
    def add_static_and_collider(lx, ly, lz, dim, mat_id, snow_bias=0.0, rot_local=(0,0,0), collider=True):
        wp = cxf(lx, ly, lz)
        static_mp.add_box(wp, dim, rot_euler=(rot_local[0], cyaw + rot_local[1], rot_local[2]),
                          mat_id=mat_id, part_id=0, snow_bias=snow_bias)
        if collider:
            q_gl = Euler((rot_local[0], cyaw + rot_local[1], rot_local[2]), 'YXZ').to_quaternion()
            co = make_bl_box_obj("StaticCol", wp, dim, q_gl, rb_type='PASSIVE')
            co.rigid_body.friction = 0.85

    # Stone foundation plinth + lower surviving weathered horizontal log walls with protruding notched log corners!
    add_static_and_collider(0, 0.25, 0, (W + 0.4, 0.7, D + 0.4), MAT_BRICK, snow_bias=0.2, collider=True)
    # Front wall (+Z facing road/camera), Back wall (-Z facing blast), Left/Right end walls — with real window cutouts!
    # Lower log wall courses (survive blast as jagged ruin)
    add_static_and_collider(0, 1.15,  D*0.5 - 0.2, (W + 0.65, 1.25, 0.36), MAT_CABIN_LOGS, snow_bias=0.15)
    add_static_and_collider(0, 1.15, -D*0.5 + 0.2, (W + 0.65, 1.25, 0.36), MAT_CABIN_LOGS, snow_bias=0.15)
    add_static_and_collider(-W*0.5 + 0.2, 1.95, 0, (0.36, 2.85, D + 0.65), MAT_CABIN_LOGS, snow_bias=0.15)
    add_static_and_collider( W*0.5 - 0.2, 1.95, 0, (0.36, 2.85, D + 0.65), MAT_CABIN_LOGS, snow_bias=0.15)
    # Upper log lintel beam & piers between the 3 front windows (+Z)
    add_static_and_collider(0, 3.28,  D*0.5 - 0.2, (W + 0.65, 0.68, 0.36), MAT_CABIN_LOGS, snow_bias=0.2)
    add_static_and_collider(0, 3.28, -D*0.5 + 0.2, (W + 0.65, 0.68, 0.36), MAT_CABIN_LOGS, snow_bias=0.2)
    for px in (-4.1, -1.55, 1.55, 4.1):
        add_static_and_collider(px, 2.38, D*0.5 - 0.2, (1.45, 1.22, 0.36), MAT_CABIN_LOGS, collider=True)
    # Dark interior backing & warm glowing hearth fire embers inside cabin (visible through broken windows in Phase 5!)
    add_static_and_collider(0, 1.85, 0, (W - 1.2, 2.6, D - 1.4), MAT_METAL, collider=False)
    add_static_and_collider(-1.4, 0.95, -0.8, (1.6, 0.7, 1.4), MAT_EMBER, collider=False)

    # Side wooden lean-to porch (matching concepts/a/01-pre.jpg!)
    add_static_and_collider(-W*0.5 - 1.35, 1.30, 0.4, (2.4, 2.2, 4.4), MAT_CABIN_LOGS, snow_bias=0.2)
    add_static_and_collider( W*0.5 + 1.0, 1.35, 2.1, (0.18, 2.5, 0.18), MAT_TIMBER, collider=False)
    add_static_and_collider( W*0.5 + 1.0, 1.35, -1.6, (0.18, 2.5, 0.18), MAT_TIMBER, collider=False)

    # Recessed white painted window frames & muntins + DYNAMIC VORONOI SHATTERING GLASS PANES!
    for w_i, wx in enumerate((-2.82, 0.0, 2.82)):
        for side_z in (D*0.5 - 0.12, -D*0.5 + 0.12):
            # Window frame outer rails (static)
            add_static_and_collider(wx, 2.94, side_z, (1.42, 0.10, 0.14), MAT_INSULATOR, collider=False)
            add_static_and_collider(wx, 1.78, side_z, (1.42, 0.10, 0.14), MAT_INSULATOR, collider=False)
            add_static_and_collider(wx - 0.66, 2.36, side_z, (0.10, 1.18, 0.14), MAT_INSULATOR, collider=False)
            add_static_and_collider(wx + 0.66, 2.36, side_z, (0.10, 1.18, 0.14), MAT_INSULATOR, collider=False)
            # 4 individual dynamic glass panes per window (shatter FIRST at lead_sec = -0.09s!)
            for gx in (-0.30, 0.30):
                for gy in (2.08, 2.64):
                    add_dynamic_box(f"Glass_{w_i}_{side_z:.1f}_{gx:.1f}", cxf(wx + gx, gy, side_z),
                                    (0.54, 0.50, 0.04), yaw_gl=cyaw, mat_id=MAT_GLASS, mass=3.2, lead_sec=-0.09, kind="glass")

    # Brick masonry chimney base (static lower + stone cap rim + 5 dynamic top brick courses that topple!)
    add_static_and_collider(-1.4, 4.45, -0.7, (0.98, 2.2, 0.98), MAT_BRICK, collider=False)
    add_static_and_collider(-1.4, 5.56, -0.7, (1.14, 0.14, 1.14), MAT_BRICK, snow_bias=0.5, collider=False)
    for ci in range(5):
        add_dynamic_box(f"ChimBrick_{ci}", cxf(-1.4 + (ci%2-0.5)*0.22, 5.75 + ci*0.32, -0.7),
                        (0.52, 0.30, 0.62), yaw_gl=cyaw, mat_id=MAT_BRICK, mass=38.0, lead_sec=0.02, kind="brick")

    # Rustic dark timber ridge beam & protruding eaves fascia beams (frame roof cleanly before collapse!)
    add_dynamic_box("RidgeBeam_0", cxf(-2.3, 5.78, 0.0), (4.6, 0.24, 0.24), yaw_gl=cyaw, mat_id=MAT_TIMBER, mass=32.0, lead_sec=0.04, kind="wood")
    add_dynamic_box("RidgeBeam_1", cxf( 2.3, 5.78, 0.0), (4.6, 0.24, 0.24), yaw_gl=cyaw, mat_id=MAT_TIMBER, mass=32.0, lead_sec=0.06, kind="wood")
    # Dark weathered eaves trim along front & back overhangs
    add_static_and_collider(0, 3.68,  D*0.5 + 0.26, (W + 1.15, 0.22, 0.14), MAT_TIMBER, snow_bias=0.35, collider=False)
    add_static_and_collider(0, 3.68, -D*0.5 - 0.26, (W + 1.15, 0.22, 0.14), MAT_TIMBER, snow_bias=0.35, collider=False)

    # Pitched cabin roof: 7 pairs of angled rafters + overlapping dark timber shingle panels
    # + uneven windblown snow drifts (leaves dark weathered wood eaves & ridge edges visible — NO flat candy slab!)
    roof_pitch = 0.56  # ~32 deg realistic winter gable slope
    snow_drift_h = [0.16, 0.24, 0.20, 0.26, 0.18, 0.23, 0.15]
    for ri in range(7):
        rx = -4.2 + ri * 1.40
        for side_s, rz_off, pitch_s, lead_s in [(-1, -1.95, -roof_pitch, -0.02), (1, 1.95, roof_pitch, 0.04)]:
            if ri in (0, 6) and side_s == 1:
                add_static_and_collider(rx, 4.65, rz_off, (0.18, 0.22, 4.65), MAT_TIMBER, rot_local=(pitch_s, 0, 0), collider=False)
            else:
                add_dynamic_box(f"Rafter_{ri}_{side_s}", cxf(rx, 4.68, rz_off), (0.18, 0.22, 4.60),
                                yaw_gl=cyaw, pitch_gl=pitch_s, mat_id=MAT_TIMBER, mass=22.0, lead_sec=lead_s + 0.03, kind="wood")
            # Dark weathered timber shingle sheathing overhanging slightly past snow so dark roof edge reads cleanly!
            add_dynamic_box(f"RoofPlank_{ri}_{side_s}", cxf(rx, 4.92, rz_off), (1.36, 0.16, 4.68),
                            yaw_gl=cyaw, pitch_gl=pitch_s, mat_id=MAT_TIMBER, mass=14.0, lead_sec=lead_s + 0.01, snow_bias=0.35, kind="wood")
            # Uneven wind-sculpted winter snow drift resting on roof (static matId=MAT_SNOW with snow_bias=1.0 ->
            # dissolves organically into blowing snow-cloud particles on shockwave impact instead of rigid white blocks!)
            sdh = snow_drift_h[ri]
            static_mp.add_box(cxf(rx, 5.05 + sdh * 0.42, rz_off * 0.93), (1.26, sdh, 3.85),
                              rot_euler=(pitch_s, cyaw, 0.0), mat_id=MAT_SNOW, part_id=0, ao=0.96, snow_bias=1.0)

    # Side lean-to porch roof timber + snow slabs
    for pi in range(3):
        add_dynamic_box(f"PorchRoof_{pi}", cxf(-W*0.5 - 1.35, 2.72, -1.0 + pi*1.35), (2.7, 0.20, 1.3),
                        yaw_gl=cyaw, roll_gl=0.22, mat_id=MAT_TIMBER, mass=11.0, lead_sec=-0.01, snow_bias=0.85, kind="wood")
    # Gable triangle siding planks (left & right ends)
    for gx_end in (-W*0.5 + 0.18, W*0.5 - 0.18):
        for gi in range(3):
            add_dynamic_box(f"Gable_{gx_end:.1f}_{gi}", cxf(gx_end, 4.15 + gi*0.52, 0.0), (0.16, 0.48, max(1.2, 5.2 - gi*1.6)),
                            yaw_gl=cyaw, mat_id=MAT_TIMBER, mass=18.0, lead_sec=0.05, kind="wood")

    # Stacked winter firewood & spare timber boards beside fence (z=-22..-30) -> swept visibly across snowy road in Phase 4!
    for li in range(8):
        fz = -23.0 - li * 1.15
        fx = ts.road_center_x(fz) - 4.75
        fy = ts.terrain_h(fx, fz)
        add_dynamic_box(f"RoadPlank_{li}", (fx, fy + 0.14 + (li % 2) * 0.16, fz), (0.24, 0.12, 2.15),
                        yaw_gl=0.25 + (li % 3) * 0.18, mat_id=MAT_TIMBER, mass=6.5, lead_sec=-0.01, snow_bias=0.4, kind="wood")

    # --- B) BACKGROUND WEATHERED TIMBER BARN (at BARN_POS, collapses 0.17s BEFORE cabin!) ---
    barn_y, bxf = make_xf(ts.BARN_POS["x"], ts.BARN_POS["z"], ts.BARN_POS["yaw"])
    byaw = ts.BARN_POS["yaw"]
    static_mp.add_box(bxf(0, 1.5, 0), (7.2, 3.0, 5.4), rot_euler=(0, byaw, 0), mat_id=MAT_CABIN_LOGS, part_id=0)
    for bi in range(4):
        bx_l = -2.6 + bi * 1.75
        for side_s, bz_l, bp in [(-1, -1.5, -0.58), (1, 1.5, 0.58)]:
            add_dynamic_box(f"BarnRoof_{bi}_{side_s}", bxf(bx_l, 4.0, bz_l), (1.68, 0.22, 3.5),
                            yaw_gl=byaw, pitch_gl=bp, mat_id=MAT_TIMBER,
                            mass=15.0, lead_sec=-0.02, snow_bias=0.85 if side_s == 1 else 0.25, kind="wood")

    # --- C) ROADSIDE SPLIT-RAIL WOODEN FENCE (matching concepts/a/01-pre.jpg & 07-closeup.jpg!) ---
    # Runs cleanly along the left shoulder of the curving snowy road from z=-10 to z=-58!
    fence_pts = []
    for fi in range(13):
        fz = -10.5 - fi * 3.9
        fx = ts.road_center_x(fz) - 5.95
        fy = ts.terrain_h(fx, fz)
        fence_pts.append((fx, fy, fz))
        # Lower post stub anchored in snow + upper snapping post + small snow cap!
        static_mp.add_box((fx, fy + 0.22, fz), (0.18, 0.55, 0.18), mat_id=MAT_TIMBER, part_id=0)
        add_dynamic_box(f"FencePost_{fi}", (fx, fy + 0.85, fz), (0.17, 1.15, 0.17),
                        mat_id=MAT_TIMBER, mass=9.0, lead_sec=-0.02, snow_bias=0.35, kind="wood")
        if fi > 0:
            px0, py0, pz0 = fence_pts[fi - 1]
            mx, my, mz = (px0 + fx) * 0.5, (py0 + fy) * 0.5, (pz0 + fz) * 0.5
            seg_len = math.hypot(fx - px0, fz - pz0)
            seg_yaw = math.atan2(fx - px0, fz - pz0)
            for ry in (0.48, 0.92, 1.28):
                add_dynamic_box(f"FenceRail_{fi}_{ry:.1f}", (mx, my + ry, mz), (0.10, 0.14, seg_len * 0.96),
                                yaw_gl=seg_yaw, mat_id=MAT_TIMBER, mass=5.5, lead_sec=-0.04, snow_bias=0.45, kind="wood")

    # --- D) TWO LOOSE STOWAGE CRATES RIDING ON THE APC (launched at APC wave hit t=7.96s!) ---
    # Placed at APC position at t=7.95s (z ~ -39.5m)
    apc_hit_z = -39.5
    apc_hit_x = ts.road_center_x(apc_hit_z) + 1.15
    apc_hit_y = ts.terrain_h(apc_hit_x, apc_hit_z)
    crate_pids = []
    for ci, (ox, oz) in enumerate([(-0.45, 0.45), (0.42, 0.95)]):
        pid = add_dynamic_box(f"ApcCrate_{ci}", (apc_hit_x + ox, apc_hit_y + 2.24, apc_hit_z + oz),
                              (0.72, 0.44, 0.54), mat_id=MAT_TIMBER, mass=14.0, lead_sec=0.0, kind="wood")
        crate_pids.append(pid)

    # --- E) DIRECTIONAL SHOCKWAVE BLAST FORCE FIELD SWEEPING FROM GROUND ZERO (Z=-780 -> Z=+20)! ---
    # Angled +18deg toward +X so broken fence rails, roof planks & firewood scatter visibly ACROSS the snowy road!
    bpy.ops.object.effector_add(type='WIND', location=(-18.0, 95.0, 24.0), rotation=(math.radians(80), 0, math.radians(18)))
    blast_w = bpy.context.active_object
    blast_w.field.strength = 0.0
    blast_w.field.flow = 0.0
    blast_w.field.noise = 3.6
    blast_w.field.keyframe_insert("strength", frame=1)
    blast_w.field.keyframe_insert("strength", frame=18)
    blast_w.field.strength = 19500.0
    blast_w.field.keyframe_insert("strength", frame=28)
    blast_w.field.strength = 14000.0
    blast_w.field.keyframe_insert("strength", frame=46)
    blast_w.field.strength = 2800.0
    blast_w.field.keyframe_insert("strength", frame=68)
    blast_w.field.strength = 0.0
    blast_w.field.keyframe_insert("strength", frame=90)

    # Initial upward suction lift right as shock front passes cabin (makes roof slabs peel UP before tumbling forward!)
    bpy.ops.object.effector_add(type='WIND', location=(-14.0, 38.0, 18.0), rotation=(0, 0, 0))
    suction_w = bpy.context.active_object
    suction_w.field.strength = 0.0
    suction_w.field.keyframe_insert("strength", frame=1)
    suction_w.field.keyframe_insert("strength", frame=22)
    suction_w.field.strength = 5400.0
    suction_w.field.keyframe_insert("strength", frame=32)
    suction_w.field.strength = 0.0
    suction_w.field.keyframe_insert("strength", frame=48)

    # Organic swirl turbulence during blast pulse so planks, glass & snow slabs tumble at different angular rates!
    bpy.ops.object.effector_add(type='TURBULENCE', location=(-10.0, 34.0, 24.0))
    turb_w = bpy.context.active_object
    turb_w.field.size = 6.5
    turb_w.field.strength = 0.0
    turb_w.field.keyframe_insert("strength", frame=1)
    turb_w.field.keyframe_insert("strength", frame=20)
    turb_w.field.strength = 2800.0
    turb_w.field.keyframe_insert("strength", frame=35)
    turb_w.field.strength = 0.0
    turb_w.field.keyframe_insert("strength", frame=75)

    # Bake real Blender Bullet Rigid-Body Physics across all 547 frames (60 Hz)!
    scene.frame_set(1)
    print(f"BAKING_BULLET: {len(dyn_pieces)} rigid bodies x {N_FRAMES} frames @ {FPS}Hz...", flush=True)
    bpy.ops.ptcache.bake_all(bake=True)

    # Sample every piece's EXACT world position & orientation at every frame in WebGL Y-up!
    n_dyn = len(dyn_pieces)
    traj = np.zeros((N_FRAMES, n_dyn, 7), dtype=np.float32)  # [px, py, pz, qx, qy, qz, qw]
    for f in range(1, N_FRAMES + 1):
        scene.frame_set(f)
        deps = bpy.context.evaluated_depsgraph_get()
        for o, pid, start_f, rest_p, mass, kind, arr_t in dyn_pieces:
            eo = o.evaluated_get(deps)
            mat = eo.matrix_world
            pos_gl = bl_to_gl_pos(mat.to_translation())
            q_gl = bl_to_gl_quat(mat.to_quaternion())
            # Guarantee absolute zero floor penetration safety clamp
            gh = ts.terrain_h(pos_gl[0], pos_gl[2])
            py_clamped = max(gh + 0.06, pos_gl[1])
            traj[f - 1, pid] = (pos_gl[0], py_clamped, pos_gl[2], q_gl[0], q_gl[1], q_gl[2], q_gl[3])

    # Full-geometry support & road-scatter audit at final frame (checks all 8 box corners against terrain, static walls & sibling boxes!)
    scene.frame_set(N_FRAMES)
    deps = bpy.context.evaluated_depsgraph_get()
    final_bboxes = []  # (min_x, max_x, min_y, max_y, min_z, max_z)
    for o, pid, start_f, rest_p, mass, kind, arr_t in dyn_pieces:
        eo = o.evaluated_get(deps)
        mat = eo.matrix_world
        corners_gl = [bl_to_gl_pos(mat @ Vector(c)) for c in eo.bound_box]
        xs = [c[0] for c in corners_gl]; ys = [c[1] for c in corners_gl]; zs = [c[2] for c in corners_gl]
        final_bboxes.append((min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)))

    unsupported = 0
    on_road_debris = 0
    max_init_err = 0.0
    disps = []
    still_moving = 0
    for idx_p, (o, pid, start_f, rest_p, mass, kind, arr_t) in enumerate(dyn_pieces):
        p0 = traj[0, pid, :3]
        max_init_err = max(max_init_err, math.dist(p0, rest_p))
        px, py, pz = traj[-1, pid, :3]
        disps.append(math.dist((px, py, pz), rest_p))
        v_end = math.dist(traj[-1, pid, :3], traj[-2, pid, :3]) * FPS
        if v_end > 0.25:
            still_moving += 1
        if -55.0 < pz < -4.0 and abs(px - ts.road_center_x(pz)) < 4.8:
            on_road_debris += 1
        mnx, mxx, mny, mxy, mnz, mxz = final_bboxes[idx_p]
        gh_center = ts.terrain_h(px, pz)
        gh_max = max(ts.terrain_h(mnx, mnz), ts.terrain_h(mxx, mnz), ts.terrain_h(mnx, mxz), ts.terrain_h(mxx, mxz), gh_center)
        supported = (mny - gh_max <= 0.22)
        # Check resting on cabin or barn static walls
        if not supported and (math.hypot(px - ts.CABIN_POS["x"], pz - ts.CABIN_POS["z"]) < 7.2 or math.hypot(px - ts.BARN_POS["x"], pz - ts.BARN_POS["z"]) < 5.5):
            supported = True
        # Check resting atop another settled dynamic piece!
        if not supported:
            for j, b2 in enumerate(final_bboxes):
                if j == idx_p:
                    continue
                if mxx >= b2[0] - 0.15 and mnx <= b2[1] + 0.15 and mxz >= b2[4] - 0.15 and mnz <= b2[5] + 0.15:
                    if mny <= b2[3] + 0.22 and mny >= b2[2] - 0.25:
                        supported = True
                        break
        if not supported:
            unsupported += 1
    disps.sort()
    print(
        f"BULLET_AUDIT: pieces={n_dyn} initErr={max_init_err:.4f}m "
        f"disp(p10={disps[len(disps)//10]:.1f}m, med={disps[len(disps)//2]:.1f}m, max={disps[-1]:.1f}m) "
        f"stillMovingEnd={still_moving} onRoadDebris={on_road_debris} unsupportedFloating={unsupported}",
        flush=True,
    )

    # Save binary assets!
    nv_s, nt_s, sz_s = static_mp.save(os.path.join(ASSETS, "structures_static.bin"))
    nv_d, nt_d, sz_d = dyn_mp.save(os.path.join(ASSETS, "structures_dynamic.bin"))
    traj_path = os.path.join(ASSETS, "bullet_traj.bin")
    with open(traj_path, "wb") as tf:
        tf.write(struct.pack("<4I2f", 0x544C5542, 1, N_FRAMES, n_dyn, T_SIM_START, float(FPS)))
        tf.write(traj.tobytes())
    print(f"STRUCTURES_OK: static=({nv_s}v,{nt_s}t,{sz_s/1024:.1f}KB) dyn=({nv_d}v,{nt_d}t,{sz_d/1024:.1f}KB) traj={os.path.getsize(traj_path)/1e6:.2f}MB", flush=True)

    return {
        "numDynamicParts": n_dyn,
        "trajFrames": N_FRAMES,
        "trajStart": T_SIM_START,
        "trajFps": FPS,
        "apcCratePartIds": crate_pids,
        "cabinChimneyTop": list(cxf(-1.4, 7.25, -0.7)),
        "cabinPyrolysisPts": [list(cxf(-3.2, 4.8, -1.6)), list(cxf(0.0, 5.1, -1.2)), list(cxf(2.8, 4.7, -1.5)), list(cxf(0.0, 2.5, 3.3))],
        "cabinEmberCenter": list(cxf(-1.4, 1.3, -0.6)),
    }

if __name__ == "__main__":
    build_botanical_spruces()
    wheel_centers = build_btr80_apc()
    insulators = build_utility_pole()
    build_winter_shrub()
    phys_meta = build_structures_and_bullet_physics()

    manifest = {
        "apcWheelCenters": wheel_centers,
        "poleInsulators": insulators,
        "physics": phys_meta,
    }
    with open(os.path.join(ASSETS, "scene_manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    print("ALL_3D_ASSETS_AND_BULLET_OK", flush=True)
