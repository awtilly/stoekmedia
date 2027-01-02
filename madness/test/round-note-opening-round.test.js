const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The 2027 bracket on NCAA.com (read 2026-12-31) has 76 teams: round 1 is twelve games and is titled
 * "Opening Round&#8482;", no longer "First Four&#174;". The Scores tab prints a game's round under its card and
 * escapes it, so a mark the parser does not strip is shown letter for letter ("Opening Round&#8482;"). The parser
 * knew the registered mark only; it now takes the trademark sign off as well. */
function game(title) {
  return { game: {
    gameID: '7001', bracketId: 101, bracketRound: 1, gameState: 'pre', startTime: '6:40 PM ET', startTimeEpoch: '1805236800',
    championshipGame: { round: { roundNumber: 1, title, subtitle: '3/16-3/17' } },
    away: { names: { short: 'Howard', char6: 'HOW', seo: 'howard' }, seed: '16', score: '' },
    home: { names: { short: 'UMBC', char6: 'UMBC', seo: 'umbc' }, seed: '16', score: '' }
  } };
}
const note = title => createApp().ncaa.parseScoreboard({ games: [game(title)] })[0].note;

test('the 2027 round title "Opening Round&#8482;" is shown without the mark', () => {
  assert.equal(note('Opening Round&#8482;'), 'NCAA Tournament - Opening Round');
});

test('the trademark sign is taken off however it is written', () => {
  assert.equal(note('Opening Round&trade;'), 'NCAA Tournament - Opening Round');
  assert.equal(note('Opening Round™'), 'NCAA Tournament - Opening Round');
});

test('the titles of 2026 read as before', () => {
  assert.equal(note('First Four&#174;'), 'NCAA Tournament - First Four');
  assert.equal(note('Sweet 16&#174;'), 'NCAA Tournament - Sweet 16');
  assert.equal(note('FINAL FOUR&#174;'), 'NCAA Tournament - FINAL FOUR');
  assert.equal(note('First Round'), 'NCAA Tournament - First Round');
  assert.equal(note(''), 'NCAA Tournament');
});

test('no round title of the 2027 bracket leaves an "&" in the note', () => {
  // the seven titles of the 2027 bracket as NCAA.com answered on 2026-12-31
  for (const t of ['Opening Round&#8482;', 'First Round', 'Second Round', 'Sweet 16&#174;', 'Elite Eight&#174;', 'FINAL FOUR&#174;', 'Championship']) {
    assert.ok(!/[&;]/.test(note(t)), t + ' -> ' + note(t));
  }
});
