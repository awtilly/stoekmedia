const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

// Cancel on a "Set Admin PIN" prompt used to be answered with the alert "PIN must be exactly 4 digits.",
// as if something wrong had been typed. appPrompt() gives null for Cancel and for a tap outside the box,
// and the typed text (possibly empty) for OK.

function firstPinApp(promptAnswer) {
  const app = createApp();
  app.requireAdmin = app.__real.requireAdmin;
  app.roomId = 'ROOM1';
  const writes = [];
  const room = { state: '{}' }; // a room without an admin PIN
  const ref = { async get() { return { exists: true, data: () => room }; } };
  app.db = {
    collection: () => ({ doc: () => ref }),
    async runTransaction(fn) { await fn({ get: async () => ({ exists: true, data: () => room }), set: (r, data) => { writes.push(data); } }); }
  };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } };
  app.appPrompt = async () => promptAnswer;
  return { app, writes };
}

function creatorApp(promptAnswer) {
  const app = createApp();
  const writes = [];
  app.db = {
    collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }),
    runTransaction: async fn => fn({ get: async () => ({ exists: false }), set: (r, data) => { writes.push(data); } })
  };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } };
  app.document = { getElementById: id => (id === 'room-name' ? { value: 'Cancel Room' } : null), addEventListener() {}, querySelector() { return null; } };
  app.window = { location: 'https://stoekmedia.com/madness/', history: { replaceState() {} } };
  app.appPrompt = async () => promptAnswer;
  app.hashPin = async pin => 'salt:' + pin;
  app.unlockAdmin = () => {};
  const connected = [];
  app.connectToRoom = code => { connected.push(code); };
  app.roomId = null;
  return { app, writes, connected };
}

test('Cancel on the first-PIN prompt of a room closes it without an alert and without a write', async () => {
  const { app, writes } = firstPinApp(null);
  assert.equal(await app.requireAdmin(), false);
  assert.deepEqual(app.__calls.alerts, []);
  assert.equal(writes.length, 0);
  assert.equal(app.eval('adminUnlocked'), false);
});

test('OK with nothing typed, or with something that is not 4 digits, still gets the alert', async () => {
  for (const typed of ['', '   ', '12', '12345', 'abcd']) {
    const { app, writes } = firstPinApp(typed);
    assert.equal(await app.requireAdmin(), false, JSON.stringify(typed));
    assert.equal(app.__calls.alerts.length, 1, JSON.stringify(typed));
    assert.match(app.__calls.alerts[0], /exactly 4 digits/);
    assert.equal(writes.length, 0);
  }
});

test('Cancel on the PIN prompt of Create Room closes it without an alert and creates nothing', async () => {
  const { app, writes, connected } = creatorApp(null);
  await app.createRoom();
  assert.deepEqual(app.__calls.alerts, []);
  assert.equal(writes.length, 0);
  assert.deepEqual(connected, []);
  assert.equal(app.roomId, null);
});

test('Create Room with OK and nothing typed still gets the alert and creates nothing', async () => {
  const { app, writes, connected } = creatorApp('');
  await app.createRoom();
  assert.equal(app.__calls.alerts.length, 1);
  assert.match(app.__calls.alerts[0], /exactly 4 digits/);
  assert.equal(writes.length, 0);
  assert.deepEqual(connected, []);
});
