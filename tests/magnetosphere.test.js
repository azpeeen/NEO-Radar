'use strict';

/**
 * magnetosphere.test.js: the magnetic-field physics (src/physics/magnetosphere.js)
 *
 * Reference values come from independent implementations, not from this module:
 *   - spherical harmonics: a scipy-based evaluation (lpmv, Schmidt
 *     normalisation, numerical dP/dθ) of the same published coefficients
 *   - Con2020: the con2020 Python package (analytic branch, I_ρ ≈ 0)
 *   - closed-form results (dipole field lines, Shue 1998, Rankine-Hugoniot)
 * Run: node --test tests/magnetosphere.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const MAG = require('../src/physics/magnetosphere');

const D2R = Math.PI / 180;
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const relClose = (v, r, tol, msg) => {
  const e = Math.hypot(v[0] - r[0], v[1] - r[1], v[2] - r[2]) / Math.hypot(r[0], r[1], r[2]);
  assert.ok(e < tol, `${msg}: relative error ${e.toExponential(2)}`);
};

// Planar Keplerian position/velocity of a planet (JPL approximate elements),
// enough to place it for a solve
const EL = {
  earth: [1.00000261, 0.01671123, 100.46457166, 102.93768193, 35999.37244981, 0.32327364],
  jupiter: [5.20288700, 0.04838624, 34.39644051, 14.72847983, 3034.74612775, 0.21252668],
  uranus: [19.18916464, 0.04725744, 313.23810451, 170.95427630, 428.48202785, 0.40805281],
};
function state(key, jd) {
  const e = EL[key];
  const at = (t) => {
    const T = (t - 2451545) / 36525, L = e[2] + e[4] * T, w = e[3] + e[5] * T;
    let M = ((L - w) % 360) * D2R, E = M;
    for (let i = 0; i < 30; i++) E -= (E - e[1] * Math.sin(E) - M) / (1 - e[1] * Math.cos(E));
    const nu = 2 * Math.atan2(Math.sqrt(1 + e[1]) * Math.sin(E / 2), Math.sqrt(1 - e[1]) * Math.cos(E / 2));
    const r = e[0] * (1 - e[1] * Math.cos(E)), th = nu + w * D2R;
    return [r * Math.cos(th), r * Math.sin(th), 0];
  };
  const a = at(jd - 0.5), b = at(jd + 0.5), k = MAG.AU_KM / 86400;
  return { posAU: at(jd), velKms: [0, 1, 2].map(i => (b[i] - a[i]) * k) };
}
const JD_2026_DEC = MAG.jdTTFromSimTime((Date.UTC(2026, 11, 14, 15) - Date.UTC(2026, 4, 27, 12)) / 864e5);

/* ── Internal fields ─────────────────────────────────────────────────────── */

test('spherical harmonics match an independent evaluation of the published coefficients', () => {
  const ref = {
    earth: [[[1, 0, 0], [16088.072, -1930.238, 27554.316]], [[0.3, -0.5, 0.8], [-27292.047, 34560.038, -33858.933]],
            [[-0.6, -0.2, -0.9], [-27152.588, -17484.247, -26231.698]]],
    jupiter: [[[1.02, 0.1, 0.2], [121380.994, -7067.604, -189100.187]], [[0.2, 0.4, 1.0], [189106.683, 252532.551, 431978.917]]],
    uranus: [[[0.5, 0.7, -0.6], [-30206.35, -3240.857, -13169.212]]],
    neptune: [[[-0.8, 0.3, 0.6], [-6454.986, 3160.529, -2294.576]]],
  };
  // IGRF at exactly 2025.0 (no secular variation): JD of 2025-01-01 12:00 TT
  const jd2025 = 2451545 + 25 * 365.25;
  for (const key of Object.keys(ref)) {
    const im = MAG.internalModel(key, jd2025);
    for (const [p, b] of ref[key]) {
      const out = im.sh.eval(p[0], p[1], p[2], 0, [0, 0, 0]);
      relClose(out, b, 1e-6, `${key} at ${p}`);
    }
  }
});

