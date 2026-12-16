'use strict';

/**
 * catalog.js  The 47 tracked near-Earth objects, as they are today.
 *
 * Who they are and what they measure: src/data/objects.js (JPL SBDB, JPL
 * Sentry). Where they go: public/data/ephem.json, the DE421 N-body
 * integration of their Minor Planet Center orbits (scripts/ephem/build.js).
 * Everything that depends on the date (current osculating orbit, next Earth
 * approach, MOID, hazard class) is recomputed once per day.
 *
 * Hazard classes:
 *   monitor  on JPL's Sentry impact-monitoring list
 *   caution  potentially hazardous: Earth MOID <= 0.05 AU and H <= 22
 *   safe     everything else
 */

const path = require('path');
const Astronomy = require('astronomy-engine');
const NEOTraj = require('../../public/js/trajectory.js');
const { moid } = require('../physics/moid');
const { NEAS } = require('./objects');

const EPHEM = require(path.join(__dirname, '..', '..', 'public', 'data', 'ephem.json'));
const TRAJ = NEOTraj.load(EPHEM);
const J2000 = 2451545.0;
const AU_KM = 149597870.7;
const LD_KM = 384400;
const GM_SUN = EPHEM.meta.gm_sun;
const OBL = 23.4392911 * Math.PI / 180;

// Days from J2000.0 (2000-01-01.5) to the radar's simulation epoch (2026-05-27 12:00)
const T_SIM_EPOCH = 9643;

function fmtDate(iso) {
  return iso.replace(/-/g, '·');
}
function fmtKm(km) {
  if (km >= 1e6) return (km / 1e6).toFixed(2) + 'M';
  return Math.round(km).toLocaleString('en-US');
}
function risk2label(r) {
  return r.charAt(0).toUpperCase() + r.slice(1);
}
const isoFromT = (t) => new Date((t + J2000 - 2440587.5) * 864e5 - 69184).toISOString().slice(0, 10);
const tNow = () => (Date.now() + 69184) / 864e5 + 2440587.5 - J2000;   // TT days since J2000

// Osculating heliocentric elements of the Earth itself (MOID reference). JPL's
// SBDB Earth MOID is measured against Earth's own orbit, not the Earth-Moon
// barycentre: across the 47 tracked objects the geocentre reproduces the
// published values to a median 0.18 %, the barycentre only to 0.41 %.
function earthElements(t) {
  const s = Astronomy.HelioState(Astronomy.Body.Earth, Astronomy.AstroTime.FromTerrestrialTime(t));
  const c = Math.cos(OBL), sn = Math.sin(OBL);
  const r = [s.x, c * s.y + sn * s.z, -sn * s.y + c * s.z], v = [s.vx, c * s.vy + sn * s.vz, -sn * s.vy + c * s.vz];
  return stateToElements(r, v, GM_SUN * (1 + 3.0035e-6));
}
function stateToElements(r, v, mu) {
  const rm = Math.hypot(...r), v2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const h = [r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]], hm = Math.hypot(...h);
  const rv = r[0] * v[0] + r[1] * v[1] + r[2] * v[2];
  const ev = [0, 1, 2].map((k) => ((v2 - mu / rm) * r[k] - rv * v[k]) / mu), e = Math.hypot(...ev);
  const a = 1 / (2 / rm - v2 / mu), i = Math.acos(h[2] / hm);
  const node = Math.atan2(h[0], -h[1]);
  const n = [Math.cos(node), Math.sin(node), 0], u = h.map((x) => x / hm);
  const w = Math.atan2(ev[0] * (u[1] * n[2] - u[2] * n[1]) + ev[1] * (u[2] * n[0] - u[0] * n[2]) + ev[2] * (u[0] * n[1] - u[1] * n[0]),
    ev[0] * n[0] + ev[1] * n[1]);
  const d = (x) => ((x * 180 / Math.PI) % 360 + 360) % 360;
  return { a, e, i: i * 180 / Math.PI, node: d(node), w: d(w) };
}

function orbitClass(a, e) {
  const q = a * (1 - e), Q = a * (1 + e);
  if (a < 1 && Q < 0.983) return 'Atira';
  if (a < 1) return 'Aten';
  if (q < 1.017) return 'Apollo';
  if (q < 1.3) return 'Amor';
  return 'Mars-crosser';
}
// Diameter from H for an unmeasured body: nominal at the Sentry convention
// pv = 0.154, range for pv 0.25 .. 0.05
function diameterFromH(H, pv) {
  return 1329 / Math.sqrt(pv) * Math.pow(10, -H / 5);
}

