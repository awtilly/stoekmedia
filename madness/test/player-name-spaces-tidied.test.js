// A typed player name with a run of spaces inside. The page draws any run of spaces as one, so "Joe  Stone" (two
// spaces) looked exactly like "Joe Stone" but passed the name-taken check: two players nobody could tell apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createApp } = require('./_harness');

test('tidy name: one space where several were typed', () => {
  const app = createApp();
  assert.equal(app.tidyName('Joe  Stone'), 'Joe Stone');
  assert.equal(app.tidyName('  Joe   Stone  '), 'Joe Stone');
  assert.equal(app.tidyName('Joe\tStone'), 'Joe Stone');
  assert.equal(app.tidyName('Joe\nStone'), 'Joe Stone');
  assert.equal(app.tidyName('Joe  Stone'), 'Joe Stone'); // a no-break space, as a pasted name can carry
});

test('tidy name: an ordinary name is left as typed', () => {
  const app = createApp();
  assert.equal(app.tidyName('Joe Stone'), 'Joe Stone');
  assert.equal(app.tidyName('Mary-Jo O\'Neil Jr.'), 'Mary-Jo O\'Neil Jr.');
  assert.equal(app.tidyName('Éric'), 'Éric');
  assert.equal(app.tidyName('🏀 Mike'), '🏀 Mike');
});

test('tidy name: nothing typed stays nothing', () => {
  const app = createApp();
  assert.equal(app.tidyName(''), '');
  assert.equal(app.tidyName('    '), '');
  assert.equal(app.tidyName(null), '');
  assert.equal(app.tidyName(undefined), '');
});

test('tidy name: the look-alike is now seen as the same name', () => {
  const app = createApp();
  const taken = (players, typed) => { const n = app.tidyName(typed); return players.some(p => p.name.toLowerCase() === n.toLowerCase()); };
  const players = [{ id: 'ts1', name: 'Joe Stone', teamIds: [] }];
  assert.equal(taken(players, 'Joe  Stone'), true);
  assert.equal(taken(players, ' joe   stone '), true);
  assert.equal(taken(players, 'Joe Stoner'), false);
});

test('tidy name: all three places a player name is typed use it', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
  const auth = read('50-auth.js'), pages = read('80-pages.js');
  assert.equal(auth.split("const name = tidyName(document.getElementById('join-name').value);").length, 2, 'the join screen');
  assert.equal(auth.split('const n = tidyName(name);').length, 2, 'the commissioner joining as a player');
  assert.equal(pages.split('const n = tidyName(el.value);').length, 2, 'the Add player box');
  assert.equal(auth.includes("getElementById('join-name').value.trim()"), false);
  assert.equal(/const n = (name|el\.value)\.trim\(\);/.test(auth + pages), false);
});
