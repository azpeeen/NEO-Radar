// ─── The Moon on the page: camera, sites, names, panel ──────────────────────
// Classic script loaded before the page's own (page globals only at call time).
// Physics: MoonPhysics (/js/moonphysics.js). Picture: MoonView in the renderer.
//
// The focus stays on the Moon the whole time. In orbit the camera looks at its
// centre; near the ground the target leaves the centre and sits on a place, with
// angles measured from that place's horizon, so the wheel and the drag that turn
// the globe also take you around a crater. Vectors are km in Moon-fixed axes.

var LU_AU = 149597870.7, LU_R = 1737.4, LU_DOWN = 70;           // under this height (km) the camera comes down on a place
var LU_SITES = [
  { key: '11', txt: 'Apollo 11', name: 'Apollo 11', sub: 'Sea of Tranquility, 20 July 1969', lat: 0.673302, lon: 23.473333, n: 11, dist: 0.42, az: 205, el: 24 },
  { key: '12', txt: '12', name: 'Apollo 12', sub: 'Ocean of Storms, 19 November 1969', lat: -3.009217, lon: -23.421149, n: 12, dist: 0.8, az: 200, el: 40 },
  { key: '14', txt: '14', name: 'Apollo 14', sub: 'Fra Mauro, 5 February 1971', lat: -3.645203, lon: -17.471339, n: 14, dist: 0.8, az: 200, el: 40 },
  { key: '15', txt: '15', name: 'Apollo 15', sub: 'Hadley Rille, 30 July 1971', lat: 26.132669, lon: 3.63345, n: 15, dist: 7, az: 40, el: 16 },
  { key: '16', txt: '16', name: 'Apollo 16', sub: 'Descartes highlands, 21 April 1972', lat: -8.971619, lon: 15.501315, n: 16, dist: 0.8, az: 200, el: 40 },
  { key: '17', txt: '17', name: 'Apollo 17', sub: 'Taurus-Littrow valley, 11 December 1972', lat: 20.191143, lon: 30.772193, n: 17, dist: 9, az: 100, el: 14 },
];
var LU_PLACES = [
  { key: 'tycho', txt: 'Tycho', name: 'Tycho', sub: 'A crater 85 km wide, dug by an impact about 108 million years ago.', lat: -43.30, lon: -11.22, dist: 95, az: 160, el: 24 },
  { key: 'copernicus', txt: 'Copernicus', name: 'Copernicus', sub: 'A crater 96 km wide with walls in steps, like a giant staircase.', lat: 9.62, lon: -20.08, dist: 110, az: 170, el: 26 },
  { key: 'hadley', txt: 'Apennine mountains', name: 'Apennine mountains', sub: 'Mountains over 4 km high, next to the valley where Apollo 15 landed.', lat: 25.2, lon: 2.6, dist: 90, az: 230, el: 15 },
  { key: 'alps', txt: 'Alpine Valley', name: 'Alpine Valley', sub: 'A straight trench 166 km long, cut through the Alps of the Moon.', lat: 48.9, lon: 2.6, dist: 150, az: 200, el: 28 },
  { key: 'straight', txt: 'Straight Wall', name: 'Straight Wall', sub: 'A crack in the ground 110 km long, with one side about 300 m higher.', lat: -21.7, lon: -7.8, dist: 85, az: 110, el: 20 },
  { key: 'clavius', txt: 'Clavius', name: 'Clavius', sub: 'A crater 231 km wide, big enough to hold a curved chain of others.', lat: -58.4, lon: -14.4, dist: 290, az: 0, el: 30 },
];

var _lu = {
  F: null, at: NaN, earth: null, sun: null, pos: null, shine: 0,
  on: false, u: null, h: 0, L: [0, 0, 0], basis: 0, fly: null, orb: null, lens: 1, lensNow: 1,
  names: null, show: true, pin: null, hud: 0, want: null, place: null,
};

function _luActive() { var f = state.focusTarget; return !!f && f.type === 'moon' && f.id === 'moon'; }
function _luAxes(t) {
  if (_lu.at === t) return _lu; var l = moonLocalPos(MOONS_BY_ID.moon, t), e = orbitPos(PLANETS[2], t);
  _lu.at = t; _lu.F = MoonPhysics.axes(Astronomy, Astronomy.AstroTime.FromTerrestrialTime(SIM_EPOCH_D_TT + t));
  _lu.pos = [e.x + l.x, e.y + l.y, (e.z || 0) + l.z]; _lu.earth = [-l.x * LU_AU, -l.y * LU_AU, -l.z * LU_AU]; _lu.sunK = _lu.pos.map(function (v) { return -v * LU_AU; }); _lu.sun = MoonPhysics.unit(_lu.sunK);
  _lu.sb = MoonPhysics.toBody(_lu.F, _lu.sun); _lu.eb = MoonPhysics.toBody(_lu.F, _lu.earth); _lu.shine = 0.0056 * Math.pow(MoonPhysics.earthPhase(_lu.sunK, _lu.earth), 1.4); return _lu;
}
function _luGround(u) { var p = MoonPhysics.place(u); return _renderer._moonView.height(p.lat, p.lon); }
function _luAdd(a, b, k) { return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; }
function _luLen(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }
// Camera, km from the Moon's centre, Moon axes
function _luCam() { var d = MoonPhysics.toBody(_lu.F, _rdDir()); return _luAdd(_lu.L, d, state.cam.dist * LU_AU); }

