const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Every started draft carries a number one higher than the draft before it, so a late save of the older draft is
 * told apart from the new one. A pool's first draft has no number before it and starts with 1; the tests of the
 * reset path pin that for a reset, this one for the state "Start Draft" builds. */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    if (typeof app._freshDraftState !== 'function') vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  return app;
}
const PLAYERS = [{ id: 'p1' }, { id: 'p2' }];
const TEAMS = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

test('a pool\'s first draft starts with number 1', () => {
  const app = pagesApp();
  app.S.ds = null;
  assert.equal(app._freshDraftState(PLAYERS, TEAMS, 0).epoch, 1);
  app.S.ds = { order: [], cp: 0, started: false, complete: false };
  assert.equal(app._freshDraftState(PLAYERS, TEAMS, 0).epoch, 1, 'a draft record from before the numbers counts as 0');
  app.S.ds = { order: [], cp: 0, started: false, complete: false, epoch: 0 };
  assert.equal(app._freshDraftState(PLAYERS, TEAMS, 0).epoch, 1);
});

test('a later draft is one higher than the one before it, and starts open at the first pick without a clock', () => {
  const app = pagesApp();
  app.S.ds = { order: [], cp: 0, started: false, complete: false, epoch: 3 };
  const ds = app._freshDraftState(PLAYERS, TEAMS, 0);
  assert.equal(ds.epoch, 4);
  assert.deepEqual(ds.order, ['p1', 'p2', 'p2', 'p1']);
  assert.equal(ds.cp, 0);
  assert.equal(ds.started, true);
  assert.equal(ds.complete, false);
  assert.equal(ds.pickDeadline, null);
  assert.equal(ds.timerPaused, false);
});
