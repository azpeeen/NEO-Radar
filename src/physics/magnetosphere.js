'use strict';

/**
 * magnetosphere.js: planetary magnetic fields and magnetospheres, physics first.
 *
 * PURE MODULE: no DOM, no THREE, no I/O. The same file runs in three places:
 *   - Node     require('./magnetosphere')             tests
 *   - Page     <script src="/js/magphysics.js">       window.NEOMag (orientation, HUD numbers)
 *   - Worker   importScripts('/js/magphysics.js')     field-line tracing off the main thread
 *
 * The picture is computed, not drawn. For the focused body it builds
 *
 *   B = B_internal + B_disc + B_tail + B_shield + ε·B_IMF
 *
 *   B_internal  spherical-harmonic model published from spacecraft data
 *               (IGRF-14, JRM33, Cassini 11, AH5, O8, Anderson 2012, Kivelson 2002),
 *               turned to its true orientation for the date (IAU WGCCRE 2015 poles
 *               and prime meridians; Uranus: Lamy et al. 2025 period)
 *   B_disc      Jupiter's magnetodisc (Con2020, Connerney et al. 2020) and
 *               Saturn's ring current (CAN model, Achilleos et al. 2010 fit)
 *   B_tail      cross-tail current sheet, hinged on the magnetic equator, whose
 *               strength is SOLVED from pressure balance with the solar wind
 *   B_shield    magnetopause (Chapman-Ferraro) currents: solved numerically so
 *               that B·n = 0 on the magnetopause (method of fundamental
 *               solutions, Tikhonov-regularised least squares)
 *   ε·B_IMF     a tenth of the interplanetary field leaks in (interconnection)
 *
 * The magnetopause is sized by the solar wind dynamic pressure at the planet's
 * real distance from the Sun; the bow shock by the gas-dynamic standoff law and
 * the Mach cone. Field lines are integrated (Dormand-Prince 5(4), adaptive) from
 * the surface; whether each one closes or opens is an OUTPUT, and the auroral
 * ovals, open flux and moon footprints are read off those traces.
 *
 * Units: lengths in the field model's reference radius R (also the body radius
 * the renderer uses, to within 0.3 %), fields in nT, axes = heliocentric ecliptic
 * J2000 (planet-centred), angles in radians unless a name says Deg.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NEOMag = api;
}(typeof self !== 'undefined' ? self : this, function () {

var D2R = Math.PI / 180, R2D = 180 / Math.PI;
var MU0 = 4e-7 * Math.PI;              // T m / A
var M_P = 1.67262192e-27;              // kg
var K_B = 1.380649e-23;                // J / K
var AU_KM = 149597870.7;
var J2000 = 2451545.0;
var OBLIQUITY = 23.4392911 * D2R;      // ICRF equator → ecliptic J2000 (IAU 1976)
var TT_UTC_DAYS = 69.184 / 86400;      // 37 leap seconds + 32.184 s (since 2017)
var SIM_EPOCH_JD_UTC = J2000 + 9643;   // the page's simTime origin: 2026-05-27 12:00 UTC

/* ── Published models ────────────────────────────────────────────────────────
 * Gauss coefficients (nT), Schmidt semi-normalised, no Condon-Shortley phase,
 * ordered n = 1..N, m = 0..n (h_n^0 = 0 kept as a placeholder). Taken from the
 * data files of planetMagFields (Barik et al., JOSS 2024), which transcribe the
 * papers below.
 *
 *   Earth    IGRF-14, epoch 2025.0 + secular variation to 2030 (IAGA V-MOD,
 *            Alken et al. 2025). R = 6371.2 km, geographic frame.
 *   Jupiter  JRM33 (Connerney et al. 2022, JGR Planets 127, e2021JE007055),
 *            truncated at degree 13. R = 71,492 km, System III (1965).
 *   Saturn   Cassini 11 (Dougherty et al. 2018, Science 362, eaat5434),
 *            axisymmetric to degree 12. R = 60,268 km.
 *   Uranus   AH5 (Herbert 2009, JGR 114, A11206), degree 4. R = 25,559 km.
 *   Neptune  O8 (Connerney et al. 1991, JGR 96, 19023), degree 3. R = 24,765 km.
 *   Mercury  offset axial dipole of Anderson et al. 2012 (JGR 117, E00L12):
 *            190 nT at R = 2440 km, centre 0.196 R north (its zonal expansion
 *            g20/g10 = −74.6/−190 = 2·0.1963 fixes the offset exactly).
 *   Ganymede Kivelson et al. 2002 (Icarus 157, 507), degree 2, R = 2634 km.
 */
var SH = {
  earth: { N: 13,
    g: [
      -29350,-1410.3,-2556.2,2950.9,1648.7,1360.9,-2404.2,1243.8,453.4,894.7,799.6,55.8,-281.1,12,
      -232.9,369,187.2,-138.7,-141.9,20.9,64.3,63.8,76.7,-115.7,-40.9,14.9,-60.8,79.6,-76.9,-8.8,59.3,
      15.8,2.5,-11.2,14.3,23.1,10.9,-17.5,2,-21.8,16.9,14.9,-16.8,1,4.7,8,3,-0.2,-2.5,-13.1,2.4,8.6,
      -8.7,-12.8,-1.3,-6.4,0.2,2,-1,-0.5,-0.9,1.5,0.9,-2.6,-3.9,3,-1.4,-2.5,2.4,-0.6,0,-0.6,-0.1,1.1,
      -1,-0.1,2.6,-2,-0.1,0.4,1.2,-1.2,0.6,0.5,0.5,-0.1,-0.5,-0.2,-1.2,-0.7,0.2,-0.9,0.6,0.7,-0.2,0.5,
      0.1,0.7,0,0.3,0.2,0.4,-0.5,-0.4,
    ],
    h: [
      0,4545.5,0,-3133.6,-814.2,0,-56.9,237.6,-549.6,0,278.6,-134,212,-375.4,0,45.3,220,-122.9,42.9,
      106.2,0,-18.4,16.8,48.9,-59.8,10.9,72.8,0,-48.9,-14.4,-1,23.5,-7.4,-25.1,-2.2,0,7.2,-12.6,11.5,
      -9.7,12.7,0.7,-5.2,3.9,0,-24.8,12.1,8.3,-3.4,-5.3,7.2,-0.6,0.8,9.8,0,3.3,0.1,2.5,5.4,-9,0.4,
      -4.2,-3.8,0.9,-9,0,0,2.8,-0.6,0.1,0.5,-0.3,-1.2,-1.7,-2.9,-1.8,-2.3,0,-1.2,0.6,1,-1.5,0,0.6,
      -0.2,0.8,0.1,-0.9,0.1,0.2,0,-0.9,0.7,1.2,-0.3,-1.3,-0.1,0.2,-0.2,0.5,0.6,-0.6,-0.3,-0.5,
    ],
    sg: [
      12.6,10,-11.2,-5.3,-8.3,-1.5,-4.4,0.4,-15.6,-1.7,-2.3,-5.8,5.4,-6.8,0.6,1.3,0,0.7,2.3,1,-0.2,
      -0.3,0.8,1.2,-0.8,0.4,0.9,-0.1,-0.1,-0.1,0.5,-0.1,-0.8,-0.8,0.9,-0.1,0.2,0,0.4,-0.1,0.3,0.1,0,
      0.3,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
      0,0,0,0,0,0,0,0,0,0,0,0,0,0,
    ],
    sh: [
      0,-21.5,0,-27.3,-11.1,0,3.8,-0.2,-3.9,0,-1.3,4.1,1.6,-4.1,0,-0.5,2.1,0.5,1.7,1.9,0,0.3,-1.6,
      -0.4,0.8,0.7,0.9,0,0.6,0.5,-0.7,0,-0.9,0.5,-0.3,0,-0.3,0.4,-0.3,0.4,-0.5,-0.6,0.3,0.2,0,0,0,0,0,
      0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
      0,0,0,0,0,0,0,
    ] },
  jupiter: { N: 13,
    g: [
      410993.4,-71305.9,11796.7,-56972.4,48250.2,2799.3,-37488.4,15396.8,-1489.8,-34402,-8080.8,
      -2440.5,-10848.3,-17919.1,-18265.7,4221.8,16599.5,-17345.8,-2544.5,-4987.7,-20968,9887.6,
      12192.4,-12548.7,2742.2,1557.6,8018.2,59.9,5366.1,-7099.5,-1533.4,-7055.7,3060.6,-2488.3,3700.8,
      10849.5,1323.8,-6952.2,-95,-4746.6,-1301.7,-4284.6,-1436.7,-3024.6,8914.4,-3506.7,288.1,773.6,
      3592.7,-3170.8,1406.3,-1526.6,1313.3,-2314.6,-2516.5,1883.2,2836.1,4259.4,3776.7,764.4,2112.3,
      724.8,2496.3,840.1,1179.4,1311.6,3056.9,-2060.6,3550.1,589.7,194.8,-1073.3,-521.7,685.3,350.2,
      -326.6,1088.8,2300.5,1688.4,-291.7,483.2,-581.9,-818.4,-1095.6,-1987.8,484.5,-1473.1,-666.5,
      -755.4,-220.8,751.5,-456.4,1160.4,-2307.8,-77.1,-16.9,594.8,-950.7,1042.3,-641.8,41.6,-229.1,
      -40.3,-287.8,
    ],
    h: [
      0,20958.4,0,-42549,20221.5,0,-32890.6,42518.4,-27397.7,0,32452.4,27438.6,-501.4,-1325.1,0,
      45363.1,-826.2,6000.6,10568.8,10091.5,0,14016.9,-10119.1,-294.9,13948.3,-3686.9,4783.1,0,
      -7654.8,-11398.6,2171,5301.6,-6618.1,-1933.8,-5802.9,0,-2297.4,-12833.5,10019.6,-1725.6,2387.1,
      -3237.1,906.1,-3178.3,0,-7899.6,-1328.3,6566.5,-1275.3,3617.1,-194.8,1960.3,956.9,1831.7,0,
      -5689.8,5570.3,-2541.6,-1795.2,-217.8,-628.3,-1619.6,454.6,-840,1581.4,0,549.1,4527.6,-4223,
      -2761.9,-476,-2714.4,-1349.2,-1649,-1471.5,-583,-499.8,0,4204.2,2228,-1901.1,-1271.2,1073.4,
      -1111.9,872.9,-837.9,-462.8,-22,110.3,-712.7,0,4125.6,-44,-455.4,2160.6,255.4,1105.1,1214.2,
      196.1,-207.7,1195.7,472.4,721.6,51.3,
    ] },
  saturn: { N: 12,
    g: [
      21140.2,0,1581.1,0,0,2260.1,0,0,0,91.1,0,0,0,0,12.6,0,0,0,0,0,17.2,0,0,0,0,0,0,-59.6,0,0,0,0,0,
      0,0,-10.5,0,0,0,0,0,0,0,0,-12.9,0,0,0,0,0,0,0,0,0,15,0,0,0,0,0,0,0,0,0,0,18.2,0,0,0,0,0,0,0,0,0,
      0,0,0.3,0,0,0,0,0,0,0,0,0,0,0,0,
    ],
    h: [
      0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
      0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
    ] },
  uranus: { N: 4,
    g: [
      11278,10928,-9648,-12284,1453,-1265,2778,-4535,-6297,3388,-29,955,5588,8136,
    ],
    h: [
      0,-16049,0,6405,4220,0,-1548,-2165,-3036,0,-2036,-3437,-1154,-2920,
    ] },
  neptune: { N: 3,
    g: [
      9732,3220,7448,664,4499,-6592,4098,-3581,484,
    ],
    h: [
      0,-9889,0,11230,-70,0,-3669,1791,-770,
    ] },
  ganymede: { N: 2,
    g: [
      -711,46.8,0.9,27,-0.4,
    ],
    h: [
      0,22.3,0,1.8,-11,
    ] },
};

/* IAU WGCCRE 2015 rotation elements (Archinal et al. 2018, Celest. Mech. 130:22,
 * as distributed in NAIF pck00011.tpc). ra/dec: [value at J2000, rate per Julian
 * century] (deg); W: [deg at J2000, deg per day]. Periodic terms are below 0.5°
 * except Neptune's, which is included. Uranus: the IAU W keeps the Voyager 2
 * period (17.24 h), whose uncertainty lost the magnetic longitude within a few
 * years. Lamy et al. 2025 (Nature Astronomy 9, 658) tracked the auroral
 * (magnetic) poles with Hubble from 2011 to 2022 and found 17.247864 h; the
 * magnetic frame below runs at that period and coincides with the IAU / Voyager
 * frame at the Voyager 2 encounter (1986-01-24 17:59 UTC). That anchoring is
 * ours, not theirs: their published longitude origin was not available. */
var IAU = {
  mercury:  { ra: [281.0103, -0.0328], dec: [61.4155, -0.0049], W: [329.5988, 6.1385108] },
  venus:    { ra: [272.76, 0], dec: [67.16, 0], W: [160.20, -1.4813688] },
  earth:    { ra: [0.00, -0.641], dec: [90.00, -0.557], W: [190.1715625, 360.98562984] },
  mars:     { ra: [317.269202, -0.10927547], dec: [54.432516, -0.05827105], W: [176.049863, 350.891982443297] },
  jupiter:  { ra: [268.056595, -0.006499], dec: [64.495303, 0.002413], W: [284.95, 870.5360000] },
  saturn:   { ra: [40.589, -0.036], dec: [83.537, -0.004], W: [38.90, 810.7939024] },
  uranus:   { ra: [257.311, 0], dec: [-15.175, 0], W: [203.81, -501.1600928] },
  neptune:  { ra: [299.36, 0], dec: [43.46, 0], W: [249.978, 541.1397757], neptuneN: true },
  pluto:    { ra: [132.993, 0], dec: [-6.163, 0], W: [302.695, 56.3625225] },
  ganymede: { ra: [268.20, -0.009], dec: [64.57, 0.003], W: [44.064, 50.3176081] },
};
var VOYAGER2_URANUS_JD = 2446455.2493;           // 1986-01-24 17:59 UTC
var URANUS_PERIOD_LAMY_H = 17.247864;            // ± 0.000010 h

/* Solar wind at 1 AU (typical values, near the OMNI medians) and its scaling
 * with heliocentric distance d (AU): n ∝ d⁻², v constant, Parker spiral field
 * (radial part ∝ d⁻², azimuthal ∝ d⁻¹, Sun rotating in 25.38 d), temperatures
 * falling more slowly than adiabatic as Voyager measured. */
var SW1 = {
  n: 5.0,              // cm⁻³
  v: 430,              // km/s
  Br: 3.5,             // nT (radial component; |B| ≈ 5 nT with the spiral)
  Tp: 1.0e5, Te: 1.4e5 // K
};
var OMEGA_SUN = 2 * Math.PI / (25.38 * 86400);  // rad/s (sidereal, Carrington)

/* Magnetospheric configuration per body. Lengths in R.
 *   mp     magnetopause model (see magnetopauseModel())
 *   tail   cross-tail current sheet: inner edge xin, half-thickness D, hinging
 *          distance RH, how far down the tail lines are followed (len)
 *   disc   azimuthal current disc (Con2020 / CAN), in the current-sheet frame
 *   aurora where the oval sits (see products)
 *   moons  flux tubes traced through these moons (ids of the page's MOONS table)
 * 'assumed' flags parameters without a published fit for that planet. */
