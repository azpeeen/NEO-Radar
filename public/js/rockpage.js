// ─── Asteroids with a real shape, on the page: camera, places, names, panel ──
// Classic script loaded before the page's own (page globals only at call time).
// Physics: RockPhysics (/js/rockphysics.js). Picture: RockView in the renderer.
//
// Same idea as the Moon: from afar the camera looks at the middle of the body, and
// down there the target sits on a point of the ground, with angles measured from
// that point's horizon. Vectors are metres in the asteroid's own axes.

var RK_M = 149597870700;
var _rk = { id: null, idx: -1, F: null, at: NaN, pos: null, sun: null, sb: null, on: false, P: null, up: null, L: [0, 0, 0], basis: 0, fly: null, want: null, place: null, names: {}, show: true, pin: null, hud: 0, ride: false, wantRide: false, lift: 0, nor: null };

function _rkOf(tg) { return tg && tg.type === 'neo' && NEOS[tg.idx] ? RockPhysics.byDes(NEOS[tg.idx].id) : null; }
function _rkActive() { return !!_rkOf(state.focusTarget) && !(_pilot && _pilot.active); }
function _rkBody() { return RockPhysics.BODIES[_rk.id]; }
function _rkShape() { var v = _renderer._rockView; return v && v.id === _rk.id ? v.shape() : null; }
function _rkAxes(t) {
  var id = _rkOf(state.focusTarget); if (!id) return null; if (_rk.at === t && _rk.id === id) return _rk; if (_rk.id !== id) { _rk.id = id; _rk.idx = state.focusTarget.idx; }
  var p = orbitPos(NEOS[_rk.idx], t); _rk.at = t; _rk.F = RockPhysics.axes(id, SIM_EPOCH_D_TT + t); _rk.pos = [p.x, p.y, p.z || 0]; _rk.sun = RockPhysics.unit(_rk.pos.map(function (v) { return -v; })); _rk.sb = RockPhysics.toBody(_rk.F, _rk.sun); return _rk;
}
// Camera, metres from the middle, the asteroid's axes
function _rkCam() { return _luAdd(_rk.L, RockPhysics.toBody(_rk.F, _rdDir()), state.cam.dist * RK_M); }
function _rkGroundOn(u) { var s = _rkShape(), R = _rkBody().R * 1.2, h = s && s.ray(u.map(function (v) { return v * R; }), u.map(function (v) { return -v; }), R); return h ? h : { p: u.map(function (v) { return v * _rkBody().mean; }), n: u, t: R - _rkBody().mean }; }

/* ── Camera ──────────────────────────────────────────────────────────────── */

function _rkHorizon(up) { var a = Math.abs(up[2]) < 0.985 ? [0, 0, 1] : [1, 0, 0], e = RockPhysics.unit(RockPhysics.cross(a, up)); return { e: e, n: RockPhysics.cross(up, e), u: up }; }
// The whole body turns under a still camera; on the ground the camera turns with it
function _rkBasis(t) {
  if (!_rkActive() || _exitAnim) return; if (!_focusFollow) return; var A = _rkAxes(t), F = A.F, B;
  if (_rk.ride) { var r = _rkRideAxes(t); B = [r.right, r.to, r.up]; } else if (_rk.on && _rk.up) { var q = _rkHorizon(_rk.up); B = [q.e, q.n, q.u].map(function (v) { return RockPhysics.fromBody(F, v); }); } else { var z = _rkPole(), x = RockPhysics.unit(RockPhysics.cross(Math.abs(z[2]) < 0.95 ? [0, 0, 1] : [1, 0, 0], z)); B = [x, RockPhysics.cross(z, x), z]; }
  var kind = _rk.ride ? 3 : _rk.on ? 2 : 1; if (_rk.basis !== kind) { var d = _rdDir(); _frame.cam.basis = B; _rdSetDir(d); _rk.basis = kind; _rd.up0 = _rd.up.slice(); _rd.upT = 0; _rd.upDur = _rk.fly ? _rk.fly.dur * 0.8 : 1.4; _camVTheta = _camVPhi = 0; } else _frame.cam.basis = B;
}
// The side the body turns around, always the one that is up on the map
function _rkPole() { var z = RockPhysics.spin ? RockPhysics.spin(_rk.id) : _rk.F.z; return z[2] < 0 ? z.map(function (v) { return -v; }) : z; }
function _rkReset() { _rk.ride = false; _rk.lift = 0; if (!_rk.basis && !_rk.on) return; _rk.on = false; _rk.P = _rk.up = _rk.fly = null; _rk.L = [0, 0, 0]; _rk.basis = 0; _rk.place = null; _rdPlane(0, 1.2); _rkPinHide(true); }
function _rkBack() { if (!_rkActive() || _exitAnim) return false; if (_rk.ride) { evGo('apophis-2029', 'out'); return true; } if (!_rk.on) return false; _rkHome(); return true; }

