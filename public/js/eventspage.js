// ─── Live events: eclipses, meteors, asteroids passing, planets ─────────────
// Classic script loaded before the page's own (page globals only at call time).
// The list comes from /api/events; this file shows it with a countdown, and turns
// an event into a scene: right day, right place, clock running through it.
//
// Two kinds of shooting stars are drawn over the Earth: the ones that cameras
// recorded in the last day (real ones, each at its own time of day), and, while a
// meteor shower is on stage, an illustration of the stream that causes it.

var EV_DAY = 864e5, EV_AU = 149597870.7;
var EV_GROUPS = [['', 'All'], ['ecl', 'Eclipses'], ['shower', 'Meteors'], ['ast', 'Asteroids'], ['sky', 'Moon and planets']];
var EV_COL = { solar: '#ffb347', lunar: '#ff6b4a', shower: '#8fe3ff', ast: '#ff8fa3', phase: '#dfe6f5', conj: '#c9a4ff', opp: '#ffd98a', elong: '#ffd98a', season: '#8ef0b0', apsis: '#8ef0b0', fireball: '#ffcf6b' };

var _ev = { list: [], at: 0, asked: 0, open: false, group: '', all: false, cur: null, keep: null, hud: 0, track: null, me: null, local: null, sim: [], simT: 0, met: null, metFile: null, metI: 0, metT: 0, born: [], showMet: true, want: null, rate: 1, hold: 0 };
try { _ev.me = JSON.parse(localStorage.getItem('neoradar.me') || 'null'); } catch (e) { /* storage blocked */ }

function _evGroup(e) { return e.k === 'solar' || e.k === 'lunar' ? 'ecl' : e.k === 'shower' ? 'shower' : e.k === 'ast' ? 'ast' : 'sky'; }
function _evFmt(t, o) { return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: _selectedTz }, o)).format(new Date(t)); }
function _evDate(t) { var y = new Date(t).getUTCFullYear() !== new Date().getUTCFullYear(); return _evFmt(t, y && t - Date.now() > 200 * EV_DAY ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }) + ', ' + _evFmt(t, { hour: '2-digit', minute: '2-digit' }); }
function _evIn(t) {
  var s = (t - Date.now()) / 1000, a = Math.abs(s), txt = a < 3600 ? Math.max(1, Math.round(a / 60)) + ' min' : a < 36 * 3600 ? Math.floor(a / 3600) + ' h ' + String(Math.floor(a % 3600 / 60)).padStart(2, '0') + ' min' : a < 60 * 86400 ? Math.floor(a / 86400) + ' d ' + Math.floor(a % 86400 / 3600) + ' h' : a < 700 * 86400 ? Math.round(a / 86400 / 30.44) + ' months' : (a / 86400 / 365.25).toFixed(1) + ' years';
  return s > 0 ? 'in ' + txt : txt + ' ago';
}
function _evOn(e, now) { return e.k === 'shower' ? Math.abs(now - e.t) < 0.75 * EV_DAY : now >= e.t0 && now <= e.t1; }

/* ── The list ────────────────────────────────────────────────────────────── */

// The pass of the decade comes from the radar's own trajectory, not from the server's list
function _evOwn(L) {
  var n = NEOS.find(function (x) { return x.id === '99942'; }); if (!n || !n.t || n.t < Date.now() - EV_DAY || L.some(function (e) { return e.id === 'apophis-2029'; })) return L;
  return L.concat([{ id: 'apophis-2029', k: 'ast', own: true, des: '99942', title: 'Apophis passes the Earth', sub: 'Closer than the TV satellites, and bright enough to see without a telescope', t: n.t, t0: n.t - 3 * 36e5, t1: n.t + 3 * 36e5, km: n.km, v: 7.4, w: 4 }]).sort(function (a, b) { return a.t - b.t; });
}

