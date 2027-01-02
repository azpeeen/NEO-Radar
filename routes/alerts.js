'use strict';

// "Email me before big events": puts an address on the Hostinger Reach list.
// The form only shows up when HOSTINGER_API_TOKEN is set (see .env.example).
// Nothing is kept here: the address goes straight to Reach, and never to the log.

const { Router, json } = require('express');
const rateLimit = require('express-rate-limit');

const API = 'https://developers.hostinger.com/api/reach/v1';
const token = () => (process.env.HOSTINGER_API_TOKEN || '').trim();
const enabled = () => !!token();

function cleanEmail(x) {
  const s = typeof x === 'string' ? x.trim() : '';
  return s.length <= 254 && /^[^\s@<>"(),;:\\[\]]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(s) ? s : null;
}

async function call(path, options, get) {
  const r = await get(API + path, { ...options, signal: AbortSignal.timeout(8000), headers: { Authorization: 'Bearer ' + token(), Accept: 'application/json', 'Content-Type': 'application/json' } });
  return { status: r.status, body: await r.json().catch(() => null) };
}

// The list to use: REACH_PROFILE_ID, or the account's own (the one of this site, when there are several)
let _profile = null;
async function profile(get) {
  const set = (process.env.REACH_PROFILE_ID || '').trim();
  if (set) return set;
  if (_profile) return _profile;
  const { status, body } = await call('/profiles', {}, get);
  const plans = Array.isArray(body) ? body : (body && body.data) || [];
  const all = plans.filter((p) => !p.status || p.status === 'active').flatMap((p) => p.profiles || []);
  const own = all.find((p) => /neo-?\s?radar/i.test(JSON.stringify(p))) || (all.length === 1 ? all[0] : null);
  if (!own || !own.uuid) throw new Error('no Reach profile (HTTP ' + status + ', ' + all.length + ' found)');
  return (_profile = own.uuid);
}

/** true when the address is on the list, also if it already was */
async function subscribe(email, get = fetch) {
  const id = await profile(get);
  const { status, body } = await call('/profiles/' + encodeURIComponent(id) + '/contacts', { method: 'POST', body: JSON.stringify({ email, note: 'Radar form' }) }, get);
  if (status >= 200 && status < 300) return true;
  if (status === 422 && /already|exist|taken/i.test(JSON.stringify(body))) return true;
  if (status === 404) _profile = null;
  throw new Error('Reach answered HTTP ' + status);
}

// The site sits behind Cloudflare: without this, everybody would share one address
const who = (req) => String(req.headers['cf-connecting-ip'] || req.ip || '').slice(0, 64);
const perPerson = rateLimit({ windowMs: 3600e3, max: 5, keyGenerator: who, standardHeaders: true, legacyHeaders: false, validate: false, message: { error: 'Too many tries. Please wait an hour.' } });
const overall = rateLimit({ windowMs: 3600e3, max: 60, keyGenerator: () => 'all', standardHeaders: false, legacyHeaders: false, validate: false, message: { error: 'Too many people at once. Please try again later.' } });

const router = Router();
router.post('/', perPerson, overall, json({ limit: '1kb' }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!enabled()) return res.status(503).json({ error: 'Alerts are not open yet.' });
  if (!req.is('json')) return res.status(415).json({ error: 'JSON only.' });        // other sites cannot send JSON here
  const b = req.body || {};
  if (b.website) return res.json({ ok: true });                                      // a field people never see: a robot filled it
  const email = cleanEmail(b.email);
  if (!email) return res.status(400).json({ error: 'That email does not look right.' });
  try { await subscribe(email); res.json({ ok: true }); }
  catch (e) { console.warn('[alerts]', e.message); res.status(502).json({ error: 'It did not go through. Please try again in a minute.' }); }
});

module.exports = router;
module.exports.enabled = enabled;
module.exports.cleanEmail = cleanEmail;
module.exports.subscribe = subscribe;
