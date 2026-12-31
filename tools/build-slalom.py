"""Rebuild the Slalom atlases from the CC BY 3.0 source by jx3g4644.
See docs/effects/slalom/README.md for the source link and attribution.
"""

import argparse
import json
import subprocess
from tempfile import TemporaryDirectory
import os

os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np, cv2 as cv
from scipy.interpolate import PchipInterpolator, RBFInterpolator
from scipy.ndimage import gaussian_filter1d
from pathlib import Path

# fmt: off
# Frame, helmet, waist, L/R mittens, boots, 2 pole endpoints, front & tail of visible skis.
land=np.array([
 [10,211,61,218,95,188,94,236,71,219,123,238,122,180,118,249,121,203,127,253,125],
 [14,200,50,201,87,172,76,233,64,195,118,219,118,155,121,253,125,167,119,231,124],
 [18,185,43,177,82,156,69,216,71,165,113,184,114,116,112,239,101,135,118,192,119],
 [22,170,48,158,88,142,73,192,86,127,120,146,118,88,103,196,108,119,122,153,122],
 [26,158,56,143,96,132,78,171,97,108,118,127,119,66,103,171,122,109,123,130,124],
 [30,151,66,130,100,131,84,163,109,89,122,109,121,77,104,161,121,94,129,122,129],
 [34,148,71,124,111,132,86,158,112,79,129,101,128,92,99,148,129,85,135,115,137],
 [38,148,80,124,115,131,91,161,126,87,138,109,137,116,94,150,136,82,138,131,147],
 [42,163,80,138,120,138,95,180,126,112,141,129,140,105,143,162,140,99,143,184,155],
 [46,169,68,149,112,140,86,192,110,135,141,157,141,117,148,179,148,112,142,215,156],
 [50,176,58,162,103,146,85,201,95,151,141,173,141,80,127,200,140,132,144,230,155],
 [54,179,53,168,103,145,85,204,85,169,137,190,137,83,127,223,131,143,139,239,151],
 [58,180,51,172,96,143,86,205,80,194,132,212,134,85,114,251,119,171,130,243,146],
 [62,171,51,175,96,132,81,193,68,189,125,204,125,76,104,259,99,170,120,233,138],
 [66,171,51,165,98,142,80,187,64,190,129,208,132,76,104,262,94,165,124,239,145],
 [70,183,53,171,102,157,77,212,73,186,133,209,139,105,122,265,134,158,130,228,151],
 [73,202,56,185,102,175,82,235,81,189,140,208,141,148,124,248,142,183,147,224,151],
])
# fmt: on
track = (
    PchipInterpolator(land[:, 0], land[:, 1:])(np.arange(10, 74)).reshape(64, -1, 2) * 2
)
Y, X = np.mgrid[:432, :768]


