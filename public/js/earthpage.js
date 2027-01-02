// ─── The live Earth on the page: feeds, satellites, the ISS, panel ───────────
// Classic script loaded before the page's own (page globals only at call time).
// Numbers: EarthPhysics (/js/earthphysics.js) and SGP4 (/js/satrec.js, worker).
// Pictures: EarthView and SatView in the renderer. Feeds: /api/earth. This file
// connects them and owns the panel, the layers and the camera around satellites.
//
// Everything is tied to the simulated clock. On the present the Earth is live;
// far from it clouds, weather and satellites stop making sense, so they stay on
// their last picture (and say so) or leave the screen.

var EP_AU = 149597870.7, EP_R = 6378.137, EP_FLOOR = 1.05;      // closest approach: 320 km up
var EP_LAG = 105e3;                                             // lightning is replayed this many ms late, in its real order
var EP_LAYERS = [['planet', 'As it is'], ['temp', 'Temperature'], ['rain', 'Rain'], ['wind', 'Wind']];
var EP_STARS = { 25544: 'ISS', 48274: 'Tiangong', 20580: 'Hubble' };

var _ep = {
  live: null, at: 0, skew: 0, layer: 0, events: true, fires: false, sats: true,
  cat: null, file: null, kind: null, on: [1, 1, 1, 1, 1, 1, 1, 1], recs: {}, star: {}, wk: null, busy: false, P: null, V: null, t0: 0, tx: null,
  iss: null, issFile: null, memo: null, path: -1, pathT: 0, basis: false,
  fl: [], flLast: 0, flAsk: 0, flRate: 0, hud: 0, hover: null, hovT: 0, pin: null, marks: [],
};

function _epMs(t) { return (_SIM_EPOCH_JD + t - 2440587.5) * 864e5; }
function _epEarth() { var f = state.focusTarget; return !!f && f.type === 'planet' && PLANETS[f.idx].key === 'earth'; }
function _epSat() { var f = state.focusTarget; return f && f.type === 'sat' ? f : null; }
function _epActive() { return _epEarth() || !!_epSat(); }
function _epNow() { return Math.abs(_epMs(state.simTime) - Date.now()) < 3 * 3600e3; }

/* ── Feeds ───────────────────────────────────────────────────────────────── */

function _earthFetch() {
  var now = Date.now(); if (now - _ep.at < (_ep.live && _ep.live.clouds ? 60e3 : 4e3) || document.hidden) return;
  _ep.at = now;
  fetch('/api/earth/live').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j) return; _ep.live = j; _renderer._earthView.setLive(j); _epMarks(); _epHud(true); _epLoad();
  }).catch(function () {});
}
// The satellite catalogue (1 MB) and the station's trajectory, once somebody
// comes to the Earth or looks for a satellite
function _epLoad() {
  var j = _ep.live; if (!j || !(_epActive() || _ep.want)) return;
  if (j.satellites && j.satellites.file !== _ep.file) _satLoad(j.satellites.file);
  if (j.iss && j.iss.file !== _ep.issFile) { _ep.issFile = j.iss.file; fetch('/api/earth/file/' + j.iss.file).then(function (r) { return r.json(); }).then(function (T) { _ep.iss = T; }).catch(function () { _ep.issFile = null; }); }
  if (_ep.fires) _epFires();
}
// So the first visit to the Earth finds the feeds warm on the server
if (typeof window !== 'undefined') window.addEventListener('load', function () { setTimeout(_earthFetch, 4000); });

/* ── Satellites ──────────────────────────────────────────────────────────── */

var _RX = {
  net: /^(ONEWEB|KUIPER|AMAZON LEO|HULIANWANG|QIANFAN|IRIDIUM|GLOBALSTAR|ORBCOMM|O3B|RASSVET|GONETS|KINEIS|TIANQI|CENTISPACE|GEESAT|CONNECTA|LYNK|BLUEBIRD|BLUEWALKER|STARSHIELD|ASTROCAST|HIBER|SPACEBEE)/,
  nav: /^(NAVSTAR|GSAT0|GALILEO|BEIDOU|GLONASS|QZS|IRNSS|NVS)/,
  sci: /^(HST|XMM|CXO|SWIFT|FGRST|IXPE|XRISM|NUSTAR|TESS|INTEGRAL|HINODE|IRIS$|CHEOPS|EINSTEIN|HXMT|DAMPE|MMS|THEMIS|SVOM|ASTROSAT|SPHEREX|SDO|PROBA|ACE|CLUSTER|CYGNSS|SWARM [ABC]|DAWNHSAT|ASO-S)/,
  eye: /^(FLOCK|SKYSAT|LEMUR|ICEYE|JILIN|GAOFEN|YAOGAN|LANDSAT|SENTINEL|TERRA$|AQUA$|AURA$|SUOMI|NOAA|METOP|FENGYUN|WORLDVIEW|PLEIADES|SPOT|CAPELLA|UMBRA|HAWK|TIANHUI|ZIYUAN|SUPERVIEW|CARTOSAT|RESOURCESAT|KOMPSAT|COSMO-SKYMED|SAOCOM|RADARSAT|RCM|PRISMA|ENMAP|PACE$|SWOT|ICESAT|GRACE|CBERS|AMAZONIA|DEIMOS|BLACKSKY|GLOBAL-|NUSAT|TANDEM|TERRASAR|PAZ$|METEOR|JASON|OCEANSAT|HAIYANG|TOMORROW|YUNHAI|TIANMU|PIESAT|IRIDE|GRUS|EOS-|GCOM|GOSAT|OCO|EARTHCARE|SMAP|SMOS|ALOS|DS-EO|TELEOS-2|CATCHER)/,
};
function _satKind(name, n, inc, id) {
  if (id === 25544 || id === 48274) return 0;
  if (/^(ISS|CSS) \(/.test(name)) return -1;                                // docked modules: same place as the station
  if (/^STARLINK/.test(name)) return 1;
  if (_RX.net.test(name)) return 2;
  if (_RX.nav.test(name) || (n > 1.85 && n < 2.2 && inc > 50 && inc < 67)) return 3;
  if (n > 0.9 && n < 1.1) return 4;
  if (_RX.sci.test(name)) return 6;
  if (_RX.eye.test(name)) return 5;
  return 7;
}
function _satLoad(file) {
  _ep.file = file;
  fetch('/api/earth/file/' + file).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (S) {
    var keep = _epSat() && _ep.cat ? _ep.cat.id[_epSat().idx] : null;
    _ep.cat = S; _ep.recs = {}; _ep.star = {}; _ep.P = null; _ep.path = -1; _ep.memo = null;
    _ep.kind = S.name.map(function (n, i) { return _satKind(n, S.n[i], S.i[i], S.id[i]); });
    S.id.forEach(function (id, i) { if (EP_STARS[id]) _ep.star[id] = i; });
    if (keep) state.focusTarget.idx = S.id.indexOf(keep);
    _renderer._satView.setCatalog(_ep.kind.map(function (k) { return k < 0 ? 9 : k; }));
    if (_ep.wk) _ep.wk.terminate();
    _ep.busy = true; _ep.wk = new Worker(window.SAT_WORKER || '/js/satworker.js');
    _ep.wk.onmessage = function (e) {
      _ep.busy = false; var m = e.data; if (!m.P) return;
      _ep.P = m.P; _ep.V = m.V; _ep.t0 = m.t; _renderer._satView.setState(m.t, m.P, m.V);
    };
    _ep.wk.onerror = function () { _ep.busy = true; };                       // no worker: the focused one still flies
    _ep.wk.postMessage({ sats: S }); _epHud(true);
    var w = _ep.want; _ep.want = 0; if (w > 0) _satFocusId(w); else if (w < 0) renderList();
  }).catch(function () { _ep.file = null; });
}
function _satRec(i) { return i in _ep.recs ? _ep.recs[i] : (_ep.recs[i] = satRecord(_ep.cat, i)); }

