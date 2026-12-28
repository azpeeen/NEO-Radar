'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseSolarWind } = require('../routes/api');

// Rows as NOAA SWPC serves them in /json/rtsw/ (28 December 2026)
const W = (t, source, active, v, n, T, q) => ({ time_tag: '2026-12-28T' + t + ':00', active, source, proton_speed: v, proton_density: n, proton_temperature: T, overall_quality: q || 0 });
const M = (t, source, active, x, y, z) => ({ time_tag: '2026-12-28T' + t + ':00', active, source, bx_gsm: x, by_gsm: y, bz_gsm: z, overall_quality: 0 });

test('solar wind: median of the last five minutes of the spacecraft NOAA marks as active', () => {
  const r = parseSolarWind([W('00:03', 'ACE', false, 412, 0.13, 6e4), W('00:02', 'SOLAR1', true, 432, 1.98, 71896), W('00:01', 'SOLAR1', true, 900, 1.99, 7e4), W('00:00', 'SOLAR1', true, 431, 1.95, 7e4), W('23:59', 'SOLAR1', true, 429, 60, 7e4)].map((x, i) => i === 4 ? { ...x, time_tag: '2026-12-27T23:59:00' } : x),
    [M('00:02', 'SOLAR1', true, 2.67, 2.94, 2.31), M('00:02', 'ACE', false, 9, 9, 9)]);
  assert.strictEqual(r.craft, 'SOLAR-1'); assert.strictEqual(r.time, '2026-12-28T00:02:00.000Z');
  assert.strictEqual(r.v, 431.5); assert.ok(Math.abs(r.n - 1.985) < 1e-9); assert.deepStrictEqual(r.Bgsm, [2.67, 2.94, 2.31]);      // one bad minute does not move it
});

test('solar wind: another spacecraft takes over when the active one goes silent, and bad rows are ignored', () => {
  const r = parseSolarWind([W('02:00', 'IMAP', false, 427, 4.4, 7e4), W('01:59', 'IMAP', false, null, 4.4, 7e4), W('01:58', 'IMAP', false, 5000, 4.4, 7e4, 1), W('00:02', 'SOLAR1', true, 432, 2, 7e4)], null);
  assert.strictEqual(r.craft, 'IMAP'); assert.strictEqual(r.v, 427); assert.strictEqual(r.Bgsm, null);
  assert.strictEqual(parseSolarWind([], []), null); assert.strictEqual(parseSolarWind({ error: 1 }, null), null); assert.strictEqual(parseSolarWind([W('00:02', 'SOLAR1', true, 432, -9999, 7e4)], null), null);
});
