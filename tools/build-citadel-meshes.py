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

    def add_chipped_block(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.1, 0.14, 0.18), mat_id=1, bevel=0.04, jitter=0.04, disp_scale=0.6):
        """Lean hand-hewn chipped basalt block (1-segment chamfer + organic rock jitter -> ~48 verts, crisp edges!)."""
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = list(res["verts"])
        if bevel > 0.0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
        new_faces = list(set(self.bm.faces) - before)
        if jitter > 0.0:
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                nv = noise.noise_vector(v.co * disp_scale)
                v.co += nv * jitter
        self._paint_faces(new_faces, color, mat_id, smooth=False)
        return new_faces

    def add_chipped_coping_stone(self, size=(1.6, 0.34, 0.94), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.08, 0.11, 0.15), mat_id=1, seed=0):
        """Hand-hewn weathered volcanic basalt coping slab with jagged chipped front lip & broken edges (~104 verts)."""
        before = set(self.bm.faces)
        sx, sy, sz = size
        nx, nz = 5, 3
        rng = random.Random(seed)
        top_grid, bot_grid = [], []
        # Build top and bottom vertex grids with authentic random chips carved out of the front/top edge!
        for iz in range(nz + 1):
            vz = (iz / nz) - 0.5  # -0.5 (front camera-facing lip!) .. +0.5 (back)
            t_row, b_row = [], []
            for ix in range(nx + 1):
                vx = (ix / nx) - 0.5
                is_front = (iz == 0)
                is_edge = (ix == 0 or ix == nx or iz == 0 or iz == nz)
                # Realistic jagged chips & missing spalls along the front stone lip!
                chip_y = -rng.uniform(0.015, 0.085) if (is_front and rng.random() < 0.65) else (-0.018 if is_edge else 0.0)
                chip_z = rng.uniform(0.015, 0.075) if (is_front and rng.random() < 0.65) else 0.0
                bevel_x = -math.copysign(0.025, vx) if (ix == 0 or ix == nx) else 0.0
                px = vx * sx + bevel_x + rng.uniform(-0.018, 0.018)
                pz = vz * sz + chip_z + rng.uniform(-0.015, 0.015)
                py_top = sy * 0.5 + chip_y + rng.uniform(-0.012, 0.016)
                py_bot = -sy * 0.5 + rng.uniform(-0.012, 0.012)
                t_row.append(self.bm.verts.new(Vector((px, py_top, pz))))
                b_row.append(self.bm.verts.new(Vector((px, py_bot, pz + (0.012 if is_front else 0.0)))))
            top_grid.append(t_row)
            bot_grid.append(b_row)
        # Stitch top, bottom, and 4 side walls
        for iz in range(nz):
            for ix in range(nx):
                self.bm.faces.new((top_grid[iz][ix], top_grid[iz][ix + 1], top_grid[iz + 1][ix + 1], top_grid[iz + 1][ix]))
                self.bm.faces.new((bot_grid[iz][ix], bot_grid[iz + 1][ix], bot_grid[iz + 1][ix + 1], bot_grid[iz][ix + 1]))
        for ix in range(nx):
            self.bm.faces.new((bot_grid[0][ix], bot_grid[0][ix + 1], top_grid[0][ix + 1], top_grid[0][ix]))
            self.bm.faces.new((bot_grid[nz][ix + 1], bot_grid[nz][ix], top_grid[nz][ix], top_grid[nz][ix + 1]))
        for iz in range(nz):
            self.bm.faces.new((bot_grid[iz + 1][0], bot_grid[iz][0], top_grid[iz][0], top_grid[iz + 1][0]))
            self.bm.faces.new((bot_grid[iz][nx], bot_grid[iz + 1][nx], top_grid[iz + 1][nx], top_grid[iz][nx]))
        new_faces = list(set(self.bm.faces) - before)
        new_verts = list({v for f in new_faces for v in f.verts})
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
        for v in new_verts:
            v.co = mat @ v.co
        bmesh.ops.recalc_face_normals(self.bm, faces=new_faces)
        self._paint_faces(new_faces, color, mat_id, smooth=False)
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

    def add_chipped_block(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.1, 0.14, 0.18), mat_id=1, bevel=0.04, jitter=0.04, disp_scale=0.6):
        """Lean hand-hewn chipped basalt block (1-segment chamfer + organic rock jitter -> ~48 verts, crisp edges!)."""
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = list(res["verts"])
        if bevel > 0.0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
        new_faces = list(set(self.bm.faces) - before)
        if jitter > 0.0:
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                nv = noise.noise_vector(v.co * disp_scale)
                v.co += nv * jitter
        self._paint_faces(new_faces, color, mat_id, smooth=False)
        return new_faces

    def add_chipped_coping_stone(self, size=(1.6, 0.34, 0.94), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.08, 0.11, 0.15), mat_id=1, seed=0):
        """Hand-hewn weathered volcanic basalt coping slab with jagged chipped front lip & broken edges (~104 verts)."""
        before = set(self.bm.faces)
        sx, sy, sz = size
        nx, nz = 5, 3
        rng = random.Random(seed)
        top_grid, bot_grid = [], []
        # Build top and bottom vertex grids with authentic random chips carved out of the front/top edge!
        for iz in range(nz + 1):
            vz = (iz / nz) - 0.5  # -0.5 (front camera-facing lip!) .. +0.5 (back)
            t_row, b_row = [], []
            for ix in range(nx + 1):
                vx = (ix / nx) - 0.5
                is_front = (iz == 0)
                is_edge = (ix == 0 or ix == nx or iz == 0 or iz == nz)
                # Realistic jagged chips & missing spalls along the front stone lip!
                chip_y = -rng.uniform(0.015, 0.085) if (is_front and rng.random() < 0.65) else (-0.018 if is_edge else 0.0)
                chip_z = rng.uniform(0.015, 0.075) if (is_front and rng.random() < 0.65) else 0.0
                bevel_x = -math.copysign(0.025, vx) if (ix == 0 or ix == nx) else 0.0
                px = vx * sx + bevel_x + rng.uniform(-0.018, 0.018)
                pz = vz * sz + chip_z + rng.uniform(-0.015, 0.015)
                py_top = sy * 0.5 + chip_y + rng.uniform(-0.012, 0.016)
                py_bot = -sy * 0.5 + rng.uniform(-0.012, 0.012)
                t_row.append(self.bm.verts.new(Vector((px, py_top, pz))))
                b_row.append(self.bm.verts.new(Vector((px, py_bot, pz + (0.012 if is_front else 0.0)))))
            top_grid.append(t_row)
            bot_grid.append(b_row)
        # Stitch top, bottom, and 4 side walls
        for iz in range(nz):
            for ix in range(nx):
                self.bm.faces.new((top_grid[iz][ix], top_grid[iz][ix + 1], top_grid[iz + 1][ix + 1], top_grid[iz + 1][ix]))
                self.bm.faces.new((bot_grid[iz][ix], bot_grid[iz + 1][ix], bot_grid[iz + 1][ix + 1], bot_grid[iz][ix + 1]))
        for ix in range(nx):
            self.bm.faces.new((bot_grid[0][ix], bot_grid[0][ix + 1], top_grid[0][ix + 1], top_grid[0][ix]))
            self.bm.faces.new((bot_grid[nz][ix + 1], bot_grid[nz][ix], top_grid[nz][ix], top_grid[nz][ix + 1]))
        for iz in range(nz):
            self.bm.faces.new((bot_grid[iz + 1][0], bot_grid[iz][0], top_grid[iz][0], top_grid[iz + 1][0]))
            self.bm.faces.new((bot_grid[iz][nx], bot_grid[iz + 1][nx], top_grid[iz + 1][nx], top_grid[iz][nx]))
        new_faces = list(set(self.bm.faces) - before)
        new_verts = list({v for f in new_faces for v in f.verts})
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
        for v in new_verts:
            v.co = mat @ v.co
        bmesh.ops.recalc_face_normals(self.bm, faces=new_faces)
        self._paint_faces(new_faces, color, mat_id, smooth=False)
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

    def add_chipped_block(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.1, 0.14, 0.18), mat_id=1, bevel=0.04, jitter=0.04, disp_scale=0.6):
        """Lean hand-hewn chipped basalt block (1-segment chamfer + organic rock jitter -> ~48 verts, crisp edges!)."""
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = list(res["verts"])
        if bevel > 0.0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
        new_faces = list(set(self.bm.faces) - before)
        if jitter > 0.0:
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                nv = noise.noise_vector(v.co * disp_scale)
                v.co += nv * jitter
        self._paint_faces(new_faces, color, mat_id, smooth=False)
        return new_faces

    def add_chipped_coping_stone(self, size=(1.6, 0.34, 0.94), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.08, 0.11, 0.15), mat_id=1, seed=0):
        """Hand-hewn weathered volcanic basalt coping slab with jagged chipped front lip & broken edges (~104 verts)."""
        before = set(self.bm.faces)
        sx, sy, sz = size
        nx, nz = 5, 3
        rng = random.Random(seed)
        top_grid, bot_grid = [], []
        # Build top and bottom vertex grids with authentic random chips carved out of the front/top edge!
        for iz in range(nz + 1):
            vz = (iz / nz) - 0.5  # -0.5 (front camera-facing lip!) .. +0.5 (back)
            t_row, b_row = [], []
            for ix in range(nx + 1):
                vx = (ix / nx) - 0.5
                is_front = (iz == 0)
                is_edge = (ix == 0 or ix == nx or iz == 0 or iz == nz)
                # Realistic jagged chips & missing spalls along the front stone lip!
                chip_y = -rng.uniform(0.015, 0.085) if (is_front and rng.random() < 0.65) else (-0.018 if is_edge else 0.0)
                chip_z = rng.uniform(0.015, 0.075) if (is_front and rng.random() < 0.65) else 0.0
                bevel_x = -math.copysign(0.025, vx) if (ix == 0 or ix == nx) else 0.0
                px = vx * sx + bevel_x + rng.uniform(-0.018, 0.018)
                pz = vz * sz + chip_z + rng.uniform(-0.015, 0.015)
                py_top = sy * 0.5 + chip_y + rng.uniform(-0.012, 0.016)
                py_bot = -sy * 0.5 + rng.uniform(-0.012, 0.012)
                t_row.append(self.bm.verts.new(Vector((px, py_top, pz))))
                b_row.append(self.bm.verts.new(Vector((px, py_bot, pz + (0.012 if is_front else 0.0)))))
            top_grid.append(t_row)
            bot_grid.append(b_row)
        # Stitch top, bottom, and 4 side walls
        for iz in range(nz):
            for ix in range(nx):
                self.bm.faces.new((top_grid[iz][ix], top_grid[iz][ix + 1], top_grid[iz + 1][ix + 1], top_grid[iz + 1][ix]))
                self.bm.faces.new((bot_grid[iz][ix], bot_grid[iz + 1][ix], bot_grid[iz + 1][ix + 1], bot_grid[iz][ix + 1]))
        for ix in range(nx):
            self.bm.faces.new((bot_grid[0][ix], bot_grid[0][ix + 1], top_grid[0][ix + 1], top_grid[0][ix]))
            self.bm.faces.new((bot_grid[nz][ix + 1], bot_grid[nz][ix], top_grid[nz][ix], top_grid[nz][ix + 1]))
        for iz in range(nz):
            self.bm.faces.new((bot_grid[iz + 1][0], bot_grid[iz][0], top_grid[iz][0], top_grid[iz + 1][0]))
            self.bm.faces.new((bot_grid[iz][nx], bot_grid[iz + 1][nx], top_grid[iz + 1][nx], top_grid[iz][nx]))
        new_faces = list(set(self.bm.faces) - before)
        new_verts = list({v for f in new_faces for v in f.verts})
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
        for v in new_verts:
            v.co = mat @ v.co
        bmesh.ops.recalc_face_normals(self.bm, faces=new_faces)
        self._paint_faces(new_faces, color, mat_id, smooth=False)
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

    def add_chipped_block(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.1, 0.14, 0.18), mat_id=1, bevel=0.04, jitter=0.04, disp_scale=0.6):
        """Lean hand-hewn chipped basalt block (1-segment chamfer + organic rock jitter -> ~48 verts, crisp edges!)."""
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = list(res["verts"])
        if bevel > 0.0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
        new_faces = list(set(self.bm.faces) - before)
        if jitter > 0.0:
            new_verts = list({v for f in new_faces for v in f.verts})
            for v in new_verts:
                nv = noise.noise_vector(v.co * disp_scale)
                v.co += nv * jitter
        self._paint_faces(new_faces, color, mat_id, smooth=False)
        return new_faces

    def add_chipped_coping_stone(self, size=(1.6, 0.34, 0.94), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.08, 0.11, 0.15), mat_id=1, seed=0):
        """Hand-hewn weathered volcanic basalt coping slab with jagged chipped front lip & broken edges (~104 verts)."""
        before = set(self.bm.faces)
        sx, sy, sz = size
        nx, nz = 5, 3
        rng = random.Random(seed)
        top_grid, bot_grid = [], []
        # Build top and bottom vertex grids with authentic random chips carved out of the front/top edge!
        for iz in range(nz + 1):
            vz = (iz / nz) - 0.5  # -0.5 (front camera-facing lip!) .. +0.5 (back)
            t_row, b_row = [], []
            for ix in range(nx + 1):
                vx = (ix / nx) - 0.5
                is_front = (iz == 0)
                is_edge = (ix == 0 or ix == nx or iz == 0 or iz == nz)
                # Realistic jagged chips & missing spalls along the front stone lip!
                chip_y = -rng.uniform(0.015, 0.085) if (is_front and rng.random() < 0.65) else (-0.018 if is_edge else 0.0)
                chip_z = rng.uniform(0.015, 0.075) if (is_front and rng.random() < 0.65) else 0.0
                bevel_x = -math.copysign(0.025, vx) if (ix == 0 or ix == nx) else 0.0
                px = vx * sx + bevel_x + rng.uniform(-0.018, 0.018)
                pz = vz * sz + chip_z + rng.uniform(-0.015, 0.015)
                py_top = sy * 0.5 + chip_y + rng.uniform(-0.012, 0.016)
                py_bot = -sy * 0.5 + rng.uniform(-0.012, 0.012)
                t_row.append(self.bm.verts.new(Vector((px, py_top, pz))))
                b_row.append(self.bm.verts.new(Vector((px, py_bot, pz + (0.012 if is_front else 0.0)))))
            top_grid.append(t_row)
            bot_grid.append(b_row)
        # Stitch top, bottom, and 4 side walls
        for iz in range(nz):
            for ix in range(nx):
                self.bm.faces.new((top_grid[iz][ix], top_grid[iz][ix + 1], top_grid[iz + 1][ix + 1], top_grid[iz + 1][ix]))
                self.bm.faces.new((bot_grid[iz][ix], bot_grid[iz + 1][ix], bot_grid[iz + 1][ix + 1], bot_grid[iz][ix + 1]))
        for ix in range(nx):
            self.bm.faces.new((bot_grid[0][ix], bot_grid[0][ix + 1], top_grid[0][ix + 1], top_grid[0][ix]))
            self.bm.faces.new((bot_grid[nz][ix + 1], bot_grid[nz][ix], top_grid[nz][ix], top_grid[nz][ix + 1]))
        for iz in range(nz):
            self.bm.faces.new((bot_grid[iz + 1][0], bot_grid[iz][0], top_grid[iz][0], top_grid[iz + 1][0]))
            self.bm.faces.new((bot_grid[iz][nx], bot_grid[iz + 1][nx], top_grid[iz + 1][nx], top_grid[iz][nx]))
        new_faces = list(set(self.bm.faces) - before)
        new_verts = list({v for f in new_faces for v in f.verts})
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
        for v in new_verts:
            v.co = mat @ v.co
        bmesh.ops.recalc_face_normals(self.bm, faces=new_faces)
        self._paint_faces(new_faces, color, mat_id, smooth=False)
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

    def add_cathedral_rib_arch(self, r_foot, ang, peak_r, peak_y, foot_y, width, depth, color=(0.045, 0.068, 0.098), mat_id=1):
        """Sculpt a monumental Gothic-monolithic fluted basalt vault rib arching smoothly 65m overhead (ZERO 90s segmented box look!)."""
        sa, ca = math.sin(ang), math.cos(ang)
        rad_dir = Vector((sa, 0.0, ca))
        tan_dir = Vector((ca, 0.0, -sa))
        up_dir = Vector((0.0, 1.0, 0.0))
        origin = Vector((0.0, 0.0, 4.0))

        segs = 26
        rings = []
        for s in range(segs + 1):
            t = s / segs
            # Graceful Gothic pointed arch curve rising organically out of the cavern cliffs into the parted oculus
            r = r_foot - (r_foot - peak_r) * (t ** 1.78)
            y = foot_y + (peak_y - foot_y) * math.sin(t * math.pi * 0.5)
            center = origin + rad_dir * r + up_dir * y
            t2 = min(1.0, t + 0.015)
            r2 = r_foot - (r_foot - peak_r) * (t2 ** 1.78)
            y2 = foot_y + (peak_y - foot_y) * math.sin(t2 * math.pi * 0.5)
            c2 = origin + rad_dir * r2 + up_dir * y2
            fwd = (c2 - center).normalized()
            inward = fwd.cross(tan_dir).normalized()

            # Stepped Gothic compound-pier corbel swell at base & subtle organic stone taper toward the zenith
            corbel = 1.0 + 0.14 * math.exp(-((t - 0.32) ** 2) * 45.0)
            w = width * (1.28 - 0.52 * t) * corbel
            d = depth * (1.22 - 0.38 * t) * corbel
            # 9-point fluted Gothic compound vault rib profile (chamfered moldings + sharp inner keel)
            prof = [
                (-w * 0.52, -d * 0.48),
                ( w * 0.52, -d * 0.48),
                ( w * 0.62, -d * 0.12),
                ( w * 0.44,  d * 0.14),
                ( w * 0.34,  d * 0.42),
                ( 0.0,       d * 0.62),
                (-w * 0.34,  d * 0.42),
                (-w * 0.44,  d * 0.14),
                (-w * 0.62, -d * 0.12),
            ]
            ring = []
            for px, py in prof:
                pt = center + tan_dir * px + inward * py
                if 0 < s < segs:
                    nv = noise.noise_vector(pt * 0.11)
                    pt += nv * (0.24 * (1.0 - 0.3 * t))
                ring.append(pt)
            rings.append(ring)

        def shade(co):
            h = max(0.0, min(1.0, (co.y + 12.0) / 70.0))
            cr = 0.52 + h * 0.58
            return rgb(color[0] * cr, color[1] * cr * 1.04, color[2] * cr * 1.10)

        self.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=color, mat_id=mat_id, smooth=True, shade_fn=shade)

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

    # Weathered ancient stepped basalt altar dais (y = 0 -> 1.14; flat top walking deck + chipped fractured stone edges!)
    steps = [
        (8.6, 0.28, 8.2, 0.14, -1.0,  0.055),
        (7.1, 0.28, 6.7, 0.42, -1.15, 0.048),
        (5.7, 0.28, 5.5, 0.70, -1.25, 0.042),
        (4.8, 0.30, 4.7, 0.99, -1.35, 0.030),
    ]
    for si, (sx, sy, sz, py, pz, chip_amp) in enumerate(steps):
        # Subdivided perimeter box so edges have genuine organic fractured basalt chips while top stays level!
        bm_s = bmesh.new()
        bmesh.ops.create_cube(bm_s, size=1.0)
        bmesh.ops.scale(bm_s, vec=(sx, sy, sz), verts=bm_s.verts)
        bmesh.ops.subdivide_edges(bm_s, edges=bm_s.edges[:], cuts=6, use_grid_fill=True)
        bmesh.ops.bevel(bm_s, geom=[e for e in bm_s.edges if abs(e.verts[0].co.y - sy * 0.5) < 0.02 and abs(e.verts[1].co.y - sy * 0.5) < 0.02], offset=0.045, segments=1, affect='EDGES')
        top_y = sy * 0.5
        for v in bm_s.verts:
            v.co.y += py
            v.co.z += pz
            on_edge = (abs(v.co.x) > sx * 0.46) or (abs(v.co.z - pz) > sz * 0.46)
            on_top = (v.co.y > py + top_y - 0.03)
            nv = noise.noise_vector(Vector((v.co.x * 1.15 + si * 3.1, v.co.y * 2.2, v.co.z * 1.15)))
            if on_edge:
                v.co.x += nv.x * chip_amp
                v.co.z += nv.z * chip_amp
                if on_top:
                    # Subtle micro-chip along stair lip only (keeps walking plane level for boots & cloth!)
                    v.co.y -= max(0.0, nv.y) * (chip_amp * 0.42)
                else:
                    v.co.y += nv.y * (chip_amp * 0.55)
        bm_s.normal_update()
        v_map = {}
        for v in bm_s.verts:
            v_map[v.index] = mb.bm.verts.new(v.co)
        new_fs = []
        for f in bm_s.faces:
            try:
                nf = mb.bm.faces.new([v_map[v.index] for v in f.verts])
                new_fs.append(nf)
            except ValueError:
                pass
        bm_s.free()
        mb._paint_faces(new_fs, obs_mid, 1, smooth=False)

    # Flanking craggy stepped volcanic basalt rock outcrops framing the rear chasm flanks (organic jagged ledges, ZERO square tables!)
    shelf_specs = [
        (-11.4, -2.6, -7.8,  3.8, 2.4, 7.6,  0.22),
        ( 11.4, -2.5, -7.8,  3.8, 2.4, 7.6, -0.22),
        (-15.2, -1.8, -13.6, 5.2, 3.0, 9.8,  0.38),
        ( 15.2, -1.7, -13.6, 5.2, 3.0, 9.8, -0.38),
        (-10.8, -3.4,  1.6,  3.1, 1.8, 6.2, -0.35),
        ( 10.8, -3.4,  1.6,  3.1, 1.8, 6.2,  0.35),
    ]
    for sh_i, (shx, shy, shz, r1, r2, sh, srot) in enumerate(shelf_specs):
        mb.add_cone(
            r1=r1, r2=r2, depth=sh, segs=7, pos=(shx, shy, shz),
            rot=(0.08, srot, -0.10 if shx < 0 else 0.10),
            color=obs_dark, mat_id=1, smooth=False, displace=0.85, disp_scale=0.34
        )

    # Flush, crisp 64-segment inlaid dark obsidian ritual circle embedded cleanly inside the level top dais (ZERO overhang or throne clipping!)
    ring_in, ring_mid0, ring_mid1, ring_out = [], [], [], []
    rc_z = -0.28
    for i in range(64):
        a = (i / 64) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ring_in.append((ca * 0.94, 1.141, rc_z + sa * 0.94))
        ring_mid0.append((ca * 0.96, 1.145, rc_z + sa * 0.96))
        ring_mid1.append((ca * 1.02, 1.145, rc_z + sa * 1.02))
        ring_out.append((ca * 1.04, 1.141, rc_z + sa * 1.04))
    mb.add_loft([ring_in, ring_mid0, ring_mid1, ring_out], close_u=True, cap_start=False, cap_end=False, color=rgb(0.024, 0.036, 0.052), mat_id=0, smooth=True)

    # 2. CLEAN, GENUINELY SITTABLE BLACK FORGED-SWORDS THRONE (Iron-Throne aesthetic, zero spikes on the seat!)
    # Human-proportioned behind the 2.15m sorcerer: clear flat-beveled seat at y=1.66 (0.52m above dais),
    # clean Gothic arched backrest at z=tz-0.36, sittable armrest rails, and a regal forged-sword fan crown behind!
    iron_blk  = rgb(0.013, 0.016, 0.021)
    iron_edge = rgb(0.024, 0.030, 0.038)
    iron_hilt = rgb(0.032, 0.028, 0.026)
    obs_spire = rgb(0.022, 0.032, 0.046)

    def add_forged_sword(base_pt, dir_v, length, blade_w=0.042, has_hilt=True, hilt_frac=0.14, roll=0.0, col=iron_blk):
        d = Vector(dir_v).normalized()
        up_ref = Vector((0.0, 0.0, 1.0)) if abs(d.z) < 0.85 else Vector((1.0, 0.0, 0.0))
        s1 = d.cross(up_ref).normalized()
        s2 = s1.cross(d).normalized()
        cr, sr = math.cos(roll), math.sin(roll)
        sx = s1 * cr + s2 * sr
        sz = -s1 * sr + s2 * cr
        bp = Vector(base_pt)

        b_rings = []
        for frac, wm, tm in ((0.0, 1.0, 1.0), (0.38, 0.94, 0.92), (0.78, 0.66, 0.70), (0.94, 0.26, 0.34), (1.0, 0.04, 0.04)):
            c = bp + d * (length * frac)
            w = blade_w * wm
            th = blade_w * 0.26 * tm
            b_rings.append([c + sx * w, c + sz * th, c - sx * w, c - sz * th])
        mb.add_loft(b_rings, close_u=True, cap_start=True, cap_end=True, color=col, mat_id=4, smooth=False)

        if has_hilt:
            hc = bp + d * (length * hilt_frac)
            gw = blade_w * 2.9
            gt = blade_w * 0.36
            g_rings = [
                [hc - sx * gw + d * gt + sz * gt, hc - sx * gw - d * gt + sz * gt, hc - sx * gw - d * gt - sz * gt, hc - sx * gw + d * gt - sz * gt],
                [hc + sx * gw + d * gt + sz * gt, hc + sx * gw - d * gt + sz * gt, hc + sx * gw - d * gt - sz * gt, hc + sx * gw + d * gt - sz * gt],
            ]
            mb.add_loft(g_rings, close_u=True, cap_start=True, cap_end=True, color=iron_hilt, mat_id=4, smooth=False)
            p_end = hc - d * (blade_w * 4.0)
            p_mid = hc - d * (blade_w * 2.9)
            gr = blade_w * 0.34
            pr = blade_w * 0.72
            mb.add_loft([
                [hc + sx * gr, hc + sz * gr, hc - sx * gr, hc - sz * gr],
                [p_mid + sx * gr, p_mid + sz * gr, p_mid - sx * gr, p_mid - sz * gr],
                [p_end + sx * pr, p_end + sz * pr, p_end - sx * pr, p_end - sz * pr],
            ], close_u=True, cap_start=True, cap_end=True, color=iron_hilt, mat_id=4, smooth=False)

    tz = -2.05
    ty = 1.14
    t_rng = random.Random(4242)

    # 2A. Stepped black-iron throne plinth & CLEAR SITTABLE SEAT DECK (width 0.88m, depth 0.72m, top y=ty+0.54!)
    mb.add_box(size=(1.32, 0.12, 1.16), pos=(0.0, ty + 0.06, tz + 0.04), color=iron_blk, mat_id=4, bevel=0.025)
    mb.add_box(size=(0.88, 0.44, 0.72), pos=(0.0, ty + 0.30, tz + 0.02), color=iron_blk, mat_id=4, bevel=0.025)
    # Smooth beveled forged-iron seat slab (genuinely sittable — ZERO protruding spikes!)
    mb.add_box(size=(0.90, 0.08, 0.74), pos=(0.0, ty + 0.54, tz + 0.03), color=iron_edge, mat_id=4, bevel=0.022)

    # 2B. Clean sculpted Gothic arched iron backrest BEHIND the seat (z=tz-0.36, tilted gently back -9 deg!)
    mb.add_box(size=(0.86, 1.48, 0.13), pos=(0.0, ty + 1.24, tz - 0.38), rot=(-0.15, 0.0, 0.0), color=iron_blk, mat_id=4, bevel=0.035)
    mb.add_box(size=(0.64, 0.52, 0.12), pos=(0.0, ty + 2.08, tz - 0.50), rot=(-0.15, 0.0, 0.0), color=iron_blk, mat_id=4, bevel=0.03)
    # 5 forged vertical Gothic structural ribs along the backrest face
    for rx in (-0.36, -0.18, 0.0, 0.18, 0.36):
        h_rib = 1.55 + (1.0 - abs(rx) / 0.40) * 0.42
        mb.add_box(size=(0.042, h_rib, 0.055), pos=(rx, ty + 0.56 + h_rib * 0.48, tz - 0.32 - (h_rib * 0.065)), rot=(-0.15, 0.0, 0.0), color=iron_edge, mat_id=4, bevel=0.01)

    # 2C. Neat vertical forged-blade front apron lying flat below the front seat lip (never blocks sitting!)
    for i in range(9):
        u = (i / 8.0) * 2.0 - 1.0
        bx = u * 0.38
        add_forged_sword(
            (bx, ty + 0.50, tz + 0.39),
            (u * 0.05, -0.98, 0.18),
            length=0.44, blade_w=0.036, has_hilt=False, roll=0.0,
            col=iron_edge if i % 2 == 0 else iron_blk
        )

    # 2D. Regal Gothic Fan Crown of 23 Tall Forged Swords rising cleanly BEHIND & ABOVE the backrest!
    for i in range(23):
        u = (i / 22.0) * 2.0 - 1.0
        ang = u * 0.46
        arch = 1.0 - (u * u) * 0.46
        slen = (1.35 + arch * 1.18) + (0.08 if i % 2 == 0 else -0.05)
        bx = u * 0.48
        by = ty + 0.62 + (1.0 - abs(u)) * 0.16
        bz = tz - 0.46 - (1.0 - u * u) * 0.04
        dx = math.sin(ang) * 0.52
        dy = math.cos(ang)
        dz = -0.16
        add_forged_sword(
            (bx, by, bz), (dx, dy, dz), length=slen,
            blade_w=0.038, has_hilt=(i % 2 == 0), hilt_frac=0.22 + (i % 3) * 0.08,
            roll=0.0, col=iron_edge if i % 2 == 0 else iron_blk
        )

    # 2E. Neat decorative welded hilts & angled blades layered flat across the UPPER backrest (above sitter's shoulders!)
    for i in range(10):
        side_dir = -1.0 if i % 2 == 0 else 1.0
        row_t = i / 9.0
        bx = -side_dir * (0.14 + (i % 3) * 0.10)
        by = ty + 1.38 + row_t * 0.68
        bz = tz - 0.39 - row_t * 0.08
        add_forged_sword(
            (bx, by, bz), (side_dir * 0.52, 0.84, -0.16),
            length=0.72 + (1.0 - row_t) * 0.25, blade_w=0.032,
            has_hilt=True, hilt_frac=0.16, roll=0.0,
            col=iron_edge if i % 2 == 0 else iron_blk
        )

    # 2F. PROPER SITTABLE FORGED-IRON ARMRESTS (smooth beveled top rails at y=ty+0.84 + decorative swords strictly OUTSIDE!)
    for s in (-1, 1):
        # Solid Gothic armrest side wall + comfortable flat beveled top rail + front pillar
        mb.add_box(size=(0.12, 0.68, 0.78), pos=(s * 0.50, ty + 0.46, tz + 0.02), color=iron_blk, mat_id=0, bevel=0.02)
        mb.add_box(size=(0.17, 0.075, 0.84), pos=(s * 0.51, ty + 0.83, tz + 0.04), color=iron_edge, mat_id=4, bevel=0.02)
        mb.add_box(size=(0.14, 0.78, 0.14), pos=(s * 0.50, ty + 0.46, tz + 0.38), color=iron_edge, mat_id=4, bevel=0.02)
        # Welded decorative swords & hilts clustered cleanly on the OUTER flanks (|x| >= 0.58, never poking the seat!)
        for j in range(7):
            f = j / 6.0
            bx = s * (0.58 + f * 0.08)
            by = ty + 0.18 + (1.0 - f) * 0.48
            bz = tz - 0.24 + f * 0.56
            add_forged_sword(
                (bx, by, bz), (s * (0.28 + f * 0.22), 0.86 - f * 0.22, 0.18 + f * 0.22),
                length=0.58 + (1.0 - f) * 0.38, blade_w=0.032,
                has_hilt=(j % 2 == 0), hilt_frac=0.20, roll=s * 0.18,
                col=iron_edge if j % 2 == 0 else iron_blk
            )

    # 3. Towering Dark Obsidian Monolith Spire Crown framing the cavern behind the dais (pushed cleanly back to z=-4.5 so it frames the black sword throne!)
    mb.add_curved_spike(
        base_pos=(0, 2.2, -4.7), dir_vec=(0, 1.0, -0.07), length=15.8,
        base_rx=0.72, base_rz=0.62, curve_vec=(0, 0, -0.85), segs_len=11, segs_rad=7, color=obs_spire, mat_id=0, crag=0.10
    )
    spike_specs = [
        ( 1, 16, 13.8, 0.60, 1.8, -4.6),
        (-1, 16, 13.8, 0.60, 1.8, -4.6),
        ( 1, 32, 12.4, 0.54, 2.8, -4.4),
        (-1, 32, 12.4, 0.54, 2.8, -4.4),
        ( 1, 49, 10.8, 0.48, 3.2, -4.0),
        (-1, 49, 10.8, 0.48, 3.2, -4.0),
        ( 1, 66,  9.2, 0.42, 3.0, -3.6),
        (-1, 66,  9.2, 0.42, 3.0, -3.6),
        ( 1, 82,  7.4, 0.36, 2.2, -3.2),
        (-1, 82,  7.4, 0.36, 2.2, -3.2),
    ]
    for s, deg, length, br, cout, zoff in spike_specs:
        rad = math.radians(deg)
        mb.add_curved_spike(
            base_pos=(s * 1.05, 1.9, zoff),
            dir_vec=(s * math.sin(rad), math.cos(rad), 0.05),
            length=length, base_rx=br, base_rz=br * 0.72,
            curve_vec=(s * cout * 0.48, cout * 0.52, 0.72),
            segs_len=10, segs_rad=7, color=obs_spire, mat_id=0, crag=0.09
        )

    # 4. Sculpted multi-faceted fractured volcanic basalt crags & broken cliff outcrops along dais edge (ZERO smooth cones!)
    rng = random.Random(77)
    for i in range(18):
        ang = -math.pi * 0.88 + (i / 17.0) * math.pi * 1.76
        rd = 4.5 + rng.uniform(0.0, 2.5)
        rx = math.sin(ang) * rd
        rz = -1.45 + math.cos(ang) * rd * 0.84
        if rz > 1.75 and abs(rx) < 3.45:
            continue
        sh = rng.uniform(1.6, 4.4)
        base_r = rng.uniform(0.75, 1.55)
        lean_x = rng.uniform(-0.22, 0.22)
        lean_z = rng.uniform(-0.22, 0.22)
        yaw = rng.uniform(0, math.tau)
        # Sculpted angular multi-tier fractured basalt obelisk crag (5 stacked irregular rock rings with sharp sheared top!)
        c_rings = []
        n_sides = 6
        for ri, (vf, rad_f) in enumerate(((0.0, 1.18), (0.28, 0.96), (0.62, 0.68), (0.88, 0.36), (1.0, 0.16))):
            ring = []
            cy = -1.1 + sh * vf
            cx0 = rx + lean_x * sh * vf
            cz0 = rz + lean_z * sh * vf
            for si in range(n_sides):
                sa = yaw + (si / n_sides) * math.tau + (0.14 if (si % 2 == 0) else -0.08)
                # Irregular chiseled basalt cleavage face radius + terraced step break
                spall = 0.78 + 0.40 * ((math.sin(sa * 2.0 + i * 1.7) + 1.0) * 0.5)
                if ri == 3 and si in (1, 2):
                    spall *= 0.72
                px = cx0 + math.cos(sa) * base_r * rad_f * spall
                pz = cz0 + math.sin(sa) * base_r * rad_f * spall
                py = cy + (0.18 * sh * math.cos(sa + i) if ri == 4 else 0.0)
                nv = noise.noise_vector(Vector((px * 0.85, py * 0.85, pz * 0.85)))
                ring.append((px + nv.x * 0.16, py + nv.y * 0.12, pz + nv.z * 0.16))
            c_rings.append(ring)
        mb.add_loft(c_rings, close_u=True, cap_start=True, cap_end=True, color=stone, mat_id=1, smooth=False)
        # Add a smaller sheared companion basalt shoulder block wedged at the base for organic geological clustering!
        if i % 2 == 0:
            sub_h = sh * rng.uniform(0.36, 0.54)
            sa2 = yaw + rng.uniform(0.8, 2.2)
            mb.add_chipped_block(
                size=(base_r * 0.85, sub_h, base_r * 0.72),
                pos=(rx + math.cos(sa2) * base_r * 0.62, -0.75 + sub_h * 0.42, rz + math.sin(sa2) * base_r * 0.62),
                rot=(rng.uniform(-0.18, 0.18), yaw + 0.6, rng.uniform(-0.18, 0.18)),
                color=obs_dark, mat_id=1, bevel=0.07, jitter=0.12, disp_scale=0.75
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

    # 1. UPPER MONASTIC TORSO + SLIM INNER UNDER-TUNIC (lower 360° skirt & draped hood are now 100% live Verlet cloth!)
    n_seg = 36
    n_rows = 12
    robe_rings = []
    robe_cw = []
    for r in range(n_rows + 1):
        t = r / n_rows  # 0 = inner under-tunic waist stub (y=0.66), 1 = neck collar (y=1.56)
        y = 0.66 + t * 0.90
        if t < 0.27:
            # Slim pitch-dark under-tunic tucked cleanly inside the Verlet waist (zero gap when skirt moves!)
            u = t / 0.27
            rx = 0.255 + 0.032 * u
            rz = 0.195 + 0.028 * u
        elif t < 0.78:
            # Dignified cloaked chest & naturally sloping monastic shoulders (t=0.78, y=1.36)
            u = (t - 0.27) / 0.51
            rx = 0.287 * (1.0 - u) + 0.375 * u
            rz = 0.223 * (1.0 - u) + 0.240 * u
        else:
            # Smooth continuous slope from shoulders into neck collar
            u = (t - 0.78) / 0.22
            rx = 0.375 * (1.0 - u) + 0.125 * u
            rz = 0.240 * (1.0 - u) + 0.125 * u

        robe_cw.append(0.0)

        fold_amp = (1.0 - t * 0.5) * 0.045
        z_off = -0.015
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            f1 = math.sin(a * 7.0 + t * 0.4) * 0.55
            f2 = math.cos(a * 11.0 - t * 0.7) * 0.30
            rad_mul = 1.0 + fold_amp * (f1 + f2)
            # Carved V-opening down center chest (+Z, t=0.28..0.92) framing the dark crimson surplice
            chest_w = max(0.0, min(1.0, (t - 0.26) / 0.42))
            front_indent = -0.055 * math.exp(-((math.sin(a)) ** 2) * 20.0) * (1.0 if math.cos(a) > 0 else 0.0) * chest_w
            x = math.sin(a) * rx * rad_mul
            z = z_off + math.cos(a) * rz * rad_mul + front_indent
            ring.append((x, y, z))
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

    # Boots are exported as separate articulated meshes (sorcerer_boot) so renderer.js plants them
    # firmly on the obsidian dais and steps them one by one when turning (ZERO floor skating!).
    # Hood/cowl is simulated live in real-time Verlet cloth (cloth-sim.js) for living cheek/shoulder drape!
    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_boot():
    """
    Articulated sculpted dark monastic leather boot (origin at ankle/ground pivot y=0, +Z toward toe).
    Contoured sole follows the exact tapered boot footprint (ZERO rectangular sandal overhang!),
    with a dark cloth shin rising cleanly inside the flowing lower skirt so footsteps never leave a gap.
    """
    mb = MeshBuilder("sorcerer_boot")
    boot_col = rgb(0.017, 0.022, 0.029)
    sole_col = rgb(0.009, 0.012, 0.016)
    shin_col = rgb(0.008, 0.010, 0.014)

    # 1. Sleek sculpted monastic ankle collar (y=0.05..0.155) — upper shin is now a separate 2-bone IK bone (sorcerer_shin)
    #    so the leg angles anatomically back toward the knee instead of sticking straight up through the front of the skirt!
    cuff_rings = []
    for s in range(5):
        t = s / 4.0
        cy = 0.055 + t * 0.105
        crx = 0.055 * (1.0 - t * 0.14)
        crz = 0.062 * (1.0 - t * 0.18)
        cz0 = -0.012 - t * 0.008
        ring = []
        for k in range(14):
            a = (k / 14.0) * math.tau
            ring.append((math.sin(a) * crx, cy, cz0 + math.cos(a) * crz))
        cuff_rings.append(ring)
    mb.add_loft(cuff_rings, close_u=True, cap_start=False, cap_end=True, color=shin_col, mat_id=2, smooth=True)

    # 2. Form-fitting dark monastic leather boot upper (heel -> instep -> sleek almond toe)
    boot_profile = [
        (-0.080, 0.048, 0.056, 0.090),
        (-0.020, 0.056, 0.064, 0.092),
        ( 0.055, 0.058, 0.058, 0.076),
        ( 0.130, 0.055, 0.046, 0.056),
        ( 0.205, 0.044, 0.036, 0.038),
        ( 0.258, 0.026, 0.024, 0.024),
        ( 0.282, 0.012, 0.014, 0.016),
    ]
    b_rings = []
    for lz, rx, ry_top, y_mid in boot_profile:
        ring = []
        for k in range(16):
            a = (k / 16.0) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            lx = ca * rx
            ly = max(0.016, y_mid + sa * (ry_top if sa >= 0.0 else (y_mid - 0.016) * 0.92))
            ring.append((lx, ly, lz))
        b_rings.append(ring)
    mb.add_loft(b_rings, close_u=True, cap_start=True, cap_end=True, color=boot_col, mat_id=0, smooth=True)

    # 3. Contoured thick dark leather sole hugging the EXACT tapered boot footprint (ZERO flat sandal box!)
    sole_profile = [
        (-0.084, 0.050, 0.022),
        (-0.020, 0.058, 0.022),
        ( 0.055, 0.060, 0.017),
        ( 0.130, 0.057, 0.017),
        ( 0.205, 0.046, 0.016),
        ( 0.262, 0.028, 0.015),
        ( 0.288, 0.013, 0.013),
    ]
    s_rings = []
    for lz, rx, h_top in sole_profile:
        ring = []
        for k in range(14):
            a = (k / 14.0) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            lx = ca * rx
            ly = 0.000 if sa < 0.0 else h_top * (0.72 + 0.28 * sa)
            ring.append((lx, ly, lz))
        s_rings.append(ring)
    mb.add_loft(s_rings, close_u=True, cap_start=True, cap_end=True, color=sole_col, mat_id=0, smooth=False)

    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_shin():
    """
    Articulated 2-bone IK lower leg / draped dark monastic trouser leg (origin = ankle at z=0, extends along +Z to knee at z=0.48m).
    Driven live by mat4AimBone(ankleW, kneeW) with full draped trouser proportions (ZERO skinny stick legs!).
    """
    mb = MeshBuilder("sorcerer_shin")
    shin_col = rgb(0.008, 0.011, 0.016)
    rings = []
    # Full dark draped monastic under-trouser leg: ankle boot tuck (r=0.072) -> pleated calf (r=0.095) -> knee (r=0.092)
    shin_profile = [
        (-0.020, 0.068, 0.074),
        ( 0.060, 0.074, 0.080),
        ( 0.170, 0.086, 0.092),
        ( 0.300, 0.094, 0.098),
        ( 0.400, 0.090, 0.094),
        ( 0.490, 0.082, 0.086),
    ]
    for lz, rx, ry in shin_profile:
        ring = []
        for i in range(14):
            a = (i / 14.0) * math.tau
            fold = 1.0 + 0.04 * math.sin(a * 5.0 + lz * 6.0)
            ring.append((math.cos(a) * rx * fold, math.sin(a) * ry * fold, lz))
        rings.append(ring)
    mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=shin_col, mat_id=2, smooth=True)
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
        # Trim bare shoulders/collarbone below y=0.145 AND upper-back hidden scalp above y=0.352 so ZERO scalp ever pokes through the hood!
        if all(src_mesh.vertices[vi].co.y < 0.145 for vi in p.vertices):
            continue
        if all(src_mesh.vertices[vi].co.y > 0.350 for vi in p.vertices):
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
                c = rgb(0.010, 0.008, 0.012)
            else:
                shade = 0.78
                # Deep dramatic Exegol cowl shadow shrouding forehead, brow & eye sockets (matching reference image!)
                if co_y > 0.288:
                    cowl_t = min(1.0, (co_y - 0.288) / 0.052)
                    shade *= (1.0 - cowl_t * 0.96)  # plunges to pitch-black (0.03) across forehead under the hood!
                if sid in (5, 6):
                    shade *= 0.18  # pitch-black deep sunken eye sockets so only wet eye catchlights glint!
                elif sid in (9, 10):
                    shade *= 0.45
                elif co_y < 0.16:
                    shade *= 0.42
                if sid == 11 and co_y < 0.264 and co_z > 0.125:
                    shade *= 0.42
                if abs(co_y - 0.236) < 0.008 and abs(co_x) < 0.032 and co_z > 0.122:
                    shade *= 0.68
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
            f[mb.mat_layer] = 10  # Wet Cornea material: near-black in shadow with subtle realistic cold specular catchlight!
            for l in f.loops:
                l[mb.col_layer] = (0.04, 0.055, 0.07, 1.0)

    return mb.export_quantized(scale_inv=4000.0, include_morph=True, morph_scale_inv=1800.0)


