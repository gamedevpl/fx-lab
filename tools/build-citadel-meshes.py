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
CC0_HUMAN_BLEND = "/Users/gtanczyk/src/fx-lab/tools/cc0-human-parts.blend"  # Official Blender Studio Human Base Meshes v1.0.0 (CC0 1.0 Public Domain)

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
        self.mx_layer = self.bm.verts.layers.float.new("MorphX")
        self.my_layer = self.bm.verts.layers.float.new("MorphY")
        self.mz_layer = self.bm.verts.layers.float.new("MorphZ")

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

    def export_quantized(self, scale_inv=300.0, include_morph=False, morph_scale_inv=1800.0):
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
                if include_morph:
                    mx = max(-127, min(127, int(round(v[self.mx_layer] * morph_scale_inv))))
                    my = max(-127, min(127, int(round(v[self.my_layer] * morph_scale_inv))))
                    mz = max(-127, min(127, int(round(v[self.mz_layer] * morph_scale_inv))))
                else:
                    mx = my = mz = 0
                key = (px, py, pz, nx, ny, nz, cr, cg, cb, mat_id, cw, mx, my, mz)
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
        morph_buf = bytearray(vc * 3) if include_morph else b""
        for i, (px, py, pz, nx, ny, nz, cr, cg, cb, m, cw, mx, my, mz) in enumerate(verts_out):
            struct.pack_into("<hhh", pos_buf, i * 6, px, py, pz)
            struct.pack_into("<bbb", norm_buf, i * 3, nx, ny, nz)
            struct.pack_into("<BBB", col_buf, i * 3, cr, cg, cb)
            mat_buf[i] = m & 0xFF
            cloth_buf[i] = cw & 0xFF
            if include_morph:
                struct.pack_into("<bbb", morph_buf, i * 3, mx, my, mz)

        idx_buf = bytearray(ic * 2)
        for i, ix in enumerate(indices_out):
            struct.pack_into("<H", idx_buf, i * 2, ix)

        flags = 1 if include_morph else 0
        mscale = (1.0 / morph_scale_inv) if include_morph else 0.0
        header = struct.pack("<IIfIf", vc, ic, 1.0 / scale_inv, flags, mscale)
        raw = bytes(header) + bytes(pos_buf) + bytes(norm_buf) + bytes(col_buf) + bytes(mat_buf) + bytes(cloth_buf) + bytes(morph_buf) + bytes(idx_buf)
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
    COMPLETELY REBUILT ANCIENT MONASTIC SORCERER HABIT (modeled directly on Exegol Emperor reference!).
    Unified heavy A-frame dark monk's habit:
      - Wide pleated floor-length monastic robe + thick overlapping V-lapels
      - Deep broody blood-crimson inner monastic surplice tucked inside the V-lapels
      - Sleek vertical silver-steel ribbed monastic belt clasp (| | | [ ] |)
      - Iconic sharp Gothic pointed monk hood sweeping continuously onto curled-out cowl shoulders
    Head & articulated lower jaw are exported as separate meshes (sorcerer_head, sorcerer_jaw) for live voice-driven lip-sync!
    """
    mb = MeshBuilder("sorcerer_body")
    robe_blk  = rgb(0.015, 0.019, 0.028)
    robe_fold = rgb(0.022, 0.029, 0.042)
    crimson   = rgb(0.11, 0.008, 0.012)
    steel     = rgb(0.32, 0.42, 0.52)

    def robe_shade(co):
        ang = math.atan2(co.x, co.z + 0.04)
        fold_ao = 0.60 + 0.40 * (0.5 + 0.5 * math.sin(ang * 6.0 + co.y * 0.7))
        h_ao = 0.55 + 0.45 * min(1.0, co.y / 1.55)
        k = fold_ao * h_ao
        return rgb(robe_fold[0] * k, robe_fold[1] * k, robe_fold[2] * k)

    # 1. TALL, HEAVY COLUMNAR MONK'S HABIT (imposing vertical silhouette — NO lampshade cone flare!)
    n_seg = 36
    n_rows = 16
    robe_rings = []
    robe_cw = []
    for r in range(n_rows + 1):
        t = r / n_rows  # 0 = floor hem, 1 = neck collar
        y = t * 1.56
        if t < 0.56:
            # Heavy vertical monastic wool drape: hangs nearly straight down from waist to floor with gentle gravity drape!
            u = t / 0.56
            flare = (1.0 - u) ** 1.35
            rx = 0.295 + 0.135 * flare   # 0.43m hem -> 0.295m waist (tall columnar silhouette!)
            rz = 0.230 + 0.085 * flare   # 0.315m hem -> 0.230m waist
        elif t < 0.87:
            # Dignified cloaked chest & naturally sloping monastic shoulders (t=0.87, y=1.36)
            u = (t - 0.56) / 0.31
            rx = 0.295 * (1.0 - u) + 0.385 * u
            rz = 0.230 * (1.0 - u) + 0.245 * u
        else:
            # Smooth continuous slope from shoulders into neck collar
            u = (t - 0.87) / 0.13
            rx = 0.385 * (1.0 - u) + 0.125 * u
            rz = 0.245 * (1.0 - u) + 0.125 * u

        # Subtle lower-hem motion only (heavy wet wool, never blows out like a skirt)
        cw = max(0.0, ((0.42 - t) / 0.42) ** 1.7) * 0.26 if t < 0.42 else 0.0
        robe_cw.append(cw)

        fold_amp = (1.0 - t * 0.65) * 0.075
        z_off = -0.025 * (1.0 - t) - 0.015
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            f1 = math.sin(a * 7.0 + t * 0.4) * 0.55
            f2 = math.cos(a * 11.0 - t * 0.7) * 0.30
            f3 = math.sin(a * 17.0 + t * 1.1) * 0.15
            y_tat = y + (0.025 * abs(math.sin(a * 9.0 + 0.4)) if r == 0 else 0.0)
            rad_mul = 1.0 + fold_amp * (f1 + f2 + f3)
            # Carved V-opening down center chest (+Z, t=0.56..0.94) framing the dark crimson surplice
            chest_w = max(0.0, min(1.0, (t - 0.55) / 0.32))
            front_indent = -0.055 * math.exp(-((math.sin(a)) ** 2) * 20.0) * (1.0 if math.cos(a) > 0 else 0.0) * chest_w
            x = math.sin(a) * rx * rad_mul
            z = z_off + math.cos(a) * rz * rad_mul + front_indent
            ring.append((x, y_tat, z))
        robe_rings.append(ring)

    mb.add_loft(robe_rings, close_u=True, cap_start=True, cap_end=False, color=robe_blk, mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=robe_cw)

    # 2. OVERLAPPING DIAGONAL MONASTIC OUTER ROBE LAPELS (hug the slimmer chest cleanly!)
    for side in (-1, 1):
        lap_rings = []
        for r in range(10):
            v = r / 9.0  # 0 = neck/shoulder collar (y=1.50) -> 1 = waist belt (y=0.88)
            y = 1.50 - v * 0.62
            inner_x = side * (0.125 * (1.0 - v * 0.72) + 0.022)
            outer_x = side * (0.24 + v * 0.12)
            z_base = 0.185 + math.sin(v * math.pi) * 0.055
            ring = []
            for c in range(7):
                u = c / 6.0
                x = inner_x * (1.0 - u) + outer_x * u
                z = z_base * (1.0 - u * 0.38) + 0.018 * math.sin(u * math.pi)
                ring.append((x, y, z))
            lap_rings.append(ring)
        mb.add_loft(lap_rings, close_u=False, cap_start=False, cap_end=False, color=robe_fold, mat_id=2, smooth=True, shade_fn=robe_shade)

    # 3. RECESSED DEEP BLOOD-CRIMSON INNER MONASTIC SURPLICE + HIGH NECK COLLAR
    chest_rings = []
    for r in range(8):
        v = r / 7.0
        y = 0.92 + v * 0.62
        w = 0.065 + v * 0.072
        ring = []
        for c in range(9):
            u = (c / 8.0) * 2.0 - 1.0
            x = u * w
            z = 0.178 + (1.0 - u * u) * 0.028 + 0.005 * math.sin(u * 10.0 + v * 4.0)
            ring.append((x, y, z))
        chest_rings.append(ring)
    mb.add_loft(chest_rings, close_u=False, cap_start=False, cap_end=False, color=crimson, mat_id=7, smooth=True)
    # High dark monastic turtleneck collar wrapping the neck base (y=1.45..1.595)
    collar_rings = []
    for r in range(5):
        v = r / 4.0
        cy = 1.45 + v * 0.145
        crx = 0.165 - v * 0.058
        crz = 0.155 - v * 0.048
        ring = []
        for i in range(20):
            a = (i / 20) * math.tau
            ring.append((math.sin(a) * crx, cy, 0.005 + math.cos(a) * crz))
        collar_rings.append(ring)
    mb.add_loft(collar_rings, close_u=True, cap_start=False, cap_end=False, color=rgb(0.06, 0.006, 0.009), mat_id=7, smooth=True)

    # 4. WIDE MONASTIC BELT + ICONIC VERTICAL RIBBED SILVER-STEEL CLASP (hugs the slimmer columnar waist!)
    belt_rings = []
    for r in range(4):
        v = r / 3.0
        y = 0.87 + v * 0.095
        ring = []
        for i in range(28):
            a = (i / 28) * math.tau
            ring.append((math.sin(a) * 0.312, y, -0.012 + math.cos(a) * 0.246))
        belt_rings.append(ring)
    mb.add_loft(belt_rings, close_u=True, cap_start=False, cap_end=False, color=rgb(0.010, 0.013, 0.018), mat_id=2, smooth=True)
    mb.add_box(size=(0.185, 0.080, 0.026), pos=(0.0, 0.918, 0.236), color=rgb(0.05, 0.07, 0.10), mat_id=4, bevel=0.006, smooth=False)
    for bx in (-0.070, -0.048, -0.026, 0.040, 0.066):
        mb.add_box(size=(0.011, 0.068, 0.018), pos=(bx, 0.918, 0.249), color=steel, mat_id=4, bevel=0.003, smooth=False)
    mb.add_box(size=(0.040, 0.066, 0.022), pos=(0.007, 0.918, 0.251), color=rgb(0.28, 0.055, 0.042), mat_id=7, bevel=0.004, smooth=False)
    mb.add_box(size=(0.052, 0.074, 0.014), pos=(0.007, 0.918, 0.244), color=steel, mat_id=4, bevel=0.003, smooth=False)

    # 5. NATURAL DRAPED MONK HOOD / COWL (hugs head closely and settles naturally onto the shoulders — NO stiff floating tent!)
    hood_rings = []
    hood_cw = []
    n_h = 30
    cowl_steps = 14
    for s in range(cowl_steps + 1):
        t = s / cowl_steps  # 0 = back nape, 0.55 = draped crown, 1.0 = shadowed front brow resting cleanly into shoulders
        if t < 0.28:
            u0 = t / 0.28
            crown_y = 1.54 + math.sin(u0 * math.pi * 0.5) * 0.36
            crown_z = -0.23 + u0 * 0.13
            peak_add = 0.008 + u0 * 0.012
            mid_x = 0.075 + u0 * 0.105
            flare_x = 0.12 + u0 * 0.18
            drop_y = 1.40 - u0 * 0.02
            edge_z = -0.18 + u0 * 0.10
        elif t < 0.68:
            u0 = (t - 0.28) / 0.40
            crown_y = 1.91 + math.sin(u0 * math.pi) * 0.022
            crown_z = -0.10 + u0 * 0.18
            peak_add = 0.020 + math.sin(u0 * math.pi) * 0.010
            mid_x = 0.172 + math.sin(u0 * math.pi) * 0.010
            flare_x = 0.285 + math.sin(u0 * math.pi * 0.6) * 0.03
            drop_y = 1.38 - u0 * 0.02
            edge_z = -0.08 + u0 * 0.17
        else:
            u0 = (t - 0.68) / 0.32
            crown_y = 1.91 - (u0 ** 1.35) * 0.135
            crown_z = 0.08 + u0 * 0.155
            peak_add = 0.022 * (1.0 - u0 * 0.30)
            mid_x = 0.168 - u0 * 0.012
            flare_x = 0.275 - u0 * 0.045  # tucks back cleanly onto front lapels instead of jutting out into air!
            drop_y = 1.36 + u0 * 0.02
            edge_z = 0.09 + u0 * 0.065

        hood_cw.append(0.04 * (max(0.0, t - 0.72) / 0.28) + 0.008)
        ring = []
        for i in range(n_h):
            u = (i / (n_h - 1)) * 2.0 - 1.0
            au = abs(u)
            su = -1.0 if u < 0 else 1.0
            apex_point = peak_add * ((1.0 - au) ** 2.2)
            y_curve = (au ** 1.42)
            y_base = crown_y * (1.0 - y_curve) + drop_y * y_curve
            # Gently settles onto the shoulder contour instead of flaring outward like a lampshade
            y = y_base + apex_point
            temple_x = math.sin(min(1.0, au * 1.32) * math.pi * 0.5) * mid_x
            shoulder_flare = (max(0.0, (au - 0.45) / 0.55) ** 1.35) * (flare_x - mid_x)
            fold = 1.0 + 0.028 * au * math.sin(u * 8.5 + t * 3.5) + 0.014 * math.cos(t * 9.0)
            x = su * (temple_x + shoulder_flare) * fold
            z = crown_z * (1.0 - au * 0.42) + edge_z * (au * 0.42)
            ring.append((x, y, z))
        hood_rings.append(ring)

    # Thick rolled wool front rim folding smoothly inward into a pitch-black inner hood cavity
    front_rim = hood_rings[-1]
    rim_roll_1 = [(x * 0.95, y - 0.008, z + 0.010) for (x, y, z) in front_rim]
    rim_roll_2 = [(x * 0.87, y - 0.018, z - 0.024) for (x, y, z) in front_rim]
    hood_rings.extend([rim_roll_1, rim_roll_2])
    hood_cw.extend([0.08, 0.05])

    def hood_shade(co):
        h = max(0.0, min(1.0, (co.y - 1.40) / 0.56))
        ang = math.atan2(co.x, co.z + 0.05)
        f = 0.70 + 0.30 * (0.5 + 0.5 * math.sin(ang * 7.0 + co.y * 5.0))
        k = (0.50 + 0.50 * h) * f
        return rgb(robe_fold[0] * k, robe_fold[1] * k, robe_fold[2] * k)

    mb.add_loft(hood_rings, close_u=False, cap_start=False, cap_end=False, color=robe_fold, mat_id=2, smooth=True, shade_fn=hood_shade, cloth_ring_weights=hood_cw)
    inner_hood = [[(x * 0.86, y - 0.015, z - 0.028) for (x, y, z) in r] for r in reversed(hood_rings[:-2])]
    mb.add_loft(inner_hood, close_u=False, cap_start=False, cap_end=False, color=rgb(0.002, 0.003, 0.005), mat_id=2, smooth=True, cloth_ring_weights=list(reversed(hood_cw[:-2])))

    return mb.export_quantized(scale_inv=4000.0)


def load_cc0_objects(names):
    """Append clean CC0 human anatomy objects from Blender Studio's Human Base Meshes v1.0.0 (cached in bpy.data)."""
    loaded = {}
    missing = [n for n in names if n not in bpy.data.objects]
    if missing:
        with bpy.data.libraries.load(CC0_HUMAN_BLEND, link=False) as (data_from, data_to):
            data_to.objects = [n for n in missing if n in data_from.objects]
    for n in names:
        if n in bpy.data.objects:
            loaded[n] = bpy.data.objects[n]
    return loaded


