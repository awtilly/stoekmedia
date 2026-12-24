const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The three small questions the look-back for a missed earlier game asks, each answered directly:
 * does this finished game still wait on a game before it, which round can two teams meet in, and is the missing
 * earlier game in today's list (then the ordinary score check owns it). The existing tests reach them through
 * whole walks; a number of single lines could be changed without any of those noticing.
 */
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; ' +
  '_feederWalkDone = null; _feederWalkBusy = false; _feederWalkAt = 0; _openWalkDone = null; _openWalkBusy = false; _openWalkAt = 0;';

function setup() {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  const T = id => app.S.teams.find(t => t.id === id);
  const game = (away, home, winner, id) => { const g = finalGame(T(away), T(home), T(winner)); if (id) g.id = id; return g; };
  const waits = (g) => { globalThis.__g = g; try { return vm.runInThisContext('finalWaitsOnFeeder(globalThis.__g)'); } finally { delete globalThis.__g; } };
  const round = (g) => { globalThis.__g = g; try { return vm.runInThisContext('meetRound(globalThis.__g)'); } finally { delete globalThis.__g; } };
  const today = (w, list) => {
    globalThis.__w = w; globalThis.__list = list;
    try { vm.runInThisContext('liveScores = globalThis.__list'); return vm.runInThisContext('feederIsToday(globalThis.__w)'); }
    finally { vm.runInThisContext('liveScores = []'); delete globalThis.__w; delete globalThis.__list; }
  };
  const champions = () => { for (const r of ['South', 'East', 'West', 'Midwest']) app.S.bracket[r][14] = r + '-1'; };
  return { app, T, game, waits, round, today, champions, done: () => vm.runInThisContext(RESET) };
}

test('a final of a game the bracket already holds does not wait, whichever of its two teams won', () => {
  const t = setup();
  try {
    t.app.S.bracket.South[0] = 'South-1';
    assert.equal(t.waits(t.game('South-16', 'South-1', 'South-1')), false, 'the favourite won');
    t.app.S.bracket.South[0] = 'South-16';
    assert.equal(t.waits(t.game('South-16', 'South-1', 'South-16')), false, 'the underdog won');
    assert.equal(t.waits(t.game('South-1', 'South-16', 'South-16')), false, 'the same with home and away the other way round');
  } finally { t.done(); }
});

test('a final with a team this pool does not have never waits on an earlier game', () => {
  const t = setup();
  try {
    const g = t.game('South-8', 'South-1', 'South-1'); g.away.ncaaId = 'not-in-this-pool';
    assert.equal(t.waits(g), false);
    const h = t.game('South-8', 'South-1', 'South-1'); h.home.ncaaId = 'not-in-this-pool';
    assert.equal(t.waits(h), false);
  } finally { t.done(); }
});

test('the title game does not wait once both semifinal winners are in, in either order', () => {
  const t = setup();
  try {
    t.champions();
    const g = t.game('East-1', 'South-1', 'South-1');
    t.app.S.bracket.ff = ['South-1', 'East-1', null];
    assert.equal(t.waits(g), false, 'the winner in the first semifinal spot');
    t.app.S.bracket.ff = ['East-1', 'South-1', null];
    assert.equal(t.waits(g), false, 'the winner in the second semifinal spot');
  } finally { t.done(); }
});

test('a semifinal already taken does not wait; with the other semifinal still missing it does (it may be the title game)', () => {
  const t = setup();
  try {
    t.champions();
    const g = t.game('East-1', 'South-1', 'South-1');
    t.app.S.bracket.ff = ['South-1', 'West-1', null];
    assert.equal(t.waits(g), false, 'both semifinals decided, no champion yet');
    t.app.S.bracket.ff = ['South-1', null, null];
    assert.equal(t.waits(g), true, 'the other semifinal is missing');
    t.app.S.bracket.ff = [null, 'South-1', null];
    assert.equal(t.waits(g), true, 'the same from the second spot');
  } finally { t.done(); }
});

test('a Final Four game waits while its winner is in neither semifinal spot, or while its loser\'s regional final is missing', () => {
  const t = setup();
  try {
    t.champions();
    const g = t.game('East-1', 'South-1', 'South-1');
    t.app.S.bracket.ff = ['West-1', 'Midwest-1', null];
    assert.equal(t.waits(g), true, 'both spots hold other teams');
    t.app.S.bracket.East[14] = null; // East's regional final was missed
    t.app.S.bracket.ff = ['South-1', 'West-1', null];
    assert.equal(t.waits(g), true, 'the loser is no regional champion in this bracket yet');
  } finally { t.done(); }
});

test('the round two teams meet in: a 1 seed listed first, and a team without a bracket seed', () => {
  const t = setup();
  try {
    assert.equal(t.round(t.game('South-1', 'South-16', 'South-1')), 1);
    assert.equal(t.round(t.game('South-1', 'South-8', 'South-1')), 2);
    const seed = t.T('South-8').seed;
    try {
      t.T('South-8').seed = 99;
      assert.equal(t.round(t.game('South-8', 'South-4', 'South-4')), null, 'the first team has no bracket seed');
      assert.equal(t.round(t.game('South-4', 'South-8', 'South-4')), null, 'the second team has none');
    } finally { t.T('South-8').seed = seed; }
  } finally { t.done(); }
});

test('only a finished tournament game of an earlier round in today\'s list is the missing earlier game', () => {
  const t = setup();
  try {
    t.app.S.bracket.South[0] = 'South-1';
    const sat = t.game('South-8', 'South-1', 'South-1', 'sat-1v8');   // second round, waits on South-8's first-round game
    const thu = () => t.game('South-9', 'South-8', 'South-8', 'thu-8v9');
    assert.equal(t.waits(sat), true);
    assert.equal(t.today(sat, [thu()]), true, 'the first-round game, finished today');
    let g = thu(); g.tournament = false;
    assert.equal(t.today(sat, [g]), false, 'not a tournament game');
    g = thu(); g.completed = false;
    assert.equal(t.today(sat, [g]), false, 'final by state but not completed');
    g = thu(); g.state = 'in';
    assert.equal(t.today(sat, [g]), false, 'still being played');
    const again = t.game('South-8', 'South-1', 'South-1', 'sat-1v8-listed-twice');
    assert.equal(t.today(sat, [again]), false, 'a game of the same round is not an earlier game');
  } finally { t.done(); }
});

test('a waiting game is never its own earlier game, also when its round cannot be told', () => {
  const t = setup();
  try {
    const seed = t.T('South-8').seed;
    try {
      t.T('South-8').seed = 99; // no bracket seed: the round is unknown and no slot is found for it
      const odd = t.game('South-8', 'South-1', 'South-1', 'odd');
      assert.equal(t.round(odd), null);
      assert.equal(t.waits(odd), true);
      assert.equal(t.today(odd, [odd]), false);
    } finally { t.T('South-8').seed = seed; }
  } finally { t.done(); }
});