function _evFetch() {
  if (Date.now() - _ev.asked < 20e3 || (Date.now() - _ev.at < 30 * 60e3) || document.hidden) return; _ev.asked = Date.now();
  fetch('/api/events').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (!j) return; _ev.list = _evOwn(j.list); _ev.at = j.asteroidsAt ? Date.now() : Date.now() - 29.5 * 60e3; _evPill(); _evRender(); var w = _ev.want; if (w) { _ev.want = null; evGo(w); } }).catch(function () {});
}
function _evHeadline() {
  var now = Date.now(), on = _ev.list.filter(function (e) { return e.w >= 2 && _evOn(e, now); }), next = _ev.list.filter(function (e) { return e.t > now && e.w >= 3 && e.t - now < 45 * EV_DAY; })[0] || _ev.list.filter(function (e) { return e.t > now && e.w >= 2; })[0];
  on.sort(function (a, b) { return b.w - a.w; }); return on[0] ? { e: on[0], now: true } : next ? { e: next, now: false } : null;
}
function _evPill() {                                              // the button on the ruler: what is on now, or the whole list
  var b = document.getElementById('ev-btn'), h = _evHeadline(), on = h && h.now && !_ev.cur; b.classList.toggle('now', !!on); b.style.setProperty('--c', on ? EV_COL[h.e.k] || '#fff' : ''); b.textContent = window.innerWidth < 768 ? 'Events' : on ? h.e.title + ' now' : 'All events';
}
function _evRender() {
  var box = document.getElementById('ev-list'); if (!box || !_ev.open) return; var now = Date.now(), g = _ev.group, L = _ev.list.filter(function (e) { return (!g || _evGroup(e) === g) && (e.w > 0 || g); });
  var row = function (e) {
    var act = e.k === 'shower' && now >= e.t0 && now <= e.t1, on = _evOn(e, now);
    return '<button type="button" class="ev-row' + (e.w >= 3 ? ' big' : '') + (_ev.cur && _ev.cur.id === e.id ? ' cur' : '') + '" data-ev="' + e.id.replace(/"/g, '') + '" style="--c:' + (EV_COL[e.k] || '#fff') + '"><i></i><span class="ev-t">' + e.title + '</span><span class="ev-w">' + (on ? 'now' : _evIn(e.t)) + '</span><span class="ev-s">' + _evDate(e.t) + '. ' + e.sub + (act && !on ? '. Active now' : '') + '</span></button>';
  };
  var on = L.filter(function (e) { return _evOn(e, now); }), soon = L.filter(function (e) { return !_evOn(e, now) && e.t > now; }), lim = g === 'ast' ? 40 : _ev.all ? 200 : 9, big = soon.filter(function (e) { return e.w >= 3; }).slice(0, 5), rest, html = '', own = soon.find(function (e) { return e.own; }); if (own && big.indexOf(own) < 0) big.push(own); rest = soon.filter(function (e) { return big.indexOf(e) < 0; });
  var last = _ep.live && _ep.live.fireballs && _ep.live.fireballs.list[0], met = _ep.live && _ep.live.meteors, liveRows = '';
  if (!g || g === 'shower') {
    if (met) liveRows += '<button type="button" class="ev-row" data-ev="meteors" style="--c:#8fe3ff"><i></i><span class="ev-t">Shooting stars, last 24 hours</span><span class="ev-w">live</span><span class="ev-s">' + met.count.toLocaleString('en-US') + ' recorded by cameras around the world, each in its real place</span></button>';
    if (last) liveRows += '<button type="button" class="ev-row" data-ev="fireball" style="--c:#ffcf6b"><i></i><span class="ev-t">Last big fireball</span><span class="ev-w">' + _evIn(last.t) + '</span><span class="ev-s">' + (last.kt >= 1 ? last.kt.toFixed(1) + ' kilotons' : Math.round(last.kt * 1000) + ' tons of TNT') + ', seen by satellites ' + (last.alt ? Math.round(last.alt) + ' km up' : '') + '</span></button>';
  }
  if (on.length || liveRows) html += '<h3>' + (last && liveRows ? 'Now and lately' : 'Now') + '</h3>' + on.map(row).join('') + liveRows;
  if (big.length) html += '<h3>Big ones ahead</h3>' + big.map(row).join('');
  if (rest.length) html += '<h3>' + (big.length || on.length ? 'Also coming' : 'Coming up') + '</h3>' + rest.slice(0, lim).map(row).join('') + (rest.length > lim ? '<button type="button" class="ev-more">Show all ' + rest.length + '</button>' : '');
  box.innerHTML = html || '<p class="ev-none">Loading the sky…</p>';
}
function _evOpen(v) { _ev.open = v; var p = document.getElementById('ev-panel'), b = document.getElementById('ev-btn'); p.hidden = !v; b.setAttribute('aria-expanded', v); if (v) { popClose('ev-panel'); _evFetch(); _earthFetch(); _evRender(); } }

/* ── On stage ────────────────────────────────────────────────────────────── */

function _evDay(ms) { return (ms / EV_DAY + 2440587.5) - _SIM_EPOCH_JD; }
function _evDir(ra, dec) { var D = Math.PI / 180, c = Math.cos(dec * D), x = c * Math.cos(ra * D), y = c * Math.sin(ra * D), z = Math.sin(dec * D); return [x, _cOb * y + _sOb * z, -_sOb * y + _cOb * z]; }      // equatorial J2000 -> ecliptic
function _evAng(v) { var L = Math.hypot(v[0], v[1], v[2]); return { theta: Math.atan2(v[0], v[1]), phi: Math.max(-1.45, Math.min(1.45, Math.asin(v[2] / L))) }; }
function _evSunDir(t) { var p = orbitPos(PLANETS[2], t); return MoonPhysics.unit([-p.x, -p.y, -(p.z || 0)]); }

/** Puts an event on stage. id: from the list, or "meteors" / "fireball" */
function evGo(id, how) {
  if (id === 'meteors' || id === 'fireball') { evStop(true); _evLive(id); return; }
  if (id === 'apophis-2029') _ev.list = _evOwn(_ev.list); var e = _ev.list.find(function (x) { return x.id === id; }), same = _ev.cur && _ev.cur === e, at = _epMs(state.simTime); if (!e) { _ev.want = id; _evFetch(); return; }
  if (_pilot.active) return; if (!_ev.keep) _ev.keep = { playing: state.playing, daysPerSec: state.daysPerSec, speed: state.speed };
  if (state.showMag) setMagField(false); _tm.glide = null; _tm.v = 0; _ev.cur = e; _ev.ride = !!e.own && how !== 'out'; _ev.track = null; _ev.sim = []; _ev.local = null; _ev.hold = 0; var a = e.t, b = e.t, secs = 0;      // range of the clock, and how long it takes to run
  if (e.k === 'solar') { a = e.t0 + 0.12 * (e.t1 - e.t0); b = e.t1 - 0.12 * (e.t1 - e.t0); if (e.line) { a = e.line[0][0] - 14 * 60e3; b = e.line[e.line.length - 1][0] + 14 * 60e3; } secs = 40; } else if (e.k === 'lunar') { var u = e.umbra || [e.t0, e.t1]; a = u[0] - 12 * 60e3; b = u[1] + 12 * 60e3; secs = 40; } else if (e.k === 'ast') { a = e.t - (_ev.ride ? 0.36 : 1.6) * EV_DAY; b = e.t + (_ev.ride ? 0.36 : 1.6) * EV_DAY; secs = _ev.ride ? 64 : 36; } else if (e.k === 'shower') { a = e.t - 6 * 3600e3; b = e.t + 6 * 3600e3; secs = 120; } else if (e.k === 'conj') { a = e.t - 5 * EV_DAY; b = e.t + 5 * EV_DAY; secs = 26; } else if (e.k === 'season') { a = e.t - 0.5 * EV_DAY; b = e.t + 0.5 * EV_DAY; secs = 40; } else { a = e.t - 3600e3; b = e.t + 3600e3; secs = 7200; }
  _ev.a = a; _ev.b = b; _ev.rate = (b - a) / secs; state.speed = 1; state.playing = true; state.daysPerSec = _ev.rate / EV_DAY; state.simTime = _evDay(e.k === 'shower' || secs > 5000 ? e.t : same && at > a && at < b ? at : a); _ev.play = true; _updateLiveBtn();
  _ev.orient = true; var P = { solar: 'earth', shower: 'earth', season: 'earth', conj: 'earth', ast: 'earth', apsis: 'earth', lunar: 'moon', phase: 'moon' }[e.k], tg;
  if (P === 'moon') tg = { type: 'moon', id: 'moon' }; else if (P === 'earth') tg = { type: 'planet', idx: 2 }; else tg = { type: 'planet', idx: PLANETS.findIndex(function (p) { return p.name === e.a; }) };
  if (_ev.ride) rockRide(); else _focusFromSearch(tg);
  if (_ev.ride) { /* the camera is on the asteroid */ } else if (e.k === 'ast') { _focusDistTarget = Math.min(0.09, e.km * 2.7 / EV_AU + 0.0012); _focusBaseDist = _focusDistTarget; if (e.own) _ev.track = _evPath(e); else fetch('/api/events/track?des=' + encodeURIComponent(e.des)).then(function (r) { return r.ok ? r.json() : null; }).then(function (T) { if (_ev.cur === e) _ev.track = T; }).catch(function () {}); }
  else if (e.k === 'conj') { _focusDistTarget = REAL_RADIUS_AU.earth * 11; _focusBaseDist = _focusDistTarget; } else if (e.k === 'shower') { _focusDistTarget = REAL_RADIUS_AU.earth * (W < H ? 9.5 : 5.6); _focusBaseDist = _focusDistTarget; }
  if (W < 900) _evOpen(false); _evLocal(); _evBar(true); _evRender();
}
// The asteroid from the Earth, km, along the radar's own trajectory; and the straight line it would keep
function _evPath(e) {
  var n = NEOS.find(function (x) { return x.id === e.des; }), T = { t: [], p: [], q: [] }, N = 480, at = function (ms) { var d = _evDay(ms), a = orbitPos(n, d), b = orbitPos(PLANETS[2], d); return [(a.x - b.x) * EV_AU, (a.y - b.y) * EV_AU, ((a.z || 0) - (b.z || 0)) * EV_AU]; };
  for (var i = 0; i <= N; i++) { var s = 2 * i / N - 1, ms = e.t + Math.sign(s) * Math.pow(Math.abs(s), 1.8) * 2.4 * EV_DAY; T.t.push(ms); T.p = T.p.concat(at(ms)); }
  var m0 = e.t - 2.4 * EV_DAY, p0 = at(m0), p1 = at(m0 + 36e5), v = [0, 1, 2].map(function (k) { return (p1[k] - p0[k]) / 36e5; }); for (i = 0; i <= N; i++) for (var k = 0; k < 3; k++) T.q.push(p0[k] + v[k] * (T.t[i] - m0)); return T;
}
function evStop(quiet) {
  if (!_ev.cur) return; if (_rk.ride) { _rk.ride = false; _rk.basis = 0; _rk.L = [0, 0, 0]; } var k = _ev.keep; _ev.cur = null; _ev.orient = false; _ev.track = null; _ev.sim = [];
  if (k) { state.daysPerSec = k.daysPerSec; state.speed = k.speed; state.playing = false; _ev.keep = null; } state.simTime = (Date.now() - _T_SIM_RAF) / 864e5; _updateLiveBtn(); _evBar(true); _evRender(); if (!quiet && state.focusMode && !_exitAnim) { /* the camera stays: only the clock comes back */ }
}
/** Leave the event but stay on its date */
function evLeave() { if (!_ev.cur) return; if (_rk.ride) { _rk.ride = false; _rk.basis = 0; _rk.L = [0, 0, 0]; } _ev.cur = null; _ev.orient = false; _ev.track = null; _ev.sim = []; _ev.keep = null; _evBar(true); _evRender(); }
// Where the camera arrives for the event on stage (null: the body's own first look)
function _evOrient(t, body) {
  var e = _ev.cur; if (_ev.liveOrient && body === 'earth') return _evAng(_ev.liveOrient(t)); if (!e || !_ev.orient) return null; var s = _evSunDir(t), up = [0, 0, 1], mix = function (a, b, k) { return MoonPhysics.unit([0, 1, 2].map(function (i) { return a[i] + b[i] * k; })); };
  if (body === 'moon') { _luAxes(t); return _evAng(MoonPhysics.unit(_lu.earth)); }
  if (e.k === 'solar') return _evAng(mix(s, up, e.line && e.line[e.line.length >> 1][1] < 0 ? -0.30 : 0.42));
  if (e.k === 'shower') { var r = _evDir(e.ra, e.dec), q = MoonPhysics.unit(MoonPhysics.cross(r, Math.abs(r[2]) > 0.9 ? [1, 0, 0] : up)); return _evAng(mix(r, q, 0.85)); }
  if (e.k === 'season') { var c = MoonPhysics.unit(MoonPhysics.cross(s, up)); return _evAng(mix(c, s, 0.35)); }
  if (e.k === 'conj') { var g = function (n) { var p = orbitPos(PLANETS.find(function (x) { return x.name === n; }), t), o = orbitPos(PLANETS[2], t); return MoonPhysics.unit([p.x - o.x, p.y - o.y, (p.z || 0) - (o.z || 0)]); }, m = mix(g(e.a), g(e.b), 1); return _evAng(mix(m.map(function (v) { return -v; }), up, 0.10)); }
  if (e.k === 'ast') return _evAng(mix(s, up, 1.6)); return null;
}
function _evLive(id) {
  var last = _ep.live && _ep.live.fireballs && _ep.live.fireballs.list[0], night = function (t) { var s = _evSunDir(t); return MoonPhysics.unit([-s[0] * 0.8 - s[1] * 0.5, -s[1] * 0.8 + s[0] * 0.5, 0.42]); };
  _ev.showMet = true; _ev.liveOrient = id === 'fireball' && last ? function (t) { return _evGround(last.lat, last.lon, t); } : night; if (id === 'fireball' && last) _ev.mark = last; state.playing = false; _updateLiveBtn(); _focusFromSearch({ type: 'planet', idx: 2 }); setTimeout(function () { _ev.liveOrient = null; }, 2500); if (W < 900) _evOpen(false);
}
// Direction of a place of the Earth, scene axes
function _evGround(lat, lon, t) { var F = _ep.F || (_ep.F = iauPoleFrame('earth', SIM_EPOCH_D_TT)), W0 = iauSpin('earth', SIM_EPOCH_D_TT + t), D = Math.PI / 180, l = lon * D + W0, c = Math.cos(lat * D); return [0, 1, 2].map(function (k) { return c * (Math.cos(l) * F.node[k] + Math.sin(l) * F.east[k]) + Math.sin(lat * D) * F.pole[k]; }); }

/* ── From where you are ──────────────────────────────────────────────────── */

function _evAsk() {
  if (_ev.me) { _ev.me = null; try { localStorage.removeItem('neoradar.me'); } catch (e) { /* fine */ } _evLocal(); _evBar(true); return; }
  if (!navigator.geolocation) return; navigator.geolocation.getCurrentPosition(function (p) { _ev.me = { lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2) }; try { localStorage.setItem('neoradar.me', JSON.stringify(_ev.me)); } catch (e) { /* fine */ } _evLocal(); _evBar(true); }, function () { _ev.local = 'Your browser did not share a location.'; _evBar(true); }, { maximumAge: 36e5, timeout: 12000 });
}
function _evCompass(az) { return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(az / 45) % 8]; }
function _evLocal() {
  var e = _ev.cur, m = _ev.me; _ev.local = null; if (!e || !m) return; var A = Astronomy, O = new A.Observer(m.lat, m.lon, 0), T = function (t) { return A.MakeTime(new Date(t)); }, hm = function (x) { return _evFmt(x, { hour: '2-digit', minute: '2-digit' }); };
  var up = function (body, t) { var q = A.Equator(body, T(t), O, true, true); return A.Horizon(T(t), O, q.ra, q.dec, 'normal'); };
  if (e.k === 'solar') { var s = A.SearchLocalSolarEclipse(T(e.t0 - EV_DAY), O), pk = s.peak.time.date.getTime(); if (pk < e.t0 || pk > e.t1) _ev.local = 'Not visible from where you are.'; else if (s.peak.altitude < 0 && s.partial_begin.altitude < 0 && s.partial_end.altitude < 0) _ev.local = 'Below your horizon.'; else _ev.local = 'From where you are: ' + (s.kind === 'partial' ? Math.round(s.obscuration * 100) + '% of the Sun covered' : s.kind + '!') + ' at ' + hm(pk) + ', from ' + hm(s.partial_begin.time.date) + ' to ' + hm(s.partial_end.time.date) + '.'; }
  else if (e.k === 'lunar') { var h = up(A.Body.Moon, e.t); _ev.local = h.altitude > 0 ? 'From where you are: ' + Math.round(h.altitude) + '° up in the ' + _evCompass(h.azimuth) + ' at ' + hm(e.t) + '.' : 'The Moon is below your horizon at the best moment.'; }
  else if (e.own) {
    var n = NEOS.find(function (x) { return x.id === e.des; }), top = null; for (var y = e.t - 30 * 36e5; y <= e.t + 12 * 36e5; y += 6e5) {
      if (up(A.Body.Sun, y).altitude > -7) continue; var dd = _evDay(y), q1 = orbitPos(n, dd), q2 = orbitPos(PLANETS[2], dd), g = [q1.x - q2.x, q1.y - q2.y, (q1.z || 0) - (q2.z || 0)], tt = T(y), ob = A.ObserverVector(tt, O, false), w = [g[0] - ob.x, _cOb * g[1] - _sOb * g[2] - ob.y, _sOb * g[1] + _cOb * g[2] - ob.z];
      var hz = A.RotateVector(A.Rotation_EQJ_HOR(tt, O), new A.Vector(w[0], w[1], w[2], tt)), dl = Math.hypot(w[0], w[1], w[2]), al = Math.asin(hz.z / dl) * 57.29577951, rs = Math.hypot(q1.x, q1.y, q1.z || 0), re = Math.hypot(q2.x, q2.y, q2.z || 0), ph = Math.acos(Math.max(-1, Math.min(1, (rs * rs + dl * dl - re * re) / (2 * rs * dl)))), hf = Math.tan(ph / 2), mg = 19.1 + 5 * Math.log10(rs * dl) - 2.5 * Math.log10(0.76 * Math.exp(-3.33 * Math.pow(hf, 0.63)) + 0.24 * Math.exp(-1.87 * Math.pow(hf, 1.22)));
      if (al > 8 && (!top || mg < top.m)) top = { m: mg, a: al, z: (Math.atan2(-hz.y, hz.x) * 57.29577951 + 360) % 360, t: y };
    }
    _ev.local = !top || top.m > 9 ? 'From where you are it stays too low while the sky is dark.' : 'From where you are: ' + Math.round(top.a) + '° up in the ' + _evCompass(top.z) + ' at ' + hm(top.t) + ', magnitude ' + top.m.toFixed(1) + (top.m < 4.6 ? '. You can see it move without a telescope.' : top.m < 6 ? ', just visible in a dark sky.' : ', for binoculars.');
  }
  else if (e.k === 'shower') { var best = null; for (var x = e.t - 12 * 36e5; x <= e.t + 12 * 36e5; x += 9e5) { if (up(A.Body.Sun, x).altitude > -12) continue; var r = A.Horizon(T(x), O, e.ra / 15, e.dec, 'normal'); if (!best || r.altitude > best.a) best = { a: r.altitude, z: r.azimuth, t: x }; } _ev.local = !best || best.a < 2 ? 'From where you are the stream stays too low while the sky is dark.' : 'From where you are: best around ' + hm(best.t) + ', coming from the ' + _evCompass(best.z) + ', up to ' + Math.max(1, Math.round(e.zhr * Math.sin(best.a * Math.PI / 180))) + ' an hour in a dark sky.'; }
}

