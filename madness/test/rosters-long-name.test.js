// Draft page, "Rosters": a player name near the 24-letter limit must not push the team list past the right edge of
// a small phone (320 wide: 6 px of sideways scroll). The name gets a width cap and wraps inside its own box; the
// cell itself stays on one line, so an ordinary name looks exactly as before.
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
const NAME = 'table.rosters td.who b';

test('a long name in the Rosters table is capped and wraps inside its own box', () => {
  const d = decls(NAME);
  // the cap is the screen less the room the dot, the "you" tag and a readable team list need (about 108px for the
  // teams): a 24-letter name wraps at 320 wide and stays on one line, as before, from 375 on
  assert.match(d, /max-width:\s*calc\(100vw - 180px\)/);
  assert.match(d, /white-space:\s*normal/);
  // a box of its own is what lets the name wrap while the cell around it does not
  assert.match(d, /display:\s*inline-block/);
});

test('an ordinary name in the Rosters table stays on one line', () => {
  const d = decls(NAME);
  // without it the team list beside the name squeezes the box down to its longest word
  assert.match(d, /(^|[;\s])width:\s*max-content/);
  // break-word, not anywhere: a word that fits under the cap stays whole
  assert.match(d, /overflow-wrap:\s*break-word/);
  assert.doesNotMatch(d, /anywhere|word-break/);
  // the dot and the "you" tag stay on the line of the name: the cell keeps the general one-line rule
  assert.match(decls('table.list .who'), /white-space:\s*nowrap/);
  for (const sel of ['table.rosters td.who', 'table.rosters .who', '.rosters td.who', '.rosters .who']) {
    assert.doesNotMatch(decls(sel), /white-space|overflow-wrap|word-break/, sel + ' must not let the whole cell wrap');
  }
});

test('the dot and the "you" tag sit beside a wrapped name, not under it', () => {
  assert.match(decls(NAME), /vertical-align:\s*middle/);
});

test('the name is still the element the css points at', () => {
  assert.match(pages, /<table class="list rosters">/);
  const row = pages.split('<table class="list rosters">')[1].split('</table>')[0];
  assert.match(row, /<td class="who">\$\{playerDot\(p\.id\)\}<b>\$\{escapeHtml\(p\.name\)\}<\/b>/);
  assert.match(row, /<td class="st">/);
  // one rule only: a second one further down could undo the cap
  assert.strictEqual(css.split(NAME + ' {').length - 1, 1);
});
