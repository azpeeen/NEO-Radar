'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { RELEASES, latest, version } = require('../src/data/releases');
const { addSeen } = require('../routes/updates');

const inPublic = (src) => fs.existsSync(path.join(__dirname, '..', 'public', src));

test('updates: ids are unique, dates go from new to old, pictures exist', () => {
  assert.strictEqual(new Set(RELEASES.map((r) => r.id)).size, RELEASES.length);
  RELEASES.forEach((r, i) => {
    assert.match(r.id, /^[\w.-]+$/);                                        // safe in the cookie, which joins ids with "~"
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    if (i) assert.ok(r.date <= RELEASES[i - 1].date, r.id);
    if (r.popup) assert.ok(r.image, r.id + ': the pop-up needs a picture');
    [r].concat(r.groups).forEach((x) => { if (x.image) assert.ok(inPublic(x.image.src), x.image.src); });
    r.groups.forEach((g) => { if (g.go) assert.match(g.go, /^(earth|iss|wind|heliosphere|voyager1|voyager2|sun|saturn|moon|earthrise|apollo11|apollo17|events|apophis2029|apophis|bennu|ryugu|itokawa|eros|nightingale|otohime|himeros|io|titan|keys)$/); });
  });
  assert.strictEqual(latest, RELEASES[0]);
  assert.ok(version);
});

test('updates: the cookie adds up what was dismissed, and drops what is not ours', () => {
  assert.strictEqual(addSeen(undefined, '4.1'), '4.1');
  assert.strictEqual(addSeen('a=1; nr_updates=4.0; b=2', '4.1'), '4.0~4.1');
  assert.strictEqual(addSeen('nr_updates=4.0~4.1', '4.1'), '4.0~4.1');
  assert.strictEqual(addSeen('nr_updates=%E0%A4%A; x=1', '4.1'), '4.1');
  assert.strictEqual(addSeen('nr_updates=<script>~4.0', '4.1'), '4.0~4.1');
});
