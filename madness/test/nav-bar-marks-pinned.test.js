const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The bar at the bottom of every page: its four buttons and their order, the first one called "Draft" until the
 * draft is over and "My Teams" after, the open page marked, and the dot that tells me it is my pick while I am
 * on another page. Read from what bottomNavHTML() draws. Also the clock text (fmtClock). */
let pagesLoaded = false;
function navApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => 'p1';
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }];
  app.S.phase = 'bracket';
  // A draft in progress, Bo on the clock (pick 2 of 4).
  app.S.ds = { order: ['p1', 'p2', 'p2', 'p1'], cp: 1, started: true, complete: false, timerDuration: 0, pickDeadline: null, timerPaused: false, pausedRemaining: null };
  return app;
}
function buttons(app) {
  const html = app.bottomNavHTML(false, false);
  const m = html.match(/^<nav class="bottom-nav">(.*)<\/nav>$/s);
  assert.ok(m, 'the bar is one nav element');
  const b = [...m[1].matchAll(/<button class="bottom-nav-btn ([^"]*)" (disabled)?\s*onclick="navigate\('([^']*)'\)">(<span class="turn-dot"><\/span>)?<svg [^>]*>.*?<\/svg><span>([^<]*)<\/span><\/button>/gs)];
  assert.equal(b.map(x => x[0]).join(''), m[1], 'nothing in the bar but its buttons');
  return b.map(x => ({ active: x[1].trim(), off: x[2] !== undefined, opens: x[3], dot: x[4] !== undefined, label: x[5] }));
}

test('four buttons in a fixed order, each opens its own page, none greyed', () => {
  const b = buttons(navApp());
  assert.deepEqual(b.map(x => [x.opens, x.label]), [['draft', 'Draft'], ['bracket', 'Bracket'], ['leaderboard', 'Standings'], ['live', 'Scores']]);
  assert.deepEqual(b.map(x => x.off), [false, false, false, false]);
});

test('the open page is marked, and only that one', () => {
  const app = navApp();
  for (const [phase, want] of [['draft', ['active', '', '', '']], ['bracket', ['', 'active', '', '']], ['leaderboard', ['', '', 'active', '']], ['live', ['', '', '', 'active']], ['settings', ['', '', '', '']]]) {
    app.S.phase = phase;
    assert.deepEqual(buttons(app).map(x => x.active), want, phase);
  }
});

test('the first button says "Draft" until the draft is over, then "My Teams"', () => {
  const app = navApp();
  const first = () => buttons(app)[0].label;
  assert.equal(first(), 'Draft');
  app.S.ds.complete = true;
  assert.equal(first(), 'My Teams');
  app.S.ds = { order: [], cp: 0, started: false, complete: false };
  assert.equal(first(), 'Draft');
  app.S.ds = null; // a pool that has no draft state yet
  assert.equal(first(), 'Draft');
  assert.deepEqual(buttons(app).slice(1).map(x => x.label), ['Bracket', 'Standings', 'Scores']);
});

test('the dot: on the Draft button, while it is my pick and I am on another page', () => {
  const app = navApp();
  const dots = () => buttons(app).map(x => x.dot);
  assert.deepEqual(dots(), [false, false, false, false]);           // Bo is on the clock
  app.S.ds.cp = 0;                                                  // my pick
  for (const phase of ['bracket', 'leaderboard', 'live', 'settings']) { app.S.phase = phase; assert.deepEqual(dots(), [true, false, false, false], phase); }
  app.S.phase = 'draft';                                            // I am looking at the draft: no dot
  assert.deepEqual(dots(), [false, false, false, false]);
  app.S.phase = 'live';
  app.S.ds.cp = 3;                                                  // my second pick, the last of the draft
  assert.deepEqual(dots(), [true, false, false, false]);
  app.S.ds.cp = 2;
  assert.deepEqual(dots(), [false, false, false, false]);
});

test('no dot before the draft starts, after it is over, or for somebody who has not joined', () => {
  const app = navApp();
  app.S.ds.cp = 0;
  assert.equal(buttons(app)[0].dot, true);
  assert.equal(app.isMyDraftTurn(), true);
  app.S.ds.started = false;
  assert.equal(buttons(app)[0].dot, false);
  assert.equal(app.isMyDraftTurn(), false);
  app.S.ds.started = true;
  app.S.ds.complete = true;
  assert.equal(buttons(app)[0].dot, false);
  assert.equal(app.isMyDraftTurn(), false);
  app.S.ds.complete = false;
  app.getMyPlayerId = () => null;
  assert.equal(buttons(app)[0].dot, false);
  assert.equal(app.isMyDraftTurn(), false);
  app.getMyPlayerId = () => 'p2';                                   // the other player: not their pick
  assert.equal(buttons(app)[0].dot, false);
  app.S.ds.cp = 4;                                                  // past the last pick
  app.getMyPlayerId = () => 'p1';
  assert.equal(app.isMyDraftTurn(), false);
  app.S.ds = null;
  assert.equal(app.isMyDraftTurn(), false);
  assert.equal(buttons(app)[0].dot, false);
});

test('the clock text: minutes, a colon, seconds with two digits', () => {
  const app = navApp();
  assert.deepEqual([0, 5, 9, 10, 59, 60, 61, 119, 120, 600, 3599].map(s => app.fmtClock(s)), ['0:00', '0:05', '0:09', '0:10', '0:59', '1:00', '1:01', '1:59', '2:00', '10:00', '59:59']);
});