def shot(i, folder):
    pic = cv.imread(str(folder / ("%03d.png" % (i + 10))))
    head, hip, L, R, F, G, T, U, A, B = track[i]
    feet = 0.5 * (F + G)
    scale = 1 + 0.22 * i / 63

    def pt(p):
        return tuple(np.rint(p).astype(int))

    def segment(a, b, w):
        arr = np.zeros(pic.shape[:2], "B")
        cv.line(arr, pt(a), pt(b), 1, round(w * scale))
        return arr.astype(bool)

    def near(a, b, w):
        return segment(a, b, w)

    shoulder = head * 0.574 + hip * 0.426
    a = shoulder + [-17 * scale, 0]
    b = shoulder + [17 * scale, 0]
    legs = segment(hip, feet, 59)
    arms = near(L, a, 31) | near(R, b, 31)
    torso = segment(head * 0.77 + hip * 0.23, hip, 57) | segment(head, head, 36)
    gear = near(A, B, 20) | near(F, G, 29)
    pole = near(L, T, 10) | near(R, U, 10)
    delta = pic[:, :, 0].astype(int) - pic[:, :, 1]
    lum = cv.cvtColor(pic, cv.COLOR_BGR2GRAY)
    mask = ((lum < 102) | ((delta > 8) & (lum < 125))) & (legs | torso | arms)
    mask |= (lum < 99) & gear | (lum < 104) & pole
    # Keep the white racing bib enclosed, even when it picks up light from the snow.
    mask |= near(0.72 * head + 0.28 * hip, hip, 34)
    m = cv.morphologyEx(
        mask.astype("B"),
        cv.MORPH_CLOSE,
        cv.getStructuringElement(cv.MORPH_ELLIPSE, (5, 5)),
    )
    cont, _ = cv.findContours(m, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE)
    for c in cont:
        if cv.contourArea(c) > 44:
            cv.drawContours(m, [c], -1, 1, -1)
    # Remove detached noise and the two upright gates from the boundary of the matte.
    n, cc, stat, _ = cv.connectedComponentsWithStats(m)
    m = (np.isin(cc, 1 + np.flatnonzero(stat[1:, cv.CC_STAT_AREA] >= 44))).astype("B")
    m[(~(torso | arms | legs | gear | pole))] = 0
    # Soft relative depth along the visible landmarks. No back-face inference.
    z = np.array([42, 0, 49, 39, 7, 9, 0, 0, -12, 56, 13, 14, 25, 24, 28, 33]) * scale
    pts = np.vstack(
        [
            track[i],
            a,
            b,
            0.49 * L + 0.51 * a,
            0.49 * R + 0.51 * b,
            0.53 * F + 0.47 * hip,
            0.53 * G + 0.47 * hip,
        ]
    )
    rb = RBFInterpolator(pts, z, smoothing=237)
    grid = np.mgrid[0:432:6, 0:768:6]
    d = rb(grid[::-1].reshape(2, -1).T).reshape(grid.shape[1:])
    d = cv.resize(d.astype("f"), (768, 432), interpolation=cv.INTER_CUBIC)
    dt = cv.distanceTransform(m, cv.DIST_L2, 5)
    d = (d - 10 * np.exp(-dt * 0.16)).clip(-33, 74)
    # Centre the crop on the racer through both carved turns. Limit acceleration of the follow camera.
    center = centers[i]
    M = np.float32([[1, 0, 256 - center[0]], [0, 1, 144 - center[1]]])
    D = np.uint8(np.clip(np.rint((d + 51) * 2), 1, 255)) * m
    mat = cv.warpAffine(D, M, (512, 288), flags=cv.INTER_NEAREST)
    col = cv.warpAffine(
        pic, M, (512, 288), flags=cv.INTER_CUBIC, borderMode=cv.BORDER_REFLECT_101
    )
    return expose(col), mat


centers = gaussian_filter1d(
    0.53 * track[:, 0] + 0.235 * (track[:, 4] + track[:, 5]), 0.62, axis=0
)
centers[:, 1] = np.maximum(centers[:, 1], 144)
centers[:, 0] = np.clip(centers[:, 0], 256, 512)


def tile(ims, n=4):
    return np.vstack([np.hstack(ims[i : i + n]) for i in range(0, len(ims), n)])


def velocity(ims, i):
    gray = lambda a: cv.cvtColor(ims[a], cv.COLOR_BGR2GRAY)
    v = cv.calcOpticalFlowFarneback(
        gray(i), gray(min(63, i + 1)), None, 0.5, 4, 19, 4, 5, 1.2, 0
    )
    v = cv.resize(v, (128, 72), interpolation=cv.INTER_AREA)
    return np.uint8(np.clip(np.rint(v * 4) + 128, 0, 255))