/* ── Camera ──────────────────────────────────────────────────────────────── */

// Angles measured on the Moon's own axes, or on the horizon of the place in view
function _luBasis(t) {
  if (!_luActive() || _exitAnim || _pilot.active) return; if (!_focusFollow) return;
  var A = _luAxes(t), F = A.F, B;
  if (_lu.on && _lu.u) { var q = MoonPhysics.local(_lu.u); B = [q.e, q.n, q.u].map(function (v) { return MoonPhysics.fromBody(F, v); }); } else B = [F.x, F.y, F.z];
  var kind = _lu.on ? 2 : 1;
  if (_lu.basis !== kind) { var d = _rdDir(); _frame.cam.basis = B; _rdSetDir(d); _lu.basis = kind; _rd.up0 = _rd.up.slice(); _rd.upT = 0; _rd.upDur = _lu.fly ? _lu.fly.dur * 0.8 : 1.4; _camVTheta = _camVPhi = 0; }
  else _frame.cam.basis = B;
}
function _luReset() { if (!_lu.basis && !_lu.on) return; _lu.on = false; _lu.u = null; _lu.fly = _lu.orb = null; _lu.L = [0, 0, 0]; _lu.basis = 0; _lu.place = null; _lu.lens = 1; _renderer._moonView.setSite(null); _rdPlane(0, 1.2); _luPinHide(true); }
function _luBack() { if (!_luActive() || !(_lu.on || _lu.orb) || _exitAnim) return false; _luHome(); return true; }

// Offset of the camera's target from the Moon's centre, AU, ecliptic
function _luTick(dt, t) {
  _luAxes(t);
  if (_lu.want && _focusFollow) { var w = _lu.want; if (_renderer._moonView.state || (w.n = (w.n || 0) + dt) > 6) { _lu.want = null; w.f(); } }
  if (_lu.orb) _luOrbStep(dt); else if (_lu.fly) _luFlyStep(dt); else if (_lu.on) {
    var g = _luGround(_lu.u); _lu.h += (g - _lu.h) * (1 - Math.exp(-dt * 5)); _lu.L = _lu.u.map(function (v) { return v * (LU_R + _lu.h); }); _luClear();
  } else { var c = _luCam(), D = _luLen(c), low = (LU_R + _luGround(MoonPhysics.unit(c)) + LU_DOWN * 0.9) / LU_AU; if (state.cam.dist < low) state.cam.dist = low; }
  var k = 1 - Math.exp(-dt * 2.2); _lu.lensNow *= Math.pow(_lu.lens / _lu.lensNow, k); if (Math.abs(_lu.lensNow - _lu.lens) < 1e-3) _lu.lensNow = _lu.lens; _frame.cam.zoom = _lu.lensNow;
  return MoonPhysics.fromBody(_lu.F, _lu.L).map(function (v) { return v / LU_AU; });
}
// Keep the camera out of the ground: raise it over whatever hill it backs into
function _luClear() {
  for (var i = 0; i < 14; i++) {
    var c = _luCam(), D = _luLen(c), gap = Math.max(0.003, Math.min(0.25, state.cam.dist * LU_AU * 0.03)); if (D - LU_R - _luGround([c[0] / D, c[1] / D, c[2] / D]) > gap) return;
    if (state.cam.phi > 1.45) return; state.cam.phi += 0.035; if (_camVPhi < 0) _camVPhi = 0;
  }
}
function _luDolly(f) {
  if (_lu.fly) return; var c = state.cam, k = LU_AU; if (_lu.orb) _luOrbStop();
  if (_lu.on) {
    var lo = _lu.place && _lu.place.n && _luNear() ? 0.016 : 0.12; c.dist = Math.max(lo / k, c.dist * f);
    if (f > 1 && c.dist * k > 1100) _luHome(); return;
  }
  var C = _luCam(), D = _luLen(C), g = LU_R + _luGround(MoonPhysics.unit(C)), h = Math.max(1, D - g);
  if (f < 1 && h * f < LU_DOWN && _renderer._moonView.state) { var u = MoonPhysics.unit(C); _luGo(u, { dist: 95, el: 32, az: null, dur: 2.6 }); return; }
  c.dist = Math.min(CAM_MAX_DIST, (g + h * f) / k);
}
function _luNear() { var s = _lu.place; return s && MoonPhysics.range(MoonPhysics.point(s.lat, s.lon), _lu.u) < 2; }

