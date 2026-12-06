#!/usr/bin/env python3
"""
Blender 5.2.3 LTS headless asset builder for FX Lab #37 (sfxgen v12).
Sculpts 3 rich 3D acoustic rooms (Small Foley Studio, Grand Concert Hall, Bioluminescent Stone Cave)
and 8 tactile 3D hero props (Gem, Spring Cube, Plasma Cannon, Bomb, Crate, Energy Core, Keycap, Katana),
then exports compact gzipped quantized vertex/index buffers to docs/effects/sfxgen/foley-meshes.js.

Run:
  blender --background --python tools/build-foley-meshes.py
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

OUT_PATH = "/Users/gtanczyk/src/fx-lab/docs/effects/sfxgen/foley-meshes.js"

# Material IDs interpreted by the WebGL2 room & prop shader:
# 0: matte stone / plaster / rock
# 1: satin warm oak wood / acoustic baffles
# 2: dark acoustic foam / velvet / hilt wrap
# 3: polished reflective marble / cave water / window glass
# 4: brushed chrome / brass / titanium metal
# 5: warm emissive (studio ON-AIR, softbox, fuse ember, stained glass)
# 6: accent emissive (cave crystals, plasma coils, energy core, LED)
# 7: hero painted / stylized prop body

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

    def add_box(self, size=(1, 1, 1), pos=(0, 0, 0), rot=(0, 0, 0), color=(0.5, 0.5, 0.5), mat_id=0, bevel=0.0, smooth=False, shade_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=mat)
        verts = res["verts"]
        if bevel > 0.0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
        new_faces = [f for f in self.bm.faces if f not in before]
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)

    def add_cone(self, r1=0.5, r2=0.0, depth=1.0, segs=12, pos=(0, 0, 0), rot=(0, 0, 0), color=(0.5, 0.5, 0.5), mat_id=0, smooth=True, cap_ends=True, shade_fn=None, noise_amp=0.0, noise_scale=1.5):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
        res = bmesh.ops.create_cone(self.bm, cap_ends=cap_ends, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth, matrix=mat)
        if noise_amp > 0.0:
            for v in res["verts"]:
                n = noise.noise(v.co * noise_scale)
                v.co += Vector((n * noise_amp, noise.noise(v.co * noise_scale + Vector((5.1, 2.3, 1.7))) * noise_amp * 0.5, noise.noise(v.co * noise_scale + Vector((1.2, 8.4, 3.3))) * noise_amp))
        new_faces = [f for f in self.bm.faces if f not in before]
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)

    def add_sphere(self, radius=0.5, u_segs=20, v_segs=14, pos=(0, 0, 0), scale=(1, 1, 1), color=(0.5, 0.5, 0.5), mat_id=0, smooth=True, shade_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.create_uvsphere(self.bm, u_segments=u_segs, v_segments=v_segs, radius=radius, matrix=mat)
        new_faces = [f for f in self.bm.faces if f not in before]
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)

    def add_icosphere(self, radius=0.5, subdiv=2, pos=(0, 0, 0), scale=(1, 1, 1), color=(0.5, 0.5, 0.5), mat_id=0, smooth=False, noise_amp=0.0, noise_scale=1.0, shade_fn=None):
        before = set(self.bm.faces)
        mat = Matrix.Translation(Vector(pos)) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        res = bmesh.ops.create_icosphere(self.bm, subdivisions=subdiv, radius=radius, matrix=mat)
        if noise_amp > 0.0:
            for v in res["verts"]:
                d = (v.co - Vector(pos))
                if d.length > 1e-4:
                    n = noise.noise(v.co * noise_scale) + 0.45 * noise.noise(v.co * noise_scale * 2.2 + Vector((3.1, 7.2, 1.9)))
                    v.co += d.normalized() * (n * noise_amp)
        new_faces = [f for f in self.bm.faces if f not in before]
        self._paint_faces(new_faces, color, mat_id, smooth=smooth, shade_fn=shade_fn)

    def add_tube_along_points(self, pts, radius=0.05, segs=10, color=(0.5, 0.5, 0.5), mat_id=0, smooth=True, closed=False, radius_fn=None):
        """Sweeps a clean circular cross-section along 3D points."""
        before = set(self.bm.faces)
        rings = []
        n = len(pts)
        for i, p in enumerate(pts):
            p = Vector(p)
            if closed:
                t = (Vector(pts[(i + 1) % n]) - Vector(pts[(i - 1) % n])).normalized()
            elif i == 0:
                t = (Vector(pts[1]) - p).normalized()
            elif i == n - 1:
                t = (p - Vector(pts[-2])).normalized()
            else:
                t = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
            up = Vector((0, 1, 0)) if abs(t.y) < 0.92 else Vector((1, 0, 0))
            side = t.cross(up).normalized()
            bino = side.cross(t).normalized()
            r = radius_fn(i / max(1, n - 1)) if radius_fn else radius
            ring = []
            for s in range(segs):
                a = (s / segs) * math.tau
                v = self.bm.verts.new(p + (side * math.cos(a) + bino * math.sin(a)) * r)
                ring.append(v)
            rings.append(ring)

        count = n if closed else n - 1
        for i in range(count):
            r0 = rings[i]
            r1 = rings[(i + 1) % n]
            for s in range(segs):
                sn = (s + 1) % segs
                try:
                    self.bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                except ValueError:
                    pass
        if not closed and len(rings) >= 2:
            try:
                self.bm.faces.new(list(reversed(rings[0])))
                self.bm.faces.new(rings[-1])
            except ValueError:
                pass
        new_faces = [f for f in self.bm.faces if f not in before]
        self._paint_faces(new_faces, color, mat_id, smooth=smooth)

    def add_terrain_grid(self, nx=18, nz=18, w=26.0, d=24.0, z_center=-4.5, height_fn=None, color_fn=None, mat_id=8, smooth=False):
        before = set(self.bm.faces)
        grid = []
        for iz in range(nz + 1):
            row = []
            tz = iz / nz
            z = z_center + (tz - 0.5) * d
            for ix in range(nx + 1):
                tx = ix / nx
                x = (tx - 0.5) * w
                y = height_fn(x, z) if height_fn else -1.65
                row.append(self.bm.verts.new((x, y, z)))
            grid.append(row)
        for iz in range(nz):
            for ix in range(nx):
                v00, v10 = grid[iz][ix], grid[iz][ix + 1]
                v11, v01 = grid[iz + 1][ix + 1], grid[iz + 1][ix]
                try:
                    self.bm.faces.new((v00, v01, v11, v10))
                except ValueError:
                    pass
        new_faces = [f for f in self.bm.faces if f not in before]
        self._paint_faces(new_faces, (0.3, 0.5, 0.2), mat_id, smooth=smooth, shade_fn=color_fn)

    def add_arch(self, cx, z, span_x, spring_y, radius_y, thick=0.22, depth=0.32, segs=12, color=(0.75, 0.72, 0.66), mat_id=0):
        pts = []
        for i in range(segs + 1):
            a = math.pi * (1.0 - i / segs)
            pts.append((cx + math.cos(a) * (span_x * 0.5), spring_y + math.sin(a) * radius_y, z))
        self.add_tube_along_points(pts, radius=thick * 0.5, segs=8, color=color, mat_id=mat_id, smooth=False)

    def export_data(self):
        # Convert to triangulated Blender mesh to compute exact split smooth/flat normals!
        bmesh.ops.triangulate(self.bm, faces=self.bm.faces[:])
        self.bm.normal_update()

        positions = []
        normals = []
        colors = []
        mats = []

        # Emit unindexed or tightly deduplicated vertices per triangle loop (clean flat/smooth split normals)
        vert_map = {}
        indices = []

        for f in self.bm.faces:
            mat_id = f[self.mat_layer]
            fn = f.normal
            for l in f.loops:
                v = l.vert
                n = v.normal if f.smooth else fn
                c = l[self.col_layer]
                # Quantize keys for deduplication
                px = int(round(v.co.x * 1000))
                py = int(round(v.co.y * 1000))
                pz = int(round(v.co.z * 1000))
                nx = max(-127, min(127, int(round(n.x * 127))))
                ny = max(-127, min(127, int(round(n.y * 127))))
                nz = max(-127, min(127, int(round(n.z * 127))))
                cr = max(0, min(255, int(round(c[0] * 255))))
                cg = max(0, min(255, int(round(c[1] * 255))))
                cb = max(0, min(255, int(round(c[2] * 255))))
                key = (px, py, pz, nx, ny, nz, cr, cg, cb, mat_id)
                idx = vert_map.get(key)
                if idx is None:
                    idx = len(positions) // 3
                    vert_map[key] = idx
                    positions.extend((px, py, pz))
                    normals.extend((nx, ny, nz))
                    colors.extend((cr, cg, cb))
                    mats.append(mat_id)
                indices.append(idx)

        self.bm.free()

        # Pack into tight binary stream:
        # header: uint32 vCount, uint32 iCount
        # pos: int16[vCount*3] (scale 1/1000)
        # norm: int8[vCount*3] (scale 1/127)
        # col: uint8[vCount*3]
        # mat: uint8[vCount]
        # idx: uint16[iCount]
        vc = len(mats)
        ic = len(indices)
        assert vc < 65535, f"{self.name} exceeded 65k verts ({vc})"
        buf = bytearray()
        buf += struct.pack("<II", vc, ic)
        buf += struct.pack(f"<{len(positions)}h", *positions)
        buf += struct.pack(f"<{len(normals)}b", *normals)
        buf += struct.pack(f"<{len(colors)}B", *colors)
        buf += struct.pack(f"<{len(mats)}B", *mats)
        buf += struct.pack(f"<{ic}H", *indices)
        return bytes(buf), vc, ic // 3


# ==============================================================================
# 1. THREE 3D ACOUSTIC ROOMS (Small Foley Studio / Grand Concert Hall / Cave)
# ==============================================================================

def build_room_studio():
    """Cozy Warm Foley Recording Studio: oak acoustic slats, pyramid foam diffusers,
    hardwood floor + rug, control window, overhead softbox, ON-AIR lamp, condenser mic on boom."""
    mb = MeshBuilder("room_studio")
    FLOOR_Y = -1.65
    CEIL_Y = 2.65
    W = 8.4
    D = 9.0
    BACK_Z = -4.2

    # Warm hardwood studio floor
    mb.add_box((W + 0.6, 0.16, D + 2.0), (0, FLOOR_Y - 0.08, -0.4), color=rgb(0.30, 0.20, 0.13), mat_id=1)
    # Dark woven acoustic studio rug in center
    mb.add_box((4.4, 0.03, 4.0), (0, FLOOR_Y + 0.015, -1.1), color=rgb(0.14, 0.13, 0.19), mat_id=2, bevel=0.012)
    mb.add_box((4.0, 0.035, 3.6), (0, FLOOR_Y + 0.018, -1.1), color=rgb(0.18, 0.15, 0.23), mat_id=2)

    # Dark acoustic felt back wall + side walls + ceiling
    mb.add_box((W + 0.4, CEIL_Y - FLOOR_Y + 0.4, 0.25), (0, (FLOOR_Y + CEIL_Y) * 0.5, BACK_Z - 0.18), color=rgb(0.08, 0.08, 0.12), mat_id=2)
    mb.add_box((0.25, CEIL_Y - FLOOR_Y + 0.4, D + 2.0), (-W * 0.5 - 0.12, (FLOOR_Y + CEIL_Y) * 0.5, -0.4), color=rgb(0.11, 0.10, 0.15), mat_id=0)
    mb.add_box((0.25, CEIL_Y - FLOOR_Y + 0.4, D + 2.0), (W * 0.5 + 0.12, (FLOOR_Y + CEIL_Y) * 0.5, -0.4), color=rgb(0.11, 0.10, 0.15), mat_id=0)
    mb.add_box((W + 0.6, 0.2, D + 2.0), (0, CEIL_Y + 0.1, -0.4), color=rgb(0.09, 0.09, 0.13), mat_id=0)

    # Signature vertical warm oak acoustic slats across the back wall!
    num_slats = 25
    for i in range(num_slats):
        sx = -3.65 + (i / (num_slats - 1)) * 7.3
        tint = 0.04 * math.sin(i * 1.7)
        mb.add_box((0.14, CEIL_Y - FLOOR_Y - 0.26, 0.12), (sx, (FLOOR_Y + CEIL_Y) * 0.5, BACK_Z + 0.02),
                   color=rgb(0.46 + tint, 0.30 + tint * 0.7, 0.17 + tint * 0.4), mat_id=1, bevel=0.015)

    # Oak baseboard & ceiling crown molding
    mb.add_box((W, 0.18, 0.16), (0, FLOOR_Y + 0.09, BACK_Z + 0.06), color=rgb(0.32, 0.21, 0.12), mat_id=1)
    mb.add_box((W, 0.14, 0.22), (0, CEIL_Y - 0.07, BACK_Z + 0.08), color=rgb(0.28, 0.18, 0.11), mat_id=1)

    # Warm LED indirect cove light along top of oak slats
    mb.add_box((6.8, 0.06, 0.08), (0, CEIL_Y - 0.16, BACK_Z + 0.14), color=rgb(1.0, 0.80, 0.48), mat_id=5)

    # Iconic Red "ON AIR" illuminated studio box mounted above center!
    mb.add_box((1.35, 0.36, 0.18), (0, 2.02, BACK_Z + 0.16), color=rgb(0.10, 0.09, 0.12), mat_id=4, bevel=0.02)
    mb.add_box((1.16, 0.22, 0.06), (0, 2.02, BACK_Z + 0.25), color=rgb(1.0, 0.22, 0.16), mat_id=5)

    # Corner triangular bass traps (left & right back corners)
    for side in (-1, 1):
        mb.add_box((0.72, CEIL_Y - FLOOR_Y, 0.72), (side * (W * 0.5 - 0.15), (FLOOR_Y + CEIL_Y) * 0.5, BACK_Z + 0.15),
                   rot=(0, math.pi * 0.25, 0), color=rgb(0.14, 0.13, 0.18), mat_id=2)

    # Right wall: 3D Acoustic Pyramid Foam Diffuser Grid!
    for iz in range(5):
        for iy in range(4):
            pz = -3.0 + iz * 0.92
            py = -0.75 + iy * 0.82
            mb.add_cone(0.36, 0.02, 0.26, segs=4, pos=(W * 0.5 - 0.12, py, pz),
                        rot=(0, -math.pi * 0.5, math.pi * 0.25), color=rgb(0.16, 0.15, 0.22), mat_id=2, smooth=False)

    # Left wall: Studio Control Room Observation Window + acoustic panels
    mb.add_box((0.18, 1.55, 2.95), (-W * 0.5 + 0.08, 0.45, -1.6), color=rgb(0.24, 0.17, 0.12), mat_id=1, bevel=0.02)
    mb.add_box((0.08, 1.32, 2.70), (-W * 0.5 + 0.15, 0.45, -1.6), color=rgb(0.10, 0.18, 0.26), mat_id=3)
    # Subtle warm studio console glow visible behind glass
    mb.add_box((0.06, 0.12, 1.8), (-W * 0.5 + 0.12, -0.05, -1.6), color=rgb(0.25, 0.78, 0.95), mat_id=6)
    for iz in range(3):
        mb.add_cone(0.34, 0.02, 0.22, segs=4, pos=(-W * 0.5 + 0.10, -0.95, -2.6 + iz * 0.95),
                    rot=(0, math.pi * 0.5, math.pi * 0.25), color=rgb(0.16, 0.15, 0.22), mat_id=2, smooth=False)

    # Overhead Studio Softbox Key Light Panel
    mb.add_box((2.8, 0.12, 1.8), (0, CEIL_Y - 0.08, -0.6), color=rgb(0.14, 0.14, 0.18), mat_id=4)
    mb.add_box((2.5, 0.05, 1.5), (0, CEIL_Y - 0.15, -0.6), color=rgb(1.0, 0.92, 0.78), mat_id=5)

    # Vintage Condenser Studio Microphone on Chrome Boom Stand (right-back of prop, aimed inward!)
    mx, mz = 2.05, -2.05
    # Tripod base & vertical chrome pole
    mb.add_cone(0.32, 0.08, 0.08, segs=12, pos=(mx, FLOOR_Y + 0.04, mz), rot=(math.pi * 0.5, 0, 0), color=rgb(0.20, 0.22, 0.26), mat_id=4)
    mb.add_tube_along_points([(mx, FLOOR_Y + 0.05, mz), (mx, 0.68, mz)], radius=0.032, segs=8, color=rgb(0.75, 0.78, 0.84), mat_id=4)
    # Boom arm angling toward center stage
    mb.add_tube_along_points([(mx + 0.35, 0.84, mz - 0.18), (mx - 0.75, 0.42, mz + 0.45)], radius=0.022, segs=8, color=rgb(0.70, 0.73, 0.78), mat_id=4)
    # Condenser mic body + golden mesh capsule + shockmount ring
    mic_pos = (mx - 0.78, 0.36, mz + 0.48)
    mb.add_cone(0.11, 0.11, 0.28, segs=12, pos=mic_pos, rot=(0.25, 0.4, 0.15), color=rgb(0.26, 0.28, 0.34), mat_id=4)
    mb.add_sphere(0.115, 12, 10, pos=(mic_pos[0], mic_pos[1] - 0.15, mic_pos[2]), scale=(0.95, 1.15, 0.95), color=rgb(0.86, 0.72, 0.42), mat_id=4)
    # Pop filter disc
    mb.add_cone(0.18, 0.18, 0.02, segs=14, pos=(mic_pos[0] - 0.22, mic_pos[1] - 0.08, mic_pos[2] + 0.16),
                rot=(0.15, 0.65, 0.0), color=rgb(0.12, 0.12, 0.16), mat_id=2)

    # Studio Monitor Speakers on dark acoustic stands flanking back wall
    for side in (-1, 1):
        sx = side * 2.55
        sz = -3.45
        mb.add_tube_along_points([(sx, FLOOR_Y, sz), (sx, -0.35, sz)], radius=0.055, segs=8, color=rgb(0.16, 0.17, 0.21), mat_id=4)
        mb.add_box((0.52, 0.78, 0.48), (sx, 0.05, sz), rot=(0, -side * 0.28, 0), color=rgb(0.14, 0.14, 0.18), mat_id=2, bevel=0.025)
        # Yellow Kevlar woofer cone + tweeter
        mb.add_sphere(0.16, 12, 8, pos=(sx - side * 0.08, -0.08, sz + 0.22), scale=(1, 1, 0.35), color=rgb(0.88, 0.70, 0.16), mat_id=7)
        mb.add_sphere(0.06, 10, 8, pos=(sx - side * 0.08, 0.22, sz + 0.22), scale=(1, 1, 0.4), color=rgb(0.82, 0.85, 0.90), mat_id=4)

    return mb.export_data()


def build_room_hall():
    """Grand Symphony Concert Hall / Cathedral: reflective marble floor, fluted stone columns,
    ribbed vaulted arches, golden ceiling acoustic canopies, balconies, and glowing rose window."""
    mb = MeshBuilder("room_hall")
    FLOOR_Y = -1.65
    CEIL_Y = 4.35
    HALF_W = 5.1
    BACK_Z = -9.6

    # Polished reflective marble concert floor (dark navy-slate marble with subtle tile seams)
    mb.add_box((HALF_W * 2 + 1.2, 0.2, 16.0), (0, FLOOR_Y - 0.10, -3.0), color=rgb(0.14, 0.16, 0.24), mat_id=3)
    # Raised warm oak symphony stage platform in the rear
    mb.add_box((7.4, 0.24, 3.6), (0, FLOOR_Y + 0.12, -7.2), color=rgb(0.42, 0.27, 0.16), mat_id=1, bevel=0.04)
    # Central circular brass-inlaid floor medallion
    mb.add_cone(2.2, 2.2, 0.025, segs=24, pos=(0, FLOOR_Y + 0.014, -1.2), rot=(math.pi * 0.5, 0, 0), color=rgb(0.20, 0.22, 0.32), mat_id=3)

    # Outer hall stone side walls & grand vaulted back apse wall
    mb.add_box((0.35, CEIL_Y - FLOOR_Y + 1.0, 16.0), (-HALF_W - 0.2, (FLOOR_Y + CEIL_Y) * 0.5, -3.0), color=rgb(0.26, 0.24, 0.30), mat_id=0)
    mb.add_box((0.35, CEIL_Y - FLOOR_Y + 1.0, 16.0), (HALF_W + 0.2, (FLOOR_Y + CEIL_Y) * 0.5, -3.0), color=rgb(0.26, 0.24, 0.30), mat_id=0)
    mb.add_box((HALF_W * 2 + 1.0, CEIL_Y - FLOOR_Y + 1.4, 0.4), (0, (FLOOR_Y + CEIL_Y) * 0.5, BACK_Z - 0.2), color=rgb(0.22, 0.21, 0.28), mat_id=0)
    # Dark vaulted ceiling shell
    mb.add_box((HALF_W * 2 + 1.2, 0.3, 16.0), (0, CEIL_Y + 0.5, -3.0), color=rgb(0.11, 0.12, 0.18), mat_id=0)

    # 5 Pairs of Grand Stone Columns + Vaulted Ribbed Ceiling Arches + Clerestory Glowing Windows
    col_zs = [0.6, -1.7, -4.0, -6.3, -8.6]
    for z in col_zs:
        for side in (-1, 1):
            cx = side * (HALF_W - 0.55)
            # Plinth base
            mb.add_box((0.78, 0.42, 0.78), (cx, FLOOR_Y + 0.21, z), color=rgb(0.46, 0.43, 0.48), mat_id=0, bevel=0.03)
            # Fluted tall marble shaft
            mb.add_cone(0.27, 0.24, 4.35, segs=12, pos=(cx, FLOOR_Y + 0.42 + 2.175, z), rot=(math.pi * 0.5, 0, 0),
                        color=rgb(0.56, 0.52, 0.56), mat_id=0, smooth=False)
            # Golden ornate capital
            mb.add_box((0.72, 0.28, 0.72), (cx, FLOOR_Y + 4.82, z), color=rgb(0.76, 0.62, 0.38), mat_id=4, bevel=0.04)

        # Grand Transverse Vaulted Stone Arch spanning across the hall!
        mb.add_arch(0.0, z, HALF_W * 2 - 1.1, FLOOR_Y + 4.7, 1.55, thick=0.34, segs=12, color=rgb(0.50, 0.46, 0.52), mat_id=0)

    # Side Balcony Tiers + Tall Glowing Clerestory Arched Windows between columns
    for side in (-1, 1):
        bx = side * (HALF_W - 0.45)
        mb.add_box((0.85, 0.22, 11.2), (bx, 1.15, -4.0), color=rgb(0.44, 0.32, 0.22), mat_id=1, bevel=0.02)
        mb.add_box((0.12, 0.48, 11.2), (side * (HALF_W - 0.85), 1.48, -4.0), color=rgb(0.68, 0.55, 0.34), mat_id=4)
        for z_win in (-0.55, -2.85, -5.15, -7.45):
            # Tall glowing stained-glass window bay
            mb.add_box((0.08, 1.65, 0.95), (side * (HALF_W - 0.04), 2.55, z_win), color=rgb(1.0, 0.84, 0.55), mat_id=5)
            # Stone mullion cross
            mb.add_box((0.14, 1.68, 0.08), (side * (HALF_W - 0.08), 2.55, z_win), color=rgb(0.24, 0.22, 0.28), mat_id=0)

    # Grand Glowing Rose Window & Pipe Organ Silhouette on the far back wall!
    mb.add_cone(1.65, 1.65, 0.14, segs=16, pos=(0, 2.35, BACK_Z + 0.08), rot=(0, 0, 0), color=rgb(0.98, 0.78, 0.42), mat_id=5)
    # Stone rose tracery spokes
    for k in range(8):
        ang = (k / 8) * math.pi
        mb.add_box((3.25, 0.10, 0.20), (0, 2.35, BACK_Z + 0.12), rot=(0, 0, ang), color=rgb(0.20, 0.19, 0.26), mat_id=0)
    mb.add_cone(0.45, 0.45, 0.24, segs=12, pos=(0, 2.35, BACK_Z + 0.14), rot=(0, 0, 0), color=rgb(0.26, 0.24, 0.32), mat_id=4)

    # Symphonic Pipe Organ gold pipes beneath the rose window
    for i in range(13):
        px = -2.4 + (i / 12) * 4.8
        h = 1.65 + (1.0 - abs(px) / 2.6) * 1.15
        mb.add_cone(0.11, 0.11, h, segs=8, pos=(px, FLOOR_Y + 0.25 + h * 0.5, BACK_Z + 0.55), rot=(math.pi * 0.5, 0, 0),
                    color=rgb(0.84, 0.70, 0.38), mat_id=4, smooth=True)

    # Suspended Curved Wooden Acoustic Canopy Clouds overhead (like Walt Disney Concert Hall)
    for cz in (-1.2, -3.5, -5.8):
        mb.add_box((3.8, 0.10, 1.35), (0, 3.35, cz), rot=(0.14, 0, 0), color=rgb(0.62, 0.42, 0.22), mat_id=1, bevel=0.025)

    return mb.export_data()


def build_room_cave():
    """Deep Bioluminescent Stone Cavern: organic sculpted rock tunnel, jagged stalactites & stalagmites,
    reflective subterranean water pool, and glowing turquoise/amber crystal clusters."""
    mb = MeshBuilder("room_cave")
    rng = random.Random(42)
    FLOOR_Y = -1.65

    # Reflective dark subterranean cavern pool in the center
    mb.add_box((12.0, 0.16, 15.0), (0, FLOOR_Y - 0.08, -2.5), color=rgb(0.06, 0.12, 0.19), mat_id=3)

    # Sculpted rocky cavern arch ribs & craggy walls enclosing the space
    def rock_shade(co):
        n = noise.noise(co * 0.65)
        h_fac = max(0.0, min(1.0, (co.y + 1.8) / 5.5))
        r = 0.13 + n * 0.05 + h_fac * 0.06
        g = 0.15 + n * 0.05 + h_fac * 0.06
        b = 0.23 + n * 0.07 + h_fac * 0.09
        return rgb(r, g, b)

    # Left & Right & Ceiling organic rock boulder formations creating a dramatic cave chamber
    for iz in range(7):
        z = 1.6 - iz * 1.65
        radius_x = 4.6 + math.sin(iz * 1.1) * 0.55 - iz * 0.12
        # Left rock wall boulders
        for iy in range(4):
            y = FLOOR_Y + 0.3 + iy * 1.25
            ang_in = iy * 0.25
            bx = -radius_x + ang_in * 0.75 + rng.uniform(-0.35, 0.35)
            mb.add_icosphere(1.35 + rng.uniform(-0.2, 0.35), subdiv=1, pos=(bx, y, z),
                             scale=(1.1, 1.05, 1.25), color=rgb(0.16, 0.18, 0.26), mat_id=0,
                             smooth=False, noise_amp=0.42, noise_scale=0.85, shade_fn=rock_shade)
        # Right rock wall boulders
        for iy in range(4):
            y = FLOOR_Y + 0.3 + iy * 1.25
            ang_in = iy * 0.25
            bx = radius_x - ang_in * 0.75 + rng.uniform(-0.35, 0.35)
            mb.add_icosphere(1.35 + rng.uniform(-0.2, 0.35), subdiv=1, pos=(bx, y, z),
                             scale=(1.1, 1.05, 1.25), color=rgb(0.16, 0.18, 0.26), mat_id=0,
                             smooth=False, noise_amp=0.42, noise_scale=0.85, shade_fn=rock_shade)
        # Cavern ceiling dome boulders
        for ix in (-2.2, 0.0, 2.2):
            mb.add_icosphere(1.75 + rng.uniform(-0.2, 0.3), subdiv=1, pos=(ix, 3.85 + rng.uniform(-0.25, 0.25), z),
                             scale=(1.35, 0.78, 1.25), color=rgb(0.12, 0.14, 0.22), mat_id=0,
                             smooth=False, noise_amp=0.44, noise_scale=0.8, shade_fn=rock_shade)

    # Deep craggy back cavern wall closing the vista
    for ix in (-3.2, -1.1, 1.1, 3.2):
        for iy in (-0.8, 0.8, 2.4):
            mb.add_icosphere(1.85, subdiv=1, pos=(ix, iy, -9.2 + rng.uniform(-0.5, 0.5)),
                             scale=(1.2, 1.1, 1.0), color=rgb(0.11, 0.13, 0.21), mat_id=0,
                             smooth=False, noise_amp=0.48, noise_scale=0.75, shade_fn=rock_shade)

    # Shoreline mossy stone ledges framing the dark reflective pool
    for side in (-1, 1):
        for iz in range(5):
            z = 0.8 - iz * 1.75
            mb.add_icosphere(1.1, subdiv=1, pos=(side * (3.1 + rng.uniform(-0.4, 0.4)), FLOOR_Y + 0.05, z),
                             scale=(1.4, 0.38, 1.2), color=rgb(0.14, 0.20, 0.24), mat_id=0,
                             smooth=False, noise_amp=0.22, noise_scale=1.1, shade_fn=rock_shade)

    # 22 Jagged Sculpted Stalactites hanging from the cavern ceiling!
    for i in range(22):
        sx = rng.uniform(-3.8, 3.8)
        sz = rng.uniform(-7.8, 0.8)
        # Keep immediate center sightline clear so hero prop shines
        if abs(sx) < 1.3 and sz > -3.5:
            sx = (1.8 if sx >= 0 else -1.8) + rng.uniform(-0.3, 0.3)
        length = rng.uniform(0.85, 2.15)
        rad = rng.uniform(0.14, 0.34)
        mb.add_cone(rad, 0.015, length, segs=7, pos=(sx, 3.35 - length * 0.42, sz),
                    rot=(math.pi * 0.5 + rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), 0),
                    color=rgb(0.18, 0.21, 0.30), mat_id=0, smooth=False, noise_amp=0.06, noise_scale=2.2, shade_fn=rock_shade)

    # 16 Sculpted Stalagmites rising from the rocky floor perimeter!
    for i in range(16):
        side = -1 if i % 2 == 0 else 1
        sx = side * rng.uniform(2.3, 4.1)
        sz = rng.uniform(-7.6, 0.6)
        length = rng.uniform(0.65, 1.75)
        rad = rng.uniform(0.18, 0.38)
        mb.add_cone(0.02, rad, length, segs=7, pos=(sx, FLOOR_Y + length * 0.45, sz),
                    rot=(math.pi * 0.5 + rng.uniform(-0.06, 0.06), rng.uniform(-0.06, 0.06), 0),
                    color=rgb(0.17, 0.20, 0.28), mat_id=0, smooth=False, noise_amp=0.06, noise_scale=2.0, shade_fn=rock_shade)

    # Bioluminescent Glowing Crystal Clusters embedded in the cave walls & shore!
    clusters = [
        (-3.2, FLOOR_Y + 0.25, -2.4, rgb(0.22, 0.92, 0.88), 1.0),
        ( 3.1, FLOOR_Y + 0.28, -3.1, rgb(0.25, 0.86, 1.00), 1.1),
        (-2.8, FLOOR_Y + 0.22, -5.8, rgb(0.75, 0.42, 1.00), 1.15),
        ( 2.9, FLOOR_Y + 0.25, -6.2, rgb(0.20, 0.95, 0.78), 1.05),
        ( 0.0, FLOOR_Y + 0.30, -7.8, rgb(0.32, 0.88, 1.00), 1.35),
        (-3.5, 1.25,           -4.2, rgb(0.25, 0.90, 0.95), 0.80),
        ( 3.5, 1.40,           -4.6, rgb(0.85, 0.45, 1.00), 0.85),
    ]
    for cx, cy, cz, col, sc in clusters:
        for j in range(5):
            ang_x = rng.uniform(-0.45, 0.45)
            ang_z = rng.uniform(-0.45, 0.45)
            h = rng.uniform(0.45, 0.95) * sc
            r = rng.uniform(0.06, 0.13) * sc
            # Hexagonal pointed quartz crystal prism (mat_id=6 emissive accent!)
            mb.add_cone(0.01, r, h, segs=6, pos=(cx + rng.uniform(-0.22, 0.22), cy + h * 0.35, cz + rng.uniform(-0.22, 0.22)),
                        rot=(math.pi * 0.5 + ang_x, ang_z, rng.uniform(0, math.tau)),
                        color=col, mat_id=6, smooth=False)

    return mb.export_data()


# ==============================================================================
# 2. EIGHT SCULPTED 3D HERO PROPS (centered around local origin (0,0,0), ~1.4m)
# ==============================================================================

def build_prop_explosion():
    """Cast-Iron Stylized Bomb: smooth metallic iron sphere, equatorial collar band,
    beveled brass fuse nozzle, curved twisted fuse rope, glowing molten spark orb."""
    mb = MeshBuilder("prop_explosion")
    # Main bomb sphere
    mb.add_sphere(0.68, 24, 18, pos=(0, -0.05, 0), color=rgb(0.13, 0.15, 0.22), mat_id=7, smooth=True)
    # Armored equatorial rim band
    mb.add_cone(0.71, 0.71, 0.16, segs=24, pos=(0, -0.05, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.28, 0.30, 0.38), mat_id=4, smooth=True)
    # Glowing crimson warning vents on sides
    for side in (-1, 1):
        mb.add_box((0.12, 0.22, 0.16), (side * 0.67, -0.05, 0), color=rgb(1.0, 0.32, 0.42), mat_id=6, bevel=0.02)
    # Brass fuse collar on top
    mb.add_cone(0.24, 0.20, 0.22, segs=16, pos=(0, 0.64, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.78, 0.60, 0.28), mat_id=4, smooth=True)
    # Curved rope fuse
    fuse_pts = []
    for i in range(11):
        t = i / 10.0
        fx = math.sin(t * 2.1) * 0.36 + t * 0.22
        fy = 0.72 + t * 0.44 - (t * t) * 0.12
        fz = math.sin(t * 3.0) * 0.08
        fuse_pts.append((fx, fy, fz))
    mb.add_tube_along_points(fuse_pts, radius=0.048, segs=8, color=rgb(0.78, 0.64, 0.42), mat_id=1, smooth=True)
    # Glowing molten fuse spark tip!
    tip = fuse_pts[-1]
    mb.add_icosphere(0.13, subdiv=1, pos=tip, color=rgb(1.0, 0.85, 0.25), mat_id=5, smooth=False)
    return mb.export_data()


def build_prop_pickup():
    """Faceted Golden Diamond Gem + orbiting beveled golden ring."""
    mb = MeshBuilder("prop_pickup")
    # Upper pyramid crown & lower pavilion (octahedral emerald-cut diamond)
    mb.add_cone(0.02, 0.58, 0.78, segs=8, pos=(0, 0.39, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(1.0, 0.82, 0.16), mat_id=4, smooth=False)
    mb.add_cone(0.58, 0.02, 0.78, segs=8, pos=(0, -0.39, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.95, 0.64, 0.08), mat_id=4, smooth=False)
    # Glowing inner diamond belt
    mb.add_cone(0.61, 0.61, 0.08, segs=8, pos=(0, 0, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(1.0, 0.96, 0.55), mat_id=5, smooth=False)
    # Tilted gleaming halo ring
    ring_pts = [(math.cos(a) * 0.88, math.sin(a) * 0.32, math.sin(a) * 0.80) for a in [i * math.tau / 24 for i in range(24)]]
    mb.add_tube_along_points(ring_pts, radius=0.032, segs=8, color=rgb(1.0, 0.88, 0.36), mat_id=6, smooth=True, closed=True)
    return mb.export_data()


def build_prop_jump():
    """Coiled Metallic Helix Spring topped by a Beveled Emerald Launch Cube."""
    mb = MeshBuilder("prop_jump")
    # Base steel plate
    mb.add_cone(0.46, 0.52, 0.10, segs=16, pos=(0, -0.78, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.45, 0.50, 0.58), mat_id=4)
    # 4.5-turn 3D Helical Steel Coil!
    pts = []
    turns = 4.5
    steps = 54
    for i in range(steps + 1):
        t = i / steps
        ang = t * turns * math.tau
        pts.append((math.cos(ang) * 0.34, -0.72 + t * 0.84, math.sin(ang) * 0.34))
    mb.add_tube_along_points(pts, radius=0.055, segs=8, color=rgb(0.76, 0.80, 0.86), mat_id=4, smooth=True)
    # Beveled bouncy emerald cube perched on top
    mb.add_box((0.76, 0.66, 0.76), (0, 0.44, 0), color=rgb(0.14, 0.80, 0.56), mat_id=7, bevel=0.09, smooth=True)
    # Glowing upward chevron badge on front
    mb.add_box((0.36, 0.08, 0.06), (-0.10, 0.48, 0.39), rot=(0, 0, 0.65), color=rgb(0.75, 1.0, 0.90), mat_id=6)
    mb.add_box((0.36, 0.08, 0.06), ( 0.10, 0.48, 0.39), rot=(0, 0, -0.65), color=rgb(0.75, 1.0, 0.90), mat_id=6)
    return mb.export_data()


def build_prop_laser():
    """Sci-Fi Plasma Rail-Cannon: titanium receiver, twin rail barrels, 3 glowing cyan coils, angled grip."""
    mb = MeshBuilder("prop_laser")
    # Main dark titanium body
    mb.add_box((0.92, 0.44, 0.46), (-0.18, 0.08, 0), color=rgb(0.22, 0.27, 0.36), mat_id=4, bevel=0.05)
    # Twin parallel electromagnetic rail barrels
    mb.add_box((0.95, 0.12, 0.16), (0.52, 0.19, 0), color=rgb(0.42, 0.48, 0.58), mat_id=4, bevel=0.02)
    mb.add_box((0.95, 0.12, 0.16), (0.52, -0.05, 0), color=rgb(0.42, 0.48, 0.58), mat_id=4, bevel=0.02)
    # Glowing cyan plasma core rod between rails!
    mb.add_cone(0.065, 0.065, 0.95, segs=12, pos=(0.50, 0.07, 0), rot=(0, math.pi * 0.5, 0), color=rgb(0.22, 0.85, 1.0), mat_id=6)
    # 3 Glowing accelerator rings along the barrel
    for cx in (0.28, 0.56, 0.82):
        mb.add_box((0.08, 0.34, 0.28), (cx, 0.07, 0), color=rgb(0.35, 0.92, 1.0), mat_id=6, bevel=0.015)
    # Angled tactical handle & battery pack
    mb.add_box((0.26, 0.56, 0.30), (-0.36, -0.34, 0), rot=(0, 0, -0.26), color=rgb(0.14, 0.17, 0.24), mat_id=2, bevel=0.03)
    # Top scope sight
    mb.add_cone(0.09, 0.09, 0.48, segs=10, pos=(-0.10, 0.40, 0), rot=(0, math.pi * 0.5, 0), color=rgb(0.32, 0.36, 0.44), mat_id=4)
    return mb.export_data()


def build_prop_hit():
    """Suspended Braced Wooden Foley Crate with steel corner brackets and iron hanging chain."""
    mb = MeshBuilder("prop_hit")
    # Main oak crate core
    mb.add_box((1.06, 1.06, 1.06), (0, -0.06, 0), color=rgb(0.56, 0.33, 0.15), mat_id=1, bevel=0.03)
    # Recessed face panels + raised wooden frame rails & diagonal cross braces
    for axis in range(3):
        for side in (-1, 1):
            if axis == 0:
                pos = (side * 0.53, -0.06, 0); rot = (0, math.pi * 0.5, 0)
            elif axis == 1:
                pos = (0, -0.06 + side * 0.53, 0); rot = (math.pi * 0.5, 0, 0)
            else:
                pos = (0, -0.06, side * 0.53); rot = (0, 0, 0)
            # Diagonal timber brace
            mb.add_box((1.22, 0.14, 0.06), pos, rot=(rot[0], rot[1], rot[2] + math.pi * 0.25), color=rgb(0.44, 0.25, 0.10), mat_id=1)
    # 8 Riveted Steel Corner Protectors
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                mb.add_box((0.20, 0.20, 0.20), (sx * 0.49, -0.06 + sy * 0.49, sz * 0.49), color=rgb(0.38, 0.42, 0.48), mat_id=4, bevel=0.015)
    # Heavy Iron Chain rising from top ring
    for i in range(6):
        rot_y = (math.pi * 0.5) if (i % 2 == 1) else 0.0
        cy = 0.58 + i * 0.24
        mb.add_box((0.14, 0.26, 0.05), (0, cy, 0), rot=(0, rot_y, 0), color=rgb(0.52, 0.56, 0.62), mat_id=4, bevel=0.015)
    return mb.export_data()


def build_prop_powerup():
    """Levitating Crystalline Energy Core inside two tilted counter-rotating golden gyroscopic rings."""
    mb = MeshBuilder("prop_powerup")
    # Faceted glowing amethyst/violet crystal core
    mb.add_cone(0.01, 0.36, 0.64, segs=6, pos=(0, 0.32, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.78, 0.42, 1.0), mat_id=6, smooth=False)
    mb.add_cone(0.36, 0.01, 0.64, segs=6, pos=(0, -0.32, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.60, 0.25, 0.96), mat_id=6, smooth=False)
    # Outer brass gyro ring 1 (tilted +35 deg)
    r1 = []
    r2 = []
    for i in range(28):
        a = (i / 28) * math.tau
        v1 = Euler((0.62, 0.25, 0.4), 'XYZ').to_matrix() @ Vector((math.cos(a) * 0.82, math.sin(a) * 0.82, 0))
        v2 = Euler((-0.58, -0.45, -0.35), 'XYZ').to_matrix() @ Vector((math.cos(a) * 0.64, math.sin(a) * 0.64, 0))
        r1.append(v1)
        r2.append(v2)
    mb.add_tube_along_points(r1, radius=0.048, segs=8, color=rgb(0.88, 0.72, 0.34), mat_id=4, smooth=True, closed=True)
    mb.add_tube_along_points(r2, radius=0.036, segs=8, color=rgb(0.84, 0.58, 1.0), mat_id=6, smooth=True, closed=True)
    return mb.export_data()


def build_prop_ui_blip():
    """Chunky Mechanical Keycap Switch on an angled anodized aluminum desk mount with glowing mint LED."""
    mb = MeshBuilder("prop_ui_blip")
    # Angled dark anodized aluminum switch housing
    mb.add_box((1.28, 0.46, 1.28), (0, -0.30, 0), rot=(0.24, 0, 0), color=rgb(0.18, 0.21, 0.28), mat_id=4, bevel=0.07)
    # Switch stem collar
    mb.add_box((0.72, 0.24, 0.72), (0, -0.02, 0), rot=(0.24, 0, 0), color=rgb(0.16, 0.72, 0.66), mat_id=7)
    # Sculpted tapered PBT ivory keycap
    mb.add_cone(0.56, 0.68, 0.52, segs=4, pos=(0, 0.26, -0.06), rot=(math.pi * 0.5 + 0.24, 0, math.pi * 0.25),
                color=rgb(0.92, 0.94, 0.98), mat_id=7, smooth=False)
    # Glowing mint LED legend bar inset on top of keycap!
    mb.add_box((0.46, 0.06, 0.14), (0, 0.52, -0.04), rot=(0.24, 0, 0), color=rgb(0.24, 0.98, 0.85), mat_id=6, bevel=0.015)
    return mb.export_data()


def build_prop_whoosh():
    """Sculpted Curved Japanese Katana Blade with ornate golden tsuba guard & wrapped tsuka hilt."""
    mb = MeshBuilder("prop_whoosh")
    # Curved razor blade sweeping upward & forward
    blade_pts = []
    for i in range(14):
        t = i / 13.0
        x = (t * t) * 0.18 - 0.05
        y = -0.32 + t * 1.48
        blade_pts.append((x, y, 0))
    # Build sleek diamond-section blade mesh directly via scaled tube
    mb.add_tube_along_points(blade_pts, radius=0.075, segs=4, color=rgb(0.88, 0.92, 0.98), mat_id=4, smooth=False,
                             radius_fn=lambda t: 0.075 * (1.0 - t * 0.72) if t < 0.9 else 0.008)
    # Glowing wind-edge aura line along blade spine
    mb.add_tube_along_points([(p[0] + 0.04, p[1], p[2]) for p in blade_pts[1:]], radius=0.022, segs=6,
                             color=rgb(0.38, 0.72, 1.0), mat_id=6, smooth=True, radius_fn=lambda t: 0.025 * (1.0 - t * 0.8))
    # Ornate golden oval tsuba guard
    mb.add_cone(0.24, 0.24, 0.06, segs=16, pos=(-0.05, -0.34, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.90, 0.70, 0.24), mat_id=4)
    # Wrapped dark indigo tsuka hilt + golden pommel cap
    mb.add_cone(0.065, 0.075, 0.54, segs=10, pos=(-0.06, -0.63, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.14, 0.16, 0.24), mat_id=2)
    mb.add_cone(0.078, 0.078, 0.07, segs=10, pos=(-0.06, -0.92, 0), rot=(math.pi * 0.5, 0, 0), color=rgb(0.88, 0.68, 0.24), mat_id=4)
    return mb.export_data()


# ==============================================================================
# 3. TWO OPEN OUTDOOR 3D TERRAINS (Open Alpine Meadow & Red Sandstone Canyon)
# ==============================================================================

def build_room_meadow():
    """Sunlit Forest Glade (Polana): lush grassy forest clearing with winding turquoise brook,
    arched wooden log footbridge, glowing stone campfire ring, mixed alpine pines & rounded birch/oak trees,
    rustic timber fence, mossy boulders & distant snow-capped peaks!"""
    mb = MeshBuilder("room_meadow")
    rng = random.Random(77)
    FLOOR_Y = -1.65

    def brook_x(z):
        return 1.9 + math.sin(z * 0.34 + 0.6) * 1.15

    def meadow_h(x, z):
        r = math.hypot(x * 0.72, (z + 1.4) * 0.52)
        bowl = max(0.0, (r - 2.9)) * 0.25
        roll = math.sin(x * 0.28 + 0.5) * math.cos(z * 0.24) * 0.45 + noise.noise(Vector((x * 0.16, z * 0.16, 1.3))) * 0.55
        back_hill = max(0.0, (-z - 7.5)) * 0.26
        # Carve a gentle shallow riverbed for the forest brook!
        d_brook = abs(x - brook_x(z))
        stream_dip = -0.34 * math.exp(-(d_brook * d_brook) / 0.75) if z > -10.5 else 0.0
        return FLOOR_Y + bowl * 0.58 + roll * min(1.0, r / 3.6) + back_hill + stream_dip

    def meadow_col(co):
        d_brook = abs(co.x - brook_x(co.z))
        if d_brook < 1.15 and co.z > -10.0:
            # Pebbled wet sandy riverbank
            t = max(0.0, min(1.0, (d_brook - 0.65) / 0.50))
            return rgb(0.42 * (1 - t) + 0.22 * t, 0.34 * (1 - t) + 0.48 * t, 0.22 * (1 - t) + 0.16 * t)
        path = abs(co.x + 0.5 - math.sin(co.z * 0.26) * 0.8)
        if path < 0.78 and co.z > -7.5:
            t = max(0.0, min(1.0, (path - 0.38) / 0.40))
            return rgb(0.50 * (1 - t) + 0.24 * t, 0.38 * (1 - t) + 0.48 * t, 0.24 * (1 - t) + 0.17 * t)
        n = noise.noise(co * 0.45)
        return rgb(0.20 + n * 0.08, 0.48 + n * 0.11, 0.16 + n * 0.05)

    mb.add_terrain_grid(nx=24, nz=22, w=26.0, d=22.0, z_center=-5.0, height_fn=meadow_h, color_fn=meadow_col, mat_id=8, smooth=False)

    # Shimmering reflective turquoise forest brook surface!
    mb.add_box((5.2, 0.06, 15.0), (2.0, FLOOR_Y - 0.16, -3.5), color=rgb(0.12, 0.42, 0.54), mat_id=3)

    # Sculpted Arched Wooden Footbridge spanning over the forest brook!
    bz = -3.4
    bcx = brook_x(bz)
    for i in range(9):
        t = (i / 8.0) - 0.5
        px = bcx + t * 2.2
        py = FLOOR_Y + 0.08 + math.cos(t * math.pi) * 0.28
        mb.add_box((0.24, 0.07, 1.05), (px, py, bz), rot=(0, 0, -math.sin(t * math.pi) * 0.22), color=rgb(0.46, 0.29, 0.15), mat_id=1, bevel=0.01)
    # Bridge handrail posts & arch rails
    for rz in (bz - 0.48, bz + 0.48):
        rail_pts = [(bcx + ((i / 6.0) - 0.5) * 2.2, FLOOR_Y + 0.56 + math.cos(((i / 6.0) - 0.5) * math.pi) * 0.28, rz) for i in range(7)]
        mb.add_tube_along_points(rail_pts, radius=0.04, segs=6, color=rgb(0.38, 0.24, 0.13), mat_id=1)
        for px_off in (-1.0, 0.0, 1.0):
            mb.add_box((0.08, 0.62, 0.08), (bcx + px_off, FLOOR_Y + 0.34, rz), color=rgb(0.34, 0.21, 0.11), mat_id=1)

    # Cozy Stone Campfire Ring with glowing warm embers (blooms in HDR!) on left clearing!
    fx_c, fz_c = -2.2, -2.6
    fy_c = meadow_h(fx_c, fz_c)
    for k in range(9):
        a = (k / 9.0) * math.tau
        mb.add_icosphere(0.16, subdiv=1, pos=(fx_c + math.cos(a) * 0.52, fy_c + 0.08, fz_c + math.sin(a) * 0.52),
                         scale=(1.1, 0.75, 1.0), color=rgb(0.36, 0.36, 0.38), mat_id=0, smooth=False)
    # Crossed campfire logs & glowing ember core!
    mb.add_box((0.72, 0.12, 0.12), (fx_c, fy_c + 0.12, fz_c), rot=(0, 0.5, 0.18), color=rgb(0.30, 0.17, 0.09), mat_id=1)
    mb.add_box((0.72, 0.12, 0.12), (fx_c, fy_c + 0.12, fz_c), rot=(0, -0.7, -0.16), color=rgb(0.28, 0.16, 0.08), mat_id=1)
    mb.add_icosphere(0.22, subdiv=1, pos=(fx_c, fy_c + 0.22, fz_c), scale=(1.0, 1.35, 1.0), color=rgb(1.0, 0.56, 0.14), mat_id=5, smooth=False)

    # Central flagstone clearing stones
    for sx, sz, rad in [(-0.3, -0.5, 0.88), (-0.85, -1.7, 0.48), (0.35, -2.5, 0.46)]:
        mb.add_cone(rad, rad * 1.04, 0.12, segs=9, pos=(sx, meadow_h(sx, sz) + 0.04, sz), rot=(-math.pi * 0.5, 0, 0),
                    color=rgb(0.46, 0.46, 0.44), mat_id=0, smooth=False)

    # Rich Mixed Forest Perimeter: Tall Upright Alpine Pines + Warm Leafy Birch/Oak Canopies!
    pine_spots = [
        (-4.8, -1.8, 1.08), (-6.0, -4.4, 1.28), (-4.0, -6.5, 1.18), (-7.0, -7.8, 1.38),
        (-2.2, -9.2, 1.08), ( 4.6, -1.6, 1.12), ( 5.8, -4.4, 1.24), ( 4.1, -6.8, 1.20),
        ( 6.8, -7.6, 1.38), ( 2.6, -9.2, 1.10), (-7.4, -0.8, 1.22), ( 7.4, -0.8, 1.18),
        (-0.8, -10.8, 1.25), ( 1.0, -11.4, 1.18), (-5.2, -10.4, 1.40), ( 5.0, -10.6, 1.35),
    ]
    for tx, tz, sc in pine_spots:
        ty = meadow_h(tx, tz) - 0.15
        mb.add_cone(0.16 * sc, 0.10 * sc, 1.2 * sc, segs=7, pos=(tx, ty + 0.6 * sc, tz), rot=(-math.pi * 0.5, 0, 0),
                    color=rgb(0.34, 0.21, 0.12), mat_id=1, smooth=False)
        for k in range(3):
            r_bot = (1.15 - k * 0.25) * sc
            h_tier = (1.40 - k * 0.14) * sc
            y_tier = ty + (1.45 + k * 0.85) * sc
            shade = 0.04 * k
            mb.add_cone(r_bot, 0.02, h_tier, segs=7, pos=(tx, y_tier, tz), rot=(-math.pi * 0.5, 0, 0),
                        color=rgb(0.12 + shade, 0.36 + shade * 1.4, 0.17 + shade * 0.6), mat_id=8, smooth=False)

    # Golden-green rounded Leafy Birch/Oak trees framing the glade entrance!
    leafy_spots = [
        (-3.6, -3.9, 0.95, rgb(0.36, 0.58, 0.18)),
        ( 3.7, -3.2, 1.02, rgb(0.48, 0.62, 0.18)),
        (-2.8, -7.2, 1.12, rgb(0.56, 0.54, 0.16)),
        ( 3.2, -7.8, 1.06, rgb(0.32, 0.56, 0.20)),
    ]
    for lx, lz, sc, leaf_col in leafy_spots:
        ly = meadow_h(lx, lz) - 0.12
        # Pale birch bark trunk
        mb.add_cone(0.14 * sc, 0.09 * sc, 1.8 * sc, segs=7, pos=(lx, ly + 0.9 * sc, lz), rot=(-math.pi * 0.5, 0, 0),
                    color=rgb(0.76, 0.72, 0.66), mat_id=1, smooth=False)
        # Clustered sunlit canopy puffs
        for ox, oy, oz, cr in [(0, 2.1, 0, 0.92), (-0.52, 1.85, 0.25, 0.64), (0.55, 1.9, -0.22, 0.68), (0.1, 2.55, 0.15, 0.58)]:
            mb.add_icosphere(cr * sc, subdiv=1, pos=(lx + ox * sc, ly + oy * sc, lz + oz * sc),
                             scale=(1.1, 0.88, 1.05), color=leaf_col, mat_id=8, smooth=False, noise_amp=0.12, noise_scale=1.6)

    # Rustic wooden split-rail fence & mossy boulders
    for bx, bz, rad in [(-3.3, -1.6, 0.52), (3.4, -1.9, 0.58), (-2.9, -5.4, 0.54)]:
        mb.add_icosphere(rad, subdiv=1, pos=(bx, meadow_h(bx, bz) + rad * 0.35, bz), scale=(1.2, 0.75, 1.0),
                         color=rgb(0.38, 0.40, 0.38), mat_id=0, smooth=False, noise_amp=0.14, noise_scale=1.6)

    # Distant Majestic Snow-Capped Alpine Mountain Peaks!
    peaks = [(-9.5, -16.5, 4.6, 6.2), (-3.5, -17.5, 5.2, 7.2), (3.8, -17.2, 4.8, 6.8), (10.2, -16.0, 4.5, 5.8)]
    for mx, mz, rad, h in peaks:
        def mtn_col(co, mh=h):
            if co.y > FLOOR_Y + mh * 0.56:
                return rgb(0.92, 0.94, 0.98)
            return rgb(0.28, 0.34, 0.48)
        mb.add_cone(rad, 0.08, h, segs=6, pos=(mx, FLOOR_Y + h * 0.45, mz), rot=(-math.pi * 0.5, 0, 0),
                    color=rgb(0.30, 0.36, 0.50), mat_id=0, smooth=False, noise_amp=0.45, noise_scale=0.35, shade_fn=mtn_col)

    return mb.export_data()


def build_room_city():
    """Rain-Slicked Neon City Avenue (Miasto): inspired by FX Lab's Vice City neon alley!
    Wet reflective asphalt street with crosswalk & curbs, brick & glass skyscrapers with lit windows,
    blooming magenta/cyan/amber vertical neon signs, arched vintage streetlamps & distant skyline."""
    mb = MeshBuilder("room_city")
    rng = random.Random(314)
    FLOOR_Y = -1.65

    # Rain-slicked wet dark asphalt avenue (mat=3 reflective wet puddles!)
    mb.add_box((8.6, 0.14, 24.0), (0, FLOOR_Y - 0.07, -6.5), color=rgb(0.08, 0.09, 0.13), mat_id=3)
    # Crisp painted white crosswalk stripes & center dashed lane markings
    for ix in range(-3, 4):
        mb.add_box((0.55, 0.02, 1.35), (ix * 0.95, FLOOR_Y + 0.01, -0.9), color=rgb(0.76, 0.78, 0.84), mat_id=0)
    for iz in range(5):
        mb.add_box((0.14, 0.02, 1.25), (0, FLOOR_Y + 0.01, -3.5 - iz * 2.7), color=rgb(0.92, 0.76, 0.24), mat_id=0)

    # Concrete sidewalks & raised granite curbs on Left & Right
    for side in (-1, 1):
        mb.add_box((3.2, 0.22, 24.0), (side * 5.2, FLOOR_Y + 0.11, -6.5), color=rgb(0.24, 0.25, 0.30), mat_id=0, bevel=0.02)

    # Multi-story Downtown Brick & Glass Skyscrapers flanking both sides of the avenue!
    neon_palette = [
        rgb(1.00, 0.14, 0.62),  # Hot Vice Magenta
        rgb(0.08, 0.90, 1.00),  # Electric Cyan
        rgb(1.00, 0.62, 0.12),  # Warm Amber Neon
        rgb(0.14, 1.00, 0.72),  # Mint Turquoise Neon
    ]
    bldg_zs = [0.2, -3.2, -6.8, -10.4]
    for bi, z in enumerate(bldg_zs):
        for side in (-1, 1):
            w = 3.2 + rng.uniform(-0.2, 0.4)
            d = 3.1 + rng.uniform(-0.2, 0.2)
            h = 7.4 + rng.uniform(-1.0, 2.4)
            bx = side * (5.65 + rng.uniform(-0.15, 0.25))
            # Dark brick / architectural concrete tower body
            b_tint = rng.uniform(-0.04, 0.04)
            mb.add_box((w, h, d), (bx, FLOOR_Y + 0.2 + h * 0.5, z),
                       color=rgb(0.20 + b_tint, 0.17 + b_tint, 0.24 + b_tint), mat_id=0, bevel=0.04)
            # Rooftop parapet cornice ledge
            mb.add_box((w + 0.24, 0.22, d + 0.24), (bx, FLOOR_Y + 0.2 + h + 0.08, z), color=rgb(0.28, 0.26, 0.34), mat_id=4)

            # Illuminated Apartment & Office Windows facing the street!
            face_x = bx - side * (w * 0.5 + 0.02)
            rows = int(h // 1.15)
            for ry in range(1, min(rows, 7)):
                wy = FLOOR_Y + 0.55 + ry * 1.05
                for wz_off in (-0.85, 0.0, 0.85):
                    lit = rng.random() < 0.62
                    if lit:
                        wcol = rgb(1.0, 0.84, 0.52) if rng.random() < 0.7 else rgb(0.45, 0.86, 1.0)
                        mb.add_box((0.06, 0.62, 0.48), (face_x, wy, z + wz_off), color=wcol, mat_id=5)
                    else:
                        mb.add_box((0.05, 0.62, 0.48), (face_x, wy, z + wz_off), color=rgb(0.08, 0.10, 0.16), mat_id=3)

            # Ground-floor Storefront Awning & Glowing Shop Window
            mb.add_box((0.65, 0.14, d * 0.84), (face_x - side * 0.28, FLOOR_Y + 1.95, z),
                       rot=(0, 0, side * 0.22), color=rgb(0.22, 0.14, 0.28), mat_id=2)
            mb.add_box((0.08, 1.40, d * 0.72), (face_x, FLOOR_Y + 1.05, z),
                       color=rgb(0.95, 0.68, 0.38) if (bi + (1 if side > 0 else 0)) % 2 == 0 else rgb(0.25, 0.78, 0.96), mat_id=5)

            # Iconic Protruding Vertical Neon Signs (blooms brilliantly in HDR!)
            if bi < 3:
                ncol = neon_palette[(bi * 2 + (0 if side < 0 else 1)) % len(neon_palette)]
                sign_x = face_x - side * 0.46
                sign_y = FLOOR_Y + 3.2 + (bi % 2) * 0.9
                # Dark steel sign frame
                mb.add_box((0.72, 1.65, 0.14), (sign_x, sign_y, z + 0.6), color=rgb(0.10, 0.11, 0.16), mat_id=4)
                # Glowing neon border & bars!
                mb.add_box((0.58, 1.48, 0.18), (sign_x, sign_y, z + 0.6), color=ncol, mat_id=6)
                # Horizontal neon accent tube above awning
                mb.add_box((0.08, 0.09, d * 0.80), (face_x - side * 0.56, FLOOR_Y + 2.04, z),
                           color=neon_palette[(bi + 1) % len(neon_palette)], mat_id=6)

    # Arched Vintage Streetlamps lining the curbs with warm glowing globes!
    for lz in (-0.8, -5.2, -9.4):
        for side in (-1, 1):
            lx = side * 3.85
            mb.add_tube_along_points([(lx, FLOOR_Y + 0.2, lz), (lx, FLOOR_Y + 3.55, lz), (lx - side * 0.75, FLOOR_Y + 3.65, lz)],
                                     radius=0.055, segs=8, color=rgb(0.22, 0.24, 0.30), mat_id=4)
            mb.add_sphere(0.17, 10, 8, pos=(lx - side * 0.75, FLOOR_Y + 3.48, lz), color=rgb(1.0, 0.80, 0.42), mat_id=5)

    # Distant Downtown Illuminated Skyscraper Skyline closing the horizon vista!
    skyline = [(-4.2, -16.8, 2.8, 11.5), (-1.4, -18.2, 2.5, 14.0), (1.6, -17.8, 2.6, 12.6), (4.5, -16.5, 2.9, 10.4)]
    for sx, sz, sw, sh in skyline:
        mb.add_box((sw, sh, 2.6), (sx, FLOOR_Y + sh * 0.5, sz), color=rgb(0.10, 0.12, 0.20), mat_id=0)
        # Rooftop spire & glowing beacon
        mb.add_tube_along_points([(sx, FLOOR_Y + sh, sz), (sx, FLOOR_Y + sh + 1.8, sz)], radius=0.05, segs=6, color=rgb(0.45, 0.48, 0.56), mat_id=4)
        mb.add_sphere(0.14, 8, 6, pos=(sx, FLOOR_Y + sh + 1.85, sz), color=rgb(1.0, 0.20, 0.36), mat_id=5)
        # Distant glowing horizon window strips
        for ry in range(2, 9, 2):
            mb.add_box((sw * 0.72, 0.22, 0.12), (sx, FLOOR_Y + ry * 1.25, sz + 1.32),
                       color=rgb(0.95, 0.78, 0.45) if ry % 4 == 0 else rgb(0.22, 0.85, 1.0), mat_id=5)

    return mb.export_data()


def build_room_canyon():
    """Dramatic Open Red Sandstone Canyon Gorge: towering stratified red-ochre canyon cliffs,
    iconic natural stone arch spanning the gorge, twisting turquoise river, and desert mesas!"""
    mb = MeshBuilder("room_canyon")
    rng = random.Random(99)
    FLOOR_Y = -1.65

    # Shimmering Turquoise Canyon River winding down the center of the gorge!
    mb.add_box((4.4, 0.10, 22.0), (0, FLOOR_Y - 0.05, -5.5), color=rgb(0.10, 0.34, 0.46), mat_id=3)

    def strata_col(co):
        band = math.sin(co.y * 3.4 + noise.noise(co * 0.35) * 1.4) * 0.5 + 0.5
        r = 0.52 + band * 0.24
        g = 0.21 + band * 0.14
        b = 0.12 + band * 0.07
        return rgb(r, g, b)

    # Sandy red-ochre canyon riverbanks flanking the water
    for side in (-1, 1):
        for iz in range(9):
            z = 2.0 - iz * 1.9
            mb.add_box((4.8, 0.36, 2.2), (side * (3.6 + math.sin(iz * 0.9) * 0.45), FLOOR_Y + 0.10, z),
                       color=rgb(0.60, 0.30, 0.17), mat_id=9, bevel=0.08, shade_fn=strata_col)

    # Towering Terraced Monument-Valley Red Sandstone Cliffs on Left & Right!
    for iz in range(8):
        z = 1.4 - iz * 1.95
        for side in (-1, 1):
            base_x = side * (5.2 + math.sin(iz * 1.2 + side) * 0.55)
            # Lower cliff tier
            h1 = 2.4 + rng.uniform(-0.3, 0.5)
            mb.add_box((2.8, h1, 2.3), (base_x, FLOOR_Y + h1 * 0.5, z),
                       rot=(0, rng.uniform(-0.18, 0.18), 0), color=rgb(0.62, 0.27, 0.14), mat_id=9, bevel=0.14, shade_fn=strata_col)
            # Upper dramatic stepped mesa tier
            h2 = 2.6 + rng.uniform(-0.4, 0.9)
            mb.add_box((2.4, h2, 2.0), (base_x + side * 0.95, FLOOR_Y + h1 + h2 * 0.45, z - 0.1),
                       rot=(0, rng.uniform(-0.15, 0.15), 0), color=rgb(0.72, 0.33, 0.16), mat_id=9, bevel=0.14, shade_fn=strata_col)

    # Iconic Natural Red-Rock Arch spanning dramatically across the canyon gorge!
    arch_pts = []
    for i in range(15):
        a = math.pi * (1.0 - i / 14.0)
        ax = math.cos(a) * 5.2
        ay = FLOOR_Y + 0.6 + math.sin(a) * 4.4
        az = -8.4 + math.sin(a * 2.0) * 0.4
        arch_pts.append((ax, ay, az))
    mb.add_tube_along_points(arch_pts, radius=0.68, segs=7, color=rgb(0.68, 0.30, 0.15), mat_id=9, smooth=False,
                             radius_fn=lambda t: 0.95 - math.sin(t * math.pi) * 0.38)

    # Distant Monument Valley flat-topped desert mesas on the warm horizon!
    for mx, mz, mw, mh in [(-6.5, -15.5, 4.8, 4.4), (0.8, -17.0, 5.2, 3.8), (7.2, -15.2, 4.6, 4.8)]:
        mb.add_cone(mw * 0.45, mw * 0.72, mh, segs=8, pos=(mx, FLOOR_Y + mh * 0.45, mz), rot=(math.pi * 0.5, 0, 0.3),
                    color=rgb(0.62, 0.28, 0.16), mat_id=9, smooth=False, noise_amp=0.22, noise_scale=0.5, shade_fn=strata_col)

    # Craggy red sandstone boulders near the riverbanks
    for bx, bz, rad in [(-2.6, -1.4, 0.58), (2.7, -2.2, 0.64), (-2.9, -4.8, 0.72), (2.5, -5.6, 0.54)]:
        mb.add_icosphere(rad, subdiv=1, pos=(bx, FLOOR_Y + rad * 0.42, bz), scale=(1.2, 0.85, 1.1),
                         color=rgb(0.58, 0.26, 0.14), mat_id=9, smooth=False, noise_amp=0.16, noise_scale=1.5, shade_fn=strata_col)

    return mb.export_data()


# ==============================================================================
# 4. FOUR NEW SCULPTED 3D HERO PROPS (Thunder, Footstep, Portal, Chest)
# ==============================================================================

def build_prop_thunder():
    """Sculpted Storm Cloud Cluster with jagged glowing golden-cyan 3D Lightning Bolt!"""
    mb = MeshBuilder("prop_thunder")
    # Billowing dark storm cloud puffs
    puffs = [
        (0.0, 0.48, 0.0, 0.46), (-0.48, 0.36, 0.06, 0.36), (0.48, 0.38, -0.05, 0.38),
        (-0.26, 0.62, -0.10, 0.32), (0.28, 0.60, 0.12, 0.34), (0.0, 0.36, 0.26, 0.32),
    ]
    for cx, cy, cz, r in puffs:
        mb.add_icosphere(r, subdiv=2, pos=(cx, cy, cz), scale=(1.15, 0.82, 0.92),
                         color=rgb(0.18, 0.21, 0.30), mat_id=0, smooth=True, noise_amp=0.05, noise_scale=2.2)
    # Jagged glowing 3D Lightning Bolt striking out of the storm cloud!
    bolt_pts = [(0.05, 0.36, 0.05), (-0.22, -0.04, 0.08), (0.16, -0.14, 0.02), (-0.18, -0.62, 0.06), (0.04, -0.96, 0.0)]
    mb.add_tube_along_points(bolt_pts, radius=0.11, segs=4, color=rgb(1.0, 0.92, 0.30), mat_id=5, smooth=False,
                             radius_fn=lambda t: 0.12 * (1.0 - t * 0.72))
    # Secondary crackle fork
    fork_pts = [(0.14, -0.14, 0.02), (0.42, -0.46, -0.05), (0.30, -0.68, -0.02)]
    mb.add_tube_along_points(fork_pts, radius=0.055, segs=4, color=rgb(0.45, 0.92, 1.0), mat_id=6, smooth=False,
                             radius_fn=lambda t: 0.06 * (1.0 - t * 0.75))
    return mb.export_data()


def build_prop_footstep():
    """Sturdy Leather Adventurer Boot poised over a textured stepping stone."""
    mb = MeshBuilder("prop_footstep")
    # Mossy stepping stone pad beneath
    mb.add_cone(0.68, 0.76, 0.18, segs=10, pos=(0, -0.74, 0), rot=(math.pi * 0.5, 0, 0.4), color=rgb(0.36, 0.38, 0.36), mat_id=0, smooth=False)
    # Heavy rubber tread sole
    mb.add_box((0.50, 0.14, 1.06), (0, -0.34, 0.06), color=rgb(0.10, 0.09, 0.12), mat_id=2, bevel=0.03)
    # Rich dark saddle-brown leather vamp & tall shaft
    mb.add_box((0.46, 0.30, 0.92), (0, -0.14, 0.08), color=rgb(0.34, 0.16, 0.07), mat_id=7, bevel=0.09, smooth=True)
    mb.add_cone(0.24, 0.21, 0.76, segs=12, pos=(0, 0.30, -0.18), rot=(-math.pi * 0.5 + 0.08, 0, 0), color=rgb(0.30, 0.14, 0.06), mat_id=7, smooth=True)
    mb.add_cone(0.26, 0.27, 0.16, segs=12, pos=(0, 0.66, -0.21), rot=(-math.pi * 0.5 + 0.08, 0, 0), color=rgb(0.46, 0.24, 0.11), mat_id=7, smooth=True)
    # Brass boot buckles / eyelets
    for y_l in (0.08, 0.26, 0.44):
        mb.add_box((0.26, 0.04, 0.06), (0, y_l, 0.08), color=rgb(0.88, 0.70, 0.26), mat_id=4)
    return mb.export_data()


def build_prop_portal():
    """Ancient Runic Stone Portal Archway framing a glowing shimmering dimensional vortex."""
    mb = MeshBuilder("prop_portal")
    # Carved stone base plinth
    mb.add_box((1.52, 0.22, 0.48), (0, -0.78, 0), color=rgb(0.30, 0.32, 0.40), mat_id=0, bevel=0.03)
    # Curved carved stone portal arch ring
    ring_pts = []
    for i in range(19):
        a = -0.35 + (i / 18.0) * (math.pi + 0.70)
        ring_pts.append((math.cos(a) * 0.68, -0.12 + math.sin(a) * 0.80, 0))
    mb.add_tube_along_points(ring_pts, radius=0.14, segs=6, color=rgb(0.34, 0.36, 0.46), mat_id=0, smooth=False)
    # Glowing carved arcane runes dotted around the stone arch!
    for i in range(7):
        a = 0.25 + (i / 6.0) * (math.pi - 0.50)
        mb.add_box((0.08, 0.08, 0.28), (math.cos(a) * 0.68, -0.12 + math.sin(a) * 0.80, 0),
                   rot=(0, 0, a), color=rgb(0.32, 0.94, 1.0), mat_id=6)
    # Shimmering dimensional vortex inner oval core!
    mb.add_sphere(0.56, 18, 12, pos=(0, -0.02, 0), scale=(0.95, 1.12, 0.14), color=rgb(0.38, 0.82, 1.0), mat_id=6, smooth=True)
    mb.add_sphere(0.32, 14, 10, pos=(0, -0.02, 0), scale=(0.9, 1.05, 0.22), color=rgb(0.86, 0.58, 1.0), mat_id=5, smooth=True)
    return mb.export_data()


def build_prop_chest():
    """Iron-Bound Oak Treasure Chest with ajar vaulted lid revealing glowing gold coins inside!"""
    mb = MeshBuilder("prop_chest")
    # Main wooden chest base box
    mb.add_box((1.12, 0.58, 0.74), (0, -0.30, 0), color=rgb(0.46, 0.25, 0.12), mat_id=1, bevel=0.03)
    # Iron reinforcing straps around base
    for sx in (-0.42, 0.42):
        mb.add_box((0.12, 0.61, 0.78), (sx, -0.30, 0), color=rgb(0.28, 0.30, 0.36), mat_id=4, bevel=0.015)
    # Golden keyhole lock plate on front
    mb.add_box((0.20, 0.22, 0.08), (0, -0.08, 0.39), color=rgb(0.94, 0.74, 0.22), mat_id=4, bevel=0.02)
    # Gleaming glowing pile of gold treasure peeking out of the chest!
    mb.add_sphere(0.48, 14, 10, pos=(0, 0.02, 0), scale=(1.05, 0.42, 0.68), color=rgb(1.0, 0.84, 0.22), mat_id=5, smooth=False)
    for gx, gz in [(-0.28, 0.12), (0.24, 0.10), (0.0, 0.18), (-0.12, -0.08), (0.18, -0.10)]:
        mb.add_cone(0.09, 0.09, 0.05, segs=8, pos=(gx, 0.16, gz), rot=(math.pi * 0.4, 0.3, 0), color=rgb(1.0, 0.90, 0.35), mat_id=5)
    # Vaulted oak & iron lid swung dramatically open (+38 deg back)!
    lid_pos = (0, 0.28, -0.26)
    lid_rot = (-0.65, 0, 0)
    mb.add_box((1.14, 0.32, 0.76), lid_pos, rot=lid_rot, color=rgb(0.50, 0.28, 0.13), mat_id=1, bevel=0.06)
    for sx in (-0.42, 0.42):
        mb.add_box((0.12, 0.35, 0.80), (sx, lid_pos[1], lid_pos[2]), rot=lid_rot, color=rgb(0.30, 0.32, 0.38), mat_id=4, bevel=0.015)
    return mb.export_data()


def main():
    reset_scene()
    builders = {
        "room_studio": build_room_studio,
        "room_hall": build_room_hall,
        "room_cave": build_room_cave,
        "room_meadow": build_room_meadow,
        "room_canyon": build_room_canyon,
        "room_city": build_room_city,
        "prop_explosion": build_prop_explosion,
        "prop_pickup": build_prop_pickup,
        "prop_jump": build_prop_jump,
        "prop_laser": build_prop_laser,
        "prop_hit": build_prop_hit,
        "prop_powerup": build_prop_powerup,
        "prop_ui_blip": build_prop_ui_blip,
        "prop_whoosh": build_prop_whoosh,
        "prop_thunder": build_prop_thunder,
        "prop_footstep": build_prop_footstep,
        "prop_portal": build_prop_portal,
        "prop_chest": build_prop_chest,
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
        print(f"  {name:16s}: {vc:5d} verts, {tris:5d} tris, raw={len(raw)//1024:3d}KB -> gz={len(gz)//1024:2d}KB")

    print(f"TOTAL: {total_tris} tris, raw={total_raw/1024:.1f}KB, gz={total_gz/1024:.1f}KB")

    lines = [
        "// Auto-generated by Blender 5.2.3 LTS (tools/build-foley-meshes.py).",
        "// Contains 3 sculpted 3D acoustic rooms (Small Studio, Concert Hall, Stone Cave)",
        "// and 8 sculpted 3D hero props as gzipped quantized Int16/Int8 WebGL2 geometry.",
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
        "  let off = 8;",
        "  const posI16 = new Int16Array(dv.buffer, off, vc * 3); off += vc * 3 * 2;",
        "  const normI8 = new Int8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "  const colU8 = new Uint8Array(dv.buffer, off, vc * 3); off += vc * 3;",
        "  const matU8 = new Uint8Array(dv.buffer, off, vc); off += vc;",
        "  const indices = new Uint16Array(ic);",
        "  for (let i = 0; i < ic; i++) indices[i] = dv.getUint16(off + i * 2, true);",
        "  const positions = new Float32Array(vc * 3);",
        "  const normals = new Float32Array(vc * 3);",
        "  for (let i = 0; i < vc * 3; i++) {",
        "    positions[i] = posI16[i] * 0.001;",
        "    normals[i] = normI8[i] / 127.0;",
        "  }",
        "  return { vc, ic, positions, normals, colors: colU8, mats: matU8, indices };",
        "}",
        "",
        "let cachedMeshes = null;",
        "export async function loadFoleyMeshes() {",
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