test('IGRF-14 dipole: 9.2° tilt, north geomagnetic pole near 80.8°N 72.8°W (2025.0)', () => {
  const im = MAG.internalModel('earth', 2451545 + 25 * 365.25);
  const m = im.axis;                                   // moment direction (points south)
  const tilt = Math.acos(-m[2]) / D2R;
  close(tilt, 9.21, 0.02, 'dipole tilt');
  const lat = Math.asin(-m[2]) / D2R, lon = Math.atan2(-m[1], -m[0]) / D2R;   // antipode of the moment
  close(lat, 80.79, 0.05, 'pole latitude');
  close(lon, -72.76, 0.1, 'pole longitude');
  close(im.B0, 29733, 2, 'dipole strength (nT)');
});

test('Con2020 port matches the con2020 Python package', () => {
  const dp = MAG._test.discParams({ mui: 139.6, irho: 0, a: 7.8, b: 51.4, D: 3.6, tilt: 9.3, lon: 155.8 });
  const ref = [[[10, 2, 1], [-18.288, 4.8243, 86.919]], [[20, -10, 3], [-9.5402, 4.5839, 23.7755]],
               [[60, 0, 2], [-0.5801, -0.1976, -2.9774]], [[-15, 12, 0.2], [-33.5749, 25.4395, 27.5186]]];
  for (const [p, b] of ref) relClose(MAG._test.discField(dp, p, [0, 0, 0]), b, 2e-3, `Con2020 at ${p}`);
});

/* ── Orientation ─────────────────────────────────────────────────────────── */

test('IAU frames: Earth pole at J2000 is the ecliptic-tilted celestial pole', () => {
  const o = MAG.orientation('earth', 2451545.0);
  const eps = 23.4392911 * D2R;
  relClose(o.pole, [0, Math.sin(eps), Math.cos(eps)], 1e-9, 'Earth pole');
  // Uranus spins retrograde: its IAU north pole (the one on the north side of
  // the invariable plane) sits 180° − 97.77° from the ecliptic pole
  const u = MAG.orientation('uranus', 2451545.0);
  close(Math.acos(u.pole[2]) / D2R, 180 - 97.77, 0.05, 'Uranus pole');
});

test('renderer and physics carry the same IAU rotation elements', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'threejs.js'), 'utf8');
  const block = src.slice(src.indexOf('var IAU_ROT = {'), src.indexOf('};', src.indexOf('var IAU_ROT = {')) + 2);
  const IAU_ROT = Function(block + '; return IAU_ROT;')();
  for (const key of ['mercury', 'earth', 'jupiter', 'saturn', 'neptune']) {
    const p = MAG.IAU[key], r = IAU_ROT[key];
    assert.deepEqual([r[0], r[1], r[2], r[3], r[4], r[5]], [p.ra[0], p.ra[1], p.dec[0], p.dec[1], p.W[0], p.W[1]], key);
  }
  // Uranus: the renderer's linear W must reproduce the Lamy et al. 2025 frame
  for (const jd of [2451545, 2461000, 2470000]) {
    const Wr = IAU_ROT.uranus[4] + IAU_ROT.uranus[5] * (jd - 2451545);
    const d = ((Wr - MAG.magneticW('uranus', jd)) % 360 + 540) % 360 - 180;
    close(d, 0, 1e-3, 'Uranus W at ' + jd);
  }
});

/* ── Boundaries ──────────────────────────────────────────────────────────── */

