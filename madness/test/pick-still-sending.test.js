const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A pick is a transaction: the screen changes when it has landed. On a slow connection nothing said it was on its
 * way; the team stayed in the list, and a tap on it (or on another team) opened the "Draft …?" dialog again, whose
 * answer was thrown away without a word. */
let pagesLoaded = false;
function pickApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  const toastEl = { textContent: '', className: 'toast' };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'toast' ? toastEl : null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = 'R';
  vm.runInThisContext('_pickInFlight = false; adminUnlocked = false;');
  const toasts = [];
  app.showToast = m => { toasts.push(m); toastEl.textContent = m; toastEl.className = 'toast show'; };
  app.updateAppBadge = () => {};
  app.replayDroppedSnapshot = () => {};
  app.getMyPlayerId = () => 'a';
  const dialogs = [];
  app.appConfirm = async (msg, o) => { dialogs.push(o.title); return true; };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  const teams = [1, 2, 3, 4].map(i => ({ id: 'k' + i, name: 'T' + i, seed: i, region: 'South' }));
  const players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }];
  const ds = { started: true, complete: false, cp: 0, epoch: 0, order: ['a', 'b', 'b', 'a'] };
  app.S.teams = teams; app.S.players = JSON.parse(JSON.stringify(players)); app.S.ds = JSON.parse(JSON.stringify(ds));
  const srv = { state: JSON.stringify({ players, teams, ds }) };
  let release = null, fail = null;
  const gate = { slow: false };
  app.db = {
    runTransaction: async fn => {
      if (gate.slow) await new Promise((res, rej) => { release = res; fail = rej; });
      return fn({ get: async () => ({ exists: true, data: () => ({ state: srv.state }) }), update: (ref, data) => { srv.state = data.state; } });
    },
    collection: () => ({ doc: () => ({}) })
  };
  return { app, toasts, dialogs, toastEl, gate, room: () => JSON.parse(srv.state), release: () => release(), fail: e => fail(e) };
}
const tick = () => new Promise(r => setImmediate(r));

test('a tap on a team while a pick is on its way is answered, and no dialog opens', async () => {
  const { app, toasts, dialogs, gate, room, release } = pickApp();
  gate.slow = true;
  const first = app.pickTeam('k1', 0, 0);
  await tick();
  await app.confirmPick('k2');
  assert.deepEqual(dialogs, [], 'no "Draft T2?" dialog whose answer would be thrown away');
  assert.match(toasts.join('|'), /still being sent/);
  release(); await first;
  assert.deepEqual(room().players.map(p => p.teamIds), [['k1'], []], 'the first pick landed, alone');
});

test('with no pick on its way the dialog opens as before, without a message', async () => {
  const { app, toasts, dialogs, room } = pickApp();
  await app.confirmPick('k2');
  await tick();
  assert.deepEqual(dialogs, ['T2']);
  assert.deepEqual(toasts, []);
  assert.deepEqual(room().players.map(p => p.teamIds), [['k2'], []]);
});

test('a pick that takes longer than a moment says it is being sent; the line goes when the pick lands', async (t) => {
  const { app, toasts, toastEl, gate, release } = pickApp();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  gate.slow = true;
  const p = app.pickTeam('k1', 0, 0);
  t.mock.timers.tick(1400);
  assert.deepEqual(toasts, [], 'not yet: a pick that lands at once shows nothing new');
  t.mock.timers.tick(200);
  assert.deepEqual(toasts, ['Sending your pick…']);
  assert.equal(toastEl.className, 'toast show');
  release(); await p;
  assert.equal(toastEl.className, 'toast', 'taken away with the pick');
});

test('a pick that lands at once shows no "Sending" line, also not later', async (t) => {
  const { app, toasts } = pickApp();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await app.pickTeam('k1', 0, 0);
  t.mock.timers.tick(5000);
  assert.deepEqual(toasts, []);
});

test('a slow pick that fails: its message replaces the "Sending" line and stays', async (t) => {
  const { app, toasts, toastEl, gate, fail } = pickApp();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  gate.slow = true;
  const p = app.pickTeam('k1', 0, 0);
  t.mock.timers.tick(1600);
  fail(new Error('unavailable')); await p;
  assert.deepEqual(toasts, ['Sending your pick…', 'Pick failed — try again']);
  assert.equal(toastEl.className, 'toast show', 'the failure message is not hidden');
});

test('once the pick has settled a tap on a team opens the dialog again', async () => {
  const { app, toasts, dialogs, gate, release } = pickApp();
  gate.slow = true;
  const first = app.pickTeam('k1', 0, 0);
  await tick();
  release(); await first;
  gate.slow = false;
  vm.runInThisContext('adminUnlocked = true;');
  await app.confirmPick('k3');
  assert.deepEqual(dialogs, ['T3']);
  assert.doesNotMatch(toasts.join('|'), /still being sent/);
});
