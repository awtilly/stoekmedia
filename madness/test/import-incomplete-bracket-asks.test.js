const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Import from NCAA.com" when the bracket that comes back is not whole (fewer than 64 slots, or a region short):
 * the commissioner is told how many slots each region has and asked whether to import it anyway. No test reached
 * that question (found by listing the lines the whole suite never runs). "No" must leave the pool as it was and
 * the button usable; "yes" imports what there is. No app code changes with this file. */
let pagesLoaded = false;
function importApp(teams, answers) {
  const app = createApp();
  const btn = { textContent: 'Import from NCAA.com', disabled: false };
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'ncaa-import-btn' ? btn : null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.render = () => { app.__calls.render++; };
  app.requireAdmin = async () => true;
  app.S.year = app.eval('tournamentYear()');
  app.S.teams = [];
  app.S.players = [];
  app.asked = [];
  const queue = answers.slice();
  app.appConfirm = async text => { app.asked.push(text); return queue.shift(); };
  const real = { fetchBracket: app.ncaa.fetchBracket, tournamentTeams: app.ncaa.tournamentTeams, finalFourPairs: app.ncaa.finalFourPairs };
  app.ncaa.fetchBracket = async () => ({ championships: [{}] });
  app.ncaa.tournamentTeams = () => teams;
  app.ncaa.finalFourPairs = () => null;
  const done = () => { Object.assign(app.ncaa, real); };
  return { app, btn, done };
}
const region = name => Array.from({ length: 16 }, (_, i) => ({ name: name + ' ' + (i + 1), seed: i + 1, region: name, abbr: name[0] + (i + 1), ncaaId: name + '-' + (i + 1) }));
const THREE = () => region('South').concat(region('East'), region('Midwest'));
const FOUR = () => THREE().concat(region('West'));

test('an incomplete bracket: the question names the missing region, and "no" imports nothing', async () => {
  const { app, btn, done } = importApp(THREE(), [false]);
  try {
    await app.importFromNCAA();
    assert.equal(app.asked.length, 1);
    assert.match(app.asked[0], /incomplete bracket \(48\/64 slots\)/);
    assert.match(app.asked[0], /West: 0\/16/);
    assert.match(app.asked[0], /South: 16\/16/);
    assert.equal(app.S.teams.length, 0);
    assert.equal(app.__calls.saveState, 0);
    assert.equal(btn.disabled, false, 'the button is usable again');
    assert.equal(btn.textContent, 'Import from NCAA.com');
  } finally { done(); }
});

test('an incomplete bracket and "yes": what there is gets imported', async () => {
  const { app, done } = importApp(THREE(), [true]);
  try {
    await app.importFromNCAA();
    assert.equal(app.asked.length, 1);
    assert.equal(app.S.teams.length, 48);
    assert.equal(app.__calls.saveState, 1);
  } finally { done(); }
});

test('a region one team short counts as incomplete too', async () => {
  const { app, done } = importApp(FOUR().slice(0, 63), [false]);
  try {
    await app.importFromNCAA();
    assert.equal(app.asked.length, 1);
    assert.match(app.asked[0], /63\/64 slots/);
    assert.match(app.asked[0], /West: 15\/16/);
    assert.equal(app.S.teams.length, 0);
  } finally { done(); }
});

test('a whole bracket is imported without that question', async () => {
  const { app, done } = importApp(FOUR(), []);
  try {
    await app.importFromNCAA();
    assert.deepEqual(app.asked, []);
    assert.equal(app.S.teams.length, 64);
  } finally { done(); }
});
