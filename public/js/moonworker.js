// Unpacks the Moon's relief off the main thread: the global map once, then tiles.
// Heights leave in km. Slopes (rise per km toward east and north) are packed in a
// byte each, square root first, so gentle plains keep their detail.
'use strict';
var MR = 1737.4, D2R = Math.PI / 180, half = null;

function halves() {                                            // int16 steps of 4 m -> half float km
  half = new Uint16Array(65536); var f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (var i = 0; i < 65536; i++) half[i] = toHalf(f, u, (i > 32767 ? i - 65536 : i) * 0.004);
}
function toHalf(f, u, v) {
  f[0] = v; var x = u[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
  if (e <= 0) return e < -10 ? s : s | (((m | 0x800000) >>> (14 - e)) & 0x3ff);
  return s | (e << 10) | (m >>> 13);
}
function pack(s) { var v = Math.sqrt(Math.min(1, Math.abs(s) * 0.5)) * 127; return Math.round(128 + (s < 0 ? -v : v)); }

async function relief(url, w, h) {
  var r = await fetch(url); if (!r.ok) throw new Error(r.status);
  var b = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), n = w * h, a = new Int16Array(n), k = w / 2;
  for (var y = 0, i = 0; y < h; y++) for (var x = 0, v = 0; x < w; x++, i++) { v = (v + (b[i] | (b[n + i] << 8))) << 16 >> 16; a[y * w + (x + k) % w] = v; }      // the file starts at 0 E, the maps at 180 W
  return a;
}
function globalSlopes(a, w, h) {
  var o = new Uint8Array(w * h * 2), d = 180 / h * D2R * MR;
  for (var y = 0; y < h; y++) {
    var cp = Math.cos((90 - (y + 0.5) * 180 / h) * D2R), c = Math.max(0.01, cp) / Math.min(1, cp * cp * 1200), up = Math.max(0, y - 1) * w, dn = Math.min(h - 1, y + 1) * w, kx = 0.004 / (2 * d * c), ky = 0.004 / (2 * d);
    for (var x = 0; x < w; x++) { var i = y * w + x; o[i * 2] = pack((a[y * w + (x + 1) % w] - a[y * w + (x + w - 1) % w]) * kx); o[i * 2 + 1] = pack((a[up + x] - a[dn + x]) * ky); }
  }
  return o;
}

self.onmessage = async function (e) {
  var m = e.data;
  try {
    if (m.cmd === 'heights') {
      if (!half) halves(); var a = await relief(m.url, m.w, m.h), H = new Uint16Array(a.length); for (var i = 0; i < a.length; i++) H[i] = half[a[i] & 65535];
      var S = m.slopes ? globalSlopes(a, m.w, m.h) : null; self.postMessage({ id: m.id, a: a, H: H, S: S }, S ? [a.buffer, H.buffer, S.buffer] : [a.buffer, H.buffer]);
    } else if (m.cmd === 'slopes') {
      var s = globalSlopes(await relief(m.url, m.w, m.h), m.w, m.h); self.postMessage({ id: m.id, S: s }, [s.buffer]);
    } else {
      var r = await fetch(m.url); if (!r.ok) throw new Error(r.status);
      var buf = await r.arrayBuffer(), hd = new Float32Array(buf, 0, 2), q = new Int16Array(buf, 8), N = 240, M = 242, h = new Float32Array(N * N), T = new Uint8Array(N * N * 4), z0 = hd[0], st = hd[1] / 1000, d = MR * D2R / m.ppd;
      for (var y = 0, k = 0; y < N; y++) {
        var kx = st / (2 * d * Math.max(0.02, Math.cos((m.north - (y + 0.5) / m.ppd) * D2R))), ky = st / (2 * d);
        for (var x = 0; x < N; x++, k++) { var j = (y + 1) * M + x + 1; h[k] = z0 / 1000 + q[j] * st; T[k * 4] = pack((q[j + 1] - q[j - 1]) * kx); T[k * 4 + 1] = pack((q[j - M] - q[j + M]) * ky); T[k * 4 + 3] = 255; }
      }
      var G = h; if (m.half) { var f = new Float32Array(1), u = new Uint32Array(f.buffer); G = new Uint16Array(h.length); for (k = 0; k < h.length; k++) G[k] = toHalf(f, u, h[k]); }
      self.postMessage({ id: m.id, h: h, G: m.half ? G : null, T: T }, m.half ? [h.buffer, G.buffer, T.buffer] : [h.buffer, T.buffer]);
    }
  } catch (err) { self.postMessage({ id: m.id, err: String(err) }); }
};