var BODIES = {
  mercury: {
    name: 'Mercury', Rkm: 2440, field: 'Anderson et al. 2012 (offset dipole)',
    mp: { model: 'cf', alpha: 0.5, src: 'pressure balance, α = 0.5 (Winslow et al. 2013)' },
    tail: { xin: 1.35, D: 0.15, RH: 1.4, len: 7, assumed: true },
    recon: { tauH: 2 / 60, src: 'Dungey cycle of ~2 min (Slavin et al. 2010)' },
    aurora: null, moons: [],
    seedL: [1.06, 1.12, 1.2, 1.32, 1.5, 1.8], mer: 12,
  },
  earth: {
    name: 'Earth', Rkm: 6371.2, field: 'IGRF-14',
    mp: { model: 'shue98', src: 'Shue et al. 1998' },
    tail: { xin: 8, D: 1.5, RH: 8, len: 60, src: 'inner edge and hinging distance as in Tsyganenko 1989' },
    recon: { tauH: 2, src: 'open flux closes in 1 to 3 h, the substorm cycle (Milan et al. 2007)' },
    aurora: { pole: 'ocb', eq: 'plasmasheet', color: 'oxygen' },
    moons: [],                    // the Moon spends most of its orbit in the solar wind
    seedL: [2.2, 2.8, 3.6, 4.6, 6, 8, 11], mer: 12,
  },
  jupiter: {
    name: 'Jupiter', Rkm: 71492, field: 'JRM33 (n ≤ 13)',
    mp: { model: 'rutala25', src: 'Rutala et al. 2025' },
    disc: { mui: 139.6, irho: 16.7, a: 7.8, b: 51.4, D: 3.6, tilt: 9.3, lon: 155.8, src: 'Con2020 (Connerney et al. 2020)' },
    tail: { xin: 60, D: 3.6, RH: 45, len: 220, assumed: true },
    recon: { tauH: 24 * 15, src: 'Dungey cycle of weeks (McComas & Bagenal 2007)' },
    aurora: { pole: 30, eq: 20, color: 'uv', src: 'main oval maps to 20 to 30 R (Cowley & Bunce 2001)' },
    moons: ['io', 'europa', 'ganymede'],
    seedL: [5.9, 9.4, 15, 24, 36, 52], mer: 12,          // Io, Europa, Ganymede shells, then the disc
  },
  saturn: {
    name: 'Saturn', Rkm: 60268, field: 'Cassini 11',
    mp: { model: 'kanani10', src: 'Kanani et al. 2010' },
    disc: { mui: 20, irho: 0, a: 6.6, b: 18.6, D: 3.2, tilt: 0, lon: 0, src: 'CAN ring current fit of Achilleos et al. 2010' },
    tail: { xin: 20, D: 2.5, RH: 22, len: 110, assumed: true },
    recon: { tauH: 24 * 5, src: 'open flux closes over days (Badman & Cowley 2007)' },
    aurora: { pole: 'ocb', eq: 15, color: 'uv' },
    moons: ['enceladus', 'titan'],
    seedL: [3, 4, 5.5, 7.5, 10, 14, 19], mer: 12,
  },
  uranus: {
    name: 'Uranus', Rkm: 25559, field: 'AH5 (Herbert 2009)', magPeriodH: URANUS_PERIOD_LAMY_H,
    mp: { model: 'cf', alpha: 0.6, alphaAssumed: true, src: 'pressure balance' },
    tail: { xin: 16, D: 2, RH: 14, len: 90, assumed: true },
    recon: { tauH: URANUS_PERIOD_LAMY_H / (2 * Math.PI), assumed: true,
             src: 'closes within the day in the twisted tail (Cao & Paty 2017); one radian of rotation, assumed' },
    aurora: { pole: 'ocb', eq: 'frac', eqFrac: 0.55, color: 'uv' },
    moons: ['miranda', 'ariel'],
    seedL: [2.2, 3, 4, 5.5, 7.5, 10, 14], mer: 12,
  },
  neptune: {
    name: 'Neptune', Rkm: 24765, field: 'O8 (Connerney et al. 1991)',
    mp: { model: 'cf', alpha: 0.6, alphaAssumed: true, src: 'pressure balance' },
    tail: { xin: 16, D: 2, RH: 14, len: 90, assumed: true },
    recon: { tauH: 16.11 / (2 * Math.PI), assumed: true,
             src: 'closes within the day, as modelled for Uranus (Cao & Paty 2017); one radian of rotation, assumed' },
    aurora: { pole: 'ocb', eq: 'frac', eqFrac: 0.55, color: 'uv' },
    moons: ['triton'],
    seedL: [2.2, 3, 4, 5.5, 7.5, 10, 14], mer: 12,
  },
  ganymede: {
    name: 'Ganymede', Rkm: 2634, field: 'Kivelson et al. 2002', embedded: 'jupiter',
    aurora: { pole: 'ocb', eq: 'width', widthDeg: 3, color: 'oxygen-uv' },
    moons: [], mer: 12,
    seedLat: [8, 16, 23, 30, 38, 48, 60, 74],
  },
};

var NO_FIELD = {
  venus: 'NO INTRINSIC GLOBAL FIELD. The solar wind is held off by the ionosphere instead (induced magnetosphere).',
  mars:  'NO GLOBAL DIPOLE TODAY. Only patches of magnetised crust remain.',
  moon:  'NO GLOBAL FIELD. Only weak patches of magnetised crust.',
  _moon: 'NO INTRINSIC FIELD KNOWN. Ganymede is the only moon known to have its own magnetosphere.',
};

/* ── Small linear algebra on plain arrays ────────────────────────────────── */

