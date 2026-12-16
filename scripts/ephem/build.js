'use strict';
/**
 * build.js  Integrate every tracked object with the DE421 N-body model and
 * write public/data/ephem.json, the trajectory file the radar plays back.
 *
 *   pip install jplephem de421
 *   python3 scripts/ephem/de421_tables.py .cache/de421
 *   node scripts/ephem/build.js            (DE421_TABLES=dir to override)
 *
 * Per object the file holds
 *   seg  heliocentric osculating elements [t, a, e, i, node, w, M] at epochs
 *        chosen so that blending the two-body motion of neighbouring epochs
 *        stays within TOL of the integrated path (t = days since J2000 TDB)
 *   enc  geocentric state tables for every pass inside 0.02 AU, so the
 *        geometry relative to Earth is the integrated one to ~1 km
 *   ca   every Earth approach below 0.2 AU, 1990-2100: [t, au, vrel, vinf]
 */
const fs = require('fs');
const path = require('path');
const N = require('./nbody');
const MPC = require('./mpc');
const { NEAS, COMETS, CERES, CAD_CHECKS } = require('../../src/data/objects');

const ROOT = path.join(__dirname, '..', '..');
const E = N.loadTables(process.env.DE421_TABLES || path.join(ROOT, '.cache', 'de421'));
const AU = 149597870.7, DAYSEC = 86400, J2000 = 2451545.0;
const KMS = AU / DAYSEC;                    // AU/day -> km/s
const CA0 = 2447892.5, SPAN1 = 2488069.5;  // 1990-01-01 .. 2100-01-01 (close approaches)
const SEG0 = 2458849.5;                     // 2020-01-01 (playback segments)
const R_ENC = 0.02, CA_MAX = 0.2;
const GM_EARTH = E.GM[2];
const bs = new Float64Array(60);

function earth(t) { N.bodyStates(E, t, bs); return [bs[12], bs[13], bs[14], bs[15], bs[16], bs[17]]; }

// Integrate both ways from the epoch; keep every step (dense output by Hermite)
function trajectory(y0, epoch, t0, t1, ng) {
  const steps = [];
  const hmax = (t, y) => {
    N.bodyStates(E, t, bs);
    let h = 2;
    const r = Math.hypot(y[0], y[1], y[2]), v = Math.hypot(y[3], y[4], y[5]);
    h = Math.min(h, 0.04 * r / v);
    for (let b = 0; b < 10; b++) {
      const o = b * 6, dx = y[0] - bs[o], dy = y[1] - bs[o + 1], dz = y[2] - bs[o + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.1) {
        const dv = Math.hypot(y[3] - bs[o + 3], y[4] - bs[o + 4], y[5] - bs[o + 5]);
        h = Math.min(h, Math.max(2e-4, 0.05 * d / dv));
      }
    }
    return h;
  };
  const opts = { hmax, nongrav: ng || null };
  const back = [], fwd = [];
  if (t0 < epoch) N.integrate(E, y0, epoch, t0, opts, (t, y) => back.push([t, Float64Array.from(y)]));
  if (t1 > epoch) N.integrate(E, y0, epoch, t1, opts, (t, y) => fwd.push([t, Float64Array.from(y)]));
  back.reverse();
  if (back.length && fwd.length) fwd.shift();
  for (const s of back.concat(fwd)) steps.push(s);
  return steps;
}

function hermite(p0, v0, p1, v1, h, s) {
  const s2 = s * s, s3 = s2 * s;
  const a = 2 * s3 - 3 * s2 + 1, b = s3 - 2 * s2 + s, c = -2 * s3 + 3 * s2, d = s3 - s2;
  const da = (6 * s2 - 6 * s) / h, db = 3 * s2 - 4 * s + 1, dc = (-6 * s2 + 6 * s) / h, dd = 3 * s2 - 2 * s;
  const out = new Array(6);
  for (let k = 0; k < 3; k++) {
    out[k] = a * p0[k] + b * h * v0[k] + c * p1[k] + d * h * v1[k];
    out[k + 3] = da * p0[k] + db * v0[k] + dc * p1[k] + dd * v1[k];
  }
  return out;
}
function makeDense(steps) {
  const T = steps.map((s) => s[0]);
  return function at(t) {
    let lo = 0, hi = T.length - 1;
    if (t <= T[0]) return Array.from(steps[0][1]);
    if (t >= T[hi]) return Array.from(steps[hi][1]);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    const y0 = steps[lo][1], y1 = steps[hi][1], h = T[hi] - T[lo];
    return hermite([y0[0], y0[1], y0[2]], [y0[3], y0[4], y0[5]], [y1[0], y1[1], y1[2]], [y1[3], y1[4], y1[5]], h, (t - T[lo]) / h);
  };
}
const geoAt = (D, t) => { const y = D(t), e = earth(t); return [y[0] - e[0], y[1] - e[1], y[2] - e[2], y[3] - e[3], y[4] - e[4], y[5] - e[5]]; };
const rdotv = (g) => g[0] * g[3] + g[1] * g[4] + g[2] * g[5];

