'use strict';
/**
 * The live Earth, server side: fetches public data feeds, keeps the newest copy
 * of each in .cache/earth and hands it to the routes.
 *
 * Nothing runs on a timer. A feed refreshes when someone asks for it and the
 * copy is older than the source's own rhythm, so an idle site downloads
 * nothing. Requests never wait for a refresh: they get the last good copy, with
 * its own timestamp, and the new one shows up on the next poll.
 *
 *   clouds     NOAA GMGSI        hourly mosaic of the geostationary satellites
 *   weather    NOAA GFS          0.25° forecast fields for the current hour
 *   aurora     NOAA SWPC OVATION 5 min
 *   lightning  NOAA GOES GLM     20 s files, only while somebody is watching
 *   quakes     USGS              5 min
 *   events     GDACS + NASA EONET  cyclones, volcanoes, large icebergs
 *   fires      NASA FIRMS        VIIRS detections of the last 24 h
 *   meteors    Global Meteor Network  yesterday's shooting stars, measured by cameras
 *   fireballs  NASA JPL CNEOS    the big ones, seen by satellites
 *   satellites CelesTrak         every active satellite (their limit: 1 per 2 h)
 *   iss        NASA JSC          the station's official trajectory
 *   photos     NASA GIBS         time of the newest 1 km picture of three satellites
 *                                (the page loads the tiles from NASA by itself)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { FIELDS, NI, NJ } = require('./worker');

const DIR = path.join(__dirname, '..', '..', '..', '.cache', 'earth');
const ALBEDO = path.join(__dirname, '..', '..', '..', 'public', 'assets', 'textures', 'earth', 'day_4k.jpg');
const STATE = path.join(DIR, 'live.json');
const UA = { 'User-Agent': 'NEO-Radar/4 (+https://neoradar.space)' };
const MIN = 60e3, HOUR = 60 * MIN;

fs.mkdirSync(DIR, { recursive: true });
let state = {};
try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* first run */ }
const save = () => { try { fs.writeFileSync(STATE + '.tmp', JSON.stringify(state)); fs.renameSync(STATE + '.tmp', STATE); } catch (e) { console.warn('[earth] state not saved:', e.message); } };

async function get(url, ms) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms || 30000) });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url.split('?')[0]);
  return Buffer.from(await r.arrayBuffer());
}
const getJSON = async (url, ms) => JSON.parse((await get(url, ms)).toString());

function job(name, data) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'worker.js'), { workerData: Object.assign({ job: name, dir: DIR, now: Date.now() }, data) });
    w.once('message', (m) => { w.terminate(); m.ok ? resolve(m.result) : reject(new Error(m.error)); });
    w.once('error', reject);
    w.once('exit', (c) => reject(new Error('worker exited with code ' + c)));
  });
}

// Keep only the files the state still points to, plus those a page opened a
// moment ago may be about to ask for
function prune(prefix, keep) {
  for (const f of fs.readdirSync(DIR)) {
    if (!f.startsWith(prefix) || keep.includes(f)) continue;
    const p = path.join(DIR, f);
    try { if (Date.now() - fs.statSync(p).mtimeMs > 2 * HOUR) fs.unlinkSync(p); } catch { /* already gone */ }
  }
}

// CelesTrak refuses whoever downloads the same file twice in two hours, and a
// deploy that wipes .cache would do just that. So the raw file also lives in the
// system's temp folder, and stands in when they say no.
const SAT_COPY = path.join(os.tmpdir(), 'neo-radar-celestrak.csv');
async function celestrak() {
  let age = Infinity; try { age = Date.now() - fs.statSync(SAT_COPY).mtimeMs; } catch { /* none yet */ }
  if (age < 2 * HOUR) return fs.readFileSync(SAT_COPY, 'utf8');
  try {
    const t = (await get('https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=csv', 90000)).toString();
    if (!t.startsWith('OBJECT_NAME')) throw new Error('unexpected CelesTrak answer');
    try { fs.writeFileSync(SAT_COPY, t); } catch { /* read-only temp: fine */ }
    return t;
  } catch (e) { if (age < 72 * HOUR) return fs.readFileSync(SAT_COPY, 'utf8'); throw e; }
}

