/* NEO Radar: the Sun, its corona, the glare of the lens and the light shafts
   (renderer side). Classic <script>, loaded BEFORE renderer3d.js, served at
   /js/sun.js. ZERO physics: rotation, sunspots, limb darkening exponents and
   the corona's profile come from src/physics/sun.js through the page
   (frame.sun).

     photosphere  ray-traced sphere, everything computed per pixel: granules of
                  ~1,100 km, sunspots with umbra and penumbra, faculae near the
                  limb, limb darkening per colour channel. No image file.
     corona       plane-of-sky quad: streamers, chromosphere, prominences. Shown
                  far brighter than it is (a millionth of the disc), or nobody
                  could see it next to the photosphere.
     glare        what a lens does with a very bright point. Fades when a body
                  covers the Sun and when the camera is close (filter on).
     shafts       god rays. A lens and dust effect, not something empty space
                  does. The silhouettes are the scene's own: quarter-size mask,
                  blurred away from the Sun, only while something covers it.   */

'use strict';

var SUN_R_AU = 4.6504e-3;
var SUN_GRAIN = 632;                 // granules per radian: 695,700 km / 1,100 km

var SUN_NOISE = [
  'vec3 h33(vec3 p) {',
  '  p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33);',
  '  return fract((p.xxy + p.yxx) * p.zyx);',
  '}',
  'float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }',
  // The eight corners at once: same numbers as h13 on each, a third less to compile
  'vec4 h4(vec4 X, vec4 Y, float Z) { vec4 d = X * (Z + 31.32) + Y * (Y + 31.32) + Z * (X + 31.32); return fract((X + Y + 2.0 * d) * (Z + d)); }',
  'float vn(vec3 p) {',
  '  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  vec4 X = fract((i.x + vec4(0.0, 1.0, 0.0, 1.0)) * 0.1031), Y = fract((i.y + vec4(0.0, 0.0, 1.0, 1.0)) * 0.1031); vec2 Z = fract((i.z + vec2(0.0, 1.0)) * 0.1031);',
  '  vec4 h = mix(h4(X, Y, Z.x), h4(X, Y, Z.y), f.z); vec2 k = mix(h.xy, h.zw, f.y); return mix(k.x, k.y, f.x);',
  '}',
  'float fbm(vec3 p) { return 0.5 * vn(p) + 0.27 * vn(p * 2.03 + 7.1) + 0.15 * vn(p * 4.1 + 3.7) + 0.08 * vn(p * 8.3 + 1.9); }',
].join('\n');

var SUN_VS = [
  'uniform vec3 uCam; varying vec3 vP;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  vP = position;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '  #include <logdepthbuf_vertex>',
  '}',
].join('\n');

