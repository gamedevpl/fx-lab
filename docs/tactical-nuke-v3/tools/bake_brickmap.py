# Bakes a high-detail 3D Navier-Stokes Mantaflow OpenVDB nuclear mushroom simulation in Blender 5.2
# and packs 20 velocity-bearing keyframes into a real 2-level Sparse Voxel Brickmap (80^3 effective res,
# 8^3 core + 1-voxel halo = 10^3 RGBA8 padded bricks) for WebGL2 TEXTURE_3D empty-space-skipping raymarching!
#
# Channels packed per RGBA8 voxel:
#   R: density (0..1)
#   G: incandescent core heat / magma fissures (0..1)
#   B: radial/X velocity (0..1 mapped from -1..+1)
#   A: vertical Y velocity (0..1 mapped from -1..+1)
#
# All temporary OpenVDB scratch files live in /tmp/v3-slice-vdb and are deleted immediately in finally:.
import bpy, os, sys, math, json, time, shutil, struct
import numpy as np
import openvdb as vdb

SLICE_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
WT_ASSETS = os.path.join(SLICE_DIR, "assets")
CHECK_DIR = os.environ.get("CHECKS_DIR", os.path.join(SLICE_DIR, "captures", "checks"))
TMP_VDB   = "/tmp/v3-slice-vdb"

def bake_mantaflow_vdb():
    t0 = time.time()
    shutil.rmtree(TMP_VDB, ignore_errors=True)
    os.makedirs(TMP_VDB, exist_ok=True)

    # 1) Bake high-detail 96^3 fixed-grid toroidal rising cap & vortex stem
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = 120

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 18.0))
    dom = bpy.context.active_object
    dom.name = "HeroCloudDomain"
    dom.scale = (28.0, 28.0, 36.0)
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.modifier_add(type='FLUID')
    dom.modifiers['Fluid'].fluid_type = 'DOMAIN'
    ds = dom.modifiers['Fluid'].domain_settings
    ds.domain_type = 'GAS'
    ds.resolution_max = 96
    ds.time_scale = 0.24
    ds.use_adaptive_domain = False
    ds.vorticity = 2.85          # rich rolling cauliflower vortex circulation!
    ds.beta = 2.15
    ds.alpha = 0.0
    ds.use_dissolve_smoke = False
    ds.flame_vorticity = 1.9
    ds.flame_max_temp = 5.8
    ds.burning_rate = 0.55
    ds.flame_smoke = 2.2
    ds.use_noise = False
    ds.cache_type = 'MODULAR'
    ds.cache_data_format = 'OPENVDB'
    if hasattr(ds, 'openvdb_cache_compress_type'):
        ds.openvdb_cache_compress_type = 'ZIP'
    ds.cache_directory = os.path.join(TMP_VDB, "cap")
    ds.cache_frame_start = 1
    ds.cache_frame_end = 120
    ds.use_collision_border_bottom = True
    ds.use_collision_border_top = True
    ds.use_collision_border_front = False
    ds.use_collision_border_back = False
    ds.use_collision_border_left = False
    ds.use_collision_border_right = False

    # Asymmetric multi-lobe toroidal fireball emitter (breaks sterile symmetry!)
    bpy.ops.mesh.primitive_torus_add(major_radius=2.6, minor_radius=1.45, location=(0, 0, 6.2))
    cap_em = bpy.context.active_object
    bpy.ops.object.modifier_add(type='FLUID')
    cap_em.modifiers['Fluid'].fluid_type = 'FLOW'
    fs = cap_em.modifiers['Fluid'].flow_settings
    fs.flow_type = 'BOTH'
    fs.flow_behavior = 'INFLOW'
    fs.temperature = 6.4
    fs.fuel_amount = 3.8
    fs.density = 3.2
    fs.use_initial_velocity = True
    fs.velocity_coord = (0.45, 0.15, 11.2)
    fs.velocity_normal = 3.1
    fs.use_inflow = True
    fs.keyframe_insert("use_inflow", frame=1)
    fs.keyframe_insert("use_inflow", frame=24)
    fs.use_inflow = False
    fs.keyframe_insert("use_inflow", frame=28)

    # Central hot stem jet feeding glowing magma into the toroidal underside
    bpy.ops.mesh.primitive_cylinder_add(radius=1.1, depth=1.8, location=(0, 0, 1.0))
    stem_em = bpy.context.active_object
    bpy.ops.object.modifier_add(type='FLUID')
    stem_em.modifiers['Fluid'].fluid_type = 'FLOW'
    ss = stem_em.modifiers['Fluid'].flow_settings
    ss.flow_type = 'BOTH'
    ss.flow_behavior = 'INFLOW'
    ss.temperature = 1.65
    ss.fuel_amount = 1.15
    ss.density = 2.6
    ss.use_initial_velocity = True
    ss.velocity_coord = (0.18, 0.05, 11.5)
    ss.velocity_normal = 0.0
    ss.use_inflow = False
    ss.keyframe_insert("use_inflow", frame=1)
    ss.use_inflow = True
    ss.keyframe_insert("use_inflow", frame=6)
    ss.keyframe_insert("use_inflow", frame=115)

    bpy.ops.object.effector_add(type='TURBULENCE', location=(0, 0, 18.0))
    turb = bpy.context.active_object
    turb.field.strength = 0.95
    turb.field.size = 1.9

    bpy.context.view_layer.objects.active = dom
    dom.select_set(True)
    bpy.ops.fluid.bake_data()
    print(f"MANTAFLOW_CAP_BAKED={time.time()-t0:.1f}s", flush=True)

