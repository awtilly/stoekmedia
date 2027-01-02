const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The 2027 bracket on NCAA.com (its frame was read on 2026-12-31) has 76 teams and twelve opening games, and it lists
 * no team it does not know yet: every game's team list is empty. Nobody has seen what a first-round game lists on
 * Selection Sunday for the slot that waits for an opening game; the recorded 2026 bracket was taken after those
 * games. If the slot is simply not listed, the import found 60 of 64 slots in 2026's shape and would find 52 of 64 in
 * 2027's. A slot the first-round game does not list is now taken from the opening game that feeds it. */
const real = () => JSON.parse(JSON.stringify(require('./fixtures/ncaa-bracket-2026.json')));
const opening = c => c.games.filter(g => Math.floor(g.bracketId / 100) === 1);
// before the opening games: nobody has won; `slot` says what the first-round game shows for the waiting slot
function before(slot) {
  const d = real(), c = d.championships[0];
  for (const g of opening(c)) {
    g.gameState = 'P'; g.statusCodeDisplay = 'pre';
    const seed = g.teams[0].seed;
    for (const t of g.teams) { t.isWinner = false; t.score = ''; }
    const target = c.games.find(x => x.bracketPositionId === g.victorBracketPositionId);
    const i = target.teams.findIndex(t => t.seed === seed);
    assert.ok(i >= 0, 'the recorded first-round game lists the slot');
    if (slot === 'missing') target.teams.splice(i, 1);
  }
  return d;
}
const teamsOf = d => createApp().ncaa.tournamentTeams(d);

test('a waiting slot the first-round game does not list is taken from its opening game', () => {
  const listed = teamsOf(before('listed')), missing = teamsOf(before('missing'));
  assert.equal(listed.length, 64);
  assert.equal(listed.filter(t => t.playIn).length, 4);
  assert.deepEqual(missing, listed, 'the same 64 entries, in the same order, either way');
});

test('each such slot carries both teams, the seed they share and the region of the game it feeds', () => {
  const open = teamsOf(before('missing')).filter(t => t.playIn);
  assert.deepEqual(open.map(t => t.seed + ' ' + t.region + ' ' + t.name).sort(),
    ['11 Midwest Miami (Ohio) / SMU', '11 West Texas / NC State', '16 Midwest UMBC / Howard', '16 South Prairie View A&M / Lehigh'].sort());
  for (const t of open) {
    assert.equal(t.playInResolved, false);
    assert.equal(t.playInTeams.length, 2);
    assert.ok(t.playInTeams.every(p => p.ncaaId), 'both teams can be matched to a result later');
  }
});

test('an opening game already final and its slot still not listed: the winner has the slot', () => {
  const d = real(), c = d.championships[0];
  for (const g of opening(c)) {
    const target = c.games.find(x => x.bracketPositionId === g.victorBracketPositionId);
    target.teams.splice(target.teams.findIndex(t => t.seed === g.teams[0].seed), 1);
  }
  assert.deepEqual(teamsOf(d), teamsOf(real()));
});

test('the recorded 2026 bracket imports exactly as before: 64 entries, none added twice', () => {
  const teams = teamsOf(real());
  assert.equal(teams.length, 64);
  assert.equal(new Set(teams.map(t => t.seed + '_' + t.region)).size, 64);
  assert.equal(teams.filter(t => t.playIn).length, 0);
});

test('an opening game that cannot name a slot adds nothing', () => {
  const twoSeeds = before('missing');
  opening(twoSeeds.championships[0])[0].teams[1].seed = 15;
  assert.equal(teamsOf(twoSeeds).length, 63, 'two different seeds: left to the "incomplete bracket" question');
  const oneTeam = before('missing');
  opening(oneTeam.championships[0])[0].teams.pop();
  assert.equal(teamsOf(oneTeam).length, 63, 'one team known: the same');
  const noTarget = before('missing');
  opening(noTarget.championships[0])[0].victorBracketPositionId = 999;
  assert.equal(teamsOf(noTarget).length, 63, 'feeds no first-round game: the same');
  const empty = real();
  for (const g of empty.championships[0].games) g.teams = [];
  assert.equal(teamsOf(empty).length, 0, 'the frame without teams is still "no bracket yet"');
});

test('twelve opening games (2027): twelve waiting slots, 64 entries', () => {
  // the 2026 field with eight more first-round slots turned into opening games, none listed by its first-round game
  const d = before('missing'), c = d.championships[0];
  const taken = new Set(opening(c).map(g => g.victorBracketPositionId));
  let n = 0;
  for (const g of c.games.filter(x => Math.floor(x.bracketId / 100) === 2)) {
    if (n === 8 || taken.has(g.bracketPositionId)) continue;
    const t = g.teams.pop();
    n++;
    c.games.push({ bracketId: 104 + n, bracketPositionId: 104 + n, victorBracketPositionId: g.bracketPositionId, sectionId: 1, gameState: 'P',
      teams: [t, Object.assign({}, t, { nameShort: 'Extra ' + n, nameFull: 'Extra ' + n, seoname: 'extra-' + n })] });
  }
  assert.equal(opening(c).length, 12);
  const teams = teamsOf(d);
  assert.equal(teams.length, 64);
  assert.equal(new Set(teams.map(t => t.seed + '_' + t.region)).size, 64);
  assert.equal(teams.filter(t => t.playIn && !t.playInResolved).length, 12);
  for (const r of ['South', 'East', 'Midwest', 'West']) assert.equal(teams.filter(t => t.region === r).length, 16, r);
});
