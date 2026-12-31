// ─── Eclipses on the page ────────────────────────────────────────────────────
// Classic script loaded before the page's own (page globals only at call time).
// On the globe: the outline of the Moon's shadow and the Sun as seen from inside
// it. On the planets with moons, and on their moons: when the next shadow comes.
// The numbers are ShadowPhysics' (src/physics/shadows.js); the light and dark on
// the ground is drawn by the renderer (src/renderer/shadows.js, earth.js).

var _sw = { mx: -1, my: -1, seen: 0, key: null, list: [], at: 0, half: 0, view: null };
var SW_RS = 0.0046542, SW_RM = 0.2725;                       // the Sun from the Earth, rad; the Moon, Earth radii

/* ── The Earth ───────────────────────────────────────────────────────────── */

// Where the shadow is, in Earth radii on axes fixed to the ground; null when it misses
function _swEarth() {
  var V = _renderer._earthView; if (!_epEarth() || !V.on || _exitAnim) return null; var U = V.U, S = U.uSun.value, M = U.uMoon.value, D = M.dot(S); if (D < 0) return null;
  var ax = M.clone().addScaledVector(S, -D), miss = ax.length(), pen = SW_RM + SW_RS * D; if (miss > 1 + pen) return null;
  var u = new THREE.Vector3(0, 0, 1).cross(S).normalize(), v = S.clone().cross(u); return { S: S, M: M, D: D, ax: ax, miss: miss, pen: pen, u: u, v: v };
}
// The Sun and the Moon from a point of the ground: covered 0..1, and the Moon's place on the Sun (Sun radii, x right, y up)
function _swLook(E, p) {
  var m = E.M.clone().sub(p), d = m.length(); m.multiplyScalar(1 / d); var z = p.clone().normalize(), up = z.addScaledVector(E.S, -z.dot(E.S)); if (up.lengthSq() < 1e-8) up.set(0, 0, 1).addScaledVector(E.S, -E.S.z); up.normalize(); var rt = E.S.clone().cross(up);
  var a = SW_RM / d / SW_RS, x = m.dot(rt) / SW_RS, y = m.dot(up) / SW_RS; return { x: x, y: y, a: a, k: ShadowPhysics.cover(Math.hypot(x, y), 1, a, 40), day: p.dot(E.S) > 0 };
}
function _swSun(g, x, y, r, o) {
  g.save(); g.beginPath(); g.arc(x, y, r * 1.62, 0, 6.2832); g.fillStyle = 'rgba(5,8,16,0.86)'; g.fill(); g.strokeStyle = 'rgba(255,226,173,0.55)'; g.lineWidth = 1; g.stroke(); g.clip();
  var G = g.createRadialGradient(x, y, r * 0.2, x, y, r); G.addColorStop(0, '#fff6dc'); G.addColorStop(0.75, '#ffd777'); G.addColorStop(1, '#f0962e'); g.fillStyle = G; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
  if (o.k > 0.9995) { var C = g.createRadialGradient(x, y, r * 0.98, x, y, r * 1.6); C.addColorStop(0, 'rgba(235,240,255,0.85)'); C.addColorStop(1, 'rgba(235,240,255,0)'); g.fillStyle = C; g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4); }      // the corona, only when nothing else is left
  g.fillStyle = '#070a12'; g.beginPath(); g.arc(x + o.x * r, y - o.y * r, r * o.a, 0, 6.2832); g.fill(); g.restore();
}
// A ring around the axis of the shadow, brought down to the ground
function _swRing(g, E, r, col, dash) {
  var pts = [], pen = false, low = null, q = new THREE.Vector3(); g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash(dash || []); g.beginPath();
  for (var i = 0; i <= 180; i++) {
    var f = i / 180 * 2 * Math.PI; q.copy(E.ax).addScaledVector(E.u, Math.cos(f) * r).addScaledVector(E.v, Math.sin(f) * r); var h = 1 - q.lengthSq(), s = null;
    if (h > 0.0004) { q.addScaledVector(E.S, Math.sqrt(h)); s = _epScreen([q.x, q.y, q.z]); }
    if (!s) { pen = false; continue; } if (pen) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); pen = true; if (!low || s.y < low.y) low = s;
  }
  g.stroke(); g.setLineDash([]); return low;
}
// The name of each shadow, and a ring around the ones too small to find
function _swNames(g) {
  var tg = state.focusTarget; if (!tg || tg.type !== 'planet' || !_sw.key || _rd.on || _exitAnim) return; var P = _frame.planets[tg.idx], C = _renderer.camera.position, t = state.simTime, put = []; g.save();
  _sw.list.forEach(function (x) {
    if (t < x.n.t0 || t > x.n.t1) return; var o = _swAxis(x.m, t); if (!o.hit) return; var h = o.hit, w = [P.x + h[0], P.y + h[1], (P.z || 0) + h[2]], c = [C.x - w[0], C.y - w[1], C.z - w[2]]; if (h[0] * c[0] + h[1] * c[1] + h[2] * c[2] < 0) return;
    var s = ws(w[0], w[1], w[2]); if (!s) return; var px = x.m.r / (_renderer._wpp1 * _renderer._camDist(w[0], w[1], w[2])), r = Math.max(9, px + 5); if (px < 7) { g.strokeStyle = 'rgba(255,226,173,0.9)'; g.lineWidth = 1.4; g.beginPath(); g.arc(s.x, s.y, r, 0, 6.2832); g.stroke(); } var lx = s.x + r + 6, ly = s.y + 3; while (put.some(function (q) { return Math.abs(q[0] - lx) < 150 && Math.abs(q[1] - ly) < 17; })) ly += 17; put.push([lx, ly]); _epTag(g, lx, ly, 'Shadow of ' + x.m.name, '#ffe2ad', true);
  });
  g.restore();
}
function _swLabels(g) {
  _swNames(g);
  var E = _swEarth(); if (!E || _ep.layer || state.cam.dist * EP_AU > 9e4 || state.cam.dist * EP_AU < 9e3) return; g.save();
  if (_sw.half !== E.D.toFixed(1)) { _sw.half = E.D.toFixed(1); var a = 0, b = 2.2 * SW_RS, rm = SW_RM / (E.D - 0.8); for (var i = 0; i < 24; i++) { var m = (a + b) / 2; if (ShadowPhysics.cover(m, SW_RS, rm, 60) > 0.5) a = m; else b = m; } _sw.hr = a * E.D; }
  var t = _swRing(g, E, E.pen, 'rgba(255,255,255,0.62)', [4, 5]), h = _swRing(g, E, _sw.hr, 'rgba(255,214,140,0.75)');
  if (t && W >= 700) _epTag(g, t.x + 8, t.y - 8, "Edge of the Moon's shadow", 'rgba(230,236,250,0.92)'); if (h && W >= 700 && (!t || Math.hypot(h.x - t.x, h.y - t.y) > 26)) _epTag(g, h.x + 8, h.y - 8, 'Half of the Sun covered', 'rgba(255,222,160,0.95)');
  // The Sun from the middle of the shadow (beside the globe, so it does not sit on the dark part), from where you are, and from under the mouse
  var r = W < 700 ? 15 : 18, put = function (p, dx, dy) { var s = _epScreen([p.x, p.y, p.z]); if (!s) return null; var o = _swLook(E, p); _swSun(g, s.x + dx, s.y + dy, r, o); return o; };
  if (E.miss < 0.995) {
    var c = E.ax.clone().addScaledVector(E.S, Math.sqrt(1 - E.miss * E.miss)), q = _epScreen([c.x, c.y, c.z]), G = _renderer._earthView.group, gc = ws(G.position.x, G.position.y, G.position.z);
    if (q && gc) {
      var gr = G.scale.x / (_renderer._wpp1 * _renderer._camDist(G.position.x, G.position.y, G.position.z)), tall = W < 700, big = tall ? 24 : 34, e = big * 1.62, ix = tall ? e + 16 : Math.max(210 + e, gc.x - gr - e - 34), iy = tall ? 92 + e : Math.min(gc.y, H * 0.42), o1 = _swLook(E, c), dx = q.x - ix, dy = q.y - iy, dl = Math.hypot(dx, dy) || 1;
      g.strokeStyle = 'rgba(255,226,173,0.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(ix + dx / dl * e, iy + dy / dl * e); g.lineTo(q.x - dx / dl * 7, q.y - dy / dl * 7); g.stroke();
      if (!(_ev.cur && _ev.cur.k === 'solar' && _ev.cur.line)) { g.lineWidth = 1.6; g.beginPath(); g.arc(q.x, q.y, 6, 0, 6.2832); g.stroke(); }
      _swSun(g, ix, iy, big, o1); var tx = tall ? ix + e + 10 : ix, ty = tall ? iy - 22 : iy + e + 18; g.textAlign = tall ? 'left' : 'center'; g.font = '550 13px "Archivo", sans-serif'; g.fillStyle = '#ffe2ad'; g.fillText('The Sun from there', tx, ty); g.font = '12px "Archivo", sans-serif'; g.fillStyle = 'rgba(230,236,250,0.8)'; g.fillText(o1.k > 0.9995 ? 'all of it covered' : Math.floor(o1.k * 100) + '% of its light gone', tx, ty + 17); g.textAlign = 'left';
    }
  }
  if (_ev.me) { var D2 = Math.PI / 180, cl = Math.cos(_ev.me.lat * D2), y = new THREE.Vector3(cl * Math.cos(_ev.me.lon * D2), cl * Math.sin(_ev.me.lon * D2), Math.sin(_ev.me.lat * D2)); if (y.dot(E.S) > 0) put(y, 0, -r * 1.62 - 12); }
  if (performance.now() - _sw.seen < 6000 && _sw.mx >= 0) {
    var k = _epPick(_sw.mx, _sw.my); if (k) { var D3 = Math.PI / 180, cc = Math.cos(k.lat * D3), z = new THREE.Vector3(cc * Math.cos(k.lon * D3), cc * Math.sin(k.lon * D3), Math.sin(k.lat * D3)), o = _swLook(E, z); if (o.day && o.k > 0.002) { _swSun(g, _sw.mx + 40, _sw.my - 34, r, o); _epTag(g, _sw.mx + 48 + r * 1.62, _sw.my - 30, Math.round(o.k * 100) + '% less light here', '#ffe2ad', true); } }
  }
  g.restore();
}

