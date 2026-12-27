const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Bracket: what the page shows, read from the drawn page. The region tabs with the count of my teams, the four
 * rounds of a region with the first-round pairs in bracket order, the winner and loser marks, my own teams and
 * the owner's three letters, the Region Winner box, and the Final Four page: the two semifinals of the pool's
 * pairing, the title game and the Champion box. */
let pagesLoaded = false;
const REG = ['South', 'East', 'Midwest', 'West'];
const tid = (region, seed) => region[0] + seed; // S1, E16, M3, W2
function bracketApp(me = 'p1') {
  const app = createApp();
  const area = { innerHTML: '' };
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'bracket-area' ? area : null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => me;
  app.S.teams = REG.flatMap(r => Array.from({ length: 16 }, (_, i) => ({ id: tid(r, 16 - i), name: r + ' ' + (16 - i), seed: 16 - i, region: r })));
  app.S.players = [
    { id: 'p1', name: 'Ann', teamIds: ['S1', 'S8', 'E2', 'M3'] },
    { id: 'p2', name: 'bo-bby jr', teamIds: ['S16', 'S9', 'W1', 'W2'] },
  ];
  app.S.bracket = { South: Array(15).fill(null), East: Array(15).fill(null), Midwest: Array(15).fill(null), West: Array(15).fill(null), ff: Array(3).fill(null) };
  app.S.ffPairs = undefined;
  app.S.bracketRegion = 'South';
  app.area = area;
  return app;
}
function draw(app) {
  const c = { innerHTML: '' };
  app.area.innerHTML = '';
  app.renderBracket(c);
  return { page: c.innerHTML, area: app.area.innerHTML };
}
const marks = cls => cls.split(/\s+/).filter(Boolean).sort().join(' ');
function tabs(page) {
  return [...page.matchAll(/<button class="([^"]*)" onclick="S\.bracketRegion='([^']*)';render\(\)">([^<]*)(?:<sup>(\d+)<\/sup>)?<\/button>/g)]
    .map(m => ({ on: m[1], opens: m[2], label: m[3], mine: m[4] === undefined ? null : Number(m[4]) }));
}
// Every slot of a region page in the order drawn: two per game, games 0 to 14.
function slots(area) {
  const re = /<div class="slot empty"><span class="tn">TBD<\/span><\/div>|<div class="slot ([^"]*)"\s+onclick="advanceTeam\('(\w+)',(\d+),'([^']*)'\)"\s+oncontextmenu="clearBracketGame\('(\w+)',(\d+),event\)"\s+data-lp="r:(\w+):(\d+)">\s*<span class="sd">([^<]*)<\/span><span class="tn">(.*?)<\/span>(?:<span class="ow" style="color:([^"]*)">([^<]*)<\/span>)?\s*<\/div>/g;
  return [...area.matchAll(re)].map((m, k) => {
    if (m[1] === undefined) return 'TBD';
    // The tap, the long press and the right click all name the same region and the same game.
    assert.deepEqual([m[2], m[5], m[7]], [m[2], m[2], m[2]], 'one region on a slot');
    assert.deepEqual([Number(m[3]), Number(m[6]), Number(m[8])], [Math.floor(k / 2), Math.floor(k / 2), Math.floor(k / 2)], 'the slot names its own game');
    return { region: m[2], id: m[4], marks: marks(m[1]), seed: m[9], name: m[10], owColor: m[11] || '', ow: m[12] || '' };
  });
}
// The six slots of the Final Four page in the order drawn: semifinal 1, semifinal 2, the title game.
function ffSlots(area) {
  const re = /<div class="ff-slot empty">TBD<\/div>|<div class="ff-slot ([^"]*)"\s+onclick="advanceFF\((\d),'([^']*)'\)"\s+oncontextmenu="clearFFGame\((\d),event\)"\s+data-lp="ff:(\d)">\s*<span class="sd">([^<]*)<\/span>([^<]*)(?:<span style="margin-left:auto;font-size:10px;color:var\(--g400\)">([^<]*)<\/span>)?<\/div>/g;
  return [...area.matchAll(re)].map((m, k) => {
    if (m[1] === undefined) return 'TBD';
    const game = Math.floor(k / 2);
    assert.deepEqual([Number(m[2]), Number(m[4]), Number(m[5])], [game, game, game], 'the slot names its own game');
    return { id: m[3], marks: marks(m[1]), seed: m[6], name: m[7], owner: m[8] };
  });
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('the tabs: the four regions and Final Four, the open one marked, each region with the count of my teams', () => {
  const app = bracketApp('p1');
  assert.deepEqual(tabs(draw(app).page), [
    { on: 'on', opens: 'South', label: 'South', mine: 2 },
    { on: '', opens: 'East', label: 'East', mine: 1 },
    { on: '', opens: 'Midwest', label: 'Midwest', mine: 1 },
    { on: '', opens: 'West', label: 'West', mine: 0 },
    { on: '', opens: 'ff', label: 'Final Four', mine: null },
  ]);
  app.S.bracketRegion = 'West';
  assert.deepEqual(tabs(draw(app).page).map(t => t.on), ['', '', '', 'on', '']);
  app.S.bracketRegion = 'ff';
  assert.deepEqual(tabs(draw(app).page).map(t => t.on), ['', '', '', '', 'on']);
  // Somebody who has not joined gets the tabs without counts.
  assert.deepEqual(tabs(draw(bracketApp(null)).page).map(t => t.mine), [null, null, null, null, null]);
  assert.deepEqual(tabs(draw(bracketApp('gone')).page).map(t => t.mine), [null, null, null, null, null]);
  assert.match(draw(app).page, /<div class="page-title">Bracket<\/div>/);
});