def build_sorcerer_upper_arm():
    """Articulated IK upper-arm bone (origin = shoulder, extends along +Z to elbow at L1 = 0.36m)."""
    mb = MeshBuilder("sorcerer_upper")
    robe_blk = rgb(0.015, 0.019, 0.028)
    rings = []
    for s in range(7):
        t = s / 6.0
        z = -0.04 + t * 0.40  # slight overlap at shoulder (-0.04) and elbow (+0.36)
        r = 0.122 * (1.0 - t * 0.38)
        ring = []
        for i in range(16):
            a = (i / 16.0) * math.tau
            ring.append((math.cos(a) * r, math.sin(a) * r, z))
        rings.append(ring)
    mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=robe_blk, mat_id=2, smooth=True)
    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_forearm():
    """Articulated IK forearm inner under-sleeve (origin = elbow, extends along +Z to wrist at L2 = 0.32m)."""
    mb = MeshBuilder("sorcerer_forearm")
    inner_blk = rgb(0.010, 0.013, 0.019)
    rings = []
    for s in range(7):
        t = s / 6.0
        z = -0.02 + t * 0.35
        r = 0.072 * (1.0 - t * 0.36)
        ring = []
        for i in range(14):
            a = (i / 14.0) * math.tau
            ring.append((math.cos(a) * r, math.sin(a) * r, z))
        rings.append(ring)
    mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=inner_blk, mat_id=2, smooth=True)
    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_hand(side=1):
    """
    Articulated IK CC0 Real Human Hand pivoted cleanly at the WRIST (0,0,0) with fingertips pointing +Z!
    Allows independent live wrist pitch, twist (pronation/supination), and expressive preaching gestures!
    """
    mb = MeshBuilder(f"sorcerer_hand_{'r' if side > 0 else 'l'}")
    skin = rgb(0.24, 0.30, 0.36)
    is_left = (side < 0)

    objs = load_cc0_objects(["Hand  - Realistic"])
    h_mesh = objs["Hand  - Realistic"].data
    h_scale = 1.02

    # CC0 Hand has wrist at +Z (+0.078), fingertips at -Z (-0.205), palm at +Y, thumb at +X.
    # Shift wrist to origin (z - 0.078), flip Z -> +Z & X -> -X (180 deg around Y) so fingers point +Z and palm faces +Y!
    h_verts = []
    for v in h_mesh.vertices:
        p = v.co.copy()
        # Subtle natural wizard finger curl
        if p.z < -0.095:
            f_t = (-0.095 - p.z) / 0.11
            curl_ang = f_t * (0.58 if is_left else 0.48)
            dz = p.z - (-0.095)
            dy = p.y
            ca, sa = math.cos(curl_ang), math.sin(curl_ang)
            p.z = -0.095 + dz * ca - dy * sa
            p.y = dy * ca + dz * sa
        if p.x > 0.042 and p.z > -0.115:
            t_t = (p.x - 0.042) / 0.055
            p.y += t_t * 0.020
            p.z -= t_t * 0.012
        # Place wrist at exact (0,0,0), rotate 180° around Y -> fingertips at +Z, palm at +Y, thumb at -X (left)
        p.z = -(p.z - 0.076)
        p.x = -p.x
        if side > 0:
            p.x = -p.x  # mirror for right hand -> thumb at +X!
        p *= h_scale
        bv = mb.bm.verts.new(p)
        bv[mb.cloth_layer] = 0.0
        bv[mb.mx_layer] = bv[mb.my_layer] = bv[mb.mz_layer] = 0.0
        h_verts.append(bv)

    for poly in h_mesh.polygons:
        vs = list(poly.vertices)
        if side > 0:
            vs.reverse()
        try:
            f = mb.bm.faces.new([h_verts[vi] for vi in vs])
        except ValueError:
            continue
        f.smooth = True
        f[mb.mat_layer] = 3
        for l in f.loops:
            l[mb.col_layer] = (skin[0] * 0.78, skin[1] * 0.78, skin[2] * 0.78, 1.0)

    return mb.export_quantized(scale_inv=4000.0)


