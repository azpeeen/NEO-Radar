/* NEO Radar: the asteroids that have a real shape (physics side). Shared by the
   browser (window.RockPhysics) and Node. No drawing here.

   Where each pole points and how fast it turns come from the missions' own files:
   Bennu bennu_v17.tpc (OSIRIS-REx), Itokawa itokawa_gaskell_n3.tpc (Hayabusa),
   Eros pck00010.tpc (NEAR), Ryugu ryugu_v10.tpc (Hayabusa2). Angles in degrees,
   J2000 equator; t in days from J2000. */
'use strict';
(function (root) {
  var D = Math.PI / 180, EPS = 23.4392911 * D, CE = Math.cos(EPS), SE = Math.sin(EPS);
  var BODIES = {
    bennu: { des: '101955', name: 'Bennu', R: 291, r: 213, mean: 245, ra: 85.45864, dec: -60.36468, w0: 150.48977, w1: 2011.143058731885, w2: 2.0e-6, gm: 4.892 },
    ryugu: { des: '162173', name: 'Ryugu', R: 529, r: 377, mean: 448, ra: 96.43112, dec: -66.38741, w0: 274.16225, w1: 1131.98280286, w2: 0, gm: 30.0 },
    itokawa: { des: '25143', name: 'Itokawa', R: 312, r: 88, mean: 162, ra: 90.02564, dec: -67.02704, w0: 129.73, w1: 712.1437611, w2: 0, gm: 2.36 },
    eros: { des: '433', name: 'Eros', R: 17640, r: 3020, mean: 8420, ra: 11.35, dec: 17.22, w0: 326.07, w1: 1639.38864745, w2: 0, gm: 446300 },
    apophis: { des: '99942', name: 'Apophis', R: 251, r: 130, mean: 166, tumble: true, gm: 2.7 },
  };
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function unit(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function ecl(v) { return [v[0], CE * v[1] + SE * v[2], CE * v[2] - SE * v[1]]; }              // equator -> ecliptic
  /** The asteroid's own axes in the ecliptic frame: x through longitude 0, z the pole */
  function axes(id, t) {
    var b = BODIES[id]; if (b.tumble) return tumble(b, t);
    var a = b.ra * D, d = b.dec * D, w = ((b.w0 + b.w1 * t + b.w2 * t * t) % 360) * D, z = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)], n = [-Math.sin(a), Math.cos(a), 0], m = cross(z, n), c = Math.cos(w), s = Math.sin(w);
    var x = [0, 1, 2].map(function (i) { return n[i] * c + m[i] * s; }); return { x: ecl(x), y: ecl(cross(z, x)), z: ecl(z) };
  }
  /* Apophis tumbles: it turns around its short axis while that axis swings around a
     fixed direction (the angular momentum). Lee et al. 2022: 27.38547 h and 264.178 h,
     direction 275, -85 (ecliptic), moments of inertia 0.64 : 0.96 : 1. The free motion
     is integrated once over one long period; after it the body is back in the same
     pose, only further around. Where in that dance it will be in 2029 is not known. */
  var TUMBLE = null, T_LONG = 264.178 / 24, TILT = 14.0 * D, L_DIR = [275 * D, -85 * D], N_T = 512;
  function tumbleTable() {
    var A = 0.64, B = 0.96, C = 1, m = [Math.sin(TILT), 0, Math.cos(TILT)], h = 0.004, phi = 0, out = [], raw = [], up = false, i, f = function (m) { return [m[1] * m[2] * (1 / C - 1 / B), m[2] * m[0] * (1 / A - 1 / C), m[0] * m[1] * (1 / B - 1 / A)]; }, st = function (a, b, k) { return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; };
    for (i = 0; i < 60000; i++) {
      raw.push([m, phi]); var k1 = f(m), k2 = f(st(m, k1, h / 2)), k3 = f(st(m, k2, h / 2)), k4 = f(st(m, k3, h)), n = [0, 1, 2].map(function (j) { return m[j] + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]); }), q = m[0] * m[0] + m[1] * m[1];
      phi += h * (m[0] * m[0] / A + m[1] * m[1] / B) / q; if (up && m[1] * n[1] <= 0 && n[0] > 0) break; if (n[0] < 0) up = true; m = n;
    }
    raw.push([m, phi]); for (i = 0; i <= N_T; i++) out.push(raw[Math.round(i / N_T * (raw.length - 1))]); return { L: out, turn: phi, n: phi / (2 * Math.PI) };
  }
  function tumble(b, t) {
    var T = TUMBLE || (TUMBLE = tumbleTable()), x = (t - 10695.407) / T_LONG + 0.31, k = Math.floor(x), u = (x - k) * N_T, i = Math.min(N_T - 1, Math.floor(u)), a = T.L[i], c = T.L[i + 1], w = u - i, m = unit([0, 1, 2].map(function (j) { return a[0][j] + (c[0][j] - a[0][j]) * w; })), phi = a[1] + (c[1] - a[1]) * w + (k * T.turn) % (2 * Math.PI) + 1.1;
    var s = Math.hypot(m[0], m[1]) || 1e-9, sp = m[0] / s, cp = m[1] / s, ct = m[2], cf = Math.cos(phi), sf = Math.sin(phi);        // rows of Rz(psi) Rx(theta) Rz(phi): the body's axes seen from the fixed direction
    var X = [cp * cf - ct * sf * sp, cp * sf + ct * cf * sp, sp * s], Y = [-sp * cf - ct * sf * cp, -sp * sf + ct * cf * cp, cp * s], Z = [s * sf, -s * cf, ct], F = spin('apophis'), p = unit(cross(Math.abs(F[2]) < 0.95 ? [0, 0, 1] : [1, 0, 0], F)), q = cross(F, p), go = function (v) { return [0, 1, 2].map(function (j) { return p[j] * v[0] + q[j] * v[1] + F[j] * v[2]; }); };
    return { x: go(X), y: go(Y), z: go(Z) };
  }
  /** The direction a body turns around, ecliptic */
  function spin(id) { var b = BODIES[id]; if (b.tumble) return [Math.cos(L_DIR[1]) * Math.cos(L_DIR[0]), Math.cos(L_DIR[1]) * Math.sin(L_DIR[0]), Math.sin(L_DIR[1])]; var a = b.ra * D, d = b.dec * D; return ecl([Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]); }
  /** Hours for one turn */
  function hours(id) { return BODIES[id].tumble ? 27.38547 : 360 / BODIES[id].w1 * 24; }
  function toBody(F, v) { return [dot(F.x, v), dot(F.y, v), dot(F.z, v)]; }
  function fromBody(F, v) { return [0, 1, 2].map(function (i) { return F.x[i] * v[0] + F.y[i] * v[1] + F.z[i] * v[2]; }); }
  function byDes(d) { for (var k in BODIES) if (BODIES[k].des === String(d)) return k; return null; }
  function point(lat, lon) { var c = Math.cos(lat * D); return [c * Math.cos(lon * D), c * Math.sin(lon * D), Math.sin(lat * D)]; }
  function place(v) { var u = unit(v); return { lat: Math.asin(Math.max(-1, Math.min(1, u[2]))) / D, lon: ((Math.atan2(u[1], u[0]) / D) % 360 + 360) % 360 }; }
  /** Speed to leave the surface for good, m/s */
  function escape(id) { var b = BODIES[id]; return Math.sqrt(2 * b.gm / b.mean); }

  var api = { BODIES: BODIES, axes: axes, spin: spin, hours: hours, tumbleTable: tumbleTable, toBody: toBody, fromBody: fromBody, byDes: byDes, point: point, place: place, escape: escape, dot: dot, cross: cross, unit: unit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RockPhysics = api;
})(typeof window !== 'undefined' ? window : globalThis);
