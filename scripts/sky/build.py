"""
The night sky behind the radar, from two public sources:

  public/assets/sky/stars.bin       the Hipparcos stars brighter than V = 8.5 (ESA), brightest first,
                                    moved to 2026 with their own motion. 8 bytes each: x y z as int16
                                    (ecliptic J2000), (V + 2) * 24, (B-V + 0.5) * 85
  public/assets/sky/milkyway.webp   the light of the 1.7 billion stars Gaia measured that are not in
                                    the list above: NASA SVS, Deep Star Maps 2020 (Ernie Wright),
                                    ESA/Gaia/DPAC. Galactic coordinates, centre in the middle

  pip install OpenEXR opencv-python-headless numpy
  python3 scripts/sky/build.py <folder with hip.csv and milkyway_2020_4k_gal.exr>

hip.csv (ask in slices of 40,000 stars, the server cuts longer answers): https://gea.esac.esa.int/tap-server/tap/sync (ADQL, FORMAT=csv)
  SELECT hip,vmag,ra,de,pmra,pmde,b_v FROM public.hipparcos WHERE vmag < 8.5
milkyway_2020_4k_gal.exr: https://svs.gsfc.nasa.gov/4851
"""
import csv, os, sys
import cv2, numpy as np, OpenEXR

src, out = sys.argv[1], os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'assets', 'sky')
os.makedirs(out, exist_ok=True)
D = np.pi / 180

# ---- stars
R = [r for r in csv.DictReader(open(os.path.join(src, 'hip.csv'))) if r['vmag'] and r['ra'] and r['de'] and float(r['vmag']) < 8.5]
f = lambda k, d=0.0: np.array([float(r[k]) if r[k] else d for r in R])
V, ra, de, bv = f('vmag'), f('ra'), f('de'), f('b_v', 0.6)
years = 2026.5 - 1991.25
de2 = de + f('pmde') / 3.6e6 * years
ra2 = ra + f('pmra') / 3.6e6 * years / np.maximum(np.cos(de * D), 1e-3)
x, y, z = np.cos(de2 * D) * np.cos(ra2 * D), np.cos(de2 * D) * np.sin(ra2 * D), np.sin(de2 * D)
e = 23.4392911 * D
P = np.stack([x, np.cos(e) * y + np.sin(e) * z, -np.sin(e) * y + np.cos(e) * z], 1)
o = np.argsort(V, kind='stable')
b = np.zeros(len(o), dtype=[('p', '<i2', 3), ('m', 'u1'), ('c', 'u1')])
b['p'] = np.round(P[o] * 32767); b['m'] = np.clip(np.round((V[o] + 2) * 24), 0, 255); b['c'] = np.clip(np.round((bv[o] + 0.5) * 85), 0, 255)
b.tofile(os.path.join(out, 'stars.bin'))
print(len(o), 'stars,', os.path.getsize(os.path.join(out, 'stars.bin')), 'bytes; brightest V', V[o][:4])

# ---- Milky Way
c = OpenEXR.File(os.path.join(src, 'milkyway_2020_4k_gal.exr')).channels()
g = np.asarray(c['RGB'].pixels if 'RGB' in c else np.stack([c[k].pixels for k in 'RGB'], -1), np.float32)
H, W = g.shape[:2]
# Away from the band the map is grain: single faint stars too coarse for a close look. Smooth it
# there, more toward the poles, where a pixel is narrower on the sky, and keep the detail in the band
def soft(a, s):
    k = np.concatenate([a[:, -64:], a, a[:, :64]], 1); return cv2.GaussianBlur(k, (0, 0), s)[:, 64:-64]
s3, s9 = soft(g, 2.2), soft(g, 9)
L = s9.mean(2, keepdims=True)
w = np.clip((L - 0.012) / 0.05, 0, 1); w = w * w * (3 - 2 * w)
pole = np.abs((np.arange(H) + 0.5) / H - 0.5)[:, None, None] * 2
far = np.clip((pole - 0.45) / 0.3, 0, 1)
a = (s3 * (1 - far) + s9 * far) * (1 - w) + (g * 0.75 + s3 * 0.25) * w
# The faintest level is the same all over the sky: that is the black of the picture
floor = np.median(a[: H // 6].reshape(-1, 3), 0)
a = np.maximum(0, a - floor * 0.96)
q = np.clip(np.sqrt(a / 0.6), 0, 1) * 255 + np.random.default_rng(1).uniform(-0.5, 0.5, a.shape)
q = np.clip(np.round(q), 0, 255).astype(np.uint8)[:, :, ::-1]
for name, im in (('milkyway.webp', q), ('milkyway-2k.webp', cv2.resize(q, (W // 2, H // 2), interpolation=cv2.INTER_AREA))):      # the small one is for phones
    cv2.imwrite(os.path.join(out, name), im, [cv2.IMWRITE_WEBP_QUALITY, 84])
    print(name, os.path.getsize(os.path.join(out, name)), 'bytes')