# Visible gate centre lines, in unstabilised source pixels. The three
# x positions are at the top, halfway down, and at the foot of the gate.
BLUE = [
    (217, 217, 216, 40, 316),
    (221, 221, 220, 38, 311),
    (226, 225, 225, 36, 310),
    (230, 230, 229, 36, 307),
    (234, 234, 234, 36, 306),
    (238, 238, 238, 33, 301),
    (241, 242, 242, 32, 299),
    (245, 245, 246, 31, 297),
    (249, 249, 250, 32, 294),
    (252, 253, 254, 33, 294),
    (257, 258, 261, 37, 295),
    (262, 264, 265, 36, 294),
    (268, 269, 271, 38, 293),
    (273, 275, 276, 38, 293),
    (278, 280, 281, 37, 292),
    (282, 284, 284, 36, 291),
    (285, 287, 287, 37, 289),
    (288, 289, 290, 36, 286),
    (289, 290, 291, 36, 283),
    (291, 292, 292, 34, 282),
    (291, 292, 292, 36, 280),
    (290, 291, 291, 34, 278),
    (288, 289, 289, 36, 277),
    (285, 286, 284, 39, 276),
    (277, 285, 279, 40, 275),
    (283, 289, 271, 50, 275),
    (305, 291, 259, 155, 276),
    (298, 276, 249, 183, 276),
]
RED = [
    (736, 737, 741, 0, 379),
    (696, 696, 701, 0, 363),
    (656, 658, 661, 0, 349),
    (618, 620, 623, 0, 342),
    (574, 576, 579, 0, 329),
    (532, 535, 535, 0, 314),
    (498, 499, 498, 0, 306),
    (460, 461, 458, 0, 291),
    (424, 425, 425, 0, 280),
    (399, 398, 398, 0, 267),
    (373, 387, 380, 7, 259),
    (391, 387, 353, 42, 255),
    (415, 385, 333, 59, 248),
]
LAST = [
    (762, 756, 752, 72, 402),
    (736, 731, 727, 68, 396),
    (712, 707, 702, 65, 390),
    (689, 684, 679, 64, 385),
    (669, 665, 660, 61, 380),
    (653, 648, 644, 60, 377),
    (633, 630, 624, 61, 373),
]


def gates(frames):
    """Separate the nearby gates before recovering the occluded snow."""
    cleared = [im.copy() for im in frames]
    curves = []
    strips = []
    for start, width, path in [(0, 6, BLUE), (45, 12, RED), (57, 9, LAST)]:
        for j, (top, mid, foot, y0, y1) in enumerate(path):
            i = start + j
            t = np.linspace(0, 1, 256, dtype="f")[:, None]
            x = (1 - t) * top + t * foot + 4 * t * (1 - t) * (mid - 0.5 * (top + foot))
            y = (1 - t) * y0 + t * y1
            u = x + np.linspace(-0.45, 0.45, 8, dtype="f")[None, :] * width
            sample = cv.remap(
                frames[i], u, np.broadcast_to(y, u.shape), cv.INTER_LINEAR
            )
            strips.append(expose(sample))
            curves.append([i, top, mid, foot, y0, y1, width])
            mask = np.zeros(frames[i].shape[:2], "B")
            line = np.column_stack((x, y)).round().astype("i")
            cv.polylines(mask, [line], False, 255, width + 8)
            cleared[i] = cv.inpaint(cleared[i], mask, 6, cv.INPAINT_NS)
    return cleared, curves, np.hstack(strips)


def expose(im):
    return np.uint8(
        np.clip((im.astype("f") - 10.0) * np.array([1.66, 1.67, 1.59]) + 14, 0, 255)
    )


def background_tracks(frames):
    """Measure camera travel independently of the stabilised skier."""
    gray = [cv.cvtColor(im, cv.COLOR_BGR2GRAY) for im in frames]
    travel = [np.zeros(2)]
    for i, (a, b) in enumerate(zip(gray, gray[1:])):
        mask = np.full(a.shape, 255, "B")
        cv.fillConvexPoly(mask, cv.convexHull(track[i].round().astype("i")), 0)
        mask = cv.erode(mask, np.ones((25, 25), "B"))
        p = cv.goodFeaturesToTrack(a, 320, 0.0015, 8, mask=mask)
        q, ok, error = cv.calcOpticalFlowPyrLK(
            a, b, p, None, winSize=(23, 23), maxLevel=3
        )
        delta = (q - p)[(ok > 0) & (error < 10)]
        travel.append(travel[-1] + np.median(delta, axis=0))
    return np.array(travel)