// TEME → scene axes: the globe and the satellites share one orientation, so what
// is drawn over a city is over that city
function _epSpin(t) { return iauSpin('earth', SIM_EPOCH_D_TT + t) - EarthPhysics.gmst(_SIM_EPOCH_JD + t); }
function _temeEcl(p, a) {
  var F = _ep.F || (_ep.F = iauPoleFrame('earth', SIM_EPOCH_D_TT)), c = Math.cos(a), s = Math.sin(a), x = p.x * c - p.y * s, y = p.x * s + p.y * c;
  return [0, 1, 2].map(function (k) { return x * F.node[k] + y * F.east[k] + p.z * F.pole[k]; });
}
// The station: NASA's own trajectory while its last issue is newer than the
// tracking data, SGP4 otherwise. NASA plans reboosts in, but a table that is a
// week old has drifted tens of kilometres; elements of the day have not.
function _issUseNasa(t) {
  var L = _ep.live, i = _ep.star[25544]; if (!_ep.iss || !L || !L.iss) return false;
  var ms = _epMs(t); if (ms < _ep.iss.t[0] || ms > _ep.iss.t[_ep.iss.t.length - 1]) return false;
  return i == null || Math.abs(ms - L.iss.t) < Math.abs(ms - _ep.cat.epoch[i]) + 36 * 3600e3;
}
/** Focused satellite at t: {r, v} in ecliptic axes from the Earth's centre, km and km/s; null when unknown */
function _satState(i, t) {
  var m = _ep.memo; if (m && m.i === i && m.t === t) return m.s;
  var out = null, q, iss = _ep.cat && _ep.cat.id[i] === 25544;
  if (iss && _issUseNasa(t) && (q = EarthPhysics.tableState(_ep.iss, _epMs(t)))) {
    var ec = function (a, b, c) { return [a, _cOb * b + _sOb * c, -_sOb * b + _cOb * c]; };
    out = { r: ec(q[0], q[1], q[2]), v: ec(q[3], q[4], q[5]), nasa: true };
  } else if (_ep.cat && (q = satAt(_satRec(i), _epMs(t)))) { var a = _epSpin(t); out = { r: _temeEcl(q.position, a), v: _temeEcl(q.velocity, a) }; }
  _ep.memo = { i: i, t: t, s: out }; return out;
}
function _satPos(tg, t) {
  var e = orbitPos(PLANETS[2], t), s = _satState(tg.idx, t);
  if (s) tg.last = s; else s = tg.last || { r: [7000, 0, 0] };
  return { x: e.x + s.r[0] / EP_AU, y: e.y + s.r[1] / EP_AU, z: (e.z || 0) + s.r[2] / EP_AU };
}
function _satTarget(i) {
  var S = _ep.cat, id = S.id[i], o = EarthPhysics.orbitOf(S.n[i], S.e[i]), k = _ep.kind[i], nm = S.name[i];
  var model = id === 25544 ? 'iss' : id === 48274 ? 'css' : id === 20580 ? 'hst' : k === 1 ? 'starlink' : k === 2 ? 'net' : k === 3 ? 'nav' : k === 4 ? 'geo' : /^(FLOCK|LEMUR|SPACEBEE|\d{4}-)|CUBE/.test(nm) ? 'cube' : 'eye';
  return { type: 'sat', idx: i, id: id, model: model, name: id === 25544 ? 'International Space Station' : id === 48274 ? 'Tiangong Space Station' : id === 20580 ? 'Hubble Space Telescope' : nm,
    desig: 'Satellite ' + id + ', launched in ' + S.cospar[i].slice(0, 4) + '. It goes around the Earth ' + (o.period < 1000 ? 'every ' + o.period.toFixed(0) + ' minutes.' : 'every ' + (o.period / 60).toFixed(1) + ' hours.'), a: 1, orbit: o, size: { iss: 60, css: 50, geo: 18, starlink: 15, nav: 10, hst: 10, cube: 0.8, net: 5 }[model] || 7 };
}
function _satFocusId(id) {
  if (!_ep.cat) { _ep.want = id; if (_ep.live) _epLoad(); else { _ep.at = 0; _earthFetch(); } return false; }        // still loading: fly there as soon as it arrives
  var i = _ep.cat.id.indexOf(id); if (i < 0) return false;
  _focusFromSearch(_satTarget(i)); return true;
}
function _satSearch(q) {
  if (!_ep.cat) { if (q.length > 2 && !_ep.want) { _ep.want = -1; if (_ep.live) _epLoad(); else _earthFetch(); } return []; }
  if (q.length < 2) return [];
  var out = [], S = _ep.cat, num = /^\d{3,6}$/.test(q) ? +q : 0;
  for (var i = 0; i < S.id.length && out.length < 40; i++) if (_ep.kind[i] >= 0 && (S.name[i].toLowerCase().indexOf(q) >= 0 || S.id[i] === num)) out.push(i);
  return out.map(function (i) { return { name: S.name[i], sub: 'Satellite ' + S.id[i], kind: 'SAT', onPick: function () { _focusFromSearch(_satTarget(i)); } }; });
}

