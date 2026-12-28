// ─── Solar wind and heliosphere on the page ─────────────────────────────────
// Classic script loaded before the page's own (page globals only at call time).
// The wind measured at the Earth since 1963 and the maps of the Sun's field come
// from public/assets/helio, the last weeks from /api/solarwind/recent; the physics
// is src/physics/heliosphere.js, the picture src/renderer/heliosphere.js.

var _he = {
  wind: false, edge: false, sheet: true, view: null, load: 0, bins: null, base: 0, field: null, cr0: 1642, recent: {}, tried: 0,
  worker: null, table: null, tableAsk: null, curves: null, curvesAsk: null, a: { wind: 0, edge: 0, sheet: 0, probes: 0 },
  probes: null, frame: null, dots: null, glide: null, flowT: 0, rate: 0, wide: false, close: 0, pop: {}, pov: false, aim: null, aimAt: null, lens: 1, lensNow: 1, back: null, chart: '', hud: 0, sel: null, fail: false,
};
var HE_PHONE = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600;
var HE_NT = HE_PHONE ? 1296 : 1728, HE_NR = HE_PHONE ? 240 : 360;                 // 6 and 8 turns of the Sun, 0.05 to 165 AU
// r: half the width that has to fit the picture, metres. rpm: how fast it turns about its antenna (last known; the Voyagers do not spin)
var HE_AU_M = 149597870700, HE_PROBES = [
  { id: 'v1', name: 'Voyager 1', color: '#FFFFFF', shock: Date.UTC(2004, 11, 16), out: Date.UTC(2012, 7, 25), model: 'voyager', r: 4.3, dish: 3.7 },
  { id: 'v2', name: 'Voyager 2', color: '#FFFFFF', shock: Date.UTC(2007, 7, 30), out: Date.UTC(2018, 10, 5), model: 'voyager', r: 4.3, dish: 3.7 },
  { id: 'p10', name: 'Pioneer 10', color: '#C6CEDC', model: 'pioneer10', r: 2.7, dish: 2.7, rpm: 4.3, silent: [Date.UTC(2003, 0, 23), 'January 2003'] },
  { id: 'p11', name: 'Pioneer 11', color: '#C6CEDC', model: 'pioneer10', r: 2.7, dish: 2.7, rpm: 7.1, silent: [Date.UTC(1995, 10, 24), 'November 1995'] },
  { id: 'nh', name: 'New Horizons', color: '#DDE7FF', model: 'newhorizons', r: 1.9, dish: 2.1, rpm: 5 },
];
function _heJd(t) { return _SIM_EPOCH_JD + t; }
function _heMsOf(jd) { return (jd - 2440587.5) * 864e5; }

/* ── Data ────────────────────────────────────────────────────────────────── */

function _heDecode(v, n) { return [v === 255 ? NaN : 200 + 4 * v, n === 255 ? NaN : Math.pow(10, n / 80) / 10]; }
function _heLoad() {
  if (_he.load) return; _he.load = 1;
  var buf = function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u); return r.arrayBuffer(); }); };
  Promise.all([buf(HELIO.wind), buf(HELIO.field), fetch(HELIO.probes).then(function (r) { return r.json(); })]).then(function (R) {
    var w = new Uint8Array(R[0]), m = w.length / 2; _he.raw = w; _he.base = m; _he.field = new Int16Array(R[1]); _he.nodes = R[2];
    _he.worker = new Worker(HELIO.worker); _he.worker.onmessage = _heGot; _he.worker.postMessage({ type: 'init', sun: HELIO.sun, phys: HELIO.phys });
    _heBins([], []); _heBuildFrame(); _he.load = 2; _heRecent();
  }).catch(function (e) { _he.load = 0; _he.fail = true; console.warn('[helio]', e.message); _heHud(true); });
}
function _heBins(v, n) {
  var N = _he.base + v.length, V = new Float32Array(N), D = new Float32Array(N), i, q;
  for (i = 0; i < _he.base; i++) { q = _heDecode(_he.raw[2 * i], _he.raw[2 * i + 1]); V[i] = q[0]; D[i] = q[1]; }
  for (i = 0; i < v.length; i++) { q = _heDecode(v[i], n[i]); V[_he.base + i] = q[0]; D[_he.base + i] = q[1]; }
  var H = HelioPhysics; _he.bins = { j0: 2438360.5, v: V, n: D, bv: H.bridge(V, 20), bn: H.bridge(D, 20) }; _he.worker.postMessage({ type: 'bins', j0: 2438360.5, v: _he.bins.bv, n: _he.bins.bn }); _he.tableAsk = null; _he.stale = true; _he.chart = '';
}
// The weeks the file does not have yet, again every 10 minutes while someone is looking
function _heRecent() {
  if (_he.load < 2 || Date.now() - _he.tried < 10 * 60000) return; _he.tried = Date.now();
  fetch('/api/solarwind/recent').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !Array.isArray(j.v)) return; var skip = _he.base - j.base; if (skip < 0) return;
    _he.recent = j.field || {}; _heBins(j.v.slice(skip), j.n.slice(skip)); _he.curvesAsk = null; if (!j.v.length) _he.tried = Date.now() - 9.5 * 60000;
  }).catch(function () {});
}
function _heGot(e) {
  var m = e.data; if (m.type === 'error') { console.warn('[helio]', m.message); return; }
  if (m.type === 'table') _he.table = { id: m.id, p0: m.p0, nt: m.nt, nr: m.nr, per: HelioPhysics.NT, rmax: HelioPhysics.RMAX, data: m.data }; else if (m.type === 'sheet') _he.curves = m;
}
/** The Sun's field for a rotation: Stanford and GONG on file, GONG for the last ones. The nearest one stands in for up to three rotations */
function _heField(cr) {
  for (var k = 0; k < 7; k++) { var c = cr + [0, -1, 1, -2, 2, -3, 3][k], r = _he.recent[c], i = (c - _he.cr0) * 110; if (r) return { cr: c, c: r }; if (i >= 0 && i + 110 <= _he.field.length) return { cr: c, c: Array.prototype.slice.call(_he.field, i, i + 110) }; }
  return null;
}
/** Speed and density at the Earth. kind: live, record (measured that hour), between
 *  (short gap), repeat (an earlier turn of the Sun, turns back), gap, before, future */