/* ── Bar at the bottom ───────────────────────────────────────────────────── */

function _evBar(force) {
  var b = document.getElementById('ev-bar'); if (!b) return; var e = _ev.cur; if (b.hidden === !!e) { b.hidden = !e; _container.classList.toggle('ev-on', !!e); force = true; _evPill(); } _container.classList.toggle('riding', !!(e && _ev.ride)); _container.classList.toggle('ev-own', !!(e && e.own)); if (!e || !force) return;
  var h = document.getElementById('ev-bar-t'); h.textContent = e.title; hudFit(h); document.getElementById('ev-bar-c').textContent = _evDate(e.t) + ', ' + _evIn(e.t);
  document.getElementById('ev-bar-l').textContent = _ev.local || (e.own && window.innerWidth < 768 ? (_ev.ride ? 'Shape from radar, the ground is drawn.' : 'The dashed line is where it would go without our gravity.') : e.k === 'shower' ? 'Directions and speeds are real, the number of meteors is not. Moon ' + e.moon + '% lit that night.' : e.own ? 'It passes at ' + e.v + ' km/s, ' + hudKmWords(e.km) + ' from the center of the Earth, closer than the TV satellites.' + (_ev.ride ? ' The ground is an illustration: no probe has been there yet.' : ' The dashed line is where it would go without our gravity.') : e.k === 'ast' ? 'It passes at ' + e.v + ' km/s, ' + hudKmWords(e.km) + ' from the center of the Earth. Path from JPL Horizons.' : e.sub + '.');
  var me = document.getElementById('ev-me'); me.hidden = !(e.own || e.k === 'solar' || e.k === 'lunar' || e.k === 'shower'); var ri = document.getElementById('ev-ride'); ri.hidden = !e.own; ri.textContent = _ev.ride ? 'See it from outside' : 'Ride on Apophis'; me.classList.toggle('set', !!_ev.me); me.textContent = _ev.me ? 'Forget my location' : 'What will I see from here?'; document.getElementById('ev-peak').hidden = !_tmRanged(e);
}

