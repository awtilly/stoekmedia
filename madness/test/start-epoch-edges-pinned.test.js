const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The edges of "Start Draft" that no test held: the number a first draft gets, a room and a screen that carry the
 * SAME draft number, and the "you're on the clock" sound being armed again by a start (in a room and in the pool
 * kept on the phone). 80-pages.js is loaded once on top of the harness. */
let pagesLoaded = false;
function draftApp(remoteState) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const calls = { update: 0, toasts: [], written: null, saved: 0, clock: 0 };
  app.roomId = 'R';
  app.showToast = m => calls.toasts.push(m);
  app.requireAdmin = async () => true;
  app.saveState = () => { calls.saved++; };
  app.render = () => {};
  app.startDraftClock = () => { calls.clock++; };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  app.db = {
    runTransaction: async fn => fn({
      get: async () => ({ exists: true, data: () => ({ state: JSON.stringify(remoteState) }) }),
      update: (ref, data) => { calls.update++; calls.written = JSON.parse(data.state); }
    }),
    collection: () => ({ doc: () => ({}) })
  };
  return { app, calls };
}

const twoPlayers = tag => [{ id: 'a' + tag, name: 'Ann', teamIds: [] }, { id: 'b' + tag, name: 'Bob', teamIds: [] }];
const fourTeams = () => [1, 2, 3, 4].map(i => ({ id: 't' + i, name: 'T' + i, seed: i, region: 'South' }));
function screen(app, tag, ds) {
  app.S.players = twoPlayers(tag);
  app.S.teams = fourTeams();
  app.S.draftClockDuration = 0;
  app.S.ds = ds;
}

test('room: the first draft of a room that has no draft number yet is number 1', async () => {
  const { app, calls } = draftApp({ players: twoPlayers('e1'), teams: fourTeams(), ds: { started: false, order: [], cp: 0 } });
  screen(app, 'e1', { started: false, order: [], cp: 0 });
  await app.startDraft();
  assert.equal(calls.update, 1);
  assert.equal(calls.written.ds.epoch, 1, 'a missing number counts as 0, not as a draft of its own');
});

test('room: a room document with no draft part at all starts at number 1 as well', async () => {
  const { app, calls } = draftApp({ players: twoPlayers('e2'), teams: fourTeams() });
  screen(app, 'e2', { started: false, order: [], cp: 0 });
  await app.startDraft();
  assert.equal(calls.update, 1);
  assert.equal(calls.written.ds.epoch, 1);
});

test('room: one reset ahead of this screen, the new draft still gets a number of its own', async () => {
  // The room is at 5 (a reset this screen has not been shown); this screen is at 4, so its own count gives 5 too.
  const { app, calls } = draftApp({ players: twoPlayers('e3'), teams: fourTeams(), ds: { started: false, order: [], cp: 0, epoch: 5 } });
  screen(app, 'e3', { started: false, order: [], cp: 0, epoch: 4 });
  await app.startDraft();
  assert.equal(calls.update, 1);
  assert.equal(calls.written.ds.epoch, 6, 'equal to the room is not ahead of the room');
});

test('room: a room and a screen at the same number: the new draft is the next one, once', async () => {
  const { app, calls } = draftApp({ players: twoPlayers('e4'), teams: fourTeams(), ds: { started: false, order: [], cp: 0, epoch: 3 } });
  screen(app, 'e4', { started: false, order: [], cp: 0, epoch: 3 });
  await app.startDraft();
  assert.equal(calls.written.ds.epoch, 4);
});

test('room: a start arms the on-the-clock sound again', async () => {
  const { app, calls } = draftApp({ players: twoPlayers('e5'), teams: fourTeams(), ds: { started: false, order: [], cp: 0 } });
  screen(app, 'e5', { started: false, order: [], cp: 0 });
  app.eval('_beeped = true'); // the sound of the last draft's final pick has been played
  try {
    await app.startDraft();
    assert.equal(calls.update, 1);
    assert.equal(app.eval('_beeped'), false);
  } finally { app.eval('_beeped = false'); }
});

test('room: a start that was refused leaves the sound as it was', async () => {
  const { app, calls } = draftApp({ players: twoPlayers('e6').slice(0, 1), teams: fourTeams(), ds: { started: false, order: [], cp: 0 } });
  screen(app, 'e6', { started: false, order: [], cp: 0 });
  app.S.players = app.S.players.slice(0, 1);
  app.eval('_beeped = true');
  try {
    await app.startDraft();
    assert.equal(calls.update, 0);
    assert.match(calls.toasts.join('|'), /Need 2\+ players/);
    assert.equal(app.eval('_beeped'), true);
  } finally { app.eval('_beeped = false'); }
});

test('pool on this phone: a start arms the on-the-clock sound again and starts the draft here', async () => {
  const { app, calls } = draftApp(null);
  app.roomId = null;
  screen(app, 'e7', { started: false, order: [], cp: 0, epoch: 2 });
  app.eval('_beeped = true');
  try {
    await app.startDraft();
    assert.equal(calls.update, 0, 'nothing is sent to a room');
    assert.equal(app.S.ds.started, true);
    assert.equal(app.S.ds.epoch, 3);
    assert.equal(calls.saved, 1);
    assert.equal(calls.clock, 0, 'no clock without a pick time');
    assert.equal(app.eval('_beeped'), false);
  } finally { app.eval('_beeped = false'); }
});
