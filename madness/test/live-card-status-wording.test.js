const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The status line of a game being played on the Scores page. The feed sends a period and a clock with every live
 * game, and the card printed both as they came: "LIVE · HALFTIME 0:00" for the whole break, "LIVE · 2nd 00:00" once
 * regulation had ended, "LIVE · 2nd 02:38" with the clock's leading zero. A clock standing at zero is now left out
 * and the leading zero dropped. The wording in these tests is what NCAA.com sent on the evening of 2026-12-29. */
let pagesLoaded = false;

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
  app.getMyPlayerId = () => null;
  app.S.liveScoresFilter = 'all';
  app.S.liveScoresDate = null;
  app.S.teams = [];
  app.S.players = [];
  return app;
}
const side = more => Object.assign({ name: 'Gamma Poly', ncaaId: 'gamma-poly-x', abbr: 'GPX', seed: 5, score: '91', record: '', winner: true }, more);
const game = (state, more) => Object.assign({ id: 'lv1', state, away: side(), home: side({ name: 'Delta A&M', ncaaId: 'delta-am-x', abbr: 'DAX', seed: 12, score: '89', winner: false }),
  date: '', startTime: '7:00 PM', shortDetail: '', note: '', broadcast: '', venue: '' }, more);
/* The status line of the one card of a one-game day. */
function statusOf(games) {
  const app = scoresApp(games);
  const page = scoresPage();
  try { app.eval('renderLive')(page.c); } finally { setLive([]); }
  const cards = page.cards();
  assert.equal(cards.length, 1, 'one game, one card');
  const m = cards[0].match(/<div class="score-status">([^<]*)<\/div>/);
  assert.ok(m, 'the card has a status line');
  return m[1];
}
const status = g => statusOf([g]);

test('halftime says "Halftime", without a clock at zero', () => {
  assert.equal(status(game('in', { shortDetail: 'HALFTIME 0:00' })), 'LIVE · Halftime');
  assert.equal(status(game('in', { shortDetail: 'HALFTIME 00:00' })), 'LIVE · Halftime');
  assert.equal(status(game('in', { shortDetail: 'Half 0:00' })), 'LIVE · Halftime');
});

test('a period whose clock stands at zero shows the period alone', () => {
  assert.equal(status(game('in', { shortDetail: '2nd 00:00' })), 'LIVE · 2nd');
  assert.equal(status(game('in', { shortDetail: '1st 0:00' })), 'LIVE · 1st');
  assert.equal(status(game('in', { shortDetail: 'OT 00:00' })), 'LIVE · OT');
});

test('a running clock loses its leading zero and nothing else', () => {
  assert.equal(status(game('in', { shortDetail: '2nd 02:38' })), 'LIVE · 2nd 2:38');
  assert.equal(status(game('in', { shortDetail: '1st 04:25' })), 'LIVE · 1st 4:25');
  assert.equal(status(game('in', { shortDetail: '2nd 18:22' })), 'LIVE · 2nd 18:22');
  assert.equal(status(game('in', { shortDetail: '2nd 10:00' })), 'LIVE · 2nd 10:00');
  assert.equal(status(game('in', { shortDetail: '2nd 20:00' })), 'LIVE · 2nd 20:00');
  assert.equal(status(game('in', { shortDetail: '2nd 00:07' })), 'LIVE · 2nd 0:07');
  assert.equal(status(game('in', { shortDetail: '2nd 0:07' })), 'LIVE · 2nd 0:07');
  assert.equal(status(game('in', { shortDetail: 'OT 2:10' })), 'LIVE · OT 2:10');
  assert.equal(status(game('in', { shortDetail: '00:45' })), 'LIVE · 0:45');
});

test('text the card does not know is printed as it came, escaped', () => {
  assert.equal(status(game('in', { shortDetail: '' })), 'LIVE · ');
  assert.equal(status(game('in', { shortDetail: undefined })), 'LIVE · ');
  assert.equal(status(game('in', { shortDetail: '0:00' })), 'LIVE · 0:00');
  assert.equal(status(game('in', { shortDetail: '2nd' })), 'LIVE · 2nd');
  assert.equal(status(game('in', { shortDetail: 'HALFTIME' })), 'LIVE · HALFTIME');
  assert.equal(status(game('in', { shortDetail: 'Delayed' })), 'LIVE · Delayed');
  assert.equal(status(game('in', { shortDetail: '2nd half 12:00:00' })), 'LIVE · 2nd half 12:00:00');
  assert.equal(status(game('in', { shortDetail: 'a&b 0:00' })), 'LIVE · a&amp;b');
});

test('a finished game and a game not yet started are drawn as before', () => {
  assert.equal(status(game('post', { shortDetail: 'FINAL' })), 'Final');
  assert.equal(status(game('post', { shortDetail: 'FINAL (OT)' })), 'Final (OT)');
  assert.equal(status(game('pre', { shortDetail: 'HALFTIME 0:00' })), '7:00 PM');
});

test('the live wording comes through from the feed as NCAA.com sends it', () => {
  const feedSide = (short, seo, score) => ({ score, names: { char6: seo.slice(0, 4).toUpperCase(), short, seo, full: '' }, winner: false, seed: '', description: '', rank: '' });
  const feedGame = (finalMessage, currentPeriod, contestClock) => ({ games: [{ game: { gameID: '6653344', away: feedSide('Valparaiso', 'valparaiso', '72'), home: feedSide('Bradley', 'bradley', '72'),
    finalMessage, title: 'Valparaiso Bradley', network: '', startTime: '9:00 PM ET', startTimeEpoch: '1798596000', gameState: 'live', startDate: '12/29/2026',
    currentPeriod, contestClock, bracketId: '', bracketRound: '' } }] });
  const app = createApp({ phase: 'live' });
  const parse = (...a) => app.eval('ncaa').parseScoreboard(feedGame(...a));
  assert.equal(statusOf(parse('2ND HALF', '2nd', '02:38')), 'LIVE · 2nd 2:38');
  assert.equal(statusOf(parse('HALF', 'HALFTIME', '0:00')), 'LIVE · Halftime');
  assert.equal(statusOf(parse('END 2ND', '2nd', '00:00')), 'LIVE · 2nd');
  assert.equal(statusOf(parse('1ST HALF', '1st', '04:25')), 'LIVE · 1st 4:25');
  assert.equal(statusOf(parse('2ND HALF', '2nd', '18:22')), 'LIVE · 2nd 18:22');
});