def build_cultist_lod():
    """
    Sculpted Gothic hooded cultist (~460 tris) for 6,000 GPU-instanced stadium cultists — holds up even
    at close range in Free Fly mode! Features pleated floor-length monastic robe, belted waist, broad
    human shoulders with draped cowl mantle, deep hollowed Gothic pointed hood with shadowed gaunt face
    recessed inside, and articulated flared monastic sleeves with hands (tagged cloth=0.85..1.0 for GPU salute).
    """
    mb = MeshBuilder("cultist_lod")

    def robe_shade(co):
        ang = math.atan2(co.x, co.z + 0.02)
        fold_ao = 0.62 + 0.38 * (0.5 + 0.5 * math.sin(ang * 7.0 + co.y * 0.6))
        h = max(0.0, min(1.0, co.y / 1.92))
        v = (0.045 + (h ** 1.35) * 0.145) * fold_ao
        return rgb(v * 0.80, v * 0.98, v * 1.22)

    def hood_shade(co):
        # Deep shadow inside the recessed brow cavity, crisp cold rim along the outer Gothic cowl edges
        h = max(0.0, min(1.0, (co.y - 1.35) / 0.58))
        cavity = 1.0 if (co.z < 0.08 or abs(co.x) > 0.085 or co.y > 1.82) else 0.18
        v = (0.042 + h * 0.115) * cavity
        return rgb(v * 0.78, v * 0.96, v * 1.26)

    # 1. PLEATED FLOOR-LENGTH MONASTIC ROBE + BELTED WAIST + HUMAN SHOULDERS (16 segs for crisp vertical wool drapery!)
    n_seg = 16
    body_levels = [
        # (y,    rx,    rz,    zoff,  fold,  cw)
        (0.00, 0.365, 0.295, -0.020, 0.088, 0.00),
        (0.34, 0.330, 0.265, -0.015, 0.078, 0.02),
        (0.68, 0.285, 0.230, -0.010, 0.068, 0.05),
        (0.90, 0.236, 0.188, -0.005, 0.042, 0.10),  # deep belted waist cinch
        (0.99, 0.252, 0.198, -0.005, 0.036, 0.14),  # waist rope upper tuck
        (1.18, 0.278, 0.210,  0.000, 0.048, 0.20),  # pleated chest
        (1.36, 0.318, 0.214, -0.002, 0.036, 0.26),  # broad human shoulders
        (1.45, 0.260, 0.188, -0.005, 0.024, 0.30),  # upper shoulder slope
        (1.52, 0.148, 0.140, -0.005, 0.012, 0.34),  # monastic collar / neck base
    ]
    rings = []
    body_cw = []
    for y, rx, rz, zoff, fold_amp, cw in body_levels:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            f = 1.0 + fold_amp * (0.65 * math.sin(a * 8.0 + y * 0.5) + 0.35 * math.cos(a * 12.0))
            ring.append((math.sin(a) * rx * f, y, zoff + math.cos(a) * rz * f))
        rings.append(ring)
        body_cw.append(cw)
    mb.add_loft(rings, close_u=True, cap_start=False, cap_end=True, color=rgb(0.07, 0.09, 0.12), mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=body_cw)

    # 1B. THICK TWISTED MONASTIC WAIST ROPE BELT (distinct protruding cord around waist + vertical hanging tie!)
    belt_rings = []
    belt_cw = [0.10, 0.12, 0.14]
    for bi, by in enumerate((0.895, 0.945, 0.995)):
        brx = 0.268 + (0.018 if bi == 1 else 0.0)
        brz = 0.216 + (0.018 if bi == 1 else 0.0)
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            twist = 1.0 + 0.025 * math.sin(a * 12.0 + bi * 1.4)
            ring.append((math.sin(a) * brx * twist, by, -0.004 + math.cos(a) * brz * twist))
        belt_rings.append(ring)
    mb.add_loft(belt_rings, close_u=True, cap_start=False, cap_end=False, color=rgb(0.036, 0.044, 0.055), mat_id=2, smooth=True, cloth_ring_weights=belt_cw)

    # 2. SCULPTED DRAPED MONASTIC SHOULDER CAPELET (seamless overlap into hood collar + rich vertical wool folds!)
    mantle_levels = [
        (1.06, 0.332, 0.232, -0.010, 0.110, 0.20),
        (1.20, 0.338, 0.228, -0.010, 0.092, 0.23),
        (1.35, 0.344, 0.214, -0.008, 0.065, 0.27),
        (1.46, 0.248, 0.184, -0.006, 0.034, 0.31),
        (1.56, 0.168, 0.158, -0.004, 0.016, 0.35),  # rises cleanly inside hood base -> ZERO neck gap!
    ]
    m_rings = []
    m_cw = []
    for y, rx, rz, zoff, fold_amp, cw in mantle_levels:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            sq = 1.0 + 0.14 * (sa * sa - ca * ca) if y >= 1.30 else 1.0
            v_drop = -0.105 * max(0.0, ca) if y < 1.24 else 0.0
            b_drop = -0.120 * max(0.0, -ca) if y < 1.24 else 0.0
            f = 1.0 + fold_amp * (0.64 * math.sin(a * 8.0) + 0.36 * math.cos(a * 6.0))
            ring.append((sa * rx * sq * f, y + v_drop + b_drop, zoff + ca * rz * f))
        m_rings.append(ring)
        m_cw.append(cw)
    mb.add_loft(m_rings, close_u=True, cap_start=False, cap_end=False, color=rgb(0.068, 0.088, 0.114), mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=m_cw)

    # 3. CRISP THIN-EDGED GOTHIC DRAPED HOOD (sharp Gothic ridge + lower draped skirt tucking seamlessly into capelet!)
    h_seg = 16
    # (z_top, z_bot, y_center, rx, ry_top, ry_bot, peak_add, cw, is_inner)
    hood_z_rings = [
        (-0.225, -0.175, 1.66, 0.036, 0.046, 0.048, 0.016, 0.36, False),
        (-0.155, -0.132, 1.67, 0.164, 0.180, 0.176, 0.048, 0.37, False),
        (-0.035, -0.022, 1.68, 0.184, 0.194, 0.196, 0.064, 0.39, False),
        ( 0.092,  0.074, 1.67, 0.174, 0.182, 0.186, 0.058, 0.41, False),
        ( 0.168,  0.130, 1.66, 0.156, 0.168, 0.168, 0.048, 0.42, False),
        ( 0.158,  0.122, 1.66, 0.144, 0.156, 0.156, 0.034, 0.42, True),
        ( 0.045,  0.038, 1.66, 0.134, 0.142, 0.138, 0.018, 0.40, True),
        (-0.095, -0.090, 1.66, 0.045, 0.055, 0.055, 0.006, 0.38, True),
    ]
    hood_rings = []
    hood_cw = []
    for zt, zb, yc, rx, ryt, ryb, pk, cw, is_in in hood_z_rings:
        ring = []
        for i in range(h_seg):
            a = (i / h_seg) * math.tau
            sa, ca = math.sin(a), math.cos(a)
            top_f = max(0.0, ca)
            apex = pk * (top_f ** 2.6)
            cheek_pinch = 1.0 - 0.10 * max(0.0, -ca) * (sa * sa)
            drape_fold = 1.0 + (0.055 * math.sin(a * 6.0) if not is_in else 0.0)
            arch_x = sa * rx * (1.0 - 0.22 * (top_f ** 1.5)) * cheek_pinch * drape_fold
            ry = ryt if ca >= 0 else ryb
            y = yc + ca * ry + apex
            z = zt * (0.5 + 0.5 * ca) + zb * (0.5 - 0.5 * ca)
            ring.append((arch_x, y, z))
        hood_rings.append(ring)
        hood_cw.append(cw)

    def hood_cavity_shade(co):
        radial = math.hypot(co.x, (co.y - 1.66) * 0.92)
        in_cavity = (co.z > -0.10 and co.z < 0.154 and radial < 0.146)
        if in_cavity:
            return rgb(0.001, 0.002, 0.003)
        h = max(0.0, min(1.0, (co.y - 1.46) / 0.48))
        k = 0.44 + 0.56 * h
        return rgb(0.088 * k, 0.110 * k, 0.140 * k)

    mb.add_loft(hood_rings, close_u=True, cap_start=True, cap_end=True, color=rgb(0.070, 0.092, 0.118), mat_id=2, smooth=True, shade_fn=hood_cavity_shade, cloth_ring_weights=hood_cw)

    # 4. SCULPTED GAUNT SCREAMING FACE (deep eye hollows, sharp nose bridge, gaunt cheekbones & open O-mouth at y=1.578!)
    head_levels = [
        (1.495, 0.048, 0.052,  0.000),  # sunken throat
        (1.530, 0.056, 0.076,  0.016),  # gaunt dropped screaming jaw
        (1.578, 0.068, 0.084,  0.014),  # OPEN SCREAMING MOUTH LEVEL (exact match to vLocal.y - 1.578!)
        (1.622, 0.078, 0.090,  0.012),  # upper lip & gaunt hollow cheeks
        (1.662, 0.088, 0.096,  0.010),  # prominent sharp cheekbones & hooked nose
        (1.694, 0.084, 0.090,  0.006),  # deeply sunken eye-socket band
        (1.724, 0.088, 0.094,  0.006),  # overhanging skeletal brow ridge
        (1.785, 0.064, 0.070, -0.014),  # cranium tucked far inside hood
    ]
    hd_rings = []
    hd_cw = [0.35, 0.36, 0.37, 0.38, 0.39, 0.40, 0.40, 0.41]
    for hy, hrx, hrz, hz0 in head_levels:
        ring = []
        for i in range(14):
            a = (i / 14.0) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            front_c = max(0.0, ca)
            cheek_c = abs(sa) * front_c
            nose = 0.028 * (front_c ** 7) if abs(hy - 1.662) < 0.022 else 0.0
            eye_pit = -0.022 * math.exp(-((abs(sa) - 0.38) ** 2) * 28.0) * (front_c ** 2) if abs(hy - 1.694) < 0.018 else 0.0
            cheek_hollow = -0.012 * math.exp(-((abs(sa) - 0.50) ** 2) * 22.0) * front_c if abs(hy - 1.622) < 0.020 else 0.0
            cheeks = 0.014 * cheek_c if abs(hy - 1.662) < 0.024 else 0.0
            brow = 0.018 * (front_c ** 3) if abs(hy - 1.724) < 0.022 else 0.0
            mouth_indent = -0.024 * (front_c ** 6) if abs(hy - 1.578) < 0.022 else 0.0
            ring.append((sa * hrx + math.copysign(cheeks, sa), hy, hz0 + ca * hrz + nose + brow + eye_pit + cheek_hollow + mouth_indent))
        hd_rings.append(ring)
    mb.add_loft(hd_rings, close_u=True, cap_start=True, cap_end=True, color=rgb(0.012, 0.015, 0.020), mat_id=3, smooth=True, cloth_ring_weights=hd_cw)

    # 5. WIDE DRAPED MONASTIC BELL-SLEEVES WITH DEEP UNDERSIDE WOOL FOLDS (10-seg flared monastic cuffs — ZERO stiff tubes!)
    for side in (-1, 1):
        arm_levels = [
            (side * 0.255, 1.35,  0.005, 0.092, 0.092, 0.86),  # seated inside shoulder mantle
            (side * 0.365, 1.24,  0.048, 0.098, 0.104, 0.94),  # upper sleeve reaching outward
            (side * 0.468, 1.12,  0.112, 0.112, 0.126, 1.00),  # draped forearm with heavy gravity sag
            (side * 0.555, 1.00,  0.185, 0.128, 0.148, 1.00),  # wide monastic bell-sleeve rim
            (side * 0.505, 1.04,  0.150, 0.070, 0.082, 1.00),  # recessed hollow dark inner cuff lip!
        ]
        arm_rings = []
        arm_cw = []
        for idx_a, (ax, ay, az, arx, arz, acw) in enumerate(arm_levels):
            ring = []
            for k in range(10):
                a = (k / 10.0) * math.tau
                ca, sa = math.cos(a), math.sin(a)
                fold = 1.0 + 0.065 * math.sin(a * 5.0 + idx_a * 0.8) if idx_a >= 1 else 1.0
                drop_y = -0.068 * (max(0.0, -sa) ** 1.4) if idx_a >= 2 else 0.0
                ring.append((ax + ca * arx * 0.82 * fold, ay + sa * arz * fold + drop_y, az + ca * arx * 0.58 * fold))
            arm_rings.append(ring)
            arm_cw.append(acw)
        mb.add_loft(arm_rings, close_u=True, cap_start=True, cap_end=True, color=rgb(0.068, 0.090, 0.120), mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=arm_cw)

    return mb.export_quantized(scale_inv=4000.0)


