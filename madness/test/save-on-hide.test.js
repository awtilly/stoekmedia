const test = require('node:test');
const { mock } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A change waits 800 ms before it is saved to the room. An app sent to the background has its timers paused, so
 * that save waited until the app was opened again (and was lost when the app was closed instead). */
function roomApp(code) {
  const app = createApp();
  const writes = [];
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  // The save is a plain write on main and a transaction once the sync changes are in: both are recorded.
  const rec = (id, data) => { writes.push({ id, state: JSON.parse(data.state) }); };
  app.db = {
    collection: () => ({ doc: (id) => ({ id, set: (data) => { rec(id, data); return Promise.resolve(); } }) }),
    runTransaction: async (fn) => { await fn({ get: async () => ({ exists: false }), set: (ref, data) => rec(ref.id, data) }); }
  };
  vm.runInThisContext('_firestoreWriteTimer = null; _isRemoteUpdate = false; _lastSyncedState = null; _writeTimerRoom = null');
  vm.runInThisContext('if(typeof _syncBase !== "undefined"){ _syncBase = null; _sharedAtSync = null; }');
  app.roomId = code;
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }];
  return { app, writes };
}
const withTimers = fn => async () => { mock.timers.enable({ apis: ['setTimeout'] }); try { await fn(); } finally { mock.timers.reset(); } };
/** Let a transaction callback reach its write. */
const settle = () => new Promise(r => setImmediate(r));

test('a change still waiting when the app goes to the background is saved at once, and only once', withTimers(async () => {
  const { app, writes } = roomApp('AAAA');
  app.S.players[0].name = 'Anna';
  app._debouncedFirestoreWrite();
  mock.timers.tick(200);
  app.sendWaitingSaveOnHide(); await settle();
  assert.equal(writes.length, 1, 'sent without waiting for the timer');
  assert.equal(writes[0].id, 'AAAA');
  assert.equal(writes[0].state.players[0].name, 'Anna');
  mock.timers.tick(5000); await settle();
  assert.equal(writes.length, 1, 'the timer does not send it a second time');
}));

test('nothing waiting: going to the background writes nothing', withTimers(async () => {
  const { app, writes } = roomApp('AAAA');
  app.sendWaitingSaveOnHide(); await settle();
  mock.timers.tick(5000); await settle();
  assert.equal(writes.length, 0);
}));

test('a change made in one room is not written into another room entered before the app was hidden', withTimers(async () => {
  const { app, writes } = roomApp('AAAA');
  app._debouncedFirestoreWrite();
  app.roomId = 'BBBB';                              // an invite link opened inside the 800 ms
  app.sendWaitingSaveOnHide(); await settle();
  assert.equal(writes.length, 0, 'room BBBB does not get room AAAA\'s copy');
  mock.timers.tick(5000); await settle();
  assert.equal(writes.length, 0);
}));

test('at the home screen, and while a room update is being applied, nothing is written', withTimers(async () => {
  const { app, writes } = roomApp('AAAA');
  app._debouncedFirestoreWrite();
  app.roomId = null;
  app.sendWaitingSaveOnHide(); await settle();
  assert.equal(writes.length, 0);
  app.roomId = 'AAAA';
  app._debouncedFirestoreWrite();
  vm.runInThisContext('_isRemoteUpdate = true');
  try { app.sendWaitingSaveOnHide(); await settle(); } finally { vm.runInThisContext('_isRemoteUpdate = false'); }
  assert.equal(writes.length, 0);
}));

test('the page listens for the app being hidden', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '60-rooms.js'), 'utf8');
  assert.match(src, /addEventListener\('visibilitychange', \(\) => \{ if\(document\.visibilityState === 'hidden'\) sendWaitingSaveOnHide\(\); \}\)/);
});