function v3(x, y, z) { return [x, y, z]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { return Math.sqrt(dot(a, a)); }
function unit(a) { var l = norm(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
// 3×3 matrices are 9-element row-major arrays; the COLUMNS are a frame's axes
// written in the outer (ecliptic) coordinates: v_outer = M · v_inner.
function matCols(X, Y, Z) { return [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]]; }
function mulMV(M, v) {
  return [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
}
function mulMtV(M, v) {
  return [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
}
function col(M, j) { return [M[j], M[3 + j], M[6 + j]]; }
function wrapPi(a) { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; }
function smooth01(t) { t = t < 0 ? 0 : (t > 1 ? 1 : t); return t * t * (3 - 2 * t); }

/* ── Time ────────────────────────────────────────────────────────────────── */

// The page's simTime (days since 2026-05-27 12:00 UTC) → Julian date (TT)
function jdTTFromSimTime(simTime) { return SIM_EPOCH_JD_UTC + simTime + TT_UTC_DAYS; }
function decimalYear(jdTT) { return 2000.0 + (jdTT - J2000) / 365.25; }

/* ── Orientation (IAU) ───────────────────────────────────────────────────── */

// ICRF (equatorial J2000) → ecliptic J2000
function icrfToEcl(v) {
  var c = Math.cos(OBLIQUITY), s = Math.sin(OBLIQUITY);
  return [v[0], c * v[1] + s * v[2], -s * v[1] + c * v[2]];
}

/** Pole (α0, δ0) and prime-meridian angle W of a body (deg), IAU WGCCRE 2015. */
function iauAngles(key, jdTT) {
  var e = IAU[key];
  if (!e) return null;
  var d = jdTT - J2000, T = d / 36525;
  var ra = e.ra[0] + e.ra[1] * T, dec = e.dec[0] + e.dec[1] * T, W = e.W[0] + e.W[1] * d;
  if (e.neptuneN) {
    var N = (357.85 + 52.316 * T) * D2R;
    ra += 0.70 * Math.sin(N); dec -= 0.51 * Math.cos(N); W -= 0.48 * Math.sin(N);
  }
  return { ra: ra, dec: dec, W: W };
}

/** Prime-meridian angle (deg) of the frame the MAGNETIC model is written in.
 *  Uranus runs at the Lamy et al. 2025 period (see IAU above). */
function magneticW(key, jdTT) {
  var a = iauAngles(key, jdTT);
  if (key !== 'uranus') return a.W;
  var e = IAU.uranus, jdV = VOYAGER2_URANUS_JD + TT_UTC_DAYS;
  var Wv = e.W[0] + e.W[1] * (jdV - J2000);
  return Wv - (360 * 24 / URANUS_PERIOD_LAMY_H) * (jdTT - jdV);
}

/** Body-fixed → ecliptic rotation (9-array, columns = body x, y, z axes).
 *  x → prime meridian on the equator, z → IAU north pole, y = z × x (east). */
function bodyFrame(key, jdTT, Wdeg) {
  var a = iauAngles(key, jdTT);
  var ra = a.ra * D2R, dec = a.dec * D2R;
  var W = (Wdeg == null ? a.W : Wdeg) * D2R;
  var p = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  var n = [-Math.sin(ra), Math.cos(ra), 0];                 // ascending node of the body equator
  var q = cross(p, n);
  var x = add(scale(n, Math.cos(W)), scale(q, Math.sin(W)));
  var y = cross(p, x);
  return matCols(icrfToEcl(x), icrfToEcl(y), icrfToEcl(p));
}

/** What the renderer needs to orient a globe: pole frame (W = 0) and W. */
function orientation(key, jdTT) {
  var a = iauAngles(key, jdTT);
  if (!a) return null;
  var W = (BODIES[key] && BODIES[key].magPeriodH) ? magneticW(key, jdTT) : a.W;
  var M0 = bodyFrame(key, jdTT, 0);
  return { pole: col(M0, 2), node: col(M0, 0), W: W * D2R, M: bodyFrame(key, jdTT, W) };
}

/* ── Internal fields: spherical harmonics ───────────────────────────────── */

function SHField(N, g, h) {
  this.N = N;
  this.g = Float64Array.from(g);
  this.h = Float64Array.from(h);
  var K = (N + 1) * (N + 2) / 2;
  this.P = new Float64Array(K);
  this.dP = new Float64Array(K);
  this.A = new Float64Array(K);           // recursion constants (2n−1)/√(n²−m²)
  this.Bc = new Float64Array(K);          // √((n−1)²−m²)/√(n²−m²)
  this.diag = new Float64Array(N + 1);    // √((2n−1)/2n)
  this.cm = new Float64Array(N + 1);
  this.sm = new Float64Array(N + 1);
  for (var n = 1; n <= N; n++) {
    this.diag[n] = Math.sqrt((2 * n - 1) / (2 * n));
    for (var m = 0; m < n; m++) {
      var k = n * (n + 1) / 2 + m, den = Math.sqrt(n * n - m * m);
      this.A[k] = (2 * n - 1) / den;
      this.Bc[k] = m <= n - 2 ? Math.sqrt((n - 1) * (n - 1) - m * m) / den : 0;
    }
  }
  // Truncation radius per degree: beyond it the term is < 1e-5 of the dipole
  this.B0 = Math.sqrt(g[0] * g[0] + g[1] * g[1] + h[1] * h[1]);
}

/** Field (nT) at body-frame Cartesian (x, y, z) in units of R. nmax caps the degree. */
SHField.prototype.eval = function (x, y, z, nmax, out) {
  var N = Math.min(this.N, nmax || this.N);
  var P = this.P, dP = this.dP, A = this.A, Bc = this.Bc, cm = this.cm, sm = this.sm, g = this.g, h = this.h;
  var rho2 = x * x + y * y, r = Math.sqrt(rho2 + z * z), rho = Math.sqrt(rho2);
  var ct = z / r, st = rho / r, cp = 1, sp = 0;
  if (rho > 1e-12 * r) { cp = x / rho; sp = y / rho; } else st = 1e-12;
  cm[0] = 1; sm[0] = 0;
  for (var m = 1; m <= N; m++) { cm[m] = cm[m - 1] * cp - sm[m - 1] * sp; sm[m] = sm[m - 1] * cp + cm[m - 1] * sp; }
  P[0] = 1; dP[0] = 0;
  var ar = 1 / r, rn = ar * ar, Br = 0, Bt = 0, Bp = 0;
  for (var n = 1; n <= N; n++) {
    rn *= ar;
    var base = n * (n + 1) / 2, prev = (n - 1) * n / 2, prev2 = (n - 2) * (n - 1) / 2;
    for (m = 0; m <= n; m++) {
      var k = base + m, pk, dk;
      if (m === n) {
        if (n === 1) { pk = st; dk = ct; }
        else { var f = this.diag[n], pd = prev + n - 1; pk = f * st * P[pd]; dk = f * (ct * P[pd] + st * dP[pd]); }
      } else {
        pk = A[k] * ct * P[prev + m]; dk = A[k] * (ct * dP[prev + m] - st * P[prev + m]);
        if (m <= n - 2) { pk -= Bc[k] * P[prev2 + m]; dk -= Bc[k] * dP[prev2 + m]; }
      }
      P[k] = pk; dP[k] = dk;
      var ci = k - 1, gc = g[ci] * cm[m] + h[ci] * sm[m];
      Br += (n + 1) * rn * gc * pk;
      Bt -= rn * gc * dk;
      if (m) Bp += rn * m * (g[ci] * sm[m] - h[ci] * cm[m]) * pk / st;
    }
  }
  var bh = Br * st + Bt * ct;
  out[0] = bh * cp - Bp * sp;
  out[1] = bh * sp + Bp * cp;
  out[2] = Br * ct - Bt * st;
  return out;
};

// Dipole moment direction (unit, body frame) of an SH model: m = (g11, h11, g10)
SHField.prototype.dipoleAxis = function () { return unit([this.g[1], this.h[1], this.g[0]]); };

/** Field model for a body at a date. Earth: IGRF main field + secular variation. */
function internalModel(key, jdTT) {
  if (key === 'mercury') {
    return { kind: 'offsetDipole', g10: -190, zoff: 0.1963, B0: 190, axis: [0, 0, -1] };
  }
  var c = SH[key];
  if (!c) return null;
  var g = c.g, h = c.h;
  if (c.sg) {
    var dt = Math.max(-5, Math.min(5, decimalYear(jdTT) - 2025.0));   // IGRF-14 SV is valid 2025 to 2030
    g = c.g.map(function (v, i) { return v + c.sg[i] * dt; });
    h = c.h.map(function (v, i) { return v + c.sh[i] * dt; });
  }
  var f = new SHField(c.N, g, h);
  return { kind: 'sh', sh: f, B0: f.B0, axis: f.dipoleAxis() };
}

/* ── Current discs: Con2020 (Jupiter) and CAN (Saturn) ───────────────────
 * Analytic field of an annular azimuthal current sheet |z| < D, a < ρ < b,
 * J ∝ 1/ρ (Connerney et al. 1981), in the divergence-free form of Edwards et al.
 * 2001 (small-ρ / large-ρ expansions blended with tanh((ρ−a)/1 R)), minus the
 * same sheet starting at the outer edge b. Jupiter adds the Con2020 radial
 * current (B_φ = 2.7975·I_ρ/ρ). Ported from the con2020 Python package (Wilson,
 * Provan, James et al., analytic branch); checked against it in the tests. */
function discEdwardsSmall(rho, zmd, zpd, mui, a2, out) {
  var f1 = Math.sqrt(zmd * zmd + a2), f2 = Math.sqrt(zpd * zpd + a2);
  var f1c = f1 * f1 * f1, f2c = f2 * f2 * f2;
  var f3 = (a2 - 2 * zmd * zmd) / (f1c * f1 * f1), f4 = (a2 - 2 * zpd * zpd) / (f2c * f2 * f2);
  out[0] = mui * (rho / 2 * (1 / f1 - 1 / f2) + rho * rho * rho / 16 * (f3 - f4));
  out[1] = mui * (Math.log((zpd + f2) / (zmd + f1)) + rho * rho / 4 * (zpd / f2c - zmd / f1c));
}
function discEdwardsLarge(rho, z, zmd, zpd, mui, a2, D, out) {
  var r2 = rho * rho, f1 = Math.sqrt(zmd * zmd + r2), f2 = Math.sqrt(zpd * zpd + r2);
  var f1c = f1 * f1 * f1, f2c = f2 * f2 * f2, zc = z > D ? D : (z < -D ? -D : z);
  out[0] = mui * ((f1 - f2) / rho + rho * a2 / 4 * (1 / f2c - 1 / f1c) + 2 * zc / rho);
  var den = zmd + f1;
  out[1] = mui * ((den === 0 ? 0 : Math.log((zpd + f2) / den)) + a2 / 4 * (zpd / f2c - zmd / f1c));
}
var _dS = [0, 0], _dL = [0, 0];
// Semi-infinite sheet starting at radius a: small/large-ρ forms blended
function discEdwards(rho, z, a, D, mui, out) {
  var zmd = z - D, zpd = z + D, a2 = a * a;
  discEdwardsSmall(rho, zmd, zpd, mui, a2, _dS);
  if (rho > 1e-9) discEdwardsLarge(rho, z, zmd, zpd, mui, a2, D, _dL); else { _dL[0] = _dS[0]; _dL[1] = _dS[1]; }
  var t = Math.tanh(rho - a), ws = (1 - t) / 2, wl = (1 + t) / 2;
  out[0] = _dS[0] * ws + _dL[0] * wl;
  out[1] = _dS[1] * ws + _dL[1] * wl;
}
var _dI = [0, 0], _dO = [0, 0];
function discField(dp, p, out) {
  // p: body-frame Cartesian (R). Rotate into current-sheet coordinates.
  var x0 = p[0], y0 = p[1], z0 = p[2];
  var x = x0 * dp.cxp + y0 * dp.sxp, y1 = y0 * dp.cxp - x0 * dp.sxp;
  var x1 = x * dp.cxt + z0 * dp.sxt, z1 = z0 * dp.cxt - x * dp.sxt;
  var rho = Math.sqrt(x1 * x1 + y1 * y1), z = z1, D = dp.D;
  discEdwards(rho, z, dp.a, D, dp.mui, _dI);               // sheet from the inner edge outward…
  discEdwards(rho, z, dp.b, D, dp.mui, _dO);               // …minus the part beyond the outer edge
  var Brho = _dI[0] - _dO[0], Bz = _dI[1] - _dO[1];
  var Bphi = 0;
  if (dp.irho && rho > 0) {
    Bphi = 2.7975 * dp.irho / rho;
    var az = Math.abs(z);
    if (az < D) Bphi *= az / D;
    if (z > 0) Bphi = -Bphi;
    // The radial current flows in the disc and closes along the field lines
    // that thread it, so its azimuthal field belongs to the disc region. Taken
    // literally, 1/ρ also fills the polar lobes and grows without bound toward
    // the spin axis, where the dipole is weak: there it twisted the open lines
    // into spirals. Our taper: full for ρ ≥ a and |z| ≤ ρ, gone by ρ < a/2 or |z| > 2ρ.
    Bphi *= smooth01((rho - 0.5 * dp.a) / (0.5 * dp.a)) * smooth01(2 - az / Math.max(rho, 1e-9));
  }
  var c1 = rho > 0 ? x1 / rho : 1, s1 = rho > 0 ? y1 / rho : 0;
  var Bx1 = Brho * c1 - Bphi * s1, By1 = Brho * s1 + Bphi * c1;
  var Bx = Bx1 * dp.cxt - Bz * dp.sxt, Bz0 = Bx1 * dp.sxt + Bz * dp.cxt;
  out[0] = Bx * dp.cxp - By1 * dp.sxp;
  out[1] = By1 * dp.cxp + Bx * dp.sxp;
  out[2] = Bz0;
  return out;
}
function discParams(d) {
  var sh = (d.lon - 180) * D2R, tl = d.tilt * D2R;
  return { mui: d.mui, irho: d.irho, a: d.a, b: d.b, D: d.D,
           cxp: Math.cos(sh), sxp: Math.sin(sh), cxt: Math.cos(tl), sxt: Math.sin(tl) };
}

/* ── Solar wind ──────────────────────────────────────────────────────────── */

/**
 * Upstream solar wind at heliocentric distance dAU. `live` (Earth only, from
 * the page): { n cm⁻³, v km/s, Bgsm: [x, y, z] nT } replaces the climatology.
 * Returns plasma parameters, the dynamic pressure (nPa, Shue's convention
 * 1.6726e-6·n·v²) and the fast magnetosonic Mach number.
 */
function solarWind(dAU, live) {
  var d = Math.max(0.05, dAU);
  var n = live && live.n > 0 ? live.n : SW1.n / (d * d);
  var v = live && live.v > 0 ? live.v : SW1.v;
  var Br = SW1.Br / (d * d);
  var Bphi = -SW1.Br * (OMEGA_SUN * AU_KM / SW1.v) / d;       // Parker spiral: field lags the rotation
  var Bmag = live && live.Bgsm ? norm(live.Bgsm) : Math.sqrt(Br * Br + Bphi * Bphi);
  var Tp = SW1.Tp * Math.pow(d, -0.7), Te = SW1.Te * Math.pow(d, -0.5);
  var rho = n * 1e6 * M_P;
  var cs = Math.sqrt((5 / 3) * K_B * (Tp + Te) / M_P) / 1e3;            // km/s
  var vA = Bmag * 1e-9 / Math.sqrt(MU0 * rho) / 1e3;                     // km/s
  var Mms = v / Math.sqrt(cs * cs + vA * vA);
  var pStatic = (n * 1e6 * K_B * (Tp + Te) + Math.pow(Bmag * 1e-9, 2) / (2 * MU0)) * 1e9;   // nPa
  return {
    d: d, n: n, v: v, Dp: 1.6726e-6 * n * v * v, Tp: Tp, Te: Te,
    Br: Br, Bphi: Bphi, Bmag: Bmag, Bgsm: live && live.Bgsm ? live.Bgsm.slice() : null,
    cs: cs, vA: vA, Mms: Mms, pStatic: pStatic, live: !!(live && live.n > 0),
  };
}

/** IMF vector (nT, ecliptic axes) at a planet: Parker spiral, away sector,
 *  or the measured one (GSM: x to the Sun, z = the north magnetic pole
 *  projected ⊥ x, y = z × x). northPole: unit vector of that pole. */
function imfVector(sw, posAU, northPole) {
  if (sw.Bgsm) {
    var gx = unit(scale(posAU, -1));
    var gz = sub(northPole, scale(gx, dot(northPole, gx)));
    gz = norm(gz) > 1e-6 ? unit(gz) : [0, 0, 1];
    var gy = cross(gz, gx);
    return add(add(scale(gx, sw.Bgsm[0]), scale(gy, sw.Bgsm[1])), scale(gz, sw.Bgsm[2]));
  }
  var rh = unit(posAU), ph = unit(cross([0, 0, 1], rh));                // prograde azimuth
  return add(scale(rh, sw.Br), scale(ph, sw.Bphi));
}

/* ── Magnetopause and bow shock ──────────────────────────────────────────── */

var SHIELD_OPT = { h: 0.7, lam: 2e-6, ringScale: 0.42 };   // MFS source offset, regularisation, spacing
var MB_F = 2.44;   // field at the subsolar point / dipole field (Mead & Beard 1964)
var NEWTON_K = 0.88;   // stagnation pressure / ρv² for γ = 5/3 (Spreiter et al. 1966)

/**
 * Magnetopause shape for a body and solar wind. All radii in R, θ from the
 * upstream axis, φ from the frame's +Z through dawn (−Y).
 *   shue98   Earth: r0 = (10.22 + 1.29 tanh(0.184(Bz + 8.14)))·Dp^(−1/6.6),
 *            α = (0.58 − 0.007 Bz)(1 + 0.024 ln Dp)        (Shue et al. 1998)
 *   rutala25 Jupiter: r = 33.5 p^−¼ (2/(1+cosθ))^(0.19 + 1.27p)
 *            + sin²(θ/2)·sin²φ·r₂,₃ p^−¼ with r₂ = 12.9 (dawn), r₃ = 25.8 (dusk)
 *            (Rutala et al. 2025, JGR Space Physics 130, e2025JA033842)
 *   kanani10 Saturn: r0 = 10.3 Dp^−0.20, α = 0.73 + 0.4 Dp  (Kanani et al. 2010)
 *   cf       Chapman-Ferraro pressure balance on the dipole:
 *            (f·B0/r0³)²/2μ0 = K·Dp, f = 2.44, K = 0.88
 */
function magnetopauseModel(key, sw, B0nT, BzGsm) {
  var cfg = BODIES[key].mp, Dp = sw.Dp, m;
  if (cfg.model === 'shue98') {
    var Bz = BzGsm || 0;
    m = { type: 'shue', r0: (10.22 + 1.29 * Math.tanh(0.184 * (Bz + 8.14))) * Math.pow(Dp, -1 / 6.6),
          alpha: (0.58 - 0.007 * Bz) * (1 + 0.024 * Math.log(Dp)) };
  } else if (cfg.model === 'rutala25') {
    var f = Math.pow(Dp, -0.25);
    m = { type: 'rutala', r0: 33.5 * f, alpha: 0.19 + 1.27 * Dp, rDawn: 12.9 * f, rDusk: 25.8 * f };
  } else if (cfg.model === 'kanani10') {
    m = { type: 'shue', r0: 10.3 * Math.pow(Dp, -0.20), alpha: 0.73 + 0.4 * Dp };
  } else {
    var B0 = B0nT * 1e-9;
    m = { type: 'shue', r0: Math.pow(MB_F * MB_F * B0 * B0 / (2 * MU0 * NEWTON_K * Dp * 1e-9), 1 / 6), alpha: cfg.alpha };
  }
  m.model = cfg.model; m.src = cfg.src; m.alphaAssumed = !!cfg.alphaAssumed;
  return m;
}

// Radius of the magnetopause along a direction with cosθ = ct (θ from upstream)
// and azimuth φ (from +Z through dawn); sφ2 = sin²φ, dawn = φ in (0, π].
function mpRadius(mp, ct, sphi2, dawn) {
  var r = mp.r0 * Math.pow(2 / Math.max(1e-9, 1 + ct), mp.alpha);
  if (mp.type === 'rutala') r += (1 - ct) / 2 * sphi2 * (dawn ? mp.rDawn : mp.rDusk);
  return r;
}
function mpRadiusAt(mp, p) {               // p in the magnetopause frame
  var r = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]) || 1e-9;
  var rc = Math.sqrt(p[1] * p[1] + p[2] * p[2]);
  var sphi2 = rc > 0 ? (p[1] * p[1]) / (rc * rc) : 0;
  return mpRadius(mp, p[0] / r, sphi2, p[1] < 0);
}

/**
 * Bow shock: gas-dynamic standoff Δ = 1.1·r0·((γ−1)M² + 2)/((γ+1)(M² − 1))
 * (Spreiter et al. 1966 with the low-Mach form of Farris & Russell 1994), and a
 * conic r = L/(1 + ε cosθ) focused on the planet whose far flanks follow the
 * Mach cone: ε = 1/cos(asin(1/M)).
 */
function bowShock(mp, sw) {
  var M = Math.max(1.3, sw.Mms), g = 5 / 3;
  var X = ((g - 1) * M * M + 2) / ((g + 1) * (M * M - 1));
  var r0 = mp.r0 * (1 + 1.1 * X), eps = M / Math.sqrt(M * M - 1);
  return { r0: r0, eps: eps, L: r0 * (1 + eps), M: M, compression: 1 / X };
}
function bsRadius(bs, ct) { var den = 1 + bs.eps * ct; return den > 1e-6 ? bs.L / den : Infinity; }

/* Profile of an axisymmetric (φ = 0) magnetopause: x(θ), cylindrical radius. */
function mpProfile(mp, th) {
  var ct = Math.cos(th), r = mpRadius(mp, ct, 0, true);
  return { x: r * ct, rc: r * Math.sin(th), r: r };
}
function mpThetaAtX(mp, x) {               // θ where the φ = 0 profile reaches x
  var lo = 0, hi = Math.PI - 1e-6;
  for (var i = 0; i < 60; i++) {
    var mid = (lo + hi) / 2;
    if (mpProfile(mp, mid).x > x) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Lobe field (nT) the tail needs at downstream distance x < 0: magnetic
 *  pressure inside = Newtonian pressure of the flow on the flaring boundary
 *  (K·Dp·sin²ψ, ψ = flaring angle) + static solar wind pressure. */
function lobeField(mp, sw, x) {
  var th = mpThetaAtX(mp, x), dth = 1e-3;
  var a = mpProfile(mp, th - dth), b = mpProfile(mp, th + dth);
  var slope = (b.rc - a.rc) / Math.max(1e-9, a.x - b.x);       // d(rc)/d(−x)
  var s2 = slope * slope / (1 + slope * slope);
  var p = NEWTON_K * sw.Dp * s2 + sw.pStatic;                    // nPa
  return Math.sqrt(2 * MU0 * p * 1e-9) * 1e9;
}

/* ── Cross-tail current sheet ────────────────────────────────────────────────
 * Strips of a y-infinite current sheet (current along +Y_gsm) between x1 < x2,
 * each with lobe amplitude b = μ0K/2 (nT), thickened by ζ = √(z'² + D²) in the
 * vector potential (Tsyganenko's device, so ∇·B = 0 exactly) and hinged:
 * z' = z − z_s(x), z_s = −R_H tanψ tanh(x/R_H): the sheet follows the magnetic
 * equator near the planet and turns parallel to the flow beyond R_H.
 * The interior field of a sheet that is infinite in Y differs from one closing
 * on the magnetopause only by a potential field, which the shielding solve
 * below supplies; this is the whole trick of the modular (Tsyganenko-style)
 * models, done here numerically. */
function TailSheet(cfg, mp, sw, psi, len) {
  var xin = cfg.xin, xend = 1.7 * len, D = cfg.D;
  var N = 16, strips = [], ratio = Math.pow(xend / xin, 1 / N);
  for (var i = 0; i < N; i++) {
    var xa = -xin * Math.pow(ratio, i), xb = -xin * Math.pow(ratio, i + 1);   // xa > xb
    var xm = (xa + xb) / 2;
    var ramp = i === 0 ? 0.5 : 1;
    strips.push({ x1: xb, x2: xa, b: lobeField(mp, sw, xm) * ramp });
  }
  var pc = Math.max(-60 * D2R, Math.min(60 * D2R, psi));
  this.strips = strips; this.D = D; this.RH = cfg.RH; this.tanpsi = Math.tan(pc);
  this.scale = 1;
  this.n = N;
  this.x1 = new Float64Array(N); this.x2 = new Float64Array(N); this.b = new Float64Array(N);
  for (i = 0; i < N; i++) { this.x1[i] = strips[i].x1; this.x2[i] = strips[i].x2; this.b[i] = strips[i].b; }
}
TailSheet.prototype.eval = function (x, y, z, out) {
  var RH = this.RH, th = Math.tanh(x / RH);
  var zs = -RH * this.tanpsi * th, dzs = -this.tanpsi * (1 - th * th);
  var zp = z - zs, D = this.D, zeta = Math.sqrt(zp * zp + D * D), zr = zp / zeta;
  var bx = 0, bz = 0, z2 = zeta * zeta;
  for (var i = 0; i < this.n; i++) {
    var u1 = x - this.x1[i], u2 = x - this.x2[i], b = this.b[i];
    bx += b * (Math.atan(u1 / zeta) - Math.atan(u2 / zeta));
    bz += b * Math.log((u2 * u2 + z2) / (u1 * u1 + z2));
  }
  bx *= zr / Math.PI * this.scale;
  bz *= this.scale / (2 * Math.PI);
  out[0] = bx; out[1] = 0; out[2] = bz + bx * dzs;
  return out;
};

/* ── Magnetopause shielding (method of fundamental solutions) ─────────────────
 * Unknown magnetic "charges" q_j sit just outside the magnetopause; their field
 * Σ q_j (r − s_j)/|r − s_j|³ is curl- and divergence-free inside. We choose q so
 * that the TOTAL normal field vanishes at collocation points on the surface:
 * min ‖A q + b‖² + λ²‖q‖² (A_ij = n_i·(r_i − s_j)/|r_i − s_j|³, b_i = n_i·B_inner).
 * The normal matrix is factorised once per magnetopause shape; each right-hand
 * side (planet, disc, tail) then costs one back-substitution. */
function Shield(mp, Mmp, xEnd) {
  var thMax = mpThetaAtX(mp, -xEnd), NT = 34;
  var cols = [], srcs = [];
  function surf(th, ph) {                       // point + outward normal, MP frame
    var ct = Math.cos(th), st = Math.sin(th), cphi = Math.cos(ph), sphi = Math.sin(ph);
    // φ from +Z through dawn (−Y): direction (ct, −st·sinφ, st·cosφ)
    var dir = [ct, -st * sphi, st * cphi];
    var r = mpRadius(mp, ct, sphi * sphi, sphi > 0);
    return { p: scale(dir, r), r: r };
  }
  function normalAt(th, ph) {
    var e = 1e-4, a = surf(th, ph), t1 = surf(th + e, ph), t2 = surf(th, ph + e);
    var n = cross(sub(t1.p, a.p), sub(t2.p, a.p));
    if (th < 1e-6) n = [1, 0, 0];
    n = unit(n);
    if (dot(n, a.p) < 0) n = scale(n, -1);
    return n;
  }
  for (var i = 0; i <= NT; i++) {
    var th = thMax * Math.pow(i / NT, 0.9);
    var pr = mpProfile(mp, th);
    var nph = i === 0 ? 1 : Math.max(8, Math.min(30, Math.round(2 * Math.PI * pr.rc / (SHIELD_OPT.ringScale * mp.r0))));
    for (var k = 0; k < nph; k++) {
      var ph = (k + (i % 2) * 0.5) / nph * 2 * Math.PI;
      var s = surf(th, ph), n = normalAt(th, ph);
      cols.push({ p: mulMV(Mmp, s.p), n: mulMV(Mmp, n) });
      if (i % 2 === 0 && (k % 2 === 0 || nph <= 10)) {
        var h = SHIELD_OPT.h * Math.max(mp.r0, pr.rc) + 0.05 * s.r;
        srcs.push(mulMV(Mmp, add(s.p, scale(n, h))));
      }
    }
  }
  var M = cols.length, N = srcs.length;
  var A = new Float64Array(M * N);
  for (i = 0; i < M; i++) {
    var c = cols[i];
    for (var j = 0; j < N; j++) {
      var s2 = srcs[j], dx = c.p[0] - s2[0], dy = c.p[1] - s2[1], dz = c.p[2] - s2[2];
      var r2 = dx * dx + dy * dy + dz * dz, ir3 = 1 / (r2 * Math.sqrt(r2));
      A[i * N + j] = (c.n[0] * dx + c.n[1] * dy + c.n[2] * dz) * ir3;
    }
  }
  // Normal equations, row-scaled so the far tail (weak fields) is not ignored:
  // each collocation row is weighted by r0/|r|, a relative-error criterion.
  var w = new Float64Array(M);
  for (i = 0; i < M; i++) w[i] = Math.pow(mp.r0 / Math.max(mp.r0, norm(cols[i].p)), 1.5);
  var G = new Float64Array(N * N), tr = 0;
  for (var a2 = 0; a2 < N; a2++) {
    for (var b2 = a2; b2 < N; b2++) {
      var sum = 0;
      for (i = 0; i < M; i++) sum += w[i] * w[i] * A[i * N + a2] * A[i * N + b2];
      G[a2 * N + b2] = G[b2 * N + a2] = sum;
    }
    tr += G[a2 * N + a2];
  }
  var lam = SHIELD_OPT.lam * tr / N;
  for (a2 = 0; a2 < N; a2++) G[a2 * N + a2] += lam;
  // Cholesky (lower, in place)
  for (j = 0; j < N; j++) {
    var d = G[j * N + j];
    for (k = 0; k < j; k++) d -= G[j * N + k] * G[j * N + k];
    d = Math.sqrt(Math.max(d, 1e-300));
    G[j * N + j] = d;
    for (i = j + 1; i < N; i++) {
      var v = G[i * N + j];
      for (k = 0; k < j; k++) v -= G[i * N + k] * G[j * N + k];
      G[i * N + j] = v / d;
    }
  }
  this.cols = cols; this.M = M; this.N = N; this.A = A; this.L = G; this.w = w;
  this.sx = new Float64Array(N); this.sy = new Float64Array(N); this.sz = new Float64Array(N);
  for (j = 0; j < N; j++) { this.sx[j] = srcs[j][0]; this.sy[j] = srcs[j][1]; this.sz[j] = srcs[j][2]; }
  this.q = new Float64Array(N);
  this.thMax = thMax;
}
/** Solve for charges cancelling the normal field `bn` (Float64Array(M), nT). */
Shield.prototype.solve = function (bn) {
  var N = this.N, M = this.M, A = this.A, L = this.L, w = this.w, rhs = new Float64Array(N);
  for (var j = 0; j < N; j++) {
    var s = 0;
    for (var i = 0; i < M; i++) s -= w[i] * w[i] * A[i * N + j] * bn[i];
    rhs[j] = s;
  }
  for (j = 0; j < N; j++) {                       // L y = rhs
    var v = rhs[j];
    for (var k = 0; k < j; k++) v -= L[j * N + k] * rhs[k];
    rhs[j] = v / L[j * N + j];
  }
  for (j = N - 1; j >= 0; j--) {                  // Lᵀ q = y
    v = rhs[j];
    for (k = j + 1; k < N; k++) v -= L[k * N + j] * rhs[k];
    rhs[j] = v / L[j * N + j];
  }
  return rhs;
};
Shield.prototype.eval = function (q, x, y, z, out) {
  var bx = 0, by = 0, bz = 0, sx = this.sx, sy = this.sy, sz = this.sz;
  for (var j = 0, N = this.N; j < N; j++) {
    var dx = x - sx[j], dy = y - sy[j], dz = z - sz[j];
    var r2 = dx * dx + dy * dy + dz * dz, f = q[j] / (r2 * Math.sqrt(r2));
    bx += f * dx; by += f * dy; bz += f * dz;
  }
  out[0] = bx; out[1] = by; out[2] = bz;
  return out;
};
/** Relative normal-field residual |B·n|/|B| on the collocation set (diagnostic). */
Shield.prototype.residual = function (fieldFn) {
  var tmp = [0, 0, 0], num = 0, den = 0, worst = 0;
  for (var i = 0; i < this.M; i++) {
    var c = this.cols[i];
    fieldFn(c.p, tmp);
    var bn = Math.abs(dot(tmp, c.n)), b = norm(tmp) || 1e-9;
    num += bn; den += b;
    if (bn / b > worst) worst = bn / b;
  }
  return { mean: num / den, worst: worst };
};

/* ── Dayside reconnection and the open-flux budget ───────────────────────────
 * Where the solar wind's field meets the planet's nearly head-on at the
 * magnetopause the two reconnect, and planetary field lines open into the
 * solar wind (Dungey 1961). The local model follows Masters (2014, Uranus;
 * 2015, Neptune):
 *   sheath side  total pressure K·Dp·cos²ψ + p_static (hydrodynamic); the IMF
 *                draped along the boundary and compressed by the shock ratio; a
 *                plasma depletion layer takes 85% off the sheath β at fixed
 *                total pressure
 *   planet side  field direction from this model just inside the boundary,
 *                strength from pressure balance (no plasma there, β = 0)
 *   onset        suppressed by diamagnetic drift when Δβ > 2 tan(θ/2) (Swisdak
 *                et al. 2010, layer of one ion inertial length), or when the
 *                sheath flow along the outflow outruns it (Cassak & Otto 2011)
 *   rate         E = 0.1 · (2B₁B₂/(B₁+B₂)) · v_out, v_out² = B₁(B₁+B₂)/(μ0ρ₁)
 *                (Cassak & Shay 2007; the planet side carries no mass)
 *   sites        closed field only, between the cusps: IMF meeting the lobes
 *                poleward of them swaps open lines rather than opening new ones
 *   X-line       from the strongest site, followed along the local M direction
 *                (perpendicular to the reconnecting component) while allowed;
 *                Φ_D = f·∫E ds along it is the rate at which flux opens, f the
 *                one factor fixed at Earth (RECON_FILL below)
 * The open flux obeys dΦ/dt = Φ_D − Φ/τ_N (expanding/contracting polar cap,
 * Cowley & Lockwood 1992), stepped by the page between solutions. It occupies
 * the outer tail lobes (buildModel decides which traced lines are open), and
 * the IMF leak through the boundary (interconnection) scales with the rate. At
 * Uranus the tumbling dipole swings the shear at the nose through 180° each
 * day, and the magnetosphere opens and closes with it (Cao & Paty 2017). */
var PDL_BETA_FACTOR = 0.15;    // plasma depletion layer: β × 0.15 (Masters 2014, 2015)
var RECON_RATE = 0.1;          // dimensionless fast-reconnection rate
var EPS_MAX = 0.12;            // interconnection field at the strongest driving, as a fraction of the IMF
// How much of the dayside X-line reconnects at the local rate, on average.
// Fixed once at Earth, the one planet whose global dayside rate is measured
// (from the polar cap's expansion): due-south 5 nT IMF at 430 km/s and 5 cm⁻³
// opens 53.6 kV (Milan et al. 2012, Φ_D = 3.3·10⁵ v^4/3 B sin^9/2(θ/2)). The
// same number is used at every planet; see tests/magnetosphere.test.js.
var RECON_FILL = 0.208;

// Magnetopause point and outward normal in the MP frame (θ from upstream, φ from +Z through dawn)
function mpSurf(mp, th, ph) {
  function at(t, f) {
    var ct = Math.cos(t), st = Math.sin(t), sf = Math.sin(f), cf = Math.cos(f);
    var r = mpRadius(mp, ct, sf * sf, sf > 0);
    return [r * ct, -r * st * sf, r * st * cf];
  }
  var p = at(th, ph), e = 1e-4, n;
  if (th < 1e-5) n = [1, 0, 0];
  else {
    var a = at(th + e, ph), b = at(th, ph + e);
    n = unit(cross(sub(a, p), sub(b, p)));
    if (dot(n, p) < 0) n = scale(n, -1);
  }
  return { p: p, n: n };
}
function mpAngles(pm) {                       // MP-frame point → (θ, φ)
  var r = norm(pm) || 1e-9, d = scale(pm, 1 / r);
  return { th: Math.acos(Math.max(-1, Math.min(1, d[0]))), ph: Math.atan2(-d[1], d[2]) };
}

function reconLocal(c, pm, nm) {
  var pe = mulMV(c.Mm, pm), ne = mulMV(c.Mm, nm);
  var cpsi = Math.max(0, nm[0]);
  var Ptot = (NEWTON_K * c.sw.Dp * cpsi * cpsi + c.sw.pStatic) * 1e-9;               // Pa
  var B = c.Bimf, bn = dot(B, ne), bt = sub(B, scale(ne, bn)), btm = norm(bt);
  if (btm < 1e-9) return null;
  var Bc = c.compression * btm * 1e-9, PB = Bc * Bc / (2 * MU0);
  var beta = Math.max(0, Ptot - PB) / PB * PDL_BETA_FACTOR;
  var Bsh = Math.sqrt(2 * MU0 * Ptot / (1 + beta)), bsh = scale(bt, 1 / btm);
  var Bm = c.field(pe[0] - c.dIn * ne[0], pe[1] - c.dIn * ne[1], pe[2] - c.dIn * ne[2], [0, 0, 0]);
  var bm = sub(Bm, scale(ne, dot(Bm, ne))), bmm = norm(bm);
  if (bmm < 1e-9) return null;
  var bmh = scale(bm, 1 / bmm), Bmsp = Math.sqrt(2 * MU0 * Ptot);
  var th = Math.acos(Math.max(-1, Math.min(1, dot(bsh, bmh))));
  var Lv = sub(bsh, bmh), Ln = norm(Lv), L = Ln > 1e-9 ? scale(Lv, 1 / Ln) : null;
  var s2 = Math.sin(th / 2), B1 = Bsh * s2, B2 = Bmsp * s2;
  var vout = B1 > 0 ? Math.sqrt(B1 * (B1 + B2) / (MU0 * c.rho1)) : 0;
  // sheath flow runs away from the nose along the surface at ~v_sw·sinψ
  var down = scale(c.X, -1), tf = sub(down, scale(ne, dot(down, ne))), tfm = norm(tf);
  var vflow = c.sw.v * 1e3 * Math.sqrt(Math.max(0, 1 - cpsi * cpsi));
  var vL = L && tfm > 1e-9 ? Math.abs(dot(tf, L)) / tfm * vflow : 0;
  var dia = beta > 2 * Math.tan(th / 2);
  // only IMF meeting CLOSED field opens new flux: the site must lie between the
  // cusps (lobe reconnection poleward of them only swaps open lines)
  var lat = Math.asin(Math.max(-1, Math.min(1, dot(pe, c.uN) / (norm(pe) || 1))));
  var closed = lat < c.cuspN && lat > c.cuspS;
  var ok = !!L && !dia && vL < vout && closed;
  return {
    pe: pe, ne: ne, shear: th, beta: beta, permitted: ok, diamagnetic: dia, flow: !!L && vL >= vout, closed: closed,
    L: L, M: L ? unit(cross(ne, L)) : null, Bsh: Bsh, Bmsp: Bmsp,
    E: ok ? RECON_RATE * (2 * B1 * B2 / (B1 + B2)) * vout : 0,
  };
}

/* Cusps: where the field just inside the boundary is weakest on the noon
 * magnetic meridian, north and south of the closed dayside. Returned as
 * magnetic latitudes seen from the planet. */
function findCusps(c) {
  var uN = c.uN, X = c.X, e = sub(X, scale(uN, dot(X, uN)));
  if (norm(e) < 0.05) e = cross(uN, c.Zg);                      // pole facing the wind
  e = unit(e);
  var out = { N: 80 * D2R, S: -80 * D2R }, o = [0, 0, 0];
  for (var hs = 1; hs >= -1; hs -= 2) {
    var bestB = Infinity, bestLat = hs * 80 * D2R;
    for (var k = 4; k <= 88; k++) {
      var lat = hs * k * D2R, d = add(scale(e, Math.cos(lat)), scale(uN, Math.sin(lat)));
      if (dot(d, X) < -0.35) break;                              // past the terminator
      var dm = mulMtV(c.Mm, d), r = mpRadiusAt(c.mp, dm);
      var pin = scale(d, r - c.dIn), b = norm(c.field(pin[0], pin[1], pin[2], o));
      if (b < bestB) { bestB = b; bestLat = lat; }
    }
    if (hs > 0) out.N = bestLat; else out.S = bestLat;
  }
  return out;
}

/** Dayside reconnection for a closed field `field`: rate Φ_D (V) and where. */
function daysideReconnection(c) {
  var cu = findCusps(c);
  c.cuspN = cu.N; c.cuspS = cu.S;
  var mp = c.mp, NT = 14, NP = 28, best = null, area = 0, okArea = 0, nose = null;
  for (var i = 0; i <= NT; i++) {
    var th = (i / NT) * 80 * D2R, w = i ? Math.sin(th) : 0.02;
    for (var j = 0; j < (i ? NP : 1); j++) {
      var ph = j / NP * 2 * Math.PI, s = mpSurf(mp, th, ph), lc = reconLocal(c, s.p, s.n);
      if (!lc) continue;
      if (!i) nose = lc;
      area += w; if (lc.permitted) okArea += w;
      if (lc.permitted && (!best || lc.E > best.E)) best = { E: lc.E, pm: s.p, lc: lc };
    }
  }
  var out = { phiD: 0, Emax: 0, xlineR: 0, frac: area ? okArea / area : 0, cuspN: cu.N * R2D, cuspS: cu.S * R2D,
              shearNose: nose ? nose.shear * R2D : null, betaNose: nose ? nose.beta : null };
  out.needDeg = nose ? 2 * Math.atan(nose.beta / 2) * R2D : null;          // shear needed for onset at the nose
  if (!best) return out;
  out.Emax = best.E; out.shearMax = best.lc.shear * R2D;
  // follow the X-line both ways from the strongest site
  var ds = 0.04 * mp.r0, total = 0, len = 0;
  for (var dir = -1; dir <= 1; dir += 2) {
    var pm = best.pm.slice(), lc2 = best.lc;
    for (var k = 0; k < 80; k++) {
      var Mv = mulMtV(c.Mm, lc2.M);                 // step along the X-line, in the MP frame
      var a = mpAngles(add(pm, scale(Mv, dir * ds)));
      if (a.th > 85 * D2R) break;
      var s3 = mpSurf(mp, a.th, a.ph), nx = reconLocal(c, s3.p, s3.n);
      if (!nx || !nx.permitted) break;
      if (dot(nx.M, lc2.M) < 0) nx.M = scale(nx.M, -1);   // keep walking the same way
      total += 0.5 * (lc2.E + nx.E) * ds * c.Rm; len += ds;
      pm = s3.p; lc2 = nx;
    }
  }
  out.phiRaw = total; out.phiD = RECON_FILL * total; out.xlineR = len;
  out.site = mulMV(c.Mm, best.pm);
  return out;
}

/* Flux through the tail cut x = xcut (MP frame) for a field B₀ + s·B₁, on a
 * polar grid over the magnetopause cross-section. */
function tailCut(mp, Mm, xcut, f0, f1, X, Rm) {
  var NR = 14, NA = 32, th = mpThetaAtX(mp, xcut), rc0 = mpProfile(mp, th).rc;
  var bx0 = [], bx1 = [], dA = [], pw = [], phs = [], o = [0, 0, 0];
  for (var a = 0; a < NA; a++) {
    var ph = (a + 0.5) / NA * 2 * Math.PI, sf = Math.sin(ph), cf = Math.cos(ph);
    // edge of the section along this azimuth (Rutala's dawn/dusk asymmetry included)
    var lo = 0, hi = 3 * rc0;
    for (var it = 0; it < 30; it++) {
      var mid = (lo + hi) / 2, pm = [xcut, -mid * sf, mid * cf];
      if (norm(pm) < mpRadiusAt(mp, pm)) lo = mid; else hi = mid;
    }
    var rEdge = lo, dr = rEdge / NR, dph = 2 * Math.PI / NA;
    for (var r = 0; r < NR; r++) {
      var rr = (r + 0.5) * dr, pt = mulMV(Mm, [xcut, -rr * sf, rr * cf]);
      bx0.push(dot(f0(pt, o), X)); bx1.push(dot(f1(pt, o), X));
      dA.push(rr * dr * dph); pw.push(pt); phs.push(ph);
    }
  }
  var k = 0.5 * 1e-9 * Rm * Rm;
  function phi(s) {
    var sum = 0;
    for (var i = 0; i < dA.length; i++) sum += Math.abs(bx0[i] + s * bx1[i]) * dA[i];
    return sum * k;
  }
  return {
    phi: phi,
    /* Per lobe (sign of Bx at strength s): the cells sorted from the sheet
       outward, the height |z| beyond which the outermost Φ_open of flux lies,
       and those open cells (world position, flux) for seeding. */
    lobes: function (s, sheetZ, phiOpen) {
      var out = { pos: { cells: [], zOpen: Infinity, total: 0 }, neg: { cells: [], zOpen: Infinity, total: 0 } };
      for (var i = 0; i < dA.length; i++) {
        var b = bx0[i] + s * bx1[i], f = Math.abs(b) * dA[i] * k * 2, lb = b >= 0 ? out.pos : out.neg;
        lb.cells.push({ p: pw[i], z: Math.abs(sheetZ(pw[i])), f: f, ph: phs[i] });
        lb.total += f;
      }
      [out.pos, out.neg].forEach(function (lb) {
        lb.cells.sort(function (a, b) { return b.z - a.z; });
        var acc = 0, open = [];
        for (var j = 0; j < lb.cells.length && acc < phiOpen; j++) { acc += lb.cells[j].f; open.push(lb.cells[j]); }
        lb.zOpen = open.length ? open[open.length - 1].z : Infinity;
        if (acc >= lb.total * 0.999) lb.zOpen = 0;
        lb.open = open; lb.openFlux = acc;
      });
      return out;
    },
  };
}

/** One step of the open-flux budget dΦ/dt = Φ_D − Φ/τ, exact for constant Φ_D. */
function openFluxStep(phi, phiD, tauS, dtS) {
  var eq = phiD * tauS;
  if (!(phi >= 0)) return eq;
  return eq + (phi - eq) * Math.exp(-Math.max(0, dtS) / tauS);
}

/* ── The assembled field ────────────────────────────────────────────────────
 * buildModel(P) returns { B(x, y, z, out), domain(x, y, z), ... } for one body
 * at one instant. P:
 *   key        'earth', 'jupiter', ... or 'ganymede'
 *   jdTT       Julian date (TT)
 *   posAU      heliocentric ecliptic position of the planet (AU)
 *   velKms     its heliocentric velocity (km/s), for the aberration of the wind
 *   live       optional measured solar wind (Earth)
 *   moonPos    { id: [x, y, z] } planet-centred positions (AU) of nearby moons
 *   parent     Ganymede only: { posR: Ganymede rel. to Jupiter in Jupiter radii,
 *              jdTT }. Jupiter's own field there is Ganymede's ambient field
 * Everything is planet-centred, ecliptic axes, lengths in R.
 */
var _shieldCache = {};

function buildModel(P) {
  var key = P.key, body = BODIES[key];
  var jd = P.jdTT;
  var o = orientation(key, jd);
  if (P.Wdeg != null) { o.M = bodyFrame(key, jd, P.Wdeg); o.W = P.Wdeg * D2R; }   // display spin (page)
  var M = o.M, Mt = transpose(M);
  var im = internalModel(key, jd);
  var mAxis = mulMV(M, im.axis), spin = col(M, 2);
  var uN = dot(mAxis, spin) >= 0 ? mAxis.slice() : scale(mAxis, -1);   // magnetic pole on the spin-north side
  var model = {
    key: key, body: body, jdTT: jd, M: M, im: im, mAxis: mAxis, spin: spin, uN: uN, W: o.W,
    B0: im.B0, tiltDeg: Math.acos(Math.min(1, Math.abs(dot(mAxis, spin)))) * R2D,
  };
  var sh = im.kind === 'sh' ? im.sh : null;
  // degree cut-off by distance: drop terms below 1e-5 of the dipole
  var nmaxAt = sh ? function (r) {
    if (r < 2.6) return sh.N;
    var n = Math.floor(1 + 5 / Math.log10(r));
    return Math.max(2, Math.min(sh.N, n));
  } : null;

  var disc = body.disc ? discParams(body.disc) : null;
  var tb = [0, 0, 0], pb = [0, 0, 0];
  // Internal (+ disc) field, ecliptic axes
  function Bint(x, y, z, out) {
    pb[0] = Mt[0] * x + Mt[1] * y + Mt[2] * z;
    pb[1] = Mt[3] * x + Mt[4] * y + Mt[5] * z;
    pb[2] = Mt[6] * x + Mt[7] * y + Mt[8] * z;
    var bx, by, bz;
    if (sh) {
      var r = Math.sqrt(pb[0] * pb[0] + pb[1] * pb[1] + pb[2] * pb[2]);
      sh.eval(pb[0], pb[1], pb[2], nmaxAt(r), tb);
      bx = tb[0]; by = tb[1]; bz = tb[2];
    } else {                                     // Mercury: offset axial dipole
      var dx = pb[0], dy = pb[1], dz = pb[2] - im.zoff;
      var r2 = dx * dx + dy * dy + dz * dz, ir = 1 / Math.sqrt(r2), ir3 = ir * ir * ir;
      var mz = im.g10, mdr = mz * dz * ir;        // m = (0, 0, g10)
      bx = ir3 * 3 * mdr * dx * ir; by = ir3 * 3 * mdr * dy * ir; bz = ir3 * (3 * mdr * dz * ir - mz);
    }
    if (disc) {
      discField(disc, pb, tb);
      bx += tb[0]; by += tb[1]; bz += tb[2];
    }
    out[0] = M[0] * bx + M[1] * by + M[2] * bz;
    out[1] = M[3] * bx + M[4] * by + M[5] * bz;
    out[2] = M[6] * bx + M[7] * by + M[8] * bz;
    return out;
  }
  model.Bint = Bint;

  /* Ganymede: a magnetosphere inside Jupiter's. Its ambient field is Jupiter's
   * own (JRM33 + Con2020) at Ganymede's position, treated as uniform over the
   * moon (vacuum superposition, as in Kivelson et al. 1998). */
  if (body.embedded) {
    var par = buildModel({ key: body.embedded, jdTT: P.parent.jdTT || jd, Wdeg: P.parent.Wdeg, posAU: [5.2, 0, 0], velKms: [0, 0, 0], internalOnly: true });
    var amb = par.Bint(P.parent.posR[0], P.parent.posR[1], P.parent.posR[2], [0, 0, 0]);
    // Ganymede's frame: pole from the IAU, x toward Jupiter (tidally locked)
    var toJ = unit(scale(P.parent.posR, -1)), pole = col(M, 2);
    var gx = unit(sub(toJ, scale(pole, dot(toJ, pole)))), gy = cross(pole, gx);
    M = model.M = matCols(gx, gy, pole); Mt = transpose(M);
    model.mAxis = mulMV(M, im.axis); model.spin = pole;
    model.uN = dot(model.mAxis, pole) >= 0 ? model.mAxis.slice() : scale(model.mAxis, -1);
    model.amb = amb; model.ambMag = norm(amb);
    model.rOut = 4.5;
    model.B = function (x, y, z, out) {
      Bint(x, y, z, out);
      out[0] += amb[0]; out[1] += amb[1]; out[2] += amb[2];
      return out;
    };
    model.domain = function (x, y, z) { return x * x + y * y + z * z > model.rOut * model.rOut ? 3 : 0; };
    model.sun = unit(scale(P.parent.posAU || [1, 0, 0], -1));
    // corotation flow at Ganymede (Jupiter's plasma overtakes the moon): along the orbit
    var flow = unit(cross(par.spin, P.parent.posR));
    model.flow = flow;
    model.e1 = unit(sub(flow, scale(model.uN, dot(flow, model.uN))));   // MLT reference: upstream (wake side = π)
    model.e1 = scale(model.e1, -1);
    model.e2 = cross(model.uN, model.e1);
    return model;
  }
  if (P.internalOnly) { model.B = Bint; return model; }

  // Solar wind, aberrated by the planet's orbital motion
  var sw = solarWind(norm(P.posAU), P.live);
  var rh = unit(P.posAU), vel = P.velKms || [0, 0, 0];
  var u = sub(scale(rh, sw.v), vel);
  var X = unit(scale(u, -1));                    // upstream direction
  model.sw = sw; model.X = X; model.sun = scale(rh, -1);
  model.aberrDeg = Math.acos(Math.min(1, dot(X, model.sun))) * R2D;

  // GSM-like frame: Z = projection of the magnetic north pole (−moment) ⊥ flow
  var negm = scale(mAxis, -1);
  var Zg = sub(negm, scale(X, dot(negm, X)));
  if (norm(Zg) < 1e-3) Zg = sub(spin, scale(X, dot(spin, X)));
  Zg = unit(Zg);
  var Yg = cross(Zg, X), Mg = matCols(X, Yg, Zg), Mgt = transpose(Mg);
  var psi = Math.asin(Math.max(-1, Math.min(1, dot(negm, X))));
  model.Mg = Mg; model.psi = psi; model.Zg = Zg; model.Yg = Yg;

  // Magnetopause frame: Jupiter's and Saturn's shape fits use the spin axis
  var Zm = Zg;
  if (key === 'jupiter' || key === 'saturn') {
    Zm = sub(spin, scale(X, dot(spin, X)));
    Zm = norm(Zm) > 1e-3 ? unit(Zm) : Zg;
  }
  var Ym = cross(Zm, X), Mm = matCols(X, Ym, Zm), Mmt = transpose(Mm);
  model.Mm = Mm;

  var Bimf = imfVector(sw, P.posAU, negm);
  model.Bimf = Bimf;
  var mp = P.mpFixed || magnetopauseModel(key, sw, im.B0, dot(Bimf, Zg));
  var bs = bowShock(mp, sw);
  var len = body.tail.len;
  if (mp.type === 'rutala') len = Math.min(len, 2.3 * mp.r0);    // the fit is constrained to ~150 R downtail
  model.mp = mp; model.bs = bs; model.len = len;

  var tail = new TailSheet(body.tail, mp, sw, psi, len);
  model.tail = tail;

  // Shielding: geometry cached per shape; the shape lives in the MP frame
  var sig = [key, mp.r0.toFixed(2), mp.alpha.toFixed(3), SHIELD_OPT.h, SHIELD_OPT.lam, SHIELD_OPT.ringScale].join(':');
  var shield = _shieldCache[sig];
  if (!shield) { shield = new Shield(mp, IDENT, 1.55 * len); _shieldCache = {}; _shieldCache[sig] = shield; }
  model.shield = shield;

  var gb = [0, 0, 0];
  function Btail(x, y, z, out) {                // ecliptic → GSM → sheet → ecliptic
    var gx2 = Mgt[0] * x + Mgt[1] * y + Mgt[2] * z;
    var gy2 = Mgt[3] * x + Mgt[4] * y + Mgt[5] * z;
    var gz2 = Mgt[6] * x + Mgt[7] * y + Mgt[8] * z;
    tail.eval(gx2, gy2, gz2, gb);
    out[0] = Mg[0] * gb[0] + Mg[1] * gb[1] + Mg[2] * gb[2];
    out[1] = Mg[3] * gb[0] + Mg[4] * gb[1] + Mg[5] * gb[2];
    out[2] = Mg[6] * gb[0] + Mg[7] * gb[1] + Mg[8] * gb[2];
    return out;
  }
  // Right-hand sides: normal field of each source family at the collocation points
  var Mcol = shield.M, bInt = new Float64Array(Mcol), bTail = new Float64Array(Mcol), tmp = [0, 0, 0];
  for (var i = 0; i < Mcol; i++) {
    var c = shield.cols[i], pe = mulMV(Mm, c.p), ne = mulMV(Mm, c.n);
    Bint(pe[0], pe[1], pe[2], tmp); bInt[i] = dot(tmp, ne);
    Btail(pe[0], pe[1], pe[2], tmp); bTail[i] = dot(tmp, ne);
  }
  var qInt = shield.solve(bInt), qTail = shield.solve(bTail);
  var sb = [0, 0, 0];
  function Bshield(q, x, y, z, out) {
    var mx = Mmt[0] * x + Mmt[1] * y + Mmt[2] * z;
    var my = Mmt[3] * x + Mmt[4] * y + Mmt[5] * z;
    var mz = Mmt[6] * x + Mmt[7] * y + Mmt[8] * z;
    shield.eval(q, mx, my, mz, sb);
    out[0] = Mm[0] * sb[0] + Mm[1] * sb[1] + Mm[2] * sb[2];
    out[1] = Mm[3] * sb[0] + Mm[4] * sb[1] + Mm[5] * sb[2];
    out[2] = Mm[6] * sb[0] + Mm[7] * sb[1] + Mm[8] * sb[2];
    return out;
  }

  // Tail strength from stress balance: scale the sheet so the lobe field at
  // x = −xc equals what the solar wind pressure on the flaring boundary holds.
  var xc = -Math.min(0.45 * len, 2.5 * mp.r0, Math.max(1.2 * body.tail.xin, 1.6 * mp.r0));
  var rcT = mpProfile(mp, mpThetaAtX(mp, xc)).rc;
  var target = lobeField(mp, sw, xc), sAcc = 0, nAcc = 0;
  for (var hs = -1; hs <= 1; hs += 2) {
    var zs = -tail.RH * tail.tanpsi * Math.tanh(xc / tail.RH);
    var pg = mulMV(Mg, [xc, 0, zs + hs * 0.5 * rcT]);
    var b0 = Bint(pg[0], pg[1], pg[2], [0, 0, 0]);
    b0 = add(b0, Bshield(qInt, pg[0], pg[1], pg[2], [0, 0, 0]));
    var b1 = add(Btail(pg[0], pg[1], pg[2], [0, 0, 0]), Bshield(qTail, pg[0], pg[1], pg[2], [0, 0, 0]));
    var A2 = dot(b1, b1), B2 = dot(b0, b1), C2 = dot(b0, b0) - target * target;
    var disc2 = B2 * B2 - A2 * C2;
    if (A2 > 0 && disc2 >= 0) { sAcc += (-B2 + Math.sqrt(disc2)) / A2; nAcc++; }
  }
  var sTail = nAcc ? Math.max(0.2, Math.min(5, sAcc / nAcc)) : 1;
  tail.scale = sTail;
  var q = new Float64Array(shield.N);
  for (i = 0; i < shield.N; i++) q[i] = qInt[i] + sTail * qTail[i];

  // Reconnection at the dayside boundary, read off the closed field
  var t3 = [0, 0, 0];
  function Bclosed(x, y, z, out) {
    Bint(x, y, z, out);
    Btail(x, y, z, t3); out[0] += t3[0]; out[1] += t3[1]; out[2] += t3[2];
    Bshield(q, x, y, z, t3); out[0] += t3[0]; out[1] += t3[1]; out[2] += t3[2];
    return out;
  }
  var Rm = body.Rkm * 1e3;
  var rec = daysideReconnection({ mp: mp, sw: sw, Bimf: Bimf, X: X, Mm: Mm, field: Bclosed, uN: uN, Zg: Zg,
    compression: bs.compression, rho1: bs.compression * sw.n * 1e6 * M_P, dIn: 0.03 * mp.r0, Rm: Rm });
  if (P.reconOnly) { model.recon = rec; return model; }
  // The most this solar wind could open: the same IMF strength turned
  // antiparallel to the closed field at the nose
  var nose = mpSurf(mp, 0, 0), bNose = Bclosed.apply(null, mulMV(Mm, scale(nose.p, 1 - 0.03 * mp.r0 / norm(nose.p))).concat([[0, 0, 0]]));
  var nN = mulMV(Mm, nose.n), bT = sub(bNose, scale(nN, dot(bNose, nN)));
  var recMax = daysideReconnection({ mp: mp, sw: sw, Bimf: scale(unit(bT), -norm(Bimf)), X: X, Mm: Mm, field: Bclosed, uN: uN, Zg: Zg,
    compression: bs.compression, rho1: bs.compression * sw.n * 1e6 * M_P, dIn: 0.03 * mp.r0, Rm: Rm });
  rec.phiMax = Math.max(recMax.phiD, rec.phiD);
  // Open flux: the page's running budget, or the balance for the present rate.
  var tauN = body.recon.tauH * 3600;
  var phiOpen = P.openFlux != null && isFinite(P.openFlux) && P.openFlux >= 0 ? P.openFlux : rec.phiD * tauN;
  // Open flux lives in the outer tail lobes. The tail keeps the strength that
  // pressure balance gives it (Voyager 2 found Uranus's lobe field matching
  // that, Voigt et al. 1987), but not all of its flux need be open: near the
  // current sheet the stretched lines are closed plasma sheet. On the cut
  // through the tail at x = −len, the open flux of each lobe is the part
  // farthest from the sheet, as much of it as the budget holds. A field line
  // that reaches the cut there is open; one that reaches it nearer the sheet
  // closes farther down the tail than the model follows.
  var xcut = -0.995 * len;
  tail.scale = 1;
  var cut = tailCut(mp, Mm, xcut, function (pw, o) {
    Bint(pw[0], pw[1], pw[2], o); Bshield(qInt, pw[0], pw[1], pw[2], t3);
    o[0] += t3[0]; o[1] += t3[1]; o[2] += t3[2]; return o;
  }, function (pw, o) {
    Btail(pw[0], pw[1], pw[2], o); Bshield(qTail, pw[0], pw[1], pw[2], t3);
    o[0] += t3[0]; o[1] += t3[1]; o[2] += t3[2]; return o;
  }, X, Rm);
  tail.scale = sTail;
  var zsCut = -tail.RH * tail.tanpsi * Math.tanh(xcut / tail.RH);
  function sheetZ(pw) { return dot(pw, Zg) - zsCut; }          // height above the sheet at the cut
  var phiLobe = cut.phi(sTail);
  phiOpen = Math.min(phiOpen, phiLobe);
  var lobes = cut.lobes(sTail, sheetZ, phiOpen);
  var eps = rec.phiMax > 0 ? EPS_MAX * Math.min(1, rec.phiD / rec.phiMax) : 0;
  model.q = q; model.lobeTarget = target; model.lobeX = xc; model.tailScale = sTail;
  model.recon = rec; model.openFlux = phiOpen; model.phiLobe = phiLobe; model.fOpen = phiOpen / phiLobe;
  model.tauN = tauN; model.eps = eps; model.lobes = lobes; model.xcut = xcut;
  // open flux the present solar wind could hold: its strongest rate kept up for τ
  model.phiSat = Math.max(rec.phiMax, 1e-9) * tauN;
  // Is a line that left the tail (at the cut, or through the boundary behind
  // the planet) open? Outer lobe: yes; plasma sheet: no. Upstream of the cut
  // the open/closed height scales with the tail's radius.
  var rcCut = mpProfile(mp, mpThetaAtX(mp, xcut)).rc;
  model.tailOpen = function (p) {
    var gx = dot(p, X), bx = dot(model.B(p[0], p[1], p[2], [0, 0, 0]), X), lb = bx >= 0 ? lobes.pos : lobes.neg;
    if (!isFinite(lb.zOpen)) return false;
    var k = gx <= xcut ? 1 : mpProfile(mp, mpThetaAtX(mp, gx)).rc / rcCut;
    var zs = -tail.RH * tail.tanpsi * Math.tanh(gx / tail.RH);
    return Math.abs(dot(p, Zg) - zs) >= lb.zOpen * k;
  };

  var pen = scale(Bimf, eps), t2 = [0, 0, 0];
  model.B = function (x, y, z, out) {
    Bint(x, y, z, out);
    Btail(x, y, z, t2); out[0] += t2[0]; out[1] += t2[1]; out[2] += t2[2];
    Bshield(q, x, y, z, t2); out[0] += t2[0]; out[1] += t2[1]; out[2] += t2[2];
    out[0] += pen[0]; out[1] += pen[1]; out[2] += pen[2];
    return out;
  };
  var mpp = [0, 0, 0];
  model.domain = function (x, y, z) {
    var gx3 = Mgt[0] * x + Mgt[1] * y + Mgt[2] * z;
    if (gx3 < -len) return 2;
    mpp[0] = Mmt[0] * x + Mmt[1] * y + Mmt[2] * z;
    mpp[1] = Mmt[3] * x + Mmt[4] * y + Mmt[5] * z;
    mpp[2] = Mmt[6] * x + Mmt[7] * y + Mmt[8] * z;
    var r = Math.sqrt(mpp[0] * mpp[0] + mpp[1] * mpp[1] + mpp[2] * mpp[2]);
    return r > mpRadiusAt(mp, mpp) ? 1 : 0;
  };
  model.residual = function () {
    return shield.residual(function (p, out) {          // p and the normals live in the MP frame
      var e = mulMV(Mm, p);
      model.B(e[0], e[1], e[2], out);
      var bm = mulMtV(Mm, out);
      out[0] = bm[0]; out[1] = bm[1]; out[2] = bm[2];
      return out;
    });
  };
  // MLT reference for seeding: sunward in the magnetic equator, e2 toward dusk
  model.e1 = unit(sub(X, scale(uN, dot(X, uN))));
  model.e2 = cross(uN, model.e1);
  return model;
}
var IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function transpose(M) { return [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]]; }

/* ── Field-line integration: Dormand-Prince 5(4), adaptive ─────────────────
 * Integrates dr/ds = σ·B̂ (unit tangent; σ = ±1 picks the direction along B).
 * Stops at the surface (r < 1), the magnetopause, the end of the modelled tail,
 * a field null, or after maxSteps. Returns the polyline, |B| at each vertex and
 * why it stopped. */
var DP = {
  a21: 1 / 5,
  a31: 3 / 40, a32: 9 / 40,
  a41: 44 / 45, a42: -56 / 15, a43: 32 / 9,
  a51: 19372 / 6561, a52: -25360 / 2187, a53: 64448 / 6561, a54: -212 / 729,
  a61: 9017 / 3168, a62: -355 / 33, a63: 46732 / 5247, a64: 49 / 176, a65: -5103 / 18656,
  b1: 35 / 384, b3: 500 / 1113, b4: 125 / 192, b5: -2187 / 6784, b6: 11 / 84,
  e1: 71 / 57600, e3: -71 / 16695, e4: 71 / 1920, e5: -17253 / 339200, e6: 22 / 525, e7: -1 / 40,
};
var END = { SURFACE: 0, MAGNETOPAUSE: 1, TAIL: 2, FAR: 3, STEPS: 4, NULL: 5 };

function Tracer(model) {
  this.model = model;
  this.k = [];
  for (var i = 0; i < 7; i++) this.k.push(new Float64Array(3));
  this.y = new Float64Array(3);
  this.b = [0, 0, 0];
}
// unit tangent into out; returns |B|
Tracer.prototype.f = function (x, y, z, sgn, out) {
  var b = this.b;
  this.model.B(x, y, z, b);
  var m = Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]);
  if (m < 1e-6) { out[0] = out[1] = out[2] = 0; return 0; }
  var s = sgn / m;
  out[0] = b[0] * s; out[1] = b[1] * s; out[2] = b[2] * s;
  return m;
};
/**
 * @param seed  [x, y, z]
 * @param sgn   +1 along B, −1 against
 * @param opt   { maxSteps, rtol, hmax (fraction of r), record (bool), rStop }
 */
Tracer.prototype.trace = function (seed, sgn, opt) {
  opt = opt || {};
  var maxSteps = opt.maxSteps || 3000, rtol = opt.rtol || 3e-4, hfrac = opt.hmax || 0.06;
  var record = opt.record !== false, rStop = opt.rStop || 1.0;
  var model = this.model, k = this.k, D = DP;
  var x = seed[0], y = seed[1], z = seed[2];
  var pts = record ? [x, y, z] : null, bm = record ? [] : null;
  var mag = this.f(x, y, z, sgn, k[0]);
  if (record) bm.push(mag);
  if (!mag) return { pts: pts, bm: bm, end: END.NULL, len: 0, last: [x, y, z] };
  var r = Math.sqrt(x * x + y * y + z * z);
  var h = 0.01 * Math.max(r, 1), len = 0, end = END.STEPS, k7 = k[6];
  for (var step = 0; step < maxSteps; step++) {
    var hmax = hfrac * r + 0.01;
    if (h > hmax) h = hmax;
    var k1 = k[0], k2 = k[1], k3 = k[2], k4 = k[3], k5 = k[4], k6 = k[5];
    this.f(x + h * D.a21 * k1[0], y + h * D.a21 * k1[1], z + h * D.a21 * k1[2], sgn, k2);
    this.f(x + h * (D.a31 * k1[0] + D.a32 * k2[0]), y + h * (D.a31 * k1[1] + D.a32 * k2[1]), z + h * (D.a31 * k1[2] + D.a32 * k2[2]), sgn, k3);
    this.f(x + h * (D.a41 * k1[0] + D.a42 * k2[0] + D.a43 * k3[0]), y + h * (D.a41 * k1[1] + D.a42 * k2[1] + D.a43 * k3[1]),
           z + h * (D.a41 * k1[2] + D.a42 * k2[2] + D.a43 * k3[2]), sgn, k4);
    this.f(x + h * (D.a51 * k1[0] + D.a52 * k2[0] + D.a53 * k3[0] + D.a54 * k4[0]),
           y + h * (D.a51 * k1[1] + D.a52 * k2[1] + D.a53 * k3[1] + D.a54 * k4[1]),
           z + h * (D.a51 * k1[2] + D.a52 * k2[2] + D.a53 * k3[2] + D.a54 * k4[2]), sgn, k5);
    this.f(x + h * (D.a61 * k1[0] + D.a62 * k2[0] + D.a63 * k3[0] + D.a64 * k4[0] + D.a65 * k5[0]),
           y + h * (D.a61 * k1[1] + D.a62 * k2[1] + D.a63 * k3[1] + D.a64 * k4[1] + D.a65 * k5[1]),
           z + h * (D.a61 * k1[2] + D.a62 * k2[2] + D.a63 * k3[2] + D.a64 * k4[2] + D.a65 * k5[2]), sgn, k6);
    var nx = x + h * (D.b1 * k1[0] + D.b3 * k3[0] + D.b4 * k4[0] + D.b5 * k5[0] + D.b6 * k6[0]);
    var ny = y + h * (D.b1 * k1[1] + D.b3 * k3[1] + D.b4 * k4[1] + D.b5 * k5[1] + D.b6 * k6[1]);
    var nz = z + h * (D.b1 * k1[2] + D.b3 * k3[2] + D.b4 * k4[2] + D.b5 * k5[2] + D.b6 * k6[2]);
    var m7 = this.f(nx, ny, nz, sgn, k7);
    var ex = h * (D.e1 * k1[0] + D.e3 * k3[0] + D.e4 * k4[0] + D.e5 * k5[0] + D.e6 * k6[0] + D.e7 * k7[0]);
    var ey = h * (D.e1 * k1[1] + D.e3 * k3[1] + D.e4 * k4[1] + D.e5 * k5[1] + D.e6 * k6[1] + D.e7 * k7[1]);
    var ez = h * (D.e1 * k1[2] + D.e3 * k3[2] + D.e4 * k4[2] + D.e5 * k5[2] + D.e6 * k6[2] + D.e7 * k7[2]);
    var err = Math.sqrt(ex * ex + ey * ey + ez * ez), tol = rtol * Math.max(0.3, r);
    if (err > tol && h > 1e-4) {
      h *= Math.max(0.2, 0.9 * Math.pow(tol / err, 0.2));
      continue;
    }
    // accept
    x = nx; y = ny; z = nz; len += h;
    var tmpk = k[0]; k[0] = k7; k[6] = tmpk; k7 = tmpk;      // FSAL
    r = Math.sqrt(x * x + y * y + z * z);
    if (record) { pts.push(x, y, z); bm.push(m7); }
    if (!m7) { end = END.NULL; break; }
    if (r < rStop) { end = END.SURFACE; break; }
    var dm = model.domain(x, y, z);
    if (dm) { end = dm; break; }
    h *= Math.min(4, 0.9 * Math.pow(tol / Math.max(err, 1e-12), 0.2));
  }
  if (record && end === END.SURFACE) {
    // pull the last vertex onto the surface along the final segment
    var n3 = pts.length;
    var ax = pts[n3 - 6], ay = pts[n3 - 5], az = pts[n3 - 4];
    var ra = Math.sqrt(ax * ax + ay * ay + az * az), t = (ra - rStop) / Math.max(1e-9, ra - r);
    pts[n3 - 3] = ax + (x - ax) * t; pts[n3 - 2] = ay + (y - ay) * t; pts[n3 - 1] = az + (z - az) * t;
    x = pts[n3 - 3]; y = pts[n3 - 2]; z = pts[n3 - 1];
  }
  return { pts: pts, bm: bm, end: end, len: len, last: [x, y, z] };
};

/* Resample a polyline to n vertices, spending them where it bends near the
 * planet: parameter u = ∫ ds / (r + 0.6). Fixed counts let the renderer blend
 * one solution into the next vertex by vertex. */
function resample(pts, bm, n, outP, outB, off) {
  var m = pts.length / 3;
  if (m < 2) {
    for (var i = 0; i < n; i++) {
      outP[(off + i) * 3] = pts[0]; outP[(off + i) * 3 + 1] = pts[1]; outP[(off + i) * 3 + 2] = pts[2];
      outB[off + i] = bm[0] || 0;
    }
    return;
  }
  var u = new Float64Array(m);
  for (i = 1; i < m; i++) {
    var dx = pts[i * 3] - pts[i * 3 - 3], dy = pts[i * 3 + 1] - pts[i * 3 - 2], dz = pts[i * 3 + 2] - pts[i * 3 - 1];
    var rr = Math.sqrt(pts[i * 3] * pts[i * 3] + pts[i * 3 + 1] * pts[i * 3 + 1] + pts[i * 3 + 2] * pts[i * 3 + 2]);
    u[i] = u[i - 1] + Math.sqrt(dx * dx + dy * dy + dz * dz) / (rr + 0.6);
  }
  var total = u[m - 1] || 1, j = 0;
  for (i = 0; i < n; i++) {
    var target = total * i / (n - 1);
    while (j < m - 2 && u[j + 1] < target) j++;
    var t = (target - u[j]) / Math.max(1e-12, u[j + 1] - u[j]);
    if (t > 1) t = 1; if (t < 0) t = 0;
    var o = (off + i) * 3;
    outP[o] = pts[j * 3] + (pts[j * 3 + 3] - pts[j * 3]) * t;
    outP[o + 1] = pts[j * 3 + 1] + (pts[j * 3 + 4] - pts[j * 3 + 1]) * t;
    outP[o + 2] = pts[j * 3 + 2] + (pts[j * 3 + 5] - pts[j * 3 + 2]) * t;
    outB[off + i] = bm[j] + (bm[j + 1] - bm[j]) * t;
  }
}

/* ── Seeding ──────────────────────────────────────────────────────────────
 * Footpoints on the surface at magnetic local time (MLT, 0 = noon, π =
 * midnight, around the dipole axis on the spin-north side) and magnetic
 * latitude. Closed shells are seeded at the footpoints of chosen equatorial
 * distances L (cos²λ = 1/L for the dipole); the polar caps get three more. */
function seedLatitudes(body) {
  if (body.seedLat) return body.seedLat.map(function (d) { return d * D2R; });
  var lats = body.seedL.map(function (L) { return Math.acos(Math.sqrt(1 / L)); });
  var top = lats[lats.length - 1];
  [0.62, 0.36, 0.14].forEach(function (f) { lats.push(Math.PI / 2 - (Math.PI / 2 - top) * f); });
  return lats;
}
function magPoint(model, lat, mlt, r) {
  var c = Math.cos(lat), s = Math.sin(lat), e1 = model.e1, e2 = model.e2, u = model.uN;
  var cm = Math.cos(mlt), sm = Math.sin(mlt);
  return [r * (c * (cm * e1[0] + sm * e2[0]) + s * u[0]),
          r * (c * (cm * e1[1] + sm * e2[1]) + s * u[1]),
          r * (c * (cm * e1[2] + sm * e2[2]) + s * u[2])];
}
// Which way to integrate from a footpoint so the line leaves the surface
function outwardSign(model, p) {
  var b = model.B(p[0], p[1], p[2], [0, 0, 0]);
  return dot(b, p) >= 0 ? 1 : -1;
}

/* ── Lines for display ─────────────────────────────────────────────────── */
var KIND = { CLOSED: 0, OPEN_N: 1, OPEN_S: 2, FLUX_TUBE: 3, SEPARATRIX: 4 };
var NV = 96;

// Did a traced line leave the magnetosphere (open)? Lines that reach the tail
// cut are open only in the outer lobes (see buildModel).
function endOpen(model, t) {
  if (t.end === END.SURFACE) return false;
  if (model.tailOpen) {
    if (t.end === END.TAIL) return model.tailOpen(t.last);
    if (t.end === END.MAGNETOPAUSE && dot(t.last, model.X) < -0.5 * model.mp.r0) return model.tailOpen(t.last);
  }
  return true;
}

function traceLines(model, opt) {
  opt = opt || {};
  var body = model.body, tr = new Tracer(model);
  var mer = opt.lite ? 8 : body.mer, lats = seedLatitudes(body);
  var list = [];          // { pts, bm, kind, dir, alpha, meta }
  var status = { N: [], S: [] };
  for (var hemi = 0; hemi < 2; hemi++) {
    var hs = hemi === 0 ? 1 : -1, row = hemi === 0 ? status.N : status.S;
    for (var a = 0; a < mer; a++) {
      var mlt = a / mer * 2 * Math.PI, rowM = [];
      row.push(rowM);
      for (var l = 0; l < lats.length; l++) {
        var p = magPoint(model, hs * lats[l], mlt, 1.0005);
        // the southern closed shells duplicate the northern ones: trace only
        // where the northern partner opened
        if (hemi === 1 && !(status.N[a][l] && status.N[a][l].open) && l < lats.length - 3 && !model.body.embedded) {
          rowM.push(null);
          list.push({ pts: [p[0], p[1], p[2]], bm: [0], kind: KIND.CLOSED, dir: 1, alpha: 0 });
          continue;
        }
        var sg = outwardSign(model, p);
        var t = tr.trace(p, sg, { maxSteps: 2500 });
        var open = endOpen(model, t);
        rowM.push({ open: open, end: t.end, lat: lats[l] });
        var show = hemi === 0 || open;
        list.push({ pts: t.pts, bm: t.bm, kind: open ? (hs > 0 ? KIND.OPEN_N : KIND.OPEN_S) : KIND.CLOSED,
                    dir: sg, alpha: show ? 1 : 0 });
      }
    }
  }
  // The open flux, drawn: lines seeded where it crosses the tail cut, one per
  // equal share of it, traced back to the planet. All NOPEN per lobe show when
  // the lobes hold what the present solar wind could open (Φ_sat).
  var nOpenLines = 0;
  if (model.lobes && model.openFlux > 0 && model.phiSat > 0) {
    var NOPEN = opt.lite ? 4 : 6;
    var nUse = Math.min(NOPEN, Math.round(NOPEN * model.openFlux / model.phiSat));
    [model.lobes.pos, model.lobes.neg].forEach(function (lb) {
      if (!nUse || !lb.open.length) return;
      var cells = lb.open.slice().sort(function (a, b) { return a.ph - b.ph; });
      var tot = 0, acc = 0, j = 0, bq = [0, 0, 0];
      cells.forEach(function (c) { tot += c.f; });
      for (var k = 0; k < nUse; k++) {
        var want = (k + 0.5) / nUse * tot;
        while (j < cells.length - 1 && acc + cells[j].f < want) { acc += cells[j].f; j++; }
        var seed = cells[j].p, sgn = dot(model.B(seed[0], seed[1], seed[2], bq), model.X) >= 0 ? 1 : -1;
        var t = tr.trace(seed, sgn, { maxSteps: 3000 });          // toward +x, the planet
        if (t.end !== END.SURFACE) continue;
        var m3 = t.pts.length / 3, rp = new Array(t.pts.length), rb = new Array(m3);
        for (var v = 0; v < m3; v++) {
          var w = m3 - 1 - v;
          rp[v * 3] = t.pts[w * 3]; rp[v * 3 + 1] = t.pts[w * 3 + 1]; rp[v * 3 + 2] = t.pts[w * 3 + 2];
          rb[v] = t.bm[w];
        }
        list.push({ pts: rp, bm: rb, kind: dot(t.last, model.uN) >= 0 ? KIND.OPEN_N : KIND.OPEN_S, dir: -sgn, alpha: 1 });
        nOpenLines++;
      }
    });
  }
  // moon flux tubes
  var feet = [];
  (body.moons || []).forEach(function (id) {
    var mp = opt.moonPos && opt.moonPos[id];
    if (!mp) return;
    var p = mp;
    if (model.domain(p[0], p[1], p[2])) return;          // outside the magnetosphere
    var a1 = tr.trace(p, 1, { maxSteps: 2500 }), a2 = tr.trace(p, -1, { maxSteps: 2500 });
    if (a1.end !== END.SURFACE || a2.end !== END.SURFACE) return;
    var pts = a2.pts.slice(), bm = a2.bm.slice();
    // reverse a2 (surface ← moon) then append a1 (moon → surface)
    var rp = [], rb = [];
    for (var i = pts.length / 3 - 1; i >= 0; i--) { rp.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]); rb.push(bm[i]); }
    var all = rp.concat(a1.pts.slice(3)), allb = rb.concat(a1.bm.slice(1));
    list.push({ pts: all, bm: allb, kind: KIND.FLUX_TUBE, dir: 1, alpha: 1, moon: id });
    feet.push({ moon: id, hemi: 'S', pos: a2.last }, { moon: id, hemi: 'N', pos: a1.last });
  });
  var L = list.length;
  var pos = new Float32Array(L * NV * 3), bmag = new Float32Array(L * NV);
  var kind = new Uint8Array(L), dir = new Int8Array(L), alpha = new Float32Array(L);
  for (var n = 0; n < L; n++) {
    resample(list[n].pts, list[n].bm, NV, pos, bmag, n * NV);
    kind[n] = list[n].kind; dir[n] = list[n].dir; alpha[n] = list[n].alpha;
  }
  // footpoint hemispheres by the spin axis, magnetic or not
  feet.forEach(function (f) { f.hemi = dot(f.pos, model.spin) >= 0 ? 'N' : 'S'; });
  return { nv: NV, count: L, pos: pos, bmag: bmag, kind: kind, dir: dir, alpha: alpha,
           status: status, lats: lats, mer: mer, feet: feet, openLines: nOpenLines };
}

