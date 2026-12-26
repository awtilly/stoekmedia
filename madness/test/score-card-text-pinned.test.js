const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The card of one game on the Scores page: which row carries the winner and the loser mark, when a seed is shown,
 * the record and the score of each side. A one-character change in any of those lines passed the whole suite
 * (found by changing the page's lines one at a time). No app code changes with this file. */
let pagesLoaded = false;

/* The page writes its changing parts into elements it looks up by selector, and its cards into a grid. */
function scoresPage() {
  const grid = { children: [], replaceChildren(...nodes) { this.children = nodes; } };
  const els = {};
  const el = sel => els[sel] || (els[sel] = { textContent: '', style: {}, on: {}, classList: { add() {}, remove() {}, toggle(name, yes) { els[sel].on[name] = !!yes; } } });
  const c = {
    innerHTML: '',
    querySelector(sel) { return sel === '#live-grid' ? (this.innerHTML ? grid : null) : el(sel); },
    querySelectorAll() { return []; },
  };
  return { c, el, cards: () => grid.children.map(n => n.html) };
}

function setLive(games) {
  globalThis.__games = games;
  vm.runInThisContext('liveScores = globalThis.__games; _liveCardCache = new Map(); _liveScoresDay = null; liveLastRefresh = 0; liveLastError = false;');
  delete globalThis.__games;
}

function scoresApp(games) {
  const app = createApp({ phase: 'live' });
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = {
    addEventListener() {}, querySelector() { return null; }, getElementById() { return null; },
    createElement() {
      const tpl = { innerHTML: '' };
      tpl.content = { get firstElementChild() { const html = tpl.innerHTML; return { html, dataset: { gid: (/data-gid="([^"]*)"/.exec(html) || [])[1] } }; } };
      return tpl;
    },
  };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  setLive(games);
  app.S.liveScoresFilter = 'all';
  app.S.liveScoresDate = null;
  return app;
}

const side = more => Object.assign({ name: 'Gamma Poly', ncaaId: 'gamma-poly-x', abbr: 'GPX', seed: 5, score: '', record: '', winner: false }, more);
const game = (state, away, home) => ({ id: 'g1', state, away: side(away), home: side(Object.assign({ name: 'Delta A&M', ncaaId: 'delta-am-x', abbr: 'DAX' }, home)),
  date: '', startTime: '7:00 PM', shortDetail: '', note: '', broadcast: '', venue: '' });

/* The one card of a one-game day, cut into its two team rows: [away, home]. */
function rows(g) {
  const app = scoresApp([g]);
  const page = scoresPage();
  try { app.eval('renderLive')(page.c); } finally { setLive([]); }
  const cards = page.cards();
  assert.equal(cards.length, 1, 'one game, one card');
  const parts = cards[0].split('score-team-row');
  assert.equal(parts.length, 3, 'a card has two team rows');
  return parts.slice(1).map(row => ({
    marks: row.slice(0, row.indexOf('"')).split(' ').filter(Boolean),
    span: name => { const m = new RegExp('class="' + name + '">([^<]*)<').exec(row); assert.ok(m, name + ' is on the row'); return m[1]; },
  }));
}
const SIDES = [['away', 0], ['home', 1]];
const on = (which, more) => which === 'away' ? [more, {}] : [{}, more];

test('a finished game marks the side the feed names as the winner, and the other side as the loser', () => {
  for (const [which, i] of SIDES) {
    const r = rows(game('post', ...on(which, { winner: true })));
    assert.deepEqual(r[i].marks, ['winner'], which + ' won');
    assert.deepEqual(r[1 - i].marks, ['loser'], 'the other side lost');
  }
});

test('a finished game the feed names no winner for marks no winner', () => {
  const r = rows(game('post'));
  assert.deepEqual(r[0].marks, ['loser']);
  assert.deepEqual(r[1].marks, ['loser']);
});

test('a game still in progress or not started carries neither mark, whatever the feed says about a winner', () => {
  for (const state of ['in', 'pre']) {
    for (const [which, i] of SIDES) {
      const r = rows(game(state, ...on(which, { winner: true })));
      assert.deepEqual(r[i].marks, [], state + ', ' + which + ' named as winner');
      assert.deepEqual(r[1 - i].marks, [], state + ', the other side');
    }
  }
});

test('seeds 1 to 16 are shown beside the team', () => {
  for (const [which, i] of SIDES) {
    for (const seed of [1, 5, 16]) {
      assert.equal(rows(game('pre', ...on(which, { seed })))[i].span('team-seed'), String(seed), which + ' seed ' + seed);
    }
  }
});

test('a seed above 16 (the feed\'s number for "not seeded") is not shown', () => {
  for (const [which, i] of SIDES) {
    for (const seed of [17, 99]) {
      assert.equal(rows(game('pre', ...on(which, { seed })))[i].span('team-seed'), '', which + ' seed ' + seed);
    }
  }
});

test('a team without a seed shows an empty seed, not "0", "null" or "undefined"', () => {
  for (const [which, i] of SIDES) {
    for (const seed of [0, null, undefined, '']) {
      assert.equal(rows(game('pre', ...on(which, { seed })))[i].span('team-seed'), '', which + ' seed ' + String(seed));
    }
  }
});

test('the record of each side is shown when the feed has one, and is empty when it has none', () => {
  for (const [which, i] of SIDES) {
    const r = rows(game('pre', ...on(which, { record: '25-9' })));
    assert.equal(r[i].span('team-record'), '25-9', which);
    assert.equal(r[1 - i].span('team-record'), '', 'the side without a record');
    assert.equal(rows(game('pre', ...on(which, { record: undefined })))[i].span('team-record'), '', which + ' with no record field');
  }
});

test('the score of each side is the feed\'s score, for a game in progress and for a finished one', () => {
  for (const state of ['in', 'post']) {
    for (const [which, i] of SIDES) {
      assert.equal(rows(game(state, ...on(which, { score: '72' })))[i].span('team-score'), '72', state + ' ' + which);
    }
  }
});

test('a side without a score shows 0 once the game has started and nothing before it has', () => {
  for (const [which, i] of SIDES) {
    for (const score of ['', undefined]) {
      assert.equal(rows(game('in', ...on(which, { score })))[i].span('team-score'), '0', which + ' in progress');
      assert.equal(rows(game('post', ...on(which, { score })))[i].span('team-score'), '0', which + ' finished');
      assert.equal(rows(game('pre', ...on(which, { score })))[i].span('team-score'), '', which + ' not started');
    }
  }
});
