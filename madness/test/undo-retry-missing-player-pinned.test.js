const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Undo, run a second time by Firestore after its own save had landed (see undo-own-retry.test.js), looks at the
 * last pick of the draft to tell "my own undo" from "a new pick came in since". These tests pin what that look does
 * when the player of that pick cannot be read: removed from the pool in between, or stored without a team list.
 * The undo then answers "The draft just moved on", takes nothing back and does not end in an error. */
let pagesLoaded = false;
function draftApp(cp, between) {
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
  const world = { server: JSON.parse(JSON.stringify(state)), toasts: [], writes: 0, runs: 0, warns: 0 };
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
      await fn(tx);
      between(world);
      world.runs++;
      return fn(tx);
    }
  };
  return { app, world };
}

function movedOnNothingTaken(world, cp) {
  assert.equal(world.runs, 2);
  assert.equal(world.writes, 1, 'only the first run saves');
  assert.equal(world.server.ds.cp, cp, 'the second run takes nothing back');
  assert.equal(world.toasts.length, 1);
  assert.match(world.toasts[0], /moved on/);
  assert.doesNotMatch(world.toasts[0], /Undo failed/);
}

test('second run, the draft is back at the old position and the player of the last pick has left the pool: "moved on", nothing taken back', async () => {
  const { app, world } = draftApp(4, w => { w.server.ds.cp = 4; w.server.players = w.server.players.filter(p => p.id !== 'a'); });
  await app.undoDraft();
  movedOnNothingTaken(world, 4);
  assert.deepEqual(world.server.players.map(p => p.id), ['b']);
});

test('second run, the player of the last pick is stored without a team list: "moved on", nothing taken back', async () => {
  const { app, world } = draftApp(4, w => { w.server.ds.cp = 4; delete w.server.players[0].teamIds; });
  await app.undoDraft();
  movedOnNothingTaken(world, 4);
  assert.equal('teamIds' in world.server.players[0], false);
});

test('second run, the player of the last pick has an empty team list: "moved on", nothing taken back', async () => {
  const { app, world } = draftApp(4, w => { w.server.ds.cp = 4; w.server.players[0].teamIds = []; });
  await app.undoDraft();
  movedOnNothingTaken(world, 4);
  assert.deepEqual(world.server.players[0].teamIds, []);
});

test('second run, the same pick is the last one again (put back by hand in between): this undo is not repeated silently, it takes that pick back', async () => {
  // Back at the old position WITH the same team as the last pick is not "a new pick came in": the look lets the
  // run go on, and the run takes the pick back as a first run would (the screen showed that position).
  const { app, world } = draftApp(4, w => { w.server.ds.cp = 4; w.server.players[0].teamIds.push('t4'); });
  await app.undoDraft();
  assert.equal(world.runs, 2);
  assert.equal(world.writes, 2);
  assert.equal(world.server.ds.cp, 3);
  assert.deepEqual(world.server.players[0].teamIds, ['t1']);
  assert.deepEqual(world.toasts, []);
});
