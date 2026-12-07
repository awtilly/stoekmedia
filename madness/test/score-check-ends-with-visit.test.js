const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* A score check stops when its room was left while a report was out. It compared the room id only, so Home and
 * straight back into the SAME room let the old check go on in the new visit: it marked the final as handled and
 * saved from a screen the room had perhaps not loaded yet, and that save emptied finals other phones had saved.
 * The check now remembers the visit (_roomGeneration) too. The new visit runs its own check. */

const results = {}; // room -> [game ids reported there]
let hold = null;    // when set, the next report waits for this promise

function enter(room, visit) {
  const app = createApp({ phase: 'live' });
  app.roomId = room;
  globalThis._roomGeneration = visit; // connectToRoom counts it up at every entry
  app.db = { collection: () => ({ doc: (r) => ({
    get: async () => ({ exists: false, data: () => null }),
    collection: () => ({ doc: (id) => ({
      get: async () => ({ exists: (results[r] || []).includes(id) }),
      set: async () => { if (hold) await hold; (results[r] = results[r] || []).push(id); }
    }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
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

test('Home and back into the same room while a report is out: the old check saves nothing into the new visit', async () => {
  let release;
  hold = new Promise(r => { release = r; });
  let app = enter('visitA', 1);
  const first = feed(app, [game(app, 'v1', 'South-16', 'South-1')]);
  await tick();                 // the report is out
  app = enter('visitA', 2);     // Home, then the same pool again: a new visit, its screen not loaded yet
  hold = null;
  release();
  await first;
  assert.deepEqual(results.visitA, ['v1'], 'the report itself went through');
  assert.equal(app.__calls.saveState, 0, 'the check of the earlier visit does not save from the new visit\'s screen');
  assert.equal(app.S.bracket.South[0], null, 'and fills nothing on it');
});

test('the new visit then handles that final by itself', async () => {
  let release;
  hold = new Promise(r => { release = r; });
  let app = enter('visitB', 1);
  const first = feed(app, [game(app, 'v2', 'East-16', 'East-1')]);
  await tick();
  app = enter('visitB', 2);
  hold = null;
  release();
  await first;
  await feed(app, [game(app, 'v2', 'East-16', 'East-1')]);
  assert.equal(app.S.bracket.East[0], 'East-1', 'the slot is filled on the new visit\'s screen');
  assert.deepEqual(results.visitB, ['v2'], 'the result is not reported a second time');
});

test('inside one visit a report that takes its time still ends in one save', async () => {
  let release;
  hold = new Promise(r => { release = r; });
  const app = enter('visitC', 1);
  const first = feed(app, [game(app, 'v3', 'West-16', 'West-1')]);
  await tick();
  hold = null;
  release();
  await first;
  assert.deepEqual(results.visitC, ['v3']);
  assert.equal(app.S.bracket.West[0], 'West-1');
  assert.equal(app.__calls.saveState, 1, 'the first reporter saves the bracket');
});

test('a room left for another pool is still not saved into (the room check is unchanged)', async () => {
  let release;
  hold = new Promise(r => { release = r; });
  let app = enter('visitD', 1);
  const first = feed(app, [game(app, 'v4', 'Midwest-16', 'Midwest-1')]);
  await tick();
  app = enter('visitE', 2);
  hold = null;
  release();
  await first;
  assert.equal(app.__calls.saveState, 0);
  assert.equal(app.S.bracket.Midwest[0], null);
});
