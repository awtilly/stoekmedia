const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The boxes that ask for a player's PIN (Add Player in the lobby, "Join as Player" for the commissioner, a seat that
 * has no PIN yet) answered Cancel, Escape or a tap outside the box with "PIN must be 4 digits", as if a wrong PIN
 * had been typed. Cancel now says nothing; an empty or a short PIN handed in with OK still gets the message. */
let pagesLoaded = false;
function lobby(answer) {
  const app = createApp();
  app.window = { addEventListener() {} };
  const box = { value: 'Di', focus() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'pn' ? box : null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = null;
  app.getMyPlayerId = () => null;
  app.render = () => {};
  app.saveState = () => {};
  vm.runInThisContext('adminUnlocked = true');
  const seen = { asked: [], toasts: [] };
  app.requireAdmin = async () => true;
  app.showToast = m => { seen.toasts.push(String(m)); };
  app.appPrompt = async (message, opts) => { seen.asked.push([String(message), opts]); return answer; };
  app.S.teams = [];
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [], pinHash: 'h1' }];
  app.S.ds = { order: [], cp: 0, started: false, complete: false };
  return { app, seen, box };
}
const names = app => app.S.players.map(p => p.name).join(',');

test('Add Player: Cancel on the PIN box adds nobody and says nothing', async () => {
  const { app, seen, box } = lobby(null);
  await app.addPlayer();
  assert.equal(seen.asked.length, 1, 'the PIN box was shown');
  assert.equal(names(app), 'Ann');
  assert.deepEqual(seen.toasts, []);
  assert.equal(box.value, 'Di', 'the typed name stays in the box');
});

test('Add Player: OK with nothing typed still says what is wrong', async () => {
  const { app, seen } = lobby('');
  await app.addPlayer();
  assert.equal(names(app), 'Ann');
  assert.deepEqual(seen.toasts, ['PIN must be 4 digits']);
});

test('Add Player: a short PIN still says what is wrong', async () => {
  const { app, seen } = lobby('12');
  await app.addPlayer();
  assert.equal(names(app), 'Ann');
  assert.deepEqual(seen.toasts, ['PIN must be 4 digits']);
});

test('the three player-PIN boxes all let Cancel pass quietly, and the PIN typed into the join form is still checked', () => {
  const auth = fs.readFileSync(path.join(__dirname, '..', 'js', '50-auth.js'), 'utf8');
  const pages = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  const quietBefore = (src, name) => {
    const lines = src.split(/\r?\n/);
    const said = lines.map((l, i) => l.includes("if(!" + name + " || ") && l.includes("showToast('PIN must be 4 digits')") ? i : -1).filter(i => i >= 0);
    return said.map(i => lines[i - 1].trim().startsWith('if(' + name + ' == null) return;'));
  };
  assert.deepEqual(quietBefore(auth, 'newPin'), [true], 'a seat without a PIN (50-auth.js)');
  assert.deepEqual(quietBefore(auth, 'pin'), [true], 'Join as Player, commissioner (50-auth.js)');
  assert.deepEqual(quietBefore(pages, 'pin'), [true], 'Add Player (80-pages.js)');
  assert.equal(auth.split("showToast('PIN must be 4 digits')").length - 1, 3, 'the join form (no box, no Cancel) keeps its own check');
});
