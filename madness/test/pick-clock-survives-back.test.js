/*
 * The pick clock is a 250 ms timer: it draws the time left, sounds the ten-second alert and makes the automatic
 * pick when the time is up. js/80-pages.js stopped that timer on the window's 'beforeunload' event. A page that is
 * really closed loses its timers anyway; but a browser may keep the page and show it again (Back after following a
 * link, a navigation that is called off), and then the timer stayed off: the clock stood still at the second the
 * page was left and nothing was picked, until something else redrew the page.
 * Here: whatever the page listens to when it is about to be left, the pick clock is still running afterwards.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const heard = {};
const app = createApp({ ds: { order: ['p1'], cp: 0, started: true, complete: false, pickDeadline: Date.now() + 600000, timerPaused: false } });
app.window = { addEventListener(type, fn) { (heard[type] = heard[type] || []).push(fn); } };
app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
const running = () => vm.runInThisContext('_draftClockInterval') !== null;

test('leaving the page does not switch the pick clock off', () => {
  try {
    app.startDraftClock();
    assert.equal(running(), true, 'the clock was started');
    for (const type of ['beforeunload', 'pagehide', 'unload', 'freeze']) {
      for (const fn of heard[type] || []) fn({ type, persisted: true });
      assert.equal(running(), true, 'the pick clock is off after "' + type + '"');
    }
  } finally { app.stopDraftClock(); }
});

test('the clock can still be stopped and started by the app itself', () => {
  try {
    app.startDraftClock();
    app.stopDraftClock();
    assert.equal(running(), false);
    app.startDraftClock();
    assert.equal(running(), true);
  } finally { app.stopDraftClock(); }
});
