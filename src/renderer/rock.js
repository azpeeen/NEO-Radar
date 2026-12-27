/* NEO Radar: asteroids up close (renderer side). Classic <script>, loaded BEFORE
   renderer3d.js, served at /js/rock.js. ZERO physics: the page hands over the
   asteroid's axes and the direction of the Sun (RockPhysics).

   The shape is six square grids wrapped around the body like the sides of a cube.
   Each side splits in four, and again, as you come closer: squares of 64 x 64 with
   their piece of the photo. Everything is in metres, in the asteroid's own axes,
   with the camera at the origin. Shadows are real: the shape is drawn twice from
   the Sun (all of it, then the ground around you). Below what the photo shows,
   the ground is covered by drawn stones that get smaller as you go down. */
'use strict';
var ROCK_AU = 149597870700, ROCK_DIR = '/assets/ast/', ROCK_Q = 64;
var ROCK_SET = {
  bennu: { N: 512, deep: 6, q: 0.01, fine: 0.01, top: 3, rel: [2, 1.0], tint: [0.985, 1, 1.02], lam: 0.10, rub: 6, rough: 1 },
  ryugu: { N: 512, deep: 6, q: 0.02, fine: 0.02, top: 2, rel: [2, 3.6], tint: [1.02, 1, 0.975], lam: 0.10, rub: 16, rough: 1 },
  itokawa: { N: 512, deep: 6, q: 0.01, xyz: true, top: -1, tint: [1.09, 1, 0.86], lam: 0.35, rub: 16, rough: 0.9 },
  eros: { N: 512, deep: 10, q: 0.25, xyz: true, top: -1, tint: [1.11, 1, 0.84], lam: 0.35, rub: 180, rough: 0.6 },
  apophis: { N: 512, deep: 6, q: 0.01, top: -1, tint: [1.07, 1, 0.90], lam: 0.30, rub: 12, rough: 0.9 },
};

