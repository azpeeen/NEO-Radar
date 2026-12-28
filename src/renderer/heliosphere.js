/* NEO Radar: the solar wind, the current sheet, the edges of the heliosphere and
   the probes leaving it (renderer side). Classic <script>, loaded BEFORE
   renderer3d.js, served at /js/helio.js. ZERO physics: the wind arrives as a table
   of speed, density and lag by phase and distance, the sheet as curves on the Sun,
   the edges as sizes and directions, the flow as finished lines (frame.helio, from
   public/js/heliopage.js). Real wind is invisible: brightness here means density,
   colour means speed.                                                        */
'use strict';

var HELIO_LOG_V = '#include <common>\n#include <logdepthbuf_pars_vertex>\n', HELIO_LOG_F = '#include <common>\n#include <logdepthbuf_pars_fragment>\n';
// Slow wind deep blue, fast wind almost white
var HELIO_COL = 'vec3 speed(float v) { float x = clamp((v - 290.0) / 430.0, 0.0, 1.0); return x < 0.45 ? mix(vec3(0.10, 0.17, 0.46), vec3(0.20, 0.47, 0.86), x / 0.45) : mix(vec3(0.20, 0.47, 0.86), vec3(0.86, 0.96, 1.0), (x - 0.45) / 0.55); }\n';

var HELIO_DISC_FS = [
  'precision highp float; precision highp sampler2D;',
  'uniform sampler2D tW; uniform vec4 uG; uniform vec3 uPh, uC; uniform vec4 uA; uniform float uR, uView, uS;',   // uG: columns, rows, columns per turn, r max; uPh: phase - p0, longitude of the Earth, -; uC: centre of the shock; uA: alpha, lines, structure, zoom fade
  'varying vec2 vP;', HELIO_LOG_F, HELIO_COL,
  'vec4 row(float ph, float j) { float x = clamp(ph * uG.z, 0.0, uG.x - 1.001), i = floor(x); return mix(texelFetch(tW, ivec2(int(i), int(j)), 0), texelFetch(tW, ivec2(int(i) + 1, int(j)), 0), x - i); }',
  // between two rows, follow the spiral instead of going straight across: a stream stays one stream
  'float rad(float j) { float x = j / (uG.y - 1.0); return 0.05 + (uG.w - 0.05) * x * x; }',
  'vec4 cell(float ph, float y, float r) { y = clamp(y, 0.0, uG.y - 1.001); float j = floor(y), f = y - j; return mix(row(ph + (rad(j) - r) / 6.303, j), row(ph + (rad(j + 1.0) - r) / 6.303, j + 1.0), f); }',
  'float h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
  'float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }',
  'void main() {',
  '  float r = length(vP); if (r < 0.03) discard; vec2 u = vP / r;',
  '  float b = dot(u, uC.xy), rs = b + sqrt(max(0.0, b * b - dot(uC, uC) + uR * uR)); if (r > rs) discard;',
  '  float th = uPh.x - (atan(u.y, u.x) - uPh.y) / 6.2831853, c = uPh.x + (r - 1.0) / 90.708, f = th - c; f -= floor(f + 0.5); float ph = c + f;',
  '  float y = sqrt(max(0.0, (r - 0.05) / (uG.w - 0.05))) * (uG.y - 1.0);',
  '  vec4 W = cell(ph, y, r); float seam = 0.5 * smoothstep(0.42, 0.5, abs(f)); if (seam > 0.0) W = mix(W, cell(ph - sign(f), y, r), seam);',
  '  float turn = (r - 1.0) / 6.303, s = ph - turn - W.z;',                     // the spot of the Sun this gas came from, in turns
  '  float px = max(fwidth(r) / 6.3, fwidth(atan(u.y, u.x) * 0.159)); px = min(px, fwidth(length(vP) * 0.16 + 0.0));',
  '  float fine = 1.0 - smoothstep(0.004, 0.02, px), mid = 1.0 - smoothstep(0.05, 0.4, px);',
  '  float q = clamp(W.y / 6.0, 0.05, 8.0), dens = mix(1.0, 0.25 + 0.75 * pow(q, 0.8), uA.z * mid);',
  '  float silk = 0.72 + 0.56 * mix(0.5, n2(vec2(s * 150.0, log(r + 0.05) * 2.2)), fine) * mix(1.0, 0.5 + n2(vec2(s * 47.0 + 9.0, log(r + 0.05) * 1.3)), fine);',
  '  float k = s * 24.0, l = abs(fract(k) - 0.5), lw = clamp(px * 24.0, 0.002, 0.5), line = (1.0 - smoothstep(lw * 0.8, lw * 2.2, 0.5 - l)) * (1.0 - smoothstep(0.06, 0.24, lw));',
  '  float I = 0.26 * pow(max(r / uView, 0.02), -0.55) * smoothstep(0.03, 0.12, r);',
  '  vec3 col = speed(mix(430.0, W.x, uA.z)) * min(I, 0.9) * dens * silk + vec3(0.55, 0.72, 1.0) * line * uA.y * min(I * 0.8, 0.16);',
  '  col = col / (1.0 + 0.55 * max(col.r, max(col.g, col.b)));',
  '  col += vec3(0.35, 0.62, 1.0) * uS * smoothstep(rs * 0.985, rs, r) * 0.35;',
  '  gl_FragColor = vec4(col * uA.x * uA.w, 1.0);',
  '  #include <logdepthbuf_fragment>',
  '}'].join('\n');

