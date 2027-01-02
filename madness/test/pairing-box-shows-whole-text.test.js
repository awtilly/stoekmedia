const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* Settings, "Final Four pairing": the box that shows which regions meet in the national semifinals had a fixed
 * width of 190, too narrow for any of its three choices ("South-East / Midwest-West" was drawn as
 * "South-East / Midwes"). It now takes the width of its text and never more than the row it sits in.
 * These tests read the page's source; the box itself was looked at in a browser. */
const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
const boxes = src.split(/\r?\n/).filter(l => l.includes('onchange="setFinalFourPairing(this.value)"'));

test('one box sets the Final Four pairing', () => {
  assert.equal(boxes.length, 1);
});

test('the box has no fixed width: it is as wide as its text, and never wider than its row', () => {
  const style = (/<select style="([^"]*)"/.exec(boxes[0]) || [])[1];
  assert.ok(style !== undefined, 'the box carries its own style');
  const decl = Object.fromEntries(style.split(';').filter(Boolean).map(d => d.split(':').map(s => s.trim())));
  assert.equal(decl.width, 'auto');
  assert.equal(decl['max-width'], '100%');
  assert.doesNotMatch(style, /\d+px/, 'no pixel width');
});

test('the box still lists each pairing as both semifinals', () => {
  assert.ok(/\$\{p\[0\]\[0\]\}.\$\{p\[0\]\[1\]\} \/ \$\{p\[1\]\[0\]\}.\$\{p\[1\]\[1\]\}/.test(boxes[0]));
});
