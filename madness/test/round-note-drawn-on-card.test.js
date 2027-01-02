const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');
const serverParse = require('../functions/ncaa-parse');

/* The round line under a score card, as the Scores page really draws it. From 2027 NCAA.com titles the first games
 * "Opening Round" followed by the code of a trademark sign. Scores can come from the document the scheduled server
 * function writes, and the page shows that document's games as they are: whatever the server's reader left in the
 * round line arrives at the card. These tests draw the card and read the line a player would see. */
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
  return { c, cards: () => grid.children.map(n => n.html) };
}
function resetLive() {
  vm.runInThisContext('liveScores = []; _liveCardCache = new Map(); _liveScoresDay = null; liveLastRefresh = 0; liveLastError = false; _scoreboardFresh = false;');
}
function scoresApp() {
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
  resetLive();
  app.getMyPlayerId = () => null;
  app.S.liveScoresFilter = 'all';
  app.S.liveScoresDate = null;
  return app;
}
/* The cards of the page after `put(app)` has handed it the day's games. */
function cardsAfter(put) {
  const app = scoresApp();
  const page = scoresPage();
  try { put(app); app.eval('renderLive')(page.c); return page.cards(); } finally { resetLive(); }
}
const noteLines = html => [...html.matchAll(/<div class="score-note">([^<]*)<\/div>/g)].map(m => m[1]);

/* One tournament game of the recorded 2026 scoreboard, its round titled as NCAA.com titles it. */
function feedWithRound(title) {
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ncaa-scoreboard-sample.json'), 'utf8'));
  const entry = day.games.find(x => x.game && x.game.championshipGame && x.game.championshipGame.round);
  assert.ok(entry, 'the recorded day has a tournament game');
  const g = JSON.parse(JSON.stringify(entry.game));
  g.championshipGame.round.title = title;
  return { games: [{ game: g }] };
}
const ts = ms => ({ toMillis: () => ms });

test('a game from the server document, its round read by the server reader from "Opening Round&#8482;": the card says "Opening Round"', () => {
  const events = serverParse.parseScoreboard(feedWithRound('Opening Round&#8482;'));
  assert.equal(events.length, 1);
  assert.match(events[0].note, /^NCAA Tournament - Opening Round/, 'the server reader names the round');
  const cards = cardsAfter(app => {
    assert.equal(app.applyCachedScoreboard({ events, fetchedAt: ts(Date.now() - 5000) }, false), true, 'the page takes the document');
  });
  assert.equal(cards.length, 1, 'one game, one card');
  assert.deepEqual(noteLines(cards[0]), ['NCAA Tournament - Opening Round']);
  assert.ok(!/8482|trade/.test(cards[0]) && !cards[0].includes(String.fromCharCode(0x2122)), 'nothing of the sign is left anywhere on the card');
});

test('the same for the older title "First Four&#174;" and for a title without a sign', () => {
  for (const [title, line] of [['First Four&#174;', 'NCAA Tournament - First Four'], ['Second Round', 'NCAA Tournament - Second Round']]) {
    const events = serverParse.parseScoreboard(feedWithRound(title));
    const cards = cardsAfter(app => { app.applyCachedScoreboard({ events, fetchedAt: ts(Date.now() - 5000) }, false); });
    assert.equal(cards.length, 1, title);
    assert.deepEqual(noteLines(cards[0]), [line], title);
  }
});

const side = more => Object.assign({ name: 'Gamma Poly', ncaaId: 'gamma-poly-x', abbr: 'GPX', seed: 5, score: '', record: '', winner: false }, more);
const game = note => ({ id: 'g1', state: 'pre', away: side(), home: side({ name: 'Delta A&M', ncaaId: 'delta-am-x', abbr: 'DAX', seed: 12 }),
  date: '', startTime: '7:00 PM', shortDetail: '', note, broadcast: '', venue: '' });
const drawn = note => {
  const cards = cardsAfter(() => { globalThis.__games = [game(note)]; vm.runInThisContext('liveScores = globalThis.__games;'); delete globalThis.__games; });
  assert.equal(cards.length, 1, 'one game, one card');
  return noteLines(cards[0]);
};

test('a round line that arrives with a sign in it, however the sign is written, is drawn without it', () => {
  for (const sign of ['&#8482;', '&trade;', String.fromCharCode(0x2122), '&#174;', '&reg;', String.fromCharCode(0xae)]) {
    assert.deepEqual(drawn('NCAA Tournament - Opening Round' + sign), ['NCAA Tournament - Opening Round'], JSON.stringify(sign));
  }
});

test('everything else on the round line is still drawn escaped, and a game without a round has no line', () => {
  assert.deepEqual(drawn('A&M Classic <b>day 2</b>'), ['A&amp;M Classic &lt;b&gt;day 2&lt;/b&gt;']);
  assert.deepEqual(drawn('NCAA Tournament - First Round'), ['NCAA Tournament - First Round']);
  assert.deepEqual(drawn(''), []);
});