var HELIO_SHEET_VS = [
  'attribute vec4 aL; attribute float aS; uniform mat3 uB; uniform float uRm, uLag; varying vec3 vN, vW; varying float vR;', HELIO_LOG_V,
  'vec3 at(float lon, float lat) { return uB * vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat)); }',
  'void main() {',
  '  float r = 0.02 + uRm * pow(aS, 1.35), lo = aL.x - r * uLag; vec3 u = at(lo, aL.y);',
  '  vec3 eLon = uB * vec3(-sin(lo), cos(lo), 0.0), eLat = uB * vec3(-sin(aL.y) * cos(lo), -sin(aL.y) * sin(lo), cos(aL.y));',
  '  vec3 ts = eLon * cos(aL.y) * aL.z + eLat * aL.w, tr = u - eLon * cos(aL.y) * r * uLag;',
  '  vN = normalize(cross(ts, tr)); vW = u * r; vR = r;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(vW, 1.0);', '#include <logdepthbuf_vertex>', '}'].join('\n');
var HELIO_SHEET_FS = [
  'precision highp float; uniform vec3 uCam; uniform float uA, uRm, uView; varying vec3 vN, vW; varying float vR;', HELIO_LOG_F,
  'void main() {',
  '  vec3 v = normalize(uCam - vW), n = normalize(vN); float c = abs(dot(n, v)), rim = pow(max(1.0 - c, 0.0), 3.0);',
  '  float a = (0.022 + 0.42 * rim) * (1.0 - smoothstep(0.55 * uRm, uRm, vR)) * smoothstep(0.03, 0.25, vR) * smoothstep(0.02, 0.30, length(uCam - vW) / uView);',
  '  gl_FragColor = vec4(mix(vec3(0.86, 0.34, 0.30), vec3(1.0, 0.70, 0.62), rim) * a * uA, 1.0);',
  '  #include <logdepthbuf_fragment>', '}'].join('\n');

var HELIO_SHELL_VS = 'varying vec3 vN, vW; attribute float aT; varying float vT;\n' + HELIO_LOG_V + 'void main() { vN = normal; vT = aT; vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}';
var HELIO_SHELL_FS = [
  'precision highp float; uniform vec3 uCam, uCol; uniform float uA, uFill, uFade0, uFade1; varying vec3 vN, vW; varying float vT;', HELIO_LOG_F,
  'void main() {',
  '  vec3 v = normalize(uCam - vW), n = normalize(vN); float c = abs(dot(n, v)), rim = pow(max(1.0 - c, 0.0), 3.2);',
  '  float a = (uFill + 0.85 * rim) * (1.0 - smoothstep(uFade0, uFade1, vT));',
  '  gl_FragColor = vec4(uCol * a * uA, 1.0);',
  '  #include <logdepthbuf_fragment>', '}'].join('\n');

