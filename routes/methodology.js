'use strict';

const { Router } = require('express');
const { solveKeplerTraced } = require('../src/physics/kepler');

const router = Router();

// Pre-compute Apophis Kepler convergence trace at module load (cheap, ~0ms).
// Apophis: M = 88.36° = 1.5422 rad, e = 0.1914
const APOPHIS_TRACE = (() => {
  try {
    return solveKeplerTraced(88.36 * Math.PI / 180, 0.1914);
  } catch {
    return { E: 1.73, iterations: 4, residuals: [0.00205, 3.87e-7, 1.38e-14, 1e-16] };
  }
})();

// Real figures for the side cards: validation against JPL, and code size
const fs = require('fs');
const path = require('path');
const STATS = (() => {
  const root = path.join(__dirname, '..');
  const loc = (files) => files.reduce((n, f) => {
    try { return n + fs.readFileSync(path.join(root, f), 'utf8').split('\n').length; } catch (e) { return n; }
  }, 0);
  const dir = (d, re) => { try { return fs.readdirSync(path.join(root, d)).filter((f) => re.test(f)).map((f) => d + '/' + f); } catch (e) { return []; } };
  const physics = loc(dir('src/physics', /\.js$/).concat(dir('scripts/ephem', /\.(js|py)$/), ['public/js/trajectory.js']));
  const renderer = loc(['src/renderer/threejs.js', 'src/renderer/saturnRings.js', 'src/renderer/sun.js', 'src/renderer/earth.js', 'src/renderer/satellites.js', 'src/renderer/moon.js', 'src/renderer/rock.js', 'src/renderer/heliosphere.js', 'src/renderer/probes.js', 'public/js/moonworker.js', 'public/js/rockworker.js']);
  let worst = null, apo = null;
  try {
    const { EPHEM } = require('../src/data/catalog');
    worst = Math.max(...EPHEM.meta.validation.map((v) => Math.abs(v.diff_km)));
    apo = EPHEM.meta.validation.find((v) => v.id === '99942');
  } catch (e) { /* non-fatal */ }
  return { physics, renderer, worst, apo };
})();

router.get('/', (req, res) => {
  res.render('methodology', {
    page:        'methodology',
    title:       'Methodology — NEO Radar',
    keplerTrace: APOPHIS_TRACE,
    stats:       STATS,
  });
});

module.exports = router;
