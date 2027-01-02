// The pick clock is counted against the server's time; noteServerTime() in js/80-pages.js learns how far this
// phone's clock is off. A difference of more than five minutes was never believed, so a phone whose clock is
// set, say, six minutes ahead counted against its own time: it made the automatic pick the moment a turn began,
// and a phone set six minutes back saved deadlines that had already passed on every other phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

let pagesLoaded = false;
function clockApp(ds, el) {
  const app = createApp({ phase: 'draft', ds });
  app.window = { addEventListener() {} };
  app.document = { visibilityState: 'visible', addEventListener() {}, querySelector() { return null; }, getElementById: id => (id === 'draft-timer' ? (el || null) : null) };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.playTimerBeep = () => {};
  app.triggerHaptic = () => {};
  vm.runInThisContext('adminUnlocked = false; _serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
function snap(updatedAtMs) {
  return { exists: true, metadata: { hasPendingWrites: false, fromCache: false }, data: () => ({ state: '{}', updatedAt: { toMillis: () => updatedAtMs } }) };
}
const offsetMs = () => vm.runInThisContext('_serverOffsetMs');
const setRoom = code => vm.runInThisContext('roomId = ' + JSON.stringify(code));
const T0 = 1800000000000;
const SIX_MINUTES = 6 * 60000;

/* `ahead` = how far this phone's clock is ahead of the true time (negative: behind). setTrue() moves the true time. */
function withPhone(ahead, fn) {
  const realNow = Date.now;
  let trueNow = T0;
  Date.now = () => trueNow + ahead;
  try { fn(ms => { trueNow = ms; }); } finally { Date.now = realNow; setRoom(null); vm.runInThisContext('adminUnlocked = false'); }
}
function draft(deadline) {
  return { order: ['p1', 'p2'], cp: 1, started: true, complete: false, pickDeadline: deadline, timerPaused: false, timerDuration: 120 };
}

test('a phone six minutes ahead: after two updates its clock is right and no automatic pick is made as the turn begins', () => withPhone(SIX_MINUTES, setTrue => {
  const el = { textContent: '', className: '' };
  const app = clockApp(draft(T0 + 5000 + 120000), el);   // the pick before was saved at T0 + 5 s by a phone with a right clock
  setRoom('FAR1');
  app.getMyPlayerId = () => 'p2';                         // the player on the clock
  let auto = 0;
  app.autoPickHighestSeed = () => { auto++; };
  app.noteServerTime(snap(T0 - 3600000));
  setTrue(T0 + 2000); app.noteServerTime(snap(T0 + 2000));
  assert.equal(offsetMs(), 0, 'one reading that far off could be a late update');
  setTrue(T0 + 5000); app.noteServerTime(snap(T0 + 5000));
  assert.equal(offsetMs(), -SIX_MINUTES, 'two that agree are this phone\'s clock');
  app.updateDraftClock();
  assert.equal(el.textContent, '2:00');
  assert.equal(auto, 0);
  setTrue(T0 + 5000 + 120000); app.updateDraftClock();
  assert.equal(auto, 1, 'the automatic pick comes when the two minutes are over');
}));

test('a phone six minutes behind: the deadline it saves with a pick is two minutes away, not four minutes ago', () => withPhone(-SIX_MINUTES, setTrue => {
  const app = clockApp(draft(null));
  setRoom('FAR2');
  app.noteServerTime(snap(T0 - 3600000));
  setTrue(T0 + 2000); app.noteServerTime(snap(T0 + 2000));
  setTrue(T0 + 5000); app.noteServerTime(snap(T0 + 5000));
  assert.equal(offsetMs(), SIX_MINUTES);
  assert.equal(app.serverNow(), T0 + 5000, 'what this phone takes for the server\'s time is the true time');
}));

test('one reading more than five minutes off is still not believed, and two that do not agree neither', () => withPhone(0, setTrue => {
  const app = clockApp(draft(null));
  setRoom('FAR3');
  app.noteServerTime(snap(T0 - 3600000));
  setTrue(T0 + 400000); app.noteServerTime(snap(T0 + 10000));     // six and a half minutes late
  assert.equal(offsetMs(), 0);
  setTrue(T0 + 800000); app.noteServerTime(snap(T0 + 420000));    // six minutes twenty late: does not agree
  assert.equal(offsetMs(), 0);
  setTrue(T0 + 801000); app.noteServerTime(snap(T0 + 801000 - 200)); // a timely one
  assert.equal(offsetMs(), -200);
  setTrue(T0 + 1300000); app.noteServerTime(snap(T0 + 920000));   // six minutes twenty late again, after a timely one
  assert.equal(offsetMs(), -200, 'the timely reading between them made it a first one again');
}));

test('once believed, readings close to it are taken one by one, and a corrected clock is followed at once', () => withPhone(SIX_MINUTES, setTrue => {
  const app = clockApp(draft(null));
  setRoom('FAR4');
  app.noteServerTime(snap(T0 - 3600000));
  setTrue(T0 + 2000); app.noteServerTime(snap(T0 + 2000 - 100));
  setTrue(T0 + 5000); app.noteServerTime(snap(T0 + 5000 - 300));
  assert.equal(offsetMs(), -SIX_MINUTES - 300);
  setTrue(T0 + 9000); app.noteServerTime(snap(T0 + 9000 - 1200));
  assert.equal(offsetMs(), -SIX_MINUTES - 1200, 'a single reading near the believed one');
  setTrue(T0 + 12000); app.noteServerTime(snap(T0 + 12000 + SIX_MINUTES - 150)); // reads as if the clock were right again
  assert.equal(offsetMs(), -150, 'higher and within five minutes: at once');
}));

test('exactly five minutes is believed at the first reading, as before', () => withPhone(-5 * 60000, setTrue => {
  const app = clockApp(draft(null));
  setRoom('FAR5');
  app.noteServerTime(snap(T0 - 3600000));
  setTrue(T0 + 2000); app.noteServerTime(snap(T0 + 2000));
  assert.equal(offsetMs(), 5 * 60000);
}));
