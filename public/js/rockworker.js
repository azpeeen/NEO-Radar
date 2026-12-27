// Unpacks an asteroid's shape off the main thread: six square grids that wrap the
// body like the sides of a cube. Out go the shape itself, the map of which way the
// ground faces, and the small balls that make finding a point on it fast.
'use strict';
var FR = [[1, 0, 0], [1, 0, 0], [0, -1, 0], [-1, 0, 0], [0, 1, 0], [1, 0, 0]], FD = [[0, -1, 0], [0, 0, -1], [0, 0, -1], [0, 0, -1], [0, 0, -1], [0, 1, 0]], FN = [[0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 1, 0], [1, 0, 0], [0, 0, -1]], KEEP = {};

// Which grid continues past each edge (0 top, 1 bottom, 2 left, 3 right), and whether it runs the other way
var EDGE = (function () {
  var c = function (f, r, d) { return [0, 1, 2].map(function (k) { return FN[f][k] + r * FR[f][k] + d * FD[f][k]; }).join(); }, E = [[[-1, -1], [1, -1]], [[-1, 1], [1, 1]], [[-1, -1], [-1, 1]], [[1, -1], [1, 1]]], o = [];
  for (var f = 0; f < 6; f++) for (var e = 0; e < 4; e++) { var a = c(f, E[e][0][0], E[e][0][1]), b = c(f, E[e][1][0], E[e][1][1]); for (var g = 0; g < 6; g++) if (g !== f) for (var h = 0; h < 4; h++) { var p = c(g, E[h][0][0], E[h][0][1]), q = c(g, E[h][1][0], E[h][1][1]); if (a === p && b === q) o[f * 4 + e] = [g, h, 0]; if (a === q && b === p) o[f * 4 + e] = [g, h, 1]; } }
  return o;
})();

async function ints(url, planes, S) {
  var r = await fetch(url); if (!r.ok) throw new Error(r.status);
  var b = new Uint8Array(await r.arrayBuffer()); if (b[0] === 31 && b[1] === 139) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());      // some servers unpack .gz files on their own
  var n = planes * S * S, a = new Int32Array(n), first = b.length > 2 * n ? new Int32Array(b.buffer.slice(2 * n)) : null;      // first: where each plane starts, for a body too big for 16 bits
  for (var p = 0, k = 0; p < planes; p++) for (var j = 0; j < S; j++) for (var i = 0; i < S; i++, k++) {
    var z = b[k] | (b[n + k] << 8), d = (z >>> 1) ^ -(z & 1); a[k] = first && !i && !j ? first[p] : d + (j ? a[k - S] + (i ? a[k - 1] - a[k - S - 1] : 0) : i ? a[k - 1] : 0);
  }
  return a;
}
function dir(f, a, b, o) { var x = FN[f][0] + a * FR[f][0] + b * FD[f][0], y = FN[f][1] + a * FR[f][1] + b * FD[f][1], z = FN[f][2] + a * FR[f][2] + b * FD[f][2], l = Math.hypot(x, y, z); o[0] = x / l; o[1] = y / l; o[2] = z / l; return o; }

