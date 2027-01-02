const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* What a redraw puts back (the bracket's sideways position, the team form in Settings): three edges the tests of
 * bracket-scroll-stays.test.js and team-form-survives-redraw.test.js do not reach.
 *  - a kept position without a region is never put back, also onto a bracket that has no region either;
 *  - a kept position and something on the page that is not an element: nothing happens, nothing breaks;
 *  - a list the redraw drew with its SECOND choice was drawn with a choice of its own and is left alone. */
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
const fakeWrap = (region, left) => ({ scrollLeft: left, getAttribute: (n) => (n === 'data-region' ? region : null) });
function select(options, value) {
  let v = value === undefined ? options[0] : value;
  return { tagName: 'SELECT', get value() { return v; }, set value(x) { v = options.includes(String(x)) ? String(x) : ''; }, get selectedIndex() { return options.indexOf(v); } };
}
const page = (els) => (id) => els[id] || null;

test('a kept position without a region is not put back onto a bracket without a region', () => {
  const app = pagesApp();
  for (const none of [null, undefined, '']) {
    const drawn = fakeWrap(none, 0);
    app.bracketScrollRestore(drawn, { region: none, left: 410 });
    assert.equal(drawn.scrollLeft, 0, 'region ' + JSON.stringify(none));
  }
  const kept = app.bracketScrollKeep(fakeWrap(null, 410)); // what Keep hands over for such a bracket
  assert.deepEqual(kept, { region: null, left: 410 });
  const drawn = fakeWrap(null, 0);
  app.bracketScrollRestore(drawn, kept);
  assert.equal(drawn.scrollLeft, 0);
});

test('a kept position and a page object that cannot be asked for its region: nothing happens, nothing breaks', () => {
  const app = pagesApp();
  const notAnElement = { scrollLeft: 0 };
  assert.doesNotThrow(() => app.bracketScrollRestore(notAnElement, { region: 'South', left: 410 }));
  assert.equal(notAnElement.scrollLeft, 0);
  assert.equal(app.bracketScrollKeep({ scrollLeft: 410 }), null);
});

test('a list drawn with its second choice has a choice of its own: the kept one is not put over it', () => {
  const app = pagesApp();
  const drawn = { ts: select(['1', '5', '7'], '5'), tr: select(['South', 'West', 'East'], 'West') };
  assert.equal(drawn.ts.selectedIndex, 1);
  app.teamFormRestore([{ id: 'ts', value: '7' }, { id: 'tr', value: 'East' }], page(drawn));
  assert.equal(drawn.ts.value, '5');
  assert.equal(drawn.tr.value, 'West');
});

test('a list drawn with its first choice gets the kept one, whichever place that has in the list', () => {
  const app = pagesApp();
  const drawn = { ts: select(['1', '5', '7']), tr: select(['South', 'West', 'East']) };
  app.teamFormRestore([{ id: 'ts', value: '5' }, { id: 'tr', value: 'East' }], page(drawn));
  assert.equal(drawn.ts.value, '5');
  assert.equal(drawn.tr.value, 'East');
});
