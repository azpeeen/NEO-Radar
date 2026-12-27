'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const A = require('astronomy-engine');
const M = require('../src/physics/moon');
const relief = require('../src/data/moon/relief');

const wrap = (a) => ((a + 540) % 360) - 180, OB = 23.4392911 * Math.PI / 180;
const ecl = (v) => [v.x, Math.cos(OB) * v.y + Math.sin(OB) * v.z, -Math.sin(OB) * v.y + Math.cos(OB) * v.z];

test('moon: the face it shows and the side the Sun lights match JPL Horizons', () => {
  // Horizons, body 301 from 500@399, quantities 14 and 15: sub-Earth and sub-solar longitude, latitude
  const T = [['2026-12-27T00:00:00Z', 5.135362, -0.591508, 323.849205, -1.116668], ['2027-02-06T00:00:00Z', 357.977412, 1.321867, 185.237319, -0.124491], ['2027-03-19T00:00:00Z', 0.234314, -0.877579, 46.070213, 0.967639]];
  for (const [d, elon, elat, slon, slat] of T) {
    const t = A.MakeTime(new Date(d)), F = M.axes(A, t), g = ecl(A.GeoMoon(t)), s = ecl(A.GeoVector(A.Body.Sun, t, true)), e = M.place(M.toBody(F, g.map((v) => -v))), n = M.place(M.toBody(F, g.map((v, i) => s[i] - v)));
    [wrap(e.lon - elon), e.lat - elat, wrap(n.lon - slon), n.lat - slat].forEach((x) => assert.ok(Math.abs(x) < 0.01, d + ' ' + x));      // 0.01 degrees is 300 m of ground
  }
});

test('moon: axes are a right-handed frame, places go and come back', () => {
  const F = M.axes(A, A.MakeTime(new Date('2027-05-01T00:00:00Z'))), z = M.cross(F.x, F.y);
  z.forEach((v, i) => assert.ok(Math.abs(v - F.z[i]) < 1e-12)); const p = M.place(M.point(-43.3, -11.2)); assert.ok(Math.abs(p.lat + 43.3) < 1e-9 && Math.abs(p.lon + 11.2) < 1e-9);
  const L = M.local(M.point(20, 30)); assert.ok(Math.abs(M.dot(M.cross(L.e, L.n), L.u) - 1) < 1e-12); assert.ok(L.n[2] > 0);
  assert.ok(Math.abs(M.range(M.point(0, 0), M.point(0, 90)) - Math.PI / 2 * 1737.4) < 1e-6);
});

test('moon: light during the eclipse of 2028-12-31', () => {
  const at = (d) => { const t = A.MakeTime(new Date(d)), g = ecl(A.GeoMoon(t)).map((v) => -v * 149597870.7), s = ecl(A.GeoVector(A.Body.Sun, t, true)).map((v, i) => v * 149597870.7 + g[i]); return M.light(s, g); };
  assert.strictEqual(at('2028-12-31T12:00:00Z').sun, 1); const mid = at('2028-12-31T16:52:00Z'); assert.strictEqual(mid.sun, 0); assert.ok(mid.deep > 0.2 && mid.deep < 1);
  const half = at('2028-12-31T15:35:00Z').sun; assert.ok(half > 0 && half < 1, String(half));
});

test('moon: relief tiles are cut from the right file at the right place', () => {
  assert.match(relief.source(512, 0.9375, 0.46875, 23.4375).url, /SLDEM2015_512_00N_30N_000_045_FLOAT/); assert.match(relief.source(512, -43.125, -43.59375, -11.25).url, /SLDEM2015_512_60S_30S_315_360/);
  assert.match(relief.source(512, -70, -70.46875, 100).url, /LDEM_512_90S_45S_090_180/); assert.match(relief.source(256, 75, 74.0625, -90).url, /LDEM_256_00N_90N_180_360/); assert.match(relief.source(64, 90, 86.25, -180).url, /LDEM_64/);
  const b = Buffer.from('\r\n--X\r\nContent-Type: a\r\nContent-Range: bytes 4-7/99\r\n\r\nABCD\r\n--X\r\nContent-Range: bytes 9-10/99\r\n\r\nEF\r\n--X--\r\n'); assert.deepStrictEqual(relief.parts(b, 'multipart/byteranges; boundary=X').map(String), ['ABCD', 'EF']);
});

test('moon: the packed relief unpacks to known heights', () => {
  const b = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '../public/assets/textures/moon/relief_8.bin.gz'))), W = 2880, H = 1440, n = W * H; assert.strictEqual(b.length, n * 2);
  const h = (lat, lon) => { const y = Math.floor((90 - lat) * 8), x = Math.floor(((lon + 360) % 360) * 8); let v = 0; for (let i = 0; i <= x; i++) v = (v + (b[y * W + i] | (b[n + y * W + i] << 8))) << 16 >> 16; return v * 4; };
  assert.ok(Math.abs(h(0.67, 23.47) + 1930) < 60, 'Apollo 11 ' + h(0.67, 23.47)); assert.ok(h(5.4, 201.4 - 360) > 9500, 'highest region ' + h(5.4, -158.6)); assert.ok(h(-70.4, -172.5) < -7500, 'Antoniadi ' + h(-70.4, -172.5));
});

test('moon: names carry a position and a size', () => {
  const L = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/data/moon/names.json'))), t = L.find((n) => n[0] === 'Tycho'); assert.ok(L.length > 1900); assert.ok(Math.abs(t[1] + 43.3) < 0.1 && Math.abs(t[2] + 11.2) < 0.1 && Math.abs(t[3] - 85) < 3);
});
