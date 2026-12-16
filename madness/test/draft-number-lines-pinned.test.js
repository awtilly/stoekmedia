const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Undo and Reset take a draft BACKWARDS. Each gives the draft a number one above the one it had, and that number is
 * what lets every phone prefer the undone / reset draft over an older save still on its way. No test said what the
 * number is after an Undo, or what else a Reset writes besides "not started": a line-by-line check (change one
 * operator or one number, see whether any test notices) found those lines free to change. These tests pin them. */
let pagesLoaded = false;
function draftApp(remoteState) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const calls = { update: 0, toasts: [], written: null, saved: 0 };
  app.roomId = remoteState ? 'R' : null;
  app.showToast = m => calls.toasts.push(m);
  app.requireAdmin = async () => true;
  app.appConfirm = async () => true;
  app.saveState = () => { calls.saved++; };
  app.render = () => {};
  app.stopDraftClock = () => {};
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
// Two players, snake order a b b a; `cp` picks made. `extra` goes into ds (the draft number, the clock).
const running = (cp, extra) => ({
  players: [{ id: 'a', name: 'A', teamIds: cp > 0 ? ['t1'] : [] }, { id: 'b', name: 'B', teamIds: cp > 1 ? ['t2'] : [] }],
  teams: ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id, seed: i + 1, region: 'South' })),
  ds: Object.assign({ order: ['a', 'b', 'b', 'a'], cp, started: true, complete: false }, extra || {}),
  ub: true
});
const roomAndPhone = (cp, extra) => {
  const made = draftApp(running(cp, extra));
  Object.assign(made.app.S, running(cp, extra));
  return made;
};
const phoneOnly = (cp, extra) => {
  const made = draftApp(null);
  Object.assign(made.app.S, running(cp, extra));
  return made;
};

test('room: an Undo gives the draft the next number, exactly one above the room', async () => {
  const { app, calls } = roomAndPhone(2, { epoch: 4 });
  await app.undoDraft();
  assert.equal(calls.update, 1, calls.toasts.join(' | '));
  assert.equal(calls.written.ds.epoch, 5);
  assert.equal(calls.written.ds.cp, 1);
  assert.deepEqual(calls.written.players.map(p => p.teamIds), [['t1'], []]);
});

test('room: an Undo in a draft that has no number yet gives it number 1', async () => {
  const { app, calls } = roomAndPhone(2);
  await app.undoDraft();
  assert.equal(calls.update, 1, calls.toasts.join(' | '));
  assert.equal(calls.written.ds.epoch, 1);
});

test('room: an Undo with a pick clock starts a full clock, not paused; without a clock it writes none', async () => {
  const withClock = roomAndPhone(2, { epoch: 1, timerDuration: 60, timerPaused: true, pausedRemaining: 12000, pickDeadline: null });
  const before = Date.now();
  await withClock.app.undoDraft();
  const w = withClock.calls.written.ds;
  assert.equal(w.timerPaused, false);
  assert.equal(w.pausedRemaining, null);
  assert.ok(Math.abs(w.pickDeadline - (before + 60000)) < 5000, 'one full clock from now: ' + (w.pickDeadline - before));

  const noClock = roomAndPhone(2, { epoch: 1, timerDuration: 0 });
  await noClock.app.undoDraft();
  assert.equal(noClock.calls.update, 1, noClock.calls.toasts.join(' | '));
  assert.ok(!noClock.calls.written.ds.pickDeadline, 'no deadline without a clock');
});

test('pool kept on the phone: an Undo gives the draft the next number, exactly one above', async () => {
  const numbered = phoneOnly(2, { epoch: 4 });
  await numbered.app.undoDraft();
  assert.equal(numbered.app.S.ds.epoch, 5);
  assert.equal(numbered.app.S.ds.cp, 1);
  assert.equal(numbered.calls.saved, 1);

  const fresh = phoneOnly(2);
  await fresh.app.undoDraft();
  assert.equal(fresh.app.S.ds.epoch, 1);
});

test('room: a Reset writes an empty draft: no order, no pick made, not started, not complete', async () => {
  const room = running(2, { epoch: 1 }); room.ds.complete = true; room.ds.cp = 4;
  const { app, calls } = draftApp(room);
  Object.assign(app.S, JSON.parse(JSON.stringify(room)));
  await app.resetDraft();
  assert.equal(calls.update, 1, calls.toasts.join(' | '));
  assert.deepEqual(calls.written.ds, { order: [], cp: 0, started: false, complete: false, epoch: 2 });
});

test('room: a Reset of a draft that has no number yet, on the phone or in the room, gives it number 1', async () => {
  const { app, calls } = roomAndPhone(2);
  await app.resetDraft();
  assert.equal(calls.update, 1, calls.toasts.join(' | '));
  assert.equal(calls.written.ds.epoch, 1);
});

test('room: a Reset is numbered above the phone too, when the phone is ahead of the room', async () => {
  const { app, calls } = draftApp(running(2, { epoch: 2 }));
  Object.assign(app.S, running(2, { epoch: 5 }));
  await app.resetDraft();
  assert.equal(calls.update, 1, calls.toasts.join(' | '));
  assert.equal(calls.written.ds.epoch, 6);
});

test('pool kept on the phone: a Reset gives the draft the next number, exactly one above', async () => {
  const numbered = phoneOnly(2, { epoch: 3 });
  await numbered.app.resetDraft();
  assert.deepEqual(JSON.parse(JSON.stringify(numbered.app.S.ds)), { order: [], cp: 0, started: false, complete: false, epoch: 4 });
  assert.deepEqual(numbered.app.S.players.map(p => p.teamIds.length), [0, 0]);

  const fresh = phoneOnly(2);
  await fresh.app.resetDraft();
  assert.equal(fresh.app.S.ds.epoch, 1);
});