function _heAtEarth(jd) {
  var live = !state.playing && _mag.live && Date.now() - _mag.live.time < 30 * 60000 ? _mag.live : null; if (live) return { v: live.v, n: live.n, kind: 'live', craft: live.craft };
  var B = _he.bins, now = Date.now() / 864e5 + 2440587.5, x, i, back, d; if (!B) return null; if (jd < B.j0) return { v: null, n: null, kind: 'before' };
  for (back = 0; back < 4; back++) {
    i = Math.floor((jd - back * HelioPhysics.SYN - B.j0) * 8); if (i < 0) break;
    if (!back) for (d = 0; d < 3; d++) if (B.v[i - d] > 0) return { v: B.v[i - d], n: B.n[i - d] > 0 ? B.n[i - d] : null, kind: 'record' };
    if (B.bv[i] > 0) return { v: B.bv[i], n: B.bn[i] > 0 ? B.bn[i] : null, kind: back ? 'repeat' : 'between', back: back };
  }
  return { v: null, n: null, kind: jd > now ? 'future' : 'gap' };
}

/* ── What the renderer gets ──────────────────────────────────────────────── */

function _heBuildFrame() {
  var H = HelioPhysics, S = H.surface('shock', 96, 48), P = H.surface('pause', 96, 90), F = H.flowLines(), col = new Float32Array(F.outside.length * 3), n = HE_PHONE ? 2200 : 5200, i;
  for (i = 0; i < F.outside.length; i++) col.set(F.outside[i] ? [0.86, 0.50, 0.62] : [0.36, 0.60, 0.98], 3 * i);
  S.c = H.TS.c; S.R = H.TS.R; _he.dots = { n: n, r: new Float32Array(n), lon: new Float32Array(n), z: new Float32Array(n), b: new Float32Array(n), R: 0 };
  for (i = 0; i < n; i++) { _he.dots.lon[i] = Math.random() * 6.2832; _he.dots.r[i] = -1; _he.dots.z[i] = (Math.random() + Math.random() - 1) * 0.10; _he.dots.b[i] = 0.35 + 0.65 * Math.pow(Math.random(), 2); }
  _he.probes = HE_PROBES.map(function (p) {
    var N = _he.nodes[p.id], a = N[0], b = N[N.length - 7], path = [], at = [], jd = a; while (jd < b) { var q = H.probe(N, jd); path.push(q.p[0], q.p[1], q.p[2]); at.push(jd); jd += jd - a < 4500 ? 15 : 240; }
    return { id: p.id, name: p.name, color: p.color, info: p, nodes: N, path: path, at: at, n: 0, a: 1, now: null };
  });
  _he.frame = { shock: S, pause: P, flow: { pos: F.pos, f: F.f, col: col }, dots: { pos: new Float32Array(n * 3), col: new Float32Array(n * 3), a: 1, size: 2 }, probes: _he.probes, lines: 1, structure: 1, flowA: 1 };
}
function _heCell(ph, r) {
  var T = _he.table, x = Math.max(0, Math.min(T.nt - 1, Math.round((ph - T.p0) * T.per))), y = Math.max(0, Math.min(T.nr - 1, Math.round(HelioPhysics.rowOf(r, T.nr)))); return 4 * (y * T.nt + x);
}
// Grains: each one rides the wind along its own radius, at the speed the table has there
function _heDots(jd, days, view) {
  var D = _he.dots, F = _he.frame.dots, H = HelioPhysics, T = _he.table, e = H.earth(jd), p = H.phase(jd), R = Math.min(150, view * 2.1), seed = !(D.R > R * 0.66 && D.R < R * 1.5), i; if (seed) D.R = R;
  for (i = 0; i < D.n; i++) {
    var r = D.r[i]; if (r < 0 || (seed && Math.random() < 0.8) || r > R * 1.02) { r = r < 0 || seed ? 0.02 + Math.random() * R : 0.02 + Math.random() * 0.02 * R; if (!seed || D.r[i] < 0) D.lon[i] = Math.random() * 6.2832; }
    var lon = D.lon[i], th = p - (lon - e.lon) / 6.283185307, c = p + (r - 1) / 90.708, o = _heCell(th - Math.round(th - c), r), v = T.data[o] || 430, q = T.data[o + 1] || 6;
    r += v * H.AUD * days; var cz = Math.cos(D.z[i]), x = r * cz * Math.cos(lon), y = r * cz * Math.sin(lon), z = r * Math.sin(D.z[i]); D.r[i] = r;
    var u = [Math.cos(lon), Math.sin(lon), 0], edge = r > 60 ? H.shockR(u) : 1e9; if (r > edge) { D.r[i] = R * 2; r = 1e9; }
    F.pos[3 * i] = x; F.pos[3 * i + 1] = y; F.pos[3 * i + 2] = z;
    var s = Math.max(0, Math.min(1, (v - 290) / 430)), k = r > 1e8 ? 0 : D.b[i] * Math.min(1, r / (R * 0.04)) * Math.min(1, Math.max(0, (R - r) / (R * 0.25))) * Math.min(1.5, Math.sqrt(q / 6));
    F.col[3 * i] = (0.34 + 0.60 * s) * k; F.col[3 * i + 1] = (0.55 + 0.42 * s) * k; F.col[3 * i + 2] = k;
  }
}
function _heTick(dt, t) {
  _heLens(dt); var any = _he.wind || _he.edge || !!_he.sel, A = _he.a, ease = function (k, to, s) { A[k] += (to - A[k]) * (1 - Math.exp(-dt * (s || 3.5))); if (Math.abs(A[k] - to) < 0.002) A[k] = to; };
  if (any && !_he.load && !_he.fail) _heLoad();
  if (_he.glide) _heGlide(dt);
  if (_he.load < 2) { _frame.helio = null; _heHud(); return; }
  if ((_he.wind || _he.edge) && !state.playing) { _heRecent(); _magFetchLive(); }
  var hide = _pilot.active || _renderer._clean(_frame) || !!_ev.cur, H = HelioPhysics, jd = _heJd(t), p = H.phase(jd), T = _he.table;
  ease('wind', _he.wind && T && !hide ? 1 : 0); ease('edge', _he.edge && !hide ? 1 : 0); ease('sheet', _he.sheet && _he.wind && _he.curves && _he.curves.n && !hide ? 1 : 0);
  if (!any && !A.wind && !A.edge) { _frame.helio = null; _heHud(); return; }
  // A table covers a few turns of the Sun; ask for the next before leaving it
  var need = p - 0.75, turns = HE_NT / H.NT; if (_he.wind && (_he.stale || !T || need < T.p0 || p + 2.45 > T.p0 + turns)) {
    var fwd = state.playing && state.daysPerSec * state.speed > 1e-6 ? 0.3 : (turns - 3.3) / 2, p0 = need - (need < (T ? T.p0 : 0) && T && T.p0 - need < 2 ? turns - 3.4 : fwd), ask = Math.round(p0 * 2) / 2 - (turns > 6 ? 0.2 : 0.1);
    if (_he.tableAsk == null || (_he.table && _he.table.id === _he.tableAsk)) { if (ask + 0 > need) ask = need - 0.1; _he.tableId = (_he.tableId || 0) + 1; _he.tableAsk = _he.tableId; _he.stale = false; _he.worker.postMessage({ type: 'table', id: _he.tableId, p0: Math.floor(ask * H.NT) / H.NT, nt: HE_NT, nr: HE_NR }); }
  }
  var cr = Math.floor(p + 0.0), key = cr + (_he.recent[cr] ? 'r' : ''); if (_he.wind && _he.curvesAsk !== key) { _he.curvesAsk = key; var fd = _heField(cr); _he.fieldCr = fd && fd.cr; if (fd) _he.worker.postMessage({ type: 'sheet', id: key, c: fd.c, nr: HE_PHONE ? 90 : 170 }); else _he.curves = { id: key, n: 0 }; }
  // How fast the grains go: the clock's own pace when it runs, otherwise one screen in about 14 seconds
  var F = _he.frame, view = Math.max(_he.sel ? 46 : 0.2, state.cam.dist), pace = Math.min(150, view * 1.1) / 0.248 / 14, sim = state.playing ? state.daysPerSec * state.speed : null;
  var rate = sim == null || Math.abs(sim * 86400 - 1) < 0.5 ? pace : sim < 1e-6 ? 0 : Math.max(pace * 0.25, Math.min(pace * 3, sim)); _he.rate = rate; _he.flowT += rate / 365.25 * 3 * dt / 34;
  if (T && A.wind > 0) _heDots(jd, rate * dt, view);
  F.view = view; F.clean = !!_he.view && !state.focusTarget; F.pov = _he.pov; F.wind = A.wind; F.edge = A.edge; F.sheet = A.sheet * Math.max(0, Math.min(1, (70 - view) / 40)); F.table = T; F.curves = _he.curves;
  var near = Math.max(0, Math.min(1, (view - 0.06) / 0.5)); F.near = near * near * (3 - 2 * near); F.phase = p; F.earthLon = H.earth(jd).lon; F.frame = SunPhysics.frame(jd);
  F.structure = sim ? 1 - Math.max(0, Math.min(1, (Math.log10(sim) - 1.2) / 0.7)) : 1; F.lines = F.structure; F.sheetR = Math.max(3, Math.min(13, view * 1.7)); F.lag = 2 * Math.PI / (H.SID * 420 * H.AUD); F.flowT = _he.flowT; F.flowA = 1;
  F.dots.a = 0.9 * Math.max(0.35, Math.min(1, (420 - view) / 260)); F.dots.size = HE_PHONE ? 1.7 : 2.0;
  _he.probes.forEach(function (q) { q.now = H.probe(q.nodes, jd); var i = q.at.length; if (jd < q.at[q.at.length - 1]) { var a = 0, b = q.at.length - 1; if (jd < q.at[0]) i = 0; else { while (b - a > 1) { var m = (a + b) >> 1; if (q.at[m] <= jd) a = m; else b = m; } i = a + 1; } } q.n = i; q.a = q.now ? 1 : 0; });
  _heCraft(dt, t); if (_he.pale && _he.pov && !_tm.glide) { _he.pale = false; hePov('earth'); } if (_he.want) { var go = _he.want; _he.want = null; _heGo(_heShot(go, t, _he.wide)); }
  _frame.helio = F; _heHud();
}

