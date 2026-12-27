const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, "check play-ins". The app also checks by itself, and after a check that got an answer it waits before
 * asking again. A tap on the button must not fall into that wait: the commissioner taps it because the First Four
 * game has just ended. checkPlayIns() takes the wait off first. The other tests of the button start with no wait
 * armed, so they would not notice that line going missing: the tap would ask nothing and say "not final yet". */
let pagesLoaded = false;
function playInApp() {
  const app = createApp();
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.render = () => {};
  app.requireAdmin = async () => true;
  app.S.teams = [{ id: 'pi', name: 'UMBC / Howard', seed: 16, region: 'South', playIn: true, playInResolved: false,
    playInTeams: [{ name: 'UMBC', ncaaId: 'umbc' }, { name: 'Howard', ncaaId: 'howard' }] }];
  vm.runInThisContext('_lastAutoResolve = 0');
  const world = { app, fetches: 0 };
  app.fetch = async () => { world.fetches++; return { ok: true, status: 200, json: async () => ({ championships: [{ games: [] }] }) }; };
  return world;
}
const lastToast = (app) => app.__calls.toasts[app.__calls.toasts.length - 1];

test('a tap on "check play-ins" right after the app checked by itself asks again', async () => {
  const world = playInApp();
  await world.app.autoResolvePlayIns();              // the app's own check: answered, game not final, the wait is armed
  assert.equal(world.fetches, 1);
  await world.app.autoResolvePlayIns();              // control: the app's next own check does wait
  assert.equal(world.fetches, 1, 'the wait is armed');
  await world.app.checkPlayIns();                    // the commissioner taps the button
  assert.equal(world.fetches, 2, 'the tap asks again');
  assert.match(lastToast(world.app), /1 play-in game not final yet/);
});

test('two taps one after the other each ask', async () => {
  const world = playInApp();
  await world.app.checkPlayIns();
  await world.app.checkPlayIns();
  assert.equal(world.fetches, 2);
});

test('after a tap that got an answer, the app\'s own check waits again', async () => {
  const world = playInApp();
  await world.app.checkPlayIns();
  assert.equal(world.fetches, 1);
  await world.app.autoResolvePlayIns();
  assert.equal(world.fetches, 1, 'the tap armed the wait like any answered check');
});
