#!/usr/bin/env python3
"""Render synced stereo spatial audio WAV (48 kHz, 16-bit) mirroring src/audio.js
for muxing into the live captured 1x real-time Vertical Slice browser video.
Output is written to /tmp/v3-slice-audio/ and deleted immediately after ffmpeg mux!"""

import os, math, wave
import numpy as np

OUT_DIR = "/tmp/v3-slice-audio"
os.makedirs(OUT_DIR, exist_ok=True)
OUT_WAV = os.path.join(OUT_DIR, "slice_1x.wav")

SR = 48000
DUR = 16.5
N = int(round(SR * DUR))
t = np.linspace(0.0, DUR, N, endpoint=False, dtype=np.float64)

rng = np.random.default_rng(42077)
white = rng.standard_normal(N)

def biquad_lp(x, cutoff_hz):
    # Simple fast 1-pole / 2-pole zero-dependency lowpass via FFT for crystal-clean sound!
    X = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1.0 / SR)
    H = 1.0 / (1.0 + (freqs / cutoff_hz) ** 2)
    return np.fft.irfft(X * H, n=len(x))

def biquad_bp(x, f_lo, f_hi):
    X = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1.0 / SR)
    H = (1.0 / (1.0 + (f_lo / np.maximum(freqs, 1.0)) ** 2)) * (1.0 / (1.0 + (freqs / f_hi) ** 2))
    return np.fft.irfft(X * H, n=len(x))

def smoothstep(e0, e1, x):
    u = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return u * u * (3.0 - 2.0 * u)

# Base filtered noise beds
pink_wind = biquad_bp(white, 140.0, 720.0)
pink_wind /= (np.std(pink_wind) + 1e-9)
sub_rumble = biquad_lp(rng.standard_normal(N), 78.0)
sub_rumble /= (np.std(sub_rumble) + 1e-9)
mid_roar = biquad_bp(rng.standard_normal(N), 90.0, 1400.0)
mid_roar /= (np.std(mid_roar) + 1e-9)
hi_crackle = biquad_bp(rng.standard_normal(N), 1800.0, 6800.0)
hi_crackle /= (np.std(hi_crackle) + 1e-9)

L = np.zeros(N, dtype=np.float64)
R = np.zeros(N, dtype=np.float64)

def add_pan(sig, pan):  # pan in [-1 (left) .. +1 (right)]
    ang = (pan * 0.5 + 0.5) * (math.pi * 0.5)
    L[:] += sig * math.cos(ang)
    R[:] += sig * math.sin(ang)

# 1) Arctic twilight wind -> eerie Phase 3 hush -> roaring hurricane -> hollow aftermath wind
wait_hush = 1.0 - smoothstep(2.8, 3.3, t) * (1.0 - smoothstep(7.2, 8.0, t)) * 0.62
wind_env = (0.075 + 0.025 * np.sin(t * 0.9)) * wait_hush
blast_roar = smoothstep(7.92, 8.10, t) * np.exp(-np.maximum(0.0, t - 8.10) * 0.68)
L += pink_wind * (wind_env + blast_roar * 0.45)
R += np.roll(pink_wind, 900) * (wind_env + blast_roar * 0.45)

# 2) Spatialized BTR-80 APC diesel engine rumble (panned slightly right-center, stalls at 7.95s!)
apc_alive = 1.0 - smoothstep(7.95, 8.20, t)
apc_dist_gain = 1.0 / (1.0 + 0.045 * np.minimum(t, 7.95))
apc_sig = (np.sin(2 * math.pi * 48.0 * t) * 0.6 + np.sin(2 * math.pi * 96.0 * t) * 0.35 + 0.25 * sub_rumble) * 0.11 * apc_alive * apc_dist_gain
add_pan(apc_sig, 0.28)

# 3) Instantaneous EMP electrical crackle right at Phase 2 nuclear flash (t = 2.81s!)
emp_env = smoothstep(2.80, 2.812, t) * np.exp(-np.maximum(0.0, t - 2.812) * 16.0)
add_pan(hi_crackle * emp_env * 0.28, 0.15)

