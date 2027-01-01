const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* refreshLiveScores() without a scoreboard document (the function is off, or the day is outside its window): each
 * phone asks the relay itself on every 30 s tick for as long as the Live tab is open, also when the day on screen has
 * nothing being played and nothing about to start. Such a day now keeps its answer for five minutes
 * (liveDayIsQuiet). A game in progress, a tip-off within ten minutes, a game without a start time, a failed check
 * and a change of day are asked for exactly as before. */
const DAY = '20270320', OTHER = '20270321';
const TICK = 30_000;
const realNow = Date.now;
let clock = 0;
let asks, answer, finalsLooks;
let realFetch, realParse, realFinals;

const g = (id, state, startsInMs) => ({ id, name: 'A at B', state, completed: state === 'post', tournament: true,
  date: startsInMs === null ? '' : new Date(clock + (startsInMs || 0)).toISOString(),
  away: { name: 'A', ncaaId: 'a', winner: state === 'post' }, home: { name: 'B', ncaaId: 'b', winner: false } });

test.before(() => {
  const app = createApp();
  const ncaa = app.eval('ncaa');
  realFetch = ncaa.fetchScoreboard; realParse = ncaa.parseScoreboard; realFinals = app.eval('checkGameFinals');
});
test.beforeEach(() => {
  clock = 1_800_000_000_000; Date.now = () => clock;
  asks = []; answer = () => []; finalsLooks = 0;
});
test.after(() => {
  Date.now = realNow;
  const app = createApp();
  const ncaa = app.eval('ncaa');
  ncaa.fetchScoreboard = realFetch; ncaa.parseScoreboard = realParse;
  globalThis.__q194finals = realFinals; app.eval('checkGameFinals = globalThis.__q194finals'); delete globalThis.__q194finals;
});

function liveTab(day) {
  const app = createApp();
  // (module-level marks of 20-live.js outlive createApp(): back to their start values)
  app.eval("liveScores = []; liveLastRefresh = 0; liveLastError = false; _liveScoresDay = null; _scoreboardFresh = false; _scoreboardSeenAt = 0; _quietGames = null;");
  const ncaa = app.eval('ncaa');
  ncaa.fetchScoreboard = async (d) => { asks.push(d); const a = answer(); return a === null ? null : { games: a }; };
  ncaa.parseScoreboard = (data) => data.games;
  globalThis.__q194finals = () => { finalsLooks++; return Promise.resolve(); };
  app.eval('checkGameFinals = globalThis.__q194finals');
  app.eval('S.liveScoresDate = ' + JSON.stringify(day || DAY));
  return app;
}
async function ticks(app, n) { for (let i = 0; i < n; i++) { clock += TICK; await app.refreshLiveScores(); } }

test('a day whose every game is final is asked for once in five minutes, not on every tick', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post'), g('2', 'post')];
  await app.refreshLiveScores();
  assert.equal(asks.length, 1);
  await ticks(app, 9); // 4 min 30 s
  assert.equal(asks.length, 1, 'nothing can change that fast on a finished day');
  await ticks(app, 1); // 5 min
  assert.equal(asks.length, 2, 'asked again after five minutes');
  await ticks(app, 9);
  assert.equal(asks.length, 2);
});

test('a game in progress is asked for on every tick (unchanged)', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post'), g('2', 'in'), g('3', 'pre', 3 * 3600_000)];
  await app.refreshLiveScores();
  await ticks(app, 6);
  assert.equal(asks.length, 7);
});

test('before the first tip-off: quiet until ten minutes before it, then every tick', async () => {
  const app = liveTab();
  const tip = clock + 12 * 60_000;
  answer = () => [Object.assign(g('1', 'pre'), { date: new Date(tip).toISOString() })];
  await app.refreshLiveScores();
  await ticks(app, 3); // 10 min 30 s to go
  assert.equal(asks.length, 1, 'more than ten minutes to the tip-off');
  await ticks(app, 1); // 10 min to go
  assert.equal(asks.length, 2, 'ten minutes or less: asked on the tick');
  await ticks(app, 3);
  assert.equal(asks.length, 5, 'and on every tick from there');
});

test('a scheduled game whose start time has passed is asked for on every tick', async () => {
  const app = liveTab();
  answer = () => [g('1', 'pre', -20 * 60_000)];
  await app.refreshLiveScores();
  await ticks(app, 4);
  assert.equal(asks.length, 5);
});