// Close approaches: sign change of r.v (geocentric) from - to +
function closeApproaches(steps, D) {
  const out = [];
  let prevT = null, prevF = null;
  for (const [t] of steps) {
    if (t < CA0) continue;
    const g = geoAt(D, t), f = rdotv(g);
    if (prevF !== null && prevF < 0 && f >= 0) {
      let lo = prevT, hi = t;
      for (let k = 0; k < 60; k++) { const m = 0.5 * (lo + hi); if (rdotv(geoAt(D, m)) < 0) lo = m; else hi = m; }
      const tm = 0.5 * (lo + hi), gm = geoAt(D, tm);
      const d = Math.hypot(gm[0], gm[1], gm[2]), v = Math.hypot(gm[3], gm[4], gm[5]);
      if (d < CA_MAX) {
        const vinf2 = v * v - 2 * GM_EARTH / d;
        out.push([tm, d, v * KMS, vinf2 > 0 ? Math.sqrt(vinf2) * KMS : 0]);
      }
    }
    prevT = t; prevF = f;
  }
  return out;
}

// Encounter windows (geocentric distance < R_ENC) inside the playback span
function encounters(steps, D) {
  const wins = [];
  let cur = null;
  for (const [t, y] of steps) {
    if (t < SEG0 - 5) continue;
    const e = earth(t), d = Math.hypot(y[0] - e[0], y[1] - e[1], y[2] - e[2]);
    if (d < R_ENC) { if (!cur) cur = { t0: t, t1: t }; cur.t1 = t; }
    else if (cur) { wins.push(cur); cur = null; }
  }
  if (cur) wins.push(cur);
  return wins.map((w) => {
    w.t0 = Math.floor(w.t0 * 8) / 8; w.t1 = Math.ceil(w.t1 * 8) / 8;
    // pad one step each side so the table covers the whole boundary blend
    const i0 = Math.max(0, steps.findIndex((s) => s[0] >= w.t0 - 0.5) - 1);
    let i1 = steps.length - 1;
    for (let k = i0; k < steps.length; k++) if (steps[k][0] > w.t1 + 0.5) { i1 = k; break; }
    // thin the integrator steps: keep spacing <= 0.25 d/v (Hermite error < 1 km), max 0.5 d
    const rows = [];
    let lastT = -Infinity;
    for (let k = i0; k <= i1; k++) {
      const [t, y] = steps[k], e = earth(t);
      const g = [y[0] - e[0], y[1] - e[1], y[2] - e[2], y[3] - e[3], y[4] - e[4], y[5] - e[5]];
      const d = Math.hypot(g[0], g[1], g[2]), v = Math.hypot(g[3], g[4], g[5]);
      const nextT = k < i1 ? steps[k + 1][0] : Infinity;
      const need = Math.min(0.5, 0.25 * d / v);
      if (k === i0 || k === i1 || nextT - lastT > need) { rows.push([t, g]); lastT = t; }
    }
    return { t0: w.t0, t1: w.t1, rows };
  });
}

// Choose element epochs: blended two-body error < tol everywhere outside encounters
function segments(D, encs, tolFn) {
  const GMS = E.GMS;
  const elAt = (t) => ({ t, el: N.stateToElements(D(t), GMS) });
  const posFrom = (s, t) => N.propagateTwoBody(s.el, GMS, t - s.t);
  const errOK = (A, B) => {
    for (let k = 1; k < 16; k++) {
      const u = k / 16, t = A.t + u * (B.t - A.t), w = u * u * (3 - 2 * u);
      const pa = posFrom(A, t), pb = posFrom(B, t), y = D(t);
      const ex = (1 - w) * pa[0] + w * pb[0] - y[0], ey = (1 - w) * pa[1] + w * pb[1] - y[1], ez = (1 - w) * pa[2] + w * pb[2] - y[2];
      if (Math.hypot(ex, ey, ez) > tolFn(Math.hypot(y[0], y[1], y[2]))) return false;
    }
    return true;
  };
  const forced = [];
  for (const w of encs) forced.push([w.t0, w.t1]);
  const out = [elAt(SEG0)];
  let t = SEG0, step = 64;
  while (t < SPAN1 - 1e-9) {
    const inside = forced.find((f) => Math.abs(f[0] - t) < 1e-9);
    if (inside) { out.push(elAt(inside[1])); t = inside[1]; continue; }
    const nextF = forced.map((f) => f[0]).filter((x) => x > t + 1e-9).sort((a, b) => a - b)[0];
    const limit = Math.min(SPAN1, nextF === undefined ? Infinity : nextF);
    let dt = Math.min(step * 2, 512, limit - t), B;
    const A = out[out.length - 1];
    for (;;) {
      let tb = Math.min(limit, t + dt);
      if (tb < limit) tb = Math.max(t + 0.125, Math.round(tb * 8) / 8);
      B = elAt(tb);
      if (errOK(A, B) || dt <= 0.25) break;
      dt *= 0.5;
    }
    out.push(B); step = Math.max(1, B.t - t); t = B.t;
  }
  return out;
}

