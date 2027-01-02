'use strict';
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');

const ID = '11111111-2222-3333-4444-555555555555';
const answer = (status, body) => ({ status, json: async () => body });
const load = () => { delete require.cache[require.resolve('../routes/alerts')]; return require('../routes/alerts'); };

test('alerts: which emails pass', () => {
  const { cleanEmail } = load();
  ['a@b.co', ' davi+sky@mail.example.com ', "o'neil@example.org"].forEach((e) => assert.ok(cleanEmail(e), e));
  ['', 'a@b', 'a b@c.com', 'a@b.com, c@d.com', '<x>@y.com', 'a@-b.com', 'x'.repeat(250) + '@a.com', null, {}, ['a@b.co']].forEach((e) => assert.strictEqual(cleanEmail(e), null, String(e)));
});

test('alerts: finds the list of this site, and adds the address to it', async () => {
  process.env.HOSTINGER_API_TOKEN = 'test-token'; delete process.env.REACH_PROFILE_ID;
  const A = load(), calls = [];
  const get = async (url, o) => { calls.push([url, o]); return url.endsWith('/profiles') ? answer(200, { data: [{ status: 'active', profiles: [{ uuid: 'other', name: 'Shop' }, { uuid: ID, name: 'news.neoradar.space' }] }] }) : answer(200, { message: 'Request accepted' }); };
  assert.strictEqual(await A.subscribe('a@b.co', get), true); await A.subscribe('c@d.co', get);
  assert.deepStrictEqual(calls.map((c) => c[0].replace(/.*\/v1/, '')), ['/profiles', `/profiles/${ID}/contacts`, `/profiles/${ID}/contacts`]);
  assert.strictEqual(JSON.parse(calls[1][1].body).email, 'a@b.co');
  assert.strictEqual(calls[1][1].headers.Authorization, 'Bearer test-token');
});

test('alerts: an address already on the list is fine, a refusal is not', async () => {
  process.env.HOSTINGER_API_TOKEN = 'test-token'; process.env.REACH_PROFILE_ID = ID;
  const A = load();
  assert.strictEqual(await A.subscribe('a@b.co', async () => answer(422, { message: 'The email has already been taken.' })), true);
  await assert.rejects(A.subscribe('a@b.co', async () => answer(401, {})), /401/);
  await assert.rejects(A.subscribe('a@b.co', async () => answer(422, { message: 'The email field is invalid.' })), /422/);
  delete process.env.REACH_PROFILE_ID;
});

test('alerts: the route', async () => {
  const keep = global.fetch, sent = []; process.env.HOSTINGER_API_TOKEN = 'test-token'; process.env.REACH_PROFILE_ID = ID;
  const A = load(), app = express(); app.use('/api/alerts', A); const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/api/alerts`, post = (body, ip, type = 'application/json') => keep(url, { method: 'POST', headers: { 'Content-Type': type, 'CF-Connecting-IP': ip }, body });
  global.fetch = async (u, o) => { sent.push(JSON.parse(o.body).email); return answer(200, {}); };
  try {
    assert.strictEqual((await post('{"email":"a@b.co"}', '1.1.1.1')).status, 200);
    assert.strictEqual((await post('{"email":"nope"}', '1.1.1.2')).status, 400);
    assert.strictEqual((await post('{"email":"bot@b.co","website":"x"}', '1.1.1.3')).status, 200);     // a robot gets a yes, and nothing happens
    assert.strictEqual((await post('email=a@b.co', '1.1.1.4', 'application/x-www-form-urlencoded')).status, 415);
    assert.deepStrictEqual(sent, ['a@b.co']);
    for (let i = 0; i < 4; i++) await post('{"email":"nope"}', '1.1.1.1');
    assert.strictEqual((await post('{"email":"a@b.co"}', '1.1.1.1')).status, 429);
    assert.strictEqual((await post('{"email":"z@b.co"}', '1.1.1.9')).status, 200);                     // somebody else still can
    delete process.env.HOSTINGER_API_TOKEN; assert.strictEqual(A.enabled(), false);
    assert.strictEqual((await post('{"email":"a@b.co"}', '1.1.1.8')).status, 503);
  } finally { global.fetch = keep; delete process.env.REACH_PROFILE_ID; srv.closeAllConnections(); srv.close(); }
});
