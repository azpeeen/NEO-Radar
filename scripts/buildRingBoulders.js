'use strict';
// Bakes the textures the ring close-up uses:
//   public/assets/textures/rings/boulders_n.jpg, boulders_h.jpg
//     8 boulder shapes as octahedral maps (4 x 2 tiles of 512 px): object-space
//     normal, and radius as a fraction of the largest
//   public/assets/textures/rings/rubble.jpg    tileable field of lumps (512 px),
//     sizes drawn from the same a^-3 law: R = coverage, G,B = surface tilt
//   public/assets/textures/rings/ice.jpg       tileable regolith detail
//     (512 px): R,G = tangent normal, B = brightness
//
// The shapes are a MODEL, not data: no image resolves a single ring particle.
// They follow the usual picture of what repeated collisions at millimetres per
// second would build: loose, lumpy aggregates of ice, with no impact craters.
//
//   node scripts/buildRingBoulders.js
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const DIR = path.join(__dirname, '..', 'public', 'assets', 'textures', 'rings');

function rng(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const H = new Uint32Array(1);
function hash3(x, y, z, s) {
  H[0] = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(s, 1274126177);
  H[0] = Math.imul(H[0] ^ (H[0] >>> 13), 1274126177);
  return ((H[0] ^ (H[0] >>> 16)) >>> 0) / 4294967295;
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function noise3(x, y, z, s) {                        // value noise, -1..1
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  const u = fade(x - X), v = fade(y - Y), w = fade(z - Z);
  let r = 0;
  for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    r += hash3(X + i, Y + j, Z + k, s) * (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w);
  }
  return r * 2 - 1;
}
function fbm(x, y, z, s, oct) {
  let a = 0.5, r = 0;
  for (let o = 0; o < oct; o++) { r += a * noise3(x, y, z, s + o * 17); x *= 2.03; y *= 2.01; z *= 2.05; a *= 0.5; }
  return r;
}

/* ── Boulders ─────────────────────────────────────────────────────────────── */
function makeShape(seed) {
  const R = rng(seed * 7919 + 13);
  const stretch = [1, 0.78 + 0.2 * R(), 0.66 + 0.24 * R()];
  const balls = [[0, 0, 0, 0.60]];
  const n = 16 + Math.floor(R() * 14);
  for (let i = 0; i < n; i++) {
    const z = 2 * R() - 1, p = 2 * Math.PI * R(), q = Math.sqrt(1 - z * z);
    const s = 0.14 + 0.34 * Math.pow(R(), 1.6);      // many small lumps, few big ones
    const d = 0.66 - s * 0.45 + 0.10 * R();
    balls.push([q * Math.cos(p) * d, q * Math.sin(p) * d, z * d, s]);
  }
  return function radius(dx, dy, dz) {
    // Farthest hit of the ray from the centre over the union of lumps (soft max)
    let acc = 0;
    const K = 26;
    for (const b of balls) {
      const m = dx * b[0] + dy * b[1] + dz * b[2];
      const D = m * m - (b[0] * b[0] + b[1] * b[1] + b[2] * b[2]) + b[3] * b[3];
      if (D > 0) { const t = m + Math.sqrt(D); if (t > 0) acc += Math.exp(K * t); }
    }
    let r = Math.log(acc) / K;
    r += 0.085 * fbm(dx * 3.1 + 5, dy * 3.1, dz * 3.1, seed * 31, 3);
    r += 0.050 * fbm(dx * 11, dy * 11 + 9, dz * 11, seed * 57, 3);
    r -= 0.045 * Math.pow(Math.max(0, fbm(dx * 6 + 3, dy * 6, dz * 6 - 7, seed * 91, 2)), 0.8);
    return r / Math.hypot(dx / stretch[0], dy / stretch[1], dz / stretch[2]);
  };
}
function octDir(u, v) {                              // [-1,1]^2 (wrapped past the rim) -> unit vector
  if (u > 1) { u = 2 - u; v = -v; } else if (u < -1) { u = -2 - u; v = -v; }
  if (v > 1) { v = 2 - v; u = -u; } else if (v < -1) { v = -2 - v; u = -u; }
  let x = u, y = v; const z = 1 - Math.abs(u) - Math.abs(v);
  if (z < 0) { const ox = x; x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1); y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1); }
  const l = Math.hypot(x, y, z); return [x / l, y / l, z / l];
}
async function boulders() {
  const T = 512, G = 8, COLS = 4, ROWS = 2, W = T * COLS, buf = Buffer.alloc(W * T * ROWS * 3), hgt = Buffer.alloc(W * T * ROWS);
  for (let s = 0; s < COLS * ROWS; s++) {
    const f = makeShape(s + 1), rad = new Float64Array(T * T), dirs = [];
    let max = 0;
    for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) {
      const d = octDir((i + 0.5 - G) / (T - 2 * G) * 2 - 1, (j + 0.5 - G) / (T - 2 * G) * 2 - 1);
      dirs.push(d); const r = f(d[0], d[1], d[2]); rad[j * T + i] = r; if (r > max) max = r;
    }
    const ox = (s % COLS) * T, oy = Math.floor(s / COLS) * T, e = 0.008;
    for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) {
      const d = dirs[j * T + i], r = rad[j * T + i];
      const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let e1 = [a[1] * d[2] - a[2] * d[1], a[2] * d[0] - a[0] * d[2], a[0] * d[1] - a[1] * d[0]];
      const l1 = Math.hypot(...e1); e1 = e1.map((x) => x / l1);
      const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
      const at = (t, k) => { const q = [0, 1, 2].map((c) => d[c] + t[c] * k), L = Math.hypot(...q); return f(q[0] / L, q[1] / L, q[2] / L); };
      const g1 = (at(e1, e) - at(e1, -e)) / (2 * e), g2 = (at(e2, e) - at(e2, -e)) / (2 * e);
      const N = [0, 1, 2].map((c) => d[c] * r - g1 * e1[c] - g2 * e2[c]), L = Math.hypot(...N);
      const px = (oy + j) * W + ox + i, o = px * 3;
      for (let c = 0; c < 3; c++) buf[o + c] = Math.round((N[c] / L * 0.5 + 0.5) * 255);
      hgt[px] = Math.max(1, Math.round(r / max * 255));
    }
  }
  const raw = (channels) => ({ raw: { width: W, height: T * ROWS, channels } });
  await sharp(buf, raw(3)).jpeg({ quality: 86, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(path.join(DIR, 'boulders_n.jpg'));
  await sharp(hgt, raw(1)).jpeg({ quality: 95 }).toFile(path.join(DIR, 'boulders_h.jpg'));
}

/* ── Regolith detail (tileable) ───────────────────────────────────────────── */
async function ice() {
  const S = 512, h = new Float64Array(S * S), alb = new Float64Array(S * S), R = rng(4242);
  const add = (cells, amp, soft, target) => {        // toroidal worley: packed grains
    const px = [], c = S / cells;
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) px.push([(i + R()) * c, (j + R()) * c, 0.55 + 0.45 * R()]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const ci = Math.floor(x / c), cj = Math.floor(y / c); let best = 9, bw = 1;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const p = px[((cj + j + cells) % cells) * cells + (ci + i + cells) % cells];
        let dx = Math.abs(p[0] - x), dy = Math.abs(p[1] - y); dx = Math.min(dx, S - dx); dy = Math.min(dy, S - dy);
        const d = Math.hypot(dx, dy) / (c * p[2]); if (d < best) { best = d; bw = p[2]; }
      }
      const v = Math.sqrt(Math.max(0, 1 - Math.min(1, best) ** 2));
      target[y * S + x] += amp * Math.pow(v, soft) * bw;
    }
  };
  const smooth = (period, amp, target, s) => {       // toroidal value noise
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S * period, v = y / S * period, X = Math.floor(u), Y = Math.floor(v), fu = fade(u - X), fv = fade(v - Y);
      const g = (i, j) => hash3((X + i) % period, (Y + j) % period, 7, s);
      target[y * S + x] += amp * ((g(0, 0) * (1 - fu) + g(1, 0) * fu) * (1 - fv) + (g(0, 1) * (1 - fu) + g(1, 1) * fu) * fv - 0.5);
    }
  };
  smooth(4, 9, h, 1); smooth(9, 7, h, 2); smooth(19, 4, h, 3);
  add(18, 7, 0.8, h); add(44, 3.2, 0.9, h); add(110, 1.5, 1, h);
  smooth(5, 0.30, alb, 11); smooth(13, 0.22, alb, 12); smooth(40, 0.16, alb, 13); add(60, 0.10, 1, alb);
  const buf = Buffer.alloc(S * S * 3); let m = 0; for (const v of alb) m += v; m /= alb.length;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const at = (i, j) => h[((y + j + S) % S) * S + (x + i + S) % S];
    const nx = -(at(1, 0) - at(-1, 0)) * 0.5, ny = -(at(0, 1) - at(0, -1)) * 0.5, L = Math.hypot(nx, ny, 1.35), o = (y * S + x) * 3;
    buf[o] = Math.round((nx / L * 0.5 + 0.5) * 255); buf[o + 1] = Math.round((ny / L * 0.5 + 0.5) * 255);
    buf[o + 2] = Math.max(0, Math.min(255, Math.round((0.5 + (alb[y * S + x] - m)) * 255)));
  }
  await sharp(buf, { raw: { width: S, height: S, channels: 3 } }).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toFile(path.join(DIR, 'ice.jpg'));
}

