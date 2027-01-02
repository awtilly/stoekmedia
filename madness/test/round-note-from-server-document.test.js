const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./_harness');

/* Scores can reach the Scores tab two ways: read by the app's own score reader, or taken as they are from the
 * document the scheduled server function writes. That document's round line is made by the server's copy of the
 * reader, which knows only the registered mark. So the line is cleaned once more where it is drawn. */
test('plainRoundNote takes the marks off a round line, however they are written', () => {
  const app = createApp();
  assert.equal(app.plainRoundNote('NCAA Tournament - Opening Round&#8482;'), 'NCAA Tournament - Opening Round');
  assert.equal(app.plainRoundNote('NCAA Tournament - Opening Round&trade;'), 'NCAA Tournament - Opening Round');
  assert.equal(app.plainRoundNote('NCAA Tournament - First Four&#174;'), 'NCAA Tournament - First Four');
  assert.equal(app.plainRoundNote('NCAA Tournament - Sweet 16&reg;'), 'NCAA Tournament - Sweet 16');
  assert.equal(app.plainRoundNote('NCAA Tournament - Opening Round' + String.fromCharCode(0x2122)), 'NCAA Tournament - Opening Round');
  assert.equal(app.plainRoundNote('NCAA Tournament - FINAL FOUR' + String.fromCharCode(0xae)), 'NCAA Tournament - FINAL FOUR');
});

test('plainRoundNote leaves every other line alone', () => {
  const app = createApp();
  for (const s of ['NCAA Tournament - First Round', 'NCAA Tournament', 'South <1>', 'A&M Classic', 'Tom & Jerry Invitational; day 2']) {
    assert.equal(app.plainRoundNote(s), s);
  }
  assert.equal(app.plainRoundNote(''), '');
  assert.equal(app.plainRoundNote(null), '');
  assert.equal(app.plainRoundNote(undefined), '');
  assert.equal(app.plainRoundNote(16), '16');
});

test('the score card draws its round line through plainRoundNote, still escaped', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  const lines = src.split(/\r?\n/).filter(l => l.includes('class="score-note"'));
  assert.equal(lines.length, 1, 'one place draws the round line');
  assert.ok(lines[0].includes('escapeHtml(plainRoundNote(game.note))'), lines[0].trim());
});
