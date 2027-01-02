const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Check Play-in Results" when the check itself breaks (not "could not reach NCAA.com", which has its own message):
 * the commissioner is told "Check failed." and nothing is left hanging. And the button is the commissioner's:
 * with the admin check failed nothing is looked up. No test reached the first; found by listing the lines the whole
 * suite never runs. No app code changes with this file. */
let pagesLoaded = false;
function playInApp(adminAnswer) {
  const app = createApp();
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.render = () => { app.__calls.render++; };
  app.requireAdmin = async () => adminAnswer;
  app.S.teams = [{ id: 'pi', name: 'UMBC / Howard', seed: 16, region: 'South', playIn: true, playInResolved: false,
    playInTeams: [{ name: 'UMBC', ncaaId: 'umbc' }, { name: 'Howard', ncaaId: 'howard' }] }];
  app.toasts = [];
  app.showToast = text => { app.toasts.push(text); };
  app.checks = 0;
  return app;
}

test('checkPlayIns: a check that breaks says "Check failed." and ends', async () => {
  const app = playInApp(true);
  app.autoResolvePlayIns = async () => { app.checks++; throw new Error('unexpected bracket shape'); };
  await app.checkPlayIns();
  assert.equal(app.checks, 1);
  assert.equal(app.toasts[app.toasts.length - 1], 'Check failed.');
  assert.equal(app.S.teams[0].playInResolved, false);
});

test('checkPlayIns: with the admin check failed nothing is looked up and nothing is said', async () => {
  const app = playInApp(false);
  app.autoResolvePlayIns = async () => { app.checks++; };
  await app.checkPlayIns();
  assert.equal(app.checks, 0);
  assert.deepEqual(app.toasts, []);
});

test('checkPlayIns: no open play-in slot: nothing is looked up', async () => {
  const app = playInApp(true);
  app.S.teams[0].playInResolved = true;
  app.autoResolvePlayIns = async () => { app.checks++; };
  await app.checkPlayIns();
  assert.equal(app.checks, 0);
  assert.equal(app.toasts.length, 1);
});
