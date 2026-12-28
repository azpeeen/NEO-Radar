'use strict';

const { Router } = require('express');
const express = require('express');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs   = require('fs');
const https = require('https');
const zlib = require('zlib');
const { Worker } = require('worker_threads');

const { addSupporter } = require('../src/data/supporters');

const CACHE_DIR = path.join(__dirname, '..', '.cache');
const JSON_PATH = path.join(CACHE_DIR, 'asteroids_mpc.json');
const DB_PATH   = path.join(CACHE_DIR, 'asteroids_mpc.db');

// Lazy-loaded physics modules (loaded once on first use)
let _deriveAll    = null;

function getDeriveAll() {
  if (!_deriveAll) _deriveAll = require('../src/physics/derive').deriveAll;
  return _deriveAll;
}
// ── Backend selection (lazy, cached) ─────────────────────────────────────────

let _sqliteDB  = null;
let _jsonData  = null;

function tryGetSQLite() {
  if (_sqliteDB) return _sqliteDB;
  try {
    if (!fs.existsSync(DB_PATH)) return null;
    const Database = require('better-sqlite3');
    _sqliteDB = new Database(DB_PATH, { readonly: true });
    return _sqliteDB;
  } catch {
    return null;
  }
}

function tryGetJSON() {
  if (_jsonData) return _jsonData;
  try {
    if (!fs.existsSync(JSON_PATH)) return null;
    _jsonData = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
    return _jsonData;
  } catch {
    return null;
  }
}

/**
 * Find a single asteroid by designation (case-insensitive).
 * Checks both the `designation` and `name` fields.
 */
function findByDesignation(desig) {
  const db = tryGetSQLite();
  if (db) {
    const row = db.prepare(
      `SELECT designation, name, H, a, e, i, M, w, node, epoch_jd
       FROM asteroids_mpc
       WHERE designation = ? OR name = ?
       LIMIT 1`
    ).get(desig, desig);
    return row || null;
  }
  const all = tryGetJSON();
  if (!all) return null;
  const d = desig.toLowerCase();
  return all.find(a => a.designation.toLowerCase() === d || (a.name || '').toLowerCase() === d) || null;
}

/**
 * Convert an MPC designation or name to the best JPL SBDB query string.
 * Numbered asteroids: "(433) Eros" or "00433" → "433"
 * Provisional: "1998 FL5" → "1998 FL5"
 */
function toJPLQuery(ast) {
  if (!ast) return '';
  // Name field: "(433) Eros" → "433"
  if (ast.name) {
    const m = ast.name.match(/^\((\d+)\)/);
    if (m) return m[1];
    // Plain provisional: "1998 FL5"
    if (/^\d{4}/.test(ast.name)) return ast.name;
  }
  // Designation: "00433" → "433"
  if (/^\d+$/.test(ast.designation)) {
    return String(parseInt(ast.designation, 10));
  }
  return ast.designation;
}

// ── JPL Small-Body Database enrichment (server-side, cached) ─────────────────

const _jplCache = new Map(); // designation → { data, ts }
const JPL_TTL   = 7 * 24 * 3600 * 1000; // 7 days in ms

/**
 * Fetch physical parameters from JPL SBDB API.
 * Returns null on any error (graceful degradation).
 */
