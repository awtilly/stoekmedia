const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* A long press (or right-click) on a Final Four slot clears that game's winner. Clearing a decided semifinal also
 * takes the champion off, since the title game is open again. But the check also let a hold on a semifinal with NO
 * winner through whenever a champion was set: with one semifinal decided and its winner already tapped as
 * champion, a hold on a team of the other, still undecided semifinal took the champion off for the whole pool,
 * although there was nothing to clear in the game that was held. A hold on a game without a winner does nothing. */
const finalFour = () => {
  const app = createApp();
  for (const r of ['South', 'East', 'Midwest', 'West']) app.S.bracket[r][14] = r + '-1';
  const pairs = app.ffPairs();
  return { app, semi0: pairs[0][0] + '-1', semi1: pairs[1][0] + '-1' };
};

test('a hold on an undecided semifinal leaves the champion tapped from the other semifinal', async () => {
  const { app, semi1 } = finalFour();
  await app.advanceFF(1, semi1);
  await app.advanceFF(2, semi1);
  assert.deepEqual(app.S.bracket.ff, [null, semi1, semi1], 'one semifinal decided, its winner tapped as champion');
  const saves = app.__calls.saveState;
  await app.clearFFGame(0);
  assert.deepEqual(app.S.bracket.ff, [null, semi1, semi1], 'the champion stays');
  assert.equal(app.__calls.saveState, saves, 'nothing is saved');
});

test('the same for the other semifinal', async () => {
  const { app, semi0 } = finalFour();
  await app.advanceFF(0, semi0);
  await app.advanceFF(2, semi0);
  const saves = app.__calls.saveState;
  await app.clearFFGame(1);
  assert.deepEqual(app.S.bracket.ff, [semi0, null, semi0]);
  assert.equal(app.__calls.saveState, saves);
});

test('a hold on a decided semifinal still clears it and the champion', async () => {
  const { app, semi0, semi1 } = finalFour();
  await app.advanceFF(0, semi0);
  await app.advanceFF(1, semi1);
  await app.advanceFF(2, semi1);
  const saves = app.__calls.saveState;
  await app.clearFFGame(0);
  assert.deepEqual(app.S.bracket.ff, [null, semi1, null], 'the title game is open again, also when the champion came from the other semifinal');
  assert.equal(app.__calls.saveState, saves + 1);
});

test('a hold on the title game clears the champion alone; a second hold does nothing', async () => {
  const { app, semi0, semi1 } = finalFour();
  await app.advanceFF(0, semi0);
  await app.advanceFF(1, semi1);
  await app.advanceFF(2, semi0);
  const saves = app.__calls.saveState;
  await app.clearFFGame(2);
  assert.deepEqual(app.S.bracket.ff, [semi0, semi1, null]);
  await app.clearFFGame(2);
  assert.equal(app.__calls.saveState, saves + 1, 'saved once');
});