/** Flies down to a place. o: dist km, el and az degrees (az: where the camera stands, from north), dur */
function _luGo(u, o) {
  if (!_focusFollow) { _lu.want = { f: function () { _luGo(u, o); } }; return; }
  if (_lu.orb) _lu.orb = null;
  var C0 = _luCam(), L0 = _lu.L.slice(), was = _lu.on, d = _rdDir(); u = MoonPhysics.unit(u); var h = _luGround(u), L1 = u.map(function (v) { return v * (LU_R + h); }), q = MoonPhysics.local(u);
  if (o.az == null) { var b = MoonPhysics.toBody(_lu.F, was ? d : _rd.up.map(function (v) { return -v; })); o.az = Math.atan2(MoonPhysics.dot(b, q.e), MoonPhysics.dot(b, q.n)) * 57.29577951; }
  var az = o.az / 57.29577951, el = o.el / 57.29577951, dir = [0, 1, 2].map(function (i) { return Math.cos(el) * (Math.sin(az) * q.e[i] + Math.cos(az) * q.n[i]) + Math.sin(el) * q.u[i]; }), C1 = _luAdd(L1, dir, o.dist);
  var far = MoonPhysics.range(MoonPhysics.unit(C0), u), H0 = _luLen(C0) - LU_R;
  _lu.fly = { t: 0, dur: o.dur || Math.min(6.5, 3.2 + far / 2200 + (H0 > 3000 ? 1.2 : 0)), C0: C0, L0: L0, C1: C1, L1: L1, h1: h, u: u, hop: Math.max(0, Math.min(1500, far * 0.42) - Math.max(H0, 0)) };
  _lu.on = true; _lu.u = u; _lu.h = h; _lu.lens = o.lens || 1; if (was) { _rd.up0 = _rd.up.slice(); _rd.upT = 0; _rd.upDur = _lu.fly.dur * 0.8; var keep = _rdDir(), B = MoonPhysics.local(u); _frame.cam.basis = [B.e, B.n, B.u].map(function (v) { return MoonPhysics.fromBody(_lu.F, v); }); _rdSetDir(keep); } else _lu.basis = 0;
  _luPinHide(true);
}
/** Back up to the whole Moon */
function _luHome() {
  var C0 = _luCam(), u = MoonPhysics.unit(C0), D = _focusBaseDist * LU_AU; _lu.orb = null; _lu.lens = 1;
  _lu.fly = { t: 0, dur: 3.2, C0: C0, L0: _lu.L.slice(), C1: u.map(function (v) { return v * D; }), L1: [0, 0, 0], home: true, hop: 0 }; _lu.on = false; _lu.basis = 0; _lu.place = null; _renderer._moonView.setSite(null); _luPinHide(true);
}
function _luFlyStep(dt) {
  var F = _lu.fly; F.t = Math.min(1, F.t + dt / F.dur); if (!F.home) { var g = _luGround(F.u); if (Math.abs(g - F.h1) > 1e-4) { var dh = (g - F.h1) * (1 - Math.exp(-dt * 4)); F.h1 += dh; F.C1 = _luAdd(F.C1, F.u, dh); F.L1 = _luAdd(F.L1, F.u, dh); _lu.h = F.h1; } }
  var s = _epSm(F.t), a = MoonPhysics.unit(F.C0), b = MoonPhysics.unit(F.C1), h0 = Math.max(0.05, _luLen(F.C0) - LU_R + 3), h1 = Math.max(0.05, _luLen(F.C1) - LU_R + 3);      // +3: some places lie below the mean sphere
  var turn = F.home ? _epSm(F.t) : _epSm(Math.min(1, F.t / 0.86)), h = Math.exp(Math.log(h0) + (Math.log(h1) - Math.log(h0)) * s) - 3 + F.hop * Math.pow(Math.max(0, 4 * turn * (1 - turn)), 1.5), dir = _rdSlerp(a, b, turn), C = dir.map(function (v) { return v * (LU_R + h); });
  if (F.t > 0.8) { var m = _epSm((F.t - 0.8) / 0.2); C = C.map(function (v, i) { return v + (F.C1[i] - v) * m; }); }
  var gd = _luGround(dir), r = _luLen(C), lo = LU_R + gd + 0.004; if (r < lo) C = C.map(function (v) { return v * lo / r; });
  var k = F.home ? _epSm(F.t) : _epSm(Math.min(1, F.t / 0.72)), L;
  if (_luLen(F.L0) > 100 && !F.home) { var l = _rdSlerp(MoonPhysics.unit(F.L0), MoonPhysics.unit(F.L1), k), rr = _luLen(F.L0) + (_luLen(F.L1) - _luLen(F.L0)) * k; L = l.map(function (v) { return v * rr; }); } else L = F.L0.map(function (v, i) { return v + (F.L1[i] - v) * k; });
  _lu.L = L; var v = _luAdd(C, L, -1), d = _luLen(v); state.cam.dist = d / LU_AU; _rdSetDir(MoonPhysics.fromBody(_lu.F, v.map(function (x) { return x / d; }))); _camVTheta = _camVPhi = 0; _lastInteractT = performance.now();
  if (F.t >= 1) _lu.fly = null;
}

