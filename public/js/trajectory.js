/**
 * trajectory.js  Plays back the N-body trajectories in public/data/ephem.json
 * (built by scripts/ephem/build.js from JPL DE421). Shared by the browser
 * (window.NEOTraj) and the server (require).
 *
 * Time t is in days since J2000.0 (TDB); positions are heliocentric ecliptic
 * J2000 in AU.
 *   - between element epochs: the two-body motion from both neighbouring
 *     epochs, blended with a smoothstep (error < 3,000 km by construction)
 *   - inside a close Earth pass (< 0.02 AU): Earth + the integrated
 *     geocentric state (cubic Hermite, ~1 km), so the pass happens exactly
 *     where it does relative to the Earth that is drawn
 *   - outside the 2020-2100 span: plain two-body from the nearest epoch
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NEOTraj = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var D2R = Math.PI / 180, TAU = 2 * Math.PI;

  function kepler(M, e) {
    M = M % TAU; if (M < 0) M += TAU;
    var E = e < 0.8 ? M : Math.PI;
    for (var k = 0; k < 50; k++) {
      var d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
      E -= d;
      if (Math.abs(d) < 1e-14) break;
    }
    return E;
  }

  // Segment [t, a, e, i, node, w, M] -> cached orientation
  function prep(s, mu) {
    if (s.P) return s;
    var i = s[3] * D2R, O = s[4] * D2R, w = s[5] * D2R;
    var cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(i), si = Math.sin(i);
    s.P = [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si];
    s.Q = [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si];
    s.n = Math.sqrt(mu / (s[1] * s[1] * s[1]));      // rad/day
    s.M0 = s[6] * D2R;
    s.b = s[1] * Math.sqrt(1 - s[2] * s[2]);
    return s;
  }
  function twoBody(s, t, mu, out) {
    prep(s, mu);
    var E = kepler(s.M0 + s.n * (t - s[0]), s[2]);
    var x = s[1] * (Math.cos(E) - s[2]), y = s.b * Math.sin(E);
    out[0] = s.P[0] * x + s.Q[0] * y; out[1] = s.P[1] * x + s.Q[1] * y; out[2] = s.P[2] * x + s.Q[2] * y;
    return out;
  }

  function Traj(rec, mu) {
    this.mu = mu;
    this.seg = rec.seg;
    this.T = rec.seg.map(function (s) { return s[0]; });
    this.enc = (rec.enc || []).map(function (w) {
      var n = w.s.length / 7, T = new Float64Array(n), Y = new Float64Array(n * 6);
      for (var k = 0; k < n; k++) { T[k] = w.s[k * 7]; for (var c = 0; c < 6; c++) Y[k * 6 + c] = w.s[k * 7 + 1 + c]; }
      return { t0: w.t0, t1: w.t1, T: T, Y: Y };
    });
    this.ca = rec.ca || [];
    this._a = [0, 0, 0]; this._b = [0, 0, 0];
  }
  Traj.prototype.segIndex = function (t) {
    var T = this.T, lo = 0, hi = T.length - 1;
    if (t <= T[0]) return 0;
    if (t >= T[hi]) return hi;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    return lo;
  };
  Traj.prototype.encIndex = function (t) {
    for (var k = 0; k < this.enc.length; k++) if (t >= this.enc[k].t0 && t <= this.enc[k].t1) return k;
    return -1;
  };
  Traj.prototype.helio = function (t, out) {
    out = out || [0, 0, 0];
    var k = this.segIndex(t), S = this.seg;
    if (t <= this.T[0] || t >= this.T[S.length - 1]) return twoBody(S[k], t, this.mu, out);
    var A = S[k], B = S[k + 1];
    var e = this.encIndex(t);
    if (e >= 0) {                     // inside a pass the two epochs straddle it:
      var w = this.enc[e];            // use the nearer boundary's orbit only
      return twoBody(t - w.t0 < w.t1 - t ? A : B, t, this.mu, out);
    }
    var u = (t - A[0]) / (B[0] - A[0]), wgt = u * u * (3 - 2 * u);
    twoBody(A, t, this.mu, this._a); twoBody(B, t, this.mu, this._b);
    for (var c = 0; c < 3; c++) out[c] = (1 - wgt) * this._a[c] + wgt * this._b[c];
    return out;
  };
  // Geocentric state from an encounter table (cubic Hermite)
  Traj.prototype.geo = function (k, t, out) {
    var w = this.enc[k], T = w.T, Y = w.Y, lo = 0, hi = T.length - 1;
    if (t <= T[0]) lo = 0, hi = 1;
    else if (t >= T[hi]) lo = hi - 1;
    else while (hi - lo > 1) { var m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    hi = lo + 1;
    var h = T[hi] - T[lo], s = (t - T[lo]) / h, s2 = s * s, s3 = s2 * s;
    var a = 2 * s3 - 3 * s2 + 1, b = s3 - 2 * s2 + s, c = -2 * s3 + 3 * s2, d = s3 - s2;
    out = out || [0, 0, 0];
    for (var i = 0; i < 3; i++) {
      out[i] = a * Y[lo * 6 + i] + b * h * Y[lo * 6 + 3 + i] + c * Y[hi * 6 + i] + d * h * Y[hi * 6 + 3 + i];
    }
    return out;
  };
  /**
   * Heliocentric position at t. earth(t) -> [x,y,z] of the Earth that is
   * drawn; with it, close passes are placed relative to that Earth.
   */
  Traj.prototype.position = function (t, earth, out) {
    out = this.helio(t, out || [0, 0, 0]);
    if (!earth) return out;
    var k = this.encIndex(t);
    if (k < 0) return out;
    var w = this.enc[k], g = this.geo(k, t, this._b), E = earth(t);
    var u = (t - w.t0) / (w.t1 - w.t0), edge = 0.08;
    var m = u < edge ? u / edge : (u > 1 - edge ? (1 - u) / edge : 1);
    m = m * m * (3 - 2 * m);
    for (var c = 0; c < 3; c++) out[c] = out[c] + m * (E[c] + g[c] - out[c]);
    return out;
  };
  // Osculating elements in force at t (orbit drawing): {a,e,i,node,w,M,t}
  Traj.prototype.elements = function (t) {
    var k = this.segIndex(t), s = this.seg[k];
    if (k + 1 < this.seg.length && t - s[0] > this.seg[k + 1][0] - t) s = this.seg[k + 1];
    return { t: s[0], a: s[1], e: s[2], i: s[3], node: s[4], w: s[5], M: s[6], key: s };
  };
  // Next Earth approach after t: [t, au, vrel km/s, vinf km/s] or null
  Traj.prototype.nextApproach = function (t, maxAU) {
    for (var k = 0; k < this.ca.length; k++) if (this.ca[k][0] > t && this.ca[k][1] <= (maxAU || 0.2)) return this.ca[k];
    return null;
  };

  function load(data) {
    var mu = data.meta.gm_sun, out = {};
    for (var id in data.objects) out[id] = new Traj(data.objects[id], mu);
    return out;
  }

  return { Traj: Traj, load: load, twoBody: twoBody, kepler: kepler };
});
