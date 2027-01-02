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
// A ring around the axis of the shadow, brought down to the ground; gives its highest and lowest points
function _swRing(g, E, r, col, dash) {
  var pen = false, top = null, low = null, q = new THREE.Vector3(); g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash(dash || []); g.beginPath();
  for (var i = 0; i <= 180; i++) {
    var f = i / 180 * 2 * Math.PI; q.copy(E.ax).addScaledVector(E.u, Math.cos(f) * r).addScaledVector(E.v, Math.sin(f) * r); var h = 1 - q.lengthSq(), s = null;
    if (h > 0.0004) { q.addScaledVector(E.S, Math.sqrt(h)); s = _epScreen([q.x, q.y, q.z]); }
    if (!s) { pen = false; continue; } if (pen) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); pen = true; if (!top || s.y < top.y) top = s; if (!low || s.y > low.y) low = s;
  }
  g.stroke(); g.setLineDash([]); return top && [top, low];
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
function _swClose() { var d = state.cam.dist * EP_AU; return _ep.layer || d > 9e4 || d < 9e3 ? null : _swEarth(); }
function _swLabels(g) {
  _swNames(g); _sw.rings = [];
  var E = _swClose(); if (!E) return; g.save();
  if (_sw.half !== E.D.toFixed(1)) { _sw.half = E.D.toFixed(1); var a = 0, b = 2.2 * SW_RS, rm = SW_RM / (E.D - 0.8); for (var i = 0; i < 24; i++) { var m = (a + b) / 2; if (ShadowPhysics.cover(m, SW_RS, rm, 60) > 0.5) a = m; else b = m; } _sw.hr = a * E.D; }
  var t = _swRing(g, E, E.pen, 'rgba(255,255,255,0.62)', [4, 5]), h = _swRing(g, E, _sw.hr, 'rgba(255,214,140,0.75)');
  _sw.rings = W < 700 ? [] : [[t, "Edge of the Moon's shadow", 'rgba(230,236,250,0.92)'], [h, 'Half of the Sun covered', 'rgba(255,222,160,0.95)']].filter(function (x) { return x[0]; });
  // The Sun from the middle of the shadow (beside the globe, so it does not sit on the dark part), from where you are, and from under the mouse
  var r = W < 700 ? 15 : 18, put = function (p, dx, dy) { var s = _epScreen([p.x, p.y, p.z]); if (!s) return null; var o = _swLook(E, p), x = s.x + dx, y = s.y + dy, e = r * 1.62; _swSun(g, x, y, r, o); _epTags.push([x - e, y - e, x + e, y + e]); };
  if (E.miss < 0.995) {
    var c = E.ax.clone().addScaledVector(E.S, Math.sqrt(1 - E.miss * E.miss)), q = _epScreen([c.x, c.y, c.z]), G = _renderer._earthView.group, gc = ws(G.position.x, G.position.y, G.position.z);
    if (q && gc) {
      var gr = G.scale.x / (_renderer._wpp1 * _renderer._camDist(G.position.x, G.position.y, G.position.z)), tall = W < 700, big = tall ? 24 : 34, e = big * 1.62, ix = tall ? e + 16 : Math.max(210 + e, gc.x - gr - e - 34), iy = tall ? 92 + e : Math.min(gc.y, H * 0.42), o1 = _swLook(E, c), dx = q.x - ix, dy = q.y - iy, dl = Math.hypot(dx, dy) || 1;
      g.strokeStyle = 'rgba(255,226,173,0.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(ix + dx / dl * e, iy + dy / dl * e); g.lineTo(q.x - dx / dl * 7, q.y - dy / dl * 7); g.stroke();
      if (!(_ev.cur && _ev.cur.k === 'solar' && _ev.cur.line)) { g.lineWidth = 1.6; g.beginPath(); g.arc(q.x, q.y, 6, 0, 6.2832); g.stroke(); }
      _swSun(g, ix, iy, big, o1); var tx = tall ? ix + e + 10 : ix, ty = tall ? iy - 22 : iy + e + 18; g.textAlign = tall ? 'left' : 'center'; g.font = '550 13px "Archivo", sans-serif'; g.fillStyle = '#ffe2ad'; g.fillText('The Sun from there', tx, ty); g.font = '12px "Archivo", sans-serif'; g.fillStyle = 'rgba(230,236,250,0.8)'; g.fillText(o1.k > 0.9995 ? 'all of it covered' : Math.floor(o1.k * 100) + '% of its light gone', tx, ty + 17); g.textAlign = 'left'; _epTags.push([ix - e, iy - e, ix + e, iy + e], tall ? [tx, ty - 12, tx + 130, ty + 22] : [ix - 65, ty - 12, ix + 65, ty + 22]);
    }
  }
  if (_ev.me) { var D2 = Math.PI / 180, cl = Math.cos(_ev.me.lat * D2), y = new THREE.Vector3(cl * Math.cos(_ev.me.lon * D2), cl * Math.sin(_ev.me.lon * D2), Math.sin(_ev.me.lat * D2)); if (y.dot(E.S) > 0) put(y, 0, -r * 1.62 - 12); }
  g.restore();
}

