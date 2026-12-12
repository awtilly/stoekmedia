const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* FINDING 198: a room code that does not exist is answered with "Room … not found" and the home screen, whose join
 * box was drawn empty: the whole code had to be typed again to fix one letter. The code is now put back into the
 * box. (goHome is the harness stub here; the stand-in below does what the real one does to the page.) */

function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

/* typed = the code went through the join box (the real joinRoom, with the connection left out); otherwise the
 * room was opened some other way (a tap under "Your Tournaments", an invite link). */
function lobbyApp(code, opts) {
  const o = opts || {};
  const app = createApp();
  app.localStorage = memStorage();
  app.window = { location: 'https://example.test/madness/', history: { replaceState() {} }, addEventListener() {} };
  app.loadState = () => {};
  app.firebase = { firestore: { Timestamp: function (s, n) { this.seconds = s; this.nanoseconds = n; } } };
  app.db = { collection() { throw new Error('snapshot handling must not write to Firestore'); } };
  const page = { box: { value: code.toLowerCase() } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: id => (id === 'room-code' ? page.box : null) };
  if (o.typed === false) app.roomId = code;
  else { app.connectToRoom = () => {}; app.joinRoom(); assert.equal(app.roomId, code); }
  page.box = null; // the join screen has no "Room code" box
  // goHome leaves the room and draws the lobby: a fresh, empty join box (none where the lobby is not drawn).
  app.goHome = () => { app.__calls.goHome++; if (!o.staysInRoom) app.roomId = null; page.box = o.noLobby ? null : { value: o.typedMeanwhile || '' }; };
  return { app, page };
}

const serverMissing = { exists: false, metadata: { fromCache: false, hasPendingWrites: false } };
const cacheMissing = { exists: false, metadata: { fromCache: true, hasPendingWrites: false } };

test('a typed code that is not found is back in the join box of the lobby', () => {
  const { app, page } = lobbyApp('TYPO1');
  app._applyRoomSnapshot(serverMissing);
  assert.equal(app.__calls.goHome, 1);
  assert.equal(page.box.value, 'TYPO1');
  assert.deepEqual(app.__calls.toasts, ['Room TYPO1 not found']);
});

test('a pool opened without typing (tapped under "Your Tournaments") that is gone: the box stays empty', () => {
  const { app, page } = lobbyApp('GONE1', { typed: false });
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, '');
  assert.deepEqual(app.__calls.toasts, ['Room GONE1 not found']);
});

test('a typed code is put back once: the same pool opened by a tap afterwards leaves the box empty', () => {
  const { app, page } = lobbyApp('TYPO6');
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, 'TYPO6');
  app.roomId = 'TYPO6';
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, '');
});

test('another pool than the one typed is not found: the box stays empty', () => {
  const { app, page } = lobbyApp('TYPO7');
  app.roomId = 'OTHER';
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, '');
  assert.deepEqual(app.__calls.toasts, ['Room OTHER not found']);
});

test('not found, the join box already holds something: left alone', () => {
  const { app, page } = lobbyApp('TYPO2', { typedMeanwhile: 'REAL' });
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, 'REAL');
  assert.deepEqual(app.__calls.toasts, ['Room TYPO2 not found']);
});

test('not found with no join box on the page: the message still comes, nothing throws', () => {
  const { app, page } = lobbyApp('TYPO3', { noLobby: true });
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box, null);
  assert.deepEqual(app.__calls.toasts, ['Room TYPO3 not found']);
});

test('still in a room after goHome (never the case today): no box is touched', () => {
  const { app, page } = lobbyApp('TYPO4', { staysInRoom: true });
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, '');
});

test('offline with nothing cached: still waiting, nothing is filled in; the answer of the server fills it', () => {
  const { app, page } = lobbyApp('TYPO5');
  app._applyRoomSnapshot(cacheMissing);
  assert.equal(app.__calls.goHome, 0);
  assert.equal(page.box, null);
  assert.deepEqual(app.__calls.toasts, []);
  app._applyRoomSnapshot(serverMissing);
  assert.equal(page.box.value, 'TYPO5');
});
