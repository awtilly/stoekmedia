const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, "Presets": the four buttons (Doubling, Linear, Back-loaded, Flat). The page marks the button whose
 * points are the pool's points as "active". The page and the button's own function each carry the table of the four
 * presets; nothing compared the two, and nothing read which button the page marks. These tests tap each preset,
 * draw the page and read it: the tapped button is the only one marked, the six "Points Per Round" boxes show the
 * numbers the button's own text promises, and a pool with points of its own has no button marked. */
let pagesLoaded = false;
function settingsApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  app.inviteCardHTML = () => '';
  app.render = () => {};
  return app;
}
// The page as drawn: the preset buttons in page order, and the six points boxes.
function drawn(app) {
  const c = { innerHTML: '' };
  app.renderSettings(c);
  const buttons = [];
  const re = /<button class="preset-btn ([^"]*)" onclick="setPreset\('(\w+)'\)">([^<]*)<\/button>/g;
  for (let m; (m = re.exec(c.innerHTML));) buttons.push({ key: m[2], active: m[1].trim() === 'active', cls: m[1], text: m[3] });
  const boxes = [];
  const reBox = /<input type="number"[^>]*value="([^"]*)"[^>]*onchange="changeScoring\((\d),this\.value\)"/g;
  for (let m; (m = reBox.exec(c.innerHTML));) boxes[Number(m[2])] = m[1];
  return { buttons, boxes, html: c.innerHTML };
}
const PRESETS = {
  doubling: [1, 2, 4, 8, 16, 32],
  linear: [1, 2, 3, 4, 5, 6],
  backLoaded: [1, 2, 4, 8, 20, 40],
  flat: [1, 1, 1, 1, 1, 1],
};
const activeKeys = page => page.buttons.filter(b => b.active).map(b => b.key);

test('the page draws the four preset buttons, in this order', () => {
  const page = drawn(settingsApp());
  assert.deepEqual(page.buttons.map(b => b.key), ['doubling', 'linear', 'backLoaded', 'flat']);
  for (const b of page.buttons) assert.ok(b.cls === 'active' || b.cls === '', 'a button is marked "active" or not at all: ' + JSON.stringify(b.cls));
});

for (const key of Object.keys(PRESETS)) {
  test('tapping "' + key + '": that button is the only one marked, the boxes show its points', async () => {
    const app = settingsApp();
    // Start from points no preset has, so the mark has to come from this tap.
    app.S.rp = { 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 };
    assert.deepEqual(activeKeys(drawn(app)), [], 'before the tap nothing is marked');
    await app.setPreset(key);
    const page = drawn(app);
    assert.deepEqual(activeKeys(page), [key]);
    assert.deepEqual(page.boxes.slice(1), PRESETS[key].map(String), 'the six boxes, first round to final');
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(r => app.S.rp[r]), PRESETS[key], 'and the pool has these points');
    assert.deepEqual(Object.keys(app.S.rp), ['1', '2', '3', '4', '5', '6'], 'six rounds, no more and no fewer');
  });
}

test('the numbers written on the buttons are the numbers the buttons set', async () => {
  const app = settingsApp();
  const texts = Object.fromEntries(drawn(app).buttons.map(b => [b.key, b.text]));
  assert.equal(texts.doubling, 'Doubling (1,2,4,8,16,32)');
  assert.equal(texts.linear, 'Linear (1,2,3,4,5,6)');
  assert.equal(texts.backLoaded, 'Back-loaded (1,2,4,8,20,40)');
  assert.equal(texts.flat, 'Flat (1 per round)');
  for (const key of ['doubling', 'linear', 'backLoaded']) {
    await app.setPreset(key);
    const promised = texts[key].match(/\(([\d,]+)\)/)[1].split(',').map(Number);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(r => app.S.rp[r]), promised, key);
  }
});

test('points that came from another phone are marked the same way as points tapped here', () => {
  // A room update brings the points as plain data; the mark must not depend on how the object was made.
  for (const key of Object.keys(PRESETS)) {
    const app = settingsApp();
    app.S.rp = JSON.parse(JSON.stringify(Object.fromEntries(PRESETS[key].map((v, i) => [i + 1, v]))));
    assert.deepEqual(activeKeys(drawn(app)), [key], key);
  }
});

test('points of the pool\'s own: no preset button is marked, one box off is enough', () => {
  for (const key of Object.keys(PRESETS)) {
    for (let r = 1; r <= 6; r++) {
      const app = settingsApp();
      app.S.rp = Object.fromEntries(PRESETS[key].map((v, i) => [i + 1, v]));
      app.S.rp[r] += 1;
      const page = drawn(app);
      // One step up from a preset is never another preset, except Flat's second round up by one … which is no preset either.
      assert.deepEqual(activeKeys(page), [], key + ' with round ' + r + ' one point higher');
      assert.equal(page.boxes[r], String(PRESETS[key][r - 1] + 1), 'the box shows the changed value');
    }
  }
});

test('a box changed by hand takes the mark off, changing it back puts the mark on again', async () => {
  const app = settingsApp();
  await app.setPreset('linear');
  await app.changeScoring(6, '10');
  assert.deepEqual(activeKeys(drawn(app)), []);
  await app.changeScoring(6, '6');
  assert.deepEqual(activeKeys(drawn(app)), ['linear']);
});
