# Exact Python mirror of docs/effects/second-sun/src/terrain.js
# Used by Blender offline asset builders & Bullet rigid-body physics simulator so
# every tree, cabin foundation, fence post, pole, APC wheel, and rubble bounce matches WebGL2 to < 1mm.
import math

WORLD = {
    "BLAST_X": 18.0,
    "BLAST_Z": -780.0,
    "CLOUD_DECK_Y": 381.0,
    "DET_TIME": 2.8,
    "DURATION": 16.5,
}

CABIN_POS = {"x": -13.8, "z": -38.5, "yaw": 0.22}
BARN_POS  = {"x": -20.5, "z": -55.0, "yaw": 0.14}

def clamp(x, a, b):
    return a if x < a else (b if x > b else x)

def smoothstep(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)

def mix(a, b, t):
    return a + (b - a) * t

def _fract(x):
    return x - math.floor(x)

def _hash2(ix, iz):
    return _fract(math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123)

def noise2(x, z):
    ix = math.floor(x)
    iz = math.floor(z)
    fx = x - ix
    fz = z - iz
    ux = fx * fx * (3.0 - 2.0 * fx)
    uz = fz * fz * (3.0 - 2.0 * fz)
    a = _hash2(ix, iz)
    b = _hash2(ix + 1, iz)
    c = _hash2(ix, iz + 1)
    d = _hash2(ix + 1, iz + 1)
    return mix(mix(a, b, ux), mix(c, d, ux), uz)

def fbm2(x, z, octaves=4):
    v = 0.0
    amp = 0.5
    freq = 1.0
    for _ in range(octaves):
        v += amp * noise2(x * freq, z * freq)
        freq *= 2.03
        amp *= 0.5
    return v

def road_center_x(z):
    s = -z
    return 5.4 * math.sin(s * 0.0125) - 3.2 * (1.0 - math.cos(s * 0.0075))

def river_center_x(z):
    return -32.0 + 78.0 * math.sin((-z - 140.0) * 0.0052) + 28.0 * math.cos((-z) * 0.009)

def base_slope_y(z):
    d = clamp((-z + 24.0) / 270.0, 0.0, 1.0)
    s = d * d * (3.0 - 2.0 * d)
    return 23.5 - 21.5 * s

def terrain_h(x, z):
    rx = road_center_x(z)
    u = x - rx
    abs_u = abs(u)

    y = base_slope_y(z)

    valley_broaden = smoothstep(-90.0, -340.0, z)
    flank_start = mix(13.0, 195.0, valley_broaden)
    side_rise = max(0.0, abs_u - flank_start)
    flank_slope = mix(0.24, 0.32, valley_broaden)
    hills = (side_rise ** 1.18) * flank_slope * 0.42

    micro_roll = (fbm2(x * 0.011 + 3.1, z * 0.011 - 1.7, 4) - 0.46) * mix(9.5, 42.0, smoothstep(-80.0, -500.0, z))
    road_mask = smoothstep(5.4, 15.0, abs_u) * smoothstep(-340.0, -240.0, z) + smoothstep(-240.0, -360.0, z)
    road_keep = clamp(road_mask, 0.0, 1.0)

    far_mtn = smoothstep(-950.0, -2100.0, z)
    ridge1 = abs(fbm2(x * 0.0018 + 4.2, z * 0.0018 + 1.3, 4) - 0.5) * 2.0
    ridge2 = fbm2(x * 0.0046 - 2.1, z * 0.0046 + 5.7, 3)
    peak_sharp = (1.0 - ridge1) ** 1.45
    mtn_peaks = far_mtn * (72.0 + 235.0 * peak_sharp + 75.0 * ridge2)
    flank_peaks = smoothstep(380.0, 1450.0, abs(x)) * smoothstep(-220.0, -860.0, z) * (65.0 + 175.0 * peak_sharp + 55.0 * ridge2)

    rvx = river_center_x(z)
    r_dist = abs(x - rvx)
    river_in = smoothstep(-150.0, -230.0, z) * (1.0 - smoothstep(-940.0, -1100.0, z))
    river_cut = -3.8 * math.exp(-((r_dist / 26.0) ** 2)) * river_in

    hills *= 1.0 - 0.81 * smoothstep(150, 1000, side_rise)
    y += (hills + micro_roll) * road_keep + 0.77 * mtn_peaks + 0.58 * flank_peaks + river_cut

    yd_dx = (x - (-15.5)) / 13.5
    yd_dz = (z - (-44.0)) / 18.5
    yd_dist = math.hypot(yd_dx, yd_dz)
    yard_mask = 1.0 - smoothstep(0.62, 1.28, yd_dist)
    yard_target_y = base_slope_y(-40.0) + 0.35
    y = mix(y, yard_target_y, yard_mask)

    road_active = 1.0 - smoothstep(-255.0, -330.0, z)
    if road_active > 0.001 and abs_u < 8.5:
        road_base_y = base_slope_y(z)
        rut_l = math.exp(-(((u + 1.42) / 0.56) ** 2))
        rut_r = math.exp(-(((u - 1.42) / 0.56) ** 2))
        center_crown = 0.085 * math.exp(-((u / 0.72) ** 2))
        rut_depth = -0.105 * (rut_l + rut_r)
        bank = 0.36 * math.exp(-(((abs_u - 5.3) / 1.15) ** 2)) * (0.75 + 0.45 * noise2(x * 0.25, z * 0.18))
        road_blend = (1.0 - smoothstep(4.2, 7.6, abs_u)) * road_active
        edge = smoothstep(2.4, 4.7, abs_u)
        drift = noise2(x * 0.67 + 17, z * 0.47)
        clods = noise2(x * 1.52, z * 1.36)
        lip = math.exp(-(((abs_u - 4.1 + 0.72 * (drift - 0.5)) / 0.64) ** 2))
        road_surf_y = (road_base_y + center_crown + rut_depth + bank
                       + edge * (0.205 * (drift - 0.36) + 0.11 * (clods - 0.34) + 0.18 * lip))
        y = mix(y, road_surf_y, road_blend)

    return y

# Mirror the scene clock in terrain.js for future rigid-body bakes.
def _travel(x, z, y):
    r = math.hypot(x - WORLD["BLAST_X"], z - WORLD["BLAST_Z"], y - _origin_y)
    b = 330 * .32 + 96 - r
    return (math.sqrt(b*b + 4*330*.32*r) - b) / 660


_origin_y = terrain_h(WORLD["BLAST_X"], WORLD["BLAST_Z"])
_cx, _cz = CABIN_POS["x"], CABIN_POS["z"]
_front_rate = _travel(_cx, _cz, terrain_h(_cx, _cz)) / (7.93737 - WORLD["DET_TIME"])


def wave_arrival_time(x, z, y=None):
    return WORLD["DET_TIME"] + _travel(x, z, terrain_h(x, z) if y is None else y) / _front_rate