/* ── Camera ──────────────────────────────────────────────────────────────── */

// Around the Earth the wheel scales the height above the ground
function _epDolly(f) {
  var c = state.cam, R = REAL_RADIUS_AU.earth;
  if (_epSat()) { c.dist = Math.min(60000 / EP_AU, Math.max(_focusMinDist, c.dist * (c.dist > _focusBaseDist * 2 ? f * f : f))); if (c.dist > 30000 / EP_AU && f > 1) _switchFocus({ type: 'planet', idx: 2 }); }
  else c.dist = Math.min(CAM_MAX_DIST, Math.max(R * EP_FLOOR, R + (c.dist - R) * f));
}
// Satellite in focus: angles measured on its local horizon, so the Earth stays
// below while the station goes around it every hour and a half
function _epBasis(t) {
  var tg = _epSat(), s = tg && !_exitAnim && _satState(tg.idx, t);
  if (s) {
    var L = EarthPhysics.lvlh(s.r.concat(s.v)), up = L.z.map(function (v) { return -v; }), B = [L.y, L.x, up];      // looking forward: x to the right
    if (!_ep.basis) { var d = _rdDir(); _frame.cam.basis = B; _rdSetDir(d); _ep.basis = true; _rd.up0 = _rd.up.slice(); _rd.upT = 0; _rd.upDur = 1.5; }
    else _frame.cam.basis = B;
    _ep.axes = L;
  } else if (_ep.basis && !tg) _epBasisOff();
}
function _epBasisOff() { if (!_ep.basis) return; _ep.basis = false; _rdPlane(0, 1.2); }

// First look at the Earth: over the visitor's own part of the world (guessed from
// the clock's time zone), pulled toward the day side when it is night there
function _earthOrient(t) {
  var F = _ep.F || (_ep.F = iauPoleFrame('earth', SIM_EPOCH_D_TT)), W = iauSpin('earth', SIM_EPOCH_D_TT + t), p = orbitPos(PLANETS[2], t), dot = function (a) { return -(p.x * a[0] + p.y * a[1] + (p.z || 0) * a[2]); };
  var sun = Math.atan2(dot(F.east), dot(F.node)) - W, me = -new Date().getTimezoneOffset() / 720 * Math.PI, d = Math.atan2(Math.sin(sun - me), Math.cos(sun - me)), far = Math.max(0, Math.abs(d) - 1.2);
  var lo = me + Math.sign(d) * far + W, la = 0.10, v = [0, 1, 2].map(function (k) { return Math.cos(la) * (Math.cos(lo) * F.node[k] + Math.sin(lo) * F.east[k]) + Math.sin(la) * F.pole[k]; });
  return { theta: Math.atan2(v[0], v[1]), phi: Math.asin(v[2]) };
}
function _epBack() { if (!_epSat() || !state.focusMode || _exitAnim) return false; _switchFocus({ type: 'planet', idx: 2 }); return true; }