// Text goes last, where nothing else is written. Of the places [x0, y0, x1, y1], the one that covers the least; the
// place it has now wins a tie, so it does not jump about. A soft one can be left out if it must
function _swFree(tags, at, was, pad) {
  var best = 0, low = 1e9; at.forEach(function (p, i) {
    var cost = (i === was ? 0 : 0.1 + i * 0.01) + (p[0] < 0 || p[2] > W || p[1] < 0 || p[3] > H || hudOver(p[0], (p[1] + p[3]) / 2, p[2] - p[0]) ? 10 : 0); tags.forEach(function (b) { if (_swHit(p, b, pad)) cost += b.soft ? 0.6 : 1 + Math.max(0, Math.min(p[2], b[2]) - Math.max(p[0], b[0])) * Math.max(0, Math.min(p[3], b[3]) - Math.max(p[1], b[1])) / 200; }); if (cost < low) { low = cost; best = i; }
  });
  return best;
}
function _swHit(p, b, pad) { return p[0] < b[2] + pad && p[2] > b[0] - pad && p[1] < b[3] + pad && p[3] > b[1] - pad; }
// Around the mouse: right or left of it, from near to far
var SW_SPOTS = [[40, -34], [40, 34], [76, 0], [40, -66], [40, 66], [76, -40], [76, 40], [40, -98], [40, 98], [110, 0], [110, -66], [110, 66]];
function _swSpots(mx, my, e, w) { var L = []; SW_SPOTS.forEach(function (o) { [1, -1].forEach(function (d) { var x = mx + o[0] * d, y = my + o[1], far = x + (e + 11 + w) * d; L.push([Math.min(x - e, far), y - e, Math.max(x + e, far), y + e, x, y, d]); }); }); return L; }
/** The names of the two rings, and the Sun from under the mouse */
function _swText(g) {
  var R = _sw.rings || [], put = [], look = null; g.save(); g.font = '12px "Archivo", sans-serif'; if (!_sw.was) _sw.was = {};
  R.forEach(function (r) {
    var w = g.measureText(r[1]).width, at = []; r[0].forEach(function (q, k) { var y = q.y + (k ? 14 : -8); [q.x + 8, q.x - 8 - w].forEach(function (x) { at.push([x - 3, y - 9, x + w + 3, y + 4, x, y]); }); });
    var i = _sw.was[r[1]] = _swFree(_epTags, at, _sw.was[r[1]], 3); at[i].soft = true; put.push({ r: r, p: at[i] }); _epTags.push(at[i]);
  });
  var E = performance.now() - _sw.seen < 6000 && _sw.mx >= 0 && _swClose(), k = E && _epPick(_sw.mx, _sw.my);
  if (k) {
    var rad = Math.PI / 180, c = Math.cos(k.lat * rad), o = _swLook(E, new THREE.Vector3(c * Math.cos(k.lon * rad), c * Math.sin(k.lon * rad), Math.sin(k.lat * rad)));
    if (o.day && o.k > 0.002) { g.font = '550 13px "Archivo", sans-serif'; var r = W < 700 ? 15 : 18, e = r * 1.62, txt = Math.round(o.k * 100) + '% less light here', S = _swSpots(_sw.mx, _sw.my, e, g.measureText('100% less light here').width); look = S[_sw.was.mouse = _swFree(_epTags, S, _sw.was.mouse, 6)]; _swSun(g, look[4], look[5], r, o); _epTag(g, look[6] > 0 ? look[4] + e + 8 : look[4] - e - 8 - g.measureText(txt).width, look[5] + 4, txt, '#ffe2ad', true); }
  }
  put.forEach(function (x) { if (!look || !_swHit(look, x.p, 2)) _epTag(g, x.p[4], x.p[5], x.r[1], x.r[2]); }); g.restore();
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
