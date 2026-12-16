'use strict';
// MPCORB fixed-width lines -> elements (J2000 ecliptic, heliocentric osculating, TT epoch)
const fs = require('fs');

function unpackEpoch(p) {
  const cent = { I: 1800, J: 1900, K: 2000 }[p[0]];
  const year = cent + parseInt(p.slice(1, 3), 10);
  const code = (c) => (c >= '1' && c <= '9') ? c.charCodeAt(0) - 48 : c.charCodeAt(0) - 55;   // A=10 ...
  const month = code(p[3]), day = code(p[4]);
  return julianDay(year, month, day);
}
function julianDay(y, m, d) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
}
function parseLine(L) {
  const num = (a, b) => parseFloat(L.slice(a, b));
  return {
    packed: L.slice(0, 7).trim(), H: num(8, 13), G: num(14, 19), epoch: unpackEpoch(L.slice(20, 25).trim()),
    M: num(26, 35), w: num(37, 46), node: num(48, 57), i: num(59, 68), e: num(70, 79), n: num(80, 91), a: num(92, 103),
    U: L[105] && L[105] !== ' ' ? L[105] : null, ref: L.slice(107, 116).trim(), nobs: parseInt(L.slice(117, 122), 10) || null,
    arc: L.slice(127, 136).trim(), readable: L.slice(166, 194).trim(), lastObs: L.slice(194, 202).trim(),
  };
}
let _cache = null;
function loadMPC(file) {
  if (_cache) return _cache;
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 160);
  _cache = lines.map(parseLine);
  return _cache;
}
// Find by number "(99942)", by readable designation "2024 YR4", or by name
function findMPC(rows, key) {
  const k = String(key).trim();
  return rows.find((r) => r.readable.startsWith('(' + k + ')'))
      || rows.find((r) => r.readable === k)
      || rows.find((r) => r.readable.replace(/^\(\d+\)\s*/, '') === k);
}
module.exports = { parseLine, loadMPC, findMPC, julianDay, unpackEpoch };
