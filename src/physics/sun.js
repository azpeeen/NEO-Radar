/* NEO Radar: the Sun (physics side). No rendering code in here.
   Orientation and rotation: Carrington elements, Meeus, Astronomical Algorithms
   2nd ed., ch. 29. Differential rotation: Snodgrass & Ulrich 1990. Limb
   darkening: Hestroffer & Magnan 1998, I(mu) = mu^alpha(lambda). Sunspot cycle
   shape: Hathaway 2015, Living Rev. Solar Phys. 12, 4. Joy's law tilt: Wang &
   Sheeley 1991. Areas are in millionths of the visible hemisphere (MSH). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SunPhysics = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var D2R = Math.PI / 180, R_KM = 695700, INCL = 7.25;

  // Heliographic frame at a Julian date, axes in the ecliptic frame the scene
  // uses: node (ascending node of the solar equator), pole, and the angle theta
  // that takes the node to Carrington longitude 0.
  function frame(jd) {
    var K = 75.76 * D2R, I = INCL * D2R;                      // J2000 ecliptic
    var node = [Math.cos(K), Math.sin(K), 0];
    var pole = [Math.sin(K) * Math.sin(I), -Math.cos(K) * Math.sin(I), Math.cos(I)];
    var east = [pole[1] * node[2] - pole[2] * node[1], pole[2] * node[0] - pole[0] * node[2], pole[0] * node[1] - pole[1] * node[0]];
    var th = ((jd - 2398220) * 360 / 25.38) % 360;
    var c = Math.cos(th * D2R), s = Math.sin(th * D2R);
    var x = [0, 1, 2].map(function (i) { return node[i] * c + east[i] * s; });
    var y = [0, 1, 2].map(function (i) { return -node[i] * s + east[i] * c; });
    return { x: x, y: y, z: pole };                            // Carrington lon 0, lon 90, north
  }
  // Heliographic longitude and latitude (deg) under a direction from the Sun
  function subPoint(jd, d) {
    var F = frame(jd), dot = function (a) { return a[0] * d[0] + a[1] * d[1] + a[2] * d[2]; }, n = Math.hypot(d[0], d[1], d[2]);
    var L = Math.atan2(dot(F.y), dot(F.x)) / D2R;
    return { L: (L + 360) % 360, B: Math.asin(dot(F.z) / n) / D2R };
  }

  // Sidereal rotation of the surface, deg/day
  function spin(latDeg) { var s = Math.sin(latDeg * D2R), q = s * s; return 14.713 - 2.396 * q - 1.787 * q * q; }
  var CARRINGTON = 360 / 25.38;

  function limbAlpha(um) { return -0.023 + 0.292 / um; }

  // Smoothed sunspot number. [start year, amplitude parameter fitted to the peak]
  var CYCLES = [[1996.6, 180.3], [2008.95, 116.4], [2019.95, 160.8]];
  function cycle(jd) {
    var y = 2000 + (jd - 2451545) / 365.25, n = CYCLES.length, t0, peak, i;
    if (y >= CYCLES[n - 1][0] + 11) { var k = Math.floor((y - CYCLES[n - 1][0]) / 11); t0 = CYCLES[n - 1][0] + 11 * k; peak = 155; }
    else if (y < CYCLES[0][0]) { var b = Math.ceil((CYCLES[0][0] - y) / 11); t0 = CYCLES[0][0] - 11 * b; peak = 170; }
    else for (i = 0; i < n; i++) if (y >= CYCLES[i][0]) { t0 = CYCLES[i][0]; peak = CYCLES[i][1]; }
    var f = function (m) { return m <= 0 ? 0 : m * m * m / (Math.exp(m * m / 3136) - 0.71); };     // b = 56 months, c = 0.71
    var m = (y - t0) * 12, top = 0; for (i = 20; i < 90; i++) top = Math.max(top, f(i));
    // The old cycle's last spots overlap the start of the new one
    var tail = peak * f(m + 132) / top, main = peak * f(m) / top;
    return { ssn: Math.max(2, main + tail), phase: (y - t0) / 11, months: m, start: t0 };
  }
  // Mean emergence latitude through the cycle (Hathaway 2011: 28 deg falling as exp(-m/90))
  function spotLatitude(months) { return 28 * Math.exp(-Math.max(0, months) / 90); }

  function rng(seed) {
    var a = seed >>> 0;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // Active regions for a date the observations do not cover: emergence follows
  // the cycle, every region has its own birth, size and lifetime, so scrubbing
  // back and forth in time always shows the same Sun.
  function modelRegions(jd) {
    var out = [], day = Math.floor(jd), k, d;
    for (d = day - 45; d <= day; d++) {
      var R = rng(d * 2654435761), c = cycle(d), rate = c.ssn / 90, n = Math.floor(rate) + (R() < rate % 1 ? 1 : 0);
      for (k = 0; k < n; k++) {
        var born = d + R(), hemi = R() < 0.5 ? -1 : 1, lat = Math.max(2, spotLatitude(c.months) + (R() + R() + R() - 1.5) * 9);
        var peak = Math.min(2200, 18 * Math.exp(Math.abs(R() + R() + R() - 1.5) * 3.3)), life = Math.max(1.5, peak / 10);   // Gnevyshev-Waldmeier: 10 MSH per day
        var lon = R() * 360, age = jd - born, seed = Math.floor(R() * 1e9);
        if (age < 0 || age > life + 12) continue;
        var area = age < life ? peak * Math.min(1, age / (0.18 * life)) * Math.min(1, (life - age) / (0.82 * life) + 0.05) : 0;
        out.push({ id: seed, lat: hemi * lat, lon: (lon + (spin(lat) - CARRINGTON) * age + 720) % 360, area: area,
          spots: area > 0 ? Math.max(1, Math.round(1 + Math.pow(area, 0.52) * (0.25 + 0.6 * R()))) : 0, extent: 1.5 + 0.5 * Math.sqrt(Math.max(area, peak * 0.3)), plage: Math.max(area, peak * 0.35) });
      }
    }
    return { regions: out, source: 'model', ssn: cycle(jd).ssn };
  }

  // Observed regions (NOAA SWPC) moved to `jd`. The list only holds what faces
  // Earth, so the far side keeps each region's last sighting, up to 13 days old,
  // carried by the rotation at its latitude.
  function observedRegions(obs, jd) {
    if (!obs || !obs.length) return null;
    var last = -Infinity, first = Infinity, best = {};
    obs.forEach(function (r) {
      last = Math.max(last, r.jd); first = Math.min(first, r.jd);
      var a = Math.abs(jd - r.jd); if (a > 13) return;
      if (!best[r.id] || a < Math.abs(jd - best[r.id].jd)) best[r.id] = r;
    });
    if (jd > last + 5 || jd < first - 1) return null;          // too far from the data: use the model
    var out = Object.keys(best).map(function (k) {
      var r = best[k], dt = jd - r.jd;
      return { id: r.id, lat: r.lat, lon: (r.lon + (spin(r.lat) - CARRINGTON) * dt + 720) % 360, area: r.area, spots: r.spots, extent: Math.max(2, r.extent || 2), plage: Math.max(r.area, 40), mag: r.mag, cls: r.cls, age: dt };
    });
    return { regions: out, source: 'noaa', last: last };
  }

  // Break a region into spots: leader to the west, follower to the east, small
  // ones between, tilted by Joy's law. Radii in degrees of heliographic arc.
  function spotsOf(r) {
    if (!(r.area > 0) || !(r.spots > 0)) return [];
    var R = rng((r.id * 7919) ^ 0x5bd1e995), n = Math.min(26, r.spots), w = [], sum = 0, i;
    for (i = 0; i < n; i++) { var a = i === 0 ? 1 : i === 1 ? 0.55 * (0.6 + 0.6 * R()) : 0.16 * Math.pow(R(), 1.6) + 0.012; w.push(a); sum += a; }
    var tilt = Math.asin(Math.min(1, 0.48 * Math.abs(Math.sin(r.lat * D2R)) + 0.03)) * (r.lat < 0 ? -1 : 1), half = r.extent / 2, out = [];
    for (i = 0; i < n; i++) {
      var A = r.area * 1e-6 * w[i] / sum, rad = Math.sqrt(2 * A) / D2R;              // area of a cap: pi r^2 = A * 2 pi
      var u = i === 0 ? half * 0.8 : i === 1 ? -half * 0.75 : (R() * 2 - 1) * half, v = i < 2 ? 0 : (R() - 0.5) * half * 0.7;
      // West is increasing longitude; the leader sits closer to the equator
      var dx = u * Math.cos(tilt) + v * Math.sin(tilt), dy = -u * Math.sin(tilt) + v * Math.cos(tilt);
      out.push({ lat: r.lat + dy, lon: r.lon + dx / Math.max(0.2, Math.cos(r.lat * D2R)), r: rad, ecc: 0.78 + 0.22 * R(), rot: R() * Math.PI, seed: R() });
    }
    return out;
  }

  // Brightness of the K corona against the disc centre at r solar radii (Baumbach 1937)
  function corona(r) { return 1e-6 * (3.670 * Math.pow(r, -18) + 1.939 * Math.pow(r, -7.8) + 0.0551 * Math.pow(r, -2.5)); }

  return { R_KM: R_KM, INCL: INCL, CARRINGTON: CARRINGTON, frame: frame, subPoint: subPoint, spin: spin, limbAlpha: limbAlpha, cycle: cycle,
    spotLatitude: spotLatitude, modelRegions: modelRegions, observedRegions: observedRegions, spotsOf: spotsOf, corona: corona };
}));
