const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Final Four page: the two semifinals show, for each team, whose it is (the owner's name at the right), the logo and
 * a highlight on the teams of the player who is looking. The two Championship slots were drawn by hand without any
 * of that: for the last game of the pool the page did not say who had the finalists. */
let pagesLoaded = false;
function finalFour() {
  const app = createApp();
  const area = { innerHTML: '' };
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'bracket-area' ? area : null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => 'p1';
  // One team per region, the four regional champions; Ann has East and South, Bo has Midwest, nobody has West.
  app.S.teams = ['East', 'Midwest', 'South', 'West'].map((region, i) => ({ id: 'tg' + i, name: region + ' U', seed: i + 1, region }));
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['tg0', 'tg2'] }, { id: 'p2', name: 'Bo', teamIds: ['tg1'] }];
  app.S.ffPairs = [['East', 'Midwest'], ['South', 'West']];
  app.S.bracket = { ff: [null, null, null] };
  ['East', 'Midwest', 'South', 'West'].forEach((region, i) => { app.S.bracket[region] = Array(15).fill(null); app.S.bracket[region][14] = 'tg' + i; });
  app.S.games = [];
  return { app, area };
}
// The slots of the Championship game: everything between the "Championship" heading and the champion box.
function titleSlots(area) {
  const from = area.innerHTML.indexOf('>Championship</div>');
  const to = area.innerHTML.indexOf('<div class="champ-box">');
  assert.ok(from >= 0 && to > from, 'the Championship game is drawn');
  return area.innerHTML.slice(from, to).split('<div class="ff-slot').slice(1);
}

test('both finalists known: each Championship slot names its owner, like the semifinal slots', () => {
  const { app, area } = finalFour();
  app.S.bracket.ff = ['tg1', 'tg2', null]; // Midwest U (Bo) against South U (Ann)
  app.renderFF();
  const slots = titleSlots(area);
  assert.equal(slots.length, 2);
  assert.match(slots[0], /Midwest U<span style="margin-left:auto;font-size:10px;color:var\(--g400\)">Bo<\/span>/);
  assert.match(slots[1], /South U<span style="margin-left:auto;font-size:10px;color:var\(--g400\)">Ann<\/span>/);
});

test('the looking player\'s finalist is highlighted, the other one is not', () => {
  const { app, area } = finalFour();
  app.S.bracket.ff = ['tg1', 'tg2', null];
  app.renderFF();
  const slots = titleSlots(area);
  assert.doesNotMatch(slots[0].split('"')[0], /mine/, 'Bo\'s team, Ann is looking');
  assert.match(slots[1].split('"')[0], /mine/, 'Ann\'s own team');
});

test('a finalist nobody drafted: the slot is drawn with an empty owner, no error', () => {
  const { app, area } = finalFour();
  app.S.bracket.ff = ['tg0', 'tg3', null]; // West U has no owner
  app.renderFF();
  const slots = titleSlots(area);
  assert.match(slots[1], /West U<span style="margin-left:auto;font-size:10px;color:var\(--g400\)"><\/span>/);
});

test('the taps are the ones the slots had: game 2, the team in the slot, long press and right click clear game 2', () => {
  const { app, area } = finalFour();
  app.S.bracket.ff = ['tg1', 'tg2', null];
  app.renderFF();
  const slots = titleSlots(area);
  assert.match(slots[0], /onclick="advanceFF\(2,'tg1'\)"/);
  assert.match(slots[1], /onclick="advanceFF\(2,'tg2'\)"/);
  for (const s of slots) { assert.match(s, /oncontextmenu="clearFFGame\(2,event\)"/); assert.match(s, /data-lp="ff:2"/); }
});

test('winner and loser marks follow the champion; a missing finalist is still "TBD"', () => {
  const { app, area } = finalFour();
  app.S.bracket.ff = ['tg1', 'tg2', 'tg2'];
  app.renderFF();
  let slots = titleSlots(area);
  assert.match(slots[0].split('"')[0], /loser/);
  assert.match(slots[1].split('"')[0], /winner/);
  app.S.bracket.ff = ['tg1', null, null];
  app.renderFF();
  slots = titleSlots(area);
  assert.equal(slots.length, 2);
  assert.match(slots[1], /^ empty">TBD<\/div>/);
});
