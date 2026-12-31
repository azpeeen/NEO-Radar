// ─── The interface: time ruler, places, selected object, search, hide ───────
// Classic script loaded before the page's own (page globals only at call time).
//
// Time has one owner, _tm. The page's clock keeps its two states (playing false:
// pinned to now; playing true: simTime runs at daysPerSec); every button here ends
// up setting those. During an event the clock belongs to eventspage.js and the
// ruler only moves its position. Rates below are seconds of sky per real second.

var TM_DAY = 864e5, TM_MIN = Date.UTC(1900, 0, 1), TM_MAX = Date.UTC(2099, 11, 31);
var TM_SPEEDS = [[1, 'Real time'], [60, '1 minute per second'], [600, '10 minutes per second'], [3600, '1 hour per second'], [86400, '1 day per second'], [864000, '10 days per second'], [2629746, '1 month per second'], [31556952, '1 year per second']];
var TM_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], TM_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var TM_ZONES = [['UTC', 'UTC'], ['America/Sao_Paulo', 'Brasília'], ['America/New_York', 'New York'], ['America/Chicago', 'Chicago'], ['America/Los_Angeles', 'Los Angeles'], ['Europe/London', 'London'], ['Europe/Lisbon', 'Lisbon'], ['Europe/Paris', 'Paris'], ['Africa/Lagos', 'Lagos'], ['Asia/Dubai', 'Dubai'], ['Asia/Kolkata', 'Kolkata'], ['Asia/Shanghai', 'Shanghai'], ['Asia/Tokyo', 'Tokyo'], ['Australia/Sydney', 'Sydney']];

var _tm = { rate: 1, stop: false, zoom: 1, ppd: 9, drag: null, v: 0, glide: null, curve: null, curveOf: null, cross: null, key: '', hud: 0, slow: 0, box: null, widths: {}, pool: {}, offs: {}, tz: '', fmt: null };
var _hud = { off: false, peek: 0, crumbs: '', place: '', sel: null, line: null, note: null };

/* ── Clock ───────────────────────────────────────────────────────────────── */

function _tmEl(id) { return document.getElementById(id); }
function _tmLive() { return !state.playing; }
function _tmClamp(ms) { return Math.max(TM_MIN, Math.min(TM_MAX, ms)); }
function _tmApply() { state.playing = true; state.speed = 1; state.daysPerSec = _tm.stop || _tm.drag || _tm.glide ? 1e-9 : _tm.rate / 86400; _tm.hud = 0; }
function _updateLiveBtn() { _tm.hud = 0; }
/** Play or stop: from live it freezes the moment you are looking at */
function tmPlay() {
  if (_ev.cur) { _ev.play = !_ev.play; if (_ev.play && _epMs(state.simTime) >= _ev.b) state.simTime = _evDay(_ev.a); _tm.hud = 0; return; }
  _tm.stop = _tmLive() ? true : !_tm.stop; _tm.v = 0; _tmApply();
}
function tmRate(r) {
  if (_ev.cur) { _ev.rate = r * 1000; _ev.play = true; _tm.hud = 0; return; }
  _tm.rate = r; _tm.stop = false; if (!(r === 1 && _tmLive())) _tmApply(); _tm.hud = 0;
}
/** Travel to an instant (ms, UTC): the days in between go by. hold: stop the clock there */
function tmGo(ms, hold) {
  if (_ev.cur) evLeave(); ms = _tmClamp(ms); var from = _epMs(state.simTime), d = Math.abs(ms - from) / TM_DAY; if (hold != null) _tm.stop = hold;
  _tm.v = 0; _tm.glide = { a: from, b: ms, t: 0, T: Math.min(2.6, 0.5 + 0.45 * Math.log10(1 + d * 24)), live: false }; _tmApply();
}
function tmLive() {
  _tm.rate = 1; _tm.stop = false; _tm.zoom = 1; if (_ev.cur) { evStop(); _tm.v = 0; _tm.glide = null; return; } if (_tmLive()) return;
  tmGo(Date.now()); _tm.stop = false; _tm.glide.live = true;
}

