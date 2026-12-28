// ─── The Sun on the page: observed sunspots, focus mode, panel ───────────────
// Classic script loaded before the page's own (page globals only at call time).
// The numbers come from src/physics/sun.js, the pictures from
// src/renderer/sun.js; this file only connects them.
//
// Sunspots are the real ones when the date allows it: NOAA SWPC lists every
// numbered active region with its position, area and spot count, day by day for
// the last month (/api/sunspots). Any other date gets a statistical Sun that
// follows the 11-year cycle.

var _sun = { obs: null, tried: 0, src: 'model', regions: [], qday: null };
var SUN_KM = 695700, SUN_FLOOR = 1.012;          // closest approach: 8,300 km above the surface

function _sunFetch() {
  var now = Date.now(); if (now - _sun.tried < 30 * 60000) return;
  _sun.tried = now;
  fetch('/api/sunspots').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !j.regions || !j.regions.length) return;
    _sun.obs = j.regions; _sun.qday = null; _refreshReprNotice();
  }).catch(function () {});
}

// Ready before anyone gets to the Sun, but never in the way of the first paint
if (typeof window !== 'undefined') window.addEventListener('load', function () { setTimeout(_sunFetch, 2500); });

// frame.sun for the renderer. The spot map is repainted four times a day of
// simulated time; the rotation itself is exact at every frame.
function _sunFrame(t) {
  var jd = _SIM_EPOCH_JD + t, q = Math.floor(jd * 4);
  if (q !== _sun.qday) {
    _sun.qday = q;
    var set = SunPhysics.observedRegions(_sun.obs, jd) || SunPhysics.modelRegions(jd);
    var was = _sun.src; _sun.src = set.source; _sun.regions = set.regions; _sun.last = set.last;
    _sun.act = Math.min(1, SunPhysics.cycle(jd).ssn / 150);
    if (was !== _sun.src && state.focusTarget && state.focusTarget.type === 'sun') _refreshReprNotice();
  }
  var a = SunPhysics.limbAlpha;
  return { frame: SunPhysics.frame(jd), alpha: _sun.alpha || (_sun.alpha = [a(0.61), a(0.55), a(0.465)]), activity: _sun.act, key: _sun.src + q, paint: _sunPaint };
}
function _sunPaint() {
  var spots = [], plages = [];
  _sun.regions.forEach(function (r) {
    spots = spots.concat(SunPhysics.spotsOf(r));
    plages.push({ lat: r.lat, lon: r.lon, r: Math.max(2.2, Math.sqrt(2 * r.plage * 1e-6 * 9) * 57.2958), a: Math.min(0.95, 0.55 + r.plage / 900) });
  });
  return { spots: spots, plages: plages };
}

// Is the pointer on the Sun, and is the Sun not behind something?
function _sunHit(mx, my, pad) {
  var s = ws(0, 0, 0), v = _renderer._sunView; if (!s || !v || v.vis < 0.05) return false;
  var c = _renderer.camera.position, wpp = 2 * Math.tan(FOV_RAD / 2) / H * Math.hypot(c.x, c.y, c.z);
  return Math.hypot(mx - s.x, my - s.y) < v.r / wpp + (pad == null ? 8 : pad);
}

// The wheel scales the height above the surface, not the distance to the centre
function _sunDolly(f) {
  var R = REAL_RADIUS_AU.sun, c = state.cam;
  c.dist = Math.min(CAM_MAX_DIST, Math.max(R * SUN_FLOOR, R + (c.dist - R) * f));
}
// Dragging slows down close to the surface, or the Sun would spin like a top
function _orbitK() {
  if (_he.pov) return -0.23 / _he.lensNow;                    // on a probe you turn your head: the sky follows the finger
  if (_epEarth()) return Math.max(0.03, Math.min(1, (state.cam.dist / REAL_RADIUS_AU.earth - 1) / 1.6));
  if (_luActive()) return _luOrbitK() / Math.sqrt(_lu.lensNow);
  if (_rkActive()) return _rkOrbitK();
  if (!state.focusTarget || state.focusTarget.type !== 'sun') return 1;
  return Math.max(0.012, Math.min(1, (state.cam.dist / REAL_RADIUS_AU.sun - 1) / 1.6));
}

function _sunNotice() {
  if (_sun.src === 'noaa') return 'Real sunspots, from NOAA, ' + new Date((_sun.last - 2440587.5) * 864e5 - 1).toISOString().slice(0, 10);
  return 'Sunspots modelled from the solar cycle, not observed';
}
function _sunHud(t) {
  var ep = orbitPos(PLANETS[2], t), d = Math.hypot(ep.x, ep.y, ep.z || 0), n = 0, spots = 0;
  _sun.regions.forEach(function (r) { if (r.area > 0) { n++; spots += r.spots; } });
  _fhVel.textContent    = (360 / SunPhysics.spin(0)).toFixed(1) + ' days, poles ' + (360 / SunPhysics.spin(75)).toFixed(0);
  _fhVelK.textContent   = 'One turn';
  _fhSunK.textContent   = 'Sunspots';
  _fhSun.textContent    = spots ? spots + ' in ' + n + (n === 1 ? ' region' : ' regions') : 'none';
  _fhEarthK.textContent = 'From the Earth';
  _fhEarth.textContent  = d.toFixed(3) + ' AU, light takes ' + (d * 499.005 / 60).toFixed(1) + ' min';
}
