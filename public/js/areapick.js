// ─── Map zoom and picking one asteroid out of the cloud ──────────────────────
// Classic script loaded before the page's own (page globals only at call time).
//
// 1. Zoom to the cursor. Every wheel step or pinch scales the whole view about
//    one fixed point in space, the anchor: whatever sits there stays under the
//    cursor, exactly, however many steps follow.
// 2. Select area (Z, or the button): drag a box, the camera flies there, and
//    every asteroid inside is highlighted and listed. Pick one to focus it.

// Scale the view about a point: camera state in, camera state out (pure, tested)
function zoomAbout(cam, anchor, f) {
  return {
    tx: anchor.x + (cam.tx - anchor.x) * f,
    ty: anchor.y + (cam.ty - anchor.y) * f,
    tz: anchor.z + (cam.tz - anchor.z) * f,
    dist: cam.dist * f,
  };
}

// World direction through a pixel, scaled so its depth along the view axis is 1
function _pxRay(mx, my) {
  var m = _renderer.camera.matrixWorld.elements, k = Math.tan(FOV_RAD / 2);
  var nx = (mx / W * 2 - 1) * k * W / H, ny = (1 - my / H * 2) * k;
  return { x: m[0] * nx + m[4] * ny - m[8], y: m[1] * nx + m[5] * ny - m[9], z: m[2] * nx + m[6] * ny - m[10] };
}

// What the zoom should hold on to under the cursor: an asteroid or planet when
// there is one, otherwise the ecliptic (where nearly everything is), otherwise
// the depth the camera is already looking at.
// Backing out holds the depth in view instead: retreating from a rock 3 AU
// behind the scene would fling the camera away from what it was looking at.
var _zoomHold = null;                 // {x,y,z, mx,my, at}: same gesture, same anchor
function _zoomAnchor(mx, my, out) {
  var now = performance.now(), c = _renderer.camera.position;
  if (out) {
    _zoomHold = null;
    var r = _pxRay(mx, my), z = state.cam.dist;
    return { x: c.x + r.x * z, y: c.y + r.y * z, z: c.z + r.z * z };
  }
  if (_zoomHold && now - _zoomHold.at < 450 && Math.hypot(mx - _zoomHold.mx, my - _zoomHold.my) < 3) {
    _zoomHold.at = now; return _zoomHold;
  }
  var p = null, t = state.simTime, bd = 16, i, q, s;
  for (i = 0; i < NEOS.length; i++) {
    q = _frame.neos[i]; s = ws(q.x, q.y, q.z);
    if (s && Math.hypot(s.x - mx, s.y - my) < bd) { bd = Math.hypot(s.x - mx, s.y - my); p = q; }
  }
  if (!p && state.showPlanets) for (i = 0; i < PLANETS.length; i++) {
    q = _frame.planets[i]; s = q.visible && ws(q.x, q.y, q.z);
    if (s && Math.hypot(s.x - mx, s.y - my) < bd) { bd = Math.hypot(s.x - mx, s.y - my); p = q; }
  }
  if (!p) { var h = _mpcHit(mx, my); if (h) p = getMPCPosition(h.ast, _SIM_EPOCH_JD + t); }
  var A;
  if (p) A = { x: p.x, y: p.y, z: p.z || 0 };
  else {
    var d = _pxRay(mx, my), D = state.cam.dist, k = d.z ? -c.z / d.z : -1;
    if (!(k > D * 0.2 && k < D * 4)) k = D;
    A = { x: c.x + d.x * k, y: c.y + d.y * k, z: c.z + d.z * k };
  }
  A.mx = mx; A.my = my; A.at = now;
  return (_zoomHold = A);
}

function mapZoom(f, mx, my) {
  if (_he.sel && _he.probes) { _heDolly(f); return; }                   // a probe holds the camera
  var c = state.cam, D = Math.max(0.0005, Math.min(CAM_MAX_DIST, c.dist * f));
  _areaFly = null;
  if (D === c.dist) return;
  Object.assign(c, zoomAbout(c, _zoomAnchor(mx, my, f > 1), D / c.dist));
  // Coming back out, drift home: by the time the whole system fits, the Sun is
  // in the middle again, wherever the zoom started
  if (f > 1) {
    var L = Math.hypot(c.tx, c.ty, c.tz), home = Math.max(12, 2.5 * L), D0 = D / f;
    var k = D < home ? (home - D) / (home - Math.min(D0, home - 1e-6)) : 0.85;
    c.tx *= k; c.ty *= k; c.tz *= k;
  }
}

/* ── Select area ─────────────────────────────────────────────────────────── */

var _area = { arm: false, drag: null, list: null, hot: -1 };   // list: [{i, name, …}]
var _areaFly = null;