// Drawn stones that stand up from the ground, near the camera: two sizes, seen along the three axes
var ROCK_STONES = 'uniform sampler2D tR; uniform vec3 uK0, uK1, uEye; uniform vec4 uSt; uniform float uRub, uRh; float stoneAt(vec3 q, vec3 n, vec3 c, float z, float lod) { vec3 w = pow(abs(n), vec3(6.0)); w /= w.x + w.y + w.z; float h = 0.0; if (w.x > 0.06) h += w.x * textureLod(tR, q.yz / z + c.yz, lod).z; if (w.y > 0.06) h += w.y * textureLod(tR, q.zx / z + c.zx + 0.31, lod).z; if (w.z > 0.06) h += w.z * textureLod(tR, q.xy / z + c.xy + 0.67, lod).z; return (h - 0.28) * uRh * z * 1.3; } float stones(vec3 q, vec3 n) { float d = length(q), a = uSt.x * (1.0 - smoothstep(uRub * 5.0, uRub * 11.0, d)), b = uSt.y * (1.0 - smoothstep(uRub * 0.625, uRub * 1.4, d)); return (a > 0.0 ? a * stoneAt(q, n, uK0, uRub, uSt.z) : 0.0) + (b > 0.0 ? b * stoneAt(q, n, uK1, uRub / 8.0, uSt.z - 3.0) : 0.0); }';
var ROCK_VS = [
  ROCK_STONES,
  'attribute vec4 aN; attribute float aH; uniform float uHem; varying vec3 vP, vN; varying vec2 vU; varying float vS; varying vec3 vQ; uniform sampler2D tH; uniform vec4 uHv; uniform float uLift;',
  'void main() { vU = uv; vN = aN.xyz; vS = aN.w; vec3 q = position; if (uLift > 0.0) q += aN.xyz * (texture2D(tH, uv * uHv.z + uHv.xy).r - 0.5) * uHv.w * aN.w * uLift; vP = (modelMatrix * vec4(q, 1.0)).xyz; vQ = (modelMatrix * vec4(position, 1.0)).xyz; if (uSt.x + uSt.y > 0.0) vP += aN.xyz * stones(vQ, aN.xyz); gl_Position = projectionMatrix * viewMatrix * vec4(vP - aN.xyz * aH * uHem, 1.0); }',      // aH: the hem hangs, but is lit like the edge it hangs from
].join('\n');
var ROCK_FS = [
  'precision highp float; precision highp sampler2D;',
  'varying vec3 vP, vN; varying vec2 vU; varying float vS; varying vec3 vQ;',
  'uniform sampler2D tPh, tH, tN, tS0, tS1, tR;',
  'uniform vec4 uPh, uHv, uNv, uC0, uC1; uniform vec3 uSun, uTint, uO0, uO1, uK0, uK1, uK2; uniform mat3 uL0, uL1; uniform float uPx, uExpo, uLam, uRz, uRough, uFill, uRh, uRub, uW, uGrain, uRad;',
  '#include <common>',
  // How much of the Sun reaches a point: nearest depths compared, then blended
  'float lit(sampler2D t, vec3 p, vec4 C, float bias) {',      // p: right, up, toward the Sun
  '  vec2 q = p.xy / C.x * 0.5 + 0.5; float z = 0.5 - 0.5 * (p.z + bias) / uRz;',
  '  if (min(q.x, q.y) < 0.004 || max(q.x, q.y) > 0.996) return 1.0;',
  '  vec2 g = q.xy * C.y - 0.5, f = fract(g), b = (floor(g) + 0.5) / C.y; float s = 0.0;',
  '#ifdef ROCK_LITE',
  '  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { vec2 o = vec2(float(i), float(j)); s += step(z, texture2D(t, b + o / C.y).r) * mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y); } return s;',
  '#else',
  '  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) { vec2 o = vec2(float(i), float(j)); float w = (i == -1 ? 1.0 - f.x : i == 2 ? f.x : 1.0) * (j == -1 ? 1.0 - f.y : j == 2 ? f.y : 1.0); s += step(z, texture2D(t, b + o / C.y).r) * w; } return s / 9.0;',
  '#endif',
  '}',
  'vec2 slope(vec2 c) { c = (c - 0.50196) * 2.0078; return sign(c) * c * c * 2.5; }',
  'void main() {',
  '  vec3 n = normalize(texture2D(tN, vU * uNv.z + uNv.xy).xyz * 2.0 - 1.00392), g = normalize(vN); float dist = length(vP); vec3 V = -vP / dist;',
  '  float foot = dist * uPx / max(dot(g, V), 0.12); vec3 px = dFdx(vP), py = dFdy(vP); vec2 ux = dFdx(vU), uy = dFdy(vU); float det = ux.x * uy.y - uy.x * ux.y; det = abs(det) < 1e-20 ? 1e-20 : det;',
  // A photo taken from above stretches over the side of a rock: there only its mean stays
  '  float up = uRad > 0.0 ? smoothstep(0.34, 0.62, dot(n, normalize(vP + uO0))) : vS, soft = (1.0 - up) * 5.0, s = texture2D(tPh, vU * uPh.z + uPh.xy, soft).r, a = mix(1.0, s * s * 4.0, uPh.w);',
  // Relief finer than the measured shape, read from the photo itself
  '  if (uHv.w > 0.0 && up > 0.01) {',
  '    vec2 q = vU * uHv.z + uHv.xy; float tx = uW / (uHv.z * 512.0), st = clamp(foot / tx * 0.7, 1.0, 4.0), d = st / 512.0, fine = uHv.w * up / (2.0 * st * tx);',
  '    vec3 T = (px * uy.y - py * ux.y) * sign(det), B = (py * ux.x - px * uy.x) * sign(det); T -= n * dot(n, T); B -= n * dot(n, B); T /= max(length(T), 1e-12); B /= max(length(B), 1e-12); float hx = texture2D(tH, q + vec2(d, 0.0)).r - texture2D(tH, q - vec2(d, 0.0)).r, hy = texture2D(tH, q + vec2(0.0, d)).r - texture2D(tH, q - vec2(0.0, d)).r;',
  '    vec3 e = (T * hx + B * hy) * fine; n = normalize(n - e);',
  '  }',
  '  vec3 qx = dFdx(vQ), qy = dFdy(vQ); float micro = 1.0; vec3 sl = vec3(0.0), an = abs(g); float sn = dot(uSun, n);',
  '  for (int k = 0; k < ROCK_OCT; k++) {',
  '    float size = uRub / pow(8.0, float(k)), w = (1.0 - smoothstep(size * 0.007, size * 0.024, foot)) * uRough; if (k == 0 && uHv.w > 0.0) w *= 1.0 - 0.4 * up; if (w <= 0.0) continue; vec3 c0 = k == 0 ? uK0 : k == 1 ? uK1 : uK2, wt = pow(an, vec3(6.0)); wt /= wt.x + wt.y + wt.z;',
  // Seen along the three axes, so that no side of a stone gets stretched
  '    for (int j = 0; j < 3; j++) { float q = j == 0 ? wt.x : j == 1 ? wt.y : wt.z; if (q < 0.06) continue; vec2 u, dx, dy, st; vec3 e1, e2;',
  '      if (j == 0) { u = vQ.yz; dx = qx.yz; dy = qy.yz; st = uSun.yz; e1 = vec3(0.0, 1.0, 0.0); e2 = vec3(0.0, 0.0, 1.0); u = u / size + c0.yz; } else if (j == 1) { u = vQ.zx; dx = qx.zx; dy = qy.zx; st = uSun.zx; e1 = vec3(0.0, 0.0, 1.0); e2 = vec3(1.0, 0.0, 0.0); u = u / size + c0.zx + 0.31; } else { u = vQ.xy; dx = qx.xy; dy = qy.xy; st = uSun.xy; e1 = vec3(1.0, 0.0, 0.0); e2 = vec3(0.0, 1.0, 0.0); u = u / size + c0.xy + 0.67; }',
  '      dx /= size; dy /= size; vec4 r = texture2DGradEXT(tR, u, dx, dy); vec2 z = slope(r.xy); float ww = w * q; sl += (e1 * z.x + e2 * z.y) * ww * 0.85; a *= mix(1.0, (0.50 + 1.0 * r.w) * (0.60 + 0.64 * smoothstep(0.0, 0.7, r.z)), ww * 0.85);',
  // A stone in the way of the Sun puts its neighbour in the shade
  '#ifndef ROCK_LITE',
  '      if (sn > 0.0 && sn < 0.95 && q > 0.3) { float l = max(length(st), 1e-3), tg = max(sn, 0.05) / l, hh = 0.0; for (int i = 1; i <= 7; i++) { float d = float(i) * float(i) * 0.0021; hh = max(hh, (texture2DGradEXT(tR, u + st / l * d, dx, dy).z - r.z) * uRh - d * tg); } micro *= 1.0 - ww * smoothstep(0.0, 0.006, hh) * 0.92; }',
  '#endif',
  '    } }',
  '  n = normalize(n - (sl - n * dot(n, sl)));',
  '  float m0 = dot(n, uSun), G = dot(g, uSun), sh = 0.0;',
  '  if (m0 > 0.0 && G > -0.35) {',
  '    float e = 1.0 - clamp(G, 0.0, 1.0); vec3 p1 = uL1 * (vP + uO1 + g * uC1.z * (0.5 + e)); bool nr = uC1.x > 0.0 && max(abs(p1.x), abs(p1.y)) < uC1.x * 0.97;',
  '    sh = nr ? lit(tS1, p1, uC1, uC1.z * (0.6 + 2.0 * e)) : lit(tS0, uL0 * (vP + uO0 + g * uC0.z * (0.5 + e)), uC0, uC0.z * (0.6 + 2.0 * e));',
  '  }',
  '  float mg = max(dot(g, V), 0.0), lam = mix(0.72, uLam, smoothstep(0.03, 0.5, foot / uGrain)), L = mix(m0 / (m0 + mg + 0.10) * 2.0, m0 * 1.45, lam), al = acos(clamp(dot(V, uSun), -1.0, 1.0));',
  '  vec3 c = uTint * a * (max(L, 0.0) * sh * micro * (1.0 + 0.45 * exp(-al * 8.0)) + uFill * (0.5 + 0.5 * dot(n, V)));',
  '  c *= uExpo; c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14); gl_FragColor = linearToOutputTexel(vec4(c, 1.0));',
  '}',
].join('\n');
// The same ground as the Sun sees it: only how far away it is
var ROCK_SVS = ROCK_STONES + 'attribute vec4 aN; uniform sampler2D tH; uniform vec4 uHv; uniform float uLift; uniform vec3 uSx, uSy, uSun; uniform vec2 uR; void main() { vec3 q = position; if (uLift > 0.0) q += aN.xyz * (texture2D(tH, uv * uHv.z + uHv.xy).r - 0.5) * uHv.w * aN.w * uLift; vec3 p = (modelMatrix * vec4(q, 1.0)).xyz; if (uSt.x + uSt.y > 0.0) p += aN.xyz * stones((modelMatrix * vec4(position, 1.0)).xyz - uEye, aN.xyz); gl_Position = vec4(dot(p, uSx) / uR.x, dot(p, uSy) / uR.x, -dot(p, uSun) / uR.y, 1.0); }';
var ROCK_SFS = 'precision highp float; void main() { gl_FragColor = vec4(1.0); }';