test('a region with fewer than 16 teams says so and draws no bracket', () => {
  const app = bracketApp();
  app.S.teams = app.S.teams.filter(t => t.id !== 'E7');
  app.S.bracketRegion = 'East';
  const { area } = draw(app);
  assert.equal(text(area), 'Need 16 teams in East region to display bracket.');
  assert.deepEqual(slots(area), []);
  app.S.bracketRegion = 'South'; // the other regions are complete and are drawn
  assert.equal(slots(draw(app).area).length, 30);
});

test('a region: four rounds of 8, 4, 2 and 1 games, then the Region Winner box', () => {
  const { area } = draw(bracketApp());
  assert.deepEqual([...area.matchAll(/<div class="round-header">([^<]*)<\/div>/g)].map(m => m[1]), ['Round of 64', 'Round of 32', 'Sweet 16', 'Elite 8', 'Region Winner']);
  const rounds = area.split('<div class="round-header">').slice(1);
  assert.deepEqual(rounds.map(r => (r.match(/<div class="gw"><div class="game">/g) || []).length), [8, 4, 2, 1, 0]);
  // Between two rounds: one connector for every game of the next round.
  assert.deepEqual(area.split('<div class="conn">').slice(1).map(r => (r.match(/<div class="conn-pair">/g) || []).length), [4, 2, 1]);
});

test('the first round is drawn in bracket order (1 v 16, 8 v 9, 5 v 12, ...), the later rounds wait as TBD', () => {
  const app = bracketApp(null);
  app.S.bracketRegion = 'Midwest';
  const s = slots(draw(app).area);
  assert.equal(s.length, 30);
  assert.deepEqual(s.slice(0, 16).map(x => [x.region, x.id, x.seed, x.name, x.marks]),
    [1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15].map(n => ['Midwest', 'M' + n, String(n), 'Midwest ' + n, '']));
  assert.deepEqual(s.slice(16), Array(14).fill('TBD'));
});

test('a decided game marks its winner and loser, and the winner moves on to its place in the next round', () => {
  const app = bracketApp(null);
  // South: 1 beats 16, 9 beats 8, then 9 beats 1; 5 beats 12; 2 beats 15 at the other end of the region.
  Object.assign(app.S.bracket.South, { 0: 'S1', 1: 'S9', 8: 'S9', 2: 'S5', 7: 'S2' });
  const s = slots(draw(app).area);
  assert.deepEqual(s.slice(0, 4).map(x => [x.id, x.marks]), [['S1', 'winner'], ['S16', 'loser'], ['S8', 'loser'], ['S9', 'winner']]);
  assert.deepEqual(s.slice(4, 6).map(x => [x.id, x.marks]), [['S5', 'winner'], ['S12', 'loser']]);
  assert.deepEqual(s.slice(6, 14).map(x => x.marks), Array(8).fill(''));                     // not played: no mark
  assert.deepEqual(s.slice(14, 16).map(x => [x.id, x.marks]), [['S2', 'winner'], ['S15', 'loser']]);
  // Round of 32: game 8 has both its teams, game 9 only its first, game 11 only its second; game 10 waits.
  assert.deepEqual(s.slice(16, 18).map(x => [x.id, x.seed, x.marks]), [['S1', '1', 'loser'], ['S9', '9', 'winner']]);
  assert.deepEqual([s[18].id, s[18].marks], ['S5', '']);
  assert.deepEqual(s.slice(19, 22), ['TBD', 'TBD', 'TBD']);
  assert.equal(s[22], 'TBD');
  assert.deepEqual([s[23].id, s[23].marks], ['S2', '']);
  // Sweet 16: the winner of game 8 in the first place of game 12.
  assert.deepEqual([s[24].id, s[24].marks], ['S9', '']);
  assert.deepEqual(s.slice(25), ['TBD', 'TBD', 'TBD', 'TBD', 'TBD']);
});