const r6 = (x, p) => Number(x.toFixed(p));
function packSeg(s) {
  const el = s.el;
  return [r6(s.t - J2000, 5), r6(el.a, 9), r6(el.e, 9), r6(el.i, 6), r6(el.node, 6), r6(el.w, 6), r6(el.M, 6)];
}
function packEnc(w) {
  const flat = [];
  for (const [t, g] of w.rows) {
    flat.push(r6(t - J2000, 6));
    for (let k = 0; k < 3; k++) flat.push(Number(g[k].toExponential(8)));
    for (let k = 3; k < 6; k++) flat.push(Number(g[k].toExponential(7)));
  }
  return { t0: r6(w.t0 - J2000, 6), t1: r6(w.t1 - J2000, 6), s: flat };
}

function elementsForComet(c) {
  const a = c.q / (1 - c.e), n = Math.sqrt(E.GMS / (a * a * a)) * 180 / Math.PI;
  return { a, e: c.e, i: c.i, node: c.node, w: c.w, M: n * (c.epoch - c.tp) };
}

function main() {
  const rows = MPC.loadMPC(path.join(ROOT, 'src', 'data', 'nea_mpc.txt'));
  const out = { meta: {}, objects: {} };
  const report = [];
  const checks = {};
  const jobs = [];
  for (const o of NEAS) {
    const r = MPC.findMPC(rows, o.mpc);
    if (!r) throw new Error('not in MPC file: ' + o.mpc);
    jobs.push({ id: o.id, kind: 'nea', epoch: r.epoch, el: { a: r.a, e: r.e, i: r.i, node: r.node, w: r.w, M: r.M },
      mpc: { H: r.H, G: r.G, U: r.U, epoch: r.epoch, readable: r.readable, lastObs: r.lastObs, nobs: r.nobs, arc: r.arc } });
  }
  for (const c of COMETS) jobs.push({ id: c.id, kind: 'comet', epoch: c.epoch, el: elementsForComet(c), ng: c.ng });
  jobs.push({ id: CERES.id, kind: 'dwarf', epoch: CERES.epoch, el: CERES });

  for (const j of jobs) {
    const t0w = Date.now();
    const y0 = N.elementsToState(j.el, E.GMS);
    const steps = trajectory(y0, j.epoch, Math.min(CA0, SEG0) - 2, SPAN1 + 2, j.ng);
    const D = makeDense(steps);
    const ca = j.kind === 'dwarf' ? [] : closeApproaches(steps, D);
    const encs = j.kind === 'dwarf' ? [] : encounters(steps, D);
    const tol = j.kind === 'nea' ? () => 2e-5 : (r) => 2e-5 * Math.max(1, r);
    const segs = segments(D, encs, tol);
    const rec = {
      kind: j.kind,
      seg: segs.map(packSeg),
      enc: encs.map(packEnc),
      ca: ca.map((c) => [r6(c[0] - J2000, 5), Number(c[1].toPrecision(8)), r6(c[2], 4), r6(c[3], 4)]),
    };
    if (j.mpc) rec.mpc = j.mpc;
    if (j.kind === 'nea') {
      // closest Earth approach from Dec 2026 to 2100 at any distance (for
      // objects that never come within 0.2 AU)
      let bi = -1, bd = Infinity;
      for (let k = 0; k < steps.length; k++) {
        if (steps[k][0] < 2461375.5) continue;
        const g = geoAt(D, steps[k][0]), d = Math.hypot(g[0], g[1], g[2]);
        if (d < bd) { bd = d; bi = k; }
      }
      let lo = Math.max(2461375.5, steps[Math.max(0, bi - 1)][0]), hi = steps[Math.min(steps.length - 1, bi + 1)][0];
      for (let it = 0; it < 80; it++) {
        const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        const g1 = geoAt(D, m1), g2 = geoAt(D, m2);
        if (Math.hypot(g1[0], g1[1], g1[2]) < Math.hypot(g2[0], g2[1], g2[2])) hi = m2; else lo = m1;
      }
      const tm = 0.5 * (lo + hi), gm = geoAt(D, tm);
      rec.cmin = [r6(tm - J2000, 5), Number(Math.hypot(gm[0], gm[1], gm[2]).toPrecision(8)), r6(Math.hypot(gm[3], gm[4], gm[5]) * KMS, 4)];
    }
    if (j.kind === 'comet') {
      // perihelion passages 1990-2100 from the integrated path
      const per = [];
      for (let k = 1; k < steps.length; k++) {
        const [ta, ya] = steps[k - 1], [tb, yb] = steps[k];
        const fa = ya[0] * ya[3] + ya[1] * ya[4] + ya[2] * ya[5], fb = yb[0] * yb[3] + yb[1] * yb[4] + yb[2] * yb[5];
        if (fa < 0 && fb >= 0 && ta > CA0) {
          let lo = ta, hi = tb;
          for (let it = 0; it < 60; it++) { const m = 0.5 * (lo + hi), y = D(m); if (y[0] * y[3] + y[1] * y[4] + y[2] * y[5] < 0) lo = m; else hi = m; }
          const y = D(0.5 * (lo + hi));
          per.push([r6(0.5 * (lo + hi) - J2000, 4), r6(Math.hypot(y[0], y[1], y[2]), 6)]);
        }
      }
      rec.perihelia = per;
    }
    out.objects[j.id] = rec;
    // truth samples for tests/trajectory.test.js (evaluator vs the integration)
    const ck = { helio: [], geo: [] };
    for (let k = 0; k < 24; k++) {
      const t = SEG0 + (SPAN1 - SEG0) * ((k * 0.6180339887 + 0.137) % 1);
      if (encs.some((w) => t >= w.t0 - 1 && t <= w.t1 + 1)) continue;
      ck.helio.push([t - J2000].concat(D(t).slice(0, 3)));
    }
    for (const w of encs) for (let k = 1; k < 8; k++) {
      const t = w.t0 + (w.t1 - w.t0) * k / 8;
      ck.geo.push([t - J2000].concat(geoAt(D, t).slice(0, 3)));
    }
    checks[j.id] = ck;
    report.push(`${j.id.padEnd(10)} steps ${String(steps.length).padStart(6)}  seg ${String(segs.length).padStart(4)}  enc ${encs.length}  ca ${ca.length}  ${Date.now() - t0w} ms`);
    j.D = D;
  }

  // Validation against JPL CAD (nominal distance, time and speed)
  const val = [];
  for (const c of CAD_CHECKS) {
    const rec = out.objects[c.id];
    const tUtc = Date.parse(c.utc) / 864e5 + 2440587.5;
    const tTdb = tUtc + 69.184 / DAYSEC;
    const best = rec.ca.reduce((b, x) => (Math.abs(x[0] + J2000 - tTdb) < Math.abs(b[0] + J2000 - tTdb) ? x : b));
    val.push({ id: c.id, jpl_utc: c.utc, jpl_km: Math.round(c.au * AU), ours_km: Math.round(best[1] * AU),
      diff_km: Math.round((best[1] - c.au) * AU), dt_min: Math.round(((best[0] + J2000) - tTdb) * 1440),
      dv_ms: Math.round((best[2] - c.v) * 1000) });
  }
  out.meta = {
    generated: new Date().toISOString().slice(0, 10),
    model: 'Sun (with 1PN relativity) + Mercury..Neptune, Moon and Pluto from JPL DE421; comets with JPL non-gravitational parameters',
    integrator: 'Gragg-Bulirsch-Stoer, local tolerance 1e-13',
    frame: 'heliocentric ecliptic J2000, AU, days, TDB; t = days since J2000.0',
    gm_sun: E.GMS, gm_earth: GM_EARTH,
    span: [SEG0 - J2000, SPAN1 - J2000], ca_span: [CA0 - J2000, SPAN1 - J2000],
    encounter_radius_au: R_ENC, tolerance_km: Math.round(2e-5 * AU),
    elements_source: 'Minor Planet Center MPCORB (epoch ' + rows[0].epoch + ' JD TT); comets and Ceres: JPL SBDB',
    validation: val,
  };
  const file = path.join(ROOT, 'public', 'data', 'ephem.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
  fs.mkdirSync(path.join(ROOT, 'tests', 'fixtures'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'tests', 'fixtures', 'ephem-checks.json'), JSON.stringify(checks));
  console.log(report.join('\n'));
  console.table(val);
  console.log('wrote', file, (fs.statSync(file).size / 1024).toFixed(0), 'KB');
}

main();
