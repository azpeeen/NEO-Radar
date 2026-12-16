'use strict';
/**
 * objects.js  The 47 tracked near-Earth objects, the 5 comets and Ceres.
 *
 * Every object here is real. Orbits are NOT stored here: the build
 * (scripts/ephem/build.js) takes each asteroid's elements from the Minor
 * Planet Center file (src/data/nea_mpc.txt, MPCORB) and the comets' and
 * Ceres' from JPL SBDB, integrates them with the JPL DE421 planetary
 * ephemeris and writes public/data/ephem.json.
 *
 * Physical data: JPL Small-Body Database (diameter D in km, geometric albedo
 * pv, rotation period rot in hours, GM in km^3/s^2) where measured; null
 * where nobody has measured it. H always comes from the MPC file.
 * Sentry: JPL Sentry impact-monitoring table (cumulative impact probability
 * ip, years with virtual impactors, cumulative Palermo scale ps).
 */

// id: URL id (number, or the packed designation for unnumbered objects)
// mpc: number or readable designation to look up in nea_mpc.txt
const NEAS = [
  { id: '99942',   mpc: '99942',  name: 'Apophis',     D: 0.34,    pv: 0.35,   rot: 30.56,    gm: null },
  { id: '101955',  mpc: '101955', name: 'Bennu',       D: 0.48444, pv: 0.044,  rot: 4.296061, gm: 4.8904e-9,
    sentry: { ip: 5.717e-4, years: '2178-2290', ps: -1.40 } },
  { id: '162173',  mpc: '162173', name: 'Ryugu',       D: 0.896,   pv: 0.045,  rot: 7.63262,  gm: 3.00e-8 },
  { id: '25143',   mpc: '25143',  name: 'Itokawa',     D: 0.33,    pv: null,   rot: 12.132,   gm: 2.1e-9 },
  { id: '433',     mpc: '433',    name: 'Eros',        D: 16.84,   pv: 0.25,   rot: 5.27,     gm: 4.463e-4 },
  { id: '65803',   mpc: '65803',  name: 'Didymos',     D: 0.78,    pv: null,   rot: 2.2593,   gm: null },
  { id: '3200',    mpc: '3200',   name: 'Phaethon',    D: 6.25,    pv: 0.1066, rot: 3.604,    gm: null },
  { id: '469219',  mpc: '469219', name: 'Kamoʻoalewa', D: null,    pv: null,   rot: 0.467,    gm: null },
  { id: '4179',    mpc: '4179',   name: 'Toutatis',    D: 5.4,     pv: 0.405,  rot: 176,      gm: null },
  { id: '1620',    mpc: '1620',   name: 'Geographos',  D: 2.56,    pv: 0.290,  rot: 5.22204,  gm: null },
  { id: '52760',   mpc: '52760',  name: '1998 ML14',   D: 1.0,     pv: null,   rot: 14.28,    gm: null },
  { id: '4769',    mpc: '4769',   name: 'Castalia',    D: 1.4,     pv: 0.092,  rot: 4.095,    gm: null },
  { id: '6489',    mpc: '6489',   name: 'Golevka',     D: 0.53,    pv: 0.151,  rot: 6.026,    gm: null },
  { id: '1036',    mpc: '1036',   name: 'Ganymed',     D: 37.675,  pv: 0.238,  rot: 10.297,   gm: null },
  { id: '3122',    mpc: '3122',   name: 'Florence',    D: 4.9,     pv: 0.231,  rot: 2.3581,   gm: null },
  { id: '1862',    mpc: '1862',   name: 'Apollo',      D: 1.5,     pv: 0.25,   rot: 3.065,    gm: null },
  { id: '2062',    mpc: '2062',   name: 'Aten',        D: 1.1,     pv: 0.26,   rot: 42.15,    gm: null },
  { id: '1221',    mpc: '1221',   name: 'Amor',        D: 1.0,     pv: null,   rot: null,     gm: null },
  { id: '163693',  mpc: '163693', name: 'Atira',       D: null,    pv: null,   rot: 3.398,    gm: null },
  { id: '3753',    mpc: '3753',   name: 'Cruithne',    D: 2.071,   pv: 0.365,  rot: 27.3099,  gm: null },
  { id: '614689',  mpc: '614689', name: '2020 XL5',    D: null,    pv: null,   rot: null,     gm: null },
  { id: '706765',  mpc: '2010 TK7', name: '2010 TK7',  D: 0.379,   pv: 0.059,  rot: null,     gm: null },
  { id: '137108',  mpc: '137108', name: '1999 AN10',   D: null,    pv: null,   rot: 5.041,    gm: null },
  { id: '153814',  mpc: '153814', name: '2001 WN5',    D: 0.932,   pv: 0.097,  rot: 4.253,    gm: null },
  { id: '4660',    mpc: '4660',   name: 'Nereus',      D: 0.33,    pv: 0.55,   rot: 15.1749,  gm: null },
  { id: '367943',  mpc: '367943', name: 'Duende',      D: null,    pv: null,   rot: 8.724,    gm: null },
  { id: '29075',   mpc: '29075',  name: '1950 DA',     D: 1.3,     pv: 0.070,  rot: 2.1216,   gm: null,
    sentry: { ip: 3.337e-4, years: '2880', ps: -0.98 } },
  { id: '66391',   mpc: '66391',  name: 'Moshup',      D: 1.317,   pv: null,   rot: 2.7645,   gm: null },
  { id: '136617',  mpc: '136617', name: '1994 CC',     D: null,    pv: null,   rot: 2.3886,   gm: null },
  { id: '153591',  mpc: '153591', name: '2001 SN263',  D: 2,       pv: null,   rot: 3.423,    gm: null },
  { id: '308635',  mpc: '308635', name: '2005 YU55',   D: 0.4,     pv: null,   rot: 18,       gm: null },
  { id: '7482',    mpc: '7482',   name: '1994 PC1',    D: 1.052,   pv: 0.277,  rot: 2.5999,   gm: null },
  { id: '52768',   mpc: '52768',  name: '1998 OR2',    D: 1.75,    pv: null,   rot: 4.112,    gm: null },
  { id: '1566',    mpc: '1566',   name: 'Icarus',      D: 1.0,     pv: 0.51,   rot: 2.2726,   gm: null },
  { id: '1685',    mpc: '1685',   name: 'Toro',        D: 3.4,     pv: 0.31,   rot: 10.1995,  gm: null },
  { id: '69230',   mpc: '69230',  name: 'Hermes',      D: null,    pv: null,   rot: 13.894,   gm: null },
  { id: '35396',   mpc: '35396',  name: '1997 XF11',   D: 0.704,   pv: 0.772,  rot: 3.259,    gm: null },
  { id: '175706',  mpc: '175706', name: '1996 FG3',    D: 1.196,   pv: 0.072,  rot: 3.5942,   gm: null },
  { id: '341843',  mpc: '341843', name: '2008 EV5',    D: 0.40,    pv: 0.137,  rot: 3.725,    gm: null },
  { id: '2024PT5', mpc: '2024 PT5', name: '2024 PT5',  D: null,    pv: null,   rot: null,     gm: null },
  { id: '2025PN7', mpc: '2025 PN7', name: '2025 PN7',  D: null,    pv: null,   rot: null,     gm: null },
  // 2024 YR4: diameter 53-67 m from JWST thermal infrared (NASA, April 2025).
  // Removed from Sentry on 2026-03-05.
  { id: '2024YR4', mpc: '2024 YR4', name: '2024 YR4',  D: 0.060,   pv: null,   rot: null,     gm: null },
  { id: '2023BU',  mpc: '2023 BU',  name: '2023 BU',   D: null,    pv: null,   rot: null,     gm: null },
  { id: '2022AP7', mpc: '2022 AP7', name: '2022 AP7',  D: null,    pv: null,   rot: null,     gm: null },
  { id: '2015TB145', mpc: '2015 TB145', name: '2015 TB145', D: null, pv: null, rot: 2.938,  gm: null },
  { id: '2010RF12', mpc: '2010 RF12', name: '2010 RF12', D: null,  pv: null,   rot: null,     gm: null,
    sentry: { ip: 0.1026, years: '2095-2122', ps: -2.96 } },
  { id: '2000SG344', mpc: '2000 SG344', name: '2000 SG344', D: null, pv: null, rot: null,  gm: null,
    sentry: { ip: 0.002743, years: '2069-2122', ps: -2.76 } },
];