test('my own teams are marked and carry my letters in gold; another player\'s carry theirs in their colour', () => {
  const s = slots(draw(bracketApp('p1')).area);
  const by = id => s.find(x => x.id === id);
  assert.deepEqual([by('S1').marks, by('S1').ow, by('S1').owColor], ['mine', 'ANN', 'var(--gold)']);
  assert.deepEqual([by('S8').marks, by('S8').ow, by('S8').owColor], ['mine', 'ANN', 'var(--gold)']);
  assert.deepEqual([by('S16').marks, by('S16').ow, by('S16').owColor], ['', 'BOB', '#7A4EAB']); // three letters, no dash
  assert.deepEqual([by('S5').marks, by('S5').ow, by('S5').owColor], ['', '', '']);              // nobody's team
  // The same page for the other player, and for somebody who has not joined.
  const bo = slots(draw(bracketApp('p2')).area);
  assert.deepEqual(['S1', 'S16', 'S9'].map(id => { const x = bo.find(y => y.id === id); return [x.marks, x.ow, x.owColor]; }),
    [['', 'ANN', '#1F5FAD'], ['mine', 'BOB', 'var(--gold)'], ['mine', 'BOB', 'var(--gold)']]);
  const watcher = slots(draw(bracketApp(null)).area);
  assert.deepEqual(watcher.filter(x => x !== 'TBD' && x.marks !== '').length, 0);
  assert.deepEqual([watcher.find(x => x.id === 'S1').owColor, watcher.find(x => x.id === 'S16').owColor], ['#1F5FAD', '#7A4EAB']);
});

test('a decided game keeps the mark of my team beside winner or loser', () => {
  const app = bracketApp('p1');
  Object.assign(app.S.bracket.South, { 0: 'S1', 1: 'S9' });
  const s = slots(draw(app).area);
  assert.deepEqual(s.slice(0, 4).map(x => x.marks), ['mine winner', 'loser', 'loser mine', 'winner']);
});

test('the Region Winner box: TBD, then the seed, the name and the owner; set off when the team is mine', () => {
  const box = area => { const m = area.match(/<div class="round-header">Region Winner<\/div>\s*<div class="gw ([^"]*)">(.*?)<\/div><\/div><\/div><\/div><\/div>$/s); assert.ok(m, 'the box is drawn'); return [m[1], text(m[2])]; };
  const app = bracketApp('p1');
  assert.deepEqual(box(draw(app).area), ['', 'TBD']);
  app.S.bracket.South[14] = 'S8';
  assert.deepEqual(box(draw(app).area), ['region-winner mine', '8 South 8 Ann']);
  app.S.bracket.South[14] = 'S9';
  assert.deepEqual(box(draw(app).area), ['', '9 South 9 bo-bby jr']);
  app.S.bracket.South[14] = 'S5';
  assert.deepEqual(box(draw(app).area), ['', '5 South 5']);
  app.getMyPlayerId = () => null;
  app.S.bracket.South[14] = 'S8';
  assert.deepEqual(box(draw(app).area), ['', '8 South 8 Ann']);
  // Each region shows its own winner.
  app.S.bracket.West[14] = 'W2';
  app.S.bracketRegion = 'West';
  assert.deepEqual(box(draw(app).area), ['', '2 West 2 bo-bby jr']);
});

test('names are written out safely on the region page', () => {
  const app = bracketApp('p1');
  app.S.teams.find(t => t.id === 'S1').name = 'A&M <i>';
  app.S.players[0].name = '<b>&';
  app.S.bracket.South[14] = 'S1';
  const safe = app.escapeHtml('A&M <i>');
  assert.notEqual(safe, 'A&M <i>');
  const { area } = draw(app);
  assert.equal(slots(area)[0].name, safe);
  assert.equal(slots(area)[0].ow, 'B');
  assert.ok(area.includes('<div style="font-weight:800;font-size:14px">' + safe + '</div><div style="font-size:11px;color:var(--g400)">' + app.escapeHtml('<b>&') + '</div>'));
  assert.doesNotMatch(area, /A&M <i>|<b>&/);
});