/* ── Products read off the traced field ─────────────────────────────────── */

// Periodic Catmull-Rom through values sampled at n equal steps → k samples
function periodicSmooth(vals, k) {
  var n = vals.length, out = new Float64Array(k);
  for (var i = 0; i < k; i++) {
    var t = i / k * n, j = Math.floor(t), f = t - j;
    var p0 = vals[(j - 1 + n) % n], p1 = vals[j % n], p2 = vals[(j + 1) % n], p3 = vals[(j + 2) % n];
    out[i] = 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
  }
  return out;
}
function magLatOf(model, p) { return Math.asin(Math.max(-1, Math.min(1, dot(unit(p), model.uN)))); }

/** Open-closed boundary: on each magnetic meridian, bisect between the last
 *  closed and the first open footpoint latitude of the display lines. */
function openClosedBoundary(model, lines, hemi) {
  var tr = new Tracer(model), rows = hemi > 0 ? lines.status.N : lines.status.S;
  var lats = lines.lats, mer = lines.mer, res = new Float64Array(mer), ok = 0;
  for (var a = 0; a < mer; a++) {
    var row = rows[a], lo = -1, hi = -1;
    for (var l = 0; l < lats.length; l++) {
      var s = row[l];
      if (s && s.open) { hi = l; break; }
      lo = l;
    }
    var mlt = a / mer * 2 * Math.PI;
    if (hi < 0) { res[a] = NaN; continue; }
    var latLo = lo < 0 ? lats[0] * 0.5 : lats[lo], latHi = lats[hi];
    for (var it = 0; it < 6; it++) {
      var mid = (latLo + latHi) / 2, p = magPoint(model, hemi * mid, mlt, 1.0005);
      var t = tr.trace(p, outwardSign(model, p), { record: false, maxSteps: 1500, rtol: 1.5e-3, hmax: 0.1 });
      if (!endOpen(model, t)) latLo = mid; else latHi = mid;
    }
    res[a] = (latLo + latHi) / 2; ok++;
  }
  // meridians with no open seed stay NaN: closed there up to the pole
  return ok ? res : null;
}

