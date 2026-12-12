const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* 64 teams rarely divide evenly among the players: with six players four get 11 teams and two get 10. The roster
 * strip on the Draft tab and the dots in Standings were drawn for the LARGEST roster on every row: a player with 10
 * teams saw "10/11" and an empty slot to the end of the draft, and in Standings a dark dot (the mark of an
 * eliminated team) before a single game was played. */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => app.__me;
  app.inviteCardHTML = () => '';
  app.adminUnlocked = false;
  return app;
}

// A pool of `nPlayers` and 64 teams, drafted to `picks` picks in the app's own snake order, best seed first.
function pool(app, nPlayers, picks) {
  const regions = ['South', 'East', 'Midwest', 'West'];
  app.S.teams = [];
  for (const region of regions) for (let seed = 1; seed <= 16; seed++) app.S.teams.push({ id: 't_' + region + '_' + seed, name: region + ' ' + seed, seed, region });
  app.S.players = Array.from({ length: nPlayers }, (_, i) => ({ id: 'p' + (i + 1), name: 'Player ' + (i + 1), teamIds: [] }));
  const order = app.snakeOrder(app.S.players.map(p => p.id), app.S.teams.length);
  const byseed = app.S.teams.slice().sort((a, b) => a.seed - b.seed);
  for (let k = 0; k < picks; k++) app.S.players.find(p => p.id === order[k]).teamIds.push(byseed[k].id);
  app.S.ds = { order, cp: picks, started: true, complete: picks >= order.length, timerDuration: 0 };
  app.S.games = [];
  app.S.fr = 'All'; app.S.fs = 'All';
  return order;
}
const count = (html, re) => (html.match(re) || []).length;
// The Standings row of one player: from their name to the end of the table row.
function standingsRow(html, name) {
  const from = html.indexOf('<b>' + name + '</b>');
  assert.ok(from >= 0, 'row of ' + name);
  return html.slice(from, html.indexOf('</tr>', from));
}

test('six players, 64 teams: the draft order gives four players 11 turns and two players 10', () => {
  const app = pagesApp();
  pool(app, 6, 0);
  assert.deepEqual(app.S.players.map(p => app.rosterTurns(p.id)), [11, 11, 11, 11, 10, 10]);
  assert.equal(app.rosterTurns('nobody'), 0);
});

test('Draft tab: a player with 10 turns sees 10 slots and "10/10" when their roster is full, not "10/11"', () => {
  const app = pagesApp();
  pool(app, 6, 63); // one pick left: it belongs to player 4
  assert.equal(app.S.ds.order[63], 'p4');
  app.__me = 'p6';
  const c = { innerHTML: '' };
  app.renderDraft(c);
  const strip = c.innerHTML.slice(c.innerHTML.indexOf('<div class="slots">'), c.innerHTML.indexOf('<div class="kicker">'));
  assert.equal(count(strip, /<i class="f?"><\/i>/g), 10, 'ten slots');
  assert.equal(count(strip, /<i class="f"><\/i>/g), 10, 'all ten filled');
  assert.match(strip, /<div class="slots-lbl">10\/10 /);

  app.__me = 'p4'; // the player still to pick has 11 turns
  app.renderDraft(c);
  const strip4 = c.innerHTML.slice(c.innerHTML.indexOf('<div class="slots">'), c.innerHTML.indexOf('<div class="kicker">'));
  assert.equal(count(strip4, /<i class="f?"><\/i>/g), 11);
  assert.match(strip4, /<div class="slots-lbl">10\/11 /);
});

test('Standings: every team alive means every dot lit, for the players with 10 teams too', () => {
  const app = pagesApp();
  pool(app, 6, 64);
  app.__me = 'p1';
  const c = { innerHTML: '' };
  app.renderLeaderboard(c);
  const top = c.innerHTML.slice(0, c.innerHTML.indexOf('By round'));
  for (const [name, n] of [['Player 1', 11], ['Player 4', 11], ['Player 5', 10], ['Player 6', 10]]) {
    const row = standingsRow(top, name);
    assert.equal(count(row, /<i class="a?"><\/i>/g), n, name + ': one dot per team');
    assert.equal(count(row, /<i class=""><\/i>/g), 0, name + ': no dark dot before a game is played');
  }
});

test('Standings: a dark dot still means an eliminated team', () => {
  const app = pagesApp();
  pool(app, 6, 64);
  const p6 = app.S.players[5], lost = p6.teamIds[0], other = app.S.players[0].teamIds[0];
  app.S.games = [{ id: 'g1', round: 1, t1: lost, t2: other, wid: other }];
  const c = { innerHTML: '' };
  app.renderLeaderboard(c);
  const top = c.innerHTML.slice(0, c.innerHTML.indexOf('By round'));
  const row = standingsRow(top, 'Player 6');
  assert.equal(count(row, /<i class="a"><\/i>/g), 9);
  assert.equal(count(row, /<i class=""><\/i>/g), 1);
  assert.equal(count(standingsRow(top, 'Player 1'), /<i class=""><\/i>/g), 0);
});

test('a roster of more than 16 teams is drawn as 16 dots showing the share alive', () => {
  const app = pagesApp();
  const lit = (alive, n) => count(app.aliveDotsHTML(alive, n), /<i class="a"><\/i>/g);
  const all = (alive, n) => count(app.aliveDotsHTML(alive, n), /<i class="a?"><\/i>/g);
  assert.equal(all(32, 32), 16);
  assert.equal(lit(32, 32), 16);
  assert.equal(lit(16, 32), 8, 'half the roster out: half the dots dark (before: all 16 still lit)');
  assert.equal(lit(1, 32), 1, 'one team alive is never drawn as none');
  assert.equal(lit(0, 32), 0);
  assert.equal(all(0, 0), 0, 'nobody has drafted yet: no dots');
  assert.equal(lit(7, 8), 7);
  assert.equal(all(7, 8), 8);
});
