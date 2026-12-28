/* NEO Radar: the probes leaving the Solar System, in 3D (renderer side). Classic
   <script>, loaded BEFORE renderer3d.js, served at /js/probes.js. ZERO physics:
   where each one is, where its antenna points and how it turns come from the page
   (frame.helio.craft, see public/js/heliopage.js).

   One pass of its own, in metres, with the camera at the origin. From far away a
   probe is much smaller than a pixel, so it is brought closer along the line of
   sight until it is as wide as the page asks (a marker, not its size). Up close
   that stops mattering and it stands where it is, at its real size.            */
'use strict';

var PROBE_FILES = { voyager: '/assets/models/probes/voyager.glb', pioneer10: '/assets/models/probes/pioneer10.glb', newhorizons: '/assets/models/probes/newhorizons.glb' };

class ProbeView {
  constructor(host) {
    this.host = host; this.on = false; this.models = {}; this.items = {}; this.scene = null;
  }
  _build() {
    var s = this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.2, 4000);
    this.sun = new THREE.DirectionalLight(0xfff4e6, 2.3); s.add(this.sun, this.sun.target); this.sun.castShadow = true;
    var S = this.sun.shadow; S.mapSize.set(2048, 2048); S.camera.left = S.camera.bottom = -9; S.camera.right = S.camera.top = 9; S.camera.near = 1; S.camera.far = 60; S.bias = -0.0006; S.normalBias = 0.02;
    this.fill = new THREE.DirectionalLight(0xa9c4ff, 0.42); s.add(this.fill, this.fill.target); this.amb = new THREE.AmbientLight(0x8fa6d6, 0.22); s.add(this.amb);
    this._m = new THREE.Matrix4(); this._x = new THREE.Vector3(); this._y = new THREE.Vector3(); this._z = new THREE.Vector3(); this._q = new THREE.Quaternion();
    // Something for the gold foil to reflect: a dark sky with a few soft lights
    var c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 128; c.height = 64; g.fillStyle = '#0a0f1c'; g.fillRect(0, 0, 128, 64);
    [[26, 20, 15, '#fff1da'], [84, 34, 22, '#4a6ab0'], [112, 12, 10, '#b9ccff'], [56, 52, 12, '#6d4a62']].forEach(function (b) { var r = g.createRadialGradient(b[0], b[1], 0, b[0], b[1], b[2]); r.addColorStop(0, b[3]); r.addColorStop(1, 'rgba(10,15,28,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 64); });
    var t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.encoding = THREE.sRGBEncoding; var P = new THREE.PMREMGenerator(this.host.renderer); this.env = P.fromEquirectangular(t).texture; t.dispose(); P.dispose();
  }
  _load(key) {
    var self = this, M = this.models[key] = { g: null }, L = this.host._gltfLoader; if (!L) return;
    L.load(PROBE_FILES[key], function (f) {
      f.scene.traverse(function (o) {
        if (!o.isMesh) return; o.castShadow = o.receiveShadow = true; (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) { m.envMap = self.env; m.envMapIntensity = m.metalness > 0.5 ? 1.5 : 0.35; if (m.map) m.map.anisotropy = 8; if (/foil_gold/.test(m.name)) { m.metalness = 0.85; m.roughness = 0.34; } });
      }); M.g = f.scene;
    }, undefined, function () { M.fail = true; });
  }
  /** list: [{ id, model, off: camera to probe in metres, px: smallest width, up: antenna, ref, roll, r, near }], sun: direction per probe */
  update(list, dt) {
    this.on = false; if (!list || !list.length) return; if (!this.scene) this._build();
    var H = this.host, self = this, any = false, near = 1e9, far = 1, star = null, seen = {};
    list.forEach(function (p) {
      var M = self.models[p.model]; if (!M) { self._load(p.model); return; } if (!M.g) return;
      var it = self.items[p.id]; if (!it) { it = self.items[p.id] = { g: new THREE.Group() }; it.g.add(M.used ? M.g.clone() : M.g); M.used = true; self.scene.add(it.g); }
      var D = Math.hypot(p.off[0], p.off[1], p.off[2]), show = p.r / Math.max(1e-6, p.px * 0.5 * H._wpp1), V = Math.min(D, show); if (D < p.r * 0.2 || (!(p.px > 0.5) && D > show)) return; it.g.scale.setScalar(p.near ? Math.max(0.01, p.scale) : 1);
      seen[p.id] = 1; any = true; p.drawn = p.r / V / H._wpp1 * 2; it.g.position.set(p.off[0] / D * V, p.off[1] / D * V, p.off[2] / D * V);
      var Z = self._z.fromArray(p.up), X = self._x.fromArray(p.ref).cross(Z).normalize(), Y = self._y.copy(Z).cross(X); self._m.makeBasis(X, Y, Z); it.g.quaternion.setFromRotationMatrix(self._m).multiply(self._q.setFromAxisAngle(ProbeView.Z, p.roll));
      near = Math.min(near, V - p.r * 2.4); far = Math.max(far, V + p.r * 3); if (p.near) star = p; else if (!star) star = p;
    });
    for (var k in this.items) this.items[k].g.visible = !!seen[k];
    if (!any) return; this.on = true;
    var c = this.cam; c.aspect = H.W / H.H; c.near = Math.max(0.15, near); c.far = far; c.zoom = 1; c.updateProjectionMatrix(); c.quaternion.copy(H.camera.quaternion); c.position.set(0, 0, 0); c.updateMatrixWorld(true);
    var it = this.items[star.id].g, u = star.sun; this.sun.target.position.copy(it.position); this.sun.position.copy(it.position).addScaledVector(this._z.set(u[0], u[1], u[2]), 30);
    if (star.near && !H.renderer.shadowMap.enabled) { H.renderer.shadowMap.enabled = true; this.scene.traverse(function (o) { if (o.material) [].concat(o.material).forEach(function (m) { m.needsUpdate = true; }); }); }
    this.sun.castShadow = !!star.near; this.amb.intensity = star.near ? 0.30 : 1.0; this.fill.intensity = star.near ? 0.62 : 1.5;
    this.fill.position.set(0.3, 0.5, 1).applyQuaternion(c.quaternion).multiplyScalar(20).add(it.position); this.fill.target.position.copy(it.position);
  }
  render(renderer) { if (!this.on) return; renderer.clearDepth(); renderer.render(this.scene, this.cam); }
}
ProbeView.Z = typeof THREE !== 'undefined' ? new THREE.Vector3(0, 0, 1) : null;
if (typeof window !== 'undefined') window.ProbeView = ProbeView;