/* ── Feeds ───────────────────────────────────────────────────────────────── */

const FEEDS = {
  weather: {
    due: (s) => Math.round(Date.now() / HOUR) * HOUR !== s.t, retry: 10 * MIN,
    async run() {
      const r = await job('weather');
      prune('wx-', [r.bin, r.files.wx]); prune('wind-', [r.files.wind]); prune('ground-', [r.files.ground]);
      _wx = null; return r;
    },
  },
  clouds: {
    // The mosaic of hour H appears around H + 35 min
    due: (s) => Date.now() > (s.t || 0) + HOUR + 34 * MIN, retry: 5 * MIN,
    async run(s) {
      if (!state.weather || !fs.existsSync(path.join(DIR, state.weather.bin))) await refresh('weather');
      const r = await job('clouds', { have: s.t, wx: path.join(DIR, state.weather.bin), albedo: ALBEDO });
      if (r.same) return s;
      prune('clouds', Object.values(r.files)); return r;
    },
  },
  aurora: {
    due: (s) => Date.now() > (s.at || 0) + 5 * MIN, retry: 2 * MIN,
    async run() {
      const j = await getJSON('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json'), px = Buffer.alloc(360 * 181);
      let n = 0, so = 0;
      for (const [lon, lat, v] of j.coordinates) {         // rows from north, column 0 = 180° W
        px[(90 - lat) * 360 + (lon + 180) % 360] = Math.min(255, v * 2.55);
        const c = Math.cos(lat * Math.PI / 180); if (lat > 40) n += v * c; else if (lat < -40) so += v * c;
      }
      const t = Date.parse(j['Forecast Time']), name = `aurora-${t}.png`;
      await require('sharp')(px, { raw: { width: 360, height: 181, channels: 1 } }).png().toFile(path.join(DIR, name));
      prune('aurora-', [name]);
      return { t, observed: Date.parse(j['Observation Time']), file: name, north: Math.round(n), south: Math.round(so), peak: Math.max(...j.coordinates.map((c) => c[2])) };
    },
  },
  quakes: {
    due: (s) => Date.now() > (s.at || 0) + 5 * MIN, retry: 2 * MIN,
    async run() {
      const j = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
      return { t: j.metadata.generated, list: j.features.map((f) => ({ t: f.properties.time, mag: f.properties.mag, place: f.properties.place,
        lon: +f.geometry.coordinates[0].toFixed(3), lat: +f.geometry.coordinates[1].toFixed(3), km: Math.round(f.geometry.coordinates[2]) })) };
    },
  },
  events: {
    due: (s) => Date.now() > (s.at || 0) + HOUR, retry: 10 * MIN,
    async run() {
      const d = (t) => new Date(t).toISOString().slice(0, 10), now = Date.now(), storms = [], volcanoes = [], ice = [];
      const [g, e] = await Promise.allSettled([
        getJSON(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&fromDate=${d(now - 10 * 864e5)}&toDate=${d(now + 864e5)}&alertlevel=green;orange;red`),
        getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=60&category=volcanoes,seaLakeIce'),
      ]);
      if (g.status === 'rejected' && e.status === 'rejected') throw g.reason;
      if (g.status === 'fulfilled') for (const f of g.value.features || []) {
        const p = f.properties, last = Date.parse(p.todate + 'Z');
        if (String(p.iscurrent) !== 'true' || now - last > 48 * HOUR) continue;
        storms.push({ name: String(p.name || p.eventname).replace(/-\d+$/, ''), t: last, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], kmh: Math.round((p.severitydata || {}).severity || 0), alert: p.alertlevel });
      }
      if (e.status === 'fulfilled') for (const v of e.value.events || []) {
        const q = v.geometry[v.geometry.length - 1]; if (!q || q.type !== 'Point') continue;
        (v.categories[0].id === 'volcanoes' ? volcanoes : ice).push({ name: v.title.replace(/ Volcano/, '').trim(), t: Date.parse(q.date), lon: q.coordinates[0], lat: q.coordinates[1] });
      }
      return { t: now, storms, volcanoes, ice };
    },
  },
  fires: {
    due: (s) => Date.now() > (s.at || 0) + 3 * HOUR, retry: 20 * MIN,
    async run() {
      const csv = (await get('https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv', 90000)).toString().split('\n');
      const H = csv[0].split(','), a = H.indexOf('latitude'), o = H.indexOf('longitude'), f = H.indexOf('frp'), cells = new Map(); let n = 0;
      for (let i = 1; i < csv.length; i++) {               // clustered on 0.1°: one point per fire, not per pixel
        const c = csv[i].split(','); if (c.length < 5) continue; n++;
        const la = +c[a], lo = +c[o], p = +c[f] || 0, k = Math.round(la * 10) + ':' + Math.round(lo * 10), q = cells.get(k) || [0, 0, 0];
        q[0] += la * (p + 0.01); q[1] += lo * (p + 0.01); q[2] += p + 0.01; cells.set(k, q);
      }
      const top = [...cells.values()].sort((x, y) => y[2] - x[2]).slice(0, 6000).map((q) => [+(q[0] / q[2]).toFixed(2), +(q[1] / q[2]).toFixed(2), Math.round(q[2])]);
      const name = `fires-${Date.now()}.json`; fs.writeFileSync(path.join(DIR, name), JSON.stringify(top)); prune('fires-', [name]);
      return { t: Date.now(), detections: n, fires: cells.size, file: name };
    },
  },
  satellites: {
    due: (s) => Date.now() > (s.at || 0) + 6 * HOUR, retry: 2 * HOUR,     // CelesTrak blocks who asks more than once per 2 h
    async run() {
      const L = (await celestrak()).trim().split(/\r?\n/);
      const H = L[0].split(','), ix = (k) => H.indexOf(k);
      const C = { name: 'OBJECT_NAME', cospar: 'OBJECT_ID', epoch: 'EPOCH', n: 'MEAN_MOTION', e: 'ECCENTRICITY', i: 'INCLINATION', node: 'RA_OF_ASC_NODE', w: 'ARG_OF_PERICENTER', m: 'MEAN_ANOMALY', id: 'NORAD_CAT_ID', b: 'BSTAR', nd: 'MEAN_MOTION_DOT' };
      const out = {}, key = Object.keys(C); key.forEach((k) => { out[k] = []; if (ix(C[k]) < 0) throw new Error('unexpected CelesTrak columns'); });
      for (let r = 1; r < L.length; r++) {
        const c = L[r].split(','); if (c.length !== H.length) continue;
        for (const k of key) out[k].push(k === 'name' || k === 'cospar' ? c[ix(C[k])] : k === 'epoch' ? Date.parse(c[ix(C[k])] + 'Z') : +c[ix(C[k])]);
      }
      if (out.id.length < 3000) throw new Error('CelesTrak answered with too few satellites');
      const name = `sats-${Date.now()}.json`; fs.writeFileSync(path.join(DIR, name), JSON.stringify(out)); prune('sats-', [name]);
      return { t: Date.now(), count: out.id.length, file: name };
    },
  },
  iss: {
    due: (s) => Date.now() > (s.at || 0) + 6 * HOUR, retry: 30 * MIN,
    async run() {
      const txt = (await get('https://nasa-public-data.s3.amazonaws.com/iss-coords/current/ISS_OEM/ISS.OEM_J2K_EPH.txt')).toString();
      if (!/REF_FRAME\s*=\s*EME2000/.test(txt) || !/TIME_SYSTEM\s*=\s*UTC/.test(txt)) throw new Error('unexpected ISS ephemeris frame');
      const T = [], S = [];
      for (const l of txt.split('\n')) {
        const c = l.trim().split(/\s+/); if (c.length !== 7 || !/^\d{4}-/.test(c[0])) continue;
        const t = Date.parse(c[0] + 'Z'); if (T.length && t <= T[T.length - 1]) { T.pop(); S.length -= 6; }
        T.push(t); for (let k = 1; k < 7; k++) S.push(+(+c[k]).toFixed(k < 4 ? 5 : 8));
      }
      if (T.length < 100) throw new Error('ISS ephemeris too short');
      const name = `iss-${T[0]}.json`; fs.writeFileSync(path.join(DIR, name), JSON.stringify({ t: T, s: S })); prune('iss-', [name]);
      return { t: Date.parse((txt.match(/CREATION_DATE\s*=\s*(\S+)/) || [])[1] + 'Z') || T[0], from: T[0], to: T[T.length - 1], file: name };
    },
  },
};

// Shooting stars recorded by about 1,500 cameras, each with where it began and ended.
// The network needs hours to match the cameras, so the page replays them a whole
// number of days later, each at its own time of day
FEEDS.meteors = {
  due: (s) => Date.now() > (s.at || 0) + 4 * HOUR, retry: 30 * MIN,
  async run() {
    const L = (await get('https://globalmeteornetwork.org/data/traj_summary_data/daily/traj_summary_yesterday.txt', 90000)).toString().split(/\r?\n/);
    const H = L.find((l) => /LatBeg/.test(l)); if (!H) throw new Error('unexpected meteor columns'); const h = H.replace(/^#/, '').split(';').map((c) => c.trim()), ix = (k) => h.indexOf(k);
    const C = ['LatBeg', 'LonBeg', 'HtBeg', 'LatEnd', 'LonEnd', 'HtEnd', 'Duration', 'Peak'].map(ix); if (C.some((c) => c < 0)) throw new Error('unexpected meteor columns');
    const out = [], n = {};
    for (const l of L) {
      if (!l || l[0] === '#') continue; const c = l.split(';').map((x) => x.trim()); if (c.length < 40) continue; const t = Date.parse(c[2].replace(' ', 'T') + 'Z'), v = C.map((i) => +c[i]); if (!t || v.slice(0, 7).some((x) => !isFinite(x))) continue;
      const code = /^[A-Z]{3}$/.test(c[4]) ? c[4] : ''; n[code || 'none'] = (n[code || 'none'] || 0) + 1;
      out.push([t, +v[0].toFixed(3), +v[1].toFixed(3), +v[2].toFixed(1), +v[3].toFixed(3), +v[4].toFixed(3), +v[5].toFixed(1), +v[6].toFixed(2), isFinite(v[7]) ? +v[7].toFixed(1) : 3, code]);
    }
    if (out.length < 20) throw new Error('too few meteors'); out.sort((a, b) => a[0] - b[0]);
    const name = `meteors-${out[0][0]}.json`; fs.writeFileSync(path.join(DIR, name), JSON.stringify(out)); prune('meteors-', [name]);
    return { t: out[0][0], to: out[out.length - 1][0], count: out.length, codes: n, file: name };
  },
};
FEEDS.fireballs = {
  due: (s) => Date.now() > (s.at || 0) + 6 * HOUR, retry: 30 * MIN,
  async run() {
    const j = await getJSON('https://ssd-api.jpl.nasa.gov/fireball.api?limit=40&req-loc=true'), f = (k) => j.fields.indexOf(k);
    return { t: Date.now(), list: j.data.map((r) => ({ t: Date.parse(r[f('date')].replace(' ', 'T') + 'Z'), kt: +r[f('impact-e')], lat: r[f('lat')] * (r[f('lat-dir')] === 'S' ? -1 : 1), lon: r[f('lon')] * (r[f('lon-dir')] === 'W' ? -1 : 1), alt: r[f('alt')] ? +r[f('alt')] : null, v: r[f('vel')] ? +r[f('vel')] : null })) };
  },
};

FEEDS.photos = {
  due: (s) => Date.now() > (s.at || 0) + 6 * MIN, retry: 3 * MIN,
  async run() {
    // One tile in the middle of each satellite's own view: elsewhere NASA answers without a time
    const L = { east: ['GOES-East_ABI_GeoColor', '3/2/2'], west: ['GOES-West_ABI_GeoColor', '3/2/1'], himawari: ['Himawari_AHI_Band3_Red_Visible_1km', '3/2/8'] }, out = {};
    await Promise.all(Object.keys(L).map(async (k) => {
      const r = await fetch(`https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/${L[k][0]}/default/default/1km/${L[k][1]}.png`, { headers: UA, signal: AbortSignal.timeout(20000) }).catch(() => null);
      const t = r && r.ok && Date.parse(r.headers.get('layer-time-actual')); if (t) out[k] = t;
    }));
    if (!Object.keys(out).length) throw new Error('no picture times');
    return out;
  },
};

const busy = {}, tried = {};
function refresh(name) {
  if (busy[name]) return busy[name];
  tried[name] = Date.now();
  busy[name] = FEEDS[name].run(state[name] || {})
    .then((r) => { state[name] = Object.assign({}, r, { at: Date.now() }); save(); })
    .catch((e) => console.warn(`[earth] ${name}: ${e.message}`))
    .finally(() => { busy[name] = null; });
  return busy[name];
}
function touch(names) {
  for (const n of names) {
    const s = state[n] || {}, F = FEEDS[n];
    const lost = s.file && !fs.existsSync(path.join(DIR, s.file));        // the cache was wiped, but not its index
    if ((F.due(s) || lost) && Date.now() - (tried[n] || 0) > F.retry) refresh(n);
  }
}

/** Everything the page needs to know, and the refreshes it triggers */
function live() {
  touch(Object.keys(FEEDS));
  const out = { now: Date.now() };
  for (const n of Object.keys(FEEDS)) if (state[n]) { out[n] = Object.assign({}, state[n]); delete out[n].bin; }
  return out;
}

/* ── Weather at a point ──────────────────────────────────────────────────── */

let _wx = null;                                            // open file, read a few bytes at a time
function at(lat, lon) {
  const w = state.weather; if (!w || !w.bin) return null;
  if (!_wx || _wx.bin !== w.bin) { try { _wx = { bin: w.bin, fd: fs.openSync(path.join(DIR, w.bin), 'r') }; } catch { return null; } }
  const fy = (90 - lat) * 4, fx = ((lon % 360) + 360) % 360 * 4, y0 = Math.min(NJ - 1, Math.floor(fy)), x0 = Math.floor(fx) % NI, y1 = Math.min(NJ - 1, y0 + 1), x1 = (x0 + 1) % NI;
  const ty = fy - Math.floor(fy), tx = fx - Math.floor(fx), b = Buffer.alloc(2), out = { t: w.t, run: w.run };
  const cell = (k, y, x) => { fs.readSync(_wx.fd, b, 0, 2, (k * NJ * NI + y * NI + x) * 2); return b.readInt16LE(0); };
  FIELDS.forEach(([name, , scale, off], k) => {
    const q = [[y0, x0, (1 - ty) * (1 - tx)], [y0, x1, (1 - ty) * tx], [y1, x0, ty * (1 - tx)], [y1, x1, ty * tx]]; let s = 0, n = 0;
    for (const [y, x, a] of q) { const v = cell(k, y, x); if (v !== -32768) { s += (v * scale + off) * a; n += a; } }
    out[name] = n > 0 ? +(s / n).toFixed(3) : null;
  });
  return out;
}

/* ── Lightning ───────────────────────────────────────────────────────────── */

// Two lightning cameras in geostationary orbit cover the Americas and most of
// the Pacific and Atlantic. Each satellite answers for its own half, so a flash
// both of them see is counted once.
const GLM = [{ b: 'noaa-goes19', keep: (lo) => lo > -106 && lo < 30 }, { b: 'noaa-goes18', keep: (lo) => lo <= -106 || lo > 150 }];
const glm = { flashes: [], last: {}, asked: 0, busy: null, ok: 0 };
const J2000 = Date.UTC(2000, 0, 1, 12);

async function pullLightning() {
  const netcdf = require('./netcdf'), now = Date.now();
  await Promise.all(GLM.map(async (S) => {
    const hour = (t) => { const d = new Date(t), y = d.getUTCFullYear(), doy = Math.floor((t - Date.UTC(y, 0, 1)) / 864e5) + 1; return `GLM-L2-LCFA/${y}/${String(doy).padStart(3, '0')}/${String(d.getUTCHours()).padStart(2, '0')}/`; };
    let keys = [];
    for (const h of new Set([hour(now - 4 * MIN), hour(now)])) {
      const after = S.b in glm.last && glm.last[S.b].startsWith(h) ? '&start-after=' + encodeURIComponent(glm.last[S.b]) : '';
      const xml = (await get(`https://${S.b}.s3.amazonaws.com/?list-type=2&prefix=${h}${after}`, 15000)).toString();
      keys = keys.concat([...xml.matchAll(/<Key>([^<]+\.nc)<\/Key>/g)].map((m) => m[1]));
    }
    keys = keys.filter((k) => !glm.last[S.b] || k > glm.last[S.b]).slice(-9);      // three minutes at most
    for (const k of keys) {
      const nc = netcdf.open(await get(`https://${S.b}.s3.amazonaws.com/${k}`, 15000)), f = nc.file;
      const m = k.match(/_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})/), t0 = Date.UTC(+m[1], 0, +m[2], +m[3], +m[4], +m[5]);
      const la = f.get('flash_lat').value, lo = f.get('flash_lon').value, dt = netcdf.readSmall(nc, 'flash_time_offset_of_first_event', 0.00038148, -5), en = netcdf.readSmall(nc, 'flash_energy', 1, 0);
      for (let i = 0; i < la.length; i++) if (S.keep(lo[i])) glm.flashes.push([Math.round(t0 + dt[i] * 1000), +la[i].toFixed(2), +lo[i].toFixed(2), en[i]]);
      glm.last[S.b] = k;
    }
  }));
  glm.flashes = glm.flashes.filter((f) => f[0] > now - 6 * MIN).sort((a, b) => a[0] - b[0]);
  glm.ok = Date.now();
}

/** Flashes after a given instant. The first call has nothing yet; the page keeps polling */
function lightning(after) {
  const now = Date.now();
  if (!glm.busy && now - glm.asked > 15e3) { glm.asked = now; glm.busy = pullLightning().catch((e) => console.warn('[earth] lightning: ' + e.message)).finally(() => { glm.busy = null; }); }
  const list = glm.flashes.filter((f) => f[0] > after), first = glm.flashes.length ? glm.flashes[0][0] : 0, last = glm.flashes.length ? glm.flashes[glm.flashes.length - 1][0] : 0;
  return { now, ok: glm.ok, from: first, to: last, flashes: list };
}

/** Path of a cached file, or null. Names come from the state, never from the URL alone */
function file(name) {
  if (!/^[a-z0-9]+-[0-9]+\.(jpg|webp|png|json)$/.test(name)) return null;
  const p = path.join(DIR, name); return fs.existsSync(p) ? p : null;
}

module.exports = { live, at, lightning, file, refresh, DIR };