function _rkTick(dt, t) {
  _rkAxes(t); var s = _rkShape();
  if (_rk.ride) { _rk.lift = Math.min(1, _rk.lift + dt / 2.2); var up = _rkRideAxes(t).up, k = _rkBody().R * _rkRideView().lift * _epSm(_rk.lift) / RK_M, O = up.map(function (v) { return v * k; }); _rk.L = RockPhysics.toBody(_rk.F, O).map(function (v) { return v * RK_M; }); return O; }
  if (_rk.want && _focusFollow && (s || (_rk.want.n = (_rk.want.n || 0) + dt) > 9)) { var w = _rk.want; _rk.want = null; if (s) w.f(); }
  if (_rk.fly) _rkFlyStep(dt); else if (_rk.on) { _rk.L = _rk.P.slice(); _rkClear(); }
  else { _rk.L = [0, 0, 0]; if (s && state.cam.dist * RK_M < _rkBody().R * 1.6) { var C = _rkCam(), D = _luLen(C), h = s.near(C).d, lim = _rkBody().mean * 0.03; if (h < lim) state.cam.dist = (D + lim - h) / RK_M; } }
  return RockPhysics.fromBody(_rk.F, _rk.L).map(function (v) { return v / RK_M; });
}
// Keep the camera out of the ground: raise it over whatever rock it backs into
function _rkClear() {
  var s = _rkShape(); if (!s) return;
  for (var i = 0; i < 12; i++) { var C = _rkCam(), gap = Math.max(0.5, Math.min(_rkBody().mean * 0.05, state.cam.dist * RK_M * 0.05)), h = s.ray(_luAdd(C, _rk.up, _rkBody().mean * 0.5), _rk.up.map(function (v) { return -v; }), _rkBody().mean * 0.5 + gap); if (!h) return; if (state.cam.phi > 1.45) { state.cam.dist *= 1.1; return; } state.cam.phi += 0.04; if (_camVPhi < 0) _camVPhi = 0; }
}
function _rkDolly(f) {
  if (_rk.fly) return; var c = state.cam, b = _rkBody(), s = _rkShape(); if (_rk.ride) { c.dist = Math.max(b.R * 1.5 / RK_M, Math.min(b.R * 60 / RK_M, c.dist * f)); return; }
  if (_rk.on) { c.dist = Math.max(1.4 / RK_M, c.dist * f); if (f > 1 && c.dist * RK_M > b.R * 1.9) _rkHome(); return; }
  var D = c.dist * RK_M; if (D > b.R * 6 || !s) { c.dist = Math.min(CAM_MAX_DIST, Math.max(b.R * 1.15 / RK_M, c.dist * f)); return; }
  var C = _rkCam(), u = RockPhysics.unit(C), hit = s.ray(C, u.map(function (v) { return -v; })), g = hit ? D - hit.t : b.mean, h = Math.max(1, D - g);
  if (f < 1 && h * f < b.mean * 0.42 && hit) { _rkGo(hit.p, { dist: h * 0.8, el: 34, az: null, dur: 2.4 }); return; }
  c.dist = (g + h * f) / RK_M;
}
/** Flies down to a point. o: dist m, el and az degrees (az: where the camera stands, from north), dur */
function _rkGo(p, o) {
  if (!_focusFollow || !_rkShape()) { _rk.want = { f: function () { _rkGo(typeof p === 'function' ? p() : p, o); } }; return; } if (typeof p === 'function') p = p();
  var s = _rkShape(), b = _rkBody(), C0 = _rkCam(), was = _rk.on, up = s.up(p, Math.max(b.mean * 0.05, Math.min(b.mean * 0.3, o.dist * 0.7))), q = _rkHorizon(up), d = _rdDir();
  if (o.az == null) { var v = RockPhysics.toBody(_rk.F, was ? d : _rd.up.map(function (x) { return -x; })); o.az = Math.atan2(RockPhysics.dot(v, q.e), RockPhysics.dot(v, q.n)) * 57.29577951; }
  if (o.sun) { var S = _rk.sb; o.az = Math.atan2(RockPhysics.dot(S, q.e), RockPhysics.dot(S, q.n)) * 57.29577951 + o.sun; }
  var az = o.az / 57.29577951, el = o.el / 57.29577951, dir = [0, 1, 2].map(function (i) { return Math.cos(el) * (Math.sin(az) * q.e[i] + Math.cos(az) * q.n[i]) + Math.sin(el) * q.u[i]; }), C1 = _luAdd(p, dir, o.dist), far = Math.acos(Math.max(-1, Math.min(1, RockPhysics.dot(RockPhysics.unit(C0), RockPhysics.unit(C1)))));
  _rk.fly = { t: 0, dur: o.dur || Math.min(5.5, 2.8 + far * 1.1 + (_luLen(C0) > b.R * 4 ? 0.8 : 0)), C0: C0, L0: _rk.L.slice(), C1: C1, L1: p.slice(), hop: b.R * 0.35 * Math.min(1, far / 1.2) };
  _rk.on = true; _rk.P = p.slice(); _rk.up = up; if (was) { _rd.up0 = _rd.up.slice(); _rd.upT = 0; _rd.upDur = _rk.fly.dur * 0.8; var keep = _rdDir(); _frame.cam.basis = [q.e, q.n, q.u].map(function (x) { return RockPhysics.fromBody(_rk.F, x); }); _rdSetDir(keep); } else _rk.basis = 0; _rkPinHide(true);
}
function _rkHome() {
  var C0 = _rkCam(), u = RockPhysics.unit(C0), D = _focusBaseDist * RK_M; _rk.fly = { t: 0, dur: 2.8, C0: C0, L0: _rk.L.slice(), C1: u.map(function (v) { return v * D; }), L1: [0, 0, 0], home: true, hop: 0 }; _rk.on = false; _rk.P = _rk.up = null; _rk.basis = 0; _rk.place = null; _rkPinHide(true);
}
function _rkFlyStep(dt) {
  var F = _rk.fly, s = _rkShape(), b = _rkBody(); F.t = Math.min(1, F.t + dt / F.dur); var e = _epSm(F.t), a = RockPhysics.unit(F.C0), c = RockPhysics.unit(F.C1), turn = F.home ? e : _epSm(Math.min(1, F.t / 0.86)), r0 = _luLen(F.C0), r1 = _luLen(F.C1), dir = _rdSlerp(a, c, turn), base = b.r * 0.9;
  var r = base + Math.exp(Math.log(Math.max(1, r0 - base)) * (1 - e) + Math.log(Math.max(1, r1 - base)) * e) + F.hop * Math.pow(Math.max(0, 4 * turn * (1 - turn)), 1.5), C = dir.map(function (v) { return v * r; }); if (F.t > 0.75) { var m = _epSm((F.t - 0.75) / 0.25); C = C.map(function (v, i) { return v + (F.C1[i] - v) * m; }); }
  if (s && F.t < 1) { var q = _luLen(C), hit = s.ray(dir.map(function (v) { return v * b.R * 1.3; }), dir.map(function (v) { return -v; })), g = hit ? b.R * 1.3 - hit.t : 0, lo = g + Math.max(0.6, b.mean * 0.05 * Math.sin(Math.PI * F.t)); if (q < lo) { var k0 = lo / q; C = C.map(function (v) { return v * k0; }); } }
  var k = F.home ? e : _epSm(Math.min(1, F.t / 0.72)), L = F.L0.map(function (v, i) { return v + (F.L1[i] - v) * k; }); _rk.L = L; var v = _luAdd(C, L, -1), d = _luLen(v); state.cam.dist = d / RK_M; _rdSetDir(RockPhysics.fromBody(_rk.F, v.map(function (x) { return x / d; }))); _camVTheta = _camVPhi = 0; _lastInteractT = performance.now(); if (F.t >= 1) _rk.fly = null;
}
// On top of Apophis on 13 April 2029: the camera keeps the Earth in front of it, over
// the asteroid. Up is the normal of the pass, so the Earth moves along a level line
var RK_RIDE = { lift: 0.74, az: 3.1416 + 0.24, el: 0.10 }, RK_RIDE_TALL = { lift: 1.02, az: 3.1416 + 0.05, el: 0.16 };
function _rkRideView() { return W < H * 1.05 ? RK_RIDE_TALL : RK_RIDE; }
function _rkRideAxes(t) {
  if (_rk.rideAt === t && _rk.rideA) return _rk.rideA; var g = function (x) { var p = orbitPos(NEOS[_rk.idx], x), e = orbitPos(PLANETS[2], x); return [e.x - p.x, e.y - p.y, (e.z || 0) - (p.z || 0)]; };
  if (!_rk.nor) { var t0 = _evDay(NEOS[_rk.idx].t), n = RockPhysics.unit(RockPhysics.cross(g(t0 - 0.05), g(t0 + 0.05))); _rk.nor = n[2] < 0 ? n.map(function (v) { return -v; }) : n; }
  var d = g(t), L = _luLen(d), to = d.map(function (v) { return v / L; }), k = RockPhysics.dot(_rk.nor, to), up = RockPhysics.unit(_rk.nor.map(function (v, i) { return v - to[i] * k; })); _rk.rideAt = t; return _rk.rideA = { to: to, up: up, right: RockPhysics.cross(to, up), km: L * RK_M / 1000 };
}
// First look: from the lit side, turned so the light rakes across the ground
function _rkOrient(t) {
  if (_rk.ride) { _rkAxes(t); var r = _rkRideAxes(t), a = _rkRideView(), w = [0, 1, 2].map(function (i) { return Math.cos(a.el) * (Math.sin(a.az) * r.right[i] + Math.cos(a.az) * r.to[i]) + Math.sin(a.el) * r.up[i]; }); return { theta: Math.atan2(w[0], w[1]), phi: Math.asin(w[2]) }; }
  _rkAxes(t); var s = _rk.sun, z = _rkPole(), side = RockPhysics.unit(RockPhysics.cross(z, s)), at = function (a) { return RockPhysics.unit([0, 1, 2].map(function (i) { return s[i] * Math.cos(a) + side[i] * Math.sin(a) + z[i] * 0.16; })); };
  // A long body is seen from its side, not from the tip
  if (_rk.sideOf !== state.focusTarget) { _rk.sideOf = state.focusTarget; _rk.sideA = 0.927; if (!/bennu|ryugu/.test(_rk.id)) { var best = -9; for (var k = -15; k <= 15; k++) { var a0 = k * 0.087, c = RockPhysics.dot(at(a0), _rk.F.x), sc = 1 - c * c - 0.3 * Math.pow((Math.abs(a0) - 0.8) / 0.8, 2); if (Math.abs(k) > 3 && sc > best) { best = sc; _rk.sideA = a0; } } } }
  var v = at(_rk.sideA); return { theta: Math.atan2(v[0], v[1]), phi: Math.max(-1.4, Math.min(1.4, Math.asin(v[2]))) };
}
function _rkOrbitK() { if (_rk.on) return 0.9; return Math.max(0.05, Math.min(1, (state.cam.dist * RK_M / _rkBody().R - 1) / 1.4)); }
function _rkFrame(t) {
  var A = _rkActive() && _rkAxes(t); _frame.rock = A && !(_exitAnim && state.cam.dist > 1e-4) ? { id: _rk.id, pos: _rk.pos, x: _rk.F.x, y: _rk.F.y, z: _rk.F.z, sun: _rk.sun, focus: true } : null;
}


