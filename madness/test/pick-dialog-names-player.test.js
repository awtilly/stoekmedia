const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* An unlocked commissioner may pick for whoever is on the clock. The "Draft …?" dialog named only the team, so a tap
 * that landed just after that player's own pick (or the auto-pick) asked about a team for the NEXT player without
 * saying so. A pick made for somebody else names them; a pick on your own turn reads as before. */
let pagesLoaded = false;
function dialogApp({ me, admin, cp }) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = 'R';
  vm.runInThisContext('_pickInFlight = false; adminUnlocked = ' + (admin ? 'true' : 'false') + ';');
  app.showToast = () => {};
  app.getMyPlayerId = () => me;
  const dialogs = [];
  app.appConfirm = async (msg, o) => { dialogs.push({ msg, title: o.title, button: o.confirmLabel }); return false; };
  app.S.teams = [1, 2, 3, 4].map(i => ({ id: 'k' + i, name: 'T' + i, seed: i, region: 'South' }));
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob <b>', teamIds: [] }, { id: 'c', name: 'Cat', teamIds: [] }];
  app.S.ds = { started: true, complete: false, cp, epoch: 0, order: ['a', 'b', 'c', 'c', 'b', 'a'] };
  return { app, dialogs };
}

test('a pick on your own turn asks about the team only, as before', async () => {
  const { app, dialogs } = dialogApp({ me: 'a', admin: false, cp: 0 });
  await app.confirmPick('k1');
  assert.deepEqual(dialogs, [{ msg: '1 seed · South', title: 'T1', button: 'Draft T1' }]);
});

test('the commissioner on their own turn gets the same dialog as any player', async () => {
  const { app, dialogs } = dialogApp({ me: 'a', admin: true, cp: 0 });
  await app.confirmPick('k1');
  assert.equal(dialogs[0].title, 'T1');
});

test('a commissioner pick for the player on the clock names that player', async () => {
  const { app, dialogs } = dialogApp({ me: 'a', admin: true, cp: 2 });
  await app.confirmPick('k2');
  assert.equal(dialogs[0].title, 'T2 for Cat');
  assert.equal(dialogs[0].button, 'Draft T2', 'the button keeps its text');
});

test('when the turn moved on before the tap, the dialog names the player the pick would now go to', async () => {
  const { app, dialogs } = dialogApp({ me: 'a', admin: true, cp: 1 });
  await app.confirmPick('k1');
  assert.equal(dialogs[0].title, 'T1 for Bob <b>', 'plain text: the dialog escapes it');
  app.S.players[1].teamIds.push('k1'); app.S.ds.cp = 2; // Bob's own pick arrives first
  await app.confirmPick('k2');
  assert.equal(dialogs[1].title, 'T2 for Cat');
});

test('a commissioner who is not a player always sees who the pick is for', async () => {
  const { app, dialogs } = dialogApp({ me: null, admin: true, cp: 0 });
  await app.confirmPick('k3');
  assert.equal(dialogs[0].title, 'T3 for Ann');
});
