const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* FINDING 197: "Updated <time>" beside the Scores tab's "Today" button is the time of the last good answer. It was
 * shown whatever day that answer was for: an arrow tapped during an outage drew the new day's "Scores unavailable"
 * card next to the time of the OTHER day's answer. It is now shown only with games on screen or for a day that
 * answered itself. (The fake page and the helpers are those of live-empty-doc-waits.test.js.) */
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


const noCatchUp = () => vm.runInThisContext("if (typeof catchUpYesterdaysFinals === 'function') catchUpYesterdaysFinals = async function(){};"); // where the build has one it would take this file's one-answer relay

test('a day that never answered, opened with an arrow during an outage: no "Updated" time of another day', async () => {
  const { app, c } = liveApp();
  noCatchUp();
  app.renderLive(c);
  await pollAnswers(app, [game('g197a')]);
  assert.match(c.el('live-updated').textContent, /^Updated /, 'today answered');
  app.changeLiveDate(-1);
  assert.equal(c.el('live-updated').textContent, 'Loading…');
  await pollAnswers(app, null); // the relay fails for the day before
  assert.ok(shown(c, 'live-outage'), 'the outage card');
  assert.equal(c.el('live-updated').textContent, '', "not the time of today's answer");
  app.eval('stopLiveRefresh()');
});

test('a failed check with games on screen keeps their "Updated" time', async () => {
  const { app, c } = liveApp();
  noCatchUp();
  app.renderLive(c);
  await pollAnswers(app, [game('g197b')]);
  const stamp = c.el('live-updated').textContent;
  assert.match(stamp, /^Updated /);
  await pollAnswers(app, null);
  assert.equal(c.el('live-grid').children.length, 1, 'the cards stay');
  assert.equal(c.el('live-updated').textContent, stamp);
  app.eval('stopLiveRefresh()');
});

test('a day that answered "no games" shows when it answered', async () => {
  const { app, c } = liveApp();
  noCatchUp();
  app.renderLive(c);
  await pollAnswers(app, []);
  assert.ok(shown(c, 'live-empty'));
  assert.match(c.el('live-updated').textContent, /^Updated /);
  app.eval('stopLiveRefresh()');
});

test('the other day answers after all: its own time is shown', async () => {
  const { app, c } = liveApp();
  noCatchUp();
  app.renderLive(c);
  await pollAnswers(app, [game('g197c')]);
  app.changeLiveDate(-1);
  await pollAnswers(app, null);
  assert.equal(c.el('live-updated').textContent, '');
  await pollAnswers(app, [game('g197d')]);
  assert.match(c.el('live-updated').textContent, /^Updated /);
  assert.ok(!shown(c, 'live-outage'));
  app.eval('stopLiveRefresh()');
});
