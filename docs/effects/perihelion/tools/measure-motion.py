"""Check the two continuous crown shots in a full-length 24 or 60 fps export.

python3 tools/measure-motion.py FILM.mp4 [OTHER.mp4 ...] [--check]
Requires ffmpeg, ffprobe, NumPy and SciPy. Read adjacent frames in display
order. A large residual relative to its neighbourhood means that translation
and local illumination alone do not account for the change. Review those
times at normal speed. The score is not a perceptual quality rating.
"""
import argparse
import json
import subprocess
from fractions import Fraction

import numpy as np
from scipy.ndimage import gaussian_filter, median_filter, uniform_filter


def check_clock(path):
    stream = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=time_base,avg_frame_rate:packet=pts', '-of', 'json', path,
    ]))
    ticks = sorted(int(p['pts']) for p in stream['packets'])
    video = stream['streams'][0]
    fps = Fraction(video['avg_frame_rate'])
    if fps not in (60, 24):
        raise ValueError(f'{path}: unexpected frame rate {fps}')
    step = 1 / (fps * Fraction(video['time_base']))
    if len(ticks) != 93.5*fps or ticks[0] != 0 or any(abs(t-i*step) > 1 for i, t in enumerate(ticks)):
        raise ValueError(f'{path}: expected the uncut 93.5s edit at {fps} fps')
    return int(fps)


def motion(path, start, end, w, h, y, fps=60):
    count = round((end-start)*fps)
    data = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-ss', str(start), '-threads', '2', '-i', path,
        '-frames:v', str(count), '-vf',
        f'scale=320:180:flags=area,crop={w}:{h}:{160-w//2}:{y}',
        '-an', '-f', 'rawvideo', '-pix_fmt', 'gray', '-',
    ])
    frame = np.frombuffer(data, np.uint8).reshape((count, h, w)).astype('f')
    # Remove compression noise and slow spatial variations in brightness.
    a = gaussian_filter(frame, (0, 1.04, 1.04))
    f = a - gaussian_filter(a, (0, 4, 4))
    iy, ix = np.gradient((f[:-1]+f[1:])*.5, axis=(1, 2))
    it = np.diff(f, axis=0)

    def mean(x):
        return uniform_filter(x, (1, 9, 9))[:, 4::5, 4::5]

    # Local Lucas-Kanade fit over textured, illuminated parts of the crown.
    xx, yy, xy = mean(ix*ix)+.01, mean(iy*iy)+.01, mean(ix*iy)
    xt, yt = mean(ix*it), mean(iy*it)
    det = xx*yy-xy**2
    u, v = (xy*yt-yy*xt)/det, (xy*xt-xx*yt)/det
    valid = (det > .5) & (mean(a[:-1]) > 75)
    residual = np.sqrt(np.maximum(0, (mean(it*it)+u*xt+v*yt)/(xx+yy)))
    points = valid.sum(axis=(1, 2))
    error = (residual*valid).sum(axis=(1, 2))/np.maximum(1, points)
    peak = error/(.02+median_filter(error, size=2*round(.23*fps)+1))
    # Exclude nearly featureless frames from the peak search.
    best = np.where(points >= 8, peak, 0)
    if not best.any():
        raise ValueError(f'No trackable detail at {start}s')
    ids = np.argsort(best)[-5:][::-1]
    outliers = ' '.join(f'{start+(i+1)/fps:.3f}s={best[i]:.2f}x' for i in ids)
    static = np.all(frame[1:] == frame[:-1], axis=(1, 2))
    print(f'{start:g}–{end:g}s, tracked {np.sum(points>=8)}/{len(error)}, '
          f'unchanged {static.sum()}, strongest residuals {outliers}')
    ok = best.max() < 2 and not static.any() and np.mean(points >= 8) > .85
    return ok, dict(start=start, end=end, peaks=best.astype(float).round(3).tolist())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('films', nargs='+')
    parser.add_argument('--check', action='store_true', help='fail on abrupt changes or freezes')
    parser.add_argument('--json', help='save per-frame residual ratios for a review timeline')
    args = parser.parse_args()
    traces = []
    passed = True
    for film in args.films:
        print(film)
        fps = check_clock(film)
        shots = []
        for shot in [(46.5, 52.5, 152, 132, 34), (57, 64.5, 120, 99, 20)]:
            ok, series = motion(film, *shot, fps=fps)
            shots.append(series)
            passed &= ok
        traces.append(shots)
    if args.json:
        with open(args.json, 'x', encoding='utf8') as out:
            json.dump(traces, out, allow_nan=False)
    if args.check and not passed:
        raise SystemExit(1)