function areaArm(on) {
  if (on && (_pilot.active || state.focusTarget)) return;
  _area.arm = !!on; _area.drag = null;
  document.getElementById('area-btn').classList.toggle('on', _area.arm);
  document.getElementById('area-hint').hidden = !_area.arm;
  cv.style.cursor = _area.arm ? 'crosshair' : 'grab';
  document.getElementById('tooltip').classList.remove('show');
  _areaBox();
}
function _areaBox() {
  var el = document.getElementById('area-box'), d = _area.drag;
  if (!d) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.style.left = Math.min(d.x0, d.x1) + 'px'; el.style.top = Math.min(d.y0, d.y1) + 'px';
  el.style.width = Math.abs(d.x1 - d.x0) + 'px'; el.style.height = Math.abs(d.y1 - d.y0) + 'px';
}
function areaDown(x, y) { _area.drag = { x0: x, y0: y, x1: x, y1: y }; _camVTheta = _camVPhi = 0; _areaBox(); }
function areaMove(x, y) {
  if (!_area.drag) return;
  _area.drag.x1 = Math.max(0, Math.min(W, x)); _area.drag.y1 = Math.max(0, Math.min(H, y)); _areaBox();
}
function areaUp() {
  var d = _area.drag; if (!d) return;
  _area.drag = null; _areaBox();
  if (Math.abs(d.x1 - d.x0) < 8 || Math.abs(d.y1 - d.y0) < 8) return;     // a click, not a box: stay armed
  areaSelect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.max(d.x0, d.x1), Math.max(d.y0, d.y1));
  areaArm(false);
}

function _areaRow(o, isNeo, i, p, e) {
  var a = o.a, q = a * (1 - o.e);
  var type = a < 1 ? 'Aten' : q < 1.017 ? 'Apollo' : q < 1.3 ? 'Amor' : 'MBA';
  var H0 = isNeo ? null : o.H, name = o.name || o.designation;
  return { neo: isNeo, i: i, name: name, type: type, H: H0 == null || !isFinite(H0) ? 99 : H0,
    d: H0 == null || !isFinite(H0) ? null : 2 * _astRadiusAU(o) * 1.496e8,
    ld: Math.hypot(p.x - e.x, p.y - e.y, (p.z || 0) - e.z) / 0.00257 };
}

