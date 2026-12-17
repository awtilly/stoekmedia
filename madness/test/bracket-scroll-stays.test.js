const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A region's bracket is wider than a phone: the Sweet 16 and the regional final are reached by scrolling it
 * sideways. Every redraw builds the bracket again, which put it back at the first round, so a commissioner setting
 * late-round winners was thrown back after each tap and anyone reading the late rounds after every score check.
 * render() now reads the position before the redraw and puts it back when the same region is drawn again.
 * (The real layout is checked in test/browser/bracket-scroll-stays.html.) */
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
  return app;
}
const fakeWrap = (region, left) => ({ scrollLeft: left, getAttribute: (n) => (n === 'data-region' ? region : null) });

test('nothing is kept when there is no bracket on the page or it stands at the first round', () => {
  const app = pagesApp();
  assert.equal(app.bracketScrollKeep(null), null);
  assert.equal(app.bracketScrollKeep(fakeWrap('South', 0)), null);
});

test('a scrolled bracket is remembered with its region', () => {
  const app = pagesApp();
  assert.deepEqual(app.bracketScrollKeep(fakeWrap('South', 410)), { region: 'South', left: 410 });
});

test('the same region drawn again gets its position back', () => {
  const app = pagesApp();
  const drawn = fakeWrap('South', 0);
  app.bracketScrollRestore(drawn, { region: 'South', left: 410 });
  assert.equal(drawn.scrollLeft, 410);
});

test('another region starts at its first round', () => {
  const app = pagesApp();
  const drawn = fakeWrap('East', 0);
  app.bracketScrollRestore(drawn, { region: 'South', left: 410 });
  assert.equal(drawn.scrollLeft, 0);
});

test('no bracket after the redraw (Final Four view, another tab), or nothing kept: nothing happens', () => {
  const app = pagesApp();
  app.bracketScrollRestore(null, { region: 'South', left: 410 });
  const drawn = fakeWrap('South', 0);
  app.bracketScrollRestore(drawn, null);
  assert.equal(drawn.scrollLeft, 0);
  const old = { scrollLeft: 300, getAttribute: () => null }; // a bracket drawn by a build without the region mark
  assert.equal(app.bracketScrollKeep(old).region, null);
  app.bracketScrollRestore(drawn, app.bracketScrollKeep(old));
  assert.equal(drawn.scrollLeft, 0, 'a position with no region is not put anywhere');
});

test('the region bracket is drawn with its region on the scrolling box', () => {
  const app = pagesApp();
  const teams = [];
  for (const region of app.eval('REGIONS')) for (let seed = 1; seed <= 16; seed++) teams.push({ id: region + '-' + seed, name: region + ' ' + seed, seed, region });
  app.S.teams = teams; app.S.players = [];
  const area = { innerHTML: '' };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: (id) => (id === 'bracket-area' ? area : null) };
  app.renderRegionBracket('Midwest');
  assert.match(area.innerHTML, /^<div class="bracket-wrap" data-region="Midwest"><div class="bracket">/);
});

test('render() hands the scrolled position from the old bracket to the new one', () => {
  const app = pagesApp();
  const teams = [];
  for (const region of app.eval('REGIONS')) for (let seed = 1; seed <= 16; seed++) teams.push({ id: region + '-' + seed, name: region + ' ' + seed, seed, region });
  app.S.teams = teams; app.S.players = []; app.S.phase = 'bracket'; app.S.bracketRegion = 'South';
  const els = {};
  const el = (id) => (els[id] = els[id] || { innerHTML: '', textContent: '', className: '', style: {} });
  const oldWrap = fakeWrap('South', 410), newWrap = fakeWrap('South', 0);
  let drawn = false;
  app.document = {
    addEventListener() {}, activeElement: null,
    getElementById: (id) => { if (id === 'bracket-area') drawn = true; return el(id); },
    querySelector: (sel) => (sel === '.bracket-wrap' ? (drawn ? newWrap : oldWrap) : null),
  };
  app.repositionInstallBanner = () => {}; // js/90-boot.js
  app.isOnline = true;                    // js/30-state.js
  pagesRender();
  assert.ok(!String(el('app').innerHTML).includes('Something went wrong'), String(el('app').innerHTML).slice(0, 300));
  assert.equal(drawn, true, 'the bracket was drawn');
  assert.equal(newWrap.scrollLeft, 410, 'the new bracket stands where the old one stood');
});