def build_sorcerer_head():
    """
    REAL ANATOMICAL HUMAN HEAD & SEAMLESS BLENDSHAPE LIP-SYNC MORPH TARGET!
    Built from Blender Studio's official CC0 'GEO-head_animation_realistic' + real eyeballs.
    Keeps 100% genuine human anatomy (real nose, lips, eyelids, cheekbones, jaw, ears, neck) with
    only dignified subtle aging (ZERO reptilian/Quasimodo distortion!), plus a smooth vertex-morph
    target computed directly from the mesh's anatomical lower-jaw face set (face_set 24) so the
    real mouth opens & speaks seamlessly in sync with live audio!
    """
    mb = MeshBuilder("sorcerer_head")
    skin_old = rgb(0.24, 0.30, 0.36)

    objs = load_cc0_objects([
        "GEO-head_animation_realistic",
        "GEO-head_animation_realistic.sclera.L",
        "GEO-head_animation_realistic.sclera.R",
    ])
    head_obj = objs["GEO-head_animation_realistic"]
    src_mesh = head_obj.data

    # Extract per-polygon face set IDs (24 = lower jaw/lip/chin, 7 = inner mouth cavity, 5/6 = eye sockets, 36 = wide chest bust)
    fs_attr = src_mesh.attributes.get(".sculpt_face_set")
    poly_fs = [fs_attr.data[p.index].value for p in src_mesh.polygons] if fs_attr else [0] * len(src_mesh.polygons)

    n_v = len(src_mesh.vertices)
    vert_fs = [set() for _ in range(n_v)]
    vert_adj = [set() for _ in range(n_v)]
    for p in src_mesh.polygons:
        sid = poly_fs[p.index]
        vs = list(p.vertices)
        for vi in vs:
            vert_fs[vi].add(sid)
        for k in range(len(vs)):
            a, b = vs[k], vs[(k + 1) % len(vs)]
            vert_adj[a].add(b)
            vert_adj[b].add(a)

    # Clean continuous lower-jaw morph weights (ZERO stray center buck-tooth vertices!):
    # Every vertex in face_set 24 (lower jaw/lip/chin) moves cleanly; inner mouth bag (face_set 7) transitions smoothly by height!
    jaw_w = [0.0] * n_v
    upper_pin = [False] * n_v
    for vi, v in enumerate(src_mesh.vertices):
        fss = vert_fs[vi]
        co = v.co
        if 24 in fss:
            jaw_w[vi] = 1.0
        elif 7 in fss:
            jaw_w[vi] = max(0.0, min(1.0, (0.237 - co.y) / 0.014))
        elif (33 in fss or 11 in fss) and co.y > 0.234:
            upper_pin[vi] = True

    # Smooth 2-pass topological blur onto adjacent lower cheeks & throat (keeping upper lip pinned!) for zero-seam lip-sync!
    for _ in range(2):
        nxt = list(jaw_w)
        for vi in range(n_v):
            if upper_pin[vi] or jaw_w[vi] >= 0.99:
                continue
            if vert_adj[vi]:
                avg = sum(jaw_w[nb] for nb in vert_adj[vi]) / len(vert_adj[vi])
                if src_mesh.vertices[vi].co.y < 0.258 and src_mesh.vertices[vi].co.z > 0.015:
                    nxt[vi] = max(jaw_w[vi], avg * 0.82)
        jaw_w = nxt

    # Real adult-scale human head filling the monastic hood cleanly (chin ~1.58, lips ~1.66, eyes ~1.75, crown ~1.91!)
    scale = 1.24
    y_piv = 0.235
    tmj_hinge = Vector((0.0, 0.276, 0.032))
    jaw_open_rad = 0.34  # Natural dignified speaking mouth opening (+19.5 deg)
    cj, sj = math.cos(jaw_open_rad), math.sin(jaw_open_rad)

    bm_map = {}
    for vi, v in enumerate(src_mesh.vertices):
        fss = vert_fs[vi]
        co = v.co.copy()
        # Subtle, dignified, realistic old-man aging (100% genuine human proportions — NO distortion!)
        for sx in (-1.0, 1.0):
            d_hol = math.hypot((co.x - sx * 0.048) / 0.022, (co.y - 0.238) / 0.024)
            if d_hol < 1.3 and co.z > 0.04:
                co.z -= 0.0035 * math.exp(-d_hol * d_hol * 2.0)
        d_glab = math.hypot(co.x / 0.024, (co.y - 0.326) / 0.014)
        if d_glab < 1.4 and co.z > 0.09:
            co.z += 0.0025 * math.exp(-d_glab * d_glab * 2.0)
            co.y -= 0.0020 * math.exp(-d_glab * d_glab * 2.0)

        w = jaw_w[vi]
        if w > 0.001:
            rel = co - tmj_hinge
            ry = rel.y * cj - rel.z * sj
            rz = rel.y * sj + rel.z * cj
            co_open = tmj_hinge + Vector((rel.x, ry, rz))
            if 24 in fss and co.z > 0.115 and co.y > 0.210:
                co_open.y -= 0.005 * w
            delta = (co_open - co) * (w * scale)
        else:
            delta = Vector((0.0, 0.0, 0.0))
            if d_glab < 1.4 and co.z > 0.09:
                delta.y -= 0.003 * math.exp(-d_glab * d_glab * 2.0)

        pos_final = Vector((co.x * scale, (co.y - y_piv) * scale, co.z * scale))
        bv = mb.bm.verts.new(pos_final)
        bv[mb.cloth_layer] = 0.0
        bv[mb.mx_layer] = delta.x
        bv[mb.my_layer] = delta.y
        bv[mb.mz_layer] = delta.z
        bm_map[vi] = (bv, co, fss)

    mb.bm.verts.ensure_lookup_table()
    for p in src_mesh.polygons:
        sid = poly_fs[p.index]
        if sid == 36:
            continue
        # Trim bare shoulders/collarbone below y=0.145 so neck tucks seamlessly inside the high dark monastic collar!
        if all(src_mesh.vertices[vi].co.y < 0.145 for vi in p.vertices):
            continue
        bverts = [bm_map[vi][0] for vi in p.vertices]
        try:
            f = mb.bm.faces.new(bverts)
        except ValueError:
            continue
        f.smooth = True
        f[mb.mat_layer] = 3
        for l in f.loops:
            co_y = l.vert.co.y / scale + y_piv
            co_x = l.vert.co.x / scale
            co_z = l.vert.co.z / scale
            if sid == 7:
                c = rgb(0.012, 0.010, 0.014)
            else:
                shade = 0.86
                if sid in (5, 6):
                    shade *= 0.34
                elif sid in (9, 10):
                    shade *= 0.62
                elif co_y > 0.34:
                    shade *= max(0.28, 1.0 - (co_y - 0.34) * 7.5)
                elif co_y < 0.16:
                    shade *= 0.48
                if sid == 11 and co_y < 0.264 and co_z > 0.125:
                    shade *= 0.45
                if abs(co_y - 0.236) < 0.008 and abs(co_x) < 0.032 and co_z > 0.122:
                    shade *= 0.72
                c = rgb(skin_old[0] * shade, skin_old[1] * shade, skin_old[2] * shade)
            l[mb.col_layer] = (c[0], c[1], c[2], 1.0)

    h_inv = head_obj.matrix_world.inverted()
    for eye_name in ("GEO-head_animation_realistic.sclera.L", "GEO-head_animation_realistic.sclera.R"):
        e_obj = objs[eye_name]
        xf = h_inv @ e_obj.matrix_world
        e_mesh = e_obj.data
        e_verts = []
        for v in e_mesh.vertices:
            co = xf @ v.co
            pos_final = Vector((co.x * scale, (co.y - y_piv) * scale, co.z * scale))
            bv = mb.bm.verts.new(pos_final)
            bv[mb.cloth_layer] = 0.0
            bv[mb.mx_layer] = bv[mb.my_layer] = bv[mb.mz_layer] = 0.0
            e_verts.append((bv, v.co))
        for p in e_mesh.polygons:
            try:
                f = mb.bm.faces.new([e_verts[vi][0] for vi in p.vertices])
            except ValueError:
                continue
            f.smooth = True
            f[mb.mat_layer] = 3
            for l in f.loops:
                l[mb.col_layer] = (0.10, 0.13, 0.16, 1.0)

    return mb.export_quantized(scale_inv=4000.0, include_morph=True, morph_scale_inv=1800.0)


