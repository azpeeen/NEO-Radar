/**
 * The Earth and what flies around it: pure physics, no drawing.
 * UMD: the server's tests require() it, the page and the satellite worker load
 * it as /js/earthphysics.js. Times are Julian dates in UTC (UT1 differs by less
 * than a second). Distances in km, angles in radians unless a name says deg.
 *
 *   frames     Earth rotation angle (IAU 2000), GMST (IAU 1982, the one SGP4's
 *              TEME frame is defined with), geodetic coordinates on WGS 84
 *   light      share of the Sun a satellite sees past the Earth's edge
 *   station    NASA's published ISS states, interpolated; joint angles that
 *              turn its solar arrays to the Sun
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EarthPhysics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var D2R = Math.PI / 180, TAU = 2 * Math.PI;
  var RE = 6378.137, F = 1 / 298.257223563, GM = 398600.4418, SUN_KM = 695700, AU = 149597870.7;
  function wrap(a) { a %= TAU; return a < 0 ? a + TAU : a; }

  /** Earth rotation angle: Greenwich from the celestial origin (IERS Conventions 2010, 5.15) */
  function era(jd) { var d = jd - 2451545.0; return wrap(TAU * (0.7790572732640 + 0.00273781191135448 * d + (d % 1))); }
  /** Greenwich mean sidereal time, IAU 1982 (Vallado, eq. 3-45) */
  function gmst(jd) {
    var T = (jd - 2451545.0) / 36525;
    return wrap((67310.54841 + (876600 * 3600 + 8640184.812866) * T + 0.093104 * T * T - 6.2e-6 * T * T * T) / 240 * D2R);
  }

  /** Earth-fixed position (km) → geodetic latitude, longitude (deg) and height (km), WGS 84 (Bowring) */
  function geodetic(x, y, z) {
    var e2 = F * (2 - F), b = RE * (1 - F), p = Math.hypot(x, y), th = Math.atan2(z * RE, p * b);
    var la = Math.atan2(z + e2 / (1 - e2) * b * Math.pow(Math.sin(th), 3), p - e2 * RE * Math.pow(Math.cos(th), 3));
    var N = RE / Math.sqrt(1 - e2 * Math.pow(Math.sin(la), 2));
    var h = Math.abs(la) < 1.4 ? p / Math.cos(la) - N : Math.abs(z) / Math.sin(Math.abs(la)) - N * (1 - e2);
    return { lat: la / D2R, lon: Math.atan2(y, x) / D2R, h: h };
  }
  function ecef(latDeg, lonDeg, h) {
    var la = latDeg * D2R, lo = lonDeg * D2R, e2 = F * (2 - F), N = RE / Math.sqrt(1 - e2 * Math.pow(Math.sin(la), 2));
    return [(N + (h || 0)) * Math.cos(la) * Math.cos(lo), (N + (h || 0)) * Math.cos(la) * Math.sin(lo), (N * (1 - e2) + (h || 0)) * Math.sin(la)];
  }

  /** Share of the Sun's disc visible from r (km from the Earth's centre). s: unit vector to the Sun.
   *  1 in sunlight, 0 in the umbra, in between while the edge of the Earth crosses the disc */
  function sunlight(r, s) {
    var R = Math.hypot(r[0], r[1], r[2]), c = -(r[0] * s[0] + r[1] * s[1] + r[2] * s[2]) / R;
    var re = Math.asin(Math.min(1, (RE - 7) / R)), rs = Math.asin(SUN_KM / AU), sep = Math.acos(Math.max(-1, Math.min(1, c)));
    var x = (sep - re) / rs; if (x >= 1) return 1; if (x <= -1) return 0;
    return 0.5 + (Math.asin(x) + x * Math.sqrt(1 - x * x)) / Math.PI;       // straight edge across a disc
  }

  /** Mean altitude and period from a mean motion (rev/day) and eccentricity */
  function orbitOf(n, e) {
    var a = Math.cbrt(GM / Math.pow(n * TAU / 86400, 2));
    return { a: a, period: 1440 / n, peri: a * (1 - e) - RE, apo: a * (1 + e) - RE };
  }

  /** State of the station at t (ms, UTC) from NASA's table {t: [ms], s: [x,y,z,vx,vy,vz, …]} (J2000, km, km/s).
   *  Lagrange through the 8 nearest states; null outside the table */
  function tableState(T, t) {
    var n = T.t.length; if (!n || t < T.t[0] || t > T.t[n - 1]) return null;
    var lo = 0, hi = n - 1; while (hi - lo > 1) { var m = (lo + hi) >> 1; if (T.t[m] <= t) lo = m; else hi = m; }
    var k0 = Math.max(0, Math.min(n - 8, lo - 3)), out = [0, 0, 0, 0, 0, 0];
    for (var i = k0; i < k0 + 8; i++) {
      var L = 1; for (var j = k0; j < k0 + 8; j++) if (j !== i) L *= (t - T.t[j]) / (T.t[i] - T.t[j]);
      for (var c = 0; c < 6; c++) out[c] += L * T.s[i * 6 + c];
    }
    return out;
  }

  /** Local vertical, local horizontal axes from a state: x along the flight, y to the right (starboard), z down */
  function lvlh(s) {
    var r = [s[0], s[1], s[2]], v = [s[3], s[4], s[5]], R = Math.hypot(r[0], r[1], r[2]);
    var z = [-r[0] / R, -r[1] / R, -r[2] / R];
    var y = [z[1] * v[2] - z[2] * v[1], z[2] * v[0] - z[0] * v[2], z[0] * v[1] - z[1] * v[0]], Y = Math.hypot(y[0], y[1], y[2]);
    y = [y[0] / Y, y[1] / Y, y[2] / Y];
    return { x: [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]], y: y, z: z };
  }

  /** Joint angles that face the arrays to the Sun. s: unit vector to the Sun in station axes (x forward,
   *  y starboard, z to the Earth). Angles are about the axes of NASA's model (x forward, y to the Earth,
   *  z to port): alpha turns the outer truss about z, beta each wing about its mast, from cells facing
   *  port. wing: the same job for a satellite whose panels only turn about its own y axis */
  function arrayAngles(s) {
    var r = Math.hypot(s[0], s[2]);
    return { alpha: Math.atan2(-s[0], s[2]), beta: Math.atan2(-r, -s[1]), wing: Math.atan2(s[0], s[2]) };
  }

  /** Variance of the sea's slopes for a 10 m wind (m/s): how wide the Sun's glitter spreads (Cox & Munk 1954) */
  function seaSlope(u) { return 0.003 + 0.00512 * u; }

  /** Relative humidity (%) and temperature (°C) → feels-like temperature (°C): heat index (NWS) or wind chill */
  function feelsLike(tC, rh, kmh) {
    if (tC <= 10 && kmh > 4.8) { var w = Math.pow(kmh, 0.16); return 13.12 + 0.6215 * tC - 11.37 * w + 0.3965 * tC * w; }
    if (tC < 27 || rh < 40) return tC;
    var f = tC * 1.8 + 32, h = -42.379 + 2.04901523 * f + 10.14333127 * rh - 0.22475541 * f * rh - 6.83783e-3 * f * f - 5.481717e-2 * rh * rh +
      1.22874e-3 * f * f * rh + 8.5282e-4 * f * rh * rh - 1.99e-6 * f * f * rh * rh;
    return (h - 32) / 1.8;
  }

  return { RE: RE, F: F, GM: GM, AU: AU, D2R: D2R, era: era, gmst: gmst, geodetic: geodetic, ecef: ecef, sunlight: sunlight, orbitOf: orbitOf,
    tableState: tableState, lvlh: lvlh, arrayAngles: arrayAngles, seaSlope: seaSlope, feelsLike: feelsLike };
});
