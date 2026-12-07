const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The draft page keeps how far it was scrolled over a redraw, but every pick takes a row out of the list of available
 * teams. When that row was above the ones on screen, each team moved up one row under the finger: a tap aimed at
 * one team asked about its neighbour. render() now notes the first rows on screen and, after the redraw, moves the
 * list so that the first of them still in the list stands where it stood. */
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
// A scroll box whose top edge is 100 px down the screen; rows are 50 px high and start 200 px into the content.
function fakeList(ids, scrollTop) {
  const box = {
    scrollTop,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: sel => (sel === 'tr[data-t]' ? ids.map((id, i) => ({ dataset: { t: id }, getBoundingClientRect: () => ({ top: 100 + 200 + i * 50 - box.scrollTop }) })) : [])
  };
  return box;
}
const TEAMS = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 't13', 't14'];

test('nothing is noted for a page that is not scrolled, has no list, or is not there', () => {
  const app = pagesApp();
  assert.equal(app.draftListKeep(null), null);
  assert.equal(app.draftListKeep(fakeList(TEAMS, 0)), null);
  assert.equal(app.draftListKeep(fakeList([], 300)), null);
});

test('the first rows on screen are noted with where they stand', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 320)); // rows t1..t3 start above the top edge (t3 is cut by it)
  assert.equal(kept.length, 8);
  assert.deepEqual(kept[0], { id: 't4', y: 30 });
  assert.deepEqual(kept[1], { id: 't5', y: 80 });
});

test('a pick above the rows on screen: the list is moved so the same teams stand where they stood', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 320));
  const drawn = fakeList(TEAMS.filter(id => id !== 't1'), 320); // the redraw put the old scroll position back
  app.draftListRestore(drawn, kept);
  assert.equal(drawn.scrollTop, 270, 'one row up');
  assert.deepEqual(app.draftListKeep(drawn)[0], { id: 't4', y: 30 }, 't4 is where it was');
});

test('a pick below the rows on screen, or no pick at all, moves nothing', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 320));
  const below = fakeList(TEAMS.filter(id => id !== 't14'), 320);
  app.draftListRestore(below, kept);
  assert.equal(below.scrollTop, 320);
  const same = fakeList(TEAMS, 320);
  app.draftListRestore(same, kept);
  assert.equal(same.scrollTop, 320);
});

test('when the first row on screen is the team that was picked, the next one keeps its place', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 320));
  const drawn = fakeList(TEAMS.filter(id => id !== 't4' && id !== 't2'), 320);
  app.draftListRestore(drawn, kept);
  assert.deepEqual(app.draftListKeep(drawn).find(k => k.id === 't5'), { id: 't5', y: 80 });
});

test('a redraw with none of the noted teams (another filter, another tab) is left alone', () => {
  const app = pagesApp();
  const kept = app.draftListKeep(fakeList(TEAMS, 320));
  const other = fakeList(['x1', 'x2'], 320);
  app.draftListRestore(other, kept);
  assert.equal(other.scrollTop, 320);
  app.draftListRestore(null, kept);
  app.draftListRestore(fakeList([], 320), null);
});

test('the rows of the list carry the team id the redraw looks for', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  assert.match(src, /<table class="list">\$\{av\.map\(t => `<tr data-t="\$\{escapeHtml\(t\.id\)\}"/);
  assert.match(src, /const _draftKeep = draftListKeep\(draftListScroller\(_scrollEl\)\);/);
  assert.match(src, /if\(_draftKeep\) draftListRestore\(draftListScroller\(document\.querySelector\('\.content-scroll'\)\), _draftKeep\);/);
});

test('on a phone the content box is what scrolls; on a wide screen it is the page', () => {
  const app = pagesApp();
  const page = fakeList(TEAMS, 320);
  app.document.scrollingElement = page;
  const phoneBox = { scrollHeight: 3000, clientHeight: 600 }, wideBox = { scrollHeight: 3000, clientHeight: 3000 };
  assert.equal(app.draftListScroller(phoneBox), phoneBox);
  assert.equal(app.draftListScroller(wideBox), page);
  assert.equal(app.draftListScroller(null), page);
  delete app.document.scrollingElement;
  assert.equal(app.draftListScroller(wideBox), null, 'no page to scroll: nothing is noted');
  assert.equal(app.draftListKeep(null), null);
});

test('when the page scrolls, the rows are measured from the top of the window', () => {
  const app = pagesApp();
  // the page element itself moves with the scrolling, so its own top edge must not be the measure
  const page = fakeList(TEAMS, 320);
  page.getBoundingClientRect = () => ({ top: -page.scrollTop });
  app.document.scrollingElement = page;
  const kept = app.draftListKeep(page);
  assert.deepEqual(kept[0], { id: 't2', y: 30 }, 't1 is 20 px above the window, t2 is the first row on screen');
  const drawn = fakeList(TEAMS.filter(id => id !== 't1'), 320);
  drawn.getBoundingClientRect = () => ({ top: -drawn.scrollTop });
  app.document.scrollingElement = drawn;
  app.draftListRestore(drawn, kept);
  assert.deepEqual(app.draftListKeep(drawn)[0], { id: 't2', y: 30 }, 't2 is where it was');
  delete app.document.scrollingElement;
  assert.equal(drawn.scrollTop, 270, 'one row up');
});
