const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings: a "Points Per Round" box and the year box save when they are left, and saving redraws the page. They
 * are usually left by tapping the next thing, and the redraw came in the middle of that tap: the next box did not
 * get the cursor, a preset button tapped right after typing did nothing. The value is still saved at once; the
 * redraw now waits until the tap is through, and the boxes have ids so the redraw keeps the focus on the box that
 * was tapped. (Seen with a real tap in headless Chrome; the real page is checked in
 * test/browser/points-box-next-tap.html.) */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  return app;
}
const microtasks = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

test('a changed points value is saved at once, the redraw comes after the tap', async () => {
  const app = pagesApp();
  let drawn = 0;
  app.render = () => { drawn++; };
  const done = app.changeScoring(3, '7');
  await microtasks(); // everything that runs before the browser goes on with the tap
  assert.equal(app.S.rp[3], 7, 'the value is in the room');
  assert.equal(app.__calls.saveState, 1, 'and saved');
  assert.equal(drawn, 0, 'no redraw yet: the tap that left the box is still on its way');
  await done;
  assert.equal(drawn, 1, 'one redraw afterwards');
});

test('the same for the year box', async () => {
  const app = pagesApp();
  let drawn = 0;
  app.render = () => { drawn++; };
  const done = app.changeYear('2031');
  await microtasks();
  assert.equal(app.S.year, 2031);
  assert.equal(app.__calls.saveState, 1);
  assert.equal(drawn, 0);
  await done;
  assert.equal(drawn, 1);
});

test('what is tapped next acts on the saved value: a preset tapped right after typing wins', async () => {
  const app = pagesApp();
  app.render = () => {};
  const typed = app.changeScoring(1, '7'); // leaving the box ...
  await microtasks();
  await app.setPreset('linear');           // ... by tapping a preset
  await typed;
  assert.deepEqual(Object.values(app.S.rp), [1, 2, 3, 4, 5, 6]);
});

test('an empty points box still means 0, a bad year still means this tournament year', async () => {
  const app = pagesApp();
  app.render = () => {};
  await app.changeScoring(2, '');
  assert.equal(app.S.rp[2], 0);
  await app.changeYear('abc');
  assert.equal(app.S.year, app.tournamentYear());
});

test('the points boxes and the year box are drawn with ids, so a redraw can give the focus back', () => {
  const app = pagesApp();
  app.S.teams = []; app.S.players = [];
  const c = { innerHTML: '' };
  app.renderSettings(c);
  for (const r of [1, 2, 3, 4, 5, 6]) assert.ok(c.innerHTML.includes('<input type="number" id="rp' + r + '" value="' + app.S.rp[r] + '"'), 'box of round ' + r);
  assert.ok(c.innerHTML.includes('<input type="number" id="yr" value="' + app.S.year + '"'), 'year box');
  assert.equal((c.innerHTML.match(/ id="rp\d"/g) || []).length, 6);
});