// The Earth coming up over the horizon, from the height Apollo 8 flew at. The orbit
// passes under the real Earth and over ground the Sun is lighting right now
function _luRise(lens) {
  if (!_focusFollow) { _lu.want = { f: function () { _luRise(lens); } }; return; }
  var e = MoonPhysics.unit(_lu.eb), s = _lu.sb, c = MoonPhysics.dot(e, s), sp = MoonPhysics.unit([0, 1, 2].map(function (i) { return s[i] - c * e[i]; })), S = Math.sqrt(Math.max(1e-6, 1 - c * c)), side = MoonPhysics.cross(e, sp), sa = Math.min(0.40, S) / S, sb = Math.sqrt(1 - sa * sa), q = [0, 1, 2].map(function (i) { return sp[i] * sa + side[i] * sb * (side[2] > 0 ? 1 : -1); });
  _lu.fly = null; _lu.on = false; _lu.basis = 0; _lu.place = null; _renderer._moonView.setSite(null); _lu.lens = lens || 3.2; _lu.lensNow = _lu.lens; _lu.orb = { e: e, q: q, psi: 0.372, t: 0 }; _lu.want = null; _luOrbStep(0); _renderer._moonView.snap = true; _luPinHide(true);
}
function _luOrbStep(dt) {
  var O = _lu.orb, h = 110, r = LU_R + h, dip = Math.acos(LU_R / r); O.t += dt; if (O.psi > dip - 0.115) O.psi -= dt * 0.0076 * Math.min(1, O.t / 2.5);      // 8 times the real speed of an orbit that low
  var c = Math.cos(O.psi), s = Math.sin(O.psi), u = [0, 1, 2].map(function (i) { return O.q[i] * c - O.e[i] * s; }), f = [0, 1, 2].map(function (i) { return O.e[i] * c + O.q[i] * s; }), p = dip + 0.020, C = u.map(function (v) { return v * r; }), g = [0, 1, 2].map(function (i) { return f[i] * Math.cos(p) - u[i] * Math.sin(p); }), D = 560;
  _lu.L = _luAdd(C, g, D); state.cam.dist = D / LU_AU; var U = MoonPhysics.fromBody(_lu.F, u), k = MoonPhysics.fromBody(_lu.F, f); _frame.cam.basis = [MoonPhysics.cross(k, U), k, U]; _lu.basis = 1; _rd.up = U; _rd.upT = 1; _frame.cam.up = U;
  _rdSetDir(MoonPhysics.fromBody(_lu.F, g.map(function (v) { return -v; }))); _camVTheta = _camVPhi = 0; _lastInteractT = performance.now();
}
function _luOrbStop() { if (!_lu.orb) return; var u = MoonPhysics.unit(_lu.L), C = _luCam(); _lu.orb = null; _luGo(u, { dist: Math.max(60, _luLen(_luAdd(C, u.map(function (v) { return v * (LU_R + _luGround(u)); }), -1))), el: 14, az: null, dur: 1.6, lens: 1 }); }

// First look: from the Earth's side, turned to where the light rakes across the ground
function _moonOrient(t) {
  _luAxes(t); var s = _lu.sun, e = MoonPhysics.unit(_lu.earth), c = Math.acos(Math.max(-1, Math.min(1, MoonPhysics.dot(s, e)))), want = 1.05, v = c < want ? e : _rdSlerp(s, e, want / c);
  return { theta: Math.atan2(v[0], v[1]), phi: Math.max(-1.4, Math.min(1.4, Math.asin(v[2]))) };
}
function _luOrbitK() { if (_lu.on) return 0.9; return Math.max(0.02, Math.min(1, (state.cam.dist * LU_AU / LU_R - 1) / 1.6)); }

/* ── Per frame ───────────────────────────────────────────────────────────── */

