const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * A day whose games are all final is not asked for again every 30 seconds (the listener stays on the day's
 * document). That holds for a day with ONE game too: the title game is the only game of its day.
 */
function setup(games) {
  const app = createApp({ phase: 'live' });
  const t = { app, asked: [] };
  t.realFetch = app.ncaa.fetchScoreboard;
  app.ncaa.fetchScoreboard = async (d) => { t.asked.push(d); return null; };
  t.before = vm.runInThisContext('({ f: _scoreboardFresh, at: _scoreboardSeenAt, ls: liveScores, un: _scoreboardUnsub, err: liveLastError })');
  globalThis.__q165games = games;
  // the day's document is in, but older than the age up to which it is trusted without a look at the games
  vm.runInThisContext('_scoreboardFresh = true; _scoreboardSeenAt = Date.now() - SCOREBOARD_MAX_AGE_MS - 60000; liveScores = globalThis.__q165games; _scoreboardUnsub = null;');
  t.done = () => {
    app.ncaa.fetchScoreboard = t.realFetch;
    globalThis.__q165before = t.before;
    vm.runInThisContext('_scoreboardFresh = __q165before.f; _scoreboardSeenAt = __q165before.at; liveScores = __q165before.ls; _scoreboardUnsub = __q165before.un; liveLastError = __q165before.err;');
    delete globalThis.__q165games; delete globalThis.__q165before;
  };
  return t;
}
const T = (app, id) => app.S.teams.find(x => x.id === id);

test('the one game of the day is final: the relay is not asked', async () => {
  const t = setup([]);
  try {
    const title = finalGame(T(t.app, 'South-1'), T(t.app, 'East-1'), T(t.app, 'East-1'));
    globalThis.__q165games = [title];
    vm.runInThisContext('liveScores = globalThis.__q165games');
    await t.app.refreshLiveScores();
    assert.deepEqual(t.asked, []);
    assert.equal(t.app.eval('_scoreboardFresh'), true, 'the document is still the source');
  } finally { t.done(); }
});

test('the one game of the day is still being played: the relay is asked', async () => {
  const t = setup([]);
  try {
    const title = Object.assign(finalGame(T(t.app, 'South-1'), T(t.app, 'East-1'), T(t.app, 'East-1')), { state: 'in', completed: false });
    globalThis.__q165games = [title];
    vm.runInThisContext('liveScores = globalThis.__q165games');
    await t.app.refreshLiveScores();
    assert.equal(t.asked.length, 1);
  } finally { t.done(); }
});

test('a day without a game on the list: the relay is asked', async () => {
  const t = setup([]);
  try {
    await t.app.refreshLiveScores();
    assert.equal(t.asked.length, 1);
  } finally { t.done(); }
});
