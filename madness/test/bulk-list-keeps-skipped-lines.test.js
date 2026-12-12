const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, "Bulk Import": a line that added no team was thrown away with the rest of the list, and a line the
 * pattern did not match at all (no commas, e.g. pasted from a spreadsheet) was not even counted: the box emptied,
 * no team appeared and nothing was said. The lines that added nothing now stay in the box, to be corrected. */
let pagesLoaded = false;
function bulkApp(text) {
  const app = createApp();
  const els = { bt: { value: text, focus() {} } };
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
const names = app => app.S.teams.map(t => t.name + ' ' + t.seed + ' ' + t.region);

test('a list the pattern cannot read adds nothing, stays in the box and is counted', async () => {
  const app = bulkApp('Kansas 2 East\nAuburn - 3 - East');
  await app.parseBulkImport();
  assert.deepEqual(names(app), ['Duke 1 East']);
  assert.equal(app.__els.bt.value, 'Kansas 2 East\nAuburn - 3 - East');
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /^2 line\(s\) skipped and left in the box/);
});

test('good lines are added and leave the box, the others stay in it in their order', async () => {
  const app = bulkApp('Kansas, 2, East\r\nAuburn, 17, East\r\n\r\nHouston, 1, Wset\r\nAlabama, 1, East\r\nGonzaga, 3, west');
  await app.parseBulkImport();
  assert.deepEqual(names(app), ['Duke 1 East', 'Kansas 2 East', 'Gonzaga 3 West']);
  assert.equal(app.__els.bt.value, 'Auburn, 17, East\nHouston, 1, Wset\nAlabama, 1, East');
  assert.match(app.__toasts[0], /^3 line\(s\) skipped/);
  assert.match(app.__toasts[0], /South, East, Midwest, West/);
});

test('a list where every line is good empties the box and says nothing', async () => {
  const app = bulkApp('Kansas, 2, East\nHouston, 1, West\n');
  await app.parseBulkImport();
  assert.deepEqual(names(app), ['Duke 1 East', 'Kansas 2 East', 'Houston 1 West']);
  assert.equal(app.__els.bt.value, '');
  assert.equal(app.__toasts.length, 0);
  assert.equal(app.__calls.saveState, 1);
});

test('a line for a team already in the list word for word is dropped quietly, the same list can be sent twice', async () => {
  const app = bulkApp('Duke, 1, East\nKansas, 2, East');
  await app.parseBulkImport();
  app.__els.bt.value = 'Duke, 1, East\nKansas, 2, East';
  await app.parseBulkImport();
  assert.deepEqual(names(app), ['Duke 1 East', 'Kansas 2 East']);
  assert.equal(app.__els.bt.value, '');
  assert.equal(app.__toasts.length, 0);
});

test('rows pasted from a spreadsheet (tabs between the columns) are read like comma lines', async () => {
  const app = bulkApp('Kansas\t2\tEast\nSt. John\'s\t5\tWest\nTexas A&M, 4\tSouth');
  await app.parseBulkImport();
  assert.deepEqual(names(app), ['Duke 1 East', 'Kansas 2 East', "St. John's 5 West", 'Texas A&M 4 South']);
  assert.equal(app.__els.bt.value, '');
  assert.equal(app.__toasts.length, 0);
});
