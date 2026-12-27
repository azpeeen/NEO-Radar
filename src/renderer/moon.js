/* NEO Radar: the Moon up close (renderer side). Classic <script>, loaded BEFORE
   renderer3d.js, served at /js/moon.js. ZERO physics: the page hands over the
   Moon's axes and the directions of the Sun and the Earth (MoonPhysics).

   One mesh does everything from the full disc to a crater floor: a fan of rings
   around the point under the camera, equally spaced as the eye sees them, lifted
   in the vertex shader by NASA's altimetry. Distances are km from the camera, so
   nothing shakes 50 m above the ground.

     heights  the whole globe at 8 samples per degree, plus windows of tiles at
              64 to 512 per degree (59 m) that follow the camera
     light    lunar photometry (dust that shines straight back at the Sun), a
              march through the relief toward the Sun for the shadows, light from
              the Earth on the night side, and the Earth's own shadow
     detail   Kaguya photographs down to 20 m, LRO's at the Apollo sites, and
              drawn small craters below what the photographs show               */

'use strict';

var MOON_KM = 1737.4, MOON_AU_KM = 149597870.7;
var MOON_TREK = 'https://trek.nasa.gov/tiles/Moon/EQ/Kaguya_TCortho_Mosaic_Global_4096ppd/1.0.0/default/default028mm/';
var MOON_DIR = '/assets/textures/moon/';
var MOON_CR = [360, 1440, 5760, 23040, 92160];               // drawn craters: cells per degree (84 m to 33 cm)

/* ── Shaders ─────────────────────────────────────────────────────────────── */

var MOON_GL = [
  'precision highp float; precision highp sampler2D;',
  '#define MR 1737.4',
  '#if __VERSION__ >= 300',
  '#define TEXL textureLod',
  '#else',
  '#define TEXL texture2DLod',
  '#endif',
  'uniform sampler2D tH, tHa, tHb, tHc, tSa, tSb, tSc;',
  'uniform vec2 uL0; uniform float uLat;',                   // sin and cos of the latitude under the camera; the latitude
  'uniform vec4 uG, uWa, uWb, uWc; uniform vec4 uKa, uKb, uKc;',   // window: texture and window position under the camera; scale in lon and lat, texel km, on
  'vec2 mapAt(vec3 q) {',                                    // local direction -> longitude from the camera, latitude
  '  float X = q.z * uL0.y - q.y * uL0.x, Z = q.z * uL0.x + q.y * uL0.y; return vec2(atan(q.x, X), atan(Z, length(vec2(X, q.x))));',
  '}',
  'float edge(vec2 w) { vec2 e = smoothstep(vec2(0.0), vec2(0.045), w) * smoothstep(vec2(0.0), vec2(0.045), 1.0 - w); return e.x * e.y; }',
  'vec2 gUv(vec2 m) { return vec2(uG.x + m.x * 0.15915494, 0.5 - m.y * 0.31830989); }',
  // Height at a point, km; fine levels only where their texel is worth it (d: km between samples)
  'float win(sampler2D H, sampler2D S, vec4 W, vec4 K, vec2 m, float d, inout float h) {',
  '  if (K.w < 0.5) return 0.0; vec2 o = vec2(m.x, uLat - m.y) * K.xy; float w = edge(W.zw + o) * (1.0 - smoothstep(2.5, 6.0, d / K.z)); if (w <= 0.0) return 0.0;',
  '  vec2 t = W.xy + o; float a = texture2D(S, t).a; if (a < 0.01) return 0.0; w *= smoothstep(0.02, 0.2, a); h = mix(h, texture2D(H, t).r / a, w); return w;',
  '}',
  'float heightAt(vec2 m, float d) {',
  '  float h = TEXL(tH, gUv(m), max(0.0, log2(d / 3.79))).r;',
  '  win(tHc, tSc, uWc, uKc, m, d, h); win(tHb, tSb, uWb, uKb, m, d, h); win(tHa, tSa, uWa, uKa, m, d, h); return h;',
  '}',
].join('\n');

var MOON_VS = MOON_GL + '\n' + [
  'attribute vec2 aG;',
  'uniform vec4 uAz, uRg, uPj; uniform mat3 uRot;',           // azimuth from, span, nadir angle from, to; rings to the horizon, its angle, beyond, camera over the reference sphere
  'uniform float uRef, uHc;',
  'varying vec3 vD, vP; varying float vW;',
  'void main() {',
  '  float A = uAz.x + aG.y * uAz.y, s, c1, k = uRg.x, ds;',
  '  if (aG.x < k) {',
  '    float e = mix(uAz.z, uAz.w, aG.x / k), B = (uRef + uRg.w) * cos(e), C = uRg.w * (2.0 * uRef + uRg.w), t = C / (B + sqrt(max(B * B - C, 0.0)));',
  '    s = t * sin(e) / uRef; c1 = 1.0 - sqrt(max(0.0, 1.0 - s * s)); if (s < 0.05) c1 = 0.5 * s * s * (1.0 + 0.25 * s * s); ds = t * uPj.w * 2.0 / max(cos(e + asin(min(s, 1.0))), 0.05);',
  '  } else { float th = uRg.y + (aG.x - k) / (1.0 - k) * uRg.z, q = sin(0.5 * th); s = sin(th); c1 = 2.0 * q * q; ds = max(uRg.z / (1.0 - k) * 0.02, s * uAz.y * 0.002) * MR; }',
  '  vD = vec3(s * sin(A), s * cos(A), c1);',
  '  float h = heightAt(mapAt(vec3(vD.xy, 1.0 - c1)), ds);',
  '  vP = vec3(vD.xy * (MR + h), (h - uHc) - (MR + h) * c1);',
  '  vec3 p = uRot * vP; vW = -p.z;',
  '#ifdef MOON_FAR',
  '  gl_Position = vec4(p.x * uPj.x, p.y * uPj.y, 0.0, -p.z);',
  '#else',
  '  float n = uPj.z, f = 60000.0; gl_Position = vec4(p.x * uPj.x, p.y * uPj.y, -(f + n) / (f - n) * p.z - 2.0 * f * n / (f - n), -p.z);',
  '#endif',
  '}',
].join('\n');

