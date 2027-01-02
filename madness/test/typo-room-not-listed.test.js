const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A code typed with a mistake and left while "Loading the room…" was still showing stayed under "Your Tournaments".
 * connectToRoom lists a code at once; these tests enter a room the way joinRoom does (roomId, then connectToRoom
 * with a stand-in Firestore whose answer the test delivers by hand) and leave through forgetUnansweredRoom(),
 * the step goHome() runs before it clears roomId. */
function enter(app, code, stored) {
  const m = new Map([['mm4_rooms', JSON.stringify(stored)]]);
  app.localStorage = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  let deliver = null;
  app.db = { collection: () => ({ doc: () => ({ onSnapshot: (cb) => { deliver = cb; return () => {}; } }) }) };
  app.unsubRoom = null; app._roomGeneration = 0; app._pickInFlight = false;
  vm.runInThisContext('_awaitingRoom = false; _newlyListedRoom = null;');
  app.roomId = code;
  app.connectToRoom(code);
  return { listed: () => JSON.parse(m.get('mm4_rooms')).map(r => r.code), deliver: doc => deliver(doc) };
}
const roomDoc = state => ({ exists: true, metadata: { fromCache: false, hasPendingWrites: false }, data: () => ({ state: JSON.stringify(state), adminPin: 'h' }) });

test('a new code that never answered is off the list when the person goes home', () => {
  const app = createApp();
  const r = enter(app, 'ALPHB', [{ code: 'ALPHA', ts: 1 }]);
  assert.deepEqual(r.listed(), ['ALPHB', 'ALPHA'], 'listed at once, as before');
  app.forgetUnansweredRoom();
  assert.deepEqual(r.listed(), ['ALPHA']);
});

test('a pool that was already listed stays when it has not answered yet (a known pool opened on a weak signal)', () => {
  const app = createApp();
  const r = enter(app, 'ALPHA', [{ code: 'BETA', ts: 2 }, { code: 'ALPHA', ts: 1 }]);
  assert.deepEqual(r.listed(), ['ALPHA', 'BETA'], 'moved to the top, as before');
  app.forgetUnansweredRoom();
  assert.deepEqual(r.listed(), ['ALPHA', 'BETA']);
});

test('a new code whose room answered stays listed', () => {
  const app = createApp();
  const r = enter(app, 'GAMMA', [{ code: 'ALPHA', ts: 1 }]);
  r.deliver(roomDoc(app.S));
  app.forgetUnansweredRoom();
  assert.deepEqual(r.listed(), ['GAMMA', 'ALPHA']);
});

test('offline with nothing cached is not an answer: the new code goes, and typing it again lists it again', () => {
  const app = createApp();
  const r = enter(app, 'ALPHB', [{ code: 'ALPHA', ts: 1 }]);
  r.deliver({ exists: false, metadata: { fromCache: true } });
  assert.deepEqual(r.listed(), ['ALPHB', 'ALPHA'], 'still loading');
  app.forgetUnansweredRoom();
  assert.deepEqual(r.listed(), ['ALPHA']);
  const again = enter(app, 'ALPHB', [{ code: 'ALPHA', ts: 1 }]);
  assert.deepEqual(again.listed(), ['ALPHB', 'ALPHA']);
});

test('the note is used once: a later Home from another pool takes nothing off', () => {
  const app = createApp();
  const r = enter(app, 'ALPHB', [{ code: 'ALPHA', ts: 1 }]);
  app.forgetUnansweredRoom();
  app.roomId = 'ALPHA';
  vm.runInThisContext('_awaitingRoom = true;');
  app.forgetUnansweredRoom();
  assert.deepEqual(r.listed(), ['ALPHA']);
});

test('goHome runs the step while it still knows which room it is leaving', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  const a = src.indexOf('function goHome()');
  const body = src.slice(a, src.indexOf('renderLobby();', a));
  assert.ok(a > 0 && body.includes('forgetUnansweredRoom();'), 'goHome calls forgetUnansweredRoom');
  assert.ok(body.indexOf('forgetUnansweredRoom();') < body.indexOf('roomId = null;'), 'before roomId is cleared');
});
