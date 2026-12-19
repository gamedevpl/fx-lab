"""Master the Web Audio location stem with the stereo blast and valley echoes."""
import sys
import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
DURATION = 24
N = SR * DURATION
rng = np.random.default_rng(763928)
sound = np.zeros((N, 2))
tau = 2*np.pi


def clock(duration):
    return np.arange(round(duration * SR)) / SR


def filtered(x, low, high, order=3):
    return signal.sosfilt(signal.butter(order, (low, high), btype="bandpass",
                                       fs=SR, output="sos"), x)


def noise(t, low, high):
    wave = filtered(rng.standard_normal(len(t)), low, high)
    return wave / max(np.std(wave), 1e-5)


def place(start, wave, pan=0.0, level=1.0):
    # Equal power and interaural delay. The low end stays in the centre.
    for ch, sign in enumerate((-1, 1)):
        first = round(SR * (start + 0.00058 * max(0, -pan*sign)))
        n = min(len(wave), N-first)
        if n > 0:
            sound[first:first+n, ch] += level * np.sqrt(1 + sign * pan) * wave[:n]


def contour(t, keys):
    return np.interp(t, *zip(*keys))


def band(start, dur, level, low, high, rise, decay, pan=0.0):
    t = clock(dur)
    env = (1 - np.exp(-t/rise)) * np.exp(-t/decay) * np.minimum(1, (dur-t)*65)
    place(start, noise(t, low, high) * env, pan, level)


def drop(start, level, root, bend, length, pan=0):
    t = clock(length)
    phase = tau * (root*t + 0.068*bend*(1-np.exp(-t/0.068)))
    tone = np.sin(phase) + 0.32*np.sin(2*phase+0.3) + 0.14*np.sin(3*phase-0.8)
    env = (1-np.exp(-t/0.004)) * np.exp(-t*4/length) * np.minimum(1, (length-t)*45)
    place(start, tone*env, pan, level)


# Moving HRTF sources, wind, local contacts and the shock come from the lab.
if len(sys.argv) != 3:
    raise SystemExit("usage: film_sound.py world.f32 mix.wav")
world = np.fromfile(sys.argv[1], dtype="<f4").reshape(N, 2)
assert np.isfinite(world).all()
assert np.std(world[SR:2*SR]) > .001
t = clock(DURATION)

# The ridge takes the impact first. A short gap makes the direct hit feel larger.
for at, power, pan in [(6.235,1,-.24),(6.464,.76,.14),(6.63,.65,-.25),
                        (7.17,.39,.45),(7.79,.23,-.33),(8.255,.22,0)]:
    drop(at,power*.40,rng.uniform(32,45),rng.uniform(43,94),1.53)
    band(at, 2.55, .28*power, 32, 90, .009, .735, pan*.32)
    band(at+.008, 1.44, .244*power, 73, 236, .004, .383, pan)
    band(at, .70, .184*power, 246, 1390, .002, .139, pan)
    band(at+.003, .42, .068*power, 1700, 9250, .001, .079, pan)
    for side in (-1, 1):
        band(at+.07+side*.027,2.6,.084*power,93,522,.058,.69,.76*side)

# The metallic edge of the glass burst rides over the positioned cabin.
for _ in range(90):
    at = 6.265 + rng.exponential(.24)
    pan = rng.uniform(-.91,-.21)
    f = rng.uniform(1880, 8260)
    tt = clock(.22)
    chip = (np.sin(tau*f*tt)+.45*np.sin(tau*f*1.434*tt)) * np.exp(-tt*rng.uniform(26,104))
    place(at, chip, pan, rng.uniform(.002,.032))
# Reflections of the shear off the opposite slope, then the low pressure tail.
band(6.235,.62,.155,1080,6440,.001,.083,-.18)
band(6.243,1.81,.18,81,485,.012,.34,-.06)
band(6.34,3.8,.115,33,83,.08,1.4)
for side in (-1, 1):
    band(6.296+side*.05,2.1,.063,414,2700,.026,.64,side*.73)
    band(6.63+side*.09,1.7,.065,105,583,.052,.44,side*.91)
    band(9.84+side*.04,1.03,.071,94,278,.023,.24,side*.68)
    band(10.55+side*.04,3.55,.059,84,219,.1,.76,side*.58)
# Snow rush and a tumbling tree whipping across the lens.
for side in (-1,1):
    wash = noise(t,116,694) + .35*noise(t,821,4100)
    shape = contour(t, [(0,0),(6.235,0),(6.28,.052),(7.71,.031),(8.38,.083),
                         (8.7,.03),(9.53,.076),(9.86,.038),(10.51,.028),(10.68,0)])
    place(0,wash*shape,.9*side)
    band(9.48-.08*side,.47,.045,674,5635,.055,.14,.87*side)

# Long rolling reflections. Fade to cold wind, leaving a short tail for the loop.
drop(9.837,.19,57,79,.65)
drop(10.55,.105,35,38,2.52)
band(10.536,3.8,.165,31,96,.058,1.52)
band(12.034,2.9,.082,42,106,.135,.71)
band(12.092,2.8,.042,91,254,.18,.52,-.32)
for side in (-1,1):
    band(10.49,4.51,.097,47,146,.23,2.13,.77*side)
    band(10.65,4.35,.04,169,570,.26,2.35,.9*side)
    band(12.81+.17*side,2.0,.019,60,159,.16,.68,.69*side)
    # Each new reflection loses its top end. Let wind and dry timber
    # take over when the camera drops back between the trees.
    band(13.45+.21*side, 5.3,.048,38,124,.35,1.81,side*.73)
    band(15.19-.24*side, 5.6,.035,36,89,.54,1.59,side*.62)
    band(17.20+.17*side, 4.1,.017,32,72,.32,1.24,side*.57)
# Open the direct field around the tree's fracture and contact.
# Air and timber are already positioned by the listener in Web Audio.
for ch in range(2):
    rt = clock(3.35)
    ir = noise(rt,85,2000) * np.exp(-rt*2.14) * np.minimum(1,rt*9)
    ir *= .265 / np.linalg.norm(ir)
    for dt, gain in [(.085,.12),(.232,.165),(.383,.076),(.598,.052)]:
        ir[round(SR*dt*(1.0+.093*ch))] += gain
    echo = signal.fftconvolve(sound[:,ch],ir)[:N]
    sound[:,ch] += echo

# Keep transients above the body of the mix without hard clipping either channel.
sound = signal.sosfilt(signal.butter(2, 28, btype='highpass',fs=SR,output='sos'),sound,axis=0)
room = contour(t, [(0,1.04),(6.21,1.04),(6.234,.59),(7.2,.72),
                   (7.5,1.10),(10.2,1.35),(10.6,.75),(17.26,.74),(17.58,1.10),(22.4,1.12)])
sound += world*room[:,None]
sound *= np.minimum(1,t[:,None]/.012) * np.clip((DURATION-t[:,None])/.32,0,1)
sound = .73*np.tanh(1.35*sound)
with open(sys.argv[2], 'xb') as output:
    wavfile.write(output, SR, sound.astype(np.float32))