# 4) Terrifying infrasonic seismic ground tremor building during Phase 3 waiting (3.4..8.08s) -> massive rolling nuclear thunder!
pre_tremor = smoothstep(3.4, 8.08, t) ** 1.7 * 0.26
post_thunder = smoothstep(8.04, 8.10, t) * np.exp(-np.maximum(0.0, t - 8.10) * 0.24) * 0.72
sub_boom = smoothstep(8.05, 8.08, t) * np.exp(-np.maximum(0.0, t - 8.08) * 1.45) * np.sin(2 * math.pi * (56.0 * np.exp(-np.maximum(0.0, t - 8.08) * 0.9) + 22.0) * np.maximum(0.0, t - 8.05)) * 0.78
L += sub_rumble * (pre_tremor + post_thunder) + sub_boom
R += np.roll(sub_rumble, 420) * (pre_tremor + post_thunder) + sub_boom

# 5) Main Shockwave Overpressure Whip Crack + Roaring Debris Wind (t = 8.08s!)
crack_env = smoothstep(8.05, 8.075, t) * np.exp(-np.maximum(0.0, t - 8.075) * 4.5)
L += mid_roar * (crack_env * 0.95 + blast_roar * 0.55)
R += np.roll(mid_roar, 180) * (crack_env * 0.95 + blast_roar * 0.55)

# 6) Spatialized Cabin Window Glass Shatter (Left, t = 7.85s) & Roof Timber Tear (Left, t = 7.95s)!
glass_env = smoothstep(7.84, 7.86, t) * np.exp(-np.maximum(0.0, t - 7.86) * 5.2)
add_pan(hi_crackle * glass_env * 0.42, -0.62)
timber_env = smoothstep(7.93, 7.98, t) * np.exp(-np.maximum(0.0, t - 7.98) * 2.1)
add_pan(mid_roar * timber_env * 0.52, -0.55)

# 7) Spatialized Power-Line Electrical Snap Sparks (Right, t = 8.05s)!
spark_env = smoothstep(8.04, 8.06, t) * np.exp(-np.maximum(0.0, t - 8.06) * 3.8) * (0.5 + 0.5 * np.sin(2 * math.pi * 62.0 * t))
add_pan(hi_crackle * spark_env * 0.48, 0.65)

# 8) Spatialized Spruce Trunks Cracking & Crashing into Snow (t = 8.35s Right, t = 8.95s Left)!
tree1 = smoothstep(8.33, 8.37, t) * np.exp(-np.maximum(0.0, t - 8.37) * 2.6)
add_pan((mid_roar * 0.42 + sub_rumble * 0.25) * tree1, 0.58)
tree2 = smoothstep(8.92, 8.97, t) * np.exp(-np.maximum(0.0, t - 8.97) * 2.4)
add_pan((mid_roar * 0.36 + sub_rumble * 0.22) * tree2, -0.52)

# 9) Aftermath Smoldering Cabin Hearth Fire Crackle (Left, Phase 5!)
fire_env = smoothstep(9.5, 11.8, t) * 0.14
fire_pops = (np.abs(hi_crackle) > 2.3).astype(np.float64) * hi_crackle * 0.35
add_pan((hi_crackle * 0.18 + fire_pops) * fire_env, -0.58)

# Soft cinema limiter (tanh saturation -> crisp punchy dynamic range with zero digital clipping!)
L = np.tanh(L * 1.15) * 0.92
R = np.tanh(R * 1.15) * 0.92
stereo = np.stack([L, R], axis=-1)
pcm = np.clip(stereo * 32767.0, -32768, 32767).astype(np.int16)

with wave.open(OUT_WAV, "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(pcm.tobytes())

print(f"SPATIAL_AUDIO_OK: {OUT_WAV} ({os.path.getsize(OUT_WAV)/1e6:.2f} MB, {DUR}s @ {SR}Hz stereo)")