/** Footprint latitude (magnetic) of the field line through an equatorial
 *  point at distance R and local time mlt, in hemisphere `hemi`. */
function footprintOfEquator(model, tr, R, mlt, hemi) {
  var p = magPoint(model, 0, mlt, R);
  for (var s = -1; s <= 1; s += 2) {
    var t = tr.trace(p, s, { record: false, maxSteps: 2500, rtol: 1e-3, hmax: 0.1 });
    if (t.end === END.SURFACE && dot(t.last, model.uN) * hemi > 0) return { lat: magLatOf(model, t.last), pos: t.last };
  }
  return null;
}

function auroralOvals(model, lines) {
  var cfg = model.body.aurora;
  if (!cfg) return null;
  var tr = new Tracer(model), K = 72, mer = lines.mer, out = {};
  for (var hemi = 1; hemi >= -1; hemi -= 2) {
    var ocb = cfg.pole === 'ocb' || cfg.eq === 'width' ? openClosedBoundary(model, lines, hemi) : null;
    var pole = new Float64Array(mer), eq = new Float64Array(mer), good = true;
    for (var a = 0; a < mer; a++) {
      var mlt = a / mer * 2 * Math.PI, f;
      if (cfg.pole === 'ocb') {
        pole[a] = ocb ? ocb[a] : NaN;
        if (isNaN(pole[a])) {
          // no open flux on this meridian: the oval's poleward edge is the
          // last closed shell, just inside the magnetopause
          f = footprintOfEquator(model, tr, 0.92 * model.mp.r0, mlt, hemi);
          pole[a] = f ? Math.abs(f.lat) : NaN;
        }
      }
      else { f = footprintOfEquator(model, tr, cfg.pole, mlt, hemi); pole[a] = f ? Math.abs(f.lat) : NaN; }
      var Req = null;
      if (cfg.eq === 'plasmasheet') {
        var c = Math.cos(mlt);                       // noon: inside the dayside boundary; midnight: tail inner edge
        Req = 0.5 * (model.body.tail.xin + 0.82 * model.mp.r0) + 0.5 * (0.82 * model.mp.r0 - model.body.tail.xin) * c;
      } else if (cfg.eq === 'frac') Req = cfg.eqFrac * model.mp.r0;
      else if (typeof cfg.eq === 'number') Req = cfg.eq;
      if (Req) { f = footprintOfEquator(model, tr, Req, mlt, hemi); eq[a] = f ? Math.abs(f.lat) : NaN; }
      else eq[a] = Math.abs(pole[a]) - (cfg.widthDeg || 3) * D2R;
      pole[a] = Math.abs(pole[a]);
      if (isNaN(pole[a]) || isNaN(eq[a])) good = false;
    }
    if (!good) {
      // patch gaps with the mean of the valid meridians
      [pole, eq].forEach(function (arr) {
        var s = 0, n = 0;
        for (var i = 0; i < mer; i++) if (!isNaN(arr[i])) { s += arr[i]; n++; }
        for (i = 0; i < mer; i++) if (isNaN(arr[i])) arr[i] = n ? s / n : NaN;
      });
      if (isNaN(pole[0]) || isNaN(eq[0])) continue;
    }
    var ps = periodicSmooth(pole, K), es = periodicSmooth(eq, K);
    var P = new Float32Array(K * 3), E = new Float32Array(K * 3), lum = new Float32Array(K);
    for (var i = 0; i < K; i++) {
      var m2 = i / K * 2 * Math.PI;
      var hi = Math.max(ps[i], es[i]), lo = Math.min(ps[i], es[i]);
      var pp = magPoint(model, hemi * hi, m2, 1), pe = magPoint(model, hemi * lo, m2, 1);
      P[i * 3] = pp[0]; P[i * 3 + 1] = pp[1]; P[i * 3 + 2] = pp[2];
      E[i * 3] = pe[0]; E[i * 3 + 1] = pe[1]; E[i * 3 + 2] = pe[2];
      // Earth's oval is brightest toward midnight (substorm currents); the
      // giant planets' main ovals are fed by corotation enforcement all round
      lum[i] = model.key === 'earth' ? 0.45 + 0.55 * (1 - Math.cos(m2)) / 2 : 0.85;
    }
    out[hemi > 0 ? 'north' : 'south'] = { pole: P, eq: E, lum: lum, poleLat: ps, eqLat: es, ocb: ocb };
  }
  return out;
}

