"""Original stereo sound design for the 15-second film.js edit. No sample files."""
import sys
import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
N = SR * 15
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


# Kill the location bed at the flash. Hold the cut to the first impact.
t = clock(15)
for side in (-1, 1):
    air = noise(t, 134, 580) + .13*noise(t, 660, 2580)
    air *= .85 + .16*np.sin(t*2.7+side) + .09*np.sin(t*4.3+2*side)
    place(0, air * contour(t, [(0, .023), (.1, .02), (.32,.002), (2,.0012),
                                (5.0,0), (6.28,0), (8.5,.018), (11,.006), (14.8,.019)]), side*.9)
motor = tau * (34*t + .45*t*t + .09*np.sin(11*t))
diesel = np.sin(motor)*.42 + np.sin(motor*2) + .43*np.sin(motor*4.5)
diesel += (.5+.4*np.cos(motor*2)) * noise(t, 150, 610)
place(0, diesel * contour(t, [(0,.026),(.11,.023),(.41,.005),(.8,0)]), .58)

# The ridge takes the impact first. A short gap makes the direct hit feel larger.
for at, power, pan in [(6.235,1,-.24),(6.464,.76,.14),(6.63,.65,-.25),
                        (7.17,.48,.45),(7.79,.32,-.33),(8.255,.62,0),
                        (9.837,.49,.30)]:
    drop(at,power*.40,rng.uniform(32,45),rng.uniform(43,94),1.53)
    band(at, 2.55, .28*power, 32, 90, .009, .735, pan*.32)
    band(at+.008, 1.44, .244*power, 73, 236, .004, .383, pan)
    band(at, .70, .184*power, 246, 1390, .002, .139, pan)
    band(at+.003, .42, .068*power, 1700, 9250, .001, .079, pan)
    for side in (-1, 1):
        band(at+.07+side*.027,2.6,.084*power,93,522,.058,.69,.76*side)

# Window fragments to the left, followed by slower boards and individual timber snaps.
for _ in range(90):
    at = 6.265 + rng.exponential(.24)
    pan = rng.uniform(-.91,-.21)
    f = rng.uniform(1880, 8260)
    tt = clock(.22)
    chip = (np.sin(tau*f*tt)+.45*np.sin(tau*f*1.434*tt)) * np.exp(-tt*rng.uniform(26,104))
    place(at, chip, pan, rng.uniform(.002,.032))
for _ in range(35):
    at = rng.uniform(6.39,8.52)
    side = rng.uniform(-.88,-.03)
    power = rng.uniform(.12,.85)
    band(at,.17,.10*power,514,5350,.0007,.021,side)
    band(at,.36,.17*power,134,710,.0015,.062,side)
    drop(at, .055*power, rng.uniform(88,260), 42, .24, side)
for at in [6.8,7.27,7.95,8.74,9.12,9.36,9.46,9.72,10.06]:
    side = .74 if at < 9.3 else -.6
    band(at,.2,.068,1050,8250,.001,.031,side)
    band(at,.75,.11,102,680,.004,.098,side)
    drop(at,.09,73,170,.43,side)
# Reflections of the shear off the opposite slope, then the low pressure tail.
band(6.235,.62,.155,1080,6440,.001,.083,-.18)
band(6.243,1.81,.18,81,485,.012,.34,-.06)
band(6.34,3.8,.115,33,83,.08,1.4)
for side in (-1, 1):
    band(6.296+side*.05,2.1,.063,414,2700,.026,.64,side*.73)
    band(6.63+side*.09,1.7,.065,105,583,.052,.44,side*.91)
    band(9.84+side*.04,1.03,.095,94,278,.023,.24,side*.68)
    band(10.55+side*.04,3.55,.059,84,219,.1,.76,side*.58)
# Snow rush and a tumbling tree whipping across the lens.
for side in (-1,1):
    wash = noise(t,116,694) + .35*noise(t,821,4100)
    shape = contour(t, [(0,0),(6.235,0),(6.28,.052),(7.71,.031),(8.38,.083),
                         (8.7,.03),(9.53,.076),(9.86,.038),(10.51,.028),(10.68,0)])
    place(0,wash*shape,.9*side)
    band(9.48-.08*side,.47,.045,674,5635,.055,.14,.87*side)

# Long rolling reflections. Fade to cold wind, leaving a short tail for the loop.
drop(10.55,.14,35,38,2.52)
band(10.536,3.8,.165,31,96,.058,1.52)
band(12.034,2.9,.082,42,106,.135,.71)
band(12.092,2.8,.042,91,254,.18,.52,-.32)
for side in (-1,1):
    band(10.49,4.51,.097,47,146,.23,2.13,.77*side)
    band(10.65,4.35,.04,169,570,.26,2.35,.9*side)
    band(12.81+.17*side,2.0,.019,60,159,.16,.68,.69*side)
# The roadside grove cracks at the front. Weight arrives later when crowns
# land in the snow. The last spruce crosses from the right into the road.
for snap, landing, pan in [(6.35,8.79,.72),(6.41,8.67,.53),(6.45,8.80,-.64),
                           (6.65,8.78,-.87),(6.88,8.95,-.47),(7.60,9.837,.66)]:
    for delay, power in [(0,.072),(.017,.046),(.052,.031)]:
        band(snap+delay,.16,power,720,4930,.0007,.020,pan)
    band(snap,.46,.092,165,535,.003,.075,pan)
    drop(landing,.11,58,66,.43,pan*.6)
    band(landing,.65,.115,84,334,.002,.123,pan*.72)
    band(landing+.015,.93,.055,490,3400,.022,.18,pan*.85)
# The tyres rasp on packed snow as the carrier slides to camera right.
scrub = contour(t, [(0,0),(6.5,0),(6.85,.012),(7.55,.032),(8.16,.031),
                    (8.26,.012),(8.92,0)])
place(0, scrub*(noise(t,230,1100)+.62*noise(t,1700,5300)),.72)
# Close charred timber in the final shot.
for _ in range(26):
    at = rng.uniform(13.23,14.95)
    band(at,.13,rng.uniform(.002,.016),830,5340,.0004,rng.uniform(.003,.022),rng.uniform(-.88,-.14))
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
sound *= np.minimum(1,t[:,None]/.012) * np.clip((15-t[:,None])/.32,0,1)
sound *= contour(t, [(0,1),(4.9,1),(5.4,0),(6.234,0),(6.235,1)])[:,None]
assert not np.any(sound[round(SR*5.4):round(SR*6.234)])
sound = .73*np.tanh(1.35*sound)
with open(sys.argv[1], 'xb') as output:
    wavfile.write(output, SR, sound.astype(np.float32))