/* ── Places and names ────────────────────────────────────────────────────── */

// lat, lon in degrees (east), dist in metres. Positions: IAU gazetteer; the artificial crater
// from Arakawa et al. 2020; the landing of NEAR from its last picture (NSSDC)
var RK_PLACES = {
  bennu: [
    { key: 'nightingale', txt: 'Nightingale', name: 'Nightingale', sub: 'OSIRIS-REx touched the ground here on 20 October 2020 and left with a piece of Bennu.', lat: 55.9, lon: 41.8, dist: 46, el: 40, pin: true },
    { key: 'roc', txt: 'Roc', name: 'Roc Saxum', sub: 'The largest boulder on Bennu, about 95 m long.', lat: -23.46, lon: 25.36, dist: 190, el: 26 },
    { key: 'benben', txt: 'Benben', name: 'Benben Saxum', sub: 'A boulder 52 m wide that sticks out of the horizon.', lat: -45.86, lon: 127.59, dist: 130, el: 16 },
    { key: 'minokawa', txt: 'Minokawa', name: 'Minokawa', sub: 'A crater 181 m wide on the equator, the largest with a name.', lat: -8.8, lon: 269.1, dist: 250, el: 38 },
  ],
  ryugu: [
    { key: 'otohime', txt: 'Otohime', name: 'Otohime Saxum', sub: 'The largest boulder on Ryugu, 160 m wide, next to the south pole.', lat: -69.8, lon: 274.4, dist: 330, el: 24 },
    { key: 'urashima', txt: 'Urashima', name: 'Urashima', sub: 'The largest crater on Ryugu, 290 m wide.', lat: -8.1, lon: 92.9, dist: 420, el: 36 },
    { key: 'shot', txt: 'The shot', name: 'Artificial crater', sub: 'On 5 April 2019 Hayabusa2 fired a copper ball at this spot and opened a hole 14.5 m wide. These pictures are from 2018, before the shot.', lat: 7.9, lon: 301.3, dist: 95, el: 38, pin: true },
    { key: 'momotaro', txt: 'Momotaro', name: 'Momotaro', sub: 'A crater 190 m wide, named after the boy of the peach in a Japanese tale.', lat: -12.5, lon: 51.9, dist: 280, el: 32 },
  ],
  itokawa: [
    { key: 'muses', txt: 'MUSES-C', name: 'MUSES-C Regio', sub: 'A plain of pebbles. Hayabusa landed here in November 2005 and brought home the first grains from an asteroid.', lat: -70, lon: 60, dist: 150, el: 30 },
    { key: 'sagamihara', txt: 'Sagamihara', name: 'Sagamihara Regio', sub: 'The smooth ground around the north pole.', lat: 80, lon: 15, dist: 170, el: 28 },
    { key: 'komaba', txt: 'Komaba', name: 'Komaba', sub: 'A crater 28 m wide, on the head of the asteroid.', lat: -10, lon: 102, dist: 90, el: 36 },
  ],
  eros: [
    { key: 'himeros', txt: 'Himeros', name: 'Himeros', sub: 'A saddle 10 km wide that bites into one side of Eros.', lat: 21.2, lon: 77.7, dist: 15000, el: 28 },
    { key: 'psyche', txt: 'Psyche', name: 'Psyche', sub: 'A crater almost 5 km wide on the other side.', lat: 31.6, lon: 265.4, dist: 8200, el: 34 },
    { key: 'landing', txt: 'NEAR landing', name: 'NEAR Shoemaker', sub: 'It came down here on 12 February 2001, the first landing on an asteroid. It is still there.', lat: -35.7, lon: 80.5, dist: 900, el: 24, pin: true },
  ],
  apophis: [
    { key: 'tip', txt: 'The tip', name: 'The tip', sub: 'One end of the asteroid. Its shape comes from radar, the stones on the ground are drawn.', lat: 0, lon: 0, dist: 150, el: 24 },
    { key: 'top', txt: 'The top', name: 'The top', sub: 'Halfway between the two ends. Its shape comes from radar, the stones on the ground are drawn.', lat: 88, lon: 0, dist: 170, el: 24 },
  ],
};
var RK_WORDS = {
  bennu: { about: 'A pile of rubble 490 m wide. OSIRIS-REx brought a piece of it home in 2023.', size: '566 × 542 × 499 m', far: 'Shape and photos by OSIRIS\u2060-\u2060REx', near: 'Shape and photos by OSIRIS\u2060-\u2060REx. Stones under 10 cm are drawn' },
  ryugu: { about: 'A pile of rubble 900 m wide, darker than coal. Hayabusa2 brought 5 grams of it home in 2020.', size: '1,004 × 1,004 × 876 m', far: 'Shape and photos by Hayabusa2', near: 'Shape and photos by Hayabusa2. Stones under 1 m are drawn' },
  itokawa: { about: 'Two piles of rocks leaning on each other, 535 m long. Hayabusa brought home the first grains from an asteroid in 2010.', size: '535 × 294 × 209 m', far: 'Shape measured by Hayabusa', near: 'Shape measured by Hayabusa. Stones under 2 m are drawn' },
  eros: { about: 'One block of stone 34 km long. NEAR Shoemaker spent a year around it and landed in 2001.', size: '34 × 11 × 11 km', far: 'Shape measured by NEAR Shoemaker', near: 'Shape measured by NEAR Shoemaker. Stones under 50 m are drawn' },
  apophis: { about: 'About 340 m of rock. On 13 April 2029 it passes closer to us than the TV satellites.', size: 'about 340 m', far: 'Shape from radar. The ground is an illustration', near: 'The ground is an illustration: no probe has been there' },
};
var RK_KIND = { AA: 'Crater', SA: 'Boulder', RE: 'Region', DO: 'Ridge', FO: 'Trench' };
fetch('/assets/ast/names.json').then(function (r) { return r.json(); }).then(function (N) { for (var k in N) _rk.names[k] = N[k].map(function (n) { return { n: n[0], lat: n[1], lon: n[2], d: n[3], k: n[4], o: n[5], v: RockPhysics.point(n[1], n[2]) }; }); }).catch(function () { /* the shape works without names */ });