// JPL SBDB orbit solutions (heliocentric ecliptic J2000, TDB). Comets carry
// the Marsden-Sekanina-Yeomans non-gravitational parameters of the same fit
// (A1 radial, A2 transverse, A3 normal in AU/d^2, DT days).
const COMETS = [
  { id: 'halley', name: '1P/Halley', epoch: 2439875.5, q: 0.5748638313743413, e: 0.9679359956953211,
    i: 162.1905300439129, node: 59.09894720612437, w: 112.2414314637764, tp: 2446469.973616146677,
    ng: { A1: 4.887055280193953e-10, A2: 1.554720285182461e-10 } },
  { id: 'churyumov', name: '67P/Churyumov-Gerasimenko', epoch: 2457305.5, q: 1.243265640702404,
    e: 0.6409081308996354, i: 7.040294937543767, node: 50.13557377155012, w: 12.79824970228189,
    tp: 2457247.588657812098,
    ng: { A1: 1.042562555200506e-9, A2: -6.733588284934391e-11, A3: 2.960397918052828e-10, DT: 45.66665437504378 } },
  { id: 'wild2', name: '81P/Wild 2', epoch: 2458808.5, q: 1.595856073147981, e: 0.5373989073846863,
    i: 3.237004173608168, node: 136.1102208500619, w: 41.72523085114398, tp: 2459929.284579774298,
    ng: { A1: 2.756872987168991e-9, A2: 3.070332808959724e-10, A3: -1.044902559601286e-9, DT: -127.4855221524886 } },
  { id: 'hartley2', name: '103P/Hartley 2', epoch: 2457152.5, q: 1.064947369015373, e: 0.6935978573940613,
    i: 13.59946797122405, node: 219.7421743331336, w: 181.3218438419628, tp: 2457863.957983132166,
    ng: { A1: 1.384525626808849e-9, A2: 1.464430870492432e-10, A3: 1.812240220768521e-10, DT: 12.23373994658573 } },
  { id: 'tempel1', name: '9P/Tempel 1', epoch: 2457470.5, q: 1.542540469975507, e: 0.5097028326964878,
    i: 10.4734281543904, node: 68.75357468050096, w: 179.1972753698572, tp: 2457603.070724568248,
    ng: { A1: 1.80041343176761e-11, A2: 1.179466662405115e-11 } },
];