/** Magnetic flux through a polar cap bounded by the OCB (Wb). */

/** Surface field range and the dip poles (where the field is vertical). */
function surfaceStats(model) {
  var M = model.M, b = [0, 0, 0], min = Infinity, max = 0, best = { N: null, S: null };
  function at(lat, lon) {
    var pb = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
    var pe = mulMV(M, pb);
    model.Bint(pe[0], pe[1], pe[2], b);
    var bm = norm(b), br = dot(b, pe);
    return { bm: bm, inc: Math.abs(br) / (bm || 1) };
  }
  for (var la = -88; la <= 88; la += 4) {
    for (var lo = 0; lo < 360; lo += 4) {
      var s = at(la * D2R, lo * D2R);
      if (s.bm < min) min = s.bm; if (s.bm > max) max = s.bm;
      var h = la >= 0 ? 'N' : 'S';
      if (!best[h] || s.inc > best[h].inc) best[h] = { inc: s.inc, lat: la, lon: lo };
    }
  }
  // refine the dip poles with a shrinking pattern search
  ['N', 'S'].forEach(function (h) {
    var c = best[h], step = 2;
    while (step > 0.02) {
      var moved = false;
      for (var dla = -1; dla <= 1; dla++) for (var dlo = -1; dlo <= 1; dlo++) {
        if (!dla && !dlo) continue;
        var la2 = Math.max(-89.99, Math.min(89.99, c.lat + dla * step)), lo2 = c.lon + dlo * step / Math.max(0.05, Math.cos(la2 * D2R));
        var s2 = at(la2 * D2R, lo2 * D2R);
        if (s2.inc > c.inc) { c = { inc: s2.inc, lat: la2, lon: lo2 }; moved = true; }
      }
      if (!moved) step /= 2;
    }
    c.lon = ((c.lon % 360) + 360) % 360;
    best[h] = c;
  });
  return { min: min, max: max, dipN: best.N, dipS: best.S };
}

