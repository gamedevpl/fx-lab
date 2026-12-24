"""Soundtrack for the Perihelion film: python3 film_sound.py OUT.wav

Sound travels with the shock. On the road the light is silent for 0.2 s,
stretched to six. Above the clouds the silence lasts almost half a minute.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

SR, END = 48000, 38.5
FLASH, SHOCK, CUT, LATE = 7.0, 13.0, 18.6, 28.16  # Keep in step with src/film.js.
N = round(SR * END)
T = np.arange(N) / SR
rng = np.random.default_rng(2981)
mix = np.zeros((N, 2))
clips = Path(__file__).resolve().parents[3] / "audio-pack-eleven" / "winter"


def clip(name):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", clips / (name + ".mp3"), "-ac", "1", "-ar", str(SR),
                          "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, "<f4").astype(float)
    return x / max(1e-6, np.abs(x).max())


def loop(x, n, rate=1.0):
    """Read a clip at a varying rate, with an overlap at the seam."""
    fade = min(len(x) // 4, SR // 3)
    k = np.linspace(0, np.pi / 2, fade)
    x = np.concatenate([x[-fade:] * np.cos(k) + x[:fade] * np.sin(k), x[fade:-fade]])
    at = np.cumsum(np.broadcast_to(rate, n)) % (len(x) - 1)
    i = at.astype(int)
    return x[i] * (1 - at + i) + x[i + 1] * (at - i)


def band(x, low, high):
    return signal.sosfilt(signal.butter(2, (low, high), "bandpass", fs=SR, output="sos"), x)


def lowpass(x, hz):
    return signal.sosfilt(signal.butter(3, hz, fs=SR, output="sos"), x)


def rumble(n, low, high):
    x = band(rng.standard_normal(n), low, high)
    return x / np.std(x)


def add(x, start=0.0, level=1.0, pan=0.0):
    i = round(start * SR)
    n = min(len(x), N - i)
    p = np.clip(pan if np.isscalar(pan) else pan[:n], -.9, .9)
    mix[i:i+n, 0] += level * np.sqrt((1 - p) / 2) * x[:n]
    mix[i:i+n, 1] += level * np.sqrt((1 + p) / 2) * x[:n]


def env(points):
    return np.interp(T, *zip(*points))


# Road. At the flash the whole world slows down with the picture.
speed = env([(0, 1), (FLASH, 1), (FLASH + .5, .30), (FLASH + 2, .16), (SHOCK, .10), (END, .10)])
diesel = loop(clip("diesel"), N, speed) * env([(0, 0), (.6, .55), (2.6, 1), (5, .62), (FLASH, .40), (FLASH + 1.5, .55), (SHOCK, .8), (SHOCK + .05, 0), (END, 0)])
add(diesel, level=.50, pan=env([(0, .35), (1.4, .15), (3, -.10), (5, .10), (7, .16), (END, .16)]))
tyres = loop(clip("snow"), N, speed) * env([(0, 0), (.6, .5), (2.6, 1), (5, .4), (FLASH, .2), (FLASH + .4, 0), (END, 0)])
add(tyres, level=.26, pan=.1)
wind = loop(clip("wind"), N, np.where(T < CUT, speed, .72))
add(lowpass(wind, 2600) * env([(0, 0), (1, .5), (FLASH, .5), (FLASH + .3, .12), (SHOCK, .1), (SHOCK + .02, 0), (END, 0)]), level=.34)

# Light without sound. Only pressure builds, below the range of the engine.
swell = env([(0, 0), (FLASH, 0), (FLASH + .8, .10), (10, .24), (12.4, .72), (12.86, 1), (12.93, .05), (SHOCK, 0), (END, 0)])
phase = 2 * np.pi * np.cumsum(env([(0, 31), (FLASH, 31), (SHOCK, 52), (END, 52)])) / SR
add((np.sin(phase) + .35 * np.sin(2 * phase + .5) + .13 * np.sin(3.01 * phase)) * swell, level=.30)
add(rumble(N, 1100, 5200) * swell ** 3, level=.018)

# The shock, the wreckage and then the fire.
n = round((CUT - SHOCK) * SR)
t = np.arange(n) / SR
add(rumble(n, 900, 9000) * np.exp(-t / .11) * (1 - np.exp(-t / .0008)), SHOCK, .27)
drop = 2 * np.pi * (27 * t + 48 * .16 * (1 - np.exp(-t / .16)))
add(np.sin(drop) * np.exp(-t / 1.5) * (1 - np.exp(-t / .003)), SHOCK, .95)
add(rumble(n, 45, 420) * (.42 + .58 * np.exp(-t / .8)) * (1 - np.exp(-t / .01)), SHOCK, .17)
for name, when, level, pan in [("timber", .06, .50, -.6), ("hull", .10, .45, .5), ("metal", .42, .34, .6), ("timber", .75, .32, -.3), ("metal", 1.5, .20, .3)]:
    x = clip(name)
    add(loop(x, len(x), .8) * np.minimum(1, (len(x) - np.arange(len(x))) / 3000), SHOCK + when, level, pan)
rise = np.interp(t, [0, .8, 2.6, 4.2, 5.2, 5.6], [0, .18, .46, .84, 1.05, 1.2])
for low, high, level in [(28, 95, .15), (95, 480, .13), (480, 2600, .055), (2600, 8000, .018)]:
    for pan in (-.6, .6):
        flutter = 1 + .22 * lowpass(rng.standard_normal(n), 7) / .011
        add(rumble(n, low, high) * rise * np.clip(flutter, .4, 1.7), SHOCK, level, pan)
add(loop(clip("fire"), n, .55) * rise, SHOCK, .30)
i = round(CUT * SR)
mix[i-240:i] *= np.linspace(1, 0, 240)[:, None]
mix[i:] = 0

# Above the clouds: thin wind and silence while the ball rises.
high = env([(0, 0), (CUT, 0), (CUT + 1.2, .7), (LATE - .6, .8), (LATE + .4, .3), (END, 0)])
add(band(wind, 260, 1500) * high, level=.17, pan=.25 * np.sin(T * .31))

# The sound of it, 27 seconds late: one blow, then a roll that will not end.
n = N - round(LATE * SR)
t = np.arange(n) / SR
tail = np.minimum(1, (END - LATE - t) / 3)
for low, high, level, decay in [(24, 70, .30, 5.5), (70, 260, .15, 3.4), (260, 900, .035, 1.2)]:
    for pan in (-.45, .45):
        roll = np.clip(1 + .4 * lowpass(rng.standard_normal(n), 3) / .007, .3, 1.8)
        add(rumble(n, low, high) * (1 - np.exp(-t / .05)) * np.exp(-t / decay) * roll * tail, LATE, level, pan)

# One held chord for the cooling cloud and the returning stars.
hold = env([(0, 0), (LATE + .8, 0), (31.5, .55), (34, 1), (36, .8), (END, 0)])
for hz, level, pan in [(55, .9, 0), (82.4, .55, -.2), (110.3, .40, .3), (164.6, .24, -.4), (220.7, .13, .5), (261.8, .11, -.5), (329.3, .06, .4)]:
    drift = 1 + .22 * np.sin(2 * np.pi * T * (.05 + hz * .0002) + hz)
    add((np.sin(2*np.pi*hz*T) + .5*np.sin(2*np.pi*hz*1.0031*T)) * hold * drift, level=.062 * level, pan=pan)

mix = signal.sosfilt(signal.butter(2, 22, "highpass", fs=SR, output="sos"), mix, axis=0)
gain = 1.25
over = np.abs(mix * gain)
mix = np.sign(mix) * np.where(over < .6, over, .6 + .34 * np.tanh((over - .6) / .34))
mix[-480:] *= np.linspace(1, 0, 480)[:, None]
wavfile.write(sys.argv[1], SR, (mix * 32767).astype(np.int16))
for a, b in [(0, 7), (7, 12.9), (13, 14), (14, 18.6), (18.7, 28.1), (28.2, 31), (31, 36), (36, 38.5)]:
    part = mix[round(a*SR):round(b*SR)]
    print(f"{a:5.1f}-{b:4.1f}  rms {20*np.log10(np.std(part)+1e-9):6.1f} dB  peak {np.abs(part).max():.2f}")