// Offset of the chosen time zone, ms, at an instant
function _tmOff(ms) {
  if (_tm.tz !== _selectedTz) { _tm.tz = _selectedTz; _tm.offs = {}; _tm.fmt = new Intl.DateTimeFormat('en-US', { timeZone: _selectedTz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); }
  var k = Math.floor(ms / 36e5), v = _tm.offs[k]; if (v != null) return v; var p = {}; _tm.fmt.formatToParts(new Date(k * 36e5)).forEach(function (x) { p[x.type] = +x.value; });
  if (Object.keys(_tm.offs).length > 600) _tm.offs = {}; return (_tm.offs[k] = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - k * 36e5);
}
function _tmParts(ms) { var d = new Date(ms + _tmOff(ms)); return { d: d.getUTCDate(), m: d.getUTCMonth(), y: d.getUTCFullYear(), h: d.getUTCHours(), n: d.getUTCMinutes() }; }
function _tm2(n) { return (n < 10 ? '0' : '') + n; }
function _tmHM(ms) { var p = _tmParts(ms); return _tm2(p.h) + ':' + _tm2(p.n); }
function _tmDM(ms, year) { var p = _tmParts(ms); return p.d + ' ' + TM_MONTHS[p.m] + (year ? ' ' + p.y : ''); }
function _tmRateTxt(r, short) {
  if (Math.abs(r - 1) < 0.02) return 'Real time'; var U = [[31556952, 'year', 'y'], [2629746, 'month', 'mo'], [86400, 'day', 'd'], [3600, 'hour', 'h'], [60, 'minute', 'min'], [1, 'second', 's']];
  for (var i = 0; i < U.length; i++) if (r >= U[i][0] * 0.95) { var n = r / U[i][0]; n = n < 9.5 ? Math.round(n * 2) / 2 : Math.round(n); return short ? n + ' ' + U[i][2] + '/s' : n + ' ' + U[i][1] + (n === 1 ? '' : 's') + ' per second'; } return 'Slow';
}

/* ── Per frame ───────────────────────────────────────────────────────────── */

function _tmStep(dt) {
  var g = _tm.glide, k = _tm.ppd / TM_DAY, ms;
  if (g) { g.t += dt / g.T; var u = Math.min(1, g.t), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2, to = g.live ? Date.now() : g.b; state.simTime = _evDay(g.a + (to - g.a) * e); if (u >= 1) { _tm.glide = null; if (g.live) { state.playing = false; _tm.hud = 0; } else _tmApply(); } }
  else if (_tm.drag) state.simTime = _evDay(_tm.drag.ms);
  else if (Math.abs(_tm.v) > 6) { ms = _tmClamp(_epMs(state.simTime) - _tm.v * dt / k); _tm.v *= Math.exp(-4.5 * dt); state.simTime = _evDay(ms); if (Math.abs(_tm.v) <= 6) { _tm.v = 0; _tmSnap(); } }
  // Days per pixel: wide enough to see what comes, and never a blur when time runs fast
  var base = W < 768 ? 7 : 9, free = 1e9, e2 = _ev.cur;
  if (e2 && _tmRanged(e2)) base = W * (W < 768 ? 0.62 : 0.42) / ((_ev.b - _ev.a) / TM_DAY); else { if (_lu.on && _lu.u) base = W < 768 ? 14 : 22; if (!_tm.drag && !_tm.glide && state.playing) free = 110 / Math.max(1e-6, Math.abs(state.daysPerSec * state.speed)); }
  var want = Math.max(0.02, Math.min(12000, Math.min(base * _tm.zoom, free))); _tm.ppd *= Math.exp(Math.log(want / _tm.ppd) * (1 - Math.exp(-dt * 7)));
}
function _tmRanged(e) { return e.k === 'solar' || e.k === 'lunar' || e.k === 'ast' || e.k === 'conj' || e.k === 'season' || e.k === 'shower'; }
// Let go within a few pixels of now: that is live
function _tmSnap() { if (Math.abs(_epMs(state.simTime) - Date.now()) * _tm.ppd / TM_DAY < 9 && !_ev.cur) { state.playing = false; _tm.stop = false; _tm.rate = 1; _tm.hud = 0; } }

function hudTick(dt, now) {
  _tmStep(dt); var ms = _epMs(state.simTime);
  if (now - _tm.slow > 200) { _tm.slow = now; _hudSlow(ms); }
  if (_hud.off) return;
  var k = _tm.ppd / TM_DAY, key = Math.round(ms * k * 4) + '|' + _tm.ppd.toPrecision(5) + '|' + W + '|' + _selectedTz + '|' + state.playing + '|' + (_ev.cur ? _ev.cur.id + !!_tm.curve + !!_ev.me : '') + '|' + _ev.at + '|' + (_tm.cross ? _tm.cross.key : '') + '|' + state.selectedId + '|' + window.innerWidth + '|' + _tm.rw;
  if (key !== _tm.key) { _tm.key = key; _tmDraw(ms); }
  if (now - _tm.hud > 250) { _tm.hud = now; _tmText(ms); }
}
function _tmText(ms) {
  var live = _tmLive(), phone = window.innerWidth < 768, p = _tmParts(ms), date = p.d + ' ' + TM_MONTHS[p.m] + ' ' + p.y, txt = live ? 'Live, ' + (phone ? '' : date + ', ') + _tm2(p.h) + ':' + _tm2(p.n) : date + ', ' + _tm2(p.h) + ':' + _tm2(p.n);
  var set = function (id, t) { var e = _tmEl(id); if (e.textContent !== t) e.textContent = t; }; set('sim-clock-val', txt); _tmEl('tm-grab').setAttribute('aria-valuetext', txt);
  var run = live || (_ev.cur ? _ev.play : !_tm.stop), r = _ev.cur ? _ev.rate / 1000 : live ? 1 : _tm.rate; set('speed-val', run ? _tmRateTxt(r, phone) : 'Stopped');
  var b = _tmEl('btn-play'), ic = run ? '<path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z"/>' : '<path d="M8 4.500v15l12-7.500z"/>'; if (b.dataset.run !== String(run)) { b.dataset.run = run; _tmEl('play-ic').innerHTML = ic; b.setAttribute('aria-label', run ? 'Stop the clock' : 'Run the clock'); }
  _tmEl('btn-live').hidden = live; document.querySelectorAll('#tm-speeds button').forEach(function (x) { x.classList.toggle('on', run && Math.abs(+x.dataset.r / r - 1) < 0.03); });
}

/* ── Ruler ───────────────────────────────────────────────────────────────── */

var TM_UNITS = [['m', 6e5], ['h', 36e5], ['q', 216e5], ['d', TM_DAY], ['w', 7 * TM_DAY], ['M', 30.44 * TM_DAY], ['y', 365.2425 * TM_DAY], ['D', 3652.425 * TM_DAY]];
function _tmTicks(u, from, to, off, fn) {
  var i, y, n = 0;
  if (u[0] === 'M') { var d = new Date(from + off); for (i = 0; n++ < 1500; i++) { var t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1) - off; if (t > to) return; if (t >= from) fn(t); } return; }
  if (u[0] === 'y' || u[0] === 'D') { var s = u[0] === 'y' ? 1 : 10; for (y = Math.floor(new Date(from + off).getUTCFullYear() / s) * s; n++ < 1500; y += s) { t = Date.UTC(y, 0, 1) - off; if (t > to) return; if (t >= from) fn(t); } return; }
  var ph = u[0] === 'w' ? 4 * TM_DAY : 0; for (t = Math.ceil((from + off - ph) / u[1]) * u[1] + ph - off; t <= to && n++ < 1500; t += u[1]) fn(t);
}
function _tmDraw(ms) {
  var cv = _tmEl('tm-cv'), w = window.innerWidth, phone = w < 768, evOn = !!_ev.cur, h = (phone ? 142 : 164) + (evOn ? 34 : 0), q = Math.min(2, window.devicePixelRatio || 1); if (cv.width !== Math.round(w * q) || cv.height !== Math.round(h * q)) { cv.width = Math.round(w * q); cv.height = Math.round(h * q); }
  var g = cv.getContext('2d'), c = w / 2, k = _tm.ppd / TM_DAY, y0 = h - 40, X = function (t) { return c + (t - ms) * k; }, from = ms - c / k, to = ms + c / k, off = _tmOff(ms), i, x; g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, w, h);
  var F = '"Archivo", sans-serif', sun = '#FFC76B', dim = '#B4BBC8';
  // Day and night of the place on the Moon you are standing on
  var B = _tm.cross; if (B) { g.fillStyle = '#26314A'; g.fillRect(0, y0 + 1, w, 7); g.fillStyle = sun; B.days.forEach(function (d) { var a = Math.max(0, X(d[0])), b = Math.min(w, X(d[1])); if (b > a) g.fillRect(a, y0 + 1, b - a, 7); }); }
  // How the event grows and fades
  var C = _tm.curve; if (C && _ev.cur) {
    var hh = phone ? 46 : 74, path = function (cut) { g.beginPath(); g.moveTo(X(C[0][0]), y0); for (i = 0; i < C.length; i++) { x = X(C[i][0]); if (cut && C[i][0] > ms) { var a = C[Math.max(0, i - 1)], f = i ? (ms - a[0]) / (C[i][0] - a[0]) : 0; if (i) g.lineTo(c, y0 - hh * (a[1] + (C[i][1] - a[1]) * f)); break; } g.lineTo(x, y0 - hh * C[i][1]); } g.lineTo(cut ? Math.min(c, X(C[C.length - 1][0])) : X(C[C.length - 1][0]), y0); g.closePath(); }, col = _tm.curveCol || sun;
    g.fillStyle = col; g.globalAlpha = 0.16; path(false); g.fill(); if (ms > C[0][0]) { g.globalAlpha = 0.5; path(true); g.fill(); } g.globalAlpha = 1; g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); for (i = 0; i < C.length; i++) g[i ? 'lineTo' : 'moveTo'](X(C[i][0]), y0 - hh * C[i][1]); g.stroke();
  }
  var U = TM_UNITS, lo = U.findIndex(function (u) { return u[1] * k >= 6.5; }); if (lo < 0) lo = U.length - 1; g.lineWidth = 1; g.strokeStyle = '#F3F5F9';
  var rank = 0; for (i = lo; i < U.length && rank < 4; i++) { if (U[i][0] === 'w' && lo < 3) continue; g.globalAlpha = [0.32, 0.6, 0.95, 1][rank]; var hgt = [7, 13, 21, 28][rank]; g.beginPath(); _tmTicks(U[i], from, to, off, function (t) { x = Math.round(X(t)) + 0.5; g.moveTo(x, y0); g.lineTo(x, y0 - hgt); }); g.stroke(); rank++; }
  g.globalAlpha = 0.4; g.beginPath(); g.moveTo(0, y0 + 0.5); g.lineTo(w, y0 + 0.5); g.stroke(); g.globalAlpha = 1;
  var lab = U.find(function (u) { return u[0] !== 'w' && u[0] !== 'm' && u[1] * k >= (u[0] === 'y' || u[0] === 'D' ? 44 : 60); }) || U[7]; g.font = '500 14px ' + F; g.textAlign = 'left';
  _tmTicks(lab, from - 90 / k, to, off, function (t) {
    var p = _tmParts(t + 1000), s = lab[0], big = false, txt = s === 'h' || s === 'q' ? (p.h ? _tm2(p.h) + ':00' : (big = true, p.d + ' ' + TM_MONTHS[p.m])) : s === 'd' ? p.d + ' ' + TM_MONTHS[p.m] + (p.d === 1 && p.m === 0 ? ' ' + p.y : '') : s === 'M' ? TM_MONTHS[p.m] + (p.m === 0 ? ' ' + p.y : '') : String(p.y); if (s === 'M' && p.m === 0) big = true;
    g.fillStyle = big ? '#F3F5F9' : dim; g.fillText(txt, X(t) + 6, h - 13);
  });
  // Now, when the needle is somewhere else
  var nw = X(Date.now()); if (!_tmLive() && nw > 0 && nw < w && Math.abs(nw - c) > 30) { g.fillStyle = '#8DB8FF'; g.fillRect(nw - 1, y0 - 30, 2, 30); g.font = '600 13px ' + F; g.textAlign = 'center'; g.fillText('Now', nw, y0 - 36); }
  _tmMarks(g, ms, X, w, y0, phone);
  g.fillStyle = C && _ev.cur ? '#fff' : sun; g.fillRect(c - 1, phone ? 46 : 42, 2, y0 + 8 - (phone ? 46 : 42)); g.beginPath(); g.moveTo(c - 7, y0 + 16); g.lineTo(c, y0 + 7); g.lineTo(c + 7, y0 + 16); g.closePath(); g.fill();
}
// What to write on the ruler: [key, instant, title, colour, weight, action]
function _tmList(ms) {
  var L = [], e = _ev.cur;
  if (e) {
    L.push(['peak', _tm.peakAt || e.t, _tm.peak || (e.k === 'ast' ? 'Closest' : e.k === 'solar' || e.k === 'lunar' || e.k === 'shower' ? 'Peak' : e.title), EV_COL[e.k] || '#FFC76B', 9, function () { _tmEl('ev-peak').click(); }]);
    if (_tm.ends) _tm.ends.forEach(function (x, i) { L.push(['end' + i, x[0], x[1], '#7C8699', 5, null]); }); return L;
  }
  _ev.list.forEach(function (x) { if (x.w >= 2 || (x.w > 0 && _tm.ppd > 26)) L.push([x.id, x.t, x.title, EV_COL[x.k] || '#D9DEE8', x.w, function () { evGo(x.id); }]); });
  if (_tm.cross) _tm.cross.marks.forEach(function (m) { L.push(['c' + m[0], m[0], m[1] ? 'Sunrise here' : 'Sunset here', m[1] ? '#FFC76B' : '#7E93BD', 6, function () { tmGo(m[0], true); }]); });
  var n = _hud.sel; if (n && n.t) L.push(['n' + n.id, n.t, n.name + ' passes', '#FFC76B', 4, function () { tmGo(n.t, true); }]); return L;
}
function _tmWidth(g, t) { var v = _tm.widths[t]; if (v) return v; g.font = '550 14px "Archivo", sans-serif'; return (_tm.widths[t] = g.measureText(t).width); }
function _tmMarks(g, ms, X, w, y0, phone) {
  var c = w / 2, top = y0 - (_ev.cur ? (phone ? 90 : 112) : phone ? 46 : 68), used = [], on = {}, box = _tmEl('tm-marks'), l = phone ? 0 : 214, r = phone ? w : w - (_tm.rw || 140) - 36, L = _tmList(ms).filter(function (m) { var x = X(m[1]); m.x = x; return x > -10 && x < w + 10; });
  L.sort(function (a, b) { return b[4] - a[4] || a[1] - b[1]; });
  L.forEach(function (m) {
    var tw = Math.max(_tmWidth(g, m[2]), 52) + 18, left = (m.x < c && m.x + tw > c - 8) || m.x + tw > r, a = left ? m.x - tw : m.x, b = a + tw, ok = a >= l && b <= r + 4 && !(a < c + 8 && b > c + 8 && m.x > c + 8) && used.length < 12 && !used.some(function (u) { return a < u[1] + 6 && b > u[0] - 6; });
    if (!(m.x > l - 10 && m.x < r + 10)) { g.fillStyle = m[3]; g.globalAlpha = 0.7; g.fillRect(m.x - 1, y0 - 16, 2, 16); g.globalAlpha = 1; return; }
    if (!ok) { g.fillStyle = m[3]; g.globalAlpha = 0.85; g.fillRect(m.x - 1, y0 - 18, 2, 18); g.globalAlpha = 1; return; }
    used.push([a, b]); on[m[0]] = 1; g.fillStyle = m[3]; g.fillRect(m.x - 1, top + 4, 2, y0 - top - 4);
    var B = _tm.pool[m[0]]; if (!B) { B = _tm.pool[m[0]] = document.createElement('button'); B.type = 'button'; box.appendChild(B); }
    var y = _tmParts(m[1]).y, sub = _ev.cur ? _tmHM(m[1]) : _tmDM(m[1], y !== _tmParts(ms).y), t = m[2] + '|' + sub; if (B._t !== t) { B._t = t; B.textContent = m[2]; var s = document.createElement('small'); s.textContent = sub; B.appendChild(s); }
    B.onclick = m[5]; B.disabled = !m[5]; B.classList.toggle('left', left); B.style.transform = 'translate(' + (left ? m.x - tw : m.x).toFixed(1) + 'px,' + top + 'px)'; B.style.width = tw + 'px'; B.classList.remove('off');
  });
  Object.keys(_tm.pool).forEach(function (id) { if (on[id]) return; var B = _tm.pool[id]; if (B.contains(document.activeElement)) document.activeElement.blur(); B.remove(); delete _tm.pool[id]; });
}