var SUN_FS = [
  'precision highp float;',
  'uniform vec3 uCam;',                 // camera, solar radii, scene axes
  'uniform mat3 uBody;',                // scene axes -> Carrington frame
  'uniform float uPx;',                 // size of a pixel at distance 1
  'uniform float uT;',                  // s, granulation clock
  'uniform float uFar;',                // 1 = a dazzling point, 0 = seen through a filter
  'uniform vec3 uAlpha;',               // limb darkening exponent per channel
  'uniform sampler2D tSpots;',          // r: 1 - s/2 (s = 1 at the rim of the penumbra), g: plage
  'varying vec3 vP;',
  '#include <common>',
  '#include <logdepthbuf_pars_fragment>',
  SUN_NOISE,
  // Cells of the convection: distance to the edge between the two nearest centres
  'vec2 cells(vec3 p, float t) {',
  '#ifdef SUN_LITE',                    // phones: the 8 cells around the point instead of 27
  '  vec3 i = floor(p - 0.5), f = p - i; float a = 8.0, b = 8.0, id = 0.0;',
  '  for (int z = 0; z <= 1; z++) for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {',
  '#else',
  '  vec3 i = floor(p), f = fract(p); float a = 8.0, b = 8.0, id = 0.0;',
  '  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {',
  '#endif',
  '    vec3 g = vec3(float(x), float(y), float(z)), h = h33(i + g);',
  '    vec3 o = g + 0.5 + 0.42 * sin(6.2831 * h + t * (0.6 + 0.8 * h.yzx)) - f; float d = dot(o, o);',
  '    if (d < a) { b = a; a = d; id = h.x; } else if (d < b) b = d;',
  '  }',
  '  return vec2(sqrt(b) - sqrt(a), id);',
  '}',
  'vec2 spotAt(vec3 q) {',
  '  float lat = asin(clamp(q.z, -1.0, 1.0)), lon = atan(q.y, q.x);',
  '  float v = lat / 1.5707963 + 0.5; if (v < 0.0 || v > 1.0) return vec2(0.0);',
  '  return texture2D(tSpots, vec2(lon / 6.2831853, v)).ra;',
  '}',
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  '  vec3 dir = normalize(vP - uCam); float b = dot(uCam, dir);',
  '  vec3 c = uCam - b * dir; float d = length(c), pd = uPx * abs(b);',
  '  if (d > 1.0 + pd * 0.5) discard;',
  '  float mu = sqrt(max(1e-4, 1.0 - d * d));',
  '  vec3 q = uBody * (c - dir * mu);',
  '  float px = uPx * max(1e-4, abs(b) - mu) / max(mu, 0.12);',      // pixel footprint on the surface
  '  float f = 1.0;',
  // Granulation: bright cells of rising gas, dark lanes where it sinks
  '  float gr = 1.0 - smoothstep(0.16, 0.75, px * ' + SUN_GRAIN.toFixed(1) + ');',
  '  vec2 sp = spotAt(q);',
  '  float s = sp.x > 0.004 ? 2.0 * (1.0 - sp.x) : 2.0;',
  '  float spot = 1.0 - smoothstep(0.92, 1.12, s);',
  '  if (gr > 0.0) {',
  '    vec3 w = q * ' + SUN_GRAIN.toFixed(1) + '; vec3 w1 = w * 1.7, w2 = w * 5.3;',
  '    w += 0.62 * (vec3(vn(w1), vn(w1 + 17.0), vn(w1 + 41.0)) - 0.5) + 0.10 * (vec3(vn(w2), vn(w2 + 9.0), vn(w2 + 27.0)) - 0.5);',
  '    vec2 k = cells(w, uT * 0.35);',
  '    float up = smoothstep(0.015, 0.50, k.x), g = up * (0.78 + 0.34 * k.y) + 0.22 * (vn(w * 2.3 + 5.0) - 0.5) * up + 0.08 * (vn(w * 7.0) - 0.5);',
  '    f *= mix(1.0, 0.70 + 0.42 * g, gr * (1.0 - spot));',
  '  }',
  // Averaged over many granules a faint mottle survives at every scale
  '  float L = -log2(max(px * 3.2, 1e-7)), l0 = floor(L), fr = fract(L);',
  '  float m = mix(vn(q * exp2(l0) + 3.0), vn(q * exp2(l0 + 1.0) + 3.0), fr) - 0.5 + 0.6 * (mix(vn(q * exp2(l0 - 1.0) + 9.0), vn(q * exp2(l0) + 9.0), fr) - 0.5);',
  '  float sg = fbm(q * 34.0) - 0.5;',                                 // supergranules, ~30,000 km
  '  f *= 1.0 + (0.105 * m * (1.0 - 0.6 * gr) + 0.05 * sg) * (1.0 - spot);',
  // Sunspots
  '  if (s < 1.5) {',
  '    float e = 0.0016; vec3 tx = normalize(cross(vec3(0.0, 0.0, 1.0), q)), ty = cross(q, tx);',
  '    vec2 gd = vec2(spotAt(normalize(q + tx * e)).x - spotAt(normalize(q - tx * e)).x, spotAt(normalize(q + ty * e)).x - spotAt(normalize(q - ty * e)).x);',
  '    vec3 rd = normalize(tx * gd.x + ty * gd.y + 1e-6);',            // toward the umbra
  // Filaments: noise smeared along the radius (line integral convolution)
  '    float fd = 1.0 - smoothstep(0.5, 2.2, px * 1500.0), fil = 0.0;',
  '    for (int i = -4; i <= 4; i++) fil += vn((q + rd * float(i) * 0.00042) * 1500.0);',
  '    fil = mix(0.5, clamp(0.5 + (fil / 9.0 - 0.5) * 2.6, 0.0, 1.0), fd);',
  '    float ss = s + 0.20 * (fil - 0.5) + 0.14 * (vn(q * 170.0) - 0.5);',
  '    float um = 1.0 - smoothstep(0.36, 0.50, ss), pe = 1.0 - smoothstep(0.94, 1.06, ss);',
  '    float pen = 0.72 + 0.50 * (fil - 0.5) + 0.08 * smoothstep(0.75, 1.0, ss);',
  '    float umb = 0.075 + 0.07 * vn(q * 900.0) * fd + 0.05 * smoothstep(0.1, 0.4, ss);',
  '    f = mix(f, mix(pen, umb, um), pe);',
  '  }',
  // Faculae: magnetic walls that only show their hot sides toward the limb
  '  float net = smoothstep(0.52, 0.80, fbm(q * 62.0)), pl = sp.y * smoothstep(0.38, 0.72, fbm(q * 120.0 + 4.0));',
  '  f += (0.11 * net * 0.35 + 0.34 * pl) * pow(max(1.0 - mu, 0.0), 1.4) * smoothstep(0.02, 0.2, mu) * (1.0 - spot);',
  // 5772 K, each channel darkening toward the limb at its own rate: the edge goes amber
  // The filter dims the disc and warms it, as the white-light filters on
  // telescopes do; 1.45 is the contrast of the film, not of the Sun
  '  vec3 I = vec3(0.95, 0.485, 0.115) * pow(vec3(max(mu, 0.035)), uAlpha * 1.45);',
  '  I *= pow(vec3(max(f, 0.02)), vec3(1.25, 1.62, 2.20));',            // cooler gas is redder
  '  vec3 col = mix(I, vec3(1.0, 0.965, 0.90) * (0.75 + 0.6 * pow(mu, 0.5)), uFar);',
  '  float a = 1.0 - smoothstep(1.0 - pd, 1.0 + pd * 0.5, d);',
  '  col = mix(vec3(0.22, 0.07, 0.018) * (1.0 - uFar) + uFar, col, a);',
  '  gl_FragColor = linearToOutputTexel(vec4(col, 1.0));',
  '}',
].join('\n');

