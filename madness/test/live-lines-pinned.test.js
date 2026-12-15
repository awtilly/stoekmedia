const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/* Lines of js/20-live.js that no test looked at. Found by changing the file one operator at a time: each rule
 * below could be turned around and the whole suite stayed green. No app code changes with this file. */

const ts = (ms) => ({ toMillis: () => ms });
const tick = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
const liveGame = (id) => ({ id, name: 'A at B', state: 'in', completed: false, tournament: true,
  away: { name: 'A', ncaaId: 'a', winner: false }, home: { name: 'B', ncaaId: 'b', winner: false } });
const reset = () => vm.runInThisContext(
  'liveScores = []; _liveScoresDay = null; liveLastError = false; _scoreboardFresh = false; _scoreboardSeenAt = 0; _scoreboardDate = null; _scoreboardUnsub = null; _pendingAdvance.clear(); _unsyncedAdvances.clear();');

/* A listener on scoreboard/{day} whose snapshots the test sends by hand; the relay answers every direct poll with an empty day. */
function listening(day) {
  reset();
  const app = createApp({ phase: 'draft' });
  const t = { app, fetches: 0, send: null };
  app.fetch = async () => { t.fetches++; return { ok: true, json: async () => ({ games: [] }) }; };
  app.db = { collection: () => ({ doc: () => ({ onSnapshot: (ok) => { t.send = ok; return () => {}; } }) }) };
  app.S.liveScoresDate = day;
  app.subscribeScoreboard(day);
  return t;
}

/* ── scoreboardDay ── */

function withParts(parts, fn) {
  const RealDTF = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function () { return { formatToParts: () => Object.entries(parts).map(([type, value]) => ({ type, value })) }; };
  try { fn(); } finally { Intl.DateTimeFormat = RealDTF; }
}

test('scoreboardDay: a browser that prints the month without two digits gets the device-clock day, not a seven-character key', () => {
  const app = createApp();
  withParts({ year: '2027', month: '3', day: '05', hour: '12' }, () => {
    assert.equal(app.scoreboardDay(new Date(2027, 2, 5, 12, 0, 0)), '20270305');
  });
});

test('scoreboardDay: a browser that prints the year in another calendar gets the device-clock day', () => {
  const app = createApp();
  withParts({ year: '9', month: '03', day: '05', hour: '12' }, () => {
    assert.equal(app.scoreboardDay(new Date(2027, 2, 5, 12, 0, 0)), '20270305');
  });
});

test('scoreboardDay: a browser that prints midnight as hour "24" still counts the half hour after midnight to the evening before', () => {
  const app = createApp();
  const RealDTF = Intl.DateTimeFormat;
  const two = (n) => String(n).padStart(2, '0');
  Intl.DateTimeFormat = function () { return { formatToParts: (t) => [
    { type: 'year', value: String(t.getFullYear()) }, { type: 'month', value: two(t.getMonth() + 1) },
    { type: 'day', value: two(t.getDate()) }, { type: 'hour', value: t.getHours() === 0 ? '24' : two(t.getHours()) }] }; };
  try {
    assert.equal(app.scoreboardDay(new Date(2027, 2, 5, 0, 30, 0)), '20270304');
    assert.equal(app.scoreboardDay(new Date(2027, 2, 5, 12, 0, 0)), '20270305');
  } finally { Intl.DateTimeFormat = RealDTF; }
});

/* ── the cached scoreboard document ── */

test('scoreboardDocValid: a document whose fetch time is zero is not a usable document', () => {
  const app = createApp();
  assert.equal(app.scoreboardDocValid({ events: [], fetchedAt: ts(0) }), false);
  assert.equal(app.scoreboardDocValid({ events: [], fetchedAt: ts(1_800_000_000_000) }), true);
});

test('an empty document for a day that has nothing on screen is an ordinary empty day: no "scores unavailable" notice', async () => {
  const t = listening('20270319');
  t.send({ exists: true, metadata: { fromCache: false }, data: () => ({ events: [], fetchedAt: ts(Date.now()) }) });
  t.send({ exists: true, metadata: { fromCache: false }, data: () => ({ events: [], fetchedAt: ts(Date.now()) }) });
  await tick();
  assert.equal(t.app.eval('liveLastError'), false);
  assert.equal(t.app.eval('_scoreboardFresh'), true);
  t.app.unsubscribeScoreboard();
});

