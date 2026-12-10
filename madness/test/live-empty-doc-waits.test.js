const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A tap on a Live tab day arrow (or on "Today") changed the picked day and emptied the list, but drew nothing:
 * the old day's date and cards stayed on screen until the new day's scores arrived, up to a couple of seconds on a
 * phone, so the arrow got a second tap and the tab jumped two days. The picked day is now drawn at once (its date
 * over an empty list marked "Loading…"), and "No games found" waits for that day's answer.
 * Same small fake DOM as live-fetch-error.test.js: renderLive paints its shell once and then patches #live-date /
 * #live-updated / #live-empty / #live-outage / #live-grid in place. */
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

// The relay's answer is held until the test lets it go; the scoreboard document never arrives.
let answer = null;
globalThis.__liveDayFetch = () => new Promise(r => { answer = r; });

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
    vm.runInThisContext('ncaa.fetchScoreboard = () => globalThis.__liveDayFetch(); ncaa.parseScoreboard = d => d;');
    pagesLoaded = true;
  }
  app.db = { collection: () => ({ doc: () => ({ onSnapshot: () => () => {}, get: async () => ({ exists: false }) }) }) };
  answer = null;
  app.eval("stopLiveRefresh(); liveScores = []; liveLastRefresh = 0; liveLastError = false; _liveScoresDay = null; S.liveScoresDate = ''; S.phase = 'live';");
  return { app, c };
}

const shown = (c, id) => c.el(id).style.display !== 'none';
const game = (id) => ({ id, name: 'A @ B', state: 'post', completed: true, away: { name: 'A', ncaaId: '1', winner: true }, home: { name: 'B', ncaaId: '2', winner: false } });
const today = (app) => app.eval('scoreboardDay()');
// The app's own poll for the day on screen, answered with `events`.
async function pollAnswers(app, events) {
  const p = app.eval('refreshLiveScores()');
  await new Promise(r => setImmediate(r));
  answer(events);
  await p;
}


/* FINDING 195: the first document for a day can be EMPTY because the function was told "nothing" by a failing source; it is
 * confirmed once through the relay. While that request was out the tab already said "No games found" (the day counted as
 * answered); on a slow relay that stood for a couple of seconds on a game day. It now reads "Loading…" until the relay answers. */
async function emptyDocArrives(app, c) {
  app.renderLive(c);
  app.eval("_emptyDaysConfirmed.clear(); _emptyDaysChecking.clear(); _emptyDayUnconfirmed = null; _emptyDayCheckedAt = 0; _scoreboardDate = scoreboardDay();");
  app.eval("applyCachedScoreboard({ events: [], fetchedAt: { toMillis: () => Date.now() } }, false)");
  await new Promise(r => setImmediate(r));
}
async function relayAnswers(events) { answer(events); for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); }

test('an empty document whose relay check is out: "Loading…", not "No games found"', async () => {
  const { app, c } = liveApp();
  await emptyDocArrives(app, c);
  assert.ok(!shown(c, 'live-empty'), 'not "No games found" yet');
  assert.ok(!shown(c, 'live-outage'));
  assert.equal(c.el('live-updated').textContent, 'Loading…');
  await relayAnswers([]);
  app.eval('stopLiveRefresh()');
});

test('the relay confirms a day without games: "No games found"', async () => {
  const { app, c } = liveApp();
  await emptyDocArrives(app, c);
  await relayAnswers([]);
  assert.ok(shown(c, 'live-empty'));
  assert.notEqual(c.el('live-updated').textContent, 'Loading…');
  app.eval('stopLiveRefresh()');
});

test('the relay cannot say: the outage card', async () => {
  const { app, c } = liveApp();
  await emptyDocArrives(app, c);
  await relayAnswers(null);
  assert.ok(shown(c, 'live-outage'));
  assert.ok(!shown(c, 'live-empty'));
  app.eval('stopLiveRefresh()');
});

test('the relay has the games: they are shown', async () => {
  const { app, c } = liveApp();
  await emptyDocArrives(app, c);
  await relayAnswers([game('g195')]);
  assert.equal(c.el('live-grid').children.length, 1);
  assert.ok(!shown(c, 'live-empty'));
  app.eval('stopLiveRefresh()');
});
