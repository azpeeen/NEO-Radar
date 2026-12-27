'use strict';
// The time ruler and the words of the radar's interface (public/js/hudpage.js)
const test = require('node:test'), assert = require('node:assert');
global.document = global.document || { addEventListener() {} };
const hud = require('../public/js/hudpage.js');
const DAY = 864e5, unit = (k) => hud.units.find((u) => u[0] === k);
const list = (k, from, to, off) => { const out = []; hud.ticks(unit(k), Date.parse(from), Date.parse(to), off, (t) => out.push(new Date(t).toISOString())); return out; };

test('ruler: days, months and years start at midnight of the chosen time zone', () => {
  const brt = -3 * 36e5;
  assert.deepStrictEqual(list('d', '2026-12-26T12:00Z', '2026-12-28T12:00Z', brt), ['2026-12-27T03:00:00.000Z', '2026-12-28T03:00:00.000Z']);
  assert.deepStrictEqual(list('M', '2026-12-26T12:00Z', '2027-03-02T00:00Z', brt), ['2027-01-01T03:00:00.000Z', '2027-02-01T03:00:00.000Z', '2027-03-01T03:00:00.000Z']);
  assert.deepStrictEqual(list('y', '2026-12-26T12:00Z', '2028-06-01T00:00Z', 0), ['2027-01-01T00:00:00.000Z', '2028-01-01T00:00:00.000Z']);
  assert.deepStrictEqual(list('D', '2026-12-26T12:00Z', '2045-01-01T00:00Z', 0), ['2030-01-01T00:00:00.000Z', '2040-01-01T00:00:00.000Z']);
});
test('ruler: the week marks are Mondays', () => {
  const w = list('w', '2026-12-01T00:00Z', '2027-02-01T00:00Z', 0);
  assert.ok(w.length >= 8); w.forEach((t) => assert.strictEqual(new Date(t).getUTCDay(), 1));
});
test('ruler: every unit is longer than the one before', () => { for (let i = 1; i < hud.units.length; i++) assert.ok(hud.units[i][1] > hud.units[i - 1][1]); });
test('eclipse curve: share of the solar disc behind the Moon', () => {
  const c = hud.covered;
  assert.strictEqual(c(1, 0.27, 0.26), 0);                              // apart
  assert.strictEqual(c(0, 0.26, 0.27), 1);                              // total
  assert.ok(Math.abs(c(0, 0.27, 0.25) - (0.25 / 0.27) ** 2) < 1e-12);   // annular: a ring is left
  // equal discs, centres one radius apart: 2/3 - sqrt(3)/(2 pi) of the area
  assert.ok(Math.abs(c(0.27, 0.27, 0.27) - (2 / 3 - Math.sqrt(3) / (2 * Math.PI))) < 1e-9);
  let last = 1; for (let d = 0; d < 0.6; d += 0.01) { const v = c(d, 0.27, 0.265); assert.ok(v <= last + 1e-12 && v >= 0); last = v; }
});
test('words: speeds, distances and dates', () => {
  assert.strictEqual(hud.rateText(1), 'Real time'); assert.strictEqual(hud.rateText(86400), '1 day per second'); assert.strictEqual(hud.rateText(600), '10 minutes per second'); assert.strictEqual(hud.rateText(31556952, true), '1 y/s');
  assert.strictEqual(hud.kmWords(37922), '37,922 km'); assert.strictEqual(hud.kmWords(3225259), '3.23 million km'); assert.strictEqual(hud.kmWords(1.3934e9), '1.39 billion km');
  assert.strictEqual(hud.date('2029\u00b704\u00b713'), '13 April 2029');
});
