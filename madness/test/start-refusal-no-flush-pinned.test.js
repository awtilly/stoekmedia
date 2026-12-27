const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Still saving your last change" sends the waiting save at once, so the next tap on Start Draft finds it in the
 * room. Only that refusal does: a start refused for any other reason (not enough players, already started, no room,
 * the connection) has nothing of this screen to hurry along and must not push this screen's copy at the room.
 * 80-pages.js is loaded once on top of the harness. */
let pagesLoaded = false;
function draftApp(answer) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const calls = { update: 0, toasts: [], flushed: 0 };
  app.roomId = 'R';
  app.showToast = m => calls.toasts.push(m);
  app.requireAdmin = async () => true;
  app.saveState = () => {};
  app.render = () => {};
  app.flushFirestoreWrite = () => { calls.flushed++; };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  app.db = {
    runTransaction: async fn => {
      if (answer.fails) throw answer.fails; // the transaction itself fails (no connection, refused by the server)
      return fn({
        get: async () => ({ exists: answer.state !== null, data: () => ({ state: JSON.stringify(answer.state) }) }),
        update: () => { calls.update++; }
      });
    },
    collection: () => ({ doc: () => ({}) })
  };
  return { app, calls };
}

const players = ids => ids.map(id => ({ id, name: 'N' + id, teamIds: [] }));
const fourTeams = () => [1, 2, 3, 4].map(i => ({ id: 't' + i, name: 'T' + i, seed: i, region: 'South' }));
function screen(app, ids) {
  app.S.players = players(ids);
  app.S.teams = fourTeams();
  app.S.draftClockDuration = 0;
  app.S.ds = { started: false, order: [], cp: 0 };
}
const quiet = async fn => { const w = console.warn; console.warn = () => {}; try { await fn(); } finally { console.warn = w; } };

test('control: "Still saving" sends the waiting save now', async () => {
  const { app, calls } = draftApp({ state: { players: players(['f1a', 'f1b']), teams: fourTeams(), ds: { started: false } } });
  screen(app, ['f1a', 'f1b', 'f1c']); // f1c was added here a moment ago and is not in the room yet
  await app.startDraft();
  assert.equal(calls.update, 0);
  assert.match(calls.toasts.join('|'), /Still saving your last change/);
  assert.equal(calls.flushed, 1);
});

test('"Need 2+ players" does not send this screen\'s copy to the room', async () => {
  const { app, calls } = draftApp({ state: { players: players(['f2a']), teams: fourTeams(), ds: { started: false } } });
  screen(app, ['f2a']);
  await app.startDraft();
  assert.equal(calls.update, 0);
  assert.match(calls.toasts.join('|'), /Need 2\+ players/);
  assert.equal(calls.flushed, 0);
});

test('"already started on another device" does not send this screen\'s copy to the room', async () => {
  const { app, calls } = draftApp({ state: { players: players(['f3a', 'f3b']), teams: fourTeams(), ds: { started: true, order: ['f3a', 'f3b', 'f3b', 'f3a'], cp: 1 } } });
  screen(app, ['f3a', 'f3b']);
  await app.startDraft();
  assert.equal(calls.update, 0);
  assert.match(calls.toasts.join('|'), /already started on another device/);
  assert.equal(calls.flushed, 0);
});

test('"Room not found" does not send anything', async () => {
  const { app, calls } = draftApp({ state: null });
  screen(app, ['f4a', 'f4b']);
  await app.startDraft();
  assert.equal(calls.update, 0);
  assert.match(calls.toasts.join('|'), /Room not found/);
  assert.equal(calls.flushed, 0);
});

test('a start that fails on the connection says "try again" and does not send anything', async () => {
  const { app, calls } = draftApp({ fails: new Error('unavailable') });
  screen(app, ['f5a', 'f5b']);
  await quiet(() => app.startDraft());
  assert.equal(calls.update, 0);
  assert.match(calls.toasts.join('|'), /Start failed/);
  assert.equal(calls.flushed, 0);
});

test('a failure with a code of its own (the server refused) does not count as "Still saving"', async () => {
  const { app, calls } = draftApp({ fails: { code: 'permission-denied' } });
  screen(app, ['f6a', 'f6b']);
  await quiet(() => app.startDraft());
  assert.match(calls.toasts.join('|'), /Start failed/);
  assert.equal(calls.flushed, 0);
});
