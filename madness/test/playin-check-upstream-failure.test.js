const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* When NCAA.com refuses the bracket request, the score relay still answers 200, with an empty bracket and the
 * refused status ({ championships: [], upstreamStatus: 404 }). The First Four check took that for "the bracket
 * answered and no game is final": it waited five minutes before asking again, and the "Check Play-in Results"
 * button said "not final yet" where it should say that NCAA.com could not be reached. */

const bracket2026 = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ncaa-bracket-2026.json'), 'utf8'));
const refused = () => ({ championships: [], upstreamStatus: 404 });
const playInTeam = () => ({
  id: 'West-16', name: 'UMBC / Howard', seed: 16, region: 'West',
  logo: '', abbr: '', ncaaId: '', color: '', record: '',
  playIn: true, playInResolved: false,
  playInTeams: [
    { name: 'UMBC', abbr: '', ncaaId: 'umbc', logo: '', color: '', record: '' },
    { name: 'Howard', abbr: '', ncaaId: 'howard', logo: '', color: '', record: '' }
  ]
});

const realNow = Date.now;
let clock = 7_000_000_000;
test.beforeEach(() => {
  clock += 10_000_000; // far from the last test's throttle
  Date.now = () => clock;
  vm.runInThisContext('_lastAutoResolve = 0; _autoResolveRoom = null; _playInRecheck = null; _autoResolveFetching = false; liveRefreshTimer = null;');
});
test.after(() => { Date.now = realNow; });

function pool(room) {
  const app = createApp();
  app.roomId = room;
  app.S.year = 2026;
  app.S.teams = app.S.teams.filter(t => t.id !== 'West-16').concat([playInTeam()]);
  app.setTimeout = () => 1;
  return app;
}
function serve(app, answer) {
  const calls = [];
  app.fetch = async (url) => { calls.push(url); return { ok: true, json: async () => answer.data }; };
  return calls;
}
const slot = app => app.S.teams.find(t => t.id === 'West-16');

test('a refused bracket request is reported as a failure, like a request that did not come back', async () => {
  const app = pool('POOLA');
  serve(app, { data: refused() });
  assert.equal(await app.autoResolvePlayIns(), false);
  assert.equal(slot(app).playInResolved, false);
});

test('a refused bracket request does not make the next check wait five minutes', async () => {
  const app = pool('POOLB');
  const answer = { data: refused() };
  const calls = serve(app, answer);
  await app.autoResolvePlayIns();
  assert.equal(calls.length, 1);
  answer.data = bracket2026(); // NCAA.com answers again, the game is final
  clock += 30_000;             // the Live tab is opened again half a minute later
  await app.autoResolvePlayIns();
  assert.equal(calls.length, 2, 'the bracket is asked for again at once');
  assert.equal(slot(app).playInResolved, true);
});

test('a bracket that did answer still arms the five minutes', async () => {
  const app = pool('POOLC');
  const data = bracket2026();
  for (const g of data.championships[0].games) {
    if (Math.floor(g.bracketId / 100) === 1) { g.gameState = 'I'; g.statusCodeDisplay = 'live'; g.teams.forEach(x => { x.isWinner = false; }); }
  }
  const calls = serve(app, { data });
  assert.notEqual(await app.autoResolvePlayIns(), false);
  clock += 30_000;
  await app.autoResolvePlayIns();
  assert.equal(calls.length, 1, 'no second request inside the five minutes');
  assert.equal(slot(app).playInResolved, false);
});