def piste_samples(frames, masks, travel):
    """Fill the skier's footprint with registered samples from other frames."""
    # Keep the extra field of view outside the stabilised 512 x 288 crop.
    hidden = []
    for i, mask in enumerate(masks):
        mat = np.float32([[1, 0, centers[i, 0] - 256], [0, 1, centers[i, 1] - 144]])
        m = cv.warpAffine(mask, mat, (768, 432), flags=cv.INTER_NEAREST)
        cv.fillConvexPoly(
            m,
            cv.convexHull(track[i, [0, 1, 2, 3, 4, 5, 8, 9]].round().astype("i")),
            255,
        )
        # Allow for motion blur and the thin ski poles outside the matte.
        for a, b in [(2, 6), (3, 7), (8, 9)]:
            cv.line(
                m,
                tuple(track[i, a].round().astype(int)),
                tuple(track[i, b].round().astype(int)),
                255,
                7,
            )
        hidden.append(
            cv.dilate(m, cv.getStructuringElement(cv.MORPH_ELLIPSE, (27, 27))) > 0
        )

    result = []
    for i, raw in enumerate(frames):
        im = raw.copy()
        holes = hidden[i].copy()
        # Prefer the nearest time at which a covered point is visible.
        for k in range(1, 21):
            for j in (i - k, i + k):
                if not 0 <= j < len(frames):
                    continue
                y, x = np.where(holes)
                dx, dy = np.rint(travel[j] - travel[i]).astype(int)
                u, v = x + dx, y + dy
                valid = (u >= 0) & (u < 768) & (v >= 0) & (v < 432)
                y, x, u, v = (p[valid] for p in (y, x, u, v))
                keep = ~hidden[j][v, u]
                # Departing poles or ski edges in another view should
                # not leave streaks across the newly exposed snow.
                keep &= (frames[j][v, u, 1] > 105) | (y < 115)
                im[y[keep], x[keep]] = frames[j][v[keep], u[keep]]
                holes[y[keep], x[keep]] = False
            if not holes.any():
                break
        if holes.any():
            im = cv.inpaint(im, holes.astype("B"), 4, cv.INPAINT_NS)
        col = expose(im)
        result.append(cv.resize(col, (512, 288), interpolation=cv.INTER_AREA))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Local copy of the Commons WebM")
    parser.add_argument(
        "output", type=Path, help="Directory to receive the sample atlases and tracks"
    )
    args = parser.parse_args()
    out = args.output
    out.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory() as tmp:
        clips = Path(tmp)
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-ss",
                "7.35",
                "-i",
                str(args.source),
                "-t",
                "3.4",
                "-an",
                "-vf",
                "scale=768:432:flags=lanczos",
                "-start_number",
                "0",
                str(clips / "%03d.png"),
            ],
            check=True,
        )
        ims, D = map(np.stack, zip(*[shot(i, clips) for i in range(64)]))

        raw = [cv.imread(str(clips / ("%03d.png" % (i + 10)))) for i in range(64)]
    travel = background_tracks(raw)
    cleared, curves, strips = gates(raw)
    bg = piste_samples(cleared, D, travel)
    metadata = {
        "camera": np.column_stack([centers, travel]).round(3).tolist(),
        "torso": (0.5 * (track[:, 0] + track[:, 1]) - centers).round(3).tolist(),
        "gates": curves,
    }
    (out / "pan.json").write_text(json.dumps(metadata) + "\n")

    def save(name, data, params):
        if not cv.imwrite(str(out / name), data, params):
            raise OSError("Could not write " + name)

    save("gates.webp", strips, [cv.IMWRITE_WEBP_QUALITY, 94])
    flow = np.stack([velocity(ims, i) for i in range(64)])
    for k in range(4):
        s = slice(16 * k, 16 * (k + 1))
        save(f"piste-{k}.webp", tile(bg[s]), [cv.IMWRITE_WEBP_QUALITY, 90])
        save(f"colour-{k}.webp", tile(ims[s]), [cv.IMWRITE_WEBP_QUALITY, 92])
        save(f"depth-{k}.png", tile(D[s]), [cv.IMWRITE_PNG_COMPRESSION, 9])
    # OpenCV writes BGR. Put horizontal flow in red and vertical flow in green.
    bgr = np.zeros((64, 72, 128, 3), "B")
    bgr[:, :, :, 1:] = flow[:, :, :, ::-1]
    save("velocity.png", tile(bgr, 8), [cv.IMWRITE_PNG_COMPRESSION, 9])


if __name__ == "__main__":
    main()
