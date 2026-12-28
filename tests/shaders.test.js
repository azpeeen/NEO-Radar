'use strict';
// pow() and sqrt() of a negative number are undefined in GLSL. Some graphics
// cards answer "not a number", which paints the pixel black: on 28 December 2026
// the whole Earth was black on real cards and fine on the software renderer,
// because 12.0 / 12.0 came out as 1.0000001 and the base of a pow() as -0.0000001.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'src', 'renderer');
test('shaders: a pow() or sqrt() that can go below zero is held at zero', () => {
  const bad = [];
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      // a base that starts with "1.0 -" or with a difference in brackets, and no max() around it
      if (/(?<!Math\.)\b(pow|sqrt)\(\s*(1\.0\s*-|\([^()]*\s-\s)/.test(line)) bad.push(`${f}:${i + 1} ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepStrictEqual(bad, []);
});
