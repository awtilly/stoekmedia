const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A bracket slot is one seed in one region, and the bracket shows the first team that matches. "Add Team" and the
 * bulk list took a second team for a seed its region already had (the seed box starts at the same value for every
 * team typed in): that team could be drafted and never appeared in the bracket, so it never scored. */
let pagesLoaded = false;
function teamApp(fields) {
  const app = createApp();
  const els = {};
  for (const id of Object.keys(fields)) els[id] = { value: fields[id], focus() {} };
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return els[id] || null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  app.__toasts = [];
  app.showToast = m => { app.__toasts.push(String(m)); };
  app.render = () => {};
  app.S.teams = [{ id: 't1', name: 'Duke', seed: 1, region: 'East' }];
  app.__els = els;
  return app;
}

test('teamInSlot finds the team that holds a seed in a region, whatever the type of the seed', () => {
  const app = teamApp({});
  assert.equal(app.teamInSlot(1, 'East').id, 't1');
  assert.equal(app.teamInSlot('1', 'East').id, 't1');
  assert.equal(app.teamInSlot(1, 'West'), null);
  assert.equal(app.teamInSlot(2, 'East'), null);
});

test('Add Team refuses a seed its region already has and says which team holds it', async () => {
  const app = teamApp({ tn: 'Kansas', ts: '1', tr: 'East' });
  await app.addTeam();
  assert.deepEqual(app.S.teams.map(t => t.name), ['Duke']);
  assert.equal(app.__calls.saveState, 0);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /East already has a 1 seed \(Duke\)/);
  assert.equal(app.__els.tn.value, 'Kansas', 'the typed name stays in the box');
});

test('Add Team still adds a team to a free seed, and to the same seed of another region', async () => {
  const app = teamApp({ tn: 'Kansas', ts: '2', tr: 'East' });
  await app.addTeam();
  app.__els.tn.value = 'Houston'; app.__els.ts.value = '1'; app.__els.tr.value = 'West';
  await app.addTeam();
  assert.deepEqual(app.S.teams.map(t => t.name + ' ' + t.seed + ' ' + t.region), ['Duke 1 East', 'Kansas 2 East', 'Houston 1 West']);
  assert.equal(app.__toasts.length, 0);
});

test('the bulk list skips a line for a taken seed, also one taken by an earlier line of the same list', async () => {
  const app = teamApp({ bt: 'Kansas, 1, East\nAuburn, 2, East\nAlabama, 2, East\nHouston, 1, West' });
  await app.parseBulkImport();
  assert.deepEqual(app.S.teams.map(t => t.name), ['Duke', 'Auburn', 'Houston']);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^2 line\(s\) skipped/);
});

test('a team with a taken seed is what the bracket would never show', () => {
  const app = teamApp({});
  app.S.teams.push({ id: 't2', name: 'Kansas', seed: 1, region: 'East' });
  assert.equal(app.getTeamForSlot('East', 0, 0).id, 't1'); // the reason for the refusal: t2 has no place in the bracket
});