test('a scheduled game without a start time is asked for on every tick', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post'), g('2', 'pre', null)];
  await app.refreshLiveScores();
  await ticks(app, 4);
  assert.equal(asks.length, 5);
});

test('a state the app does not know is asked for on every tick', async () => {
  const app = liveTab();
  answer = () => [g('1', 'delayed', 3 * 3600_000)];
  await app.refreshLiveScores();
  await ticks(app, 3);
  assert.equal(asks.length, 4);
});

test('a day without games keeps its answer for five minutes', async () => {
  const app = liveTab();
  answer = () => [];
  await app.refreshLiveScores();
  await ticks(app, 9);
  assert.equal(asks.length, 1);
  await ticks(app, 1);
  assert.equal(asks.length, 2);
});

test('a failed check is asked again on the next tick', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post')];
  await app.refreshLiveScores();
  clock += 5 * 60_000; answer = () => null;
  await app.refreshLiveScores();
  assert.equal(asks.length, 2);
  assert.equal(app.eval('liveLastError'), true);
  answer = () => [g('1', 'post')];
  await ticks(app, 1);
  assert.equal(asks.length, 3, 'a failure is never a quiet day');
  await ticks(app, 3);
  assert.equal(asks.length, 3, 'quiet again after the good answer');
});

test('another day picked is asked for at once, and so is the first day on the way back', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post')];
  await app.refreshLiveScores();
  app.eval('S.liveScoresDate = ' + JSON.stringify(OTHER));
  await ticks(app, 1);
  assert.deepEqual(asks, [DAY, OTHER]);
  app.eval('S.liveScoresDate = ' + JSON.stringify(DAY));
  await ticks(app, 1);
  assert.deepEqual(asks, [DAY, OTHER, DAY]);
});

test('a quiet tick still looks at the finals on screen', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post')];
  await app.refreshLiveScores();
  assert.equal(finalsLooks, 1);
  await ticks(app, 4);
  assert.equal(asks.length, 1);
  assert.equal(finalsLooks, 5, 'one look per tick, with or without a request');
});

test('opening the tab again (the listener is started anew) asks at once', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post')];
  await app.refreshLiveScores();
  await ticks(app, 2);
  assert.equal(asks.length, 1);
  app.unsubscribeScoreboard(); // what stopLiveRefresh and startLiveRefresh both do
  await app.refreshLiveScores();
  assert.equal(asks.length, 2);
  await ticks(app, 2);
  assert.equal(asks.length, 2, 'and quiet again after that answer');
});

test('a score document that cannot be used asks the relay at once', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post')];
  await app.refreshLiveScores();
  assert.equal(app.applyCachedScoreboard({ events: 'not a list' }, false), false);
  await ticks(app, 1);
  assert.equal(asks.length, 2);
});

const ts = (ms) => ({ toMillis: () => ms });

test('games that came from a score document are not the relay answer: asked as before once the document is old', async () => {
  const app = liveTab();
  answer = () => [g('1', 'pre', 3 * 3600_000)];
  await app.refreshLiveScores();
  app.eval('_scoreboardDate = ' + JSON.stringify(DAY));
  assert.equal(app.applyCachedScoreboard({ events: [g('1', 'pre', 3 * 3600_000)], fetchedAt: ts(clock) }, false), true);
  clock += 3 * 60_000 + 1000; // the document's three minutes are over; its games are less than five minutes old
  await app.refreshLiveScores();
  assert.equal(asks.length, 2, 'no document any more: the relay is asked at once');
  app.eval('_scoreboardDate = null');
});

test('an empty score document over games on screen (the "unavailable" state) is not a quiet day', async () => {
  const app = liveTab();
  answer = () => [g('1', 'pre', 3 * 3600_000)];
  await app.refreshLiveScores();
  app.eval('_scoreboardDate = ' + JSON.stringify(DAY));
  assert.equal(app.applyCachedScoreboard({ events: [], fetchedAt: ts(clock) }, false), true);
  assert.equal(app.eval('liveLastError'), true);
  clock += 3 * 60_000 + 1000;
  await app.refreshLiveScores();
  assert.equal(asks.length, 2, 'the check is still failing: asked');
  app.eval('_scoreboardDate = null');
});

test('a phone clock set back does not freeze the day', async () => {
  const app = liveTab();
  answer = () => [g('1', 'post')];
  await app.refreshLiveScores();
  clock -= 3600_000;
  await app.refreshLiveScores();
  assert.equal(asks.length, 2, 'the last answer lies in the future of this clock: asked');
});