// To a satellite: swing over it while still far away, then come straight down.
// The plain dolly (straight line, both ends at once) would cut through the globe.
function _epFlyStart(was, to) {
  _ep.fly = null; var a = was && was.type === 'sat', b = to.type === 'sat'; if (!a && !b) return;
  var e = _frame.planets[2], c = state.cam;
  var T0 = [c.tx - e.x, c.ty - e.y, c.tz - (e.z || 0)], hop = b && c.dist < 2.4 * REAL_RADIUS_AU.earth;      // hop: from close to one satellite to another
  _ep.fly = { t: 0, dur: hop ? 6.4 : b ? 5.4 : 3.6, D0: c.dist, D1: _focusDistTarget, d0: _rdDir(), T0: T0, hop: hop, out: !b };
}
function _epSm(x) { x = Math.max(0, Math.min(1, x)); return x * x * x * (x * (x * 6 - 15) + 10); }
function _epFlyStep(dt, t) {
  var F = _ep.fly, c = state.cam, e = orbitPos(PLANETS[2], t), tp = _focusTargetPos(t), R = REAL_RADIUS_AU.earth, l0 = Math.log(F.D0), l1 = Math.log(_focusDistTarget), D, k, d;
  F.t = Math.min(1, F.t + dt / F.dur); var B = _frame.cam.basis, T = [tp.x - e.x, tp.y - e.y, tp.z - (e.z || 0)], L = Math.hypot(T[0], T[1], T[2]) || 1, mix = function (v, w) { return [0, 1, 2].map(function (i) { return v[0] * w[0][i] + v[1] * w[1][i] + v[2] * w[2][i]; }); };
  if (F.out) {                                                    // back to the whole planet: straight up first
    var z = F.T0.map(function (v) { return v / (Math.hypot(F.T0[0], F.T0[1], F.T0[2]) || 1); });
    D = Math.exp(l0 + (l1 - l0) * _epSm(F.t)); k = (D - F.D0) / (F.D1 - F.D0 || 1); d = _rdSlerp(F.d0, _epTilt(z, F.d0), _epSm(F.t / 0.4));
  } else {
    var over = mix([0.10, -0.44, 0.89], B || [[1, 0, 0], [0, 1, 0], [0, 0, 1]]), end = mix(F.end || (F.end = _epView()), B || [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    if (F.hop) {                                                  // climb over the first one, cross far out, come down over the second
      var h = _epSm(F.t), z0 = F.T0.map(function (v) { return v / (Math.hypot(F.T0[0], F.T0[1], F.T0[2]) || 1); });
      D = Math.exp(l0 + (l1 - l0) * h + Math.max(0, Math.log(3.2 * R) - Math.max(l0, l1)) * (1 - Math.pow(1 - 4 * h * (1 - h), 3)));
      k = _epSm((F.t - 0.35) / 0.30); d = _rdSlerp(_rdSlerp(F.d0, _epTilt(z0, F.d0), _epSm(F.t / 0.16)), over, _epSm((F.t - 0.32) / 0.34));
    } else { D = Math.exp(l0 + (l1 - l0) * _epSm(Math.pow(F.t, 1.9))); k = 1 - Math.max(0, (D - F.D1) / (F.D0 - F.D1 || 1)); d = _rdSlerp(F.d0, over, _epSm(F.t / 0.42)); }
    d = _rdSlerp(d, end, _epSm((F.t - (F.hop ? 0.70 : 0.58)) / (F.hop ? 0.30 : 0.42)));
  }
  c.dist = D; c.tx = e.x + F.T0[0] + (T[0] - F.T0[0]) * k; c.ty = e.y + F.T0[1] + (T[1] - F.T0[1]) * k; c.tz = (e.z || 0) + F.T0[2] + (T[2] - F.T0[2]) * k;
  _rdSetDir(d); _camVTheta = 0; _camVPhi = 0; _lastInteractT = performance.now();
  if (F.t >= 1) { _ep.fly = null; state.focusLerp = 1; _focusFollow = true; }
}
// Direction close to z that keeps a little of a: never exactly over the pole of the view
function _epTilt(z, a) { var m = z.map(function (v, i) { return v + 0.25 * a[i]; }), L = Math.hypot(m[0], m[1], m[2]) || 1; return m.map(function (v) { return v / L; }); }
// Where to arrive: a little above, on the Sun's side of the body
function _epView() {
  var A = _ep.axes, p = _frame.planets[2], S = Math.hypot(p.x, p.y, p.z || 0) || 1, u = [-p.x / S, -p.y / S, -(p.z || 0) / S], on = function (a) { return A ? u[0] * a[0] + u[1] * a[1] + u[2] * a[2] : 0; };
  var day = A && on(A.z) < 0.25, v = [day && on(A.y) < 0 ? -0.62 : 0.62, day && on(A.x) > 0 ? 0.66 : -0.66, 0.40], L = Math.hypot(v[0], v[1], v[2]);
  return v.map(function (x) { return x / L; });
}

/* ── Per frame ───────────────────────────────────────────────────────────── */

function _earthTick(dt, t) {
  var p = _frame.planets[2], act = _epActive(), ms = _epMs(t), now = _epNow(), R = REAL_RADIUS_AU.earth;
  if (act || _renderer._earthView.on) { _earthFetch(); if (act && !_ep.file) _epLoad(); }
  var near = act && !_exitAnim && state.cam.dist < R * 40, m = moonLocalPos(MOONS_BY_ID.moon, t), sun = [-p.x, -p.y, -(p.z || 0)];
  _frame.earth = { t: ms, sun: sun, moon: [m.x, m.y, m.z], flashes: near && now ? _epFlashes(dt) : [], mag: !!_frame.mag.key, near: near };
  _frame.sats = null;
  var rate = state.playing ? Math.abs(state.daysPerSec * state.speed) * 86400 : 1, tg = _epSat();
  if (!act || (!near && !tg)) return;
  // Worker: a new instant before the last one gets stale; none at all in fast-forward
  var span = Math.max(8000, rate * 500), usable = rate < 4000;
  if (_ep.wk && !_ep.busy && usable && (!_ep.P || Math.abs(ms - _ep.t0) > span)) { _ep.busy = true; _ep.wk.postMessage({ t: ms + (state.playing ? state.daysPerSec * state.speed * 86400 * 250 : 0) }); }
  var F = _frame.sats = { show: _ep.sats && usable && !_ev.cur && !_frame.mag.key && !_ep.layer, t: ms, spin: _epSpin(t), sun: sun, on: _ep.on, focus: null };
  if (!tg) { if (_ep.path !== -1) { _ep.path = -1; _renderer._satView.setPath(null); } return; }
  var s = _satState(tg.idx, t); if (!s) return;
  F.show = usable && !_frame.mag.key;
  if (_ep.path !== tg.idx || Math.abs(ms - _ep.pathT) > 600e3) _epPath(tg.idx, ms);
  var A = _ep.axes || EarthPhysics.lvlh(s.r.concat(s.v)), S = Math.hypot(sun[0], sun[1], sun[2]), u = sun.map(function (v) { return v / S; });
  var c = _renderer.camera.position, d = _rdDir(), k = state.cam.dist * EP_AU * 1000;
  var off = _focusFollow && !_exitAnim ? d.map(function (v) { return v * k; })            // exact: never subtracts two 1 AU numbers
    : [state.cam.tx - p.x - s.r[0] / EP_AU, state.cam.ty - p.y - s.r[1] / EP_AU, state.cam.tz - (p.z || 0) - s.r[2] / EP_AU].map(function (v, i) { return v * EP_AU * 1000 + d[i] * k; });
  var dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }, sb = [dot(u, A.x), dot(u, A.y), dot(u, A.z)], J = EarthPhysics.arrayAngles(sb), lit = EarthPhysics.sunlight(s.r, u);
  F.focus = { kind: tg.model, off: off, axes: A, sun: u, lit: lit, shine: 0.62 * Math.max(0, -sb[2] + 0.12) + 0.012, alpha: J.alpha, beta: J.beta, wing: J.wing };
  tg.lit = lit; tg.J = J;
}

// One turn of the orbit, as it stands in space right now (TEME)
function _epPath(i, ms) {
  _ep.path = i; _ep.pathT = ms; var o = EarthPhysics.orbitOf(_ep.cat.n[i], _ep.cat.e[i]), N = 360, pts = new Float32Array(N * 3), rec = _satRec(i);
  for (var k = 0; k < N; k++) { var q = satAt(rec, ms + (k / N - 0.5) * o.period * 60e3); if (!q) { _renderer._satView.setPath(null); return; } pts[k * 3] = q.position.x; pts[k * 3 + 1] = q.position.y; pts[k * 3 + 2] = q.position.z; }
  _renderer._satView.setPath(pts);
}

/* ── Lightning ───────────────────────────────────────────────────────────── */

function _epFlashes() {
  var now = Date.now(), L = _ep.fl, show = now + _ep.skew - EP_LAG, out = [], D = Math.PI / 180;
  if (now - _ep.flAsk > 15e3 && !document.hidden) {
    _ep.flAsk = now;
    fetch('/api/earth/lightning?after=' + _ep.flLast).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j) return; _ep.skew = j.now - Date.now();
      j.flashes.forEach(function (f) { var c = Math.cos(f[1] * D); L.push({ t: f[0], x: c * Math.cos(f[2] * D), y: c * Math.sin(f[2] * D), z: Math.sin(f[1] * D), e: Math.max(0.45, Math.min(1.7, 0.36 * Math.log10(f[3] + 4))) }); if (f[0] > _ep.flLast) _ep.flLast = f[0]; });
      L.sort(function (a, b) { return a.t - b.t; });
    }).catch(function () {});
  }
  while (L.length && L[0].t < show - 60e3) L.shift();
  var n = 0, sec = 0, was = 0, c = _renderer._earthView.U.uCam.value, h = 1 / Math.max(1, c.length());
  for (var i = 0; i < L.length && L[i].t <= show; i++) {
    var f = L[i], a = (show - f.t) / 1000, q = Math.floor(f.t / 1000); n++; if (q !== was) { was = q; sec++; } if (a > 0.55) continue;
    if ((f.x * c.x + f.y * c.y + f.z * c.z) * h < h - 0.01) continue;           // over the horizon
    var g = function (t0, w) { return a < t0 ? 0 : Math.exp(-(a - t0) / w); };     // return strokes: a flash flickers
    out.push([f.x, f.y, f.z, f.e * (g(0, 0.07) + 0.7 * g(0.13, 0.05) + 0.85 * g(0.24, 0.08))]);
  }
  _ep.flRate = sec > 9 ? Math.round(n / sec * 60) : 0;                          // only the seconds already received count
  if (out.length > EARTH_FL) out.sort(function (a, b) { return b[3] - a[3]; });
  return out;
}

