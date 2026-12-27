const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft tab during a draft: the small marks the page works out inside its markup, which no test read from the
 * drawn page. The round and pick in the heading, "You're up next / in N picks", the filled slots, the seed filter
 * and the region tabs as they are set, the six most recent picks newest first, the roster rows (who is on the
 * clock, which row is you), and the buttons under the page (Undo greyed before the first pick, Pause / Resume only
 * for the unlocked commissioner of a timed draft). */
let pagesLoaded = false;
function draftApp(me, cp) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => me;
  app.inviteCardHTML = () => '';
  vm.runInThisContext('adminUnlocked = false'); // a top-level let of the app: set where the app reads it
  // Three players, twelve teams (three seeds in each of the four regions).
  app.S.teams = [];
  for (const seed of [3, 5, 9]) for (const [region, name] of [['East', 'Akron'], ['Midwest', 'Bama'], ['South', 'Yale'], ['West', 'Zeta']]) {
    app.S.teams.push({ id: 't' + seed + name, name: name + ' ' + seed, seed, region });
  }
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }, { id: 'p3', name: 'Cy', teamIds: [] }];
  // Snake of three: p1 p2 p3, p3 p2 p1, p1 p2 p3, p3 p2 p1.
  app.S.ds = { order: ['p1', 'p2', 'p3', 'p3', 'p2', 'p1', 'p1', 'p2', 'p3', 'p3', 'p2', 'p1'], cp: 0, started: true, complete: false, timerDuration: 0 };
  app.S.games = [];
  app.S.fr = 'All'; app.S.fs = 'All';
  // Bring the draft to pick `cp`: pick k takes team k of the stored list (3 seeds first, East to West).
  for (let k = 0; k < cp; k++) app.S.players.find(p => p.id === app.S.ds.order[k]).teamIds.push(app.S.teams[k].id);
  app.S.ds.cp = cp;
  return app;
}
function draw(app) {
  const c = { innerHTML: '' };
  app.renderDraft(c);
  return c.innerHTML;
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const part = (html, fromText, toText) => {
  const from = html.indexOf(fromText), to = toText ? html.indexOf(toText, from + 1) : html.length;
  assert.ok(from >= 0 && to > from, 'the page has ' + fromText);
  return html.slice(from, to);
};
const clockLabel = html => text(html.match(/<div class="clock-lbl">(.*?)<\/div>/)[1]);
const heading = html => text(html.match(/<small>(.*?)<\/small>/)[1]);

test('the heading gives the round and the pick within it, on my turn and on somebody else\'s', () => {
  const want = { 0: 'Rd 1 · Pick 1', 2: 'Rd 1 · Pick 3', 3: 'Rd 2 · Pick 1', 5: 'Rd 2 · Pick 3', 6: 'Rd 3 · Pick 1', 11: 'Rd 4 · Pick 3' };
  for (const cp of Object.keys(want).map(Number)) {
    for (const me of ['p1', 'p2']) assert.equal(heading(draw(draftApp(me, cp))), want[cp], 'pick ' + cp + ' seen by ' + me);
  }
});

test('"You\'re up next" one pick before mine, "in N picks" further away, nothing when I have no pick left', () => {
  assert.equal(clockLabel(draw(draftApp('p2', 3))), 'You\'re up next');      // pick 3 is Cy's, pick 4 Bo's
  assert.equal(clockLabel(draw(draftApp('p1', 3))), 'You\'re up in 2 picks'); // Ann's next is pick 5
  assert.equal(clockLabel(draw(draftApp('p1', 7))), 'You\'re up in 4 picks'); // pick 7 is Bo's, Ann's next is pick 11
  assert.equal(clockLabel(draw(draftApp('p3', 10))), '');                     // picks 10 and 11 are Bo's and Ann's
  assert.equal(clockLabel(draw(draftApp(null, 3))), '', 'somebody who only watches');
});

test('the slots: one filled for each of my teams, and the count beside them', () => {
  for (const [cp, mine] of [[0, 0], [1, 1], [6, 2], [7, 3]]) { // Ann picks at 0, 5 and 6
    const html = draw(draftApp('p1', cp));
    const slots = html.match(/<div class="slots">(.*?)<\/div>/)[1];
    const all = (slots.match(/<i class="[^"]*"><\/i>/g) || []);
    assert.equal(all.length, 4, 'four picks each in this draft');
    assert.equal(all.filter(s => s === '<i class="f"></i>').length, mine, 'at pick ' + cp);
    assert.deepEqual(all.map(s => s === '<i class="f"></i>'), [0, 1, 2, 3].map(i => i < mine), 'filled from the left');
    assert.match(text(html.match(/<div class="slots-lbl">(.*?)<\/div>/)[1]), new RegExp('^' + mine + '/4'));
  }
  assert.doesNotMatch(draw(draftApp(null, 3)), /class="slots/, 'no slots for somebody who only watches');
});

test('the seed filter: the count of available teams, and the option that is set is the one selected', () => {
  const app = draftApp('p1', 3);
  let sel = part(draw(app), '<select class="seed-filter"', '</select>');
  assert.match(sel, /<option value="All" selected>9 teams · all seeds<\/option>/);
  assert.equal((sel.match(/ selected>/g) || []).length, 1);
  assert.equal((sel.match(/<option /g) || []).length, 17, '"all seeds" and the sixteen seeds');
  app.S.fs = '5';
  sel = part(draw(app), '<select class="seed-filter"', '</select>');
  assert.match(sel, /<option value="5" selected>Seed 5<\/option>/);
  assert.match(sel, /<option value="All" >/);
  assert.equal((sel.match(/ selected>/g) || []).length, 1);
  app.S.fs = 15; // as a number: still that option, and not the "1" or "5" in it
  sel = part(draw(app), '<select class="seed-filter"', '</select>');
  assert.match(sel, /<option value="15" selected>Seed 15<\/option>/);
  assert.equal((sel.match(/ selected>/g) || []).length, 1);
});

test('the region tabs: the one that is set is "on", and each region shows how many of my teams it has', () => {
  const app = draftApp('p1', 7); // Ann has pick 0 (East 3), pick 5 (Midwest 5) and pick 6 (South 5)
  app.S.players[0].teamIds.push('t9Akron'); // and one more from the East
  app.S.fr = 'South';
  const tabs = [...part(draw(app), '<div class="tabs">', '</div>').matchAll(/<button class="([^"]*)" onclick="S\.fr='(\w+)';render\(\)">(.*?)<\/button>/g)]
    .map(m => ({ on: m[1], region: m[2], label: m[3] }));
  assert.deepEqual(tabs.map(t => t.region).sort(), ['All', 'East', 'Midwest', 'South', 'West'], 'All and the four regions');
  assert.equal(tabs.length, 5);
  assert.equal(tabs[0].region, 'All');
  assert.deepEqual(tabs.filter(t => t.on === 'on').map(t => t.region), ['South']);
  for (const t of tabs) assert.ok(t.on === 'on' || t.on === '', 'a tab is "on" or not marked');
  const count = Object.fromEntries(tabs.map(t => [t.region, t.label]));
  assert.equal(count.All, 'All', 'no count on "All"');
  assert.equal(count.East, 'East<sup>2</sup>');
  assert.equal(count.Midwest, 'Midwest<sup>1</sup>');
  assert.equal(count.South, 'South<sup>1</sup>');
  assert.equal(count.West, 'West<sup>0</sup>');
  // Somebody who only watches gets the plain names.
  assert.doesNotMatch(part(draw(draftApp(null, 7)), '<div class="tabs">', '</div>'), /<sup>/);
});

test('"Recent picks": none before the first pick, then newest first, six at most, the newest row marked', () => {
  assert.doesNotMatch(draw(draftApp('p1', 0)), /Recent picks/);
  const rows = html => [...part(html, '<div class="kicker">Recent picks', '<div class="kicker">Rosters').matchAll(/<tr class="([^"]*)"><td class="pk">([^<]*)<\/td><td><b>([^<]*)<\/b><\/td><td class="num who">(.*?)<\/td><\/tr>/g)]
    .map(m => ({ cls: m[1], pick: m[2], team: m[3], who: text(m[4]) }));
  let r = rows(draw(draftApp('p1', 2)));
  assert.deepEqual(r, [{ cls: 'new', pick: '1.2', team: '3 Bama 3', who: 'Bo' }, { cls: '', pick: '1.1', team: '3 Akron 3', who: 'Ann' }]);
  r = rows(draw(draftApp('p1', 9)));
  assert.deepEqual(r.map(x => x.pick), ['3.3', '3.2', '3.1', '2.3', '2.2', '2.1'], 'the last six of nine, newest first');
  assert.deepEqual(r.map(x => x.who), ['Cy', 'Bo', 'Ann', 'Ann', 'Bo', 'Cy'], 'the snake: Cy, Bo, Ann took 2.1 to 2.3');
  assert.deepEqual(r.map(x => x.team), ['9 Akron 9', '5 Zeta 5', '5 Yale 5', '5 Bama 5', '5 Akron 5', '3 Zeta 3'], 'pick k took team k of the list');
  assert.deepEqual(r.map(x => x.cls), ['new', '', '', '', '', '']);
});

test('the rosters: the player count, the row on the clock, the row that is you, teams by seed, a dash for none', () => {
  const app = draftApp('p2', 3); // pick 3 is Cy's
  app.S.players[0].teamIds.unshift('t9Zeta'); // Ann holds a 9 seed listed before her 3 seed
  const html = part(draw(app), '<div class="kicker">Rosters', '<div class="admin-row">');
  assert.match(html, /<div class="kicker">Rosters<span>3 players<\/span><\/div>/);
  const rows = [...html.matchAll(/<tr class="([^"]*)"><td class="who">(.*?)<\/td><td class="st">(.*?)<\/td><\/tr>/g)].map(m => ({ cls: m[1], who: text(m[2]), teams: m[3] }));
  assert.deepEqual(rows, [
    { cls: '', who: 'Ann', teams: '3 Akron 3, 9 Zeta 9' },
    { cls: '', who: 'Bo you', teams: '3 Bama 3' },
    { cls: 'onclock', who: 'Cy', teams: '3 Yale 3' },
  ]);
  const first = part(draw(draftApp('p1', 0)), '<div class="kicker">Rosters', '<div class="admin-row">');
  assert.equal((first.match(/<td class="st">—<\/td>/g) || []).length, 3, 'before the first pick every roster is a dash');
  assert.match(first, /<tr class="onclock"><td class="who">.*?<b>Ann<\/b> <span class="you">you<\/span>/);
});

test('"Undo last pick" is greyed before the first pick and only then', () => {
  const undo = html => part(html, '<div class="admin-row">').match(/<button onclick="[^"]*" (disabled)?>Undo last pick<\/button>/);
  assert.equal(undo(draw(draftApp('p1', 0)))[1], 'disabled');
  assert.equal(undo(draw(draftApp('p1', 1)))[1], undefined);
  assert.equal(undo(draw(draftApp('p1', 11)))[1], undefined);
});

test('Pause / Resume: only for the unlocked commissioner of a timed draft, and the one that fits', () => {
  const buttons = app => [...part(draw(app), '<div class="admin-row">').matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(m => m[1]);
  const app = draftApp('p1', 3);
  app.S.ds.timerDuration = 60;
  assert.deepEqual(buttons(app), ['Undo last pick', 'Reset draft'], 'locked: no clock button');
  try {
    vm.runInThisContext('adminUnlocked = true');
    assert.deepEqual(buttons(app), ['Pause clock', 'Undo last pick', 'Reset draft']);
    app.S.ds.timerPaused = true;
    assert.deepEqual(buttons(app), ['Resume clock', 'Undo last pick', 'Reset draft']);
    app.S.ds.timerPaused = false;
    app.S.ds.timerDuration = 0;
    assert.deepEqual(buttons(app), ['Undo last pick', 'Reset draft'], 'a draft without a time limit: no clock button');
  } finally { vm.runInThisContext('adminUnlocked = false'); }
});
