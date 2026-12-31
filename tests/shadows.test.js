'use strict';
// Shadows of the moons on their planets, against what was seen in the sky
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const S = require('../src/physics/shadows.js');
global.THREE = undefined;
global.Astronomy = require('astronomy-engine');
const A = global.Astronomy;
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'threejs.js'), 'utf8');
const R = new Function(src.slice(0, src.indexOf('/* ── Seeded PRNG')) + ';return {MOONS,moonLocalPos,iauPoleFrame,SIM_EPOCH_D_TT,FLATTENING};')();
const DAY = 864e5, AU = 149597870.7, C = 499.004784;        // s per AU
const J2000 = Date.UTC(2000, 0, 1, 12);

// Ecliptic J2000 position of Jupiter from the Sun, AU
const eclip = (t) => { const v = A.HelioVector(A.Body.Jupiter, t), e = 23.4392911 * Math.PI / 180; return [v.x, Math.cos(e) * v.y + Math.sin(e) * v.z, -Math.sin(e) * v.y + Math.cos(e) * v.z]; };
const simOf = (ms) => A.MakeTime(new Date(ms)).tt - R.SIM_EPOCH_D_TT;
const pole = R.iauPoleFrame('jupiter', R.SIM_EPOCH_D_TT).pole;
const at = (id) => (d) => {
  const t = A.AstroTime.FromTerrestrialTime(R.SIM_EPOCH_D_TT + d), J = eclip(t), m = R.moonLocalPos(R.MOONS.find((x) => x.id === id), d);
  return S.axis([m.x, m.y, m.z], S.unit(J.map((v) => -v)), 71492 / AU, R.FLATTENING.jupiter, pole);
};
const shadowOn = (id) => { const f = at(id); return (d) => { const o = f(d); return o.side > 0 && o.miss < 1; }; };
const inShadow = (id) => { const f = at(id); return (d) => { const o = f(d); return o.side < 0 && o.miss < 1; }; };

test('shadows: the triple shadow on Jupiter of 24 January 2015', () => {
  // Times seen from the Earth (Sky & Telescope, JPL): the light took 36 minutes
  const from = Date.UTC(2015, 0, 24, 0), late = A.GeoVector(A.Body.Jupiter, A.MakeTime(new Date(from)), true).Length() * C * 1000;
  const seen = { callisto: [[3, 11], [8, 0]], io: [[4, 35], [6, 52]], europa: [[6, 27], [9, 22]] };
  let worst = 0;
  for (const id in seen) {
    const s0 = simOf(from), n = S.next(shadowOn(id), s0, 0.02, 1);
    seen[id].forEach(([h, m], i) => {
      const got = from + ((i ? n.t1 : n.t0) - s0) * DAY + late, off = Math.abs(got - Date.UTC(2015, 0, 24, h, m)) / 6e4;
      worst = Math.max(worst, off); assert.ok(off < 5, `${id} ${i ? 'leaves' : 'arrives'} ${off.toFixed(1)} min off`);
    });
  }
  console.log('shadows: worst ' + worst.toFixed(1) + ' min against the times published for 24 Jan 2015');
});
test('shadows: Io goes through the shadow of Jupiter on every orbit', () => {
  const s0 = simOf(Date.UTC(2026, 11, 30)); let t = s0, last = null;
  for (let i = 0; i < 6; i++) { const n = S.next(inShadow('io'), t, 0.02, 3); assert.ok(n); const h = (n.t1 - n.t0) * 24; assert.ok(h > 1.9 && h < 2.5, h + ' h'); if (last) assert.ok(Math.abs(n.t0 - last - 1.7699) < 0.01, 'every ' + (n.t0 - last) + ' d'); last = n.t0; t = n.t1 + 0.1; }
});
test('shadows: what is left of the Sun', () => {
  assert.strictEqual(S.cover(2.1, 1, 1), 0); assert.ok(S.cover(0, 1, 1.02) > 0.9999);
  // A Moon 93% as wide as the Sun leaves 13.5% of the disc, but only the dim rim
  const ring = 1 - S.cover(0, 1, 0.93); assert.ok(ring > 0.07 && ring < 0.115, 'ring ' + ring);
  let last = 1.1; for (let s = 0; s < 2; s += 0.05) { const k = S.cover(s, 1, 0.97); assert.ok(k <= last + 1e-9); last = k; }
});
test('shadows: on a flattened planet the axis meets the ground', () => {
  const L = S.unit([1, 0.2, 0.3]), pole = [0, 0, 1], f = 0.065, o = S.axis([5.9, 1.4, 2.0], L, 1, f, pole);
  assert.ok(o.hit && o.side > 0); const h = o.hit; assert.ok(Math.abs(Math.hypot(h[0], h[1], h[2] / (1 - f)) - 1) < 1e-9); assert.ok(S.dot(h, L) > 0);
});
