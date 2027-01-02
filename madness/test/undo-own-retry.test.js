const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Firestore runs a transaction's function again when the answer to the save did not come back, even when the save
 * had reached the server. One tap on Undo then found the draft one pick back, its own doing, and answered "The draft
 * just moved on. Check the last pick, then tap Undo again." (before the guard that says so existed, it took back a
 * second pick). The stand-in keeps what is saved and can run the function a second time. */
let pagesLoaded = false;
function draftApp(cp, { lostAnswer = false, between = null } = {}) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_undoInFlight = false');
  const picks = ['t1', 't2', 't3', 't4'];
  const order = ['a', 'b', 'b', 'a', 'a', 'b'];
  const state = {
    players: ['a', 'b'].map(id => ({ id, name: id, teamIds: picks.filter((t, i) => i < cp && order[i] === id) })),
    teams: ['t1', 't2', 't3', 't4', 't5', 't6'].map((id, i) => ({ id, name: id, seed: i + 1, region: 'South' })),
    ds: { order, cp, started: true, complete: false }
  };
  const world = { server: JSON.parse(JSON.stringify(state)), toasts: [], writes: 0, runs: 0 };
  app.roomId = 'R';
  Object.assign(app.S, JSON.parse(JSON.stringify(state)));
  app.showToast = m => world.toasts.push(m);
  app.requireAdmin = async () => true;
  app.render = () => {};
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 0 }, Timestamp: { fromDate: d => d.getTime() } } };
  const tx = {
    get: async () => ({ exists: true, data: () => ({ state: JSON.stringify(world.server) }) }),
    update: (ref, data) => { world.writes++; world.server = JSON.parse(data.state); }
  };
  app.db = {
    collection: () => ({ doc: id => ({ id }) }),
    runTransaction: async fn => {
      world.runs++;
      const first = await fn(tx);
      if (!lostAnswer) return first;
      if (between) between(world);
      world.runs++;
      return fn(tx);
    }
  };
  return { app, world };
}

test('one Undo tap, the answer is lost after the save landed: one pick back, no message', async () => {
  const { app, world } = draftApp(4, { lostAnswer: true });
  await app.undoDraft();
  assert.equal(world.runs, 2);
  assert.equal(world.server.ds.cp, 3);
  assert.equal(world.writes, 1);
  assert.deepEqual(world.toasts, []);
});

test('a pick came in after the undo landed: the second run does not take it back, and says so', async () => {
  const { app, world } = draftApp(4, { lostAnswer: true, between: w => { w.server.ds.cp = 4; w.server.players[0].teamIds.push('t5'); } });
  await app.undoDraft();
  assert.equal(world.server.ds.cp, 4);
  assert.equal(world.writes, 1);
  assert.equal(world.toasts.length, 1);
  assert.match(world.toasts[0], /moved on/);
});

test('one run: Undo takes back one pick as before, and the next tap takes back the next', async () => {
  const { app, world } = draftApp(4);
  await app.undoDraft();
  assert.equal(world.server.ds.cp, 3);
  Object.assign(app.S, JSON.parse(JSON.stringify(world.server)));
  await app.undoDraft();
  assert.equal(world.server.ds.cp, 2);
  assert.deepEqual(world.toasts, []);
});