var MOON_FS = MOON_GL + '\n' + [
  'uniform sampler2D tSg, tCol, tPh, tAp, tNoise;',
  'uniform vec3 uSun, uEarth; uniform vec4 uPw, uPk; uniform vec4 uSite;',     // photo window; Apollo picture: centre from the camera (rad), half size km, weight
  'uniform vec4 uCr[5]; uniform float uPx, uExpo, uShineE, uFade, uSeaT; uniform float logDepthBufFC;',
  'varying vec3 vD, vP; varying float vW;',
  '#include <common>',
  'vec2 unpack(vec2 s) { s = (s - 0.50196) * 2.00787; return sign(s) * s * s * 2.0; }',
  'vec3 lin(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }',
  'float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
  'void slopeWin(sampler2D S, vec4 W, vec4 K, vec2 m, float f, inout vec2 s, inout float fin) {',
  '  if (K.w < 0.5) return; vec2 o = vec2(m.x, uLat - m.y) * K.xy; float w = edge(W.zw + o) * (1.0 - smoothstep(1.2, 3.5, f / K.z)); if (w <= 0.0) return;',
  '  vec4 t = texture2D(S, W.xy + o); if (t.a < 0.01) return; w *= smoothstep(0.02, 0.2, t.a); s = mix(s, unpack(t.rg / t.a), w); fin = mix(fin, K.z, w);',
  '}',
  // One layer of small craters: adds its slopes (east, north)
  'vec2 craters(vec2 m, vec4 C, float per, float cl, float fresh) {',
  '  vec2 g = vec2(m.x, m.y - uLat) * 57.29578 * per + C.yw, i = floor(g), f = g - i; vec2 id = mod(i + C.xz, 4096.0), o = vec2(0.0);',
  '  float k = 30.3234 / per;',                               // km per cell
  '  for (int l = 0; l < 2; l++) {',
  '    vec2 q = id + float(l) * 517.0; float r = 0.10 + 0.32 * pow(hash(q + 3.1), 3.0); vec2 c = r + (1.0 - 2.0 * r) * vec2(hash(q + 7.7), hash(q + 19.3)), d = (f - c) * vec2(cl, 1.0); r *= cl; float L = length(d) / r;',
  '    if (L < 2.2) { float dep = 0.36 * pow(hash(q + 11.9), 2.2) * fresh + 0.03, dh = L < 1.0 ? 1.15 * L * (1.0 - smoothstep(0.82, 1.0, L) * 1.35) : -0.5 * exp(-(L - 1.0) * 3.2); o += d / max(L * r, 1e-5) * dh * dep; }',
  '  }',
  '  return o;',
  '}',
  // Lunar-Lambert (McEwen 1991) with the opposition surge
  'float dust(float m0, float m1, float cg) {',
  '  if (m0 <= 0.0) return 0.0; float g = acos(clamp(cg, -1.0, 1.0)) * 57.29578, L = clamp(1.0 - 0.019 * g + 2.42e-4 * g * g - 1.46e-6 * g * g * g, 0.0, 1.0);',
  '  return (2.0 * L * m0 / (m0 + m1) + (1.0 - L) * m0) * (1.0 + 0.55 * exp(-g / 5.0)) * mix(1.0, 0.72, smoothstep(10.0, 110.0, g));',
  '}',

  'void main() {',
  '  vec3 U = normalize(vec3(vD.xy, 1.0 - vD.z)), V = -normalize(vP); float dist = length(vP), foot = dist * uPx; vec2 m = mapAt(U);',
  '  vec3 E = normalize(vec3(U.z * uL0.y - U.y * uL0.x, U.x * uL0.x, -U.x * uL0.y)), N = cross(U, E); float cl = max(cos(m.y), 0.02);',
  '  float vz = dot(U, V), fg = foot / clamp(abs(vz), 0.12, 1.0);',
  // Maps of the whole globe
  '  vec2 gu = gUv(m); float u2 = fract(gu.x + 0.5) - 0.5; if (fwidth(gu.x) > fwidth(u2) + 1e-6) gu.x = u2;',
  '  vec3 alb = lin(texture2D(tCol, gu).rgb); alb = mix(vec3(dot(alb, vec3(0.30, 0.55, 0.15))) * vec3(1.03, 1.0, 0.95), alb, 0.25 + 0.75 * smoothstep(0.15, 2.0, foot)); vec2 sl = unpack(texture2D(tSg, gu).rg); float fin = 1.9;',
  '  slopeWin(tSc, uWc, uKc, m, fg, sl, fin); slopeWin(tSb, uWb, uKb, m, fg, sl, fin); slopeWin(tSa, uWa, uKa, m, fg, sl, fin);',
  // Photographs: only what they add to their own surroundings
  '  float ph = 0.0, ap = 0.0;',
  '#ifndef MOON_FAR',
  '  if (uPk.w > 0.0) {',
  '    vec2 o = vec2(m.x, uLat - m.y) * uPk.xy; float w = edge(uPw.zw + o) * uPk.w;',
  '    if (w > 0.0) { vec2 t = uPw.xy + o; vec4 a = texture2D(tPh, t), b = TEXL(tPh, t, 5.0); w *= smoothstep(0.6, 0.98, b.a) * a.a; float r = clamp((a.r + 0.02) / (b.r + 0.02), 0.35, 2.2); ph = w; alb *= mix(1.0, pow(r, 0.85), w * smoothstep(0.004, 0.05, b.r)); }',
  '  }',
  '  if (uSite.w > 0.0) {',
  '    vec2 q = vec2((m.x - uSite.x) * MR * cl, (m.y - uSite.y) * MR) / uSite.z; ap = smoothstep(1.0, 0.72, max(abs(q.x), abs(q.y))) * uSite.w;',
  '    if (ap > 0.0) { float r = texture2D(tAp, vec2(0.5 + 0.5 * q.x / 1.0, 0.5 - 0.5 * q.y)).r * 1.992; alb *= mix(1.0, pow(r, 0.8), ap); }',
  '  }',
  // Below the photographs
  '  float mac = clamp(alb.g * 5.0, 0.6, 1.4);',
  '  for (int i = 0; i < 5; i++) {',
  '    float per = i == 0 ? 360.0 : i == 1 ? 1440.0 : i == 2 ? 5760.0 : i == 3 ? 23040.0 : 92160.0, c = 30.3234 / per, w = 1.0 - smoothstep(0.05, 0.22, fg / c); if (w <= 0.0) continue;',
  '    w *= i == 0 ? 1.0 - 0.6 * ph : 1.0; if (i < 3) w *= 1.0 - ap; sl += craters(m, i == 0 ? uCr[0] : i == 1 ? uCr[1] : i == 2 ? uCr[2] : i == 3 ? uCr[3] : uCr[4], per, cl, 0.8) * w;',
  '  }',
  '  { vec2 g = vec2(m.x, m.y - uLat) * 57.29578; float w1 = 1.0 - smoothstep(0.004, 0.03, fg), w2 = 1.0 - smoothstep(0.0003, 0.002, fg);',
  '    if (w1 > 0.0) { vec3 n1 = texture2D(tNoise, g * 90.0 + uCr[0].yw * 0.25).rgb - 0.5; sl += n1.rb * 0.16 * w1 * (1.0 - ap); alb *= 1.0 + n1.g * 0.20 * w1 * (1.0 - ap); }',
  '    if (w2 > 0.0) { vec3 n2 = texture2D(tNoise, g * 1440.0 + uCr[1].yw).rgb - 0.5; sl += n2.rb * 0.22 * w2; alb *= 1.0 + n2.g * 0.16 * w2; } }',
  '#endif',
  '  vec3 n = normalize(U - E * sl.x - N * sl.y); float m1 = max(dot(n, V), 0.04);',

  // ── The Sun: how much of it the ground sees past the Earth, then past the hills ──
  '  vec3 ev = uEarth - U * MR; float de = length(ev), re = 6442.0 / de, rs = 0.0046542, sep = dot(ev, uSun) > 0.0 ? length(cross(ev / de, uSun)) : 1.0;',
  '  float open = smoothstep(re - rs, re + rs, sep), deep = clamp(1.0 - sep / (re - rs), 0.0, 1.0);',
  '  float sa = dot(U, uSun), m0 = dot(n, uSun), sh = 1.0;',
  '  if (m0 > 0.0 && sa > -0.12 && sa < 0.80) {',
  '    float hE = dot(uSun, E), hN = dot(uSun, N), hl = max(length(vec2(hE, hN)), 1e-4), tn = sa / hl; vec2 st = vec2(hE / cl, hN) / (hl * MR);',
  '    float d0 = max(fin * 0.9, foot), z0 = heightAt(m, fg) + d0 * 0.012, top = min(10.8, z0 + 6.5), far = MR * (-tn + sqrt(max(0.0, tn * tn + 2.0 * (top - z0) / MR)));',
  '    float ratio = pow(max(far / d0, 1.001), 1.0 / float(MOON_STEPS)), d = d0 * pow(ratio, hash(gl_FragCoord.xy) - 0.5), o = 1.0;',
  '    for (int i = 0; i < MOON_STEPS; i++) { float h = heightAt(m + st * d, max(d * (ratio - 1.0) * 0.7, fg)); o = min(o, (z0 + d * tn + d * d / (2.0 * MR) - h) / d); d *= ratio; if (o < -0.02) break; }',
  '    sh = smoothstep(-0.0050, 0.0050, o);',
  '  } else if (sa <= -0.12) sh = 0.0;',
  '  float L = dust(m0, m1, dot(uSun, V)) * sh;',
  '  vec3 col = vec3(1.0, 0.985, 0.96) * L * open;',
  // Light that the Earth\'s air bends into its shadow: every sunset of the planet at once
  '  col += (mix(vec3(0.0300, 0.0092, 0.0030), vec3(0.0062, 0.0011, 0.0003), sqrt(deep)) + vec3(0.002, 0.007, 0.010) * exp(-deep * 22.0)) * L * (1.0 - open);',
  // Earthshine, and what bright ground throws into the shadows around it
  '  vec3 eh = ev / de; col += vec3(0.70, 0.86, 1.0) * dust(dot(n, eh), m1, dot(eh, V)) * uShineE;',
  '  col += vec3(0.0032) * smoothstep(-0.05, 0.25, sa) * open;',
  '  col *= alb * uExpo * 1.42;',
  '  col = col * (2.51 * col + 0.03) / (col * (2.43 * col + 0.59) + 0.14);',
  '  gl_FragColor = linearToOutputTexel(vec4(max(col, 0.0), 1.0)); gl_FragColor *= uFade;',
  '#ifdef MOON_FAR',
  '  gl_FragDepthEXT = log2(1.0 + vW / 149597870.7) * logDepthBufFC * 0.5;',
  '#endif',
  '}',
].join('\n');

