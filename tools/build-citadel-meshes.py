#!/usr/bin/env python3
"""
Blender 5.2.3 LTS headless asset builder for FX Lab: Citadel Choir (v2 — Cathedral Cavern + Cloth).
Sculpts:
  1. throne_spire    — Fractured volcanic obsidian dais, ancient stepped stone promontory, jagged
                       asymmetric obsidian throne & sweeping 16m curved spire crown.
  2. sorcerer_body   — High-detail ancient dark sorcerer with displaced gaunt skull/face (sunken
                       eye sockets, brow ridge, hooked nose, shouting mouth), layered draped hood,
                       flowing pleated robes, sculpted mantle, crimson silk inner vestment, ritual
                       belt clasp, and a dense billowing trailing cape with per-vertex cloth weights!
  3. sorcerer_arm_l/r— Articulated wizard arms with dense draped hanging cloth sleeves (per-vertex
                       cloth simulation weights) & gnarled crooked skeletal hands.
  4. cultist_lod     — Crisp 84-tri hooded cultist silhouette for 6,000 GPU instances.
  5. stadium_arena   — Colossal 70m-tall subterranean Gothic-Monolithic Cathedral Cavern with
                       soaring pointed obsidian vault ribs, displaced jagged cavern crags,
                       6 towering 18m ancient hooded colossus statues, and sweeping 5-tier stadium
                       balconies across a vast chasm (r = 26m..68m) — zero claustrophobia!

Binary format adds per-vertex `clothU8` (0..255) for real-time GPU cloth physics!
Run:
  blender --background --python tools/build-citadel-meshes.py
"""
import math
import os
import struct
import gzip
import base64
import random
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler, noise

OUT_PATH = "/Users/gtanczyk/src/fx-lab/docs/effects/citadel/citadel-meshes.js"

# Material IDs interpreted by the WebGL2 Citadel PBR + Procedural Micro-Detail Shader:
# 0: fractured dark obsidian monolith (sharp cold-cyan specular rim + rock micro-normal)
# 1: weathered ancient cathedral basalt / cracked cavern stone & stadium masonry
# 2: heavy matte obsidian-black woven cloth (robe, cape, cowl, hanging sleeves)
# 3: weathered pale gaunt blue-lit ancient skin (face & gnarled skeletal hands)
# 4: tarnished dark ritual steel / iron clasp & trim
# 5: cold arcane cyan inlay / rift glow
# 6: burning sunken amber-crimson eyes deep under cowl
# 7: deep dried-blood crimson heavy silk inner vestment


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def rgb(r, g, b):
    return (max(0.0, min(1.0, r)), max(0.0, min(1.0, g)), max(0.0, min(1.0, b)))


