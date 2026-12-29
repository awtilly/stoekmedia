// Scores tab on a wide screen (iPad, desktop): the cards stand in two or three columns. The columns had no room
// between them, so the score at the right edge of one card ran into the seed at the left edge of the card beside
// it ("102" and "12" read as "10212"), and a round note ran into the next card's status. The columns now stand
// 24 px apart; the rows stay as close as they were, and a phone (one column) is drawn as before.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

// every top-level rule (not inside @media) for exactly `sel`, in source order
function rules(sel) {
  const flat = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const out = [];
  for (const m of flat.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map(s => s.trim()).includes(sel)) out.push(m[2].trim());
  }
  return out;
}

test('the columns of the Scores grid stand apart', () => {
  const r = rules('.scores-grid');
  assert.match(r[r.length - 1], /^column-gap:\s*24px;?$/, 'the last rule for the grid sets the room between columns, and nothing else');
});

test('the rows of the Scores grid stay as close as before', () => {
  const r = rules('.scores-grid');
  const gapZero = r.findIndex(d => /(^|[;\s])gap:\s*0\s*;?$/.test(d));
  assert.ok(gapZero >= 0, 'the rule that closes the gaps is still there');
  assert.ok(gapZero < r.length - 1, 'and the column gap comes after it, so it is not reset to 0');
  assert.doesNotMatch(r.slice(gapZero + 1).join(';'), /row-gap|(^|[;\s])gap:/);
});

test('the grid still makes its own columns from the room it has', () => {
  assert.match(rules('.scores-grid')[0], /grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(340px,\s*1fr\)\)/);
});

test('a phone keeps its one column', () => {
  const media = css.match(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g) || [];
  const one = media.filter(m => /\.scores-grid\s*\{[^{}]*grid-template-columns:\s*1fr/.test(m));
  assert.ok(one.length >= 1, 'a media rule gives the grid one column on a narrow screen');
});
