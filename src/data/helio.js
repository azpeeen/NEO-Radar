'use strict';
/* Reading the solar wind and solar field files, for the build script and for the
   server, which keeps the last weeks up to date. */
const zlib = require('zlib');
const H = require('../physics/heliosphere');
const J0 = 2438360.5;                       // 27 November 1963: first wind measurement kept
const JD = (ms) => ms / 864e5 + 2440587.5;

/** Hourly rows of an OMNI2 file: { jd (middle of the hour), v km/s, n cm^-3 }, NaN when missing */
function omniRows(text) {
  const out = [];
  for (const l of text.split('\n')) {
    const c = l.trim().split(/\s+/); if (c.length < 50) continue; const v = +c[24], n = +c[23];
    if (v < 9999 || n < 999) out.push({ jd: JD(Date.UTC(+c[0], 0, +c[1], +c[2], 30)), v: v < 9999 ? v : NaN, n: n < 999 ? n : NaN });
  }
  return out;
}
/* acc: [sum v, count, sum n, count] per 3-hour bin; packed as two bytes, 255 = nothing measured */
function add(acc, jd, v, n, base) { const k = Math.floor((jd - J0) * 8) - (base || 0); if (k < 0 || 4 * k >= acc.length) return; if (v > 0) { acc[4 * k] += v; acc[4 * k + 1]++; } if (n > 0) { acc[4 * k + 2] += n; acc[4 * k + 3]++; } }
function pack(acc, k) {
  const v = acc[4 * k + 1] ? acc[4 * k] / acc[4 * k + 1] : 0, n = acc[4 * k + 3] ? acc[4 * k + 2] / acc[4 * k + 3] : 0;
  return [v ? Math.max(0, Math.min(254, Math.round((v - 200) / 4))) : 255, n ? Math.max(0, Math.min(254, Math.round(Math.log10(n * 10) * 80))) : 255];
}

/** Coefficients as the Wilcox Solar Observatory writes them (microtesla) */
function wso(text) {
  const L = text.split('\n').map(l => l.replace(/\s*[gh]'s.*/, '').trim().split(/\s+/).map(Number)).filter(a => Number.isInteger(a[0]) && a.length === a[0] + 2).map(a => a.slice(1));
  return L.length === 20 ? { g: L.slice(0, 10), h: L.slice(10) } : null;
}
/** Harmonics of a GONG synoptic map (unzipped FITS, gauss) in microtesla */
function gong(buf) {
  const card = {}; let e = 0;
  for (; e < buf.length; e += 80) { const s = buf.toString('latin1', e, e + 80); if (s.startsWith('END ')) break; const m = s.match(/^(\w+)\s*= *('?[^/']*)/); if (m) card[m[1]] = m[2].replace("'", '').trim(); }
  const nx = +card.NAXIS1, ny = +card.NAXIS2, o = Math.ceil((e + 80) / 2880) * 2880; if (nx !== 360 || ny !== 180 || card.BITPIX !== '-32' || buf.length < o + 4 * nx * ny) return null;
  const a = new Float32Array(nx * ny); for (let i = 0; i < a.length; i++) a[i] = buf.readFloatBE(o + 4 * i) * 100;
  const c = H.harmonics(a, nx, ny, +card.LONG0); c.g[0][0] = 0; return c;
}
/** 110 numbers: g then h, l = 0 to 9, m = 0 to l */
const flat = (co) => [].concat(...co.g, ...co.h);

module.exports = { J0, JD, omniRows, add, pack, wso, gong, flat };
