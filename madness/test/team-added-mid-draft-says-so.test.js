const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A draft has one turn per team that was loaded when it started. "Add Team" and the bulk list still take teams
 * during a draft and after it (they only append), and said nothing: the draft then ends with as many teams left
 * over as were added. The add is still made; the commissioner is now told what it means. */
let pagesLoaded = false;
function teamApp(fields, started) {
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
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }];
  app.S.teams = [
    { id: 't1', name: 'Duke', seed: 1, region: 'East' }, { id: 't2', name: 'Auburn', seed: 1, region: 'South' },
    { id: 't3', name: 'Houston', seed: 1, region: 'Midwest' }, { id: 't4', name: 'Florida', seed: 1, region: 'West' },
  ];
  app.S.ds = started
    ? { order: app.snakeOrder(['p1', 'p2'], 4), cp: 0, started: true, complete: false }
    : { order: [], cp: 0, started: false, complete: false };
  app.__els = els;
  return app;
}

test('teamsBeyondDraftNote is empty before the draft and while every team has a pick', () => {
  const before = teamApp({}, false);
  assert.equal(before.teamsBeyondDraftNote(), '');
  const during = teamApp({}, true);
  assert.equal(during.teamsBeyondDraftNote(), '');
  during.S.ds = null;
  assert.equal(during.teamsBeyondDraftNote(), '');
});

test('Add Team before the draft adds the team without a message', async () => {
  const app = teamApp({ tn: 'Kansas', ts: '2', tr: 'West' }, false);
  await app.addTeam();
  assert.equal(app.S.teams.length, 5);
  assert.deepEqual(app.__toasts, []);
});

test('Add Team during a draft still adds the team and says it has no pick', async () => {
  const app = teamApp({ tn: 'Kansas', ts: '2', tr: 'West' }, true);
  await app.addTeam();
  assert.equal(app.S.teams.length, 5, 'the team is added as before');
  assert.equal(app.S.ds.order.length, 4, 'the draft is not changed');
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^This draft has 4 picks for 5 teams now: 1 team will be left undrafted\. To draft them all, reset the draft\.$/);
});

test('Add Team after the draft has finished says so too, and counts every team added since the start', async () => {
  const app = teamApp({ tn: 'Kansas', ts: '2', tr: 'West' }, true);
  app.S.players[0].teamIds = ['t1', 't4']; app.S.players[1].teamIds = ['t2', 't3'];
  app.S.ds.cp = 4; app.S.ds.complete = true;
  await app.addTeam();
  app.__els.tn.value = 'Purdue'; app.__els.ts.value = '3';
  await app.addTeam();
  assert.equal(app.S.teams.length, 6);
  assert.equal(app.__toasts.length, 2);
  assert.match(app.__toasts[1], /^This draft has 4 picks for 6 teams now: 2 teams will be left undrafted\./);
});

test('the bulk list during a draft: the note alone when every line was used', async () => {
  const app = teamApp({ bt: 'Kansas, 2, West\nPurdue, 3, West' }, true);
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 6);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^This draft has 4 picks for 6 teams now: 2 teams will be left undrafted\./);
});

test('the bulk list during a draft: one message that starts with the skipped lines and ends with the note', async () => {
  const app = teamApp({ bt: 'Kansas, 2, West\nno commas here' }, true);
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 5);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^1 line\(s\) skipped and left in the box\./);
  assert.match(app.__toasts[0], /This draft has 4 picks for 5 teams now: 1 team will be left undrafted\. To draft them all, reset the draft\.$/);
  assert.equal(app.__els.bt.value, 'no commas here');
});

test('the bulk list during a draft says nothing about picks when it added no team', async () => {
  const app = teamApp({ bt: 'no commas here' }, true);
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 4);
  assert.equal(app.__toasts.length, 1);
  assert.doesNotMatch(app.__toasts[0], /This draft has/);
});

test('the bulk list before the draft is as it was', async () => {
  const app = teamApp({ bt: 'Kansas, 2, West' }, false);
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 5);
  assert.deepEqual(app.__toasts, []);
});
