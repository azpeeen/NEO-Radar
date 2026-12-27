'use strict';
/**
 * What the sky is doing now and what comes next.
 *
 *   computed   eclipses, phases, conjunctions, oppositions, seasons: from
 *              astronomy-engine, once a day, nothing to download
 *   showers    IMO Working List of Visual Meteor Showers (2027 Meteor Shower
 *              Calendar, table 5); the peak instant comes from the Sun's longitude
 *   asteroids  NASA JPL close approaches (CNEOS), every 6 hours; the exact path of
 *              one of them from JPL Horizons, on demand
 *
 * Times are ms UTC. An event has t0 <= t <= t1 (start, best moment, end) and a
 * weight w: 3 worth a headline, 2 worth looking up for, 1 for the list.
 */
const fs = require('fs');
const path = require('path');
const A = require('astronomy-engine');
const Moon = require('../physics/moon');

const DAY = 864e5, HOUR = 36e5, AU = 149597870.7, RE = 6378.137, FLAT = 0.99664719, D2R = Math.PI / 180;
const ms = (t) => Math.round(t.date.getTime()), at = (t) => A.MakeTime(new Date(t));

/* ── Eclipses of the Sun ─────────────────────────────────────────────────── */

/** The Moon's shadow at an instant: how far its axis passes from the Earth's centre (km), and where it touches the ground */
function shadow(t) {
  const T = at(t), E = A.Rotation_EQJ_EQD(T), g = A.SiderealTime(T) * 15 * D2R, spin = (v) => { const q = A.RotateVector(E, v), c = Math.cos(g), s = Math.sin(g); return [(q.x * c + q.y * s) * AU, (-q.x * s + q.y * c) * AU, q.z * AU]; };
  const m = spin(A.GeoVector(A.Body.Moon, T, true)), s = spin(A.GeoVector(A.Body.Sun, T, true)), d = Moon.unit([m[0] - s[0], m[1] - s[1], m[2] - s[2]]), L = Math.hypot(m[0] - s[0], m[1] - s[1], m[2] - s[2]);
  const b = Moon.dot(m, d), miss = Math.sqrt(Math.max(0, Moon.dot(m, m) - b * b)), pen = 1737.4 + -b * Math.tan(Math.asin((695700 + 1737.4) / L));
  const M = [m[0], m[1], m[2] / FLAT], D = [d[0], d[1], d[2] / FLAT], a = Moon.dot(D, D), B = Moon.dot(M, D), q = B * B - a * (Moon.dot(M, M) - RE * RE); let hit = null;
  if (q > 0) { const k = (-B - Math.sqrt(q)) / a, p = [m[0] + d[0] * k, m[1] + d[1] * k, m[2] + d[2] * k]; hit = { lat: Math.atan2(p[2] / (FLAT * FLAT), Math.hypot(p[0], p[1])) / D2R, lon: Math.atan2(p[1], p[0]) / D2R, umbra: 1737.4 - (k * 1) * Math.tan(Math.asin((695700 - 1737.4) / L)) }; }
  return { miss, pen, hit };
}
function edge(t, dir, f) { let a = t, b = t + dir * 5 * HOUR; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (f(m)) a = m; else b = m; } return Math.round(a); }