/* ── Windows of tiles ────────────────────────────────────────────────────── */

// Relief around the camera at one resolution. The texture holds 8 x 5 tiles and
// each tile always lands on the same slot (its address modulo 8 and 5), so moving
// only replaces what left the window.
class MoonRelief {
  constructor(view, ppd) { this.view = view; this.ppd = ppd; this.slots = []; this.q = []; this.busy = 0; this.x0 = null; this.span = 240 / ppd; this.nx = Math.round(360 / this.span); this.ny = this.nx / 2; this.on = false; }
  _make() {
    var F = this.view.float, H = this.H = new THREE.DataTexture(F ? new Float32Array(1920 * 1200) : new Uint16Array(1920 * 1200), 1920, 1200, THREE.RedFormat, F ? THREE.FloatType : THREE.HalfFloatType);
    var S = this.S = new THREE.DataTexture(new Uint8Array(1920 * 1200 * 4), 1920, 1200, THREE.RGBAFormat);
    [H, S].forEach(function (t) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; });
  }
  _put(s, h, t) {
    var at = { x: (s % 8) * 240, y: Math.floor(s / 8) * 240 }, r = this.view.host.renderer;
    r.copyTextureToTexture(at, { isDataTexture: true, image: { data: h, width: 240, height: 240 } }, this.H); r.copyTextureToTexture(at, { isDataTexture: true, image: { data: t, width: 240, height: 240 } }, this.S);
  }
  aim(lat, lon) {
    if (!this.H) this._make(); this.on = true;
    var P = this.span, x0 = Math.round((lon + 180) / P) - 4, y0 = Math.max(0, Math.min(this.ny - 5, Math.round((90 - lat) / P - 2.5)));
    if (this.x0 !== x0 || this.y0 !== y0) {
      this.x0 = x0; this.y0 = y0; this.q = [];
      for (var j = 0; j < 5; j++) for (var i = 0; i < 8; i++) {
        var x = ((x0 + i) % this.nx + this.nx) % this.nx, y = y0 + j, s = (y % 5) * 8 + x % 8, id = this.ppd + '/' + y + '/' + x, S = this.slots[s];
        if (S && S.id === id) { if (!S.h) this.q.push({ s: s, id: id, y: y, i: i, j: j }); continue; }
        this.slots[s] = { id: id, h: null, x: x, y: y }; this._put(s, this.view.emptyH, this.view.emptyS); this.q.push({ s: s, id: id, y: y, i: i, j: j });
      }
      this.q.sort(function (a, b) { return Math.hypot(a.i - 3.5, a.j - 2) - Math.hypot(b.i - 3.5, b.j - 2); });
    }
    this._pump();
  }
  _pump() {
    var self = this;
    while (this.busy < 6 && this.q.length) {
      var job = this.q.shift(), S = this.slots[job.s]; if (!S || S.id !== job.id || S.h || S.ask) continue; this.busy++; S.ask = true;
      (function (job, S) {
        self.view.work({ cmd: 'tile', url: self.view.origin + '/api/moon/relief/' + job.id, ppd: self.ppd, north: 90 - job.y * self.span, half: !self.view.float }, function (r) {
          self.busy--; S.ask = false;
          if (self.slots[job.s] === S) { if (r.err) { S.n = (S.n || 0) + 1; if (S.n < 4) setTimeout(function () { self.q.push(job); self._pump(); }, 900 * S.n); } else { S.h = r.h; self._put(job.s, r.G || r.h, r.T); self.view.fresh = true; } }
          self._pump();
        });
      })(job, S);
    }
  }
  /** Uniforms of the window as seen from the point under the camera */
  set(W, K, lat, lon) {
    var P = this.ppd, x = (lon + 180) * P / 1920, y = (90 - lat) * P / 1200, w0 = this.x0 / 8, dx = x - w0; dx -= Math.round((dx - 0.5) / (this.nx / 8)) * (this.nx / 8);
    W.set(x - Math.floor(x), y - Math.floor(y), dx, y - this.y0 / 5); K.set(P * 57.29577951 / 1920, P * 57.29577951 / 1200, 30.3234 / P, 1);
  }
  height(lat, lon) {
    if (this.x0 === null) return null; var x = (lon + 180) / this.span, y = (90 - lat) / this.span, X = ((Math.floor(x) % this.nx) + this.nx) % this.nx, Y = Math.floor(y), S = this.slots[(Y % 5) * 8 + X % 8];
    if (!S || !S.h || S.x !== X || S.y !== Y) return null;
    var a = Math.max(0, Math.min(238.999, (x - Math.floor(x)) * 240 - 0.5)), b = Math.max(0, Math.min(238.999, (y - Y) * 240 - 0.5)), i = Math.floor(a), j = Math.floor(b), h = S.h, k = j * 240 + i; a -= i; b -= j;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + 240] * (1 - a) + h[k + 241] * a) * b;
  }
  drop() { this.x0 = null; this.q = []; this.on = false; }
}

