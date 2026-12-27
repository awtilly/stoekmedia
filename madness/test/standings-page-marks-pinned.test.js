const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Standings: what the page shows for a pool with a few games played, read from the drawn page. The order and the
 * places (a tie shares a place, the next player is counted after both), a medal for the first three places but
 * not for a player with no points, your own row set off, the points, the teams still alive, the "By round" table
 * with a dash for a round without points, and the scoring line under the page. */
let pagesLoaded = false;
function standingsApp(me) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => me;
  // Four players with two teams each (all 8 seeds, so no game is an upset).
  app.S.teams = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2', 'd1', 'd2'].map(id => ({ id, name: 'Team ' + id, seed: 8, region: 'South' }));
  app.S.players = [
    { id: 'p1', name: 'Ann', teamIds: ['a1', 'a2'] },
    { id: 'p2', name: 'Bo', teamIds: ['b1', 'b2'] },
    { id: 'p3', name: 'Cy', teamIds: ['c1', 'c2'] },
    { id: 'p4', name: 'Di', teamIds: ['d1', 'd2'] },
  ];
  app.S.rp = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32 };
  app.S.ub = false;
  // First round: a1, b1 and c1 win (one point each). Second round: a1 and b1 win again (two points each).
  // Ann 3 (a1 alive, a2 out), Bo 3 (both alive), Cy 1 (both out), Di 0 (both out).
  app.S.games = [
    { id: 'g1', round: 1, t1: 'a1', t2: 'd1', wid: 'a1' },
    { id: 'g2', round: 1, t1: 'b1', t2: 'd2', wid: 'b1' },
    { id: 'g3', round: 1, t1: 'c1', t2: 'a2', wid: 'c1' },
    { id: 'g4', round: 2, t1: 'a1', t2: 'c1', wid: 'a1' },
    { id: 'g5', round: 2, t1: 'b1', t2: 'c2', wid: 'b1' },
    { id: 'g6', round: 3, t1: 'a1', t2: 'b1', wid: null }, // not played yet
  ];
  return app;
}
function draw(app) {
  const c = { innerHTML: '' };
  app.renderLeaderboard(c);
  return c.innerHTML;
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const place = cell => {
  const medal = cell.match(/^<span class="medal m(\d)">(\d+)<\/span>$/), plain = cell.match(/^<span class="rank-num">(\d+)<\/span>$/);
  assert.ok(medal || plain, 'a place is a medal or a plain number: ' + cell);
  if (medal) assert.equal(medal[1], medal[2], 'the medal\'s colour is that of its place');
  return medal ? 'medal ' + medal[2] : 'plain ' + plain[1];
};
function pointsRows(html) {
  const from = html.indexOf('<table class="list stand">'), to = html.indexOf('<div class="kicker">By round');
  assert.ok(from >= 0 && to > from, 'the Points table is drawn');
  return [...html.slice(from, to).matchAll(/<tr class="([^"]*)"><td class="rk">(.*?)<\/td>\s*<td class="who">(.*?)<\/td>\s*<td class="num">(.*?)<\/td>\s*<td class="num tot">([^<]*)<\/td><\/tr>/g)]
    .map(m => ({ cls: m[1], place: place(m[2]), who: text(m[3]), dots: (m[4].match(/<i class="[^"]*"><\/i>/g) || []).length, alive: (m[4].match(/<i class="a"><\/i>/g) || []).length, tot: m[5] }));
}
function roundRows(html) {
  const from = html.indexOf('<table class="list byround">'), to = html.indexOf('<p class="foot">');
  assert.ok(from >= 0 && to > from, 'the By round table is drawn');
  const t = html.slice(from, to);
  const head = [...t.matchAll(/<th class="num">([^<]*)<\/th>/g)].map(m => m[1]);
  const rows = [...t.matchAll(/<tr class="([^"]*)"><td class="rk">(.*?)<\/td><td><b>([^<]*)<\/b><\/td>(.*?)<\/tr>/g)]
    .map(m => ({ cls: m[1], place: place(m[2]), name: m[3], cells: [...m[4].matchAll(/<td class="(num(?: z)?)">([^<]*)<\/td>/g)].map(x => [x[1], x[2]]) }));
  return { head, rows };
}

test('Points: highest first, a tie shares its place, the next player is counted after both', () => {
  const r = pointsRows(draw(standingsApp(null)));
  assert.deepEqual(r.map(x => [x.who, x.tot, x.place]), [
    ['Ann', '3', 'medal 1'],
    ['Bo', '3', 'medal 1'],
    ['Cy', '1', 'medal 3'],
    ['Di', '0', 'plain 4'],
  ]);
});

test('a medal goes to the first three places, but never to a player with no points', () => {
  const app = standingsApp(null);
  app.S.games = []; // nothing played: everybody shares first place with 0 points
  assert.deepEqual(pointsRows(draw(app)).map(x => x.place), ['plain 1', 'plain 1', 'plain 1', 'plain 1']);
  // Four players on four different totals: the fourth place has points and still no medal.
  const four = standingsApp(null);
  four.S.games = [
    { id: 'g1', round: 4, t1: 'a1', t2: 'x', wid: 'a1' }, { id: 'g2', round: 3, t1: 'b1', t2: 'x', wid: 'b1' },
    { id: 'g3', round: 2, t1: 'c1', t2: 'x', wid: 'c1' }, { id: 'g4', round: 1, t1: 'd1', t2: 'x', wid: 'd1' },
  ];
  assert.deepEqual(pointsRows(draw(four)).map(x => [x.who, x.tot, x.place]), [['Ann', '8', 'medal 1'], ['Bo', '4', 'medal 2'], ['Cy', '2', 'medal 3'], ['Di', '1', 'plain 4']]);
});

test('my own row is set off in both tables and carries "you"; nobody else\'s does', () => {
  const html = draw(standingsApp('p3'));
  assert.deepEqual(pointsRows(html).map(x => [x.who, x.cls]), [['Ann', ''], ['Bo', ''], ['Cy you', 'me'], ['Di', '']]);
  assert.deepEqual(roundRows(html).rows.map(x => [x.name, x.cls]), [['Ann', ''], ['Bo', ''], ['Cy', 'me'], ['Di', '']]);
  const watcher = draw(standingsApp(null));
  assert.deepEqual(pointsRows(watcher).map(x => x.cls), ['', '', '', '']);
  assert.deepEqual(roundRows(watcher).rows.map(x => x.cls), ['', '', '', '']);
  assert.doesNotMatch(watcher, /class="you"/);
});

test('the dots: one per team, lit for the teams that have not lost', () => {
  const r = pointsRows(draw(standingsApp(null)));
  assert.deepEqual(r.map(x => [x.who, x.dots, x.alive]), [['Ann', 2, 1], ['Bo', 2, 2], ['Cy', 2, 0], ['Di', 2, 0]]);
});

test('By round: the six rounds, the points of each round, a greyed dash for a round without points', () => {
  const { head, rows } = roundRows(draw(standingsApp(null)));
  assert.deepEqual(head, ['R64', 'R32', 'S16', 'E8', 'F4', 'CH']);
  const dash = ['num z', '—'];
  assert.deepEqual(rows.map(x => [x.name, x.place]), [['Ann', 'medal 1'], ['Bo', 'medal 1'], ['Cy', 'medal 3'], ['Di', 'plain 4']]);
  assert.deepEqual(rows[0].cells, [['num', '1'], ['num', '2'], dash, dash, dash, dash]);
  assert.deepEqual(rows[1].cells, [['num', '1'], ['num', '2'], dash, dash, dash, dash]);
  assert.deepEqual(rows[2].cells, [['num', '1'], dash, dash, dash, dash, dash]);
  assert.deepEqual(rows[3].cells, [dash, dash, dash, dash, dash, dash]);
});

test('the line under the page gives the pool\'s points per round, and the upset bonus only when it is on', () => {
  const app = standingsApp(null);
  const foot = () => text(draw(app).match(/<p class="foot">(.*?)<\/p>/)[1]);
  assert.equal(foot(), 'Scoring: R64 1 · R32 2 · S16 4 · E8 8 · F4 16 · CH 32');
  app.S.rp = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 };
  app.S.ub = true;
  assert.equal(foot(), 'Scoring: R64 1 · R32 2 · S16 3 · E8 4 · F4 5 · CH 6 · upset bonus = seed difference');
});

test('the Share button is on the page', () => {
  assert.match(draw(standingsApp(null)), /<div class="page-title">Standings<button class="text-btn" onclick="shareLeaderboard\(\)">Share<\/button><\/div>/);
});
