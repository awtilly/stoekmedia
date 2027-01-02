const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* typed-digits-survive-redraw.test.js calls boxEditHandedIn() itself. On the page it only runs because the pages
 * file puts it on the document as a `change` listener when it loads, and no test looked at that: without the
 * listener a refused entry (letters in "Points Per Round") would stay in the box as "still being typed" over every
 * redraw. It is put on in the capture phase, so the edit counts as handed in BEFORE the box's own change handler
 * runs (the handler that saves the entry and redraws the page). */
const calls = [];
const app = createApp();
app.window = { addEventListener() {} };
app.document = { addEventListener(type, fn, opt) { calls.push({ type, fn, opt }); }, querySelector() { return null; }, getElementById() { return null; } };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });

test('loading the pages file puts boxEditHandedIn on the document as a change listener, once, in the capture phase', () => {
  const change = calls.filter(c => c.type === 'change');
  assert.equal(change.length, 1);
  assert.equal(change[0].fn, app.boxEditHandedIn);
  assert.equal(change[0].opt, true);
});

test('the listener that was put on is the one that hands an edit in', () => {
  const change = calls.find(c => c.type === 'change');
  const box = { tagName: 'INPUT', value: 'abc', defaultValue: '1' };
  change.fn({ target: box });
  assert.equal(box.defaultValue, 'abc');
});
