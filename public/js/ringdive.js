// ─── Saturn focus: diving into the rings ─────────────────────────────────────
// Classic script loaded before the page's own (it only touches the page globals
// at call time). Physics: RingPhysics (/js/ringphysics.js). Drawing: SaturnRings
// (/js/saturnrings.js). This file owns the camera down there and the HUD.
//
// The focus camera normally looks at the centre of the body. Over the rings the
// target leaves the centre and slides along the ring plane toward whatever the
// cursor points at, while the wheel keeps shrinking the distance: 300,000 km to
// 3 m is one continuous zoom. Zooming back out returns the target to the centre
// on the same path. Near the ring the target orbits Saturn with the particles,
// at the local Keplerian speed, or 17 km/s of traffic would blur past.
//
// Positions here are km in Saturn's equatorial frame (x to the node, z north).

var RD_AU_KM = 149597870.7;
var RD_IN = 74491, RD_OUT = 136770;         // main rings, km
var RD_MIN = 3e-3;                          // closest approach to the target, km (3 m)
var RD_RATE_MAX = 300;                      // fastest ring clock shown (× real time)
var RD_SPOTS = [
  { key: 'C',  label: 'C ring',    r: 88530,  yaw: 28 },
  { key: 'B',  label: 'B ring',    r: 95700,  yaw: 28 },
  { key: 'CD', label: 'Cassini gap',   r: 120700, yaw: 28 },
  { key: 'A',  label: 'A ring',    r: 128300, yaw: 28 },
  { key: 'E',  label: 'Encke gap', r: 133422.93, yaw: 82 },
];

var _rd = {
  on: false, x: 0, y: 0,                    // target on the ring plane, km (0,0 = Saturn's centre)
  sgn: 1,                                   // which face is "the floor": +1 north, -1 south
  last: 0,                                  // camera distance on the previous frame, km
  up: [0, 0, 1], up0: null, upT: 1, upDur: 0.9,
  hold: null,                               // ring point being zoomed into: {x, y, mx, my, at}
  fly: null, clock: 1, hudT: 0, oct: {},
};

function _rdAxes() {                        // equatorial frame in ecliptic axes (constant)
  if (!_rd.ax) {
    var q = poleQuat('saturn');
    _rd.ax = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(function (v) {
      var w = new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(q); return [w.x, w.y, w.z];
    });
  }
  return _rd.ax;
}
function _rdDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function _rdToBody(v) { var A = _rdAxes(); return [_rdDot(v, A[0]), _rdDot(v, A[1]), _rdDot(v, A[2])]; }
function _rdToEcl(v) {
  var A = _rdAxes(); return [0, 1, 2].map(function (k) { return v[0] * A[0][k] + v[1] * A[1][k] + v[2] * A[2][k]; });
}
function _rdActive() {
  var tg = state.focusTarget;
  return !!(tg && tg.type === 'planet' && PLANETS[tg.idx].key === 'saturn');
}

// Camera direction (target → camera), whatever plane theta/phi refer to
function _rdDir() {
  var c = state.cam, B = _frame.cam.basis, cp = Math.cos(c.phi);
  var a = cp * Math.sin(c.theta), b = cp * Math.cos(c.theta), s = Math.sin(c.phi);
  return B ? [0, 1, 2].map(function (k) { return a * B[0][k] + b * B[1][k] + s * B[2][k]; }) : [a, b, s];
}
function _rdSetDir(d) {
  var B = _frame.cam.basis || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  state.cam.theta = Math.atan2(_rdDot(d, B[0]), _rdDot(d, B[1]));
  state.cam.phi = Math.max(-1.55, Math.min(1.55, Math.asin(Math.max(-1, Math.min(1, _rdDot(d, B[2]))))));
}
// Measure theta/phi on the ring plane (sgn ±1) or back on the ecliptic (0).
// The camera does not move; only the horizon rolls over, eased in _rdTick.
function _rdPlane(sgn, dur) {
  var d = _rdDir(), A = _rdAxes();
  _frame.cam.basis = sgn ? [A[0], A[1].map(function (v) { return v * sgn; }), A[2].map(function (v) { return v * sgn; })] : null;
  _rdSetDir(d);
  if (sgn) _rd.sgn = sgn;
  _rd.up0 = _rd.up.slice(); _rd.upT = 0; _rd.upDur = dur || 0.9;
  _camVTheta = 0; _camVPhi = 0;
}
function _rdOn(sgn, dur) {
  if (!_rd.on || _rd.sgn !== sgn) _rdPlane(sgn, dur);
  _rd.on = true;
  if (state.showMag) setMagField(false);
}
function _rdOff() {                         // target back at the centre, angles on the ecliptic
  _rd.x = _rd.y = 0; _rd.fly = null; _rd.hold = null;
  if (_rd.on) { _rd.on = false; _rdPlane(0); }
}