function _moonTick(dt, t) {
  var A = _luAxes(t), act = _luActive(), c = state.cam, d = _rdDir(), k = LU_AU, e = _frame.planets[2]; if (!act && _frame.cam.zoom !== 1) { _frame.cam.zoom = 1; _lu.lens = _lu.lensNow = 1; }
  var C = [c.tx + d[0] * c.dist, c.ty + d[1] * c.dist, c.tz + d[2] * c.dist], pos = A.pos.slice();
  _frame.moonb = { pos: pos, x: A.F.x, y: A.F.y, z: A.F.z, sun: A.sun, earth: A.earth, shine: A.shine, focus: act && !_exitAnim, eyeEarth: _pilot.active ? 1e9 : Math.hypot(C[0] - e.x, C[1] - e.y, C[2] - (e.z || 0)) * k };
  var D = Math.hypot(C[0] - pos[0], C[1] - pos[1], C[2] - pos[2]) * k; _frame.moonb.near = act && !_exitAnim && D < LU_R * 14;
  if (act && !_lu.names && !_lu.asked) { _lu.asked = true; fetch('/api/moon/names').then(function (r) { return r.json(); }).then(function (L) { _lu.names = L.map(function (n) { return { n: n[0], v: MoonPhysics.point(n[1], n[2]), lat: n[1], lon: n[2], d: n[3], k: n[4], o: n[5] }; }); }).catch(function () { _lu.asked = false; }); }
  if (act) { var p = _lu.place; _renderer._moonView.setSite(p && p.n && _lu.on ? { n: p.n, lat: p.lat, lon: p.lon, half: 0.6663 } : _luSiteUnder()); }
}
// Coming near an Apollo site by hand shows its photograph too
function _luSiteUnder() { if (!_lu.on || !_lu.u || state.cam.dist * LU_AU > 40) return null; for (var i = 0; i < LU_SITES.length; i++) { var s = LU_SITES[i]; if (MoonPhysics.range(MoonPhysics.point(s.lat, s.lon), _lu.u) < 25) return { n: s.n, lat: s.lat, lon: s.lon, half: 0.6663 }; } return null; }

// Moon axes (km) -> pixels, hidden by the globe or not; exact down to metres
function _luScreen(p) {
  var C = _luC, m = _renderer.camera.matrixWorld.elements, F = _lu.F, r = MoonPhysics.fromBody(F, _luAdd(p, C, -1)), z = -(r[0] * m[8] + r[1] * m[9] + r[2] * m[10]); if (z <= 1e-4) return null;
  var P = _renderer.camera.projectionMatrix.elements, x = (r[0] * m[0] + r[1] * m[1] + r[2] * m[2]) * P[0] / z, y = (r[0] * m[4] + r[1] * m[5] + r[2] * m[6]) * P[5] / z; return { x: (x * 0.5 + 0.5) * W, y: (0.5 - y * 0.5) * H, z: z };
}
var _luC = [0, 0, 0];
// Pixel -> unit vector of the ground under it, or null: walks the ray until it is under the relief
function _luPick(mx, my) {
  if (!_renderer._moonView.on) return null; var m = _renderer.camera.matrixWorld.elements, P = _renderer.camera.projectionMatrix.elements, x = (mx / W * 2 - 1) / P[0], y = (1 - my / H * 2) / P[5];
  var d = MoonPhysics.unit(MoonPhysics.toBody(_lu.F, [m[0] * x + m[4] * y - m[8], m[1] * x + m[5] * y - m[9], m[2] * x + m[6] * y - m[10]])), C = _luC, over = function (t) { var p = _luAdd(C, d, t), r = _luLen(p); return r - LU_R - _luGround([p[0] / r, p[1] / r, p[2] / r]); };
  var b = MoonPhysics.dot(C, d), D2 = MoonPhysics.dot(C, C), q = b * b - D2 + (LU_R + 11) * (LU_R + 11); if (q < 0) return null; var t0 = Math.max(0, -b - Math.sqrt(q)), t1 = -b + Math.sqrt(q); if (t1 <= 0) return null;
  var t = t0, h = over(t), n = 0; if (h < 0) return null; while (n++ < 400) { var st = Math.max(h * 0.5, t * 0.002, 0.002); t += st; if (t > t1) return null; h = over(t); if (h <= 0) { var a = t - st, z = t; for (var i = 0; i < 18; i++) { var c = (a + z) / 2; if (over(c) > 0) a = c; else z = c; } return MoonPhysics.unit(_luAdd(C, d, z)); } }
  return null;
}
function _luHides(p) { var C = _luC, v = _luAdd(p, C, -1), L = _luLen(v), b = MoonPhysics.dot(C, v) / L, q = b * b - MoonPhysics.dot(C, C) + (LU_R - 3) * (LU_R - 3); return b < 0 && q > 0 && -b - Math.sqrt(q) < L * 0.999; }

/* ── Names on the ground, and the card of the spot you click ─────────────── */