// Sun over a place of the Moon through the days shown: when it rises and sets
function _tmCross(ms) {
  if (!(_luActive() && _lu.on && _lu.u) || _ev.cur) { _tm.cross = null; return; }
  var p = MoonPhysics.place(_lu.u), span = Math.min(400, Math.max(45, window.innerWidth / _tm.ppd)) * TM_DAY, key = p.lat.toFixed(1) + ',' + p.lon.toFixed(1), old = _tm.cross;
  if (old && old.place === key && ms - span * 0.55 > old.a && ms + span * 0.55 < old.b) return; var a = ms - span * 1.1, b = ms + span * 1.1, step = TM_DAY, u = _lu.u;
  var alt = function (t) { var d = _evDay(t), F = MoonPhysics.axes(Astronomy, Astronomy.AstroTime.FromTerrestrialTime(SIM_EPOCH_D_TT + d)), l = moonLocalPos(MOONS_BY_ID.moon, d), e = orbitPos(PLANETS[2], d); return MoonPhysics.sunAlt(u, MoonPhysics.toBody(F, [-(e.x + l.x), -(e.y + l.y), -((e.z || 0) + l.z)])); };
  var days = [], marks = [], was = alt(a), open = was > 0 ? a : null; for (var t = a + step; t <= b; t += step) { var v = alt(t); if ((v > 0) !== (was > 0)) { var lo = t - step, hi = t; for (var i = 0; i < 9; i++) { var m = (lo + hi) / 2; if ((alt(m) > 0) === (was > 0)) lo = m; else hi = m; } marks.push([hi, v > 0]); if (v > 0) open = hi; else { days.push([open, hi]); open = null; } } was = v; }
  if (open != null) days.push([open, b]); _tm.cross = { place: key, key: key + Math.round(a / TM_DAY), a: a, b: b, days: days, marks: marks };
}
/** Next sunrise or sunset at the place on the Moon: {t, up} */
function tmNextSun(ms) { var m = _tm.cross && _tm.cross.marks.find(function (x) { return x[0] > ms; }); return m ? { t: m[0], up: m[1] } : null; }