/* ── Per frame ───────────────────────────────────────────────────────────── */

function _evTick(dt, t) {
  if (_ev.at === 0 ? performance.now() > 5000 : true) _evFetch(); var e = _ev.cur; state.evAst = !!(e && e.k === 'ast');
  if (e) {
    if (!state.playing || (!state.focusTarget && !_exitAnim)) { evStop(true); return; }                       // LIVE pressed, or the focus left
    var ms = _epMs(t); state.daysPerSec = _ev.play && !(_ev.hold > 0) ? _ev.rate / EV_DAY : 1e-9;
    if (_ev.play && ms > _ev.b) { state.simTime = _evDay(_ev.b); _ev.hold += dt; if (_ev.hold > 2.5) { _ev.hold = 0; state.simTime = _evDay(_ev.a); } }
    if (e.k === 'shower') _evStream(dt, t, e);
  }
  _evMeteors(dt, t); _evBar();
  if (_ev.pil !== _pilot.active) { _ev.pil = _pilot.active; if (_ev.pil && _ev.open) _evOpen(false); }
  if (performance.now() - (_ev.pillAt || 0) > 15e3) { _ev.pillAt = performance.now(); _evPill(); _evRender(); }
}
// The stream of a shower: grains on parallel paths, at their real angle
function _evStream(dt, t, e) {
  var n = Math.round(90 + 150 * Math.min(1, e.zhr / 120)), L = _ev.sim, r = _evDir(e.ra, e.dec), a = MoonPhysics.unit(MoonPhysics.cross(r, Math.abs(r[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), b = MoonPhysics.cross(r, a); _ev.r = r; _ev.ab = [a, b];
  while (L.length < n) { var q = Math.sqrt(Math.random()) * 2.1, w = Math.random() * 6.2832, x = q * Math.cos(w), y = q * Math.sin(w), hit = q * q < 1.03 ? Math.sqrt(1.03 - q * q) : -9; L.push({ x: x, y: y, s: 4.5 * Math.random() + (L.length > n * 0.6 ? 2 : 0), hit: hit, m: 0.5 + Math.random() }); }
  var v = e.v / 41 * 0.62 * dt; for (var i = L.length - 1; i >= 0; i--) { var p = L[i]; if (p.burn != null) { p.burn += dt; if (p.burn > 0.55) L.splice(i, 1); } else { p.s -= v; if (p.hit > -5 && p.s <= p.hit) p.burn = 0; else if (p.s < -4) L.splice(i, 1); } }
}
// Yesterday's real meteors, replayed a whole number of days later
function _evMeteors(dt, t) {
  var f = _ep.live && _ep.live.meteors; if (!_epEarth() || !f || !_ev.showMet) { _ev.born = []; return; }
  if (_ev.metFile !== f.file) { _ev.metFile = f.file; fetch('/api/earth/file/' + f.file).then(function (r) { return r.json(); }).then(function (M) { _ev.met = M; _ev.metT = 0; }).catch(function () { _ev.metFile = null; }); return; }
  var M = _ev.met, ms = _epMs(t); if (!M || Math.abs(ms - Date.now()) > 3 * EV_DAY) return; var k = Math.floor((ms - M[0][0]) / EV_DAY) * EV_DAY, x = ms - k, was = _ev.metT; _ev.metT = x; _ev.metK = k;
  if (!was || x < was || x - was > 30 * 60e3) return; for (var i = 0; i < M.length; i++) if (M[i][0] > was && M[i][0] <= x && _ev.born.length < 80) _ev.born.push({ m: M[i], a: 0 });
  _ev.born = _ev.born.filter(function (o) { return (o.a += dt) < 1.6; });
}

function _evGeo(lat, lon, lift) { var D = Math.PI / 180, c = Math.cos(lat * D), v = [c * Math.cos(lon * D), c * Math.sin(lon * D), Math.sin(lat * D)], C = _renderer._earthView.U.uCam.value; if (v[0] * C.x + v[1] * C.y + v[2] * C.z < 1.0) return null; return _epScreen(v, lift || 1.00001); }
function _evLabels(g) {
  var e = _ev.cur, ear = _epEarth() && _renderer._earthView.on && !_exitAnim, ms = _epMs(state.simTime); if (!ear && !(e && e.k === 'ast')) return; g.save(); g.lineCap = 'round';
  if (ear && _ev.met && _ev.showMet && !_ep.layer && !_frame.mag.key && Math.abs(ms - Date.now()) < 3 * EV_DAY && !(e && e.k !== 'phase')) {
    var x = _ev.metT, M = _ev.met, U = _renderer._earthView.U, S = U.uSun.value, D = Math.PI / 180;
    for (var i = 0; i < M.length; i++) { var m = M[i], age = (x - m[0]) / 36e5; if (age < 0) age += 24; if (age > 24) continue; var c = Math.cos(m[1] * D), nt = -(c * Math.cos(m[2] * D) * S.x + c * Math.sin(m[2] * D) * S.y + Math.sin(m[1] * D) * S.z), al = 0.75 * Math.exp(-age / 5) + 0.12; if (nt < -0.1 && age > 3) continue; var q = _evGeo(m[1], m[2]); if (!q) continue; g.fillStyle = 'rgba(150,226,255,' + al + ')'; g.fillRect(q.x - 0.8, q.y - 0.8, 1.7, 1.7); }
    _ev.born.forEach(function (o) {
      var m = o.m, a = _evGeo(m[1], m[2], 1 + m[3] / 6371), b = _evGeo(m[4], m[5], 1 + m[6] / 6371); if (!a || !b) return; var dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, k = Math.max(1, 22 / L), h = Math.min(1, o.a / 0.45), f = Math.max(0, 1 - Math.max(0, o.a - 0.35) / 1.2), br = Math.max(0.5, Math.min(1.6, 1.3 - m[8] * 0.15));
      var G = g.createLinearGradient(a.x, a.y, a.x + dx * k * h, a.y + dy * k * h); G.addColorStop(0, 'rgba(160,230,255,0)'); G.addColorStop(1, 'rgba(235,250,255,' + f + ')'); g.strokeStyle = G; g.lineWidth = 1.7 * br; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(a.x + dx * k * h, a.y + dy * k * h); g.stroke(); if (o.a < 0.6) { g.fillStyle = 'rgba(255,255,255,' + (0.9 * f) + ')'; g.beginPath(); g.arc(a.x + dx * k * h, a.y + dy * k * h, 1.8 * br, 0, 6.2832); g.fill(); }
    });
  }
  if (ear && _ev.mark && !e) { var s = _evGeo(_ev.mark.lat, _ev.mark.lon); if (s) { var pz = performance.now() / 1500 % 1; g.strokeStyle = 'rgba(255,207,107,' + (1 - pz) + ')'; g.lineWidth = 1.4; g.beginPath(); g.arc(s.x, s.y, 4 + pz * 20, 0, 6.2832); g.stroke(); g.fillStyle = '#ffcf6b'; g.beginPath(); g.arc(s.x, s.y, 3, 0, 6.2832); g.fill(); _epTag(g, s.x + 12, s.y + 3, 'FIREBALL · ' + _evFmt(_ev.mark.t, { day: 'numeric', month: 'short' }), 'rgba(255,224,160,0.98)', true); } }
  if (e && ear) {
    if (e.k === 'solar' && e.line) {
      g.lineWidth = 1.6; for (var pass = 0; pass < 2; pass++) { g.strokeStyle = pass ? 'rgba(255,190,90,0.95)' : 'rgba(255,190,90,0.35)'; g.beginPath(); var pen = false; e.line.forEach(function (p) { if (pass && p[0] > ms) return; var q = _evGeo(p[1], p[2]); if (!q) { pen = false; return; } if (pen) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); pen = true; }); g.stroke(); }
      for (i = 0; i < e.line.length - 1; i++) if (ms >= e.line[i][0] && ms < e.line[i + 1][0]) { var A = e.line[i], B = e.line[i + 1], u = (ms - A[0]) / (B[0] - A[0]), dl = ((B[2] - A[2] + 540) % 360) - 180, z = _evGeo(A[1] + (B[1] - A[1]) * u, A[2] + dl * u); if (z) { g.strokeStyle = '#ffe2ad'; g.beginPath(); g.arc(z.x, z.y, 6, 0, 6.2832); g.stroke(); _epTag(g, z.x + 11, z.y + 3, e.type === 'total' ? 'Total here' : 'Ring here', '#ffe2ad', true); } break; }
    }
    if (_ev.me && (e.k === 'solar' || e.k === 'shower')) { var y = _evGeo(_ev.me.lat, _ev.me.lon); if (y) { g.fillStyle = '#7dffb0'; g.beginPath(); g.arc(y.x, y.y, 3.2, 0, 6.2832); g.fill(); _epTag(g, y.x + 9, y.y + 3, 'You', 'rgba(170,255,205,0.98)', true); } }
    if (e.k === 'shower' && _ev.r) {
      var R = 6378.137 / EV_AU, o = _frame.planets[2], at = function (p, s) { return [0, 1, 2].map(function (k) { return (p.x * _ev.ab[0][k] + p.y * _ev.ab[1][k] + _ev.r[k] * s) * R; }); }, C2 = _renderer.camera.position, cx = [C2.x - o.x, C2.y - o.y, C2.z - (o.z || 0)], cl = MoonPhysics.dot(cx, cx) - R * R, hid = function (v) { var d = [v[0] - cx[0], v[1] - cx[1], v[2] - cx[2]], L = Math.hypot(d[0], d[1], d[2]), b = MoonPhysics.dot(cx, d) / L, q = b * b - cl; return b < 0 && q > 0 && -b - Math.sqrt(q) < L * 0.998; }, sc = function (v) { return ws(o.x + v[0], o.y + v[1], (o.z || 0) + v[2]); };
      _ev.sim.forEach(function (p) {
        if (p.burn != null) { var v = at(p, p.hit), q = !hid(v) && sc(v); if (!q) return; var f = 1 - p.burn / 0.55; g.fillStyle = 'rgba(220,245,255,' + f + ')'; g.beginPath(); g.arc(q.x, q.y, 1 + 2.6 * f * p.m, 0, 6.2832); g.fill(); var w = sc(at(p, p.hit + 0.10)); if (w) { g.strokeStyle = 'rgba(180,232,255,' + f * 0.9 + ')'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(w.x, w.y); g.lineTo(q.x, q.y); g.stroke(); } return; }
        var v1 = at(p, p.s); if (hid(v1)) return; var a1 = sc(v1), b1 = sc(at(p, p.s + 0.13)); if (!a1 || !b1) return; var al = Math.min(1, Math.max(0, (4.6 - p.s) / 1.5)) * (p.s < 0 ? Math.max(0, 1 + p.s / 3) : 1) * 0.55 * p.m; g.strokeStyle = 'rgba(143,227,255,' + al.toFixed(3) + ')'; g.lineWidth = 1; g.beginPath(); g.moveTo(b1.x, b1.y); g.lineTo(a1.x, a1.y); g.stroke();
      });
    }
    if (e.k === 'conj') { var c0 = _frame.planets[2]; [e.a, e.b].forEach(function (n) { var i = PLANETS.findIndex(function (p) { return p.name === n; }), p = orbitPos(PLANETS[i], state.simTime), q = ws(p.x, p.y, p.z || 0); if (!q) return; g.strokeStyle = 'rgba(201,164,255,0.9)'; g.lineWidth = 1.2; g.beginPath(); g.arc(q.x, q.y, 9, 0, 6.2832); g.stroke(); _epTag(g, q.x + 14, q.y + (n === e.a ? -8 : 14), n.toUpperCase(), 'rgba(225,205,255,0.98)', true); }); }
  }
  if (e && e.k === 'ast' && _ev.track) {
    if (e.km < 90000) {                                                  // how far TV satellites fly
      var F0 = _ep.F || (_ep.F = iauPoleFrame('earth', SIM_EPOCH_D_TT)), w9 = _frame.planets[2], best = null; g.strokeStyle = 'rgba(141,184,255,0.6)'; g.lineWidth = 1; g.beginPath();
      for (var a9 = 0; a9 <= 96; a9++) { var r9 = 42164 / EV_AU, c9 = Math.cos(a9 / 96 * 6.28319) * r9, s9 = Math.sin(a9 / 96 * 6.28319) * r9, z9 = ws(w9.x + F0.node[0] * c9 + F0.east[0] * s9, w9.y + F0.node[1] * c9 + F0.east[1] * s9, (w9.z || 0) + F0.node[2] * c9 + F0.east[2] * s9); if (!z9) continue; if (a9) g.lineTo(z9.x, z9.y); else g.moveTo(z9.x, z9.y); if (!best || z9.y > best.y) best = z9; } g.stroke(); if (best) _epTag(g, best.x - 44, best.y + 14, 'TV satellites', 'rgba(170,205,255,0.95)');
    }
    var T = _ev.track, w0 = _frame.planets[2], P = function (i) { return ws(w0.x + T.p[i * 3] / EV_AU, w0.y + T.p[i * 3 + 1] / EV_AU, (w0.z || 0) + T.p[i * 3 + 2] / EV_AU); }, n2 = T.t.length, j = 0; while (j < n2 - 2 && T.t[j + 1] < ms) j++;
    [[0, j + 1, 'rgba(243,245,249,0.95)', []], [j, n2 - 1, 'rgba(243,245,249,0.45)', T.q ? [] : [4, 5]]].forEach(function (s) { g.strokeStyle = s[2]; g.setLineDash(s[3]); g.lineWidth = 1.3; g.beginPath(); var pen = false; for (var i = s[0]; i <= s[1]; i++) { var q = P(i); if (!q) { pen = false; continue; } if (pen) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); pen = true; } g.stroke(); }); g.setLineDash([]);
    if (T.q) { var Q = function (i) { return ws(w0.x + T.q[i * 3] / EV_AU, w0.y + T.q[i * 3 + 1] / EV_AU, (w0.z || 0) + T.q[i * 3 + 2] / EV_AU); }, last = null; g.strokeStyle = 'rgba(243,245,249,0.42)'; g.setLineDash([5, 7]); g.beginPath(); var pn = false; for (var i5 = n2 >> 2; i5 < n2; i5 += 2) { var q5 = Q(i5); if (!q5) { pn = false; continue; } if (pn) g.lineTo(q5.x, q5.y); else g.moveTo(q5.x, q5.y); pn = true; if (q5.x > 40 && q5.x < W - 300 && q5.y > 40 && q5.y < H - 60 && T.t[i5] > e.t + 5 * 36e5) last = q5; } g.stroke(); g.setLineDash([]); if (last && !hudOver(last.x + 8, last.y, 150)) _epTag(g, last.x + 8, last.y - 8, 'Without our gravity', 'rgba(222,228,240,0.9)'); }
    var fr = Math.max(0, Math.min(1, (ms - T.t[j]) / (T.t[j + 1] - T.t[j]))), k3 = [0, 1, 2].map(function (k) { return T.p[j * 3 + k] + (T.p[j * 3 + 3 + k] - T.p[j * 3 + k]) * fr; }), h = ws(w0.x + k3[0] / EV_AU, w0.y + k3[1] / EV_AU, (w0.z || 0) + k3[2] / EV_AU);
    if (h) { var km = Math.hypot(k3[0], k3[1], k3[2]), es = ws(w0.x, w0.y, w0.z || 0); if (es) { g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(es.x, es.y); g.lineTo(h.x, h.y); g.stroke(); } g.fillStyle = '#fff'; g.beginPath(); g.arc(h.x, h.y, 3.4, 0, 6.2832); g.fill(); _epTag(g, h.x + 10, h.y - 5, e.own ? 'Apophis' : e.title.replace('Asteroid ', ''), 'rgba(243,245,249,0.98)', true); _epTag(g, h.x + 10, h.y + 10, Math.round(km).toLocaleString('en-US') + ' km', 'rgba(230,235,250,0.9)'); if (es) _epTag(g, es.x + 10, es.y + 4, 'Earth', 'rgba(170,205,255,0.98)', true); }
    var mo = _luAxes(state.simTime).pos, mq = ws(mo[0], mo[1], mo[2]); if (mq) { g.fillStyle = '#dfe6f5'; g.beginPath(); g.arc(mq.x, mq.y, 2, 0, 6.2832); g.fill(); _epTag(g, mq.x + 8, mq.y + 3, 'Moon', 'rgba(223,230,245,0.9)'); }
  }
  g.restore();
}

document.addEventListener('DOMContentLoaded', function () {
  var btn = document.getElementById('ev-btn'), p = document.getElementById('ev-panel'); if (!btn) return; btn.addEventListener('click', function () { btn.blur(); _evOpen(!_ev.open); });
  var ch = document.getElementById('ev-chips'); EV_GROUPS.forEach(function (g) { var b = document.createElement('button'); b.type = 'button'; b.textContent = g[1]; b.classList.toggle('on', !g[0]); b.addEventListener('click', function () { _ev.group = g[0]; ch.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); }); b.blur(); _evRender(); document.getElementById('ev-list').scrollTop = 0; }); ch.appendChild(b); });
  document.getElementById('ev-list').addEventListener('click', function (e) { if (e.target.closest('.ev-more')) { _ev.all = true; _evRender(); return; } var r = e.target.closest('[data-ev]'); if (r) { r.blur(); evGo(r.dataset.ev); } });
  document.getElementById('ev-close').addEventListener('click', function () { _evOpen(false); }); document.getElementById('ev-stop').addEventListener('click', function () { this.blur(); evStop(); }); document.getElementById('ev-me').addEventListener('click', function () { this.blur(); _evAsk(); });
  document.getElementById('ev-peak').addEventListener('click', function () { this.blur(); if (!_ev.cur) return; state.simTime = _evDay(_ev.meAt || _ev.cur.t); _ev.hold = 0; _ev.play = false; _tm.hud = 0; });
  document.getElementById('ev-ride').addEventListener('click', function () { this.blur(); if (_ev.cur) evGo(_ev.cur.id, _ev.ride ? 'out' : 'in'); });
  document.getElementById('ev-link').addEventListener('click', function () { var b = this, u = location.origin + '/radar?event=' + encodeURIComponent(_ev.cur ? _ev.cur.id : ''); b.blur(); if (navigator.clipboard) navigator.clipboard.writeText(u).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy link'; }, 1600); }).catch(function () {}); });
});