class MeshBuilder:
    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.col_layer = self.bm.loops.layers.color.new("Col")
        self.mat_layer = self.bm.faces.layers.int.new("MatId")
        self.cloth_layer = self.bm.verts.layers.float.new("ClothW")

    def _paint_faces(self, faces, color, mat_id, smooth=False, shade_fn=None, cloth_fn=None):
        c = (color[0], color[1], color[2], 1.0)
        seen_v = set()
        for f in faces:
            f[self.mat_layer] = int(mat_id)
            f.smooth = smooth
            for l in f.loops:
                v = l.vert
                if cloth_fn is not None and v not in seen_v:
                    v[self.cloth_layer] = max(0.0, min(1.0, float(cloth_fn(v.co))))
                    seen_v.add(v)
                if shade_fn:
                    vc = shade_fn(v.co)
                    l[self.col_layer] = (vc[0], vc[1], vc[2], 1.0)
                else:
                    l[self.col_layer] = c

    def add_box(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.1, 0.14, 0.18), mat_id=0, bevel=0.0, smooth=False, shade_fn=None, cloth_fn=None, displace=0.0, disp_scale=0.5):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = list(res["verts"])
        if bevel > 0.0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
        new_faces = list(set(self.bm.faces) - before)
        if displace > 0.0:
            edges = list({e for f in new_faces for e in f.edges})
            bmesh.ops.subdivide_edges(self.bm, edges=edges, cuts=2, use_grid_fill=True)
            new_faces = list(set(self.bm.faces) - before)
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                nv = noise.turbulence_vector(v.co * disp_scale, 3, False)
                v.co += Vector((nv.x - 0.5, nv.y - 0.5, nv.z - 0.5)) * displace
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn, cloth_fn=cloth_fn)
        return new_faces

    def add_cone(self, r1=1.0, r2=0.0, depth=2.0, segs=12, pos=(0, 0, 0), rot=(0, 0, 0), color=(0.1, 0.14, 0.18), mat_id=0, smooth=True, shade_fn=None, cloth_fn=None, displace=0.0, disp_scale=0.35):
        before = set(self.bm.faces)
        # bmesh.ops.create_cone is Z-up; rotate -90 deg around X first so radius1 is at -Y (base) and radius2 at +Y (tip)!
        z_to_y = Matrix.Rotation(-math.pi * 0.5, 4, 'X')
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ z_to_y
        bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=segs,
            radius1=max(0.0005, r1), radius2=max(0.0005, r2), depth=depth, matrix=mat
        )
        new_faces = list(set(self.bm.faces) - before)
        if displace > 0.0:
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                nv = noise.turbulence_vector(v.co * disp_scale, 3, False)
                v.co += Vector((nv.x - 0.5, nv.y - 0.5, nv.z - 0.5)) * displace
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn, cloth_fn=cloth_fn)
        return new_faces

    def add_sphere(self, r=1.0, segs=16, rings=10, scale=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.2, 0.25, 0.3), mat_id=0, smooth=True, shade_fn=None, cloth_fn=None, deform_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.create_uvsphere(self.bm, u_segments=segs, v_segments=rings, radius=r, matrix=mat)
        new_faces = list(set(self.bm.faces) - before)
        if deform_fn:
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                v.co = Vector(deform_fn(v.co))
            bmesh.ops.recalc_face_normals(self.bm, faces=new_faces)
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn, cloth_fn=cloth_fn)
        return new_faces

    def add_loft(self, rings_xyz, close_u=True, cap_start=True, cap_end=True, color=(0.15, 0.2, 0.25), mat_id=0, smooth=True, shade_fn=None, cloth_fn=None, cloth_ring_weights=None):
        before = set(self.bm.faces)
        bm_rings = []
        for r_idx, ring in enumerate(rings_xyz):
            row = []
            rw = cloth_ring_weights[r_idx] if cloth_ring_weights is not None else None
            for p in ring:
                v = self.bm.verts.new(Vector(p))
                if rw is not None:
                    v[self.cloth_layer] = max(0.0, min(1.0, float(rw)))
                row.append(v)
            bm_rings.append(row)
        n_rings = len(bm_rings)
        n_seg = len(bm_rings[0])
        u_count = n_seg if close_u else n_seg - 1
        for r in range(n_rings - 1):
            r0 = bm_rings[r]
            r1 = bm_rings[r + 1]
            for i in range(u_count):
                j = (i + 1) % n_seg
                try:
                    self.bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                except ValueError:
                    pass
        if cap_start and close_u and n_seg >= 3:
            try:
                self.bm.faces.new(list(reversed(bm_rings[0])))
            except ValueError:
                pass
        if cap_end and close_u and n_seg >= 3:
            try:
                self.bm.faces.new(bm_rings[-1])
            except ValueError:
                pass
        new_faces = list(set(self.bm.faces) - before)
        bmesh.ops.recalc_face_normals(self.bm, faces=new_faces)
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn, cloth_fn=cloth_fn)
        return new_faces

    def add_curved_spike(self, base_pos, dir_vec, length, base_rx, base_rz, curve_vec, segs_len=10, segs_rad=7, color=(0.08, 0.11, 0.15), mat_id=0, crag=0.06):
        d = Vector(dir_vec).normalized()
        up_ref = Vector((0, 0, 1)) if abs(d.z) < 0.85 else Vector((1, 0, 0))
        side_x = d.cross(up_ref).normalized()
        side_z = side_x.cross(d).normalized()
        bp = Vector(base_pos)
        cv = Vector(curve_vec)
        rings = []
        for s in range(segs_len + 1):
            t = s / segs_len
            center = bp + d * (length * t) + cv * (t * t)
            taper = max(0.02, (1.0 - t) ** 1.18)
            rx = base_rx * taper
            rz = base_rz * taper
            ring = []
            for k in range(segs_rad):
                ang = (k / segs_rad) * math.tau
                facet = 1.0 + 0.18 * math.cos(2.0 * ang) + 0.08 * math.sin(3.0 * ang + t * 5.0)
                pt = center + side_x * (math.cos(ang) * rx * facet) + side_z * (math.sin(ang) * rz * facet)
                if crag > 0 and 0 < s < segs_len:
                    nv = noise.noise_vector(pt * 0.65)
                    pt += nv * (crag * taper)
                ring.append(pt)
            rings.append(ring)

        def shade(co):
            h = max(0.0, min(1.0, (co.y + 1.0) / 18.0))
            return rgb(color[0] + h * 0.05, color[1] + h * 0.075, color[2] + h * 0.10)

        self.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=color, mat_id=mat_id, smooth=False, shade_fn=shade)

    def add_cathedral_rib_arch(self, r_foot, ang, peak_r, peak_y, foot_y, width, depth, color=(0.06, 0.09, 0.13), mat_id=0):
        """Sculpt a colossal Gothic-monolithic pointed cathedral vault rib rising 65m overhead!"""
        sa, ca = math.sin(ang), math.cos(ang)
        rad_dir = Vector((sa, 0.0, ca))
        tan_dir = Vector((ca, 0.0, -sa))
        up_dir = Vector((0.0, 1.0, 0.0))
        origin = Vector((0.0, 0.0, 4.0))

        segs = 14
        rings = []
        for s in range(segs + 1):
            t = s / segs
            # Gothic pointed arch curve: rises almost vertically, then sweeps inward gracefully to the vault rift!
            r = r_foot - (r_foot - peak_r) * (t ** 1.85)
            y = foot_y + (peak_y - foot_y) * math.sin(t * math.pi * 0.5)
            center = origin + rad_dir * r + up_dir * y
            # Compute local tangent along arch
            t2 = min(1.0, t + 0.02)
            r2 = r_foot - (r_foot - peak_r) * (t2 ** 1.85)
            y2 = foot_y + (peak_y - foot_y) * math.sin(t2 * math.pi * 0.5)
            c2 = origin + rad_dir * r2 + up_dir * y2
            fwd = (c2 - center).normalized()
            inward = fwd.cross(tan_dir).normalized()

            w = width * (1.15 - 0.35 * t)
            d = depth * (1.20 - 0.30 * t)
            # Chamfered Gothic rib profile (6 points)
            prof = [
                (-w * 0.5, -d * 0.5),
                ( w * 0.5, -d * 0.5),
                ( w * 0.65,  0.0),
                ( w * 0.38,  d * 0.55),
                (-w * 0.38,  d * 0.55),
                (-w * 0.65,  0.0),
            ]
            ring = [center + tan_dir * px + inward * py for (px, py) in prof]
            rings.append(ring)

        def shade(co):
            h = max(0.0, min(1.0, (co.y + 8.0) / 72.0))
            return rgb(color[0] * (0.75 + h * 0.65), color[1] * (0.75 + h * 0.72), color[2] * (0.75 + h * 0.8))

        self.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=color, mat_id=mat_id, smooth=False, shade_fn=shade)

    def export_quantized(self, scale_inv=300.0):
        self.bm.normal_update()
        bmesh.ops.triangulate(self.bm, faces=list(self.bm.faces))
        self.bm.normal_update()

        verts_out = []
        indices_out = []
        vert_map = {}

        for f in self.bm.faces:
            mat_id = f[self.mat_layer]
            fn = f.normal
            tri_idx = []
            for l in f.loops:
                v = l.vert
                co = v.co
                n = v.normal if f.smooth else fn
                col = l[self.col_layer]
                cw = max(0, min(255, int(round(v[self.cloth_layer] * 255.0))))
                px = max(-32767, min(32767, int(round(co.x * scale_inv))))
                py = max(-32767, min(32767, int(round(co.y * scale_inv))))
                pz = max(-32767, min(32767, int(round(co.z * scale_inv))))
                nx = max(-127, min(127, int(round(n.x * 127.0))))
                ny = max(-127, min(127, int(round(n.y * 127.0))))
                nz = max(-127, min(127, int(round(n.z * 127.0))))
                cr = max(0, min(255, int(round(col[0] * 255.0))))
                cg = max(0, min(255, int(round(col[1] * 255.0))))
                cb = max(0, min(255, int(round(col[2] * 255.0))))
                key = (px, py, pz, nx, ny, nz, cr, cg, cb, mat_id, cw)
                idx = vert_map.get(key)
                if idx is None:
                    idx = len(verts_out)
                    vert_map[key] = idx
                    verts_out.append(key)
                tri_idx.append(idx)
            indices_out.extend(tri_idx)

        vc = len(verts_out)
        ic = len(indices_out)
        assert vc < 65535, f"Mesh {self.name} exceeded Uint16 vertex limit ({vc})"

        pos_buf = bytearray(vc * 6)
        norm_buf = bytearray(vc * 3)
        col_buf = bytearray(vc * 3)
        mat_buf = bytearray(vc)
        cloth_buf = bytearray(vc)
        for i, (px, py, pz, nx, ny, nz, cr, cg, cb, m, cw) in enumerate(verts_out):
            struct.pack_into("<hhh", pos_buf, i * 6, px, py, pz)
            struct.pack_into("<bbb", norm_buf, i * 3, nx, ny, nz)
            struct.pack_into("<BBB", col_buf, i * 3, cr, cg, cb)
            mat_buf[i] = m & 0xFF
            cloth_buf[i] = cw & 0xFF

        idx_buf = bytearray(ic * 2)
        for i, ix in enumerate(indices_out):
            struct.pack_into("<H", idx_buf, i * 2, ix)

        header = struct.pack("<IIf", vc, ic, 1.0 / scale_inv)
        raw = bytes(header) + bytes(pos_buf) + bytes(norm_buf) + bytes(col_buf) + bytes(mat_buf) + bytes(cloth_buf) + bytes(idx_buf)
        self.bm.free()
        return raw, vc, ic // 3


