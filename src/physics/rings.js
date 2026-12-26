/* NEO Radar: Saturn's main rings, physics side (pure module, no DOM, no THREE).
   UMD: Node (tests, build scripts) and the browser (window.RingPhysics).

   What is measured and what is modelled:
     measured  optical depth per km (Cassini UVIS, public/data/saturn-rings.bin),
               ring and gap boundaries (PDS Ring-Moon Systems Node table),
               particle size law per region (Cassini RSS/UVIS/VIMS occultations),
               surface density, thickness, wake orientation
     derived   orbital speed, Keplerian shear, Toomre wavelength, number of
               particles per square metre (size law normalised to the local tau)
     unknown   the shape of a single particle: no camera has ever resolved one

   Sources
     [PDS]  pds-rings.seti.org/saturn/saturn_rings_table.html
     [M23]  Miller et al. 2023, "The composition of Saturn's rings"
            (arXiv 2311.17344), Tables 1 and 2 and references therein:
            Jerousek 2018, Jerousek et al. 2020, Zebker et al. 1985,
            French & Nicholson 2000, Colwell et al. 2009
     [H07]  Hedman et al. 2007, AJ 133, 2624: self-gravity wakes trail by 64 to
            72 deg from the radial direction, H/lambda ~ 0.1, ~6 m thick
     [NSSDC] Saturn and Saturnian rings fact sheets                          */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RingPhysics = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var G  = 6.6743e-11;            // m^3 kg^-1 s^-2
  var GM = 3.7931206e16;          // Saturn alone, m^3/s^2
  var J2 = 0.0162907;             // zonal harmonic for R_REF
  var R_REF = 6.0330e7;           // m, reference radius of J2
  var R_EQ_KM = 60268;            // 1 bar equatorial radius [NSSDC]

  // The profile on disk: one sample per km, C ring inner edge to the F ring
  var PROFILE = { R0_KM: 74400, STEP_KM: 1, N: 66304, TAU_MAX: 5.5 };

  // q, amin, amax: n(a) da ~ a^-q between amin and amax (radii, m) [M23 T2].
  // sigma: surface density, kg/m^2 [M23 T1]. H: full vertical thickness, m.
  // wakes: self-gravity clumping, only where the ring is massive enough.
  var REGIONS = [
    { key: 'C',  name: 'C RING',            inner: 74491,  outer: 91975,  q: 3.16, amin: 0.0042, amax: 11,  sigma: 35,  H: 5, wakes: 0 },
    { key: 'B',  name: 'B RING',            inner: 91975,  outer: 117570, q: 2.80, amin: 0.0050, amax: 7,   sigma: 600, H: 8, wakes: 0.75 },
    { key: 'CD', name: 'CASSINI DIVISION',  inner: 117570, outer: 122050, q: 2.85, amin: 0.0041, amax: 8.9, sigma: 100, H: 4, wakes: 0 },
    { key: 'A',  name: 'A RING',            inner: 122050, outer: 133423, q: 2.90, amin: 0.0250, amax: 7.5, sigma: 350, H: 7, wakes: 1 },
    { key: 'Ao', name: 'OUTER A RING',      inner: 133423, outer: 136770, q: 3.05, amin: 0.0040, amax: 7.5, sigma: 300, H: 7, wakes: 0.8 },
    { key: 'F',  name: 'F RING',            inner: 139826, outer: 140612, q: 3.00, amin: 0.0010, amax: 1,   sigma: 5,   H: 50, wakes: 0 },
  ];

  // Named gaps and ringlets [PDS], narrowest first so the lookup is specific
  var FEATURES = [
    ['HUYGENS RINGLET', 117806, 117824], ['HERSCHEL RINGLET', 118234, 118263],
    ['LAPLACE RINGLET', 120037, 120078], ['BOND RINGLET', 88702, 88719],
    ['TITAN RINGLET', 77867, 77890],     ['MAXWELL RINGLET', 87480, 87539],
    ['KEELER GAP', 136487, 136522],      ['RUSSELL GAP', 118590, 118628],
    ['JEFFREYS GAP', 118930, 118967],    ['BOND GAP', 88686, 88723],
    ['HERSCHEL GAP', 118188, 118284],    ['COLOMBO GAP', 77748, 77926],
    ['LAPLACE GAP', 119845, 120086],     ['MAXWELL GAP', 87343, 87610],
    ['ENCKE GAP', 133423, 133745],       ['HUYGENS GAP', 117570, 117930],
  ];

  // Angular speed (rad/s) of a circular equatorial orbit at r km, J2 included
  function omega(rKm) {
    var r = rKm * 1000;
    return Math.sqrt(GM / (r * r * r) * (1 + 1.5 * J2 * (R_REF / r) * (R_REF / r)));
  }
  // Local shear rate -r dOmega/dr (rad/s): 3/2 Omega plus the J2 part. A
  // particle x metres farther out falls behind at shear·x metres per second.
  function shear(rKm) {
    var r = rKm * 1000, w = omega(rKm), j = J2 * (R_REF / r) * (R_REF / r);
    return w * (1.5 + 1.5 * j / (1 + 1.5 * j));
  }
  function speedKms(rKm) { return omega(rKm) * rKm; }
  function periodH(rKm) { return 2 * Math.PI / omega(rKm) / 3600; }

  function regionAt(rKm) {
    for (var i = 0; i < REGIONS.length; i++) {
      if (rKm >= REGIONS[i].inner && rKm < REGIONS[i].outer) return REGIONS[i];
    }
    return null;
  }
  // Closest region, for a camera hovering over a gap or past an edge
  function nearestRegion(rKm) {
    var best = REGIONS[0], bd = Infinity;
    for (var i = 0; i < REGIONS.length; i++) {
      var g = REGIONS[i], d = rKm < g.inner ? g.inner - rKm : rKm > g.outer ? rKm - g.outer : 0;
      if (d < bd) { bd = d; best = g; }
    }
    return best;
  }
  function featureAt(rKm) {
    for (var i = 0; i < FEATURES.length; i++) {
      if (rKm >= FEATURES[i][1] && rKm <= FEATURES[i][2]) return FEATURES[i][0];
    }
    var g = regionAt(rKm);
    return g ? g.name : null;
  }

  function decodeTau(v) { var s = v / 255; return s * s * PROFILE.TAU_MAX; }
  // Normal optical depth at r km from the encoded profile (linear between km)
  function tauAt(bytes, rKm) {
    var x = (rKm - PROFILE.R0_KM) / PROFILE.STEP_KM;
    if (!(x >= 0) || x >= PROFILE.N - 1) return 0;
    var i = Math.floor(x), f = x - i;
    return decodeTau(bytes[i]) * (1 - f) + decodeTau(bytes[i + 1]) * f;
  }
  function tauMean(bytes, rKm, halfKm) {
    var n = 0, s = 0;
    for (var r = Math.ceil(rKm - halfKm); r <= rKm + halfKm; r++) { s += tauAt(bytes, r); n++; }
    return n ? s / n : 0;
  }

  // Integral of a^p da
  function _pow(a, b, p) {
    return Math.abs(p + 1) < 1e-9 ? Math.log(b / a) : (Math.pow(b, p + 1) - Math.pow(a, p + 1)) / (p + 1);
  }
  // Particles per m^2 with radius in [a1, a2] m where the optical depth is tau:
  // n(a) = C a^-q, C fixed by  tau = integral of pi a^2 n(a) da
  function countPerM2(g, tau, a1, a2) {
    a1 = Math.max(a1, g.amin); a2 = Math.min(a2, g.amax);
    if (!(a2 > a1)) return 0;
    var C = tau / (Math.PI * _pow(g.amin, g.amax, 2 - g.q));
    return C * _pow(a1, a2, -g.q);
  }
  // Share of the optical depth carried by radii in [a1, a2]
  function tauShare(g, a1, a2) {
    a1 = Math.max(a1, g.amin); a2 = Math.min(a2, g.amax);
    return a2 > a1 ? _pow(a1, a2, 2 - g.q) / _pow(g.amin, g.amax, 2 - g.q) : 0;
  }

  // Most unstable wavelength of a self-gravitating disc (Toomre), m. For the A
  // ring this is the ~60 m spacing of the wakes Cassini found [H07].
  function toomreLambda(sigma, rKm) {
    var w = omega(rKm);
    return 4 * Math.PI * Math.PI * G * sigma / (w * w);
  }

  // One flat record for the renderer: everything local to a radius
  function local(rKm) {
    var g = nearestRegion(rKm);
    return {
      key: g.key, q: g.q, amin: g.amin, amax: g.amax, H: g.H,
      omega: omega(rKm), shear: shear(rKm),
      lambda: toomreLambda(g.sigma, rKm), wakes: g.wakes,
    };
  }

  return {
    PROFILE: PROFILE, REGIONS: REGIONS, FEATURES: FEATURES, R_EQ_KM: R_EQ_KM,
    omega: omega, shear: shear, speedKms: speedKms, periodH: periodH,
    regionAt: regionAt, nearestRegion: nearestRegion, featureAt: featureAt,
    decodeTau: decodeTau, tauAt: tauAt, tauMean: tauMean,
    countPerM2: countPerM2, tauShare: tauShare, toomreLambda: toomreLambda, local: local,
  };
}));