// Share of the disc of the Sun hidden, from separation and radii (degrees)
function _tmCovered(d, s, m) { if (d >= s + m) return 0; if (d <= Math.abs(m - s)) return m >= s ? 1 : (m * m) / (s * s); var a = Math.acos((d * d + s * s - m * m) / (2 * d * s)), b = Math.acos((d * d + m * m - s * s) / (2 * d * m)); return (s * s * (a - Math.sin(2 * a) / 2) + m * m * (b - Math.sin(2 * b) / 2)) / (Math.PI * s * s); }
/** The curve of the event on stage: Sun covered where you are, Moon in the shadow, asteroid closeness */
function _tmEvent() {
  var e = _ev.cur, key = e ? e.id + '|' + (_ev.me ? _ev.me.lat + ',' + _ev.me.lon : '') + '|' + !!_ev.track : ''; if (_tm.curveOf === key) return; _tm.curveOf = key; _tm.curve = null; _tm.peak = null; _tm.peakAt = 0; _ev.meAt = 0; _tm.ends = null; _tm.key = ''; if (!e) return; _tm.curveCol = EV_COL[e.k];
  var A = Astronomy, i, N = 90, a, b, T = function (t) { return A.MakeTime(new Date(t)); }, D = 180 / Math.PI;
  if (e.k === 'solar') {
    if (e.t0) _tm.ends = [[e.t0, 'Shadow arrives'], [e.t1, 'Shadow leaves']]; if (!_ev.me) return; var O = new A.Observer(_ev.me.lat, _ev.me.lon, 0), C = [], top = 0, at = 0; a = e.t0 - 6e5; b = e.t1 + 6e5; N = 140;
    for (i = 0; i <= N; i++) { var t = a + (b - a) * i / N, S = A.Equator(A.Body.Sun, T(t), O, true, true), M = A.Equator(A.Body.Moon, T(t), O, true, true), h = A.Horizon(T(t), O, S.ra, S.dec, 'normal').altitude, v = h < -0.8 ? 0 : _tmCovered(A.AngleBetween(S.vec, M.vec), Math.asin(695700 / (S.dist * EV_AU)) * D, Math.asin(1737.4 / (M.dist * EV_AU)) * D); if (v > top) { top = v; at = t; } C.push([t, v]); }
    if (top > 0.005) { _tm.curve = C; _tm.peak = Math.round(top * 100) + (window.innerWidth < 768 ? '% covered' : '% of the Sun covered'); _tm.peakAt = _ev.meAt = at; } return;
  }
  if (e.k === 'lunar') {
    var U = []; a = e.t0; b = e.t1; for (i = 0; i <= N; i++) { t = a + (b - a) * i / N; var m = A.GeoMoon(T(t)), s = A.GeoVector(A.Body.Sun, T(t), true), sl = s.Length(), x = -(m.x * s.x + m.y * s.y + m.z * s.z) / sl, off = Math.sqrt(Math.max(0, m.x * m.x + m.y * m.y + m.z * m.z - x * x)) * EV_AU, um = 6378.1 * 1.01 - x / sl * (695700 - 6378.1); U.push([t, _tmCovered(off, 1737.4, um)]); }
    _tm.curve = U; var best = U.reduce(function (z, q) { return Math.max(z, q[1]); }, 0); _tm.peak = best > 0.995 ? 'All of it in the shadow' : best > 0.01 ? Math.round(best * 100) + '% in the shadow' : 'Deepest in the pale shadow'; if (best < 0.01) _tm.curve = null; return;
  }
  if (e.k === 'ast') { var y; _tm.curve = []; for (i = 0; i <= N; i++) { t = _ev.a + (_ev.b - _ev.a) * i / N; y = (t - e.t) / 1000 * e.v; _tm.curve.push([t, e.km / Math.sqrt(e.km * e.km + y * y)]); } if (_tm.curve[0][1] > 0.6) _tm.curve = null; _tm.peak = Math.round(e.km).toLocaleString('en-US') + ' km away'; }
}

/* ── Things that change slowly ───────────────────────────────────────────── */

