const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* A room update can wipe two winners this phone had filled in: a first-round one and the second-round one that
 * builds on it. Each poll puts them back; the second-round one only fits once the first-round one is back, which is
 * what the second pass at the end of the poll is for. Found by changing js/20-live.js one operator at a time: with
 * that second pass turned into "nothing changed after all" the page was not redrawn and the suite stayed green.
 * No app code changes with this file. */

test('checkGameFinals: two wiped winners that build on each other are both put back in one poll, and the page is redrawn', async () => {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext('_unsyncedAdvances.clear(); _pendingAdvance.clear();');
  app.roomId = 'room1';
  app.db = { collection: () => { throw new Error('inside the 30 s wait nothing is read or written'); } };
  let synced = 0;
  app.syncGames = () => { synced++; };
  const T = id => app.S.teams.find(t => t.id === id);
  const first = finalGame(T('South-16'), T('South-1'), T('South-1')); first.id = 'second-pass-r64';
  const second = finalGame(T('South-8'), T('South-1'), T('South-1')); second.id = 'second-pass-r32';
  app.S.bracket.South[1] = 'South-8'; // the other first-round game is decided and still there
  // The later game is listed first, so the first pass meets it before its feeder is back.
  globalThis.__entries = [[second.id, { game: second, teamId: 'South-1', since: Date.now() }], [first.id, { game: first, teamId: 'South-1', since: Date.now() }]];
  vm.runInThisContext('for (const [id, e] of globalThis.__entries) _unsyncedAdvances.set(id, e); liveScores = [];');

  await app.checkGameFinals();

  assert.equal(app.S.bracket.South[0], 'South-1', 'the first-round winner is back');
  assert.equal(app.S.bracket.South.filter(x => x === 'South-1').length, 2, 'and so is the second-round one');
  assert.ok(app.__calls.render >= 1, 'the page was redrawn');
  assert.ok(synced >= 1, 'the game list was rebuilt');
  assert.equal(app.__calls.saveState, 0, 'inside the 30 s wait this phone does not save the room');
});