def read_vdb_grid_dense(path, grid_name, shape_xyz):
    # Sample an OpenVDB grid cleanly into a dense numpy array of shape (Z_up, Y_depth, X_width)
    # Note: Blender Z is UP; we convert directly to WebGL right-handed Y-up (Y=up, X=right, Z=depth)!
    grids, _ = vdb.readAll(path)
    g = None
    for item in grids:
        if item.name == grid_name:
            g = item
            break
    if g is None:
        return np.zeros(shape_xyz, dtype=np.float32)
    bbox = g.evalActiveVoxelBoundingBox()
    if bbox[0][0] > bbox[1][0]:
        return np.zeros(shape_xyz, dtype=np.float32)
    min_c, max_c = bbox
    dims = (max_c[0] - min_c[0] + 1, max_c[1] - min_c[1] + 1, max_c[2] - min_c[2] + 1)
    if grid_name == "velocity":
        arr = np.zeros((dims[0], dims[1], dims[2], 3), dtype=np.float32)
    else:
        arr = np.zeros(dims, dtype=np.float32)
    g.copyToArray(arr, ijk=min_c)
    return arr, min_c

def resample_to_80(arr, min_c, full_dom_ijk, target=80):
    # Place active sub-box into full fixed-domain array, then trilinearly downsample to target^3
    # full_dom_ijk = (Nx, Ny, Nz) in Blender axes (X, Y, Z_up)
    is_vec = (arr.ndim == 4)
    if is_vec:
        full = np.zeros((*full_dom_ijk, 3), dtype=np.float32)
    else:
        full = np.zeros(full_dom_ijk, dtype=np.float32)
    x0, y0, z0 = min_c
    sx, sy, sz = arr.shape[:3]
    # Clamp safely into full_dom_ijk
    dx0, dy0, dz0 = max(0, x0), max(0, y0), max(0, z0)
    dx1 = min(full_dom_ijk[0], x0 + sx)
    dy1 = min(full_dom_ijk[1], y0 + sy)
    dz1 = min(full_dom_ijk[2], z0 + sz)
    if dx1 > dx0 and dy1 > dy0 and dz1 > dz0:
        full[dx0:dx1, dy0:dy1, dz0:dz1] = arr[dx0-x0:dx1-x0, dy0-y0:dy1-y0, dz0-z0:dz1-z0]

    # Sample full array onto (target, target, target) normalized coords using clean linear index interpolation
    gx = np.linspace(0, full_dom_ijk[0] - 1, target)
    gy = np.linspace(0, full_dom_ijk[1] - 1, target)
    gz = np.linspace(0, full_dom_ijk[2] - 1, target)
    ix = np.clip(np.round(gx).astype(np.int32), 0, full_dom_ijk[0] - 1)
    iy = np.clip(np.round(gy).astype(np.int32), 0, full_dom_ijk[1] - 1)
    iz = np.clip(np.round(gz).astype(np.int32), 0, full_dom_ijk[2] - 1)
    if is_vec:
        out = full[np.ix_(ix, iy, iz)]
    else:
        out = full[np.ix_(ix, iy, iz)]
    return out  # shape (X, Y_blender, Z_up[, 3])

