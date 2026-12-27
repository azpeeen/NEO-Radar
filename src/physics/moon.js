/**
 * The Moon: where it points and how it is lit. Pure physics, no drawing.
 * UMD: the server's tests require() it, the page loads it as /js/moonphysics.js.
 * Vectors are plain arrays; km, radians unless a name says deg.
 *
 *   axes      Moon-fixed frame (Mean Earth / polar axis, the one maps use), with
 *             the real wobble: from astronomy-engine's IAU rotation model
 *   light     share of the Sun the Earth leaves uncovered at a point of the
 *             ground, and the red light its air bends into the shadow
 *   ground    points, directions and distances on the 1737.4 km sphere
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoonPhysics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var R = 1737.4, RE = 6378.137, RS = 695700, D2R = Math.PI / 180, OB = 23.4392911 * D2R;
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function unit(a) { var L = Math.sqrt(dot(a, a)) || 1; return [a[0] / L, a[1] / L, a[2] / L]; }

  /** Moon-fixed axes in ecliptic J2000: x to 0 lat 0 lon (toward the Earth), z north.
   *  A: astronomy-engine, t: its AstroTime */
  function axes(A, t) {
    var q = A.RotationAxis(A.Body.Moon, t), n = [q.north.x, q.north.y, q.north.z], W = q.spin * D2R;
    var node = unit(cross([0, 0, 1], n)), east = cross(n, node), c = Math.cos(W), s = Math.sin(W), co = Math.cos(OB), so = Math.sin(OB);
    var ecl = function (v) { return [v[0], co * v[1] + so * v[2], -so * v[1] + co * v[2]]; };
    var x = [0, 1, 2].map(function (k) { return c * node[k] + s * east[k]; });
    return { x: ecl(x), y: ecl(cross(n, x)), z: ecl(n) };
  }
  function toBody(F, v) { return [dot(v, F.x), dot(v, F.y), dot(v, F.z)]; }
  function fromBody(F, v) { return [0, 1, 2].map(function (k) { return v[0] * F.x[k] + v[1] * F.y[k] + v[2] * F.z[k]; }); }

  /** Unit vector of a place, body axes; and back (degrees) */
  function point(lat, lon) { var c = Math.cos(lat * D2R); return [c * Math.cos(lon * D2R), c * Math.sin(lon * D2R), Math.sin(lat * D2R)]; }
  function place(v) { var L = Math.sqrt(dot(v, v)); return { lat: Math.asin(v[2] / L) / D2R, lon: Math.atan2(v[1], v[0]) / D2R }; }
  /** East, north, up at a unit vector of the body axes */
  function local(u) { var e = unit(Math.abs(u[2]) > 0.9999999 ? [0, 1, 0] : [-u[1], u[0], 0]); return { e: e, n: cross(u, e), u: u }; }
  /** Great-circle distance, km */
  function range(a, b) { return R * Math.atan2(Math.sqrt(dot(cross(a, b), cross(a, b))), dot(a, b)); }

  /**
   * Sunlight at a point of the Moon. sun, earth: vectors from the Moon's centre, km,
   * any axes; p: the point, same axes (default: the centre).
   * sun: 0-1 of the disc uncovered; deep: 0 at the umbra's edge, 1 at its axis.
   */
  function light(sun, earth, p) {
    p = p || [0, 0, 0];
    var e = [earth[0] - p[0], earth[1] - p[1], earth[2] - p[2]], s = [sun[0] - p[0], sun[1] - p[1], sun[2] - p[2]], de = Math.sqrt(dot(e, e)), ds = Math.sqrt(dot(s, s));
    var re = Math.asin(Math.min(1, RE * 1.01 / de)), rs = Math.asin(Math.min(1, RS / ds)), c = cross(e, s), sep = Math.atan2(Math.sqrt(dot(c, c)), dot(e, s));      // 1%: the air is opaque that high
    if (sep >= re + rs) return { sun: 1, deep: 0, sep: sep, re: re, rs: rs };
    if (sep <= re - rs) return { sun: 0, deep: 1 - sep / (re - rs), sep: sep, re: re, rs: rs };
    // area two discs share
    var a1 = Math.acos(Math.max(-1, Math.min(1, (sep * sep + rs * rs - re * re) / (2 * sep * rs)))), a2 = Math.acos(Math.max(-1, Math.min(1, (sep * sep + re * re - rs * rs) / (2 * sep * re))));
    var A = rs * rs * (a1 - Math.sin(2 * a1) / 2) + re * re * (a2 - Math.sin(2 * a2) / 2);
    return { sun: Math.max(0, 1 - A / (Math.PI * rs * rs)), deep: 0, sep: sep, re: re, rs: rs };
  }

  /** Share of the Earth's day side seen from the Moon, 0-1 (what makes earthshine) */
  function earthPhase(sun, earth) { var a = unit(earth), b = unit([sun[0] - earth[0], sun[1] - earth[1], sun[2] - earth[2]]); return (1 - dot(a, b)) / 2; }

  /** Height of the Sun over the horizon of a place, degrees, on the smooth sphere */
  function sunAlt(u, sun) { return Math.asin(Math.max(-1, Math.min(1, dot(u, unit(sun))))) / D2R; }

  /** Distance to the horizon from h km up, along the ground */
  function horizon(h) { return R * Math.acos(R / (R + Math.max(0, h))); }

  return { R: R, axes: axes, toBody: toBody, fromBody: fromBody, point: point, place: place, local: local, range: range, light: light, earthPhase: earthPhase, sunAlt: sunAlt, horizon: horizon, dot: dot, cross: cross, unit: unit };
});
