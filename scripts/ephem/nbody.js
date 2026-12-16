'use strict';
/**
 * nbody.js  High-accuracy N-body propagation for small bodies (build time).
 *
 * Heliocentric ecliptic J2000, AU, AU/day, TDB. The test body feels:
 *   - the Sun, with the 1PN (Schwarzschild) relativistic correction
 *   - Mercury, Venus, Earth, Moon, Mars, Jupiter, Saturn, Uranus, Neptune
 *     and Pluto from JPL DE421 (tables written by de421_tables.py),
 *     interpolated with cubic Hermite polynomials (sub-metre for planets,
 *     about 10 m for the Moon at a 6-hour step)
 *   - the indirect term of the heliocentric frame
 *   - optional comet non-gravitational acceleration (Marsden et al. 1973)
 * Integrator: Gragg-Bulirsch-Stoer with polynomial extrapolation and step
 * control (Hairer, Norsett & Wanner, "Solving ODEs I", II.9).
 */
const fs = require('fs');
const path = require('path');

// ── DE421 tables ──────────────────────────────────────────────────────────────
function loadTables(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'tables.json'), 'utf8'));
  const tabs = {};
  for (const tag of Object.keys(meta.tables)) {
    const buf = fs.readFileSync(path.join(dir, tag + '.bin'));
    const arr = new Float64Array(buf.buffer, buf.byteOffset, buf.length / 8);
    const t = meta.tables[tag];
    tabs[tag] = { data: arr, step: t.step, n: t.n, bodies: t.bodies, w: t.bodies.length * 6 };
  }
  const order = ['mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
  const where = order.map((b) => {
    for (const tag of Object.keys(tabs)) {
      const k = tabs[tag].bodies.indexOf(b);
      if (k >= 0) return { tab: tabs[tag], off: k * 6 };
    }
    throw new Error('body missing from tables: ' + b);
  });
  const GM = order.map((b) => meta.GM[b]);
  return { meta, order, where, GM, GMS: meta.GM.sun, C: meta.CLIGHT_AU_DAY, jd0: meta.jd0, jd1: meta.jd1 };
}

// Heliocentric state of every perturber at jd (Hermite on the tabulated pos/vel)
function bodyStates(E, jd, out /* Float64Array(10*6) */) {
  for (let b = 0; b < E.order.length; b++) {
    const { tab, off } = E.where[b];
    const u = (jd - E.jd0) / tab.step;
    let k = Math.floor(u);
    if (k < 0 || k >= tab.n - 1) throw new Error('jd outside DE421 tables: ' + jd);
    const s = u - k, h = tab.step;
    const i0 = k * tab.w + off, i1 = i0 + tab.w, d = tab.data;
    const s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    const g00 = (6 * s2 - 6 * s) / h, g10 = 3 * s2 - 4 * s + 1, g01 = (-6 * s2 + 6 * s) / h, g11 = 3 * s2 - 2 * s;
    const o = b * 6;
    for (let c = 0; c < 3; c++) {
      const p0 = d[i0 + c], v0 = d[i0 + 3 + c], p1 = d[i1 + c], v1 = d[i1 + 3 + c];
      out[o + c] = h00 * p0 + h10 * h * v0 + h01 * p1 + h11 * h * v1;
      out[o + 3 + c] = g00 * p0 + g10 * v0 + g01 * p1 + g11 * v1;
    }
  }
  return out;
}

// Marsden-Sekanina-Yeomans water-ice g(r)
function gMarsden(r) {
  const x = r / 2.808;
  return 0.1112620426 * Math.pow(x, -2.15) * Math.pow(1 + Math.pow(x, 5.093), -4.6142);
}