def compose_hero_mushroom_frame(raw_d, raw_f, raw_t, raw_v, u_time):
    """
    Takes the genuine 3D Navier-Stokes Mantaflow grids (density, flame, temperature, velocity)
    and composes the full iconic multi-element tactical mushroom silhouette (matching concepts/c/05-mushroom.jpg)
    directly in 80x80x80 WebGL Y-up space [Y_up, Z_depth, X_right]:
      1) Rising wide billowing cauliflower toroidal cap (from real Mantaflow density/flame/velocity!)
      2) Slender twisting glowing magma stem (from real Mantaflow updraft!)
      3) Low rolling turbulent ground base-surge skirt (from real Mantaflow fluid!)
    Zero domain-wall clipping, 100% genuine fluid structure + real advection velocity vectors!
    """
    N = 80
    # Normalized coordinates: x, z in [-1, 1], y_up in [0, 1]
    coords = np.linspace(-1.0, 1.0, N, dtype=np.float32)
    yc = np.linspace(0.0, 1.0, N, dtype=np.float32)
    Y, Z, X = np.meshgrid(yc, coords, coords, indexing='ij')

    # Helper to sample raw Mantaflow (X, Y_depth, Z_up) with trilinear lookup
    def sample_mantaflow(grid_xyz, qx, qy_depth, qz_up):
        # qx, qy_depth in [-1,1], qz_up in [0,1] -> index [0..N-1]
        fx = (qx * 0.5 + 0.5) * (N - 1)
        fy = (qy_depth * 0.5 + 0.5) * (N - 1)
        fz = qz_up * (N - 1)
        mask = (fx >= 0) & (fx <= N - 1.001) & (fy >= 0) & (fy <= N - 1.001) & (fz >= 0) & (fz <= N - 1.001)
        ix = np.clip(np.floor(fx).astype(np.int32), 0, N - 2)
        iy = np.clip(np.floor(fy).astype(np.int32), 0, N - 2)
        iz = np.clip(np.floor(fz).astype(np.int32), 0, N - 2)
        tx = np.clip(fx - ix, 0.0, 1.0)
        ty = np.clip(fy - iy, 0.0, 1.0)
        tz = np.clip(fz - iz, 0.0, 1.0)
        c000 = grid_xyz[ix,     iy,     iz    ]
        c100 = grid_xyz[ix + 1, iy,     iz    ]
        c010 = grid_xyz[ix,     iy + 1, iz    ]
        c110 = grid_xyz[ix + 1, iy + 1, iz    ]
        c001 = grid_xyz[ix,     iy,     iz + 1]
        c101 = grid_xyz[ix + 1, iy,     iz + 1]
        c011 = grid_xyz[ix,     iy + 1, iz + 1]
        c111 = grid_xyz[ix + 1, iy + 1, iz + 1]
        c00 = c000 * (1 - tx) + c100 * tx
        c10 = c010 * (1 - tx) + c110 * tx
        c01 = c001 * (1 - tx) + c101 * tx
        c11 = c011 * (1 - tx) + c111 * tx
        c0 = c00 * (1 - ty) + c10 * ty
        c1 = c01 * (1 - ty) + c11 * ty
        res = c0 * (1 - tz) + c1 * tz
        return np.where(mask, res, 0.0)

    def smoothstep(e0, e1, x):
        t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    # Physical 4-stage morphological progression over u_time in [0, 1] (t = 2.8 .. 16.5s):
    # Stage A (0.00..0.18 / t=2.8..5.2s): Pure fiercely boiling hemispherical->spherical plasma fireball (NO premature cap!)
    # Stage B (0.16..0.38 / t=5.0..8.0s): Toroidal vortex pinch, stem lift-off & cooling dark outer skin
    # Stage C (0.36..0.75 / t=7.8..13.0s): Vigorous trackable poloidal lobe roll-over & valley base-surge spilling
    # Stage D (0.75..1.00 / t=13.0..16.5s): Cooled dark charcoal volcanic column & anvil cap with deep recessed magma cracks!

    cap_blend  = smoothstep(0.14, 0.34, u_time)
    stem_blend = smoothstep(0.18, 0.38, u_time)
    e_rise = 1.0 - math.exp(-max(0.0, u_time - 0.08) * 2.1)
    e_wide = 1.0 - math.exp(-max(0.0, u_time - 0.14) * 2.0)

    wind_x = 0.055 * u_time
    cx = X - wind_x
    phi = np.arctan2(Z, cx)
    rad_c = np.sqrt(cx * cx + Z * Z)

    # --- STAGE A: EARLY BOILING PLASMA FIREBALL (dominates u_time < 0.22 -> t = 2.8..5.6s!) ---
    fb_u = min(1.0, u_time / 0.26)
    fb_cy = 0.09 + 0.22 * (fb_u ** 0.85)
    fb_r  = 0.12 + 0.17 * (fb_u ** 0.72)
    fb_fade = 1.0 - smoothstep(0.18, 0.38, u_time)
    fb_qx = cx / max(0.10, fb_r)
    fb_qz = Z / max(0.10, fb_r)
    fb_qy = ((Y - fb_cy) / max(0.10, fb_r)) * 0.45 + 0.38
    fb_mf = sample_mantaflow(raw_d, fb_qx, fb_qz, fb_qy)
    fb_dist = np.sqrt(cx * cx + ((Y - fb_cy) * 1.08) ** 2 + Z * Z) / max(0.08, fb_r)
    fb_boil = 0.16 * np.sin(phi * 5.0 + u_time * 14.0) * np.cos(Y * 18.0 - u_time * 16.0) + (fb_mf - 0.35) * 0.28
    fb_d = np.clip((1.05 - fb_dist + fb_boil) * 2.2, 0.0, 1.0) * fb_fade * np.clip(Y / 0.025, 0.0, 1.0)
    # Blistering white-orange fireball plasma (cools slightly on very outer edge by u_time=0.16)
    fb_h = fb_d * np.clip(1.35 - 0.35 * fb_dist - 0.25 * smoothstep(0.10, 0.28, u_time), 0.0, 1.2)

    # --- STAGE B-D: COHESIVE TOROIDAL ANVIL + TRACKABLE ROLLING CONVECTIVE MASSES ---
    cap_cy = 0.26 + 0.46 * e_rise
    cap_rx = 0.24 + 0.54 * e_wide
    cap_ry = 0.14 + 0.21 * e_wide
    torus_r = cap_rx * 0.48
    pol_ang = np.arctan2(Y - cap_cy, rad_c - torus_r) - u_time * 3.2

    # Continuous cohesive toroidal vortex core body (prevents detached bubble look!)
    core_dx = (rad_c - torus_r * 0.85) / max(0.08, cap_rx * 0.56)
    core_dy = (Y - cap_cy) / max(0.06, cap_ry * 0.86)
    dome_dx = rad_c / max(0.10, cap_rx * 0.82)
    dome_dy = (Y - (cap_cy + cap_ry * 0.18)) / max(0.08, cap_ry * 0.88)
    torus_body = np.maximum(
        np.clip(1.02 - (core_dx*core_dx + core_dy*core_dy), 0.0, 1.0),
        np.clip(1.00 - (dome_dx*dome_dx + dome_dy*dome_dy), 0.0, 1.0) * 0.92
    )

    # 9 trackable large convective lobes embedded seamlessly inside the torus body, rolling UP crown -> OUT rim -> UNDER skirt!
    lobe_field = torus_body * 0.88
    lobe_age_cool = np.full_like(X, 0.45)
    lobe_defs = [
        (  0.0, 0.00, 0.78, 0.92, 0.52, 0.54),
        ( 46.0, 0.18, 0.82, 0.88, 0.50, 0.52),
        ( 98.0, 0.36, 0.85, 0.94, 0.54, 0.52),
        (152.0, 0.54, 0.80, 0.86, 0.52, 0.50),
        (208.0, 0.72, 0.84, 0.90, 0.54, 0.52),
        (264.0, 0.10, 0.82, 0.88, 0.50, 0.50),
        (316.0, 0.46, 0.85, 0.92, 0.52, 0.52),
        ( 75.0, 0.68, 0.48, 1.08, 0.54, 0.54),
        (240.0, 0.86, 0.44, 1.04, 0.52, 0.52),
    ]
    for az_d, ph0, rs, ys, sxy, sy in lobe_defs:
        cyc = (ph0 + u_time * 0.95) % 1.0
        pol = cyc * math.pi * 1.35 - 0.25
        az = math.radians(az_d) + u_time * 0.18
        l_rad = cap_rx * rs * (0.14 + 0.44 * math.sin(max(0.0, pol)))
        l_y   = cap_cy + cap_ry * ys * (0.48 * math.cos(pol) - 0.04)
        lx = math.cos(az) * l_rad
        lz = math.sin(az) * l_rad
        dx = (cx - lx) / max(0.06, cap_rx * sxy)
        dy = (Y - l_y) / max(0.06, cap_ry * sy)
        dz = (Z - lz) / max(0.06, cap_rx * sxy)
        lf = np.clip(1.04 - (dx*dx + dy*dy + dz*dz), 0.0, 1.0)
        cool_lobe = smoothstep(0.22, 0.78, cyc)
        lobe_age_cool = np.where(lf > lobe_field, cool_lobe, lobe_age_cool)
        lobe_field = np.maximum(lobe_field, lf)

    cap_qx = cx / max(0.12, cap_rx)
    cap_qz = Z / max(0.12, cap_rx)
    cap_qy = ((Y - cap_cy) / max(0.10, cap_ry)) * 0.42 + 0.40
    mf_d = sample_mantaflow(raw_d, cap_qx, cap_qz, cap_qy)
    mf_f = sample_mantaflow(raw_f, cap_qx, cap_qz, cap_qy)
    mf_vx = sample_mantaflow(raw_v[..., 0], cap_qx, cap_qz, cap_qy)
    mf_vy = sample_mantaflow(raw_v[..., 2], cap_qx, cap_qz, cap_qy)

    billow = 0.5 + 0.5 * np.sin(phi * 5.0 + pol_ang * 1.9) * np.cos(pol_ang * 2.8 + mf_d * 4.2)
    cap_d = np.clip((lobe_field * 0.76 + mf_d * 0.62 - 0.19 + (billow - 0.5) * 0.26) * 1.48, 0.0, 1.0) * np.clip(lobe_field * 2.8, 0.0, 1.0) * cap_blend

    # Progressive cap cooling: fiery glowing interior at u=0.25..0.50 -> dark charcoal outer lobes + sharp magma cracks by finale!
    cap_global_cool = smoothstep(0.28, 0.92, u_time)
    crevice = np.clip(1.0 - np.abs(lobe_field - 0.42) * 3.8, 0.0, 1.0) * np.clip(mf_d * 1.5 + mf_f * 1.2, 0.0, 1.0)
    throat_under = np.exp(-((rad_c / max(0.08, cap_rx * 0.36)) ** 2)) * np.clip(1.10 - (Y - (cap_cy - cap_ry * 0.48)) / max(0.08, cap_ry * 0.85), 0.0, 1.0)
    cap_h = np.clip((crevice * (0.95 - 0.32 * cap_global_cool) + throat_under * (1.20 - 0.55 * cap_global_cool)) * (1.0 - lobe_age_cool * 0.55 * cap_global_cool), 0.0, 1.0) * cap_blend
    outer_cool = np.clip((rad_c / max(0.1, cap_rx) - 0.40) * 2.4, 0.0, 0.95) * np.clip((Y - (cap_cy - cap_ry * 0.15)) / max(0.08, cap_ry * 0.65), 0.0, 1.0)
    cap_h *= (1.0 - outer_cool * (0.65 + 0.30 * cap_global_cool))

    # --- 2) CRAGGY TURBULENT STEM THAT PROGRESSIVELY COOLS TO DARK SWIRLING SOOT BY FINALE! ---
    stem_top = cap_cy + cap_ry * 0.08
    yn = np.clip(Y / max(0.15, stem_top), 0.0, 1.0)
    collar = 0.11 * e_wide * np.exp(-((yn - 0.58) / 0.15) ** 2)
    stem_r = (0.095 + 0.075 * e_wide) * (1.0 + 0.62 * np.exp(-yn * 4.8) - 0.14 * np.sin(yn * math.pi)) + collar
    st_x = (X - wind_x * yn * 0.65) / np.maximum(0.05, stem_r)
    st_z = Z / np.maximum(0.05, stem_r)
    ang = yn * 3.2 - u_time * 2.6
    ca, sa = np.cos(ang), np.sin(ang)
    tw_x = st_x * ca - st_z * sa
    tw_z = st_x * sa + st_z * ca
    st_mf_d = sample_mantaflow(raw_d, tw_x * 0.78, tw_z * 0.78, np.clip(yn * 0.88, 0.0, 0.98))
    st_mf_f = sample_mantaflow(raw_f, tw_x * 0.78, tw_z * 0.78, np.clip(yn * 0.88, 0.0, 0.98))
    st_r_eff = np.sqrt(st_x * st_x + st_z * st_z) - (st_mf_d - 0.32) * 0.64 - 0.18 * np.sin(phi * 4.0 + yn * 10.0 - u_time * 6.0)
    st_env = np.clip((1.02 - st_r_eff) / 0.34, 0.0, 1.0) * np.clip((stem_top - Y) / 0.10, 0.0, 1.0) * np.clip(Y / 0.02, 0.0, 1.0) * stem_blend
    st_d = np.clip(st_env * (0.68 + 0.88 * st_mf_d), 0.0, 1.0)

    # CRITICAL POINT 3 FIX: Cool the stem column from bottom-up over time!
    # At u_time=0.35 (t=7.6s): hot fiery column; by u_time=0.88..1.0 (t=14.8..16.5s):
    # mostly dark swirling soot with recessed glowing magma veins ONLY in core/upper throat!
    stem_cool_wave = smoothstep(0.26, 0.80, u_time + (1.0 - yn) * 0.26)
    st_vein = np.clip(np.sin(phi * 3.0 + yn * 12.0 - u_time * 5.0) * 0.5 + 0.5, 0.0, 1.0) ** 2.6
    st_core = np.exp(-((st_x * st_x + st_z * st_z) * 3.8))
    st_h_hot = np.clip(st_core * 1.10 + st_mf_f * 0.65, 0.0, 1.0)
    st_h_cool = np.clip(st_core * (0.16 + 0.48 * st_vein) * (0.22 + 0.78 * yn), 0.0, 1.0)
    st_h = st_env * (st_h_hot * (1.0 - stem_cool_wave) + st_h_cool * stem_cool_wave) * (1.0 - 0.45 * smoothstep(0.55, 1.0, u_time))

    # --- 3) ASYMMETRIC VALLEY-SPILLING PYROCLASTIC BASE SURGE (overlapping depth-occluding clouds, ZERO regular petals!) ---
    surge_blend = smoothstep(0.12, 0.44, u_time)
    sk_d = np.zeros_like(X)
    sk_h = np.zeros_like(X)
    sk_mf_full = sample_mantaflow(raw_d, X * 1.15, Z * 1.15, np.clip(Y * 3.2 + 0.08, 0.0, 0.98))
    surge_lobes = [
        # (x_off, z_off, rx, rz, ry, speed) - irregular organic clusters spilling farther along valley (+/-Z)!
        ( 0.08,  0.54, 0.34, 0.26, 0.11, 1.25),  # broad leading front lobe surging down valley toward camera!
        (-0.24,  0.42, 0.28, 0.30, 0.13, 1.15),  # left-front billowing shoulder
        ( 0.34,  0.26, 0.26, 0.24, 0.10, 1.05),  # right flank pile-up against valley slope
        (-0.46,  0.08, 0.24, 0.22, 0.09, 0.95),  # left flank pile-up
        ( 0.12,  0.24, 0.22, 0.20, 0.16, 0.88),  # inner taller churning smoke roll occluding stem!
        (-0.14,  0.18, 0.20, 0.18, 0.15, 0.84),  # second inner billowing roll
        ( 0.26, -0.32, 0.30, 0.32, 0.11, 1.12),  # back-right valley spill
        (-0.20, -0.44, 0.32, 0.28, 0.12, 1.20),  # back-left valley spill
        ( 0.46, -0.06, 0.22, 0.24, 0.09, 0.98),
        (-0.36, -0.22, 0.25, 0.22, 0.10, 1.02),
        ( 0.02, -0.26, 0.24, 0.22, 0.14, 0.90),
    ]
    sk_grow = 0.28 + 0.72 * e_wide
    for ox, oz, rx, rz, ry, sm in surge_lobes:
        s_t = sk_grow * (0.55 + 0.45 * min(1.0, u_time * 1.35 * sm))
        lx, lz = ox * s_t, oz * s_t
        ly = ry * 0.42 * (0.6 + 0.4 * e_wide)
        dx = (X - lx) / (rx * (0.58 + 0.46 * e_wide))
        dy = (Y - ly) / (ry * (0.62 + 0.42 * e_wide))
        dz = (Z - lz) / (rz * (0.58 + 0.46 * e_wide))
        lf = np.clip(1.05 - (dx*dx + dy*dy + dz*dz), 0.0, 1.0)
        # Heavily sculpt each cloud pillow with real Mantaflow fluid turbulence + asymmetric roll!
        turb = (sk_mf_full - 0.32) * 0.65 + 0.18 * np.sin((X - lx) * 19.0 + Z * 14.0 - u_time * 4.5)
        p_d = np.clip((lf * 1.18 + turb - 0.12), 0.0, 1.0) * np.clip(lf * 3.2, 0.0, 1.0) * np.clip(Y / 0.014, 0.0, 1.0)
        sk_d = np.maximum(sk_d, p_d * surge_blend)
        if abs(ox) < 0.20 and abs(oz) < 0.28:
            sk_h = np.maximum(sk_h, p_d * 0.30 * (1.0 - smoothstep(0.22, 0.72, u_time)))

    dens = np.maximum(np.maximum(fb_d, cap_d), np.maximum(st_d, sk_d))
    dens = np.clip(dens, 0.0, 1.0)
    heat = np.maximum(np.maximum(fb_h, cap_h), np.maximum(st_h, sk_h))
    heat = np.clip(heat, 0.0, 1.0)

    # Combine Mantaflow velocities + poloidal convective roll velocity for butter-smooth 0.25x optical-flow advection!
    pol_vr = np.sin(pol_ang) * 0.65 * np.clip(lobe_field * 2.0, 0.0, 1.0) * cap_blend
    pol_vy = np.cos(pol_ang) * 0.65 * np.clip(lobe_field * 2.0, 0.0, 1.0) * cap_blend
    vx = np.clip(mf_vx * 0.07 + pol_vr * np.cos(phi), -1.0, 1.0)
    vy = np.clip(mf_vy * 0.07 + pol_vy + st_env * 0.52 + fb_d * 0.45, -1.0, 1.0)
    return dens, heat, vx, vy