def build_cultist_far_lod():
    """
    Lean (~256 tris) sculpted Gothic hooded monk LOD for Tiers 3-5 — holds up even when flying right up
    to Tiers 3-5 in Free Fly! Features pleated monastic robe, draped shoulders, TRUE hollowed Gothic pointed
    hood with pitch-black recessed shadow cavity (ZERO alien thumb-heads!), recessed open mouth (y=1.578,
    mat_id=3), and flared draped monastic sleeves (aCloth=0.86..1.0).
    """
    mb = MeshBuilder("cultist_far_lod")

    def robe_shade(co):
        ang = math.atan2(co.x, co.z + 0.02)
        fold_ao = 0.64 + 0.36 * (0.5 + 0.5 * math.sin(ang * 6.0 + co.y * 0.5))
        h = max(0.0, min(1.0, co.y / 1.92))
        v = (0.044 + (h ** 1.35) * 0.140) * fold_ao
        return rgb(v * 0.80, v * 0.98, v * 1.22)

    # 1. Pleated monastic robe + belted waist + draped shoulder mantle (10 segs x 6 rings = 100 tris)
    n_seg = 10
    body_levels = [
        (0.00, 0.365, 0.295, -0.020, 0.075, 0.00),
        (0.58, 0.295, 0.238, -0.012, 0.062, 0.04),
        (0.92, 0.242, 0.194, -0.005, 0.040, 0.11),
        (1.20, 0.295, 0.215, -0.004, 0.052, 0.22),
        (1.38, 0.324, 0.206, -0.006, 0.036, 0.28),
        (1.52, 0.148, 0.140, -0.005, 0.012, 0.34),
    ]
    rings = []
    body_cw = []
    for y, rx, rz, zoff, fold_amp, cw in body_levels:
        ring = []
        for i in range(n_seg):
            a = (i / n_seg) * math.tau
            f = 1.0 + fold_amp * (0.65 * math.sin(a * 5.0 + y * 0.5) + 0.35 * math.cos(a * 10.0))
            ring.append((math.sin(a) * rx * f, y, zoff + math.cos(a) * rz * f))
        rings.append(ring)
        body_cw.append(cw)
    mb.add_loft(rings, close_u=True, cap_start=False, cap_end=True, color=rgb(0.07, 0.09, 0.12), mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=body_cw)

    # 2. TRUE HOLLOWED GOTHIC POINTED HOOD (8 segs x 5 z-rings = 80 tris -> crisp dark cowl cavity, ZERO solid thumb!)
    h_seg = 8
    hood_z_rings = [
        (-0.195, -0.155, 1.66, 0.055, 0.068, 0.065, 0.020, 0.36, False),
        (-0.045, -0.035, 1.68, 0.178, 0.188, 0.172, 0.058, 0.39, False),
        ( 0.156,  0.124, 1.66, 0.154, 0.166, 0.150, 0.042, 0.42, False),
        ( 0.146,  0.116, 1.66, 0.140, 0.152, 0.136, 0.030, 0.42, True),
        (-0.075, -0.070, 1.66, 0.052, 0.062, 0.060, 0.008, 0.38, True),
    ]
    hood_rings = []
    hood_cw = []
    for zt, zb, yc, rx, ryt, ryb, pk, cw, is_in in hood_z_rings:
        ring = []
        for i in range(h_seg):
            a = (i / h_seg) * math.tau
            sa, ca = math.sin(a), math.cos(a)
            top_f = max(0.0, ca)
            apex = pk * (top_f ** 2.4)
            arch_x = sa * rx * (1.0 - 0.22 * (top_f ** 1.5))
            ry = ryt if ca >= 0 else ryb
            y = yc + ca * ry + apex
            z = zt * (0.5 + 0.5 * ca) + zb * (0.5 - 0.5 * ca)
            ring.append((arch_x, y, z))
        hood_rings.append(ring)
        hood_cw.append(cw)

    def hood_cavity_shade(co):
        radial = math.hypot(co.x, (co.y - 1.66) * 0.92)
        if co.z > -0.085 and co.z < 0.148 and radial < 0.142:
            return rgb(0.002, 0.003, 0.005)
        h = max(0.0, min(1.0, (co.y - 1.48) / 0.46))
        k = 0.46 + 0.54 * h
        return rgb(0.090 * k, 0.114 * k, 0.146 * k)

    mb.add_loft(hood_rings, close_u=True, cap_start=True, cap_end=True, color=rgb(0.072, 0.094, 0.122), mat_id=2, smooth=True, shade_fn=hood_cavity_shade, cloth_ring_weights=hood_cw)

    # 3. Recessed shadowed gaunt face inside the Gothic cowl (6 segs x 3 rings = 24 tris, mouth at y=1.578, z=0.084!)
    head_levels = [
        (1.525, 0.056, 0.068, 0.012),
        (1.578, 0.072, 0.084, 0.012),
        (1.685, 0.082, 0.086, 0.004),
    ]
    hd_rings = []
    hd_cw = [0.36, 0.38, 0.40]
    for hy, hrx, hrz, hz0 in head_levels:
        ring = []
        for i in range(6):
            a = (i / 6.0) * math.tau
            ring.append((math.sin(a) * hrx, hy, hz0 + math.cos(a) * hrz))
        hd_rings.append(ring)
    mb.add_loft(hd_rings, close_u=True, cap_start=True, cap_end=True, color=rgb(0.014, 0.018, 0.024), mat_id=3, smooth=True, cloth_ring_weights=hd_cw)

    # 4. Flared draped monastic sleeves (6 segs x 3 rings x 2 sides = 60 tris)
    for side in (-1, 1):
        arm_levels = [
            (side * 0.255, 1.35, 0.005, 0.088, 0.088, 0.86),
            (side * 0.395, 1.18, 0.072, 0.104, 0.114, 0.96),
            (side * 0.515, 1.00, 0.155, 0.118, 0.136, 1.00),
        ]
        arm_rings = []
        arm_cw = []
        for idx_a, (ax, ay, az, arx, arz, acw) in enumerate(arm_levels):
            ring = []
            for k in range(6):
                a = (k / 6.0) * math.tau
                ca, sa = math.cos(a), math.sin(a)
                drop_y = -0.055 * (max(0.0, -sa) ** 1.3) if idx_a >= 1 else 0.0
                ring.append((ax + ca * arx * 0.82, ay + sa * arz + drop_y, az + ca * arx * 0.58))
            arm_rings.append(ring)
            arm_cw.append(acw)
        mb.add_loft(arm_rings, close_u=True, cap_start=True, cap_end=True, color=rgb(0.068, 0.090, 0.120), mat_id=2, smooth=True, shade_fn=robe_shade, cloth_ring_weights=arm_cw)

    return mb.export_quantized(scale_inv=4000.0)