/* ── The probes themselves ───────────────────────────────────────────────── */

function _heUnit(v) { var n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; }
function _heSel() { return _he.sel && _he.probes ? _he.probes.find(function (q) { return q.id === _he.sel; }) : null; }
// Markers on the map, the real thing up close. The antenna looks at the Earth
function _heCraft(dt, t) {
  var c = state.cam, q0 = _heSel(), AU = HE_AU_M, L = [], e = orbitPos(PLANETS[2], t), phone = window.innerWidth < 768, now = performance.now() / 6e4;
  // Next to a probe the camera goes along with it: 17 km every second, so also while still arriving
  if (_he.pov && q0 && q0.now) _heEye(dt, q0, e);
  var G = _he.glide; if (!_he.pov && q0 && q0.now && (!G || (G.b.at === q0.id && G.t >= 0.55)) && c.dist < 3 && !state.focusTarget) { c.tx = q0.now.p[0]; c.ty = q0.now.p[1]; c.tz = q0.now.p[2]; if (performance.now() - _lastInteractT > 5000 && c.dist < 1e-6) c.theta += 0.0005; }
  var dir = [Math.cos(c.phi) * Math.sin(c.theta), Math.cos(c.phi) * Math.cos(c.theta), Math.sin(c.phi)], cam = [c.tx + c.dist * dir[0], c.ty + c.dist * dir[1], c.tz + c.dist * dir[2]];
  _he.close = q0 ? Math.max(0, Math.min(1, (-2.5 - Math.log10(c.dist)) / 3)) : 0;
  _he.probes.forEach(function (q) {
    var i = q.info, on = q === q0, P = _he.pop[q.id] || (_he.pop[q.id] = { a: 0, v: 0 }), want = !q.now || _he.pov ? 0 : on ? 1.5 : _he.a.edge > 0.25 ? 1 - _he.close : 0, h = Math.min(dt, 0.05);
    P.v += ((want - P.a) * 90 - P.v * 13) * h; P.a = Math.max(0, P.a + P.v * h); if (!q.now) { q.mark = null; return; }                       // a spring: they pop in as the map opens up
    var p = q.now.p, off = on && c.tx === p[0] && c.ty === p[1] ? dir.map(function (x) { return -x * c.dist * AU; }) : p.map(function (x, k) { return (x - cam[k]) * AU; });
    q.mark = { id: q.id, model: i.model, r: i.r, off: off, px: (phone ? 34 : 44) * P.a, up: _heUnit([e.x - p[0], e.y - p[1], (e.z || 0) - p[2]]), ref: [0, 0, 1], roll: i.rpm ? 6.2832 * ((now * i.rpm) % 1) : 0, sun: _heUnit(p.map(function (x) { return -x; })), near: on && _he.close > 0.5, scale: Math.min(1, P.a), drawn: 0 };
    if (P.a > 0.02) L.push(q.mark);
  });
  _he.frame.craft = L;
}
// The eye of the probe: the camera sits on it and only turns. aim: what it keeps in the middle until you drag
function _heEye(dt, q, e) {
  var c = state.cam, p = q.now.p; c.dist = 1e-7; if (_he.aim && _he.aimAt && (c.theta !== _he.aimAt[0] || c.phi !== _he.aimAt[1])) _he.aim = null;      // you turned it
  if (_he.aim) {
    var u = _heUnit(_he.aim === 'earth' ? [(e.x - p[0]) * 0.5 - p[0] * 0.5, (e.y - p[1]) * 0.5 - p[1] * 0.5, ((e.z || 0) - p[2]) * 0.5 - p[2] * 0.5] : [-p[0], -p[1], -p[2]]), off = window.innerWidth < 768 ? 0 : 0.17 * Math.tan(FOV_RAD / 2) * W / H / _he.lensNow, th = Math.atan2(-u[0], -u[1]) + off, k = 1 - Math.exp(-dt * 3.2), d = th - c.theta;
    d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); c.theta += d * k; c.phi += (Math.asin(-u[2]) - c.phi) * k; _camVTheta = _camVPhi = 0; _he.aimAt = [c.theta, c.phi];
  }
  var ct = Math.cos(c.phi); c.tx = p[0] - c.dist * ct * Math.sin(c.theta); c.ty = p[1] - c.dist * ct * Math.cos(c.theta); c.tz = p[2] - c.dist * Math.sin(c.phi);
}
function _heLens(dt) {
  if (!_he.view || !_he.sel || state.focusTarget) { _he.pov = false; _he.lens = _he.lensNow = 1; return; } if (!_he.pov) _he.lens = 1;
  _he.lensNow *= Math.pow(_he.lens / _he.lensNow, 1 - Math.exp(-dt * 3.2)); if (Math.abs(_he.lensNow / _he.lens - 1) < 1e-3) _he.lensNow = _he.lens; if (_he.lensNow !== 1) _frame.cam.zoom = _he.lensNow;
}
/** Zoom that makes an angle (rad) fill a share of the width of the picture */
function _heFit(a, share) { return Math.max(1, Math.min(600, Math.tan(FOV_RAD / 2) * Math.max(0.5, W / H) * share / Math.tan(Math.min(1.2, a)))); }
/** The Solar System from the probe. what: 'all' the planets, or the 'earth' next to the Sun */
function hePov(what) {
  var q = _heSel(); if (!q || !q.now) return; var p = q.now.p, r = Math.hypot(p[0], p[1], p[2]), e = orbitPos(PLANETS[2], state.simTime);
  _he.glide = null; _he.pov = true; _he.aim = what === 'earth' ? 'earth' : 'sun'; _he.aimAt = null; _he.lens = what === 'earth' ? _heFit(_heSep(p, e), 0.36) : _heFit(Math.atan(30.1 / r), 0.62); _he.hud = 0; _heHud(true);
}
function _heSep(p, b) { var u = _heUnit([-p[0], -p[1], -p[2]]), v = _heUnit([b.x - p[0], b.y - p[1], (b.z || 0) - p[2]]), c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; return Math.atan2(Math.hypot(c[0], c[1], c[2]), u[0] * v[0] + u[1] * v[1] + u[2] * v[2]); }
/** The heliosphere around a probe, on or off */
function heEdge(on) { _he.edge = _he.wind = on; _he.fail = false; _heSwitches(); _heHud(true); }

