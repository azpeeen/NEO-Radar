/* ─────────────────────────────────────────────────────────────────────────────
   The night sky behind everything (classic script, uses the global THREE).

   Stars: 61,320 from Hipparcos (ESA), to V = 8.5. A star has no size: what is
   drawn is the spot a lens makes of it, the same for all, and only its light
   changes. A faint one lights one or two pixels. A bright one floods the middle
   of its spot, which turns white, and the wings around it show: it looks bigger,
   and that is where its color is seen.

   Milky Way: the 1.7 billion stars Gaia measured, too faint to draw one by one
   (NASA SVS, Deep Star Maps 2020). Both files: scripts/sky/build.py
   ───────────────────────────────────────────────────────────────────────────── */
'use strict';

// Light of a V = 0 star at the middle of its spot (1 = white)
var SKY_GAIN = 12.6;

var SKY_STAR_VS = [
  'attribute float aF; attribute vec3 aC;',
  'uniform float uSig, uK, uMax; varying vec3 vC; varying float vF, vR;',
  'void main() {',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position * 500.0, 1.0);',
  '  vC = aC; vF = aF * uK;',
  // Out to where the core and the wings stop being visible
  '  float core = uSig * sqrt(2.0 * log(max(vF / 0.0006, 1.01))), wing = uSig * 3.4 * sqrt(max(pow(max(vF * 0.014 / 0.0007, 1.0), 0.6667) - 1.0, 0.0));',
  '  vR = min(ceil(max(core, wing)) + 1.0, uMax); gl_PointSize = 2.0 * vR;',
  '}',
].join('\n');

var SKY_STAR_FS = [
  'precision highp float; uniform float uSig; varying vec3 vC; varying float vF, vR;',
  'void main() {',
  '  vec2 p = (gl_PointCoord - 0.5) * 2.0 * vR; float r2 = dot(p, p) / (uSig * uSig), e = 1.0 - smoothstep(0.75, 1.0, length(p) / vR);',
  '  float w = 1.0 + r2 / 11.56;',
  '  vec3 c = vC * vF * (exp(-0.5 * r2) + 0.014 / (w * sqrt(w))) * e;',
  '  gl_FragColor = linearToOutputTexel(vec4(1.0 - exp(-c), 1.0));',
  '}',
].join('\n');

var SKY_BAND_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * 900.0, 1.0); }';
var SKY_BAND_FS = [
  'precision highp float; uniform sampler2D tMap; uniform float uK; varying vec2 vUv;',
  'void main() {',
  '  vec3 q = texture2D(tMap, vUv).rgb;',                       // the file holds sqrt(light / 0.6)
  '  vec4 c = linearToOutputTexel(vec4(q * q * 0.6 * uK, 1.0));',
  // Half a level of grain, or the dark slopes would show steps
  '  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;',
  '  gl_FragColor = vec4(max(c.rgb + n / 255.0 * step(0.001, c.r), 0.0), 1.0);',
  '}',
].join('\n');

/** Color of a star from its B-V: Ballesteros (2012) for the temperature, then a
 *  black body. Linear light, with the same brightness for every color. */
function skyColor(bv) {
  var T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)), t = Math.max(18, Math.min(400, T / 100)), r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  var c = [r, g, b].map(function (v) { return Math.pow(Math.max(0, Math.min(255, v)) / 255, 2.2); });
  var L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map(function (v) { return Math.min(4, v / L); });
}

// Galactic axes in the equatorial frame (IAU, J2000), turned to the ecliptic
function skyGalactic() {
  var e = 23.4392911 * Math.PI / 180, c = Math.cos(e), s = Math.sin(e);
  return [[-0.0548755604, -0.8734370902, -0.4838350155], [0.4941094279, -0.4448296300, 0.7469822445], [-0.8676661490, -0.1980763734, 0.4559837762]]
    .map(function (v) { return new THREE.Vector3(v[0], c * v[1] + s * v[2], -s * v[1] + c * v[2]); });
}

