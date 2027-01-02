const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Found by changing js/70-logic.js one operator or one number at a time and running the whole suite: each change
 * named below left every test green. These tests pin the lines where such a change alters what a pool sees.
 * No app code changes with this file. */

const champs = (app) => { for (const r of ['South', 'East', 'Midwest', 'West']) app.S.bracket[r][14] = r + '-1'; };

test('seedClass: seeds 1-4 are top, 5-8 mid, 9 and up low', () => {
  const app = createApp();
  assert.deepEqual([1, 4, 5, 8, 9, 16].map(s => app.seedClass(s)),
    ['seed-top', 'seed-top', 'seed-mid', 'seed-mid', 'seed-low', 'seed-low']);
});

test('playerColor: one colour per player by join order; an unknown id gets the first colour', () => {
  const app = createApp();
  const colors = app.eval('PLAYER_COLORS');
  app.S.players = [{ id: 'a', name: 'A', teamIds: [] }, { id: 'b', name: 'B', teamIds: [] }];
  assert.equal(app.playerColor('a'), colors[0]);
  assert.equal(app.playerColor('b'), colors[1]);
  assert.equal(app.playerColor('gone'), colors[0]);
});

test('ownerOf: finds the player holding a team, also past a player record without a team list', () => {
  const app = createApp();
  app.S.players = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', teamIds: ['South-1'] }];
  assert.equal(app.ownerOf('South-1').id, 'b');
  assert.equal(app.ownerOf('South-2'), null);
});

test('teamDisplayName / teamRecordDisplay: both names until the First Four game is settled, one after', () => {
  const app = createApp();
  const pair = [{ name: 'Howard', record: '18-14' }, { name: 'UMBC', record: '' }];
  const open = { name: 'Howard / UMBC', record: '', playIn: true, playInResolved: false, playInTeams: pair };
  assert.equal(app.teamDisplayName(open), 'Howard / UMBC');
  assert.equal(app.teamRecordDisplay(open), '18-14');
  const settled = { name: 'Howard', record: '19-14', playIn: true, playInResolved: true, playInTeams: pair };
  assert.equal(app.teamDisplayName(settled), 'Howard');
  assert.equal(app.teamRecordDisplay(settled), '19-14');
  assert.equal(app.teamRecordDisplay({ name: 'Duke' }), '', 'no record stored: empty text, not "undefined"');
});

test('resolvePlayIn: an ordinary team or an unknown id is left alone; the winner brings its record', async () => {
  const app = createApp();
  await app.resolvePlayIn('South-1', 0);
  await app.resolvePlayIn('no-such-team', 0);
  assert.equal(app.S.teams.find(t => t.id === 'South-1').name, 'South 1');
  assert.equal(app.__calls.saveState, 0);
  app.S.teams = [{ id: 'mw16', name: 'Howard / UMBC', seed: 16, region: 'Midwest', playIn: true, playInResolved: false,
    playInTeams: [{ name: 'Howard', ncaaId: 'howard', record: '18-14' }, { name: 'UMBC', ncaaId: 'umbc' }] }];
  await app.resolvePlayIn('mw16', 0);
  assert.equal(app.S.teams[0].record, '18-14');
  assert.equal(app.S.teams[0].abbr, '');
});

test('autoResolvePlayIns: a pool without an open First Four slot never asks the feed', async () => {
  const app = createApp();
  let asked = 0;
  app.fetch = async () => { asked++; return { ok: true, json: async () => ({ championships: [] }) }; };
  app.eval('_lastAutoResolve = 0');
  await app.autoResolvePlayIns();
  assert.equal(asked, 0);
});

test('autoResolvePlayIns: with a slot still open it asks the feed once, and not again within the hour', async () => {
  const app = createApp();
  let asked = 0;
  app.fetch = async () => { asked++; return { ok: true, json: async () => ({ championships: [] }) }; };
  app.S.teams = [{ id: 'mw16', name: 'X / Y', seed: 16, region: 'Midwest', playIn: true, playInResolved: false,
    playInTeams: [{ name: 'X', ncaaId: 'x' }, { name: 'Y', ncaaId: 'y' }] }];
  app.eval('_lastAutoResolve = 0');
  await app.autoResolvePlayIns();
  assert.equal(asked, 1);
  await app.autoResolvePlayIns();
  assert.equal(asked, 1, 'a second call a moment later does not ask again');
});

test('snakeOrder: the direction keeps alternating past the third round', () => {
  const app = createApp();
  assert.equal(app.snakeOrder(['a', 'b', 'c'], 15).join(''), 'abc' + 'cba' + 'abc' + 'cba' + 'abc');
});

test('advanceTeam: a new regional semifinal winner clears a regional final that the old winner had won', async () => {
  const app = createApp();
  const b = app.S.bracket.South;
  // lower half of the region: 6/11, 3/14, 7/10, 2/15 -> games 10 and 11 -> game 13; game 14 is the regional final
  b[4] = 'South-6'; b[5] = 'South-3'; b[6] = 'South-7'; b[7] = 'South-2';
  b[10] = 'South-3'; b[11] = 'South-2'; b[13] = 'South-2';
  b[0] = 'South-1'; b[1] = 'South-8'; b[2] = 'South-5'; b[3] = 'South-4'; b[8] = 'South-1'; b[9] = 'South-4'; b[12] = 'South-1';
  b[14] = 'South-2';
  await app.advanceTeam('South', 13, 'South-3');
  assert.equal(b[13], 'South-3');
  assert.equal(b[14], null, 'South-2 is no longer in the regional final');
});