var SUN_QUAD_VS = [
  'uniform vec3 uRight, uUp; uniform float uSize; varying vec3 vP;',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  'void main() {',
  '  vP = (uRight * position.x + uUp * position.y) * uSize;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);',
  '  #include <logdepthbuf_vertex>',
  '}',
].join('\n');

var SUN_CORONA_FS = [
  'precision highp float;',
  'uniform vec3 uCam; uniform mat3 uBody; uniform float uPx, uT, uAct, uGain, uSize;',
  'varying vec3 vP;',
  '#include <common>',
  '#include <logdepthbuf_pars_fragment>',
  SUN_NOISE,
  'void main() {',
  '  #include <logdepthbuf_fragment>',
  '  vec3 dir = normalize(vP - uCam); float b = dot(uCam, dir); if (b > 0.0) discard;',
  '  vec3 c = uCam - b * dir; float d = length(c); if (d < 0.985) discard;',
  '  float pd = uPx * abs(b), h = max(d - 1.0, 0.0);',
  '  vec3 n = uBody * normalize(vP); float lat = n.z;',                 // plane of the sky: every streamer runs straight out
  // K corona (Baumbach), compressed so eight decades fit on a screen
  '  float r = max(d, 1.0), K = 3.670 * pow(r, -18.0) + 1.939 * pow(r, -7.8) + 0.0551 * pow(r, -2.5);',
  '  float glow = pow(K / 5.665, 0.56);',
  // Streamers follow the magnetic equator at minimum, any latitude at maximum
  '  float wob = 0.22 * (vn(n * 2.2 + 11.0) - 0.5) * 2.0;',
  '  float off = (lat - wob) / 0.36, belt = mix(0.22 + 1.75 * exp(-off * off), 0.55 + 1.15 * vn(n * 2.6 + 5.0), uAct);',
  '  float ray = fbm(n * 5.0 + vec3(0.0, 0.0, uT * 0.004)), fine = vn(n * 26.0) * 0.55 + vn(n * 61.0 + 3.0) * 0.30 + vn(n * 140.0 + 8.0) * 0.15;',
  '  float st = smoothstep(0.34, 0.66, ray), open = smoothstep(0.05, 1.3, h);',
  '  float str = belt * mix(0.55 + 0.9 * st, 0.10 + 1.75 * st * st, open) * (0.50 + 1.0 * smoothstep(0.22, 0.80, fine));',
  '  str = mix(1.0, str, smoothstep(0.0, 0.5, h) * 0.9 + 0.1);',
  '  vec3 col = mix(vec3(1.0, 0.80, 0.58), vec3(0.93, 0.95, 1.0), smoothstep(0.0, 0.9, h)) * glow * str;',
  // Chromosphere: 2,000 km of red hydrogen, a jagged fringe of spicules
  '  float hc = 0.0030 * (0.7 + 0.8 * vn(n * 420.0 + uT * 0.05)); float ch = exp(-h / max(hc, pd * 0.5)) * min(1.0, 0.0045 / max(pd, 1e-6));',
  '  col += vec3(1.0, 0.20, 0.16) * ch * 0.75;',
  // Prominences: cool gas held up by the field over the active belts
  '  if (h < 0.24) {',
  '    float sit = smoothstep(0.60 - 0.10 * uAct, 0.78, fbm(n * 4.3 + 21.0)) * (1.0 - smoothstep(0.62, 0.9, abs(lat)));',
  '    vec3 w = n * 26.0; w += 1.6 * (fbm(n * 15.0 + vec3(0.0, uT * 0.01, h * 24.0)) - 0.5);',
  '    float fl = smoothstep(0.46, 0.70, fbm(w + vec3(h * 30.0, 0.0, uT * 0.02)));',
  '    col += vec3(1.0, 0.27, 0.17) * sit * fl * exp(-h / 0.052) * smoothstep(0.0, 0.004, h) * 1.25;',
  '  }',
  '  col *= uGain * (1.0 - smoothstep(0.62, 0.98, length(vP) / uSize));',
  '  gl_FragColor = linearToOutputTexel(vec4(1.0 - exp(-col), 1.0));',
  '}',
].join('\n');

