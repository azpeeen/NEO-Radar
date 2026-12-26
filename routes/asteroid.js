'use strict';

const { Router } = require('express');
const { getCatalog, getById } = require('../src/data/catalog');
const { G, BODIES } = require('../src/physics/bodies');
const SBDB = require('../src/data/sbdb_moid.json');

const router = Router();

// Show JPL's published MOID alongside ours once they differ by more than this.
const SBDB_NOTE_THRESHOLD = 0.10;
const AU_KM_SBDB = 149597870.7;

// ─── Constants ────────────────────────────────────────────────────────────────

// Days from J2000.0 to simulation start (2026-05-27 12:00 TT)
const T0 = 9643;
// Julian Date at T0
// 42 years forward: 2026 → 2068
const T1 = T0 + 42 * 365.25;
// AU → km
const AU_KM = 149_597_870.7;
// Output every 30 days ≈ 511 frames
const DT_OUT = 30;
const perturbCache = new Map();

// ─── Initial state helpers ────────────────────────────────────────────────────

const { TRAJ } = require('../src/data/catalog');
const J2000_JD = 2451545.0;

/**
 * How far the real (DE421 N-body) path of the object drifts from the pure
 * two-body Kepler ellipse it was on at T0, every DT_OUT days for 42 years.
 * The N-body path is the trajectory the radar plays back; the Kepler orbit
 * starts from exactly the same position and velocity.
 */
function computePerturbDiff(neo) {
  const tr = TRAJ[neo.id];
  if (!tr) return null;
  const mu = G * BODIES.sun.mass;
  const p0 = tr.helio(T0 - 0.5), p1 = tr.helio(T0 + 0.5), r0 = tr.helio(T0);
  const state0 = [r0[0], r0[1], r0[2], p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const el = elementsFromState(state0, mu);
  const epochs = [], devKm = [];
  let last = null;
  for (let t = T0; t <= T1; t += DT_OUT) {
    const k = keplerAt(el, mu, t - T0), n = tr.helio(t);
    epochs.push(t);
    devKm.push(Math.hypot(n[0] - k[0], n[1] - k[1], n[2] - k[2]) * AU_KM);
    last = [n, k, t];
  }
  // velocity difference at the end (finite differences on both paths)
  const [, , tl] = last;
  const nA = tr.helio(tl - 0.5), nB = tr.helio(tl + 0.5);
  const kA = keplerAt(el, mu, tl - 0.5 - T0), kB = keplerAt(el, mu, tl + 0.5 - T0);
  const dvKms = Math.hypot((nB[0] - nA[0]) - (kB[0] - kA[0]), (nB[1] - nA[1]) - (kB[1] - kA[1]), (nB[2] - nA[2]) - (kB[2] - kA[2])) * AU_KM / 86400;
  return {
    epochs,
    devKm,
    stats: {
      finalDevKm: Math.round(devKm[devKm.length - 1] || 0),
      dvKms:      dvKms.toFixed(6),
      maxDevKm:   Math.round(Math.max(...devKm)),
      nFrames:    devKm.length,
      seedSource: 'MPC_DE421',
    },
  };
}
function elementsFromState(s, mu) {
  const r = [s[0], s[1], s[2]], v = [s[3], s[4], s[5]];
  const rm = Math.hypot(...r), v2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
  const a = 1 / (2 / rm - v2 / mu);
  const h = [r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]];
  const rv = r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
  const ev = [0, 1, 2].map((k) => ((v2 - mu / rm) * r[k] - rv * v[k]) / mu), e = Math.hypot(...ev);
  const P = ev.map((x) => x / e), hm = Math.hypot(...h), W = h.map((x) => x / hm);
  const Q = [W[1] * P[2] - W[2] * P[1], W[2] * P[0] - W[0] * P[2], W[0] * P[1] - W[1] * P[0]];
  const cosE = (1 - rm / a) / e, sinE = rv / (e * Math.sqrt(mu * a));
  const E0 = Math.atan2(sinE, cosE);
  return { a, e, P, Q, M0: E0 - e * Math.sin(E0) };
}
function keplerAt(el, mu, dt) {
  const n = Math.sqrt(mu / (el.a ** 3));
  let M = (el.M0 + n * dt) % (2 * Math.PI), E = M;
  for (let k = 0; k < 30; k++) E -= (E - el.e * Math.sin(E) - M) / (1 - el.e * Math.cos(E));
  const x = el.a * (Math.cos(E) - el.e), y = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  return [0, 1, 2].map((k) => el.P[k] * x + el.Q[k] * y);
}

// Accept either the numeric MPC id or a name slug, ignoring case and
// punctuation: 99942, apophis, 2023-bu and kamooalewa all resolve. Anything
// that matches nothing falls through to the site 404 rather than silently
// rendering the first object in the catalogue.
const slugKey = (v) => String(v).toLowerCase().replace(/[^a-z0-9]/g, '');

function resolveNeo(catalog, raw) {
  const key = slugKey(raw);
  if (!key) return null;
  return catalog.find((n) => slugKey(n.id) === key || slugKey(n.name) === key) || null;
}

router.get('/:id?', (req, res, next) => {
  const catalog = getCatalog();
  const neo = req.params.id ? resolveNeo(catalog, req.params.id) : getById('99942');
  if (!neo) return next();
  let perturbData = perturbCache.get(neo.id) || null;
  if (!perturbData) {
    try {
      perturbData = computePerturbDiff(neo);
      if (perturbData) perturbCache.set(neo.id, perturbData);
    } catch (err) {
      console.warn(`[asteroid] perturbation diff failed for ${neo.id}:`, err.message);
    }
  }
  // JPL's published Earth MOID for this object, at JPL's own solution epoch.
  // Our moid_au is computed for today, so for near-tangent orbits the two
  // legitimately differ: MOID drifts as the node and apse precess. Surface the
  // published value whenever the gap is material.
  const sb = SBDB.objects[neo.id] || null;
  let sbdbMoid = null;
  if (sb) {
    const relDiff = Math.abs(neo.moid_au - sb.moid_au) / sb.moid_au;
    if (relDiff >= SBDB_NOTE_THRESHOLD) {
      sbdbMoid = {
        moid_au:  sb.moid_au,
        moid_km:  Math.round(sb.moid_au * AU_KM_SBDB),
        epoch_jd: sb.epoch_jd,
        epochISO: new Date((sb.epoch_jd - 2440587.5) * 864e5).toISOString().slice(0, 10),
      };
    }
  }

  res.render('asteroid', {
    pageUrl:     'https://neoradar.space/asteroid/' + neo.id,          // also reached by name
    page:        'asteroid',
    title:       `${neo.name} · Asteroid Dossier — NEO Radar`,
    neo,
    neos:        catalog,
    perturbData,
    jplData:     { epochJD: neo.epochJD, source: 'MPC_DE421' },
    sbdbMoid,
    seedSource:  'MPC_DE421',
  });
});

module.exports = router;
module.exports.computePerturbDiff = computePerturbDiff;
// Distance (km) between the real path and the Kepler ellipse from the T0 state, at time t
module.exports.keplerDriftKm = function keplerDriftKm(id, t) {
  const tr = TRAJ[id];
  const mu = G * BODIES.sun.mass;
  const p0 = tr.helio(T0 - 0.5), p1 = tr.helio(T0 + 0.5), r0 = tr.helio(T0);
  const el = elementsFromState([r0[0], r0[1], r0[2], p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], mu);
  const k = keplerAt(el, mu, t - T0), n = tr.helio(t);
  return Math.hypot(n[0] - k[0], n[1] - k[1], n[2] - k[2]) * AU_KM;
};
