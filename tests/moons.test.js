'use strict';
// Moons against JPL Horizons (geometric, ecliptic J2000, parent-centred) on
// 2026-12-16 00:00 TDB and 2027-12-16 00:00 TDB. The renderer's moon tables
// must keep every moon within 1 degree of where JPL puts it.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
global.THREE = undefined;
global.Astronomy = require('astronomy-engine');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'threejs.js'), 'utf8');
const R = new Function(src.slice(0, src.indexOf('/* ── Seeded PRNG')) + ';return {MOONS,moonLocalPos};')();
const AU = 149597870.7;
// [id, sim day of the epoch (page UTC clock), x, y, z km]
const SIM0 = (Date.UTC(2026, 11, 16) - Date.UTC(2026, 4, 27, 12)) / 864e5 - 69.184 / 86400;
const TRUTH = [
  ['titan', SIM0, 5.494249484919284E+05, -9.688664391240834E+05, 4.449060502983767E+05],
  ['titan', SIM0 + 365, -2.692822578845076E+05, -1.048529486846767E+06, 5.672548887657416E+05],
  ['ariel', SIM0, -1.585499491000787E+05, 2.017447760941176E+04, -1.044649030109931E+05],
  ['triton', SIM0, 2.797660699240692E+05, 2.141683203089617E+05, -4.136277145520876E+04],
  ['triton', SIM0 + 365, 2.872720488560373E+05, 4.245193623569408E+04, -2.038166406702308E+05],
  ['phobos', SIM0, 7.917642695273546E+03, 3.078273228846998E+03, -3.629593625643229E+03],
  ['phobos', SIM0 + 365, -7.288151700177651E+03, -4.460035689239178E+03, 3.517227164689210E+03],
  ['mimas', SIM0 + 365, 1.824507049039760E+05, -7.162231200777360E+02, -1.767198602994993E+04],
  ['iapetus', SIM0 + 365, -1.574353462425975E+06, 3.190797229845035E+06, -4.152562482632549E+05],
  ['oberon', SIM0, 2.683888639664450E+04, 7.633307709083997E+04, 5.782396310862135E+05],
  ['charon', SIM0 + 365, 1.220538608180342E+04, 1.505636239907006E+04, 2.864396693287921E+03],
];
let worst = 0;
for (const [id, t, x, y, z] of TRUTH) {
  const p = R.moonLocalPos(R.MOONS.find((m) => m.id === id), t);
  const q = [p.x * AU, p.y * AU, p.z * AU];
  const ang = Math.acos(Math.min(1, (q[0] * x + q[1] * y + q[2] * z) / Math.hypot(...q) / Math.hypot(x, y, z))) * 180 / Math.PI;
  worst = Math.max(worst, ang);
  assert(ang < 1, `${id} is ${ang.toFixed(2)}° from JPL Horizons`);
}
console.log(`moons: ${TRUTH.length} checks against JPL Horizons, worst ${worst.toFixed(3)}°`);
