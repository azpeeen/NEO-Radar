/* NEO Radar: the solar wind and the heliosphere. Pure functions, no DOM.
   Distances in AU, speeds in km/s, times as Julian dates, directions in the
   ecliptic J2000 axes the map uses.

   WIND      The wind is measured at the Earth. A stream leaves a spot of the Sun
             that turns once every 25.38 days (27.27 as seen from here), so what
             passed the Earth also tells what flows towards the other longitudes.
             The measured series is carried along the radius with the upwind
             extrapolation of Riley & Lionello (2011, HUX): fast streams run into
             slow ones, and the squeezed gas piles up (mass is conserved). Towards
             the Sun it runs backwards (Riley & Issan 2021).
   SHEET     The surface where the Sun's magnetic field changes sign, from a
             potential field up to a source surface at 2.5 solar radii (Schatten
             1969, Altschuler & Newkirk 1969), dragged out by the wind.
   EDGES     Termination shock: the sphere McComas et al. (2019) fitted to four
             points measured by the two Voyagers. Heliopause: Parker's (1961)
             source in a uniform wind, r = R0 / cos(angle/2), with its size and
             tilt fixed by the two places where the Voyagers crossed it.        */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sun'));
  else root.HelioPhysics = factory(root.SunPhysics);
}(typeof self !== 'undefined' ? self : this, function (Sun) {
  'use strict';
  var D2R = Math.PI / 180, AU_KM = 149597870.7, SID = 25.38, SYN = 27.2752316, CR0 = 2398140.227;
  var AUD = 86400 / AU_KM;                          // km/s -> AU/day
  var NT = 216;                                     // samples per rotation, 3 hours each
  var RMAX = 165, RIN = 0.05;

  /* ---- Where the Earth is, and which part of the Sun it faces ---- */
  function earth(jd) {                              // direction from the Sun, good to 0.01 deg
    var T = (jd - 2451545) / 36525, M = (357.52911 + 35999.05029 * T) * D2R;
    var C = (1.914602 - 0.004817 * T) * Math.sin(M) + 0.019993 * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
    var lon = 280.46646 + 36000.76983 * T + C + 180 - 1.396971 * T;                                        // mean equinox of date -> J2000
    return { lon: ((lon % 360) + 360) % 360 * D2R, r: 1.000001018 * (1 - 0.0167086 * 0.0167086) / (1 + 0.0167086 * Math.cos(M + C * D2R)) };
  }
  /** Rotations of the Sun seen from the Earth since 1853 (Carrington): the whole
   *  part is the rotation number, the fraction 1 - longitude/360. */
  function phase(jd) {
    var e = earth(jd), L = Sun.subPoint(jd, [Math.cos(e.lon), Math.sin(e.lon), 0]).L, n = (jd - CR0) / SYN + 0, f = 1 - L / 360;
    return Math.round(n - f) + f;
  }

  /* ---- The wind along the radius ---- */
  var rowR = function (j, nr) { var x = j / (nr - 1); return RIN + (RMAX - RIN) * x * x; };
  var rowOf = function (r, nr) { return Math.sqrt(Math.max(0, (r - RIN) / (RMAX - RIN))) * (nr - 1); };
  // Slowing by the interstellar atoms the wind picks up on the way (Richardson et al. 2008: about 15% at 80 AU)
  var drag = function (r) { return 1 - 0.15 * Math.min(1.2, Math.max(0, r - 1) / 79); };

  /**
   * series { p0: first phase, v: Float32Array, n: Float32Array } at 1 AU, NT per
   * rotation, without gaps. Returns the phases [p0, p0 + nt/NT) at nr distances:
   * v km/s, q = density * r^2 (cm^-3 at 1 AU) and lag, the rotations the Sun made
   * since the gas left the height of 1 AU, less the average.
   */
  function spread(series, p0, nt, nr) {
    var out = { p0: p0, nt: nt, nr: nr, v: new Float32Array(nt * nr), q: new Float32Array(nt * nr), lag: new Float32Array(nt * nr) };
    var pick = function (a, x) { x = Math.max(0, Math.min(a.length - 1.001, x)); var i = x | 0, f = x - i; return a[i] * (1 - f) + a[i + 1] * f; };
    function store(j, S, r) {
      var off = (p0 - S.p0) * NT / S.k;
      for (var i = 0; i < nt; i++) {
        var x = off + i / S.k, o = j * nt + i, v = pick(S.v, x);
        out.v[o] = v * drag(r); out.q[o] = pick(S.f, x) / v; out.lag[o] = pick(S.d, x);
      }
    }
    function start(k) { var f = new Float32Array(series.v.length); for (var i = 0; i < f.length; i++) f[i] = series.n[i] * series.v[i]; return { p0: series.p0, k: k, v: Float32Array.from(series.v), f: f, d: new Float32Array(f.length) }; }
    function coarser(S) {
      var m = S.v.length >> 1, T = { p0: S.p0, k: S.k * 2, v: new Float32Array(m), f: new Float32Array(m), d: new Float32Array(m) };
      for (var i = 0; i < m; i++) { T.v[i] = (S.v[2 * i] + S.v[2 * i + 1]) / 2; T.f[i] = (S.f[2 * i] + S.f[2 * i + 1]) / 2; T.d[i] = (S.d[2 * i] + S.d[2 * i + 1]) / 2; }
      return T;
    }
    // 1 AU outwards: everything moves to later phases, so the upwind neighbour is the earlier one
    var S = start(1), r = 1, j1 = Math.ceil(rowOf(1, nr)), base = 1 / (SID * 430 * AUD);
    for (var j = j1; j < nr; j++) {
      var R = rowR(j, nr);
      while (r < R - 1e-9) {
        if ((S.k === 1 && r > 8) || (S.k === 2 && r > 25)) S = coarser(S);
        var N = S.v.length, dp = S.k / NT, vmin = 1e9, i;
        for (i = 0; i < N; i++) if (S.v[i] < vmin) vmin = S.v[i];
        var dr = Math.min(R - r, 0.95 * dp * SID * vmin * AUD), c = dr / (dp * SID * AUD);
        for (i = N - 1; i > 0; i--) {                              // from the end, so [i - 1] is still the old value
          var a = c / S.v[i];
          S.f[i] -= c * (S.f[i] / S.v[i] - S.f[i - 1] / S.v[i - 1]);
          S.d[i] += a * (dp - (S.d[i] - S.d[i - 1])) - dr * base;
          S.v[i] -= a * (S.v[i] - S.v[i - 1]);
        }
        r += dr;
      }
      store(j, S, R);
    }
    // 1 AU inwards
    S = start(1); r = 1;
    for (j = j1 - 1; j >= 0; j--) {
      R = rowR(j, nr);
      while (r > R + 1e-9) {
        N = S.v.length; dp = 1 / NT; vmin = 1e9;
        for (i = 0; i < N; i++) if (S.v[i] < vmin) vmin = S.v[i];
        dr = Math.min(r - R, 0.95 * dp * SID * vmin * AUD); c = dr / (dp * SID * AUD);
        for (i = 0; i < N - 1; i++) {
          a = c / S.v[i];
          S.f[i] += c * (S.f[i + 1] / S.v[i + 1] - S.f[i] / S.v[i]);
          S.d[i] += -a * (dp - (S.d[i + 1] - S.d[i])) + dr * base;
          S.v[i] += a * (S.v[i + 1] - S.v[i]);
        }
        r -= dr;
      }
      store(j, S, R);
    }
    return out;
  }
  /** Short gaps (up to max samples) become a line between their ends: a storm that blinded
   *  a detector for a day looks more like the hours around it than like the month before */
  function bridge(A, max) {
    var B = Float32Array.from(A), last = -1, i, k;
    for (i = 0; i < A.length; i++) if (A[i] > 0) { if (last >= 0 && i - last > 1 && i - last <= max + 1) for (k = last + 1; k < i; k++) B[k] = A[last] + (A[i] - A[last]) * (k - last) / (i - last); last = i; }
    return B;
  }
  /** Time when the Earth faced a phase (the inverse of phase()) */
  function phaseTime(p) { var jd = CR0 + p * SYN; for (var i = 0; i < 4; i++) jd += (p - phase(jd)) * SYN; return jd; }
  /**
   * Measured wind on the grid spread() wants. bins { j0, v, n }: 3-hour averages
   * from Julian date j0, NaN where nothing was measured. A gap takes the rotation
   * before or after it (the same spot of the Sun), and a line between its ends when
   * those are missing too. real: share of the samples that are measurements.
   */
  function series(bins, p0, m) {
    var v = new Float32Array(m), n = new Float32Array(m), got = 0, i, a, b, k;
    var ta = 0, tb = 0, seg = 54;                              // time is linear in phase over a quarter of a turn
    var at = function (A, jd) { var x = (jd - bins.j0) * 8 - 0.5, q = Math.floor(x), f = x - q, y0 = A[q], y1 = A[q + 1]; return y0 > 0 && y1 > 0 ? y0 * (1 - f) + y1 * f : y0 > 0 ? y0 : y1 > 0 ? y1 : NaN; };
    var near = function (A, jd) { for (var k = 0; k < 7; k++) { var y = at(A, jd + [0, -1, 1, -2, 2, -3, 3][k] * SYN); if (y > 0) return y; } return NaN; };
    for (i = 0; i < m; i++) {
      if (i % seg === 0) { ta = phaseTime(p0 + i / NT); tb = phaseTime(p0 + (i + seg) / NT); }
      var jd = ta + (tb - ta) * (i % seg) / seg; if (at(bins.v, jd) > 0) got++;
      v[i] = near(bins.v, jd); n[i] = near(bins.n, jd);
    }
    [[v, 430], [n, 6]].forEach(function (Q) {
      var A = Q[0]; a = -1;
      for (i = 0; i <= m; i++) if (i === m || A[i] > 0) { if (i - a > 1) for (k = a + 1; k < i; k++) A[k] = a < 0 ? (i < m ? A[i] : Q[1]) : i === m ? A[a] : A[a] + (A[i] - A[a]) * (k - a) / (i - a); a = i; }
    });
    return { p0: p0, v: v, n: n, real: got / m };
  }

  /** Phase of the wind at longitude lon (rad) and distance r at a time: which
   *  column of spread() to read. The measurement closest in time wins. */
  function columnPhase(jd, lon, r) {
    var e = earth(jd), p = phase(jd), th = p - (lon - e.lon) / (2 * Math.PI), c = p + (r - 1) / (430 * AUD) / 365.25;
    return th - Math.round(th - c);
  }
  function sample(S, jd, lon, r) {
    var x = (columnPhase(jd, lon, r) - S.p0) * NT, y = rowOf(r, S.nr), i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    if (i < 0 || i >= S.nt - 1 || j < 0 || j >= S.nr - 1) return null;
    var g = function (A) { var o = j * S.nt + i, m = S.nt; return (A[o] * (1 - fx) + A[o + 1] * fx) * (1 - fy) + (A[o + m] * (1 - fx) + A[o + m + 1] * fx) * fy; };
    return { v: g(S.v), n: g(S.q) / (r * r) };
  }

  /* ---- The Sun's magnetic field at the source surface ---- */
  var LMAX = 9;
  /** Schmidt semi-normalised Legendre functions at x = sin(latitude), P[l][m] */
  function legendre(x) {
    var s = Math.sqrt(Math.max(0, 1 - x * x)), P = [[1]], l, m;
    for (l = 1; l <= LMAX; l++) {
      P[l] = [];
      for (m = 0; m <= l; m++) {
        if (m === l) P[l][m] = (l === 1 ? 1 : Math.sqrt((2 * l - 1) / (2 * l))) * s * P[l - 1][l - 1];
        else P[l][m] = ((2 * l - 1) * x * P[l - 1][m] - (m <= l - 2 ? Math.sqrt((l - 1) * (l - 1) - m * m) * P[l - 2][m] : 0)) / Math.sqrt(l * l - m * m);
      }
    }
    return P;
  }
  /** Coefficients of a radial field map on an equal-area grid: rows from south to
   *  north in sin(latitude), columns of 1 degree from longitude lon0. */
  function harmonics(map, nx, ny, lon0) {
    var g = [], h = [], l, m, i, j;
    for (l = 0; l <= LMAX; l++) { g[l] = new Array(l + 1).fill(0); h[l] = new Array(l + 1).fill(0); }
    for (j = 0; j < ny; j++) {
      var P = legendre(-1 + (2 * j + 1) / ny), A = new Array(LMAX + 1).fill(0), B = new Array(LMAX + 1).fill(0);
      for (i = 0; i < nx; i++) { var ph = (lon0 + (i + 0.5) * 360 / nx) * D2R, b = map[j * nx + i]; if (!isFinite(b)) continue; for (m = 0; m <= LMAX; m++) { A[m] += b * Math.cos(m * ph); B[m] += b * Math.sin(m * ph); } }
      for (l = 0; l <= LMAX; l++) for (m = 0; m <= l; m++) { g[l][m] += (2 * l + 1) / (nx * ny) * P[l][m] * A[m]; h[l][m] += (2 * l + 1) / (nx * ny) * P[l][m] * B[m]; }
    }
    return { g: g, h: h };
  }
  /** Sign map of the field at 2.5 solar radii: function (lon deg, sinLat) */
  function sourceField(co, RS) {
    RS = RS || 2.5; var k = [];
    for (var l = 0; l <= LMAX; l++) k[l] = l === 0 ? 0 : (2 * l + 1) * Math.pow(1 / RS, l + 2) / (l + 1 + l * Math.pow(1 / RS, 2 * l + 1));
    return function (lon, x) {
      var P = legendre(x), s = 0, ph = lon * D2R;
      for (var l = 1; l <= LMAX; l++) for (var m = 0; m <= l; m++) s += k[l] * P[l][m] * (co.g[l][m] * Math.cos(m * ph) + co.h[l][m] * Math.sin(m * ph));
      return s;
    };
  }
  /** Where that field changes sign: closed curves of [lon deg, lat deg] */
  function neutralLines(co, nx, ny) {
    nx = nx || 180; ny = ny || 90;
    var f = sourceField(co), F = [], i, j, lat = function (j) { return -89 + 178 * j / ny; };
    for (j = 0; j <= ny; j++) { F[j] = []; for (i = 0; i < nx; i++) F[j][i] = f(i * 360 / nx, Math.sin(lat(j) * D2R)); }
    // marching squares: every crossing sits on one edge of the grid, and joins two cells
    var pts = {}, link = {}, X = function (i) { return ((i % nx) + nx) % nx; };
    var ek = function (i, j, d) { return X(i) + ',' + j + ',' + d; };
    function cross(i, j, d) {
      var a = F[j][X(i)], b = d ? F[j + 1][X(i)] : F[j][X(i + 1)], key = ek(i, j, d);
      if ((a > 0) === (b > 0)) return null;
      var t = a / (a - b); if (!pts[key]) pts[key] = d ? [X(i) * 360 / nx, lat(j) + t * 178 / ny] : [(X(i) + t) * 360 / nx, lat(j)];
      return key;
    }
    function join(a, b) { (link[a] = link[a] || []).push(b); (link[b] = link[b] || []).push(a); }
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      var e = [cross(i, j, 0), cross(i + 1, j, 1), cross(i, j + 1, 0), cross(i, j, 1)], on = e.filter(Boolean);
      if (on.length === 2) join(on[0], on[1]);
      else if (on.length === 4) { var mid = (F[j][i] + F[j][X(i + 1)] + F[j + 1][i] + F[j + 1][X(i + 1)]) > 0; if (mid === (F[j][i] > 0)) { join(e[0], e[1]); join(e[2], e[3]); } else { join(e[0], e[3]); join(e[1], e[2]); } }
    }
    var seen = {}, out = [];
    // open curves (they leave the grid at a pole) first, then the closed ones
    Object.keys(link).sort(function (a, b) { return link[a].length - link[b].length; }).forEach(function (s) {
      if (seen[s]) return; var L = [], cur = s, closed = link[s].length > 1;
      while (cur && !seen[cur]) { seen[cur] = 1; L.push(pts[cur]); cur = link[cur].filter(function (q) { return !seen[q]; })[0]; }
      if (closed) L.push(L[0]); if (L.length > 6) out.push(L);
    });
    return out;
  }

  /* ---- The edges ---- */
  var NOSE_LON = 255.7, NOSE_LAT = 5.1, V_ISM = 25.4, T_ISM = 7500;         // where the interstellar wind comes from (McComas et al. 2015)
  var dir = function (lon, lat) { return [Math.cos(lat * D2R) * Math.cos(lon * D2R), Math.cos(lat * D2R) * Math.sin(lon * D2R), Math.sin(lat * D2R)]; };
  var dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  var NOSE = dir(NOSE_LON, NOSE_LAT), UP = dir(NOSE_LON + 180, 90 - NOSE_LAT), PORT = dir(NOSE_LON + 90, 0);
  var TS = { R: 117, tail: 32, north: 27, port: 12 };
  TS.c = [0, 1, 2].map(function (i) { return -TS.tail * NOSE[i] + TS.north * UP[i] + TS.port * PORT[i]; });
  function shockR(u) { var b = dot(u, TS.c); return b + Math.sqrt(b * b - dot(TS.c, TS.c) + TS.R * TS.R); }

  var HP = { R0: 111.9, lon: NOSE_LON, lat: -11.2 };                         // through both crossings: 121.6 AU (2012) and 119.0 AU (2018)
  function setPause(R0, lat, lon) { HP.R0 = R0; HP.lat = lat; if (lon != null) HP.lon = lon; HP.axis = dir(HP.lon, lat); }
  setPause(HP.R0, HP.lat);
  function pauseR(u) { var c = Math.max(-1, Math.min(1, dot(u, HP.axis))); return HP.R0 / Math.max(1e-3, Math.sqrt((1 + c) / 2)); }
  /** 0 the wind still flows free, 1 slowed down between the two edges, 2 interstellar space */
  function region(p) { var r = Math.hypot(p[0], p[1], p[2]), u = [p[0] / r, p[1] / r, p[2] / r]; return r < shockR(u) ? 0 : r < pauseR(u) ? 1 : 2; }
  /** Velocity of Parker's flow in units of the interstellar wind, in the axis frame: x towards the nose, y away from it */
  function flow(x, y) { var r2 = x * x + y * y, k = HP.R0 * HP.R0 / (r2 * Math.sqrt(r2)); return [-1 + k * x, k * y]; }

  var cross = function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; };
  var unit = function (a) { var n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  /** Axis of the heliopause and two directions across it */
  function axes() { var a = HP.axis, e = unit(cross([0, 0, 1], a)); return [a, e, cross(a, e)]; }
  /** The two surfaces as meshes: positions, normals, distance from the Sun, triangles */
  function surface(kind, nu, nv) {
    var X = axes(), n = (nu + 1) * (nv + 1), M = { pos: new Float32Array(3 * n), nor: new Float32Array(3 * n), t: new Float32Array(n), idx: [] }, k = 0, i, j;
    for (j = 0; j <= nv; j++) for (i = 0; i <= nu; i++, k++) {
      var ph = 2 * Math.PI * i / nu, th = (kind === 'pause' ? 2 * Math.acos(HP.R0 / 1000) : Math.PI) * j / nv, u = [0, 1, 2].map(function (c) { return X[0][c] * Math.cos(th) + (X[1][c] * Math.cos(ph) + X[2][c] * Math.sin(ph)) * Math.sin(th); });
      var r = kind === 'pause' ? HP.R0 / Math.cos(th / 2) : TS.R, p, m;
      if (kind === 'pause') { p = u.map(function (x) { return x * r; }); var t = Math.tan(th / 2) / 2; m = unit([0, 1, 2].map(function (c) { var e = X[1][c] * Math.cos(ph) + X[2][c] * Math.sin(ph); return u[c] - t * (-X[0][c] * Math.sin(th) + e * Math.cos(th)); })); }
      else { p = u.map(function (x, c) { return TS.c[c] + x * r; }); m = u; }
      for (var c = 0; c < 3; c++) { M.pos[3 * k + c] = p[c]; M.nor[3 * k + c] = m[c]; } M.t[k] = Math.hypot(p[0], p[1], p[2]);
      if (i < nu && j < nv) M.idx.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1);
    }
    return M;
  }
  /** Lines the gas follows: the interstellar wind around the heliopause, the solar
   *  wind from the shock to the tail. Segments with [years along, years between
   *  pulses, fade] per point. */
  function flowLines() {
    var X = axes(), pos = [], f = [], out = [], AUY = V_ISM * AUD * 365.25, G = 2.399963;
    function run(x, y, az, inner, seed) {
      var P = [], t = 0, y0 = y;
      for (var i = 0; i < 700 && x > -1050 && x < 760; i++) { P.push([x, y, t]); var ds = Math.max(2.2, Math.min(9, Math.hypot(x, y) * 0.035)), v = flow(x, y), s = Math.hypot(v[0], v[1]), mx = x + v[0] / s * ds / 2, my = y + v[1] / s * ds / 2; v = flow(mx, my); s = Math.hypot(v[0], v[1]); x += v[0] / s * ds; y += v[1] / s * ds; t += ds / (s * AUY); }
      var fade = function (q) { var d = Math.hypot(q[0], q[1]); return inner ? Math.max(0, Math.min(1, (780 - d) / 420)) : Math.max(0, Math.min(1, (690 - Math.abs(q[0])) / 260)) * Math.max(0.12, 1 - y0 / 420); };
      for (i = 1; i < P.length; i++) [P[i - 1], P[i]].forEach(function (q) { for (var c = 0; c < 3; c++) pos.push(X[0][c] * q[0] + (X[1][c] * Math.cos(az) + X[2][c] * Math.sin(az)) * q[1]); f.push(q[2] + seed * 90, inner ? 26 : 34, fade(q)); out.push(inner ? 0 : 1); });
    }
    var k = 0; [6, 22, 46, 78, 118, 168, 232, 312].forEach(function (y, j) { var n = 5 + 2 * j; for (var i = 0; i < n; i++) run(680, y, 2 * Math.PI * (i + 0.5 * (j % 2)) / n, false, (k++ * 0.618) % 1); });
    for (var i = 0; i < 70; i++) { var z = 1 - 2 * (i + 0.5) / 70, az = i * G, u = [0, 1, 2].map(function (c) { return X[0][c] * z + (X[1][c] * Math.cos(az) + X[2][c] * Math.sin(az)) * Math.sqrt(1 - z * z); }), r = shockR(u); run(r * z, r * Math.sqrt(1 - z * z), az, true, (k++ * 0.618) % 1); }
    return { pos: new Float32Array(pos), f: new Float32Array(f), outside: Uint8Array.from(out) };
  }
  /** The current sheet as a mesh: aL [longitude, latitude, tangent] on the Sun (rad), aS 0 to 1 along the radius */
  function sheet(co, nr) {
    var L = neutralLines(co), n = 0, idx = [], k0 = 0; L.forEach(function (l) { n += l.length * nr; });
    var aL = new Float32Array(4 * n), aS = new Float32Array(n);
    L.forEach(function (l) {
      var m = l.length, closed = m > 2 && l[0] === l[m - 1], x = [l[0][0]], y = l.map(function (p) { return p[1]; }), i, j, pass;
      for (i = 1; i < m; i++) { var d = l[i][0] - l[i - 1][0]; x[i] = x[i - 1] + d - 360 * Math.round(d / 360); }
      var turn = closed ? x[m - 1] - x[0] : 0;
      for (pass = 0; pass < 6; pass++) { var X2 = x.slice(), Y2 = y.slice(); for (i = 0; i < m; i++) { var a = i - 1, b = i + 1, sa = 0, sb = 0; if (a < 0) { if (!closed) continue; a = m - 2; sa = -turn; } if (b >= m) { if (!closed) continue; b = 1; sb = turn; } x[i] = (X2[a] + sa + 2 * X2[i] + X2[b] + sb) / 4; y[i] = (Y2[a] + 2 * Y2[i] + Y2[b]) / 4; } }
      for (i = 0; i < m; i++) {
        a = i ? i - 1 : closed ? m - 2 : 0; b = i < m - 1 ? i + 1 : closed ? 1 : m - 1; var dx = x[b] - x[a]; dx -= 360 * Math.round(dx / 360); var dy = y[b] - y[a], q = Math.hypot(dx * Math.cos(y[i] * D2R), dy) || 1;
        for (j = 0; j < nr; j++) { var k = k0 + i * nr + j; aL[4 * k] = x[i] * D2R; aL[4 * k + 1] = y[i] * D2R; aL[4 * k + 2] = dx / q; aL[4 * k + 3] = dy / q; aS[k] = j / (nr - 1); if (i < m - 1 && j < nr - 1) idx.push(k, k + 1, k + nr, k + 1, k + nr + 1, k + nr); }
      }
      k0 += m * nr;
    });
    return { n: n, aL: aL, aS: aS, idx: new Uint32Array(idx) };
  }
  /** Coefficients back from 110 numbers */
  function unflat(a) { var g = [], h = [], k = 0, l; for (l = 0; l <= LMAX; l++) { g[l] = Array.prototype.slice.call(a, k, k + l + 1); k += l + 1; } for (l = 0; l <= LMAX; l++) { h[l] = Array.prototype.slice.call(a, k, k + l + 1); k += l + 1; } return { g: g, h: h }; }

  /* ---- The probes ---- */
  /** nodes: flat [jd, x, y, z, vx, vy, vz, ...] in AU and AU/day; cubic in between */
  function probe(nodes, jd) {
    var n = nodes.length / 7; if (jd < nodes[0] || jd > nodes[(n - 1) * 7]) return null;
    var a = 0, b = n - 1; while (b - a > 1) { var m = (a + b) >> 1; if (nodes[m * 7] <= jd) a = m; else b = m; }
    var A = a * 7, B = b * 7, h = nodes[B] - nodes[A], t = (jd - nodes[A]) / h, t2 = t * t, t3 = t2 * t, p = [0, 0, 0], v = [0, 0, 0];
    for (var i = 1; i < 4; i++) {
      p[i - 1] = (2 * t3 - 3 * t2 + 1) * nodes[A + i] + (t3 - 2 * t2 + t) * h * nodes[A + 3 + i] + (3 * t2 - 2 * t3) * nodes[B + i] + (t3 - t2) * h * nodes[B + 3 + i];
      v[i - 1] = ((6 * t2 - 6 * t) * (nodes[A + i] - nodes[B + i]) / h + (3 * t2 - 4 * t + 1) * nodes[A + 3 + i] + (3 * t2 - 2 * t) * nodes[B + 3 + i]) / AUD;
    }
    return { p: p, v: v };
  }

  return { NT: NT, RMAX: RMAX, RIN: RIN, SID: SID, SYN: SYN, AUD: AUD, LMAX: LMAX, TS: TS, HP: HP, NOSE: NOSE, UP: UP, PORT: PORT, V_ISM: V_ISM, T_ISM: T_ISM, NOSE_LON: NOSE_LON, NOSE_LAT: NOSE_LAT,
    earth: earth, phase: phase, rowR: rowR, rowOf: rowOf, drag: drag, spread: spread, series: series, bridge: bridge, phaseTime: phaseTime, columnPhase: columnPhase, sample: sample,
    legendre: legendre, harmonics: harmonics, sourceField: sourceField, neutralLines: neutralLines, sheet: sheet, unflat: unflat, surface: surface, flowLines: flowLines,
    shockR: shockR, pauseR: pauseR, setPause: setPause, region: region, flow: flow, probe: probe, dir: dir };
}));
