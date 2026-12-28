/* Solar wind worker: carries the measured wind out to the edge and traces the
 * current sheet off the main thread (src/physics/heliosphere.js).
 *   in   { type: 'init', sun, phys } | { type: 'bins', j0, v, n }
 *        { type: 'table', id, p0, nt, nr } | { type: 'sheet', id, c, nr }
 *   out  { type: 'table', id, p0, nt, nr, data (RGBA: speed, density r^2, lag), real }
 *        { type: 'sheet', id, n, aL, aS, idx } */
'use strict';
var bins = null;
self.onmessage = function (e) {
  var m = e.data, H = self.HelioPhysics;
  if (m.type === 'init') { importScripts(m.sun, m.phys); return; }
  if (m.type === 'bins') { bins = m; return; }
  try {
    if (m.type === 'table') {
      var back = 34, S = H.series(bins, m.p0 - back, Math.ceil((back + 1) * H.NT) + m.nt), T = H.spread(S, m.p0, m.nt, m.nr), d = new Float32Array(m.nt * m.nr * 4);
      for (var i = 0; i < m.nt * m.nr; i++) { d[4 * i] = T.v[i]; d[4 * i + 1] = T.q[i]; d[4 * i + 2] = T.lag[i]; }
      self.postMessage({ type: 'table', id: m.id, p0: m.p0, nt: m.nt, nr: m.nr, data: d }, [d.buffer]);
    } else if (m.type === 'sheet') {
      var s = H.sheet(H.unflat(m.c), m.nr); s.type = 'sheet'; s.id = m.id; self.postMessage(s, [s.aL.buffer, s.aS.buffer, s.idx.buffer]);
    }
  } catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); }
};
