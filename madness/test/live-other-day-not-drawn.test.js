const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The Live tab keeps the scores it has while a poll fails, which is right for the day they belong to. But the day
 * on screen can change without the list being emptied: the app goes back to today by itself after more than four
 * hours in the background, and "today" turns over in the morning. If that day's scores could not be fetched, the
 * earlier day's games were drawn under the new day's date (with only the small "retrying" badge). renderLive now
 * drops a list that was filled from another day; the tab then says "Loading…" or "Scores unavailable".
 * Same small fake DOM as live-fetch-error.test.js. */
let pagesLoaded = false;

function fakeEl(id) {
  return { id, style: { display: '' }, textContent: '', dataset: {}, children: [],
    classList: { toggle() {} },
    replaceChildren(...nodes) { this.children = nodes; } };
}

function fakeContainer() {
  const els = new Map();
  return {
    id: 'c', _html: '', painted: false,
    get innerHTML() { return this._html; },
    set innerHTML(h) { this._html = h; this.painted = h.includes('id="live-grid"'); els.clear(); },
    querySelector(sel) {
      if (!this.painted) return null;
      if (!els.has(sel)) els.set(sel, fakeEl(sel));
      return els.get(sel);
    },
    el(id) { return this.querySelector('#' + id); },
  };
}

let fetchAnswer = null; // what the relay answers in this test (null = it cannot be reached)

function liveApp() {
  const app = createApp({ phase: 'live', liveScoresFilter: 'all' });
  const c = fakeContainer();
  app.window = { addEventListener() {} };
  app.document = {
    addEventListener() {}, querySelector() { return null; }, visibilityState: 'visible',
    getElementById(id) { return id === 'c' ? c : null; },
    createElement() {
      const t = { content: { firstElementChild: null } };
      Object.defineProperty(t, 'innerHTML', { set(h) {
        const m = /data-gid="([^"]*)"/.exec(h);
        t.content.firstElementChild = Object.assign(fakeEl('card'), { dataset: { gid: m ? m[1] : '' }, html: h });
      } });
      return t;
    },
  };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    vm.runInThisContext('requestWakeLock = function(){}; releaseWakeLock = function(){}; autoResolvePlayIns = async function(){}; checkGameFinals = function(){};');
    globalThis.__otherDayFetch = async () => fetchAnswer;
    vm.runInThisContext('ncaa.fetchScoreboard = () => globalThis.__otherDayFetch(); ncaa.parseScoreboard = d => d;');
    pagesLoaded = true;
  }
  // the scoreboard document never arrives: the app falls back to its own poll
  app.db = { collection: () => ({ doc: () => ({ onSnapshot: () => () => {}, get: async () => ({ exists: false }) }) }) };
  fetchAnswer = null;
  app.eval("stopLiveRefresh(); liveScores = []; liveLastRefresh = 0; liveLastError = false; _liveScoresDay = null; _liveHiddenAt = 0; S.liveScoresDate = ''; S.phase = 'live';");
  return { app, c };
}

const shown = (c, id) => c.el(id).style.display !== 'none';
const game = (id) => ({ id, name: 'A @ B', state: 'post', completed: true, away: { name: 'A', ncaaId: '1', winner: true }, home: { name: 'B', ncaaId: '2', winner: false } });
const PICKED = '20260320';
function lookingAt(app, c, day) {
  app.eval("S.liveScoresDate = '" + day + "'; liveScores = " + JSON.stringify([game('g1')]) + "; _liveScoresDay = '" + day + "'; liveLastRefresh = Date.now();");
  app.renderLive(c);
  assert.equal(c.el('live-grid').children.length, 1);
}

test('back on today after hours away, today cannot be reached: the picked day\'s games are not drawn under today', async () => {
  const { app, c } = liveApp();
  lookingAt(app, c, PICKED);
  const pickedDate = c.el('live-date').textContent;
  app.eval('_liveHiddenAt = Date.now() - 5 * 3600 * 1000;');
  app.liveVisibilityChanged(true);
  assert.equal(app.S.liveScoresDate, '', 'back on today');
  fetchAnswer = null;
  await app.eval('refreshLiveScores()');
  assert.notEqual(c.el('live-date').textContent, pickedDate);
  assert.equal(c.el('live-grid').children.length, 0, 'no card of the other day under today\'s date');
  assert.ok(shown(c, 'live-outage'), '"Scores unavailable", which is what is known about today');
  assert.ok(!shown(c, 'live-empty'));
  app.eval('stopLiveRefresh()');
});

test('the same, and today answers: today\'s games are drawn', async () => {
  const { app, c } = liveApp();
  lookingAt(app, c, PICKED);
  app.eval('_liveHiddenAt = Date.now() - 5 * 3600 * 1000;');
  app.liveVisibilityChanged(true);
  fetchAnswer = [game('t1'), game('t2')];
  await app.eval('refreshLiveScores()');
  assert.equal(c.el('live-grid').children.length, 2);
  assert.ok(!shown(c, 'live-outage'));
  app.eval('stopLiveRefresh()');
});

test('a redraw before today has answered shows "Loading…", not the other day\'s games', () => {
  const { app, c } = liveApp();
  lookingAt(app, c, PICKED);
  app.eval("S.liveScoresDate = '';"); // the day on screen changed without the list being emptied
  app.renderLive(c);
  assert.equal(c.el('live-grid').children.length, 0);
  assert.equal(c.el('live-updated').textContent, 'Loading…');
  assert.ok(!shown(c, 'live-empty'));
  assert.ok(!shown(c, 'live-outage'));
});

test('unchanged: a failed poll for the day the scores belong to keeps them on screen', async () => {
  const { app, c } = liveApp();
  lookingAt(app, c, PICKED);
  fetchAnswer = null;
  await app.eval('refreshLiveScores()');
  assert.equal(c.el('live-grid').children.length, 1, 'the earlier scores of this day stay');
  assert.ok(shown(c, 'live-error'), 'with the retrying badge');
  assert.ok(!shown(c, 'live-outage'));
});

test('unchanged: scores whose day is not known (null) are drawn', () => {
  const { app, c } = liveApp();
  app.eval('liveScores = ' + JSON.stringify([game('g1')]) + '; _liveScoresDay = null;');
  app.renderLive(c);
  assert.equal(c.el('live-grid').children.length, 1);
});
