const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Undo last pick" in a pool marks itself as being written (_undoInFlight) before it asks the server. Two taps are
 * two separate events: the second one arrives while the first is waiting for the server, and it is that mark which
 * turns it away, without a second request and without a message. The older double-tap tests start both taps in the
 * same instant, before either has set the mark, so they pass on the "draft just moved on" refusal alone and did
 * not notice the mark never being set. Here the first undo is held at the server until the second tap is over. */
let pagesLoaded = false;
function undoApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_undoInFlight = false');
  app.roomId = 'R';
  app.requireAdmin = async () => true;
  const toasts = [];
  app.showToast = m => toasts.push(m);
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  const srv = { state: JSON.stringify({
    players: [{ id: 'a', name: 'Ann', teamIds: ['t1', 't4'] }, { id: 'b', name: 'Bob', teamIds: ['t2', 't3'] }],
    teams: [1, 2, 3, 4].map(i => ({ id: 't' + i, name: 'T' + i, seed: i, region: 'South' })),
    ds: { started: true, complete: true, cp: 4, order: ['a', 'b', 'b', 'a'] }
  }) };
  const world = { app, toasts, asked: 0, room: () => JSON.parse(srv.state), release: null, fail: null };
  app.db = {
    runTransaction: async fn => {
      world.asked++;
      if (world.asked === 1) await new Promise(res => { world.release = res; });   // the first undo waits at the server
      if (world.fail) throw world.fail;
      return fn({ get: async () => ({ exists: true, data: () => ({ state: srv.state }) }), update: (ref, data) => { srv.state = data.state; } });
    },
    collection: () => ({ doc: () => ({}) })
  };
  app.S.ds = { started: true, complete: true, cp: 4, order: ['a', 'b', 'b', 'a'] };
  return world;
}
const tick = () => new Promise(res => setImmediate(res));
async function untilAsked(world) { for (let i = 0; i < 20 && !world.release; i++) await tick(); assert.ok(world.release, 'the first undo is at the server'); }

test('a second tap while the first undo is at the server asks nothing and says nothing', async () => {
  const world = undoApp();
  const first = world.app.undoDraft();
  await untilAsked(world);
  await world.app.undoDraft();                       // the second tap, a moment later
  assert.equal(world.asked, 1, 'no second request');
  assert.deepEqual(world.toasts, [], 'and no message');
  world.release();
  await first;
  assert.equal(world.asked, 1);
  assert.equal(world.room().ds.cp, 3, 'one pick taken back');
  assert.deepEqual(world.room().players.map(p => p.teamIds), [['t1'], ['t2', 't3']]);
  assert.deepEqual(world.toasts, []);
});

test('once the first undo is through, the next tap is taken again', async () => {
  const world = undoApp();
  const first = world.app.undoDraft();
  await untilAsked(world);
  await world.app.undoDraft();
  world.release();
  await first;
  world.app.S.ds.cp = 3;                             // the room's update has arrived
  await world.app.undoDraft();
  assert.equal(world.asked, 2);
  assert.equal(world.room().ds.cp, 2);
  assert.deepEqual(world.toasts, []);
});

test('a second tap while the first undo is failing on the connection adds no second message', async () => {
  const world = undoApp();
  world.fail = new Error('unavailable');
  const warn = console.warn; console.warn = () => {};
  try {
    const first = world.app.undoDraft();
    await untilAsked(world);
    await world.app.undoDraft();
    assert.equal(world.asked, 1);
    assert.deepEqual(world.toasts, []);
    world.release();
    await first;
  } finally { console.warn = warn; }
  assert.equal(world.toasts.length, 1, 'one message, for the one undo that was sent');
  assert.match(world.toasts[0], /Undo failed/);
  assert.equal(world.room().ds.cp, 4, 'nothing taken back');
  world.fail = null;
  await world.app.undoDraft();                       // and the tap after that is taken
  assert.equal(world.asked, 2);
  assert.equal(world.room().ds.cp, 3);
});
