const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The Scores page: which games each of its four filters shows, the order they are listed in (live, then upcoming,
 * then final), the numbers on the filter buttons, the LIVE mark, the date in the title, the owner shown beside a
 * team and the "Updated" text. A one-character change in any of those lines passed the whole suite (found by
 * changing the page's lines one at a time). No app code changes with this file. */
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
  return { c, el, ids: () => grid.children.map(n => n.dataset.gid), cards: () => grid.children.map(n => n.html) };
}

function setLive(games, extra) {
  globalThis.__games = games;
  vm.runInThisContext('liveScores = globalThis.__games; _liveCardCache = new Map(); _liveScoresDay = null; liveLastRefresh = 0; liveLastError = false;' + (extra || ''));
  delete globalThis.__games;
}

function scoresApp(games, extra) {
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
  setLive(games, extra);
  app.S.liveScoresFilter = 'all';
  app.S.liveScoresDate = null;
  return app;
}

function draw(app) {
  const page = scoresPage();
  try { app.eval('renderLive')(page.c); } finally { setLive([]); }
  return page;
}

const side = (name, ncaaId, abbr) => ({ name, ncaaId, abbr, seed: 5, score: '', record: '', winner: false });
const game = (id, state, away, home) => ({ id, state, away: away || side('Gamma Poly', 'gamma-poly-x', 'GPX'), home: home || side('Delta A&M', 'delta-am-x', 'DAX'),
  date: '', startTime: '7:00 PM', shortDetail: '', note: '', broadcast: '', venue: '' });

/* Handed over as the feed might: finals first, the live games last. */
const MIXED = () => [game('f1', 'post'), game('u1', 'pre'), game('l1', 'in'), game('f2', 'post'), game('u2', 'pre'), game('l2', 'in'), game('u3', 'pre')];

test('"All" lists every game: live first, then upcoming, then final, each group in the order it came', () => {
  const page = draw(scoresApp(MIXED()));
  assert.deepEqual(page.ids(), ['l1', 'l2', 'u1', 'u2', 'u3', 'f1', 'f2']);
});

test('"Live" lists the games in progress only', () => {
  const app = scoresApp(MIXED());
  app.S.liveScoresFilter = 'live';
  assert.deepEqual(draw(app).ids(), ['l1', 'l2']);
});

test('"Upcoming" lists the games that have not started only', () => {
  const app = scoresApp(MIXED());
  app.S.liveScoresFilter = 'upcoming';
  assert.deepEqual(draw(app).ids(), ['u1', 'u2', 'u3']);
});

test('"Final" lists the finished games only', () => {
  const app = scoresApp(MIXED());
  app.S.liveScoresFilter = 'final';
  assert.deepEqual(draw(app).ids(), ['f1', 'f2']);
});

test('upcoming games come before finished ones, and live ones before upcoming ones, whatever came first', () => {
  assert.deepEqual(draw(scoresApp([game('f1', 'post'), game('u1', 'pre')])).ids(), ['u1', 'f1']);
  assert.deepEqual(draw(scoresApp([game('u1', 'pre'), game('l1', 'in')])).ids(), ['l1', 'u1']);
  assert.deepEqual(draw(scoresApp([game('f1', 'post'), game('l1', 'in')])).ids(), ['l1', 'f1']);
});

test('a game in a state the page does not know is listed with the upcoming ones', () => {
  assert.deepEqual(draw(scoresApp([game('x1', 'delayed'), game('u1', 'pre')])).ids(), ['x1', 'u1'], 'beside an upcoming game: the order it came in');
  assert.deepEqual(draw(scoresApp([game('u1', 'pre'), game('x1', 'delayed')])).ids(), ['u1', 'x1']);
  assert.deepEqual(draw(scoresApp([game('f1', 'post'), game('x1', 'delayed')])).ids(), ['x1', 'f1'], 'before a finished game');
  assert.deepEqual(draw(scoresApp([game('x1', 'delayed'), game('l1', 'in')])).ids(), ['l1', 'x1'], 'after a live game');
});