function _moonLabels(g) {
  if (!_luActive() || !_renderer._moonView.on || _exitAnim || !_focusFollow) { _luPinHide(); return; }
  var C = _luC = _luCam(), D = _luLen(C), f = H / 2 / Math.tan(FOV_RAD / 2) * _lu.lensNow, used = [];
  g.save(); g.textAlign = 'center';
  var free = function (x, y, w) { if (hudOver(x - w / 2, y, w)) return false; for (var i = 0; i < used.length; i++) if (Math.abs(used[i][0] - x) < (used[i][2] + w) / 2 + 10 && Math.abs(used[i][1] - y) < 18) return false; used.push([x, y, w]); return true; };
  LU_SITES.forEach(function (s) {
    var p = MoonPhysics.point(s.lat, s.lon), r = LU_R + _renderer._moonView.height(s.lat, s.lon); p = p.map(function (v) { return v * r; }); if (_luHides(p)) return; var q = _luScreen(p); if (!q || q.x < 0 || q.x > W || q.y < 0 || q.y > H) return;
    var close = q.z < 12; if (!close && !_lu.show) return; if (_lu.orb) return; g.strokeStyle = 'rgba(120,214,255,0.95)'; g.lineWidth = 1.2;
    if (close) { var R = Math.max(9, 0.006 * f / q.z); if (R > 46) return; g.beginPath(); g.arc(q.x, q.y, R, 0, 6.2832); g.stroke(); g.textAlign = 'left'; _epTag(g, q.x + R + 7, q.y + 3, 'Lunar module, descent stage', 'rgba(170,230,255,0.98)', true); g.textAlign = 'center'; used.push([q.x + 90, q.y, 200]); }
    else { g.beginPath(); g.moveTo(q.x, q.y - 4); g.lineTo(q.x + 4, q.y); g.lineTo(q.x, q.y + 4); g.lineTo(q.x - 4, q.y); g.closePath(); g.stroke(); if (free(q.x, q.y - 12, 56)) { g.font = '550 12.5px "Archivo", sans-serif'; g.lineWidth = 3; g.strokeStyle = 'rgba(4,7,14,0.7)'; g.strokeText(s.name, q.x, q.y - 10); g.fillStyle = 'rgba(150,224,255,0.98)'; g.fillText(s.name, q.x, q.y - 10); } }
  });
  if (_lu.show && _lu.names && !_lu.orb) {
    var n = 0; for (var i = 0; i < _lu.names.length && n < 26; i++) {
      var c = _lu.names[i]; if (MoonPhysics.dot(c.v, C) < LU_R * 0.93 * (D > LU_R * 1.2 ? 1 : 0.9) && D > LU_R * 1.05) continue;
      var r2 = LU_R + _renderer._moonView.height(c.lat, c.lon), p2 = c.v.map(function (v) { return v * r2; }), q2 = _luScreen(p2); if (!q2 || q2.x < 20 || q2.x > W - 20 || q2.y < 16 || q2.y > H - 8) continue;
      var px = c.d * f / q2.z; if (px < 34 || px > H * 1.7 || _luHides(p2)) continue;
      g.font = (c.k === 'ME' || c.k === 'OC' ? 'italic ' : '') + Math.min(15, 11.5 + px / 60) + 'px "Archivo", sans-serif'; var w = g.measureText(c.n).width; if (!free(q2.x, q2.y, w)) continue; n++;
      g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(4,7,14,0.62)'; g.strokeText(c.n, q2.x, q2.y + 1.5); g.fillStyle = 'rgba(240,244,255,0.94)'; g.fillText(c.n, q2.x, q2.y + 1.5);
    }
  }
  g.restore(); _luPinPlace(g);
}
var LU_KIND = { AA: 'Crater', ME: 'Sea', OC: 'Ocean', MO: 'Mountains', RI: 'Rille', DO: 'Ridge', CA: 'Chain of craters', LA: 'Lake', PA: 'Marsh', SI: 'Bay', VA: 'Valley', RU: 'Scarp', PR: 'Cape', AL: 'Bright swirl', LF: 'Landing site', PL: 'Plain', FO: 'Hollow' };
function _luClick(mx, my, dbl) {
  if (!_luActive() || !_focusFollow || _lu.fly || !_renderer._moonView.on) return false; if (_lu.orb) { _luOrbStop(); return true; }
  _luC = _luCam(); var u = _luPick(mx, my); if (!u) { _luPinHide(true); return false; }
  var p = MoonPhysics.place(u);
  if (dbl) { var h = _luLen(_luC) - LU_R, D = _lu.on ? Math.min(state.cam.dist * LU_AU, Math.max(1.2, state.cam.dist * LU_AU * 0.45)) : h > 900 ? 130 : 95; _lu.place = null; _luGo(u, { dist: D, el: _lu.on ? Math.max(12, Math.min(60, Math.asin(Math.max(-1, Math.min(1, MoonPhysics.dot(MoonPhysics.toBody(_lu.F, _rdDir()), _lu.u)))) * 57.3)) : 28, az: null }); return true; }
  var near = null, best = 1e9; if (_lu.names) for (var i = 0; i < _lu.names.length; i++) { var c = _lu.names[i], r = MoonPhysics.range(c.v, u), s = r / (c.d / 2); if (s < 1 ? c.d < best : false) { best = c.d; near = { c: c, r: r }; } }
  if (!near && _lu.names) { best = 1e9; for (i = 0; i < _lu.names.length; i++) { c = _lu.names[i]; r = MoonPhysics.range(c.v, u); if (r < best) { best = r; near = { c: c, r: r, out: true }; } } }
  LU_SITES.forEach(function (s) { var r = MoonPhysics.range(MoonPhysics.point(s.lat, s.lon), u); if (r < 4) near = { site: s, r: r }; });
  _lu.pin = { u: u, lat: p.lat, lon: p.lon }; var box = document.getElementById('moon-pin'), alt = MoonPhysics.sunAlt(u, _lu.sb), hh = _renderer._moonView.height(p.lat, p.lon) * 1000, ea = MoonPhysics.sunAlt(u, _lu.eb), C1 = near && near.c;
  var pos = Math.abs(p.lat).toFixed(2) + '° ' + (p.lat >= 0 ? 'N' : 'S') + ', ' + Math.abs(p.lon).toFixed(2) + '° ' + (p.lon >= 0 ? 'E' : 'W'), esc = function (s) { return String(s).replace(/[&<>]/g, ''); };
  box.innerHTML = '<header>' + pos + '</header><p class="ep-big mp-name">' + (near ? near.site ? near.site.name : (near.out ? '<small>near</small> ' : '') + esc(C1.n) : 'Moon') + '</p>' + (near && near.site ? '<p class="ep-src">' + near.site.sub + '</p>' : C1 ? _magRow(LU_KIND[C1.k] || 'Feature', (C1.d < 10 ? C1.d.toFixed(1) : Math.round(C1.d)) + ' km wide') : '') +
    _magRow('Height', (hh >= 0 ? '+' : '−') + Math.abs(Math.round(hh)).toLocaleString('en-US') + ' m') + _magRow('Sun', alt > 0 ? Math.round(alt) + '° up' : alt > -1.5 ? 'at the horizon' : 'set, ' + Math.round(-alt) + '° below') + _magRow('Earth', ea > 1 ? Math.round(ea) + '° up' : ea > -8 ? 'at the horizon' : 'never rises here') +
    (C1 && C1.o ? '<p class="ep-src">' + esc(C1.o) + '</p>' : '');
  box.hidden = false; return true;
}
function _luPinPlace(g) {
  var b = document.getElementById('moon-pin'); if (!_lu.pin || _lu.fly || _lu.orb) { if (!b.hidden) b.hidden = true; return; } var r = LU_R + _renderer._moonView.height(_lu.pin.lat, _lu.pin.lon), p = _lu.pin.u.map(function (v) { return v * r; }), s = _luHides(p) ? null : _luScreen(p); b.style.visibility = s ? '' : 'hidden'; if (!s) return;
  g.save(); g.strokeStyle = '#fff'; g.fillStyle = 'rgba(88,208,255,0.95)'; g.lineWidth = 1.4; g.beginPath(); g.arc(s.x, s.y, 4, 0, 6.2832); g.fill(); g.stroke(); g.restore();
  var w = b.offsetWidth, h = b.offsetHeight, x = s.x + 16 + w > W - 8 ? s.x - w - 16 : s.x + 16, low = H; b.style.transform = 'translate(' + Math.round(Math.max(6, x)) + 'px,' + Math.round(Math.max(8, Math.min(low - h - 8, s.y - 24))) + 'px)';
}
function _luPinHide(drop) { if (drop) _lu.pin = null; var b = document.getElementById('moon-pin'); if (b && !b.hidden) b.hidden = true; }

