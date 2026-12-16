const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* A final whose report to the room failed (no connection) is tried again on the next poll. It must not also be
 * put on the list for the "30 seconds later, read the room and save the slot" check: that list is for finals another
 * phone reported first. Found by changing js/20-live.js one operator at a time: with that rule loosened the whole
 * suite stayed green. No app code changes with this file. */

test('checkGameFinals: a final whose report failed is not queued for the late bracket check, and is reported on the next poll', async () => {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext('_unsyncedAdvances.clear(); _pendingAdvance.clear();');
  let offline = true;
  const writes = [];
  app.roomId = 'room1';
  app.db = { collection: () => ({ doc: () => ({
    get: async () => ({ exists: false }),
    collection: () => ({ doc: (id) => ({
      get: async () => { if (offline) throw new Error('offline'); return { exists: false }; },
      set: async () => { writes.push(id); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  const T = id => app.S.teams.find(t => t.id === id);
  const g = finalGame(T('West-16'), T('West-1'), T('West-1'));
  g.id = 'report-failed-1';
  const feed = async (games) => { globalThis.__games = games; vm.runInThisContext('liveScores = globalThis.__games'); await app.checkGameFinals(); };

  await feed([g]);
  assert.equal(app.S.bracket.West[0], 'West-1', 'the bracket on this phone moved on');
  assert.deepEqual(writes, [], 'the report did not get through');
  assert.equal(app.eval('_unsyncedAdvances.size'), 0, 'not queued for the late check');

  offline = false;
  await feed([g]);
  assert.deepEqual(writes, ['report-failed-1'], 'reported on the next poll');
  assert.equal(app.eval('_unsyncedAdvances.size'), 0);
});
