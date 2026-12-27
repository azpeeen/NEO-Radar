'use strict';

const path = require('path');
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const relief = require('../src/data/moon/relief');

const router = Router();
// Generous: one long flight asks for hundreds of tiles
const limit = rateLimit({ windowMs: 60e3, max: 1500, standardHeaders: true, legacyHeaders: false, validate: false });

router.get('/relief/:ppd/:y/:x', limit, async (req, res) => {
  const [ppd, y, x] = [req.params.ppd, req.params.y, req.params.x].map((v) => (/^\d{1,4}$/.test(v) ? +v : -1));
  try {
    const z = await relief.tile(ppd, y, x); if (!z) return res.status(404).end();
    res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); res.end(z);                      // the Moon does not change
  } catch (e) { res.setHeader('Cache-Control', 'no-store'); res.status(503).end(); }
});

const names = path.join(__dirname, '..', 'src', 'data', 'moon', 'names.json');
router.get('/names', (req, res) => { res.setHeader('Cache-Control', 'public, max-age=604800'); res.sendFile(names); });

module.exports = router;