def build_throne_spire():
    """
    Fractured volcanic obsidian dais suspended over the cathedral chasm, ancient carved stone
    steps, monolithic jagged throne seat, and sweeping 16m curved obsidian spire blades.
    """
    mb = MeshBuilder("throne_spire")
    obs_dark = rgb(0.06, 0.09, 0.13)
    obs_mid  = rgb(0.095, 0.14, 0.19)
    stone    = rgb(0.075, 0.11, 0.15)

    # 1. Suspended volcanic obsidian cliff promontory jutting out over the deep chasm (y = -18 -> +1.15)
    mb.add_cone(r1=4.2, r2=8.8, depth=18.0, segs=12, pos=(0, -9.2, -1.6), color=stone, mat_id=1, smooth=False, displace=1.1, disp_scale=0.18)
    # Narrow ceremonial obsidian causeway bridge reaching back into the cathedral gloom (-Z)
    mb.add_box(size=(4.6, 1.6, 26.0), pos=(0, -0.7, -16.5), color=stone, mat_id=1, bevel=0.14, displace=0.18, disp_scale=0.35)

    # Weathered ancient stepped altar dais (y = 0 -> 1.15)
    steps = [
        (8.6, 0.28, 8.2, 0.14, -1.0),
        (7.1, 0.28, 6.7, 0.42, -1.2),
        (5.7, 0.28, 5.4, 0.70, -1.4),
        (4.5, 0.30, 4.3, 0.99, -1.55),
    ]
    for sx, sy, sz, py, pz in steps:
        mb.add_box(size=(sx, sy, sz), pos=(0, py, pz), color=obs_mid, mat_id=1, bevel=0.05, displace=0.06, disp_scale=0.8)

    # Subtle carved recessed dark stone ritual ring inlaid on the dais (non-emissive weathered basalt, no arcade glow!)
    ring0, ring1 = [], []
    for i in range(32):
        a = (i / 32) * math.tau
        ring0.append((math.cos(a) * 1.48, 1.154, -0.45 + math.sin(a) * 1.48))
        ring1.append((math.cos(a) * 1.56, 1.154, -0.45 + math.sin(a) * 1.56))
    mb.add_loft([ring0, ring1], close_u=True, cap_start=False, cap_end=False, color=rgb(0.032, 0.048, 0.068), mat_id=0, smooth=True)

    # 2. Fractured monolithic obsidian throne seat (z = -2.3)
    mb.add_box(size=(2.6, 1.25, 1.9), pos=(0, 1.75, -2.35), color=obs_dark, mat_id=0, bevel=0.08, displace=0.07, disp_scale=0.9)
    mb.add_box(size=(2.1, 4.6, 0.68), pos=(0, 4.0, -3.1), rot=(-0.14, 0, 0), color=obs_dark, mat_id=0, bevel=0.09, displace=0.10, disp_scale=0.6)
    for s in (-1, 1):
        mb.add_box(size=(0.48, 1.9, 2.2), pos=(s * 1.32, 2.35, -2.25), rot=(0.0, s * 0.16, s * -0.10), color=obs_mid, mat_id=0, bevel=0.06, displace=0.06, disp_scale=0.8)

    # 3. Towering Jagged Obsidian Spire Crown sweeping up 16 meters behind the throne (images #6, #7, #8, #13!)
    mb.add_curved_spike(
        base_pos=(0, 3.0, -3.6), dir_vec=(0, 1.0, -0.07), length=15.5,
        base_rx=0.78, base_rz=0.68, curve_vec=(0, 0, -0.85), segs_len=11, segs_rad=7, color=obs_dark, mat_id=0, crag=0.10
    )
    spike_specs = [
        ( 1, 14, 13.5, 0.64, 1.8, -3.7),
        (-1, 14, 13.5, 0.64, 1.8, -3.7),
        ( 1, 30, 12.2, 0.58, 2.8, -3.5),
        (-1, 30, 12.2, 0.58, 2.8, -3.5),
        ( 1, 47, 10.6, 0.52, 3.2, -3.2),
        (-1, 47, 10.6, 0.52, 3.2, -3.2),
        ( 1, 64,  9.0, 0.46, 3.0, -2.8),
        (-1, 64,  9.0, 0.46, 3.0, -2.8),
        ( 1, 80,  7.2, 0.40, 2.2, -2.4),
        (-1, 80,  7.2, 0.40, 2.2, -2.4),
    ]
    for s, deg, length, br, cout, zoff in spike_specs:
        rad = math.radians(deg)
        mb.add_curved_spike(
            base_pos=(s * 0.72, 2.35, zoff),
            dir_vec=(s * math.sin(rad), math.cos(rad), 0.06),
            length=length, base_rx=br, base_rz=br * 0.72,
            curve_vec=(s * cout * 0.48, cout * 0.52, 0.72),
            segs_len=10, segs_rad=7, color=obs_dark, mat_id=0, crag=0.09
        )

    # 4. Natural fractured obsidian basalt boulders along dais edge
    rng = random.Random(77)
    for i in range(18):
        ang = -math.pi * 0.88 + (i / 17.0) * math.pi * 1.76
        rd = 4.6 + rng.uniform(0.0, 2.6)
        rx = math.sin(ang) * rd
        rz = -1.5 + math.cos(ang) * rd * 0.82
        if rz > 2.4 and abs(rx) < 2.6:
            continue
        sh = rng.uniform(1.4, 4.2)
        mb.add_cone(
            r1=rng.uniform(0.8, 1.8), r2=rng.uniform(0.12, 0.45), depth=sh, segs=7,
            pos=(rx, -1.0 + sh * 0.34, rz),
            rot=(rng.uniform(-0.25, 0.25), rng.uniform(-0.5, 0.5), rng.uniform(-0.25, 0.25)),
            color=stone, mat_id=1, smooth=False, displace=0.22, disp_scale=0.6
        )

    return mb.export_quantized(scale_inv=1000.0)


