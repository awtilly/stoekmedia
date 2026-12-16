const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Lines of js/60-rooms.js that no test looked at. Found by changing the file one operator at a time: each rule
 * below could be turned around and the whole suite stayed green. No app code changes with this file. */

function Timestamp(s, n) { this.seconds = s; this.nanoseconds = n; }
const resetSync = () => vm.runInThisContext('_firestoreWriteTimer = null; _isRemoteUpdate = false; _lastSyncedState = null; _sharedAtSync = null; _droppedDuringPick = null;');

/** App "in" room `code`; every room-document write is recorded with its options. */
function roomApp(code) {
  const app = createApp();
  resetSync();
  const writes = [];
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' }, Timestamp } };
  app.db = { collection: () => ({ doc: (id) => ({ set: (data, opts) => { writes.push({ id, data, opts }); return Promise.resolve(); } }) }) };
  app.roomId = code;
  app._roomGeneration = 0;
  app._pickInFlight = false;
  app.unsubRoom = null;
  return { app, writes };
}
const snapshot = (state) => ({ exists: true, metadata: { fromCache: false }, data: () => ({ state: JSON.stringify(state) }) });

/* ── saving ── */

test('a pool save adds to the room document and never replaces it (the admin PIN lives in the same document)', async () => {
  const { app, writes } = roomApp('ROOM1');
  // A build that saves inside a transaction reads the room first: give it the room as it was before this edit.
  const before = app._sharedJson();
  app.db.runTransaction = async (fn) => fn({
    get: async () => ({ exists: true, data: () => ({ state: before, adminPin: 'salt:hash' }) }),
    set: (ref, data, opts) => { writes.push({ id: 'ROOM1', data, opts }); }
  });
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }];
  app._writeSharedState();
  for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r));
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].opts, { merge: true });
  assert.deepEqual(Object.keys(writes[0].data).sort(), ['state', 'updatedAt']);
});

test('saveState in the pool kept on the phone starts no server write', () => {
  const { app } = roomApp(null);
  const realTimeout = globalThis.setTimeout;
  let timers = 0;
  globalThis.setTimeout = () => { timers++; return 1; };
  try { app.__real.saveState(); } finally { globalThis.setTimeout = realTimeout; }
  assert.equal(timers, 0);
});

test('a save attempted while a room update is being applied starts no server write', () => {
  const { app, writes } = roomApp('ROOM1');
  const realTimeout = globalThis.setTimeout;
  let timers = 0;
  globalThis.setTimeout = () => { timers++; return 1; };
  app.render = () => { app.__real.saveState(); };
  try { app._applyRoomSnapshot(snapshot({ players: [{ id: 'p9', name: 'Zed', teamIds: [] }] })); } finally { globalThis.setTimeout = realTimeout; }
  assert.equal(app.S.players[0].name, 'Zed', 'the update was applied');
  assert.equal(timers, 0);
  assert.equal(writes.length, 0);
});

/* ── the pick deadline comes back from storage and from the room as a Firestore time ── */

test('loadState: a stored pick deadline becomes a Firestore time again; anything else is left as it is', () => {
  const { app } = roomApp('ROOM1');
  const store = (pickDeadline) => {
    app.localStorage.setItem(app.stateKey(), JSON.stringify(Object.assign({}, app.defaultState(), { ds: { order: ['p1'], cp: 0, started: true, complete: false, pickDeadline } })));
    app.loadState();
    return app.S.ds.pickDeadline;
  };
  const full = store({ seconds: 1800000000, nanoseconds: 5 });
  assert.ok(full instanceof Timestamp);
  assert.deepEqual([full.seconds, full.nanoseconds], [1800000000, 5]);
  const noNanos = store({ seconds: 1800000000 });
  assert.ok(noNanos instanceof Timestamp);
  assert.deepEqual([noNanos.seconds, noNanos.nanoseconds], [1800000000, 0]);
  assert.equal(store(1800000000000), 1800000000000, 'a plain number is not turned into something else');
  assert.equal(store(null), null);
});

