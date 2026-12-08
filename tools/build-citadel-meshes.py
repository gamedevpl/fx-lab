#!/usr/bin/env python3
"""
Blender 5.2.3 LTS headless asset builder for FX Lab: Citadel Choir (Occult Stadium Voice Lab).
Sculpts the monolithic obsidian throne & radial spire, hooded dark sorcerer (body + articulated
left/right arms with gnarled hands), instanced hooded cultist mesh, and colossal tiered stadium
amphitheater matching the dark cyan-slate storm-lit reference aesthetic.
Exports compact gzipped quantized Int16/Int8 WebGL2 geometry to docs/effects/citadel/citadel-meshes.js.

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
from mathutils import Vector, Matrix, Euler

OUT_PATH = "/Users/gtanczyk/src/fx-lab/docs/effects/citadel/citadel-meshes.js"

# Material IDs interpreted by the WebGL2 Citadel PBR + Rim-Lightning shader:
# 0: monolithic dark obsidian stone (sharp cold-cyan specular rim)
# 1: rough weathered cavern basalt / tiered stairs
# 2: heavy matte obsidian-black robe / hood fabric
# 3: pale ashen blue-lit skin (sorcerer face & gnarled hands)
# 4: brushed cold steel / ritual belt clasp & trim
# 5: cold cyan arcane/storm emissive (subtle floor runes / rift glow)
# 6: glowing amber-crimson emissive (sorcerer eyes deep under cowl)
# 7: deep blood-crimson inner robe lining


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

    def _paint_faces(self, faces, color, mat_id, smooth=False, shade_fn=None):
        c = (color[0], color[1], color[2], 1.0)
        for f in faces:
            f[self.mat_layer] = int(mat_id)
            f.smooth = smooth
            for l in f.loops:
                if shade_fn:
                    vc = shade_fn(l.vert.co)
                    l[self.col_layer] = (vc[0], vc[1], vc[2], 1.0)
                else:
                    l[self.col_layer] = c

    def add_box(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.2, 0.25, 0.3), mat_id=0, bevel=0.0, smooth=False, shade_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        if bevel > 0.0:
            verts = res["verts"]
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
        new_faces = list(set(self.bm.faces) - before)
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)
        return new_faces

    def add_cone(self, r1=1.0, r2=0.0, depth=2.0, segs=12, pos=(0, 0, 0), rot=(0, 0, 0), color=(0.2, 0.25, 0.3), mat_id=0, smooth=True, shade_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
        bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=segs,
            radius1=max(0.0005, r1), radius2=max(0.0005, r2), depth=depth, matrix=mat
        )
        new_faces = list(set(self.bm.faces) - before)
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)
        return new_faces

    def add_sphere(self, r=1.0, segs=16, rings=10, scale=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.2, 0.25, 0.3), mat_id=0, smooth=True, shade_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.create_uvsphere(self.bm, u_segments=segs, v_segments=rings, radius=r, matrix=mat)
        new_faces = list(set(self.bm.faces) - before)
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)
        return new_faces

    def add_loft(self, rings_xyz, close_u=True, cap_start=True, cap_end=True, color=(0.2, 0.25, 0.3), mat_id=0, smooth=True, shade_fn=None):
        """Loft a list of 3D vertex rings (each ring same length) into a clean sculpted mesh."""
        before = set(self.bm.faces)
        bm_rings = []
        for ring in rings_xyz:
            bm_rings.append([self.bm.verts.new(Vector(p)) for p in ring])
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
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)
        return new_faces

    def add_curved_spike(self, base_pos, dir_vec, length, base_rx, base_rz, curve_vec, segs_len=8, segs_rad=6, color=(0.10, 0.14, 0.18), mat_id=0):
        """Sculpt an iconic curved jagged obsidian spire/spike."""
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
            # Taper sharply to a wicked blade tip
            taper = max(0.03, (1.0 - t) ** 1.15)
            rx = base_rx * taper
            rz = base_rz * taper
            ring = []
            for k in range(segs_rad):
                ang = (k / segs_rad) * math.tau
                # Slight diamond-faceted obsidian cross-section
                facet = 1.0 + 0.14 * math.cos(2.0 * ang)
                pt = center + side_x * (math.cos(ang) * rx * facet) + side_z * (math.sin(ang) * rz * facet)
                ring.append(pt)
            rings.append(ring)

        def shade(co):
            h = max(0.0, min(1.0, (co.y + 1.0) / 14.0))
            return rgb(color[0] + h * 0.06, color[1] + h * 0.09, color[2] + h * 0.12)

        self.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=color, mat_id=mat_id, smooth=False, shade_fn=shade)

    def export_quantized(self, scale_inv=500.0):
        """
        Convert Blender Z-up OR native Y-up geometry to quantized WebGL2 buffers.
        Note: We author directly in WebGL Y-up coordinates (X right, Y up, Z toward camera/stadium)!
        scale_inv=500.0 gives +/-65m range at 2mm precision (fits the colossal 60m stadium cleanly in Int16!).
        """
        self.bm.normal_update()
        bmesh.ops.triangulate(self.bm, faces=list(self.bm.faces))
        self.bm.normal_update()

        # Compute per-vertex smooth normals for smooth faces, face normals for flat faces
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
                px = max(-32767, min(32767, int(round(co.x * scale_inv))))
                py = max(-32767, min(32767, int(round(co.y * scale_inv))))
                pz = max(-32767, min(32767, int(round(co.z * scale_inv))))
                nx = max(-127, min(127, int(round(n.x * 127.0))))
                ny = max(-127, min(127, int(round(n.y * 127.0))))
                nz = max(-127, min(127, int(round(n.z * 127.0))))
                cr = max(0, min(255, int(round(col[0] * 255.0))))
                cg = max(0, min(255, int(round(col[1] * 255.0))))
                cb = max(0, min(255, int(round(col[2] * 255.0))))
                key = (px, py, pz, nx, ny, nz, cr, cg, cb, mat_id)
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
        for i, (px, py, pz, nx, ny, nz, cr, cg, cb, m) in enumerate(verts_out):
            struct.pack_into("<hhh", pos_buf, i * 6, px, py, pz)
            struct.pack_into("<bbb", norm_buf, i * 3, nx, ny, nz)
            struct.pack_into("<BBB", col_buf, i * 3, cr, cg, cb)
            mat_buf[i] = m & 0xFF

        idx_buf = bytearray(ic * 2)
        for i, ix in enumerate(indices_out):
            struct.pack_into("<H", idx_buf, i * 2, ix)

        header = struct.pack("<IIf", vc, ic, 1.0 / scale_inv)
        raw = bytes(header) + bytes(pos_buf) + bytes(norm_buf) + bytes(col_buf) + bytes(mat_buf) + bytes(idx_buf)
        self.bm.free()
        return raw, vc, ic // 3


def build_throne_spire():
    """
    Monolithic obsidian throne + terraced stone dais + iconic curved jagged spire crown
    rising behind the sorcerer (matching reference photos #6, #7, #8, #13, #15).
    """
    mb = MeshBuilder("throne_spire")
    obs_dark = rgb(0.09, 0.13, 0.18)
    obs_mid  = rgb(0.13, 0.19, 0.25)
    stone    = rgb(0.11, 0.15, 0.20)

    # 1. Protruding obsidian promontory & multi-tiered ritual dais (y = -4 to +1.15)
    mb.add_box(size=(10.5, 4.2, 11.5), pos=(0, -2.1, -1.8), color=stone, mat_id=1, bevel=0.18)
    # Tapered stone steps rising to the throne dais (y = 0 -> 1.15)
    steps = [
        (7.8, 0.28, 7.6, 0.14, -1.0),
        (6.4, 0.28, 6.2, 0.42, -1.2),
        (5.2, 0.28, 5.0, 0.70, -1.4),
        (4.1, 0.30, 4.0, 0.99, -1.55),
    ]
    for sx, sy, sz, py, pz in steps:
        mb.add_box(size=(sx, sy, sz), pos=(0, py, pz), color=obs_mid, mat_id=1, bevel=0.04)

    # Subtle glowing arcane obsidian inlay ring on the dais floor
    ring_pts0, ring_pts1 = [], []
    for i in range(24):
        a = (i / 24) * math.tau
        ring_pts0.append((math.cos(a) * 1.32, 1.152, -0.45 + math.sin(a) * 1.32))
        ring_pts1.append((math.cos(a) * 1.44, 1.152, -0.45 + math.sin(a) * 1.44))
    mb.add_loft([ring_pts0, ring_pts1], close_u=True, cap_start=False, cap_end=False, color=rgb(0.25, 0.72, 0.95), mat_id=5, smooth=True)

    # 2. Monolithic Throne Seat at z = -2.15 (behind sorcerer standing at z = -0.55)
    mb.add_box(size=(2.5, 1.15, 1.8), pos=(0, 1.72, -2.2), color=obs_dark, mat_id=0, bevel=0.06)
    # High jagged throne backrest slab
    mb.add_box(size=(2.2, 4.2, 0.62), pos=(0, 3.8, -2.95), rot=(-0.12, 0, 0), color=obs_dark, mat_id=0, bevel=0.08)
    # Sharp monolithic armrests angled outward
    for s in (-1, 1):
        mb.add_box(size=(0.48, 1.75, 2.05), pos=(s * 1.28, 2.25, -2.1), rot=(0.0, s * 0.14, s * -0.10), color=obs_mid, mat_id=0, bevel=0.06)
        # Tall vertical monolith side pylons framing the dais (images #15)
        mb.add_box(size=(1.1, 7.8, 1.2), pos=(s * 2.7, 3.8, -3.5), rot=(-0.08, s * 0.18, s * -0.07), color=obs_dark, mat_id=0, bevel=0.10)

    # 3. ICONIC RADIAL JAGGED OBSIDIAN SPIKE CROWN fanning behind the throne (images #6, #7, #8, #13!)
    # Central towering lightning-rod spire + 10 sweeping curved obsidian blades
    mb.add_curved_spike(
        base_pos=(0, 3.2, -3.4), dir_vec=(0, 1.0, -0.08), length=10.8,
        base_rx=0.68, base_rz=0.58, curve_vec=(0, 0, -0.55), segs_len=9, segs_rad=6, color=obs_dark, mat_id=0
    )
    spike_specs = [
        # (x_sign, angle_from_up_deg, length, base_r, curve_out, z_off)
        (1, 16, 9.4, 0.56, 1.4, -3.5),
        (-1, 16, 9.4, 0.56, 1.4, -3.5),
        (1, 34, 8.6, 0.52, 2.1, -3.3),
        (-1, 34, 8.6, 0.52, 2.1, -3.3),
        (1, 53, 7.8, 0.48, 2.4, -3.0),
        (-1, 53, 7.8, 0.48, 2.4, -3.0),
        (1, 72, 6.8, 0.44, 2.2, -2.6),
        (-1, 72, 6.8, 0.44, 2.2, -2.6),
        (1, 88, 5.4, 0.38, 1.6, -2.2),
        (-1, 88, 5.4, 0.38, 1.6, -2.2),
    ]
    for s, deg, length, br, cout, zoff in spike_specs:
        rad = math.radians(deg)
        dx = s * math.sin(rad)
        dy = math.cos(rad)
        mb.add_curved_spike(
            base_pos=(s * 0.65, 2.45, zoff),
            dir_vec=(dx, dy, 0.08),
            length=length,
            base_rx=br,
            base_rz=br * 0.72,
            curve_vec=(s * cout * 0.45, cout * 0.55, 0.65),
            segs_len=8,
            segs_rad=6,
            color=obs_dark,
            mat_id=0,
        )

    # 4. Rough dark craggy obsidian cliff rocks anchoring the dais base (images #9, #10, #15)
    rng = random.Random(42)
    for i in range(14):
        ang = -math.pi * 0.85 + (i / 13.0) * math.pi * 1.7
        rad_dist = 4.6 + rng.uniform(0.0, 2.2)
        rx = math.sin(ang) * rad_dist
        rz = -1.6 + math.cos(ang) * rad_dist * 0.78
        if rz > 2.2 and abs(rx) < 2.2:
            continue
        sh = rng.uniform(1.6, 4.4)
        mb.add_cone(
            r1=rng.uniform(0.9, 1.7), r2=rng.uniform(0.15, 0.45), depth=sh, segs=6,
            pos=(rx, -1.2 + sh * 0.35, rz),
            rot=(rng.uniform(-0.22, 0.22), rng.uniform(-0.4, 0.4), rng.uniform(-0.22, 0.22)),
            color=stone, mat_id=1, smooth=False
        )

    return mb.export_quantized(scale_inv=1000.0)


def build_sorcerer_body():
    """
    Sculpted hooded dark sorcerer standing tall on the dais (origin at dais feet y=0, facing +Z).
    Tight deep overhanging cowl swallowing upper face in shadow, gaunt pale lower face, burning
    amber-crimson eyes deep under the brow, pitch-black draped cloak & subtle crimson inner tunic.
    """
    mb = MeshBuilder("sorcerer_body")
    robe_blk = rgb(0.024, 0.030, 0.042)
    crimson  = rgb(0.24, 0.032, 0.042)
    skin     = rgb(0.22, 0.30, 0.38)
    steel    = rgb(0.58, 0.68, 0.78)
    eye_glow = rgb(1.0, 0.42, 0.10)

    # 1. Heavy draped outer cloak & skirt with vertical sculpted pleats (y = 0.0 -> 1.58)
    robe_levels = [
        (0.00, 0.66, 0.52, -0.06, 0.065),
        (0.28, 0.54, 0.44, -0.05, 0.055),
        (0.62, 0.42, 0.34, -0.04, 0.042),
        (0.92, 0.32, 0.26, -0.02, 0.028),
        (1.18, 0.36, 0.25, -0.02, 0.024),
        (1.44, 0.48, 0.28, -0.04, 0.022),
        (1.58, 0.30, 0.22, -0.04, 0.014),
    ]
    n_seg = 22
    rings = []
    for y, rx, rz, zoff, amp in robe_levels:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            fold = 1.0 + amp * math.sin(a * 7.0 + y * 1.4) + (amp * 0.5) * math.cos(a * 11.0)
            x = math.sin(a) * rx * fold
            z = zoff + math.cos(a) * rz * fold
            ring.append((x, y, z))
        rings.append(ring)

    def robe_shade(co):
        ao = 0.50 + 0.50 * min(1.0, co.y / 1.6)
        return rgb(robe_blk[0] * ao, robe_blk[1] * ao, robe_blk[2] * ao)

    mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=robe_blk, mat_id=2, smooth=True, shade_fn=robe_shade)

    # 2. Broad draped mantle / outer lapels framing the recessed dark crimson tunic cleanly (no z-fighting!)
    for s in (-1, 1):
        mb.add_box(
            size=(0.24, 0.72, 0.14), pos=(s * 0.23, 1.24, 0.21),
            rot=(0.08, s * 0.22, s * 0.14), color=rgb(0.032, 0.042, 0.056), mat_id=2, bevel=0.04, smooth=True
        )
        mb.add_box(
            size=(0.46, 1.48, 0.12), pos=(s * 0.24, 0.76, -0.28),
            rot=(0.12, s * -0.18, s * -0.08), color=robe_blk, mat_id=2, bevel=0.03, smooth=True
        )

    # 3. Clean recessed deep blood-crimson inner robe chest V-panel (images #1, #6, #10!)
    mb.add_box(size=(0.24, 0.48, 0.08), pos=(0.0, 1.26, 0.235), rot=(0.04, 0, 0), color=crimson, mat_id=7, bevel=0.02, smooth=True)

    # 4. Ritual belt & brushed steel clasp (images #1, #6, #7, #8)
    mb.add_box(size=(0.60, 0.10, 0.48), pos=(0.0, 0.94, 0.00), color=rgb(0.03, 0.035, 0.045), mat_id=2, bevel=0.02, smooth=True)
    mb.add_box(size=(0.15, 0.085, 0.06), pos=(0.0, 0.94, 0.265), color=steel, mat_id=4, bevel=0.012, smooth=False)
    mb.add_box(size=(0.04, 0.045, 0.03), pos=(0.0, 0.94, 0.292), color=rgb(0.85, 0.20, 0.10), mat_id=6, bevel=0.004)

    # 5. Shadowed gaunt pale head recessed DEEP inside the overhanging cowl (images #9, #10!)
    mb.add_sphere(r=0.132, segs=16, rings=12, scale=(0.82, 1.16, 0.94), pos=(0.0, 1.71, -0.01), color=skin, mat_id=3, smooth=True)
    # Heavy overhanging dark shadow brow & gaunt nose/jaw
    mb.add_box(size=(0.16, 0.052, 0.095), pos=(0.0, 1.765, 0.08), rot=(0.18, 0, 0), color=rgb(0.08, 0.11, 0.15), mat_id=3, bevel=0.015, smooth=True)
    mb.add_cone(r1=0.024, r2=0.008, depth=0.065, segs=6, pos=(0.0, 1.70, 0.105), rot=(1.35, 0, 0), color=skin, mat_id=3, smooth=True)
    mb.add_sphere(r=0.042, segs=10, rings=8, scale=(1.05, 0.85, 0.95), pos=(0.0, 1.60, 0.075), color=skin, mat_id=3, smooth=True)
    # Two piercing amber-orange eyes gleaming inside the deep brow shadow
    for s in (-1, 1):
        mb.add_sphere(r=0.013, segs=8, rings=6, pos=(s * 0.042, 1.735, 0.102), color=eye_glow, mat_id=6, smooth=True)

    # 6. Deep, tight, menacing overhanging Pointed Cowl (swallows top & sides of face like images #1, #6, #7, #10!)
    hood_rings = []
    cowl_profile = [
        (-0.24, 1.69, 0.08, 0.10, 0.05),
        (-0.15, 1.74, 0.19, 0.21, 0.09),
        (-0.02, 1.76, 0.22, 0.23, 0.11),
        ( 0.12, 1.74, 0.19, 0.21, 0.11),
        ( 0.26, 1.69, 0.155, 0.175, 0.09),
    ]
    n_h = 18
    for zc, yc, rx, ry, peak in cowl_profile:
        ring = []
        for i in range(n_h):
            t = i / (n_h - 1)
            ang = math.radians(-135 + t * 270)
            x = math.sin(ang) * rx
            y = yc + math.cos(ang) * ry + peak * (max(0.0, math.cos(ang)) ** 3)
            # Strong forward brow overhang dipping slightly down over the eyes!
            zf = zc + 0.075 * (max(0.0, math.cos(ang)) ** 2)
            yf = y - (0.045 if zc > 0.15 else 0.0) * (max(0.0, math.cos(ang)) ** 2)
            ring.append((x, yf, zf))
        hood_rings.append(ring)

    mb.add_loft(hood_rings, close_u=False, cap_start=False, cap_end=False, color=rgb(0.032, 0.044, 0.060), mat_id=2, smooth=True)
    inner_rings = [[(x * 0.88, y - 0.012, z - 0.025) for (x, y, z) in r] for r in reversed(hood_rings)]
    mb.add_loft(inner_rings, close_u=False, cap_start=False, cap_end=False, color=rgb(0.008, 0.012, 0.018), mat_id=2, smooth=True)

    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_arm(side=1):
    """
    Articulated sorcerer arm pivoted at shoulder origin (0, 0, 0).
    Bent menacingly at the elbow with heavy draping black sleeve & gnarled pale gesturing hand forward!
    """
    mb = MeshBuilder(f"sorcerer_arm_{'r' if side > 0 else 'l'}")
    robe_blk = rgb(0.026, 0.034, 0.046)
    crimson  = rgb(0.22, 0.03, 0.04)
    skin     = rgb(0.24, 0.33, 0.42)

    n_seg = 14
    # Elbow bends outward then forward-upward (exact theatrical pose of images #6, #7, #8!)
    sleeve_stations = [
        (0.00,  0.00, 0.00, 0.11, 0.12, 0.11),
        (0.18, -0.14, 0.08, 0.11, 0.20, 0.12),
        (0.34, -0.22, 0.22, 0.11, 0.28, 0.14),
        (0.42, -0.10, 0.38, 0.10, 0.32, 0.14),
        (0.46,  0.04, 0.50, 0.085, 0.30, 0.13),
    ]
    rings = []
    for sx, sy, sz, rt, rb, rz in sleeve_stations:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            dy = sa * (rt if sa >= 0 else rb)
            dz = ca * rz
            ring.append((side * sx, sy + dy, sz + dz))
        rings.append(ring)
    mb.add_loft(rings, close_u=True, cap_start=True, cap_end=False, color=robe_blk, mat_id=2, smooth=True)

    mb.add_sphere(r=0.075, segs=12, rings=8, scale=(0.6, 1.25, 0.95), pos=(side * 0.45, 0.02, 0.49), color=crimson, mat_id=7, smooth=True)

    hx, hy, hz = side * 0.48, 0.09, 0.56
    mb.add_sphere(r=0.056, segs=10, rings=8, scale=(1.05, 0.72, 1.22), pos=(hx, hy, hz), color=skin, mat_id=3, smooth=True)
    finger_specs = [
        (-0.04, 0.03, 0.04, 0.085, -0.5, 0.3 * side, 0.6 * side),
        ( 0.01, 0.07, 0.06, 0.11, -0.8, 0.1 * side, -0.12 * side),
        ( 0.04, 0.08, 0.04, 0.12, -0.7, 0.0, -0.22 * side),
        ( 0.06, 0.07, 0.01, 0.10, -0.5, -0.1 * side, -0.32 * side),
        ( 0.06, 0.05, -0.02, 0.085, -0.3, -0.2 * side, -0.42 * side),
    ]
    for dx, dy, dz, flen, rx, ry, rz in finger_specs:
        mb.add_cone(
            r1=0.014, r2=0.006, depth=flen, segs=6,
            pos=(hx + side * dx, hy + dy, hz + dz),
            rot=(rx, ry, rz), color=skin, mat_id=3, smooth=True
        )

    return mb.export_quantized(scale_inv=4000.0)


def build_cultist_lod():
    """
    Crisp ~76-tri hooded cultist silhouette for GPU Instancing (x 4,200 across the stadium tiers!).
    Origin at feet (0, 0, 0), height ~1.82m, facing -Z (toward the throne).
    Upper vertices (y > 1.05) get slightly brighter vertex color so cold lightning rim-lights their hoods & shoulders!
    """
    mb = MeshBuilder("cultist_lod")
    n_seg = 6
    # Tapered robed torso + broad shoulders + neck + pointed cultist hood
    levels = [
        (0.00, 0.32, 0.24, 0.00),
        (0.68, 0.26, 0.20, 0.00),
        (1.26, 0.34, 0.22, 0.00),
        (1.44, 0.24, 0.18, 0.00),
        (1.56, 0.15, 0.16, 0.01),
        (1.74, 0.16, 0.19, 0.02),
        (1.90, 0.05, 0.09, 0.05),
    ]
    rings = []
    for y, rx, rz, zoff in levels:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            ring.append((math.sin(a) * rx, y, zoff + math.cos(a) * rz))
        rings.append(ring)

    def cultist_shade(co):
        # Slightly brighter on hood & shoulders so lightning flashes pick out thousands of hoods cleanly!
        h = max(0.0, min(1.0, co.y / 1.9))
        v = 0.05 + (h ** 1.8) * 0.14
        return rgb(v * 0.78, v * 0.96, v * 1.18)

    mb.add_loft(rings, close_u=True, cap_start=False, cap_end=True, color=rgb(0.08, 0.11, 0.14), mat_id=2, smooth=True, shade_fn=cultist_shade)
    return mb.export_quantized(scale_inv=4000.0)


def build_stadium_arena():
    """
    Colossal curved subterranean obsidian stadium amphitheater (radius 17m -> 58m, 5 stacked gallery tiers),
    deep abyssal chasm, vertical balcony buttresses (images #2, #3, #4!), and flanking monolithic rock spires
    (images #2, #5, #14!).
    """
    mb = MeshBuilder("stadium_arena")
    obs_dark = rgb(0.07, 0.10, 0.14)
    tier_col = rgb(0.11, 0.16, 0.21)
    pillar_c = rgb(0.085, 0.125, 0.17)

    # 1. Deep chasm floor + narrow ceremonial bridge/causeway from throne toward abyss
    mb.add_box(size=(120.0, 1.0, 110.0), pos=(0, -10.5, 22.0), color=rgb(0.03, 0.05, 0.07), mat_id=1)

    # 2. Five colossal semicircular amphitheater stadium tiers facing the throne (centered around z=4)
    # Arc covers -112 deg .. +112 deg in front of the throne (+Z hemisphere!)
    arc_segs = 30
    ang_min = math.radians(-108)
    ang_max = math.radians(108)
    tier_specs = [
        # (inner_r, outer_r, y_floor, parapet_h)
        (17.5, 23.2, -1.6, 1.05),
        (24.0, 30.2,  2.2, 1.15),
        (31.2, 37.8,  6.4, 1.25),
        (38.8, 45.8, 11.2, 1.35),
        (46.8, 54.5, 16.6, 1.50),
    ]
    for t_idx, (r_in, r_out, yf, ph) in enumerate(tier_specs):
        # Build curved terrace slab + front parapet wall as a clean extruded loft!
        # Cross-section profile (r, y): bottom-front -> parapet-top -> parapet-in -> floor-in -> floor-out -> back-wall-top -> bottom-back
        profile = [
            (r_in,       yf - 3.6),
            (r_in,       yf + ph),
            (r_in + 0.6, yf + ph),
            (r_in + 0.6, yf),
            (r_out,      yf + 2.4),
            (r_out,      yf - 3.6),
        ]
        rings = []
        for s in range(arc_segs + 1):
            a = ang_min + (s / arc_segs) * (ang_max - ang_min)
            sa, ca = math.sin(a), math.cos(a)
            ring = []
            for rr, yy in profile:
                ring.append((sa * rr, yy, 2.0 + ca * rr))
            rings.append(ring)

        def tier_shade(co, idx=t_idx):
            # Subtle cold-blue sheen along front parapet lips (exact look of images #2, #3, #4!)
            edge = 0.04 if co.y > 0 else 0.0
            return rgb(tier_col[0] + edge * 0.4, tier_col[1] + edge * 0.7, tier_col[2] + edge)

        mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=tier_col, mat_id=1, smooth=False, shade_fn=tier_shade)

        # Monolithic concrete/obsidian gallery divider ribs along each balcony (images #2, #3, #4!)
        for k in range(11):
            a = ang_min + ((k + 0.5) / 11.0) * (ang_max - ang_min)
            sa, ca = math.sin(a), math.cos(a)
            bx = sa * (r_in + 0.35)
            bz = 2.0 + ca * (r_in + 0.35)
            mb.add_box(
                size=(0.85, 3.8, 1.4), pos=(bx, yf - 0.6, bz),
                rot=(0, a, 0), color=pillar_c, mat_id=0, bevel=0.05
            )

    # 3. Colossal flanking monolithic rock cliffs placed wide at the outer wings (never obstructing throne or stadium views!)
    flank_pillars = [
        (-34.0, 12.0,  6.0, 5.2, 34.0, 5.8,  0.06,  0.28, -0.06),
        ( 34.0, 12.0,  6.0, 5.2, 34.0, 5.8,  0.06, -0.28,  0.06),
        (-44.0, 16.0, 26.0, 6.2, 40.0, 6.2,  0.05,  0.55, -0.08),
        ( 44.0, 16.0, 26.0, 6.2, 40.0, 6.2,  0.05, -0.55,  0.08),
        (-16.0, 12.0, -14.0, 5.8, 32.0, 6.2, -0.10,  0.22,  0.08),
        ( 16.0, 12.0, -14.0, 5.8, 32.0, 6.2, -0.10, -0.22, -0.08),
    ]
    for px, py, pz, sx, sy, sz, rx, ry, rz in flank_pillars:
        mb.add_box(size=(sx, sy, sz), pos=(px, py, pz), rot=(rx, ry, rz), color=obs_dark, mat_id=0, bevel=0.35)

    # 4. Jagged rocky silhouette ridge / overhanging cavern vault arches high overhead (images #5, #14!)
    rng = random.Random(108)
    for i in range(18):
        a = math.radians(-115 + (i / 17.0) * 230)
        rr = 54.0 + rng.uniform(-2.0, 4.0)
        x = math.sin(a) * rr
        z = 2.0 + math.cos(a) * rr
        h = rng.uniform(14.0, 24.0)
        mb.add_cone(
            r1=rng.uniform(3.2, 5.8), r2=rng.uniform(0.8, 2.2), depth=h, segs=6,
            pos=(x, 22.0 + h * 0.2, z),
            rot=(rng.uniform(-0.18, 0.18), a, rng.uniform(-0.18, 0.18)),
            color=obs_dark, mat_id=1, smooth=False
        )

    return mb.export_quantized(scale_inv=400.0)


def main():
    reset_scene()
    builders = {
        "throne_spire":  build_throne_spire,
        "sorcerer_body": build_sorcerer_body,
        "sorcerer_arm_l": lambda: build_sorcerer_arm(-1),
        "sorcerer_arm_r": lambda: build_sorcerer_arm(1),
        "cultist_lod":   build_cultist_lod,
        "stadium_arena": build_stadium_arena,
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
        "// Auto-generated by Blender 5.2.3 LTS (tools/build-citadel-meshes.py).",
        "// Sculpted obsidian throne spire, articulated dark sorcerer, instanced cultist,",
        "// and colossal 5-tier stadium amphitheater as gzipped quantized Int16/Int8 WebGL2 geometry.",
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
        "  const indices = new Uint16Array(ic);",
        "  for (let i = 0; i < ic; i++) indices[i] = dv.getUint16(off + i * 2, true);",
        "  const positions = new Float32Array(vc * 3);",
        "  const normals = new Float32Array(vc * 3);",
        "  for (let i = 0; i < vc * 3; i++) {",
        "    positions[i] = posI16[i] * posScale;",
        "    normals[i] = normI8[i] / 127.0;",
        "  }",
        "  return { vc, ic, positions, normals, colors: colU8, mats: matU8, indices };",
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
