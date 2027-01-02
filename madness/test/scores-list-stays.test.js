const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The Scores list is sorted live games first, then the ones to come, then the finished ones. A game that tips off
 * or ends changes its place, and for somebody reading further down the card under their eyes jumped a card up or
 * down at a 30 s refresh. The list is now moved so that the first card on screen stands where it stood.
 *
 * The page here is a model: every card is CARD px high, one below the other; the content box starts BOX_TOP px
 * below the top of the window and shows 400 px of the list. */
const CARD = 100, BOX_TOP = 50;
let pagesLoaded = false;

function model({ wide = false } = {}) {
  const page = { scrollingElement: { scrollTop: 0 } };
  const box = { scrollTop: 0, clientHeight: 400, get scrollHeight() { return wide ? 400 : grid.children.length * CARD; }, getBoundingClientRect() { return { top: BOX_TOP }; } };
  const grid = {
    children: [],
    replaceChildren(...nodes) { this.children = nodes; },
    closest(sel) { return sel === '.content-scroll' ? box : null; },
  };
  const scrolled = () => (wide ? page.scrollingElement.scrollTop : box.scrollTop);
  const topOf = node => (wide ? 120 : BOX_TOP) + grid.children.indexOf(node) * CARD - scrolled(); // 120 = header and tabs above the list on a wide page
  const makeNode = html => { const n = { html, dataset: { gid: (/data-gid="([^"]*)"/.exec(html) || [])[1] } }; n.getBoundingClientRect = () => ({ top: topOf(n) }); return n; };
  return { page, box, grid, makeNode, scrolled, scrollTo(y) { if (wide) page.scrollingElement.scrollTop = y; else box.scrollTop = y; },
    topOfGame(id) { return topOf(grid.children.find(n => n.dataset.gid === id)); } };
}
function listApp(m) {
  const app = createApp({ phase: 'live' });
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = {
    addEventListener() {}, querySelector() { return null; }, getElementById() { return null; },
    scrollingElement: m.page.scrollingElement,
    createElement() {
      const tpl = { innerHTML: '' };
      tpl.content = { get firstElementChild() { return m.makeNode(tpl.innerHTML); } };
      return tpl;
    },
  };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_liveCardCache = new Map();');
  return app;
}
const games = ids => ids.map(id => ({ id, score: '' }));
const cardHtml = g => `<div class="score-card" data-gid="${g.id}">${g.score}</div>`;
const ids = m => m.grid.children.map(n => n.dataset.gid);
/* A list of ten games g0..g9 drawn, then scrolled. */
function drawn(opts, scrollTo) {
  const m = model(opts);
  const app = listApp(m);
  const patch = list => app.eval('patchLiveGrid')(m.grid, list, cardHtml);
  const first = games(['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9']);
  patch(first);
  m.scrollTo(scrollTo);
  return { m, patch, first };
}

test('a game further down tips off and its card goes to the top: the card being read stays where it was', () => {
  const { m, patch } = drawn({}, 250); // g3 is the first whole card on screen, 50 px below the top of the box
  assert.equal(m.topOfGame('g3'), BOX_TOP + 50);
  patch(games(['g8', 'g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g9']));
  assert.deepEqual(ids(m).slice(0, 5), ['g8', 'g0', 'g1', 'g2', 'g3'], 'the list is in its new order');
  assert.equal(m.topOfGame('g3'), BOX_TOP + 50, 'g3 stands where it stood');
  assert.equal(m.box.scrollTop, 350, 'the list was moved by the one card that came in above');
});

test('a game above ends and its card goes to the bottom: the card being read stays where it was', () => {
  const { m, patch } = drawn({}, 250);
  patch(games(['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g0']));
  assert.equal(m.topOfGame('g3'), BOX_TOP + 50);
  assert.equal(m.box.scrollTop, 150);
});

test('at the very top of the list nothing is held: a game that goes live shows there', () => {
  const { m, patch } = drawn({}, 0);
  patch(games(['g8', 'g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g9']));
  assert.equal(m.box.scrollTop, 0);
  assert.equal(m.topOfGame('g8'), BOX_TOP, 'the live game is the first card on screen');
});

test('a refresh that changes no place moves nothing, also when the card being read is drawn again with a new score', () => {
  const { m, patch, first } = drawn({}, 250);
  patch(first);
  assert.equal(m.box.scrollTop, 250);
  const before = m.grid.children[3];
  patch(first.map(g => (g.id === 'g3' ? { id: 'g3', score: '71' } : g)));
  assert.notEqual(m.grid.children[3], before, 'the card with the new score is a new card');
  assert.equal(m.box.scrollTop, 250);
  // ... and it is still the card the list is held by when another one comes in above it at the same refresh
  patch(games(['g9', 'g0', 'g1', 'g2']).concat([{ id: 'g3', score: '73' }], games(['g4', 'g5', 'g6', 'g7', 'g8'])));
  assert.equal(m.topOfGame('g3'), BOX_TOP + 50);
  assert.equal(m.box.scrollTop, 350);
});

test('the card being read is the one that moved away, or is gone: the next card on screen is held instead', () => {
  let { m, patch } = drawn({}, 250);
  patch(games(['g3', 'g0', 'g1', 'g2', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9'])); // g3 itself tipped off: it is far above now
  assert.equal(m.topOfGame('g4'), BOX_TOP + 150, 'g4, the next card on screen, stands where it stood');
  ({ m, patch } = drawn({}, 250));
  patch(games(['g9', 'g0', 'g1', 'g2', 'g4', 'g5', 'g6', 'g7', 'g8'])); // g3 is not in the list any more, g9 came in above
  assert.equal(m.topOfGame('g4'), BOX_TOP + 150);
  ({ m, patch } = drawn({}, 250));
  patch(games(['x1', 'x2', 'x3'])); // another day's games: nothing to hold on to
  assert.equal(m.box.scrollTop, 250, 'left alone');
});

test('on a wide screen the whole page scrolls: the page is moved, not the box', () => {
  const { m, patch } = drawn({ wide: true }, 250); // cards start 120 px down the page: g2 is the first one on screen, 70 px from the top
  assert.equal(m.topOfGame('g2'), 70);
  patch(games(['g8', 'g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g9']));
  assert.equal(m.topOfGame('g2'), 70);
  assert.equal(m.page.scrollingElement.scrollTop, 350);
  assert.equal(m.box.scrollTop, 0);
});

test('two columns side by side: when half the cards on screen change row and half do not, the list is left alone', () => {
  // The model for this one: two cards to a row, 100 px a row. A card taken out above moves every card one place back:
  // the left card of a row goes up to the row before, the right card stays in its row.
  const page = { scrollingElement: { scrollTop: 0 } };
  const box = { scrollTop: 0, clientHeight: 400, get scrollHeight() { return 1000; }, getBoundingClientRect() { return { top: BOX_TOP }; } };
  const grid = { children: [], replaceChildren(...nodes) { this.children = nodes; }, closest() { return box; } };
  const m = { page, makeNode(html) { const n = { html, dataset: { gid: (/data-gid="([^"]*)"/.exec(html) || [])[1] } }; n.getBoundingClientRect = () => ({ top: BOX_TOP + Math.floor(grid.children.indexOf(n) / 2) * CARD - box.scrollTop }); return n; } };
  const app = listApp(m);
  const all = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10', 'g11', 'g12', 'g13', 'g14', 'g15'];
  app.eval('patchLiveGrid')(grid, games(all), cardHtml);
  box.scrollTop = 200; // rows 2, 3 and 4 are the first on screen: g4 .. g9 are noted
  app.eval('patchLiveGrid')(grid, games(all.slice(1).concat(['g0'])), cardHtml); // g0 ended: it goes to the end
  assert.equal(box.scrollTop, 200, 'three cards moved up a row, three stayed: no move');
  box.scrollTop = 200;
  app.eval('patchLiveGrid')(grid, games(all.slice(3).concat(['g0', 'g1', 'g2'])), cardHtml); // two more ended: every card moves up one row
  assert.equal(box.scrollTop, 100, 'all of them moved up a row: the list follows');
});

test('a list drawn for the first time asks the page for no size and no place', () => {
  // render() empties the page and draws it again in one go. A size asked for in between makes the browser lay out
  // the empty page, and a wide screen (where the page itself scrolls) is back at the top for it.
  const m = model();
  const app = listApp(m);
  let asked = 0;
  const box = { get scrollTop() { asked++; return 300; }, get scrollHeight() { asked++; return 1000; }, get clientHeight() { asked++; return 400; }, getBoundingClientRect() { asked++; return { top: BOX_TOP }; } };
  Object.defineProperty(app.document, 'scrollingElement', { configurable: true, get() { asked++; return { get scrollTop() { asked++; return 300; } }; } });
  const grid = { children: [], replaceChildren(...nodes) { this.children = nodes; }, closest() { asked++; return box; } };
  app.eval('patchLiveGrid')(grid, games(['g0', 'g1', 'g2']), cardHtml);
  assert.equal(grid.children.length, 3, 'the cards are drawn');
  assert.equal(asked, 0, 'nothing was read from the page');
});

test('a page that cannot say where it is scrolled is drawn as before', () => {
  const m = model();
  const app = listApp(m);
  delete app.document.scrollingElement;
  const grid = { children: [], replaceChildren(...nodes) { this.children = nodes; } }; // no closest(): the grid of the older page tests
  app.eval('patchLiveGrid')(grid, games(['g0', 'g1']), cardHtml);
  app.eval('patchLiveGrid')(grid, games(['g1', 'g0']), cardHtml);
  assert.deepEqual(grid.children.map(n => n.dataset.gid), ['g1', 'g0']);
});
