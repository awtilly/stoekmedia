const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* A seat removed from the pool while its prompt is open, with OTHER players still in the pool: the person is told
 * the player is gone, and not that the seat got a PIN elsewhere or that a new PIN was not saved (both of those ask
 * whether THIS seat is still there; with one player in the pool "any seat" and "this seat" were the same). */
function room(players) {
  const app = createApp();
  app.roomId = 'R3';
  app.S.players = players;
  return app;
}
const removeSecond = app => { app.S.players = JSON.parse(JSON.stringify(app.S.players)).filter(p => p.id !== 'p2'); };

test('a seat without a PIN removed while its prompt was open: "no longer in this pool", nothing else', async () => {
  const app = room([{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }]);
  app.appPrompt = async () => { removeSecond(app); return '4321'; };
  await app.claimPlayer('p2');
  assert.equal(app.getMyPlayerId(), null);
  assert.equal(app.__calls.toasts.length, 1);
  assert.match(app.__calls.toasts[0], /no longer in this pool/);
  assert.equal(app.S.players[0].pinHash, undefined);
  assert.equal(app.__calls.saveState, 0);
});

test('a passphrase seat removed while the new-PIN prompt was open: "no longer in this pool", nothing else', async () => {
  const passphraseHash = await createApp().hashPin('open sesame');
  const app = room([{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [], passphraseHash }]);
  let asked = 0;
  app.appPrompt = async () => { asked++; if (asked === 1) return 'open sesame'; removeSecond(app); return '4321'; };
  await app.claimPlayer('p2');
  assert.equal(asked, 2);
  assert.equal(app.getMyPlayerId(), null);
  assert.equal(app.__calls.toasts.length, 1);
  assert.match(app.__calls.toasts[0], /no longer in this pool/);
  assert.equal(app.__calls.saveState, 0);
});
