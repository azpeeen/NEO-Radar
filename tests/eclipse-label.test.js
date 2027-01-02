'use strict';
// The texts of the eclipse must not sit on each other, wherever the mouse is
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'shadowpage.js'), 'utf8');
const cut = (name) => { const i = src.indexOf('function ' + name + '('); const one = src.slice(i, src.indexOf('\n', i)); return one.trimEnd().endsWith('}') ? one : src.slice(i, src.indexOf('\n}\n', i) + 2); };
const P = new Function('W', 'H', 'hudOver', src.match(/var SW_SPOTS = .*/)[0] + '\n' + ['_swFree', '_swHit', '_swSpots'].map(cut).join('\n') + ';return { free: _swFree, hit: _swHit, spots: _swSpots };')(1536, 726, () => false);

test('eclipse: the balloon of the mouse keeps clear of the other texts', () => {
  // As measured on the page for 6 February 2027 with the visitor in São Paulo
  const tags = [[778, 187, 930, 200], [779, 254, 908, 267], [448, 215, 558, 325], [438, 331, 568, 365], [762, 226, 821, 284], [783, 317, 846, 330], [797, 291, 826, 304]]; let all = 0, near = 0, now = 0;
  for (let x = 590; x < 950; x += 7) for (let y = 140; y < 500; y += 7) {
    const S = P.spots(x, y, 29.2, 125), hit = (b) => tags.some((t) => P.hit(b, t, 0)); all++;
    if (hit(S[0])) near++; if (hit(S[P.free(tags, S, 0, 6)])) now++;
  }
  assert.ok(near > all * 0.3, 'the fixed place did cover them');
  assert.ok(now < all * 0.01, `${now} of ${all} still cover a text`);
});
test('eclipse: a text stays where it is while that place is free', () => {
  const S = P.spots(700, 300, 29.2, 125); S.forEach((s, k) => assert.strictEqual(P.free([], S, k, 6), k));
  assert.ok(P.spots(1500, 300, 29.2, 125)[P.free([], P.spots(1500, 300, 29.2, 125), 0, 6)][6] < 0, 'turns to the left at the right edge');
});