test('the filter buttons carry the number of games of each kind, whichever filter is on', () => {
  for (const filter of ['all', 'final']) {
    const app = scoresApp(MIXED());
    app.S.liveScoresFilter = filter;
    const page = draw(app);
    assert.equal(page.el('#live-cnt-all').textContent, 7);
    assert.equal(page.el('#live-cnt-live').textContent, 2);
    assert.equal(page.el('#live-cnt-upcoming').textContent, 3);
    assert.equal(page.el('#live-cnt-final').textContent, 2);
    for (const k of ['all', 'live', 'upcoming', 'final']) {
      assert.equal(page.el(`.live-filter-btn[data-filter="${k}"]`).on.active, k === filter, k + ' is marked as chosen only when it is');
    }
  }
});

test('the LIVE mark beside the title shows only while a game is in progress', () => {
  assert.equal(draw(scoresApp(MIXED())).el('#live-pulse').style.display, '');
  assert.equal(draw(scoresApp([game('f1', 'post'), game('u1', 'pre')])).el('#live-pulse').style.display, 'none');
  assert.equal(draw(scoresApp([])).el('#live-pulse').style.display, 'none');
});

test('the title carries the day that was picked, read from its eight digits', () => {
  const days = [['20270319', 2027, 2, 19], ['20261231', 2026, 11, 31], ['20270401', 2027, 3, 1], ['20281110', 2028, 10, 10]];
  const seen = new Set();
  for (const [day, y, m, d] of days) {
    const app = scoresApp([]);
    app.S.liveScoresDate = day;
    const text = draw(app).el('#live-date').textContent;
    assert.equal(text, new Date(y, m, d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }), day);
    seen.add(text);
  }
  assert.equal(seen.size, days.length, 'four days, four different titles');
});

/* One team of the pool's list, drafted by Zebedee; the score names it its own way. */
function withOwnTeam(app, team) {
  app.S.teams = [Object.assign({ id: 't1', name: 'Alpha Tech', seed: 5, region: 'South', ncaaId: 'alpha-tech-x', abbr: 'ATX' }, team)];
  app.S.players = [{ id: 'p1', name: 'Zebedee', teamIds: ['t1'] }];
}
const awayRow = page => page.cards()[0].split('score-team-row')[1];

test('the owner is shown when only the NCAA id of the score matches the pool\'s team', () => {
  const app = scoresApp([game('g1', 'pre', side('Alpha Technical', 'alpha-tech-x', 'ALPHA'))]);
  withOwnTeam(app);
  assert.match(awayRow(draw(app)), /Zebedee/);
});

test('the owner is shown when only the short name matches', () => {
  const app = scoresApp([game('g1', 'pre', side('Alpha Technical', 'other-id', 'ATX'))]);
  withOwnTeam(app);
  assert.match(awayRow(draw(app)), /Zebedee/);
});

test('the owner is shown when only the name matches, in any letter case', () => {
  const app = scoresApp([game('g1', 'pre', side('ALPHA TECH', 'other-id', 'ALPHA'))]);
  withOwnTeam(app);
  assert.match(awayRow(draw(app)), /Zebedee/);
});

test('no owner beside a team that matches in nothing', () => {
  const app = scoresApp([game('g1', 'pre', side('Alpha Technical', 'other-id', 'ALPHA'))]);
  withOwnTeam(app);
  assert.doesNotMatch(awayRow(draw(app)), /Zebedee/);
});

test('one game on the list is enough for "Updated <time>"', () => {
  const at = new Date(2027, 2, 19, 20, 15, 0).getTime();
  const app = scoresApp([game('u1', 'pre')], 'liveLastRefresh = ' + at + ';');
  assert.equal(draw(app).el('#live-updated').textContent, 'Updated ' + new Date(at).toLocaleTimeString());
});
