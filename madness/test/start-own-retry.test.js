const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Firestore runs a transaction's function again when the answer to the save did not come back, even when the save
 * had reached the server. Start Draft then found the draft it had just started and said "The draft was already
 * started on another device". The stand-in keeps what is saved and can run the function a second time. */
let pagesLoaded = false;
function draftApp({ lostAnswer = false, between = null } = {}) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const lobby = {
    players: [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }],
    teams: [1, 2, 3, 4].map(i => ({ id: 't' + i, name: 'T' + i, seed: i, region: 'South' })),
    ds: { order: [], cp: 0, started: false, complete: false }
  };
  const world = { server: JSON.parse(JSON.stringify(lobby)), toasts: [], writes: 0, runs: 0 };
  app.roomId = 'R';
  Object.assign(app.S, JSON.parse(JSON.stringify(lobby)));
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

test('Start Draft, the answer is lost after the save landed: started once, no "another device" message', async () => {
  const { app, world } = draftApp({ lostAnswer: true });
  await app.startDraft();
  assert.equal(world.runs, 2);
  assert.equal(world.writes, 1);
  assert.equal(world.server.ds.started, true);
  assert.deepEqual(world.toasts, []);
});

test('another device really started the draft first: still told', async () => {
  const { app, world } = draftApp();
  world.server.ds = { order: ['b', 'a', 'a', 'b'], cp: 1, started: true, complete: false };
  await app.startDraft();
  assert.equal(world.writes, 0);
  assert.match(world.toasts[0], /already started on another device/);
});

test('the start landed, then the draft was reset and started again elsewhere in another order: told', async () => {
  const { app, world } = draftApp({ lostAnswer: true, between: w => { w.server.ds = { order: ['x', 'y'], cp: 0, started: true, complete: false }; } });
  await app.startDraft();
  assert.equal(world.writes, 1);
  assert.match(world.toasts[0], /already started on another device/);
});