/** A place by key. Works from anywhere on the radar */
function rockGo(key) {
  if (key === 'ride') { evGo('apophis-2029'); return; } var id = null, s = null; for (var k in RK_PLACES) RK_PLACES[k].forEach(function (p) { if (p.key === key) { id = k; s = p; } }); if (!s) return;
  var go = function () { if (_rk.ride) { _rk.ride = false; _rk.basis = 0; } _rkDaylight(s); _rk.place = s; _rkGo(function () { return _rkGroundOn(RockPhysics.point(s.lat, s.lon)).p; }, { dist: s.dist * (W < H ? 1.25 : 1), el: s.el, az: null, sun: 65 }); _rk.place = s; };
  if (_rkActive() && _rkOf(state.focusTarget) === id && _focusFollow) { if (_ev.cur) evLeave(); go(); return; }
  var i = NEOS.findIndex(function (n) { return RockPhysics.byDes(n.id) === id; }); if (i < 0) return; state.selectedId = NEOS[i].id; renderSelected(); _focusFromSearch({ type: 'neo', idx: i }); _rk.want = { f: go };
}
// These worlds turn in hours: if it is night at the place, the clock moves on to its next morning
function _rkDaylight(s) {
  _rk.note = null; if (_ev.cur) return; var id = _rk.id, i = _rk.idx, u = _rkShape().up(_rkGroundOn(RockPhysics.point(s.lat, s.lon)).p, _rkBody().mean * 0.18), alt = function (t) { var p = orbitPos(NEOS[i], t), F = RockPhysics.axes(id, SIM_EPOCH_D_TT + t); return Math.asin(Math.max(-1, Math.min(1, RockPhysics.dot(u, RockPhysics.toBody(F, RockPhysics.unit([-p.x, -p.y, -(p.z || 0)])))))) * 57.29577951; };
  var t0 = state.simTime; if (alt(t0) > 9) return; var T = RockPhysics.hours(id) / 24, best = -90, at = t0; for (var k = 1; k <= 180; k++) { var a = alt(t0 + T * k / 180); if (a > best) { best = a; at = t0 + T * k / 180; } if (a > 34) break; }
  _rk.noteAt = performance.now(); if (best < 6) { _rk.note = 'The Sun does not rise here at this time of its year'; return; } tmGo(_epMs(at), false); _rk.note = 'It was night there, so the clock moved to ' + _evFmt(_epMs(at), { hour: '2-digit', minute: '2-digit' });
}
/** The pass of 13 April 2029 seen from the asteroid itself; called by evGo */
function rockRide() { var i = NEOS.findIndex(function (n) { return n.id === '99942'; }); _rk.wantRide = true; if (state.focusTarget && state.focusTarget.type === 'neo' && state.focusTarget.idx === i) _switchFocus({ type: 'neo', idx: i }); else _focusFromSearch({ type: 'neo', idx: i }); _rk.wantRide = false; }

