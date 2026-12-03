const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* A phone keeps a list of the finals it has already handled and skipped them for good. When another phone then
 * saved an older whole copy of the pool over the bracket, the winner of such a game was gone and nothing put it
 * back until the app was restarted. A handled final that is still on the scoreboard and whose slot is empty again
 * is now filled again, and 30 s later saved if the room still lacks it (the same check a non-first reporter uses).
 * Game ids are unique per test because 20-live.js keeps its lists for the whole process. */
const realNow = Date.now;
let clock = 2_000_000;
test.beforeEach(() => { clock = 2_000_000; Date.now = () => clock; });
test.after(() => { Date.now = realNow; });

function liveApp(existingIds) {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext('_unsyncedAdvances.clear(); _pendingAdvance.clear()');
  const writes = existingIds.map(id => ({ id }));
  const room = { reads: 0, bracket: null };
  app.roomId = 'room1';
  app.db = { collection: () => ({ doc: () => ({
    get: async () => { room.reads++; return { exists: true, data: () => ({ state: JSON.stringify({ bracket: room.bracket }) }) }; },
    collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: writes.some(w => w.id === id) }), set: async (d) => { writes.push({ id, ...d }); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  const T = id => app.S.teams.find(t => t.id === id);
  const feed = async (games) => { globalThis.__games = games; vm.runInThisContext('liveScores = globalThis.__games'); await app.checkGameFinals(); };
  const snapshotBracket = () => JSON.parse(JSON.stringify(app.S.bracket));
  return { app, writes, room, T, feed, snapshotBracket };
}
const withId = (g, id) => { g.id = id; return g; };

test('a handled final whose winner another phone\'s save took back is filled again and saved once the room is seen to lack it', async () => {
  const { app, room, T, feed, snapshotBracket } = liveApp([]);
  const game = withId(finalGame(T('South-16'), T('South-1'), T('South-1')), 'rfr-a');
  await feed([game]); // this phone is the first reporter: advanced, reported, saved
  assert.equal(app.S.bracket.South[0], 'South-1');
  assert.equal(app.__calls.saveState, 1);
  clock += 120_000;
  app.S.bracket.South[0] = null; // an older whole copy of the pool arrived
  room.bracket = snapshotBracket();
  await feed([game]);
  assert.equal(app.S.bracket.South[0], 'South-1', 'filled again on this phone at the next check');
  assert.equal(app.__calls.saveState, 1, 'not saved inside the 30 s grace');
  assert.equal(room.reads, 0);
  clock += 31_000;
  await feed([game]);
  assert.equal(room.reads, 1, 'the room is read once');
  assert.equal(app.__calls.saveState, 2, 'the room lacks the winner: saved');
  await feed([game]);
  assert.equal(room.reads, 1);
  assert.equal(app.__calls.saveState, 2, 'saved exactly once');
});

test('a phone that was not the first reporter repairs it too', async () => {
  const { app, room, T, feed, snapshotBracket } = liveApp(['rfr-b']);
  const game = withId(finalGame(T('East-16'), T('East-1'), T('East-1')), 'rfr-b');
  await feed([game]);
  room.bracket = snapshotBracket(); // the room has the winner
  clock += 31_000;
  await feed([game]); // the 30 s check finds nothing to do
  assert.equal(app.__calls.saveState, 0);
  const readsBefore = room.reads;
  clock += 600_000;
  app.S.bracket.East[0] = null;
  room.bracket = snapshotBracket(); // the winner is gone from the room
  await feed([game]);
  assert.equal(app.S.bracket.East[0], 'East-1');
  clock += 31_000;
  await feed([game]);
  assert.equal(room.reads, readsBefore + 1);
  assert.equal(app.__calls.saveState, 1);
});

test('when only this phone\'s copy lost the winner and the room still has it, nothing is saved', async () => {
  const { app, room, T, feed, snapshotBracket } = liveApp([]);
  const game = withId(finalGame(T('Midwest-16'), T('Midwest-1'), T('Midwest-1')), 'rfr-c');
  await feed([game]);
  room.bracket = snapshotBracket(); // the room has the winner
  assert.equal(app.__calls.saveState, 1);
  clock += 120_000;
  app.S.bracket.Midwest[0] = null;
  await feed([game]);
  assert.equal(app.S.bracket.Midwest[0], 'Midwest-1');
  clock += 31_000;
  await feed([game]);
  assert.equal(room.reads, 1);
  assert.equal(app.__calls.saveState, 1, 'no second save');
});

test('a winner changed by hand to the other team is left alone', async () => {
  const { app, room, T, feed, snapshotBracket } = liveApp([]);
  const game = withId(finalGame(T('West-16'), T('West-1'), T('West-1')), 'rfr-d');
  await feed([game]);
  app.S.bracket.West[0] = 'West-16'; // the commissioner's correction
  room.bracket = snapshotBracket();
  clock += 120_000;
  await feed([game]);
  clock += 31_000;
  await feed([game]);
  assert.equal(app.S.bracket.West[0], 'West-16');
  assert.equal(app.__calls.saveState, 1, 'only the first report saved');
  assert.equal(room.reads, 0);
});

test('a game that is no longer on the scoreboard is not put back', async () => {
  const { app, T, feed } = liveApp([]);
  const game = withId(finalGame(T('South-15'), T('South-2'), T('South-2')), 'rfr-e');
  await feed([game]);
  const slot = app.S.bracket.South.indexOf('South-2');
  assert.ok(slot >= 0);
  clock += 120_000;
  app.S.bracket.South[slot] = null;
  await feed([]);
  assert.equal(app.S.bracket.South[slot], null);
  assert.equal(app.__calls.saveState, 1);
});