var HELIO_FLOW_VS = 'attribute vec3 aF; attribute vec3 aC; varying vec3 vF, vC;\n' + HELIO_LOG_V + 'void main() { vF = aF; vC = aC; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}';
var HELIO_FLOW_FS = [
  'precision highp float; uniform float uA, uT; varying vec3 vF, vC;', HELIO_LOG_F,      // vF: time along the line (years), its period, fade
  'void main() {',
  '  float x = fract(vF.x / vF.y - uT), p = exp(-x * 3.6) * smoothstep(0.0, 0.03, x) + 0.0;',
  '  gl_FragColor = vec4(vC * (0.10 + 0.95 * p) * vF.z * uA, 1.0);',
  '  #include <logdepthbuf_fragment>', '}'].join('\n');

var HELIO_DOT_VS = 'attribute vec3 aC; uniform float uSz; varying vec3 vC;\n' + HELIO_LOG_V + 'void main() { vC = aC; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSz;\n#include <logdepthbuf_vertex>\n}';
var HELIO_DOT_FS = 'precision highp float; uniform float uA; varying vec3 vC;\n' + HELIO_LOG_F + 'void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; gl_FragColor = vec4(vC * (1.0 - d * d) * uA, 1.0);\n#include <logdepthbuf_fragment>\n}';