/** Wheel and pinch next to a probe: quick through the empty part between the probe and the map */
function _heDolly(f) {
  if (_he.pov) { _he.lens = Math.max(1, Math.min(600, _he.lens / Math.pow(f, 1.4))); return; }
  var q = _heSel(), c = state.cam, R = q.info.r / HE_AU_M, void_ = c.dist > 300 / HE_AU_M && c.dist < 3; _he.glide = null; c.dist = Math.max(R * 1.35, Math.min(CAM_MAX_DIST, c.dist * Math.pow(f, void_ ? 7 : 1)));
}

/* ── Names on the picture ────────────────────────────────────────────────── */

// 0 free wind, 1 slowed wind, 2 interstellar space. The Voyagers told us when they crossed; for the others it is where the surfaces are
function _heProbeState(q, ms) { var i = q.info; if (i.out && ms >= i.out) return 2; if (i.shock) return ms >= i.shock ? 1 : 0; return HelioPhysics.region(q.now.p); }
function _heWhere(q, ms) {
  var s = _heProbeState(q, ms), p = q.now.p, r = Math.hypot(p[0], p[1], p[2]), u = p.map(function (x) { return x / r; }), known = !!q.info.shock;
  if (!known && Math.abs(r - HelioPhysics.pauseR(u)) < 12) return 'Around the edge, and too old to tell us'; if (!known && Math.abs(r - HelioPhysics.shockR(u)) < 12) return 'Around the shock' + (q.id === 'nh' ? '' : ', and too old to tell us');
  return ['Where the wind still blows free', 'Past the shock, in the slowed wind', 'Out in interstellar space'][s];
}
/** The probe under the pointer */
function _heHit(x, y) { if (!_he.probes || _he.a.edge < 0.5 || !_frame.helio || _he.close > 0.3) return null; var best = null, d = 24; _he.probes.forEach(function (q) { if (!q.now || q.sx == null) return; var D = Math.hypot(q.sx - x, q.sy - y); if (D < d) { d = D; best = q; } }); return best; }
function _heLabels(g) {
  if (!_he.frame || !_frame.helio || state.showNames === false) return; if (_he.pov) return; if (_he.a.edge < 0.4 && !(_he.sel && _he.close < 0.3)) return; var R = _renderer, H = HelioPhysics, d = state.cam.dist, C = R.camera, e = C.matrixWorld.elements, right = [e[0], e[1], e[2]], up = [e[4], e[5], e[6]];
  var bare = _he.a.edge < 0.4; g.save(); g.globalAlpha = bare ? 1 : Math.min(1, (_he.a.edge - 0.4) / 0.4);
  var used = [], fits = function (x, y, w) { if (hudOver(x, y, w)) return false; var ok = !used.some(function (b) { return x < b[0] + b[2] + 6 && x + w + 6 > b[0] && Math.abs(y - b[1]) < 17; }); if (ok) used.push([x, y, w]); return ok; };
  _he.probes.forEach(function (q) {
    if (!q.now || (bare && _he.sel !== q.id)) return; var p = q.now.p, s = ws(p[0], p[1], p[2]); if (!s) return; q.sx = s.x; q.sy = s.y; var on = _he.sel === q.id; var m = q.mark && q.mark.drawn ? q.mark.px / 2 : 0; if (!m) { g.beginPath(); g.arc(s.x, s.y, on ? 4.5 : 3.2, 0, 6.2832); g.fillStyle = q.color; g.fill(); } if (_he.close > 0.3) return; m = Math.max(6, m * 0.8);
    var c = ws(0, 0, 0); if (c && Math.hypot(c.x - s.x, c.y - s.y) < 26 && !on) return; var w = q.name.length * 7.6; if (fits(s.x + m + 6, s.y, w)) R._name(g, q.name, s.x + m + 6, s.y, '#F3F5F9', 14, true); else if (fits(s.x - m - 6 - w, s.y, w)) R._name(g, q.name, s.x - m - 4 - w, s.y, '#F3F5F9', 14, true);
  });
  if (d > 130 && !bare) {
    var put = function (txt, P, col) { var s = ws(P[0], P[1], P[2]), w = txt.length * 7.4; if (s && s.x > 4 && s.x + w < W && fits(s.x, s.y, w)) R._name(g, txt, s.x, s.y, col, 14, true); }, c = H.TS.c, k = 0.72 * H.TS.R;
    put('Termination shock', [0, 1, 2].map(function (i) { return c[i] - up[i] * k * 0.98 + right[i] * k * 0.98; }), '#9CC4FF');
    var a = H.HP.axis, side = [0, 1, 2].map(function (i) { return up[i]; }), dt = side[0] * a[0] + side[1] * a[1] + side[2] * a[2], u = side.map(function (x, i) { return x - a[i] * dt; }), n = Math.hypot(u[0], u[1], u[2]) || 1; u = u.map(function (x) { return x / n; });
    var th = 1.75, dr = [0, 1, 2].map(function (i) { return a[i] * Math.cos(th) + u[i] * Math.sin(th); }), r = H.pauseR(dr) * 1.03; put('Heliopause', dr.map(function (x) { return x * r; }), '#F0B4C6');
    if (window.innerWidth >= 768) put('Interstellar wind', [0, 1, 2].map(function (i) { return a[i] * 235 + u[i] * 150; }), '#E6B3C1');
  }
  g.restore();
}