/* ── Planets with moons ──────────────────────────────────────────────────── */

var SW_PLANETS = { mars: 1, jupiter: 1, saturn: 1, uranus: 1, neptune: 1 }, _swPole = {};
function _swAxis(m, t) {
  var key = m.parent, i = PLANETS.findIndex(function (p) { return p.key === key; }), P = orbitPos(PLANETS[i], t), l = moonLocalPos(m, t); if (!_swPole[key]) _swPole[key] = new THREE.Vector3(0, 0, 1).applyQuaternion(poleQuat(key)).toArray();
  return ShadowPhysics.axis([l.x, l.y, l.z], ShadowPhysics.unit([-P.x, -P.y, -(P.z || 0)]), REAL_RADIUS_AU[key], FLATTENING[key] || 0, _swPole[key]);
}
function _swNext(m, side, t) { return ShadowPhysics.next(function (x) { var o = _swAxis(m, x); return o.miss < 1 && o.side === side; }, t, Math.min(0.03, Math.abs(m.T) / 70), Math.min(40, Math.abs(m.T) * 2.2)); }
/** The shadows of a planet (side +1) or of a moon (-1) from time t on, soonest first */
function _swFind(tg, t) {
  var L = []; if (tg.type === 'moon') { var m = MOONS_BY_ID[tg.id]; if (m && SW_PLANETS[m.parent]) { var n = _swNext(m, -1, t); if (n) L.push({ m: m, n: n }); } return L; }
  var key = PLANETS[tg.idx].key; MOONS.forEach(function (m) { if (m.parent !== key || m.minor) return; var n = _swNext(m, 1, t); if (n) L.push({ m: m, n: n }); }); return L.sort(function (a, b) { return a.n.t0 - b.n.t0; });
}
function _swHud() {
  var box = _tmEl('fh-shadow'), tg = state.focusTarget, key = tg && !_exitAnim && !(_pilot && _pilot.active) && !_rd.on && (tg.type === 'planet' ? SW_PLANETS[PLANETS[tg.idx].key] && PLANETS[tg.idx].key : tg.type === 'moon' && MOONS_BY_ID[tg.id] && SW_PLANETS[MOONS_BY_ID[tg.id].parent] && tg.id); if (!key) { box.hidden = true; _sw.key = null; return; }
  var t = state.simTime, L = _sw.list, first = L[0]; if (_tm.glide || _tm.drag) return;
  if (_sw.key !== key || t < _sw.at - 1e-4 || (first && t > first.n.t1) || (!first && t > _sw.at + 5)) { _sw.key = key; _sw.at = t; L = _sw.list = _swFind(tg, t); }
  var now = L.filter(function (x) { return t >= x.n.t0 && t <= x.n.t1; }), next = L.find(function (x) { return x.n.t0 > t; }), moon = tg.type === 'moon', set = function (id, v) { var e = _tmEl(id); if (e.textContent !== v) e.textContent = v; };
  box.hidden = !L.length; if (!L.length) return; var names = now.map(function (x) { return x.m.name; }), par = moon ? _cap(MOONS_BY_ID[tg.id].parent) : '';
  set('fh-sw-k', now.length ? moon ? 'In the shadow of ' + par : names.length > 1 ? 'Shadows on it now' : 'Shadow on it now' : moon ? 'Next eclipse by ' + par : 'Next moon shadow');
  set('fh-sw-v', now.length ? moon ? 'for ' + _swSpan(now[0].n.t1 - t) + ' more' : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] : (moon ? '' : next.m.name + ', ') + 'in ' + _swSpan(next.n.t0 - t));
  var b = _tmEl('fh-sw-go'), on = !!(now.length ? !moon : next); b.hidden = !on; set('fh-sw-go', now.length ? 'Look at it' : 'See it happen');
}
function _swSpan(d) { var m = Math.max(1, Math.round(d * 1440)); return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : Math.round(d) + ' days'; }
/** Go to the next one and run the clock through it, the camera on the side of the Sun */
function _swGo() {
  var tg = state.focusTarget, L = _sw.list, t = state.simTime; if (!tg || !L.length) return; var x = L.find(function (x) { return t >= x.n.t0 && t <= x.n.t1; }) || L.find(function (x) { return x.n.t0 > t; }) || L[0], moon = tg.type === 'moon', len = x.n.t1 - x.n.t0, start = moon ? x.n.t0 - Math.min(0.02, len * 0.12) : x.n.t0 + len * 0.10, on = t >= x.n.t0 && t <= x.n.t1;
  _sw.view = { key: _sw.key, m: x.m, t: 0, moon: moon, th: state.cam.theta, ph: state.cam.phi, d: state.cam.dist, wait: !on }; if (!on) { tmGo(_epMs(start), true); _tm.after = moon ? 60 : Math.max(60, Math.min(1200, Math.round(len * 86400 / 24 / 60) * 60)); }
}
function _swTick(dt) {
  var V = _sw.view; if (!V) return; if (_tm.glide) return; if (V.wait) { V.wait = false; if (_tm.after) { tmRate(_tm.after); _tm.after = 0; } } if (!state.focusTarget || _sw.key !== V.key || !_focusFollow) { if (V.t > 0 || !state.focusTarget) _sw.view = null; return; }
  V.t = Math.min(1, V.t + dt / 1.6); var o = _swAxis(V.m, state.simTime), P = _focusTargetPos(state.simTime), s = ShadowPhysics.unit([-P.x, -P.y, -(P.z || 0)]), d = V.moon || !o.hit ? s : ShadowPhysics.unit([0, 1, 2].map(function (i) { return s[i] * 0.55 + ShadowPhysics.unit(o.hit)[i] * 0.45; })), th = Math.atan2(d[0], d[1]) + (V.moon ? 0.35 : 0.12), ph = Math.asin(d[2]) + 0.10, e = _easeInOutCubic(V.t), dth = Math.atan2(Math.sin(th - V.th), Math.cos(th - V.th));
  state.cam.theta = V.th + dth * e; state.cam.phi = V.ph + (ph - V.ph) * e; if (!V.moon) state.cam.dist = V.d * Math.pow(Math.min(1, _focusRadiusAU * (W < H ? 7.6 : 4.6) / V.d), e); _lastInteractT = performance.now(); if (V.t >= 1) _sw.view = null;
}
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', function () {
  _tmEl('fh-sw-go').addEventListener('click', _swGo);
  window.addEventListener('mousemove', function (e) { var c = cv; if (e.target.closest && e.target.closest('button, a, input, .ann, .pop, #time, #places')) { _sw.mx = -1; return; } var r = c.getBoundingClientRect(); _sw.mx = e.clientX - r.left; _sw.my = e.clientY - r.top; _sw.seen = performance.now(); });
});
