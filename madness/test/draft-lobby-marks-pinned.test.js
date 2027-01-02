const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft tab before the draft starts ("Draft Lobby"): the small things the page works out, which no test read from
 * the drawn page. How many players and teams it says there are, the numbered player rows with your own row set
 * off, what only the unlocked commissioner gets (the name box, the arrows and the remove button, "Join as
 * Player" or "You're registered", "Start Draft"), the snake preview from two players on, and when "Start Draft"
 * is greyed: fewer than two players, or fewer teams than players. */
let pagesLoaded = false;
function lobbyApp(me, players, teams, admin) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => me;
  app.inviteCardHTML = () => '';
  app.S.players = ['Ann', 'Bo', 'Cy', 'Di'].slice(0, players).map((name, i) => ({ id: 'p' + (i + 1), name, teamIds: [] }));
  app.S.teams = Array.from({ length: teams }, (_, i) => ({ id: 't' + i, name: 'Team ' + i, seed: (i % 16) + 1, region: 'South' }));
  app.S.ds = { order: [], cp: 0, started: false, complete: false, timerDuration: 0 };
  app.S.games = [];
  // adminUnlocked is a top-level let of the app: it is set where the app reads it, and taken off after the draw.
  const c = { innerHTML: '' };
  vm.runInThisContext('adminUnlocked = ' + (admin ? 'true' : 'false'));
  try { app.renderDraft(c); } finally { vm.runInThisContext('adminUnlocked = false'); }
  return c.innerHTML;
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const desc = html => text(html.match(/<p class="section-desc">(.*?)<\/p>/)[1]);
const rows = html => [...html.matchAll(/<div class="player-row"><span class="player-num">#(\d+)<\/span><span style="([^"]*)">([^<]*)<\/span>(.*?)<\/div>/g)]
  .map(m => ({ n: Number(m[1]), style: m[2], name: m[3], buttons: (m[4].match(/<button/g) || []).length, rest: m[4] }));
const startButton = html => html.match(/<button class="btn btn-primary" onclick="[^"]*" (disabled)? ?style="[^"]*">(Start Draft[^<]*)<\/button>/);

test('the line under the title counts the players and the teams', () => {
  assert.equal(desc(lobbyApp(null, 0, 0, false)), '0 players joined');
  assert.equal(desc(lobbyApp(null, 1, 0, false)), '1 player joined');
  assert.equal(desc(lobbyApp(null, 2, 0, false)), '2 players joined');
  assert.equal(desc(lobbyApp(null, 1, 1, false)), '1 player joined, 1 teams loaded');
  assert.equal(desc(lobbyApp(null, 3, 64, false)), '3 players joined, 64 teams loaded');
});

test('the Players card: the count, a note when nobody has joined, a numbered row for each player', () => {
  let html = lobbyApp(null, 0, 0, false);
  assert.match(html, /<span class="label">Players \(0\)<\/span>/);
  assert.match(html, /No players yet\. Share the invite link to get people in\./);
  assert.deepEqual(rows(html), []);
  html = lobbyApp(null, 1, 0, false);
  assert.doesNotMatch(html, /No players yet/, 'one player is not nobody');
  assert.deepEqual(rows(html).map(r => [r.n, r.name]), [[1, 'Ann']]);
  html = lobbyApp(null, 3, 0, false);
  assert.match(html, /<span class="label">Players \(3\)<\/span>/);
  assert.doesNotMatch(html, /No players yet/);
  assert.deepEqual(rows(html).map(r => [r.n, r.name]), [[1, 'Ann'], [2, 'Bo'], [3, 'Cy']]);
});

test('my own row is the heavy, gold one; nobody else\'s is', () => {
  const r = rows(lobbyApp('p2', 3, 0, false));
  assert.deepEqual(r.map(x => x.style), ['flex:1;font-weight:600', 'flex:1;font-weight:800;color:var(--gold)', 'flex:1;font-weight:600']);
  assert.deepEqual(rows(lobbyApp(null, 3, 0, false)).map(x => x.style), ['flex:1;font-weight:600', 'flex:1;font-weight:600', 'flex:1;font-weight:600'], 'somebody who only watches');
});

test('a locked phone gets no name box, no arrows, no remove button and no Start Draft', () => {
  const html = lobbyApp('p1', 3, 64, false);
  assert.doesNotMatch(html, /id="pn"/);
  assert.doesNotMatch(html, /addPlayer\(\)/);
  assert.deepEqual(rows(html).map(r => r.buttons), [0, 0, 0]);
  assert.doesNotMatch(html, /movePlayer\(/);
  assert.doesNotMatch(html, /Start Draft/);
  assert.doesNotMatch(html, /Join as Player/);
  assert.doesNotMatch(html, /You're registered as a player/);
  // The same for a locked phone with no name claimed, or with a name that is no longer in the pool.
  for (const me of [null, 'gone']) {
    const other = lobbyApp(me, 3, 64, false);
    assert.doesNotMatch(other, /Join as Player/, 'as ' + me);
    assert.doesNotMatch(other, /You're registered as a player/);
    assert.doesNotMatch(other, /Start Draft/);
  }
});

test('the unlocked commissioner gets the name box and, on every row, up, down and remove for that row', () => {
  const html = lobbyApp('p1', 3, 64, true);
  assert.match(html, /<input id="pn" placeholder="Player name\.\.\."/);
  assert.match(html, /<button class="btn btn-primary" onclick="addPlayer\(\)">Add<\/button>/);
  const r = rows(html);
  assert.deepEqual(r.map(x => x.buttons), [3, 3, 3]);
  r.forEach((row, i) => {
    assert.ok(row.rest.includes('onclick="movePlayer(' + i + ',-1)">\u25B2</button>'), 'row ' + (i + 1) + ': up moves this row');
    assert.ok(row.rest.includes('onclick="movePlayer(' + i + ',1)">\u25BC</button>'), 'row ' + (i + 1) + ': down moves this row');
    assert.match(row.rest, new RegExp('<button class="icon-btn icon-btn-danger" onclick="removePlayer\\w*\\(\'p' + (i + 1) + '\'\\)">\u2715</button>'), 'row ' + (i + 1) + ': remove names this player');
  });
});

test('the snake preview: from two players on, down the list and back up', () => {
  assert.doesNotMatch(lobbyApp(null, 0, 0, false), /Snake:/);
  assert.doesNotMatch(lobbyApp(null, 1, 0, false), /Snake:/);
  const line = html => text(html.match(/<p[^>]*>(Snake: .*?)<\/p>/)[1]);
  assert.equal(line(lobbyApp(null, 2, 0, false)), 'Snake: Ann \u2192 Bo \u2192 Bo \u2192 Ann \u2192 ...');
  assert.equal(line(lobbyApp(null, 4, 0, false)), 'Snake: Ann \u2192 Bo \u2192 Cy \u2192 Di \u2192 Di \u2192 Cy \u2192 Bo \u2192 Ann \u2192 ...');
});

test('the commissioner who is not a player is offered "Join as Player"; one who is, is told so', () => {
  for (const me of [null, 'gone']) { // no name claimed on this phone, or a name that is no longer in the pool
    const html = lobbyApp(me, 2, 2, true);
    assert.match(html, /<button class="btn btn-secondary" onclick="adminJoinAsPlayer\(\)"[^>]*>Join as Player \(Commissioner\)<\/button>/, 'as ' + me);
    assert.doesNotMatch(html, /You're registered as a player/);
  }
  const html = lobbyApp('p2', 2, 2, true);
  assert.match(html, /You're registered as a player in this draft\./);
  assert.doesNotMatch(html, /Join as Player/);
});

test('"Start Draft" works with two players and a team for each', () => {
  for (const [players, teams] of [[2, 2], [2, 64], [4, 4], [3, 64]]) {
    const m = startButton(lobbyApp('p1', players, teams, true));
    assert.ok(m, 'the button is drawn');
    assert.equal(m[1], undefined, players + ' players, ' + teams + ' teams: not greyed');
    assert.equal(m[2], 'Start Draft');
  }
});

test('"Start Draft" is greyed, and says why, with fewer than two players or fewer teams than players', () => {
  for (const [players, teams] of [[0, 0], [0, 64], [1, 64], [1, 1], [2, 0], [2, 1], [4, 3]]) {
    const m = startButton(lobbyApp(null, players, teams, true));
    assert.ok(m, 'the button is drawn');
    assert.equal(m[1], 'disabled', players + ' players, ' + teams + ' teams');
    assert.equal(m[2], 'Start Draft (need 2+ players & teams)');
  }
});