// Body axes (metres) -> pixels
function _rkScreen(p) { var C = _rkCam(), r = RockPhysics.fromBody(_rk.F, _luAdd(p, C, -1)), m = _renderer.camera.matrixWorld.elements, P = _renderer.camera.projectionMatrix.elements, z = -(r[0] * m[8] + r[1] * m[9] + r[2] * m[10]); if (z <= 0.01) return null; return { x: ((r[0] * m[0] + r[1] * m[1] + r[2] * m[2]) * P[0] / z * 0.5 + 0.5) * W, y: (0.5 - (r[0] * m[4] + r[1] * m[5] + r[2] * m[6]) * P[5] / z * 0.5) * H, z: z }; }
function _rkSeen(p, C) { var v = _luAdd(p, C, -1), L = _luLen(v), h = _rkShape().ray(C, v.map(function (x) { return x / L; }), L * 1.02); return !h || h.t > L - Math.max(1.5, L * 0.012); }
function _rkLabels(g) {
  if (!_rkActive() || _exitAnim) { _rkPinHide(); return; } var v = _renderer._rockView, id = _rk.id; g.save(); g.textAlign = 'center';
  if (!v.on || v.px < 3) { var q0 = ws(_rk.pos[0], _rk.pos[1], _rk.pos[2]); if (q0) { g.fillStyle = '#fff'; g.beginPath(); g.arc(q0.x, q0.y, 2.6, 0, 6.2832); g.fill(); g.strokeStyle = 'rgba(243,245,249,0.6)'; g.lineWidth = 1.2; g.beginPath(); g.arc(q0.x, q0.y, 9, 0, 6.2832); g.stroke(); } }
  if (_rk.ride && _focusFollow) _rkRideLabels(g);
  var pin = _rk.place; if (_rkShape() && pin && pin.pin && _focusFollow && !_rk.ride) {
    if (!pin.p) pin.p = _rkGroundOn(RockPhysics.point(pin.lat, pin.lon)).p; var qp = _rkScreen(pin.p), t0 = performance.now(); if (!(t0 - pin.at < 200)) { pin.at = t0; pin.seen = _rkSeen(pin.p, _rkCam()); }
    if (qp && pin.seen) { g.textAlign = 'left'; g.strokeStyle = 'rgba(243,245,249,0.95)'; g.lineWidth = 1.5; g.beginPath(); g.arc(qp.x, qp.y, 6, 0, 6.2832); g.stroke(); _epTag(g, qp.x + 13, qp.y + 4, pin.name, 'rgba(243,245,249,0.98)', true); g.textAlign = 'center'; }
  }
  var s = _rkShape(), L = _rk.names[id]; if (s && L && _rk.show && _focusFollow && v.px > 90 && !_rk.ride) {
    var C = _rkCam(), used = [], now = performance.now(), n = 0;
    for (var i = 0; i < L.length && n < 16; i++) {
      var c = L[i]; if (!c.p) { var h = _rkGroundOn(c.v); c.p = h.p; c.u = s.up(h.p, Math.max(6, c.d * 0.4)); } var q = _rkScreen(c.p); if (!q || q.x < 20 || q.x > W - 20 || q.y < 16 || q.y > H - 8) continue; var px = (c.d || 3000) / q.z / _renderer._wpp1; if ((px < 26 || px > H * 1.8) && !(_rk.place && _rk.place.name === c.n)) continue; if (RockPhysics.dot(c.u, _luAdd(C, c.p, -1)) < 0) continue;
      if (!(now - c.at < 260 + i * 9)) { c.at = now; c.on = _rkSeen(c.p, C); } if (!c.on) continue;
      g.font = Math.min(15, 11.5 + px / 60) + 'px "Archivo", sans-serif'; var w = g.measureText(c.n).width; if (hudOver(q.x - w / 2, q.y, w) || used.some(function (b) { return Math.abs(b[0] - q.x) < (b[2] + w) / 2 + 10 && Math.abs(b[1] - q.y) < 18; })) continue; used.push([q.x, q.y, w]); n++;
      g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(4,7,14,0.62)'; g.strokeText(c.n, q.x, q.y + 1.5); g.fillStyle = 'rgba(240,244,255,0.94)'; g.fillText(c.n, q.x, q.y + 1.5);
    }
  }
  g.restore(); _rkPinPlace(g);
}
function _rkRideLabels(g) {
  var A = _rkRideAxes(state.simTime), e = _frame.planets[2], q = ws(e.x, e.y, e.z || 0), wide = 2 * Math.asin(Math.min(1, 6371 / A.km)) * 57.29577951, mo = _luAxes(state.simTime).pos, m = ws(mo[0], mo[1], mo[2]); g.textAlign = 'left';
  if (q) { var r = wide / 2 / 57.29577951 / _renderer._wpp1, up = q.y - r - 14, x = Math.max(12, Math.min(W - 200, q.x + r * 0.72 + 10)), y = up > 60 ? q.y - r * 0.72 : q.y + r * 0.8; if (!hudOver(x, y, 170)) { _epTag(g, x, y, 'Earth', 'rgba(243,245,249,0.98)', true); _epTag(g, x, y + 16, Math.round(A.km / 10) * 10 > 99999 ? hudKmWords(Math.round(A.km / 1000) * 1000) : hudKmWords(Math.round(A.km / 10) * 10), 'rgba(222,228,240,0.95)'); } }
  if (m && m.x > 0 && m.x < W && m.y > 0 && m.y < H && !_rkBehind(mo)) { g.strokeStyle = 'rgba(243,245,249,0.55)'; g.lineWidth = 1; g.beginPath(); g.arc(m.x, m.y, 8, 0, 6.2832); g.stroke(); _epTag(g, m.x + 13, m.y + 3, 'Moon', 'rgba(223,230,245,0.95)'); }
}
// Is a far away point hidden by the asteroid?
function _rkBehind(w) { var s = _rkShape(); if (!s) return false; var C = _rkCam(), d = RockPhysics.unit(RockPhysics.toBody(_rk.F, [0, 1, 2].map(function (i) { return w[i] - _rk.pos[i]; }))); return !!s.ray(C, d); }

