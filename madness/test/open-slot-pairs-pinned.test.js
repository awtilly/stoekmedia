const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp, finalGame } = require('./_harness');

/*
 * The three small helpers of the walk for open slots, asked directly: openSlotPairs() (which pairs of teams the
 * walk looks for in the finished games of earlier days), isFirstRoundGame() and bracketWinnerCount().
 * The walk's own tests (catchup-open-slots*.test.js) reach them only through a whole walk.
 */
const n = (region, seed) => 'n-' + region.toLowerCase() + '-' + seed;

// every game of the named regions decided, the 1 seed its champion; the other regions untouched (all open)
function decided(app, regions) {
  for (const r of regions) for (let gi = 0; gi < 15; gi++) app.S.bracket[r][gi] = r + '-1';
}
const later = (pairs) => pairs.filter(p => !p.first);

test('openSlotPairs: an untouched bracket gives the 32 first-round pairs, each marked as first round', () => {
  const app = createApp({ phase: 'live' });
  const pairs = app.openSlotPairs();
  assert.equal(pairs.length, 32);
  assert.ok(pairs.every(p => p.first === true));
  const R = app.REGIONS;
  assert.deepEqual(pairs[0], { a: n(R[0], 1), b: n(R[0], 16), first: true });
});

test('openSlotPairs: a second-round slot with both teams in is a pair that is NOT marked as first round', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  const r = R[0];
  const a = app.getTeamForSlot(r, 0, 0), b = app.getTeamForSlot(r, 1, 0);
  app.S.bracket[r][0] = a.id; app.S.bracket[r][1] = b.id;
  const pairs = app.openSlotPairs();
  assert.equal(pairs.length, 31, '30 first-round games left in 4 regions, and the one second-round game');
  assert.deepEqual(later(pairs), [{ a: a.ncaaId, b: b.ncaaId, first: false }]);
  assert.equal(pairs.filter(p => p.first).length, 30);
});

test('openSlotPairs: a decided slot and a slot with one team missing give no pair', () => {
  const app = createApp({ phase: 'live' });
  const r = app.REGIONS[0];
  const a = app.getTeamForSlot(r, 0, 0);
  app.S.bracket[r][0] = a.id; // game 0 decided, game 8 has one team only
  const pairs = app.openSlotPairs();
  assert.equal(pairs.length, 31);
  assert.deepEqual(later(pairs), []);
  assert.ok(!pairs.some(p => p.a === a.ncaaId || p.b === a.ncaaId));
});

test('openSlotPairs: a team without a feed id gives no pair', () => {
  const app = createApp({ phase: 'live' });
  const r = app.REGIONS[0];
  app.getTeamForSlot(r, 0, 1).ncaaId = '';
  assert.equal(app.openSlotPairs().length, 31);
});

test('openSlotPairs: four regional champions and no semifinal in: all six pairs of two champions, none first round', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  decided(app, R);
  const c = R.map(r => n(r, 1));
  assert.deepEqual(app.openSlotPairs(), [
    { a: c[0], b: c[1], first: false }, { a: c[0], b: c[2], first: false }, { a: c[0], b: c[3], first: false },
    { a: c[1], b: c[2], first: false }, { a: c[1], b: c[3], first: false }, { a: c[2], b: c[3], first: false }
  ]);
});

test('openSlotPairs: the same with a bracket that has no Final Four list at all', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  decided(app, R);
  delete app.S.bracket.ff;
  assert.equal(app.openSlotPairs().length, 6);
  assert.ok(app.openSlotPairs().every(p => p.first === false && p.a !== p.b));
});

test('openSlotPairs: two and three regional champions give one and three semifinal pairs', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  decided(app, [R[0], R[2]]);
  assert.deepEqual(later(app.openSlotPairs()), [{ a: n(R[0], 1), b: n(R[2], 1), first: false }]);
  decided(app, [R[3]]);
  assert.deepEqual(later(app.openSlotPairs()), [
    { a: n(R[0], 1), b: n(R[2], 1), first: false }, { a: n(R[0], 1), b: n(R[3], 1), first: false }, { a: n(R[2], 1), b: n(R[3], 1), first: false }
  ]);
  assert.equal(app.openSlotPairs().length, 3 + 8, 'the one region still to play has its eight first-round pairs');
});

test('openSlotPairs: one regional champion alone gives no semifinal pair', () => {
  const app = createApp({ phase: 'live' });
  decided(app, [app.REGIONS[1]]);
  assert.deepEqual(later(app.openSlotPairs()), []);
});

