'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The renderer is a classic browser script. Its tables and pure helpers need
// neither THREE nor a DOM, so it can be evaluated as it is.
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'threejs.js'), 'utf8'), sandbox);
const { MOONS, MOONS_BY_ID, moonLocalPos, moonPlaneTilt, moonSpinAngle } = sandbox;

const DEG = Math.PI / 180;
// Rotations with the same sense as three.js
const rotX = ([x, y, z], a) => [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
const rotY = ([x, y, z], a) => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
const rotZ = ([x, y, z], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];

// Longitude and latitude, on the moon, of the point right under the parent,
// for the two ways the renderer draws a moon
function subParentPoint(data, simTime) {
  const local = moonLocalPos(data, simTime);
  const spin = moonSpinAngle(data, local);
  const len = Math.hypot(local.x, local.y, local.z);
  const toParent = [-local.x / len, -local.y / len, -local.z / len];
  const inGroup = rotY(toParent, -moonPlaneTilt(data));        // group.rotation.y = tilt

  // GLB shape model: rotation.z = spin, body frame has +X at lon 0 and +Z north
  const model = rotZ(inGroup, -spin);
  // Sphere: rotation.x = 90 deg, then rotation.y = spin. In SphereGeometry the
  // map centre is +X, north is +Y and east is -Z
  const geo = rotY(rotX(inGroup, -Math.PI / 2), -spin);
  const sphere = [geo[0], -geo[2], geo[1]];

  const lonLat = ([x, y, z]) => ({ lon: Math.atan2(y, x) / DEG, lat: Math.asin(Math.max(-1, Math.min(1, z))) / DEG });
  return { model: lonLat(model), sphere: lonLat(sphere) };
}

// Days from the sim epoch: past, present and decades ahead, at uneven phases
const DATES = [-9643, -3650.25, -400.7, -1.3, 0, 0.17, 2.9, 11.5, 195.4, 1461.6, 3652.81, 18262.03];
// IAU convention for synchronous satellites: longitude 0 faces the planet
const EXPECTED_LON = { epimetheus: 0, charon: 0, triton: 0, moon: 0 };
const TOLERANCE_DEG = 1e-6;

describe('Tidal locking', () => {
  for (const [id, expectedLon] of Object.entries(EXPECTED_LON)) {
    it(`keeps longitude ${expectedLon} of ${id} facing its parent on every date`, () => {
      const data = MOONS_BY_ID[id];
      // Latitude may swing by the orbit's tilt from the equator, never more
      const maxLat = Math.min(data.i, 180 - data.i) + TOLERANCE_DEG;
      for (const day of DATES) {
        for (const step of [0, 0.25, 0.5, 0.75]) {
          const t = day + step * Math.abs(data.T);
          const point = subParentPoint(data, t);
          for (const [kind, p] of Object.entries(point)) {
            assert.ok(Math.abs(p.lon - expectedLon) < TOLERANCE_DEG, `${id} ${kind} day ${t}: lon ${p.lon}`);
            assert.ok(Math.abs(p.lat) <= maxLat, `${id} ${kind} day ${t}: lat ${p.lat}`);
          }
        }
      }
    });
  }

  it('holds for every moon flagged as locked', () => {
    for (const data of MOONS.filter((m) => m.tidal)) {
      for (const day of DATES) {
        const { model } = subParentPoint(data, day);
        assert.ok(Math.abs(model.lon) < TOLERANCE_DEG, `${data.id} day ${day}: lon ${model.lon}`);
      }
    }
  });

  it('leaves only Phoebe and Hyperion unlocked', () => {
    // Compared as text: arrays from the sandbox have another Array prototype
    assert.equal(MOONS.filter((m) => !m.tidal).map((m) => m.id).sort().join(' '), 'hyperion phoebe');
  });
});
