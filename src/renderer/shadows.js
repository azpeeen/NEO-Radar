/* ─────────────────────────────────────────────────────────────────────────────
   Eclipses, drawn (classic script, uses the global THREE).

   Every pixel of a planet or of a moon looks back at the Sun and works out how
   much of it the bodies in between are hiding. The dark middle of a shadow and
   its soft edge come out of that, at the size they really have.
   ───────────────────────────────────────────────────────────────────────────── */
'use strict';

// Share of the sunlight hidden by a disc of angular radius rm, s away from the
// middle of a Sun of angular radius rs. Ten rings of the Sun with the same area,
// the ones at the rim dimmer (limb darkening, 0.6)
var ECLIPSE_GLSL = [
  'float cover(float s, float rs, float rm) {',
  '  if (s >= rs + rm) return 0.0;',
  '  float x = s / rs, a = rm / rs, k = 0.0;',
  '  for (int i = 0; i < 10; i++) {',
  '    float r2 = (float(i) + 0.5) * 0.1, r = sqrt(r2), c = (r2 + x * x - a * a) / max(2.0 * r * x, 1e-5);',
  '    k += (0.4 + 0.6 * sqrt(max(1.0 - r2, 0.0))) * acos(clamp(c, -1.0, 1.0));',
  '  }',
  '  return clamp(k * 0.039738, 0.0, 1.0);',               // 1 / (pi x the sum of the weights)
  '}',
].join('\n');

var SHADOW_N = 4;               // shadows at once on one body
// uShG: Jupiter's clouds are bright, and at full gain its belts burn to white

/** Adds the shadows to a lit material. S: its uniforms, shared by every material of the same body */
function shadowPatch(mat, S) {
  if (!mat || mat.userData.shaded || !mat.isMeshStandardMaterial) return; mat.userData.shaded = true;
  var own = Object.prototype.hasOwnProperty.call(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null, key = 'shadow|' + (own ? own.toString() : '');
  mat.onBeforeCompile = function (sh, r) {
    if (own) own.call(mat, sh, r); Object.assign(sh.uniforms, S);
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec4 uShB[' + SHADOW_N + '], uShS; uniform int uShN; uniform float uShG;\n' + ECLIPSE_GLSL + '\nvoid main() {').replace('#include <lights_fragment_end>', [
      '#include <lights_fragment_end>',
      'reflectedLight.directDiffuse *= uShG;',
      'if (uShN > 0) {',
      '  vec3 shP = -vViewPosition, shL = normalize(uShS.xyz - shP); float lit = 1.0;',
      '  for (int i = 0; i < ' + SHADOW_N + '; i++) {',
      '    if (i >= uShN) break; vec3 c = uShB[i].xyz - shP; float d = length(c);',
      '    if (d > uShB[i].w && dot(c, shL) > 0.0) lit *= 1.0 - cover(length(cross(c / d, shL)), uShS.w, uShB[i].w / d);',
      '  }',
      '  reflectedLight.directDiffuse *= lit; reflectedLight.directSpecular *= lit;',
      '}'].join('\n'));
  };
  mat.customProgramCacheKey = function () { return key; }; mat.needsUpdate = true;
}

class ShadowView {
  constructor(host) {
    this.host = host; var self = this; this._v = new THREE.Vector3(); this._l = new THREE.Vector3(); this.fam = {};
    var add = function (o, mat, key, parent) {
      var B = []; for (var i = 0; i < SHADOW_N; i++) B.push(new THREE.Vector4());
      o.sh = { uShB: { value: B }, uShS: { value: new THREE.Vector4(0, 0, 0, 1e-3) }, uShN: { value: 0 }, uShG: { value: key === 'jupiter' && parent ? 0.62 : 1 } }; shadowPatch(mat, o.sh);
      (self.fam[key] || (self.fam[key] = { planet: null, moons: [] }))[parent ? 'planet' : 'moons'] = parent ? o : self.fam[key].moons.concat([o]);
    };
    // The Earth and our Moon have shaders of their own (earth.js, moon.js)
    host.planets.forEach(function (p) { if (p.def.key !== 'earth') add(p, p.sphere.material, p.def.key, true); });
    host._dwarfs.forEach(function (d) { add(d, d.mesh.material, d.def.id, true); });
    Object.keys(host._moons).forEach(function (id) { var m = host._moons[id]; if (m.data.parent !== 'earth') add(m, m.mesh.material, m.data.parent, false); });
  }

  /** After the planets and the moons are in place */
  update() {
    for (var key in this.fam) {
      var F = this.fam[key], P = F.planet; if (!P || !F.moons.length) continue; var g = P.group, near = g.visible && g.position.distanceTo(this.host.camera.position) < 0.35;
      if (!near) { if (P.shOn) { P.sh.uShN.value = 0; F.moons.forEach(function (m) { m.sh.uShN.value = 0; }); P.shOn = false; } continue; }
      P.shOn = true; var R = REAL_RADIUS_AU[key] || P.def.r, all = [{ p: g.position, r: R, o: P }].concat(F.moons.map(function (m) { return { p: m.group.position, r: m.data.r, o: m }; }));
      for (var i = 0; i < all.length; i++) this._cast(all[i], all);
    }
  }
  _cast(T, all) {
    var U = T.o.sh, V = this.host.camera.matrixWorldInverse, L = this._l.copy(T.p).multiplyScalar(-1), D = L.length(), rs = REAL_RADIUS_AU.sun / D, got = [], v = this._v; L.multiplyScalar(1 / D);
    for (var i = 0; i < all.length; i++) {
      var C = all[i]; if (C === T) continue; v.copy(C.p).sub(T.p); var along = v.dot(L); if (along <= 0) continue; var miss = v.addScaledVector(L, -along).length();
      if (miss < T.r + C.r + along * rs) got.push([C, C.r]);
    }
    if (got.length > SHADOW_N) got.sort(function (a, b) { return b[1] - a[1]; }); U.uShN.value = Math.min(SHADOW_N, got.length);
    if (got.length) v.set(0, 0, 0).applyMatrix4(V), U.uShS.value.set(v.x, v.y, v.z, rs);
    for (i = 0; i < got.length && i < SHADOW_N; i++) { v.copy(got[i][0].p).applyMatrix4(V); U.uShB.value[i].set(v.x, v.y, v.z, got[i][0].r); }
    // Shape models arrive later, with materials of their own
    if (T.o.model && T.o.model !== T.o.shModel) { T.o.shModel = T.o.model; T.o.model.traverse(function (c) { if (c.isMesh) shadowPatch(c.material, U); }); }
    if (T.o.haze) { var k = 1; for (i = 0; i < got.length; i++) { v.copy(got[i][0].p).sub(T.p); var d = v.length(); k *= 1 - Math.min(1, Math.max(0, (rs + got[i][1] / d - v.multiplyScalar(1 / d).cross(L).length()) / (2 * rs))); } T.o.haze.material.uniforms.uLit.value = k; }
  }
}

if (typeof window !== 'undefined') { window.ShadowView = ShadowView; window.ECLIPSE_GLSL = ECLIPSE_GLSL; }