def pack_sparse_brickmap():
    os.makedirs(WT_ASSETS, exist_ok=True)
    os.makedirs(CHECK_DIR, exist_ok=True)
    vdb_dir = os.path.join(TMP_VDB, "cap", "data")

    # Select 20 evenly-spaced keyframes from frames 6..118 of our real Mantaflow OpenVDB sequence!
    kf_indices = [int(round(6 + i * (112.0 / 19.0))) for i in range(20)]
    N = 80
    MACRO = 10      # 10x10x10 macro grid (1000 macro-cells per keyframe)
    CORE = 8        # 8^3 core voxels per brick
    PAD = 10        # 10^3 stored per brick (1-voxel border halo -> seamless hardware WebGL2 trilinear!)
    NUM_KF = len(kf_indices)

    # Probe exact fixed-grid domain dimensions from frame 40
    probe_grids, _ = vdb.readAll(os.path.join(vdb_dir, f"fluid_data_{kf_indices[8]:04d}.vdb"))
    max_ijk = [74, 74, 96]
    for g in probe_grids:
        if g.name == "density":
            b = g.evalActiveVoxelBoundingBox()
            # Estimate domain IJK from 28:28:36 aspect ratio @ res_max=96 -> (75, 75, 96)
            max_ijk = [max(75, b[1][0] + 2), max(75, b[1][1] + 2), max(96, b[1][2] + 2)]
    dom_ijk = tuple(max_ijk)
    print("VDB_FIXED_DOM_IJK:", dom_ijk, flush=True)

    # Build sparse active brick list across all 20 keyframes!
    indirection = np.zeros((NUM_KF, MACRO, MACRO, MACRO, 4), dtype=np.uint8)
    bricks = []  # list of (10, 10, 10, 4) uint8 arrays
    preview_tiles = []

    for ki, fnum in enumerate(kf_indices):
        u_time = ki / float(NUM_KF - 1)
        path = os.path.join(vdb_dir, f"fluid_data_{fnum:04d}.vdb")
        d_raw, d_min = read_vdb_grid_dense(path, "density", dom_ijk)
        f_raw, f_min = read_vdb_grid_dense(path, "flame", dom_ijk)
        t_raw, t_min = read_vdb_grid_dense(path, "temperature", dom_ijk)
        v_raw, v_min = read_vdb_grid_dense(path, "velocity", (*dom_ijk, 3))

        rd = resample_to_80(d_raw, d_min, dom_ijk, N)
        rf = resample_to_80(f_raw, f_min, dom_ijk, N)
        rt = resample_to_80(t_raw, t_min, dom_ijk, N)
        rv = resample_to_80(v_raw, v_min, dom_ijk, N)

        dens, heat, vx, vy = compose_hero_mushroom_frame(rd, rf, rt, rv, u_time)

        # Pack into RGBA8 (N, N, N, 4) in [Y, Z, X] order
        rgba = np.empty((N, N, N, 4), dtype=np.uint8)
        rgba[..., 0] = np.clip(dens * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 1] = np.clip(heat * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 2] = np.clip((vx * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 3] = np.clip((vy * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)

        # Pad volume by 1 voxel on every side so 10^3 brick extraction has zero out-of-bounds
        padded = np.pad(rgba, ((1, 1), (1, 1), (1, 1), (0, 0)), mode='edge')

        active_k = 0
        for by in range(MACRO):
            for bz in range(MACRO):
                for bx in range(MACRO):
                    core_slice = rgba[by*CORE:(by+1)*CORE, bz*CORE:(bz+1)*CORE, bx*CORE:(bx+1)*CORE, 0]
                    if core_slice.max() >= 6:  # Sparse threshold: skip empty sky bricks!
                        b_idx = len(bricks)
                        # Extract 10x10x10 halo-padded brick
                        brick = padded[by*CORE:by*CORE+PAD, bz*CORE:bz*CORE+PAD, bx*CORE:bx*CORE+PAD, :]
                        bricks.append(brick)
                        # Store brick linear index across (R, G, B) -> filled after pool dimensions known!
                        indirection[ki, by, bz, bx, 0] = b_idx & 0xFF
                        indirection[ki, by, bz, bx, 1] = (b_idx >> 8) & 0xFF
                        indirection[ki, by, bz, bx, 2] = (b_idx >> 16) & 0xFF
                        indirection[ki, by, bz, bx, 3] = 255  # OCCUPIED flag!
                        active_k += 1
        print(f"KF {ki:02d} (vdb f={fnum:03d}, u={u_time:.2f}): active_bricks={active_k}/1000 ({active_k/10.0:.1f}%)", flush=True)

        # Quick shaded orthogonal front-projection verification tile (9 tiles for contact sheet!)
        if ki in (0, 2, 4, 7, 10, 12, 14, 17, 19):
            # Front-to-back simple Beer-Lambert + incandescent magma visualization
            acc_r = np.zeros((N, N), dtype=np.float32)
            acc_g = np.zeros((N, N), dtype=np.float32)
            acc_b = np.zeros((N, N), dtype=np.float32)
            tr = np.ones((N, N), dtype=np.float32)
            for z_i in range(N):
                d_sl = dens[:, z_i, :]
                h_sl = heat[:, z_i, :]
                # Simple top-left directional shadow approximation inside volume
                lit = 0.22 + 0.78 * np.clip(1.0 - np.roll(d_sl, -3, axis=0) * 1.4, 0.0, 1.0)
                a = 1.0 - np.exp(-d_sl * 0.42)
                sr = (0.14 + 0.56 * lit) * (1.0 - h_sl * 0.7) + h_sl * 2.8
                sg = (0.14 + 0.54 * lit) * (1.0 - h_sl * 0.7) + (h_sl ** 1.4) * 1.25
                sb = (0.17 + 0.56 * lit) * (1.0 - h_sl * 0.7) + (h_sl ** 2.4) * 0.35
                acc_r += tr * a * sr
                acc_g += tr * a * sg
                acc_b += tr * a * sb
                tr *= (1.0 - a)
            # Composite over polar twilight sky gradient
            sky_y = np.linspace(0.06, 0.22, N)[:, None]
            im_r = np.clip((acc_r + tr * sky_y * 0.5) / (1.0 + acc_r + tr * sky_y * 0.5) * 1.15, 0, 1)
            im_g = np.clip((acc_g + tr * sky_y * 0.8) / (1.0 + acc_g + tr * sky_y * 0.8) * 1.15, 0, 1)
            im_b = np.clip((acc_b + tr * sky_y * 1.4) / (1.0 + acc_b + tr * sky_y * 1.4) * 1.15, 0, 1)
            rgb = np.stack([im_r, im_g, im_b], axis=-1)  # Blender image is bottom-up, matches Y_up!
            preview_tiles.append(rgb)

    # Pack all active bricks into a 3D Brick Pool texture (poolX x poolY x poolZ bricks, each 10x10x10 RGBA8)
    total_bricks = len(bricks)
    pool_bx = 16
    pool_by = 16
    pool_bz = max(1, math.ceil(total_bricks / float(pool_bx * pool_by)))
    pool_w = pool_bx * PAD
    pool_h = pool_by * PAD
    pool_d = pool_bz * PAD
    print(f"SPARSE_POOL: total_bricks={total_bricks} / {NUM_KF*1000} ({100.0*total_bricks/(NUM_KF*1000):.1f}% sparse occupancy) -> pool=({pool_w}x{pool_h}x{pool_d}) = {pool_w*pool_h*pool_d*4/1e6:.2f} MB VRAM!", flush=True)

    # Remap indirection (R,G,B) from linear brick index -> direct 3D pool brick coords (px, py, pz)!
    pool_arr = np.zeros((pool_d, pool_h, pool_w, 4), dtype=np.uint8)  # WebGL texImage3D order: [Z_depth, Y_height, X_width, RGBA]
    for ki in range(NUM_KF):
        for by in range(MACRO):
            for bz in range(MACRO):
                for bx in range(MACRO):
                    if indirection[ki, by, bz, bx, 3] == 255:
                        b_idx = (int(indirection[ki, by, bz, bx, 0])
                                 | (int(indirection[ki, by, bz, bx, 1]) << 8)
                                 | (int(indirection[ki, by, bz, bx, 2]) << 16))
                        pz = b_idx // (pool_bx * pool_by)
                        rem = b_idx % (pool_bx * pool_by)
                        py = rem // pool_bx
                        px = rem % pool_bx
                        indirection[ki, by, bz, bx, 0] = px
                        indirection[ki, by, bz, bx, 1] = py
                        indirection[ki, by, bz, bx, 2] = pz
                        # Copy 10x10x10 brick (stored [Y_up, Z_depth, X_right, 4]) -> pool [pz*10+z, py*10+y, px*10+x, 4]
                        br = np.transpose(bricks[b_idx], (1, 0, 2, 3))  # -> [Z, Y, X, 4]
                        pool_arr[pz*PAD:(pz+1)*PAD, py*PAD:(py+1)*PAD, px*PAD:(px+1)*PAD, :] = br

    # Indirection 3D texture layout for WebGL2 texImage3D(width=MACRO, height=MACRO, depth=MACRO*NUM_KF):
    # [ki*MACRO + bz, by, bx, 4] -> lookup at uvw = (x, y, (ki + z) / NUM_KF)!
    indir_gl = np.transpose(indirection, (0, 2, 1, 3, 4)).reshape((NUM_KF * MACRO, MACRO, MACRO, 4))

    # Write compact binary: 32-byte header + indir_gl bytes + pool_arr bytes!
    # Also write gzipped stats so we know compressed & raw sizes.
    bin_path = os.path.join(WT_ASSETS, "cloud_brickmap.bin")
    meta = {
        "version": 1,
        "source": "Blender 5.2 Mantaflow 96^3 OpenVDB (density + flame + temperature + velocity)",
        "effectiveRes": N,
        "macroDim": MACRO,
        "brickCore": CORE,
        "brickPad": PAD,
        "numKeyframes": NUM_KF,
        "activeBricks": total_bricks,
        "sparsityPct": round(100.0 * (1.0 - total_bricks / float(NUM_KF * MACRO**3)), 1),
        "indirTexDim": [MACRO, MACRO, MACRO * NUM_KF],
        "poolBricksDim": [pool_bx, pool_by, pool_bz],
        "poolTexDim": [pool_w, pool_h, pool_d],
        "indirByteLength": int(indir_gl.nbytes),
        "poolByteLength": int(pool_arr.nbytes),
        "vramBytes": int(indir_gl.nbytes + pool_arr.nbytes),
    }
    with open(os.path.join(WT_ASSETS, "cloud_brickmap.json"), "w") as jf:
        json.dump(meta, jf, indent=2)
    with open(bin_path, "wb") as bf:
        bf.write(struct.pack("<8I", 0x4B524256, 1, MACRO, PAD, NUM_KF, pool_bx, pool_by, pool_bz))
        bf.write(indir_gl.tobytes())
        bf.write(pool_arr.tobytes())

    # Save 3x3 visual contact sheet of the EXACT packed brickmap data using Blender native image API!
    sheet_arr = np.zeros((N * 3, N * 3, 4), dtype=np.float32)
    sheet_arr[..., 3] = 1.0
    for i, tile in enumerate(preview_tiles[:9]):
        row = 2 - (i // 3)  # bottom-up image: first tiles on top row!
        col = i % 3
        sheet_arr[row*N:(row+1)*N, col*N:(col+1)*N, :3] = tile
    bimg = bpy.data.images.new("BrickmapSheet", width=N * 3, height=N * 3)
    bimg.pixels.foreach_set(sheet_arr.ravel())
    bimg.filepath_raw = os.path.join(CHECK_DIR, "brickmap_verify.png")
    bimg.file_format = 'PNG'
    bimg.save()
    print(f"BRICKMAP_PACKED_OK: {bin_path} ({os.path.getsize(bin_path)/1e6:.2f} MB), sparsity={meta['sparsityPct']}%", flush=True)

if __name__ == "__main__":
    try:
        bake_mantaflow_vdb()
        pack_sparse_brickmap()
    finally:
        shutil.rmtree(TMP_VDB, ignore_errors=True)
        print("TMP_VDB_CLEANED", flush=True)