// Kaguya's photographs, from NASA's Moon Trek: same idea, with mipmaps (the shader
// needs the average around each point)
class MoonPhotos {
  constructor(view) { this.view = view; this.z = 0; this.slots = []; this.q = []; this.busy = 0; this.x0 = null; }
  _make() {
    var t = this.tex = new THREE.DataTexture(new Uint8Array(2048 * 1280 * 4), 2048, 1280, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; this.empty = new Uint8Array(256 * 256 * 4);
  }
  _put(s, src) { this.view.host.renderer.copyTextureToTexture({ x: (s % 8) * 256, y: Math.floor(s / 8) * 256 }, src, this.tex); }
  aim(lat, lon, z) {
    if (!this.tex) this._make(); var P = 180 / Math.pow(2, z), nx = Math.pow(2, z + 1), ny = nx / 2;
    if (z !== this.z) { this.z = z; this.x0 = null; this.slots = []; }
    var x0 = Math.round((lon + 180) / P) - 4, y0 = Math.max(0, Math.min(ny - 5, Math.round((90 - lat) / P - 2.5))); this.span = P; this.nx = nx;
    if (this.x0 !== x0 || this.y0 !== y0) {
      this.x0 = x0; this.y0 = y0; this.q = [];
      for (var j = 0; j < 5; j++) for (var i = 0; i < 8; i++) {
        var x = ((x0 + i) % nx + nx) % nx, y = y0 + j, s = (y % 5) * 8 + x % 8, id = z + '/' + y + '/' + x, S = this.slots[s];
        if (S && S.id === id) { if (!S.ok) this.q.push({ s: s, id: id, i: i, j: j }); continue; }
        this.slots[s] = { id: id }; this._put(s, { isDataTexture: true, image: { data: this.empty, width: 256, height: 256 } }); this.q.push({ s: s, id: id, i: i, j: j });
      }
      this.q.sort(function (a, b) { return Math.hypot(a.i - 3.5, a.j - 2) - Math.hypot(b.i - 3.5, b.j - 2); });
    }
    this._pump();
  }
  _pump() {
    var self = this;
    while (this.busy < 8 && this.q.length) {
      var job = this.q.shift(), S = this.slots[job.s]; if (!S || S.id !== job.id || S.ok || S.ask) continue; this.busy++; S.ask = true;
      (function (job, S) {
        fetch(MOON_TREK + job.id + '.png').then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (b) { return createImageBitmap(b); }).then(function (img) {
          if (self.slots[job.s] === S) { self._put(job.s, { image: img }); S.ok = true; self.view.fresh = true; } if (img.close) img.close();
        }).catch(function () { S.n = (S.n || 0) + 1; if (S.n < 3) setTimeout(function () { if (self.slots[job.s] === S) { self.q.push(job); self._pump(); } }, 900 * S.n); }).then(function () { self.busy--; S.ask = false; self._pump(); });
      })(job, S);
    }
  }
  set(W, K, lat, lon, on) {
    var P = this.span, x = (lon + 180) / P / 8, y = (90 - lat) / P / 5, n = this.nx / 8, dx = x - this.x0 / 8; dx -= Math.round((dx - 0.5) / n) * n;
    W.set(x - Math.floor(x), y - Math.floor(y), dx, y - this.y0 / 5); K.set(57.29577951 / P / 8, 57.29577951 / P / 5, 0, on);
  }
}

/* ── What Apollo left behind ─────────────────────────────────────────────── */

// The lower half of a lunar module, metres, x east, y north, z up. The crews landed
// flying west, so the ladder faces west. Built from its published dimensions
function moonLander() {
  var P = [], N = [], C = [], v = new THREE.Vector3(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), gold = [0.80, 0.52, 0.16], dark = [0.10, 0.10, 0.11], grey = [0.52, 0.52, 0.54];
  var add = function (g, m, c, crumple) {
    g = g.toNonIndexed(); g.applyMatrix4(m); g.computeVertexNormals(); var p = g.attributes.position, n = g.attributes.normal;
    for (var i = 0; i < p.count; i++) { P.push(p.getX(i), p.getY(i), p.getZ(i)); var k = crumple ? 0.72 + 0.5 * ((Math.sin(Math.floor(i / 3) * 78.233) * 43758.5453) % 1 + 1) % 1 : 1; N.push(n.getX(i), n.getY(i), n.getZ(i)); C.push(c[0] * k, c[1] * k, c[2] * k); }
  };
  var stand = new THREE.Matrix4().makeRotationX(Math.PI / 2), at = function (x, y, z) { return new THREE.Matrix4().makeTranslation(x, y, z); };
  var rod = function (a, b, r, c) { var d = v.copy(b).sub(a), L = d.length(); Q.setFromUnitVectors(up, d.normalize()); M.compose(a.clone().add(b).multiplyScalar(0.5), Q, new THREE.Vector3(1, 1, 1)); add(new THREE.CylinderGeometry(r, r, L, 8), M.clone(), c); };
  add(new THREE.CylinderGeometry(2.15, 2.15, 1.62, 8, 4), at(0, 0, 2.45).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 8)).multiply(stand), gold, true); add(new THREE.CylinderGeometry(2.05, 2.05, 0.06, 8), at(0, 0, 3.30).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 8)).multiply(stand), dark);
  add(new THREE.CylinderGeometry(0.35, 0.76, 1.15, 20, 1, true), at(0, 0, 1.12).multiply(stand), grey);
  for (var i = 0; i < 4; i++) {
    var a = i * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), V = function (r, t, z) { return new THREE.Vector3(r * c - t * s, r * s + t * c, z); };
    rod(V(2.05, 0, 3.15), V(4.55, 0, 0.35), 0.085, gold); rod(V(1.95, 0.85, 1.75), V(3.7, 0, 1.30), 0.05, gold); rod(V(1.95, -0.85, 1.75), V(3.7, 0, 1.30), 0.05, gold); add(new THREE.CylinderGeometry(0.47, 0.40, 0.17, 18), new THREE.Matrix4().setPosition(V(4.6, 0, 0.12)).multiply(stand), gold);
    if (i === 2) { [-0.23, 0.23].forEach(function (t) { rod(V(2.35, t, 3.05), V(4.15, t, 1.05), 0.022, grey); }); for (var k = 0; k < 9; k++) { var q = k / 8, r = 2.35 + 1.8 * q, z = 3.05 - 2.0 * q; rod(V(r, -0.23, z), V(r, 0.23, z), 0.018, grey); } add(new THREE.BoxGeometry(0.8, 0.7, 0.06), at(-2.25, 0, 3.30), grey); }
  }
  var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return g;
}
var LANDER_VS = 'attribute vec3 color; varying vec3 vN, vC; uniform mat3 uAx; void main() { vC = color; vN = uAx * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
var LANDER_FS = [
  'precision highp float; varying vec3 vN, vC; uniform vec3 uS, uE; uniform float uSunK, uExpo, uShineE, uShadow;', '#include <common>',
  'void main() { vec3 n = normalize(vN); float k = max(dot(n, uS), 0.0); vec3 c = vC * (vec3(1.0, 0.98, 0.95) * (k * uSunK + 0.05 * uSunK) + vec3(0.7, 0.86, 1.0) * uShineE * (0.4 + 0.6 * max(dot(n, uE), 0.0)));',
  '  c += pow(max(dot(n, normalize(uS + vec3(0.0, 0.0, 1.0))), 0.0), 18.0) * 0.35 * vC * uSunK; if (uShadow > 0.5) c = vec3(0.0006 + uShineE * 0.05); c *= uExpo * 1.42 * 0.8; c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14); gl_FragColor = linearToOutputTexel(vec4(c, 1.0)); }',
].join('\n');

