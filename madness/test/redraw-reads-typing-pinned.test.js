const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Digits being typed into a points or year box survive a redraw": typed-digits-survive-redraw.test.js hands the
 * helper a ready-made `typed` mark. The mark itself is read by render(), from the box with the cursor in it: the
 * box holds an edit when its value differs from the value it was drawn (or last handed in) with. Nothing ran
 * that line, so the comparison turned round went unnoticed. Here the real render() redraws Settings over a
 * stand-in page with the cursor in a box. */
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
/* Redraw Settings with the cursor in `held` (the box before the redraw); the redraw draws that box as `drawn`. */
function redraw(held, drawn) {
  const app = pagesApp();
  app.S.teams = []; app.S.players = []; app.S.phase = 'settings';
  const els = {};
  let done = false;
  const seen = { focused: 0, selection: null };
  drawn.focus = () => { seen.focused++; };
  drawn.setSelectionRange = (a, b) => { seen.selection = [a, b]; };
  app.document = {
    addEventListener() {}, activeElement: held, querySelector() { return null; },
    getElementById: (id) => {
      if (id === 'app') return (els.app = els.app || { set innerHTML(v) { done = true; this._h = v; }, get innerHTML() { return this._h || ''; } });
      if (id === held.id) return done ? drawn : held;
      return (els[id] = els[id] || { innerHTML: '', textContent: '', className: '', style: {} });
    },
  };
  app.repositionInstallBanner = () => {}; // js/90-boot.js
  app.isOnline = true;                    // js/30-state.js
  pagesRender();
  assert.ok(!String(els.app.innerHTML).includes('Something went wrong'), String(els.app.innerHTML).slice(0, 300));
  return seen;
}
const input = (id, value, defaultValue, start, end) => ({ tagName: 'INPUT', id, value, defaultValue, selectionStart: start, selectionEnd: end });

test('a redraw keeps the digits being typed into a box that was drawn with a value', () => {
  const drawn = { tagName: 'INPUT', id: 'rp1', value: '1', defaultValue: '1' };
  const seen = redraw(input('rp1', '7', '1', 1, 1), drawn);
  assert.equal(drawn.value, '7', 'what was typed wins over the stored value');
  assert.equal(seen.focused, 1, 'and the box has the cursor again');
  assert.deepEqual(seen.selection, [1, 1], 'where it was');
});

test('a redraw keeps a box that was emptied to type a new number empty', () => {
  const drawn = { tagName: 'INPUT', id: 'rp1', value: '1', defaultValue: '1' };
  redraw(input('rp1', '', '1', 0, 0), drawn);
  assert.equal(drawn.value, '');
});

test('a box with the cursor in it that nobody typed in takes the value the redraw gives it', () => {
  const drawn = { tagName: 'INPUT', id: 'rp1', value: '3', defaultValue: '3' };   // another phone changed it to 3
  const seen = redraw(input('rp1', '1', '1', 1, 1), drawn);
  assert.equal(drawn.value, '3');
  assert.equal(seen.focused, 1, 'the cursor stays in the box');
});

test('an edit that was handed in is no longer "being typed": the redraw shows what the page decides', () => {
  const held = input('rp1', '-5', '1', 2, 2);
  const app = pagesApp();
  app.boxEditHandedIn({ target: held });                                           // Enter, or leaving the box
  const drawn = { tagName: 'INPUT', id: 'rp1', value: '1', defaultValue: '1' };   // refused: the room's value again
  redraw(held, drawn);
  assert.equal(drawn.value, '1');
});

test('a box drawn empty gets back what it held, typed or not', () => {
  const a = { tagName: 'INPUT', id: 'tn', value: '', defaultValue: '' };
  redraw(input('tn', 'Gonz', '', 4, 4), a);
  assert.equal(a.value, 'Gonz');
  const b = { tagName: 'INPUT', id: 'tn', value: '', defaultValue: '' };
  redraw(input('tn', 'Gonz', 'Gonz', 4, 4), b);
  assert.equal(b.value, 'Gonz');
});
