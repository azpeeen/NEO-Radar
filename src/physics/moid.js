'use strict';
/**
 * moid.js  Minimum orbit intersection distance between two ellipses.
 *
 * Elements {a, e, i, node, w} in AU and degrees, same frame for both. A
 * 720 x 720 grid over the two eccentric anomalies finds every local minimum;
 * each is then polished by a shrinking pattern search to ~1e-10 AU. The
 * grid is fine enough not to miss the second minimum of crossing orbits.
 */
const D2R = Math.PI / 180;

function frame(el) {
  const i = el.i * D2R, O = el.node * D2R, w = el.w * D2R;
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(i), si = Math.sin(i);
  return {
    a: el.a, e: el.e, b: el.a * Math.sqrt(1 - el.e * el.e),
    P: [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si],
    Q: [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si],
  };
}
function point(f, E, out) {
  const x = f.a * (Math.cos(E) - f.e), y = f.b * Math.sin(E);
  out[0] = f.P[0] * x + f.Q[0] * y; out[1] = f.P[1] * x + f.Q[1] * y; out[2] = f.P[2] * x + f.Q[2] * y;
  return out;
}

function moid(el1, el2) {
  const f1 = frame(el1), f2 = frame(el2), N = 720;
  const A = new Float64Array(N * 3), B = new Float64Array(N * 3), t = [0, 0, 0];
  for (let k = 0; k < N; k++) {
    point(f1, 2 * Math.PI * k / N, t); A[k * 3] = t[0]; A[k * 3 + 1] = t[1]; A[k * 3 + 2] = t[2];
    point(f2, 2 * Math.PI * k / N, t); B[k * 3] = t[0]; B[k * 3 + 1] = t[1]; B[k * 3 + 2] = t[2];
  }
  const D = new Float64Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const dx = A[i * 3] - B[j * 3], dy = A[i * 3 + 1] - B[j * 3 + 1], dz = A[i * 3 + 2] - B[j * 3 + 2];
    D[i * N + j] = dx * dx + dy * dy + dz * dz;
  }
  const seeds = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const v = D[i * N + j];
    let isMin = true;
    for (let di = -1; di <= 1 && isMin; di++) for (let dj = -1; dj <= 1; dj++) {
      if (!di && !dj) continue;
      if (D[((i + di + N) % N) * N + ((j + dj + N) % N)] < v) { isMin = false; break; }
    }
    if (isMin) seeds.push([v, i, j]);
  }
  seeds.sort((x, y) => x[0] - y[0]);
  const p = [0, 0, 0], q = [0, 0, 0];
  const dist = (E1, E2) => { point(f1, E1, p); point(f2, E2, q); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  let best = { d: Infinity };
  for (const [, i, j] of seeds.slice(0, 6)) {
    let E1 = 2 * Math.PI * i / N, E2 = 2 * Math.PI * j / N, d = dist(E1, E2), h = 2 * Math.PI / N;
    while (h > 1e-11) {
      let moved = false;
      for (const [a, b] of [[h, 0], [-h, 0], [0, h], [0, -h], [h, h], [-h, -h], [h, -h], [-h, h]]) {
        const dn = dist(E1 + a, E2 + b);
        if (dn < d) { d = dn; E1 += a; E2 += b; moved = true; break; }
      }
      if (!moved) h *= 0.5;
    }
    if (d < best.d) best = { d, E1, E2 };
  }
  return best;
}

module.exports = { moid };