function solar(from, to) {
  const out = []; let e = A.SearchGlobalSolarEclipse(at(from - DAY)), seen = false;
  for (let i = 0; i < 12; i++) {
    const t = ms(e.peak), total = e.kind === 'total'; if (t > to && (seen || !total)) { if (seen) break; e = A.NextGlobalSolarEclipse(e.peak); continue; }
    const touch = (x) => { const s = shadow(x); return s.miss < RE + s.pen; }, t0 = edge(t, -1, touch), t1 = edge(t, 1, touch), o = { id: 'sun-' + new Date(t).toISOString().slice(0, 10), k: 'solar', type: e.kind, t0, t, t1, w: 3 };
    if (e.kind === 'partial') { o.w = 2; o.title = 'Partial solar eclipse'; o.sub = 'The Moon covers part of the Sun'; } else {
      const line = []; for (let x = Math.ceil(t0 / 12e4) * 12e4; x <= t1; x += 12e4) { const h = shadow(x).hit; if (h) line.push([x, +h.lat.toFixed(3), +h.lon.toFixed(3)]); }
      Object.assign(o, { title: (total ? 'Total' : 'Annular') + ' solar eclipse', sub: total ? 'Day turns to night along a narrow path' : 'A ring of Sun around the Moon, along a narrow path', lat: +e.latitude.toFixed(2), lon: +e.longitude.toFixed(2), line });
    }
    if (total) seen = true; if (t1 >= from) out.push(o); e = A.NextGlobalSolarEclipse(e.peak);
  }
  return out;
}

/* ── Eclipses of the Moon, phases, planets, seasons ──────────────────────── */