/* ── Boundary meshes for the renderer ───────────────────────────────────── */
function surfaceMesh(model, radiusFn, thEnd, NT, NP) {
  var pos = new Float32Array((NT + 1) * (NP + 1) * 3), uv = new Float32Array((NT + 1) * (NP + 1) * 2), k = 0;
  for (var i = 0; i <= NT; i++) {
    var th = thEnd * Math.pow(i / NT, 0.85), ct = Math.cos(th), st = Math.sin(th);
    for (var j = 0; j <= NP; j++) {
      var ph = j / NP * 2 * Math.PI, sp = Math.sin(ph), cp = Math.cos(ph);
      var r = radiusFn(ct, sp * sp, sp > 0);
      var pm = [r * ct, -r * st * sp, r * st * cp], pe = mulMV(model.Mm, pm);
      pos[k * 3] = pe[0]; pos[k * 3 + 1] = pe[1]; pos[k * 3 + 2] = pe[2];
      uv[k * 2] = i / NT; uv[k * 2 + 1] = j / NP; k++;
    }
  }
  return { pos: pos, uv: uv, nt: NT, np: NP };
}
function boundaryMeshes(model) {
  var mp = model.mp, bs = model.bs, len = model.len;
  var thMp = mpThetaAtX(mp, -len);
  // bow shock: θ where the conic reaches x = −len (or its asymptote)
  var lo = 0, hi = Math.acos(-1 / bs.eps) - 1e-4;
  for (var i = 0; i < 60; i++) {
    var mid = (lo + hi) / 2, ct = Math.cos(mid);
    if (bsRadius(bs, ct) * ct > -len) lo = mid; else hi = mid;
  }
  return {
    mp: surfaceMesh(model, function (ct, s2, dawn) { return mpRadius(mp, ct, s2, dawn); }, thMp, 44, 64),
    bs: surfaceMesh(model, function (ct) { return bsRadius(bs, ct); }, lo, 40, 64),
    mpNose: mulMV(model.Mm, [mp.r0, 0, 0]),
    bsNose: mulMV(model.Mm, [bs.r0, 0, 0]),
    tailPt: mulMV(model.Mg, [-0.62 * len, 0, 0]),
  };
}

