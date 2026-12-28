'use strict';
// The sky file (scripts/sky/build.py): 8 bytes per star, brightest first
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const b = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'sky', 'stars.bin'));
const star = (i) => ({ p: [0, 2, 4].map((k) => b.readInt16LE(i * 8 + k) / 32767), v: b[i * 8 + 6] / 24 - 2, bv: b[i * 8 + 7] / 85 - 0.5 });
// Ecliptic J2000 direction from right ascension (h) and declination (deg)
const dir = (ra, de) => {
  const D = Math.PI / 180, a = ra * 15 * D, d = de * D, e = 23.4392911 * D;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  return [x, Math.cos(e) * y + Math.sin(e) * z, -Math.sin(e) * y + Math.cos(e) * z];
};
const sep = (a, c) => Math.atan2(Math.hypot(a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]), a[0] * c[0] + a[1] * c[1] + a[2] * c[2]) * 180 / Math.PI;

test('sky: every star is a direction, from the brightest to the faintest', () => {
  const n = b.length / 8; assert.strictEqual(n, 61293);
  for (let i = 0, last = -9; i < n; i++) {
    const s = star(i); assert.ok(s.v >= last, 'star ' + i); last = s.v;
    assert.ok(Math.abs(Math.hypot(...s.p) - 1) < 1e-3, 'star ' + i);
  }
});
test('sky: bright stars are where they should be, with their colors', () => {
  const near = (ra, de) => { let best = null; for (let i = 0; i < 60; i++) { const s = star(i), d = sep(s.p, dir(ra, de)); if (!best || d < best.d) best = { d, ...s }; } return best; };
  // name, RA (h), Dec, V, B-V
  for (const [name, ra, de, v, bv] of [['Sirius', 6.7525, -16.716, -1.44, 0.01], ['Vega', 18.6156, 38.784, 0.03, 0], ['Betelgeuse', 5.9195, 7.407, 0.45, 1.5], ['Antares', 16.4901, -26.432, 1.06, 1.87], ['Rigel', 5.2423, -8.202, 0.18, -0.03]]) {
    const s = near(ra, de); assert.ok(s.d < 0.02, name + ' is ' + s.d + ' deg off'); assert.ok(Math.abs(s.v - v) < 0.06, name + ' V ' + s.v); assert.ok(Math.abs(s.bv - bv) < 0.06, name + ' B-V ' + s.bv);
  }
});
test('sky: the galactic axes point at the center and the pole of the galaxy', () => {
  const A = [[-0.0548755604, -0.8734370902, -0.4838350155], [0.4941094279, -0.4448296300, 0.7469822445], [-0.8676661490, -0.1980763734, 0.4559837762]];
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'sky.js'), 'utf8');
  A.flat().forEach((v) => assert.ok(src.includes(String(Math.abs(v))), 'axis ' + v));
  const e = 23.4392911 * Math.PI / 180, ecl = (v) => [v[0], Math.cos(e) * v[1] + Math.sin(e) * v[2], -Math.sin(e) * v[1] + Math.cos(e) * v[2]];
  assert.ok(sep(ecl(A[0]), dir(17.76033, -28.93618)) < 0.01); assert.ok(sep(ecl(A[2]), dir(12.8573, 27.12825)) < 0.01);
});
