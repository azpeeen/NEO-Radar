'use strict';

const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const events = require('../src/data/events');

const router = Router();
const limit = rateLimit({ windowMs: 60e3, max: 120, standardHeaders: true, legacyHeaders: false, validate: false });      // each path may cost a request to NASA

router.get('/', (req, res) => { res.set('Cache-Control', 'public, max-age=300'); res.json(events.list()); });
router.get('/track', limit, async (req, res) => {
  const des = String(req.query.des || '').slice(0, 40);
  try { const p = await events.track(des); if (!p) return res.status(404).json({ error: 'Not in the list of close approaches' }); res.set('Cache-Control', 'public, max-age=21600'); return res.json(p); } catch (e) { return res.status(503).json({ error: 'JPL Horizons did not answer, try again shortly' }); }
});

module.exports = router;