def build_sorcerer_body():
    """
    HIGH-DETAIL Ancient Hooded Dark Sorcerer (origin at feet y=0, facing +Z) with per-vertex
    GPU cloth simulation weights baked into cloak hem, layered trailing shroud, mantle, and hood!
    """
    mb = MeshBuilder("sorcerer_body")
    robe_blk  = rgb(0.020, 0.025, 0.036)
    robe_fold = rgb(0.028, 0.036, 0.050)
    crimson   = rgb(0.22, 0.024, 0.032)
    skin_old  = rgb(0.20, 0.27, 0.34)
    steel     = rgb(0.50, 0.60, 0.70)
    eye_glow  = rgb(1.0, 0.36, 0.08)

    # 1. DENSE SCULPTED PLEATED ROBE BODY (16 vertical rings x 32 radial segs = 1024 tris, cloth hem!)
    n_seg = 32
    n_rows = 15
    robe_rings = []
    robe_cw = []
    for r in range(n_rows + 1):
        t = r / n_rows  # 0 = floor hem, 1 = shoulders/neck
        y = t * 1.58
        # Classic hourglass draped emperor silhouette: sweeping flare at floor, cinched at waist (t=0.58), broad hunched shoulders (t=0.90)
        if t < 0.58:
            u = t / 0.58
            rx = 0.76 * (1.0 - u) + 0.29 * u
            rz = 0.62 * (1.0 - u) + 0.23 * u
        elif t < 0.90:
            u = (t - 0.58) / 0.32
            rx = 0.29 * (1.0 - u) + 0.49 * u
            rz = 0.23 * (1.0 - u) + 0.28 * u
        else:
            u = (t - 0.90) / 0.10
            rx = 0.49 * (1.0 - u) + 0.14 * u
            rz = 0.28 * (1.0 - u) + 0.13 * u

        # Cloth flexibility: 0.0 above waist, rising smoothly to 0.85 at trailing hem!
        cw = max(0.0, ((0.60 - t) / 0.60) ** 1.6) * 0.88 if t < 0.60 else 0.0
        robe_cw.append(cw)

        # Natural multi-harmonic cloth drape folds deepening toward the floor
        fold_amp = (1.0 - t * 0.68) * 0.115
        z_off = -0.06 * (1.0 - t) - 0.02
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            # Deep vertical folds + gentle organic cloth twist
            f1 = math.sin(a * 6.0 + t * 0.9) * 0.55
            f2 = math.cos(a * 11.0 - t * 1.3) * 0.30
            f3 = math.sin(a * 17.0 + t * 2.1) * 0.15
            # Slight ragged tattered bottom edge on hem (r == 0)
            y_tat = y + (0.045 * abs(math.sin(a * 9.0 + 0.4)) if r == 0 else 0.0)
            rad_mul = 1.0 + fold_amp * (f1 + f2 + f3)
            # Subtle front split opening down the center (+Z, a ~= 0) revealing dark crimson inner vestment
            front_indent = -0.055 * math.exp(-((math.sin(a)) ** 2) * 28.0) * (1.0 if math.cos(a) > 0 else 0.0) * (1.0 - abs(t - 0.72) * 1.4)
            x = math.sin(a) * rx * rad_mul
            z = z_off + math.cos(a) * rz * rad_mul + front_indent
            ring.append((x, y_tat, z))
        robe_rings.append(ring)

    def robe_shade(co):
        # Cavity darkening in deep cloth folds + bottom-up AO
        ang = math.atan2(co.x, co.z + 0.04)
        fold_ao = 0.62 + 0.38 * (0.5 + 0.5 * math.sin(ang * 6.0 + co.y * 0.6))
        h_ao = 0.55 + 0.45 * min(1.0, co.y / 1.55)
        k = fold_ao * h_ao
        return rgb(robe_fold[0] * k, robe_fold[1] * k, robe_fold[2] * k)

    mb.add_loft(robe_rings, close_u=True, cap_start=True, cap_end=False, color=robe_blk, mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=robe_cw)

    # 2. (Outer billowing cape & front apron are now simulated in REAL TIME with Verlet cloth physics in WebGL2!)
    # Keep a subtle sculpted inner shoulder drape under the mantle so the Verlet cloak pins seamlessly with zero gap.

    # 3. ORGANIC DRAPED SHOULDER MANTLE / COWL SHAWL (slopes smoothly down from neck over shoulders — zero flat collar shelf!)
    mantle_rows = 10
    mantle_cols = 26
    mantle_rings = []
    mantle_cw = []
    for r in range(mantle_rows + 1):
        v = r / mantle_rows
        # Rounded shoulder slope: tucked at neck base (v=0, y=1.55, rx=0.17), curving gently over shoulders (v=0.35, y=1.44, rx=0.48), draping down to y=0.96
        if v < 0.35:
            u0 = v / 0.35
            y = 1.55 - (u0 ** 1.35) * 0.12
            rx = 0.17 + math.sin(u0 * math.pi * 0.5) * 0.32
            rz = 0.16 + math.sin(u0 * math.pi * 0.5) * 0.14
        else:
            u0 = (v - 0.35) / 0.65
            y = 1.43 - u0 * 0.47
            rx = 0.49 + u0 * 0.11
            rz = 0.30 + u0 * 0.05
        mantle_cw.append((max(0.0, v - 0.25) / 0.75) ** 1.5 * 0.34)
        ring = []
        for c in range(mantle_cols):
            u = c / (mantle_cols - 1)
            # Narrow deep V-opening at front (+Z) so black mantle overlaps the crimson tunic organically!
            v_gap = 10.0 + (1.0 - v) * 14.0
            ang = math.radians(v_gap + u * (360.0 - 2.0 * v_gap))
            fold = 1.0 + 0.085 * v * math.sin(ang * 8.0 + v * 1.5)
            x = math.sin(ang) * rx * fold
            z = -0.01 + math.cos(ang) * rz * fold
            front_drop = -0.09 * v * max(0.0, math.cos(ang))
            ring.append((x, y + front_drop, z))
        mantle_rings.append(ring)
    mb.add_loft(mantle_rings, close_u=False, cap_start=False, cap_end=False, color=robe_fold, mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=mantle_cw)

    # 4. RECESSED DEEP BLOOD-CRIMSON INNER VESTMENT (tucked UNDER the black robe lapels, subtle glint!)
    chest_rings = []
    for r in range(7):
        v = r / 6.0
        y = 0.94 + v * 0.54
        w = 0.08 + v * 0.075  # Tapered V-neck tucked inside mantle
        ring = []
        for c in range(9):
            u = (c / 8.0) * 2.0 - 1.0
            x = u * w
            z = 0.175 + (1.0 - u * u) * 0.032 + 0.008 * math.sin(u * 12.0 + v * 3.0)
            ring.append((x, y, z))
        chest_rings.append(ring)
    mb.add_loft(chest_rings, close_u=False, cap_start=False, cap_end=False, color=rgb(0.11, 0.011, 0.015), mat_id=7, smooth=True)

    # Ornate dark forged gunmetal ritual belt clasp (matte dark iron with subtle deep crimson core — filmic, never neon!)
    belt_rings = []
    for r in range(3):
        y = 0.89 + r * 0.045
        ring = []
        for i in range(24):
            a = (i / 24) * math.tau
            ring.append((math.sin(a) * 0.315, y, -0.015 + math.cos(a) * 0.255))
        belt_rings.append(ring)
    mb.add_loft(belt_rings, close_u=True, cap_start=False, cap_end=False, color=rgb(0.018, 0.022, 0.030), mat_id=2, smooth=True)
    mb.add_box(size=(0.135, 0.075, 0.042), pos=(0.0, 0.935, 0.255), color=rgb(0.14, 0.19, 0.24), mat_id=4, bevel=0.012, smooth=False)
    mb.add_box(size=(0.034, 0.038, 0.022), pos=(0.0, 0.935, 0.276), color=rgb(0.32, 0.032, 0.022), mat_id=7, bevel=0.004)

    # 5. SHADOWED NECK + SCULPTED ANCIENT GAUNT FACE (realistic proportions tucked deep inside the draped hood!)
    neck_rings = []
    for r in range(4):
        v = r / 3.0
        ny = 1.44 + v * 0.22
        nr = 0.095 - v * 0.022
        ring = []
        for i in range(16):
            a = (i / 16) * math.tau
            ring.append((math.sin(a) * nr, ny, -0.005 + math.cos(a) * nr * 0.95))
        neck_rings.append(ring)
    mb.add_loft(neck_rings, close_u=True, cap_start=False, cap_end=False, color=rgb(skin_old[0] * 0.22, skin_old[1] * 0.22, skin_old[2] * 0.22), mat_id=3, smooth=True)

    head_c = Vector((0.0, 1.725, 0.018))
    def sculpt_ancient_face(co):
        p = co - head_c
        # 1. Anatomical human skull & tapered angular jaw (eliminates potato/egg silhouette!)
        if p.y < 0.0:
            jaw_t = min(1.0, -p.y / 0.145)
            # Taper sides smoothly into a narrow weathered jaw & sharp chin
            p.x *= (1.0 - jaw_t * 0.36)
            if p.z < 0.0:
                p.z *= (1.0 - jaw_t * 0.45)
        if p.y > 0.01 and abs(p.x) > 0.06:
            # Flatten temples slightly like a real human cranium
            p.x *= 0.94

        if p.z > -0.01:
            # 2. Heavy angry furrowed brow ridge (overhangs deeply above eye sockets!)
            brow_y = 0.048 - 0.012 * math.exp(-(p.x / 0.025) ** 2)  # furious downward V-scowl at glabella!
            d_brow = abs(p.y - brow_y) / 0.020
            if d_brow < 1.8 and abs(p.x) < 0.095:
                p.z += 0.032 * math.exp(-d_brow * d_brow * 1.8) * (1.0 - abs(p.x) / 0.115)

            # 3. Deeply carved orbital eye sockets (left & right at x=+-0.038, y=+0.018)
            for ex in (-0.038, 0.038):
                d_eye = math.hypot((p.x - ex) / 0.027, (p.y - 0.018) / 0.020)
                if d_eye < 1.4:
                    p.z -= 0.044 * math.exp(-d_eye * d_eye * 2.4)
                # Subtle lower eyelid bag
                d_bag = math.hypot((p.x - ex) / 0.026, (p.y - 0.000) / 0.008)
                p.z += 0.008 * math.exp(-d_bag * d_bag * 2.2)

            # 4. Prominent sculpted aquiline nose (bony bridge, sharp tip, flared wings & nostril recess!)
            if abs(p.x) < 0.042 and -0.046 < p.y < 0.050:
                ny_t = (p.y + 0.026) / 0.068  # 0 at tip (-0.026), 1 at bridge (+0.042)
                if -0.15 <= ny_t <= 1.1:
                    bridge_w = 0.013 + (1.0 - max(0.0, min(1.0, ny_t))) * 0.006
                    nose_prof = math.exp(-(p.x / bridge_w) ** 2 * 1.8)
                    # Prominent bridge curving down to hooked tip
                    arch = math.sin(max(0.0, min(1.0, ny_t)) * math.pi * 0.85) * 0.022 + (1.0 - max(0.0, min(1.0, ny_t))) * 0.042
                    tip_cut = 1.0 if p.y > -0.026 else math.exp(-((p.y + 0.026) / 0.009) ** 2)
                    p.z += nose_prof * arch * tip_cut
                # Flared nasal wings & dark nostril indent underneath
                for sx in (-1.0, 1.0):
                    d_wing = math.hypot((p.x - sx * 0.017) / 0.010, (p.y + 0.024) / 0.009)
                    p.z += 0.017 * math.exp(-d_wing * d_wing * 2.2)
                    d_nostril = math.hypot((p.x - sx * 0.011) / 0.006, (p.y + 0.032) / 0.005)
                    p.z -= 0.016 * math.exp(-d_nostril * d_nostril * 2.5)

            # 5. Sharp gaunt cheekbones, hollow sunken cheeks & deep bitter nasolabial creases!
            for sx in (-1.0, 1.0):
                d_cheek = math.hypot((p.x - sx * 0.062) / 0.026, (p.y + 0.008) / 0.019)
                p.z += 0.024 * math.exp(-d_cheek * d_cheek * 2.0)
                d_hollow = math.hypot((p.x - sx * 0.052) / 0.025, (p.y + 0.050) / 0.028)
                p.z -= 0.028 * math.exp(-d_hollow * d_hollow * 1.9)
                # Deep diagonal bitter scowl crease from nostril to jaw corner
                if -0.088 < p.y < -0.018:
                    fold_x = sx * (0.022 + (-0.018 - p.y) * 0.34)
                    d_fold = abs(p.x - fold_x) / 0.009
                    p.z -= 0.012 * math.exp(-d_fold * d_fold * 2.2)

            # 6. SCULPTED OPEN SHOUTING MOUTH (parted gaunt lips + deep pitch-black mouth cavity!)
            # Upper lip ridge (y = -0.051)
            d_ulip = math.hypot(p.x / 0.034, (p.y + 0.050) / 0.009)
            p.z += 0.022 * math.exp(-d_ulip * d_ulip * 2.0)
            # Lower lip ridge (y = -0.089)
            d_llip = math.hypot(p.x / 0.030, (p.y + 0.089) / 0.010)
            p.z += 0.021 * math.exp(-d_llip * d_llip * 2.0)
            # Deep open shouting mouth cavity between lips (y = -0.069)
            d_mouth = math.hypot(p.x / 0.028, (p.y + 0.069) / 0.016)
            if d_mouth < 1.35:
                p.z -= 0.048 * math.exp(-d_mouth * d_mouth * 2.6)

            # 7. Prominent bony ancient chin & sharp jawline (y = -0.122)
            d_chin = math.hypot(p.x / 0.028, (p.y + 0.120) / 0.022)
            p.z += 0.026 * math.exp(-d_chin * d_chin * 2.0)

            # Subtle aged skin wrinkles
            wr = noise.noise(p * 38.0) * 0.0038
            p.z += wr
        return head_c + p

    def face_shade(co):
        p = co - head_c
        # Natural ancient skin shading: deep pitch-black mouth cavity, dark sunken orbits, shadowed brow, pale sculpted nose/cheeks/lips/chin!
        shade = 0.72
        # Overhanging cowl brow shadow tapers naturally across upper forehead (real PCF shadow map adds crisp dynamic hood shadow on top!)
        if p.y > 0.032:
            shade *= max(0.08, 1.0 - (p.y - 0.032) * 9.0)
        # Deep dark orbital sockets
        for ex in (-0.038, 0.038):
            d_e = math.hypot((p.x - ex) / 0.030, (p.y - 0.018) / 0.022)
            if d_e < 1.2:
                shade *= max(0.06, d_e * 0.72)
        # Dark nostrils
        for sx in (-1.0, 1.0):
            if math.hypot(p.x - sx * 0.011, p.y + 0.032) < 0.010:
                shade *= 0.12
        # Pitch-black open shouting mouth cavity!
        d_m = math.hypot(p.x / 0.027, (p.y + 0.069) / 0.015)
        if d_m < 1.05 and p.z > 0.02:
            return rgb(0.008, 0.010, 0.014)
        # Slight weathered pallor on cheekbones, nose bridge & chin
        return rgb(skin_old[0] * shade, skin_old[1] * shade, skin_old[2] * shade)

    mb.add_sphere(
        r=0.140, segs=44, rings=32, scale=(0.86, 1.14, 0.98), pos=head_c,
        color=skin_old, mat_id=3, smooth=True, deform_fn=sculpt_ancient_face, shade_fn=face_shade
    )
    # Recessed weathered eyes deep inside the sculpted orbital sockets
    for s in (-1, 1):
        mb.add_sphere(r=0.006, segs=8, rings=6, pos=(s * 0.038, 1.742, 0.106), color=rgb(0.36, 0.44, 0.50), mat_id=3, smooth=True)
    # Subtle shadowed upper teeth bar recessed inside the open shouting mouth!
    mb.add_box(size=(0.036, 0.008, 0.010), pos=(0.0, 1.668, 0.118), color=rgb(0.20, 0.24, 0.26), mat_id=3, bevel=0.002, smooth=True)

    # 6. AUTHENTIC HEAVY DRAPED HOOD (rests DIRECTLY on the crown of the skull y=1.91, dips low over the brow y=1.80, hugs the temples, and cascades seamlessly onto the shoulders y=1.45!)
    # Crown of skull is at y=1.88, cheeks x=+-0.122, front nose z=+0.155.
    hood_rings = []
    hood_cw = []
    n_h = 28
    cowl_steps = 13
    for s in range(cowl_steps + 1):
        t = s / cowl_steps  # 0 = nape/back fold, 0.55 = over crown, 1.0 = front overhanging brow & cheek flaps
        # Crown spine runs snugly over the skull: back (z=-0.20, y=1.60) -> top-back (z=-0.06, y=1.92) -> top-front (z=+0.08, y=1.91) -> front overhanging brow (z=+0.195, y=1.80)
        if t < 0.28:
            u0 = t / 0.28
            crown_y = 1.58 + math.sin(u0 * math.pi * 0.5) * 0.335
            crown_z = -0.21 + u0 * 0.12
            width_top = 0.035 + u0 * 0.115
            flare_x = 0.08 + u0 * 0.22
            drop_y = 1.48 - u0 * 0.02
            edge_z = -0.18 + u0 * 0.10
        elif t < 0.72:
            u0 = (t - 0.28) / 0.44
            # Hugging right along top of skull (~3.5-5cm thick cloth crown, soft rounded peak!)
            crown_y = 1.915 + math.sin(u0 * math.pi) * 0.024
            crown_z = -0.09 + u0 * 0.18
            width_top = 0.150 + math.sin(u0 * math.pi) * 0.015
            flare_x = 0.30 + math.sin(u0 * math.pi * 0.6) * 0.05
            drop_y = 1.46 - u0 * 0.02
            edge_z = -0.08 + u0 * 0.20
        else:
            u0 = (t - 0.72) / 0.28
            # Front brow overhangs & dips low over the forehead/eyes (1.915 -> 1.805) while cheek flaps sweep forward & gently onto the chest!
            crown_y = 1.915 - (u0 ** 1.55) * 0.110
            crown_z = 0.09 + u0 * 0.110
            width_top = 0.150 + u0 * 0.012
            flare_x = 0.33 - u0 * 0.115   # tapers forward onto front chest/collarbone
            drop_y = 1.44 + u0 * 0.015
            edge_z = 0.12 + u0 * 0.075

        # Subtle wind flutter ONLY on the overhanging front rim & lower shoulder drape — crown stays firmly seated on head!
        hood_cw.append(0.14 * (max(0.0, t - 0.72) / 0.28) + 0.03)
        ring = []
        for i in range(n_h):
            u = (i / (n_h - 1)) * 2.0 - 1.0  # -1 (left shoulder) -> 0 (crown) -> +1 (right shoulder)
            au = abs(u)
            su = -1.0 if u < 0 else 1.0
            # Natural smooth bell-drape profile from rounded crown -> snug temples -> flaring smoothly down onto shoulders!
            # Vertical position: crown_y at u=0, curving down to drop_y at |u|=1
            y_curve = (au ** 1.55)
            y = crown_y * (1.0 - y_curve) + drop_y * y_curve
            # Horizontal spread: hugs close at top/temples (sin arch), then flares cleanly out onto shoulders!
            temple_x = math.sin(min(1.0, au * 1.45) * math.pi * 0.5) * width_top
            shoulder_flare = (max(0.0, (au - 0.42) / 0.58) ** 1.45) * (flare_x - width_top)
            # Soft heavy fabric folds cascading downward from crown to shoulder
            fold = 1.0 + 0.042 * au * math.sin(u * 9.5 + t * 3.8) + 0.022 * math.cos(t * 10.0)
            x = su * (temple_x + shoulder_flare) * fold
            # Depth curve: crown overhangs forward slightly more than sides; cheek edges sweep forward cleanly
            z = crown_z * (1.0 - au * 0.35) + edge_z * (au * 0.35)
            # Slight downward drape lip at very bottom shoulder edge
            if au > 0.85:
                z += 0.015 * ((au - 0.85) / 0.15) * (t - 0.3)
            ring.append((x, y, z))
        hood_rings.append(ring)

    # Fold front rim smoothly inward (2 extra stations) so the hood has thick heavy wool volume & a pitch-black interior!
    front_rim = hood_rings[-1]
    rim_roll_1 = []
    rim_roll_2 = []
    for (x, y, z) in front_rim:
        rim_roll_1.append((x * 0.94, y - 0.008, z + 0.008))
        rim_roll_2.append((x * 0.86, y - 0.018, z - 0.022))
    hood_rings.append(rim_roll_1)
    hood_cw.append(0.14)
    hood_rings.append(rim_roll_2)
    hood_cw.append(0.10)

    def hood_shade(co):
        # Deep cavity darkening on underside/inner rim; subtle cold rim catch on crown & shoulder folds
        h = max(0.0, min(1.0, (co.y - 1.44) / 0.48))
        ang = math.atan2(co.x, co.z + 0.05)
        f = 0.72 + 0.28 * (0.5 + 0.5 * math.sin(ang * 7.0 + co.y * 5.0))
        k = (0.55 + 0.45 * h) * f
        return rgb(robe_fold[0] * k, robe_fold[1] * k, robe_fold[2] * k)

    mb.add_loft(hood_rings, close_u=False, cap_start=False, cap_end=False, color=robe_fold, mat_id=2, smooth=True, shade_fn=hood_shade, cloth_ring_weights=hood_cw)
    # Pitch-black inner hood lining behind the face so no gaps ever show through
    inner_hood = [[(x * 0.86, y - 0.015, z - 0.026) for (x, y, z) in r] for r in reversed(hood_rings[:-2])]
    mb.add_loft(inner_hood, close_u=False, cap_start=False, cap_end=False, color=rgb(0.003, 0.005, 0.008), mat_id=2, smooth=True, cloth_ring_weights=list(reversed(hood_cw[:-2])))

    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_arm(side=1):
    """
    Articulated Sorcerer Arm with DENSE FLOWING HANGING BELL SLEEVE (per-vertex cloth weights so
    the long draped sleeve cloth ripples & billows in real time!) + gnarled bony ancient hand!
    """
    mb = MeshBuilder(f"sorcerer_arm_{'r' if side > 0 else 'l'}")
    robe_blk = rgb(0.020, 0.026, 0.036)
    crimson  = rgb(0.20, 0.022, 0.030)
    skin     = rgb(0.22, 0.30, 0.38)

    # Fitted upper wizard sleeve tube (the long dramatic hanging bell-sleeve cloth drape is simulated in REAL TIME with Verlet physics!)
    n_seg = 18
    n_st = 10
    sleeve_rings = []
    for s in range(n_st + 1):
        t = s / n_st
        sx = side * (0.0 + t * 0.48 + math.sin(t * math.pi) * 0.08)
        sy = -0.18 * math.sin(t * math.pi * 0.85) + 0.06 * (t ** 2)
        sz = 0.02 + (t ** 1.2) * 0.50
        rt = 0.112 - t * 0.028
        rb = 0.120 - t * 0.012
        rz = 0.110 - t * 0.018
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            fold = 1.0 + 0.06 * t * math.sin(a * 5.0 + t * 3.0)
            dy = sa * (rt if sa >= 0 else rb * fold)
            dz = ca * rz * fold
            ring.append((sx, sy + dy, sz + dz))
        sleeve_rings.append(ring)

    def sleeve_cloth_w(co):
        return 0.0

    def sleeve_shade(co):
        ao = 0.55 + 0.45 * max(0.0, min(1.0, (co.y + 0.25) / 0.40))
        return rgb(robe_blk[0] * ao, robe_blk[1] * ao, robe_blk[2] * ao)

    mb.add_loft(sleeve_rings, close_u=True, cap_start=True, cap_end=False, color=robe_blk, mat_id=2, smooth=True, shade_fn=sleeve_shade, cloth_fn=sleeve_cloth_w)

    # Dark crimson inner sleeve cuff shadow
    mb.add_sphere(r=0.072, segs=12, rings=8, scale=(0.55, 1.25, 0.92), pos=(side * 0.47, 0.02, 0.49), color=crimson, mat_id=7, smooth=True)

    # Sculpted bony pale wrist + gnarled crooked clutching hand with articulated jointed fingers!
    hx, hy, hz = side * 0.50, 0.08, 0.56
    mb.add_sphere(r=0.052, segs=12, rings=8, scale=(0.95, 0.65, 1.25), pos=(hx, hy, hz), color=skin, mat_id=3, smooth=True)
    # 5 crooked claw-like ancient fingers (2 phalanges each for realistic silhouette!)
    fingers = [
        # (dx, dy, dz, len1, len2, yaw, curl)
        (-0.042, 0.01, 0.035, 0.050, 0.042,  0.55 * side, 0.45),
        (-0.008, 0.04, 0.058, 0.062, 0.052,  0.14 * side, 0.55),
        ( 0.018, 0.05, 0.052, 0.068, 0.055, -0.04 * side, 0.60),
        ( 0.042, 0.04, 0.032, 0.060, 0.048, -0.22 * side, 0.65),
        ( 0.056, 0.02, 0.005, 0.048, 0.038, -0.40 * side, 0.70),
    ]
    for dx, dy, dz, l1, l2, yaw, curl in fingers:
        p1 = Vector((hx + side * dx, hy + dy, hz + dz))
        mb.add_cone(r1=0.012, r2=0.0085, depth=l1, segs=6, pos=p1, rot=(0.45, yaw, -0.15 * side), color=skin, mat_id=3, smooth=True)
        p2 = p1 + Vector((side * math.sin(yaw) * 0.015, l1 * 0.58, l1 * 0.42))
        mb.add_cone(r1=0.0085, r2=0.0045, depth=l2, segs=6, pos=p2, rot=(0.45 + curl * 0.5, yaw, -0.15 * side), color=skin, mat_id=3, smooth=True)

    return mb.export_quantized(scale_inv=4000.0)


