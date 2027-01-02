const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp, finalGame } = require('./_harness');

/* autoAdvanceBracket() fills a Final Four slot only for a final between exactly the two teams of that slot. Found by
 * changing js/20-live.js one operator at a time: with "both teams match" loosened to "one team matches", or with the
 * "champion already set" check gone, the whole suite stayed green. No app code changes with this file. */

function finalFourApp() {
  const app = createApp();
  const b = app.S.bracket;
  b.South[14] = 'South-1'; b.East[14] = 'East-2'; b.Midwest[14] = 'Midwest-3'; b.West[14] = 'West-4';
  return app;
}
const T = (app, id) => app.S.teams.find(t => t.id === id);

test('autoAdvanceBracket: a final with only ONE team of a semifinal is not that semifinal', () => {
  const app = finalFourApp();
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'West-4'), T(app, 'South-1'), T(app, 'South-1'))), false);
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'South-1'), T(app, 'West-4'), T(app, 'South-1'))), false);
  assert.deepEqual(app.S.bracket.ff, [null, null, null]);
});

test('autoAdvanceBracket: a regional champion whose team is no longer in the pool is skipped, not an error', () => {
  const app = finalFourApp();
  app.S.bracket.East[14] = 'East-gone';
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'East-2'), T(app, 'South-1'), T(app, 'South-1'))), false);
  assert.deepEqual(app.S.bracket.ff, [null, null, null]);
});

test('autoAdvanceBracket: a final with only ONE of the two finalists is not the title game', () => {
  const app = finalFourApp();
  app.S.bracket.ff = ['East-2', 'Midwest-3', null];
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'East-2'), T(app, 'West-4'), T(app, 'East-2'))), false);
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'West-4'), T(app, 'East-2'), T(app, 'East-2'))), false);
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'West-4'), T(app, 'Midwest-3'), T(app, 'Midwest-3'))), false);
  assert.equal(app.S.bracket.ff[2], null);
});

test('autoAdvanceBracket: a champion already set is not replaced, and a title game with a finalist missing is left alone', () => {
  const app = finalFourApp();
  app.S.bracket.ff = ['East-2', 'Midwest-3', 'East-2'];
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'East-2'), T(app, 'Midwest-3'), T(app, 'Midwest-3'))), false);
  assert.equal(app.S.bracket.ff[2], 'East-2');
  app.S.bracket.ff = ['East-2', 'Midwest-gone', null];
  assert.equal(app.autoAdvanceBracket(finalGame(T(app, 'East-2'), T(app, 'Midwest-3'), T(app, 'East-2'))), false);
  assert.equal(app.S.bracket.ff[2], null);
});