def build_sorcerer_arm(side=1):
    """
    TRUE 3D TUBULAR MONASTIC SLEEVE (proper orthonormal Frenet cross-section — NO flat fin!) + REAL CC0 HUMAN HAND!
    Natural heavy draped wool sleeve curves down from shoulder to elbow and forward to wrist with a
    dark hollow cuff opening (no protruding red ball) and a genuine anatomical human hand emerging naturally!
    """
    mb = MeshBuilder(f"sorcerer_arm_{'r' if side > 0 else 'l'}")
    robe_blk = rgb(0.015, 0.019, 0.028)
    crimson  = rgb(0.11, 0.008, 0.012)
    skin     = rgb(0.24, 0.30, 0.36)

    is_left = (side < 0)
    # Natural relaxed monastic invocation pose: elbows close to ribs, forearms reaching slightly forward
    elbow = Vector((side * 0.14, -0.34, 0.06))
    wrist = Vector((side * (0.21 if is_left else 0.24), -0.14 if is_left else -0.20, 0.32 if is_left else 0.30))

    def arm_center(t):
        # Smooth quadratic Bezier from shoulder (0,0,0) through elbow to wrist
        mt = 1.0 - t
        return Vector((0.0, 0.0, 0.0)) * (mt * mt) + elbow * (2.0 * mt * t) + wrist * (t * t)

    n_seg = 24
    n_st = 14
    sleeve_rings = []
    inner_cuff_rings = []
    world_up = Vector((0.0, 1.0, 0.0))
    for s in range(n_st + 1):
        t = s / n_st
        c = arm_center(t)
        c_next = arm_center(min(1.0, t + 0.02))
        c_prev = arm_center(max(0.0, t - 0.02))
        tang = (c_next - c_prev).normalized()
        # Orthonormal 3D cross-section frame perpendicular to the arm bone!
        side_v = tang.cross(world_up)
        if side_v.length < 1e-4:
            side_v = Vector((1.0, 0.0, 0.0))
        else:
            side_v.normalize()
        up_v = side_v.cross(tang).normalized()
        if up_v.y < 0.0:
            up_v = -up_v
            side_v = -side_v

        # Realistic heavy monk wool sleeve radii (cylindrical upper arm -> gentle draped hanging cuff, NOT a giant fin)
        r_side = 0.125 + t * 0.032
        r_top  = 0.120 - t * 0.022
        r_bot  = 0.130 + math.sin(t * math.pi * 0.85) * 0.13 + (t ** 1.3) * 0.07

        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            fold = 1.0 + 0.055 * t * math.sin(a * 5.0 + t * 3.0)
            pt = c + side_v * (ca * r_side * fold) + up_v * (sa * (r_top if sa >= 0 else r_bot * fold))
            ring.append((pt.x, pt.y, pt.z))
        sleeve_rings.append(ring)

        # Recessed dark inner cuff lining inside the final 3 rings (stays strictly inside the outer sleeve!)
        if s >= n_st - 2:
            in_ring = []
            for i in range(n_seg):
                a = (i / n_seg) * math.tau
                ca, sa = math.cos(a), math.sin(a)
                pt = c + side_v * (ca * r_side * 0.84) + up_v * (sa * (r_top if sa >= 0 else r_bot) * 0.84) - tang * 0.015
                in_ring.append((pt.x, pt.y, pt.z))
            inner_cuff_rings.append(in_ring)

    def sleeve_shade(co):
        ao = 0.55 + 0.45 * max(0.0, min(1.0, (co.y + 0.50) / 0.60))
        return rgb(robe_blk[0] * ao, robe_blk[1] * ao, robe_blk[2] * ao)

    mb.add_loft(sleeve_rings, close_u=True, cap_start=True, cap_end=False, color=robe_blk, mat_id=2, smooth=True, shade_fn=sleeve_shade)
    # Dark crimson inner sleeve lining tucked cleanly inside the open cuff mouth (never clips outside!)
    mb.add_loft(list(reversed(inner_cuff_rings)), close_u=True, cap_start=False, cap_end=True, color=crimson, mat_id=7, smooth=True)

    objs = load_cc0_objects(["Hand  - Realistic"])
    hand_obj = objs["Hand  - Realistic"]
    h_mesh = hand_obj.data

    # CC0 Hand has wrist at +Z (+0.078), fingertips at -Z (-0.205), palm at +Y, thumb at +X.
    # Place wrist nestled deep inside the 3D sleeve mouth so forearm/hand emerge naturally with fingers slightly curled!
    h_scale = 1.02
    rot_mat = (
        Matrix.Translation((wrist.x + side * 0.005, wrist.y + 0.015, wrist.z + 0.035))
        @ Euler((math.radians(122 if is_left else 115), math.radians(side * -34), math.radians(side * -12)), 'XYZ').to_matrix().to_4x4()
    )

    h_verts = []
    for v in h_mesh.vertices:
        p = v.co.copy()
        if p.z < -0.095:
            f_t = (-0.095 - p.z) / 0.11
            curl_ang = f_t * (0.68 if is_left else 0.52)
            dz = p.z - (-0.095)
            dy = p.y
            ca, sa = math.cos(curl_ang), math.sin(curl_ang)
            p.z = -0.095 + dz * ca - dy * sa
            p.y = dy * ca + dz * sa
        if p.x > 0.042 and p.z > -0.115:
            t_t = (p.x - 0.042) / 0.055
            p.y += t_t * 0.022
            p.z -= t_t * 0.012
        if side > 0:
            p.x = -p.x
        p *= h_scale
        wp = rot_mat @ p
        bv = mb.bm.verts.new(wp)
        bv[mb.cloth_layer] = 0.0
        bv[mb.mx_layer] = bv[mb.my_layer] = bv[mb.mz_layer] = 0.0
        h_verts.append((bv, v.co.z))

    for poly in h_mesh.polygons:
        vs = list(poly.vertices)
        if side > 0:
            vs.reverse()
        try:
            f = mb.bm.faces.new([h_verts[vi][0] for vi in vs])
        except ValueError:
            continue
        f.smooth = True
        f[mb.mat_layer] = 3
        for l in f.loops:
            l[mb.col_layer] = (skin[0] * 0.78, skin[1] * 0.78, skin[2] * 0.78, 1.0)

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

    # 3. TWELVE SOARING 50m GOTHIC-MONOLITHIC CATHEDRAL VAULT RIBS hugging the inner stone dome ceiling up to the parted starry rift!
    for i in range(12):
        ang = (i / 12.0) * math.tau + math.radians(15)
        mb.add_cathedral_rib_arch(
            r_foot=68.5, ang=ang, peak_r=16.5, peak_y=48.5, foot_y=-18.0,
            width=3.0, depth=4.8, color=rib_col, mat_id=0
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

    # 5. ENCLOSED 360° VOLCANIC STONE CATHEDRAL-CAVERN DOME WITH PARTED ROOF OCULUS ("rozsunięta kopuła" showing the starry sky!)
    # Completely encloses the entire cavern from the deep abyss (-22m) up to the vaulted ceiling (+64m), parting open at the zenith!
    dome_segs = 40
    dome_rows = 14
    dome_rings = []
    for r in range(dome_rows + 1):
        v = r / dome_rows  # 0 = deep chasm floor (-22m), 0.50 = upper cavern cliff wall (+26m), 1.0 = parted dome rim (+63m, r~21m)!
        if v < 0.45:
            u = v / 0.45
            y = -22.0 + u * 44.0
            rad_x = 76.0 - u * 2.0
            rad_z = 76.0 - u * 2.0
        else:
            u = (v - 0.45) / 0.55
            # Sweeping monolithic stone dome vault arching inward -> parts open at 49m into a dramatic jagged starry oculus!
            arch = math.sin(u * math.pi * 0.5)
            y = 22.0 + arch * 27.5
            rad_x = 74.0 * (1.0 - (u ** 1.25) * 0.78)   # parted in X (~16.3m) like two huge stone dome halves slid apart!
            rad_z = 74.0 * (1.0 - (u ** 1.25) * 0.64)   # elongated starry oculus along Z (~26.6m)!

        ring = []
        for i in range(dome_segs):
            # Reverse angle direction so inward-facing stone cavern normals point cleanly INTO the cathedral!
            a = -(i / dome_segs) * math.tau
            sa, ca = math.sin(a), math.cos(a)
            bx = sa * rad_x
            bz = 4.0 + ca * rad_z
            by = y
            # Rugged natural volcanic rock displacement (stronger on walls & jagged parted roof rim!)
            nv = noise.noise_vector(Vector((bx * 0.045, by * 0.055, bz * 0.045)))
            disp = 2.4 + (1.4 if r == dome_rows else 0.0)
            bx += nv.x * disp
            by += nv.y * (disp * 0.7)
            bz += nv.z * disp
            ring.append((bx, by, bz))
        dome_rings.append(ring)

    def dome_shade(co):
        # Darker deep stone walls, slightly catching cold starlight/moonlight along the parted upper dome rim!
        h = max(0.0, min(1.0, (co.y + 18.0) / 84.0))
        k = 0.55 + (h ** 1.6) * 0.75
        return rgb(obs_dark[0] * k, obs_dark[1] * k, obs_dark[2] * k)

    mb.add_loft(dome_rings, close_u=True, cap_start=False, cap_end=False, color=obs_dark, mat_id=1, smooth=False, shade_fn=dome_shade)

    # Massive carved stone rim arches framing the two parted dome halves (left & right split dome shells!)
    for side in (-1, 1):
        rim_rings = []
        for s in range(15):
            u = (s / 14.0) * 2.0 - 1.0  # -1..+1 along Z rift
            rz_pos = 4.0 + u * 26.0
            rx_pos = side * (16.2 + (u * u) * 14.0)
            ry_pos = 49.2 - (u * u) * 6.5
            w, h_rim = 3.2, 4.2
            ring = [
                (rx_pos - side * w * 0.4, ry_pos - h_rim * 0.5, rz_pos),
                (rx_pos + side * w * 0.8, ry_pos - h_rim * 0.3, rz_pos),
                (rx_pos + side * w * 0.8, ry_pos + h_rim * 0.6, rz_pos),
                (rx_pos - side * w * 0.5, ry_pos + h_rim * 0.4, rz_pos),
            ]
            rim_rings.append(ring)
        mb.add_loft(rim_rings, close_u=True, cap_start=True, cap_end=True, color=rib_col, mat_id=0, smooth=False)

    # 6. Rugged inner volcanic rock buttress columns around cavern perimeter (r=72m) for rich close-up rock relief!
    rng = random.Random(314)
    for i in range(20):
        a = (i / 20.0) * math.tau + 0.08
        rr = 72.5 + rng.uniform(-1.5, 2.5)
        x = math.sin(a) * rr
        z = 4.0 + math.cos(a) * rr
        h = rng.uniform(54.0, 68.0)
        mb.add_cone(
            r1=rng.uniform(7.0, 11.5), r2=rng.uniform(3.2, 6.0), depth=h, segs=7,
            pos=(x, -18.0 + h * 0.5, z),
            rot=(rng.uniform(-0.08, 0.08), a, rng.uniform(-0.08, 0.08)),
            color=obs_dark, mat_id=1, smooth=False, displace=2.2, disp_scale=0.055
        )

    return mb.export_quantized(scale_inv=260.0)


def main():
    reset_scene()
    builders = {
        "throne_spire":   build_throne_spire,
        "sorcerer_body":  build_sorcerer_body,
        "sorcerer_head":  build_sorcerer_head,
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
        "  const flags = dv.getUint32(12, true);",
        "  const morphScale = dv.getFloat32(16, true);",
        "  let off = 20;",
        "  const posI16 = new Int16Array(dv.buffer, off, vc * 3); off += vc * 3 * 2;",
        "  const normI8 = new Int8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "  const colU8 = new Uint8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "  const matU8 = new Uint8Array(dv.buffer, off, vc); off += vc;",
        "  const clothU8 = new Uint8Array(dv.buffer, off, vc); off += vc;",
        "  let morphs = null;",
        "  if (flags & 1) {",
        "    const morphI8 = new Int8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "    morphs = new Float32Array(vc * 3);",
        "    for (let i = 0; i < vc * 3; i++) morphs[i] = morphI8[i] * morphScale;",
        "  }",
        "  const indices = new Uint16Array(ic);",
        "  for (let i = 0; i < ic; i++) indices[i] = dv.getUint16(off + i * 2, true);",
        "  const positions = new Float32Array(vc * 3);",
        "  const normals = new Float32Array(vc * 3);",
        "  for (let i = 0; i < vc * 3; i++) {",
        "    positions[i] = posI16[i] * posScale;",
        "    normals[i] = normI8[i] / 127.0;",
        "  }",
        "  return { vc, ic, positions, normals, colors: colU8, mats: matU8, cloth: clothU8, morphs, indices };",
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
