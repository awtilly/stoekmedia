const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* The record checkGameFinals() stores for a final is what the "Game Final" / "UPSET!" push is built from. Found by
 * changing js/20-live.js one operator at a time: the suite stayed green with every seed in the record replaced by
 * "none", with the reporter replaced by "unknown", and with a win between two teams of the SAME seed marked as an
 * upset. No app code changes with this file. */

function liveApp() {
  const app = createApp({ phase: 'live' });
  const records = [];
  app.roomId = 'room1';
  app.db = { collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({
    get: async () => ({ exists: false }), set: async (d) => { records.push(d); } }) }) }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  const T = id => app.S.teams.find(t => t.id === id);
  const feed = async (games) => { globalThis.__games = games; vm.runInThisContext('liveScores = globalThis.__games'); await app.checkGameFinals(); };
  return { app, records, T, feed };
}

test('checkGameFinals: the stored record carries both seeds, the winner and loser seeds and who reported it', async () => {
  const { records, T, feed } = liveApp();
  await feed([finalGame(T('South-11'), T('South-6'), T('South-11'))]);
  assert.equal(records.length, 1);
  const r = records[0];
  assert.deepEqual([r.awaySeed, r.homeSeed, r.winnerSeed, r.loserSeed], [11, 6, 11, 6]);
  assert.equal(r.winnerName, 'South 11');
  assert.equal(r.isUpset, true, 'an 11 seed beating a 6 seed is an upset');
  assert.equal(r.reportedBy, 'p1');
});

test('checkGameFinals: the favourite winning is not an upset', async () => {
  const { records, T, feed } = liveApp();
  await feed([finalGame(T('South-1'), T('South-16'), T('South-1'))]);
  assert.equal(records.length, 1);
  assert.equal(records[0].isUpset, false);
});

test('checkGameFinals: a win between two teams of the same seed is not an upset', async () => {
  const { app, records, T, feed } = liveApp();
  for (const r of app.REGIONS) app.S.bracket[r][14] = r + '-1';
  await feed([finalGame(T('East-1'), T('South-1'), T('East-1'))]);
  assert.equal(records.length, 1);
  assert.equal(records[0].isUpset, false);
  assert.deepEqual([records[0].winnerSeed, records[0].loserSeed], [1, 1]);
});