test('openSlotPairs: one semifinal in (either place): the pairs of the champions NOT through yet, and no title game', () => {
  for (const place of [0, 1]) {
    const app = createApp({ phase: 'live' });
    const R = app.REGIONS;
    decided(app, R);
    app.S.bracket.ff[place] = R[1] + '-1';
    const c = [R[0], R[2], R[3]].map(r => n(r, 1));
    assert.deepEqual(app.openSlotPairs(), [
      { a: c[0], b: c[1], first: false }, { a: c[0], b: c[2], first: false }, { a: c[1], b: c[2], first: false }
    ], 'semifinal winner in place ' + place);
  }
});

test('openSlotPairs: both semifinals in and no champion: the title game only, in the order of the two places', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  decided(app, R);
  app.S.bracket.ff[0] = R[2] + '-1'; app.S.bracket.ff[1] = R[1] + '-1';
  assert.deepEqual(app.openSlotPairs(), [{ a: n(R[2], 1), b: n(R[1], 1), first: false }]);
});

test('openSlotPairs: a champion set: nothing is open', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  decided(app, R);
  app.S.bracket.ff = [R[2] + '-1', R[1] + '-1', R[1] + '-1'];
  assert.deepEqual(app.openSlotPairs(), []);
});

test('openSlotPairs: a champion set by hand over ONE semifinal winner: the other semifinal is still looked for', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  decided(app, R);
  app.S.bracket.ff = [null, R[1] + '-1', R[1] + '-1'];
  const c = [R[0], R[2], R[3]].map(r => n(r, 1));
  assert.deepEqual(app.openSlotPairs(), [
    { a: c[0], b: c[1], first: false }, { a: c[0], b: c[2], first: false }, { a: c[1], b: c[2], first: false }
  ]);
});

test('isFirstRoundGame: two teams of one region whose seeds add up to 17, and nothing else', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  const T = id => app.S.teams.find(t => t.id === id);
  const g = (a, b) => finalGame(T(a), T(b), T(a));
  assert.equal(app.isFirstRoundGame(g(R[0] + '-1', R[0] + '-16')), true);
  assert.equal(app.isFirstRoundGame(g(R[0] + '-12', R[0] + '-5')), true);
  assert.equal(app.isFirstRoundGame(g(R[0] + '-1', R[1] + '-16')), false, 'a 1 against a 16 of ANOTHER region is a later game');
  assert.equal(app.isFirstRoundGame(g(R[0] + '-1', R[0] + '-8')), false, 'same region, second round');
  assert.equal(app.isFirstRoundGame(g(R[0] + '-1', R[1] + '-1')), false);
  const stranger = g(R[0] + '-1', R[0] + '-16');
  stranger.home.ncaaId = 'not-in-this-pool';
  assert.equal(app.isFirstRoundGame(stranger), false);
  stranger.home.ncaaId = n(R[0], 16); stranger.away.ncaaId = 'not-in-this-pool';
  assert.equal(app.isFirstRoundGame(stranger), false);
});

test('isFirstRoundGame: seeds kept as text count too', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  const T = id => app.S.teams.find(t => t.id === id);
  T(R[3] + '-3').seed = '3'; T(R[3] + '-14').seed = '14';
  assert.equal(app.isFirstRoundGame(finalGame(T(R[3] + '-14'), T(R[3] + '-3'), T(R[3] + '-3'))), true);
});

test('bracketWinnerCount: counts every winner set, in the regions and the Final Four, from zero', () => {
  const app = createApp({ phase: 'live' });
  const R = app.REGIONS;
  assert.equal(app.bracketWinnerCount(), 0);
  app.S.bracket[R[0]][0] = R[0] + '-1';
  assert.equal(app.bracketWinnerCount(), 1);
  app.S.bracket[R[3]][14] = R[3] + '-2'; app.S.bracket.ff[1] = R[3] + '-2';
  assert.equal(app.bracketWinnerCount(), 3);
  decided(app, R);
  app.S.bracket.ff = [R[0] + '-1', R[3] + '-1', R[0] + '-1'];
  assert.equal(app.bracketWinnerCount(), 63);
  app.S.bracket.note = 'not a list';
  assert.equal(app.bracketWinnerCount(), 63, 'only lists are counted');
  app.S.bracket = null;
  assert.equal(app.bracketWinnerCount(), 0);
});
