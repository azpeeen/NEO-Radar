'use strict';

// The live Earth (src/data/live): one JSON with what exists and how old it is,
// the files it points to, lightning, and the weather at a point.

const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const earth = require('../src/data/live');

const router = Router();
// Everything else here is a small answer from memory; this one reads the disk.
// Generous, because behind a proxy all visitors can look like one address.
const limit = rateLimit({ windowMs: 60e3, max: 900, standardHeaders: true, legacyHeaders: false, validate: false });

router.get('/live', (req, res) => {
  res.set('Cache-Control', 'public, max-age=20');
  res.json(earth.live());
});

// The name carries the time of the data, so a copy never goes stale
router.get('/file/:name', (req, res) => {
  const p = earth.file(req.params.name);
  if (!p) return res.status(404).json({ error: 'No such file' });
  res.set('Cache-Control', 'public, max-age=86400, immutable');
  return res.sendFile(p, { dotfiles: 'allow', cacheControl: false });
});

router.get('/lightning', (req, res) => {
  const after = parseInt(req.query.after, 10) || 0;
  res.set('Cache-Control', 'no-store');
  res.json(earth.lightning(after));
});

router.get('/at', limit, (req, res) => {
  const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
  if (!(lat >= -90 && lat <= 90) || !(lon >= -360 && lon <= 360)) return res.status(400).json({ error: 'Missing or invalid ?lat= and ?lon=' });
  const w = earth.at(lat, lon);
  if (!w) return res.status(503).json({ error: 'Weather not loaded yet, try again shortly' });
  res.set('Cache-Control', 'public, max-age=300');
  return res.json(w);
});

module.exports = router;