function _rdCam(dir, distKm) {              // camera, km from Saturn's centre, equatorial frame
  var d = _rdToBody(dir || _rdDir()), D = distKm || state.cam.dist * RD_AU_KM;
  return [_rd.x + d[0] * D, _rd.y + d[1] * D, d[2] * D];
}
function _rdInGlobe(p, pad) {
  var R = RingPhysics.R_EQ_KM * pad;
  return Math.hypot(p[0], p[1], p[2] / RING_FLAT) < R;
}

// Point of the main rings under a pixel, or null (empty sky, or the globe in front)
function _rdHit(mx, my) {
  var m = _renderer.camera.matrixWorld.elements, k = Math.tan(FOV_RAD / 2);
  var nx = (mx / W * 2 - 1) * k * W / H, ny = (1 - my / H * 2) * k;
  var d = _rdToBody([m[0] * nx + m[4] * ny - m[8], m[1] * nx + m[5] * ny - m[9], m[2] * nx + m[6] * ny - m[10]]);
  var c = _rdCam();
  if (Math.abs(d[2]) < 1e-9) return null;
  var t = -c[2] / d[2]; if (!(t > 0)) return null;
  var x = c[0] + d[0] * t, y = c[1] + d[1] * t, r = Math.hypot(x, y);
  if (r < RD_IN || r > RD_OUT) return null;
  var f = 1 / RING_FLAT, A = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] * f * f;
  var B = c[0] * d[0] + c[1] * d[1] + c[2] * d[2] * f * f;
  var C = c[0] * c[0] + c[1] * c[1] + c[2] * c[2] * f * f - RingPhysics.R_EQ_KM * RingPhysics.R_EQ_KM;
  var q = B * B - A * C;
  if (q > 0) { var tg = (-B - Math.sqrt(q)) / A; if (tg > 0 && tg < t) return null; }
  return { x: x, y: y, r: r };
}

// Put the target where ring point A sits exactly under its pixel, for camera
// distance D (km), whatever the horizon is doing. The target stays on the ring
// plane, so there is one solution.
function _rdPin(h, D) {
  var d = _rdDir(), f = [-d[0], -d[1], -d[2]], u = _rd.up;
  var r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]], L = Math.hypot(r[0], r[1], r[2]);
  if (L < 1e-6) return false;
  r = r.map(function (v) { return v / L; });
  var v = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], k = Math.tan(FOV_RAD / 2);
  var nx = (h.mx / W * 2 - 1) * k * W / H, ny = (1 - h.my / H * 2) * k;
  var b = _rdToBody([f[0] + r[0] * nx + v[0] * ny, f[1] + r[1] * nx + v[1] * ny, f[2] + r[2] * nx + v[2] * ny]), db = _rdToBody(d);
  var t = -D * db[2] / b[2];
  if (!(t > 0) || t > D * 40) return false;
  _rd.x = h.x - b[0] * t - db[0] * D; _rd.y = h.y - b[1] * t - db[1] * D;
  return true;
}

// Wheel or pinch while Saturn is focused. f < 1 zooms in.
function _rdZoom(f, mx, my) {
  var c = state.cam, D = c.dist * RD_AU_KM, now = performance.now(), hold = _rd.hold, hit = null;
  if (f < 1) {                              // one gesture, one anchor
    if (hold && now - hold.at < 500 && Math.hypot(mx - hold.mx, my - hold.my) < 4) hit = hold;
    else if ((hit = _rdHit(mx, my))) { hit.mx = mx; hit.my = my; }
    if (hit) hit.at = now;
  }
  _rd.hold = hit; _rd.fly = null;
  if (hit && !_rd.on) _rdOn(_rdCam()[2] >= 0 ? 1 : -1);
  // Seventeen e-folds separate the globe from the boulders: move faster in between
  if (_rd.on && D < 90000 && D > 0.5) f = Math.pow(f, 2);
  var D1 = D * f;
  if (_rd.on && f < 1) {
    var r = Math.hypot(_rd.x, _rd.y);
    D1 = Math.max(r > RD_IN - 400 && r < 140800 ? RD_MIN : 900, D1);
    var g = D1 / D, ox = _rd.x, oy = _rd.y;
    if (hit && !_rdPin(hit, D1)) { _rd.x = hit.x + (_rd.x - hit.x) * g; _rd.y = hit.y + (_rd.y - hit.y) * g; }
    if (_rdInGlobe(_rdCam(null, D1), 1.03)) { _rd.x = ox; _rd.y = oy; D1 = D; _rd.hold = null; }
  } else if (f < 1) D1 = Math.max(_focusMinDist * RD_AU_KM, D1);
  c.dist = Math.min(CAM_MAX_DIST, D1 / RD_AU_KM);
}

