const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "LIVE" in the header was read from the score list as last fetched. Scores are only fetched while the Scores tab is
 * open, so a game seen live there stayed "LIVE" in the header of every other tab for as long as the app stayed open.
 * And on the Scores tab itself the 30 s repaint is done in place, without the header. */
let pagesLoaded = false;
function liveApp(sub) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, getElementById() { return null; }, createElement: () => ({}),
    querySelector: s => (s === '.header-sub' ? sub || null : null) };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  return app;
}
function setScores(states, refreshedAt) {
  globalThis.__lt = { games: states.map((state, i) => ({ id: 'g' + i, state })), at: refreshedAt };
  vm.runInThisContext('liveScores = __lt.games; liveLastRefresh = __lt.at;');
}
function header(withOfflineBadge) {
  const kids = withOfflineBadge ? [{ className: 'offline-badge' }] : [];
  return { kids,
    querySelector: sel => kids.find(k => '.' + k.className === sel) || null,
    insertBefore(el, ref) { kids.splice(ref ? kids.indexOf(ref) : kids.length, 0, el); el.remove = () => kids.splice(kids.indexOf(el), 1); } };
}
const NOW = 1e12, MIN = 60 * 1000;

test('a game in progress on a list fetched a minute ago: LIVE', () => {
  const app = liveApp();
  setScores(['post', 'in', 'pre'], NOW - MIN);
  assert.equal(app.liveNow(NOW), true);
});

test('the same list eleven minutes later (the Scores tab was left, nothing was fetched since): not LIVE any more', () => {
  const app = liveApp();
  setScores(['post', 'in', 'pre'], NOW - 11 * MIN);
  assert.equal(app.liveNow(NOW), false);
});

test('the morning after: last night\'s list still holds a game "in progress", the header does not say LIVE', () => {
  const app = liveApp();
  setScores(['in'], NOW - 9 * 60 * MIN);
  assert.equal(app.liveNow(NOW), false);
});

test('no game in progress, or no list fetched yet: not LIVE', () => {
  const app = liveApp();
  setScores(['post', 'pre'], NOW - MIN);
  assert.equal(app.liveNow(NOW), false);
  setScores(['in'], 0);
  assert.equal(app.liveNow(NOW), false);
});

test('the in-place repaint puts the tag into the header once, before the Offline badge, and takes it away again', () => {
  const sub = header(true);
  const app = liveApp(sub);
  app.syncHeaderLiveTag(true);
  app.syncHeaderLiveTag(true);
  assert.deepEqual(sub.kids.map(k => k.className), ['live-tag', 'offline-badge']);
  assert.equal(sub.kids[0].textContent, 'LIVE');
  app.syncHeaderLiveTag(false);
  app.syncHeaderLiveTag(false);
  assert.deepEqual(sub.kids.map(k => k.className), ['offline-badge']);
});

test('a header without the Offline badge gets the tag at its end; a page without a header is left alone', () => {
  const sub = header(false);
  const app = liveApp(sub);
  app.syncHeaderLiveTag(true);
  assert.deepEqual(sub.kids.map(k => k.className), ['live-tag']);
  const bare = liveApp(null);
  assert.doesNotThrow(() => { bare.syncHeaderLiveTag(true); bare.syncHeaderLiveTag(false); });
});

test('the header and the Scores tab both go through the fresh-list check (source)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  assert.match(src, /const hasLive = liveNow\(\);\s*app\.innerHTML/);
  assert.match(src, /syncHeaderLiveTag\(liveNow\(\)\);/);
});
