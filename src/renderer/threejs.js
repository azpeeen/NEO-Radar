/* NEO Radar — ThreeJSRenderer (WebGL heliocentric view)
   Loaded as a classic <script> (served at /js/renderer3d.js) AFTER three.min.js.
   ZERO physics: no integrators, no Kepler solvers. The page (radar.ejs) solves
   all orbits and hands this class flat arrays of positions — this file only
   turns those arrays into pixels.

   Camera — free-orbit PerspectiveCamera, NASA Eyes on Asteroids style.
   The ecliptic plane is world XY, +z is ecliptic north ("up"). The page owns
   the camera state {tx,ty,tz, dist, theta, phi} (frame.cam) and this file
   derives the position by spherical coordinates:
       px = tx + dist·cos(phi)·sin(theta)
       py = ty + dist·cos(phi)·cos(theta)
       pz = tz + dist·sin(phi)          up = (0,0,1), lookAt(tx,ty,tz)
   Every render() writes the combined view-projection matrix into a shared
   Float32Array(16) (getVPMatrix()) — the page's ws() projects world→screen
   through it, which keeps hover/labels/spatial-hash math renderer-agnostic.

   Body scale: every body carries its REAL radius in AU and a minimum pixel
   size — the mesh scale is max(realRadiusAU, minPx·worldPerPixel(dist)).
   From afar everything is a fixed-px clickable dot; up close the perspective
   projection takes over and sizes become physically true.

   Text labels, dashed conjunction lines and pulse rings are drawn on a thin
   transparent 2D overlay canvas (pointer-events: none) — WebGL carries all
   heavy geometry (41k-point cloud, meshes, orbit lines, starfield). */

'use strict';

/* ── Shared constants ────────────────────────────────────────────────────── */

var RISK_COLOR = {
  safe:    '#2fd07a',
  monitor: '#6fb4ff',
  caution: '#f5c542',
  hazard:  '#ff3b50',
};

// Orbit-line colors + opacities carried over from the Canvas 2D drawNEO()
var ORBIT_STYLE = {
  hazard:  { color: '#ff6b2b', base: 0.35 },
  caution: { color: '#ffb450', base: 0.30 },
  monitor: { color: '#6fb4ff', base: 0.25 },
  safe:    { color: '#aab4d2', base: 0.18 },
};

// Real body radii in AU — physical truth, applied as a floor of minPx on screen
var REAL_RADIUS_AU = {
  sun:     4.65e-3,
  mercury: 1.63e-5, venus:  4.05e-5, earth:   4.26e-5, mars:    2.27e-5,
  jupiter: 4.78e-4, saturn: 4.03e-4, uranus:  1.71e-4, neptune: 1.65e-4,
  moon:    1.16e-5,
};

// Minimum on-screen radius in px so every body stays a clickable dot from afar
var MIN_PX = {
  sun:      12,
  mercury:  3,
  venus:    4,
  earth:    5,
  mars:     3,
  jupiter:  7,
  saturn:   6,
  uranus:   4,
  neptune:  4,
  moon:     2,
  asteroid: 1.5,   // general map
  neo:      1.5,
};

// Focused/promoted asteroid mesh floor — deliberately large (focus close-up)
var PROMO_MIN_PX = 60;

// Focus-entry framing distance for asteroids (AU) — matches the asteroid
// _focusDistTarget in radar.ejs. While focused, the promo min-px floor is
// frozen at this distance so dollying closer actually grows the rock on
// screen instead of the floor re-shrinking it to a constant 60 px.
var FOCUS_FRAME_DIST = 6e-4;

// Same idea for focused moons / dwarf planets / comets: the 'luna' focus
// framing bottoms out at 5e-5 AU (radar.ejs _setFocusDollyTargets), and a
// km-scale body (Phobos, 67P) at that range is a sub-pixel dot without a
// floor. 48 px, frozen at the framing distance — big bodies (Moon, Ceres)
// beat it at real size, tiny ones read as actual rocks.
var FOCUS_BODY_MIN_PX = 48;
var FOCUS_BODY_FRAME_DIST = 5e-5;
// Worlds over 180 km in radius are always drawn at their real size (same number in radar.ejs)
var TRUE_SIZE_R = 1.2e-6;

var FOV_DEG = 45;

// Sidereal rotation period in days (negative = retrograde: Venus, Uranus)
var SIDEREAL_DAY = {
  mercury: 58.646, venus: -243.025, earth:  0.99727, mars:    1.02596,
  jupiter: 0.41354, saturn: 0.44401, uranus: -0.71833, neptune: 0.67125,
};

// Orientation of the planets (and Pluto, for Charon's plane): IAU WGCCRE 2015
// rotation elements (Archinal et al. 2018, Celest. Mech. 130:22):
//   [pole RA at J2000, RA rate /century, pole Dec at J2000, Dec rate /century,
//    prime meridian W at J2000, W rate deg/day]
// The pole is where the body's north (IAU) axis really points; W puts its prime
// meridian (Greenwich for Earth, System III for Jupiter) where it is at that
// instant, so Earth's lit side matches the real time of day. Uranus turns at
// the Lamy et al. 2025 period (17.247864 h, anchored to the IAU/Voyager frame
// at the 1986 encounter) so the globe and its magnetic field stay together.
// The Earth uses the IAU 2000 Earth rotation angle instead of the WGCCRE line
// (0.09° behind by now, 10 km at the equator): cities must sit under the
// satellites that are really above them.
// Same numbers as src/physics/magnetosphere.js: the layers share data, never
// code, and tests/magnetosphere.test.js checks that the two copies agree.
var IAU_ROT = {
  mercury: [281.0103, -0.0328, 61.4155, -0.0049, 329.5988, 6.1385108],
  venus:   [272.76, 0, 67.16, 0, 160.20, -1.4813688],
  earth:   [0.00, -0.641, 90.00, -0.557, 190.1715625, 360.98562984],
  mars:    [317.269202, -0.10927547, 54.432516, -0.05827105, 176.049863, 350.891982443297],
  jupiter: [268.056595, -0.006499, 64.495303, 0.002413, 284.95, 870.5360000],
  saturn:  [40.589, -0.036, 83.537, -0.004, 38.90, 810.7939024],
  uranus:  [257.311, 0, -15.175, 0, 286.8136964, -500.9315936],
  neptune: [299.36, 0, 43.46, 0, 249.978, 541.1397757],
  pluto:   [132.993, 0, -6.163, 0, 302.695, 56.3625225],
};
// The page's simTime counts days from 2026-05-27 12:00 UTC = J2000 + 9643 d;
// rotation angles want TT (UTC + 69.184 s).
var SIM_EPOCH_D_TT = 9643 + 69.184 / 86400;
var _ICRF_OBL = 23.4392911 * Math.PI / 180;

// Pole frame of a body at d days from J2000 (TT): columns = equator node,
// node rotated 90° east, north pole, in ecliptic axes. W rotates about z.
function iauPoleFrame(key, d) {
  var e = IAU_ROT[key];
  if (!e) return null;
  var T = d / 36525, D2R = Math.PI / 180;
  var ra = e[0] + e[1] * T, dec = e[2] + e[3] * T;
  if (key === 'neptune') {                       // the one periodic term above 0.5°
    var N = (357.85 + 52.316 * T) * D2R;
    ra += 0.70 * Math.sin(N); dec -= 0.51 * Math.cos(N);
  }
  ra *= D2R; dec *= D2R;
  var c = Math.cos(_ICRF_OBL), s = Math.sin(_ICRF_OBL);
  function ecl(x, y, z) { return [x, c * y + s * z, -s * y + c * z]; }
  var p = ecl(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec));
  var n = ecl(-Math.sin(ra), Math.cos(ra), 0);
  var q = [p[1] * n[2] - p[2] * n[1], p[2] * n[0] - p[0] * n[2], p[0] * n[1] - p[1] * n[0]];
  return { node: n, east: q, pole: p };
}
// Prime-meridian angle (rad, reduced mod 2π) at d days from J2000 (TT)
function iauSpin(key, d) {
  var e = IAU_ROT[key];
  if (!e) return 0;
  var W = e[4] + e[5] * d;
  if (key === 'neptune') W -= 0.48 * Math.sin((357.85 + 52.316 * d / 36525) * Math.PI / 180);
  W = ((W % 360) + 360) % 360;
  return W * Math.PI / 180;
}
var _poleQuatCache = {};
// THREE quaternion of a parent's pole frame at the sim epoch (moon planes)
function poleQuat(key) {
  if (_poleQuatCache[key]) return _poleQuatCache[key];
  var f = iauPoleFrame(key, SIM_EPOCH_D_TT);
  if (!f || typeof THREE === 'undefined') return null;
  var m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(f.node[0], f.node[1], f.node[2]),
    new THREE.Vector3(f.east[0], f.east[1], f.east[2]),
    new THREE.Vector3(f.pole[0], f.pole[1], f.pole[2]));
  _poleQuatCache[key] = new THREE.Quaternion().setFromRotationMatrix(m);
  return _poleQuatCache[key];
}

// ── Moons: visual-only circular orbits around their parent ──────────────────
// a in AU, T in days (negative = retrograde: Triton, Phoebe), r = physical
// radius in AU. Phases are NOT ephemeris positions: each moon starts from a
// fixed convention (see moonLocalPos). Sizes, periods and planes are real.
//
// i is the inclination to the PARENT'S EQUATOR, and the orbit is drawn in
// that plane: the equator the planet's mesh (and Saturn's rings) are tilted
// to. Regular moons really do orbit there, which is why Uranus's system
// stands almost upright. ecl:true marks the two exceptions whose i is taken
// against the ecliptic: Earth's Moon and the captured irregular Phoebe.
//
//   minor:true  small inner moon: labelled only when the camera is close
//   lead: deg   trojan moon: fixed angle ahead (+) or behind (−) of the
//               moon it shares an orbit with (same T, so it never drifts)
//
// The 17 entries written with _km()/_rMean() are from the NASA NSSDCA
// satellite fact sheets (Jovian 2023-12-06, Saturnian 2025-07-22, Neptunian
// 2024-03-11, Pluto 2024-01-11): semi-major axis and triaxial radii in km,
// exactly as published. Trojan points (Telesto L4, Calypso L5, Helene L4)
// from Wikipedia "Trojan moon". They are the moons that already had a shape
// model in /assets/models and no place on the map.
// Shared with the page: classic scripts share the global scope, so radar.ejs
// reads MOONS / MOONS_BY_ID / moonLocalPos for hit tests and focus follow.
function _km(km) { return km / 1.495979e8; }
// Radius of the sphere with the same volume as an a × b × c ellipsoid (semi-axes)
function _rMean(a, b, c) { return Math.cbrt(a * b * c); }
var MOONS = [
  // Earth
  { id:'moon',      parent:'earth',   a:0.00257,  T:27.3217, i:5.145, r:1.161e-5, name:'Moon',      tidal:true, ecl:true },
  // Mars
  { id:'phobos',    parent:'mars',    a:6.267e-5, T:0.3189,  i:1.093, r:7.41e-8,  name:'Phobos',    tidal:true },
  { id:'deimos',    parent:'mars',    a:1.568e-4, T:1.2624,  i:1.788, r:4.14e-8,  name:'Deimos',    tidal:true },
  // Jupiter (Galilean)
  { id:'io',        parent:'jupiter', a:2.819e-3, T:1.7691,  i:0.036, r:1.218e-5, name:'Io',        tidal:true },
  { id:'europa',    parent:'jupiter', a:4.486e-3, T:3.5512,  i:0.466, r:1.043e-5, name:'Europa',    tidal:true },
  { id:'ganymede',  parent:'jupiter', a:7.155e-3, T:7.1546,  i:0.177, r:1.761e-5, name:'Ganymede',  tidal:true },
  { id:'callisto',  parent:'jupiter', a:1.259e-2, T:16.689,  i:0.192, r:1.611e-5, name:'Callisto',  tidal:true },
  // Jupiter, inner (inside Io's orbit)
  { id:'amalthea',  parent:'jupiter', a:_km(181400),  T:0.498179, i:0.38, r:_km(_rMean(125, 73, 64)), name:'Amalthea', tidal:true, minor:true },
  { id:'thebe',     parent:'jupiter', a:_km(221900),  T:0.6745,   i:1.08, r:_km(_rMean(58, 49, 42)),  name:'Thebe',    tidal:true, minor:true },
  // Saturn
  { id:'mimas',     parent:'saturn',  a:1.243e-3, T:0.9424,  i:1.574, r:1.325e-6, name:'Mimas',     tidal:true },
  { id:'enceladus', parent:'saturn',  a:1.593e-3, T:1.3702,  i:0.009, r:1.685e-6, name:'Enceladus', tidal:true },
  { id:'tethys',    parent:'saturn',  a:1.971e-3, T:1.8878,  i:1.091, r:3.550e-6, name:'Tethys',    tidal:true },
  { id:'dione',     parent:'saturn',  a:2.524e-3, T:2.7369,  i:0.028, r:3.753e-6, name:'Dione',     tidal:true },
  { id:'rhea',      parent:'saturn',  a:3.523e-3, T:4.5175,  i:0.333, r:5.106e-6, name:'Rhea',      tidal:true },
  { id:'titan',     parent:'saturn',  a:8.168e-3, T:15.945,  i:0.349, r:1.721e-5, name:'Titan',     tidal:true },
  { id:'iapetus',   parent:'saturn',  a:2.381e-2, T:79.330,  i:15.47, r:4.910e-6, name:'Iapetus',   tidal:true },
  // Saturn, ring moons: Pan and Daphnis orbit INSIDE gaps of the A ring (Encke
  // and Keeler), Atlas skims its outer edge, Prometheus and Pandora flank the
  // F ring, Janus and Epimetheus share one orbit
  { id:'pan',        parent:'saturn', a:_km(133583), T:0.5750, i:0.0,  r:_km(_rMean(17, 16, 10)),    name:'Pan',        tidal:true, minor:true },
  { id:'daphnis',    parent:'saturn', a:_km(136500), T:0.594,  i:0.0,  r:_km(_rMean(4.3, 4.1, 3.2)), name:'Daphnis',    tidal:true, minor:true },
  { id:'atlas',      parent:'saturn', a:_km(137670), T:0.6019, i:0.3,  r:_km(_rMean(20, 18, 9)),     name:'Atlas',      tidal:true, minor:true },
  { id:'prometheus', parent:'saturn', a:_km(139353), T:0.6130, i:0.0,  r:_km(_rMean(68, 40, 30)),    name:'Prometheus', tidal:true, minor:true },
  { id:'pandora',    parent:'saturn', a:_km(141700), T:0.6285, i:0.0,  r:_km(_rMean(52, 41, 32)),    name:'Pandora',    tidal:true, minor:true },
  { id:'epimetheus', parent:'saturn', a:_km(151422), T:0.6942, i:0.34, r:_km(_rMean(65, 57, 53)),    name:'Epimetheus', tidal:true, minor:true },
  { id:'janus',      parent:'saturn', a:_km(151472), T:0.6945, i:0.14, r:_km(_rMean(102, 93, 76)),   name:'Janus',      tidal:true, minor:true },
  // Saturn, trojan moons: they share a bigger moon's orbit, 60° ahead (L4) or
  // behind (L5). Same period as that moon, so `lead` holds for all time.
  { id:'telesto',    parent:'saturn', a:_km(294720), T:1.8878, i:1.158, r:_km(_rMean(16, 12, 10)),   name:'Telesto',    tidal:true, minor:true, lead:60 },   // Tethys L4
  { id:'calypso',    parent:'saturn', a:_km(294720), T:1.8878, i:1.473, r:_km(_rMean(15, 12, 7)),    name:'Calypso',    tidal:true, minor:true, lead:-60 },  // Tethys L5
  { id:'helene',     parent:'saturn', a:_km(377440), T:2.7369, i:0.0,   r:_km(_rMean(22, 19, 13)),   name:'Helene',     tidal:true, minor:true, lead:60 },   // Dione L4
  // Saturn, outer: Hyperion tumbles chaotically (no tidal lock), Phoebe is a
  // captured body on a distant retrograde orbit, spinning every 0.4 days
  { id:'hyperion',   parent:'saturn', a:_km(1500930),  T:21.276609, i:0.43,  r:_km(_rMean(180, 133, 103)), name:'Hyperion', tidal:false },
  { id:'phoebe',     parent:'saturn', a:_km(12944000), T:-548,      i:174.8, r:_km(_rMean(109, 109, 102)), name:'Phoebe',   tidal:false, ecl:true },
  // Uranus
  { id:'miranda',   parent:'uranus',  a:8.711e-4, T:1.4135,  i:4.338, r:1.576e-6, name:'Miranda',   tidal:true },
  { id:'ariel',     parent:'uranus',  a:1.276e-3, T:2.5204,  i:0.041, r:3.870e-6, name:'Ariel',     tidal:true },
  { id:'umbriel',   parent:'uranus',  a:1.780e-3, T:4.1442,  i:0.128, r:3.908e-6, name:'Umbriel',   tidal:true },
  { id:'titania',   parent:'uranus',  a:2.917e-3, T:8.7059,  i:0.079, r:5.270e-6, name:'Titania',   tidal:true },
  { id:'oberon',    parent:'uranus',  a:3.910e-3, T:13.463,  i:0.068, r:5.090e-6, name:'Oberon',    tidal:true },
  // Neptune
  { id:'triton',    parent:'neptune', a:2.371e-3, T:-5.877,  i:156.8, r:9.047e-6, name:'Triton',    tidal:true },
  // Neptune, inner
  { id:'larissa',   parent:'neptune', a:_km(73548),  T:0.554654, i:0.20, r:_km(_rMean(108, 102, 84)),  name:'Larissa', tidal:true, minor:true },
  { id:'proteus',   parent:'neptune', a:_km(117647), T:1.122315, i:0.04, r:_km(_rMean(220, 208, 202)), name:'Proteus', tidal:true, minor:true },
  // Pluto (parent is a DWARF planet: see _moonParentFrame / _moonWorldPos).
  // Half Pluto's diameter; the pair is mutually tidally locked.
  { id:'charon',    parent:'pluto',   a:_km(19596),  T:6.3872,   i:0.0,  r:_km(606),                   name:'Charon',  tidal:true },
];

// Global maps, longitude 0 in the middle, built by scripts/maps/moons.py. The 1024 px
// copy loads with the page; the 4096 px one only when you go to that moon. (<id>.jpg
// are photos of the whole disc: wrapped around a ball they leave a hole at each pole.)
var MOON_MAP = { io: 1, europa: 1, ganymede: 1, callisto: 1, titan: 1, triton: 1, enceladus: 1, iapetus: 1, rhea: 1, dione: 1, tethys: 1, mimas: 1, phobos: 1, deimos: 1, ariel: 0, umbriel: 0, titania: 0, oberon: 0, miranda: 0 };
var MOON_GAIN = 0.5;                              // the maps keep the real order of brightness: Enceladus is snow, Callisto is dirt
function moonTexFile(id) { return MOON_MAP[id] != null ? 'maps/' + id + '_1k.webp' : MOON_TEX_FILE[id] || id + '.jpg'; }
// Maps that live under another file name. Charon points at a 4096 px copy: the
// 12693 px original would take about 300 MB of video memory.
var MOON_TEX_FILE = {
  epimetheus: 'epimetheus_stooke.jpg',
  phoebe: 'phoebe_grayscale.jpg',
  charon: 'charon_grayscale_2017_4k.jpg',
};
// No map at all: skip the request (it would only 404) and keep the flat color.
var MOON_NO_TEX = {
  amalthea: 1, thebe: 1, pan: 1, daphnis: 1, atlas: 1, prometheus: 1, pandora: 1,
  janus: 1, telesto: 1, calypso: 1, helene: 1, hyperion: 1, larissa: 1, proteus: 1,
};

var MOONS_BY_ID = {};
for (var _mn = 0; _mn < MOONS.length; _mn++) MOONS_BY_ID[MOONS[_mn].id] = MOONS[_mn];

// Flat-color fallbacks — Solar System Scope only ships a map for the Moon,
// every other moon texture 404s and keeps its color.
var MOON_FALLBACK = {
  io: 0xd4a843, europa: 0xc8b89a, ganymede: 0x808080, callisto: 0x808080,
  titan: 0xd4823c,
};

// ── Dwarf planets — real Kepler elements (J2000, deg / AU / days) ─────────────
// body = slug prefix for the manifest model lookup (category dwarf_planets).
// Shared with the page (classic-script global): radar.ejs converts these to
// orbitPos()-style elements and solves positions — this file never does.
var DWARF_PLANETS = [
  {
    id: 'ceres', name: 'Ceres', body: 'ceres',
    a: 2.7691, e: 0.0785, i: 10.593, node: 80.329, w: 73.115,
    M: 352.1, T: 1681.63,
    r: 3.16e-6,            // 473 km / 1.496e8
    color: 0x888880, minPx: 3,
  },
  {
    id: 'pluto', name: 'Pluto', body: 'pluto',
    a: 39.482, e: 0.2488, i: 17.14, node: 110.3, w: 113.8,
    M: 14.53, T: 90560.0,
    r: 7.94e-6,            // 1188 km / 1.496e8
    color: 0xc8b89a, minPx: 3,
  },
  // ── Trans-Neptunian dwarf planets ─────────────────────────────────────────
  // Heliocentric osculating elements, each at its OWN epoch_jd (propagated to
  // the sim epoch by radar.ejs _elemsFromEpoch, same as the comets).
  // Sources, read 2026-11-10 (JPL itself was not reachable from the build box):
  //   [S] JPL Small-Body Database elements as republished by TheSkyLive
  //   [W] Wikipedia infobox, which cites JPL SBDB
  // Cross-check: heliocentric distance on 1 Jan 2026 vs the JPL Horizons values
  // quoted in Wikipedia's list of most distant objects: Eris 95.53 vs 95.5 AU,
  // Gonggong 89.70 vs 89.7, Sedna 83.03 vs 83.0. Haumea, Makemake, Quaoar and
  // Orcus have NO independent check yet.
  // r = mean radius. Colors are artistic approximations of the published
  // spectral slopes (neutral/white vs red), not measured RGB. No shape models:
  // all render as spheres (Haumea is really a triaxial ellipsoid with a ring).
  {
    id: 'eris', name: 'Eris', body: 'eris', epoch_jd: 2460800.5,       // [S] 4 May 2025
    a: 68.05060149, e: 0.43567548, i: 43.82162477, node: 36.046036082, w: 150.714363559,
    M: 211.032077671, T: 205043.676,
    r: 7.77e-6,            // 1163 km
    color: 0xd9d9d6, minPx: 3,
  },
  {
    id: 'haumea', name: 'Haumea', body: 'haumea', epoch_jd: 2461200.5, // [S] 8 Jun 2026
    a: 43.06029024, e: 0.19444301, i: 28.20847393, node: 121.786056133, w: 240.690547251,
    M: 223.210411881, T: 103208.1173,
    r: 5.16e-6,            // 1544 km mean diameter / 2
    color: 0xd2d6da, minPx: 3,
  },
  {
    id: 'makemake', name: 'Makemake', body: 'makemake', epoch_jd: 2460600.5, // [S] 16 Oct 2024
    a: 45.38390777, e: 0.16353397, i: 29.03373563, node: 79.260520400, w: 296.753831617,
    M: 168.416838182, T: 111673.7908,
    r: 4.78e-6,            // 715 km
    color: 0xc49a7a, minPx: 3,
  },
  {
    id: 'gonggong', name: 'Gonggong', body: 'gonggong', epoch_jd: 2461000.5, // [W] 21 Nov 2025
    a: 66.895, e: 0.50318, i: 30.8664, node: 336.8401, w: 206.6442,
    M: 111.384, T: 199837.0,
    r: 4.11e-6,            // 615 km
    color: 0xb0624a, minPx: 3,
  },
  {
    id: 'quaoar', name: 'Quaoar', body: 'quaoar', epoch_jd: 2459000.5, // [W] 31 May 2020
    a: 43.694, e: 0.04106, i: 7.9895, node: 188.927, w: 147.480,
    M: 301.104, T: 105495.0,
    r: 3.67e-6,            // 1097.6 km volume-equivalent diameter / 2
    color: 0xa87860, minPx: 3,
  },
  {
    id: 'orcus', name: 'Orcus', body: 'orcus', epoch_jd: 2459000.5,   // [W] 31 May 2020
    a: 39.174, e: 0.22701, i: 20.592, node: 268.799, w: 72.310,
    M: 181.735, T: 89557.0,
    r: 3.04e-6,            // 910 km / 2
    color: 0x9aa0a8, minPx: 3,
  },
  // Sedna: heliocentric osculating elements of an a≈500 AU orbit wobble with
  // the Sun's motion about the barycenter (a = 506 AU at one epoch, 532 at
  // another), so two-body propagation is only trustworthy near the epoch. This
  // set gives perihelion in ~2075 (published: ≈ July 2076).
  {
    id: 'sedna', name: 'Sedna', body: 'sedna', epoch_jd: 2460000.5,   // [S] 24 Feb 2023
    a: 532.30647040, e: 0.85650695, i: 11.93034, node: 144.258477640, w: 310.868790093,
    M: 358.469407879, T: 4485812.0,                                  // 12,281.48 yr
    r: 3.03e-6,            // 906 km / 2 (thermal; occultation chord gives ~1025 km)
    color: 0xb4553c, minPx: 3,
  },
];

// ── Comets — fallback Kepler elements; the page replaces them with the N-body
// trajectory (JPL SBDB orbit + non-gravitational forces, DE421) once
// /data/ephem.json loads ───────────────────────────────────────────────────
// The page (radar.ejs _elemsFromEpoch) propagates M from epoch_jd to the sim
// epoch, so Halley (epoch 2061, near perihelion) correctly sits near aphelion
// in 2026. body = manifest slug prefix; tail_color tints the dust tail (the
// ion tail is a fixed blue-white). Physical radii are REAL (AU) — the prompt's
// r were the km/1e6 inflation again (Halley 5.5e-6 AU ≈ 823 km), kept fixed.
var COMETS = [
  {
    id: 'halley', name: '1P/Halley', short: '1P/Halley', body: 'halley',
    epoch_jd: 2474040.5,                     // 4 Aug 2061, perihelion 28 Jul 2061
    a: 17.737, e: 0.96658, i: 161.96, node: 59.396, w: 112.05, M: 0.07323,
    T: 27255.0, r: 3.68e-8, color: 0x8899aa, tail_color: 0xaabbff, minPx: 2.5, // ~5.5 km
  },
  {
    id: 'churyumov', name: '67P/Churyumov-Gerasimenko', short: '67P/C-G',
    body: 'churyumov-gerasimenko', epoch_jd: 2451545.0,
    a: 3.463, e: 0.6411, i: 7.04, node: 50.147, w: 12.783, M: 342.0,
    T: 2354.0, r: 1.34e-8, color: 0x777766, tail_color: 0xffeeaa, minPx: 2.5, // ~2.0 km
  },
  {
    id: 'hartley2', name: '103P/Hartley 2', short: '103P/Hartley',
    body: 'hartley_2', epoch_jd: 2451545.0,
    a: 3.475, e: 0.6943, i: 13.61, node: 219.76, w: 181.0, M: 30.0,
    T: 2365.0, r: 3.9e-9, color: 0x666655, tail_color: 0xffffcc, minPx: 2.5,  // ~0.58 km
  },
  {
    id: 'tempel1', name: '9P/Tempel 1', short: '9P/Tempel',
    body: 'tempel_1', epoch_jd: 2451545.0,
    a: 3.123, e: 0.5175, i: 10.47, node: 68.94, w: 178.9, M: 346.0,
    T: 2016.0, r: 2.0e-8, color: 0x665544, tail_color: 0xffddaa, minPx: 2.5,  // ~3.0 km
  },
  {
    id: 'wild2', name: '81P/Wild 2', short: '81P/Wild',
    body: 'wild_2', epoch_jd: 2451545.0,
    a: 3.451, e: 0.5362, i: 3.24, node: 136.07, w: 47.0, M: 87.0,
    T: 2348.0, r: 1.37e-8, color: 0x554433, tail_color: 0xffcc88, minPx: 2.5, // ~2.05 km
  },
];

