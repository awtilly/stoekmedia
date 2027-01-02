const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* A browser set to refuse all site data: localStorage throws on reading as well as on writing. The seat a person
 * takes is then kept in memory for this page (setMyPlayerId), and getMyPlayerId must hand it back from there on
 * the path where the READ throws too. The storage-full tests cover a storage that still reads. */
function refusingStorage() {
  const no = () => { const e = new Error('The operation is insecure.'); e.name = 'SecurityError'; throw e; };
  return { getItem: no, setItem: no, removeItem: no };
}

test('storage that refuses reads and writes: the seat taken on this page is still known', () => {
  const app = createApp();
  app.localStorage = refusingStorage();
  app.roomId = 'ROOMS1';
  assert.equal(app.getMyPlayerId(), null);
  app.setMyPlayerId('p7');
  assert.equal(app.getMyPlayerId(), 'p7');
});

test('storage that refuses reads and writes: the seat belongs to its pool, and no pool means no seat', () => {
  const app = createApp();
  app.localStorage = refusingStorage();
  app.roomId = 'ROOMS2';
  app.setMyPlayerId('p7');
  app.roomId = 'ROOMS3';
  assert.equal(app.getMyPlayerId(), null);
  app.roomId = null;
  assert.equal(app.getMyPlayerId(), null);
  app.roomId = 'ROOMS2';
  assert.equal(app.getMyPlayerId(), 'p7');
});
