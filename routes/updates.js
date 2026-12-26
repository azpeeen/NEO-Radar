'use strict';

const { Router } = require('express');
const { RELEASES } = require('../src/data/releases');

const router = Router();
router.get('/', (req, res) => {
  res.render('updates', { page: 'updates', releases: RELEASES });
});

// Which pop-ups a browser has dismissed, as ids joined by "~". The page keeps its
// own copy in localStorage; see public/js/whatsnew.js for why there are two.
const NAME = 'nr_updates';
const YEAR = 365 * 24 * 3600;
const known = new Set(RELEASES.map((r) => r.id));

function addSeen(cookieHeader, id) {
  const m = String(cookieHeader || '').match(new RegExp('(?:^|;\\s*)' + NAME + '=([^;]*)'));
  let had = '';
  try { had = m ? decodeURIComponent(m[1]) : ''; } catch { /* not ours: start over */ }
  return had.split('~').filter((x) => known.has(x) && x !== id).concat(id).join('~');
}

const api = Router();
api.post('/seen/:id', (req, res) => {
  if (!known.has(req.params.id)) return res.status(404).end();
  const https = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${NAME}=${encodeURIComponent(addSeen(req.headers.cookie, req.params.id))}; Path=/; Max-Age=${YEAR}; SameSite=Lax${https ? '; Secure' : ''}`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(204).end();
});

module.exports = router;
module.exports.api = api;
module.exports.addSeen = addSeen;