function areaSelect(x0, y0, x1, y1) {
  var e = _vp, P = _mpcPositions, rows = [], ws_ = [], E = _frame.planets[2], i, s;
  var inside = function (x, y, z) {
    var w = e[3] * x + e[7] * y + e[11] * z + e[15]; if (w <= 0) return 0;
    var sx = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) * 0.5 * W;
    var sy = (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * 0.5 * H;
    return sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1 ? w : 0;
  };
  for (i = 0; i < NEOS.length; i++) {
    var n = _frame.neos[i], w = inside(n.x, n.y, n.z);
    if (w) { ws_.push(w); rows.push(_areaRow(NEOS[i], true, i, n, E)); }
  }
  if (state.showMPC && _mpcLoaded && P) for (i = 0; i < _mpcAsteroids.length; i++) {
    w = inside(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    if (w) { ws_.push(w); rows.push(_areaRow(_mpcAsteroids[i], false, i, { x: P[i * 3], y: P[i * 3 + 1], z: P[i * 3 + 2] }, E)); }
  }
  // Fly to the middle of the box, at the depth where half of them are nearer
  ws_.sort(function (a, b) { return a - b; });
  var c = _renderer.camera.position, d = _pxRay((x0 + x1) / 2, (y0 + y1) / 2);
  var k = ws_.length ? ws_[ws_.length >> 1] : state.cam.dist;
  var f = Math.max((x1 - x0) / W, (y1 - y0) / H) * 1.12;
  _camVTheta = _camVPhi = 0; _zoomHold = null;
  _areaFly = { t: 0, D0: state.cam.dist, D1: Math.max(0.0005, k * f), a: [state.cam.tx, state.cam.ty, state.cam.tz],
    b: [c.x + d.x * k, c.y + d.y * k, c.z + d.z * k] };
  rows.sort(function (a, b) { return (b.neo - a.neo) || (a.H - b.H); });      // tracked first, then largest
  _area.list = rows; _area.hot = -1;
  _areaMark(); _areaPanel();
}

// Tell the renderer which points to light up (the rest of the cloud dims)
function _areaMark() {
  var L = _area.list;
  _renderer.setMPCSelection(L ? L.filter(function (r) { return !r.neo; }).map(function (r) { return r.i; }) : null);
}

function areaClear() {
  _area.list = null; _area.hot = -1; _areaFly = null;
  _areaMark(); document.getElementById('area-panel').hidden = true;
}

function _areaPos(r) {
  return r.neo ? _frame.neos[r.i] : getMPCPosition(_mpcAsteroids[r.i], _SIM_EPOCH_JD + state.simTime);
}

function _areaPanel() {
  var L = _area.list, box = document.getElementById('area-panel'), ul = document.getElementById('area-list');
  box.hidden = false;
  document.getElementById('area-count').textContent = L.length.toLocaleString('en-US') + (L.length === 1 ? ' asteroid' : ' asteroids');
  ul.textContent = '';
  var MAX = 150;
  L.slice(0, MAX).forEach(function (r, k) {
    var b = document.createElement('button'), n = document.createElement('span'), m = document.createElement('span');
    b.type = 'button'; b.dataset.k = k;
    n.className = 'n'; n.textContent = r.name;
    m.className = 'm'; m.textContent = (r.d ? _hudKm(r.d) + ' wide, ' : '') + hudKmWords(r.ld * 384400) + ' from the Earth';
    b.appendChild(n); b.appendChild(m); ul.appendChild(b);
  });
  document.getElementById('area-foot').textContent = !L.length ? 'Nothing here. Try a denser spot, or a bigger box.'
    : L.length > MAX ? 'Largest ' + MAX + ' shown. Select a smaller area to narrow it down.'
    : 'Diameters estimated from brightness. Click one to focus it.';
  ul.scrollTop = 0;
}

function _areaOpen(r) {
  var tg = r.neo ? { type: 'neo', idx: r.i } : { type: 'mpc', ast: _mpcAsteroids[r.i] };
  _areaFly = null; closeMPCDossier();
  if (state.focusTarget) _switchFocus(tg); else enterFocus(tg);
}

// tick(): the flight to a selected area
function areaTick(dt) {
  if (_areaFly && !state.focusTarget) {
    var F = _areaFly, c = state.cam; F.t = Math.min(1, F.t + dt / 1.1);
    var e = _easeInOutCubic(F.t);
    c.dist = Math.exp(Math.log(F.D0) + (Math.log(F.D1) - Math.log(F.D0)) * e);
    var w = Math.abs(F.D1 - F.D0) > 1e-9 ? (c.dist - F.D0) / (F.D1 - F.D0) : e;   // target and dolly arrive together
    c.tx = F.a[0] + (F.b[0] - F.a[0]) * w; c.ty = F.a[1] + (F.b[1] - F.a[1]) * w; c.tz = F.a[2] + (F.b[2] - F.a[2]) * w;
    if (F.t >= 1) _areaFly = null;
  }
}

// After render: names beside the selected asteroids, as many as fit
function areaLabels(g) {
  var L = _area.list; if (!L || (state.focusTarget && _area.hot < 0)) return;
  var used = [], n = 0;
  g.save(); g.font = '12.5px "Archivo", sans-serif';
  var put = function (r, hot) {
    var p = _areaPos(r), s = p && ws(p.x, p.y, p.z || 0);
    if (!s || s.x < 4 || s.x > W - 60 || s.y < 12 || s.y > H - 8) return;
    var w = g.measureText(r.name).width + 14;
    if (!hot) for (var k = 0; k < used.length; k++) {
      if (s.x < used[k][0] + used[k][2] && s.x + w > used[k][0] && Math.abs(s.y - used[k][1]) < 13) return;
    }
    used.push([s.x, s.y, w]); n++;
    if (hot) {
      g.strokeStyle = '#ffffff'; g.lineWidth = 1.4; g.beginPath(); g.arc(s.x, s.y, 9, 0, 6.2832); g.stroke();
      g.fillStyle = 'rgba(5,6,12,0.8)'; g.fillRect(s.x + 11, s.y - 8, w - 6, 16);
    }
    g.fillStyle = hot ? '#ffffff' : 'rgba(205,220,255,0.82)';
    g.fillText(r.name, s.x + (hot ? 15 : 8), s.y + 3.5);
  };
  var h = L[_area.hot], tg = state.focusTarget;
  if (h && !(tg && (h.neo ? tg.type === 'neo' && tg.idx === h.i : tg.ast === _mpcAsteroids[h.i]))) put(h, true);
  if (!state.focusTarget) for (var i = 0; i < L.length && n < 40 && i < 400; i++) if (i !== _area.hot && !L[i].neo) put(L[i], false);
  g.restore();
}

document.addEventListener('DOMContentLoaded', function () {
  var ul = document.getElementById('area-list'), btn = document.getElementById('area-btn'); if (!btn) return;
  btn.addEventListener('click', function () { areaArm(!_area.arm); btn.blur(); });
  document.getElementById('area-close').addEventListener('click', areaClear);
  var row = function (e) { var b = e.target.closest('button'); return b ? +b.dataset.k : -1; };
  ul.addEventListener('mouseover', function (e) { _area.hot = row(e); });
  ul.addEventListener('mouseleave', function () { _area.hot = -1; });
  ul.addEventListener('focusin', function (e) { _area.hot = row(e); });
  ul.addEventListener('click', function (e) {
    var k = row(e); if (k < 0) return;
    ul.querySelectorAll('.sel').forEach(function (b) { b.classList.remove('sel'); });
    e.target.closest('button').classList.add('sel');
    _areaOpen(_area.list[k]);
  });
});

if (typeof module === 'object' && module.exports) module.exports = { zoomAbout: zoomAbout };
