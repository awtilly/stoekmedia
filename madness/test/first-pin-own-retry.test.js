const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Setting a room's first admin PIN is a transaction. Firestore runs a transaction's function again when the answer
 * to the save did not come back, even when the save had reached the server: the second run then found the PIN it
 * had just saved, took it for another device's and said "Someone else just set this room's admin PIN". The PIN
 * found is this save's own when it is the very text this save made (salted, so no two are alike). */
function adminApp(roomData, prompts, { lostAnswer = false, otherFirst = null } = {}) {
  const app = createApp();
  app.requireAdmin = app.__real.requireAdmin;
  app.roomId = 'ROOM1';
  const state = { room: roomData };
  const writes = [], alerts = [];
  let runs = 0;
  const tx = {
    async get() { return { exists: state.room !== null, data: () => state.room }; },
    set(ref, data) { writes.push(data); state.room = Object.assign(state.room || {}, data); }
  };
  app.db = {
    collection: () => ({ doc: () => ({ async get() { return { exists: state.room !== null, data: () => Object.assign({}, state.room) }; } }) }),
    async runTransaction(fn) {
      if (otherFirst) state.room.adminPin = otherFirst; // another device's PIN landed between the read and this save
      runs++;
      await fn(tx);
      if (!lostAnswer) return;
      runs++;          // the save is on the server, its answer never arrived: the SDK runs the function again
      await fn(tx);
    }
  };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  const queue = prompts.slice();
  app.appPrompt = async () => queue.shift();
  app.appAlert = async m => { alerts.push(m); };
  return { app, writes, alerts, state, runs: () => runs };
}

test('the answer to the first PIN was lost and the save had landed: unlocked, not told "someone else"', async () => {
  const { app, writes, alerts, state, runs } = adminApp({ state: '{}' }, ['1234'], { lostAnswer: true });
  assert.equal(await app.requireAdmin(), true);
  assert.equal(runs(), 2);
  assert.deepEqual(alerts, []);
  assert.equal(writes.length, 1, 'saved once');
  assert.equal(app.eval('adminUnlocked'), true);
  assert.equal(await app.verifyPin('1234', state.room.adminPin), true);
});

test('another device set a PIN first: still told, and asked for that PIN (one run or two)', async () => {
  for (const lostAnswer of [false, true]) {
    const theirs = await createApp().hashPin('9999');
    const { app, writes, alerts, state } = adminApp({ state: '{}' }, ['1234', '9999'], { lostAnswer, otherFirst: theirs });
    assert.equal(await app.requireAdmin(), true, 'unlocked with the other device\'s PIN');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /Someone else just set/);
    assert.equal(writes.length, 0, 'their PIN is not replaced');
    assert.equal(state.room.adminPin, theirs);
  }
});

test('another device set the SAME four digits first: still theirs (another salt), still told', async () => {
  const theirs = await createApp().hashPin('1234');
  const { app, writes, alerts } = adminApp({ state: '{}' }, ['1234', '1234'], { otherFirst: theirs });
  assert.equal(await app.requireAdmin(), true);
  assert.equal(alerts.length, 1);
  assert.equal(writes.length, 0);
});