function _rdSunBody(t) {                    // unit vector Saturn → Sun
  var p = orbitPos(PLANETS[state.focusTarget.idx], t), L = Math.hypot(p.x, p.y, p.z || 0);
  return _rdToBody([-p.x / L, -p.y / L, -(p.z || 0) / L]);
}

// Fly to a spot on the rings: sunlit face, Saturn ahead, Sun to the side
function _rdGo(key) {
  if (!state.focusMode || !_rdActive() || _exitAnim) return;
  var s = RD_SPOTS.find(function (q) { return q.key === key; }); if (!s) return;
  if (!_focusFollow) { _focusFollow = true; state.focusLerp = 1; }
  var S = _rdSunBody(state.simTime), sun = Math.atan2(S[1], S[0]), sgn = S[2] >= 0 ? 1 : -1;
  var cam = _rdCam(), deep = _rd.on && Math.abs(cam[2]) < 3000, lam;
  if (deep) lam = Math.atan2(_rd.y, _rd.x);
  else {
    var az = Math.atan2(cam[1], cam[0]) - sun; az -= 2 * Math.PI * Math.round(az / (2 * Math.PI));
    lam = sun + (az >= 0 ? 1 : -1) * 56 * Math.PI / 180;
  }
  var side = Math.sin(lam - sun) >= 0 ? 1 : -1, yaw = lam - side * s.yaw * Math.PI / 180, el = 12 * Math.PI / 180;
  var d0 = _rdToBody(_rdDir());
  _rdOn(sgn, deep ? 0.9 : 3.6); _rd.hold = null;
  _rd.fly = {
    t: 0, dur: deep ? 4.2 : 6.8, x0: _rd.x, y0: _rd.y, D0: state.cam.dist * RD_AU_KM,
    r1: s.r, lam: lam, D1: 0.062, hop: deep,
    d0: d0, d1: [Math.cos(yaw) * Math.cos(el), Math.sin(yaw) * Math.cos(el), Math.sin(el) * sgn],
    r0: Math.hypot(_rd.x, _rd.y),
  };
  _lastInteractT = performance.now();
}
// Back up to the framing of the whole planet. False when there is nothing to leave.
function _rdBack() {
  if (!_rd.on || !state.focusMode || state.cam.dist > _focusBaseDist * 0.8) return false;
  _rd.fly = { t: 0, dur: 3.4, out: true, D0: state.cam.dist * RD_AU_KM, D1: _focusBaseDist * RD_AU_KM * 0.98 };
  return true;
}

function _rdSlerp(a, b, s) {
  var c = Math.max(-1, Math.min(1, _rdDot(a, b))), w = Math.acos(c), n = Math.sin(w);
  if (n < 1e-4) return s < 1 ? a : b;
  var p = Math.sin((1 - s) * w) / n, q = Math.sin(s * w) / n;
  return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
}
function _rdEase(s) { s = Math.max(0, Math.min(1, s)); return s * s * s * (s * (s * 6 - 15) + 10); }

function _rdFlyStep(dt) {
  var F = _rd.fly; F.t = Math.min(1, F.t + dt / F.dur);
  var e = _rdEase(F.t), D = Math.exp(Math.log(F.D0) + (Math.log(F.D1) - Math.log(F.D0)) * e);
  if (F.out) {                              // the pull-back in _rdTick brings the target home
    state.cam.dist = D / RD_AU_KM;
  } else {
    var x1 = F.r1 * Math.cos(F.lam), y1 = F.r1 * Math.sin(F.lam);
    if (F.hop) {                            // climb, cross, come down: same azimuth all the way
      var top = Math.max(Math.abs(F.r1 - F.r0) * 0.9, D);
      D = Math.exp(Math.log(D) + (Math.log(top) - Math.log(D)) * Math.pow(Math.sin(Math.PI * F.t), 1.4));
      var q = _rdEase((F.t - 0.22) / 0.56);
      _rd.x = F.x0 + (x1 - F.x0) * q; _rd.y = F.y0 + (y1 - F.y0) * q;
    } else {
      var w = F.D0 > F.D1 * 1.01 ? (D - F.D1) / (F.D0 - F.D1) : 1 - e;
      _rd.x = x1 + (F.x0 - x1) * w; _rd.y = y1 + (F.y0 - y1) * w;
    }
    _rdSetDir(_rdToEcl(_rdSlerp(F.d0, F.d1, _rdEase(F.t / (F.hop ? 1 : 0.62)))));
    state.cam.dist = D / RD_AU_KM;
  }
  _camVTheta = 0; _camVPhi = 0; _lastInteractT = performance.now();
  if (F.t >= 1) { _rd.fly = null; if (F.out) _rdOff(); }
}

