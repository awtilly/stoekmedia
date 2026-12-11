const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings, the team form (name, seed, region, bulk list). Two things, both seen in a browser:
 *  - every redraw drew the form empty, and a redraw comes with any change from another phone, so a half-filled
 *    form or a pasted list was gone and seed / region were back at the first choice;
 *  - Enter in the name box added the team but the name stayed in the box (the redraw puts back what the focused
 *    box held), so a second Enter added the same team again.
 * (The real page is checked in test/browser/team-form-survives-redraw.html.) */
let pagesLoaded = false, pagesRender = null; // the harness puts a counting stand-in in place of render(): keep the real one
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
    pagesRender = globalThis.render;
  }
  app.requireAdmin = async () => true;
  return app;
}
const box = (value) => ({ tagName: 'INPUT', value, focus() {} }); // addTeam gives the name box the focus back a moment later
/* A select as the page draws it: the first choice shown. Setting a value it does not list leaves it empty, as in a browser. */
function select(options, value) {
  let v = value === undefined ? options[0] : value;
  return { tagName: 'SELECT', get value() { return v; }, set value(x) { v = options.includes(String(x)) ? String(x) : ''; }, get selectedIndex() { return options.indexOf(v); } };
}
const page = (els) => (id) => els[id] || null;

test('what the form holds is read: only boxes with something in them', () => {
  const app = pagesApp();
  const kept = app.teamFormKeep(page({ tn: box('Gonzaga'), ts: select(['1', '5'], '5'), tr: select(['South', 'West'], 'West'), bt: box('') }));
  assert.deepEqual(kept, [{ id: 'tn', value: 'Gonzaga' }, { id: 'ts', value: '5' }, { id: 'tr', value: 'West' }]);
  assert.deepEqual(app.teamFormKeep(() => null), [], 'another page: nothing to keep');
});

test('a redraw gets the name, the seed, the region and the bulk list back', () => {
  const app = pagesApp();
  const drawn = { tn: box(''), ts: select(['1', '5']), tr: select(['South', 'West']), bt: box('') };
  app.teamFormRestore([{ id: 'tn', value: 'Gonzaga' }, { id: 'ts', value: '5' }, { id: 'tr', value: 'West' }, { id: 'bt', value: 'Duke, 1, East' }], page(drawn));
  assert.equal(drawn.tn.value, 'Gonzaga');
  assert.equal(drawn.ts.value, '5');
  assert.equal(drawn.tr.value, 'West');
  assert.equal(drawn.bt.value, 'Duke, 1, East');
});

test('a box the redraw filled itself is left alone, and so is a page without the form', () => {
  const app = pagesApp();
  const drawn = { tn: box('typed since'), ts: select(['1', '5', '7'], '7') };
  app.teamFormRestore([{ id: 'tn', value: 'Gonzaga' }, { id: 'ts', value: '5' }, { id: 'tr', value: 'West' }], page(drawn));
  assert.equal(drawn.tn.value, 'typed since');
  assert.equal(drawn.ts.value, '7');
});

test('a choice the new list does not have leaves the list at what it was drawn with', () => {
  const app = pagesApp();
  const drawn = { tr: select(['South', 'West']) };
  app.teamFormRestore([{ id: 'tr', value: 'North' }], page(drawn));
  assert.equal(drawn.tr.value, 'South');
});

test('Add empties the name box before the redraw: a second Enter adds nothing', async () => {
  const app = pagesApp();
  const els = { tn: box('Duke'), ts: select(['1', '5'], '5'), tr: select(['South', 'West'], 'West') };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: page(els) };
  app.S.teams = [];
  let nameAtRedraw = null;
  app.render = () => { nameAtRedraw = els.tn.value; };
  await app.addTeam();
  assert.equal(app.S.teams.length, 1);
  assert.deepEqual([app.S.teams[0].name, app.S.teams[0].seed, app.S.teams[0].region], ['Duke', 5, 'West']);
  assert.equal(nameAtRedraw, '', 'the redraw finds the name box empty, so it has nothing to put back');
  await app.addTeam();
  assert.equal(app.S.teams.length, 1, 'Enter again with the box empty adds nothing');
});

test('Import empties the bulk box before the redraw', async () => {
  const app = pagesApp();
  const els = { bt: box('Duke, 1, East\nKansas, 2, East') };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: page(els) };
  app.S.teams = [];
  let listAtRedraw = null;
  app.render = () => { listAtRedraw = els.bt.value; };
  await app.parseBulkImport();
  assert.equal(app.S.teams.length, 2);
  assert.equal(listAtRedraw, '');
});

test('render() carries the form across the redraw', () => {
  const app = pagesApp();
  app.S.teams = []; app.S.players = []; app.S.phase = 'settings';
  const before = { tn: box('Gonzaga'), ts: select(['1', '5'], '5'), tr: select(['South', 'West'], 'West'), bt: box('Duke, 1, East') };
  const after = { tn: box(''), ts: select(['1', '5']), tr: select(['South', 'West']), bt: box('') };
  const els = {};
  let drawn = false;
  app.document = {
    addEventListener() {}, activeElement: null, querySelector() { return null; },
    getElementById: (id) => {
      if (id === 'app') return (els.app = els.app || { set innerHTML(v) { drawn = true; this._h = v; }, get innerHTML() { return this._h || ''; } });
      if (before[id]) return drawn ? after[id] : before[id];
      return (els[id] = els[id] || { innerHTML: '', textContent: '', className: '', style: {} });
    },
  };
  app.repositionInstallBanner = () => {}; // js/90-boot.js
  app.isOnline = true;                    // js/30-state.js
  pagesRender();
  assert.ok(!String(els.app.innerHTML).includes('Something went wrong'), String(els.app.innerHTML).slice(0, 300));
  assert.deepEqual([after.tn.value, after.ts.value, after.tr.value, after.bt.value], ['Gonzaga', '5', 'West', 'Duke, 1, East']);
});