const CERES = { id: 'ceres', name: 'Ceres', epoch: 2461200.5, a: 2.765552595034094, e: 0.07969229514816586,
  i: 10.58802780183462, node: 80.24862682043221, w: 73.29421453021587, M: 274.4193463761342 };

// JPL close-approach data (CAD API) used to validate the integration:
// date UTC, nominal geocentric distance (AU), relative speed (km/s)
const CAD_CHECKS = [
  { id: '99942',  utc: '2029-04-13T21:46Z', au: 0.000254090910419299, v: 7.42253895678452 },
  { id: '137108', utc: '2027-08-07T07:11Z', au: 0.0026060207695371,   v: 26.2840539548859 },
  { id: '153814', utc: '2028-06-26T05:23Z', au: 0.00166252885579602,  v: 10.2426026469603 },
  { id: '367943', utc: '2013-02-15T19:26Z', au: 0.000227628667219208, v: 7.81996992903233 },
  { id: '308635', utc: '2011-11-08T23:29Z', au: 0.00217202743388898,  v: 13.7164974793345 },
  { id: '3122',   utc: '2017-09-01T12:06Z', au: 0.0472367764696424,   v: 13.5346220007028 },
  { id: '52768',  utc: '2020-04-29T09:56Z', au: 0.0420484903628563,   v: 8.70158462123733 },
  { id: '7482',   utc: '2022-01-18T21:51Z', au: 0.0132453537180595,   v: 19.555465034386 },
  { id: '101955', utc: '2037-02-11T13:28Z', au: 0.098713425824595,    v: 7.53442500907349 },
  { id: '162173', utc: '2033-12-21T05:53Z', au: 0.0474442747876762,   v: 4.07845861740696 },
];

module.exports = { NEAS, COMETS, CERES, CAD_CHECKS };
