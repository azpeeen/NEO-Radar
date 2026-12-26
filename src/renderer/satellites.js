/* NEO Radar: satellites around the Earth (renderer side). Classic <script>,
   loaded BEFORE renderer3d.js, served at /js/satellites.js. ZERO physics: SGP4
   runs in public/js/satworker.js and the page, which hand over positions.

     cloud   every active satellite as a point. Position and velocity of one
             instant arrive from the worker; the vertex shader carries them on
             (velocity + gravity, metres of error in 10 s), dims the ones in the
             Earth's shadow and drops the ones behind the globe
     path    one turn of the satellite in focus
     body    the satellite in focus itself, in a second pass in metres from the
             camera. The station is NASA's own model, its solar arrays turned by
             the angles the page computes; the others get a generic shape      */

'use strict';

var SAT_AU_KM = 149597870.7;
var SAT_KINDS = [
  { key: 'station', name: 'Space stations', col: '#ffffff' },
  { key: 'starlink', name: 'Starlink', col: '#6fb0ff' },
  { key: 'net', name: 'Other internet', col: '#7fe3ff' },
  { key: 'nav', name: 'Navigation', col: '#ffd45e' },
  { key: 'geo', name: 'Geostationary', col: '#ff9a62' },
  { key: 'eye', name: 'Earth watching', col: '#79f7a8' },
  { key: 'sci', name: 'Science', col: '#e2a0ff' },
  { key: 'other', name: 'Other', col: '#aeb8cc' },
];

var SAT_HIDE = [                                             // is point p (km) behind the globe?
  'bool behind(vec3 p) { vec3 d = p - uCam; float L = length(d); d /= L; float b = dot(uCam, d), q = b * b - dot(uCam, uCam) + 40576896.0;',
  '  return b < 0.0 && q > 0.0 && -b - sqrt(q) < L; }',
].join('\n');
var SAT_VS = [
  'attribute vec3 aV; attribute float aK;',
  'uniform float uDt, uDpr, uShow, uLit; uniform vec3 uCam, uSun; uniform float uOn[8]; uniform vec3 uCol[8];',
  'varying vec4 vC;',
  SAT_HIDE,
  'void main() {',
  '  float r2 = dot(position, position); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vC = vec4(0.0);',
  '  int k = int(aK + 0.5); float on = 0.0; vec3 c = vec3(1.0);',
  '  for (int i = 0; i < 8; i++) if (i == k) { on = uOn[i]; c = uCol[i]; }',
  '  if (r2 < 1.0 || on < 0.5) return;',
  '  vec3 p = position + aV * uDt - position * (199300.2 * uDt * uDt / (r2 * sqrt(r2)));',
  '  if (behind(p)) return;',
  '  vec4 q = projectionMatrix * modelViewMatrix * vec4(p, 1.0); if (q.w <= 0.0) return;',
  '  float s = dot(p, uSun), lit = s > 0.0 ? 1.0 : smoothstep(6330.0, 6440.0, length(p - uSun * s)), L = length(p - uCam);',
  '  float big = k == 0 ? 1.8 : (k >= 3 ? 1.25 : 1.0);',
  '  gl_PointSize = uDpr * clamp((1.05 + 2.6 * exp(-L / 2600.0) + 0.45 * exp(-L / 15000.0)) * big, 1.0, 7.0);',
  '  vC = vec4(mix(c * 0.42, mix(c, vec3(1.0), 0.18), lit), uShow * mix(0.38, 0.88, lit) * (k == 1 ? 0.62 : 1.0) * mix(1.0, 0.55, smoothstep(6000.0, 26000.0, L)) * (k == 0 ? 2.0 : 1.0));',
  '  gl_Position = vec4(q.xy, 0.0, q.w);',
  '}',
].join('\n');
var SAT_FS = [
  'precision highp float; varying vec4 vC;',
  'void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = 1.0 - smoothstep(0.55, 1.0, d); if (a <= 0.0) discard; gl_FragColor = vec4(vC.rgb, vC.a * a); }',
].join('\n');
var SAT_PATH_VS = [
  'uniform vec3 uCam; varying float vA;',
  SAT_HIDE,
  'void main() { vA = behind(position) ? 0.10 : 1.0; vec4 q = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = vec4(q.xy, q.w > 0.0 ? 0.0 : 2.0, q.w); }',
].join('\n');
var SAT_PATH_FS = 'precision highp float; uniform vec3 uTint; uniform float uK; varying float vA; void main() { gl_FragColor = vec4(uTint, uK * vA); }';