test('magnetopause and bow shock follow their published laws', () => {
  const sw = (Dp, M) => ({ Dp, Mms: M || 6 });
  const shue = MAG.magnetopauseModel('earth', sw(2), 29733, 0);
  close(shue.r0, (10.22 + 1.29 * Math.tanh(0.184 * 8.14)) * Math.pow(2, -1 / 6.6), 1e-9, 'Shue r0');
  close(MAG.magnetopauseModel('jupiter', sw(0.071), 4.1e5).r0, 33.5 * Math.pow(0.071, -0.25), 1e-9, 'Rutala r0');
  close(MAG.magnetopauseModel('saturn', sw(0.036), 21140).r0, 10.3 * Math.pow(0.036, -0.2), 1e-9, 'Kanani r0');
  // Chapman-Ferraro with Earth's dipole lands where Shue does (±0.5 R)
  const cf = Math.pow(2.44 * 2.44 * Math.pow(29733e-9, 2) / (2 * 4e-7 * Math.PI * 0.88 * 1.85e-9), 1 / 6);
  close(cf, MAG.magnetopauseModel('earth', sw(1.85), 29733, 0).r0, 0.5, 'Chapman-Ferraro vs Shue');
  // Gas-dynamic standoff: M = 6 → shock at 1.31 r0
  const bs = MAG.bowShock({ r0: 10 }, sw(2, 6));
  close(bs.r0 / 10, 1 + 1.1 * ((2 / 3) * 36 + 2) / ((8 / 3) * 35), 1e-9, 'bow shock standoff');
  close(Math.acos(1 / bs.eps), Math.asin(1 / 6), 1e-9, 'shock flanks follow the Mach cone');
});

test('solar wind scales as 1/d² and gives Mach ≈ 6 at Earth', () => {
  const e = MAG.solarWind(1), j = MAG.solarWind(5.2);
  close(j.Dp, e.Dp / 27.04, 1e-6, 'dynamic pressure at Jupiter');
  assert.ok(e.Mms > 4.5 && e.Mms < 8, 'Earth Mach ' + e.Mms);
  close(e.Bmag, 5, 0.3, '|B| at 1 AU (nT)');
});

/* ── Field lines ─────────────────────────────────────────────────────────── */

test('field lines of a pure dipole follow r = L cos²λ', () => {
  const dip = {
    B(x, y, z, out) {                          // axial dipole, moment along −z
      const r2 = x * x + y * y + z * z, r = Math.sqrt(r2), k = -1 / (r2 * r2 * r);
      out[0] = 3 * k * z * x; out[1] = 3 * k * z * y; out[2] = k * (3 * z * z - r2);
      return out;
    },
    domain() { return 0; },
  };
  const tr = new MAG._test.Tracer(dip);
  const lat = 60 * D2R, p = [Math.cos(lat), 0, Math.sin(lat) * 1.0001];
  const t = tr.trace(p, -1, { maxSteps: 4000 });
  assert.equal(t.end, MAG.END.SURFACE);
  let rmax = 0;
  for (let i = 0; i < t.pts.length; i += 3) rmax = Math.max(rmax, Math.hypot(t.pts[i], t.pts[i + 1], t.pts[i + 2]));
  close(rmax, 1 / Math.cos(lat) ** 2, 0.01, 'equatorial crossing L');
  close(t.last[2], -Math.sin(lat), 0.01, 'conjugate footpoint');
});

test('Earth, December 2026: a closed magnetosphere that holds its shape', () => {
  const P = Object.assign({ key: 'earth', jdTT: JD_2026_DEC }, state('earth', JD_2026_DEC));
  const res = MAG.solve(P), n = res.numbers;
  assert.ok(n.r0 > 9 && n.r0 < 12, 'standoff ' + n.r0);
  assert.ok(n.rbs / n.r0 > 1.2 && n.rbs / n.r0 < 1.45, 'shock/pause ' + n.rbs / n.r0);
  close(n.aberrDeg, 4, 0.5, 'aberration of the wind');
  const model = res._model;
  assert.ok(model.residual().mean < 0.05, 'B·n on the magnetopause ' + model.residual().mean);
  // ∇·B = 0 (every piece is a curl or a gradient of a harmonic potential)
  const h = 1e-3, b = [0, 0, 0];
  for (const p of [[3, 2, 1], [-8, 1, 3], [-20, 0, 5], [5, -4, -2]]) {
    let div = 0;
    for (let k = 0; k < 3; k++) {
      const a1 = p.slice(), a2 = p.slice(); a1[k] += h; a2[k] -= h;
      div += (model.B(a1[0], a1[1], a1[2], b)[k] - model.B(a2[0], a2[1], a2[2], b)[k]) / (2 * h);
    }
    const scale = Math.hypot(...model.B(p[0], p[1], p[2], b)) / Math.hypot(...p);
    assert.ok(Math.abs(div) < 1e-3 * scale, `div B at ${p}: ${div} (|B|/r = ${scale})`);
  }
  const pr = MAG.products(res).numbers;
  close(pr.surfMin, 22050, 300, 'South Atlantic Anomaly minimum (nT)');
  close(pr.dipS.lat, -63.8, 1.0, 'south dip pole latitude');
  assert.ok(pr.ovalN[0] > 55 && pr.ovalN[0] < 72, 'auroral oval equatorward edge ' + pr.ovalN);
  const lines = res.lines;
  let open = 0, closed = 0;
  for (let i = 0; i < lines.count; i++) if (lines.alpha[i]) (lines.kind[i] ? open++ : closed++);
  assert.ok(open > 0 && closed > 40, `topology mix: ${closed} closed, ${open} open`);
});

