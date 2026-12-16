#!/usr/bin/env python3
"""
de421_tables.py  Export JPL DE421 perturber tables for the N-body integrator.

DE421 (Folkner et al. 2008) is read with jplephem from the `de421` package
(pip install jplephem de421). Writes two binary tables of heliocentric
ecliptic-J2000 states (AU, AU/day, TDB), little-endian float64:

  fine.bin    Earth and Moon every 0.25 d   (6 numbers x 2 bodies per sample)
  coarse.bin  Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune, Pluto
              every 1 d                       (6 numbers x 8 bodies per sample)

plus tables.json with spans, steps, body order and DE421's GM constants.
Usage: python3 scripts/ephem/de421_tables.py OUTDIR [JD_START JD_END]
"""
import json, os, sys
import numpy as np
import de421
from jplephem.ephem import Ephemeris

AU = 149597870.7                       # km (IAU 2012)
EPS = np.radians(84381.448 / 3600.0)   # J2000 obliquity: ICRF -> ECLIPJ2000
CE, SE = np.cos(EPS), np.sin(EPS)

def to_ecl(v):
    x, y, z = v
    return np.array([x, CE * y + SE * z, -SE * y + CE * z])

def main():
    out = sys.argv[1]
    jd0 = float(sys.argv[2]) if len(sys.argv) > 2 else 2436934.5   # 1960-01-01
    jd1 = float(sys.argv[3]) if len(sys.argv) > 3 else 2477048.5   # 2070-01-01
    os.makedirs(out, exist_ok=True)
    e = Ephemeris(de421)
    emrat = float(e.EMRAT)

    def pv(name, jd):
        p, v = e.position_and_velocity(name, jd)
        return np.asarray(p), np.asarray(v)

    def helio(names, jd):
        sp, sv = pv('sun', jd)
        rows = []
        for nm in names:
            if nm in ('earth', 'moon'):
                bp, bv = pv('earthmoon', jd)
                mp, mv = pv('moon', jd)                     # geocentric Moon
                ep, ev = bp - mp / (1 + emrat), bv - mv / (1 + emrat)
                p, v = (ep, ev) if nm == 'earth' else (ep + mp, ev + mv)
            else:
                p, v = pv(nm, jd)
            rows.append(to_ecl((p - sp) / AU))
            rows.append(to_ecl((v - sv) / AU))
        # shape (bodies*2, 3, N) -> (N, bodies*6)
        a = np.stack(rows)                                   # (2B, 3, N)
        return a.transpose(2, 0, 1).reshape(a.shape[2], -1)

    meta = {'source': 'JPL DE421 via jplephem', 'frame': 'heliocentric ECLIPJ2000',
            'units': 'AU, AU/day, TDB', 'jd0': jd0, 'jd1': jd1, 'tables': {}}
    for tag, names, step in (('fine', ['earth', 'moon'], 0.25),
                             ('coarse', ['mercury', 'venus', 'mars', 'jupiter', 'saturn',
                                         'uranus', 'neptune', 'pluto'], 1.0)):
        n = int(round((jd1 - jd0) / step)) + 1
        jd = jd0 + step * np.arange(n)
        chunks = []
        for k in range(0, n, 20000):
            chunks.append(helio(names, jd[k:k + 20000]))
        arr = np.concatenate(chunks).astype('<f8')
        arr.tofile(os.path.join(out, tag + '.bin'))
        meta['tables'][tag] = {'bodies': names, 'step': step, 'n': n}
        print(tag, arr.shape, file=sys.stderr)

    # GM in AU^3/day^2 straight from DE421 (planets as systems, Earth and Moon split by EMRAT)
    c = {k: float(getattr(e, k)) for k in ('GMS', 'GM1', 'GM2', 'GMB', 'GM4', 'GM5', 'GM6', 'GM7', 'GM8', 'GM9')}
    meta['GM'] = {'sun': c['GMS'], 'mercury': c['GM1'], 'venus': c['GM2'],
                  'earth': c['GMB'] * emrat / (1 + emrat), 'moon': c['GMB'] / (1 + emrat),
                  'mars': c['GM4'], 'jupiter': c['GM5'], 'saturn': c['GM6'],
                  'uranus': c['GM7'], 'neptune': c['GM8'], 'pluto': c['GM9']}
    meta['EMRAT'] = emrat
    meta['CLIGHT_AU_DAY'] = float(e.CLIGHT) * 86400.0 / AU
    with open(os.path.join(out, 'tables.json'), 'w') as f:
        json.dump(meta, f, indent=1)

if __name__ == '__main__':
    main()
