const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, "Points Per Round" and the year: boxes that are drawn WITH the stored value. While the commissioner
 * was typing a new number, any change from another phone (somebody joins, a pick, a final) redrew the page and
 * the box showed the stored value again: the digits typed so far were gone (seen in a browser with real typing).
 * The redraw now keeps an edit that has not been handed in yet. Once it is handed in (Enter or leaving the box:
 * the change event) the page decides again what the box shows, so a refused or unusable entry still goes back
 * to the room's value. */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  return app;
}

test('digits typed into a box drawn with a value win over the redrawn stored value', () => {
  const app = pagesApp();
  assert.equal(app.focusedBoxValue({ id: 'rp1', value: '7', typed: true }, '1'), '7');
  assert.equal(app.focusedBoxValue({ id: 'yr', value: '202', typed: true }, '2027'), '202', 'half a year typed');
});

test('a box emptied to type a new number stays empty over a redraw', () => {
  const app = pagesApp();
  assert.equal(app.focusedBoxValue({ id: 'rp1', value: '', typed: true }, '1'), '');
});

test('a focused box nobody typed in takes the value the redraw gives it (another phone changed it)', () => {
  const app = pagesApp();
  assert.equal(app.focusedBoxValue({ id: 'rp1', value: '1', typed: false }, '3'), null);
});

test('nothing to do when the redraw already shows what was typed, or no box had the cursor', () => {
  const app = pagesApp();
  assert.equal(app.focusedBoxValue({ id: 'rp1', value: '7', typed: true }, '7'), null);
  assert.equal(app.focusedBoxValue(null, '1'), null);
});

test('a box drawn empty gets back what it held, as before (typed or not)', () => {
  const app = pagesApp();
  assert.equal(app.focusedBoxValue({ id: 'tn', value: 'Gonz', typed: true }, ''), 'Gonz');
  assert.equal(app.focusedBoxValue({ id: 'tn', value: 'Gonz', typed: false }, ''), 'Gonz');
  assert.equal(app.focusedBoxValue({ id: 'tn', value: '', typed: false }, ''), null);
});

test('handing an edit in (the change event) ends it: the next redraw shows what the page decides', () => {
  const app = pagesApp();
  const box = { tagName: 'INPUT', value: '-5', defaultValue: '1' };
  assert.equal(box.value !== box.defaultValue, true, 'while typing: an edit not handed in');
  app.boxEditHandedIn({ target: box });
  assert.equal(box.defaultValue, '-5');
  const keep = { id: 'rp1', value: box.value, typed: box.value !== box.defaultValue };
  assert.equal(keep.typed, false);
  assert.equal(app.focusedBoxValue(keep, '1'), null, 'a refused or unusable entry: the room value is shown again');
});

test('the change of something that is not a text box is left alone', () => {
  const app = pagesApp();
  const sel = { tagName: 'SELECT', value: 'West' };
  app.boxEditHandedIn({ target: sel });
  assert.equal('defaultValue' in sel, false);
  const check = { tagName: 'INPUT', value: undefined };
  app.boxEditHandedIn({ target: check });
  assert.equal('defaultValue' in check, false);
  app.boxEditHandedIn({});
  app.boxEditHandedIn(null);
});
