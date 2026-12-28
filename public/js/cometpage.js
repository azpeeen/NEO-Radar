// ─── Comets on the page: from the whole tail down to the nucleus ─────────────
// Classic script loaded before the page's own (page globals only at call time).
// A tail is tens of millions of km long and the body it comes from is a few km
// wide. Both are drawn at their real size, so the zoom has to cover seven orders
// of magnitude: it goes faster across the stretch where nothing changes.

var _cm = { to: 0, fly: null, idx: -1, next: null, slow: 0 };

function _cmOn() { return !!(state.focusTarget && state.focusTarget.type === 'comet') && !(_pilot && _pilot.active); }
/** The tail at simulation time t: { r: AU from the Sun, len: AU, 0 if there is none } */
function _cmTail(idx, t) {
  var p = orbitPos(COMET_ELEMS[idx], t), r = Math.hypot(p.x, p.y, p.z || 0), g = cometG(r);
  return { r: r, len: g < 0.01 ? 0 : 0.5 * Math.sqrt((COMET_Q1[COMETS[idx].id] || 1e28) * g / 5e29) };
}
function _cmFar(idx, t) { return Math.max(0.012, _cmTail(idx, t).len * (W < H ? 1.5 : 0.9)); }      // head and tail in the picture
function _cmNear(idx) { return COMETS[idx].r * 1.35 * (W < H ? 7.6 : 4.4); }
/** Where the camera looks from beside the nucleus: most of what it sees is in daylight */
function _cmSunny(p) {
  var L = Math.hypot(p.x, p.y, p.z || 0) || 1e-9, th = Math.atan2(-p.x, -p.y) + 0.85, ph = Math.asin(-(p.z || 0) / L);
  return { theta: th, phi: Math.max(-1.2, Math.min(1.2, ph + 0.38)) };
}
function _cmFocus(target) {
  var T = _cmTail(target.idx, state.simTime); _cm.to = 0; _cm.fly = null; _cm.idx = target.idx; _cm.next = null;
  _focusDistTarget = T.len ? _cmFar(target.idx, state.simTime) : _cmNear(target.idx);
  state._focusOrientTarget = T.len ? 'comet' : 'nucleus';
}
/** Farther than this the camera goes back to the map */
function _focusFar() {
  var tg = state.focusTarget;
  if (tg.type === 'comet') return Math.max(0.03, _cmFar(tg.idx, state.simTime) * 4);
  if (tg.type === 'moon' && _focusRadiusAU < 1.2e-6) return Math.max(_focusDistTarget * 4, 2e-4);
  return _rkActive() ? 0.02 : _focusDistTarget * (_epEarth() || _luActive() ? 14 : 4);
}
function _cmDolly(f) {
  var i = state.focusTarget.idx, d = _cm.to || state.cam.dist, r = COMETS[i].r, k = Math.max(0, Math.min(1, Math.min(Math.log(d / (r * 30)) / 2, Math.log(_cmFar(i, state.simTime) * 0.25 / d) / 2)));
  _cm.fly = null; _cm.to = Math.max(_focusMinDist, Math.min(CAM_MAX_DIST, d * Math.pow(f, 1 + 2.2 * k)));
}
function _cmTick(dt) {
  if (!_cmOn()) { _cm.to = 0; _cm.fly = null; return; }
  var F = _cm.fly, c = state.cam;
  if (F) { F.t = Math.min(1, F.t + dt / F.T); var e = _easeInOutCubic(F.t); c.dist = Math.exp(F.a + (F.b - F.a) * e); c.theta = F.th + F.dth * e; c.phi = F.ph + F.dph * e; _lastInteractT = performance.now(); if (F.t >= 1) _cm.fly = null; return; }
  if (!_cm.to) return; var l = Math.log(_cm.to / c.dist); if (Math.abs(l) < 0.002) { c.dist = _cm.to; _cm.to = 0; } else c.dist *= Math.exp(l * (1 - Math.exp(-dt * 11)));
}
function _cmFly(near) {
  if (!_cmOn() || !_focusFollow || _exitAnim) return; var i = state.focusTarget.idx, c = state.cam, p = _focusTargetPos(state.simTime), o = near ? _cmSunny(p) : _cometViewOrient(p), a = Math.log(c.dist), b = Math.log(near ? _cmNear(i) : _cmFar(i, state.simTime)), d = o.theta - c.theta;
  _cm.to = 0; _cm.fly = { a: a, b: b, t: 0, T: 0.8 + Math.min(2.6, Math.abs(b - a) * 0.2), th: c.theta, dth: Math.atan2(Math.sin(d), Math.cos(d)), ph: c.phi, dph: o.phi - c.phi };
}
/** Next pass by the Sun, ms (the orbit is followed day by day) */
function _cmNext(idx, t) {
  var P = Math.pow(COMETS[idx].a, 1.5) * 365.25, at = function (x) { var p = orbitPos(COMET_ELEMS[idx], x); return Math.hypot(p.x, p.y, p.z || 0); }, end = Math.min(t + P * 1.15, t + (TM_MAX - _epMs(t)) / TM_DAY), best = null, a = at(t + 5), b = at(t + 10), step = 5;
  for (var x = t + 15; x < end; x += step) { var c = at(x); if (b < a && b <= c && b < 3) { best = x - step; break; } a = b; b = c; }
  if (best == null) return null; for (var s = step; s > 0.02; s /= 2) { if (at(best - s) < at(best)) best -= s; else if (at(best + s) < at(best)) best += s; } return { ms: _epMs(best), r: at(best) };
}
/** The comet's part of the focus panel */
function _cmHud() {
  var box = _tmEl('fh-comet'), on = _cmOn() && !_exitAnim; if (box.hidden === on) box.hidden = !on; if (!on) return; var i = state.focusTarget.idx, T = _cmTail(i, state.simTime), set = function (id, v) { var e = _tmEl(id); if (e.textContent !== v) e.textContent = v; };
  if (_cm.idx !== i || (_cm.next && _cm.next.ms < _epMs(state.simTime)) || !_cm.next) { _cm.idx = i; _cm.next = _cmNext(i, state.simTime) || { ms: Infinity }; }
  set('fh-cm-size', _hudKm(COMETS[i].r * 2 * EV_AU)); set('fh-cm-tail', T.len ? hudKmWords(+(T.len * EV_AU).toPrecision(2)) : 'None, too far from the Sun');
  var d = state.cam.dist, near = Math.abs(Math.log(d / _cmNear(i))) < 1.2, far = d > _cmFar(i, state.simTime) * 0.4; _tmEl('fh-cm-chips').hidden = !T.len; [['fh-cm-far', far], ['fh-cm-near', near]].forEach(function (b) { _tmEl(b[0]).classList.toggle('on', b[1]); _tmEl(b[0]).setAttribute('aria-pressed', b[1]); });
  var g = _tmEl('fh-cm-go'), ok = !T.len && isFinite(_cm.next.ms); g.hidden = !ok; if (ok) { var D = new Date(_cm.next.ms); set('fh-cm-go', 'See its tail in ' + TM_FULL[D.getUTCMonth()] + ' ' + D.getUTCFullYear()); }
}
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', function () {
  _tmEl('fh-cm-far').addEventListener('click', function () { _cmFly(false); }); _tmEl('fh-cm-near').addEventListener('click', function () { _cmFly(true); });
  _tmEl('fh-cm-go').addEventListener('click', function () {
    if (!_cm.next || !isFinite(_cm.next.ms)) return; var i = state.focusTarget.idx; tmGo(_cm.next.ms, true);
    // Once the time has arrived, back off to where the tail fits
    var w = setInterval(function () { if (!_cmOn() || state.focusTarget.idx !== i) { clearInterval(w); return; } if (_tm.glide) return; clearInterval(w); _cmFly(false); }, 120);
  });
});