function build() {
  const now = tNow();
  const earth = earthElements(now);
  return NEAS.map((o) => {
    const tr = TRAJ[o.id], rec = EPHEM.objects[o.id];
    const el = tr.elements(now);
    const n = Math.sqrt(GM_SUN / (el.a * el.a * el.a)) * 180 / Math.PI;
    const H = rec.mpc.H;
    const m = moid({ a: el.a, e: el.e, i: el.i, node: el.node, w: el.w }, earth).d;
    const pha = m <= 0.05 && H <= 22;
    const riskLevel = o.sentry ? 'monitor' : pha ? 'caution' : 'safe';
    const upcoming = rec.ca.filter((c) => c[0] > now);
    const past = rec.ca.filter((c) => c[0] <= now);
    let next = upcoming[0] || null, nextKind = 'approach';
    if (!next && rec.cmin) { next = [rec.cmin[0], rec.cmin[1], rec.cmin[2], null]; nextKind = 'closest'; }
    const missKm = next ? next[1] * AU_KM : null;
    const Dnom = o.D != null ? o.D : diameterFromH(H, 0.154);
    const mass = o.gm ? o.gm / 6.6743e-20 : null;
    const desig = /^\d+$/.test(o.id) ? `(${o.id}) ${o.name}` : o.name;
    const approach = (c) => ({
      date: isoFromT(c[0]), km: Math.round(c[1] * AU_KM), ld: +(c[1] * AU_KM / LD_KM).toFixed(2),
      vrel: +c[2].toFixed(2), vinf: c[3] == null ? null : +c[3].toFixed(2),
    });
    return {
      id: o.id,
      name: o.name,
      designation: desig,
      group: orbitClass(el.a, el.e),
      // Osculating heliocentric elements (ecliptic J2000) at epochJD, from the integration
      a: +el.a.toFixed(7), e: +el.e.toFixed(7), i: +el.i.toFixed(5),
      Omega: +el.node.toFixed(5), omega: +el.w.toFixed(5), M: +el.M.toFixed(5),
      epochJD: el.t + J2000,
      riskLevel,
      pha, moid_au: +m.toPrecision(4),
      nextApproach: next ? isoFromT(next[0]) : null,
      nextApproachTime: next ? new Date((next[0] + J2000 - 2440587.5) * 864e5 - 69184).toISOString() : null,
      nextApproachKind: nextKind,
      missDist_km: missKm == null ? null : Math.round(missKm),
      missDist_ld: missKm == null ? null : +(missKm / LD_KM).toFixed(2),
      velocity_kms: next ? +next[2].toFixed(2) : null,
      vinf_kms: next && next[3] != null ? +next[3].toFixed(2) : null,
      approaches: upcoming.map(approach),
      pastApproaches: past.slice(-6).map(approach),
      // Physical data
      H,
      diameter_km: o.D,                      // measured (null if nobody has)
      diameter_est_km: +Dnom.toPrecision(3), // measured, or from H at pv 0.154
      diameter_range_km: o.D != null ? null : [+diameterFromH(H, 0.25).toPrecision(2), +diameterFromH(H, 0.05).toPrecision(2)],
      albedo: o.pv, rotation_h: o.rot, mass_kg: mass,
      sentry: o.sentry || null,
      uncertaintyU: rec.mpc.U == null ? null : Number(rec.mpc.U),
      lastObs: rec.mpc.lastObs, nObs: rec.mpc.nobs, arc: rec.mpc.arc,
      _phaseM: el.M + n * (T_SIM_EPOCH + J2000 - (el.t + J2000)),
    };
  });
}

let CATALOG = [];
let builtDay = null;
function refresh() {
  const day = new Date().toISOString().slice(0, 10);
  if (day === builtDay) return;
  builtDay = day;
  const fresh = build().map((n) => {
    const phaseDeg = ((n._phaseM % 360) + 360) % 360;
    delete n._phaseM;
    return {
      ...n,
      // Renderer / radar fields (the page replaces this two-body fallback with
      // the integrated trajectory as soon as /data/ephem.json arrives)
      phase:     phaseDeg * Math.PI / 180, // mean anomaly at the sim epoch (rad)
      phaseDeg,
      om:        n.Omega,
      w:         n.omega,
      risk:      n.riskLevel,
      label:     risk2label(n.riskLevel),
      vel:       n.velocity_kms,
      desig:     `${n.designation} · ${n.group}`,
      nextLD:    n.missDist_ld,
      nextKm:    n.missDist_km == null ? '' : fmtKm(n.missDist_km),
      nextDate:  n.nextApproach ? fmtDate(n.nextApproach) : '',
    };
  });
  CATALOG.length = 0;
  for (const n of fresh) CATALOG.push(n);
}

/** The 47-object catalog, current to today. */
function getCatalog() {
  refresh();
  return CATALOG;
}

/** One object by id (number or packed designation). */
function getById(id) {
  refresh();
  return CATALOG.find((n) => n.id === String(id));
}

refresh();
module.exports = { getCatalog, getById, CATALOG, TRAJ, EPHEM };