/* ── Top level ───────────────────────────────────────────────────────────── */

function lonOut(key, lonE) {
  // Jupiter and Saturn longitudes are quoted west (System III); others east
  if (key === 'jupiter' || key === 'saturn') return { lon: (360 - lonE) % 360, dir: 'W' };
  return { lon: lonE > 180 ? lonE - 360 : lonE, dir: 'E' };
}

function numbersOf(model) {
  var n = {
    key: model.key, field: model.body.field, B0: model.B0, tiltDeg: model.tiltDeg,
    polarity: dot(model.mAxis, model.spin) > 0 ? 'north' : 'south',
  };
  if (model.body.embedded) {
    n.ambient = model.ambMag;
    n.neutralR = Math.pow(model.B0 / Math.max(1, model.ambMag), 1 / 3);
    return n;
  }
  var sw = model.sw;
  n.Dp = sw.Dp; n.n = sw.n; n.v = sw.v; n.Bimf = norm(model.Bimf); n.Mms = sw.Mms; n.live = sw.live; n.dAU = sw.d;
  n.r0 = model.mp.r0; n.alpha = model.mp.alpha; n.mpModel = model.mp.src; n.alphaAssumed = model.mp.alphaAssumed;
  n.rbs = model.bs.r0; n.compression = model.bs.compression;
  n.psiDeg = model.psi * R2D; n.aberrDeg = model.aberrDeg;
  n.psiNDeg = Math.asin(Math.max(-1, Math.min(1, dot(model.uN, model.X)))) * R2D;   // north magnetic pole toward the wind
  n.lobeB = model.lobeTarget; n.lobeX = model.lobeX; n.tailScale = model.tailScale; n.len = model.len;
  n.tailAssumed = !!model.body.tail.assumed;
  var rc = model.recon;
  n.recon = { phiD: rc.phiD, phiMax: rc.phiMax, Emax: rc.Emax, xlineR: rc.xlineR, frac: rc.frac, shearMax: rc.shearMax || null,
              shearNose: rc.shearNose, needDeg: rc.needDeg, betaNose: rc.betaNose,
              site: rc.site || null };
  n.openFlux = model.openFlux; n.phiLobe = model.phiLobe; n.fOpen = model.fOpen; n.tauN = model.tauN;
  n.phiSat = model.phiSat; n.eps = model.eps; n.reconSrc = model.body.recon.src; n.reconAssumed = !!model.body.recon.assumed;
  if (model.body.disc) n.disc = model.body.disc.src;
  return n;
}

/** Full solution for the renderer. stage 'lines' skips the products. */
// Spin rate of the field (deg per day): Uranus at the Lamy et al. 2025 period
function spinRateDeg(key) {
  return key === 'uranus' ? -360 * 24 / URANUS_PERIOD_LAMY_H : IAU[key].W[1];
}
/* Open flux now, from the drive over the time before: from a known state
 * P.warmFrom = { phi, ago } (s) if it is recent, else from the balance 4τ ago
 * (by then the start is forgotten). The dayside rate is sampled every τ/4 at
 * the field's real spin phase; if the field barely turns over the span, the
 * present rate stands for all of it. */
function warmOpenFlux(P) {
  var body = BODIES[P.key], tau = body.recon.tauH * 3600, span = 4 * tau, phi0 = null, k;
  if (P.warmFrom && P.warmFrom.ago > 0 && P.warmFrom.ago < 4 * tau && P.warmFrom.phi >= 0) {
    span = P.warmFrom.ago; phi0 = P.warmFrom.phi;
  }
  var base = {};
  for (k in P) base[k] = P[k];
  base.openFlux = null; base.warmFrom = null; base.reconOnly = true;
  var m0 = buildModel(base), rate = spinRateDeg(P.key) / 86400;
  if (Math.abs(rate * span) < 2) {
    return openFluxStep(phi0 != null ? phi0 : m0.recon.phiD * tau, m0.recon.phiD, tau, span);
  }
  base.mpFixed = m0.mp;                        // one boundary shape: the shielding stays cached
  var n = Math.max(1, Math.min(16, Math.ceil(span / (tau / 4)))), dt = span / n;
  var phi = phi0, prevD = 0;
  for (k = 0; k <= n; k++) {
    var off = -span + k * dt;
    base.jdTT = P.jdTT + off / 86400;
    if (P.Wdeg != null) base.Wdeg = P.Wdeg + rate * off;
    var phiD = k === n ? m0.recon.phiD : buildModel(base).recon.phiD;
    if (k === 0) { if (phi == null) phi = phiD * tau; }
    else phi = openFluxStep(phi, prevD, tau, dt);
    prevD = phiD;
  }
  return phi;
}

function solve(P) {
  var t0 = Date.now();
  var body0 = BODIES[P.key];
  if (body0 && body0.recon && !body0.embedded && P.openFlux == null && P.warm !== false) {
    var Pw = {};
    for (var kk in P) Pw[kk] = P[kk];
    Pw.openFlux = warmOpenFlux(P);
    P = Pw;
  }
  var model = buildModel(P);
  var lines = traceLines(model, { lite: P.lite, moonPos: P.moonPosR });
  var res = {
    key: P.key, jdTT: P.jdTT, W: model.W, spin: model.spin, uN: model.uN,
    lines: lines, numbers: numbersOf(model),
  };
  if (!model.body.embedded) res.meshes = boundaryMeshes(model);
  if (model.body.disc) {
    // the current sheet's plane (Con2020 / CAN frame), ecliptic axes
    var dc = model.body.disc, dpar = discParams(dc);
    var nB = [-dpar.cxp * dpar.sxt, -dpar.sxp * dpar.sxt, dpar.cxt], xB = [dpar.cxp * dpar.cxt, dpar.sxp * dpar.cxt, dpar.sxt];
    res.disc = { a: dc.a, b: dc.b, D: dc.D, n: mulMV(model.M, nB), x: mulMV(model.M, xB) };
  }
  if (model.key === 'jupiter') {
    // Io plasma torus (~1 t/s of sulphur and oxygen from Io's volcanoes): it
    // sits on the centrifugal equator, the surface farthest from the spin axis
    // along each field line, tilted ~2/3 of the way from spin to dipole axis
    var beta = Math.acos(Math.min(1, dot(model.uN, model.spin)));
    var nt = unit(add(scale(model.spin, Math.sin(beta / 3)), scale(model.uN, Math.sin(2 * beta / 3))));
    res.torus = { R: 5.9, r: 0.8, n: nt };
  }
  res.numbers.ms = Date.now() - t0;
  res._model = model;
  return res;
}
function products(res) {
  var model = res._model, lines = res.lines, t0 = Date.now(), out = {};
  out.aurora = auroralOvals(model, lines);
  var n = {};
  if (out.aurora && out.aurora.north && out.aurora.north.ocb) {
    var o = out.aurora.north.ocb, mer = o.length;
    n.ocbNoonN = o[0] * R2D; n.ocbMidnightN = o[Math.floor(mer / 2)] * R2D;
  }
  if (out.aurora && out.aurora.north) {
    n.ovalN = [Math.min.apply(null, out.aurora.north.eqLat) * R2D, Math.max.apply(null, out.aurora.north.poleLat) * R2D];
  }
  var ss = surfaceStats(model);
  n.surfMin = ss.min; n.surfMax = ss.max;
  var dn = lonOut(model.key, ss.dipN.lon), ds = lonOut(model.key, ss.dipS.lon);
  n.dipN = { lat: ss.dipN.lat, lon: dn.lon, dir: dn.dir }; n.dipS = { lat: ss.dipS.lat, lon: ds.lon, dir: ds.dir };
  if (model.residual) n.shieldResidual = model.residual().mean;
  n.feet = lines.feet.map(function (f) {
    var pb = mulMtV(model.M, f.pos), lat = Math.asin(Math.max(-1, Math.min(1, pb[2] / norm(pb)))) * R2D;
    var lo = lonOut(model.key, (Math.atan2(pb[1], pb[0]) * R2D + 360) % 360);
    return { moon: f.moon, hemi: f.hemi, lat: lat, lon: lo.lon, dir: lo.dir };
  });
  n.ms = Date.now() - t0;
  out.numbers = n;
  return out;
}

/** Cheap numbers for the HUD and camera framing (no tracing). */
function summary(key, P) {
  var body = BODIES[key];
  if (!body) return null;
  var im = internalModel(key, P.jdTT);
  var o = orientation(key, P.jdTT);
  var mAxis = mulMV(o.M, im.axis), spin = col(o.M, 2);
  var out = { key: key, name: body.name, field: body.field, B0: im.B0,
              tiltDeg: Math.acos(Math.min(1, Math.abs(dot(mAxis, spin)))) * R2D,
              polarity: dot(mAxis, spin) > 0 ? 'north' : 'south', embedded: !!body.embedded };
  if (body.embedded) { out.r0 = 2.0; out.rOut = 4.5; return out; }
  var sw = solarWind(norm(P.posAU), P.live);
  var mp = magnetopauseModel(key, sw, im.B0, 0), bs = bowShock(mp, sw);
  out.sw = sw; out.r0 = mp.r0; out.alpha = mp.alpha; out.rbs = bs.r0; out.mp = mp;
  out.len = mp.type === 'rutala' ? Math.min(body.tail.len, 2.3 * mp.r0) : body.tail.len;
  return out;
}

return {
  BODIES: BODIES, NO_FIELD: NO_FIELD, IAU: IAU, KIND: KIND, END: END, NV: NV,
  AU_KM: AU_KM, URANUS_PERIOD_LAMY_H: URANUS_PERIOD_LAMY_H,
  jdTTFromSimTime: jdTTFromSimTime, decimalYear: decimalYear,
  iauAngles: iauAngles, magneticW: magneticW, bodyFrame: bodyFrame, orientation: orientation,
  internalModel: internalModel, solarWind: solarWind, magnetopauseModel: magnetopauseModel,
  bowShock: bowShock, mpRadius: mpRadius, bsRadius: bsRadius, lobeField: lobeField,
  buildModel: buildModel, traceLines: traceLines, solve: solve, products: products, summary: summary,
  openFluxStep: openFluxStep, warmOpenFlux: warmOpenFlux, spinRateDeg: spinRateDeg,
  _test: { SHIELD_OPT: SHIELD_OPT, reconLocal: reconLocal, daysideReconnection: daysideReconnection, SHField: SHField, discField: discField, discParams: discParams, TailSheet: TailSheet,
           Shield: Shield, Tracer: Tracer, surfaceStats: surfaceStats, mulMV: mulMV, mulMtV: mulMtV },
};
}));
