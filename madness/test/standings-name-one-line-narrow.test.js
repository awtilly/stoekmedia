const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* Standings on a narrow screen (320 wide: an older small phone, or a larger phone set to bigger text). A player
 * with 16 teams has 16 "alive" dots, a strip 126 wide that never gave way, and the round table has six number
 * columns; once long names were allowed to wrap, an ordinary name such as "Christopher" was cut in the middle of
 * the word there. Under 361 the dots fold into rows of eight and the round columns close up. These tests read the
 * style sheet: the layout itself was looked at in a browser. */
const css = (fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n');
const px = (rule, prop) => { const m = new RegExp(prop + ':\\s*(\\d+)px').exec(rule); return m ? Number(m[1]) : null; };
const ruleOf = (text, selector) => {
  const at = text.indexOf(selector + ' {');
  return at < 0 ? null : text.slice(at + selector.length + 2, text.indexOf('}', at));
};
const narrow = (() => {
  const m = /@media \(max-width: (\d+)px\) \{ (\.stand \.alive-dots \{[^}]*\} table\.byround \.num \{[^}]*\}) \}/.exec(css);
  return m ? { upTo: Number(m[1]), body: m[2] } : null;
})();

test('the narrow-screen rule is there and stops below the common phone width', () => {
  assert.ok(narrow, 'one media rule holds the two narrow-screen changes');
  assert.ok(narrow.upTo >= 320, 'it covers a 320 wide screen');
  assert.ok(narrow.upTo < 375, 'a 375 wide phone keeps the one row of dots');
});

test('on a narrow screen the dots fold into rows of exactly eight, set to the right', () => {
  const dot = ruleOf(css, '.alive-dots i'), strip = ruleOf(css, '.alive-dots');
  const w = px(dot, 'width'), gap = px(strip, 'gap');
  assert.ok(w > 0 && gap >= 0, 'a dot has a width and the strip a gap');
  const rule = ruleOf(narrow.body, '.stand .alive-dots');
  assert.match(rule, /flex-wrap:\s*wrap/);
  assert.match(rule, /justify-content:\s*flex-end/);
  assert.equal(px(rule, 'max-width'), 8 * w + 7 * gap, 'eight dots and their seven gaps');
});

test('the strip is one row everywhere else: the fold is only inside the narrow-screen rule', () => {
  assert.doesNotMatch(ruleOf(css, '.alive-dots'), /flex-wrap/);
  assert.equal(css.split('flex-wrap: wrap; justify-content: flex-end; max-width: 62px').length, 2);
});

test('on a narrow screen the round columns are narrower than elsewhere, and still wide enough for their headings', () => {
  const wide = px(ruleOf(css.replace(narrow.body, ''), '.byround .num'), 'width'); // the rule outside the narrow-screen one
  const tight = px(ruleOf(narrow.body, 'table.byround .num'), 'width'); // 'table.' on purpose: the rule stands above the ordinary one and has to outweigh it
  assert.ok(tight < wide, tight + ' < ' + wide);
  assert.ok(tight >= 24, 'room for "R64" at the heading size');
});

test('the page still draws at most 16 dots for a player', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  const lines = src.split(/\r?\n/).filter(l => l.includes('class="alive-dots"'));
  assert.equal(lines.length, 1, 'one place draws the dots');
  assert.match(src, /Math\.min\((?:n|maxTeams|[A-Za-z_.]+), 16\)/, 'two rows of eight hold every strip');
});
