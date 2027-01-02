const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Firestore runs a transaction's function again when the save's answer did not come back (the connection dropped for
 * a moment), even when the save itself had reached the server. Create then found the room it had just made, took it
 * for somebody else's and said "That room name was just taken": the person was sent away from their own new room.
 * The room found on the second run is this Create's own when it holds the PIN text this Create made (salted, so no
 * two are alike). The stand-in below keeps what is written and can run the function a second time. */
function lobbyApp({ lostAnswer = false, others = null } = {}) {
  const app = createApp();
  const server = {}; // code -> { adminPin, state }
  if (others) server.NEWROOM = others;
  const alerts = [];
  let runs = 0;
  app.window = { location: 'https://example.test/madness/', history: { replaceState() {} }, addEventListener() {} };
  app.document = { getElementById: id => (id === 'room-name' ? { value: 'newroom' } : null), addEventListener() {} };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 0 } } };
  const tx = {
    get: async ref => ({ exists: !!server[ref.code], data: () => server[ref.code] }),
    set: (ref, data) => { server[ref.code] = { adminPin: data.adminPin, state: data.state }; }
  };
  app.db = {
    collection: () => ({ doc: code => ({ code, get: async () => ({ exists: false }) }) }),
    runTransaction: async fn => {
      runs++;
      const first = await fn(tx);
      if (!lostAnswer) return first;
      runs++;            // the save is on the server, its answer never arrived: the SDK runs the function again
      return fn(tx);
    }
  };
  app.appPrompt = async () => '1234';
  app.appAlert = async m => { alerts.push(m); };
  let n = 0;
  app.hashPin = async () => 'salt' + (++n) + ':hash';
  const connected = [];
  app.connectToRoom = code => { connected.push(code); };
  return { app, server, alerts, connected, runs: () => runs };
}

test('the answer to Create was lost and the save had landed: the second run knows its own room', async () => {
  const { app, server, alerts, connected, runs } = lobbyApp({ lostAnswer: true });
  await app.createRoom();
  assert.equal(runs(), 2);
  assert.deepEqual(alerts, [], 'not told the name was taken');
  assert.equal(app.roomId, 'NEWROOM');
  assert.equal(app.eval('adminUnlocked'), true);
  assert.deepEqual(connected, ['NEWROOM']);
  assert.equal(server.NEWROOM.adminPin, 'salt1:hash', 'the room keeps the PIN it was created with');
});

test('somebody else took the name between the check and the save: still refused, their room untouched', async () => {
  const theirs = { adminPin: 'salt9:other', state: '{"players":[{"id":"x"}]}' };
  const { app, server, alerts, connected } = lobbyApp({ others: theirs });
  await app.createRoom();
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /just taken/);
  assert.equal(app.roomId, null);
  assert.equal(app.eval('adminUnlocked'), false);
  assert.deepEqual(connected, []);
  assert.deepEqual(server.NEWROOM, theirs);
});

test('somebody else took the name and this Create runs twice: refused both times', async () => {
  const theirs = { adminPin: 'salt9:other', state: '{}' };
  const { app, server, alerts, runs } = lobbyApp({ lostAnswer: true, others: theirs });
  await app.createRoom();
  assert.equal(runs(), 2);
  assert.match(alerts[0], /just taken/);
  assert.deepEqual(server.NEWROOM, theirs);
});

test('a room found without a PIN is never taken for this Create\'s own', async () => {
  const { app, alerts } = lobbyApp({ others: { state: '{}' } });
  await app.createRoom();
  assert.match(alerts[0], /just taken/);
  assert.equal(app.roomId, null);
});

test('nothing lost: one run, the room is created and opened as before', async () => {
  const { app, server, alerts, connected, runs } = lobbyApp();
  await app.createRoom();
  assert.equal(runs(), 1);
  assert.deepEqual(alerts, []);
  assert.deepEqual(connected, ['NEWROOM']);
  assert.deepEqual(JSON.parse(server.NEWROOM.state).players, []);
});
