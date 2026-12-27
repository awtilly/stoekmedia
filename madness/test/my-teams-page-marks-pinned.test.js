const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* My Teams: what the page shows a player, read from the drawn page. The place with its ending (1st, 2nd, 11th),
 * the medal and the distance to the nearest player, the points, how many teams are still in, the bar of each
 * round, the roster (teams still in first, each group by seed) with every team's wins, points and status, and the
 * commissioner's two buttons. */
let pagesLoaded = false;
const RP = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32 };
// Games that give team `tid` exactly `total` points (largest rounds first, a round may repeat).
function gamesFor(tid, total) {
  const out = [];
  for (const r of [6, 5, 4, 3, 2, 1]) while (total >= RP[r]) { out.push({ id: tid + '-' + out.length, round: r, t1: tid, t2: 'x', wid: tid }); total -= RP[r]; }
  return out;
}
/* Ann (p1) has four teams and 5 points: a1 (3 seed) won twice and plays next in the Sweet 16, a3 (12 seed) won once
 * and plays next in the Round of 32, a2 (1 seed) lost its first game, a4 (5 seed) won once and then lost to a1.
 * `others` = the points of the other players (one team each). */
function myTeamsApp(others = [8, 6, 3, 0]) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.S.teams = [
    { id: 'a3', name: 'Team a3', seed: 12, region: 'East' },
    { id: 'a1', name: 'Team a1', seed: 3, region: 'South' },
    { id: 'a4', name: 'Team a4', seed: 5, region: 'Midwest' },
    { id: 'a2', name: 'Team a2', seed: 1, region: 'West' },
    ...others.map((_, i) => ({ id: 'o' + i, name: 'Other ' + i, seed: 2, region: 'East' })),
  ];
  app.S.players = [
    { id: 'p1', name: 'Ann', teamIds: ['a1', 'a2', 'a3', 'a4'] },
    ...others.map((_, i) => ({ id: 'q' + i, name: 'Player ' + i, teamIds: ['o' + i] })),
  ];
  app.S.rp = { ...RP };
  app.S.ub = false;
  app.S.ds = { order: [], cp: 4 + others.length, started: true, complete: true, timerDuration: 0, pickDeadline: null, timerPaused: false, pausedRemaining: null };
  app.S.games = [
    { id: 'g1', round: 1, t1: 'a1', t2: 'x', wid: 'a1' },
    { id: 'g2', round: 1, t1: 'y', t2: 'a2', wid: 'y' },
    { id: 'g3', round: 1, t1: 'x', t2: 'a3', wid: 'a3' },
    { id: 'g4', round: 1, t1: 'a4', t2: 'x', wid: 'a4' },
    { id: 'g5', round: 2, t1: 'a4', t2: 'a1', wid: 'a1' },
    { id: 'g6', round: 3, t1: 'a1', t2: 'x', wid: null }, // not played yet
    { id: 'g7', round: 2, t1: 'x', t2: 'a3', wid: null }, // not played yet
    ...others.flatMap((tot, i) => gamesFor('o' + i, tot)),
  ];
  return app;
}
function draw(app, me = 'p1', admin = false) {
  const c = { innerHTML: '' };
  // adminUnlocked is a top-level let of the app: it is set where the app reads it, and taken off after the draw.
  vm.runInThisContext('adminUnlocked = ' + (admin ? 'true' : 'false'));
  try { app.renderMyTeams(c, me); } finally { vm.runInThisContext('adminUnlocked = false'); }
  return c.innerHTML;
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function figures(html) {
  const m = html.match(/<div class="figs([^"]*)">\s*<div class="fig"><b>(.*?)(\d+)<sup>([a-z]*)<\/sup><\/b><span( class="[^"]*")?>(.*?)<\/span><\/div>\s*<div class="fig"><b>([^<]*)<\/b><span>Points<\/span><\/div>\s*<div class="fig"><b class="alive-n">(\d+)<sup>\/(\d+)<\/sup><\/b><span>Alive<\/span><\/div>\s*<\/div>/);
  assert.ok(m, 'the three figures are drawn');
  return { box: m[1], medal: m[2], place: m[3] + m[4], labelClass: m[5] || '', label: m[6], points: m[7], alive: m[8] + ' of ' + m[9] };
}
function bars(html) {
  const m = html.match(/<div class="chart">(.*?)<\/div>\s*<div class="kicker">/s);
  assert.ok(m, 'the chart is drawn');
  return [...m[1].matchAll(/<div>([^<]*)<b class="([^"]*)" style="height:([\d.]+)px"><\/b><span>([^<]*)<\/span><\/div>/g)]
    .map(x => ({ pts: x[1], cls: x[2], px: Math.round(Number(x[3]) * 100) / 100, round: x[4] }));
}
function roster(html) {
  const from = html.indexOf('<table class="list">');
  assert.ok(from >= 0, 'the roster is drawn');
  return [...html.slice(from).matchAll(/<tr class="([^"]*)"><td class="sd">([^<]*)<\/td><td><div class="tn">(.*?)<\/div><div class="st">(.*?)<\/div><\/td><td class="num"><span class="wins">(.*?)<\/span><\/td><td class="num pts">([^<]*)<\/td><\/tr>/g)]
    .map(m => ({ cls: m[1], seed: m[2], name: m[3], status: m[4], dots: (m[5].match(/<i class="[^"]*"><\/i>/g) || []).length, wins: (m[5].match(/<i class="w"><\/i>/g) || []).length, pts: m[6] }));
}

test('somebody who has not joined is told to join, and gets no figures', () => {
  const app = myTeamsApp();
  for (const me of [null, 'gone']) {
    const html = draw(app, me);
    assert.equal(text(html), 'My Teams Join as a player to see your teams.');
    assert.doesNotMatch(html, /class="figs/);
    assert.doesNotMatch(html, /<table/);
  }
});

test('the heading carries my name, written out safely, and the dot in my own colour', () => {
  const app = myTeamsApp();
  app.S.players[1].name = 'Bo <b>&';
  const safe = app.escapeHtml('Bo <b>&');
  assert.notEqual(safe, 'Bo <b>&');
  const html = draw(app, 'q0');
  assert.ok(html.startsWith('<div class="page-title">My Teams<small><span class="pdot" style="background:#7A4EAB"></span>' + safe + '</small></div>'), html.slice(0, 200));
  assert.ok(draw(app, 'p1').startsWith('<div class="page-title">My Teams<small><span class="pdot" style="background:#1F5FAD"></span>Ann</small></div>'));
});

test('the figures: my place with a medal, my points, how many of my teams are still in', () => {
  const f = figures(draw(myTeamsApp([8, 6, 3, 0])));
  assert.deepEqual(f, { box: ' m3', medal: '<span class="medal m3">3</span>', place: '3rd', labelClass: ' class="medal-lbl m3"', label: 'Bronze · 1 back', points: '5', alive: '2 of 4' });
});

test('under the place: tied, how far back from the nearest player ahead, or how far up on the nearest behind', () => {
  const label = others => { const f = figures(draw(myTeamsApp(others))); return [f.place, f.label, f.box, f.labelClass, f.medal !== '']; };
  assert.deepEqual(label([8, 6, 3, 0]), ['3rd', 'Bronze · 1 back', ' m3', ' class="medal-lbl m3"', true]);
  assert.deepEqual(label([3, 9, 7]), ['3rd', 'Bronze · 2 back', ' m3', ' class="medal-lbl m3"', true]);   // the others in no order
  assert.deepEqual(label([5, 8]), ['2nd', 'Silver · Tied', ' m2', ' class="medal-lbl m2"', true]);       // tied counts before "back"
  assert.deepEqual(label([3, 0]), ['1st', 'Gold · Up 2', ' m1', ' class="medal-lbl m1"', true]);
  assert.deepEqual(label([0, 3]), ['1st', 'Gold · Up 2', ' m1', ' class="medal-lbl m1"', true]);
  assert.deepEqual(label([]), ['1st', 'Gold', ' m1', ' class="medal-lbl m1"', true]);                    // alone in the pool
  // Fourth place: no medal, the distance alone.
  assert.deepEqual(label([9, 8, 7, 3]), ['4th', '2 back', '', '', false]);
  assert.deepEqual(label([9, 8, 7, 5]), ['4th', 'Tied', '', '', false]);
});

test('no medal before anybody has points', () => {
  const app = myTeamsApp([0, 0]);
  app.S.games = [];
  assert.deepEqual(figures(draw(app)), { box: '', medal: '', place: '1st', labelClass: '', label: 'Tied', points: '0', alive: '4 of 4' });
  const alone = myTeamsApp([]);
  alone.S.games = [];
  assert.deepEqual(figures(draw(alone)), { box: '', medal: '', place: '1st', labelClass: '', label: 'Rank', points: '0', alive: '4 of 4' });
});

test('the ending of the place: 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, 22nd, 23rd, 31st, 101st, 111th', () => {
  const placeWith = ahead => figures(draw(myTeamsApp(Array.from({ length: ahead }, (_, i) => 6 + i)))).place;
  const want = ['1st', '2nd', '3rd', '4th', '5th', '10th', '11th', '12th', '13th', '14th', '20th', '21st', '22nd', '23rd', '24th', '31st', '42nd', '53rd', '101st', '102nd', '103rd', '111th', '112th', '113th'];
  assert.deepEqual(want.map(w => placeWith(parseInt(w, 10) - 1)), want);
});

test('the chart: one bar per round with its points, tallest for my best round, a flat grey one for a round without points', () => {
  const b = bars(draw(myTeamsApp()));
  assert.deepEqual(b.map(x => x.round), ['R64', 'R32', 'S16', 'E8', 'F4', 'CH']);
  assert.deepEqual(b.map(x => [x.pts, x.cls, x.px]), [['3', 'r1', 58], ['2', 'r2', 38.67], ['', 'r3 z', 2], ['', 'r4 z', 2], ['', 'r5 z', 2], ['', 'r6 z', 2]]);
});

test('the chart: one point in my best round is still the tallest bar', () => {
  const app = myTeamsApp([]);
  app.S.games = gamesFor('a1', 1);
  assert.deepEqual(bars(draw(app)).map(x => [x.pts, x.cls, x.px]), [['1', 'r1', 58], ['', 'r2 z', 2], ['', 'r3 z', 2], ['', 'r4 z', 2], ['', 'r5 z', 2], ['', 'r6 z', 2]]);
});

test('the chart: a round with few points still gets a bar that can be seen', () => {
  const app = myTeamsApp([]);
  app.S.games = gamesFor('a1', 63); // a1 won all six rounds: 1, 2, 4, 8, 16 and 32 points
  assert.deepEqual(bars(draw(app)).map(x => [x.pts, x.cls, x.px]), [['1', 'r1', 6], ['2', 'r2', 6], ['4', 'r3', 7.25], ['8', 'r4', 14.5], ['16', 'r5', 29], ['32', 'r6', 58]]);
});

test('the roster: teams still in first, each group by seed, with wins, points and where the team stands', () => {
  const html = draw(myTeamsApp());
  assert.match(html, /<div class="kicker">Roster<span>Wins · Pts<\/span><\/div>/);
  assert.deepEqual(roster(html), [
    { cls: '', seed: '3', name: 'Team a1', status: 'South · Sweet 16', dots: 6, wins: 2, pts: '3' },
    { cls: '', seed: '12', name: 'Team a3', status: 'East · Round of 32', dots: 6, wins: 1, pts: '1' },
    { cls: 'out', seed: '1', name: 'Team a2', status: 'West · Out · R64', dots: 6, wins: 0, pts: '—' },
    { cls: 'out', seed: '5', name: 'Team a4', status: 'Midwest · Out · R32', dots: 6, wins: 1, pts: '1' },
  ]);
  // Another player sees their own team only.
  assert.deepEqual(roster(draw(myTeamsApp(), 'q0')).map(r => r.name), ['Other 0']);
});

test('the roster: a team that won all six games is the champion', () => {
  const app = myTeamsApp([]);
  app.S.games = gamesFor('a1', 63);
  const r = roster(draw(app));
  assert.deepEqual(r.map(x => [x.name, x.cls]), [['Team a2', ''], ['Team a1', ''], ['Team a4', ''], ['Team a3', '']]); // nobody has lost: by seed
  assert.deepEqual(r[1], { cls: '', seed: '3', name: 'Team a1', status: 'South · Champion', dots: 6, wins: 6, pts: '63' });
});

test('the roster: a team name is written out safely, a play-in pair is shown as both names', () => {
  const app = myTeamsApp();
  app.S.teams.find(t => t.id === 'a1').name = 'A&M <i>';
  Object.assign(app.S.teams.find(t => t.id === 'a3'), { playIn: true, playInResolved: false, playInTeams: [{ name: 'First' }, { name: 'Second' }] });
  const safe = app.escapeHtml('A&M <i>');
  assert.notEqual(safe, 'A&M <i>');
  assert.deepEqual(roster(draw(app)).map(r => r.name), [safe, 'First / Second', 'Team a2', 'Team a4']);
});

test('the commissioner\'s buttons: only when unlocked, also for a commissioner who has not joined; Undo greyed with no pick made', () => {
  const app = myTeamsApp();
  const row = /<div class="admin-row"><button onclick="(?:undoDraft|undoFinishedDraft)\(\)" (disabled)?>Undo last pick<\/button><button class="danger" onclick="resetDraft\(\)">Reset draft<\/button><\/div>/;
  for (const me of ['p1', null]) {
    assert.doesNotMatch(draw(app, me, false), /admin-row|Undo last pick|Reset draft/);
    const open = draw(app, me, true).match(row);
    assert.ok(open, 'both buttons are drawn for an unlocked phone');
    assert.equal(open[1], undefined, 'Undo can be tapped after a pick');
    assert.ok(draw(app, me, true).trimEnd().endsWith('</div>'), 'the buttons come last');
  }
  app.S.ds.cp = 1;
  for (const me of ['p1', null]) assert.equal(draw(app, me, true).match(row)[1], undefined, 'one pick can be taken back');
  app.S.ds.cp = 0;
  for (const me of ['p1', null]) assert.equal(draw(app, me, true).match(row)[1], 'disabled');
});