/* ── Marks over the globe: quakes, storms, volcanoes, the famous satellites ─ */

function _epMarks() {
  var L = _ep.live, D = Math.PI / 180, out = [], add = function (k, o, e) { var c = Math.cos(o.lat * D); out.push(Object.assign({ k: k, v: [c * Math.cos(o.lon * D), c * Math.sin(o.lon * D), Math.sin(o.lat * D)], lat: o.lat, lon: o.lon, t: o.t }, e)); };
  if (L.quakes) L.quakes.list.forEach(function (q) { if (q.mag >= 4) add('quake', q, { mag: q.mag, txt: 'M' + q.mag.toFixed(1), sub: q.place + ', ' + q.km + ' km deep' }); });
  if (L.events) { L.events.storms.forEach(function (s) { add('storm', s, { txt: s.name.replace(/^Tropical Cyclone /, ''), sub: 'Cyclone, winds of ' + s.kmh + ' km/h' }); }); L.events.volcanoes.forEach(function (v) { add('volcano', v, { txt: v.name.split(',')[0], sub: 'Active volcano · ' + v.name }); }); }
  _ep.marks = out;
}
// Point of the globe (Earth-fixed unit vector) → screen, or null when hidden
function _epScreen(v, lift) {
  var V = _renderer._earthView, g = V.group, c = V.U.uCam.value, R = lift || 1;
  if (R === 1 && v[0] * c.x + v[1] * c.y + v[2] * c.z < 1.002) return null;
  var W = V.ball.rotation.z, a = Math.cos(W), b = Math.sin(W), q = _ep.tx || (_ep.tx = new THREE.Vector3());
  q.set((v[0] * a - v[1] * b) * R, (v[0] * b + v[1] * a) * R, v[2] * R * (R === 1 ? 0.99665 : 1)).applyQuaternion(g.quaternion).multiplyScalar(g.scale.x);
  return ws(g.position.x + q.x, g.position.y + q.y, g.position.z + q.z);
}
// Screen → latitude and longitude, or null off the globe
function _epPick(mx, my) {
  var V = _renderer._earthView; if (!V.on) return null;
  var m = _renderer.camera.matrixWorld.elements, k = Math.tan(FOV_RAD / 2), nx = (mx / W * 2 - 1) * k * W / H, ny = (1 - my / H * 2) * k, c = V.U.uCam.value;
  var d = new THREE.Vector3(m[0] * nx + m[4] * ny - m[8], m[1] * nx + m[5] * ny - m[9], m[2] * nx + m[6] * ny - m[10]).normalize().applyQuaternion(V.group.quaternion.clone().invert());
  var w = V.ball.rotation.z, a = Math.cos(w), b = Math.sin(w); d.set(d.x * a + d.y * b, -d.x * b + d.y * a, d.z);
  var f = 1.0033640898, A = d.x * d.x + d.y * d.y + d.z * d.z * f * f, B = c.x * d.x + c.y * d.y + c.z * d.z * f * f, C = c.x * c.x + c.y * c.y + c.z * c.z * f * f - 1, q = B * B - A * C;
  if (q < 0) return null; var t = (-B - Math.sqrt(q)) / A; if (t < 0) return null;
  var g = EarthPhysics.geodetic((c.x + d.x * t) * EP_R, (c.y + d.y * t) * EP_R, (c.z + d.z * t) * EP_R); return { lat: g.lat, lon: g.lon };
}
// Nearest satellite to a pixel: 17,000 projections, so only a few times a second
function _satPick(mx, my, r) {
  var P = _ep.P, V = _ep.V, sv = _renderer._satView; if (!P || !sv.group.visible || sv.U.uShow.value < 0.3) return -1;
  sv.group.updateMatrixWorld(); var a = _renderer.getVPMatrix(), b = sv.group.matrixWorld.elements, M = [], c = sv.U.uCam.value, cc = c.dot(c) - 40576896, dt = (_epMs(state.simTime) - _ep.t0) / 1000, best = -1, bd = r * r;
  for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) { var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; M[i * 4 + j] = s; }
  for (var n = 0, o = 0; n < _ep.kind.length; n++, o += 3) {
    var kd = _ep.kind[n]; if (kd < 0 || !_ep.on[kd]) continue;
    var x = P[o] + V[o] * dt, y = P[o + 1] + V[o + 1] * dt, z = P[o + 2] + V[o + 2] * dt, w = M[3] * x + M[7] * y + M[11] * z + M[15]; if (!(w > 0) || !P[o]) continue;
    var sx = ((M[0] * x + M[4] * y + M[8] * z + M[12]) / w * 0.5 + 0.5) * W - mx; if (sx > r || sx < -r) continue;
    var sy = (0.5 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w * 0.5) * H - my, d2 = sx * sx + sy * sy - (kd === 0 ? 40 : 0); if (d2 > bd) continue;
    var dx = x - c.x, dy = y - c.y, dz = z - c.z, L = Math.hypot(dx, dy, dz), B = (c.x * dx + c.y * dy + c.z * dz) / L, q = B * B - cc; if (B < 0 && q > 0 && -B - Math.sqrt(q) < L) continue;
    bd = d2; best = n;
  }
  return best;
}
// One click: the named satellites, or any other one that is not in front of the
// globe (with 17,000 of them a click on the ground would always hit one; the
// ground answers with its weather). Two clicks: whichever is highlighted.
function _epHit(mx, my, dbl) {
  var tg = _epSat(); if (tg && state.cam.dist * EP_AU < 3) return null;
  for (var id in _ep.star) { var i = _ep.star[id], s = (!tg || tg.idx !== i) && _frame.sats && _frame.sats.show && _epSeen(i); if (s && Math.hypot(s.x - mx, s.y - my) < 13) return _satTarget(i); }
  if (!dbl && _epPick(mx, my)) return null;
  var n = _satPick(mx, my, 10); return n >= 0 && (!tg || tg.idx !== n) ? _satTarget(n) : null;
}

