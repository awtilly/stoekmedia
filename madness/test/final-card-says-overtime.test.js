const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The status line of a finished game on the Scores page. The feed marks a game that went to overtime
 * ("FINAL (OT)", "FINAL (2OT)"), and the app carries that mark, but the card only said "Final": a 91-89 result
 * after two overtimes read like any other. The card now says "Final (OT)" / "Final (2OT)". */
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
const game = (state, more) => Object.assign({ id: 'ot1', state, away: side(), home: side({ name: 'Delta A&M', ncaaId: 'delta-am-x', abbr: 'DAX', seed: 12, score: '89', winner: false }),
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

test('a final that went to overtime says so, with the number of overtimes', () => {
  assert.equal(status(game('post', { shortDetail: 'FINAL (OT)' })), 'Final (OT)');
  assert.equal(status(game('post', { shortDetail: 'FINAL (2OT)' })), 'Final (2OT)');
  assert.equal(status(game('post', { shortDetail: 'FINAL (3OT)' })), 'Final (3OT)');
  assert.equal(status(game('post', { shortDetail: 'Final (ot)' })), 'Final (OT)');
});

test('a final in regulation, or one whose mark the app does not know, still says "Final" and nothing else', () => {
  assert.equal(status(game('post', { shortDetail: 'FINAL' })), 'Final');
  assert.equal(status(game('post', { shortDetail: '' })), 'Final');
  assert.equal(status(game('post', { shortDetail: undefined })), 'Final');
  assert.equal(status(game('post', { shortDetail: 'whatever' })), 'Final');
  assert.equal(status(game('post', { shortDetail: 'FINAL (<b>OT</b>)' })), 'Final'); // no text of the feed's reaches the card from here
  assert.equal(status(game('post', { shortDetail: 'FINAL (FORFEIT)' })), 'Final');
});

test('a game still being played or not yet started is drawn as before, overtime or not', () => {
  assert.equal(status(game('in', { shortDetail: 'OT 2:10' })), 'LIVE · OT 2:10');
  assert.equal(status(game('in', { shortDetail: '(OT)' })), 'LIVE · (OT)');
  assert.equal(status(game('pre', { shortDetail: 'FINAL (OT)' })), '7:00 PM');
});

test('the mark comes through from the feed as NCAA.com sends it', () => {
  const feedSide = (short, seo, score, winner) => ({ score, names: { char6: seo.slice(0, 4).toUpperCase(), short, seo, full: '' }, winner, seed: '', description: '', rank: '' });
  const feedGame = finalMessage => ({ games: [{ game: { gameID: '6652717', away: feedSide('Providence', 'providence', '88', false), home: feedSide('Syracuse', 'syracuse', '90', true),
    finalMessage, title: 'Providence Syracuse', network: '', startTime: '12:00 PM ET', startTimeEpoch: '1797699600', gameState: 'final', startDate: '12/19/2026',
    currentPeriod: finalMessage === 'FINAL' ? 'FINAL' : 'FINAL - OT', contestClock: '0:00', bracketId: '', bracketRound: '' } }] });
  const app = createApp({ phase: 'live' });
  const parse = msg => app.eval('ncaa').parseScoreboard(feedGame(msg));
  assert.equal(statusOf(parse('FINAL (OT)')), 'Final (OT)');
  assert.equal(statusOf(parse('FINAL (2OT)')), 'Final (2OT)');
  assert.equal(statusOf(parse('FINAL')), 'Final');
});