test('advanceTeam: correcting one game keeps a later winner that came through the other side', async () => {
  const app = createApp();
  const b = app.S.bracket.South;
  b[0] = 'South-1'; b[1] = 'South-8'; b[8] = 'South-1';
  await app.advanceTeam('South', 1, 'South-9');
  assert.equal(b[1], 'South-9');
  assert.equal(b[8], 'South-1', 'South-1 still won its second-round game');
});

test('advanceFF: changing one semifinal keeps a champion who came from the other semifinal', async () => {
  let app = createApp();
  champs(app);
  app.S.bracket.ff = ['South-1', 'Midwest-1', 'South-1'];
  await app.advanceFF(1, 'West-1');
  assert.deepEqual(app.S.bracket.ff, ['South-1', 'West-1', 'South-1']);
  app = createApp();
  champs(app);
  app.S.bracket.ff = ['South-1', 'Midwest-1', 'Midwest-1'];
  await app.advanceFF(0, 'East-1');
  assert.deepEqual(app.S.bracket.ff, ['East-1', 'Midwest-1', 'Midwest-1']);
});

test('cascadeFF: a champion stays while it is one of the two finalists and is cleared when it is neither', () => {
  const app = createApp();
  champs(app);
  app.S.bracket.ff = ['South-1', 'Midwest-1', 'South-1'];
  app.cascadeFF();
  assert.equal(app.S.bracket.ff[2], 'South-1');
  app.S.bracket.ff = ['South-1', 'Midwest-1', 'Midwest-1'];
  app.cascadeFF();
  assert.equal(app.S.bracket.ff[2], 'Midwest-1');
  app.S.bracket.ff = ['South-1', 'Midwest-1', 'East-1'];
  app.cascadeFF();
  assert.deepEqual(app.S.bracket.ff, ['South-1', 'Midwest-1', null]);
});

test('clearFFGame: clearing a semifinal that is already empty, with no champion, saves nothing', async () => {
  const app = createApp();
  champs(app);
  app.S.bracket.ff = [null, 'Midwest-1', null];
  await app.clearFFGame(0);
  assert.equal(app.__calls.saveState, 0);
  assert.deepEqual(app.S.bracket.ff, [null, 'Midwest-1', null]);
});

test('longPressAction: a region slot with no game number is not game 0', () => {
  const app = createApp();
  assert.equal(app.longPressAction('r:South:'), null);
});

test('a one-finger hold on a slot still clears it when the touch carries its touches list', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    const el = { getAttribute: (k) => (k === 'data-lp' ? 'r:South:3' : null) };
    el.closest = (sel) => (sel === '[data-lp]' ? el : null);
    app.onBracketTouchStart({ target: el, touches: [{}] });
    mock.timers.tick(500);
    await new Promise((r) => setImmediate(r));
    assert.equal(app.S.bracket.South[3], null);
  } finally {
    mock.timers.reset();
  }
});

test('ffPairsValid: a pairing must be two pairs of two regions; anything else falls back to the default', () => {
  const app = createApp();
  assert.equal(app.ffPairsValid([['South', 'West'], ['East', 'Midwest']]), true);
  assert.equal(app.ffPairsValid([['South', 'East', 'Midwest'], ['West']]), false);
  assert.equal(app.ffPairsValid([['South', 'East'], ['Midwest', 'Midwest']]), false);
  app.S.ffPairs = [['South', 'East', 'Midwest'], ['West']];
  assert.deepEqual(app.ffPairs(), [['South', 'East'], ['Midwest', 'West']]);
});

test('syncGames: a decided game with one side unknown is left out instead of stopping the page', () => {
  const app = createApp();
  // second round: South-1 advanced, the 8/9 game was taken back afterwards
  app.S.bracket.South[0] = 'South-1'; app.S.bracket.South[8] = 'South-1';
  app.syncGames();
  assert.deepEqual(app.S.games.map(g => g.id), ['South_0']);
  // semifinal: one regional champion missing
  app.S.bracket.South[14] = 'South-1'; app.S.bracket.ff = ['South-1', null, null];
  app.syncGames();
  assert.equal(app.S.games.some(g => g.id === 'ff_0'), false);
  // title game: one finalist missing
  app.S.bracket.ff = ['South-1', null, 'South-1'];
  app.syncGames();
  assert.equal(app.S.games.some(g => g.id === 'champ'), false);
});

test('invite codes: 4 to 12 letters or digits; a bad code never replaces a remembered one', () => {
  const app = createApp();
  assert.equal(app.sanitizeJoinKey('abc'), '');
  assert.equal(app.sanitizeJoinKey('abcd'), 'ABCD');
  assert.equal(app.sanitizeJoinKey('ABCDEFGH2345'), 'ABCDEFGH2345');
  assert.equal(app.sanitizeJoinKey('ABCDEFGH23456'), '');
  app.rememberJoinKey('POOL', 'GOODKEY');
  app.rememberJoinKey('POOL', '!!');
  assert.equal(app.knownJoinKey('POOL'), 'GOODKEY');
  app.rememberJoinKey('', 'OTHERKEY');
  assert.equal(app.localStorage.length, 1, 'nothing is stored without a room code');
});

test('scoring: a round set to 0 points is worth 0, and teamWins counts only that team', () => {
  const app = createApp();
  app.S.ub = false;
  app.S.rp = { 1: 0, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32 };
  app.S.bracket.South[0] = 'South-1'; app.S.bracket.South[1] = 'South-8'; app.S.bracket.South[8] = 'South-1';
  app.syncGames();
  assert.equal(app.gamePoints(app.S.games.find(g => g.id === 'South_0')), 0);
  assert.equal(app.teamPoints('South-1'), 2);
  assert.equal(app.teamWins('South-1'), 2);
  assert.equal(app.teamWins('South-8'), 1);
  assert.equal(app.teamWins('South-9'), 0);
});