test('a room update: its pick deadline becomes a Firestore time; a plain number is left as it is', () => {
  const { app } = roomApp('ROOM1');
  const apply = (pickDeadline, tag) => {
    app._applyRoomSnapshot(snapshot({ tag, ds: { order: ['p1'], cp: 0, started: true, complete: false, pickDeadline } }));
    return app.S.ds.pickDeadline;
  };
  const full = apply({ seconds: 1800000000, nanoseconds: 7 }, 'a');
  assert.ok(full instanceof Timestamp);
  assert.deepEqual([full.seconds, full.nanoseconds], [1800000000, 7]);
  const noNanos = apply({ seconds: 1800000001 }, 'b');
  assert.deepEqual([noNanos.seconds, noNanos.nanoseconds], [1800000001, 0]);
  assert.equal(apply(1800000000000, 'c'), 1800000000000);
});

/* ── a room update on a phone that allows notifications ── */

test('a room update registers for alerts only on a phone that has allowed notifications', () => {
  const { app } = roomApp('ROOM1');
  let registered = 0;
  app.initFCM = async () => { registered++; };
  const realWindow = globalThis.window, hadN = 'Notification' in globalThis, realN = globalThis.Notification;
  try {
    globalThis.Notification = { permission: 'default' };
    globalThis.window = { Notification: globalThis.Notification };
    app._applyRoomSnapshot(snapshot({ tag: 'n1' }));
    assert.equal(registered, 0, 'not asked or not answered yet');
    globalThis.Notification.permission = 'denied';
    app._applyRoomSnapshot(snapshot({ tag: 'n2' }));
    assert.equal(registered, 0, 'refused');
    globalThis.Notification.permission = 'granted';
    app._applyRoomSnapshot(snapshot({ tag: 'n3' }));
    assert.equal(registered, 1, 'allowed');
  } finally {
    globalThis.window = realWindow;
    if (hadN) globalThis.Notification = realN; else delete globalThis.Notification;
  }
});

/* ── a room update that arrived during a pick ── */

test('replayDroppedSnapshot: an update kept from a room this phone has since left is not applied', () => {
  const { app } = roomApp('ROOM2');
  app._roomGeneration = 4;
  globalThis.__dropped = { gen: 3, doc: snapshot({ players: [{ id: 'old', name: 'Other Room', teamIds: [] }] }) };
  vm.runInThisContext('_droppedDuringPick = globalThis.__dropped');
  app.replayDroppedSnapshot();
  assert.deepEqual(app.S.players, []);
  assert.equal(app.__calls.render, 0);

  globalThis.__dropped = { gen: 4, doc: snapshot({ players: [{ id: 'now', name: 'This Room', teamIds: [] }] }) };
  vm.runInThisContext('_droppedDuringPick = globalThis.__dropped');
  app.replayDroppedSnapshot();
  assert.equal(app.S.players[0].name, 'This Room', 'the same room\'s kept update is applied');
});

/* ── creating a room ── */

function creatorApp(roomName, db) {
  const app = createApp();
  resetSync();
  const t = { app, writes: [], alerts: [], connected: [], unlocked: 0 };
  app.db = Object.assign({
    collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }),
    runTransaction: async fn => fn({ get: async () => ({ exists: false }), set: (r, data) => { t.writes.push(data); } })
  }, db || {});
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } };
  app.document = { getElementById: id => (id === 'room-name' ? { value: roomName } : null), addEventListener() {}, querySelector() { return null; } };
  app.window = { location: 'https://stoekmedia.com/madness/', history: { replaceState() {} } };
  app.appPrompt = async () => '1234';
  app.appAlert = async m => { t.alerts.push(m); };
  app.hashPin = async pin => 'salt:' + pin;
  app.unlockAdmin = () => { t.unlocked++; };
  app.connectToRoom = code => { t.connected.push(code); };
  app.roomId = null;
  return t;
}

