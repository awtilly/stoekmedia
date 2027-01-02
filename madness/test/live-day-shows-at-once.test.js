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

test('renderLive: a day that has not answered yet says "Loading…", not "No games found"', () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  assert.ok(!shown(c, 'live-empty'), 'nothing has been asked yet: not "No games found"');
  assert.ok(!shown(c, 'live-outage'));
  assert.equal(c.el('live-updated').textContent, 'Loading…');
});

test('renderLive: once the day has answered with no games, "No games found" shows', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  await pollAnswers(app, []);
  assert.ok(shown(c, 'live-empty'));
  assert.notEqual(c.el('live-updated').textContent, 'Loading…');
  app.eval('stopLiveRefresh()');
});

test('renderLive: a failed poll still shows the outage card, not "Loading…"', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  await pollAnswers(app, null);
  assert.ok(shown(c, 'live-outage'));
  assert.ok(!shown(c, 'live-empty'));
  assert.notEqual(c.el('live-updated').textContent, 'Loading…');
  app.eval('stopLiveRefresh()');
});

test('day arrow: the new date is on screen and the old cards are gone before any answer arrives', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  await pollAnswers(app, [game('g1')]);
  assert.equal(c.el('live-grid').children.length, 1);
  const dateBefore = c.el('live-date').textContent;

  app.changeLiveDate(-1);
  assert.notEqual(app.S.liveScoresDate, '');
  assert.notEqual(app.S.liveScoresDate, today(app));
  assert.notEqual(c.el('live-date').textContent, dateBefore, 'the date changes with the tap');
  assert.equal(c.el('live-grid').children.length, 0, "the other day's cards are not left under the new date");
  assert.ok(!shown(c, 'live-empty'), 'not "No games found" while the day is on its way');
  assert.equal(c.el('live-updated').textContent, 'Loading…');

  await pollAnswers(app, [game('g2'), game('g3')]);
  assert.equal(c.el('live-grid').children.length, 2);
  assert.notEqual(c.el('live-updated').textContent, 'Loading…');
  app.eval('stopLiveRefresh()');
});

test('day arrow: two taps move two days, each drawn at once', () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  app.changeLiveDate(-1);
  const one = app.S.liveScoresDate, dateOne = c.el('live-date').textContent;
  app.changeLiveDate(-1);
  assert.notEqual(app.S.liveScoresDate, one);
  assert.notEqual(c.el('live-date').textContent, dateOne);
  app.eval('stopLiveRefresh()');
});

test('day arrow: back on a day that answered "no games" a moment ago, the list waits for its new answer', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  await pollAnswers(app, []);
  assert.ok(shown(c, 'live-empty'));
  app.catchUpYesterdaysFinals = () => {}; // back on today the overnight catch-up would run (where the build has one) and take this file's one-answer relay
  app.changeLiveDate(1);
  app.changeLiveDate(-1);
  assert.equal(app.S.liveScoresDate, '', 'back on today with the arrows is today, not a picked day');
  assert.ok(!shown(c, 'live-empty'), 'asked again, not answered yet');
  await pollAnswers(app, []);
  assert.ok(shown(c, 'live-empty'));
  app.eval('stopLiveRefresh()');
});

test('day arrow after a failed poll: the new day starts as "Loading…", not as an outage', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  await pollAnswers(app, null);
  assert.ok(shown(c, 'live-outage'));
  app.changeLiveDate(-1);
  assert.ok(!shown(c, 'live-outage'));
  assert.ok(!shown(c, 'live-error'));
  assert.equal(c.el('live-updated').textContent, 'Loading…');
  await pollAnswers(app, null);
  assert.ok(shown(c, 'live-outage'), 'and the outage card is back when that day cannot be reached either');
  app.eval('stopLiveRefresh()');
});

test('"Today" from another day: today\'s date at once, the other day\'s cards gone', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  const dateToday = c.el('live-date').textContent;
  app.changeLiveDate(-1);
  await pollAnswers(app, [game('g1')]);
  assert.equal(c.el('live-grid').children.length, 1);

  app.liveGoToday();
  assert.equal(app.S.liveScoresDate, '');
  assert.equal(c.el('live-date').textContent, dateToday);
  assert.equal(c.el('live-grid').children.length, 0);
  assert.ok(!shown(c, 'live-empty'));
  app.eval('stopLiveRefresh()');
});

test('"Today" while already on today keeps the scores on screen', async () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  await pollAnswers(app, [game('g1')]);
  app.liveGoToday();
  assert.equal(c.el('live-grid').children.length, 1);
  assert.equal(app.eval('liveScores.length'), 1);
  // today reached with the arrows (a picked day equal to today) counts as today as well
  app.eval('S.liveScoresDate = scoreboardDay()');
  app.liveGoToday();
  assert.equal(app.S.liveScoresDate, '');
  assert.equal(app.eval('liveScores.length'), 1);
  app.eval('stopLiveRefresh()');
});

test('the Today button calls liveGoToday', () => {
  const { app, c } = liveApp();
  app.renderLive(c);
  assert.ok(c.innerHTML.includes('onclick="liveGoToday()">Today</button>'));
});