// Focus-follow branch of tick(): moves the target, returns its offset from
// Saturn's centre in AU (ecliptic axes)
function _rdTick(dt) {
  var flying = _rd.fly;
  if (flying) _rdFlyStep(dt);
  var D = state.cam.dist * RD_AU_KM, home = _focusBaseDist * RD_AU_KM;
  if (_rd.on && (!flying || flying.out) && D > _rd.last && _rd.last > 0) {
    var k = D >= home ? 0 : (home - D) / Math.max(1e-6, home - Math.min(_rd.last, home));
    _rd.x *= Math.min(1, k); _rd.y *= Math.min(1, k);
    if (D >= home) _rdOff();
  }
  _rd.last = D;
  var simRate = state.playing ? state.daysPerSec * state.speed * 86400 : 1;
  _rd.clock = Math.min(RD_RATE_MAX, simRate);
  if (_rd.on && (!_rd.fly || _rd.fly.hop) && D < 3000) {
    var r = Math.hypot(_rd.x, _rd.y);
    if (r > RD_IN - 400) {                  // ride along with the particles
      var g = Math.min(1, Math.max(0, Math.log(3000 / D) / Math.log(10)));
      var a = RingPhysics.omega(r) * _rd.clock * dt * g, ca = Math.cos(a), sa = Math.sin(a), x = _rd.x;
      _rd.x = x * ca - _rd.y * sa; _rd.y = x * sa + _rd.y * ca;
      if (_rd.hold) { x = _rd.hold.x; _rd.hold.x = x * ca - _rd.hold.y * sa; _rd.hold.y = x * sa + _rd.hold.y * ca; }
      if (_rd.fly) _rd.fly.lam += a;
    }
  }
  // The horizon is still rolling over: hold the zoomed spot under the cursor
  if (_rd.on && _rd.hold && _rd.upT < 1 && !_rd.fly) _rdPin(_rd.hold, D);
  return _rdToEcl([_rd.x / RD_AU_KM, _rd.y / RD_AU_KM, 0]);
}

// Particle octaves of a region: how many per m² (at optical depth 1) and how
// much of the optical depth each one carries. Constant per region, so cached.
function _rdOctaves(rKm) {
  var g = RingPhysics.nearestRegion(rKm);
  if (!_rd.oct[g.key]) {
    var list = [], left = 1;
    for (var o = 0; o < RING_OCT; o++) {
      var hi = g.amax / Math.pow(2, o), lo = hi / 2;
      if (hi <= g.amin) break;
      var sh = RingPhysics.tauShare(g, lo, hi); left -= sh;
      list.push({ a: hi, n: RingPhysics.countPerM2(g, 1, lo, hi), share: sh });
    }
    _rd.oct[g.key] = { list: list, fine: Math.max(0, left) };
  }
  return _rd.oct[g.key];
}

// Start of tick(): ease the horizon toward the plane in use
function _rdHorizon(dt) {
  var c = _frame.cam, target = c.basis ? c.basis[2] : [0, 0, 1];
  if (_rd.upT < 1) {
    _rd.upT = Math.min(1, _rd.upT + dt / _rd.upDur);
    var e = _rdEase(_rd.upT), u = _rdSlerp(_rd.up0, target, e), L = Math.hypot(u[0], u[1], u[2]) || 1;
    _rd.up = [u[0] / L, u[1] / L, u[2] / L];
  } else _rd.up = target;
  c.up = _rd.up;
}

