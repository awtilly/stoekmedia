const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, the lower half of the page, read from the drawn page: the six "Points Per Round" boxes, the Final
 * Four pairing list with the pool's pairing chosen, the seed and region lists of "Add Single Team", "Clear All
 * Teams" only for a pool that has teams, the Year box, and the New Tournament button. */
let pagesLoaded = false;
function settingsApp(teams = 3) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.inviteCardHTML = () => '';
  app.S.teams = Array.from({ length: teams }, (_, i) => ({ id: 't' + i, name: 'Team ' + i, seed: i + 1, region: 'South' }));
  app.S.rp = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32 };
  app.S.year = 2027;
  app.S.ffPairs = undefined;
  return app;
}
function draw(app) {
  const c = { innerHTML: '' };
  app.renderSettings(c);
  return c.innerHTML;
}
const options = (html, id) => {
  const m = html.match(new RegExp('<select id="' + id + '"[^>]*>(.*?)</select>'));
  assert.ok(m, 'the ' + id + ' list is drawn');
  return [...m[1].matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map(x => [x[1], x[2]]);
};
function pairing(html) {
  const m = html.match(/<select style="width:190px" onchange="setFinalFourPairing\(this\.value\)">(.*?)<\/select>/);
  if (!m) return null;
  const o = [...m[1].matchAll(/<option value="(\d)" (selected)?>([^<]*)<\/option>/g)];
  assert.equal(o.map(x => x[0]).join(''), m[1], 'nothing in the list but its choices');
  return o.map(x => ({ value: x[1], chosen: x[2] !== undefined, label: x[3] }));
}

test('Points Per Round: six boxes in round order, each with the pool\'s points and its own round', () => {
  const app = settingsApp();
  app.S.rp = { 1: 2, 2: 3, 3: 5, 4: 8, 5: 13, 6: 21 };
  const boxes = [...draw(app).matchAll(/margin-bottom:4px">([^<]*)<\/div><input type="number"(?: id="rp\d")? value="([^"]*)" style="width:100%" onchange="changeScoring\((\d),this\.value\)"><\/div>/g)].map(m => [m[1], m[2], m[3]]);
  assert.deepEqual(boxes, [['Round of 64', '2', '1'], ['Round of 32', '3', '2'], ['Sweet 16', '5', '3'], ['Elite 8', '8', '4'], ['Final Four', '13', '5'], ['Championship', '21', '6']]);
});

test('Final Four pairing: three choices, the pool\'s pairing is the one chosen', () => {
  const app = settingsApp();
  const labels = ['South–East / Midwest–West', 'South–West / East–Midwest', 'South–Midwest / East–West'];
  assert.deepEqual(pairing(draw(app)), [0, 1, 2].map(i => ({ value: String(i), chosen: i === 0, label: labels[i] }))); // none set: the first
  app.S.ffPairs = [['South', 'West'], ['East', 'Midwest']];
  assert.deepEqual(pairing(draw(app)).map(o => o.chosen), [false, true, false]);
  app.S.ffPairs = [['South', 'Midwest'], ['East', 'West']];
  assert.deepEqual(pairing(draw(app)).map(o => o.chosen), [false, false, true]);
  app.S.ffPairs = [['South', 'East'], ['Midwest', 'West']];
  assert.deepEqual(pairing(draw(app)).map(o => o.chosen), [true, false, false]);
});

test('Final Four pairing is offered only once the pool has teams', () => {
  assert.equal(pairing(draw(settingsApp(0))), null);
  assert.equal(pairing(draw(settingsApp(1))).length, 3);
});

test('Add Single Team: seeds 1 to 16 and the four regions', () => {
  const html = draw(settingsApp());
  assert.deepEqual(options(html, 'ts'), Array.from({ length: 16 }, (_, i) => [String(i + 1), '#' + (i + 1)]));
  assert.deepEqual(options(html, 'tr'), [['South', 'South'], ['East', 'East'], ['Midwest', 'Midwest'], ['West', 'West']]);
  assert.match(html, /<button class="btn btn-primary" onclick="addTeam\(\)">Add<\/button>/);
  assert.match(html, /<button class="btn btn-primary btn-sm" style="margin-top:8px" onclick="parseBulkImport\(\)">Import<\/button>/);
  // The same lists for a pool with no teams yet.
  assert.equal(options(draw(settingsApp(0)), 'ts').length, 16);
  assert.equal(options(draw(settingsApp(0)), 'tr').length, 4);
});

test('"Clear All Teams" is drawn only for a pool that has teams', () => {
  const button = /<button class="btn btn-danger btn-sm" onclick="clearAllTeams\(\)">Clear All Teams<\/button>/;
  assert.doesNotMatch(draw(settingsApp(0)), /clearAllTeams|Clear All Teams/);
  assert.match(draw(settingsApp(1)), button);
  assert.match(draw(settingsApp(64)), button);
});

test('the Year box and the import button carry the pool\'s year', () => {
  const app = settingsApp(0);
  app.S.year = 2031;
  const html = draw(app);
  assert.match(html, /<div style="font-size:13px;color:var\(--g500\)">Auto-detected: 2031<\/div>/);
  assert.match(html, /<input type="number"(?: id="yr")? value="2031" style="width:90px" onchange="changeYear\(this\.value\)">/);
  assert.match(html, /<button class="btn btn-primary" id="ncaa-import-btn">Import 2031 Tournament Teams<\/button>/);
  assert.match(html, /Import or add tournament teams \(0\/64 loaded\)\./);
});

test('Danger Zone: the New Tournament button, last on the page', () => {
  const html = draw(settingsApp());
  assert.match(html, /<button class="btn btn-danger btn-sm" onclick="resetAll\(\)">New Tournament<\/button>\s*<\/div><\/div>$/);
  assert.equal((html.match(/onclick="resetAll\(\)"/g) || []).length, 1);
});