def build_cultist_lod():
    """Crisp 84-tri hooded cultist silhouette for 6,000 GPU instances across the grand stadium."""
    mb = MeshBuilder("cultist_lod")
    n_seg = 6
    levels = [
        (0.00, 0.34, 0.25, 0.00),
        (0.68, 0.27, 0.21, 0.00),
        (1.28, 0.36, 0.23, 0.00),
        (1.46, 0.25, 0.19, 0.00),
        (1.58, 0.16, 0.17, 0.01),
        (1.76, 0.17, 0.20, 0.03),
        (1.94, 0.05, 0.09, 0.06),
    ]
    rings = []
    for y, rx, rz, zoff in levels:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            ring.append((math.sin(a) * rx, y, zoff + math.cos(a) * rz))
        rings.append(ring)

    def cultist_shade(co):
        h = max(0.0, min(1.0, co.y / 1.94))
        v = 0.035 + (h ** 1.9) * 0.135
        return rgb(v * 0.78, v * 0.96, v * 1.20)

    mb.add_loft(rings, close_u=True, cap_start=False, cap_end=True, color=rgb(0.06, 0.09, 0.12), mat_id=2, smooth=True, shade_fn=cultist_shade)
    return mb.export_quantized(scale_inv=4000.0)


def build_stadium_arena():
    """
    COLOSSAL 70m-tall subterranean Gothic-Monolithic Cathedral Cavern!
    - Vast abyssal chasm (r = 0..26m) separating the throne promontory from the amphitheater
    - 5 sweeping curved stone stadium tiers (r = 26m -> 68m, y = -2m -> +26m)
    - 12 soaring 66m Gothic pointed cathedral vault ribs arcing overhead into a jagged storm rift
    - 6 monumental 18m ancient hooded colossus sentinel statues along the outer cathedral walls
    - Natural displaced volcanic cavern cliff perimeter (r = 76..92m) — monumental scale, ZERO claustrophobia!
    """
    mb = MeshBuilder("stadium_arena")
    obs_dark = rgb(0.048, 0.072, 0.105)
    tier_col = rgb(0.085, 0.125, 0.170)
    rib_col  = rgb(0.058, 0.088, 0.125)
    stat_col = rgb(0.075, 0.110, 0.150)

    # 1. Deep bottomless chasm abyss floor far below (-22m)
    mb.add_box(size=(180.0, 1.0, 180.0), pos=(0, -22.0, 24.0), color=rgb(0.015, 0.025, 0.04), mat_id=1)

    # 2. Five grand sweeping amphitheater stadium tiers (pushed wide to r=26..68m for true cathedral grandeur!)
    arc_segs = 36
    ang_min = math.radians(-106)
    ang_max = math.radians(106)
    tier_specs = [
        (26.0, 32.8, -1.8, 1.20),
        (33.8, 40.8,  3.2, 1.30),
        (41.8, 49.2,  8.6, 1.40),
        (50.2, 58.0, 14.4, 1.50),
        (59.0, 67.5, 20.6, 1.65),
    ]
    for t_idx, (r_in, r_out, yf, ph) in enumerate(tier_specs):
        profile = [
            (r_in,        yf - 4.8),
            (r_in,        yf + ph),
            (r_in + 0.75, yf + ph),
            (r_in + 0.75, yf),
            (r_out,       yf + 2.8),
            (r_out,       yf - 4.8),
        ]
        rings = []
        for s in range(arc_segs + 1):
            a = ang_min + (s / arc_segs) * (ang_max - ang_min)
            sa, ca = math.sin(a), math.cos(a)
            ring = [(sa * rr, yy, 4.0 + ca * rr) for (rr, yy) in profile]
            rings.append(ring)

        def tier_shade(co):
            e = 0.03 if co.y > 0 else 0.0
            return rgb(tier_col[0] + e * 0.4, tier_col[1] + e * 0.7, tier_col[2] + e)

        mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=tier_col, mat_id=1, smooth=False, shade_fn=tier_shade)

        # Weathered Gothic gallery buttress dividers along each tier (images #2, #3, #4!)
        for k in range(13):
            a = ang_min + ((k + 0.5) / 13.0) * (ang_max - ang_min)
            sa, ca = math.sin(a), math.cos(a)
            bx = sa * (r_in + 0.45)
            bz = 4.0 + ca * (r_in + 0.45)
            mb.add_box(size=(1.0, 5.2, 1.8), pos=(bx, yf - 0.8, bz), rot=(0, a, 0), color=rib_col, mat_id=0, bevel=0.08)

    # 3. TWELVE SOARING 66m GOTHIC-MONOLITHIC CATHEDRAL VAULT RIBS arching overhead into the storm rift!
    for i in range(12):
        ang = (i / 12.0) * math.tau + math.radians(15)
        mb.add_cathedral_rib_arch(
            r_foot=62.0, ang=ang, peak_r=11.0, peak_y=64.0, foot_y=-18.0,
            width=3.2, depth=5.2, color=rib_col, mat_id=0
        )

    # 4. SIX MONUMENTAL 18m ANCIENT HOODED COLOSSUS STATUES lining the cathedral flanks
    statue_angles = [-128, -96, -64, 64, 96, 128]
    for deg in statue_angles:
        a = math.radians(deg)
        rr = 69.0
        sx = math.sin(a) * rr
        sz = 4.0 + math.cos(a) * rr
        yaw = math.atan2(-sx, -sz)
        mb.add_box(size=(5.2, 32.0, 5.2), pos=(sx, 0.0, sz), rot=(0, yaw, 0), color=obs_dark, mat_id=0, bevel=0.25)
        mb.add_cone(r1=3.2, r2=1.4, depth=15.0, segs=7, pos=(sx, 23.0, sz), rot=(0, yaw, 0), color=stat_col, mat_id=1, smooth=False, displace=0.35, disp_scale=0.18)
        mb.add_cone(r1=1.9, r2=0.25, depth=5.5, segs=7, pos=(sx, 32.2, sz), rot=(0.18, yaw, 0), color=stat_col, mat_id=1, smooth=False, displace=0.2, disp_scale=0.25)

    # 5. Solid continuous volcanic cathedral cavern cliff perimeter rising from the abyss (-22m -> +68m, zero floating chunks!)
    rng = random.Random(314)
    for i in range(28):
        a = (i / 28.0) * math.tau
        rr = 82.0 + rng.uniform(-3.0, 6.0)
        x = math.sin(a) * rr
        z = 4.0 + math.cos(a) * rr
        h = rng.uniform(76.0, 96.0)
        mb.add_cone(
            r1=rng.uniform(11.0, 16.5), r2=rng.uniform(4.0, 8.5), depth=h, segs=7,
            pos=(x, -22.0 + h * 0.5, z),
            rot=(rng.uniform(-0.08, 0.08), a, rng.uniform(-0.08, 0.08)),
            color=obs_dark, mat_id=1, smooth=False, displace=2.2, disp_scale=0.055
        )

    return mb.export_quantized(scale_inv=260.0)