test('createRoom: a name of 2 and of 20 letters is accepted, 1 and 21 are not', async () => {
  for (const [name, ok] of [['A', false], ['AB', true], ['A'.repeat(20), true], ['A'.repeat(21), false]]) {
    const t = creatorApp(name);
    await t.app.createRoom();
    assert.equal(t.writes.length, ok ? 1 : 0, name.length + ' letters');
    if (!ok) assert.match(t.alerts[0], /2-20/);
  }
});

test('createRoom: when the first look for the name fails (offline), it goes on to the real check instead of saying "taken"', async () => {
  const t = creatorApp('My Room 1', { collection: () => ({ doc: () => ({ get: async () => { throw new Error('offline'); } }) }) });
  await t.app.createRoom();
  assert.deepEqual(t.alerts, []);
  assert.equal(t.writes.length, 1);
  assert.deepEqual(t.connected, ['MYROOM1']);
});

test('createRoom: when the room cannot be written, the phone is told, stays out of the room and is not unlocked', async () => {
  const t = creatorApp('My Room 1', { runTransaction: async () => { throw new Error('unavailable'); } });
  await t.app.createRoom();
  assert.equal(t.alerts.length, 1);
  assert.match(t.alerts[0], /Couldn't create the room/);
  assert.equal(t.app.roomId, null);
  assert.equal(t.unlocked, 0);
  assert.deepEqual(t.connected, []);
});

/* ── joining and rejoining ── */

function lobbyApp(typed) {
  const app = createApp();
  resetSync();
  const t = { app, connected: [], html: '' };
  const appEl = { set innerHTML(h) { t.html = h; } };
  app.document = { getElementById: id => (id === 'room-code' ? { value: typed } : id === 'app' ? appEl : null), addEventListener() {}, querySelector() { return null; } };
  app.window = { location: 'https://stoekmedia.com/madness/', history: { replaceState() {} } };
  app.connectToRoom = code => { t.connected.push(code); };
  if (typeof globalThis.appTitleHTML !== 'function') globalThis.appTitleHTML = () => '<h1>Madness</h1>';
  if (typeof globalThis.repositionInstallBanner !== 'function') globalThis.repositionInstallBanner = () => {};
  app.roomId = null;
  return t;
}

test('joinRoom: a usable code opens that room; a code with nothing usable in it says so and opens nothing', () => {
  const good = lobbyApp(' my-pool 7 ');
  good.app.joinRoom();
  assert.deepEqual(good.connected, ['MYPOOL7']);
  assert.equal(good.app.roomId, 'MYPOOL7');
  assert.deepEqual(good.app.__calls.toasts, []);

  const bad = lobbyApp('!');
  bad.app.joinRoom();
  assert.deepEqual(bad.connected, []);
  assert.equal(bad.app.roomId, null);
  assert.deepEqual(bad.app.__calls.toasts, ['Room code must be 2-20 letters or numbers']);
});

test('rejoinRoom: a usable code opens that room, an unusable one does nothing', () => {
  const t = lobbyApp('');
  t.app.rejoinRoom('!');
  assert.deepEqual(t.connected, []);
  assert.equal(t.app.roomId, null);
  t.app.rejoinRoom('POOL7');
  assert.deepEqual(t.connected, ['POOL7']);
  assert.equal(t.app.roomId, 'POOL7');
});

test('the list of rooms this phone has been in is kept to the ten newest', () => {
  const app = createApp();
  for (let i = 1; i <= 12; i++) app.saveRecentRoom('POOL' + i);
  const stored = JSON.parse(app.localStorage.getItem('mm4_rooms'));
  assert.equal(stored.length, 10);
  assert.equal(stored[0].code, 'POOL12');
  assert.equal(stored[9].code, 'POOL3');
});

test('lobby: "Your Tournaments" is shown from the first remembered room on, and not before', () => {
  const t = lobbyApp('');
  t.app.renderLobby();
  assert.doesNotMatch(t.html, /Your Tournaments/);
  t.app.saveRecentRoom('POOL7');
  t.app.renderLobby();
  assert.match(t.html, /Your Tournaments/);
  assert.match(t.html, /rejoinRoom\('POOL7'\)/);
});
