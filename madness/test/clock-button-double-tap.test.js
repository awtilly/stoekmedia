const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Pause clock" and "Resume clock" are drawn in the same place, so the second tap of a double tap on Pause landed on
 * the Resume button that had just replaced it: the clock ran again as if Pause had not been tapped (and the other
 * way round). The buttons now go through clockButton(), which ignores a tap on the other button for 400 ms.
 * (Seen with a real double tap in Chrome: madness-scripts/f292-clock-double-tap-probe.html.txt.) */
let pagesLoaded = false;
function clockApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  app.startDraftClock = () => {};
  app.stopDraftClock = () => {};
  app.firebase = { firestore: { Timestamp: { fromDate: d => d.getTime() } } };
  app.S.ds = { started: true, complete: false, cp: 0, order: ['a', 'b'], timerDuration: 60, pickDeadline: Date.now() + 30000, timerPaused: false, pausedRemaining: null };
  app.eval("_clockButtonAt = 0; _clockButtonWas = '';");
  return app;
}

test('a double tap on Pause pauses: the second tap, on the Resume button drawn in its place, is ignored', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 }); // a real clock value: at 0 the guard would take the first tap for a second one
  try {
    const app = clockApp();
    await app.clockButton('pause');
    assert.equal(app.S.ds.timerPaused, true);
    mock.timers.tick(150);
    await app.clockButton('resume');
    assert.equal(app.S.ds.timerPaused, true, 'still paused');
    assert.equal(app.__calls.saveState, 1, 'one save, the pause');
  } finally { mock.timers.reset(); }
});

test('a double tap on Resume resumes: the second tap, on Pause, is ignored', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 }); // a real clock value: at 0 the guard would take the first tap for a second one
  try {
    const app = clockApp();
    app.S.ds.timerPaused = true; app.S.ds.pickDeadline = null; app.S.ds.pausedRemaining = 5000;
    await app.clockButton('resume');
    assert.equal(app.S.ds.timerPaused, false);
    mock.timers.tick(150);
    await app.clockButton('pause');
    assert.equal(app.S.ds.timerPaused, false, 'still running');
    assert.ok(app.S.ds.pickDeadline, 'with its deadline');
  } finally { mock.timers.reset(); }
});

test('Resume a moment after Pause works', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 }); // a real clock value: at 0 the guard would take the first tap for a second one
  try {
    const app = clockApp();
    await app.clockButton('pause');
    mock.timers.tick(400);
    await app.clockButton('resume');
    assert.equal(app.S.ds.timerPaused, false);
    assert.equal(app.__calls.saveState, 2);
  } finally { mock.timers.reset(); }
});

test('the ignored tap does not extend the wait: a third tap after the moment is taken', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 }); // a real clock value: at 0 the guard would take the first tap for a second one
  try {
    const app = clockApp();
    await app.clockButton('pause');
    mock.timers.tick(300);
    await app.clockButton('resume'); // ignored
    mock.timers.tick(150);
    await app.clockButton('resume'); // 450 ms after the pause
    assert.equal(app.S.ds.timerPaused, false);
  } finally { mock.timers.reset(); }
});

test('the draft page draws the buttons through clockButton', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  assert.ok(src.includes(`onclick="clockButton(\\'resume\\')">Resume clock</button>`));
  assert.ok(src.includes(`onclick="clockButton(\\'pause\\')">Pause clock</button>`));
  assert.ok(!src.includes('onclick="pauseDraftClock()"') && !src.includes('onclick="resumeDraftClock()"'));
});