// Lens glare, in screen space: core, long halo, soft diffraction star
var SUN_FLAT_VS = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
var SUN_GLARE_VS = 'uniform vec4 uRect; varying vec2 vQ; void main() { vQ = position.xy; gl_Position = vec4(uRect.xy + position.xy * uRect.zw, 0.0, 1.0); }';
var SUN_GLARE_FS = [
  'precision highp float;',
  'uniform float uR, uHalf, uVis, uGain; varying vec2 vQ;',          // disc radius and quad half size, css px
  'void main() {',
  '  vec2 p = vQ * uHalf; float r = length(p), e = max(r - uR * 0.92, 0.0);',
  '  float g = 0.90 * exp(-e * e / (2.0 * pow(uR * 0.55 + 3.0, 2.0))) + 0.34 / (1.0 + pow(e / (uR * 1.1 + 7.0), 2.0)) + 0.085 / (1.0 + e / (uR * 3.0 + 26.0));',
  '  float a = atan(p.y, p.x), st = 0.0;',
  '  for (int i = 0; i < 3; i++) { float t = 0.42 + float(i) * 1.0471976, u = abs(p.x * cos(t) + p.y * sin(t)), v = abs(-p.x * sin(t) + p.y * cos(t));',
  '    st += exp(-u / (uR * 3.2 + 30.0)) * exp(-pow(v / (1.0 + u * 0.018), 2.0)); }',
  '  g += 0.20 * st;',
  '  g *= pow(max(0.0, 1.0 - dot(vQ, vQ)), 1.5) * uVis * uGain;',
  '  vec3 c = mix(vec3(1.0, 0.76, 0.45), vec3(1.0, 0.97, 0.92), clamp(g * 1.3, 0.0, 1.0));',
  '  gl_FragColor = vec4(c * g, 1.0);',
  '}',
].join('\n');

