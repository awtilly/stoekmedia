const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* A phone that was not the first to report a final keeps the game on a list and, half a minute later, reads the room
 * once to see whether the winner arrived there. While that read is out the page stays usable. The check that follows
 * the read compared only the visit counter, which Home does not change (only entering a room does): after Home the
 * check went on with the lobby on screen, saved, and drew the pool pages (with no room open: the offline pool's)
 * over the lobby. It now ends when the room it was started for is no longer the one on screen. */

const results = {};  // room -> [game ids reported there]
let roomRead = null; // when set, the read of the room document waits for this promise

function db() {
  return { collection: () => ({ doc: (r) => ({
    get: async () => { if (roomRead) await roomRead; return { exists: false, data: () => null }; },
    collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: (results[r] || []).includes(id) }),
      set: async () => { (results[r] = results[r] || []).push(id); }
    }) })
  }) }) };
}
function enter(room, visit) {
  const app = createApp({ phase: 'live' });
  app.roomId = room;
  globalThis._roomGeneration = visit; // connectToRoom counts it up at every entry
  app.db = db();
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  return app;
}
function home(visit) { // goHome(): no room, the offline pool's state in memory, the lobby on screen; the visit counter stays
  const app = createApp({ phase: 'live' });
  globalThis._roomGeneration = visit;
  app.db = db();
  app.syncGames = () => {};
  return app;
}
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
const tick = () => new Promise(r => setImmediate(r));

// One final another phone reported first, then a second check 31 s later whose room read is held open.
async function untilTheRoomReadIsOut(room, gameId, loser, winner) {
  results[room] = [gameId];
  const app = enter(room, 1);
  await feed(app, [game(app, gameId, loser, winner)]);
  assert.equal(app.__calls.saveState, 0, 'not the first reporter: nothing saved yet');
  let release;
  roomRead = new Promise(r => { release = r; });
  const realNow = Date.now;
  Date.now = () => realNow() + 31000;
  let second;
  try { second = feed(app, [game(app, gameId, loser, winner)]); await tick(); } finally { Date.now = realNow; }
  return { app, second, release: () => { roomRead = null; release(); } };
}

test('Home while the room is being read: the check ends, nothing is saved and nothing is drawn over the lobby', async () => {
  const run = await untilTheRoomReadIsOut('homeA', 'h1', 'South-16', 'South-1');
  const lobby = home(1);
  run.release();
  await run.second;
  assert.equal(lobby.__calls.saveState, 0, 'no save with the lobby on screen');
  assert.equal(lobby.__calls.render, 0, 'render() would draw the offline pool over the lobby');
  assert.equal(lobby.S.bracket.South[0], null, 'and the offline pool is not touched');
});

test('unchanged: staying in the room, the missing winner is saved after the read', async () => {
  const run = await untilTheRoomReadIsOut('homeB', 'h2', 'East-16', 'East-1');
  const before = run.app.__calls.saveState;
  run.release();
  await run.second;
  assert.equal(run.app.__calls.saveState, before + 1, 'the room did not have the winner: this phone saves it');
  assert.equal(run.app.S.bracket.East[0], 'East-1');
});

test('unchanged: Home and into another pool while the room is being read ends the check too', async () => {
  const run = await untilTheRoomReadIsOut('homeC', 'h3', 'West-16', 'West-1');
  const other = enter('homeD', 2);
  run.release();
  await run.second;
  assert.equal(other.__calls.saveState, 0);
  assert.equal(other.__calls.render, 0);
  assert.equal(other.S.bracket.West[0], null);
});
