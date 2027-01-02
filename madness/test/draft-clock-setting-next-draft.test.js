const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, "Draft Clock": the clock of a draft in progress is the one it was started with (ds.timerDuration).
 * The buttons only set what the NEXT draft starts with, but the tapped one lit up as if it applied at once:
 * "No Limit" tapped during a draft with a clock left the auto-picks running, and nothing said so. */
let pagesLoaded = false;
function clockApp(ds, setting) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  app.__toasts = [];
  app.showToast = m => { app.__toasts.push(String(m)); };
  app.render = () => {};
  app.S.ds = ds;
  app.S.draftClockDuration = setting;
  return app;
}

test('no draft in progress: the setting is saved and nothing is said', async () => {
  for (const ds of [{ started: false }, { started: true, complete: true, timerDuration: 60 }]) {
    const app = clockApp(ds, 0);
    assert.equal(app.draftClockNote(), '');
    await app.setDraftClock(90);
    assert.equal(app.S.draftClockDuration, 90);
    assert.equal(app.__calls.saveState, 1);
    assert.equal(app.__toasts.length, 0);
  }
});

test('"No Limit" tapped during a draft with a clock: the draft keeps its clock, and the message says so and names Pause', async () => {
  const app = clockApp({ started: true, complete: false, timerDuration: 60, timerPaused: false }, 60);
  await app.setDraftClock(0);
  assert.equal(app.S.draftClockDuration, 0, 'the setting for the next draft is saved');
  assert.equal(app.S.ds.timerDuration, 60, 'the draft in progress is not touched');
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /keeps the clock it started with \(60 seconds per pick\)\. This setting is for the next draft\./);
  assert.match(app.__toasts[0], /"Pause clock" on the Draft tab/);
});

test('a clock chosen during a draft without one: the message says the draft has no time limit, and does not send anyone to Pause', async () => {
  const app = clockApp({ started: true, complete: false, timerDuration: 0 }, 0);
  await app.setDraftClock(60);
  assert.equal(app.S.draftClockDuration, 60);
  assert.equal(app.__toasts.length, 1);
  assert.match(app.__toasts[0], /\(no time limit\)\. This setting is for the next draft\.$/);
});

test('the clock is paused already: no advice to pause it', async () => {
  const app = clockApp({ started: true, complete: false, timerDuration: 90, timerPaused: true }, 90);
  await app.setDraftClock(0);
  assert.match(app.__toasts[0], /\(90 seconds per pick\)\. This setting is for the next draft\.$/);
});

test('the Settings card carries the same sentence only while a draft is in progress', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  assert.match(src, /\$\{draftClockNote\(\) \? `\s+<p [^>]*>\$\{draftClockNote\(\)\}<\/p>` : ''\}/);
  const app = clockApp({ started: true, complete: false, timerDuration: '<b>' }, 0);
  assert.doesNotMatch(app.draftClockNote(), /</, 'a duration that is not a number cannot bring markup into the card');
});
