const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The card of one game on the Scores page, the parts beside the two team rows: the card's own mark (live, final),
 * the status line ("LIVE · 2nd 4:10", "Final", or the start time), the note, the TV channel and the arena, which
 * are drawn only when the feed has them, and the owner beside a team of the pool, set off when the owner is me. */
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
function scoresApp(games, me = null) {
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
  app.getMyPlayerId = () => me;
  app.S.liveScoresFilter = 'all';
  app.S.liveScoresDate = null;
  // The pool: Ann owns Gamma Poly, Bo owns Delta A&M.
  app.S.teams = [{ id: 't1', name: 'Gamma Poly', ncaaId: 'gamma-poly-x', seed: 5, region: 'South' }, { id: 't2', name: 'Delta A&M', ncaaId: 'delta-am-x', seed: 12, region: 'South' }];
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['t1'] }, { id: 'p2', name: 'Bo <b>', teamIds: ['t2'] }];
  return app;
}
const side = more => Object.assign({ name: 'Gamma Poly', ncaaId: 'gamma-poly-x', abbr: 'GPX', seed: 5, score: '', record: '', winner: false }, more);
const game = (state, more) => Object.assign({ id: 'g1', state, away: side(), home: side({ name: 'Delta A&M', ncaaId: 'delta-am-x', abbr: 'DAX', seed: 12 }),
  date: '', startTime: '7:00 PM', shortDetail: '', note: '', broadcast: '', venue: '' }, more);
/* The one card of a one-game day. */
function card(g, me = null) {
  const app = scoresApp([g], me);
  const page = scoresPage();
  try { app.eval('renderLive')(page.c); } finally { setLive([]); }
  const cards = page.cards();
  assert.equal(cards.length, 1, 'one game, one card');
  return cards[0];
}
const cardMarks = html => { const m = html.match(/^<div class="score-card ([^"]*)" data-gid="([^"]*)">/); assert.ok(m, 'a card starts with its marks and its game'); return [m[1].split(' ').filter(Boolean).join(' '), m[2]]; };
const status = html => { const m = html.match(/<div class="score-status">([^<]*)<\/div>/); assert.ok(m, 'the card has a status line'); return m[1]; };
const extras = html => [...html.matchAll(/<div class="(score-note|score-broadcast)">([^<]*)<\/div>/g)].map(m => [m[1], m[2]]);
const owners = html => [...html.matchAll(/<span class="(own(?: me)?)"><span class="pdot" style="background:([^"]*)"><\/span>([^<]*)<\/span>/g)].map(m => [m[1], m[2], m[3]]);

test('the card is marked live while the game is on, final when it is over, and neither before it starts', () => {
  assert.deepEqual(cardMarks(card(game('in'))), ['live', 'g1']);
  assert.deepEqual(cardMarks(card(game('post'))), ['final', 'g1']);
  assert.deepEqual(cardMarks(card(game('pre'))), ['', 'g1']);
  assert.deepEqual(cardMarks(card(game('pre', { id: 'a"b' }))), ['', 'a&quot;b']);
});

test('the status line: LIVE with the feed\'s clock, Final, or the start time', () => {
  assert.equal(status(card(game('in', { shortDetail: '2nd 4:10' }))), 'LIVE · 2nd 4:10');
  assert.equal(status(card(game('post', { shortDetail: 'whatever' }))), 'Final');
  assert.equal(status(card(game('pre', { shortDetail: 'whatever' }))), '7:00 PM');
  assert.equal(status(card(game('pre', { startTime: '' }))), 'TBD');
  assert.equal(status(card(game('in', { shortDetail: '<i>&' }))), 'LIVE · &lt;i&gt;&amp;');
  assert.equal(status(card(game('pre', { startTime: '<i>&' }))), '&lt;i&gt;&amp;');
});

test('the note, the TV channel and the arena are drawn only when the feed has them, in that order', () => {
  assert.deepEqual(extras(card(game('pre'))), []);
  assert.deepEqual(extras(card(game('pre', { note: 'First Round' }))), [['score-note', 'First Round']]);
  assert.deepEqual(extras(card(game('pre', { broadcast: 'CBS' }))), [['score-broadcast', 'CBS']]);
  assert.deepEqual(extras(card(game('pre', { venue: 'The Dome' }))), [['score-broadcast', 'The Dome']]);
  assert.deepEqual(extras(card(game('post', { note: 'South <1>', broadcast: 'T&T', venue: 'O\'Hall' }))),
    [['score-note', 'South &lt;1&gt;'], ['score-broadcast', 'T&amp;T'], ['score-broadcast', 'O&#39;Hall']]);
});

test('the owner stands beside a team of the pool, in the owner\'s colour, written out safely', () => {
  const html = card(game('pre'));
  assert.deepEqual(owners(html), [['own', '#1F5FAD', 'Ann'], ['own', '#7A4EAB', 'Bo &lt;b&gt;']]);
  // Away first: Ann's team is the away side here, and the home side when the feed lists the game the other way round.
  const swapped = card(game('pre', { away: side({ name: 'Delta A&M', ncaaId: 'delta-am-x', abbr: 'DAX' }), home: side() }));
  assert.deepEqual(owners(swapped).map(o => o[2]), ['Bo &lt;b&gt;', 'Ann']);
  // A team nobody in the pool has: no owner beside it.
  const stranger = card(game('pre', { home: side({ name: 'Omega Tech', ncaaId: 'omega-tech-x', abbr: 'OTX' }) }));
  assert.deepEqual(owners(stranger), [['own', '#1F5FAD', 'Ann']]);
});

test('my own name is set off, nobody else\'s', () => {
  assert.deepEqual(owners(card(game('pre'), 'p1')).map(o => o[0]), ['own me', 'own']);
  assert.deepEqual(owners(card(game('pre'), 'p2')).map(o => o[0]), ['own', 'own me']);
  assert.deepEqual(owners(card(game('pre'), 'gone')).map(o => o[0]), ['own', 'own']);
  assert.deepEqual(owners(card(game('pre'), null)).map(o => o[0]), ['own', 'own']);
});
