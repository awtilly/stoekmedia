const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Found by changing js/10-ncaa.js (the score and bracket feed reader) one operator or one number at a time and
 * running the whole suite: each change named below left every test green. These tests pin the lines where such a
 * change alters what a pool sees. No app code changes with this file. */

/** One scoreboard game as the feed sends it; `flags: false` leaves the winner flags out. */
function sbGame(o) {
  const side = (t) => {
    const s = { score: t.score == null ? '' : String(t.score), seed: t.seed == null ? '' : String(t.seed),
      names: { char6: '', short: t.short == null ? t.name : t.short, full: t.full || '', seo: String(t.name).toLowerCase() } };
    if (o.flags !== false) s.winner = !!t.winner;
    return s;
  };
  return { game: Object.assign({ gameID: o.id || '1', gameState: o.state || 'final', currentPeriod: 'FINAL', contestClock: '0:00',
    startTimeEpoch: '1773850200', startTime: '7:10 PM ET', bracketId: 201, away: side(o.away), home: side(o.home) }, o.extra || {}) };
}
const one = (app, o) => app.ncaa.parseScoreboard({ games: [sbGame(o)] })[0];

/** A bracket feed with four regions, one first-round game per region and the regional finals wired as given. */
function bracketFeed(semiOf, firstRoundTeams, extraGames) {
  const regions = [{ sectionId: 2, title: ' EAST ' }, { sectionId: 3, title: 'West' }, { sectionId: 4, title: 'South' }, { sectionId: 5, title: 'Midwest' }];
  const games = [];
  regions.forEach((r, i) => {
    games.push({ bracketId: 201 + i, bracketPositionId: 201 + i, sectionId: r.sectionId, teams: firstRoundTeams || [] });
    games.push({ bracketId: 501 + i, bracketPositionId: 501 + i, sectionId: r.sectionId, victorBracketPositionId: semiOf[r.title.trim().toLowerCase()], teams: [] });
  });
  return { championships: [{ regions, games: games.concat(extraGames || []) }] };
}
const SEMIS = [{ bracketId: 601, bracketPositionId: 601, sectionId: 6, teams: [] }, { bracketId: 602, bracketPositionId: 602, sectionId: 6, teams: [] }];

test('fetchScoreboard: with no date given it asks for today as YYYY/MM/DD', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2027, 2, 5, 12, 0, 0).getTime() });
  try {
    const app = createApp();
    const urls = [];
    app.fetch = async (u) => { urls.push(String(u)); return { ok: true, json: async () => ({ games: [] }) }; };
    await app.ncaa.fetchScoreboard();
    assert.equal(urls.length, 1);
    assert.match(urls[0], /\/scoreboard\/basketball-men\/d1\/2027\/03\/05$/);
  } finally {
    mock.timers.reset();
  }
});

test('isFinal: either the game state F or the status text "final" marks a bracket game as finished', () => {
  const app = createApp();
  assert.equal(app.ncaa.isFinal({ gameState: 'F' }), true);
  assert.equal(app.ncaa.isFinal({ gameState: 'P', statusCodeDisplay: 'Final' }), true);
  assert.equal(app.ncaa.isFinal({ gameState: 'P', statusCodeDisplay: 'pre' }), false);
  assert.equal(app.ncaa.isFinal({}), false);
});

test('teamEntry: the short name, else the full name', () => {
  const app = createApp();
  assert.equal(app.ncaa.teamEntry({ nameShort: 'Duke', nameFull: 'Duke University' }).name, 'Duke');
  assert.equal(app.ncaa.teamEntry({ nameShort: '', nameFull: 'Duke University' }).name, 'Duke University');
});

test('finalFourPairs: the pairing comes out in the same order whichever semifinal the feed wires first', () => {
  const app = createApp();
  const want = [['South', 'West'], ['East', 'Midwest']];
  assert.deepEqual(app.ncaa.finalFourPairs(bracketFeed({ south: 601, west: 601, east: 602, midwest: 602 }, [], SEMIS)), want);
  assert.deepEqual(app.ncaa.finalFourPairs(bracketFeed({ south: 602, west: 602, east: 601, midwest: 601 }, [], SEMIS)), want);
});

test('finalFourPairs: three regional finals wired into one semifinal is not a pairing', () => {
  const app = createApp();
  assert.equal(app.ncaa.finalFourPairs(bracketFeed({ south: 601, west: 601, east: 601, midwest: 602 }, [], SEMIS)), null);
});