test('Final Four: the two semifinals of the pool\'s pairing, each with its two region winners', () => {
  const app = bracketApp('p1');
  app.S.bracketRegion = 'ff';
  const labels = area => [...area.matchAll(/text-transform:uppercase">([A-Za-z]+ vs [A-Za-z]+)<\/div>/g)].map(m => m[1]);
  let { area } = draw(app);
  assert.deepEqual(labels(area), ['South vs East', 'Midwest vs West']);
  assert.deepEqual(ffSlots(area), Array(6).fill('TBD'));
  Object.assign(app.S.bracket, { South: { ...Array(15).fill(null), 14: 'S1' }, East: { ...Array(15).fill(null), 14: 'E5' }, West: { ...Array(15).fill(null), 14: 'W2' } });
  area = draw(app).area;
  assert.deepEqual(ffSlots(area), [
    { id: 'S1', marks: 'mine', seed: '1', name: 'South 1', owner: 'Ann' },
    { id: 'E5', marks: '', seed: '5', name: 'East 5', owner: '' },
    'TBD',
    { id: 'W2', marks: '', seed: '2', name: 'West 2', owner: 'bo-bby jr' },
    'TBD', 'TBD',
  ]);
  // Another pairing: the labels and the places follow it.
  app.S.ffPairs = [['South', 'West'], ['East', 'Midwest']];
  area = draw(app).area;
  assert.deepEqual(labels(area), ['South vs West', 'East vs Midwest']);
  assert.deepEqual(ffSlots(area).map(x => x === 'TBD' ? x : x.id), ['S1', 'W2', 'E5', 'TBD', 'TBD', 'TBD']);
});

test('Final Four: a decided semifinal marks winner and loser and fills its place in the title game', () => {
  const app = bracketApp('p2');
  app.S.bracketRegion = 'ff';
  for (const [r, id] of [['South', 'S1'], ['East', 'E5'], ['Midwest', 'M3'], ['West', 'W2']]) app.S.bracket[r][14] = id;
  app.S.bracket.ff = [null, 'W2', null];
  let s = ffSlots(draw(app).area);
  assert.deepEqual(s.slice(0, 4).map(x => [x.id, x.marks]), [['S1', ''], ['E5', ''], ['M3', 'loser'], ['W2', 'mine winner']]);
  assert.equal(s[4], 'TBD');
  assert.deepEqual([s[5].id, s[5].seed, s[5].name, s[5].marks.replace('mine', '').trim()], ['W2', '2', 'West 2', '']);
  app.S.bracket.ff = ['E5', 'W2', null];
  s = ffSlots(draw(app).area);
  assert.deepEqual(s.slice(0, 2).map(x => [x.id, x.marks]), [['S1', 'loser'], ['E5', 'winner']]);
  assert.deepEqual(s.slice(4).map(x => [x.id, x.marks.replace('mine', '').trim()]), [['E5', ''], ['W2', '']]);
  // The title game decided: winner and loser.
  app.S.bracket.ff = ['E5', 'W2', 'E5'];
  s = ffSlots(draw(app).area);
  assert.deepEqual(s.slice(4).map(x => [x.id, x.marks.replace('mine', '').trim()]), [['E5', 'winner'], ['W2', 'loser']]);
  app.S.bracket.ff = ['E5', 'W2', 'W2'];
  s = ffSlots(draw(app).area);
  assert.deepEqual(s.slice(4).map(x => [x.id, x.marks.replace('mine', '').trim()]), [['E5', 'loser'], ['W2', 'winner']]);
});

test('the Champion box: TBD until the title game is decided, then the seed, the name and the owner', () => {
  const app = bracketApp('p1');
  app.S.bracketRegion = 'ff';
  const box = () => { const m = draw(app).area.match(/<div class="champ-box">\s*<div class="champ-label">Champion<\/div>(.*?)<\/div>\s*<\/div>\s*<\/div>\s*$/s); assert.ok(m, 'the box is drawn'); return m[1].trim(); };
  assert.equal(box(), '<div class="champ-team" style="color:var(--g300)">TBD</div>');
  for (const [r, id] of [['South', 'S1'], ['East', 'E5'], ['Midwest', 'M3'], ['West', 'W2']]) app.S.bracket[r][14] = id;
  app.S.bracket.ff = ['S1', 'W2', null];
  assert.equal(box(), '<div class="champ-team" style="color:var(--g300)">TBD</div>');
  app.S.bracket.ff = ['S1', 'W2', 'W2'];
  assert.equal(box(), '<div class="champ-team"><span class="seed-badge seed-top">2</span> West 2</div><div class="champ-owner">bo-bby jr</div>');
  app.S.teams.find(t => t.id === 'S1').name = 'A&M <i>';
  app.S.bracket.ff = ['S1', 'W2', 'S1'];
  assert.equal(box(), '<div class="champ-team"><span class="seed-badge seed-top">1</span> ' + app.escapeHtml('A&M <i>') + '</div><div class="champ-owner">Ann</div>');
  assert.match(draw(app).area, /text-transform:uppercase;margin-bottom:4px">Championship<\/div>/);
});