/* ── Rubble too small to draw one by one ──────────────────────────────────── */
async function rubble() {
  const S = 512, cov = new Float64Array(S * S), nx = new Float64Array(S * S), ny = new Float64Array(S * S), R = rng(777);
  const top = 22, low = 2.4, list = [];
  for (let i = 0; i < 3400; i++) list.push(1 / Math.sqrt(1 / (top * top) + R() * (1 / (low * low) - 1 / (top * top))));
  for (const a of list.sort((x, y) => x - y)) {      // big ones last, on top
    const x = R() * S, y = R() * S, p1 = 6.28 * R(), p2 = 6.28 * R(), sd = Math.floor(R() * 1e6), r = Math.ceil(a * 1.3);
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const t = Math.atan2(j, i), e = a * (1 + 0.13 * Math.sin(3 * t + p1) + 0.09 * Math.sin(5 * t + p2));
      const c = Math.max(0, Math.min(1, e - Math.hypot(i, j) + 0.5)); if (!c) continue;
      const k = ((Math.floor(y) + j + S) % S) * S + (Math.floor(x) + i + S) % S, q = 3.2 / Math.max(6, a);
      const tx = i / e * 0.92 + 0.55 * noise3(i * q, j * q, 0.5, sd), ty = j / e * 0.92 + 0.55 * noise3(i * q, j * q, 5.5, sd + 9);
      const l = Math.max(1, Math.hypot(tx, ty) / 0.96);
      cov[k] = Math.max(cov[k], c); nx[k] = nx[k] * (1 - c) + tx / l * c; ny[k] = ny[k] * (1 - c) + ty / l * c;
    }
  }
  const buf = Buffer.alloc(S * S * 3); let m = 0;
  for (let k = 0; k < S * S; k++) { m += cov[k]; buf[k * 3] = Math.round(cov[k] * 255); buf[k * 3 + 1] = Math.round((nx[k] * 0.5 + 0.5) * 255); buf[k * 3 + 2] = Math.round((ny[k] * 0.5 + 0.5) * 255); }
  console.log('rubble mean coverage', (m / (S * S)).toFixed(3));
  await sharp(buf, { raw: { width: S, height: S, channels: 3 } }).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toFile(path.join(DIR, 'rubble.jpg'));
}

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  await boulders(); await ice(); await rubble();
  for (const f of ['boulders_n.jpg', 'boulders_h.jpg', 'ice.jpg', 'rubble.jpg']) console.log(f, Math.round(fs.statSync(path.join(DIR, f)).size / 1024) + ' KB');
})();
