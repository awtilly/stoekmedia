// A bracket slot is one line high and about 100 px wide on a phone. A slot that still waits for its opening game
// ("Northern Iowa / Cal Baptist") lost its second name there; the 2027 bracket has twelve such slots. The slot
// now gets the two names one under the other. (The browser side was looked at with a phone-size page.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./_harness');

const waiting = (a, b) => ({ id: 'w1', name: a + ' / ' + b, seed: 12, region: 'East', playIn: true, playInResolved: false,
  playInTeams: [{ name: a, abbr: 'AAA', ncaaId: '1' }, { name: b, abbr: 'BBB', ncaaId: '2' }] });
const lines = html => [...html.matchAll(/<span style="[^"]*">([^<]*)<\/span>/g)].map(m => m[1]);

test('a slot waiting for its opening game: each of the two names has a line of its own', () => {
  const app = createApp();
  const html = app.bracketSlotNameHTML(waiting('Northern Iowa', 'Cal Baptist'));
  assert.deepEqual(lines(html), ['Northern Iowa', '/ Cal Baptist']);
  assert.match(html, /^<span class="tn" style="[^"]+">/, 'still the slot\'s name element');
  assert.equal((html.match(/text-overflow:ellipsis/g) || []).length, 2, 'a name too long for the slot is cut by itself');
  assert.ok(!/Northern Iowa \/ Cal Baptist/.test(html), 'not the one-line text that was cut after the first name');
});

test('an ordinary team: the one plain name element, as before', () => {
  const app = createApp();
  assert.equal(app.bracketSlotNameHTML({ id: 't', name: 'Duke', seed: 1, region: 'East' }), '<span class="tn">Duke</span>');
});

test('the opening game is decided: one name again', () => {
  const app = createApp();
  const t = waiting('Northern Iowa', 'Cal Baptist');
  t.playInResolved = true; t.name = 'Cal Baptist';
  assert.equal(app.bracketSlotNameHTML(t), '<span class="tn">Cal Baptist</span>');
});

test('names are escaped on both lines and in the one-line form', () => {
  const app = createApp();
  const html = app.bracketSlotNameHTML(waiting('Texas A&M', '<b>St. John\'s</b>'));
  assert.deepEqual(lines(html), ['Texas A&amp;M', '/ &lt;b&gt;St. John&#39;s&lt;/b&gt;']);
  assert.ok(!html.includes('<b>'));
  assert.equal(app.bracketSlotNameHTML({ id: 't', name: 'Texas A&M', seed: 3, region: 'South' }), '<span class="tn">Texas A&amp;M</span>');
});

test('a waiting slot that does not hold exactly two names keeps the one-line text', () => {
  const app = createApp();
  const one = waiting('Northern Iowa', 'Cal Baptist'); one.playInTeams = [one.playInTeams[0]];
  assert.equal(app.bracketSlotNameHTML(one), '<span class="tn">Northern Iowa</span>');
  const blank = waiting('Northern Iowa', ''); // a pair with an unnamed side: the joined text, as the other pages show it
  assert.equal(app.bracketSlotNameHTML(blank), '<span class="tn">Northern Iowa / </span>');
});

test('the bracket page draws a region slot with it', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  const fn = src.slice(src.indexOf('function slotHTML('), src.indexOf('function renderFF('));
  assert.ok(fn.length > 100, 'slotHTML found');
  assert.ok(fn.includes('${bracketSlotNameHTML(team)}'), 'the slot asks for the name element');
  assert.ok(!fn.includes('<span class="tn">${escapeHtml(teamDisplayName(team))}</span>'), 'and no longer draws the joined text itself');
});
