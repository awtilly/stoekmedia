const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* On the Scores page a First Four game is played by two teams that are not in the pool's team list themselves:
 * the list holds one "A / B" slot for both. The card still shows who drafted that slot, until the slot is settled.
 * No test reached that lookup (found by listing the lines the whole suite never runs). No app code changes with
 * this file. */
let pagesLoaded = false;

/* The page updates its cards in place, so the stand-in container keeps a grid whose cards are the HTML text of
 * each card. */
function scoresPage() {
  const grid = { children: [], replaceChildren(...nodes) { this.children = nodes; } };
  const plain = () => ({ textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {} } });
  const c = {
    innerHTML: '',
    querySelector(sel) { return sel === '#live-grid' ? (this.innerHTML ? grid : null) : plain(); },
    querySelectorAll() { return []; },
  };
  return { c, cards: () => grid.children.map(el => el.html) };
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
  globalThis.__games = games;
  vm.runInThisContext('liveScores = globalThis.__games; _liveCardCache = new Map();');
  delete globalThis.__games;
  app.S.liveScoresFilter = 'all';
  return app;
}

function draw(app) {
  const page = scoresPage();
  try { app.eval('renderLive')(page.c); } finally { vm.runInThisContext('liveScores = []; _liveCardCache = new Map();'); }
  return page.cards();
}

const side = (name, ncaaId, abbr, extra) => Object.assign({ name, ncaaId, abbr, seed: 16, score: '', record: '', winner: false }, extra);
const game = (id, away, home, extra) => Object.assign({ id, state: 'pre', away, home, date: '', startTime: '7:00 PM', shortDetail: '', note: '', broadcast: '', venue: '' }, extra);

/* The slot "Alpha Tech / Beta State" replaces the pool's South 16 seed; Zebedee drafted it. */
function withSlot(app, slotExtra) {
  const slot = Object.assign({ id: 'pi', name: 'Alpha Tech / Beta State', seed: 16, region: 'South', playIn: true, playInResolved: false,
    playInTeams: [{ name: 'Alpha Tech', ncaaId: 'alpha-tech-x', abbr: 'ATX' }, { name: 'Beta State', ncaaId: 'beta-state-x', abbr: 'BSX' }] }, slotExtra);
  app.S.teams = app.S.teams.filter(t => !(t.region === 'South' && t.seed === 16)).concat([slot]);
  app.S.players = [{ id: 'p1', name: 'Zebedee', teamIds: ['pi'] }, { id: 'p2', name: 'Quillon', teamIds: [] }];
  return slot;
}

const rows = html => html.split('score-team-row').slice(1);

test('a First Four game shows the owner of the "A / B" slot on both of its teams', () => {
  const app = scoresApp([game('ff-1', side('Alpha Tech', 'alpha-tech-x', 'ATX'), side('Beta State', 'beta-state-x', 'BSX'))]);
  withSlot(app);
  const cards = draw(app);
  assert.equal(cards.length, 1);
  const r = rows(cards[0]);
  assert.equal(r.length, 2);
  assert.match(r[0], /Alpha Tech/);
  assert.match(r[0], /Zebedee/, 'the away team is one of the slot\'s two');
  assert.match(r[1], /Beta State/);
  assert.match(r[1], /Zebedee/, 'the home team is the other');
});

test('the slot is found by the short name alone when the score carries no NCAA id', () => {
  const app = scoresApp([game('ff-2', side('Alpha Tech', '', 'ATX'), side('Beta State', undefined, 'BSX'))]);
  withSlot(app);
  const r = rows(draw(app)[0]);
  assert.match(r[0], /Zebedee/);
  assert.match(r[1], /Zebedee/);
});

test('the slot is found by the NCAA id alone when the short names differ', () => {
  const app = scoresApp([game('ff-3', side('Alpha Tech', 'alpha-tech-x', 'ALPHA'), side('Beta State', 'beta-state-x', ''))]);
  withSlot(app);
  const r = rows(draw(app)[0]);
  assert.match(r[0], /Zebedee/);
  assert.match(r[1], /Zebedee/);
});

test('a team that is in neither the list nor a slot has no owner on its card', () => {
  const app = scoresApp([game('g-4', side('Gamma Poly', 'gamma-poly-x', 'GPX'), side('Beta State', 'beta-state-x', 'BSX'))]);
  withSlot(app);
  const r = rows(draw(app)[0]);
  assert.doesNotMatch(r[0], /Zebedee|Quillon/, 'nobody drafted Gamma Poly');
  assert.match(r[1], /Zebedee/);
});

test('two sides without any id never match a slot whose teams have none either', () => {
  const app = scoresApp([game('g-5', side('Gamma Poly', '', ''), side('Delta A&M', undefined, undefined))]);
  withSlot(app, { playInTeams: [{ name: 'Alpha Tech' }, { name: 'Beta State', ncaaId: '', abbr: '' }] });
  const r = rows(draw(app)[0]);
  assert.doesNotMatch(r[0], /Zebedee/);
  assert.doesNotMatch(r[1], /Zebedee/);
});

test('once the slot is settled the team that lost the First Four game shows no owner', () => {
  const app = scoresApp([game('ff-6', side('Alpha Tech', 'alpha-tech-x', 'ATX', { winner: true, score: '70' }), side('Beta State', 'beta-state-x', 'BSX', { score: '61' }), { state: 'post' })]);
  withSlot(app, { name: 'Alpha Tech', ncaaId: 'alpha-tech-x', abbr: 'ATX', playInResolved: true });
  const r = rows(draw(app)[0]);
  assert.match(r[0], /Zebedee/, 'the winner is the slot\'s team now');
  assert.doesNotMatch(r[1], /Zebedee/, 'the loser is nobody\'s team');
});

test('a team of the list itself is found before any slot is looked at', () => {
  const app = scoresApp([]);
  withSlot(app);
  const own = app.S.teams.find(t => !t.playIn);
  own.ncaaId = 'alpha-tech-x';
  app.S.players[1].teamIds = [own.id];
  const g = game('g-7', side(own.name, 'alpha-tech-x', 'ZZZ'), side('Beta State', 'beta-state-x', 'BSX'));
  globalThis.__games = [g];
  vm.runInThisContext('liveScores = globalThis.__games;');
  delete globalThis.__games;
  const r = rows(draw(app)[0]);
  assert.match(r[0], /Quillon/, 'the list entry with that NCAA id wins');
  assert.doesNotMatch(r[0], /Zebedee/);
  assert.match(r[1], /Zebedee/);
});
