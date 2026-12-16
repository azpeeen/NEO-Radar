/* Magnetic field worker: keeps field-line integration off the main thread.
 *
 * Messages in:
 *   { type: 'init', url }            load the physics (/js/magphysics.js?v=…)
 *   { type: 'solve', id, params }    params: see buildModel() in
 *                                    src/physics/magnetosphere.js
 * Messages out (typed arrays are transferred, not copied):
 *   { type: 'lines', id, data }      field lines, boundary meshes, numbers
 *   { type: 'products', id, data }   auroral ovals, dip poles, surface field
 *   { type: 'error', id, message }
 * A solve the page has already superseded is skipped before its products. */
'use strict';

var latest = 0;

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === 'init') {
    importScripts(m.url);
    return;
  }
  if (m.type !== 'solve') return;
  latest = m.id;
  try {
    var res = NEOMag.solve(m.params);
    var L = res.lines;
    var lines = { nv: L.nv, count: L.count, pos: L.pos, bmag: L.bmag, kind: L.kind, dir: L.dir, alpha: L.alpha, feet: L.feet };
    var data = { key: res.key, jdTT: res.jdTT, W: res.W, spin: res.spin, uN: res.uN,
                 lines: lines, meshes: res.meshes || null, numbers: res.numbers,
                 disc: res.disc || null, torus: res.torus || null };
    var transfer = [L.pos.buffer, L.bmag.buffer, L.kind.buffer, L.dir.buffer, L.alpha.buffer];
    if (res.meshes) transfer.push(res.meshes.mp.pos.buffer, res.meshes.mp.uv.buffer, res.meshes.bs.pos.buffer, res.meshes.bs.uv.buffer);
    self.postMessage({ type: 'lines', id: m.id, data: data }, transfer);

    // A newer request is queued behind this one: let it run instead
    setTimeout(function () {
      if (latest !== m.id) return;
      var pr = NEOMag.products(res);
      var out = { key: res.key, numbers: pr.numbers, auroraColor: NEOMag.BODIES[res.key].aurora ? NEOMag.BODIES[res.key].aurora.color : null, aurora: null };
      if (pr.aurora) {
        out.aurora = {};
        ['north', 'south'].forEach(function (h) {
          var a = pr.aurora[h];
          if (a) out.aurora[h] = { pole: a.pole, eq: a.eq, lum: a.lum };
        });
      }
      self.postMessage({ type: 'products', id: m.id, data: out });
    }, 0);
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String(err && err.stack || err) });
  }
};