var _epTags = [];                                            // the boxes of this frame's tags: x0, y0, x1, y1
function _epTag(g, x, y, txt, col, strong) {
  g.font = (strong ? '550 13px' : '12px') + ' "Archivo", sans-serif'; var w = g.measureText(txt).width; _epTags.push([x - 3, y - 9, x + w + 3, y + 4]);
  g.fillStyle = 'rgba(4,7,14,0.62)'; g.fillRect(x - 3, y - 9, w + 6, 13); g.fillStyle = col; g.fillText(txt, x, y + 1);
}
function _earthLabels(g) {
  if (!_epActive() || !_renderer._earthView.on || _exitAnim) { _epPinHide(); return; }
  var ms = _epMs(state.simTime), tg = _epSat(), deep = tg && state.cam.dist * EP_AU < 60, now = performance.now(), hot = null;
  g.save(); g.lineWidth = 1.2;
  if (_ep.events && !deep && _epNow()) _ep.marks.forEach(function (m) {
    var s = _epScreen(m.v); if (!s) return; var over = Math.hypot(s.x - _mouseX, s.y - _mouseY) < 9; if (over) hot = { m: m, s: s };
    if (m.k === 'quake') {
      var age = (ms - m.t) / 3600e3; if (age < 0 || age > 26) return; var r = 2 + (m.mag - 3.5) * 2.2, a = Math.max(0.35, 1 - age / 24);
      g.strokeStyle = 'rgba(255,120,72,' + a + ')'; g.beginPath(); g.arc(s.x, s.y, r, 0, 6.2832); g.stroke();
      if (age < 3 || m.mag >= 5.5) { var q = (now / 1600) % 1; g.strokeStyle = 'rgba(255,120,72,' + (0.7 * (1 - q) * a) + ')'; g.beginPath(); g.arc(s.x, s.y, r + q * (8 + m.mag * 2), 0, 6.2832); g.stroke(); }
      if (m.mag >= 5) _epTag(g, s.x + r + 6, s.y + 3, m.txt, 'rgba(255,170,130,0.95)');
    } else if (m.k === 'storm') {
      g.strokeStyle = 'rgba(255,86,120,0.95)'; g.beginPath(); g.arc(s.x, s.y, 5, 0, 6.2832); g.moveTo(s.x + 5, s.y); g.quadraticCurveTo(s.x + 6, s.y - 9, s.x - 3, s.y - 10); g.moveTo(s.x - 5, s.y); g.quadraticCurveTo(s.x - 6, s.y + 9, s.x + 3, s.y + 10); g.stroke();
      _epTag(g, s.x + 12, s.y + 3, m.txt, 'rgba(255,150,170,0.98)', true);
    } else { g.fillStyle = 'rgba(255,196,92,0.9)'; g.beginPath(); g.moveTo(s.x, s.y - 5); g.lineTo(s.x + 4.5, s.y + 3.5); g.lineTo(s.x - 4.5, s.y + 3.5); g.closePath(); g.fill(); }
  });
  if (_ep.cat && _frame.sats && _frame.sats.show && !deep) {
    Object.keys(_ep.star).forEach(function (id) {
      var i = _ep.star[id]; if (tg && tg.idx === i && state.cam.dist * EP_AU < 200) return; var s = _epSeen(i); if (!s) return;
      g.strokeStyle = 'rgba(255,255,255,0.9)'; g.strokeRect(s.x - 5, s.y - 5, 10, 10); _epTag(g, s.x + 10, s.y + 3, EP_STARS[id], '#ffffff', true);
    });
    if (now - _ep.hovT > 90 && matchMedia('(hover: hover)').matches) { _ep.hovT = now; var h = _satPick(_mouseX, _mouseY, 9); _ep.hover = h >= 0 && !EP_STARS[_ep.cat.id[h]] ? h : null; }
    if (_ep.hover != null) { var q = _epSeen(_ep.hover); if (q) { g.strokeStyle = 'rgba(140,215,255,0.95)'; g.beginPath(); g.arc(q.x, q.y, 6, 0, 6.2832); g.stroke(); _epTag(g, q.x + 11, q.y + 3, _ep.cat.name[_ep.hover], 'rgba(190,232,255,0.98)', true); } }
  }
  if (hot) { _epTag(g, hot.s.x + 12, hot.s.y + 16, hot.m.sub, 'rgba(235,240,255,0.95)'); }
  g.restore(); _epPinPlace();
}
function _epSeen(i) {
  var s = i === (_epSat() || {}).idx ? _satState(i, state.simTime) : null, e = _frame.planets[2], r;
  if (s) r = s.r; else { var q = satAt(_satRec(i), _epMs(state.simTime)); if (!q) return null; r = _temeEcl(q.position, _epSpin(state.simTime)); }
  var c = _renderer.camera.position, cx = (c.x - e.x) * EP_AU, cy = (c.y - e.y) * EP_AU, cz = (c.z - (e.z || 0)) * EP_AU, dx = r[0] - cx, dy = r[1] - cy, dz = r[2] - cz, L = Math.hypot(dx, dy, dz), B = (cx * dx + cy * dy + cz * dz) / L, d = B * B - (cx * cx + cy * cy + cz * cz) + 40576896;
  if (B < 0 && d > 0 && -B - Math.sqrt(d) < L) return null;
  return ws(e.x + r[0] / EP_AU, e.y + r[1] / EP_AU, (e.z || 0) + r[2] / EP_AU);
}

/* ── Weather where you click ─────────────────────────────────────────────── */