/* ── Going there ─────────────────────────────────────────────────────────── */

// Where to look from: the wind from above the Earth's side, the edges from the side, the tail to the right (the panel may cover it)
function _heShot(view, t, wide) {
  var e = HelioPhysics.earth(_heJd(t)), ph = window.innerWidth < 768, k = Math.max(1, 1.25 / Math.max(0.45, W / H));
  if (view === 'wind') return { tx: 0, ty: 0, tz: 0, dist: 4.6 * k, theta: Math.PI / 2 - e.lon + 0.5, phi: 0.58 };
  if (view === 'edge') { var a = HelioPhysics.HP.axis, off = ph ? 60 : 95; return { tx: -a[0] * off, ty: -a[1] * off, tz: -a[2] * off * 0.6, dist: 620 * k, theta: Math.atan2(-a[1], a[0]) + 0.30, phi: 0.24 }; }
  var q = _he.probes && _he.probes.find(function (x) { return x.id === view; }), p = q && q.now && q.now.p; if (!p) return null; var r = Math.hypot(p[0], p[1], p[2]);
  if (wide) return { tx: p[0], ty: p[1], tz: p[2], dist: 46 * k, theta: Math.atan2(p[0], p[1]) + 0.55, phi: Math.max(-1.2, Math.min(1.2, Math.asin(p[2] / r) + 0.35)), at: view };
  // Up close: over its shoulder, the Sun and the heliosphere to the left
  var A = 0.80, sx = -p[0] / r, sy = -p[1] / r, sz = -p[2] / r, vx = sx * Math.cos(A) + sy * Math.sin(A), vy = -sx * Math.sin(A) + sy * Math.cos(A), n = Math.hypot(vx, vy), el = Math.asin(sz) * 0.45 - 0.12;
  return { tx: p[0], ty: p[1], tz: p[2], dist: q.info.r / HE_AU_M / Math.tan(FOV_RAD / 2) * 1.22 * Math.max(1, 1.22 / Math.max(0.45, W / H)), theta: Math.atan2(-vx / n, -vy / n), phi: -el, at: view };
}
function _heGo(to) {
  if (!to) return;
  var c = state.cam, d = to.theta - c.theta; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); _camVTheta = _camVPhi = 0;
  _he.glide = { a: { tx: c.tx, ty: c.ty, tz: c.tz, dist: c.dist, theta: c.theta, phi: c.phi }, b: to, dth: d, t: 0, T: Math.min(4.4, 1.6 + 0.7 * Math.abs(Math.log10(to.dist / c.dist))), at: _lastInteractT };
}
function _heGlide(dt) {
  var G = _he.glide, c = state.cam; if (_dragMode || _lastInteractT !== G.at || state.focusTarget || _pilot.active) { _he.glide = null; return; }
  G.t = Math.min(1, G.t + dt / G.T); var e = _easeInOutCubic(G.t), A = G.a, B = G.b; c.dist = Math.exp(Math.log(A.dist) + (Math.log(B.dist) - Math.log(A.dist)) * e);
  var q = B.at && _he.probes.find(function (x) { return x.id === B.at; }); if (q && q.now) { B.tx = q.now.p[0]; B.ty = q.now.p[1]; B.tz = q.now.p[2]; }
  var k = Math.abs(B.dist - A.dist) > 0.3 * A.dist ? (c.dist - A.dist) / (B.dist - A.dist) : e; if (B.at && B.dist < 1) { var m = Math.min(1, G.t / 0.55); k = 1 - (1 - k) * (1 - m * m * (3 - 2 * m)); } c.tx = A.tx + (B.tx - A.tx) * k; c.ty = A.ty + (B.ty - A.ty) * k; c.tz = A.tz + (B.tz - A.tz) * k; c.theta = A.theta + G.dth * e; c.phi = A.phi + (B.phi - A.phi) * e; if (G.t >= 1) _he.glide = null;
}
/** Opens 'wind', 'edge' or one of the probes. wide: the probe on the map instead of up close */
function heOpen(view, wide) {
  if (_pilot.active) return; if (_ev.cur) evStop(true); if (typeof closeMPCDossier === 'function') closeMPCDossier(); if (state.focusTarget) exitFocusSilent(); state.showMag = false;
  var probe = HE_PROBES.some(function (p) { return p.id === view; }); if (!_he.view) { _he.back = { tx: 0, ty: 0, tz: 0, dist: 7, theta: state.cam.theta, phi: 1.0 }; _he.backSel = state.selectedId; state.selectedId = null; renderSelected(); }
  var around = probe && !(_he.view === 'edge' && _he.edge); _he.pov = false; _he.aim = null;           // from outside, a probe opens in clean space
  _he.wind = !around; _he.edge = view !== 'wind' && !around; _he.sel = probe ? view : null; _he.wide = !!(probe && wide); _he.view = view === 'wind' ? 'wind' : 'edge'; _he.fail = false; _heSwitches(); if (!_he.load) _heLoad();
  _he.want = probe && _he.load < 2 ? view : null; if (!_he.want) _heGo(_heShot(view, state.simTime, wide)); _tmEl('helio').classList.remove('open'); _he.hud = 0; _heHud(true);
}
/** Closes the panel. keep: the drawing stays on the map */
function heClose(keep) { if (!_he.view) return; _he.view = null; _he.sel = null; if (_he.backSel && !state.selectedId) { state.selectedId = _he.backSel; renderSelected(); } if (!keep) { _he.wind = _he.edge = _he.pinned = false; _heSwitches(); if (_he.back && !state.focusTarget) _heGo(_he.back); } _he.back = null; _heHud(true); }
function _heSwitches() { [['tg-wind', _he.wind], ['tg-helio', _he.edge]].forEach(function (s) { var b = _tmEl(s[0]); if (b) { b.classList.toggle('on', s[1]); b.setAttribute('aria-checked', String(s[1])); } }); }

