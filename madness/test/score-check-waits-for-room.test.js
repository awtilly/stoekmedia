const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* Until a visit's first update arrives the screen is this phone's cached copy of the room. A score check that ran
 * then filled finals on that copy and saved from it, and the save emptied finals other phones had saved since the
 * copy was made. The check now waits for the room: it does nothing while `_awaitingRoom` is set (connectToRoom sets
 * it until the first update; js/50-auth.js). The next poll, 30 s later, runs on the loaded room. */

const results = {}; // room -> [game ids reported there]

function enter(room) {
  const app = createApp({ phase: 'live' });
  app.roomId = room;
  app.db = { collection: () => ({ doc: (r) => ({
    get: async () => ({ exists: false, data: () => null }),
    collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: (results[r] || []).includes(id) }),
      set: async () => { (results[r] = results[r] || []).push(id); }
    }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  return app;
}
// The flag is a top-level `let` of 50-auth.js where that file has it: set it the way the app's own code does.
const awaiting = v => vm.runInThisContext('_awaitingRoom = ' + (v ? 'true' : 'false'));
const T = (app, id) => app.S.teams.find(t => t.id === id);
function game(app, id, loser, winner) {
  const g = finalGame(T(app, loser), T(app, winner), T(app, winner));
  g.id = id;
  return g;
}
function feed(app, games) {
  globalThis.__games = games;
  vm.runInThisContext('liveScores = globalThis.__games');
  return app.checkGameFinals();
}

test('no score check before the room has loaded: nothing filled, reported or saved from the cached copy', async () => {
  const app = enter('waitA');
  awaiting(true);
  try {
    await feed(app, [game(app, 'w1', 'South-16', 'South-1')]);
    assert.equal(app.S.bracket.South[0], null, 'the slot is not filled on the cached copy');
    assert.equal(results.waitA, undefined, 'nothing is reported');
    assert.equal(app.__calls.saveState, 0, 'nothing is saved');
  } finally { awaiting(false); }
});

test('once the room has loaded the next check handles the final', async () => {
  const app = enter('waitB');
  awaiting(true);
  try { await feed(app, [game(app, 'w2', 'East-16', 'East-1')]); } finally { awaiting(false); }
  await feed(app, [game(app, 'w2', 'East-16', 'East-1')]);
  assert.equal(app.S.bracket.East[0], 'East-1');
  assert.deepEqual(results.waitB, ['w2']);
  assert.equal(app.__calls.saveState, 1, 'the first reporter saves the bracket');
});

test('a phone in no room (solo bracket) is not held up by the flag', async () => {
  const app = enter(null);
  awaiting(true);
  try {
    await feed(app, [game(app, 'w3', 'West-16', 'West-1')]);
    assert.equal(app.S.bracket.West[0], 'West-1');
  } finally { awaiting(false); }
});
