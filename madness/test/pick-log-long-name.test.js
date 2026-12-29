// Draft page, the pick log ("Recent picks"): a long player name typed in capitals must not push the page past the
// right edge of a small phone (320 wide: 30 px of sideways scroll). The name gets a box of its own with the same
// width cap as the name in the Rosters table and wraps inside it; the cell itself keeps the one-line rule, so an
// ordinary name is drawn exactly as before.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const pages = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
const css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

// the declarations of every rule whose selector list names `sel` exactly
function decls(sel) {
  const out = [];
  for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map(s => s.trim()).includes(sel)) out.push(m[2]);
  }
  return out.join(';');
}
const NAME = 'table.log td.who .nm';

test('a long name in the pick log is capped and wraps inside its own box', () => {
  const d = decls(NAME);
  // 320 wide: 288 for the row, 40 for the pick number, 16 for the dot, 140 for the name: 92 are left for the team
  assert.match(d, /max-width:\s*calc\(100vw - 180px\)/);
  assert.match(d, /white-space:\s*normal/);
  // a box of its own is what lets the name wrap while the cell around it does not
  assert.match(d, /display:\s*inline-block/);
});

test('an ordinary name in the pick log stays on one line', () => {
  const d = decls(NAME);
  // without it the team name beside it squeezes the box down to its longest word
  assert.match(d, /(^|[;\s])width:\s*max-content/);
  // break-word, not anywhere: a word that fits under the cap stays whole
  assert.match(d, /overflow-wrap:\s*break-word/);
  assert.doesNotMatch(d, /anywhere|word-break/);
  // the dot stays on the line of the name: the cell keeps the general one-line rule
  assert.match(decls('table.list .who'), /white-space:\s*nowrap/);
  for (const sel of ['table.log td.who', 'table.log .who', '.log td.who', '.log .who']) {
    assert.doesNotMatch(decls(sel), /white-space|overflow-wrap|word-break/, sel + ' must not let the whole cell wrap');
  }
});

test('the dot sits beside a wrapped name, not under it', () => {
  assert.match(decls(NAME), /vertical-align:\s*middle/);
});

test('the pick log draws the name in the element the css points at', () => {
  assert.match(pages, /<table class="list log">/);
  const row = pages.split('<table class="list log">')[1].split('</table>')[0];
  assert.match(row, /<td class="num who">\$\{playerDot\(pl\.id\)\}<span class="nm">\$\{escapeHtml\(pl\.name\)\}<\/span><\/td>/);
  // one rule only: a second one further down could undo the cap
  assert.strictEqual(css.split(NAME + ' {').length - 1, 1);
});