test('tournamentTeams: seeds outside 1 to 16 and slots without any name are not imported; one name is enough', () => {
  const app = createApp();
  const teams = app.ncaa.tournamentTeams(bracketFeed({}, [
    { seed: '0', nameShort: 'Zero', seoname: 'zero' },
    { seed: '17', nameShort: 'Seventeen', seoname: 'seventeen' },
    { seed: '3', nameShort: '', nameFull: '', seoname: '' },
    { seed: '10', nameShort: 'Short Only', seoname: 'short-only' },
    { seed: '7', nameShort: '', nameFull: 'Full Only University', seoname: 'full-only' }
  ]));
  assert.equal(teams.length, 8, 'two named teams in each of the four regions');
  assert.deepEqual(teams.filter(t => t.region === 'South').map(t => t.seed + ' ' + t.name), ['7 Full Only University', '10 Short Only']);
});

test('firstFourWinners: a finished First Four game without a winner flag is skipped, not an error', () => {
  const app = createApp();
  const feed = bracketFeed({}, [], [{ bracketId: 101, bracketPositionId: 101, sectionId: 1, gameState: 'F',
    teams: [{ seoname: 'howard', nameShort: 'Howard' }, { seoname: 'umbc', nameShort: 'UMBC' }] }]);
  assert.deepEqual(app.ncaa.firstFourWinners(feed), []);
});

test('parseScoreboard: seeds are decimal numbers, a seed of 0 is no seed, the full name stands in for a missing short one', () => {
  const app = createApp();
  const g = one(app, { away: { name: 'a', short: '', full: 'Away State University', seed: 10, score: 70, winner: false }, home: { name: 'Home', seed: 0, score: 80, winner: true } });
  assert.equal(g.away.seed, 10);
  assert.equal(g.away.name, 'Away State University');
  assert.equal(g.home.seed, undefined);
});

test('parseScoreboard: with no winner flags the higher score wins, whichever side it is; level scores decide nothing', () => {
  const app = createApp();
  let g = one(app, { flags: false, away: { name: 'Away', score: 81 }, home: { name: 'Home', score: 70 } });
  assert.deepEqual([g.completed, g.away.winner, g.home.winner], [true, true, false]);
  g = one(app, { flags: false, away: { name: 'Away', score: 60 }, home: { name: 'Home', score: 70 } });
  assert.deepEqual([g.completed, g.away.winner, g.home.winner], [true, false, true]);
  g = one(app, { flags: false, away: { name: 'Away', score: 70 }, home: { name: 'Home', score: 70 } });
  assert.deepEqual([g.completed, g.away.winner, g.home.winner], [false, undefined, undefined]);
});

test('parseScoreboard: a final that names its winner is decided even when the feed sends no score', () => {
  const app = createApp();
  const g = one(app, { away: { name: 'Away', winner: true }, home: { name: 'Home', winner: false } });
  assert.deepEqual([g.completed, g.away.winner, g.home.winner], [true, true, false]);
});

test('parseScoreboard: every spelling of a called-off game is listed as over, every spelling of a running game as live', () => {
  const app = createApp();
  const state = s => one(app, { state: s, away: { name: 'Away', score: 10 }, home: { name: 'Home', score: 8 } });
  for (const s of ['postponed', 'cancelled', 'canceled']) {
    const g = state(s);
    assert.deepEqual([g.state, g.completed, g.away.winner], ['post', false, undefined], s);
  }
  for (const s of ['live', 'in', 'in-progress', 'inprogress']) assert.equal(state(s).state, 'in', s);
  assert.equal(state('pre').state, 'pre');
});

test('parseScoreboard: a final shows the feed\'s own closing text, a game not started shows its start time', () => {
  const app = createApp();
  let g = one(app, { away: { name: 'Away', score: 81, winner: true }, home: { name: 'Home', score: 80 }, extra: { finalMessage: 'FINAL (OT)' } });
  assert.deepEqual([g.detail, g.shortDetail], ['FINAL (OT)', 'FINAL (OT)']);
  g = one(app, { away: { name: 'Away', score: 81, winner: true }, home: { name: 'Home', score: 80 } });
  assert.deepEqual([g.detail, g.shortDetail], ['FINAL', 'FINAL']);
  g = one(app, { state: 'pre', away: { name: 'Away' }, home: { name: 'Home' } });
  assert.deepEqual([g.detail, g.shortDetail], ['7:10 PM ET', '7:10 PM ET']);
});