var HUD_PARENT = { station: 1 };
function _hudGo(name) { if (name === '1p-halley') name = '1P/Halley'; var r = SEARCH_INDEX.find(function (x) { return x.name.toLowerCase() === name.toLowerCase(); }); if (r) r.onPick(); }
function _hudCrumbs() {
  var tg = state.focusTarget, L = [['Solar System', function () { if (_ev.cur) evStop(true); if (state.focusMode) exitFocus(); }]], P = function (key) { var p = PLANETS.find(function (x) { return x.key === key; }) || DWARF_PLANETS.find(function (x) { return x.id === key; }); if (p) L.push([p.name, function () { _hudGo(p.name); }]); };
  if (_pilot.active) { L.push(['On board the ship', null]); return L; } if (!tg && _he.view) { if (_he.view === 'edge') { var hq = HE_PROBES.find(function (x) { return x.id === _he.sel; }); if (!hq || _he.edge) L.push(['Heliosphere', function () { heOpen('edge'); }]); if (hq) L.push([hq.name, _he.pov ? function () { heOpen(_he.sel); } : null]); if (_he.pov) L.push(['Its view', null]); } else L.push(['Solar wind', null]); L[0][1] = function () { heClose(); }; return L; } if (!tg || _exitAnim) return L;
  if (tg.type === 'moon') { P(MOONS_BY_ID[tg.id].parent); L.push([MOONS_BY_ID[tg.id].name, function () { if (_lu.on || _lu.orb) _luBack(); }]); if (tg.id === 'moon' && (_lu.on || _lu.orb)) L.push([_lu.orb ? 'Earthrise' : _lu.place ? _lu.place.name : 'On the ground', null]); }
  else if (tg.type === 'sat') { P('earth'); L.push([tg.name, null]); }
  else { L.push([tg.name, function () { _rdBack(); if (_rkActive() && _rk.on) _rkBack(); }]); if (_rkActive() && _rk.on) L.push([_rk.place ? _rk.place.name : 'On the ground', null]); if (_container.classList.contains('ring-deep')) L.push(['In the rings', null]); } return L;
}
function _hudPlace() {
  var t = state.focusTarget; if (_he.view && !t) return _he.sel && document.querySelector('[data-place="' + _he.sel + '"]') ? _he.sel : _he.view; if (!t || _exitAnim) return ''; var has = function (id, or) { return document.querySelector('[data-place="' + id + '"]') ? id : or; };
  if (t.type === 'planet') return PLANETS[t.idx].key; if (t.type === 'sat') return t.id === 25544 ? 'station' : 'earth'; if (t.type === 'moon') return has(t.id, MOONS_BY_ID[t.id].parent);
  return t.type === 'sun' ? 'sun' : has(String(t.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'), '');
}
function _hudSlow(ms) {
  var L = _hudCrumbs(), key = L.map(function (c) { return c[0]; }).join('/'); if (key !== _hud.crumbs) {
    _hud.crumbs = key; var nav = _tmEl('crumbs'); nav.textContent = ''; L.forEach(function (c, i) { if (i) { var s = document.createElement('i'); s.textContent = '/'; s.setAttribute('aria-hidden', 'true'); nav.appendChild(s); } var b = document.createElement('button'); b.type = 'button'; b.textContent = c[0]; if (i === L.length - 1) b.setAttribute('aria-current', 'true'); b.addEventListener('click', function () { if (c[1]) c[1](); }); nav.appendChild(b); });
  }
  var p = _hudPlace(); if (p !== _hud.place) { _hud.place = p; _tmEl('places-more').classList.toggle('on', !!(p && _tmEl('more').querySelector('[data-place="' + p + '"]'))); document.querySelectorAll('[data-place]').forEach(function (b) { var on = b.dataset.place === p; b.classList.toggle('on', on); if (on) { b.setAttribute('aria-current', 'true'); if (window.innerWidth < 768 && b.parentNode.id === 'places') b.parentNode.scrollTo({ left: b.offsetLeft - (window.innerWidth - b.offsetWidth) / 2, behavior: 'smooth' }); } else b.removeAttribute('aria-current'); }); }
  _cmHud(); _swHud(); _tmCross(ms); _tmEvent(); _tm.rw = document.querySelector('.tm-r').offsetWidth;
  // The Moon's title follows you down
  if (_luActive() && !_exitAnim) { var pl = _lu.orb ? { name: 'Earthrise', sub: 'The view from orbit around the Moon, as the crew of Apollo 8 had it in 1968.' } : _lu.on && _lu.place && !_lu.fly ? _lu.place : { name: 'Moon', sub: _lu.on ? _hudTwice() + ' the ground to go somewhere else.' : HUD_ABOUT.moon }; _hudTitle(pl.name, pl.sub); }
  if (_rkActive() && !_exitAnim) { var rp = _rk.on && _rk.place ? _rk.place : { name: _rkBody().name, sub: _rk.on ? _hudTwice() + ' the ground to go somewhere else.' : RK_WORDS[_rk.id].about }; _hudTitle(rp.name, rp.sub); }
  // How much sky fits on the screen
  var d = state.cam.dist, tg = state.focusTarget; if (tg && !_lu.on && !(_rkActive() && _rk.on)) d = Math.max(d - (_focusRadiusAU || 0), d * 0.02); if (_frame.ring && _frame.ring.close && _container.classList.contains('ring-deep')) d = Math.abs(_frame.ring.h) / EV_AU; if (_lu.on && _lu.lensNow) d /= _lu.lensNow;
  var v = 2 * d * Math.tan(FOV_RAD / 2) * W / H, a = 114.592 * Math.atan(Math.tan(FOV_RAD / 2) * W / H / (_he.lensNow || 1)), t = _pilot.active || _exitAnim || _rk.ride ? '' : _he.pov ? 'Picture is ' + +a.toPrecision(2) + '° wide' : 'Picture is ' + hudSize(v) + ' wide', e = _tmEl('view-w'); if (e.textContent !== t) e.textContent = t;
  if (!_tmEl('menu').hidden) _tmEl('scale-val').textContent = '1 AU is ' + (pxPerAU() >= 1 ? pxPerAU().toFixed(0) : pxPerAU().toFixed(2)) + ' pixels at the center';
  var h = _tmEl('sel-name').getBoundingClientRect(); _hud.line = !state.focusTarget && !_pilot.active && _hud.sel && h.width && window.innerWidth >= 768 && !_hudCovered() ? { x: h.left, y: h.top + 23 } : null; state.lineSel = !!(_hud.sel && !state.focusTarget);
  // Where the interface has text, names of the map stay out
  var K = []; ['card', 'focus-hud', 'ev-bar', 'places', 'time', 'top', 'view-w'].forEach(function (id) { var r = _tmEl(id).getBoundingClientRect(); if (r.width) K.push([r.left, r.top + (id === 'time' ? 10 : 0), r.right, r.bottom]); }); state.keepN = K.length; if (state.lineSel && _frame.selIdx >= 0) { var q = ws(_frame.neos[_frame.selIdx].x, _frame.neos[_frame.selIdx].y, _frame.neos[_frame.selIdx].z); if (q) K.push([q.x - 6, q.y - 6, q.x + 6, q.y + 6]); } state.keepOut = K;
}
/** Is there interface text under this stretch of the picture? */
function _hudTwice() { if (_hud.touch == null) _hud.touch = matchMedia('(hover: none) and (pointer: coarse)').matches; return _hud.touch ? 'Double-tap' : 'Double-click'; }
function hudOver(x, y, w) { return (state.keepOut || []).some(function (b) { return x < b[2] && x + w > b[0] && y < b[3] && y > b[1] - 6; }); }
function _hudCovered() { return _tmEl('mpc-dossier').classList.contains('open') || ['find', 'layers', 'menu', 'ev-panel'].some(function (id) { return !_tmEl(id).hidden; }); }
function hudSize(au) {
  var km = au * EV_AU, s = function (n) { return n >= 1000 ? Math.round(+n.toPrecision(3)).toLocaleString('en-US') : String(+n.toPrecision(2)); };
  return au >= 0.095 ? +au.toPrecision(2) + ' AU' : km >= 1e6 ? +(km / 1e6).toPrecision(2) + ' million km' : km >= 2 ? s(km) + ' km' : s(km * 1000) + ' m';
}
// The line that ties the title to its dot, drawn over the map
function hudLine(g) {
  if (_hud.off || !state.lineSel || _frame.selIdx < 0) return; var f = _frame.neos[_frame.selIdx], s = ws(f.x, f.y, f.z), L = _hud.line; if (!s) return; var R = 13; g.save(); g.strokeStyle = 'rgba(243,245,249,0.95)'; g.lineWidth = 1.5; g.beginPath(); g.arc(s.x, s.y, R, 0, 6.2832); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(s.x, s.y, 2.4, 0, 6.2832); g.fill();
  if (L && s.x < L.x - 70 && s.x > 0 && s.y > 0 && s.y < H) { var ex = Math.min(L.x - 46, s.x + Math.abs(s.y - L.y) * 0.42 + 10), dx = ex - s.x, dy = L.y - s.y, l = Math.hypot(dx, dy) || 1; g.lineWidth = 1.2; g.strokeStyle = 'rgba(243,245,249,0.75)'; g.beginPath(); if (l > R) { g.moveTo(s.x + dx / l * R, s.y + dy / l * R); g.lineTo(ex, L.y); } else g.moveTo(s.x + R, L.y); g.lineTo(L.x - 14, L.y); g.stroke(); } g.restore();
}

/* ── Words about things ──────────────────────────────────────────────────── */

var HUD_ABOUT = {
  sun: 'The star everything here goes around. 1,391,400 km wide, 5,500 °C at the surface.', mercury: 'The smallest planet and the closest to the Sun.', venus: 'Clouds of sulfuric acid over ground hot enough to melt lead.', earth: 'Clouds, weather and satellites as they are right now.', mars: 'A cold desert with the tallest volcano we know.',
  jupiter: 'It has more than twice the mass of all the other planets together.', saturn: 'Its rings are over 270,000 km wide and, in most places, only tens of meters thick.', uranus: 'It goes around the Sun lying on its side.', neptune: 'The farthest planet. Sunlight takes four hours to get there.', moon: 'Real relief and photographs, all the way to the ground.',
};
function _hudKm(km) { return km >= 1 ? (km >= 100 ? Math.round(km).toLocaleString('en-US') : +km.toPrecision(2)) + ' km' : Math.round(+(km * 1000).toPrecision(2)) + ' m'; }
function _hudYears(y) { return y < 1.5 ? Math.round(y * 365.25) + ' days' : (y < 100 ? +y.toFixed(1) : Math.round(y).toLocaleString('en-US')) + ' years'; }
/** One plain sentence about what the camera is on */
function hudAbout(tg) {
  if (tg.type === 'sun') return HUD_ABOUT.sun; if (tg.type === 'planet') return HUD_ABOUT[PLANETS[tg.idx].key];
  if (tg.type === 'moon') { if (tg.id === 'moon') return HUD_ABOUT.moon; var m = MOONS_BY_ID[tg.id], T = Math.abs(m.T); return 'Moon of ' + _cap(m.parent) + ', ' + _hudKm(m.r * 2 * EV_AU) + ' wide. It goes around in ' + (T < 2 ? Math.round(T * 24) + ' hours' : Math.round(T) + ' days') + (m.T < 0 ? ', backwards.' : '.'); }
  if (tg.type === 'dwarf') { var d = DWARF_PLANETS[tg.idx]; return 'Dwarf planet, ' + _hudKm(d.r * 2 * EV_AU) + ' wide. One year there lasts ' + _hudYears(Math.pow(d.a, 1.5)) + '.'; }
  if (tg.type === 'comet') { var c = COMETS[tg.idx]; return 'Comet. It comes back every ' + _hudYears(Math.pow(c.a, 1.5)) + ', as close as ' + (c.a * (1 - c.e)).toFixed(2) + ' AU to the Sun.'; }
  if (tg.type === 'neo') { var n = NEOS[tg.idx], rw = RK_WORDS[_rkOf(tg)]; if (rw) return rw.about; return 'Asteroid, ' + (n.D ? (n.Dm ? '' : 'about ') + _hudKm(n.D) + ' wide. ' : '') + 'One orbit takes ' + _hudYears(Math.pow(n.a, 1.5)) + '.'; }
  if (tg.type === 'mpc') { var a = tg.ast; return 'Asteroid' + (a.H ? ', about ' + _hudKm(_astRadiusAU(a) * 2 * EV_AU) + ' wide, judging by its brightness' : '') + '. One orbit takes ' + _hudYears(Math.pow(a.a, 1.5)) + '.'; } return tg.desig || '';
}
function _hudTitle(name, sub) { var h = _tmEl('fh-name'), s = _tmEl('fh-desig'); if (h.textContent !== name) { h.textContent = name; hudFit(h); } if (s.textContent !== sub) s.textContent = sub; }
function hudFit(h) { var n = h.textContent.length; h.className = h.className.replace(/ ?\blong(er)?\b/g, ''); if (n > 30) h.classList.add('longer'); else if (n > 11) h.classList.add('long'); }
// Called when the focus lands on something new
function hudFocus(tg) { _hudTitle(tg.name, hudAbout(tg)); var f = _tmEl('focus-hud'); f.classList.remove('all', 'open'); _tmEl('fh-open').setAttribute('aria-expanded', 'false'); _tmEl('fh-live-more').textContent = 'More numbers'; f.scrollTop = 0; hudBack(tg.type === 'sat' ? 'Back to the Earth' : ''); popClose(); }
/** The button that goes back one level; empty when the next step is the map */
function hudBack(txt) { var b = _tmEl('fh-exit'); b.hidden = !txt; if (b.textContent !== txt) b.textContent = txt; }

function ttAt(x, y) { var t = _tmEl('tooltip'); t.style.left = x + 'px'; t.style.top = y + 'px'; t.classList.toggle('flip', x > W - 320); t.classList.add('show'); }
function ttBody(kind, o) {
  var t = state.simTime, set = function (a, b, c, d) { ['tt-name', 'tt-desig', 'tt-d', 'tt-v'].forEach(function (id, i) { _tmEl(id).textContent = [a, b, c, d][i] || ''; }); }, sun = function (p) { return Math.hypot(p.x, p.y, p.z || 0).toFixed(2) + ' AU from the Sun'; };
  if (kind === 'neo') { set(o.name, 'Asteroid, ' + (o.Dm ? '' : 'about ') + _hudKm(o.D) + ' wide', o.km ? 'Passes ' + hudKmWords(o.km) + ' away, ' + hudDate(o.nextDate, true) : ''); return; }
  if (kind === 'planet') { set(o.name, 'Planet. One year lasts ' + _hudYears(Math.pow(o.a, 1.5)), sun(orbitPos(o, t))); return; }
  if (kind === 'moon') { set(o.name, 'Moon of ' + _cap(o.parent) + ', ' + _hudKm(o.r * 2 * EV_AU) + ' wide'); return; }
  if (kind === 'dwarf') { set(DWARF_PLANETS[o].name, 'Dwarf planet. One year lasts ' + _hudYears(Math.pow(DWARF_PLANETS[o].a, 1.5)), sun(orbitPos(DWARF_ELEMS[o], t))); return; }
  if (kind === 'comet') { set(COMETS[o].name, 'Comet. Comes back every ' + _hudYears(Math.pow(COMETS[o].a, 1.5)), sun(orbitPos(COMET_ELEMS[o], t))); return; }
  var p = getMPCPosition(o, _SIM_EPOCH_JD + t), e = orbitPos(PLANETS[2], t), d = Math.hypot(p.x - e.x, p.y - e.y, p.z - (e.z || 0)); set(o.name || o.designation, 'Asteroid' + (o.H ? ', about ' + _hudKm(_astRadiusAU(o) * 2 * EV_AU) + ' wide' : ''), hudKmWords(d * EV_AU) + ' from the Earth now', 'ontouchstart' in window ? 'Tap here for its dossier. Double-tap the dot to fly there' : 'Click for its dossier');
}
function hudKmWords(km) { return km >= 1e9 ? +(km / 1e9).toPrecision(3) + ' billion km' : km >= 1e6 ? (km >= 1e8 ? Math.round(km / 1e6) : +(km / 1e6).toPrecision(3)) + ' million km' : Math.round(km).toLocaleString('en-US') + ' km'; }
function hudDate(s, short) { var p = String(s).split('·'); return p.length < 3 ? s : short ? +p[2] + ' ' + TM_MONTHS[p[1] - 1] + ' ' + p[0] : +p[2] + ' ' + TM_FULL[p[1] - 1] + ' ' + p[0]; }

/* ── The selected asteroid ───────────────────────────────────────────────── */

// Its pass against distances people know, on a log scale
function _hudStrip(n) {
  var w = 332, hi = Math.max(450000, n.km * 1.12), X = function (km) { return 8 + (Math.log10(km) - Math.log10(6371)) / (Math.log10(hi) - Math.log10(6371)) * (w - 16); }, a = X(n.km), b = X(42164), m = X(384400), T = function (x, y, t, c, an) { return '<text x="' + x.toFixed(1) + '" y="' + y + '" fill="' + c + '" text-anchor="' + an + '">' + t + '</text>'; };
  var nw = n.name.length * 7.4 / 2, ax = Math.max(nw, Math.min(w - nw, a)), far = n.km > 3e6;
  return '<svg width="100%" viewBox="0 0 ' + w + ' 76" role="img" aria-label="' + n.name + ' passes ' + hudKmWords(n.km) + ' away. TV satellites are at 42,164 km, the Moon at 384,400 km" font-size="13.500"><path d="M8 40H' + (w - 4) + '" stroke="#fff" stroke-opacity="0.3"/><circle cx="8" cy="40" r="7" fill="#4D8DFF"/><circle cx="' + m.toFixed(1) + '" cy="40" r="5" fill="#D9DEE8"/><path d="M' + b.toFixed(1) + ' 32v16" stroke="#D9DEE8" stroke-width="1.500"/><circle cx="' + a.toFixed(1) + '" cy="40" r="5.500" fill="#FFC76B"/>' +
    '<g font-weight="600">' + T(ax, 18, n.name, '#FFC76B', 'middle') + '</g>' + T(0, 70, 'Earth', '#B4BBC8', 'start') + (far && m - b < 104 ? '' : T(b, 70, 'TV satellites', '#B4BBC8', 'middle')) + T(Math.min(w, m + 16), 70, 'Moon', '#B4BBC8', m > w - 40 ? 'end' : 'middle') + '</svg>';
}
function renderSelected() {
  var n = NEOS.find(function (x) { return x.id === state.selectedId; }), c = _tmEl('card'); _hud.sel = n || null; c.hidden = !n; _tm.key = ''; if (!n) return;
  n.t = n.nextT ? Date.parse(n.nextT) : 0; _tmEl('sel-name').textContent = n.name; hudFit(_tmEl('sel-name'));
  _tmEl('sel-desig').textContent = window.innerWidth < 768 && n.km ? hudKmWords(n.km) + ' away on ' + hudDate(n.nextDate, true) : 'Asteroid, ' + (n.Dm ? '' : 'about ') + _hudKm(n.D) + ' wide';
  var say = _tmEl('sel-sub'), x = n.km / 384400, f = function (v) { return v < 9.5 ? +v.toFixed(1) : Math.round(v); }; say.textContent = '';
  if (n.km) {
    var b = document.createElement('button'); b.type = 'button'; b.textContent = hudDate(n.nextDate); b.title = 'See the sky on that day'; b.addEventListener('click', function () { tmGo(n.t, true); }); var k = document.createElement('b'); k.textContent = hudKmWords(n.km);
    say.append(n.nextKind === 'closest' ? 'Its closest pass before 2100 is on ' : 'On ', b, n.nextKind === 'closest' ? ', ' : ' it passes ', k, ' from the center of the Earth, ' + (n.km < 42164 ? 'closer than TV satellites.' : x < 0.97 ? f(1 / x) + ' times closer than the Moon.' : x < 1.05 ? 'about as far as the Moon.' : f(x) + ' times as far as the Moon.')); _tmEl('sel-strip').innerHTML = _hudStrip(n);
  } else { say.textContent = 'No close pass is known before 2100.'; _tmEl('sel-strip').textContent = ''; }
  _tmEl('dossier-btn').href = '/asteroid/' + encodeURIComponent(n.id); var set = function (id, t) { _tmEl(id).textContent = t; }; set('sel-risk', n.label); _tmEl('sel-risk').style.color = 'var(--r-' + n.risk + ')'; set('sel-vel', n.vel ? n.vel + ' km/s' : 'unknown'); set('el-p', _hudYears(Math.pow(n.a, 1.5))); set('el-a', n.a.toFixed(3) + ' AU'); set('el-e', n.e.toFixed(3)); set('el-i', n.i.toFixed(2) + '°'); set('el-o', n.om.toFixed(0) + '°, ' + n.w.toFixed(0) + '°');
}

/* ── Search ──────────────────────────────────────────────────────────────── */

var HUD_KIND = { NEO: 'Asteroid', STAR: 'Star', PLANET: 'Planet', MOON: 'Moon', DWARF: 'Dwarf planet', COMET: 'Comet', MODEL: 'Asteroid', SAT: 'Satellite' }, _find = { rows: [], cur: -1 };
function _findRow(o) { var b = document.createElement('button'), a = document.createElement('span'), n = document.createElement('b'), s = document.createElement('small'), r = document.createElement('span'); b.type = 'button'; b.className = 'neo-item' + (o.on ? ' selected' : ''); if (o.dot) { var i = document.createElement('i'); b.style.setProperty('--dot', o.dot); n.appendChild(i); } n.append(o.name); s.textContent = o.sub; a.append(n, s); r.textContent = o.right || ''; if (o.right2) { var q = document.createElement('small'); q.textContent = o.right2; r.appendChild(q); } b.append(a, r); b.addEventListener('click', function () { findPick(o); }); return b; }
function findPick(o) { popClose(); var i = _tmEl('search-input'); i.value = ''; state.search = ''; i.blur(); _container.classList.remove('finding'); o.go(); renderList(); }
function renderList() {
  var q = state.search.toLowerCase().trim(), box = _tmEl('neo-list'), R; _find.cur = -1;
  if (q) R = SEARCH_INDEX.filter(function (r) { return r.name.toLowerCase().includes(q) || (r.sub && r.sub.toLowerCase().includes(q)); }).concat(_satSearch(q)).slice(0, 80).map(function (r) { return { name: r.name, sub: r.kind === 'NEO' ? r.sub.replace(/ · /g, ', ') : r.kind === 'MOON' || r.kind === 'SAT' ? r.sub.replace(/ · /g, ', ') : HUD_KIND[r.kind] || r.sub, go: r.onPick }; });
  else R = NEOS.filter(function (n) { return state.filter === 'all' || n.risk === state.filter; }).sort(function (a, b) { return a.nextLD - b.nextLD; }).map(function (n) { return { name: n.name, sub: (n.Dm ? '' : 'About ') + _hudKm(n.D) + ' wide', dot: 'var(--r-' + n.risk + ')', right: n.km ? hudKmWords(n.km) : '', right2: n.km ? hudDate(n.nextDate, true) : '', on: n.id === state.selectedId, go: function () { state.selectedId = n.id; if (state.focusTarget || _pilot.active) _focusFromSearch({ type: 'neo', idx: NEOS.indexOf(n) }); renderSelected(); } }; });
  _find.rows = R; _tmEl('find-h').textContent = q ? 'Found' : 'Asteroids on watch, by closest pass'; _tmEl('result-count').textContent = R.length; _tmEl('find-worlds').hidden = _tmEl('filter-chips').hidden = _tmEl('area-btn').hidden = !!q; box.textContent = '';
  if (!R.length) { var p = document.createElement('p'); p.className = 'none'; p.textContent = 'Nothing with that name. Try a planet, a moon, a satellite or an asteroid number.'; box.appendChild(p); } R.forEach(function (o) { box.appendChild(_findRow(o)); }); box.scrollTop = 0;
}
function renderAlignments() {
  var box = _tmEl('alignments-list'); box.textContent = ''; if (!ALIGNMENTS || !ALIGNMENTS.length) { _tmEl('ev-align').hidden = true; return; }
  ALIGNMENTS.forEach(function (al) { var b = document.createElement('button'), a = document.createElement('span'), s = document.createElement('small'), r = document.createElement('span'); b.type = 'button'; b.className = 'al-row'; a.textContent = al.bodies.join(', '); s.textContent = 'Within ' + al.minSeparation + '° of each other'; a.appendChild(s); r.textContent = hudDate(al.date, true); b.append(a, r); b.addEventListener('click', function () { popClose(); if (state.focusMode) exitFocus(); tmGo(_epMs(al.simDay), true); }); box.appendChild(b); });
}

/* ── Panels, and nothing at all ──────────────────────────────────────────── */

var HUD_POPS = { find: null, more: 'places-more', layers: 'layers-btn', menu: 'menu-btn', 'tm-speeds': 'tm-speed', 'tm-go': 'tm-clock' };
// The places fly out of the dots: how far each one is from them
function _moreFrom() {
  var box = _tmEl('more'), d = _tmEl('places-more').querySelector('i').getBoundingClientRect(), x = d.left + d.width / 2, y = d.top + d.height / 2; box.style.cssText = 'visibility:hidden;transition:none;scale:1'; box.hidden = false;
  var a = box.getBoundingClientRect(); Array.prototype.forEach.call(box.children, function (b) { b.style.setProperty('--dx', Math.round(x - a.left - b.offsetLeft - b.offsetWidth / 2) + 'px'); b.style.setProperty('--dy', Math.round(y - a.top - b.offsetTop - 30) + 'px'); });
  box.hidden = true; void box.offsetWidth; box.style.cssText = '--ox:' + Math.round(x - a.left) + 'px;--oy:' + Math.round(y - a.top) + 'px'; void box.offsetWidth;
}
function popOpen(id, on) {
  var p = _tmEl(id), was = !p.hidden; if (on == null) on = !was; popClose(id); if (on && id === 'more') _moreFrom(); p.hidden = !on; if (HUD_POPS[id]) _tmEl(HUD_POPS[id]).setAttribute('aria-expanded', on); if (on && id === 'find') renderList();
  if (on && id === 'tm-go') { var ms = _epMs(state.simTime); _tmEl('tm-date').value = new Date(ms + _tmOff(ms)).toISOString().slice(0, 16); }
}
function popClose(but) { var any = false; Object.keys(HUD_POPS).forEach(function (id) { var p = _tmEl(id); if (id === but || p.hidden) return; any = true; p.hidden = true; if (HUD_POPS[id]) _tmEl(HUD_POPS[id]).setAttribute('aria-expanded', 'false'); }); if (_ev.open && but !== 'ev-panel') { _evOpen(false); any = true; } if (but !== 'find') _container.classList.remove('finding'); return any; }
/** Hide everything but the sky (H), or bring it back */
function hudHide(off) { popClose(); _hud.off = off; state.hudOff = off; _container.classList.toggle('hud-off', off); if (off) hudPeek(2600); else { _tm.key = ''; _tm.hud = 0; } resize(); }
function hudPeek(ms) { if (!_hud.off) return; _container.classList.add('hud-peek'); clearTimeout(_hud.peek); _hud.peek = setTimeout(function () { _container.classList.remove('hud-peek'); }, ms || 1800); }

/* ── Hands ───────────────────────────────────────────────────────────────── */

function _tmHands() {
  var el = _tmEl('tm-grab'), P = new Map(), pinch = 0, last = 0;
  var set = function (ms) { ms = _tmClamp(ms); if (_ev.cur) { if (_tmRanged(_ev.cur)) ms = Math.max(_ev.a, Math.min(_ev.b, ms)); _ev.hold = 0; } _tm.drag.ms = ms; };
  el.addEventListener('pointerdown', function (e) { if (e.button) return; el.setPointerCapture(e.pointerId); P.set(e.pointerId, e.clientX); popClose(); if (P.size === 2) { var a = Array.from(P.values()); pinch = Math.abs(a[0] - a[1]); return; } if (P.size > 2) return; _tm.glide = null; _tm.v = 0; _tm.drag = { x: e.clientX, x0: e.clientX, t: performance.now(), t0: performance.now(), ms: _epMs(state.simTime), live: _tmLive(), play: _ev.play, moved: false }; });
  el.addEventListener('pointermove', function (e) {
    if (!P.has(e.pointerId)) return; P.set(e.pointerId, e.clientX); var D = _tm.drag; if (P.size === 2) { var a = Array.from(P.values()), n = Math.abs(a[0] - a[1]); if (pinch > 10 && n > 10) _tmZoom(n / pinch); pinch = n; if (D) D.moved = true; return; } if (!D) return;
    if (!D.moved && Math.abs(e.clientX - D.x0) < 4) return; if (!D.moved) { D.moved = true; if (_ev.cur) _ev.play = false; else _tmApply(); D.x = e.clientX; } var now = performance.now(), dx = e.clientX - D.x, dt = Math.max(1, now - D.t); D.x = e.clientX; D.t = now; last = 0.7 * last + 0.3 * dx / dt * 1000; set(D.ms - dx * TM_DAY / _tm.ppd);
  });
  var up = function (e) {
    if (!P.delete(e.pointerId) || P.size) return; var D = _tm.drag; if (!D) return; _tm.drag = null;
    if (!D.moved) { var r = _epMs(state.simTime) + (e.clientX - window.innerWidth / 2) * TM_DAY / _tm.ppd; if (e.type === 'pointerup' && performance.now() - D.t0 < 450 && Math.abs(e.clientX - window.innerWidth / 2) > 12) { if (_ev.cur) { state.simTime = _evDay(_tmRanged(_ev.cur) ? Math.max(_ev.a, Math.min(_ev.b, r)) : _tmClamp(r)); _ev.hold = 0; } else tmGo(r); } last = 0; return; }
    state.simTime = _evDay(D.ms); if (_ev.cur) { _ev.play = D.play; _tm.hud = 0; last = 0; return; } _tm.v = performance.now() - D.t < 60 ? Math.max(-4000, Math.min(4000, last)) : 0; last = 0; _tmApply(); if (!_tm.v) _tmSnap();
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', function (e) { e.preventDefault(); if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { if (_ev.cur) return; state.simTime = _evDay(_tmClamp(_epMs(state.simTime) + e.deltaX * TM_DAY / _tm.ppd)); if (_tmLive()) _tmApply(); } else _tmZoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016))); }, { passive: false });
  el.addEventListener('dblclick', function () { _tm.zoom = 1; });
  el.addEventListener('keydown', function (e) { var d = { ArrowLeft: -1, ArrowRight: 1, PageDown: -30, PageUp: 30 }[e.key]; if (!d) { if (e.key === 'Home') { e.preventDefault(); tmLive(); } return; } e.preventDefault(); e.stopPropagation(); _tmNudge(d, e.shiftKey); });
}
// Arrow keys: a day at a time, a month with Shift, small steps inside an event
function _tmNudge(d, big) { if (_ev.cur) { state.simTime = _evDay(Math.max(_ev.a, Math.min(_ev.b, _epMs(state.simTime) + d * (big ? 6 : 1) * (_ev.b - _ev.a) / 60))); _ev.hold = 0; return; } var g = _tm.glide; tmGo((g ? g.b : _epMs(state.simTime)) + d * (big ? 30.44 : 1) * TM_DAY); }
function _tmZoom(f) { var base = _tm.ppd / _tm.zoom; _tm.zoom = Math.max(0.02 / base, Math.min(9000 / base, _tm.zoom * f)); }

document.addEventListener('DOMContentLoaded', function () {
  var $ = _tmEl, on = function (id, fn) { $(id).addEventListener('click', fn); }, st = $('stage');
  _tmHands(); on('btn-play', tmPlay); on('btn-live', tmLive); on('tm-speed', function () { popOpen('tm-speeds'); }); on('tm-clock', function () { popOpen('tm-go'); if (!$('tm-go').hidden) $('tm-date').focus(); });
  TM_SPEEDS.forEach(function (s) { var b = document.createElement('button'); b.type = 'button'; b.dataset.r = s[0]; b.textContent = s[1]; b.addEventListener('click', function () { tmRate(s[0]); popClose(); }); $('tm-speeds').appendChild(b); });
  $('tm-go').addEventListener('submit', function (e) { e.preventDefault(); var v = $('tm-date').value; if (!v) return; var t = Date.parse(v + ':00Z'); if (!isFinite(t)) return; t -= _tmOff(t); popClose(); tmGo(t); });
  on('layers-btn', function () { popOpen('layers'); }); on('menu-btn', function () { popOpen('menu'); }); on('hide-btn', function () { hudHide(true); }); on('menu-hide', function () { hudHide(true); }); on('show-btn', function () { hudHide(false); });
  var keys = $('keys'), showKeys = function () { popClose(); if (!keys.open) keys.showModal(); }; on('keys-btn', showKeys); on('menu-keys', showKeys); on('keys-close', function () { keys.close(); }); keys.addEventListener('click', function (e) { if (e.target === keys) keys.close(); });
  var inp = $('search-input'); inp.addEventListener('focus', function () { if ($('find').hidden) popOpen('find', true); }); inp.addEventListener('input', function () { state.search = inp.value; if ($('find').hidden) popOpen('find', true); else renderList(); }); on('search-open', function () { st.classList.add('finding'); popOpen('find', true); st.classList.add('finding'); inp.focus(); });
  inp.addEventListener('keydown', function (e) { var R = _find.rows, box = $('neo-list'), n = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (n && R.length) { e.preventDefault(); _find.cur = Math.max(0, Math.min(R.length - 1, _find.cur + n)); Array.from(box.children).forEach(function (b, i) { b.classList.toggle('cursor', i === _find.cur); if (i === _find.cur) b.scrollIntoView({ block: 'nearest' }); }); } else if (e.key === 'Enter' && R.length && (state.search || _find.cur >= 0)) { e.preventDefault(); findPick(R[Math.max(0, _find.cur)]); } else if (e.key === 'Escape') { inp.value = ''; state.search = ''; popClose(); inp.blur(); } });
  document.querySelectorAll('#filter-chips button').forEach(function (c) { c.addEventListener('click', function () { state.filter = c.dataset.risk; document.querySelectorAll('#filter-chips button').forEach(function (x) { x.classList.toggle('active', x === c); }); renderList(); }); });
  $('area-btn').addEventListener('click', function () { popClose(); });
  on('card-close', function () { state.selectedId = null; renderSelected(); renderList(); }); on('fh-live-more', function () { var a = $('focus-hud').classList.toggle('all'); this.textContent = a ? 'Fewer numbers' : 'More numbers'; }); on('fh-open', function () { var o = $('focus-hud').classList.toggle('open'); this.setAttribute('aria-expanded', o); });
  $('focus-hud').addEventListener('click', function (e) { if (window.innerWidth < 768 && !this.classList.contains('open') && !e.target.closest('button')) $('fh-open').click(); });
  on('places-more', function () { popOpen('more'); }); document.querySelectorAll('[data-place]').forEach(function (b) { b.addEventListener('click', function () { popClose(); if (_ev.cur) evStop(true); if (b.dataset.place === 'station') _satFocusId(25544); else if (b.dataset.place === _hudPlace() && b.dataset.place === 'moon' && (_lu.on || _lu.orb)) _luBack(); else if (/^(wind|edge|v1|v2|p10|p11|nh)$/.test(b.dataset.place)) heOpen(b.dataset.place); else _hudGo(b.dataset.place); }); });
  // Anything outside an open panel closes it
  document.addEventListener('pointerdown', function (e) { hudPeek(); if (!e.target.closest('.pop, #search, #search-open, #layers-btn, #menu-btn, #tm-speed, #tm-clock, #ev-btn, #places-more')) popClose(); }, true); document.addEventListener('pointermove', function () { hudPeek(); }, { passive: true });
  // A button pressed with the mouse gives the keyboard back to the map
  st.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && e.detail && b.id !== 'search-open') b.blur(); });
  document.addEventListener('keydown', function (e) {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) { if (e.key === 'Escape') { popClose(); e.target.blur(); } return; } if (document.querySelector('dialog[open]')) { e.stopPropagation(); if (e.key === '?' && keys.open) keys.close(); return; }
    var K = e.key.toLowerCase(), arrow = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (e.key === '?') { e.preventDefault(); e.stopPropagation(); showKeys(); return; }
    if (!_pilot.active && (arrow || K === 'n' || K === 'e')) { if (arrow) { e.preventDefault(); e.stopPropagation(); _tmNudge(arrow, e.shiftKey); } else if (K === 'n') tmLive(); else _evOpen(!_ev.open); return; }
    if (e.key === 'h' || e.key === 'H') { e.preventDefault(); e.stopPropagation(); hudHide(!_hud.off); } else if (e.key === 'Escape' && _hud.off) { e.stopPropagation(); hudHide(false); } else if (e.key === 'Escape' && popClose()) e.stopPropagation(); else if ((e.key === 'l' || e.key === 'L') && !_pilot.active) popOpen('layers');
  }, true);
});