// Comet activity follows water-ice sublimation: the Marsden-Sekanina-Yeomans
// g(r) curve (1 at 1 AU, a few % at 3 AU, gone by ~4 AU), the same function
// JPL's non-gravitational orbit fits use. Q1 = water production at 1 AU
// (molecules/s), order-of-magnitude values from spacecraft and ground-based
// measurements; tail and coma sizes scale with sqrt(Q), anchored to Halley
// in 1986 (ion tail ~0.5 AU, coma ~2.5e5 km).
// Polar flattening f = (Req − Rpol)/Req (NASA NSSDCA planetary fact sheets)
var FLATTENING = { mercury: 0.0009, venus: 0, earth: 0.00335, mars: 0.00589,
  jupiter: 0.06487, saturn: 0.09796, uranus: 0.02293, neptune: 0.0171 };
// Ring systems besides Saturn's: [inner km, outer km, opacity, color], R = equatorial
// radius (NASA NSSDCA Jovian, Uranian and Neptunian ring fact sheets)
var FAINT_RINGS = {
  jupiter: { R: 71492, bands: [[89400, 123000, 0.035, '#9a8670'], [122500, 129000, 0.09, '#b59f84'],
                               [129000, 182000, 0.015, '#9a8670'], [129000, 226000, 0.01, '#9a8670']] },
  uranus:  { R: 25559, bands: [[41837, 51149, 0.05, '#8d969e'], [51099, 51199, 0.35, '#b8c0c6'],
                               [66100, 69900, 0.015, '#8d969e'], [86000, 103000, 0.012, '#8a9db0']] },
  neptune: { R: 24764, bands: [[40900, 42900, 0.04, '#8d969e'], [53140, 53260, 0.22, '#b8c0c6'],
                               [53200, 57200, 0.02, '#8d969e'], [62915, 62950, 0.28, '#b8c0c6']] },
};
var COMET_ACTIVE_AU = 3.4;                 // g(r) < 1 % beyond: nothing shown
function cometG(r) {
  var x = r / 2.808;
  return 0.1112620426 * Math.pow(x, -2.15) * Math.pow(1 + Math.pow(x, 5.093), -4.6142);
}
var COMET_Q1 = { halley: 5e29, churyumov: 2.5e28, hartley2: 1.2e28, tempel1: 2.5e28, wild2: 3e28 };

// ── Moon ephemerides ─────────────────────────────────────────────────────────
// Earth's Moon and Io, Europa, Ganymede, Callisto come from astronomy-engine
// (ELP/MPP02 truncated, Lieske E5 theory). Every other moon follows the JPL
// mean orbital elements (ssd.jpl.nasa.gov/sats/elem, epoch 2000-01-01.5 TDB):
//   a km, e, w (deg), M (deg), i (deg), node (deg), P (sidereal period, d),
//   Pw / Pn (apsidal / nodal precession period, yr), ra/dec: pole of the
//   reference plane in ICRF (Laplace plane, or the planet's equator).
// The node is counted from where that plane crosses the ICRF equator. Apses
// advance and nodes regress (advance for retrograde orbits), at the published
// rates; Hyperion's apse regresses (4:3 resonance with Titan).
// Checked against JPL Horizons on 2026-12-16 and 2027-12-16: every moon within
// 0.8° of its true position, most within 0.1° (Daphnis anchored to 2016-2017,
// the last Cassini-era ephemeris).
var _URANUS_POLE = [77.311, 15.175];     // orbital-angular-momentum pole (moons orbit this way)
var _NEPTUNE_POLE = [299.36, 43.46], _PLUTO_POLE = [132.993, -6.163];
var MOON_ELEMS = {
  phobos:     { a: 9375,    e: 0.015, w: 216.3, M: 189.7, i: 1.1,   node: 169.2, P: 0.3187,    Pw: 1.1,     Pn: 2.3,      ra: 317.7, dec: 52.9 , u0: 136.0642, nu: 1130.260737992, ud0: 9845.5,
                osc: { d0: 9845.5, a: 9378.4, e: 0.015381, i: 1.0684, node: 201.0595, w: 149.0263 } },
  deimos:     { a: 23457,   e: 0.000, w: 0.0,   M: 205.0, i: 1.8,   node: 54.3,  P: 1.2625,    Pw: 0,       Pn: 56.2,     ra: 316.6, dec: 53.5 , u0: 299.2627, nu: 285.17934242, ud0: 9845.5 },
  amalthea:   { a: 181400,  e: 0.003, w: 180.1, M: 310.6, i: 0.4,   node: 282.9, P: 0.499918,  Pw: 0.196,   Pn: 0.393,    ra: 268.1, dec: 64.5 , u0: 333.7451, nu: 722.18056118, ud0: 9845.5 },
  thebe:      { a: 221900,  e: 0.018, w: 26.6,  M: 182.1, i: 1.1,   node: 340.4, P: 0.676105,  Pw: 0.398,   Pn: 0.797,    ra: 268.1, dec: 64.5 , u0: 129.9431, nu: 533.950491001, ud0: 9845.5 },
  mimas:      { a: 186000,  e: 0.020, w: 160.4, M: 275.3, i: 1.6,   node: 66.2,  P: 0.942422,  Pw: 0.493,   Pn: 0.986,    ra: 40.6,  dec: 83.5 , u0: 71.0978, nu: 382.994797136, ud0: 9845.5,
                osc: { d0: 9845.5, a: 186003.7, e: 0.017146, i: 1.5508, node: 53.73, w: 222.4376 } },
  enceladus:  { a: 238400,  e: 0.005, w: 119.5, M: 57.0,  i: 0.0,   node: 0.0,   P: 1.370218,  Pw: 2.916,   Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 308.6302, nu: 262.732794857, ud0: 9845.5 },
  tethys:     { a: 295000,  e: 0.001, w: 335.3, M: 0.0,   i: 1.1,   node: 273.0, P: 1.887802,  Pw: 0.005,   Pn: 4.982,    ra: 40.6,  dec: 83.5 , u0: 181.4806, nu: 190.895454175, ud0: 9845.5 },
  dione:      { a: 377700,  e: 0.002, w: 116.0, M: 212.0, i: 0.0,   node: 0.0,   P: 2.736916,  Pw: 11.698,  Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 283.745, nu: 131.53621949, ud0: 9845.5 },
  rhea:       { a: 527200,  e: 0.001, w: 44.3,  M: 31.5,  i: 0.3,   node: 133.7, P: 4.517503,  Pw: 33.939,  Pn: 35.775,   ra: 40.6,  dec: 83.5 , u0: 112.2082, nu: 79.717699739, ud0: 9845.5,
                osc: { d0: 9845.5, a: 527241.6, e: 0.001335, i: 0.2992, node: 88.2954, w: 113.9169 } },
  titan:      { a: 1221900, e: 0.029, w: 78.3,  M: 11.7,  i: 0.3,   node: 78.6,  P: 15.945448, Pw: 346.680, Pn: 687.370,  ra: 36.4,  dec: 84.0 , u0: 160.172, nu: 22.578418945, ud0: 9845.5,
                osc: { d0: 9845.5, a: 1221953.3, e: 0.02878, i: 0.3495, node: 13.1746, w: 208.9744 } },
  hyperion:   { a: 1481500, e: 0.105, w: 214.0, M: 122.9, i: 0.6,   node: 87.1,  P: 21.276658, Pw: -20.843, Pn: 257.625,  ra: 40.2,  dec: 83.6 , u0: 327.3191, nu: 16.967069657, ud0: 9845.5,
                osc: { d0: 9845.5, a: 1485270.7, e: 0.093201, i: 0.9179, node: 219.8923, w: 244.7369 } },
  iapetus:    { a: 3561700, e: 0.028, w: 254.5, M: 74.8,  i: 7.6,   node: 86.5,  P: 79.331002, Pw: 1662.9,  Pn: 3130.302, ra: 288.7, dec: 78.9 , u0: 166.8111, nu: 4.538346826, ud0: 9845.5,
                osc: { d0: 9845.5, a: 3564072.6, e: 0.028602, i: 7.5359, node: 71.8643, w: 280.6945 } },
  phoebe:     { a: 12929400,e: 0.164, w: 240.3, M: 308.0, i: 175.2, node: 192.7, P: 550.30391, Pw: 468.321, Pn: 741.483,  ra: 276.0, dec: 67.5 , u0: 10.5665, nu: 0.65462968, ud0: 9845.5,
                osc: { d0: 9845.5, a: 12906130.4, e: 0.167314, i: 175.08, node: 254.5036, w: 0.7322 } },
  janus:      { a: 151500,  e: 0.007, w: 11.1,  M: 111.7, i: 0.2,   node: 159.9, P: 0.697353,  Pw: 0.240,   Pn: 0.482,    ra: 40.6,  dec: 83.5 , u0: 321.781, nu: 518.31509389, ud0: 9845.5 },
  epimetheus: { a: 151400,  e: 0.020, w: 96.3,  M: 197.2, i: 0.3,   node: 189.8, P: 0.697012,  Pw: 0.240,   Pn: 0.482,    ra: 40.6,  dec: 83.5 , u0: 11.5429, nu: 518.562989685, ud0: 9845.5 },
  atlas:      { a: 137700,  e: 0.001, w: 82.3,  M: 289.1, i: 0.0,   node: 0.0,   P: 0.604602,  Pw: 0.342,   Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 34.6523, nu: 595.356256049, ud0: 9845.5 },
  prometheus: { a: 139400,  e: 0.002, w: 341.9, M: 135.4, i: 0.0,   node: 0.0,   P: 0.615878,  Pw: 0.357,   Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 259.3709, nu: 584.329581561, ud0: 9845.5 },
  pandora:    { a: 141700,  e: 0.004, w: 217.9, M: 123.9, i: 0.0,   node: 0.0,   P: 0.631369,  Pw: 0.379,   Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 319.4184, nu: 569.823699499, ud0: 9845.5 },
  pan:        { a: 133600,  e: 0.000, w: 0.0,   M: 146.6, i: 0.0,   node: 0.0,   P: 0.575051,  Pw: 0,       Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 182.0243, nu: 626.031732672, ud0: 9845.5 },
  daphnis:    { a: 136500,  e: 0.000, w: 0.0,   M: 153.6, i: 0.0,   node: 0.0,   P: 0.594080,  Pw: 0,       Pn: 0,        ra: 40.6,  dec: 83.5 , u0: 283.8667, nu: 605.978758027, ud0: 6194.5 },
  telesto:    { a: 295000,  e: 0.001, w: 66.2,  M: 360.0, i: 1.2,   node: 242.1, P: 1.887802,  Pw: 0.005,   Pn: 4.982,    ra: 40.6,  dec: 83.5 , u0: 271.0792, nu: 190.902472566, ud0: 9845.5 },
  calypso:    { a: 295000,  e: 0.001, w: 221.6, M: 0.0,   i: 1.5,   node: 326.6, P: 1.887803,  Pw: 0.005,   Pn: 4.983,    ra: 40.6,  dec: 83.5 , u0: 70.9092, nu: 190.876192613, ud0: 9845.5 },
  helene:     { a: 377600,  e: 0.007, w: 194.3, M: -64.5, i: 0.2,   node: 260.8, P: 2.736916,  Pw: 5.825,   Pn: 11.707,   ra: 40.6,  dec: 83.5 , u0: 200.3389, nu: 131.588770361, ud0: 9845.5 },
  miranda:    { a: 129846,  e: 0.001, w: 154.8, M: 73.0,  i: 4.4,   node: 100.9, P: 1.413479,  Pw: 8.939,   Pn: 17.787,   pole: _URANUS_POLE , u0: 210.6468, nu: 254.748131052, ud0: 9845.5 },
  ariel:      { a: 190929,  e: 0.001, w: 9.6,   M: 193.5, i: 0.0,   node: 0.0,   P: 2.520379,  Pw: 28.901,  Pn: 0,        pole: _URANUS_POLE , u0: 331.5714, nu: 142.835537531, ud0: 9845.5 },
  umbriel:    { a: 265986,  e: 0.004, w: 183.4, M: 253.0, i: 0.1,   node: 174.8, P: 4.144177,  Pw: 64.126,  Pn: 129.945,  pole: _URANUS_POLE , u0: 58.6288, nu: 86.876295774, ud0: 9845.5 },
  titania:    { a: 436298,  e: 0.002, w: 184.0, M: 68.1,  i: 0.1,   node: 29.5,  P: 8.705869,  Pw: 579.928, Pn: 1644.649, pole: _URANUS_POLE , u0: 223.2873, nu: 41.351505452, ud0: 9845.5 },
  oberon:     { a: 583511,  e: 0.002, w: 132.2, M: 143.6, i: 0.1,   node: 76.8,  P: 13.463237, Pw: 158.604, Pn: 192.798,  pole: _URANUS_POLE , u0: 69.7519, nu: 26.744562077, ud0: 9845.5 },
  triton:     { a: 354800,  e: 0.000, w: 0.0,   M: 63.0,  i: 157.3, node: 177.7, P: 5.8792,    Pw: 675.2,   Pn: 299.4,    pole: _NEPTUNE_POLE , u0: 181.0764, nu: 61.260398866, ud0: 9845.5,
                osc: { d0: 9845.5, a: 354767.7, e: 0.000132, i: 156.823, node: 191.9884, w: 112.3548 } },
  larissa:    { a: 73600,   e: 0.001, w: 222.0, M: 215.1, i: 0.2,   node: 317.4, P: 0.5549,    Pw: 1.3,     Pn: 2.5,      pole: _NEPTUNE_POLE , u0: 228.3021, nu: 649.448866242, ud0: 9845.5 },
  proteus:    { a: 117700,  e: 0.001, w: 357.2, M: 297.4, i: 0.6,   node: 355.5, P: 1.1229,    Pw: 6.5,     Pn: 13.1,     pole: _NEPTUNE_POLE , u0: 117.3499, nu: 320.840960908, ud0: 9845.5 },
  charon:     { a: 19600,   e: 0.000, w: 0.0,   M: 304.1, i: 0.0,   node: 0.0,   P: 6.387222,  Pw: 0,       Pn: 0,        pole: _PLUTO_POLE , u0: 101.4006, nu: 56.362570174, ud0: 9845.5 },
};
var MOON_AE = { moon: 1, io: 1, europa: 1, ganymede: 1, callisto: 1 };
var _GM_PARENT = { earth: 8.997011390199871e-10, jupiter: 2.825345909524226e-7 };   // AU^3/d^2 (DE421)

// Reference-plane frame (ecliptic axes): x = node on the ICRF equator, z = pole
var _moonFrameCache = {};
function moonFrame(data) {
  if (_moonFrameCache[data.id]) return _moonFrameCache[data.id];
  var me = MOON_ELEMS[data.id], c = Math.cos(_ICRF_OBL), s = Math.sin(_ICRF_OBL), D2R = Math.PI / 180, f;
  if (me) {
    var ra = (me.pole ? me.pole[0] : me.ra) * D2R, dec = (me.pole ? me.pole[1] : me.dec) * D2R;
    var ecl = function (x, y, z) { return [x, c * y + s * z, -s * y + c * z]; };
    var p = ecl(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec));
    var n = ecl(-Math.sin(ra), Math.cos(ra), 0);
    f = { node: n, east: [p[1] * n[2] - p[2] * n[1], p[2] * n[0] - p[0] * n[2], p[0] * n[1] - p[1] * n[0]], pole: p };
  } else if (data.id === 'moon') {
    f = { node: [1, 0, 0], east: [0, 1, 0], pole: [0, 0, 1] };          // ecliptic
  } else {
    f = iauPoleFrame(data.parent, SIM_EPOCH_D_TT);                       // Galileans: Jupiter's equator
  }
  _moonFrameCache[data.id] = f;
  return f;
}

// Elements at d days from J2000 (TT): {a (AU), e, i, node, w, M} in radians,
// angles in the moon's reference plane. Moons with `osc` take their shape and
// orientation from JPL Horizons osculating elements at osc.d0 (2026-12-16)
// instead of the 2000 mean elements; u0/nu/ud0 anchor the phase (mean
// argument of latitude u0 at ud0, rate nu deg/day) to Horizons positions a
// year apart, which the 4-digit periods of the mean-element table cannot do.
function moonElementsAt(data, d) {
  var me = MOON_ELEMS[data.id], D2R = Math.PI / 180;
  var b = me.osc || me, dd = d - (me.osc ? me.osc.d0 : 0);
  var cosI = Math.cos(b.i * D2R);
  var nodeRate = me.Pn ? -(cosI >= 0 ? 1 : -1) * 360 / (me.Pn * 365.25) : 0;
  var wRate = me.Pw ? 360 / (me.Pw * 365.25) : 0;
  var node = b.node + nodeRate * dd, w = b.w + wRate * dd;
  var uM = me.u0 != null ? me.u0 + me.nu * (d - me.ud0)
                         : me.w + me.M + (360 / me.P - cosI * nodeRate) * d;
  return { a: _km(b.a), e: b.e, i: b.i * D2R, node: node * D2R, w: w * D2R, M: (uM - w) * D2R };
}
function _moonPointFromElements(f, el, E, out) {
  var cO = Math.cos(el.node), sO = Math.sin(el.node), cw = Math.cos(el.w), sw = Math.sin(el.w);
  var ci = Math.cos(el.i), si = Math.sin(el.i);
  var x = el.a * (Math.cos(E) - el.e), y = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  // in the reference-plane frame
  var px = (cO * cw - sO * sw * ci) * x + (-cO * sw - sO * cw * ci) * y;
  var py = (sO * cw + cO * sw * ci) * x + (-sO * sw + cO * cw * ci) * y;
  var pz = (sw * si) * x + (cw * si) * y;
  out.x = f.node[0] * px + f.east[0] * py + f.pole[0] * pz;
  out.y = f.node[1] * px + f.east[1] * py + f.pole[1] * pz;
  out.z = f.node[2] * px + f.east[2] * py + f.pole[2] * pz;
  return out;
}
function _keplerE(M, e) {
  var E = M;
  for (var k = 0; k < 30; k++) { var dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E)); E -= dE; if (Math.abs(dE) < 1e-13) break; }
  return E;
}
// astronomy-engine state of an AE moon relative to its parent (ecliptic AU, AU/d)
var _aeTime = { d: NaN, t: null, jup: null };
function _aeAt(d) {
  if (_aeTime.d !== d) { _aeTime.d = d; _aeTime.t = Astronomy.AstroTime.FromTerrestrialTime(d); _aeTime.jup = null; }
  return _aeTime.t;
}
function _eqjToEcl(v) {
  var c = Math.cos(_ICRF_OBL), s = Math.sin(_ICRF_OBL);
  return { x: v.x, y: c * v.y + s * v.z, z: -s * v.y + c * v.z };
}
function _aeMoonState(id, d) {
  var t = _aeAt(d), sv;
  if (id === 'moon') sv = Astronomy.GeoMoonState(t);
  else { if (!_aeTime.jup) _aeTime.jup = Astronomy.JupiterMoons(t); sv = _aeTime.jup[id]; }
  var p = _eqjToEcl({ x: sv.x, y: sv.y, z: sv.z }), v = _eqjToEcl({ x: sv.vx, y: sv.vy, z: sv.vz });
  return { x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z };
}

// Offset of a moon from its parent at simTime (days from the sim epoch, UTC
// clock): ecliptic AU. .angle is its longitude in its own plane frame (the
// tidal lock turns the near side toward the parent with it).
function moonLocalPos(data, simTime) {
  var d = SIM_EPOCH_D_TT + simTime, out;
  if (MOON_AE[data.id] && typeof Astronomy !== 'undefined') {
    var st = _aeMoonState(data.id, d);
    out = { x: st.x, y: st.y, z: st.z };
  } else if (MOON_ELEMS[data.id]) {
    var el = moonElementsAt(data, d);
    out = _moonPointFromElements(moonFrame(data), el, _keplerE(el.M, el.e), {});
  } else {
    out = { x: 0, y: 0, z: 0 };
  }
  var f = moonFrame(data);
  out.angle = Math.atan2(out.x * f.east[0] + out.y * f.east[1] + out.z * f.east[2],
                         out.x * f.node[0] + out.y * f.node[1] + out.z * f.node[2]);
  return out;
}

// The moon's plane frame as a THREE quaternion (mesh pole + tidal lock)
var _moonQuatCache = {};
function moonPlaneQuat(data) {
  if (_moonQuatCache[data.id]) return _moonQuatCache[data.id];
  if (typeof THREE === 'undefined') return null;
  var f = moonFrame(data);
  var m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(f.node[0], f.node[1], f.node[2]),
    new THREE.Vector3(f.east[0], f.east[1], f.east[2]),
    new THREE.Vector3(f.pole[0], f.pole[1], f.pole[2]));
  _moonQuatCache[data.id] = new THREE.Quaternion().setFromRotationMatrix(m);
  return _moonQuatCache[data.id];
}

// Orbit ring of a moon at simTime: N points of its current ellipse (JPL
// elements), or of the osculating ellipse of its astronomy-engine state.
function moonOrbitRing(data, simTime, N, pts) {
  var d = SIM_EPOCH_D_TT + simTime, f = moonFrame(data), el, op = {}, k;
  if (MOON_AE[data.id] && typeof Astronomy !== 'undefined') {
    var st = _aeMoonState(data.id, d), mu = _GM_PARENT[data.parent];
    var r = Math.hypot(st.x, st.y, st.z), v2 = st.vx * st.vx + st.vy * st.vy + st.vz * st.vz;
    var hx = st.y * st.vz - st.z * st.vy, hy = st.z * st.vx - st.x * st.vz, hz = st.x * st.vy - st.y * st.vx;
    var h = Math.hypot(hx, hy, hz), rv = st.x * st.vx + st.y * st.vy + st.z * st.vz;
    var ex = ((v2 - mu / r) * st.x - rv * st.vx) / mu, ey = ((v2 - mu / r) * st.y - rv * st.vy) / mu, ez = ((v2 - mu / r) * st.z - rv * st.vz) / mu;
    var e = Math.hypot(ex, ey, ez), a = 1 / (2 / r - v2 / mu);
    var P = e > 1e-9 ? [ex / e, ey / e, ez / e] : [st.x / r, st.y / r, st.z / r];
    var W = [hx / h, hy / h, hz / h];
    var Q = [W[1] * P[2] - W[2] * P[1], W[2] * P[0] - W[0] * P[2], W[0] * P[1] - W[1] * P[0]];
    var b = a * Math.sqrt(Math.max(0, 1 - e * e));
    for (k = 0; k < N; k++) {
      var E = k / N * 2 * Math.PI, x = a * (Math.cos(E) - e), y = b * Math.sin(E);
      pts[k * 3] = P[0] * x + Q[0] * y; pts[k * 3 + 1] = P[1] * x + Q[1] * y; pts[k * 3 + 2] = P[2] * x + Q[2] * y;
    }
    return pts;
  }
  if (!MOON_ELEMS[data.id]) return pts;
  el = moonElementsAt(data, d);
  for (k = 0; k < N; k++) {
    _moonPointFromElements(f, el, k / N * 2 * Math.PI, op);
    pts[k * 3] = op.x; pts[k * 3 + 1] = op.y; pts[k * 3 + 2] = op.z;
  }
  return pts;
}

// Star color from B−V: Ballesteros (2012) temperature, then a blackbody
// RGB fit, half-mixed with white (the eye sees stars barely tinted)
function _bvToRgb(bv) {
  if (!isFinite(bv)) bv = 0.6;
  var T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)), t = T / 100, r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : (t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307);
  var c = function (v) { return 0.5 + 0.5 * Math.max(0, Math.min(255, v)) / 255; };
  return [c(r), c(g), c(b)];
}

/* ── Seeded PRNG + string hash (deterministic asteroid shapes) ───────────── */

function _mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function _hashString(str) {
  var h = 5381;
  for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return h >>> 0;
}

/* ── Inline 3D simplex noise (Gustavson variant, seeded permutation) ─────── */

function _makeSimplex3D(rand) {
  var grad3 = [
    [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
    [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
    [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
  ];
  var p = new Uint8Array(256);
  for (var i = 0; i < 256; i++) p[i] = i;
  for (var j = 255; j > 0; j--) {
    var k = (rand() * (j + 1)) | 0;
    var tmp = p[j]; p[j] = p[k]; p[k] = tmp;
  }
  var perm = new Uint8Array(512), permMod12 = new Uint8Array(512);
  for (var m = 0; m < 512; m++) { perm[m] = p[m & 255]; permMod12[m] = perm[m] % 12; }

  var F3 = 1 / 3, G3 = 1 / 6;
  return function noise3D(xin, yin, zin) {
    var n0, n1, n2, n3;
    var s = (xin + yin + zin) * F3;
    var i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    var t = (i + j + k) * G3;
    var x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    var i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0)      { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else               { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else {
      if (y0 < z0)       { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
      else if (x0 < z0)  { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
      else               { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    }
    var x1 = x0 - i1 + G3,     y1 = y0 - j1 + G3,     z1 = z0 - k1 + G3;
    var x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    var x3 = x0 - 1 + 3 * G3,  y3 = y0 - 1 + 3 * G3,  z3 = z0 - 1 + 3 * G3;
    var ii = i & 255, jj = j & 255, kk = k & 255;
    var gi0 = permMod12[ii + perm[jj + perm[kk]]];
    var gi1 = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]];
    var gi2 = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]];
    var gi3 = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]];
    var t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0, g;
    if (t0 < 0) n0 = 0; else { t0 *= t0; g = grad3[gi0]; n0 = t0 * t0 * (g[0] * x0 + g[1] * y0 + g[2] * z0); }
    var t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 < 0) n1 = 0; else { t1 *= t1; g = grad3[gi1]; n1 = t1 * t1 * (g[0] * x1 + g[1] * y1 + g[2] * z1); }
    var t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 < 0) n2 = 0; else { t2 *= t2; g = grad3[gi2]; n2 = t2 * t2 * (g[0] * x2 + g[1] * y2 + g[2] * z2); }
    var t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 < 0) n3 = 0; else { t3 *= t3; g = grad3[gi3]; n3 = t3 * t3 * (g[0] * x3 + g[1] * y3 + g[2] * z3); }
    return 32 * (n0 + n1 + n2 + n3);
  };
}

/* ── Procedural asteroid mesh — deterministic per designation ────────────── */

// 4 shape archetypes picked by seed%4 — matches the rock-texture set choice
// (stretch = per-axis elongation applied after the noise displacement)
var NEO_SHAPE_ARCHETYPES = [
  { stretch: [1.0, 1.0, 1.0] },   // 0 near-spherical rubble pile — Bennu-like
  { stretch: [1.6, 1.0, 1.0] },   // 1 elongated along X — Eros-like
  { stretch: [1.0, 1.0, 0.7] },   // 2 flattened along Z — Apophis-like
  { stretch: [1.0, 1.0, 1.0], asym: true }, // 3 irregular: rougher +X hemisphere
];

