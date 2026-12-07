const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* An offline pool (no room) is drafted on one phone. When the pick clock ran out while the "Draft …?" dialog was
 * open, the auto-pick gave the player on the clock a team, and the answer to the dialog then gave the asked-for team
 * to the NEXT player. A pick confirmed for a turn that has passed is refused, as it already is in a room. */
let pagesLoaded = false;
function offlineDraft({ cp }) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = null;
  vm.runInThisContext('_pickInFlight = false; adminUnlocked = true;');
  const toasts = [];
  app.showToast = m => { toasts.push(m); };
  app.getMyPlayerId = () => null;
  app.stopDraftClock = () => {};
  app.render = () => {}; // loading 80-pages.js above put the real one back
  app.S.teams = [1, 2, 3, 4, 5, 6].map(i => ({ id: 'k' + i, name: 'T' + i, seed: i, region: 'South' }));
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }, { id: 'c', name: 'Cat', teamIds: [] }];
  app.S.ds = { started: true, complete: false, cp, epoch: 0, order: ['a', 'b', 'c', 'c', 'b', 'a'], timerDuration: 0, pickDeadline: null };
  return { app, toasts };
}
const teamsOf = app => app.S.players.map(p => p.teamIds.join(','));

test('an offline pick answered while its turn is still on goes to the player on the clock', async () => {
  const { app, toasts } = offlineDraft({ cp: 0 });
  app.appConfirm = async () => true;
  await app.confirmPick('k3');
  assert.deepEqual(teamsOf(app), ['k3', '', '']);
  assert.equal(app.S.ds.cp, 1);
  assert.deepEqual(toasts, []);
});

test('the clock ran out while the dialog was open: the answer does not give the team to the next player', async () => {
  const { app, toasts } = offlineDraft({ cp: 0 });
  app.appConfirm = async () => { // the auto-pick lands while the question is on the screen
    app.S.players[0].teamIds.push('k1'); app.S.ds.cp = 1;
    return true;
  };
  await app.confirmPick('k3');
  assert.deepEqual(teamsOf(app), ['k1', '', ''], 'Bob did not get the team asked about for Ann');
  assert.equal(app.S.ds.cp, 1);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /pick again/);
});

test('the same on a double turn of the snake: the second pick is not made by the old dialog', async () => {
  const { app, toasts } = offlineDraft({ cp: 2 }); // Cat picks twice in a row
  app.appConfirm = async () => { app.S.players[2].teamIds.push('k1'); app.S.ds.cp = 3; return true; };
  await app.confirmPick('k3');
  assert.deepEqual(teamsOf(app), ['', '', 'k1']);
  assert.equal(toasts.length, 1);
});

test('the next tap after the refusal picks as usual', async () => {
  const { app, toasts } = offlineDraft({ cp: 0 });
  let first = true;
  app.appConfirm = async () => { if (first) { first = false; app.S.players[0].teamIds.push('k1'); app.S.ds.cp = 1; } return true; };
  await app.confirmPick('k3');
  await app.confirmPick('k3');
  assert.deepEqual(teamsOf(app), ['k1', 'k3', '']);
  assert.equal(app.S.ds.cp, 2);
  assert.equal(toasts.length, 1);
});

test('a direct offline pick with no remembered turn (older callers) still works', async () => {
  const { app } = offlineDraft({ cp: 1 });
  await app.pickTeam('k2');
  assert.deepEqual(teamsOf(app), ['', 'k2', '']);
});
