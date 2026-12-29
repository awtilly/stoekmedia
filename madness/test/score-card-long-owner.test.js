// Scores tab, a game card: the owner's name sits between the team name and the score. It was a one-line box that
// could not get narrower than its text, so a long owner name beside a team name with a long word pushed the score
// past the edge of the card, where it is cut off (320 wide: an 18-letter name cut the score, a 24-letter name hid
// it completely). The tag may now shrink and wrap inside the row; a tag that fits stays on one line as before.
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
const TAG = '.score-team-row .own';

test('the owner tag of a score card may get narrower than its text and wrap', () => {
  const d = decls(TAG);
  // a flex item does not shrink below its longest word unless told so
  assert.match(d, /min-width:\s*0/);
  assert.match(d, /white-space:\s*normal/);
  assert.match(d, /overflow-wrap:\s*break-word/);
});

test('a tag that fits is left alone: no width, no cap, no cut', () => {
  const d = decls(TAG);
  assert.doesNotMatch(d, /max-width|(^|[;\s])width|overflow:\s*hidden|text-overflow|flex/);
  // break-word, not anywhere: a name whose words fit stays in whole words
  assert.doesNotMatch(d, /anywhere|word-break/);
});

test('the wrap rule comes after the general one-line rule and is the only one of its kind', () => {
  const general = css.indexOf('.own {'), own = css.indexOf(TAG + ' {');
  assert.ok(general >= 0 && own > general, 'the row rule must follow `.own {` to win over its nowrap');
  assert.match(decls('.own'), /white-space:\s*nowrap/);
  assert.strictEqual(css.split(TAG + ' {').length - 1, 1);
});

test('the score card draws the owner tag inside the team row, between name and score', () => {
  assert.match(pages, /const ownerTag = pl => pl \? `<span class="own\$\{pl\.id === myId \? ' me' : ''\}">/);
  const rows = pages.match(/<span class="team-name">\$\{escapeHtml\(game\.(away|home)\.name\)\}<\/span>\$\{ownerTag\((away|home)Owner\)\}/g) || [];
  assert.strictEqual(rows.length, 2);
  // the score keeps its own room and the team name takes what is left
  assert.match(decls('.score-team-row .team-score'), /min-width:\s*44px/);
  assert.match(decls('.score-team-row .team-name'), /flex:\s*1/);
});