function makeDeriv(E, opts) {
  const bs = new Float64Array(E.order.length * 6);
  const GR = opts && opts.relativity !== false;
  const ng = opts && opts.nongrav;               // { A1, A2, A3 } AU/d^2
  const C2 = E.C * E.C;
  return function deriv(t, y, dy) {
    bodyStates(E, t, bs);
    const x = y[0], yy = y[1], z = y[2], vx = y[3], vy = y[4], vz = y[5];
    const r2 = x * x + yy * yy + z * z, r = Math.sqrt(r2), r3 = r2 * r;
    let ax = -E.GMS * x / r3, ay = -E.GMS * yy / r3, az = -E.GMS * z / r3;
    for (let b = 0; b < E.order.length; b++) {
      const o = b * 6, px = bs[o], py = bs[o + 1], pz = bs[o + 2];
      const dx = px - x, dyy = py - yy, dz = pz - z;
      const d2 = dx * dx + dyy * dyy + dz * dz, d3 = d2 * Math.sqrt(d2);
      const p2 = px * px + py * py + pz * pz, p3 = p2 * Math.sqrt(p2);
      const gm = E.GM[b];
      ax += gm * (dx / d3 - px / p3); ay += gm * (dyy / d3 - py / p3); az += gm * (dz / d3 - pz / p3);
    }
    if (GR) {
      const v2 = vx * vx + vy * vy + vz * vz, rv = x * vx + yy * vy + z * vz;
      const k = E.GMS / (C2 * r3), f = 4 * E.GMS / r - v2;
      ax += k * (f * x + 4 * rv * vx); ay += k * (f * yy + 4 * rv * vy); az += k * (f * z + 4 * rv * vz);
    }
    if (ng) {
      // radial, transverse (in the orbit plane, along motion), normal (h direction)
      const g = gMarsden(r);
      const hx = yy * vz - z * vy, hy = z * vx - x * vz, hz = x * vy - yy * vx, hm = Math.hypot(hx, hy, hz);
      const nx = hx / hm, ny = hy / hm, nz = hz / hm;
      const rx = x / r, ry = yy / r, rz = z / r;
      const tx = ny * rz - nz * ry, ty = nz * rx - nx * rz, tz = nx * ry - ny * rx;
      const A1 = (ng.A1 || 0) * g, A2 = (ng.A2 || 0) * g, A3 = (ng.A3 || 0) * g;
      ax += A1 * rx + A2 * tx + A3 * nx; ay += A1 * ry + A2 * ty + A3 * ny; az += A1 * rz + A2 * tz + A3 * nz;
    }
    dy[0] = vx; dy[1] = vy; dy[2] = vz; dy[3] = ax; dy[4] = ay; dy[5] = az;
    return dy;
  };
}

// ── Gragg-Bulirsch-Stoer ──────────────────────────────────────────────────────
const SEQ = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
function bsStep(f, t, y, H, tol, ws) {
  const n = y.length, K = SEQ.length;
  const T = ws.T, dy0 = ws.dy0, ym = ws.ym, yn = ws.yn, tmp = ws.tmp, d = ws.d;
  f(t, y, dy0);
  for (let k = 0; k < K; k++) {
    const ns = SEQ[k], h = H / ns;
    for (let i = 0; i < n; i++) { ym[i] = y[i]; yn[i] = y[i] + h * dy0[i]; }
    let tt = t + h;
    f(tt, yn, d);
    for (let s = 1; s < ns; s++) {
      for (let i = 0; i < n; i++) { const sw = ym[i] + 2 * h * d[i]; ym[i] = yn[i]; yn[i] = sw; }
      tt += h; f(tt, yn, d);
    }
    const row = T[k];
    for (let i = 0; i < n; i++) row[0][i] = 0.5 * (ym[i] + yn[i] + h * d[i]);
    for (let j = 1; j <= k; j++) {
      const r = (SEQ[k] / SEQ[k - j]) ** 2 - 1, prev = T[k - 1][j - 1], cur = row[j - 1], out = row[j];
      for (let i = 0; i < n; i++) out[i] = cur[i] + (cur[i] - prev[i]) / r;
    }
    if (k >= 2) {
      // scale by the norm of position / velocity, not per component: a
      // coordinate that happens to sit near zero must not demand an
      // impossible absolute accuracy
      const sr = Math.hypot(y[0], y[1], y[2]) + Math.abs(H) * Math.hypot(dy0[0], dy0[1], dy0[2]);
      const sv = Math.hypot(y[3], y[4], y[5]) + Math.abs(H) * Math.hypot(dy0[3], dy0[4], dy0[5]);
      let err = 0;
      for (let i = 0; i < n; i++) {
        const e = Math.abs(row[k][i] - row[k - 1][i]) / ((i < 3 ? sr : sv) + 1e-30);
        if (e > err) err = e;
      }
      if (err <= tol) {
        for (let i = 0; i < n; i++) tmp[i] = row[k][i];
        return { ok: true, k: k, y: tmp };
      }
    }
  }
  return { ok: false };
}
function makeWS(n) {
  const T = [];
  for (let k = 0; k < SEQ.length; k++) { const row = []; for (let j = 0; j < SEQ.length; j++) row.push(new Float64Array(n)); T.push(row); }
  return { T, dy0: new Float64Array(n), ym: new Float64Array(n), yn: new Float64Array(n), tmp: new Float64Array(n), d: new Float64Array(n) };
}

/**
 * Integrate from (jd0, y0) to jd1 (either direction). hmax(t, y) caps the step
 * (days); onStep(t, y) sees every accepted step, the first state included.
 */