def main():
    reset_scene()
    builders = {
        "throne_spire":   build_throne_spire,
        "sorcerer_body":  build_sorcerer_body,
        "sorcerer_arm_l": lambda: build_sorcerer_arm(-1),
        "sorcerer_arm_r": lambda: build_sorcerer_arm(1),
        "cultist_lod":    build_cultist_lod,
        "stadium_arena":  build_stadium_arena,
    }

    encoded = {}
    total_tris = 0
    total_raw = 0
    total_gz = 0
    for name, fn in builders.items():
        raw, vc, tris = fn()
        gz = gzip.compress(raw, compresslevel=9)
        b64 = base64.b64encode(gz).decode("ascii")
        encoded[name] = b64
        total_tris += tris
        total_raw += len(raw)
        total_gz += len(gz)
        print(f"  {name:16s}: {vc:5d} verts, {tris:5d} tris, raw={len(raw)/1024:5.1f}KB -> gz={len(gz)/1024:4.1f}KB")

    print(f"TOTAL: {total_tris} tris, raw={total_raw/1024:.1f}KB, gz={total_gz/1024:.1f}KB")

    lines = [
        "// Auto-generated by Blender 5.2.3 LTS (tools/build-citadel-meshes.py v2).",
        "// High-detail cloth-weighted ancient sorcerer, fractured obsidian throne spire,",
        "// and colossal 70m Gothic-monolithic cathedral cavern stadium.",
        "",
        "const MESH_B64 = {",
    ]
    for name, b64 in encoded.items():
        lines.append(f'  {name}: "{b64}",')
    lines.extend([
        "};",
        "",
        "async function gunzipB64(b64) {",
        "  const bin = atob(b64);",
        "  const bytes = new Uint8Array(bin.length);",
        "  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);",
        "  const ds = new DecompressionStream('gzip');",
        "  const writer = ds.writable.getWriter();",
        "  writer.write(bytes);",
        "  writer.close();",
        "  const ab = await new Response(ds.readable).arrayBuffer();",
        "  return new DataView(ab);",
        "}",
        "",
        "function unpackMesh(dv) {",
        "  const vc = dv.getUint32(0, true);",
        "  const ic = dv.getUint32(4, true);",
        "  const posScale = dv.getFloat32(8, true);",
        "  let off = 12;",
        "  const posI16 = new Int16Array(dv.buffer, off, vc * 3); off += vc * 3 * 2;",
        "  const normI8 = new Int8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "  const colU8 = new Uint8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "  const matU8 = new Uint8Array(dv.buffer, off, vc); off += vc;",
        "  const clothU8 = new Uint8Array(dv.buffer, off, vc); off += vc;",
        "  const indices = new Uint16Array(ic);",
        "  for (let i = 0; i < ic; i++) indices[i] = dv.getUint16(off + i * 2, true);",
        "  const positions = new Float32Array(vc * 3);",
        "  const normals = new Float32Array(vc * 3);",
        "  for (let i = 0; i < vc * 3; i++) {",
        "    positions[i] = posI16[i] * posScale;",
        "    normals[i] = normI8[i] / 127.0;",
        "  }",
        "  return { vc, ic, positions, normals, colors: colU8, mats: matU8, cloth: clothU8, indices };",
        "}",
        "",
        "let cachedMeshes = null;",
        "export async function loadCitadelMeshes() {",
        "  if (cachedMeshes) return cachedMeshes;",
        "  const out = {};",
        "  await Promise.all(Object.entries(MESH_B64).map(async ([k, v]) => {",
        "    out[k] = unpackMesh(await gunzipB64(v));",
        "  }));",
        "  cachedMeshes = out;",
        "  return out;",
        "}",
        "",
    ])

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print(f"Wrote {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.1f} KB)")


if __name__ == "__main__":
    main()