function fetchJPL(designation) {
  return new Promise((resolve) => {
    const cached = _jplCache.get(designation);
    if (cached && (Date.now() - cached.ts < JPL_TTL)) {
      return resolve(cached.data);
    }

    const query  = encodeURIComponent(designation);
    const url    = `https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=${query}&phys-par=true&discovery=true`;

    const req = https.get(url, { timeout: 6000 }, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          if (json.code || json.message) { resolve(null); return; }

          // Extract discovery data
          const disc = json.discovery || {};
          // Extract physical parameters
          const phys = {};
          if (Array.isArray(json['phys-par'])) {
            for (const p of json['phys-par']) {
              phys[p.name] = { value: p.value, sigma: p.sigma, units: p.units };
            }
          }

          const data = {
            // Discovery
            discovery_date:  disc.date || null,
            discoverer:      disc.who  || null,
            observatory:     disc.location || null,
            // Physical
            albedo:          phys['pv']  ? parseFloat(phys['pv'].value)  : null,
            rotation_h:      phys['rot'] ? parseFloat(phys['rot'].value) : null,
            spectral_class:  phys['spec_T'] ? phys['spec_T'].value : (phys['spec_B'] ? phys['spec_B'].value : null),
            // Observational arc
            n_obs:           json.orbit ? (json.orbit.n_obs || null) : null,
            arc_years:       json.orbit ? (json.orbit.data_arc || null) : null,
            // Direct link
            jpl_url: `https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${query}`,
          };

          _jplCache.set(designation, { data, ts: Date.now() });
          resolve(data);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error',   () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// ── Router ────────────────────────────────────────────────────────────────────

const router = Router();

// ── GET /api/asteroids/bulk ───────────────────────────────────────────────────
// Query params: limit (default 2000, max 50000), offset, min_a, max_a, max_H
// The 47 tracked objects already fly on their N-body trajectories: leave their
// MPC copies out of the dot cloud, or each would be drawn twice
let _trackedNames = null;
function trackedNames() {
  if (_trackedNames) return _trackedNames;
  const { NEAS } = require('../src/data/objects');
  _trackedNames = new Set();
  for (const o of NEAS) {
    _trackedNames.add(/^\d+$/.test(o.id) ? '(' + o.id + ')' : o.mpc);
  }
  return _trackedNames;
}
function isTracked(row) {
  const nm = String(row.name || '');
  const m = nm.match(/^\(\d+\)/);
  return trackedNames().has(m ? m[0] : nm.trim());
}

router.get('/asteroids/bulk', (req, res) => {
  const limit  = Math.min(50000, Math.max(1, parseInt(req.query.limit,  10) || 2000));
  const offset = Math.max(0,               parseInt(req.query.offset, 10) || 0);

  const min_a = req.query.min_a != null ? parseFloat(req.query.min_a) : null;
  const max_a = req.query.max_a != null ? parseFloat(req.query.max_a) : null;
  const max_H = req.query.max_H != null ? parseFloat(req.query.max_H) : null;

  // ── SQLite path ────────────────────────────────────────────────────────────
  const db = tryGetSQLite();
  if (db) {
    const conditions   = [];
    const filterParams = [];
    if (min_a !== null && !isNaN(min_a)) { conditions.push('a >= ?');  filterParams.push(min_a); }
    if (max_a !== null && !isNaN(max_a)) { conditions.push('a <= ?');  filterParams.push(max_a); }
    if (max_H !== null && !isNaN(max_H)) { conditions.push('H <= ?'); filterParams.push(max_H); }
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    try {
      const total     = db.prepare(`SELECT COUNT(*) AS c FROM asteroids_mpc ${where}`).get(...filterParams).c;
      const asteroids = db.prepare(
        `SELECT designation, name, H, a, e, i, M, w, node, epoch_jd
         FROM asteroids_mpc ${where} LIMIT ? OFFSET ?`
      ).all(...filterParams, limit, offset).filter((r) => !isTracked(r));
      return res.json({ total, returned: asteroids.length, asteroids });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // ── JSON path ──────────────────────────────────────────────────────────────
  const all = tryGetJSON();
  if (!all) {
    return res.json({ total: 0, returned: 0, asteroids: [] });
  }

  let filtered = all;
  if (min_a !== null && !isNaN(min_a)) filtered = filtered.filter(a => a.a >= min_a);
  if (max_a !== null && !isNaN(max_a)) filtered = filtered.filter(a => a.a <= max_a);
  if (max_H !== null && !isNaN(max_H)) filtered = filtered.filter(a => a.H <= max_H);

  const total     = filtered.length;
  const asteroids = filtered.slice(offset, offset + limit).filter((r) => !isTracked(r));
  return res.json({ total, returned: asteroids.length, asteroids });
});

// ── GET /api/asteroid/:designation ───────────────────────────────────────────
// Returns derived physical data + optional JPL enrichment.
// The heavy MOID computation runs server-side so the browser gets instant data.
router.get('/asteroid/:designation', async (req, res) => {
  const desig = req.params.designation;
  const ast   = findByDesignation(desig);
  if (!ast) {
    return res.status(404).json({ error: `Asteroid "${desig}" not found in catalog` });
  }

  let derived;
  try {
    derived = getDeriveAll()(ast);
  } catch (err) {
    return res.status(500).json({ error: `derive: ${err.message}` });
  }

  // JPL enrichment (non-blocking; returns null on failure)
  let jpl = null;
  try {
    jpl = await fetchJPL(toJPLQuery(ast));
  } catch { /* ignore */ }

  const jplQuery = encodeURIComponent(toJPLQuery(ast));
  if (!jpl) {
    jpl = { jpl_url: `https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${jplQuery}` };
  }

  return res.json({ designation: ast.designation, name: ast.name, elements: ast, derived, jpl });
});

// ── Trajectory promotion, off the event loop ─────────────────────────────────
// promoteAsteroid() is ~70 s of pure CPU. Run inline it froze the whole
// server, so it goes to a worker thread. Results are deterministic in
// (elements, jd), so they are cached outright; concurrent requests for the
// same key share one worker instead of starting a second run.
const TRAJ_WORKER   = path.join(__dirname, '..', 'src', 'physics', 'promoteWorker.js');
const TRAJ_CACHE_MAX = 32;
// Each promotion pins a core for ~70 s, so only a couple may run at once and
// the rest wait. Past TRAJ_QUEUE_MAX waiting the answer is 503: better a quick
// refusal than a queue nobody will still be around to receive.
const TRAJ_MAX_ACTIVE = 2;
const TRAJ_QUEUE_MAX  = 8;
const trajCache    = new Map();
const trajInFlight = new Map();
const trajQueue    = [];
let   trajActive   = 0;

function trajPump() {
  while (trajActive < TRAJ_MAX_ACTIVE && trajQueue.length) {
    const job = trajQueue.shift();
    trajActive++;
    promoteOffThread(job.ast, job.jd, job.opts)
      .then(job.resolve, job.reject)
      .finally(() => { trajActive--; trajPump(); });
  }
}

// Resolves once a slot frees up. Throws QueueFullError straight away when the
// backlog is already at the limit.
class QueueFullError extends Error {}

function schedulePromote(ast, jd, opts) {
  if (trajQueue.length >= TRAJ_QUEUE_MAX) return Promise.reject(new QueueFullError('queue full'));
  return new Promise((resolve, reject) => {
    trajQueue.push({ ast, jd, opts, resolve, reject });
    trajPump();
  });
}

function promoteOffThread(ast, jd, opts) {
  return new Promise((resolve, reject) => {
    const w = new Worker(TRAJ_WORKER, { workerData: { ast, jd, opts } });
    let settled = false;
    const done = (fn, arg) => { if (!settled) { settled = true; fn(arg); } };
    w.on('message', (m) => {
      if (m && m.ok) done(resolve, m.result);
      else done(reject, new Error((m && m.error) || 'unknown worker failure'));
      w.terminate();
    });
    w.on('error', (err) => done(reject, err));
    w.on('exit', (code) => done(reject, new Error('promote worker exited with code ' + code)));
  });
}

// ── GET /api/asteroid/:designation/trajectory ─────────────────────────────────
// Runs full RK4 N-body promotion with Monte Carlo uncertainty.
// Query param: jd (current Julian Date, required)
router.get('/asteroid/:designation/trajectory', async (req, res) => {
  const desig = req.params.designation;
  const jd    = parseFloat(req.query.jd);

  if (!isFinite(jd)) {
    return res.status(400).json({ error: 'Missing or invalid ?jd= parameter' });
  }

  const ast = findByDesignation(desig);
  if (!ast) {
    return res.status(404).json({ error: `Asteroid "${desig}" not found` });
  }

  const key = `${ast.designation}|${jd.toFixed(4)}`;
  if (trajCache.has(key)) return res.json(trajCache.get(key));

  let pending = trajInFlight.get(key);
  if (!pending) {
    pending = schedulePromote(ast, jd, {
      backYears: 2,
      fwdYears:  5,
      outputDt:  1,    // 1-day output cadence
      N_MC:      64,
    });
    trajInFlight.set(key, pending);
    pending.catch(() => {}).then(() => trajInFlight.delete(key));
  }

  let result;
  try {
    result = await pending;
  } catch (err) {
    if (err instanceof QueueFullError) {
      return res.status(503).json({ error: 'Trajectory queue full, try again shortly' });
    }
    return res.status(500).json({ error: `promote: ${err.message}` });
  }

  trajCache.set(key, result);
  if (trajCache.size > TRAJ_CACHE_MAX) trajCache.delete(trajCache.keys().next().value);
  return res.json(result);
});

// ── POST /api/kofi/webhook ───────────────────────────────────────────────────
// Ko-fi delivers a form-encoded body with a single "data" field containing a
// JSON string. Verified by a shared verification_token (never logged, never
// echoed back). Always responds 200 so Ko-fi doesn't retry-storm us — invalid
// payloads are just dropped silently server-side.

const KOFI_CURRENCIES = new Set(['USD', 'BRL', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY']);

function sanitizeText(str) {
  return String(str).replace(/[<>&"']/g, '');
}

function validateKofiPayload(payload) {
  const name = sanitizeText(payload.from_name || 'Anonymous').slice(0, 100).trim() || 'Anonymous';

  const amount = parseFloat(payload.amount);
  if (!isFinite(amount) || amount <= 0 || amount >= 10000) return null;

  if (!KOFI_CURRENCIES.has(payload.currency)) return null;

  const message = payload.message ? sanitizeText(payload.message).slice(0, 500) : '';

  const kofiId = payload.kofi_transaction_id;
  if (typeof kofiId !== 'string' || kofiId.length === 0 || kofiId.length > 100) return null;

  return { name, amount, currency: payload.currency, message, kofi_id: kofiId };
}

// ── Solar wind upstream of Earth (for the magnetic field view) ──────────────
// NOAA SWPC real-time solar wind at L1, one row per minute and spacecraft
// (SOLAR-1, ACE, IMAP). SWPC marks the one it trusts right now as active.
// The magnetosphere model sizes Earth's magnetopause with the measured
// pressure and IMF instead of the climatology. Cached for 2 minutes; any
// failure answers 503 and the page keeps the climatological wind.
const SWPC_PLASMA = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json';
const SWPC_MAG    = 'https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json';
const SW_TTL = 2 * 60 * 1000, SW_MINUTES = 5, SW_CRAFT = { SOLAR1: 'SOLAR-1', ACE: 'ACE', IMAP: 'IMAP', DSCOVR: 'DSCOVR' };
let _swCache = null;

function getBuf(url, max) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000, headers: { 'User-Agent': 'NEO-Radar (neoradar.space)', 'Accept-Encoding': 'gzip' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
      const src = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res, parts = []; let size = 0;
      src.on('data', c => { parts.push(c); size += c.length; if (size > (max || 12e6)) req.destroy(new Error('too large')); });
      src.on('end', () => resolve(Buffer.concat(parts)));
      src.on('error', reject); res.on('aborted', () => reject(new Error('cut off')));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
const getJSON = (url) => getBuf(url).then(b => JSON.parse(b.toString('utf8')));

const swTime = (r) => Date.parse(String(r.time_tag).replace(/Z?$/, 'Z'));
const median = (a) => { const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

/** Median of the last minutes of the spacecraft SWPC marks as active, or of
 *  whichever one is freshest when the active one has been silent for 20 min. */
function latestWind(rows, cols, ok) {
  if (!Array.isArray(rows)) return null;
  const good = rows.filter(r => r && !(r.overall_quality > 0) && Number.isFinite(swTime(r)) && cols.every(c => Number.isFinite(r[c])) && (!ok || ok(r)));
  const newest = (L) => L.reduce((m, r) => Math.max(m, swTime(r)), -Infinity), act = good.filter(r => r.active);
  let set = act.length && newest(good) - newest(act) <= 20 * 60000 ? act : good;
  if (!set.length) return null;
  const t = newest(set), craft = set.find(r => swTime(r) === t).source;
  set = set.filter(r => r.source === craft && t - swTime(r) < SW_MINUTES * 60000);
  return { time: new Date(t).toISOString(), craft: SW_CRAFT[craft] || String(craft), vals: cols.map(c => median(set.map(r => r[c]))) };
}

/** SWPC wind + mag rows -> the shape the page wants (exported for tests). */
function parseSolarWind(plasma, mag) {
  const p = latestWind(plasma, ['proton_density', 'proton_speed', 'proton_temperature'], r => r.proton_density > 0 && r.proton_speed > 100);
  const m = latestWind(mag, ['bx_gsm', 'by_gsm', 'bz_gsm']);
  if (!p) return null;
  return {
    time: p.time, n: p.vals[0], v: p.vals[1], T: p.vals[2],
    Bgsm: m ? m.vals : null, magTime: m ? m.time : null, craft: p.craft,
    source: 'NOAA SWPC real-time solar wind (' + p.craft + ', L1)',
  };
}

router.get('/solarwind', async (req, res) => {
  if (_swCache && Date.now() - _swCache.ts < SW_TTL) return res.json(_swCache.data);
  try {
    const [plasma, mag] = await Promise.all([getJSON(SWPC_PLASMA), getJSON(SWPC_MAG).catch(() => null)]);
    const data = parseSolarWind(plasma, mag);
    if (!data) throw new Error('no valid solar wind rows');
    _swCache = { ts: Date.now(), data };
    res.set('Cache-Control', 'public, max-age=120');
    res.json(data);
  } catch (e) {
    res.status(503).json({ error: 'solar wind unavailable', detail: e.message });
  }
});

// ── The wind of the last weeks, and the Sun's magnetic field ─────────────────
// public/assets/helio holds the record since 1963 as it was when it was built
// (scripts/helio/build.js). This keeps it going up to now, on its own:
//   NASA/SPDF OMNI   the definitive hourly record, some weeks late (once a day)
//   ACE (NOAA)       hourly speed of the last 30 days (its density detector is worn out)
//   NOAA real time   speed and density of the last day
//   NSO/GONG         a map of the solar field per rotation, the last one updated
//                    every 6 hours
// What was gathered is kept in .cache, so a source that fails only delays it.
const Helio = require('../src/data/helio');
const HelioPhysics = require('../src/physics/heliosphere');
const HELIO_DIR = path.join(__dirname, '..', 'public', 'assets', 'helio'), HELIO_CACHE = path.join(CACHE_DIR, 'helio.json');
const GONG = 'https://gong.nso.edu/data/magmap/QR/bqj', OMNI = 'https://spdf.gsfc.nasa.gov/pub/data/omni/low_res_omni/omni2_';
const _he = { base: 0, cr0: 0, bins: {}, field: {}, due: {}, busy: null, ready: false };

function helioStart() {
  if (_he.ready) return; _he.ready = true;
  _he.base = fs.statSync(path.join(HELIO_DIR, 'wind.bin')).size / 2;
  _he.cr0 = 1642 + fs.statSync(path.join(HELIO_DIR, 'field.bin')).size / 220;
  try { const c = JSON.parse(fs.readFileSync(HELIO_CACHE, 'utf8')); _he.bins = c.bins || {}; _he.field = c.field || {}; } catch (e) { /* first run */ }
}
/** Packs hourly or minute rows and files the 3-hour bins under a source's rank: the better source wins */
function helioBins(rows, rank) {
  const now = Math.ceil((Helio.JD(Date.now()) - Helio.J0) * 8), acc = new Float64Array(4 * Math.max(1, now - _he.base + 1));
  rows.forEach(r => Helio.add(acc, r.jd, r.v, r.n, _he.base));
  for (let k = 0; k < acc.length / 4; k++) {
    const c = Helio.pack(acc, k), id = _he.base + k, old = _he.bins[id] || [255, 9, 255, 9];
    if (c[0] < 255 && rank <= old[1]) { old[0] = c[0]; old[1] = rank; } if (c[1] < 255 && rank <= old[3]) { old[2] = c[1]; old[3] = rank; }
    if (old[1] < 9 || old[3] < 9) _he.bins[id] = old;
  }
}
/** The GONG map closest to an instant (ms), as 110 numbers */
async function gongField(ms) {
  const iso = new Date(ms).toISOString(), y = iso.slice(2, 10).replace(/-/g, ''), dir = `${GONG}/20${y.slice(0, 4)}/mrbqj${y}/`, want = +(iso.slice(11, 13) + iso.slice(14, 16));
  const L = [...new Set((await getBuf(dir)).toString('latin1').match(/mrbqj\d{6}t\d{4}c\d{4}_\d{3}\.fits\.gz/g) || [])]; if (!L.length) throw new Error('no map');
  const f = L.reduce((a, b) => (Math.abs(+b.slice(12, 16) - want) < Math.abs(+a.slice(12, 16) - want) ? b : a)), raw = await getBuf(dir + f), co = Helio.gong(raw[0] === 0x1f ? zlib.gunzipSync(raw, { maxOutputLength: 4e6 }) : raw);
  if (!co) throw new Error('bad map'); return Helio.flat(co).map(x => Math.round(x * 10));
}
const HELIO_JOBS = {
  rt: [10 * 60e3, async () => { const W = (await getJSON(SWPC_PLASMA)).filter(r => r.active && !(r.overall_quality > 0)); helioBins(W.map(r => ({ jd: Helio.JD(swTime(r)), v: r.proton_speed > 100 ? r.proton_speed : NaN, n: r.proton_density > 0 ? r.proton_density : NaN })), 1); }],
  ace: [60 * 60e3, async () => { const A = await getJSON('https://services.swpc.noaa.gov/json/ace/swepam/ace_swepam_1h.json'); helioBins(A.filter(r => r.speed > 100).map(r => ({ jd: Helio.JD(swTime(r) + 18e5), v: r.speed, n: NaN })), 2); }],
  omni: [24 * 3600e3, async () => {
    for (let y = new Date((Helio.J0 + _he.base / 8 - 2440587.5) * 864e5).getUTCFullYear(); y <= new Date().getUTCFullYear(); y++) helioBins(Helio.omniRows((await getBuf(OMNI + y + '.dat')).toString('latin1')), 0);
  }],
  field: [6 * 3600e3, async () => {
    const now = Date.now(), cr = Math.floor(HelioPhysics.phase(Helio.JD(now)));
    for (let c = Math.max(_he.cr0, cr - 40); c < cr; c++) if (!_he.field[c] || _he.field[c].now) { try { _he.field[c] = { c: await gongField((HelioPhysics.phaseTime(c + 1) - 2440587.5) * 864e5) }; } catch (e) { /* the rotation before stands in */ } }
    for (const h of [0, 2, 26]) { try { _he.field[cr] = { c: await gongField(now - h * 3600e3), now: 1, t: now }; break; } catch (e) { /* the day has just begun */ } }
  }],
};
function helioRefresh() {
  if (_he.busy) return _he.busy;
  const due = Object.keys(HELIO_JOBS).filter(k => !(_he.due[k] > Date.now())); if (!due.length) return Promise.resolve();
  _he.busy = Promise.all(due.map(k => { _he.due[k] = Date.now() + 5 * 60e3; return HELIO_JOBS[k][1]().then(() => { _he.due[k] = Date.now() + HELIO_JOBS[k][0]; }).catch(e => console.warn('[helio]', k, e.message)); })).then(() => {
    fs.mkdir(CACHE_DIR, { recursive: true }, () => fs.writeFile(HELIO_CACHE, JSON.stringify({ bins: _he.bins, field: _he.field }), () => {})); _he.busy = null;
  });
  return _he.busy;
}
router.get('/solarwind/recent', async (req, res) => {
  try {
    helioStart(); const job = helioRefresh();
    // The first visit waits a little for the real wind; later ones get what is here
    if (!Object.keys(_he.bins).length || !Object.keys(_he.field).length) await Promise.race([job, new Promise(r => setTimeout(r, 9000))]);
    const ids = Object.keys(_he.bins).map(Number).filter(k => k >= _he.base), end = ids.length ? Math.max(...ids) + 1 : _he.base, v = [], n = [];
    for (let k = _he.base; k < end; k++) { const b = _he.bins[k]; v.push(b ? b[0] : 255); n.push(b ? b[2] : 255); }
    const field = {}; Object.keys(_he.field).forEach(c => { if (+c >= _he.cr0) field[c] = _he.field[c].c; });
    res.set('Cache-Control', 'public, max-age=300'); res.json({ base: _he.base, v, n, field });
  } catch (e) { res.status(503).json({ error: 'solar wind record unavailable', detail: e.message }); }
});

// ── Observed sunspots ─────────────────────────────────────────────────────────
// NOAA SWPC Solar Region Summary: every numbered active region on the disc, one
// row per region and day, for the last month. The Sun in the Radar wears these
// spots on the dates they cover. Cached for an hour (SWPC issues it daily).
const SWPC_REGIONS = 'https://services.swpc.noaa.gov/json/solar_regions.json';
const REGIONS_TTL = 60 * 60 * 1000;
let _srCache = null;

/** SWPC rows -> [{id, jd, lat, lon, area, spots, extent, mag, cls}] (exported for tests).
 *  Positions are valid at 24:00 UT of the observed date; lon is Carrington. */
function parseSolarRegions(rows) {
  if (!Array.isArray(rows)) return null;
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  const out = [];
  for (const r of rows) {
    const day = Date.parse(String(r && r.observed_date).slice(0, 10) + 'T00:00:00Z');
    const id = num(r && r.region), lat = num(r && r.latitude), lon = num(r && r.carrington_longitude);
    if (!Number.isFinite(day) || id == null || lat == null || lon == null || Math.abs(lat) > 60 || lon < 0 || lon > 360) continue;
    const area = Math.max(0, num(r.area) || 0), spots = Math.max(area > 0 ? 1 : 0, num(r.number_spots) || 0);
    out.push({ id, jd: day / 86400000 + 2440587.5 + 1, lat, lon, area: Math.min(area, 6000), spots: Math.min(spots, 120), extent: Math.min(40, num(r.extent) || 0), mag: r.mag_class || null, cls: r.spot_class || null });
  }
  return out.length ? out : null;
}

router.get('/sunspots', async (req, res) => {
  if (_srCache && Date.now() - _srCache.ts < REGIONS_TTL) return res.json(_srCache.data);
  try {
    const regions = parseSolarRegions(await getJSON(SWPC_REGIONS));
    if (!regions) throw new Error('no valid region rows');
    _srCache = { ts: Date.now(), data: { source: 'NOAA SWPC Solar Region Summary', regions } };
    res.set('Cache-Control', 'public, max-age=1800');
    res.json(_srCache.data);
  } catch (e) {
    if (_srCache) return res.json(_srCache.data);      // yesterday's spots beat none
    res.status(503).json({ error: 'sunspots unavailable', detail: e.message });
  }
});

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: 'Too many requests',
});

router.post(
  '/kofi/webhook',
  webhookLimiter,
  express.urlencoded({ extended: true }),
  (req, res) => {
    let payload;
    try {
      payload = JSON.parse(req.body?.data || '{}');
    } catch {
      return res.status(200).end();
    }

    const token = process.env.KO_FI_TOKEN;
    if (!token || payload.verification_token !== token) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const supporter = validateKofiPayload(payload);
    if (supporter) {
      try { addSupporter(supporter); }
      catch (err) { console.warn('[kofi] addSupporter error:', err.message); }
    }

    return res.status(200).end();
  }
);

module.exports = router;
module.exports.parseSolarWind = parseSolarWind;
module.exports.parseSolarRegions = parseSolarRegions;
