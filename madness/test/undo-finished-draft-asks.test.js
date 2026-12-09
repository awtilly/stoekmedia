const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* My Teams page (the draft is complete): "Undo last pick" took the last pick back at one tap. The finished draft was
 * open again and one player a team short; with no draft clock it stayed open until somebody noticed. After the draft
 * the button now asks first, names the pick, and goes ahead only if the pool still shows the same finished draft. */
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
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['u1', 'u4'] }, { id: 'p2', name: 'Bo', teamIds: ['u2', 'u3'] }];
  app.S.ds = { order: ['p1', 'p2', 'p2', 'p1'], cp: 4, started: true, complete: true, timerDuration: 0, pickDeadline: null, timerPaused: false, pausedRemaining: null };
  app.S.games = [];
  return { app, seen };
}
const rosters = app => JSON.stringify(app.S.players.map(p => p.teamIds));

test('the My Teams page asks through undoFinishedDraft; the Draft tab during a draft keeps the one-tap undo', () => {
  const { app } = finishedDraft();
  const c = { innerHTML: '' };
  app.renderMyTeams(c, null);
  assert.match(c.innerHTML, /<button onclick="undoFinishedDraft\(\)" >Undo last pick<\/button>/);
  assert.doesNotMatch(c.innerHTML, /onclick="undoDraft\(\)"/);
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  assert.equal(src.split('onclick="undoDraft()"').length - 1, 0, 'no button calls undoDraft() directly');
  assert.equal(src.split('onclick="undoTapped()"').length - 1, 1, 'the Draft tab, while the draft runs, undoes at one tap through undoTapped (which drops the second tap of a double tap)');
});

test('Cancel: the question names the pick, and nothing is taken back', async () => {
  const { app, seen } = finishedDraft();
  app.appConfirm = async (msg, opts) => { seen.asked.push([msg, opts]); return false; };
  await app.undoFinishedDraft();
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.asked[0][0], 'The draft is finished. Take Team 4 back from Ann? The draft opens again until that pick is made again.');
  assert.equal(seen.asked[0][1].confirmLabel, 'Undo pick');
  assert.equal(app.S.ds.cp, 4);
  assert.equal(app.S.ds.complete, true);
  assert.equal(rosters(app), '[["u1","u4"],["u2","u3"]]');
});

test('confirmed: exactly the named pick is taken back and the draft is open again', async () => {
  const { app, seen } = finishedDraft();
  app.appConfirm = async () => true;
  await app.undoFinishedDraft();
  assert.equal(app.S.ds.cp, 3);
  assert.equal(app.S.ds.complete, false);
  assert.equal(rosters(app), '[["u1"],["u2","u3"]]');
  assert.deepEqual(seen.toasts, []);
});

test('the draft changed while the question was open (another phone took the pick back): no second pick is lost', async () => {
  const { app, seen } = finishedDraft();
  app.appConfirm = async () => {
    // what an update from the pool does to this screen while the dialog is up
    app.S.ds.cp = 3; app.S.ds.complete = false; app.S.players[0].teamIds.pop();
    return true;
  };
  await app.undoFinishedDraft();
  assert.equal(app.S.ds.cp, 3, 'still where the other phone left it');
  assert.equal(rosters(app), '[["u1"],["u2","u3"]]');
  assert.deepEqual(seen.toasts, ['The draft just changed. Check the last pick, then tap Undo again.']);
});

test('another pool was opened while the question was open: its draft is left alone', async () => {
  const { app, seen } = finishedDraft();
  let undone = 0;
  const realUndo = app.undoDraft;
  app.undoDraft = async () => { undone++; };
  app.appConfirm = async () => { app.roomId = 'OTHER1'; return true; };
  await app.undoFinishedDraft();
  app.undoDraft = realUndo;
  app.roomId = null;
  assert.equal(undone, 0);
  assert.equal(seen.toasts.length, 1);
});

test('a draft that is not complete (or has no pick): no question, the plain undo runs', async () => {
  const { app, seen } = finishedDraft();
  app.S.ds.complete = false; app.S.ds.cp = 3; app.S.players[0].teamIds.pop();
  app.appConfirm = async () => { seen.asked.push(1); return false; };
  await app.undoFinishedDraft();
  assert.equal(seen.asked.length, 0);
  assert.equal(app.S.ds.cp, 2);
  assert.equal(rosters(app), '[["u1"],["u2"]]');
});
