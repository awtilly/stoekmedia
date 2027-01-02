const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The draft list keeps its place over a redraw by noting the first rows on screen (test/draft-list-stays.test.js).
 * A row that stands exactly on the top edge of the list is on screen in full and is the first one noted; the other
 * tests always had a row cut by the edge, so "on the edge" and "one pixel under it" were not told apart. */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    if (typeof app.draftListKeep !== 'function') vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  return app;
}
// A scroll box whose top edge is 100 px down the screen; rows are 50 px high and start 200 px into the content.
function fakeList(ids, scrollTop) {
  const box = {
    scrollTop,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: sel => (sel === 'tr[data-t]' ? ids.map((id, i) => ({ dataset: { t: id }, getBoundingClientRect: () => ({ top: 100 + 200 + i * 50 - box.scrollTop }) })) : [])
  };
  return box;
}
const TEAMS = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12'];

test('a row standing exactly on the top edge is the first one noted', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 250)); // t2 starts exactly at the edge, t1 is above it
  assert.deepEqual(kept[0], { id: 't2', y: 0 });
  assert.deepEqual(kept[1], { id: 't3', y: 50 });
});

test('a row one pixel above the edge is not noted, the next one is', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 251));
  assert.deepEqual(kept[0], { id: 't3', y: 49 });
});

test('the row on the edge keeps its place when a team above it is picked', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 250));
  const drawn = fakeList(TEAMS.filter(id => id !== 't1'), 250);
  app.draftListRestore(drawn, kept);
  assert.equal(drawn.scrollTop, 200);
  assert.deepEqual(app.draftListKeep(drawn)[0], { id: 't2', y: 0 });
});
