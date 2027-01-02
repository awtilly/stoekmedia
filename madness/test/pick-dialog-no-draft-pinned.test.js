const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The "Draft …?" dialog names the player on the clock when the pick is made for somebody else. It reads the draft
 * for that, and the lines around it allow for a pool without a draft (the pick is then sent with "no pick seen").
 * Pinned here: without a draft, or with a draft that has no order, the dialog is still asked, with the plain title,
 * and nothing throws. */
let pagesLoaded = false;
function dialogApp(ds, answer) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = 'R';
  vm.runInThisContext('_pickInFlight = false; adminUnlocked = true;');
  app.showToast = () => {};
  app.getMyPlayerId = () => 'a';
  const dialogs = [], picks = [];
  app.appConfirm = async (msg, o) => { dialogs.push({ msg, title: o.title, button: o.confirmLabel }); return answer; };
  app.pickTeam = (...args) => { picks.push(args); };
  app.S.teams = [1, 2].map(i => ({ id: 'k' + i, name: 'T' + i, seed: i, region: 'South' }));
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }];
  app.S.ds = ds;
  return { app, dialogs, picks };
}

test('without a draft the dialog is asked with the plain title and nothing throws', async () => {
  const { app, dialogs, picks } = dialogApp(null, false);
  await app.confirmPick('k1');
  assert.deepEqual(dialogs, [{ msg: '1 seed · South', title: 'T1', button: 'Draft T1' }]);
  assert.deepEqual(picks, [], 'answered no: nothing is sent');
});

test('without a draft a yes sends the pick with no pick and no draft number seen', async () => {
  const { app, dialogs, picks } = dialogApp(null, true);
  await app.confirmPick('k2');
  assert.equal(dialogs[0].title, 'T2');
  assert.deepEqual(picks, [['k2', null, null]]);
});

test('a draft without an order: the plain title, nothing throws', async () => {
  const { app, dialogs, picks } = dialogApp({ started: true, complete: false, cp: 0 }, true);
  await app.confirmPick('k1');
  assert.equal(dialogs[0].title, 'T1');
  assert.deepEqual(picks, [['k1', 0, 0]]);
});