/* ── One body: its grids, and what the page asks about them ──────────────── */

class RockShape {
  constructor(id, r) { this.id = id; this.N = ROCK_SET[id].N; this.P = r.P; this.B = r.B; this.R2 = null; var n = 6 * (this.N + 1) * (this.N + 1), a = 1e12, b = 0, P = this.P; for (var i = 0; i < n; i++) { var q = P[3 * i] * P[3 * i] + P[3 * i + 1] * P[3 * i + 1] + P[3 * i + 2] * P[3 * i + 2]; if (q < a) a = q; if (q > b) b = q; } this.rmin = Math.sqrt(a); this.rmax = Math.sqrt(b); }
  /** Node i, j of a side cut in M squares; between measured nodes, a smooth curve */
  at(f, i, j, M, o) {
    var G = this.R2 ? this.N * 2 : this.N, S = G + 1, x = i * G / M, y = j * G / M, I = Math.min(G - 1, Math.floor(x)), J = Math.min(G - 1, Math.floor(y)), u = x - I, v = y - J, base = f * S * S, R = this.R2, P = this.P, a, b, r = 0; o[0] = o[1] = o[2] = 0;
    var A = u ? [-0.5 * u + u * u - 0.5 * u * u * u, 1 - 2.5 * u * u + 1.5 * u * u * u, 0.5 * u + 2 * u * u - 1.5 * u * u * u, -0.5 * u * u + 0.5 * u * u * u] : null, B = v ? [-0.5 * v + v * v - 0.5 * v * v * v, 1 - 2.5 * v * v + 1.5 * v * v * v, 0.5 * v + 2 * v * v - 1.5 * v * v * v, -0.5 * v * v + 0.5 * v * v * v] : null;
    for (b = v ? 0 : 1; b < (v ? 4 : 2); b++) { var row = base + Math.max(0, Math.min(G, J + b - 1)) * S, wb = v ? B[b] : 1; for (a = u ? 0 : 1; a < (u ? 4 : 2); a++) { var k = row + Math.max(0, Math.min(G, I + a - 1)), w = wb * (u ? A[a] : 1); if (R) r += R[k] * w; else { k *= 3; o[0] += P[k] * w; o[1] += P[k + 1] * w; o[2] += P[k + 2] * w; } } }
    if (!R) return o; var F = ROCK_FACES[f], p = Math.tan((2 * i / M - 1) * Math.PI / 4), q = Math.tan((2 * j / M - 1) * Math.PI / 4), X = F[0][0] + p * F[1][0] + q * F[2][0], Y = F[0][1] + p * F[1][1] + q * F[2][1], Z = F[0][2] + p * F[1][2] + q * F[2][2]; r /= Math.sqrt(X * X + Y * Y + Z * Z); o[0] = X * r; o[1] = Y * r; o[2] = Z * r; return o;
  }
  /** First ground a ray meets: {t, p, n} or null. o and d in body metres */
  ray(o, d, max) {
    var B = this.B, best = max || 1e12, L = [], out = null, N = this.N, S = N + 1, W = N / 8, P = this.P;
    for (var k = 0, n = B.length; k < n; k += 4) { var x = B[k] - o[0], y = B[k + 1] - o[1], z = B[k + 2] - o[2], t = x * d[0] + y * d[1] + z * d[2], r = B[k + 3], q = x * x + y * y + z * z - t * t; if (q < r * r) { var e = t - Math.sqrt(r * r - q); if (t + r > 0 && e < best) L.push([e, k / 4]); } }
    L.sort(function (a, b) { return a[0] - b[0]; });
    for (var i = 0; i < L.length && L[i][0] < best; i++) {
      var c = L[i][1], f = Math.floor(c / (W * W)), by = Math.floor(c % (W * W) / W) * 8, bx = c % W * 8;
      for (var v = 0; v < 8; v++) for (var u = 0; u < 8; u++) { var a0 = (f * S * S + (by + v) * S + bx + u) * 3, a1 = a0 + 3, a2 = a0 + S * 3, a3 = a2 + 3; for (var s = 0; s < 2; s++) { var h = rockTri(P, a0, s ? a2 : a3, s ? a3 : a1, o, d); if (h > 0 && h < best) { best = h; out = [a0, s ? a2 : a3, s ? a3 : a1]; } } }
    }
    if (!out) return null; var A = out[0], M = out[1], C = out[2], e1 = [P[M] - P[A], P[M + 1] - P[A + 1], P[M + 2] - P[A + 2]], e2 = [P[C] - P[A], P[C + 1] - P[A + 1], P[C + 2] - P[A + 2]], nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
    return { t: best, p: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best], n: [nn[0] / l, nn[1] / l, nn[2] / l] };
  }
  /** Nearest ground to a point: {d, p} */
  near(o) {
    var B = this.B, N = this.N, S = N + 1, W = N / 8, P = this.P, L = [], lim = 1e12; for (var k = 0; k < B.length; k += 4) { var q = Math.hypot(B[k] - o[0], B[k + 1] - o[1], B[k + 2] - o[2]), a = q + B[k + 3]; if (a < lim) lim = a; if (q - B[k + 3] < lim) L.push([q - B[k + 3], k / 4]); }
    L.sort(function (a, b) { return a[0] - b[0]; }); var best = 1e12, at = 0;
    for (var i = 0; i < L.length && L[i][0] < best; i++) { var c = L[i][1], f = Math.floor(c / (W * W)), by = Math.floor(c % (W * W) / W) * 8, bx = c % W * 8; for (var v = 0; v < 9; v++) for (var u = 0; u < 9; u++) { var g = (f * S * S + (by + v) * S + bx + u) * 3, e = Math.hypot(P[g] - o[0], P[g + 1] - o[1], P[g + 2] - o[2]); if (e < best) { best = e; at = g; } } }
    return { d: best, p: [P[at], P[at + 1], P[at + 2]] };
  }
  /** Which way is up around a point: the mean of the ground within r metres */
  up(p, r) {
    var B = this.B, N = this.N, S = N + 1, W = N / 8, P = this.P, x = 0, y = 0, z = 0;
    for (var k = 0; k < B.length; k += 4) { if (Math.hypot(B[k] - p[0], B[k + 1] - p[1], B[k + 2] - p[2]) > r + B[k + 3]) continue; var c = k / 4, f = Math.floor(c / (W * W)), by = Math.floor(c % (W * W) / W) * 8, bx = c % W * 8, a = (f * S * S + by * S + bx) * 3, b = a + 24, d = a + S * 24, e = d + 24, ux = P[e] - P[a], uy = P[e + 1] - P[a + 1], uz = P[e + 2] - P[a + 2], vx = P[b] - P[d], vy = P[b + 1] - P[d + 1], vz = P[b + 2] - P[d + 2]; x += uy * vz - uz * vy; y += uz * vx - ux * vz; z += ux * vy - uy * vx; }
    var l = Math.hypot(x, y, z); return l ? [x / l, y / l, z / l] : [p[0] / Math.hypot(p[0], p[1], p[2]), p[1] / Math.hypot(p[0], p[1], p[2]), p[2] / Math.hypot(p[0], p[1], p[2])];
  }
}
var ROCK_FACES = [[[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]], [[-1, 0, 0], [0, -1, 0], [0, 0, -1]], [[0, 1, 0], [-1, 0, 0], [0, 0, -1]], [[1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]]];
function rockTri(P, a, b, c, o, d) {
  var ax = P[a], ay = P[a + 1], az = P[a + 2], x1 = P[b] - ax, y1 = P[b + 1] - ay, z1 = P[b + 2] - az, x2 = P[c] - ax, y2 = P[c + 1] - ay, z2 = P[c + 2] - az, px = d[1] * z2 - d[2] * y2, py = d[2] * x2 - d[0] * z2, pz = d[0] * y2 - d[1] * x2, D = x1 * px + y1 * py + z1 * pz; if (D < 1e-14 && D > -1e-14) return 0;
  var tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az, u = (tx * px + ty * py + tz * pz) / D; if (u < -1e-6 || u > 1.000001) return 0; var qx = ty * z1 - tz * y1, qy = tz * x1 - tx * z1, qz = tx * y1 - ty * x1, v = (d[0] * qx + d[1] * qy + d[2] * qz) / D; if (v < -1e-6 || u + v > 1.000001) return 0; return (x2 * qx + y2 * qy + z2 * qz) / D;
}

