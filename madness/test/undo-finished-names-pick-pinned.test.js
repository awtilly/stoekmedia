const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Undo last pick" after a finished draft asks first and names the pick (test/undo-finished-draft-asks.test.js).
 * There the FIRST player of the list made the last pick, so a question that always named the first player would
 * have passed. Here the second player made it, and the cases where the pick can not be named, or the draft changes
 * while the question is open, are walked one by one. */
let pagesLoaded = false;
function finishedDraft() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  app.render = () => {};
  app.updateAppBadge = () => {};
  app.saveState = () => {};
  app.getMyPlayerId = () => null;
  app.roomId = null; // the offline pool: undoDraft() changes S directly
  vm.runInThisContext('adminUnlocked = true');
  const seen = { toasts: [], asked: [] };
  app.showToast = m => { seen.toasts.push(String(m)); };
  app.S.teams = [1, 2, 3, 4].map(n => ({ id: 'u' + n, name: 'Team ' + n, seed: n, region: 'South' }));
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['u1', 'u3'] }, { id: 'p2', name: 'Bo', teamIds: ['u2', 'u4'] }];
  app.S.ds = { order: ['p1', 'p2', 'p1', 'p2'], cp: 4, started: true, complete: true, timerDuration: 0, pickDeadline: null, timerPaused: false, pausedRemaining: null };
  app.S.games = [];
  app.appConfirm = async (msg, opts) => { seen.asked.push([msg, opts]); return false; };
  return { app, seen };
}
const rosters = app => JSON.stringify(app.S.players.map(p => p.teamIds || null));
const PLAIN = 'The draft is finished. Take back the last pick? The draft opens again until that pick is made again.';

test('the question names the player who made the last pick, not the first player of the list', async () => {
  const { app, seen } = finishedDraft();
  await app.undoFinishedDraft();
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.asked[0][0], 'The draft is finished. Take Team 4 back from Bo? The draft opens again until that pick is made again.');
  assert.equal(seen.asked[0][1].danger, true, 'asked as a step that is hard to take back');
});

test('the player of the last pick has left the pool: a plain question, no error', async () => {
  const { app, seen } = finishedDraft();
  app.S.players = [app.S.players[0]];
  await app.undoFinishedDraft();
  assert.equal(seen.asked[0][0], PLAIN);
});

test('a player record without a team list, or with an empty one: a plain question, no error', async () => {
  let { app, seen } = finishedDraft();
  delete app.S.players[1].teamIds;
  await app.undoFinishedDraft();
  assert.equal(seen.asked[0][0], PLAIN);
  ({ app, seen } = finishedDraft());
  app.S.players[1].teamIds = [];
  await app.undoFinishedDraft();
  assert.equal(seen.asked[0][0], PLAIN);
});

test('the team of the last pick is no longer in the team list: a plain question, no error', async () => {
  const { app, seen } = finishedDraft();
  app.S.teams = app.S.teams.filter(t => t.id !== 'u4');
  await app.undoFinishedDraft();
  assert.equal(seen.asked[0][0], PLAIN);
});

test('the draft is gone while the question is open: nothing is taken back, and the app says why', async () => {
  const { app, seen } = finishedDraft();
  app.appConfirm = async () => { app.S.ds = null; return true; };
  await app.undoFinishedDraft();
  assert.equal(seen.toasts.length, 1);
  assert.match(seen.toasts[0], /The draft just changed/);
  assert.equal(rosters(app), '[["u1","u3"],["u2","u4"]]');
});

test('the draft is open again with the same number of picks while the question is open: nothing is taken back', async () => {
  const { app, seen } = finishedDraft();
  app.appConfirm = async () => { app.S.ds = Object.assign({}, app.S.ds, { complete: false }); return true; };
  await app.undoFinishedDraft();
  assert.equal(seen.toasts.length, 1);
  assert.match(seen.toasts[0], /The draft just changed/);
  assert.equal(app.S.ds.cp, 4);
  assert.equal(rosters(app), '[["u1","u3"],["u2","u4"]]');
});
