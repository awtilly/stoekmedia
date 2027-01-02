const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');
const { createApp, makeTeams } = require('./_harness');

/* "Import from NCAA.com" disables its button while the bracket downloads, but only on the element: any redraw
 * (somebody joins the pool) draws the button enabled again. A second tap then started a second import, with no
 * "replace the teams?" question because the first had not landed yet, and its teams, with new ids, replaced the
 * first import's a moment after every phone had been given those. */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } }; // a redraw: the old button is gone
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_importInFlight = false');
  const toasts = [];
  app.showToast = m => toasts.push(m);
  app.render = () => {};
  app.roomId = 'POOLA';
  app.requireAdmin = async () => true;
  app.S.year = app.eval('tournamentYear()');
  app.S.teams = [];
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }];
  app.appConfirm = async () => true;
  const gates = [];
  const fn = () => new Promise((res, rej) => gates.push({ res: () => res(makeTeams()), rej }));
  app.ncaa.fetchTournamentTeams = fn;
  app.ncaa.fetchBracket = async () => ({ __teams: await fn() });
  app.ncaa.tournamentTeams = data => data.__teams;
  return { app, toasts, gates };
}
const tick = () => new Promise(r => setImmediate(r));

test('a second tap while the bracket downloads starts no second import', async () => {
  const { app, toasts, gates } = pagesApp();
  const first = app.importFromNCAA();
  await tick();
  const second = app.importFromNCAA();
  await tick();
  const downloads = gates.length;
  gates[0].res(); await first;
  const ids = app.S.teams.map(t => t.id);
  if (gates[1]) gates[1].res();
  await second;
  assert.equal(downloads, 1, 'one download');
  assert.match(toasts.join('|'), /Still fetching the bracket/);
  assert.ok(ids.length >= 64);
  assert.deepEqual(app.S.teams.map(t => t.id), ids, 'the imported teams keep their ids');
  assert.equal(app.__calls.saveState, 1);
});

test('after an import has ended, the next one runs', async () => {
  const { app, gates } = pagesApp();
  const first = app.importFromNCAA();
  await tick(); gates[0].res(); await first;
  const second = app.importFromNCAA();
  await tick();
  assert.equal(gates.length, 2);
  gates[1].res(); await second;
  assert.equal(app.__calls.saveState, 2);
});

test('after a download that failed, the next tap tries again', async () => {
  const { app, gates } = pagesApp();
  const err = console.error; console.error = () => {};
  try {
    const first = app.importFromNCAA();
    await tick(); gates[0].rej(new Error('offline')); await first;
  } finally { console.error = err; }
  const second = app.importFromNCAA();
  await tick();
  assert.equal(gates.length, 2, 'not blocked for good');
  gates[1].res(); await second;
  assert.ok(app.S.teams.length >= 64);
});