/* ── The view ────────────────────────────────────────────────────────────── */

class RockView {
  constructor(host) {
    var self = this, V3 = function () { return { value: new THREE.Vector3() }; }, V4 = function () { return { value: new THREE.Vector4() }; };
    this.host = host; this.on = false; this.lite = (navigator.maxTouchPoints || 0) > 0 && Math.min(screen.width, screen.height) < 900; this.jobs = {}; this.jobN = 0; this.id = null; this.data = {}; this.expo = 1; this.origin = location.origin;
    var none = this.none = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat); none.needsUpdate = true;
    var U = this.U = { tPh: { value: none }, tH: { value: none }, tN: { value: none }, tS0: { value: none }, tS1: { value: none }, tR: { value: none }, uPh: V4(), uHv: V4(), uNv: V4(), uC0: V4(), uC1: V4(), uK0: V3(), uK1: V3(), uK2: V3(), uEye: V3(), uSt: V4(), uRub: { value: 6 }, uW: { value: 1 }, uLift: { value: 0 }, uHem: { value: 0 }, uGrain: { value: 1 }, uRad: { value: 1 }, uSun: V3(), uL0: { value: new THREE.Matrix3() }, uL1: { value: new THREE.Matrix3() }, uTint: V3(), uO0: V3(), uO1: V3(), uPx: { value: 1e-3 }, uExpo: { value: 1 }, uLam: { value: 0.1 }, uRz: { value: 1 }, uRough: { value: 1 }, uFill: { value: 0.012 }, uRh: { value: 0.05 } };
    this.mat = new THREE.ShaderMaterial({ vertexShader: ROCK_VS, fragmentShader: ROCK_FS, uniforms: U, defines: this.lite ? { ROCK_LITE: 1, ROCK_OCT: 2 } : { ROCK_OCT: 3 }, extensions: { derivatives: true, shaderTextureLOD: true } });
    this.sU = { tR: U.tR, uK0: U.uK0, uK1: U.uK1, uEye: V3(), uSt: V4(), uRub: U.uRub, uRh: U.uRh, tH: { value: none }, uHv: V4(), uLift: { value: 0 }, uSx: V3(), uSy: V3(), uSun: V3(), uR: { value: new THREE.Vector2(1, 1) } }; this.smat = new THREE.ShaderMaterial({ vertexShader: ROCK_SVS, fragmentShader: ROCK_SFS, uniforms: this.sU, side: THREE.DoubleSide });
    this.scene = new THREE.Scene(); this.sscene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(45, 1, 0.1, 1e5); this.cam.matrixAutoUpdate = false; this.scam = new THREE.Camera(); this.pool = []; this.spool = []; this.casc = [null, null];
    // Shared by every square: where each corner falls on the photo, and the triangles, with a hem all around that hides the cracks
    var Q = ROCK_Q, S = Q + 1, uv = [], I = [], rim = this.rim = [], i, j; for (j = 0; j < S; j++) for (i = 0; i < S; i++) uv.push(i / Q, j / Q);
    for (j = 0; j < Q; j++) for (i = 0; i < Q; i++) { var p = j * S + i; I.push(p, p + S + 1, p + 1, p, p + S, p + S + 1); }
    for (i = 0; i < Q; i++) rim.push(i); for (j = 0; j < Q; j++) rim.push(j * S + Q); for (i = Q; i > 0; i--) rim.push(Q * S + i); for (j = Q; j > 0; j--) rim.push(j * S);
    rim.forEach(function (r, k) { uv.push(uv[2 * r], uv[2 * r + 1]); var a = r, b = rim[(k + 1) % rim.length], c = S * S + k, d = S * S + (k + 1) % rim.length; I.push(a, b, c, b, d, c); });
    this.uv = new THREE.BufferAttribute(new Float32Array(uv), 2); this.hem = new THREE.BufferAttribute(new Float32Array(S * S + rim.length).fill(0, 0, S * S).fill(1, S * S), 1); this.index = new THREE.BufferAttribute(new Uint16Array(I), 1); this.nv = S * S + rim.length;
  }
  work(msg, cb) {
    var self = this; if (!this.wk) { this.wk = new Worker(window.ROCK_WORKER || '/js/rockworker.js'); this.wk.onmessage = function (e) { var f = self.jobs[e.data.id]; delete self.jobs[e.data.id]; if (f) f(e.data); }; }
    msg.id = ++this.jobN; this.jobs[msg.id] = cb; this.wk.postMessage(msg);
  }
  /** Starts loading a body; calls again are free */
  load(id) {
    var self = this, D = this.data[id], S = ROCK_SET[id]; if (D && !(D.state < 0 && performance.now() > D.retry)) return D; D = this.data[id] = { id: id, set: S, tiles: {}, tex: {}, q: [], busy: 0, seen: 0, M: S.N, state: 0 };
    if (!this.rub) { this.rub = true; this.work({ cmd: 'rubble', n: this.lite ? 512 : 1024, seed: 7 }, function (r) { if (r.err) return; var n = Math.sqrt(r.a.length / 4), t = new THREE.DataTexture(r.a, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = self.lite ? 2 : 8; t.needsUpdate = true; self.U.tR.value = t; self.U.uRh.value = r.h; self.fresh = true; }); }
    this.work({ cmd: 'shape', url: this.origin + ROCK_DIR + id + '/shape.bin.gz', key: id, N: S.N, q: S.q, xyz: S.xyz }, function (r) {
      if (r.err) { D.state = -1; D.retry = performance.now() + 20000; return; } D.shape = new RockShape(id, r); D.face = self._faces(r.T, S.N); D.state = 1; self.fresh = true;
      if (S.fine && !self.lite) D.more = function () { D.more = null; self.work({ cmd: 'fine', url: self.origin + ROCK_DIR + id + '/fine.bin.gz', key: id, N: S.N, q: S.fine }, function (z) { if (z.err) return; var old = D.face; D.shape.R2 = z.R; D.face = self._faces(z.T, S.N * 2); D.M = S.N * 2; D.state = 2; self.fresh = true; old.forEach(function (t) { t.dispose(); }); }); };
    });
    return D;
  }
  _faces(T, N) { var S = N + 1, n = S * S * 4, o = [], self = this; for (var f = 0; f < 6; f++) { var t = new THREE.DataTexture(T.subarray(f * n, f * n + n), S, S, THREE.RGBAFormat); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = self.lite ? 2 : 8; t.needsUpdate = true; o.push(t); } return o; }
  shape() { var D = this.id && this.data[this.id]; return D && D.shape || null; }

  /* Squares */
  _tile(D, f, l, x, y) {
    var k = ((l * 8 + f) * 1024 + y) * 1024 + x, t = D.tiles[k]; if (t) return t; t = D.tiles[k] = { f: f, l: l, x: x, y: y, k: k }; var sh = D.shape, M = 4 << l, o = [0, 0, 0], c = [0, 0, 0], P = [], i, j;
    for (j = 0; j <= 4; j++) for (i = 0; i <= 4; i++) { sh.at(f, x * 4 + i, y * 4 + j, M, o); P.push(o.slice()); c[0] += o[0] / 25; c[1] += o[1] / 25; c[2] += o[2] / 25; }
    var r = 0; P.forEach(function (p) { r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])); }); t.c = c; t.r = r * (l < 2 ? 1.12 : 1.06) + (D.set.rel ? D.set.rel[1] / 2 : 0); var d = function (a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }; t.w = (d(P[10], P[14]) + d(P[2], P[22])) / 2;
    var a = P[24], b = P[0], u = P[4], v = P[20], e = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], g = [u[0] - v[0], u[1] - v[1], u[2] - v[2]], n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], q = Math.hypot(n[0], n[1], n[2]) || 1; t.n = [n[0] / q, n[1] / q, n[2] / q]; return t;
  }
  _geo(D, t) {
    if (t.geo && t.M === (t.l > 2 ? D.M : 1)) return t.geo; if (t.geo) t.geo.dispose();
    var sh = D.shape, Q = ROCK_Q, S = Q + 1, M = Q << t.l, x0 = t.x * Q, y0 = t.y * Q, P = new Float32Array(this.nv * 3), G = new Int8Array(this.nv * 4), o = [0, 0, 0], c = t.c, i, j, k, f = t.f, rad = ROCK_FACES[f]; t.M = t.l > 2 ? D.M : 1;
    for (j = 0, k = 0; j < S; j++) for (i = 0; i < S; i++, k += 3) { sh.at(f, x0 + i, y0 + j, M, o); P[k] = o[0] - c[0]; P[k + 1] = o[1] - c[1]; P[k + 2] = o[2] - c[2]; }
    for (j = 0, k = 0; j < S; j++) for (i = 0; i < S; i++, k++) { var a = (j * S + Math.max(0, i - 1)) * 3, b = (j * S + Math.min(Q, i + 1)) * 3, p = (Math.max(0, j - 1) * S + i) * 3, q = (Math.min(Q, j + 1) * S + i) * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[q] - P[p], vy = P[q + 1] - P[p + 1], vz = P[q + 2] - P[p + 2], x = vy * uz - vz * uy, y = vz * ux - vx * uz, z = vx * uy - vy * ux, l = 127 / (Math.hypot(x, y, z) || 1); G[4 * k] = x * l; G[4 * k + 1] = y * l; G[4 * k + 2] = z * l; var K = 3 * k, hx = P[K] + c[0], hy = P[K + 1] + c[1], hz = P[K + 2] + c[2], up = (hx * x + hy * y + hz * z) * l / 127 / Math.hypot(hx, hy, hz); G[4 * k + 3] = 127 * Math.max(0, Math.min(1, (up - 0.36) / 0.26)); }
    t.hem = t.w / Q * 1.6 + (t.l > 3 && D.set.rel ? D.set.rel[1] * 0.3 : 0); this.rim.forEach(function (r, h) { var K = S * S + h; for (var e = 0; e < 3; e++) { P[3 * K + e] = P[3 * r + e]; G[4 * K + e] = G[4 * r + e]; } G[4 * K + 3] = G[4 * r + 3]; });
    var g = t.geo = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aN', new THREE.BufferAttribute(G, 4, true)); g.setAttribute('uv', this.uv); g.setAttribute('aH', this.hem); g.setIndex(this.index); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), t.r * 1.2); D.geos = (D.geos || 0) + 1; return g;
  }
  // The finest piece of photo in memory for a square, asking for the right one
  _photo(D, t, want, kind) {
    if (D.set.top < 0) return null; var l = t.l, x = t.x, y = t.y, low = kind ? D.set.rel[0] : 0, ask = true; while (l > D.set.top) { l--; x >>= 1; y >>= 1; }
    for (; l >= low; l--, x >>= 1, y >>= 1) {
      var k = l + '/' + kind + t.f + '-' + x + '-' + y, T = D.tex[k]; if (T && T.t) { T.used = this.tick; return { T: T, l: l, x: x, y: y }; }
      if (T) { T.want = Math.max(T.want, want); T.used = this.tick; } else if (ask) { D.tex[k] = { want: want, used: this.tick }; D.q.push(k); }
      ask = !kind && l <= 1;                                          // the coarse photo comes along, so there is always something to show
    }
    return null;
  }
  _pump(D) {
    var self = this; if (!D.q.length) return; D.q.sort(function (a, b) { return D.tex[b].want - D.tex[a].want; });
    while (D.busy < 6 && D.q.length) (function (k) {
      var T = D.tex[k]; if (T.used < self.tick - 40) { delete D.tex[k]; return; } D.busy++;
      fetch(self.origin + ROCK_DIR + D.id + '/' + k + '.webp').then(function (r) { if (!r.ok) throw r.status; return r.blob(); }).then(function (b) { return createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }).then(function (img) {
        var t = new THREE.Texture(img); t.format = THREE.LuminanceFormat; t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = self.lite ? 2 : 8; t.needsUpdate = true; t.onUpdate = function () { if (img.close) img.close(); t.onUpdate = null; }; T.t = t; self.fresh = true;
      }).catch(function () { T.bad = (T.bad || 0) + 1; if (T.bad < 3) setTimeout(function () { D.q.push(k); }, 1200 * T.bad); }).then(function () { D.busy--; });
    })(D.q.shift());
  }
  _trim(D) {
    var lim = this.lite ? 70 : 190, K = Object.keys(D.tex).filter(function (k) { return D.tex[k].t && k[0] !== '0'; }), self = this; if (K.length > lim) { K.sort(function (a, b) { return D.tex[a].used - D.tex[b].used; }); K.slice(0, K.length - lim).forEach(function (k) { if (D.tex[k].used < self.tick - 60) { D.tex[k].t.dispose(); delete D.tex[k]; } }); }
    if (D.geos > (this.lite ? 220 : 700)) for (var k in D.tiles) { var t = D.tiles[k]; if (t.geo && t.used < this.tick - 200) { t.geo.dispose(); t.geo = null; D.geos--; } }
  }

  /** f: {id, pos (scene AU), x, y, z (its axes), sun (unit), focus} */
  update(f, dt) {
    this.on = false; this.tick = (this.tick || 0) + 1; if (!f || !f.id) { this.id = null; return; }
    var H = this.host, U = this.U, c = H._camPos, k = ROCK_AU, d = [(c.x - f.pos[0]) * k, (c.y - f.pos[1]) * k, (c.z - f.pos[2]) * k], dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }, S = ROCK_SET[f.id];
    var D = this.load(f.id); this.id = f.id; var sh = D.shape; if (!sh) return; var C = this.C = [dot(d, f.x), dot(d, f.y), dot(d, f.z)], dist = Math.hypot(C[0], C[1], C[2]); this.D = dist; this.px = sh.rmax / (dist * H._wpp1); if (this.px < 1.2) return;
    this.budget = this.patient ? 1e9 : this.lite ? 5 : 10; this.on = true; var near = this.nearest = sh.near(C); this.alt = near.d; if (D.more && this.px > 500) D.more();
    var sun = this.sun = [dot(f.sun, f.x), dot(f.sun, f.y), dot(f.sun, f.z)], M = H.camera.matrixWorld.elements, R = [[M[0], M[1], M[2]], [M[4], M[5], M[6]], [M[8], M[9], M[10]]].map(function (v) { return [dot(v, f.x), dot(v, f.y), dot(v, f.z)]; }), P = H.camera.projectionMatrix.elements, nz = Math.max(0.02, Math.min(near.d * 0.35, dist - sh.rmax > 0 ? Math.max(near.d * 0.35, (dist - sh.rmax) * 0.9) : 1e9)), fz = dist + sh.rmax * 1.1; this.R = R; this.P = P;
    this.cam.matrix.set(R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, 0, 0, 0, 1); this.cam.matrixWorldNeedsUpdate = true; this.cam.projectionMatrix.set(P[0], 0, 0, 0, 0, P[5], 0, 0, 0, 0, -(fz + nz) / (fz - nz), -2 * fz * nz / (fz - nz), 0, 0, -1, 0); this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    U.uPx.value = H._wpp1; U.uSun.value.set(sun[0], sun[1], sun[2]); U.uTint.value.set(S.tint[0], S.tint[1], S.tint[2]); U.uLam.value = S.lam; U.uRough.value = S.rough; U.uRub.value = S.rub; U.uGrain.value = sh.rmax / 290; U.uRad.value = S.xyz ? 0 : 1; [U.uK0, U.uK1, U.uK2].forEach(function (u, i) { var z = S.rub / Math.pow(8, i); u.value.set(C[0] / z % 1, C[1] / z % 1, C[2] / z % 1); }); U.uRz.value = this.rz = sh.rmax * 2.05;
    var a = Math.abs(sun[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], X = [a[1] * sun[2] - a[2] * sun[1], a[2] * sun[0] - a[0] * sun[2], a[0] * sun[1] - a[1] * sun[0]], l = Math.hypot(X[0], X[1], X[2]); X = X.map(function (v) { return v / l; }); var Y = [sun[1] * X[2] - sun[2] * X[1], sun[2] * X[0] - sun[0] * X[2], sun[0] * X[1] - sun[1] * X[0]]; this.X = X; this.Y = Y;
    this._pick(D, dt); this._shade(D); this._pump(D); if (this.tick % 60 === 0) this._trim(D);
  }
  // Squares are built a few per frame: until its four children are ready, the parent stays
  _kids(D, f, l, x, y) {
    var i, t, need = 0; for (i = 0; i < 4; i++) { t = this._tile(D, f, l + 1, x * 2 + (i & 1), y * 2 + (i >> 1)); if (!t.geo) need++; } if (!need) return true; if (this.budget < need) return false; this.budget -= need;
    for (i = 0; i < 4; i++) this._geo(D, this._tile(D, f, l + 1, x * 2 + (i & 1), y * 2 + (i >> 1))); return true;
  }
  // Deepest level: where the photo has relief to give, squares go on past the measured shape
  _deep(D) { return D.set.deep - (this.lite || this.slim ? 1 : 0); }
  // Which squares to draw, and how finely
  _pick(D, dt) {
    var self = this, H = this.host, C = this.C, R = this.R, P = this.P, wpp = H._wpp1, sh = D.shape, L = [], tx = 1 / P[0], ty = 1 / P[5], qx = Math.hypot(1, tx), qy = Math.hypot(1, ty), top = this._deep(D), foto = D.set.top < 0 ? 3 : D.set.top, fine = this.lite ? 2.4 : this.slim ? 2.1 : 1.35, quad = this.slim ? 14 : 8, rm = sh.rmin * 0.97, Dc = this.D, hz = Dc > rm ? Math.sqrt(Dc * Dc - rm * rm) : 0, made = 0, lum = 0, ws = 0;
    var walk = function (f, l, x, y) {
      var t = self._tile(D, f, l, x, y), v = [t.c[0] - C[0], t.c[1] - C[1], t.c[2] - C[2]], X = v[0] * R[0][0] + v[1] * R[0][1] + v[2] * R[0][2], Y = v[0] * R[1][0] + v[1] * R[1][1] + v[2] * R[1][2], Z = -(v[0] * R[2][0] + v[1] * R[2][1] + v[2] * R[2][2]), r = t.r;
      if (Z < -r || (Math.abs(X) - Z * tx) / qx > r || (Math.abs(Y) - Z * ty) / qy > r) return;
      if (hz) { var a = -(v[0] * C[0] + v[1] * C[1] + v[2] * C[2]) / Dc; if (a - r > hz * hz / Dc) { var e = Math.sqrt(Math.max(0, v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - a * a)); if (e + r * 1.1 < (a - r) * rm / hz) return; } }
      var far = Math.max(Math.hypot(v[0], v[1], v[2]) - r, self.alt * 0.7), size = t.w / 508 / (far * wpp); if (l < top && (l < foto ? size > fine : size * 508 / ROCK_Q > quad) && self._kids(D, f, l, x, y)) { for (var i = 0; i < 4; i++) walk(f, l + 1, x * 2 + (i & 1), y * 2 + (i >> 1)); return; }
      t.used = self.tick; L.push([t, size]);
    };
    for (var f = 0; f < 6; f++) walk(f, 0, 0, 0);
    this.list = L;
    // Light in the picture, for the exposure: 24 pieces of the body, the ones that are lit and in view
    for (f = 0; f < 24; f++) { var T = this._tile(D, f >> 2, 1, f & 1, (f >> 1) & 1), e0 = T.c[0] - C[0], e1 = T.c[1] - C[1], e2 = T.c[2] - C[2], dd = Math.hypot(e0, e1, e2) || 1, mm = -(e0 * T.n[0] + e1 * T.n[1] + e2 * T.n[2]) / dd, ss = T.n[0] * this.sun[0] + T.n[1] * this.sun[1] + T.n[2] * this.sun[2]; if (mm > 0.05 && ss > 0.02) { var w = mm * T.w * T.w / dd / dd; lum += Math.min(2 * ss / (ss + mm + 0.1), 1.4) * w; ws += w; } }
    var go = ws > 0 ? Math.max(0.15, Math.min(0.5 - 0.2 * Math.max(0, Math.min(1, 1 - this.alt / (sh.rmax * 0.6))), 0.21 / (lum / ws))) : 0.2; if (!(this.expo > 0) || this.snap) this.expo = go; this.expo *= Math.exp(Math.log(go / this.expo) * (1 - Math.exp(-dt * 1.6))); this.snap = false; this.U.uExpo.value = this.expo;
    L.sort(function (a, b) { return b[1] - a[1]; });
    for (var i = 0; i < Math.max(L.length, this.pool.length); i++) {
      var m = this.pool[i], q = L[i]; if (!q) { m.visible = false; continue; } if (!m) { m = this.pool[i] = new THREE.Mesh(this.uvGeo || new THREE.BufferGeometry(), this.mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.onBeforeRender = this._bind; m.view = this; this.scene.add(m); }
      var t = q[0]; m.geometry = this._geo(D, t); m.t = t; m.D = D; m.ph = this._photo(D, t, q[1], ''); m.re = D.set.rel && t.l >= D.set.rel[0] ? this._photo(D, t, q[1] * 0.8, 'r') : null; m.matrix.makeTranslation(t.c[0] - C[0], t.c[1] - C[1], t.c[2] - C[2]); m.matrixWorldNeedsUpdate = true; m.visible = true;
    }
  }
  // Called by three.js right before a square is drawn: its pieces of the maps
  _bind() {
    var t = this.t, D = this.D, V = this.view, U = V.U, n = Math.pow(2, t.l), p = this.ph, N = D.M; U.tN.value = D.face[t.f]; U.uNv.value.set((t.x / n * N + 0.5) / (N + 1), (t.y / n * N + 0.5) / (N + 1), N / n / (N + 1), 0);
    if (p) { var m = Math.pow(2, t.l - p.l), k = 508 / 512; U.tPh.value = p.T.t; U.uPh.value.set((t.x / m - p.x) * k + 2 / 512, (t.y / m - p.y) * k + 2 / 512, k / m, 1); } else { U.tPh.value = V.none; U.uPh.value.w = 0; }
    U.uW.value = t.w; U.uHem.value = t.hem; var h = this.re; if (h) { var hm = Math.pow(2, t.l - h.l); U.tH.value = h.T.t; U.uHv.value.set((t.x / hm - h.x) * 508 / 512 + 2 / 512, (t.y / hm - h.y) * 508 / 512 + 2 / 512, 508 / 512 / hm, D.set.rel[1]); U.uLift.value = t.l > 3 ? 1 : 0; } else { U.tH.value = V.none; U.uHv.value.w = 0; U.uLift.value = 0; } V._stones(D, t, U.uSt); V.mat.uniformsNeedUpdate = true;
  }
  _stones(D, t, u) { var q = t.w / ROCK_Q, r = D.set.rub, on = t.l > 2 && this.U.tR.value !== this.none, rel = D.set.rel ? 0.62 : 1; u.value.set(on && q < r * 0.075 ? D.set.rough * rel : 0, on && !this.lite && q < r * 0.0094 ? D.set.rough : 0, Math.max(0, Math.log(q * this.U.tR.value.image.width / r) / Math.LN2), 0); }
  _lift() { var t = this.t, D = this.D, V = this.view, U = V.sU, h = this.re; if (h) { var m = Math.pow(2, t.l - h.l); U.tH.value = h.T.t; U.uHv.value.set((t.x / m - h.x) * 508 / 512 + 2 / 512, (t.y / m - h.y) * 508 / 512 + 2 / 512, 508 / 512 / m, D.set.rel[1]); U.uLift.value = 1; } else { U.tH.value = V.none; U.uLift.value = 0; } V._stones(D, t, U.uSt); V.smat.uniformsNeedUpdate = true; }
  /* Shadows: the body as the Sun sees it, then again only the ground around the view */
  _shade(D) {
    var sh = D.shape, C = this.C, U = this.U, s = this.sun, X = this.X, Y = this.Y, R0 = sh.rmax * 1.01, res = this.lite ? 1024 : 2048, self = this;
    var turned = function (c) { return !c || c.id !== D.id || c.M !== D.M || c.s[0] * s[0] + c.s[1] * s[1] + c.s[2] * s[2] < (c.near ? 0.9999999 : 0.9999996); };
    this.todo = []; if (turned(this.casc[0])) this.todo.push(this.casc[0] = { id: D.id, M: D.M, s: s.slice(), X: X, Y: Y, o: [0, 0, 0], r: R0, cut: 0, top: this.lite ? 1 : 2 });
    var F = [-this.R[2][0], -this.R[2][1], -this.R[2][2]], want = null; if (this.alt < sh.rmax * 1.6) { if (!this.hitT || this.tick - this.hitT > 6 || this.fresh) { this.hitT = this.tick; this.hit = sh.ray(C, F, this.alt * 6) || { t: this.alt * 1.6 }; } var reach = Math.min(this.hit.t, this.alt * 5), foc = this.hit.p && this.hit.t < this.alt * 5 ? this.hit.p : [C[0] + F[0] * reach, C[1] + F[1] * reach, C[2] + F[2] * reach], r = Math.max(4, Math.min(sh.rmax * 0.75, reach * 1.7 + this.alt * 0.6)); want = { p: foc, r: r }; }
    var c1 = this.casc[1]; if (!want) { this.casc[1] = null; U.uC1.value.x = 0; } else { var off = c1 && c1.o ? Math.hypot(c1.o[0] - want.p[0], c1.o[1] - want.p[1], c1.o[2] - want.p[2]) : 1e9; if (turned(c1) || off > c1.r * 0.22 || want.r > c1.r * 1.02 || want.r < c1.r * 0.45 || this.fresh) this.todo.push(this.casc[1] = { near: true, id: D.id, M: D.M, s: s.slice(), X: X, Y: Y, o: want.p, r: want.r * 1.35, cut: want.r * 1.35 * (this.lite ? 0.35 : 0.16) }); }
    this.fresh = false; var c0 = this.casc[0]; c1 = this.casc[1]; U.uC0.value.set(c0.r, res, c0.r * 2 / res * 1.6 + sh.rmax * (this.lite ? 0.006 : 0.0022), 0); U.uO0.value.set(C[0], C[1], C[2]);
    if (c1) { U.uC1.value.set(c1.r, res, c1.r * 2 / res * 1.6 + 0.012, 0); U.uO1.value.set(C[0] - c1.o[0], C[1] - c1.o[1], C[2] - c1.o[2]); }
    var L = function (u, c) { u.value.set(c.X[0], c.X[1], c.X[2], c.Y[0], c.Y[1], c.Y[2], c.s[0], c.s[1], c.s[2]); }; L(U.uL0, c0); if (c1) L(U.uL1, c1);
    this.todo.forEach(function (c) { c.list = self._casters(D, c); });
  }
  _casters(D, c) {
    var L = [], self = this, top = c.top || this._deep(D), s = c.s;
    var walk = function (f, l, x, y) { var t = self._tile(D, f, l, x, y), v = [t.c[0] - c.o[0], t.c[1] - c.o[1], t.c[2] - c.o[2]], a = Math.abs(v[0] * c.X[0] + v[1] * c.X[1] + v[2] * c.X[2]), b = Math.abs(v[0] * c.Y[0] + v[1] * c.Y[1] + v[2] * c.Y[2]), z = v[0] * s[0] + v[1] * s[1] + v[2] * s[2]; if (a > c.r + t.r || b > c.r + t.r || (c.near && z < -c.r * 1.5 - t.r)) return; if (l < top && t.w > c.cut && self._kids(D, f, l, x, y)) { for (var i = 0; i < 4; i++) walk(f, l + 1, x * 2 + (i & 1), y * 2 + (i >> 1)); return; } t.used = self.tick; L.push(t); };
    for (var f = 0; f < 6; f++) walk(f, 0, 0, 0); return L;
  }
  _drawShadow(R, i, c, D) {
    var res = this.lite ? 1024 : 2048, rt = this['rt' + i]; if (!rt) { rt = this['rt' + i] = new THREE.WebGLRenderTarget(res, res, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, stencilBuffer: false }); rt.depthTexture = new THREE.DepthTexture(res, res, THREE.UnsignedIntType); rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter; }
    for (var k = 0; k < Math.max(c.list.length, this.spool.length); k++) { var m = this.spool[k], t = c.list[k]; if (!t) { m.visible = false; continue; } if (!m) { m = this.spool[k] = new THREE.Mesh(this._geo(D, t), this.smat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.onBeforeRender = this._lift; m.view = this; this.sscene.add(m); } m.geometry = this._geo(D, t); m.t = t; m.D = D; m.re = D.set.rel && t.l > 3 ? this._photo(D, t, 0.5, 'r') : null; m.matrix.makeTranslation(t.c[0] - c.o[0], t.c[1] - c.o[1], t.c[2] - c.o[2]); m.matrixWorldNeedsUpdate = true; m.visible = true; }
    this.sU.uR.value.set(c.r, this.rz); this.sU.uSx.value.fromArray(c.X); this.sU.uSy.value.fromArray(c.Y); this.sU.uSun.value.fromArray(c.s); this.sU.uEye.value.set(this.C[0] - c.o[0], this.C[1] - c.o[1], this.C[2] - c.o[2]); R.setRenderTarget(rt); R.clear(true, true, false); R.render(this.sscene, this.scam); R.setRenderTarget(null); this.U[i ? 'tS1' : 'tS0'].value = rt.depthTexture; c.list = null;
  }
  render(R) {
    if (!this.on) return; var self = this, D = this.data[this.id]; this.todo.forEach(function (c) { if (c.list) self._drawShadow(R, c.near ? 1 : 0, c, D); }); this.todo = [];
    R.clearDepth(); R.render(this.scene, this.cam);
  }
  /** Slow machine: coarser squares */
  pace(dt) { if (!this.on || this.fixed || this.slim) return; this._slow = dt > 0.038 ? (this._slow || 0) + 1 : Math.max(0, (this._slow || 0) - 2); if (this._slow > 70) this.slim = true; }
}

if (typeof window !== 'undefined') window.RockView = RockView;
