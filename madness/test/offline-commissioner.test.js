const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* "Play Offline Instead" opens a pool that lives on this phone only: no room, no PIN. The pages draw "Add player",
 * "Start Draft" and the pick links only for an unlocked commissioner, and the PIN question that unlocks them is
 * skipped when there is no room, so on a phone that had not just been unlocked in a real pool the offline draft
 * could not be set up at all. Whoever holds the phone now runs the offline pool. */
function lobbyApp() {
  const app = createApp();
  app.window = { location: 'https://example.test/madness/?room=POOL', history: { replaceState() {} }, addEventListener() {} };
  app.document = { getElementById: () => null, addEventListener() {} };
  app.loadState = () => {};
  return app;
}

test('Play Offline Instead opens the offline pool with the commissioner controls', () => {
  const app = lobbyApp();
  app.roomId = 'POOL';
  assert.equal(app.eval('adminUnlocked'), false, 'a phone that never entered a PIN');
  app.startLocal();
  assert.equal(app.roomId, null);
  assert.equal(app.eval('adminUnlocked'), true);
  assert.equal(app.__calls.render, 1);
});

test('the controls are there before the page is drawn', () => {
  const app = lobbyApp();
  let seen = null;
  app.render = () => { seen = app.eval('adminUnlocked'); };
  app.startLocal();
  assert.equal(seen, true);
});

test('Lock on the offline pages does not lock the phone out of its own pool', () => {
  const app = lobbyApp();
  app.startLocal();
  app.lockAdmin();
  assert.equal(app.eval('adminUnlocked'), true, 'there is no PIN to get back in with');
});

test('Lock in a real pool still locks and forgets the PIN session', () => {
  const app = lobbyApp();
  app.roomId = 'POOL';
  app.unlockAdmin();
  assert.equal(app.localStorage.getItem('mm4_admin_POOL') !== null, true);
  app.lockAdmin();
  assert.equal(app.eval('adminUnlocked'), false);
  assert.equal(app.localStorage.getItem('mm4_admin_POOL'), null);
});

test('going from the offline pool into a real pool asks that pool for its PIN again', () => {
  const app = lobbyApp();
  app.startLocal();
  assert.equal(app.eval('adminUnlocked'), true);
  app.connectToRoom = () => {};
  app.rejoinRoom('POOL'); // no PIN was ever entered for POOL on this phone
  assert.equal(app.roomId, 'POOL');
  assert.equal(app.eval('adminUnlocked'), false);
  app.startLocal();
  app.document = { getElementById: id => (id === 'room-code' ? { value: 'work' } : null), addEventListener() {} };
  app.joinRoom();
  assert.equal(app.roomId, 'WORK');
  assert.equal(app.eval('adminUnlocked'), false);
});
