// A long player name must wrap onto a second line instead of widening the Standings tables, the lobby's player
// row or the page title past the right edge of a phone (there is no length limit on a player name).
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
// a single word wider than its box breaks only with these; `word-break: break-word` is the form iOS 15.0 knows
function breaksLongWords(sel) {
  const d = decls(sel);
  assert.match(d, /overflow-wrap:\s*anywhere/, sel + ' overflow-wrap');
  assert.match(d, /word-break:\s*break-word/, sel + ' word-break (iOS before 15.4)');
}

test('a long name wraps in the Standings table', () => {
  breaksLongWords('table.stand td.who');
  // the general rule keeps the name cell of the other lists on one line; Standings must undo that
  assert.match(decls('table.list .who'), /white-space:\s*nowrap/);
  assert.match(decls('table.stand td.who'), /white-space:\s*normal/);
});

test('a long name wraps in the By round table', () => {
  breaksLongWords('table.byround td:nth-child(2)');
});

test('the name is still the cell the css points at', () => {
  assert.match(pages, /<table class="list stand">/);
  assert.match(pages, /<td class="who">\$\{playerDot\(s\.pid\)\}<b>\$\{escapeHtml\(s\.name\)\}<\/b>/);
  // By round: rank cell first, the name second
  assert.match(pages, /<td class="rk">\$\{medalHTML\(s\.rank, s\.tot\)\}<\/td><td><b>\$\{escapeHtml\(s\.name\)\}<\/b><\/td>/);
});

test('a long name in the lobby row wraps instead of pushing the buttons out', () => {
  const sel = '.player-row > span:nth-child(2)';
  breaksLongWords(sel);
  // a flex item never gets narrower than its longest word unless min-width is 0
  assert.match(decls(sel), /min-width:\s*0/);
  // the name is the second child of the row, after the number
  assert.match(pages, /<div class="player-row"><span class="player-num">[^<]*<\/span><span style="flex:1;/);
});

test('a long name in a page title wraps; the day arrows of the Scores title are left alone', () => {
  const sel = '.page-title > span:not(.date-nav)';
  breaksLongWords(sel);
  assert.match(decls(sel), /min-width:\s*0/);
  breaksLongWords('.page-title small');
  assert.match(pages, /<div class="page-title"><span>\$\{cp \? playerDot\(cp\.id\) \+ escapeHtml\(cp\.name\)/);
  assert.match(pages, /<div class="page-title">My Teams<small>\$\{playerDot\(myId\)\}\$\{escapeHtml\(myP\.name\)\}<\/small>/);
  assert.match(pages, /<span class="date-nav">/);
});