function lunar(from, to) {
  const out = []; let e = A.SearchLunarEclipse(at(from - DAY)), seen = false;
  for (let i = 0; i < 14; i++) {
    const t = ms(e.peak), total = e.kind === 'total', M = 6e4; if (t <= to || (total && !seen)) {
      const o = { id: 'moon-' + new Date(t).toISOString().slice(0, 10), k: 'lunar', type: e.kind, t0: t - e.sd_penum * M, t, t1: t + e.sd_penum * M, w: total ? 3 : e.kind === 'partial' ? 2 : 1, umbra: e.sd_partial ? [t - e.sd_partial * M, t + e.sd_partial * M] : null, total: total ? [t - e.sd_total * M, t + e.sd_total * M] : null, share: e.obscuration };
      o.title = { total: 'Total', partial: 'Partial', penumbral: 'Penumbral' }[e.kind] + ' lunar eclipse';
      o.sub = total ? `The Moon turns red for ${Math.round(2 * e.sd_total)} minutes` : e.kind === 'partial' ? `${Math.max(1, Math.round(e.obscuration * 100))}% of the Moon enters the shadow` : 'A faint shade over the full Moon';
      if (o.t1 >= from) out.push(o); if (total) seen = true;
    } else if (seen) break;
    e = A.NextLunarEclipse(e.peak);
  }
  return out;
}
function phases(from, to) {
  const out = []; let q = A.SearchMoonQuarter(at(from - DAY));
  for (;;) {
    const t = ms(q.time); if (t > to) break; const km = A.GeoMoon(q.time).Length() * AU, big = q.quarter === 2 && km < 361000;
    if (t + 12 * HOUR >= from) out.push({ id: 'phase-' + t, k: 'phase', q: q.quarter, t0: t, t, t1: t, w: big ? 2 : q.quarter % 2 ? 0 : 1, km: Math.round(km), title: big ? 'Supermoon' : ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'][q.quarter], sub: big ? `Full Moon only ${Math.round(km / 1000)},000 km away` : `${Math.round(km / 1000)},000 km away` });
    q = A.NextMoonQuarter(q);
  }
  return out;
}
function planets(from, to) {
  const P = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'], out = [], pos = (t) => { const T = at(t); return P.concat('Sun').map((b) => { const v = A.GeoVector(A.Body[b], T, true), L = v.Length(); return [v.x / L, v.y / L, v.z / L]; }); }, sep = (a, b) => Math.atan2(Math.hypot(...Moon.cross(a, b)), Moon.dot(a, b)) / D2R;
  const S = []; for (let t = from - DAY; t <= to + DAY; t += DAY / 2) S.push([t, pos(t)]);
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) for (let n = 1; n < S.length - 1; n++) {
    const d = [-1, 0, 1].map((k) => sep(S[n + k][1][i], S[n + k][1][j])); if (!(d[1] <= d[0] && d[1] < d[2] && d[1] < 1.6)) continue;
    let a = S[n - 1][0], b = S[n + 1][0]; const f = (t) => { const q = pos(t); return sep(q[i], q[j]); }; for (let k = 0; k < 40; k++) { const u = a + (b - a) / 3, v = b - (b - a) / 3; if (f(u) < f(v)) b = v; else a = u; }
    const t = Math.round((a + b) / 2), q = pos(t), s = sep(q[i], q[j]), sun = Math.min(sep(q[i], q[5]), sep(q[j], q[5])); if (sun < 11 || t < from - DAY || t > to) continue;
    out.push({ id: `conj-${P[i]}-${P[j]}-${new Date(t).toISOString().slice(0, 10)}`, k: 'conj', a: P[i], b: P[j], t0: t - DAY, t, t1: t + DAY, w: s < 1 ? 2 : 1, deg: +s.toFixed(2), sun: Math.round(sun), title: `${P[i]} meets ${P[j]}`, sub: `${s < 1 ? Math.round(s * 60) + ' arcminutes' : s.toFixed(1) + '°'} apart, ${s < 0.5 ? 'closer than the width of the Moon' : 'in the same view of binoculars'}` });
  }
  for (const b of ['Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']) { const t = ms(A.SearchRelativeLongitude(A.Body[b], 0, at(from))); if (t <= to) { const T = at(t), au = A.GeoVector(A.Body[b], T, true).Length(); out.push({ id: 'opp-' + b + '-' + t, k: 'opp', a: b, t0: t - DAY, t, t1: t + DAY, w: /Mars|Jup|Sat/.test(b) ? 2 : 1, title: b + ' at its brightest', sub: `Opposite the Sun, ${au.toFixed(2)} AU from Earth, up all night` }); } }
  for (const b of ['Mercury', 'Venus']) { const e = A.SearchMaxElongation(A.Body[b], at(from)), t = ms(e.time); if (t <= to) out.push({ id: 'elong-' + b + '-' + t, k: 'elong', a: b, t0: t - DAY, t, t1: t + DAY, w: 1, title: `${b} at its farthest from the Sun`, sub: `${e.elongation.toFixed(0)}° away, in the ${e.visibility} sky` }); }
  return out;
}
function seasons(from, to) {
  const out = []; for (let y = new Date(from).getUTCFullYear(); y <= new Date(to).getUTCFullYear(); y++) {
    const s = A.Seasons(y); [[s.mar_equinox, 'March equinox', 'Day and night last the same everywhere'], [s.jun_solstice, 'June solstice', 'Longest day in the north, longest night in the south'], [s.sep_equinox, 'September equinox', 'Day and night last the same everywhere'], [s.dec_solstice, 'December solstice', 'Longest day in the south, longest night in the north']].forEach(([T, title, sub]) => { const t = ms(T); if (t >= from && t <= to) out.push({ id: 'season-' + t, k: 'season', t0: t, t, t1: t, w: 1, title, sub }); });
  }
  let q = A.SearchPlanetApsis(A.Body.Earth, at(from)); for (; ms(q.time) <= to; q = A.NextPlanetApsis(A.Body.Earth, q)) out.push({ id: 'apsis-' + ms(q.time), k: 'apsis', t0: ms(q.time), t: ms(q.time), t1: ms(q.time), w: 1, title: q.kind ? 'Earth farthest from the Sun' : 'Earth closest to the Sun', sub: `${(q.dist_km / 1e6).toFixed(2)} million km` });
  return out;
}

/* ── Meteor showers ──────────────────────────────────────────────────────── */

// code, name, active from, to (month-day), peak solar longitude J2000, radiant RA and Dec, km/s, meteors per hour (ZHR), parent
const SHOWERS = [
  ['QUA', 'Quadrantids', '12-28', '01-12', 283.15, 230, 49, 41, 80, 'asteroid 2003 EH1'], ['LYR', 'Lyrids', '04-14', '04-30', 32.32, 271, 34, 49, 18, 'comet Thatcher'],
  ['ETA', 'Eta Aquariids', '04-19', '05-28', 45.5, 338, -1, 66, 50, 'comet Halley'], ['CAP', 'Alpha Capricornids', '07-03', '08-15', 128, 307, -10, 23, 5, 'comet 169P/NEAT'],
  ['SDA', 'Southern Delta Aquariids', '07-12', '08-23', 128, 340, -16, 41, 25, 'comet 96P/Machholz'], ['PER', 'Perseids', '07-17', '08-24', 140.0, 48, 58, 59, 110, 'comet Swift-Tuttle'],
  ['DRA', 'Draconids', '10-06', '10-10', 195.4, 263, 56, 20, 5, 'comet Giacobini-Zinner'], ['ORI', 'Orionids', '10-02', '11-07', 208, 95, 16, 66, 20, 'comet Halley'],
  ['STA', 'Southern Taurids', '09-20', '11-20', 223, 52, 15, 27, 7, 'comet Encke'], ['NTA', 'Northern Taurids', '10-20', '12-10', 230, 58, 22, 29, 5, 'comet Encke'],
  ['LEO', 'Leonids', '11-06', '11-30', 235.27, 152, 22, 71, 15, 'comet Tempel-Tuttle'], ['GEM', 'Geminids', '12-04', '12-20', 262.2, 112, 33, 35, 150, 'asteroid Phaethon'],
  ['URS', 'Ursids', '12-17', '12-26', 270.7, 217, 76, 33, 10, 'comet Tuttle'],
];
/** Instant of a solar longitude of J2000 near a date */
function atLongitude(deg, near) { const y = (near - Date.UTC(2000, 0, 1, 12)) / (365.25 * DAY); return ms(A.SearchSunLongitude(((deg + 0.013969 * y) % 360 + 360) % 360, at(near - 25 * DAY), 60)); }
function showers(from, to) {
  const out = [];
  for (const [code, name, a, b, lam, ra, dec, v, zhr, parent] of SHOWERS) for (let y = new Date(from).getUTCFullYear() - 1; y <= new Date(to).getUTCFullYear(); y++) {
    const t0 = Date.parse(`${y}-${a}T00:00:00Z`), t1 = Date.parse(`${b < a ? y + 1 : y}-${b}T23:59:00Z`); if (t1 < from || t0 > to) continue;
    const t = atLongitude(lam, (t0 + t1) / 2), ill = A.Illumination(A.Body.Moon, at(t)).phase_fraction;
    out.push({ id: `${code}-${y}`, k: 'shower', code, t0, t, t1, w: zhr >= 80 ? 3 : zhr >= 18 ? 2 : 1, ra, dec, v, zhr, parent, moon: Math.round(ill * 100), title: name, sub: `Up to ${zhr} meteors an hour, dust of ${parent}` });
  }
  return out;
}

/* ── Asteroids passing by ────────────────────────────────────────────────── */

const CACHE = path.join(__dirname, '..', '..', '.cache', 'events.json');
let store = { at: 0, list: [] }; try { store = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { /* first run */ }
let busy = null, tried = 0;
const get = async (url) => { const r = await fetch(url, { headers: { 'User-Agent': 'NEO-Radar/4 (+https://neoradar.space)' }, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r; };
async function pullApproaches() {
  const d = (t) => new Date(t).toISOString().slice(0, 10), now = Date.now(), J = await (await get(`https://ssd-api.jpl.nasa.gov/cad.api?date-min=${d(now - 2 * DAY)}&date-max=${d(now + 60 * DAY)}&dist-max=0.05&sort=date&fullname=true&diameter=true`)).json(), f = (k) => J.fields.indexOf(k);
  store = { at: now, list: (J.data || []).map((r) => {
    const h = +r[f('h')], t = Math.round((+r[f('jd')] - 2440587.5) * DAY - 69184), km = +r[f('dist')] * AU, known = r[f('diameter')] ? r[f('diameter')] * 1000 : null, size = (p) => 1329000 / Math.sqrt(p) * Math.pow(10, -h / 5);
    return { des: r[f('des')], name: String(r[f('fullname')]).trim().replace(/^\(|\)$/g, ''), t, km: Math.round(km), v: +(+r[f('v_rel')]).toFixed(1), h, m: known ? [known, known] : [size(0.25), size(0.05)] };
  }) }; try { fs.mkdirSync(path.dirname(CACHE), { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify(store)); } catch { /* read-only disk: memory is enough */ }
}
function refresh() { if (busy || Date.now() - store.at < 6 * HOUR || Date.now() - tried < 5 * 6e4) return busy; tried = Date.now(); busy = pullApproaches().catch((e) => console.warn('[events] close approaches: ' + e.message)).finally(() => { busy = null; }); return busy; }
const near = (x) => (x < 10 ? x.toPrecision(1) : x < 100 ? Math.round(x / 5) * 5 : Math.round(x / 10) * 10);
function asteroids(from) {
  return store.list.filter((a) => a.t > from - 12 * HOUR).map((a) => {
    const ld = a.km / 384400, big = Math.sqrt(a.m[0] * a.m[1]), w = ld < 1 || (big > 120 && ld < 12) ? 2 : ld < 4 || big > 100 ? 1 : 0;
    return { id: 'ast-' + a.des, k: 'ast', des: a.des, t0: a.t - 6 * HOUR, t: a.t, t1: a.t + 6 * HOUR, w, km: a.km, v: a.v, size: a.m.map(Math.round), title: 'Asteroid ' + a.name, sub: `${ld < 10 ? ld.toFixed(1) : Math.round(ld)} times the Moon's distance, about ${near(big)} m wide` };
  });
}

/** Geocentric path of an asteroid of the list, from JPL Horizons: { t: [ms], p: [km, ecliptic J2000] } */
const paths = new Map();
async function track(des) {
  const a = store.list.find((x) => x.des === des); if (!a) return null; if (paths.has(des)) return paths.get(des);
  const T = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' '), q = (s) => encodeURIComponent(`'${s}'`);
  const txt = await (await get(`https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND=${q('DES=' + des + (/^\d*[CPD]\/?/.test(des) ? ';CAP;' : ';'))}&EPHEM_TYPE=VECTORS&CENTER=${q('500@399')}&START_TIME=${q(T(a.t - 3 * DAY))}&STOP_TIME=${q(T(a.t + 3 * DAY))}&STEP_SIZE=${q('20m')}&REF_PLANE=ECLIPTIC&OUT_UNITS=${q('KM-S')}&VEC_TABLE=1&OBJ_DATA=NO&CSV_FORMAT=YES`)).text();
  const b = txt.split('$$SOE')[1]; if (!b) throw new Error('no path'); const out = { des, t: [], p: [] };
  for (const l of b.split('$$EOE')[0].trim().split('\n')) { const c = l.split(','); if (c.length < 5) continue; out.t.push(Math.round((+c[0] - 2440587.5) * DAY - 69184)); for (let i = 2; i < 5; i++) out.p.push(Math.round(+c[i])); }
  if (paths.size > 60) paths.delete(paths.keys().next().value); paths.set(des, out); return out;
}

/* ── The list ────────────────────────────────────────────────────────────── */

let memo = null;
function computed(now) {
  const day = Math.floor(now / DAY); if (memo && memo.day === day) return memo.list; const from = day * DAY, to = from + 400 * DAY;
  memo = { day, list: [].concat(solar(from, to), lunar(from, to), phases(from, to), planets(from, to), seasons(from, to), showers(from, to)) }; return memo.list;
}
function list(now = Date.now()) {
  refresh(); return { now, asteroidsAt: store.at, list: computed(now).concat(asteroids(now)).filter((e) => e.t1 > now - 12 * HOUR).sort((a, b) => a.t - b.t) };
}

module.exports = { list, track, refresh, computed, shadow, solar, lunar, showers, atLongitude, SHOWERS };
