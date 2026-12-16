const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* checkGameFinals() records a tournament final when at least one of its two teams is in the pool. Found by changing
 * js/20-live.js one operator at a time: with that rule turned into "skip a final that has only its away team in the
 * pool" the whole suite stayed green. No app code changes with this file. */

function liveApp() {
  const app = createApp({ phase: 'live' });
  const writes = [];
  app.roomId = 'room1';
  app.db = { collection: () => ({ doc: () => ({ collection: () => ({ doc: (id) => ({
    get: async () => ({ exists: false }), set: async () => { writes.push(id); } }) }) }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  const feed = async (games) => { globalThis.__games = games; vm.runInThisContext('liveScores = globalThis.__games'); await app.checkGameFinals(); };
  return { app, writes, feed };
}
const outsider = (name) => ({ id: 'x-' + name, name, seed: 16, ncaaId: 'n-' + name, abbr: name.slice(0, 3).toUpperCase() });

test('checkGameFinals: a final is recorded when only its AWAY team is in the pool', async () => {
  const { app, writes, feed } = liveApp();
  const mine = app.S.teams.find(t => t.id === 'South-1');
  const g = finalGame(mine, outsider('elsewhere'), mine);
  await feed([g]);
  assert.deepEqual(writes, [g.id]);
});

test('checkGameFinals: a final is recorded when only its HOME team is in the pool', async () => {
  const { app, writes, feed } = liveApp();
  const mine = app.S.teams.find(t => t.id === 'East-3');
  const g = finalGame(outsider('faraway'), mine, mine);
  await feed([g]);
  assert.deepEqual(writes, [g.id]);
});

test('checkGameFinals: a final between two teams that are not in the pool is not recorded', async () => {
  const { writes, feed } = liveApp();
  const a = outsider('nobody'), b = outsider('noone');
  await feed([finalGame(a, b, a)]);
  assert.deepEqual(writes, []);
});