/* ── Clicks ──────────────────────────────────────────────────────────────── */

function _rkRay(mx, my) { var m = _renderer.camera.matrixWorld.elements, P = _renderer.camera.projectionMatrix.elements, x = (mx / W * 2 - 1) / P[0], y = (1 - my / H * 2) / P[5]; return RockPhysics.unit(RockPhysics.toBody(_rk.F, [m[0] * x + m[4] * y - m[8], m[1] * x + m[5] * y - m[9], m[2] * x + m[6] * y - m[10]])); }
function _rkPick(mx, my) { var s = _rkShape(); return s ? s.ray(_rkCam(), _rkRay(mx, my)) : null; }
function _rkClick(mx, my, dbl) {
  if (!_rkActive() || !_focusFollow || _rk.fly || !_renderer._rockView.on) return false; if (_rk.ride) return true; var h = _rkPick(mx, my); if (!h) { _rkPinHide(true); return false; } var b = _rkBody();
  if (dbl) { var D = _rk.on ? Math.max(1.6, state.cam.dist * RK_M * 0.42) : b.mean * 0.6; _rk.place = null; _rkGo(h.p, { dist: D, el: _rk.on ? Math.max(12, Math.min(60, Math.asin(Math.max(-1, Math.min(1, RockPhysics.dot(RockPhysics.toBody(_rk.F, _rdDir()), _rk.up)))) * 57.3)) : 32, az: null }); return true; }
  var P = RockPhysics.place(h.p), u = _rkShape().up(h.p, b.mean * 0.03), L = _rk.names[_rk.id] || [], near = null, best = 1e12; L.forEach(function (c) { if (!c.p) return; var r = _luLen(_luAdd(c.p, h.p, -1)); if (r < (c.d || 2000) * 0.55 && c.d < best) { best = c.d || 1e6; near = c; } });
  var alt = Math.asin(Math.max(-1, Math.min(1, RockPhysics.dot(u, _rk.sb)))) * 57.29577951, esc = function (x) { return String(x).replace(/[&<>]/g, ''); }, box = document.getElementById('moon-pin'); _rk.pin = { p: h.p };
  box.innerHTML = '<header>' + Math.abs(P.lat).toFixed(1) + '° ' + (P.lat >= 0 ? 'N' : 'S') + ', ' + P.lon.toFixed(1) + '° E</header><p class="ep-big mp-name">' + (near ? esc(near.n) : b.name) + '</p>' + (near && near.d ? _magRow(RK_KIND[near.k] || 'Place', _rkM(near.d) + ' wide') : '') + _magRow('Sun', alt > 0 ? Math.round(alt) + '° up' : 'set, ' + Math.round(-alt) + '° below') + _magRow('From the middle', _rkM(_luLen(h.p))) + (near && near.o ? '<p class="ep-src">' + esc(near.o) + '</p>' : ''); box.hidden = false; return true;
}
function _rkM(m) { return m >= 10000 ? (m / 1000).toFixed(1) + ' km' : m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m >= 10 ? Math.round(m) + ' m' : m >= 1 ? m.toFixed(1) + ' m' : Math.round(m * 100) + ' cm'; }
function _rkPinPlace(g) {
  var b = document.getElementById('moon-pin'); if (!_rk.pin || _rk.fly) { if (_rk.pin && !b.hidden) b.hidden = true; return; } var s = _rkSeen(_rk.pin.p, _rkCam()) ? _rkScreen(_rk.pin.p) : null; b.hidden = false; b.style.visibility = s ? '' : 'hidden'; if (!s) return;
  g.save(); g.strokeStyle = '#fff'; g.fillStyle = 'rgba(141,184,255,0.95)'; g.lineWidth = 1.4; g.beginPath(); g.arc(s.x, s.y, 4, 0, 6.2832); g.fill(); g.stroke(); g.restore(); var w = b.offsetWidth, h = b.offsetHeight, x = s.x + 16 + w > W - 8 ? s.x - w - 16 : s.x + 16; b.style.transform = 'translate(' + Math.round(Math.max(6, x)) + 'px,' + Math.round(Math.max(8, Math.min(H - h - 8, s.y - 24))) + 'px)';
}
function _rkPinHide(drop) { if (!_rk.pin) return; if (drop) _rk.pin = null; var b = document.getElementById('moon-pin'); if (b && !b.hidden) b.hidden = true; }