// End of tick(): near plane and the ring record for the renderer
function _rdFrame(dt, t) {
  var c = _frame.cam, tg = state.focusTarget;
  c.near = tg && (tg.type === 'dwarf' || (tg.type === 'moon' && tg.id !== 'moon')) ? 8e-8 : 0; _frame.ring = null;      // small worlds: the camera gets within 40 km of the ground
  if (_pilot.active || !_rdActive()) return;
  var p = orbitPos(PLANETS[state.focusTarget.idx], t), d = _rdDir(), D = state.cam.dist, off;
  if (_focusFollow && !_exitAnim) {         // exact: never subtracts two 10 AU numbers
    var T = _rdToEcl([_rd.x / RD_AU_KM, _rd.y / RD_AU_KM, 0]);
    off = [T[0] + d[0] * D, T[1] + d[1] * D, T[2] + d[2] * D];
  } else {
    off = [state.cam.tx - p.x + d[0] * D, state.cam.ty - p.y + d[1] * D, state.cam.tz - (p.z || 0) + d[2] * D];
  }
  var b = _rdToBody(off), r = Math.hypot(b[0], b[1]) * RD_AU_KM, h = b[2] * RD_AU_KM;
  var over = r > RD_IN - 2000 && r < 142000, close = over && Math.abs(h) < 12000;
  if (close) c.near = 8e-8;                 // 12 km; anything nearer is the near pass's job
  var prof = _renderer._rings && _renderer._rings.profile;
  _frame.ring = { close: close, r: r, h: h, ox: off[0], oy: off[1], oz: off[2], dt: dt * _rd.clock,
    tau: 0, local: null, octaves: null, fine: 0 };
  if (over && prof) {
    var R = _frame.ring, oc = _rdOctaves(r);
    R.tau = RingPhysics.tauMean(prof, r, 1.5); R.local = RingPhysics.local(r); R.octaves = oc.list; R.fine = oc.fine;
  } else if (!prof || !over) _frame.ring.local = RingPhysics.local(Math.max(RD_IN, Math.min(RD_OUT, r)));
  if (!_frame.ring.octaves) { var o2 = _rdOctaves(Math.max(RD_IN, Math.min(RD_OUT, r))); _frame.ring.octaves = o2.list; _frame.ring.fine = o2.fine; }
}

/* ── HUD ─────────────────────────────────────────────────────────────────── */

function _rdKm(km) {
  var a = Math.abs(km);
  return a >= 100 ? Math.round(km).toLocaleString('en-US') + ' km' : a >= 1 ? km.toFixed(1) + ' km'
    : a * 1000 >= 10 ? Math.round(a * 1000) + ' m' : (a * 1000).toFixed(1) + ' m';
}
function _rdHud(now) {
  var box = document.getElementById('fh-ring'); if (!box) return;
  var show = _rdActive() && !!(_renderer._rings && _renderer._rings.ready);
  if (box.hidden === show) box.hidden = !show;
  var R = _frame.ring, deep = !!(show && R && _rd.on && R.close);
  var info = document.getElementById('fh-ring-info');
  if (info.hidden === deep) {
    info.hidden = !deep;
    _container.classList.toggle('ring-deep', deep);
    document.getElementById('fh-ring-sw').textContent = deep ? 'Back up' : 'Fly into the rings';
    hudBack(deep ? 'Back to Saturn' : '');
    document.getElementById('fh-ring-btn').classList.toggle('on', deep);
    _refreshReprNotice();
  }
  if (!deep || now - _rd.hudT < 120) return;
  _rd.hudT = now;
  var rT = Math.hypot(_rd.x, _rd.y), prof = _renderer._rings.profile, name = RingPhysics.featureAt(rT) || 'Between rings';
  var S = _rdSunBody(state.simTime), lit = S[2] * R.h > 0, tau = RingPhysics.tauMean(prof, rT, 1);
  var dark = _renderer._rings.near && _renderer._rings.N.uLocalSun.value < 0.5;
  document.getElementById('fh-ring-rows').innerHTML =
    _magRow('Over', name.charAt(0) + name.slice(1).toLowerCase().replace(/\ba ring/, 'A ring')) +
    _magRow('From the center', Math.round(rT).toLocaleString('en-US') + ' km') +
    _magRow('Altitude', _rdKm(Math.abs(R.h))) +
    _magRow('Optical depth', tau < 0.012 ? '~0' : tau > 5.2 ? '&gt; 5' : tau.toFixed(2)) +
    _magRow('Orbiting at', RingPhysics.speedKms(rT).toFixed(1) + ' km/s') +
    _magRow('Sunlight', dark ? 'in the shadow of Saturn' : lit ? 'lit side' : 'dark side') +
    _magRow('Clock of the ring', '×' + (_rd.clock < 10 ? _rd.clock.toFixed(0) : Math.round(_rd.clock)));
}

document.addEventListener('DOMContentLoaded', function () {
  var btn = document.getElementById('fh-ring-btn'), chips = document.getElementById('fh-ring-chips');
  if (!btn) return;
  btn.addEventListener('click', function () { if (!_rdBack()) _rdGo('A'); btn.blur(); });
  RD_SPOTS.forEach(function (s) {
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = s.label;
    b.addEventListener('click', function () { _rdGo(s.key); b.blur(); });
    chips.appendChild(b);
  });
});