/** After the page's own script: things that need its data */
function hudStart() {
  var tz = _tmEl('tz-select'), L = TM_ZONES.slice(), own = Intl.DateTimeFormat().resolvedOptions().timeZone; if (own && !L.some(function (z) { return z[0] === own; })) L.unshift([own, own.split('/').pop().replace(/_/g, ' ')]); L.forEach(function (z) { var o = document.createElement('option'); o.value = z[0]; o.textContent = z[1]; tz.appendChild(o); }); tz.value = _selectedTz;
  tz.addEventListener('change', function () { _selectedTz = tz.value; try { localStorage.setItem('neoradar.tz', tz.value); } catch (e) { /* storage blocked */ } _tm.key = ''; _tm.hud = 0; _evRender(); });
  ['Mercury', 'Venus', 'Uranus', 'Neptune', 'Pluto', 'Ceres', 'Io', 'Europa', 'Titan', 'Enceladus', 'Triton', '1P/Halley'].forEach(function (n) { var r = SEARCH_INDEX.find(function (x) { return x.name === n; }); if (!r) return; var b = document.createElement('button'); b.type = 'button'; b.textContent = n.replace(/^1P\//, ''); b.addEventListener('click', function () { findPick({ go: r.onPick }); }); _tmEl('find-worlds').appendChild(b); });
  if (state.playing) _tmApply(); renderList(); renderSelected(); renderAlignments(); if (/[?&]hud=(0|off)\b/.test(location.search)) hudHide(true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { _tm.widths = {}; _tm.key = ''; });
}

if (typeof module === 'object' && module.exports) module.exports = { ticks: _tmTicks, units: TM_UNITS, covered: _tmCovered, rateText: _tmRateTxt, kmWords: hudKmWords, date: hudDate };
