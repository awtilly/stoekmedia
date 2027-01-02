// The pick clock is counted against the server's time: noteServerTime() in js/80-pages.js learns how far this
// phone's clock is off from the save time of each pool update as it arrives. An update that arrives LATE (the
// phone was locked, or had no signal, when it was saved) used to be read as "this phone's clock is that much
// fast": a player who opened the phone 45 seconds into their own turn saw a full clock, and their phone would
// have made the automatic pick 45 seconds after everybody else's clock reached zero.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const docHandlers = {};
const winHandlers = {};
let pagesLoaded = false;
function clockApp(ds, el) {
  const app = createApp({ phase: 'draft', ds });
  app.window = { addEventListener(type, fn) { if (!pagesLoaded) winHandlers[type] = fn; } };
  app.document = {
    visibilityState: 'visible',
    addEventListener(type, fn) { if (!pagesLoaded) docHandlers[type] = fn; },
    querySelector() { return null; },
    getElementById: id => (id === 'draft-timer' ? (el || null) : null)
  };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => 'p2';
  vm.runInThisContext('adminUnlocked = false');
  app.playTimerBeep = () => {};
  app.triggerHaptic = () => {};
  app.autoPickHighestSeed = () => {};
  // A new pool: the next update only sets the starting point, and nothing is known about this phone's clock.
  vm.runInThisContext('_serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
function snap(updatedAtMs) {
  return { exists: true, metadata: { hasPendingWrites: false, fromCache: false }, data: () => ({ state: '{}', updatedAt: { toMillis: () => updatedAtMs } }) };
}
const offsetMs = () => vm.runInThisContext('_serverOffsetMs');
const setRoom = code => vm.runInThisContext('roomId = ' + JSON.stringify(code));
const T0 = 1800000000000;
const TWO_MINUTES = 120000;

function withClock(fn) {
  const realNow = Date.now;
  let now = T0;
  Date.now = () => now;
  try { fn(ms => { now = ms; }); } finally { Date.now = realNow; setRoom(null); }
}
function draft(deadline) {
  return { order: ['p1', 'p2'], cp: 1, started: true, complete: false, pickDeadline: deadline, timerPaused: false, timerDuration: 120 };
}

test('a pick that reaches a phone 45 seconds late does not give its pick clock 45 seconds more', () => withClock(setNow => {
  const el = { textContent: '', className: '' };
  const pickSavedAt = T0 + 60000;
  const app = clockApp(draft(pickSavedAt + TWO_MINUTES), el);
  setRoom('WAKE1');
  app.noteServerTime(snap(T0 - 3600000));   // the pool as found on opening it
  setNow(T0 + 10000);
  app.noteServerTime(snap(T0 + 10000));     // an update seen as it happened: this phone's clock is right
  assert.equal(offsetMs(), 0);
  setNow(pickSavedAt + 45000);              // locked meanwhile; the pick before this player's turn arrives now
  app.noteServerTime(snap(pickSavedAt));
  assert.equal(offsetMs(), 0, 'the late update says nothing about the clock');
  app.updateDraftClock();
  assert.equal(el.textContent, '1:15', 'the time really left, not a full clock');
}));

test('the first update after the page was hidden only moves the starting point', () => withClock(setNow => {
  const el = { textContent: '', className: '' };
  const pickSavedAt = T0 + 60000;
  const app = clockApp(draft(pickSavedAt + TWO_MINUTES), el);
  setRoom('WAKE2');
  app.noteServerTime(snap(T0 - 3600000));   // opened before the draft, nothing measured yet
  assert.equal(typeof docHandlers.visibilitychange, 'function', 'the page listens for being hidden');
  app.document.visibilityState = 'hidden';
  docHandlers.visibilitychange();
  app.document.visibilityState = 'visible';
  docHandlers.visibilitychange();
  setNow(pickSavedAt + 45000);
  app.noteServerTime(snap(pickSavedAt));
  assert.equal(offsetMs(), 0);
  app.updateDraftClock();
  assert.equal(el.textContent, '1:15');
  setNow(pickSavedAt + 50000);
  app.noteServerTime(snap(pickSavedAt + 50000 - 3000));   // the next one is seen as it happens: 3 s fast
  assert.equal(offsetMs(), -3000, 'measuring goes on with the update after');
}));

test('coming back to the front alone does not throw a reading away', () => withClock(setNow => {
  const app = clockApp(draft(null));
  setRoom('WAKE3');
  app.noteServerTime(snap(T0 - 3600000));
  app.document.visibilityState = 'visible';
  docHandlers.visibilitychange();
  setNow(T0 + 5000);
  app.noteServerTime(snap(T0 + 5000 - 800));
  assert.equal(offsetMs(), -800);
}));

test('the first update after the connection dropped only moves the starting point', () => withClock(setNow => {
  const app = clockApp(draft(null));
  setRoom('WAKE4');
  app.noteServerTime(snap(T0 - 3600000));
  assert.equal(typeof winHandlers.offline, 'function', 'the page listens for the connection dropping');
  winHandlers.offline();
  setNow(T0 + 90000);
  app.noteServerTime(snap(T0 + 20000));     // saved 70 seconds before it got here
  assert.equal(offsetMs(), 0);
  setNow(T0 + 95000);
  app.noteServerTime(snap(T0 + 20000));     // the same update again: still nothing to measure
  assert.equal(offsetMs(), 0);
  setNow(T0 + 100000);
  app.noteServerTime(snap(T0 + 100000 + 400));
  assert.equal(offsetMs(), 400);
}));

test('one late update between two timely ones leaves no trace, a second late one neither', () => withClock(setNow => {
  const app = clockApp(draft(null));
  setRoom('WAKE5');
  app.noteServerTime(snap(T0 - 3600000));
  setNow(T0 + 1000);  app.noteServerTime(snap(T0 + 1000));
  setNow(T0 + 80000); app.noteServerTime(snap(T0 + 30000));     // 50 s late
  assert.equal(offsetMs(), 0);
  setNow(T0 + 90000); app.noteServerTime(snap(T0 + 90000 - 100));
  assert.equal(offsetMs(), -100);
  setNow(T0 + 190000); app.noteServerTime(snap(T0 + 140000));   // 50 s late again, after a timely one
  assert.equal(offsetMs(), -100, 'two late updates with a timely one between them are two single ones');
  setNow(T0 + 290000); app.noteServerTime(snap(T0 + 200000));   // 90 s late: does not agree with the 50
  assert.equal(offsetMs(), -100);
}));

test('a phone whose clock was really set forward is believed at the second reading that says so', () => withClock(setNow => {
  const app = clockApp(draft(null));
  setRoom('WAKE6');
  app.noteServerTime(snap(T0 - 3600000));
  setNow(T0 + 1000);  app.noteServerTime(snap(T0 + 1000));
  assert.equal(offsetMs(), 0);
  // the phone's clock jumps a minute ahead: every reading is now a minute low
  setNow(T0 + 70000); app.noteServerTime(snap(T0 + 10000));
  assert.equal(offsetMs(), 0, 'one low reading could be a late delivery');
  setNow(T0 + 80000); app.noteServerTime(snap(T0 + 20000 - 300));
  assert.equal(offsetMs(), -60300, 'two in a row that agree are the clock');
}));

test('small differences are taken as they come, and a higher reading at once', () => withClock(setNow => {
  const app = clockApp(draft(null));
  setRoom('WAKE7');
  app.noteServerTime(snap(T0 - 3600000));
  setNow(T0 + 1000); app.noteServerTime(snap(T0 + 1000));
  setNow(T0 + 5000); app.noteServerTime(snap(T0 + 5000 - 2000));    // two seconds lower: ordinary delivery time
  assert.equal(offsetMs(), -2000);
  setNow(T0 + 9000); app.noteServerTime(snap(T0 + 9000 - 4001));    // one millisecond more than two seconds lower
  assert.equal(offsetMs(), -2000);
  setNow(T0 + 12000); app.noteServerTime(snap(T0 + 12000 + 30000)); // higher: a late delivery cannot do that
  assert.equal(offsetMs(), 30000);
}));

test('in a pool just opened the first measured reading is believed, however low', () => withClock(setNow => {
  const app = clockApp(draft(null));
  setRoom('WAKE8');
  app.noteServerTime(snap(T0 - 3600000));
  setNow(T0 + 1000); app.noteServerTime(snap(T0 + 1000));
  setRoom('WAKE9');                          // another pool: what was known is measured afresh
  setNow(T0 + 2000); app.noteServerTime(snap(T0 - 7200000));
  setNow(T0 + 3000); app.noteServerTime(snap(T0 + 3000 - 40000));   // this phone is 40 s fast after all
  assert.equal(offsetMs(), -40000);
}));
