const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft tab: the seed filter and the region tabs stay as they were set. Once every team they let through was drafted
 * the list of available teams was simply empty: on your turn, with the clock running, nothing said why or how to
 * get the other teams back. */
let pagesLoaded = false;
function draftApp(fr, fs_) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => 'p1';
  app.inviteCardHTML = () => '';
  app.adminUnlocked = false;
  // Two players, the four 1 seeds and the four 2 seeds; the 1 seeds of South and East are drafted, it is p1's turn.
  app.S.teams = [];
  for (const region of ['South', 'East', 'Midwest', 'West']) for (const seed of [1, 2]) app.S.teams.push({ id: 't_' + region + '_' + seed, name: region + ' ' + seed, seed, region });
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['t_South_1'] }, { id: 'p2', name: 'Bo', teamIds: ['t_East_1'] }];
  app.S.ds = { order: app.snakeOrder(['p1', 'p2'], 8), cp: 2, started: true, complete: false, timerDuration: 0 };
  app.S.ds.order = ['p1', 'p2', 'p1', 'p2', 'p1', 'p2', 'p1', 'p2']; // p1 is on the clock at pick 2 whatever the snake says
  app.S.games = [];
  app.S.fr = fr; app.S.fs = fs_;
  return app;
}
function drawn(app) {
  const c = { innerHTML: '' };
  app.renderDraft(c);
  const from = c.innerHTML.indexOf('<div class="kicker">Available');
  const to = c.innerHTML.indexOf('<div class="kicker">Recent picks');
  assert.ok(from >= 0 && to > from, 'the Available section is drawn');
  return c.innerHTML.slice(from, to);
}
const rows = html => (html.match(/<tr[ >]/g) || []).length;

test('a seed and a region whose only team is drafted: the empty list says which filter is on and offers all teams', () => {
  const app = draftApp('South', '1');
  const html = drawn(app);
  assert.equal(rows(html), 0, 'no team passes the filter');
  assert.match(html, /<p class="empty-note">No Seed 1 teams left in the South\. <button class="text-btn" onclick="S\.fr='All';S\.fs='All';render\(\)">Show all teams<\/button><\/p>/);
});

test('only the seed filter, with every team of that seed drafted', () => {
  const app = draftApp('All', '1');
  app.S.players[0].teamIds.push('t_Midwest_1');
  app.S.players[1].teamIds.push('t_West_1');
  app.S.ds.cp = 4;
  const html = drawn(app);
  assert.equal(rows(html), 0);
  assert.match(html, /No Seed 1 teams left\. <button/);
});

test('only a region tab, with every team of that region drafted', () => {
  const app = draftApp('East', 'All');
  app.S.players[0].teamIds.push('t_East_2');
  app.S.ds.cp = 3;
  app.S.ds.order[3] = 'p1';
  const html = drawn(app);
  assert.equal(rows(html), 0);
  assert.match(html, /No teams left in the East\. <button/);
});

test('the way out: with both filters back on "All" the teams are listed and the note is gone', () => {
  const app = draftApp('South', '1');
  assert.match(drawn(app), /Show all teams/);
  app.S.fr = 'All'; app.S.fs = 'All'; // what the button does
  const html = drawn(app);
  assert.equal(rows(html), 6, 'the six teams not drafted yet');
  assert.doesNotMatch(html, /empty-note/);
});

test('a filter that still lets teams through, and no filter at all: no note', () => {
  let html = drawn(draftApp('All', '2'));
  assert.equal(rows(html), 4);
  assert.doesNotMatch(html, /empty-note/);
  html = drawn(draftApp('Midwest', 'All'));
  assert.equal(rows(html), 2);
  assert.doesNotMatch(html, /empty-note/);
  assert.equal(draftApp('All', 'All').draftFilterEmptyHTML(), '', 'nothing to say without a filter');
});