// Radii or x, y, z at the nodes -> positions in metres
function points(R, X, N) {
  var S = N + 1, P = new Float32Array(6 * S * S * 3), f, i, j, k = 0, o = [0, 0, 0], t = new Float64Array(S), n = S * S; for (i = 0; i < S; i++) t[i] = Math.tan((2 * i / N - 1) * Math.PI / 4);
  for (f = 0; f < 6; f++) for (j = 0; j < S; j++) for (i = 0; i < S; i++, k++) {
    if (R) { dir(f, t[i], t[j], o); P[3 * k] = o[0] * R[k]; P[3 * k + 1] = o[1] * R[k]; P[3 * k + 2] = o[2] * R[k]; } else { var q = f * 3 * n + j * S + i; P[3 * k] = X[q]; P[3 * k + 1] = X[q + n]; P[3 * k + 2] = X[q + 2 * n]; }
  }
  return P;
}
// The way the ground faces at every node, a byte per axis; across an edge it reads the next grid
function facing(P, N) {
  var S = N + 1, T = new Uint8Array(6 * S * S * 4), n = S * S, at = function (f, i, j) {
    if (i >= 0 && j >= 0 && i < S && j < S) return (f * n + j * S + i) * 3; var e = j < 0 ? 0 : j >= S ? 1 : i < 0 ? 2 : 3, k = e < 2 ? i : j, g = EDGE[f * 4 + e]; if (g[2]) k = N - k; var h = g[1]; return (g[0] * n + (h === 0 ? S + k : h === 1 ? (N - 1) * S + k : h === 2 ? k * S + 1 : k * S + N - 1)) * 3;
  };
  for (var f = 0, k = 0; f < 6; f++) for (var j = 0; j < S; j++) for (var i = 0; i < S; i++, k += 4) {
    var a = at(f, i - 1, j), b = at(f, i + 1, j), c = at(f, i, j - 1), d = at(f, i, j + 1), ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[c], vy = P[d + 1] - P[c + 1], vz = P[d + 2] - P[c + 2];
    var x = vy * uz - vz * uy, y = vz * ux - vx * uz, z = vx * uy - vy * ux, l = 127 / (Math.sqrt(x * x + y * y + z * z) || 1); T[k] = Math.round(x * l + 128); T[k + 1] = Math.round(y * l + 128); T[k + 2] = Math.round(z * l + 128); T[k + 3] = 255;
  }
  return T;
}
// One ball around every 8 x 8 squares
function balls(P, N) {
  var S = N + 1, B = N / 8, o = new Float32Array(6 * B * B * 4), k = 0;
  for (var f = 0; f < 6; f++) for (var y = 0; y < B; y++) for (var x = 0; x < B; x++, k += 4) {
    var q = function (i, j) { return (f * S * S + (y * 8 + j) * S + x * 8 + i) * 3; }, a = q(0, 0), b = q(8, 0), c = q(0, 8), d = q(8, 8), e = q(4, 4), cx = (P[a] + P[b] + P[c] + P[d] + P[e]) / 5, cy = (P[a + 1] + P[b + 1] + P[c + 1] + P[d + 1] + P[e + 1]) / 5, cz = (P[a + 2] + P[b + 2] + P[c + 2] + P[d + 2] + P[e + 2]) / 5, r = 0;
    for (var j = 0; j < 9; j++) for (var i = 0; i < 9; i++) { var g = q(i, j), t = (P[g] - cx) * (P[g] - cx) + (P[g + 1] - cy) * (P[g + 1] - cy) + (P[g + 2] - cz) * (P[g + 2] - cz); if (t > r) r = t; } o[k] = cx; o[k + 1] = cy; o[k + 2] = cz; o[k + 3] = Math.sqrt(r) * 1.001;
  }
  return o;
}

/* A square metre of rubble that repeats: stones with flat faces dropped one over the
   other, many small ones and few big ones, as on every small asteroid seen up close.
   Out: slope x, slope y, height, shade */