function _epPin(mx, my) {
  if (!_epEarth()) return false; var p = _epPick(mx, my); if (!p) { _epPinHide(true); return false; }
  var D = Math.PI / 180, c = Math.cos(p.lat * D), box = document.getElementById('earth-pin');
  _ep.pin = { lat: p.lat, lon: p.lon, v: [c * Math.cos(p.lon * D), c * Math.sin(p.lon * D), Math.sin(p.lat * D)] };
  var pos = Math.abs(p.lat).toFixed(2) + '° ' + (p.lat >= 0 ? 'N' : 'S') + ', ' + Math.abs(p.lon).toFixed(2) + '° ' + (p.lon >= 0 ? 'E' : 'W');
  box.innerHTML = '<header>' + pos + '</header><p class="ep-load">Reading the weather…</p>'; box.hidden = false;
  var me = _ep.pin;
  fetch('/api/earth/at?lat=' + p.lat.toFixed(3) + '&lon=' + p.lon.toFixed(3)).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (w) {
    if (_ep.pin !== me) return;
    var T = w.t2m - 273.15, kmh = Math.hypot(w.u10, w.v10) * 3.6, dir = (Math.atan2(-w.u10, -w.v10) / D + 360) % 360, names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], cloud = 100 * (1 - (1 - w.low / 100) * (1 - w.mid / 100) * (1 - w.high / 100)), fl = EarthPhysics.feelsLike(T, w.rh, kmh);
    var local = new Date(Date.now() + p.lon / 15 * 3600e3).toISOString().slice(11, 16), wet = w.rain >= 0.1;
    box.innerHTML = '<header>' + pos + '</header><p class="ep-big">' + T.toFixed(0) + '°C<small>feels ' + fl.toFixed(0) + '°</small></p>' +
      _magRow('Sky', wet ? (w.snowing > 0.5 ? 'snow, ' : 'rain, ') + w.rain.toFixed(1) + ' mm/h' : cloud > 85 ? 'overcast' : cloud > 45 ? 'cloudy' : cloud > 12 ? 'few clouds' : 'clear') +
      _magRow('Wind', kmh.toFixed(0) + ' km/h from ' + names[Math.round(dir / 45) % 8]) + _magRow('Humidity', w.rh.toFixed(0) + '%') + _magRow('Pressure', w.mslp.toFixed(0) + ' hPa') +
      (w.snow > 0.01 ? _magRow('Snow on the ground', (w.snow * 100).toFixed(0) + ' cm') : '') + (w.ice > 0.05 ? _magRow('Sea ice', (w.ice * 100).toFixed(0) + '%') : '') + _magRow('Solar time', local) + '<p class="ep-src">GFS model, valid ' + new Date(w.t).toISOString().slice(11, 16) + ' UTC</p>';
  }).catch(function () { if (_ep.pin === me) box.innerHTML = '<header>' + pos + '</header><p class="ep-load">Weather is still loading on the server. Try again in a few seconds.</p>'; });
  return true;
}
function _epPinPlace() {
  var b = document.getElementById('earth-pin'); if (!_ep.pin || !_epEarth()) { if (!b.hidden) b.hidden = true; return; }
  var s = _epScreen(_ep.pin.v); b.style.visibility = s ? '' : 'hidden'; if (!s) return;
  var g = _renderer.octx; g.save(); g.strokeStyle = '#fff'; g.fillStyle = 'rgba(88,208,255,0.95)'; g.lineWidth = 1.4; g.beginPath(); g.arc(s.x, s.y, 4, 0, 6.2832); g.fill(); g.stroke(); g.restore();
  var w = b.offsetWidth, h = b.offsetHeight, x = s.x + 16 + w > W - 8 ? s.x - w - 16 : s.x + 16, low = H, y = Math.max(8, Math.min(low - h - 8, s.y - 24)); b.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
}
function _epPinHide(drop) { if (drop) _ep.pin = null; var b = document.getElementById('earth-pin'); if (b && !b.hidden) b.hidden = true; }

/* ── Panel ───────────────────────────────────────────────────────────────── */