/* ── The view ────────────────────────────────────────────────────────────── */

class MoonView {
  constructor(host) {
    var v4 = function () { return { value: new THREE.Vector4() }; }, self = this;
    this.host = host; this.on = false; this.near = false; this.state = 0; this.expo = 1; this.jobs = {}; this.jobN = 0; this.fresh = false; this.site = -1;
    this.lite = (navigator.maxTouchPoints || 0) > 0 && Math.min(screen.width, screen.height) < 900;
    this.origin = location.origin; this.float = !!host.renderer.extensions.get('OES_texture_float_linear') && !this.lite;
    this.emptyH = this.float ? new Float32Array(57600) : new Uint16Array(57600); this.emptyS = new Uint8Array(230400);
    this.win = {}; [64, 128, 256, 512].forEach(function (p) { self.win[p] = new MoonRelief(self, p); }); this.photo = new MoonPhotos(this);
    var none = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat); none.needsUpdate = true; this.none = none;
    var U = this.U = {
      tH: { value: none }, tSg: { value: none }, tCol: { value: none }, tPh: { value: none }, tAp: { value: none }, tNoise: { value: none },
      tHa: { value: none }, tHb: { value: none }, tHc: { value: none }, tSa: { value: none }, tSb: { value: none }, tSc: { value: none },
      uWa: v4(), uWb: v4(), uWc: v4(), uKa: v4(), uKb: v4(), uKc: v4(), uPw: v4(), uPk: v4(), uSite: v4(), uG: v4(), uAz: v4(), uRg: v4(), uPj: v4(),
      uL0: { value: new THREE.Vector2(0, 1) }, uLat: { value: 0 }, uRot: { value: new THREE.Matrix3() }, uRef: { value: MOON_KM }, uHc: { value: 0 }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uEarth: { value: new THREE.Vector3(384400, 0, 0) },
      uCr: { value: MOON_CR.map(function () { return new THREE.Vector4(); }) }, uPx: { value: 1e-3 }, uExpo: { value: 1 }, uShineE: { value: 0 }, uFade: { value: 1 }, uSeaT: { value: 0 }, logDepthBufFC: { value: 1 },
    };
    var mat = function (far) { return new THREE.ShaderMaterial({ vertexShader: MOON_VS, fragmentShader: MOON_FS, uniforms: U, defines: far ? { MOON_FAR: 1, MOON_STEPS: 18 } : { MOON_STEPS: self.lite ? 16 : 30 }, extensions: { derivatives: true, fragDepth: true, shaderTextureLOD: true } }); };
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(45, 1, 0.1, 6e4);
    this.meshN = new THREE.Mesh(this._fan(this.lite ? 288 : 512, this.lite ? 448 : 960), mat(false)); this.meshF = new THREE.Mesh(this._fan(128, 256), mat(true));
    this.meshN.frustumCulled = this.meshF.frustumCulled = false; this.meshN.matrixAutoUpdate = this.meshF.matrixAutoUpdate = false; this.scene.add(this.meshN); this.meshF.visible = false; host.scene.add(this.meshF);
    this._f = [0, 0, 0];
  }
  _fan(nr, na) {
    var a = new Float32Array((nr + 1) * (na + 1) * 2), I = new Uint32Array(nr * na * 6), k = 0;
    for (var i = 0; i <= nr; i++) for (var j = 0; j <= na; j++) { a[k++] = i / nr; a[k++] = j / na; }
    k = 0; for (i = 0; i < nr; i++) for (j = 0; j < na; j++) { var p = i * (na + 1) + j, q = p + na + 1; I[k++] = p; I[k++] = p + 1; I[k++] = q; I[k++] = q; I[k++] = p + 1; I[k++] = q + 1; }
    var g = new THREE.BufferGeometry(); g.setAttribute('aG', new THREE.BufferAttribute(a, 2)); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)); g.setIndex(new THREE.BufferAttribute(I, 1)); g.setDrawRange(0, I.length); return g;
  }
  work(msg, cb) {
    var self = this; if (!this.wk) { this.wk = new Worker(window.MOON_WORKER || '/js/moonworker.js'); this.wk.onmessage = function (e) { var f = self.jobs[e.data.id]; delete self.jobs[e.data.id]; if (f) f(e.data); }; }
    msg.id = ++this.jobN; this.jobs[msg.id] = cb; this.wk.postMessage(msg);
  }
  /** Loads the maps: 1 = the light set (seen small), 2 = everything */
  load(level) {
    var self = this, U = this.U, o = this.origin + MOON_DIR; if (level <= this.state || this.loading >= level) return; this.loading = level;
    var tex = function (w, h, fmt, type, data, int) { var t = new THREE.DataTexture(data, w, h, fmt, type); if (int) t.internalFormat = int; t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = self.lite ? 2 : 8; t.needsUpdate = true; return t; };
    var color = function (f) { return new Promise(function (ok, no) { new THREE.TextureLoader().load(MOON_DIR + f, function (t) { t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.anisotropy = self.lite ? 2 : 8; ok(t); }, undefined, no); }); };
    if (!this.state) {
      U.tNoise.value = this.host._earthView._noise ? this.host._earthView.U.tNoise.value : this.none;
      Promise.all([color('color_4k.jpg'), new Promise(function (ok, no) { self.work({ cmd: 'heights', url: o + 'relief_8.bin.gz', w: 2880, h: 1440, slopes: true }, function (r) { if (r.err) no(r.err); else ok(r); }); })]).then(function (v) {
        U.tCol.value = v[0]; self.tone = self._tone(v[0].image); self.g = v[1].a; U.tH.value = tex(2880, 1440, THREE.RedFormat, THREE.HalfFloatType, v[1].H); U.tSg.value = tex(2880, 1440, THREE.RGFormat, THREE.UnsignedByteType, v[1].S, 'RG8'); self.state = 1; self.fresh = true;
        if (level > 1) { self.loading = 1; self.load(2); }
      }).catch(function () { self.loading = 0; });
      return;
    }
    if (this.lite) { this.state = 2; return; }
    Promise.all([color('color_8k.jpg'), new Promise(function (ok, no) { self.work({ cmd: 'slopes', url: o + 'relief_16.bin.gz', w: 5760, h: 2880 }, function (r) { if (r.err) no(r.err); else ok(r); }); })]).then(function (v) {
      var a = U.tCol.value, b = U.tSg.value; U.tCol.value = v[0]; U.tSg.value = tex(5760, 2880, THREE.RGFormat, THREE.UnsignedByteType, v[1].S, 'RG8'); a.dispose(); b.dispose(); self.state = 2; self.fresh = true;
    }).catch(function () { self.loading = 1; });
  }
  // Brightness of the ground on a 5 degree grid: the exposure follows dark seas and bright highlands
  _tone(img) {
    var c = document.createElement('canvas'); c.width = 72; c.height = 36; var g = c.getContext('2d'); g.drawImage(img, 0, 0, 72, 36); var d = g.getImageData(0, 0, 72, 36).data, o = new Float32Array(2592);
    for (var i = 0; i < 2592; i++) o[i] = Math.pow(d[i * 4 + 1] / 255, 2.2); return o;
  }
  /** Ground height over the 1737.4 km sphere, km, from the finest map in memory */
  height(lat, lon) {
    var h; if (lon > 180) lon -= 360; else if (lon < -180) lon += 360;
    for (var p = 512; p >= 64; p /= 2) if ((h = this.win[p].height(lat, lon)) !== null) return h;
    if (!this.g) return 0; var x = (lon + 180) * 8 - 0.5, y = Math.max(0, Math.min(1438.99, (90 - lat) * 8 - 0.5)), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, g = this.g, X = (i + 2880) % 2880, Y = (i + 1) % 2880;
    return ((g[j * 2880 + X] * (1 - a) + g[j * 2880 + Y] * a) * (1 - b) + (g[(j + 1) * 2880 + X] * (1 - a) + g[(j + 1) * 2880 + Y] * a) * b) * 0.004;
  }
  /** Apollo picture: {n, lat, lon, half} or null */
  setSite(s) {
    var self = this, U = this.U, n = s ? s.n : -1; if (n === this.site) return; this.site = n; U.uSite.value.w = 0; this.siteAt = s; if (!s) return;
    new THREE.TextureLoader().load(MOON_DIR + 'apollo' + n + '.jpg', function (t) { if (self.site !== n) { t.dispose(); return; } t.flipY = false; t.anisotropy = 4; if (U.tAp.value !== self.none) U.tAp.value.dispose(); U.tAp.value = t; self.siteOn = true; self.fresh = true; });
    this.siteOn = false;
  }

  /** f: {pos (scene AU), x, y, z (Moon axes), sun (unit), earth (km from the Moon), shine, focus, dome} */
  update(f, dt) {
    var H = this.host, U = this.U, m = H._moons && H._moons.moon; if (!f || !m || !m.group.visible) { this._hide(m); return; }
    var c = H._camPos, k = MOON_AU_KM, d = [(c.x - f.pos[0]) * k, (c.y - f.pos[1]) * k, (c.z - f.pos[2]) * k], D = Math.hypot(d[0], d[1], d[2]), px = MOON_KM / (D * H._wpp1);
    if (f.focus || px > 40) this.load(2); else if (px > 5) this.load(1);
    if (!this.state || px < 2.2) { this._hide(m); return; }
    var dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
    var up = d.map(function (v) { return v / D; }), b = [dot(up, f.x), dot(up, f.y), dot(up, f.z)], lat = Math.asin(Math.max(-1, Math.min(1, b[2]))) * 57.29577951, lon = Math.atan2(b[1], b[0]) * 57.29577951, cl = Math.hypot(b[0], b[1]) || 1e-9;
    var e = [0, 1, 2].map(function (i) { return (b[0] * f.y[i] - b[1] * f.x[i]) / cl; }), n = [up[1] * e[2] - up[2] * e[1], up[2] * e[0] - up[0] * e[2], up[0] * e[1] - up[1] * e[0]];
    var hc = D - MOON_KM, gh = this.height(lat, lon), t = Math.max(0, Math.min(1, (hc - 15) / 200)), ref = gh * (1 - t * t * (3 - 2 * t)), ha = Math.max(0.003, hc - ref);
    this.lat = lat; this.lon = lon; this.alt = hc - gh; this.D = D; this.axes = { e: e, n: n, u: up }; this.near = D < f.eyeEarth && px > 30; this.on = true;
    // Local axes -> eye
    var M = H.camera.matrixWorld.elements, r = [M[0], M[1], M[2]], v = [M[4], M[5], M[6]], w = [M[8], M[9], M[10]], P = H.camera.projectionMatrix.elements;
    U.uRot.value.set(dot(r, e), dot(r, n), dot(r, up), dot(v, e), dot(v, n), dot(v, up), dot(w, e), dot(w, n), dot(w, up));
    U.uPj.value.set(P[0], P[5], Math.max(1e-4, Math.min(50, (hc - gh) * 0.25)), H._wpp1); U.uPx.value = H._wpp1;
    U.uL0.value.set(b[2], cl); U.uLat.value = Math.atan2(b[2], cl); U.uG.value.x = lon / 360 + 0.5; U.uHc.value = hc; U.uRef.value = MOON_KM + ref;
    U.uSun.value.set(dot(f.sun, e), dot(f.sun, n), dot(f.sun, up)); U.uEarth.value.set(dot(f.earth, e), dot(f.earth, n), dot(f.earth, up)); U.uShineE.value = f.shine;

    // What the picture covers, as seen from here: rays through its edge
    var full = false, a0 = 1e9, a1 = -1e9, e0 = 9, F = [-dot(w, e), -dot(w, n), -dot(w, up)], az = Math.atan2(F[0], F[1]), tx = 1 / P[0], ty = 1 / P[5], self = this, R0 = MOON_KM + ref, hit = [], sun = U.uSun.value;
    var ray = function (x, y) { var q = [0, 1, 2].map(function (i) { return r[i] * x * tx + v[i] * y * ty - w[i]; }), L = Math.hypot(q[0], q[1], q[2]); return [dot(q, e) / L, dot(q, n) / L, dot(q, up) / L]; };
    var dn = [-U.uRot.value.elements[6], -U.uRot.value.elements[7], -U.uRot.value.elements[8]];            // straight down, in the eye's axes
    [dn, dn.map(function (q) { return -q; })].forEach(function (q) { if (q[2] < 0 && Math.abs(q[0] / -q[2]) < tx * 1.12 && Math.abs(q[1] / -q[2]) < ty * 1.12) full = true; });
    for (var i = 0; i < 40; i++) { var s = i % 10 / 5 - 1, g = i < 10 ? ray(s, -1) : i < 20 ? ray(1, s) : i < 30 ? ray(-s, 1) : ray(-1, -s), da = Math.atan2(g[0], g[1]) - az; da = Math.atan2(Math.sin(da), Math.cos(da)); a0 = Math.min(a0, da); a1 = Math.max(a1, da); e0 = Math.min(e0, Math.acos(Math.max(-1, Math.min(1, -g[2])))); }
    if (full || a1 - a0 > 5.6) { a0 = -Math.PI; a1 = Math.PI; az = 0; e0 = 0; } else { var pad = 0.04 + 0.02 * (a1 - a0); a0 -= pad; a1 += pad; e0 = Math.max(0, e0 - 0.12); }
    var B0 = (R0 + ha) * Math.cos(e0 + (full || a0 === -Math.PI ? 0 : 0.12)), Q0 = B0 * B0 - ha * (2 * R0 + ha); this.s0 = full || a0 === -Math.PI ? 0 : Q0 > 0 ? ha * (2 * R0 + ha) / (B0 + Math.sqrt(Q0)) * Math.sin(e0 + 0.12) : 1e4;
    var th = Math.acos(R0 / (R0 + ha)), em = Math.asin(R0 / (R0 + ha)) * 0.99999; if (e0 > em * 0.97) e0 = em * 0.97;
    U.uAz.value.set(az + a0, a1 - a0, e0, em); U.uRg.value.set(hc > 4000 ? 0.94 : 0.86, th, Math.min(0.12, Math.acos(MOON_KM / (MOON_KM + 11))), ha);

    // Light in the picture, for the exposure: a grid of rays against the sphere
    var sum = [], Ev = U.uEarth.value;
    for (i = 0; i < 49; i++) {
      var q = ray((i % 7 - 3) / 3.3, (Math.floor(i / 7) - 3) / 3.3), B = (R0 + ha) * q[2], C = ha * (2 * R0 + ha), Q = B * B - C; if (B > 0 || Q < 0) continue; var T = -B - Math.sqrt(Q), p = [q[0] * T / R0, q[1] * T / R0, 1 + (ha + q[2] * T) / R0], m0 = p[0] * sun.x + p[1] * sun.y + p[2] * sun.z;
      var ex = Ev.x - p[0] * MOON_KM, ey = Ev.y - p[1] * MOON_KM, ez = Ev.z - p[2] * MOON_KM, de = Math.hypot(ex, ey, ez), x1 = (ey * sun.z - ez * sun.y) / de, y1 = (ez * sun.x - ex * sun.z) / de, z1 = (ex * sun.y - ey * sun.x) / de, sp = ex * sun.x + ey * sun.y + ez * sun.z > 0 ? Math.hypot(x1, y1, z1) : 1, op = Math.max(0, Math.min(1, (sp - 0.0121) / 0.0093));
      var lum = Math.max(0, Math.min(1, (m0 + 0.045) / 0.06)); var T0 = self.tone, pz = p[2] * b[2] + p[1] * cl, pl = lon / 57.29577951 + Math.atan2(p[0], p[2] * cl - p[1] * b[2]), al = T0 ? T0[Math.max(0, Math.min(35, Math.floor(18 - Math.asin(Math.max(-1, Math.min(1, pz))) * 11.459))) * 72 + ((Math.floor(pl * 11.459) + 36) % 72 + 72) % 72] : 0.3; sum.push(Math.pow(Math.max(0.05, al) / 0.30, 0.75) * ((Math.max(0, m0) * 0.8 + 0.20 * lum) * (op + (1 - op) * 0.009) + f.shine * Math.max(0, (p[0] * Ev.x + p[1] * Ev.y + p[2] * Ev.z) / 384400) * 0.8 + 0.0006));
    }
    if (sum.length) { sum.sort(function (a, b) { return b - a; }); var nn = Math.max(1, Math.round(sum.length * 0.4)), av = 0; for (i = 0; i < nn; i++) av += sum[i] / nn; var go = Math.max(0.75, Math.min(75, 0.40 / av)); if (!(this.expo > 0)) this.expo = go; this.expo *= Math.exp(Math.log(go / this.expo) * (this.snap ? 1 : 1 - Math.exp(-dt * 1.8))); this.snap = false; }
    U.uExpo.value = this.expo;

    this._windows(f, lat, lon, F, ha); this._craters(lat, lon);
    var S = this.siteAt; if (S && this.siteOn) { var dl = ((S.lon - lon + 540) % 360) - 180; U.uSite.value.set(dl / 57.29577951, S.lat / 57.29577951, S.half, 1); U.uSite.value.x *= 1; }
    this._lander(f, b, D, r, v, w, P);
    U.uFade.value = 1; m.mesh.visible = false; if (m.model) m.model.visible = false; m.hidden = true;
    this.meshF.visible = !this.near; U.logDepthBufFC.value = 2 / (Math.log(H.camera.far + 1) / Math.LN2);
  }
  _hide(m) { this.on = this.near = false; this.meshF.visible = false; if (m && m.hidden) { m.hidden = false; if (m.model) m.model.visible = true; else m.mesh.visible = true; } this.snap = true; }

  _windows(f, lat, lon, F, ha) {
    var U = this.U, H = this.host, L = [[U.uWa, U.uKa, 'tHa', 'tSa'], [U.uWb, U.uKb, 'tHb', 'tSb'], [U.uWc, U.uKc, 'tHc', 'tSc']], self = this;
    // Aim at the middle of the picture; close to the horizon, where its nearest ground starts
    var side = Math.hypot(F[0], F[1]), hz = MOON_KM * Math.acos(MOON_KM / (MOON_KM + ha)), look = Math.min(F[2] < -0.02 ? ha * side / -F[2] : 1e4, hz), s0 = Math.min(this.s0, hz), dist = function (s) { return Math.hypot(ha, s); };
    var foot = Math.sqrt(dist(s0) * dist(Math.min(look, s0 * 3 + ha))) * H._wpp1, high = foot * H.H, c = Math.max(0.2, Math.cos(lat / 57.29577951));
    var pick = 0; [64, 128, 256, 512].forEach(function (p) { if (self.lite && p > 256) return; var tx = 30.3234 / p; if (foot < tx * 2.2 && 1200 * tx > high * 0.55) pick = p; });
    if (foot > 0.9) pick = 0;
    var use = pick ? [pick, pick / 2, 64].filter(function (p, i, a) { return p >= 64 && a.indexOf(p) === i; }) : [];
    for (var i = 0; i < 3; i++) {
      var p = use[i], S = L[i]; if (!p) { S[1].value.w = 0; continue; }
      var w = this.win[p], reach = Math.min(look, s0 + 1.6 * w.span * 30.3234), a = side ? reach / side : 0, la = Math.max(-89.9, Math.min(89.9, lat + F[1] * a / 30.3234)), lo = lon + F[0] * a / 30.3234 / c;
      w.aim(la, ((lo + 540) % 360 + 360) % 360 - 180); w.set(S[0].value, S[1].value, lat, lon); U[S[2]].value = w.H; U[S[3]].value = w.S;
    }
    var z = Math.min(10, Math.floor(Math.log(180 / 256 * 30.3234 / foot) / Math.LN2 + 0.35)), on = z >= 5 && Math.abs(lat) < 84;
    if (on) { var g = 180 / Math.pow(2, z) * 30.3234, b = side ? Math.min(look, s0 + 1.6 * g) / side : 0; this.photo.aim(Math.max(-84, Math.min(84, lat + F[1] * b / 30.3234)), ((lon + F[0] * b / 30.3234 / c + 540) % 360 + 360) % 360 - 180, z); this.photo.set(U.uPw.value, U.uPk.value, lat, lon, 1); U.tPh.value = this.photo.tex; } else U.uPk.value.w = 0;
  }
  // The lander of the site in view and its shadow
  _lander(f, b, D, r, v, w, P) {
    var S = this.siteAt, d2 = Math.PI / 180, on = false, G = this.lm, dot = function (a, c) { return a[0] * c[0] + a[1] * c[1] + a[2] * c[2]; };
    if (S && this.near) {
      var cl = Math.cos(S.lat * d2), u = [cl * Math.cos(S.lon * d2), cl * Math.sin(S.lon * d2), Math.sin(S.lat * d2)], R1 = MOON_KM + this.height(S.lat, S.lon) - 0.00005, rel = [0, 1, 2].map(function (i) { return u[i] * R1 - b[i] * D; });
      if (Math.hypot(rel[0], rel[1], rel[2]) < 12) {
        on = true; if (!G) { G = this.lm = {}; var U = this.U, mk = function (sh) { return new THREE.ShaderMaterial({ vertexShader: LANDER_VS, fragmentShader: LANDER_FS, side: THREE.DoubleSide, polygonOffset: sh, polygonOffsetFactor: -4, polygonOffsetUnits: -40, uniforms: { uAx: { value: new THREE.Matrix3() }, uS: { value: new THREE.Vector3() }, uE: { value: new THREE.Vector3() }, uSunK: { value: 1 }, uExpo: U.uExpo, uShineE: U.uShineE, uShadow: { value: sh ? 1 : 0 } } }); }, g = moonLander(); G.body = new THREE.Mesh(g, mk(false)); G.shade = new THREE.Mesh(g, mk(true)); [G.body, G.shade].forEach(function (m) { m.matrixAutoUpdate = false; m.frustumCulled = false; }); this.scene.add(G.shade, G.body); }
        var ecl = function (a) { return [0, 1, 2].map(function (i) { return a[0] * f.x[i] + a[1] * f.y[i] + a[2] * f.z[i]; }); }, eye = function (a) { var e = ecl(a); return [dot(e, r), dot(e, v), dot(e, w)]; };
        var e = [-Math.sin(S.lon * d2), Math.cos(S.lon * d2), 0], n = [u[1] * e[2] - u[2] * e[1], u[2] * e[0] - u[0] * e[2], u[0] * e[1] - u[1] * e[0]], X = eye(e), Y = eye(n), Z = eye(u), T = eye(rel), k = 0.001, m = G.body.matrix; m.set(X[0] * k, Y[0] * k, Z[0] * k, T[0], X[1] * k, Y[1] * k, Z[1] * k, T[1], X[2] * k, Y[2] * k, Z[2] * k, T[2], 0, 0, 0, 1);
        var sun = [dot(f.sun, ecl(e)), dot(f.sun, ecl(n)), dot(f.sun, ecl(u))], el = Math.hypot(f.earth[0], f.earth[1], f.earth[2]), ear = [dot(f.earth, ecl(e)) / el, dot(f.earth, ecl(n)) / el, dot(f.earth, ecl(u)) / el], lit = Math.max(0, Math.min(1, (sun[2] + 0.004) / 0.012));
        [G.body, G.shade].forEach(function (q) { var A = q.material.uniforms; A.uAx.value.set(1, 0, 0, 0, 1, 0, 0, 0, 1); A.uS.value.set(sun[0], sun[1], sun[2]); A.uE.value.set(ear[0], ear[1], ear[2]); A.uSunK.value = lit; });
        G.shade.visible = sun[2] > 0.05; if (G.shade.visible) G.shade.matrix.copy(m).multiply(new THREE.Matrix4().set(1, 0, -sun[0] / sun[2], 0, 0, 1, -sun[1] / sun[2], 0, 0, 0, 0, 0.06, 0, 0, 0, 1));
        var nz = this.U.uPj.value.z, fz = 60000, pm = this.cam.projectionMatrix; pm.set(P[0], 0, 0, 0, 0, P[5], 0, 0, 0, 0, -(fz + nz) / (fz - nz), -2 * fz * nz / (fz - nz), 0, 0, -1, 0); this.cam.projectionMatrixInverse.copy(pm).invert();
      }
    }
    if (G) { G.body.visible = on; if (!on) G.shade.visible = false; }
  }
  _craters(lat, lon) { for (var i = 0; i < 5; i++) { var x = (lon + 180) * MOON_CR[i], y = (lat + 90) * MOON_CR[i], X = Math.floor(x), Y = Math.floor(y); this.U.uCr.value[i].set(X % 4096, x - X, Y % 4096, y - Y); } }

  /** Slow machine: fewer shadow steps, then a coarser mesh */
  pace(dt) {
    if (!this.on || !this.near || this.fixed || this.slim > 1) return; this._slow = dt > 0.038 ? (this._slow || 0) + 1 : Math.max(0, (this._slow || 0) - 2); if (this._slow < 60) return;
    this._slow = 0; this.slim = (this.slim || 0) + 1; var m = this.meshN; if (this.slim === 1) { m.material.defines.MOON_STEPS = 14; m.material.needsUpdate = true; } else { m.geometry.dispose(); m.geometry = this._fan(256, 448); m.material.defines.MOON_STEPS = 9; m.material.needsUpdate = true; }
  }
  render(R) { if (!this.on || !this.near) return; R.clearDepth(); R.render(this.scene, this.cam); }
}

if (typeof window !== 'undefined') window.MoonView = MoonView;