def build_sorcerer_spirit():
    """
    Crisp, proportional bare anatomical ethereal humanoid spirit for Act IV-A Ascension (~1,020 tris, 1 draw call!).
    Sculpted with realistic human proportions (NO elongated neck or coat lapels!): sculpted chest/pectorals,
    lean waist dissolving smoothly into wispy tail below hips, natural human head tilted gently upward in ecstasy,
    and slender arms flung wide open with radiant outstretched palms & splayed fingers!
    """
    mb = MeshBuilder("sorcerer_spirit")
    sp_col = rgb(0.55, 0.88, 1.0)

    # 1. Proportional arched bare anatomical torso + neck + sculpted head (realistic 1.82m human proportions!)
    torso_levels = [
        (0.60, 0.038, 0.034, -0.015),  # wispy tapering spirit tail below hips (dissolved by shader!)
        (0.78, 0.105, 0.082, -0.010),  # dissolving lower pelvis
        (0.96, 0.148, 0.108,  0.008),  # slender hips
        (1.12, 0.132, 0.098,  0.028),  # lean sculpted waist (arching gently forward)
        (1.27, 0.165, 0.116,  0.044),  # lower ribcage / sternum
        (1.42, 0.212, 0.126,  0.040),  # broad sculpted bare chest / pectorals
        (1.51, 0.220, 0.108,  0.018),  # clavicles / shoulder line
        (1.58, 0.072, 0.070,  0.002),  # neck base
        (1.64, 0.062, 0.064, -0.010),  # short proportional human neck
        (1.69, 0.076, 0.088, -0.006),  # sculpted chin / jaw tilted gently up
        (1.76, 0.092, 0.104, -0.014),  # cheekbones, nose & open face
        (1.83, 0.094, 0.102, -0.024),  # brow / forehead
        (1.89, 0.066, 0.078, -0.036),  # natural rounded human skull crown (NOT elongated!)
    ]
    n_t = 16
    t_rings = []
    for y, rx, rz, z0 in torso_levels:
        ring = []
        for i in range(n_t):
            a = (i / n_t) * math.tau
            sa, ca = math.sin(a), math.cos(a)
            chest_def = 1.0 + (0.06 * (sa * sa) - 0.04 * max(0.0, ca) * (1.0 - sa * sa)) if (1.27 <= y <= 1.48) else 1.0
            nose = 0.018 * (max(0.0, ca) ** 5) if abs(y - 1.76) < 0.025 else 0.0
            ring.append((sa * rx * chest_def, y, z0 + ca * rz + nose))
        t_rings.append(ring)
    mb.add_loft(t_rings, close_u=True, cap_start=True, cap_end=True, color=sp_col, mat_id=2, smooth=True)

    # 2. Slender bare anatomical arms flung wide outward in ecstatic surrender + splayed fingers!
    for side in (-1, 1):
        arm_path = [
            (side * 0.175, 1.490,  0.018, 0.062, 0.058),  # embedded cleanly inside sculpted deltoid
            (side * 0.265, 1.475,  0.014, 0.056, 0.052),  # deltoid cap
            (side * 0.425, 1.425,  0.028, 0.046, 0.044),  # lean bicep
            (side * 0.575, 1.380,  0.055, 0.041, 0.039),  # graceful slight elbow dip
            (side * 0.725, 1.365,  0.095, 0.037, 0.034),  # slender forearm
            (side * 0.855, 1.362,  0.135, 0.028, 0.022),  # wrist
            (side * 0.935, 1.360,  0.160, 0.040, 0.017),  # open palm
            (side * 0.995, 1.358,  0.178, 0.034, 0.011),  # knuckles
        ]
        a_rings = []
        for ax, ay, az, r1, r2 in arm_path:
            ring = []
            for k in range(10):
                a = (k / 10.0) * math.tau
                ring.append((ax, ay + math.cos(a) * r1, az + math.sin(a) * r2))
            a_rings.append(ring)
        mb.add_loft(a_rings, close_u=True, cap_start=True, cap_end=True, color=sp_col, mat_id=2, smooth=True)

        finger_specs = [
            (-0.48,  0.042, 0.065),
            (-0.18,  0.020, 0.084),
            ( 0.02,  0.002, 0.092),
            ( 0.22, -0.016, 0.082),
            ( 0.42, -0.034, 0.068),
        ]
        for spread, y_off, flen in finger_specs:
            f_rings = []
            base_x = side * 0.975
            base_y = 1.358 + y_off
            base_z = 0.172 + spread * 0.042
            dx = side * math.cos(spread * 0.55)
            dy = math.sin(-spread * 0.48) + 0.08
            dz = 0.28 + spread * 0.18
            dl = math.hypot(dx, dy, dz)
            dx /= dl; dy /= dl; dz /= dl
            for t_f, rf in ((0.0, 0.009), (0.55, 0.007), (1.0, 0.0032)):
                fx = base_x + dx * flen * t_f
                fy = base_y + dy * flen * t_f
                fz = base_z + dz * flen * t_f
                f_rings.append([(fx, fy + math.cos(k * math.tau / 5) * rf, fz + math.sin(k * math.tau / 5) * rf) for k in range(5)])
            mb.add_loft(f_rings, close_u=True, cap_start=True, cap_end=True, color=sp_col, mat_id=2, smooth=True)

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
        # Monumental 5-step horizontal carved basalt amphitheater seating per tier (25 crisp stone steps total — ZERO sloped ramp!)
        r_deck0 = r_in + 0.75
        n_steps = 5
        step_dr = (r_out - r_deck0) / n_steps
        step_dy = 2.8 / n_steps
        profile = [
            (r_in,    yf - 4.8),
            (r_in,    yf + ph),
            (r_deck0, yf + ph),
            (r_deck0, yf),
        ]
        for st in range(n_steps):
            r_a = r_deck0 + st * step_dr
            r_b = r_deck0 + (st + 1) * step_dr
            y_s = yf + st * step_dy
            if st > 0:
                profile.append((r_a, y_s))
            profile.append((r_b, y_s))
        profile.append((r_out, yf + 2.8))
        profile.append((r_out, yf - 4.8))
        rings = []
        for s in range(arc_segs + 1):
            a = ang_min + (s / arc_segs) * (ang_max - ang_min)
            sa, ca = math.sin(a), math.cos(a)
            ring = []
            for p_idx, (rr, yy) in enumerate(profile):
                wx = sa * rr
                wz = 4.0 + ca * rr
                j = 0.0
                if 1 <= p_idx <= len(profile) - 2 and 0 < s < arc_segs:
                    nv = noise.noise_vector(Vector((wx * 0.28, yy * 0.55, wz * 0.28)))
                    wx += nv.x * 0.045
                    wz += nv.z * 0.045
                    j = nv.y * 0.022
                ring.append((wx, yy + j, wz))
            rings.append(ring)

        def tier_shade(co):
            r_cur = math.hypot(co.x, co.z - 4.0)
            step_phase = ((r_cur - r_deck0) / max(0.01, step_dr)) % 1.0
            crevice_ao = 0.62 + 0.38 * min(1.0, step_phase * 2.4)
            parapet_ao = 0.58 if (r_cur < r_deck0 + 0.35 and co.y < yf + 0.45) else 1.0
            k = (0.58 + 0.14 * (t_idx / 4.0)) * crevice_ao * parapet_ao
            return rgb(tier_col[0] * k, tier_col[1] * k, tier_col[2] * k)

        mb.add_loft(rings, close_u=True, cap_start=True, cap_end=True, color=tier_col, mat_id=1, smooth=False, shade_fn=tier_shade)

        # Chiseled battered dark-basalt Gothic gallery piers integrated cleanly with the parapet (ZERO bright grey fence posts!)
        for k in range(13):
            a = ang_min + ((k + 0.5) / 13.0) * (ang_max - ang_min)
            sa, ca = math.sin(a), math.cos(a)
            bx = sa * (r_in + 0.34)
            bz = 4.0 + ca * (r_in + 0.34)
            mb.add_chipped_block(
                size=(1.12, 5.0, 1.48),
                pos=(bx, yf - 1.15, bz),
                rot=(0.0, a, 0.0),
                color=obs_dark, mat_id=1, bevel=0.09, jitter=0.055, disp_scale=0.55
            )

        # Sculpted individual chipped basalt coping stones along Tier 2 hero close-up parapet (Shot II-B!)
        if t_idx == 1:
            p_rng = random.Random(2026)
            n_blocks = 26
            a_start = math.radians(-10.0)
            a_end = math.radians(66.0)
            for bi in range(n_blocks):
                u_b = (bi + 0.5) / n_blocks
                ab = a_start + u_b * (a_end - a_start)
                sab, cab = math.sin(ab), math.cos(ab)
                r_cop = r_in + 0.36
                cx = sab * r_cop
                cz = 4.0 + cab * r_cop
                # Continuous tightly-fitted chipped monolithic basalt coping stones (bw=1.78 eliminates gaps -> authentic continuous masonry!)
                bw = 1.78 + p_rng.uniform(-0.02, 0.03)
                bh = 0.34 + p_rng.uniform(-0.020, 0.024)
                bd = 0.98 + p_rng.uniform(-0.03, 0.04)
                mb.add_chipped_coping_stone(
                    size=(bw, bh, bd),
                    pos=(cx, yf + ph - bh * 0.24 + p_rng.uniform(-0.014, 0.014), cz),
                    rot=(p_rng.uniform(-0.014, 0.014), ab, p_rng.uniform(-0.012, 0.012)),
                    color=tier_col, mat_id=1, seed=4000 + bi
                )
                # Tightly fitted lower recessed carved basalt masonry courses underneath (zero gaps!)
                for row_k in range(2):
                    ab_off = ab + (0.016 if row_k == 1 else 0.0)
                    r_wall = r_in - 0.04
                    mb.add_chipped_block(
                        size=(1.76, 0.56, 0.38),
                        pos=(math.sin(ab_off) * r_wall, yf + ph - 0.64 - row_k * 0.57, 4.0 + math.cos(ab_off) * r_wall),
                        rot=(0.0, ab_off, 0.0),
                        color=obs_dark, mat_id=1, bevel=0.03, jitter=0.022, disp_scale=1.1
                    )

    # 2B. ORGANIC JAGGED VOLCANIC CAVERN CLIFF CRAGS BEHIND/FLANKING THRONE (NO blocky flat-topped cubes from above!)
    # Sculpted craggy basalt spires & cliff ridges pushed cleanly outside the swirling chasm fog ring (r = 24..34m)!
    cav_rng = random.Random(888)
    # Jagged outer chasm crag formations flanking/behind the throne (strictly outside r=22m so 360° chasm vortex fog reads cleanly!)
    wall_degs = list(range(108, 254, 13))
    for wi, deg in enumerate(wall_degs):
        a = math.radians(deg)
        sa, ca = math.sin(a), math.cos(a)
        r_wall = 27.0 + cav_rng.uniform(-2.0, 4.5)
        wx = sa * r_wall
        wz = -1.5 + ca * r_wall
        wh = cav_rng.uniform(26.0, 44.0)
        # Organic craggy volcanic rock ridge spire (tapered, jagged, ZERO flat cube roof!)
        mb.add_cone(
            r1=cav_rng.uniform(4.8, 7.6), r2=cav_rng.uniform(1.0, 2.4), depth=wh, segs=7,
            pos=(wx, -10.0 + wh * 0.45, wz),
            rot=(cav_rng.uniform(-0.10, 0.10), a + cav_rng.uniform(-0.4, 0.4), cav_rng.uniform(-0.10, 0.10)),
            color=obs_dark, mat_id=1, smooth=False, displace=1.8, disp_scale=0.12
        )
        # Low rugged fractured cliff skirt rising out of the outer chasm mist (tapered jagged ridge, no box roofs!)
        r_low = 21.5 + cav_rng.uniform(-1.2, 2.2)
        lh = cav_rng.uniform(9.0, 15.0)
        mb.add_cone(
            r1=cav_rng.uniform(3.4, 5.2), r2=cav_rng.uniform(0.9, 1.8), depth=lh, segs=6,
            pos=(sa * r_low, -8.5 + lh * 0.42, -1.5 + ca * r_low),
            rot=(cav_rng.uniform(-0.14, 0.14), a, cav_rng.uniform(-0.14, 0.14)),
            color=obs_dark, mat_id=1, smooth=False, displace=1.1, disp_scale=0.18
        )

    # 3. TWELVE SOARING 50m GOTHIC-MONOLITHIC FLUTED BASALT VAULT RIBS arcing smoothly up into the parted starry rift!
    for i in range(12):
        ang = (i / 12.0) * math.tau + math.radians(15)
        mb.add_cathedral_rib_arch(
            r_foot=69.5, ang=ang, peak_r=16.5, peak_y=48.5, foot_y=-18.0,
            width=3.2, depth=4.6, color=obs_dark, mat_id=1
        )

    # 4. SIX MONUMENTAL 18m ANCIENT HOODED COLOSSUS STATUES on jagged carved volcanic monolith pedestals (ZERO 90s box plinths!)
    statue_angles = [-128, -96, -64, 64, 96, 128]
    for deg in statue_angles:
        a = math.radians(deg)
        rr = 70.0
        sx = math.sin(a) * rr
        sz = 4.0 + math.cos(a) * rr
        yaw = math.atan2(-sx, -sz)
        mb.add_cone(r1=4.8, r2=3.1, depth=34.0, segs=8, pos=(sx, 0.0, sz), rot=(0, yaw, 0), color=obs_dark, mat_id=1, smooth=True, displace=0.75, disp_scale=0.09)
        mb.add_cone(r1=3.2, r2=1.4, depth=15.0, segs=8, pos=(sx, 23.0, sz), rot=(0, yaw, 0), color=stat_col, mat_id=1, smooth=True, displace=0.38, disp_scale=0.16)
        mb.add_cone(r1=1.9, r2=0.28, depth=5.5, segs=8, pos=(sx, 32.2, sz), rot=(0.18, yaw, 0), color=stat_col, mat_id=1, smooth=True, displace=0.22, disp_scale=0.24)

    # 5. ENCLOSED 360° STRATIFIED VOLCANIC CATHEDRAL-CAVERN DOME WITH PARTED ROOF OCULUS (smoothly sculpted rock strata — ZERO flat PS1 triangles!)
    dome_segs = 48
    dome_rows = 18
    dome_rings = []
    for r in range(dome_rows + 1):
        v = r / dome_rows
        if v < 0.45:
            u = v / 0.45
            y = -22.0 + u * 44.0
            rad_x = 76.0 - u * 2.0
            rad_z = 76.0 - u * 2.0
        else:
            u = (v - 0.45) / 0.55
            arch = math.sin(u * math.pi * 0.5)
            y = 22.0 + arch * 27.5
            rad_x = 74.0 * (1.0 - (u ** 1.25) * 0.78)
            rad_z = 74.0 * (1.0 - (u ** 1.25) * 0.64)

        strata = math.sin(y * 0.38) * 1.15 + math.cos(y * 0.82) * 0.45
        ring = []
        for i in range(dome_segs):
            a = -(i / dome_segs) * math.tau
            sa, ca = math.sin(a), math.cos(a)
            bx = sa * (rad_x + strata)
            bz = 4.0 + ca * (rad_z + strata)
            by = y
            nv = noise.noise_vector(Vector((bx * 0.048, by * 0.068, bz * 0.048)))
            nv2 = noise.noise_vector(Vector((bx * 0.12 + 5.1, by * 0.14, bz * 0.12)))
            disp = 2.6 + (1.6 if r == dome_rows else 0.0)
            bx += nv.x * disp + nv2.x * 0.75
            by += nv.y * (disp * 0.65) + nv2.y * 0.40
            bz += nv.z * disp + nv2.z * 0.75
            ring.append((bx, by, bz))
        dome_rings.append(ring)

    def dome_shade(co):
        h = max(0.0, min(1.0, (co.y + 18.0) / 84.0))
        strata_ao = 0.78 + 0.22 * math.sin(co.y * 0.42)
        k = (0.48 + (h ** 1.65) * 0.68) * strata_ao
        return rgb(obs_dark[0] * k, obs_dark[1] * k, obs_dark[2] * k)

    mb.add_loft(dome_rings, close_u=True, cap_start=False, cap_end=False, color=obs_dark, mat_id=1, smooth=True, shade_fn=dome_shade)

    # Sculpted weathered volcanic basalt rim arches framing the parted starry oculus
    for side in (-1, 1):
        rim_rings = []
        for s in range(23):
            u = (s / 22.0) * 2.0 - 1.0
            rz_pos = 4.0 + u * 26.5
            rx_pos = side * (16.2 + (u * u) * 14.0)
            ry_pos = 49.2 - (u * u) * 6.5
            w, h_rim = 3.2, 4.0
            pts = [
                (rx_pos - side * w * 0.45, ry_pos - h_rim * 0.48, rz_pos),
                (rx_pos + side * w * 0.35, ry_pos - h_rim * 0.56, rz_pos),
                (rx_pos + side * w * 0.82, ry_pos - h_rim * 0.15, rz_pos),
                (rx_pos + side * w * 0.76, ry_pos + h_rim * 0.52, rz_pos),
                (rx_pos - side * w * 0.20, ry_pos + h_rim * 0.56, rz_pos),
                (rx_pos - side * w * 0.55, ry_pos + h_rim * 0.12, rz_pos),
            ]
            ring = []
            for px, py, pz in pts:
                nv = noise.noise_vector(Vector((px * 0.12, py * 0.12, pz * 0.12)))
                ring.append((px + nv.x * 0.45, py + nv.y * 0.35, pz + nv.z * 0.45))
            rim_rings.append(ring)
        mb.add_loft(rim_rings, close_u=True, cap_start=True, cap_end=True, color=obs_dark, mat_id=1, smooth=True)

    # 6. Rugged inner volcanic rock buttress cliff ribs around cavern perimeter (r=72m, smooth volcanic strata)
    rng = random.Random(314)
    for i in range(20):
        a = (i / 20.0) * math.tau + 0.08
        rr = 73.0 + rng.uniform(-1.5, 2.5)
        x = math.sin(a) * rr
        z = 4.0 + math.cos(a) * rr
        h = rng.uniform(54.0, 68.0)
        mb.add_cone(
            r1=rng.uniform(7.2, 11.5), r2=rng.uniform(3.0, 5.8), depth=h, segs=8,
            pos=(x, -18.0 + h * 0.5, z),
            rot=(rng.uniform(-0.08, 0.08), a, rng.uniform(-0.08, 0.08)),
            color=obs_dark, mat_id=1, smooth=True, displace=2.4, disp_scale=0.055
        )

    return mb.export_quantized(scale_inv=260.0)


def main():
    reset_scene()
    builders = {
        "throne_spire":     build_throne_spire,
        "sorcerer_body":    build_sorcerer_body,
        "sorcerer_boot":    build_sorcerer_boot,
        "sorcerer_shin":    build_sorcerer_shin,
        "sorcerer_head":    build_sorcerer_head,
        "sorcerer_upper":   build_sorcerer_upper_arm,
        "sorcerer_forearm": build_sorcerer_forearm,
        "sorcerer_hand_l":  lambda: build_sorcerer_hand(-1),
        "sorcerer_hand_r":  lambda: build_sorcerer_hand(1),
        "sorcerer_spirit":  build_sorcerer_spirit,
        "cultist_lod":      build_cultist_lod,
        "cultist_far_lod":  build_cultist_far_lod,
        "stadium_arena":    build_stadium_arena,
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