function _epAgo(t) { var m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'now' : m < 90 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; }
function _epUtc(t) { return new Date(t).toISOString().slice(11, 16) + ' UTC'; }
function _epNotice() {
  var tg = _epSat();
  if (tg) return tg.id === 25544 ? (_issUseNasa(state.simTime) ? 'Trajectory and 3D model from NASA' : 'Tracking data from ' + _epAgo(_ep.cat.epoch[tg.idx]) + ', 3D model from NASA') : 'The orbit is real, the shape is generic';
  if (!_epNow()) return 'Clouds and weather are the latest known, not from this date';
  var L = _ep.live; return L && L.clouds ? 'Clouds seen by satellites at ' + _epUtc(L.clouds.t) : null;
}
function _epHud(force) {
  var box = document.getElementById('fh-live'); if (!box) return; var on = _epActive(), now = performance.now();
  if (box.hidden === on) { box.hidden = !on; force = true; _container.classList.toggle('earth-on', on); if (!on) { _container.classList.remove('sat-on'); return; } }
  if (!on || (!force && now - _ep.hud < 1000)) return; _ep.hud = now;
  var tg = _epSat(), L = _ep.live || {}, rows = '', live = _epNow();
  _container.classList.toggle('sat-on', !!tg);
  document.getElementById('fh-live-earth').hidden = !!tg; document.getElementById('fh-iss-btn').hidden = !!(tg && tg.id === 25544);
  if (tg) {
    if (tg.id === 25544 && tg.J) rows += _magRow('Solar panels', 'α ' + Math.round(((tg.J.alpha * 57.2958) % 360 + 360) % 360) + '°, β ' + Math.round(((tg.J.beta * 57.2958) % 360 + 360) % 360) + '°');
    var e = tg.lit == null ? 0 : _epNextEdge(tg); if (e) rows += _magRow(tg.lit > 0.5 ? 'Sunset in' : 'Sunrise in', e < 90 ? Math.round(e) + ' s' : Math.round(e / 60) + ' min');
    if (tg.orbit) rows += _magRow('Orbit', Math.round(tg.orbit.peri).toLocaleString('en-US') + ' to ' + Math.round(tg.orbit.apo).toLocaleString('en-US') + ' km');
  } else {
    rows += _magRow('Clouds', !L.clouds ? 'loading…' : live ? _epAgo(L.clouds.t) + ', moved to now' : 'picture of ' + _epUtc(L.clouds.t)); 
    rows += _magRow('Lightning', !live ? '—' : _ep.flRate ? _ep.flRate.toLocaleString('en-US') + ' a minute' : _ep.fl.length || !_ep.flLast ? 'loading…' : 'none');
    if (L.quakes) { var q = L.quakes.list.filter(function (x) { return x.mag >= 4; }), M = q.reduce(function (a, x) { return Math.max(a, x.mag); }, 0); rows += _magRow('Earthquakes, 24 h', q.length + (M ? ', up to M' + M.toFixed(1) : '')); }
    rows += _magRow('Satellites', _ep.cat ? _ep.cat.id.length.toLocaleString('en-US') + ' active' : 'loading…');
    if (L.aurora) rows += _magRow('Aurora', L.aurora.peak < 10 ? 'quiet' : 'up to ' + L.aurora.peak + '%');
    if (L.meteors) rows += _magRow('Shooting stars', L.meteors.count.toLocaleString('en-US') + ' in 24 h');
    rows += _magRow('Weather model', L.weather ? 'GFS, ' + _epUtc(L.weather.t) : 'loading…');
  }
  document.getElementById('fh-live-rows').innerHTML = rows; _refreshReprNotice();
}
// Seconds until the satellite crosses the edge of the Earth's shadow
function _epNextEdge(tg) {
  if (tg.edge && tg.edge.t > state.simTime && tg.edge.lit === (tg.lit > 0.5)) return (tg.edge.t - state.simTime) * 86400;
  var p = orbitPos(PLANETS[2], state.simTime), D = Math.hypot(p.x, p.y, p.z || 0), u = [-p.x / D, -p.y / D, -(p.z || 0) / D], was = tg.lit > 0.5, m = _ep.memo; tg.edge = null;
  for (var s = 20; s < 7200; s += 20) { var q = _satState(tg.idx, state.simTime + s / 86400); if (!q) break; if ((EarthPhysics.sunlight(q.r, u) > 0.5) !== was) { tg.edge = { t: state.simTime + s / 86400, lit: was }; break; } }
  _ep.memo = m; return tg.edge ? (tg.edge.t - state.simTime) * 86400 : 0;
}
function _epFocusHud(t) {                                         // the three rows at the top of the panel
  var tg = _epSat();
  if (!tg) { _fhVelK.textContent = 'Speed'; _fhVel.textContent = _speedKms(_focusTargetPos, t).toFixed(1) + ' km/s'; _fhSunK.textContent = 'From the Sun'; var p = orbitPos(PLANETS[2], t); _fhSun.textContent = Math.hypot(p.x, p.y, p.z || 0).toFixed(3) + ' AU'; _fhEarthK.textContent = 'Altitude'; _fhEarth.textContent = Math.round((state.cam.dist - REAL_RADIUS_AU.earth) * EP_AU).toLocaleString('en-US') + ' km'; return; }
  var s = _satState(tg.idx, t); if (!s) { _fhVel.textContent = _fhSun.textContent = _fhEarth.textContent = 'no data for this date'; return; }
  var W = iauSpin('earth', SIM_EPOCH_D_TT + t), F = _ep.F || (_ep.F = iauPoleFrame('earth', SIM_EPOCH_D_TT)), dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }, x = dot(s.r, F.node), y = dot(s.r, F.east), z = dot(s.r, F.pole);
  var g = EarthPhysics.geodetic(x * Math.cos(W) + y * Math.sin(W), -x * Math.sin(W) + y * Math.cos(W), z);
  _fhVelK.textContent = 'Speed'; _fhVel.textContent = Math.hypot(s.v[0], s.v[1], s.v[2]).toFixed(2) + ' km/s, ' + (tg.lit > 0.98 ? 'sunlit' : tg.lit > 0.02 ? 'at the edge' : 'in shadow');
  _fhSunK.textContent = 'Altitude'; _fhSun.textContent = g.h.toFixed(1) + ' km';
  _fhEarthK.textContent = 'Over'; _fhEarth.textContent = Math.abs(g.lat).toFixed(2) + '° ' + (g.lat >= 0 ? 'N' : 'S') + ', ' + Math.abs(g.lon).toFixed(2) + '° ' + (g.lon >= 0 ? 'E' : 'W');
}
function _epLayer(n) {
  _ep.layer = n; _renderer._earthView.setLayer(n); var K = [null, 'temp', 'rain', 'wind'][n], box = document.getElementById('fh-live-scale'); box.hidden = !K;
  document.querySelectorAll('#fh-live-layers button').forEach(function (b, i) { b.classList.toggle('on', i === n); b.setAttribute('aria-pressed', i === n); });
  if (!K) return; var S = EARTH_SCALES[K];
  box.innerHTML = '<i style="background:linear-gradient(90deg,' + S.stops.map(function (s) { return s[1] + ' ' + s[0] * 100 + '%'; }).join(',') + ')"></i><span>' + ({ temp: ['−30°', '12°', '55 °C'], rain: ['0', '5', '25 mm/h'], wind: ['0', '65', '130 km/h'] })[K].join('</span><span>') + '</span>';
}
function _epFires() {
  var f = _ep.live && _ep.live.fires; if (!_ep.fires || !f) { _renderer._earthView.setFires(null); return; }
  if (_ep.fireFile === f.file) return; _ep.fireFile = f.file;
  fetch('/api/earth/file/' + f.file).then(function (r) { return r.json(); }).then(function (L) { if (_ep.fires) _renderer._earthView.setFires(L); }).catch(function () { _ep.fireFile = null; });
}

document.addEventListener('DOMContentLoaded', function () {
  var row = document.getElementById('fh-live-layers'), tog = document.getElementById('fh-live-show'); if (!row) return;
  var chip = function (box, txt, on, fn, title) { var b = document.createElement('button'); b.type = 'button'; b.textContent = txt; if (title) b.title = title; b.classList.toggle('on', !!on); b.setAttribute('aria-pressed', !!on); b.addEventListener('click', function () { fn(b); b.blur(); }); box.appendChild(b); return b; };
  var flip = function (b, v) { b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); };
  EP_LAYERS.forEach(function (l, i) { chip(row, l[1], i === 0, function () { _epLayer(i); }); });
  chip(tog, 'Satellites', true, function (b) { _ep.sats = !_ep.sats; flip(b, _ep.sats); });
  chip(tog, 'Which ones', false, function (b) { var k = document.getElementById('fh-live-kinds'); k.hidden = !k.hidden; flip(b, !k.hidden); }, 'Choose satellite groups');
  chip(tog, 'Quakes and storms', true, function (b) { _ep.events = !_ep.events; flip(b, _ep.events); }, 'Earthquakes, cyclones and volcanoes');
  chip(tog, 'Shooting stars', true, function (b) { _ev.showMet = !_ev.showMet; flip(b, _ev.showMet); }, 'Shooting stars recorded by cameras in the last 24 hours');
  chip(tog, 'Fires', false, function (b) { _ep.fires = !_ep.fires; flip(b, _ep.fires); _ep.fireFile = null; _epFires(); }, 'Fires seen from space in the last 24 hours');
  var kinds = document.getElementById('fh-live-kinds');
  SAT_KINDS.forEach(function (k, i) { var b = chip(kinds, k.name, true, function () { _ep.on[i] = _ep.on[i] ? 0 : 1; flip(b, !!_ep.on[i]); }); b.style.setProperty('--dot', k.col); });
  document.getElementById('fh-iss-btn').addEventListener('click', function () { this.blur(); _satFocusId(25544); });
});
