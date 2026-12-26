'use strict';
// The Sun: rotation elements against Meeus and against NOAA's own longitudes,
// the sunspot feed parser, and the statistical Sun used on other dates.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const A = require('astronomy-engine');
const S = require('../src/physics/sun');
const { parseSolarRegions } = require('../routes/api');
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: got ${a}, expected ${b} ± ${tol}`);

// Meeus, Astronomical Algorithms, example 29.a: 1992 October 13, 0h TD
{
  const jd = 2448908.5, l = (19.90234 - 1.3958333 * (jd - 2451545) / 36525) * Math.PI / 180;     // Earth, J2000 ecliptic
  const p = S.subPoint(jd, [Math.cos(l), Math.sin(l), 0]);
  near(p.L, 238.63, 0.05, 'Carrington longitude of the disc centre');
  near(p.B, 5.99, 0.02, 'heliographic latitude of the disc centre');
}
// The frame is a rotation (x, y, z right-handed, unit length)
{
  const F = S.frame(2461400.7), d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  near(d(F.x, F.x), 1, 1e-12, '|x|'); near(d(F.x, F.y), 0, 1e-12, 'x.y'); near(d(F.y, F.z), 0, 1e-12, 'y.z');
  near(F.x[1] * F.y[2] - F.x[2] * F.y[1], F.z[0], 1e-12, 'x cross y = z');
}
// NOAA gives each region both a Carrington longitude and a distance from the
// central meridian (east positive). Ours must turn one into the other.
{
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'solar-regions.json'), 'utf8'));
  const rows = parseSolarRegions(raw); assert(rows.length > 10);
  let sum = 0, n = 0;
  raw.forEach((r) => {
    if (r.longitude == null || r.carrington_longitude == null) return;
    const q = rows.find((x) => x.id === r.region && x.lon === r.carrington_longitude); if (!q) return;
    const t = A.MakeTime(new Date((q.jd - 2440587.5) * 864e5)), e = A.Ecliptic(A.HelioVector('Earth', t)).vec;
    const d = (r.carrington_longitude - S.subPoint(q.jd, [e.x, e.y, e.z]).L + r.longitude + 540) % 360 - 180;
    assert(Math.abs(d) < 6, `region ${r.region} is ${d} deg off`); sum += d; n++;
  });
  assert(n > 10); near(sum / n, 0, 1.5, 'mean longitude difference with NOAA');
  // Junk rows are dropped, not drawn
  assert.strictEqual(parseSolarRegions([{ observed_date: 'x' }, { observed_date: '2026-12-01', region: 1, latitude: 95, carrington_longitude: 10 }]), null);
  assert.strictEqual(parseSolarRegions({}), null);

  // Observed on covered dates, model elsewhere
  const last = Math.max(...rows.map((r) => r.jd));
  assert.strictEqual(S.observedRegions(rows, last).source, 'noaa');
  assert.strictEqual(S.observedRegions(rows, last + 30), null);
  assert.strictEqual(S.observedRegions(null, last), null);
  // A region drifts with the rotation at its latitude, slower than Carrington's near the poles
  const r = S.observedRegions([{ id: 1, jd: 100, lat: 40, lon: 180, area: 100, spots: 3, extent: 5 }], 104).regions[0];
  near(r.lon, 180 + (S.spin(40) - S.CARRINGTON) * 4, 1e-9, 'drift'); assert(r.lon < 180);
}
// Spots add up to the area of the region (r is the radius of a cap, in degrees)
{
  const sp = S.spotsOf({ id: 4592, lat: 15, lon: 90, area: 400, spots: 9, extent: 10 });
  const msh = sp.reduce((a, s) => a + Math.pow(s.r * Math.PI / 180, 2) / 2 * 1e6, 0);
  near(msh, 400, 1, 'spot area'); assert.strictEqual(sp.length, 9);
  assert(sp[0].lon > sp[1].lon && sp[0].lat < sp[1].lat, 'leader to the west and closer to the equator');
  assert.deepStrictEqual(S.spotsOf({ id: 1, lat: 0, lon: 0, area: 0, spots: 0, extent: 2 }), []);
}
// The cycle: minimum of December 2019, maximum of late 2024
{
  const jd = (y) => 2451545 + (y - 2000) * 365.25, c = (y) => S.cycle(jd(y)).ssn;
  assert(c(2019.95) < 20 && c(2024.7) > 130 && c(2024.7) < 175 && c(2008.9) < 20);
  assert(S.spotLatitude(6) > 24 && S.spotLatitude(100) < 12, 'butterfly diagram');
  // Same date, same Sun, whichever way time was scrubbed
  assert.deepStrictEqual(S.modelRegions(jd(2030)), S.modelRegions(jd(2030)));
  const many = S.modelRegions(jd(2024.7)).regions.filter((r) => r.area > 0).length, few = S.modelRegions(jd(2019.95)).regions.filter((r) => r.area > 0).length;
  assert(many > few);
}
near(360 / S.spin(0), 24.47, 0.02, 'equatorial rotation, days'); near(S.limbAlpha(0.55), 0.508, 0.002, 'limb darkening exponent at 550 nm');
near(S.corona(2) * 1e8, 1.85, 0.05, 'K corona at 2 radii, 1e-8 of the disc centre (Baumbach)');
console.log('sun: ok');