// Earth with a given IMF (GSM, nT), n = 5 cm⁻³, v = 430 km/s
function earthWith(B, jd = JD_2026_MAR) {
  return MAG.buildModel(Object.assign({ key: 'earth', jdTT: jd, live: { n: 5, v: 430, Bgsm: B } }, state('earth', jd)));
}
const JD_2026_MAR = 2461120.0;       // 2026-03-20 12:00 TT, equinox: dipole ⟂ the wind

test('Reconnection at Earth: shear sets the rate, scaled once to the measured one', () => {
  // Milan et al. (2012): Φ_D = 3.3e5 v^(4/3) B_yz sin^(9/2)(θ/2); 53.6 kV for 5 nT due south at 430 km/s
  const south = earthWith([0, 0, -5]).recon;
  close(south.phiD / 1e3, 53.6, 53.6 * 0.15, 'due-south 5 nT (kV)');
  close(south.shearNose, 180, 3, 'shear at the nose');
  assert.ok(south.cuspN > 50 && south.cuspN < 66 && south.cuspS < -50 && south.cuspS > -66, `cusps ${south.cuspN}, ${south.cuspS}`);
  // northward IMF meets closed field nearly parallel: nothing opens
  assert.ok(earthWith([0, 0, 5]).recon.phiD < 2e3, 'due north');
  // IMF along Y only: weaker, still on (Milan: 11 kV)
  const by = earthWith([0, 5, 0]).recon.phiD;
  assert.ok(by > 3e3 && by < 35e3, 'pure By ' + by);
  // the local rate grows more slowly than the IMF (the field at the boundary is set by pressure)
  const s10 = earthWith([0, 0, -10]).recon.phiD;
  assert.ok(s10 > south.phiD && s10 < 2 * south.phiD, '10 nT vs 5 nT ' + s10 / south.phiD);
});

test('Open-flux budget: dΦ/dt = Φ_D − Φ/τ stepped exactly', () => {
  const tau = 7200, D = 5e4;
  close(MAG.openFluxStep(3e8, D, tau, 0), 3e8, 1, 'no time, no change');
  const a = MAG.openFluxStep(MAG.openFluxStep(3e8, D, tau, 1800), D, tau, 2500);
  close(a, MAG.openFluxStep(3e8, D, tau, 4300), 1, 'steps compose');
  close(MAG.openFluxStep(0, D, tau, 1e7), D * tau, 1, 'relaxes to Φ_D·τ');
  close(MAG.openFluxStep(4e8, 0, tau, tau), 4e8 / Math.E, 1, 'closes with e-folding τ');
});

