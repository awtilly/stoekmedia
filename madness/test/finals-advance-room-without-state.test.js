const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* 30 s after a final a phone that was not the first to report it reads the room once and saves the winner's slot
 * if the room does not have it. Found by changing js/20-live.js one operator at a time: when that read returned a
 * room document WITHOUT a saved pool in it, the rule "nothing to compare against = save" could be broken (the read
 * then counted as failed and was repeated on every poll, and the slot was never saved) with the whole suite green.
 * No app code changes with this file. */
const realNow = Date.now;
let clock = 2_000_000;
test.beforeEach(() => { clock = 2_000_000; Date.now = () => clock; });
test.after(() => { Date.now = realNow; });

function liveApp(gameId, roomDoc) {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext('_unsyncedAdvances.clear(); _pendingAdvance.clear();');
  const t = { app, reads: 0 };
  app.roomId = 'room1';
  app.db = { collection: () => ({ doc: () => ({
    get: async () => { t.reads++; return roomDoc; },
    collection: () => ({ doc: () => ({ get: async () => ({ exists: true }), set: async () => { throw new Error('this phone is not the first reporter'); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  t.feed = async (games) => { globalThis.__games = games; vm.runInThisContext('liveScores = globalThis.__games'); await app.checkGameFinals(); };
  t.T = id => app.S.teams.find(x => x.id === id);
  t.gameId = gameId;
  return t;
}

async function lateCheck(t, region) {
  const g = finalGame(t.T(region + '-16'), t.T(region + '-1'), t.T(region + '-1'));
  g.id = t.gameId;
  await t.feed([g]);
  assert.equal(t.app.S.bracket[region][0], region + '-1', 'advanced on this phone');
  assert.equal(t.app.__calls.saveState, 0, 'not the first reporter: no save yet');
  clock += 31_000;
  await t.feed([]);
  return t;
}

test('a room document that holds no saved pool: the winner is saved after the 30 s wait, and the room is read once', async () => {
  const t = await lateCheck(liveApp('nostate-1', { exists: true, data: () => ({ adminPin: 'salt:hash' }) }), 'South');
  assert.equal(t.reads, 1);
  assert.equal(t.app.__calls.saveState, 1);
  await t.feed([]);
  assert.equal(t.reads, 1, 'not read again on the next poll');
  assert.equal(t.app.__calls.saveState, 1);
});

test('a room document that is not there: the same, saved once and not read again', async () => {
  const t = await lateCheck(liveApp('nostate-2', { exists: false }), 'East');
  assert.equal(t.reads, 1);
  assert.equal(t.app.__calls.saveState, 1);
  await t.feed([]);
  assert.equal(t.reads, 1);
});
