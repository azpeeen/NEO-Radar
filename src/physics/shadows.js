/* ─────────────────────────────────────────────────────────────────────────────
   Shadows between bodies: eclipses anywhere in the Solar System (UMD: page and
   tests). How much of the Sun a body hides, where the axis of its shadow falls on
   a flattened planet, and when the next one comes. Vectors in any one unit.
   ───────────────────────────────────────────────────────────────────────────── */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ShadowPhysics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function unit(a) { var L = Math.sqrt(dot(a, a)) || 1; return [a[0] / L, a[1] / L, a[2] / L]; }

  // The rim of the Sun is darker than its middle: I = 1 - U (1 - mu) (visible light, Allen)
  var U = 0.6, SUN_KM = 695700;

  /** Share of the sunlight hidden by a disc of angular radius rm, s away from the middle
   *  of a Sun of angular radius rs. Summed over rings of the Sun of equal area */
  function cover(s, rs, rm, n) {
    if (s >= rs + rm) return 0; n = n || 200; var x = s / rs, a = rm / rs, k = 0, w = 0;
    for (var i = 0; i < n; i++) {
      var r = Math.sqrt((i + 0.5) / n), I = 1 - U * (1 - Math.sqrt(1 - r * r)), c = (r * r + x * x - a * a) / Math.max(2 * r * x, 1e-9);
      k += I * Math.acos(Math.max(-1, Math.min(1, c))) / Math.PI; w += I;
    }
    return k / w;
  }

  /** The line from the Sun through a moon, against a flattened planet.
   *  p: the moon from the middle of the planet; L: unit vector toward the Sun; R: radius at the
   *  equator; f: flattening; pole: unit. miss < 1: the line meets the planet. side: +1 the moon is on the
   *  side of the Sun (its shadow falls on the planet), -1 behind (it is in the planet's shadow) */
  function axis(p, L, R, f, pole) {
    var g = 1 / (1 - f) - 1, st = function (v) { var k = dot(v, pole) * g; return [v[0] + pole[0] * k, v[1] + pole[1] * k, v[2] + pole[2] * k]; };
    var q = st(p), d = st(L), dd = dot(d, d), t = -dot(q, d) / dd, m = [q[0] + d[0] * t, q[1] + d[1] * t, q[2] + d[2] * t], mm = Math.sqrt(dot(m, m)) / R, o = { miss: mm, side: dot(p, L) > 0 ? 1 : -1, hit: null };
    if (mm < 1) { var u = t + R * Math.sqrt((1 - mm * mm) / dd); o.hit = [p[0] + L[0] * u, p[1] + L[1] * u, p[2] + L[2] * u]; } return o;
  }

  /** The next time state(t) is true, from t on: { t0, t1, now } or null. step: shorter than what is searched */
  function next(state, t, step, far) {
    var edge = function (a, b) { var A = state(a); for (var i = 0; i < 30; i++) { var m = (a + b) / 2; if (state(m) === A) a = m; else b = m; } return (a + b) / 2; }, now = state(t), t0 = null, x;
    if (now) { for (x = t; state(x); x -= step) if (t - x > far) return null; t0 = edge(x, x + step); }
    else for (x = t; x < t + far; x += step) if (state(x + step)) { t0 = edge(x, x + step); break; }
    if (t0 == null) return null; for (x = Math.max(t, t0) + 1e-6; state(x); x += step) if (x - t0 > far) return null;
    return { t0: t0, t1: edge(x - step < t0 ? t0 + 1e-6 : x - step, x), now: now };
  }

  return { cover: cover, axis: axis, next: next, unit: unit, dot: dot, SUN_KM: SUN_KM };
});