function rubble(n, seed) {
  var s = seed || 7, rnd = function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }, H = new Float32Array(n * n), A = new Float32Array(n * n).fill(0.5), i, k;
  for (i = 0; i < 9000; i++) {
    var r = n * 0.0065 * Math.pow(1 - rnd() * 0.9993, -1 / 2.7); r = Math.min(r, n * 0.085); if (i > 7600) r = n * (0.004 + 0.006 * rnd());
    var cx = rnd() * n, cy = rnd() * n, ax = 0.65 + 0.35 * rnd(), th = rnd() * 6.2832, c = Math.cos(th), sn = Math.sin(th), shade = 0.5 + (rnd() - 0.5) * 0.42 + (rnd() < 0.05 ? 0.3 : 0), F = [], m = 5 + Math.floor(rnd() * 5), sink = 0.15 + 0.45 * rnd();
    for (k = 0; k < m; k++) { var q = (k + rnd() * 0.7) / m * 6.2832, t = 0.35 + rnd() * 0.95; F.push([Math.cos(q) * Math.sin(t), Math.sin(q) * Math.sin(t), Math.cos(t), 0.62 + 0.3 * rnd()]); } F.push([(rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5, 1, 0.5 + 0.35 * rnd()]);
    var R = Math.ceil(r * 1.3); var x0 = Math.round(cx), y0 = Math.round(cy), base = 0, cnt = 0; for (k = 0; k < 8; k++) { var gx = ((x0 + Math.round(Math.cos(k * 0.785) * r * 0.7)) % n + n) % n, gy = ((y0 + Math.round(Math.sin(k * 0.785) * r * 0.7)) % n + n) % n; base += H[gy * n + gx]; cnt++; } base = base / cnt - r * sink * 0.5;
    for (var y = -R; y <= R; y++) for (var x = -R; x <= R; x++) {
      var u = (x * c + y * sn) / r, v = (-x * sn + y * c) / (r * ax), h = 9; for (k = 0; k < F.length; k++) { var w = (F[k][3] - F[k][0] * u - F[k][1] * v) / F[k][2]; if (w < h) h = w; } if (h <= 0 || h > 8) continue;
      var z = base + h * r * 0.8, p = ((y0 + y) % n + n) % n * n + ((x0 + x) % n + n) % n; if (z > H[p]) { H[p] = z; A[p] = shade; }
    }
  }
  var o = new Uint8Array(n * n * 4), lo = 1e9, hi = -1e9; for (i = 0; i < n * n; i++) { if (H[i] < lo) lo = H[i]; if (H[i] > hi) hi = H[i]; }
  for (var Y = 0; Y < n; Y++) for (var X = 0; X < n; X++) {
    var I = Y * n + X, dx = (H[Y * n + (X + 1) % n] - H[Y * n + (X + n - 1) % n]) / 2, dy = (H[(Y + 1) % n * n + X] - H[(Y + n - 1) % n * n + X]) / 2, g = rnd() * 0.10 - 0.05, e = function (d) { return Math.max(0, Math.min(255, Math.round(128 + 127 * Math.sign(d) * Math.sqrt(Math.min(1, Math.abs(d) / 2.5))))); };
    o[I * 4] = e(dx); o[I * 4 + 1] = e(dy); o[I * 4 + 2] = Math.round((H[I] - lo) / (hi - lo) * 255); o[I * 4 + 3] = Math.max(0, Math.min(255, Math.round((A[I] + g) * 255)));
  }
  return { a: o, h: (hi - lo) / n };
}

self.onmessage = async function (e) {
  var m = e.data, out = { id: m.id }, move = [];
  try {
    if (m.cmd === 'shape') {
      var N = m.N, S = N + 1, a = await ints(m.url, m.xyz ? 18 : 6, S), v = new Float32Array(a.length); for (var i = 0; i < a.length; i++) v[i] = a[i] * m.q; if (!m.xyz) KEEP[m.key] = v;
      var P = points(m.xyz ? null : v, m.xyz ? v : null, N), T = facing(P, N), B = balls(P, N); out.P = P; out.T = T; out.B = B; move = [P.buffer, T.buffer, B.buffer];
    } else if (m.cmd === 'fine') {
      var M = m.N * 2, W = M + 1, w = m.N + 1, d = await ints(m.url, 6, W), b = KEEP[m.key], r = new Float32Array(d.length);
      for (var f = 0, k = 0; f < 6; f++) for (var j = 0; j < W; j++) for (i = 0; i < W; i++, k++) { var I = i >> 1, J = j >> 1, p = f * w * w + J * w + I, x = i & 1, y = j & 1, g = x && y ? (b[p] + b[p + 1] + b[p + w] + b[p + w + 1]) / 4 : x ? (b[p] + b[p + 1]) / 2 : y ? (b[p] + b[p + w]) / 2 : b[p]; r[k] = g + d[k] * m.q; }
      var P2 = points(r, null, M), T2 = facing(P2, M); out.R = r; out.T = T2; move = [r.buffer, T2.buffer]; delete KEEP[m.key];
    } else if (m.cmd === 'rubble') { var z = rubble(m.n, m.seed); out.a = z.a; out.h = z.h; move = [z.a.buffer]; }
  } catch (err) { out = { id: m.id, err: String(err) }; move = []; }
  self.postMessage(out, move);
};
