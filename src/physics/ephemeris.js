'use strict';
/**
 * ephemeris.js  Planet positions vs time, heliocentric ecliptic J2000 (AU).
 *
 * PURE MODULE. Zero dependencies on DOM, canvas, or rendering.
 *
 * Positions come from astronomy-engine (Don Cross, MIT): truncated VSOP87 for
 * the planets, ELP/MPP02 for the Moon, a numerical model for Pluto. Against
 * JPL DE421 that is about 500 to 4,000 km for Mercury..Mars and 10,000 to
 * 300,000 km for the giants, inclinations and all, for any date (the old
 * fixed Kepler ellipses here drifted by up to 0.01 AU and had Earth's
 * perihelion 11 degrees off).
 *
 * Time t: days since J2000.0 (TT).
 * Masses for the integrator: JPL DE421 GM ratios, in solar masses.
 */
const Astronomy = require('astronomy-engine');
const { BODIES, keplerToCartesian, orbitalPeriod } = require('./bodies');

const KEYS = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
const AE = { mercury: 'Mercury', venus: 'Venus', earth: 'Earth', moon: 'Moon', mars: 'Mars', jupiter: 'Jupiter',
  saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluto', emb: 'EMB' };
const OBL = 23.4392911 * Math.PI / 180, cO = Math.cos(OBL), sO = Math.sin(OBL);

function toEcl(v) { return [v.x, cO * v.y + sO * v.z, -sO * v.y + cO * v.z]; }
function timeOf(t) { return Astronomy.AstroTime.FromTerrestrialTime(t); }

/** Heliocentric position [x,y,z] AU of one body (planet key, 'moon', 'pluto', 'emb'). */
function helio(key, t) {
  return toEcl(Astronomy.HelioVector(Astronomy.Body[AE[key]], timeOf(t)));
}
/** Heliocentric state {r:[..], v:[..]} (AU, AU/day). */
function helioState(key, t) {
  const s = Astronomy.HelioState(Astronomy.Body[AE[key]], timeOf(t));
  return { r: toEcl({ x: s.x, y: s.y, z: s.z }), v: toEcl({ x: s.vx, y: s.vy, z: s.vz }) };
}

/**
 * Planet positions at time t for external consumers (alignment detector, dossier).
 * @param {number} t - days since J2000.0 (TT)
 * @returns {{mercury:number[],venus:number[],earth:number[],mars:number[],jupiter:number[],saturn:number[],uranus:number[],neptune:number[]}}
 */
function planetPositions(t) {
  const time = timeOf(t), out = {};
  for (const k of KEYS) out[k] = toEcl(Astronomy.HelioVector(Astronomy.Body[AE[k]], time));
  return out;
}

/**
 * Full N-body perturber list at time t: Sun, the eight planets and the Moon.
 * @param {number} t - days since J2000.0
 * @returns {Array<{mass:number, pos:number[]}>}
 */
function ephemerisAt(t) {
  const time = timeOf(t);
  const out = [{ mass: BODIES.sun.mass, pos: [0, 0, 0] }];
  for (const k of KEYS.concat(['moon'])) {
    out.push({ mass: BODIES[k].mass, pos: toEcl(Astronomy.HelioVector(Astronomy.Body[AE[k]], time)) });
  }
  return out;
}

/** Two-body (Sun-only) ephemeris, for Kepler-only comparison runs. */
function sunOnlyEphemeris() {
  const sun = [{ mass: BODIES.sun.mass, pos: [0, 0, 0] }];
  return () => sun;
}

/** Sun + Earth only, for close-approach geometry studies. */
function sunEarthEphemeris(t) {
  return [{ mass: BODIES.sun.mass, pos: [0, 0, 0] }, { mass: BODIES.earth.mass, pos: helio('earth', t) }];
}

// Mean J2000 elements (Standish, JPL "Approximate Positions of the Planets",
// Table 1) kept for code that wants a rough orbit size. Earth: node 0 with
// omega = longitude of perihelion, since its J2000 inclination is ~0.
const PLANET_ELEMENTS = {
  mercury: { a: 0.38709927, e: 0.20563593, i: 7.00497902, Omega: 48.33076593, omega: 29.12703035, M0: 174.79252722 },
  venus:   { a: 0.72333566, e: 0.00677672, i: 3.39467605, Omega: 76.67984255, omega: 54.92262463, M0: 50.37663232 },
  earth:   { a: 1.00000261, e: 0.01671123, i: 0.0,        Omega: 0.0,         omega: 102.93768193, M0: 357.52688973 },
  mars:    { a: 1.52371034, e: 0.09339410, i: 1.84969142, Omega: 49.55953891, omega: 286.4968315, M0: 19.39019754 },
  jupiter: { a: 5.20288700, e: 0.04838624, i: 1.30439695, Omega: 100.47390909, omega: 274.25457074, M0: 19.66796068 },
  saturn:  { a: 9.53667594, e: 0.05386179, i: 2.48599187, Omega: 113.66242448, omega: 338.94645696, M0: 317.35536592 },
  uranus:  { a: 19.18916464, e: 0.04725744, i: 0.77263783, Omega: 74.01692503, omega: 96.93735127, M0: 142.28382821 },
  neptune: { a: 30.06992276, e: 0.00859048, i: 1.77004347, Omega: 131.78422574, omega: 273.18053653, M0: 259.91520804 },
};
const MEAN_MOTIONS = {};
for (const [key, el] of Object.entries(PLANET_ELEMENTS)) MEAN_MOTIONS[key] = 360 / orbitalPeriod(el.a);

void keplerToCartesian;
module.exports = { ephemerisAt, sunOnlyEphemeris, sunEarthEphemeris, planetPositions, helio, helioState, PLANET_ELEMENTS, MEAN_MOTIONS, KEYS };