test('a scoreboard document redraws the Scores tab only while the Scores tab is the one on screen', async () => {
  const t = listening('20270319');
  const realGet = document.getElementById;
  let drawn = 0;
  document.getElementById = (id) => (id === 'c' ? {} : null);
  globalThis.renderLive = () => { drawn++; };
  try {
    const good = () => ({ exists: true, metadata: { fromCache: false }, data: () => ({ events: [liveGame('p1')], fetchedAt: ts(Date.now()) }) });
    const empty = () => ({ exists: true, metadata: { fromCache: false }, data: () => ({ events: [], fetchedAt: ts(Date.now()) }) });
    t.send(good());
    assert.equal(drawn, 0, 'Draft tab on screen: a good document draws nothing');
    t.send(empty());
    assert.equal(t.app.eval('liveLastError'), true, 'the empty document was taken as "upstream is failing"');
    assert.equal(t.app.eval('liveScores.length'), 1, 'and the games were kept');
    assert.equal(drawn, 0, 'Draft tab on screen: the kept-games case draws nothing either');
    t.app.S.phase = 'live';
    t.send(good());
    assert.equal(drawn, 1, 'Scores tab on screen: a good document redraws it');
    t.send(empty());
    assert.equal(drawn, 2, 'Scores tab on screen: the kept-games case redraws it (the notice appears)');
    await tick();
  } finally {
    document.getElementById = realGet;
    delete globalThis.renderLive;
    t.app.unsubscribeScoreboard();
  }
});

test('a snapshot that says nothing about where it came from counts as delivered by the server', async () => {
  const t = listening('20270319');
  assert.doesNotThrow(() => t.send({ exists: true, data: () => ({ events: [liveGame('m1')], fetchedAt: ts(Date.now() - 10 * 60_000) }) }));
  await tick();
  assert.equal(t.app.eval('liveScores[0].id'), 'm1');
  assert.equal(t.fetches, 0);
  t.app.unsubscribeScoreboard();
});

test('a server-delivered snapshot is used whatever its fetch time says (only a replayed one is judged by its age)', async () => {
  const t = listening('20270319');
  t.send({ exists: true, metadata: { fromCache: false }, data: () => ({ events: [liveGame('m2')], fetchedAt: ts(Date.now() - 10 * 60_000) }) });
  await tick();
  assert.equal(t.app.eval('liveScores[0].id'), 'm2');
  assert.equal(t.fetches, 0, 'no direct poll');
  t.app.unsubscribeScoreboard();
});

test('the day\'s document disappearing right after a good one sends the phone back to direct polling at once', async () => {
  const t = listening('20270319');
  t.send({ exists: true, metadata: { fromCache: false }, data: () => ({ events: [liveGame('m3')], fetchedAt: ts(Date.now()) }) });
  await tick();
  assert.equal(t.fetches, 0);
  t.send({ exists: false });
  await tick();
  assert.equal(t.fetches, 1);
  assert.equal(t.app.eval('_scoreboardFresh'), false);
  t.app.unsubscribeScoreboard();
});

/* ── checkGameFinals ── */

function finalsApp() {
  reset();
  const app = createApp({ phase: 'live' });
  const writes = [];
  app.roomId = 'room1';
  app.db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false }), collection: () => ({ doc: (id) => ({
    get: async () => ({ exists: false }), set: async () => { writes.push(id); } }) }) }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  const feed = async (games) => { globalThis.__games = games; vm.runInThisContext('liveScores = globalThis.__games'); await app.checkGameFinals(); };
  return { app, writes, feed };
}

test('checkGameFinals: a pool that holds a single team still gets that team\'s final recorded', async () => {
  const { app, writes, feed } = finalsApp();
  const mine = app.S.teams.find(t => t.id === 'West-7');
  const other = { id: 'x-solo', name: 'Solo Opponent', seed: 10, ncaaId: 'n-solo-opponent', abbr: 'SOL' };
  app.S.teams = [mine];
  const g = finalGame(mine, other, mine);
  await feed([g]);
  assert.deepEqual(writes, [g.id]);
});

test('checkGameFinals: a pool whose team list is missing altogether is left alone, without an error', async () => {
  const { app, writes, feed } = finalsApp();
  const a = app.S.teams.find(t => t.id === 'West-8'), b = app.S.teams.find(t => t.id === 'West-9');
  app.S.teams = null;
  await assert.doesNotReject(feed([finalGame(a, b, a)]));
  assert.deepEqual(writes, []);
});
