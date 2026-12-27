'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('astronomy-engine');
const E = require('../src/data/events');

const DAY = 864e5, MIN = 6e4, DT = 69.2e3;                        // TD - UT these years, ms
const from = Date.parse('2026-12-27T00:00:00Z'), to = from + 1300 * DAY;
const list = (L) => L.map((e) => [new Date(e.t).toISOString().slice(0, 10), e]);

test('events: solar eclipses against the NASA catalog (Espenak)', () => {
  // greatest eclipse in TD, type
  const N = { '2027-02-06': ['16:00:47', 'annular'], '2027-08-02': ['10:07:49', 'total'], '2028-01-26': ['15:08:58', 'annular'], '2028-07-22': ['02:56:39', 'total'], '2029-01-14': ['17:13:47', 'partial'], '2029-06-12': ['04:06:13', 'partial'] }, L = new Map();
  let t = from; for (let k = 0; k < 6; k++) { for (const e of E.solar(t, t + 400 * DAY)) L.set(new Date(e.t).toISOString().slice(0, 10), e); t += 200 * DAY; }
  for (const [d, [hms, type]] of Object.entries(N)) { const e = L.get(d); assert.ok(e, d); assert.strictEqual(e.type, type); assert.ok(Math.abs(e.t + DT - Date.parse(d + 'T' + hms + 'Z')) < 20e3, d + ' ' + (e.t + DT - Date.parse(d + 'T' + hms + 'Z'))); assert.ok(e.t0 < e.t && e.t < e.t1); }
  const e = L.get('2027-08-02'); assert.ok(e.line.some((p) => Math.abs(p[0] - e.t) < 2 * MIN && Math.abs(p[1] - e.lat) < 0.8 && Math.abs(p[2] - e.lon) < 1.2), 'the path goes through the point of greatest eclipse');
  // First and last touch: a grid of observers sees nothing just outside the interval, and a bite just inside
  const bitten = (t) => { const T = A.MakeTime(new Date(t)); for (let la = -88; la <= 88; la += 4) for (let lo = -180; lo < 180; lo += 4) { const O = new A.Observer(la, lo, 0), m = A.Equator(A.Body.Moon, T, O, true, true), s = A.Equator(A.Body.Sun, T, O, true, true); if (A.AngleBetween(m.vec, s.vec) * Math.PI / 180 < 1737.4 / 149597870.7 / m.dist + 695700 / 149597870.7 / s.dist && A.Horizon(T, O, s.ra, s.dec).altitude > -0.3) return true; } return false; };
  assert.ok(!bitten(e.t0 - 2 * MIN) && bitten(e.t0 + 5 * MIN)); assert.ok(!bitten(e.t1 + 2 * MIN) && bitten(e.t1 - 5 * MIN));
});

test('events: lunar eclipses against the NASA catalog', () => {
  const N = { '2027-02-20': ['23:14:06', 'penumbral'], '2028-01-12': ['04:14:13', 'partial'], '2028-07-06': ['18:20:57', 'partial'], '2028-12-31': ['16:53:15', 'total'], '2029-06-26': ['03:23:22', 'total'] }, L = new Map(list(E.lunar(from, from + 930 * DAY)));
  for (const [d, [hms, type]] of Object.entries(N)) { const e = L.get(d); assert.ok(e, d); assert.strictEqual(e.type, type); assert.ok(Math.abs(e.t + DT - Date.parse(d + 'T' + hms + 'Z')) < 30e3, d); }
  const T = L.get('2028-12-31').total; assert.ok(Math.abs((T[1] - T[0]) / MIN - 71) < 2);
});

test('events: a total eclipse of the Moon is always on the list, however far', () => { assert.ok(E.lunar(from, from + 100 * DAY).some((e) => e.type === 'total')); });

test('events: meteor showers peak when the IMO calendar says', () => {
  const S = new Map(E.showers(from, from + 400 * DAY).map((e) => [e.id, e])), near = (id, iso, h) => { const d = Math.abs(S.get(id).t - Date.parse(iso)) / 36e5; assert.ok(d < h, id + ' off by ' + d.toFixed(2) + ' h'); };
  near('QUA-2026', '2027-01-04T03:25:00Z', 0.3); near('LYR-2027', '2027-04-23T01:40:00Z', 0.3); near('PER-2027', '2027-08-13T09:00:00Z', 1.5); near('GEM-2027', '2027-12-14T20:00:00Z', 1);
  for (const e of S.values()) assert.ok(e.t0 < e.t && e.t < e.t1, e.id);
});

test('events: the list is in order, with unique ids and nothing already over', () => {
  const now = Date.parse('2027-03-01T00:00:00Z'), L = E.computed(now); assert.strictEqual(new Set(L.map((e) => e.id)).size, L.length); assert.ok(L.length > 60);
  for (const e of L) { assert.ok(e.title && e.sub && e.t0 <= e.t && e.t <= e.t1, e.id); assert.ok(!/\u2014/.test(e.title + e.sub)); }
  const c = L.find((e) => e.id.startsWith('conj-Venus-Saturn')); assert.ok(c && c.deg < 1 && new Date(c.t).toISOString().startsWith('2027-05-07'));
});
