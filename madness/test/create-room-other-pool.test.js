const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Create asks the server and waits, with the lobby still on the screen. When the person opened another pool in that
 * moment, the answer handed that pool the new room's commissioner controls (and a stored PIN session), and the new
 * room was created as a copy of that pool's players and picks. The other pool now stays as it is, and the new room
 * is created blank. */
function lobbyApp({ taken = false, fail = false } = {}) {
  const app = createApp();
  const made = [];
  let release;
  const gate = new Promise(r => { release = r; });
  app.window = { location: 'https://example.test/madness/', history: { replaceState() {} }, addEventListener() {} };
  app.document = { getElementById: id => (id === 'room-name' ? { value: 'newroom' } : null), addEventListener() {} };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 0 } } };
  app.db = {
    collection: () => ({ doc: code => ({ code, get: async () => ({ exists: false }) }) }),
    runTransaction: async fn => fn({
      get: async () => { await gate; if (fail) throw new Error('unavailable'); return { exists: taken }; },
      set: (ref, data) => { made.push({ code: ref.code, state: JSON.parse(data.state) }); }
    })
  };
  app.appPrompt = async () => '1234';
  app.hashPin = async () => 'hash';
  const connected = [];
  app.connectToRoom = code => { connected.push(code); };
  return { app, made, connected, release };
}
// the person taps POOL under "Your Tournaments" while Create waits: what rejoinRoom leaves behind
function openOtherPool(app) {
  app.roomId = 'POOL';
  app.S = Object.assign(app.defaultState(), { players: [{ id: 'p1', name: 'Ann', teamIds: ['t1', 't2'] }] });
  app.eval('adminUnlocked = false');
}
const tick = () => new Promise(r => setTimeout(r, 5));

test('nothing else tapped: the room is created blank and opened with the commissioner controls, as before', async () => {
  const { app, made, connected, release } = lobbyApp();
  const run = app.createRoom();
  await tick(); release(); await run;
  assert.equal(made.length, 1);
  assert.equal(made[0].code, 'NEWROOM');
  assert.deepEqual(made[0].state.players, []);
  assert.equal(app.roomId, 'NEWROOM');
  assert.equal(app.eval('adminUnlocked'), true);
  assert.deepEqual(connected, ['NEWROOM']);
});

test('another pool opened while Create waits keeps its own lock and is not listened to as the new room', async () => {
  const { app, connected, release } = lobbyApp();
  const run = app.createRoom();
  await tick(); openOtherPool(app); release(); await run;
  assert.equal(app.roomId, 'POOL');
  assert.equal(app.eval('adminUnlocked'), false, 'no PIN was entered for POOL');
  assert.equal(app.localStorage.getItem('mm4_admin_POOL'), null);
  assert.deepEqual(connected, []);
  assert.equal(app.S.players.length, 1, 'the pool on screen is untouched');
});

test('the new room is created blank, not as a copy of the pool that was opened meanwhile', async () => {
  const { app, made, release } = lobbyApp();
  const run = app.createRoom();
  await tick(); openOtherPool(app); release(); await run;
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].state.players, []);
});

test('the new room is still the creator\'s: it is in the list and opens unlocked, and a message says so', async () => {
  const { app, release } = lobbyApp();
  const run = app.createRoom();
  await tick(); openOtherPool(app); release(); await run;
  assert.ok(app.localStorage.getItem('mm4_admin_NEWROOM'));
  assert.ok(JSON.parse(app.localStorage.getItem('mm4_rooms')).some(r => r.code === 'NEWROOM'));
  assert.equal(app.__calls.toasts.length, 1);
  assert.match(app.__calls.toasts[0], /NEWROOM was created/);
  assert.deepEqual(app.__calls.alerts, []);
});

test('name taken or no connection while another pool is open: that pool stays on screen, a message says what happened', async () => {
  for (const opts of [{ taken: true }, { fail: true }]) {
    const { app, made, release } = lobbyApp(opts);
    const run = app.createRoom();
    await tick(); openOtherPool(app); release(); await run;
    assert.equal(app.roomId, 'POOL', 'not thrown back to the lobby');
    assert.equal(app.S.players.length, 1);
    assert.equal(made.length, 0);
    assert.equal(app.localStorage.getItem('mm4_admin_NEWROOM'), null);
    assert.equal(app.__calls.toasts.length, 1);
    assert.deepEqual(app.__calls.alerts, []);
  }
});