/* ── Panel ───────────────────────────────────────────────────────────────── */

function _rkNotice() { var v = _renderer._rockView, w = RK_WORDS[_rk.id]; if (!w) return null; if (!_rkShape()) return (v.data[_rk.id] || {}).state < 0 ? 'The shape of ' + _rkBody().name + ' did not load. Trying again in a moment' : 'Loading the shape of ' + _rkBody().name; if (_rk.note && _rk.on && performance.now() - _rk.noteAt < 12000) return _rk.note; return v.alt < _rkBody().mean * 0.7 ? w.near : w.far; }
function _rkHours(h) { var a = Math.floor(h), m = Math.round((h - a) * 60); return a + ' h ' + String(m).padStart(2, '0') + ' min'; }
function _rkHud(force) {
  var box = document.getElementById('fh-rock'); if (!box) return; var on = _rkActive() && !!_rk.id, now = performance.now(), b = on && _rkBody();
  if (box.hidden === on || (on && box.dataset.id !== _rk.id)) {
    box.hidden = !on; force = true; if (on) { box.dataset.id = _rk.id; var c = document.getElementById('fh-rock-chips'); c.textContent = ''; RK_PLACES[_rk.id].forEach(function (p) { var x = document.createElement('button'); x.type = 'button'; x.dataset.go = p.key; x.textContent = p.txt; c.appendChild(x); }); document.getElementById('fh-rock-ride').hidden = _rk.id !== 'apophis'; document.getElementById('fh-rock-names').hidden = _rk.id === 'apophis'; }
  }
  if (!on || (!force && now - _rk.hud < 400)) return; _rk.hud = now; if (!_rk.F) return; var esc = RockPhysics.escape(_rk.id), rows = _magRow('Size', RK_WORDS[_rk.id].size) + _magRow(b.tumble ? 'Tumbles in' : 'One day lasts', _rkHours(RockPhysics.hours(_rk.id))) + _magRow('Escape speed', esc < 1 ? Math.round(esc * 100) + ' cm/s' : esc.toFixed(1) + ' m/s');
  if (_rk.on && _rk.up) { var a = Math.asin(Math.max(-1, Math.min(1, RockPhysics.dot(_rk.up, _rk.sb)))) * 57.29577951; rows += _magRow('Sun', a > 0 ? Math.max(1, Math.round(a)) + '° up' : 'set'); }
  document.getElementById('fh-rock-rows').innerHTML = rows; hudBack(_rk.on ? 'Back to the whole asteroid' : ''); _refreshReprNotice(); document.querySelectorAll('#fh-rock-chips button').forEach(function (x) { x.classList.toggle('on', !!_rk.place && _rk.on && x.dataset.go === _rk.place.key); });
}
function _rkFocusHud(t) {
  _rkAxes(t); var e = orbitPos(PLANETS[2], t), a = _renderer._rockView.alt; _fhVelK.textContent = 'Speed'; _fhVel.textContent = _speedKms(_focusTargetPos, t).toFixed(1) + ' km/s'; _fhSunK.textContent = 'From the Earth'; _fhSun.textContent = hudKmWords(Math.hypot(_rk.pos[0] - e.x, _rk.pos[1] - e.y, _rk.pos[2] - (e.z || 0)) * EV_AU);
  _fhEarthK.textContent = 'Altitude'; _fhEarth.textContent = _rkShape() && a > 0 ? _rkM(a) : '—';
}
document.addEventListener('DOMContentLoaded', function () {
  var box = document.getElementById('fh-rock'); if (!box) return;
  box.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; b.blur(); if (b.id === 'fh-rock-ride') rockGo('ride'); else if (b.dataset.go) rockGo(b.dataset.go); else if (b.id === 'fh-rock-names') { _rk.show = !_rk.show; b.classList.toggle('on', _rk.show); b.setAttribute('aria-pressed', _rk.show); } });
});