/* ── Light shafts ────────────────────────────────────────────────────────── */
// 64 samples toward the Sun in two passes of 8 (Mitchell, GPU Gems 3, ch. 13,
// with the samples spaced geometrically so near and far shafts stay sharp)
var SHAFT_FS = [
  'precision highp float;',
  'uniform sampler2D tMap; uniform vec2 uSun, uAsp; uniform vec2 uSig; uniform float uStep, uDec, uFirst, uT;',
  'varying vec2 vUv;',
  'float src(vec2 uv) {',
  '  float v = texture2D(tMap, clamp(uv, 0.002, 0.998)).r;',
  '  if (uFirst < 0.5) return v * v;',
  '  vec2 q = (uv - uSun) * uAsp; float d = length(q), a = atan(q.y, q.x), n = 0.0;',
  '  n += sin(a * 3.0 + 1.3 + uT * 0.21) * 0.68 + sin(a * 5.0 + 4.1 - uT * 0.16) * 0.57 + sin(a * 8.0 + 0.4 + uT * 0.27) * 0.48 + sin(a * 13.0 + 2.2 - uT * 0.12) * 0.41;',
  '  n += sin(a * 19.0 + 5.3 + uT * 0.23) * 0.36 + sin(a * 29.0 + 3.3 - uT * 0.30) * 0.31 + sin(a * 41.0 + 0.9 + uT * 0.18) * 0.27;',
  '  return v * (exp(-d / uSig.x) + 0.30 * exp(-d / uSig.y)) * clamp(0.64 + 0.30 * n, 0.05, 1.9);',
  '}',
  'void main() {',
  '  float s = 0.0, w = 1.0, t = 0.0, k = 1.0;',
  '  for (int i = 0; i < 8; i++) { s += w * src(uSun + (vUv - uSun) * k); t += w; w *= uDec; k *= uStep; }',
  '  gl_FragColor = vec4(vec3(sqrt(clamp(s / t, 0.0, 1.0))), 1.0);',
  '}',
].join('\n');
var SHAFT_OUT_FS = [
  'precision highp float;',
  'uniform sampler2D tMap, tMask; uniform vec2 uSun, uAsp, uSig, uTexel; uniform float uGain; varying vec2 vUv;',
  'void main() {',
  '  float a = texture2D(tMap, vUv).r; a *= a * 2.9;',
  '  float d = length((vUv - uSun) * uAsp);',
  '  a *= 0.25 + 0.75 * exp(-d / (uSig.x * 5.0)); a = a * a / (a + 0.12) * 1.45;',
  // Sunlight bent through the air at the edge of the body in the way
  '  float m = 0.0, k = 0.0;',
  '  for (int i = 0; i < 8; i++) { float t = float(i) * 0.7853982; vec2 o = vec2(cos(t), sin(t)) * uTexel; m += texture2D(tMask, vUv + o * 0.9).r; k += texture2D(tMask, vUv + o * 3.2).r; }',
  '  m *= 0.125; k *= 0.125;',
  '  float rim = smoothstep(0.03, 0.42, m - k) * m * (0.05 + 1.1 * exp(-d / (uSig.x * 1.3)));',
  '  vec3 c = vec3(1.0, 0.77, 0.50) * a + vec3(1.0, 0.74, 0.42) * rim * 0.55;',
  '  c = (1.0 - exp(-1.35 * c)) * uGain;',
  '  gl_FragColor = vec4(c, 1.0);',
  '}',
].join('\n');

