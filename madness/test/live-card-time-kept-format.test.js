const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The Scores tab builds every card's text again on each repaint (every 30 s, and on every tap on a filter) and
 * compares it with what is on the screen. For each card it worked out the tip-off time with
 * toLocaleTimeString(options), which builds a new formatter per call, although only a game that has not started
 * shows a time. On a regular-season Saturday (100 games) that was nine tenths of the repaint's work.
 * Now: one kept formatter, used only for games that have not started. The text on the card is the same.
 * 80-pages.js is loaded once on top of the harness (the pattern of live-fetch-error.test.js). */
let pagesLoaded = false;
const OPTS = { hour: 'numeric', minute: '2-digit' };

function fakeEl(id) {
  return { id, style: { display: '' }, textContent: '', dataset: {}, children: [],
    classList: { toggle() {} },
    replaceChildren(...nodes) { this.children = nodes; } };
}

function fakeContainer() {
  const els = new Map();
  const c = {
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
  return c;
}

function liveApp() {
  const app = createApp({ phase: 'live', liveScoresFilter: 'all' });
  const c = fakeContainer();
  app.window = { addEventListener() {} };
  app.document = {
    addEventListener() {}, querySelector() { return null; },
    getElementById(id) { return id === 'c' ? c : null; },
    createElement(tag) {
      assert.equal(tag, 'template');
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
    pagesLoaded = true;
  }
  // module-level state persists across createApp() in one file: start every test from the same place
  app.eval('liveScores = []; liveLastRefresh = 0; liveLastError = false; _scoreboardFresh = false; _liveScoresDay = null; _liveCardCache = new Map();');
  app.eval('if (typeof _liveTimeFmt !== "undefined") { _liveTimeFmt = null; _liveTimeFmtOffset = null; }');
  return { app, c };
}

let seq = 0;
const game = (state, extra) => Object.assign({ id: 'kf' + (++seq), name: 'A at B', state, completed: state === 'post', shortDetail: '2nd 10:00',
  date: '2026-12-12T19:30:00.000Z', startTime: '2:30PM ET',
  away: { name: 'Away ' + seq, ncaaId: 'a' + seq, score: state === 'pre' ? '' : '61', winner: state === 'post' ? true : undefined },
  home: { name: 'Home ' + seq, ncaaId: 'h' + seq, score: state === 'pre' ? '' : '55', winner: state === 'post' ? false : undefined } }, extra || {});

/* Counts what a repaint asks of the clock: toLocaleTimeString calls that pass options (each builds a formatter)
 * and card-time formatters built through Intl.DateTimeFormat. Restores both whatever happens. */
function watch(fn) {
  const realTLS = Date.prototype.toLocaleTimeString;
  const RealDTF = Intl.DateTimeFormat;
  const seen = { withOptions: 0, built: 0 };
  Date.prototype.toLocaleTimeString = function (...a) { if (a.length > 1 && a[1]) seen.withOptions++; return realTLS.apply(this, a); };
  // only the card's own formatter counts: scoreboardDay() (20-live.js) builds one with a timeZone for the day's name
  Intl.DateTimeFormat = function (...a) { if (a[1] && a[1].minute === '2-digit' && !a[1].timeZone) seen.built++; return new RealDTF(...a); };
  try { fn(); } finally { Date.prototype.toLocaleTimeString = realTLS; Intl.DateTimeFormat = RealDTF; }
  return seen;
}
const cards = c => c.el('live-grid').children.map(n => n.html);
const draw = (app, c, games) => { app.eval('liveScores = []'); globalThis.__kfGames = games; app.eval('liveScores = __kfGames; liveLastRefresh = 1e12;'); app.renderLive(c); };

test('a game that has not started shows the same time text as before', () => {
  const { app, c } = liveApp();
  const g = game('pre');
  draw(app, c, [g]);
  const want = new Date(g.date).toLocaleTimeString([], OPTS);
  assert.equal(cards(c).length, 1);
  assert.ok(cards(c)[0].includes('<div class="score-status">' + want + '</div>'), 'card shows ' + want + ': ' + cards(c)[0].replace(/\s+/g, ' '));
});

test('a day of 100 games that have not started builds one formatter, not one per card, and none on the next repaint', () => {
  const { app, c } = liveApp();
  const games = Array.from({ length: 100 }, () => game('pre'));
  const first = watch(() => draw(app, c, games));
  assert.equal(cards(c).length, 100);
  assert.equal(first.withOptions, 0, 'no toLocaleTimeString(options) per card');
  assert.equal(first.built, 1, 'one formatter for the whole list');
  const again = watch(() => app.renderLive(c));
  assert.equal(again.withOptions, 0);
  assert.equal(again.built, 0, 'the kept formatter is used again');
  const want = new Date(games[0].date).toLocaleTimeString([], OPTS);
  assert.ok(cards(c).every(h => h.includes('<div class="score-status">' + want + '</div>')));
});

test('live and finished games show no time and no time is worked out for them', () => {
  const { app, c } = liveApp();
  const games = [game('in'), game('post'), game('in'), game('post')];
  const seen = watch(() => draw(app, c, games));
  assert.equal(seen.withOptions, 0);
  assert.equal(seen.built, 0);
  const html = cards(c);
  // the tab sorts the list (live games first): count, do not index
  assert.equal(html.filter(h => h.includes('LIVE · 2nd 10:00')).length, 2);
  assert.equal(html.filter(h => h.includes('<div class="score-status">Final</div>')).length, 2);
});

test('a game without a usable start time still shows the feed\'s own text, or TBD', () => {
  const { app, c } = liveApp();
  draw(app, c, [game('pre', { date: '' }), game('pre', { date: 'not a date' }), game('pre', { date: '', startTime: '' })]);
  const html = cards(c);
  assert.ok(html[0].includes('<div class="score-status">2:30PM ET</div>'));
  assert.ok(html[1].includes('<div class="score-status">2:30PM ET</div>'));
  assert.ok(html[2].includes('<div class="score-status">TBD</div>'));
});

test('the kept formatter is built again when the phone\'s clock offset changes', () => {
  const { app, c } = liveApp();
  const games = [game('pre'), game('pre')];
  assert.equal(watch(() => draw(app, c, games)).built, 1);
  const realOff = Date.prototype.getTimezoneOffset;
  const now = new Date().getTimezoneOffset();
  Date.prototype.getTimezoneOffset = function () { return now + 60; };
  try {
    assert.equal(watch(() => app.renderLive(c)).built, 1, 'another offset: a new formatter');
    assert.equal(watch(() => app.renderLive(c)).built, 0, 'and kept again');
  } finally { Date.prototype.getTimezoneOffset = realOff; }
});

test('a browser that cannot build the formatter falls back to the old call', () => {
  const { app, c } = liveApp();
  const g = game('pre');
  const want = new Date(g.date).toLocaleTimeString([], OPTS);
  const RealDTF = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function () { throw new RangeError('no'); };
  try { draw(app, c, [g]); } finally { Intl.DateTimeFormat = RealDTF; }
  assert.ok(cards(c)[0].includes('<div class="score-status">' + want + '</div>'));
});
