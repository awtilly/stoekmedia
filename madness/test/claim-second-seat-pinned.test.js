const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* claimPlayer() stores what the claim sets (a first PIN, an upgraded PIN) on the seat as the room has it NOW
 * (_seatNow). Every other test of it has one player in the pool, so "the seat" and "the first seat of the pool"
 * were the same thing. Here the seat that is claimed is the SECOND of three, and a room update arrives while the
 * prompt is open: what is stored lands on that seat and on no other. */
function roomUpdate(app, fn) {
  const next = JSON.parse(JSON.stringify(app.S.players));
  app.S.players = fn ? (fn(next) || next) : next;
}
function room(players) {
  const app = createApp();
  app.roomId = 'R2';
  app.S.players = players;
  return app;
}
const three = extra => [
  { id: 'p1', name: 'Ann', teamIds: [] },
  Object.assign({ id: 'p2', name: 'Bo', teamIds: [] }, extra || {}),
  { id: 'p3', name: 'Cy', teamIds: [] }
];

test('a first PIN set on the second seat is stored on that seat only', async () => {
  const app = room(three());
  app.appPrompt = async () => { roomUpdate(app); return '4321'; };
  await app.claimPlayer('p2');
  const [ann, bo, cy] = app.S.players;
  assert.equal(await app.verifyPin('4321', bo.pinHash), true);
  assert.equal(ann.pinHash, undefined);
  assert.equal(cy.pinHash, undefined);
  assert.equal(app.getMyPlayerId(), 'p2');
});

test('a PIN the second seat got on another phone meanwhile stands, whatever the first seat looks like', async () => {
  const app = room(three());
  const theirs = await app.hashPin('1111');
  app.appPrompt = async () => { roomUpdate(app, ps => { ps[1].pinHash = theirs; }); return '4321'; };
  await app.claimPlayer('p2');
  assert.equal(app.getMyPlayerId(), null);
  assert.equal(app.S.players[1].pinHash, theirs);
  assert.equal(app.S.players[0].pinHash, undefined);
  assert.equal(app.__calls.saveState, 0);
});

test('an old-format PIN of the second seat is upgraded on that seat only', async () => {
  const old = await createApp().rawHash('2468');
  const app = room(three({ pinHash: old }));
  app.appPrompt = async () => '2468';
  await app.claimPlayer('p2');
  const [ann, bo] = app.S.players;
  assert.ok(bo.pinHash.includes(':'), 'the second seat has the new format');
  assert.equal(await app.verifyPin('2468', bo.pinHash), true);
  assert.equal(ann.pinHash, undefined);
  assert.equal(app.getMyPlayerId(), 'p2');
});