function integrate(E, y0, jd0, jd1, opts, onStep) {
  opts = opts || {};
  const f = makeDeriv(E, opts), ws = makeWS(6), tol = opts.tol || 1e-13;
  const dir = jd1 >= jd0 ? 1 : -1;
  let t = jd0, y = Float64Array.from(y0), H = dir * (opts.h0 || 1.0);
  if (onStep) onStep(t, y);
  let guard = 0;
  while (dir * (jd1 - t) > 1e-12) {
    if (++guard > 5e6) throw new Error('too many steps');
    let hcap = opts.hmax ? opts.hmax(t, y) : 5;
    if (Math.abs(H) > hcap) H = dir * hcap;
    if (dir * (t + H - jd1) > 0) H = jd1 - t;
    const r = bsStep(f, t, y, H, tol, ws);
    if (!r.ok) { H *= 0.5; if (Math.abs(H) < 1e-9) throw new Error('step underflow at ' + t); continue; }
    t += H; y = Float64Array.from(r.y);
    if (onStep) onStep(t, y);
    // fewer extrapolation columns needed -> grow the step, more -> shrink it
    H *= r.k <= 3 ? 1.8 : r.k <= 5 ? 1.25 : r.k <= 6 ? 1.0 : 0.7;
  }
  return { t, y };
}

// ── Elements <-> state (heliocentric, mu in AU^3/d^2, angles in degrees) ─────
const D2R = Math.PI / 180;
function keplerE(M, e) {
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 60; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE; if (Math.abs(dE) < 1e-15) break;
  }
  return E;
}
function elementsToState(el, mu) {
  const a = el.a, e = el.e, i = el.i * D2R, O = el.node * D2R, w = el.w * D2R, M = el.M * D2R;
  const E = keplerE(((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), e);
  const cE = Math.cos(E), sE = Math.sin(E), b = a * Math.sqrt(1 - e * e);
  const xp = a * (cE - e), yp = b * sE, n = Math.sqrt(mu / (a * a * a));
  const vxp = -a * n * sE / (1 - e * cE), vyp = b * n * cE / (1 - e * cE);
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(i), si = Math.sin(i);
  const P = [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si];
  const Q = [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si];
  return [P[0] * xp + Q[0] * yp, P[1] * xp + Q[1] * yp, P[2] * xp + Q[2] * yp,
          P[0] * vxp + Q[0] * vyp, P[1] * vxp + Q[1] * vyp, P[2] * vxp + Q[2] * vyp];
}
function stateToElements(s, mu) {
  const rx = s[0], ry = s[1], rz = s[2], vx = s[3], vy = s[4], vz = s[5];
  const r = Math.hypot(rx, ry, rz), v2 = vx * vx + vy * vy + vz * vz;
  const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx, h = Math.hypot(hx, hy, hz);
  const ux = hx / h, uy = hy / h, uz = hz / h;                       // orbit normal
  const rv = rx * vx + ry * vy + rz * vz;
  const ex = ((v2 - mu / r) * rx - rv * vx) / mu, ey = ((v2 - mu / r) * ry - rv * vy) / mu, ez = ((v2 - mu / r) * rz - rv * vz) / mu;
  const e = Math.hypot(ex, ey, ez), a = 1 / (2 / r - v2 / mu);
  const i = Math.acos(Math.max(-1, Math.min(1, uz)));
  let nx = -hy, ny = hx;
  if (Math.hypot(nx, ny) < 1e-15 * h) { nx = 1; ny = 0; }            // equatorial: node along +x
  const O = Math.atan2(ny, nx);
  // angle from a to b measured about the orbit normal
  const ang = (ax, ay, az, bx, by, bz) =>
    Math.atan2((ay * bz - az * by) * ux + (az * bx - ax * bz) * uy + (ax * by - ay * bx) * uz, ax * bx + ay * by + az * bz);
  const w = ang(nx, ny, 0, ex, ey, ez);
  const nu = ang(ex, ey, ez, rx, ry, rz);
  const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
  const M = E - e * Math.sin(E);
  const n360 = (x) => ((x / D2R) % 360 + 360) % 360;
  return { a, e, i: i / D2R, node: n360(O), w: n360(w), M: n360(M) };
}
function propagateTwoBody(el, mu, dtDays) {
  const n = Math.sqrt(mu / (el.a * el.a * el.a)) / D2R;      // deg/day
  return elementsToState({ ...el, M: el.M + n * dtDays }, mu);
}

module.exports = { loadTables, bodyStates, makeDeriv, integrate, elementsToState, stateToElements, propagateTwoBody, keplerE, gMarsden };