/* ── Panel ───────────────────────────────────────────────────────────────── */

function _luNotice() { var v = _renderer._moonView; if (!v || v.state < 1) return 'Loading the relief of the Moon'; return _lu.on && state.cam.dist * LU_AU < 3 ? 'Real photographs and relief. Craters under 10 m are drawn' : 'Relief measured by the LRO and Kaguya probes'; }
function _luPhase() {
  var E = _lu.earth, a = MoonPhysics.unit(E), k = (1 + MoonPhysics.dot(a, _lu.sun)) / 2, t = Astronomy.MoonPhase(Astronomy.AstroTime.FromTerrestrialTime(SIM_EPOCH_D_TT + state.simTime)), i = Math.round(t / 45) % 8, near = Math.min(t % 90, 90 - t % 90) < 6;
  return { k: k, txt: near ? ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'][Math.round(t / 90) % 4] : t < 90 ? 'Waxing crescent' : t < 180 ? 'Waxing gibbous' : t < 270 ? 'Waning gibbous' : 'Waning crescent' };
}
function _luHud(force) {
  var box = document.getElementById('fh-moon'); if (!box) return; var on = _luActive(), now = performance.now();
  if (box.hidden === on) { box.hidden = !on; force = true; _container.classList.toggle('moon-on', on); }
  if (!on || (!force && now - _lu.hud < 400)) return; _lu.hud = now; if (!_lu.F) return;
  var P = _luPhase(), rows = _magRow('Phase', P.txt + ', ' + Math.round(P.k * 100) + '%'), L = MoonPhysics.light(_lu.sunK, _lu.earth);
  if (L.sep < L.re + L.rs + 0.0046) { var im = _luEclipseNow(); if (im) rows = _magRow('Eclipse', im); }
  if (_lu.on && _lu.u) { var a = MoonPhysics.sunAlt(_lu.u, _lu.sb); var nx = tmNextSun(_epMs(state.simTime)); rows += _magRow('Sun', (a > 0 ? Math.max(1, Math.round(a)) + '° up' : 'set') + (nx ? ', ' + (nx.up ? 'rises ' : 'sets ') + _tmDM(nx.t) : '')); }
  document.getElementById('fh-moon-rows').innerHTML = rows; hudBack(_lu.on || _lu.orb ? 'Back to the whole Moon' : ''); _refreshReprNotice();
  document.querySelectorAll('#fh-moon [data-go]').forEach(function (b) { b.classList.toggle('on', _lu.orb ? b.dataset.go === 'rise' : !!_lu.place && b.dataset.go === _lu.place.key); });
  document.querySelectorAll('#fh-moon [data-lens]').forEach(function (b) { b.classList.toggle('on', Math.abs(+b.dataset.lens - _lu.lens) < 0.3); });
}
function _luEclipseNow() {
  var c = MoonPhysics.toBody(_lu.F, _lu.sunK), e = _lu.eb, n = 0, full = 0, part = 0, x = MoonPhysics.unit(_lu.sb), a = MoonPhysics.unit(MoonPhysics.cross(x, [0, 0, 1])), b = MoonPhysics.cross(x, a);
  for (var i = -5; i <= 5; i++) for (var j = -5; j <= 5; j++) { if (i * i + j * j > 25) continue; var L = MoonPhysics.light(c, e, [0, 1, 2].map(function (k) { return (a[k] * i + b[k] * j) * LU_R / 5; })); n++; if (L.sun === 0) full++; else if (L.sun < 1) part++; }
  return full === n ? 'total' : full ? 'partial, ' + Math.round(full / n * 100) + '% in the shadow' : part ? 'penumbral' : '';
}
function _luFocusHud(t) {
  _luAxes(t); var C = _luCam(), D = _luLen(C), g = _luGround(MoonPhysics.unit(C)), a = D - LU_R - g;
  _fhVelK.textContent = 'Speed'; _fhVel.textContent = _speedKms(function (tt) { return moonLocalPos(MOONS_BY_ID.moon, tt); }, t).toFixed(2) + ' km/s'; _fhSunK.textContent = 'From the Earth'; _fhSun.textContent = Math.round(_luLen(_lu.earth)).toLocaleString('en-US') + ' km';
  _fhEarthK.textContent = 'Altitude'; _fhEarth.textContent = a < 1 ? Math.round(a * 1000) + ' m' : a < 100 ? a.toFixed(1) + ' km' : Math.round(a).toLocaleString('en-US') + ' km';
}
/** A place by key: apollo 11 to 17, tycho…, rise. Works from anywhere on the radar */
function moonGo(key) {
  var go = function () {
    if (key === 'rise') { _luRise(); return; } var s = LU_SITES.concat(LU_PLACES).find(function (p) { return p.key === key; }); if (!s) return;
    _lu.place = s; _luGo(MoonPhysics.point(s.lat, s.lon), { dist: s.dist, az: s.az, el: s.el });
  };
  if (_luActive() && _focusFollow) { go(); return; } _lu.want = { f: go }; if (!_luActive()) _focusFromSearch({ type: 'moon', id: 'moon' });
}

document.addEventListener('DOMContentLoaded', function () {
  var box = document.getElementById('fh-moon'); if (!box) return;
  box.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; b.blur();
    if (b.dataset.go) moonGo(b.dataset.go); else if (b.dataset.lens) { _lu.lens = +b.dataset.lens; _luHud(true); } else if (b.id === 'fh-moon-names') { _lu.show = !_lu.show; b.classList.toggle('on', _lu.show); b.setAttribute('aria-pressed', _lu.show); }
  });
});