function HelioView(R) { this.R = R; this.g = null; this.on = false; }
HelioView.prototype._mat = function (o) {
  return new THREE.ShaderMaterial({ uniforms: o.u, vertexShader: o.v, fragmentShader: o.f, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, extensions: { derivatives: true, fragDepth: true } });
};
HelioView.prototype._build = function (f) {
  var g = this.g = new THREE.Group(), self = this, add = function (o, order) { o.frustumCulled = false; o.renderOrder = order; g.add(o); return o; };
  // The wind in the plane of the planets
  var P = new THREE.BufferGeometry(), S = 170; P.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-S, -S, 0, S, -S, 0, S, S, 0, -S, S, 0]), 3)); P.setIndex([0, 1, 2, 0, 2, 3]);
  this.DU = { tW: { value: null }, uG: { value: new THREE.Vector4() }, uPh: { value: new THREE.Vector3() }, uC: { value: new THREE.Vector3().fromArray(f.shock.c) }, uR: { value: f.shock.R }, uA: { value: new THREE.Vector4(0, 1, 1, 1) }, uView: { value: 5 }, uS: { value: 0 } };
  this.disc = add(new THREE.Mesh(P, this._mat({ u: this.DU, v: 'varying vec2 vP;\n' + HELIO_LOG_V + 'void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n#include <logdepthbuf_vertex>\n}', f: HELIO_DISC_FS })), -6);
  // Grains carried by the wind
  this.dotU = { uA: { value: 0 }, uSz: { value: 2 } }; var D = new THREE.BufferGeometry();
  D.setAttribute('position', new THREE.BufferAttribute(f.dots.pos, 3)); D.setAttribute('aC', new THREE.BufferAttribute(f.dots.col, 3)); this.dots = add(new THREE.Points(D, this._mat({ u: this.dotU, v: HELIO_DOT_VS, f: HELIO_DOT_FS })), -4);
  // The current sheet
  this.SU = { uB: { value: new THREE.Matrix3() }, uRm: { value: 8 }, uLag: { value: 1 }, uCam: { value: new THREE.Vector3() }, uA: { value: 0 }, uView: { value: 5 } };
  this.sheetMat = this._mat({ u: this.SU, v: HELIO_SHEET_VS, f: HELIO_SHEET_FS }); this.sheet = null;
  // The edges
  var shell = function (pos, nor, t, idx, col, fill, f0, f1) {
    var G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(pos, 3)); G.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); G.setAttribute('aT', new THREE.BufferAttribute(t, 1)); G.setIndex(idx);
    var U = { uCam: self.SU.uCam, uCol: { value: new THREE.Color(col[0], col[1], col[2]) }, uA: { value: 0 }, uFill: { value: fill }, uFade0: { value: f0 }, uFade1: { value: f1 } };
    var m = add(new THREE.Mesh(G, self._mat({ u: U, v: HELIO_SHELL_VS, f: HELIO_SHELL_FS })), -5); m.U = U; return m;
  };
  this.shock = shell(f.shock.pos, f.shock.nor, f.shock.t, f.shock.idx, [0.36, 0.62, 1.0], 0.022, 1e6, 2e6);
  this.pause = shell(f.pause.pos, f.pause.nor, f.pause.t, f.pause.idx, [0.80, 0.42, 0.56], 0.028, 340, 900);
  // Streamlines, inside and outside
  var L = new THREE.BufferGeometry(); L.setAttribute('position', new THREE.BufferAttribute(f.flow.pos, 3)); L.setAttribute('aF', new THREE.BufferAttribute(f.flow.f, 3)); L.setAttribute('aC', new THREE.BufferAttribute(f.flow.col, 3));
  this.FU = { uA: { value: 0 }, uT: { value: 0 } }; this.flow = add(new THREE.LineSegments(L, this._mat({ u: this.FU, v: HELIO_FLOW_VS, f: HELIO_FLOW_FS })), -4);
  this.R.scene.add(g);
};
HelioView.prototype._paths = function (list) {
  var self = this; this.paths = list.map(function (p) { var G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p.path), 3));
    var l = new THREE.Line(G, new THREE.LineBasicMaterial({ color: new THREE.Color(p.color).convertSRGBToLinear(), transparent: true, opacity: 0, depthWrite: false })); l.frustumCulled = false; l.renderOrder = -3; self.g.add(l); return l; });
};
HelioView.prototype._table = function (G) {
  if (this.tex) this.tex.dispose(); var t = this.tex = new THREE.DataTexture(G.data, G.nt, G.nr, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; this.tid = G.id; this.DU.tW.value = t; this.DU.uG.value.set(G.nt, G.nr, G.per, G.rmax);
};
HelioView.prototype._curves = function (S) {
  if (this.sheet) { this.g.remove(this.sheet); this.sheet.geometry.dispose(); this.sheet = null; } this.sid = S.id; if (!S.n) return;
  var G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(S.n * 3), 3)); G.setAttribute('aL', new THREE.BufferAttribute(S.aL, 4)); G.setAttribute('aS', new THREE.BufferAttribute(S.aS, 1)); G.setIndex(new THREE.BufferAttribute(S.idx, 1));
  this.sheet = new THREE.Mesh(G, this.sheetMat); this.sheet.frustumCulled = false; this.sheet.renderOrder = -5; this.g.add(this.sheet);
};
HelioView.prototype.update = function (f) {
  if (!f || (!(f.wind > 0.002) && !(f.edge > 0.002))) { this.on = false; if (this.g) this.g.visible = false; return; }
  if (!this.g) this._build(f); this.on = this.g.visible = true;
  var cam = this.R.camera.position, d = f.view; this.SU.uCam.value.copy(cam);
  if (f.table && f.table.id !== this.tid) this._table(f.table);
  if (f.curves && f.curves.id !== this.sid) this._curves(f.curves);
  if (f.probes && !this.paths) this._paths(f.probes);
  this.disc.visible = !!this.tex && f.wind > 0.002 && f.near > 0.002;
  if (this.disc.visible) { this.DU.uPh.value.set(f.phase - f.table.p0, f.earthLon, 0); this.DU.uA.value.set(f.wind, f.lines, f.structure, f.near); this.DU.uView.value = d; this.DU.uS.value = f.edge; }
  this.dots.visible = f.wind > 0.002 && f.near > 0.002; if (this.dots.visible) { this.dotU.uA.value = f.wind * f.near * f.dots.a; this.dotU.uSz.value = f.dots.size * this.R.DPR; this.dots.geometry.attributes.position.needsUpdate = this.dots.geometry.attributes.aC.needsUpdate = true; }
  if (this.sheet) { this.sheet.visible = f.sheet > 0.002; var B = f.frame; this.SU.uB.value.set(B.x[0], B.y[0], B.z[0], B.x[1], B.y[1], B.z[1], B.x[2], B.y[2], B.z[2]); this.SU.uA.value = f.sheet * f.near; this.SU.uRm.value = f.sheetR; this.SU.uLag.value = f.lag; this.SU.uView.value = d; }
  var e = f.edge; this.shock.visible = this.pause.visible = this.flow.visible = e > 0.002; this.shock.U.uA.value = this.pause.U.uA.value = e; this.FU.uA.value = e * f.flowA; this.FU.uT.value = f.flowT;
  if (this.paths) this.paths.forEach(function (l, i) { l.visible = e > 0.002; l.geometry.setDrawRange(0, f.probes[i].n); l.material.opacity = 0.75 * e * f.probes[i].a; });
};