class SunView {
  constructor(host) {
    this.host = host;
    var V3 = function (x, y, z) { return new THREE.Vector3(x || 0, y || 0, z || 0); };
    var blank = new THREE.DataTexture(new Uint8Array([0, 0]), 1, 1, THREE.LuminanceAlphaFormat); blank.needsUpdate = true;
    this.U = { uCam: { value: V3(0, 0, 100) }, uBody: { value: new THREE.Matrix3() }, uPx: { value: 1e-3 }, uT: { value: 0 }, uFar: { value: 1 },
      uAlpha: { value: V3(0.43, 0.51, 0.62) }, tSpots: { value: blank }, uAct: { value: 0.5 }, uGain: { value: 0.4 }, uSize: { value: 7 },
      uRight: { value: V3(1, 0, 0) }, uUp: { value: V3(0, 1, 0) } };
    var lite = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1 && Math.min(host.W, host.H) < 700;
    // The ball only has to cover the disc: the edge itself is computed per pixel
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1.004, 96, 64), new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: SUN_VS, fragmentShader: SUN_FS, defines: lite ? { SUN_LITE: 1 } : {} }));
    var add = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor, transparent: true, depthWrite: false };
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial(Object.assign({ uniforms: this.U, vertexShader: SUN_QUAD_VS, fragmentShader: SUN_CORONA_FS, side: THREE.DoubleSide }, add)));
    this.ball.frustumCulled = this.corona.frustumCulled = false; this.corona.renderOrder = 2;
    host.scene.add(this.ball); host.scene.add(this.corona);

    var flat = new THREE.PlaneGeometry(2, 2), mk = function (u, vs, fs, o) {
      var m = new THREE.Mesh(flat, new THREE.ShaderMaterial(Object.assign({ uniforms: u, vertexShader: vs, fragmentShader: fs, depthTest: false, depthWrite: false }, o || {})));
      m.frustumCulled = false; var s = new THREE.Scene(); s.add(m); return { scene: s, u: u };
    };
    this.cam = new THREE.Camera();
    this.glare = mk({ uRect: { value: new THREE.Vector4() }, uR: { value: 6 }, uHalf: { value: 200 }, uVis: { value: 1 }, uGain: { value: 1 } }, SUN_GLARE_VS, SUN_GLARE_FS, add);
    var sig = { value: new THREE.Vector2(0.1, 0.3) }, sun = { value: new THREE.Vector2(0.5, 0.5) }, asp = { value: new THREE.Vector2(1, 1) }, t = this.U.uT;
    this.p1 = mk({ tMap: { value: null }, uSun: sun, uAsp: asp, uSig: sig, uStep: { value: 0.985 }, uDec: { value: 0.965 }, uFirst: { value: 1 }, uT: t }, SUN_FLAT_VS, SHAFT_FS);
    this.p2 = mk({ tMap: { value: null }, uSun: sun, uAsp: asp, uSig: sig, uStep: { value: Math.pow(0.985, 8) }, uDec: { value: Math.pow(0.965, 8) }, uFirst: { value: 0 }, uT: t }, SUN_FLAT_VS, SHAFT_FS);
    this.out = mk({ tMap: { value: null }, tMask: { value: null }, uSun: sun, uAsp: asp, uSig: sig, uTexel: { value: new THREE.Vector2() }, uGain: { value: 0 } }, SUN_FLAT_VS, SHAFT_OUT_FS, add);
    this.sig = sig.value; this.sunUv = sun.value; this.asp = asp.value;
    this.black = new THREE.MeshBasicMaterial({ color: 0 });
    this.mask = 0; this.level = 0; this.vis = 1; this.back = 0;
    this._v = V3(); this._w = V3(); this._key = null; this._clock = 0;
  }

  /** Paint the sunspots of this instant into the map the shader reads.
   *  spots: [{lat, lon, r, ecc, rot}] deg; plages: [{lat, lon, r, a}] */
  setSpots(spots, plages, big) {
    var w = big ? 4096 : 2048, h = w / 4, D = Math.PI / 180;
    if (!this._map || this._map.w !== w) {
      var d0 = new Uint8Array(w * h * 2), t = new THREE.DataTexture(d0, w, h, THREE.LuminanceAlphaFormat);
      t.wrapS = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
      if (this._map) this._map.tex.dispose();
      this._map = { w: w, h: h, d: d0, tex: t }; this.U.tSpots.value = t;
    }
    var M = this._map, d = M.d; d.fill(0);
    var stamp = function (o, reach, ch, f) {                                // v covers latitudes -45..45
      var cy = (o.lat / 90 + 0.5) * h, ry = reach / 90 * h, cl = Math.max(0.2, Math.cos(o.lat * D)), cx = o.lon / 360 * w, rx = reach / cl / 360 * w;
      for (var y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(h - 1, Math.ceil(cy + ry)); y++) for (var x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        var q = f((x + 0.5 - cx) * 360 / w * cl, (y + 0.5 - cy) * 90 / h); if (q <= 0) continue;
        var i = (y * w + ((x % w) + w) % w) * 2 + ch; if (q * 255 > d[i]) d[i] = Math.min(255, q * 255);
      }
    };
    spots.forEach(function (o) {
      var c = Math.cos(o.rot), s = Math.sin(o.rot);
      stamp(o, o.r * 2, 0, function (x, y) { var a = (x * c + y * s) / o.r, b = (-x * s + y * c) / (o.r * o.ecc); return 1 - Math.sqrt(a * a + b * b) / 2; });
    });
    plages.forEach(function (o) { stamp(o, o.r * 2.2, 1, function (x, y) { return o.a * Math.exp(-(x * x / 1.9 + y * y) / (o.r * o.r)); }); });
    M.tex.needsUpdate = true;
  }

  /* Share of the Sun's disc the camera can see, and the body most in the way */
  _occlusion() {
    var H = this.host, cam = H._camPos, D = cam.length(), sr = SUN_R_AU / D, u = this._v.copy(cam).multiplyScalar(-1 / D), vis = 1, best = null, w = this._w, dot = 5 * H._wpp1;
    var test = function (g, r, key) {
      if (!g || !g.visible || !(r > 0)) return;
      w.set(g.position.x - cam.x, g.position.y - cam.y, g.position.z - cam.z); var L = w.length(); if (L >= D || L <= 0) return;
      var R = L > r ? Math.asin(r / L) : 1.5; if (R < dot) return;       // a marker on the map, not a disc
      var sep = Math.acos(Math.max(-1, Math.min(1, w.dot(u) / L)));
      vis *= 1 - Math.max(0, Math.min(1, (R + sr - sep) / (2 * sr))) * Math.min(1, (R * R) / (sr * sr));
      // How much of the light around the Sun the body hides (what makes shafts)
      var s = 0.55 * R, c = Math.max(0, Math.min(1, (R + s - sep) / (2 * s)));
      if (key === 'moon' && H._moonView && H._moonView.near) return;          // on the Moon itself there is no air to draw them in
      if (R > 0.012 && c > 0 && (!best || c * R > best.c * best.R)) best = { c: c, R: R, key: key, sep: sep };
    };
    // Every body group is scaled to its radius in AU
    H.planets.forEach(function (p) { test(p.group, p.group.scale.x, p.def.key); });
    Object.keys(H._moons).forEach(function (id) { test(H._moons[id].group, H._moons[id].group.scale.x, id); });
    (H._dwarfs || []).forEach(function (m) { test(m.group, m.group.scale.x, 'dwarf'); });
    if (H._promoMesh) test(H._promoMesh, H._promoMesh.scale.x, 'rock');
    // Through Saturn's rings the Sun shines as far as they are thin
    var R = H._rings;
    if (R && R.ready && R.disc.visible) {
      var c = R.U.uCam.value, s = R.U.uSun.value;                          // Saturn radii, pole up
      if (c.z * s.z < 0) {
        var k = -c.z / s.z, x = c.x + s.x * k, y = c.y + s.y * k, km = Math.hypot(x, y) * RING_REQ_KM - 74400;
        if (k > 0 && km >= 0 && km < R.profile.length) { var q = R.profile[Math.floor(km)] / 255; vis *= Math.exp(-q * q * 5.5 / Math.max(0.02, Math.abs(s.z))); }
      }
    }
    this.best = best; return vis;
  }

  /** Per frame, before the scene is drawn. sun: frame.sun from the page */
  update(sun, dt) {
    var H = this.host, U = this.U, D = H._camPos.length(), minR = 5 * H._wpp1 * D, r = Math.max(SUN_R_AU, minR), px = SUN_R_AU / (H._wpp1 * D);
    this.r = r; this.ball.scale.setScalar(r); this.corona.scale.setScalar(r);
    U.uCam.value.copy(H._camPos).multiplyScalar(1 / r); U.uPx.value = H._wpp1 / H.DPR;
    var near = Math.max(0, Math.min(1, (px - 14) / 60)); near = near * near * (3 - 2 * near);
    U.uFar.value = 1 - near;
    this._clock = (this._clock + dt) % 36000; U.uT.value = this._clock;
    if (sun) {
      var x = sun.frame.x, y = sun.frame.y, z = sun.frame.z; U.uBody.value.set(x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]);
      U.uAlpha.value.set(sun.alpha[0], sun.alpha[1], sun.alpha[2]); U.uAct.value = sun.activity;
      // The map is only worth painting when the disc is more than a dot
      if (px > 12 && sun.key !== this._key) { this._key = sun.key; var p = sun.paint(); this.setSpots(p.spots, p.plages, H.renderer.capabilities.maxTextureSize >= 8192 && H.W * H.DPR > 900); }
    }
    var v = this._occlusion(), k = 1 - Math.exp(-dt * 9); this.vis += (v - this.vis) * k;
    var e = H.camera.matrixWorld.elements, dark = 1 - this.vis;
    U.uRight.value.set(e[0], e[1], e[2]); U.uUp.value.set(e[4], e[5], e[6]);
    U.uGain.value = (0.26 * near + 0.05) * (1 + 3.4 * dark);
    this.corona.visible = px > 3;
    // Backlit rings: the exposure opens once the disc itself is out of the way
    var back = this.best && this.best.key === 'saturn' ? dark * Math.min(1, this.best.R / 0.08) : 0; this.back += (back - this.back) * k * 0.5;

    var s = H._ws(0, 0, 0), g = this.glare.u, W = H.W, Hh = H.H;
    this.on = !!s; if (!s) { this.level *= 1 - k; return; }
    this.sunUv.set(s.x / W, 1 - s.y / Hh); this.asp.set(W / Hh, 1);
    var rp = r / (H._wpp1 * D), half = Math.min(1400, rp * 13 + 150);
    g.uR.value = rp; g.uHalf.value = half; g.uRect.value.set(s.x / W * 2 - 1, 1 - s.y / Hh * 2, half / W * 2, half / Hh * 2);
    g.uVis.value = Math.pow(Math.max(0, this.vis), 0.7); g.uGain.value = 1 - 0.93 * near;

    var b = this.best, out = Math.max(Math.abs(s.x / W - 0.5), Math.abs(s.y / Hh - 0.5)), want = 0;
    if (b && H.shafts !== false) {
      want = Math.max(0, Math.min(1, (b.c - 0.04) / 0.26)); want *= want * (3 - 2 * want); want *= Math.max(0, Math.min(1, (0.95 - out) / 0.3)) * Math.max(0, Math.min(1, (b.R - 0.012) / 0.03)) * (1 - near) * (H._satView && H._satView.on ? 0.55 : 1);
      var sg = Math.max(0.045, Math.min(0.20, 0.54 * Math.tan(Math.min(b.R, 1)) / (2 * Math.tan(FOV_DEG * Math.PI / 360))));
      var kk = this.level < 0.02 ? 1 : k; this.sig.x += (sg - this.sig.x) * kk; this.sig.y = this.sig.x * 3.2;
    }
    this.level += (want - this.level) * k * 0.6; if (this.level < 0.004) this.level = want > 0 ? this.level : 0;
  }

  _targets() {
    var H = this.host, w = Math.max(64, Math.min(640, Math.round(H.W * H.DPR / 4))), h = Math.max(64, Math.round(w * H.H / H.W));
    if (this.rt && this.rt[0].width === w && this.rt[0].height === h) return;
    if (this.rt) this.rt.forEach(function (t) { t.dispose(); });
    var ms = H.renderer.capabilities.isWebGL2 && THREE.WebGLMultisampleRenderTarget;    // smooth silhouettes at a quarter of the size
    this.rt = [0, 1, 2].map(function (i) { return new (i === 0 && ms ? THREE.WebGLMultisampleRenderTarget : THREE.WebGLRenderTarget)(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: i === 0, stencilBuffer: false }); });
    this.out.u.uTexel.value.set(1 / w, 1 / h);
  }

  /** After the scene: shafts, then the glare on top */
  render(renderer) {
    var H = this.host;
    if (this.on && this.level > 0) {
      this._targets();
      var cam = H.camera, mask0 = cam.layers.mask, bg = renderer.getClearColor(this._c || (this._c = new THREE.Color())).clone(), al = renderer.getClearAlpha(), R = H._rings, rt = this.rt;
      var mark = function (o) { if (o.isMesh && !(o.material && o.material.transparent) && !(R && o === R.disc)) o.layers.enable(5); };
      H.planets.forEach(function (p) { if (p.group.visible) p.group.traverse(mark); });
      Object.keys(H._moons).forEach(function (id) { if (H._moons[id].group.visible) H._moons[id].group.traverse(mark); });
      (H._dwarfs || []).forEach(function (m) { if (m.group.visible) m.group.traverse(mark); });
      if (H._promoMesh) H._promoMesh.traverse(mark);
      renderer.setRenderTarget(rt[0]); renderer.setClearColor(0xffffff, 1); renderer.clear(true, true, false);
      cam.layers.set(5); H.scene.overrideMaterial = this.black; renderer.render(H.scene, cam); H.scene.overrideMaterial = null;
      if (R && R.disc.visible && R.U.uMask) { R.disc.layers.enable(6); cam.layers.set(6); R.U.uMask.value = 1; renderer.render(H.scene, cam); R.U.uMask.value = 0; }
      cam.layers.mask = mask0;
      renderer.setClearColor(bg, al);
      this.p1.u.tMap.value = rt[0].texture; renderer.setRenderTarget(rt[1]); renderer.render(this.p1.scene, this.cam);
      this.p2.u.tMap.value = rt[1].texture; renderer.setRenderTarget(rt[2]); renderer.render(this.p2.scene, this.cam);
      renderer.setRenderTarget(null);
      this.out.u.tMap.value = rt[2].texture; this.out.u.tMask.value = rt[0].texture; this.out.u.uGain.value = this.level;
      renderer.render(this.out.scene, this.cam);
    }
    if (this.on && this.vis > 0.004) renderer.render(this.glare.scene, this.cam);
  }
}

if (typeof window !== 'undefined') window.SunView = SunView;
