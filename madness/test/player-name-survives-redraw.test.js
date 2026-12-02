const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, Add Player. The commissioner types a name, then looks up to ask that person for a PIN; if anybody
 * joined the pool in that moment the page was redrawn and the name box came back empty (measured in a browser
 * with the cursor outside the box). The box is now kept over a redraw like the team form next to it, and
 * addPlayer empties it itself once the player is in, so the kept name does not come back after the add. */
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
  app.hashPin = async (pin) => 'h-' + pin;
  return app;
}
const box = (value) => ({ tagName: 'INPUT', value, focus() {} });
const page = (els) => (id) => els[id] || null;

test('a name waiting in the Add Player box is read before a redraw and put back after it', () => {
  const app = pagesApp();
  const kept = app.teamFormKeep(page({ pn: box('Ann') }));
  assert.deepEqual(kept, [{ id: 'pn', value: 'Ann' }]);
  const drawn = { pn: box('') };
  app.teamFormRestore(kept, page(drawn));
  assert.equal(drawn.pn.value, 'Ann');
});

test('an empty Add Player box is not kept, and a name typed since the redraw is not replaced', () => {
  const app = pagesApp();
  assert.deepEqual(app.teamFormKeep(page({ pn: box('') })), []);
  const drawn = { pn: box('Bob') };
  app.teamFormRestore([{ id: 'pn', value: 'Ann' }], page(drawn));
  assert.equal(drawn.pn.value, 'Bob');
});

test('after the player is added the name box is empty before the page is drawn again', async () => {
  const app = pagesApp();
  const pn = box('Ann');
  let boxAtRender = null;
  app.document.getElementById = (id) => (id === 'pn' ? pn : null);
  app.appPrompt = async () => '1234';
  app.render = () => { boxAtRender = pn.value; };
  await app.addPlayer();
  assert.deepEqual(app.S.players.map(p => p.name), ['Ann']);
  assert.equal(boxAtRender, '', 'the redraw finds nothing to keep');
  assert.equal(pn.value, '');
});

test('the name is emptied in the box the page shows NOW, also when it was redrawn while the PIN was asked', async () => {
  const app = pagesApp();
  const first = box('Ann');
  let shown = first;
  app.document.getElementById = (id) => (id === 'pn' ? shown : null);
  app.appPrompt = async () => { shown = box('Ann'); return '1234'; }; // somebody joined: new box, the kept name back in it
  app.render = () => {};
  await app.addPlayer();
  assert.equal(app.S.players.length, 1);
  assert.equal(shown.value, '');
});

test('a refused add leaves the name in the box: wrong PIN, name taken', async () => {
  const app = pagesApp();
  const pn = box('Ann');
  app.document.getElementById = (id) => (id === 'pn' ? pn : null);
  app.appPrompt = async () => '12';
  app.render = () => {};
  await app.addPlayer();
  assert.equal(app.S.players.length, 0);
  assert.equal(pn.value, 'Ann', 'the PIN can be typed again without typing the name again');
  app.S.players.push({ id: 'p1', name: 'ann', teamIds: [] });
  await app.addPlayer();
  assert.equal(app.S.players.length, 1);
  assert.equal(pn.value, 'Ann');
});