class SatView {
  constructor(host) {
    this.host = host; var self = this;
    this.group = new THREE.Group(); this.group.visible = false; host.scene.add(this.group);
    var V3 = function () { return new THREE.Vector3(); };
    this.U = { uDt: { value: 0 }, uDpr: { value: 1 }, uShow: { value: 0 }, uLit: { value: 1 }, uCam: { value: V3() }, uSun: { value: V3() }, uOn: { value: [1, 1, 1, 1, 1, 1, 1, 1] },
      uCol: { value: SAT_KINDS.map(function (k) { var c = new THREE.Color(k.col); return new THREE.Vector3(c.r, c.g, c.b); }) } };
    this.mat = new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: SAT_VS, fragmentShader: SAT_FS, transparent: true, depthTest: false, depthWrite: false });
    this.pts = null; this.t0 = 0;
    this.pathU = { uCam: this.U.uCam, uTint: { value: new THREE.Vector3(0.45, 0.82, 1.0) }, uK: { value: 0 } };
    this.path = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ uniforms: this.pathU, vertexShader: SAT_PATH_VS, fragmentShader: SAT_PATH_FS, transparent: true, depthTest: false, depthWrite: false }));
    this.path.frustumCulled = false; this.path.renderOrder = 4; this.path.visible = false; this.group.add(this.path);
    // The satellite in focus: its own scene, metres, camera at the origin
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.5, 4e5); this.root = new THREE.Group(); this.scene.add(this.root);
    this.sun = new THREE.DirectionalLight(0xfff6ea, 2.6); this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.sun.castShadow = true; var S = this.sun.shadow; S.mapSize.set(2048, 2048); S.camera.left = S.camera.bottom = -62; S.camera.right = S.camera.top = 62; S.camera.near = 10; S.camera.far = 400; S.bias = -0.0009; S.normalBias = 0.05;
    this.shine = new THREE.HemisphereLight(0xcfe2ff, 0x06080c, 0); this.scene.add(this.shine); this.scene.add(new THREE.AmbientLight(0x8fa4c8, 0.035));
    this.models = {}; this.body = null; this.on = false; this._v = V3(); this._q = new THREE.Quaternion(); this._m = new THREE.Matrix4(); this._z = V3().set(0, 0, 1);
  }

  /** kinds: one index into SAT_KINDS per satellite */
  setCatalog(kinds) {
    if (this.pts) { this.group.remove(this.pts); this.pts.geometry.dispose(); }
    var n = kinds.length, g = new THREE.BufferGeometry(), dyn = function (s) { var a = new THREE.BufferAttribute(new Float32Array(n * s), s); a.setUsage(THREE.DynamicDrawUsage); return a; };
    g.setAttribute('position', dyn(3)); g.setAttribute('aV', dyn(3)); g.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(kinds), 1));
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 5; this.group.add(this.pts); this.t0 = 0;
  }
  /** Positions (km) and velocities (km/s) at t (ms), TEME axes */
  setState(t, P, V) {
    if (!this.pts) return; var a = this.pts.geometry.attributes;
    if (P.length !== a.position.array.length) return;
    a.position.array = P; a.aV.array = V; a.position.needsUpdate = a.aV.needsUpdate = true; this.t0 = t;
  }
  setPath(pts) {
    this.path.visible = !!pts; if (!pts) return;
    this.path.geometry.dispose(); this.path.geometry = new THREE.BufferGeometry(); this.path.geometry.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  }

  /* ── Bodies ── */
  _panelTex() {
    if (this._pt) return this._pt;
    var c = document.createElement('canvas'); c.width = 256; c.height = 256; var g = c.getContext('2d'); g.fillStyle = '#10162e'; g.fillRect(0, 0, 256, 256);
    for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#141d3f' : '#172349'; g.fillRect(x * 32 + 1, y * 32 + 1, 30, 30); g.strokeStyle = 'rgba(150,165,205,.35)'; g.lineWidth = 0.7; for (var k = 6; k < 30; k += 8) { g.beginPath(); g.moveTo(x * 32 + 1, y * 32 + k); g.lineTo(x * 32 + 31, y * 32 + k); g.stroke(); } }
    g.strokeStyle = '#8a90a0'; g.lineWidth = 1.4; for (var i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32, 256); g.moveTo(0, i * 32); g.lineTo(256, i * 32); g.stroke(); }
    var t = this._pt = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; return t;
  }
  // Generic satellites. Body axes: x along the flight, y to starboard, z to the Earth. Wings turn about y
  _generic(kind) {
    var self = this, G = new THREE.Group(), wings = [], col = function (h) { return new THREE.Color(h).convertSRGBToLinear(); };
    var M = { foil: new THREE.MeshStandardMaterial({ color: col('#c79a4b'), roughness: 0.38, metalness: 0.35 }), grey: new THREE.MeshStandardMaterial({ color: col('#b9bec8'), roughness: 0.55 }), white: new THREE.MeshStandardMaterial({ color: col('#eceef2'), roughness: 0.6 }), dark: new THREE.MeshStandardMaterial({ color: col('#23262e'), roughness: 0.7 }) };
    var add = function (geo, mat, x, y, z, p) { var m = new THREE.Mesh(geo, mat); m.position.set(x || 0, y || 0, z || 0); m.castShadow = m.receiveShadow = true; (p || G).add(m); return m; };
    var box = function (a, b, c, mat, x, y, z, p) { return add(new THREE.BoxGeometry(a, b, c), mat, x, y, z, p); }, cyl = function (r, h, mat, x, y, z, p, r2) { return add(new THREE.CylinderGeometry(r2 == null ? r : r2, r, h, 40), mat, x, y, z, p); };
    var wing = function (y0, len, wid, reps) {                  // hinge at y0, cells on the +z face at rest
      var w = new THREE.Group(), s = Math.sign(y0), t = self._panelTex().clone(); t.needsUpdate = true; t.repeat.set(wid / 1.6, len / 1.6); G.add(w); wings.push(w);
      var p = box(wid, len, 0.05, [M.grey, M.grey, M.grey, M.grey, new THREE.MeshStandardMaterial({ map: t, roughness: 0.32, metalness: 0.1 }), M.grey], 0, y0 + s * (len / 2 + 0.6), 0, w); p.name = 'cells';
      box(0.08, 0.7, 0.08, M.grey, 0, y0 + s * 0.3, 0, w); return w;
    };
    var dish = function (r, x, y, z, rx, ry) { var m = add(new THREE.SphereGeometry(r * 1.6, 40, 16, 0, 6.2832, 0, 0.68), M.white, x, y, z); m.material = M.white.clone(); m.material.side = THREE.DoubleSide; m.rotation.set(rx, ry, 0); m.scale.y = 0.6; return m; };
    if (kind === 'starlink') { box(4.1, 2.7, 0.22, M.grey); for (var a = 0; a < 4; a++) box(0.82, 0.82, 0.03, M.white, -1.45 + a * 0.97, 0.75, 0.125); box(3.7, 0.9, 0.05, M.dark, 0, -0.6, 0.13); wing(1.4, 11.6, 4.0); wing(-1.4, 11.6, 4.0); }
    else if (kind === 'net') { box(1.3, 1.0, 1.0, M.foil); box(0.9, 0.7, 0.06, M.white, 0, 0, 0.53); wing(0.55, 3.2, 1.2); wing(-0.55, 3.2, 1.2); }
    else if (kind === 'nav') { box(2.5, 1.9, 2.0, M.foil); for (var q = 0; q < 12; q++) cyl(0.16, 0.7, M.white, (q % 4 - 1.5) * 0.52, (Math.floor(q / 4) - 1) * 0.5, 1.35).rotation.x = Math.PI / 2; wing(1.0, 6.6, 2.0); wing(-1.0, 6.6, 2.0); }
    else if (kind === 'geo') { box(2.4, 2.2, 4.2, M.foil); box(2.2, 2.0, 0.1, M.white, 0, 0, 2.15); dish(1.25, 2.3, 0, 0.7, 0, 0, 0).rotation.z = 0.2; dish(1.25, -2.3, 0, 0.7, 0, 0, 0).rotation.z = -0.2; cyl(0.35, 0.6, M.dark, 0, 0, -2.4).rotation.x = Math.PI / 2; wing(1.2, 13.5, 2.6); wing(-1.2, 13.5, 2.6); }
    else if (kind === 'cube') { box(0.34, 0.1, 0.1, M.grey); box(0.33, 0.09, 0.004, M.dark, 0, 0, 0.052); var c1 = wing(0.055, 0.33, 0.33), c2 = wing(-0.055, 0.33, 0.33); [c1, c2].forEach(function (w) { w.children.forEach(function (m) { if (m.name === 'cells') { m.position.y = Math.sign(m.position.y) * 0.24; m.scale.z = 0.08; } else m.visible = false; }); }); }
    else if (kind === 'hst') {
      var body = new THREE.Group(); G.add(body); body.rotation.z = -Math.PI / 2;                            // tube along the flight; it really points at whatever it observes
      cyl(1.55, 7.6, M.white, 0, 2.4, 0, body); cyl(2.13, 5.0, M.white, 0, -3.8, 0, body); cyl(1.6, 0.06, M.dark, 0, 6.21, 0, body); var door = cyl(1.55, 0.06, M.white, 1.5, 7.3, 0, body); door.rotation.z = 1.9;
      for (var h = 0; h < 5; h++) cyl(1.57, 0.05, M.grey, 0, -0.9 + h * 1.55, 0, body); wing(1.7, 7.1, 2.6); wing(-1.7, 7.1, 2.6);
    } else if (kind === 'css') {
      var core = function (len, r1, r2) { var g = new THREE.Group(); cyl(r1, len * 0.52, M.white, 0, -len * 0.24, 0, g); cyl(r1, len * 0.10, M.grey, 0, len * 0.07, 0, g, r2); cyl(r2, len * 0.36, M.white, 0, len * 0.30, 0, g); return g; };
      add(new THREE.SphereGeometry(1.45, 32, 24), M.grey, 0, 0, 0);
      var tianhe = core(15.2, 2.1, 1.4); tianhe.rotation.z = Math.PI / 2; tianhe.scale.y = -1; tianhe.position.x = -8.9; G.add(tianhe);
      [1, -1].forEach(function (s) { var lab = core(16.4, 2.1, 1.4); lab.scale.y = -s; lab.position.y = s * 9.3; G.add(lab); });
      cyl(1.35, 8.5, M.white, 5.8, 0, 0).rotation.z = Math.PI / 2; cyl(1.4, 9.6, M.grey, -21.3, 0, 0).rotation.z = Math.PI / 2;
      var big = wing(17.4, 27, 4.6), big2 = wing(-17.4, 27, 4.6); big.userData.t = big2.userData.t = 1;
    } else { box(2.2, 1.5, 1.6, M.foil); cyl(0.5, 0.9, M.dark, 0.3, 0, 1.1).rotation.x = Math.PI / 2; dish(0.5, -0.7, 0, 1.0, Math.PI / 2, 0); wing(0.8, 4.4, 1.7); wing(-0.8, 4.4, 1.7); }
    G.userData = { wings: wings, size: { starlink: 14, net: 4.5, nav: 9, geo: 17, cube: 0.6, hst: 9, css: 46, eye: 6, sci: 6, other: 6, station: 8 }[kind] || 6 };
    return G;
  }
  // NASA's station: hang the wings on their truss joints
  _station() {
    var self = this, slot = this.models.iss = { g: null }, L = this.host._gltfLoader; if (!L) { slot.g = this._generic('css'); return; }
    slot.wait = true;
    L.load('/assets/models/iss.glb', function (f) {
      var g = f.scene, by = {}; g.traverse(function (o) { by[o.name] = o; if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (o.material.map) o.material.map.anisotropy = 8; } });
      g.updateMatrixWorld(true); var J = { alpha: [], beta: [] };
      ['PORT', 'STBD'].forEach(function (s, i) {
        var a = by[s + '_ALPHA_ROT']; J.alpha.push(a);
        (i ? ['1A', '3A', '1B', '3B'] : ['2A', '4A', '2B', '4B']).forEach(function (w) { var b = by[s + '_BETA_ROT_' + w]; if (a && b) { a.attach(b); J.beta.push({ o: b, port: !i, q0: b.quaternion.clone() }); } });
      });
      // Model axes: x forward, y to the Earth, z to port → body axes x, y starboard, z to the Earth
      var w = new THREE.Group(); g.rotation.x = Math.PI / 2; w.add(g); w.userData = { joints: J, size: 56 }; slot.g = w; slot.wait = false; self.host.renderer.shadowMap.enabled = true;
    }, undefined, function () { slot.g = self._generic('css'); slot.wait = false; });
  }

  /** s: frame.sats from the page, or null. eg: the Earth's group (already placed) */
  update(s, eg, dt) {
    var H = this.host, U = this.U, G = this.group;
    U.uShow.value += ((s && s.show ? 1 : 0) - U.uShow.value) * (1 - Math.exp(-dt * 4)); 
    G.visible = !!s && U.uShow.value > 0.01; this.on = false;
    if (!s) return;
    G.position.copy(eg.position); G.scale.setScalar(1 / SAT_AU_KM); G.quaternion.copy(eg.quaternion).multiply(this._q.setFromAxisAngle(this._z, s.spin));
    var inv = this._q.copy(G.quaternion).invert();
    U.uCam.value.copy(H._camPos).sub(eg.position).multiplyScalar(SAT_AU_KM).applyQuaternion(inv); U.uSun.value.set(s.sun[0], s.sun[1], s.sun[2]).normalize().applyQuaternion(inv);
    // Next to the satellite its own path would be a line across the lens
    var gap = s.focus ? Math.hypot(s.focus.off[0], s.focus.off[1], s.focus.off[2]) / 1000 : 1e5, pk = Math.max(0, Math.min(1, (gap - 150) / 1500)); this.pathU.uK.value = 0.75 * U.uShow.value * pk;
    U.uDpr.value = H.DPR; U.uDt.value = (s.t - this.t0) / 1000; for (var i = 0; i < 8; i++) U.uOn.value[i] = s.on[i] ? 1 : 0;
    if (this.pts) this.pts.visible = this.t0 > 0 && Math.abs(U.uDt.value) < 240;
    // The body in focus
    var f = s.focus; if (!f) { if (this.body) { this.root.remove(this.body); this.body = null; this.bodyKey = null; } return; }
    if (this.bodyKey !== f.kind) { if (this.body) this.root.remove(this.body); this.body = null; this.bodyKey = f.kind; if (f.kind === 'iss' && !this.models.iss) this._station(); else if (!this.models[f.kind]) this.models[f.kind] = { g: this._generic(f.kind) }; }
    var M = this.models[f.kind]; if (!M || !M.g) return;
    if (this.body !== M.g) { this.body = M.g; this.root.add(this.body); }
    var far = Math.hypot(f.off[0], f.off[1], f.off[2]), size = this.body.userData.size; if (far > 3e5) return;
    this.on = true; this.size = size;
    var c = this.cam; c.aspect = H.W / H.H; c.near = Math.max(0.05, far * 0.02); c.far = far + size * 6 + 200; c.updateProjectionMatrix(); c.quaternion.copy(H.camera.quaternion); c.position.set(0, 0, 0); c.updateMatrixWorld(true);
    this.root.position.set(-f.off[0], -f.off[1], -f.off[2]);
    var X = f.axes.x, Y = f.axes.y, Z = f.axes.z; this._m.set(X[0], Y[0], Z[0], 0, X[1], Y[1], Z[1], 0, X[2], Y[2], Z[2], 0, 0, 0, 0, 1); this.root.quaternion.setFromRotationMatrix(this._m);
    this.sun.target.position.copy(this.root.position); this.sun.position.copy(this.root.position).addScaledVector(this._v.set(f.sun[0], f.sun[1], f.sun[2]), 180); this.sun.intensity = 2.15 * f.lit; this.sun.color.setRGB(1, 0.62 + 0.35 * f.lit, 0.40 + 0.52 * f.lit);
    this.sun.castShadow = f.lit > 0.02 && H.renderer.shadowMap.enabled; var k = size > 40 ? 62 : size * 1.6, sc = this.sun.shadow.camera; if (sc.right !== k) { sc.left = sc.bottom = -k; sc.right = sc.top = k; sc.updateProjectionMatrix(); }
    this.shine.position.set(Z[0], Z[1], Z[2]); this.shine.intensity = f.shine;
    var J = this.body.userData.joints;
    if (J) {
      for (i = 0; i < 2; i++) if (J.alpha[i]) J.alpha[i].rotation.z = f.alpha;
      J.beta.forEach(function (b) { b.o.quaternion.setFromAxisAngle(SatView.X, f.beta + (b.port ? Math.PI : 0)).multiply(b.q0); });
    } else this.body.userData.wings.forEach(function (w) { w.rotation.y = f.wing; });
  }
  render(renderer) {
    if (!this.on) return;
    renderer.clearDepth(); renderer.render(this.scene, this.cam);
  }
}
SatView.X = typeof THREE !== 'undefined' ? new THREE.Vector3(1, 0, 0) : null;

if (typeof window !== 'undefined') { window.SatView = SatView; window.SAT_KINDS = SAT_KINDS; }