class SkyView {
  constructor(host) {
    this.host = host; var self = this;
    this.scene = new THREE.Scene();
    this.lite = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1 && Math.min(host.W, host.H) < 700;
    this.k = 1;

    // The band: a sphere in galactic coordinates, map centre toward Sagittarius
    var nx = 128, ny = 64, P = [], T = [], I = [], x, y;
    for (y = 0; y <= ny; y++) for (x = 0; x <= nx; x++) {
      var l = (0.5 - x / nx) * 2 * Math.PI, b = (0.5 - y / ny) * Math.PI;
      P.push(Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)); T.push(x / nx, 1 - y / ny);
      if (x < nx && y < ny) { var i = y * (nx + 1) + x; I.push(i, i + 1, i + nx + 1, i + 1, i + nx + 2, i + nx + 1); }
    }
    var G = new THREE.BufferGeometry(); G.setIndex(I);
    G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); G.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2));
    var dark = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat); dark.needsUpdate = true;
    this.BU = { tMap: { value: dark }, uK: { value: 0 } };
    this.band = new THREE.Mesh(G, new THREE.ShaderMaterial({ uniforms: this.BU, vertexShader: SKY_BAND_VS, fragmentShader: SKY_BAND_FS, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
    var A = skyGalactic(); this.band.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(A[0], A[1], A[2]));
    this.band.frustumCulled = false; this.band.renderOrder = -2; this.scene.add(this.band);
    host._texLoader.load('/assets/sky/' + (this.lite ? 'milkyway-2k' : 'milkyway') + '.webp', function (t) { t.wrapS = THREE.RepeatWrapping; self.BU.tMap.value = t; self.lit = 0; });

    this.SU = { uSig: { value: 0.6 }, uK: { value: SKY_GAIN }, uMax: { value: 40 } };
    var S = new THREE.BufferGeometry();
    S.setAttribute('position', new THREE.BufferAttribute(new Int16Array(3), 3, true)); S.setAttribute('aF', new THREE.BufferAttribute(new Float32Array(1), 1)); S.setAttribute('aC', new THREE.BufferAttribute(new Float32Array(3), 3));
    this.stars = new THREE.Points(S, new THREE.ShaderMaterial({ uniforms: this.SU, vertexShader: SKY_STAR_VS, fragmentShader: SKY_STAR_FS,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor, transparent: true, depthTest: false, depthWrite: false }));
    this.stars.frustumCulled = false; this.scene.add(this.stars);
    fetch('/assets/sky/stars.bin').then(function (r) { if (!r.ok) throw 0; return r.arrayBuffer(); }).then(function (b) { self._fill(b); }).catch(function () { /* the band stays */ });
    this.resize();
  }

  // 8 bytes per star, brightest first (scripts/sky/build.py)
  _fill(buf) {
    var n = Math.floor(buf.byteLength / 8), v = new DataView(buf), P = new Int16Array(n * 3), F = new Float32Array(n), C = new Float32Array(n * 3), memo = {};
    for (var i = 0, o = 0; i < n; i++, o += 8) {
      for (var k = 0; k < 3; k++) P[i * 3 + k] = v.getInt16(o + k * 2, true);
      F[i] = Math.pow(10, -0.4 * (v.getUint8(o + 6) / 24 - 2));
      var q = v.getUint8(o + 7), c = memo[q] || (memo[q] = skyColor(q / 85 - 0.5)); C[i * 3] = c[0]; C[i * 3 + 1] = c[1]; C[i * 3 + 2] = c[2];
    }
    var G = new THREE.BufferGeometry(), old = this.stars.geometry;
    G.setAttribute('position', new THREE.BufferAttribute(P, 3, true)); G.setAttribute('aF', new THREE.BufferAttribute(F, 1)); G.setAttribute('aC', new THREE.BufferAttribute(C, 3));
    if (this.lite) G.setDrawRange(0, Math.min(n, 30000));
    this.stars.geometry = G; old.dispose(); this.count = n;
  }

  resize() {
    // The spot is as sharp as the screen allows, and never thinner than a pixel can show
    var d = this.host.DPR; this.SU.uSig.value = 0.56 * Math.max(1, d * 0.62); this.SU.uMax.value = 30 * d;
  }

  /** dim: 1 = open space, lower next to something that would blind the camera */
  update(dt, dim, zoom) {
    this.k += (dim - this.k) * (1 - Math.exp(-dt * 3));
    this.lit = this.lit == null ? null : Math.min(1, this.lit + dt * 1.5);         // the band fades in when its picture arrives
    this.SU.uK.value = SKY_GAIN * this.k;
    this.BU.uK.value = 0.20 * (this.lit || 0) * this.k / Math.pow(Math.max(1, zoom || 1), 0.4);
  }
}

if (typeof window !== 'undefined') window.SkyView = SkyView;
