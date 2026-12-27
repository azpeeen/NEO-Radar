#!/usr/bin/env python3
"""Maps of the moons, 4096 px and 1024 px wide, from the full mosaics in
public/assets/textures (Galileo, Voyager, Cassini and New Horizons).

Longitude 0 (the side that faces the planet) is in the middle. Areas no probe has
photographed are filled with a blur of what surrounds them, never with invented
detail. Usage: python3 scripts/maps/moons.py [id ...]   (needs numpy, opencv, pillow)"""
import os, sys, numpy as np, cv2
from PIL import Image
T = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'assets', 'textures'); OUT = os.path.join(T, 'maps'); os.makedirs(OUT, exist_ok=True)
# file, saturation, tint (r, g, b), mean brightness, level under which there is no data
M = {
    'io': ('io_color', .80, (1.04, 1, .92), 168, 3), 'europa': ('europa_grayscale', 0, 'ice', 196, 9), 'ganymede': ('ganymede_color', .32, (1.02, 1, .96), 122, 12), 'callisto': ('callisto_grayscale', 0, (1.07, 1, .90), 88, 9),
    'titan': ('titan_grayscale', 0, 'haze', 0, 0), 'triton': ('triton_voyager', .28, (1.05, .99, .96), 176, 6), 'enceladus': ('enceladus_enhanced_color', .16, (1, 1, 1.01), 196, 6), 'iapetus': ('iapetus_color', .75, (1.02, 1, .96), 112, 0),
    'rhea': ('rhea_enhcolor', .20, (1.01, 1, .97), 158, 0), 'dione': ('dione_enhcolor', .20, (1.01, 1, .98), 164, 0), 'tethys': ('tethys_enhcolor', .20, (1.01, 1, .98), 178, 0), 'mimas': ('mimas_enhcolor', .20, (1.01, 1, .98), 156, 0),
    'phobos': ('phobos_grayscale', 0, (1.05, 1, .94), 92, 0), 'deimos': ('deimos_grayscale', 0, (1.05, 1, .93), 98, 0),
    'ariel': ('ariel_voyager', 0, (1.01, 1, .98), 150, -1), 'umbriel': ('umbriel_voyager', 0, (1, 1, .99), 84, -1), 'titania': ('titania_voyager', 0, (1.04, 1, .95), 118, -1), 'oberon': ('oberon_voyager', 0, (1.05, 1, .94), 108, -1), 'miranda': ('miranda_voyager', 0, (1, 1, 1), 138, -1),
}
def fill(a, m):
    """Holes take the colour of their surroundings; the map wraps left to right."""
    h, w = m.shape; p = w // 4; A = np.concatenate([a[:, -p:], a, a[:, :p]], 1).astype(np.float32); K = np.concatenate([m[:, -p:], m, m[:, :p]], 1).astype(np.float32); S = [(A * K[..., None], K)]
    while min(S[-1][1].shape) > 6: S.append((cv2.pyrDown(S[-1][0]), cv2.pyrDown(S[-1][1])))
    mid = S[-1][0].sum((0, 1)) / S[-1][1].sum(); o = (S[-1][0] + mid * .02) / (S[-1][1] + .02)[..., None]
    for c, k in S[-2::-1]: o = cv2.pyrUp(o, dstsize=(k.shape[1], k.shape[0])); q = np.clip(k * 1.6, 0, 1)[..., None]; o = c / np.maximum(k, 1e-3)[..., None] * q + o * (1 - q)
    return o[:, p:p + w]
def build(i):
    f, sat, tint, mean, lo = M[i]; a = cv2.imread(os.path.join(T, f + '.jpg'), cv2.IMREAD_REDUCED_COLOR_2 if i in ('europa', 'callisto', 'triton', 'enceladus', 'dione', 'phobos', 'tethys') else cv2.IMREAD_COLOR); w = min(4096, a.shape[1]); a = cv2.resize(a, (w, w // 2), interpolation=cv2.INTER_AREA); g = a.max(2)
    if lo < 0: m = np.abs(a.astype(int) - 38).max(2) > 5                                  # flat grey: never photographed
    elif lo: m = g > lo
    else: m = np.ones(g.shape, bool)
    hole = 1 - m.mean()
    if hole > 0:
        k = max(3, w // 340) | 1; raw = m.astype(np.uint8); big = cv2.morphologyEx(raw, cv2.MORPH_CLOSE, np.ones((k * 3, k * 3), np.uint8)); e = len(m) // 14; big[:e] = raw[:e]; big[-e:] = raw[-e:]; big[:, :e] = raw[:, :e]; big[:, -e:] = raw[:, -e:]; q = k * (5 if lo < 0 else 2) | 1; m = cv2.erode(big, np.ones((q, q), np.uint8), borderValue=1); a = fill(a, cv2.GaussianBlur(m.astype(np.float32), (0, 0), k / 3) * m)
    a = a.astype(np.float32); y = a @ np.float32([.11, .59, .30])
    if tint == 'ice':                                                                     # bright ice, brown cracks (Galileo colour pictures)
        t = np.clip((y - 72) / 98, 0, 1)[..., None] ** .85; a = (1 - t) * np.float32([66, 98, 138]) + t * np.float32([228, 236, 242])
    elif tint == 'haze':                                                                  # the ground seen by Cassini in infrared, under its orange haze
        t = np.clip((cv2.GaussianBlur(y, (0, 0), w / 1400) - 70) / 150, 0, 1)[..., None]; a = np.float32([62, 128, 196]) * (.70 + .46 * t)
    else: a = (y[..., None] + (a - y[..., None]) * sat) * np.float32(tint)[::-1]
    if mean: a = 255 * (np.clip(a / 255, 0, 1) ** (np.log(mean / 255) / np.log(np.clip(y.mean() if tint != 'ice' else a.mean(), 1, 254) / 255)))
    a = np.clip(a, 0, 255).astype(np.uint8); r = Image.fromarray(a[..., ::-1])
    if w >= 2048: r.save(os.path.join(OUT, i + '.webp'), quality=80, method=5)
    r.resize((1024, 512), Image.LANCZOS).save(os.path.join(OUT, i + '_1k.webp'), quality=84, method=5); print(i, w, 'sem foto %.0f%%' % (hole * 100), [round(os.path.getsize(os.path.join(OUT, i + e)) / 1e3) for e in ('.webp', '_1k.webp') if os.path.exists(os.path.join(OUT, i + e))], 'KB', flush=True)
for i in (sys.argv[1:] or M): build(i)