test('Earth tail: open flux is the outer lobe, the rest closes down the tail', () => {
  const solve = (B) => MAG.solve(Object.assign({ key: 'earth', jdTT: JD_2026_MAR, live: { n: 5, v: 430, Bgsm: B } }, state('earth', JD_2026_MAR)));
  // strong driving: the budget fills the lobes (Earth's tail lobes are open)
  let res = solve([0, 0, -5]), m = res._model;
  close(m.openFlux, Math.min(m.recon.phiD * m.tauN, m.phiLobe), 0.01 * m.openFlux, 'warm start from a steady wind');
  assert.ok(m.openFlux > 0.15e9 && m.openFlux < 0.6e9, 'open flux (Wb) ' + m.openFlux);
  assert.ok(res.lines.openLines >= 6, 'open-flux lines drawn from the tail ' + res.lines.openLines);
  // weaker driving: only the outer lobe is open; the flux beyond the open-closed height is the budget
  res = solve([0, 3, -2]); m = res._model;
  assert.ok(m.openFlux < 0.8 * m.phiLobe, 'partly open ' + m.openFlux / m.phiLobe);
  for (const lb of [m.lobes.pos, m.lobes.neg]) {
    assert.ok(isFinite(lb.zOpen) && lb.zOpen > 0, 'open-closed height in the lobe ' + lb.zOpen);
    close(lb.openFlux, m.openFlux, 0.15 * m.openFlux, 'flux beyond it');
  }
});

test('Uranus opens and closes once a day (Cao & Paty 2017)', () => {
  // Step the budget through one rotation near the 2028 solstice, as the page does
  const P = MAG.URANUS_PERIOD_LAMY_H * 3600, N = 24, tau = MAG.BODIES.uranus.recon.tauH * 3600;
  const jd0 = 2461390.0;                                  // 2026-12-15 12:00 TT
  let phi = null, prev = 0;
  const D = [], F = [];
  for (let k = 0; k <= 2 * N; k++) {
    const jd = jd0 + k * P / N / 86400;
    if (phi != null) phi = MAG.openFluxStep(phi, prev, tau, P / N);
    const m = MAG.buildModel(Object.assign({ key: 'uranus', jdTT: jd, openFlux: phi }, state('uranus', jd)));
    if (phi == null) phi = m.openFlux;
    prev = m.recon.phiD;
    if (k >= N) { D.push(m.recon.phiD); F.push(phi); }  // second day: history forgotten
  }
  const max = (a) => Math.max(...a), min = (a) => Math.min(...a);
  assert.ok(max(D) > 10e3 && min(D) < 1e3, `dayside rate swings: ${min(D)} to ${max(D)} V`);
  assert.ok(max(F) / min(F) > 5, `open flux swings: ${min(F)} to ${max(F)} Wb`);
  // reconnection is on for a fraction of the day, not all of it
  const on = D.filter((d) => d > 0.25 * max(D)).length / D.length;
  assert.ok(on > 0.2 && on < 0.75, 'fraction of the day reconnecting ' + on);
});

test('Jupiter: the magnetodisc inflates the field and the moons have footprints', () => {
  const P = Object.assign({ key: 'jupiter', jdTT: JD_2026_DEC, moonPosR: { io: [5.9, 0.3, 0.1], ganymede: [0, -15, 0] } }, state('jupiter', JD_2026_DEC));
  const res = MAG.solve(P), n = res.numbers;
  assert.ok(n.r0 > 45 && n.r0 < 110, 'standoff ' + n.r0);
  const feet = MAG.products(res).numbers.feet;
  assert.equal(feet.filter(f => f.moon === 'io').length, 2, 'Io flux tube reaches both hemispheres');
  // with the disc, Ganymede's field line lands closer to the pole than a dipole would put it
  const g = feet.filter(f => f.moon === 'ganymede').map(f => Math.abs(f.lat));
  assert.ok(Math.max(...g) > 70, 'Ganymede footprint latitude ' + g);
});

test('Ganymede: closed field below ~30° latitude, as observed', () => {
  const res = MAG.solve({ key: 'ganymede', jdTT: JD_2026_DEC, parent: { posR: [15, 0, 0.2], posAU: [5.2, 0, 0], jdTT: JD_2026_DEC } });
  assert.ok(res.numbers.ambient > 50 && res.numbers.ambient < 200, 'Jupiter field at Ganymede ' + res.numbers.ambient);
  const pr = MAG.products(res);
  const ocb = Math.abs(pr.aurora.north.poleLat[0]) / D2R;
  assert.ok(ocb > 22 && ocb < 42, 'open-closed boundary ' + ocb);
});
