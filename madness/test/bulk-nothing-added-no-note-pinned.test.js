const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The bulk list says "… teams will be left undrafted" only when THIS import added a team. The test that says so in
 * team-added-mid-draft-says-so.test.js runs in a draft where every team still has a pick, so the note would be
 * empty there anyway. Here the draft already has one team more than picks (added earlier, and said then): an import
 * that adds nothing must not say it again. */
let pagesLoaded = false;
function teamApp(bulk) {
  const app = createApp();
  const els = { bt: { value: bulk, focus() {} } };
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
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }];
  app.S.teams = [
    { id: 't1', name: 'Duke', seed: 1, region: 'East' }, { id: 't2', name: 'Auburn', seed: 1, region: 'South' },
    { id: 't3', name: 'Houston', seed: 1, region: 'Midwest' }, { id: 't4', name: 'Florida', seed: 1, region: 'West' },
    { id: 't5', name: 'Kansas', seed: 2, region: 'West' }, // added after the draft started: 4 picks for 5 teams
  ];
  app.S.ds = { order: app.snakeOrder(['p1', 'p2'], 4), cp: 0, started: true, complete: false };
  app.__els = els;
  return app;
}

test('the fixture: this draft already has one team more than picks', () => {
  const app = teamApp('');
  assert.match(app.teamsBeyondDraftNote(), /^This draft has 4 picks for 5 teams now: 1 team will be left undrafted\./);
});

test('a list whose only line is a team already in the pool: nothing added, nothing said', async () => {
  const app = teamApp('Kansas, 2, West');
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 5);
  assert.deepEqual(app.__toasts, []);
  assert.equal(app.__els.bt.value, '');
});

test('a list of lines that cannot be used: the skipped-lines message alone, without the note', async () => {
  const app = teamApp('no commas here\nPurdue, 2, West');
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 5);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^2 line\(s\) skipped and left in the box\./);
  assert.doesNotMatch(app.__toasts[0], /This draft has/);
  assert.equal(app.__els.bt.value, 'no commas here\nPurdue, 2, West');
});

test('an empty box: nothing added, nothing said', async () => {
  const app = teamApp('');
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 5);
  assert.deepEqual(app.__toasts, []);
});

test('one more team from the list: now the note comes, with the new count', async () => {
  const app = teamApp('Purdue, 3, West');
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 6);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^This draft has 4 picks for 6 teams now: 2 teams will be left undrafted\./);
});