function generateAsteroidGeometry(seed, detail) {
  var rand    = _mulberry32(seed);
  var noise3D = _makeSimplex3D(rand);
  var geo     = new THREE.IcosahedronGeometry(1, detail == null ? 3 : detail);
  var pos     = geo.attributes.position;
  var v       = new THREE.Vector3();
  var FREQ    = 1.7;
  var arche   = NEO_SHAPE_ARCHETYPES[(seed >>> 0) % NEO_SHAPE_ARCHETYPES.length];
  var st      = arche.stretch;
  // Non-indexed geometry: duplicated verts share the same position, and the
  // displacement is a pure function of position — so seams stay watertight.
  for (var i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    // 3 noise octaves — large lobes, medium lumps, fine surface detail
    var n = 0.30 * noise3D(v.x * FREQ, v.y * FREQ, v.z * FREQ)
          + 0.12 * noise3D(v.x * FREQ * 2.3, v.y * FREQ * 2.3, v.z * FREQ * 2.3)
          + 0.04 * noise3D(v.x * FREQ * 5.1, v.y * FREQ * 5.1, v.z * FREQ * 5.1);
    // Asymmetric archetype: one hemisphere gets an extra aggressive octave
    if (arche.asym && v.x > 0) {
      n += v.x * 0.18 * noise3D(v.x * FREQ * 3.1 + 7.7, v.y * FREQ * 3.1 + 7.7, v.z * FREQ * 3.1 + 7.7);
    }
    var r = 1 + n;
    pos.setXYZ(i, v.x * r * st[0], v.y * r * st[1], v.z * r * st[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

/* ── NASA shape models (GLB, public domain — VTAD) ───────────────────────── */

// numeric designation → model file in /assets/models/<key>.glb
// (fetched by scripts/downloadAsteroidModels.js; missing files simply fall
// back to the procedural archetypes below)
var MODEL_MAP = {
  '99942':  'apophis',   // Apophis
  '101955': 'bennu',     // Bennu
  '433':    'eros',      // Eros
  '25143':  'itokawa',   // Itokawa
  '162173': 'ryugu',     // Ryugu
  '65803':  'didymos',   // Didymos
  '4179':   'toutatis_radar-based_hi-res',  // Toutatis (manifest import)
  // Manifest-imported shape models (scripts/convertAndImport.js — slugs ARE
  // the .glb basenames in /assets/models/)
  '1862':   'apollo_model_1',              // Apollo
  '1036':   'ganymed_model_1',             // Ganymed
  '4769':   'castalia_radar-based',        // Castalia
  '6489':   'golevka_radar-based',         // Golevka
  '1620':   'geographos_radar-based_mid-res', // Geographos
  '2100':   'ra-shalom_radar-based',       // Ra-Shalom
};

// #repr-notice text when a real NASA shape model is on screen
var MODEL_NOTICE = {
  apophis:  'Shape from NASA, measured by radar',
  bennu:    'Shape from NASA, seen by OSIRIS-REx in 2019',
  eros:     'Shape from NASA, seen by NEAR Shoemaker in 2000',
  itokawa:  'Shape from NASA, seen by Hayabusa in 2005',
  ryugu:    'Shape from NASA, seen by Hayabusa2 in 2018',
  didymos:  'Shape from NASA, seen by DART and radar in 2022',
  toutatis: 'Shape from NASA, measured by radar',
};

// Fallback notice for manifest models without a curated credit line
var MODEL_NOTICE_DEFAULT = 'Shape measured by radar or from its changing brightness';

function _modelKeyFor(designation, name) {
  var d = String(designation || '').trim();
  var m = /^\(?(\d+)\)?/.exec(d);
  if (m && MODEL_MAP[m[1]]) return MODEL_MAP[m[1]];
  // Whole-word name match ("(101955) Bennu" → bennu)
  var n = ' ' + String(name || d).toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
  for (var key in MODEL_NOTICE) {
    if (n.indexOf(' ' + key + ' ') !== -1) return key;
  }
  return null;
}

/* ── 8 procedural asteroid archetypes (seed-picked, deterministic) ───────── */

var ASTEROID_ARCHETYPES = [
  { stretch: [1.00, 1.00, 1.00], amp: 0.30, freq: 1.6, craters: 3 },               // 1 rubble-pile sphere
  { stretch: [1.85, 0.85, 0.75], amp: 0.22, freq: 1.3, craters: 2 },               // 2 elongated, Eros-like
  { stretch: [1.00, 1.00, 1.00], amp: 0.48, freq: 2.3, craters: 1 },               // 3 heavily lumped
  { stretch: [1.25, 1.05, 0.70], amp: 0.28, freq: 1.8, craters: 4 },               // 4 flattened, cratered
  { stretch: [1.45, 1.15, 0.90], amp: 0.34, freq: 1.1, craters: 2 },               // 5 broad irregular
  { stretch: [1.00, 0.92, 0.88], amp: 0.16, freq: 2.9, craters: 2, equator: 0.16 },// 6 spinning-top, Bennu-like
  { stretch: [2.30, 0.75, 0.70], amp: 0.26, freq: 1.5, craters: 2, waist: 0.22 },  // 7 contact-binary
  { stretch: [1.10, 1.10, 0.80], amp: 0.40, freq: 2.0, craters: 5 },               // 8 battered oblate
];

function generateArchetypeGeometry(seed, detail) {
  var arche   = ASTEROID_ARCHETYPES[(seed >>> 0) % ASTEROID_ARCHETYPES.length];
  var rand    = _mulberry32(seed);
  var noise3D = _makeSimplex3D(rand);

  var craters = [];
  for (var c = 0; c < arche.craters; c++) {
    var u = rand() * 2 - 1, ph = rand() * Math.PI * 2, sq = Math.sqrt(1 - u * u);
    craters.push({
      x: sq * Math.cos(ph), y: sq * Math.sin(ph), z: u,
      size: 0.20 + rand() * 0.45,                  // extent in 1−cos(angle) space
      depth: 0.06 + rand() * 0.12,
    });
  }

  var geo = new THREE.IcosahedronGeometry(1, detail == null ? 3 : detail);
  var pos = geo.attributes.position;
  var v   = new THREE.Vector3();
  var f   = arche.freq;
  var maxR = 0;
  // Displacement is a pure function of position, so duplicated verts of the
  // non-indexed geometry stay watertight (same rule as generateAsteroidGeometry).
  for (var i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    var n = noise3D(v.x * f, v.y * f, v.z * f)
          + 0.50 * noise3D(v.x * f * 2.1, v.y * f * 2.1, v.z * f * 2.1)
          + 0.25 * noise3D(v.x * f * 4.3, v.y * f * 4.3, v.z * f * 4.3);
    var r = 1 + n * arche.amp * 0.7;
    for (var k = 0; k < craters.length; k++) {
      var cr = craters[k];
      var d = 1 - (v.x * cr.x + v.y * cr.y + v.z * cr.z);
      if (d < cr.size) {
        var t = 1 - d / cr.size;
        r -= cr.depth * t * t * (3 - 2 * t);       // smoothstep bowl
      }
    }
    if (arche.equator) r += arche.equator * (1 - Math.abs(v.z)) * 0.9;
    if (arche.waist)   r -= arche.waist * Math.exp(-Math.pow(v.x * 2.2, 2));
    var px = v.x * r * arche.stretch[0];
    var py = v.y * r * arche.stretch[1];
    var pz = v.z * r * arche.stretch[2];
    pos.setXYZ(i, px, py, pz);
    var rr = px * px + py * py + pz * pz;
    if (rr > maxR) maxR = rr;
  }
  // Normalize to unit max radius so callers can scale in world units directly
  maxR = Math.sqrt(maxR) || 1;
  for (var j = 0; j < pos.count; j++) {
    pos.setXYZ(j, pos.getX(j) / maxR, pos.getY(j) / maxR, pos.getZ(j) / maxR);
  }
  geo.computeVertexNormals();
  return geo;
}

/* ── Procedural PBR rock textures (canvas-generated, zero external files) ── */

function generateRockTexture(seed, resolution) {
  var res     = resolution || 512;
  var rand    = _mulberry32((seed ^ 0x5f3759df) >>> 0);
  var noise3D = _makeSimplex3D(rand);

  // Sample on a cylinder so u wraps seamlessly around the mesh
  function fbm(u, v, oct, baseFreq, zoff) {
    var a = u * Math.PI * 2;
    var cx = Math.cos(a), sx = Math.sin(a);
    var sum = 0, amp = 1, norm = 0, fr = baseFreq;
    for (var o = 0; o < oct; o++) {
      sum += amp * noise3D(cx * fr, sx * fr, v * fr * 2.2 + zoff);
      norm += amp; amp *= 0.5; fr *= 2.03;
    }
    return sum / norm;                             // ≈ [−1, 1]
  }

  // Height field first — shared by albedo shading and the normal map
  var h   = new Float32Array(res * res);
  var inv = 1 / res;
  var x, y, i;
  for (y = 0; y < res; y++) {
    for (x = 0; x < res; x++) {
      h[y * res + x] = fbm(x * inv, y * inv, 4, 1.5, 0);
    }
  }

  function makeCanvas() {
    var c = document.createElement('canvas');
    c.width = c.height = res;
    return c;
  }
  var albC = makeCanvas(), norC = makeCanvas(), rouC = makeCanvas();
  var albG = albC.getContext('2d'), norG = norC.getContext('2d'), rouG = rouC.getContext('2d');
  var albD = albG.createImageData(res, res);
  var norD = norG.createImageData(res, res);
  var rouD = rouG.createImageData(res, res);

  var STR = 1.6;                                   // normal-map strength
  for (y = 0; y < res; y++) {
    for (x = 0; x < res; x++) {
      i = y * res + x;
      var o4 = i * 4;
      var hv = h[i] * 0.5 + 0.5;                   // 0..1

      // Albedo: dark brown 0x5a4a3a → light gray-brown 0x8a7a6a by height,
      // plus fine speckle so it reads as regolith up close
      var spk = fbm(x * inv, y * inv, 2, 11.0, 37.7) * 0.5 + 0.5;
      var t = Math.min(1, Math.max(0, hv * 0.8 + spk * 0.2));
      var shade = spk > 0.82 ? 0.7 : 1;            // dark speckles
      albD.data[o4]     = ((0x5a + (0x8a - 0x5a) * t) * shade) | 0;
      albD.data[o4 + 1] = ((0x4a + (0x7a - 0x4a) * t) * shade) | 0;
      albD.data[o4 + 2] = ((0x3a + (0x6a - 0x3a) * t) * shade) | 0;
      albD.data[o4 + 3] = 255;

      // Normal from height-field central differences (wrapping)
      var xl = h[y * res + ((x - 1 + res) % res)], xr = h[y * res + ((x + 1) % res)];
      var yu = h[((y - 1 + res) % res) * res + x], yd = h[((y + 1) % res) * res + x];
      var nx = (xl - xr) * STR, ny = (yu - yd) * STR;
      var nl = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      norD.data[o4]     = ((nx * nl * 0.5 + 0.5) * 255) | 0;
      norD.data[o4 + 1] = ((ny * nl * 0.5 + 0.5) * 255) | 0;
      norD.data[o4 + 2] = ((nl * 0.5 + 0.5) * 255) | 0;
      norD.data[o4 + 3] = 255;

      // Roughness ~0.9 with mild variation (three.js reads the G channel)
      var rough = ((0.9 + h[i] * 0.05) * 255) | 0;
      rouD.data[o4] = rouD.data[o4 + 1] = rouD.data[o4 + 2] = rough;
      rouD.data[o4 + 3] = 255;
    }
  }
  albG.putImageData(albD, 0, 0);
  norG.putImageData(norD, 0, 0);
  rouG.putImageData(rouD, 0, 0);

  var albedoTexture = new THREE.CanvasTexture(albC);
  albedoTexture.encoding = THREE.sRGBEncoding;
  var normalTexture    = new THREE.CanvasTexture(norC);
  var roughnessTexture = new THREE.CanvasTexture(rouC);
  [albedoTexture, normalTexture, roughnessTexture].forEach(function (tx) {
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
  });
  return { albedoTexture: albedoTexture, normalTexture: normalTexture, roughnessTexture: roughnessTexture };
}

/* ── Comet tails (dust + ion), procedural on the GPU ─────────────────────── */
// One instance per comet, two THREE.Points systems in the MAIN scene (so the
// tail renders in focus mode too). Nothing is simulated on the CPU: every
// particle owns four fixed random seeds and the vertex shader derives its
// position, size and brightness from those seeds plus a handful of uniforms
// (comet position, anti-solar axis, trailing axis, tail length, activity,
// time). That gives:
//  - no gaps or clumps at any time speed (a stateful emitter spaces particles
//    by how far the comet moved per frame; this has no such dependency),
//  - tens of thousands of particles for almost no CPU cost,
//  - sprites sized in WORLD units and projected to pixels, so the tail keeps
//    its shape from the wide map to a close focus (clamped to a pixel range
//    so nothing balloons or vanishes),
//  - round soft sprites (gaussian falloff to exactly zero at the edge), which
//    is what removes the square, spaced-out look.
// The scene uses logarithmicDepthBuffer, but these sprites draw with
// depthTest off and additive blending, so no depth chunks are needed.
//
// Physical model, kept simple on purpose:
//  - Dust follows a syndyne-style fan: each particle has a beta (radiation
//    pressure over gravity). High beta leaves fast and flies nearly straight
//    anti-solar, low beta lags and bends toward the trailing side of the orbit.
//  - Ion is a set of thin straight rays along the anti-solar line with a small
//    wavy kink, because plasma follows the solar wind, not the orbit.
//  - Surface brightness falls as each particle spreads (flux conservation:
//    alpha scales with 1/size), plus a fade with age along the tail.

var COMET_N_DUST = 40000;
var COMET_N_ION  = 6000;
var COMET_N_COMA = 14000;

// Radical inverse (Halton): low-discrepancy samples, so the particles cover the
// tail evenly instead of clumping the way plain Math.random() does. This is what
// removes the blotchy, mottled look of large soft sprites.
function cometHalton(i, base) {
  var f = 1, r = 0;
  while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); }
  return r;
}

var COMET_TAIL_VERT = [
  'uniform vec3  uComet;',
  'uniform vec3  uAnti;',
  'uniform vec3  uTrail;',
  'uniform float uLen;',
  'uniform float uAct;',
  'uniform float uTime;',
  'uniform float uFlow;',
  'uniform float uPxScale;',
  'uniform float uMinPx;',
  'uniform float uMaxPx;',
  'uniform float uRefPx;',
  'uniform float uGain;',
  'uniform vec3  uHot;',
  'uniform vec3  uCold;',
  'attribute vec4 aSeed;',
  'varying vec4 vColor;',
  '',
  'void main() {',
  '  float a = fract(aSeed.x + uTime * uFlow);',      // age along the tail, 0..1
  '  float s = pow(a, 1.55);',                         // more particles near the head
  '  vec3 up = abs(uAnti.z) > 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);',
  '  vec3 p1 = normalize(cross(uAnti, up));',
  '  vec3 p2 = cross(uAnti, p1);',
  '  float u1 = clamp(aSeed.y, 0.001, 1.0);',
  '  float r  = sqrt(-2.0 * log(u1));',
  '  float g1 = r * cos(6.2831853 * aSeed.w);',
  '  float g2 = r * sin(6.2831853 * aSeed.w);',
  '  vec3 pos;',
  '  float wSize;',
  '  float tint = 0.0;',
  '#ifdef ION',
  '  float ray   = floor(aSeed.z * 9.0);',
  '  float ph    = fract(sin(ray * 12.9898) * 43758.5453);',
  '  float th    = 6.2831853 * ph;',
  '  float rho   = (0.2 + 0.8 * fract(ph * 7.31)) * (0.003 + 0.014 * s) * uLen;',
  '  vec3 lat    = (p1 * cos(th) + p2 * sin(th)) * rho;',
  '  lat += (p1 * g1 + p2 * g2) * (0.0006 + 0.0022 * s) * uLen;',
  '  float kink  = sin(s * 9.0 + th + uTime * 0.7) * 0.012 * s * uLen;',
  '  pos = uComet + uAnti * (s * uLen) + lat + p1 * kink + uTrail * (s * s * 0.05 * uLen);',
  '  wSize = uLen * (0.0012 + 0.028 * s);',
  '#else',
  '#ifdef COMA',
  '  float k3  = sqrt(-2.0 * log(clamp(fract(aSeed.x * 57.31 + aSeed.y * 13.7), 0.001, 1.0)));',
  '  float g3  = k3 * cos(6.2831853 * fract(aSeed.z * 91.7 + aSeed.w * 3.3));',
  '  vec3 dir  = normalize(vec3(g1, g2, g3) + 1e-4);',
  '  float ca  = dot(dir, uAnti);',                       // > 0 on the tail side
  '  vec3 off;',
  '  if (aSeed.z < 0.2) {',
  // sunward fountain: leaves toward the Sun, then the solar wind sweeps it back
  '    vec3 jd  = normalize(-uAnti * 0.75 + (p1 * g1 + p2 * g2) * 0.35);',
  '    float jo = sin(3.14159265 * min(a * 1.15, 1.0));',
  '    off = jd * (uLen * 1.15 * jo) + uAnti * (uLen * 1.7 * a * a) + uTrail * (uLen * 0.5 * a * a);',
  '  } else {',
  // shell: compressed on the sunward side, drawn out toward the tail
  '    float sc = 0.7 + 1.7 * max(ca, 0.0) * a;',
  '    off = dir * (uLen * pow(a, 2.0) * sc) + uAnti * (uLen * 0.6 * a * a);',
  '  }',
  '  pos = uComet + off;',
  '  wSize = uLen * (0.10 + 0.30 * a);',
  '  if (aSeed.z < 0.2) wSize *= 1.8;',
  '#else',
  '  float beta  = pow(aSeed.z, 0.55);',
  '  float reach = s * mix(0.55, 1.0, beta);',
  '  float bend  = s * s * (1.0 - beta) * 0.55;',
  '  float wid   = uLen * (0.012 + 0.22 * s);',
  '  vec3 lat    = (p1 * g1 + p2 * g2 * 0.6) * wid * 0.5;',
  '  tint = clamp(length(vec2(g1, g2 * 0.6)) * 0.22, 0.0, 1.0);',
  '  pos = uComet + uAnti * (reach * uLen) + uTrail * (bend * uLen) + lat;',
  '  wSize = uLen * (0.004 + 0.075 * s);',
  '#endif',
  '#endif',
  '  vec4 mv = modelViewMatrix * vec4(pos, 1.0);',
  '  float depth = -mv.z;',
  '  if (depth <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vColor = vec4(0.0); return; }',
  '  float px = clamp(wSize * uPxScale / depth, uMinPx, uMaxPx);',
  '  float fade = smoothstep(0.0, 0.05, a) * pow(max(1.0 - a, 0.0), 0.85);',
  '  float spread = uRefPx / max(px, uRefPx);',
  '  float alpha = min(1.0, uGain * uAct * fade * spread);',
  '  vColor = vec4(mix(uHot, uCold, clamp(pow(s, 0.6) * 0.65 + tint, 0.0, 1.0)), alpha);',
  '  gl_PointSize = px;',
  '  gl_Position = projectionMatrix * mv;',
  '}',
].join('\n');

var COMET_TAIL_FRAG = [
  'varying vec4 vColor;',
  'void main() {',
  '  vec2 c = gl_PointCoord - 0.5;',
  '  float d2 = dot(c, c) * 4.0;',                    // 0 at center, 1 at the edge
  '  if (d2 >= 1.0) discard;',
  '  float falloff = exp(-d2 * 2.3) * (1.0 - d2);',   // soft, exactly 0 at the edge
  '  gl_FragColor = vec4(vColor.rgb, vColor.a * falloff);',
  '  #include <encodings_fragment>',
  '}',
].join('\n');

class CometTail {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Texture} glowTex  unused (sprites are procedural), kept for API
   * @param {*} tailColor            unused (palette is fixed below)
   * @param {Float32Array} [orbitPts] stride-3 orbit samples in order of motion;
   *        the local tangent gives the trailing direction even when paused
   */
  constructor(scene, glowTex, tailColor, orbitPts) {
    this._scene = scene;
    this._orbitPts = orbitPts || null;
    // Same palette as before: white head fading through blue to a blue-violet
    // tip (linear space). Dust and ion get their own pair.
    this._dustHot  = new THREE.Color(0xffffff).convertSRGBToLinear();
    this._dustCold = new THREE.Color(0x88aaff).convertSRGBToLinear();
    this._ionHot   = new THREE.Color(0xa9cfff).convertSRGBToLinear();
    this._ionCold  = new THREE.Color(0x7766cc).convertSRGBToLinear();
    this._comaHot  = new THREE.Color(0xeaf2ff).convertSRGBToLinear();
    this._comaCold = new THREE.Color(0x88aaff).convertSRGBToLinear();
    this._smoothActivity = 0;
    this._time = 0;
    this._anti  = new THREE.Vector3();
    this._trail = new THREE.Vector3(0, 1, 0);
    this._sz    = new THREE.Vector2();
    this._maxPointPx = 0;
    // Live multipliers (handy for tuning from the console: comet.tail.tune.dust = 2)
    this.tune = { dust: 1.0, ion: 1.0, coma: 1.0 };
    var m = (typeof window !== 'undefined' && window.innerWidth < 768) ? 0.5 : 1;   // fill-rate on phones
    this.dust = this._makeSystem(Math.round(COMET_N_DUST * m), 'dust');
    this.ion  = this._makeSystem(Math.round(COMET_N_ION  * m), 'ion');
    this.coma = this._makeSystem(Math.round(COMET_N_COMA * m), 'coma');
    scene.add(this.dust.points);
    scene.add(this.ion.points);
    scene.add(this.coma.points);
  }

  _makeSystem(n, kind) {
    var isIon = kind === 'ion', isComa = kind === 'coma';
    var seeds = new Float32Array(n * 4);
    var bases = [2, 3, 5, 7], off = [Math.random(), Math.random(), Math.random(), Math.random()];
    for (var i = 0; i < n; i++) {
      for (var k = 0; k < 4; k++) {
        var h = cometHalton(i + 1, bases[k]) + off[k];     // random per-system shift
        seeds[i * 4 + k] = h - Math.floor(h);
      }
    }
    var geo = new THREE.BufferGeometry();
    // 'position' is never read by the shader but three.js sizes the draw call
    // from it
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    var self = this;
    var mat = new THREE.ShaderMaterial({
      defines: isIon ? { ION: 1 } : (isComa ? { COMA: 1 } : {}),
      uniforms: {
        uComet:   { value: new THREE.Vector3() },
        uAnti:    { value: new THREE.Vector3(1, 0, 0) },
        uTrail:   { value: new THREE.Vector3(0, 1, 0) },
        uLen:     { value: 0.0 },
        uAct:     { value: 0.0 },
        uTime:    { value: 0.0 },
        uFlow:    { value: isIon ? 0.16 : (isComa ? 0.12 : 0.065) },
        uPxScale: { value: 800.0 },
        uMinPx:   { value: 1.5 },
        uMaxPx:   { value: 96.0 },
        uRefPx:   { value: 6.0 },
        uGain:    { value: isIon ? 0.12 : (isComa ? 0.17 : 0.105) },
        uHot:     { value: (isIon ? this._ionHot  : (isComa ? this._comaHot  : this._dustHot)).clone() },
        uCold:    { value: (isIon ? this._ionCold : (isComa ? this._comaCold : this._dustCold)).clone() },
      },
      vertexShader: COMET_TAIL_VERT,
      fragmentShader: COMET_TAIL_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    var points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 2;               // after the opaque nucleus/scene
    points.visible = false;
    // Pixel scale depends on the live camera + drawing buffer, so refresh it
    // right before the draw
    points.onBeforeRender = function (renderer, scene, camera) {
      renderer.getDrawingBufferSize(self._sz);
      var pr = renderer.getPixelRatio();
      if (!self._maxPointPx) {
        var gl = renderer.getContext();
        var rng = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
        self._maxPointPx = rng ? rng[1] : 64;
      }
      var u = mat.uniforms;
      u.uPxScale.value = 0.5 * self._sz.y * camera.projectionMatrix.elements[5];
      u.uMinPx.value   = 1.5 * pr;
      u.uMaxPx.value   = Math.min(72 * pr, self._maxPointPx);
      u.uRefPx.value   = 6.0 * pr;
      mat.uniformsNeedUpdate = true;
    };
    return { geo: geo, mat: mat, points: points, n: n };
  }

  activity() { return this._smoothActivity; }

  // Trailing direction (opposite to the velocity) from the orbit polyline:
  // nearest sample, then the local tangent. Works while paused or scrubbing.
  _updateTrail(cometPos) {
    var pts = this._orbitPts;
    if (!pts) return;
    var N = pts.length / 3, best = 0, bd = Infinity;
    for (var k = 0; k < N; k++) {
      var dx = pts[k*3] - cometPos.x, dy = pts[k*3+1] - cometPos.y, dz = pts[k*3+2] - cometPos.z;
      var d = dx*dx + dy*dy + dz*dz;
      if (d < bd) { bd = d; best = k; }
    }
    var n1 = ((best + 1) % N) * 3, p1 = ((best - 1 + N) % N) * 3;
    this._trail.set(pts[p1] - pts[n1], pts[p1+1] - pts[n1+1], pts[p1+2] - pts[n1+2]);
    // Keep only the part perpendicular to the anti-solar axis
    var dot = this._trail.dot(this._anti);
    this._trail.addScaledVector(this._anti, -dot);
    if (this._trail.lengthSq() < 1e-18) this._trail.set(-this._anti.y, this._anti.x, 0);
    this._trail.normalize();
  }

  update(cometPos, sunPos, distSol, simDt, focusBoost) {
    var dt = simDt || 1.0;
    this._anti.copy(cometPos).sub(sunPos);
    var d = this._anti.length() || 1e-9;
    this._anti.multiplyScalar(1 / d);

    var g = cometG(distSol);
    var activity = g < 0.01 ? 0 : Math.min(1, g);
    // Exponential smoothing: the tail grows/shrinks over seconds, not instantly
    this._smoothActivity = this._smoothActivity * 0.98 + activity * 0.02;
    var act = this._smoothActivity;

    // Fully idle: hide both systems and skip all uniform work
    if (act < 0.005) { this.hide(); return; }

    this._updateTrail(cometPos);
    this._time += dt / 60;                      // dt is a ~1-at-60fps pace factor

    var boost = focusBoost ? 1.25 : 1.0;
    // Lengths in AU from the water production: dust tail, ion tail, coma radius
    var sq = Math.sqrt((this.Q1 || 1e28) * g / 5e29);
    var sys = [this.dust, this.ion, this.coma];
    var lens = [0.35 * sq, 0.5 * sq, 2.5e5 / 1.496e8 * sq];
    var tn = [this.tune.dust, this.tune.ion, this.tune.coma];
    for (var i = 0; i < 3; i++) {
      var u = sys[i].mat.uniforms;
      u.uComet.value.copy(cometPos);
      u.uAnti.value.copy(this._anti);
      u.uTrail.value.copy(this._trail);
      u.uLen.value  = lens[i];
      u.uAct.value  = Math.min(1, 0.35 + act) * boost * tn[i];
      u.uTime.value = this._time;
      sys[i].points.visible = true;
    }
  }

  hide() {
    this.dust.points.visible = false;
    this.ion.points.visible = false;
    this.coma.points.visible = false;
  }

  dispose() {
    [this.dust, this.ion, this.coma].forEach(function (s) {
      if (s.points.parent) s.points.parent.remove(s.points);
      s.geo.dispose();
      s.mat.dispose();
    });
  }
}

/* ── Magnetospheres ──────────────────────────────────────────────────────── */
// Focus-mode overlay for bodies with an intrinsic magnetic field. The physics
// lives in src/physics/magnetosphere.js and runs in a Web Worker: it builds the
// field (published internal model, Jupiter's and Saturn's current discs, a
// cross-tail current solved from pressure balance, and magnetopause currents
// solved numerically so B·n = 0 on the boundary), integrates the field lines,
// and reads the auroral ovals and moon footprints off them. The page hands this
// view the result (frame.mag.data): planet-centred, ecliptic axes, units of the
// body radius. Nothing here decides a shape; it only draws what was computed.
//
//   field lines   screen-space ribbons, shaded as illuminated lines (Stalling,
//                 Zöckler & Hege 1997: the shading comes from the line tangent
//                 and the REAL Sun direction, so bundles read in depth), brighter
//                 where |B| is stronger, with pulses running along B
//   colour        closed (both feet on the body) / open (one end out in the
//                 solar wind) / moon flux tube: an output of the integration
//   shells        magnetopause and bow shock, fresnel-lit, faint θ rings
//   aurora        bands between the computed poleward and equatorward edges
//   footprints    where each moon's flux tube lands in the atmosphere
// All shaders carry three's logdepthbuf chunks: the scene renders with a
// logarithmic depth buffer, and without them the planet would hide its own
// aurora and every line passing behind it would show through.

// Line colours by topology (KIND in the physics: closed, open N, open S, flux tube)
var MAG_KIND_RGB = [[0.36, 0.83, 1.0], [0.80, 0.56, 1.0], [0.80, 0.56, 1.0], [0.62, 1.0, 0.46], [1.0, 1.0, 1.0]];
// Auroral emission, [core, fringe]: Earth's 557.7 nm oxygen green with the
// 630 nm red above it; the giant planets' H2 aurora is ultraviolet, shown in
// the false colour Hubble images use; Ganymede's oxygen UV likewise.
var MAG_AURORA_RGB = {
  oxygen: [[0.42, 1.0, 0.55], [1.0, 0.36, 0.40]],
  uv: [[0.72, 0.55, 1.0], [0.92, 0.86, 1.0]],
  'oxygen-uv': [[0.50, 0.78, 1.0], [0.90, 0.95, 1.0]],
};

var MAG_LINE_VERT = [
  'attribute vec3 aPrev;',
  'attribute vec3 aNext;',
  'attribute float aSide;',
  'attribute vec4 aInfo;',          // x: log10|B| (nT), y: u along line 0..1, z: kind, w: ±(1 + phase)
  'uniform vec2 uRes;',             // drawing-buffer size, px
  'uniform float uWidth;',          // core width, px
  'uniform vec2 uB;',               // log10|B| range of this solution
  'uniform vec3 uKind0; uniform vec3 uKind1; uniform vec3 uKind3;',
  'varying float vSide; varying float vU; varying float vB; varying float vKind; varying float vPh;',
  'varying vec3 vT; varying vec3 vCol; varying float vNear;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  mat4 mvp = projectionMatrix * modelViewMatrix;',
  '  vec4 c = mvp * vec4(position, 1.0);',
  '  vec4 a = mvp * vec4(aPrev, 1.0);',
  '  vec4 b = mvp * vec4(aNext, 1.0);',
  '  vec2 hres = 0.5 * uRes;',
  '  vec2 d = (b.xy / b.w - a.xy / a.w)  * hres;',
  '  float l = length(d);',
  '  vec2 n = l > 1e-6 ? vec2(-d.y, d.x) / l : vec2(0.0);',
  '  float bn = clamp((aInfo.x - uB.x) / max(1e-3, uB.y - uB.x), 0.0, 1.0);',
  '  float isOpen = aInfo.z > 0.5 && aInfo.z < 2.5 ? 1.0 : 0.0;',
  '  float w = uWidth * (0.75 + 0.75 * bn) * (1.0 + 0.3 * isOpen);',  // open lines a touch wider
  '  c.xy += n * aSide * w / hres * c.w;',
  '  gl_Position = c;',
  '  #include <logdepthbuf_vertex>',
  '  vSide = aSide; vU = aInfo.y; vB = bn; vKind = aInfo.z; vPh = aInfo.w;',
  '  vT = (modelViewMatrix * vec4(aNext - aPrev, 0.0)).xyz;',
  '  vCol = aInfo.z < 0.5 ? uKind0 : (aInfo.z < 2.5 ? uKind1 : uKind3);',
  // every line converges on the body: dim the last few radii so the bundle
  // near the surface does not add up to a white blot
  '  vNear = 0.3 + 0.7 * smoothstep(1.15, 3.2, length(position));',
  '}',
].join('\n');

var MAG_LINE_FRAG = [
  'uniform float uOpacity;',
  'uniform float uTime;',
  'uniform vec3 uSunV;',            // unit vector to the Sun, view space
  'varying float vSide; varying float vU; varying float vB; varying float vKind; varying float vPh;',
  'varying vec3 vT; varying vec3 vCol; varying float vNear;',
  '#include <logdepthbuf_pars_fragment>',
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  '  float prof = exp(-vSide * vSide * 2.6);',
  '  vec3 T = normalize(vT + vec3(1e-6));',
  // Illuminated line: the brightest normal in the plane of T and L gives
  // diffuse = sqrt(1 − (L·T)²); specular from the reflection cone about T
  '  float LT = dot(uSunV, T), VT = T.z;',
  '  float sL = sqrt(max(0.0, 1.0 - LT * LT)), sV = sqrt(max(0.0, 1.0 - VT * VT));',
  '  float spec = pow(max(0.0, sL * sV - LT * VT), 14.0);',
  '  float lit = 0.34 + 0.66 * sL + 0.55 * spec;',
  // pulses travel along B: the sign of vPh says which way B runs along u
  '  float dir = vPh < 0.0 ? -1.0 : 1.0;',
  '  float ph = fract(vU * 6.0 - dir * uTime * 0.22 + abs(vPh));',
  '  float pulse = smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(0.05, 0.32, ph));',
  '  float bright = (0.42 + 0.58 * vB) * lit * (1.0 + 1.1 * pulse);',
  // open lines live in the weak lobe field: lift them so the open flux reads
  '  float ob = vKind > 0.5 && vKind < 2.5 ? 1.0 : 0.0;',
  '  if (ob > 0.5) bright = max(bright * 1.5, 0.9 * lit * (1.0 + 1.1 * pulse));',
  '  float tip = (vKind > 0.5 && vKind < 2.5) ? 1.0 - smoothstep(0.80, 1.0, vU) : 1.0;',
  '  gl_FragColor = vec4(vCol * bright, prof * uOpacity * tip * vNear * (1.0 + 0.6 * ob));',
  '}',
].join('\n');

var MAG_SHELL_VERT = [
  'attribute vec2 aUv;',
  'varying vec3 vN; varying vec3 vV; varying vec2 vUv;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
  '  vN = normalize(normalMatrix * normal);',
  '  vV = normalize(-mv.xyz);',
  '  vUv = aUv;',
  '  gl_Position = projectionMatrix * mv;',
  '  #include <logdepthbuf_vertex>',
  '}',
].join('\n');

var MAG_SHELL_FRAG = [
  'uniform vec3 uColor;',
  'uniform float uOpacity;',
  'uniform float uRings;',
  'varying vec3 vN; varying vec3 vV; varying vec2 vUv;',
  '#include <logdepthbuf_pars_fragment>',
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  '  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));',
  '  float fres = pow(max(f, 0.0), 3.2);',
  '  float r = abs(fract(vUv.x * uRings) * 2.0 - 1.0);',
  '  float ring = smoothstep(0.93, 1.0, r) * 0.6;',
  '  float tail = 1.0 - smoothstep(0.35, 0.95, vUv.x);',
  '  float a = (0.035 + 0.6 * fres + ring * (0.25 + 0.75 * fres)) * tail;',
  '  gl_FragColor = vec4(uColor, a * uOpacity);',
  '}',
].join('\n');

var MAG_AURORA_VERT = [
  'attribute float aAcross;', 'attribute float aLum;', 'attribute float aMlt;',
  'varying float vAcross; varying float vLum; varying float vMlt; varying vec3 vN; varying vec3 vV;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
  '  vN = normalize(normalMatrix * position);',
  '  vV = normalize(-mv.xyz);',
  '  vAcross = aAcross; vLum = aLum; vMlt = aMlt;',
  '  gl_Position = projectionMatrix * mv;',
  '  #include <logdepthbuf_vertex>',
  '}',
].join('\n');

var MAG_AURORA_FRAG = [
  'uniform vec3 uCore; uniform vec3 uFringe; uniform vec3 uSunV;',
  'uniform float uOpacity; uniform float uTime;',
  'varying float vAcross; varying float vLum; varying float vMlt; varying vec3 vN; varying vec3 vV;',
  '#include <logdepthbuf_pars_fragment>',
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  // emission peaks inside the band, the fringe colour rides its poleward edge
  '  float c0 = (vAcross - 0.42) / 0.30, c1 = (vAcross - 0.86) / 0.18;',   // pow() of a negative base is undefined in GLSL
  '  float core = exp(-c0 * c0);',
  '  float fringe = exp(-c1 * c1);',
  '  float shimmer = 0.78 + 0.22 * sin(vMlt * 23.0 + uTime * 1.3) * sin(vMlt * 7.0 - uTime * 0.7);',
  // an aurora is seen against the night: full strength past the terminator,
  // faint where the ground below is sunlit
  '  float night = 1.0 - smoothstep(-0.25, 0.2, dot(normalize(vN), uSunV));',
  '  vec3 col = mix(uFringe, uCore, clamp(core / (core + fringe + 1e-3), 0.0, 1.0));',
  '  float a = clamp(1.35 * (core + 0.6 * fringe), 0.0, 1.0) * vLum * shimmer * (0.3 + 0.7 * night);',
  '  gl_FragColor = vec4(col, a * uOpacity);',
  '}',
].join('\n');

// Current disc (Jupiter's magnetodisc, Saturn's ring current): the annulus
// a ≤ ρ ≤ b in the sheet's own tilted plane, brightness ∝ current density ∝ 1/ρ
var MAG_DISC_FRAG = [
  'uniform vec3 uColor; uniform float uOpacity; uniform float uA; uniform float uB;',
  'varying float vRho;',
  '#include <logdepthbuf_pars_fragment>',
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  '  float j = uA / max(vRho, uA);',
  '  float edge = smoothstep(uA, uA * 1.15, vRho) * (1.0 - smoothstep(uB * 0.85, uB, vRho));',
  '  float rings = 0.75 + 0.25 * sin(vRho * 1.9);',
  '  gl_FragColor = vec4(uColor, uOpacity * j * edge * rings);',
  '}',
].join('\n');
var MAG_DISC_VERT = [
  'varying float vRho;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  vRho = length(position.xy);',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '  #include <logdepthbuf_vertex>',
  '}',
].join('\n');

/** Ribbon geometry for one solution's visible lines. */
function magLineGeometry(L) {
  var NV = L.nv, vis = [];
  for (var i = 0; i < L.count; i++) if (L.alpha[i] > 0) vis.push(i);
  var nl = vis.length, nvert = nl * NV * 2;
  var pos = new Float32Array(nvert * 3), prev = new Float32Array(nvert * 3), next = new Float32Array(nvert * 3);
  var side = new Float32Array(nvert), info = new Float32Array(nvert * 4);
  var idx = new Uint32Array(nl * (NV - 1) * 6), bmin = 99, bmax = -99, k = 0, t = 0;
  for (var n = 0; n < nl; n++) {
    var li = vis[n], base = li * NV;
    var phase = ((li * 0.618034) % 1) + 1, sgn = L.dir[li] >= 0 ? 1 : -1, kind = L.kind[li];
    for (var j = 0; j < NV; j++) {
      var o = (base + j) * 3, op = (base + Math.max(0, j - 1)) * 3, on = (base + Math.min(NV - 1, j + 1)) * 3;
      var lb = Math.log(Math.max(1e-3, L.bmag[base + j])) / Math.LN10;
      if (lb < bmin) bmin = lb; if (lb > bmax) bmax = lb;
      for (var s = -1; s <= 1; s += 2) {
        pos[k * 3] = L.pos[o]; pos[k * 3 + 1] = L.pos[o + 1]; pos[k * 3 + 2] = L.pos[o + 2];
        prev[k * 3] = L.pos[op]; prev[k * 3 + 1] = L.pos[op + 1]; prev[k * 3 + 2] = L.pos[op + 2];
        next[k * 3] = L.pos[on]; next[k * 3 + 1] = L.pos[on + 1]; next[k * 3 + 2] = L.pos[on + 2];
        side[k] = s;
        info[k * 4] = lb; info[k * 4 + 1] = j / (NV - 1); info[k * 4 + 2] = kind; info[k * 4 + 3] = sgn * phase;
        k++;
      }
    }
    var v0 = n * NV * 2;
    for (j = 0; j < NV - 1; j++) {
      var a = v0 + j * 2;
      idx[t++] = a; idx[t++] = a + 1; idx[t++] = a + 2;
      idx[t++] = a + 1; idx[t++] = a + 3; idx[t++] = a + 2;
    }
  }
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPrev', new THREE.BufferAttribute(prev, 3));
  g.setAttribute('aNext', new THREE.BufferAttribute(next, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  // |B| range for brightness: the weakest tenth of a decade up to ~3 decades above
  return { geo: g, bmin: bmin, bmax: Math.min(bmax, bmin + 3.2) };
}

/** Triangle grid for a boundary surface (rows θ, columns φ). */
function magShellGeometry(m) {
  var g = new THREE.BufferGeometry(), nt = m.nt, np = m.np, idx = [];
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute('aUv', new THREE.BufferAttribute(m.uv, 2));
  for (var i = 0; i < nt; i++) for (var j = 0; j < np; j++) {
    var a = i * (np + 1) + j, b = a + np + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Band between two closed rings of points on the sphere (lifted to 1.045 R). */
function magAuroraGeometry(ov) {
  var K = ov.lum.length, N = (K + 1) * 2;
  var pos = new Float32Array(N * 3), across = new Float32Array(N), lum = new Float32Array(N), mlt = new Float32Array(N);
  var lift = 1.045, idx = [];   // above the 1.035 R cloud shell (green aurora: 100 to 150 km)
  for (var i = 0; i <= K; i++) {
    var j = i % K;
    for (var e = 0; e < 2; e++) {
      var src = e ? ov.pole : ov.eq, k = i * 2 + e;
      var x = src[j * 3], y = src[j * 3 + 1], z = src[j * 3 + 2], r = Math.hypot(x, y, z) || 1;
      pos[k * 3] = x / r * lift; pos[k * 3 + 1] = y / r * lift; pos[k * 3 + 2] = z / r * lift;
      across[k] = e; lum[k] = ov.lum[j]; mlt[k] = i / K * Math.PI * 2;
    }
    if (i < K) { var a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
  g.setAttribute('aLum', new THREE.BufferAttribute(lum, 1));
  g.setAttribute('aMlt', new THREE.BufferAttribute(mlt, 1));
  g.setIndex(idx);
  return g;
}

class MagnetosphereView {
  constructor(scene, key, glowTex) {
    this.key = key;
    this.opacity = 0;
    this.data = null;
    this.products = null;
    this._glowTex = glowTex;
    this.root = new THREE.Group();          // at the body, scaled to its real radius; ecliptic axes
    this.root.visible = false;
    scene.add(this.root);
    this._lineSets = [];                    // [{ mesh, mat, fade, target }]; old ones fade out
    this._shells = [];
    this._aurora = [];
    this._feet = [];
    this._axes = null;
  }

  _disposeMesh(m) {
    if (!m) return;
    if (m.parent) m.parent.remove(m);
    if (m.geometry) m.geometry.dispose();
    if (m.material) m.material.dispose();
  }

  /** New field solution from the worker (lines + boundaries + numbers). */
  setData(d) {
    if (!d || d === this.data) return;
    this.data = d;
    var lg = magLineGeometry(d.lines);
    var mat = new THREE.ShaderMaterial({
      vertexShader: MAG_LINE_VERT, fragmentShader: MAG_LINE_FRAG,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 1.25 },
        uB: { value: new THREE.Vector2(lg.bmin, lg.bmax) },
        uKind0: { value: new THREE.Vector3().fromArray(MAG_KIND_RGB[0]) },
        uKind1: { value: new THREE.Vector3().fromArray(MAG_KIND_RGB[1]) },
        uKind3: { value: new THREE.Vector3().fromArray(MAG_KIND_RGB[3]) },
        uOpacity: { value: 0 }, uTime: { value: 0 }, uSunV: { value: new THREE.Vector3(0, 0, 1) },
      },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    var mesh = new THREE.Mesh(lg.geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    this.root.add(mesh);
    // the previous set dissolves while this one appears
    this._lineSets.forEach(function (s) { s.target = 0; });
    this._lineSets.push({ mesh: mesh, mat: mat, fade: this._lineSets.length ? 0 : 1, target: 1 });

    // boundaries: replaced outright (consecutive solutions differ by little)
    this._shells.forEach(this._disposeMesh);
    this._shells = [];
    if (d.meshes) {
      [[d.meshes.mp, [0.55, 0.61, 1.0], 9, 0.62], [d.meshes.bs, [1.0, 0.70, 0.48], 7, 0.3]].forEach(function (s) {
        var m = new THREE.Mesh(magShellGeometry(s[0]), new THREE.ShaderMaterial({
          vertexShader: MAG_SHELL_VERT, fragmentShader: MAG_SHELL_FRAG,
          uniforms: { uColor: { value: new THREE.Vector3().fromArray(s[1]) }, uOpacity: { value: 0 }, uRings: { value: s[2] } },
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        }));
        m.userData.gain = s[3];
        m.frustumCulled = false;
        m.renderOrder = 5;
        this.root.add(m);
        this._shells.push(m);
      }, this);
    }
    // magnetic and spin axes through the body
    // current disc and plasma torus, oriented as computed
    (this._extras || []).forEach(this._disposeMesh);
    this._extras = [];
    if (d.disc) {
      var dm = new THREE.Mesh(new THREE.RingGeometry(d.disc.a, d.disc.b, 128, 1), new THREE.ShaderMaterial({
        vertexShader: MAG_DISC_VERT, fragmentShader: MAG_DISC_FRAG,
        uniforms: { uColor: { value: new THREE.Vector3(0.45, 0.78, 1.0) }, uOpacity: { value: 0 },
                    uA: { value: d.disc.a }, uB: { value: d.disc.b } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      this._orient(dm, d.disc.n, d.disc.x);
      dm.userData.gain = 0.16;
      this._extras.push(dm);
    }
    if (d.torus) {
      var tm = new THREE.Mesh(new THREE.TorusGeometry(d.torus.R, d.torus.r, 24, 160), new THREE.ShaderMaterial({
        vertexShader: MAG_SHELL_VERT.replace('attribute vec2 aUv;', 'vec2 aUv = vec2(0.0);'),
        fragmentShader: MAG_SHELL_FRAG,
        uniforms: { uColor: { value: new THREE.Vector3(1.0, 0.45, 0.32) }, uOpacity: { value: 0 }, uRings: { value: 0.001 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      this._orient(tm, d.torus.n, null);
      tm.userData.gain = 0.9;
      this._extras.push(tm);
    }
    this._extras.forEach(function (m) { m.frustumCulled = false; m.renderOrder = 5; this.root.add(m); }, this);

    this._disposeMesh(this._axes);
    var u = d.uN, sp = d.spin, L1 = 2.3, L2 = 1.9;
    var ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.Float32BufferAttribute([
      -u[0] * L1, -u[1] * L1, -u[2] * L1, u[0] * L1, u[1] * L1, u[2] * L1,
      -sp[0] * L2, -sp[1] * L2, -sp[2] * L2, sp[0] * L2, sp[1] * L2, sp[2] * L2], 3));
    ag.setAttribute('color', new THREE.Float32BufferAttribute([1, 0.78, 0.34, 1, 0.78, 0.34, 0.9, 0.92, 1, 0.9, 0.92, 1], 3));
    this._axes = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false }));
    this._axes.frustumCulled = false;
    this.root.add(this._axes);
    this._setFeet(d.lines.feet || []);
  }

  // Point a mesh's local +Z along n (and +X toward x when given)
  _orient(mesh, n, x) {
    var z = new THREE.Vector3().fromArray(n).normalize();
    var xx = x ? new THREE.Vector3().fromArray(x) : new THREE.Vector3(1, 0, 0);
    xx.sub(z.clone().multiplyScalar(xx.dot(z)));
    if (xx.lengthSq() < 1e-8) xx.set(0, 1, 0).sub(z.clone().multiplyScalar(z.y));
    xx.normalize();
    var y = new THREE.Vector3().crossVectors(z, xx);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, y, z));
  }

  /** Auroral ovals (second message from the worker). */
  setProducts(p) {
    if (!p || p === this.products) return;
    this.products = p;
    this._aurora.forEach(this._disposeMesh);
    this._aurora = [];
    var cfg = p.auroraColor && MAG_AURORA_RGB[p.auroraColor] || MAG_AURORA_RGB.uv;
    ['north', 'south'].forEach(function (h) {
      var ov = p.aurora && p.aurora[h];
      if (!ov) return;
      var m = new THREE.Mesh(magAuroraGeometry(ov), new THREE.ShaderMaterial({
        vertexShader: MAG_AURORA_VERT, fragmentShader: MAG_AURORA_FRAG,
        uniforms: {
          uCore: { value: new THREE.Vector3().fromArray(cfg[0]) }, uFringe: { value: new THREE.Vector3().fromArray(cfg[1]) },
          uOpacity: { value: 0 }, uTime: { value: 0 }, uSunV: { value: new THREE.Vector3(0, 0, 1) },
        },
        // normal blending: added light would wash to white over sunlit clouds
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      }));
      m.frustumCulled = false;
      m.renderOrder = 7;
      this.root.add(m);
      this._aurora.push(m);
    }, this);
  }

  _setFeet(feet) {
    this._feet.forEach(function (s) { if (s.parent) s.parent.remove(s); s.material.dispose(); });
    this._feet = [];
    feet.forEach(function (f) {
      var s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._glowTex, color: 0x9dff7a, blending: THREE.AdditiveBlending,
        transparent: true, depthWrite: false, opacity: 0,
      }));
      var r = Math.hypot(f.pos[0], f.pos[1], f.pos[2]) || 1;
      s.position.set(f.pos[0] / r * 1.02, f.pos[1] / r * 1.02, f.pos[2] / r * 1.02);
      s.scale.setScalar(0.16);
      s.renderOrder = 8;
      this.root.add(s);
      this._feet.push(s);
    }, this);
  }

  /** @param pos       THREE.Vector3 body centre (AU)
   *  @param radiusAU  real body radius
   *  @param ctx       { dt, time, camera, res: Vector2 (px) } */
  update(pos, radiusAU, ctx) {
    this.root.visible = this.opacity > 0.002 && !!this.data;
    if (!this.root.visible) return;
    this.root.position.copy(pos);
    this.root.scale.setScalar(radiusAU);
    // Sun direction in view space (the Sun sits at the origin)
    var sun = this._sun || (this._sun = new THREE.Vector3());
    sun.copy(pos).multiplyScalar(-1).normalize().transformDirection(ctx.camera.matrixWorldInverse);
    var op = this.opacity, k = Math.min(1, ctx.dt * 3.2);
    for (var i = this._lineSets.length - 1; i >= 0; i--) {
      var s = this._lineSets[i];
      s.fade += (s.target - s.fade) * k;
      if (s.target === 0 && s.fade < 0.01) {
        this._disposeMesh(s.mesh);
        this._lineSets.splice(i, 1);
        continue;
      }
      var u = s.mat.uniforms;
      u.uOpacity.value = op * s.fade * 0.55;
      u.uTime.value = ctx.time;
      u.uRes.value.copy(ctx.res);
      u.uSunV.value.copy(sun);
    }
    this._shells.forEach(function (m) { m.material.uniforms.uOpacity.value = op * 0.5 * m.userData.gain; });
    this._aurora.forEach(function (m) {
      m.material.uniforms.uOpacity.value = op * 0.95;
      m.material.uniforms.uTime.value = ctx.time;
      m.material.uniforms.uSunV.value.copy(sun);
    });
    this._feet.forEach(function (f) { f.material.opacity = op * 0.9; });
    (this._extras || []).forEach(function (m) { m.material.uniforms.uOpacity.value = op * m.userData.gain; });
    if (this._axes) this._axes.material.opacity = op * 0.7;
  }

  dispose() {
    var self = this;
    this._lineSets.forEach(function (s) { self._disposeMesh(s.mesh); });
    this._shells.forEach(this._disposeMesh);
    this._aurora.forEach(this._disposeMesh);
    this._disposeMesh(this._axes);
    (this._extras || []).forEach(this._disposeMesh);
    this._setFeet([]);
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}

/* ── Renderer ────────────────────────────────────────────────────────────── */

class ThreeJSRenderer {
  /**
   * @param {HTMLElement} container  the .canvas-area element
   * @param {object} opts
   * @param {Array}  opts.planets  [{key,name,color,r,glow,ring, orbitPts:Float32Array}]
   * @param {Array}  opts.neos     [{id,name,risk, orbitPts:Float32Array}]
   * @param {string} [opts.textureBase='/assets/textures/']
   */
  constructor(container, opts) {
    if (typeof THREE === 'undefined') {
      throw new Error('ThreeJSRenderer: THREE global not found — load three.min.js first');
    }
    this.container = container;
    this.opts = opts || {};
    this._textureBase = this.opts.textureBase || '/assets/textures/';

    var rect = container.getBoundingClientRect();
    this.W = rect.width; this.H = rect.height;
    // Cap at 2: 3×+ DPR phones pay 2.25×+ the fragment cost for no visible gain
    this.DPR = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

    // Adopt the existing #radar-canvas so every mouse/touch listener the page
    // attaches keeps working on the exact same DOM node.
    var canvas = container.querySelector('canvas#radar-canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'radar-canvas';
      container.insertBefore(canvas, container.firstChild);
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      logarithmicDepthBuffer: true,
      alpha: true,
    });
    this.renderer.setPixelRatio(this.DPR);
    this.renderer.setSize(this.W, this.H);
    // Near-black with a hint of blue — deeper than pure black next to stars
    this.renderer.setClearColor(0x000005, 1);
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.autoClear = false;
    this.domElement = canvas;

    // 2D overlay for text labels / dashed lines / pulse rings
    this.overlay = document.createElement('canvas');
    this.overlay.style.cssText =
      'position:absolute;inset:0;pointer-events:none;z-index:2;';
    canvas.parentNode.insertBefore(this.overlay, canvas.nextSibling);
    this.octx = this.overlay.getContext('2d');

    this.scene = new THREE.Scene();
    // Free-orbit perspective camera — near 1e-6 AU (≈150 km, close enough
    // for the small moons) to 6,000 AU; the logarithmicDepthBuffer makes that
    // range artifact-free (and only works with a perspective projection).
    this.camera = new THREE.PerspectiveCamera(FOV_DEG, this.W / Math.max(1, this.H), 1e-6, 6000);
    this.camera.up.set(0, 0, 1);
    this._camPos = new THREE.Vector3();
    this._cometPos = new THREE.Vector3();   // scratch for CometTail.update
    this._sunOrigin = new THREE.Vector3(0, 0, 0);
    this._vpMat = new THREE.Matrix4();
    // Shared view-projection matrix (column-major); the page's ws() reads it.
    // Float64 on purpose: projecting a point a few thousand km from a camera
    // that sits 30 AU from the origin cancels two ~30 AU terms, and float32
    // matrix elements leave errors as large as the distance itself (labels and
    // hit tests jitter). Nothing uploads this array to the GPU.
    this._vpArray = new Float64Array(16);
    this._wpp1 = 1;   // world units per pixel at distance 1 (set per frame)

    // Cinematic lighting: the Sun is the only real source. distance=0 keeps
    // it unattenuated across the whole system (r128 non-physical mode);
    // decay=2 is the physical falloff exponent if physicallyCorrectLights
    // ever gets switched on.
    this._sunLight = new THREE.PointLight(0xffe0a0, 2.5, 0, 2);
    this._sunLight.position.set(0, 0, 0);
    this.scene.add(this._sunLight);
    // Minimal ambient — night sides go genuinely dark
    this.scene.add(new THREE.AmbientLight(0x111122, 0.08));
    // Weak cool fill riding with the camera — stands in for bounced sunlight
    // so the near side never reads pitch black (cheaper than shadow maps)
    this._fillLight = new THREE.DirectionalLight(0x334455, 0.15);
    this.scene.add(this._fillLight);
    this.scene.add(this._fillLight.target);

    this._glowTexture = this._makeGlowTexture();
    this._texLoader = new THREE.TextureLoader();
    this._buildRockMaterials();

    this._buildStars();
    this._buildSun();
    this._buildPlanets();
    this._buildMoons();
    this._moonView = new MoonView(this);              // src/renderer/moon.js
    this._rockView = new RockView(this);              // src/renderer/rock.js
    this._buildDwarfPlanets();
    this._buildComets();
    this._buildNEOs();
    this._buildCone();
    this._helio = new HelioView(this);                // src/renderer/heliosphere.js
    this._probes = new ProbeView(this);               // src/renderer/probes.js

    // MPC point cloud — created lazily via setMPC() once the catalog loads
    this._mpcPoints = null;

    // Promoted asteroid (Layer 3)
    this._promoMesh = null;
    this._promoAxis = new THREE.Vector3(0.4, 1, 0.3).normalize();
    this._promoSpeed = 0.6;
    this._promoDisposables = null;
    this._promoModelKey = null;
    this._promoOrbit = null;
    this._trajLine = null;
    this._mcPoints = null;

    // GLB shape-model loader + caches (optional — needs the GLTFLoader script)
    this._gltfLoader  = typeof THREE.GLTFLoader !== 'undefined' ? new THREE.GLTFLoader() : null;
    this._gltfCache   = {};
    this._gltfPending = {};
    this._rockMats    = {};

    this.onModelApplied = null;   // page hook: (context, modelKey, noticeText)

    // Manifest of imported GLB shape models + textures (Parte 1). Missing
    // file / offline: every body keeps its sphere or procedural fallback.
    this._manifest = null;
    var selfM = this;
    if (typeof fetch !== 'undefined') {
      fetch('/assets/models/manifest.json')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (m) {
          if (!m) return;
          selfM._manifest = m;
          selfM._onManifestLoaded();
        })
        .catch(function () { /* keep fallbacks */ });
    }

    this._lastNow = performance.now();
    this._loadTextures();
    this.resize();
  }

  /* ── Setup helpers ─────────────────────────────────────────────────────── */

  _col(hex) {
    return new THREE.Color(hex).convertSRGBToLinear();
  }

  _makeGlowTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 128;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    var tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  // 4 shared PBR rock materials fed by real AmbientCG scans (CC0), fetched by
  // scripts/downloadAsteroidModels.js. Each material starts as flat regolith
  // gray-brown and every map pops in as its PNG arrives; a 404 (script never
  // run / offline) just leaves the fallback color — no crash, no black rock.
  _buildRockMaterials() {
    var self = this;
    this._rockMaterials = ['rock_a', 'rock_b', 'rock_c', 'rock_d'].map(function (id) {
      var mat = new THREE.MeshStandardMaterial({
        color: self._col('#8a7a6a'),
        roughness: 0.92,
        metalness: 0.04,
        normalScale: new THREE.Vector2(2.0, 2.0),
      });
      // 10 MB that only matter next to an asteroid: fetched for the first one you visit
      mat.userData.fetch = function () {
      mat.userData.fetch = null;
      function load(kind, assign) {
        self._texLoader.load(self._textureBase + 'rock/' + id + '_' + kind + '.jpg',
          function (tex) {
            tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
            tex.anisotropy = Math.min(4, self.renderer.capabilities.getMaxAnisotropy());
            assign(tex);
            mat.needsUpdate = true;
          }, undefined, function () { /* keep the flat fallback color */ });
      }
      load('albedo', function (tex) {
        tex.encoding = THREE.sRGBEncoding;
        mat.map = tex;
        mat.color.set(0xffffff);
      });
      load('normal', function (tex) { mat.normalMap = tex; });
      load('roughness', function (tex) { mat.roughnessMap = tex; });
      };
      return mat;
    });
  }

  _buildStars() {
    // Background starfield — own scene + camera; render() copies only the main
    // camera's rotation onto it, so the stars sit at infinity and never translate
    this.starScene = new THREE.Scene();
    this.starCamera = new THREE.PerspectiveCamera(60, this.W / Math.max(1, this.H), 1, 2000);
    this.starCamera.up.set(0, -1, 0);
    this.starCamera.lookAt(0, 0, 1);

    // The real sky: the 5,044 Hipparcos stars brighter than V = 6 (naked-eye
    // limit), at their true directions in ecliptic J2000, colored by B−V.
    // Three size classes by magnitude (one PointsMaterial each).
    var self = this, R = 500;
    this._starMaterials = [];
    fetch('/data/stars.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d) return;
      var s = d.s, n = s.length / 5, bins = [[], [], []];
      for (var i = 0; i < n; i++) {
        var m = s[i * 5 + 3];
        bins[m < 1.5 ? 0 : m < 3.5 ? 1 : 2].push(i);
      }
      var sizes = [3.4, 2.2, 1.35];
      bins.forEach(function (idx, b) {
        var pos = new Float32Array(idx.length * 3), col = new Float32Array(idx.length * 3);
        idx.forEach(function (i, k) {
          pos[k * 3] = R * s[i * 5]; pos[k * 3 + 1] = R * s[i * 5 + 1]; pos[k * 3 + 2] = R * s[i * 5 + 2];
          var c = _bvToRgb(s[i * 5 + 4]), lum = Math.max(0.28, Math.min(1, 0.3 + (6.2 - s[i * 5 + 3]) / 6.5));
          col[k * 3] = c[0] * lum; col[k * 3 + 1] = c[1] * lum; col[k * 3 + 2] = c[2] * lum;
        });
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        var mat = new THREE.PointsMaterial({ size: sizes[b] * self.DPR, sizeAttenuation: false, vertexColors: true,
          transparent: true, opacity: 0.95, depthWrite: false });
        if (b === 0) self._starMaterial = mat;
        self._starMaterials.push(mat);
        var pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false;
        self.starScene.add(pts);
      });
    }).catch(function () {});
  }

  // Photosphere, corona, glare and light shafts: src/renderer/sun.js
  _buildSun() {
    this._sunView = new SunView(this);
  }

  /** Replace the drawn orbit of one body (planet|neo|dwarf|comet, index) —
   *  orbits change: osculating elements evolve, Apophis turns Apollo in 2029 */
  setOrbitPoints(kind, idx, pts) {
    var list = kind === 'planet' ? this.planets : kind === 'neo' ? this.neos
      : kind === 'dwarf' ? this._dwarfs : kind === 'comet' ? this._comets : null;
    var o = list && list[idx];
    if (!o || !o.orbit || !pts || pts.length < 9) return;
    var g = o.orbit.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    g.computeBoundingSphere();
    if (o.tail) o.tail._orbitPts = pts;
  }

  _orbitLine(orbitPts, colorHex, opacity) {
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(orbitPts, 3));
    var mat = new THREE.LineBasicMaterial({
      color: this._col(colorHex),
      transparent: true,
      opacity: opacity,
    });
    var line = new THREE.LineLoop(geo, mat);
    line.frustumCulled = false;
    return line;
  }

  _buildPlanets() {
    var self = this;
    // Geometry poles are ±Y by default — bake them onto ±Z so the geographic
    // pole points at ecliptic north (+Z) and the sidereal spin is rotation.z.
    this._sphereGeoHi = new THREE.SphereGeometry(1, 32, 16);
    this._sphereGeoHi.rotateX(Math.PI / 2);
    this.planets = (this.opts.planets || []).map(function (def, i) {
      var group = new THREE.Group();
      group.visible = false;
      // The pole is baked along +Z: the group carries the body's real pole
      // frame (IAU), the sphere's rotation.z carries the prime meridian W
      var pq = poleQuat(def.key);
      if (pq) group.quaternion.copy(pq);
      self.scene.add(group);

      var isEarth = def.key === 'earth';
      var mat = new THREE.MeshStandardMaterial({
        color: self._col(def.color),
        roughness: 0.85,
        metalness: 0.0,
        emissive: isEarth ? self._col('#2255cc') : new THREE.Color(0x000000),
        emissiveIntensity: isEarth ? 0.35 : 0,
      });
      var sphere = new THREE.Mesh(self._sphereGeoHi, mat);
      // Oblate: the pole runs along local +Z, so the polar radius is R(1 − f)
      sphere.scale.z = 1 - (FLATTENING[def.key] || 0);
      group.add(sphere);

      if (isEarth) {
        // Weak blue point light riding with Earth — lifts nearby asteroids.
        // Light range/intensity ignore the parent's scale; only position
        // inherits. Range 0.05 AU: with the near-zero ambient a system-wide
        // reach would tint half the map blue.
        group.add(new THREE.PointLight(0x4488ff, 0.5, 0.05));
        // Everything seen from closer than a dot: src/renderer/earth.js
        self._earthView = new EarthView(self, group);
        self._satView = new SatView(self);          // src/renderer/satellites.js
      }

      // Glow sprite (Earth/Jupiter always, any planet during a conjunction).
      // Child of the scaled group, so its scale is a ratio of the body radius.
      var glowMat = new THREE.SpriteMaterial({
        map: self._glowTexture,
        color: self._col(def.color),
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
      });
      var glow = new THREE.Sprite(glowMat);
      glow.scale.setScalar(6);
      glow.visible = !!def.glow;
      group.add(glow);

      var ring = null;
      if (def.ring) {
        // Saturn's rings live in saturnRings.js: measured optical depth, real
        // radii (C ring to F ring), shadows both ways, and the boulders up
        // close. The globe gets a finer mesh because from the rings its limb
        // fills the sky, and 32 segments read as a polygon.
        sphere.geometry = new THREE.SphereGeometry(1, 144, 72).rotateX(Math.PI / 2);
        self._rings = new SaturnRings(self, group, mat);
        ring = self._rings.disc;
      }
      // The other giants' rings: faint, narrow, real radii (in planet radii)
      var fr = FAINT_RINGS[def.key];
      if (fr) {
        fr.bands.forEach(function (b) {
          var g = new THREE.RingGeometry(b[0] / fr.R, b[1] / fr.R, 192, 1);
          var m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
            color: self._col(b[3]), transparent: true, opacity: b[2],
            side: THREE.DoubleSide, depthWrite: false,
          }));
          group.add(m);
        });
      }

      var orbit = self._orbitLine(def.orbitPts, def.color, 0.25);
      orbit.visible = false;
      self.scene.add(orbit);

      return {
        def: def,
        group: group,
        sphere: sphere,
        ring: ring,
        glow: glow,
        orbit: orbit,
      };
    });
    this._earthIdx = this.planets.findIndex(function (p) { return p.def.key === 'earth'; });
  }

  _buildMoons() {
    var self = this;
    // Parent lookup: planet key → index into this.planets / frame.planets
    this._planetIdxByKey = {};
    this.planets.forEach(function (p, i) { self._planetIdxByKey[p.def.key] = i; });

    // …or dwarf-planet id → index into frame.dwarfPlanets (Charon → Pluto)
    this._dwarfIdxById = {};
    (this.opts.dwarfPlanets || []).forEach(function (dd, i) { self._dwarfIdxById[dd.def.id] = i; });

    this._moonGeoShared = new THREE.SphereGeometry(1, 24, 16);
    this._moonGeoRound = new THREE.SphereGeometry(1, 160, 80);      // the ones with a map: their edge has to look round
    this._moons = {};
    MOONS.forEach(function (data) {
      var mat = new THREE.MeshStandardMaterial({
        color: self._col(MOON_FALLBACK[data.id] != null ? MOON_FALLBACK[data.id] : 0x999999),
        roughness: 0.95,
        metalness: 0.0,
      });
      var mesh = new THREE.Mesh(self._moonGeoShared, mat), round = MOON_MAP[data.id] != null || data.id === 'charon' ? self._moonGeoRound : null;
      // Texture pole → +Z. Euler XYZ applies the tidal spin (rotation.y)
      // about the geometry pole BEFORE this pre-tilt.
      mesh.rotation.x = Math.PI / 2;
      var group = new THREE.Group();
      group.add(mesh);
      group.visible = false;
      // The moon's own pole follows its orbital plane (the parent's equator):
      // the tidal-lock yaw below then turns it about the right axis
      var haze = data.id === 'titan' ? self._titanHaze() : null; if (haze) group.add(haze);
      var mq = moonPlaneQuat(data);
      if (mq) group.quaternion.copy(mq);
      self.scene.add(group);

      // Orbit ring baked at radius a in the moon's orbital plane,
      // recentred on the parent every frame
      var N = 128, pts = new Float32Array(N * 3);
      moonOrbitRing(data, 0, N, pts);
      var ogeo = new THREE.BufferGeometry();
      ogeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      var orbit = new THREE.LineLoop(ogeo, new THREE.LineBasicMaterial({
        color: 0x888888,
        transparent: true,
        opacity: 0.12,
      }));
      orbit.frustumCulled = false;
      orbit.visible = false;
      self.scene.add(orbit);

      self._moons[data.id] = {
        data: data, group: group, mesh: mesh, orbit: orbit, haze: haze, round: round,
        screen: null, labelOn: false,
      };
    });
  }

  // Dwarf planets (Parte 4): sphere fallback now, GLB from the manifest when
  // it arrives. Positions come from the page (frame.dwarfPlanets — radar.ejs
  // solves the Kepler elements); orbit polylines come in via opts.
  _buildDwarfPlanets() {
    var self = this;
    this._dwarfs = (this.opts.dwarfPlanets || []).map(function (dd) {
      var def = dd.def;
      var group = new THREE.Group();
      group.visible = false;
      self.scene.add(group);
      var mesh = new THREE.Mesh(self._moonGeoShared, new THREE.MeshStandardMaterial({
        color: self._col(def.color),
        roughness: 0.95,
        metalness: 0.0,
      }));
      mesh.rotation.x = Math.PI / 2;               // texture pole → +Z
      group.add(mesh);
      // Órbita: cinza-esverdeado, sutilmente distinta das dos planetas
      var orbit = self._orbitLine(dd.orbitPts, '#8a9a84', 0.28);
      orbit.visible = false;
      self.scene.add(orbit);
      return { def: def, group: group, mesh: mesh, model: null, orbit: orbit, screen: null };
    });
  }

  // Comets (Parte 5): GLB/sphere nucleus + dashed orbit + coma sprite +
  // PointLight + a particle CometTail (dust + ion). Coma and tails are
  // scene-level (world units — a child of the min-px group would inherit its
  // scale).
  _buildComets() {
    var self = this;
    this._comets = (this.opts.comets || []).map(function (cd) {
      var def = cd.def;
      var group = new THREE.Group();
      group.visible = false;
      self.scene.add(group);
      var mesh = new THREE.Mesh(self._moonGeoShared, new THREE.MeshStandardMaterial({
        color: self._col(def.color),
        roughness: 0.98,
        metalness: 0.0,
      }));
      mesh.rotation.x = Math.PI / 2;
      group.add(mesh);

      // Coma: additive radial-gradient sprite, scene-level so its size stays
      // in world units. Bright blue-white head to match the reference photo;
      // scale/opacity/pulse are driven per frame in _drawComets.
      var comaCol = self._col(0xdfeaff);
      var coma = new THREE.Sprite(new THREE.SpriteMaterial({
        map: self._glowTexture,
        color: comaCol,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      }));
      coma.visible = false;
      self.scene.add(coma);
      // Weak blue-white point light near perihelion. Intensity toggles, never
      // the light COUNT — a changing count recompiles every material's shader.
      var light = new THREE.PointLight(0xaaccee, 0.0, 0.6);
      group.add(light);

      // Dashed dark-cyan orbit (world-unit dashes; needs line distances)
      var ogeo = new THREE.BufferGeometry();
      ogeo.setAttribute('position', new THREE.BufferAttribute(cd.orbitPts, 3));
      var orbit = new THREE.LineLoop(ogeo, new THREE.LineDashedMaterial({
        color: self._col('#2a7f8a'),
        transparent: true, opacity: 0.12, dashSize: 0.18, gapSize: 0.12,
      }));
      orbit.computeLineDistances();
      orbit.frustumCulled = false;
      orbit.visible = false;
      self.scene.add(orbit);

      // Particle tails (dust + ion) — pooled Points added to the main scene
      var tail = new CometTail(self.scene, self._glowTexture, def.tail_color, cd.orbitPts);
      tail.Q1 = COMET_Q1[def.id] || 1e28;

      return {
        def: def, group: group, mesh: mesh, model: null,
        coma: coma, light: light, orbit: orbit, tail: tail, screen: null,
      };
    });
  }

  _buildNEOs() {
    var self = this;
    // On the map each one is 1.5 px wide: one small ball serves them all. The
    // real shape is built when you go there (promote)
    var geo = new THREE.IcosahedronGeometry(1, 1), stone = new THREE.MeshStandardMaterial({ color: this._col('#8a7a6a'), roughness: 0.92, metalness: 0.04 });
    this.neos = (this.opts.neos || []).map(function (def) {
      var style = ORBIT_STYLE[def.risk] || ORBIT_STYLE.safe;

      // Rock with a backface-hull outline in the risk color
      var group = new THREE.Group();
      var rock = new THREE.Mesh(geo, stone);
      group.add(rock);
      var outline = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: self._col(RISK_COLOR[def.risk] || '#f0f4ff'),
        side: THREE.BackSide,
      }));
      outline.scale.setScalar(1.08);
      group.add(outline);
      self.scene.add(group);

      var orbit = self._orbitLine(def.orbitPts, style.color, style.base);
      self.scene.add(orbit);

      return { def: def, group: group, rock: rock, outline: outline, orbit: orbit, style: style };
    });

    // The selected one's orbit: a white wake, bright at the asteroid and fading
    // the way it came from, so the line also says where it is going
    this._wakeN = 258;
    var wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this._wakeN * 3), 3).setUsage(THREE.DynamicDrawUsage));
    var wc = new Float32Array(this._wakeN * 3);
    for (var w = 0; w < this._wakeN; w++) wc[w * 3] = wc[w * 3 + 1] = wc[w * 3 + 2] = 0.07 + 0.75 * Math.pow(1 - w / (this._wakeN - 1), 1.8);
    wg.setAttribute('color', new THREE.BufferAttribute(wc, 3));
    this._wake = new THREE.Line(wg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this._wake.frustumCulled = false; this._wake.visible = false;
    this.scene.add(this._wake);
  }

  /** Lays the wake along the orbit's own points (ordered in time), from p backwards */
  _drawWake(n, p) {
    var o = n.orbit.geometry.attributes.position.array, N = o.length / 3, P = this._wake.geometry.attributes.position, a = P.array, k = 0, best = Infinity, i, j;
    for (i = 0; i < N; i++) { var d = Math.pow(o[i * 3] - p.x, 2) + Math.pow(o[i * 3 + 1] - p.y, 2) + Math.pow(o[i * 3 + 2] - p.z, 2); if (d < best) { best = d; k = i; } }
    var q = (k + 1) % N, r = (k + N - 1) % N, ahead = 0;
    for (j = 0; j < 3; j++) ahead += ([p.x, p.y, p.z][j] - o[k * 3 + j]) * (o[q * 3 + j] - o[r * 3 + j]);
    if (ahead < 0) k = r;
    var M = this._wakeN;
    a[0] = a[(M - 1) * 3] = p.x; a[1] = a[(M - 1) * 3 + 1] = p.y; a[2] = a[(M - 1) * 3 + 2] = p.z;
    for (i = 1; i < M - 1; i++) { var m = ((k - Math.round((i - 1) * (N - 1) / (M - 3))) % N + N) % N; a[i * 3] = o[m * 3]; a[i * 3 + 1] = o[m * 3 + 1]; a[i * 3 + 2] = o[m * 3 + 2]; }
    P.needsUpdate = true;
  }

  _buildCone() {
    // Uncertainty ribbon: fixed vertex count, positions rewritten per frame
    var N = 101;
    this._coneN = N;
    var geo = new THREE.BufferGeometry();
    var pos = new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pos);
    var idx = [];
    for (var k = 0; k < N - 1; k++) {
      var a = k, b = N + k, a1 = k + 1, b1 = N + k + 1;
      idx.push(a, b, a1, b, b1, a1);
    }
    geo.setIndex(idx);
    this._coneMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.cone = new THREE.Mesh(geo, this._coneMat);
    this.cone.frustumCulled = false;
    this.cone.visible = false;
    this.scene.add(this.cone);
  }

  // Titan's air: thicker than ours, orange below and a thin blue veil on top
  _titanHaze() {
    // The disc is worked out per pixel, so the edge is a true circle however few triangles draw it
    // (and drawn without the depth test, which cannot tell 150 km apart; only shown from near Titan)
    var mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, uniforms: { uSun: { value: new THREE.Vector3(1, 0, 0) } },
      vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec3 vW, vO, vS; varying float vR; uniform vec3 uSun; void main() { vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); vW = mvPosition.xyz; vO = modelViewMatrix[3].xyz; vR = length(modelViewMatrix[0].xyz) * 1.045; vS = mat3(viewMatrix) * uSun; gl_Position = projectionMatrix * mvPosition;\n#include <logdepthbuf_vertex>\n}',
      fragmentShader: '#include <common>\n#include <logdepthbuf_pars_fragment>\nvarying vec3 vW, vO, vS; varying float vR; void main() {\n#include <logdepthbuf_fragment>\nvec3 d = normalize(vW), o = vO / vR; float b = dot(o, d); vec3 q = o - d * b; float c = sqrt(max(0.0, 1.0 - dot(q, q))); vec3 n = normalize(d * (b - c) - o); float day = smoothstep(-0.30, 0.42, dot(n, normalize(vS))), rim = 1.0 - c, edge = smoothstep(0.0, 0.26, c), body = 0.52 + 0.42 * pow(rim, 2.0); vec3 k = mix(vec3(0.62, 0.33, 0.085), vec3(0.30, 0.30, 0.56), smoothstep(0.72, 0.96, rim)); gl_FragColor = linearToOutputTexel(vec4(k * day, body * edge * mix(0.30, 1.0, day))); }' });
    var m = new THREE.Mesh(new THREE.SphereGeometry(1.06, 96, 48), mat); m.renderOrder = 3; return m;
  }

  _loadTextures() {
    var self = this;
    var base = this._textureBase;

    function load(file, onOk) {
      self._texLoader.load(base + file, function (tex) {
        tex.encoding = THREE.sRGBEncoding;
        tex.anisotropy = Math.min(4, self.renderer.capabilities.getMaxAnisotropy());
        onOk(tex);
      }, undefined, function () {
        // Fallback: keep the flat catalog color. Never block rendering.
      });
    }

    Object.keys(this._moons).forEach(function (id) {
      var m = self._moons[id];
      if (MOON_NO_TEX[id]) return;
      load(moonTexFile(id), function (tex) {
        m.mesh.material.map = tex;
        m.mesh.material.color.setScalar(MOON_MAP[id] != null ? MOON_GAIN : 1);
        m.mesh.material.needsUpdate = true;
      });
    });

    this.planets.forEach(function (p) {
      load(p.def.key + '.jpg', function (tex) {
        p.sphere.material.map = tex;
        p.sphere.material.color.set(0xffffff);
        p.sphere.material.needsUpdate = true;
      });
    });
  }

  /* ── Public API ────────────────────────────────────────────────────────── */

  resize() {
    var rect = this.container.getBoundingClientRect();
    this.W = Math.max(1, rect.width);
    this.H = Math.max(1, rect.height);
    this.DPR = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

    this.renderer.setPixelRatio(this.DPR);
    this.renderer.setSize(this.W, this.H);

    this.overlay.width = this.W * this.DPR;
    this.overlay.height = this.H * this.DPR;
    this.overlay.style.width = this.W + 'px';
    this.overlay.style.height = this.H + 'px';

    this.starCamera.aspect = this.W / this.H;
    this.starCamera.updateProjectionMatrix();

    this.camera.aspect = this.W / this.H;
    this.camera.updateProjectionMatrix();

    if (this._ship) {
      this._ship.cam.aspect = this.W / this.H;
      this._ship.cam.updateProjectionMatrix();
    }

    var dpr = this.DPR, sz = [3.4, 2.2, 1.35];
    (this._starMaterials || []).forEach(function (m, k) { m.size = sz[k] * dpr; });
    if (this._mpcPoints) this._mpcPoints.material.size = 1.0 * this.DPR;
  }

  /**
   * Register the MPC point cloud. The page OWNS `positions` and mutates it in
   * place every frame; we only re-upload. Called once after the catalog loads.
   */
  setMPC(positions, colors, count) {
    if (this._mpcPoints) {
      this.scene.remove(this._mpcPoints);
      this._mpcPoints.geometry.dispose();
      this._mpcPoints.material.dispose();
    }
    var geo = new THREE.BufferGeometry();
    var posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setDrawRange(0, count);
    var mat = new THREE.PointsMaterial({
      size: 1.0 * this.DPR,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    // Zooming in has to pull single asteroids out of the haze: points near the
    // depth the camera looks at grow and brighten, the far side of the cloud
    // stays fine dust. aSel marks a selected area (1 in, 0 out, uSel = active).
    var sel = new THREE.BufferAttribute(new Uint8Array(count), 1);
    geo.setAttribute('aSel', sel);
    var U = this._mpcU = { uZoom: { value: 0 }, uDist: { value: 7 }, uSel: { value: 0 } };
    mat.onBeforeCompile = function (sh) {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'attribute float aSel;\nuniform float uZoom, uDist, uSel;\nvarying float vNear, vSel;\n' +
        sh.vertexShader.replace('gl_PointSize = size;', [
          'vNear = uZoom * (1.0 - smoothstep(0.9, 3.0, gl_Position.w / uDist));',
          'vSel = mix(-1.0, aSel, uSel);',
          'gl_PointSize = size * (1.0 + 3.2 * vNear) * (vSel > 0.5 ? 1.7 : 1.0) + (vSel > 0.5 ? 1.5 : 0.0);',
        ].join('\n'));
      sh.fragmentShader = 'varying float vNear, vSel;\n' + sh.fragmentShader.replace('#include <premultiplied_alpha_fragment>', [
        '#include <premultiplied_alpha_fragment>',
        'float rr = length(gl_PointCoord - 0.5) * 2.0;',
        'float dot_ = mix(1.0, 1.0 - smoothstep(0.72, 1.0, rr), max(vNear, step(0.5, vSel)));',
        'gl_FragColor.a = dot_ * (vSel > 0.5 ? 1.0 : vSel > -0.5 ? 0.10 : mix(opacity, 0.95, vNear));',
        'if (vSel > 0.5) gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), 0.35);',
      ].join('\n'));
    };
    this._mpcSel = sel;
    this._mpcPoints = new THREE.Points(geo, mat);
    this._mpcPoints.frustumCulled = false;
    this._mpcPoints.visible = false;
    this.scene.add(this._mpcPoints);
  }

  /** Light up part of the cloud (indices into the catalog) and dim the rest; null = off */
  setMPCSelection(idx) {
    if (!this._mpcSel) return;
    this._mpcSel.array.fill(0);
    if (idx) for (var i = 0; i < idx.length; i++) this._mpcSel.array[idx[i]] = 1;
    this._mpcSel.needsUpdate = true;
    this._mpcU.uSel.value = idx ? 1 : 0;
  }

  /** Create the 3D mesh for a promoted/focused asteroid — a real NASA shape
   *  model when the designation maps to a downloaded GLB, PBR procedural
   *  otherwise. orbitPts (optional Float32Array, stride 3) draws the object's
   *  full heliocentric orbit alongside the mesh. */
  promote(designation, name, orbitPts) {
    this.demote();
    var seed  = _hashString(String(designation || 'asteroid'));
    var geo   = generateArchetypeGeometry(seed, 3);
    var mesh  = new THREE.Mesh(geo, this._getRockMaterial(seed));
    var group = new THREE.Group();
    group.add(mesh);
    group.visible = false;
    this.scene.add(group);
    this._promoMesh = group;
    this._promoDisposables = [geo];
    this._promoModelKey = null;

    if (orbitPts && orbitPts.length >= 9) {
      this._promoOrbit = this._orbitLine(orbitPts, '#6fb4ff', 0.5);
      this._promoOrbit.visible = false;
      this.scene.add(this._promoOrbit);
    }

    var rand = _mulberry32(seed ^ 0x9e3779b9);
    this._promoAxis = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    if (this._promoAxis.lengthSq() < 1e-6) this._promoAxis.set(0.4, 1, 0.3);
    this._promoAxis.normalize();
    this._promoSpeed = 0.3 + rand() * 0.9;           // rad/s

    var key = _modelKeyFor(designation, name);
    if (!key) {
      // Manifest fuzzy-name fallback (Parte 2): any of the 1552 imported
      // DAMIT/radar models can serve a focused NEO or MPC asteroid
      var fz = this._fuzzyModel(name || designation);
      if (fz) key = fz.slug;
    }
    if (key) {
      var self = this;
      this._loadModel(key, function (inst) {
        if (!inst || self._promoMesh !== group) return;   // failed or stale
        // Manifest GLBs ship obj2gltf's default material and no UVs — dress
        // them in the shared PBR rock set. Curated NASA GLBs keep their own
        // material when it carries a texture; an untextured one (Apophis) is
        // glTF's default metal (metalness 1), which has no diffuse term and
        // renders near-black without an environment map: rock set for it too.
        var textured = false;
        inst.traverse(function (child) {
          if (child.isMesh && child.material && child.material.map) textured = true;
        });
        if (!MODEL_NOTICE[key] || !textured) {
          self._ensureSphericalUVs(inst);
          var rockMat = self._getRockMaterial(seed);
          inst.traverse(function (child) {
            if (child.isMesh) child.material = rockMat;
          });
        }
        group.remove(mesh);
        group.add(inst);
        self._promoModelKey = key;
        if (self.onModelApplied) {
          self.onModelApplied('promoted', key, MODEL_NOTICE[key] || MODEL_NOTICE_DEFAULT);
        }
      });
    }
  }

  /** RK4 trajectory + Monte Carlo cloud for the promoted asteroid. */
  setPromotedTrajectory(trajectory, mcPositions) {
    this._disposeTrajectory();
    if (trajectory && trajectory.length > 1) {
      var pts = new Float32Array(trajectory.length * 3);
      for (var i = 0; i < trajectory.length; i++) {
        pts[i * 3] = trajectory[i][0];
        pts[i * 3 + 1] = trajectory[i][1];
        pts[i * 3 + 2] = 0;
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      this._trajLine = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: this._col('#1a6cf6'),
        transparent: true,
        opacity: 0.75,
      }));
      this._trajLine.frustumCulled = false;
      this.scene.add(this._trajLine);
    }
    if (mcPositions && mcPositions.length > 4) {
      var mpts = new Float32Array(mcPositions.length * 3);
      for (var j = 0; j < mcPositions.length; j++) {
        mpts[j * 3] = mcPositions[j][0];
        mpts[j * 3 + 1] = mcPositions[j][1];
        mpts[j * 3 + 2] = 0;
      }
      var mgeo = new THREE.BufferGeometry();
      mgeo.setAttribute('position', new THREE.BufferAttribute(mpts, 3));
      this._mcPoints = new THREE.Points(mgeo, new THREE.PointsMaterial({
        color: this._col('#ff6b2b'),
        size: 5 * this.DPR,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
      }));
      this._mcPoints.frustumCulled = false;
      this.scene.add(this._mcPoints);
    }
  }

  _disposeTrajectory() {
    if (this._trajLine) {
      this.scene.remove(this._trajLine);
      this._trajLine.geometry.dispose();
      this._trajLine.material.dispose();
      this._trajLine = null;
    }
    if (this._mcPoints) {
      this.scene.remove(this._mcPoints);
      this._mcPoints.geometry.dispose();
      this._mcPoints.material.dispose();
      this._mcPoints = null;
    }
  }

  /** Dispose the promoted asteroid mesh + trajectory (dossier closed).
   *  Cached GLB assets and rock materials survive — clones share them. */
  demote() {
    if (this._promoMesh) {
      this.scene.remove(this._promoMesh);
      var dis = this._promoDisposables || [];
      for (var i = 0; i < dis.length; i++) dis[i].dispose();
      this._promoDisposables = null;
      this._promoMesh = null;
      this._promoModelKey = null;
    }
    if (this._promoOrbit) {
      this.scene.remove(this._promoOrbit);
      this._promoOrbit.geometry.dispose();
      this._promoOrbit.material.dispose();
      this._promoOrbit = null;
    }
    this._disposeTrajectory();
  }

  /* ── Shared model helpers (promoted object + focus mode) ───────────────── */

  _getRockMaterial(seed) {
    // Real AmbientCG rock set: flat gray until its pictures arrive
    var real = this._rockMaterials[(seed >>> 0) % this._rockMaterials.length];
    if (real) { if (real.userData.fetch) real.userData.fetch(); return real; }
    var idx = (seed >>> 0) % ASTEROID_ARCHETYPES.length;
    if (!this._rockMats[idx]) {
      var tex = generateRockTexture(idx + 1, 512);   // 8 fixed texture seeds
      tex.albedoTexture.anisotropy =
        Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      this._rockMats[idx] = new THREE.MeshStandardMaterial({
        map:          tex.albedoTexture,
        normalMap:    tex.normalTexture,
        roughnessMap: tex.roughnessTexture,
        roughness:    0.92,
        metalness:    0.04,
        normalScale:  new THREE.Vector2(0.85, 0.85),
      });
    }
    return this._rockMats[idx];
  }

  /**
   * Load + cache a NASA GLB by key; cb receives a normalized clone
   * (centered, unit bounding-sphere radius) or null on any failure.
   * cb fires synchronously when the model is already cached.
   */
  _loadModel(key, cb) {
    if (!this._gltfLoader) { cb(null); return; }
    var cached = this._gltfCache[key];
    if (cached === 'error') { cb(null); return; }
    if (cached) { cb(cached.clone(true)); return; }
    if (this._gltfPending[key]) { this._gltfPending[key].push(cb); return; }
    this._gltfPending[key] = [cb];
    var self = this;
    function settle(result) {
      self._gltfCache[key] = result;
      var cbs = self._gltfPending[key];
      delete self._gltfPending[key];
      for (var i = 0; i < cbs.length; i++) {
        cbs[i](result === 'error' ? null : result.clone(true));
      }
    }
    this._gltfLoader.load('/assets/models/' + key + '.glb', function (gltf) {
      try {
        var root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
        // Lighting needs real vertex normals. For meshes without them
        // GLTFLoader falls back to flatShading, i.e. normals from screen-space
        // derivatives of the view position, and those underflow float32 when
        // a km-sized body is seen at true scale from a few km away (pilot
        // mode): the model turns solid black. Compute them once instead.
        root.traverse(function (child) {
          if (!child.isMesh || !child.geometry) return;
          if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals();
          var mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach(function (m) {
            if (m && m.flatShading) { m.flatShading = false; m.needsUpdate = true; }
          });
        });
        var sph = new THREE.Box3().setFromObject(root)
          .getBoundingSphere(new THREE.Sphere());
        root.position.sub(sph.center);
        var wrap = new THREE.Group();
        wrap.add(root);
        wrap.scale.setScalar(sph.radius > 1e-9 ? 1 / sph.radius : 1);
        // Mean radius in those units: a ball only reaches 0.58 of the sphere around its box
        var sum = 0, num = 0, vq = new THREE.Vector3(); root.updateMatrixWorld(true); root.traverse(function (c) { var a = c.isMesh && c.geometry.attributes.position; if (!a) return; for (var i = 0, st = Math.max(1, Math.floor(a.count / 4000)); i < a.count; i += st) { sum += vq.fromBufferAttribute(a, i).applyMatrix4(c.matrixWorld).length(); num++; } });
        wrap.userData.mean = num && sph.radius > 1e-9 ? sum / num / sph.radius : 1;
        settle(wrap);
      } catch (e) {
        settle('error');
      }
    }, undefined, function () {
      settle('error');
    });
  }

  /* ── Manifest (imported GLB shape models — Parte 1) ────────────────────── */

  /** Exact-slug lookup across every manifest category.
   *  Returns { slug, modelPath, texturePath } or null. */
  _findModel(slug) {
    if (!this._manifest || !slug) return null;
    var cats = ['asteroids', 'comets', 'dwarf_planets', 'moons'];
    for (var c = 0; c < cats.length; c++) {
      var arr = this._manifest[cats[c]] || [];
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].slug === slug) return arr[i];
      }
    }
    return null;
  }

  // Body-prefix lookup inside ONE category list — slugs are
  // <body>_<source> ("dione_gaskell_200k_poly"), so "dione" matches exactly
  // or as "dione_…". Same rule the manifest generator used for textures.
  _findModelByBody(list, body) {
    if (!list || !body) return null;
    for (var i = 0; i < list.length; i++) {
      var s = list[i].slug;
      if (s === body || s.indexOf(body + '_') === 0) return list[i];
    }
    return null;
  }

  /** Fuzzy name → manifest entry. Normalizes to a slug ("Ra-Shalom" →
   *  "ra_shalom" → prefix test), searching asteroids first so asteroid 85 Io
   *  never collides with the moon Io. Prefix must land on a "_" boundary —
   *  the substring false positives of the first manifest are what this
   *  whole scheme replaced. */
  _fuzzyModel(name) {
    if (!this._manifest) return null;
    var norm = String(name || '').toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!norm) return null;
    var cats = ['asteroids', 'comets', 'dwarf_planets', 'moons'];
    for (var c = 0; c < cats.length; c++) {
      var hit = this._findModelByBody(this._manifest[cats[c]], norm);
      if (hit) return hit;
    }
    return null;
  }

  /** Model resolution for a catalog NEO (Parte 2): curated MODEL_MAP first
   *  (numeric designation), manifest fuzzy-name second, null = procedural. */
  _getNEOModel(neo) {
    var key = _modelKeyFor(neo.id, neo.name);
    if (key) return { key: key, modelPath: '/assets/models/' + key + '.glb' };
    var entry = this._fuzzyModel(neo.name);
    if (entry) return { key: entry.slug, modelPath: entry.modelPath };
    return null;
  }

  _onManifestLoaded() {
    this._applyMoonModels();
    this._applySmallBodyModels(this._dwarfs, this._manifest.dwarf_planets);
    this._applySmallBodyModels(this._comets, this._manifest.comets);
    this._logNEOModels();
  }

  // The imported OBJs ship POSITION only — no normals (black under any lit
  // material) and no UVs. Generate both: computed vertex normals, plus
  // spherical UVs for the equirectangular NASA maps. Non-indexed pass fixes
  // the u wrap seam per triangle; RepeatWrapping absorbs u > 1.
  _ensureSphericalUVs(root) {
    root.traverse(function (child) {
      if (!child.isMesh || !child.geometry) return;
      var geo = child.geometry;
      if (geo.attributes.uv && geo.attributes.normal) return;
      if (geo.index) { geo = geo.toNonIndexed(); child.geometry = geo; }
      if (!geo.attributes.normal) geo.computeVertexNormals();
      if (geo.attributes.uv) return;
      var pos = geo.attributes.position;
      var uv = new Float32Array(pos.count * 2);
      for (var i = 0; i < pos.count; i++) {
        var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        var r = Math.sqrt(x * x + y * y + z * z) || 1;
        uv[i * 2]     = 0.5 + Math.atan2(y, x) / (2 * Math.PI);
        uv[i * 2 + 1] = 0.5 + Math.asin(Math.max(-1, Math.min(1, z / r))) / Math.PI;
      }
      for (var t3 = 0; t3 < pos.count; t3 += 3) {
        var u0 = uv[t3 * 2], u1 = uv[(t3 + 1) * 2], u2 = uv[(t3 + 2) * 2];
        var uMax = Math.max(u0, u1, u2);
        if (uMax - Math.min(u0, u1, u2) > 0.5) {
          if (uMax - u0 > 0.5) uv[t3 * 2] += 1;
          if (uMax - u1 > 0.5) uv[(t3 + 1) * 2] += 1;
          if (uMax - u2 > 0.5) uv[(t3 + 2) * 2] += 1;
        }
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    });
  }

  // Replace the GLB's exported materials with our standard rock material and
  // pop the texture in when it arrives (never blocks the mesh showing up).
  _applyManifestMaterial(inst, texturePath, fallbackColor, gain) {
    var self = this;
    var mat = new THREE.MeshStandardMaterial({
      color: this._col(fallbackColor != null ? fallbackColor : 0x999999),
      roughness: 0.95,
      metalness: 0.0,
    });
    inst.traverse(function (child) {
      if (child.isMesh) child.material = mat;
    });
    if (gain) mat.color.multiplyScalar(gain);
    if (texturePath) {
      this._texLoader.load(texturePath, function (tex) {
        tex.encoding = THREE.sRGBEncoding;
        tex.wrapS = THREE.RepeatWrapping;            // seam-fix u may exceed 1
        tex.anisotropy = Math.min(4, self.renderer.capabilities.getMaxAnisotropy());
        mat.map = tex;
        mat.color.setScalar(gain || 1);
        mat.needsUpdate = true;
      }, undefined, function () { /* keep flat color */ });
    }
    return mat;
  }

  // Parte 3: moons whose id has a manifest shape model swap their textured
  // sphere for the real GLB. Texture-only moons (Europa, Titan, …) simply
  // keep the sphere + id.jpg path from _loadTextures().
  _applyMoonModels() {
    var self = this;
    if (!this._gltfLoader) return;
    Object.keys(this._moons).forEach(function (id) {
      var m = self._moons[id];
      var entry = self._findModelByBody(self._manifest.moons, id);
      if (!entry || id === 'europa') return;                  // Europa's model is a light-curve estimate: the real one is a ball
      m.fetch = function () { self._loadModel(entry.slug, function (inst) {
        if (!inst || m.model) return;
        self._ensureSphericalUVs(inst);
        // Same file the sphere already requested, so the browser serves it from
        // cache (the manifest textures are the multi-MB scans, not used here).
        var texFile = moonTexFile(id);
        m.modelMat = self._applyManifestMaterial(inst, MOON_NO_TEX[id] ? null : self._textureBase + texFile,
          MOON_FALLBACK[id] != null ? MOON_FALLBACK[id] : 0x999999, MOON_GAIN);
        m.model = inst; inst.scale.multiplyScalar(1 / inst.userData.mean);
        m.group.add(inst);
      }); };
    });
  }

  /** A shape model (2 to 3 MB, 200,000 triangles) is only fetched and drawn once the
   *  body is more than a dot. px: its radius on the screen */
  _shape(o, px) {
    var near = px > 6;
    if (near && o.fetch) { var f = o.fetch; o.fetch = null; f(); }
    if (o.model) o.model.visible = near;
    o.mesh.visible = !(o.model && near);
    if (o.round) o.mesh.geometry = near ? o.round : this._moonGeoShared;
  }

  // The 4096 px map, once per moon you visit
  _sharpMoon(id, m) {
    var self = this; m.sharp = true;
    this._texLoader.load(this._textureBase + 'maps/' + id + '.webp', function (tex) {
      tex.encoding = THREE.sRGBEncoding; tex.wrapS = THREE.RepeatWrapping; tex.anisotropy = Math.min(8, self.renderer.capabilities.getMaxAnisotropy());
      [m.mesh.material, m.modelMat].forEach(function (mat) { if (!mat) return; var old = mat.map; mat.map = tex; mat.color.setScalar(MOON_GAIN); mat.needsUpdate = true; if (old && old !== tex) old.dispose(); });
    }, undefined, function () { m.sharp = false; });
  }

  // Partes 4/5: dwarf planets + comets — same swap, driven by def.body
  _applySmallBodyModels(list, manifestList) {
    var self = this;
    if (!this._gltfLoader || !list) return;
    list.forEach(function (d) {
      var entry = self._findModelByBody(manifestList, d.def.body);
      if (!entry) return;
      // Skip scientific "regions" maps (false-colour geologic units — 67P ships
      // only churyumov-gerasimenko_regions.jpg). A flat dark grey-brown surface
      // reads far better than region colours splashed on the nucleus.
      var texPath = entry.texturePath;
      var fallbackColor = d.def.color;
      if (texPath && /region/i.test(texPath)) {
        texPath = null;
        fallbackColor = 0x554433;
      }
      d.fetch = function () { self._loadModel(entry.slug, function (inst) {
        if (!inst || d.model) return;
        self._ensureSphericalUVs(inst);
        self._applyManifestMaterial(inst, texPath, fallbackColor);
        d.model = inst; inst.scale.multiplyScalar(1 / inst.userData.mean);
        d.group.add(inst);
      }); };
    });
  }

  // Parte 6: log which of the 47 catalog NEOs resolve to a real shape model.
  // Diagnostic only — rendering behavior is unchanged by this.
  _logNEOModels() {
    var neos = this.opts.neos || [];
    console.log('[NEO Models]');
    for (var i = 0; i < neos.length; i++) {
      var got = this._getNEOModel(neos[i]);
      console.log('  ' + neos[i].name + ': ' + (got ? got.modelPath : 'procedural'));
    }
  }

  /**
   * Compile every effect the scenes use without stopping the page. three.js asks
   * for the result the moment it links a program, and on Windows the Sun alone
   * takes 2 to 4 s: the page froze. So the sources are taken from three.js with
   * linking switched off, linked in the background, and by the time three.js
   * asks again the browser has them ready.
   * done() also runs when the browser cannot do it in the background; step(0 to 1) on the way.
   */
  prepare(done, step) {
    var R = this.renderer, gl = R.getContext(), ext = gl.getExtension('KHR_parallel_shader_compile');
    if (!ext) { done(); return; }
    var src = new Map(), parts = new Map(), names = new Map(), jobs = new Map(), check = R.debug.checkShaderErrors, mats = new Set(), S = this._sunView;
    var fake = {
      shaderSource: function (s, t) { src.set(s, t); }, compileShader: function () {},
      attachShader: function (p, s) { parts.set(p, (parts.get(p) || []).concat(s)); },
      bindAttribLocation: function (p, i, n) { names.set(p, (names.get(p) || []).concat([[i, n]])); },
      linkProgram: function (p) {
        var j = { s: (parts.get(p) || []).map(function (s) { return [gl.getShaderParameter(s, gl.SHADER_TYPE), src.get(s)]; }), a: names.get(p) || [] };
        jobs.set(JSON.stringify(j), j);
      },
    };
    var scenes = [[this.scene, this.camera], [this.starScene, this.starCamera]].concat([S.glare, S.p1, S.p2, S.out].map(function (x) { return [x.scene, S.cam]; }));
    try {
      R.debug.checkShaderErrors = false; Object.assign(gl, fake);
      scenes.forEach(function (x) {
        R.compile(x[0], x[1]);
        x[0].traverse(function (o) { [].concat(o.material || []).forEach(function (m) { mats.add(m); }); });
      });
    } catch (e) { jobs.clear(); }
    Object.keys(fake).forEach(function (k) { delete gl[k]; });
    mats.forEach(function (m) { m.dispose(); });               // forget the empty programs; the materials stay
    R.debug.checkShaderErrors = check;

    var made = Array.from(jobs.values()).map(function (j) {
      var p = gl.createProgram();
      j.s.forEach(function (x) { var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); });
      j.a.forEach(function (x) { gl.bindAttribLocation(p, x[0], x[1]); });
      gl.linkProgram(p); return p;
    });
    var t0 = Date.now(), wait = function () {
      var left = made.filter(function (p) { return !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR); });
      if (step) step(1 - left.length / made.length + (Date.now() - t0) * 1e-6);
      if (left.length && Date.now() - t0 < 25000 && !gl.isContextLost()) { setTimeout(wait, 40); return; }
      done(); setTimeout(function () { made.forEach(function (p) { gl.deleteProgram(p); }); }, 15000);
    };
    wait();
  }

  /** Send the pictures already loaded to the graphics card, one per call: each
   *  takes a tenth of a second. Returns false when there is none left. */
  sendOne() {
    var R = this.renderer, sent = this._sent || (this._sent = new Set()), next = null;
    this.scene.traverse(function (o) {
      if (next) return;
      [].concat(o.material || []).forEach(function (m) { ['map', 'emissiveMap', 'normalMap', 'roughnessMap'].forEach(function (k) {
        var t = m[k]; if (!next && t && t.image && t.version > 0 && !sent.has(t)) next = t;
      }); });
    });
    if (!next) return false;
    sent.add(next); R.initTexture(next); return true;
  }

  /* ── Per-frame update ──────────────────────────────────────────────────── */

  /** Position the camera from the page-owned spherical state (frame.cam) and
   *  refresh the shared view-projection matrix the page's ws() reads. */
  _updateCamera(cam, ship) {
    var piloting = !!(ship && ship.active);
    // Pilot mode flies within metres of km-sized bodies, so it brings its own
    // near plane; the map/focus camera keeps the 1e-6 AU default.
    var near = piloting ? ship.near : (cam.near || 1e-6);
    if (this.camera.near !== near) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    if (piloting) {
      // The page owns the ship: position + (lagged) camera orientation arrive
      // solved, the renderer only applies them.
      this.camera.position.set(ship.x, ship.y, ship.z);
      this.camera.quaternion.set(ship.cqx, ship.cqy, ship.cqz, ship.cqw);
      this.camera.updateMatrixWorld(true);
      this._camPos.copy(this.camera.position);
      this._fillLight.position.copy(this.camera.position);
      var fe = this.camera.matrixWorld.elements;        // column 2 = local +Z (backward)
      this._fillLight.target.position.set(ship.x - fe[8], ship.y - fe[9], ship.z - fe[10]);
    } else {
      var cp = Math.cos(cam.phi), sp = Math.sin(cam.phi);
      var a = cp * Math.sin(cam.theta), b = cp * Math.cos(cam.theta), B = cam.basis;
      if (B) {                                   // angles measured on another plane (Saturn's rings)
        this.camera.position.set(
          cam.tx + cam.dist * (a * B[0][0] + b * B[1][0] + sp * B[2][0]),
          cam.ty + cam.dist * (a * B[0][1] + b * B[1][1] + sp * B[2][1]),
          cam.tz + cam.dist * (a * B[0][2] + b * B[1][2] + sp * B[2][2])
        );
      } else {
        this.camera.position.set(cam.tx + cam.dist * a, cam.ty + cam.dist * b, cam.tz + cam.dist * sp);
      }
      if (cam.up) this.camera.up.set(cam.up[0], cam.up[1], cam.up[2]);
      else this.camera.up.set(0, 0, 1);
      this.camera.lookAt(cam.tx, cam.ty, cam.tz);
      this.camera.updateMatrixWorld(true);
      this._camPos.copy(this.camera.position);
      // Camera-riding fill: lights whatever face the user is looking at
      this._fillLight.position.copy(this.camera.position);
      this._fillLight.target.position.set(cam.tx, cam.ty, cam.tz);
    }
    var lens = piloting ? 1 : cam.zoom || 1;                   // telephoto (the Moon's horizon)
    if (this.camera.zoom !== lens) { this.camera.zoom = this.starCamera.zoom = lens; this.camera.updateProjectionMatrix(); this.starCamera.updateProjectionMatrix(); }
    this._vpMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this._vpArray.set(this._vpMat.elements);
    // AU per pixel at distance 1 — multiply by a body's camera distance
    this._wpp1 = 2 * Math.tan(FOV_DEG * Math.PI / 360) / this.H / lens;
  }

  /** The shared VP matrix (Float32Array 16, column-major). Same array object
   *  every call — the page keeps one reference and reads fresh values. */
  getVPMatrix() {
    return this._vpArray;
  }

  // World → CSS-px screen coords through the current VP matrix.
  // Returns null when the point is behind the camera.
  _ws(x, y, z) {
    var e = this._vpArray;
    var cw = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (cw <= 0) return null;
    var cx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / cw;
    var cy = (e[1] * x + e[5] * y + e[9] * z + e[13]) / cw;
    return { x: (cx + 1) * 0.5 * this.W, y: (1 - cy) * 0.5 * this.H };
  }

  // Camera distance to a world point (AU) — for the min-px scale rule
  _camDist(x, y, z) {
    var dx = x - this._camPos.x, dy = y - this._camPos.y, dz = z - this._camPos.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  _drawSun(frame, dt) {
    this._sunView.update(frame.sun, dt);
    if (this._rings) this._rings.U.uBack.value = 1.2 * this._sunView.back;
    // Looking into the Sun past a body: its night side goes as dark as it is
    var dark = 1 - this._sunView.vis, E = this.planets[this._earthIdx];
    this._fillLight.intensity = 0.15 * (1 - 0.7 * dark);
    if (E) E.sphere.material.emissiveIntensity = 0.35 * (1 - 0.92 * dark);
  }

  // Inside Saturn's rings or near the Earth, the map of the solar system (orbit
  // lines, names, asteroid dots) would only cover what the camera came to see
  // The solar wind wants the planets and their orbits, but not 41,000 asteroids on top
  _bare(frame) { return this._clean(frame) || !!(frame.helio && frame.helio.clean); }
  _clean(frame) { return !!((frame.ring && frame.ring.close) || (frame.earth && frame.earth.near) || (frame.moonb && frame.moonb.near) || (this._rockView.on && this._rockView.px > 30)); }

  _drawPlanets(state, frame, dt) {
    var showOrbits = state.showPlanets && state.showOrbits && !this._clean(frame);
    for (var i = 0; i < this.planets.length; i++) {
      var p = this.planets[i];
      var f = frame.planets[i];
      p.group.visible = f.visible;
      p.orbit.visible = showOrbits && !!(state.planetToggles && state.planetToggles[p.def.key]);
      if (!f.visible) continue;
      p.group.position.set(f.x, f.y, f.z || 0);
      // Real radius with a min-px floor: a fixed dot from afar, true
      // perspective size up close (ring + halo are children — they inherit)
      var wpp = this._wpp1 * this._camDist(f.x, f.y, f.z || 0);
      var realR = REAL_RADIUS_AU[p.def.key] || 2e-5;
      var eye = !!(frame.helio && frame.helio.pov), sky = eye || !!(frame.moonb && frame.moonb.near);          // seen from the Moon or from a probe: points of light, not map markers
      var minPx = eye ? 2.5 : sky ? 1.2 : MIN_PX[p.def.key] || 3;
      var r = Math.max(realR, minPx * wpp);
      p.group.scale.setScalar(r);
      // Rotation: the IAU prime meridian at this instant, set absolutely from
      // simTime so variable simulation speed never accumulates drift. While
      // the magnetic field of this planet is shown, the page may hold the
      // spin to a slower display phase (frame.mag.W) so globe and field agree.
      var angleRad = iauSpin(p.def.key, SIM_EPOCH_D_TT + state.simTime);
      if (frame.mag && frame.mag.key === p.def.key && frame.mag.W != null) angleRad = frame.mag.W;
      p.sphere.rotation.z = angleRad;
      if (p.def.ring && this._rings) this._rings.update(f, r, angleRad, frame.ring || null);
      if (i === this._earthIdx) { this._earthView.update(frame.earth, r, angleRad, dt); p.sphere.visible = !this._earthView.on; this._satView.update(frame.sats || null, p.group, dt); }
      var conj = !!f.conj;
      // The additive glow sprite would wash out the textured close-up, so it
      // fades out once the true size beats the min-px floor
      var closeUp = realR > minPx * wpp;
      p.glow.visible = (!!p.def.glow || conj) && !closeUp && !sky;
      p.glow.scale.setScalar(conj ? 10 : 6);
      p.glow.material.opacity = conj ? 0.5 : 0.4;
    }
  }

  _drawMoons(state, frame) {
    for (var id in this._moons) {
      var m = this._moons[id];
      var pIdx = this._planetIdxByKey[m.data.parent];
      var dIdx = this._dwarfIdxById[m.data.parent];
      var pf = pIdx != null ? frame.planets[pIdx]
        : dIdx != null ? frame.dwarfPlanets[dIdx] : null;
      var pz = pf ? (pf.z || 0) : 0;                       // real ephemerides: planets have z too
      var visible = !!(pf && pf.visible);
      m.group.visible = visible;
      m.orbit.visible = false;
      m.labelOn = false;
      if (!visible) { m.screen = null; continue; }

      var lp = moonLocalPos(m.data, state.simTime);
      var mx = pf.x + lp.x, my = pf.y + lp.y, mz = pz + lp.z;
      m.group.position.set(mx, my, mz);

      // NEO-sized min-px dot from afar, true physical radius up close
      var dist = this._camDist(mx, my, mz);
      var wpp = this._wpp1 * dist;
      var r = Math.max(m.data.r, 1.5 * wpp);
      // Focused moon: promo-style floor frozen at the luna framing distance —
      // Phobos/Deimos read as real rocks instead of 2 px dots, and dollying
      // in past the frame distance grows them instead of re-shrinking
      if (state.focusTarget && state.focusTarget.type === 'moon' &&
          state.focusTarget.id === id) {
        if (m.data.r < TRUE_SIZE_R) r = Math.max(r, FOCUS_BODY_MIN_PX * this._wpp1 * Math.max(dist, FOCUS_BODY_FRAME_DIST));
        if (MOON_MAP[id] && !m.sharp) this._sharpMoon(id, m);
      }
      m.group.scale.setScalar(r); this._shape(m, r / wpp);
      if (m.haze) { m.haze.visible = dist < r * 60; m.haze.material.uniforms.uSun.value.set(-mx, -my, -mz).normalize(); }

      // Tidally locked: longitude 0 (the middle of the map, local +X) keeps
      // pointing at the parent, measured on the moon's own equator.
      // GLB shape models spin about +Z (their native spin axis — no sphere
      // pole bake), so the same lock angle goes on rotation.z there.
      if (m.data.tidal) {
        var near = this._lockV || (this._lockV = new THREE.Vector3()), inv = this._lockQ || (this._lockQ = new THREE.Quaternion());
        near.set(-lp.x, -lp.y, -lp.z).applyQuaternion(inv.copy(m.group.quaternion).invert());
        var lock = Math.atan2(near.y, near.x); m.lock = lock;
        m.mesh.rotation.y = lock;
        if (m.model) m.model.rotation.z = lock;
      }

      // Screen cache for page hit tests + labels. sep = on-screen distance to
      // the parent's centre (page skips moons buried inside the parent disc).
      var s = this._ws(mx, my, mz);
      var ps = this._ws(pf.x, pf.y, pz);
      var sep = (s && ps) ? Math.hypot(s.x - ps.x, s.y - ps.y) : 1e9;
      m.screen = s ? { x: s.x, y: s.y, r: Math.max(3, r / wpp), sep: sep } : null;

      // Orbit ring + label only while the camera is inside the parent system
      var parentDist = this._camDist(pf.x, pf.y, pz);
      var nearParent = parentDist < 1;
      // Small inner moons: ring and label only once the camera is well inside
      // the system, or Saturn would wear a dozen overlapping names from afar
      var inSystem = !m.data.minor || parentDist < m.data.a * 40;
      m.orbit.visible = !!state.showOrbits && nearParent && inSystem && !this._clean(frame);
      if (m.orbit.visible) {
        m.orbit.position.set(pf.x, pf.y, pz);
        // The ring is the moon's current ellipse: re-bake it as the elements
        // precess (and as the Moon's osculating orbit changes month to month)
        if (m.ringT == null || Math.abs(state.simTime - m.ringT) > 0.5) {
          var rpos = m.orbit.geometry.attributes.position;
          moonOrbitRing(m.data, state.simTime, rpos.count, rpos.array);
          rpos.needsUpdate = true;
          m.ringT = state.simTime;
        }
      }
      m.labelOn = nearParent && inSystem && !!s && sep > 14;
    }
  }

  /** Screen position (CSS px) + apparent radius of a moon — used by the page
   *  for hover/click hit testing. sep = on-screen distance to the parent's
   *  centre. Null when hidden or behind the camera. */
  getMoonScreenPos(id) {
    var m = this._moons[id];
    return m && m.group.visible ? m.screen : null;
  }

  /** Same contract for dwarf planets / comets, by index into the shared
   *  DWARF_PLANETS / COMETS tables (page hit tests + focus). */
  getDwarfScreenPos(i) {
    var d = this._dwarfs && this._dwarfs[i];
    return d && d.group.visible ? d.screen : null;
  }

  getCometScreenPos(i) {
    var c = this._comets && this._comets[i];
    return c && c.group.visible ? c.screen : null;
  }

  // Parte 4 — positions arrive solved from the page (frame.dwarfPlanets)
  _drawDwarfPlanets(state, frame, dt) {
    if (!this._dwarfs || !frame.dwarfPlanets) return;
    for (var i = 0; i < this._dwarfs.length; i++) {
      var d = this._dwarfs[i];
      var f = frame.dwarfPlanets[i];
      var visible = !!(f && f.visible);
      d.group.visible = visible;
      d.orbit.visible = visible && !!state.showOrbits && !this._bare(frame);
      if (!visible) { d.screen = null; continue; }
      d.group.position.set(f.x, f.y, f.z);
      // Min-px 3: smaller than planets, bigger than the asteroid cloud
      var dist = this._camDist(f.x, f.y, f.z);
      var wpp = this._wpp1 * dist;
      var r = Math.max(d.def.r, (d.def.minPx || 3) * wpp);
      if (state.focusTarget && state.focusTarget.type === 'dwarf' &&
          state.focusTarget.idx === i) {
        if (d.def.r < TRUE_SIZE_R) r = Math.max(r, FOCUS_BODY_MIN_PX * this._wpp1 * Math.max(dist, FOCUS_BODY_FRAME_DIST));
      }
      d.group.scale.setScalar(r); this._shape(d, r / wpp);
      // Slow spin — sphere about its baked pole, GLB about native +Z
      var spin = state.simTime * 0.7;
      d.mesh.rotation.y = spin;
      if (d.model) d.model.rotation.z = spin;
      var s = this._ws(f.x, f.y, f.z);
      d.screen = s ? { x: s.x, y: s.y, r: Math.max(4, r / wpp) } : null;
    }
  }

  // Parte 5 — comets: nucleus + coma + particle CometTail (dust + ion)
  _drawComets(state, frame, dt) {
    if (!this._comets || !frame.comets) return;
    var simDt = frame.simDt || 1.0;
    for (var i = 0; i < this._comets.length; i++) {
      var c = this._comets[i];
      var f = frame.comets[i];
      var visible = !!(f && f.visible);
      c.group.visible = visible;
      c.orbit.visible = visible && !!state.showOrbits && !this._clean(frame);
      if (!visible) {
        c.screen = null; c.coma.visible = false; c.light.intensity = 0;
        if (c.tail) c.tail.hide();
        continue;
      }
      c.group.position.set(f.x, f.y, f.z);
      var dist = this._camDist(f.x, f.y, f.z);
      var wpp = this._wpp1 * dist;
      var r = Math.max(c.def.r, (c.def.minPx || 2.5) * wpp);
      if (state.focusTarget && state.focusTarget.type === 'comet' &&
          state.focusTarget.idx === i) {
        r = Math.max(r, FOCUS_BODY_MIN_PX * this._wpp1 * Math.max(dist, FOCUS_BODY_FRAME_DIST));
      }
      c.group.scale.setScalar(r); this._shape(c, r / wpp);
      var spin = state.simTime * 1.3;
      c.mesh.rotation.y = spin;
      if (c.model) c.model.rotation.z = spin;

      // Particle tails — CometTail owns the smoothed activation (crossing
      // 2.5 AU ramps up/down over seconds). Emission boosts while focused.
      var sunDist = f.sunDist || Math.hypot(f.x, f.y, f.z) || 1e-6;
      var focusBoost = !!(state.focusTarget && state.focusTarget.type === 'comet' &&
                          state.focusTarget.idx === i);
      if (c.tail) {
        this._cometPos.set(f.x, f.y, f.z);
        c.tail.update(this._cometPos, this._sunOrigin, sunDist, simDt, focusBoost);
      }
      var act = c.tail ? c.tail.activity() : Math.min(1, cometG(sunDist));
      c.light.intensity = act > 0.02 ? 0.4 * Math.min(1, act * 2) : 0;

      // Coma sprite (scene-level, world units with a px floor so it also reads
      // on the wide map). Focused comet gets a big bright blue-white bloom head
      // (50–140 px), like the reference photo; on the map it's a small halo.
      var comaWorld = c.def.r * 300 * act * (focusBoost ? 3 : 1) + c.def.r * 2;
      var comaPx = (focusBoost ? (50 + act * 90) : (14 * act + 3)) * wpp;
      var pulse = 1 + 0.05 * Math.sin(performance.now() * 0.002);
      c.coma.position.set(f.x, f.y, f.z);
      c.coma.scale.setScalar(Math.max(comaWorld, comaPx) * pulse);
      c.coma.material.opacity = focusBoost ? Math.min(0.9, act * 0.6 + 0.3) : act * 0.55;
      c.coma.visible = act > 0.01;

      var s = this._ws(f.x, f.y, f.z);
      c.screen = s ? { x: s.x, y: s.y, r: Math.max(4, r / wpp) } : null;
    }
  }

  _drawNEOs(state, frame) {
    // The focused NEO is rendered as its promoted 3D mesh (procedural rock or
    // NASA GLB, _drawPromotedObject) — the whole map group hides while that
    // NEO is the focus target. The index arrives as flat frame data
    // (frame.focusNeoIdx): the renderer stays out of the page's focus state.
    var focusNeo = (frame.focusNeoIdx != null) ? frame.focusNeoIdx : -1;
    var MAP_NEO_PX = 1.5;    // fixed small marker size in the general map
    for (var i = 0; i < this.neos.length; i++) {
      var n = this.neos[i];
      var f = frame.neos[i];
      var isSel = i === frame.selIdx;
      n.group.visible = i !== focusNeo && !this._bare(frame);
      // Only the one pointed at, unless every orbit was asked for. The selected
      // one has its wake
      n.orbit.visible = !this._bare(frame) && !isSel && (i === frame.hovIdx || !!state.showNeo);
      if (n.group.visible) {
        n.group.position.set(f.x, f.y, f.z);
        // Catalog NEOs carry no reliable physical radius (1e-9 AU stand-in):
        // the min-px floor decides the on-screen size. The focused NEO never
        // scales up here — it hides (visible=false above) and _promoMesh
        // renders in its place at PROMO_MIN_PX.
        var wpp = this._wpp1 * this._camDist(f.x, f.y, f.z);
        n.group.scale.setScalar(Math.max(1e-9, MAP_NEO_PX * wpp));
        n.group.rotation.y += 0.003;             // slow tumble — life on the map
      }
      n.orbit.material.opacity = n.style.base;
    }
    var sel = frame.selIdx >= 0 && !this._bare(frame) ? this.neos[frame.selIdx] : null;
    this._wake.visible = !!sel;
    if (sel) this._drawWake(sel, frame.neos[frame.selIdx]);
  }

  _drawConeMesh(state, frame) {
    var c = frame.cone;
    // Hidden while focused: at focus dolly distances the wide translucent
    // ribbon (orange when the selection is risky) slices through the frustum
    // and washes the whole close-up in its color.
    // Same reason in pilot mode: the ship flies right through it.
    this.cone.visible = !!(c && c.active && !state.focusTarget && !this._bare(frame) && !(frame.ship && frame.ship.active));
    if (!this.cone.visible) return;
    var N = Math.min(this._coneN, c.count);
    var pos = this.cone.geometry.attributes.position;
    var arr = pos.array;
    for (var k = 0; k < N; k++) {
      arr[k * 3] = c.upper[k * 3];
      arr[k * 3 + 1] = c.upper[k * 3 + 1];
      arr[k * 3 + 2] = c.upper[k * 3 + 2];
      var o = (this._coneN + k) * 3;
      arr[o] = c.lower[k * 3];
      arr[o + 1] = c.lower[k * 3 + 1];
      arr[o + 2] = c.lower[k * 3 + 2];
    }
    pos.needsUpdate = true;
    this._coneMat.color = this._col(c.risky ? '#ff6b2b' : '#1a6cf6');
    this._coneMat.opacity = c.risky ? 0.10 : 0.08;
  }

  _drawMPCAsteroids(state, frame) {
    if (!this._mpcPoints) return;
    // From inside Saturn's rings the asteroid belt is far too faint to see
    var show = !!(state.showMPC && frame.mpcDirty) && !this._bare(frame);
    this._mpcPoints.visible = show;
    this._mpcU.uDist.value = frame.cam.dist;
    this._mpcU.uZoom.value = (frame.ship && frame.ship.active) || state.focusTarget ? 0
      : Math.max(0, Math.min(1, Math.log(3 / frame.cam.dist) / Math.log(3 / 0.08)));
    if (show && frame.mpcTo > frame.mpcFrom) {              // the stretch the page wrote since the last upload
      var pa = this._mpcPoints.geometry.attributes.position;
      pa.updateRange.offset = frame.mpcFrom * 3; pa.updateRange.count = (frame.mpcTo - frame.mpcFrom) * 3; pa.needsUpdate = true;
      frame.mpcFrom = Infinity; frame.mpcTo = 0;
    }
  }

  _drawPromotedObject(state, frame, dt) {
    var active = !!(frame.promoted && frame.promoted.active);
    if (this._promoMesh) {
      this._promoMesh.visible = active;
      if (active) {
        var pr = frame.promoted;
        // Real radius estimated from H (page-computed) with a min-px floor.
        // Geometry base radius is 1.0 (procedural meshes normalized to unit
        // max radius, GLB wrapped to a unit bounding sphere), so the AU
        // radius IS the scale. The big PROMO_MIN_PX floor applies ONLY
        // while this asteroid is the focus target — a dossier promotion seen
        // from the map keeps the small 8px marker floor, otherwise the rock
        // dwarfs the whole inner system.
        // While focused, the min-px floor is evaluated at FOCUS_FRAME_DIST
        // (not the live camera distance): the world size stays constant, so
        // the wheel dolly reads as a real approach — 60 px at the entry
        // framing, growing to fill the screen near _focusMinDist.
        var dist = this._camDist(pr.x, pr.y, pr.z);
        var wpp = this._wpp1 * (pr.focused ? Math.max(dist, FOCUS_FRAME_DIST) : dist);
        var minPx = pr.focused ? PROMO_MIN_PX : 8;
        var scale = Math.max(pr.radius || 0, minPx * wpp);
        this._promoMesh.position.set(pr.x, pr.y, pr.z);
        this._promoMesh.scale.setScalar(scale);
        this._promoMesh.rotateOnAxis(this._promoAxis, this._promoSpeed * dt);
      }
    }
    // Warm sun-position point light for the asteroid close-up — lifts the
    // rock's lit side above the minimal ambient while the camera hugs it.
    // Also on for focused moons/dwarfs/comets: same close-up, same need.
    var tgF = state.focusTarget;
    var smallBodyFocus = !!(tgF && (tgF.type === 'moon' || tgF.type === 'dwarf' || tgF.type === 'comet'));
    if ((active && frame.promoted.focused) || smallBodyFocus) {
      if (!this._focusAstLight) {
        this._focusAstLight = new THREE.PointLight(0xfff5e0, 1.5, 0, 2);
        this._focusAstLight.position.set(0, 0, 0);   // the Sun
        this.scene.add(this._focusAstLight);
      }
      this._focusAstLight.visible = true;
    } else if (this._focusAstLight) {
      this._focusAstLight.visible = false;
    }
    if (this._promoOrbit) this._promoOrbit.visible = active;
    if (this._trajLine) this._trajLine.visible = active;
    if (this._mcPoints) this._mcPoints.visible = active;
  }

  /* ── Magnetosphere (focus mode toggle) ─────────────────────────────────── */

  // frame.mag = { key, kind, data, products, W }: key names the body whose
  // field is on (kind 'planet' | 'moon') or null; data and products are the
  // physics worker's results, relayed by the page. Views are built on first
  // use and cached; they cross-fade when the focus hops between bodies.
  _drawMagnetosphere(state, frame, dt) {
    var mag = frame.mag;
    var want = mag && mag.key ? mag.key : null;
    if (!this._magViews) {
      if (!want) return;
      this._magViews = {};
      this._magTime = 0;
      this._magRes = new THREE.Vector2();
    }
    this._magTime += dt;
    if (want && !this._magViews[want]) {
      this._magViews[want] = new MagnetosphereView(this.scene, want, this._glowTexture);
      this._magViews[want].kind = mag.kind;
    }
    if (want) {
      var wv = this._magViews[want];
      if (mag.data && mag.data.key === want) wv.setData(mag.data);
      if (mag.products && mag.products.key === want) wv.setProducts(mag.products);
    }
    this._magRes.set(this.W, this.H);
    this._magLabel = null;
    for (var key in this._magViews) {
      var v = this._magViews[key];
      var target = key === want && v.data ? 1 : 0;
      v.opacity += (target - v.opacity) * Math.min(1, dt * 4);
      if (target === 0 && v.opacity < 0.004) v.opacity = 0;

      var pos = null, radius = 0;
      if (v.kind === 'planet') {
        var p = this.planets[this._planetIdxByKey[key]];
        if (p && p.group.visible) { pos = p.group.position; radius = REAL_RADIUS_AU[key]; }
      } else {
        var m = this._moons[key];
        if (m && m.group.visible) { pos = m.group.position; radius = m.data.r; }
      }
      if (!pos) { v.opacity = 0; v.root.visible = false; continue; }
      v.update(pos, radius, { dt: dt, time: this._magTime, camera: this.camera, res: this._magRes });
      if (key === want && v.data && v.data.meshes) this._magLabel = { view: v, pos: pos, radius: radius };
    }
  }

  // Names on the 2D overlay where the computed boundaries cross the Sun line
  _drawMagLabels(g) {
    var ml = this._magLabel;
    if (!ml || ml.view.opacity < 0.05) return;
    var d = ml.view.data.meshes, p = ml.pos, R = ml.radius, self = this;
    var items = [['Magnetopause', d.mpNose, 'rgba(170, 182, 255, 1)'],
                 ['Bow shock', d.bsNose, 'rgba(255, 196, 150, 1)'],
                 ['Magnetotail', d.tailPt, 'rgba(170, 182, 255, 1)']];
    g.save();
    g.font = '12px "Archivo", sans-serif';
    g.globalAlpha = Math.min(1, ml.view.opacity) * 0.85;
    items.forEach(function (it) {
      var q = it[1], s = self._ws(p.x + q[0] * R, p.y + q[1] * R, p.z + q[2] * R);
      if (!s || s.x < 0 || s.x > self.W || s.y < 0 || s.y > self.H) return;
      g.fillStyle = it[2];
      // the two noses can sit a few pixels apart: magnetopause above, shock below
      g.fillText(it[0], s.x + 8, it[0] === 'Bow shock' ? s.y + 13 : s.y - 6);
      if (it[0] !== 'Magnetotail') { g.beginPath(); g.arc(s.x, s.y, 2, 0, Math.PI * 2); g.fill(); }
    });
    g.restore();
  }

  /* ── Pilot mode: the player's ship ─────────────────────────────────────── */

  // The ship lives in its OWN scene with its own camera, drawn after the main
  // pass with the depth buffer cleared in between. A ~30 m craft cannot share
  // a world scale or a depth range with planets, and this keeps it the same
  // size on screen whether it is skimming a 300 m asteroid or leaving Jupiter.
  // The overlay scene's axes ARE the main camera's local axes, so the key
  // light is aimed along the true Sun direction: the hull is lit from where
  // the Sun really is. Ship axes: forward = −Z, up = +Y, right = +X (same as a
  // camera). Built lazily on the first pilot frame.
  _buildShip() {
    var self = this;
    var scene = new THREE.Scene();
    var cam = new THREE.PerspectiveCamera(36, this.W / Math.max(1, this.H), 0.05, 80);
    // Behind and ~18° above the hull, so the payload bay and wing tops show
    // (dead astern an orbiter is mostly engine bells), and far enough back
    // that it sits in the lower quarter of the view: the scene is the subject.
    cam.position.set(0, 3.6, 11.0);
    cam.lookAt(0, 2.05, 0);

    var sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
    scene.add(sun);
    scene.add(sun.target);
    scene.add(new THREE.HemisphereLight(0x9db4dc, 0x10131c, 0.42));

    var root = new THREE.Group();     // attitude relative to the camera (page-solved)
    var bank = new THREE.Group();     // cosmetic bank/pitch from the turn rates
    root.add(bank);
    scene.add(root);
    // The ship is NASA's Space Shuttle orbiter (loaded below). Everything
    // built into `proc` is a stand-in that only shows if that file fails.
    var proc = new THREE.Group();
    proc.visible = false;
    bank.add(proc);

    function mat(hex, rough, extra) {
      var o = { color: self._col(hex), roughness: rough, metalness: 0.18, flatShading: true };
      if (extra) for (var k in extra) o[k] = extra[k];
      return new THREE.MeshStandardMaterial(o);
    }
    var hullMat   = mat(0xaeb7c9, 0.55);
    var darkMat   = mat(0x2b3242, 0.65);
    var accentMat = mat(0x1a6cf6, 0.45, { emissive: this._col(0x1a6cf6), emissiveIntensity: 0.30 });
    var glassMat  = mat(0x0c1a33, 0.12, { metalness: 0.6, flatShading: false,
                                          emissive: this._col(0x1c4a8c), emissiveIntensity: 0.55 });
    function add(geo, m, x, y, z) {
      var mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x || 0, y || 0, z || 0);
      proc.add(mesh);
      return mesh;
    }
    // Flat plate from a 2D outline: outline +y → ship forward, thickness → up
    function plate(points, depth) {
      var sh = new THREE.Shape();
      sh.moveTo(points[0][0], points[0][1]);
      for (var k = 1; k < points.length; k++) sh.lineTo(points[k][0], points[k][1]);
      sh.closePath();
      var g = new THREE.ExtrudeGeometry(sh, { depth: depth, bevelEnabled: false });
      g.translate(0, 0, -depth / 2);
      g.rotateX(-Math.PI / 2);
      return g;
    }

    // Hull: lathe profile (radius, station) listed tail → nose so faces point out
    var prof = [[0, -1.60], [0.25, -1.60], [0.31, -1.20], [0.34, -0.60], [0.31, 0.15],
                [0.24, 0.85], [0.15, 1.40], [0.06, 1.80], [0, 1.95]];
    var hullGeo = new THREE.LatheGeometry(prof.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), 12);
    hullGeo.rotateX(-Math.PI / 2);
    hullGeo.scale(1, 0.70, 1);
    add(hullGeo, hullMat);
    // Dark tail cap: the chase camera looks straight at the hull's flat rear
    // end, which otherwise reads as a third, white-hot engine
    var capGeo = new THREE.CircleGeometry(0.262, 14);
    capGeo.scale(1, 0.70, 1);
    add(capGeo, darkMat, 0, 0, 1.603);

    // Canopy + dorsal accent stripe
    var canopyGeo = new THREE.SphereGeometry(0.2, 14, 10);
    canopyGeo.scale(0.85, 0.62, 2.1);
    add(canopyGeo, glassMat, 0, 0.155, -0.78);
    add(new THREE.BoxGeometry(0.09, 0.03, 1.55), accentMat, 0, 0.232, 0.40);

    // Swept wings (slight anhedral) with accent tips
    var wingR = [[0.24, 0.45], [1.85, -1.05], [1.85, -1.38], [1.25, -1.30], [0.24, -1.30]];
    var wingL = wingR.map(function (p) { return [-p[0], p[1]]; });
    add(plate(wingR, 0.06), hullMat, 0, -0.03, 0).rotation.z = -0.06;
    add(plate(wingL, 0.06), hullMat, 0, -0.03, 0).rotation.z = 0.06;
    add(new THREE.BoxGeometry(0.07, 0.08, 0.40), accentMat, 1.86, -0.14, 1.21);
    add(new THREE.BoxGeometry(0.07, 0.08, 0.40), accentMat, -1.86, -0.14, 1.21);

    // Twin canted tail fins
    function fin(sign) {
      var g = plate([[0, -0.70], [0.62, -1.50], [0.62, -1.70], [0, -1.58]], 0.05);
      g.rotateZ(Math.PI / 2);                  // outline +x → up, thickness → sideways
      var m = add(g, darkMat, sign * 0.27, 0.10, 0);
      m.rotation.z = -sign * 0.32;
    }
    fin(1); fin(-1);

    // Engines: nacelle + intake cone + glowing nozzle, flame and halo
    var flames = [], halos = [];
    var nacelleGeo = new THREE.CylinderGeometry(0.16, 0.19, 1.0, 10);
    nacelleGeo.rotateX(Math.PI / 2);
    var intakeGeo = new THREE.ConeGeometry(0.16, 0.36, 10);
    intakeGeo.rotateX(-Math.PI / 2);
    var nozzleGeo = new THREE.CircleGeometry(0.135, 14);
    var flameGeo = new THREE.ConeGeometry(0.125, 1, 10, 1, true);
    flameGeo.rotateX(Math.PI / 2);
    flameGeo.translate(0, 0, 0.5);             // base at the nozzle, tip trailing (+Z)
    var nozzleMat = new THREE.MeshBasicMaterial({ color: this._col(0x9fdcff) });
    [1, -1].forEach(function (sign) {
      var x = sign * 0.56;
      add(nacelleGeo, darkMat, x, -0.05, 1.08);
      add(intakeGeo, darkMat, x, -0.05, 0.40);
      add(nozzleGeo, nozzleMat, x, -0.05, 1.585);
      var flame = add(flameGeo, new THREE.MeshBasicMaterial({
        color: self._col(0x62b4ff), transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }), x, -0.05, 1.59);
      flames.push(flame);
      var halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: self._glowTexture, color: self._col(0x7fc8ff),
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      }));
      halo.position.set(x, -0.05, 1.66);
      proc.add(halo);
      halos.push(halo);
    });

    // Navigation lights, aviation convention: red to port, green to starboard
    var navs = [];
    [[-1.9, 0xff3b30], [1.9, 0x30ff6a]].forEach(function (n) {
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: self._glowTexture, color: self._col(n[1]),
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      }));
      sp.position.set(n[0], -0.14, 1.2);
      sp.scale.setScalar(0.34);
      proc.add(sp);
      navs.push(sp);
    });

    var sh = this._ship = {
      scene: scene, cam: cam, sun: sun, root: root, bank: bank,
      flames: flames, halos: halos, navs: navs,
      idleFlame: 0.12, idleHalo: 0.45,       // the stand-in's engines idle with a glow
      bankZ: 0, pitchX: 0, burn: 0, t: 0,
    };
    this._shipQ = new THREE.Quaternion();     // inverse camera orientation (scratch)
    this._shipV = new THREE.Vector3();

    // ── The real hull: NASA Space Shuttle orbiter ──
    // /assets/models/ship_shuttle.glb is NASA 3D Resources' "Space Shuttle (D)"
    // set (body, payload bay doors, engine bells) assembled into one file, in
    // the on-orbit configuration: doors open, radiators out. Nose −Z, up +Y.
    // The exhaust hangs off the two OMS engines, the ones an orbiter actually
    // manoeuvres with in space: the three main engines only ran during ascent,
    // fed by the external tank, so their bells stay dark.
    var SHIP_SCALE = 2.9;                    // hull length ≈ 4.7 overlay units
    this._loadModel('ship_shuttle', function (inst) {
      if (!inst) { proc.visible = true; return; }          // file missing: fly the stand-in
      var maxAniso = Math.min(4, self.renderer.capabilities.getMaxAnisotropy());
      var exits = [];
      inst.traverse(function (o) {
        if (o.isMesh && o.material && o.material.map) o.material.map.anisotropy = maxAniso;
        if (o.name === 'oms_exit_port' || o.name === 'oms_exit_stbd') exits.push(o);
      });
      var model = new THREE.Group();
      model.add(inst);
      model.scale.setScalar(SHIP_SCALE);
      model.position.y = 0.53;               // fuselage axis on the bank pivot (the fin makes the bounds top-heavy)
      bank.add(model);

      // Exhaust at each OMS exit plane. The marker's frame is the engine's
      // (inches, +X toward the nose): turn the plume's +Z to −X and undo the
      // model's scale so the geometry below keeps its overlay-unit size.
      var k = 0.36 / (SHIP_SCALE * inst.scale.x);
      var newFlames = [], newHalos = [];
      exits.forEach(function (marker) {
        var holder = new THREE.Group();
        holder.rotation.y = -Math.PI / 2;
        holder.scale.setScalar(k);
        marker.add(holder);
        var flame = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({
          color: self._col(0xbfe0ff), transparent: true, opacity: 0.4,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }));
        holder.add(flame);
        newFlames.push(flame);
        var halo = new THREE.Sprite(new THREE.SpriteMaterial({
          map: self._glowTexture, color: self._col(0xcfe6ff),
          blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
        }));
        halo.position.set(0, 0, 0.1);
        holder.add(halo);
        newHalos.push(halo);
      });
      bank.remove(proc);
      sh.flames = newFlames; sh.halos = newHalos; sh.navs = [];
      sh.idleFlame = 0; sh.idleHalo = 0;     // a real engine is dark when it is not burning
    });
  }

  _drawShip(frame, dt) {
    if (!this._ship) this._buildShip();
    var sh = this._ship, s = frame.ship;
    sh.t += dt;

    sh.root.quaternion.set(s.rqx, s.rqy, s.rqz, s.rqw);
    // Bank into turns and lift the nose with pitch: pure cosmetics, eased
    var k = Math.min(1, dt * 6);
    var wantBank = Math.max(-0.6, Math.min(0.6, s.yaw * 0.38));
    var wantPitch = Math.max(-0.22, Math.min(0.22, s.pitch * 0.12));
    sh.bankZ += (wantBank - sh.bankZ) * k;
    sh.pitchX += (wantPitch - sh.pitchX) * k;
    sh.bank.rotation.set(sh.pitchX, 0, sh.bankZ);

    // Key light from the real Sun direction, expressed in camera space. It
    // dims with heliocentric distance but never to black (the hull would
    // vanish beyond Jupiter under a true inverse-square falloff).
    this._shipQ.copy(this.camera.quaternion).invert();
    var v = this._shipV.set(-s.x, -s.y, -s.z);
    var d = v.length() || 1;
    v.multiplyScalar(1 / d).applyQuaternion(this._shipQ);
    sh.sun.position.copy(v).multiplyScalar(10);
    sh.sun.intensity = 0.55 + 1.0 / (1 + 0.35 * Math.sqrt(d));

    // Engines follow the throttle (boost burns longer and brighter)
    var want = Math.min(1, Math.abs(s.throttle)) * (s.boost > 1 ? 1.6 : 1);
    sh.burn += (want - sh.burn) * Math.min(1, dt * 5);
    var flick = 0.92 + 0.08 * Math.sin(sh.t * 41) * Math.sin(sh.t * 17);
    for (var i = 0; i < sh.flames.length; i++) {
      sh.flames[i].scale.set(1, 1, Math.max(1e-4, sh.idleFlame + 1.7 * sh.burn * flick));
      sh.flames[i].material.opacity = 0.18 + 0.42 * Math.min(1, sh.burn);
      sh.halos[i].scale.setScalar(Math.max(1e-4, sh.idleHalo + 1.15 * sh.burn * flick));
      sh.halos[i].material.opacity = 0.35 + 0.5 * Math.min(1, sh.burn);
    }
    var blink = 0.55 + 0.45 * Math.max(0, Math.sin(sh.t * 2.4));
    for (var n = 0; n < sh.navs.length; n++) sh.navs[n].material.opacity = blink;
  }

  // Camera-relative projection in double precision (CSS px). Pilot-mode HUD
  // marks use this instead of _ws(): the target can be a few km away.
  _projectRel(x, y, z, out) {
    var v = this._shipV.set(x - this._camPos.x, y - this._camPos.y, z - this._camPos.z)
      .applyQuaternion(this._shipQ);
    var f = (this.H / 2) / Math.tan(FOV_DEG * Math.PI / 360);
    out.front = v.z < 0;
    out.cx = v.x; out.cy = v.y; out.depth = -v.z;
    if (out.front) {
      out.x = this.W / 2 + (v.x / -v.z) * f;
      out.y = this.H / 2 - (v.y / -v.z) * f;
    }
    out.f = f;
    return out;
  }

  _drawShipOverlay(frame, g) {
    var s = frame.ship, W = this.W, H = this.H, cx = W / 2, cy = H / 2;
    g.save();
    // Crosshair: where the nose points
    g.strokeStyle = 'rgba(200,215,255,0.55)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - 14, cy); g.lineTo(cx - 5, cy);
    g.moveTo(cx + 5, cy);  g.lineTo(cx + 14, cy);
    g.moveTo(cx, cy - 14); g.lineTo(cx, cy - 5);
    g.moveTo(cx, cy + 5);  g.lineTo(cx, cy + 14);
    g.stroke();

    if (s.hasTarget) {
      var p = this._projectRel(s.tx, s.ty, s.tz, this._shipProj || (this._shipProj = {}));
      var col = s.auto ? 'rgba(111,180,255,' : 'rgba(79,143,255,';
      var pulse = s.auto ? 0.7 + 0.3 * Math.sin(this._ship.t * 5) : 0.9;
      g.strokeStyle = col + pulse + ')';
      g.fillStyle = col + '0.95)';
      g.lineWidth = 1.4;
      g.font = '500 13px "Archivo", sans-serif';
      var onScreen = p.front && p.x > 24 && p.x < W - 24 && p.y > 24 && p.y < H - 24;
      var rpx = p.front && p.depth > 0 ? p.f * s.tr / p.depth : 0;
      if (onScreen && rpx + 8 > Math.min(W, H) * 0.40) {
        // The body fills the view: brackets would only clutter it
      } else if (onScreen) {
        // Corner brackets hugging the body's apparent disc
        var b = Math.max(12, Math.min(Math.min(W, H) * 0.42, rpx + 8)), c = Math.max(5, b * 0.3);
        g.beginPath();
        for (var qx = -1; qx <= 1; qx += 2) for (var qy = -1; qy <= 1; qy += 2) {
          g.moveTo(p.x + qx * b, p.y + qy * (b - c));
          g.lineTo(p.x + qx * b, p.y + qy * b);
          g.lineTo(p.x + qx * (b - c), p.y + qy * b);
        }
        g.stroke();
        // Centred under the brackets: the map's own label already sits to the
        // right of the body, and the Sun / catalog asteroids have none
        // …unless that lands on the hull (lower middle of the view): then above
        g.textAlign = 'center';
        var below = p.y + b + 15;
        var onHull = below > H * 0.60 && Math.abs(p.x - W / 2) < W * 0.24;
        g.fillText(s.tName + ' · ' + s.tDist, p.x, onHull ? p.y - b - 9 : below);
      } else {
        // Off screen (or behind): arrow on a ring pointing the shortest turn
        var ax = p.cx, ay = p.cy, al = Math.hypot(ax, ay);
        if (al < 1e-12) { ax = 0; ay = -1; al = 1; }
        ax /= al; ay /= al;
        var R = Math.min(W, H) * 0.40;
        var px = cx + ax * R, py = cy - ay * R, ang = Math.atan2(-ay, ax);
        g.beginPath();
        g.moveTo(px + 9 * Math.cos(ang), py + 9 * Math.sin(ang));
        g.lineTo(px - 7 * Math.cos(ang - 0.6), py - 7 * Math.sin(ang - 0.6));
        g.lineTo(px - 7 * Math.cos(ang + 0.6), py - 7 * Math.sin(ang + 0.6));
        g.closePath();
        g.fill();
        g.textAlign = ax > 0.3 ? 'right' : ax < -0.3 ? 'left' : 'center';
        g.fillText(s.tName + ' · ' + s.tDist, px - ax * 16, py + ay * 16 + 3);
      }
    }
    g.restore();
  }

  /* ── Overlay (text, dashed lines, pulse rings) ─────────────────────────── */

  _drawOverlay(state, frame) {
    var g = this.octx;
    g.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    g.clearRect(0, 0, this.W, this.H);
    if (state.hudOff) return;                    // interface hidden: only the sky
    var names = this._names = state.showNames !== false; this._skipName = state.focusMode && state.focusTarget ? String(state.focusTarget.name).replace(/^1P\//, '') : ''; this._keepN = state.keepN || 0; this._nameBox = (state.keepOut || []).slice();   // the page's own text keeps its ground
    // Beside the Sun, names of what is behind it stay behind it
    var V = this._sunView, ss = V && V.U.uFar.value < 0.5 ? this._ws(0, 0, 0) : null, D = this._camPos.length();
    g.save();
    if (ss) {
      var sr = V.r / Math.sqrt(Math.max(1e-12, D * D - V.r * V.r)) / this._wpp1;
      g.beginPath(); g.rect(0, 0, this.W, this.H); g.arc(ss.x, ss.y, sr, 0, 6.2832); g.clip('evenodd');
    }

    // Same around the Earth's disc
    var ev = this._earthView, ef = ev && ev.on && !(frame.ring && frame.ring.close) ? frame.planets[this._earthIdx] : null, es = ef && this._ws(ef.x, ef.y, ef.z || 0);
    if (es) {
      var eR = this.planets[this._earthIdx].group.scale.x, eD = this._camDist(ef.x, ef.y, ef.z || 0), ep = eR / Math.sqrt(Math.max(1e-14, eD * eD - eR * eR)) / this._wpp1;
      if (ep > 24) { g.beginPath(); g.rect(0, 0, this.W, this.H); g.arc(es.x, es.y, ep, 0, 6.2832); g.clip('evenodd'); }
    }

    // And around the Moon's, when it fills the view
    var mv = this._moonView, ms = mv && mv.on && this._moons.moon.group.position, mq = ms && this._ws(ms.x, ms.y, ms.z);
    if (mq) { var mp = 1.161e-5 / Math.sqrt(Math.max(1e-16, Math.pow(this._camDist(ms.x, ms.y, ms.z), 2) - 1.348e-10)) / this._wpp1; if (mp > 24) { g.beginPath(); g.rect(0, 0, this.W, this.H); g.arc(mq.x, mq.y, mp, 0, 6.2832); g.clip('evenodd'); } }

    // Planet labels — _ws() returns null behind the camera: skip those
    var sun0 = this._ws(0, 0, 0);
    if (state.showPlanets) {
      var eye = !!(frame.helio && frame.helio.pov); if (eye && sun0) this._name(g, 'Sun', sun0.x + 14, sun0.y - 16, '#FFE2B0', 15, true);
      for (var ii = 0; ii < this.planets.length; ii++) {
        var i = eye ? [2, 4, 7, 5, 6, 3, 1, 0][ii] : ii, f = frame.planets[i];      // from a probe: the Earth's name first
        if (!f.visible || this._clean(frame)) continue;
        var p = this.planets[i];
        var sp = this._ws(f.x, f.y, f.z || 0);
        if (sp && !eye && sun0 && this._camPos.length() > 45 && Math.hypot(sp.x - sun0.x, sp.y - sun0.y) < 46) continue;     // from far away their names would pile up on the Sun
        if (sp) this._name(g, p.def.name, sp.x + (eye ? 8 : p.def.r + 7), sp.y, '#E4E8F0', 14, !eye);
      }
      // Moon labels — while the camera is inside a parent system and each
      // moon is clear of the parent's disc (labelOn from _drawMoons)
      g.save();
      for (var mid in this._moons) {
        var mm = this._moons[mid];
        if (!mm.group.visible || !mm.labelOn || !mm.screen || (mid === 'moon' && frame.moonb && frame.moonb.near)) continue;
        this._name(g, mm.data.name, mm.screen.x + mm.screen.r + 7, mm.screen.y, '#B4BBC8', 13);
      }
      g.restore();
    }

    // Dwarf planet + comet labels (screen positions cached by their draws)
    if ((this._dwarfs || this._comets) && (!this._bare(frame) || (frame.helio && frame.helio.pov))) {
      g.save();
      var dl = this._dwarfs || [];
      for (var di = 0; di < dl.length; di++) {
        var dd = dl[di];
        if (dd.group.visible && dd.screen) this._name(g, dd.def.name, dd.screen.x + dd.screen.r + 7, dd.screen.y, '#B9C2AE', 13);
      }
      var cl = this._comets || [];
      for (var ci = 0; ci < cl.length; ci++) {
        var cc = cl[ci];
        if (cc.group.visible && cc.screen) this._name(g, (cc.def.short || cc.def.name).replace(/^1P\//, ''), cc.screen.x + cc.screen.r + 7, cc.screen.y, '#9ED6DE', 13);
      }
      g.restore();
    }

    if (!this._bare(frame)) this._drawConjunctions(state, frame, g);
    this._drawMagLabels(g);
    if (this._rings) this._rings.drawLabels(g, state.keepOut);

    // Jupiter Δv vector
    var jv = frame.jup;
    if (jv && jv.active && !this._clean(frame)) {
      var a = this._ws(jv.ax, jv.ay, jv.az || 0), b = this._ws(jv.bx, jv.by, jv.bz || 0);
      if (a && b) {
        g.strokeStyle = 'rgba(255,107,43,0.75)';
        g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
        var ang = Math.atan2(b.y - a.y, b.x - a.x);
        g.beginPath();
        g.moveTo(b.x, b.y); g.lineTo(b.x - 6 * Math.cos(ang - 0.4), b.y - 6 * Math.sin(ang - 0.4));
        g.moveTo(b.x, b.y); g.lineTo(b.x - 6 * Math.cos(ang + 0.4), b.y - 6 * Math.sin(ang + 0.4));
        g.stroke();
        g.fillStyle = 'rgba(255,107,43,0.9)';
        g.font = '500 13px "Archivo", sans-serif';
        g.fillText('Pull of Jupiter', b.x + 8, b.y - 4);
      }
    }

    // The selected and the pointed-at asteroid first, then the other tracked
    // ones wherever a name still fits. The page writes the selected one's name
    // itself (state.lineSel). Pilot mode has no camera-target distance: only
    // those within 2 AU of the ship.
    if (!this._bare(frame)) {
      var labelIdx = [frame.selIdx, frame.hovIdx];
      for (var li = 0; li < labelIdx.length; li++) {
        var idx = labelIdx[li];
        if (idx < 0 || (li === 1 && idx === frame.selIdx) || (li === 0 && (state.lineSel || state.evAst))) continue;
        var nf = frame.neos[idx], np = this._ws(nf.x, nf.y, nf.z);
        if (np) this._name(g, this.neos[idx].def.name, np.x + 11, np.y, '#FFC76B', 15, true);
      }
    }
    var pilotLabels = !!(frame.ship && frame.ship.active);
    if (!frame.focusMode && !this._bare(frame) && frame.neos && (pilotLabels || frame.cam.dist < 15)) {
      for (var ni = 0; ni < this.neos.length; ni++) {
        if (ni === frame.selIdx || ni === frame.hovIdx || ni === frame.focusNeoIdx) continue;
        var nn = frame.neos[ni];
        if (pilotLabels && this._camDist(nn.x, nn.y, nn.z || 0) > 2) continue;
        var nsp = this._ws(nn.x, nn.y, nn.z || 0);
        if (nsp) this._name(g, this.neos[ni].def.name, nsp.x + 9, nsp.y, '#A3ABBA', 13);
      }
    }
    if (!names) this._nameA = {};

    // Promoted asteroid: dashed Earth line + LD label + pulsing ring
    var pr = frame.promoted;
    if (pr && pr.active) {
      var sa = this._ws(pr.x, pr.y, pr.z), se = this._ws(pr.ex, pr.ey, 0);
      if (sa && se) {
        g.save();
        g.setLineDash([3, 5]);
        g.strokeStyle = 'rgba(26,108,246,0.45)';
        g.lineWidth = 0.9;
        g.beginPath(); g.moveTo(sa.x, sa.y); g.lineTo(se.x, se.y); g.stroke();
        g.setLineDash([]);
        g.fillStyle = '#8DB8FF';
        g.font = '12px "Archivo", sans-serif';
        g.fillText(pr.distText, (sa.x + se.x) / 2 + 6, (sa.y + se.y) / 2 - 4);

        var pulse = 5 + Math.sin(state.simTime * 3) * 2;
        g.beginPath();
        g.arc(sa.x, sa.y, pulse + 7, 0, Math.PI * 2);
        g.strokeStyle = '#1a6cf6';
        g.lineWidth = 1.5;
        g.globalAlpha = 0.4 + 0.2 * Math.sin(state.simTime * 3);
        g.stroke();
        g.restore();
      }
    }

    // Hovered MPC asteroid highlight dot
    if (frame.hoverMPC) {
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.beginPath();
      g.arc(frame.hoverMPC.sx, frame.hoverMPC.sy, 3.5, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  /**
   * A name beside a dot. Names never cover each other: whoever comes first in
   * the frame keeps the spot, the others wait, fading in and out so a crowded
   * map stays calm while time runs. force: always shown
   */
  _name(g, text, x, y, color, size, force) {
    if (this._names === false || text === this._skipName) return;     // what fills the view is named by the page
    if (x < -120 || x > this.W || y < 0 || y > this.H) return;
    var F = this._nameA || (this._nameA = {}), L = this._nameBox || (this._nameBox = []), w = text.length * size * 0.56, a = F[text] || 0, ok = force || x + w < this.W - 4;
    for (var i = 0; i < (force ? this._keepN : L.length); i++) { var b = L[i], mx = force ? 0 : 34, my = force ? 0 : 20; if (x < b[2] + mx && x + w > b[0] - mx && y - size < b[3] + my && y + size * 0.4 > b[1] - my) { ok = false; break; } }
    if (ok) L.push([x, y - size * 0.7, x + w, y + size * 0.4]);
    a = F[text] = Math.max(0, Math.min(1, a + (ok ? 0.09 : -0.09)));
    if (a <= 0) return;
    g.save(); g.globalAlpha = a; g.font = (force ? '550 ' : '450 ') + size + 'px "Archivo", sans-serif'; g.lineJoin = 'round';
    g.lineWidth = 3; g.strokeStyle = 'rgba(3,4,8,0.75)'; g.strokeText(text, x, y + size * 0.34); g.fillStyle = color; g.fillText(text, x, y + size * 0.34); g.restore();
  }

  _drawConjunctions(state, frame, g) {
    var conjs = frame.conjs;
    if (!conjs || !conjs.length) return;
    g.save();
    for (var c = 0; c < conjs.length; c++) {
      var pts = conjs[c].pts;
      if (!pts || pts.length < 2) continue;
      var sp = [];
      for (var i = 0; i < pts.length; i++) {
        var s = this._ws(pts[i].x, pts[i].y, 0);
        if (s) sp.push(s);
      }
      if (sp.length < 2) continue;
      g.setLineDash([4, 6]);
      g.strokeStyle = 'rgba(255,255,255,0.3)';
      g.lineWidth = 0.8;
      for (var a = 0; a < sp.length; a++) {
        for (var b = a + 1; b < sp.length; b++) {
          g.beginPath(); g.moveTo(sp[a].x, sp[a].y); g.lineTo(sp[b].x, sp[b].y); g.stroke();
        }
      }
      g.setLineDash([]);
      var mx = 0, my = 0;
      for (var m = 0; m < sp.length; m++) { mx += sp[m].x; my += sp[m].y; }
      mx /= sp.length; my /= sp.length;
      this._name(g, 'Lined up', mx - 24, my - 12, '#8D95A5', 12);
    }
    g.restore();
  }

  /* ── Main render ───────────────────────────────────────────────────────── */

  /**
   * @param {object} state  the page's global state{} (toggles, simTime…)
   * @param {object} frame  flat per-frame data computed by the page:
   *   cam      {tx,ty,tz, dist, theta, phi}   — camera spherical state (page-owned)
   *            optional basis [e1,e2,e3] (axes theta/phi refer to), up, near
   *   ring     Saturn's rings up close, see SaturnRings.update | null
   *   sun      {frame, alpha, activity, key, paint()}, see SunView.update
   *   planets  [{x,y,visible,conj}]           aligned with opts.planets
   *   neos     [{x,y,z}], selIdx, hovIdx      aligned with opts.neos
   *   focusNeoIdx  index of the focused NEO (its risk sphere hides) | null
   *   focusMode    true while an object is focused
   *   focusPos     {x,y,z} of the focused object | null (currently unused here)
   *   (moons are computed renderer-side from the MOONS table + state.simTime)
   *   cone     {active, risky, count, upper:Float32Array(N·3), lower:Float32Array(N·3)}
   *   jup      {active, ax,ay,az, bx,by,bz}
   *   conjs    [{pts:[{x,y},…]}]
   *   mpcDirty boolean — the MPC cloud is loaded and shown
   *   mpcFrom, mpcTo  asteroids whose positions changed since the last upload
   *   hoverMPC {sx,sy} | null
   *   promoted {active, focused, x,y,z, ex,ey, distText, radius} — focused:
   *            the mesh is the current focus target (full min-px floor)
   *
   * Focus mode is pure camera state on the page side — this file renders the
   * one and only scene every frame, whatever the camera is doing.
   */
  render(state, frame) {
    var now = performance.now();
    var dt = Math.min(0.1, (now - this._lastNow) / 1000);
    this._lastNow = now;

    var piloting = !!(frame.ship && frame.ship.active);
    this._updateCamera(frame.cam, frame.ship);
    this._drawPlanets(state, frame, dt);
    this._drawMoons(state, frame);
    this._moonView.update(frame.moonb, dt);
    this._rockView.update(piloting ? null : frame.rock, dt);
    this._drawDwarfPlanets(state, frame, dt);
    this._drawComets(state, frame, dt);
    this._drawNEOs(state, frame);
    this._drawConeMesh(state, frame);
    this._drawMPCAsteroids(state, frame);
    this._drawPromotedObject(state, frame, dt);
    this._drawMagnetosphere(state, frame, dt);
    this._helio.update(frame.helio);
    this._probes.update(!piloting && frame.helio ? frame.helio.craft : null, dt);
    this._drawSun(frame, dt);                    // last: it needs to know what covers it

    // Stars live at infinity: copy ONLY the rotation, never the translation
    this.starCamera.quaternion.copy(this.camera.quaternion);
    var sf = frame.helio && frame.helio.pov ? FOV_DEG : 60;      // from a probe the planets must fall on the right stars
    if (this.starCamera.fov !== sf) { this.starCamera.fov = sf; this.starCamera.updateProjectionMatrix(); }

    if (this.hold) return;                       // the effects are still being prepared (see prepare)

    this.renderer.clear();
    this.renderer.render(this.starScene, this.starCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);

    // Saturn's rings up close: a second pass in metres from the camera
    if (this._rings && !piloting) { this._rings.render(this.renderer); this._rings.pace(dt); }
    this._earthView.pace(dt);
    this._moonView.pace(dt);
    this._moonView.render(this.renderer);        // near the Moon: its own pass, in km
    this._rockView.pace(dt);
    this._rockView.render(this.renderer);        // an asteroid up close: its own pass, in metres

    // The satellite in focus: a pass of its own, in metres

    // Light shafts and lens glare, over everything but the ship
    this._sunView.render(this.renderer);
    if (!piloting) this._probes.render(this.renderer);
    if (!piloting) this._satView.render(this.renderer);          // the spacecraft you ride stands in front of the light shafts

    // Pilot mode: the ship is a third pass on a cleared depth buffer
    if (piloting) {
      this._drawShip(frame, dt);
      this.renderer.clearDepth();
      this.renderer.render(this._ship.scene, this._ship.cam);
    }

    this._drawOverlay(state, frame);
    if (piloting) this._drawShipOverlay(frame, this.octx);
  }
}

// Classic-script global (same convention as canvas2d.js)
if (typeof window !== 'undefined') {
  window.ThreeJSRenderer = ThreeJSRenderer;
  window.generateAsteroidGeometry = generateAsteroidGeometry;
  window.generateArchetypeGeometry = generateArchetypeGeometry;
  window.generateRockTexture = generateRockTexture;
}