/* ── Panel ───────────────────────────────────────────────────────────────── */

function _heAU(x) { return x.toFixed(x < 100 ? 1 : 1) + ' AU'; }
function _heLight(au) { var h = au * 499.004784 / 3600, H = Math.floor(h), m = Math.floor((h - H) * 60); return H + '\u00a0h\u00a0' + m + '\u00a0min'; }
function _heHud(now) {
  var box = _tmEl('helio'); if (!box) return; var on = !!_he.view && !state.focusTarget && !_pilot.active && !_ev.cur; if (_he.view && (state.focusTarget || _pilot.active || _ev.cur)) { _he.view = null; _he.back = null; if (!_he.pinned) { _he.wind = _he.edge = false; _heSwitches(); } }
  if (box.hidden === on) { box.hidden = !on; _tmEl('stage').classList.toggle('helio-on', on); } if (!on) return; var T = performance.now(); if (!now && T - _he.hud < 400) return; _he.hud = T;
  var set = function (id, x) { var e = _tmEl(id); if (e.textContent !== x) e.textContent = x; }, jd = _heJd(state.simTime), ms = _epMs(state.simTime), wind = _he.view === 'wind';
  if (box.dataset.v !== _he.view) { box.dataset.v = _he.view; _tmEl('he-wind').hidden = !wind; _tmEl('he-edge').hidden = wind; _tmEl('he-acts').hidden = wind; }
  if (_he.load < 2) { set('he-name', wind ? 'Solar wind' : 'Heliosphere'); set('he-sub', _he.fail ? 'The record of the wind did not load. Check your connection and open it again.' : 'Loading 63 years of measurements.'); return; }
  if (wind) {
    var W0 = _heAtEarth(jd); set('he-name', 'Solar wind');
    set('he-sub', 'Gas the Sun blows out all the time. The Sun turns while it blows, so the streams bend into a spiral, like water from a garden sprinkler.');
    set('he-v', W0.v ? Math.round(W0.v) + ' km/s' : 'not measured'); set('he-n', W0.n ? (W0.n < 10 ? W0.n.toFixed(1) : Math.round(W0.n)) + ' protons per cm³' : 'not measured');
    set('he-days', W0.v ? (HelioPhysics.earth(jd).r / (W0.v * HelioPhysics.AUD)).toFixed(1) + ' days from the Sun to here' : '4 days on average');
    set('he-src', { live: 'Measured a few minutes ago by the ' + W0.craft + ' spacecraft, 1.5 million km ahead of the Earth.', record: 'Measured by spacecraft near the Earth at this hour (NASA OMNI).', between: 'No measurement for this hour. The value comes from the hours before and after it.',
      repeat: (ms > Date.now() ? 'This has not happened yet. It is' : 'No measurement for this hour. This is') + ' the wind the same side of the Sun sent ' + Math.round(27.27 * W0.back) + ' days before.', gap: 'No spacecraft was measuring the wind in these weeks. The picture joins the closest measurements.',
      before: 'Nobody measured the wind before November 1963. The picture shows an average wind.', future: 'Nobody can tell the wind of this date yet. The picture shows an average wind.' }[W0.kind]);
    set('he-pace', _he.rate ? 'The grains move ' + hudRound(_he.rate * 86400) + ' times faster than the real wind.' : 'The clock is stopped, and so is the wind.');
    _tmEl('he-sheet').hidden = !(_he.curves && _he.curves.n); _heChart(jd);
  } else {
    var q = _he.sel && _he.probes.find(function (x) { return x.id === _he.sel; }), pov = !!(q && _he.pov); set('he-name', pov ? 'From ' + q.name : q ? q.name : 'Heliosphere');
    set('he-sub', pov ? 'The Solar System from where it is, at the time on the clock. Drag to look around, ' + (_hudTwice() === 'Double-tap' ? 'pinch' : 'scroll') + ' to zoom.' : q ? _heProbeText(q, ms) : 'The bubble the solar wind blows in the gas between the stars. The Sun moves through that gas at 25 km/s, and it stretches the bubble into a tail.');
    var box2 = _tmEl('he-probes'); if (!box2.children.length) _he.probes.forEach(function (x) { var b = document.createElement('button'); b.type = 'button'; b.innerHTML = '<span></span><small></small><b></b>'; b.children[0].textContent = x.name; b.addEventListener('click', function () { heOpen(x.id); }); box2.appendChild(b); x.row = b; });
    _he.probes.forEach(function (x) { var s = x.now ? _heWhere(x, ms) : ms < x.at[0] ? 'Not launched yet' : _heMsOf(x.nodes[0]) > ms ? 'Not launched yet' : 'No path for this date'; x.row.children[1].textContent = s; x.row.children[2].textContent = x.now ? _heAU(Math.hypot(x.now.p[0], x.now.p[1], x.now.p[2])) : ''; x.row.classList.toggle('on', _he.sel === x.id); x.row.disabled = !x.now; });
    _tmEl('he-near').hidden = _tmEl('he-pov').hidden = _tmEl('he-around').hidden = !q; _tmEl('he-in').hidden = !!q; _tmEl('he-pov-rows').hidden = !pov; _tmEl('he-note').hidden = !!q; _tmEl('he-dot').hidden = !(pov && q.id === 'v1');
    if (q) { set('he-near', pov ? (_he.aim === 'earth' ? 'See all the planets' : 'Find the Earth') : state.cam.dist < 1 ? 'See where it is' : 'Go up to it'); set('he-pov', pov ? 'Back to the probe' : 'The view from there'); _tmEl('he-around').firstElementChild.classList.toggle('on', _he.edge); _tmEl('he-around').firstElementChild.setAttribute('aria-pressed', String(_he.edge)); }
    if (pov && q.now) _heEyeRows(q.now.p, set);
  }
}
// What the Sun and the Earth look like from there
function _heEyeRows(p, set) {
  var r = Math.hypot(p[0], p[1], p[2]), moons = Math.pow(10, 0.4 * (-12.74 - (-26.74 + 5 * Math.log10(r)))), e = orbitPos(PLANETS[2], state.simTime), a = _heSep(p, e) * 57.29578, u = _heUnit([-p[0], -p[1], -p[2]]), ob = 23.4392911 / 57.29578;
  var x = u[0], y = u[1] * Math.cos(ob) - u[2] * Math.sin(ob), z = u[1] * Math.sin(ob) + u[2] * Math.cos(ob), C = Astronomy.Constellation(((Math.atan2(y, x) * 57.29578 + 360) % 360) / 15, Math.asin(z) * 57.29578);
  set('he-light', r < 2 ? Math.round(100 / r / r) + '% of ours' : hudRound(r * r) + ' times weaker than here'); set('he-moons', hudRound(moons) + ' full Moons'); set('he-const', C.name); set('he-sep', a < 1 ? a.toFixed(2) + '° from the Sun' : a.toFixed(1) + '° from the Sun');
}
function hudRound(x) { var p = Math.pow(10, Math.max(0, Math.floor(Math.log10(x)) - 1)); return (Math.round(x / p) * p).toLocaleString('en-US'); }
function _heProbeText(q, ms) {
  if (!q.now) return ''; var p = q.now.p, r = Math.hypot(p[0], p[1], p[2]), e = orbitPos(PLANETS[2], state.simTime), d = Math.hypot(p[0] - e.x, p[1] - e.y, p[2] - (e.z || 0)), i = q.info, s = _heProbeState(q, ms), day = function (m) { var x = new Date(m); return x.getUTCDate() + ' ' + TM_FULL[x.getUTCMonth()] + ' ' + x.getUTCFullYear(); };
  return _heAU(r) + ' from the Sun, leaving at ' + Math.hypot(q.now.v[0], q.now.v[1], q.now.v[2]).toFixed(1) + ' km/s. A radio signal from the Earth takes ' + _heLight(d) + ' to get there.' + (i.out && s === 2 ? ' It crossed the shock on ' + day(i.shock) + ' and left the heliosphere on ' + day(i.out) + '.' : i.shock && s === 1 ? ' It crossed the shock on ' + day(i.shock) + '.' : '') + (i.silent && ms > i.silent[0] ? ' Nobody has heard from it since ' + i.silent[1] + '.' : '') + (_he.close > 0.5 ? ' The dish is ' + i.dish + ' m wide and points at the Earth.' : '');
}
// Speed at the Earth, three weeks back and one ahead: where the needle is, the picture is
function _heChart(jd) {
  var cv = _tmEl('he-chart'), w = cv.clientWidth, h = cv.clientHeight, q = Math.min(2, window.devicePixelRatio || 1), key = w + '|' + Math.floor(jd * 8) + '|' + (_he.bins ? _he.bins.v.length : 0); if (!w || key === _he.chart) return; _he.chart = key; cv.width = w * q; cv.height = h * q;
  var g = cv.getContext('2d'), B = _he.bins, a = jd - 21, b = jd + 6, X = function (t) { return 32 + (t - a) / (b - a) * (w - 32); }, top = 850, i, Y = function (v) { return h - 18 - (Math.max(250, Math.min(top, v)) - 250) / (top - 250) * (h - 24); }; for (i = Math.max(0, Math.floor((a - B.j0) * 8)); i <= (b - B.j0) * 8; i++) if (B.v[i] > top) top = B.v[i] + 20; g.scale(q, q); g.font = '500 12px "Archivo", sans-serif';
  g.strokeStyle = 'rgba(255,255,255,0.14)'; g.fillStyle = '#939BAB'; g.lineWidth = 1; [300, 500, 700].forEach(function (v) { var y = Math.round(Y(v)) + 0.5; g.beginPath(); g.moveTo(32, y); g.lineTo(w, y); g.stroke(); g.fillText(v, 0, y + 4); });
  g.lineWidth = 2; g.lineJoin = 'round'; var last = null; for (i = Math.floor((a - B.j0) * 8); i <= (b - B.j0) * 8; i++) { var v = B.v[i], t = B.j0 + (i + 0.5) / 8; if (!(v > 0)) { last = null; continue; } if (last) { var s = Math.max(0, Math.min(1, (v - 290) / 430)); g.strokeStyle = 'rgb(' + [40 + 190 * s, 105 + 140 * s, 215 + 40 * s].map(Math.round).join() + ')'; g.beginPath(); g.moveTo(X(last[0]), Y(last[1])); g.lineTo(X(t), Y(v)); g.stroke(); } last = [t, v]; }
  g.fillStyle = '#FFC76B'; g.fillRect(X(jd) - 1, 4, 2, h - 20); g.fillStyle = '#B4BBC8'; for (i = -21; i < 6; i += 7) { var D = _heMsOf(jd + i); g.fillText(_tmDM(D), Math.max(0, X(jd + i) - (i > -21 ? 16 : 0)), h - 3); }
}
if (typeof window !== 'undefined') window.addEventListener('DOMContentLoaded', function () {
  var on = function (id, f) { var e = _tmEl(id); if (e) e.addEventListener('click', f); };
  on('he-close', function (e) { e.stopPropagation(); heClose(); }); on('he-out', function () { heOpen('edge'); }); on('he-in', function () { heOpen('wind'); }); on('he-near', function () { if (_he.pov) hePov(_he.aim === 'earth' ? 'all' : 'earth'); else heOpen(_he.sel, state.cam.dist < 1); }); on('he-pov', function () { if (_he.pov) heOpen(_he.sel); else hePov('all'); }); on('he-edge-on', function () { heEdge(!_he.edge); });
  // 14 February 1990: Voyager 1 turns its camera back for the last time
  on('he-dot', function () { tmGo(Date.UTC(1990, 1, 14, 4, 48), true); _he.pale = true; });
  on('he-sheet', function () { _he.sheet = !_he.sheet; this.classList.toggle('on', _he.sheet); this.setAttribute('aria-pressed', String(_he.sheet)); });
  on('he-more', function (e) { e.stopPropagation(); var o = _tmEl('helio').classList.toggle('open'); this.setAttribute('aria-expanded', String(o)); _he.chart = ''; _heHud(true); });
  on('tg-wind', function () { _he.wind = !_he.wind; _he.pinned = _he.wind || _he.edge; _he.fail = false; if (!_he.wind && _he.view === 'wind') heClose(true); _heSwitches(); }); on('tg-helio', function () { _he.edge = !_he.edge; _he.pinned = _he.wind || _he.edge; _he.fail = false; if (!_he.edge && _he.view === 'edge') heClose(true); _heSwitches(); });
});
